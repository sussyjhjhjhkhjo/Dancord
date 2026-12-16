import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const MAX_BADGES = 50;
const MAX_BADGE_BODY_BYTES = 1_000_000;
const MAX_IMAGE_CHARS = 40_000;
const MAX_TOTAL_IMAGE_CHARS = 750_000;
const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
const MAX_OAUTH_STATES = 5000;
const IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const DISCORD_USER_ID = /^\d{17,20}$/;
const BADGE_ID = /^[a-zA-Z0-9-]{1,64}$/;
const AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm", "audio/flac"]);
const DISCORD_ORIGIN = "https://discord.com";
const TOKEN_AUDIENCE = "dancord-profile-audio";

class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function validateConfig(env) {
    if (!env.DISCORD_OAUTH_CLIENT_ID || !env.DISCORD_OAUTH_CLIENT_SECRET) {
        throw new Error("Set DISCORD_OAUTH_CLIENT_ID and DISCORD_OAUTH_CLIENT_SECRET.");
    }
    if (typeof env.DANCORD_SESSION_JWT_SECRET !== "string" || env.DANCORD_SESSION_JWT_SECRET.length < 32) {
        throw new Error("DANCORD_SESSION_JWT_SECRET must contain at least 32 characters.");
    }

    let redirectUri;
    try {
        redirectUri = new URL(env.DANCORD_OAUTH_REDIRECT_URI);
    } catch {
        throw new Error("DANCORD_OAUTH_REDIRECT_URI must be a valid HTTPS URL.");
    }
    if (redirectUri.protocol !== "https:" || redirectUri.pathname !== "/oauth/callback" || redirectUri.search || redirectUri.hash) {
        throw new Error("DANCORD_OAUTH_REDIRECT_URI must be an HTTPS /oauth/callback URL without a query or fragment.");
    }
    return {
        clientId: env.DISCORD_OAUTH_CLIENT_ID,
        clientSecret: env.DISCORD_OAUTH_CLIENT_SECRET,
        jwtSecret: env.DANCORD_SESSION_JWT_SECRET,
        redirectUri: redirectUri.href,
        issuer: redirectUri.origin
    };
}

function corsHeaders(req, res) {
    if (req.headers.origin === DISCORD_ORIGIN) {
        res.setHeader("Access-Control-Allow-Origin", DISCORD_ORIGIN);
        res.setHeader("Vary", "Origin");
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
}

function sendJson(req, res, status, value) {
    corsHeaders(req, res);
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(value));
}

function sendError(req, res, status, message) {
    sendJson(req, res, status, { error: message });
}

function sendHtml(res, status, content) {
    res.writeHead(status, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff"
    });
    res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Dancord account link</title><style>body{font:16px system-ui;max-width:38rem;margin:10vh auto;padding:0 1rem;color:#ddd;background:#202225}pre{padding:1rem;background:#111;border-radius:.5rem;overflow-wrap:anywhere;user-select:all}</style><h1>Dancord account link</h1>${content}</html>`);
}

function readBody(req, maxBytes) {
    return new Promise((resolveBody, reject) => {
        const contentLength = Number(req.headers["content-length"]);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
            req.resume();
            reject(new HttpError(413, "Request body is too large."));
            return;
        }

        const chunks = [];
        let length = 0;
        let rejected = false;
        req.on("data", chunk => {
            if (rejected) return;
            length += chunk.length;
            if (length > maxBytes) {
                rejected = true;
                chunks.length = 0;
                req.resume();
                reject(new HttpError(413, "Request body is too large."));
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => {
            if (!rejected) resolveBody(Buffer.concat(chunks, length));
        });
        req.on("error", error => {
            if (!rejected) reject(error);
        });
    });
}

async function readJsonBody(req, maxBytes) {
    const body = await readBody(req, maxBytes);
    try {
        return JSON.parse(body.toString("utf8"));
    } catch {
        throw new HttpError(400, "Request body must be valid JSON.");
    }
}

function validateBadges(ownerId, badges) {
    if (!DISCORD_USER_ID.test(ownerId)) throw new HttpError(400, "ownerId must be a Discord user ID.");
    if (!Array.isArray(badges) || badges.length > MAX_BADGES) {
        throw new HttpError(400, `A profile can contain at most ${MAX_BADGES} badges.`);
    }

    const ids = new Set();
    let totalImageChars = 0;
    const cleanBadges = badges.map(badge => {
        if (!badge || typeof badge !== "object" || Array.isArray(badge)) {
            throw new HttpError(400, "Each badge must be an object.");
        }
        if (typeof badge.id !== "string" || !BADGE_ID.test(badge.id) || ids.has(badge.id)) {
            throw new HttpError(400, "Each badge needs a unique valid ID.");
        }
        if (typeof badge.name !== "string" || !badge.name.trim() || badge.name.trim().length > 32) {
            throw new HttpError(400, "Badge names must contain 1 to 32 characters.");
        }
        if (typeof badge.image !== "string" || (badge.image &&
            (!IMAGE_DATA_URL.test(badge.image) || badge.image.length > MAX_IMAGE_CHARS))) {
            throw new HttpError(400, "Badge images must be small PNG, JPEG, WebP, or GIF data URLs.");
        }

        ids.add(badge.id);
        totalImageChars += badge.image.length;
        if (totalImageChars > MAX_TOTAL_IMAGE_CHARS) {
            throw new HttpError(400, "The badge images exceed the registry size limit.");
        }
        return { id: badge.id, name: badge.name.trim(), image: badge.image };
    });
    return cleanBadges;
}

function randomToken() {
    return randomBytes(32).toString("base64url");
}

function hashToken(value) {
    return createHash("sha256").update(value).digest("hex");
}

function signSessionToken(userId, config, nowSeconds = Math.floor(Date.now() / 1000)) {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({
        iss: config.issuer,
        aud: TOKEN_AUDIENCE,
        sub: userId,
        iat: nowSeconds,
        exp: nowSeconds + 3600
    })).toString("base64url");
    const message = `${header}.${payload}`;
    const signature = createHmac("sha256", config.jwtSecret).update(message).digest("base64url");
    return `${message}.${signature}`;
}

function verifySessionToken(req, config) {
    const authorization = req.headers.authorization ?? "";
    const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return null;

    try {
        const [headerPart, payloadPart, signaturePart] = parts;
        const header = JSON.parse(Buffer.from(headerPart, "base64url").toString("utf8"));
        const payload = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8"));
        const expected = createHmac("sha256", config.jwtSecret).update(`${headerPart}.${payloadPart}`).digest();
        const actual = Buffer.from(signaturePart, "base64url");
        if (header.alg !== "HS256" || header.typ !== "JWT" || actual.length !== expected.length ||
            !timingSafeEqual(actual, expected)) return null;

        const now = Math.floor(Date.now() / 1000);
        if (payload.iss !== config.issuer || payload.aud !== TOKEN_AUDIENCE ||
            typeof payload.sub !== "string" || !DISCORD_USER_ID.test(payload.sub) ||
            !Number.isInteger(payload.exp) || payload.exp <= now) return null;
        return payload.sub;
    } catch {
        return null;
    }
}

async function atomicWrite(filePath, data) {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${filePath}.${process.pid}.${randomBytes(8).toString("hex")}.tmp`;
    try {
        await writeFile(temporaryPath, data, { flag: "wx", mode: 0o600 });
        await rename(temporaryPath, filePath);
    } catch (error) {
        await rm(temporaryPath, { force: true }).catch(() => {});
        throw error;
    }
}

async function readJsonFile(filePath, fallback) {
    try {
        return JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
        if (error.code === "ENOENT") return fallback;
        throw error;
    }
}

function validateUserId(value) {
    let userId;
    try {
        userId = decodeURIComponent(value);
    } catch {
        throw new HttpError(400, "Invalid Discord user ID.");
    }
    if (!DISCORD_USER_ID.test(userId)) throw new HttpError(400, "Invalid Discord user ID.");
    return userId;
}

function safeFileName(value) {
    let decoded;
    try {
        decoded = decodeURIComponent(value ?? "");
    } catch {
        decoded = "";
    }
    return decoded.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120) || "profile-audio";
}

function withLock(locks, key, action) {
    return (async () => {
        const previous = locks.get(key);
        let release;
        const current = new Promise(resolvePromise => {
            release = resolvePromise;
        });
        locks.set(key, current);
        if (previous) await previous;
        try {
            return await action();
        } finally {
            if (locks.get(key) === current) locks.delete(key);
            release();
        }
    })();
}

async function loadOAuthStore(filePath) {
    const store = await readJsonFile(filePath, { states: {}, codes: {} });
    if (!store || typeof store !== "object" || Array.isArray(store) ||
        !store.states || typeof store.states !== "object" || Array.isArray(store.states) ||
        !store.codes || typeof store.codes !== "object" || Array.isArray(store.codes)) {
        throw new Error(`OAuth state file is invalid: ${filePath}`);
    }
    return store;
}

async function createRegistryServer({
    env = process.env,
    dataDir = env.DANCORD_DATA_DIR || resolve("server/data"),
    fetchImpl = fetch
} = {}) {
    const config = validateConfig(env);
    const root = resolve(dataDir);
    const badgeDir = join(root, "badges");
    const audioDir = join(root, "audio");
    const oauthFile = join(root, "oauth.json");
    await Promise.all([
        mkdir(badgeDir, { recursive: true, mode: 0o700 }),
        mkdir(audioDir, { recursive: true, mode: 0o700 })
    ]);

    const oauthStore = await loadOAuthStore(oauthFile);
    const oauthLocks = new Map();
    const profileLocks = new Map();

    async function updateOAuthStore(mutator) {
        return withLock(oauthLocks, "store", async () => {
            const result = mutator(oauthStore);
            await atomicWrite(oauthFile, JSON.stringify(oauthStore));
            return result;
        });
    }

    async function readBadges(userId) {
        const path = join(badgeDir, `${userId}.json`);
        const saved = await readJsonFile(path, null);
        if (!saved) return { ownerId: userId, badges: [], updatedAt: null };
        if (saved.ownerId !== userId || !Array.isArray(saved.badges)) {
            throw new Error(`Badge registry is invalid for Discord user ${userId}.`);
        }
        return {
            ownerId: userId,
            badges: validateBadges(userId, saved.badges),
            updatedAt: typeof saved.updatedAt === "string" ? saved.updatedAt : null
        };
    }

    async function handleOAuthStart(req, res) {
        const state = randomToken();
        const now = Math.floor(Date.now() / 1000);
        await updateOAuthStore(store => {
            for (const [hash, expiresAt] of Object.entries(store.states)) {
                if (!Number.isInteger(expiresAt) || expiresAt <= now) delete store.states[hash];
            }
            for (const [hash, row] of Object.entries(store.codes)) {
                if (!row || !Number.isInteger(row.expiresAt) || row.expiresAt <= now) delete store.codes[hash];
            }
            if (Object.keys(store.states).length >= MAX_OAUTH_STATES) {
                throw new HttpError(429, "Too many pending Discord authorization attempts.");
            }
            store.states[hashToken(state)] = now + 600;
        });

        const authorizationUrl = new URL("https://discord.com/oauth2/authorize");
        authorizationUrl.searchParams.set("client_id", config.clientId);
        authorizationUrl.searchParams.set("response_type", "code");
        authorizationUrl.searchParams.set("scope", "identify");
        authorizationUrl.searchParams.set("redirect_uri", config.redirectUri);
        authorizationUrl.searchParams.set("state", state);
        sendJson(req, res, 200, { authorizationUrl: authorizationUrl.href });
    }

    async function handleOAuthCallback(req, res, url) {
        if (url.searchParams.has("error")) {
            sendHtml(res, 400, "<p>Discord authorization was cancelled.</p>");
            return;
        }
        const discordCode = url.searchParams.get("code");
        const state = url.searchParams.get("state");
        if (!discordCode || !state) {
            sendHtml(res, 400, "<p>Discord did not return a valid authorization response.</p>");
            return;
        }

        const now = Math.floor(Date.now() / 1000);
        const validState = await updateOAuthStore(store => {
            const stateHash = hashToken(state);
            const expiresAt = store.states[stateHash];
            delete store.states[stateHash];
            return Number.isInteger(expiresAt) && expiresAt > now;
        });
        if (!validState) {
            sendHtml(res, 400, "<p>This authorization request expired or was already used. Start again in Dancord.</p>");
            return;
        }

        const tokenResponse = await fetchImpl("https://discord.com/api/v10/oauth2/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json" },
            body: new URLSearchParams({
                client_id: config.clientId,
                client_secret: config.clientSecret,
                grant_type: "authorization_code",
                code: discordCode,
                redirect_uri: config.redirectUri
            })
        });
        if (!tokenResponse.ok) {
            sendHtml(res, 400, "<p>Discord could not verify this login. Start again in Dancord.</p>");
            return;
        }
        const tokenData = await tokenResponse.json();
        if (typeof tokenData.access_token !== "string") {
            sendHtml(res, 400, "<p>Discord returned an invalid login response.</p>");
            return;
        }

        const userResponse = await fetchImpl("https://discord.com/api/v10/users/@me", {
            headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" }
        });
        if (!userResponse.ok) {
            sendHtml(res, 400, "<p>Discord could not verify this account. Start again in Dancord.</p>");
            return;
        }
        const user = await userResponse.json();
        if (typeof user.id !== "string" || !DISCORD_USER_ID.test(user.id)) {
            sendHtml(res, 400, "<p>Discord returned an invalid account ID.</p>");
            return;
        }

        const oneTimeCode = randomToken();
        await updateOAuthStore(store => {
            const currentTime = Math.floor(Date.now() / 1000);
            for (const [hash, row] of Object.entries(store.codes)) {
                if (!row || !Number.isInteger(row.expiresAt) || row.expiresAt <= currentTime) delete store.codes[hash];
            }
            store.codes[hashToken(oneTimeCode)] = { userId: user.id, expiresAt: currentTime + 180 };
        });
        sendHtml(res, 200, `<p>Discord account verified. Copy this one-time code into Dancord:</p><pre>${oneTimeCode}</pre><p>The code expires in 3 minutes and can only be used once.</p>`);
    }

    async function handleOAuthToken(req, res) {
        const body = await readJsonBody(req, 4096);
        if (!body || typeof body.code !== "string" || !/^[A-Za-z0-9_-]{40,64}$/.test(body.code)) {
            throw new HttpError(400, "A valid one-time Discord authorization code is required.");
        }

        const now = Math.floor(Date.now() / 1000);
        const userId = await updateOAuthStore(store => {
            const codeHash = hashToken(body.code);
            const row = store.codes[codeHash];
            delete store.codes[codeHash];
            return row && Number.isInteger(row.expiresAt) && row.expiresAt > now ? row.userId : null;
        });
        if (typeof userId !== "string" || !DISCORD_USER_ID.test(userId)) {
            throw new HttpError(401, "The authorization code is invalid, expired, or already used.");
        }
        sendJson(req, res, 200, {
            token: signSessionToken(userId, config),
            userId,
            expiresIn: 3600
        });
    }

    async function handleBadges(req, res, url) {
        if (req.method === "GET" && url.pathname.startsWith("/badges/")) {
            const userId = validateUserId(url.pathname.slice("/badges/".length));
            sendJson(req, res, 200, await readBadges(userId));
            return;
        }
        if (req.method !== "PUT" || url.pathname !== "/badges") {
            throw new HttpError(405, "Method not allowed.");
        }

        const ownerId = verifySessionToken(req, config);
        if (!ownerId) throw new HttpError(401, "A valid Discord authorization is required.");
        const body = await readJsonBody(req, MAX_BADGE_BODY_BYTES);
        const badges = validateBadges(ownerId, body?.badges);
        const result = { ownerId, badges, updatedAt: new Date().toISOString() };
        await withLock(profileLocks, `badges:${ownerId}`, () =>
            atomicWrite(join(badgeDir, `${ownerId}.json`), JSON.stringify(result)));
        sendJson(req, res, 200, result);
    }

    async function readAudioMetadata(userId) {
        const metadata = await readJsonFile(join(audioDir, `${userId}.json`), null);
        if (!metadata) return null;
        if (typeof metadata.contentType !== "string" || !AUDIO_TYPES.has(metadata.contentType) ||
            typeof metadata.fileName !== "string") {
            throw new Error(`Audio metadata is invalid for Discord user ${userId}.`);
        }
        return metadata;
    }

    async function handleAudio(req, res, url) {
        if (url.pathname.startsWith("/profile-audio/")) {
            const userId = validateUserId(url.pathname.slice("/profile-audio/".length));
            if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method not allowed.");
            const metadata = await readAudioMetadata(userId);
            if (!metadata) {
                corsHeaders(req, res);
                res.writeHead(204, { "Cache-Control": "no-store" });
                res.end();
                return;
            }
            const filePath = join(audioDir, `${userId}.bin`);
            const bytes = await readFile(filePath);
            corsHeaders(req, res);
            res.writeHead(200, {
                "Content-Type": metadata.contentType,
                "Content-Length": bytes.length,
                "Cache-Control": "public, max-age=60",
                "X-Audio-Name": encodeURIComponent(metadata.fileName),
                "Access-Control-Expose-Headers": "X-Audio-Name"
            });
            res.end(req.method === "HEAD" ? undefined : bytes);
            return;
        }

        if (url.pathname !== "/profile-audio" || (req.method !== "PUT" && req.method !== "DELETE")) {
            throw new HttpError(405, "Method not allowed.");
        }
        const ownerId = verifySessionToken(req, config);
        if (!ownerId) throw new HttpError(401, "A valid Discord authorization is required.");
        const filePath = join(audioDir, `${ownerId}.bin`);
        const metadataPath = join(audioDir, `${ownerId}.json`);

        if (req.method === "DELETE") {
            await withLock(profileLocks, `audio:${ownerId}`, async () => {
                await Promise.all([
                    rm(filePath, { force: true }),
                    rm(metadataPath, { force: true })
                ]);
            });
            corsHeaders(req, res);
            res.writeHead(204, { "Cache-Control": "no-store" });
            res.end();
            return;
        }

        const contentType = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        if (!AUDIO_TYPES.has(contentType)) throw new HttpError(415, "Audio must be MP3, MP4, OGG, WAV, WebM, or FLAC.");
        const bytes = await readBody(req, MAX_AUDIO_BYTES);
        if (!bytes.length) throw new HttpError(400, "The audio file is empty.");
        const metadata = {
            contentType,
            fileName: safeFileName(String(req.headers["x-audio-name"] ?? "")),
            updatedAt: new Date().toISOString()
        };
        await withLock(profileLocks, `audio:${ownerId}`, async () => {
            await atomicWrite(filePath, bytes);
            await atomicWrite(metadataPath, JSON.stringify(metadata));
        });
        sendJson(req, res, 200, { userId: ownerId, size: bytes.length });
    }

    async function route(req, res) {
        const url = new URL(req.url ?? "/", config.issuer);
        if (req.method === "OPTIONS") {
            if (req.headers.origin !== DISCORD_ORIGIN) throw new HttpError(403, "Origin not allowed.");
            corsHeaders(req, res);
            res.writeHead(204, {
                "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, DELETE, OPTIONS",
                "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Audio-Name",
                "Access-Control-Max-Age": "600"
            });
            res.end();
            return;
        }

        if (url.pathname === "/oauth/start" && req.method === "POST") return handleOAuthStart(req, res);
        if (url.pathname === "/oauth/callback" && req.method === "GET") return handleOAuthCallback(req, res, url);
        if (url.pathname === "/oauth/token" && req.method === "POST") return handleOAuthToken(req, res);
        if (url.pathname === "/badges" || url.pathname.startsWith("/badges/")) return handleBadges(req, res, url);
        if (url.pathname === "/profile-audio" || url.pathname.startsWith("/profile-audio/")) return handleAudio(req, res, url);
        throw new HttpError(404, "Not found.");
    }

    return createServer((req, res) => {
        void route(req, res).catch(error => {
            if (res.headersSent) {
                res.destroy(error);
                return;
            }
            if (error instanceof HttpError) {
                sendError(req, res, error.status, error.message);
                return;
            }
            console.error("Dancord registry request failed:", error);
            sendError(req, res, 500, "The registry could not complete this request.");
        });
    });
}

export { createRegistryServer };

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        const server = await createRegistryServer();
        const port = Number(process.env.PORT ?? 8787);
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be an integer from 1 to 65535.");
        server.listen(port, "0.0.0.0", () => {
            console.log(`Dancord registry listening on port ${port}`);
        });
        const shutdown = () => server.close(() => process.exit(0));
        process.once("SIGINT", shutdown);
        process.once("SIGTERM", shutdown);
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    }
}

import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createRegistryServer } from "../index.mjs";

const userAlice = "123456789012345678";
const userBob = "987654321098765432";
const env = {
    DISCORD_OAUTH_CLIENT_ID: "test-client-id",
    DISCORD_OAUTH_CLIENT_SECRET: "test-client-secret",
    DANCORD_OAUTH_REDIRECT_URI: "https://registry.example.test/oauth/callback",
    DANCORD_SESSION_JWT_SECRET: "long-random-session-secret-for-local-tests-123"
};
const accountByDiscordCode = {
    "discord-code-alice": userAlice,
    "discord-code-bob": userBob
};

async function mockDiscordFetch(input, options) {
    const url = String(input);
    if (url === "https://discord.com/api/v10/oauth2/token") {
        const code = new URLSearchParams(options.body).get("code");
        if (!accountByDiscordCode[code]) return Response.json({ error: "invalid_grant" }, { status: 400 });
        return Response.json({ access_token: code });
    }
    if (url === "https://discord.com/api/v10/users/@me") {
        const code = (options.headers.Authorization ?? "").replace(/^Bearer /, "");
        const id = accountByDiscordCode[code];
        return id ? Response.json({ id }) : Response.json({ message: "Unauthorized" }, { status: 401 });
    }
    throw new Error(`Unexpected outbound request: ${url}`);
}

async function startServer(dataDir) {
    const server = await createRegistryServer({ env, dataDir, fetchImpl: mockDiscordFetch });
    await new Promise((resolveListen, rejectListen) => {
        server.once("error", rejectListen);
        server.listen(0, "127.0.0.1", resolveListen);
    });
    const address = server.address();
    return {
        server,
        baseUrl: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((resolveClose, rejectClose) => {
            server.close(error => error ? rejectClose(error) : resolveClose());
        })
    };
}

async function createTestApp(t) {
    const dataDir = await mkdtemp(join(tmpdir(), "dancord-registry-"));
    let app = await startServer(dataDir);
    t.after(async () => {
        await app.close();
        await rm(dataDir, { recursive: true, force: true });
    });
    return {
        dataDir,
        get app() {
            return app;
        },
        restart: async () => {
            await app.close();
            app = await startServer(dataDir);
        }
    };
}

async function authorize(baseUrl, discordCode) {
    const start = await fetch(`${baseUrl}/oauth/start`, { method: "POST" });
    assert.equal(start.status, 200);
    const { authorizationUrl } = await start.json();
    const authorization = new URL(authorizationUrl);
    assert.equal(authorization.origin, "https://discord.com");
    assert.equal(authorization.searchParams.get("scope"), "identify");

    const callbackUrl = new URL(`${baseUrl}/oauth/callback`);
    callbackUrl.searchParams.set("code", discordCode);
    callbackUrl.searchParams.set("state", authorization.searchParams.get("state"));
    const callback = await fetch(callbackUrl);
    const html = await callback.text();
    assert.equal(callback.status, 200);
    const code = html.match(/<pre>([A-Za-z0-9_-]+)<\/pre>/)?.[1];
    assert.ok(code);

    const exchange = await fetch(`${baseUrl}/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code })
    });
    assert.equal(exchange.status, 200);
    return exchange.json();
}

test("OAuth-backed users publish separate badge lists, capped at 50, persisted to disk", async t => {
    const testApp = await createTestApp(t);
    const { baseUrl } = testApp.app;
    const [alice, bob] = await Promise.all([
        authorize(baseUrl, "discord-code-alice"),
        authorize(baseUrl, "discord-code-bob")
    ]);

    const publish = async (session, badges) => fetch(`${baseUrl}/badges`, {
        method: "PUT",
        headers: {
            Authorization: `Bearer ${session.token}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ badges })
    });
    const aliceBadges = [{ id: "alice-one", name: "Alice badge", image: "" }];
    const alicePublish = await publish(alice, aliceBadges);
    const bobPublish = await publish(bob, []);
    assert.equal(alicePublish.status, 200);
    assert.equal(bobPublish.status, 200);

    const tooMany = Array.from({ length: 51 }, (_, index) => ({
        id: `badge-${index}`,
        name: `Badge ${index}`,
        image: ""
    }));
    assert.equal((await publish(alice, tooMany)).status, 400);

    await testApp.restart();
    const aliceRead = await fetch(`${testApp.app.baseUrl}/badges/${userAlice}`);
    const bobRead = await fetch(`${testApp.app.baseUrl}/badges/${userBob}`);
    assert.deepEqual((await aliceRead.json()).badges, aliceBadges);
    assert.deepEqual((await bobRead.json()).badges, []);
});

test("profile audio uploads require OAuth and can be read, removed, and CORS-fetched", async t => {
    const { app } = await createTestApp(t);
    const session = await authorize(app.baseUrl, "discord-code-alice");
    const audio = new Uint8Array([1, 2, 3, 4]);
    const uploadOptions = {
        method: "PUT",
        headers: { "Content-Type": "audio/mpeg", "X-Audio-Name": encodeURIComponent("clip.mp3") },
        body: audio
    };

    const unauthorized = await fetch(`${app.baseUrl}/profile-audio`, uploadOptions);
    assert.equal(unauthorized.status, 401);

    const uploaded = await fetch(`${app.baseUrl}/profile-audio`, {
        ...uploadOptions,
        headers: { ...uploadOptions.headers, Authorization: `Bearer ${session.token}` }
    });
    assert.equal(uploaded.status, 200);

    const headers = { Origin: "https://discord.com" };
    const metadata = await fetch(`${app.baseUrl}/profile-audio/${userAlice}`, { method: "HEAD", headers });
    assert.equal(metadata.status, 200);
    assert.equal(metadata.headers.get("Access-Control-Allow-Origin"), "https://discord.com");
    assert.equal(decodeURIComponent(metadata.headers.get("X-Audio-Name")), "clip.mp3");

    const playback = await fetch(`${app.baseUrl}/profile-audio/${userAlice}`, { headers });
    assert.deepEqual(new Uint8Array(await playback.arrayBuffer()), audio);

    const removed = await fetch(`${app.baseUrl}/profile-audio`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${session.token}` }
    });
    assert.equal(removed.status, 204);
    assert.equal((await fetch(`${app.baseUrl}/profile-audio/${userAlice}`, { method: "HEAD" })).status, 204);
});

test("server refuses invalid OAuth or signing configuration", async () => {
    await assert.rejects(createRegistryServer({
        env: { ...env, DANCORD_SESSION_JWT_SECRET: "short" },
        dataDir: join(tmpdir(), "dancord-invalid-config")
    }), /DANCORD_SESSION_JWT_SECRET/);
});

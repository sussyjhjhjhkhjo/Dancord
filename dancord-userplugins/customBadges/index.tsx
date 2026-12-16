/*
 * Endcord, a Discord client mod
 * Copyright (c) 2026 Dancord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { addProfileBadge, BadgePosition, ProfileBadge, removeProfileBadge } from "@api/Badges";
import { DataStore } from "@api/index";
import definePlugin from "@utils/types";
import { FluxDispatcher, React, useEffect, useState, UserStore } from "@webpack/common";

const REGISTRY_URL_KEY = "DancordCustomBadges_registryUrl";
const MAX_BADGES = 50;
const MAX_IMAGE_BYTES = 24 * 1024;
const MAX_IMAGE_DATA_URL_CHARS = 40_000;
const MAX_TOTAL_IMAGE_CHARS = 750_000;
const ALLOWED_IMAGE_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;

interface CustomBadge {
    id: string;
    name: string;
    image: string;
}

interface BadgeRegistry {
    ownerId: string;
    badges: CustomBadge[];
    updatedAt: string | null;
}

interface OAuthTokenResponse {
    token: string;
    userId: string;
}

const EMPTY_REGISTRY = (ownerId = ""): BadgeRegistry => ({ ownerId, badges: [], updatedAt: null });
const registries = new Map<string, BadgeRegistry>();
let activeRegistryUrl = "";

function normalizeRegistryUrl(value: string) {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new Error("Use an HTTPS registry URL without credentials, query parameters, or a fragment.");
    }
    return url.href.replace(/\/+$/, "");
}

function parseRegistry(value: unknown, expectedOwnerId: string): BadgeRegistry {
    if (!value || typeof value !== "object") throw new Error("The registry returned an invalid response.");

    const source = value as Record<string, unknown>;
    if (source.ownerId !== expectedOwnerId || !Array.isArray(source.badges) || source.badges.length > MAX_BADGES) {
        throw new Error(`The registry response is invalid or contains more than ${MAX_BADGES} badges.`);
    }

    let totalImageChars = 0;
    const ids = new Set<string>();
    const badges = source.badges.map((value): CustomBadge => {
        if (!value || typeof value !== "object") throw new Error("The registry contains an invalid badge.");
        const badge = value as Record<string, unknown>;
        if (typeof badge.id !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(badge.id) || ids.has(badge.id)) {
            throw new Error("The registry contains an invalid or duplicate badge ID.");
        }
        if (typeof badge.name !== "string" || !badge.name.trim() || badge.name.length > 32) {
            throw new Error("Badge names must contain 1 to 32 characters.");
        }
        if (typeof badge.image !== "string" || (badge.image && (
            !ALLOWED_IMAGE_DATA_URL.test(badge.image) || badge.image.length > MAX_IMAGE_DATA_URL_CHARS
        ))) {
            throw new Error("The registry contains an invalid badge image.");
        }

        ids.add(badge.id);
        totalImageChars += badge.image.length;
        if (totalImageChars > MAX_TOTAL_IMAGE_CHARS) throw new Error("The registry's badge images exceed the size limit.");
        return { id: badge.id, name: badge.name.trim(), image: badge.image };
    });

    return {
        ownerId: expectedOwnerId,
        badges,
        updatedAt: typeof source.updatedAt === "string" ? source.updatedAt : null
    };
}

async function fetchRegistry(url: string, userId: string): Promise<BadgeRegistry> {
    const response = await fetch(`${url}/badges/${encodeURIComponent(userId)}`);
    if (!response.ok) throw new Error(`Could not load badges (HTTP ${response.status}).`);
    return parseRegistry(await response.json(), userId);
}

function notifyProfileBadges(registry: BadgeRegistry) {
    registries.set(registry.ownerId, registry);
    const user = UserStore.getUser(registry.ownerId);
    if (user) FluxDispatcher.dispatch({ type: "USER_UPDATE", user });
}

function BadgeInitial({ title }: ProfileBadge) {
    return (
        <span
            aria-label={title}
            style={{
                width: 22,
                height: 22,
                display: "grid",
                placeItems: "center",
                borderRadius: 5,
                background: "var(--background-secondary)",
                color: "var(--header-primary)",
                fontSize: 10,
                fontWeight: 700
            }}
        >
            {title?.slice(0, 2).toUpperCase()}
        </span>
    );
}

const DancordCustomBadge: ProfileBadge = {
    id: "dancord_custom_badges",
    position: BadgePosition.END,
    getBadges: ({ userId }) => (registries.get(userId)?.badges ?? []).map(badge => ({
        id: `dancord_custom_${badge.id}`,
        description: badge.name,
        title: badge.name,
        eyebrow: "Dancord custom badge",
        body: "Custom badge · Dancord clients",
        iconSrc: badge.image || undefined,
        component: badge.image ? undefined : BadgeInitial,
        props: {
            style: {
                width: 22,
                height: 22,
                objectFit: "cover",
                borderRadius: 5
            }
        },
        details: {
            label: "Dancord custom badge",
            text: "A user-created cosmetic badge. It is not issued by Discord.",
            notice: "Shown by the Dancord custom badge plugin."
        }
    }))
};

function readAsDataUrl(file: File) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string"
            ? resolve(reader.result)
            : reject(new Error("Could not read the selected image."));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read the selected image."));
        reader.readAsDataURL(file);
    });
}

async function responseError(response: Response, fallback: string) {
    const result = await response.json().catch(() => null) as { error?: string } | null;
    return new Error(result?.error ?? `${fallback} (HTTP ${response.status}).`);
}

function CustomBadgesSettings() {
    const currentUserId = UserStore.getCurrentUser()?.id ?? "";
    const [registryUrl, setRegistryUrl] = useState("");
    const [registry, setRegistry] = useState(() => EMPTY_REGISTRY(currentUserId));
    const [badgeName, setBadgeName] = useState("");
    const [badgeImage, setBadgeImage] = useState("");
    const [authorizationUrl, setAuthorizationUrl] = useState("");
    const [authorizationCode, setAuthorizationCode] = useState("");
    const [authToken, setAuthToken] = useState("");
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let mounted = true;
        void DataStore.get<string>(REGISTRY_URL_KEY).then(async savedUrl => {
            if (!mounted || !savedUrl) return;
            try {
                const normalized = normalizeRegistryUrl(savedUrl);
                const loaded = await fetchRegistry(normalized, currentUserId);
                if (!mounted) return;
                setRegistryUrl(normalized);
                activeRegistryUrl = normalized;
                setRegistry(loaded);
                notifyProfileBadges(loaded);
            } catch (reason) {
                console.error("[DancordCustomBadges] Could not load the badge registry.", reason);
                if (mounted) setError(reason instanceof Error ? reason.message : "Could not load badges.");
            }
        }).catch(reason => {
            console.error("[DancordCustomBadges] Could not read the registry URL.", reason);
            if (mounted) setError("Could not read the saved registry URL.");
        });
        return () => {
            mounted = false;
        };
    }, [currentUserId]);

    async function saveRegistryUrl() {
        setBusy(true);
        setError("");
        setStatus("");
        try {
            const normalized = normalizeRegistryUrl(registryUrl);
            const loaded = await fetchRegistry(normalized, currentUserId);
            await DataStore.set(REGISTRY_URL_KEY, normalized);
            activeRegistryUrl = normalized;
            setRegistryUrl(normalized);
            setRegistry(loaded);
            notifyProfileBadges(loaded);
            setStatus("Registry saved and refreshed.");
        } catch (reason) {
            console.error("[DancordCustomBadges] Could not save or load the registry.", reason);
            setError(reason instanceof Error ? reason.message : "Could not save or load the registry.");
        } finally {
            setBusy(false);
        }
    }

    async function startAuthorization() {
        if (!registryUrl) {
            setError("Save the registry URL before linking your Discord account.");
            return;
        }
        setBusy(true);
        setError("");
        try {
            const response = await fetch(`${normalizeRegistryUrl(registryUrl)}/oauth/start`, { method: "POST" });
            if (!response.ok) throw await responseError(response, "Could not start Discord authorization");
            const result = await response.json() as { authorizationUrl?: string };
            const authUrl = new URL(result.authorizationUrl ?? "");
            if (authUrl.origin !== "https://discord.com") throw new Error("The registry returned an invalid Discord authorization URL.");
            setAuthorizationUrl(authUrl.href);
            setStatus("Open the Discord link, authorize your account, and paste the one-time code here.");
        } catch (reason) {
            console.error("[DancordCustomBadges] Could not start Discord authorization.", reason);
            setError(reason instanceof Error ? reason.message : "Could not start Discord authorization.");
        } finally {
            setBusy(false);
        }
    }

    async function finishAuthorization() {
        if (!registryUrl || !authorizationCode.trim()) return;
        setBusy(true);
        setError("");
        try {
            const response = await fetch(`${normalizeRegistryUrl(registryUrl)}/oauth/token`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code: authorizationCode.trim() })
            });
            if (!response.ok) throw await responseError(response, "Discord authorization failed");
            const result = await response.json() as OAuthTokenResponse;
            if (result.userId !== currentUserId || typeof result.token !== "string") {
                throw new Error("Authorize the same Discord account that is signed in to Dancord.");
            }
            setAuthToken(result.token);
            setAuthorizationCode("");
            setAuthorizationUrl("");
            setStatus("Discord account linked. You can now manage your badges.");
        } catch (reason) {
            console.error("[DancordCustomBadges] Could not finish Discord authorization.", reason);
            setError(reason instanceof Error ? reason.message : "Could not finish Discord authorization.");
        } finally {
            setBusy(false);
        }
    }

    async function publishBadges(nextBadges: CustomBadge[]) {
        if (!authToken) {
            setError("Link your Discord account before publishing badges.");
            return;
        }
        if (!registryUrl) {
            setError("Save the registry URL before publishing badges.");
            return;
        }

        setBusy(true);
        setError("");
        setStatus("");
        try {
            const response = await fetch(`${normalizeRegistryUrl(registryUrl)}/badges`, {
                method: "PUT",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${authToken}`
                },
                body: JSON.stringify({ badges: nextBadges })
            });
            if (!response.ok) {
                if (response.status === 401) setAuthToken("");
                throw await responseError(response, "Could not publish badges");
            }

            const updated = parseRegistry(await response.json(), currentUserId);
            setRegistry(updated);
            notifyProfileBadges(updated);
            setStatus("Your badges are visible in Dancord clients using this registry.");
        } catch (reason) {
            console.error("[DancordCustomBadges] Could not publish badges.", reason);
            setError(reason instanceof Error ? reason.message : "Could not publish badges.");
        } finally {
            setBusy(false);
        }
    }

    async function handleImageChange(event: React.ChangeEvent<HTMLInputElement>) {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file) return;
        if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
            setError("Choose a PNG, JPEG, WebP, or GIF image.");
            return;
        }
        if (file.size > MAX_IMAGE_BYTES) {
            setError(`Each badge image must be ${Math.floor(MAX_IMAGE_BYTES / 1024)} KB or smaller.`);
            return;
        }
        try {
            setBadgeImage(await readAsDataUrl(file));
            setError("");
        } catch (reason) {
            console.error("[DancordCustomBadges] Could not read the selected image.", reason);
            setError(reason instanceof Error ? reason.message : "Could not read the selected image.");
        }
    }

    function addBadge() {
        const name = badgeName.trim();
        if (!name || name.length > 32) {
            setError("Badge names must contain 1 to 32 characters.");
            return;
        }
        if (registry.badges.length >= MAX_BADGES) {
            setError(`You can publish up to ${MAX_BADGES} badges.`);
            return;
        }
        const nextBadges = [...registry.badges, { id: crypto.randomUUID(), name, image: badgeImage }];
        if (nextBadges.reduce((total, badge) => total + badge.image.length, 0) > MAX_TOTAL_IMAGE_CHARS) {
            setError("The badge images exceed the registry size limit.");
            return;
        }
        setBadgeName("");
        setBadgeImage("");
        void publishBadges(nextBadges);
    }

    function removeBadge(id: string) {
        void publishBadges(registry.badges.filter(badge => badge.id !== id));
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p>Every Dancord user can create up to 50 cosmetic badges for their own profile. They are displayed by this plugin in Dancord and are not added to Discord.</p>
            <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                Shared registry URL
                <input
                    type="url"
                    value={registryUrl}
                    placeholder="https://your-registry.example.com"
                    onChange={event => setRegistryUrl(event.currentTarget.value)}
                />
            </label>
            <button disabled={busy || !registryUrl} onClick={() => void saveRegistryUrl()}>
                Save URL and refresh
            </button>

            <p>Your Discord ID: {currentUserId || "Not signed in"}</p>
            {!authToken ? (
                <>
                    <button disabled={busy || !registryUrl} onClick={() => void startAuthorization()}>
                        Link Discord account
                    </button>
                    {authorizationUrl && (
                        <a href={authorizationUrl} target="_blank" rel="noopener noreferrer">
                            Continue to Discord authorization
                        </a>
                    )}
                    {authorizationUrl && (
                        <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                            One-time authorization code
                            <input
                                value={authorizationCode}
                                autoComplete="one-time-code"
                                onChange={event => setAuthorizationCode(event.currentTarget.value)}
                            />
                            <button disabled={busy || !authorizationCode.trim()} onClick={() => void finishAuthorization()}>
                                Verify Discord account
                            </button>
                        </label>
                    )}
                </>
            ) : (
                <p>Discord account linked for this session. Re-link it after the authorization expires.</p>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                <input
                    value={badgeName}
                    maxLength={32}
                    placeholder="Badge name"
                    aria-label="Badge name"
                    onChange={event => setBadgeName(event.currentTarget.value)}
                />
                <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    aria-label="Badge image"
                    onChange={event => void handleImageChange(event)}
                />
                {badgeImage && <img src={badgeImage} alt="Badge preview" style={{ width: 24, height: 24, objectFit: "cover" }} />}
                <button disabled={busy || !authToken || registry.badges.length >= MAX_BADGES} onClick={addBadge}>
                    Add badge ({registry.badges.length}/{MAX_BADGES})
                </button>
            </div>

            {registry.badges.map(badge => (
                <div key={badge.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {badge.image
                        ? <img src={badge.image} alt="" style={{ width: 24, height: 24, objectFit: "cover", borderRadius: 4 }} />
                        : <span>{badge.name.slice(0, 2).toUpperCase()}</span>}
                    <span>{badge.name}</span>
                    <button disabled={busy || !authToken} onClick={() => removeBadge(badge.id)}>Remove</button>
                </div>
            ))}

            {error && <p role="alert">{error}</p>}
            {status && <p role="status">{status}</p>}
            {registry.updatedAt && <small>Last published: {new Date(registry.updatedAt).toLocaleString()}</small>}
        </div>
    );
}

async function refreshProfileBadges(userId: string) {
    try {
        let url = activeRegistryUrl;
        if (!url) {
            const savedUrl = await DataStore.get<string>(REGISTRY_URL_KEY);
            if (!savedUrl) return;
            url = normalizeRegistryUrl(savedUrl);
            activeRegistryUrl = url;
        }
        notifyProfileBadges(await fetchRegistry(url, userId));
    } catch (error) {
        console.error("[DancordCustomBadges] Could not refresh profile badges.", error);
    }
}

export default definePlugin({
    name: "DancordCustomBadges",
    description: "Displays per-user cosmetic badges in Dancord clients.",
    authors: [],
    enabledByDefault: true,
    settingsAboutComponent: CustomBadgesSettings,
    flux: {
        USER_PROFILE_MODAL_OPEN: ({ userId }: { userId: string }) => {
            if (typeof userId === "string" && /^\d{17,20}$/.test(userId)) void refreshProfileBadges(userId);
        }
    },
    async start() {
        addProfileBadge(DancordCustomBadge);
        try {
            const savedUrl = await DataStore.get<string>(REGISTRY_URL_KEY);
            if (savedUrl) activeRegistryUrl = normalizeRegistryUrl(savedUrl);
        } catch (error) {
            console.error("[DancordCustomBadges] Could not load the registry URL.", error);
        }
    },
    stop() {
        removeProfileBadge(DancordCustomBadge);
        registries.clear();
        activeRegistryUrl = "";
    }
});

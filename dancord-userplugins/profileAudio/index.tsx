/*
 * Endcord, a Discord client mod
 * Copyright (c) 2026 Dancord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import definePlugin from "@utils/types";
import { React, useEffect, useState, UserStore } from "@webpack/common";

const REGISTRY_URL_KEY = "DancordCustomBadges_registryUrl";
const AUDIO_SETTINGS_KEY = "DancordProfileAudio_settings";
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const ALLOWED_AUDIO_TYPES = new Set(["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm", "audio/flac"]);

interface AudioSettings {
    enabled: boolean;
}

interface OAuthTokenResponse {
    token: string;
    userId: string;
}

const DEFAULT_SETTINGS: AudioSettings = { enabled: true };
let audioEnabled = true;
let activeRegistryUrl = "";
let profileAudio: HTMLAudioElement | undefined;
let profileAudioUrl: string | undefined;
let playbackGeneration = 0;

function normalizeRegistryUrl(value: string) {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
        throw new Error("Use an HTTPS registry URL without credentials, query parameters, or a fragment.");
    }
    return url.href.replace(/\/+$/, "");
}

function stopProfileAudio() {
    playbackGeneration++;
    if (profileAudio) {
        profileAudio.pause();
        profileAudio.removeAttribute("src");
        profileAudio.load();
    }
    if (profileAudioUrl) URL.revokeObjectURL(profileAudioUrl);
    profileAudio = undefined;
    profileAudioUrl = undefined;
    return playbackGeneration;
}

async function responseError(response: Response, fallback: string) {
    const result = await response.json().catch(() => null) as { error?: string } | null;
    return new Error(result?.error ?? `${fallback} (HTTP ${response.status}).`);
}

async function playProfileAudio(userId: string) {
    const generation = stopProfileAudio();
    if (!audioEnabled) return;

    try {
        let registryUrl = activeRegistryUrl;
        if (!registryUrl) {
            const savedUrl = await DataStore.get<string>(REGISTRY_URL_KEY);
            if (!savedUrl) return;
            registryUrl = normalizeRegistryUrl(savedUrl);
            activeRegistryUrl = registryUrl;
        }
        if (generation !== playbackGeneration) return;

        const response = await fetch(`${registryUrl}/profile-audio/${encodeURIComponent(userId)}`);
        if (response.status === 204 || generation !== playbackGeneration) return;
        if (!response.ok) throw await responseError(response, "Could not load profile audio");

        const audioBlob = await response.blob();
        if (generation !== playbackGeneration) return;
        const objectUrl = URL.createObjectURL(audioBlob);
        const audio = new Audio(objectUrl);
        profileAudioUrl = objectUrl;
        profileAudio = audio;
        audio.volume = 0.5;
        audio.addEventListener("ended", () => {
            if (profileAudio === audio) stopProfileAudio();
        }, { once: true });
        await audio.play();
    } catch (error) {
        if (generation === playbackGeneration) {
            stopProfileAudio();
            console.error("[DancordProfileAudio] Could not play profile audio.", error);
        }
    }
}

function ProfileAudioSettings() {
    const currentUserId = UserStore.getCurrentUser()?.id ?? "";
    const [settings, setSettings] = useState(DEFAULT_SETTINGS);
    const [registryUrl, setRegistryUrl] = useState("");
    const [authorizationUrl, setAuthorizationUrl] = useState("");
    const [authorizationCode, setAuthorizationCode] = useState("");
    const [authToken, setAuthToken] = useState("");
    const [hasAudio, setHasAudio] = useState(false);
    const [audioName, setAudioName] = useState("");
    const [error, setError] = useState("");
    const [status, setStatus] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let mounted = true;
        void Promise.all([
            DataStore.get<AudioSettings>(AUDIO_SETTINGS_KEY),
            DataStore.get<string>(REGISTRY_URL_KEY)
        ]).then(([savedSettings, savedUrl]) => {
            if (!mounted) return;
            if (savedSettings) {
                const next = { ...DEFAULT_SETTINGS, ...savedSettings };
                setSettings(next);
                audioEnabled = next.enabled;
            }
            if (savedUrl) {
                try {
                    const normalized = normalizeRegistryUrl(savedUrl);
                    setRegistryUrl(normalized);
                    activeRegistryUrl = normalized;
                    void checkOwnAudio(normalized).catch(reason => {
                        console.error("[DancordProfileAudio] Could not check profile audio.", reason);
                        if (mounted) setError(reason instanceof Error ? reason.message : "Could not check profile audio.");
                    });
                } catch (reason) {
                    console.error("[DancordProfileAudio] Saved registry URL is invalid.", reason);
                    setError("The saved registry URL is invalid.");
                }
            }
        }).catch(reason => {
            console.error("[DancordProfileAudio] Could not load saved settings.", reason);
            if (mounted) setError("Could not load saved audio settings.");
        });
        return () => {
            mounted = false;
        };
    }, []);

    async function checkOwnAudio(url: string) {
        if (!currentUserId) return;
        const response = await fetch(`${url}/profile-audio/${encodeURIComponent(currentUserId)}`, { method: "HEAD" });
        if (response.status === 204) {
            setHasAudio(false);
            setAudioName("");
            return;
        }
        if (!response.ok) throw await responseError(response, "Could not check your profile audio");
        setHasAudio(true);
        try {
            setAudioName(decodeURIComponent(response.headers.get("X-Audio-Name") ?? "Profile audio"));
        } catch {
            setAudioName("Profile audio");
        }
    }

    async function saveRegistryUrl() {
        setBusy(true);
        setError("");
        try {
            const normalized = normalizeRegistryUrl(registryUrl);
            await DataStore.set(REGISTRY_URL_KEY, normalized);
            activeRegistryUrl = normalized;
            setRegistryUrl(normalized);
            await checkOwnAudio(normalized);
            setStatus("Shared registry URL saved.");
        } catch (reason) {
            console.error("[DancordProfileAudio] Could not save the registry URL.", reason);
            setError(reason instanceof Error ? reason.message : "Could not save the registry URL.");
        } finally {
            setBusy(false);
        }
    }

    async function startAuthorization() {
        if (!registryUrl) {
            setError("Save the shared registry URL before linking your Discord account.");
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
            console.error("[DancordProfileAudio] Could not start Discord authorization.", reason);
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
            setStatus("Discord account linked for this session.");
        } catch (reason) {
            console.error("[DancordProfileAudio] Could not finish Discord authorization.", reason);
            setError(reason instanceof Error ? reason.message : "Could not finish Discord authorization.");
        } finally {
            setBusy(false);
        }
    }

    async function uploadAudio(file: File) {
        if (!authToken || !registryUrl) {
            setError("Link your Discord account before uploading audio.");
            return;
        }
        if (!ALLOWED_AUDIO_TYPES.has(file.type)) {
            setError("Choose an MP3, MP4, OGG, WAV, WebM, or FLAC audio file.");
            return;
        }
        if (file.size === 0 || file.size > MAX_FILE_SIZE) {
            setError("Choose an audio file larger than 0 bytes and no larger than 5 MB.");
            return;
        }

        setBusy(true);
        setError("");
        setStatus("");
        try {
            const response = await fetch(`${normalizeRegistryUrl(registryUrl)}/profile-audio`, {
                method: "PUT",
                headers: {
                    Authorization: `Bearer ${authToken}`,
                    "Content-Type": file.type,
                    "X-Audio-Name": encodeURIComponent(file.name)
                },
                body: file
            });
            if (!response.ok) {
                if (response.status === 401) setAuthToken("");
                throw await responseError(response, "Could not upload profile audio");
            }
            setHasAudio(true);
            setAudioName(file.name);
            setStatus("Your audio is available when Dancord users open your profile.");
        } catch (reason) {
            console.error("[DancordProfileAudio] Could not upload profile audio.", reason);
            setError(reason instanceof Error ? reason.message : "Could not upload profile audio.");
        } finally {
            setBusy(false);
        }
    }

    async function removeAudio() {
        if (!authToken || !registryUrl) return;
        setBusy(true);
        setError("");
        try {
            const response = await fetch(`${normalizeRegistryUrl(registryUrl)}/profile-audio`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${authToken}` }
            });
            if (!response.ok) {
                if (response.status === 401) setAuthToken("");
                throw await responseError(response, "Could not remove profile audio");
            }
            setHasAudio(false);
            setAudioName("");
            setStatus("Your profile audio was removed.");
        } catch (reason) {
            console.error("[DancordProfileAudio] Could not remove profile audio.", reason);
            setError(reason instanceof Error ? reason.message : "Could not remove profile audio.");
        } finally {
            setBusy(false);
        }
    }

    async function setPlaybackEnabled(enabled: boolean) {
        const next = { enabled };
        try {
            await DataStore.set(AUDIO_SETTINGS_KEY, next);
            setSettings(next);
            audioEnabled = enabled;
            if (!enabled) stopProfileAudio();
            setError("");
        } catch (reason) {
            console.error("[DancordProfileAudio] Could not save playback settings.", reason);
            setError("Could not save playback settings.");
        }
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p>Each Dancord user can upload one clip for their own profile. When another Dancord user opens that profile, the clip plays locally on their device. It is not broadcast to voice chat or sent to Discord.</p>
            <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                Shared registry URL (same as Custom Badges)
                <input
                    type="url"
                    value={registryUrl}
                    placeholder="https://your-registry.example.com"
                    onChange={event => setRegistryUrl(event.currentTarget.value)}
                />
            </label>
            <button disabled={busy || !registryUrl} onClick={() => void saveRegistryUrl()}>
                Save registry URL
            </button>

            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                    type="checkbox"
                    checked={settings.enabled}
                    onChange={event => void setPlaybackEnabled(event.currentTarget.checked)}
                />
                Play audio when a profile opens
            </label>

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

            <p>{hasAudio ? `Current clip: ${audioName}` : "No clip uploaded for your profile."}</p>
            <input
                type="file"
                accept="audio/mpeg,audio/mp4,audio/ogg,audio/wav,audio/webm,audio/flac"
                aria-label="Choose profile audio"
                disabled={busy || !authToken}
                onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    if (file) void uploadAudio(file);
                }}
            />
            {hasAudio && (
                <button disabled={busy || !authToken} onClick={() => void removeAudio()}>
                    Remove profile audio
                </button>
            )}
            {error && <p role="alert">{error}</p>}
            {status && <p role="status">{status}</p>}
        </div>
    );
}

export default definePlugin({
    name: "DancordProfileAudio",
    description: "Plays each Dancord user's shared profile audio locally when their profile opens.",
    settingsAboutComponent: ProfileAudioSettings,
    flux: {
        USER_PROFILE_MODAL_OPEN: ({ userId }: { userId: string }) => {
            if (typeof userId === "string" && /^\d{17,20}$/.test(userId)) void playProfileAudio(userId);
        },
        USER_PROFILE_MODAL_CLOSE: stopProfileAudio
    },
    async start() {
        try {
            const [savedSettings, savedUrl] = await Promise.all([
                DataStore.get<AudioSettings>(AUDIO_SETTINGS_KEY),
                DataStore.get<string>(REGISTRY_URL_KEY)
            ]);
            if (savedSettings) audioEnabled = savedSettings.enabled;
            if (savedUrl) activeRegistryUrl = normalizeRegistryUrl(savedUrl);
        } catch (error) {
            console.error("[DancordProfileAudio] Could not initialize profile audio settings.", error);
        }
    },
    stop: stopProfileAudio
});

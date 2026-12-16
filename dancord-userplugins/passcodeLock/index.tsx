/*
 * Dancord-native passcode lock inspired by PasscodeLock by arg0NNY (MIT).
 * Original: https://github.com/okdevme/DiscordPlugins/tree/master/PasscodeLock
 * A local UI lock is only a deterrent to casual snooping, not account security.
 */

import { DataStore } from "@api/index";
import definePlugin from "@utils/types";
import { React, UserStore, useEffect, useState } from "@webpack/common";

const STORAGE_KEY = "DancordPasscodeLock_settings";
const OWNER_USERNAME = "comittedincest";
const DEFAULT_ITERATIONS = 210_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 500_000;
const LOCK_ELEMENT_ID = "dancord-passcode-lock";

interface PasscodeSettings {
    salt: string;
    hash: string;
    iterations: number;
    autoLockMinutes: number;
    lockOnStartup: boolean;
}

const DEFAULT_SETTINGS: PasscodeSettings = {
    salt: "",
    hash: "",
    iterations: DEFAULT_ITERATIONS,
    autoLockMinutes: 0,
    lockOnStartup: true
};

let settings = { ...DEFAULT_SETTINGS };
let overlay: HTMLDivElement | undefined;
let autoLockTimer: number | undefined;
let startupLockTimer: number | undefined;
let lastActivity = Date.now();
let locked = false;
let pluginRunning = false;
let activityListenersInstalled = false;

function isAllowedUser() {
    return UserStore.getCurrentUser()?.username === OWNER_USERNAME;
}

function toHex(bytes: Uint8Array) {
    return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(value: string) {
    if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("Saved passcode data is invalid.");
    return Uint8Array.from(value.match(/.{2}/g)!, byte => Number.parseInt(byte, 16));
}

async function hashPasscode(passcode: string, salt: string, iterations: number) {
    const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(passcode),
        "PBKDF2",
        false,
        ["deriveBits"]
    );
    const digest = await crypto.subtle.deriveBits({
        name: "PBKDF2",
        salt: fromHex(salt),
        iterations,
        hash: "SHA-256"
    }, key, 256);
    return toHex(new Uint8Array(digest));
}

function constantTimeEqual(left: string, right: string) {
    if (left.length !== right.length) return false;
    let difference = 0;
    for (let index = 0; index < left.length; index++) {
        difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
    }
    return difference === 0;
}

function normalizeSettings(value: PasscodeSettings | null | undefined): PasscodeSettings {
    if (!value || typeof value !== "object") return { ...DEFAULT_SETTINGS };
    const iterations = Number.isInteger(value.iterations)
        ? Math.min(MAX_ITERATIONS, Math.max(MIN_ITERATIONS, value.iterations))
        : DEFAULT_ITERATIONS;
    return {
        salt: typeof value.salt === "string" ? value.salt : "",
        hash: typeof value.hash === "string" ? value.hash : "",
        iterations,
        autoLockMinutes: Number.isInteger(value.autoLockMinutes)
            ? Math.min(120, Math.max(0, value.autoLockMinutes))
            : 0,
        lockOnStartup: typeof value.lockOnStartup === "boolean" ? value.lockOnStartup : true
    };
}

function removeOverlay() {
    overlay?.remove();
    overlay = undefined;
    locked = false;
    lastActivity = Date.now();
}

function lock() {
    if (!isAllowedUser() || !settings.hash || locked || !document.body) return;

    locked = true;
    overlay = document.createElement("div");
    overlay.id = LOCK_ELEMENT_ID;
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "dancord-passcode-title");
    overlay.style.cssText = [
        "position:fixed",
        "inset:0",
        "z-index:2147483647",
        "display:grid",
        "place-items:center",
        "background:#101116",
        "color:#f2f1f8",
        "font:16px sans-serif"
    ].join(";");

    const panel = document.createElement("section");
    panel.style.cssText = "width:min(360px,calc(100% - 32px));padding:28px;border:1px solid #ffffff20;border-radius:12px;background:#202127;box-shadow:0 20px 70px #0009";

    const title = document.createElement("h1");
    title.id = "dancord-passcode-title";
    title.textContent = "Dancord is locked";
    title.style.cssText = "margin:0 0 8px;font-size:22px";

    const description = document.createElement("p");
    description.textContent = "Enter your local passcode to continue.";
    description.style.cssText = "margin:0 0 18px;color:#a1a3af;font-size:13px";

    const form = document.createElement("form");
    const input = document.createElement("input");
    input.type = "password";
    input.autocomplete = "current-password";
    input.required = true;
    input.maxLength = 64;
    input.setAttribute("aria-label", "Passcode");
    input.style.cssText = "width:100%;height:42px;padding:0 12px;border:1px solid #ffffff22;border-radius:6px;background:#17181d;color:#fff;font-size:16px";

    const status = document.createElement("p");
    status.setAttribute("role", "alert");
    status.style.cssText = "min-height:18px;margin:9px 0;color:#ff8f9b;font-size:12px";

    const submit = document.createElement("button");
    submit.type = "submit";
    submit.textContent = "Unlock";
    submit.style.cssText = "width:100%;height:40px;border:0;border-radius:6px;background:#a38bff;color:#17151f;font-weight:700;cursor:pointer";

    form.append(input, status, submit);
    form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        status.textContent = "";
        try {
            const candidate = await hashPasscode(input.value, settings.salt, settings.iterations);
            if (constantTimeEqual(candidate, settings.hash)) {
                removeOverlay();
                return;
            }
            input.value = "";
            status.textContent = "Incorrect passcode.";
        } catch (error) {
            console.error("[DancordPasscodeLock] Could not verify the passcode.", error);
            status.textContent = "Could not verify the passcode. Check the saved settings.";
        } finally {
            submit.disabled = false;
            if (locked) input.focus();
        }
    });

    panel.append(title, description, form);
    overlay.append(panel);
    document.body.append(overlay);
    requestAnimationFrame(() => input.focus());
}

function recordActivity() {
    if (!locked) lastActivity = Date.now();
}

async function loadSettings() {
    settings = normalizeSettings(await DataStore.get<PasscodeSettings>(STORAGE_KEY));
}

async function saveSettings(next: PasscodeSettings) {
    await DataStore.set(STORAGE_KEY, next);
    settings = normalizeSettings(next);
    if (pluginRunning) syncLockRuntime();
}

function stopTimers() {
    if (autoLockTimer !== undefined) window.clearInterval(autoLockTimer);
    if (startupLockTimer !== undefined) window.clearTimeout(startupLockTimer);
    autoLockTimer = undefined;
    startupLockTimer = undefined;
}

function removeActivityListeners() {
    if (!activityListenersInstalled) return;
    for (const event of ["mousemove", "keydown", "click", "touchstart"]) {
        document.removeEventListener(event, recordActivity);
    }
    activityListenersInstalled = false;
}

function syncLockRuntime() {
    if (autoLockTimer !== undefined) window.clearInterval(autoLockTimer);
    autoLockTimer = undefined;
    if (!settings.hash) {
        removeActivityListeners();
        return;
    }
    if (!activityListenersInstalled) {
        for (const event of ["mousemove", "keydown", "click", "touchstart"]) {
            document.addEventListener(event, recordActivity, { passive: true });
        }
        activityListenersInstalled = true;
    }
    lastActivity = Date.now();
    if (settings.autoLockMinutes > 0) {
        autoLockTimer = window.setInterval(() => {
            if (Date.now() - lastActivity >= settings.autoLockMinutes * 60_000) lock();
        }, 1000);
    }
}

function PasscodeLockSettings() {
    const [current, setCurrent] = useState({ ...DEFAULT_SETTINGS });
    const [passcode, setPasscode] = useState("");
    const [confirmation, setConfirmation] = useState("");
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let mounted = true;
        if (!isAllowedUser()) return () => {
            mounted = false;
        };
        void DataStore.get<PasscodeSettings>(STORAGE_KEY).then(saved => {
            const loaded = normalizeSettings(saved);
            if (mounted) setCurrent(loaded);
        }).catch(reason => {
            console.error("[DancordPasscodeLock] Could not load settings.", reason);
            if (mounted) setError("Could not load passcode settings.");
        });
        return () => {
            mounted = false;
        };
    }, []);

    if (!isAllowedUser()) {
        return <p>This plugin is only available to Discord user @comittedincest.</p>;
    }

    async function setNewPasscode() {
        if (passcode.length < 4 || passcode.length > 64) {
            setError("Choose a passcode between 4 and 64 characters.");
            return;
        }
        if (passcode !== confirmation) {
            setError("The passcodes do not match.");
            return;
        }

        setBusy(true);
        setError("");
        try {
            const salt = toHex(crypto.getRandomValues(new Uint8Array(16)));
            const next = {
                ...current,
                salt,
                hash: await hashPasscode(passcode, salt, DEFAULT_ITERATIONS),
                iterations: DEFAULT_ITERATIONS
            };
            await saveSettings(next);
            setCurrent(next);
            setPasscode("");
            setConfirmation("");
        } catch (reason) {
            console.error("[DancordPasscodeLock] Could not save passcode.", reason);
            setError("Could not save the passcode.");
        } finally {
            setBusy(false);
        }
    }

    async function updateOptions(next: PasscodeSettings) {
        setBusy(true);
        setError("");
        try {
            await saveSettings(next);
            setCurrent(next);
        } catch (reason) {
            console.error("[DancordPasscodeLock] Could not save settings.", reason);
            setError("Could not save passcode settings.");
        } finally {
            setBusy(false);
        }
    }

    async function clearPasscode() {
        const next = { ...DEFAULT_SETTINGS, autoLockMinutes: current.autoLockMinutes };
        await updateOptions(next);
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p>This local lock only discourages casual snooping. It does not secure your Discord account or protect against someone with access to your computer.</p>
            <p>{current.hash ? "A passcode is set." : "No passcode is set."}</p>
            <label>
                New passcode
                <input
                    type="password"
                    value={passcode}
                    autoComplete="new-password"
                    maxLength={64}
                    onChange={event => setPasscode(event.currentTarget.value)}
                />
            </label>
            <label>
                Confirm passcode
                <input
                    type="password"
                    value={confirmation}
                    autoComplete="new-password"
                    maxLength={64}
                    onChange={event => setConfirmation(event.currentTarget.value)}
                />
            </label>
            <button disabled={busy} onClick={() => void setNewPasscode()}>Save passcode</button>
            {current.hash && <button disabled={busy} onClick={() => void clearPasscode()}>Remove passcode</button>}
            <label>
                Auto-lock after idle (minutes; 0 disables)
                <input
                    type="number"
                    min="0"
                    max="120"
                    step="1"
                    value={current.autoLockMinutes}
                    disabled={busy}
                    onChange={event => {
                        const value = Number.parseInt(event.currentTarget.value, 10);
                        if (Number.isInteger(value) && value >= 0 && value <= 120) {
                            void updateOptions({ ...current, autoLockMinutes: value });
                        }
                    }}
                />
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                    type="checkbox"
                    checked={current.lockOnStartup}
                    disabled={busy || !current.hash}
                    onChange={event => void updateOptions({ ...current, lockOnStartup: event.currentTarget.checked })}
                />
                Lock on startup
            </label>
            <button disabled={!current.hash || busy} onClick={lock}>Lock now</button>
            {error && <p role="alert">{error}</p>}
        </div>
    );
}

export default definePlugin({
    name: "DancordPasscodeLock",
    description: "Adds a local passcode prompt to discourage casual snooping.",
    authors: [],
    enabledByDefault: true,
    settingsAboutComponent: PasscodeLockSettings,
    async start() {
        if (!isAllowedUser()) return;
        try {
            pluginRunning = true;
            await loadSettings();
            if (!settings.hash) return;
            syncLockRuntime();
            if (settings.lockOnStartup) startupLockTimer = window.setTimeout(lock, 0);
        } catch (error) {
            console.error("[DancordPasscodeLock] Could not start.", error);
        }
    },
    stop() {
        pluginRunning = false;
        stopTimers();
        removeActivityListeners();
        removeOverlay();
    }
});

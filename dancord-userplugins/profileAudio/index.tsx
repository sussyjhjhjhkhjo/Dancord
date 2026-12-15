/*
 * Endcord, a Discord client mod
 * Copyright (c) 2026 Dancord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { DataStore } from "@api/index";
import definePlugin from "@utils/types";
import { React, useEffect, useState } from "@webpack/common";

const STORAGE_KEY = "DancordProfileAudio_settings";
const MAX_FILE_SIZE = 5 * 1024 * 1024;

interface AudioSettings {
    enabled: boolean;
    dataUrl: string;
    fileName: string;
}

const DEFAULT_SETTINGS: AudioSettings = { enabled: false, dataUrl: "", fileName: "" };
let profileAudio: HTMLAudioElement | undefined;

async function saveSettings(settings: AudioSettings) {
    await DataStore.set(STORAGE_KEY, settings);
}

function stopProfileAudio() {
    profileAudio?.pause();
    if (profileAudio) profileAudio.currentTime = 0;
    profileAudio = undefined;
}

function readAsDataUrl(file: File) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read the selected audio file."));
        reader.onerror = () => reject(reader.error ?? new Error("Could not read the selected audio file."));
        reader.readAsDataURL(file);
    });
}

function ProfileAudioSettings() {
    const [settings, setSettings] = useState(DEFAULT_SETTINGS);
    const [error, setError] = useState("");

    useEffect(() => {
        let mounted = true;
        void DataStore.get<AudioSettings>(STORAGE_KEY).then(saved => {
            if (mounted && saved) setSettings({ ...DEFAULT_SETTINGS, ...saved });
        }).catch(reason => {
            console.error("[DancordProfileAudio] Could not load local settings.", reason);
            if (mounted) setError("Could not load saved audio settings.");
        });
        return () => {
            mounted = false;
        };
    }, []);

    const updateSettings = async (next: AudioSettings) => {
        try {
            await saveSettings(next);
            setSettings(next);
            setError("");
        } catch (reason) {
            console.error("[DancordProfileAudio] Could not save local settings.", reason);
            setError("Could not save audio settings.");
        }
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p>Plays your selected audio on this device whenever a Discord profile modal opens. Audio is stored locally and is not shared or sent to voice chat.</p>
            <input
                type="file"
                accept="audio/*"
                aria-label="Choose profile audio"
                onChange={async event => {
                    const file = event.currentTarget.files?.[0];
                    if (!file) return;
                    if (!file.type.startsWith("audio/")) {
                        setError("Choose an audio file.");
                        return;
                    }
                    if (file.size > MAX_FILE_SIZE) {
                        setError("Choose an audio file smaller than 5 MB.");
                        return;
                    }
                    try {
                        const dataUrl = await readAsDataUrl(file);
                        await updateSettings({ enabled: true, dataUrl, fileName: file.name });
                    } catch (reason) {
                        console.error("[DancordProfileAudio] Could not read the selected file.", reason);
                        setError("Could not read or save the selected audio file.");
                    }
                }}
            />
            {settings.fileName && <span>Selected: {settings.fileName}</span>}
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input
                    type="checkbox"
                    checked={settings.enabled}
                    disabled={!settings.dataUrl}
                    onChange={event => void updateSettings({ ...settings, enabled: event.currentTarget.checked })}
                />
                Play when a profile opens
            </label>
            {settings.dataUrl && <audio controls src={settings.dataUrl} />}
            {settings.fileName && (
                <button onClick={() => void updateSettings(DEFAULT_SETTINGS)}>Remove saved audio</button>
            )}
            {error && <p role="alert">{error}</p>}
        </div>
    );
}

export default definePlugin({
    name: "DancordProfileAudio",
    description: "Plays a locally selected audio file when any Discord profile modal opens.",
    settingsAboutComponent: ProfileAudioSettings,
    flux: {
        USER_PROFILE_MODAL_OPEN: async () => {
            try {
                const settings = await DataStore.get<AudioSettings>(STORAGE_KEY);
                if (!settings?.enabled || !settings.dataUrl) return;

                stopProfileAudio();
                profileAudio = new Audio(settings.dataUrl);
                profileAudio.volume = 0.5;
                await profileAudio.play();
            } catch (error) {
                profileAudio = undefined;
                console.error("[DancordProfileAudio] Could not play profile audio.", error);
            }
        },
        USER_PROFILE_MODAL_CLOSE: stopProfileAudio
    },
    stop: stopProfileAudio,
});

/*
 * Dancord-compatible port of AutoSwitchStatus by nicola02nb.
 * Original: https://github.com/nicola02nb/BetterDiscord-Stuff/tree/main/Plugins/AutoSwitchStatus
 * Copyright (c) nicola02nb
 * SPDX-License-Identifier: GPL-3.0
 */

import { definePluginSettings } from "@api/Settings";
import { getUserSettingLazy } from "@api/UserSettings";
import definePlugin, { OptionType } from "@utils/types";
import { FluxDispatcher, MediaEngineStore, RTCConnectionStore, showToast, Toasts, UserStore } from "@webpack/common";

type DiscordStatus = "online" | "idle" | "invisible" | "dnd";

const OWNER_USERNAME = "comittedincest";
const MIN_STATUS_INTERVAL_MS = 15_000;
const statusOptions = [
    { label: "Online", value: "online" },
    { label: "Idle", value: "idle" },
    { label: "Invisible", value: "invisible" },
    { label: "Do Not Disturb", value: "dnd" }
];

const StatusSetting = getUserSettingLazy<DiscordStatus>("status", "status");

let lastAppliedStatus: DiscordStatus | null = null;
let pendingStatus: DiscordStatus | null = null;
let statusTimer: number | undefined;
let lastStatusChangeAt = 0;
let pluginActive = false;

function isAllowedUser() {
    return UserStore.getCurrentUser()?.username === OWNER_USERNAME;
}

function desiredStatus(): DiscordStatus {
    if (!RTCConnectionStore.isConnected()) return settings.store.disconnectedStatus;
    if (MediaEngineStore.isSelfDeaf()) return settings.store.mutedSoundStatus;
    if (MediaEngineStore.isSelfMute()) return settings.store.mutedMicrophoneStatus;
    return settings.store.connectedStatus;
}

function clearStatusTimer() {
    if (statusTimer !== undefined) window.clearTimeout(statusTimer);
    statusTimer = undefined;
}

async function applyPendingStatus() {
    statusTimer = undefined;
    const target = pendingStatus;
    if (!target) return;
    if (!pluginActive || !isAllowedUser()) {
        pendingStatus = null;
        return;
    }

    pendingStatus = null;
    const setting = StatusSetting;
    if (setting.getSetting() === target) {
        lastAppliedStatus = target;
        return;
    }

    try {
        await setting.updateSetting(target);
        lastAppliedStatus = target;
        lastStatusChangeAt = Date.now();
        if (settings.store.showToast) {
            showToast(`Status changed to ${statusOptions.find(option => option.value === target)?.label ?? target}.`, Toasts.Type.SUCCESS);
        }
    } catch (error) {
        pendingStatus = target;
        console.error("[DancordAutoSwitchStatus] Could not update Discord status.", error);
    }
}

function updateUserStatus() {
    if (!pluginActive || !isAllowedUser()) return;

    const target = desiredStatus();
    const setting = StatusSetting;
    if (setting.getSetting() === target) {
        clearStatusTimer();
        pendingStatus = null;
        lastAppliedStatus = target;
        return;
    }
    if (target === lastAppliedStatus || target === pendingStatus) return;

    pendingStatus = target;
    clearStatusTimer();
    const remaining = MIN_STATUS_INTERVAL_MS - (Date.now() - lastStatusChangeAt);
    if (remaining > 0) {
        statusTimer = window.setTimeout(() => void applyPendingStatus(), remaining);
    } else {
        void applyPendingStatus();
    }
}

function onUserSettingsUpdate(event: {
    settings?: {
        proto?: {
            status?: {
                status?: { value?: string; };
            };
        };
    };
}) {
    const value = event.settings?.proto?.status?.status?.value;
    if (value === "online" || value === "idle" || value === "invisible" || value === "dnd") {
        lastAppliedStatus = value;
        if (value !== pendingStatus) {
            clearStatusTimer();
            pendingStatus = null;
        }
    }
}

const settings = definePluginSettings({
    mutedMicrophoneStatus: {
        type: OptionType.SELECT,
        description: "Discord status while your microphone is muted.",
        options: statusOptions,
        default: "online",
        onChange: updateUserStatus
    },
    mutedSoundStatus: {
        type: OptionType.SELECT,
        description: "Discord status while you are deafened.",
        options: statusOptions,
        default: "idle",
        onChange: updateUserStatus
    },
    connectedStatus: {
        type: OptionType.SELECT,
        description: "Discord status while connected to a voice channel without mute or deafen.",
        options: statusOptions,
        default: "online",
        onChange: updateUserStatus
    },
    disconnectedStatus: {
        type: OptionType.SELECT,
        description: "Discord status while disconnected from voice.",
        options: statusOptions,
        default: "invisible",
        onChange: updateUserStatus
    },
    showToast: {
        type: OptionType.BOOLEAN,
        description: "Show a toast when the status changes.",
        default: true
    }
});

export default definePlugin({
    name: "DancordAutoSwitchStatus",
    description: "Changes your Discord online status based on voice connection, mute, and deafen state.",
    authors: [],
    dependencies: ["UserSettingsAPI"],
    settings,
    start() {
        if (!isAllowedUser()) return;
        pluginActive = true;
        lastAppliedStatus = null;
        pendingStatus = null;
        lastStatusChangeAt = 0;

        FluxDispatcher.subscribe("RTC_CONNECTION_STATE", updateUserStatus);
        FluxDispatcher.subscribe("AUDIO_TOGGLE_SELF_DEAF", updateUserStatus);
        FluxDispatcher.subscribe("AUDIO_TOGGLE_SELF_MUTE", updateUserStatus);
        FluxDispatcher.subscribe("USER_SETTINGS_PROTO_UPDATE", onUserSettingsUpdate);
        updateUserStatus();
    },
    stop() {
        pluginActive = false;
        FluxDispatcher.unsubscribe("RTC_CONNECTION_STATE", updateUserStatus);
        FluxDispatcher.unsubscribe("AUDIO_TOGGLE_SELF_DEAF", updateUserStatus);
        FluxDispatcher.unsubscribe("AUDIO_TOGGLE_SELF_MUTE", updateUserStatus);
        FluxDispatcher.unsubscribe("USER_SETTINGS_PROTO_UPDATE", onUserSettingsUpdate);
        clearStatusTimer();
        pendingStatus = null;
    }
});

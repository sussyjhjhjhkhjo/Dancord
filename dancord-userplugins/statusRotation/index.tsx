/*
 * Endcord, a Discord client mod
 * Copyright (c) 2026 Dancord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";
import { React, useEffect, useState, UserStore } from "@webpack/common";

const DEFAULT_STATUSES = "Working\nGaming\nListening to music";
const isAllowedUser = () => UserStore.getCurrentUser()?.username === "comittedincest";

function StatusRotationSettings() {
    const [statusList, setStatusList] = useState(DEFAULT_STATUSES);
    const [currentIndex, setCurrentIndex] = useState(0);
    const [running, setRunning] = useState(false);
    const statuses = statusList.split(/\r?\n/).map(status => status.trim()).filter(Boolean);

    useEffect(() => {
        if (!isAllowedUser() || !running || statuses.length < 2) return;
        const timer = setInterval(() => {
            setCurrentIndex(index => (index + 1) % statuses.length);
        }, 1000);
        return () => clearInterval(timer);
    }, [running, statuses.length]);

    if (!isAllowedUser()) {
        return <p>This plugin is only available to Discord user @comittedincest.</p>;
    }

    const currentStatus = statuses[currentIndex % Math.max(statuses.length, 1)] ?? "";

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <p>Cycles through these status labels every second in this local preview only. It does not change your Discord status or send updates.</p>
            <textarea
                value={statusList}
                onChange={event => {
                    setStatusList(event.currentTarget.value);
                    setCurrentIndex(0);
                }}
                aria-label="Local status labels, one per line"
                rows={5}
                style={{ resize: "vertical" }}
            />
            <div style={{ padding: 12, borderRadius: 8, background: "var(--background-secondary)" }}>
                Local status: <strong>{currentStatus || "Add at least one status above"}</strong>
            </div>
            <button
                disabled={statuses.length < 2}
                onClick={() => {
                    setCurrentIndex(0);
                    setRunning(value => !value);
                }}
            >
                {running ? "Stop preview" : "Start one-second preview"}
            </button>
        </div>
    );
}

export default definePlugin({
    name: "DancordStatusRotation",
    description: "Cycles through local status labels every second without changing Discord presence.",
    settingsAboutComponent: StatusRotationSettings,
});

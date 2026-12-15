/*
 * Endcord, a Discord client mod
 * Copyright (c) 2026 Dancord contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import definePlugin from "@utils/types";
import { React, useEffect, useState } from "@webpack/common";

function LocalToolsPanel() {
    const [game, setGame] = useState("My game");
    const [time, setTime] = useState("1h 23m");
    const [audioUrl, setAudioUrl] = useState("");
    const [audioName, setAudioName] = useState("");

    useEffect(() => {
        return () => {
            if (audioUrl) URL.revokeObjectURL(audioUrl);
        };
    }, [audioUrl]);

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <h3>Local game-time badge preview</h3>
            <p>This is a visual preview only. It does not change Discord activity or reported playtime.</p>
            <label>
                Game name{" "}
                <input value={game} onChange={event => setGame(event.currentTarget.value)} />
            </label>
            <label>
                Time{" "}
                <input value={time} onChange={event => setTime(event.currentTarget.value)} />
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, padding: 12, borderRadius: 8, background: "var(--background-secondary)" }}>
                <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--status-positive)" }} />
                <span>Playing {game || "a game"}</span>
                <strong style={{ marginLeft: "auto" }}>{time || "0m"}</strong>
            </div>

            <h3>Local soundboard</h3>
            <p>Audio plays on this device only; it is not sent to voice chat or your microphone.</p>
            <input
                type="file"
                accept="audio/*"
                aria-label="Choose a local audio file"
                onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    if (!file) return;
                    setAudioName(file.name);
                    setAudioUrl(URL.createObjectURL(file));
                }}
            />
            {audioUrl && (
                <>
                    <span>{audioName}</span>
                    <audio controls src={audioUrl} />
                    <button onClick={() => {
                        setAudioName("");
                        setAudioUrl("");
                    }}>Clear audio</button>
                </>
            )}
        </div>
    );
}

export default definePlugin({
    name: "DancordLocalTools",
    description: "Local-only game-time badge preview and soundboard.",
    settingsAboutComponent: LocalToolsPanel,
});

# Dancord

A lightweight desktop wrapper for Discord's official web client, with a combined
directory for the Equicord, Vencord, and Endcord plugin ecosystems.

## Run from source

Requires Node.js 22 or newer.

```sh
npm ci
npm start
```

## Download for Windows

The GitHub Actions workflow builds a Windows installer on each push to `main`.
Download the `Dancord-Windows-Installer` artifact from the latest successful
[Windows build](https://github.com/sussyjhjhjhkhjo/unified-discord-client/actions/workflows/windows-build.yml).
The installer is unsigned and may show a Windows SmartScreen warning.
The app uses an original Dancord chat-bubble icon rather than Discord's logo.

## What this prototype does

- Opens Discord's official web client in a desktop window.
- Brings the three upstream plugin catalogs together in one searchable view.
- Keeps each catalog labeled with its original source and opens the upstream
  project for details and installation.
- Saves bookmarked plugin sources in the app's local profile.
- Includes a local-only game-time badge preview with editable title and time.
- Includes a local soundboard for playing user-selected audio on this device.

This does not bundle Discord's proprietary client files, or inject, install, or
execute third-party plugins. Equicord,
Vencord, and Endcord are separate client modifications with their own runtime
and compatibility requirements; plugin compatibility is not implied by sharing
a catalog. Client modifications may violate Discord's Terms of Service. Review
each project's documentation and make your own decision before installing.
The game-time badge is a cosmetic preview stored locally; it does not change or
broadcast Discord activity or playtime. Soundboard clips play locally only and
are not sent to voice channels or microphones.

## Sources

- [Equicord](https://github.com/Equicord/Equicord)
- [Vencord](https://github.com/Vendicated/Vencord)
- [Endcord](https://github.com/Endcord/Endcord)

# Dancord

Dancord is a Windows desktop client based on Endcord Desktop and its plugin
runtime. Endcord is a Vencord fork and includes many plugins contributed by
Equicord. The combined runtime ships Endcord's built-in plugin library; plugins
exclusive to other forks may still need individual ports and are not assumed
compatible.

## Build and run

Requires Node.js 22 or newer, pnpm 11.9.0, and Git with submodule support.

```sh
git clone --recurse-submodules https://github.com/sussyjhjhjhkhjo/unified-discord-client.git
cd unified-discord-client
npm run build:dancord
npm start
```

The build stages the pinned Endcord and Endcord Desktop sources, disables
upstream self-updating, and produces a portable Windows app in
`build/staging/endcord/dist/Dancord-win32-x64/`.

## Download for Windows

Download the `Dancord-Windows-Client` artifact from the latest successful
[Windows build](https://github.com/sussyjhjhjhkhjo/unified-discord-client/actions/workflows/windows-build.yml).
The artifact is a portable app ZIP, not an installer. It is unsigned and may
show a Windows SmartScreen warning.

The app and tray use the supplied Dancord icon. Discord's proprietary client
files are loaded from Discord and are not bundled.

## Plugins and terms

Plugins are managed through Endcord's in-client plugin settings. Dancord pins
the upstream sources in `vendor/`; changing them requires reviewing and
testing the updated plugin runtime. Client modifications may violate Discord's
Terms of Service. Review upstream documentation before enabling plugins.

Dancord also includes a local-only game-time badge preview and soundboard in
the `DancordLocalTools` plugin. The preview does not change Discord presence or
reported playtime, and selected audio plays only on the local device.

The `DancordProfileAudio` plugin can play a locally selected audio clip when a
profile modal opens. `DancordStatusRotation` cycles through status labels in a
local preview once per second; it does not update Discord presence or send
status changes.

Endcord, Endcord Desktop, Vencord, and Equicord are GPL-3.0-or-later projects.
Dancord preserves their notices and license in the staged application. See
`LICENSE` and `vendor/` for the upstream source and pinned revisions.

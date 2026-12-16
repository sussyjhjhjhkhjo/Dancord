# Dancord

Dancord is a Windows desktop client based on Endcord Desktop and its plugin
runtime. Endcord is a Vencord fork and includes many plugins contributed by
Equicord. The combined runtime ships Endcord's built-in plugin library; plugins
exclusive to other forks may still need individual ports and are not assumed
compatible.

If you find Dancord useful, you can optionally [star the repository](https://github.com/NotGigachad100/Dancord).

## Build and run

Requires Node.js 22 or newer, pnpm 11.9.0, and Git with submodule support.

```sh
git clone --recurse-submodules https://github.com/NotGigachad100/Dancord.git
cd Dancord
npm run build:dancord
npm start
```

The build stages the pinned Endcord and Endcord Desktop sources, disables
upstream self-updating, and produces a portable Windows app in
`build/staging/endcord/dist/Dancord-win32-x64/`.

## Download for Windows

Download the `Dancord-Windows-Client` artifact from the latest successful
[Windows build](https://github.com/NotGigachad100/Dancord/actions/workflows/windows-build.yml).
The artifact is a portable app ZIP, not an installer. It is unsigned and may
show a Windows SmartScreen warning.

The app and tray use the supplied Dancord icon. Discord's proprietary client
files are loaded from Discord and are not bundled.

## Plugins and terms

Plugins are managed through Endcord's in-client plugin settings. Dancord pins
the upstream sources in `vendor/`; changing them requires reviewing and
testing the updated plugin runtime. Client modifications may violate Discord's
Terms of Service. Review upstream documentation before enabling plugins.

Dancord's plugin-directory page includes a local-only game-time badge preview.
It does not change Discord presence or reported playtime.

`DancordProfileAudio` lets each Dancord user upload one audio clip for their
profile. When a Dancord user opens that profile, the clip plays locally on
their device; it is not broadcast to voice chat or sent to Discord.
`DancordStatusRotation` cycles through status labels in a local preview once
per second without changing Discord presence. `DancordAutoSwitchStatus`
changes your Discord online status based on voice, mute, and deafen state.
`DancordStatusRotation` and `DancordAutoSwitchStatus` are gated to the signed-in
Discord username `comittedincest`. The passcode lock only deters casual
snooping; it cannot secure your Discord account or protect against someone
with access to your computer.

`DancordCustomBadges` is enabled by default. Every Dancord user can create and
manage up to 50 cosmetic badges for their own profile. Dancord clients fetch
the badges for each profile as it opens; badges are rendered by this plugin and
are not added to Discord. Clients must use the same registry URL to share
badges. The registry API is publicly reachable, so this is a client-side
visibility convention, not a way to protect sensitive images or data.

The shared registry is a dependency-free Node.js service that stores badge
registries and audio clips on local disk. Run it on a host with persistent
storage as a single service instance, and expose it over HTTPS (for example,
behind a reverse proxy). Do not use an ephemeral/serverless filesystem or run
multiple service instances against the same data directory. In the Discord
Developer Portal, create an OAuth application and add the exact callback URL
`https://<your-domain>/oauth/callback` to its OAuth2 redirect URLs. Configure
the service from the repository root:

```sh
cp server/.env.example server/.env
# Set the OAuth client ID and secret, exact HTTPS callback URL, and a random 32+ character session secret in server/.env.
npm run start:registry
```

Set a long random value for `DANCORD_SESSION_JWT_SECRET` (for example, generate
one with `openssl rand -base64 48`) and keep `server/.env` private. Keep
`server/data/` on persistent storage and back it up. Each Dancord user enters
the same `https://<your-domain>` service URL in the Custom Badges or Profile
Audio settings. Users link their own Discord account before publishing badges
or uploading audio; OAuth requests only the `identify` scope. Profile audio is
limited to 5 MB per user. Run the registry tests with `npm run test:registry`.

`DancordPasscodeLock` is a Dancord-native implementation inspired by the
MIT-licensed PasscodeLock plugin by arg0NNY. Custom userplugins run in Dancord's
desktop client and are not supported inside the official Discord mobile app.

Endcord, Endcord Desktop, Vencord, and Equicord are GPL-3.0-or-later projects.
Dancord preserves their notices and license in the staged application. See
`LICENSE` and `vendor/` for the upstream source and pinned revisions.

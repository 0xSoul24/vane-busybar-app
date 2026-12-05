# Vane Busy Bar: development

Server setup in detail, troubleshooting, building, packaging and the code behind the app. [README.md](./README.md) is the user-facing description; the BUSY Bar Apps Catalog shows it as the app's page.

The app replaces the Python bridge (`barmc`) that ships with the `vane-busybar` plugin: no computer has to run next to the Bar. The screens, alerts, focus mode and controls are ported from the bridge's `state.py`.

```
Paper + vane-busybar ◀──polls (Wi-Fi)── this app, on the BUSY Bar
                     ◀──requests────────
```

## Server setup

1. **The server needs vane-busybar with poll mode** (`GET /events?poll`). Older versions only offer the event stream, which the Bar's firmware cannot hold open; the app then shows `UPDATE VANE`.
2. **The server's `Tls` must be `keystore` or `off`.** The Bar only trusts certificates from public certificate authorities and cannot pin a key, so it rejects the self-signed certificate of the default `Tls: auto` and the app shows `TLS AUTO / NOT SUPPORTED`. On a public server with a domain, `off` behind a TLS reverse proxy such as Caddy is simplest: the proxy gets and renews a Let's Encrypt certificate and forwards to the plugin on localhost. `keystore` takes a certificate you manage yourself. See TLS in the plugin's `Module.md`.
3. Install the app (see [Getting started](#getting-started)), run `/busybar link` in game, and paste the whole pairing string into the app's **Pairing string** setting, from the Bar's web interface or the BUSY app. Behind a reverse proxy it looks like `<token>@mc.example.com`; with `Tls: off` on a LAN, `http://<token>@192.168.1.10:9123`.

## Behind a Velocity proxy

On a network running [vane-velocity](https://github.com/oddlama/vane), the proxy serves the Bar for every server, so one pairing follows the player across servers. The [minecraft-server](https://github.com/oddlama/minecraft-server) installer sets this up when you give it a domain:

- vane-velocity's `config.toml` `[BusyBar]`: `Enabled = true`, `Bind = "127.0.0.1"`, `Port = 9123`, `Tls = "off"`, `PublicUrl = "https://mc.example.com"`.
- Caddy serves `mc.example.com` on port 443 with `reverse_proxy 127.0.0.1:9123`.
- Each server's vane-busybar config points `ProxyLinkAddress` at the proxy's `[BusyBar.Link]`, with the same secret.

Run `/busybar link` on the proxy (any server, while connected through it); its pairing string is `<token>@mc.example.com`.

Treat the pairing string like a password: it lets anyone read your events and switch your focus mode on that server. The setting is masked in the UI.

## What the Bar shows

Idle screens rotate every 5 seconds; the wheel flips through them: players online and TPS (with the server icon), the world clock, bedtime, a slime chunk you stand in, and your current region. An autostop countdown, focus mode and a stopped server pin their own screen.

Events appear as alerts on top, most important first: joins and quits with the player's face, advancements, portals, night skips, lag, visitors in your regions, autostop. More than three of a kind within 5 seconds fold into one counting card.

| Control | Does |
|---|---|
| OK | aborts a pending autostop, if you may; otherwise dismisses the alert |
| BACK | dismisses the alert; with none on screen, leaves the app |
| START | switches focus mode: the server tags you `[Busy]`, and only critical alerts get through |
| Wheel | flips through the idle screens |

Moving the selector to BUSY closes the app, since the firmware shows its own BUSY screen; switch focus mode with START, or with `/busybar busy` in game.

## Troubleshooting

The app logs the reason with `console.error`; the Bar's screen shows a short version.

| Screen | Meaning | Fix |
|---|---|---|
| `NOT PAIRED / SEE SETTINGS` | The **Pairing string** setting is empty | Paste the line from `/busybar link` |
| `BAD PAIRING / …` | The setting holds no token or no server | Copy the whole line again |
| `TLS AUTO / NOT SUPPORTED` | The string ends in `#sha256=`, from `Tls: auto` | Set `Tls` to `keystore`, or `off` behind a TLS reverse proxy, and link again |
| `NO SERVER / RETRYING` | Every poll fails | See below |
| `NO SERVER / NO WI-FI` | The Bar is offline | Check its Wi-Fi |
| `TLS FAILED / CHECK CERT` | The Bar rejected the server's certificate | Use a certificate from a public authority for that exact name |
| `UPDATE VANE / SERVER TOO OLD` | The plugin that serves the Bar has no poll mode; behind Velocity that is vane-velocity | Update it |
| `TOKEN REJECTED / RUN /BUSYBAR LINK` | The token was revoked or replaced | Run `/busybar link` and paste the new line |
| `SERVER OFF / WAITING...` | Connected; the Minecraft server is stopped | Nothing; it updates when the server starts |

For `NO SERVER / RETRYING`, first check the server from any computer: `curl -s -o /dev/null -w "%{http_code}\n" https://mc.example.com/events` should print `401`.

- **`401`, the Bar still fails:** look at the pairing string. Behind a reverse proxy it must be `<token>@mc.example.com`, without `http://` or `:9123`. If it has them, the server's `PublicUrl` lacks `https://`; fix it, restart, and link again. Otherwise the home router may not reach its own public address from inside: open the URL from a phone on the Bar's Wi-Fi.
- **`502`:** the reverse proxy reaches nothing. The plugin, or the Velocity proxy, is down or still serving HTTPS (`Tls` must be `off` behind the reverse proxy).
- **Timeout:** port 443 is not forwarded to the server.

## How it differs from the bridge

The Bar's firmware (tested on 1.3.1, API 27.14.0) shapes a few choices; see the comments in `src/stream.ts` and `src/png.ts`:

- **Polling instead of a stream.** The firmware ends any `fetch` that receives nothing for 5 seconds, and it reboots the Bar when an app is quit while a body reader's `read()` is pending. So the app never opens a reader: it polls the plugin, which answers at once when events are queued and after 3 seconds otherwise, and reads each answer whole with `text()`. Events between polls wait on the server, so none are lost.
- **No key pinning**, hence `Tls: keystore` or `off`, usually behind a TLS reverse proxy (above).
- **Images.** Apps cannot upload assets to the Bar, so every icon is sent inline as an XPM bitmap. Player faces and the server icon are decoded from PNG on the Bar and reduced to 31 colours; the decoded server icon is kept in `localStorage` per ETag, since decoding takes the Bar about three seconds.
- **No progress bars**, like the bridge's Bar output: countdowns are text.

## Getting started

```sh
npm install
npm run build         # build the app into dist/io.github.0xsoul24.vane-busybar.tgz
npm run app:install   # install it on the BUSY Bar connected over USB
npm run app:run       # launch the installed app
```

Dependencies are installed with npm: the BUSY Bar Apps Catalog builds from `package-lock.json` and does not accept `bun.lock`. The tests run with [Bun](https://bun.sh), which needs no lock file of its own. When dependencies change, regenerate the lock from scratch (`rm -rf node_modules package-lock.json && npm install`), so that it lists every platform's optional packages and `npm ci` accepts it.

The app's id is `io.github.0xsoul24.vane-busybar`, set in `src/appmeta/manifest.json`. An id is `<namespace>.<app>`, at most 32 characters, made of Latin letters, digits, underscores, dashes, and dots, and not starting with a dot. If yours still says `app.example`, change it to your own namespace before publishing.

## Layout

`src/` is the app — everything in it is yours to edit.

The entry point is `src/main.ts` (or `src/main.js`). The name is fixed: the build turns it into `scripts/main.js`, the file the BUSY Bar starts. Any imported modules are emitted as separate files alongside it in `scripts/`, unless `npm run build -- --bundle` inlines them.

`src/main.ts` is run from top to bottom, not imported: it starts the app by calling `main()` at the end and must not export anything. Imported modules can use standard exports.

```
my-app/
├── src/                          the app
│   ├── main.ts                   the entry point: function main(), called at the end
│   ├── appmeta/
│   │   ├── manifest.json         id, name, version, api_version
│   │   ├── settings.json         the settings screen — optional
│   │   ├── icon_front_8x8.png    front icon, 8×8 color — optional
│   │   └── icon_back_11x11.png   back icon, 11×11 grayscale — optional
│   ├── images/
│   ├── animations/
│   └── sounds/
├── shared/                       app-level helpers, imported as @shared/*
```

Both icons are optional; without them a default is used.

## Resources

Anything in `src/` that isn't a source file is copied into the package, sorted by what the BUSY Bar can read:

| Extension | Destination |
| --- | --- |
| `.png` `.image` | `images/` |
| `.anim` | `animations/` |
| `.snd` | `sounds/` |
| anything else | `resources/` |

A file in `src/images`, `src/animations` or `src/sounds` keeps its folder as long as the BUSY Bar reads its format.

`images/`, `animations/` and `sounds/` hold only those formats. An image, animation or sound in another format — `.jpg`, `.gif`, `.svg`, `.wav`, `.mp3` and the like — goes to `resources/`, and the build warns that the device cannot read it.

Everything the app draws goes through the layout helpers in `@busy-app/busy-lib`: build a tree out of `row` / `column` / `stack`, hand it to `render()`, and send the result with `device.DisplayDraw()`. The screen is 72×16 pixels.

## Input

`listen("input", handler)` delivers the device keys: `ok`, `start` and `back` with a `press` / `release` / `short` / `long` / `repeat` action, and `encoder` with a `delta` of `1` or `-1`. It returns an unbind function.

Use `short` as the default action for a button press: it fires once, after a normal press and release. `press` fires immediately on key down and is followed by `short`, so handling `press` as a tap can react twice. Use `long` and `repeat` for hold gestures.

## Commands

| Command | Description |
| --- | --- |
| `npm run build` | empties `dist/` and builds the package into `dist/io.github.0xsoul24.vane-busybar.tgz` |
| `npm run build -- --emit dir` | leaves the `io.github.0xsoul24.vane-busybar/` folder instead of the `.tgz` |
| `npm run build -- --emit both` | leaves the folder and the `.tgz` |
| `npm run build -- --out <path>` | builds into `<path>` instead, replacing only this app's package there |
| `npm run build -- --tgz-name <name>` | names the `.tgz`, e.g. `"{id}-{version}.tgz"` |
| `npm run build -- --no-minify` | readable output, for debugging |
| `npm run build -- --bundle` | inlines every module into one `main.js` |
| `npm run build -- --addr <host>` | sets the BUSY Bar address the app connects to, `localhost` by default |
| `npm run typecheck` | type-checks the app |
| `npm run test` | runs the tests in `tests/` with Bun, off the device |
| `npm run app:install` | installs `dist/io.github.0xsoul24.vane-busybar.tgz` on the BUSY Bar; build it first with `npm run build` |
| `npm run app:uninstall` | removes the app from the BUSY Bar, keeping its settings |
| `npm run app:run` | launches the installed app |
| `npm run app:stop` | quits the running app |

The four `app:` commands talk to the BUSY Bar connected over USB. For a device connected over Wi-Fi, pass `--addr <host>` with its network IP address or hostname, and `--password <password>` if password protection is enabled:

```sh
npm run app:install -- --addr <host>
npm run app:install -- --addr <host> --password <password>
```

## Build output

The package folder is named after the app id:

```
dist/
└── io.github.0xsoul24.vane-busybar/
    ├── appmeta/manifest.json
    ├── scripts/main.js
    └── images/ animations/ sounds/ resources/
```

By default the build packs that folder into `dist/io.github.0xsoul24.vane-busybar.tgz`, with the folder itself at the root of the archive, and removes the folder; `--emit dir` keeps only the folder, `--emit both` keeps both. `--tgz-name` gives the archive another name; `{id}` and `{version}` in it are replaced with the manifest values.

## Releasing

Pushing a git tag matching the manifest `version` (e.g. `0.1.0`) builds the app and attaches `io.github.0xsoul24.vane-busybar-<version>.tgz` to a GitHub release. The release notes open with the app's name, id, version and API version. The release fails when the tag differs from the manifest `version`.

## Manifest

`src/appmeta/manifest.json` carries the app's identity and a couple of knobs (see the [apps documentation](https://github.com/busy-app/busybar-firmware/blob/dev/documentation/JavaScript%20Applications.dox.md)):

| Field | Description |
| --- | --- |
| `format_version` | manifest format, `1` — required |
| `id` | up to 32 characters — required |
| `name` | display name — required |
| `version` | semver, e.g. `1.0.0` — required |
| `api_version` | minimum BUSY Bar HTTP API version the app needs, e.g. `27.12.0` — required |
| `description`, `author` | free form, default `""` |
| `heap_size_kib` | memory for the app heap, 1–512, default 128 |
| `debug` | when true, shown only in developer mode, default false |

Raise `heap_size_kib` if the app runs out of memory.

## Node version

The app builds on Node 24 — the version in `.nvmrc` and the range `engines` allows. Node 26 breaks the build and is excluded. With `fnm` or `nvm` installed, `fnm use` / `nvm use` picks the right one up from `.nvmrc`.

## Settings

To give the app a settings screen, add `src/appmeta/settings.json` describing the fields, then read the stored values:

```ts
import { loadValues } from "@shared/settings";

const values = await loadValues(manifest.id);
```

`loadValues()` returns `null` when nothing is stored yet — use the defaults. Without the runtime's `Settings` global it reads `GET /api/apps/settings`, the one settings endpoint apps may call.

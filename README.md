# Vane for BUSY Bar

Shows your [vane](https://github.com/oddlama/vane) Minecraft server on the BUSY Bar: who is online, the world clock, bedtime, your region and live alerts from the game. The app runs on the Bar itself and talks to the server over Wi-Fi, so no computer has to run next to it.

## What the Bar shows

Idle screens rotate every 5 seconds:

- **Players**: players online and the server's TPS, with the server icon
- **World time**: the in-game time, day or night
- **Bedtime**: at night, how many players sleep and how many more are needed
- **Slime chunk**: while you stand in one
- **Region**: the vane region you are in, and whether you may build there

An autostop countdown, focus mode and a stopped server pin their own screen.

**Focus mode** tags you [Busy] on the server and runs a 25-minute focus timer. Only critical alerts get through; when you leave it, the Bar sums up what you missed.

Events appear as alerts on top, most important first: joins and quits with the player's face, advancements, portals, night skips, lag, visitors in your regions and autostop. More than three of a kind within 5 seconds fold into one counting card.

## Controls

- **OK**: abort a pending autostop, if you may; otherwise dismiss the alert
- **BACK**: dismiss the alert; with none on screen, quit
- **START**: switch focus mode on or off
- **Wheel**: flip through the idle screens

Moving the selector to BUSY closes the app, since the Bar shows its own BUSY screen. Switch focus mode with START, or with /busybar busy in game.

## Server setup

1. The server runs vane with the **vane-busybar** module, in a version with poll mode. An older one makes the app show UPDATE VANE.
2. Its **Tls** setting is **keystore** or **off**. The Bar only trusts certificates from public authorities, so it rejects the self-signed certificate of the default Tls auto. On a public server with a domain, off behind a TLS reverse proxy such as Caddy is simplest.
3. Run **/busybar link** in game and paste the whole line into the app's **Pairing string** setting, from the Bar's web interface or the BUSY app. Behind a reverse proxy it looks like token@mc.example.com.

On a network behind a vane-velocity proxy, the proxy serves the Bar for every server, so one pairing follows you across servers.

Treat the pairing string like a password: it lets anyone read your events and switch your focus mode on that server. The setting is masked.

## Troubleshooting

The screen names the problem:

- **NOT PAIRED**: the Pairing string setting is empty. Paste the line from /busybar link.
- **BAD PAIRING**: the setting holds no token or no server. Copy the whole line again.
- **TLS AUTO / NOT SUPPORTED**: the server uses Tls auto. Set it to keystore, or off behind a TLS reverse proxy, and link again.
- **NO SERVER / RETRYING**: the server can't be reached. Check its address, port forwarding and reverse proxy.
- **NO SERVER / NO WI-FI**: the Bar is offline. Check its Wi-Fi.
- **TLS FAILED / CHECK CERT**: the Bar rejected the certificate. Use one from a public authority for that exact name.
- **UPDATE VANE / SERVER TOO OLD**: the plugin has no poll mode. Update it (vane-velocity, behind a proxy).
- **TOKEN REJECTED**: the token was revoked or replaced. Run /busybar link and paste the new line.
- **SERVER OFF / WAITING...**: connected, and the Minecraft server is stopped. The app updates when it starts.

## License

MIT. Minecraft is a trademark of Mojang Synergies AB; this app is not affiliated with or endorsed by Mojang or Microsoft.

Detailed server setup (Caddy, Velocity), troubleshooting and building from source: see [DEVELOPMENT.md](https://github.com/0xSoul24/vane-busybar-app/blob/master/DEVELOPMENT.md).

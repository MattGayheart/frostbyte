# FrostByte on a home server or NAS

FrostByte also comes as a Docker image, for a computer that is always on: a home
server, a NAS (Synology, QNAP, Unraid, TrueNAS) or a Raspberry Pi. It then
checks watched channels while your own computer is off, and every phone, tablet
and computer on your network opens it in a browser.

The image works on 64-bit PCs (x64) and 64-bit ARM (such as a Raspberry Pi 4 or 5).

## Start it

With Docker Compose, put [compose.yaml](../compose.yaml) in a folder of its own,
change `TZ` to your time zone, then run this in that folder:

```
docker compose up -d
```

Or with Docker alone:

```
docker run -d --name frostbyte --restart unless-stopped --stop-timeout 30 -p 8787:8787 \
  -v ./frostbyte-data:/data -v ./downloads:/downloads -e TZ=Europe/London \
  ghcr.io/mattgayheart/frostbyte:latest
```

Then open `http://<the server's address>:8787` on any device on your network,
such as `http://192.168.1.10:8787`. The first time, press **Get the helper
tools**: FrostByte downloads yt-dlp, ffmpeg and deno into its data folder and
keeps them up to date from then on.

## Keep other people out

Every device on your network can open FrostByte, and any of them can change its
settings. To keep out other people on the same network, open **Settings**, then
**Phones and tablets**, and set a **PIN**. Each device asks for it once.

**Do not forward a port to FrostByte on your router.** It is made for your home
network, not the open internet. To use it away from home, use
[Tailscale](https://tailscale.com/) on the server and your devices.

## Folders

| In the container | What it holds |
| --- | --- |
| `/data` | Settings, save locations, watches, the record of saved files, and the helper tools |
| `/downloads` | Where files are saved until other save locations are added |

To save to more places, add a volume for each one, such as
`- /volume1/Music:/music`, then add `/music` in **Settings**, **Save locations**.
**Browse…** there lists the folders inside the container.

FrostByte runs as root unless told otherwise, so its files belong to root. To
save them as your own user, make the folders first, then set `user:` in
compose.yaml (or `--user` with `docker run`) to your user and group ids, which
`id` shows.

## Settings you can give it

| Variable | What it does |
| --- | --- |
| `TZ` | Your time zone, such as `America/New_York`, so "every day at 6 PM" means 6 PM where you are |
| `FROSTBYTE_HOSTS` | Other names you open FrostByte by, split by commas, such as `nas.local` or the name a reverse proxy uses. FrostByte answers to its IP address on its own; it turns away other names so that other websites cannot reach it. `*` accepts any name |
| `FROSTBYTE_NAME` | What Settings calls the server, such as `the NAS`. It is `the server` at first |
| `FROSTBYTE_PORT` | The port inside the container, 8787 at first. To use another port on the server, change the first number in `ports` instead |

## What is different from the app

- Nothing opens on the server itself: **Open** plays or keeps a file through
  your browser, as on a phone, and **Show in folder** is left out.
- There is no icon next to the clock, and no **Start with Windows**, **Quit** or
  **Sign in through your browser**: Docker starts and stops it, and there is no
  browser on the server to sign in through.
- Notifications go to Discord instead: see below.
- **Port** is set where the container is started, not in Settings.

## Notifications in Discord

A server has no screen of its own, so FrostByte posts its notifications to a
Discord channel instead: when downloads finish, and when a watched channel or
playlist has something new. Discord then shows them on your phone and computer.

1. In Discord, open the settings of the channel they should go to (a channel of
   their own is best, so you can mute it apart from the rest), then
   **Integrations**, **Webhooks**, **New Webhook**, and **Copy Webhook URL**.
2. In FrostByte, open **Settings**, then **Notifications**, paste it under
   **Post them to Discord**, press **Send a test**, then **Save**.

The webhook URL works like a password: anyone who has it can post in that
channel. Settings only shows its end once it is saved. If it ever gets out,
delete the webhook in Discord and make a new one.

Any address that takes Discord's messages works too, such as a relay on your
home network that passes them on to several channels.

## Update it

When a new FrostByte is out, the page says so. Get the new image and start it again:

```
docker compose pull
docker compose up -d
```

Settings, save locations, watches and helper tools stay in the data folder.

## Build it yourself

From the repository's main folder:

```
docker build -t frostbyte .
```

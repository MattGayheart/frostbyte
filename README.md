# FrostByte

A friendly web UI for [yt-dlp](https://github.com/yt-dlp/yt-dlp). Paste a link on your phone or your PC, pick what you want in plain language, and the files land on your computer, neatly named and sorted into folders.

> **Status: early build. Everything works from the source code; the ready-to-run download comes next.**
> The screens and features are agreed and prototyped, and the app is being built in the stages listed in [docs/PLAN.md](docs/PLAN.md). Stages 1 to 6 are done: FrostByte starts from the source code, opens in your browser, fetches the two helper tools it needs, looks up a pasted link, lets you build the folder and file names (including one file per chapter, with tags), lets you check and fix every name, and downloads with live progress. It keeps presets and your own save folders, reopens with the settings you used last, and can be opened from a phone on your Wi-Fi, with an optional PIN. The packaged Windows download comes in the next stage. The rest of this page describes how the finished app will work.

## What it does

- **Videos, playlists, albums and movies.** Anything yt-dlp can read, including YouTube and the Internet Archive.
- **Plain-language choices.** "Full HD, great on TVs, about 820 MB" instead of format codes. The exact format list is still there for anyone who wants it.
- **Extras built into the file.** Details (metadata), cover picture, subtitles, chapters, and skipping sponsor segments.
- **One file per chapter.** Turn an album uploaded as one long video into one file per song.
- **A simple folder and file name builder.** Stack folders such as Artist / Album and build the file name from pieces such as track number and song, with a live preview of the result.
- **Check the names before saving.** Fix titles, artists, albums and years, with one-tap clean-ups for leading numbers, brackets and capital letters.
- **Presets.** Save a whole setup (format, extras, naming, clean-ups, save location) and pick it from a dropdown next time.
- **Works on a phone.** The computer does the downloading. Your phone is just the remote control.
- **Clear errors.** When a download fails, it says what happened and what to do.
- **Two themes.** Color, and a monochrome theme for screens set to grayscale.

The full feature list is in [docs/FEATURES.md](docs/FEATURES.md).

## How it works

FrostByte is a small program that runs on the computer where you want your files saved. It shows its screens in a web browser.

- On that computer, it opens in your browser automatically.
- On a phone or tablet on the same Wi-Fi, you open the address FrostByte shows you (or scan its QR code).
- Downloads are saved on the computer, in the folders you choose. Nothing is stored on the phone.

## Getting FrostByte

There will be two ways to get it. The download is not available yet. Running from the source code works today, as far as the app has been built.

### 1. Download it (no programming needed)

This is the route for most people.

1. Go to the [Releases page](https://github.com/MattGayheart/frostbyte/releases).
2. Download the latest `FrostByte-windows.zip`.
3. Unzip it anywhere and double-click `FrostByte.exe`.
4. Your browser opens FrostByte. On first run it fetches the two helper tools it needs (yt-dlp and ffmpeg).

Windows will show a "Windows protected your PC" message the first time, because FrostByte is not code-signed. Choose **More info**, then **Run anyway**. Each release lists a checksum for the zip, so you can check that your download is the real one.

No release has been published yet. This section will be updated with screenshots when the first one is.

### 2. Run it from the source code

For people comfortable with a terminal. Install two things, then run one script.

You will need:

- [uv](https://docs.astral.sh/uv/getting-started/installation/) (it installs the right Python for you)
- [Node.js](https://nodejs.org/) 22 or newer (to build the web screens)

Then:

```
git clone https://github.com/MattGayheart/frostbyte.git
cd frostbyte
scripts\start.cmd        # Windows
sh scripts/start.sh      # macOS or Linux
```

The start script checks that uv and Node.js are there, builds the web screens, installs the server's Python packages and starts FrostByte. Your browser then opens FrostByte at `http://localhost:8787`. The first start takes a minute or two. After that it takes a few seconds.

On Windows you can also double-click `scripts\start.cmd`. It runs `scripts\start.ps1`, which you can run yourself from PowerShell if your PC allows scripts.

**The first time,** FrostByte shows a card saying it needs two helper tools. Press **Get the helper tools** and it downloads yt-dlp and ffmpeg (about 115 MB on Windows) into its own data folder. It checks each download against the checksum published with it. When both say **Ready**, with their version numbers, setup is finished.

- The data folder is `%APPDATA%\FrostByte` on Windows, `~/Library/Application Support/FrostByte` on a Mac and `~/.local/share/frostbyte` on Linux.
- On a Mac, FrostByte fetches yt-dlp but cannot fetch ffmpeg yet. Install it with `brew install ffmpeg`, then press **Check again**.
- If yt-dlp or ffmpeg is already installed on the computer, FrostByte uses that copy and does not download another.

**What works so far:** the helper tools card, then pasting a link: what was found, a playlist's checklist, step 1 (Video or Audio only, picture quality, file type, sound format and the exact format list, with estimated sizes), step 2 (the five extras), step 3 (one file per video or one file per chapter, and the folder and file name builder with a live preview), the "Ready to go" summary with the equivalent yt-dlp command, the "Check the names" screen (clean-ups, find and replace, the year and artist-spelling checks, hand edits and the tags your music player will show), and the Downloads list with live progress, plain-language errors and Try again. Files go into your Downloads folder, or any folder you add under Save locations (the **Change** link in the header). An album uploaded as one long video comes out as Artist / Album / 01 - Song, with the title, artist, album, track number and year written into each file. Presets fill in steps 1 to 3, the name clean-ups and the save location in one go. Six starters come ready (Music albums, Movies, Quick video, Podcasts, Lectures by chapter and Small phone copies), and **Save as a preset** keeps your own. Also the Settings panel with the Color and Monochrome themes, the preset manager, phones and tablets, what is remembered, the port and the helper tool versions. Your presets, save locations, theme and last settings are kept in the data folder, so they come back after a restart. On a phone, the name being built stays in a bar at the bottom of the screen, with the next step under your thumb.

**To stop it,** press Ctrl+C in the window the script is running in.

### Using it from your phone

FrostByte only answers on the computer it runs on until you let phones in.

1. On the computer, open **Settings** and turn on **Allow phones on my network**. You do not need to restart FrostByte.
2. Scan the QR code with your phone's camera, or type the address shown (it looks like `http://192.168.1.20:8787`). The phone must be on the same Wi-Fi.
3. To keep out other people on the same Wi-Fi, set a **PIN** in the same place. Each phone asks for it once.
4. To open FrostByte like an app, add it to your home screen: on an iPhone, tap Share, then **Add to Home Screen**; on Android, tap the ⋮ menu, then **Add to Home screen**.

The first time, Windows may ask whether to let Python through the firewall. Choose **Allow**, on private networks only. If the phone cannot open the address, that is the first thing to check.

**Do not forward a port to FrostByte on your router.** It is made for your home network, not the open internet. To use it away from home, install [Tailscale](https://tailscale.com/) on the computer and the phone: FrostByte then shows a second address that works from anywhere, only for your own devices.

A few extras, if you need them:

| To do this | Do this |
| --- | --- |
| Use a different port | Change it in **Settings**, then restart FrostByte. For one run only, add `--port 9000` after the script name |
| Not open the browser | Add `--no-browser` after the script name |
| Use your own yt-dlp or ffmpeg | Set `FROSTBYTE_YTDLP` or `FROSTBYTE_FFMPEG` to the program's full path |
| Keep FrostByte's data somewhere else | Set `FROSTBYTE_DATA_DIR` to a folder |

To run the tests:

```
cd server
uv run pytest
cd ../web
npm test
```

## Project layout

| Folder | What is in it |
| --- | --- |
| `docs/` | The project plan and the agreed feature list |
| `prototype/` | The clickable design prototype the app is being built from |
| `server/` | The program that runs on the computer and does the downloading |
| `web/` | The screens you see in the browser |
| `scripts/` | The start scripts. Build and release scripts come later |

## Roadmap

See [docs/PLAN.md](docs/PLAN.md) for the design decisions, the build stages and how releases will be produced.

## Using it responsibly

FrostByte is for saving content you have the right to download, such as your own uploads, public-domain films, and material whose license or owner allows it. You are responsible for following the terms of the sites you use and the copyright laws where you live.

## Built on

- [yt-dlp](https://github.com/yt-dlp/yt-dlp) does the downloading.
- [FFmpeg](https://ffmpeg.org/) merges, converts, splits and tags files.
- [SponsorBlock](https://sponsor.ajay.app/) provides the community data used to skip sponsor segments.

## License

FrostByte is released under the [MIT License](LICENSE).

yt-dlp and FFmpeg are separate programs with their own licenses. FrostByte downloads them on first run and does not include them.

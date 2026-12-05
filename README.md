# FrostByte

A friendly web UI for [yt-dlp](https://github.com/yt-dlp/yt-dlp). Paste a link on your phone or your PC, pick what you want in plain language, and the files land on your computer, neatly named and sorted into folders.

> **Status: design finished, app not built yet.**
> The screens and features are agreed and prototyped. The app itself is being built in the stages listed in [docs/PLAN.md](docs/PLAN.md). There is nothing to download or run yet. This page describes how it will work so the project is built to match.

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

There will be two ways to get it. Neither is available yet.

### 1. Download it (no programming needed)

This is the route for most people.

1. Go to the [Releases page](https://github.com/MattGayheart/frostbyte/releases).
2. Download the latest `FrostByte-windows.zip`.
3. Unzip it anywhere and double-click `FrostByte.exe`.
4. Your browser opens FrostByte. On first run it fetches the two helper tools it needs (yt-dlp and ffmpeg).

Windows may show a "Windows protected your PC" message the first time, because the app is not code-signed. Choose **More info**, then **Run anyway**.

No release has been published yet. This section will be updated with screenshots when the first one is.

### 2. Run it from the source code

For people comfortable with a terminal. The goal is a two-step setup after cloning.

You will need:

- [uv](https://docs.astral.sh/uv/) (it installs the right Python for you)
- [Node.js](https://nodejs.org/) 20 or newer (to build the web screens)

Then, once the first milestone is in place:

```
git clone https://github.com/MattGayheart/frostbyte.git
cd frostbyte
./scripts/start.ps1      # Windows
./scripts/start.sh       # macOS or Linux
```

The start script will build the web screens, install the server's dependencies and start FrostByte. These scripts do not exist yet. They are part of milestone 1 in the plan.

## Project layout

| Folder | What is in it |
| --- | --- |
| `docs/` | The project plan and the agreed feature list |
| `prototype/` | The clickable design prototype the app is being built from |
| `server/` | The program that runs on the computer and does the downloading (planned) |
| `web/` | The screens you see in the browser (planned) |
| `scripts/` | One-command setup, start and build scripts (planned) |

## Roadmap

See [docs/PLAN.md](docs/PLAN.md) for the design decisions, the build stages and how releases will be produced.

## Using it responsibly

FrostByte is for saving content you have the right to download, such as your own uploads, public-domain films, and material whose license or owner allows it. You are responsible for following the terms of the sites you use and the copyright laws where you live.

## Built on

- [yt-dlp](https://github.com/yt-dlp/yt-dlp) does the downloading.
- [FFmpeg](https://ffmpeg.org/) merges, converts, splits and tags files.
- [SponsorBlock](https://sponsor.ajay.app/) provides the community data used to skip sponsor segments.

## License

No license has been chosen yet. Until one is added, the code is published for reference only.

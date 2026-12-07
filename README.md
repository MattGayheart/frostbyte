# FrostByte

A friendly web UI for [yt-dlp](https://github.com/yt-dlp/yt-dlp). Paste a link on your phone or your PC, pick what you want in plain language, and the files land on your computer, neatly named and sorted into folders.

> **Status: ready to use.** Every feature in [docs/FEATURES.md](docs/FEATURES.md) is built, and FrostByte comes as a ready-to-run download for Windows, macOS and Linux, and as a Docker image for a home server or NAS. It was built in the stages listed in [docs/PLAN.md](docs/PLAN.md).

![FrostByte on a PC: a looked-up video, the choices, and "Ready to go"](docs/images/desktop.png)

## What it does

- **Videos, playlists, albums and movies.** Anything yt-dlp can read, including YouTube and the Internet Archive.
- **Plain-language choices.** "Full HD, great on TVs, about 820 MB" instead of format codes. The exact format list is still there for anyone who wants it.
- **Extras built into the file.** Details (metadata), cover picture, subtitles, chapters, and skipping sponsor segments.
- **One file per chapter.** Turn an album uploaded as one long video into one file per song.
- **Only part of a video.** Save from one time to another, such as one song from a long live stream.
- **A simple folder and file name builder.** Stack folders such as Artist / Album and build the file name from pieces such as track number and song, with a live preview of the result.
- **Rename right in the list of files.** Click any title, artist, album, song or year where it shows and type over it, with one-tap clean-ups for leading numbers, brackets and capital letters. Drag pieces of the name and folders into the order you want.
- **Details inside the file (metadata)** follow the names, or can be set apart from them, so your player shows what you want without changing a file name.
- **Picks up where you left off.** Your format, extras, naming, clean-ups and save location are remembered for the next link.
- **Works on a phone.** The computer does the downloading. Your phone is just the remote control. Set up a shortcut once, and Share in the YouTube app sends a link straight to FrostByte.
- **Clear errors.** When a download fails, it says what happened and what to do.
- **Sign in through your browser.** When a site keeps asking whether FrostByte is a robot, or a video only plays for signed-in accounts, FrostByte can ask as you, with the sign-ins of a browser on the computer (Firefox works best). It is off until you turn it on.
- **Everything you saved, in one place.** Saved files lists every file FrostByte has saved, newest first, to search, filter by video or audio and file type, open, show in its folder or download again.
- **A queue you control.** Pause and resume downloads one at a time or all at once, move them up and down the list, choose how many run at the same time, and set a speed limit so downloads leave room for everything else on your network.
- **Quick to finish.** Details, chapters, subtitles and the cover go into a file in one step, and big files finish one at a time while the others keep downloading.
- **Keep up with a channel or playlist.** Turn on "Keep watching for new videos" and FrostByte saves new uploads as they come out, the way you set it up, or just tells you about them. Filters keep only the ones you want, such as titles with certain words or videos longer than a few minutes.
- **Looks after itself.** It keeps yt-dlp, ffmpeg and deno up to date while nothing is downloading, tells you when a new FrostByte is out, pauses before the disk fills up, and lets you know when downloads finish.
- **Starts with your computer** if you want it to, ready for your phone without being opened first.
- **Or runs on a home server.** The Docker image keeps FrostByte running on a NAS or Raspberry Pi, so it checks channels while your computer is off.
- **Notifications in Discord.** Paste a channel's webhook in Settings, and FrostByte posts there when downloads finish or a watched channel has something new, so you hear about it on your phone.
- **Two themes.** Color, and a monochrome theme for screens set to grayscale.

The full feature list is in [docs/FEATURES.md](docs/FEATURES.md).

## How it works

FrostByte is a small program that runs on the computer where you want your files saved. It shows its screens in a web browser.

- On that computer, it opens in your browser automatically.
- On a phone or tablet on the same Wi-Fi, you open the address FrostByte shows you (or scan its QR code).
- Downloads are saved on the computer, in the folders you choose. Nothing is stored on the phone.
- On a home server or NAS, it runs in Docker and every device on your network opens it in a browser.

## Getting FrostByte

There are two ways to get it: download the app, or run it from the source code.

### 1. Download it (no programming needed)

This is the route for most people. Go to the [latest release](https://github.com/MattGayheart/frostbyte/releases/latest) and download the one for your computer:

| Computer | Download |
| --- | --- |
| Windows 10 or 11, 64-bit | **FrostByte-windows.zip** |
| Mac with Apple silicon (M1 or newer), macOS 11 or newer | **FrostByte-mac-arm64.zip** |
| Mac with an Intel processor, macOS 11 or newer | **FrostByte-mac-intel.zip** |
| Linux, 64-bit PC | **FrostByte-linux-x64.tar.gz** |
| Linux, 64-bit ARM (such as a Raspberry Pi 4 or 5) | **FrostByte-linux-arm64.tar.gz** |

**On a home server or NAS,** run the Docker image instead, so FrostByte keeps watching channels while your computer is off: see [docs/DOCKER.md](docs/DOCKER.md).

Not sure which Mac you have? Open the Apple menu and choose **About This Mac**: "Chip: Apple M…" means Apple silicon, "Processor: Intel" means Intel.

#### On Windows

1. Download **FrostByte-windows.zip** (about 25 MB).
2. Right-click the zip and choose **Extract All**. Put the folder anywhere you like, such as Documents. Keep everything in the `FrostByte` folder together.
3. Open the folder and double-click **FrostByte.exe**.
4. Windows shows **"Windows protected your PC"** the first time, because FrostByte is not code-signed (see [why](docs/PLAN.md#unsigned-releases)). Choose **More info**, then **Run anyway**. It does not ask again.
5. Your browser opens FrostByte. Press **Get the helper tools**: FrostByte fetches yt-dlp, ffmpeg and deno (about 160 MB) and checks each one against its published checksum. When all three say **Ready**, paste a link and go.

![The first-run card: FrostByte asks to fetch its helper tools](docs/images/first-run.png)

FrostByte has no window of its own. While it runs, its orange icon sits next to the clock (it may be under the ^ arrow). **Click the icon** to open FrostByte in your browser again. **Right-click it** and choose **Quit FrostByte** to stop it. Starting FrostByte.exe while it is already running just opens it.

#### On a Mac

1. Download **FrostByte-mac-arm64.zip** or **FrostByte-mac-intel.zip**. Your Mac unzips it into a `FrostByte` folder.
2. Drag **FrostByte.app** from that folder into **Applications**, then open it from there.
3. macOS says it cannot check FrostByte for malware the first time, because FrostByte is not notarized by Apple. Choose **Done**, open **System Settings › Privacy & Security**, scroll down to "FrostByte was blocked" and choose **Open Anyway**. It does not ask again.
4. Your browser opens FrostByte. Press **Get the helper tools** and wait for all three to say **Ready**.

FrostByte's icon sits in the menu bar at the top of the screen, not in the Dock. Click it to open FrostByte again or to choose **Quit FrostByte**.

#### On Linux

1. Download **FrostByte-linux-x64.tar.gz** (or the ARM one) and unpack it, for example with `tar -xzf FrostByte-linux-x64.tar.gz`. Keep everything in the `FrostByte` folder together.
2. Run **FrostByte** inside that folder: double-click it, or run `./FrostByte` from a terminal in the folder.
3. Your browser opens FrostByte. Press **Get the helper tools** and wait for all three to say **Ready**.

Its icon sits in your desktop's tray: click it to open FrostByte again. To stop FrostByte, open **Settings** and press **Quit FrostByte**. GNOME shows a tray only with the "AppIndicator and KStatusNotifierItem Support" extension; without a tray FrostByte still runs, and running it again opens its page. The Linux build needs a system at least as new as Ubuntu 22.04 (glibc 2.35).

#### Check that your download is the real one (optional)

Each release lists the SHA-256 checksum of every download. In the folder you saved it to, run one of these and compare the result with the one on the release page:

```powershell
(Get-FileHash FrostByte-windows.zip).Hash.ToLower()
```

```sh
shasum -a 256 FrostByte-mac-arm64.zip       # on a Mac
sha256sum FrostByte-linux-x64.tar.gz        # on Linux
```

Every download is built by GitHub Actions from the tagged source code ([the workflow](.github/workflows/release.yml)), never on someone's own computer.

**Keeping it working.** Video sites change often, and yt-dlp keeps up with them. FrostByte looks for newer helper tools once a day and fetches them by itself while nothing is downloading (you can turn that off in **Settings**). If links stop working, open **Settings** and press **Update helper tools** to look right away. When a new FrostByte is out, a notice at the top of its page says so: download the new one and replace the old folder (or FrostByte.app on a Mac). Your settings are kept.

**If something goes wrong:**

- *Microsoft Defender or another antivirus flags it.* Unsigned apps packaged like this one are sometimes flagged by mistake. You can check the download's checksum as above. Please [open an issue](https://github.com/MattGayheart/frostbyte/issues) so it can be reported as a false positive.
- *A message says the port is in use.* Another program is using port 8787. Close it, or change FrostByte's port in Settings.
- *FrostByte does not open, or stops.* Its log is `frostbyte.log` in its data folder: `%APPDATA%\FrostByte` on Windows, `~/Library/Application Support/FrostByte` on a Mac, `~/.local/share/frostbyte` on Linux. Include it if you open an issue.

**To remove FrostByte,** quit it, then delete its folder (FrostByte.app on a Mac) and its data folder, which holds your settings and helper tools. Files you downloaded stay where they were saved.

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

**The first time,** FrostByte shows a card saying it needs three helper tools. Press **Get the helper tools** and it downloads yt-dlp, ffmpeg and deno (about 160 MB on Windows, 45 MB of it deno) into its own data folder. It checks each download against the checksum published with it. When all three say **Ready**, with their version numbers, setup is finished. deno runs JavaScript: YouTube hides its formats behind JavaScript checks, and yt-dlp answers them with deno. A copy of FrostByte set up before deno was added shows the card once more, asking for just deno.

- The data folder is `%APPDATA%\FrostByte` on Windows, `~/Library/Application Support/FrostByte` on a Mac and `~/.local/share/frostbyte` on Linux.
- If yt-dlp, ffmpeg or deno is already installed on the computer, FrostByte uses that copy and does not download another.

**A quick tour,** whichever way you run it: the helper tools card, then pasting a link: what was found, a playlist's checklist, step 1 (Video or Audio only, picture quality, file type, sound format and the exact format list, with estimated sizes, and "Only part of it" with From and To times), step 2 (the details inside the file and four more extras), step 3 (one file per video or one file per chapter, the drag-and-drop folder and file name builder, and "Your files", where any folder or file can be clicked to rename it and change the details inside it, such as the title, artist, album, genre and what your player will show, with clean-ups, find and replace and the year and artist-spelling checks), the "Ready to go" summary with the Download button, the files already there (Replace, Keep both or Skip, and links saved before) and the equivalent yt-dlp command, and the Downloads list with live progress, plain-language errors, Try again, Open and Show in folder, Pause and Resume (one download or all of them), moving waiting downloads up and down, filters once it is long, Clear finished, and a pause that tries again by itself when a site says to slow down or the disk is nearly full. Files go into your Downloads folder, or any folder you add under Save locations in **Settings** (type the path or press **Browse…**). An album uploaded as one long video comes out as Artist / Album / 01 - Song, with the title, artist, album, album artist, track number and year written into each file. Also Saved files, from the header: every file FrostByte saved, with a search and filters, Open, Show in folder and Download again. Watching, also from the header: the channels and playlists FrostByte checks for new videos, each with optional filters. And the Settings panel with the save locations, the Color and Monochrome themes, browser sign-in, phones and tablets, the port, downloads at once, the speed limit, finishing files in one step, starting with the computer, notifications (and posting them to Discord), new versions, the helper tools and keeping them up to date, "Clear what FrostByte keeps" and Quit FrostByte. Your last settings, save locations and theme are kept in the data folder, so they come back after a restart. On a phone, the name being built stays in a bar at the bottom of the screen, with the next step under your thumb.

**To stop it,** press Ctrl+C in the window the script is running in, or press **Quit FrostByte** at the bottom of **Settings**.

### Using it from your phone

FrostByte only answers on the computer it runs on until you let phones in.

<img src="docs/images/phone.png" alt="FrostByte on a phone, with the name being built pinned to the bottom of the screen" width="300" align="right">

1. On the computer, open **Settings** and turn on **Allow phones on my network**. You do not need to restart FrostByte.
2. Scan the QR code with your phone's camera, or type the address shown (it looks like `http://192.168.1.20:8787`). The phone must be on the same Wi-Fi.
3. To keep out other people on the same Wi-Fi, set a **PIN** in the same place. Each phone asks for it once.
4. To open FrostByte like an app, add it to your home screen: on an iPhone, tap Share, then **Add to Home Screen**; on Android, tap the ⋮ menu, then **Add to Home screen**.
5. To send links from the YouTube app or a browser with its **Share** button, set up a shortcut once: **Settings**, **Phones and tablets**, **Share links straight to FrostByte** shows how, on an iPhone (Shortcuts) or Android (HTTP Shortcuts). The link opens in FrostByte already looked up.

On Windows, FrostByte first asks to let phones through the Windows Firewall, on your home network only: press **Continue**, then **Yes** when Windows asks. If something still keeps phones out (a block left by pressing Cancel in a Windows firewall window, or a home network Windows treats as public), Settings says so and has a button to fix it, plus the steps to do it by hand. These settings can only be changed on the computer, not from a phone.

**Do not forward a port to FrostByte on your router.** It is made for your home network, not the open internet. To use it away from home, install [Tailscale](https://tailscale.com/) on the computer and the phone: FrostByte then shows a second address that works from anywhere, only for your own devices.

A few extras, if you need them:

| To do this | Do this |
| --- | --- |
| Use a different port | Change it in **Settings**, then restart FrostByte. For one run only, add `--port 9000` after the script name |
| Not open the browser | Add `--no-browser` after the script name |
| Run with an icon next to the clock, like the downloaded app | Add `--tray` after the script name |
| Use your own yt-dlp, ffmpeg or deno | Set `FROSTBYTE_YTDLP`, `FROSTBYTE_FFMPEG` or `FROSTBYTE_DENO` to the program's full path |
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
| `prototype/` | The clickable design prototype the app was built from |
| `server/` | The program that runs on the computer and does the downloading |
| `web/` | The screens you see in the browser |
| `scripts/` | The start scripts, the release build and the icon drawing script |
| `.github/workflows/` | The release workflow that builds the Windows, macOS and Linux downloads and the Docker image |
| `Dockerfile`, `compose.yaml` | The Docker image for a home server or NAS, and how to run it |

## Roadmap

See [docs/PLAN.md](docs/PLAN.md) for the design decisions, the build stages and how releases are made.

## Using it responsibly

FrostByte is for saving content you have the right to download, such as your own uploads, public-domain films, and material whose license or owner allows it. You are responsible for following the terms of the sites you use and the copyright laws where you live.

## Built on

- [yt-dlp](https://github.com/yt-dlp/yt-dlp) does the downloading.
- [FFmpeg](https://ffmpeg.org/) merges, converts, splits and tags files.
- [Deno](https://deno.com/) runs the JavaScript yt-dlp needs to answer YouTube's checks.
- FFmpeg comes from [yt-dlp/FFmpeg-Builds](https://github.com/yt-dlp/FFmpeg-Builds) on Windows and Linux, and from [Martin Riedl's builds](https://ffmpeg.martin-riedl.de) on a Mac.
- [SponsorBlock](https://sponsor.ajay.app/) provides the community data used to skip sponsor segments.

## License

FrostByte is released under the [MIT License](LICENSE).

yt-dlp, FFmpeg and Deno are separate programs with their own licenses. FrostByte downloads them on first run and does not include them.

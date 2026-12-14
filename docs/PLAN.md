# FrostByte project plan

This is the plan for building FrostByte from the agreed design. What the app must do is in [FEATURES.md](FEATURES.md). What it should look like is in the [prototype](../prototype/README.md).

## Goals

1. **Every feature in FEATURES.md**, looking and behaving like the prototype, on desktop and phone.
2. **Two-step setup from a clone.** Install two tools, run one script.
3. **A download for people who do not program.** Unzip, double-click, done. No Python, Node or terminal.
4. **Stays working.** Video sites change often, so the downloader must be updatable without waiting for a new FrostByte release.

## Not goals

- Renaming or retagging files after they are saved.
- Editing chapter timings or splitting by hand. (People can use an audio editor for that.)
- Running on the open internet. FrostByte is for one home network.
- Accounts, multiple users or cloud storage.

## How it fits together

```
 Phone or PC browser                        The computer that keeps the files
+---------------------+    home Wi-Fi     +------------------------------------+
|  Web screens        | <--------------> |  FrostByte server                  |
|  (React)            |   HTTP + live    |   - serves the web screens         |
|  builds a "download |   progress       |   - looks up links                 |
|  plan" from the     |                  |   - runs the download queue        |
|  user's choices     |                  |   - stores the setup and settings  |
+---------------------+                  |        |                 |         |
                                         |     yt-dlp            ffmpeg       |
                                         |   (download)   (merge, convert,    |
                                         |                 split, tag)        |
                                         +------------------------------------+
```

One program, one port. The server also serves the built web screens, so there is nothing else to host.

## Technology choices

| Part | Choice | Why |
| --- | --- | --- |
| Server | Python 3.12 with FastAPI | Approachable, well documented, and the same ecosystem as yt-dlp. |
| Python tooling | uv | `uv run` installs the right Python and the dependencies in one step, which is what makes clone setup short. |
| Web screens | React, Vite, TypeScript | Mainstream, good phone support, builds to plain static files the server can serve. |
| Styling | Plain CSS with theme variables | The prototype is already built this way. Color and monochrome are two sets of variables. |
| Live progress | Server-Sent Events | One-way updates from server to browser, simpler than WebSockets, reconnects on its own. |
| Downloading | yt-dlp, run as a separate program | See "Keeping yt-dlp fresh" below. |
| Media work | ffmpeg, run as a separate program | Merging, converting, embedding, chapter splitting and tagging. |
| JavaScript | deno, run by yt-dlp | yt-dlp needs a JavaScript runtime to answer YouTube's checks, and deno is the one it recommends. |
| Storage | JSON files in the app's data folder, and one SQLite file | The last setup, save locations, settings and the Downloads list are small. JSON is easy to back up and inspect. The record of saved files grows for years, so it is SQLite (`saved.db`, built into Python), searched by link with an index. |
| Windows build | PyInstaller, one-folder, zipped | No Python needed on the user's PC. One-folder builds start faster and trip antivirus less often than one-file builds. |
| Releases | GitHub Actions, on a version tag | Builds the web screens and the Windows package and attaches them to a GitHub Release. |

### Keeping yt-dlp fresh

This is the most important design decision for a downloadable release. Sites change, yt-dlp ships fixes often, and a copy frozen inside an `.exe` would stop working within weeks.

So FrostByte does **not** bundle yt-dlp into its own program. Instead:

- On first run it downloads the official yt-dlp program, an ffmpeg build and the official deno program into a `tools` folder inside its data folder.
- It runs yt-dlp as a separate process: `--dump-single-json` to look up a link, and `--newline` with `--progress-template` to report progress.
- All three are kept up to date (`Fetcher.keep_up_to_date` in `tools.py`). When FrostByte starts and then once a day it finds the newest yt-dlp and deno from where GitHub's "latest release" pages redirect to, so no API limits apply, and the SHA-256 of today's ffmpeg build from its checksum list. ffmpeg is built daily with no version to compare, so it counts as behind only once FrostByte's copy is 30 days old (`FFMPEG_REFRESH_DAYS`) and a different build is out; `tools/installed.json` notes when each tool was fetched and the SHA-256 of what was downloaded. With "Keep helper tools up to date" on (`auto_update_tools`), the ones behind are fetched while no download is running, and the queue starts nothing until they are in place (`Queue.held`); if a download is running, it tries again in 15 minutes. "Update helper tools" in Settings does the same at once. Each update downloads the official program again and checks it against the published checksum, as on first run, rather than using yt-dlp's own `-U`, so both paths share one checked download. Copies set with `FROSTBYTE_YTDLP`, `FROSTBYTE_FFMPEG` or `FROSTBYTE_DENO`, or found on PATH (except yt-dlp, which FrostByte swaps for its own copy), are left alone.
- People running from source can point FrostByte at their own yt-dlp, ffmpeg and deno instead (`FROSTBYTE_YTDLP`, `FROSTBYTE_FFMPEG`, `FROSTBYTE_DENO`).

FrostByte itself is different: a running program cannot replace its own files, so it only says when a newer one is out (`releases.py`). It asks where `github.com/MattGayheart/frostbyte/releases/latest` redirects, when it starts and then every 6 hours, unless `check_updates` is off in Settings. `/api/health` carries `app.update` (the version, its release page, and whether the person said "Not now" to it, kept as `update_dismissed`) and `app.packaged`, so the notice can say to download the new app or to get the newest code. Updating stays by hand: quit, put the new folder in place, start again. The settings and tools live in the data folder, so nothing is lost.

Starting with the computer (`autostart.py`) is kept where the computer keeps its own start-up list, not in `settings.json`, so turning it off there shows in FrostByte too: on Windows a `FrostByte` value in the current user's `Run` key (counted as off when Task Manager has disabled it under `StartupApproved`, and turning it on clears that), on a Mac a LaunchAgent in `~/Library/LaunchAgents`, on Linux a `.desktop` file in `~/.config/autostart`. Each starts the packaged program with `--no-browser`, so logging in only shows the icon. A copy run from the source code (`sys.frozen` unset) has no one program to start, so the switch is off for it. Settings reports it as `start_with_computer` and changes it on the computer only; the icon's menu has the same switch.

Notifications (`notify.py`) come once the queue has nothing waiting or running: the queue collects each download that ends done or failed and hands the batch to `Queue.on_settled`, which sends one summary through the `Notifier`. With the icon next to the clock, `tray.run` attaches `icon.notify`, so the operating system shows it. Without one, the `Notifier` keeps the last 50 and the page on the computer asks `/api/notifications?after=N` every 10 seconds; when it says `system: false` and the browser has allowed it, the page shows them with the browser's `Notification`. The first answer only sets where to start, so opening the page never repeats old ones. `notifications` in Settings turns them off; phones cannot change it or ask for them. With a `webhook` saved, `Notifier.send` also posts each one there as a Discord message (`notify.discord_message`: one card, mentions off, a link and picture for a watch), on a thread of its own so a slow webhook holds nothing up; told "too many", it waits once and tries again. `/api/settings` only ever gives the page the webhook's host and last four characters, and `/api/notifications/test` posts "FrostByte is connected" to a typed or the saved one and says what went wrong. On a server this is the only way notifications reach anyone.

Watching (`watch.py`) keeps each watched channel or playlist in `watches.json`: its link, how often to check, what to do with new videos, the setup from steps 1 to 4 (the plan without its items, plus the layout and clean-ups), and the links it has seen. Ready to go sends every link the lookup listed as seen, so only videos added later are new. A background thread looks for watches that are due every 30 seconds (a minute after start-up, or at once for Check now) and looks each up again with the same flat lookup the page uses; a failed check tries again within the hour. New videos either go on the Downloads list or wait on the watch for "Download them", and one notification says so. The browser is otherwise the one place names are worked out, but a watch downloads while no page may be open, so `naming.py` repeats the part of `naming.ts` that applies with nothing typed by hand. Both sides' tests check the same cases in `web/src/naming/cases.json`, so they cannot drift apart unnoticed. Each new video is checked on its own (`plan.check`), so one bad name does not hold up the rest; one that would share a name with another waits instead.

All contact with yt-dlp and ffmpeg goes through one small module on the server, so the rest of the code never builds command lines itself.

### The browser builds the plan, the server carries it out

The folder-and-file-name builder needs to preview names instantly as the user types, so that logic has to live in the browser. To avoid writing it twice, the browser is the single place where names are worked out.

When the user presses Download, the browser sends a **download plan**: the link, the chosen format and extras, and for every file its folder, its name and its tags. The server checks the plan (safe characters, no duplicate names, folders inside an allowed save location) and then carries it out.

Once the plan is sent, the phone can be closed. The computer finishes the job.

### Looking up a link

`ytdlp.py` runs `yt-dlp --dump-single-json` with `--flat-playlist`, `--no-playlist` and `--ignore-config`, and always puts `--` before the link so it can never be read as an option. `lookup.py` turns the answer into what the screens show.

- **A link to one video inside a playlist** (`watch?v=...&list=...`) means that video. To get the whole playlist, paste the playlist's own link. This avoids YouTube's endless "Mix" lists turning up when someone only wanted one song.
- **Playlists are listed flat**, without opening each video, so even long ones are quick. The formats come from the playlist's first video, looked up separately, and sizes are scaled by the total length of the videos picked.
- **Size estimates** use the format yt-dlp itself would pick for each card: plain downloads before streamed copies (YouTube's streamed copies are several times larger), then the codec yt-dlp prefers. Converted sound assumes MP3 at about 190 kbps, M4A 160, Opus 128 and FLAC 800, and downloads convert at those rates (`ytdlp.py`), so the two stay in step.
- **Some sites list one item as several files.** An Internet Archive item comes back as a playlist of every file in it (for a film: the original, each re-encode, the phone versions). That is how yt-dlp reports it, so FrostByte shows it the same way.

### Downloading

- **One download at a time, or a few.** The queue (`jobs.py`) runs each video as its own yt-dlp process on its own thread, as many at once as `downloads_at_once` in Settings says (any whole number, or 0 for no limit, which is the default); nothing waits between them unless "Pause between downloads" is on (`pause_between`, `pause_seconds`, `Queue.pause`), which spaces out starts by that many seconds and rests as long after each finishes. Pause all (`Queue.paused`) and Pause on one download (`Job.held`) stop running downloads the same way Cancel does but put them back to waiting, keeping yt-dlp's part files so it carries on from them; `Job.started` marks a download yt-dlp has begun, so its own finished file is not taken for one in the way. Stopping kills yt-dlp's whole process tree (`ytdlp.stop_tree`): on Windows `yt-dlp.exe` unpacks itself and runs as a second process, so killing only the first left the download going. Move up and down (`Queue.move`) reorder waiting downloads. Cancel all (`Queue.cancel_all`) takes off every download that has not finished; a cancelled download's leftovers beside its file (`remove_leftovers`: files with its name written since `Job.began`) are deleted once yt-dlp has stopped, or at once when it was not running. Pausing is not kept across a restart. The Downloads list is kept in the data folder (`downloads.json`), so it survives a restart. A download that was running when FrostByte closed shows as failed, with Try again. Finished ones beyond the latest 200 are forgotten, and Clear finished takes them all off.
- **Pause and try again.** A problem that a wait may fix carries `wait` in `errors.py`: "slow" for HTTP 429 and the robot check, "offline" when the site cannot be reached or the connection dropped. The queue then puts the download back to waiting with `retry_at`, in its place, and starts nothing until then (`RETRY_WAITS` in `jobs.py`: three tries each). Within one download, yt-dlp waits longer and longer between its own retries (`--retry-sleep`).
- **Clearing what is kept.** `GET /api/data` counts each kind FrostByte keeps (download history, the record of saved files, the last setup and theme, added save locations, phone access, the log) and `POST /api/data/clear` forgets the ones listed. Saved files are never touched. Phone access can only be cleared from the computer itself; clearing it also makes a new signing key, so every phone's pass stops working.
- **Saved files.** `GET /api/saved` (`library.saved`) reads the record of saved files newest first, 50 at a time, with an optional search (the link's title or the path, matched literally), Video or Audio, and file type, and says how many there are in all and which kinds and file types there are to filter by. SQLite keeps this quick for years of downloads.
- **Never overwrite by surprise.** `POST /api/downloads/check` (`library.py`) answers which of a plan's files are already there (the same name and extension, or any extension for an exact sound format) with a free "Name (2)", and which links were saved before, from the record in `saved.db`, counting only saves whose file is still there. The browser shows them and applies each choice to the plan: Replace sets `replace` on the item or chapter, Keep both renames, Skip leaves it out. yt-dlp gets `--no-overwrites` unless Replace was chosen (`--force-overwrites`), and just before each download the queue looks again, so a file that turned up since stops it with "A file with this name is already there" instead of being overwritten. Every saved file is then recorded.
- **Progress** comes from yt-dlp's `--progress-template` and `--print` lines, never its human-readable output. The picture and sound streams are counted together against the size yt-dlp expects, and the bar holds at 99% until the file is moved into place. yt-dlp says nothing while ffmpeg converts the sound, so for audio that is converted the command asks ffmpeg to write its own progress (`-progress` with `-stats_period 0.5`, through `--postprocessor-args ExtractAudio+ffmpeg_i:`) to a file in the system's temporary folder, named after the job. `ytdlp.Download` reads it twice a second while the ExtractAudio step runs and works out the percentage from how much it has converted against the video's length (from the size line, or the part being saved), and the time left from ffmpeg's speed (`Job.step_percent`, `Job.step_eta`, not kept in `downloads.json`). The file is deleted when the download ends. "Show the yt-dlp command" leaves this out. The browser gets live updates over Server-Sent Events.
- **Format choices** become yt-dlp's `-f` and `-S` options. MP4 prefers H.264 pictures and AAC sound, so it really does play almost anywhere. WebM asks for streams that are already WebM. An exact format adds the best sound only when it has none of its own.
- **Extras that cannot apply are switched off** in the browser, and the server switches them off again when it checks the plan: no cover picture in WebM, no subtitles in audio, SponsorBlock only for YouTube. In step 2 (`whyOff` and `isHidden` in `lookup/extras.ts`), a switch that never fits the kind of file or the site is hidden (subtitles for audio, Skip sponsors off YouTube); one the link lacks shows off with the reason (no picture, no subtitles, no chapters, WebM, or chapters when each chapter is its own file, since the split drops the chapter list).
- **Download is in "Ready to go".** Step 3's list of files is the names check, so there is no second screen. The button sends the plan. The same plan cannot be sent twice by accident: the button stays off until something changes.
- **"Show the yt-dlp command"** leaves out the lines that only let FrostByte follow progress and find its own ffmpeg and deno, so it is a command a person could run.
- **Errors** are matched against known yt-dlp and ffmpeg messages (`errors.py`): gone or private videos, region and age limits, a full disk, a missing ffmpeg, a missing JavaScript runtime, a dropped connection. Anything else says "The download stopped" with Try again, and the raw lines are behind Details.
- **Signing in through a browser** (`browsers.py`). The setting `signin_browser` in `settings.json` names a browser yt-dlp knows (Firefox, Chrome, Edge, Brave, Opera, Vivaldi, Chromium, Safari), or is null. When set, every lookup and download gets `--cookies-from-browser <browser>` before the `--`, and "Show the yt-dlp command" shows it too. The browsers offered are the ones whose profile folder exists, in the same places yt-dlp looks. Only the computer itself may change it (`PUT /api/settings` answers a phone 403), since it signs in as that computer's person. FrostByte never reads or keeps the cookies itself; yt-dlp reads them each time. On Windows, Chrome and Edge hold their cookie file while open ("Could not copy Chrome cookie database") and encrypt it in a way yt-dlp often cannot undo ("Failed to decrypt with DPAPI"); `errors.py` explains both and suggests Firefox. `errors.for_signin` changes the advice for the robot check, age limits and members-only videos once a browser is chosen. Clearing "Your last settings" turns it off.

- **JavaScript checks** (deno). YouTube hides its formats behind JavaScript checks (the "n challenge"), which yt-dlp answers by running its solver scripts in a JavaScript runtime. Without one it warns "n challenge solving failed" and, on 2026-12-05, a YouTube lookup failed with "No video formats found" even when signed in through Firefox. So the tools manager fetches deno as a third helper tool: the official release zip for this computer from `denoland/deno` (about 45 MB), checked against the `.sha256sum` file published beside it, with only the program itself taken out into the `tools` folder. When deno is found, every lookup and download gets `--js-runtimes deno:<path>` before the `--` (deno is the one runtime yt-dlp turns on by itself, but it would only look on `PATH`). The official yt-dlp programs already carry the solver scripts. `errors.py` explains "n challenge solving failed" and "No video formats found" as "FrostByte needs its JavaScript helper". "Update downloader" updates yt-dlp only, as with ffmpeg; deno is fetched again only when it is missing or will not run.

### Splitting and tagging

yt-dlp can split a video by chapters, but FrostByte does its own split with ffmpeg so that each file gets the name and tags the user approved in steps 3 and 4 (title, artist, album, album artist, track number, year). yt-dlp's splitter names files from its own template and has no way to take the per-song names, album and track numbers the user approved.

- **Names are built in the browser** (`web/src/naming/`). A layout is a stack of folder rows and a file row, each made of pieces (artist, album or title, track, song, year, date, playlist, playlist number, quality). Artist and album are worked out per video (`artistAndTitle`): a "Topic" channel is the artist, without " - Topic"; otherwise "Artist - Album" (after dropping extras such as "(Full Album)") is split, the other way round when the channel is the second part, and a title with no dash, or only a number before it, keeps the channel as the artist. There is no choice for it. Clean-ups, find and replace, and hand edits apply on top, and a hand edit always wins. Files that would get the same name are flagged, with "Fix it for me", and block Download.
- **Chapters and dates for a playlist** are read per video (`POST /api/lookup/details`), three at a time, from first to last, only while the names need them (`needsDetails`: one file per chapter, or a year, date or Title (Year) piece). Download then waits until they are read; otherwise the names come from the playlist's flat list and nothing is read. Over 50 videos to read, step 3 and "Ready to go" say it takes a while and why.
- **The server checks every name again** (`plan.py`): safe names, inside the save folder, no two files the same (ignoring case), chapter times in order, tags without control characters.
- **Splitting** (`media.py`): the video downloads whole into `<save folder>/.frostbyte-work/<job>/`, then ffmpeg copies each chapter out without re-encoding (`-ss`/`-to`, `-c copy`), keeping the cover picture and subtitles, dropping the chapter list and writing the tags. The work folder is removed afterwards, whether it worked or not. A video without chapters stays whole.
- **A single file** gets its tags rewritten in place (same copy-without-re-encoding) when Details is on, so the title, artist, album, year and anything else changed in a file's editor end up in the file too. yt-dlp writes the site's genre, the link as the comment and the description first; FrostByte sends those only when they were changed, and sent empty, ffmpeg takes them out.
- Checked with real files: an album playlist of two videos came out as 19 songs in Artist / Album / 01 - Song, each with its own title, artist, album, album artist, track N/T, year and cover picture.

### Remembering

- **One setup.** Steps 1 to 3 (with step 2's details switch and the name clean-ups) and the save location make up a setup. It is what FrostByte reopens with. The link, the ticked videos, names and details typed by hand and an exact format are never part of it.
- **No presets.** They were built and then removed: what a link offers varies so much that a saved setup rarely applied. The last setup carries over instead.
- **Kept on the computer, not in the browser** (`memory.py`), so the PC and a phone share it: `setup.json` and `places.json` in the data folder, with the theme in `settings.json`. A missing or damaged file falls back to defaults: a fresh setup and the Downloads folder. A `presets.json` left by an older FrostByte is ignored.
- **Saved as it changes.** The browser saves the setup shortly after each change, and straight away when the page is hidden or closed. When a page comes back into view, or its window gets focus again, it reloads what is remembered, so a change made on the phone shows on the PC. While a link is open, though, the page keeps its own setup (save locations and the theme still follow), so another window cannot change the names under the user's hands. Looking up the next link starts from the setup saved last.
- **Settings that do not fit the link.** A remembered "One file per chapter" shows as one file per video on a link without chapters: the chapter title stands for the title and the chapter number is left out. The setup itself is not changed, so the next link with chapters is split again.
- **A link can change the setup.** When it does not offer a choice (no 1080p, say), the nearest one is used.
- **Save locations by id.** The download plan names a save location by its id and the server looks up the folder, so it only ever writes inside places the user added. A place needs a full folder path; it does not have to exist yet. Removing a place only takes it off the list: the setup moves to the first place left if it used it. FrostByte always keeps at least one place.

### Safety on the home network

- By default FrostByte listens only on the computer itself.
- A switch in Settings turns on "Allow phones on my network". It then shows the address and a QR code, for the home network and, when the computer has one, its Tailscale address. Only the computer itself can change the switch or the PIN; a phone sees them read-only, with a note saying they can only be changed on the computer.
- **Windows Firewall** (`firewall.py`). Listening on the home network makes Windows show its firewall window, where Cancel quietly saves a rule that blocks FrostByte for good. So before the switch turns on, the page explains that Windows will ask, and FrostByte adds its own inbound allow rule for its own program, on private networks only, through one User Account Control "Yes" (`ShellExecuteEx` with `runas`, the PowerShell passed as `-EncodedCommand` so no script file can be swapped first). With the switch on, a read-only check (no administrator needed) finds a block rule or a home network Windows treats as public, and each has a button that fixes it after a "Yes". The server finds the network to change itself. When the "Yes" is not given, the page shows the steps and opens the right Windows page. Only the computer itself may call these routes.
- **No restart needed.** With the switch on at start, FrostByte listens on every address. Turned on while running, it starts an extra listener on each home-network address. Turned off, the access check turns other devices away at once and the extra listeners stop.
- **The access check** (`network.py`, and the middleware in `app.py`) answers only to "localhost", 127.0.0.1 and ::1, plus, with phones allowed, an IP address or the computer's own name. A made-up address gets an error, which keeps other websites from reaching FrostByte through DNS tricks. Other devices are turned away with a plain page while the switch is off.
- An optional PIN (4 to 8 digits) protects it from other people on the same Wi-Fi. Only a salted hash is stored. A phone that gives the right PIN gets a long-lived, HttpOnly cookie, so it is asked once; a new PIN makes old cookies useless. Five wrong PINs from one device mean a minute's wait. The page itself loads without the PIN, since it holds no data; every API call needs it.
- The server only ever writes inside the save locations the user added.
- Looking at the computer's folders is for the computer only. The folder browser (`GET /api/folders`) and Show in folder (`POST /api/downloads/{id}/show` for a finished download, `POST /api/saved/show` for a file in the record of saved files; either opens only a file FrostByte saved, never any path the page sends) refuse any other device. So does Open (`POST /api/downloads/{id}/open`, `POST /api/saved/{id}/open`, by the file's row in the record), which starts the file in the computer's own app for it. A phone opens a saved file through its link instead (`GET /api/downloads/{id}/file`, `GET /api/saved/{id}/file`): FrostByte sends the file itself, inline and with ranges so a video can be played and skipped through, but only a file it saved, by id, never a path.
- The README will say plainly not to forward a port to it. Tailscale is the suggested way to reach it from outside the house.

### On a phone

- **The bar pinned to the bottom** takes over from "Ready to go" when the screen is 640 px wide or less. The screens check the width in code (`useNarrow`), so nothing is drawn twice.
- **Add to home screen** uses a web manifest, PNG icons drawn by `scripts/make_icons.py`, and the Apple home-screen tags. There is no service worker: a plain-http address on the home network is not a "secure context", so browsers would not run one, and FrostByte is no use without the computer anyway.

## Repository layout

```
frostbyte/
  README.md
  docs/           PLAN.md, FEATURES.md
  prototype/      the design prototype (reference only)
  server/         Python package "frostbyte"
    frostbyte/
      app.py          FastAPI app, serves the API and the built web screens
      tools.py        finds, downloads and updates yt-dlp, ffmpeg and deno
      autostart.py    starting the packaged app with the computer (Run key, LaunchAgent, autostart file)
      ytdlp.py        the only module that runs yt-dlp
      lookup.py       reads what yt-dlp found: details, playlists, quality cards, formats
      media.py        the only module that runs ffmpeg (split, tag, embed)
      jobs.py         download queue and progress events
      plan.py         checks a download plan before it runs
      store.py        settings (port, theme, sign-in browser, phones, PIN hash) and the Downloads list (JSON files)
      library.py      the record of saved files (SQLite), and files already in the way
      folders.py      Show in folder, Open, and the folder browser for save locations
      browsers.py     the browsers FrostByte can sign in to sites through (--cookies-from-browser)
      releases.py     whether a newer FrostByte is out, from its GitHub releases
      notify.py       notifications: one summary when the downloads finish, what the page asks for, and Discord
      space.py        room on the save location's drive: the warning in Ready to go, and waiting for room
      watch.py        watched channels and playlists: what is new, and downloading or keeping it
      naming.py       names for a watch's new videos, the same as the browser's (naming/cases.json)
      network.py      phones on the home network: addresses, QR code, PIN, extra listeners
      firewall.py     Windows Firewall: the check, the allow rule and a private home network
      memory.py       the last setup and save locations (JSON files)
      errors.py       turns raw errors into "what happened / what to do"
      tray.py         the icon next to the clock, for the packaged app
    packaging/      PyInstaller recipe, the app icon and the zip's "Read me.txt"
    tests/
    pyproject.toml
  web/            React app
    src/
      naming/         pieces, layouts, clean-ups, safe names, clash and spelling checks (pure functions, well tested)
      lookup/         choices, the download plan, sizes and plain-language wording
      setup.ts        the setup FrostByte reopens with, and how it goes to the server and back
      screens/        Settings flow (steps 1 to 4, Ready to go), Settings panel, the phone bar
      access/         the PIN screen
      theme/          color and monochrome variables
    package.json
  scripts/        start.ps1, start.sh, make_icons.py (icons), build-release.ps1, zip_release.py
  .github/workflows/release.yml
```

## Build stages

Each stage ends with something that runs and can be tried.

| Stage | What gets built | Done when |
| --- | --- | --- |
| 0. Foundations | This repository, the README, the plan, the feature list, the prototype. | Done. |
| 1. Skeleton | Server and web app wired together. Start scripts. Tools manager that fetches yt-dlp and ffmpeg. App shell with the header, both themes and the phone layout. | After cloning, one script opens FrostByte in the browser and it reports the yt-dlp and ffmpeg versions it found. **Done.** |
| 2. Look up a link | The link box, link errors, the "found" card, the playlist checklist, and real format data feeding the quality cards and the format list. | Pasting a real video or playlist link shows its real details and formats. **Done.** |
| 3. Download | The queue, live progress, video and audio choices, exact formats, all five extras, the Downloads list, and friendly error messages with Try again. | A video and an audio-only download both finish with the chosen extras, and a deliberately broken link shows a clear error. **Done.** |
| 4. Naming | The folder and file name builder, one file per chapter, tags, step 3's editable list of files with clean-ups, find and replace, the year check and the artist-spelling check. | An album playlist comes out as Artist / Album / 01 - Song with correct tags in a music player. **Done.** |
| 5. Remembering | Save locations, the Settings panel, and reopening where you left off. Presets were built here and later removed. | Close and reopen FrostByte and everything is as you left it, on both the PC and the phone. **Done.** |
| 6. Phone polish | The pinned preview bar and details sheet, "Allow phones on my network" with the QR code and PIN, and add-to-home-screen. | The whole flow is comfortable one-handed on a phone. **Done.** |
| 7. First release | The packaged Windows app with a tray icon, the "Update downloader" button, the release workflow with a published checksum, and an install guide with screenshots in the README. | Someone with no tools installed can download the zip, run it and save a video. **Built and tried**; published when the first version tag is pushed. |
| 8. Later | macOS and Linux packages (**built**: a FrostByte.app for Apple silicon and Intel Macs, and a Linux folder for 64-bit PCs and ARM), a Docker image for home servers (**built**: x64 and ARM, published with each release; see docs/DOCKER.md), a Windows installer. | As wanted. |

## How releases will be made

1. Bump the version (in `server/pyproject.toml` and `server/frostbyte/__init__.py`) and push a matching tag such as `v0.1.0`. The workflow refuses a tag that does not match.
2. GitHub Actions runs the tests, then builds on five computers at once: `scripts/build-release.ps1` on Windows, and `scripts/build-release.sh` on an Apple silicon Mac, an Intel Mac, and 64-bit PC and ARM Linux (Ubuntu 22.04, the oldest it offers, so the build runs on older systems too). Each builds the web screens and packages the app with PyInstaller. Run by hand from the Actions tab, the workflow builds them all without publishing.
3. The workflow attaches `FrostByte-windows.zip`, `FrostByte-mac-arm64.zip`, `FrostByte-mac-intel.zip`, `FrostByte-linux-x64.tar.gz` and `FrostByte-linux-arm64.tar.gz`, each with its SHA-256 checksum, to a GitHub Release for that tag.
4. The README's download steps always point at the latest release.

The packaged app contains the server and the web screens. It downloads yt-dlp, ffmpeg and deno itself on first run, which keeps the download small and those tools current.

### The packaged app

- **One folder, zipped.** `FrostByte.exe` sits next to an `_internal` folder holding Python, the server and the web screens. It has no console window.
- **The icon next to the clock** shows it is running: click it to open FrostByte, right-click for the phone address and **Quit FrostByte**. The first start shows a short notification saying where the icon is. Starting `FrostByte.exe` while it already runs just opens the browser.
- **Messages go to a log file**, `frostbyte.log` in the data folder, since there is no window. Problems that stop it starting, such as a port in use, are shown in a message box.
- `--tray` gives the same behavior when running from source.
- **On a Mac** it is `FrostByte.app`, zipped with `ditto` so its links survive, with its icon in the menu bar and none in the Dock. It is ad-hoc signed but not notarized, so the first start needs **Open Anyway** in System Settings › Privacy & Security.
- **On Linux** it is the same one folder, packed as a `.tar.gz` so the program stays runnable. Its icon goes in the desktop's tray. That icon has no menu: clicking it opens FrostByte, Quit is in Settings, and notifications go through `notify-send`. Where there is no tray (GNOME without an extension, or no screen at all), it runs without an icon. Problems that stop it starting are shown with `zenity` when it is there.

## Decisions

These were open questions. They are now settled.

| Question | Decision |
| --- | --- |
| Which license? | **MIT.** See [LICENSE](../LICENSE). |
| Code signing for the Windows app? | **No.** Releases are unsigned (and Mac releases not notarized), and the README explains the warning on each system. See "Unsigned releases" below. |
| Where does ffmpeg come from? | **The builds published by the yt-dlp project** at [yt-dlp/FFmpeg-Builds](https://github.com/yt-dlp/FFmpeg-Builds). They are rebuilt every day, come with a checksum list that FrostByte verifies, and are the builds yt-dlp's own README points to. They are patched for the way yt-dlp uses ffmpeg, which plain builds from elsewhere are not. They cover Windows and Linux only. On a Mac, FrostByte fetches the release builds from [ffmpeg.martin-riedl.de](https://ffmpeg.martin-riedl.de), for Apple silicon or Intel, and checks each against the SHA-256 published with it. |
| Port number | **8787 by default, changeable in Settings.** The port is saved in `settings.json` in the data folder and used the next time FrostByte starts. `--port` and `FROSTBYTE_PORT` still win over it, for people running from source. Ports below 1024 are not offered, and a port another program is using is refused. |

### Unsigned releases

FrostByte's Windows app will not be code-signed. Signing costs money every year, and since 2024 even a signed app shows the SmartScreen warning until it has built up download reputation, so for a small project it would not remove the warning for a long time.

What that means, and how the release makes up for it:

- The first time someone runs `FrostByte.exe`, Windows shows "Windows protected your PC" with "Unknown publisher". The README explains this plainly, with a screenshot, and says to choose **More info**, then **Run anyway**.
- Every release lists the SHA-256 checksum of each download, and the README shows how to check it (`Get-FileHash` on Windows, `shasum -a 256` on a Mac, `sha256sum` on Linux). That is how people can tell a download is the one GitHub Actions built.
- The Mac app is not notarized either, which needs a paid Apple developer account. macOS asks once, and the README says to choose **Open Anyway** in System Settings › Privacy & Security.
- The zip is built only by GitHub Actions from the tagged source, never on a personal PC, so anyone can see exactly how it was made.
- Unsigned apps built with PyInstaller are sometimes wrongly flagged by antivirus. If Microsoft Defender flags a release, report it to Microsoft as a false positive (Microsoft's "Submit a file for malware analysis" page) and say so in the release notes.

yt-dlp, ffmpeg and deno are not affected: FrostByte downloads them itself rather than through a browser, so Windows does not mark them as downloaded from the internet and SmartScreen does not check them.

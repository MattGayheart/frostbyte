# FrostByte features

This is the agreed feature list, written down from the design prototype. It is the checklist the app is built against. For exact wording, spacing and colors, see the [prototype](../prototype/README.md).

The people using FrostByte are not expected to be technical. Every label is plain language, and yt-dlp terms only appear where someone asks to see them.

## The flow

One screen and a single Download button: paste a link, choose what to save (step 1), add extras (step 2), decide how files are split and named, then rename any folder or file and change the details inside any file from the list of files (step 3), then press Download in "Ready to go". What step 3 shows is exactly what is saved, so there is no separate screen to check the names. Nothing downloads until the user presses Download.

## Always on screen

- **Header:** the FrostByte name, a Watching button, a Saved files button and a Settings button. On a phone Watching and Saved files are just their icons, and on the narrowest phones Settings too. Watching, Saved files and Settings open at the top, one at a time. Where files are saved is chosen in Settings, and the full path of the first file shows in "Ready to go".
- **Failed downloads alert:** appears in the header when any download has failed, and jumps to the Downloads list.

## Settings screen

### Link

- A link box and a "Look it up" button.
- Works with single videos, playlists and other sites yt-dlp supports (for example the Internet Archive).
- A bad link shows a message under the box saying it does not look like a link and what to copy instead.
- **A video opened from a playlist** (a YouTube link with both `v=` and `list=`, such as `watch?v=…&list=…` or `youtu.be/…?list=…`): instead of looking it up, it asks "This link is a video in a playlist. Which do you want?" with **Just this video** and **The whole playlist**. The one picked goes in the box and is looked up. Mixes (lists YouTube makes up from a video, starting `RD`), Watch later and Liked are not asked about: the video is looked up.

### What was found

- Thumbnail, title, channel, and facts such as length, upload date, number of chapters and subtitle languages.
- For a playlist: a checklist of its videos with "Pick all" and "Clear all".
- **Tracks, not videos, for a link with sound only** (SoundCloud, say): "Found a track", "Which tracks?", "One file per track", "From the track title" and so on, everywhere the screens would say video. A link with sound only has no picture quality to choose; for a playlist this is read from its first item, like the formats.

### Step 1: Choose what to save

- **Video** or **Audio only**.
- **Video:**
  - Picture quality cards in plain language with an estimated size (Best available, Full HD, HD, Small file). These come straight from the site and are not converted.
  - File type cards (MP4, MKV, WebM). This only changes the wrapper around the video.
- **Audio only:**
  - Sound format cards (MP3, M4A, Opus, FLAC) with estimated sizes.
  - A note naming the original sound format and saying any other choice is converted from it.
- **Format list:** a link opens the list of exact formats for the selected media type only (video formats in Video, audio formats in Audio only), with ID, quality, codec and size.
  - Picking a row uses that exact format. The cards and the list act as one choice: picking a row deselects the cards, and picking a card deselects the row.
  - If the list is hidden while a row is picked, the link says which exact format is in use.
  - An exact format belongs to one link, so it is never remembered for the next one.
- **Only part of it** (one video, not a playlist): a switch, then From and To boxes taking times such as 1:30 or 1:02:03 (To shows the video's length as a hint). Empty From is the start; empty To, or a To at or past the end, is the end. Only that piece is downloaded (yt-dlp's `--download-sections`). It starts at the key frame just before From, so it can begin a few seconds early.
  - Download waits, saying why, until the times work: a time that is not one, an end before the start, or a start past the end. The boxes only turn red once something is typed.
  - Chapters, sponsor skipping and "One file per chapter" are off for a part, since the site times them for the whole video. Ready to go shows the part and its length, and the size is the part's share. The Downloads list names the part.
  - Like an exact format, a part belongs to one link and is never remembered.

### Step 2: Add the extras

Up to five switches.

| Switch | What it does | Shown | Off, with the reason, when |
| --- | --- | --- | --- |
| Details inside the file (metadata) | Writes the title, artist, album, year, genre and more into each file, for a music or video player. Each file's details are changed from step 3's list | Always | |
| Cover picture | Embeds the thumbnail as cover art. A plain frame around it (album art put up as a wide video) is cropped off when FrostByte finishes the file in one step | Always | The file type is WebM, or the video has no picture |
| Subtitles | Embeds subtitles, with a choice of languages | Video only | The video (or a playlist's first video) has no subtitles |
| Chapters | Embeds chapter markers | Always | The video has no chapters, or each chapter is its own file (step 3) |
| Skip sponsors | Cuts marked segments using SponsorBlock, with a choice of segment types | YouTube only | |

The rule: a switch that can never apply to what is being saved or to the site is not shown (subtitles in a sound file, SponsorBlock on another site), with a one-line note where it would otherwise seem to have gone missing. A switch the link merely lacks stays in place, turned off, and says why, so it is clear it was not forgotten. For a playlist, chapters and subtitles stay on and the videos without them are saved without them.

### Step 3: Split and name your files

- **What becomes a file:** one file per video, or one file per chapter. "Per chapter" is unavailable, with an explanation, when the link has no chapters.
- **Artist and album** (audio) are worked out for each video, with nothing to choose: a title like "Artist - Album" is split in two (or "Album - Artist", when the channel is the second part); otherwise the channel is the artist and the title is the album or song. YouTube's automatic "Artist - Topic" channels give the artist without " - Topic". Extras such as "(Full Album)" are removed. Anything it gets wrong is renamed under **Your files**.
- **Ready-made layouts** to start from, including a movie layout: `Title (Year) / Title (Year)`.
- **The builder:** one row per level. Folder rows sit inside each other from top to bottom, and the last row is the file name.
  - Add pieces to any row and remove them with their ×, add or remove folder rows.
  - **Drag and drop:** drag a piece by its handle to change its order or move it to another row, and drag a folder by its grip to move it up or down. A bar shows where it will land. A row cannot hold the same piece twice. A mouse, a finger and a pen all work.
  - **The keyboard does the same:** on a piece, the left and right arrows move it within its row and up and down move it to the row above or below; on a folder's grip, up and down move the folder.
  - Pieces: Artist or Channel, Title or Album, Title (Year), Track or Chapter number, Song or Chapter title, Year, Date, Playlist, Number in playlist, Quality.
  - Wording follows the media type: Artist, Album and Song for audio; Channel, Title and Chapter for video.
- **Join pieces with:** dash, underscore or space.
- **Your files:** the folders and files exactly as they will be created, using the real names, as a tree.
  - **Click a folder or a file** to open its editor right under it (on a phone, a sheet from the bottom of the screen). Done, or Escape, closes it. Fixed parts of a name (numbers, dates, quality) are grey. Names the clean-ups or a hand edit changed are green (underlined in Monochrome), and a file with anything typed by hand says "Changed".
  - **A file's editor:** the names in its file name, each in its own box, with the fixed parts between them and the full path it is saved at. A name changes as it is typed; "Renamed. Use …" puts it back. **Previous** and **Next** step through every file, opening folded folders on the way.
  - **Inside the file (metadata),** in the same editor: Title, Artist, Year and Genre for a whole video. A song of an album has its own Title and Artist (so one song can say "feat."), its track number, and a dashed box of what every song of the album shares: Album, Album artist, Year, Genre and Disc number, where "a change here changes them all". **More details** adds the Comment (the link it came from) and the Description (the video's own). Under each box, where its value comes from: "Same as the name", "Same as the artist", "From the channel", "From the upload date", "The link it came from", "Empty: the site gives none". Typed over, it changes only what the player shows, never a file name, and says "Only inside the file. The name is …" with **Use the name**, or "Changed" with **Undo**. Typing the value it follows joins it back. **What your player will show** previews it, with the video's picture as the cover while Cover picture is on (for a single video). Characters Windows does not allow are dropped from file names but kept in the details. With the switch off in step 2, the editor says so, with **Turn it on**.
  - **A folder's editor:** the names its name is built from, renamed for every file inside, even from different videos. And the details every file inside has (an album's Album, Album artist, Year, Genre and Disc number, or for single videos the Artist and Genre): typed once, set for all of them. Where they differ, the box says so.
  - **Long lists:** each folder folds shut with its arrow and shows its first 7 files, with "Show all" for the rest. Past 20 files, "Find a file" lists the files whose names have what is typed, and the folder each is in.
  - **Quick clean-ups** that apply to every name at once: remove leading numbers, remove text in brackets, tidy capital letters.
  - **Find and replace** across every name. Each replacement is listed and can be removed.
  - **Anything typed by hand always wins** over clean-ups and replacements. "Put every name back" undoes all hand edits.
  - **Checks:**
    - *Two (or some) files would get the same name,* naming up to three of them, with a "Fix it for me" button.
    - *One artist, two spellings:* when the same artist appears with different capitalisation, which would create two folders, with a one-tap fix.
    - *Check the year:* when the layout uses a year. The year comes from the upload date, which is often not the release year. If the title contains a year in brackets, it is offered.
  - For a playlist, the names come from the playlist's list (each video's title, channel and place), so Download is ready straight away, even for a channel with thousands of videos. Only when the names need what the list leaves out (one file per chapter, or a Year, Date or Title (Year) piece) is each picked video read for its chapters, dates and year, three at a time, with "Reading the videos: 3 of 7" until done. Taking those pieces out again stops the reading. With more than 50 videos to read, step 3 and "Ready to go" say plainly that it takes a while, why (each one is a lookup on the site, and so many in a row can make the site ask FrostByte to prove it is not a robot), and what to take out to download straight away. A video that cannot be read is named from the playlist, and the list says so.

### Ready to go

- **Download** at the top. It waits while a playlist's videos are read, is off while two files would get the same name, and once the same names were sent it says "Added to Downloads" until something changes, so nothing goes twice by accident. Progress shows under it, with a link to the Downloads list.
- **Files already there.** Before downloading, FrostByte looks in the save folder. A file with the same name is listed with **Replace**, **Keep both** (the new one is saved as "Name (2)") and **Skip**, plus the same three for all of them at once. Download stays off until each one has a choice: FrostByte never replaces or skips a file by itself. A link FrostByte saved before to somewhere else is listed under **Saved before** with where and when, while that file is still there; it downloads again unless skipped. Once the file is deleted or moved, the link is not listed: it downloads as if it were new.
- **Room on the drive.** The same check says how much room the save location's drive has. When the files look too big for it (or would leave less than 500 MB), a warning says so: "There isn't enough room on C:", "This download needs about 337 MB, and C: has 300 MB free.", that FrostByte pauses when the drive is full and carries on once there is room, and **Check again**. Sizes are estimates, so Download stays on.
- What is being saved, how many files, the extras, what is skipped (YouTube only), whether the metadata is on, the estimated size and the first file's full path.
- A link shows the equivalent yt-dlp command for the curious.
- **Keep watching for new videos**, for a channel or playlist. Turning it on shows "Check every [1] [days]" (minutes, hours, days, weeks, months or years; every 15 minutes at the most often, so the site does not see a robot) and what to do with new videos: **Download them** with the choices above, or **Only tell me**. **Start watching** is its own button, apart from Download, so a channel can be watched without downloading what it has now. Everything the link lists now counts as seen, picked or not; only videos added later are new.
  - New videos are named with the layout and clean-ups from steps 3 and 4. Names typed by hand belong to the videos they were typed for, so new ones do not use them, and an exact format belongs to one video, so new ones use the quality card picked instead.

### Downloads list

- Each download shows its title, what it is, a progress bar and its status.
- **Its size.** "About 350 MB" from the lookup until yt-dlp says the real size, then "350 MB"; while it downloads, "120 MB of 350 MB" and its speed. Once saved, it is the size of what was saved, which is smaller when only the sound was kept. A playlist's videos are worked out from the first one, by how long each is.
- **Batches.** The videos of one download (a playlist, or a watched channel's new videos, "New from …") are one card under the playlist's name: how many are saved ("3 of 12 saved", and how many failed), what they come to, how far along they are, and about how long is left, with one bar. Pressing it opens the card to show each download with its own progress, size, time left and buttons; pressing it again shuts it. A single video is a row of its own, as before.
- **The whole list at once.** With two or more batches or downloads, a box above the list says how many are saved ("3 of 7 saved"), what they come to in all, how far along they are, and about how long is left at the speed they are going now. Failed downloads are left out. The percentage goes by size, so a long video counts for more than a short one, and one whose size is not known yet counts as the average of the others. Finishing steps such as joining picture and sound come after the time shown.
- **Converting the sound.** Making an MP3 or another sound format from a long video takes a while after it has downloaded (a 3½-hour episode, minutes). While it converts, the download says "Converting 34% · 6 min left" and its bar follows the converting. A batch whose downloads are all in but still converting says "Converting · about 9 min left", by the one that will take longest.
- **Finishing one at a time.** FrostByte's own finishing (adding the extras in one step, or splitting into chapters) runs for one download at a time, while the others keep downloading. Copying big files side by side only makes them take turns on the disk, so each would be ready only at the end; one at a time, each is ready as soon as its turn is done, and the list takes no longer. One waiting shows "Waiting for another download to finish".
- **In the order they go.** Running downloads come first, then waiting ones in the order they will start, then saved and failed ones, newest first.
- **Pause all** stops what is running and starts nothing new until **Resume all**; a note says the downloads are paused. Paused downloads keep what they have, and yt-dlp carries on from there.
- **Cancel all** takes every download that has not finished off the list: running, waiting and paused ones. It asks first, says how many, and points to Pause all for stopping only for a while. Saved and failed downloads stay, and Pause all ends, so the next download added starts.
- **Cancel** on one download, and Cancel all, also delete what it left in the save folder: yt-dlp's half-finished ".part" pieces and the cover picture and subtitles it fetched. Only files with its name written since it began go, so a file that was there before stays.
- **Pause** on one waiting or running download does the same for just that one: it keeps its place, shows "Paused", and the next one goes instead until **Resume**. One that is being finished (cut or tagged) is all but done, so it is left to finish. Pausing lasts until FrostByte closes.
- **Move up**, **Move down** and **Download next** change the order of waiting downloads.
- **A failed download** shows what happened, what to do, a Try again button where retrying can help, Remove, and a Details link with the raw error.
- **Paused, trying again by itself.** When a site says FrostByte is asking too often, or cannot be reached, the download pauses and tries again by itself: after 2, 10 and 30 minutes for a site that asked to slow down, and after 30 seconds, 2 and 10 minutes when the connection dropped. It keeps its place, and the downloads after it wait too. It shows why, when it goes on and which try it is, with **Try now**, **Cancel** and Details. After the third try it fails with Try again.
- **Waiting for room.** Before each download FrostByte looks at the drive again. With less than 500 MB free it pauses instead of filling the drive: "Waiting for room on C:", how to make room, and that it carries on by itself; it looks again every minute. A drive that fills up during a download waits the same way. One notification says the downloads are paused.
- Downloads rest a few seconds between each other, so a long list does not look like a flood of requests.
- **Open** on a saved download opens the file in the app the computer uses for it, such as the video player. On a phone, Open is a link to the file itself, so the phone can play it or keep it. A video split into chapters has no one file to open, so only Show in folder is there.
- **Show in folder** on a saved download opens File Explorer (or Finder) on the computer with the file selected, or its folder when the file has been moved. Only on the computer itself: a phone does not see it.
- **Filters for a long list.** Past 10 downloads, chips above the list show one kind at a time: All, In progress (waiting, running or paused), Failed and Saved, each with how many. A kind with none is left out, and once the chosen kind runs out or the list is short again, it shows them all.
- **A short list first.** Only the first 5 downloads show (running ones and the next to go come first), with "Show all 127 downloads" for the rest and "Show fewer" to fold them away again.
- **Clear finished** takes saved downloads off the list. The files stay where they are, and failed downloads stay so they can be tried again. The list keeps the 200 most recent finished ones by itself.
- **The record of saved files.** Every saved file is written down (where, from which link and chapter, when) in `saved.db` in the data folder, which is how "Saved before" knows. It is kept for good, separately from the Downloads list.

Names can only be changed before saving. Once files are saved, FrostByte leaves them alone.

## Saved files

Opened from the header. Everything FrostByte has saved, from the record of saved files, newest first, so years of downloads stay easy to find. Taking a download off the Downloads list does not take it off here; "Record of saved files" under "Clear what FrostByte keeps" does.

- **Search** by file name, folder or the link's title, and filter by **Video or Audio** and by **file type** (MP3, MP4, FLAC...), each offered only when there is more than one. It says how many match, out of how many in all, with "Show them all" when nothing matches.
- Each file shows its name, what it is, the day it was saved, the link's title when that says more than the name ("From: Harbor Lights (Full Album)"), and its folder. A file that was moved or deleted since says so.
- **Open** opens it in the computer's own app for it, or on a phone plays or keeps it through its link, while it is still there. **Show in folder** opens File Explorer at it (only on the computer itself), and **Download again** puts its link in the link box and looks it up, with "Files already there" taking it from there.
- 50 at a time, with "Show more". The list catches up when a download is saved while it is open.

## Watching

Opened from the header. Each channel and playlist being watched: how often it checks, whether it downloads new videos or only says so, what it saves and where, when it was last checked and is next checked, and when it last found something new. FrostByte checks while it is running; one that was due while it was closed is checked a minute after it starts.

- **Add a channel or playlist** from a link, for what is posted from now on. Nothing already there is downloaded or listed in the steps: a channel shows its newest video, and only videos posted after it are new. Then its name (new videos go in a folder with it), how often to check, an optional **set time** to check at ("every day at 6:30 PM", which stays on the clock when the clocks change), whether to download new videos or only say so, video or audio with the quality and format, and the save location. Extras and name clean-ups are the ones used last. If it is already watched, it says so, shows how, and asks before going on (watching it twice makes sense with other choices, such as once as video and once as audio). Ready to go asks the same way when a link looked up there is watched already.
- A channel's Videos tab lists the newest first, so each check lists only its newest 30 videos, however many thousands it has. What is new is what sits above the newest video seen before, so a video taken down further along does not make an older one look new. A premiere is new once it can be saved. A playlist is read in full each time.
- **Only some new videos**, a switch on Add, Edit and Keep watching for new videos: keep only those **with any of some words or phrases in the title** (split by commas, upper and lower case the same, each a whole word, so "trip" does not catch "Tripod"), and only those **longer than some minutes** (which leaves out Shorts and clips). A length the channel's list leaves out is looked up; one that still cannot be told is kept rather than missed. The others count as seen and are left out without a notification. The watch shows its filters ("Only titles with “live” or “part 2”, longer than 10 minutes") and how many the last check left out ("Found 4 new 2 hours ago, 3 left out by the filters").
- A YouTube channel is watched through its **Videos tab**, whichever way it is started, since the channel's own address lists only its tabs (Videos, Live, Shorts), which never change. A watch kept from before on the channel's own address moves to its Videos tab, and its next check starts afresh rather than calling every video new.
- **Check now**, and **Pause** (Resume), which keeps it on the list without checking it.
- **Edit**: its name, how often and the set time, whether it downloads new videos or only says so, its filters, video or audio, the quality and file type or sound format, and the save location. Names keep the layout and clean-ups it was set up with.
- **Delete** asks first, takes it off the list and forgets which videos it has seen. Saved videos stay where they are.
- **New videos waiting**, with "Only tell me", or ones that could not be downloaded (two would get the same name, or the save location was removed), with **Download them** and **Not these**. More than 50 new videos at once wait here too, since that is more likely a site that changed its links than a channel that posted them all.
- A check that fails says why and tries again within the hour.
- One notification per check that finds something: "New from Late Night Jazz: 2 new videos: Blue Hour and Last Call. They are downloading."

## Settings panel

Opened from the header.

- **Save locations** (see below), first.
- **Appearance:** Color or Monochrome.
- **Sign in through your browser:** Off, or a browser on this computer (only the ones found there are offered, plus the one chosen). yt-dlp then asks sites as the person signed in to them in that browser, which gets past YouTube's "prove you are not a robot" and opens age-restricted and members-only videos for accounts that may watch them.
  - Firefox (and Safari on a Mac) "Works best". Chrome, Edge and the browsers like them say to close the browser first and that it may still keep its sign-in locked; choosing one shows a warning to choose Firefox if lookups fail.
  - The sign-ins are read only while FrostByte asks a site, and never kept or sent anywhere else. Sites see the downloads as coming from that account.
  - Only the computer running FrostByte can choose it, since it uses that computer's browser; a phone sees the choice but cannot change it.
  - Errors point to it: the robot check, age-restricted and members-only problems say to turn it on, or, once it is on, to sign in to the site in that browser. A browser that is open and holding its sign-in, a sign-in locked by Chrome or Edge, and a browser with no sign-in to find each get their own explanation.
- **Phones and tablets:** "Allow phones on my network", the address and QR code, and an optional PIN. Only the computer running FrostByte can change these, and the section says so; a phone sees them but cannot change them.
  - **On Windows, FrostByte asks first.** Turning the switch on explains that Windows will ask permission to let phones through its firewall, on the home network only; Continue, then Yes in the Windows window. Windows' own firewall window, where Cancel blocks FrostByte for good, never comes up.
  - **What still keeps phones out** shows with the switch on, each with a button that fixes it after Windows' Yes: a rule blocking FrostByte ("Fix it"), and a home network Windows treats as public ("This is my home network", with a warning not to press it on a café, school or work network).
  - **When Windows' Yes is not given**, the steps to do it by hand, a button that opens the right Windows page, and "Check again".
  - **Share links straight to FrostByte** shows with the switch on: the address to share to and how to set up a shortcut for it, on an iPhone or iPad (Shortcuts) and on Android (the HTTP Shortcuts app). See "On a phone".
- **Port**.
- **Starting up:** "Start FrostByte with Windows" ("when you log in" on a Mac or Linux), off at first. FrostByte then starts with only its icon next to the clock, so it is ready for phones and checks watched channels without being opened. The same switch is in the icon's menu. Turning it off in Task Manager's Startup apps shows here as off too. Only the FrostByte app can do this, not a copy run from the source code, and only the computer can change it. If it starts a FrostByte in another folder, it says so.
- **Downloads at once:** typed in, any whole number, 0 at first. 0 is no limit: everything on the list downloads at the same time (spaced out only with Pause between downloads on). More finish a long list sooner on a fast connection, but sites may ask FrostByte to slow down. Only the computer can change it.
- **Speed limit (MB/s):** typed in, 0 (no limit) at first; decimals such as 2.5 are fine. The most all downloads together may use, so they do not slow down everything else on the internet. yt-dlp holds each download to its own rate, set when it starts, so the limit is shared between the downloads that will run together (as many as Downloads at once allows, or the whole list for 0), never below 50 KB/s each. It counts for downloads that start after it is saved. Only the computer can change it.
- **Pause between downloads:** a switch, off at first, so downloads go as fast as yt-dlp alone (a 6-track playlist took about 6 s, the same as yt-dlp by itself). On, FrostByte waits before each download starts, and as long again after one finishes, so sites like YouTube are less likely to take it for a bot and slow it down or ask to sign in. Turned on, it shows **Seconds to wait**, 3 at first, with "Recommended: 3 seconds"; any length up to an hour can be typed, decimals such as 1.5 too. The length is kept while the switch is off. Only the computer can change it.
- **Finish files in one step:** on at first. yt-dlp still joins picture and sound and cuts out sponsors, but saves the subtitles and the cover beside the file; FrostByte then writes them, the details, the chapters and the approved tags into the file in one copy, where yt-dlp copies the whole file once for each. Big videos finish about twice as fast, on a hard drive or an SSD. Turned off, yt-dlp adds them one at a time as before. It covers MP4, MKV and WebM videos and MP3, M4A and FLAC sound; Opus, an exact format and videos split into chapters are always finished by yt-dlp. Only the computer can change it.
- **Notifications:** "Tell me when downloads finish", on at first. Once the Downloads list has nothing left waiting or running, one notification on the computer sums up what just finished, instead of one per file: "Download finished", "5 downloads finished", "A download failed" with what went wrong, or "3 saved, 1 failed". Watched channels and playlists say when they find something new the same way.
  - The packaged app shows them through its icon next to the clock, as Windows notifications (macOS ones on a Mac, and on Linux through `notify-send` when the desktop has it), with no browser open.
  - Running from the source code there is no icon, so the page on the computer shows them as browser notifications while it is open. With the switch on, the section offers "Allow notifications in this browser", or says when the browser is blocking them.
  - Phones get none: browsers only allow notifications on https pages, and phones reach FrostByte over plain http.
  - **Post them to Discord**, under the switch: paste a channel's webhook URL (the channel's settings, Integrations, Webhooks, New Webhook, Copy Webhook URL) and each notification is also posted there, so it reaches every phone and computer with Discord, even with FrostByte closed. Any address that takes Discord's messages works, such as a relay on the home network. **Send a test** posts "FrostByte is connected" before or after saving, and says what went wrong if it did not arrive ("discord.com says there is no such webhook…", or that the address could not be reached). Once saved, Settings shows only enough to recognise it ("discord.com …x9Qz"), with Send a test, Change and Remove: the whole URL works like a password.
  - Each is one message from "FrostByte" with its icon: the title, what happened, and an orange stripe, or red when something failed or the drive is full. A watch's message links to the new video (or to the channel or playlist when there are several) and shows its picture. Mentions are off, so a video called "@everyone" pings nobody. A webhook that cannot be reached is skipped; downloads never wait for it.
- **New versions:** "Tell me when a new FrostByte is out", on at first. FrostByte looks once a day, and when a newer one is out, a notice at the top of the page on the computer says so: "FrostByte 0.6.0 is out", how to put it in place (or, running from the source code, to get the newest code), "See what's new and download" (the release page) and "Not now", which hides that version until a newer one comes out. Phones see the setting but not the notice, since only the computer can update.
- The **helper tools**: yt-dlp, ffmpeg and deno, each with its version.
  - **Keep helper tools up to date**, on at first: FrostByte looks once a day and fetches newer ones by itself while nothing is downloading (no download starts until it is done). yt-dlp and deno go by their latest release; ffmpeg, built every day with no version to compare, is fetched again once FrostByte's copy is 30 days old and a different build is out.
  - **Update helper tools** looks again at once and fetches whichever are behind. A line for each tool says when a newer one is out, how the fetch is going, and "Updated deno to 2.9.8." when done. Copies the person set up themselves are left alone, and say so. While a download is running it asks to wait.
- **Clear what FrostByte keeps**. A tick box for each kind, with what is kept now and what clearing it does, then one **Clear** button that asks once more ("This cannot be undone"). Saved files are never deleted, only FrostByte's own records. A kind with nothing kept is off and says "Nothing kept."; "Tick everything" ticks all the rest.
  - **Download history:** the finished and failed downloads on the list. Waiting and running ones stay.
  - **Record of saved files:** behind "Saved before". FrostByte then cannot warn about a link already saved.
  - **Your last settings:** steps 1 to 4, the names, the clean-ups, the theme and browser sign-in, back to how FrostByte starts.
  - **Save locations:** the ones added, back to Downloads only. The folders stay.
  - **Phones and tablets:** phone access off, the PIN removed and every phone signed out. Only on the computer itself.
  - **Log:** what FrostByte noted while running, for finding problems.
  - Not cleared: the port (a change needs a restart and would move the address phones use) and the helper tools (they hold nothing about the person).
- **Quit FrostByte**, last, on the computer only: stops FrostByte and any download still running, then says it has stopped. The icon's menu has Quit too, except on Linux, whose icon has no menu.

## Save locations

The first part of the Settings panel.

- A list of named folders on the computer. Pick one, or remove any with the bin. Removing one says the folder and its files stay where they are.
- **Add a save location** opens a short form (it stays folded away until then, so Settings stays short). Type a name and a folder path, or press **Browse…** to pick the folder: it starts at the path typed so far (or the home folder), with the usual folders (Desktop, Documents, Downloads, Music, Videos) and the drives to jump to, Up, and each folder's subfolders (hidden and system folders are left out). **Use this folder** fills in the path, and the name too when it is empty. Browse… is only on the computer itself, so nobody on the Wi-Fi can look through its folders. Missing names, duplicate names and paths that are not full folder paths are rejected with a clear message.
- A folder that does not exist yet is created on the first download.

## On a home server or NAS

- **A Docker image** (`ghcr.io/mattgayheart/frostbyte`, for x64 and 64-bit ARM), so FrostByte runs all the time and checks watched channels while the computer is off. Settings and helper tools live in `/data`, and files are saved to `/downloads` until other save locations are added. How to run it is in docs/DOCKER.md.
- It runs as a **server**: every device on the network can open it, with no switch to turn on, and any device that got in may change its settings. A **PIN** keeps other people out, and Settings suggests one until it is set. **Browse…** lists the folders inside the container.
- Left out, since nobody sits at a server: Show in folder (Open plays or keeps a file through its link, as on a phone), the icon, Start with Windows, Quit, Sign in through your browser and Port. Notifications go to Discord instead: the switch and **Post them to Discord** are in Settings, for any device. **Phones and tablets** shows the address in use, the PIN, and the home screen and Share tips.
- It answers to its IP address and turns away other names, so other websites cannot reach it; `FROSTBYTE_HOSTS` adds names such as `nas.local`. `FROSTBYTE_NAME` names it in Settings ("the server" at first), and `TZ` sets the time zone watches keep to.
- A newer FrostByte shows at the top of the page on any device, with how to get the new image.

## On a phone

- Everything works at phone width with comfortable touch targets.
- **A bar pinned to the bottom of the screen** so the preview is always visible:
  - The first file's folder and name, the file count, "See details" and "Download".
- The details sheet slides up from the bar with the summary and the yt-dlp command.
- Nothing scrolls sideways: the exact-format list becomes two lines per format (quality and size, then what it is made with and its ID).
- Text boxes use 16px letters, so an iPhone does not zoom in when one is tapped.
- Names to rename in "Your files" get a slightly taller area to tap than their outline shows.
- **Share a link straight to FrostByte** from the YouTube app or a browser. A shortcut set up once on the phone (Settings, Phones and tablets, says how) opens FrostByte with the link in its address, such as `http://192.168.1.20:8787/?url=<link>`. FrostByte puts the link in the link box, looks it up at once and takes it out of the address, so a reload does not look it up again. The link may be sent as it is or encoded, alone or in some text ("Watch this https://youtu.be/..."). Phones reach FrostByte over plain http, where a web app cannot join the phone's own Share menu; where it is reached over https, adding it to the home screen from Chrome on Android puts FrostByte in the Share menu by itself.

## Themes

- **Color:** dark background, off-white text, one orange accent, with green for "saved" and "changed", yellow for warnings and pink for errors.
- **Monochrome:** every color becomes white or gray. Meaning never depends on color alone: selections have a bright outline, changed names are underlined, and errors keep their icon and label.

## What is remembered

FrostByte always reopens with the settings used last, saved as they change. There are no presets: what a link offers varies too much for a saved setup to fit most links, so the last settings carry over instead, and a link that lacks a choice (no 1080p, say) uses the nearest one.

| Remembered between visits | Starts fresh each time |
| --- | --- |
| The last settings (see below) | The link |
| Save locations | Which videos are ticked |
| Theme and settings | Names and details typed by hand for one download |
| The Downloads list, including failures | An exact format picked from the format list |
| The record of every file saved | Replace, Keep both or Skip for files already there |

### What the last settings hold

Video or audio, picture quality, file type, sound format, the four extras and their options, one file per video or per chapter, the folder and file layout, the joiner, the quick clean-ups, find-and-replace rules, whether the details go inside the file, and the save location.

## Decided against

- Renaming or retagging after files are saved.
- Editing chapter timings or splitting by hand.
- A "when FrostByte opens" setting. It always picks up where the user left off.
- Presets. They were built and then removed: what a link offers varies so much that a saved setup rarely applied.
- Greying out choices in step 1 that a link does not offer. Those lists only show what can be picked. Switches follow the rule in step 2.

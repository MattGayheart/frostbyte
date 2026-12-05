# FrostByte features

This is the agreed feature list, written down from the design prototype. It is the checklist the app is built against. For exact wording, spacing and colors, see the [prototype](../prototype/README.md).

The people using FrostByte are not expected to be technical. Every label is plain language, and yt-dlp terms only appear where someone asks to see them.

## The flow

One screen and a single Download button: paste a link, choose what to save (step 1), add extras (step 2), decide how files are split and named and fix any name in the list of files (step 3), check the details inside the files (step 4), then press Download in "Ready to go". What step 3 shows is exactly what is saved, so there is no separate screen to check the names. Nothing downloads until the user presses Download.

## Always on screen

- **Header:** the FrostByte name, a Settings button, and a pill showing where files are being saved with a Change link.
- **Failed downloads alert:** appears in the header when any download has failed, and jumps to the Downloads list.

## Settings screen

### Link

- A link box and a "Look it up" button.
- Works with single videos, playlists and other sites yt-dlp supports (for example the Internet Archive).
- A bad link shows a message under the box saying it does not look like a link and what to copy instead.

### What was found

- Thumbnail, title, channel, and facts such as length, upload date, number of chapters and subtitle languages.
- For a playlist: a checklist of its videos with "Pick all" and "Clear all".

### Preset

- A dropdown showing the current preset's name and short description.
- The list scrolls, ticks the current preset, and gains a "Find a preset" box once there are more than five.
- **Automatic matching:** if every setting matches a saved preset, that preset is shown. Changing anything switches it to **Custom**. Changing it back selects the preset again.
- **Save as a preset** sits beside the dropdown at all times. It is dimmed while the settings match a preset. Pressing it asks for a name and an optional short description. Saving under an existing name replaces that preset, with a warning first.
- Nothing on the page moves when the preset flips to Custom.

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
  - An exact format belongs to one link, so it is never saved in a preset.

### Step 2: Add the extras

Four switches. "Details inside the file (metadata)" has its own step, 4.

| Switch | What it does | Notes |
| --- | --- | --- |
| Cover picture | Embeds the thumbnail as cover art | Not available for WebM |
| Subtitles | Embeds subtitles, with a choice of languages | Video only |
| Chapters | Embeds chapter markers | |
| Skip sponsors | Cuts marked segments using SponsorBlock, with a choice of segment types | YouTube only |

A switch that cannot apply is turned off and says why.

### Step 3: Split and name your files

- **What becomes a file:** one file per video, or one file per chapter. "Per chapter" is unavailable, with an explanation, when the link has no chapters.
- **Where artist and album come from** (audio playlists): from the video title ("Artist - Album"), or channel as artist and title as album. Extras such as "(Full Album)" are removed.
- **Ready-made layouts** to start from, including a movie layout: `Title (Year) / Title (Year)`.
- **The builder:** one row per level. Folder rows sit inside each other from top to bottom, and the last row is the file name.
  - Add pieces to any row and remove them with their ×, add or remove folder rows.
  - **Drag and drop:** drag a piece by its handle to change its order or move it to another row, and drag a folder by its grip to move it up or down. A bar shows where it will land. A row cannot hold the same piece twice. A mouse, a finger and a pen all work.
  - **The keyboard does the same:** on a piece, the left and right arrows move it within its row and up and down move it to the row above or below; on a folder's grip, up and down move the folder.
  - Pieces: Artist or Channel, Title or Album, Title (Year), Track or Chapter number, Song or Chapter title, Year, Date, Playlist, Number in playlist, Quality.
  - Wording follows the media type: Artist, Album and Song for audio; Channel, Title and Chapter for video.
- **Join pieces with:** dash, underscore or space.
- **Your files:** the folders and files exactly as they will be created, using the real names.
  - **Every name from the link is a pill with a pencil.** Click it and type over it: Enter or leaving the box keeps it, Escape does not, and "Put back" undoes a hand edit. Fixed parts (numbers, dates, quality) are plain text. Changed names are green (underlined in Monochrome), and hovering shows the original.
  - **Quick clean-ups** that apply to every name at once: remove leading numbers, remove text in brackets, tidy capital letters.
  - **Find and replace** across every name. Each replacement is listed and can be removed.
  - **Anything typed by hand always wins** over clean-ups and replacements. "Put every name back" undoes all hand edits.
  - The first 7 files show, with "Show all" for the rest.
  - **Checks:**
    - *Several files would get the same name,* with a "Fix it for me" button.
    - *One artist, two spellings:* when the same artist appears with different capitalisation, which would create two folders, with a one-tap fix.
    - *Check the year:* when the layout uses a year. The year comes from the upload date, which is often not the release year. If the title contains a year in brackets, it is offered.
  - For a playlist, each picked video is read for its chapters, dates and year, three at a time, with "Reading the videos: 3 of 7" until done. A video that cannot be read is named from the playlist, and the list says so.

### Step 4: Details inside the file (metadata)

- **A switch** at the top. Off, only the folder and file names are saved.
- The title, artist, album, track number and year a music or video player shows. They are filled in from the names in step 3 and **follow them** ("Same as the name").
- Typing over one changes only what the player shows, never a file name: it then says "Only inside the file. The name says …" with **Use the name** to follow the name again. Typing the name's own value joins it back too.
- One block per video, the first one open. A whole video has Title, Artist and Year. A video split into chapters has Artist, Album and Year shared by all its files, and a Title for each track.
- **What your player will show:** the details of the file whose field was used last, and its file name. Characters Windows does not allow are dropped from file names but kept in the details.

### Ready to go

- **Download** at the top. It waits while a playlist's videos are read, is off while two files would get the same name, and once the same names were sent it says "Added to Downloads" until something changes, so nothing goes twice by accident. Progress shows under it, with a link to the Downloads list.
- What is being saved, how many files, the extras, what is skipped, whether the metadata is on, the estimated size and the first file's full path.
- A link shows the equivalent yt-dlp command for the curious.

### Downloads list

- Each download shows its title, what it is, a progress bar and its status.
- **A failed download** shows what happened, what to do, a Try again button where retrying can help, Remove, and a Details link with the raw error.

Names can only be changed before saving. Once files are saved, FrostByte leaves them alone.

## Settings panel

Opened from the header.

- **Appearance:** Color or Monochrome.
- **Presets:** one compact row per preset with its name and description. Tap a row to use it, the pencil to rename or describe it, the bin to delete it. Editing shows a read-only line listing what the preset contains.
- **What is remembered**, shown as two plain lists (see below).

## Save locations

Opened from the "Change" link in the header.

- A list of named folders on the computer. Pick one, or remove any with the bin.
- Add a place by typing a name and a folder path. Missing names, duplicate names and paths that are not full folder paths are rejected with a clear message.
- A folder that does not exist yet is created on the first download.

## On a phone

- Everything works at phone width with comfortable touch targets.
- **A bar pinned to the bottom of the screen** so the preview is always visible:
  - The first file's folder and name, the file count, "See details" and "Download".
- The details sheet slides up from the bar with the summary and the yt-dlp command.

## Themes

- **Color:** dark background, off-white text, one orange accent, with green for "saved" and "changed", yellow for warnings and pink for errors.
- **Monochrome:** every color becomes white or gray. Meaning never depends on color alone: selections have a bright outline, changed names are underlined, and errors keep their icon and label.

## What is remembered

FrostByte always reopens with the settings used last.

| Remembered between visits | Starts fresh each time |
| --- | --- |
| Presets and everything in them | The link |
| Save locations | Which videos are ticked |
| Theme and settings | Names typed by hand for one download |
| The Downloads list, including failures | An exact format picked from the format list |

### What a preset contains

Video or audio, picture quality, file type, sound format, the five extras and their options, one file per video or per chapter, the folder and file layout, the joiner, where artist and album come from, the quick clean-ups, find-and-replace rules, and the save location.

## Decided against

- Renaming or retagging after files are saved.
- Editing chapter timings or splitting by hand.
- A "when FrostByte opens" setting. It always picks up where the user left off.
- Greying out choices that cannot be combined. Lists only show what can be picked.

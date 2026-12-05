# FrostByte features

This is the agreed feature list, written down from the design prototype. It is the checklist the app is built against. For exact wording, spacing and colors, see the [prototype](../prototype/README.md).

The people using FrostByte are not expected to be technical. Every label is plain language, and yt-dlp terms only appear where someone asks to see them.

## The flow

One flow with two screens and a single Download button.

1. **Settings screen:** paste a link, choose what to save, add extras, decide how files are split and named.
2. **Check the names screen:** review and fix the names, then download.

"Back to settings" returns without losing anything. Nothing downloads until the user presses Download on the second screen.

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

Five switches:

| Switch | What it does | Notes |
| --- | --- | --- |
| Details inside the file | Embeds title, channel, date and description | |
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
  - Add pieces to any row, remove them, add or remove folder rows, move a folder up.
  - Pieces: Artist or Channel, Title or Album, Title (Year), Track or Chapter number, Song or Chapter title, Year, Date, Playlist, Number in playlist, Quality.
  - Wording follows the media type: Artist, Album and Song for audio; Channel, Title and Chapter for video.
- **Join pieces with:** dash, underscore or space.
- **Duplicate warning:** if several files would get the same name, a warning appears with a "Fix it for me" button.
- **Live preview:** a folder tree showing exactly what will be created, using the real names.

### Summary and next step

- A "Ready to go" summary: what is being saved, how many files, the extras, what is skipped, the estimated size and the first file's full path.
- **"Next: check the names"** opens the second screen.
- A link shows the equivalent yt-dlp command for the curious.

### Downloads list

- Each download shows its title, what it is, a progress bar and its status.
- **A failed download** shows what happened, what to do, a Try again button where retrying can help, Remove, and a Details link with the raw error.

## Check the names screen

- **Back to settings** button, clearly visible, with an arrow.
- A reminder of the folder layout, which is not changed here.
- **Quick clean-ups** that apply to every name at once: remove leading numbers, remove text in brackets, tidy capital letters.
- **Find and replace** across every name. Each replacement is listed and can be removed.
- **Anything typed by hand always wins** over clean-ups and replacements.
- **A preset row** saying which preset these settings belong to, with the same Save as a preset button.
- **Notices:**
  - *One artist, two spellings:* when the same artist appears with different capitalisation, which would create two folders, with a one-tap fix.
  - *Check the year:* when the layout uses a year. The year comes from the upload date, which is often not the release year. If the title contains a year in brackets, it is offered.
- **One card per video**, opening to show:
  - Artist (or Channel), Album (or Title) and Year fields.
  - One row per song or chapter with an editable title, the resulting file name beside it, the original under it, and Undo for hand edits.
  - For "one file per video", a single file name instead of rows.
- **Folders and files:** the full folder tree with changed names marked.
- **What your player will show:** the tags for the name being edited. Tags come from the same names as the files. Characters Windows does not allow are dropped from file names but kept in tags.
- **Download** starts the job. Progress appears here, with a link back to the Downloads list.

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
  - On the settings screen: the first file's folder and name, the file count, "See details" and "Next: check names".
  - On the names screen: the folder and name for the field being edited, how many names have changed, a back button, "See all folders" and "Download".
- The details sheet slides up from the bar with the summary and the folder tree.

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

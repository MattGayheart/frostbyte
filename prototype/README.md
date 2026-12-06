# Design prototype

These files are the clickable prototype that FrostByte's screens and behaviour were designed in. They are the visual and behavioural reference for the real app. They are not the app, and none of this code ships.

## What is here

| File | What it is |
| --- | --- |
| `project/Main.dc.html` | The whole flow in one component: settings screen, "Check the names" screen, Settings panel, phone layout and both themes. Markup at the top, logic in the script at the bottom. |
| `project/Phone.dc.html`, `Review*.dc.html`, `Features*.dc.html`, `Mono*.dc.html` | Thin wrappers that show `Main` at phone size, opened on a particular screen, or in the monochrome theme. |
| `project/canvas.json` | The layout of those frames on the design canvas. |
| `names-redesign.html` | The redesign that replaced the "Check the names" screen, now built: the file list in step 3 can be edited, pieces and folders are dragged into order, and step 4 held the details inside the file (metadata), until `files-redesign.html` folded it into step 3. Where it and the app differ, the app wins. Unlike the files above, it opens in a browser. It borrows the app's styles from `web/src`; run `npm install` in `web/` first so its fonts load too. |
| `files-redesign.html` | The redesign that folded step 4 into step 3's file tree, now built: step 4 is folded into step 3's file tree. Click a folder to rename it and set the details every file inside shares; click a file to rename it and change what is written inside it, with Previous and Next to step through files. The details switch moves to step 2, and Genre, Album artist, Comment, Disc number and Description become editable. Opens in a browser like `names-redesign.html`. |

## How to read it

The files use a small template format from the design tool they were made in, so they do not open directly in a browser. They are still plain text and worth reading:

- **Markup** shows the exact structure, wording, spacing and colors of every screen.
- **`renderVals()`** in the script holds the behaviour: how names are built from pieces, how clean-ups apply, how a preset is matched, what the summary and the yt-dlp command look like, and which states exist.

All data in it is made up (sample videos, sizes, formats and failed downloads). Nothing is saved between visits.

## Using it while building

Treat [../docs/FEATURES.md](../docs/FEATURES.md) as the checklist and this prototype as the answer to "what exactly should that look like?". Where the two disagree, the feature list wins, because it records the later decisions.

"""Taking the plain border off a cover picture before it goes into the file.

A video's picture is 16:9, so when a song's square album art is put up as a
video its thumbnail is the art in the middle of a wide frame of one colour,
usually black. Put into a music file as it is, players show the art small with
bars around it. This finds that frame and crops it away.

Only a frame of one colour is taken off, and only as much as is on both
opposite sides, since the site centres the art. So art whose own top is the
same colour as the frame keeps it, and a thumbnail with no frame (or a blurred
one) is left as it is. Anything that goes wrong leaves the picture as it was:
a cover with bars is better than no file.

FrostByte trims the cover itself when it finishes a file in one step (see
finish.py). When yt-dlp finishes the file, yt-dlp runs FrostByte with
--trim-cover once the cover is saved and before it goes in (see ytdlp_options).
"""

from __future__ import annotations

import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

# How far a pixel's red, green or blue may be from the frame's colour and still
# count as frame: thumbnails are JPEGs, whose flat areas are not quite flat.
_TOLERANCE = 24
# The share of a row or column (and one pixel more) that may differ and still count as frame, for specks.
_SPECKS = 0.01
# Less than this much frame on a side is left alone.
_LEAST = 4
_SIZE = re.compile(r"Stream #0:\d+.*?: Video: .*?, (\d{2,5})x(\d{2,5})")


def frame(pixels: bytes, width: int, height: int) -> tuple[int, int, int, int] | None:
    """Where the picture inside a plain frame is, as (x, y, width, height).

    pixels holds red, green and blue bytes, row by row. None when there is no
    frame worth taking off.
    """
    if width < 2 or height < 2 or len(pixels) != width * height * 3:
        return None
    colour = pixels[0:3]

    def plain(offsets: range) -> bool:
        allowed = int(len(offsets) * _SPECKS) + 1
        for offset in offsets:
            if any(abs(pixels[offset + c] - colour[c]) > _TOLERANCE for c in range(3)):
                allowed -= 1
                if allowed < 0:
                    return False
        return True

    def row(y: int) -> range:
        return range(y * width * 3, (y + 1) * width * 3, 3)

    def column(x: int) -> range:
        return range(x * 3, width * height * 3, width * 3)

    def count(lines: range, line) -> int:
        n = 0
        for i in lines:
            if not plain(line(i)):
                break
            n += 1
        return n

    top = count(range(height), row)
    if top == height:
        return None  # all one colour: nothing to keep
    bottom = count(range(height - 1, -1, -1), row)
    left = count(range(width), column)
    right = count(range(width - 1, -1, -1), column)
    # The art is centred, so take only what both sides share.
    across = min(left, right) if min(left, right) >= _LEAST else 0
    down = min(top, bottom) if min(top, bottom) >= _LEAST else 0
    if not across and not down:
        return None
    return across, down, width - 2 * across, height - 2 * down


def trim(ffmpeg: Path, picture: Path) -> bool:
    """Crop a plain frame off the picture, in place. Says whether it did."""
    try:
        read = subprocess.run(
            [str(ffmpeg), "-hide_banner", "-nostdin", "-i", str(picture),
             "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
            capture_output=True, creationflags=_NO_WINDOW,
        )
        size = _SIZE.search(read.stderr.decode("utf-8", "replace"))
        if read.returncode != 0 or size is None:
            return False
        box = frame(read.stdout, int(size[1]), int(size[2]))
        if box is None:
            return False
        x, y, w, h = box
        cropped = picture.with_name(f".{picture.stem}.frostbyte-part{picture.suffix}")
        quality = ["-q:v", "2"] if picture.suffix.lower() in (".jpg", ".jpeg") else []
        done = subprocess.run(
            [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(picture),
             "-vf", f"crop={w}:{h}:{x}:{y}", "-frames:v", "1", "-update", "1", *quality, str(cropped)],
            capture_output=True, creationflags=_NO_WINDOW,
        )
        if done.returncode != 0 or not cropped.is_file():
            cropped.unlink(missing_ok=True)
            return False
        os.replace(cropped, picture)
        return True
    except Exception:  # the cover goes in as it was
        return False


# How yt-dlp starts FrostByte to trim a cover (see __main__.main).
COMMAND_LINE = "--trim-cover"


def ytdlp_options(ffmpeg: Path) -> list[str]:
    """Asks yt-dlp to have FrostByte trim the cover once it is saved, before it
    is put into the file. yt-dlp runs the command through the system's shell."""
    if getattr(sys, "frozen", False):
        start = [sys.executable, COMMAND_LINE]  # the packaged app itself
    else:
        start = [sys.executable, "-m", "frostbyte", COMMAND_LINE]
    start.append(str(ffmpeg))
    joined = subprocess.list2cmdline(start) if os.name == "nt" else shlex.join(start)
    # yt-dlp fills in "%(...)" fields, so a "%" of FrostByte's own is doubled. The
    # cover saved last is the one yt-dlp puts in.
    return ["--exec", "before_dl:" + joined.replace("%", "%%") + " %(thumbnails.-1.filepath)q"]


def command_line(arguments: list[str]) -> int:
    """FrostByte started by yt-dlp with --trim-cover FFMPEG PICTURE. It always
    says it worked, since yt-dlp would stop the download otherwise."""
    if len(arguments) == 2 and arguments[1] not in ("", "NA"):
        trim(Path(arguments[0]), Path(arguments[1]))
    return 0

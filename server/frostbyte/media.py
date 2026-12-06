"""The only module that runs ffmpeg: splitting a download into chapters, and tags.

yt-dlp could split by chapters itself, but FrostByte splits with ffmpeg so each
file gets the name and the tags approved on the "Check the names" screen.
Streams are copied, never re-encoded, so splitting is quick and loses nothing.
Video is cut at the nearest key frame, which can be a moment off; sound is exact.
"""

from __future__ import annotations

import os
import subprocess
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class MediaProblem(Exception):
    """ffmpeg failed. ``lines`` holds what it said, for the Details link."""

    def __init__(self, what: str, lines: list[str]) -> None:
        super().__init__(what)
        self.what = what
        self.lines = lines


@dataclass(frozen=True)
class Part:
    start: float  # seconds
    end: float
    target: Path  # without extension
    tags: dict | None


def tag_arguments(tags: dict | None) -> list[str]:
    """ffmpeg's -metadata options for FrostByte's tags. ffmpeg names them the same
    way for MP3, M4A, MP4, MKV, Opus and FLAC files."""
    if not tags:
        return []
    out: list[str] = []
    for key in ("title", "artist", "album", "album_artist"):
        if tags.get(key):
            out += ["-metadata", f"{key}={tags[key]}"]
    if tags.get("track"):
        track = f"{tags['track']}/{tags['tracks']}" if tags.get("tracks") else str(tags["track"])
        out += ["-metadata", f"track={track}"]
    if tags.get("disc"):
        out += ["-metadata", f"disc={tags['disc']}"]
    if tags.get("year"):
        out += ["-metadata", f"date={tags['year']}"]
    # yt-dlp already wrote the site's genre, the link as the comment (and as
    # purl) and the description (and as synopsis). These replace them only when
    # sent; sent empty, ffmpeg takes them out. A description replaces its
    # synopsis copy too, and an emptied comment takes the link out altogether.
    for key in ("genre", "comment", "description"):
        if key in tags:
            out += ["-metadata", f"{key}={tags[key]}"]
    if "description" in tags:
        out += ["-metadata", f"synopsis={tags['description']}"]
    if tags.get("comment") == "":
        out += ["-metadata", "purl="]
    return out


# Every stream except data streams (MP4 keeps chapter text there, which cannot be copied).
_STREAMS = ["-map", "0", "-map", "-0:d", "-c", "copy"]


def split_command(ffmpeg: Path, source: Path, part: Part, output: Path) -> list[str]:
    return [
        str(ffmpeg), "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-ss", f"{part.start:.3f}", "-to", f"{part.end:.3f}",
        "-i", str(source),
        *_STREAMS,
        "-map_chapters", "-1",  # a chapter file is one chapter: it carries none
        *tag_arguments(part.tags),
        str(output),
    ]


def tag_command(ffmpeg: Path, source: Path, tags: dict | None, output: Path) -> list[str]:
    return [
        str(ffmpeg), "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-i", str(source),
        *_STREAMS,
        *tag_arguments(tags),
        str(output),
    ]


def _run(command: list[str], what: str) -> None:
    try:
        done = subprocess.run(
            command, capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=_NO_WINDOW
        )
    except OSError as error:
        raise MediaProblem(what, [f"ERROR: {error}"]) from error
    if done.returncode != 0:
        lines = [line for line in done.stderr.splitlines() if line.strip()][-20:]
        raise MediaProblem(what, lines or [f"ffmpeg stopped with code {done.returncode}"])


def _temporary(final: Path) -> Path:
    # Same folder and extension, so ffmpeg picks the right file type and the move is instant.
    return final.with_name(f".{final.stem}.frostbyte-part{final.suffix}")


def split(
    ffmpeg: Path, source: Path, parts: Sequence[Part], on_part: Callable[[int], None] | None = None
) -> list[Path]:
    """Cut source into one file per part. Returns the files, in order.

    Each file is written under a temporary name and then moved into place, so a
    half-written file never carries a finished name.
    """
    saved: list[Path] = []
    for number, part in enumerate(parts):
        if on_part:
            on_part(number)
        final = part.target.with_name(part.target.name + source.suffix)
        final.parent.mkdir(parents=True, exist_ok=True)
        temporary = _temporary(final)
        try:
            _run(split_command(ffmpeg, source, part, temporary), "FrostByte could not split the file into chapters")
            os.replace(temporary, final)
        finally:
            temporary.unlink(missing_ok=True)
        saved.append(final)
    return saved


def retag(ffmpeg: Path, file: Path, tags: dict | None) -> None:
    """Write the approved tags into a saved file, in place."""
    if not tags:
        return
    temporary = _temporary(file)
    try:
        _run(tag_command(ffmpeg, file, tags, temporary), "FrostByte could not write the tags")
        os.replace(temporary, file)
    finally:
        temporary.unlink(missing_ok=True)

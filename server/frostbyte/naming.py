"""Folder and file names for videos a watched channel or playlist adds.

The browser works out every name the person sees (web/src/naming/naming.ts),
so what is saved is exactly what was shown. A watch downloads new videos while
no page may be open, so it needs the same names here. This is the part of
naming.ts that applies with nothing typed by hand: the layout and clean-ups
chosen in steps 3 and 4, applied to what the link gives.

Both follow the same cases in web/src/naming/cases.json, which the tests on
each side check, so the two cannot drift apart unnoticed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field

PieceId = Literal["artist", "title", "movie", "track", "song", "year", "date", "playlist", "plnum", "quality"]
Separator = Literal[" - ", "_", " "]

MAX_NAME = 180


class Layout(BaseModel):
    split: bool = False
    folders: list[list[PieceId]] = Field(default_factory=list, max_length=10)
    file: list[PieceId] = Field(default_factory=lambda: ["title"], max_length=10)
    separator: Separator = " - "


class Replacement(BaseModel):
    find: str = Field(max_length=200)
    replace: str = Field(max_length=200)


class Cleanups(BaseModel):
    numbers: bool = True
    brackets: bool = False
    capitals: bool = False
    replacements: list[Replacement] = Field(default_factory=list, max_length=50)


@dataclass(frozen=True)
class Context:
    kind: Literal["video", "audio"]
    is_playlist: bool = True
    can_split: bool = True
    playlist_title: str = ""
    playlist_size: int = 0
    quality: str = ""  # "1080p", for the Quality piece


@dataclass(frozen=True)
class Video:
    url: str
    index: int  # its number in the playlist, from 1
    title: str
    channel: str | None = None
    upload_date: str | None = None  # "2024-05-01"
    release_year: str | None = None
    chapters: tuple[dict, ...] | None = None  # each with title, start and end; None until looked up


# ---------------------------------------------------------------------------
# Safe names
# ---------------------------------------------------------------------------

_NOT_ALLOWED = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = re.compile(r"^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$", re.IGNORECASE)


def safe_name(text: str) -> str:
    """A file or folder name Windows accepts, as safeName in web/src/naming/safe.ts."""
    name = re.sub(r"\s+", " ", _NOT_ALLOWED.sub("", text)).strip()
    name = re.sub(r"[. ]+$", "", name)
    if len(name) > MAX_NAME:
        name = re.sub(r"[. ]+$", "", name[:MAX_NAME])
    if _RESERVED.match(name):
        name = f"{name} (video)"
    return name or "Untitled"


# ---------------------------------------------------------------------------
# Layouts
# ---------------------------------------------------------------------------


def _available(layout: Layout, context: Context) -> set[str]:
    out = set()
    for piece in ("artist", "title", "movie", "track", "song", "year", "date", "playlist", "plnum", "quality"):
        if piece in ("track", "song") and not layout.split:
            continue
        if piece in ("playlist", "plnum") and not context.is_playlist:
            continue
        if piece == "quality" and context.kind != "video":
            continue
        out.add(piece)
    return out


def _per_video(layout: Layout) -> Layout:
    def row(pieces: list[str]) -> list[str]:
        out: list[str] = []
        for piece in pieces:
            now = "title" if piece == "song" else piece
            if now != "track" and now not in out:
                out.append(now)
        return out

    return layout.model_copy(update={"split": False, "folders": [row(r) for r in layout.folders], "file": row(layout.file)})


def usable_layout(layout: Layout, context: Context) -> Layout:
    """The layout with pieces that do not apply left out, as usableLayout does."""
    whole = _per_video(layout) if layout.split and not context.can_split else layout
    ok = _available(whole, context)
    return whole.model_copy(
        update={"folders": [[p for p in r if p in ok] for r in whole.folders], "file": [p for p in whole.file if p in ok]}
    )


def file_row(layout: Layout) -> list[str]:
    if layout.file:
        return list(layout.file)
    return ["track", "song"] if layout.split else ["title"]


def needs_details(layout: Layout) -> bool:
    """Whether names need each video's details: its chapters, dates or year."""
    rows = [*layout.folders, file_row(layout)]
    return layout.split or any(p in ("year", "date", "movie") for r in rows for p in r)


# ---------------------------------------------------------------------------
# Names from what the link gave, and the clean-ups
# ---------------------------------------------------------------------------

_UPLOAD_EXTRAS = re.compile(
    r"\s*[(\[](?:full album|full ep|complete album|official (?:music |lyric )?video|official audio|"
    r"official visuali[sz]er|lyrics?(?: video)?|audio|visuali[sz]er|hd|hq|4k|1080p|720p)"
    r"(?:\s*[,/]?\s*(?:hd|hq|4k|1080p|720p|remastered))?[)\]]",
    re.IGNORECASE,
)
_TRAILING_EXTRAS = re.compile(r"\s*[-|–—]\s*(?:full album|full ep|complete album)\s*$", re.IGNORECASE)
_ARTIST_TITLE = re.compile(r"^(.+?)\s+[-–—]\s+(.+)$")
_LEADING_NUMBER = re.compile(r"^\s*\d{1,3}\s*[.\-)\]:]+\s*")
_IN_BRACKETS = re.compile(r"\s*[(\[][^)\]]*[)\]]")
_WORD_START = re.compile(r'(^|[\s\-(\[/"])([^\W\d_])')


def without_upload_extras(text: str) -> str:
    out = re.sub(r"\s+", " ", _TRAILING_EXTRAS.sub("", _UPLOAD_EXTRAS.sub("", text))).strip()
    return out or text.strip()


def split_artist_title(title: str) -> tuple[str, str] | None:
    match = _ARTIST_TITLE.match(without_upload_extras(title))
    return (match[1].strip(), match[2].strip()) if match else None


# YouTube's automatic channels for an artist's music are called "Artist - Topic".
_TOPIC = re.compile(r"\s+[-–—]\s+topic$", re.IGNORECASE)
_LETTER = re.compile(r"[^\W\d_]")


def channel_name(channel: str | None) -> tuple[str, bool]:
    """The channel's name without YouTube's " - Topic", and whether it had it."""
    name = (channel or "").strip() or "Unknown"
    topic = bool(_TOPIC.search(name))
    return (_TOPIC.sub("", name) if topic else name), topic


def _same_name(a: str, b: str) -> bool:
    return " ".join(a.split()).lower() == " ".join(b.split()).lower()


def artist_and_title(video: Video, context: Context) -> tuple[str, str]:
    """Artist and album (or song), worked out from each video: see artistAndTitle in naming.ts."""
    channel, topic = channel_name(video.channel)
    parsed = split_artist_title(video.title) if context.kind == "audio" and not topic else None
    if parsed and _LETTER.search(parsed[0]):
        artist, title = parsed
        if _same_name(title, channel) and not _same_name(artist, channel):
            return title, artist
        return artist, title
    return channel, without_upload_extras(video.title)


def tidy_capitals(text: str) -> str:
    return _WORD_START.sub(lambda m: m[1] + m[2].upper(), text.lower())


def clean_name(raw: str, cleanups: Cleanups, is_song: bool) -> str:
    text = raw
    if cleanups.numbers and is_song:
        text = _LEADING_NUMBER.sub("", text, count=1)
    if cleanups.brackets:
        text = _IN_BRACKETS.sub("", text)
    if cleanups.capitals:
        text = tidy_capitals(text)
    for replacement in cleanups.replacements:
        if replacement.find:
            text = text.replace(replacement.find, replacement.replace)
    return re.sub(r"\s+", " ", text).strip()


@dataclass(frozen=True)
class Names:
    artist: str
    title: str
    year: str
    songs: tuple[str, ...]


def names(video: Video, layout: Layout, context: Context, cleanups: Cleanups) -> Names:
    artist, title = artist_and_title(video, context)
    year = video.release_year if video.release_year is not None else (video.upload_date or "")[:4]
    return Names(
        artist=clean_name(artist, cleanups, False),
        title=clean_name(title, cleanups, False),
        year=year,
        songs=tuple(clean_name(str(c.get("title", "")), cleanups, True) for c in video.chapters or ()),
    )


# ---------------------------------------------------------------------------
# Files
# ---------------------------------------------------------------------------


def _pad(number: int, of: int) -> str:
    return str(number).zfill(max(2, len(str(of))))


def _values(video: Video, found: Names, chapter: int | None, context: Context) -> dict[str, str]:
    return {
        "artist": found.artist,
        "title": found.title,
        "movie": f"{found.title} ({found.year})" if found.year else found.title,
        "track": "" if chapter is None else _pad(chapter + 1, len(found.songs)),
        "song": found.title if chapter is None else found.songs[chapter],
        "year": found.year,
        "date": video.upload_date or "",
        "playlist": context.playlist_title,
        "plnum": _pad(video.index, context.playlist_size),
        "quality": context.quality,
    }


def _join(row: list[str], values: dict[str, str], separator: str) -> str:
    return separator.join(v for v in (values[p].strip() for p in row) if v)


def files(video: Video, layout: Layout, context: Context, cleanups: Cleanups) -> list[dict]:
    """Every file a video becomes: its chapter (or None), folders, name and tags."""
    found = names(video, layout, context, cleanups)
    chapters: list[int | None] = list(range(len(found.songs))) if layout.split and found.songs else [None]
    out = []
    for chapter in chapters:
        values = _values(video, found, chapter, context)
        folders = [safe_name(row) for row in (_join(r, values, layout.separator) for r in layout.folders) if row]
        name = safe_name(_join(file_row(layout), values, layout.separator) or values["title"])
        split = chapter is not None
        out.append(
            {
                "chapter": chapter,
                "folders": folders,
                "name": name,
                "tags": {
                    "title": found.songs[chapter] if split else found.title,
                    "artist": found.artist,
                    "album": found.title if split else "",
                    "album_artist": found.artist if split else "",
                    "track": chapter + 1 if split else None,
                    "tracks": len(found.songs) if split else None,
                    "disc": "",
                    "year": found.year,
                },
            }
        )
    return out


def plan_item(video: Video, layout: Layout, context: Context, cleanups: Cleanups) -> dict:
    """The download plan's item for a video, as prepare() in web/src/lookup/plan.ts builds it."""
    own = files(video, layout, context, cleanups)
    if own[0]["chapter"] is not None:
        chapters = video.chapters or ()
        return {
            "url": video.url,
            "title": video.title,
            "folders": [],
            "name": safe_name(video.title),
            "tags": None,
            "chapters": [
                {
                    "start": chapters[f["chapter"]]["start"],
                    "end": chapters[f["chapter"]]["end"],
                    "folders": f["folders"],
                    "name": f["name"],
                    "tags": f["tags"],
                }
                for f in own
            ],
        }
    first = own[0]
    return {"url": video.url, "title": video.title, "folders": first["folders"], "name": first["name"], "tags": first["tags"], "chapters": []}

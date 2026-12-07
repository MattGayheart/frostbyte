"""Checks a download plan before it runs.

The browser works out every name (so the preview it shows is exactly what is
saved) and sends a plan: the choices from step 1, the extras, and for each
video its link, folder, file name and tags. A video split into one file per
chapter lists each chapter's start, end, folders, name and tags instead. This module refuses anything unsafe
instead of quietly changing it, so what is saved always matches what was shown.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from . import paths, ytdlp

# Sponsor segment types FrostByte offers, as SponsorBlock names them.
SPONSOR_SEGMENTS = ("sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "music_offtopic", "filler")
QUALITY_CAPS = {"best": None, "1080": 1080, "720": 720, "480": 480}

MAX_NAME_LENGTH = 180
MAX_ITEMS = 5000
MAX_CHAPTERS = 1000
MAX_TAG_LENGTH = 1000
MAX_DESCRIPTION_LENGTH = 5000

# Characters Windows does not allow in file names, plus control characters.
_BAD_CHARACTERS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = re.compile(r"^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$", re.IGNORECASE)
_FORMAT_ID = re.compile(r"^[A-Za-z0-9_.\-]{1,64}$")
_LANGUAGE = re.compile(r"^[A-Za-z0-9_\-]{1,40}$")


class Extras(BaseModel):
    details: bool = True
    cover: bool = True
    subtitles: bool = False
    subtitle_languages: list[str] = Field(default_factory=list)
    chapters: bool = True
    sponsors: bool = False
    sponsor_segments: list[str] = Field(default_factory=list)


class Tags(BaseModel):
    """What a music or video player shows. Empty values are left out of the file."""

    title: str = ""
    artist: str = ""
    album: str = ""
    album_artist: str = ""
    track: int | None = None
    tracks: int | None = None  # how many tracks the album has
    disc: str = ""  # "1", or "1/2" for the first of two
    year: str = ""
    # yt-dlp writes these itself. Left out (None), what it wrote stays; empty, it is taken out.
    genre: str | None = None
    comment: str | None = None
    description: str | None = None  # the one tag that keeps its line breaks


class ChapterFile(BaseModel):
    """One chapter of a video, saved as its own file."""

    start: float  # seconds
    end: float
    folders: list[str] = Field(default_factory=list)
    name: str
    tags: Tags | None = None
    # The person chose Replace for a file that is already there.
    replace: bool = False


class Part(BaseModel):
    """Only this piece of a video is saved: from start to end, in seconds. No end means to the end."""

    start: float = Field(default=0, ge=0)
    end: float | None = None


class PlanItem(BaseModel):
    url: str
    title: str
    # Folders inside the save location, outermost first. Empty means the save location itself.
    folders: list[str] = Field(default_factory=list)
    # The file name without its extension, which yt-dlp adds.
    name: str
    tags: Tags | None = None
    # Set to split the video into one file per chapter. folders and name are then not used.
    chapters: list[ChapterFile] = Field(default_factory=list)
    # Set to save only part of the video. Not with chapters.
    part: Part | None = None
    # The person chose Replace for a file that is already there. Without it, a
    # file in the way stops the download instead of being overwritten.
    replace: bool = False
    # About how many bytes it comes to, as Ready to go worked out from the lookup.
    # The Downloads list shows it until yt-dlp says the real size.
    size: float | None = Field(default=None, ge=0)


class DownloadPlan(BaseModel):
    kind: Literal["video", "audio"]
    quality: Literal["best", "1080", "720", "480"] = "best"
    container: Literal["mp4", "mkv", "webm"] = "mp4"
    sound: Literal["mp3", "m4a", "opus", "flac"] = "mp3"
    exact: str | None = None
    extras: Extras = Field(default_factory=Extras)
    # The save location's id. The server looks up its folder, so it only ever
    # writes inside places the user added. None means the one in use.
    place: str | None = Field(default=None, max_length=40)
    # What was looked up, such as the playlist's name: the Downloads list shows
    # the videos of one download under it.
    title: str | None = Field(default=None, max_length=500)
    items: list[PlanItem]


class PlanProblem(Exception):
    """The plan cannot be carried out. ``message`` is written for people."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class CheckedChapter:
    start: float
    end: float
    target: Path  # save folder / folders / name, no extension
    tags: dict | None
    replace: bool = False


@dataclass(frozen=True)
class Checked:
    """One item of a checked plan: the link to fetch and the file to make, without its extension."""

    url: str
    title: str
    target: Path  # save folder / folders / name, no extension
    save_root: Path
    tags: dict | None = None
    chapters: tuple[CheckedChapter, ...] = ()
    part: tuple[float, float | None] | None = None  # start and end in seconds; no end: to the end
    replace: bool = False
    size: float | None = None  # about how many bytes, before yt-dlp says


def name_problem(name: str) -> str | None:
    """Why a folder or file name cannot be used, or None if it is fine."""
    if not name or not name.strip():
        return "is empty"
    if name != name.strip():
        return "starts or ends with a space"
    if name.endswith("."):
        return "ends with a full stop, which Windows does not allow"
    if name in (".", ".."):
        return "is not a name"
    bad = sorted(set(_BAD_CHARACTERS.findall(name)))
    if bad:
        shown = " ".join(c if c.isprintable() else "a hidden character" for c in bad)
        return f"contains characters Windows does not allow in names: {shown}"
    if _RESERVED.match(name):
        return "is a name Windows keeps for itself"
    if len(name) > MAX_NAME_LENGTH:
        return f"is longer than {MAX_NAME_LENGTH} characters"
    return None


def _effective_extras(plan: DownloadPlan) -> Extras:
    """Switch off extras that cannot apply, the same way the screens do."""
    extras = plan.extras.model_copy()
    if plan.kind == "video" and plan.container == "webm":
        extras.cover = False  # WebM files cannot hold a cover picture
    if plan.kind == "audio":
        extras.subtitles = False
    if extras.subtitles and not extras.subtitle_languages:
        extras.subtitles = False
    if extras.sponsors and not extras.sponsor_segments:
        extras.sponsors = False
    if any(item.part for item in plan.items):
        # The site's chapters and sponsor segments are timed for the whole video.
        extras.chapters = False
        extras.sponsors = False
    return extras


def check(plan: DownloadPlan, save_root: Path | None = None) -> tuple[DownloadPlan, list[Checked]]:
    """Check a plan. Returns it with extras that cannot apply switched off, and its items.

    Raises PlanProblem with a plain explanation if anything is wrong.
    """
    root = (save_root or paths.default_save_folder()).resolve()
    if not plan.items:
        raise PlanProblem("Nothing is picked to download.")
    if len(plan.items) > MAX_ITEMS:
        raise PlanProblem(f"That is more than {MAX_ITEMS} videos at once. Pick fewer.")
    if plan.exact is not None and not _FORMAT_ID.match(plan.exact):
        raise PlanProblem("That exact format is not one the link offers. Look the link up again.")
    for language in plan.extras.subtitle_languages:
        if not _LANGUAGE.match(language):
            raise PlanProblem("One of the subtitle languages is not valid. Look the link up again.")
    for segment in plan.extras.sponsor_segments:
        if segment not in SPONSOR_SEGMENTS:
            raise PlanProblem("One of the sponsor segment types is not known.")

    checked: list[Checked] = []
    seen: dict[str, str] = {}

    def place(folders: list[str], name: str, what: str) -> Path:
        for part in [*folders, name]:
            why = name_problem(part)
            if why:
                raise PlanProblem(f'The name "{part}" {why}.')
        target = root.joinpath(*folders, name)
        # Belt and braces: nothing may land outside the save location.
        if not target.resolve().is_relative_to(root):
            raise PlanProblem(f'"{name}" would be saved outside the save location.')
        key = str(target).casefold()
        if key in seen:
            raise PlanProblem(f'"{what}" and "{seen[key]}" would get the same name. Give each a different name.')
        seen[key] = what
        return target

    for item in plan.items:
        try:
            url = ytdlp.clean_link(item.url)
        except ytdlp.LinkProblem as error:
            raise PlanProblem(f'The link for "{item.title}" does not look right.') from error
        if item.part and item.chapters:
            raise PlanProblem(f'"{item.title}" cannot be both split into chapters and saved only in part.')
        part = None
        if item.part:
            if item.part.end is not None and item.part.end <= item.part.start:
                raise PlanProblem(f'The part of "{item.title}" to save has to end after it starts.')
            part = (item.part.start, item.part.end)
        if not item.chapters:
            target = place(item.folders, item.name, item.title)
            checked.append(
                Checked(
                    url=url,
                    title=item.title,
                    target=target,
                    save_root=root,
                    tags=_tags(item.tags),
                    part=part,
                    replace=item.replace,
                    size=item.size,
                )
            )
            continue
        if len(item.chapters) > MAX_CHAPTERS:
            raise PlanProblem(f'"{item.title}" has more than {MAX_CHAPTERS} chapters to split.')
        chapters = []
        for chapter in item.chapters:
            if not (0 <= chapter.start < chapter.end):
                raise PlanProblem(f'A chapter of "{item.title}" has a start and end that do not fit. Look the link up again.')
            target = place(chapter.folders, chapter.name, chapter.tags.title if chapter.tags and chapter.tags.title else chapter.name)
            chapters.append(CheckedChapter(chapter.start, chapter.end, target, _tags(chapter.tags), chapter.replace))
        checked.append(
            Checked(
                url=url,
                title=item.title,
                target=root,  # split videos download to a work folder first; see jobs.py
                save_root=root,
                chapters=tuple(chapters),
                size=item.size,
            )
        )
    return plan.model_copy(update={"extras": _effective_extras(plan)}), checked


def clock(seconds: float) -> str:
    """"1:30", "1:02:03" or "0:05.5": a time in a video, as people write it."""
    whole = int(seconds)
    rest = round(seconds - whole, 1)
    hours, minutes, secs = whole // 3600, whole // 60 % 60, whole % 60
    text = f"{hours}:{minutes:02d}:{secs:02d}" if hours else f"{minutes}:{secs:02d}"
    return text + (f"{rest:.1f}"[1:] if rest else "")


def part_words(part: tuple[float, float | None]) -> str:
    """"Part: 1:30 to 4:05", or "Part: from 1:30 to the end"."""
    start, end = part
    return f"Part: {clock(start)} to {clock(end)}" if end is not None else f"Part: from {clock(start)} to the end"


def _one_line(value: str) -> str:
    return re.sub(r"[\x00-\x1f\x7f]", " ", value).strip()[:MAX_TAG_LENGTH]


def _tags(tags: Tags | None) -> dict | None:
    """Tags as written to the file: no control characters, nothing endless, and no
    empty values, except a genre, comment or description sent empty to take it out."""
    if tags is None:
        return None
    out: dict = {}
    for key in ("title", "artist", "album", "album_artist", "year"):
        value = _one_line(getattr(tags, key))
        if value:
            out[key] = value
    for key in ("genre", "comment"):
        if getattr(tags, key) is not None:
            out[key] = _one_line(getattr(tags, key))
    if tags.description is not None:
        description = tags.description.replace("\r\n", "\n").replace("\r", "\n")
        out["description"] = re.sub(r"[\x00-\x09\x0b-\x1f\x7f]", " ", description).strip()[:MAX_DESCRIPTION_LENGTH]
    if tags.track is not None and 0 < tags.track < 100000:
        out["track"] = tags.track
        if tags.tracks is not None and tags.track <= tags.tracks < 100000:
            out["tracks"] = tags.tracks
    disc = tags.disc.replace(" ", "")
    if re.fullmatch(r"[1-9]\d{0,3}(/[1-9]\d{0,3})?", disc):
        out["disc"] = disc
    return out or None


def describe(plan: DownloadPlan) -> str:
    """A short line for the Downloads list, such as "Video · 1080p · MP4"."""
    if plan.kind == "audio":
        return f"Audio · exact format {plan.exact}" if plan.exact else f"Audio · {plan.sound.upper()}"
    quality = f"exact format {plan.exact}" if plan.exact else (
        "Best quality" if plan.quality == "best" else f"{plan.quality}p"
    )
    return f"Video · {quality} · {plan.container.upper()}"

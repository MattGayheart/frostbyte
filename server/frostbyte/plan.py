"""Checks a download plan before it runs.

The browser works out every name (so the preview it shows is exactly what is
saved) and sends a plan: the choices from step 1, the extras, and for each
video its link, folder and file name. This module refuses anything unsafe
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


class PlanItem(BaseModel):
    url: str
    title: str
    # Folders inside the save location, outermost first. Empty means the save location itself.
    folders: list[str] = Field(default_factory=list)
    # The file name without its extension, which yt-dlp adds.
    name: str


class DownloadPlan(BaseModel):
    kind: Literal["video", "audio"]
    quality: Literal["best", "1080", "720", "480"] = "best"
    container: Literal["mp4", "mkv", "webm"] = "mp4"
    sound: Literal["mp3", "m4a", "opus", "flac"] = "mp3"
    exact: str | None = None
    extras: Extras = Field(default_factory=Extras)
    items: list[PlanItem]


class PlanProblem(Exception):
    """The plan cannot be carried out. ``message`` is written for people."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


@dataclass(frozen=True)
class Checked:
    """One item of a checked plan: the link to fetch and the file to make, without its extension."""

    url: str
    title: str
    target: Path  # save folder / folders / name, no extension
    save_root: Path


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
    for item in plan.items:
        try:
            url = ytdlp.clean_link(item.url)
        except ytdlp.LinkProblem as error:
            raise PlanProblem(f'The link for "{item.title}" does not look right.') from error
        for part in [*item.folders, item.name]:
            why = name_problem(part)
            if why:
                raise PlanProblem(f'The name "{part}" {why}.')
        target = root.joinpath(*item.folders, item.name)
        # Belt and braces: nothing may land outside the save location.
        if not target.resolve().is_relative_to(root):
            raise PlanProblem(f'"{item.name}" would be saved outside the save location.')
        key = str(target).casefold()
        if key in seen:
            raise PlanProblem(
                f'"{item.title}" and "{seen[key]}" would get the same name. Give each a different name.'
            )
        seen[key] = item.title
        checked.append(Checked(url=url, title=item.title, target=target, save_root=root))
    return plan.model_copy(update={"extras": _effective_extras(plan)}), checked


def describe(plan: DownloadPlan) -> str:
    """A short line for the Downloads list, such as "Video · 1080p · MP4"."""
    if plan.kind == "audio":
        return f"Audio · exact format {plan.exact}" if plan.exact else f"Audio · {plan.sound.upper()}"
    quality = f"exact format {plan.exact}" if plan.exact else (
        "Best quality" if plan.quality == "best" else f"{plan.quality}p"
    )
    return f"Video · {quality} · {plan.container.upper()}"

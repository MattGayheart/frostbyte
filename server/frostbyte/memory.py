"""What FrostByte remembers between visits: the last setup and the save locations.

All of it lives on the computer running FrostByte, so a phone and the PC see
the same thing. Each is a small JSON file in the data folder:

- ``setup.json``: the choices in use (steps 1 to 4 and the save location), so
  FrostByte reopens where it was left.
- ``places.json``: the save locations. The first start adds the Downloads folder.

A missing or hand-damaged file never stops FrostByte: anything that does not
make sense falls back to a sensible default.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
import uuid
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

from . import paths, store

Piece = Literal["artist", "title", "movie", "track", "song", "year", "date", "playlist", "plnum", "quality"]
SponsorSegment = Literal["sponsor", "selfpromo", "interaction", "intro", "outro", "preview", "music_offtopic", "filler"]

MAX_PLACES = 50
MAX_NAME = 60
MAX_PATH = 400
DEFAULT_PLACE = "downloads"

_lock = threading.Lock()


# ---------------------------------------------------------------------------
# A setup: the choices FrostByte reopens with
# ---------------------------------------------------------------------------


class SetupExtras(BaseModel):
    details: bool = True
    cover: bool = True
    subtitles: bool = True
    # None means "the usual": English when the link has it.
    subtitle_languages: list[str] | None = Field(default=None, max_length=50)
    chapters: bool = True
    sponsors: bool = False
    sponsor_segments: list[SponsorSegment] = Field(default_factory=lambda: ["sponsor", "selfpromo"], max_length=8)


class Replacement(BaseModel):
    find: str = Field(min_length=1, max_length=200)
    replace: str = Field(default="", max_length=200)


class Cleanups(BaseModel):
    numbers: bool = True
    brackets: bool = False
    capitals: bool = False
    replacements: list[Replacement] = Field(default_factory=list, max_length=50)


class Setup(BaseModel):
    """Steps 1 to 3, the name clean-ups and the save location. Never a link, ticks or typed names."""

    kind: Literal["video", "audio"] = "video"
    quality: Literal["best", "1080", "720", "480"] = "best"
    container: Literal["mp4", "mkv", "webm"] = "mp4"
    sound: Literal["mp3", "m4a", "opus", "flac"] = "mp3"
    extras: SetupExtras = Field(default_factory=SetupExtras)
    split: bool = False
    source: Literal["title", "channel"] = "title"
    folders: list[list[Piece]] = Field(default_factory=list, max_length=8)
    file: list[Piece] = Field(default_factory=lambda: ["title"], max_length=10)
    separator: Literal[" - ", "_", " "] = " - "
    cleanups: Cleanups = Field(default_factory=Cleanups)
    place: str = Field(default=DEFAULT_PLACE, max_length=40)


class Place(BaseModel):
    id: str
    name: str
    path: str


class MemoryProblem(Exception):
    """A change that cannot be made. ``message`` is written for people."""

    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


# ---------------------------------------------------------------------------
# The first start
# ---------------------------------------------------------------------------


def default_places() -> list[Place]:
    return [Place(id=DEFAULT_PLACE, name="Downloads", path=str(paths.default_save_folder()))]


# ---------------------------------------------------------------------------
# Reading and writing
# ---------------------------------------------------------------------------


def _file(name: str) -> Path:
    return paths.data_dir() / name


def _read(name: str) -> object:
    try:
        return json.loads(_file(name).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _write(name: str, data: object) -> None:
    store._write_json(_file(name), data)


def _load_places() -> list[Place]:
    saved = _read("places.json")
    places: list[Place] = []
    if isinstance(saved, list):
        for entry in saved:
            try:
                place = Place.model_validate(entry)
            except ValidationError:
                continue
            if place.name.strip() and Path(place.path).is_absolute() and all(p.id != place.id for p in places):
                places.append(place)
    return places or default_places()


def _fit(setup: Setup, places: list[Place]) -> Setup:
    """A setup whose save location is gone uses the first one in the list instead."""
    if any(p.id == setup.place for p in places):
        return setup
    return setup.model_copy(update={"place": places[0].id})


def _load_setup(places: list[Place]) -> Setup:
    saved = _read("setup.json")
    try:
        setup = Setup.model_validate(saved) if isinstance(saved, dict) else Setup()
    except ValidationError:
        setup = Setup()
    return _fit(setup, places)


def _places_out(places: list[Place]) -> list[dict]:
    return [p.model_dump() for p in places]


def remembered() -> dict:
    """Everything the screens need to reopen as they were left."""
    with _lock:
        places = _load_places()
        return {
            "setup": _load_setup(places).model_dump(),
            "places": _places_out(places),
        }


def save_setup(setup: Setup) -> dict:
    with _lock:
        places = _load_places()
        fitted = _fit(setup, places)
        _write("setup.json", fitted.model_dump())
        return fitted.model_dump()


def place_folder(place_id: str | None) -> Path:
    """The folder of a save location. None means the one in use."""
    with _lock:
        places = _load_places()
        if place_id is None:
            place_id = _load_setup(places).place
        for place in places:
            if place.id == place_id:
                return Path(place.path)
    raise MemoryProblem("That save location is no longer in the list. Pick another one in Save locations.")


def find_place(place_id: str | None) -> tuple[str, str, Path]:
    """A save location's id, name and folder. None means the one in use."""
    with _lock:
        places = _load_places()
        if place_id is None:
            place_id = _load_setup(places).place
        for place in places:
            if place.id == place_id:
                return place.id, place.name, Path(place.path)
    raise MemoryProblem("That save location is no longer in the list. Pick another one in Save locations.")


def folder_in_use() -> tuple[str, Path]:
    """The name and folder of the save location in use."""
    with _lock:
        places = _load_places()
        setup = _load_setup(places)
        place = next(p for p in places if p.id == setup.place)
        return place.name, Path(place.path)


# ---------------------------------------------------------------------------
# Save locations
# ---------------------------------------------------------------------------


def _clean_text(text: str, limit: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f]", " ", text)).strip()[:limit]


EXAMPLE_FOLDER = r"D:\Media\Movies" if sys.platform == "win32" else "/home/you/Movies"


def _same_folder(a: str, b: str) -> bool:
    return os.path.normcase(os.path.normpath(a)) == os.path.normcase(os.path.normpath(b))


def add_place(name: str, path: str) -> dict:
    """Add a save location. The folder does not have to exist yet: the first download makes it."""
    name = _clean_text(name, MAX_NAME + 1)
    path = path.strip().strip('"').strip()
    if not name or not path:
        raise MemoryProblem("Type both a name and a folder path.")
    if len(name) > MAX_NAME:
        raise MemoryProblem(f"Keep the name to {MAX_NAME} characters.")
    if len(path) > MAX_PATH or re.search(r"[\x00-\x1f\x7f]", path):
        raise MemoryProblem("That folder path cannot be used. Type it again without special characters.")
    if path.startswith("~"):
        path = os.path.expanduser(path)
    folder = Path(path)
    if not folder.is_absolute():
        raise MemoryProblem(f"That is not a full folder path. It should look like {EXAMPLE_FOLDER}")
    folder = Path(os.path.normpath(folder))
    try:
        if folder.exists() and not folder.is_dir():
            raise MemoryProblem("That is a file, not a folder. Type the folder it is in.")
    except OSError:
        pass  # an unreachable drive is checked again on the first download
    with _lock:
        places = _load_places()
        if any(p.name.casefold() == name.casefold() for p in places):
            raise MemoryProblem(f"You already have a place called {name}.", 409)
        same = next((p for p in places if _same_folder(p.path, str(folder))), None)
        if same:
            raise MemoryProblem(f"That folder is already in the list, called {same.name}.", 409)
        if len(places) >= MAX_PLACES:
            raise MemoryProblem(f"You have {MAX_PLACES} places, the most FrostByte keeps. Remove one first.", 409)
        place = Place(id=uuid.uuid4().hex[:8], name=name, path=str(folder))
        places.append(place)
        _write("places.json", _places_out(places))
        return {"places": _places_out(places), "added": place.id}


def remove_place(place_id: str) -> dict:
    """Remove a save location from the list. The folder and its files stay where they are.

    The setup switches to the first place left when it used this one.
    """
    with _lock:
        places = _load_places()
        if not any(p.id == place_id for p in places):
            raise MemoryProblem("That place is no longer in the list.", 404)
        if len(places) < 2:
            raise MemoryProblem("FrostByte needs at least one place to save to.", 409)
        places = [p for p in places if p.id != place_id]
        _write("places.json", _places_out(places))
        setup = _load_setup(places)
        _write("setup.json", setup.model_dump())
        return {"places": _places_out(places), "setup": setup.model_dump()}


# ---------------------------------------------------------------------------
# Forgetting, from "Clear what FrostByte keeps" in Settings
# ---------------------------------------------------------------------------


def has_setup() -> bool:
    return _file("setup.json").exists()


def place_count() -> int:
    """How many save locations were added beyond the starting one."""
    with _lock:
        return len([p for p in _load_places() if p.id != DEFAULT_PLACE]) if _file("places.json").exists() else 0


def forget_setup() -> None:
    """Back to the starting setup: steps 1 to 4, the names and the clean-ups."""
    with _lock:
        _file("setup.json").unlink(missing_ok=True)


def forget_places() -> None:
    """Back to the Downloads folder only. The folders and their files stay where they are."""
    with _lock:
        _file("places.json").unlink(missing_ok=True)

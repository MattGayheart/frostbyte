"""What FrostByte remembers between visits: the last setup, presets and save locations.

All of it lives on the computer running FrostByte, so a phone and the PC see
the same thing. Each is a small JSON file in the data folder:

- ``setup.json``: the choices in use (steps 1 to 3, the name clean-ups and the
  save location), so FrostByte reopens where it was left.
- ``presets.json``: saved setups with a name and a short description. The
  first start fills in a few starters.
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

MAX_PRESETS = 200
MAX_PLACES = 50
MAX_NAME = 60
MAX_DESCRIPTION = 200
MAX_PATH = 400
DEFAULT_PLACE = "downloads"

_lock = threading.Lock()


# ---------------------------------------------------------------------------
# A setup: everything a preset holds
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


class Preset(BaseModel):
    id: str
    name: str = Field(max_length=MAX_NAME)
    description: str = Field(default="", max_length=MAX_DESCRIPTION)
    setup: Setup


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
# Starters
# ---------------------------------------------------------------------------


def _setup(**changes) -> Setup:
    return Setup.model_validate({**Setup().model_dump(), **changes})


def starter_presets() -> list[Preset]:
    """The presets a first start fills in. Quick video is the same as a fresh setup."""
    return [
        Preset(
            id="music",
            name="Music albums",
            description="One file per song, in Artist and Album folders",
            setup=_setup(kind="audio", split=True, folders=[["artist"], ["title"]], file=["track", "song"]),
        ),
        Preset(
            id="movies",
            name="Movies",
            description="A folder and file named Title (Year)",
            setup=_setup(folders=[["movie"]], file=["movie"], cleanups={"numbers": True, "brackets": True}),
        ),
        Preset(id="video", name="Quick video", description="One MP4, named by its title", setup=Setup()),
        Preset(
            id="podcasts",
            name="Podcasts",
            description="Audio only, a folder per channel, dated",
            setup=_setup(kind="audio", sound="m4a", source="channel", folders=[["artist"]], file=["date", "title"]),
        ),
        Preset(
            id="lectures",
            name="Lectures by chapter",
            description="Each chapter becomes its own video",
            setup=_setup(quality="720", split=True, folders=[["artist"], ["title"]], file=["track", "song"]),
        ),
        Preset(id="small", name="Small phone copies", description="480p to save space", setup=_setup(quality="480")),
    ]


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


def _load_presets() -> list[Preset]:
    saved = _read("presets.json")
    if not isinstance(saved, list):
        return starter_presets()
    presets: list[Preset] = []
    for entry in saved:
        try:
            preset = Preset.model_validate(entry)
        except ValidationError:
            continue
        if all(p.id != preset.id for p in presets):
            presets.append(preset)
    # FrostByte always keeps at least one preset.
    return presets or starter_presets()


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


def _presets_out(presets: list[Preset]) -> list[dict]:
    return [p.model_dump() for p in presets]


def _places_out(places: list[Place]) -> list[dict]:
    return [p.model_dump() for p in places]


def remembered() -> dict:
    """Everything the screens need to reopen as they were left."""
    with _lock:
        places = _load_places()
        return {
            "setup": _load_setup(places).model_dump(),
            "presets": _presets_out(_load_presets()),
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


def folder_in_use() -> tuple[str, Path]:
    """The name and folder of the save location in use."""
    with _lock:
        places = _load_places()
        setup = _load_setup(places)
        place = next(p for p in places if p.id == setup.place)
        return place.name, Path(place.path)


# ---------------------------------------------------------------------------
# Presets
# ---------------------------------------------------------------------------


def _clean_text(text: str, limit: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f]", " ", text)).strip()[:limit]


def save_preset(name: str, description: str, setup: Setup) -> dict:
    """Save the setup as a preset. A preset with the same name (any capitals) is replaced."""
    name = _clean_text(name, MAX_NAME)
    description = _clean_text(description, MAX_DESCRIPTION)
    if not name:
        raise MemoryProblem("Give the preset a name.")
    with _lock:
        presets = _load_presets()
        same = next((p for p in presets if p.name.casefold() == name.casefold()), None)
        if same:
            same.setup = setup
            same.description = description or same.description
            saved = same
        else:
            if len(presets) >= MAX_PRESETS:
                raise MemoryProblem(f"You have {MAX_PRESETS} presets, the most FrostByte keeps. Delete one first.", 409)
            saved = Preset(id=uuid.uuid4().hex[:10], name=name, description=description, setup=setup)
            presets.append(saved)
        _write("presets.json", _presets_out(presets))
        return {"presets": _presets_out(presets), "saved": saved.id}


def change_preset(preset_id: str, name: str | None, description: str | None) -> dict:
    """Rename or describe a preset."""
    with _lock:
        presets = _load_presets()
        preset = next((p for p in presets if p.id == preset_id), None)
        if preset is None:
            raise MemoryProblem("That preset is no longer there.", 404)
        if name is not None:
            name = _clean_text(name, MAX_NAME)
            if not name:
                raise MemoryProblem("Give the preset a name.")
            if any(p.id != preset_id and p.name.casefold() == name.casefold() for p in presets):
                raise MemoryProblem(f"You already have a preset called {name}. Choose another name.", 409)
            preset.name = name
        if description is not None:
            preset.description = _clean_text(description, MAX_DESCRIPTION)
        _write("presets.json", _presets_out(presets))
        return {"presets": _presets_out(presets)}


def delete_preset(preset_id: str) -> dict:
    with _lock:
        presets = _load_presets()
        if not any(p.id == preset_id for p in presets):
            raise MemoryProblem("That preset is no longer there.", 404)
        if len(presets) < 2:
            raise MemoryProblem("FrostByte keeps at least one preset.", 409)
        presets = [p for p in presets if p.id != preset_id]
        _write("presets.json", _presets_out(presets))
        return {"presets": _presets_out(presets)}


# ---------------------------------------------------------------------------
# Save locations
# ---------------------------------------------------------------------------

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

    The setup and any preset that used it switch to the first place left.
    """
    with _lock:
        places = _load_places()
        if not any(p.id == place_id for p in places):
            raise MemoryProblem("That place is no longer in the list.", 404)
        if len(places) < 2:
            raise MemoryProblem("FrostByte needs at least one place to save to.", 409)
        places = [p for p in places if p.id != place_id]
        _write("places.json", _places_out(places))
        presets = _load_presets()
        if any(p.setup.place == place_id for p in presets):
            for preset in presets:
                preset.setup = _fit(preset.setup, places)
            _write("presets.json", _presets_out(presets))
        setup = _load_setup(places)
        _write("setup.json", setup.model_dump())
        return {"places": _places_out(places), "presets": _presets_out(presets), "setup": setup.model_dump()}

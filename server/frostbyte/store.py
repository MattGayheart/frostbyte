"""FrostByte's saved settings, kept as a small JSON file in its data folder.

It holds the settings, such as the port and the theme, and the Downloads
list. Presets, save locations and the last setup are in memory.py.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path

from . import paths

DEFAULT_PORT = 8787
# Ports below 1024 need administrator rights on some systems, so they are not offered.
MIN_PORT = 1024
MAX_PORT = 65535

THEMES = ("color", "mono")

_DEFAULTS: dict = {"port": DEFAULT_PORT, "theme": "color"}


def settings_path() -> Path:
    return paths.data_dir() / "settings.json"


def valid_port(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and MIN_PORT <= value <= MAX_PORT


def load_settings() -> dict:
    """The saved settings, with defaults filled in.

    A missing, unreadable or hand-damaged file never stops FrostByte from
    starting: anything that does not make sense falls back to its default.
    """
    settings = dict(_DEFAULTS)
    try:
        saved = json.loads(settings_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return settings
    if isinstance(saved, dict) and valid_port(saved.get("port")):
        settings["port"] = saved["port"]
    if isinstance(saved, dict) and saved.get("theme") in THEMES:
        settings["theme"] = saved["theme"]
    return settings


def save_settings(changes: dict) -> dict:
    """Merge changes into the saved settings and write them. Returns the result."""
    settings = load_settings()
    settings.update(changes)
    _write_json(settings_path(), settings)
    return settings


def _write_json(target: Path, data: object) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    # Write to a temporary file and swap it in, so a crash never leaves half a file.
    handle, temporary = tempfile.mkstemp(dir=target.parent, prefix=f".{target.stem}-", suffix=".json")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            json.dump(data, file, indent=2, ensure_ascii=False)
            file.write("\n")
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


# --------------------------------------------------------------------------
# The Downloads list
# --------------------------------------------------------------------------


def downloads_path() -> Path:
    return paths.data_dir() / "downloads.json"


def load_downloads() -> list[dict]:
    """The saved Downloads list. Anything unreadable is treated as an empty list."""
    try:
        saved = json.loads(downloads_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(saved, list):
        return []
    return [entry for entry in saved if isinstance(entry, dict)]


def save_downloads(entries: list[dict]) -> None:
    _write_json(downloads_path(), entries)

"""FrostByte's saved settings, kept as a small JSON file in its data folder.

Presets, save locations and the Downloads list join this module in stage 5.
For now it holds the settings that the server itself needs, such as its port.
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

_DEFAULTS: dict = {"port": DEFAULT_PORT}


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
    return settings


def save_settings(changes: dict) -> dict:
    """Merge changes into the saved settings and write them. Returns the result."""
    settings = load_settings()
    settings.update(changes)
    target = settings_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    # Write to a temporary file and swap it in, so a crash never leaves half a file.
    handle, temporary = tempfile.mkstemp(dir=target.parent, prefix=".settings-", suffix=".json")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as file:
            json.dump(settings, file, indent=2)
            file.write("\n")
        os.replace(temporary, target)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise
    return settings

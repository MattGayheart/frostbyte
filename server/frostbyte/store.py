"""FrostByte's saved settings, kept as a small JSON file in its data folder.

It holds the settings, such as the port, the theme and the sign-in browser,
and the Downloads list. The save locations and the last setup are in memory.py.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from . import browsers, paths

DEFAULT_PORT = 8787
# Ports below 1024 need administrator rights on some systems, so they are not offered.
MIN_PORT = 1024
MAX_PORT = 65535

THEMES = ("color", "mono")

# signin_browser:   the browser whose sign-ins yt-dlp uses (see browsers.py), or None.
# check_updates:    look for a newer FrostByte every 6 hours (see releases.py).
# auto_update_tools: fetch newer helper tools by themselves, while nothing is downloading (see tools.py).
# downloads_at_once: how many downloads run at the same time, as many as the person likes, or 0 for all of them.
# notifications:    say when downloads finish, and when watched channels have something new (see notify.py).
# update_dismissed: the newer FrostByte the person said "Not now" to, so it is not shown again.
# speed_limit:      the most all downloads together may use, in MB/s (millions of bytes), or 0 for no limit.
# pause_between:    wait pause_seconds between downloads, so a site such as YouTube is less likely to take
#                   FrostByte for a bot. Off at first: downloads go as fast as yt-dlp alone.
# pause_seconds:    how long, in seconds; RECOMMENDED_PAUSE until the person types another.
# one_step_finish:  add a download's details, subtitles and cover in one copy of the file (see finish.py).
# webhook:          where notifications are also posted, as Discord messages (see notify.py), or None.
_DEFAULTS: dict = {
    "port": DEFAULT_PORT,
    "theme": "color",
    "signin_browser": None,
    "check_updates": True,
    "auto_update_tools": True,
    "notifications": True,
    "downloads_at_once": 0,
    "one_step_finish": True,
    "speed_limit": 0,
    "pause_between": False,
    "pause_seconds": 3,
    "webhook": None,
    "update_dismissed": None,
    "allow_network": False,
    "pin_hash": None,
    "pin_salt": None,
}
_HEX = re.compile(r"^[0-9a-f]{32,128}$")


def settings_path() -> Path:
    return paths.data_dir() / "settings.json"


def valid_port(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and MIN_PORT <= value <= MAX_PORT


def valid_at_once(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


MAX_SPEED_LIMIT = 100_000  # MB/s: far beyond any connection, only to keep out nonsense


def valid_speed_limit(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= MAX_SPEED_LIMIT


RECOMMENDED_PAUSE = 3  # seconds: enough that a long list does not look like a flood of requests
MAX_PAUSE = 3600  # seconds: an hour, only to keep out nonsense


def valid_pause(value: object) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= MAX_PAUSE


MAX_WEBHOOK = 1000  # characters: a Discord webhook URL is about 120


def valid_webhook(value: object) -> bool:
    """A whole web address, such as https://discord.com/api/webhooks/..., or a relay on the home network."""
    if not isinstance(value, str) or len(value) > MAX_WEBHOOK or any(c.isspace() for c in value):
        return False
    try:
        parts = urlsplit(value)
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(parts.hostname)


def load_settings() -> dict:
    """The saved settings, with defaults filled in. A server lets every device on the network in."""
    settings = _load_settings()
    if paths.server_mode():
        settings["allow_network"] = True
    return settings


def _load_settings() -> dict:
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
    if isinstance(saved, dict) and saved.get("signin_browser") in browsers.KEYS:
        settings["signin_browser"] = saved["signin_browser"]
    if isinstance(saved, dict) and valid_at_once(saved.get("downloads_at_once")):
        settings["downloads_at_once"] = saved["downloads_at_once"]
    if isinstance(saved, dict) and isinstance(saved.get("notifications"), bool):
        settings["notifications"] = saved["notifications"]
    if isinstance(saved, dict) and valid_speed_limit(saved.get("speed_limit")):
        settings["speed_limit"] = saved["speed_limit"]
    if isinstance(saved, dict) and isinstance(saved.get("pause_between"), bool):
        settings["pause_between"] = saved["pause_between"]
    if isinstance(saved, dict) and valid_pause(saved.get("pause_seconds")):
        settings["pause_seconds"] = saved["pause_seconds"]
    if isinstance(saved, dict) and valid_webhook(saved.get("webhook")):
        settings["webhook"] = saved["webhook"]
    if isinstance(saved, dict) and isinstance(saved.get("one_step_finish"), bool):
        settings["one_step_finish"] = saved["one_step_finish"]
    if isinstance(saved, dict) and isinstance(saved.get("auto_update_tools"), bool):
        settings["auto_update_tools"] = saved["auto_update_tools"]
    if isinstance(saved, dict) and isinstance(saved.get("check_updates"), bool):
        settings["check_updates"] = saved["check_updates"]
    if isinstance(saved, dict) and isinstance(saved.get("update_dismissed"), str) and len(saved["update_dismissed"]) <= 32:
        settings["update_dismissed"] = saved["update_dismissed"]
    if isinstance(saved, dict) and isinstance(saved.get("allow_network"), bool):
        settings["allow_network"] = saved["allow_network"]
    # A PIN needs both halves, as written by network.pin_settings. Anything else means no PIN.
    if isinstance(saved, dict) and all(isinstance(saved.get(k), str) and _HEX.match(saved[k]) for k in ("pin_hash", "pin_salt")):
        settings["pin_hash"] = saved["pin_hash"]
        settings["pin_salt"] = saved["pin_salt"]
    if isinstance(saved, dict) and isinstance(saved.get("secret"), str) and _HEX.match(saved["secret"]):
        settings["secret"] = saved["secret"]
    return settings


def secret() -> str:
    """A random key, made once, that signs the cookie a phone gets for the right PIN."""
    settings = load_settings()
    if "secret" not in settings:
        settings = save_settings({"secret": secrets.token_hex(32)})
    return settings["secret"]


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


def forget_phones() -> dict:
    """Phones kept out, no PIN, and every phone signed out: a new key makes old passes useless."""
    return save_settings({"allow_network": False, "pin_hash": None, "pin_salt": None, "secret": secrets.token_hex(32)})


def log_path() -> Path:
    return paths.data_dir() / "frostbyte.log"


def log_size() -> int:
    total = 0
    for log in (log_path(), log_path().with_suffix(".old.log")):
        try:
            total += log.stat().st_size
        except OSError:
            pass
    return total


def forget_log() -> None:
    """Empty the log. The packaged app keeps writing to it, so it is emptied, not deleted."""
    log_path().with_suffix(".old.log").unlink(missing_ok=True)
    if log_path().exists():
        with open(log_path(), "w", encoding="utf-8"):
            pass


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

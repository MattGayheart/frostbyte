"""Where FrostByte keeps its own files, and where it finds the built web screens.

Nothing here assumes a developer machine. When FrostByte is packaged with
PyInstaller, the web screens are read from inside the package instead of from
the repository.
"""

from __future__ import annotations

import os
import socket
import sys
from pathlib import Path

APP_NAME = "FrostByte"

# Set this to keep FrostByte's data somewhere else. The tests use it so they
# never touch the real data folder.
DATA_DIR_ENV = "FROSTBYTE_DATA_DIR"
# Set this to serve the web screens from a different folder.
WEB_DIR_ENV = "FROSTBYTE_WEB_DIR"
# Set to 1 when FrostByte runs as a server with no screen of its own, such as in
# its Docker image on a home server or NAS. See server_mode().
SERVER_ENV = "FROSTBYTE_SERVER"
# The name Settings shows for where files are saved, such as "the NAS".
NAME_ENV = "FROSTBYTE_NAME"
# Where files go until save locations are added, such as /downloads in Docker.
DOWNLOADS_ENV = "FROSTBYTE_DOWNLOADS"
# More names FrostByte answers to, split by commas, such as nas.local; "*" for any.
HOSTS_ENV = "FROSTBYTE_HOSTS"


def server_mode() -> bool:
    """True when FrostByte runs as a server, with nobody at the computer it runs on.

    Every device on the network can then open it (keep others out with the PIN),
    and every device that got in may change its settings. Opening files and
    folders on the computer itself, the icon next to the clock, notifications and
    starting with the computer are left out, since nobody would see them.
    """
    return os.environ.get(SERVER_ENV, "").strip().lower() in ("1", "true", "yes", "on")


def extra_hosts() -> list[str]:
    return [h.strip().lower() for h in os.environ.get(HOSTS_ENV, "").split(",") if h.strip()]


def data_dir() -> Path:
    """The folder for settings, the last setup and the helper tools.

    Windows: %APPDATA%\\FrostByte
    macOS:   ~/Library/Application Support/FrostByte
    Linux:   $XDG_DATA_HOME/frostbyte, or ~/.local/share/frostbyte
    """
    override = os.environ.get(DATA_DIR_ENV)
    if override:
        return Path(override).expanduser()
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA")
        base = Path(appdata) if appdata else Path.home() / "AppData" / "Roaming"
        return base / APP_NAME
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / APP_NAME
    xdg = os.environ.get("XDG_DATA_HOME")
    base = Path(xdg) if xdg else Path.home() / ".local" / "share"
    return base / APP_NAME.lower()


def tools_dir() -> Path:
    """FrostByte's own copies of yt-dlp, ffmpeg and deno live here."""
    return data_dir() / "tools"


def web_dir() -> Path:
    """The folder holding the built web screens (index.html and its assets)."""
    override = os.environ.get(WEB_DIR_ENV)
    if override:
        return Path(override).expanduser()
    if getattr(sys, "frozen", False):
        # Packaged app: PyInstaller unpacks bundled files here.
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent)) / "web"
    # Running from the repository: <repo>/server/frostbyte/paths.py -> <repo>/web/dist
    return Path(__file__).resolve().parents[2] / "web" / "dist"


def computer_name() -> str:
    """The name of this computer, shown in Settings as where the save locations are."""
    named = os.environ.get(NAME_ENV, "").strip()
    if named:
        return named
    try:
        name = socket.gethostname().split(".")[0]
    except OSError:
        name = ""
    return name or "this computer"


def default_save_folder() -> Path:
    """Where files go until the user adds their own save locations."""
    override = os.environ.get(DOWNLOADS_ENV)
    if override:
        return Path(override).expanduser()
    return Path.home() / "Downloads"

"""Signing in to sites through a browser on this computer.

Some sites, YouTube most of all, now and then ask whether FrostByte is a
robot, and some videos are only shown to signed-in accounts. yt-dlp can read
the sign-in a browser on this computer already has (--cookies-from-browser),
so FrostByte asks the site as that person. Which browser, if any, is a setting.

The cookies are read by yt-dlp each time it asks a site. FrostByte never
keeps or sends them anywhere else.
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Browser:
    key: str  # the name yt-dlp knows it by
    name: str  # the name people know it by


# In the order the setting offers them. Firefox first: it keeps its sign-ins
# where yt-dlp can always read them. Chrome, Edge and the other browsers built
# on Chromium lock theirs while they are open, and on Windows they also encrypt
# them in a way yt-dlp often cannot undo.
BROWSERS: tuple[Browser, ...] = (
    Browser("firefox", "Firefox"),
    Browser("chrome", "Chrome"),
    Browser("edge", "Edge"),
    Browser("brave", "Brave"),
    Browser("opera", "Opera"),
    Browser("vivaldi", "Vivaldi"),
    Browser("chromium", "Chromium"),
    Browser("safari", "Safari"),
)
KEYS = frozenset(browser.key for browser in BROWSERS)
# The ones that keep their sign-ins where yt-dlp reads them without trouble.
EASY = frozenset({"firefox", "safari"})


def name(key: str | None) -> str | None:
    return next((browser.name for browser in BROWSERS if browser.key == key), None)


def _profile_folders() -> dict[str, list[Path]]:
    """Where each browser keeps its profiles, the same places yt-dlp looks."""
    home = Path.home()
    if sys.platform == "win32":
        local = Path(os.environ.get("LOCALAPPDATA") or home / "AppData" / "Local")
        roaming = Path(os.environ.get("APPDATA") or home / "AppData" / "Roaming")
        return {
            "firefox": [roaming / "Mozilla" / "Firefox" / "Profiles"],
            "chrome": [local / "Google" / "Chrome" / "User Data"],
            "edge": [local / "Microsoft" / "Edge" / "User Data"],
            "brave": [local / "BraveSoftware" / "Brave-Browser" / "User Data"],
            "opera": [roaming / "Opera Software" / "Opera Stable"],
            "vivaldi": [local / "Vivaldi" / "User Data"],
            "chromium": [local / "Chromium" / "User Data"],
        }
    if sys.platform == "darwin":
        support = home / "Library" / "Application Support"
        return {
            "firefox": [support / "Firefox" / "Profiles"],
            "chrome": [support / "Google" / "Chrome"],
            "edge": [support / "Microsoft Edge"],
            "brave": [support / "BraveSoftware" / "Brave-Browser"],
            "opera": [support / "com.operasoftware.Opera"],
            "vivaldi": [support / "Vivaldi"],
            "chromium": [support / "Chromium"],
            "safari": [
                home / "Library" / "Cookies",
                home / "Library" / "Containers" / "com.apple.Safari" / "Data" / "Library" / "Cookies",
            ],
        }
    config = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    return {
        "firefox": [
            home / ".mozilla" / "firefox",
            home / "snap" / "firefox" / "common" / ".mozilla" / "firefox",
            home / ".var" / "app" / "org.mozilla.firefox" / ".mozilla" / "firefox",
        ],
        "chrome": [config / "google-chrome"],
        "edge": [config / "microsoft-edge"],
        "brave": [config / "BraveSoftware" / "Brave-Browser"],
        "opera": [config / "opera"],
        "vivaldi": [config / "vivaldi"],
        "chromium": [config / "chromium", home / "snap" / "chromium" / "common" / "chromium"],
    }


def _exists(folder: Path) -> bool:
    try:
        return folder.is_dir()
    except OSError:
        return False


def found() -> set[str]:
    """The browsers that have been used on this computer, by their profile folders."""
    return {key for key, folders in _profile_folders().items() if any(_exists(folder) for folder in folders)}


def report(chosen: str | None) -> list[dict]:
    """The browsers the setting offers: the ones on this computer, and the chosen one."""
    here = found()
    return [
        {"key": browser.key, "name": browser.name, "found": browser.key in here, "easy": browser.key in EASY}
        for browser in BROWSERS
        if browser.key in here or browser.key == chosen
    ]

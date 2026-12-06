"""How much room is left on the drive FrostByte saves to.

Two places use it:

* Ready to go: the check before downloading says how much room the save
  location's drive has, and the page warns when the files look too big for it.
* The download queue: before each download it looks again, and below LOW it
  pauses instead of starting a download that would fill the drive. It looks
  again every minute and carries on by itself once there is room.
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

from . import errors

LOW = 500 * 1024 * 1024  # below this much free, downloads wait for room
CHECK_EVERY = 60.0  # how often a queue that is waiting for room looks again


def _existing(folder: Path) -> Path | None:
    """The folder itself, or the nearest folder above it that is there (the first download makes it)."""
    for candidate in (folder, *folder.parents):
        try:
            if candidate.is_dir():
                return candidate
        except OSError:
            continue
    return None


def free_bytes(folder: Path) -> int | None:
    """How many bytes are free on the folder's drive, or None when that cannot be read."""
    there = _existing(Path(folder))
    if there is None:
        return None
    try:
        return shutil.disk_usage(there).free
    except OSError:
        return None


def drive_name(folder: Path) -> str:
    """ "C:" on Windows; elsewhere the drive's mount point, such as "/Volumes/Backup"."""
    folder = Path(folder)
    if sys.platform == "win32":
        return folder.drive or "the drive"
    there = _existing(folder)
    if there is None:
        return "the drive"
    for candidate in (there, *there.parents):
        if os.path.ismount(candidate):
            return "the main drive" if str(candidate) == "/" else str(candidate)
    return "the drive"


def make_room_words() -> str:
    """How to make room, in this computer's words."""
    if sys.platform == "win32":
        return "Empty the Recycle Bin, or move or delete files you no longer need"
    if sys.platform == "darwin":
        return "Empty the Trash, or move or delete files you no longer need"
    return "Empty the trash, or move or delete files you no longer need"


def waiting_for_room(folder: Path) -> errors.Problem:
    """Why the queue is paused: the drive is all but full."""
    drive = drive_name(folder)
    return errors.Problem(
        what=f"Waiting for room on {drive}",
        todo=(
            f"{drive} is almost full, so FrostByte paused before this download. {make_room_words()}, "
            "and it carries on by itself. Or press Cancel and save it to a place on another drive."
        ),
        retry=True,
        wait="space",
    )


def report(folder: Path) -> dict:
    """For Ready to go: the drive's name, how much is free, and how to make room."""
    free = free_bytes(folder)
    return {
        "drive": drive_name(folder),
        "free": free,
        "low": free is not None and free < LOW,
        "make_room": make_room_words(),
        "low_bytes": LOW,
    }

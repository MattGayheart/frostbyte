"""The computer's folders: show a saved file in the file manager, open it in
the app the computer uses for it, and list folders for the folder browser
under Save locations.

Both are for the computer FrostByte runs on only. The app refuses them to
phones, so nobody else on the Wi-Fi can look through the computer's folders.
"""

from __future__ import annotations

import os
import stat
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

# A folder with more subfolders than this lists the first ones, in name order.
MAX_FOLDERS = 500


class FolderProblem(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


# --- Show in folder ---------------------------------------------------------


def show(file: Path) -> None:
    """Open the file manager at a saved file, with the file selected.

    When the file has gone, the folder it was in is opened, if that is still there.
    """
    if file.is_file():
        _open(file, select=True)
    elif file.parent.is_dir():
        _open(file.parent, select=False)
    else:
        raise FolderProblem("That file is not there any more. It may have been moved or deleted.", 404)


def open_file(file: Path) -> None:
    """Open a saved file in the app the computer uses for its kind, such as the video player."""
    if not file.is_file():
        raise FolderProblem("That file is not there any more. It may have been moved or deleted.", 404)
    if sys.platform == "win32":
        os.startfile(file)  # type: ignore[attr-defined]  # noqa: S606
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(file)])  # noqa: S603, S607
    else:
        subprocess.Popen(["xdg-open", str(file)])  # noqa: S603, S607


def _open(target: Path, select: bool) -> None:
    if sys.platform == "win32":
        # A Windows path cannot hold a quote mark, so quoting it here is safe.
        command = f'explorer /select,"{target}"' if select else f'explorer "{target}"'
        subprocess.Popen(command, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))  # noqa: S603
    elif sys.platform == "darwin":
        subprocess.Popen(["open", "-R", str(target)] if select else ["open", str(target)])  # noqa: S603, S607
    else:
        subprocess.Popen(["xdg-open", str(target.parent if select else target)])  # noqa: S603, S607


# --- The folder browser -----------------------------------------------------


@dataclass(frozen=True)
class Shortcut:
    name: str
    path: str


def shortcuts() -> list[Shortcut]:
    """Where browsing can start: the usual folders, then the drives."""
    home = Path.home()
    usual = [("Home", home)] + [(name, home / name) for name in ("Desktop", "Documents", "Downloads", "Music", "Videos", "Movies")]
    found = [Shortcut(name, str(path)) for name, path in usual if _is_folder(path)]
    return found + [Shortcut(drive.rstrip("\\/") or drive, drive) for drive in _drives()]


def _drives() -> list[str]:
    if sys.platform == "win32":
        try:
            return [d for d in os.listdrives() if _is_folder(Path(d))]
        except OSError:
            return []
    return ["/"]


def _is_folder(path: Path) -> bool:
    try:
        return path.is_dir()
    except OSError:
        return False


def _hidden(entry: os.DirEntry) -> bool:
    if entry.name.startswith((".", "$")):
        return True
    if sys.platform == "win32":
        try:
            attributes = entry.stat(follow_symlinks=False).st_file_attributes
        except OSError:
            return True
        return bool(attributes & (stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM))
    return False


def listing(path: str | None) -> dict:
    """A folder's subfolders, for the folder browser. Files are left out.

    With no path, it starts in the home folder.
    """
    folder = Path(os.path.normpath(os.path.expanduser(path.strip().strip('"')))) if path and path.strip() else Path.home()
    if not folder.is_absolute():
        raise FolderProblem("That is not a full folder path.")
    try:
        with os.scandir(folder) as entries:
            names = sorted(
                (e.name for e in entries if not _hidden(e) and e.is_dir(follow_symlinks=True)),
                key=str.casefold,
            )
    except FileNotFoundError as missing:
        raise FolderProblem("That folder is not there.", 404) from missing
    except NotADirectoryError as not_folder:
        raise FolderProblem("That is a file, not a folder.") from not_folder
    except PermissionError as refused:
        raise FolderProblem("FrostByte is not allowed to open that folder.", 403) from refused
    except OSError as failed:
        raise FolderProblem("FrostByte could not open that folder.") from failed
    parent = folder.parent
    return {
        "path": str(folder),
        "name": folder.name or str(folder),
        "parent": str(parent) if parent != folder else None,
        "folders": [{"name": name, "path": str(folder / name)} for name in names[:MAX_FOLDERS]],
        "more": max(0, len(names) - MAX_FOLDERS),
        "shortcuts": [{"name": s.name, "path": s.path} for s in shortcuts()],
    }

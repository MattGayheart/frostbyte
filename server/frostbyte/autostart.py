"""Starting FrostByte with the computer, from Settings or the icon next to the clock.

Whether it is on lives where the computer keeps its own list of what starts,
not in FrostByte's settings, so turning it off there (Task Manager's Startup
apps on Windows, Login Items on a Mac) shows here as off too:

* Windows: a "FrostByte" value in the current user's Run key, unless Task
  Manager has disabled it (StartupApproved).
* macOS: a LaunchAgent in ~/Library/LaunchAgents.
* Linux: a .desktop file in ~/.config/autostart.

Only the packaged app can start with the computer: a copy run from the source
code has no one program to start. It starts with --no-browser, so logging in
only puts the icon next to the clock.
"""

from __future__ import annotations

import ntpath
import os
import plistlib
import posixpath
import shlex
import sys
from dataclasses import dataclass
from pathlib import Path

NAME = "FrostByte"
RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
APPROVED_KEY = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
LAUNCH_AGENT = "com.frostbyte.app"
ARGS = ["--no-browser"]


@dataclass(frozen=True)
class State:
    available: bool  # this copy of FrostByte can start with the computer
    on: bool  # it starts with the computer now
    elsewhere: str | None = None  # on, but for a FrostByte in another folder

    def as_dict(self) -> dict:
        return {"available": self.available, "on": self.on, "elsewhere": self.elsewhere, "system": system()}


def _home() -> Path:
    return Path.home()


def system() -> str:
    """ "windows", "mac" or "linux", for the words the Settings panel uses."""
    if sys.platform == "win32":
        return "windows"
    if sys.platform == "darwin":
        return "mac"
    return "linux"


def program() -> Path | None:
    """The packaged app's own program, or None when FrostByte runs from the source code."""
    if not getattr(sys, "frozen", False):
        return None
    return Path(sys.executable)


def _command(exe: Path) -> str:
    """The Windows Run value: the program in quotes, then its arguments."""
    return " ".join([f'"{exe}"', *ARGS])


def _program_in(command: str) -> str | None:
    """The program a Run value starts."""
    command = command.strip()
    if command.startswith('"'):
        end = command.find('"', 1)
        return command[1:end] if end > 0 else None
    return command.split(" ", 1)[0] or None


def _same(a: str | Path, b: str | Path) -> bool:
    """The same program? Windows paths ignore case; Mac and Linux ones do not."""
    rules = ntpath if sys.platform == "win32" else posixpath
    return rules.normcase(rules.normpath(str(a))) == rules.normcase(rules.normpath(str(b)))


# --- Windows ------------------------------------------------------------------


class Registry:
    """The few reads and writes of the current user's registry FrostByte needs. Tests use a fake."""

    def get(self, key: str, name: str):
        import winreg

        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as handle:
                return winreg.QueryValueEx(handle, name)[0]
        except OSError:
            return None

    def set(self, key: str, name: str, value: str) -> None:
        import winreg

        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key) as handle:
            winreg.SetValueEx(handle, name, 0, winreg.REG_SZ, value)

    def delete(self, key: str, name: str) -> None:
        import winreg

        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key, 0, winreg.KEY_SET_VALUE) as handle:
                winreg.DeleteValue(handle, name)
        except FileNotFoundError:
            pass


def _disabled_in_task_manager(registry: Registry) -> bool:
    """Task Manager marks a turned-off start-up program with an odd first byte."""
    approved = registry.get(APPROVED_KEY, NAME)
    return isinstance(approved, (bytes, bytearray)) and len(approved) > 0 and approved[0] % 2 == 1


def _windows_state(exe: Path | None, registry: Registry) -> State:
    command = registry.get(RUN_KEY, NAME)
    if not isinstance(command, str) or _disabled_in_task_manager(registry):
        return State(available=exe is not None, on=False)
    there = _program_in(command)
    elsewhere = there if there and (exe is None or not _same(there, exe)) else None
    return State(available=exe is not None, on=True, elsewhere=elsewhere)


def _windows_set(exe: Path, on: bool, registry: Registry) -> None:
    if on:
        registry.set(RUN_KEY, NAME, _command(exe))
        registry.delete(APPROVED_KEY, NAME)  # so a "Disabled" from Task Manager does not stay
    else:
        registry.delete(RUN_KEY, NAME)
        registry.delete(APPROVED_KEY, NAME)


# --- macOS ------------------------------------------------------------------


def _agent_path(home: Path) -> Path:
    return home / "Library" / "LaunchAgents" / f"{LAUNCH_AGENT}.plist"


def _mac_state(exe: Path | None, home: Path) -> State:
    path = _agent_path(home)
    try:
        agent = plistlib.loads(path.read_bytes())
        there = agent["ProgramArguments"][0]
    except (OSError, ValueError, KeyError, IndexError, TypeError, plistlib.InvalidFileException):
        return State(available=exe is not None, on=False)
    elsewhere = there if exe is None or not _same(there, exe) else None
    return State(available=exe is not None, on=True, elsewhere=elsewhere)


def _mac_set(exe: Path, on: bool, home: Path) -> None:
    path = _agent_path(home)
    if not on:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    agent = {"Label": LAUNCH_AGENT, "ProgramArguments": [str(exe), *ARGS], "RunAtLoad": True}
    path.write_bytes(plistlib.dumps(agent))


# --- Linux ------------------------------------------------------------------


def _desktop_path(home: Path) -> Path:
    config = os.environ.get("XDG_CONFIG_HOME")
    return (Path(config) if config else home / ".config") / "autostart" / "frostbyte.desktop"


def _linux_state(exe: Path | None, home: Path) -> State:
    path = _desktop_path(home)
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return State(available=exe is not None, on=False)
    if any(line.strip().lower() in ("hidden=true", "x-gnome-autostart-enabled=false") for line in lines):
        return State(available=exe is not None, on=False)
    command = next((line[5:] for line in lines if line.startswith("Exec=")), "")
    try:
        there = shlex.split(command)[0]
    except (ValueError, IndexError):
        return State(available=exe is not None, on=False)
    elsewhere = there if exe is None or not _same(there, exe) else None
    return State(available=exe is not None, on=True, elsewhere=elsewhere)


def _linux_set(exe: Path, on: bool, home: Path) -> None:
    path = _desktop_path(home)
    if not on:
        path.unlink(missing_ok=True)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    command = " ".join(shlex.quote(part) for part in [str(exe), *ARGS])
    path.write_text(
        "[Desktop Entry]\n"
        "Type=Application\n"
        f"Name={NAME}\n"
        "Comment=A friendly web UI for yt-dlp\n"
        f"Exec={command}\n"
        "X-GNOME-Autostart-enabled=true\n",
        encoding="utf-8",
    )


# --- Both ways ----------------------------------------------------------------


def state(exe: Path | None = None, registry: Registry | None = None, home: Path | None = None) -> State:
    """Whether FrostByte starts with the computer, and whether this copy can."""
    exe = program() if exe is None else exe
    if sys.platform == "win32":
        return _windows_state(exe, registry or Registry())
    if sys.platform == "darwin":
        return _mac_state(exe, home or _home())
    return _linux_state(exe, home or _home())


class NotAvailable(Exception):
    """This copy of FrostByte runs from the source code, so there is no app to start."""


def turn(on: bool, exe: Path | None = None, registry: Registry | None = None, home: Path | None = None) -> State:
    """Start this copy of FrostByte with the computer, or stop doing so."""
    exe = program() if exe is None else exe
    if exe is None:
        raise NotAvailable()
    if sys.platform == "win32":
        _windows_set(exe, on, registry or Registry())
    elif sys.platform == "darwin":
        _mac_set(exe, on, home or _home())
    else:
        _linux_set(exe, on, home or _home())
    return state(exe, registry, home)

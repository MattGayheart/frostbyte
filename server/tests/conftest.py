"""Shared test setup.

Every test gets an empty data folder and an empty PATH, with no custom tool
paths set, so nothing here ever touches the real FrostByte data folder, runs a
real yt-dlp or ffmpeg, or goes online.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from frostbyte import autostart, paths, tools


class FakeRegistry(autostart.Registry):
    """The current user's registry, as a dict: tests never change what really starts with Windows."""

    values: dict[tuple[str, str], object] = {}

    def get(self, key: str, name: str):
        return FakeRegistry.values.get((key, name))

    def set(self, key: str, name: str, value: str) -> None:
        FakeRegistry.values[(key, name)] = value

    def delete(self, key: str, name: str) -> None:
        FakeRegistry.values.pop((key, name), None)


@pytest.fixture(autouse=True)
def isolated(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data = tmp_path / "data"
    empty_path = tmp_path / "empty-path"
    empty_path.mkdir()
    monkeypatch.setenv(paths.DATA_DIR_ENV, str(data))
    monkeypatch.setenv("PATH", str(empty_path))
    monkeypatch.chdir(empty_path)
    for tool in tools.TOOLS.values():
        monkeypatch.delenv(tool.env, raising=False)
    tools._version_cache.clear()
    # What starts with the computer: a fake registry and a home folder of the test's own.
    FakeRegistry.values = {}
    monkeypatch.setattr(autostart, "Registry", FakeRegistry)
    monkeypatch.setattr(autostart, "_home", lambda: tmp_path / "home")
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    return data


@pytest.fixture
def path_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A folder that is on PATH, for pretending a tool is installed system-wide."""
    folder = tmp_path / "on-path"
    folder.mkdir()
    monkeypatch.setenv("PATH", str(folder))
    return folder


def make_program(path: Path) -> Path:
    """Create a stand-in for a program. It is never really run (see fake_run)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"not a real program")
    path.chmod(0o755)
    return path


class FakeRun:
    """Stands in for subprocess.run inside the tools module."""

    def __init__(self) -> None:
        self.outputs: dict[str, str] = {}
        self.calls: list[list[str]] = []

    def set(self, path: Path, output: str) -> None:
        self.outputs[str(path)] = output

    def __call__(self, command, **kwargs):
        self.calls.append(list(command))
        if command[0] not in self.outputs:
            raise OSError("this program cannot be run")
        return subprocess.CompletedProcess(command, 0, stdout=self.outputs[command[0]], stderr="")


@pytest.fixture
def fake_run(monkeypatch: pytest.MonkeyPatch) -> FakeRun:
    fake = FakeRun()
    monkeypatch.setattr(tools.subprocess, "run", fake)
    return fake


YTDLP_OUTPUT = "2026.11.23\n"
FFMPEG_OUTPUT = (
    "ffmpeg version N-122041-g5a1e6afeb0-20261204 Copyright (c) 2000-2026 the FFmpeg developers\n"
    "built with gcc 15.2.0 (crosstool-NG 1.28.0)\n"
)
DENO_OUTPUT = "deno 2.5.6 (stable, release, x86_64-pc-windows-msvc)\nv8 14.0.365.5-rusty\ntypescript 5.9.2\n"


@pytest.fixture
def installed(fake_run: FakeRun) -> dict[str, Path]:
    """All three tools sitting in FrostByte's own tools folder, and "working"."""
    ytdlp = make_program(tools.app_path(tools.YTDLP))
    ffmpeg = make_program(tools.app_path(tools.FFMPEG))
    deno = make_program(tools.app_path(tools.DENO))
    fake_run.set(ytdlp, YTDLP_OUTPUT)
    fake_run.set(ffmpeg, FFMPEG_OUTPUT)
    fake_run.set(deno, DENO_OUTPUT)
    return {tools.YTDLP: ytdlp, tools.FFMPEG: ffmpeg, tools.DENO: deno}

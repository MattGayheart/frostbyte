"""Tests for starting FrostByte with the computer: Windows, macOS and Linux, and Settings."""

from __future__ import annotations

import plistlib
from pathlib import Path, PurePosixPath

import pytest
from conftest import FakeRegistry
from fastapi.testclient import TestClient

from frostbyte import autostart
from frostbyte.app import create_app

EXE = Path(r"C:\Program Files\FrostByte\FrostByte.exe")


@pytest.fixture
def on_windows(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(autostart.sys, "platform", "win32")


def test_windows_starts_this_copy_through_the_run_key(on_windows):
    assert autostart.state(EXE) == autostart.State(available=True, on=False)
    assert autostart.turn(True, EXE).on
    assert FakeRegistry.values[(autostart.RUN_KEY, "FrostByte")] == f'"{EXE}" --no-browser'
    assert autostart.state(EXE) == autostart.State(available=True, on=True)
    assert not autostart.turn(False, EXE).on
    assert (autostart.RUN_KEY, "FrostByte") not in FakeRegistry.values


def test_turned_off_in_task_manager_counts_as_off_until_turned_on_again(on_windows):
    autostart.turn(True, EXE)
    FakeRegistry.values[(autostart.APPROVED_KEY, "FrostByte")] = bytes([3]) + bytes(11)
    assert not autostart.state(EXE).on
    FakeRegistry.values[(autostart.APPROVED_KEY, "FrostByte")] = bytes([2]) + bytes(11)
    assert autostart.state(EXE).on  # turned back on in Task Manager
    FakeRegistry.values[(autostart.APPROVED_KEY, "FrostByte")] = bytes([3]) + bytes(11)
    assert autostart.turn(True, EXE).on
    assert (autostart.APPROVED_KEY, "FrostByte") not in FakeRegistry.values


def test_a_copy_in_another_folder_is_named(on_windows):
    FakeRegistry.values[(autostart.RUN_KEY, "FrostByte")] = r'"D:\Old\FrostByte.exe" --no-browser'
    found = autostart.state(EXE)
    assert found.on and found.elsewhere == r"D:\Old\FrostByte.exe"
    assert autostart.state(Path(r"d:\old\frostbyte.exe")).elsewhere is None  # Windows ignores case
    assert autostart.turn(True, EXE).elsewhere is None  # turning it on again starts this one


def test_run_from_the_source_code_it_cannot_start_with_the_computer(on_windows):
    assert autostart.program() is None
    assert not autostart.state().available
    with pytest.raises(autostart.NotAvailable):
        autostart.turn(True)


def test_mac_uses_a_launch_agent(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.setattr(autostart.sys, "platform", "darwin")
    exe = PurePosixPath("/Applications/FrostByte.app/Contents/MacOS/FrostByte")
    assert autostart.turn(True, exe).on
    agent = plistlib.loads((tmp_path / "home/Library/LaunchAgents/com.frostbyte.app.plist").read_bytes())
    assert agent == {"Label": "com.frostbyte.app", "ProgramArguments": [str(exe), "--no-browser"], "RunAtLoad": True}
    assert not autostart.turn(False, exe).on
    assert not (tmp_path / "home/Library/LaunchAgents/com.frostbyte.app.plist").exists()


def test_linux_uses_an_autostart_file(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.setattr(autostart.sys, "platform", "linux")
    exe = PurePosixPath("/home/me/Apps/Frost Byte/frostbyte")
    assert autostart.turn(True, exe).on
    desktop = tmp_path / "home/.config/autostart/frostbyte.desktop"
    assert "Exec='/home/me/Apps/Frost Byte/frostbyte' --no-browser\n" in desktop.read_text(encoding="utf-8")
    # Turned off in the desktop's own settings.
    desktop.write_text(desktop.read_text(encoding="utf-8").replace("enabled=true", "enabled=false"), encoding="utf-8")
    assert not autostart.state(exe).on
    assert not autostart.turn(False, exe).on
    assert not desktop.exists()


def client() -> TestClient:
    return TestClient(create_app(web_dir=Path("no-web")), base_url="http://localhost")


def test_settings_say_whether_it_starts_with_the_computer(on_windows):
    body = client().get("/api/settings").json()
    assert body["start_with_computer"] == {"available": False, "on": False, "elsewhere": None, "system": "windows"}


def test_settings_turn_it_on_in_the_packaged_app(on_windows, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(autostart, "program", lambda: EXE)
    answer = client().put("/api/settings", json={"start_with_computer": True}).json()
    assert answer["start_with_computer"]["on"] is True
    assert FakeRegistry.values[(autostart.RUN_KEY, "FrostByte")] == f'"{EXE}" --no-browser'
    assert client().put("/api/settings", json={"start_with_computer": False}).json()["start_with_computer"]["on"] is False


def test_settings_refuse_it_when_run_from_the_source_code(on_windows):
    response = client().put("/api/settings", json={"start_with_computer": True})
    assert response.status_code == 409
    assert "Only the FrostByte app" in response.json()["detail"]

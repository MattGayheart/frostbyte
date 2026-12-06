"""Tests for room on the drive: the report for Ready to go, and the queue waiting for room."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from frostbyte import jobs, memory, plan as plans, space, tools
from frostbyte.app import create_app

from conftest import make_program
from test_downloads import FakeDownload, make_plan


def test_the_report_says_how_much_room_there_is(tmp_path: Path):
    found = space.report(tmp_path / "not made yet" / "deeper")
    assert isinstance(found["free"], int) and found["free"] > 0
    assert found["low"] == (found["free"] < space.LOW)
    assert found["drive"]
    assert "move or delete files you no longer need" in found["make_room"]
    assert found["low_bytes"] == space.LOW


def test_nothing_is_known_about_a_folder_that_cannot_be_reached(monkeypatch, tmp_path: Path):
    monkeypatch.setattr(space, "_existing", lambda folder: None)
    assert space.free_bytes(tmp_path) is None
    assert space.report(tmp_path)["low"] is False


class Clock:
    def __init__(self) -> None:
        self.now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


def queued(tmp_path: Path) -> tuple[jobs.Queue, Clock, list[str]]:
    make_program(tools.app_path(tools.YTDLP))
    FakeDownload.commands = []
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4")}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    clock = Clock()
    queue._clock = clock
    told: list[str] = []
    queue.on_no_room = told.append
    plan, items = plans.check(make_plan(), tmp_path)
    queue.add(plan, items)
    return queue, clock, told


def wait_for(condition) -> None:
    deadline = time.monotonic() + 2
    while not condition() and time.monotonic() < deadline:
        time.sleep(0.01)


def test_the_queue_waits_for_room_and_says_so_once(tmp_path: Path):
    queue, clock, told = queued(tmp_path)
    queue.free_space = lambda folder: space.LOW - 1
    job, wait = queue._next()
    assert job is None and wait == space.CHECK_EVERY
    shown = queue.snapshot()[0]
    assert shown["state"] == "waiting"
    assert shown["problem"]["wait"] == "space"
    assert shown["problem"]["what"].startswith("Waiting for room on")
    assert shown["retry_at"] == clock.now + space.CHECK_EVERY

    clock.now += space.CHECK_EVERY
    assert queue._next()[0] is None  # still no room: it looks again, without saying so again
    wait_for(lambda: len(told) == 1)
    time.sleep(0.05)
    assert len(told) == 1

    queue.free_space = lambda folder: space.LOW * 10
    clock.now += space.CHECK_EVERY
    job, _ = queue._next()
    assert job is not None and job.title == "Sintel"


def test_room_that_cannot_be_read_does_not_hold_anything_up(tmp_path: Path):
    queue, _, told = queued(tmp_path)
    queue.free_space = lambda folder: None
    assert queue._next()[0] is not None
    assert told == []


def test_a_drive_that_fills_up_during_a_download_waits_for_room(tmp_path: Path):
    queue, clock, _ = queued(tmp_path)
    FakeDownload.outcome = {"errors": ["ERROR: [Errno 28] No space left on device"]}
    queue.run_one(queue._jobs[0])
    shown = queue.snapshot()[0]
    assert shown["state"] == "waiting"
    assert shown["problem"]["what"] == "The drive is full"
    assert shown["retry_at"] == clock.now + space.CHECK_EVERY


def test_the_check_before_downloading_says_how_much_room_there_is(tmp_path: Path):
    folder = tmp_path / "videos"
    place = memory.add_place("Videos", str(folder))["added"]
    client = TestClient(create_app(queue=jobs.Queue(autostart=False)), base_url="http://localhost")
    answer = client.post("/api/downloads/check", json=make_plan(place=place).model_dump()).json()
    assert answer["files"] == []
    assert answer["room"]["free"] > 0
    assert answer["room"]["drive"] == space.drive_name(folder)

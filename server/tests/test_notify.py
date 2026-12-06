"""Tests for notifications: what they say, when they are sent, and where they show."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import jobs, notify, plan as plans, store, tools
from frostbyte.app import create_app

from conftest import make_program
from test_downloads import FakeDownload, make_plan


def client_for(app) -> TestClient:
    return TestClient(app, base_url="http://localhost")


@pytest.mark.parametrize(
    ("results", "title", "message"),
    [
        ([("Sintel", "done")], "Download finished", "Sintel is saved."),
        ([("A", "done"), ("B", "done")], "2 downloads finished", "A and B are saved."),
        ([("A", "done"), ("B", "done"), ("C", "done"), ("D", "done")], "4 downloads finished", "A, B and 2 more are saved."),
        ([("A", "failed")], "A download failed", "A: The disk is full. Open FrostByte to try again."),
        ([("A", "failed"), ("B", "failed")], "2 downloads failed", "A and B. Open FrostByte to see why."),
        ([("A", "done"), ("B", "failed")], "1 saved, 1 failed", "Saved: A. Failed: B. Open FrostByte to try again."),
    ],
)
def test_one_notification_sums_up_what_finished(results, title, message):
    summary = [{"title": t, "state": s, "problem": "The disk is full" if s == "failed" else None} for t, s in results]
    assert notify.downloads_summary(summary) == (title, message)


def test_long_titles_are_cut():
    title, message = notify.downloads_summary([{"title": "x" * 200, "state": "done", "problem": None}])
    assert message == "x" * (notify.NAME_LENGTH - 1) + "… is saved."


def test_notifications_go_through_the_icon_and_are_kept_for_the_page():
    posted: list[tuple[str, str]] = []
    notifier = notify.Notifier(enabled=lambda: True)
    assert not notifier.system
    assert notifier.send("First", "one")
    notifier.attach(lambda message, title: posted.append((message, title)))
    assert notifier.system
    notifier.send("Second", "two")
    assert posted == [("two", "Second")]
    assert [e["title"] for e in notifier.since(0)] == ["First", "Second"]
    assert [e["title"] for e in notifier.since(1)] == ["Second"]
    assert notifier.latest == 2


def test_nothing_is_sent_with_notifications_turned_off():
    posted: list = []
    notifier = notify.Notifier(enabled=lambda: False)
    notifier.attach(lambda message, title: posted.append(title))
    assert not notifier.send("Title", "message")
    assert posted == [] and notifier.since(0) == []


def test_a_broken_icon_never_stops_a_notification_being_kept():
    def broken(message, title):
        raise RuntimeError("no tray")

    notifier = notify.Notifier(enabled=lambda: True)
    notifier.attach(broken)
    assert notifier.send("Title", "message")
    assert notifier.latest == 1


@pytest.fixture
def downloads(tmp_path: Path):
    make_program(tools.app_path(tools.YTDLP))
    FakeDownload.commands = []
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4")}
    return FakeDownload


def test_the_queue_says_once_when_everything_has_finished(tmp_path: Path, downloads):
    settled: list[list[dict]] = []
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.on_settled = settled.append
    plan, items = plans.check(make_plan(items=[
        {"url": "https://example.com/1", "title": "One", "name": "One"},
        {"url": "https://example.com/2", "title": "Two", "name": "Two"},
    ]), tmp_path)
    queue.add(plan, items)
    queue.run_one(queue._jobs[0])
    assert settled == []  # "Two" is still waiting
    FakeDownload.outcome = {"errors": ["ERROR: [Errno 13] Permission denied"]}
    queue.run_one(queue._jobs[1])
    assert settled == [[
        {"title": "One", "state": "done", "problem": None},
        {"title": "Two", "state": "failed", "problem": "FrostByte could not write to the save folder"},
    ]]


def test_a_paused_download_is_not_finished(tmp_path: Path, downloads):
    settled: list = []
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.on_settled = settled.append
    plan, items = plans.check(make_plan(), tmp_path)
    queue.add(plan, items)
    FakeDownload.outcome = {"errors": ["ERROR: HTTP Error 429: Too Many Requests"]}
    queue.run_one(queue._jobs[0])
    assert queue.snapshot()[0]["state"] == "waiting"  # it will try again by itself
    assert settled == []


def test_the_app_posts_finished_downloads_and_the_page_can_ask(tmp_path: Path, downloads):
    posted: list[tuple[str, str]] = []
    notifier = notify.Notifier()
    app = create_app(web_dir=tmp_path / "no-web", queue=jobs.Queue(runner=FakeDownload, autostart=False), notifier=notifier)
    client = client_for(app)
    assert client.get("/api/notifications").json() == {"system": False, "latest": 0, "events": []}

    plan, items = plans.check(make_plan(), tmp_path)
    app.state.queue.add(plan, items)
    app.state.queue.run_one(app.state.queue._jobs[0])
    body = client.get("/api/notifications?after=0").json()
    assert [(e["title"], e["message"]) for e in body["events"]] == [("Download finished", "Sintel is saved.")]
    assert client.get(f"/api/notifications?after={body['latest']}").json()["events"] == []

    notifier.attach(lambda message, title: posted.append(title))
    assert client.get("/api/notifications").json()["system"] is True


def test_notifications_can_be_turned_off_on_the_computer(tmp_path: Path):
    client = client_for(create_app(web_dir=tmp_path / "no-web"))
    assert client.get("/api/settings").json()["notifications"] is True
    assert client.put("/api/settings", json={"notifications": False}).json()["notifications"] is False
    assert store.load_settings()["notifications"] is False

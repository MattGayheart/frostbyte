"""Tests for notifications: what they say, when they are sent, and where they show."""

from __future__ import annotations

import json
from pathlib import Path

import httpx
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


# --- Webhooks (Discord) ----------------------------------------------------------

HOOK = "https://discord.com/api/webhooks/123/secret-part-x9Qz"


def test_a_discord_message_is_one_card_from_frostbyte_that_pings_nobody():
    message = notify.discord_message(
        "New from @everyone", "1 new video", link="https://example.com/v", image="https://example.com/t.jpg"
    )
    assert message["username"] == "FrostByte"
    assert message["allowed_mentions"] == {"parse": []}
    (card,) = message["embeds"]
    assert card["title"] == "New from @everyone"
    assert card["description"] == "1 new video"
    assert card["url"] == "https://example.com/v"
    assert card["thumbnail"] == {"url": "https://example.com/t.jpg"}
    assert card["color"] == notify.COLORS["info"]


def test_a_problem_is_red_and_odd_links_and_long_text_are_left_out_or_cut():
    message = notify.discord_message("x" * 300, "y" * 5000, link="file:///etc/passwd", image="", tone="problem")
    (card,) = message["embeds"]
    assert card["color"] == notify.COLORS["problem"]
    assert "url" not in card and "thumbnail" not in card
    assert len(card["title"]) == 256 and card["title"].endswith("…")
    assert len(card["description"]) == 4000


def test_a_failed_download_makes_the_summary_red():
    assert notify.downloads_tone([{"title": "A", "state": "done"}]) == "info"
    assert notify.downloads_tone([{"title": "A", "state": "done"}, {"title": "B", "state": "failed"}]) == "problem"


def test_notifications_are_also_posted_to_the_webhook():
    posted: list[tuple[str, dict]] = []
    hook: list[str | None] = [None]
    notifier = notify.Notifier(enabled=lambda: True, webhook=lambda: hook[0], deliver=lambda url, m: posted.append((url, m)))
    notifier.send("First", "one")
    assert posted == []
    hook[0] = HOOK
    notifier.send("Second", "two", tone="problem")
    ((url, message),) = posted
    assert url == HOOK
    assert message["embeds"][0]["title"] == "Second"
    assert message["embeds"][0]["color"] == notify.COLORS["problem"]


def test_nothing_is_posted_with_notifications_off_and_a_broken_webhook_stops_nothing():
    posted: list = []
    off = notify.Notifier(enabled=lambda: False, webhook=lambda: HOOK, deliver=lambda url, m: posted.append(m))
    assert not off.send("Title", "message")
    assert posted == []

    def broken(url: str, message: dict) -> None:
        raise RuntimeError("no network")

    on = notify.Notifier(enabled=lambda: True, webhook=lambda: HOOK, deliver=broken)
    assert on.send("Title", "message")


def hook_client(*answers: int, retry_after: float = 0) -> tuple[httpx.Client, list[dict]]:
    """A web client whose webhook answers with these statuses in turn."""
    asked: list[dict] = []
    left = list(answers)

    def answer(request: httpx.Request) -> httpx.Response:
        asked.append(json.loads(request.content))
        status = left.pop(0)
        if status == 429:
            return httpx.Response(429, json={"retry_after": retry_after})
        return httpx.Response(status)

    return httpx.Client(transport=httpx.MockTransport(answer)), asked


def test_posting_to_a_webhook_says_what_went_wrong():
    client, asked = hook_client(204)
    assert notify.post_webhook(HOOK, {"content": "hi"}, client) is None
    assert asked == [{"content": "hi"}]
    client, _ = hook_client(404)
    assert notify.post_webhook(HOOK, {}, client) == (
        "discord.com says there is no such webhook. It may have been deleted: copy its URL again."
    )
    client, _ = hook_client(400)
    assert notify.post_webhook(HOOK, {}, client) == "discord.com turned the message away (error 400)."


def test_told_too_many_it_waits_once_and_tries_again():
    client, asked = hook_client(429, 204)
    assert notify.post_webhook(HOOK, {}, client) is None
    assert len(asked) == 2
    client, asked = hook_client(429, 429)
    assert notify.post_webhook(HOOK, {}, client) == "discord.com says too many messages were sent. Try again in a minute."
    client, asked = hook_client(429, retry_after=60)
    assert "too many" in (notify.post_webhook(HOOK, {}, client) or "")
    assert len(asked) == 1  # too long to wait for


def test_a_webhook_that_cannot_be_reached_says_so():
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    client = httpx.Client(transport=httpx.MockTransport(refuse))
    assert notify.post_webhook("http://10.0.0.20:4000/frostbyte", {}, client) == (
        "FrostByte could not reach 10.0.0.20. Check the address, and that 10.0.0.20 is up."
    )


def test_the_webhook_is_saved_shown_only_in_part_and_removed(tmp_path: Path):
    client = client_for(create_app(web_dir=tmp_path / "no-web"))
    assert client.put("/api/settings", json={"webhook": f"  {HOOK} "}).json()["webhook"] == "discord.com …x9Qz"
    assert store.load_settings()["webhook"] == HOOK
    assert HOOK not in client.get("/api/settings").text
    assert client.put("/api/settings", json={"theme": "mono"}).json()["webhook"] == "discord.com …x9Qz"
    assert client.put("/api/settings", json={"webhook": None}).json()["webhook"] is None
    assert store.load_settings()["webhook"] is None


@pytest.mark.parametrize("bad", ["discord.com/api/webhooks/1/a", "ftp://example.com/x", "https://", "https://a b.com/x"])
def test_a_webhook_must_be_a_whole_web_address(tmp_path: Path, bad: str):
    client = client_for(create_app(web_dir=tmp_path / "no-web"))
    answer = client.put("/api/settings", json={"webhook": bad})
    assert answer.status_code == 422
    assert answer.json()["detail"] == "Paste the whole webhook URL, starting with https://."


def test_send_a_test_posts_to_the_typed_or_saved_webhook(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    posted: list[tuple[str, dict]] = []
    problem: list[str | None] = [None]

    def fake_post(url: str, message: dict, client=None) -> str | None:
        posted.append((url, message))
        return problem[0]

    monkeypatch.setattr(notify, "post_webhook", fake_post)
    client = client_for(create_app(web_dir=tmp_path / "no-web"))
    assert client.post("/api/notifications/test", json={}).status_code == 422

    assert client.post("/api/notifications/test", json={"webhook": HOOK}).json() == {"sent": True}
    assert posted[-1][0] == HOOK
    assert posted[-1][1]["embeds"][0]["title"] == "FrostByte is connected"
    assert store.load_settings()["webhook"] is None  # trying one does not save it

    store.save_settings({"webhook": "http://10.0.0.20:4000/frostbyte", "notifications": False})
    problem[0] = "FrostByte could not reach 10.0.0.20."
    answer = client.post("/api/notifications/test", json={})
    assert answer.status_code == 502
    assert answer.json()["detail"] == "FrostByte could not reach 10.0.0.20."
    assert posted[-1][0] == "http://10.0.0.20:4000/frostbyte"

"""Tests for "Clear what FrostByte keeps": each kind is forgotten on its own, and saved files are never touched."""

from __future__ import annotations

from pathlib import Path

import pytest

from frostbyte import jobs, library, memory, network, plan as plans, store
from frostbyte.app import create_app

from test_downloads import VIDEO, FakeDownload, fake_downloads, make_plan  # noqa: F401
from test_network import HOME_IP, FakeListeners, allow, computer, phone


@pytest.fixture(autouse=True)
def home_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(network, "_primary_ip", lambda: HOME_IP)
    monkeypatch.setattr(network, "_all_ips", lambda: [HOME_IP])


@pytest.fixture
def queue(fake_downloads) -> jobs.Queue:
    return jobs.Queue(runner=FakeDownload, autostart=False)


@pytest.fixture
def app(tmp_path: Path, queue: jobs.Queue):
    return create_app(web_dir=tmp_path / "no-web", queue=queue, listeners=FakeListeners())


NOTHING = {"local": True, "downloads": 0, "saved": 0, "settings": False, "places": 0, "phones": False, "log": 0, "server": False}


def test_a_fresh_start_keeps_nothing(app):
    assert computer(app).get("/api/data").json() == NOTHING


def fill(app, queue: jobs.Queue, tmp_path: Path) -> Path:
    """One of everything, as after a while of use. Returns the saved file."""
    client = computer(app)
    queue.add(*plans.check(make_plan(), tmp_path))
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4"), "write": b"video"}
    queue.run_one(queue._jobs[0])
    queue.add(*plans.check(make_plan(items=[{"url": VIDEO + "2", "title": "Next", "name": "Next"}]), tmp_path))
    setup = client.get("/api/remembered").json()["setup"]
    assert client.put("/api/setup", json={**setup, "kind": "audio"}).status_code == 200
    music = tmp_path / "Music"
    music.mkdir()
    assert client.post("/api/places", json={"name": "Music", "path": str(music)}).status_code == 200
    client.put("/api/settings", json={"theme": "mono"})
    allow(app, pin="2468")
    store.log_path().write_bytes(b"FrostByte started\n")
    return tmp_path / "Sintel.mp4"


def test_each_kind_is_counted_and_cleared_on_its_own(app, queue, tmp_path: Path):
    saved_file = fill(app, queue, tmp_path)
    client = computer(app)
    report = client.get("/api/data").json()
    assert report == {"local": True, "downloads": 1, "saved": 1, "settings": True, "places": 1, "phones": True, "log": 18, "server": False}

    assert client.post("/api/data/clear", json={"items": ["downloads"]}).json()["downloads"] == 0
    assert [job["title"] for job in queue.snapshot()] == ["Next"]  # waiting ones stay

    assert client.post("/api/data/clear", json={"items": ["saved"]}).json()["saved"] == 0
    assert saved_file.read_bytes() == b"video"  # the file itself stays

    after = client.post("/api/data/clear", json={"items": ["settings", "places"]}).json()
    assert (after["settings"], after["places"]) == (False, 0)
    remembered = client.get("/api/remembered").json()
    assert remembered["setup"]["kind"] == "video" and remembered["theme"] == "color"
    assert [p["name"] for p in remembered["places"]] == ["Downloads"]
    assert (tmp_path / "Music").is_dir()  # the folder stays

    after = client.post("/api/data/clear", json={"items": ["phones", "log"]}).json()
    assert after == NOTHING
    settings = store.load_settings()
    assert settings["allow_network"] is False and not network.pin_is_set(settings)
    assert app.state.listeners.calls[-1] is False  # stopped listening for phones at once


def test_clearing_phones_signs_every_phone_out(app):
    allow(app, pin="2468")
    client = phone(app)
    client.post("/api/unlock", json={"pin": "2468"})
    old_secret = store.secret()
    computer(app).post("/api/data/clear", json={"items": ["phones"]})
    assert store.secret() != old_secret  # an old pass no longer matches
    allow(app)  # let phones in again, with no PIN
    assert phone(app).get("/api/data").status_code == 200


def test_a_phone_may_clear_its_history_but_not_phone_access(app, queue, tmp_path: Path):
    fill(app, queue, tmp_path)
    store.save_settings(network.pin_settings(None))  # no PIN, so the phone gets in
    client = phone(app)
    refused = client.post("/api/data/clear", json={"items": ["downloads", "phones"]})
    assert refused.status_code == 403
    assert queue.history_count() == 1  # nothing was cleared
    assert client.post("/api/data/clear", json={"items": ["downloads", "saved"]}).status_code == 200
    assert library.count() == 0


def test_unknown_kinds_are_refused(app):
    assert computer(app).post("/api/data/clear", json={"items": ["tools"]}).status_code == 422


def test_forgetting_saved_files_without_a_record_is_fine():
    library.forget()
    assert library.count() == 0
    assert memory.place_count() == 0

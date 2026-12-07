"""Tests for FrostByte running as a server, such as in its Docker image on a home server or NAS."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import network, paths, store
from frostbyte.app import create_app

PHONE = ("192.168.1.50", 50123)
LAPTOP = ("192.168.1.60", 50124)
NAS = "192.168.1.10:8787"


@pytest.fixture(autouse=True)
def as_server(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(paths.SERVER_ENV, "1")
    monkeypatch.setattr(network, "_primary_ip", lambda: "172.17.0.2")
    monkeypatch.setattr(network, "_all_ips", lambda: ["172.17.0.2"])


@pytest.fixture
def app(tmp_path: Path):
    return create_app(web_dir=tmp_path / "no-web", port=8787)


def device(app, who=PHONE, host: str = NAS) -> TestClient:
    return TestClient(app, client=who, base_url=f"http://{host}")


@pytest.mark.parametrize(("value", "on"), [("1", True), ("true", True), ("yes", True), ("0", False), ("", False)])
def test_server_mode_is_turned_on_by_the_environment(monkeypatch: pytest.MonkeyPatch, value: str, on: bool):
    monkeypatch.setenv(paths.SERVER_ENV, value)
    assert paths.server_mode() is on


def test_every_device_on_the_network_gets_in_and_may_change_settings(app):
    assert store.load_settings()["allow_network"] is True
    health = device(app).get("/api/health").json()
    assert (health["here"], health["server"]) == (False, True)
    assert device(app).put("/api/settings", json={"downloads_at_once": 2, "speed_limit": 5}).status_code == 200
    assert store.load_settings()["downloads_at_once"] == 2
    assert device(app).get("/api/folders").status_code == 200  # to pick a save location on the server
    report = device(app).get("/api/network").json()
    assert (report["server"], report["local"], report["allowed"]) == (True, False, True)


def test_a_server_cannot_keep_devices_out_except_with_the_pin(app):
    refused = device(app).put("/api/network", json={"allowed": False})
    assert refused.status_code == 409
    assert "Set a PIN" in refused.json()["detail"]
    assert device(app).put("/api/network", json={"pin": "4821"}).status_code == 200

    # Another device needs the PIN, then may change settings too, the PIN included.
    laptop = device(app, LAPTOP)
    assert laptop.get("/api/health").status_code == 401
    assert laptop.put("/api/settings", json={"speed_limit": 1}).status_code == 401
    assert laptop.post("/api/unlock", json={"pin": "4821"}).status_code == 200
    assert laptop.put("/api/settings", json={"speed_limit": 1}).status_code == 200
    assert laptop.put("/api/network", json={"pin": None}).json()["pin_set"] is False


def test_clearing_phone_access_on_a_server_keeps_it_open(app):
    phone = device(app)
    phone.put("/api/network", json={"pin": "4821"})
    phone.post("/api/unlock", json={"pin": "4821"})
    report = phone.get("/api/data").json()
    assert (report["local"], report["server"], report["phones"]) == (True, True, True)
    cleared = phone.post("/api/data/clear", json={"items": ["phones"]}).json()
    assert cleared["phones"] is False  # nothing left to clear
    settings = store.load_settings()
    assert settings["allow_network"] is True and not network.pin_is_set(settings)


def test_names_it_answers_to_can_be_added(app, monkeypatch: pytest.MonkeyPatch):
    refused = device(app, host="nas.local:8787").get("/api/health")
    assert refused.status_code == 400
    assert paths.HOSTS_ENV in refused.json()["detail"]
    monkeypatch.setenv(paths.HOSTS_ENV, "nas.local, FrostByte.Example.com")
    assert device(app, host="nas.local:8787").get("/api/health").status_code == 200
    assert device(app, host="frostbyte.example.com").get("/api/health").status_code == 200
    assert device(app, host="evil.example").get("/api/health").status_code == 400
    monkeypatch.setenv(paths.HOSTS_ENV, "*")
    assert device(app, host="evil.example").get("/api/health").status_code == 200


def test_files_still_open_through_their_link_not_on_the_server(app):
    # Nobody sits at the server, so nothing opens there.
    assert device(app).post("/api/saved/show", json={"path": "/downloads/a.mp4"}).status_code == 403
    assert device(app).post("/api/saved/1/open").status_code == 403


def test_the_name_and_save_folder_come_from_the_environment(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.setenv(paths.NAME_ENV, "the NAS")
    monkeypatch.setenv(paths.DOWNLOADS_ENV, str(tmp_path / "downloads"))
    assert paths.computer_name() == "the NAS"
    assert paths.default_save_folder() == tmp_path / "downloads"


def test_outside_server_mode_nothing_changes(app, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv(paths.SERVER_ENV)
    monkeypatch.setenv(paths.HOSTS_ENV, "*")
    assert store.load_settings()["allow_network"] is False
    assert device(app).get("/api/health").status_code == 403
    # Extra names count only once phones are let in.
    assert TestClient(app, base_url="http://nas.local").get("/api/health").status_code == 400


def test_any_device_on_a_server_sets_where_notifications_are_posted(app):
    hook = "https://discord.com/api/webhooks/123/secret-part-x9Qz"
    assert device(app).put("/api/settings", json={"webhook": hook}).status_code == 200
    assert store.load_settings()["webhook"] == hook
    assert device(app, LAPTOP).get("/api/settings").json()["webhook"] == "discord.com …x9Qz"

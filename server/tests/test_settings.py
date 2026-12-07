"""Tests for saved settings: the settings file, the /api/settings endpoints, and the port setting."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import autostart, browsers, store
from frostbyte.app import create_app


def client_for(app) -> TestClient:
    return TestClient(app, base_url="http://localhost")


@pytest.fixture
def no_web(tmp_path: Path) -> Path:
    return tmp_path / "no-web-screens-built"


def test_settings_start_with_the_default_port():
    assert store.load_settings() == {
        "port": 8787, "theme": "color", "signin_browser": None, "check_updates": True, "auto_update_tools": True, "notifications": True,
        "update_dismissed": None, "downloads_at_once": 0, "one_step_finish": True, "speed_limit": 0, "pause_between": False, "pause_seconds": 3, "webhook": None,
        "allow_network": False, "pin_hash": None, "pin_salt": None,
    }
    assert not store.settings_path().exists()


def test_saved_settings_are_read_back():
    store.save_settings({"port": 9000})
    assert store.load_settings()["port"] == 9000
    saved = json.loads(store.settings_path().read_text(encoding="utf-8"))
    assert saved["port"] == 9000 and saved["theme"] == "color" and saved["allow_network"] is False


@pytest.mark.parametrize(
    "contents",
    ["not json at all", "[1, 2, 3]", '{"port": "8000"}', '{"port": 80}', '{"port": 70000}',
     '{"port": true}'],
)
def test_a_damaged_settings_file_falls_back_to_defaults(contents: str):
    store.settings_path().parent.mkdir(parents=True, exist_ok=True)
    store.settings_path().write_text(contents, encoding="utf-8")
    assert store.load_settings()["port"] == 8787


def test_get_settings_reports_saved_and_running_port(no_web: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(browsers, "found", lambda: {"firefox"})
    store.save_settings({"port": 9100})
    body = client_for(create_app(web_dir=no_web, port=8787)).get("/api/settings").json()
    assert body == {
        "port": 9100,
        "theme": "color",
        "signin_browser": None,
        "check_updates": True,
        "auto_update_tools": True,
        "notifications": True,
        "webhook": None,
        "downloads_at_once": 0,
        "one_step_finish": True,
        "speed_limit": 0,
        "pause_between": False,
        "pause_seconds": 3,
        "recommended_pause": 3,
        "start_with_computer": {"available": False, "on": False, "elsewhere": None, "system": autostart.system()},
        "browsers": [{"key": "firefox", "name": "Firefox", "found": True, "easy": True}],
        "running_port": 8787,
        "default_port": 8787,
        "min_port": 1024,
        "max_port": 65535,
    }


def test_changing_the_port_saves_it(no_web: Path):
    client = client_for(create_app(web_dir=no_web, port=8787))
    response = client.put("/api/settings", json={"port": 9200})
    assert response.status_code == 200
    assert response.json()["port"] == 9200
    assert response.json()["running_port"] == 8787
    assert store.load_settings()["port"] == 9200


@pytest.mark.parametrize("port", [0, 80, 1023, 65536])
def test_ports_out_of_range_are_refused_with_a_plain_message(no_web: Path, port: int):
    response = client_for(create_app(web_dir=no_web)).put("/api/settings", json={"port": port})
    assert response.status_code == 422
    assert response.json()["detail"] == "Choose a port from 1024 to 65535."
    assert not store.settings_path().exists()


def test_a_busy_port_is_refused(no_web: Path):
    app = create_app(web_dir=no_web, port=8787, port_is_free=lambda port: False)
    response = client_for(app).put("/api/settings", json={"port": 9300})
    assert response.status_code == 409
    assert "already using port 9300" in response.json()["detail"]
    assert not store.settings_path().exists()


def test_the_port_in_use_can_be_saved_even_though_frostbyte_itself_holds_it(no_web: Path):
    app = create_app(web_dir=no_web, port=9400, port_is_free=lambda port: False)
    response = client_for(app).put("/api/settings", json={"port": 9400})
    assert response.status_code == 200
    assert store.load_settings()["port"] == 9400


def test_the_theme_is_saved_on_its_own(no_web: Path):
    client = client_for(create_app(web_dir=no_web, port=8787))
    response = client.put("/api/settings", json={"theme": "mono"})
    assert response.status_code == 200
    assert response.json()["theme"] == "mono"
    assert store.load_settings()["theme"] == "mono"
    assert store.load_settings()["port"] == 8787
    assert client.put("/api/settings", json={"theme": "pink"}).status_code == 422


def test_an_unknown_theme_in_the_file_falls_back_to_color():
    store.settings_path().parent.mkdir(parents=True, exist_ok=True)
    store.settings_path().write_text('{"theme": "pink"}', encoding="utf-8")
    assert store.load_settings()["theme"] == "color"


# --- Signing in through a browser ---------------------------------------------


def test_the_browsers_offered_are_the_ones_on_this_computer_and_the_chosen_one(no_web: Path, monkeypatch):
    monkeypatch.setattr(browsers, "found", lambda: {"chrome", "firefox"})
    client = client_for(create_app(web_dir=no_web))
    assert [b["key"] for b in client.get("/api/settings").json()["browsers"]] == ["firefox", "chrome"]

    body = client.put("/api/settings", json={"signin_browser": "edge"}).json()
    assert body["signin_browser"] == "edge"
    # Edge is not on this computer, but it is the one chosen, so it is still offered.
    assert [(b["key"], b["found"]) for b in body["browsers"]] == [("firefox", True), ("chrome", True), ("edge", False)]
    assert store.load_settings()["signin_browser"] == "edge"


def test_browser_sign_in_is_turned_off_with_null_and_kept_when_left_out(no_web: Path):
    client = client_for(create_app(web_dir=no_web))
    client.put("/api/settings", json={"signin_browser": "firefox"})
    assert client.put("/api/settings", json={"theme": "mono"}).json()["signin_browser"] == "firefox"
    assert client.put("/api/settings", json={"signin_browser": None}).json()["signin_browser"] is None
    assert store.load_settings()["signin_browser"] is None


@pytest.mark.parametrize("browser", ["netscape", "", "firefox --exec calc"])
def test_an_unknown_browser_is_refused(no_web: Path, browser: str):
    client = client_for(create_app(web_dir=no_web))
    response = client.put("/api/settings", json={"signin_browser": browser})
    assert response.status_code == 422
    assert response.json()["detail"] == "FrostByte cannot sign in through that browser."
    assert store.load_settings()["signin_browser"] is None


def test_an_unknown_browser_in_the_file_means_no_sign_in():
    store.settings_path().parent.mkdir(parents=True, exist_ok=True)
    store.settings_path().write_text('{"signin_browser": "netscape"}', encoding="utf-8")
    assert store.load_settings()["signin_browser"] is None


def test_clearing_the_last_settings_turns_browser_sign_in_off(no_web: Path):
    client = client_for(create_app(web_dir=no_web))
    client.put("/api/settings", json={"signin_browser": "firefox"})
    assert client.get("/api/data").json()["settings"] is True
    assert client.post("/api/data/clear", json={"items": ["settings"]}).json()["settings"] is False
    assert store.load_settings()["signin_browser"] is None


def test_browsers_are_found_by_their_profile_folders(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(browsers, "_profile_folders", lambda: {
        "firefox": [tmp_path / "missing", tmp_path / "Profiles"],
        "chrome": [tmp_path / "Chrome"],
    })
    (tmp_path / "Profiles").mkdir()
    assert browsers.found() == {"firefox"}


def test_keeping_helper_tools_up_to_date_can_be_turned_off_and_on(no_web: Path):
    from frostbyte import tools

    class Counting(tools.Fetcher):
        asked = 0

        def check_soon(self) -> None:
            Counting.asked += 1

    client = client_for(create_app(web_dir=no_web, fetcher=Counting()))
    assert client.get("/api/settings").json()["auto_update_tools"] is True
    assert client.put("/api/settings", json={"auto_update_tools": False}).json()["auto_update_tools"] is False
    assert store.load_settings()["auto_update_tools"] is False
    assert Counting.asked == 0
    client.put("/api/settings", json={"auto_update_tools": True})
    assert Counting.asked == 1  # turning it on looks without waiting a day


def test_downloads_at_once_is_saved_within_its_limits(no_web: Path):
    client = client_for(create_app(web_dir=no_web, port=8787))
    assert client.put("/api/settings", json={"downloads_at_once": 3}).json()["downloads_at_once"] == 3
    assert store.load_settings()["downloads_at_once"] == 3
    assert client.app.state.queue.at_once() == 3
    # 0 is no limit: every download goes at the same time.
    assert client.put("/api/settings", json={"downloads_at_once": 0}).json()["downloads_at_once"] == 0
    assert client.app.state.queue.at_once() == 0
    assert client.put("/api/settings", json={"downloads_at_once": 3}).json()["downloads_at_once"] == 3
    # No upper limit: it is the person's choice.
    assert client.put("/api/settings", json={"downloads_at_once": 40}).json()["downloads_at_once"] == 40
    assert client.put("/api/settings", json={"downloads_at_once": 3}).json()["downloads_at_once"] == 3
    for bad in (-1, 2.5, "two"):
        response = client.put("/api/settings", json={"downloads_at_once": bad})
        assert response.status_code == 422
    assert store.load_settings()["downloads_at_once"] == 3


def test_a_speed_limit_is_saved_in_mb_a_second(no_web: Path):
    client = client_for(create_app(web_dir=no_web, port=8787))
    assert client.put("/api/settings", json={"speed_limit": 2.5}).json()["speed_limit"] == 2.5
    assert client.app.state.queue.speed_limit() == 2.5
    for bad in (-1, store.MAX_SPEED_LIMIT + 1, "fast"):
        response = client.put("/api/settings", json={"speed_limit": bad})
        assert response.status_code == 422, bad
    assert client.put("/api/settings", json={"speed_limit": 0}).json()["speed_limit"] == 0
    store.settings_path().write_text('{"speed_limit": -4}', encoding="utf-8")
    assert store.load_settings()["speed_limit"] == 0


def test_the_pause_between_downloads_is_off_until_turned_on(no_web: Path):
    client = client_for(create_app(web_dir=no_web, port=8787))
    queue = client.app.state.queue
    assert queue.pause() == 0
    # Typing a length keeps it for when the pause is turned on.
    assert client.put("/api/settings", json={"pause_seconds": 1.5}).json()["pause_seconds"] == 1.5
    assert queue.pause() == 0
    answer = client.put("/api/settings", json={"pause_between": True}).json()
    assert (answer["pause_between"], answer["pause_seconds"]) == (True, 1.5)
    assert queue.pause() == 1.5
    for bad in (-1, store.MAX_PAUSE + 1, "long"):
        response = client.put("/api/settings", json={"pause_seconds": bad})
        assert response.status_code == 422, bad
    assert client.put("/api/settings", json={"pause_between": False}).json()["pause_between"] is False
    assert queue.pause() == 0
    store.settings_path().write_text('{"pause_between": "yes", "pause_seconds": -2}', encoding="utf-8")
    assert (store.load_settings()["pause_between"], store.load_settings()["pause_seconds"]) == (False, 3)


def test_finishing_in_one_step_can_be_turned_off_and_on(no_web: Path):
    client = client_for(create_app(web_dir=no_web, port=8787))
    assert client.put("/api/settings", json={"one_step_finish": False}).json()["one_step_finish"] is False
    assert store.load_settings()["one_step_finish"] is False
    assert client.put("/api/settings", json={"one_step_finish": True}).json()["one_step_finish"] is True
    store.settings_path().write_text('{"one_step_finish": "no"}', encoding="utf-8")
    assert store.load_settings()["one_step_finish"] is True  # anything but true or false means the default


def test_a_bad_downloads_at_once_in_the_file_goes_back_to_no_limit():
    store.settings_path().parent.mkdir(parents=True, exist_ok=True)
    store.settings_path().write_text('{"downloads_at_once": -3}', encoding="utf-8")
    assert store.load_settings()["downloads_at_once"] == 0
    store.settings_path().write_text('{"downloads_at_once": 40}', encoding="utf-8")
    assert store.load_settings()["downloads_at_once"] == 40

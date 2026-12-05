"""Tests for saved settings: the settings file, the /api/settings endpoints, and the port setting."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import store
from frostbyte.app import create_app


def client_for(app) -> TestClient:
    return TestClient(app, base_url="http://localhost")


@pytest.fixture
def no_web(tmp_path: Path) -> Path:
    return tmp_path / "no-web-screens-built"


def test_settings_start_with_the_default_port():
    assert store.load_settings() == {
        "port": 8787, "theme": "color", "allow_network": False, "pin_hash": None, "pin_salt": None,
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


def test_get_settings_reports_saved_and_running_port(no_web: Path):
    store.save_settings({"port": 9100})
    body = client_for(create_app(web_dir=no_web, port=8787)).get("/api/settings").json()
    assert body == {
        "port": 9100,
        "theme": "color",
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

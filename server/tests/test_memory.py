"""Tests for what is remembered: the last setup and the save locations."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import memory, paths
from frostbyte.app import create_app


@pytest.fixture
def downloads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    folder = tmp_path / "Downloads"
    monkeypatch.setattr(paths, "default_save_folder", lambda: folder)
    return folder


@pytest.fixture
def client(tmp_path: Path, downloads: Path) -> TestClient:
    return TestClient(create_app(web_dir=tmp_path / "no-web"), base_url="http://localhost")


def written(name: str) -> object:
    return json.loads((paths.data_dir() / name).read_text(encoding="utf-8"))


# --- First start --------------------------------------------------------------


def test_a_first_start_has_a_fresh_setup_and_the_downloads_folder(client: TestClient, downloads: Path):
    body = client.get("/api/remembered").json()
    assert body["theme"] == "color"
    assert "presets" not in body
    assert body["places"] == [{"id": "downloads", "name": "Downloads", "path": str(downloads)}]
    assert body["setup"] == memory.Setup().model_dump()
    assert body["setup"]["place"] == "downloads"
    # Nothing is written until something changes.
    assert not paths.data_dir().exists() or not any(paths.data_dir().iterdir())


# --- The setup ------------------------------------------------------------------


def test_the_setup_is_saved_and_read_back(client: TestClient):
    setup = memory.Setup(kind="audio", sound="flac", cleanups={"replacements": [{"find": "(Live)", "replace": ""}]}).model_dump()
    assert client.put("/api/setup", json=setup).json()["setup"] == setup
    assert client.get("/api/remembered").json()["setup"] == setup
    assert written("setup.json") == setup


def test_a_setup_with_an_unknown_place_uses_the_first_place(client: TestClient):
    setup = memory.Setup(place="gone").model_dump()
    assert client.put("/api/setup", json=setup).json()["setup"]["place"] == "downloads"


@pytest.mark.parametrize(
    "change",
    [{"kind": "film"}, {"folders": [["artist", "nonsense"]]}, {"separator": "+"}, {"extras": {"sponsor_segments": ["ads"]}}],
)
def test_a_setup_that_makes_no_sense_is_refused(client: TestClient, change: dict):
    assert client.put("/api/setup", json={**memory.Setup().model_dump(), **change}).status_code == 422


@pytest.mark.parametrize("contents", ["not json", "[]", '{"kind": "film"}'])
def test_a_damaged_setup_file_falls_back_to_a_fresh_setup(contents: str, downloads: Path):
    paths.data_dir().mkdir(parents=True, exist_ok=True)
    (paths.data_dir() / "setup.json").write_text(contents, encoding="utf-8")
    assert memory.remembered()["setup"] == memory.Setup().model_dump()


def test_an_older_setup_file_keeps_what_it_has(downloads: Path):
    paths.data_dir().mkdir(parents=True, exist_ok=True)
    (paths.data_dir() / "setup.json").write_text('{"kind": "audio"}', encoding="utf-8")
    setup = memory.remembered()["setup"]
    assert setup["kind"] == "audio"
    assert setup["file"] == ["title"]


# --- Save locations -------------------------------------------------------------------


def test_adding_a_place(client: TestClient, tmp_path: Path):
    folder = tmp_path / "Media" / "Films"  # does not exist yet: the first download makes it
    body = client.post("/api/places", json={"name": " Films ", "path": f'"{folder}"'}).json()
    assert body["places"][1] == {"id": body["added"], "name": "Films", "path": str(folder)}
    assert len(written("places.json")) == 2
    assert not folder.exists()


@pytest.mark.parametrize(
    ("place", "message"),
    [
        ({"name": "", "path": "C:\\x"}, "Type both a name and a folder path."),
        ({"name": "Films", "path": ""}, "Type both a name and a folder path."),
        ({"name": "Films", "path": "Media\\Films"}, "That is not a full folder path. It should look like"),
        ({"name": "downloads", "path": "{tmp}/Other"}, "You already have a place called downloads."),
        ({"name": "Again", "path": "{downloads}"}, "That folder is already in the list, called Downloads."),
        ({"name": "A file", "path": "{tmp}/a.txt"}, "That is a file, not a folder."),
    ],
)
def test_a_place_that_cannot_be_used_is_refused(client: TestClient, tmp_path: Path, downloads: Path, place: dict, message: str):
    (tmp_path / "a.txt").write_text("x")
    path = place["path"].format(tmp=tmp_path, downloads=downloads)
    response = client.post("/api/places", json={**place, "path": path})
    assert response.status_code in (409, 422)
    assert response.json()["detail"].startswith(message)


def test_removing_a_place_moves_what_used_it_to_the_first_place(client: TestClient, tmp_path: Path):
    films = client.post("/api/places", json={"name": "Films", "path": str(tmp_path / "Films")}).json()["added"]
    client.put("/api/setup", json=memory.Setup(place=films).model_dump())
    assert client.get("/api/health").json()["saving_to"]["name"] == "Films"

    body = client.delete(f"/api/places/{films}").json()
    assert [p["name"] for p in body["places"]] == ["Downloads"]
    assert body["setup"]["place"] == "downloads"
    assert client.get("/api/remembered").json()["setup"]["place"] == "downloads"
    assert client.get("/api/health").json()["saving_to"]["name"] == "Downloads"


def test_the_last_place_cannot_be_removed(client: TestClient):
    response = client.delete("/api/places/downloads")
    assert response.status_code == 409
    assert response.json()["detail"] == "FrostByte needs at least one place to save to."
    assert client.delete("/api/places/gone").status_code == 404


def test_a_damaged_places_file_falls_back_to_downloads(downloads: Path):
    paths.data_dir().mkdir(parents=True, exist_ok=True)
    (paths.data_dir() / "places.json").write_text('[{"id": "x", "name": "Relative", "path": "not/full"}, 5]', encoding="utf-8")
    assert [p["id"] for p in memory.remembered()["places"]] == ["downloads"]


def test_presets_are_gone(client: TestClient):
    # Presets were dropped: the setup is simply remembered as it was left.
    assert client.post("/api/presets", json={"name": "Talks", "setup": memory.Setup().model_dump()}).status_code in (404, 405)

"""Tests for what is remembered: the last setup, presets and save locations."""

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


def test_a_first_start_has_starters_and_the_downloads_folder(client: TestClient, downloads: Path):
    body = client.get("/api/remembered").json()
    assert body["theme"] == "color"
    assert [p["name"] for p in body["presets"]] == [
        "Music albums", "Movies", "Quick video", "Podcasts", "Lectures by chapter", "Small phone copies",
    ]
    assert body["places"] == [{"id": "downloads", "name": "Downloads", "path": str(downloads)}]
    # A fresh setup is exactly the Quick video preset, so it shows as that preset.
    quick = next(p for p in body["presets"] if p["name"] == "Quick video")
    assert body["setup"] == quick["setup"]
    assert body["setup"]["place"] == "downloads"
    # Nothing is written until something changes.
    assert not paths.data_dir().exists() or not any(paths.data_dir().iterdir())


def test_the_music_starter_splits_into_artist_and_album_folders():
    music = memory.starter_presets()[0]
    assert music.setup.kind == "audio"
    assert music.setup.split is True
    assert music.setup.folders == [["artist"], ["title"]]
    assert music.setup.file == ["track", "song"]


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


# --- Presets ----------------------------------------------------------------------


def test_saving_a_preset_adds_it(client: TestClient):
    setup = memory.Setup(quality="720").model_dump()
    body = client.post("/api/presets", json={"name": "  Talks  ", "description": "For talks", "setup": setup}).json()
    saved = next(p for p in body["presets"] if p["id"] == body["saved"])
    assert saved == {"id": body["saved"], "name": "Talks", "description": "For talks", "setup": setup}
    assert len(written("presets.json")) == 7


def test_saving_under_an_existing_name_replaces_that_preset(client: TestClient):
    setup = memory.Setup(quality="1080").model_dump()
    body = client.post("/api/presets", json={"name": "movies", "setup": setup}).json()
    assert body["saved"] == "movies"
    movies = next(p for p in body["presets"] if p["id"] == "movies")
    assert movies["setup"] == setup
    assert movies["name"] == "Movies"
    # An empty description keeps the old one.
    assert movies["description"] == "A folder and file named Title (Year)"
    assert len(body["presets"]) == 6


def test_a_preset_needs_a_name(client: TestClient):
    response = client.post("/api/presets", json={"name": "   ", "setup": memory.Setup().model_dump()})
    assert response.status_code == 422
    assert response.json()["detail"] == "Give the preset a name."


def test_renaming_and_describing_a_preset(client: TestClient):
    body = client.patch("/api/presets/small", json={"name": "Phone", "description": "  Small  files "}).json()
    small = next(p for p in body["presets"] if p["id"] == "small")
    assert (small["name"], small["description"]) == ("Phone", "Small files")


def test_a_rename_to_a_name_in_use_is_refused(client: TestClient):
    response = client.patch("/api/presets/small", json={"name": "MOVIES"})
    assert response.status_code == 409
    assert response.json()["detail"] == "You already have a preset called MOVIES. Choose another name."


def test_deleting_presets_keeps_at_least_one(client: TestClient):
    for preset_id in ["music", "movies", "video", "podcasts", "lectures"]:
        assert client.delete(f"/api/presets/{preset_id}").status_code == 200
    response = client.delete("/api/presets/small")
    assert response.status_code == 409
    assert response.json()["detail"] == "FrostByte keeps at least one preset."
    assert client.delete("/api/presets/gone").status_code == 404
    assert [p["id"] for p in written("presets.json")] == ["small"]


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
    client.post("/api/presets", json={"name": "Film night", "setup": memory.Setup(place=films).model_dump()})
    assert client.get("/api/health").json()["saving_to"]["name"] == "Films"

    body = client.delete(f"/api/places/{films}").json()
    assert [p["name"] for p in body["places"]] == ["Downloads"]
    assert body["setup"]["place"] == "downloads"
    assert next(p for p in body["presets"] if p["name"] == "Film night")["setup"]["place"] == "downloads"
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

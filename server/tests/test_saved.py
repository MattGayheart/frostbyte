"""Tests for the Saved files page: every file FrostByte saved, searched and filtered, newest first."""

from __future__ import annotations

import time
from pathlib import Path

import pytest

from frostbyte import folders, library, network
from frostbyte.app import create_app

from test_network import HOME_IP, FakeListeners, allow, computer, phone


@pytest.fixture(autouse=True)
def home_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(network, "_primary_ip", lambda: HOME_IP)
    monkeypatch.setattr(network, "_all_ips", lambda: [HOME_IP])


@pytest.fixture
def app(tmp_path: Path):
    return create_app(web_dir=tmp_path / "no-web", listeners=FakeListeners())


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> list[tuple[Path, bool]]:
    calls: list[tuple[Path, bool]] = []
    monkeypatch.setattr(folders, "_open", lambda target, select: calls.append((target, select)))
    return calls


def saved_files(tmp_path: Path) -> dict[str, Path]:
    """A film, then two songs of an album, saved in that order."""
    music = tmp_path / "Music" / "Harbor Lights"
    music.mkdir(parents=True)
    films = tmp_path / "Films"
    films.mkdir()
    film = films / "Big Buck Bunny.mp4"
    film.write_bytes(b"film")
    first, second = music / "01 - Low Tide.mp3", music / "02 - Salt and Brass.mp3"
    first.write_bytes(b"song")  # the second one has since been deleted
    library.record([(film, None)], "https://archive.org/details/bunny", "Big Buck Bunny", "Video · 720p · MP4")
    time.sleep(0.01)
    library.record(
        [(first, 0.0), (second, 182.5)], "https://example.com/album", "Harbor Lights (Full Album)", "Audio · MP3"
    )
    return {"film": film, "first": first, "second": second}


def test_nothing_saved_yet(app):
    assert computer(app).get("/api/saved").json() == {
        "total": 0, "matching": 0, "files": [], "formats": [], "kinds": []
    }
    assert not library.db_path().exists()  # looking makes no empty record


def test_saved_files_come_newest_first_with_what_to_filter_by(app, tmp_path: Path):
    files = saved_files(tmp_path)
    body = computer(app).get("/api/saved").json()
    assert (body["total"], body["matching"]) == (3, 3)
    assert body["formats"] == ["MP3", "MP4"]
    assert body["kinds"] == ["audio", "video"]
    assert [f["name"] for f in body["files"]][-1] == "Big Buck Bunny.mp4"
    film = body["files"][-1]
    assert film["folder"] == str(files["film"].parent)
    assert film["source"] == "https://archive.org/details/bunny"
    assert (film["format"], film["what"], film["there"]) == ("MP4", "Video · 720p · MP4", True)
    there = {f["name"]: f["there"] for f in body["files"]}
    assert there["02 - Salt and Brass.mp3"] is False


@pytest.mark.parametrize(
    ("query", "names"),
    [
        ({"kind": "video"}, ["Big Buck Bunny.mp4"]),
        ({"kind": "audio"}, ["01 - Low Tide.mp3", "02 - Salt and Brass.mp3"]),
        ({"format": "MP4"}, ["Big Buck Bunny.mp4"]),
        ({"search": "harbor"}, ["01 - Low Tide.mp3", "02 - Salt and Brass.mp3"]),  # the link's title
        ({"search": "salt and"}, ["02 - Salt and Brass.mp3"]),  # the file's name
        ({"search": "100%_"}, []),  # taken literally, not as a pattern
        ({"kind": "audio", "search": "bunny"}, []),
    ],
)
def test_saved_files_can_be_searched_and_filtered(app, tmp_path: Path, query: dict, names: list[str]):
    saved_files(tmp_path)
    body = computer(app).get("/api/saved", params=query).json()
    assert sorted(f["name"] for f in body["files"]) == names
    assert body["matching"] == len(names)
    assert body["total"] == 3  # the filters never hide how many there are in all


def test_saved_files_come_a_page_at_a_time(app, tmp_path: Path):
    songs = [(tmp_path / f"{n:03} - Song.mp3", float(n)) for n in range(library.PAGE + 5)]
    library.record(songs, "https://example.com/long", "A long album", "Audio · MP3")
    client = computer(app)
    first = client.get("/api/saved").json()
    assert (len(first["files"]), first["matching"]) == (library.PAGE, library.PAGE + 5)
    rest = client.get("/api/saved", params={"offset": library.PAGE}).json()
    assert len(rest["files"]) == 5
    assert not {f["path"] for f in first["files"]} & {f["path"] for f in rest["files"]}


def test_show_in_folder_works_for_saved_files_only(app, tmp_path: Path, opened):
    files = saved_files(tmp_path)
    client = computer(app)
    assert client.post("/api/saved/show", json={"path": str(files["film"])}).json() == {"shown": True}
    assert opened == [(files["film"], True)]
    # Deleted since: its folder opens instead.
    assert client.post("/api/saved/show", json={"path": str(files["second"])}).status_code == 200
    assert opened[-1] == (files["second"].parent, False)
    # A path FrostByte never saved is refused, whatever it is.
    assert client.post("/api/saved/show", json={"path": str(tmp_path)}).status_code == 404
    assert len(opened) == 2


def test_phones_see_saved_files_but_cannot_open_folders(app, tmp_path: Path, opened):
    files = saved_files(tmp_path)
    allow(app)
    assert phone(app).get("/api/saved").json()["total"] == 3
    assert phone(app).post("/api/saved/show", json={"path": str(files["film"])}).status_code == 403
    assert opened == []


# --- Open, and the file itself ---------------------------------------------


@pytest.fixture
def started(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    """What the computer was asked to open in its own app, instead of opening it."""
    calls: list[Path] = []
    monkeypatch.setattr(folders.os, "startfile", lambda file: calls.append(Path(file)), raising=False)
    monkeypatch.setattr(folders.subprocess, "Popen", lambda command: calls.append(Path(command[-1])))
    return calls


def ids(app) -> dict[str, int]:
    return {f["name"]: f["id"] for f in computer(app).get("/api/saved").json()["files"]}


def test_open_starts_a_saved_file_in_the_computers_own_app(app, tmp_path: Path, started):
    files = saved_files(tmp_path)
    found = ids(app)
    client = computer(app)
    assert client.post(f"/api/saved/{found['Big Buck Bunny.mp4']}/open").json() == {"opened": True}
    assert started == [files["film"]]
    gone = client.post(f"/api/saved/{found['02 - Salt and Brass.mp3']}/open")
    assert gone.status_code == 404 and "not there any more" in gone.json()["detail"]
    assert client.post("/api/saved/999/open").status_code == 404
    assert len(started) == 1


def test_a_phone_gets_the_file_itself_through_its_link(app, tmp_path: Path, started):
    saved_files(tmp_path)
    found = ids(app)
    allow(app)
    film = phone(app).get(f"/api/saved/{found['Big Buck Bunny.mp4']}/file")
    assert film.status_code == 200 and film.content == b"film"
    assert film.headers["content-type"] == "video/mp4"
    assert film.headers["content-disposition"].startswith("inline;")
    # Part of it, as a video player asks for while seeking.
    part = phone(app).get(f"/api/saved/{found['Big Buck Bunny.mp4']}/file", headers={"Range": "bytes=1-2"})
    assert part.status_code == 206 and part.content == b"il"
    assert phone(app).get(f"/api/saved/{found['02 - Salt and Brass.mp3']}/file").status_code == 404
    assert phone(app).get("/api/saved/999/file").status_code == 404
    # Opening in the computer's own app is for the computer only.
    assert phone(app).post(f"/api/saved/{found['Big Buck Bunny.mp4']}/open").status_code == 403
    assert started == []

"""Tests for "Show in folder" and the folder browser: both only for the computer FrostByte runs on."""

from __future__ import annotations

from pathlib import Path

import pytest

from frostbyte import folders, jobs, network, plan as plans
from frostbyte.app import create_app

from test_downloads import FakeDownload, fake_downloads, make_plan  # noqa: F401
from test_network import HOME_IP, FakeListeners, allow, computer, phone


@pytest.fixture(autouse=True)
def home_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(network, "_primary_ip", lambda: HOME_IP)
    monkeypatch.setattr(network, "_all_ips", lambda: [HOME_IP])


@pytest.fixture
def opened(monkeypatch: pytest.MonkeyPatch) -> list[tuple[Path, bool]]:
    """What the file manager was asked to open, instead of opening it."""
    calls: list[tuple[Path, bool]] = []
    monkeypatch.setattr(folders, "_open", lambda target, select: calls.append((target, select)))
    return calls


@pytest.fixture
def queue(fake_downloads) -> jobs.Queue:
    return jobs.Queue(runner=FakeDownload, autostart=False)


@pytest.fixture
def app(tmp_path: Path, queue: jobs.Queue):
    return create_app(web_dir=tmp_path / "no-web", queue=queue, listeners=FakeListeners())


def saved_download(queue: jobs.Queue, tmp_path: Path) -> str:
    queue.add(*plans.check(make_plan(), tmp_path))
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4"), "write": b"video"}
    job = queue._jobs[0]
    queue.run_one(job)
    return job.id


# --- Show in folder ---------------------------------------------------------


def test_show_in_folder_selects_the_saved_file(app, queue, tmp_path: Path, opened):
    job_id = saved_download(queue, tmp_path)
    assert computer(app).post(f"/api/downloads/{job_id}/show").json() == {"shown": True}
    assert opened == [(tmp_path / "Sintel.mp4", True)]


def test_show_in_folder_opens_the_folder_when_the_file_has_gone(app, queue, tmp_path: Path, opened):
    job_id = saved_download(queue, tmp_path)
    (tmp_path / "Sintel.mp4").unlink()
    assert computer(app).post(f"/api/downloads/{job_id}/show").status_code == 200
    assert opened == [(tmp_path, False)]


def test_show_in_folder_says_so_when_the_folder_has_gone_too(tmp_path: Path, opened):
    with pytest.raises(folders.FolderProblem) as problem:
        folders.show(tmp_path / "gone" / "Sintel.mp4")
    assert problem.value.status == 404
    assert opened == []


def test_show_in_folder_needs_a_saved_download(app, queue, tmp_path: Path, opened):
    queue.add(*plans.check(make_plan(), tmp_path))
    waiting = queue._jobs[0].id
    assert computer(app).post(f"/api/downloads/{waiting}/show").status_code == 404
    assert computer(app).post("/api/downloads/nope/show").status_code == 404
    assert opened == []


def test_phones_cannot_open_folders_on_the_computer(app, queue, tmp_path: Path, opened):
    job_id = saved_download(queue, tmp_path)
    allow(app)
    assert phone(app).post(f"/api/downloads/{job_id}/show").status_code == 403
    assert opened == []


# --- The folder browser -----------------------------------------------------


def test_the_browser_lists_subfolders_in_name_order_without_files_or_hidden_ones(app, tmp_path: Path):
    media = tmp_path / "Media"
    for name in ("music", "Films", ".cache", "$Recycle.Bin"):
        (media / name).mkdir(parents=True)
    (media / "notes.txt").write_text("not a folder")
    body = computer(app).get("/api/folders", params={"path": str(media)}).json()
    assert body["path"] == str(media)
    assert body["name"] == "Media"
    assert body["parent"] == str(tmp_path)
    assert [f["name"] for f in body["folders"]] == ["Films", "music"]
    assert body["folders"][0]["path"] == str(media / "Films")
    assert body["more"] == 0
    assert body["shortcuts"]  # at least a drive or the root


def test_the_browser_starts_in_the_home_folder(app):
    assert computer(app).get("/api/folders").json()["path"] == str(Path.home())


def test_the_browser_explains_what_it_cannot_open(app, tmp_path: Path):
    (tmp_path / "notes.txt").write_text("not a folder")
    client = computer(app)
    assert client.get("/api/folders", params={"path": str(tmp_path / "gone")}).status_code == 404
    assert client.get("/api/folders", params={"path": str(tmp_path / "notes.txt")}).status_code == 400
    assert client.get("/api/folders", params={"path": "relative\\folder"}).status_code == 400


def test_the_top_of_a_drive_has_no_parent(app):
    root = Path.home().anchor
    assert computer(app).get("/api/folders", params={"path": root}).json()["parent"] is None


def test_phones_cannot_browse_the_computers_folders(app):
    allow(app)
    assert phone(app).get("/api/folders").status_code == 403


# --- Open, and the file itself ---------------------------------------------


def test_open_starts_a_saved_download_in_the_computers_own_app(app, queue, tmp_path: Path, monkeypatch):
    started: list[Path] = []
    monkeypatch.setattr(folders.os, "startfile", lambda file: started.append(Path(file)), raising=False)
    monkeypatch.setattr(folders.subprocess, "Popen", lambda command: started.append(Path(command[-1])))
    job_id = saved_download(queue, tmp_path)
    assert computer(app).post(f"/api/downloads/{job_id}/open").json() == {"opened": True}
    assert started == [tmp_path / "Sintel.mp4"]
    assert computer(app).post("/api/downloads/nothing/open").status_code == 404
    (tmp_path / "Sintel.mp4").unlink()
    assert computer(app).post(f"/api/downloads/{job_id}/open").status_code == 404
    assert len(started) == 1


def test_a_saved_download_can_be_fetched_through_its_link(app, queue, tmp_path: Path):
    job_id = saved_download(queue, tmp_path)
    allow(app)
    answer = phone(app).get(f"/api/downloads/{job_id}/file")
    assert answer.status_code == 200 and answer.content == b"video"
    assert 'filename="Sintel.mp4"' in answer.headers["content-disposition"]
    assert phone(app).post(f"/api/downloads/{job_id}/open").status_code == 403
    assert phone(app).get("/api/downloads/nothing/file").status_code == 404

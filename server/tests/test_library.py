"""Tests for the record of saved files, and for files that are already in the way."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import errors, jobs, library, plan as plans, tools
from frostbyte.app import create_app

from conftest import make_program
from test_downloads import VIDEO, FakeDownload, FakeFfmpeg, album_plan, fake_downloads, make_plan  # noqa: F401


def check(plan: plans.DownloadPlan, root: Path) -> list[dict]:
    checked, items = plans.check(plan, root)
    return library.check(checked, items)


@pytest.mark.parametrize(
    ("changes", "ext"),
    [
        ({"kind": "video", "container": "mkv"}, "mkv"),
        ({"kind": "video", "exact": "137"}, "mp4"),  # remuxed into the chosen file type
        ({"kind": "audio", "sound": "flac"}, "flac"),
        ({"kind": "audio", "exact": "251"}, None),  # kept as it comes
    ],
)
def test_the_saved_files_extension(changes: dict, ext: str | None):
    assert library.extension(make_plan(**changes)) == ext


def test_nothing_in_the_way_and_nothing_saved_before(tmp_path: Path):
    assert check(make_plan(), tmp_path) == []
    assert not library.db_path().exists()  # looking makes no empty record


def test_a_file_that_is_already_there_gets_a_free_name_to_keep_both(tmp_path: Path):
    (tmp_path / "sintel.MP4").write_bytes(b"old")  # Windows names ignore case
    (tmp_path / "Sintel (2).mp4").write_bytes(b"older")
    (tmp_path / "Sintel.mkv").write_bytes(b"another type: not in the way")
    [answer] = check(make_plan(), tmp_path)
    assert answer == {
        "item": 0,
        "chapter": None,
        "title": "Sintel",
        "file": "sintel.MP4",
        "there": True,
        "free_name": "Sintel (3)",
        "earlier": [],
    }
    assert check(make_plan(container="mkv"), tmp_path)[0]["file"] == "Sintel.mkv"
    assert check(make_plan(container="webm"), tmp_path) == []


def test_a_free_name_is_not_one_another_file_of_the_plan_takes(tmp_path: Path):
    (tmp_path / "Song.mp3").write_bytes(b"old")
    plan = make_plan(
        kind="audio",
        items=[
            {"url": VIDEO, "title": "Song", "name": "Song"},
            {"url": VIDEO + "2", "title": "Song again", "name": "Song (2)"},
        ],
    )
    [answer] = check(plan, tmp_path)
    assert answer["free_name"] == "Song (3)"


def test_with_an_exact_sound_any_file_type_is_in_the_way_but_unfinished_ones_are_not(tmp_path: Path):
    plan = make_plan(kind="audio", exact="251")
    (tmp_path / "Sintel.webm.part").write_bytes(b"half")
    (tmp_path / ".Sintel.frostbyte-part.webm").write_bytes(b"half")
    assert check(plan, tmp_path) == []
    (tmp_path / "Sintel.opus").write_bytes(b"done")
    assert check(plan, tmp_path)[0]["file"] == "Sintel.opus"


def test_chapters_are_checked_one_by_one(tmp_path: Path):
    folder = tmp_path / "Mara Lindqvist Trio" / "Harbor Lights"
    folder.mkdir(parents=True)
    (folder / "02 - Who Knows.mp3").write_bytes(b"old")
    [answer] = check(album_plan(), tmp_path)
    assert (answer["item"], answer["chapter"], answer["title"]) == (0, 1, "Who Knows?")
    assert answer["file"] == "Mara Lindqvist Trio/Harbor Lights/02 - Who Knows.mp3"
    assert answer["free_name"] == "02 - Who Knows (2)"


def test_links_saved_before_are_found_when_saved_elsewhere_but_not_once_deleted(tmp_path: Path):
    elsewhere = tmp_path / "Old music" / "Sintel.mp3"
    elsewhere.parent.mkdir()
    elsewhere.write_bytes(b"old")
    library.record([(elsewhere, None)], VIDEO, "Sintel", "Audio · MP3")
    library.record([(tmp_path / "Gone.mp3", None)], VIDEO, "Sintel", "Audio · MP3")
    library.record([(tmp_path / "Chapter.mp3", 30.0)], VIDEO, "Sintel", "Audio · MP3")  # a chapter: another file
    [answer] = check(make_plan(kind="audio"), tmp_path)
    assert answer["there"] is False and answer["free_name"] is None
    assert answer["file"] == "Sintel.mp3"
    assert [Path(e["file"]).name for e in answer["earlier"]] == ["Sintel.mp3"]  # Gone.mp3 is not there any more
    assert library.count() == 3  # the record keeps it, for Saved files

    # Once that file is deleted too, the link is not "saved before" at all.
    elsewhere.unlink()
    assert check(make_plan(kind="audio"), tmp_path) == []


def test_recording_the_same_file_again_keeps_one_entry(tmp_path: Path):
    library.record([(tmp_path / "Sintel.mp4", None)], VIDEO, "Sintel", "Video")
    library.record([(tmp_path / "SINTEL.mp4", None)], VIDEO, "Sintel", "Video")
    assert library.count() == 1


# --- The queue never overwrites without Replace ------------------------------


def test_a_file_that_turned_up_since_stops_the_download_before_it_runs(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.add(*plans.check(make_plan(), tmp_path))
    (tmp_path / "Sintel.mp4").write_bytes(b"precious")
    queue.run_one(queue._jobs[0])
    failed = queue.snapshot()[0]
    assert failed["state"] == "failed"
    assert failed["problem"]["what"] == errors.ALREADY_THERE.what
    assert failed["problem"]["details"] == str(tmp_path / "Sintel.mp4")
    assert FakeDownload.commands == []  # yt-dlp never ran
    assert (tmp_path / "Sintel.mp4").read_bytes() == b"precious"


def test_replace_lets_yt_dlp_overwrite_and_the_file_is_recorded(tmp_path: Path, fake_downloads):
    (tmp_path / "Sintel.mp4").write_bytes(b"old")
    plan = make_plan()
    plan.items[0].replace = True
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.add(*plans.check(plan, tmp_path))
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4"), "write": b"new"}
    queue.run_one(queue._jobs[0])
    assert queue.snapshot()[0]["state"] == "done"
    assert "--force-overwrites" in FakeDownload.commands[0]
    assert "--no-overwrites" not in FakeDownload.commands[0]
    [answer] = check(make_plan(), tmp_path)
    assert answer["there"] is True
    assert answer["earlier"][0]["file"] == str(tmp_path / "Sintel.mp4")


def test_without_replace_yt_dlp_is_told_not_to_overwrite(tmp_path: Path):
    checked, items = plans.check(make_plan(), tmp_path)
    command = ytdlp_command(checked, items[0])
    assert "--no-overwrites" in command and "--force-overwrites" not in command


def ytdlp_command(plan: plans.DownloadPlan, item: plans.Checked) -> list[str]:
    from frostbyte import ytdlp

    return ytdlp.download_command(Path("yt-dlp"), None, plan, item)


def test_a_split_album_is_stopped_only_by_chapters_without_replace(tmp_path: Path, fake_downloads, monkeypatch):
    from frostbyte import media

    make_program(tools.app_path(tools.FFMPEG))
    monkeypatch.setattr(media.subprocess, "run", FakeFfmpeg())
    folder = tmp_path / "Mara Lindqvist Trio" / "Harbor Lights"
    folder.mkdir(parents=True)
    (folder / "01 - Low Tide.mp3").write_bytes(b"old")

    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.add(*plans.check(album_plan(), tmp_path))
    queue.run_one(queue._jobs[0])
    assert queue.snapshot()[0]["problem"]["what"] == errors.ALREADY_THERE.what

    plan = album_plan()
    plan.items[0].chapters[0].replace = True
    queue.add(*plans.check(plan, tmp_path))
    job = queue._jobs[1]
    source = tmp_path / jobs.WORK_FOLDER / job.id / "source.mp3"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"whole album")
    FakeDownload.outcome = {"file": str(source)}
    queue.run_one(job)
    assert queue.snapshot()[1]["state"] == "done"
    # Each chapter is recorded on its own.
    earlier = check(album_plan(), tmp_path)
    assert [(a["chapter"], len(a["earlier"])) for a in earlier] == [(0, 1), (1, 1)]


def test_the_check_through_the_api(tmp_path: Path, fake_downloads, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(plans.paths, "default_save_folder", lambda: tmp_path / "Downloads")
    (tmp_path / "Downloads").mkdir()
    (tmp_path / "Downloads" / "Sintel.mp4").write_bytes(b"old")
    client = TestClient(
        create_app(web_dir=tmp_path / "no-web", queue=jobs.Queue(runner=FakeDownload, autostart=False)),
        base_url="http://localhost",
    )
    answer = client.post("/api/downloads/check", json=make_plan().model_dump())
    assert answer.status_code == 200
    assert answer.json()["files"][0]["free_name"] == "Sintel (2)"
    bad = client.post("/api/downloads/check", json=make_plan(items=[]).model_dump())
    assert bad.status_code == 422

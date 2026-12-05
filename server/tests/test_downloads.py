"""Tests for downloading: checking a plan, the yt-dlp command, reading progress, and the queue."""

from __future__ import annotations

import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import make_program
from frostbyte import errors, jobs, plan as plans, store, tools, ytdlp
from frostbyte.app import create_app

VIDEO = "https://www.youtube.com/watch?v=eRsGyueVLvQ"


def make_plan(**changes) -> plans.DownloadPlan:
    data = {
        "kind": "video",
        "items": [{"url": VIDEO, "title": "Sintel", "folders": [], "name": "Sintel"}],
    }
    data.update(changes)
    return plans.DownloadPlan(**data)


# --- Checking a plan --------------------------------------------------------


def test_a_good_plan_is_checked_into_targets(tmp_path: Path):
    plan = make_plan(items=[{"url": VIDEO, "title": "Sintel", "folders": ["Blender", "Films"], "name": "Sintel (2010)"}])
    _, items = plans.check(plan, tmp_path)
    assert items[0].target == tmp_path.resolve() / "Blender" / "Films" / "Sintel (2010)"
    assert items[0].url == VIDEO


@pytest.mark.parametrize(
    ("name", "why"),
    [
        ("", "is empty"),
        (" Sintel", "starts or ends with a space"),
        ("Sintel.", "ends with a full stop"),
        ("What? Why", "characters Windows does not allow"),
        ("a/b", "characters Windows does not allow"),
        ("..", "full stop"),
        ("CON", "Windows keeps for itself"),
        ("x" * 181, "longer than 180"),
    ],
)
def test_unsafe_names_are_refused_not_changed(tmp_path: Path, name: str, why: str):
    with pytest.raises(plans.PlanProblem) as caught:
        plans.check(make_plan(items=[{"url": VIDEO, "title": "T", "name": name}]), tmp_path)
    assert why in caught.value.message


def test_folders_cannot_climb_out_of_the_save_location(tmp_path: Path):
    plan = make_plan(items=[{"url": VIDEO, "title": "T", "folders": [".."], "name": "x"}])
    with pytest.raises(plans.PlanProblem):
        plans.check(plan, tmp_path)


def test_two_videos_with_the_same_name_are_refused(tmp_path: Path):
    plan = make_plan(
        items=[
            {"url": VIDEO, "title": "First", "name": "Same"},
            {"url": VIDEO + "x", "title": "Second", "name": "same"},  # Windows ignores case
        ]
    )
    with pytest.raises(plans.PlanProblem) as caught:
        plans.check(plan, tmp_path)
    assert '"Second" and "First" would get the same name' in caught.value.message


@pytest.mark.parametrize(
    "changes",
    [
        {"items": []},
        {"exact": "137; rm -rf"},
        {"extras": {"subtitles": True, "subtitle_languages": ["en,--exec"]}},
        {"extras": {"sponsors": True, "sponsor_segments": ["everything"]}},
        {"items": [{"url": "not a link", "title": "T", "name": "T"}]},
    ],
)
def test_bad_plans_are_refused(tmp_path: Path, changes: dict):
    with pytest.raises(plans.PlanProblem):
        plans.check(make_plan(**changes), tmp_path)


def test_extras_that_cannot_apply_are_switched_off(tmp_path: Path):
    webm, _ = plans.check(make_plan(container="webm", extras={"cover": True}), tmp_path)
    assert webm.extras.cover is False
    audio, _ = plans.check(make_plan(kind="audio", extras={"subtitles": True, "subtitle_languages": ["en"]}), tmp_path)
    assert audio.extras.subtitles is False
    no_segments, _ = plans.check(make_plan(extras={"sponsors": True, "sponsor_segments": []}), tmp_path)
    assert no_segments.extras.sponsors is False


@pytest.mark.parametrize(
    ("changes", "line"),
    [
        ({}, "Video · Best quality · MP4"),
        ({"quality": "720", "container": "mkv"}, "Video · 720p · MKV"),
        ({"exact": "137"}, "Video · exact format 137 · MP4"),
        ({"kind": "audio", "sound": "flac"}, "Audio · FLAC"),
    ],
)
def test_describe(changes: dict, line: str):
    assert plans.describe(make_plan(**changes)) == line


# --- The command ------------------------------------------------------------


def command_for(tmp_path: Path, **changes) -> list[str]:
    plan, items = plans.check(make_plan(**changes), tmp_path)
    return ytdlp.download_command(Path("yt-dlp.exe"), Path("C:/tools/ffmpeg/ffmpeg.exe"), plan, items[0])


def option(command: list[str], name: str) -> str | None:
    return command[command.index(name) + 1] if name in command else None


def test_video_command(tmp_path: Path):
    command = command_for(tmp_path, quality="720")
    assert command[-2:] == ["--", VIDEO]
    assert "--ignore-config" in command and "--no-playlist" in command
    assert option(command, "-f") == "bv*+ba/b"
    assert option(command, "-S") == "res:720,fps,vcodec:h264,acodec:m4a"
    assert option(command, "--merge-output-format") == "mp4"
    assert option(command, "--remux-video") == "mp4"
    assert option(command, "--ffmpeg-location") == str(Path("C:/tools/ffmpeg"))
    assert option(command, "-P") == str(tmp_path.resolve())
    assert option(command, "-o") == "Sintel.%(ext)s"
    # Default extras: details, cover and chapters.
    assert "--embed-metadata" in command and "--embed-thumbnail" in command and "--embed-chapters" in command
    assert "--embed-subs" not in command and "--sponsorblock-remove" not in command


def test_webm_asks_for_webm_streams(tmp_path: Path):
    command = command_for(tmp_path, container="webm")
    assert option(command, "-f").startswith("bv*[ext=webm]+ba[ext=webm]")
    assert option(command, "-S") == "res,fps"
    assert "--embed-thumbnail" not in command


def test_exact_video_format_adds_sound_only_when_it_has_none(tmp_path: Path):
    assert option(command_for(tmp_path, exact="137"), "-f") == "137[acodec=none]+ba/137"


@pytest.mark.parametrize(
    ("sound", "quality"),
    [("mp3", "2"), ("m4a", "160K"), ("opus", "128K"), ("flac", None)],
)
def test_audio_command(tmp_path: Path, sound: str, quality: str | None):
    command = command_for(tmp_path, kind="audio", sound=sound)
    assert option(command, "-f") == "ba/b"
    assert "-x" in command
    assert option(command, "--audio-format") == sound
    assert option(command, "--audio-quality") == quality
    assert "--merge-output-format" not in command


def test_exact_audio_format_is_not_converted(tmp_path: Path):
    command = command_for(tmp_path, kind="audio", exact="251")
    assert option(command, "-f") == "251"
    assert "-x" in command and "--audio-format" not in command


def test_every_extra(tmp_path: Path):
    command = command_for(
        tmp_path,
        extras={
            "details": False,
            "cover": False,
            "subtitles": True,
            "subtitle_languages": ["en", "fr-4FRWk5BldbA"],
            "chapters": False,
            "sponsors": True,
            "sponsor_segments": ["sponsor", "selfpromo"],
        },
    )
    assert "--embed-metadata" not in command and "--embed-thumbnail" not in command
    assert option(command, "--sub-langs") == "en,fr-4FRWk5BldbA"
    assert "--no-embed-chapters" in command
    assert option(command, "--sponsorblock-remove") == "sponsor,selfpromo"


def test_percent_signs_in_names_are_kept_literally(tmp_path: Path):
    command = command_for(tmp_path, items=[{"url": VIDEO, "title": "T", "folders": ["100% Jazz"], "name": "50% off"}])
    assert option(command, "-o") == "100%% Jazz/50%% off.%(ext)s"


def test_readable_command_quotes_what_needs_it():
    text = ytdlp.readable_command(["C:/x/yt-dlp.exe", "-f", "bv*+ba/b", "-o", "My video.%(ext)s", "--", VIDEO])
    assert text == f'yt-dlp -f "bv*+ba/b" -o "My video.%(ext)s" -- "{VIDEO}"'  # "?" and "&" in links need quotes


# --- Reading progress -------------------------------------------------------

# Real yt-dlp output for Sintel at 480p with subtitles, trimmed.
SINTEL_OUTPUT = """\
FBDL downloading|1024|NA|NA|NA|NA|NA|NA
FBDL finished|1480|1480|NA|17628.3|NA|NA|NA
FBSIZE 48936589
FBDL downloading|17281512|34563025|NA|28333614.5|1|avc1.4D401E|none
FBDL finished|34563025|34563025|NA|28333614.5|NA|avc1.4D401E|none
FBDL downloading|7186782|14373564|NA|27100647.1|0|none|mp4a.40.2
FBDL finished|14373564|14373564|NA|27100647.1|NA|none|mp4a.40.2
FBPP started|Merger
FBPP finished|Merger
FBPP started|EmbedThumbnail
FBPP finished|EmbedThumbnail
FBFILE C:\\Users\\me\\Downloads\\Sintel.mp4
"""


def test_progress_reader_follows_both_streams():
    reader = ytdlp.ProgressReader()
    seen = []
    for line in SINTEL_OUTPUT.splitlines():
        if reader.feed(line):
            p = reader.progress
            seen.append((p.phase, round(p.percent), p.step))
    # The subtitle download does not move the bar. The picture is about 71% of
    # the total, so halfway through it is about 35%.
    assert seen[0] == ("downloading", 35, None)
    assert seen[1] == ("downloading", 71, None)
    assert seen[2] == ("downloading", 85, None)
    assert seen[3] == ("downloading", 99, None)  # never 100 until the file is finished
    assert ("finishing", 99, "Merger") in seen
    assert reader.progress.file == "C:\\Users\\me\\Downloads\\Sintel.mp4"
    assert reader.progress.errors == []


def test_progress_reader_treats_steps_before_downloading_as_starting():
    reader = ytdlp.ProgressReader()
    assert reader.feed("FBPP started|SponsorBlock") is False
    assert reader.progress.phase == "starting"
    reader.feed("FBDL downloading|500|1000|NA|100|5|none|opus")
    assert (reader.progress.phase, reader.progress.step) == ("downloading", None)
    reader.feed("FBPP started|ExtractAudio")
    assert (reader.progress.phase, reader.progress.step) == ("finishing", "ExtractAudio")


def test_progress_reader_keeps_errors_and_recent_lines():
    reader = ytdlp.ProgressReader()
    reader.feed("WARNING: [youtube] something minor")
    reader.feed("ERROR: [youtube] abc: Video unavailable")
    assert reader.progress.errors == ["ERROR: [youtube] abc: Video unavailable"]
    assert reader.progress.log[-1] == "ERROR: [youtube] abc: Video unavailable"


# --- Download errors --------------------------------------------------------


@pytest.mark.parametrize(
    ("line", "what", "retry"),
    [
        ("ERROR: [Errno 28] No space left on device", "The disk is full", True),
        ("ERROR: unable to open for writing: [Errno 13] Permission denied", "FrostByte could not write to the save folder", True),
        ("ERROR: [youtube] abc: Requested format is not available", "That format is no longer offered", False),
        ("ERROR: unable to download video data: HTTP Error 403: Forbidden", "The site refused the download", True),
        ("ERROR: unable to download video data: <urlopen error [Errno 11001] getaddrinfo failed>", "The connection dropped", True),
        ("ERROR: Postprocessing: Conversion failed!", "The file downloaded, but could not be finished", True),
        ("ERROR: [youtube] abc: Private video. Sign in if you've been granted access", "This is private", False),
        ("ERROR: something new", "The download stopped", True),
    ],
)
def test_download_error_wording(line: str, what: str, retry: bool):
    problem = errors.from_download([line])
    assert problem.what == what
    assert problem.retry is retry
    assert problem.details == line


# --- The queue --------------------------------------------------------------


class FakeDownload:
    """Stands in for a yt-dlp run: plays back progress and ends as told."""

    outcome: dict = {}
    commands: list[list[str]] = []

    def __init__(self, command: list[str]) -> None:
        FakeDownload.commands.append(command)
        self.cancelled = False

    def run(self, on_progress) -> ytdlp.Progress:
        progress = ytdlp.Progress(phase="downloading", percent=50.0)
        on_progress(progress)
        progress.errors = list(FakeDownload.outcome.get("errors", []))
        progress.file = FakeDownload.outcome.get("file")
        return progress

    def cancel(self) -> None:
        self.cancelled = True


@pytest.fixture
def fake_downloads(tmp_path: Path):
    make_program(tools.app_path(tools.YTDLP))
    FakeDownload.commands = []
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4")}
    return FakeDownload


def queued(tmp_path: Path, queue: jobs.Queue, **changes) -> list[dict]:
    plan, items = plans.check(make_plan(**changes), tmp_path)
    return queue.add(plan, items)


def test_a_download_runs_and_is_saved_to_the_list(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    added = queued(tmp_path, queue)
    assert added[0]["state"] == "waiting"
    assert added[0]["what"] == "Video · Best quality · MP4"

    queue.run_one(queue._jobs[0])
    done = queue.snapshot()[0]
    assert done["state"] == "done"
    assert done["percent"] == 100
    assert done["file"] == str(tmp_path / "Sintel.mp4")
    assert FakeDownload.commands[0][-1] == VIDEO
    assert store.load_downloads()[0]["state"] == "done"


def test_a_failed_download_explains_itself_and_can_be_retried(tmp_path: Path, fake_downloads):
    FakeDownload.outcome = {"errors": ["ERROR: unable to download video data: getaddrinfo failed"]}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    job_id = queued(tmp_path, queue)[0]["id"]
    queue.run_one(queue._jobs[0])
    failed = queue.snapshot()[0]
    assert failed["state"] == "failed"
    assert failed["problem"]["what"] == "The connection dropped"
    assert failed["problem"]["retry"] is True
    assert queue.failed_count() == 1

    assert queue.retry(job_id)
    assert queue.snapshot()[0]["state"] == "waiting"
    assert queue.snapshot()[0]["problem"] is None
    assert not queue.retry(job_id)  # only failed downloads can be retried


def test_downloads_unfinished_when_frostbyte_stopped_come_back_as_failed(tmp_path: Path, fake_downloads):
    first = jobs.Queue(runner=FakeDownload, autostart=False)
    queued(tmp_path, first)
    second = jobs.Queue(runner=FakeDownload, autostart=False)
    job = second.snapshot()[0]
    assert job["state"] == "failed"
    assert job["problem"]["what"] == errors.CLOSED_DURING_DOWNLOAD.what


def test_remove(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    job_id = queued(tmp_path, queue)[0]["id"]
    assert queue.remove(job_id)
    assert queue.snapshot() == []
    assert not queue.remove(job_id)


def test_without_yt_dlp_the_download_fails_plainly(tmp_path: Path):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queued(tmp_path, queue)
    queue.run_one(queue._jobs[0])
    assert queue.snapshot()[0]["problem"]["what"] == errors.NO_YTDLP.what


def test_the_worker_runs_downloads_in_the_background(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload)
    queued(tmp_path, queue)
    deadline = time.monotonic() + 5
    while queue.snapshot()[0]["state"] != "done" and time.monotonic() < deadline:
        time.sleep(0.02)
    assert queue.snapshot()[0]["state"] == "done"


# --- The endpoints ----------------------------------------------------------


@pytest.fixture
def client(tmp_path: Path, fake_downloads, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(plans.paths, "default_save_folder", lambda: tmp_path / "Downloads")
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    return TestClient(create_app(web_dir=tmp_path / "no-web", queue=queue), base_url="http://localhost")


def plan_json(**changes) -> dict:
    return make_plan(**changes).model_dump()


def test_start_list_retry_and_remove_through_the_api(client: TestClient):
    response = client.post("/api/downloads", json=plan_json())
    assert response.status_code == 202
    job_id = response.json()["added"][0]["id"]
    assert client.get("/api/downloads").json()["downloads"][0]["id"] == job_id
    assert client.post(f"/api/downloads/{job_id}/retry").status_code == 404  # not failed
    assert client.delete(f"/api/downloads/{job_id}").status_code == 200
    assert client.get("/api/downloads").json()["downloads"] == []
    assert client.delete(f"/api/downloads/{job_id}").status_code == 404


def test_a_bad_plan_is_refused_with_a_plain_message(client: TestClient):
    response = client.post("/api/downloads", json=plan_json(items=[{"url": VIDEO, "title": "T", "name": "a:b"}]))
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["what"] == "FrostByte cannot start this download"
    assert "characters Windows does not allow" in detail["todo"]


def test_command_preview(client: TestClient):
    body = client.post("/api/downloads/command", json=plan_json(kind="audio", sound="opus")).json()
    assert body["videos"] == 1
    assert body["command"].startswith("yt-dlp --ignore-config")
    assert "--audio-format opus" in body["command"]
    assert body["command"].endswith(f'-- "{VIDEO}"')
    # Only what matters to a person: none of FrostByte's progress plumbing.
    assert "FBDL" not in body["command"]
    assert "--print" not in body["command"]
    assert "--ffmpeg-location" not in body["command"]

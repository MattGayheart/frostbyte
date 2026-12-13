"""Tests for downloading: checking a plan, the yt-dlp command, reading progress, and the queue."""

from __future__ import annotations

import os
import sys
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


def test_the_command_signs_in_through_the_chosen_browser(tmp_path: Path):
    assert "--cookies-from-browser" not in command_for(tmp_path)
    plan, items = plans.check(make_plan(), tmp_path)
    command = ytdlp.download_command(Path("yt-dlp.exe"), None, plan, items[0], browser="firefox")
    assert option(command, "--cookies-from-browser") == "firefox"
    readable = ytdlp.download_command(Path("yt-dlp.exe"), None, plan, items[0], for_people=True, browser="firefox")
    assert option(readable, "--cookies-from-browser") == "firefox"


def test_the_command_runs_javascript_with_frostbytes_deno(tmp_path: Path):
    assert "--js-runtimes" not in command_for(tmp_path)
    plan, items = plans.check(make_plan(), tmp_path)
    deno = Path("C:/tools/deno.exe")
    command = ytdlp.download_command(Path("yt-dlp.exe"), None, plan, items[0], deno=deno)
    assert option(command, "--js-runtimes") == f"deno:{deno}"
    assert command.index("--js-runtimes") < command.index("--")
    # Like ffmpeg's location, it is only for FrostByte's own runs.
    readable = ytdlp.download_command(Path("yt-dlp.exe"), None, plan, items[0], for_people=True, deno=deno)
    assert "--js-runtimes" not in readable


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


def test_ffmpeg_says_how_far_it_has_converted_only_when_it_converts(tmp_path: Path):
    where = Path("C:/Users/Me Too/AppData/Local/Temp/frostbyte-abc.progress")

    def converting(**changes) -> str | None:
        plan, items = plans.check(make_plan(**changes), tmp_path)
        command = ytdlp.download_command(Path("yt-dlp.exe"), Path("C:/ffmpeg/ffmpeg.exe"), plan, items[0], converting=where)
        return option(command, "--postprocessor-args")

    assert converting(kind="audio", sound="mp3") == (
        'ExtractAudio+ffmpeg_i:-progress "file:C:/Users/Me Too/AppData/Local/Temp/frostbyte-abc.progress" -stats_period 0.5'
    )
    assert converting(kind="audio", exact="251") is None  # saved as it is: nothing to convert
    assert converting(kind="video") is None
    plan, items = plans.check(make_plan(kind="audio"), tmp_path)
    shown = ytdlp.download_command(Path("yt-dlp.exe"), None, plan, items[0], converting=where, for_people=True)
    assert "--postprocessor-args" not in shown  # "Show the yt-dlp command" leaves it out


FFMPEG_PROGRESS = """bitrate= 190.2kbits/s
out_time_us=1800000000
out_time=00:30:00.000000
speed=18.3x
progress=continue
bitrate= 189.9kbits/s
out_time_us=3600000000
out_time=01:00:00.000000
speed=  20x
progress=continue
"""


def test_converting_progress_is_read_from_what_ffmpeg_writes():
    assert ytdlp.converted_so_far(FFMPEG_PROGRESS) == (3600.0, 20.0)
    # An hour of a four-hour episode, converting 20 times faster than it plays: 3 hours left take 9 minutes.
    assert ytdlp.converting_progress(FFMPEG_PROGRESS, 4 * 3600) == (25.0, 540.0)
    assert ytdlp.converting_progress("", 4 * 3600) is None  # ffmpeg has not said yet
    assert ytdlp.converting_progress(FFMPEG_PROGRESS, None) is None  # the length is not known
    assert ytdlp.converting_progress(FFMPEG_PROGRESS, 3000)[0] == 99.0  # never 100 until it is done


def test_the_progress_reader_knows_how_long_the_video_is():
    reader = ytdlp.ProgressReader()
    reader.feed("FBSIZE 215000000|NA|NA|14400.5")
    assert reader.length == 14400.5
    part = ytdlp.ProgressReader()
    part.feed("FBSIZE 1000|60.0|120.0|14400")
    assert part.length == 60.0
    # A new step starts without the last one's percentage.
    reader.feed("FBDL finished|1|1|NA|NA|NA|none|opus|webm")
    reader.progress.step_percent, reader.progress.step_eta = 40.0, 300.0
    reader.feed("FBPP started|MoveFiles")
    assert (reader.progress.step, reader.progress.step_percent, reader.progress.step_eta) == ("MoveFiles", None, None)


def test_a_download_reports_how_far_the_sound_has_been_converted(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(ytdlp, "CONVERTING_EVERY", 0.05)
    progress_file = tmp_path / "frostbyte-x.progress"
    # Stands in for yt-dlp: downloads, starts converting, and ffmpeg writes where it is.
    script = f"""
import time, pathlib
print("FBSIZE 1000|NA|NA|1000", flush=True)
print("FBDL finished|1000|1000|NA|NA|NA|none|opus|webm", flush=True)
print("FBPP started|ExtractAudio", flush=True)
pathlib.Path({str(progress_file)!r}).write_text("out_time_us=250000000 speed=5x progress=continue".replace(" ", chr(10)))
time.sleep(1.0)
print("FBPP finished|ExtractAudio", flush=True)
"""
    download = ytdlp.Download([sys.executable, "-c", script])
    download.converting = progress_file
    seen: list[tuple] = []
    download.run(lambda p: seen.append((p.step, p.step_percent, p.step_eta)))
    assert ("ExtractAudio", 25.0, 150.0) in seen
    assert not progress_file.exists()  # tidied away


def test_only_a_download_converting_its_sound_shows_how_far_along_it_is():
    job = jobs.Job(id="a", title="A", what="Audio · MP3", url=VIDEO, target="x", save_root="y", plan={})
    job.step_percent, job.step_eta = 25.04, 539.6
    job.state, job.step = "finishing", "ExtractAudio"
    assert (job.public()["step_percent"], job.public()["step_eta"]) == (25.0, 540)
    job.step = "Metadata"
    assert (job.public()["step_percent"], job.public()["step_eta"]) == (None, None)
    assert "step_percent" not in job.saved()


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
FBDL downloading|1024|NA|NA|NA|NA|NA|NA|vtt
FBDL finished|1480|1480|NA|17628.3|NA|NA|NA|vtt
FBSIZE 48936589
FBDL downloading|17281512|34563025|NA|28333614.5|1|avc1.4D401E|none|mp4
FBDL finished|34563025|34563025|NA|28333614.5|NA|avc1.4D401E|none|mp4
FBDL downloading|7186782|14373564|NA|27100647.1|0|none|mp4a.40.2|m4a
FBDL finished|14373564|14373564|NA|27100647.1|NA|none|mp4a.40.2|m4a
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
    # yt-dlp says the size of picture and sound together before it starts.
    assert seen[0] == ("starting", 0, None)
    assert reader.progress.size == 48936589
    # The subtitle download does not move the bar. The picture is about 71% of
    # the total, so halfway through it is about 35%.
    assert seen[1] == ("downloading", 35, None)
    assert seen[2] == ("downloading", 71, None)
    assert seen[3] == ("downloading", 85, None)
    assert seen[4] == ("downloading", 99, None)  # never 100 until the file is finished
    assert ("finishing", 99, "Merger") in seen
    assert reader.progress.file == "C:\\Users\\me\\Downloads\\Sintel.mp4"
    assert reader.progress.errors == []


def test_progress_reader_follows_a_video_with_no_codec():
    # The Internet Archive gives no codec for its videos; the file type says it is one.
    reader = ytdlp.ProgressReader()
    reader.feed("FBSIZE 332243668")
    assert reader.feed("FBDL downloading|125462478|332243668|NA|17350443.9|12|NA|NA|avi") is True
    assert (reader.progress.phase, round(reader.progress.percent)) == ("downloading", 38)
    assert reader.progress.speed == 17350443.9
    # A line with nothing to go by, as older yt-dlp lines were, is still left out.
    assert reader.feed("FBDL downloading|1024|NA|NA|NA|NA|NA|NA") is False
    assert reader.feed("FBDL downloading|1024|NA|NA|NA|NA|NA|NA|NA") is False
    assert reader.feed("FBDL downloading|1024|2048|NA|NA|NA|NA|NA|srt") is False


def test_progress_reader_counts_only_the_part_of_a_video_being_saved():
    reader = ytdlp.ProgressReader()
    reader.feed("FBSIZE 332243668|60|70|596.46")  # 10 seconds of a 596-second video
    assert round(reader.progress.size) == round(332243668 * 10 / 596.46)
    reader.feed("FBDL downloading|2785000|NA|NA|500000|NA|NA|NA|mp4")
    assert round(reader.progress.percent) == 50
    whole = ytdlp.ProgressReader()
    whole.feed("FBSIZE 332243668|NA|NA|596.46")
    assert whole.progress.size == 332243668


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
        ("ERROR: [Errno 28] No space left on device", "The drive is full", True),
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
        progress.printed = dict(FakeDownload.outcome.get("printed", {}))
        if "write" in FakeDownload.outcome:
            # yt-dlp saving the file, for tests that need it to be there afterwards.
            Path(progress.file).write_bytes(FakeDownload.outcome["write"])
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


def test_the_videos_of_one_download_share_a_batch_under_its_title(tmp_path: Path):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    two = [
        {"url": VIDEO, "title": "Sintel", "folders": [], "name": "Sintel"},
        {"url": VIDEO + "&2", "title": "Tears of Steel", "folders": [], "name": "Tears of Steel"},
    ]
    first = queued(tmp_path, queue, items=two, title="Open Movies")
    later = queued(tmp_path, queue, items=[{"url": VIDEO, "title": "Sintel", "folders": ["again"], "name": "Sintel"}])
    assert first[0]["batch"] == first[1]["batch"] != later[0]["batch"]
    assert [j["batch_title"] for j in first + later] == ["Open Movies", "Open Movies", ""]
    assert "title" not in queue._jobs[0].plan  # the plan kept for running has no use for it
    # A download saved before batches stands alone.
    old = {k: v for k, v in queue._jobs[0].saved().items() if k not in ("batch", "batch_title")}
    assert jobs.Job(**old).public()["batch"] == old["id"]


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


def test_a_download_shows_its_size_about_then_exact(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    added = queued(tmp_path, queue, items=[{"url": VIDEO, "title": "Sintel", "name": "Sintel", "size": 52_000_000}])
    assert (added[0]["size"], added[0]["size_exact"]) == (52_000_000, False)

    sizes = []

    class Sized(FakeDownload):
        def run(self, on_progress) -> ytdlp.Progress:
            progress = ytdlp.Progress(phase="starting", size=48_936_589)
            on_progress(progress)
            sizes.append(queue.snapshot()[0]["size"])
            return super().run(on_progress)

    queue._runner = Sized
    queue.run_one(queue._jobs[0])
    done = queue.snapshot()[0]
    assert sizes == [48_936_589]
    assert (done["size"], done["size_exact"]) == (48_936_589, True)
    assert store.load_downloads()[0]["size"] == 48_936_589

    # A download with nothing to go by says so.
    unknown = queued(tmp_path, queue, items=[{"url": VIDEO, "title": "Other", "name": "Other"}])
    assert (unknown[0]["size"], unknown[0]["size_exact"]) == (None, False)


def test_a_saved_download_shows_the_size_of_what_was_saved(tmp_path: Path, fake_downloads):
    # yt-dlp said 332 MB for the video, but only its sound was kept.
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp3"), "write": b"x" * 1234}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queued(tmp_path, queue, items=[{"url": VIDEO, "title": "Sintel", "name": "Sintel", "size": 14_000_000}])

    class Sized(FakeDownload):
        def run(self, on_progress) -> ytdlp.Progress:
            on_progress(ytdlp.Progress(phase="starting", size=332_243_668))
            return super().run(on_progress)

    queue._runner = Sized
    queue.run_one(queue._jobs[0])
    done = queue.snapshot()[0]
    assert done["state"] == "done"
    assert (done["size"], done["size_exact"]) == (1234, True)


def test_downloads_sign_in_through_the_chosen_browser(tmp_path: Path, fake_downloads):
    store.save_settings({"signin_browser": "firefox"})
    FakeDownload.outcome = {"errors": ["ERROR: [youtube] abc: Sign in to confirm your age. This video may be inappropriate for some users."]}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queued(tmp_path, queue)
    queue.run_one(queue._jobs[0])
    assert option(FakeDownload.commands[0], "--cookies-from-browser") == "firefox"
    failed = queue.snapshot()[0]
    assert failed["problem"]["what"] == "This video is age-restricted"
    assert "Sign in to the site in Firefox" in failed["problem"]["todo"]


def test_a_failed_download_explains_itself_and_can_be_retried(tmp_path: Path, fake_downloads):
    FakeDownload.outcome = {"errors": ["ERROR: unable to download video data: HTTP Error 403: Forbidden"]}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    job_id = queued(tmp_path, queue)[0]["id"]
    queue.run_one(queue._jobs[0])
    failed = queue.snapshot()[0]
    assert failed["state"] == "failed"
    assert failed["problem"]["what"] == "The site refused the download"
    assert failed["problem"]["retry"] is True
    assert queue.failed_count() == 1

    assert queue.retry(job_id)
    assert queue.snapshot()[0]["state"] == "waiting"
    assert queue.snapshot()[0]["problem"] is None
    assert not queue.retry(job_id)  # only failed downloads can be retried


class Clock:
    """Time that only moves when a test says so."""

    def __init__(self) -> None:
        self.now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


def paused_queue(tmp_path: Path, error: str, count: int = 1) -> tuple[jobs.Queue, Clock]:
    FakeDownload.outcome = {"errors": [error]}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    clock = Clock()
    queue._clock = clock
    for number in range(count):
        queued(tmp_path, queue, items=[plans.PlanItem(url=f"{VIDEO}{number}", title=f"Video {number}", name=f"Video {number}")])
    return queue, clock


@pytest.mark.parametrize(
    ("error", "waits"),
    [
        ("ERROR: unable to download video data: HTTP Error 429: Too Many Requests", jobs.RETRY_WAITS["slow"]),
        ("ERROR: unable to download video data: getaddrinfo failed", jobs.RETRY_WAITS["offline"]),
    ],
)
def test_a_site_that_says_slow_down_or_cannot_be_reached_is_tried_again_after_a_wait(
    tmp_path: Path, fake_downloads, error: str, waits: tuple[float, ...]
):
    queue, clock = paused_queue(tmp_path, error)
    job = queue._jobs[0]
    for number, wait in enumerate(waits, start=1):
        queue.run_one(job)
        paused = queue.snapshot()[0]
        assert paused["state"] == "waiting"
        assert paused["retry_at"] == clock.now + wait
        assert paused["retries"] == number
        assert paused["problem"]["wait"] in ("slow", "offline")  # the reason stays on show
        assert queue._next() == (None, wait)
        clock.now += wait
        assert queue._next() == (job, None)
    # Out of automatic tries: it fails and waits for the Try again button.
    queue.run_one(job)
    assert queue.snapshot()[0]["state"] == "failed"
    assert queue.snapshot()[0]["retry_at"] is None
    assert queue.retry(job.id)
    assert queue.snapshot()[0]["retries"] == 0


def test_a_paused_download_holds_up_the_queue_and_keeps_its_place(tmp_path: Path, fake_downloads):
    queue, clock = paused_queue(tmp_path, "ERROR: HTTP Error 429: Too Many Requests", count=2)
    first, second = queue._jobs
    queue.run_one(first)
    job, wait = queue._next()
    assert job is None and wait == jobs.RETRY_WAITS["slow"][0]  # the second waits too
    # "Try now" ends the pause, and the paused one goes first.
    assert queue.retry(first.id)
    assert queue._next() == (first, None)
    assert not queue.retry(second.id)  # waiting, not paused: nothing to do


def test_a_paused_download_that_works_the_next_time_is_done(tmp_path: Path, fake_downloads):
    queue, clock = paused_queue(tmp_path, "ERROR: unable to download video data: getaddrinfo failed")
    queue.run_one(queue._jobs[0])
    FakeDownload.outcome = {"file": str(tmp_path / "Video 0.mp4")}
    queue.run_one(queue._jobs[0])
    done = queue.snapshot()[0]
    assert (done["state"], done["problem"], done["retry_at"], done["retries"]) == ("done", None, None, 0)


def test_downloads_follow_each_other_at_once_unless_a_pause_is_set(tmp_path: Path, fake_downloads):
    queue, clock = paused_queue(tmp_path, "", count=3)
    queue.at_once = lambda: 0
    # No pause: one starting leaves no rest before the next.
    job, _ = queue._next()
    job.state, queue._rest_until = "downloading", clock.now + queue.pause()
    assert queue._next() == (queue._jobs[1], None)
    # "Pause between downloads": the next waits that long after a start.
    queue.pause = lambda: 2.5
    queue._rest_until = clock.now + queue.pause()
    assert queue._next() == (None, 2.5)
    clock.now += 2.5
    assert queue._next() == (queue._jobs[1], None)


def test_no_download_starts_while_a_helper_tool_is_being_replaced(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queued(tmp_path, queue)
    updating = {"now": True}
    queue.held = lambda: updating["now"]
    assert queue._next() == (None, jobs.HELD_WAIT)
    updating["now"] = False
    assert queue._next() == (queue._jobs[0], None)
    assert not queue.running()  # waiting is not running: the tools may be updated


def test_clear_finished_keeps_failed_and_waiting_downloads(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    for number in range(3):
        queued(tmp_path, queue, items=[plans.PlanItem(url=f"{VIDEO}{number}", title=f"Video {number}", name=f"Video {number}")])
    queue.run_one(queue._jobs[0])
    FakeDownload.outcome = {"errors": ["ERROR: Video unavailable"]}
    queue.run_one(queue._jobs[1])
    assert queue.clear_finished() == 1
    assert [job["state"] for job in queue.snapshot()] == ["failed", "waiting"]
    assert queue.clear_finished() == 0
    assert len(store.load_downloads()) == 2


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


def test_clear_finished_through_the_api(client: TestClient):
    client.post("/api/downloads", json=plan_json())
    queue = client.app.state.queue
    queue.run_one(queue._jobs[0])
    answer = client.post("/api/downloads/clear").json()
    assert answer == {"cleared": 1, "downloads": []}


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


def test_a_download_goes_to_the_save_location_it_names(client: TestClient, tmp_path: Path):
    added = client.post("/api/places", json={"name": "Films", "path": str(tmp_path / "Films")}).json()["added"]
    client.post("/api/downloads", json=plan_json(place=added))
    job = client.app.state.queue._jobs[0]
    assert Path(job.save_root) == (tmp_path / "Films").resolve()
    # Without a place, it goes to the one in use.
    client.post("/api/downloads", json=plan_json())
    assert Path(client.app.state.queue._jobs[1].save_root) == (tmp_path / "Downloads").resolve()


def test_a_save_location_that_is_gone_is_refused(client: TestClient):
    response = client.post("/api/downloads", json=plan_json(place="nowhere"))
    assert response.status_code == 422
    assert "no longer in the list" in response.json()["detail"]["todo"]


# --- Chapters and tags ------------------------------------------------------


def album_plan(**changes) -> plans.DownloadPlan:
    tags = {"artist": "Mara Lindqvist Trio", "album": "Harbor Lights", "year": "2024", "tracks": 2}
    data = {
        "kind": "audio",
        "items": [
            {
                "url": VIDEO,
                "title": "Harbor Lights (Full Album)",
                "folders": [],
                "name": "Harbor Lights (Full Album)",
                "chapters": [
                    {"start": 0, "end": 30, "folders": ["Mara Lindqvist Trio", "Harbor Lights"], "name": "01 - Low Tide",
                     "tags": {**tags, "title": "Low Tide", "track": 1}},
                    {"start": 30, "end": 61.5, "folders": ["Mara Lindqvist Trio", "Harbor Lights"], "name": "02 - Who Knows",
                     "tags": {**tags, "title": "Who Knows?", "track": 2}},
                ],
            }
        ],
    }
    data.update(changes)
    return plans.DownloadPlan(**data)


def test_a_split_plan_is_checked_chapter_by_chapter(tmp_path: Path):
    _, items = plans.check(album_plan(), tmp_path)
    chapters = items[0].chapters
    assert [c.target for c in chapters] == [
        tmp_path / "Mara Lindqvist Trio" / "Harbor Lights" / "01 - Low Tide",
        tmp_path / "Mara Lindqvist Trio" / "Harbor Lights" / "02 - Who Knows",
    ]
    # Tags keep characters file names cannot have.
    assert chapters[1].tags == {
        "title": "Who Knows?", "artist": "Mara Lindqvist Trio", "album": "Harbor Lights", "year": "2024",
        "track": 2, "tracks": 2,
    }


def test_chapters_with_the_same_name_or_a_bad_time_are_refused(tmp_path: Path):
    plan = album_plan()
    plan.items[0].chapters[1].name = "01 - low tide"
    with pytest.raises(plans.PlanProblem, match="would get the same name"):
        plans.check(plan, tmp_path)
    plan = album_plan()
    plan.items[0].chapters[0].end = 0
    with pytest.raises(plans.PlanProblem, match="start and end"):
        plans.check(plan, tmp_path)


def test_tags_lose_control_characters_and_empty_values(tmp_path: Path):
    plan = make_plan()
    plan.items[0].tags = plans.Tags(title="Line\nbreak", artist="  ", track=0)
    _, items = plans.check(plan, tmp_path)
    assert items[0].tags == {"title": "Line break"}


def test_the_newer_tags_are_cleaned_and_a_description_keeps_its_lines(tmp_path: Path):
    plan = make_plan()
    plan.items[0].tags = plans.Tags(
        title="Low Tide",
        album_artist=" Mara ",
        genre="Jazz",
        comment="https://example.com/watch?v=1",
        description="First line\r\nSecond\tline\n",
        disc="1 / 2",
    )
    _, items = plans.check(plan, tmp_path)
    assert items[0].tags == {
        "title": "Low Tide",
        "album_artist": "Mara",
        "genre": "Jazz",
        "comment": "https://example.com/watch?v=1",
        "description": "First line\nSecond line",
        "disc": "1/2",
    }
    # A disc that is not a number is left out rather than written as it is.
    # A comment sent empty stays, to take yt-dlp's out of the file; one left out is not sent.
    plan.items[0].tags = plans.Tags(title="Low Tide", disc="one", comment=" ")
    _, items = plans.check(plan, tmp_path)
    assert items[0].tags == {"title": "Low Tide", "comment": ""}


def test_tag_arguments():
    from frostbyte import media

    args = media.tag_arguments(
        {"title": "Who Knows?", "artist": "Mara feat. Ines", "album": "Harbor", "album_artist": "Mara", "track": 2, "tracks": 8,
         "disc": "1/2", "year": "2024", "genre": "Jazz", "comment": "https://example.com", "description": "Two\nlines"}
    )
    assert args == [
        "-metadata", "title=Who Knows?", "-metadata", "artist=Mara feat. Ines", "-metadata", "album=Harbor",
        "-metadata", "album_artist=Mara", "-metadata", "track=2/8", "-metadata", "disc=1/2", "-metadata", "date=2024",
        "-metadata", "genre=Jazz", "-metadata", "comment=https://example.com", "-metadata", "description=Two\nlines",
        "-metadata", "synopsis=Two\nlines",
    ]
    # The album artist is only what was sent: it is no longer copied from the artist.
    assert media.tag_arguments({"album": "Harbor", "artist": "Mara"}) == ["-metadata", "artist=Mara", "-metadata", "album=Harbor"]
    # Sent empty, ffmpeg takes the comment yt-dlp wrote out of the file.
    # yt-dlp also writes the link as purl, which goes with it.
    assert media.tag_arguments({"title": "Low Tide", "comment": ""}) == [
        "-metadata", "title=Low Tide", "-metadata", "comment=", "-metadata", "purl=",
    ]
    assert media.tag_arguments(None) == []


def test_split_command_copies_one_chapter_without_its_chapters(tmp_path: Path):
    from frostbyte import media

    part = media.Part(30, 61.5, tmp_path / "02 - Who Knows", {"title": "Who Knows?"})
    command = media.split_command(Path("ffmpeg.exe"), tmp_path / "source.mp3", part, tmp_path / "out.mp3")
    text = " ".join(command)
    assert "-ss 30.000 -to 61.500 -i" in text
    assert "-c copy" in text and "-map_chapters -1" in text and "-map -0:d" in text
    assert command[-1] == str(tmp_path / "out.mp3")


# What ffmpeg says about a saved MP4 when asked to read it.
PROBED = """Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'Sintel.mp4':
  Duration: 00:14:48.04, start: 0.000000, bitrate: 2050 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p, 1920x818, 1913 kb/s, 24 fps
  Stream #0:1[0x2](eng): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s
  Stream #0:2[0x3](eng): Data: bin_data (text / 0x74786574)
At least one output file must be specified
"""


class FakeFfmpeg:
    """Stands in for ffmpeg in media.py: writes the output file, or fails.
    Asked only to read a file, it describes an MP4 with picture and sound."""

    def __init__(self, fail: str = "", probed: str = PROBED) -> None:
        self.commands: list[list[str]] = []
        self.fail = fail
        self.probed = probed

    def __call__(self, command, **kwargs):
        import subprocess

        self.commands.append(list(command))
        if "-loglevel" not in command:  # reading a file, not writing one
            return subprocess.CompletedProcess(command, 1, stdout="", stderr=self.probed)
        if self.fail:
            return subprocess.CompletedProcess(command, 1, stdout="", stderr=self.fail)
        Path(command[-1]).write_bytes(b"part")
        return subprocess.CompletedProcess(command, 0, stdout="", stderr="")


def test_a_split_download_becomes_one_tagged_file_per_chapter(tmp_path: Path, fake_downloads, monkeypatch):
    from frostbyte import media

    make_program(tools.app_path(tools.FFMPEG))
    ffmpeg = FakeFfmpeg()
    monkeypatch.setattr(media.subprocess, "run", ffmpeg)
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    plan, items = plans.check(album_plan(), tmp_path)
    queue.add(plan, items)
    job = queue._jobs[0]
    # yt-dlp saves the whole album to the work folder first.
    source = tmp_path / jobs.WORK_FOLDER / job.id / "source.mp3"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"whole album")
    FakeDownload.outcome = {"file": str(source)}

    queue.run_one(job)

    command = FakeDownload.commands[-1]
    assert command[command.index("-o") + 1] == f"{jobs.WORK_FOLDER}/{job.id}/source.%(ext)s"
    saved = queue.snapshot()[0]
    assert saved["state"] == "done"
    assert saved["files"] == 2
    folder = tmp_path / "Mara Lindqvist Trio" / "Harbor Lights"
    assert sorted(p.name for p in folder.iterdir()) == ["01 - Low Tide.mp3", "02 - Who Knows.mp3"]
    assert saved["file"] == str(folder / "01 - Low Tide.mp3")
    assert "title=Who Knows?" in ffmpeg.commands[1]
    assert not (tmp_path / jobs.WORK_FOLDER).exists()  # cleaned up


def test_a_failed_split_says_so_and_can_be_retried(tmp_path: Path, fake_downloads, monkeypatch):
    from frostbyte import media

    make_program(tools.app_path(tools.FFMPEG))
    monkeypatch.setattr(media.subprocess, "run", FakeFfmpeg(fail="Invalid data found when processing input"))
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    plan, items = plans.check(album_plan(), tmp_path)
    queue.add(plan, items)
    job = queue._jobs[0]
    source = tmp_path / jobs.WORK_FOLDER / job.id / "source.mp3"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"whole album")
    FakeDownload.outcome = {"file": str(source)}

    queue.run_one(job)

    problem = queue.snapshot()[0]["problem"]
    assert problem["what"] == "FrostByte could not split the file into chapters"
    assert problem["retry"] is True
    assert "Invalid data" in problem["details"]
    folder = tmp_path / "Mara Lindqvist Trio" / "Harbor Lights"
    assert not folder.exists() or not any(folder.iterdir())  # no half-written files left behind


def test_a_single_file_gets_its_tags_from_yt_dlp_with_the_other_details(tmp_path: Path, fake_downloads, monkeypatch):
    from frostbyte import media

    store.save_settings({"one_step_finish": False})  # yt-dlp adds the extras itself
    make_program(tools.app_path(tools.FFMPEG))
    ffmpeg = FakeFfmpeg()
    monkeypatch.setattr(media.subprocess, "run", ffmpeg)
    saved_file = tmp_path / "Sintel.mp4"
    FakeDownload.outcome = {"file": str(saved_file), "write": b"video"}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    plan = make_plan()
    plan.items[0].tags = plans.Tags(title="Sintel", artist="Blender", year="2010")
    queue.add(*plans.check(plan, tmp_path))
    queue.run_one(queue._jobs[0])
    assert queue.snapshot()[0]["state"] == "done"
    # yt-dlp's details step writes them, so the file is not copied again for the tags.
    command = FakeDownload.commands[-1]
    assert option(command, "--ppa") == "Metadata+ffmpeg_o:-metadata title=Sintel -metadata artist=Blender -metadata date=2010"
    assert command.index("--ppa") > command.index("--embed-metadata")
    assert ffmpeg.commands == []
    assert saved_file.read_bytes() == b"video"

    # With "Details inside the file" off, no tags are written at all.
    plan = make_plan(extras={"details": False})
    plan.items[0].tags = plans.Tags(title="Sintel")
    plan.items[0].replace = True  # Sintel.mp4 is there now
    queue.add(*plans.check(plan, tmp_path))
    queue.run_one(queue._jobs[1])
    assert "--ppa" not in FakeDownload.commands[-1]
    assert ffmpeg.commands == []


def test_tags_reach_yt_dlp_exactly_as_typed(tmp_path: Path):
    import shlex

    from frostbyte import media

    tags = {"title": "It's \"Low\" Tide; $HOME", "artist": "Mara", "description": "Line one\nLine two", "comment": ""}
    item = plans.Checked(url=VIDEO, title="Low Tide", target=tmp_path / "Low Tide", save_root=tmp_path, tags=tags)
    name, args = ytdlp.tag_options(item)[1].split(":", 1)
    assert name == "Metadata+ffmpeg_o"
    # yt-dlp reads the arguments with shlex.split, so they come back unchanged.
    assert shlex.split(args) == media.tag_arguments(tags)

    # A video split into chapters gets its tags as each chapter is cut instead.
    chapter = plans.CheckedChapter(0, 30, tmp_path / "01 - Low Tide", {"title": "Low Tide"})
    split = plans.Checked(url=VIDEO, title="Low Tide", target=tmp_path / "source", save_root=tmp_path, tags=tags, chapters=(chapter,))
    assert ytdlp.tag_options(split) == []
    assert ytdlp.tag_options(plans.Checked(url=VIDEO, title="x", target=tmp_path / "x", save_root=tmp_path)) == []


def one_step_download(tmp_path: Path) -> tuple[dict, list[Path]]:
    """What yt-dlp prints and leaves beside the file when FrostByte finishes it in one step."""
    subtitles = tmp_path / "Sintel.en.vtt"
    subtitles.write_text("WEBVTT\n", encoding="utf-8")
    cover = tmp_path / "Sintel.png"
    cover.write_bytes(b"png")
    printed = {
        "FBDETAILS": {
            "title": "Sintel",
            "upload_date": "20100927",
            "webpage_url": VIDEO,
            "uploader": "Blender",
            "tags": ["animation", "open movie"],
            "chapters": [{"start_time": 0, "end_time": 50.5, "title": "Opening"}, {"start_time": 50.5, "end_time": 888, "title": "Dragon"}],
            "requested_subtitles": {"en": {"ext": "vtt", "filepath": str(subtitles), "name": "English"}},
        },
        "FBFORMATS": [{"vcodec": "avc1", "acodec": "none"}, {"vcodec": "none", "acodec": "mp4a", "language": "en"}],
        "FBCOVERS": [None, None, str(cover)],
    }
    return printed, [subtitles, cover]


ALL_EXTRAS = {"details": True, "cover": True, "chapters": True, "subtitles": True, "subtitle_languages": ["en"]}


def test_one_step_adds_every_extra_in_one_copy_of_the_file(tmp_path: Path, fake_downloads, monkeypatch):
    from frostbyte import media

    make_program(tools.app_path(tools.FFMPEG))
    ffmpeg = FakeFfmpeg()
    monkeypatch.setattr(media.subprocess, "run", ffmpeg)
    saved_file = tmp_path / "Sintel.mp4"
    printed, side_files = one_step_download(tmp_path)
    FakeDownload.outcome = {"file": str(saved_file), "write": b"video", "printed": printed}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    plan = make_plan(extras=ALL_EXTRAS)
    plan.items[0].tags = plans.Tags(title="Sintel (2010)", artist="Blender Foundation")
    queue.add(*plans.check(plan, tmp_path))
    queue.run_one(queue._jobs[0])
    assert queue.snapshot()[0]["state"] == "done"

    # yt-dlp only saves the subtitles and the cover beside the file, and says what the details are.
    command = FakeDownload.commands[-1]
    for own_step in ("--embed-metadata", "--embed-subs", "--embed-thumbnail", "--embed-chapters", "--ppa"):
        assert own_step not in command
    assert "--write-subs" in command and option(command, "--sub-langs") == "en"
    assert option(command, "--convert-thumbnails") == "jpg>jpg/png>png/png"
    assert "--no-embed-chapters" in command
    assert any(part.startswith("after_move:FBDETAILS %(.{") for part in command)

    # Then one ffmpeg run writes it all: the file and the cover are read
    # (to take any plain frame off the cover), then the file is copied once.
    assert len(ffmpeg.commands) == 3
    assert ffmpeg.commands[1][ffmpeg.commands[1].index("-i") + 1] == str(side_files[1])
    write = ffmpeg.commands[2]
    inputs = [write[i + 1] for i, part in enumerate(write) if part == "-i"]
    assert inputs[:3] == [str(saved_file), str(side_files[0]), str(side_files[1])]
    assert inputs[3].endswith(".chapters.txt")
    text = " ".join(write)
    assert "-map 0 -dn -ignore_unknown -c copy -c:s mov_text" in text
    assert "-map 1:0 -metadata:s:s:0 language=eng -metadata:s:s:0 handler_name=English" in text
    assert "-map 2:0 -disposition:v:1 attached_pic" in text  # after the file's own picture
    assert "-map_metadata 3 -map_chapters 3" in text
    assert "date=20100927" in write and "genre=animation, open movie" in write and f"purl={VIDEO}" in write
    assert "-metadata:s:1 language=eng" in text and "-metadata:s:0 language" not in text
    # The approved tags come last, so they win over the site's.
    assert write.index("title=Sintel (2010)") > write.index("title=Sintel")
    assert write.index("artist=Blender Foundation") > write.index("artist=Blender")
    assert text.endswith("-movflags +faststart " + write[-1])
    assert saved_file.read_bytes() == b"part"
    # The side files are in the file now, so they go, and nothing else is left.
    assert sorted(p.name for p in tmp_path.iterdir() if p.is_file()) == ["Sintel.mp4"]


def test_part_of_a_video_is_all_that_is_fetched(tmp_path: Path, fake_downloads):
    plan = make_plan(extras={"details": True, "chapters": True, "sponsors": True, "sponsor_segments": ["sponsor"]})
    plan.items[0].part = plans.Part(start=90, end=245.5)
    checked, items = plans.check(plan, tmp_path)
    assert items[0].part == (90, 245.5)
    # The site's chapters and sponsor segments are timed for the whole video.
    assert not checked.extras.chapters and not checked.extras.sponsors and checked.extras.details
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    added = queue.add(checked, items)
    assert added[0]["what"] == "Video · Best quality · MP4 · Part: 1:30 to 4:05.5"
    queue.run_one(queue._jobs[0])
    command = FakeDownload.commands[-1]
    assert option(command, "--download-sections") == "*90-245.5"
    assert "--sponsorblock-remove" not in command

    # From a time to the end.
    plan.items[0].part = plans.Part(start=3725)
    plan.items[0].replace = True
    queue.add(*plans.check(plan, tmp_path))
    assert queue.snapshot()[1]["what"].endswith("Part: from 1:02:05 to the end")
    queue.run_one(queue._jobs[1])
    assert option(FakeDownload.commands[-1], "--download-sections") == "*3725-inf"
    # The Downloads list remembers it when FrostByte starts again.
    assert jobs.Queue(runner=FakeDownload, autostart=False)._jobs[1].part == [3725, None]


def test_a_part_has_to_make_sense(tmp_path: Path):
    plan = make_plan()
    plan.items[0].part = plans.Part(start=60, end=30)
    with pytest.raises(plans.PlanProblem, match="has to end after it starts"):
        plans.check(plan, tmp_path)
    with pytest.raises(ValueError):
        plans.Part(start=-1)
    album = album_plan()
    album.items[0].part = plans.Part(start=0, end=30)
    with pytest.raises(plans.PlanProblem, match="cannot be both split into chapters and saved only in part"):
        plans.check(album, tmp_path)


def test_a_speed_limit_is_shared_between_the_downloads_running_together(tmp_path: Path, fake_downloads):
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    for number in range(4):
        queued(tmp_path, queue, items=[plans.PlanItem(url=f"{VIDEO}{number}", title=f"Video {number}", name=f"Video {number}")])
    queue.run_one(queue._jobs[0])
    assert "--limit-rate" not in FakeDownload.commands[-1]  # no limit at first

    queue.speed_limit = lambda: 8
    queue.at_once = lambda: 0  # all at once: the three left share it
    queue.run_one(queue._jobs[1])
    assert option(FakeDownload.commands[-1], "--limit-rate") == str(8_000_000 // 3)
    queue.at_once = lambda: 1  # one at a time: it has it all
    queue.run_one(queue._jobs[2])
    assert option(FakeDownload.commands[-1], "--limit-rate") == "8000000"
    queue.speed_limit = lambda: 0.01  # never so slow that it crawls
    queue.run_one(queue._jobs[3])
    assert option(FakeDownload.commands[-1], "--limit-rate") == str(jobs.MIN_SPEED)


def test_downloads_finish_one_at_a_time(tmp_path: Path, fake_downloads, monkeypatch):
    import threading

    from frostbyte import media

    make_program(tools.app_path(tools.FFMPEG))
    monkeypatch.setattr(media.subprocess, "run", FakeFfmpeg())
    printed, _ = one_step_download(tmp_path)
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4"), "write": b"video", "printed": printed}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.add(*plans.check(make_plan(extras=ALL_EXTRAS), tmp_path))
    job = queue._jobs[0]

    queue._finishing.acquire()  # another download is finishing
    worker = threading.Thread(target=queue.run_one, args=(job,))
    worker.start()
    deadline = time.time() + 5
    while job.step != "WaitToFinish" and time.time() < deadline:
        time.sleep(0.01)
    assert (job.state, job.step) == ("finishing", "WaitToFinish")
    queue._finishing.release()  # its turn
    worker.join(5)
    assert queue.snapshot()[0]["state"] == "done"
    assert queue._finishing.acquire(blocking=False)  # and it gave the turn back
    queue._finishing.release()


def test_one_step_failing_says_so_and_leaves_no_side_files(tmp_path: Path, fake_downloads, monkeypatch):
    from frostbyte import media

    make_program(tools.app_path(tools.FFMPEG))
    monkeypatch.setattr(media.subprocess, "run", FakeFfmpeg(fail="Error opening output file"))
    printed, side_files = one_step_download(tmp_path)
    FakeDownload.outcome = {"file": str(tmp_path / "Sintel.mp4"), "write": b"video", "printed": printed}
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    queue.add(*plans.check(make_plan(extras=ALL_EXTRAS), tmp_path))
    queue.run_one(queue._jobs[0])
    problem = queue.snapshot()[0]["problem"]
    assert problem["what"] == "FrostByte could not add the extras to the file"
    assert problem["retry"] is True and "Error opening output file" in problem["details"]
    assert sorted(p.name for p in tmp_path.iterdir() if p.is_file()) == ["Sintel.mp4"]


def test_one_step_is_only_for_files_it_can_finish(tmp_path: Path):
    from frostbyte import finish

    assert finish.applies(make_plan(), split=False)
    assert not finish.applies(make_plan(), split=True)  # its chapters are cut into files instead
    assert finish.applies(make_plan(kind="audio", sound="mp3"), split=False)
    assert finish.applies(make_plan(container="webm"), split=False)
    assert not finish.applies(make_plan(kind="audio", sound="opus"), split=False)  # covers need another tool
    assert not finish.applies(make_plan(kind="audio", exact="251"), split=False)  # file type not known yet
    nothing = {"details": False, "cover": False, "chapters": False, "subtitles": False}
    assert not finish.applies(make_plan(extras=nothing), split=False)
    store.save_settings({"one_step_finish": False})
    assert not finish.applies(make_plan(), split=False)


def test_one_step_writes_covers_the_way_each_file_type_holds_them(tmp_path: Path, monkeypatch):
    from frostbyte import finish, media

    audio_only = "  Duration: 00:03:00.00\n  Stream #0:0: Audio: mp3, 44100 Hz\n"
    for kind, probed, expected in (
        ("mp3", audio_only, "-map 1:0 -disposition:v:0 attached_pic -metadata:s:v:0 comment=Cover (front) -id3v2_version 3"),
        ("flac", audio_only, "-map 1:0 -disposition:v:0 attached_pic -metadata:s:v:0 comment=Cover (front)"),
        ("mkv", PROBED, "-attach {cover} -metadata:s:2 mimetype=image/jpeg -metadata:s:2 filename=cover.jpg"),
    ):
        ffmpeg = FakeFfmpeg(probed=probed)
        monkeypatch.setattr(media.subprocess, "run", ffmpeg)
        saved = tmp_path / f"Song.{kind}"
        saved.write_bytes(b"x")
        cover = tmp_path / "Song.jpg"
        cover.write_bytes(b"jpg")
        plan = make_plan(kind="audio", sound=kind) if kind != "mkv" else make_plan(container="mkv")
        finish.finish(Path("ffmpeg.exe"), saved, plan, {"FBDETAILS": {"title": "Song"}, "FBCOVERS": [str(cover)]}, None)
        text = " ".join(ffmpeg.commands[-1])
        assert expected.format(cover=cover) in text, text
        assert ("-write_id3v1 1" in text) == (kind == "mp3")
        assert "-movflags" not in text
        assert not cover.exists()


def test_details_follow_yt_dlps_own_step():
    from frostbyte import finish

    info = {"track": "Low Tide", "title": "Low Tide (Live)", "artists": ["Mara", "Jon"], "description": "", "episode_number": 4}
    assert finish.details_arguments(info, None) == [
        "-metadata", "title=Low Tide", "-metadata", "artist=Mara, Jon", "-metadata", "episode_sort=4",
    ]
    # One stream holding picture and sound counts as two.
    assert finish.details_arguments({"vcodec": "avc1", "acodec": "mp4a", "language": "fr-CA"}, None) == [
        "-metadata:s:0", "language=fra", "-metadata:s:1", "language=fra",
    ]
    chapters = [{"start_time": 0, "end_time": 61.5, "title": "One = #1; two\\"}, {"start_time": 61.5, "title": "End"}]
    assert finish.chapter_file(chapters, 90.25) == (
        ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=61500\ntitle=One \\= \\#1\\; two\\\\\n"
        "[CHAPTER]\nTIMEBASE=1/1000\nSTART=61500\nEND=90250\ntitle=End\n"
    )


def test_what_yt_dlp_prints_for_one_step_is_read():
    reader = ytdlp.ProgressReader()
    assert not reader.feed('FBDETAILS {"title": "Sintel", "chapters": [{"start_time": 0}]}\n')
    reader.feed("FBCOVERS [null, \"C:\\\\Videos\\\\Sintel.jpg\"]")
    reader.feed("FBFORMATS NA")
    assert reader.progress.printed == {
        "FBDETAILS": {"title": "Sintel", "chapters": [{"start_time": 0}]},
        "FBCOVERS": [None, "C:\\Videos\\Sintel.jpg"],
        "FBFORMATS": None,
    }
    assert reader.progress.log == []


# --- Queue control ----------------------------------------------------------


def three_waiting(tmp_path: Path) -> jobs.Queue:
    queue = jobs.Queue(runner=FakeDownload, autostart=False)
    for number in range(3):
        queued(tmp_path, queue, items=[plans.PlanItem(url=f"{VIDEO}{number}", title=f"Video {number}", name=f"Video {number}")])
    return queue


def titles(queue: jobs.Queue) -> list[str]:
    return [job["title"] for job in queue.snapshot()]


def test_several_downloads_run_at_once_when_settings_say_so(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    first, second, third = queue._jobs
    first.state = "downloading"
    assert queue._next() == (None, None)  # one at a time: the second waits for the first
    queue.at_once = lambda: 2
    assert queue._next() == (second, None)
    second.state = "downloading"
    assert queue._next() == (None, None)
    queue.at_once = lambda: 0  # no limit: every download goes at once
    assert queue._next() == (third, None)


def test_pause_all_starts_nothing_until_resumed(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    queue.pause_all(True)
    assert queue._next() == (None, None)
    queue.pause_all(False)
    assert queue._next() == (queue._jobs[0], None)


def test_pause_all_stops_running_downloads_and_they_wait_with_what_they_have(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    job = queue._jobs[0]
    running = FakeDownload([])
    queue._running[job.id] = running
    job.state = "downloading"
    queue.pause_all(True)
    assert running.cancelled
    assert queue.snapshot()[0]["state"] == "downloading"  # until yt-dlp stops

    class Paused(FakeDownload):
        def run(self, on_progress) -> ytdlp.Progress:
            self.cancelled = True  # stopped by Pause all, part of the way through
            return ytdlp.Progress(phase="downloading", percent=40.0)

    queue._runner = Paused
    queue.pause_all(False)
    queue.run_one(job)
    assert queue.snapshot()[0]["state"] == "waiting"
    assert queue.snapshot()[0]["problem"] is None


def test_cancel_all_takes_off_every_download_that_has_not_finished(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    queued(tmp_path, queue, items=[plans.PlanItem(url=f"{VIDEO}3", title="Video 3", name="Video 3")])
    queued(tmp_path, queue, items=[plans.PlanItem(url=f"{VIDEO}4", title="Video 4", name="Video 4")])
    saved, running, held, finishing, broken = queue._jobs
    queue.run_one(saved)
    downloading = FakeDownload([])
    queue._running[running.id] = downloading
    running.state = "downloading"
    queue.hold(held.id, True)
    finishing.state = "finishing"
    broken.state = "failed"
    queue.pause_all(True)

    assert queue.cancel_all() == 3
    assert downloading.cancelled
    # Saved and failed ones stay; Pause all ends, so the next one added starts.
    assert titles(queue) == ["Video 0", "Video 4"]
    assert queue.paused is False
    assert [job["title"] for job in store.load_downloads()] == ["Video 0", "Video 4"]
    assert queue.cancel_all() == 0


def test_a_cancelled_download_leaves_nothing_behind(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    first, second, _ = queue._jobs
    folder = Path(first.target).parent
    # Paused part of the way: yt-dlp's piece and the cover it fetched are there.
    first.began = time.time()
    pieces = [Path(f"{first.target}.avi.part"), Path(f"{first.target}.jpg"), Path(f"{first.target}.f137.mp4")]
    for piece in pieces:
        piece.write_bytes(b"x")
    older = Path(f"{first.target}.mp4")  # there before it began, such as a file it was to replace
    older.write_bytes(b"old")
    os.utime(older, (first.began - 3600, first.began - 3600))
    other = Path(f"{second.target}.avi.part")  # another download's
    other.write_bytes(b"x")

    assert queue.remove(first.id)
    assert not any(piece.exists() for piece in pieces)
    assert older.exists() and other.exists()

    # Cancel all does the same, for every one it cancels.
    second.began = time.time()
    assert queue.cancel_all() == 2
    assert not other.exists()
    assert sorted(path.name for path in folder.iterdir() if path.is_file()) == [older.name]


def test_a_running_download_cleans_up_once_cancelled(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    job = queue._jobs[0]
    piece = Path(f"{job.target}.mp4.part")

    class Cancelled(FakeDownload):
        def run(self, on_progress) -> ytdlp.Progress:
            piece.write_bytes(b"x")  # part of the way through
            queue.cancel_all()  # Cancel all, while yt-dlp is running
            assert self.cancelled and piece.exists()  # it goes once yt-dlp has stopped
            return ytdlp.Progress(phase="downloading", percent=30.0)

    queue._runner = Cancelled
    queue.run_one(job)
    assert not piece.exists()
    assert queue.snapshot() == []


def test_a_download_paused_while_getting_ready_does_not_start(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    job = queue._jobs[0]
    queue.pause_all(True)
    job.state = "downloading"
    queue.run_one(job)
    assert queue.snapshot()[0]["state"] == "waiting"
    assert FakeDownload.commands  # the command was made, but never run
    assert job.id not in queue._running


def test_one_download_can_be_paused_and_the_next_goes_instead(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    first, second, _ = queue._jobs
    assert queue.hold(first.id, True)
    assert queue.snapshot()[0]["held"] is True
    assert queue._next() == (second, None)
    assert queue.hold(first.id, False)
    assert queue._next() == (first, None)


def test_pausing_a_running_download_stops_it(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    job = queue._jobs[0]
    running = FakeDownload([])
    queue._running[job.id] = running
    job.state = "downloading"
    assert queue.hold(job.id, True)
    assert running.cancelled


def test_only_waiting_or_downloading_ones_can_be_paused(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    done, finishing, _ = queue._jobs
    queue.run_one(done)
    finishing.state = "finishing"
    assert not queue.hold(done.id, True)
    assert not queue.hold(finishing.id, True)
    assert not queue.hold("nothing", True)


def test_a_finished_download_is_no_longer_paused(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    job = queue._jobs[0]
    queue.hold(job.id, True)
    queue.hold(job.id, False)
    job.held = True  # paused just as it finished
    queue.run_one(job)
    assert queue.snapshot()[0]["state"] == "waiting"  # held before it ran: it waits
    job.held = False
    queue.run_one(job)
    assert queue.snapshot()[0]["held"] is False


@pytest.mark.parametrize(
    ("which", "where", "order"),
    [
        (2, "up", ["Video 0", "Video 2", "Video 1"]),
        (0, "down", ["Video 1", "Video 0", "Video 2"]),
        (2, "top", ["Video 2", "Video 0", "Video 1"]),
        (0, "bottom", ["Video 1", "Video 2", "Video 0"]),
        (0, "up", ["Video 0", "Video 1", "Video 2"]),  # already first
        (2, "down", ["Video 0", "Video 1", "Video 2"]),  # already last
    ],
)
def test_a_waiting_download_moves_up_and_down_the_list(tmp_path: Path, fake_downloads, which: int, where: str, order: list[str]):
    queue = three_waiting(tmp_path)
    assert queue.move(queue._jobs[which].id, where)
    assert titles(queue) == order
    assert [job["title"] for job in store.load_downloads()] == order


def test_moving_to_the_top_skips_past_finished_downloads(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    first, second, third = queue._jobs
    queue.run_one(first)
    assert queue.move(third.id, "top")
    assert titles(queue) == ["Video 0", "Video 2", "Video 1"]
    assert queue._next() == (third, None)
    assert not queue.move(first.id, "up")  # done: it does not move
    assert not queue.move(third.id, "sideways")


def test_queue_control_through_the_api(client: TestClient):
    for number in range(3):
        client.post("/api/downloads", json=plan_json(items=[{"url": f"{VIDEO}{number}", "title": f"Video {number}", "name": f"Video {number}"}]))
    first, second, third = (job["id"] for job in client.get("/api/downloads").json()["downloads"])
    assert client.get("/api/downloads").json()["paused"] is False

    assert client.put("/api/downloads/queue", json={"paused": True}).json()["paused"] is True
    assert client.app.state.queue.paused
    assert client.put("/api/downloads/queue", json={"paused": False}).json()["paused"] is False

    held = client.post(f"/api/downloads/{first}/pause").json()["downloads"][0]
    assert held["held"] is True
    assert client.post(f"/api/downloads/{first}/resume").json()["downloads"][0]["held"] is False
    assert client.post("/api/downloads/nothing/pause").status_code == 404
    assert client.post("/api/downloads/nothing/resume").status_code == 404

    moved = client.post(f"/api/downloads/{third}/move", json={"where": "top"}).json()["downloads"]
    assert [job["id"] for job in moved] == [third, first, second]
    assert client.post(f"/api/downloads/{third}/move", json={"where": "sideways"}).status_code == 422
    assert client.post("/api/downloads/nothing/move", json={"where": "up"}).status_code == 404

    client.put("/api/downloads/queue", json={"paused": True})
    cancelled = client.post("/api/downloads/cancel").json()
    assert (cancelled["cancelled"], cancelled["downloads"], cancelled["paused"]) == (3, [], False)


def test_a_download_paused_just_as_its_file_was_saved_goes_on_without_that_file_in_the_way(tmp_path: Path, fake_downloads):
    queue = three_waiting(tmp_path)
    job = queue._jobs[0]
    file = Path(f"{job.target}.mp4")

    class PausedAtTheEnd(FakeDownload):
        def run(self, on_progress) -> ytdlp.Progress:
            file.write_bytes(b"video")  # yt-dlp saved the file, then the pause stopped it
            self.cancelled = True
            return ytdlp.Progress(phase="downloading", percent=99.0)

    queue._runner = PausedAtTheEnd
    queue.run_one(job)
    assert queue.snapshot()[0]["state"] == "waiting"

    queue._runner = FakeDownload
    FakeDownload.outcome = {"file": str(file)}
    queue.run_one(job)
    assert queue.snapshot()[0]["state"] == "done"


def test_pausing_does_not_last_past_a_restart(tmp_path: Path, fake_downloads):
    first = three_waiting(tmp_path)
    first.hold(first._jobs[0].id, True)
    second = jobs.Queue(runner=FakeDownload, autostart=False)
    assert second.snapshot()[0]["held"] is False

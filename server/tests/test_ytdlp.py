"""Tests for running yt-dlp to look up a link, the /api/lookup endpoint, and the error wording."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import make_program
from frostbyte import errors, store, tools, ytdlp
from frostbyte.app import create_app

DATA = Path(__file__).parent / "fixtures"


class FakeYtdlp:
    """Stands in for yt-dlp: answers each link with prepared output."""

    def __init__(self) -> None:
        self.answers: dict[str, tuple[int, str, str]] = {}
        self.commands: list[list[str]] = []

    def answer(self, link: str, info: dict | None = None, *, error: str = "") -> None:
        if info is not None:
            self.answers[link] = (0, json.dumps(info), "")
        else:
            self.answers[link] = (1, "", error)

    def __call__(self, command, **kwargs):
        self.commands.append(list(command))
        code, out, err = self.answers.get(command[-1], (1, "", "ERROR: no answer prepared"))
        return subprocess.CompletedProcess(command, code, stdout=out, stderr=err)


@pytest.fixture
def fake_ytdlp(monkeypatch: pytest.MonkeyPatch) -> FakeYtdlp:
    make_program(tools.app_path(tools.YTDLP))
    fake = FakeYtdlp()
    monkeypatch.setattr(ytdlp.subprocess, "run", fake)
    return fake


def data(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


VIDEO = "https://www.youtube.com/watch?v=jNQXAC9IVRw"
PLAYLIST = "https://www.youtube.com/playlist?list=PLzMcBGfZo4-lwGZWXz5Qgta_YNX3_vLS2"


@pytest.mark.parametrize(
    ("typed", "link"),
    [
        (f"  {VIDEO}  ", VIDEO),
        ("youtube.com/watch?v=abc", "https://youtube.com/watch?v=abc"),
        ("http://archive.org/details/x", "http://archive.org/details/x"),
    ],
)
def test_links_are_tidied(typed: str, link: str):
    assert ytdlp.clean_link(typed) == link


@pytest.mark.parametrize(
    "typed",
    ["", "cool video about boats", "ftp://example.com/x", "file:///C:/secret.txt",
     "-x https://example.com", "https://localhost", "javascript:alert(1)"],
)
def test_things_that_are_not_web_links_are_refused(typed: str):
    with pytest.raises(ytdlp.LinkProblem) as caught:
        ytdlp.clean_link(typed)
    assert caught.value.problem is errors.BAD_LINK


def test_look_up_runs_yt_dlp_safely(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(VIDEO, data("video.json"))
    found = ytdlp.look_up(VIDEO)
    assert found["title"] == "Me at the zoo"
    command = fake_ytdlp.commands[0]
    assert command[0] == str(tools.app_path(tools.YTDLP))
    assert "--ignore-config" in command
    assert "--no-playlist" in command
    assert command[-2:] == ["--", VIDEO]  # the link can never be read as an option


def test_lookups_sign_in_through_the_chosen_browser(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(PLAYLIST, data("playlist_flat.json"))
    fake_ytdlp.answer("https://www.youtube.com/watch?v=MMxFDaIOHsE", data("video.json"))
    ytdlp.look_up(PLAYLIST)
    assert all("--cookies-from-browser" not in command for command in fake_ytdlp.commands)

    store.save_settings({"signin_browser": "firefox"})
    fake_ytdlp.commands.clear()
    ytdlp.look_up(PLAYLIST)
    ytdlp.details("https://www.youtube.com/watch?v=MMxFDaIOHsE")
    assert len(fake_ytdlp.commands) == 3
    for command in fake_ytdlp.commands:
        at = command.index("--cookies-from-browser")
        assert command[at + 1] == "firefox"
        assert at < command.index("--")


def test_lookups_run_javascript_with_deno_when_there_is_one(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(VIDEO, data("video.json"))
    ytdlp.look_up(VIDEO)
    assert "--js-runtimes" not in fake_ytdlp.commands[0]

    deno = make_program(tools.app_path(tools.DENO))
    fake_ytdlp.commands.clear()
    ytdlp.look_up(VIDEO)
    ytdlp.details(VIDEO)
    for command in fake_ytdlp.commands:
        at = command.index("--js-runtimes")
        assert command[at + 1] == f"deno:{deno}"
        assert at < command.index("--")


def test_signed_in_lookups_get_signed_in_advice(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(VIDEO, error="ERROR: [youtube] abc: Sign in to confirm you’re not a bot.")
    with pytest.raises(ytdlp.LinkProblem) as caught:
        ytdlp.look_up(VIDEO)
    assert "turn on Sign in through your browser in Settings" in caught.value.problem.todo

    store.save_settings({"signin_browser": "firefox"})
    with pytest.raises(ytdlp.LinkProblem) as caught:
        ytdlp.look_up(VIDEO)
    assert "open the site in Firefox and check you are signed in" in caught.value.problem.todo
    assert caught.value.problem.what == errors.ROBOT_CHECK


def test_playlist_formats_come_from_its_first_video(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(PLAYLIST, data("playlist_flat.json"))
    fake_ytdlp.answer("https://www.youtube.com/watch?v=MMxFDaIOHsE", data("video.json"))
    found = ytdlp.look_up(PLAYLIST)
    assert found["kind"] == "playlist"
    assert len(found["entries"]) == 3
    assert found["media"]["qualities"][0]["id"] == "best"
    assert len(fake_ytdlp.commands) == 2


def test_playlist_still_shows_when_its_first_video_cannot_be_read(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(PLAYLIST, data("playlist_flat.json"))
    found = ytdlp.look_up(PLAYLIST)
    assert len(found["entries"]) == 3
    assert found["media"] is None


def test_yt_dlp_errors_are_explained(fake_ytdlp: FakeYtdlp):
    fake_ytdlp.answer(VIDEO, error="ERROR: [youtube] xxxxxxxxxxx: This video is unavailable\n")
    with pytest.raises(ytdlp.LinkProblem) as caught:
        ytdlp.look_up(VIDEO)
    problem = caught.value.problem
    assert problem.what == "This is not available"
    assert problem.details == "ERROR: [youtube] xxxxxxxxxxx: This video is unavailable"
    assert problem.retry is False


def test_missing_yt_dlp_is_explained():
    with pytest.raises(ytdlp.LinkProblem) as caught:
        ytdlp.look_up(VIDEO)
    assert caught.value.problem is errors.NO_YTDLP


def test_a_lookup_that_takes_too_long_is_explained(fake_ytdlp, monkeypatch: pytest.MonkeyPatch):
    def too_slow(command, **kwargs):
        raise subprocess.TimeoutExpired(command, kwargs.get("timeout"))

    monkeypatch.setattr(ytdlp.subprocess, "run", too_slow)
    with pytest.raises(ytdlp.LinkProblem) as caught:
        ytdlp.look_up(VIDEO)
    assert caught.value.problem is errors.TIMED_OUT


@pytest.mark.parametrize(
    ("stderr", "what", "retry"),
    [
        ("ERROR: [generic] Unsupported URL: https://example.com/", "FrostByte cannot read this link", False),
        ("ERROR: [youtube] abc: Private video. Sign in if you've been granted access", "This is private", False),
        ("ERROR: [youtube] abc: Sign in to confirm your age.", "This video is age-restricted", False),
        ("ERROR: [youtube] abc: Sign in to confirm you’re not a bot.", "The site asked FrostByte to prove it is not a robot", True),
        ("ERROR: [youtube] abc: The uploader has not made this video available in your country", "This is not available in your country", False),
        ("ERROR: [generic] x: Unable to download webpage: HTTP Error 404: Not Found", "This is not available", False),
        ("ERROR: [generic] x: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>", "FrostByte could not reach the site", True),
        ("ERROR: [youtube] abc: HTTP Error 429: Too Many Requests", "The site says FrostByte is asking too often", True),
        ("WARNING: something\nERROR: Something nobody expected", "FrostByte could not look up this link", True),
        ("ERROR: Could not copy Chrome cookie database. See https://github.com/yt-dlp/yt-dlp/issues/7271 for more info",
         "FrostByte could not read the browser's sign-in", True),
        ("ERROR: Failed to decrypt with DPAPI. See https://github.com/yt-dlp/yt-dlp/issues/10927 for more info",
         "The browser keeps its sign-in locked", False),
        ('ERROR: could not find edge cookies database in "C:\\Users\\me\\AppData\\Local\\Microsoft\\Edge\\User Data"',
         "FrostByte could not find that browser's sign-in", False),
        ("ERROR: could not find firefox cookies database in C:\\Users\\me\\AppData\\Roaming\\Mozilla\\Firefox\\Profiles",
         "FrostByte could not find that browser's sign-in", False),
        ("ERROR: [youtube] abc: No video formats found!; please report this issue on  https://github.com/yt-dlp/"
         "yt-dlp/issues", "FrostByte needs its JavaScript helper", True),
        ("ERROR: [youtube] abc: n challenge solving failed", "FrostByte needs its JavaScript helper", True),
        ("", "FrostByte could not look up this link", True),
    ],
)
def test_error_wording(stderr: str, what: str, retry: bool):
    problem = errors.from_ytdlp(stderr)
    assert problem.what == what
    assert problem.todo
    assert problem.retry is retry
    assert problem.details


# --- The endpoint -----------------------------------------------------------


def client(tmp_path: Path) -> TestClient:
    return TestClient(create_app(web_dir=tmp_path / "no-web"), base_url="http://localhost")


def test_lookup_endpoint_returns_what_was_found(fake_ytdlp, tmp_path: Path):
    fake_ytdlp.answer(VIDEO, data("video.json"))
    response = client(tmp_path).post("/api/lookup", json={"url": VIDEO})
    assert response.status_code == 200
    body = response.json()
    assert body["kind"] == "video"
    assert body["media"]["audio"]["codec"] == "AAC"


@pytest.mark.parametrize(
    ("setup", "link", "status", "what"),
    [
        ("installed", "not a link", 422, "That does not look like a link"),
        ("missing", VIDEO, 503, "FrostByte needs yt-dlp first"),
        ("installed", VIDEO, 502, "This is not available"),
    ],
)
def test_lookup_endpoint_explains_failures(monkeypatch, tmp_path: Path, setup, link, status, what):
    if setup == "installed":
        make_program(tools.app_path(tools.YTDLP))
        fake = FakeYtdlp()
        fake.answer(VIDEO, error="ERROR: [youtube] abc: Video unavailable")
        monkeypatch.setattr(ytdlp.subprocess, "run", fake)
    response = client(tmp_path).post("/api/lookup", json={"url": link})
    assert response.status_code == status
    detail = response.json()["detail"]
    assert detail["what"] == what
    assert set(detail) == {"what", "todo", "details", "retry", "wait"}


def test_details_endpoint_gives_what_names_are_built_from(fake_ytdlp, tmp_path: Path):
    fake_ytdlp.answer(VIDEO, data("video.json"))
    body = client(tmp_path).post("/api/lookup/details", json={"url": VIDEO}).json()
    assert body["title"] == "Me at the zoo"
    assert body["upload_date"] == "2005-04-24"
    assert body["release_year"] is None
    assert body["chapters"] == [
        {"title": "Intro", "start": 0.0, "end": 5.0},
        {"title": "The cool thing", "start": 5.0, "end": 17.0},
        {"title": "End", "start": 17.0, "end": 19.0},
    ]


def test_details_refuse_a_playlist(fake_ytdlp, tmp_path: Path):
    fake_ytdlp.answer(VIDEO, data("playlist_flat.json"))
    response = client(tmp_path).post("/api/lookup/details", json={"url": VIDEO})
    assert response.status_code == 502
    assert response.json()["detail"]["what"] == "That is a playlist, not one video"


@pytest.mark.parametrize(
    ("what", "words"),
    [
        (errors.ROBOT_CHECK, "open the site in Firefox"),
        (errors.AGE_CHECK, "Sign in to the site in Firefox with an account that can watch it"),
        (errors.MEMBERS_ONLY, "Sign in to the site in Firefox with a member's account"),
    ],
)
def test_problems_signing_in_could_fix_say_what_to_do_once_signed_in(what: str, words: str):
    problem = errors.Problem(what, "Turn on Sign in through your browser in Settings.")
    assert errors.for_signin(problem, None) is problem
    signed_in = errors.for_signin(problem, "Firefox")
    assert words in signed_in.todo and signed_in.retry is True


def test_other_problems_are_not_changed_by_signing_in():
    assert errors.for_signin(errors.TIMED_OUT, "Firefox") is errors.TIMED_OUT


class StillRunning:
    pid = 4242

    def __init__(self) -> None:
        self.killed = False

    def poll(self):
        return None

    def kill(self) -> None:
        self.killed = True


def test_cancel_stops_yt_dlp_and_what_it_started_on_windows(monkeypatch):
    asked: list[list[str]] = []
    monkeypatch.setattr(ytdlp.sys, "platform", "win32")
    monkeypatch.setattr(ytdlp.subprocess, "run", lambda command, **_: asked.append(command))
    download = ytdlp.Download(["yt-dlp"])
    process = StillRunning()
    download._process = process
    download.cancel()
    assert download.cancelled
    assert asked == [["taskkill", "/T", "/F", "/PID", "4242"]]
    assert process.killed


def test_cancel_stops_the_whole_group_elsewhere(monkeypatch):
    stopped: list[int] = []
    monkeypatch.setattr(ytdlp.sys, "platform", "linux")
    monkeypatch.setattr(ytdlp.os, "killpg", lambda group, _signal: stopped.append(group), raising=False)
    download = ytdlp.Download(["yt-dlp"])
    download._process = StillRunning()
    download.cancel()
    assert stopped == [4242]

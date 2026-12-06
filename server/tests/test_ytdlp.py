"""Tests for running yt-dlp to look up a link, the /api/lookup endpoint, and the error wording."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conftest import make_program
from frostbyte import errors, tools, ytdlp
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

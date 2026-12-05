"""Tests for the server itself: /api/health, fetching tools, and serving the web screens."""

from __future__ import annotations

import hashlib
import tomllib
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from conftest import YTDLP_OUTPUT, FakeRun
from frostbyte import __version__, tools
from frostbyte.app import create_app


def client_for(app) -> TestClient:
    # FrostByte only answers to "localhost", the way a browser on the same computer asks.
    return TestClient(app, base_url="http://localhost")


@pytest.fixture
def no_web(tmp_path: Path) -> Path:
    return tmp_path / "no-web-screens-built"


def test_health_with_nothing_installed(monkeypatch, no_web: Path):
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp.exe")
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: None)
    response = client_for(create_app(web_dir=no_web)).get("/api/health")

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["app"] == {"name": "FrostByte", "version": __version__}
    assert body["ready"] is False
    assert body["fetching"] is False

    ytdlp = body["tools"]["ytdlp"]
    assert ytdlp["name"] == "yt-dlp"
    assert ytdlp["state"] == "missing"
    assert ytdlp["version"] is None
    assert ytdlp["path"] is None
    assert ytdlp["can_download"] is True
    assert ytdlp["download"]["state"] == "idle"

    ffmpeg = body["tools"]["ffmpeg"]
    assert ffmpeg["state"] == "missing"
    assert ffmpeg["can_download"] is False
    assert ffmpeg["help"]


def test_health_with_both_tools_ready(installed: dict[str, Path], no_web: Path):
    body = client_for(create_app(web_dir=no_web)).get("/api/health").json()
    assert body["ready"] is True
    assert body["tools"]["ytdlp"]["version"] == "2026.11.23"
    assert body["tools"]["ytdlp"]["path"] == str(installed[tools.YTDLP])
    assert body["tools"]["ytdlp"]["source"] == "app"
    assert body["tools"]["ffmpeg"]["version"] == "N-122041-g5a1e6afeb0-20261204"
    assert body["tools"]["ffmpeg"]["path"] == str(installed[tools.FFMPEG])


def test_health_is_not_ready_when_a_tool_will_not_run(installed, fake_run: FakeRun, no_web: Path):
    del fake_run.outputs[str(installed[tools.FFMPEG])]
    body = client_for(create_app(web_dir=no_web)).get("/api/health").json()
    assert body["ready"] is False
    assert body["tools"]["ffmpeg"]["state"] == "broken"
    assert body["tools"]["ytdlp"]["state"] == "ready"


def test_health_says_where_files_are_saved(no_web: Path):
    saving_to = client_for(create_app(web_dir=no_web)).get("/api/health").json()["saving_to"]
    assert saving_to["computer"]
    assert Path(saving_to["folder"]).is_absolute()


def test_fetch_downloads_the_missing_tool_and_health_shows_it(monkeypatch, fake_run, no_web):
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp-test")
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: None)
    program = b"pretend this is yt-dlp"
    files = {
        tools.YTDLP_RELEASE + "yt-dlp-test": program,
        tools.YTDLP_RELEASE + tools.YTDLP_CHECKSUMS: (
            f"{hashlib.sha256(program).hexdigest()}  yt-dlp-test\n".encode()
        ),
    }

    def handler(request: httpx.Request) -> httpx.Response:
        content = files.get(str(request.url))
        return httpx.Response(200, content=content) if content else httpx.Response(404)

    fetcher = tools.Fetcher(lambda: httpx.Client(transport=httpx.MockTransport(handler)))
    fake_run.set(tools.app_path(tools.YTDLP), YTDLP_OUTPUT)
    client = client_for(create_app(web_dir=no_web, fetcher=fetcher))

    started = client.post("/api/tools/fetch")
    assert started.status_code == 202
    assert started.json()["tools"]["ytdlp"]["download"]["state"] != "idle"

    fetcher.wait(10)
    ytdlp = client.get("/api/health").json()["tools"]["ytdlp"]
    assert ytdlp["download"]["state"] == "done"
    assert ytdlp["state"] == "ready"
    assert ytdlp["version"] == "2026.11.23"
    assert ytdlp["source"] == "app"


def test_requests_addressed_to_another_host_are_refused(no_web: Path):
    client = TestClient(create_app(web_dir=no_web), base_url="http://evil.example")
    assert client.get("/api/health").status_code == 400


def test_serves_the_built_web_screens(tmp_path: Path):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>FrostByte</title>", encoding="utf-8")
    (web / "assets" / "app-abc123.js").write_text("console.log('hi')", encoding="utf-8")
    client = client_for(create_app(web_dir=web))

    page = client.get("/")
    assert page.status_code == 200
    assert "FrostByte" in page.text
    assert page.headers["cache-control"] == "no-cache"

    script = client.get("/assets/app-abc123.js")
    assert script.status_code == 200
    assert "cache-control" not in script.headers

    assert client.get("/api/health").status_code == 200  # the API still wins over the files


def test_explains_itself_when_the_web_screens_are_not_built(no_web: Path):
    page = client_for(create_app(web_dir=no_web)).get("/")
    assert page.status_code == 200
    assert "have not been built yet" in page.text


def test_version_matches_pyproject():
    pyproject = Path(__file__).resolve().parents[1] / "pyproject.toml"
    declared = tomllib.loads(pyproject.read_text(encoding="utf-8"))["project"]["version"]
    assert declared == __version__

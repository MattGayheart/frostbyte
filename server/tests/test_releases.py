"""Tests for telling the person when a newer FrostByte is out."""

from __future__ import annotations

import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from frostbyte import __version__, releases, store
from frostbyte.app import create_app

NEWER = "99.0.0"


def client_for(app) -> TestClient:
    return TestClient(app, base_url="http://localhost")


class KnownLatest(releases.UpdateCheck):
    """Knows the newest release without going online, and counts the checks asked for."""

    def __init__(self, latest: str | None) -> None:
        super().__init__(client_factory=lambda: (_ for _ in ()).throw(AssertionError("went online")))
        self._latest = latest
        self.asked = 0

    def check_soon(self) -> None:
        self.asked += 1


@pytest.fixture
def no_web(tmp_path: Path) -> Path:
    return tmp_path / "no-web"


def redirecting_to(tag: str | None, status: int = 200) -> httpx.Client:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/releases/latest") and tag:
            return httpx.Response(302, headers={"Location": f"https://github.com/{releases.REPOSITORY}/releases/tag/{tag}"})
        return httpx.Response(status)

    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)


@pytest.mark.parametrize(
    ("tag", "found"),
    [("v0.6.0", "0.6.0"), ("1.2.3", "1.2.3"), ("nightly", None), (None, None)],
)
def test_the_latest_release_is_read_from_where_github_redirects(tag: str | None, found: str | None):
    with redirecting_to(tag) as client:
        assert releases.latest_frostbyte(client) == found


def test_being_offline_is_not_a_problem():
    def offline(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no network", request=request)

    check = releases.UpdateCheck(client_factory=lambda: httpx.Client(transport=httpx.MockTransport(offline)))
    assert check.check_now() is None
    check._latest = "0.6.0"
    assert check.check_now() == "0.6.0"  # the last answer stays


@pytest.mark.parametrize(
    ("candidate", "current", "newer"),
    [("0.6.0", "0.5.0", True), ("0.10.0", "0.9.9", True), ("0.5.0", "0.5.0", False), ("0.4.9", "0.5.0", False), ("x", "0.5.0", False)],
)
def test_versions_compare_as_numbers(candidate: str, current: str, newer: bool):
    assert releases.is_newer(candidate, current) is newer


def test_health_tells_about_a_newer_frostbyte(no_web: Path):
    app = client_for(create_app(web_dir=no_web, update_check=KnownLatest(NEWER))).get("/api/health").json()["app"]
    assert app["version"] == __version__
    assert app["packaged"] is False  # the tests run from the source code
    assert app["update"] == {
        "version": NEWER,
        "url": f"https://github.com/{releases.REPOSITORY}/releases/tag/v{NEWER}",
        "dismissed": False,
    }


@pytest.mark.parametrize("latest", [None, __version__, "0.0.1"])
def test_nothing_is_said_without_a_newer_frostbyte(no_web: Path, latest: str | None):
    health = client_for(create_app(web_dir=no_web, update_check=KnownLatest(latest))).get("/api/health").json()
    assert health["app"]["update"] is None


def test_not_now_hides_that_version_until_a_newer_one(no_web: Path):
    check = KnownLatest(NEWER)
    client = client_for(create_app(web_dir=no_web, update_check=check))
    assert client.put("/api/settings", json={"dismiss_update": NEWER}).status_code == 200
    assert client.get("/api/health").json()["app"]["update"]["dismissed"] is True
    check._latest = "99.1.0"
    assert client.get("/api/health").json()["app"]["update"]["dismissed"] is False


def test_checking_can_be_turned_off_and_on(no_web: Path):
    check = KnownLatest(NEWER)
    client = client_for(create_app(web_dir=no_web, update_check=check))
    assert client.get("/api/settings").json()["check_updates"] is True
    assert client.put("/api/settings", json={"check_updates": False}).json()["check_updates"] is False
    assert client.get("/api/health").json()["app"]["update"] is None
    assert check.asked == 0
    client.put("/api/settings", json={"check_updates": True})
    assert check.asked == 1  # turning it back on checks without waiting a day
    assert store.load_settings()["check_updates"] is True


def test_the_regular_check_only_asks_when_wanted():
    answers = iter(["v0.6.0", "v0.7.0"])
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/releases/latest"):
            tag = next(answers)
            asked.append(tag)
            return httpx.Response(302, headers={"Location": f"https://github.com/x/y/releases/tag/{tag}"})
        return httpx.Response(200)

    check = releases.UpdateCheck(
        client_factory=lambda: httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True),
        every=0.01,
    )
    wanted = {"yes": False}
    check.start(lambda: wanted["yes"])
    try:
        time.sleep(0.2)
        assert asked == []
        wanted["yes"] = True
        for _ in range(300):
            if len(asked) == 2:
                break
            time.sleep(0.01)
    finally:
        check.stop()
    assert check.latest == "0.7.0"

"""Whether a newer FrostByte is out, from its releases on GitHub.

FrostByte asks once when it starts and then every 6 hours, unless the person
turned this off in Settings. It only says so: updating is downloading the new
release and putting it in place of the old one (see "Read me.txt"), since a
running program cannot replace its own files.
"""

from __future__ import annotations

import re
import sys
import threading
from collections.abc import Callable

import httpx

from . import __version__, tools

REPOSITORY = "MattGayheart/frostbyte"
LATEST = f"https://github.com/{REPOSITORY}/releases/latest"
CHECK_EVERY = 6 * 60 * 60  # seconds: every 6 hours

_VERSION = re.compile(r"^v?(\d+\.\d+\.\d+)$")


def release_page(version: str) -> str:
    """The page for one release, with what is new and its downloads."""
    return f"https://github.com/{REPOSITORY}/releases/tag/v{version}"


def version_key(version: str) -> tuple[int, ...]:
    return tuple(int(part) for part in version.split("."))


def is_newer(candidate: str, current: str) -> bool:
    try:
        return version_key(candidate) > version_key(current)
    except ValueError:
        return False


def latest_frostbyte(client: httpx.Client) -> str | None:
    """The newest FrostByte released, such as "0.6.0", or None when it cannot be found out.

    GitHub's "latest release" page redirects to the release's tag, so one HEAD
    request answers it, without the API and its rate limit.
    """
    try:
        response = client.head(LATEST)
        response.raise_for_status()
    except httpx.HTTPError:
        return None
    found = _VERSION.match(response.url.path.rstrip("/").rsplit("/", 1)[-1])
    return found.group(1) if found else None


def packaged() -> bool:
    """True for the downloaded app, False when running from the source code."""
    return bool(getattr(sys, "frozen", False))


class UpdateCheck:
    """Looks for a newer FrostByte in the background: when started, then every 6 hours."""

    def __init__(
        self,
        client_factory: Callable[[], httpx.Client] = tools.new_client,
        every: float = CHECK_EVERY,
    ) -> None:
        self._client_factory = client_factory
        self._every = every
        self._latest: str | None = None
        self._wake = threading.Event()
        self._stopped = threading.Event()
        self._thread: threading.Thread | None = None

    @property
    def latest(self) -> str | None:
        """The newest FrostByte released, once it has been checked."""
        return self._latest

    def check_now(self) -> str | None:
        """Ask GitHub now. Being offline is never a problem: the last answer stays."""
        try:
            with self._client_factory() as client:
                found = latest_frostbyte(client)
        except Exception:  # noqa: BLE001 - being offline must never stop FrostByte
            found = None
        if found:
            self._latest = found
        return self._latest

    def start(self, wanted: Callable[[], bool]) -> None:
        """Check now and then every 6 hours, whenever `wanted()` says the person wants to know."""

        def run() -> None:
            while not self._stopped.is_set():
                if wanted():
                    self.check_now()
                self._wake.wait(self._every)
                self._wake.clear()

        self._thread = threading.Thread(target=run, name="frostbyte-release-check", daemon=True)
        self._thread.start()

    def check_soon(self) -> None:
        """Check without waiting for the day to pass, for when checking is turned back on."""
        self._wake.set()

    def stop(self) -> None:
        self._stopped.set()
        self._wake.set()

    def report(self, wanted: bool, dismissed: str | None) -> dict | None:
        """What the screens show about a newer FrostByte, or None when there is none to tell."""
        latest = self._latest
        if not wanted or not latest or not is_newer(latest, __version__):
            return None
        return {"version": latest, "url": release_page(latest), "dismissed": dismissed == latest}

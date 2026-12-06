"""Notifications on the computer running FrostByte.

When the Downloads list has finished everything it was given, FrostByte says
so once: "5 downloads finished", rather than once per file. Watched channels
and playlists say when they find something new the same way.

Where a notification shows:

* With the icon next to the clock (the packaged app), the icon posts it, as a
  notification from the operating system. That works with no browser open.
* Without the icon (running from the source code), the page on this computer
  shows it as a browser notification, while it is open. It asks for new ones
  from /api/notifications.

Phones get none: a browser only allows notifications on https pages, and
phones reach FrostByte over plain http on the home network.

"Notifications" in Settings turns them all off.
"""

from __future__ import annotations

import itertools
import threading
import time
from collections.abc import Callable

from . import store

KEEP = 50  # recent notifications kept for the page to ask about
NAME_LENGTH = 60  # a long title is cut to this, so a notification stays readable

Post = Callable[[str, str], None]  # (message, title)


def _enabled() -> bool:
    return bool(store.load_settings()["notifications"])


class Notifier:
    def __init__(self, enabled: Callable[[], bool] = _enabled) -> None:
        self._enabled = enabled
        self._post: Post | None = None
        self._lock = threading.Lock()
        self._counter = itertools.count(1)
        self._events: list[dict] = []

    def attach(self, post: Post) -> None:
        """Show notifications through the icon next to the clock from now on."""
        self._post = post

    @property
    def system(self) -> bool:
        """True when the icon next to the clock shows them, so the page need not."""
        return self._post is not None

    def send(self, title: str, message: str) -> bool:
        """Show a notification, unless they are turned off. True if it was sent."""
        if not self._enabled():
            return False
        with self._lock:
            event = {"id": next(self._counter), "title": title, "message": message, "at": time.time()}
            self._events = [*self._events, event][-KEEP:]
        post = self._post
        if post is not None:
            try:
                post(message, title)
            except Exception:  # noqa: BLE001 - a notification must never stop a download
                pass
        return True

    @property
    def latest(self) -> int:
        with self._lock:
            return self._events[-1]["id"] if self._events else 0

    def since(self, after: int) -> list[dict]:
        """The notifications sent after the one numbered `after`, oldest first."""
        with self._lock:
            return [event for event in self._events if event["id"] > after]


def _short(title: str) -> str:
    title = " ".join(title.split())
    return title if len(title) <= NAME_LENGTH else title[: NAME_LENGTH - 1].rstrip() + "…"


def names(titles: list[str], most: int = 2) -> str:
    """ "A", "A and B", or "A, B and 3 more"."""
    shown = [_short(title) for title in titles[:most]]
    rest = len(titles) - len(shown)
    if rest > 0:
        return f"{', '.join(shown)} and {rest} more"
    return " and ".join(shown) if len(shown) <= 2 else f"{', '.join(shown[:-1])} and {shown[-1]}"


def downloads_summary(results: list[dict]) -> tuple[str, str]:
    """The title and message for downloads that have all finished.

    Each result has "title", "state" ("done" or "failed") and, for a failure,
    "problem": what went wrong.
    """
    done = [r["title"] for r in results if r["state"] == "done"]
    failed = [r for r in results if r["state"] == "failed"]
    if not failed:
        if len(done) == 1:
            return "Download finished", f"{_short(done[0])} is saved."
        return f"{len(done)} downloads finished", f"{names(done)} are saved."
    if not done:
        if len(failed) == 1:
            problem = failed[0].get("problem") or "It stopped"
            return "A download failed", f"{_short(failed[0]['title'])}: {problem}. Open FrostByte to try again."
        return f"{len(failed)} downloads failed", f"{names([r['title'] for r in failed])}. Open FrostByte to see why."
    return (
        f"{len(done)} saved, {len(failed)} failed",
        f"Saved: {names(done)}. Failed: {names([r['title'] for r in failed])}. Open FrostByte to try again.",
    )

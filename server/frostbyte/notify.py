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

* With a webhook set in Settings, each one is also posted there, as a Discord
  message. That suits a server, where there is no icon: Discord then shows it
  on every phone and computer. Any address that takes Discord's messages
  works, such as a relay on the home network.

"Notifications" in Settings turns them all off.
"""

from __future__ import annotations

import itertools
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone

import httpx

from . import store

KEEP = 50  # recent notifications kept for the page to ask about
NAME_LENGTH = 60  # a long title is cut to this, so a notification stays readable
WEBHOOK_TIMEOUT = 10  # seconds to wait for a webhook to answer
LONGEST_WAIT = 5  # seconds: the most a webhook that says "too many" is waited for, once
ICON = "https://raw.githubusercontent.com/MattGayheart/frostbyte/main/web/public/icon-192.png"
# The stripe down the side of a Discord message: FrostByte's orange, or red when something went wrong.
COLORS = {"info": 0xFF8A3D, "problem": 0xE5484D}

Post = Callable[[str, str], None]  # (message, title)
Deliver = Callable[[str, dict], None]  # (webhook, message)


def _enabled() -> bool:
    return bool(store.load_settings()["notifications"])


def _webhook() -> str | None:
    return store.load_settings()["webhook"]


def _deliver(webhook: str, message: dict) -> None:
    """Post to the webhook in the background, so a slow one never holds up a download."""
    threading.Thread(target=post_webhook, args=(webhook, message), name="frostbyte-webhook", daemon=True).start()


class Notifier:
    def __init__(
        self,
        enabled: Callable[[], bool] = _enabled,
        webhook: Callable[[], str | None] = _webhook,
        deliver: Deliver = _deliver,
    ) -> None:
        self._enabled = enabled
        self._webhook = webhook
        self._deliver = deliver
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

    def send(
        self, title: str, message: str, *, link: str | None = None, image: str | None = None, tone: str = "info"
    ) -> bool:
        """Show a notification, unless they are turned off. True if it was sent.

        A webhook gets a little more: a link for its title (the new video, say),
        a picture, and red rather than orange for a problem (`tone`).
        """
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
        try:
            webhook = self._webhook()
            if webhook:
                self._deliver(webhook, discord_message(title, message, link=link, image=image, tone=tone))
        except Exception:  # noqa: BLE001 - nor may a webhook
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


def _cut(text: str, most: int) -> str:
    return text if len(text) <= most else text[: most - 1].rstrip() + "…"


def _web(link: str | None) -> str | None:
    return link if isinstance(link, str) and link.startswith(("https://", "http://")) else None


def discord_message(
    title: str, message: str, *, link: str | None = None, image: str | None = None, tone: str = "info"
) -> dict:
    """A notification as a Discord webhook message: one card, from "FrostByte".

    Mentions are turned off, so a video called "@everyone" pings nobody.
    """
    card: dict = {
        "title": _cut(title, 256),
        "description": _cut(message, 4000),
        "color": COLORS.get(tone, COLORS["info"]),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    if _web(link):
        card["url"] = link
    if _web(image):
        card["thumbnail"] = {"url": image}
    return {"username": "FrostByte", "avatar_url": ICON, "embeds": [card], "allowed_mentions": {"parse": []}}


def connected_message() -> dict:
    """What "Send a test" in Settings posts."""
    return discord_message(
        "FrostByte is connected",
        "FrostByte's notifications will show here: when downloads finish, and when a watched channel "
        "or playlist has something new.",
    )


def webhook_hint(webhook: str) -> str:
    """Enough of a webhook to recognise it, such as "discord.com …x9Qz". The rest works
    like a password (anyone with it can post there), so the page is never sent all of it."""
    try:
        host = httpx.URL(webhook).host or "?"
    except Exception:  # noqa: BLE001
        host = "?"
    return f"{host} …{webhook.rstrip('/')[-4:]}"


def _wait_for(answer: httpx.Response) -> float:
    try:
        return float(answer.headers.get("retry-after") or answer.json().get("retry_after") or 1)
    except (ValueError, AttributeError):
        return 1


def post_webhook(webhook: str, message: dict, client: httpx.Client | None = None) -> str | None:
    """Post a message to a webhook. None when it arrived; otherwise what went wrong, in words.

    Told "too many messages" (Discord allows a few a second), it waits once and tries again.
    """
    try:
        host = httpx.URL(webhook).host or webhook
    except Exception:  # noqa: BLE001
        return "That is not a webhook URL. Copy it again from the channel's settings."
    own = client is None
    session = client or httpx.Client(timeout=WEBHOOK_TIMEOUT)
    try:
        answer = session.post(webhook, json=message)
        if answer.status_code == 429:
            wait = _wait_for(answer)
            if wait <= LONGEST_WAIT:
                time.sleep(wait)
                answer = session.post(webhook, json=message)
    except httpx.HTTPError:
        return f"FrostByte could not reach {host}. Check the address, and that {host} is up."
    finally:
        if own:
            session.close()
    if answer.is_success:
        return None
    if answer.status_code in (401, 403, 404):
        return f"{host} says there is no such webhook. It may have been deleted: copy its URL again."
    if answer.status_code == 429:
        return f"{host} says too many messages were sent. Try again in a minute."
    return f"{host} turned the message away (error {answer.status_code})."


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


def downloads_tone(results: list[dict]) -> str:
    """ "problem" when any of them failed."""
    return "problem" if any(r["state"] == "failed" for r in results) else "info"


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

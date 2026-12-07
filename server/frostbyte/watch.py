"""Watching channels and playlists for new videos.

A watch is started from a link on the Watching page, or with "Keep watching
for new videos" in Ready to go. FrostByte looks the channel or playlist up again
every so often (every 15 minutes at the most often, from a set time of day if
one was chosen), and anything it has not seen before is new. Everything listed
when the watch starts counts as seen, so only videos added later are new.

A YouTube channel's Videos tab lists the newest first, so only its newest
videos are listed, however many thousands it has: what is new is what sits
above the newest video seen before. Other lists are read in full each time.

A watch can keep to some of its new videos (Filters): titles with one of some
words in them, or videos longer than some minutes. The others count as seen and
are left out: not downloaded, not kept on the Watching page, not told about.

What happens to new videos is chosen per watch:

* "download": they go on the Downloads list with the choices from steps 1 to 4,
  named the way the layout and clean-ups say (see naming.py; names typed by
  hand belong to one video, so they do not carry over).
* "tell": they wait on the Watching page, and a notification says so.

Either way one notification says what was found (see notify.py). Watches are
kept in watches.json in the data folder and only checked while FrostByte runs;
one that was due while it was closed is checked soon after it starts.
"""

from __future__ import annotations

import json
import re
import threading
import time
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field

from . import errors, jobs, memory, naming, notify, paths, plan, store, ytdlp

UNITS: dict[str, int] = {
    "minutes": 60,
    "hours": 60 * 60,
    "days": 24 * 60 * 60,
    "weeks": 7 * 24 * 60 * 60,
    "months": 30 * 24 * 60 * 60,
    "years": 365 * 24 * 60 * 60,
}
SHORTEST = 15 * 60  # checking more often than this only bothers the site
LONGEST = 10 * UNITS["years"]
TICK = 30.0  # how often the watcher looks for a watch that is due
RETRY_AFTER_PROBLEM = 60 * 60  # a check that failed is tried again after this, or sooner if the watch is
FIRST_CHECK_DELAY = 60.0  # after FrostByte starts, so starting up stays quick
MAX_WATCHES = 100
MAX_KNOWN = 50_000  # videos remembered per watch
MAX_WAITING = 500  # new videos kept for "Download them" on the Watching page
# More new videos than this at once is more likely a site that changed its links
# than a channel that posted them. They wait on the Watching page instead.
MOST_AT_ONCE = 50
# How many of a channel's newest videos each check lists. More new videos than
# this between two checks is more than a channel posts.
NEWEST = 30
MAX_FILTER_WORDS = 20
LONGEST_FILTER = 24 * 60  # minutes

Unit = Literal["minutes", "hours", "days", "weeks", "months", "years"]
Mode = Literal["download", "tell"]


class Every(BaseModel):
    count: int = Field(ge=1, le=9999)
    unit: Unit

    @property
    def seconds(self) -> int:
        return self.count * UNITS[self.unit]


class Filters(BaseModel):
    """Which new videos a watch keeps. Empty: all of them."""

    # A new video is kept when its title has any of these, as a whole word or
    # phrase, in any case. None: any title.
    words: list[str] = Field(default_factory=list, max_length=MAX_FILTER_WORDS)
    # A new video is kept when it is longer than this many minutes. None: any length.
    longer_than: int | None = Field(default=None, ge=1, le=LONGEST_FILTER)

    def tidy(self) -> Filters | None:
        """The same filters with blank and repeated words taken out, or None when nothing is left to filter by."""
        # The same word in another case is the same word, since case is not looked at.
        words: dict[str, str] = {}
        for word in self.words:
            words.setdefault(word.strip().casefold(), word.strip())
        words.pop("", None)
        if any(len(w) > 100 for w in words.values()):
            raise WatchProblem("Keep each word or phrase to 100 letters.")
        if not words and self.longer_than is None:
            return None
        return Filters(words=list(words.values()), longer_than=self.longer_than)


def keeps_title(filters: Filters, title: str) -> bool:
    if not filters.words:
        return True
    return any(re.search(rf"(?<!\w){re.escape(w)}(?!\w)", title, re.IGNORECASE) for w in filters.words)


def keeps_length(filters: Filters, seconds: float | None) -> bool:
    """A video whose length cannot be told is kept, rather than missed."""
    return filters.longer_than is None or seconds is None or seconds > filters.longer_than * 60


class Setup(BaseModel):
    """The choices from steps 1 to 4 that new videos are downloaded with."""

    kind: Literal["video", "audio"]
    quality: Literal["best", "1080", "720", "480"] = "best"
    container: Literal["mp4", "mkv", "webm"] = "mp4"
    sound: Literal["mp3", "m4a", "opus", "flac"] = "mp3"
    extras: plan.Extras = Field(default_factory=plan.Extras)
    place: str | None = Field(default=None, max_length=40)
    layout: naming.Layout = Field(default_factory=naming.Layout)
    cleanups: naming.Cleanups = Field(default_factory=naming.Cleanups)
    quality_label: str = Field(default="", max_length=20)  # "1080p", for the Quality piece


class NewWatch(BaseModel):
    url: str = Field(max_length=ytdlp.MAX_LINK_LENGTH)
    title: str = Field(max_length=500)
    channel: str | None = Field(default=None, max_length=500)
    thumbnail: str | None = Field(default=None, max_length=2000)
    every: Every
    mode: Mode = "download"
    # Every video listed now, by link. They are never new.
    known: list[str] = Field(default_factory=list, max_length=MAX_KNOWN)
    playlist_size: int = Field(default=0, ge=0)
    setup: Setup
    # The person was told this is already watched and chose to watch it again,
    # with other choices, say: once as video and once as audio.
    again: bool = False
    filters: Filters | None = None


class LinkWatch(BaseModel):
    """Add on the Watching page: a link, how often and from when, and what new videos are saved as.

    The extras and name clean-ups come from the setup saved last. Each new video
    is saved in a folder named after the watch.
    """

    url: str = Field(max_length=ytdlp.MAX_LINK_LENGTH)
    title: str = Field(default="", max_length=500)
    every: Every
    # The first check, in seconds since 1970, then every so often from it. None: one "every" from now.
    start: float | None = Field(default=None, ge=0)
    mode: Mode = "download"
    kind: Literal["video", "audio"] = "video"
    quality: Literal["best", "1080", "720", "480"] = "best"
    container: Literal["mp4", "mkv", "webm"] = "mp4"
    sound: Literal["mp3", "m4a", "opus", "flac"] = "mp3"
    place: str | None = Field(default=None, max_length=40)
    again: bool = False
    filters: Filters | None = None


class WatchChange(BaseModel):
    """What Edit on the Watching page can change. Left out, it stays as it is."""

    title: str | None = Field(default=None, max_length=500)
    every: Every | None = None
    # A set time to check from, in seconds since 1970; 0 takes it away.
    start: float | None = Field(default=None, ge=0)
    mode: Mode | None = None
    paused: bool | None = None
    place: str | None = Field(default=None, max_length=40)
    kind: Literal["video", "audio"] | None = None
    quality: Literal["best", "1080", "720", "480"] | None = None
    container: Literal["mp4", "mkv", "webm"] | None = None
    sound: Literal["mp3", "m4a", "opus", "flac"] | None = None
    # Empty filters take them away.
    filters: Filters | None = None


class JustALink(BaseModel):
    url: str = Field(max_length=ytdlp.MAX_LINK_LENGTH)


class WatchProblem(Exception):
    """A change that cannot be made. ``message`` is written for people."""

    def __init__(self, message: str, status: int = 422) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def every_problem(every: Every) -> str | None:
    if every.seconds < SHORTEST:
        return "Check every 15 minutes at the most often, so the site does not see FrostByte as a robot."
    if every.seconds > LONGEST:
        return "Check at least once every 10 years."
    return None


_SAME_LISTS = ("/videos", "/featured")  # a channel's own page lists the same videos
_CHANNEL_HOME = re.compile(
    r"^(https?://(?:(?:www|m)\.)?youtube\.com/(?:@[^/?#]+|channel/[^/?#]+|c/[^/?#]+|user/[^/?#]+))/?$", re.IGNORECASE
)


_NEWEST_FIRST = re.compile(
    r"^https?://(?:(?:www|m)\.)?youtube\.com/(?:@[^/?#]+|channel/[^/?#]+|c/[^/?#]+|user/[^/?#]+)/(?:videos|shorts|streams)/?$",
    re.IGNORECASE,
)


def newest_first(url: str) -> bool:
    """A channel's Videos, Shorts or Live tab: newest first, so only the top needs listing."""
    return bool(_NEWEST_FIRST.match(url.strip()))


def next_check(start: float, every: Every, now: float) -> float:
    """The first time after ``now`` that is ``start`` plus some number of ``every``.

    A day or longer keeps the time of day on the clock, so "every day at 6 PM"
    stays at 6 PM when the clocks change.
    """
    if start > now:
        return start
    if every.unit in ("minutes", "hours"):
        steps = int((now - start) // every.seconds) + 1
        return start + steps * every.seconds
    days = every.seconds // UNITS["days"]
    first = datetime.fromtimestamp(start)  # the clock on the wall, so whole days keep the time

    def at(steps: int) -> float:
        return (first + timedelta(days=days * steps)).timestamp()

    steps = int((now - start) // every.seconds)  # off by at most a clock change
    while steps > 0 and at(steps) > now:
        steps -= 1
    while at(steps) <= now:
        steps += 1
    return at(steps)


def link_setup(new: LinkWatch) -> Setup:
    """What new videos from a watch added by link are saved as: the choices on the form,
    with the extras and clean-ups saved last, in a folder named after the watch."""
    saved = memory.remembered()["setup"]
    extras = dict(saved["extras"])
    if extras.get("subtitle_languages") is None:
        extras["subtitle_languages"] = ["en"]  # "the usual"
    return Setup(
        kind=new.kind,
        quality=new.quality,
        container=new.container,
        sound=new.sound,
        extras=plan.Extras(**extras),
        place=new.place,
        layout=naming.Layout(folders=[["playlist"]], file=["title"]),
        cleanups=naming.Cleanups(**saved["cleanups"]),
        quality_label="" if new.quality == "best" else f"{new.quality}p",
    )


def videos_tab(url: str) -> str:
    """The link to watch for a channel.

    A YouTube channel's own address lists its tabs (Videos, Live, Shorts) rather
    than its videos, and those never change, so nothing new would ever turn up.
    Its Videos tab is watched instead. Other links stay as they are.
    """
    home = _CHANNEL_HOME.match(url.strip())
    return f"{home.group(1)}/videos" if home else url


def same_link(url: str) -> str:
    """What two links to the same channel or playlist have in common.

    youtube.com/@Wanderer, https://www.youtube.com/@wanderer/videos/ and
    m.youtube.com/@wanderer all come out the same. The rest of a link is kept as
    it is, since a playlist's id tells upper and lower case apart.
    """
    parts = urlsplit(url.strip() if "://" in url else "https://" + url.strip())
    host = parts.netloc.lower()
    for prefix in ("www.", "m."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    path = parts.path.rstrip("/")
    if host == "youtube.com":
        path = path.casefold()  # handles are the same in any case
        for tail in _SAME_LISTS:
            if path.startswith("/@") and path.endswith(tail):
                path = path[: -len(tail)]
    return f"{host}{path}?{parts.query}" if parts.query else f"{host}{path}"


def watches_path():
    return paths.data_dir() / "watches.json"


def _load() -> list[dict]:
    try:
        saved = json.loads(watches_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    if not isinstance(saved, list):
        return []
    out = []
    for entry in saved:
        if not isinstance(entry, dict) or not isinstance(entry.get("id"), str):
            continue
        try:
            Every(**entry["every"])
            Setup(**entry["setup"])
        except (TypeError, KeyError, ValueError):
            continue  # damaged by hand, or written by a different FrostByte
        _to_videos_tab(entry)
        out.append(entry)
    return out


def _to_videos_tab(watch: dict) -> None:
    """Watch a channel's Videos tab. What it has seen are tabs, so its next check starts afresh."""
    tab = videos_tab(watch["url"])
    if tab != watch["url"]:
        watch["url"] = tab
        watch["rebase"] = True


LookUp = Callable[[str], dict]
ListVideos = Callable[[str, int | None], dict]


class Watcher:
    def __init__(
        self,
        queue: jobs.Queue,
        notifier: notify.Notifier,
        look_up: ListVideos = ytdlp.list_videos,
        details: LookUp = ytdlp.details,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._queue = queue
        self._notifier = notifier
        self._look_up = look_up
        self._details = details
        self._clock = clock
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._stopped = threading.Event()
        self._checking: set[str] = set()
        self._thread: threading.Thread | None = None
        self._watches = _load()
        # While this says so, no check starts: a helper tool is being replaced.
        self.held: Callable[[], bool] = lambda: False

    # --- the list -----------------------------------------------------------

    def _save(self) -> None:
        store._write_json(watches_path(), self._watches)

    def _find(self, watch_id: str) -> dict | None:
        return next((w for w in self._watches if w["id"] == watch_id), None)

    def _public(self, watch: dict) -> dict:
        setup = Setup(**watch["setup"])
        try:
            _, place_name, _ = memory.find_place(setup.place)
        except memory.MemoryProblem:
            place_name = None
        what = plan.describe(plan.DownloadPlan(kind=setup.kind, quality=setup.quality, container=setup.container, sound=setup.sound, items=[]))
        return {
            "id": watch["id"],
            "url": watch["url"],
            "title": watch["title"],
            "channel": watch.get("channel"),
            "thumbnail": watch.get("thumbnail"),
            "every": watch["every"],
            "start": watch.get("start"),
            "mode": watch["mode"],
            "paused": watch["paused"],
            "created": watch["created"],
            "last_checked": watch.get("last_checked"),
            "next_check": watch.get("next_check"),
            "checking": watch["id"] in self._checking,
            "problem": watch.get("problem"),
            "waiting": [{"url": v["url"], "title": v["title"]} for v in watch.get("waiting", [])],
            "last_new": watch.get("last_new"),
            "what": what,
            "place": place_name,
            "filters": watch.get("filters"),
            # For Edit: what new videos become, and the save location's id.
            "choices": {
                "kind": setup.kind,
                "quality": setup.quality,
                "container": setup.container,
                "sound": setup.sound,
                "place": setup.place if place_name else None,
            },
        }

    def snapshot(self) -> list[dict]:
        with self._lock:
            return [self._public(w) for w in self._watches]

    def get(self, watch_id: str) -> dict | None:
        with self._lock:
            watch = self._find(watch_id)
            return self._public(watch) if watch else None

    def _listing(self, url: str) -> dict:
        """What the link lists now: the newest few on a channel's tab, otherwise all of it."""
        return self._look_up(url, NEWEST if newest_first(url) else None)

    def preview(self, url: str) -> dict:
        """Add, before anything is set: what the link is, its newest video, and any watch of it already."""
        try:
            link = videos_tab(ytdlp.clean_link(url))
        except ytdlp.LinkProblem as failure:
            raise WatchProblem(failure.problem.what) from failure
        try:
            found = self._look_up(link, 5)
        except ytdlp.LinkProblem as failure:
            raise WatchProblem(f"{failure.problem.what}. {failure.problem.todo}".strip(), 502) from failure
        if found.get("kind") != "playlist":
            raise WatchProblem("This link is one video. Watch a channel or a playlist for its new videos.")
        latest = next((e for e in _usable(found) if not e.get("upcoming")), None)
        return {
            "url": link,
            "title": found.get("title") or link,
            "channel": found.get("channel"),
            "thumbnail": found.get("thumbnail"),
            "newest_first": newest_first(link),
            "latest": {"title": latest["title"], "url": latest["url"]} if latest and newest_first(link) else None,
            "same": self.same(link),
        }

    def add_link(self, new: LinkWatch) -> dict:
        """Add on the Watching page: list what is there now, which all counts as seen, and watch it."""
        problem = every_problem(new.every)
        if problem:
            raise WatchProblem(problem)
        try:
            link = videos_tab(ytdlp.clean_link(new.url))
        except ytdlp.LinkProblem as failure:
            raise WatchProblem(failure.problem.what) from failure
        if not new.again and self.same(link):
            raise WatchProblem("FrostByte is already watching this.", 409)
        try:
            found = self._listing(link)
        except ytdlp.LinkProblem as failure:
            raise WatchProblem(f"{failure.problem.what}. {failure.problem.todo}".strip(), 502) from failure
        if found.get("kind") != "playlist":
            raise WatchProblem("This link is one video. Watch a channel or a playlist for its new videos.")
        # A premiere that has not started is not seen yet: it is new once it can be saved.
        known = [e["url"] for e in _usable(found) if not e.get("upcoming")]
        return self.add(
            NewWatch(
                url=link,
                title=new.title.strip() or found.get("title") or link,
                channel=found.get("channel"),
                thumbnail=found.get("thumbnail"),
                every=new.every,
                mode=new.mode,
                known=known[-MAX_KNOWN:],
                playlist_size=len(found.get("entries") or []),
                setup=link_setup(new),
                again=new.again,
                filters=new.filters,
            ),
            start=new.start,
        )

    def add(self, new: NewWatch, start: float | None = None) -> dict:
        problem = every_problem(new.every)
        if problem:
            raise WatchProblem(problem)
        try:
            url = ytdlp.clean_link(new.url)
        except ytdlp.LinkProblem as failure:
            raise WatchProblem(failure.problem.what) from failure
        try:
            place_id, _, _ = memory.find_place(new.setup.place)
        except memory.MemoryProblem as failure:
            raise WatchProblem(failure.message) from failure
        setup = new.setup.model_copy(update={"place": place_id})
        filters = new.filters.tidy() if new.filters else None
        now = self._clock()
        with self._lock:
            if len(self._watches) >= MAX_WATCHES:
                raise WatchProblem(f"FrostByte can watch {MAX_WATCHES} channels and playlists at once. Stop watching one first.")
            if not new.again and any(same_link(w["url"]) == same_link(url) for w in self._watches):
                raise WatchProblem("FrostByte is already watching this.", 409)
            watch = {
                "id": uuid.uuid4().hex[:12],
                "url": url,
                "title": new.title.strip() or url,
                "channel": new.channel,
                "thumbnail": new.thumbnail,
                "every": new.every.model_dump(),
                "mode": new.mode,
                "paused": False,
                "setup": setup.model_dump(),
                "known": list(dict.fromkeys(new.known))[-MAX_KNOWN:],
                "playlist_size": new.playlist_size or len(new.known),
                "created": now,
                "last_checked": now,  # the page just looked it up
                "next_check": next_check(start, new.every, now) if start else now + new.every.seconds,
                "start": start,
                "problem": None,
                "waiting": [],
                "last_new": None,
                "filters": filters.model_dump() if filters else None,
            }
            _to_videos_tab(watch)
            self._watches.append(watch)
            self._save()
            return self._public(watch)

    def same(self, url: str) -> list[dict]:
        """The watches of this channel or playlist, however the link was written."""
        try:
            key = same_link(ytdlp.clean_link(url))
        except ytdlp.LinkProblem as failure:
            raise WatchProblem(failure.problem.what) from failure
        with self._lock:
            return [self._public(w) for w in self._watches if same_link(w["url"]) == key]

    def change(self, watch_id: str, change: WatchChange) -> dict | None:
        place_id = None
        if change.place is not None:
            try:
                place_id, _, _ = memory.find_place(change.place)
            except memory.MemoryProblem as failure:
                raise WatchProblem(failure.message) from failure
        if change.title is not None and not change.title.strip():
            raise WatchProblem("Type a name for it.")
        filters = change.filters.tidy() if change.filters else None
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                return None
            if change.title is not None:
                watch["title"] = change.title.strip()
            setup = dict(watch["setup"])
            if place_id is not None:
                setup["place"] = place_id
            for field in ("kind", "container", "sound"):
                value = getattr(change, field)
                if value is not None:
                    setup[field] = value
            if change.quality is not None and change.quality != setup["quality"]:
                setup["quality"] = change.quality
                # For the Quality piece. How high "best" is depends on each video, so it says nothing.
                setup["quality_label"] = "" if change.quality == "best" else f"{change.quality}p"
            watch["setup"] = Setup(**setup).model_dump()
            if change.every is not None:
                problem = every_problem(change.every)
                if problem:
                    raise WatchProblem(problem)
                watch["every"] = change.every.model_dump()
            if change.start is not None:
                watch["start"] = change.start or None
            if change.every is not None or change.start is not None:
                every = Every(**watch["every"])
                if watch.get("start"):
                    watch["next_check"] = next_check(watch["start"], every, self._clock())
                else:
                    watch["next_check"] = (watch.get("last_checked") or self._clock()) + every.seconds
            if change.mode is not None:
                watch["mode"] = change.mode
            if change.filters is not None:
                watch["filters"] = filters.model_dump() if filters else None
            if change.paused is not None:
                watch["paused"] = change.paused
                if not change.paused and (watch.get("next_check") or 0) < self._clock():
                    watch["next_check"] = self._clock()  # overdue: check now it is back on
            self._save()
        self._wake.set()
        return self.get(watch_id)

    def remove(self, watch_id: str) -> bool:
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                return False
            self._watches.remove(watch)
            self._save()
            return True

    def check_soon(self, watch_id: str) -> dict | None:
        """"Check now": the watcher checks it next, in the background."""
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                return None
            watch["next_check"] = self._clock()
            watch["checking_asked"] = True  # even while paused
            self._checking.add(watch_id)
        self._wake.set()
        return self.get(watch_id)

    def dismiss(self, watch_id: str) -> dict | None:
        """Forget the new videos waiting on the Watching page. They stay seen."""
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                return None
            watch["waiting"] = []
            self._save()
        return self.get(watch_id)

    def download_waiting(self, watch_id: str, background: bool = True) -> dict | None:
        """Download the new videos waiting on the Watching page, with the watch's choices.

        Names may need each video's details, one lookup each, so this carries on
        in the background; the watch shows as busy until they are on the list.
        """
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                return None
            if not watch.get("waiting"):
                raise WatchProblem("Nothing new is waiting to download.", 409)
            if watch_id in self._checking:
                raise WatchProblem("FrostByte is checking this right now. Try again in a moment.", 409)
            self._checking.add(watch_id)
        if background:
            threading.Thread(target=self._download_waiting, args=(watch_id,), daemon=True).start()
        else:
            self._download_waiting(watch_id)
        return self.get(watch_id)

    def _download_waiting(self, watch_id: str) -> None:
        try:
            with self._lock:
                watch = self._find(watch_id)
                if watch is None:
                    return
                waiting = list(watch.get("waiting", []))
                snapshot = dict(watch)
            added, kept, problem = self._download(snapshot, waiting)
            with self._lock:
                watch = self._find(watch_id)
                if watch is not None:
                    added_urls = {v["url"] for v in waiting} - {v["url"] for v in kept}
                    watch["waiting"] = [v for v in watch.get("waiting", []) if v["url"] not in added_urls]
                    watch["problem"] = _problem(problem, bool(added)) if problem else None
                    self._save()
        finally:
            with self._lock:
                self._checking.discard(watch_id)

    # --- checking -----------------------------------------------------------

    def start(self) -> None:
        if self._thread is None:
            self._thread = threading.Thread(target=self._loop, name="frostbyte-watch", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        self._stopped.set()
        self._wake.set()

    def _loop(self) -> None:
        # Starting up comes first: a watch that was due while FrostByte was closed waits a
        # minute, unless Check now is pressed sooner.
        self._wake.wait(FIRST_CHECK_DELAY)
        self._wake.clear()
        while not self._stopped.is_set():
            self.check_due()
            self._wake.wait(TICK)
            self._wake.clear()

    def due(self) -> list[str]:
        now = self._clock()
        with self._lock:
            return [
                w["id"]
                for w in self._watches
                if (not w["paused"] or w.get("checking_asked")) and (w.get("next_check") or 0) <= now
            ]

    def check_due(self) -> None:
        for watch_id in self.due():
            if self._stopped.is_set() or self.held():
                return
            self.check(watch_id)

    def check(self, watch_id: str) -> None:
        """Look a watch up again, and download or keep what is new."""
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                self._checking.discard(watch_id)
                return
            self._checking.add(watch_id)
            url = watch["url"]
        try:
            found = self._listing(url)
            if found.get("kind") != "playlist":
                raise ytdlp.LinkProblem(
                    errors.Problem(
                        "This link no longer lists videos",
                        "The channel or playlist may have moved. Look it up again and start a new watch.",
                    )
                )
        except ytdlp.LinkProblem as failure:
            self._checked(watch_id, problem=failure.problem.as_dict())
            return
        except Exception as failure:  # noqa: BLE001 - a broken check must not stop the others
            self._checked(watch_id, problem=errors.Problem("FrostByte could not check this", "It tries again later.", str(failure)).as_dict())
            return

        # A premiere that has not started is left for a later check, when it can be saved.
        entries = [e for e in _usable(found) if not e.get("upcoming")]
        with self._lock:
            watch = self._find(watch_id)
            if watch is None:
                self._checking.discard(watch_id)
                return
            if watch.pop("rebase", False):
                # It was set up from what the channel's own address lists, its tabs. Everything
                # its Videos tab lists now counts as seen, as if the watch had started with it.
                watch["known"] = list(dict.fromkeys(e["url"] for e in entries))[-MAX_KNOWN:]
            known = set(watch["known"])
            if newest_first(url):
                # Newest first: what is new sits above the newest video seen before. One taken
                # down further along does not make an older video look new.
                above: list[dict] = []
                for entry in entries:
                    if entry["url"] in known:
                        break
                    above.append(entry)
                new = list(reversed(above))  # oldest first, the order they were posted
            else:
                new = [e for e in entries if e["url"] not in known]
            new = list({e["url"]: e for e in new}.values())
            watch["known"] = [*watch["known"], *(e["url"] for e in new)][-MAX_KNOWN:]
            watch["playlist_size"] = len(found.get("entries") or [])
            watch["playlist_title"] = found.get("title") or watch["title"]
            if found.get("channel"):
                watch["channel"] = found["channel"]
            snapshot = dict(watch)
        found_new = len(new)
        new = self._filtered(snapshot, new)
        left_out = found_new - len(new)
        videos = [
            {"url": e["url"], "title": e["title"], "index": e["index"], "channel": e.get("channel")} for e in new
        ]
        if not videos:
            self._checked(watch_id, new=found_new, left_out=left_out)
            return

        title = notify.names([snapshot["title"]])
        many = len(videos)
        # For a webhook: the new video itself, or the channel or playlist when there are more.
        link = videos[0]["url"] if many == 1 else snapshot["url"]
        image = (new[0].get("thumbnail") if many == 1 else None) or snapshot.get("thumbnail")
        card = {"link": link, "image": image}
        what = "1 new video" if many == 1 else f"{many} new videos"
        listed = notify.names([v["title"] for v in videos])
        if snapshot["mode"] == "download" and many <= MOST_AT_ONCE:
            added, kept, problem = self._download(snapshot, videos)
            self._checked(
                watch_id, waiting=kept, problem=_problem(problem, bool(added)) if problem else None, new=found_new, left_out=left_out
            )
            if added:
                verb = "is" if len(added) == 1 else "are"
                self._notifier.send(
                    f"New from {title}", f"{what}: {listed}. {'It' if len(added) == 1 else 'They'} {verb} downloading.", **card
                )
            else:
                self._notifier.send(
                    f"New from {title}", f"{what}: {listed}. Open FrostByte to download {'it' if many == 1 else 'them'}.", **card
                )
            return
        self._checked(watch_id, waiting=videos, new=found_new, left_out=left_out)
        self._notifier.send(
            f"New from {title}", f"{what}: {listed}. Open FrostByte to download {'it' if many == 1 else 'them'}.", **card
        )

    def _filtered(self, watch: dict, new: list[dict]) -> list[dict]:
        """The new videos the watch's filters keep. A length the list does not give is looked up."""
        if not watch.get("filters"):
            return new
        filters = Filters(**watch["filters"])
        kept = []
        for entry in new:
            if not keeps_title(filters, entry["title"]):
                continue
            seconds = entry.get("duration")
            if filters.longer_than is not None and seconds is None:
                try:
                    seconds = self._details(entry["url"]).get("duration")
                except ytdlp.LinkProblem:
                    seconds = None
            if keeps_length(filters, seconds):
                kept.append(entry)
        return kept

    def _checked(
        self, watch_id: str, problem: dict | None = None, waiting: list[dict] | None = None, new: int = 0, left_out: int = 0
    ) -> None:
        now = self._clock()
        with self._lock:
            self._checking.discard(watch_id)
            watch = self._find(watch_id)
            if watch is None:
                return
            every = Every(**watch["every"])
            watch["last_checked"] = now
            if problem:
                watch["next_check"] = now + min(every.seconds, RETRY_AFTER_PROBLEM)
            elif watch.get("start"):
                watch["next_check"] = next_check(watch["start"], every, now)
            else:
                watch["next_check"] = now + every.seconds
            watch["problem"] = problem
            watch.pop("checking_asked", None)
            if waiting:
                have = {v["url"] for v in watch.get("waiting", [])}
                watch["waiting"] = [*watch.get("waiting", []), *(v for v in waiting if v["url"] not in have)][-MAX_WAITING:]
            if new:
                # How many were new, and how many of them the filters left out.
                watch["last_new"] = {"count": new, "at": now, **({"left_out": left_out} if left_out else {})}
            self._save()

    def _download(self, watch: dict, videos: list[dict]) -> tuple[list[dict], list[dict], str | None]:
        """Put new videos on the Downloads list. Returns what was added, what could not be, and why."""
        setup = Setup(**watch["setup"])
        try:
            _, _, root = memory.find_place(setup.place)
        except memory.MemoryProblem as failure:
            return [], videos, failure.message
        context = naming.Context(
            kind=setup.kind,
            # The watch's own name, which Edit can change: "Markiplier" rather than "Markiplier - Videos".
            playlist_title=watch["title"],
            playlist_size=watch.get("playlist_size") or len(videos),
            quality=setup.quality_label,
        )
        layout = naming.usable_layout(setup.layout, context)
        settings = {
            "kind": setup.kind,
            "quality": setup.quality,
            "container": setup.container,
            "sound": setup.sound,
            "extras": setup.extras,
            "place": setup.place,
        }
        good: list[plan.Checked] = []
        checked_plan: plan.DownloadPlan | None = None
        kept: list[dict] = []
        problems: list[str] = []
        taken: set[str] = set()
        for video in videos:
            item = naming.plan_item(self._naming_video(watch, video, layout), layout, context, setup.cleanups)
            try:
                checked_plan, (checked,) = plan.check(plan.DownloadPlan(**settings, items=[plan.PlanItem(**item)]), root)
            except plan.PlanProblem as failure:
                kept.append(video)
                problems.append(failure.message)
                continue
            targets = {str(c.target).casefold() for c in checked.chapters} or {str(checked.target).casefold()}
            if targets & taken:
                kept.append(video)
                problems.append(f'"{video["title"]}" would get the same name as another new video.')
                continue
            taken |= targets
            good.append(checked)
        added = self._queue.add(checked_plan, good, title=f"New from {watch['title']}") if good and checked_plan else []
        return added, kept, problems[0] if problems else None

    def _naming_video(self, watch: dict, video: dict, layout: naming.Layout) -> naming.Video:
        flat = naming.Video(
            url=video["url"],
            index=video.get("index") or 1,
            title=video["title"],
            channel=video.get("channel") or watch.get("channel"),
        )
        if not naming.needs_details(layout):
            return flat
        try:
            found = self._details(video["url"])
        except ytdlp.LinkProblem:
            return flat  # named from what the list gave, as the page does when details fail
        return naming.Video(
            url=video["url"],
            index=flat.index,
            title=found.get("title") or flat.title,
            channel=found.get("channel") or flat.channel,
            upload_date=found.get("upload_date"),
            release_year=found.get("release_year"),
            chapters=tuple(found.get("chapters") or ()),
        )


def _usable(found: dict) -> list[dict]:
    return [e for e in found.get("entries") or [] if e.get("available") and e.get("url")]


def _problem(message: str, some: bool) -> dict:
    """Why new videos could not go on the Downloads list. They wait on the Watching page."""
    what = "Some new videos were not downloaded" if some else "The new videos were not downloaded"
    return errors.Problem(what, f"{message} They are waiting below.").as_dict()

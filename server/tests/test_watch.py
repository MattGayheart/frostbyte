"""Tests for watching channels and playlists: what counts as new, and what happens to it."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from frostbyte import errors, jobs, memory, notify, watch, ytdlp
from frostbyte.app import create_app


class Clock:
    def __init__(self) -> None:
        self.now = 1_000_000.0

    def __call__(self) -> float:
        return self.now


class Site:
    """Stands in for yt-dlp: what the channel lists, and each video's details."""

    def __init__(self, titles: list[str]) -> None:
        self.titles = list(titles)
        self.problem: errors.Problem | None = None
        self.details: dict[str, dict] = {}
        self.looked_up: list[str] = []

    @staticmethod
    def url(title: str) -> str:
        return f"https://example.com/watch?v={title.replace(' ', '-')}"

    def look_up(self, url: str) -> dict:
        self.looked_up.append(url)
        if self.problem:
            raise ytdlp.LinkProblem(self.problem)
        return {
            "kind": "playlist",
            "url": url,
            "title": "Road Trips",
            "channel": "Wanderer",
            "entries": [
                {"index": i, "title": t, "channel": None, "duration": 60, "url": self.url(t), "available": True}
                for i, t in enumerate(self.titles, 1)
            ],
        }

    def look_up_details(self, url: str) -> dict:
        if url not in self.details:
            raise ytdlp.LinkProblem(errors.TIMED_OUT)
        return self.details[url]


@pytest.fixture
def place(tmp_path: Path) -> str:
    return memory.add_place("Videos", str(tmp_path / "videos"))["added"]


@pytest.fixture
def sent() -> list[tuple[str, str]]:
    return []


def make_watcher(site: Site, clock: Clock, sent: list) -> tuple[watch.Watcher, jobs.Queue]:
    queue = jobs.Queue(autostart=False)
    notifier = notify.Notifier(enabled=lambda: True)
    notifier.attach(lambda message, title: sent.append((title, message)))
    return watch.Watcher(queue, notifier, look_up=site.look_up, details=site.look_up_details, clock=clock), queue


def new_watch(place: str, site: Site, **changes) -> watch.NewWatch:
    fields = {
        "url": "https://example.com/@wanderer/videos",
        "title": "Road Trips",
        "channel": "Wanderer",
        "every": {"count": 6, "unit": "hours"},
        "mode": "download",
        "known": [site.url(t) for t in site.titles],
        "playlist_size": len(site.titles),
        "setup": {
            "kind": "video",
            "quality": "1080",
            "container": "mp4",
            "place": place,
            "layout": {"folders": [["playlist"]], "file": ["plnum", "title"]},
            "quality_label": "1080p",
        },
    }
    fields.update(changes)
    return watch.NewWatch(**fields)


def test_only_videos_added_later_are_new_and_they_download(tmp_path: Path, place: str, sent: list):
    site, clock = Site(["Coastline", "Desert"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    assert added["next_check"] == clock.now + 6 * 60 * 60
    assert added["what"] == "Video · 1080p · MP4"
    assert added["place"] == "Videos"

    watcher.check(added["id"])  # nothing new yet
    assert queue.snapshot() == []
    assert sent == []

    site.titles.append("Mountain Pass (Official Video)")
    clock.now += 60
    watcher.check(added["id"])
    jobs_now = queue.snapshot()
    assert [j["title"] for j in jobs_now] == ["Mountain Pass (Official Video)"]
    job = queue._jobs[0]
    assert Path(job.target) == tmp_path / "videos" / "Road Trips" / "03 - Mountain Pass"
    assert job.plan["quality"] == "1080"
    assert sent == [("New from Road Trips", "1 new video: Mountain Pass (Official Video). It is downloading.")]
    after = watcher.get(added["id"])
    assert after["last_new"] == {"count": 1, "at": clock.now}
    assert after["last_checked"] == clock.now
    assert after["next_check"] == clock.now + 6 * 60 * 60

    watcher.check(added["id"])  # seen now, so not again
    assert len(queue.snapshot()) == 1


def test_only_tell_me_keeps_them_for_the_watching_page(place: str, sent: list):
    site, clock = Site(["Coastline"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, mode="tell"))
    site.titles += ["Desert", "Forest"]
    watcher.check(added["id"])
    assert queue.snapshot() == []
    assert [v["title"] for v in watcher.get(added["id"])["waiting"]] == ["Desert", "Forest"]
    assert sent == [("New from Road Trips", "2 new videos: Desert and Forest. Open FrostByte to download them.")]

    watcher.download_waiting(added["id"], background=False)
    assert [j["title"] for j in queue.snapshot()] == ["Desert", "Forest"]
    assert watcher.get(added["id"])["waiting"] == []
    with pytest.raises(watch.WatchProblem):
        watcher.download_waiting(added["id"], background=False)


def test_waiting_videos_can_be_dismissed(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, mode="tell"))
    site.titles.append("Desert")
    watcher.check(added["id"])
    assert watcher.dismiss(added["id"])["waiting"] == []
    watcher.check(added["id"])
    assert watcher.get(added["id"])["waiting"] == []  # still seen


def test_a_flood_of_new_videos_waits_instead_of_downloading(place: str, sent: list):
    site, clock = Site(["One"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    site.titles += [f"New {n}" for n in range(watch.MOST_AT_ONCE + 1)]
    watcher.check(added["id"])
    assert queue.snapshot() == []
    assert len(watcher.get(added["id"])["waiting"]) == watch.MOST_AT_ONCE + 1


def test_names_that_need_details_look_each_video_up(tmp_path: Path, place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    layout = {"folders": [], "file": ["date", "title"], "separator": "_"}
    added = watcher.add(new_watch(place, site, setup={"kind": "video", "place": place, "layout": layout}))
    site.titles += ["Known", "Unknown"]
    site.details[site.url("Known")] = {"title": "Known", "channel": "Wanderer", "upload_date": "2026-12-01", "release_year": None, "chapters": []}
    watcher.check(added["id"])
    targets = sorted(Path(j.target).name for j in queue._jobs)
    # When the details cannot be read, the name is built from what the list gave.
    assert targets == ["2026-12-01_Known", "Unknown"]


def test_new_videos_that_would_share_a_name_wait(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, setup={"kind": "video", "place": place, "layout": {"file": ["playlist"]}}))
    site.titles += ["A", "B"]
    watcher.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["A"]
    after = watcher.get(added["id"])
    assert [v["title"] for v in after["waiting"]] == ["B"]
    assert after["problem"]["what"] == "Some new videos were not downloaded"


def test_a_failed_check_is_kept_and_tried_again_sooner(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, every={"count": 1, "unit": "weeks"}))
    site.problem = errors.TIMED_OUT
    watcher.check(added["id"])
    after = watcher.get(added["id"])
    assert after["problem"]["what"] == errors.TIMED_OUT.what
    assert after["next_check"] == clock.now + watch.RETRY_AFTER_PROBLEM
    site.problem = None
    watcher.check(added["id"])
    assert watcher.get(added["id"])["problem"] is None


def test_what_is_due_and_check_now(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, every={"count": 15, "unit": "minutes"}))
    assert watcher.due() == []
    clock.now += 15 * 60
    assert watcher.due() == [added["id"]]
    watcher.change(added["id"], watch.WatchChange(paused=True))
    assert watcher.due() == []
    assert watcher.check_soon(added["id"])["checking"]
    assert watcher.due() == [added["id"]]  # Check now works while paused
    watcher.check_due()
    assert site.looked_up == ["https://example.com/@wanderer/videos"]
    assert not watcher.get(added["id"])["checking"]
    assert watcher.due() == []


def test_changing_how_often_moves_the_next_check(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    changed = watcher.change(added["id"], watch.WatchChange(every=watch.Every(count=2, unit="days"), mode="tell"))
    assert changed["every"] == {"count": 2, "unit": "days"}
    assert changed["mode"] == "tell"
    assert changed["next_check"] == clock.now + 2 * 24 * 60 * 60


@pytest.mark.parametrize(
    ("every", "ok"),
    [
        ({"count": 14, "unit": "minutes"}, False),
        ({"count": 15, "unit": "minutes"}, True),
        ({"count": 1, "unit": "years"}, True),
        ({"count": 11, "unit": "years"}, False),
    ],
)
def test_how_often_has_limits(place: str, sent: list, every: dict, ok: bool):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    if ok:
        watcher.add(new_watch(place, site, every=every))
    else:
        with pytest.raises(watch.WatchProblem):
            watcher.add(new_watch(place, site, every=every))


def test_the_same_link_is_watched_once(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    watcher.add(new_watch(place, site))
    with pytest.raises(watch.WatchProblem) as refused:
        watcher.add(new_watch(place, site))
    assert refused.value.status == 409


def test_watches_are_kept_after_frostbyte_restarts(place: str, sent: list):
    site, clock = Site(["One"]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    again, queue = make_watcher(site, clock, sent)
    assert [w["id"] for w in again.snapshot()] == [added["id"]]
    site.titles.append("Two")
    again.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["Two"]
    assert watcher.remove(added["id"])


def test_the_save_location_in_use_is_kept_with_the_watch(sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(None, site))
    assert added["place"] == "Downloads"
    assert watcher._watches[0]["setup"]["place"] == memory.DEFAULT_PLACE


def test_the_watching_api(place: str):
    site = Site(["One"])
    queue = jobs.Queue(autostart=False)
    notifier = notify.Notifier(enabled=lambda: True)
    watcher = watch.Watcher(queue, notifier, look_up=site.look_up, details=site.look_up_details)
    client = TestClient(create_app(queue=queue, notifier=notifier, watcher=watcher), base_url="http://localhost")

    body = new_watch(place, site).model_dump()
    made = client.post("/api/watches", json=body)
    assert made.status_code == 201
    watch_id = made.json()["id"]
    assert client.post("/api/watches", json=body).status_code == 409
    too_often = {**body, "url": "https://example.com/other", "every": {"count": 5, "unit": "minutes"}}
    assert "15 minutes" in client.post("/api/watches", json=too_often).json()["detail"]

    listed = client.get("/api/watches").json()
    assert [w["id"] for w in listed["watches"]] == [watch_id]
    assert listed["shortest_minutes"] == 15

    paused = client.put(f"/api/watches/{watch_id}", json={"paused": True}).json()
    assert paused["paused"]
    assert client.post(f"/api/watches/{watch_id}/check").json()["checking"]
    assert client.post(f"/api/watches/{watch_id}/download").status_code == 409  # nothing waiting
    assert client.post(f"/api/watches/{watch_id}/dismiss").json()["waiting"] == []
    assert client.delete(f"/api/watches/{watch_id}").json() == {"watches": []}
    assert client.delete(f"/api/watches/{watch_id}").status_code == 404
    assert client.put(f"/api/watches/{watch_id}", json={"paused": False}).status_code == 404

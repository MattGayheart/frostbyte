"""Tests for watching channels and playlists: what counts as new, and what happens to it."""

from __future__ import annotations

import json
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
        self.asked_newest: list[int | None] = []
        self.upcoming: set[str] = set()
        self.kind = "playlist"
        self.durations: dict[str, float | None] = {}  # 60 seconds for any other

    @staticmethod
    def url(title: str) -> str:
        return f"https://example.com/watch?v={title.replace(' ', '-')}"

    def look_up(self, url: str, newest: int | None = None) -> dict:
        """Oldest first, like a playlist. Asked for the newest few, newest first, like a channel's tab."""
        self.looked_up.append(url)
        self.asked_newest.append(newest)
        if self.problem:
            raise ytdlp.LinkProblem(self.problem)
        titles = list(reversed(self.titles))[:newest] if newest else self.titles
        return {
            "kind": self.kind,
            "url": url,
            "title": "Road Trips",
            "channel": "Wanderer",
            "entries": [
                {
                    "index": i,
                    "title": t,
                    "channel": None,
                    "duration": self.durations.get(t, 60),
                    "url": self.url(t),
                    "available": True,
                    "upcoming": t in self.upcoming,
                }
                for i, t in enumerate(titles, 1)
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
    assert jobs_now[0]["batch_title"] == "New from Road Trips"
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


def test_the_same_link_is_watched_once_unless_asked_again(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    first = watcher.add(new_watch(place, site))
    with pytest.raises(watch.WatchProblem) as refused:
        watcher.add(new_watch(place, site, url="https://example.com/@wanderer/videos/"))
    assert refused.value.status == 409
    again = watcher.add(new_watch(place, site, again=True))
    assert again["id"] != first["id"]
    assert [w["id"] for w in watcher.same("example.com/@wanderer/videos")] == [first["id"], again["id"]]
    assert watcher.same("https://example.com/@someone-else") == []
    with pytest.raises(watch.WatchProblem):
        watcher.same("not a link")


@pytest.mark.parametrize(
    "one, other, same",
    [
        ("https://www.youtube.com/@Wanderer", "youtube.com/@wanderer/videos/", True),
        ("https://m.youtube.com/@wanderer/featured", "https://youtube.com/@wanderer", True),
        ("https://youtube.com/@wanderer/streams", "https://youtube.com/@wanderer", False),
        ("https://youtube.com/playlist?list=PLabc", "https://www.youtube.com/playlist?list=PLabc", True),
        ("https://youtube.com/playlist?list=PLabc", "https://youtube.com/playlist?list=PLABC", False),
        ("https://example.com/Road-Trips", "https://example.com/road-trips", False),
    ],
)
def test_links_to_the_same_channel_or_playlist(one: str, other: str, same: bool):
    assert (watch.same_link(one) == watch.same_link(other)) is same


@pytest.mark.parametrize(
    "url, tab",
    [
        ("https://www.youtube.com/@Wanderer", "https://www.youtube.com/@Wanderer/videos"),
        ("https://m.youtube.com/channel/UC123/", "https://m.youtube.com/channel/UC123/videos"),
        ("https://www.youtube.com/@wanderer/streams", "https://www.youtube.com/@wanderer/streams"),
        ("https://www.youtube.com/playlist?list=PLabc", "https://www.youtube.com/playlist?list=PLabc"),
        ("https://example.com/@wanderer", "https://example.com/@wanderer"),
    ],
)
def test_a_youtube_channel_is_watched_through_its_videos_tab(url: str, tab: str):
    assert watch.videos_tab(url) == tab


def test_a_watch_of_a_channels_own_address_starts_afresh_on_its_videos_tab(place: str, sent: list):
    site, clock = Site(["One", "Two"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    tabs = ["https://www.youtube.com/@wanderer/videos", "https://www.youtube.com/@wanderer/shorts"]
    added = watcher.add(new_watch(place, site, url="https://www.youtube.com/@wanderer", known=tabs))
    assert added["url"] == "https://www.youtube.com/@wanderer/videos"

    # What the Videos tab lists now is seen, not new.
    watcher.check(added["id"])
    assert site.looked_up == ["https://www.youtube.com/@wanderer/videos"]
    assert queue.snapshot() == []
    assert sent == []

    site.titles.append("Three")
    watcher.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["Three"]


def test_watches_kept_on_a_channels_own_address_move_to_its_videos_tab(place: str, sent: list):
    site, clock = Site(["One"]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    saved = watch._load()
    saved[0]["url"] = "https://www.youtube.com/@wanderer"
    saved[0]["known"] = ["https://www.youtube.com/@wanderer/videos"]
    watch.watches_path().write_text(json.dumps(saved), encoding="utf-8")

    again, queue = make_watcher(site, clock, sent)
    assert again.get(added["id"])["url"] == "https://www.youtube.com/@wanderer/videos"
    again.check(added["id"])
    assert queue.snapshot() == []
    site.titles.append("Two")
    again.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["Two"]


def test_edit_changes_the_name_choices_and_save_location(tmp_path: Path, place: str, sent: list):
    site, clock = Site(["One"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    assert added["choices"] == {"kind": "video", "quality": "1080", "container": "mp4", "sound": "mp3", "place": place}
    music = memory.add_place("Music", str(tmp_path / "music"))["added"]

    changed = watcher.change(
        added["id"], watch.WatchChange(title="  Trips  ", kind="audio", sound="m4a", place=music, mode="tell")
    )
    assert changed["title"] == "Trips"
    assert changed["what"] == "Audio · M4A"
    assert changed["place"] == "Music"
    assert changed["mode"] == "tell"
    assert changed["choices"]["place"] == music

    changed = watcher.change(added["id"], watch.WatchChange(kind="video", quality="720", container="mkv"))
    assert changed["what"] == "Video · 720p · MKV"
    assert watcher._watches[0]["setup"]["quality_label"] == "720p"
    assert watcher.change(added["id"], watch.WatchChange(quality="best"))["what"] == "Video · Best quality · MKV"
    assert watcher._watches[0]["setup"]["quality_label"] == ""

    with pytest.raises(watch.WatchProblem):
        watcher.change(added["id"], watch.WatchChange(title="   "))
    with pytest.raises(watch.WatchProblem):
        watcher.change(added["id"], watch.WatchChange(place="no-such-place"))
    assert watcher.get(added["id"])["title"] == "Trips"

    # New videos are saved the way it now says.
    watcher.change(added["id"], watch.WatchChange(mode="download"))
    site.titles.append("Two")
    watcher.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["Two"]
    job = queue._jobs[0]
    assert Path(job.target).is_relative_to(tmp_path / "music")
    assert (job.plan["kind"], job.plan["quality"], job.plan["container"]) == ("video", "best", "mkv")


def test_pause_keeps_the_watch_and_skips_its_checks(place: str, sent: list):
    site, clock = Site(["One"]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    watcher.change(added["id"], watch.WatchChange(paused=True))
    clock.now += 7 * 3600
    assert watcher.due() == []
    assert [w["paused"] for w in watcher.snapshot()] == [True]
    watcher.change(added["id"], watch.WatchChange(paused=False))
    assert watcher.due() == [added["id"]]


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
    renamed = client.put(f"/api/watches/{watch_id}", json={"title": "Trips", "kind": "audio"}).json()
    assert (renamed["title"], renamed["what"], renamed["paused"]) == ("Trips", "Audio · MP3", True)
    assert client.put(f"/api/watches/{watch_id}", json={"title": ""}).status_code == 422
    assert client.post(f"/api/watches/{watch_id}/check").json()["checking"]
    assert client.post(f"/api/watches/{watch_id}/download").status_code == 409  # nothing waiting
    assert client.post(f"/api/watches/{watch_id}/dismiss").json()["waiting"] == []
    assert client.delete(f"/api/watches/{watch_id}").json() == {"watches": []}
    assert client.delete(f"/api/watches/{watch_id}").status_code == 404
    assert client.put(f"/api/watches/{watch_id}", json={"paused": False}).status_code == 404


# --- Add from a link: only what is posted from now on ---------------------------------

CHANNEL = "https://www.youtube.com/@wanderer"


def link_watch(**changes) -> watch.LinkWatch:
    fields = {"url": CHANNEL, "every": {"count": 1, "unit": "days"}}
    fields.update(changes)
    return watch.LinkWatch(**fields)


def test_a_channel_added_by_link_lists_only_its_newest_videos(tmp_path: Path, place: str, sent: list):
    site, clock = Site([f"Old {n}" for n in range(1, 5001)]), Clock()
    watcher, queue = make_watcher(site, clock, sent)

    preview = watcher.preview("youtube.com/@wanderer")
    assert preview["url"] == "https://youtube.com/@wanderer/videos"
    assert preview["newest_first"] is True
    assert preview["latest"] == {"title": "Old 5000", "url": site.url("Old 5000")}
    assert preview["same"] == []

    added = watcher.add_link(link_watch(title="Wanderer", place=place, kind="audio", sound="m4a"))
    assert site.asked_newest == [5, watch.NEWEST]  # never the thousands already there
    assert added["url"] == CHANNEL + "/videos"
    assert added["title"] == "Wanderer"
    assert added["what"] == "Audio · M4A"
    assert queue.snapshot() == []

    watcher.check(added["id"])  # nothing posted since
    assert queue.snapshot() == []
    assert site.asked_newest[-1] == watch.NEWEST

    site.titles += ["New A", "New B"]
    watcher.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["New A", "New B"]  # in the order they were posted
    first = queue._jobs[0]
    # In a folder named after the watch, named by the video's title.
    assert Path(first.target) == tmp_path / "videos" / "Wanderer" / "New A"
    assert sent == [("New from Wanderer", "2 new videos: New A and New B. They are downloading.")]


def test_a_video_taken_down_does_not_make_an_older_one_new(place: str, sent: list):
    site, clock = Site([f"Old {n}" for n in range(1, 101)]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add_link(link_watch(place=place))
    site.titles.remove("Old 90")  # "Old 70" moves up into the newest 30
    watcher.check(added["id"])
    assert queue.snapshot() == []


def test_a_premiere_is_new_once_it_can_be_saved(place: str, sent: list):
    site, clock = Site(["Old 1", "Old 2"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    site.titles.append("Premiere")
    site.upcoming.add("Premiere")
    added = watcher.add_link(link_watch(place=place))
    assert watcher.preview(CHANNEL)["latest"]["title"] == "Old 2"

    watcher.check(added["id"])
    assert queue.snapshot() == []
    site.upcoming.clear()
    watcher.check(added["id"])
    assert [j["title"] for j in queue.snapshot()] == ["Premiere"]


def test_a_playlist_added_by_link_is_read_in_full(place: str, sent: list):
    site, clock = Site(["One", "Two"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    preview = watcher.preview("https://www.youtube.com/playlist?list=PLabc")
    assert (preview["newest_first"], preview["latest"]) == (False, None)
    added = watcher.add_link(link_watch(url="https://www.youtube.com/playlist?list=PLabc", place=place, mode="tell"))
    assert site.asked_newest[-1] is None
    site.titles.append("Three")
    watcher.check(added["id"])
    assert [v["title"] for v in watcher.get(added["id"])["waiting"]] == ["Three"]
    assert queue.snapshot() == []


def test_adding_by_link_says_what_is_wrong(place: str, sent: list):
    site, clock = Site(["One"]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    with pytest.raises(watch.WatchProblem):
        watcher.preview("not a link")
    site.kind = "video"
    with pytest.raises(watch.WatchProblem) as one_video:
        watcher.add_link(link_watch(place=place))
    assert "one video" in one_video.value.message
    site.kind = "playlist"
    site.problem = errors.TIMED_OUT
    with pytest.raises(watch.WatchProblem) as failed:
        watcher.preview(CHANNEL)
    assert failed.value.status == 502

    site.problem = None
    watcher.add_link(link_watch(place=place))
    with pytest.raises(watch.WatchProblem) as twice:
        watcher.add_link(link_watch(url=CHANNEL + "/videos/", place=place))
    assert twice.value.status == 409
    assert watcher.preview(CHANNEL)["same"][0]["url"] == CHANNEL + "/videos"
    assert watcher.add_link(link_watch(place=place, again=True, kind="audio"))["what"] == "Audio · MP3"


def test_new_videos_use_the_extras_and_clean_ups_saved_last(place: str, sent: list):
    saved = memory.remembered()["setup"]
    saved["extras"]["subtitles"] = True
    saved["extras"]["subtitle_languages"] = None
    saved["cleanups"]["brackets"] = True
    memory.save_setup(memory.Setup(**saved))
    site, clock = Site(["Old"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add_link(link_watch(place=place))
    setup = watcher._watches[0]["setup"]
    assert setup["extras"]["subtitle_languages"] == ["en"]
    assert setup["cleanups"]["brackets"] is True
    site.titles.append("Trailer (Official Video)")
    watcher.check(added["id"])
    assert Path(queue._jobs[0].target).name == "Trailer"


@pytest.mark.parametrize(
    "start, every, now, expected",
    [
        (5000.0, {"count": 1, "unit": "days"}, 1000.0, 5000.0),  # not yet: the start itself
        (1000.0, {"count": 2, "unit": "hours"}, 1000.0 + 5 * 3600, 1000.0 + 6 * 3600),
        (1000.0, {"count": 15, "unit": "minutes"}, 1000.0 + 900, 1000.0 + 1800),
        (1000.0, {"count": 1, "unit": "days"}, 1000.0 + 3.5 * 86400, 1000.0 + 4 * 86400),
        (1000.0, {"count": 1, "unit": "weeks"}, 1000.0 + 7 * 86400, 1000.0 + 14 * 86400),
    ],
)
def test_checks_keep_to_the_time_set(start: float, every: dict, now: float, expected: float):
    assert watch.next_check(start, watch.Every(**every), now) == expected


def test_a_set_time_is_kept_after_each_check_and_can_be_taken_away(place: str, sent: list):
    site, clock = Site(["Old"]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    six = clock.now + 5 * 3600
    added = watcher.add_link(link_watch(place=place, start=six))
    assert (added["next_check"], added["start"]) == (six, six)
    assert watcher.due() == []

    clock.now = six + 40  # checked a little late
    assert watcher.due() == [added["id"]]
    watcher.check(added["id"])
    assert watcher.get(added["id"])["next_check"] == six + 86400

    changed = watcher.change(added["id"], watch.WatchChange(every=watch.Every(count=12, unit="hours")))
    assert changed["next_check"] == six + 12 * 3600
    cleared = watcher.change(added["id"], watch.WatchChange(start=0))
    assert cleared["start"] is None
    assert cleared["next_check"] == clock.now + 12 * 3600


def test_adding_by_link_through_the_api(place: str):
    site = Site(["Old 1", "Old 2"])
    queue = jobs.Queue(autostart=False)
    notifier = notify.Notifier(enabled=lambda: True)
    watcher = watch.Watcher(queue, notifier, look_up=site.look_up, details=site.look_up_details)
    client = TestClient(create_app(queue=queue, notifier=notifier, watcher=watcher), base_url="http://localhost")

    preview = client.post("/api/watches/preview", json={"url": "youtube.com/@wanderer"}).json()
    assert (preview["title"], preview["latest"]["title"]) == ("Road Trips", "Old 2")
    made = client.post("/api/watches/link", json={"url": preview["url"], "title": "Wanderer", "every": {"count": 1, "unit": "days"}, "place": place})
    assert made.status_code == 201
    assert made.json()["title"] == "Wanderer"
    again = client.post("/api/watches/link", json={"url": CHANNEL, "every": {"count": 1, "unit": "days"}})
    assert again.status_code == 409
    assert client.post("/api/watches/preview", json={"url": "nope"}).status_code == 422
    assert queue.snapshot() == []


def test_filters_keep_only_some_new_videos(place: str, sent: list):
    site, clock = Site(["Coastline"]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, filters={"words": [" Trip ", "road trip", "", "TRIP"], "longer_than": 5}))
    assert added["filters"] == {"words": ["Trip", "road trip"], "longer_than": 5}

    site.titles += ["Desert Trip", "Short trip", "Tripod review", "Forest walk", "Mystery trip"]
    site.durations.update({"Desert Trip": 20 * 60, "Short trip": 5 * 60, "Tripod review": 30 * 60, "Mystery trip": None})
    site.details[site.url("Mystery trip")] = {"title": "Mystery trip", "duration": 12 * 60}
    watcher.check(added["id"])
    # "Tripod" does not have the word "trip"; 5 minutes is not longer than 5 minutes; a length
    # the list leaves out is looked up.
    assert [j["title"] for j in queue.snapshot()] == ["Desert Trip", "Mystery trip"]
    assert sent == [("New from Road Trips", "2 new videos: Desert Trip and Mystery trip. They are downloading.")]
    assert watcher.get(added["id"])["last_new"] == {"count": 5, "at": clock.now, "left_out": 3}

    # Left out counts as seen: the next check finds nothing new.
    watcher.check(added["id"])
    assert len(queue.snapshot()) == 2


def test_videos_the_filters_all_leave_out_are_not_told_about(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, queue = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site, mode="tell", filters={"words": [], "longer_than": 10}))
    site.titles += ["Clip", "Teaser"]
    site.durations["Teaser"] = None  # and its details cannot be read: kept rather than missed
    watcher.check(added["id"])
    after = watcher.get(added["id"])
    assert [v["title"] for v in after["waiting"]] == ["Teaser"]
    assert after["last_new"] == {"count": 2, "at": clock.now, "left_out": 1}

    site.titles.append("Another clip")
    sent.clear()
    watcher.check(added["id"])
    assert sent == []
    assert watcher.get(added["id"])["last_new"] == {"count": 1, "at": clock.now, "left_out": 1}
    assert queue.snapshot() == []


def test_edit_changes_and_takes_away_the_filters(place: str, sent: list):
    site, clock = Site([]), Clock()
    watcher, _ = make_watcher(site, clock, sent)
    added = watcher.add(new_watch(place, site))
    assert added["filters"] is None
    changed = watcher.change(added["id"], watch.WatchChange(filters={"words": ["live"]}))
    assert changed["filters"] == {"words": ["live"], "longer_than": None}
    assert watcher.change(added["id"], watch.WatchChange(title="Trips"))["filters"] == changed["filters"]  # left out: kept
    assert watcher.change(added["id"], watch.WatchChange(filters={"words": ["  "]}))["filters"] is None
    with pytest.raises(watch.WatchProblem):
        watcher.change(added["id"], watch.WatchChange(filters={"words": ["x" * 101]}))


@pytest.mark.parametrize(
    ("filters", "title", "seconds", "kept"),
    [
        ({"words": ["4K"]}, "Harbor at night [4k]", 60, True),
        ({"words": ["#shorts"]}, "Gulls #Shorts", 60, True),
        ({"words": ["part 2"]}, "Lighthouse, Part 2", 60, True),
        ({"words": ["part 2"]}, "Lighthouse, Part 21", 60, False),
        ({"longer_than": 1}, "Any", 61, True),
        ({"longer_than": 1}, "Any", 60, False),
    ],
)
def test_what_the_filters_keep(filters: dict, title: str, seconds: float, kept: bool):
    found = watch.Filters(**filters)
    assert (watch.keeps_title(found, title) and watch.keeps_length(found, seconds)) is kept


def test_filters_through_the_api(place: str):
    site = Site([])
    queue = jobs.Queue(autostart=False)
    watcher = watch.Watcher(queue, notify.Notifier(enabled=lambda: True), look_up=site.look_up, details=site.look_up_details)
    client = TestClient(create_app(queue=queue, watcher=watcher), base_url="http://localhost")
    body = new_watch(place, site).model_dump()
    made = client.post("/api/watches", json={**body, "filters": {"words": ["trip"], "longer_than": 10}})
    assert made.json()["filters"] == {"words": ["trip"], "longer_than": 10}
    path = f"/api/watches/{made.json()['id']}"
    assert client.put(path, json={"filters": {"longer_than": 0}}).status_code == 422
    assert client.put(path, json={"filters": {"words": ["y" * 101]}}).status_code == 422
    assert client.put(path, json={"filters": {"words": [], "longer_than": None}}).json()["filters"] is None


def test_a_webhook_links_to_the_new_video_or_to_the_channel(place: str):
    posted: list[dict] = []
    site, clock = Site(["Coastline"]), Clock()
    queue = jobs.Queue(autostart=False)
    notifier = notify.Notifier(
        enabled=lambda: True, webhook=lambda: "https://hooks.example/x", deliver=lambda url, message: posted.append(message)
    )
    watcher = watch.Watcher(queue, notifier, look_up=site.look_up, details=site.look_up_details, clock=clock)
    added = watcher.add(new_watch(place, site, mode="tell"))
    site.titles.append("Desert")
    watcher.check(added["id"])
    site.titles += ["Forest", "Lake"]
    watcher.check(added["id"])
    cards = [message["embeds"][0] for message in posted]
    assert [card["title"] for card in cards] == ["New from Road Trips", "New from Road Trips"]
    assert [card["url"] for card in cards] == [site.url("Desert"), watcher.get(added["id"])["url"]]

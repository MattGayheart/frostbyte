"""Tests for reading yt-dlp's answers: the found card, playlists, quality cards and the format list.

The JSON files in tests/fixtures are real yt-dlp output, trimmed to the parts FrostByte reads.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from frostbyte import lookup

DATA = Path(__file__).parent / "fixtures"


def load(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


@pytest.fixture
def video() -> dict:
    return load("video.json")


def test_describes_a_single_video(video: dict):
    found = lookup.describe(video)
    assert found["kind"] == "video"
    assert found["title"] == "Me at the zoo"
    assert found["channel"] == "jawed"
    assert found["duration"] == 19
    assert found["upload_date"] == "2005-04-24"
    assert found["chapters"] == 3
    assert found["subtitles"] == ["en", "de"]
    assert found["thumbnail"].startswith("https://i.ytimg.com/")
    assert found["entries"] == []
    assert found["url"] == "https://www.youtube.com/watch?v=jNQXAC9IVRw"
    assert found["media"]["subtitles"] == ["en", "de"]


def test_best_quality_estimate_uses_the_format_yt_dlp_would_pick(video: dict):
    media = lookup.media_options(video)
    # For MP4, yt-dlp picks 133 (H.264, 240p) plus 140 (AAC) for this video, and
    # estimates 742369 bytes. The streamed copies are listed too, but are not
    # what gets downloaded.
    assert media["qualities"] == [{"id": "best", "height": 240, "fps": 15, "bytes": 742369}]


def test_lower_quality_cards_only_appear_when_they_differ():
    formats = [
        {"format_id": "a", "vcodec": "avc1", "acodec": "none", "height": 2160, "width": 3840, "filesize": 4000},
        {"format_id": "b", "vcodec": "avc1", "acodec": "none", "height": 1080, "width": 1920, "filesize": 1000},
        {"format_id": "c", "vcodec": "avc1", "acodec": "none", "height": 720, "width": 1280, "filesize": 500},
        {"format_id": "d", "vcodec": "avc1", "acodec": "none", "height": 360, "width": 640, "filesize": 100},
        {"format_id": "s", "vcodec": "none", "acodec": "opus", "abr": 160, "filesize": 10},
    ]
    media = lookup.media_options({"duration": 60, "formats": formats})
    assert [(q["id"], q["height"], q["bytes"]) for q in media["qualities"]] == [
        ("best", 2160, 4010),
        ("1080", 1080, 1010),
        ("720", 720, 510),
        ("480", 360, 110),  # "Small file" takes the best picture at or under 480p
    ]

    only_1080 = lookup.media_options({"duration": 60, "formats": formats[1:2] + formats[4:]})
    assert [q["id"] for q in only_1080["qualities"]] == ["best"]


@pytest.mark.parametrize(
    ("width", "height", "p"),
    [(1920, 1080, 1080), (1080, 1920, 1080), (1920, 818, 1080), (854, 364, 480), (640, 480, 480), (3840, 1636, 2160)],
)
def test_pictures_are_labelled_the_way_youtube_does(width: int, height: int, p: int):
    # Upright videos and widescreen films get the label of the 16:9 size they fit.
    fmt = {"format_id": "v", "vcodec": "vp9", "acodec": "none", "width": width, "height": height}
    assert lookup.lines_of(fmt) == p


def test_sound_cards_mark_the_original_and_estimate_conversions(video: dict):
    audio = lookup.media_options(video)["audio"]
    assert audio["codec"] == "AAC"
    assert audio["kbps"] == 130
    choices = {c["id"]: c for c in audio["choices"]}
    assert list(choices) == ["mp3", "m4a", "opus", "flac"]
    assert choices["m4a"]["original"] is True
    assert choices["m4a"]["bytes"] == 309288  # the real file size of format 140
    assert choices["mp3"]["original"] is False
    assert choices["mp3"]["bytes"] == 190 * 1000 // 8 * 19


def test_format_list_wording(video: dict):
    rows = {r["id"]: r for r in lookup.media_options(video)["formats"]}
    assert rows["395"] == {
        "id": "395",
        "kind": "video",
        "quality": "240p · 15 fps",
        "made_with": "AV1 · mp4 · video only",
        "bytes": 223779,
    }
    assert rows["251"]["kind"] == "audio"
    assert rows["251"]["quality"] == "Audio · 106 kbps"
    assert rows["251"]["made_with"] == "Opus · webm · audio only"
    assert rows["251-drc"]["made_with"].endswith("DRC")


def test_format_list_puts_pictures_first_best_first(video: dict):
    rows = lookup.media_options(video)["formats"]
    kinds = [r["kind"] for r in rows]
    assert kinds == sorted(kinds, key=lambda k: k != "video")
    assert rows[0]["id"] == "133"


def test_describes_a_flat_playlist():
    found = lookup.describe(load("playlist_flat.json"))
    assert found["kind"] == "playlist"
    assert found["title"] == "AI Plays Flappy Bird - NEAT Python"
    assert found["channel"] == "Tech With Tim"
    assert found["thumbnail"].startswith("https://i.ytimg.com/")
    assert [e["index"] for e in found["entries"]] == [1, 2, 3]
    first = found["entries"][0]
    assert first["title"] == "Python Flappy Bird AI Tutorial (with NEAT) - Creating the Bird"
    assert first["duration"] == 775
    assert first["url"] == "https://www.youtube.com/watch?v=MMxFDaIOHsE"
    assert first["available"] is True
    # A flat list has no formats. ytdlp.py looks the first video up for them.
    assert found["media"] is None
    assert lookup.first_entry_to_look_up(load("playlist_flat.json")) == first["url"]


def test_private_videos_in_a_playlist_are_marked_and_skipped():
    info = {
        "_type": "playlist",
        "title": "Mixed",
        "entries": [
            {"title": "[Private video]", "url": "https://example.com/1"},
            {"title": "Fine", "url": "https://example.com/2", "duration": 10},
        ],
    }
    found = lookup.describe(info)
    assert [e["available"] for e in found["entries"]] == [False, True]
    assert lookup.first_entry_to_look_up(info) == "https://example.com/2"


def test_each_file_of_an_internet_archive_item_downloads_by_its_own_page():
    found = lookup.describe(load("archive_item.json"))
    urls = [e["url"] for e in found["entries"]]
    # Every file gives the item's page, which would download the first file each time.
    assert urls[:2] == [
        "https://archive.org/details/Night.Of.The.Living.Dead_1080p/NightOfTheLivingDead.mp4",
        "https://archive.org/details/Night.Of.The.Living.Dead_1080p/NightOfTheLivingDead_1080p.mkv",
    ]
    assert len(set(urls)) == len(urls)
    assert lookup.first_entry_to_look_up(load("archive_item.json")) == urls[0]


def test_entries_with_pages_of_their_own_keep_them():
    entries = [
        {"title": "A", "webpage_url": "https://site.example/v/a", "url": "a"},
        {"title": "B", "webpage_url": "https://site.example/v/b", "url": "b"},
        {"title": "C", "url": "https://site.example/v/c"},
    ]
    found = lookup.describe({"_type": "playlist", "title": "List", "webpage_url": "https://site.example/l", "entries": entries})
    assert [e["url"] for e in found["entries"]] == ["https://site.example/v/a", "https://site.example/v/b", "https://site.example/v/c"]


def test_internet_archive_item_lists_its_files_with_formats_included():
    found = lookup.describe(load("archive_item.json"))
    assert found["kind"] == "playlist"
    assert found["title"] == "Night of the Living Dead"
    assert found["upload_date"] == "2009-04-15"
    # The uploader is listed as an email address, which is skipped for the creator.
    assert found["channel"] == "Russell W. Streiner, Karl Hardman"
    assert found["thumbnail"].startswith("https://archive.org/")
    media = found["media"]
    # The Internet Archive does not say which codecs it uses. Files with a
    # picture size count as video with sound.
    assert media["qualities"][0]["id"] == "best"
    assert media["qualities"][0]["height"] == 360
    assert media["audio"]["codec"] is None
    assert not any(c["original"] for c in media["audio"]["choices"])
    assert {r["made_with"] for r in media["formats"]} == {"mp4", "ogv"}


def test_no_formats_means_no_media_options():
    assert lookup.media_options({"duration": 5, "formats": []}) is None


def test_sound_only_link_has_no_quality_cards():
    media = lookup.media_options(
        {"duration": 100, "formats": [{"format_id": "mp3", "vcodec": "none", "acodec": "mp3", "abr": 128}]}
    )
    assert media["qualities"] == []
    assert media["audio"]["codec"] == "MP3"
    mp3 = next(c for c in media["audio"]["choices"] if c["id"] == "mp3")
    assert mp3 == {"id": "mp3", "original": True, "bytes": 128 * 1000 // 8 * 100}


@pytest.mark.parametrize(
    ("raw", "name"),
    [("avc1.4D400B", "H.264"), ("vp09.00.10.08", "VP9"), ("av01.0.00M.08", "AV1"),
     ("mp4a.40.2", "AAC"), ("opus", "Opus"), ("none", None), (None, None), ("dvh1.05", "dvh1")],
)
def test_codec_names(raw, name):
    assert lookup.codec_name(raw) == name


def test_naming_details_skip_broken_chapters_and_read_the_release_year():
    info = {
        "title": "Harbor Lights (Full Album)",
        "channel": "Blue Hour Records",
        "upload_date": "20240517",
        "release_year": 1998,
        "chapters": [
            {"start_time": 30, "end_time": 60, "title": "Second"},
            {"start_time": 0, "end_time": 30, "title": ""},
            {"start_time": 60, "end_time": 60, "title": "Empty"},
        ],
    }
    details = lookup.naming_details(info)
    assert details["release_year"] == "1998"
    assert details["genre"] is None
    assert details["description"] is None
    assert details["upload_date"] == "2024-05-17"
    assert details["chapters"] == [
        {"title": "Chapter 1", "start": 0.0, "end": 30.0},
        {"title": "Second", "start": 30.0, "end": 60.0},
    ]


def test_naming_details_carry_the_genre_and_description_written_into_the_file():
    info = {"title": "Low Tide", "genres": ["Jazz", "Ambient"], "description": "Recorded live.\r\nThanks for listening.\n"}
    details = lookup.naming_details(info)
    assert details["genre"] == "Jazz, Ambient"
    assert details["description"] == "Recorded live.\nThanks for listening."
    assert lookup.naming_details({"title": "Low Tide", "genre": " Folk "})["genre"] == "Folk"


def test_a_video_comes_with_its_naming_details_and_playlist_entries_with_their_channel():
    assert lookup.describe(load("video.json"))["details"]["chapters"][0]["title"] == "Intro"
    playlist = lookup.describe(load("playlist_flat.json"))
    assert playlist["details"] is None
    assert "channel" in playlist["entries"][0]

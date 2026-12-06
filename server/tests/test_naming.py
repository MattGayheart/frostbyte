"""The server's names for a watched channel's new videos match the browser's.

Both sides check web/src/naming/cases.json (see naming.test.ts there).
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from frostbyte import naming

CASES = json.loads((Path(__file__).parents[2] / "web" / "src" / "naming" / "cases.json").read_text(encoding="utf-8"))["cases"]


def _video(raw: dict) -> naming.Video:
    return naming.Video(
        url=raw["url"],
        index=raw["index"],
        title=raw["title"],
        channel=raw["channel"],
        upload_date=raw["uploadDate"],
        release_year=raw["releaseYear"],
        chapters=None if raw["chapters"] is None else tuple(raw["chapters"]),
    )


def _context(raw: dict) -> naming.Context:
    return naming.Context(
        kind=raw["kind"], playlist_title=raw["playlistTitle"], playlist_size=raw["playlistSize"], quality=raw["quality"]
    )


@pytest.mark.parametrize("case", CASES, ids=[c["name"] for c in CASES])
def test_names_match_the_browser(case: dict) -> None:
    context = _context(case["context"])
    layout = naming.usable_layout(naming.Layout(**case["layout"]), context)
    files = naming.files(_video(case["video"]), layout, context, naming.Cleanups(**case["cleanups"]))
    assert files == case["files"]


def test_plan_item_for_a_whole_video() -> None:
    case = CASES[1]
    context = _context(case["context"])
    item = naming.plan_item(_video(case["video"]), naming.Layout(**case["layout"]), context, naming.Cleanups())
    assert item == {
        "url": "https://example.com/v/1",
        "title": "Coastline Drive (Official Video)",
        "folders": ["Road Trips"],
        "name": "03 - Coastline Drive",
        "tags": case["files"][0]["tags"],
        "chapters": [],
    }


def test_plan_item_for_one_file_per_chapter() -> None:
    case = next(c for c in CASES if c["layout"]["split"] and c["video"]["chapters"])
    context = _context(case["context"])
    item = naming.plan_item(_video(case["video"]), naming.Layout(**case["layout"]), context, naming.Cleanups())
    assert item["name"] == "Paper Moons - Night Songs (Full Album)"
    assert item["tags"] is None
    assert [(c["start"], c["end"], c["name"]) for c in item["chapters"]] == [
        (0, 60, "01 - Opening"),
        (60, 120, "02 - 2 Become 1"),
        (120, 200, "03 - Signal Box"),
    ]
    assert item["chapters"][0]["folders"] == ["Paper Moons", "Night Songs"]


def test_details_are_needed_only_for_chapters_dates_and_years() -> None:
    assert not naming.needs_details(naming.Layout(file=["plnum", "title"]))
    assert naming.needs_details(naming.Layout(file=["date", "title"]))
    assert naming.needs_details(naming.Layout(folders=[["movie"]], file=["title"]))
    assert naming.needs_details(naming.Layout(split=True))


def test_a_layout_cannot_name_unknown_pieces() -> None:
    with pytest.raises(ValueError):
        naming.Layout(file=["title", "anything"])

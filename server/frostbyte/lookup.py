"""Reads what yt-dlp says about a link and turns it into what the web screens show.

Everything here is a pure function of yt-dlp's JSON, so it is easy to test.
Running yt-dlp itself is ytdlp.py's job.

The web screens get raw facts (seconds, dates, language codes, bytes) and word
them. The exact format list is worded here, because that needs codec knowledge.
"""

from __future__ import annotations

import re

# Picture quality cards below "Best available". Each takes the best picture at
# or below its height. Cards that would repeat a better card are left out.
QUALITY_TIERS = (1080, 720, 480)

# Rough sizes for converted sound, in kilobits per second. FrostByte's
# conversions aim for these, so they give a fair "About ..." estimate.
CONVERTED_KBPS = {"mp3": 190, "m4a": 160, "opus": 128, "flac": 800}
AUDIO_CHOICES = ("mp3", "m4a", "opus", "flac")

_UNAVAILABLE_TITLES = {"[private video]", "[deleted video]", "[unavailable video]"}

_CODEC_NAMES = [
    (("avc1", "avc3", "h264"), "H.264"),
    (("hev1", "hvc1", "h265", "hevc"), "H.265"),
    (("vp09", "vp9"), "VP9"),
    (("vp08", "vp8"), "VP8"),
    (("av01",), "AV1"),
    (("theora",), "Theora"),
    (("mp4a", "aac"), "AAC"),
    (("opus",), "Opus"),
    (("vorbis",), "Vorbis"),
    (("mp3",), "MP3"),
    (("flac",), "FLAC"),
    (("ec-3", "eac3"), "E-AC-3"),
    (("ac-3", "ac3"), "AC-3"),
]

# Which sound-format card a source codec already is, so it needs no converting.
_CHOICE_FOR_CODEC = {"Opus": "opus", "AAC": "m4a", "MP3": "mp3", "FLAC": "flac"}

_AUDIO_EXTS = {"mp3", "m4a", "opus", "ogg", "oga", "flac", "wav", "aac", "weba"}


def codec_name(codec: str | None) -> str | None:
    """A readable name for a yt-dlp codec string such as 'avc1.4D400B'."""
    if not codec or codec == "none":
        return None
    lowered = codec.lower()
    for prefixes, name in _CODEC_NAMES:
        if lowered.startswith(prefixes):
            return name
    return codec.split(".")[0]


def _known(value: str | None) -> bool:
    return bool(value) and value != "none"


def _skip(fmt: dict) -> bool:
    note = (fmt.get("format_note") or "").lower()
    return fmt.get("ext") == "mhtml" or "storyboard" in note or not fmt.get("format_id")


def has_picture(fmt: dict) -> bool:
    vcodec = fmt.get("vcodec")
    if vcodec == "none":
        return False
    if _known(vcodec):
        return True
    # Codec not given (common on the Internet Archive): trust the picture size.
    return bool(fmt.get("height") or fmt.get("width"))


def is_sound_only(fmt: dict) -> bool:
    if has_picture(fmt):
        return False
    if fmt.get("acodec") == "none":
        return False
    return fmt.get("vcodec") == "none" or _known(fmt.get("acodec")) or fmt.get("ext") in _AUDIO_EXTS


def has_sound(fmt: dict) -> bool | None:
    """True or False when yt-dlp says, None when it does not know."""
    acodec = fmt.get("acodec")
    if acodec == "none":
        return False
    return True if _known(acodec) else None


def lines_of(fmt: dict) -> int | None:
    """The picture's "p" number, the way YouTube labels it.

    1080 for 1920x1080, for an upright 1080x1920, and for a widescreen film
    cropped to 1920x818: the short side, or the long side's 16:9 equivalent if
    that is larger.
    """
    height, width = fmt.get("height"), fmt.get("width")
    if height and width:
        short, long = min(height, width), max(height, width)
        return max(short, round(long * 9 / 16))
    return height or None


def estimated_bytes(fmt: dict, duration: float | None) -> int | None:
    size = fmt.get("filesize") or fmt.get("filesize_approx")
    if size:
        return int(size)
    rate = fmt.get("tbr") or ((fmt.get("vbr") or 0) + (fmt.get("abr") or 0))
    if rate and duration:
        return int(rate * 1000 / 8 * duration)
    return None


def _is_drc(fmt: dict) -> bool:
    return "drc" in (fmt.get("format_id") or "").lower() or "drc" in (fmt.get("format_note") or "").lower()


# Picture codecs in the order FrostByte asks for them, least wanted first. The
# estimates assume MP4, the default file type, which prefers H.264 because it
# plays on almost anything (see download_command in ytdlp.py).
_PICTURE_CODEC_ORDER = ("VP8", "AV1", "VP9", "H.265", "H.264")


def _plain_download(fmt: dict) -> int:
    """1 for an ordinary file download, 0 for a streamed one (m3u8, dash and so on).

    yt-dlp prefers plain downloads, and on YouTube the streamed copies are much
    larger, so ranking them first would overstate sizes.
    """
    protocol = fmt.get("protocol") or "https"
    return 1 if protocol in ("https", "http") else 0


def _picture_rank(fmt: dict) -> tuple:
    codec = codec_name(fmt.get("vcodec"))
    return (
        lines_of(fmt) or 0,
        fmt.get("fps") or 0,
        _plain_download(fmt),
        1 if has_sound(fmt) is False else 0,  # prefer picture-only streams, as yt-dlp does
        _PICTURE_CODEC_ORDER.index(codec) + 1 if codec in _PICTURE_CODEC_ORDER else 0,
        fmt.get("tbr") or 0,
        fmt.get("filesize") or fmt.get("filesize_approx") or 0,
    )


def _sound_rank(fmt: dict) -> tuple:
    return (
        0 if _is_drc(fmt) else 1,
        _plain_download(fmt),
        1 if codec_name(fmt.get("acodec")) == "AAC" else 0,  # MP4 asks for AAC sound
        fmt.get("abr") or fmt.get("tbr") or 0,
    )


def _quality_text(fmt: dict, sound_only: bool) -> str:
    if sound_only:
        kbps = fmt.get("abr") or fmt.get("tbr")
        return f"Audio · {round(kbps)} kbps" if kbps else "Audio"
    parts = []
    p = lines_of(fmt)
    if p:
        parts.append(f"{p}p")
    elif fmt.get("format_note"):
        parts.append(str(fmt["format_note"]))
    if fmt.get("fps"):
        parts.append(f"{round(fmt['fps'])} fps")
    return " · ".join(parts) or "Video"


def _made_with_text(fmt: dict, sound_only: bool) -> str:
    parts = []
    if sound_only:
        parts.append(codec_name(fmt.get("acodec")) or "Unknown sound")
    else:
        name = codec_name(fmt.get("vcodec"))
        if name:
            parts.append(name)
    if fmt.get("ext"):
        parts.append(str(fmt["ext"]))
    if sound_only:
        parts.append("audio only")
    else:
        sound = has_sound(fmt)
        if sound is False:
            parts.append("video only")
        elif sound:
            parts.append("with sound")
    if _is_drc(fmt):
        parts.append("DRC")
    return " · ".join(parts)


def media_options(info: dict) -> dict | None:
    """The quality cards, sound-format cards and exact format list for one video.

    Returns None when yt-dlp listed no formats at all.
    """
    duration = info.get("duration")
    formats = [f for f in info.get("formats") or [] if not _skip(f)]
    if not formats and info.get("url"):
        formats = [info]  # a single direct file, with no list of formats
    pictures = [f for f in formats if has_picture(f)]
    sounds = [f for f in formats if is_sound_only(f)]
    if not pictures and not sounds:
        return None

    best_sound = max(sounds, key=_sound_rank) if sounds else None
    sound_bytes = estimated_bytes(best_sound, duration) if best_sound else None

    def card(card_id: str, chosen: dict) -> dict:
        size = estimated_bytes(chosen, duration)
        if size is not None and has_sound(chosen) is False and sound_bytes:
            size += sound_bytes
        return {"id": card_id, "height": lines_of(chosen), "fps": chosen.get("fps"), "bytes": size}

    qualities: list[dict] = []
    if pictures:
        best = max(pictures, key=_picture_rank)
        qualities.append(card("best", best))
        shown = {lines_of(best)}
        for tier in QUALITY_TIERS:
            fitting = [f for f in pictures if (lines_of(f) or 0) and lines_of(f) <= tier]
            if not fitting:
                continue
            chosen = max(fitting, key=_picture_rank)
            if lines_of(chosen) in shown:
                continue
            shown.add(lines_of(chosen))
            qualities.append(card(str(tier), chosen))

    # The sound the site sends: the best sound-only stream, or else the sound
    # inside the best combined file.
    source = best_sound
    if source is None:
        with_sound = [f for f in pictures if has_sound(f) is not False]
        source = max(with_sound, key=_picture_rank) if with_sound else None
    audio = None
    if source is not None:
        codec = codec_name(source.get("acodec"))
        kbps = source.get("abr") or (source.get("tbr") if source is best_sound else None)
        original = _CHOICE_FOR_CODEC.get(codec or "")
        choices = []
        for choice in AUDIO_CHOICES:
            if choice == original and best_sound is not None:
                size = sound_bytes
            else:
                rate = CONVERTED_KBPS[choice]
                if choice == original and kbps:
                    rate = kbps
                size = int(rate * 1000 / 8 * duration) if duration else None
            choices.append({"id": choice, "original": choice == original, "bytes": size})
        audio = {
            "codec": codec,
            "kbps": round(kbps) if kbps else None,
            "choices": choices,
        }

    rows = []
    for fmt in sorted(pictures, key=_picture_rank, reverse=True):
        rows.append(_row(fmt, "video", duration))
    for fmt in sorted(sounds, key=_sound_rank, reverse=True):
        rows.append(_row(fmt, "audio", duration))

    return {
        "duration": duration,
        "qualities": qualities,
        "audio": audio,
        "formats": rows,
        # For the Subtitles switch. For a playlist, these are its first video's.
        "subtitles": _subtitle_languages(info),
    }


def _row(fmt: dict, kind: str, duration: float | None) -> dict:
    sound_only = kind == "audio"
    return {
        "id": str(fmt["format_id"]),
        "kind": kind,
        "quality": _quality_text(fmt, sound_only),
        "made_with": _made_with_text(fmt, sound_only),
        "bytes": estimated_bytes(fmt, duration),
    }


def _date(value: str | None) -> str | None:
    if value and re.fullmatch(r"\d{8}", value):
        return f"{value[:4]}-{value[4:6]}-{value[6:]}"
    return None


def _thumbnail(info: dict) -> str | None:
    if info.get("thumbnail"):
        return str(info["thumbnail"])
    thumbnails = [t for t in info.get("thumbnails") or [] if t.get("url")]
    if not thumbnails:
        return None
    # yt-dlp lists thumbnails worst first. Prefer a jpg, which every browser shows.
    jpgs = [t for t in thumbnails if ".webp" not in t["url"]]
    return str((jpgs or thumbnails)[-1]["url"])


def _who(info: dict) -> str | None:
    """Who made it. An email address (the Internet Archive lists uploaders that
    way) is skipped: it is not a name, and it is not FrostByte's to show."""
    candidates: list[str] = []
    for key in ("channel", "uploader", "artist", "creator"):
        if info.get(key):
            candidates.append(str(info[key]))
    creators = info.get("creators")
    if isinstance(creators, list) and creators:
        candidates.append(", ".join(str(c) for c in creators))
    return next((c for c in candidates if not re.fullmatch(r"\S+@\S+\.\S+", c)), None)


def _subtitle_languages(info: dict) -> list[str]:
    return [code for code in (info.get("subtitles") or {}) if code != "live_chat"]


def _entry_url(entry: dict, shared: set[str]) -> str | None:
    """The link that downloads this one entry.

    Its page, when it has one of its own. The Internet Archive gives every file
    of an item the item's page, which would download the first file each time:
    there, the file's own page (/details/item/file) is used, built from the file
    link yt-dlp gives, so yt-dlp still reads its title and every format.
    Elsewhere, the entry's own link.
    """
    page, url = entry.get("webpage_url"), entry.get("url")
    if page and page not in shared:
        return str(page)
    if isinstance(url, str):
        archive = re.match(r"^https?://(?:www\.)?archive\.org/download/(.+)$", url)
        return f"https://archive.org/details/{archive[1]}" if archive else url
    return str(page) if page else None


def _shared_pages(entries: list[dict]) -> set[str]:
    """Pages that more than one entry gives: the page of the whole list, not of one video."""
    pages = [e.get("webpage_url") for e in entries if e.get("webpage_url")]
    return {str(p) for p in pages if pages.count(p) > 1}


def _entry(index: int, entry: dict, shared: set[str] | None = None) -> dict:
    title = entry.get("title") or entry.get("id") or f"Video {index}"
    return {
        "index": index,
        "title": str(title),
        "channel": _who(entry),
        "duration": entry.get("duration"),
        "url": _entry_url(entry, shared or set()),
        "thumbnail": _thumbnail(entry),
        "available": str(title).lower() not in _UNAVAILABLE_TITLES,
        # A premiere that has not started, or a stream that is still on: not a video to save yet.
        "upcoming": entry.get("live_status") in ("is_upcoming", "is_live"),
    }


def _year(info: dict) -> str | None:
    """The release year, when the site gives one apart from the upload date."""
    year = info.get("release_year")
    if isinstance(year, int) and 1800 < year < 2200:
        return str(year)
    release = info.get("release_date")
    if isinstance(release, str) and re.fullmatch(r"\d{8}", release):
        return release[:4]
    return None


def _chapters(info: dict) -> list[dict]:
    """Chapters with a start, an end and a title, in order."""
    usable = [
        c
        for c in info.get("chapters") or []
        if isinstance(c.get("start_time"), (int, float))
        and isinstance(c.get("end_time"), (int, float))
        and c["end_time"] > c["start_time"]
    ]
    usable.sort(key=lambda c: c["start_time"])
    return [
        {
            "title": str(c.get("title") or "").strip() or f"Chapter {number}",
            "start": float(c["start_time"]),
            "end": float(c["end_time"]),
        }
        for number, c in enumerate(usable, 1)
    ]


def naming_details(info: dict) -> dict:
    """What file and folder names and tags can be built from, for one video."""
    return {
        "url": info.get("webpage_url") or info.get("original_url"),
        "title": str(info.get("title") or info.get("id") or "Untitled"),
        "channel": _who(info),
        "upload_date": _date(info.get("upload_date")),
        "release_year": _year(info),
        "chapters": _chapters(info),
        "genre": _genre(info),
        "description": _description(info),
        "duration": info.get("duration"),  # for a watch that keeps only videos longer than some minutes
    }


def _genre(info: dict) -> str | None:
    """The genre, on the few sites that give one, such as Bandcamp."""
    genres = info.get("genres")
    if isinstance(genres, list) and any(genres):
        return ", ".join(str(g) for g in genres if g)
    genre = str(info.get("genre") or "").strip()
    return genre or None


def _description(info: dict) -> str | None:
    """The description yt-dlp writes into the file, shown before it is changed."""
    text = info.get("description")
    if not isinstance(text, str) or not text.strip():
        return None
    return text.replace("\r\n", "\n").strip()[:5000]


def is_playlist(info: dict) -> bool:
    return info.get("_type") in ("playlist", "multi_video")


def first_entry_to_look_up(info: dict) -> str | None:
    """A playlist's first video, to read formats from when the list did not include them."""
    entries = [e for e in info.get("entries") or [] if e]
    shared = _shared_pages(entries)
    for entry in entries:
        found = _entry(0, entry, shared)
        if found["available"] and found["url"]:
            return str(found["url"])
    return None


def describe(info: dict) -> dict:
    """Everything the "found" card, the playlist checklist and step 1 need."""
    base = {
        "url": info.get("webpage_url") or info.get("original_url"),
        "site": info.get("extractor_key") or info.get("extractor"),
        "title": info.get("title") or info.get("id") or "Untitled",
        "channel": _who(info),
        "thumbnail": _thumbnail(info),
        "upload_date": _date(info.get("upload_date")),
    }
    if not is_playlist(info):
        return {
            **base,
            "kind": "video",
            "duration": info.get("duration"),
            "chapters": len(info.get("chapters") or []),
            "subtitles": _subtitle_languages(info),
            "entries": [],
            "media": media_options(info),
            "details": naming_details(info),
        }

    raw_entries = [e for e in info.get("entries") or [] if e]
    shared = _shared_pages(raw_entries)
    entries = [_entry(i + 1, e, shared) for i, e in enumerate(raw_entries)]
    if not base["thumbnail"]:
        base["thumbnail"] = next((t for t in map(_thumbnail, raw_entries) if t), None)
    if not base["channel"]:
        base["channel"] = next((w for w in map(_who, raw_entries) if w), None)
    # Some sites (the Internet Archive, for one) list each video in full, formats
    # included. Use the first one that has them; ytdlp.py fills the gap otherwise.
    media = next(
        (m for m in (media_options(e) for e in raw_entries if e.get("formats")) if m), None
    )
    return {
        **base,
        "kind": "playlist",
        "duration": None,
        "chapters": None,
        "subtitles": [],
        "entries": entries,
        "media": media,
        # Each video's details are looked up when names need them (ytdlp.details).
        "details": None,
    }

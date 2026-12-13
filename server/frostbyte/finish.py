"""Finishing a download in one step: the details, chapters, subtitles, cover and
tags all written into the file with a single ffmpeg run.

yt-dlp's own way adds them one after another, and each one copies the whole
file again. On a hard drive that can take longer than the download itself for a
big video. Here yt-dlp still joins picture and sound and cuts out sponsors, but
it only saves the subtitles and the cover next to the file and says what the
details are. FrostByte then writes everything in one copy, about twice as fast.

It is one setting, "Finish files in one step". Turned off, downloads go back to
yt-dlp's own steps (see ytdlp.download_command) and nothing else changes. To
take it out altogether, delete this module and the few lines that call it.

What goes into the file follows yt-dlp's own steps (FFmpegMetadataPP,
FFmpegEmbedSubtitlePP and EmbedThumbnailPP in yt-dlp's postprocessor folder),
so a file looks the same whichever way it was finished.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import TYPE_CHECKING

from . import cover as covers
from . import media, store

if TYPE_CHECKING:
    from .plan import DownloadPlan

# File types it can finish. A cover in an Opus file needs a tool ffmpeg is not,
# and an exact format's file type is only known once it is saved, so yt-dlp
# finishes those.
FILE_TYPES = ("mp4", "mkv", "webm", "mp3", "m4a", "flac")

# The details yt-dlp writes: each tag, and the fields it takes it from, first found wins.
_DETAILS: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("title",), ("track", "title")),
    (("date",), ("upload_date",)),
    (("description", "synopsis"), ("description",)),
    (("purl", "comment"), ("webpage_url",)),
    (("track",), ("track_number",)),
    (("artist",), ("artist", "artists", "creator", "creators", "uploader", "uploader_id")),
    (("composer",), ("composer", "composers")),
    (("genre",), ("genre", "genres", "categories", "tags")),
    (("album",), ("album", "series")),
    (("album_artist",), ("album_artist", "album_artists")),
    (("disc",), ("disc_number",)),
    (("show",), ("series",)),
    (("season_number",), ("season_number",)),
    (("episode_id",), ("episode", "episode_id")),
    (("episode_sort",), ("episode_number",)),
)
_FIELDS = sorted({f for _, fields in _DETAILS for f in fields} | {"chapters", "requested_subtitles", "language", "vcodec", "acodec"})

# What yt-dlp prints once the file is in place (see ytdlp.ProgressReader).
PRINTS = {
    "FBDETAILS": "%(.{" + ",".join(_FIELDS) + "})j",
    "FBFORMATS": "%(requested_formats.:.{vcodec,acodec,language})j",
    "FBCOVERS": "%(thumbnails.:.filepath)j",
}

_SUBTITLES = ("vtt", "srt", "ass", "ssa")  # text subtitles every file type here can hold
_COVERS = ("jpg", "jpeg", "png")

# Two-letter language codes and their three-letter forms, which files use (ISO 639).
_LANGUAGES = dict(
    pair.split(":")
    for pair in (
        "aa:aar ab:abk ae:ave af:afr ak:aka am:amh an:arg ar:ara as:asm av:ava ay:aym az:aze ba:bak be:bel "
        "bg:bul bh:bih bi:bis bm:bam bn:ben bo:bod br:bre bs:bos ca:cat ce:che ch:cha co:cos cr:cre cs:ces "
        "cu:chu cv:chv cy:cym da:dan de:deu dv:div dz:dzo ee:ewe el:ell en:eng eo:epo es:spa et:est eu:eus "
        "fa:fas ff:ful fi:fin fj:fij fo:fao fr:fra fy:fry ga:gle gd:gla gl:glg gn:grn gu:guj gv:glv ha:hau "
        "he:heb iw:heb hi:hin ho:hmo hr:hrv ht:hat hu:hun hy:hye hz:her ia:ina id:ind in:ind ie:ile ig:ibo "
        "ii:iii ik:ipk io:ido is:isl it:ita iu:iku ja:jpn jv:jav ka:kat kg:kon ki:kik kj:kua kk:kaz kl:kal "
        "km:khm kn:kan ko:kor kr:kau ks:kas ku:kur kv:kom kw:cor ky:kir la:lat lb:ltz lg:lug li:lim ln:lin "
        "lo:lao lt:lit lu:lub lv:lav mg:mlg mh:mah mi:mri mk:mkd ml:mal mn:mon mr:mar ms:msa mt:mlt my:mya "
        "na:nau nb:nob nd:nde ne:nep ng:ndo nl:nld nn:nno no:nor nr:nbl nv:nav ny:nya oc:oci oj:oji om:orm "
        "or:ori os:oss pa:pan pe:per pi:pli pl:pol ps:pus pt:por qu:que rm:roh rn:run ro:ron ru:rus rw:kin "
        "sa:san sc:srd sd:snd se:sme sg:sag si:sin sk:slk sl:slv sm:smo sn:sna so:som sq:sqi sr:srp ss:ssw "
        "st:sot su:sun sv:swe sw:swa ta:tam te:tel tg:tgk th:tha ti:tir tk:tuk tl:tgl tn:tsn to:ton tr:tur "
        "ts:tso tt:tat tw:twi ty:tah ug:uig uk:ukr ur:urd uz:uzb ve:ven vi:vie vo:vol wa:wln wo:wol xh:xho "
        "yi:yid ji:yid yo:yor za:zha zh:zho zu:zul"
    ).split()
)


def file_type(plan: DownloadPlan) -> str | None:
    """The file type the download is saved as, when it is known beforehand."""
    if plan.exact:
        return None
    return plan.container if plan.kind == "video" else plan.sound


def applies(plan: DownloadPlan, *, split: bool) -> bool:
    """Whether FrostByte finishes this download in one step.

    Not for a video split into chapters: its files are written one by one anyway.
    """
    if split or not store.load_settings()["one_step_finish"]:
        return False
    extras = plan.extras
    if not (extras.details or extras.chapters or extras.subtitles or extras.cover):
        return False  # nothing to add
    return file_type(plan) in FILE_TYPES


def ytdlp_options(plan: DownloadPlan, *, for_people: bool = False) -> list[str]:
    """What yt-dlp is asked for instead of its own steps: the subtitles and the
    cover saved next to the file, and the details printed once it is in place."""
    extras = plan.extras
    options: list[str] = []
    if extras.subtitles:
        options += ["--write-subs", "--sub-langs", ",".join(extras.subtitle_languages)]
    if extras.cover:
        # JPEG and PNG stay as they are; anything else becomes PNG, as yt-dlp does.
        options += ["--write-thumbnail", "--convert-thumbnails", "jpg>jpg/png>png/png"]
    # FrostByte adds the chapters itself, after any sponsor segments are cut out.
    options += ["--no-embed-chapters"]
    if not for_people:
        for name, template in PRINTS.items():
            options += ["--print", f"after_move:{name} {template}"]
    return options


def _long_language(code: str) -> str:
    return _LANGUAGES.get(code[:2]) or code


def _value(info: dict, fields: tuple[str, ...]) -> str | None:
    value = next((info[f] for f in fields if info.get(f) is not None), None)
    if value in ("", None):
        return None
    if isinstance(value, (list, tuple)):
        value = ", ".join(map(str, value))
    return str(value).replace("\0", "")


def details_arguments(info: dict, formats: list[dict] | None) -> list[str]:
    """ffmpeg's options for the details, as yt-dlp's own details step writes them."""
    tags: dict[str, str] = {}
    for names, fields in _DETAILS:
        value = _value(info, fields)
        if value is not None:
            tags.update(dict.fromkeys(names, value))
    out: list[str] = []
    for name, value in tags.items():
        out += ["-metadata", f"{name}={value}"]
    # The language of each picture and sound stream, as the site gave it.
    index = 0
    for fmt in formats or [info]:
        count = 2 if "none" not in (fmt.get("vcodec"), fmt.get("acodec")) else 1
        language = str(fmt.get("language") or "")
        language = language.lower() if len(language) == 3 else _LANGUAGES.get(language.lower()[:2], language)
        if language:
            for stream in range(index, index + count):
                out += [f"-metadata:s:{stream}", f"language={language}"]
        index += count
    return out


def chapter_file(chapters: list[dict], length: float | None) -> str:
    """The chapters as ffmpeg reads them (FFMETADATA), the way yt-dlp writes them."""

    def escape(text: str) -> str:
        return re.sub(r"([\\=;#\n])", r"\\\1", text)

    lines = [";FFMETADATA1"]
    for number, chapter in enumerate(chapters):
        start = chapter.get("start_time") or 0
        end = chapter.get("end_time")
        if end is None:
            following = chapters[number + 1].get("start_time") if number + 1 < len(chapters) else None
            end = following if following is not None else length or start
        lines += ["[CHAPTER]", "TIMEBASE=1/1000", "START=%d" % (start * 1000), "END=%d" % (end * 1000)]
        if chapter.get("title"):
            lines.append(f"title={escape(str(chapter['title']))}")
    return "\n".join(lines) + "\n"


def finish(ffmpeg: Path, file: Path, plan: DownloadPlan, printed: dict, tags: dict | None) -> None:
    """Write everything into the saved file in one copy, then tidy away the side files.

    printed holds what yt-dlp printed (see PRINTS). Raises media.MediaProblem if ffmpeg fails.
    """
    extras = plan.extras
    info = printed.get("FBDETAILS") or {}
    kind = file.suffix[1:].lower()
    streams, length = media.probe(ffmpeg, file)
    inputs: list[Path] = [file]
    options = ["-map", "0", "-dn", "-ignore_unknown", "-c", "copy"]
    if kind in ("mp4", "m4a"):
        options += ["-c:s", "mov_text"]
    used: list[Path] = []  # side files written into the file, removed afterwards
    written = len(streams)  # streams in the new file so far

    if extras.subtitles and kind in ("mp4", "mkv", "webm"):
        number = streams.count("subtitle")
        for language, subtitle in (info.get("requested_subtitles") or {}).items():
            path = Path(subtitle.get("filepath") or "")
            sub_type = str(subtitle.get("ext") or path.suffix[1:]).lower()
            # WebM files hold WebVTT subtitles only.
            if not path.is_file() or sub_type not in (("vtt",) if kind == "webm" else _SUBTITLES):
                continue
            inputs.append(path)
            options += ["-map", f"{len(inputs) - 1}:0", f"-metadata:s:s:{number}", f"language={_long_language(language)}"]
            if subtitle.get("name"):
                options += [f"-metadata:s:s:{number}", f"handler_name={subtitle['name']}"]
                options += [f"-metadata:s:s:{number}", f"title={subtitle['name']}"]
            used.append(path)
            number += 1
            written += 1

    cover = next((Path(p) for p in reversed(printed.get("FBCOVERS") or []) if p and Path(p).is_file()), None)
    if extras.cover and cover is not None and kind != "webm":
        covers.trim(ffmpeg, cover)  # no bars around album art put up as a video
        cover_type = cover.suffix[1:].lower()
        if kind == "mkv":
            mimetype = f"image/{cover_type.replace('jpg', 'jpeg')}"
            options += ["-attach", str(cover), f"-metadata:s:{written}", f"mimetype={mimetype}"]
            options += [f"-metadata:s:{written}", f"filename=cover.{cover_type}"]
        else:
            inputs.append(cover)
            picture = streams.count("video")  # the cover comes after the file's own pictures
            options += ["-map", f"{len(inputs) - 1}:0", f"-disposition:v:{picture}", "attached_pic"]
            if cover_type not in _COVERS:
                options += [f"-c:v:{picture}", "png"]
            if kind in ("mp3", "flac"):
                options += [f"-metadata:s:v:{picture}", "comment=Cover (front)"]
            if kind == "mp3":
                options += ["-id3v2_version", "3", f"-metadata:s:v:{picture}", "title=Album cover"]
        used.append(cover)

    temporary = media.temporary(file)
    chapters_path = temporary.with_name(temporary.stem + ".chapters.txt")
    chapters = info.get("chapters") if extras.chapters else None
    if chapters:
        chapters_path.write_text(chapter_file(chapters, length), encoding="utf-8")
        inputs.append(chapters_path)
        # As yt-dlp does: the chapters, and the file's details start from the chapter file's (none).
        options += ["-map_metadata", str(len(inputs) - 1), "-map_chapters", str(len(inputs) - 1)]

    if extras.details:
        if kind == "mp3":
            options += ["-write_id3v1", "1"]  # Windows Explorer reads only the older kind of MP3 tags
        options += details_arguments(info, printed.get("FBFORMATS"))
        options += media.tag_arguments(tags)  # the approved tags last, so they win
    if kind in ("mp4", "m4a"):
        options += ["-movflags", "+faststart"]  # can start playing before it has all loaded

    command = [str(ffmpeg), "-hide_banner", "-loglevel", "error", "-nostdin", "-y"]
    for path in inputs:
        command += ["-i", str(path)]
    command += [*options, str(temporary)]
    try:
        media.run(command, "FrostByte could not add the extras to the file")
        os.replace(temporary, file)
    finally:
        temporary.unlink(missing_ok=True)
        chapters_path.unlink(missing_ok=True)
        for path in used:
            path.unlink(missing_ok=True)

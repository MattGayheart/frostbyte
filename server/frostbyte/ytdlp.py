"""The only module that runs yt-dlp.

The rest of FrostByte never builds a yt-dlp command line itself. It asks this
module, which returns plain data or raises LinkProblem with a message written
for the person using FrostByte.
"""

from __future__ import annotations

import json
import os
import re
import shlex
import signal
import subprocess
import sys
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING

from . import browsers, cover, errors, finish, lookup, media, store, tools

if TYPE_CHECKING:
    from .plan import Checked, DownloadPlan

# Long playlists take a while to list, so this is generous.
LOOKUP_TIMEOUT = 180
MAX_LINK_LENGTH = 4000

# Options for every lookup:
#   --ignore-config  a yt-dlp config file on this computer must not change what FrostByte sees
#   --flat-playlist  list a playlist's videos without opening each one (fast)
#   --no-playlist    a link to one video inside a playlist means that video
_LOOKUP_OPTIONS = (
    "--ignore-config",
    "--no-warnings",
    "--encoding",
    "utf-8",
    "--flat-playlist",
    "--no-playlist",
    "--dump-single-json",
)

_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

_SCHEME = re.compile(r"^[a-z][a-z0-9+.-]*://", re.IGNORECASE)
_BARE_ADDRESS = re.compile(r"^[\w-]+(\.[\w-]+)+(:\d+)?(/\S*)?$")
_WEB_LINK = re.compile(r"^https?://[^\s/?#]+\.[^\s/?#]+\S*$", re.IGNORECASE)


class LinkProblem(Exception):
    def __init__(self, problem: errors.Problem) -> None:
        super().__init__(problem.what)
        self.problem = problem


def clean_link(text: str) -> str:
    """The link to look up, or LinkProblem(BAD_LINK) if it is not a web address.

    An address typed without https:// (such as youtube.com/watch?v=...) gets it added.
    """
    link = (text or "").strip()
    if not _SCHEME.match(link) and _BARE_ADDRESS.match(link):
        link = "https://" + link
    if len(link) > MAX_LINK_LENGTH or not _WEB_LINK.match(link):
        raise LinkProblem(errors.BAD_LINK)
    return link


def _program() -> Path:
    found = tools.find(tools.YTDLP)
    if found is None:
        raise LinkProblem(errors.NO_YTDLP)
    return found.path


def signin_browser() -> str | None:
    """The browser whose sign-ins yt-dlp uses, as chosen in Settings, or None."""
    return store.load_settings()["signin_browser"]


def signin_options(browser: str | None) -> list[str]:
    """Ask the site as the person signed in to it in that browser (see browsers.py)."""
    return ["--cookies-from-browser", browser] if browser else []


def deno_path() -> Path | None:
    """The deno yt-dlp should run JavaScript with, or None when there is none."""
    found = tools.find(tools.DENO)
    return found.path if found else None


def js_options(deno: Path | None) -> list[str]:
    """Let yt-dlp answer a site's JavaScript checks (YouTube's, for one) with this deno.

    yt-dlp looks for deno on PATH by itself. Naming FrostByte's own copy lets it
    find that one too.
    """
    return ["--js-runtimes", f"deno:{deno}"] if deno else []


def _dump(program: Path, link: str, browser: str | None = None, extra: tuple[str, ...] = ()) -> dict:
    # "--" ends the options, so a link can never be read as one.
    command = [str(program), *_LOOKUP_OPTIONS, *extra, *signin_options(browser), *js_options(deno_path()), "--", link]
    try:
        done = subprocess.run(
            command,
            capture_output=True,
            stdin=subprocess.DEVNULL,
            encoding="utf-8",
            errors="replace",
            timeout=LOOKUP_TIMEOUT,
            creationflags=_NO_WINDOW,
        )
    except subprocess.TimeoutExpired as error:
        raise LinkProblem(errors.TIMED_OUT) from error
    except OSError as error:
        raise LinkProblem(
            errors.Problem(
                what="yt-dlp would not start",
                todo="It may be damaged or blocked by antivirus software. Open Settings to check "
                "the helper tools.",
                details=str(error),
            )
        ) from error
    info = None
    if (done.stdout or "").strip():
        try:
            info = json.loads(done.stdout)
        except ValueError:
            info = None
    if done.returncode != 0 or not isinstance(info, dict):
        raise LinkProblem(errors.for_signin(errors.from_ytdlp(done.stderr or ""), browsers.name(browser)))
    return info


def look_up(text: str) -> dict:
    """Ask yt-dlp about a link and describe what it found."""
    link = clean_link(text)
    program = _program()
    browser = signin_browser()
    info = _dump(program, link, browser)
    found = lookup.describe(info)
    found["url"] = found["url"] or link
    if found["kind"] == "playlist" and found["media"] is None:
        first = lookup.first_entry_to_look_up(info)
        if first:
            try:
                found["media"] = lookup.media_options(_dump(program, first, browser))
            except LinkProblem:
                # The list itself is still useful. The screens explain that the
                # formats could not be read.
                found["media"] = None
    return found


def list_videos(text: str, newest: int | None = None) -> dict:
    """What a channel or playlist lists, for a watch: no formats, so it stays quick.

    With ``newest``, only that many from the top of the list, which on a channel's
    Videos tab are its newest videos: a channel with thousands of them is listed
    in a moment.
    """
    link = clean_link(text)
    extra = ("--playlist-items", f"1:{newest}") if newest else ()
    found = lookup.describe(_dump(_program(), link, signin_browser(), extra))
    found["url"] = found["url"] or link
    return found


def details(text: str) -> dict:
    """Ask yt-dlp about one video, for the names and tags built from it."""
    link = clean_link(text)
    info = _dump(_program(), link, signin_browser())
    if lookup.is_playlist(info):
        raise LinkProblem(errors.Problem(
            "That is a playlist, not one video",
            "Look the playlist up and pick its videos from the list.",
        ))
    found = lookup.naming_details(info)
    found["url"] = found["url"] or link
    return found


# --------------------------------------------------------------------------
# Downloading
# --------------------------------------------------------------------------

# Converted sound aims for the rates lookup.py uses for its size estimates.
_AUDIO_QUALITY = {"mp3": "2", "m4a": "160K", "opus": "128K"}  # mp3: VBR 2, about 190 kbps

# yt-dlp reports progress through these templates, one line each, so FrostByte
# never has to read its human-readable output.
_PROGRESS = (
    "download:FBDL %(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|"
    "%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|"
    "%(info.vcodec)s|%(info.acodec)s|%(info.ext)s"
)

# Downloads that are not the video itself. They are small and do not move the bar.
_SIDE_FILES = {"vtt", "srt", "ass", "ssa", "ttml", "srv1", "srv2", "srv3", "json3", "lrc", "jpg", "jpeg", "png", "webp"}
_POSTPROCESS = "postprocess:FBPP %(progress.status)s|%(progress.postprocessor)s"


def _output_template(target: Path, root: Path) -> str:
    # "%" starts a field in yt-dlp's templates, so a literal one is doubled.
    relative = target.relative_to(root).as_posix().replace("%", "%%")
    return relative + ".%(ext)s"


def download_command(
    program: Path,
    ffmpeg: Path | None,
    plan: DownloadPlan,
    item: Checked,
    *,
    for_people: bool = False,
    browser: str | None = None,
    deno: Path | None = None,
    one_step: bool = False,
    limit_rate: int | None = None,
    converting: Path | None = None,
) -> list[str]:
    """The yt-dlp command for one video of a checked plan.

    With limit_rate, the download uses at most that many bytes a second.

    With one_step, yt-dlp saves the subtitles and the cover next to the file and
    FrostByte adds them, the details and the chapters in one go (see finish.py).
    Without it, yt-dlp adds each of them itself.

    With a browser, yt-dlp asks the site as the person signed in to it there.
    With deno, yt-dlp can answer the site's JavaScript checks.

    With converting, ffmpeg writes how far it has got with converting the sound
    to that file, which Download reads to show the percentage and time left.

    With for_people, the parts that only let FrostByte follow progress and find
    its own ffmpeg and deno are left out, so "Show the yt-dlp command" shows what matters.
    """
    command = [str(program), "--ignore-config", "--no-playlist"]
    if not for_people:
        command += [
            "--encoding", "utf-8",
            "--newline",
            "--no-colors",
            "--quiet",
            "--progress",
            "--no-simulate",
            "--progress-template", _PROGRESS,
            "--progress-template", _POSTPROCESS,
            # The size, and for part of a video where it starts and ends in the whole.
            "--print", "before_dl:FBSIZE %(filesize,filesize_approx)s|%(section_start)s|%(section_end)s|%(duration)s",
            "--print", "after_move:FBFILE %(filepath)s",
            # Within one download, wait longer and longer between retries
            # (1, 2, 4... up to 30 seconds) instead of asking again at once.
            "--retry-sleep", "http:exp=1:30",
            "--retry-sleep", "fragment:exp=1:30",
        ]
        if ffmpeg is not None:
            command += ["--ffmpeg-location", str(ffmpeg.parent)]
        command += js_options(deno)
    command += signin_options(browser)
    command += ["--no-mtime"]  # the file's date is when it was saved, not when it was uploaded
    if item.part:
        # Only that piece is fetched. It starts at the key frame just before, so it can begin a moment early.
        start, end = item.part
        command += ["--download-sections", f"*{_seconds(start)}-{'inf' if end is None else _seconds(end)}"]
    if limit_rate:
        command += ["--limit-rate", str(limit_rate)]

    if plan.kind == "video":
        if plan.exact:
            # Add the best sound only when the exact format has none of its own.
            command += ["-f", f"{plan.exact}[acodec=none]+ba/{plan.exact}"]
        else:
            # WebM can only hold VP9, AV1 or VP8 pictures with Opus or Vorbis sound,
            # so it asks for streams that are already WebM.
            selector = "bv*[ext=webm]+ba[ext=webm]/b[ext=webm]/bv*+ba/b" if plan.container == "webm" else "bv*+ba/b"
            command += ["-f", selector]
            cap = {"best": "", "1080": ":1080", "720": ":720", "480": ":480"}[plan.quality]
            # Resolution first, then codecs that suit the file type. MP4 promises
            # "plays on almost anything", so it prefers H.264 pictures and AAC sound.
            prefer = "vcodec:h264,acodec:m4a" if plan.container == "mp4" else ""
            command += ["-S", ",".join(part for part in (f"res{cap}", "fps", prefer) if part)]
        command += ["--merge-output-format", plan.container, "--remux-video", plan.container]
    else:
        if plan.exact:
            command += ["-f", plan.exact, "-x"]  # the exact sound, not converted
        else:
            command += ["-f", "ba/b", "-x", "--audio-format", plan.sound]
            if plan.sound == "m4a":
                command += ["-S", "acodec:aac"]  # take AAC when offered, so nothing is converted
            if plan.sound in _AUDIO_QUALITY:
                command += ["--audio-quality", _AUDIO_QUALITY[plan.sound]]
            if converting is not None and not for_people:
                # yt-dlp says nothing while ffmpeg converts, which for a long video takes
                # minutes. ffmpeg itself writes where it is to this file. "file:" keeps a
                # Windows drive letter from being read as a protocol.
                where = f"file:{converting.as_posix()}"
                command += ["--postprocessor-args", f'ExtractAudio+ffmpeg_i:-progress "{where}" -stats_period 0.5']

    extras = plan.extras
    if one_step:
        command += finish.ytdlp_options(plan, for_people=for_people)
    else:
        if extras.details:
            command += ["--embed-metadata", "--no-embed-info-json", *tag_options(item)]
        if extras.cover:
            command += ["--embed-thumbnail"]
            if ffmpeg is not None and not for_people:
                command += cover.ytdlp_options(ffmpeg)  # no bars around album art put up as a video
        if extras.subtitles:
            command += ["--embed-subs", "--sub-langs", ",".join(extras.subtitle_languages)]
        command += ["--embed-chapters"] if extras.chapters else ["--no-embed-chapters"]
    if extras.sponsors:
        command += ["--sponsorblock-remove", ",".join(extras.sponsor_segments)]

    # Never overwrite a file unless the person chose Replace for it.
    command += ["--force-overwrites"] if item.replace else ["--no-overwrites"]
    command += ["-P", str(item.save_root), "-o", _output_template(item.target, item.save_root)]
    command += ["--", item.url]
    return command


def _seconds(value: float) -> str:
    """90.0 as "90", 245.25 as "245.25": plain seconds for yt-dlp."""
    return f"{value:.3f}".rstrip("0").rstrip(".")


def tag_options(item: Checked) -> list[str]:
    """The approved tags, written by yt-dlp's own details step ("Metadata").

    yt-dlp puts these after the details it writes itself, and ffmpeg keeps the
    last value given for each tag, so the approved ones win. That saves copying
    the whole file once more just for the tags. A video split into chapters gets
    its tags as each chapter is cut instead.
    """
    tags = media.tag_arguments(item.tags)
    if not tags or item.chapters:
        return []
    # yt-dlp splits what follows the colon the way a Unix shell would.
    return ["--ppa", "Metadata+ffmpeg_o:" + shlex.join(tags)]


def readable_command(command: list[str]) -> str:
    """The command as someone would type it, for "Show the yt-dlp command"."""

    def quote(part: str) -> str:
        return f'"{part}"' if re.search(r'[\s"%*?|<>&()]', part) or part == "" else part

    shown = ["yt-dlp", *command[1:]]
    return " ".join(quote(part) for part in shown)


@dataclass
class Progress:
    """What a running download has reported so far."""

    phase: str = "starting"  # "starting", "downloading" or "finishing"
    percent: float = 0.0
    speed: float | None = None  # bytes per second
    eta: float | None = None  # seconds
    size: float | None = None  # bytes, picture and sound together, once yt-dlp says
    step: str | None = None  # the finishing step running now, such as "Merger"
    # While the sound is converted: how far along, 0 to 100, and about how many seconds are left.
    step_percent: float | None = None
    step_eta: float | None = None
    file: str | None = None
    # What yt-dlp printed for FrostByte to finish the file in one step (see finish.PRINTS).
    printed: dict = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)
    log: list[str] = field(default_factory=list)


def _number(text: str) -> float | None:
    try:
        return float(text)
    except ValueError:
        return None


class ProgressReader:
    """Turns yt-dlp's output lines into a Progress, one line at a time."""

    def __init__(self) -> None:
        self.progress = Progress()
        self._total: float | None = None  # all streams together, when yt-dlp knows
        self._done = 0.0  # bytes of streams already finished
        self._stream = 0.0  # bytes of the stream downloading now
        self.length: float | None = None  # seconds of the video, or of the part saved

    def feed(self, line: str) -> bool:
        """Read one line. Returns True if the progress changed."""
        line = line.rstrip("\r\n")
        progress = self.progress
        if line.startswith("FBSIZE "):
            size, *section = line[7:].split("|")
            self._total = _number(size)
            if len(section) == 3:
                start, end, length = (_number(value) for value in section)
                self.length = length
                if start is not None and length:
                    self.length = max(0.0, min(end if end is not None else length, length) - start)
            if self._total and len(section) == 3:
                # Part of a video: only its share of the whole is downloaded.
                start, end, length = (_number(value) for value in section)
                if start is not None and end is not None and length:
                    self._total *= max(0.0, min(end, length) - start) / length
            if self._total and self._total > 0:
                progress.size = self._total
                return True
            return False
        if line.startswith("FBFILE "):
            progress.file = line[7:].strip()
            return True
        name, _, value = line.partition(" ")
        if name in finish.PRINTS:
            try:
                progress.printed[name] = json.loads(value)
            except ValueError:
                progress.printed[name] = None
            return False
        if line.startswith("FBPP "):
            status, _, step = line[5:].partition("|")
            if progress.phase == "starting":
                # Steps that run before downloading, such as fetching the
                # SponsorBlock segments, are part of getting started.
                return False
            progress.phase = "finishing"
            if status == "started":
                progress.step, progress.step_percent, progress.step_eta = step, None, None
            progress.speed = progress.eta = None
            return True
        if line.startswith("FBDL "):
            parts = line[5:].split("|")
            if len(parts) < 8:
                return False
            status, done, total, estimate, speed, eta, vcodec, acodec = parts[:8]
            ext = parts[8].strip().lower() if len(parts) > 8 else "NA"
            # Subtitles download too, but they are tiny. Only the picture and sound
            # count towards progress. Some sites, such as the Internet Archive, give
            # no codec for a video, so its file type tells it apart from a subtitle.
            if ext in _SIDE_FILES or (vcodec == "NA" and acodec == "NA" and ext in ("NA", "na", "")):
                return False
            done_bytes = _number(done) or 0.0
            stream_total = _number(total) or _number(estimate)
            if status == "finished":
                self._done += stream_total or done_bytes
                self._stream = 0.0
            else:
                self._stream = done_bytes
            progress.phase = "downloading"
            progress.step = None
            progress.speed = _number(speed)
            progress.eta = _number(eta)
            if self._total:
                share = (self._done + self._stream) / self._total
            elif stream_total:
                share = done_bytes / stream_total
            else:
                share = 0.0
            progress.percent = max(progress.percent, min(99.0, share * 100))
            return True
        if line.strip():
            progress.log.append(line)
            del progress.log[:-40]  # keep the last few lines for the details
            if line.startswith("ERROR:"):
                progress.errors.append(line)
        return False


def converted_so_far(text: str) -> tuple[float | None, float | None]:
    """From what ffmpeg writes with -progress: seconds converted, and how many
    times faster than playing it goes ("18.3x"). None for what it has not said."""
    done = [float(value) for value in re.findall(r"^out_time_us=(\d+)\s*$", text, re.MULTILINE)]
    speeds = [float(value) for value in re.findall(r"^speed=\s*([\d.]+)x\s*$", text, re.MULTILINE)]
    return (done[-1] / 1_000_000 if done else None), (speeds[-1] if speeds else None)


def converting_progress(text: str, length: float | None) -> tuple[float, float | None] | None:
    """Percent converted and about how many seconds are left, or None before ffmpeg has said."""
    done, speed = converted_so_far(text)
    if done is None or not length:
        return None
    percent = max(0.0, min(99.0, done / length * 100))
    eta = max(0.0, length - done) / speed if speed else None
    return percent, eta


# How often the converting progress is looked at, in seconds.
CONVERTING_EVERY = 0.5


class Download:
    """One running yt-dlp download. ``run`` blocks; ``cancel`` may be called from another thread."""

    def __init__(self, command: list[str]) -> None:
        self.command = command
        self._process: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self.cancelled = False
        # Where ffmpeg writes how far it has got with converting (see download_command).
        self.converting: Path | None = None

    def run(self, on_progress: Callable[[Progress], None]) -> Progress:
        try:
            return self._run(on_progress)
        finally:
            if self.converting is not None:
                self.converting.unlink(missing_ok=True)

    def _follow_converting(self, reader: ProgressReader, tell: Callable[[], None], done: threading.Event) -> None:
        """While ffmpeg converts the sound, read how far it has got."""
        assert self.converting is not None
        while not done.wait(CONVERTING_EVERY):
            if reader.progress.step != "ExtractAudio":
                continue
            try:
                text = self.converting.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            found = converting_progress(text, reader.length)
            if found is not None and found != (reader.progress.step_percent, reader.progress.step_eta):
                reader.progress.step_percent, reader.progress.step_eta = found
                tell()

    def _run(self, on_progress: Callable[[Progress], None]) -> Progress:
        reader = ProgressReader()
        with self._lock:
            if self.cancelled:
                return reader.progress
            try:
                self._process = subprocess.Popen(
                    self.command,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    stdin=subprocess.DEVNULL,
                    encoding="utf-8",
                    errors="replace",
                    creationflags=_NO_WINDOW,
                    # Its own group, so Cancel and Pause can stop it and what it started.
                    start_new_session=sys.platform != "win32",
                )
            except OSError as error:
                reader.progress.errors.append(f"ERROR: yt-dlp would not start: {error}")
                return reader.progress
        process = self._process
        assert process.stdout is not None
        telling = threading.Lock()

        def tell() -> None:
            with telling:
                on_progress(reader.progress)

        done = threading.Event()
        if self.converting is not None:
            self.converting.unlink(missing_ok=True)
            threading.Thread(
                target=self._follow_converting, args=(reader, tell, done), name="frostbyte-converting", daemon=True
            ).start()
        try:
            for line in process.stdout:
                with telling:
                    changed = reader.feed(line)
                if changed:
                    tell()
        finally:
            done.set()
        code = process.wait()
        if code != 0 and not reader.progress.errors and not self.cancelled:
            reader.progress.errors.append(
                (reader.progress.log or [f"yt-dlp stopped with code {code}"])[-1]
            )
        return reader.progress

    def cancel(self) -> None:
        with self._lock:
            self.cancelled = True
            if self._process and self._process.poll() is None:
                stop_tree(self._process)


def stop_tree(process: subprocess.Popen) -> None:
    """Stop a program and every program it started.

    yt-dlp's own program unpacks itself and runs as a second process, which
    starts ffmpeg in turn. Stopping only the first leaves the download going.
    """
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/T", "/F", "/PID", str(process.pid)],
            capture_output=True,
            creationflags=_NO_WINDOW,
            check=False,
        )
    else:
        try:
            os.killpg(process.pid, getattr(signal, "SIGKILL", signal.SIGTERM))
        except OSError:
            pass
    try:
        process.kill()
    except OSError:
        pass

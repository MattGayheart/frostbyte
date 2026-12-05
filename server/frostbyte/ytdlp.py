"""The only module that runs yt-dlp.

The rest of FrostByte never builds a yt-dlp command line itself. It asks this
module, which returns plain data or raises LinkProblem with a message written
for the person using FrostByte.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from . import errors, lookup, tools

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


def _dump(program: Path, link: str) -> dict:
    # "--" ends the options, so a link can never be read as one.
    command = [str(program), *_LOOKUP_OPTIONS, "--", link]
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
        raise LinkProblem(errors.from_ytdlp(done.stderr or ""))
    return info


def look_up(text: str) -> dict:
    """Ask yt-dlp about a link and describe what it found."""
    link = clean_link(text)
    program = _program()
    info = _dump(program, link)
    found = lookup.describe(info)
    found["url"] = found["url"] or link
    if found["kind"] == "playlist" and found["media"] is None:
        first = lookup.first_entry_to_look_up(info)
        if first:
            try:
                found["media"] = lookup.media_options(_dump(program, first))
            except LinkProblem:
                # The list itself is still useful. The screens explain that the
                # formats could not be read.
                found["media"] = None
    return found

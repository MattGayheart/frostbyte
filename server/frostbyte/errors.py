"""Turns raw errors into what happened and what to do, in plain language.

Every error the web screens show comes through here, so the wording stays
consistent. The raw text is always kept as ``details`` for anyone who wants
to look closer.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, replace
from typing import Literal

# Problems that go away on their own after a wait. The download queue pauses
# and tries again by itself when it meets one.
#   slow:    the site asked FrostByte to slow down (too many requests)
#   offline: the site could not be reached, or the connection dropped
#   space:   the drive is full; the queue goes on once there is room (see space.py)
Wait = Literal["slow", "offline", "space"]


@dataclass(frozen=True)
class Problem:
    what: str  # what happened, as a short heading
    todo: str  # what to do about it
    details: str = ""  # the raw error, shown only on request
    retry: bool = False  # whether trying the same thing again could help
    wait: Wait | None = None  # waiting a while and trying again could fix it by itself

    def as_dict(self) -> dict:
        return asdict(self)


BAD_LINK = Problem(
    what="That does not look like a link",
    todo="Copy the address from your browser's address bar. It should start with https://",
)

NO_YTDLP = Problem(
    what="FrostByte needs yt-dlp first",
    todo="Get the helper tools on the setup card, then look the link up again.",
    retry=True,
)

TIMED_OUT = Problem(
    what="The site took too long to answer",
    todo="Check this computer is online, then try again. Very long playlists can also take a while.",
    retry=True,
)

_TOO_OFTEN = r"http error 429|too many requests"
TOO_OFTEN = Problem(
    what="The site says FrostByte is asking too often",
    todo="Wait a few minutes, then try again.",
    retry=True,
    wait="slow",
)

# Signing in through a browser (see browsers.py) can fail before the site is
# even asked. Checked first, for lookups and downloads alike.
_SIGNIN_PATTERNS: list[tuple[str, Problem]] = [
    (
        r"could not copy .* cookie database|database is locked",
        Problem(
            what="FrostByte could not read the browser's sign-in",
            todo="The browser is using it. Close the browser completely, check it is not still running in "
            "the background, then try again. Firefox does not have this problem.",
            retry=True,
        ),
    ),
    (
        r"decrypt with dpapi|cannot decrypt v\d+ cookies|app.?bound encryption",
        Problem(
            what="The browser keeps its sign-in locked",
            todo="Chrome, Edge and the browsers like them lock their sign-ins so other programs cannot read "
            "them. In Settings, choose Firefox (signed in to the site) or turn browser sign-in off.",
        ),
    ),
    (
        r"could not find .* cookies database|unsupported browser specified for cookies",
        Problem(
            what="FrostByte could not find that browser's sign-in",
            todo="In Settings, choose the browser you are signed in with, or turn browser sign-in off.",
        ),
    ),
]

# YouTube hides its formats behind JavaScript checks that yt-dlp answers with
# deno. Without it, yt-dlp warns "n challenge solving failed" and then finds no
# formats at all. Checked before the general "not available" patterns below.
_NEEDS_JS = (
    r"n challenge solving failed|(n|nsig|signature|sig) challenge|challenge solving failed|"
    r"javascript runtime|js runtime|no video formats found"
)
NEEDS_JS = Problem(
    what="FrostByte needs its JavaScript helper",
    todo="The site checks visitors with JavaScript, and deno answers those checks. Open Settings and check "
    "deno shows as Ready (get the helper tools on the setup card if not). If it is ready, update the "
    "downloader in Settings, then try again.",
    retry=True,
)

ROBOT_CHECK = "The site asked FrostByte to prove it is not a robot"
AGE_CHECK = "This video is age-restricted"
MEMBERS_ONLY = "This is for paying members only"

# Checked in order: the first pattern found in yt-dlp's error message wins.
_YTDLP_PATTERNS: list[tuple[str, Problem]] = [
    *_SIGNIN_PATTERNS,
    (_NEEDS_JS, NEEDS_JS),
    (
        r"unsupported url|is not a valid url",
        Problem(
            what="FrostByte cannot read this link",
            todo="Check it is the address of a video or playlist page. A site's home page or "
            "search results will not work.",
        ),
    ),
    (
        r"private video|this video is private|playlist does not exist|this playlist is private",
        Problem(
            what="This is private",
            todo="Only people the owner has shared it with can watch it, so FrostByte cannot "
            "save it.",
        ),
    ),
    (
        r"members[- ]only|join this channel",
        Problem(
            what=MEMBERS_ONLY,
            todo="FrostByte can save it only as a member: turn on Sign in through your browser in "
            "Settings, with that browser signed in to a member's account.",
        ),
    ),
    (
        r"confirm your age|age[- ]restricted|inappropriate for some users",
        Problem(
            what=AGE_CHECK,
            todo="The site only shows it to signed-in accounts. To save it, turn on Sign in through your "
            "browser in Settings.",
        ),
    ),
    (
        r"not a bot|confirm you.re not a bot",
        Problem(
            what=ROBOT_CHECK,
            todo="Wait a few minutes and try again. If it keeps happening, turn on Sign in through your "
            "browser in Settings.",
            retry=True,
            wait="slow",
        ),
    ),
    (
        r"available in your country|geo.?restrict|available from your location",
        Problem(
            what="This is not available in your country",
            todo="The owner has limited where it can be watched, so FrostByte cannot save it.",
        ),
    ),
    (
        r"premieres in|live event will begin|this live event|is upcoming",
        Problem(
            what="This has not started yet",
            todo="Try again once it has finished premiering or streaming.",
            retry=True,
        ),
    ),
    (_TOO_OFTEN, TOO_OFTEN),
    (
        r"video unavailable|this video is unavailable|has been removed|http error 404|"
        r"does not exist|no longer available|not found",
        Problem(
            what="This is not available",
            todo="It may have been removed, or the link may be wrong. Open the link in your "
            "browser to check it still plays.",
        ),
    ),
    (
        r"getaddrinfo|failed to resolve|name or service not known|nodename nor servname|"
        r"timed out|connection (refused|reset|aborted)|network is unreachable|"
        r"unable to download (webpage|api page)",
        Problem(
            what="FrostByte could not reach the site",
            todo="Check this computer is online, then try again.",
            retry=True,
            wait="offline",
        ),
    ),
]

# The same problems, when FrostByte already signs in through a browser.
_SIGNED_IN_TODO = {
    ROBOT_CHECK: "Wait a few minutes and try again. If it keeps happening, open the site in {browser} and "
    "check you are signed in, then update the downloader in Settings.",
    AGE_CHECK: "Sign in to the site in {browser} with an account that can watch it, then try again.",
    MEMBERS_ONLY: "Sign in to the site in {browser} with a member's account, then try again.",
}


def for_signin(problem: Problem, browser: str | None) -> Problem:
    """The advice for a problem signing in could fix, once FrostByte signs in through a browser."""
    todo = _SIGNED_IN_TODO.get(problem.what)
    if browser is None or todo is None:
        return problem
    return replace(problem, todo=todo.format(browser=browser), retry=True)


_GENERAL = Problem(
    what="FrostByte could not look up this link",
    todo="Try again in a moment. If it keeps happening, the downloader may need an update.",
    retry=True,
)


def _main_message(stderr: str) -> str:
    """The most useful line of yt-dlp's error output: its last ERROR line, if any."""
    lines = [line.strip() for line in stderr.splitlines() if line.strip()]
    errors = [line for line in lines if line.startswith("ERROR:")]
    if errors:
        return errors[-1]
    return lines[-1] if lines else ""


def from_ytdlp(stderr: str) -> Problem:
    """Explain a failed yt-dlp run from what it printed."""
    message = _main_message(stderr)
    lowered = message.lower()
    for pattern, problem in _YTDLP_PATTERNS:
        if re.search(pattern, lowered):
            return replace(problem, details=message)
    return Problem(_GENERAL.what, _GENERAL.todo, message or "yt-dlp stopped without saying why.", True)


# Problems that only happen while downloading or finishing a file. Checked
# before the lookup patterns above, which also apply.
_DOWNLOAD_PATTERNS: list[tuple[str, Problem]] = [
    *_SIGNIN_PATTERNS,
    # Before "unable to download video data" below, which a 429 also says.
    (_TOO_OFTEN, TOO_OFTEN),
    (
        r"no space left|errno 28|disk full|not enough space",
        Problem(
            what="The drive is full",
            todo="Make some room on the drive FrostByte saves to. FrostByte waits for room and tries again by itself.",
            retry=True,
            wait="space",
        ),
    ),
    (
        r"permission denied|errno 13|access is denied|read-only file system",
        Problem(
            what="FrostByte could not write to the save folder",
            todo="Check the folder still exists and is not read-only, then press Try again.",
            retry=True,
        ),
    ),
    (
        r"ffmpeg not found|ffprobe not found|ffmpeg is not installed|"
        r"ffprobe and ffmpeg not found|ffmpeg could not be found",
        Problem(
            what="FrostByte needs ffmpeg to finish this file",
            todo="Open Settings and check the helper tools, then press Try again.",
            retry=True,
        ),
    ),
    (
        r"requested format is not available|requested format not available",
        Problem(
            what="That format is no longer offered",
            todo="Look the link up again and pick a different quality or format.",
        ),
    ),
    (
        r"webm.*(not supported|incompatible|could not)|could not write header|"
        r"incorrect codec parameters|codec not currently supported in container",
        Problem(
            what="This video cannot be saved in that file type",
            todo="Choose MP4 or MKV in step 1 and download it again.",
        ),
    ),
    (
        r"http error 403|forbidden",
        Problem(
            what="The site refused the download",
            todo="Press Try again. If it keeps happening, the downloader may need an update.",
            retry=True,
        ),
    ),
    (
        r"unable to download video data|incomplete|connection|timed out|getaddrinfo|"
        r"read operation timed out|network",
        Problem(
            what="The connection dropped",
            todo="Check this computer is online, then press Try again.",
            retry=True,
            wait="offline",
        ),
    ),
    (
        r"postprocessing|conversion failed|error running ffmpeg|ffmpeg exited",
        Problem(
            what="The file downloaded, but could not be finished",
            todo="Press Try again. If it keeps happening, try a different file type or turn off "
            "some extras.",
            retry=True,
        ),
    ),
]

ALREADY_THERE = Problem(
    what="A file with this name is already there",
    todo="FrostByte did not replace it. Move or rename that file and press Try again, or look the link up "
    "again and choose Replace or Keep both.",
    retry=True,
)

CLOSED_DURING_DOWNLOAD = Problem(
    what="FrostByte was closed during this download",
    todo="Press Try again to start it again.",
    details="FrostByte stopped before the download finished.",
    retry=True,
)


def from_download(error_lines: list[str]) -> Problem:
    """Explain a failed download from yt-dlp's error lines."""
    message = error_lines[-1] if error_lines else ""
    lowered = message.lower()
    details = "\n".join(error_lines)
    for pattern, problem in _DOWNLOAD_PATTERNS:
        if re.search(pattern, lowered):
            return replace(problem, details=details)
    found = from_ytdlp(message)
    if found.what == _GENERAL.what:
        return Problem(
            "The download stopped",
            "Press Try again. If it keeps happening, the downloader may need an update.",
            details or found.details,
            True,
        )
    return replace(found, details=details)


def from_media(what: str, error_lines: list[str]) -> Problem:
    """Explain a failed split or tagging step from ffmpeg's error lines."""
    found = from_download(error_lines)
    if found.what != "The download stopped":
        # A full drive waits for room; a read-only folder is said plainly.
        return found if found.wait == "space" else replace(found, wait=None)
    return Problem(
        what,
        "Press Try again. If it keeps happening, check the save folder has room and is not read-only.",
        found.details,
        True,
    )

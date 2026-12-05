"""Turns raw errors into what happened and what to do, in plain language.

Every error the web screens show comes through here, so the wording stays
consistent. The raw text is always kept as ``details`` for anyone who wants
to look closer.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass


@dataclass(frozen=True)
class Problem:
    what: str  # what happened, as a short heading
    todo: str  # what to do about it
    details: str = ""  # the raw error, shown only on request
    retry: bool = False  # whether trying the same thing again could help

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

# Checked in order: the first pattern found in yt-dlp's error message wins.
_YTDLP_PATTERNS: list[tuple[str, Problem]] = [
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
            what="This is for paying members only",
            todo="FrostByte cannot save videos that need a channel membership.",
        ),
    ),
    (
        r"confirm your age|age[- ]restricted|inappropriate for some users",
        Problem(
            what="This video is age-restricted",
            todo="The site only shows it to signed-in accounts, and FrostByte cannot sign in.",
        ),
    ),
    (
        r"not a bot|confirm you.re not a bot",
        Problem(
            what="The site asked FrostByte to prove it is not a robot",
            todo="Wait a few minutes and try again. If it keeps happening, update the downloader.",
            retry=True,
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
    (
        r"http error 429|too many requests",
        Problem(
            what="The site says FrostByte is asking too often",
            todo="Wait a few minutes, then try again.",
            retry=True,
        ),
    ),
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
        ),
    ),
]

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
            return Problem(problem.what, problem.todo, message, problem.retry)
    return Problem(_GENERAL.what, _GENERAL.todo, message or "yt-dlp stopped without saying why.", True)

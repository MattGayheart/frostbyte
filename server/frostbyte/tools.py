"""Finds, downloads and reports on FrostByte's three helper programs: yt-dlp, ffmpeg and deno.

deno runs JavaScript. yt-dlp needs it to answer the checks some sites, such as
YouTube, set before they hand over a video's formats.

Where each one is looked for, in order:

1. An explicit path (the ``override`` argument, or the FROSTBYTE_YTDLP /
   FROSTBYTE_FFMPEG / FROSTBYTE_DENO environment variable). It can be the
   program itself or the folder it is in.
2. FrostByte's own ``tools`` folder inside its data folder.
3. The system ``PATH``.

Where the downloads come from:

* yt-dlp: the official release program for this operating system, from
  https://github.com/yt-dlp/yt-dlp/releases/latest
* ffmpeg: the builds the yt-dlp project publishes every day at
  https://github.com/yt-dlp/FFmpeg-Builds (Windows and Linux only).
* deno: the official release for this operating system, from
  https://github.com/denoland/deno/releases/latest

Every download is checked against the SHA-256 published with the release
before it is put in place.

Keeping them up to date: once a day FrostByte looks for a newer yt-dlp and deno
(their latest release's version) and a newer ffmpeg build. ffmpeg is built
every day and has no version to compare, so FrostByte only fetches it again
once its copy is FFMPEG_REFRESH_DAYS old and a different build is out. With
"Keep helper tools up to date" on, the newer ones are fetched while nothing is
downloading; otherwise Settings says they are out.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import tarfile
import threading
import time
import zipfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path, PurePosixPath

import httpx

from . import __version__, paths

YTDLP = "ytdlp"
FFMPEG = "ffmpeg"
DENO = "deno"

YTDLP_RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/"
YTDLP_CHECKSUMS = "SHA2-256SUMS"
# Redirects to the page of the newest release, whose address ends in its version.
YTDLP_LATEST = "https://github.com/yt-dlp/yt-dlp/releases/latest"
FFMPEG_RELEASE = "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/"
FFMPEG_CHECKSUMS = "checksums.sha256"
# That project publishes no ffmpeg for Macs, so on a Mac it comes from
# ffmpeg.martin-riedl.de: signed builds for Apple and Intel chips, ffmpeg and
# ffprobe each in its own zip with a .sha256 file beside it. "latest" redirects
# to the folder of the newest release, where those checksum files are.
MAC_FFMPEG_LATEST = "https://ffmpeg.martin-riedl.de/redirect/latest/{asset}/release/"
MAC_FFMPEG_ZIPS = ("ffmpeg.zip", "ffprobe.zip")
# Each deno download has its own checksum file beside it: <file name>.sha256sum
DENO_RELEASE = "https://github.com/denoland/deno/releases/latest/download/"
DENO_CHECKSUM_SUFFIX = ".sha256sum"
DENO_LATEST = "https://github.com/denoland/deno/releases/latest"

# ffmpeg builds change every day, but an older one works just as well, so it is
# only fetched again once FrostByte's copy is this old.
FFMPEG_REFRESH_DAYS = 30
CHECK_EVERY = 24 * 60 * 60  # seconds: look for newer tools once a day
RETRY_SOON = 15 * 60  # seconds: try again this soon when an update had to wait for downloads

# Stops a console window flashing up on Windows each time a tool is run.
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

# Called while a tool downloads: (phase, bytes received, bytes expected).
# The phase is "downloading" or "unpacking". Expected is 0 when unknown.
Progress = Callable[[str, int, int], None]


@dataclass(frozen=True)
class Tool:
    key: str
    program: str  # the command name, without ".exe"
    env: str  # environment variable that holds an explicit path
    version_args: tuple[str, ...]


TOOLS: dict[str, Tool] = {
    YTDLP: Tool(YTDLP, "yt-dlp", "FROSTBYTE_YTDLP", ("--version",)),
    FFMPEG: Tool(FFMPEG, "ffmpeg", "FROSTBYTE_FFMPEG", ("-version",)),
    DENO: Tool(DENO, "deno", "FROSTBYTE_DENO", ("--version",)),
}


class ToolError(Exception):
    """Something went wrong fetching a tool.

    ``message`` is written for the person using FrostByte. ``detail`` is the
    raw error, kept for anyone who wants to look closer.
    """

    def __init__(self, message: str, detail: str = "") -> None:
        super().__init__(message)
        self.message = message
        self.detail = detail


# --------------------------------------------------------------------------
# Finding
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class Found:
    path: Path
    source: str  # "custom" (explicit path), "app" (FrostByte's copy) or "system" (PATH)


def exe_name(program: str) -> str:
    return program + ".exe" if os.name == "nt" else program


def app_path(key: str) -> Path:
    """Where FrostByte keeps its own copy of a tool."""
    tool = TOOLS[key]
    if key == FFMPEG:
        # ffmpeg comes with ffprobe (and, on Windows, its DLLs), so it gets a folder.
        return paths.tools_dir() / "ffmpeg" / exe_name(tool.program)
    return paths.tools_dir() / exe_name(tool.program)


def _resolve_override(tool: Tool, override: str) -> Path | None:
    path = Path(override).expanduser()
    if path.is_dir():
        path = path / exe_name(tool.program)
    return path if path.is_file() else None


def find(key: str, override: str | None = None) -> Found | None:
    """Locate a tool, or return None if it is not on this computer."""
    tool = TOOLS[key]
    override = override or os.environ.get(tool.env)
    if override:
        path = _resolve_override(tool, override)
        if path:
            return Found(path, "custom")
    path = app_path(key)
    if path.is_file():
        return Found(path, "app")
    on_path = shutil.which(tool.program)
    if on_path:
        return Found(Path(on_path), "system")
    return None


# --------------------------------------------------------------------------
# Versions
# --------------------------------------------------------------------------


def parse_ytdlp_version(output: str) -> str | None:
    """``yt-dlp --version`` prints just the version, such as 2026.11.23."""
    match = re.search(r"^\s*(\d{4}\.\d{1,2}\.\d{1,2}(?:\.\d+)?)\s*$", output, re.MULTILINE)
    return match.group(1) if match else None


def parse_ffmpeg_version(output: str) -> str | None:
    """``ffmpeg -version`` starts with "ffmpeg version 7.1.1 Copyright ..."."""
    match = re.search(r"^ffmpeg version (\S+)", output, re.MULTILINE)
    return match.group(1) if match else None


def parse_deno_version(output: str) -> str | None:
    """``deno --version`` starts with "deno 2.5.6 (stable, release, x86_64-pc-windows-msvc)"."""
    match = re.search(r"^deno (\d+\.\d+\.\d+\S*)", output, re.MULTILINE)
    return match.group(1) if match else None


_PARSERS: dict[str, Callable[[str], str | None]] = {
    YTDLP: parse_ytdlp_version,
    FFMPEG: parse_ffmpeg_version,
    DENO: parse_deno_version,
}

# Running a tool just to ask its version takes a moment (yt-dlp unpacks itself
# each time), so the answer is remembered until the file changes.
_version_cache: dict[tuple[str, int, int], str] = {}
_version_lock = threading.Lock()


def read_version(key: str, path: Path) -> str | None:
    """Run the tool and return its version, or None if it would not run."""
    try:
        stat = path.stat()
    except OSError:
        return None
    cache_key = (str(path), stat.st_mtime_ns, stat.st_size)
    # One at a time: if two requests ask at once, the second waits and then
    # reads the remembered answer instead of running the tool again.
    with _version_lock:
        if cache_key in _version_cache:
            return _version_cache[cache_key]
        try:
            done = subprocess.run(
                [str(path), *TOOLS[key].version_args],
                capture_output=True,
                stdin=subprocess.DEVNULL,
                encoding="utf-8",
                errors="replace",
                timeout=60,
                creationflags=_NO_WINDOW,
            )
        except (OSError, subprocess.SubprocessError):
            return None
        version = _PARSERS[key](done.stdout or "")
        if version:
            _version_cache[cache_key] = version
        return version


# --------------------------------------------------------------------------
# Status
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class ToolStatus:
    key: str
    name: str
    state: str  # "ready", "missing" (not on this computer) or "broken" (found, will not run)
    version: str | None
    path: str | None
    source: str | None  # "custom", "app" or "system"
    can_download: bool  # FrostByte knows a download for this kind of computer
    help: str | None  # what to do, when FrostByte cannot sort it out itself

    def as_dict(self) -> dict:
        return asdict(self)


def status(key: str, override: str | None = None) -> ToolStatus:
    tool = TOOLS[key]
    found = find(key, override)
    can_download = download_asset(key) is not None
    custom = override or os.environ.get(tool.env)
    ignored_custom = bool(custom) and (found is None or found.source != "custom")

    help_text: str | None = None
    if found is None:
        state, version = "missing", None
        if not can_download:
            help_text = _manual_install_help(key)
    else:
        version = read_version(key, found.path)
        state = "ready" if version else "broken"
        if state == "broken":
            help_text = (
                f"FrostByte found {tool.program} but it would not run. "
                "It may be damaged or blocked by antivirus software."
            )
    if ignored_custom:
        note = f"The path set in {tool.env} was not found, so it is being ignored."
        help_text = f"{note} {help_text}" if help_text else note

    return ToolStatus(
        key=key,
        name=tool.program,
        state=state,
        version=version,
        path=str(found.path) if found else None,
        source=found.source if found else None,
        can_download=can_download,
        help=help_text,
    )


def _manual_install_help(key: str) -> str:
    program = TOOLS[key].program
    return (
        f"FrostByte cannot fetch {program} for this kind of computer. Install it "
        f"yourself so that typing {program} in a terminal works, then press Check again."
    )


# --------------------------------------------------------------------------
# Which file to download
# --------------------------------------------------------------------------


def _arch(machine: str) -> str | None:
    machine = machine.lower()
    if machine in ("amd64", "x86_64", "x64"):
        return "x64"
    if machine in ("arm64", "aarch64"):
        return "arm64"
    if machine in ("x86", "i386", "i686"):
        return "x86"
    return None


def ytdlp_asset(system: str | None = None, machine: str | None = None) -> str | None:
    """The official yt-dlp release file for this computer, or None if there is none."""
    system = system or platform.system()
    arch = _arch(machine or platform.machine())
    if system == "Windows":
        return {"x64": "yt-dlp.exe", "arm64": "yt-dlp_arm64.exe", "x86": "yt-dlp_x86.exe"}.get(arch)
    if system == "Darwin":
        return "yt-dlp_macos"  # one file for both Intel and Apple chips
    if system == "Linux":
        return {"x64": "yt-dlp_linux", "arm64": "yt-dlp_linux_aarch64"}.get(arch)
    return None


def ffmpeg_asset(system: str | None = None, machine: str | None = None) -> str | None:
    """The yt-dlp project's ffmpeg build for this computer, or None if there is none.

    On Windows the "shared" build is used: it is less than half the download of
    the single-file build because ffmpeg and ffprobe share their libraries.
    """
    system = system or platform.system()
    arch = _arch(machine or platform.machine())
    if system == "Windows":
        name = {"x64": "win64", "arm64": "winarm64", "x86": "win32"}.get(arch)
        return f"ffmpeg-master-latest-{name}-gpl-shared.zip" if name else None
    if system == "Linux":
        name = {"x64": "linux64", "arm64": "linuxarm64"}.get(arch)
        return f"ffmpeg-master-latest-{name}-gpl.tar.xz" if name else None
    if system == "Darwin":
        # Not a file but where the Mac builds are (see MAC_FFMPEG_LATEST).
        name = {"x64": "amd64", "arm64": "arm64"}.get(arch)
        return f"macos/{name}" if name else None
    return None


def deno_asset(system: str | None = None, machine: str | None = None) -> str | None:
    """The official deno release file for this computer, or None if there is none."""
    system = system or platform.system()
    cpu = {"x64": "x86_64", "arm64": "aarch64"}.get(_arch(machine or platform.machine()) or "")
    target = {"Windows": "pc-windows-msvc", "Darwin": "apple-darwin", "Linux": "unknown-linux-gnu"}.get(system)
    return f"deno-{cpu}-{target}.zip" if cpu and target else None


def download_asset(key: str) -> str | None:
    return {YTDLP: ytdlp_asset, FFMPEG: ffmpeg_asset, DENO: deno_asset}[key]()


# --------------------------------------------------------------------------
# Downloading
# --------------------------------------------------------------------------


def new_client() -> httpx.Client:
    return httpx.Client(
        follow_redirects=True,
        timeout=httpx.Timeout(30.0),
        headers={"User-Agent": f"FrostByte/{__version__}"},
    )


def parse_checksums(text: str) -> dict[str, str]:
    """Read a "<sha256>  <file name>" list into {file name: sha256}."""
    sums: dict[str, str] = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) == 2 and re.fullmatch(r"[0-9a-fA-F]{64}", parts[0]):
            sums[parts[1].lstrip("*")] = parts[0].lower()
    return sums


def parse_single_checksum(text: str) -> str | None:
    """The SHA-256 in a checksum file that covers one download.

    deno writes these two ways: "<sha256>  <file name>" (macOS and Linux), and
    PowerShell's Get-FileHash list, with "Hash : <SHA256 IN CAPITALS>" (Windows).
    """
    match = re.search(r"(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])", text)
    return match.group(0).lower() if match else None


# --------------------------------------------------------------------------
# What was installed
# --------------------------------------------------------------------------


def _installed_path() -> Path:
    return paths.tools_dir() / "installed.json"


def _installed() -> dict:
    try:
        data = json.loads(_installed_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def installed_record(key: str) -> dict | None:
    """When FrostByte last fetched a tool, and the SHA-256 of what it downloaded."""
    record = _installed().get(key)
    return record if isinstance(record, dict) else None


def record_install(key: str, sha256: str, when: float | None = None) -> None:
    data = _installed()
    data[key] = {"sha256": sha256, "at": time.time() if when is None else when}
    try:
        _installed_path().parent.mkdir(parents=True, exist_ok=True)
        _installed_path().write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    except OSError:
        pass  # only used to tell when ffmpeg is due again; age falls back to the file's date


def _download_checked(
    client: httpx.Client,
    program: str,
    release: str,
    asset: str,
    checksums: str,
    dest: Path,
    progress: Progress | None,
    *,
    single: bool = False,
) -> str:
    """Download release/asset to dest and make sure it matches the published SHA-256, which it returns.

    ``checksums`` is the file that lists the SHA-256 of every download, or, with
    ``single``, the file that holds just this download's.
    """
    offline = (
        f"FrostByte could not download {program}. "
        "Check that this computer is online, then try again."
    )
    try:
        listing = client.get(release + checksums)
        listing.raise_for_status()
        expected = parse_single_checksum(listing.text) if single else parse_checksums(listing.text).get(asset)
        if not expected:
            raise ToolError(
                f"FrostByte could not check the {program} download, so it was not installed. "
                "Try again in a few minutes.",
                f"{asset} is not listed in {release}{checksums}",
            )
        dest.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        with client.stream("GET", release + asset) as response:
            response.raise_for_status()
            total = int(response.headers.get("content-length") or 0)
            received = 0
            with open(dest, "wb") as out:
                for chunk in response.iter_bytes(chunk_size=256 * 1024):
                    out.write(chunk)
                    digest.update(chunk)
                    received += len(chunk)
                    if progress:
                        progress("downloading", received, total)
    except httpx.HTTPError as error:
        dest.unlink(missing_ok=True)
        raise ToolError(offline, f"{type(error).__name__}: {error}") from error
    except OSError as error:
        dest.unlink(missing_ok=True)
        raise ToolError(
            f"FrostByte could not save {program} on this computer. "
            "Check that the disk is not full, then try again.",
            f"{type(error).__name__}: {error}",
        ) from error

    if digest.hexdigest() != expected:
        dest.unlink(missing_ok=True)
        raise ToolError(
            f"The {program} download did not arrive intact, so it was not installed. Try again.",
            f"SHA-256 of {asset} was {digest.hexdigest()}, expected {expected}",
        )
    return expected


def install_ytdlp(client: httpx.Client, progress: Progress | None = None) -> Path:
    """Download the official yt-dlp program into FrostByte's tools folder."""
    asset = ytdlp_asset()
    if not asset:
        raise ToolError(_manual_install_help(YTDLP))
    dest = app_path(YTDLP)
    part = dest.with_name(dest.name + ".part")
    sha = _download_checked(client, "yt-dlp", YTDLP_RELEASE, asset, YTDLP_CHECKSUMS, part, progress)
    try:
        part.chmod(0o755)
        os.replace(part, dest)
        record_install(YTDLP, sha)
    except OSError as error:
        part.unlink(missing_ok=True)
        raise ToolError(
            "FrostByte could not put yt-dlp in place. If a download is running, "
            "let it finish and try again.",
            f"{type(error).__name__}: {error}",
        ) from error
    return dest


def _wanted_from_ffmpeg_archive(member: str) -> str | None:
    """The file name to keep for an archive member, or None to skip it.

    Keeps ffmpeg and ffprobe (and, on Windows, the libraries beside them) from
    the archive's bin folder, plus the license. Only the bare file name is
    returned, so nothing can be written outside the destination folder.
    """
    parts = PurePosixPath(member.replace("\\", "/")).parts
    if not parts:
        return None
    name = parts[-1]
    lower = name.lower()
    if lower == "license.txt" and len(parts) <= 2:
        return name
    if len(parts) >= 2 and parts[-2] == "bin":
        if lower in ("ffmpeg", "ffprobe", "ffmpeg.exe", "ffprobe.exe") or lower.endswith(".dll"):
            return name
    return None


def _unpack_ffmpeg(archive: Path, asset: str, dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    if asset.endswith(".zip"):
        with zipfile.ZipFile(archive) as bundle:
            for info in bundle.infolist():
                name = None if info.is_dir() else _wanted_from_ffmpeg_archive(info.filename)
                if name:
                    with bundle.open(info) as source, open(dest / name, "wb") as out:
                        shutil.copyfileobj(source, out)
    else:
        with tarfile.open(archive, mode="r:*") as bundle:
            for member in bundle:
                name = _wanted_from_ffmpeg_archive(member.name) if member.isfile() else None
                source = bundle.extractfile(member) if name else None
                if name and source:
                    with source, open(dest / name, "wb") as out:
                        shutil.copyfileobj(source, out)
                    (dest / name).chmod(0o755)


def _mac_ffmpeg_folder(client: httpx.Client, asset: str) -> str:
    """The folder of the newest Mac ffmpeg release, which "latest" redirects into."""
    try:
        response = client.head(MAC_FFMPEG_LATEST.format(asset=asset) + MAC_FFMPEG_ZIPS[0])
        response.raise_for_status()
    except httpx.HTTPError as error:
        raise ToolError(
            "FrostByte could not download ffmpeg. Check that this computer is online, then try again.",
            f"{type(error).__name__}: {error}",
        ) from error
    return str(response.url).rsplit("/", 1)[0] + "/"


def _download_mac_ffmpeg(
    client: httpx.Client, asset: str, archive: Path, staging: Path, progress: Progress | None
) -> str:
    """Download and check ffmpeg.zip and ffprobe.zip, and unpack each one program into staging.

    Returns the SHA-256 of ffmpeg.zip, which tells one build from the next.
    """
    folder = _mac_ffmpeg_folder(client, asset)
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    first = ""
    for name in MAC_FFMPEG_ZIPS:
        sha = _download_checked(client, "ffmpeg", folder, name, name + ".sha256", archive, progress, single=True)
        first = first or sha
        program = name.removesuffix(".zip")
        with zipfile.ZipFile(archive) as bundle:
            # Each zip holds just its program. Only that name is taken, so nothing lands elsewhere.
            member = next((i for i in bundle.infolist() if PurePosixPath(i.filename).name == program and not i.is_dir()), None)
            if member is None:
                raise ToolError(
                    "The ffmpeg download did not contain what FrostByte expected. Try again later.",
                    f"{program} was not found inside {name}",
                )
            with bundle.open(member) as source, open(staging / program, "wb") as out:
                shutil.copyfileobj(source, out)
        (staging / program).chmod(0o755)
    return first


def install_ffmpeg(client: httpx.Client, progress: Progress | None = None) -> Path:
    """Download and unpack an ffmpeg build into the tools folder: the yt-dlp project's, or on a Mac, martin-riedl.de's."""
    asset = ffmpeg_asset()
    if not asset:
        raise ToolError(_manual_install_help(FFMPEG))
    dest = app_path(FFMPEG)
    folder = dest.parent
    archive = folder.with_name("ffmpeg-download.part")
    staging = folder.with_name("ffmpeg.new")
    mac = asset.startswith("macos/")
    if mac:
        try:
            sha = _download_mac_ffmpeg(client, asset, archive, staging, progress)
        except (OSError, zipfile.BadZipFile) as error:
            archive.unlink(missing_ok=True)
            shutil.rmtree(staging, ignore_errors=True)
            raise ToolError(
                "FrostByte could not unpack ffmpeg. Try again.", f"{type(error).__name__}: {error}"
            ) from error
        except ToolError:
            archive.unlink(missing_ok=True)
            shutil.rmtree(staging, ignore_errors=True)
            raise
    else:
        sha = _download_checked(client, "ffmpeg", FFMPEG_RELEASE, asset, FFMPEG_CHECKSUMS, archive, progress)
    try:
        if progress:
            progress("unpacking", 0, 0)
        if not mac:
            shutil.rmtree(staging, ignore_errors=True)
            _unpack_ffmpeg(archive, asset, staging)
        if not (staging / dest.name).is_file():
            raise ToolError(
                "The ffmpeg download did not contain what FrostByte expected. Try again later.",
                f"{dest.name} was not found inside {asset}",
            )
        if folder.exists():
            shutil.rmtree(folder)
        os.replace(staging, folder)
        record_install(FFMPEG, sha)
    except (OSError, zipfile.BadZipFile, tarfile.TarError) as error:
        raise ToolError(
            "FrostByte could not unpack ffmpeg. If a download is running, "
            "let it finish and try again.",
            f"{type(error).__name__}: {error}",
        ) from error
    finally:
        archive.unlink(missing_ok=True)
        shutil.rmtree(staging, ignore_errors=True)
    return dest


def install_deno(client: httpx.Client, progress: Progress | None = None) -> Path:
    """Download the official deno release and put its one program in the tools folder."""
    asset = deno_asset()
    if not asset:
        raise ToolError(_manual_install_help(DENO))
    dest = app_path(DENO)
    archive = dest.with_name("deno-download.part")
    part = dest.with_name(dest.name + ".part")
    sha = _download_checked(
        client, "deno", DENO_RELEASE, asset, asset + DENO_CHECKSUM_SUFFIX, archive, progress, single=True
    )
    try:
        if progress:
            progress("unpacking", 0, 0)
        with zipfile.ZipFile(archive) as bundle:
            # The archive holds just the program, at the top. Only that is taken,
            # under FrostByte's own name for it, so nothing lands anywhere else.
            member = next(
                (info for info in bundle.infolist() if not info.is_dir() and info.filename == dest.name),
                None,
            )
            if member is None:
                raise ToolError(
                    "The deno download did not contain what FrostByte expected. Try again later.",
                    f"{dest.name} was not found inside {asset}",
                )
            with bundle.open(member) as source, open(part, "wb") as out:
                shutil.copyfileobj(source, out)
        part.chmod(0o755)
        os.replace(part, dest)
        record_install(DENO, sha)
    except (OSError, zipfile.BadZipFile) as error:
        raise ToolError(
            "FrostByte could not unpack deno. If a download or a lookup is running, "
            "let it finish and try again.",
            f"{type(error).__name__}: {error}",
        ) from error
    finally:
        archive.unlink(missing_ok=True)
        part.unlink(missing_ok=True)
    return dest


_INSTALLERS: dict[str, Callable[[httpx.Client, Progress | None], Path]] = {
    YTDLP: install_ytdlp,
    FFMPEG: install_ffmpeg,
    DENO: install_deno,
}


# --------------------------------------------------------------------------
# Fetching in the background
# --------------------------------------------------------------------------


def version_key(version: str) -> tuple[int, ...]:
    """yt-dlp versions are dates, such as 2026.11.23, sometimes with a build number after."""
    return tuple(int(part) for part in re.findall(r"\d+", version))


def is_newer(candidate: str, current: str) -> bool:
    return version_key(candidate) > version_key(current)


def _latest_tag(client: httpx.Client, latest_page: str) -> str | None:
    """The tag GitHub's "latest release" page redirects to, without the API and its rate limit."""
    try:
        response = client.head(latest_page)
        response.raise_for_status()
    except httpx.HTTPError:
        return None
    return response.url.path.rstrip("/").rsplit("/", 1)[-1]


def latest_ytdlp(client: httpx.Client) -> str | None:
    """The newest yt-dlp version published, or None when it cannot be found out."""
    tag = _latest_tag(client, YTDLP_LATEST) or ""
    return tag if re.fullmatch(r"\d{4}\.\d{1,2}\.\d{1,2}(\.\d+)?", tag) else None


def latest_deno(client: httpx.Client) -> str | None:
    """The newest deno version published, such as 2.6.0, or None when it cannot be found out."""
    found = re.fullmatch(r"v?(\d+\.\d+\.\d+)", _latest_tag(client, DENO_LATEST) or "")
    return found.group(1) if found else None


def ffmpeg_published(client: httpx.Client) -> str | None:
    """The SHA-256 of the ffmpeg build published today for this computer, or None."""
    asset = ffmpeg_asset()
    if not asset:
        return None
    if asset.startswith("macos/"):
        try:
            folder = _mac_ffmpeg_folder(client, asset)
            response = client.get(folder + MAC_FFMPEG_ZIPS[0] + ".sha256")
            response.raise_for_status()
        except (ToolError, httpx.HTTPError):
            return None
        return parse_single_checksum(response.text)
    try:
        response = client.get(FFMPEG_RELEASE + FFMPEG_CHECKSUMS)
        response.raise_for_status()
    except httpx.HTTPError:
        return None
    return parse_checksums(response.text).get(asset)


def ffmpeg_due(published: str | None, now: float | None = None) -> bool:
    """True when FrostByte's own ffmpeg is FFMPEG_REFRESH_DAYS old and a different build is out."""
    if not published:
        return False
    found = find(FFMPEG)
    if found is None or found.source != "app":
        return False
    record = installed_record(FFMPEG)
    try:
        fetched = float(record["at"]) if record else found.path.stat().st_mtime
    except (OSError, KeyError, TypeError, ValueError):
        return False
    if (time.time() if now is None else now) - fetched < FFMPEG_REFRESH_DAYS * 24 * 60 * 60:
        return False
    return not record or record.get("sha256") != published


def _up_to_date(key: str, version: str | None) -> str:
    program = TOOLS[key].program
    if key == FFMPEG or not version:
        return f"{program} is up to date."
    return f"{program} is up to date ({version})."


def _idle() -> dict:
    return {"state": "idle", "received": 0, "total": 0, "error": None, "detail": None, "note": None}


class Fetcher:
    """Downloads whichever tools are missing or out of date, one after the other, off the main thread.

    ``snapshot()`` says how far each one has got, so the web screens can show it.
    Each tool is in one of these states: idle, waiting, downloading, unpacking,
    done or failed.
    """

    def __init__(self, client_factory: Callable[[], httpx.Client] = new_client) -> None:
        self._client_factory = client_factory
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._progress: dict[str, dict] = {key: _idle() for key in TOOLS}
        # The newest version published, once checked: yt-dlp's and deno's.
        self._latest: dict[str, str | None] = {YTDLP: None, DENO: None}
        # The SHA-256 of the ffmpeg build published now, once checked (ffmpeg has no version).
        self._ffmpeg_published: str | None = None
        self._wake = threading.Event()
        self._stopped = threading.Event()

    @property
    def latest(self) -> str | None:
        """The newest yt-dlp version published, once it has been checked."""
        return self._latest[YTDLP]

    def latest_version(self, key: str) -> str | None:
        """The newest version of a tool published, once checked. Always None for ffmpeg."""
        return self._latest.get(key)

    def _check(self, client: httpx.Client) -> None:
        """Ask what the newest of each tool is. Being offline keeps the last answers."""
        for key, latest in ((YTDLP, latest_ytdlp), (DENO, latest_deno)):
            found = latest(client)
            if found:
                self._latest[key] = found
        published = ffmpeg_published(client)
        if published:
            self._ffmpeg_published = published

    def _check_quietly(self) -> None:
        try:
            with self._client_factory() as client:
                self._check(client)
        except Exception:  # noqa: BLE001 - being offline must never stop FrostByte
            pass

    def check_latest(self) -> None:
        """Find out, in the background, whether newer tools are out."""
        threading.Thread(target=self._check_quietly, name="frostbyte-update-check", daemon=True).start()

    def ffmpeg_due(self) -> bool:
        """True when FrostByte's own ffmpeg is old enough, and a different build is out, to fetch again."""
        return ffmpeg_due(self._ffmpeg_published)

    def newer(self, key: str) -> bool:
        """True when a newer copy of FrostByte's own tool is out (never for a custom or system one)."""
        if key == FFMPEG:
            return self.ffmpeg_due()
        latest = self._latest.get(key)
        current = status(key)
        return bool(latest and current.source == "app" and current.version and is_newer(latest, current.version))

    def outdated(self) -> list[str]:
        """FrostByte's own tools that have a newer copy out, as last checked."""
        return [key for key in TOOLS if self.newer(key)]

    def update(self, keys: list[str] | None = None) -> bool:
        """Look again and fetch whichever tools are out of date. False if a fetch is already running.

        With no keys, every tool: yt-dlp is also fetched when FrostByte has no
        copy of its own yet (one on PATH, say), as "Update helper tools" always did.
        """
        wanted = list(keys) if keys is not None else list(TOOLS)
        with self._lock:
            if self.running:
                return False
            for key in TOOLS:
                self._progress[key] = _idle()
            for key in wanted:
                self._progress[key]["state"] = "waiting"
            self._thread = threading.Thread(target=self._update, args=(wanted,), name="frostbyte-update", daemon=True)
            self._thread.start()
            return True

    def _update(self, wanted: list[str]) -> None:
        before = {key: status(key) for key in wanted}
        self._check_quietly()
        fetch: list[str] = []
        for key in wanted:
            current = before[key]
            if current.source == "custom":
                self._set(key, state="idle")  # the person keeps that copy up to date themselves
            elif key == YTDLP and current.source != "app":
                fetch.append(key)  # FrostByte's own copy, in place of one on PATH (or none)
            elif current.state == "missing" and download_asset(key):
                fetch.append(key)
            elif current.source == "system":
                self._set(key, state="idle")
            elif self.newer(key):
                fetch.append(key)
            else:
                self._set(key, state="done", note=_up_to_date(key, current.version))
        if not fetch:
            return
        self._run(fetch)
        for key in fetch:
            if self.snapshot()[key]["state"] != "done":
                continue
            version = status(key).version
            if key in self._latest and version and (not self._latest[key] or is_newer(version, self._latest[key])):
                self._latest[key] = version
            program = TOOLS[key].program
            self._set(key, note=f"Updated {program} to {version}." if version and key != FFMPEG else f"Updated {program}.")

    def keep_up_to_date(
        self,
        automatic: Callable[[], bool],
        idle: Callable[[], bool],
        every: float = CHECK_EVERY,
        soon: float = RETRY_SOON,
    ) -> threading.Thread:
        """Look for newer tools now and then once a day, in the background.

        When `automatic()` (the "Keep helper tools up to date" setting) says so,
        the out-of-date ones are fetched, but only while `idle()`: a running
        download keeps using its yt-dlp, and Windows cannot replace a program
        that is in use. If it has to wait, it tries again `soon`.
        """

        def run() -> None:
            check = True
            while not self._stopped.is_set():
                if check:
                    self._check_quietly()
                pending = automatic() and bool(self.outdated())
                if pending and idle() and not self.running:
                    self.update(self.outdated())
                    pending = False
                check = not pending
                self._wake.wait(soon if pending else every)
                self._wake.clear()

        thread = threading.Thread(target=run, name="frostbyte-keep-tools", daemon=True)
        thread.start()
        return thread

    def check_soon(self) -> None:
        """Look again without waiting for the day to pass, for when keeping up to date is turned on."""
        self._wake.set()

    def stop(self) -> None:
        """End keep_up_to_date's checks."""
        self._stopped.set()
        self._wake.set()

    def snapshot(self) -> dict[str, dict]:
        with self._lock:
            return {key: dict(value) for key, value in self._progress.items()}

    @property
    def running(self) -> bool:
        thread = self._thread
        return thread is not None and thread.is_alive()

    def start(self) -> list[str]:
        """Begin fetching every tool that is not ready. Returns the ones being fetched."""
        # Checking a tool can mean running it, so do that before taking the lock.
        wanted = [
            key
            for key in TOOLS
            if download_asset(key) is not None and status(key).state != "ready"
        ]
        with self._lock:
            if self.running:
                return [k for k, v in self._progress.items() if v["state"] not in ("idle", "done")]
            for key in TOOLS:
                self._progress[key] = _idle()
            for key in wanted:
                self._progress[key]["state"] = "waiting"
            if wanted:
                self._thread = threading.Thread(
                    target=self._run, args=(wanted,), name="frostbyte-tools", daemon=True
                )
                self._thread.start()
            return wanted

    def wait(self, timeout: float | None = None) -> None:
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _set(self, key: str, **changes) -> None:
        with self._lock:
            self._progress[key].update(changes)

    def _run(self, keys: list[str]) -> None:
        for key in keys:
            self._set(key, state="downloading")

            def progress(phase: str, received: int, total: int, key: str = key) -> None:
                self._set(key, state=phase, received=received, total=total)

            try:
                with self._client_factory() as client:
                    _INSTALLERS[key](client, progress)
            except ToolError as error:
                self._set(key, state="failed", error=error.message, detail=error.detail)
            except Exception as error:  # noqa: BLE001 - never leave a tool stuck on "downloading"
                self._set(
                    key,
                    state="failed",
                    error=f"Something unexpected went wrong fetching {TOOLS[key].program}. Try again.",
                    detail=f"{type(error).__name__}: {error}",
                )
            else:
                self._set(key, state="done")

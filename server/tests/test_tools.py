"""Tests for the tools manager: where tools are looked for, how versions are
read, what a missing tool looks like, and downloading (with the network faked)."""

from __future__ import annotations

import hashlib
import io
import tarfile
import os
import threading
import time
import zipfile
from pathlib import Path

import httpx
import pytest

from conftest import DENO_OUTPUT, FFMPEG_OUTPUT, YTDLP_OUTPUT, FakeRun, make_program
from frostbyte import paths, tools

# --------------------------------------------------------------------------
# The data folder
# --------------------------------------------------------------------------


def test_data_folder_can_be_moved_with_an_environment_variable(isolated: Path):
    assert paths.data_dir() == isolated
    assert paths.tools_dir() == isolated / "tools"


def test_data_folder_on_windows_is_in_appdata(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.delenv(paths.DATA_DIR_ENV)
    monkeypatch.setattr(paths.sys, "platform", "win32")
    monkeypatch.setenv("APPDATA", str(tmp_path / "Roaming"))
    assert paths.data_dir() == tmp_path / "Roaming" / "FrostByte"


def test_data_folder_on_linux_follows_xdg(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    monkeypatch.delenv(paths.DATA_DIR_ENV)
    monkeypatch.setattr(paths.sys, "platform", "linux")
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "share"))
    assert paths.data_dir() == tmp_path / "share" / "frostbyte"


# --------------------------------------------------------------------------
# Lookup order: explicit path, then FrostByte's tools folder, then PATH
# --------------------------------------------------------------------------


def test_nothing_installed_finds_nothing():
    assert tools.find(tools.YTDLP) is None
    assert tools.find(tools.FFMPEG) is None


def test_found_on_path_when_it_is_nowhere_else(path_dir: Path):
    program = make_program(path_dir / tools.exe_name("yt-dlp"))
    found = tools.find(tools.YTDLP)
    assert found is not None
    assert found.source == "system"
    assert found.path.resolve() == program.resolve()


def test_frostbytes_own_copy_wins_over_path(path_dir: Path):
    make_program(path_dir / tools.exe_name("yt-dlp"))
    own = make_program(tools.app_path(tools.YTDLP))
    found = tools.find(tools.YTDLP)
    assert found == tools.Found(own, "app")


def test_explicit_path_wins_over_everything(path_dir: Path, tmp_path: Path):
    make_program(path_dir / tools.exe_name("yt-dlp"))
    make_program(tools.app_path(tools.YTDLP))
    mine = make_program(tmp_path / "mine" / "my-yt-dlp")
    assert tools.find(tools.YTDLP, override=str(mine)) == tools.Found(mine, "custom")


def test_explicit_path_can_come_from_the_environment(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    make_program(tools.app_path(tools.FFMPEG))
    mine = make_program(tmp_path / "mine" / tools.exe_name("ffmpeg"))
    monkeypatch.setenv("FROSTBYTE_FFMPEG", str(mine))
    assert tools.find(tools.FFMPEG) == tools.Found(mine, "custom")


def test_explicit_path_can_be_the_folder_the_tool_is_in(tmp_path: Path):
    mine = make_program(tmp_path / "mine" / tools.exe_name("ffmpeg"))
    assert tools.find(tools.FFMPEG, override=str(mine.parent)) == tools.Found(mine, "custom")


def test_explicit_path_that_does_not_exist_falls_back_and_says_so(fake_run: FakeRun, tmp_path: Path):
    own = make_program(tools.app_path(tools.YTDLP))
    fake_run.set(own, YTDLP_OUTPUT)
    status = tools.status(tools.YTDLP, override=str(tmp_path / "nope" / "yt-dlp"))
    assert status.state == "ready"
    assert status.source == "app"
    assert "being ignored" in status.help


def test_ffmpeg_lives_in_its_own_folder_inside_tools(isolated: Path):
    assert tools.app_path(tools.FFMPEG) == isolated / "tools" / "ffmpeg" / tools.exe_name("ffmpeg")
    assert tools.app_path(tools.YTDLP) == isolated / "tools" / tools.exe_name("yt-dlp")


# --------------------------------------------------------------------------
# Version parsing
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("output", "version"),
    [
        ("2026.11.23\n", "2026.11.23"),
        ("2026.11.23.232545\n", "2026.11.23.232545"),  # nightly builds add a time
        ("  2025.01.15  \r\n", "2025.01.15"),
        ("WARNING: something unrelated\n2026.11.23\n", "2026.11.23"),
        ("", None),
        ("yt-dlp: error: no such option\n", None),
    ],
)
def test_parse_ytdlp_version(output: str, version: str | None):
    assert tools.parse_ytdlp_version(output) == version


@pytest.mark.parametrize(
    ("output", "version"),
    [
        (FFMPEG_OUTPUT, "N-122041-g5a1e6afeb0-20261204"),
        ("ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers\n", "7.1.1"),
        ("ffmpeg version n8.0-12-gabcdef Copyright (c) 2000-2026\n", "n8.0-12-gabcdef"),
        ("ffmpeg version 7.1-full_build-www.gyan.dev Copyright (c)\r\nbuilt with gcc\r\n", "7.1-full_build-www.gyan.dev"),
        ("", None),
        ("'ffmpeg' is not recognized as an internal or external command\n", None),
    ],
)
def test_parse_ffmpeg_version(output: str, version: str | None):
    assert tools.parse_ffmpeg_version(output) == version


@pytest.mark.parametrize(
    ("output", "version"),
    [
        (DENO_OUTPUT, "2.5.6"),
        ("deno 2.6.0-rc.1 (release candidate, release, aarch64-apple-darwin)\r\nv8 14.1\r\n", "2.6.0-rc.1"),
        ("", None),
        ("error: unrecognized subcommand\n", None),
    ],
)
def test_parse_deno_version(output: str, version: str | None):
    assert tools.parse_deno_version(output) == version


def test_read_version_runs_the_tool_once_and_remembers(fake_run: FakeRun):
    program = make_program(tools.app_path(tools.YTDLP))
    fake_run.set(program, YTDLP_OUTPUT)
    assert tools.read_version(tools.YTDLP, program) == "2026.11.23"
    assert tools.read_version(tools.YTDLP, program) == "2026.11.23"
    assert fake_run.calls == [[str(program), "--version"]]


def test_read_version_asks_again_when_the_file_changes(fake_run: FakeRun):
    program = make_program(tools.app_path(tools.YTDLP))
    fake_run.set(program, YTDLP_OUTPUT)
    assert tools.read_version(tools.YTDLP, program) == "2026.11.23"
    program.write_bytes(b"a newer program, different size")
    fake_run.set(program, "2026.12.01\n")
    assert tools.read_version(tools.YTDLP, program) == "2026.12.01"


def test_read_version_is_none_when_the_tool_will_not_run(fake_run: FakeRun):
    program = make_program(tools.app_path(tools.FFMPEG))  # fake_run knows nothing about it
    assert tools.read_version(tools.FFMPEG, program) is None


# --------------------------------------------------------------------------
# Status
# --------------------------------------------------------------------------


def test_missing_tool_status(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp.exe")
    status = tools.status(tools.YTDLP)
    assert status.as_dict() == {
        "key": "ytdlp",
        "name": "yt-dlp",
        "state": "missing",
        "version": None,
        "path": None,
        "source": None,
        "can_download": True,
        "help": None,
    }


def test_missing_tool_with_no_download_explains_what_to_do(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: None)
    status = tools.status(tools.FFMPEG)
    assert status.state == "missing"
    assert status.can_download is False
    assert "Check again" in status.help


def test_ready_tool_status(installed: dict[str, Path]):
    status = tools.status(tools.FFMPEG)
    assert status.state == "ready"
    assert status.version == "N-122041-g5a1e6afeb0-20261204"
    assert status.path == str(installed[tools.FFMPEG])
    assert status.source == "app"


def test_tool_that_will_not_run_is_broken_not_ready(fake_run: FakeRun):
    make_program(tools.app_path(tools.YTDLP))
    status = tools.status(tools.YTDLP)
    assert status.state == "broken"
    assert status.version is None
    assert "would not run" in status.help


# --------------------------------------------------------------------------
# Which file to download
# --------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("system", "machine", "ytdlp", "ffmpeg"),
    [
        ("Windows", "AMD64", "yt-dlp.exe", "ffmpeg-master-latest-win64-gpl-shared.zip"),
        ("Windows", "ARM64", "yt-dlp_arm64.exe", "ffmpeg-master-latest-winarm64-gpl-shared.zip"),
        ("Windows", "x86", "yt-dlp_x86.exe", "ffmpeg-master-latest-win32-gpl-shared.zip"),
        ("Linux", "x86_64", "yt-dlp_linux", "ffmpeg-master-latest-linux64-gpl.tar.xz"),
        ("Linux", "aarch64", "yt-dlp_linux_aarch64", "ffmpeg-master-latest-linuxarm64-gpl.tar.xz"),
        ("Linux", "riscv64", None, None),
        ("Darwin", "arm64", "yt-dlp_macos", "macos/arm64"),
        ("Darwin", "x86_64", "yt-dlp_macos", "macos/amd64"),
        ("FreeBSD", "amd64", None, None),
    ],
)
def test_download_file_for_each_kind_of_computer(system, machine, ytdlp, ffmpeg):
    assert tools.ytdlp_asset(system, machine) == ytdlp
    assert tools.ffmpeg_asset(system, machine) == ffmpeg


@pytest.mark.parametrize(
    ("system", "machine", "deno"),
    [
        ("Windows", "AMD64", "deno-x86_64-pc-windows-msvc.zip"),
        ("Windows", "ARM64", "deno-aarch64-pc-windows-msvc.zip"),
        ("Windows", "x86", None),
        ("Linux", "x86_64", "deno-x86_64-unknown-linux-gnu.zip"),
        ("Linux", "aarch64", "deno-aarch64-unknown-linux-gnu.zip"),
        ("Linux", "riscv64", None),
        ("Darwin", "arm64", "deno-aarch64-apple-darwin.zip"),
        ("Darwin", "x86_64", "deno-x86_64-apple-darwin.zip"),
        ("FreeBSD", "amd64", None),
    ],
)
def test_deno_download_for_each_kind_of_computer(system, machine, deno):
    assert tools.deno_asset(system, machine) == deno


def test_deno_sits_beside_yt_dlp_in_the_tools_folder(isolated: Path):
    assert tools.app_path(tools.DENO) == isolated / "tools" / tools.exe_name("deno")


def test_deno_can_be_set_with_an_environment_variable(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    mine = make_program(tmp_path / "mine" / tools.exe_name("deno"))
    monkeypatch.setenv("FROSTBYTE_DENO", str(mine.parent))
    assert tools.find(tools.DENO) == tools.Found(mine, "custom")


@pytest.mark.parametrize(
    "text",
    [
        # macOS and Linux
        f"{'a' * 64}  deno-x86_64-unknown-linux-gnu.zip\n",
        # Windows: PowerShell's Get-FileHash list
        f"\r\nAlgorithm : SHA256\r\nHash      : {'A' * 64}\r\nPath      : C:\\a\\deno\\deno.zip\r\n\r\n",
    ],
)
def test_parse_single_checksum(text: str):
    assert tools.parse_single_checksum(text) == "a" * 64


def test_parse_single_checksum_without_one():
    assert tools.parse_single_checksum("Not Found") is None
    assert tools.parse_single_checksum("a" * 63) is None


def test_parse_checksums():
    text = f"{'a' * 64}  yt-dlp.exe\n{'B' * 64} *yt-dlp_linux\nnot a checksum line\n\n"
    assert tools.parse_checksums(text) == {"yt-dlp.exe": "a" * 64, "yt-dlp_linux": "b" * 64}


# --------------------------------------------------------------------------
# Downloading (no real network: httpx is given a fake transport)
# --------------------------------------------------------------------------


def fake_release(files: dict[str, bytes], checksums: dict[str, str] | None = None) -> httpx.Client:
    """A client that serves the given URLs and nothing else."""
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        requested.append(url)
        if url in files:
            return httpx.Response(200, content=files[url])
        return httpx.Response(404)

    client = httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)
    client.requested = requested  # type: ignore[attr-defined]
    return client


def sha256_line(name: str, content: bytes) -> bytes:
    return f"{hashlib.sha256(content).hexdigest()}  {name}\n".encode()


@pytest.fixture
def ytdlp_release(monkeypatch: pytest.MonkeyPatch) -> dict[str, bytes]:
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp-test")
    program = b"pretend this is yt-dlp" * 1000
    return {
        tools.YTDLP_RELEASE + "yt-dlp-test": program,
        tools.YTDLP_RELEASE + tools.YTDLP_CHECKSUMS: sha256_line("yt-dlp-test", program),
    }


def test_install_ytdlp_puts_the_checked_download_in_the_tools_folder(ytdlp_release):
    seen: list[tuple[str, int, int]] = []
    with fake_release(ytdlp_release) as client:
        dest = tools.install_ytdlp(client, lambda *step: seen.append(step))
    program = ytdlp_release[tools.YTDLP_RELEASE + "yt-dlp-test"]
    assert dest == tools.app_path(tools.YTDLP)
    assert dest.read_bytes() == program
    assert seen[-1] == ("downloading", len(program), len(program))
    assert tools.find(tools.YTDLP) == tools.Found(dest, "app")
    assert not list(dest.parent.glob("*.part"))


def test_install_ytdlp_refuses_a_download_that_does_not_match_its_checksum(ytdlp_release):
    ytdlp_release[tools.YTDLP_RELEASE + tools.YTDLP_CHECKSUMS] = sha256_line("yt-dlp-test", b"other")
    with fake_release(ytdlp_release) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_ytdlp(client)
    assert "did not arrive intact" in failure.value.message
    assert tools.find(tools.YTDLP) is None
    assert not list(paths.tools_dir().glob("*"))


def test_install_ytdlp_refuses_a_download_with_no_published_checksum(ytdlp_release):
    ytdlp_release[tools.YTDLP_RELEASE + tools.YTDLP_CHECKSUMS] = sha256_line("something-else", b"x")
    with fake_release(ytdlp_release) as client, pytest.raises(tools.ToolError):
        tools.install_ytdlp(client)
    assert tools.find(tools.YTDLP) is None


def test_install_ytdlp_when_offline_gives_a_plain_message(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp-test")

    def offline(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route to host", request=request)

    with httpx.Client(transport=httpx.MockTransport(offline)) as client:
        with pytest.raises(tools.ToolError) as failure:
            tools.install_ytdlp(client)
    assert "online" in failure.value.message
    assert "ConnectError" in failure.value.detail


def test_install_ytdlp_keeps_the_old_copy_when_the_download_fails(ytdlp_release):
    old = make_program(tools.app_path(tools.YTDLP))
    ytdlp_release[tools.YTDLP_RELEASE + tools.YTDLP_CHECKSUMS] = sha256_line("yt-dlp-test", b"other")
    with fake_release(ytdlp_release) as client, pytest.raises(tools.ToolError):
        tools.install_ytdlp(client)
    assert old.read_bytes() == b"not a real program"


def ffmpeg_zip() -> bytes:
    exe = tools.exe_name
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr("ffmpeg-build/LICENSE.txt", "license")
        bundle.writestr(f"ffmpeg-build/bin/{exe('ffmpeg')}", "ffmpeg program")
        bundle.writestr(f"ffmpeg-build/bin/{exe('ffprobe')}", "ffprobe program")
        bundle.writestr(f"ffmpeg-build/bin/{exe('ffplay')}", "not needed")
        bundle.writestr("ffmpeg-build/bin/avcodec-63.dll", "a library")
        bundle.writestr("ffmpeg-build/doc/ffmpeg.html", "not needed")
        bundle.writestr("../bin/sneaky.dll", "tries to land outside the folder")
    return buffer.getvalue()


def ffmpeg_tar_xz() -> bytes:
    exe = tools.exe_name
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:xz") as bundle:
        for name, content in [
            (f"ffmpeg-build/bin/{exe('ffmpeg')}", b"ffmpeg program"),
            (f"ffmpeg-build/bin/{exe('ffprobe')}", b"ffprobe program"),
            ("ffmpeg-build/doc/ffmpeg.html", b"not needed"),
        ]:
            info = tarfile.TarInfo(name)
            info.size = len(content)
            bundle.addfile(info, io.BytesIO(content))
    return buffer.getvalue()


@pytest.mark.parametrize(
    ("asset", "build"), [("ffmpeg-test.zip", ffmpeg_zip), ("ffmpeg-test.tar.xz", ffmpeg_tar_xz)]
)
def test_install_ffmpeg_unpacks_only_what_is_needed(monkeypatch, isolated: Path, asset, build):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: asset)
    archive = build()
    files = {
        tools.FFMPEG_RELEASE + asset: archive,
        tools.FFMPEG_RELEASE + tools.FFMPEG_CHECKSUMS: sha256_line(asset, archive),
    }
    phases: list[str] = []
    with fake_release(files) as client:
        dest = tools.install_ffmpeg(client, lambda phase, *_: phases.append(phase))

    folder = isolated / "tools" / "ffmpeg"
    assert dest == folder / tools.exe_name("ffmpeg")
    assert dest.read_bytes() == b"ffmpeg program"
    assert (folder / tools.exe_name("ffprobe")).read_bytes() == b"ffprobe program"
    kept = {path.name for path in folder.iterdir()}
    assert tools.exe_name("ffplay") not in kept
    assert "ffmpeg.html" not in kept
    assert phases[0] == "downloading" and phases[-1] == "unpacking"
    # Nothing is left lying around, and nothing landed outside the ffmpeg folder
    # except the note of what was fetched and when.
    assert {path.name for path in (isolated / "tools").iterdir()} == {"ffmpeg", "installed.json"}
    assert tools.installed_record(tools.FFMPEG)["sha256"] == hashlib.sha256(files[tools.FFMPEG_RELEASE + asset]).hexdigest()
    if asset.endswith(".zip"):
        assert kept == {
            tools.exe_name("ffmpeg"), tools.exe_name("ffprobe"),
            "avcodec-63.dll", "sneaky.dll", "LICENSE.txt",
        }


def test_install_ffmpeg_replaces_an_older_copy(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "ffmpeg-test.zip")
    make_program(tools.app_path(tools.FFMPEG))
    make_program(isolated / "tools" / "ffmpeg" / "left-over-from-before.dll")
    archive = ffmpeg_zip()
    files = {
        tools.FFMPEG_RELEASE + "ffmpeg-test.zip": archive,
        tools.FFMPEG_RELEASE + tools.FFMPEG_CHECKSUMS: sha256_line("ffmpeg-test.zip", archive),
    }
    with fake_release(files) as client:
        dest = tools.install_ffmpeg(client)
    assert dest.read_bytes() == b"ffmpeg program"
    assert not (dest.parent / "left-over-from-before.dll").exists()


def test_install_ffmpeg_with_a_damaged_archive_keeps_the_old_copy(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "ffmpeg-test.zip")
    old = make_program(tools.app_path(tools.FFMPEG))
    archive = b"this is not a zip file"
    files = {
        tools.FFMPEG_RELEASE + "ffmpeg-test.zip": archive,
        tools.FFMPEG_RELEASE + tools.FFMPEG_CHECKSUMS: sha256_line("ffmpeg-test.zip", archive),
    }
    with fake_release(files) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_ffmpeg(client)
    assert "unpack" in failure.value.message
    assert old.read_bytes() == b"not a real program"
    assert {path.name for path in (isolated / "tools").iterdir()} == {"ffmpeg"}


def test_install_ffmpeg_where_there_is_no_download_says_what_to_do(monkeypatch):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: None)
    with fake_release({}) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_ffmpeg(client)
    assert "Check again" in failure.value.message
    assert client.requested == []


MAC_FOLDER = "https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/"


def mac_ffmpeg_site(zips: dict[str, bytes], sums: dict[str, bytes] | None = None) -> httpx.Client:
    """ffmpeg.martin-riedl.de: "latest" redirects into the newest release's folder."""
    latest = tools.MAC_FFMPEG_LATEST.format(asset="macos/arm64")
    files = {MAC_FOLDER + name: content for name, content in zips.items()}
    files.update({MAC_FOLDER + name + ".sha256": sha256_line(name, content) for name, content in zips.items()})
    files.update({MAC_FOLDER + name: content for name, content in (sums or {}).items()})

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.startswith(latest):
            return httpx.Response(302, headers={"Location": MAC_FOLDER + url[len(latest):]})
        if url in files:
            return httpx.Response(200, content=files[url])
        return httpx.Response(404)

    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)


def one_program_zip(name: str, content: bytes) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr(name, content)
    return buffer.getvalue()


def test_on_a_mac_ffmpeg_and_ffprobe_come_from_their_own_checked_zips(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "macos/arm64")
    monkeypatch.setattr(tools, "exe_name", lambda program: program)  # a Mac's programs have no .exe
    zips = {"ffmpeg.zip": one_program_zip("ffmpeg", b"mac ffmpeg"), "ffprobe.zip": one_program_zip("ffprobe", b"mac ffprobe")}
    with mac_ffmpeg_site(zips) as client:
        dest = tools.install_ffmpeg(client)
        assert tools.ffmpeg_published(client) == hashlib.sha256(zips["ffmpeg.zip"]).hexdigest()
    folder = isolated / "tools" / "ffmpeg"
    assert dest == folder / tools.exe_name("ffmpeg")
    assert (folder / "ffmpeg").read_bytes() == b"mac ffmpeg"
    assert (folder / "ffprobe").read_bytes() == b"mac ffprobe"
    assert {path.name for path in folder.iterdir()} == {"ffmpeg", "ffprobe"}
    assert {path.name for path in (isolated / "tools").iterdir()} == {"ffmpeg", "installed.json"}
    assert tools.installed_record(tools.FFMPEG)["sha256"] == hashlib.sha256(zips["ffmpeg.zip"]).hexdigest()


def test_a_mac_ffmpeg_that_does_not_match_its_checksum_is_not_installed(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "macos/arm64")
    old = make_program(tools.app_path(tools.FFMPEG))
    zips = {"ffmpeg.zip": one_program_zip("ffmpeg", b"mac ffmpeg"), "ffprobe.zip": one_program_zip("ffprobe", b"x")}
    wrong = {"ffprobe.zip.sha256": sha256_line("ffprobe.zip", b"something else")}
    with mac_ffmpeg_site(zips, wrong) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_ffmpeg(client)
    assert "did not arrive intact" in failure.value.message
    assert old.read_bytes() == b"not a real program"
    assert {path.name for path in (isolated / "tools").iterdir()} == {"ffmpeg"}


def test_a_mac_ffmpeg_zip_without_its_program_is_not_installed(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "macos/arm64")
    zips = {"ffmpeg.zip": one_program_zip("../ffmpeg-elsewhere", b"x"), "ffprobe.zip": one_program_zip("ffprobe", b"x")}
    with mac_ffmpeg_site(zips) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_ffmpeg(client)
    assert "did not contain" in failure.value.message
    assert not (isolated / "tools" / "ffmpeg.new").exists()
    assert not (isolated / "ffmpeg-elsewhere").exists()


def test_the_mac_ffmpeg_site_being_down_says_to_try_again(monkeypatch):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "macos/arm64")
    with fake_release({}) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_ffmpeg(client)
    assert "online" in failure.value.message
    with fake_release({}) as client:
        assert tools.ffmpeg_published(client) is None


def deno_zip(name: str | None = None) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as bundle:
        bundle.writestr(name or tools.exe_name("deno"), "deno program")
    return buffer.getvalue()


def deno_files(archive: bytes, checksum: str | None = None) -> dict[str, bytes]:
    checksum = checksum or hashlib.sha256(archive).hexdigest()
    return {
        tools.DENO_RELEASE + "deno-test.zip": archive,
        # The Windows layout, the odd one out.
        tools.DENO_RELEASE + "deno-test.zip.sha256sum": (
            f"\r\nAlgorithm : SHA256\r\nHash      : {checksum.upper()}\r\nPath      : deno-test.zip\r\n"
        ).encode(),
    }


def test_install_deno_puts_the_checked_program_in_the_tools_folder(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "deno_asset", lambda *a: "deno-test.zip")
    old = make_program(tools.app_path(tools.DENO))
    phases: list[str] = []
    with fake_release(deno_files(deno_zip())) as client:
        dest = tools.install_deno(client, lambda phase, *_: phases.append(phase))
    assert dest == old == tools.app_path(tools.DENO)
    assert dest.read_bytes() == b"deno program"
    assert phases[0] == "downloading" and phases[-1] == "unpacking"
    assert tools.find(tools.DENO) == tools.Found(dest, "app")
    assert {path.name for path in (isolated / "tools").iterdir()} == {dest.name, "installed.json"}


def test_install_deno_refuses_a_download_that_does_not_match_its_checksum(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "deno_asset", lambda *a: "deno-test.zip")
    with fake_release(deno_files(deno_zip(), checksum="0" * 64)) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_deno(client)
    assert "did not arrive intact" in failure.value.message
    assert tools.find(tools.DENO) is None
    assert not list((isolated / "tools").iterdir())


def test_install_deno_takes_nothing_but_the_program(monkeypatch, isolated: Path):
    monkeypatch.setattr(tools, "deno_asset", lambda *a: "deno-test.zip")
    old = make_program(tools.app_path(tools.DENO))
    with fake_release(deno_files(deno_zip("../somewhere-else"))) as client, pytest.raises(tools.ToolError) as failure:
        tools.install_deno(client)
    assert "did not contain" in failure.value.message
    assert old.read_bytes() == b"not a real program"
    assert {path.name for path in (isolated / "tools").iterdir()} == {old.name}
    assert not (isolated / "somewhere-else").exists()


# --------------------------------------------------------------------------
# Fetching in the background
# --------------------------------------------------------------------------


def test_fetcher_downloads_only_what_is_missing(monkeypatch, fake_run: FakeRun, ytdlp_release):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "ffmpeg-test.zip")
    monkeypatch.setattr(tools, "deno_asset", lambda *a: "deno-test.zip")
    ffmpeg = make_program(tools.app_path(tools.FFMPEG))  # ffmpeg and deno are already there and working
    deno = make_program(tools.app_path(tools.DENO))
    fake_run.set(ffmpeg, FFMPEG_OUTPUT)
    fake_run.set(deno, DENO_OUTPUT)
    clients: list[httpx.Client] = []

    def factory() -> httpx.Client:
        clients.append(fake_release(ytdlp_release))
        return clients[-1]

    fetcher = tools.Fetcher(client_factory=factory)
    assert fetcher.snapshot()[tools.YTDLP]["state"] == "idle"
    assert fetcher.start() == [tools.YTDLP]
    fetcher.wait(10)

    progress = fetcher.snapshot()
    assert progress[tools.YTDLP]["state"] == "done"
    assert progress[tools.YTDLP]["received"] == progress[tools.YTDLP]["total"] > 0
    assert progress[tools.FFMPEG]["state"] == "idle"
    assert progress[tools.DENO]["state"] == "idle"
    assert tools.app_path(tools.YTDLP).is_file()
    assert not fetcher.running
    assert all("FFmpeg" not in url and "deno" not in url for client in clients for url in client.requested)


def test_fetcher_gets_deno_when_it_is_missing(monkeypatch, installed, isolated: Path):
    installed[tools.DENO].unlink()
    monkeypatch.setattr(tools, "deno_asset", lambda *a: "deno-test.zip")
    fetcher = tools.Fetcher(client_factory=lambda: fake_release(deno_files(deno_zip())))
    assert fetcher.start() == [tools.DENO]
    fetcher.wait(10)
    assert fetcher.snapshot()[tools.DENO]["state"] == "done"
    assert tools.app_path(tools.DENO).read_bytes() == b"deno program"


def test_fetcher_reports_a_failure_in_plain_words(monkeypatch, fake_run: FakeRun):
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp-test")
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: None)
    monkeypatch.setattr(tools, "deno_asset", lambda *a: None)
    fetcher = tools.Fetcher(client_factory=lambda: fake_release({}))  # every URL is a 404
    assert fetcher.start() == [tools.YTDLP]
    fetcher.wait(10)
    progress = fetcher.snapshot()[tools.YTDLP]
    assert progress["state"] == "failed"
    assert "could not download yt-dlp" in progress["error"]
    assert "404" in progress["detail"]


def test_fetcher_does_nothing_when_everything_is_ready(installed, monkeypatch):
    monkeypatch.setattr(tools, "ytdlp_asset", lambda *a: "yt-dlp-test")
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "ffmpeg-test.zip")
    fetcher = tools.Fetcher(client_factory=lambda: fake_release({}))
    assert fetcher.start() == []
    assert not fetcher.running


# --------------------------------------------------------------------------
# Updating yt-dlp
# --------------------------------------------------------------------------


def latest_release(version: str, files: dict[str, bytes] | None = None) -> httpx.Client:
    """A release site whose "latest" page redirects to the given version."""
    files = dict(files or {})
    requested: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        requested.append(url)
        if url == tools.YTDLP_LATEST:
            return httpx.Response(302, headers={"Location": f"https://github.com/yt-dlp/yt-dlp/releases/tag/{version}"})
        if url.endswith(f"/releases/tag/{version}"):
            return httpx.Response(200)
        if url in files:
            return httpx.Response(200, content=files[url])
        return httpx.Response(404)

    client = httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)
    client.requested = requested  # type: ignore[attr-defined]
    return client


@pytest.mark.parametrize(
    ("candidate", "current", "newer"),
    [("2026.12.01", "2026.11.23", True), ("2026.11.23", "2026.11.23", False), ("2026.11.23.12", "2026.11.23", True),
     ("2026.2.1", "2026.11.23", False), ("2027.01.02", "2026.12.31", True)],
)
def test_versions_compare_as_dates(candidate: str, current: str, newer: bool):
    assert tools.is_newer(candidate, current) is newer


def test_the_latest_version_is_read_from_the_release_address():
    with latest_release("2026.12.01") as client:
        assert tools.latest_ytdlp(client) == "2026.12.01"
    with fake_release({}) as client:  # offline, or the page has gone
        assert tools.latest_ytdlp(client) is None


def test_checking_on_start_remembers_the_newest_version():
    fetcher = tools.Fetcher(client_factory=lambda: latest_release("2026.12.01"))
    assert fetcher.latest is None
    fetcher.check_latest()
    for _ in range(100):
        if fetcher.latest:
            break
        threading.Event().wait(0.02)
    assert fetcher.latest == "2026.12.01"


def test_updating_fetches_the_newest_yt_dlp(installed, fake_run: FakeRun, ytdlp_release, monkeypatch):
    def factory() -> httpx.Client:
        return latest_release("2026.12.01", ytdlp_release)

    # The new download reports the new version.
    fake_run.set(tools.app_path(tools.YTDLP), "2026.11.23\n")
    fetcher = tools.Fetcher(client_factory=factory)
    real_install = tools._INSTALLERS[tools.YTDLP]

    def install(client, progress=None):
        dest = real_install(client, progress)
        fake_run.set(dest, "2026.12.01\n")
        return dest

    monkeypatch.setitem(tools._INSTALLERS, tools.YTDLP, install)
    assert fetcher.update()
    fetcher.wait(10)
    progress = fetcher.snapshot()[tools.YTDLP]
    assert progress["state"] == "done"
    assert progress["note"] == "Updated yt-dlp to 2026.12.01."
    assert tools.app_path(tools.YTDLP).read_bytes() == ytdlp_release[tools.YTDLP_RELEASE + "yt-dlp-test"]


def test_updating_when_already_up_to_date_downloads_nothing(installed, ytdlp_release):
    clients: list[httpx.Client] = []

    def factory() -> httpx.Client:
        clients.append(latest_release("2026.11.23", ytdlp_release))
        return clients[-1]

    fetcher = tools.Fetcher(client_factory=factory)
    assert fetcher.update()
    fetcher.wait(10)
    progress = fetcher.snapshot()[tools.YTDLP]
    assert progress["state"] == "done"
    assert progress["note"] == "yt-dlp is up to date (2026.11.23)."
    assert all("SHA2-256SUMS" not in url for client in clients for url in client.requested)


# --------------------------------------------------------------------------
# Keeping all three up to date
# --------------------------------------------------------------------------

DAY = 24 * 60 * 60


def redirects(pages: dict[str, str], files: dict[str, bytes] | None = None) -> httpx.Client:
    """A release site where each "latest" page redirects to a tag, and files can be downloaded."""
    files = dict(files or {})

    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url in pages:
            return httpx.Response(302, headers={"Location": f"{url.rsplit('/latest', 1)[0]}/tag/{pages[url]}"})
        if "/releases/tag/" in url:
            return httpx.Response(200)
        if url in files:
            return httpx.Response(200, content=files[url])
        return httpx.Response(404)

    return httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=True)


def test_the_latest_deno_is_read_from_the_release_address():
    with redirects({tools.DENO_LATEST: "v2.6.1"}) as client:
        assert tools.latest_deno(client) == "2.6.1"
    with redirects({tools.DENO_LATEST: "nightly"}) as client:
        assert tools.latest_deno(client) is None


def test_the_published_ffmpeg_build_is_read_from_its_checksums(monkeypatch):
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "ffmpeg-test.zip")
    with redirects({}, {tools.FFMPEG_RELEASE + tools.FFMPEG_CHECKSUMS: sha256_line("ffmpeg-test.zip", b"build")}) as client:
        assert tools.ffmpeg_published(client) == hashlib.sha256(b"build").hexdigest()
    with redirects({}) as client:
        assert tools.ffmpeg_published(client) is None


def test_ffmpeg_is_fetched_again_only_when_old_and_changed(installed):
    now = 1_000 * DAY
    tools.record_install(tools.FFMPEG, "a" * 64, when=now - 10 * DAY)
    assert not tools.ffmpeg_due("b" * 64, now)  # only ten days old
    tools.record_install(tools.FFMPEG, "a" * 64, when=now - 40 * DAY)
    assert tools.ffmpeg_due("b" * 64, now)
    assert not tools.ffmpeg_due("a" * 64, now)  # the same build is still the newest
    assert not tools.ffmpeg_due(None, now)  # could not ask


def test_an_ffmpeg_fetched_before_records_were_kept_goes_by_its_date(installed):
    old = time.time() - 40 * DAY
    os.utime(installed[tools.FFMPEG], (old, old))
    assert tools.ffmpeg_due("b" * 64)
    os.utime(installed[tools.FFMPEG], None)
    assert not tools.ffmpeg_due("b" * 64)


def test_an_ffmpeg_that_is_not_frostbytes_own_is_left_alone(installed, monkeypatch):
    monkeypatch.setenv("FROSTBYTE_FFMPEG", str(installed[tools.FFMPEG]))
    tools.record_install(tools.FFMPEG, "a" * 64, when=0)
    assert not tools.ffmpeg_due("b" * 64)


def test_updating_fetches_every_tool_that_is_out_of_date(installed, fake_run: FakeRun, monkeypatch):
    fetched: list[str] = []

    def fake_installer(key: str, new_output: str):
        def install(client, progress=None):
            fetched.append(key)
            tools.app_path(key).write_bytes(b"a newer program")  # a new file, as a real install leaves
            fake_run.set(tools.app_path(key), new_output)
            return tools.app_path(key)

        return install

    monkeypatch.setitem(tools._INSTALLERS, tools.YTDLP, fake_installer(tools.YTDLP, "2026.11.23\n"))
    monkeypatch.setitem(tools._INSTALLERS, tools.DENO, fake_installer(tools.DENO, "deno 2.6.1 (stable)\n"))
    monkeypatch.setitem(tools._INSTALLERS, tools.FFMPEG, fake_installer(tools.FFMPEG, "ffmpeg version N-1 x\n"))
    monkeypatch.setattr(tools, "ffmpeg_asset", lambda *a: "ffmpeg-test.zip")
    tools.record_install(tools.FFMPEG, "a" * 64, when=time.time() - 40 * DAY)
    pages = {tools.YTDLP_LATEST: "2026.11.23", tools.DENO_LATEST: "v2.6.1"}
    files = {tools.FFMPEG_RELEASE + tools.FFMPEG_CHECKSUMS: sha256_line("ffmpeg-test.zip", b"new build")}
    fetcher = tools.Fetcher(client_factory=lambda: redirects(pages, files))

    assert fetcher.update()
    fetcher.wait(10)
    snapshot = fetcher.snapshot()
    assert fetched == [tools.FFMPEG, tools.DENO]  # yt-dlp was already the newest
    assert snapshot[tools.YTDLP]["note"] == "yt-dlp is up to date (2026.11.23)."
    assert snapshot[tools.DENO]["note"] == "Updated deno to 2.6.1."
    assert snapshot[tools.FFMPEG]["note"] == "Updated ffmpeg."


def test_keeping_up_to_date_waits_for_downloads_and_follows_the_setting(installed, monkeypatch):
    fetcher = tools.Fetcher(client_factory=lambda: redirects({tools.DENO_LATEST: "v9.0.0"}))
    updates: list[list[str]] = []
    monkeypatch.setattr(fetcher, "update", lambda keys=None: updates.append(list(keys or [])) or True)
    state = {"automatic": False, "idle": False}
    thread = fetcher.keep_up_to_date(lambda: state["automatic"], lambda: state["idle"], every=0.01, soon=0.01)
    try:
        time.sleep(0.3)
        assert fetcher.latest_version(tools.DENO) == "9.0.0"  # it still looks, to say a newer one is out
        assert updates == []  # but leaves it, with the setting off
        state["automatic"] = True
        time.sleep(0.3)
        assert updates == []  # a download is running
        state["idle"] = True
        for _ in range(300):
            if updates:
                break
            time.sleep(0.01)
        assert updates[0] == [tools.DENO]
    finally:
        fetcher.stop()
        thread.join(5)
    assert not thread.is_alive()

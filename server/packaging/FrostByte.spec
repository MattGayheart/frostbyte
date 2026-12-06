# PyInstaller recipe for the packaged app, on Windows, macOS and Linux.
#
# Build it with scripts\build-release.ps1 (Windows) or scripts/build-release.sh
# (macOS and Linux), which build the web screens first, then run:
#   uv run --group package pyinstaller packaging/FrostByte.spec
#
# The result is a folder, dist/FrostByte, holding FrostByte.exe (FrostByte on
# macOS and Linux) and what it needs; on a Mac, also dist/FrostByte.app, the
# app itself. A one-folder build starts faster than a single file and is
# flagged by antivirus software less often. yt-dlp and ffmpeg are not included:
# FrostByte fetches them on first run, so they stay up to date.

import re
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_submodules

WINDOWS = sys.platform == "win32"
MAC = sys.platform == "darwin"

here = Path(SPECPATH)  # noqa: F821 - set by PyInstaller
server = here.parent
web = server.parent / "web" / "dist"
if not (web / "index.html").is_file():
    raise SystemExit("Build the web screens first: in the web folder, run npm run build.")

version = re.search(r'__version__ = "([^"]+)"', (server / "frostbyte" / "__init__.py").read_text()).group(1)
numbers = tuple(int(n) for n in re.findall(r"\d+", version)[:3]) + (0,)


def windows_version_file() -> str:
    """The details Windows shows under Properties > Details for FrostByte.exe."""
    from PyInstaller.utils.win32.versioninfo import (
        FixedFileInfo,
        StringFileInfo,
        StringStruct,
        StringTable,
        VarFileInfo,
        VarStruct,
        VSVersionInfo,
    )

    version_file = Path(workpath) / "version_info.txt"  # noqa: F821 - set by PyInstaller
    version_file.parent.mkdir(parents=True, exist_ok=True)
    version_file.write_text(
        str(
            VSVersionInfo(
                ffi=FixedFileInfo(filevers=numbers, prodvers=numbers),
                kids=[
                    StringFileInfo(
                        [
                            StringTable(
                                "040904B0",
                                [
                                    StringStruct("CompanyName", "FrostByte"),
                                    StringStruct("FileDescription", "FrostByte"),
                                    StringStruct("FileVersion", version),
                                    StringStruct("InternalName", "FrostByte"),
                                    StringStruct("LegalCopyright", "MIT License"),
                                    StringStruct("OriginalFilename", "FrostByte.exe"),
                                    StringStruct("ProductName", "FrostByte"),
                                    StringStruct("ProductVersion", version),
                                ],
                            )
                        ]
                    ),
                    VarFileInfo([VarStruct("Translation", [1033, 1200])]),
                ],
            )
        ),
        encoding="utf-8",
    )
    return str(version_file)


# pystray picks the part for this system by name, so PyInstaller cannot see it.
if WINDOWS:
    tray = ["pystray._win32"]
elif MAC:
    tray = ["pystray._darwin"]
else:
    tray = ["pystray._xorg"]

a = Analysis(  # noqa: F821
    [str(here / "FrostByte.py")],
    pathex=[str(server)],
    datas=[(str(web), "web")],
    # uvicorn picks its parts by name when it starts, so PyInstaller cannot see them.
    hiddenimports=collect_submodules("uvicorn") + tray,
    excludes=["tkinter", "pytest", "_pytest"],
)
pyz = PYZ(a.pure)  # noqa: F821
exe = EXE(  # noqa: F821
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="FrostByte",
    console=False,  # no black window: FrostByte lives next to the clock
    # PyInstaller turns the picture into a Mac icon itself, with Pillow.
    icon=str(here / "FrostByte.ico") if WINDOWS else str(server.parent / "web" / "public" / "icon-512.png"),
    version=windows_version_file() if WINDOWS else None,
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, name="FrostByte", upx=False)  # noqa: F821

if MAC:
    app = BUNDLE(  # noqa: F821
        coll,
        name="FrostByte.app",
        icon=str(server.parent / "web" / "public" / "icon-512.png"),
        bundle_identifier="com.frostbyte.app",
        version=version,
        info_plist={
            "CFBundleDisplayName": "FrostByte",
            "CFBundleShortVersionString": version,
            "CFBundleVersion": version,
            # FrostByte lives in the menu bar, not the Dock.
            "LSUIElement": True,
            "NSHighResolutionCapable": True,
            "LSMinimumSystemVersion": "11.0",
        },
    )

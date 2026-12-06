"""Packs the built app and writes its SHA-256 checksum. Run by the build scripts.

    python scripts/zip_release.py <the FrostByte folder> <release folder> <file name>

The file name says what to make:

    FrostByte-windows.zip        a zip of FrostByte.exe and its folder
    FrostByte-mac-arm64.zip      a zip of FrostByte.app (and the Read me),
    FrostByte-mac-intel.zip      made with ditto so the app keeps its links
    FrostByte-linux-x64.tar.gz   a tar, so the program stays runnable

Everything goes inside one FrostByte folder. The checksum goes next to it, in
<file name>.sha256, in the usual "<checksum>  <file name>" form.
"""

from __future__ import annotations

import hashlib
import subprocess
import sys
import tarfile
import zipfile
from pathlib import Path

# What must be in the folder for each kind of file, so a half-built app is not shipped.
PROGRAMS = {
    "windows": Path("FrostByte.exe"),
    "mac": Path("FrostByte.app/Contents/MacOS/FrostByte"),
    "linux": Path("FrostByte"),
}


def system_of(name: str) -> str:
    for system in PROGRAMS:
        if name.startswith(f"FrostByte-{system}"):
            return system
    raise SystemExit(f"{name} does not say which system it is for: FrostByte-windows, -mac or -linux.")


def plain(info: tarfile.TarInfo) -> tarfile.TarInfo:
    """Leave out who built it: the files belong to whoever unpacks them."""
    info.uid = info.gid = 0
    info.uname = info.gname = ""
    return info


def pack(app: Path, target: Path, system: str) -> None:
    if target.name.endswith(".tar.gz"):
        with tarfile.open(target, "w:gz", compresslevel=9) as archive:
            archive.add(app, arcname="FrostByte", filter=plain)
    elif system == "mac":
        # ditto is the Mac's own zipper: it keeps the links and settings inside
        # FrostByte.app, which Python's zipfile would lose.
        subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", str(app), str(target)], check=True)
    else:
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for path in sorted(app.rglob("*")):
                if path.is_file():
                    archive.write(path, Path("FrostByte") / path.relative_to(app))


def main(app: Path, release: Path, name: str) -> None:
    system = system_of(name)
    if not (app / PROGRAMS[system]).is_file():
        raise SystemExit(f"{PROGRAMS[system]} is not in {app}. Build the app first.")
    if system == "mac" and app.name != "FrostByte":
        raise SystemExit(f"The folder to pack must be called FrostByte, not {app.name}.")
    release.mkdir(parents=True, exist_ok=True)
    target = release / name
    target.unlink(missing_ok=True)
    pack(app, target, system)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (release / f"{name}.sha256").write_text(f"{digest}  {name}\n", encoding="utf-8")
    size = target.stat().st_size / 1_000_000
    print(f"Wrote {target} ({size:.1f} MB)")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3])

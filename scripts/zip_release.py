"""Zips the packaged app and writes its SHA-256 checksum. Run by build-release.ps1.

    python scripts/zip_release.py <the FrostByte folder> <release folder>

Writes FrostByte-windows.zip, with everything inside one FrostByte folder,
and FrostByte-windows.zip.sha256 in the usual "<checksum>  <file name>" form.
"""

from __future__ import annotations

import hashlib
import sys
import zipfile
from pathlib import Path

ZIP_NAME = "FrostByte-windows.zip"


def main(app: Path, release: Path) -> None:
    if not (app / "FrostByte.exe").is_file():
        raise SystemExit(f"FrostByte.exe is not in {app}. Build the app first.")
    release.mkdir(parents=True, exist_ok=True)
    target = release / ZIP_NAME
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in sorted(app.rglob("*")):
            if path.is_file():
                archive.write(path, Path("FrostByte") / path.relative_to(app))
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (release / f"{ZIP_NAME}.sha256").write_text(f"{digest}  {ZIP_NAME}\n", encoding="utf-8")
    size = target.stat().st_size / 1_000_000
    print(f"Wrote {target} ({size:.1f} MB)")
    print(f"SHA-256: {digest}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2]))

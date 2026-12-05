"""Draws FrostByte's icons: the home-screen PNGs in web/public and the Windows app icon.

The mark is the same as favicon.svg: an arrow coming down onto a line, on an
orange rounded square. Run it again after changing the design:

    python scripts/make_icons.py

It needs nothing beyond Python itself.
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PUBLIC = REPO / "web" / "public"
# The icon of FrostByte.exe, used by the packaged Windows app.
APP_ICON = REPO / "server" / "packaging" / "FrostByte.ico"
APP_ICON_SIZES = (16, 24, 32, 48, 64, 128, 256)

ORANGE = (0xFF, 0x8A, 0x3D)
INK = (0x1B, 0x10, 0x05)

# favicon.svg in its own units: a 34 x 34 square with rounded corners of 10,
# and the 24-unit mark scaled by 0.75 and moved to (8, 8).
BOX = 34.0
CORNER = 10.0
MARK_SCALE = 0.75
MARK_AT = 8.0
STROKE = 2.4 * MARK_SCALE
SEGMENTS = [((12, 4), (12, 15)), ((7, 11), (12, 16)), ((12, 16), (17, 11)), ((5, 20), (19, 20))]


def _to_box(point: tuple[float, float]) -> tuple[float, float]:
    return (MARK_AT + point[0] * MARK_SCALE, MARK_AT + point[1] * MARK_SCALE)


LINES = [(_to_box(a), _to_box(b)) for a, b in SEGMENTS]


def _segment_distance(px: float, py: float, a: tuple[float, float], b: tuple[float, float]) -> float:
    ax, ay = a
    bx, by = b
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _rounded_square_distance(px: float, py: float, corner: float) -> float:
    """Signed distance to the square's edge: negative inside."""
    half = BOX / 2
    qx = abs(px - half) - (half - corner)
    qy = abs(py - half) - (half - corner)
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    return outside + min(max(qx, qy), 0.0) - corner


def _coverage(distance: float, pixel: float) -> float:
    """How much of a pixel lies inside a shape, from the signed distance to its edge."""
    return max(0.0, min(1.0, 0.5 - distance / pixel))


def draw(size: int, rounded: bool) -> bytes:
    pixel = BOX / size
    rows = []
    for y in range(size):
        row = bytearray([0])  # PNG filter: none
        py = (y + 0.5) * pixel
        for x in range(size):
            px = (x + 0.5) * pixel
            back = _coverage(_rounded_square_distance(px, py, CORNER), pixel) if rounded else 1.0
            mark = _coverage(min(_segment_distance(px, py, a, b) for a, b in LINES) - STROKE / 2, pixel)
            color = [round(o + (i - o) * mark) for o, i in zip(ORANGE, INK)]
            row += bytes(color) + bytes([round(255 * back)])
        rows.append(bytes(row))
    return _png(size, b"".join(rows))


def _png(size: int, raw: bytes) -> bytes:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8-bit RGBA
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


ICONS = {
    # Android and the manifest: the rounded square, as it looks in the header.
    "icon-192.png": (192, True),
    "icon-512.png": (512, True),
    # Android may cut any shape out of this one, so it fills the whole square.
    "icon-maskable-512.png": (512, False),
    # iPhone rounds the corners itself, and fills see-through ones with black.
    "apple-touch-icon.png": (180, False),
}


def _ico(images: list[tuple[int, bytes]]) -> bytes:
    """A Windows .ico holding PNG images, which Windows Vista and later read."""
    header = struct.pack("<HHH", 0, 1, len(images))
    offset = len(header) + 16 * len(images)
    entries, data = b"", b""
    for size, png in images:
        side = 0 if size >= 256 else size  # 0 means 256
        entries += struct.pack("<BBBBHHII", side, side, 0, 0, 1, 32, len(png), offset + len(data))
        data += png
    return header + entries + data


def main() -> None:
    for name, (size, rounded) in ICONS.items():
        (PUBLIC / name).write_bytes(draw(size, rounded))
        print(f"Wrote {name} ({size} x {size})")
    APP_ICON.parent.mkdir(parents=True, exist_ok=True)
    APP_ICON.write_bytes(_ico([(size, draw(size, True)) for size in APP_ICON_SIZES]))
    print(f"Wrote {APP_ICON.name} ({', '.join(map(str, APP_ICON_SIZES))})")


if __name__ == "__main__":
    main()

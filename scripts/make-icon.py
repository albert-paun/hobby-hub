"""Write src-tauri/app-icon.png: a 1024x1024 RGBA tile using only zlib + struct.

Regenerate the platform icons afterwards with `npx tauri icon src-tauri/app-icon.png`.
"""

import struct
import zlib
from pathlib import Path

SIZE = 1024
RADIUS = 200
BG_TOP = (255, 138, 76)
BG_BOTTOM = (214, 64, 132)
DOT = (255, 244, 214)


def inside_rounded(x: int, y: int) -> bool:
    cx = min(max(x, RADIUS), SIZE - 1 - RADIUS)
    cy = min(max(y, RADIUS), SIZE - 1 - RADIUS)
    return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS**2


def pixel(x: int, y: int) -> tuple[int, int, int, int]:
    if not inside_rounded(x, y):
        return (0, 0, 0, 0)
    # A 2x2 grid of dots: four hobbies on one tile.
    for gx in (352, 672):
        for gy in (352, 672):
            if (x - gx) ** 2 + (y - gy) ** 2 <= 120**2:
                return (*DOT, 255)
    t = y / (SIZE - 1)
    r, g, b = (round(a + (c - a) * t) for a, c in zip(BG_TOP, BG_BOTTOM))
    return (r, g, b, 255)


def chunk(kind: bytes, data: bytes) -> bytes:
    body = kind + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)


def main() -> None:
    rows = bytearray()
    for y in range(SIZE):
        rows.append(0)  # filter type: none
        for x in range(SIZE):
            rows.extend(pixel(x, y))
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(rows), 9))
    png += chunk(b"IEND", b"")
    out = Path(__file__).resolve().parent.parent / "src-tauri" / "app-icon.png"
    out.write_bytes(png)
    print(f"wrote {out}")


if __name__ == "__main__":
    main()

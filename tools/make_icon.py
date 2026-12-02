#!/usr/bin/env python3
"""Write web/icon.png and web/icon.ico (standard library only).

The icon: three blocks pulled apart along a dashed axis (an exploded view).
"""
import struct
import zlib
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent / "web"


def draw(n):
    """RGBA pixels of an n x n icon."""
    px = [[(0, 0, 0, 0)] * n for _ in range(n)]
    s = n / 64.0

    def rect(x0, y0, x1, y1, fill, edge=(20, 20, 20, 255), w=None):
        w = max(1, round(2 * s)) if w is None else w
        X0, Y0, X1, Y1 = (round(v * s) for v in (x0, y0, x1, y1))
        for y in range(max(0, Y0), min(n, Y1)):
            for x in range(max(0, X0), min(n, X1)):
                border = x < X0 + w or x >= X1 - w or y < Y0 + w or y >= Y1 - w
                px[y][x] = edge if border else fill

    # dashed axis (orange), top-left to bottom-right
    for t in range(0, 64 * 4):
        u = t / 4.0
        if int(u / 4) % 2:
            continue
        x, y = round((6 + u * 0.82) * s), round((6 + u * 0.82) * s)
        for dx in range(-max(1, round(s)), max(1, round(s)) + 1):
            if 0 <= x + dx < n and 0 <= y < n:
                px[y][x + dx] = (255, 140, 0, 255)
    # three blocks (shaded gray, like classic UI)
    rect(4, 4, 24, 24, (160, 170, 185, 255))
    rect(20, 20, 44, 44, (110, 130, 160, 255))
    rect(42, 42, 60, 60, (190, 195, 200, 255))
    return px


def png(px):
    n = len(px)
    raw = b"".join(b"\x00" + bytes(c for p in row for c in p) for row in px)

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def ico(images):
    """ICO file with PNG images (Windows Vista and newer)."""
    head = struct.pack("<HHH", 0, 1, len(images))
    off = 6 + 16 * len(images)
    dirs, data = b"", b""
    for size, blob in images:
        dirs += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(blob), off + len(data))
        data += blob
    return head + dirs + data


def main():
    WEB.mkdir(exist_ok=True)
    (WEB / "icon.png").write_bytes(png(draw(128)))
    (WEB / "icon.ico").write_bytes(ico([(s, png(draw(s))) for s in (16, 32, 48, 256)]))
    print("Wrote", WEB / "icon.png", "and", WEB / "icon.ico")


if __name__ == "__main__":
    main()

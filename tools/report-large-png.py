#!/usr/bin/env python3
"""Writes a PNG of about the given size in MB, for checking how the report window shows a large image
(docs/design/reports.md "A large image (R13)"). Random pixels, so the size stays near width * height * 3; a grid and
the size written in large digits, so the enlarged view at its own pixels shows something to read.

Usage: python3 -I tools/report-large-png.py <MB> <out.png>
"""
import os
import struct
import sys
import zlib

DIGITS = {
    "0": ["111", "101", "101", "101", "111"],
    "1": ["010", "110", "010", "010", "111"],
    "2": ["111", "001", "111", "100", "111"],
    "3": ["111", "001", "111", "001", "111"],
    "4": ["101", "101", "111", "001", "001"],
    "5": ["111", "100", "111", "001", "111"],
    "6": ["111", "100", "111", "101", "111"],
    "7": ["111", "001", "001", "001", "001"],
    "8": ["111", "101", "111", "101", "111"],
    "9": ["111", "101", "111", "001", "111"],
    "M": ["10001", "11011", "10101", "10001", "10001"],
    "B": ["110", "101", "110", "101", "110"],
    " ": ["0", "0", "0", "0", "0"],
}


def chunk(kind: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def main() -> None:
    mb, out = float(sys.argv[1]), sys.argv[2]
    side = int((mb * 1024 * 1024 / 3) ** 0.5)
    label = f"{int(mb)} MB"
    scale = max(8, side // 60)
    lit = set()
    x0 = scale * 2
    for ch in label:
        rows = DIGITS[ch]
        for r, row in enumerate(rows):
            for c, bit in enumerate(row):
                if bit == "1":
                    lit.add((r, (x0 // scale) + c))
        x0 += (len(rows[0]) + 1) * scale
    comp = zlib.compressobj(1)
    parts = []
    for y in range(side):
        row = bytearray(os.urandom(side * 3))
        ty = (y - scale * 2) // scale
        if 0 <= ty < 5:
            for (r, cx) in lit:
                if r == ty:
                    row[cx * scale * 3:(cx + 1) * scale * 3] = b"\xff\xff\xff" * scale
        if y % 200 == 0:
            row[:] = b"\x00" * len(row)
        parts.append(comp.compress(b"\x00" + bytes(row)))
    parts.append(comp.flush())
    with open(out, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)))
        f.write(chunk(b"IDAT", b"".join(parts)))
        f.write(chunk(b"IEND", b""))
    print(out, side, os.path.getsize(out))


if __name__ == "__main__":
    main()

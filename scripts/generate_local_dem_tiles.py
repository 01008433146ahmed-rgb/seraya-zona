#!/usr/bin/env python3
"""
GREY ZONE 2026 — Local Offline Terrarium DEM Tile Generator (Compact PNG)
Generates 256x256 RGB Terrarium-encoded PNG elevation tiles (MSL meters)
for the Kyiv / Dnipro operational corridor (50.28..50.62 N, 30.20..30.85 E),
using pure Python stdlib (zlib + struct) with Sub PNG row filtering for compact size.

Terrarium encoding:
  elevation_m = (R * 256 + G + B / 256) - 32768
"""

from __future__ import annotations

import math
import shutil
import struct
import zlib
from pathlib import Path

BBOX = (50.28, 30.20, 50.62, 30.85)  # south, west, north, east
ZOOMS = (9, 10)  # maplibre-contour overzooms cleanly to z=14 with sparse=True
TILE_SIZE = 256


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[int, int]:
    n = 1 << z
    x = int((lon + 180.0) / 360.0 * n)
    lat_rad = math.radians(lat)
    y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return x, y


def tile_pixel_to_lonlat(z: int, tx: int, ty: int, px: float, py: float) -> tuple[float, float]:
    n = float(1 << z)
    lon = ((tx + px / TILE_SIZE) / n) * 360.0 - 180.0
    merc_y = math.pi * (1.0 - 2.0 * (ty + py / TILE_SIZE) / n)
    lat = math.degrees(math.atan(math.sinh(merc_y)))
    return lon, lat


def dnipro_elevation_m(lon: float, lat: float) -> float:
    river_lon = 30.545 - 0.14 * (lat - 50.45) + 0.025 * math.sin((lat - 50.30) * 18.0)
    dist_river = lon - river_lon
    river_trough = -42.0 * math.exp(-((dist_river / 0.022) ** 2))
    west_bank_step = 74.0 / (1.0 + math.exp((dist_river + 0.015) / 0.018))
    irpin_lon = 30.28 + 0.18 * (lat - 50.45)
    irpin_valley = -28.0 * math.exp(-(((lon - irpin_lon) / 0.028) ** 2)) * (1.0 if lat > 50.38 else 0.4)
    ridge1 = 32.0 * math.sin(lon * 38.0 + lat * 29.0) * math.cos(lat * 44.0 - 1.1)
    ridge2 = 18.0 * math.sin(lon * 83.0 - lat * 71.0 + 0.7)
    ridge3 = 9.5 * math.cos(lon * 155.0 + lat * 130.0)
    knoll = 48.0 * math.exp(-(((lon - 30.44) / 0.055) ** 2 + ((lat - 50.46) / 0.045) ** 2))
    vyshgorod_hill = 38.0 * math.exp(-(((lon - 30.48) / 0.038) ** 2 + ((lat - 50.58) / 0.030) ** 2))
    elev = 112.0 + west_bank_step + river_trough + irpin_valley + ridge1 + ridge2 + ridge3 + knoll + vyshgorod_hill
    # Quantize to 0.25m steps for crisp contours and ~8x better PNG compression
    return round(max(88.0, min(320.0, elev)) * 4.0) / 4.0


def encode_png_rgb_sub(width: int, height: int, rgb_rows: list[bytes]) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    filtered = bytearray()
    for row in rgb_rows:
        filtered.append(1)  # PNG Filter Type 1 (Sub, bpp=3)
        filtered.extend(row[:3])
        for i in range(3, len(row)):
            filtered.append((row[i] - row[i - 3]) & 0xFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(filtered), level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def render_terrarium_tile(z: int, tx: int, ty: int) -> bytes:
    rgb_rows: list[bytes] = []
    for py in range(TILE_SIZE):
        row = bytearray(TILE_SIZE * 3)
        idx = 0
        for px in range(TILE_SIZE):
            lon, lat = tile_pixel_to_lonlat(z, tx, ty, px + 0.5, py + 0.5)
            h = dnipro_elevation_m(lon, lat) + 32768.0
            r = int(h // 256.0) & 0xFF
            rem = h - r * 256.0
            g = int(rem) & 0xFF
            b = int((rem - g) * 256.0) & 0xFF
            row[idx] = r
            row[idx + 1] = g
            row[idx + 2] = b
            idx += 3
        rgb_rows.append(bytes(row))
    return encode_png_rgb_sub(TILE_SIZE, TILE_SIZE, rgb_rows)


def main() -> int:
    out_root = Path("assets/docmap/dem")
    if out_root.exists():
        shutil.rmtree(out_root)
    south, west, north, east = BBOX
    total_tiles = 0
    total_bytes = 0
    for z in ZOOMS:
        x0, y0 = lonlat_to_tile(west, north, z)
        x1, y1 = lonlat_to_tile(east, south, z)
        for tx in range(x0 - 1, x1 + 2):
            for ty in range(y0 - 1, y1 + 2):
                tile_path = out_root / str(z) / str(tx) / f"{ty}.png"
                tile_path.parent.mkdir(parents=True, exist_ok=True)
                png = render_terrarium_tile(z, tx, ty)
                tile_path.write_bytes(png)
                total_tiles += 1
                total_bytes += len(png)
    print(f"[dem-gen] Generated {total_tiles} compact Terrarium PNG tiles ({total_bytes / 1024:.1f} KB) in {out_root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

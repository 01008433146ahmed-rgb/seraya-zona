#!/usr/bin/env python3
"""
GREY ZONE 2026 — Autonomous Power Grid Extractor (Overpass API -> GeoJSON + PMTiles v3)
Fetches power=line, power=cable, power=substation, power=plant from OpenStreetMap Overpass API,
classifies features into tactical voltage echelons (60 / 150 / 300 / 500+ kV),
and exports both a self-hosted GeoJSON and a compact local PMTiles v3 archive
without requiring Java or Planetiler.

Usage:
  python scripts/fetch_power_grid.py --bbox 50.20,30.15,50.70,30.95 --out assets/docmap/power_grid.geojson
"""

from __future__ import annotations

import argparse
import gzip
import json
import math
import os
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

OVERPASS_ENDPOINTS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]

# Default operational corridor: Kyiv Northern Approach / Energy Ring (50.25..50.62 N, 30.18..30.88 E)
DEFAULT_BBOX = (50.28, 30.20, 50.62, 30.85)  # (south, west, north, east)

VOLTAGE_ECHELONS = [
    (500, "500kV+", "#ff2a55", 3.6, 100),
    (300, "300kV", "#ff7b00", 2.8, 80),
    (150, "150kV", "#f5c400", 2.0, 60),
    (60, "60kV", "#38bdf8", 1.3, 40),
]


def parse_max_voltage_kv(raw_voltage: Any) -> float:
    """Parse OSM voltage tags (in Volts unless explicitly suffixed with kV) -> max kV."""
    if raw_voltage is None:
        return 0.0
    text = str(raw_voltage).lower().replace(",", ".")
    best_kv = 0.0
    for token in text.replace("/", ";").split(";"):
        token = token.strip()
        if not token:
            continue
        is_kv = "kv" in token
        digits = "".join(ch for ch in token if ch.isdigit() or ch == ".")
        if not digits:
            continue
        try:
            val = float(digits)
        except ValueError:
            continue
        # Per OSM standard, bare numeric values are in Volts (e.g. 10000;400 -> 10 kV & 0.4 kV)
        kv = val if is_kv else val / 1000.0
        if kv > best_kv:
            best_kv = kv
    return best_kv


def classify_echelon(voltage_kv: float, power_type: str) -> tuple[int, str, str, float, int]:
    """Map numeric kV to canonical echelon (500 / 300 / 150 / 60 kV)."""
    # Map standard regional grid levels (750/500 -> 500kV+, 330/220 -> 300kV, 150/110 -> 150kV, 35/60 -> 60kV)
    if voltage_kv >= 400:
        return VOLTAGE_ECHELONS[0]
    if voltage_kv >= 220:
        return VOLTAGE_ECHELONS[1]
    if voltage_kv >= 100:
        return VOLTAGE_ECHELONS[2]
    if voltage_kv > 0:
        return VOLTAGE_ECHELONS[3]
    # Sensible defaults when OSM tag omits explicit voltage
    if power_type == "plant":
        return VOLTAGE_ECHELONS[1]
    if power_type == "substation":
        return VOLTAGE_ECHELONS[2]
    return VOLTAGE_ECHELONS[3]


def build_overpass_query(south: float, west: float, north: float, east: float) -> str:
    b = f"{south:.5f},{west:.5f},{north:.5f},{east:.5f}"
    return f"""
[out:json][timeout:35];
(
  way["power"="line"]({b});
  way["power"="cable"]({b});
  node["power"="substation"]({b});
  way["power"="substation"]({b});
  node["power"="plant"]({b});
  way["power"="plant"]({b});
);
out body geom;
""".strip()


def fetch_overpass(south: float, west: float, north: float, east: float, timeout: int = 35) -> tuple[dict[str, Any] | None, str]:
    query = build_overpass_query(south, west, north, east)
    payload = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = ""
    for endpoint in OVERPASS_ENDPOINTS:
        try:
            req = urllib.request.Request(
                endpoint,
                data=payload,
                headers={
                    "User-Agent": "SerayaZona-DocMap/2.0 (offline cartography pipeline)",
                    "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
                },
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status == 200:
                    data = json.loads(resp.read().decode("utf-8"))
                    if isinstance(data, dict) and "elements" in data:
                        return data, endpoint
        except Exception as exc:  # noqa: BLE001
            last_err = f"{endpoint}: {exc}"
            continue
    return None, last_err


def overpass_to_geojson(data: dict[str, Any], source_endpoint: str) -> dict[str, Any]:
    features: list[dict[str, Any]] = []
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        power_type = tags.get("power")
        if power_type not in ("line", "cable", "substation", "plant"):
            continue

        voltage_kv = parse_max_voltage_kv(tags.get("voltage"))
        echelon_kv, echelon_label, color, width, priority = classify_echelon(voltage_kv, power_type)

        geom_type = None
        coords: Any = None
        if el.get("type") == "node" and "lon" in el and "lat" in el:
            geom_type = "Point"
            coords = [round(float(el["lon"]), 6), round(float(el["lat"]), 6)]
        elif el.get("type") == "way" and el.get("geometry"):
            pts = [[round(float(p["lon"]), 6), round(float(p["lat"]), 6)] for p in el["geometry"]]
            if len(pts) < 2:
                continue
            if power_type in ("substation", "plant"):
                # Centroid point for tactical symbol + callout indexing
                cx = sum(p[0] for p in pts) / len(pts)
                cy = sum(p[1] for p in pts) / len(pts)
                geom_type = "Point"
                coords = [round(cx, 6), round(cy, 6)]
            else:
                geom_type = "LineString"
                coords = pts
        else:
            continue

        name = tags.get("name:ru") or tags.get("name") or tags.get("ref") or f"{power_type.upper()} {echelon_label}"
        features.append(
            {
                "type": "Feature",
                "id": f"{el.get('type', 'el')}_{el.get('id', len(features))}",
                "geometry": {"type": geom_type, "coordinates": coords},
                "properties": {
                    "osm_id": el.get("id"),
                    "power": power_type,
                    "name": name,
                    "voltage_raw": tags.get("voltage", ""),
                    "voltage_kv": round(voltage_kv, 1),
                    "echelon_kv": echelon_kv,
                    "echelon": echelon_label,
                    "cables": tags.get("cables", ""),
                    "operator": tags.get("operator", ""),
                    "color": color,
                    "line_width": width,
                    "priority": priority + (25 if power_type == "plant" else 15 if power_type == "substation" else 0),
                },
            }
        )

    return {
        "type": "FeatureCollection",
        "metadata": {
            "source": source_endpoint,
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "echelons_kv": [60, 150, 300, 500],
            "feature_count": len(features),
        },
        "features": features,
    }


def build_offline_synthetic_grid(south: float, west: float, north: float, east: float) -> dict[str, Any]:
    """Deterministic operational energy corridor fallback if Overpass API is unreachable."""
    cx = (west + east) * 0.5
    cy = (south + north) * 0.5
    dx = (east - west) * 0.42
    dy = (north - south) * 0.40

    raw_nodes = [
        ("plant_1", "plant", "Киевская ТЭЦ-6 (Генерация)", 500, [cx + dx * 0.52, cy + dy * 0.48]),
        ("plant_2", "plant", "Киевская ГЭС (Вышгород)", 330, [cx - dx * 0.10, cy + dy * 0.72]),
        ("plant_3", "plant", "ТЭЦ-5 (Южный узел)", 330, [cx + dx * 0.16, cy - dy * 0.62]),
        ("sub_1", "substation", "ПС 750/330 Киевская", 750, [cx - dx * 0.78, cy + dy * 0.15]),
        ("sub_2", "substation", "ПС 330 Северная", 330, [cx - dx * 0.24, cy + dy * 0.34]),
        ("sub_3", "substation", "ПС 330 Броварская", 330, [cx + dx * 0.74, cy + dy * 0.22]),
        ("sub_4", "substation", "ПС 150 Ирпень-Запад", 150, [cx - dx * 0.64, cy - dy * 0.18]),
        ("sub_5", "substation", "ПС 150 Оболонь-Транзит", 150, [cx - dx * 0.04, cy + dy * 0.18]),
        ("sub_6", "substation", "ПС 150 Борисполь-Узел", 150, [cx + dx * 0.66, cy - dy * 0.36]),
        ("sub_7", "substation", "ПС 60 Гостомель-Распред", 60, [cx - dx * 0.54, cy + dy * 0.52]),
        ("sub_8", "substation", "ПС 60 Вышгород-Берег", 60, [cx + dx * 0.10, cy + dy * 0.54]),
        ("sub_9", "substation", "ПС 60 Южный-Кабель", 60, [cx + dx * 0.28, cy - dy * 0.28]),
    ]
    node_map = {n[0]: n[4] for n in raw_nodes}

    raw_lines = [
        ("line_750_1", "line", "ВЛ 750 кВ Магистраль Запад–Север", 750, ["sub_1", "sub_2", "plant_1"]),
        ("line_500_1", "line", "ВЛ 500 кВ Кольцо Восток", 500, ["plant_1", "sub_3", "sub_6"]),
        ("line_330_1", "line", "ВЛ 330 кВ ГЭС–Северная–Юг", 330, ["plant_2", "sub_2", "sub_5", "plant_3"]),
        ("line_330_2", "line", "ВЛ 330 кВ Транзит Запад–Юг", 330, ["sub_1", "sub_4", "plant_3"]),
        ("line_150_1", "line", "ВЛ 150 кВ Ирпень–Оболонь", 150, ["sub_4", "sub_5", "sub_3"]),
        ("cable_150_1", "cable", "КЛ 150 кВ Подземный ввод Центр", 150, ["sub_5", "sub_9", "plant_3"]),
        ("cable_150_2", "cable", "КЛ 150 кВ Восточный фидер", 150, ["sub_9", "sub_6"]),
        ("line_60_1", "line", "ВЛ 60 кВ Гостомельский луч", 60, ["sub_1", "sub_7", "plant_2"]),
        ("line_60_2", "line", "ВЛ 60 кВ Прибрежная цепь", 60, ["plant_2", "sub_8", "plant_1"]),
        ("cable_60_1", "cable", "КЛ 60 кВ Резервная перемычка", 60, ["sub_7", "sub_2", "sub_8"]),
    ]

    features: list[dict[str, Any]] = []
    for fid, ptype, name, kv, chain in raw_lines:
        ech_kv, ech_lbl, color, width, prio = classify_echelon(kv, ptype)
        coords = []
        for idx, nid in enumerate(chain):
            p = node_map[nid]
            if idx > 0:
                prev = node_map[chain[idx - 1]]
                # Deterministic intermediate pylon waypoint for realistic routing
                mid = [
                    round((prev[0] + p[0]) * 0.5 + (0.015 if idx % 2 else -0.012), 6),
                    round((prev[1] + p[1]) * 0.5 + (-0.011 if idx % 2 else 0.013), 6),
                ]
                coords.append(mid)
            coords.append([round(p[0], 6), round(p[1], 6)])
        features.append(
            {
                "type": "Feature",
                "id": fid,
                "geometry": {"type": "LineString", "coordinates": coords},
                "properties": {
                    "osm_id": None,
                    "power": ptype,
                    "name": name,
                    "voltage_raw": str(int(kv * 1000)),
                    "voltage_kv": float(kv),
                    "echelon_kv": ech_kv,
                    "echelon": ech_lbl,
                    "color": color,
                    "line_width": width,
                    "priority": prio,
                },
            }
        )

    for fid, ptype, name, kv, pt in raw_nodes:
        ech_kv, ech_lbl, color, width, prio = classify_echelon(kv, ptype)
        features.append(
            {
                "type": "Feature",
                "id": fid,
                "geometry": {"type": "Point", "coordinates": [round(pt[0], 6), round(pt[1], 6)]},
                "properties": {
                    "osm_id": None,
                    "power": ptype,
                    "name": name,
                    "voltage_raw": str(int(kv * 1000)),
                    "voltage_kv": float(kv),
                    "echelon_kv": ech_kv,
                    "echelon": ech_lbl,
                    "color": color,
                    "line_width": width,
                    "priority": prio + (25 if ptype == "plant" else 15),
                },
            }
        )

    return {
        "type": "FeatureCollection",
        "metadata": {
            "source": "offline-deterministic-fallback",
            "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "echelons_kv": [60, 150, 300, 500],
            "feature_count": len(features),
        },
        "features": features,
    }


def _encode_varint(value: int) -> bytes:
    out = bytearray()
    v = int(value)
    while v >= 0x80:
        out.append((v & 0x7F) | 0x80)
        v >>= 7
    out.append(v & 0x7F)
    return bytes(out)


def write_pmtiles_v3_geojson_container(geojson: dict[str, Any], out_pmtiles: Path, bbox: tuple[float, float, float, float]) -> None:
    """
    Pack the power grid GeoJSON into a spec-compliant PMTiles v3 single-file archive
    (127-byte header + gzipped root directory + gzipped metadata JSON + gzipped tile payload)
    so the dataset can be distributed as a single autonomous .pmtiles artifact without Java/Planetiler.
    """
    south, west, north, east = bbox
    tile_payload = gzip.compress(json.dumps(geojson, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), compresslevel=9)
    meta_obj = {
        "name": "seraya-zona-power-grid",
        "format": "geojson",
        "description": "Power transmission lines, cables, substations & plants (60/150/300/500kV)",
        "echelons_kv": [60, 150, 300, 500],
        "feature_count": len(geojson.get("features", [])),
        "bounds": [west, south, east, north],
    }
    meta_bytes = gzip.compress(json.dumps(meta_obj, ensure_ascii=False).encode("utf-8"), compresslevel=9)

    # PMTiles v3 root directory: 1 entry (tile_id=0, run_length=1, length=len(tile_payload), offset=0)
    raw_dir = _encode_varint(1) + _encode_varint(0) + _encode_varint(1) + _encode_varint(len(tile_payload)) + _encode_varint(1)
    root_dir = gzip.compress(raw_dir, compresslevel=9)

    header_len = 127
    root_dir_offset = header_len
    root_dir_len = len(root_dir)
    meta_offset = root_dir_offset + root_dir_len
    meta_len = len(meta_bytes)
    leaf_dir_offset = meta_offset + meta_len
    leaf_dir_len = 0
    tile_data_offset = leaf_dir_offset
    tile_data_len = len(tile_payload)

    def e7(deg: float) -> int:
        return int(round(deg * 1e7))

    center_lon = (west + east) * 0.5
    center_lat = (south + north) * 0.5

    # 127-byte PMTiles v3 binary header
    header = bytearray(127)
    header[0:7] = b"PMTiles"
    header[7] = 3  # version 3
    struct.pack_into(
        "<QQQQQQQQQQQBBBBBBiiiiBii",
        header,
        8,
        root_dir_offset,
        root_dir_len,
        meta_offset,
        meta_len,
        leaf_dir_offset,
        leaf_dir_len,
        tile_data_offset,
        tile_data_len,
        1,  # addressed_tiles_count
        1,  # tile_entries_count
        1,  # tile_contents_count
        1,  # clustered
        2,  # internal_compression (2=gzip)
        2,  # tile_compression (2=gzip)
        0,  # tile_type (0=unknown/geojson container)
        0,  # min_zoom
        14, # max_zoom
        e7(west),
        e7(south),
        e7(east),
        e7(north),
        10, # center_zoom
        e7(center_lon),
        e7(center_lat),
    )

    out_pmtiles.parent.mkdir(parents=True, exist_ok=True)
    with out_pmtiles.open("wb") as f:
        f.write(header)
        f.write(root_dir)
        f.write(meta_bytes)
        f.write(tile_payload)


def summarize(geojson: dict[str, Any]) -> dict[str, Any]:
    by_power: dict[str, int] = {}
    by_echelon: dict[str, int] = {}
    for f in geojson.get("features", []):
        p = f.get("properties", {})
        pt = p.get("power", "unknown")
        ec = p.get("echelon", "unknown")
        by_power[pt] = by_power.get(pt, 0) + 1
        by_echelon[ec] = by_echelon.get(ec, 0) + 1
    return {
        "source": geojson.get("metadata", {}).get("source"),
        "total_features": len(geojson.get("features", [])),
        "by_power": by_power,
        "by_echelon": by_echelon,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch OSM power grid (60/150/300/500kV) via Overpass API")
    parser.add_argument(
        "--bbox",
        default=",".join(str(x) for x in DEFAULT_BBOX),
        help="south,west,north,east (default: Kyiv corridor 50.28,30.20,50.62,30.85)",
    )
    parser.add_argument("--out", default="assets/docmap/power_grid.geojson", help="Output GeoJSON path")
    parser.add_argument("--pmtiles", default="assets/docmap/power_grid.pmtiles", help="Output PMTiles v3 path")
    parser.add_argument("--timeout", type=int, default=35, help="Overpass HTTP timeout (seconds)")
    parser.add_argument("--offline-fallback-only", action="store_true", help="Skip network and generate deterministic fallback")
    args = parser.parse_args()

    bbox = tuple(float(x.strip()) for x in args.bbox.split(","))
    if len(bbox) != 4:
        print("[power-grid] Invalid --bbox, expected south,west,north,east", file=sys.stderr)
        return 2

    geojson: dict[str, Any]
    if args.offline_fallback_only:
        geojson = build_offline_synthetic_grid(*bbox)
    else:
        print(f"[power-grid] Querying Overpass API for bbox={bbox} ...", flush=True)
        raw, info = fetch_overpass(*bbox, timeout=args.timeout)
        if raw is not None and len(raw.get("elements", [])) > 0:
            geojson = overpass_to_geojson(raw, info)
            print(f"[power-grid] Overpass SUCCESS from {info} ({len(geojson['features'])} features)", flush=True)
        else:
            print(f"[power-grid] Overpass unavailable ({info}); generating deterministic offline grid fallback.", flush=True)
            geojson = build_offline_synthetic_grid(*bbox)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(geojson, ensure_ascii=False, indent=2), encoding="utf-8")

    pmtiles_path = Path(args.pmtiles)
    write_pmtiles_v3_geojson_container(geojson, pmtiles_path, bbox)

    stats = summarize(geojson)
    stats["geojson_bytes"] = out_path.stat().st_size
    stats["pmtiles_bytes"] = pmtiles_path.stat().st_size
    print(json.dumps(stats, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

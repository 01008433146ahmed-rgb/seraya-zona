#!/usr/bin/env python3
# ═══════════════════════════════════════════════════════════════════════════
# GREY ZONE 2026 (СЕРАЯ ЗОНА) — Studio Unit Portrait Processor (Stage 2.6v)
# Reads 9 studio source portraits from `assets/ui/portraits_raw/<id>.jpg`,
# strips outer corner zones, applies horizontal mirror to `supply_truck`
# (so it faces left, opposite `ew`), applies tight per-class 1:1 crops,
# unifies dark studio exposure & edge vignette, downscales via Lanczos to
# 160x160 PNG with crisp UnsharpMask into `assets/ui/portraits/<id>.png`,
# and optionally writes a 1:1 1080p/720p 14-slot HUD strip check sheet.
#
# Usage:
#   python scripts/process_unit_portraits.py [--strip-check <path>]
# ═══════════════════════════════════════════════════════════════════════════

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets" / "ui" / "portraits_raw"
OUT_DIR = ROOT / "assets" / "ui" / "portraits"
OUT_SIZE = 160

# Exact 9 required portrait IDs and tailored studio parameters:
# crop = (x0, y0, x1, y1) in normalized [0..1] coordinates AFTER optional horizontal flip.
# Every box is a strict 1:1 square so aspect ratio is 100% preserved.
PORTRAIT_SPECS: dict[str, dict] = {
    "ass": {
        "flip_lr": False,
        # Tight chest-up crop emphasizing black helmet, tactical goggles, shoulders & scoped AK
        "crop": (0.195, 0.030, 0.775, 0.610),
        "gamma": 0.96,
        "gain": 1.04,
        "vig": 0.40,
    },
    "inf": {
        "flip_lr": False,
        # Tight chest-up crop emphasizing green helmet, open face, shoulders, vest & backpack
        "crop": (0.205, 0.024, 0.785, 0.604),
        "gamma": 0.98,
        "gain": 1.02,
        "vig": 0.40,
    },
    "tnk": {
        "flip_lr": False,
        # Tight crop framing full MBT hull + tracks + full 125mm gun barrel without clipping muzzle
        "crop": (0.015, 0.030, 0.975, 0.990),
        "gamma": 0.96,
        "gain": 1.05,
        "vig": 0.42,
    },
    "apc": {
        "flip_lr": False,
        # Tight crop on 8x8 BTR hull, roadwheels & 30mm BPPU turret
        "crop": (0.035, 0.080, 0.945, 0.990),
        "gamma": 0.96,
        "gain": 1.05,
        "vig": 0.40,
    },
    "mor": {
        "flip_lr": False,
        # Tight crop on 82mm mortar barrel, bipod, baseplate & kneeling crewman (trims dusty bottom/edges)
        "crop": (0.120, 0.068, 0.930, 0.878),
        "gamma": 1.04,
        "gain": 0.97,
        "vig": 0.48,
    },
    "fpv": {
        "flip_lr": False,
        # Tight crop on diagonal quadcopter silhouette + underslung optical/IR gimbal camera
        "crop": (0.022, 0.055, 0.967, 1.000),
        "gamma": 0.94,
        "gain": 1.08,
        "vig": 0.38,
    },
    "fpv_fiber": {
        "flip_lr": False,
        # Tight crop emphasizing prominent cylindrical fiber-optic spool & quadcopter frame
        "crop": (0.028, 0.030, 0.958, 0.960),
        "gamma": 0.96,
        "gain": 1.05,
        "vig": 0.42,
    },
    "ew": {
        "flip_lr": False,
        # Tight crop on EW truck + tall antenna mast (y0=0.004 keeps 100% of top mast tip unclipped!)
        "crop": (0.032, 0.004, 0.962, 0.934),
        "gamma": 0.95,
        "gain": 1.06,
        "vig": 0.40,
    },
    "supply_truck": {
        "flip_lr": True,  # Mandatory mirror so truck faces LEFT, contrasting adjacent right-facing EW!
        # Tight crop on left-facing cab + ribbed canvas canopy
        "crop": (0.045, 0.085, 0.955, 0.995),
        "gamma": 0.97,
        "gain": 1.03,
        "vig": 0.40,
    },
}

# Exact 14-slot Bakhmut HUD strip order for 1:1 visual inspection
STRIP_14_ORDER = [
    "ass", "ass", "ass",
    "inf", "inf",
    "tnk", "tnk",
    "apc",
    "mor", "mor",
    "fpv",
    "fpv_fiber",
    "ew",
    "supply_truck",
]


def clean_raw_outer_corners(im: Image.Image) -> Image.Image:
    """Guarantee zero corner badge/watermark artifacts in bottom corners before flip/crop."""
    w, h = im.size
    px = im.load()
    # Sample clean dark studio backdrop just inboard of bottom-right & bottom-left corners
    ref_br = px[int(w * 0.86), int(h * 0.88)]
    ref_bl = px[int(w * 0.14), int(h * 0.88)]
    x_thr = int(w * 0.905)
    y_thr = int(h * 0.905)
    span = max(1, w - x_thr)
    for y in range(y_thr, h):
        ty = (y - y_thr) / span
        for x in range(x_thr, w):
            tx = (x - x_thr) / span
            t = min(1.0, math.hypot(tx, ty) * 1.15)
            r, g, b = px[x, y]
            px[x, y] = (
                int(r * (1 - t) + ref_br[0] * t),
                int(g * (1 - t) + ref_br[1] * t),
                int(b * (1 - t) + ref_br[2] * t),
            )
        for x in range(0, w - x_thr):
            tx = ((w - x_thr) - x) / span
            t = min(1.0, math.hypot(tx, ty) * 1.15)
            r, g, b = px[x, y]
            px[x, y] = (
                int(r * (1 - t) + ref_bl[0] * t),
                int(g * (1 - t) + ref_bl[1] * t),
                int(b * (1 - t) + ref_bl[2] * t),
            )
    return im


def tone_and_vignette_160(im: Image.Image, gamma: float, gain: float, vig_strength: float) -> tuple[Image.Image, dict]:
    """Unify dark tactical exposure, prevent crushed blacks/blown greys, and blend edge vignette into HUD."""
    out = im.copy()
    px = out.load()
    bg_dark = (14.0, 18.0, 23.0)  # Matches #11161c dark-graphite HUD card surface

    lum_sum = 0.0
    lum_sq = 0.0

    for y in range(OUT_SIZE):
        ny = (y / (OUT_SIZE - 1)) * 2.0 - 1.0
        for x in range(OUT_SIZE):
            nx = (x / (OUT_SIZE - 1)) * 2.0 - 1.0
            r, g, b = px[x, y]

            # Normalized tone curve + soft highlight rolloff + slight black-floor lift
            rf = ((r / 255.0) ** gamma) * gain
            gf = ((g / 255.0) ** gamma) * gain
            bf = ((b / 255.0) ** gamma) * gain

            # Soft shoulder above 0.82 so bright studio haze never blows out
            def shoulder(v: float) -> float:
                v = max(0.0, v)
                if v > 0.82:
                    v = 0.82 + 0.18 * math.tanh((v - 0.82) / 0.18)
                return min(1.0, v)

            rf = shoulder(rf) * 247.0 + 5.0
            gf = shoulder(gf) * 247.0 + 6.0
            bf = shoulder(bf) * 247.0 + 8.0

            # Smooth super-elliptical edge & corner vignette so all 9 tiles seat seamlessly in dark HUD
            d_edge = max(abs(nx), abs(ny))
            d_rad = math.hypot(nx, ny) / math.sqrt(2.0)
            edge_t = max(0.0, (d_edge - 0.66) / 0.34) ** 1.75
            rad_t = max(0.0, (d_rad - 0.54) / 0.46) ** 1.65
            vt = min(0.88, vig_strength * (0.55 * edge_t + 0.65 * rad_t))

            # Stronger bottom-edge grounding on bright ground floors (e.g. mortar dirt)
            if ny > 0.68:
                bot_t = ((ny - 0.68) / 0.32) ** 1.6 * (vig_strength * 0.55)
                vt = min(0.90, vt + bot_t)

            ri = int(max(0, min(255, round(rf * (1.0 - vt) + bg_dark[0] * vt))))
            gi = int(max(0, min(255, round(gf * (1.0 - vt) + bg_dark[1] * vt))))
            bi = int(max(0, min(255, round(bf * (1.0 - vt) + bg_dark[2] * vt))))
            px[x, y] = (ri, gi, bi)

    # Crisp subtle unsharp mask tuned for 50-68 px HUD display
    out = out.filter(ImageFilter.UnsharpMask(radius=1.0, percent=82, threshold=2))

    # Measure final stats
    fpx = out.load()
    for y in range(OUT_SIZE):
        for x in range(OUT_SIZE):
            r, g, b = fpx[x, y]
            lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
            lum_sum += lum
            lum_sq += lum * lum

    n = OUT_SIZE * OUT_SIZE
    mean_lum = lum_sum / n
    std_lum = math.sqrt(max(0.0, lum_sq / n - mean_lum * mean_lum))
    return out, {
        "meanLuma": round(mean_lum, 1),
        "stdLuma": round(std_lum, 1),
    }


def build_strip_check(processed: dict[str, Image.Image], out_path: Path) -> None:
    """Render 9x 160x160 portraits + 1:1 14-slot 1080p (66x66) & 720p (50x50) HUD strips."""
    w_sheet = 1580
    h_sheet = 420
    sheet = Image.new("RGB", (w_sheet, h_sheet), (11, 14, 19))
    draw = ImageDraw.Draw(sheet)

    # Row 1: 9 unique 160x160 portraits
    ids9 = list(PORTRAIT_SPECS.keys())
    x_cur = 16
    for pid in ids9:
        im = processed[pid]
        draw.text((x_cur + 4, 10), pid.upper(), fill=(235, 185, 84))
        sheet.paste(im, (x_cur, 28))
        draw.rectangle([x_cur, 28, x_cur + 159, 28 + 159], outline=(78, 92, 108), width=1)
        x_cur += 172

    # Row 2: Exact 14-slot 1080p strip (66x66 px, gap=5 px, Card #2 active #F0B43C)
    draw.text((16, 204), "1080p HUD STRIP 1:1 (14 x 66x66 px, gap 5px; #2 active, #14 supply_truck flipped left):", fill=(180, 192, 206))
    sx = 16
    sy = 224
    for idx, pid in enumerate(STRIP_14_ORDER):
        card = processed[pid].resize((66, 66), Image.Resampling.LANCZOS)
        sheet.paste(card, (sx, sy))
        if idx == 1:
            draw.rectangle([sx, sy, sx + 65, sy + 65], outline=(240, 180, 60), width=2)
        else:
            draw.rectangle([sx, sy, sx + 65, sy + 65], outline=(74, 86, 102), width=1)
        sx += 66 + 5

    # Row 3: Exact 14-slot 720p strip (50x50 px, gap=4 px, Card #2 active #F0B43C)
    draw.text((16, 308), "720p HUD STRIP 1:1 (14 x 50x50 px, gap 4px):", fill=(180, 192, 206))
    sx = 16
    sy = 328
    for idx, pid in enumerate(STRIP_14_ORDER):
        card = processed[pid].resize((50, 50), Image.Resampling.LANCZOS)
        sheet.paste(card, (sx, sy))
        if idx == 1:
            draw.rectangle([sx, sy, sx + 49, sy + 49], outline=(240, 180, 60), width=2)
        else:
            draw.rectangle([sx, sy, sx + 49, sy + 49], outline=(74, 86, 102), width=1)
        sx += 50 + 4

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG", optimize=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--strip-check", type=str, default="")
    args = parser.parse_args()

    missing = []
    for pid in PORTRAIT_SPECS:
        src_jpg = RAW_DIR / f"{pid}.jpg"
        src_jpeg = RAW_DIR / f"{pid}.jpeg"
        src_png = RAW_DIR / f"{pid}.png"
        if not (src_jpg.exists() or src_jpeg.exists() or src_png.exists()):
            missing.append(f"{pid}.jpg")
    if missing:
        raise FileNotFoundError(f"Missing required raw portrait sources in {RAW_DIR}: {', '.join(missing)}")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    processed: dict[str, Image.Image] = {}
    report = []

    for pid, spec in PORTRAIT_SPECS.items():
        src_path = next(
            p for p in (RAW_DIR / f"{pid}.jpg", RAW_DIR / f"{pid}.jpeg", RAW_DIR / f"{pid}.png") if p.exists()
        )
        raw_im = Image.open(src_path).convert("RGB")
        rw, rh = raw_im.size
        raw_im = clean_raw_outer_corners(raw_im)
        if spec["flip_lr"]:
            raw_im = raw_im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)

        x0n, y0n, x1n, y1n = spec["crop"]
        box = (
            int(round(x0n * rw)),
            int(round(y0n * rh)),
            int(round(x1n * rw)),
            int(round(y1n * rh)),
        )
        cropped = raw_im.crop(box)
        resized = cropped.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)
        final_im, stats = tone_and_vignette_160(resized, spec["gamma"], spec["gain"], spec["vig"])

        out_file = OUT_DIR / f"{pid}.png"
        final_im.save(out_file, format="PNG", optimize=True)
        size_bytes = out_file.stat().st_size

        processed[pid] = final_im
        report.append({
            "id": pid,
            "file": f"assets/ui/portraits/{pid}.png",
            "sourceSize": f"{rw}x{rh}",
            "cropNorm": list(spec["crop"]),
            "flippedLeftRight": bool(spec["flip_lr"]),
            "outputSize": f"{OUT_SIZE}x{OUT_SIZE}",
            "bytes": size_bytes,
            "kb": round(size_bytes / 1024.0, 1),
            **stats,
        })

    if args.strip_check:
        build_strip_check(processed, Path(args.strip_check).resolve())

    print(json.dumps({
        "ok": True,
        "count": len(report),
        "stripCheck": args.strip_check or None,
        "portraits": report,
    }, indent=2))


if __name__ == "__main__":
    main()

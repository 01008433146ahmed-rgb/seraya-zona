#!/usr/bin/env python3
# ═══════════════════════════════════════════════════════════════════════════
# GREY ZONE 2026 (СЕРАЯ ЗОНА) — Studio HQ Support Icon Processor (Stage 2.6g)
# Reads 3 studio source images from `assets/ui/support_raw/{recon,artillery,missile}.*`,
# cleans bottom-right corner zone against watermark artifacts, applies tight
# per-icon 1:1 square crops preserving wingtips/optic glint (recon), elevated
# barrel + upper-right muzzle flash (artillery), and nose cone + lower-left
# rocket plume (missile), aligns dark-steel studio exposure & edge vignette
# with `assets/ui/portraits/*.png`, downscales via Lanczos to 160x160 PNG with
# crisp UnsharpMask tuned for 33-42 px into `assets/ui/support/<id>.png`,
# and optionally writes a 1:1 1080p/720p HUD support panel check sheet.
#
# Usage:
#   python scripts/process_support_icons.py [--check-sheet <path>]
# ═══════════════════════════════════════════════════════════════════════════

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageOps

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "assets" / "ui" / "support_raw"
OUT_DIR = ROOT / "assets" / "ui" / "support"
PORTRAITS_DIR = ROOT / "assets" / "ui" / "portraits"
OUT_SIZE = 160

# Exact 3 required HQ support icon IDs and tailored studio parameters.
# Every crop = (x0, y0, x1, y1) is a strict 1:1 square (x1 - x0 == y1 - y0).
SUPPORT_SPECS: dict[str, dict] = {
    "recon": {
        # Tight 1:1 crop on winged UAV ("РАССВЕТ") preserving both wingtips & bright cyan optic glint
        "crop": (0.048, 0.015, 0.963, 0.930),
        "gamma": 0.90,
        "gain": 1.16,
        "vig": 0.36,
        "protect_zone": "none",
    },
    "artillery": {
        # Tight 1:1 crop on 152mm SPG hull, elevated barrel & incandescent upper-right muzzle flash
        "crop": (0.045, 0.000, 0.985, 0.940),
        "gamma": 0.94,
        "gain": 1.09,
        "vig": 0.38,
        "protect_zone": "upper_right",
    },
    "missile": {
        # Tight 1:1 diagonal crop on tactical missile body, nose cone & glowing lower-left engine plume
        "crop": (0.058, 0.068, 0.923, 0.933),
        "gamma": 0.96,
        "gain": 1.04,
        "vig": 0.38,
        "protect_zone": "lower_left",
    },
}


def find_raw_source(icon_id: str) -> Path:
    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        cand = RAW_DIR / f"{icon_id}{ext}"
        if cand.is_file():
            return cand
    matches = [
        p for p in RAW_DIR.glob(f"{icon_id}.*")
        if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}
    ]
    if matches:
        return matches[0]
    raise FileNotFoundError(f"Missing raw support source for '{icon_id}' in {RAW_DIR}")


def clean_raw_bottom_right(im: Image.Image) -> Image.Image:
    """Guarantee zero corner badge/watermark artifacts in bottom-right corner before crop."""
    w, h = im.size
    px = im.load()
    ref_br = px[int(w * 0.86), int(h * 0.88)]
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
                int(r * (1.0 - t) + ref_br[0] * t),
                int(g * (1.0 - t) + ref_br[1] * t),
                int(b * (1.0 - t) + ref_br[2] * t),
            )
    return im


def tone_and_vignette_160(
    im: Image.Image,
    gamma: float,
    gain: float,
    vig_strength: float,
    protect_zone: str = "none",
) -> tuple[Image.Image, dict]:
    """Unify dark-steel studio exposure with unit portraits while keeping flashes/plumes vivid."""
    out = im.copy()
    px = out.load()
    bg_dark = (14.0, 18.0, 23.0)  # Matches #10141a / #11161c dark-graphite HUD surface

    def shoulder(v: float) -> float:
        v = max(0.0, v)
        if v > 0.84:
            v = 0.84 + 0.16 * math.tanh((v - 0.84) / 0.16)
        return min(1.0, v)

    for y in range(OUT_SIZE):
        ny = (y / (OUT_SIZE - 1)) * 2.0 - 1.0
        for x in range(OUT_SIZE):
            nx = (x / (OUT_SIZE - 1)) * 2.0 - 1.0
            r, g, b = px[x, y]

            rf = ((r / 255.0) ** gamma) * gain
            gf = ((g / 255.0) ** gamma) * gain
            bf = ((b / 255.0) ** gamma) * gain

            rf = shoulder(rf) * 247.0 + 6.0
            gf = shoulder(gf) * 247.0 + 7.0
            bf = shoulder(bf) * 247.0 + 9.0

            d_edge = max(abs(nx), abs(ny))
            d_rad = math.hypot(nx, ny) / math.sqrt(2.0)
            edge_t = max(0.0, (d_edge - 0.68) / 0.32) ** 1.75
            rad_t = max(0.0, (d_rad - 0.56) / 0.44) ** 1.65
            vt = min(0.86, vig_strength * (0.55 * edge_t + 0.65 * rad_t))

            # Grounding on lower floor (disabled on missile's lower-left rocket plume)
            if ny > 0.70 and protect_zone != "lower_left":
                bot_t = ((ny - 0.70) / 0.30) ** 1.6 * (vig_strength * 0.45)
                vt = min(0.88, vt + bot_t)

            # Keep SPG upper-right muzzle flash and missile lower-left plume incandescent
            hot_lum = max(rf, gf) / 255.0
            if protect_zone == "upper_right" and nx > 0.25 and ny < -0.25:
                corner_f = min(1.0, ((nx - 0.25) / 0.55) * ((-ny - 0.25) / 0.55))
                vt *= max(0.08, 1.0 - corner_f * (0.55 + 0.40 * hot_lum))
            elif protect_zone == "lower_left" and nx < -0.18 and ny > 0.18:
                corner_f = min(1.0, ((-nx - 0.18) / 0.60) * ((ny - 0.18) / 0.60))
                vt *= max(0.10, 1.0 - corner_f * (0.55 + 0.40 * hot_lum))

            ri = int(max(0, min(255, round(rf * (1.0 - vt) + bg_dark[0] * vt))))
            gi = int(max(0, min(255, round(gf * (1.0 - vt) + bg_dark[1] * vt))))
            bi = int(max(0, min(255, round(bf * (1.0 - vt) + bg_dark[2] * vt))))
            px[x, y] = (ri, gi, bi)

    # Crisp micro-contrast UnsharpMask tuned for 33-42 px HUD thumbnails
    out = out.filter(ImageFilter.UnsharpMask(radius=0.95, percent=92, threshold=2))

    lum_sum = 0.0
    lum_sq = 0.0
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


def simulate_dimmed(im: Image.Image, gray_mix: float = 0.52, bright: float = 0.76) -> Image.Image:
    """Simulate CSS `filter: grayscale(0.52) brightness(0.76)` for cooldown/unavailable preview."""
    g = ImageOps.grayscale(im).convert("RGB")
    mixed = Image.blend(im, g, gray_mix)
    return ImageEnhance.Brightness(mixed).enhance(bright)


def build_check_sheet(processed: dict[str, Image.Image], out_path: Path) -> None:
    """Render 160x160 icons + side-by-side portrait tone comparison + 1:1 1080p & 720p states."""
    w_sheet = 1180
    h_sheet = 450
    sheet = Image.new("RGB", (w_sheet, h_sheet), (11, 14, 19))
    draw = ImageDraw.Draw(sheet)

    # Row 1 Left: 3 processed 160x160 support icons
    draw.text((16, 10), "SUPPORT ICONS 160x160 (RECON / ARTILLERY / MISSILE):", fill=(240, 180, 60))
    x_cur = 16
    for sid in ("recon", "artillery", "missile"):
        im = processed[sid]
        draw.text((x_cur + 4, 28), sid.upper(), fill=(214, 222, 232))
        sheet.paste(im, (x_cur, 46))
        draw.rectangle([x_cur, 46, x_cur + 159, 46 + 159], outline=(84, 98, 114), width=1)
        x_cur += 174

    # Row 1 Right: 3 existing unit portraits for direct dark-steel tone comparison
    draw.text((580, 10), "UNIT PORTRAIT TONE REFERENCE (ASS / TNK / FPV):", fill=(156, 170, 186))
    rx = 580
    for pid in ("ass", "tnk", "fpv"):
        pf = PORTRAITS_DIR / f"{pid}.png"
        if pf.is_file():
            pim = Image.open(pf).convert("RGB")
            draw.text((rx + 4, 28), pid.upper(), fill=(156, 170, 186))
            sheet.paste(pim, (rx, 46))
            draw.rectangle([rx, 46, rx + 159, 46 + 159], outline=(64, 76, 90), width=1)
        rx += 174

    # Row 2: 1:1 1080p (41x41 px) Start State vs All-Ready State
    draw.text((16, 226), "1080p 1:1 (41x41 px) — START STATE:", fill=(200, 210, 222))
    labels = [
        ("recon", "RASSVET  4/4", True),
        ("artillery", "ARTILLERY  2t", False),
        ("missile", "MISSILE  3t", False),
    ]
    sy = 248
    for idx, (sid, txt, is_ready) in enumerate(labels):
        by = sy + idx * 54
        bx = 16
        bw, bh = 248, 48
        bg = (38, 28, 12) if is_ready else (18, 22, 29)
        bdr = (240, 180, 60) if is_ready else (88, 99, 114)
        draw.rectangle([bx, by, bx + bw, by + bh], fill=bg, outline=bdr, width=1)
        src_im = processed[sid] if is_ready else simulate_dimmed(processed[sid])
        th = src_im.resize((41, 41), Image.Resampling.LANCZOS)
        sheet.paste(th, (bx + 4, by + 4))
        tbdr = (240, 180, 60) if is_ready else (74, 86, 100)
        draw.rectangle([bx + 4, by + 4, bx + 44, by + 44], outline=tbdr, width=1)
        tcol = (255, 243, 201) if is_ready else (184, 193, 204)
        draw.text((bx + 54, by + 17), txt, fill=tcol)

    draw.text((310, 226), "1080p 1:1 (41x41 px) — ALL READY:", fill=(200, 210, 222))
    for idx, (sid, txt, _) in enumerate(labels):
        by = sy + idx * 54
        bx = 310
        bw, bh = 248, 48
        draw.rectangle([bx, by, bx + bw, by + bh], fill=(24, 30, 38), outline=(240, 180, 60), width=1)
        th = processed[sid].resize((41, 41), Image.Resampling.LANCZOS)
        sheet.paste(th, (bx + 4, by + 4))
        draw.rectangle([bx + 4, by + 4, bx + 44, by + 44], outline=(240, 180, 60), width=1)
        draw.text((bx + 54, by + 17), txt.split()[0] + "  READY", fill=(245, 247, 250))

    # Row 2 Right: 1:1 720p (33x33 px) Start State & All-Ready State
    draw.text((610, 226), "720p 1:1 (33x33 px) — START STATE:", fill=(200, 210, 222))
    for idx, (sid, txt, is_ready) in enumerate(labels):
        by = sy + idx * 45
        bx = 610
        bw, bh = 210, 40
        bg = (38, 28, 12) if is_ready else (18, 22, 29)
        bdr = (240, 180, 60) if is_ready else (88, 99, 114)
        draw.rectangle([bx, by, bx + bw, by + bh], fill=bg, outline=bdr, width=1)
        src_im = processed[sid] if is_ready else simulate_dimmed(processed[sid])
        th = src_im.resize((33, 33), Image.Resampling.LANCZOS)
        sheet.paste(th, (bx + 3, by + 3))
        tbdr = (240, 180, 60) if is_ready else (74, 86, 100)
        draw.rectangle([bx + 3, by + 3, bx + 35, by + 35], outline=tbdr, width=1)
        tcol = (255, 243, 201) if is_ready else (184, 193, 204)
        draw.text((bx + 44, by + 13), txt, fill=tcol)

    draw.text((855, 226), "720p 1:1 (33x33 px) — ALL READY:", fill=(200, 210, 222))
    for idx, (sid, txt, _) in enumerate(labels):
        by = sy + idx * 45
        bx = 855
        bw, bh = 210, 40
        draw.rectangle([bx, by, bx + bw, by + bh], fill=(24, 30, 38), outline=(240, 180, 60), width=1)
        th = processed[sid].resize((33, 33), Image.Resampling.LANCZOS)
        sheet.paste(th, (bx + 3, by + 3))
        draw.rectangle([bx + 3, by + 3, bx + 35, by + 35], outline=(240, 180, 60), width=1)
        draw.text((bx + 44, by + 13), txt.split()[0] + "  READY", fill=(245, 247, 250))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG", optimize=True)


def main() -> None:
    parser = argparse.ArgumentParser(description="Process 3 studio HQ support icons for GREY ZONE 2026 HUD.")
    parser.add_argument("--check-sheet", type=str, default="", help="Optional output path for 1:1 1080p/720p check sheet PNG.")
    args = parser.parse_args()

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    processed: dict[str, Image.Image] = {}
    report: list[dict] = []

    for sid, spec in SUPPORT_SPECS.items():
        src_path = find_raw_source(sid)
        im = Image.open(src_path).convert("RGB")
        im = clean_raw_bottom_right(im)

        w, h = im.size
        x0f, y0f, x1f, y1f = spec["crop"]
        side_f = round(x1f - x0f, 6)
        side_h = round(y1f - y0f, 6)
        if abs(side_f - side_h) > 1e-5:
            raise ValueError(f"Non-square crop for {sid}: width={side_f} vs height={side_h}")

        side_px = int(round(side_f * min(w, h)))
        x0 = max(0, min(w - side_px, int(round(x0f * w))))
        y0 = max(0, min(h - side_px, int(round(y0f * h))))
        cropped = im.crop((x0, y0, x0 + side_px, y0 + side_px))

        resized = cropped.resize((OUT_SIZE, OUT_SIZE), Image.Resampling.LANCZOS)
        final_im, stats = tone_and_vignette_160(
            resized,
            gamma=spec["gamma"],
            gain=spec["gain"],
            vig_strength=spec["vig"],
            protect_zone=spec.get("protect_zone", "none"),
        )

        dst_path = OUT_DIR / f"{sid}.png"
        final_im.save(dst_path, format="PNG", optimize=True)
        size_bytes = dst_path.stat().st_size

        processed[sid] = final_im
        report.append({
            "id": sid,
            "source": src_path.name,
            "size": f"{OUT_SIZE}x{OUT_SIZE}",
            "bytes": size_bytes,
            "kb": round(size_bytes / 1024.0, 1),
            **stats,
        })

    if args.check_sheet:
        build_check_sheet(processed, Path(args.check_sheet))

    lumas = [r["meanLuma"] for r in report]
    print(json.dumps({
        "ok": True,
        "count": len(report),
        "lumaMin": min(lumas),
        "lumaMax": max(lumas),
        "totalKb": round(sum(r["bytes"] for r in report) / 1024.0, 1),
        "icons": report,
    }, indent=2))


if __name__ == "__main__":
    main()

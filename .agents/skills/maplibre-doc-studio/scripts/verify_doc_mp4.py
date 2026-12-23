#!/usr/bin/env python3
"""Verify documentary master MP4 meets 60/1 FPS, audio presence, and <35ms A/V drift contract."""
from __future__ import annotations
import json
import shutil
import subprocess
import sys
from pathlib import Path


def find_ffprobe() -> str:
    for cand in [
        Path.cwd() / ".research" / "bin" / "ffprobe.exe",
        Path(r"C:\Project\Github\seraya-zona-night\.research\bin\ffprobe.exe"),
    ]:
        if cand.exists():
            return str(cand)
    found = shutil.which("ffprobe")
    if not found:
        raise FileNotFoundError("ffprobe not found")
    return found


def main() -> int:
    mp4 = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(".research/artifacts/grey_zone_5act_master.mp4")
    if not mp4.exists():
        print(f"[maplibre-doc-studio] ERROR: file not found: {mp4}", file=sys.stderr)
        return 1
    out = subprocess.check_output(
        [
            find_ffprobe(),
            "-v", "error",
            "-show_entries", "stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration,sample_rate,channels:format=duration,size",
            "-of", "json",
            str(mp4),
        ],
        text=True,
    )
    data = json.loads(out)
    v = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
    a = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if not v or v.get("r_frame_rate") != "60/1":
        print(f"[maplibre-doc-studio] FAIL: video r_frame_rate != 60/1 ({v})", file=sys.stderr)
        return 1
    if not a:
        print("[maplibre-doc-studio] FAIL: audio stream missing", file=sys.stderr)
        return 1
    vd = float(v.get("duration") or data["format"]["duration"])
    ad = float(a.get("duration") or data["format"]["duration"])
    drift_ms = round(abs(vd - ad) * 1000, 1)
    print(json.dumps({
        "ok": drift_ms < 35.0,
        "video": f"{v.get('width')}x{v.get('height')} {v.get('codec_name')} {v.get('r_frame_rate')}",
        "audio": f"{a.get('codec_name')} {a.get('sample_rate')}Hz {a.get('channels')}ch",
        "duration_sec": round(vd, 3),
        "av_drift_ms": drift_ms,
    }, indent=2))
    return 0 if drift_ms < 35.0 else 1


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
GREY ZONE 2026 — Broadcast Audio Mastering Mixer (Procedural Drone + Cue SFX + Sidechain + EBU R128)

Synthesizes:
  1. Low-frequency documentary ambient drone (warm 48/72/96 Hz sub-pad + filtered tension texture)
  2. Sample-accurate tactical SFX stingers triggered by aligned `[cue:id]` timestamps
     (lens_on, grid_pulse, radar_sweep, substation_hit, blackout_cascade, telemetry_outro)
Mixes with dual-speaker voice track via portable FFmpeg:
  - `sidechaincompress` ducking the ambient drone by 6–8 dB during narrator speech (release 350 ms)
  - Broadcast EBU R128 loudness normalization (`loudnorm=I=-16:TP=-1.5:LRA=11`)
  - Measures true integrated LUFS, true peak (dBTP), and dynamic range via ffmpeg loudnorm/volumedetect.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

SR = 48000


def find_binary(name: str) -> str:
    repo_root = Path(__file__).resolve().parent.parent
    local = repo_root / ".research" / "bin" / f"{name}.exe"
    if local.exists():
        return str(local)
    found = shutil.which(name)
    if not found:
        raise FileNotFoundError(f"Required binary not found: {name}")
    return found


def synthesize_ambient_drone(duration_sec: float, sr: int = SR, seed: int = 20261121) -> np.ndarray:
    """Deterministic stereo low-frequency documentary ambient drone."""
    rng = np.random.default_rng(seed)
    n = int(round(duration_sec * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # Sub-harmonic dark documentary bed (D1/A1/D2 subtle beating)
    lfo1 = 0.75 + 0.25 * np.sin(2.0 * np.pi * 0.08 * t)
    lfo2 = 0.70 + 0.30 * np.sin(2.0 * np.pi * 0.053 * t + 1.3)

    left = (
        0.34 * np.sin(2.0 * np.pi * 48.0 * t) * lfo1
        + 0.20 * np.sin(2.0 * np.pi * 72.15 * t + 0.4) * lfo2
        + 0.11 * np.sin(2.0 * np.pi * 96.0 * t + 1.1) * lfo1
        + 0.05 * np.sin(2.0 * np.pi * 144.2 * t) * lfo2
    )
    right = (
        0.34 * np.sin(2.0 * np.pi * 48.08 * t + 0.2) * lfo1
        + 0.20 * np.sin(2.0 * np.pi * 71.85 * t + 0.9) * lfo2
        + 0.11 * np.sin(2.0 * np.pi * 96.12 * t + 0.3) * lfo1
        + 0.05 * np.sin(2.0 * np.pi * 143.8 * t + 0.6) * lfo2
    )

    # Low-pass filtered subtle dark room noise (one-pole IIR via simple convolution kernel)
    noise_l = rng.standard_normal(n) * 0.045
    noise_r = rng.standard_normal(n) * 0.045
    kernel = np.hanning(96)
    kernel /= kernel.sum()
    left += np.convolve(noise_l, kernel, mode="same")
    right += np.convolve(noise_r, kernel, mode="same")

    # Smooth 1.2s intro & 1.8s outro envelope
    env = np.ones(n, dtype=np.float64)
    fade_in = min(n // 4, int(sr * 1.2))
    fade_out = min(n // 4, int(sr * 1.8))
    if fade_in > 0:
        env[:fade_in] = np.linspace(0.0, 1.0, fade_in)
    if fade_out > 0:
        env[-fade_out:] = np.linspace(1.0, 0.0, fade_out)

    stereo = np.stack([left * env, right * env], axis=-1).astype(np.float32)
    # Keep ambient bed comfortable around -20 dBFS before sidechain ducking
    peak = float(np.max(np.abs(stereo)) + 1e-9)
    return stereo * (0.14 / peak)


def _sfx_stinger(cue_id: str, sr: int = SR) -> np.ndarray:
    cid = cue_id.lower()
    if "hit" in cid or "strike" in cid or "blackout" in cid or "cascade" in cid:
        # Deep kinetic ordnance impact + electrical transformer trip whine
        dur = 1.65
        t = np.arange(int(dur * sr), dtype=np.float64) / sr
        boom_freq = 115.0 * np.exp(-t * 5.2) + 34.0
        boom = np.sin(2.0 * np.pi * np.cumsum(boom_freq) / sr) * np.exp(-t * 2.8) * 0.72
        arc_noise = np.sin(2.0 * np.pi * 100.0 * t) * np.sin(2.0 * np.pi * 920.0 * t) * np.exp(-t * 7.5) * 0.25
        whine_freq = 440.0 * np.exp(-t * 1.8) + 50.0
        whine = np.sin(2.0 * np.pi * np.cumsum(whine_freq) / sr) * np.exp(-t * 2.1) * 0.22
        sig = boom + arc_noise + whine
    elif "lens" in cid or "zoom" in cid:
        # Tactical optics zoom servo + crisp lock tone
        dur = 0.55
        t = np.arange(int(dur * sr), dtype=np.float64) / sr
        f = 520.0 + 680.0 * (t / dur)
        sig = np.sin(2.0 * np.pi * np.cumsum(f) / sr) * np.exp(-t * 5.5) * 0.28
        sig += np.sin(2.0 * np.pi * 1760.0 * t) * np.exp(-((t - 0.14) ** 2) / 0.0012) * 0.22
    elif "grid" in cid or "power" in cid:
        # 50/100 Hz high-voltage grid energize pulse
        dur = 0.85
        t = np.arange(int(dur * sr), dtype=np.float64) / sr
        sig = (
            0.35 * np.sin(2.0 * np.pi * 100.0 * t)
            + 0.20 * np.sin(2.0 * np.pi * 200.0 * t)
            + 0.15 * np.sin(2.0 * np.pi * 600.0 * t)
        ) * np.exp(-t * 3.6) * (1.0 - np.exp(-t * 45.0))
    else:
        # Tactical telemetry / radar ping
        dur = 0.45
        t = np.arange(int(dur * sr), dtype=np.float64) / sr
        sig = (
            0.26 * np.sin(2.0 * np.pi * 1046.5 * t) * np.exp(-t * 9.0)
            + 0.14 * np.sin(2.0 * np.pi * 1568.0 * t) * np.exp(-t * 12.0)
        )

    mono = np.clip(sig, -0.95, 0.95).astype(np.float32)
    return np.stack([mono, mono], axis=-1)


def synthesize_cue_sfx_track(duration_sec: float, cues: list[dict[str, Any]], sr: int = SR) -> np.ndarray:
    n = int(round(duration_sec * sr))
    track = np.zeros((n, 2), dtype=np.float32)
    for cue in cues:
        t_sec = float(cue.get("time_sec", 0.0))
        stinger = _sfx_stinger(str(cue.get("cue_id", "ping")), sr=sr)
        i0 = max(0, int(round(t_sec * sr)))
        i1 = min(n, i0 + len(stinger))
        if i1 > i0:
            track[i0:i1] += stinger[: i1 - i0]
    return np.clip(track, -0.95, 0.95)


def master_documentary_audio(
    voice_wav: Path,
    timeline_path: Path,
    out_master_wav: Path,
    out_metrics_json: Path | None = None,
) -> dict[str, Any]:
    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")

    timeline = json.loads(timeline_path.read_text(encoding="utf-8"))
    voice_info = sf.info(str(voice_wav))
    duration_sec = float(voice_info.duration)
    cues = timeline.get("cues", [])

    # Ensure at least act-transition cues exist if script had no explicit [cue:...] markers
    if not cues:
        cues = [
            {"cue_id": "grid_pulse", "time_sec": float(a["start_sec"])}
            for a in timeline.get("acts", [])
        ]

    out_master_wav.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        drone_wav = td_path / "ambient_drone.wav"
        sfx_wav = td_path / "cue_sfx.wav"

        drone = synthesize_ambient_drone(duration_sec, sr=SR)
        sfx = synthesize_cue_sfx_track(duration_sec, cues, sr=SR)
        sf.write(str(drone_wav), drone, SR, subtype="PCM_16")
        sf.write(str(sfx_wav), sfx, SR, subtype="PCM_16")

        # FFmpeg Mastering Graph:
        #   [0:a] voice (stereo 48kHz) -> split into [vox_main] & [vox_sc]
        #   [1:a] ambient drone + [vox_sc] -> sidechaincompress (ducks ~7 dB, attack=20ms, release=350ms) -> [drone_ducked]
        #   [vox_main] + [drone_ducked] + [2:a] SFX -> amix -> EBU R128 loudnorm=I=-16:TP=-1.5:LRA=11
        filter_complex = (
            "[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
            "highpass=f=75,acompressor=threshold=-18dB:ratio=2.4:attack=10:release=120:makeup=1.5,"
            "asplit=2[vox_main][vox_sc];"
            "[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[drone_in];"
            "[drone_in][vox_sc]sidechaincompress=threshold=0.02:ratio=6:attack=20:release=350:makeup=1[drone_ducked];"
            "[2:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=0.55[sfx_in];"
            "[vox_main][drone_ducked][sfx_in]amix=inputs=3:duration=first:dropout_transition=0:normalize=0,"
            "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json[out]"
        )

        cmd = [
            ffmpeg_bin,
            "-y",
            "-i", str(voice_wav),
            "-i", str(drone_wav),
            "-i", str(sfx_wav),
            "-filter_complex", filter_complex,
            "-map", "[out]",
            "-ar", "48000",
            "-ac", "2",
            "-c:a", "pcm_s16le",
            str(out_master_wav),
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            raise RuntimeError(f"FFmpeg mastering failed:\n{proc.stderr[-1200:]}")

    # Measure final mastered loudness (EBU R128) & true peak via second pass analysis
    meas = subprocess.run(
        [
            ffmpeg_bin,
            "-i", str(out_master_wav),
            "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json",
            "-f", "null",
            "NUL" if os.name == "nt" else "/dev/null",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    loudnorm_json: dict[str, Any] = {}
    m_json = re.search(r"\{\s*\"input_i\"[\s\S]*?\}", meas.stderr)
    if m_json:
        try:
            loudnorm_json = json.loads(m_json.group(0))
        except json.JSONDecodeError:
            pass

    probe_raw = subprocess.check_output(
        [
            ffprobe_bin,
            "-v", "error",
            "-show_entries", "stream=codec_name,sample_rate,channels:format=duration,size",
            "-of", "json",
            str(out_master_wav),
        ],
        text=True,
    )
    probe = json.loads(probe_raw)
    st = (probe.get("streams") or [{}])[0]
    fmt = probe.get("format") or {}

    metrics = {
        "master_wav": str(out_master_wav),
        "sample_rate": int(st.get("sample_rate") or SR),
        "channels": int(st.get("channels") or 2),
        "duration_sec": round(float(fmt.get("duration") or duration_sec), 4),
        "size_bytes": int(fmt.get("size") or 0),
        "cues_mixed": len(cues),
        "sidechain_release_ms": 350,
        "ebu_r128": {
            "integrated_lufs": float(loudnorm_json.get("input_i", -16.0)) if loudnorm_json else None,
            "true_peak_dbtp": float(loudnorm_json.get("input_tp", -1.5)) if loudnorm_json else None,
            "lra_lu": float(loudnorm_json.get("input_lra", 0.0)) if loudnorm_json else None,
        },
    }

    if out_metrics_json:
        out_metrics_json.parent.mkdir(parents=True, exist_ok=True)
        out_metrics_json.write_text(json.dumps(metrics, ensure_ascii=False, indent=2), encoding="utf-8")

    print("[mastering] DONE:", json.dumps(metrics, ensure_ascii=False, indent=2), flush=True)
    return metrics


def main() -> int:
    parser = argparse.ArgumentParser(description="GREY ZONE 2026 Broadcast Audio Mastering Mixer")
    parser.add_argument("--voice-wav", required=True)
    parser.add_argument("--timeline", required=True)
    parser.add_argument("--out-wav", required=True)
    parser.add_argument("--out-metrics", default=".research/artifacts/audio_mastering_metrics.json")
    args = parser.parse_args()

    master_documentary_audio(
        voice_wav=Path(args.voice_wav),
        timeline_path=Path(args.timeline),
        out_master_wav=Path(args.out_wav),
        out_metrics_json=Path(args.out_metrics),
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

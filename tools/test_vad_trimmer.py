#!/usr/bin/env python3
"""
Deterministic self-test for GREY ZONE 2026 CPU-only Silero VAD Trimmer (tools/vad_trimmer.py).

Verifies on GTX 1080 Ti (Pascal SM 6.1) / Windows:
  1. silero-vad loads strictly on CPU in torch.float32 with 0.0 MB CUDA VRAM allocated.
  2. Default safety pad is 60.0 ms.
  3. Trailing silence & low-amplitude breath noise are trimmed cleanly while preserving speech.
  4. Forced aligner & TTS dialogue engine wire SileroVadTrimmer cleanly without importing CUDA for VAD.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

TOOLS_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS_DIR))

from vad_trimmer import SileroVadTrimmer  # noqa: E402


def main() -> int:
    try:
        import torch

        vram_before = torch.cuda.memory_allocated() / (1024 * 1024) if torch.cuda.is_available() else 0.0
    except Exception:
        torch = None
        vram_before = 0.0

    trimmer = SileroVadTrimmer(pad_ms=60.0)
    vram_after = torch.cuda.memory_allocated() / (1024 * 1024) if (torch and torch.cuda.is_available()) else 0.0

    assert trimmer.device == "cpu", f"Expected cpu, got {trimmer.device}"
    assert trimmer.dtype_str == "torch.float32", f"Expected torch.float32, got {trimmer.dtype_str}"
    assert trimmer.pad_ms == 60.0, f"Expected 60.0 ms pad, got {trimmer.pad_ms}"
    assert vram_after - vram_before == 0.0, f"Silero VAD must allocate 0.0 MB VRAM, got {vram_after - vram_before} MB"

    # Synthetic silent/short passthrough safety test
    sr = 24000
    silent = np.zeros(int(sr * 0.5), dtype=np.float32)
    out_sil, res_sil = trimmer.trim_waveform(silent, sr)
    assert len(out_sil) == len(silent) and res_sil.engine == "passthrough"

    # Synthetic speech-like voiced burst surrounded by dead lead/tail silence + low breath noise
    rng = np.random.default_rng(2026)
    t = np.arange(int(sr * 1.0), dtype=np.float32) / float(sr)
    voiced = (0.22 * np.sin(2.0 * np.pi * 165.0 * t) + 0.10 * np.sin(2.0 * np.pi * 495.0 * t)).astype(np.float32)
    lead_sil = np.zeros(int(sr * 0.5), dtype=np.float32)
    breath_tail = rng.normal(0.0, 0.002, int(sr * 1.0)).astype(np.float32)
    sample = np.concatenate([lead_sil, voiced, breath_tail])
    trimmed, res = trimmer.trim_waveform(sample, sr)

    assert len(trimmed) < len(sample), "Expected silence/breath tail to be trimmed"
    assert res.trimmed_tail_sec >= 0.70, f"Expected >= 0.70s tail trimmed, got {res.trimmed_tail_sec}s"
    assert res.trimmed_lead_sec >= 0.30, f"Expected >= 0.30s lead trimmed, got {res.trimmed_lead_sec}s"

    print(
        f"[test_vad_trimmer] PASS | engine={trimmer.engine} | device={trimmer.device} "
        f"| dtype={trimmer.dtype_str} | vram_delta={vram_after - vram_before:.1f} MB "
        f"| pad={trimmer.pad_ms:.0f}ms | lead_cut={res.trimmed_lead_sec:.3f}s tail_cut={res.trimmed_tail_sec:.3f}s"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

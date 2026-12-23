#!/usr/bin/env python3
"""
GREY ZONE 2026 — CPU-Only Silero VAD Silence & Breath Trimmer (float32, 0 MB VRAM)

Hardware-safe contract for NVIDIA GTX 1080 Ti (11 GB VRAM, Pascal SM 6.1):
  - Runs STRICTLY on CPU in torch.float32 (0 MB GPU VRAM allocated — safe alongside Qwen3-TTS)
  - NEVER touches CUDA, NEVER uses torch.bfloat16 or flash-attn
  - Trims dead leading/trailing silence and post-speech breath artifacts from synthesized Russian
    utterances while retaining an exact safety pad (default 60 ms) prior to MMS_FA alignment.
  - Graceful deterministic RMS envelope fallback if silero-vad is unavailable.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass
class VadTrimResult:
    start_sample: int
    end_sample: int
    start_sec: float
    end_sec: float
    orig_dur_sec: float
    trimmed_dur_sec: float
    trimmed_lead_sec: float
    trimmed_tail_sec: float
    speech_segments: int
    engine: str  # "silero-vad-cpu" | "rms-fallback" | "passthrough"


def _resample_1d_cpu(wav: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr or len(wav) == 0:
        return np.asarray(wav, dtype=np.float32)
    n_out = max(1, int(round(len(wav) * (dst_sr / float(src_sr)))))
    x_old = np.linspace(0.0, 1.0, num=len(wav), endpoint=False, dtype=np.float64)
    x_new = np.linspace(0.0, 1.0, num=n_out, endpoint=False, dtype=np.float64)
    return np.interp(x_new, x_old, wav.astype(np.float64)).astype(np.float32)


def _rms_trim_bounds(wav: np.ndarray, sr: int, pad_ms: float) -> tuple[int, int]:
    if len(wav) < int(sr * 0.15):
        return 0, len(wav)
    win = max(1, int(sr * 0.02))
    n_frames = len(wav) // win
    if n_frames < 2:
        return 0, len(wav)
    frames = wav[: n_frames * win].reshape(n_frames, win)
    rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
    peak_rms = float(np.max(rms))
    if peak_rms < 1e-4:
        return 0, len(wav)
    thresh = max(0.008, peak_rms * 0.08)
    active = np.where(rms > thresh)[0]
    if len(active) == 0:
        return 0, len(wav)
    pad = int(round((pad_ms / 1000.0) * sr))
    start_i = max(0, int(active[0]) * win - pad)
    end_i = min(len(wav), int(active[-1] + 1) * win + pad)
    return start_i, max(start_i + 1, end_i)


class SileroVadTrimmer:
    """CPU-only float32 Silero VAD wrapper (0 MB CUDA VRAM) with exact safety pad."""

    VAD_SR = 16000

    def __init__(
        self,
        pad_ms: float = 60.0,
        threshold: float = 0.45,
        min_speech_duration_ms: int = 100,
        min_silence_duration_ms: int = 100,
    ) -> None:
        self.pad_ms = float(pad_ms)
        self.threshold = float(threshold)
        self.min_speech_duration_ms = int(min_speech_duration_ms)
        self.min_silence_duration_ms = int(min_silence_duration_ms)
        self.device = "cpu"
        self.dtype_str = "torch.float32"
        self.engine = "rms-fallback"
        self._torch: Any = None
        self._model: Any = None
        self._get_speech_timestamps: Any = None
        self._init_error: str | None = None

        try:
            import torch
            from silero_vad import get_speech_timestamps, load_silero_vad

            # Strict CPU float32 invariant — zero GPU VRAM footprint on GTX 1080 Ti
            model = load_silero_vad(onnx=False)
            model = model.to(device=torch.device("cpu"), dtype=torch.float32).eval()
            self._torch = torch
            self._model = model
            self._get_speech_timestamps = get_speech_timestamps
            self.engine = "silero-vad-cpu"
        except Exception as exc:  # noqa: BLE001
            self._init_error = str(exc)
            self.engine = "rms-fallback"

    @property
    def is_silero_active(self) -> bool:
        return self._model is not None and self.engine == "silero-vad-cpu"

    def detect_bounds(self, wav: np.ndarray, sr: int) -> VadTrimResult:
        mono = np.asarray(wav, dtype=np.float32)
        if mono.ndim > 1:
            mono = mono.mean(axis=-1)
        n_samples = len(mono)
        orig_dur = n_samples / float(max(1, sr))

        if n_samples < int(sr * 0.15) or float(np.max(np.abs(mono))) < 1e-4:
            return VadTrimResult(
                start_sample=0,
                end_sample=n_samples,
                start_sec=0.0,
                end_sec=orig_dur,
                orig_dur_sec=round(orig_dur, 4),
                trimmed_dur_sec=round(orig_dur, 4),
                trimmed_lead_sec=0.0,
                trimmed_tail_sec=0.0,
                speech_segments=0,
                engine="passthrough",
            )

        pad_samples = int(round((self.pad_ms / 1000.0) * sr))
        start_i = 0
        end_i = n_samples
        used_engine = "rms-fallback"
        seg_count = 0

        if self.is_silero_active:
            torch = self._torch
            wav_16k = _resample_1d_cpu(mono, sr, self.VAD_SR)
            tensor_cpu = torch.from_numpy(wav_16k).to(device="cpu", dtype=torch.float32)
            with torch.inference_mode():
                # Reset recurrent internal states between independent utterances
                if hasattr(self._model, "reset_states"):
                    self._model.reset_states()
                timestamps = self._get_speech_timestamps(
                    tensor_cpu,
                    self._model,
                    threshold=self.threshold,
                    sampling_rate=self.VAD_SR,
                    min_speech_duration_ms=self.min_speech_duration_ms,
                    min_silence_duration_ms=self.min_silence_duration_ms,
                    speech_pad_ms=0,
                    return_seconds=False,
                )
            if timestamps:
                seg_count = len(timestamps)
                s_sec = timestamps[0]["start"] / float(self.VAD_SR)
                e_sec = timestamps[-1]["end"] / float(self.VAD_SR)
                start_i = max(0, int(round(s_sec * sr)) - pad_samples)
                end_i = min(n_samples, int(round(e_sec * sr)) + pad_samples)
                used_engine = "silero-vad-cpu"
            else:
                start_i, end_i = _rms_trim_bounds(mono, sr, self.pad_ms)
                used_engine = "rms-fallback"
        else:
            start_i, end_i = _rms_trim_bounds(mono, sr, self.pad_ms)

        if end_i <= start_i:
            start_i, end_i = 0, n_samples

        start_sec = start_i / float(sr)
        end_sec = end_i / float(sr)
        trimmed_dur = (end_i - start_i) / float(sr)
        return VadTrimResult(
            start_sample=start_i,
            end_sample=end_i,
            start_sec=round(start_sec, 4),
            end_sec=round(end_sec, 4),
            orig_dur_sec=round(orig_dur, 4),
            trimmed_dur_sec=round(trimmed_dur, 4),
            trimmed_lead_sec=round(start_sec, 4),
            trimmed_tail_sec=round(max(0.0, orig_dur - end_sec), 4),
            speech_segments=seg_count,
            engine=used_engine,
        )

    def trim_waveform(self, wav: np.ndarray, sr: int) -> tuple[np.ndarray, VadTrimResult]:
        mono = np.asarray(wav, dtype=np.float32)
        if mono.ndim > 1:
            mono = mono.mean(axis=-1)
        res = self.detect_bounds(mono, sr)
        return mono[res.start_sample : res.end_sample], res

    def meta_dict(self) -> dict[str, Any]:
        return {
            "engine": self.engine,
            "device": self.device,
            "dtype": self.dtype_str,
            "vram_mb": 0.0,
            "pad_ms": self.pad_ms,
            "threshold": self.threshold,
            "init_error": self._init_error,
        }

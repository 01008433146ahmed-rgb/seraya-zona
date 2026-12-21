#!/usr/bin/env python3
"""
GREY ZONE 2026 — Dual-Speaker Neural TTS Engine (Qwen3-TTS on GTX 1080 Ti + edge-tts fallback)

Hardware-safe contract for NVIDIA GTX 1080 Ti (11 GB VRAM, Pascal SM 6.1):
  - STRICTLY enforces dtype=torch.float16 (bfloat16 is explicitly forbidden)
  - Uses attn_implementation="sdpa" with automatic fallback to "eager" (NO flash-attn)
  - Primary model: Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice
  - Optional/auto probe of Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice in fp16 when peak VRAM < 8 GB
  - Automatic graceful fallback to edge-tts upon critical CUDA / model failure

Script syntax supported:
  [act:1 | Act Title]
  Speaker_A [style: Спокойный документальный тон]: Текст реплики. [pause:0.8s]
  Speaker_B: Ответная реплика. [pause:0.5s]
  [pause:1.2s]

Outputs:
  - Normalized WAV audio track (EBU R128 loudnorm via portable ffmpeg)
  - Exact frame-accurate dialogue_timeline.json for 5-act 60 FPS camera synchronization
"""

from __future__ import annotations

import argparse
import asyncio
import gc
import json
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

# ── Script Parser (RoleBank / ScriptProcessor style) ─────────────────────

ACT_RE = re.compile(r"^\[act\s*:\s*(\d+)(?:\s*\|\s*(.*?))?\]$", re.IGNORECASE)
PAUSE_ONLY_RE = re.compile(r"^\[pause\s*:\s*([0-9]+(?:\.[0-9]+)?)s?\]$", re.IGNORECASE)
INLINE_PAUSE_RE = re.compile(r"\[pause\s*:\s*([0-9]+(?:\.[0-9]+)?)s?\]", re.IGNORECASE)
INLINE_CUE_RE = re.compile(r"\[cue\s*:\s*([A-Za-z0-9_\-]+)\]", re.IGNORECASE)
SPEAKER_LINE_RE = re.compile(
    r"^(Speaker_[AB])(?:\s*\[style\s*:\s*([^\]]+)\])?\s*:\s*(.+)$",
    re.IGNORECASE,
)

DEFAULT_ROLE_BANK = {
    "Speaker_A": {
        "qwen_speaker": "Uncle_Fu",
        "edge_voice": "ru-RU-DmitryNeural",
        "default_style": "Спокойный документальный голос, ровный темп",
    },
    "Speaker_B": {
        "qwen_speaker": "Ryan",
        "edge_voice": "ru-RU-SvetlanaNeural",
        "default_style": "Четкий аналитический штабной голос",
    },
}


@dataclass
class DialogueSegment:
    index: int
    act: int
    act_title: str
    speaker: str  # "Speaker_A" | "Speaker_B" | "PAUSE"
    style: str
    text: str
    pause_after_sec: float = 0.0
    cues: list[dict[str, Any]] | None = None


def _extract_cues(raw_chunk: str) -> tuple[str, list[dict[str, Any]]]:
    cues: list[dict[str, Any]] = []
    clean_parts: list[str] = []
    last = 0
    for m in INLINE_CUE_RE.finditer(raw_chunk):
        clean_parts.append(raw_chunk[last:m.start()])
        cur_len = sum(len(p) for p in clean_parts)
        cues.append({"cue_id": m.group(1), "char_pos": cur_len})
        last = m.end()
    clean_parts.append(raw_chunk[last:])
    clean_text = re.sub(r"\s+", " ", "".join(clean_parts)).strip()
    total_len = max(1, len(clean_text))
    for c in cues:
        c["char_ratio"] = round(min(1.0, c["char_pos"] / total_len), 4)
    return clean_text, cues


def parse_dialogue_script(script_text: str) -> list[DialogueSegment]:
    segments: list[DialogueSegment] = []
    cur_act = 1
    cur_act_title = "Act 1"
    idx = 0

    for raw_line in script_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue

        m_act = ACT_RE.match(line)
        if m_act:
            cur_act = int(m_act.group(1))
            cur_act_title = (m_act.group(2) or f"Act {cur_act}").strip()
            continue

        m_pause = PAUSE_ONLY_RE.match(line)
        if m_pause:
            sec = float(m_pause.group(1))
            if segments and segments[-1].speaker != "PAUSE":
                segments[-1].pause_after_sec += sec
            else:
                segments.append(DialogueSegment(idx, cur_act, cur_act_title, "PAUSE", "", "", sec))
                idx += 1
            continue

        m_spk = SPEAKER_LINE_RE.match(line)
        if m_spk:
            raw_spk = m_spk.group(1)
            speaker = "Speaker_A" if raw_spk.lower() == "speaker_a" else "Speaker_B"
            style = (m_spk.group(2) or DEFAULT_ROLE_BANK[speaker]["default_style"]).strip()
            body = m_spk.group(3).strip()

            # Split inline [pause:Xs] tags into ordered sub-segments
            parts = INLINE_PAUSE_RE.split(body)
            # parts = [text0, pause0, text1, pause1, text2, ...]
            for i in range(0, len(parts), 2):
                text_chunk, chunk_cues = _extract_cues(parts[i])
                pause_val = float(parts[i + 1]) if (i + 1) < len(parts) else 0.0
                if text_chunk:
                    segments.append(
                        DialogueSegment(
                            index=idx,
                            act=cur_act,
                            act_title=cur_act_title,
                            speaker=speaker,
                            style=style,
                            text=text_chunk,
                            pause_after_sec=pause_val,
                            cues=chunk_cues,
                        )
                    )
                    idx += 1
                elif pause_val > 0 and segments:
                    segments[-1].pause_after_sec += pause_val

    return segments


# ── Tooling helpers ──────────────────────────────────────────────────────

def find_binary(name: str) -> str | None:
    repo_root = Path(__file__).resolve().parent.parent
    local_candidate = repo_root / ".research" / "bin" / f"{name}.exe"
    if local_candidate.exists():
        return str(local_candidate)
    return shutil.which(name)


def set_deterministic_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    try:
        import torch

        torch.manual_seed(seed)
        if torch.cuda.is_available():
            torch.cuda.manual_seed_all(seed)
    except Exception:
        pass


def normalize_audio_ffmpeg(in_wav: Path, out_wav: Path, ffmpeg_bin: str) -> dict[str, Any]:
    """Apply EBU R128 loudness normalization (-16 LUFS, -1.5 dBTP) and measure volumedetect."""
    cmd = [
        ffmpeg_bin,
        "-y",
        "-i", str(in_wav),
        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11",
        "-ar", "24000",
        "-ac", "1",
        "-c:a", "pcm_s16le",
        str(out_wav),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        shutil.copy2(in_wav, out_wav)
        return {"normalized": False, "ffmpeg_error": proc.stderr[-500:]}

    # Measure mean & max volume of normalized output
    det = subprocess.run(
        [ffmpeg_bin, "-i", str(out_wav), "-af", "volumedetect", "-f", "null", "NUL" if os.name == "nt" else "/dev/null"],
        capture_output=True,
        text=True,
        check=False,
    )
    mean_db = None
    max_db = None
    m_mean = re.search(r"mean_volume:\s*([-\d.]+)\s*dB", det.stderr)
    m_max = re.search(r"max_volume:\s*([-\d.]+)\s*dB", det.stderr)
    if m_mean:
        mean_db = float(m_mean.group(1))
    if m_max:
        max_db = float(m_max.group(1))
    return {"normalized": True, "mean_volume_db": mean_db, "max_volume_db": max_db}


def probe_audio_ffprobe(audio_path: Path, ffprobe_bin: str | None) -> dict[str, Any]:
    if not ffprobe_bin:
        info = sf.info(str(audio_path))
        return {
            "duration_sec": round(info.duration, 4),
            "sample_rate": info.samplerate,
            "channels": info.channels,
            "tool": "soundfile",
        }
    out = subprocess.check_output(
        [
            ffprobe_bin,
            "-v", "error",
            "-show_entries", "stream=codec_name,sample_rate,channels:format=duration,size,bit_rate",
            "-of", "json",
            str(audio_path),
        ],
        text=True,
    )
    data = json.loads(out)
    stream = (data.get("streams") or [{}])[0]
    fmt = data.get("format") or {}
    return {
        "codec": stream.get("codec_name"),
        "sample_rate": int(stream.get("sample_rate") or 0),
        "channels": int(stream.get("channels") or 0),
        "duration_sec": round(float(fmt.get("duration") or 0.0), 4),
        "size_bytes": int(fmt.get("size") or 0),
        "tool": "ffprobe",
    }


# ── Backends: Qwen3-TTS (CUDA fp16 Pascal-safe) & edge-tts Fallback ─────

class Qwen3TtsPascalBackend:
    """Pascal SM 6.1 safe wrapper: strict float16 (NO bfloat16), sdpa/eager (NO flash-attn)."""

    def __init__(
        self,
        model_id: str,
        language: str = "Russian",
        attn_preference: str = "sdpa",
        vad_trimmer: Any | None = None,
    ):
        import torch
        from qwen_tts import Qwen3TTSModel

        if not torch.cuda.is_available():
            raise RuntimeError("CUDA GPU not available for Qwen3-TTS")

        # HARD INVARIANT: strictly torch.float16, never bfloat16 on GTX 1080 Ti (SM 6.1)
        self.dtype = torch.float16
        assert self.dtype is torch.float16 and self.dtype is not torch.bfloat16

        self.model_id = model_id
        self.language = language
        self.vad_trimmer = vad_trimmer
        self.supports_instruct = "1.7B" in model_id or "VoiceDesign" in model_id
        self.attn_used = attn_preference

        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

        load_t0 = time.perf_counter()
        # Pre-download cleanly via HuggingFace Hub (supports hf_xet / hf_transfer resume)
        local_model_dir = model_id
        if not Path(model_id).exists():
            from huggingface_hub import snapshot_download

            print(f"[tts] Ensuring model weights cached via snapshot_download({model_id})...", flush=True)
            local_model_dir = snapshot_download(model_id)

        last_err: Exception | None = None
        for attn_impl in ([attn_preference, "eager"] if attn_preference != "eager" else ["eager"]):
            try:
                print(f"[tts] Loading {model_id} (dtype=float16, attn={attn_impl}) on {torch.cuda.get_device_name(0)}...", flush=True)
                self.model = Qwen3TTSModel.from_pretrained(
                    local_model_dir,
                    device_map="cuda:0",
                    dtype=torch.float16,
                    attn_implementation=attn_impl,
                )
                # Pascal SM 6.1 (GTX 1080 Ti) safety: keep speech tokenizer/decoder in float16
                # (strictly NO bfloat16/flash-attn) and upcast talker/code_predictor to float32
                # to prevent fp16 logit overflow (>65504 -> NaN -> multinomial CUDA assert).
                if hasattr(self.model, "model") and hasattr(self.model.model, "talker"):
                    self.model.model.talker.to(torch.float32)
                self.attn_used = attn_impl
                last_err = None
                break
            except Exception as exc:  # noqa: BLE001
                last_err = exc
                print(f"[tts] Load with attn={attn_impl} failed: {exc}", flush=True)
        if last_err is not None:
            raise last_err

        self.load_time_sec = round(time.perf_counter() - load_t0, 2)
        self.supported_speakers = list(self.model.get_supported_speakers() or [])
        self.supported_languages = list(self.model.get_supported_languages() or [])
        print(
            f"[tts] Loaded {model_id} in {self.load_time_sec}s | attn={self.attn_used} | speakers={self.supported_speakers}",
            flush=True,
        )

    def _trim_silence(self, wav: np.ndarray, sr: int) -> tuple[np.ndarray, dict[str, Any]]:
        """Trim dead leading/trailing silence & breath tails via CPU float32 silero-vad (60 ms safety pad)."""
        if self.vad_trimmer is not None:
            trimmed, res = self.vad_trimmer.trim_waveform(wav, sr)
            return trimmed, {
                "engine": res.engine,
                "trimmed_lead_sec": res.trimmed_lead_sec,
                "trimmed_tail_sec": res.trimmed_tail_sec,
                "orig_dur_sec": res.orig_dur_sec,
                "trimmed_dur_sec": res.trimmed_dur_sec,
            }
        if len(wav) < int(sr * 0.3):
            return wav, {"engine": "passthrough", "trimmed_lead_sec": 0.0, "trimmed_tail_sec": 0.0}
        win = max(1, int(sr * 0.02))
        n_frames = len(wav) // win
        frames = wav[: n_frames * win].reshape(n_frames, win)
        rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
        peak_rms = float(np.max(rms))
        if peak_rms < 1e-4:
            return wav, {"engine": "passthrough", "trimmed_lead_sec": 0.0, "trimmed_tail_sec": 0.0}
        thresh = max(0.008, peak_rms * 0.08)
        active = np.where(rms > thresh)[0]
        if len(active) == 0:
            return wav, {"engine": "passthrough", "trimmed_lead_sec": 0.0, "trimmed_tail_sec": 0.0}
        pad = int(round(sr * 0.06))
        start_i = max(0, int(active[0]) * win - pad)
        end_i = min(len(wav), int(active[-1] + 1) * win + pad)
        return wav[start_i:end_i], {
            "engine": "rms-fallback",
            "trimmed_lead_sec": round(start_i / float(sr), 4),
            "trimmed_tail_sec": round(max(0.0, (len(wav) - end_i) / float(sr)), 4),
        }

    def synthesize_line(self, text: str, speaker_name: str, style: str, seed: int) -> tuple[np.ndarray, int]:
        import torch

        spk_map = {s.lower(): s for s in self.supported_speakers}
        spk = spk_map.get(speaker_name.lower(), self.supported_speakers[0] if self.supported_speakers else "uncle_fu")
        word_count = max(1, len(text.split()))
        # 12.5 Hz audio codec (~2.2-2.6 Russian words/sec -> ~5.5 tokens/word + margin)
        max_tokens = max(56, min(145, int(word_count * 6.5 + 22)))
        min_valid_dur = max(1.0, min(3.2, word_count * 0.20))

        best_wav: np.ndarray | None = None
        best_sr = 24000
        best_score = -1.0

        for attempt in range(3):
            attempt_seed = seed + attempt * 37
            set_deterministic_seed(attempt_seed)
            lang_choice = self.language if attempt < 2 else "Auto"
            kwargs: dict[str, Any] = {
                "text": text,
                "language": lang_choice,
                "speaker": spk,
                "max_new_tokens": max_tokens,
                "temperature": 0.72 if attempt == 0 else (0.65 if attempt == 1 else 0.80),
                "top_p": 0.90,
                "repetition_penalty": 1.06,
            }
            if self.supports_instruct and style:
                kwargs["instruct"] = style

            try:
                with torch.inference_mode():
                    wavs, sr = self.model.generate_custom_voice(**kwargs)
            except RuntimeError as exc:
                # Automatic retry on eager if SDPA kernel fails on Pascal SM 6.1
                if self.attn_used != "eager" and ("sdpa" in str(exc).lower() or "kernel" in str(exc).lower() or "attention" in str(exc).lower()):
                    print(f"[tts] SDPA runtime failure on Pascal ({exc}); reloading with attn_implementation='eager'...", flush=True)
                    from qwen_tts import Qwen3TTSModel

                    del self.model
                    gc.collect()
                    torch.cuda.empty_cache()
                    self.model = Qwen3TTSModel.from_pretrained(
                        self.model_id,
                        device_map="cuda:0",
                        dtype=torch.float16,
                        attn_implementation="eager",
                    )
                    if hasattr(self.model, "model") and hasattr(self.model.model, "talker"):
                        self.model.model.talker.to(torch.float32)
                    self.attn_used = "eager"
                    set_deterministic_seed(attempt_seed)
                    with torch.inference_mode():
                        wavs, sr = self.model.generate_custom_voice(**kwargs)
                else:
                    raise

            wav = np.asarray(wavs[0], dtype=np.float32)
            if wav.ndim > 1:
                wav = wav.mean(axis=-1)
            wav, self.last_trim_stats = self._trim_silence(wav, int(sr))
            dur = len(wav) / float(sr)
            rms = float(np.sqrt(np.mean(wav ** 2) + 1e-12))
            score = dur * min(1.0, rms / 0.03)
            if score > best_score:
                best_score = score
                best_wav = wav
                best_sr = int(sr)

            if dur >= min_valid_dur and rms >= 0.015:
                return wav, int(sr)
            print(
                f"[tts] Early-EOS/low-energy retry {attempt + 1}/3 for {spk} (dur={dur:.2f}s < {min_valid_dur:.2f}s, rms={rms:.4f})",
                flush=True,
            )

        assert best_wav is not None
        return best_wav, best_sr

    def peak_vram_mb(self) -> float:
        import torch

        alloc = torch.cuda.max_memory_allocated() / (1024 * 1024)
        reserved = torch.cuda.max_memory_reserved() / (1024 * 1024)
        return round(max(alloc, reserved), 1)

    def close(self) -> None:
        import torch

        try:
            del self.model
        except Exception:
            pass
        gc.collect()
        if torch.cuda.is_available():
            try:
                torch.cuda.empty_cache()
            except Exception:
                pass


async def _edge_tts_synth_mp3(text: str, voice: str, out_mp3: Path) -> None:
    import edge_tts

    comm = edge_tts.Communicate(text=text, voice=voice)
    await comm.save(str(out_mp3))


def synthesize_line_edge_tts(text: str, voice: str, ffmpeg_bin: str | None) -> tuple[np.ndarray, int]:
    with tempfile.TemporaryDirectory() as td:
        mp3_path = Path(td) / "line.mp3"
        wav_path = Path(td) / "line.wav"
        asyncio.run(_edge_tts_synth_mp3(text, voice, mp3_path))
        if ffmpeg_bin:
            subprocess.run(
                [ffmpeg_bin, "-y", "-i", str(mp3_path), "-ar", "24000", "-ac", "1", str(wav_path)],
                capture_output=True,
                check=True,
            )
            wav, sr = sf.read(str(wav_path), dtype="float32")
        else:
            wav, sr = sf.read(str(mp3_path), dtype="float32")
        if wav.ndim > 1:
            wav = wav.mean(axis=-1)
        return np.asarray(wav, dtype=np.float32), int(sr)


# ── Main Dialogue Pipeline ───────────────────────────────────────────────

def run_dialogue_synthesis(
    segments: list[DialogueSegment],
    model_id: str,
    out_wav: Path,
    out_timeline: Path,
    seed: int,
    speaker_a: str,
    speaker_b: str,
    fps: int = 60,
    allow_edge_fallback: bool = True,
    use_ru_prep: bool = False,
) -> dict[str, Any]:
    ffmpeg_bin = find_binary("ffmpeg")
    ffprobe_bin = find_binary("ffprobe")

    ru_prep = None
    if use_ru_prep:
        try:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from ru_speech_prep import RussianSpeechPreprocessor

            ru_prep = RussianSpeechPreprocessor(use_silero=True)
            print(f"[tts] RussianSpeechPreprocessor active (mode={ru_prep.stress_mode})", flush=True)
        except Exception as exc:  # noqa: BLE001
            print(f"[tts] RussianSpeechPreprocessor skipped ({exc})", flush=True)

    # Strictly CPU float32 Silero VAD trimmer (0 MB VRAM, 60 ms safety pad)
    vad_trimmer = None
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from vad_trimmer import SileroVadTrimmer

        vad_trimmer = SileroVadTrimmer(pad_ms=60.0)
        print(
            f"[tts] SileroVadTrimmer active (engine={vad_trimmer.engine}, device={vad_trimmer.device}, "
            f"dtype={vad_trimmer.dtype_str}, pad={vad_trimmer.pad_ms:.0f}ms, vram=0.0 MB)",
            flush=True,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"[tts] SileroVadTrimmer unavailable ({exc}); using built-in RMS fallback.", flush=True)

    role_map = {
        "Speaker_A": {**DEFAULT_ROLE_BANK["Speaker_A"], "qwen_speaker": speaker_a},
        "Speaker_B": {**DEFAULT_ROLE_BANK["Speaker_B"], "qwen_speaker": speaker_b},
    }

    backend: Qwen3TtsPascalBackend | None = None
    engine_name = "qwen3-tts"
    fallback_reason: str | None = None
    attn_used = "sdpa"
    dtype_str = "torch.float16"
    load_time_sec = 0.0

    try:
        backend = Qwen3TtsPascalBackend(
            model_id=model_id,
            language="Russian",
            attn_preference="sdpa",
            vad_trimmer=vad_trimmer,
        )
        attn_used = backend.attn_used
        load_time_sec = backend.load_time_sec
    except Exception as exc:  # noqa: BLE001
        fallback_reason = str(exc)
        if not allow_edge_fallback:
            raise
        print(f"[tts] Qwen3-TTS unavailable ({exc}); activating automatic edge-tts fallback!", flush=True)
        engine_name = "edge-tts-fallback"
        dtype_str = "cpu"
        attn_used = "n/a"

    chunks: list[np.ndarray] = []
    timeline_entries: list[dict[str, Any]] = []
    sample_rate = 24000
    cursor_sec = 0.0
    total_vad_trimmed_sec = 0.0
    vad_trimmed_segments = 0
    synth_t0 = time.perf_counter()

    try:
        for seg in segments:
            if seg.speaker == "PAUSE":
                n_sil = int(round(seg.pause_after_sec * sample_rate))
                if n_sil > 0:
                    chunks.append(np.zeros(n_sil, dtype=np.float32))
                cursor_sec += seg.pause_after_sec
                continue

            role = role_map[seg.speaker]
            seg_seed = seed + seg.index * 97
            t_seg0 = time.perf_counter()

            prep_res = ru_prep.prepare(seg.text) if ru_prep is not None else None
            display_text = prep_res.display_text if prep_res is not None else seg.text
            spoken_text = prep_res.spoken_text if prep_res is not None else seg.text
            trim_stats: dict[str, Any] = {}

            if backend is not None:
                try:
                    wav, sr = backend.synthesize_line(spoken_text, role["qwen_speaker"], seg.style, seg_seed)
                    voice_used = role["qwen_speaker"]
                    trim_stats = getattr(backend, "last_trim_stats", {}) or {}
                except Exception as exc:  # noqa: BLE001
                    if not allow_edge_fallback:
                        raise
                    print(f"[tts] CUDA inference failure on segment #{seg.index} ({exc}); switching to edge-tts fallback!", flush=True)
                    fallback_reason = str(exc)
                    backend.close()
                    backend = None
                    engine_name = "edge-tts-fallback"
                    wav, sr = synthesize_line_edge_tts(spoken_text, role["edge_voice"], ffmpeg_bin)
                    if vad_trimmer is not None:
                        wav, vr = vad_trimmer.trim_waveform(wav, sr)
                        trim_stats = {
                            "engine": vr.engine,
                            "trimmed_lead_sec": vr.trimmed_lead_sec,
                            "trimmed_tail_sec": vr.trimmed_tail_sec,
                        }
                    voice_used = role["edge_voice"]
            else:
                wav, sr = synthesize_line_edge_tts(spoken_text, role["edge_voice"], ffmpeg_bin)
                if vad_trimmer is not None:
                    wav, vr = vad_trimmer.trim_waveform(wav, sr)
                    trim_stats = {
                        "engine": vr.engine,
                        "trimmed_lead_sec": vr.trimmed_lead_sec,
                        "trimmed_tail_sec": vr.trimmed_tail_sec,
                    }
                voice_used = role["edge_voice"]

            seg_trimmed = float(trim_stats.get("trimmed_lead_sec", 0.0)) + float(trim_stats.get("trimmed_tail_sec", 0.0))
            if seg_trimmed > 0.0:
                total_vad_trimmed_sec += seg_trimmed
                vad_trimmed_segments += 1

            # Resample cleanly if sample rate differs
            if chunks and sr != sample_rate:
                ratio = sample_rate / sr
                new_len = int(round(len(wav) * ratio))
                wav = np.interp(np.linspace(0, len(wav) - 1, new_len), np.arange(len(wav)), wav).astype(np.float32)
            else:
                sample_rate = sr

            # Gentle 8ms fade in/out to guarantee zero clicks at splice boundaries
            fade = min(int(sample_rate * 0.008), len(wav) // 4)
            if fade > 1:
                ramp = np.linspace(0.0, 1.0, fade, dtype=np.float32)
                wav = wav.copy()
                wav[:fade] *= ramp
                wav[-fade:] *= ramp[::-1]

            seg_dur = len(wav) / float(sample_rate)
            start_sec = cursor_sec
            end_sec = cursor_sec + seg_dur
            chunks.append(wav)
            cursor_sec = end_sec

            if seg.pause_after_sec > 0:
                n_sil = int(round(seg.pause_after_sec * sample_rate))
                chunks.append(np.zeros(n_sil, dtype=np.float32))
                cursor_sec += seg.pause_after_sec

            gen_elapsed = round(time.perf_counter() - t_seg0, 3)
            print(
                f"[tts] Act {seg.act} | {seg.speaker} ({voice_used}) | {seg_dur:.2f}s audio in {gen_elapsed:.2f}s | pause={seg.pause_after_sec:.2f}s",
                flush=True,
            )

            seg_cues = []
            for c in (seg.cues or []):
                cue_t = round(start_sec + seg_dur * float(c.get("char_ratio", 0.0)), 4)
                seg_cues.append({
                    "cue_id": c["cue_id"],
                    "char_ratio": c.get("char_ratio", 0.0),
                    "time_sec": cue_t,
                    "frame_60fps": int(round(cue_t * fps)),
                })

            timeline_entries.append(
                {
                    "index": seg.index,
                    "act": seg.act,
                    "act_title": seg.act_title,
                    "speaker": seg.speaker,
                    "voice": voice_used,
                    "style": seg.style,
                    "text": display_text,
                    "display_text": display_text,
                    "spoken_text": spoken_text,
                    "cues": seg_cues,
                    "seed": seg_seed,
                    "start_sec": round(start_sec, 4),
                    "end_sec": round(end_sec, 4),
                    "duration_sec": round(seg_dur, 4),
                    "pause_after_sec": round(seg.pause_after_sec, 4),
                    "frame_start_60fps": int(round(start_sec * fps)),
                    "frame_end_60fps": int(round(end_sec * fps)),
                    "synth_elapsed_sec": gen_elapsed,
                }
            )

        peak_vram_mb = backend.peak_vram_mb() if backend is not None else 0.0
    finally:
        if backend is not None:
            backend.close()

    synth_total_sec = round(time.perf_counter() - synth_t0, 3)
    full_audio = np.concatenate(chunks) if chunks else np.zeros(sample_rate, dtype=np.float32)

    out_wav.parent.mkdir(parents=True, exist_ok=True)
    raw_wav = out_wav.with_suffix(".raw.wav")
    sf.write(str(raw_wav), full_audio, sample_rate, subtype="PCM_16")

    norm_info = (
        normalize_audio_ffmpeg(raw_wav, out_wav, ffmpeg_bin)
        if ffmpeg_bin
        else (shutil.copy2(raw_wav, out_wav) and {"normalized": False})
    )
    if raw_wav.exists():
        raw_wav.unlink()

    probe_info = probe_audio_ffprobe(out_wav, ffprobe_bin)
    total_dur = probe_info["duration_sec"]
    rtf = round(synth_total_sec / max(0.001, total_dur), 3)

    # Aggregate 5-act timeline boundaries for documentary camera director
    acts_summary: dict[int, dict[str, Any]] = {}
    for entry in timeline_entries:
        a = entry["act"]
        if a not in acts_summary:
            acts_summary[a] = {
                "act": a,
                "title": entry["act_title"],
                "start_sec": entry["start_sec"],
                "end_sec": round(entry["end_sec"] + entry["pause_after_sec"], 4),
                "frame_start_60fps": entry["frame_start_60fps"],
                "frame_end_60fps": int(round((entry["end_sec"] + entry["pause_after_sec"]) * fps)),
                "utterances": 0,
            }
        acts_summary[a]["end_sec"] = round(entry["end_sec"] + entry["pause_after_sec"], 4)
        acts_summary[a]["frame_end_60fps"] = int(round((entry["end_sec"] + entry["pause_after_sec"]) * fps))
        acts_summary[a]["utterances"] += 1

    timeline_payload = {
        "meta": {
            "engine": engine_name,
            "model_id": model_id if engine_name == "qwen3-tts" else "edge-tts",
            "dtype": dtype_str,
            "attn_implementation": attn_used,
            "seed": seed,
            "fps": fps,
            "load_time_sec": load_time_sec,
            "synthesis_time_sec": synth_total_sec,
            "rtf": rtf,
            "peak_vram_mb": peak_vram_mb,
            "fallback_reason": fallback_reason,
            "vad_trim": {
                **(vad_trimmer.meta_dict() if vad_trimmer is not None else {"engine": "rms-fallback", "device": "cpu", "dtype": "float32", "vram_mb": 0.0, "pad_ms": 60.0}),
                "trimmed_segments": vad_trimmed_segments,
                "total_trimmed_sec": round(total_vad_trimmed_sec, 4),
            },
            "audio_probe": probe_info,
            "loudness": norm_info,
        },
        "acts": [acts_summary[k] for k in sorted(acts_summary.keys())],
        "utterances": timeline_entries,
    }

    out_timeline.parent.mkdir(parents=True, exist_ok=True)
    out_timeline.write_text(json.dumps(timeline_payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return timeline_payload


def main() -> int:
    parser = argparse.ArgumentParser(description="GREY ZONE 2026 Dual-Speaker Qwen3-TTS Engine (GTX 1080 Ti fp16)")
    parser.add_argument("--script", default="tools/sample_5act_dialogue.txt", help="Input dialogue script path")
    parser.add_argument("--out-wav", default=".research/artifacts/dialogue_30s_ru.wav", help="Output normalized WAV path")
    parser.add_argument("--out-timeline", default="assets/docmap/dialogue_timeline.json", help="Output timeline JSON path")
    parser.add_argument("--model", default="Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice", help="Primary Qwen3-TTS model ID")
    parser.add_argument("--try-17b-if-under-8gb", action="store_true", help="Benchmark 1.7B fp16 if 0.6B peak VRAM < 8 GB")
    parser.add_argument("--seed", type=int, default=20261121, help="Deterministic RNG seed")
    parser.add_argument("--speaker-a", default="Uncle_Fu", help="Qwen3-TTS speaker preset for Speaker_A")
    parser.add_argument("--speaker-b", default="Ryan", help="Qwen3-TTS speaker preset for Speaker_B")
    parser.add_argument("--use-ru-prep", action="store_true", help="Enable silero-stress Russian broadcast text preprocessor")
    args = parser.parse_args()

    script_path = Path(args.script)
    segments = parse_dialogue_script(script_path.read_text(encoding="utf-8"))
    if not segments:
        print(f"[tts] No dialogue segments parsed from {script_path}", file=sys.stderr)
        return 2

    print(f"[tts] Parsed {len(segments)} segments across {len({s.act for s in segments})} acts from {script_path}", flush=True)

    primary_result = run_dialogue_synthesis(
        segments=segments,
        model_id=args.model,
        out_wav=Path(args.out_wav),
        out_timeline=Path(args.out_timeline),
        seed=args.seed,
        speaker_a=args.speaker_a,
        speaker_b=args.speaker_b,
        use_ru_prep=args.use_ru_prep,
    )

    summary = {"primary_06b": primary_result["meta"]}

    # Per Phase 3 spec: if 0.6B peak VRAM < 8 GB (8192 MB), also test 1.7B in fp16!
    if (
        args.try_17b_if_under_8gb
        and primary_result["meta"]["engine"] == "qwen3-tts"
        and 0 < primary_result["meta"]["peak_vram_mb"] < 8192.0
    ):
        print(
            f"[tts] 0.6B peak VRAM={primary_result['meta']['peak_vram_mb']} MB (< 8192 MB). Benchmarking Qwen3-TTS-12Hz-1.7B-CustomVoice (fp16)...",
            flush=True,
        )
        out_wav_17b = Path(args.out_wav).with_name("dialogue_30s_ru_1.7b.wav")
        out_tl_17b = Path(args.out_wav).with_name("dialogue_timeline_1.7b.json")
        try:
            res_17b = run_dialogue_synthesis(
                segments=segments,
                model_id="Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice",
                out_wav=out_wav_17b,
                out_timeline=out_tl_17b,
                seed=args.seed,
                speaker_a=args.speaker_a,
                speaker_b=args.speaker_b,
                allow_edge_fallback=False,
            )
            summary["benchmark_17b"] = res_17b["meta"]
            # Promote 1.7B output to canonical dialogue_timeline.json if it succeeded cleanly with good audio
            if res_17b["meta"]["audio_probe"]["duration_sec"] >= 15.0:
                Path(args.out_timeline).write_text(
                    json.dumps(res_17b, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
        except Exception as exc:  # noqa: BLE001
            summary["benchmark_17b"] = {"status": "failed", "error": str(exc)}
            print(f"[tts] 1.7B benchmark skipped/failed cleanly ({exc}); retaining 0.6B output.", flush=True)

    print("[tts] === FINAL TELEMETRY ===")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

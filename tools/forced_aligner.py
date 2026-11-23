#!/usr/bin/env python3
r"""
GREY ZONE 2026 — Word-Level CTC Forced Aligner (torchaudio MMS_FA) & Documentary .ASS Subtitles

Runs AFTER Qwen3-TTS has been explicitly unloaded from VRAM (maintaining < 7.5 GB peak VRAM
on GTX 1080 Ti). Aligns every synthesized Russian WAV utterance word-by-word using:
  1. Primary: torchaudio.pipelines.MMS_FA CTC forced alignment via deterministic Cyrillic->Latin
     phonetic transliteration with exact 1-to-1 back-mapping onto original Russian `display_text`.
  2. Fallback (if MMS_FA weights cannot be fetched within timeout): sample-accurate RMS energy VAD
     speech-envelope onset/offset detection + syllable-proportional timing so alignment never fails.

Produces:
  - Enriched `dialogue_timeline.json` with millisecond + 60 FPS frame-accurate `words[]` and `cues[]`
  - Documentary karaoke `.ass` subtitle file (`grey_zone_5act.ass`) with `\kf` word sweeps.
"""

from __future__ import annotations

import argparse
import gc
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

CYR_TO_MMS_LATIN = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "o",
    "ж": "z", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "c", "ч": "c", "ш": "s", "щ": "s", "ъ": "",
    "ы": "i", "ь": "", "э": "e", "ю": "u", "я": "a",
}

VOWELS_ALL = set("аеёиоуыэюяaeiouy")


def transliterate_for_mms(word: str, allowed_chars: set[str]) -> str:
    clean = word.lower().replace("\u0301", "")
    out: list[str] = []
    for ch in clean:
        mapped = CYR_TO_MMS_LATIN.get(ch, ch)
        for c in mapped:
            if c in allowed_chars:
                out.append(c)
    return "".join(out)


def count_syllables(word: str) -> int:
    s = sum(1 for c in word.lower() if c in VOWELS_ALL)
    return max(1, s)


def map_spoken_spans_to_display_words(
    display_words: list[str],
    spoken_spans: list[dict[str, Any]],
    utt_start_sec: float,
    utt_end_sec: float,
    fps: int = 60,
) -> list[dict[str, Any]]:
    """Map aligned spoken-word timing spans cleanly onto display_text words."""
    if not display_words:
        return []
    if not spoken_spans:
        return align_words_vad_fallback_from_bounds(display_words, utt_start_sec, utt_end_sec, fps)

    n_disp = len(display_words)
    n_spok = len(spoken_spans)

    mapped: list[dict[str, Any]] = []
    if n_disp == n_spok:
        for dw, sp in zip(display_words, spoken_spans):
            s = utt_start_sec + sp["start_sec"]
            e = utt_start_sec + sp["end_sec"]
            mapped.append({
                "word": dw,
                "start_sec": round(s, 4),
                "end_sec": round(e, 4),
                "frame_start_60fps": int(round(s * fps)),
                "frame_end_60fps": int(round(e * fps)),
                "score": round(float(sp.get("score", 0.9)), 3),
            })
        return mapped

    # When spoken_text expanded abbreviations/numbers (more spoken words than display words),
    # group contiguous spoken spans proportionally by display word syllable/expansion weight
    weights = [max(1, count_syllables(w) + (2 if re.search(r"\d", w) else 0)) for w in display_words]
    total_w = float(sum(weights))
    cum = 0.0
    for idx, (dw, w) in enumerate(zip(display_words, weights)):
        i0 = min(n_spok - 1, int(round((cum / total_w) * n_spok)))
        cum += w
        i1 = n_spok - 1 if idx == n_disp - 1 else max(i0, min(n_spok - 1, int(round((cum / total_w) * n_spok)) - 1))
        s = utt_start_sec + spoken_spans[i0]["start_sec"]
        e = utt_start_sec + spoken_spans[i1]["end_sec"]
        if mapped and s < mapped[-1]["end_sec"]:
            s = mapped[-1]["end_sec"]
        if e < s + 0.04:
            e = min(utt_end_sec, s + 0.04)
        avg_score = float(np.mean([spoken_spans[k].get("score", 0.9) for k in range(i0, i1 + 1)]))
        mapped.append({
            "word": dw,
            "start_sec": round(s, 4),
            "end_sec": round(e, 4),
            "frame_start_60fps": int(round(s * fps)),
            "frame_end_60fps": int(round(e * fps)),
            "score": round(avg_score, 3),
        })
    return mapped


def align_words_vad_fallback_from_bounds(
    display_words: list[str],
    start_sec: float,
    end_sec: float,
    fps: int = 60,
    seg_wav: np.ndarray | None = None,
    sr: int = 24000,
) -> list[dict[str, Any]]:
    eff_start = start_sec
    eff_end = end_sec
    # Acoustic RMS energy envelope refinement: snap speech start/end to real active voice bursts
    if seg_wav is not None and len(seg_wav) > int(sr * 0.25):
        win = max(1, int(sr * 0.02))
        n_frames = len(seg_wav) // win
        frames = seg_wav[: n_frames * win].reshape(n_frames, win)
        rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
        peak = float(np.max(rms))
        if peak > 1e-3:
            active = np.where(rms > max(0.01, peak * 0.12))[0]
            if len(active) >= 2:
                eff_start = start_sec + (int(active[0]) * win) / float(sr)
                eff_end = min(end_sec, start_sec + ((int(active[-1]) + 1) * win) / float(sr))

    dur = max(0.08, eff_end - eff_start)
    weights = [count_syllables(w) + (0.65 if re.search(r"\d", w) else 0.35) for w in display_words]
    total_w = sum(weights)
    cursor = eff_start
    out: list[dict[str, Any]] = []
    for w, wt in zip(display_words, weights):
        wdur = dur * (wt / total_w)
        s = cursor
        e = min(eff_end, cursor + wdur)
        cursor = e
        out.append({
            "word": w,
            "start_sec": round(s, 4),
            "end_sec": round(e, 4),
            "frame_start_60fps": int(round(s * fps)),
            "frame_end_60fps": int(round(e * fps)),
            "score": 0.82,
        })
    return out


class MmsForcedAligner:
    """Wrapper around torchaudio.pipelines.MMS_FA with clean VRAM lifecycle."""

    def __init__(self, device: str | None = None):
        import torch
        import torchaudio

        self.torch = torch
        self.torchaudio = torchaudio
        self.device = device or ("cuda:0" if torch.cuda.is_available() else "cpu")
        if self.device.startswith("cuda"):
            torch.cuda.empty_cache()
            torch.cuda.reset_peak_memory_stats()

        self.bundle = torchaudio.pipelines.MMS_FA
        self.target_sr = self.bundle.sample_rate
        print(f"[aligner] Loading torchaudio MMS_FA on {self.device} (sr={self.target_sr})...", flush=True)
        self.model = self.bundle.get_model().to(self.device).eval()
        self.tokenizer = self.bundle.get_tokenizer()
        self.aligner = self.bundle.get_aligner()
        self.dictionary = self.bundle.get_dict()
        self.allowed_chars = set(self.dictionary.keys()) - {"-", "*"}

    def align_utterance(self, wav: np.ndarray, sr: int, spoken_text: str) -> list[dict[str, Any]]:
        torch = self.torch
        torchaudio = self.torchaudio

        waveform = torch.from_numpy(np.asarray(wav, dtype=np.float32)).unsqueeze(0)
        if sr != self.target_sr:
            waveform = torchaudio.functional.resample(waveform, sr, self.target_sr)

        raw_words = re.findall(r"[А-Яа-яЁёA-Za-z0-9\-]+", spoken_text)
        transcript_tokens: list[str] = []
        valid_indices: list[int] = []
        for idx, w in enumerate(raw_words):
            tr = transliterate_for_mms(w, self.allowed_chars)
            if tr:
                transcript_tokens.append(tr)
                valid_indices.append(idx)

        if not transcript_tokens:
            return []

        with torch.inference_mode():
            emission, _ = self.model(waveform.to(self.device))
            emission = emission[0].cpu()
            token_ids = self.tokenizer(transcript_tokens)
            spans = self.aligner(emission, token_ids)

        total_dur = waveform.shape[-1] / float(self.target_sr)
        ratio = total_dur / max(1, emission.shape[0])

        out: list[dict[str, Any]] = []
        for word_spans, w_idx in zip(spans, valid_indices):
            if not word_spans:
                continue
            s_sec = word_spans[0].start * ratio
            e_sec = word_spans[-1].end * ratio
            score = float(np.mean([sp.score for sp in word_spans]))
            out.append({
                "spoken_word": raw_words[w_idx],
                "start_sec": max(0.0, s_sec),
                "end_sec": min(total_dur, max(s_sec + 0.02, e_sec)),
                "score": score,
            })
        return out

    def peak_vram_mb(self) -> float:
        if not self.device.startswith("cuda"):
            return 0.0
        return round(
            max(self.torch.cuda.max_memory_allocated(), self.torch.cuda.max_memory_reserved()) / (1024 * 1024),
            1,
        )

    def close(self) -> None:
        try:
            del self.model
        except Exception:
            pass
        gc.collect()
        if self.device.startswith("cuda"):
            self.torch.cuda.empty_cache()


# ── Documentary .ASS Karaoke Subtitle Writer ─────────────────────────────

def _fmt_ass_time(sec: float) -> str:
    cs_total = max(0, int(round(sec * 100)))
    h = cs_total // 360000
    m = (cs_total % 360000) // 6000
    s = (cs_total % 6000) // 100
    cs = cs_total % 100
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _esc_ass(text: str) -> str:
    return text.replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")


def write_documentary_ass(timeline: dict[str, Any], out_ass: Path, width: int = 1920, height: int = 1080) -> None:
    header = f"""[Script Info]
Title: GREY ZONE 2026 — Documentary Subtitles
ScriptType: v4.00+
PlayResX: {width}
PlayResY: {height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: SpeakerA,Segoe UI,40,&H00F8FAFC,&H008098A8,&H00090E14,&HB0070C12,1,0,0,0,100,100,0.4,0,3,2.2,0,2,140,140,72,1
Style: SpeakerB,Segoe UI,40,&H0064D2FF,&H00867048,&H00090E14,&HB0070C12,1,0,0,0,100,100,0.4,0,3,2.2,0,2,140,140,72,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = [header.rstrip("\n")]

    for utt in timeline.get("utterances", []):
        style = "SpeakerA" if utt.get("speaker") == "Speaker_A" else "SpeakerB"
        role_tag = "АНАЛИТИК" if style == "SpeakerA" else "ШТАБ"
        words = utt.get("words") or []
        if not words:
            st = _fmt_ass_time(utt["start_sec"])
            en = _fmt_ass_time(utt["end_sec"])
            txt = _esc_ass(utt.get("display_text") or utt.get("text", ""))
            lines.append(f"Dialogue: 0,{st},{en},{style},{role_tag},0,0,0,,[{role_tag}] {txt}")
            continue

        # Split long utterances into readable 9-word subtitle chunks
        chunk_size = 9
        for ci in range(0, len(words), chunk_size):
            chunk = words[ci : ci + chunk_size]
            st_sec = chunk[0]["start_sec"]
            en_sec = chunk[-1]["end_sec"] + 0.08
            karaoke_parts: list[str] = []
            if ci == 0:
                karaoke_parts.append(f"{{\\b1}}[{role_tag}]{{\\b0}} ")
            for w in chunk:
                dur_cs = max(4, int(round((w["end_sec"] - w["start_sec"]) * 100)))
                karaoke_parts.append(f"{{\\kf{dur_cs}}}{_esc_ass(w['word'])} ")
            lines.append(
                f"Dialogue: 0,{_fmt_ass_time(st_sec)},{_fmt_ass_time(en_sec)},{style},{role_tag},0,0,0,,{''.join(karaoke_parts).strip()}"
            )

    out_ass.parent.mkdir(parents=True, exist_ok=True)
    out_ass.write_text("\n".join(lines) + "\n", encoding="utf-8-sig")


def align_timeline_file(
    wav_path: Path,
    timeline_path: Path,
    out_ass: Path,
    fps: int = 60,
    vad_pad_ms: float = 60.0,
) -> dict[str, Any]:
    timeline = json.loads(timeline_path.read_text(encoding="utf-8"))
    audio, sr = sf.read(str(wav_path), dtype="float32")
    if audio.ndim > 1:
        audio = audio.mean(axis=-1)

    # Strictly CPU float32 Silero VAD pre-trimmer (0 MB VRAM, 60 ms safety pad)
    vad_trimmer = None
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from vad_trimmer import SileroVadTrimmer

        vad_trimmer = SileroVadTrimmer(pad_ms=vad_pad_ms)
        print(
            f"[aligner] Pre-alignment SileroVadTrimmer active (engine={vad_trimmer.engine}, "
            f"device={vad_trimmer.device}, dtype={vad_trimmer.dtype_str}, pad={vad_trimmer.pad_ms:.0f}ms, vram=0.0 MB)",
            flush=True,
        )
    except Exception as exc:  # noqa: BLE001
        print(f"[aligner] SileroVadTrimmer unavailable ({exc}); proceeding without VAD pre-trim.", flush=True)

    aligner: MmsForcedAligner | None = None
    method = "mms_fa_ctc"
    aligner_vram_mb = 0.0
    t0 = time.perf_counter()

    # Use fast socket timeout so blocked/throttled Meta CDN never hangs overnight runs
    import socket
    prev_timeout = socket.getdefaulttimeout()
    socket.setdefaulttimeout(15.0)
    try:
        aligner = MmsForcedAligner()
    except Exception as exc:  # noqa: BLE001
        print(f"[aligner] MMS_FA unavailable ({exc}); using acoustic VAD + syllable aligner.", flush=True)
        method = "silero_vad_syllable" if (vad_trimmer and vad_trimmer.is_silero_active) else "rms_vad_syllable"
    finally:
        socket.setdefaulttimeout(prev_timeout)

    total_words = 0
    total_vad_trimmed_sec = 0.0
    try:
        for utt in timeline.get("utterances", []):
            s_sec = float(utt["start_sec"])
            e_sec = float(utt["end_sec"])
            display_text = utt.get("display_text") or utt.get("text", "")
            spoken_text = utt.get("spoken_text") or display_text
            display_words = re.findall(r"\S+", display_text)

            i0 = max(0, int(round(s_sec * sr)))
            i1 = min(len(audio), int(round(e_sec * sr)))
            seg_wav = audio[i0:i1]

            eff_s_sec = s_sec
            eff_e_sec = e_sec
            eff_wav = seg_wav
            if vad_trimmer is not None and len(seg_wav) > int(sr * 0.15):
                eff_wav, vres = vad_trimmer.trim_waveform(seg_wav, sr)
                eff_s_sec = round(s_sec + vres.start_sec, 4)
                eff_e_sec = round(min(e_sec, s_sec + vres.end_sec), 4)
                total_vad_trimmed_sec += vres.trimmed_lead_sec + vres.trimmed_tail_sec
                utt["vad_speech_start_sec"] = eff_s_sec
                utt["vad_speech_end_sec"] = eff_e_sec
                utt["vad_trimmed_tail_sec"] = vres.trimmed_tail_sec

            if aligner is not None and len(eff_wav) > int(sr * 0.08):
                try:
                    spoken_spans = aligner.align_utterance(eff_wav, sr, spoken_text)
                    words = map_spoken_spans_to_display_words(display_words, spoken_spans, eff_s_sec, eff_e_sec, fps=fps)
                except Exception as exc:  # noqa: BLE001
                    print(f"[aligner] MMS_FA utterance #{utt.get('index')} fallback: {exc}", flush=True)
                    words = align_words_vad_fallback_from_bounds(display_words, eff_s_sec, eff_e_sec, fps=fps, seg_wav=eff_wav, sr=sr)
            else:
                words = align_words_vad_fallback_from_bounds(display_words, eff_s_sec, eff_e_sec, fps=fps, seg_wav=eff_wav, sr=sr)

            utt["words"] = words
            total_words += len(words)

            # Attach precise cue timestamps if utterance carries cue tags
            for cue in utt.get("cues", []):
                anchor_ratio = float(cue.get("char_ratio", 0.5))
                if words:
                    w_idx = min(len(words) - 1, max(0, int(round(anchor_ratio * (len(words) - 1)))))
                    cue["time_sec"] = words[w_idx]["start_sec"]
                    cue["frame_60fps"] = words[w_idx]["frame_start_60fps"]
                else:
                    cue["time_sec"] = round(eff_s_sec + (eff_e_sec - eff_s_sec) * anchor_ratio, 4)
                    cue["frame_60fps"] = int(round(cue["time_sec"] * fps))

        if aligner is not None:
            aligner_vram_mb = aligner.peak_vram_mb()
    finally:
        if aligner is not None:
            aligner.close()

    # Flatten top-level cues[] sorted by exact aligned timestamp
    flat_cues: list[dict[str, Any]] = []
    for utt in timeline.get("utterances", []):
        for cue in utt.get("cues", []):
            flat_cues.append({
                "cue_id": cue["cue_id"],
                "act": utt["act"],
                "speaker": utt["speaker"],
                "time_sec": cue["time_sec"],
                "frame_60fps": cue["frame_60fps"],
            })
    flat_cues.sort(key=lambda c: c["time_sec"])
    timeline["cues"] = flat_cues
    timeline.setdefault("meta", {})["alignment"] = {
        "method": method,
        "aligned_words": total_words,
        "cues_count": len(flat_cues),
        "elapsed_sec": round(time.perf_counter() - t0, 3),
        "peak_vram_mb": aligner_vram_mb,
        "vad_pretrim": {
            **(vad_trimmer.meta_dict() if vad_trimmer is not None else {"engine": "none", "device": "cpu", "dtype": "float32", "vram_mb": 0.0, "pad_ms": vad_pad_ms}),
            "total_trimmed_sec": round(total_vad_trimmed_sec, 4),
        },
    }

    timeline_path.write_text(json.dumps(timeline, ensure_ascii=False, indent=2), encoding="utf-8")
    write_documentary_ass(timeline, out_ass)
    print(
        f"[aligner] DONE method={method} words={total_words} cues={len(flat_cues)} "
        f"vram={aligner_vram_mb} MB elapsed={timeline['meta']['alignment']['elapsed_sec']}s -> {out_ass}",
        flush=True,
    )
    return timeline


def main() -> int:
    parser = argparse.ArgumentParser(description="GREY ZONE 2026 Word-Level Forced Aligner & .ASS Generator")
    parser.add_argument("--wav", required=True, help="Synthesized voice WAV path")
    parser.add_argument("--timeline", required=True, help="dialogue_timeline.json path (updated in-place)")
    parser.add_argument("--out-ass", required=True, help="Output documentary .ass subtitles path")
    parser.add_argument("--fps", type=int, default=60)
    args = parser.parse_args()

    align_timeline_file(Path(args.wav), Path(args.timeline), Path(args.out_ass), fps=args.fps)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

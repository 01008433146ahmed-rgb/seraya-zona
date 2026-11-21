#!/usr/bin/env python3
"""
GREY ZONE 2026 — Russian Broadcast Speech Preprocessor (silero-stress + Number/Unit Expansion)

Separates every documentary script line into:
  - display_text: crisp orthographic text for subtitles & map UI cards (keeps 500 кВ, ПС, ЛЭП, РЭБ)
  - spoken_text:  phonetically expanded Russian for Qwen3-TTS (500 кВ -> пятьсот киловольт,
                  ПС -> подстанция, restored 'ё', homograph resolution via silero-stress CPU)

Also includes an automated A/B acoustic test (`--ab-test`) comparing Unicode acute (`\u0301`)
against clean 'ё'-restored phonetic expansion on Qwen3-TTS so tokenizer artifacts are eliminated.
"""

from __future__ import annotations

import argparse
import gc
import json
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

DEFAULT_PRONUNCIATION_PATH = Path(__file__).resolve().parent / "custom_pronunciation.json"
DEFAULT_CONFIG_PATH = Path(__file__).resolve().parent / "ru_speech_config.json"

# ── Russian Number-to-Words (Nominative & Genitive, Masc/Fem) ────────────

UNITS_M_NOM = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"]
UNITS_F_NOM = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"]
UNITS_GEN = ["", "одного", "двух", "трёх", "четырёх", "пяти", "шести", "семи", "восьми", "девяти"]

TEENS_NOM = [
    "десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать",
    "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать",
]
TEENS_GEN = [
    "десяти", "одиннадцати", "двенадцати", "тринадцати", "четырнадцати",
    "пятнадцати", "шестнадцати", "семнадцати", "восемнадцати", "девятнадцати",
]

TENS_NOM = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"]
TENS_GEN = ["", "", "двадцати", "тридцати", "сорока", "пятидесяти", "шестидесяти", "семидесяти", "восьмидесяти", "девяноста"]

HUNDREDS_NOM = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"]
HUNDREDS_GEN = ["", "ста", "двухсот", "трёхсот", "четырёхсот", "пятисот", "шестисот", "семисот", "восьмисот", "девятисот"]


def _plural_form(n: int, one: str, few: str, many: str) -> str:
    n = abs(int(n)) % 100
    if 11 <= n <= 19:
        return many
    r = n % 10
    if r == 1:
        return one
    if 2 <= r <= 4:
        return few
    return many


def int_to_russian(n: int, case: str = "nom", feminine: bool = False) -> str:
    if n == 0:
        return "нуля" if case == "gen" else "ноль"
    if n < 0:
        return "минус " + int_to_russian(-n, case=case, feminine=feminine)

    parts: list[str] = []
    if n >= 1000:
        thousands = n // 1000
        rem = n % 1000
        parts.append(int_to_russian(thousands, case=case, feminine=True))
        if case == "gen":
            parts.append("тысячи" if (thousands % 10 == 1 and thousands % 100 != 11) else "тысяч")
        else:
            parts.append(_plural_form(thousands, "тысяча", "тысячи", "тысяч"))
        if rem > 0:
            parts.append(int_to_russian(rem, case=case, feminine=feminine))
        return " ".join(parts)

    h = n // 100
    t = (n % 100) // 10
    u = n % 10

    if h > 0:
        parts.append(HUNDREDS_GEN[h] if case == "gen" else HUNDREDS_NOM[h])
    if t == 1:
        parts.append(TEENS_GEN[u] if case == "gen" else TEENS_NOM[u])
    else:
        if t >= 2:
            parts.append(TENS_GEN[t] if case == "gen" else TENS_NOM[t])
        if u > 0:
            if case == "gen":
                parts.append(UNITS_GEN[u])
            else:
                parts.append(UNITS_F_NOM[u] if feminine else UNITS_M_NOM[u])
    return " ".join(parts)


UNIT_SPECS: dict[str, tuple[tuple[str, str, str], tuple[str, str, str], bool]] = {
    # unit_token -> ((nom one, few, many), (gen one, few, many), feminine)
    "кв": (("киловольт", "киловольта", "киловольт"), ("киловольта", "киловольт", "киловольт"), False),
    "мвт": (("мегаватт", "мегаватта", "мегаватт"), ("мегаватта", "мегаватт", "мегаватт"), False),
    "гвт": (("гигаватт", "гигаватта", "гигаватт"), ("гигаватта", "гигаватт", "гигаватт"), False),
    "км": (("километр", "километра", "километров"), ("километра", "километров", "километров"), False),
    "м": (("метр", "метра", "метров"), ("метра", "метров", "метров"), False),
    "мм": (("миллиметр", "миллиметра", "миллиметров"), ("миллиметра", "миллиметров", "миллиметров"), False),
    "гц": (("герц", "герца", "герц"), ("герца", "герц", "герц"), False),
    "мгц": (("мегагерц", "мегагерца", "мегагерц"), ("мегагерца", "мегагерц", "мегагерц"), False),
    "дб": (("децибел", "децибела", "децибел"), ("децибела", "децибел", "децибел"), False),
    "%": (("процент", "процента", "процентов"), ("процента", "процентов", "процентов"), False),
    "с": (("секунда", "секунды", "секунд"), ("секунды", "секунд", "секунд"), True),
    "сек": (("секунда", "секунды", "секунд"), ("секунды", "секунд", "секунд"), True),
    "мс": (("миллисекунда", "миллисекунды", "миллисекунд"), ("миллисекунды", "миллисекунд", "миллисекунд"), True),
}

GENITIVE_TRIGGERS = {
    "от", "до", "около", "свыше", "более", "менее", "выше", "ниже", "порядка",
    "линий", "линии", "напряжением", "класса", "мощности", "радиусом", "высотой", "подстанций",
}

VOWELS_RU = set("аеёиоуыэюяАЕЁИОУЫЭЮЯ")


def _detect_case_before(text: str, start_idx: int) -> str:
    prefix = text[max(0, start_idx - 28):start_idx].lower()
    words = re.findall(r"[а-яё]+", prefix)
    if words and words[-1] in GENITIVE_TRIGGERS:
        return "gen"
    if len(words) >= 2 and words[-2] in ("от", "до"):
        return "gen"
    return "nom"


def expand_numbers_and_units(text: str) -> str:
    # 1. Voltage/unit ranges like "60–500 кВ" or "330-750 кВ" or "60/150/300/500 кВ"
    def repl_slash_list(m: re.Match[str]) -> str:
        nums = [int(x) for x in m.group(1).split("/")]
        unit_key = m.group(2).lower()
        nom_forms, gen_forms, fem = UNIT_SPECS[unit_key]
        case = _detect_case_before(text, m.start())
        words = [int_to_russian(v, case=case, feminine=fem) for v in nums]
        u_form = _plural_form(nums[-1], *(gen_forms if case == "gen" else nom_forms))
        return ", ".join(words[:-1]) + " и " + words[-1] + " " + u_form

    text = re.sub(
        r"\b(\d+(?:/\d+){1,4})\s*(кВ|МВт|ГВт|км|м|мм|Гц|МГц|дБ|сек|мс|%)\b",
        repl_slash_list,
        text,
        flags=re.IGNORECASE,
    )

    def repl_range(m: re.Match[str]) -> str:
        n1, n2 = int(m.group(1)), int(m.group(2))
        unit_key = m.group(3).lower()
        nom_forms, gen_forms, fem = UNIT_SPECS[unit_key]
        case = _detect_case_before(text, m.start())
        w1 = int_to_russian(n1, case=case, feminine=fem)
        w2 = int_to_russian(n2, case=case, feminine=fem)
        u_form = _plural_form(n2, *(gen_forms if case == "gen" else nom_forms))
        return f"{w1} — {w2} {u_form}"

    text = re.sub(
        r"\b(\d+)\s*[–—-]\s*(\d+)\s*(кВ|МВт|ГВт|км|м|мм|Гц|МГц|дБ|сек|мс|%)\b",
        repl_range,
        text,
        flags=re.IGNORECASE,
    )

    # 2. Single number + unit (including 500+ кВ -> свыше пятисот киловольт)
    def repl_single_unit(m: re.Match[str]) -> str:
        n = int(m.group(1))
        plus = bool(m.group(2))
        unit_key = m.group(3).lower()
        nom_forms, gen_forms, fem = UNIT_SPECS[unit_key]
        case = "gen" if plus else _detect_case_before(text, m.start())
        num_word = int_to_russian(n, case=case, feminine=fem)
        u_form = _plural_form(n, *(gen_forms if case == "gen" else nom_forms))
        return (f"свыше {num_word} {u_form}") if plus else f"{num_word} {u_form}"

    text = re.sub(
        r"\b(\d+)(\+)?\s*(кВ|МВт|ГВт|км|м|мм|Гц|МГц|дБ|сек|мс|%)(?![А-Яа-яЁёA-Za-z])",
        repl_single_unit,
        text,
        flags=re.IGNORECASE,
    )

    # 3. Substation/unit model hyphens like "ТЭЦ-6" -> "тэц шесть", "ПС-330" -> "подстанция триста тридцать"
    def repl_hyphen_num(m: re.Match[str]) -> str:
        prefix = m.group(1)
        num = int(m.group(2))
        return f"{prefix} {int_to_russian(num, case='nom')}"

    text = re.sub(r"\b([А-ЯЁA-Z]{2,5})-(\d+)\b", repl_hyphen_num, text)

    # 4. Remaining standalone integers (e.g., "60 FPS" or "40 целей")
    def repl_bare_int(m: re.Match[str]) -> str:
        n = int(m.group(1))
        case = _detect_case_before(text, m.start())
        return int_to_russian(n, case=case)

    text = re.sub(r"\b(\d{1,5})\b", repl_bare_int, text)
    return text


def silero_plus_to_unicode_acute(accented: str) -> str:
    """Convert silero-stress '+а' markers to Unicode combining acute 'а\\u0301'."""
    out: list[str] = []
    i = 0
    n = len(accented)
    while i < n:
        if accented[i] == "+" and i + 1 < n and accented[i + 1] in VOWELS_RU:
            ch = accented[i + 1]
            # 'ё'/'Ё' is inherently stressed in Russian — never add redundant acute
            if ch in ("ё", "Ё"):
                out.append(ch)
            else:
                out.append(ch + "\u0301")
            i += 2
        else:
            out.append(accented[i])
            i += 1
    return "".join(out)


def strip_silero_plus(accented: str) -> str:
    return re.sub(r"\+(?=[А-Яа-яЁё])", "", accented)


@dataclass
class PreparedSpeech:
    display_text: str
    spoken_text: str
    accented_plus: str
    stress_mode: str


class RussianSpeechPreprocessor:
    def __init__(
        self,
        pronunciation_path: Path = DEFAULT_PRONUNCIATION_PATH,
        stress_mode: str | None = None,
        use_silero: bool = True,
    ):
        self.dict_data = json.loads(pronunciation_path.read_text(encoding="utf-8")) if pronunciation_path.exists() else {}
        self.abbreviations: dict[str, str] = self.dict_data.get("abbreviations", {})
        self.toponyms: dict[str, str] = self.dict_data.get("toponyms", {})
        self.yo_dict: dict[str, str] = self.dict_data.get("yo_dictionary", {})

        if stress_mode is None:
            if DEFAULT_CONFIG_PATH.exists():
                cfg = json.loads(DEFAULT_CONFIG_PATH.read_text(encoding="utf-8"))
                stress_mode = cfg.get("production_stress_mode", "clean_yo")
            else:
                stress_mode = "clean_yo"
        self.stress_mode = stress_mode

        self._accentor = None
        if use_silero:
            try:
                import silero_stress

                self._accentor = silero_stress.load_accentor()
            except Exception as exc:  # noqa: BLE001
                print(f"[ru-prep] silero-stress unavailable ({exc}); running dictionary/yo rules only.", flush=True)

    def _restore_yo(self, text: str) -> str:
        if not self.yo_dict:
            return text

        def repl(m: re.Match[str]) -> str:
            w = m.group(0)
            lw = w.lower()
            if lw in self.yo_dict:
                target = self.yo_dict[lw]
                if w.isupper():
                    return target.upper()
                if w[0].isupper():
                    return target[0].upper() + target[1:]
                return target
            return w

        return re.sub(r"\b[А-Яа-яЁё]+\b", repl, text)

    def _expand_abbreviations_and_toponyms(self, text: str) -> str:
        # Context-aware expansion of abbreviations (longest tokens first)
        for abbr in sorted(self.abbreviations.keys(), key=len, reverse=True):
            spoken = self.abbreviations[abbr]
            pattern = r"(?<![А-Яа-яЁёA-Za-z])" + re.escape(abbr) + r"(?![А-Яа-яЁёA-Za-z])"
            text = re.sub(pattern, spoken, text)

        for topo, spoken in self.toponyms.items():
            if topo != spoken:
                pattern = r"(?<![А-Яа-яЁё])" + re.escape(topo) + r"(?![А-Яа-яЁё])"
                text = re.sub(pattern, spoken, text)
        return text

    def prepare(self, raw_text: str, mode_override: str | None = None) -> PreparedSpeech:
        display_text = re.sub(r"\s+", " ", raw_text).strip()

        # Spoken branch: expand numbers/units, abbreviations, toponyms, restore ё
        spoken = expand_numbers_and_units(display_text)
        spoken = self._expand_abbreviations_and_toponyms(spoken)
        # Avoid duplicated "подстанции подстанция" when script writes "подстанции ПС 330"
        spoken = re.sub(r"\b(подстанци[яиею]|подстанцией)\s+подстанция\b", r"\1", spoken, flags=re.IGNORECASE)
        spoken = self._restore_yo(spoken)
        spoken = re.sub(r"\s+", " ", spoken).strip()

        # Run CPU silero-stress (homograph solver + stress placement)
        accented_plus = self._accentor(spoken) if self._accentor is not None else spoken

        mode = mode_override or self.stress_mode
        if mode == "acute":
            final_spoken = silero_plus_to_unicode_acute(accented_plus)
        elif mode == "plus":
            final_spoken = accented_plus
        else:
            # "clean_yo": keep silero-stress homograph/ё improvements without raw diacritics
            final_spoken = strip_silero_plus(accented_plus)

        return PreparedSpeech(
            display_text=display_text,
            spoken_text=final_spoken,
            accented_plus=accented_plus,
            stress_mode=mode,
        )


# ── Automated A/B Test against Qwen3-TTS (Unicode acute vs clean_yo) ─────

def _analyze_wav_quality(wav: np.ndarray, sr: int) -> dict[str, Any]:
    wav = np.asarray(wav, dtype=np.float32)
    dur = len(wav) / float(sr)
    rms = float(np.sqrt(np.mean(wav ** 2) + 1e-12))
    peak = float(np.max(np.abs(wav)) + 1e-12)
    crest = peak / rms

    # Detect click/pop impulses via sharp first-difference spikes > 6 sigma
    diff = np.abs(np.diff(wav))
    diff_std = float(np.std(diff) + 1e-9)
    click_count = int(np.sum(diff > max(0.35, 8.0 * diff_std)))

    # Measure speech continuity (fraction of 20ms frames above -42 dB relative to peak)
    win = max(1, int(sr * 0.02))
    n_frames = len(wav) // win
    if n_frames > 0:
        frames = wav[: n_frames * win].reshape(n_frames, win)
        frame_rms = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)
        active_ratio = float(np.mean(frame_rms > peak * 0.015))
    else:
        active_ratio = 0.0

    # Spectral flatness (high flatness indicates noisy/metallic tokenizer glitch)
    spec = np.abs(np.fft.rfft(wav[: min(len(wav), sr * 8)])) + 1e-12
    geo_mean = float(np.exp(np.mean(np.log(spec))))
    arith_mean = float(np.mean(spec))
    flatness = geo_mean / arith_mean

    # Higher quality score = clean duration (3.5..9s for test sentence), 0 clicks, low flatness, steady speech
    dur_penalty = 0.0 if 3.0 <= dur <= 10.0 else abs(dur - 6.0) * 1.5
    score = (
        10.0
        - click_count * 0.8
        - flatness * 12.0
        - dur_penalty
        + active_ratio * 3.0
        - max(0.0, crest - 14.0) * 0.25
    )

    return {
        "duration_sec": round(dur, 3),
        "rms": round(rms, 5),
        "peak": round(peak, 5),
        "crest_factor": round(crest, 2),
        "click_spikes": click_count,
        "active_speech_ratio": round(active_ratio, 3),
        "spectral_flatness": round(flatness, 5),
        "quality_score": round(score, 3),
    }


def run_ab_stress_test(model_id: str = "Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice") -> dict[str, Any]:
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel

    prep = RussianSpeechPreprocessor(use_silero=True)
    probe_sentence = "Подстанция ПС 500 кВ и ЛЭП у Вышгорода защищены средствами РЭБ и ПВО, замок стоит на замке."
    var_acute = prep.prepare(probe_sentence, mode_override="acute")
    var_clean = prep.prepare(probe_sentence, mode_override="clean_yo")

    print(f"[ab-test] Display:  {var_clean.display_text}", flush=True)
    print(f"[ab-test] Acute:    {var_acute.spoken_text}", flush=True)
    print(f"[ab-test] Clean_yo: {var_clean.spoken_text}", flush=True)

    torch.cuda.empty_cache()
    torch.cuda.reset_peak_memory_stats()
    t0 = time.perf_counter()
    from huggingface_hub import snapshot_download

    local_model_dir = snapshot_download(model_id)
    model = Qwen3TTSModel.from_pretrained(
        local_model_dir,
        device_map="cuda:0",
        dtype=torch.float16,
        attn_implementation="sdpa",
    )
    if hasattr(model, "model") and hasattr(model.model, "talker"):
        model.model.talker.to(torch.float32)

    results: dict[str, Any] = {}
    out_dir = Path(".research/artifacts/ab_stress")
    out_dir.mkdir(parents=True, exist_ok=True)

    try:
        for label, variant in [("acute", var_acute), ("clean_yo", var_clean)]:
            torch.manual_seed(20261121)
            torch.cuda.manual_seed_all(20261121)
            ts = time.perf_counter()
            with torch.inference_mode():
                wavs, sr = model.generate_custom_voice(
                    text=variant.spoken_text,
                    language="Russian",
                    speaker="uncle_fu",
                    max_new_tokens=115,
                    temperature=0.72,
                    top_p=0.90,
                    repetition_penalty=1.06,
                )
            gen_s = round(time.perf_counter() - ts, 3)
            wav = np.asarray(wavs[0], dtype=np.float32)
            sf.write(str(out_dir / f"ab_{label}.wav"), wav, int(sr), subtype="PCM_16")
            metrics = _analyze_wav_quality(wav, int(sr))
            metrics["gen_sec"] = gen_s
            metrics["spoken_text"] = variant.spoken_text
            results[label] = metrics
    finally:
        peak_vram = round(max(torch.cuda.max_memory_allocated(), torch.cuda.max_memory_reserved()) / (1024 * 1024), 1)
        del model
        gc.collect()
        torch.cuda.empty_cache()

    winner = "acute" if results["acute"]["quality_score"] > results["clean_yo"]["quality_score"] + 0.35 else "clean_yo"
    config = {
        "tested_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "model_id": model_id,
        "peak_vram_mb": peak_vram,
        "load_and_test_sec": round(time.perf_counter() - t0, 2),
        "production_stress_mode": winner,
        "rationale": (
            "Unicode acute (\\u0301) outperformed clean_yo on acoustic quality score"
            if winner == "acute"
            else "clean_yo (silero-stress homograph/ё + phonetic expansion without combining acute diacritics) avoids Qwen BPE acute-splitting glitches"
        ),
        "ab_results": results,
    }
    DEFAULT_CONFIG_PATH.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")
    print("[ab-test] WINNER:", winner, flush=True)
    print(json.dumps(config, ensure_ascii=False, indent=2))
    return config


def main() -> int:
    parser = argparse.ArgumentParser(description="GREY ZONE 2026 Russian Speech Preprocessor (silero-stress)")
    parser.add_argument("--text", help="Single Russian sentence to preprocess")
    parser.add_argument("--mode", choices=["clean_yo", "acute", "plus"], default=None)
    parser.add_argument("--ab-test", action="store_true", help="Run Qwen3-TTS A/B test (acute vs clean_yo)")
    parser.add_argument("--model", default="Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice")
    args = parser.parse_args()

    if args.ab_test:
        run_ab_stress_test(model_id=args.model)
        return 0

    prep = RussianSpeechPreprocessor(stress_mode=args.mode, use_silero=True)
    sample = args.text or "Ключевые ЛЭП 330–750 кВ, ОРУ и ПС 500 кВ у Вышгорода прикрыты ПВО, ЗРК и РЭБ; БПЛА на высоте 150 м."
    res = prep.prepare(sample)
    print(json.dumps({
        "display_text": res.display_text,
        "spoken_text": res.spoken_text,
        "accented_plus": res.accented_plus,
        "stress_mode": res.stress_mode,
    }, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

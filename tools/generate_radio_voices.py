#!/usr/bin/env python3
"""
GREY ZONE 2026 — Offline Walkie-Talkie RU/EN Radio Voice Generator (Stage 4)
Generates crisp military walkie-talkie MP3 clips into `assets/audio/radio/{ru,en}/`
plus `assets/audio/radio/manifest.json`.

Guarantees:
- Uses `C:\\Project\\radar\\bin\\ffmpeg.exe` & `ffprobe.exe` with `CREATE_NO_WINDOW`.
- Strict 8.0s timeout per `edge-tts` call; instant zero-hang fallback to local Windows
  WinRT (`Microsoft Pavel` male RU) + SAPI (`System.Speech.Synthesis.SpeechSynthesizer`)
  batch synthesis so full pack finishes in < 45 seconds offline.
- Every clip has: 35 ms opening PTT click -> 340..3150 Hz bandpass + walkie-talkie
  saturation & compression + -34 dB radio static bed -> 50 ms closing squelch tail ->
  EBU R128 `loudnorm=I=-16:TP=-1.5:LRA=7`, 48 kbps mono MP3 (< 1.5 MB total).
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import random
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT_DIR / "assets" / "audio" / "radio"
RADAR_BIN = Path(r"C:\Project\radar\bin")
FFMPEG_BIN = str(RADAR_BIN / "ffmpeg.exe") if (RADAR_BIN / "ffmpeg.exe").exists() else "ffmpeg"
FFPROBE_BIN = str(RADAR_BIN / "ffprobe.exe") if (RADAR_BIN / "ffprobe.exe").exists() else "ffprobe"
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000 if os.name == "nt" else 0)

# Role vocal tuning (pitch_ratio via asetrate, tempo_ratio via atempo)
ROLE_PROFILES = {
    "hq":       {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-ChristopherNeural", "ru_pitch": 0.94, "ru_tempo": 1.04, "en_pitch": 0.80, "en_tempo": 1.05},
    "operator": {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-GuyNeural",         "ru_pitch": 1.03, "ru_tempo": 1.10, "en_pitch": 0.85, "en_tempo": 1.10},
    "fpv":      {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-GuyNeural",         "ru_pitch": 1.05, "ru_tempo": 1.12, "en_pitch": 0.86, "en_tempo": 1.12},
    "assault":  {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-GuyNeural",         "ru_pitch": 1.01, "ru_tempo": 1.11, "en_pitch": 0.84, "en_tempo": 1.11},
    "armor":    {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-ChristopherNeural", "ru_pitch": 0.92, "ru_tempo": 1.06, "en_pitch": 0.79, "en_tempo": 1.06},
    "sapper":   {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-ChristopherNeural", "ru_pitch": 0.97, "ru_tempo": 1.07, "en_pitch": 0.82, "en_tempo": 1.07},
    "recon":    {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-GuyNeural",         "ru_pitch": 1.04, "ru_tempo": 1.09, "en_pitch": 0.86, "en_tempo": 1.09},
    "supply":   {"ru_edge": "ru-RU-DmitryNeural", "en_edge": "en-US-ChristopherNeural", "ru_pitch": 0.95, "ru_tempo": 1.06, "en_pitch": 0.81, "en_tempo": 1.06},
}

RADIO_CLIPS = [
    # ── Bakhmut Tactical Conveyor & Key Match Events ──
    {
        "id": "bakhmut_start",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ",
        "callsign_en": "HQ",
        "ru": "Штаб на связи. Сектор Бахмут. Разведка вперёд, начинаем зачистку кварталов.",
        "en": "Command online. Sector Bakhmut. Recon forward, begin clearing urban blocks.",
    },
    {
        "id": "tact1_recon",
        "role": "recon",
        "allowAt4x": False,
        "callsign_ru": "РАЗВЕДКА",
        "callsign_en": "RECON",
        "ru": "Птичка в небе! Вскрываю квадрат, даю целеуказание по опорному пункту.",
        "en": "Recon bird airborne! Scanning sector, relaying coordinates on the strongpoint.",
    },
    {
        "id": "tact1_satellite",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ",
        "callsign_en": "HQ",
        "ru": "Штаб: спутниковый снимок принят, позиции противника вскрыты.",
        "en": "Command: satellite pass complete, hostile positions exposed.",
    },
    {
        "id": "tact2_hq_arty",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ-АРТА",
        "callsign_en": "HQ-ARTY",
        "ru": "Штаб: батарея, беглым по укрепрайону! Огонь!",
        "en": "Command: artillery battery, rapid salvo on the strongpoint! Fire!",
    },
    {
        "id": "tact2_hq_arty_veh",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ-АРТА",
        "callsign_en": "HQ-ARTY",
        "ru": "Штаб: батарея, беглым по району техники! Огонь!",
        "en": "Command: artillery battery, rapid salvo on enemy armor sector! Fire!",
    },
    {
        "id": "tact2_hq_missile",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ-КР",
        "callsign_en": "HQ-STRIKE",
        "ru": "Штаб: пуск крылатой ракеты по узлу обороны. Ждите прилёт!",
        "en": "Command: cruise missile away on defensive node. Standby for impact!",
    },
    {
        "id": "tact2_hq_missile_veh",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ-КР",
        "callsign_en": "HQ-STRIKE",
        "ru": "Штаб: пуск крылатой ракеты по бронетехнике. Ждите прилёт!",
        "en": "Command: cruise missile away on enemy armor. Standby for impact!",
    },
    {
        "id": "tact2_mortar",
        "role": "operator",
        "allowAt4x": False,
        "callsign_ru": "МИНОМЁТ",
        "callsign_en": "MORTAR",
        "ru": "Миномёт к бою! Навесной по укрепрайону, выстрел!",
        "en": "Mortar crew set! High-angle shell on strongpoint, shot out!",
    },
    {
        "id": "tact2_fpv",
        "role": "fpv",
        "allowAt4x": False,
        "callsign_ru": "ОПЕРАТОР ФПВ",
        "callsign_en": "FPV CREW",
        "ru": "Оператор ФПВ: дрон пошёл на цель, захожу с кормы!",
        "en": "FPV operator: drone inbound on target, diving on rear deck!",
    },
    {
        "id": "tact2_fpv_pos",
        "role": "fpv",
        "allowAt4x": False,
        "callsign_ru": "ОПЕРАТОР ФПВ",
        "callsign_en": "FPV CREW",
        "ru": "Оператор ФПВ: дрон пошёл на цель, бью по позиции!",
        "en": "FPV crew: drone inbound on target, hitting infantry position!",
    },
    {
        "id": "tact3_assault_bldg",
        "role": "assault",
        "allowAt4x": False,
        "callsign_ru": "ШТУРМ-1",
        "callsign_en": "STORM-1",
        "ru": "Штурмовая в здании! Этажи зачищены, держим периметр.",
        "en": "Assault squad inside the building! Floors clear, holding perimeter.",
    },
    {
        "id": "tact3_tank_fire",
        "role": "armor",
        "allowAt4x": False,
        "callsign_ru": "БРОНЯ",
        "callsign_en": "ARMOR",
        "ru": "Танк на прямой наводке! Бронебойным — выстрел!",
        "en": "Main battle tank on line of sight! Sabot — firing!",
    },
    {
        "id": "tact3_sapper_mine",
        "role": "sapper",
        "allowAt4x": False,
        "callsign_ru": "САПЁРЫ",
        "callsign_en": "SAPPERS",
        "ru": "Сапёры: минный заслон взведён, улица перекрыта.",
        "en": "Sappers: anti-armor mines armed, street approach sealed.",
    },
    {
        "id": "tact4_ambush",
        "role": "operator",
        "allowAt4x": False,
        "callsign_ru": "ЗАСАДА",
        "callsign_en": "AMBUSH",
        "ru": "Расчёт из засады: цель открылась, работаем на поражение!",
        "en": "Ambush crew: target exposed, engaging to destroy!",
    },
    {
        "id": "tact5_supply",
        "role": "supply",
        "allowAt4x": False,
        "callsign_ru": "ТЫЛ",
        "callsign_en": "LOGISTICS",
        "ru": "Грузовик снабжения на точке, ящики БК переданы.",
        "en": "Supply truck on station, ammunition crates handed off.",
    },
    {
        "id": "enemy_turn",
        "role": "hq",
        "allowAt4x": False,
        "callsign_ru": "ШТАБ",
        "callsign_en": "HQ",
        "ru": "Внимание в эфире: движение противника в секторе, держать укрытия!",
        "en": "All callsigns: hostile movement in sector, hold your cover!",
    },
    {
        "id": "bakhmut_victory",
        "role": "hq",
        "allowAt4x": True,
        "callsign_ru": "ШТАБ",
        "callsign_en": "HQ",
        "ru": "Штаб: укрепрайон взят, сектор полностью под нашим контролем. С победой!",
        "en": "Command: strongpoint secured, sector is under full control. Victory is ours!",
    },
    # ── 5 Demo Showcase Scenes ("Смотреть бой") ──
    {
        "id": "demo_s1_breach",
        "role": "assault",
        "allowAt4x": True,
        "callsign_ru": "ШТУРМ-1",
        "callsign_en": "STORM-1",
        "ru": "Штурм-один: под прикрытием БТР входим в высотку! Закрепляемся на этажах!",
        "en": "Storm One: advancing under APC fire into the high-rise! Securing upper floors!",
    },
    {
        "id": "demo_s2_mortar",
        "role": "operator",
        "allowAt4x": True,
        "callsign_ru": "МИНОМЁТ",
        "callsign_en": "MORTAR",
        "ru": "Миномётный расчёт: цель — опорный пункт в высотке! Заряжай... Выстрел!",
        "en": "Mortar crew: target strongpoint in the high-rise! Load shell... Shot out!",
    },
    {
        "id": "demo_s3_tank",
        "role": "armor",
        "allowAt4x": True,
        "callsign_ru": "БРОНЯ",
        "callsign_en": "ARMOR",
        "ru": "Броня на проспекте! Вижу технику противника по прямой — огонь!",
        "en": "Heavy armor on the avenue! Hostile vehicle dead ahead — main gun fire!",
    },
    {
        "id": "demo_s4_supply",
        "role": "supply",
        "allowAt4x": True,
        "callsign_ru": "ТЫЛ / ПТРК",
        "callsign_en": "SUPPLY / ATGM",
        "ru": "Закрепились на перекрёстке! Принимаем ящики БК с грузовика — ПТУР, пуск!",
        "en": "Crossroads secured! Offloading ammo crates from the truck — missile away!",
    },
    {
        "id": "demo_s5_fpv_in",
        "role": "fpv",
        "allowAt4x": True,
        "callsign_ru": "ФПВ-УДАР",
        "callsign_en": "FPV-STRIKE",
        "ru": "Оператор, цель танк! Заходи с кормы под решётку башни... Есть захват!",
        "en": "Operator, target tank! Dive from the rear under the turret cage... Target locked!",
    },
    {
        "id": "demo_s5_bda",
        "role": "recon",
        "allowAt4x": True,
        "callsign_ru": "ОБЪЕКТИВНЫЙ КОНТРОЛЬ",
        "callsign_en": "RECON BDA",
        "ru": "Объективный контроль: детонация боекомплекта. Цель уничтожена!",
        "en": "Recon drone overhead: ammunition cook-off confirmed. Target destroyed!",
    },
]


def write_ptt_and_squelch_wavs(tmp_dir: Path, sample_rate: int = 24000) -> tuple[Path, Path]:
    """Synthesize deterministic 35ms opening PTT click and 50ms closing squelch tail."""
    rng = random.Random(202604)
    ptt_path = tmp_dir / "_ptt_open_35ms.wav"
    sq_path = tmp_dir / "_squelch_close_50ms.wav"

    # 1. 35 ms PTT tangent click + brief carrier pop
    n_ptt = int(sample_rate * 0.035)
    ptt_samples = []
    for i in range(n_ptt):
        t = i / sample_rate
        env = math.exp(-t * 145.0)
        click = 0.52 * math.sin(2.0 * math.pi * (1860.0 - 24000.0 * t) * t) * env
        hiss = 0.16 * (rng.random() * 2.0 - 1.0) * math.exp(-abs(t - 0.016) * 120.0)
        val = max(-0.95, min(0.95, click + hiss))
        ptt_samples.append(int(val * 32767))

    with wave.open(str(ptt_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack(f"<{len(ptt_samples)}h", *ptt_samples))

    # 2. 50 ms closing walkie-talkie squelch burst + relay drop
    n_sq = int(sample_rate * 0.050)
    sq_samples = []
    prev = 0.0
    for i in range(n_sq):
        t = i / sample_rate
        env = math.sin(min(1.0, t / 0.050) * math.pi) ** 0.7
        white = rng.random() * 2.0 - 1.0
        # Simple high-mid resonant radio squelch color
        colored = 0.62 * white - 0.38 * prev
        prev = white
        drop_tone = 0.24 * math.sin(2.0 * math.pi * 1340.0 * t) * math.exp(-t * 95.0)
        val = max(-0.95, min(0.95, 0.42 * colored * env + drop_tone))
        sq_samples.append(int(val * 32767))

    with wave.open(str(sq_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(struct.pack(f"<{len(sq_samples)}h", *sq_samples))

    return ptt_path, sq_path


async def try_edge_tts_single(text: str, voice: str, out_file: Path) -> bool:
    """Attempt a single edge-tts synthesis with a strict 8.0s timeout."""
    try:
        import edge_tts  # type: ignore
    except Exception:
        return False

    try:
        comm = edge_tts.Communicate(text, voice)
        await asyncio.wait_for(comm.save(str(out_file)), timeout=8.0)
        return out_file.exists() and out_file.stat().st_size > 256
    except Exception:
        return False


def synthesize_batch_windows_local(jobs: list[dict], tmp_dir: Path) -> None:
    """
    Instant zero-network batch synthesis on Windows:
    - Uses WinRT `Windows.Media.SpeechSynthesis.SpeechSynthesizer` (`Microsoft Pavel` male RU) when available.
    - Uses `System.Speech.Synthesis.SpeechSynthesizer` (`Microsoft Zira Desktop` EN / `Irina` RU fallback).
    Runs in ONE single hidden PowerShell process (< 6 seconds for all 40 clips!).
    """
    manifest_in = tmp_dir / "_sapi_jobs.json"
    manifest_in.write_text(json.dumps(jobs, ensure_ascii=False, indent=2), encoding="utf-8")

    ps_script = tmp_dir / "_run_local_tts.ps1"
    ps_script.write_text(
        r"""
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech

$sapi = New-Object System.Speech.Synthesis.SpeechSynthesizer
$sapiVoices = $sapi.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo }
$sapiRu = ($sapiVoices | Where-Object { $_.Culture.Name -like 'ru*' } | Select-Object -First 1).Name
$sapiEn = ($sapiVoices | Where-Object { $_.Culture.Name -like 'en*' } | Select-Object -First 1).Name

$winrtSynth = $null
$winrtRuMale = $null
try {
  $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media, ContentType = WindowsRuntime]
  $null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $winrtSynth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $winrtRuMale = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices |
    Where-Object { $_.Language -like 'ru*' -and $_.Gender -eq [Windows.Media.SpeechSynthesis.VoiceGender]::Male } |
    Select-Object -First 1
} catch {
  $winrtSynth = $null
  $winrtRuMale = $null
}

function Invoke-WinRtAwait($AsyncOp, [Type]$ResultType) {
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  })[0]
  $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
  $netTask = $asTask.Invoke($null, @($AsyncOp))
  $netTask.Wait(8000) | Out-Null
  return $netTask.Result
}

$jobsJson = Get-Content -Raw -Encoding UTF8 $args[0] | ConvertFrom-Json
foreach ($job in $jobsJson) {
  $outWav = [string]$job.wav
  $txt = [string]$job.text
  $lang = [string]$job.lang

  if ($lang -eq 'ru' -and $winrtSynth -ne $null -and $winrtRuMale -ne $null) {
    $winrtSynth.Voice = $winrtRuMale
    $stream = Invoke-WinRtAwait ($winrtSynth.SynthesizeTextToStreamAsync($txt)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
    $size = [uint32]$stream.Size
    $reader = New-Object Windows.Storage.Streams.DataReader($stream.GetInputStreamAt(0))
    $null = Invoke-WinRtAwait ($reader.LoadAsync($size)) ([uint32])
    $bytes = New-Object byte[] $size
    $reader.ReadBytes($bytes)
    [System.IO.File]::WriteAllBytes($outWav, $bytes)
    $reader.Dispose()
    $stream.Dispose()
  } else {
    if ($lang -eq 'ru' -and $sapiRu) { $sapi.SelectVoice($sapiRu) }
    elseif ($lang -eq 'en' -and $sapiEn) { $sapi.SelectVoice($sapiEn) }
    $sapi.Rate = 1
    $sapi.Volume = 100
    $sapi.SetOutputToWaveFile($outWav)
    $sapi.Speak($txt)
    $sapi.SetOutputToNull()
  }
}
$sapi.Dispose()
if ($winrtSynth -ne $null) { $winrtSynth.Dispose() }
""",
        encoding="utf-8",
    )

    subprocess.run(
        [
            "powershell.exe",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(ps_script),
            str(manifest_in),
        ],
        check=True,
        creationflags=CREATE_NO_WINDOW,
        timeout=60,
    )


def process_walkie_talkie_mp3(
    raw_audio: Path,
    ptt_wav: Path,
    sq_wav: Path,
    out_mp3: Path,
    pitch_ratio: float,
    tempo_ratio: float,
) -> None:
    """
    Master raw speech through tactical walkie-talkie DSP chain via portable FFmpeg:
    35 ms PTT -> 340..3150 Hz bandpass + radio overdrive/compression + -34 dB static bed ->
    50 ms closing squelch -> EBU R128 loudnorm (-16 LUFS, -1.5 dBTP), 48 kbps mono MP3.
    """
    sr = 24000
    adj_rate = max(12000, min(36000, int(round(sr * pitch_ratio))))
    # Compensate tempo so pitch shift does not drag duration
    eff_tempo = max(0.60, min(1.85, tempo_ratio / max(0.55, pitch_ratio)))

    voice_chain = (
        f"[1:a]aresample={sr},aformat=sample_fmts=fltp:sample_rates={sr}:channel_layouts=mono,"
        f"silenceremove=start_periods=1:start_threshold=-42dB:stop_periods=-1:stop_threshold=-44dB:stop_duration=0.18,"
        f"asetrate={adj_rate},aresample={sr},atempo={eff_tempo:.4f},"
        f"highpass=f=340:poles=2,lowpass=f=3150:poles=2,"
        f"equalizer=f=1350:t=q:w=1.2:g=4.5,"
        f"alimiter=limit=0.55:level=false,acompressor=threshold=-21dB:ratio=5:attack=4:release=65:makeup=4.5[vox];"
        f"anoisesrc=color=white:r={sr}:a=0.020:d=15,highpass=f=420,lowpass=f=3050[hiss];"
        f"[vox][hiss]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[body];"
        f"[0:a]aresample={sr},aformat=sample_fmts=fltp:sample_rates={sr}:channel_layouts=mono[ptt];"
        f"[2:a]aresample={sr},aformat=sample_fmts=fltp:sample_rates={sr}:channel_layouts=mono[sq];"
        f"[ptt][body][sq]concat=n=3:v=0:a=1,"
        f"loudnorm=I=-16:TP=-1.5:LRA=7,aresample={sr}[out]"
    )

    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        FFMPEG_BIN,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(ptt_wav),
        "-i",
        str(raw_audio),
        "-i",
        str(sq_wav),
        "-filter_complex",
        voice_chain,
        "-map",
        "[out]",
        "-ac",
        "1",
        "-ar",
        str(sr),
        "-c:a",
        "libmp3lame",
        "-b:a",
        "48k",
        str(out_mp3),
    ]
    subprocess.run(cmd, check=True, creationflags=CREATE_NO_WINDOW, timeout=20)


def probe_duration_sec(mp3_path: Path) -> float:
    res = subprocess.run(
        [
            FFPROBE_BIN,
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(mp3_path),
        ],
        check=True,
        capture_output=True,
        text=True,
        creationflags=CREATE_NO_WINDOW,
        timeout=10,
    )
    return round(float(res.stdout.strip()), 3)


def main() -> int:
    t0 = time.perf_counter()
    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    (OUT_DIR / "ru").mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "en").mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="gz_radio_") as td:
        tmp_dir = Path(td)
        ptt_wav, sq_wav = write_ptt_and_squelch_wavs(tmp_dir)

        # Probe edge-tts once with strict 8s timeout; if blocked/offline, switch immediately to local batch!
        probe_out = tmp_dir / "_edge_probe.mp3"
        edge_ok = asyncio.run(
            try_edge_tts_single("Проверка связи.", "ru-RU-DmitryNeural", probe_out)
        )
        engine_used = "edge-tts" if edge_ok else "windows-local-sapi-winrt"
        print(f"[radio-gen] TTS backend selected: {engine_used}")

        pending_local_jobs: list[dict] = []
        raw_map: dict[tuple[str, str], Path] = {}

        for clip in RADIO_CLIPS:
            cid = clip["id"]
            role = ROLE_PROFILES[clip["role"]]
            for lang in ("ru", "en"):
                raw_path = tmp_dir / f"raw_{lang}_{cid}.wav"
                raw_map[(lang, cid)] = raw_path
                if edge_ok:
                    edge_mp3 = tmp_dir / f"edge_{lang}_{cid}.mp3"
                    voice = role["ru_edge"] if lang == "ru" else role["en_edge"]
                    ok = asyncio.run(try_edge_tts_single(clip[lang], voice, edge_mp3))
                    if ok:
                        raw_map[(lang, cid)] = edge_mp3
                        continue
                    edge_ok = False  # Stop retrying blocked network
                pending_local_jobs.append(
                    {"id": cid, "lang": lang, "text": clip[lang], "wav": str(raw_path)}
                )

        if pending_local_jobs:
            synthesize_batch_windows_local(pending_local_jobs, tmp_dir)

        manifest_clips: dict[str, dict] = {}
        total_bytes = 0

        for clip in RADIO_CLIPS:
            cid = clip["id"]
            role_cfg = ROLE_PROFILES[clip["role"]]
            entry = {
                "id": cid,
                "role": clip["role"],
                "allowAt4x": bool(clip["allowAt4x"]),
                "callsign": {"ru": clip["callsign_ru"], "en": clip["callsign_en"]},
                "text": {"ru": clip["ru"], "en": clip["en"]},
                "files": {},
                "durationSec": {},
            }
            for lang in ("ru", "en"):
                raw_audio = raw_map[(lang, cid)]
                out_mp3 = OUT_DIR / lang / f"{cid}.mp3"
                # Only apply strong formant pitch-down on local female SAPI EN voice; Pavel RU is already male!
                if engine_used == "edge-tts":
                    pitch = 1.0 if clip["role"] == "hq" else 1.03
                    tempo = 1.05 if clip["role"] == "hq" else 1.10
                else:
                    pitch = role_cfg["ru_pitch"] if lang == "ru" else role_cfg["en_pitch"]
                    tempo = role_cfg["ru_tempo"] if lang == "ru" else role_cfg["en_tempo"]

                process_walkie_talkie_mp3(raw_audio, ptt_wav, sq_wav, out_mp3, pitch, tempo)
                dur = probe_duration_sec(out_mp3)
                size_b = out_mp3.stat().st_size
                total_bytes += size_b
                entry["files"][lang] = f"./assets/audio/radio/{lang}/{cid}.mp3"
                entry["durationSec"][lang] = dur
            manifest_clips[cid] = entry

        manifest = {
            "version": 2,
            "engine": engine_used,
            "sampleRate": 24000,
            "bitrateKbps": 48,
            "loudnessTargetLufs": -16.0,
            "totalFiles": len(RADIO_CLIPS) * 2,
            "totalBytes": total_bytes,
            "clips": manifest_clips,
        }
        manifest_path = OUT_DIR / "manifest.json"
        manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        total_bytes += manifest_path.stat().st_size

    elapsed = time.perf_counter() - t0
    max_bytes = int(1.5 * 1024 * 1024)
    print(
        f"[radio-gen] DONE in {elapsed:.1f}s: {len(RADIO_CLIPS) * 2} clips, "
        f"total={total_bytes / 1024:.1f} KB (limit 1536 KB)"
    )
    if total_bytes > max_bytes:
        raise RuntimeError(f"Radio pack exceeded 1.5 MB limit: {total_bytes} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())

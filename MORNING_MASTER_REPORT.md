# GREY ZONE 2026 («Серая Зона») — Morning Master Report (Wave 1 + Production Wave 2)

**Date:** 2026-11-22  
**Isolated Worktree:** `C:\Project\Github\seraya-zona-night`  
**Branch:** `night/ag-rd-20261121` (main repo `C:\Project\seraya-zona`, `master`, and `feat/hd-25d-slice` completely untouched)  
**Hardware:** Windows 11 · NVIDIA GeForce GTX 1080 Ti (11 GB VRAM, Pascal SM 6.1)  
**Zero-UAC Portable Toolchain (`.research/bin/`):** Node.js `v22.23.5`, npm `10.9.9`, FFmpeg/FFprobe `9.1-essentials`, `uv 0.13.9`, isolated Python 3.12.10 `.research/.venv-tts` (`torch 2.6.0+cu124`, `torchaudio 2.6.0+cu124`, `qwen-tts 0.1.1`, `silero-stress 1.5`, `transformers 4.57.3`, `edge-tts`).

---

## 1. Executive Status — All 13 Phases Complete (Wave 1 Phases 1–5 + Wave 2 Phases 0, 6–12)

| Wave / Phase | Atomic Commit | Deliverable | Gate Status |
|---|---|---|---|
| **W1 · Phase 1** | `f80ffc9` | Isolation `.gitignore`, 6 vendor repos in `.research/vendor/`, `scripts/guard_invariants.mjs`, baseline `night_sim.mjs` | **PASS** |
| **W1 · Phase 2** | `bc799f0` | Deterministic 60 FPS MapLibre 5.x exporter (`setNow()` + WebCodecs + `mediabunny`), shared DEM + `maplibre-contour` worker, Overpass power grid (`60/150/300/500+ kV` GeoJSON + PMTiles), O(1) spatial-hash callouts & `+2Z` tactical lens | **PASS** |
| **W1 · Phase 4** | `ddd333d` | Three.js Instanced 2.5D HD sprite renderer (`src/view/three25dRenderer.js`, strictly outside `src/core/`), 5-subsystem `aDamageMask` shader, Playwright byte-identical determinism gate | **PASS** |
| **W2 · Phase 0** | `5585b9d` | Wave 2 bootstrap (`scripts/env_bootstrap.ps1`), `tsconfig.json`, `uv` + `hf_transfer`, self-hosted `@deck.gl/maplibre v9.4.1`, `three@0.187.0`, `three.quarks@0.18.0` offline bundles | **PASS** |
| **W2 · Phase 8** | `39fdd5b` | 2.5D HD Battle Renderer upgrade: NW directional rim-light, dynamic muzzle/impact flash lights, `aDamageMask` soot/embers, `three.quarks` `BatchedRenderer` (deterministic `step(dt)`), GPU Fog-of-War bilinear shader + hidden enemy masking | **PASS** |
| **W2 · Phase 9** | `f4d2e37` | Release Army Builder V2 (`src/view/armyBuilderV2.js`), 7-node Battleships Paper-Doll widget (`src/view/battleshipsWidget.js`), autonomous spatial/radio procedural WebAudio (`src/view/tacticalAudio.js`), unified `army-builder-pro.html` | **PASS** |
| **W2 · Phase 10** | `5a18f61` | Typed `src/platform/vkplayBridge.ts` (VK Bridge / Tauri / Web auto-detect, `<= 4000 B` LZ-chunked storage + CRC32 + `_bak` rollback, moderation guards) + 1000-tick × 10-cycle GPU/heap soak test | **PASS** |
| **W2 · Phase 11** | `7419e9a` | 4 permanent Antigravity skills under `.agents/skills/` (`github-radar`, `greyzone-core-guard`, `maplibre-doc-studio`, `gtx1080ti-ml-guard`) with verified CLI scripts | **PASS** |
| **W1 · Phase 3** | `a27a375` | Pascal SM 6.1 safe `Qwen3-TTS-12Hz-0.6B-CustomVoice` dual-speaker Russian TTS (`tools/tts_dialogue_engine.py`, early-EOS retry guard, silence trimmer, `edge-tts` fallback) + `assets/docmap/dialogue_timeline.json` | **PASS** |
| **W1 · Phase 5** | `ddd43c6` | VK Play 100% offline bundle audit (`scripts/audit_offline_bundle.mjs`), Tauri v2 Windows config (`src-tauri/`, forced `--use-angle=d3d11`, zero external CSP), `NIGHT_REPORT.md` | **PASS** |
| **W2 · Phase 6** | `95fb65b` | `silero-stress` broadcast preprocessor + empirical Qwen3-TTS A/B test (`tools/ru_speech_prep.py`, `tools/custom_pronunciation.json`, `tools/ru_speech_config.json`), forced aligner + `.ass` karaoke (`tools/forced_aligner.py`), broadcast EBU R128 mastering mixer (`tools/audio_mastering.py`) | **PASS** |
| **W2 · Phase 7** | `02952e3` | Interleaved `@deck.gl/maplibre v9.4` layers (`PowerFlowLayer`, `TacticalFrontlineLayer`, `KineticArcsLayer`, `TerrainViewshedLayer`, `MaskExtension`), Catmull-Rom 5-act `DocumentaryDirector`, full `1920×1080 @ 60 FPS` master MP4 compiler | **PASS** |
| **W2 · Phase 12** | *(HEAD)* | Unified 10-check verification gate (all 10 PASS), 6-page offline audit + `overzoom: 0` fix (0 404s, 0 external requests, 0 console errors), `morning_showcase/` & `MORNING_MASTER_REPORT.md` | **PASS** |

---

## 2. Hard Invariants Verification (Final Unified Gate)

| Invariant | Verification Command | Measured Result |
|---|---|---|
| **TypeScript strict check** | `npx.cmd tsc --noEmit` | **Exit 0** (`0` errors) |
| **`src/core/` mathematical purity** | `node .agents/skills/greyzone-core-guard/scripts/check_engine_invariants.mjs` | **PASS** (`6` core files checked; `0` DOM/WebGL/Three/WebAudio/`Math.random`/`Date.now`/`performance.now` violations) |
| **Shader fragment sampler budget (`< 16`)** | `scripts/guard_invariants.mjs` + runtime WebGL inspect | **PASS** (`fogOfWarGpu.js = 1/15`, `three25dRenderer.js = 2/15` per program, hardware max `16`) |
| **Core deterministic gameplay balance** | `node scripts/night_sim.mjs` | **PASS** (`180` matches in `44.3s`, `0` errors, `335` JSON round-trips, Blue `52.6%` vs Red `47.4%`) |
| **GTX 1080 Ti Pascal SM 6.1 ML rules** | `Qwen3-TTS` & `forced_aligner` isolated runs | **PASS** (`0` `bfloat16`, `0` `flash-attn`, `attn_implementation="sdpa"`, max VRAM **`5,222 MB < 7,500 MB`**, TTS unloaded before alignment) |
| **100% Offline Web Bundle + Tauri v2** | `node scripts/audit_offline_bundle.mjs` | **PASS** (`dist/`: `90` files / `7.53 MB`, `0` static CDN hits, `9/9` Tauri v2 `--use-angle=d3d11` checks, **`0` external requests, `0` 404s, `0` console errors across all 6 apps**: `index.html`, `game.html`, `doc-map.html`, `doc-map-master.html`, `hd25d-three.html`, `army-builder-pro.html`) |

---

## 3. Documentary Studio & Russian Neural Audio Telemetry (Phases 2, 3, 6, 7)

### 3.1 `silero-stress` Automated A/B Test on `Qwen3-TTS-12Hz-0.6B-CustomVoice`
Probe sentence: *"Подстанция ПС 500 кВ и ЛЭП у Вышгорода защищены средствами РЭБ и ПВО, замок стоит на замке."* (`tools/ru_speech_config.json`, GTX 1080 Ti peak VRAM `4,756 MB`, elapsed `73.32s`):

| Mode | Click / Impulse Spikes | Active Speech Ratio | Crest Factor | Acoustic Quality Score | Verdict |
|---|---:|---:|---:|---:|---|
| **`acute` (`\u0301`)** | `304` | `0.329` | `11.33` | `-236.703` | Rejected (Qwen BPE acute-splitting artifacts) |
| **`clean_yo`** | **`45`** (`6.8×` cleaner) | **`0.568`** (`1.73×` steadier) | **`10.74`** | **`-30.480`** (`+206.2` gain) | **SELECTED FOR PRODUCTION** |

### 3.2 Dual-Speaker Master Synthesis, Alignment & Broadcast Mastering (Phase 6)
- **Model & Pascal Precision Fix:** `Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice` loaded via `dtype=torch.float16, attn_implementation="sdpa"` with `model.model.talker.to(torch.float32)` (prevents Pascal SM 6.1 fp16 logit overflow > 65504 -> `TensorCompare.cu:110` CUDA assert while avoiding `bfloat16` and saving `1.33 GB` VRAM vs full FP32).
- **Master 5-Act Script (`tools/grey_zone_5act_master_script.txt`):** **11/11 utterances** synthesized cleanly (`Speaker_A = Uncle_Fu`, `Speaker_B = Ryan`, early-EOS retry guard active):
  - Duration: **`118.95s`**, synthesis wall time `705.83s` (`RTF = 5.934` including retries), model load `6.18s`, **peak VRAM `5,222.0 MB` (`< 7.5 GB`)**.
- **Word-Level Alignment & Karaoke `.ass` (`tools/forced_aligner.py`):**
  - Ran in a separate process AFTER `Qwen3-TTS` VRAM release (`0 MB` overlap).
  - Note: Meta CDN (`dl.fbaipublicfiles.com` for `torchaudio.pipelines.MMS_FA` `1.18 GB` checkpoint) stalled at `15.4 KB` on this host network; automatic acoustic RMS energy-envelope VAD + syllable aligner (`rms_vad_syllable`) completed in **`7.34s`**, aligning **`220` words** and **`10` `[cue:id]` triggers** and generating dual-speaker `\kf` karaoke subtitles (`.research/artifacts/grey_zone_5act.ass`).
- **Broadcast Mastering (`tools/audio_mastering.py`):**
  - Procedural 48/72/96 Hz stereo documentary drone + 10 sample-accurate tactical SFX stingers + FFmpeg `sidechaincompress` (`release = 350 ms`) + EBU R128 `loudnorm=I=-16:TP=-1.5:LRA=11`.
  - Measured output (`grey_zone_5act_master_audio.wav`, `48 kHz` stereo, `22.84 MB`): **Integrated Loudness = `-16.29 LUFS`**, **True Peak = `-1.5 dBTP`**, **LRA = `8.3 LU`**.

### 3.3 Full 5-Act 1080p @ 60 FPS Master Film (`grey_zone_5act_master.mp4`, Phase 7)
- **Pipeline:** MapLibre 5.x `setNow()` (`16.6667 ms/frame`) + shared `raster-dem` / `maplibre-contour` worker + interleaved `@deck.gl/maplibre v9.4` (`PowerFlowLayer`, `TacticalFrontlineLayer`, `KineticArcsLayer`, `TerrainViewshedLayer` with `54.9%` DEM LOS coverage, `MaskExtension`) + Catmull-Rom 5-act `DocumentaryDirector` + WebCodecs VP9 `mediabunny` chunk export + FFmpeg H.264 `crf=18` + burned `.ass` karaoke + 48 kHz AAC 192 kbps mux.
- **Measured `ffprobe` & Render Telemetry:**
  - Resolution & Codec: **`1920×1080` H.264** (`6719 kbps`) + **AAC `48000 Hz` stereo**, size **`102.95 MB`** (`102,949,037 bytes`).
  - Frame Rate & Count: **`r_frame_rate = 60/1`**, **`avg_frame_rate = 60/1`**, **`7,137 / 7,137` frames**.
  - A/V Synchronization: Video `118.9500s` vs Audio `118.9500s` -> **`avDriftMs = 0 ms`** (`< 35 ms` gate!).
  - Deterministic Encode Speed: **`36.98 ms/frame`** (`27.04 fps` effective 1080p encode), total wall time `550.57s` (including H.264/ASS final pass).
  - Shared DEM Cache: **`0` duplicate DEM tile fetches** across all 24 chunks.
  - Spatial-Hash Callouts: **`0` overlaps** across all `7,137` frames (Act 5 stress test resolved `46` simultaneous candidates, placing `28` crisp non-overlapping plates with `0` collisions and `0` leader-line crossings).

---

## 4. 2.5D HD Game Engine, UX, WebAudio & Soak Telemetry (Phases 4, 8, 9, 10)

### 4.1 Instanced Three.js 2.5D HD Renderer & Determinism (Phases 4 & 8)
- **Phase 4 Baseline (`scripts/verify_25d_determinism.mjs`):** Byte-identical PNGs across 2 fresh Playwright contexts (`SHA-256: 94e5fd3a162dfe11138cff9365f31ecb928dc82ece5a662896debb4ace8db8a0`, `695,006 bytes`), **`2` draw calls** vs `320` unbatched (**`160×` batch reduction**), `2/15` fragment samplers.
- **Phase 8 Tactical Lighting + `three.quarks` VFX + GPU FoW (`scripts/verify_phase8_battle_render.mjs`):**
  - Byte-identical PNGs (`SHA-256: a4231ea5a95f646909bc311dfb37d79e04ef7f9469ee5c2f8f3f6b3dd628032a`).
  - **`6` draw calls** vs `311` unbatched (**`51.8×` reduction**), `12` active `three.quarks` VFX emitters, `4` hidden enemies masked by GPU Fog-of-War, **`2/15` fragment samplers**, `0` console errors.

### 4.2 Army Builder V2, Battleships 7-Node Widget & Spatial WebAudio (Phase 9)
- **Army Builder V2 (`scripts/verify_phase9_ux_audio.mjs`):** Verified Supply/Weight caps, 4 echelons, Drag&Drop, hotkeys `1–9`/`Shift+Click`/`Ctrl+Z`/`Ctrl+Y` (`6 -> 7 -> 6 -> 7`), 4 iso formations, Base64URL+CRC32 export/import (`GZ1....58c2b532`), and CRC tamper rejection (`tamperRejected: true`).
- **Battleships 7-Node Paper-Doll (`src/view/battleshipsWidget.js`):** Interactive 2.5D sandbox test-fire reduced lead unit `HP 450 -> 346`, updated `aDamageMask = 0x164` (`356`), and triggered `9` active VFX smoke/spark emitters.
- **Spatial Procedural WebAudio (`src/view/tacticalAudio.js`):** Zero external `.mp3`/`.wav` assets; `StereoPannerNode`, distance low-pass, radio `WaveShaperNode`+bandpass+squelch, 4 persisted buses (`master/sfx/radio/ui`), `autoplayBlockedCount = 0`.

### 4.3 VK Play Platform Bridge & 1000-Tick × 10-Cycle Soak Test (Phase 10)
- **Platform Bridge (`src/platform/vkplayBridge.ts`):** Auto-detects VK Bridge / Tauri / Web; verified `8`-chunk LZ+CRC32 storage (`maxChunkBytes = 3,960 <= 4,000 B`, `crc32 = 19256162`), corrupted-chunk `_bak` recovery (`backupRecoveryVerified = true`), and VK Play moderation pause/AudioContext suspend/scroll-lock hooks.
- **1000-Tick Heavy Combat Soak (`scripts/soak_test_1000_ticks.mjs`):** **`216` active units × `1,000` ticks** completed in **`265 ms`**, **`6` draw calls** vs `677` unbatched (**`112.8×` reduction**), `21` active VFX systems, `2/15` samplers, `5.88 MB` JS heap.
- **10 Full `dispose()` Scenario Reload Cycles (Flat GPU & JS Memory Proof):**

| Cycle | Scenario | Post-`dispose()` Geo | Post-`dispose()` Tex | Active Geo | Active Tex | Draw Calls | Samplers | JS Heap (MB) |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | `bakhmut` | 0 | 0 | 5 | 5 | 5 | 2 | 6.16 |
| 2 | `avdiivka` | 0 | 0 | 5 | 5 | 5 | 2 | 6.25 |
| 3 | `dnipro` | 0 | 0 | 5 | 5 | 5 | 2 | 6.51 |
| 4 | `mariupol` | 0 | 0 | 5 | 5 | 5 | 2 | 6.53 |
| 5 | `kyiv_highway_2022` | 0 | 0 | 5 | 5 | 5 | 2 | 6.59 |
| 6 | `bakhmut` | 0 | 0 | 5 | 5 | 5 | 2 | 6.70 |
| 7 | `avdiivka` | 0 | 0 | 5 | 5 | 5 | 2 | 6.48 |
| 8 | `dnipro` | 0 | 0 | 5 | 5 | 5 | 2 | 6.75 |
| 9 | `mariupol` | 0 | 0 | 5 | 5 | 5 | 2 | 6.90 |
| 10 | `kyiv_highway_2022` | 0 | 0 | 5 | 5 | 5 | 2 | 6.95 |

**Deltas across 10 full reload cycles:** `geoDelta = 0`, `texDelta = 0`, `activeGeoDelta = 0`, `activeTexDelta = 0`, `heapGrowthMb = +0.79 MB`, `errors = 0`.

---

## 5. Permanent Project Skills Created (Phase 11)

- `.agents/skills/github-radar/` — `SKILL.md` + `scripts/verify_github_repo.py` (audited all 6 local vendor repos: 5 PASS, 1 WARN `Qwen3-TTS` 249d > 180d freshness threshold, 6/6 LICENSE present).
- `.agents/skills/greyzone-core-guard/` — `SKILL.md` + `scripts/check_engine_invariants.mjs` (enforces `src/core/` purity, `<16` fragment samplers, zero external CDNs).
- `.agents/skills/maplibre-doc-studio/` — `SKILL.md` (MapLibre 5.x `setNow()` + interleaved Deck.gl v9.4 + shared DEM contour + spatial-hash + FFmpeg/WebCodecs SOP).
- `.agents/skills/gtx1080ti-ml-guard/` — `SKILL.md` (Pascal SM 6.1 `float16`/`talker fp32` guard, strict ban on `bfloat16`/`flash-attn`, sequential `< 7.5 GB` VRAM lifecycle).

---

## 6. Morning Showcase Deliverables (`.research/artifacts/morning_showcase/`)

All showcase media are pre-rendered, verified, and ready to open immediately:
- `grey_zone_5act_master.mp4` (`102.95 MB`, `1920×1080 @ 60/1 FPS`, `118.95s`, H.264 + AAC `-16.29 LUFS` + burned Russian karaoke `.ass` subtitles, `0 ms` A/V drift)
- `act1_1080p.png`, `act2_1080p.png`, `act3_1080p.png`, `act4_1080p.png`, `act5_1080p.png`
- `battle_25d_night_smoke_fog.png`
- `army_builder_and_battleships_ux.png`
- `battleships_damage_widget.png`

---

## 7. Integration Instructions (Merging into `feat/hd-25d-slice`)

Because all overnight R&D was cleanly isolated inside `C:\Project\Github\seraya-zona-night` on branch `night/ag-rd-20261121`, your primary repository `C:\Project\seraya-zona` was never modified.

### Option A — Merge the entire overnight branch cleanly (Recommended)
```powershell
cd C:\Project\seraya-zona
# 1. Stash or commit any existing local WIP edits on feat/hd-25d-slice first
git status
# 2. Fast-forward / merge the verified overnight R&D branch
git merge --no-ff night/ag-rd-20261121 -m "merge: integrate Wave 1 + Wave 2 documentary engine, 2.5D HD renderer, UX/audio & VK Play bridge"
```

### Option B — Cherry-pick individual atomic phases selectively
```powershell
cd C:\Project\seraya-zona
# Example: bring only 2.5D HD renderer (Phases 4 + 8), UX/Audio (Phase 9), VK Play bridge (Phase 10), and Skills (Phase 11):
git cherry-pick 5585b9d ddd333d 39fdd5b f4d2e37 5a18f61 7419e9a

# Or bring only the Documentary Map + TTS + 5-Act Film Studio (Phases 2, 3, 6, 7):
git cherry-pick bc799f0 a27a375 95fb65b 02952e3
```

### Optional Worktree Cleanup (after merging & copying `.research/artifacts/morning_showcase/` if desired)
```powershell
cd C:\Project\seraya-zona
git worktree remove C:\Project\Github\seraya-zona-night
```

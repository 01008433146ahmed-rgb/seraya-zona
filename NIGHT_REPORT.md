# GREY ZONE 2026 («Серая Зона») — Night R&D Report (Wave 1: Phases 1–5)

**Worktree:** `C:\Project\Github\seraya-zona-night`  
**Branch:** `night/ag-rd-20261121` (isolated worktree; `C:\Project\seraya-zona`, `master`, and `feat/hd-25d-slice` untouched)  
**Hardware:** Windows 11, NVIDIA GeForce GTX 1080 Ti (11 GB VRAM, Pascal SM 6.1)  
**User-Space Portable Toolchain (Zero UAC / Zero Admin):** Node.js `v22.23.5`, npm `10.9.9`, FFmpeg/FFprobe `9.1-essentials`, `uv 0.13.9`, isolated Python 3.12.10 `.research/.venv-tts` (`torch 2.6.0+cu124`, `qwen-tts 0.1.1`).

---

## Phase Summary & Measured Metrics

| Phase | Scope | Status | Key Measured Metrics |
|---|---|---|---|
| **Phase 1** | Isolation `.gitignore`, 6 vendor repo clones (`.research/vendor/`), codebase audit, `scripts/guard_invariants.mjs` | **PASS** | `src/core/` purity `0` violations; `night_sim.mjs` 180 matches / `0` errors / 335 JSON round-trips |
| **Phase 2** | Deterministic 60 FPS MapLibre 5.x video export (`setNow()` + WebCodecs + `mediabunny`), shared `raster-dem` + `maplibre-contour` worker, Overpass power grid (`60/150/300/500+ kV`, GeoJSON + PMTiles), O(1) spatial-hash callouts + synchronized `+2Z` tactical magnifier lens | **PASS** | `300/300` frames, `ffprobe r_frame_rate=60/1`, `avg_frame_rate=60/1`, `1280×720` VP9 `5.0s`, `avgFrameMs=21.2 ms` (`46.88 fps`), `21 unique / 21 GETs / 0 duplicate DEM fetches`, `53` contour tiles built, `0` callout overlaps, `0` external requests |
| **Phase 3** | Pascal SM 6.1 safe `Qwen3-TTS-12Hz-0.6B-CustomVoice` dual-speaker Russian TTS (`tools/tts_dialogue_engine.py`, strictly NO `bfloat16`, NO `flash-attn`, `attn=sdpa`, `talker` fp32 overflow guard, automatic early-EOS retry & `edge-tts` fallback) | **PASS** | `58.5s` normalized Russian WAV (`24 kHz PCM_16`, `mean=-15.2 dB`, `max=-3.1 dB`), `peak_vram_mb=5176.0 MB` (`< 7.5 GB`), `load=5.78s`, `RTF=3.414`, frame-accurate `assets/docmap/dialogue_timeline.json` |
| **Phase 4** | Three.js Instanced 2.5D HD sprite renderer (`src/view/three25dRenderer.js`, `hd25d-three.html`) strictly outside `src/core/`, 5-subsystem `aDamageMask` vertex bitmask shader, Playwright byte-for-byte determinism gate | **PASS** | Byte-identical PNGs across 2 isolated contexts (`SHA-256: 33bdf011ef1d4a950f8fa00d3eb69832fd1cc8dc8fc1e37389a851666a5d3cf0`, `693,372 bytes`), `drawCalls=2` vs `320` unbatched (**160× reduction**), `activeFragmentSamplers=2/15` (`< 16`), `0` external requests, `0` console errors |
| **Phase 5** | VK Play 100% offline Web bundle audit (`scripts/audit_offline_bundle.mjs`) + Tauri v2 Windows packaging config (`src-tauri/`) with forced `--use-angle=d3d11` (no `cargo build` since `rustc`/`link.exe` absent on host) | **PASS** | Staged `dist/` (`76` files, `6.16 MB`), `0` static CDN URLs, `9/9` Tauri v2 checks passed (`--use-angle=d3d11` in both `tauri.conf.json` and `main.rs`, strict `'self'` CSP), Playwright live audit across `index.html`, `game.html`, `doc-map.html`, `hd25d-three.html`: **`0` external requests, `0` 404s, `0` console errors** |

---

## Key Pascal SM 6.1 (GTX 1080 Ti) Engineering Note

On NVIDIA Pascal (SM 6.1, no native `bfloat16` tensor cores):
- Loading `Qwen3-TTS-12Hz-0.6B-CustomVoice` in pure `fp16` causes `code_predictor.generate` logit overflow (`> 65504` -> `NaN` -> `TensorCompare.cu:110` CUDA assert in `torch.multinomial`).
- Loading via `from_pretrained(..., dtype=torch.float16, attn_implementation="sdpa")` and upcasting `model.model.talker.to(torch.float32)` keeps peak VRAM at **`5.18 GB`** (vs `6.47 GB` full FP32), eliminates CUDA asserts completely, and avoids `bfloat16` and `flash-attn`.

---

## Artifacts Produced (`.research/artifacts/`, Git-ignored)

- `.research/artifacts/docmap_5s_60fps.webm` & `docmap_preview.png` & `docmap_phase2_metrics.json`
- `.research/artifacts/dialogue_30s_ru.wav`
- `.research/artifacts/hd25d_determinism_run1.png` & `hd25d_determinism_run2.png` & `hd25d_phase4_metrics.json`
- `.research/artifacts/phase5_vkplay_audit.json`

*(Wave 2 Production Phases 0 and 6–12 continue on top of this branch — see `MORNING_MASTER_REPORT.md` for full combined telemetry and merge commands.)*

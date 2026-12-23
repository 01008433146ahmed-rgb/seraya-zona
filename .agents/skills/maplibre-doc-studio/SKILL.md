---
name: maplibre-doc-studio
description: >-
  Production standard for deterministic 60 FPS documentary cartography in GREY ZONE 2026:
  MapLibre GL JS 5.11+ `setNow()` virtual clock, WebCodecs + mediabunny encoding,
  `@deck.gl/maplibre` v9.4 interleaved layers, shared `maplibre-contour` DEM worker,
  spatial-hash callout anti-collision, Qwen3-TTS + `silero-stress` + `MMS_FA` alignment,
  and FFmpeg sidechain EBU R128 broadcast mastering.
---

# MapLibre Documentary Studio — 60 FPS Production Standard

Follow this pipeline for every documentary map sequence rendered in **GREY ZONE 2026**.

## 1. Deterministic 60 FPS Frame Pipeline
- Never record real-time screen capture; tile loads will drop frames.
- Freeze virtual time via **MapLibre GL JS >= 5.11** `maplibregl.setNow(base + frameIndex * (1000 / 60))` and restore via `maplibregl.restoreNow()` inside a `finally` block (`src/docmap/videoExporter.js`).
- Load initial tiles BEFORE freezing the clock; bound per-frame `waitTilesReady` timeouts (`<= 120 ms`) once frozen because MapLibre's internal fade timers halt under `setNow()`.
- Encode directly from the composited canvas via WebCodecs + `mediabunny` (`CanvasSource.add(frameIndex / 60, 1 / 60)`).
- For 75–100s 1080p films (4500–6000 frames), export in 300-frame chunks and concatenate + mux via portable `.research\bin\ffmpeg.exe` (`-r 60 -c:v libx264 -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k`).

## 2. Shared DEM Terrain, Contours & Interleaved Deck.gl v9.4
- Register ONE `mlcontour.DemSource({ worker: true, encoding: 'terrarium', sparse: true })` (`src/docmap/terrainContours.js`) and set explicit `bounds` on both `raster-dem` and `vector` contour sources to prevent out-of-bounds 404s.
- Route `hillshade`, `map.setTerrain()`, `contourProtocolUrl()`, and the secondary `TacticalMagnifierLens` (`+2` zoom) through that single cache (verified: `0` duplicate DEM HTTP fetches).
- Mount `@deck.gl/maplibre` `MapLibreOverlay({ interleaved: true })` (`src/docmap/deckLayers.js`) driving `PowerFlowLayer`, `TacticalFrontlineLayer`, `KineticArcsLayer`, `TerrainViewshedLayer`, and `MaskExtension` strictly from `virtualTimeSec = frameIndex / 60`.
- Interpolate camera keyframes with C1-continuous **Catmull-Rom splines** (`src/docmap/director.js`).

## 3. Spatial-Hash Callouts & Broadcast Audio Pipeline
- Keep anchors in a native MapLibre GPU `circle` layer and resolve callout plates with `SpatialHashGrid` (`cellSize = 64px`, priority-sorted, leader-line crossing rejection, circular lens rim avoidance in `src/docmap/tacticalCallouts.js`).
- Preprocess Russian scripts via `tools/ru_speech_prep.py` (`display_text` vs `spoken_text` with `silero-stress` + `custom_pronunciation.json`), synthesize via `tools/tts_dialogue_engine.py`, unload TTS from VRAM, align words & `[cue:id]` markers with `tools/forced_aligner.py` (`MMS_FA` + `.ass` karaoke), and master with `tools/audio_mastering.py` (`sidechaincompress` release 350 ms + `loudnorm=I=-16:TP=-1.5:LRA=11`).
- Final QC gate: `ffprobe` must confirm `r_frame_rate == 60/1`, present audio stream, and A/V duration drift `< 35 ms`.

## 4. Executable Verification Script
```powershell
python .agents/skills/maplibre-doc-studio/scripts/verify_doc_mp4.py .research/artifacts/grey_zone_5act_master.mp4
```

---
name: greyzone-core-guard
description: >-
  Instant architectural invariant auditor for GREY ZONE 2026. Enforces strict purity
  and determinism in `src/core/` (zero DOM/WebGL/Three.js/WebAudio/Math.random/Date.now),
  checks the <16 fragment texture sampler limit across all Three.js shaders, and verifies
  zero external CDN dependencies in offline VK Play runtime assets.
---

# Grey Zone Core Guard — Engine Invariant Gate

Run this gate before **every commit** touching `src/core/`, `src/view/`, `src/docmap/`, `src/platform/`, or runtime HTML files.

## Enforced Invariants

1. **Pure Deterministic `src/core/`**
   - **ZERO** browser/rendering/audio globals: `window`, `document`, `navigator`, `HTMLElement`, `CanvasRenderingContext2D`, `AudioContext`, `WebGLRenderingContext`, `THREE`, `three`.
   - **ZERO** non-deterministic clocks or RNG: `Math.random()`, `Date.now()`, `performance.now()`. Always use `nextRand(state)` / `nextRandInt(state, min, max)` from `src/core/state.js`.
   - **ZERO** browser timers: `setTimeout`, `setInterval`, `requestAnimationFrame`.
2. **WebGL Shader Fragment Sampler Ceiling (`< 16`)**
   - Every GLSL shader in `src/` must declare **strictly fewer than 16** `sampler2D` / `sampler3D` / `samplerCube` / `sampler2DArray` uniforms per shader program. Exceeding 16 silently renders solid white on half of Windows GPUs (including GTX 1080 Ti / ANGLE D3D11).
3. **Offline VK Play Runtime Purity**
   - Runtime `.html`, `src/**`, and `styles/**` must contain **ZERO** external `http://` or `https://` CDN links (only local `./vendor/` and `./assets/`).

## Executable Audit Command

```powershell
node .agents/skills/greyzone-core-guard/scripts/check_engine_invariants.mjs
```

All paths are normalized to forward slashes (`/`) before scope matching so Windows backslash paths can never silently bypass checks.

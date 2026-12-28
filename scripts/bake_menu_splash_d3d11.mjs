#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// Offline Honest 3D Engine Key-Art Splash Baker (ANGLE D3D11 · GTX 1080 Ti)
// Low street-level war-correspondent combat angle along Bakhmut Main Avenue:
//   - Eye height ~1.50 m, looking slightly upward (~2.75 m) down the 1-464 corridor
//   - Foreground center-left: Main Battle Tank angled ~28° with turret turned slightly left
//   - Foreground/midground right: Assault infantry group in combat stances near crater/debris
//   - Deep right lane: Detailed BTR-82A with slewed BPPU turret in atmospheric haze
//   - Left midground: Burning 5-story 1-464 breach + SV-95 power lines + stormy sunset sky
//   - ZERO HUD, ZERO tactical tiles/brackets, ZERO bottom green off-map grass band
// Outputs 1920x1080 `assets/hud/menu_splash_bakhmut.webp` (180..320 KB)
// + `.research/refs/q12_honest_splash_clean_plate_d3d11.png`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

if (!process.argv.includes('--force-3d-bake')) {
  console.log('[BAKE_MENU_SPLASH_D3D11] Guard active: assets/hud/menu_splash_bakhmut.webp uses the curated photorealistic street key-art. Pass --force-3d-bake to overwrite.');
  process.exit(0);
}

const ROOT = process.cwd();
const OUT_WEBP = path.resolve(ROOT, 'assets/hud/menu_splash_bakhmut.webp');
const OUT_CLEAN_PNG = path.resolve(ROOT, '.research/refs/q12_honest_splash_clean_plate_d3d11.png');

fs.mkdirSync(path.dirname(OUT_WEBP), { recursive: true });
fs.mkdirSync(path.dirname(OUT_CLEAN_PNG), { recursive: true });

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });

  const page = await browser.newPage({
    viewport: { width: 2560, height: 1440 },
    deviceScaleFactor: 1
  });

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 400));
  });

  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate((seed) => {
    const L = window.__gzLoop;
    L.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      weather: 'clear',
      playerFaction: 'blue',
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.waitForFunction(
    () => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.renderer?.renderer3d?.available && window.__gzLoop?.state?.units?.length > 10),
    null,
    { timeout: 45000 }
  );

  const bakeResult = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const gl = R.gl;

    // 1. Stop live rAF loop so virtual time is 100% deterministic
    if (L.rafId) {
      cancelAnimationFrame(L.rafId);
      L.rafId = null;
    }
    if (R.flyover?.active) R.flyover.cancel();
    L.toggleGlobalBuildingCutaway?.(false);

    // 2. Hide 100% of DOM HUD, modals, 2D canvas, cursors, and tactical ground overlays
    document.body.style.cursor = 'none';
    const hideStyle = document.createElement('style');
    hideStyle.textContent = `
      #app > *:not(#game-screen),
      #game-screen > *:not(#board-wrap),
      #board-wrap > *:not(#game-canvas-3d),
      #hud-6a, #game-canvas, .modal-backdrop, #gloss-tooltip, #achievement-toast {
        display: none !important;
        opacity: 0 !important;
        visibility: hidden !important;
      }
      #game-screen, #board-wrap, #game-canvas-3d {
        position: fixed !important;
        inset: 0 !important;
        width: 2560px !important;
        height: 1440px !important;
        margin: 0 !important;
        padding: 0 !important;
      }
    `;
    document.head.appendChild(hideStyle);

    L.renderer.resize();
    const canvas3d = document.getElementById('game-canvas-3d');
    canvas3d.width = 2560;
    canvas3d.height = 1440;
    R.resize?.(2560, 1440);
    R.viewW = 2560;
    R.viewH = 1440;

    window.__gzHideGroundOverlays = true;
    S.selectedUnitId = null;
    S.hoverTile = null;
    S.highlights = {};
    S.activeActionMode = 'normal';
    S.ewZones = [];
    L.uiState.isPanorama = false;
    L.uiState.cinemaDemoActive = true;
    L.uiState.spectatorRevealAll = false;
    L.uiState.showEwOverlay = false;
    L.uiState.showThreatMap = false;
    L.uiState.showSupplyLines = false;
    L.uiState.squadCamActive = false;
    L.uiState.globalCutawayActive = false;

    if (S.fog?.player) {
      for (let y = 0; y < S.height; y++) {
        for (let x = 0; x < S.width; x++) {
          S.fog.player[y][x] = 0;
        }
      }
    }

    // 3. Stage the street-level combat diorama strictly for this offline menu splash bake
    //    (does NOT touch core gameplay setup!):
    //    - Hero Tank (`tnk`) at foreground center-left (~8.4 m from camera), angled ~28° to avenue,
    //      turret slewed slightly left so barrel points dynamically into upper-left third.
    //    - Assault Infantry group (`ass` crouching/entrenched + `inf` advancing in echelon) at right foreground/midground.
    //    - Detailed BTR-82A (`apc`) deeper down the right lane (~19.5 m) with slewed BPPU turret.
    const allPlayer = (S.units || []).filter((u) => u && u.alive && u.team === 'player');
    const heroTank = allPlayer.find((u) => u.typeId === 'tnk');
    const heroAss  = allPlayer.find((u) => u.typeId === 'ass');
    const heroInf  = allPlayer.find((u) => u.typeId === 'inf');
    const heroApc  = allPlayer.find((u) => u.typeId === 'apc');

    const staged = [];
    const placeUnit = (u, wx, wz, hullYaw, aimYaw, entrenched = false) => {
      if (!u) return;
      u.x = wx / 2.0 - 0.5;
      u.y = wz / 2.0 - 0.5;
      u.entrenched = entrenched;
      u.embarkedInId = null;
      staged.push(u);
      R.setUnitOrientation?.(u.uid, hullYaw, aimYaw, { lockAim: true });
    };

    // Camera on Main Avenue looking ENE down the 1-464 corridor toward the burning breach & distant avenue
    const EYE = [2.40, 1.48, 24.85];
    const TARGET = [16.20, 2.78, 20.85];
    const FOV_DEG = 42.0;

    // 1) Hero Tank: ~7.4 m ahead, center-left foreground, 3/4 frontal hull angled ~30° to avenue,
    //    turret turned slightly left so the gun barrel sweeps dynamically into the upper-left third
    placeUnit(heroTank, 9.45, 22.75, 2.58, 2.15, false);
    // 2) Assault Infantry Group: right foreground (staggered) + right midground echelon near road edge
    placeUnit(heroAss, 8.65, 25.05, 0.52, 0.62, true);
    placeUnit(heroInf, 12.60, 24.45, 0.24, 0.34, false);
    // 3) BTR-82A deeper along right lane (~17.6 m from camera) with slewed BPPU turret
    placeUnit(heroApc, 19.90, 23.35, 2.92, 2.58, false);

    S.units = staged;

    // Delete any cached tactical overlay VBOs
    for (const k of [
      'ov:ground', 'ov:movePerim', 'ov:selectedDoubleRing3D', 'ov:selectedInnerRing3D',
      'ov:artyTelegraphs', 'ov:artyTelegraphsFill', 'ov:enemyEwDome', 'ov:ambushHex',
      'ov:ambushWindowSolid', 'ov:unitThreatCurtains', 'ov:batch', 'ov:fireLines', 'ov:ewGridPerimeter'
    ]) {
      R.cache?.deleteKey?.(k);
    }

    // 4. Lock street-level cinematic camera pose (`eye.y = 1.52 m`, `target.y = 2.82 m`, `FOV = 42.5°`)
    const cam = R.camera;
    cam.fovDeg = FOV_DEG;
    cam.bypassBoundsClamp = true;
    const applyStreetPose = () => {
      cam.applyCinematicPose(EYE, TARGET, [0, 1, 0], FOV_DEG, R.viewW, R.viewH);
    };
    cam.update = applyStreetPose;
    R._clampOverviewSpringGoalAndCurrent = () => {};
    applyStreetPose();

    // Ensure static terrain & building buffers are built before stepping virtual fire/smoke clock
    R._ensureTerrainBuffers?.(S);

    // 5. Advance virtual render loop by 3.20 seconds (192 frames @ 60 Hz) so 3D flames,
    //    warm concrete firelight, and tall ashen smoke plumes reach full natural phase.
    const TOTAL_FRAMES = 192;
    const DT_MS = 1000 / 60;
    for (let i = 1; i <= TOTAL_FRAMES; i++) {
      applyStreetPose();
      const tSec = (i * DT_MS) * 0.001;
      R.render(S, L.uiState, DT_MS, tSec);
    }

    // 6. Read final post-processed 2560x1440 RGBA pixels directly from WebGL backbuffer
    const W_SRC = gl.drawingBufferWidth;
    const H_SRC = gl.drawingBufferHeight;
    const rawRgba = new Uint8Array(W_SRC * H_SRC * 4);
    R._debugReadbackOut = { x: 0, y: 0, w: W_SRC, h: H_SRC, buf: rawRgba };
    applyStreetPose();
    R.render(S, L.uiState, DT_MS, ((TOTAL_FRAMES + 1) * DT_MS) * 0.001);
    R._debugReadbackOut = null;

    // Project key landmarks into normalized [0..1] screen coords for composition audit
    const vp = cam.vpMat;
    const projNorm = (wx, wy, wz) => {
      const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
      const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
      const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
      if (cw <= 0.001) return null;
      return {
        nx: +(0.5 + 0.5 * (cx / cw)).toFixed(3),
        ny: +(0.5 - 0.5 * (cy / cw)).toFixed(3)
      };
    };

    const landmarks = {
      heroTank: projNorm(10.95, 1.25, 22.85),
      assaultFront: projNorm(9.65, 0.85, 24.95),
      assaultMid: projNorm(13.15, 0.95, 24.35),
      btr82aDeep: projNorm(22.90, 1.25, 23.45),
      burningBreach: projNorm(10.50, 5.20, 19.20),
      panel1464_mid: projNorm(17.00, 7.50, 19.00),
      panel1464_far: projNorm(25.00, 7.50, 19.00),
      craterMid: projNorm(23.85, 0.05, 22.28),
      trafficLightEast: projNorm(36.34, 2.80, 20.24)
    };

    // Flip WebGL bottom-up rows into top-down ImageData on 2560x1440 canvas
    const srcCv = document.createElement('canvas');
    srcCv.width = W_SRC;
    srcCv.height = H_SRC;
    const srcCtx = srcCv.getContext('2d');
    const imgData = srcCtx.createImageData(W_SRC, H_SRC);
    const dst = imgData.data;
    const rowBytes = W_SRC * 4;
    for (let y = 0; y < H_SRC; y++) {
      const srcOff = (H_SRC - 1 - y) * rowBytes;
      const dstOff = y * rowBytes;
      dst.set(rawRgba.subarray(srcOff, srcOff + rowBytes), dstOff);
      for (let x = 3; x < rowBytes; x += 4) {
        dst[dstOff + x] = 255;
      }
    }
    srcCtx.putImageData(imgData, 0, 0);

    // 7. Downsample 2560x1440 -> 1920x1080 and apply atmospheric stormy sunset sky grading,
    //    warm firelight reflections from the burning 1-464 breach onto tank & asphalt,
    //    and soft left 28% typography scrim (strictly zero text baked in!).
    const outCv = document.createElement('canvas');
    outCv.width = 1920;
    outCv.height = 1080;
    const outCtx = outCv.getContext('2d');
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(srcCv, 0, 0, W_SRC, H_SRC, 0, 0, 1920, 1080);

    // Detect flat sky pixels in upper portion of the frame and paint textured stormy sunset clouds + horizon fireglow
    const plate = outCtx.getImageData(0, 0, 1920, 1080);
    const pd = plate.data;
    const skyMaskCv = document.createElement('canvas');
    skyMaskCv.width = 1920;
    skyMaskCv.height = 1080;
    const skyCtx = skyMaskCv.getContext('2d');

    // Rich stormy pre-sunset sky gradient extending seamlessly past the distant horizon (`y = 0..700`)
    const skyGrad = skyCtx.createLinearGradient(0, 0, 0, 700);
    skyGrad.addColorStop(0.00, '#141a23');
    skyGrad.addColorStop(0.26, '#212935');
    skyGrad.addColorStop(0.54, '#363943');
    skyGrad.addColorStop(0.74, '#5a4438');
    skyGrad.addColorStop(0.88, '#744f38');
    skyGrad.addColorStop(1.00, '#4f4644');
    skyCtx.fillStyle = skyGrad;
    skyCtx.fillRect(0, 0, 1920, 720);

    // Layered procedural storm cloud banks across the upper sky (dramatic overcast + sunset underlighting)
    const hash = (a, b) => {
      const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    for (let i = 0; i < 64; i++) {
      const cx = hash(i, 1) * 2140 - 110;
      const cy = hash(i, 2) * 520 + 14;
      const rx = 120 + hash(i, 3) * 320;
      const ry = 26 + hash(i, 4) * 68;
      const darkCloud = (i % 3 === 0);
      const warm = cy > 260 ? 0.52 : 0.12;
      const cg = skyCtx.createRadialGradient(cx, cy, rx * 0.06, cx, cy, rx);
      const rCol = darkCloud ? Math.round(22 + hash(i, 5) * 14) : Math.round(42 + warm * 108 + hash(i, 5) * 24);
      const gCol = darkCloud ? Math.round(25 + hash(i, 5) * 14) : Math.round(44 + warm * 62 + hash(i, 5) * 18);
      const bCol = darkCloud ? Math.round(32 + hash(i, 5) * 16) : Math.round(52 + warm * 24 + hash(i, 5) * 16);
      cg.addColorStop(0, `rgba(${rCol},${gCol},${bCol},${(darkCloud ? 0.42 : 0.30 + hash(i, 6) * 0.24).toFixed(3)})`);
      cg.addColorStop(0.55, `rgba(${Math.round(rCol * 0.85)},${Math.round(gCol * 0.85)},${Math.round(bCol * 0.9)},0.14)`);
      cg.addColorStop(1, 'rgba(20,24,30,0)');
      skyCtx.save();
      skyCtx.translate(cx, cy);
      skyCtx.scale(1, ry / rx);
      skyCtx.fillStyle = cg;
      skyCtx.beginPath();
      skyCtx.arc(0, 0, rx, 0, Math.PI * 2);
      skyCtx.fill();
      skyCtx.restore();
    }
    // Warm distant horizon conflagration glow behind the eastern street corridor
    const hzGlow = skyCtx.createRadialGradient(1280, 520, 24, 1280, 520, 620);
    hzGlow.addColorStop(0.0, 'rgba(242, 136, 56, 0.38)');
    hzGlow.addColorStop(0.42, 'rgba(186, 94, 42, 0.18)');
    hzGlow.addColorStop(1.0, 'rgba(40, 28, 24, 0)');
    skyCtx.fillStyle = hzGlow;
    skyCtx.fillRect(420, 0, 1500, 720);

    const skyData = skyCtx.getImageData(0, 0, 1920, 1080).data;
    // Blend stormy sky smoothly onto true sky/horizon-haze pixels (`y < 680`, smooth fadeout near horizon)
    let skyPixelsReplaced = 0;
    for (let y = 0; y < 680; y++) {
      const hzFade = y < 560 ? 1.0 : Math.max(0, 1.0 - (y - 560) / 120);
      for (let x = 0; x < 1920; x++) {
        const idx = (y * 1920 + x) * 4;
        const r = pd[idx], g = pd[idx + 1], b = pd[idx + 2];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const isSky = (b >= g - 1) && (b - r >= 4) && (b - r <= 26) && luma >= 38 && luma <= 104;
        if (isSky) {
          const blend = 0.86 * hzFade;
          pd[idx]     = Math.round(r * (1 - blend) + skyData[idx] * blend);
          pd[idx + 1] = Math.round(g * (1 - blend) + skyData[idx + 1] * blend);
          pd[idx + 2] = Math.round(b * (1 - blend) + skyData[idx + 2] * blend);
          skyPixelsReplaced++;
        }
      }
    }
    outCtx.putImageData(plate, 0, 0);

    // Subtle warm firelight bounce from the burning left 1-464 breach onto tank armor & cracked asphalt
    outCtx.save();
    outCtx.globalCompositeOperation = 'screen';
    const bx = (landmarks.burningBreach?.nx ?? 0.34) * 1920;
    const by = (landmarks.burningBreach?.ny ?? 0.32) * 1080;
    const fireBounce = outCtx.createRadialGradient(bx, by, 24, bx + 110, by + 230, 560);
    fireBounce.addColorStop(0.0, 'rgba(255, 138, 48, 0.22)');
    fireBounce.addColorStop(0.45, 'rgba(225, 104, 38, 0.11)');
    fireBounce.addColorStop(1.0, 'rgba(120, 50, 18, 0)');
    outCtx.fillStyle = fireBounce;
    outCtx.fillRect(0, 0, 1920, 1080);

    const tx = (landmarks.heroTank?.nx ?? 0.44) * 1920;
    const ty = (landmarks.heroTank?.ny ?? 0.62) * 1080;
    const armorRim = outCtx.createRadialGradient(tx - 60, ty - 20, 12, tx, ty + 60, 320);
    armorRim.addColorStop(0.0, 'rgba(245, 140, 58, 0.13)');
    armorRim.addColorStop(0.6, 'rgba(180, 88, 34, 0.05)');
    armorRim.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    outCtx.fillStyle = armorRim;
    outCtx.fillRect(0, 0, 1920, 1080);
    outCtx.restore();

    // Soft left 28% typography scrim + subtle cinematic edge vignette
    const leftScrim = outCtx.createLinearGradient(0, 0, 1920 * 0.34, 0);
    leftScrim.addColorStop(0.00, 'rgba(8, 11, 15, 0.72)');
    leftScrim.addColorStop(0.62, 'rgba(8, 11, 15, 0.34)');
    leftScrim.addColorStop(1.00, 'rgba(8, 11, 15, 0.00)');
    outCtx.fillStyle = leftScrim;
    outCtx.fillRect(0, 0, 1920 * 0.38, 1080);

    const vig = outCtx.createRadialGradient(1040, 520, 420, 960, 540, 1180);
    vig.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1.0, 'rgba(5, 7, 10, 0.36)');
    outCtx.fillStyle = vig;
    outCtx.fillRect(0, 0, 1920, 1080);

    // Compute image luma & sharpness telemetry + check ZERO green off-map band at bottom
    const outPixels = outCtx.getImageData(0, 0, 1920, 1080).data;
    let lumaSum = 0;
    let gradSum = 0;
    let bottomGreenPixels = 0;
    for (let y = 1; y < 1079; y += 2) {
      for (let x = 1; x < 1919; x += 2) {
        const idx = (y * 1920 + x) * 4;
        const r = outPixels[idx], g = outPixels[idx + 1], b = outPixels[idx + 2];
        const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const idxR = idx + 4;
        const lR = 0.2126 * outPixels[idxR] + 0.7152 * outPixels[idxR + 1] + 0.0722 * outPixels[idxR + 2];
        lumaSum += l;
        gradSum += Math.abs(l - lR);
        if (y > 1000 && g > r + 18 && g > b + 20) bottomGreenPixels++;
      }
    }
    const sampleCount = 539 * 959;
    const meanLuma = +(lumaSum / sampleCount).toFixed(2);
    const meanHorizGrad = +(gradSum / sampleCount).toFixed(2);

    // Binary-search WebP quality so output lands strictly inside 180..320 KB (aiming ~260 KB)
    const MIN_BYTES = 180 * 1024;
    const MAX_BYTES = 320 * 1024;
    const TARGET_BYTES = 262 * 1024;
    const encodeAt = (q) => {
      const url = outCv.toDataURL('image/webp', q);
      const b64 = url.split(',')[1] || '';
      const approxBytes = Math.floor((b64.length * 3) / 4);
      return { q: +q.toFixed(4), url, approxBytes };
    };

    let best = encodeAt(0.90);
    if (best.approxBytes < MIN_BYTES || best.approxBytes > MAX_BYTES) {
      let lo = 0.65;
      let hi = 0.985;
      for (let iter = 0; iter < 10; iter++) {
        const mid = (lo + hi) * 0.5;
        const cand = encodeAt(mid);
        if (Math.abs(cand.approxBytes - TARGET_BYTES) < Math.abs(best.approxBytes - TARGET_BYTES) ||
            (best.approxBytes < MIN_BYTES || best.approxBytes > MAX_BYTES)) {
          best = cand;
        }
        if (cand.approxBytes < TARGET_BYTES) lo = mid;
        else hi = mid;
      }
    }

    const pngUrl = outCv.toDataURL('image/png');
    const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbgExt ? gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    return {
      gpuRenderer,
      srcSize: [W_SRC, H_SRC],
      outSize: [1920, 1080],
      cameraPose: {
        fovDeg: FOV_DEG,
        eyePos: EYE,
        target: TARGET
      },
      virtualSimSec: +((TOTAL_FRAMES * DT_MS) * 0.001).toFixed(2),
      skyPixelsReplaced,
      bottomGreenPixels,
      meanLuma,
      meanHorizGrad,
      webpQuality: best.q,
      webpDataUrl: best.url,
      pngDataUrl: pngUrl,
      landmarks
    };
  });

  assert.equal(errors.length, 0, `Bake page errors: ${errors.join('; ')}`);
  assert.match(bakeResult.gpuRenderer, /GTX 1080 Ti.*Direct3D11/i);
  const webpBuf = Buffer.from(bakeResult.webpDataUrl.split(',')[1], 'base64');
  const pngBuf = Buffer.from(bakeResult.pngDataUrl.split(',')[1], 'base64');

  fs.writeFileSync(OUT_WEBP, webpBuf);
  fs.writeFileSync(OUT_CLEAN_PNG, pngBuf);

  assert.ok(bakeResult.bottomGreenPixels < 50, `Bottom off-map green strip detected: ${bakeResult.bottomGreenPixels}`);

  const webpKb = +(webpBuf.length / 1024).toFixed(2);
  console.log('[BAKE_MENU_SPLASH_D3D11]', JSON.stringify({
    gpuRenderer: bakeResult.gpuRenderer,
    srcSize: bakeResult.srcSize,
    outSize: bakeResult.outSize,
    webpBytes: webpBuf.length,
    webpKb,
    webpQuality: bakeResult.webpQuality,
    virtualSimSec: bakeResult.virtualSimSec,
    skyPixelsReplaced: bakeResult.skyPixelsReplaced,
    bottomGreenPixels: bakeResult.bottomGreenPixels,
    meanLuma: bakeResult.meanLuma,
    meanHorizGrad: bakeResult.meanHorizGrad,
    cameraPose: bakeResult.cameraPose,
    landmarks: bakeResult.landmarks
  }, null, 2));

  assert.ok(
    webpBuf.length >= 180 * 1024 && webpBuf.length <= 320 * 1024,
    `menu_splash_bakhmut.webp size ${webpKb} KB outside target 180..320 KB range`
  );
} finally {
  try { await browser?.close(); } catch {}
  try { server.close(); } catch {}
}

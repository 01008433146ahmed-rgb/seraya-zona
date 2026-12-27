#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// Offline Honest 3D Engine Key-Art Splash Baker (ANGLE D3D11 · GTX 1080 Ti)
// Renders the real Bakhmut 3D urban battle scene at 2560x1440 (SSAA), advances
// virtual time by 3.20s so all 4 building fires & ash smoke plumes reach full
// natural phase, hides 100% of DOM/tactical overlays (clean plate), and
// downsamples cleanly to 1920x1080 `assets/hud/menu_splash_bakhmut.webp`
// (target size 180..320 KB) + `.research/refs/q12_honest_splash_clean_plate_d3d11.png`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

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

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  // Launch deterministic Bakhmut battle (seed 23366) directly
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

    // 2. Hide 100% of DOM HUD, modals, 2D canvas, cursors, and tactical ground/unit overlays (strict clean plate)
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

    // Pure clean-plate flags: keep authentic Bakhmut battle overcast lighting (isPanorama = false),
    // while suppressing all tactical grid cells, selection brackets, ambush solid window fills, and EW rings.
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

    // Clear Fog of War on terrain tiles so the second row (gy = 4..6) and north street render at natural daylight value,
    // and omit unspotted deep-rear enemy units so Turn-1 ambush positions aren't X-ray spoiled on the menu splash.
    if (S.fog?.player) {
      for (let y = 0; y < S.height; y++) {
        for (let x = 0; x < S.width; x++) {
          S.fog.player[y][x] = 0;
        }
      }
    }
    S.units = (S.units || []).filter((u) => u && u.team === 'player');

    // Delete any cached tactical overlay VBOs if already created
    for (const k of [
      'ov:ground', 'ov:movePerim', 'ov:selectedDoubleRing3D', 'ov:selectedInnerRing3D',
      'ov:artyTelegraphs', 'ov:artyTelegraphsFill', 'ov:enemyEwDome', 'ov:ambushHex',
      'ov:ambushWindowSolid', 'ov:unitThreatCurtains', 'ov:batch', 'ov:fireLines', 'ov:ewGridPerimeter'
    ]) {
      R.cache?.deleteKey?.(k);
    }

    // 3. Command 3/4 camera pose (pitch = 27.6°, FOV = 39.4°, yaw = -12.8° looking NNE from SSW):
    //    Gathers foreground avenue & sidewalk without edge clipping (track/tire decals, T-72B3, BTR-82A,
    //    infantry at BR-100 curb, traffic lights, SV-95 concrete poles & wires), midground (burning multi-story
    //    breach front_left_6x2, 1-464 5-story blocks with balconies & roof vents, cold east_front_ruin,
    //    right PO-2 barrier), and background (dark pine forest behind north PO-2, SV-1..2 fire/smoke plumes,
    //    and distant city skyline silhouettes in the ashen horizon haze).
    const DEG2RAD = Math.PI / 180;
    const PITCH_DEG = 27.6;
    const FOV_DEG = 39.4;
    const YAW_RAD = -12.8 * DEG2RAD;
    const DIST_M = 39.4;
    const TARGET_X = 16.6;
    const TARGET_Y = 3.35;
    const TARGET_Z = 16.0;

    R._clampOverviewSpringGoalAndCurrent = () => {};
    R.getOverviewZoomBounds = () => ({ minDist: 10.0, maxDist: 90.0 });

    const cam = R.camera;
    cam.fovDeg = FOV_DEG;
    cam.bypassBoundsClamp = true;
    cam.targetX = cam.goalX = TARGET_X;
    cam.targetY = cam.goalY = TARGET_Y;
    cam.targetZ = cam.goalZ = TARGET_Z;
    cam.pitch = cam.goalPitch = PITCH_DEG * DEG2RAD;
    cam.yaw = cam.goalYaw = YAW_RAD;
    cam.distance = cam.goalDistance = DIST_M;

    const sp = R._ensureOvSpring();
    sp.active = true;
    sp.followUnitId = -1;
    sp.screenUpBias = 0;
    sp.ax = sp.goalAx = TARGET_X;
    sp.ay = sp.goalAy = TARGET_Y;
    sp.az = sp.goalAz = TARGET_Z;
    sp.dist = sp.goalDist = DIST_M;
    sp.pitch = sp.goalPitch = PITCH_DEG * DEG2RAD;
    sp.yaw = sp.goalYaw = YAW_RAD;
    sp.vx = sp.vy = sp.vz = sp.vDist = sp.vPitch = sp.vYaw = 0;
    sp.lastAppliedGoalX = TARGET_X;
    sp.lastAppliedGoalZ = TARGET_Z;
    sp.lastAppliedGoalDist = DIST_M;
    sp.lastAppliedGoalPitch = PITCH_DEG * DEG2RAD;
    sp.lastAppliedGoalYaw = YAW_RAD;

    // Ensure static terrain & building buffers are built before stepping virtual fire/smoke clock
    R._ensureTerrainBuffers?.(S);

    // 4. Advance virtual render loop by 3.20 seconds (192 frames @ 60 Hz) so 3D flames,
    //    warm concrete firelight, and tall ashen smoke plumes reach full natural phase.
    const TOTAL_FRAMES = 192;
    const DT_MS = 1000 / 60;
    for (let i = 1; i <= TOTAL_FRAMES; i++) {
      const tSec = (i * DT_MS) * 0.001;
      R.render(S, L.uiState, DT_MS, tSec);
    }

    // 5. Read final post-processed 2560x1440 RGBA pixels directly from WebGL backbuffer
    const W_SRC = gl.drawingBufferWidth;
    const H_SRC = gl.drawingBufferHeight;
    const rawRgba = new Uint8Array(W_SRC * H_SRC * 4);
    R._debugReadbackOut = { x: 0, y: 0, w: W_SRC, h: H_SRC, buf: rawRgba };
    R.render(S, L.uiState, DT_MS, ((TOTAL_FRAMES + 1) * DT_MS) * 0.001);
    R._debugReadbackOut = null;

    // Project key scene landmarks into normalized [0..1] screen coords to audit composition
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

    const playerUnits = (S.units || [])
      .filter((u) => u && u.alive && u.team === 'player')
      .map((u) => ({
        typeId: u.typeId,
        gx: u.x,
        gy: u.y,
        scr: projNorm((u.x + 0.5) * 2.0, 0.7, (u.y + 0.5) * 2.0)
      }));

    const landmarks = {
      btr82a: projNorm(5.0, 1.1, 25.0),
      t72_left: projNorm(13.0, 1.2, 25.0),
      t72_right: projNorm(23.0, 1.2, 25.0),
      trafficLightCenter: projNorm(11.6, 2.2, 20.4),
      trafficLightRight: projNorm(27.6, 2.2, 20.4),
      poleSv95Center: projNorm(14.3, 5.0, 20.2),
      burningBreach_frontLeft6x2: projNorm(10.0, 7.5, 18.0),
      panel1464_center: projNorm(17.0, 8.5, 18.0),
      panel1464_backRow: projNorm(17.0, 10.5, 10.0),
      eastFrontRuin: projNorm(32.5, 5.0, 18.0),
      rightPo2Wall: projNorm(36.45, 1.6, 23.2),
      northPineForest: projNorm(15.0, 4.5, -6.0),
      burningSv1_Sv2: projNorm(28.0, 11.0, -7.0),
      distantCitySkyline: projNorm(22.0, 24.0, -95.0)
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
      // Force opaque alpha = 255 across the entire plate
      for (let x = 3; x < rowBytes; x += 4) {
        dst[dstOff + x] = 255;
      }
    }
    srcCtx.putImageData(imgData, 0, 0);

    // High-quality 2-step SSAA downsample 2560x1440 -> 1920x1080
    const outCv = document.createElement('canvas');
    outCv.width = 1920;
    outCv.height = 1080;
    const outCtx = outCv.getContext('2d');
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(srcCv, 0, 0, W_SRC, H_SRC, 0, 0, 1920, 1080);

    // Compute image luma & sharpness telemetry across 4 quadrants + horizon
    const outPixels = outCtx.getImageData(0, 0, 1920, 1080).data;
    let lumaSum = 0;
    let gradSum = 0;
    for (let y = 1; y < 1079; y += 2) {
      for (let x = 1; x < 1919; x += 2) {
        const idx = (y * 1920 + x) * 4;
        const l = 0.2126 * outPixels[idx] + 0.7152 * outPixels[idx + 1] + 0.0722 * outPixels[idx + 2];
        const idxR = idx + 4;
        const lR = 0.2126 * outPixels[idxR] + 0.7152 * outPixels[idxR + 1] + 0.0722 * outPixels[idxR + 2];
        lumaSum += l;
        gradSum += Math.abs(l - lR);
      }
    }
    const sampleCount = 539 * 959;
    const meanLuma = +(lumaSum / sampleCount).toFixed(2);
    const meanHorizGrad = +(gradSum / sampleCount).toFixed(2);

    // Binary-search WebP quality so output lands strictly inside 180..320 KB (aiming ~255 KB)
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
      let lo = 0.70;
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
        pitchDeg: PITCH_DEG,
        fovDeg: FOV_DEG,
        yawDeg: +(YAW_RAD / DEG2RAD).toFixed(2),
        distM: DIST_M,
        target: [TARGET_X, TARGET_Y, TARGET_Z],
        eyePos: Array.from(cam.eyePos || []).map((v) => +v.toFixed(2))
      },
      virtualSimSec: +((TOTAL_FRAMES * DT_MS) * 0.001).toFixed(2),
      activeParticles: R.vfx?.particles?.filter?.((p) => p && p.alive)?.length ?? null,
      meanLuma,
      meanHorizGrad,
      webpQuality: best.q,
      webpDataUrl: best.url,
      pngDataUrl: pngUrl,
      landmarks,
      playerUnits
    };
  });

  assert.equal(errors.length, 0, `Bake page errors: ${errors.join('; ')}`);
  assert.match(bakeResult.gpuRenderer, /GTX 1080 Ti.*Direct3D11/i);

  const webpBuf = Buffer.from(bakeResult.webpDataUrl.split(',')[1], 'base64');
  const pngBuf = Buffer.from(bakeResult.pngDataUrl.split(',')[1], 'base64');

  fs.writeFileSync(OUT_WEBP, webpBuf);
  fs.writeFileSync(OUT_CLEAN_PNG, pngBuf);

  const webpKb = +(webpBuf.length / 1024).toFixed(2);
  console.log('[BAKE_MENU_SPLASH_D3D11]', JSON.stringify({
    gpuRenderer: bakeResult.gpuRenderer,
    srcSize: bakeResult.srcSize,
    outSize: bakeResult.outSize,
    webpBytes: webpBuf.length,
    webpKb,
    webpQuality: bakeResult.webpQuality,
    virtualSimSec: bakeResult.virtualSimSec,
    meanLuma: bakeResult.meanLuma,
    meanHorizGrad: bakeResult.meanHorizGrad,
    cameraPose: bakeResult.cameraPose,
    landmarks: bakeResult.landmarks,
    playerUnits: bakeResult.playerUnits
  }, null, 2));

  assert.ok(
    webpBuf.length >= 180 * 1024 && webpBuf.length <= 320 * 1024,
    `menu_splash_bakhmut.webp size ${webpKb} KB outside target 180..320 KB range`
  );
} finally {
  try { await browser?.close(); } catch {}
  try { server.close(); } catch {}
}

#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23g Real-Mouse Single-Tab Anti-Cheat E2E Audit (1 Chromium, 1 Tab):
//   Supports both local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     1) 76m Two-Ring Non-Playable Outskirts VBOs & Zero Grey Cubes @ maxDist = 31.0m (360°):
//        - legacySouthCubesCount === 0, static VBO batching (deltaDrawCalls <= 4),
//          grossOutskirtsTriangles <= 38000, outskirts world coverage >= 74m on all 4 sides,
//          southNearMaxHeightM <= 2.60m.
//        - Edge squads МН-1 (S), БПЛА-1 (SW), РЭБ (SE), ШТ-1 (W), ПХ-2 & ШТ-3 (E) @ 31.0m
//          across all 4 rotations [E] (0°, 90°, 180°, 270°):
//            * 8 HUD-free frame border zones: voidBlackPixelRatio < 0.002, near/mid regionStdDev > 3.8,
//              18 < overviewMeanLuma < 92;
//            * |xNorm - 0.50| <= 0.025 and unobstructed squad visibility on all 4 angles in Overview & SquadCam.
//     2) Non-Playable Outskirts Mouse/Click Isolation (6 points outside S, W, E fence):
//        - hoveredPlayableTile === null, selected unit unchanged, 0 false move orders, 0 building tooltips.
//     3) Topological Single-Loop Jordan `ov:movePerim` Audit (ШТ-1 near reachable house, БТР, ТНК-1):
//        - missingExteriorPerimeterEdges === 0
//        - interiorSharedEdgesRendered === 0
//        - parallelTwinSegmentsWithin035m === 0
//        - openEndpointVerticesCount === 0 (every contour vertex has exact degree 2)
//     4) Symmetric Sector-Center Turn-End Pullback (all 13 squads done, last in SquadCam):
//        - camMode === 'overview', yawDeg === 0, dist === 22.4, |targetX - 21.0| <= 0.4, |targetZ - 20.0| <= 0.6,
//          #hud6a-cam-mode-btn === 'ВИД ОТ ОТРЯДА', #hud6a-end-turn has .is-turn-ready.
//     5) Frame Budget @ dist = 31.0m (`p95FrameMs <= 17.0`) & HUD Invariants @ 1080p & 720p.
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223g_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
const PREFIX = IS_LIVE_MODE ? '223g_gh_live' : '223g_local';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function checkPortAlive(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 500); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function waitFrames(page, n = 8) {
  await page.evaluate((count) => new Promise((r) => {
    let i = 0;
    const step = () => (++i >= count ? r() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

async function waitCameraSettle(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    const cam = r3d?.camera;
    if (!cam) return true;
    if (r3d._ovSmoothGlide?.active) return false;
    if ((r3d._overviewZoomTimerMs || 0) > 0) return false;
    const sc = r3d._squadCam;
    if (sc && sc.phase === 'exiting') return false;
    if (sc && (sc.orbitDurationMs || 0) > 0 && (sc.orbitElapsedMs || 0) < sc.orbitDurationMs) return false;
    const tx = Number(cam.targetX ?? 0);
    const tz = Number(cam.targetZ ?? 0);
    const dist = Number(cam.distance ?? 0);
    const yaw = Number(cam.yaw ?? 0);
    if (!r3d.isSquadCamActive()) {
      if (Number.isFinite(cam.goalYaw) && Math.abs(cam.goalYaw - yaw) > 0.005) return false;
      if (Number.isFinite(cam.goalDistance) && Math.abs(cam.goalDistance - dist) > 0.015) return false;
      if (Number.isFinite(cam.goalX) && Math.abs(cam.goalX - tx) > 0.015) return false;
      if (Number.isFinite(cam.goalZ) && Math.abs(cam.goalZ - tz) > 0.015) return false;
    }
    const cur = `${tx.toFixed(3)},${tz.toFixed(3)},${dist.toFixed(3)},${yaw.toFixed(3)}`;
    if (window.__lastCamSnap223g === cur) {
      window.__lastCamStable223g = (window.__lastCamStable223g || 0) + 1;
    } else {
      window.__lastCamSnap223g = cur;
      window.__lastCamStable223g = 0;
    }
    return window.__lastCamStable223g >= 4;
  }, null, { timeout: 6000 }).catch(() => {});
  await waitFrames(page, 6);
}

async function analyzeEightZonesAndLuma(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas || !glCanvas.width || !glCanvas.height) {
      return { meanLuma: 0, voidBlackPixelRatio: 1, zones: {} };
    }
    const W = 320;
    const H = 180;
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(glCanvas, 0, 0, W, H);
    const img = ctx.getImageData(0, 0, W, H).data;

    // 8 HUD-free border regions across 16:9 frame (normalized [x0, y0, x1, y1])
    const zoneDefs = [
      { id: 'topLeft', tier: 'far', x0: 0.02, y0: 0.08, x1: 0.28, y1: 0.28 },
      { id: 'topCenter', tier: 'far', x0: 0.34, y0: 0.11, x1: 0.66, y1: 0.28 },
      { id: 'topRight', tier: 'far', x0: 0.72, y0: 0.08, x1: 0.96, y1: 0.28 },
      { id: 'midLeft', tier: 'mid', x0: 0.02, y0: 0.32, x1: 0.24, y1: 0.64 },
      { id: 'midRight', tier: 'mid', x0: 0.76, y0: 0.32, x1: 0.98, y1: 0.64 },
      { id: 'botLeft', tier: 'near', x0: 0.03, y0: 0.66, x1: 0.28, y1: 0.84 },
      { id: 'botCenter', tier: 'near', x0: 0.34, y0: 0.66, x1: 0.66, y1: 0.83 },
      { id: 'botRight', tier: 'near', x0: 0.72, y0: 0.66, x1: 0.97, y1: 0.84 }
    ];

    let totalSum = 0;
    const totalPx = W * H;
    for (let i = 0; i < img.length; i += 4) {
      totalSum += 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
    }

    const zones = {};
    let totalZonePx = 0;
    let totalVoidPx = 0;
    let minNearMidStdDev = Infinity;
    let minAllZonesStdDev = Infinity;

    for (const zd of zoneDefs) {
      const px0 = Math.floor(zd.x0 * W);
      const px1 = Math.min(W, Math.ceil(zd.x1 * W));
      const py0 = Math.floor(zd.y0 * H);
      const py1 = Math.min(H, Math.ceil(zd.y1 * H));
      let n = 0;
      let sum = 0;
      let sumSq = 0;
      let voidBlack = 0;
      for (let y = py0; y < py1; y++) {
        for (let x = px0; x < px1; x++) {
          const idx = (y * W + x) * 4;
          const r = img[idx], g = img[idx + 1], b = img[idx + 2];
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sum += l;
          sumSq += l * l;
          if (r <= 3 && g <= 3 && b <= 4) voidBlack++;
          n++;
        }
      }
      const mean = n > 0 ? sum / n : 0;
      const variance = n > 0 ? Math.max(0, sumSq / n - mean * mean) : 0;
      const stdDev = Math.sqrt(variance);
      const voidRatio = n > 0 ? voidBlack / n : 0;
      totalZonePx += n;
      totalVoidPx += voidBlack;
      if ((zd.tier === 'near' || zd.tier === 'mid') && stdDev < minNearMidStdDev) {
        minNearMidStdDev = stdDev;
      }
      if (stdDev < minAllZonesStdDev) {
        minAllZonesStdDev = stdDev;
      }
      zones[zd.id] = {
        tier: zd.tier,
        meanLuma: +mean.toFixed(2),
        stdDev: +stdDev.toFixed(2),
        voidBlackPixelRatio: +voidRatio.toFixed(5)
      };
    }

    return {
      overviewMeanLuma: +(totalSum / totalPx).toFixed(2),
      voidBlackPixelRatio: totalZonePx > 0 ? +(totalVoidPx / totalZonePx).toFixed(5) : 0,
      minNearMidStdDev: +minNearMidStdDev.toFixed(2),
      minAllZonesStdDev: +minAllZonesStdDev.toFixed(2),
      zones
    };
  });
}

async function measureFrameBudgetP95(page, sampleCount = 80) {
  return await page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(6).sort((a, b) => a - b);
        const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
        const p95 = sorted[idx] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), sampleCount);
}

async function checkHudInvariants(page) {
  return await page.evaluate(() => {
    const vis = (el) => {
      if (!el) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    const weatherLightingToggleExists = Boolean(document.getElementById('hud6a-weather-toggle') || document.querySelector('[data-action="toggle-weather-lighting"]'));
    const trBtns = Array.from(document.querySelectorAll('#hud6a-tr button, #hud6a-tr .hud6a-icon-btn')).filter(vis);
    const hqBtns = Array.from(document.querySelectorAll('#hud6a-hq-row button, .hud6a-hq-btn')).filter(vis);
    const strip = document.getElementById('hud6a-squad-strip');
    const rosterCards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;

    const panelIds = ['hud6a-tr', 'hud6a-tc', 'hud6a-minimap', 'hud6a-bc', 'hud6a-br'];
    const rects = panelIds.map((id) => {
      const el = document.getElementById(id);
      if (!el || !vis(el)) return null;
      const r = el.getBoundingClientRect();
      return { id, l: r.left, t: r.top, r: r.right, b: r.bottom };
    }).filter(Boolean);
    let overlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) overlapCount++;
      }
    }
    return {
      weatherLightingToggleExists,
      topRightUtilityButtonsVisibleCount: trBtns.length,
      hqButtonsVisibleCount: hqBtns.length,
      rosterTotalCardsCount: rosterCards.length,
      rosterHorizontalScrollPx,
      hudOverlapCount: overlapCount
    };
  });
}

async function clickElCenter(page, selector) {
  const pt = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
  }, selector);
  if (!pt) throw new Error(`Element not found/visible: ${selector}`);
  await page.mouse.click(pt.x, pt.y);
}

async function zoomOutToMax31m(page) {
  for (let i = 0; i < 8; i++) {
    const atLim = await page.evaluate(() => Boolean(document.getElementById('hud6a-cam-zoom-out')?.classList.contains('is-at-limit')));
    if (atLim) break;
    await clickElCenter(page, '#hud6a-cam-zoom-out');
    await waitCameraSettle(page);
  }
  for (let i = 0; i < 4; i++) {
    await page.mouse.wheel(0, 240);
    await waitFrames(page, 2);
  }
  await waitCameraSettle(page);
}

async function launchMatchBakhmut(page) {
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 35000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
  await page.evaluate(() => {
    window.__gzLoop.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  });
  await page.waitForFunction(() => Boolean(
    window.__gzLoop?.inGame &&
    window.__gzLoop?.state?.units?.length > 10 &&
    window.__gzLoop?.renderer?.renderer3d?.available
  ), null, { timeout: 30000 });
  await waitCameraSettle(page);
  await waitFrames(page, 10);
}

async function runAudit() {
  if (!IS_LIVE_MODE) {
    const alive = await checkPortAlive(TARGET_URL);
    if (!alive) throw new Error(`Local server ${TARGET_URL} is not running!`);
  }
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });
  const consoleErrors = [];
  const pageErrors = [];
  const report = { url: TARGET_URL, liveMode: IS_LIVE_MODE, checks: {}, screenshots: {} };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await launchMatchBakhmut(page);

    // ───────────────────────────────────────────────────────────────────────────
    // 1. OUTSKIRTS 76M ARCHITECTURE, VBO BATCHING, & 360° 31.0M EDGE SQUAD SWEEP
    // ───────────────────────────────────────────────────────────────────────────
    const outskirtsMeta = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const gl = r3d.gl;
      let totalFrameDrawCalls = 0;
      const origDrawArrays = gl.drawArrays.bind(gl);
      const origDrawElements = gl.drawElements.bind(gl);
      gl.drawArrays = (...args) => { totalFrameDrawCalls++; return origDrawArrays(...args); };
      gl.drawElements = (...args) => { totalFrameDrawCalls++; return origDrawElements(...args); };
      r3d.render(window.__gzLoop.state, window.__gzLoop.uiState, 16);
      gl.drawArrays = origDrawArrays;
      gl.drawElements = origDrawElements;
      const outskirtsDraws = r3d._lastOutskirtsDrawCalls || 0;
      // Note: Stage 2.23g replaced `prop:outerLitWindows` (-1 draw call) with 2 static outskirts VBOs
      const deltaDrawCalls = outskirtsDraws - 1;
      return {
        ...(r3d._outskirts223gTelemetry || {}),
        vboSubDataReady: Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd),
        totalFrameDrawCalls,
        outskirtsDrawCalls: outskirtsDraws,
        deltaDrawCalls
      };
    });

    const squadRoster = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const byType = (tid) => (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === tid).sort((a, b) => a.uid - b.uid);
      const ass = byType('ass');
      const inf = byType('inf');
      const uav = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'uav' || u.typeId === 'rec' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber')).sort((a, b) => a.uid - b.uid);
      const mor = byType('mor');
      const ew = byType('ew');
      const apc = byType('apc');
      const tnk = byType('tnk');
      return {
        mortar1: mor[0]?.uid,
        uav1: uav[0]?.uid,
        ew1: ew[0]?.uid,
        ass1: ass[0]?.uid,
        inf2: inf[1]?.uid ?? inf[0]?.uid,
        ass3: ass[2]?.uid ?? ass[ass.length - 1]?.uid,
        apc1: apc[0]?.uid,
        tnk1: tnk[0]?.uid
      };
    });

    const edgeTargets = [
      { label: 'МН-1', side: 'S', uid: squadRoster.mortar1 },
      { label: 'БПЛА-1', side: 'SW', uid: squadRoster.uav1 },
      { label: 'РЭБ', side: 'SE', uid: squadRoster.ew1 },
      { label: 'ШТ-1', side: 'W', uid: squadRoster.ass1 },
      { label: 'ПХ-2', side: 'E', uid: squadRoster.inf2 },
      { label: 'ШТ-3', side: 'NE/E', uid: squadRoster.ass3 }
    ].filter((t) => t.uid != null);

    await zoomOutToMax31m(page);

    const edgeSweepResults = [];
    let maxDeltaDrawCallsObserved = outskirtsMeta.deltaDrawCalls;

    for (const tgt of edgeTargets) {
      await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${tgt.uid}"]`);
      await waitCameraSettle(page);
      await zoomOutToMax31m(page);

      const angleChecks = [];
      for (let rotIdx = 0; rotIdx < 4; rotIdx++) {
        if (rotIdx > 0) {
          await page.keyboard.press('KeyE');
          await waitCameraSettle(page);
        }
        const zoneStats = await analyzeEightZonesAndLuma(page);
        const camInfo = await page.evaluate((uid) => {
          const r3d = window.__gzLoop.renderer.renderer3d;
          const cam = r3d.camera;
          const s = window.__gzLoop.state;
          const u = s.units.find((x) => x.uid === uid);
          const wx = (u.x + 0.5) * 2.0;
          const wz = (u.y + 0.5) * 2.0;
          const wy = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY(wx, wz) : 0;
          const sp = cam.projectToScreen(wx, wy + 0.5, wz, r3d.viewW || 1920, r3d.viewH || 1080);
          const yawDeg = Math.round((((cam.yaw * 180 / Math.PI) % 360) + 360) % 360) % 360;
          // Check unobstructed sightline eye -> unit across all buildings (including isOutskirts!)
          const eye = cam.eyePos;
          let blockedByBuilding = false;
          for (const b of (r3d._buildings || [])) {
            if (!b || (b.gx === u.x && b.gy === u.y)) continue;
            if ((b.currentCut || 0) >= 0.45) continue;
            const fs = b.facadeSpec || { w: 1.6, d: 1.4 };
            const tHit = r3d._rayHitBoxDist(
              eye[0], eye[1], eye[2],
              (wx - eye[0]), (wy + 0.85 - eye[1]), (wz - eye[2]),
              b.wx - fs.w * 0.48, b.wy + 0.1, b.wz - fs.d * 0.48,
              b.wx + fs.w * 0.48, b.wy + b.fullHeight, b.wz + fs.d * 0.48
            );
            if (tHit > 0.04 && tHit < 0.96) {
              blockedByBuilding = true;
              break;
            }
          }
          const outDraws = r3d._lastOutskirtsDrawCalls || 0;
          return {
            yawDeg,
            dist: +cam.distance.toFixed(2),
            xNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(4) : -1,
            yNorm: sp ? +(sp.y / (r3d.viewH || 1080)).toFixed(4) : -1,
            blockedByBuilding,
            deltaDrawCalls: outDraws - 1
          };
        }, tgt.uid);

        if (camInfo.deltaDrawCalls > maxDeltaDrawCallsObserved) {
          maxDeltaDrawCallsObserved = camInfo.deltaDrawCalls;
        }

        // Capture required live/local screenshots at exact target angles
        if (tgt.label === 'МН-1' && rotIdx === 0) {
          const p = path.join(OUT_DIR, `${PREFIX}_mortar1_max_zoom_south_0deg_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.mortar1South0Deg = p;
        }
        if (tgt.label === 'МН-1' && rotIdx === 2) {
          const p = path.join(OUT_DIR, `${PREFIX}_mortar1_max_zoom_south_180deg_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.mortar1South180Deg = p;
        }
        if (tgt.label === 'РЭБ' && rotIdx === 0) {
          const p = path.join(OUT_DIR, `${PREFIX}_ew_se_corner_max_zoom_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.ewSeCornerMaxZoom = p;
        }
        if (tgt.label === 'ШТ-1' && (camInfo.yawDeg === 90 || camInfo.yawDeg === 270) && !report.screenshots.westFlankRotated90Deg) {
          const p = path.join(OUT_DIR, `${PREFIX}_west_flank_rotated_90deg_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.westFlankRotated90Deg = p;
        }

        angleChecks.push({
          rotIdx,
          ...camInfo,
          xErr: +Math.abs(camInfo.xNorm - 0.50).toFixed(4),
          overviewMeanLuma: zoneStats.overviewMeanLuma,
          voidBlackPixelRatio: zoneStats.voidBlackPixelRatio,
          minNearMidStdDev: zoneStats.minNearMidStdDev,
          minAllZonesStdDev: zoneStats.minAllZonesStdDev,
          zones: zoneStats.zones
        });
      }
      // Return Overview yaw back to 0°
      await page.keyboard.press('KeyE');
      await waitCameraSettle(page);

      // Verify 4x [E] orbit angles in [V] SquadCam on edge units (excluding pure airborne/EW if SquadCam unsupported)
      let squadCamClearAll4Angles = true;
      const canEnterSq = await page.evaluate(() => {
        const loop = window.__gzLoop;
        if (!loop.isSquadCamActive()) loop.toggleSquadCam();
        return Boolean(loop.isSquadCamActive());
      });
      if (canEnterSq) {
        await waitCameraSettle(page);
        for (let sqR = 0; sqR < 4; sqR++) {
          if (sqR > 0) {
            await page.keyboard.press('KeyE');
            await waitCameraSettle(page);
          }
          const sqVis = await page.evaluate((uid) => {
            const r3d = window.__gzLoop.renderer.renderer3d;
            const cam = r3d.camera;
            const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
            const wx = (u.x + 0.5) * 2.0;
            const wz = (u.y + 0.5) * 2.0;
            const wy = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY(wx, wz) : 0;
            const eye = cam.eyePos;
            for (const b of (r3d._buildings || [])) {
              if (!b || (b.gx === u.x && b.gy === u.y)) continue;
              if (b.fullCullNearCamera || (b.currentCut || 0) >= 0.45 || r3d._squadOrbitCutKeys?.has?.(b.gx * 1024 + b.gy)) continue;
              const fs = b.facadeSpec || { w: 1.6, d: 1.4 };
              const tHit = r3d._rayHitBoxDist(
                eye[0], eye[1], eye[2],
                (wx - eye[0]), (wy + 0.9 - eye[1]), (wz - eye[2]),
                b.wx - fs.w * 0.46, b.wy + 0.1, b.wz - fs.d * 0.46,
                b.wx + fs.w * 0.46, b.wy + b.fullHeight, b.wz + fs.d * 0.46
              );
              if (tHit > 0.05 && tHit < 0.95) return false;
            }
            return true;
          }, tgt.uid);
          if (!sqVis) squadCamClearAll4Angles = false;
        }
        await page.evaluate(() => {
          if (window.__gzLoop.isSquadCamActive()) window.__gzLoop.toggleSquadCam();
        });
        await waitCameraSettle(page);
      }

      edgeSweepResults.push({
        label: tgt.label,
        side: tgt.side,
        uid: tgt.uid,
        squadCamClearAll4Angles,
        angleChecks
      });
    }

    // Measure hard frame budget p95FrameMs specifically @ maxDist = 31.0m with full 76m outskirts visible!
    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${squadRoster.mortar1}"]`);
    await waitCameraSettle(page);
    await zoomOutToMax31m(page);
    const perfAt31m = await measureFrameBudgetP95(page, 80);

    report.checks.outskirts76m = {
      ...outskirtsMeta,
      maxDeltaDrawCallsObserved,
      p95FrameMsAt31m: perfAt31m.p95FrameMs,
      avgFrameMsAt31m: perfAt31m.avgFrameMs,
      edgeSweepResults
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 2. NON-PLAYABLE OUTSKIRTS MOUSE & CLICK ISOLATION (6 POINTS: S, W, E)
    // ───────────────────────────────────────────────────────────────────────────
    const outskirtsMouseChecks = [];
    const probeDefs = [
      { id: 'south_near_road', focusUid: squadRoster.mortar1, wxOff: 0.0, wzMode: 'south', dOut: 3.5 },
      { id: 'south_caponier', focusUid: squadRoster.ew1, wxOff: -3.0, wzMode: 'south', dOut: 8.0 },
      { id: 'west_near_street', focusUid: squadRoster.ass1, wxMode: 'west', dOut: 3.8, wzOff: 0.0 },
      { id: 'west_cut_bldg', focusUid: squadRoster.ass1, wxMode: 'west', dOut: 7.2, wzOff: -2.5 },
      { id: 'east_near_street', focusUid: squadRoster.inf2, wxMode: 'east', dOut: 3.8, wzOff: 0.0 },
      { id: 'east_far_yard', focusUid: squadRoster.inf2, wxMode: 'east', dOut: 8.0, wzOff: -2.5 }
    ];

    for (const pr of probeDefs) {
      await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${pr.focusUid}"]`);
      await waitCameraSettle(page);
      await zoomOutToMax31m(page);

      const probeScreen = await page.evaluate((spec) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const cam = r3d.camera;
        const u = s.units.find((x) => x.uid === spec.focusUid);
        const worldW = s.width * 2.0;
        const worldH = s.height * 2.0;
        const wx = spec.wxMode === 'west'
          ? -spec.dOut
          : spec.wxMode === 'east'
            ? (worldW + spec.dOut)
            : ((u.x + 0.5) * 2.0 + (spec.wxOff || 0));
        const wz = spec.wzMode === 'south'
          ? (worldH + spec.dOut)
          : ((u.y + 0.5) * 2.0 + (spec.wzOff || 0));
        const sp = cam.projectToScreen(wx, 0.15, wz, r3d.viewW || 1920, r3d.viewH || 1080);
        return {
          wx,
          wz,
          sx: sp ? Math.round(sp.x) : -1,
          sy: sp ? Math.round(sp.y) : -1,
          beforeSelUid: s.selectedUnitId,
          beforeAp: u.ap,
          beforeX: u.x,
          beforeY: u.y
        };
      }, pr);

      await page.mouse.move(probeScreen.sx, probeScreen.sy);
      await waitFrames(page, 4);
      await page.mouse.click(probeScreen.sx, probeScreen.sy);
      await waitFrames(page, 5);

      const afterProbe = await page.evaluate((uid) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const u = s.units.find((x) => x.uid === uid);
        const warnPill = document.getElementById('hover-warn-pill');
        const warnVis = Boolean(warnPill && getComputedStyle(warnPill).display !== 'none' && parseFloat(getComputedStyle(warnPill).opacity || '0') > 0.05 && warnPill.textContent.trim().length > 0);
        return {
          hoveredPlayableTile: s.hoverTile || null,
          afterSelUid: s.selectedUnitId,
          afterAp: u.ap,
          afterX: u.x,
          afterY: u.y,
          activeMarches: loop.renderer?.renderer3d?._unitMarches?.size || 0,
          buildingTooltipVisible: warnVis
        };
      }, pr.focusUid);

      outskirtsMouseChecks.push({
        id: pr.id,
        sx: probeScreen.sx,
        sy: probeScreen.sy,
        hoveredPlayableTile: afterProbe.hoveredPlayableTile,
        selectionPreserved: afterProbe.afterSelUid === probeScreen.beforeSelUid,
        noFalseMoveOrder:
          afterProbe.afterAp === probeScreen.beforeAp &&
          afterProbe.afterX === probeScreen.beforeX &&
          afterProbe.afterY === probeScreen.beforeY &&
          afterProbe.activeMarches === 0,
        buildingTooltipVisible: afterProbe.buildingTooltipVisible
      });
    }
    report.checks.outskirtsMouseIsolation = outskirtsMouseChecks;

    // ───────────────────────────────────────────────────────────────────────────
    // 3. TOPOLOGICAL SINGLE-LOOP JORDAN `ov:movePerim` AUDIT (ШТ-1, БТР, ТНК-1)
    // ───────────────────────────────────────────────────────────────────────────
    const inspectJordanForUnit = async (uid, enterSqCam = false) => {
      await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uid}"]`);
      await waitCameraSettle(page);
      if (enterSqCam) {
        await page.evaluate(() => {
          if (!window.__gzLoop.isSquadCamActive()) window.__gzLoop.toggleSquadCam();
        });
        await waitCameraSettle(page);
      }
      await waitFrames(page, 6);
      return await page.evaluate(() => {
        const r3d = window.__gzLoop.renderer.renderer3d;
        return {
          ...(r3d._lastMovePerimJordanGraph || {}),
          loops: undefined // keep JSON compact
        };
      });
    };

    const jordanBtr = await inspectJordanForUnit(squadRoster.apc1, false);
    const jordanTnk = await inspectJordanForUnit(squadRoster.tnk1, false);
    const jordanAss1Sq = await inspectJordanForUnit(squadRoster.ass1, true);

    const shotJordan = path.join(OUT_DIR, `${PREFIX}_single_jordan_perimeter_building_1080p.png`);
    await page.screenshot({ path: shotJordan });
    report.screenshots.singleJordanPerimeterBuilding = shotJordan;

    await page.evaluate(() => {
      if (window.__gzLoop.isSquadCamActive()) window.__gzLoop.toggleSquadCam();
    });
    await waitCameraSettle(page);

    report.checks.jordanMovePerim = {
      ass1NearBuilding: jordanAss1Sq,
      apc: jordanBtr,
      tnk: jordanTnk
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 4. SYMMETRIC SECTOR-CENTER TURN-END PULLBACK (targetX = 21.0, targetZ = 20.0)
    // ───────────────────────────────────────────────────────────────────────────
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const mobile = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      // Intentionally finish on left-flank ШТ-1 inside rotated SquadCam to prove pullback decouples from ШТ-1!
      const lastU = mobile.find((u) => u.typeId === 'ass') || mobile[0];
      lastU.ap = Math.max(1, lastU.ap || 2);
      lastU.acted = false;
      lastU.entrenched = false;
      for (const u of mobile) {
        if (u.uid !== lastU.uid) {
          u.ap = 0;
          u.acted = true;
          u.entrenched = true;
        }
      }
      loop._turnEndPullbackDone = false;
      loop.selectUnitById(lastU.uid, { forceCenter: true });
      if (!loop.isSquadCamActive()) loop.toggleSquadCam();
    });
    await waitCameraSettle(page);
    await page.keyboard.press('KeyE');
    await waitCameraSettle(page);
    await page.keyboard.press('Digit4'); // [4] ОБОРОНА on 13th squad inside rotated SquadCam
    await sleep(1250);
    await waitCameraSettle(page);

    const turnEndCenter = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const cam = r3d.camera;
      const vBtn = document.getElementById('hud6a-cam-mode-btn');
      const vTitle = document.getElementById('hud6a-dock-imm-title')?.textContent?.trim() || '';
      const vSub = document.getElementById('hud6a-dock-imm-sub')?.textContent?.trim() || '';
      const endBtn = document.getElementById('hud6a-end-turn');
      return {
        camMode: r3d.isSquadCamActive() ? 'squad' : 'overview',
        yawDeg: +((cam.yaw * 180 / Math.PI)).toFixed(2),
        dist: +cam.distance.toFixed(2),
        targetX: +cam.targetX.toFixed(2),
        targetZ: +cam.targetZ.toFixed(2),
        vBtnTitle: vTitle,
        vBtnSub: vSub,
        vBtnActiveClass: Boolean(vBtn?.classList.contains('is-active')),
        endTurnHasReadyClass: Boolean(endBtn?.classList.contains('is-turn-ready'))
      };
    });

    const shotTurnEndCenter = path.join(OUT_DIR, `${PREFIX}_symmetric_center_turn_end_1080p.png`);
    await page.screenshot({ path: shotTurnEndCenter });
    report.screenshots.symmetricCenterTurnEnd = shotTurnEndCenter;
    report.checks.turnEndCenterPullback = turnEndCenter;

    // ───────────────────────────────────────────────────────────────────────────
    // 5. HUD INVARIANTS @ 1080p AND @ 720p
    // ───────────────────────────────────────────────────────────────────────────
    const hud1080 = await checkHudInvariants(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const hud720 = await checkHudInvariants(page);

    report.checks.invariants = {
      ...hud1080,
      hudOverlapCount1080: hud1080.hudOverlapCount,
      hudOverlapCount720: hud720.hudOverlapCount,
      p95FrameMs: perfAt31m.p95FrameMs,
      avgFrameMs: perfAt31m.avgFrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    // ───────────────────────────────────────────────────────────────────────────
    // STRICT ANTI-CHEAT ASSERTIONS
    // ───────────────────────────────────────────────────────────────────────────
    const failures = [];
    const o76 = report.checks.outskirts76m;
    if (o76.legacySouthCubesCount !== 0) failures.push(`legacySouthCubesCount=${o76.legacySouthCubesCount}`);
    if (o76.maxDeltaDrawCallsObserved > 4) failures.push(`maxDeltaDrawCallsObserved=${o76.maxDeltaDrawCallsObserved} > 4`);
    if (o76.grossOutskirtsTriangles > 38000) failures.push(`grossOutskirtsTriangles=${o76.grossOutskirtsTriangles} > 38000`);
    if (o76.extentWestM < 74 || o76.extentEastM < 74 || o76.extentNorthM < 74 || o76.extentSouthM < 74) {
      failures.push(`outskirts extents < 74m: W=${o76.extentWestM}, E=${o76.extentEastM}, N=${o76.extentNorthM}, S=${o76.extentSouthM}`);
    }
    if (o76.southNearMaxHeightM > 2.60) failures.push(`southNearMaxHeightM=${o76.southNearMaxHeightM} > 2.60`);
    if (o76.cuttableOutskirtsBuildingsCount < 16 || o76.cuttableOutskirtsBuildingsCount > 24) {
      failures.push(`cuttableOutskirtsBuildingsCount=${o76.cuttableOutskirtsBuildingsCount} outside [16..24]`);
    }

    for (const es of edgeSweepResults) {
      if (!es.squadCamClearAll4Angles) failures.push(`${es.label} obstructed in SquadCam 360`);
      for (const ac of es.angleChecks) {
        if (ac.xErr > 0.025) failures.push(`${es.label}@${ac.yawDeg}deg xErr=${ac.xErr} > 0.025`);
        if (ac.blockedByBuilding) failures.push(`${es.label}@${ac.yawDeg}deg blockedByBuilding in Overview`);
        if (ac.voidBlackPixelRatio >= 0.002) failures.push(`${es.label}@${ac.yawDeg}deg voidBlackPixelRatio=${ac.voidBlackPixelRatio} >= 0.002`);
        if (ac.overviewMeanLuma <= 18 || ac.overviewMeanLuma >= 92) {
          failures.push(`${es.label}@${ac.yawDeg}deg overviewMeanLuma=${ac.overviewMeanLuma} outside (18..92)`);
        }
        if (ac.minNearMidStdDev <= 3.8) {
          failures.push(`${es.label}@${ac.yawDeg}deg minNearMidStdDev=${ac.minNearMidStdDev} <= 3.8`);
        }
      }
    }

    for (const mc of outskirtsMouseChecks) {
      if (mc.hoveredPlayableTile !== null) failures.push(`outskirts hover leaked: ${mc.id} -> ${JSON.stringify(mc.hoveredPlayableTile)}`);
      if (!mc.selectionPreserved) failures.push(`outskirts click lost selection: ${mc.id}`);
      if (!mc.noFalseMoveOrder) failures.push(`outskirts click triggered move/AP change: ${mc.id}`);
      if (mc.buildingTooltipVisible) failures.push(`outskirts hover showed building tooltip: ${mc.id}`);
    }

    for (const [k, jg] of Object.entries(report.checks.jordanMovePerim)) {
      if (jg.missingExteriorPerimeterEdges !== 0) failures.push(`${k}: missingExteriorPerimeterEdges=${jg.missingExteriorPerimeterEdges}`);
      if (jg.interiorSharedEdgesRendered !== 0) failures.push(`${k}: interiorSharedEdgesRendered=${jg.interiorSharedEdgesRendered}`);
      if (jg.parallelTwinSegmentsWithin035m !== 0) failures.push(`${k}: parallelTwinSegmentsWithin035m=${jg.parallelTwinSegmentsWithin035m}`);
      if (jg.openEndpointVerticesCount !== 0) failures.push(`${k}: openEndpointVerticesCount=${jg.openEndpointVerticesCount}`);
    }
    if ((report.checks.jordanMovePerim.ass1NearBuilding.buildingOutsetEdgesCount || 0) <= 0) {
      failures.push('ass1NearBuilding.buildingOutsetEdgesCount === 0');
    }

    if (
      turnEndCenter.camMode !== 'overview' ||
      Math.abs(turnEndCenter.yawDeg) > 1.0 ||
      Math.abs(turnEndCenter.dist - 22.4) > 0.25 ||
      Math.abs(turnEndCenter.targetX - 21.0) > 0.4 ||
      Math.abs(turnEndCenter.targetZ - 20.0) > 0.6 ||
      turnEndCenter.vBtnTitle !== 'ВИД ОТ ОТРЯДА' ||
      turnEndCenter.vBtnActiveClass ||
      !turnEndCenter.endTurnHasReadyClass
    ) {
      failures.push(`turnEndCenterPullback failed: ${JSON.stringify(turnEndCenter)}`);
    }

    const inv = report.checks.invariants;
    if (inv.weatherLightingToggleExists) failures.push('weatherLightingToggleExists === true');
    if (inv.topRightUtilityButtonsVisibleCount !== 2) failures.push(`topRightUtilityButtonsVisibleCount=${inv.topRightUtilityButtonsVisibleCount}`);
    if (inv.hqButtonsVisibleCount !== 4) failures.push(`hqButtonsVisibleCount=${inv.hqButtonsVisibleCount}`);
    if (inv.rosterTotalCardsCount !== 13) failures.push(`rosterTotalCardsCount=${inv.rosterTotalCardsCount}`);
    if (inv.rosterHorizontalScrollPx !== 0) failures.push(`rosterHorizontalScrollPx=${inv.rosterHorizontalScrollPx}`);
    if (inv.hudOverlapCount1080 !== 0) failures.push(`hudOverlapCount1080=${inv.hudOverlapCount1080}`);
    if (inv.hudOverlapCount720 !== 0) failures.push(`hudOverlapCount720=${inv.hudOverlapCount720}`);
    if (inv.p95FrameMs > 17.0) failures.push(`p95FrameMs=${inv.p95FrameMs} > 17.0`);
    if (inv.consoleErrorsCount !== 0 || inv.pageErrorsCount !== 0) {
      failures.push(`errors: console=${inv.consoleErrorsCount}, page=${inv.pageErrorsCount}`);
    }

    report.ok = failures.length === 0;
    report.failures = failures;
    const reportPath = path.join(OUT_DIR, `${PREFIX}_audit_report.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ ok: report.ok, failures: report.failures, reportPath, screenshots: report.screenshots }, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});

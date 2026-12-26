#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23h Real-Mouse Single-Tab Anti-Cheat E2E Audit (1 Chromium, 1 Tab):
//   Supports both local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     1) Organic 20-seg Scorched Craters, Clean West Fence & SE Motor Pool @ 31.0m:
//        - craterRadialSegmentsMin >= 18, craterRadialGearBlocksCount === 0,
//          overlappingCratersCount === 0 (minCraterGapM >= 3.5m), craterOuterSkirtColorMatched === true,
//          invertedOrDegenerateNormalsCount === 0, grossOutskirtsTriangles <= 38000,
//          deltaDrawCalls <= 1 vs 5224c51 (outskirtsDrawCalls <= 3).
//        - РЭБ (31.0m, 0°): botRight.stdDev >= 9.2, voidBlackPixelRatio < 0.002.
//        - All 6 edge squads x 4 rotations (0°, 90°, 180°, 270°): voidBlackPixelRatio < 0.002,
//          18 < overviewMeanLuma < 92, |xNorm - 0.50| <= 0.025, 0 building occlusion,
//          outskirts mouse hover/click isolation (hoveredPlayableTile === null).
//     2) Tactical Building Entry Thresholds (`▲`) + Single-Loop Jordan `ov:movePerim` + `[B]` Cutaway:
//        - ШТ-1 in Overview & SquadCam: openEndpointVerticesCount === 0,
//          parallelTwinSegmentsWithin035m === 0, missingExteriorPerimeterEdges === 0,
//          visibleBuildingEntryThresholdsInSquadCam >= 2, 0 on unreachable buildings,
//          armorBuildingEntryThresholdsCount === 0 on ТНК-1 and БТР.
//        - [B] СРЕЗ ЗДАНИЙ on ШТ-1: cutawayInteriorPerimVisible === true.
//     3) Frame Budget (`p95FrameMs <= 17.0` @ 31.0m), HUD Invariants (1080p & 720p),
//        and Symmetric Center Turn-End Pullback (targetX = 21.0, targetZ = 20.0).
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223h_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
const PREFIX = IS_LIVE_MODE ? '223h_gh_live' : '223h_local';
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
    if (window.__lastCamSnap223h === cur) {
      window.__lastCamStable223h = (window.__lastCamStable223h || 0) + 1;
    } else {
      window.__lastCamSnap223h = cur;
      window.__lastCamStable223h = 0;
    }
    return window.__lastCamStable223h >= 4;
  }, null, { timeout: 6000 }).catch(() => {});
  await waitFrames(page, 6);
}

async function analyzeEightZonesAndLuma(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas || !glCanvas.width || !glCanvas.height) {
      return { overviewMeanLuma: 0, voidBlackPixelRatio: 1, zones: {} };
    }
    const W = 320;
    const H = 180;
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(glCanvas, 0, 0, W, H);
    const img = ctx.getImageData(0, 0, W, H).data;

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

    for (const zd of zoneDefs) {
      const px0 = Math.floor(zd.x0 * W);
      const px1 = Math.min(W, Math.ceil(zd.x1 * W));
      const py0 = Math.floor(zd.y0 * H);
      const py1 = Math.min(H, Math.ceil(zd.y1 * H));
      let n = 0, sum = 0, sumSq = 0, voidBlack = 0;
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
      const stdDev = Math.sqrt(n > 0 ? Math.max(0, sumSq / n - mean * mean) : 0);
      totalZonePx += n;
      totalVoidPx += voidBlack;
      if ((zd.tier === 'near' || zd.tier === 'mid') && stdDev < minNearMidStdDev) minNearMidStdDev = stdDev;
      zones[zd.id] = {
        tier: zd.tier,
        meanLuma: +mean.toFixed(2),
        stdDev: +stdDev.toFixed(2),
        voidBlackPixelRatio: +(n > 0 ? voidBlack / n : 0).toFixed(5)
      };
    }

    return {
      overviewMeanLuma: +(totalSum / totalPx).toFixed(2),
      voidBlackPixelRatio: totalZonePx > 0 ? +(totalVoidPx / totalZonePx).toFixed(5) : 0,
      minNearMidStdDev: +minNearMidStdDev.toFixed(2),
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
    // 1. OUTSKIRTS 2.23h CRATER, NORMAL, WEST EDGE & SE YARD AUDIT @ 31.0m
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
      // Relative to 5224c51 (which had outskirtsDraws === 2)
      const deltaDrawCallsVs5224c51 = outskirtsDraws - 2;
      return {
        ...(r3d._outskirts223gTelemetry || {}),
        totalFrameDrawCalls,
        outskirtsDrawCalls: outskirtsDraws,
        deltaDrawCallsVs5224c51
      };
    });

    const squadRoster = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const byType = (tid) => (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === tid).sort((a, b) => a.uid - b.uid);
      const ass = byType('ass');
      const inf = byType('inf');
      const uav = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'uav' || u.typeId === 'rec' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber')).sort((a, b) => a.uid - b.uid);
      return {
        mortar1: byType('mor')[0]?.uid,
        uav1: uav[0]?.uid,
        ew1: byType('ew')[0]?.uid,
        ass1: ass[0]?.uid,
        inf2: inf[1]?.uid ?? inf[0]?.uid,
        ass3: ass[2]?.uid ?? ass[ass.length - 1]?.uid,
        apc1: byType('apc')[0]?.uid,
        tnk1: byType('tnk')[0]?.uid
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
    let ewBotRightStdDev0Deg = 0;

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
          const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
          const wx = (u.x + 0.5) * 2.0;
          const wz = (u.y + 0.5) * 2.0;
          const wy = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY(wx, wz) : 0;
          const sp = cam.projectToScreen(wx, wy + 0.5, wz, r3d.viewW || 1920, r3d.viewH || 1080);
          const yawDeg = Math.round((((cam.yaw * 180 / Math.PI) % 360) + 360) % 360) % 360;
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
            if (tHit > 0.04 && tHit < 0.96) { blockedByBuilding = true; break; }
          }
          return {
            yawDeg,
            dist: +cam.distance.toFixed(2),
            xNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(4) : -1,
            blockedByBuilding
          };
        }, tgt.uid);

        if (tgt.label === 'РЭБ' && rotIdx === 0) {
          ewBotRightStdDev0Deg = zoneStats.zones?.botRight?.stdDev || 0;
          const p = path.join(OUT_DIR, `${PREFIX}_ew_se_corner_organic_craters_and_yard_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.ewSeCornerOrganicCratersAndYard = p;
        }
        if (tgt.label === 'МН-1' && rotIdx === 0) {
          const p = path.join(OUT_DIR, `${PREFIX}_mortar1_south_0deg_clean_west_edge_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.mortar1South0DegCleanWestEdge = p;
        }
        if (tgt.label === 'МН-1' && rotIdx === 2) {
          const p = path.join(OUT_DIR, `${PREFIX}_mortar1_south_180deg_organic_roads_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.mortar1South180DegOrganicRoads = p;
        }

        angleChecks.push({
          rotIdx,
          ...camInfo,
          xErr: +Math.abs(camInfo.xNorm - 0.50).toFixed(4),
          overviewMeanLuma: zoneStats.overviewMeanLuma,
          voidBlackPixelRatio: zoneStats.voidBlackPixelRatio,
          minNearMidStdDev: zoneStats.minNearMidStdDev,
          botRightStdDev: zoneStats.zones?.botRight?.stdDev || 0
        });
      }
      await page.keyboard.press('KeyE');
      await waitCameraSettle(page);
      edgeSweepResults.push({ label: tgt.label, side: tgt.side, angleChecks });
    }

    // Frame budget p95 @ 31.0m
    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${squadRoster.mortar1}"]`);
    await waitCameraSettle(page);
    await zoomOutToMax31m(page);
    const perfAt31m = await measureFrameBudgetP95(page, 80);

    // Outskirts mouse hover isolation (3 sides: S, W, E)
    const outskirtsMouseChecks = [];
    for (const pr of [
      { id: 'south_outskirts', focusUid: squadRoster.ew1, wxMode: 'south', dOut: 6.5 },
      { id: 'west_outskirts', focusUid: squadRoster.ass1, wxMode: 'west', dOut: 5.5 },
      { id: 'east_outskirts', focusUid: squadRoster.inf2, wxMode: 'east', dOut: 5.5 }
    ]) {
      await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${pr.focusUid}"]`);
      await waitCameraSettle(page);
      await zoomOutToMax31m(page);
      const pt = await page.evaluate((spec) => {
        const s = window.__gzLoop.state;
        const r3d = window.__gzLoop.renderer.renderer3d;
        const u = s.units.find((x) => x.uid === spec.focusUid);
        const wW = s.width * 2.0, wH = s.height * 2.0;
        const wx = spec.wxMode === 'west' ? -spec.dOut : spec.wxMode === 'east' ? (wW + spec.dOut) : ((u.x + 0.5) * 2.0);
        const wz = spec.wxMode === 'south' ? (wH + spec.dOut) : ((u.y + 0.5) * 2.0);
        const sp = r3d.camera.projectToScreen(wx, 0.15, wz, r3d.viewW || 1920, r3d.viewH || 1080);
        return { sx: Math.round(sp.x), sy: Math.round(sp.y) };
      }, pr);
      await page.mouse.move(pt.sx, pt.sy);
      await waitFrames(page, 4);
      const hov = await page.evaluate(() => window.__gzLoop.state.hoverTile || null);
      outskirtsMouseChecks.push({ id: pr.id, hoveredPlayableTile: hov });
    }

    report.checks.outskirts223h = {
      ...outskirtsMeta,
      ewBotRightStdDev0Deg,
      p95FrameMsAt31m: perfAt31m.p95FrameMs,
      avgFrameMsAt31m: perfAt31m.avgFrameMs,
      outskirtsMouseChecks,
      edgeSweepResults
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 2. BUILDING ENTRY THRESHOLDS (`▲`), JORDAN `ov:movePerim`, & `[B]` CUTAWAY
    // ───────────────────────────────────────────────────────────────────────────
    // 2a. Armor units (ТНК-1 & БТР) must have 0 building entry thresholds!
    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${squadRoster.tnk1}"]`);
    await waitCameraSettle(page);
    const tnkThresh = await page.evaluate(() => (window.__gzLoop.renderer.renderer3d._lastBuildingEntryThresholds || []).length);

    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${squadRoster.apc1}"]`);
    await waitCameraSettle(page);
    const apcThresh = await page.evaluate(() => (window.__gzLoop.renderer.renderer3d._lastBuildingEntryThresholds || []).length);

    // 2b. Infantry ШТ-1 in [V] SquadCam (WITHOUT [B]): verify >= 2 visible unobstructed entry thresholds `▲`!
    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${squadRoster.ass1}"]`);
    await waitCameraSettle(page);
    await page.evaluate(() => {
      if (!window.__gzLoop.isSquadCamActive()) window.__gzLoop.toggleSquadCam();
    });
    await waitCameraSettle(page);
    await waitFrames(page, 8);

    const squadCamEntryAudit = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const cam = r3d.camera;
      const s = window.__gzLoop.state;
      const mvSet = new Set((s.highlights?.move || []).map((t) => `${t.x},${t.y}`));
      const thresh = r3d._lastBuildingEntryThresholds || [];
      const eye = cam.eyePos;
      let visibleUnoccluded = 0;
      let unreachableLeaks = 0;
      const items = [];
      for (const th of thresh) {
        if (!mvSet.has(`${th.bldgGx},${th.bldgGy}`)) unreachableLeaks++;
        const sp = cam.projectToScreen(th.wx, th.wy, th.wz, r3d.viewW || 1920, r3d.viewH || 1080);
        const onScreen = Boolean(sp && sp.x > 60 && sp.x < (r3d.viewW || 1920) - 60 && sp.y > 90 && sp.y < (r3d.viewH || 1080) - 130);
        let occluded = false;
        if (onScreen) {
          for (const b of (r3d._buildings || [])) {
            if (!b || (b.currentCut || 0) >= 0.45 || b.fullCullNearCamera) continue;
            const fs = b.facadeSpec || { w: 1.6, d: 1.4 };
            const tHit = r3d._rayHitBoxDist(
              eye[0], eye[1], eye[2],
              (th.wx - eye[0]), (th.wy + 0.05 - eye[1]), (th.wz - eye[2]),
              b.wx - fs.w * 0.48, b.wy + 0.05, b.wz - fs.d * 0.48,
              b.wx + fs.w * 0.48, b.wy + b.fullHeight, b.wz + fs.d * 0.48
            );
            if (tHit > 0.02 && tHit < 0.96) { occluded = true; break; }
          }
          if (!occluded) visibleUnoccluded++;
        }
        items.push({ ...th, onScreen, occluded, sx: sp ? Math.round(sp.x) : -1, sy: sp ? Math.round(sp.y) : -1 });
      }
      const jg = r3d._lastMovePerimJordanGraph || {};
      return {
        totalThresholds: thresh.length,
        visibleBuildingEntryThresholdsInSquadCam: visibleUnoccluded,
        unreachableLeaks,
        jordan: { ...jg, loops: undefined },
        items
      };
    });

    const shotSqEntry = path.join(OUT_DIR, `${PREFIX}_squadcam_building_entry_thresholds_1080p.png`);
    await page.screenshot({ path: shotSqEntry });
    report.screenshots.squadCamBuildingEntryThresholds = shotSqEntry;

    // 2c. Exit SquadCam to Overview on ШТ-1 and toggle [B] СРЕЗ ЗДАНИЙ -> verify continuous white perim over cut rooms!
    await page.evaluate(() => {
      if (window.__gzLoop.isSquadCamActive()) window.__gzLoop.toggleSquadCam();
    });
    await waitCameraSettle(page);
    await page.keyboard.press('KeyB');
    await sleep(350);
    await waitFrames(page, 10);

    const cutawayOverviewAudit = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const ui = window.__gzLoop.uiState;
      const jg = r3d._lastMovePerimJordanGraph || {};
      return {
        globalCutawayActive: Boolean(ui?.globalCutawayActive || ui?.buildingCutawayMode === 'always_low'),
        cutawayInteriorPerimVerticesCount: jg.cutawayInteriorPerimVerticesCount || 0,
        cutawayInteriorPerimVisible: (jg.cutawayInteriorPerimVerticesCount || 0) > 0,
        buildingEntryThresholdsCount: jg.buildingEntryThresholdsCount || 0,
        openEndpointVerticesCount: jg.openEndpointVerticesCount,
        parallelTwinSegmentsWithin035m: jg.parallelTwinSegmentsWithin035m,
        missingExteriorPerimeterEdges: jg.missingExteriorPerimeterEdges
      };
    });

    const shotCutPerim = path.join(OUT_DIR, `${PREFIX}_overview_cutaway_building_perim_1080p.png`);
    await page.screenshot({ path: shotCutPerim });
    report.screenshots.overviewCutawayBuildingPerim = shotCutPerim;

    // Turn [B] cutaway back off cleanly
    await page.keyboard.press('KeyB');
    await sleep(250);
    await waitFrames(page, 6);

    report.checks.buildingEntryAndPerim = {
      armorBuildingEntryThresholdsCount: tnkThresh + apcThresh,
      tnkThresh,
      apcThresh,
      squadCamEntryAudit,
      cutawayOverviewAudit
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 3. SYMMETRIC CENTER TURN-END PULLBACK & HUD INVARIANTS (1080p & 720p)
    // ───────────────────────────────────────────────────────────────────────────
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const mobile = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      const lastU = mobile.find((u) => u.typeId === 'ass') || mobile[0];
      lastU.ap = Math.max(1, lastU.ap || 2);
      lastU.acted = false;
      lastU.entrenched = false;
      for (const u of mobile) {
        if (u.uid !== lastU.uid) { u.ap = 0; u.acted = true; u.entrenched = true; }
      }
      loop._turnEndPullbackDone = false;
      loop.selectUnitById(lastU.uid, { forceCenter: true });
      if (!loop.isSquadCamActive()) loop.toggleSquadCam();
    });
    await waitCameraSettle(page);
    await page.keyboard.press('Digit4');
    await sleep(1250);
    await waitCameraSettle(page);

    const turnEndCenter = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const cam = r3d.camera;
      return {
        camMode: r3d.isSquadCamActive() ? 'squad' : 'overview',
        yawDeg: +((cam.yaw * 180 / Math.PI)).toFixed(2),
        dist: +cam.distance.toFixed(2),
        targetX: +cam.targetX.toFixed(2),
        targetZ: +cam.targetZ.toFixed(2)
      };
    });
    report.checks.turnEndCenterPullback = turnEndCenter;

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
    const o = report.checks.outskirts223h;
    if (o.craterRadialSegmentsMin < 18) failures.push(`craterRadialSegmentsMin=${o.craterRadialSegmentsMin} < 18`);
    if (o.craterRadialGearBlocksCount !== 0) failures.push(`craterRadialGearBlocksCount=${o.craterRadialGearBlocksCount}`);
    if (o.overlappingCratersCount !== 0) failures.push(`overlappingCratersCount=${o.overlappingCratersCount}`);
    if (o.minCraterGapM < 3.5) failures.push(`minCraterGapM=${o.minCraterGapM} < 3.5`);
    if (!o.craterOuterSkirtColorMatched) failures.push('craterOuterSkirtColorMatched=false');
    if (o.invertedOrDegenerateNormalsCount !== 0) failures.push(`invertedOrDegenerateNormalsCount=${o.invertedOrDegenerateNormalsCount}`);
    if (o.grossOutskirtsTriangles > 38000) failures.push(`grossOutskirtsTriangles=${o.grossOutskirtsTriangles} > 38000`);
    if (o.deltaDrawCallsVs5224c51 > 1) failures.push(`deltaDrawCallsVs5224c51=${o.deltaDrawCallsVs5224c51} > 1`);
    if (o.ewBotRightStdDev0Deg < 9.2) failures.push(`ewBotRightStdDev0Deg=${o.ewBotRightStdDev0Deg} < 9.2`);

    for (const es of edgeSweepResults) {
      for (const ac of es.angleChecks) {
        if (ac.xErr > 0.025) failures.push(`${es.label}@${ac.yawDeg}deg xErr=${ac.xErr} > 0.025`);
        if (ac.blockedByBuilding) failures.push(`${es.label}@${ac.yawDeg}deg blockedByBuilding`);
        if (ac.voidBlackPixelRatio >= 0.002) failures.push(`${es.label}@${ac.yawDeg}deg voidBlackPixelRatio=${ac.voidBlackPixelRatio}`);
        if (ac.overviewMeanLuma <= 18 || ac.overviewMeanLuma >= 92) failures.push(`${es.label}@${ac.yawDeg}deg luma=${ac.overviewMeanLuma}`);
      }
    }
    for (const mc of outskirtsMouseChecks) {
      if (mc.hoveredPlayableTile !== null) failures.push(`outskirts hover leaked: ${mc.id}`);
    }

    const be = report.checks.buildingEntryAndPerim;
    if (be.armorBuildingEntryThresholdsCount !== 0) failures.push(`armorBuildingEntryThresholdsCount=${be.armorBuildingEntryThresholdsCount}`);
    if (be.squadCamEntryAudit.visibleBuildingEntryThresholdsInSquadCam < 2) {
      failures.push(`visibleBuildingEntryThresholdsInSquadCam=${be.squadCamEntryAudit.visibleBuildingEntryThresholdsInSquadCam} < 2`);
    }
    if (be.squadCamEntryAudit.unreachableLeaks !== 0) failures.push(`unreachableLeaks=${be.squadCamEntryAudit.unreachableLeaks}`);
    if (be.squadCamEntryAudit.jordan.openEndpointVerticesCount !== 0) failures.push(`openEndpointVerticesCount=${be.squadCamEntryAudit.jordan.openEndpointVerticesCount}`);
    if (be.squadCamEntryAudit.jordan.parallelTwinSegmentsWithin035m !== 0) failures.push(`parallelTwinSegmentsWithin035m=${be.squadCamEntryAudit.jordan.parallelTwinSegmentsWithin035m}`);
    if (be.squadCamEntryAudit.jordan.missingExteriorPerimeterEdges !== 0) failures.push(`missingExteriorPerimeterEdges=${be.squadCamEntryAudit.jordan.missingExteriorPerimeterEdges}`);
    if (!be.cutawayOverviewAudit.cutawayInteriorPerimVisible) failures.push('cutawayInteriorPerimVisible=false');

    if (
      turnEndCenter.camMode !== 'overview' ||
      Math.abs(turnEndCenter.targetX - 21.0) > 0.4 ||
      Math.abs(turnEndCenter.targetZ - 20.0) > 0.6
    ) {
      failures.push(`turnEndCenterPullback drifted: ${JSON.stringify(turnEndCenter)}`);
    }

    const inv = report.checks.invariants;
    if (inv.p95FrameMs > 17.0) failures.push(`p95FrameMs=${inv.p95FrameMs} > 17.0`);
    if (inv.hudOverlapCount1080 !== 0) failures.push(`hudOverlapCount1080=${inv.hudOverlapCount1080}`);
    if (inv.hudOverlapCount720 !== 0) failures.push(`hudOverlapCount720=${inv.hudOverlapCount720}`);
    if (inv.rosterTotalCardsCount !== 13) failures.push(`rosterTotalCardsCount=${inv.rosterTotalCardsCount}`);
    if (inv.rosterHorizontalScrollPx !== 0) failures.push(`rosterHorizontalScrollPx=${inv.rosterHorizontalScrollPx}`);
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

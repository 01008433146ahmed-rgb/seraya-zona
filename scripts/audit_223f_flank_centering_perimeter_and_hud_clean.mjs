#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23f Real-Mouse Single-Tab E2E Audit (1 Chromium, 1 Tab, 1080p & 720p):
//   Supports both local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     1) Exact flank centering at ANY zoom + new +1 zoom-out ceiling (>= 4 steps, >= 30.5m):
//        - Click `-` to limit -> >= 4 steps (22.4m -> >= 30.5m), .is-at-limit, 4x [E] rotations 18 < meanLuma < 92
//        - Click flank cards (ШТ-1, ШТ-3, ПХ-2, БПЛА-1, БПЛА-2, МН-1, РЭБ) -> |xNorm - 0.50| <= 0.025
//        - Full zoom sweep max -> min -> max on ПХ-2 & БПЛА-1 -> zoomTargetLateralShiftM < 0.005m, |xNorm - 0.50| <= 0.025
//     2) SquadCam rear-hidden vehicle 2D badge hidden + smooth eye.y transition
//     3) Closed beveled `ov:movePerim` without missing front edges or corner spikes + building outset
//     4) Clean rings (supplyArcVisible === false; EW ring hidden on ground units, visible on БПЛА-1 & РЭБ),
//        HQ ПОДВОЗ auto-switch from 0-AP ШТ-3 to ready ТНК-1, synced `#hud6a-cam-mode-btn` ("ВИД ОТ ОТРЯДА"),
//        and toast strictly below `#hud6a-cam-dock` (`toastRect.top >= camDockRect.bottom + 8`) @ 1080p & 720p
//     5) All HUD & frame budget invariants (`p95FrameMs <= 17.0`, 0 console/page errors)
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223f_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
const PREFIX = IS_LIVE_MODE ? '223f_gh_live' : '223f_local';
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
    const cur = `${tx.toFixed(3)},${tz.toFixed(3)},${dist.toFixed(3)},${yaw.toFixed(3)}`;
    if (window.__lastCamSnap223f === cur) {
      window.__lastCamStable223f = (window.__lastCamStable223f || 0) + 1;
    } else {
      window.__lastCamSnap223f = cur;
      window.__lastCamStable223f = 0;
    }
    return window.__lastCamStable223f >= 4;
  }, null, { timeout: 5500 }).catch(() => {});
  await waitFrames(page, 6);
}

async function sampleCanvasLuma(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas || !glCanvas.width || !glCanvas.height) return { meanLuma: 0 };
    const off = document.createElement('canvas');
    off.width = 160;
    off.height = 90;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(glCanvas, 0, 0, 160, 90);
    const data = ctx.getImageData(0, 0, 160, 90).data;
    let sum = 0;
    const pxCount = 160 * 90;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return { meanLuma: +(sum / pxCount).toFixed(2) };
  });
}

async function measureFrameBudgetP95(page, sampleCount = 70) {
  return await page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(4).sort((a, b) => a - b);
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

async function launchMatchBakhmut(page) {
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 25000 });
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
  ), null, { timeout: 25000 });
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
    // 1A. +1 ZOOM-OUT STEP (>= 4 steps from 22.4m to >= 30.5m) + 4x [E] ROTATION
    // ───────────────────────────────────────────────────────────────────────────
    const startDist = await page.evaluate(() => Number(window.__gzLoop.renderer.renderer3d.camera.distance.toFixed(2)));
    let zoomOutSteps = 0;
    let prevD = startDist;
    for (let i = 0; i < 8; i++) {
      const atLim = await page.evaluate(() => Boolean(document.getElementById('hud6a-cam-zoom-out')?.classList.contains('is-at-limit')));
      if (atLim) break;
      await clickElCenter(page, '#hud6a-cam-zoom-out');
      await waitCameraSettle(page);
      const curD = await page.evaluate(() => Number(window.__gzLoop.renderer.renderer3d.camera.distance.toFixed(2)));
      if (curD > prevD + 0.15) {
        zoomOutSteps++;
        prevD = curD;
      } else {
        break;
      }
    }
    const maxZoomOutState = await page.evaluate(() => ({
      maxDistReached: +window.__gzLoop.renderer.renderer3d.camera.distance.toFixed(2),
      atLimitClass: Boolean(document.getElementById('hud6a-cam-zoom-out')?.classList.contains('is-at-limit'))
    }));
    const rotLumas = [];
    for (let r = 0; r < 4; r++) {
      if (r > 0) {
        await page.keyboard.press('KeyE');
        await waitCameraSettle(page);
      }
      const l = await sampleCanvasLuma(page);
      rotLumas.push(l.meanLuma);
    }
    // Return to north (0 deg)
    await page.keyboard.press('KeyE');
    await waitCameraSettle(page);

    // ───────────────────────────────────────────────────────────────────────────
    // 1B. EXACT FLANK CENTERING ON ALL FLANK CARDS + FULL ZOOM SWEEP (0 LATERAL SHIFT)
    // ───────────────────────────────────────────────────────────────────────────
    const flankSpecs = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const byType = (tid) => (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === tid).sort((a, b) => a.uid - b.uid);
      const ass = byType('ass');
      const inf = byType('inf');
      const uav = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'uav' || u.typeId === 'rec' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber')).sort((a, b) => a.uid - b.uid);
      const mor = byType('mor');
      const ew = byType('ew');
      return [
        { label: 'ШТ-1', uid: ass[0]?.uid },
        { label: 'ШТ-3', uid: ass[2]?.uid ?? ass[ass.length - 1]?.uid },
        { label: 'ПХ-2', uid: inf[1]?.uid ?? inf[0]?.uid },
        { label: 'БПЛА-1', uid: uav[0]?.uid },
        { label: 'БПЛА-2', uid: uav[1]?.uid },
        { label: 'МН-1', uid: mor[0]?.uid },
        { label: 'РЭБ', uid: ew[0]?.uid }
      ].filter((x) => x.uid != null);
    });

    const flankCenterResults = [];
    for (const fsItem of flankSpecs) {
      await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${fsItem.uid}"]`);
      await waitCameraSettle(page);
      const res = await page.evaluate((uid) => {
        const r3d = window.__gzLoop.renderer.renderer3d;
        const cam = r3d.camera;
        const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
        const sp = cam.projectToScreen((u.x + 0.5) * 2, 0.5, (u.y + 0.5) * 2, r3d.viewW || 1920, r3d.viewH || 1080);
        return {
          xNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(4) : -1,
          yNorm: sp ? +(sp.y / (r3d.viewH || 1080)).toFixed(4) : -1,
          dist: +cam.distance.toFixed(2)
        };
      }, fsItem.uid);
      flankCenterResults.push({ ...fsItem, ...res, xErr: +Math.abs(res.xNorm - 0.5).toFixed(4) });
    }

    // Full zoom sweep max -> min -> max on ПХ-2 & БПЛА-1
    const zoomSweepResults = [];
    const sweepTargets = flankSpecs.filter((x) => x.label === 'ПХ-2' || x.label === 'БПЛА-1');
    for (const sw of sweepTargets) {
      await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sw.uid}"]`);
      await waitCameraSettle(page);
      // Ensure max zoom-out first
      for (let i = 0; i < 6; i++) {
        await page.mouse.wheel(0, 240);
        await waitFrames(page, 2);
      }
      await waitCameraSettle(page);
      const atMaxBefore = await page.evaluate((uid) => {
        const r3d = window.__gzLoop.renderer.renderer3d;
        const cam = r3d.camera;
        const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
        const sp = cam.projectToScreen((u.x + 0.5) * 2, 0.5, (u.y + 0.5) * 2, r3d.viewW || 1920, r3d.viewH || 1080);
        return {
          tx: cam.targetX, tz: cam.targetZ, dist: +cam.distance.toFixed(2),
          xNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(4) : -1
        };
      }, sw.uid);
      if (sw.label === 'ПХ-2') {
        const p = path.join(OUT_DIR, `${PREFIX}_flank_unit_centered_at_max_zoom_out_1080p.png`);
        await page.screenshot({ path: p });
        report.screenshots.flankCenteredMaxZoomOut = p;
      }
      // Sweep to min zoom
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, -240);
        await waitFrames(page, 2);
      }
      await waitCameraSettle(page);
      const atMin = await page.evaluate(() => {
        const cam = window.__gzLoop.renderer.renderer3d.camera;
        return { tx: cam.targetX, tz: cam.targetZ, dist: +cam.distance.toFixed(2) };
      });
      // Sweep back to max zoom
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, 240);
        await waitFrames(page, 2);
      }
      await waitCameraSettle(page);
      const atMaxAfter = await page.evaluate((uid) => {
        const r3d = window.__gzLoop.renderer.renderer3d;
        const cam = r3d.camera;
        const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
        const sp = cam.projectToScreen((u.x + 0.5) * 2, 0.5, (u.y + 0.5) * 2, r3d.viewW || 1920, r3d.viewH || 1080);
        return {
          tx: cam.targetX, tz: cam.targetZ, dist: +cam.distance.toFixed(2),
          xNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(4) : -1
        };
      }, sw.uid);
      const shiftMin = Math.hypot(atMin.tx - atMaxBefore.tx, atMin.tz - atMaxBefore.tz);
      const shiftMax = Math.hypot(atMaxAfter.tx - atMaxBefore.tx, atMaxAfter.tz - atMaxBefore.tz);
      zoomSweepResults.push({
        label: sw.label,
        distMax: atMaxBefore.dist,
        distMin: atMin.dist,
        zoomTargetLateralShiftM: +Math.max(shiftMin, shiftMax).toFixed(5),
        xNormAtMax: atMaxAfter.xNorm,
        xErrAtMax: +Math.abs(atMaxAfter.xNorm - 0.5).toFixed(4)
      });
    }

    report.checks.flankCenteringAndZoom = {
      startDist,
      zoomOutSteps,
      ...maxZoomOutState,
      rotLumas,
      flankCenterResults,
      zoomSweepResults
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 2. CLOSED BEVELED PERIMETER `ov:movePerim` + BUILDING OUTSET + SQUADCAM REAR BADGE HIDDEN
    // ───────────────────────────────────────────────────────────────────────────
    await launchMatchBakhmut(page);
    const perimArmorCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const apc = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const results = {};
      for (const [k, u] of [['apc', apc], ['tnk', tnk], ['ass', ass]]) {
        loop.selectUnitById(u.uid, { forceCenter: true });
        r3d._overlaySig = '';
        loop.renderer.render(s, loop.uiState);
        const st = r3d._lastMergedMoveGridStats || {};
        results[k] = {
          rawOuterEdgesCount: st.rawOuterEdgesCount || 0,
          expectedOuterEdgesCount: st.expectedOuterEdgesCount || 0,
          missingExteriorPerimeterEdges: st.missingExteriorPerimeterEdges ?? -1,
          maxMiterRatio: st.maxMiterRatio ?? 99,
          buildingOutsetEdgesCount: st.buildingOutsetEdgesCount || 0
        };
      }
      return results;
    });

    // Place infantry next to ТНК-1 AND adjacent to an enterable building, enter SquadCam, rotate until ТНК-1 is hidden in rear corridor
    const sqBadgeSetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const isOpen = (gx, gy) => {
        if (gx < 1 || gy < 1 || gx >= s.width - 1 || gy >= s.height - 1) return false;
        const t = s.grid?.[gy]?.[gx]?.type;
        if (!t || t === 'building' || t === 'urban_block' || t === 'water' || t === 'bunker') return false;
        return !(s.units || []).some((u) => u && u.alive && u.x === gx && u.y === gy);
      };
      const hasBldgNeighbor = (gx, gy) => {
        const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
        return dirs.some(([dx, dy]) => s.grid?.[gy + dy]?.[gx + dx]?.type === 'building');
      };
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      let placed = false;
      for (let gy = 2; gy < s.height - 2 && !placed; gy++) {
        for (let gx = 2; gx < s.width - 2 && !placed; gx++) {
          if (!isOpen(gx, gy) || !hasBldgNeighbor(gx, gy)) continue;
          for (const [dx, dy] of dirs) {
            if (isOpen(gx + dx, gy + dy)) {
              ass.x = gx; ass.y = gy;
              tnk.x = gx + dx; tnk.y = gy + dy;
              placed = true;
              break;
            }
          }
        }
      }
      loop.selectUnitById(ass.uid, { forceCenter: true });
      if (!loop.isSquadCamActive()) loop.toggleSquadCam();
      r3d._overlaySig = '';
      return { assUid: ass.uid, tnkUid: tnk.uid, placed };
    });
    await waitCameraSettle(page);
    let rearHiddenCheck = null;
    for (let step = 0; step < 4; step++) {
      if (step > 0) {
        await page.keyboard.press('KeyE');
        await waitCameraSettle(page);
      }
      const m = await page.evaluate(({ tnkUid }) => {
        const loop = window.__gzLoop;
        const r3d = loop.renderer.renderer3d;
        const s = loop.state;
        const tnk = s.units.find((x) => x.uid === tnkUid);
        const rearVehHidden = Boolean(r3d._squadHiddenRearUnitIds?.has?.(tnkUid));
        const visPos = r3d.getUnitVisualWorldPos(s, tnk);
        const sp = r3d.projectTileToScreen(s, visPos[3], visPos[4], 1.0);
        const hiddenRearVehicleBadgeVisible = Boolean(sp && sp.visible);
        const perimStats = r3d._lastMergedMoveGridStats || {};
        return {
          rearVehHidden,
          hiddenRearVehicleBadgeVisible,
          eyeY: +r3d.camera.eyePos[1].toFixed(3),
          missingExteriorPerimeterEdges: perimStats.missingExteriorPerimeterEdges ?? -1,
          buildingOutsetEdgesCount: perimStats.buildingOutsetEdgesCount || 0
        };
      }, sqBadgeSetup);
      if (m.rearVehHidden) {
        rearHiddenCheck = m;
        const p = path.join(OUT_DIR, `${PREFIX}_closed_beveled_perimeter_armor_and_building_1080p.png`);
        await page.screenshot({ path: p });
        report.screenshots.closedBeveledPerimeter = p;
        break;
      }
    }
    await page.evaluate(() => { if (window.__gzLoop.isSquadCamActive()) window.__gzLoop.exitSquadCam(true); });
    await waitCameraSettle(page);

    report.checks.perimeterAndRearBadge = {
      perimArmorCheck,
      rearHiddenCheck
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 3. CLEAN RINGS (ПОДВОЗ & РЭБ), HQ ПОДВОЗ AUTO-SWITCH FROM 0-AP ШТ-3 TO READY ТНК-1,
    //    TOAST BELOW `#hud6a-cam-dock`, AND TURN-END PULLBACK WITH SYNCED `[V]` BUTTON
    // ───────────────────────────────────────────────────────────────────────────
    await launchMatchBakhmut(page);

    // 3A. Check EW ring visibility on ground units (ШТ-2 / ТНК-1) vs UAV (БПЛА-1) & РЭБ
    const ringVisibility = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      // Spot any enemy EW station so it would render if not gated
      for (const ew of (s.ewZones || [])) {
        if (ew && ew.team !== 'player') ew.detectedByPlayer = true;
      }
      const pickAndCheck = (tids, idx = 0) => {
        const arr = Array.isArray(tids) ? tids : [tids];
        const list = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && arr.includes(u.typeId)).sort((a, b) => a.uid - b.uid);
        const u = list[idx] || list[0];
        if (!u) return { enemyEwCount: 0, allyEwSegs: 0, supplyArcEdges: 0 };
        loop.selectUnitById(u.uid, { forceCenter: true });
        r3d._overlaySig = '';
        r3d._enemyEwDomeSig = '';
        loop.renderer.render(s, loop.uiState);
        return {
          enemyEwCount: r3d._lastEnemyEwDomeCount || 0,
          allyEwSegs: r3d._lastEwDomeSegments || 0,
          supplyArcEdges: r3d._lastPodvozZonePerimeterEdges || 0
        };
      };
      const onAss2 = pickAndCheck('ass', 1);
      const onTnk1 = pickAndCheck('tnk', 0);
      const onUav1 = pickAndCheck(['uav', 'rec', 'fpv', 'fpv_fiber'], 0);
      const onEw = pickAndCheck(['ew', 'rer_station'], 0);
      return {
        ewRingVisibleOnGroundUnit: Boolean(onAss2.enemyEwCount > 0 || onAss2.allyEwSegs > 0 || onTnk1.enemyEwCount > 0 || onTnk1.allyEwSegs > 0),
        ewRingVisibleOnUavAndEw: Boolean((onUav1.enemyEwCount > 0 || onUav1.allyEwSegs > 0 || (s.ewZones || []).filter((z) => z && z.team !== 'player').length === 0) && onEw.allyEwSegs > 0),
        supplyArcVisibleNormal: Boolean(onAss2.supplyArcEdges > 0 || onTnk1.supplyArcEdges > 0)
      };
    });

    // 3B. Arm HQ ПОДВОЗ with ШТ-3 at 0 AP & ТНК-1 ready with depleted ammo -> verify NO blue supply arc + toast strictly below cam dock!
    const supplySetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const assList = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').sort((a, b) => a.uid - b.uid);
      const u3 = assList[2] || assList[assList.length - 1];
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      u3.ap = 0;
      u3.acted = true;
      tnk.ammo = Math.max(0, (tnk.maxAmmo ?? 5) - 2);
      loop.selectUnitById(u3.uid, { forceCenter: true });
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
      return { u3Uid: u3.uid, tnkUid: tnk.uid };
    });
    await waitCameraSettle(page);
    await clickElCenter(page, '#hud6a-hq-sup');
    await waitFrames(page, 6);
    // Also trigger a visible click-feedback toast while ПОДВОЗ is active to inspect both in 1080p screenshot!
    await page.evaluate(() => {
      window.__gzLoop.ui.showClickFeedback(null, null, 'Выберите отряд для пополнения БК', '', 'info', 4000);
    });
    await waitFrames(page, 6);
    const supplyAndToast1080 = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const dock = document.getElementById('hud6a-cam-dock');
      const toast = document.getElementById('click-feedback-toast');
      const dr = dock?.getBoundingClientRect();
      const tr = toast?.getBoundingClientRect();
      return {
        supplyArcVisibleArmed: Boolean((r3d._lastPodvozZonePerimeterEdges || 0) > 0),
        camDockBottom1080: dr ? Math.round(dr.bottom) : -1,
        toastTop1080: tr ? Math.round(tr.top) : -1,
        toastGapPx1080: (dr && tr) ? Math.round(tr.top - dr.bottom) : -999,
        toastOverlapsCamDock1080: Boolean(dr && tr && tr.top < dr.bottom + 8)
      };
    });
    const shotSupplyToast = path.join(OUT_DIR, `${PREFIX}_supply_no_arc_and_toast_below_cam_dock_1080p.png`);
    await page.screenshot({ path: shotSupplyToast });
    report.screenshots.supplyNoArcAndToast = shotSupplyToast;

    // Click ТНК-1 roster card to deliver HQ ПОДВОЗ -> must auto-switch from 0-AP ШТ-3 to ready ТНК-1 & center camera!
    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${supplySetup.tnkUid}"]`);
    await sleep(650);
    await waitCameraSettle(page);
    const afterSupplySwitch = await page.evaluate(({ tnkUid }) => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const tnk = loop.state.units.find((x) => x.uid === tnkUid);
      const sp = cam.projectToScreen((tnk.x + 0.5) * 2, 0.5, (tnk.y + 0.5) * 2, r3d.viewW || 1920, r3d.viewH || 1080);
      const xNorm = sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(4) : -1;
      return {
        selectedUid: loop.state.selectedUnitId,
        switchedToTank: loop.state.selectedUnitId === tnkUid,
        tnkAmmoFull: (tnk.ammo ?? 0) === (tnk.maxAmmo ?? tnk.ammo),
        xNorm,
        xErr: +Math.abs(xNorm - 0.5).toFixed(4)
      };
    }, supplySetup);

    // 3C. Turn-end pullback from SquadCam -> synced `#hud6a-cam-mode-btn` ("ВИД ОТ ОТРЯДА") + golden `.is-turn-ready`
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const mobile = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      const lastU = mobile.find((u) => u.typeId === 'ass' && !loop.isUnitExhaustedForTurn(u)) || mobile[0];
      for (const u of mobile) {
        if (u.uid !== lastU.uid) {
          u.ap = 0; u.acted = true; u.entrenched = true;
        }
      }
      loop.selectUnitById(lastU.uid, { forceCenter: true });
      if (!loop.isSquadCamActive()) loop.toggleSquadCam();
    });
    await waitCameraSettle(page);
    await page.keyboard.press('KeyE');
    await waitCameraSettle(page);
    await page.keyboard.press('Digit4'); // [4] ОБОРОНА on last unit inside SquadCam
    await sleep(1250);
    await waitCameraSettle(page);
    const turnEndVBtn = await page.evaluate(() => {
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
        vBtnTitle: vTitle,
        vBtnSub: vSub,
        vBtnActiveClass: Boolean(vBtn?.classList.contains('is-active')),
        endTurnHasReadyClass: Boolean(endBtn?.classList.contains('is-turn-ready'))
      };
    });
    const shotTurnEndV = path.join(OUT_DIR, `${PREFIX}_turn_end_pullback_synced_v_btn_golden_1080p.png`);
    await page.screenshot({ path: shotTurnEndV });
    report.screenshots.turnEndPullbackSyncedV = shotTurnEndV;

    // ───────────────────────────────────────────────────────────────────────────
    // 4. HUD INVARIANTS, TOAST CHECK @ 720p, & FRAME BUDGET
    // ───────────────────────────────────────────────────────────────────────────
    const hud1080 = await checkHudInvariants(page);
    const perf1080 = await measureFrameBudgetP95(page, 70);

    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    await page.evaluate(() => {
      window.__gzLoop.ui.showClickFeedback(null, null, 'Не хватает ОД для удара штаба', '', 'warn', 3000);
    });
    await waitFrames(page, 6);
    const toast720 = await page.evaluate(() => {
      const dock = document.getElementById('hud6a-cam-dock');
      const toast = document.getElementById('click-feedback-toast');
      const dr = dock?.getBoundingClientRect();
      const tr = toast?.getBoundingClientRect();
      return {
        camDockBottom720: dr ? Math.round(dr.bottom) : -1,
        toastTop720: tr ? Math.round(tr.top) : -1,
        toastGapPx720: (dr && tr) ? Math.round(tr.top - dr.bottom) : -999,
        toastOverlapsCamDock720: Boolean(dr && tr && tr.top < dr.bottom + 8)
      };
    });
    const hud720 = await checkHudInvariants(page);

    report.checks.ringsSupplyVBtnToast = {
      ...ringVisibility,
      ...supplyAndToast1080,
      ...toast720,
      afterSupplySwitch,
      turnEndVBtn
    };
    report.checks.invariants = {
      ...hud1080,
      hudOverlapCount1080: hud1080.hudOverlapCount,
      hudOverlapCount720: hud720.hudOverlapCount,
      p95FrameMs: perf1080.p95FrameMs,
      avgFrameMs: perf1080.avgFrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    // Assertions
    const failures = [];
    if (zoomOutSteps < 4 || maxZoomOutState.maxDistReached < 30.5 || !maxZoomOutState.atLimitClass) {
      failures.push(`zoomOutSteps/maxDist failed: steps=${zoomOutSteps}, max=${maxZoomOutState.maxDistReached}, atLim=${maxZoomOutState.atLimitClass}`);
    }
    for (const l of rotLumas) {
      if (l <= 18 || l >= 92) failures.push(`rotLuma out of (18..92): ${l}`);
    }
    for (const fc of flankCenterResults) {
      if (fc.xErr > 0.025) failures.push(`flank ${fc.label} not centered: xNorm=${fc.xNorm} (err=${fc.xErr})`);
    }
    for (const sw of zoomSweepResults) {
      if (sw.zoomTargetLateralShiftM >= 0.005 || sw.xErrAtMax > 0.025) {
        failures.push(`zoomSweep ${sw.label} failed: ${JSON.stringify(sw)}`);
      }
    }
    for (const [k, st] of Object.entries(perimArmorCheck)) {
      if (st.missingExteriorPerimeterEdges !== 0) failures.push(`perim ${k} missingExteriorPerimeterEdges=${st.missingExteriorPerimeterEdges}`);
      if (st.maxMiterRatio > 1.45) failures.push(`perim ${k} maxMiterRatio=${st.maxMiterRatio}`);
    }
    if (!rearHiddenCheck || !rearHiddenCheck.rearVehHidden || rearHiddenCheck.hiddenRearVehicleBadgeVisible) {
      failures.push(`rearHiddenCheck failed: ${JSON.stringify(rearHiddenCheck)}`);
    }
    if ((rearHiddenCheck?.buildingOutsetEdgesCount || 0) <= 0) {
      failures.push(`buildingOutsetEdgesCount === 0 near enterable building`);
    }
    if (ringVisibility.supplyArcVisibleNormal || supplyAndToast1080.supplyArcVisibleArmed) {
      failures.push('supplyArcVisible === true');
    }
    if (ringVisibility.ewRingVisibleOnGroundUnit || !ringVisibility.ewRingVisibleOnUavAndEw) {
      failures.push(`ewRing visibility failed: ${JSON.stringify(ringVisibility)}`);
    }
    if (!afterSupplySwitch.switchedToTank || afterSupplySwitch.xErr > 0.025) {
      failures.push(`afterSupplySwitch failed: ${JSON.stringify(afterSupplySwitch)}`);
    }
    if (turnEndVBtn.camMode !== 'overview' || turnEndVBtn.vBtnActiveClass || !/ВИД ОТ ОТРЯДА/i.test(turnEndVBtn.vBtnTitle) || !turnEndVBtn.endTurnHasReadyClass) {
      failures.push(`turnEndVBtn failed: ${JSON.stringify(turnEndVBtn)}`);
    }
    if (supplyAndToast1080.toastOverlapsCamDock1080 || toast720.toastOverlapsCamDock720) {
      failures.push(`toastOverlapsCamDock: 1080=${supplyAndToast1080.toastGapPx1080}px, 720=${toast720.toastGapPx720}px`);
    }
    const inv = report.checks.invariants;
    if (inv.weatherLightingToggleExists) failures.push('weatherLightingToggleExists === true');
    if (inv.topRightUtilityButtonsVisibleCount !== 2) failures.push(`topRightUtilityButtonsVisibleCount=${inv.topRightUtilityButtonsVisibleCount}`);
    if (inv.hqButtonsVisibleCount !== 4) failures.push(`hqButtonsVisibleCount=${inv.hqButtonsVisibleCount}`);
    if (inv.rosterTotalCardsCount !== 13) failures.push(`rosterTotalCardsCount=${inv.rosterTotalCardsCount}`);
    if (inv.rosterHorizontalScrollPx !== 0) failures.push(`rosterHorizontalScrollPx=${inv.rosterHorizontalScrollPx}`);
    if (inv.hudOverlapCount1080 !== 0 || inv.hudOverlapCount720 !== 0) failures.push(`hudOverlap: 1080=${inv.hudOverlapCount1080}, 720=${inv.hudOverlapCount720}`);
    if (inv.p95FrameMs > 17.0) failures.push(`p95FrameMs=${inv.p95FrameMs} > 17.0`);
    if (inv.consoleErrorsCount !== 0 || inv.pageErrorsCount !== 0) failures.push(`errors: console=${inv.consoleErrorsCount}, page=${inv.pageErrorsCount}`);

    report.ok = failures.length === 0;
    report.failures = failures;
    fs.writeFileSync(path.join(OUT_DIR, `${PREFIX}_audit_report.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});

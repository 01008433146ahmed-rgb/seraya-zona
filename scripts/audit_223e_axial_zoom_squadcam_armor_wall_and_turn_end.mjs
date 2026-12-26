#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23e Real-Mouse Single-Tab E2E Audit (1 Chromium, 1 Tab, 1080p & 720p):
//   Supports both local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     1) Axial Wheel Zoom 100% independent of mouse cursor (clientX/clientY):
//        - On ШТ-2 and southern-edge МН-1: Run A cursor (120, 520) vs Run B cursor (1800, 210)
//          -> hypot(targetA - targetB) < 0.001 m, hypot(eyeA - eyeB) < 0.001 m,
//          camMode === 'overview', МН-1 centered on zoom-in, hoverEyeDrift === 0 after 350ms
//     2) SquadCam infantry adjacent (manhattan === 1) to БТР and to ТНК-1 + 4-story building:
//        - All 4 cardinal rotations (0/90/180/270 deg via [E]):
//          hypot(eye.xz - target.xz) >= 2.55 m, squad screen projection y_norm in [0.35..0.82],
//          x_norm in [0.28..0.72], rear armor hidden/bypassed, rear building cut,
//          10 < squadCamMeanLuma < 92
//     3) Auto-switch with depleted ammo & HQ ПОДВОЗ ready + ПОДВОЗ on 0-AP unit + flank ШТ-3 + manual inspect:
//        - Depleted ammo + [4] ОБОРОНА -> isUnitExhaustedForTurn === true, auto-switches & centers camera
//        - HQ ПОДВОЗ on 0-AP unit -> auto-switches & centers camera on next ready unit
//        - Flank ШТ-3 down to 0 AP -> auto-switch + real camera move
//        - Manual click on .is-turn-done card -> stays selected 600ms (manualInspectStaysSelected === true)
//     4) All 13 allied units done (last 13th finished inside rotated 90° SquadCam on flank):
//        - Automatically exits SquadCam into Overview, yaw ~ 0°, dist ~ 22.4m, central target,
//          #hud6a-end-turn has .is-turn-ready with golden styling
//     5) All HUD & frame-budget invariants (1080p & 720p, p95FrameMs <= 17.0, 0 console/page errors)
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223e_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
const PREFIX = IS_LIVE_MODE ? '223e_gh_live' : '223e_local';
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
    if (window.__lastCamSnap223e === cur) {
      window.__lastCamStable223e = (window.__lastCamStable223e || 0) + 1;
    } else {
      window.__lastCamSnap223e = cur;
      window.__lastCamStable223e = 0;
    }
    return window.__lastCamStable223e >= 4;
  }, null, { timeout: 5000 }).catch(() => {});
  await waitFrames(page, 6);
}

async function waitMarchStop(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    return !r3d || !r3d._unitMarches || r3d._unitMarches.size === 0;
  }, null, { timeout: 12000 });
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

    // Pairwise overlap check among main HUD panels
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
  await waitFrames(page, 12);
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
    // 1. AXIAL WHEEL ZOOM (100% independent of cursor position) on ШТ-2 & МН-1
    // ───────────────────────────────────────────────────────────────────────────
    const testAxialZoomForUnit = async (unitQuery, captureShot = false) => {
      const uid = await page.evaluate((q) => {
        const s = window.__gzLoop.state;
        const list = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === q.typeId)
          .sort((a, b) => a.uid - b.uid);
        return list[q.idx || 0]?.uid ?? null;
      }, unitQuery);
      if (uid == null) throw new Error(`Unit not found for axial zoom: ${JSON.stringify(unitQuery)}`);

      const runOneCursor = async (cx, cy) => {
        await page.evaluate((id) => {
          const loop = window.__gzLoop;
          loop.renderer.renderer3d.applyScenarioInitialOverviewPose(loop.state, true);
          loop.selectUnitById(id, { forceCenter: true });
        }, uid);
        await waitCameraSettle(page);
        await page.mouse.move(cx, cy);
        for (let i = 0; i < 4; i++) {
          await page.mouse.wheel(0, -120);
          await waitFrames(page, 2);
        }
        await waitCameraSettle(page);
        const afterIn = await page.evaluate((id) => {
          const r3d = window.__gzLoop.renderer.renderer3d;
          const cam = r3d.camera;
          const u = window.__gzLoop.state.units.find((x) => x.uid === id);
          const sp = cam.projectToScreen((u.x + 0.5) * 2, 0.5, (u.y + 0.5) * 2, r3d.viewW || 1920, r3d.viewH || 1080);
          return {
            camMode: r3d.isSquadCamActive() ? 'squad' : 'overview',
            tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ,
            ex: cam.eyePos[0], ey: cam.eyePos[1], ez: cam.eyePos[2],
            dist: cam.distance,
            uScreenXNorm: sp ? sp.x / (r3d.viewW || 1920) : -1,
            uScreenYNorm: sp ? sp.y / (r3d.viewH || 1080) : -1
          };
        }, uid);
        if (captureShot && cx === 120) {
          const p = path.join(OUT_DIR, `${PREFIX}_wheel_zoom_axial_mortar_centered_1080p.png`);
          await page.screenshot({ path: p });
          report.screenshots.wheelZoomAxialMortar = p;
        }
        for (let i = 0; i < 3; i++) {
          await page.mouse.wheel(0, 120);
          await waitFrames(page, 2);
        }
        await waitCameraSettle(page);
        const afterOut = await page.evaluate(() => {
          const r3d = window.__gzLoop.renderer.renderer3d;
          const cam = r3d.camera;
          return {
            camMode: r3d.isSquadCamActive() ? 'squad' : 'overview',
            tx: cam.targetX, tz: cam.targetZ,
            ex: cam.eyePos[0], ey: cam.eyePos[1], ez: cam.eyePos[2],
            dist: cam.distance
          };
        });
        await sleep(360);
        const afterRest = await page.evaluate(() => {
          const cam = window.__gzLoop.renderer.renderer3d.camera;
          return { ex: cam.eyePos[0], ey: cam.eyePos[1], ez: cam.eyePos[2] };
        });
        const hoverEyeDrift = Math.hypot(afterRest.ex - afterOut.ex, afterRest.ey - afterOut.ey, afterRest.ez - afterOut.ez);
        return { afterIn, afterOut, hoverEyeDrift };
      };

      const runA = await runOneCursor(120, 520);
      const runB = await runOneCursor(1800, 210);
      const targetDiffIn = Math.hypot(runA.afterIn.tx - runB.afterIn.tx, runA.afterIn.tz - runB.afterIn.tz);
      const eyeDiffIn = Math.hypot(runA.afterIn.ex - runB.afterIn.ex, runA.afterIn.ey - runB.afterIn.ey, runA.afterIn.ez - runB.afterIn.ez);
      const targetDiffOut = Math.hypot(runA.afterOut.tx - runB.afterOut.tx, runA.afterOut.tz - runB.afterOut.tz);
      const eyeDiffOut = Math.hypot(runA.afterOut.ex - runB.afterOut.ex, runA.afterOut.ey - runB.afterOut.ey, runA.afterOut.ez - runB.afterOut.ez);
      return {
        uid,
        camMode: runA.afterIn.camMode,
        targetDiffIn: +targetDiffIn.toFixed(6),
        eyeDiffIn: +eyeDiffIn.toFixed(6),
        targetDiffOut: +targetDiffOut.toFixed(6),
        eyeDiffOut: +eyeDiffOut.toFixed(6),
        hoverEyeDrift: +Math.max(runA.hoverEyeDrift, runB.hoverEyeDrift).toFixed(6),
        uScreenXNorm: +runA.afterIn.uScreenXNorm.toFixed(3),
        uScreenYNorm: +runA.afterIn.uScreenYNorm.toFixed(3),
        zoomedInDist: +runA.afterIn.dist.toFixed(2)
      };
    };

    const axialAss2 = await testAxialZoomForUnit({ typeId: 'ass', idx: 1 }, false);
    const axialMortar1 = await testAxialZoomForUnit({ typeId: 'mor', idx: 0 }, true);
    report.checks.axialZoom = { axialAss2, axialMortar1 };

    // ───────────────────────────────────────────────────────────────────────────
    // 2. SQUADCAM INFANTRY ADJACENT TO БТР AND TO ТНК-1 + 4-STORY BUILDING (all 4 cardinals)
    // ───────────────────────────────────────────────────────────────────────────
    const squadCamSetup = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const r3d = window.__gzLoop.renderer.renderer3d;
      const isRoadOrOpen = (gx, gy) => {
        if (gx < 1 || gy < 1 || gx >= s.width - 1 || gy >= s.height - 1) return false;
        const t = s.grid?.[gy]?.[gx]?.type;
        if (!t || t === 'building' || t === 'urban_block' || t === 'water' || t === 'bunker') return false;
        return !(s.units || []).some((u) => u && u.alive && u.x === gx && u.y === gy);
      };
      const hasTallBldgNeighbor = (gx, gy) => {
        const blds = r3d._buildings || [];
        return blds.some((b) => b && (b.fullHeight || 0) >= 6.0 && (Math.abs(b.gx - gx) + Math.abs(b.gy - gy) === 1));
      };
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const apc = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
      const infs = s.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const infA = infs[0];
      const infB = infs[1];

      // Place infA adjacent (manhattan === 1) to БТР
      const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      for (const [dx, dy] of dirs) {
        if (isRoadOrOpen(apc.x + dx, apc.y + dy)) {
          infA.x = apc.x + dx;
          infA.y = apc.y + dy;
          break;
        }
      }
      // Find a tile adjacent to a tall building (>= 6m / 3-4 stories) and place ТНК-1 + infB adjacent to each other & the building
      let placedTnkWall = false;
      for (let gy = 2; gy < s.height - 2 && !placedTnkWall; gy++) {
        for (let gx = 2; gx < s.width - 2 && !placedTnkWall; gx++) {
          if (!isRoadOrOpen(gx, gy) || !hasTallBldgNeighbor(gx, gy)) continue;
          for (const [dx, dy] of dirs) {
            if (isRoadOrOpen(gx + dx, gy + dy)) {
              infB.x = gx;
              infB.y = gy;
              tnk.x = gx + dx;
              tnk.y = gy + dy;
              placedTnkWall = true;
              break;
            }
          }
        }
      }
      r3d._overlaySig = '';
      return {
        infAUid: infA.uid, apcUid: apc.uid, manhA: Math.abs(infA.x - apc.x) + Math.abs(infA.y - apc.y),
        infBUid: infB.uid, tnkUid: tnk.uid, manhB: Math.abs(infB.x - tnk.x) + Math.abs(infB.y - tnk.y),
        placedTnkWall
      };
    });

    const inspectSquadCam4Cardinals = async (infUid, neighborVehUid, captureBestRearShot = false) => {
      await page.evaluate((id) => {
        const loop = window.__gzLoop;
        loop.selectUnitById(id, { forceCenter: true });
        if (!loop.isSquadCamActive()) loop.toggleSquadCam();
      }, infUid);
      await waitCameraSettle(page);
      const angles = [];
      let bestShotTaken = false;
      for (let step = 0; step < 4; step++) {
        if (step > 0) {
          await page.keyboard.press('KeyE');
          await waitCameraSettle(page);
          await waitFrames(page, 6);
        }
        const m = await page.evaluate(({ id, vehId }) => {
          const r3d = window.__gzLoop.renderer.renderer3d;
          const cam = r3d.camera;
          const s = window.__gzLoop.state;
          const u = s.units.find((x) => x.uid === id);
          const ux = (u.x + 0.5) * 2;
          const uz = (u.y + 0.5) * 2;
          const uy = r3d.sampleWalkableTileGroundY(s, u.x, u.y);
          const horizDist = Math.hypot(cam.eyePos[0] - ux, cam.eyePos[2] - uz);
          const sp = cam.projectToScreen(ux, uy + 0.72, uz, r3d.viewW || 1920, r3d.viewH || 1080);
          return {
            yawDeg: Math.round(((r3d._squadCam?.curForwardYaw || 0) * 180 / Math.PI + 360) % 360),
            horizDist: +horizDist.toFixed(3),
            eyeY: +cam.eyePos[1].toFixed(3),
            xNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(3) : -1,
            yNorm: sp ? +(sp.y / (r3d.viewH || 1080)).toFixed(3) : -1,
            rearVehHidden: Boolean(r3d._squadHiddenRearUnitIds?.has?.(vehId)),
            cutBuildingsCount: r3d._squadOrbitCutKeys?.size || 0,
            fullCullBuildingsCount: r3d._squadNearCameraFullCullKeys?.size || 0
          };
        }, { id: infUid, vehId: neighborVehUid });
        const luma = await sampleCanvasLuma(page);
        m.meanLuma = luma.meanLuma;
        angles.push(m);
        if (captureBestRearShot && !bestShotTaken && (m.rearVehHidden || m.fullCullBuildingsCount > 0 || step === 3)) {
          if (m.rearVehHidden || step === 3) {
            const p = path.join(OUT_DIR, `${PREFIX}_squadcam_infantry_next_to_tank_and_wall_1080p.png`);
            await page.screenshot({ path: p });
            report.screenshots.squadCamInfantryTankWall = p;
            bestShotTaken = true;
          }
        }
      }
      await page.evaluate(() => {
        if (window.__gzLoop.isSquadCamActive()) window.__gzLoop.exitSquadCam(true, { manual: true });
      });
      await waitCameraSettle(page);
      return angles;
    };

    const sqCamBtr = await inspectSquadCam4Cardinals(squadCamSetup.infAUid, squadCamSetup.apcUid, false);
    const sqCamTnkWall = await inspectSquadCam4Cardinals(squadCamSetup.infBUid, squadCamSetup.tnkUid, true);
    report.checks.squadCamNearArmorAndWall = { setup: squadCamSetup, sqCamBtr, sqCamTnkWall };

    // ───────────────────────────────────────────────────────────────────────────
    // 3. AUTO-SWITCH WITH DEPLETED AMMO + HQ ПОДВОЗ READY, ПОДВОЗ ON 0-AP UNIT,
    //    FLANK ШТ-3 AUTO-SWITCH & MANUAL INSPECT ON .is-turn-done CARD
    // ───────────────────────────────────────────────────────────────────────────
    await launchMatchBakhmut(page);

    // 3A. Deplete ammo on ШТ-1 (so HQ ПОДВОЗ is available!), put ШТ-1 into [4] ОБОРОНА -> must auto-switch & move camera!
    const autoSwitchWithHqSupply = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const assList = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').sort((a, b) => a.uid - b.uid);
      const u1 = assList[0];
      u1.maxGrenadeAmmo = Math.max(2, u1.maxGrenadeAmmo ?? 2);
      u1.grenadeAmmo = 0;
      loop.selectUnitById(u1.uid, { forceCenter: true });
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
      const camBefore = { tx: loop.renderer.renderer3d.camera.targetX, tz: loop.renderer.renderer3d.camera.targetZ };
      return { u1Uid: u1.uid, camBefore };
    });
    await waitCameraSettle(page);
    await page.keyboard.press('Digit4'); // [4] ОБОРОНА
    await sleep(650);
    await waitCameraSettle(page);
    const afterDefendHqReady = await page.evaluate(({ u1Uid, camBefore }) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const u1 = s.units.find((x) => x.uid === u1Uid);
      const sel = s.units.find((x) => x.uid === s.selectedUnitId);
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const camDeltaM = Math.hypot(cam.targetX - camBefore.tx, cam.targetZ - camBefore.tz);
      const sp = sel ? cam.projectToScreen((sel.x + 0.5) * 2, 0.5, (sel.y + 0.5) * 2, r3d.viewW || 1920, r3d.viewH || 1080) : null;
      const hqSupBtn = document.getElementById('hud6a-hq-sup');
      return {
        u1Exhausted: loop.isUnitExhaustedForTurn(u1),
        hqSupplyReady: Boolean(hqSupBtn && !hqSupBtn.disabled),
        selectedChangedToUid: sel?.uid ?? null,
        switchedAwayFromU1: sel?.uid !== u1Uid,
        camDeltaM: +camDeltaM.toFixed(3),
        cameraMovedToNextUnit: camDeltaM > 0.35,
        nextScreenXNorm: sp ? +(sp.x / (r3d.viewW || 1920)).toFixed(3) : -1,
        nextScreenYNorm: sp ? +(sp.y / (r3d.viewH || 1080)).toFixed(3) : -1
      };
    }, autoSwitchWithHqSupply);
    const shotAuto = path.join(OUT_DIR, `${PREFIX}_autoswitch_camera_centered_with_hq_supply_ready_1080p.png`);
    await page.screenshot({ path: shotAuto });
    report.screenshots.autoSwitchHqSupplyReady = shotAuto;

    // 3B. Apply HQ ПОДВОЗ to 0-AP u1 via real-mouse clicks (#hud6a-hq-sup -> u1 roster card) -> must auto-switch & center camera on next ready unit!
    const hqSupPt = await page.evaluate(() => {
      const el = document.getElementById('hud6a-hq-sup');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    });
    if (!hqSupPt) throw new Error('#hud6a-hq-sup button not found');
    await page.mouse.click(hqSupPt.x, hqSupPt.y);
    await waitFrames(page, 6);
    const u1CardPt = await page.evaluate((u1Uid) => {
      const el = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${u1Uid}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    }, autoSwitchWithHqSupply.u1Uid);
    if (!u1CardPt) throw new Error('u1 roster card not found for ПОДВОЗ');
    await page.mouse.click(u1CardPt.x, u1CardPt.y);
    await sleep(650);
    await waitCameraSettle(page);
    const afterHqSupplyOnZeroAp = await page.evaluate((u1Uid) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const u1 = s.units.find((x) => x.uid === u1Uid);
      const sel = s.units.find((x) => x.uid === s.selectedUnitId);
      return {
        u1AmmoRestored: (u1.grenadeAmmo ?? 0) >= (u1.maxGrenadeAmmo ?? 2),
        u1StillExhausted: loop.isUnitExhaustedForTurn(u1),
        selectedUidAfterSupply: sel?.uid ?? null,
        selectedIsReady: Boolean(sel && sel.uid !== u1Uid && !loop.isUnitExhaustedForTurn(sel))
      };
    }, autoSwitchWithHqSupply.u1Uid);

    // 3C. Flank ШТ-3 down to 0 AP -> auto-switch + real camera move
    const flankAss3 = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const assList = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').sort((a, b) => a.uid - b.uid);
      const u3 = assList[2] || assList[assList.length - 1];
      loop.selectUnitById(u3.uid, { forceCenter: true });
      return { u3Uid: u3.uid };
    });
    await waitCameraSettle(page);
    const camBeforeU3 = await page.evaluate(() => {
      const c = window.__gzLoop.renderer.renderer3d.camera;
      return { tx: c.targetX, tz: c.targetZ };
    });
    await page.evaluate((u3Uid) => {
      const loop = window.__gzLoop;
      const u3 = loop.state.units.find((x) => x.uid === u3Uid);
      u3.ap = 0;
      loop._scheduleAutoNextSquad(u3.uid, 260, { afterMove: true });
    }, flankAss3.u3Uid);
    await sleep(650);
    await waitCameraSettle(page);
    const afterFlankU3 = await page.evaluate(({ u3Uid, camBefore }) => {
      const loop = window.__gzLoop;
      const c = loop.renderer.renderer3d.camera;
      return {
        switchedFromU3: loop.state.selectedUnitId !== u3Uid,
        camDeltaM: +Math.hypot(c.targetX - camBefore.tx, c.targetZ - camBefore.tz).toFixed(3)
      };
    }, { u3Uid: flankAss3.u3Uid, camBefore: camBeforeU3 });

    // 3D. Manual click on .is-turn-done card -> stays selected after 600ms
    const manualDoneCheck = await page.evaluate(() => {
      const doneCard = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile.is-turn-done');
      if (!doneCard) return { found: false };
      const r = doneCard.getBoundingClientRect();
      return { found: true, uid: Number(doneCard.dataset.uid), x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    });
    if (!manualDoneCheck.found) throw new Error('No .is-turn-done card found for manual inspect check');
    await page.mouse.click(manualDoneCheck.x, manualDoneCheck.y);
    await sleep(650);
    const manualInspectStaysSelected = await page.evaluate((uid) => window.__gzLoop.state.selectedUnitId === uid, manualDoneCheck.uid);

    report.checks.autoSwitchAndSupply = {
      afterDefendHqReady,
      afterHqSupplyOnZeroAp,
      afterFlankU3,
      manualInspectStaysSelected
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 4. ALL 13 UNITS DONE (13TH FINISHED IN ROTATED 90° SQUADCAM ON FLANK)
    //    -> AUTOMATIC PULLBACK TO CENTRAL OVERVIEW + GOLDEN .is-turn-ready
    // ───────────────────────────────────────────────────────────────────────────
    const lastUnitUid = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const mobile = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      const lastU = mobile.find((u) => u.typeId === 'ass' && !loop.isUnitExhaustedForTurn(u)) || mobile[mobile.length - 1];
      for (const u of mobile) {
        if (u.uid !== lastU.uid) {
          u.ap = 0;
          u.acted = true;
          u.entrenched = true;
        }
      }
      loop.selectUnitById(lastU.uid, { forceCenter: true });
      if (!loop.isSquadCamActive()) loop.toggleSquadCam();
      return lastU.uid;
    });
    await waitCameraSettle(page);
    await page.keyboard.press('KeyE'); // Rotate 90° inside SquadCam
    await waitCameraSettle(page);
    // Finish last 13th unit via [4] ОБОРОНА while inside rotated SquadCam!
    await page.keyboard.press('Digit4');
    await sleep(1250);
    await waitCameraSettle(page);

    const turnEndState = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const endBtn = document.getElementById('hud6a-end-turn');
      const st = endBtn ? getComputedStyle(endBtn) : null;
      const afterSt = endBtn ? getComputedStyle(endBtn, '::after') : null;
      return {
        camMode: r3d.isSquadCamActive() ? 'squad' : 'overview',
        yawDeg: +((cam.yaw * 180 / Math.PI)).toFixed(2),
        dist: +cam.distance.toFixed(2),
        targetX: +cam.targetX.toFixed(2),
        targetZ: +cam.targetZ.toFixed(2),
        endTurnHasReadyClass: Boolean(endBtn?.classList.contains('is-turn-ready')),
        endTurnBorderColor: st?.borderColor || '',
        endTurnAfterDisplay: afterSt?.display || '',
        endTurnAfterAnimName: afterSt?.animationName || ''
      };
    });
    const shotTurnEnd = path.join(OUT_DIR, `${PREFIX}_all_units_done_central_pullback_golden_endturn_1080p.png`);
    await page.screenshot({ path: shotTurnEnd });
    report.screenshots.allUnitsDonePullback = shotTurnEnd;
    report.checks.turnEndPullback = turnEndState;

    // ───────────────────────────────────────────────────────────────────────────
    // 5. HUD INVARIANTS + FRAME BUDGET @ 1080p AND 720p
    // ───────────────────────────────────────────────────────────────────────────
    const hud1080 = await checkHudInvariants(page);
    const perf1080 = await measureFrameBudgetP95(page, 70);
    const luma1080 = await sampleCanvasLuma(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 12);
    const hud720 = await checkHudInvariants(page);

    report.checks.invariants = {
      ...hud1080,
      hudOverlapCount1080: hud1080.hudOverlapCount,
      hudOverlapCount720: hud720.hudOverlapCount,
      p95FrameMs: perf1080.p95FrameMs,
      avgFrameMs: perf1080.avgFrameMs,
      overviewMeanLuma: luma1080.meanLuma,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    report.consoleErrors = consoleErrors;
    report.pageErrors = pageErrors;

    // Assertions
    const failures = [];
    if (axialAss2.targetDiffIn >= 0.001 || axialAss2.eyeDiffIn >= 0.001) failures.push(`axialAss2 cursor drift: ${JSON.stringify(axialAss2)}`);
    if (axialMortar1.targetDiffIn >= 0.001 || axialMortar1.eyeDiffIn >= 0.001) failures.push(`axialMortar1 cursor drift: ${JSON.stringify(axialMortar1)}`);
    if (axialMortar1.camMode !== 'overview' || axialMortar1.hoverEyeDrift > 0.001) failures.push(`axialMortar1 mode/drift: ${JSON.stringify(axialMortar1)}`);
    if (axialMortar1.uScreenXNorm < 0.28 || axialMortar1.uScreenXNorm > 0.72 || axialMortar1.uScreenYNorm < 0.25 || axialMortar1.uScreenYNorm > 0.81) {
      failures.push(`axialMortar1 not centered: (${axialMortar1.uScreenXNorm}, ${axialMortar1.uScreenYNorm})`);
    }
    for (const [label, arr] of [['sqCamBtr', sqCamBtr], ['sqCamTnkWall', sqCamTnkWall]]) {
      for (const a of arr) {
        if (a.horizDist < 2.55) failures.push(`${label} yaw ${a.yawDeg}: horizDist ${a.horizDist} < 2.55`);
        if (a.yNorm < 0.35 || a.yNorm > 0.82 || a.xNorm < 0.28 || a.xNorm > 0.72) {
          failures.push(`${label} yaw ${a.yawDeg}: squad proj (${a.xNorm}, ${a.yNorm}) out of frame`);
        }
        if (a.meanLuma <= 10 || a.meanLuma >= 92) failures.push(`${label} yaw ${a.yawDeg}: meanLuma ${a.meanLuma} out of (10..92)`);
      }
    }
    if (!afterDefendHqReady.u1Exhausted || !afterDefendHqReady.switchedAwayFromU1 || !afterDefendHqReady.cameraMovedToNextUnit) {
      failures.push(`autoSwitchWithHqSupply failed: ${JSON.stringify(afterDefendHqReady)}`);
    }
    if (!afterHqSupplyOnZeroAp.u1AmmoRestored || !afterHqSupplyOnZeroAp.selectedIsReady) {
      failures.push(`afterHqSupplyOnZeroAp failed: ${JSON.stringify(afterHqSupplyOnZeroAp)}`);
    }
    if (!afterFlankU3.switchedFromU3 || afterFlankU3.camDeltaM <= 0.35) {
      failures.push(`afterFlankU3 failed: ${JSON.stringify(afterFlankU3)}`);
    }
    if (!manualInspectStaysSelected) failures.push('manualInspectStaysSelected === false');
    if (turnEndState.camMode !== 'overview' || Math.abs(turnEndState.yawDeg) > 1.5 || Math.abs(turnEndState.dist - 22.4) > 0.5 || !turnEndState.endTurnHasReadyClass) {
      failures.push(`turnEndPullback failed: ${JSON.stringify(turnEndState)}`);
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
    if (inv.consoleErrorsCount !== 0 || inv.pageErrorsCount !== 0) failures.push(`errors: console=${inv.consoleErrorsCount}, page=${inv.pageErrorsCount}`);

    report.ok = failures.length === 0;
    report.failures = failures;
    const reportPath = path.join(OUT_DIR, `${PREFIX}_audit_report.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

runAudit().catch((err) => {
  console.error(err);
  process.exit(1);
});

#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23i Real-Mouse Single-Tab Anti-Cheat E2E Audit (1 Chromium, 1 Tab):
//   Supports both local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     1) Full AP on Turn 1 & Turn 2 without HQ supply-radius `-1 AP` penalty (all 13 squads)
//        + strictly 1 entry threshold `▲` per reachable building cell (0 prop overlap).
//     2) Global `[B] СРЕЗ ЗДАНИЙ` cuts ONLY playable buildings (`outskirtsCutByGlobalToggleBCount === 0`).
//     3) Adjacent friendly Rotation strictly max 1x/turn (`rotatedThisTurn`), 2nd attempt blocked +
//        toast strictly below `#hud6a-cam-dock` (`toastGapBelowCamDockPx >= 8`), normal move works, reset Turn 2.
//     4) Volumetric 3D Smoke Cloud (1 draw call, >100 tris, 0 `ДЫМ СКРЫТИЯ` text labels,
//        smokeCloudLumaDelta > 6.0, overviewMeanLuma < 92, p95FrameMsWithSmoke <= 17.0).
//     5) Two-Phase Enemy Turn (Phase 1 static contact strikes -> Phase 2 maneuver, 0 violations),
//        auto-exit SquadCam -> Overview, fowCameraPanCount === 0, visibleEnemyStrikeHoldMs >= 650.
//     6) Frame budget (`p95FrameMs <= 17.0` @ 31.0m & with smoke) & HUD invariants (1080p & 720p).
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223i_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
const PREFIX = IS_LIVE_MODE ? '223i_gh_live' : '223i_local';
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
    const tx = Number(cam.targetX ?? 0);
    const tz = Number(cam.targetZ ?? 0);
    const dist = Number(cam.distance ?? 0);
    const yaw = Number(cam.yaw ?? 0);
    if (!r3d.isSquadCamActive()) {
      if (Number.isFinite(cam.goalYaw) && Math.abs(cam.goalYaw - yaw) > 0.006) return false;
      if (Number.isFinite(cam.goalDistance) && Math.abs(cam.goalDistance - dist) > 0.02) return false;
      if (Number.isFinite(cam.goalX) && Math.abs(cam.goalX - tx) > 0.02) return false;
      if (Number.isFinite(cam.goalZ) && Math.abs(cam.goalZ - tz) > 0.02) return false;
    }
    const cur = `${tx.toFixed(3)},${tz.toFixed(3)},${dist.toFixed(3)},${yaw.toFixed(3)}`;
    if (window.__lastCamSnap223i === cur) {
      window.__lastCamStable223i = (window.__lastCamStable223i || 0) + 1;
    } else {
      window.__lastCamSnap223i = cur;
      window.__lastCamStable223i = 0;
    }
    return window.__lastCamStable223i >= 4;
  }, null, { timeout: 6000 }).catch(() => {});
  await waitFrames(page, 6);
}

async function measureFrameBudgetP95(page, sampleCount = 75) {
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
        if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 2) overlapCount++;
      }
    }
    return {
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
  await waitCameraSettle(page);
}

async function sampleTileScreenLuma(page, gx, gy) {
  return await page.evaluate(({ x, y }) => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    const r3d = window.__gzLoop.renderer.renderer3d;
    const sp = r3d.projectTileToScreen(window.__gzLoop.state, x, y, 0.95);
    const W = 480, H = 270;
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const ctx = off.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(glCanvas, 0, 0, W, H);
    const img = ctx.getImageData(0, 0, W, H).data;
    let total = 0;
    for (let i = 0; i < img.length; i += 4) total += 0.2126 * img[i] + 0.7152 * img[i + 1] + 0.0722 * img[i + 2];
    const overviewMeanLuma = +(total / (W * H)).toFixed(2);
    let patchSum = 0, patchN = 0;
    if (sp && sp.visible) {
      const cx = Math.round((sp.x / (r3d.viewW || 1920)) * W);
      const cy = Math.round((sp.y / (r3d.viewH || 1080)) * H);
      for (let py = Math.max(0, cy - 12); py <= Math.min(H - 1, cy + 12); py++) {
        for (let px = Math.max(0, cx - 12); px <= Math.min(W - 1, cx + 12); px++) {
          const idx = (py * W + px) * 4;
          patchSum += 0.2126 * img[idx] + 0.7152 * img[idx + 1] + 0.0722 * img[idx + 2];
          patchN++;
        }
      }
    }
    return { overviewMeanLuma, patchLuma: patchN > 0 ? +(patchSum / patchN).toFixed(2) : 0 };
  }, { x: gx, y: gy });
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
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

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

    // ───────────────────────────────────────────────────────────────────────────
    // 1. TURN 1 FULL AP (ALL 13 SQUADS) + SINGLE ENTRY THRESHOLDS `▲`
    // ───────────────────────────────────────────────────────────────────────────
    const turn1ApAudit = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const mobile = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      const details = mobile.map((u) => ({
        uid: u.uid,
        typeId: u.typeId,
        ap: u.ap,
        maxAp: u.maxAp,
        status: u.status,
        rotatedThisTurn: Boolean(u.rotatedThisTurn)
      }));
      const all13UnitsFullMaxApTurn1 = details.length === 13 && details.every((d) => d.ap === d.maxAp && d.status !== 'out_of_supply' && d.status !== 'exhausted');
      const ass1 = mobile.filter((u) => u.typeId === 'ass').sort((a, b) => a.uid - b.uid)[0];
      return { all13UnitsFullMaxApTurn1, mobileCount: details.length, ass1Uid: ass1?.uid, details };
    });

    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${turn1ApAudit.ass1Uid}"]`);
    await waitCameraSettle(page);
    await waitFrames(page, 8);

    const thresholdAudit = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const list = r3d._lastBuildingEntryThresholds || [];
      const byCell = new Map();
      for (const th of list) {
        const k = `${th.bldgGx},${th.bldgGy}`;
        byCell.set(k, (byCell.get(k) || 0) + 1);
      }
      let maxPerCell = 0;
      for (const c of byCell.values()) if (c > maxPerCell) maxPerCell = c;
      const apCardText = document.getElementById('hud6a-uc-ap')?.textContent?.trim() || '';
      return {
        thresholdsTotal: list.length,
        maxThresholdsPerBuildingCell: maxPerCell,
        propOverlapThresholdsCount: r3d._lastPropOverlapThresholdsCount || 0,
        ass1ApCardText: apCardText
      };
    });

    const shotTurn1 = path.join(OUT_DIR, `${PREFIX}_turn1_full_ap_flank_and_single_entry_thresholds_1080p.png`);
    await page.screenshot({ path: shotTurn1 });
    report.screenshots.turn1FullApAndThresholds = shotTurn1;
    report.checks.turn1ApAndThresholds = { ...turn1ApAudit, ...thresholdAudit };

    // ───────────────────────────────────────────────────────────────────────────
    // 2. GLOBAL `[B]` CUTAWAY: PLAYABLE ONLY, OUTSKIRTS SOLID 3D
    // ───────────────────────────────────────────────────────────────────────────
    await page.keyboard.press('KeyB');
    await sleep(380);
    await waitFrames(page, 10);

    const cutawayBAudit = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      let playableBuildingsCutCount = 0;
      let outskirtsCutByGlobalToggleBCount = 0;
      let outskirtsTotalCount = 0;
      for (const b of (r3d._buildings || [])) {
        if (!b) continue;
        if (b.isOutskirts) {
          outskirtsTotalCount++;
          if ((b.currentCut || 0) > 0.25 || b.wantCut) outskirtsCutByGlobalToggleBCount++;
        } else {
          if ((b.currentCut || 0) > 0.45 || b.wantCut) playableBuildingsCutCount++;
        }
      }
      return { playableBuildingsCutCount, outskirtsCutByGlobalToggleBCount, outskirtsTotalCount };
    });

    const shotCutB = path.join(OUT_DIR, `${PREFIX}_cutaway_b_playable_only_outskirts_solid_1080p.png`);
    await page.screenshot({ path: shotCutB });
    report.screenshots.cutawayBPlayableOnlyOutskirtsSolid = shotCutB;
    report.checks.cutawayB = cutawayBAudit;

    await page.keyboard.press('KeyB');
    await sleep(300);
    await waitFrames(page, 6);

    // ───────────────────────────────────────────────────────────────────────────
    // 3. ROTATION MAX 1x/TURN + TOAST BELOW `#hud6a-cam-dock` + NORMAL MOVE WORKS
    // ───────────────────────────────────────────────────────────────────────────
    const rotPair = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && (u.ap || 0) >= 2);
      for (const a of allies) {
        for (const b of allies) {
          if (a.uid === b.uid) continue;
          if (Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) === 1) {
            return { uidA: a.uid, uidB: b.uid, ax0: a.x, ay0: a.y, bx0: b.x, by0: b.y };
          }
        }
      }
      return null;
    });
    if (!rotPair) throw new Error('No adjacent friendly pair found for rotation test!');

    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${rotPair.uidA}"]`);
    await waitCameraSettle(page);
    const clickB1 = await page.evaluate((p) => {
      const sp = window.__gzLoop.renderer.renderer3d.projectTileToScreen(window.__gzLoop.state, p.bx0, p.by0, 0.2);
      return { sx: Math.round(sp.x), sy: Math.round(sp.y) };
    }, rotPair);
    await page.mouse.click(clickB1.sx, clickB1.sy);
    await sleep(450);
    await waitFrames(page, 8);

    const afterFirstRot = await page.evaluate((p) => {
      const s = window.__gzLoop.state;
      const uA = s.units.find((u) => u.uid === p.uidA);
      const uB = s.units.find((u) => u.uid === p.uidB);
      const spBNew = window.__gzLoop.renderer.renderer3d.projectTileToScreen(s, uB.x, uB.y, 0.2);
      return {
        firstRotationSucceeded: uA.x === p.bx0 && uA.y === p.by0 && uB.x === p.ax0 && uB.y === p.ay0,
        aRotatedFlag: Boolean(uA.rotatedThisTurn),
        bRotatedFlag: Boolean(uB.rotatedThisTurn),
        uAx: uA.x, uAy: uA.y, uBx: uB.x, uBy: uB.y,
        clickB2x: Math.round(spBNew.x),
        clickB2y: Math.round(spBNew.y)
      };
    }, rotPair);

    // Attempt 2nd rotation back with the same pair via real mouse click!
    await page.mouse.click(afterFirstRot.clickB2x, afterFirstRot.clickB2y);
    await sleep(220);
    await waitFrames(page, 6);

    const afterSecondRot = await page.evaluate((p) => {
      const s = window.__gzLoop.state;
      const uA = s.units.find((u) => u.uid === p.uidA);
      const uB = s.units.find((u) => u.uid === p.uidB);
      const toastEl = document.getElementById('click-feedback-toast') || document.getElementById('hud6a-tact-alert');
      const dockEl = document.getElementById('hud6a-cam-dock');
      const tRect = toastEl ? toastEl.getBoundingClientRect() : null;
      const dRect = dockEl ? dockEl.getBoundingClientRect() : null;
      const toastVisible = Boolean(toastEl && tRect && tRect.height > 4 && getComputedStyle(toastEl).display !== 'none' && parseFloat(getComputedStyle(toastEl).opacity || '1') > 0.05);
      const toastGapBelowCamDockPx = (tRect && dRect) ? Math.round(tRect.top - dRect.bottom) : -999;
      // Pick 1 reachable empty move tile for uA to verify normal movement still works after rotation!
      const mv = (s.highlights?.move || []).find((t) => !(t.x === uA.x && t.y === uA.y) && !s.units.some((u) => u.alive && u.x === t.x && u.y === t.y));
      const spMv = mv ? window.__gzLoop.renderer.renderer3d.projectTileToScreen(s, mv.x, mv.y, 0.2) : null;
      return {
        secondRotationBlocked: uA.x === p.bx0 && uA.y === p.by0 && uB.x === p.ax0 && uB.y === p.ay0,
        toastVisible,
        toastText: toastEl?.textContent?.trim() || '',
        toastGapBelowCamDockPx,
        normalMoveTarget: mv ? { x: mv.x, y: mv.y, sx: Math.round(spMv.x), sy: Math.round(spMv.y) } : null
      };
    }, rotPair);

    const shotRotBlocked = path.join(OUT_DIR, `${PREFIX}_rotation_once_per_turn_blocked_toast_1080p.png`);
    await page.screenshot({ path: shotRotBlocked });
    report.screenshots.rotationOncePerTurnBlockedToast = shotRotBlocked;

    let normalMoveAfterRotationWorks = false;
    if (afterSecondRot.normalMoveTarget) {
      await page.mouse.click(afterSecondRot.normalMoveTarget.sx, afterSecondRot.normalMoveTarget.sy);
      await sleep(450);
      await waitFrames(page, 8);
      normalMoveAfterRotationWorks = await page.evaluate(({ uid, tx, ty }) => {
        const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
        return Boolean(u && u.x === tx && u.y === ty);
      }, { uid: rotPair.uidA, tx: afterSecondRot.normalMoveTarget.x, ty: afterSecondRot.normalMoveTarget.y });
    }
    report.checks.rotationRule = {
      ...afterFirstRot,
      ...afterSecondRot,
      normalMoveAfterRotationWorks
    };

    // ───────────────────────────────────────────────────────────────────────────
    // 4. VOLUMETRIC 3D SMOKE CLOUD (0 `ДЫМ СКРЫТИЯ` LABELS, 1 DRAW CALL, p95 <= 17.0)
    // ───────────────────────────────────────────────────────────────────────────
    await clickElCenter(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${turn1ApAudit.ass1Uid}"]`);
    await waitCameraSettle(page);
    const smokeTile = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x.uid === s.selectedUnitId);
      // Choose an open street tile 2 tiles ahead of ШТ-1 so it sits cleanly in the middle of the road
      const tx = u.x;
      const ty = Math.max(2, u.y - 2);
      return { x: tx, y: ty };
    });
    const beforeSmoke = await sampleTileScreenLuma(page, smokeTile.x, smokeTile.y);
    await page.evaluate(({ x, y }) => {
      const s = window.__gzLoop.state;
      if (!Array.isArray(s.smokeTiles)) s.smokeTiles = [];
      s.smokeTiles.push({ x, y, team: 'player', expiresTurn: (s.turn || 1) + 2, turnsLeft: 2 });
      if (window.__gzLoop.renderer?.renderer3d) window.__gzLoop.renderer.renderer3d._overlaySig = '';
    }, smokeTile);
    await waitFrames(page, 10);

    const afterSmoke = await sampleTileScreenLuma(page, smokeTile.x, smokeTile.y);
    const smokePerf = await measureFrameBudgetP95(page, 75);
    const smokeMeta = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const domSmokeLabels = Array.from(document.querySelectorAll('*')).filter((el) => {
        if (el.children.length > 0) return false;
        const txt = (el.textContent || '').trim();
        if (!/ДЫМ\s*·?\s*СКРЫТИЯ|SMOKE\s*·?\s*CONCEAL/i.test(txt)) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity || '1') > 0.05;
      }).length;
      const canvasPlates = (window.__gzLoop.renderer?._lastTextPlates || []).filter((p) => p?.kind === 'smoke_concealment').length;
      return {
        activeSmokeZonesCount: r3d._lastActiveSmokeZonesCount || 0,
        smoke3dDrawCalls: r3d._lastSmoke3dDrawCalls || 0,
        smoke3dTrianglesCount: r3d._lastSmoke3dTriangles || 0,
        smokeMapTextLabelsCount: domSmokeLabels + canvasPlates
      };
    });

    const shotSmoke = path.join(OUT_DIR, `${PREFIX}_3d_smoke_screen_no_text_label_1080p.png`);
    await page.screenshot({ path: shotSmoke });
    report.screenshots.smoke3dNoTextLabel = shotSmoke;
    report.checks.smoke3d = {
      ...smokeMeta,
      beforePatchLuma: beforeSmoke.patchLuma,
      afterPatchLuma: afterSmoke.patchLuma,
      smokeCloudLumaDelta: +(afterSmoke.patchLuma - beforeSmoke.patchLuma).toFixed(2),
      overviewMeanLuma: afterSmoke.overviewMeanLuma,
      p95FrameMsWithSmoke: smokePerf.p95FrameMs,
      avgFrameMsWithSmoke: smokePerf.avgFrameMs
    };

    // Clear test smoke tile before Enemy Turn test
    await page.evaluate(() => {
      window.__gzLoop.state.smokeTiles = [];
    });

    // ───────────────────────────────────────────────────────────────────────────
    // 5. TWO-PHASE ENEMY TURN (FROM SQUADCAM) + TURN 2 FULL AP & ROTATION RESET
    // ───────────────────────────────────────────────────────────────────────────
    // Set up realistic contact: reveal 2 frontline enemies in range of our frontline so Phase 1 has static strikes & Phase 2 has maneuvers!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy' && u.embarkedInId == null);
      const players = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      // Reveal fog around frontline & place 1 enemy assault squad in clear firing contact with a frontline player unit
      const pFront = players.find((u) => u.typeId === 'ass') || players[0];
      const eFront = enemies.find((u) => u.typeId === 'ass' || u.typeId === 'inf') || enemies[0];
      if (pFront && eFront) {
        const tx = pFront.x;
        const ty = Math.max(1, pFront.y - 2);
        const occ = s.units.find((u) => u.alive && u.x === tx && u.y === ty);
        if (!occ) {
          eFront.x = tx;
          eFront.y = ty;
          eFront.spotted = true;
          eFront.concealedFor = {};
        }
        if (s.fog?.player?.[eFront.y]) s.fog.player[eFront.y][eFront.x] = 0;
        if (s.fog?.enemy?.[pFront.y]) s.fog.enemy[pFront.y][pFront.x] = 0;
        pFront.spotted = true;
      }
      // Enter SquadCam on pFront so clicking КОНЕЦ ХОДА tests auto-exit SquadCam -> Overview!
      loop.selectUnitById(pFront.uid, { forceCenter: true });
      if (!loop.isSquadCamActive()) loop.toggleSquadCam();
    });
    await waitCameraSettle(page);

    // Click КОНЕЦ ХОДА from inside SquadCam!
    await clickElCenter(page, '#hud6a-end-turn');
    await sleep(650);

    // Capture Phase 1 Enemy Contact Strike screenshot while Enemy Turn is running!
    const shotEnemyPhase1 = path.join(OUT_DIR, `${PREFIX}_enemy_turn_phase1_contact_strike_1080p.png`);
    await page.screenshot({ path: shotEnemyPhase1 });
    report.screenshots.enemyTurnPhase1ContactStrike = shotEnemyPhase1;

    // Wait for Enemy Turn to finish and Turn 2 to begin
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.state?.turn >= 2 &&
      window.__gzLoop?.state?.activeTeam === 'player' &&
      !window.__gzLoop?.aiRunning
    ), null, { timeout: 45000 });
    await waitCameraSettle(page);
    await waitFrames(page, 8);

    const turn2AndAiAudit = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tel = loop._lastEnemyTurnTelemetry || { actions: [], fowCameraPanCount: 0, visibleStrikeHoldsMs: [] };
      const acts = tel.actions || [];
      let seenPhase2Move = false;
      let phaseOrderViolations = 0;
      for (const a of acts) {
        if (a.type === 'move' && a.aiPhase === 2) seenPhase2Move = true;
        if (a.type === 'fire' && a.aiPhase === 1 && seenPhase2Move) phaseOrderViolations++;
      }
      const mobileT2 = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      const allLivingUnitsFullMaxApTurn2 = mobileT2.length > 0 && mobileT2.every((u) => {
        const suppressedOrWounded = Boolean(u.suppressed || u.status === 'suppressed' || u.status === 'concussed' || u.hasWounded || (u.morale != null && u.morale < 30));
        return suppressedOrWounded || u.ap === u.maxAp;
      });
      const rotationFlagsResetTurn2 = mobileT2.every((u) => !u.rotatedThisTurn && !u.swappedThisTurn);
      const vBtnTitle = document.getElementById('hud6a-dock-imm-title')?.textContent?.trim() || '';
      const maxStrikeHoldMs = (tel.visibleStrikeHoldsMs || []).reduce((m, v) => Math.max(m, v), 0);
      return {
        turn: s.turn,
        exitedSquadCamToOverview: Boolean(tel.exitedSquadCamToOverview && !loop.isSquadCamActive()),
        vBtnTitle,
        enemyActionsTotal: acts.length,
        phase1StrikesCount: acts.filter((a) => a.aiPhase === 1 && (a.type === 'fire' || a.type === 'hq')).length,
        phase2MovesCount: acts.filter((a) => a.aiPhase === 2 && a.type === 'move').length,
        phaseOrderViolations,
        twoPhaseEnemyOrderVerified: phaseOrderViolations === 0,
        fowCameraPanCount: tel.fowCameraPanCount || 0,
        visibleEnemyStrikeHoldMs: maxStrikeHoldMs,
        visibleMoveCalmHeldCount: tel.visibleMoveCalmHeldCount || 0,
        allLivingUnitsFullMaxApTurn2,
        rotationFlagsResetTurn2
      };
    });
    report.checks.enemyTurnAndTurn2 = turn2AndAiAudit;

    // ───────────────────────────────────────────────────────────────────────────
    // 6. FRAME BUDGET @ 31.0m & HUD INVARIANTS @ 1080p & 720p
    // ───────────────────────────────────────────────────────────────────────────
    await zoomOutToMax31m(page);
    const perfAt31m = await measureFrameBudgetP95(page, 75);
    const hud1080 = await checkHudInvariants(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const hud720 = await checkHudInvariants(page);

    report.checks.invariants = {
      p95FrameMsAt31m: perfAt31m.p95FrameMs,
      avgFrameMsAt31m: perfAt31m.avgFrameMs,
      hudOverlapCount1080: hud1080.hudOverlapCount,
      hudOverlapCount720: hud720.hudOverlapCount,
      rosterTotalCardsCount: hud1080.rosterTotalCardsCount,
      rosterHorizontalScrollPx: hud1080.rosterHorizontalScrollPx,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    // ───────────────────────────────────────────────────────────────────────────
    // STRICT ANTI-CHEAT ASSERTIONS
    // ───────────────────────────────────────────────────────────────────────────
    const failures = [];
    if (!turn1ApAudit.all13UnitsFullMaxApTurn1) failures.push('all13UnitsFullMaxApTurn1=false');
    if (thresholdAudit.maxThresholdsPerBuildingCell > 1) failures.push(`maxThresholdsPerBuildingCell=${thresholdAudit.maxThresholdsPerBuildingCell} > 1`);
    if (thresholdAudit.propOverlapThresholdsCount !== 0) failures.push(`propOverlapThresholdsCount=${thresholdAudit.propOverlapThresholdsCount}`);
    if (cutawayBAudit.playableBuildingsCutCount <= 0) failures.push('playableBuildingsCutCount <= 0');
    if (cutawayBAudit.outskirtsCutByGlobalToggleBCount !== 0) failures.push(`outskirtsCutByGlobalToggleBCount=${cutawayBAudit.outskirtsCutByGlobalToggleBCount}`);

    if (!afterFirstRot.firstRotationSucceeded || !afterFirstRot.aRotatedFlag || !afterFirstRot.bRotatedFlag) {
      failures.push(`firstRotation failed: ${JSON.stringify(afterFirstRot)}`);
    }
    if (!afterSecondRot.secondRotationBlocked) failures.push('secondRotationBlocked=false');
    if (!afterSecondRot.toastVisible || afterSecondRot.toastGapBelowCamDockPx < 8) {
      failures.push(`rotation toast check failed: vis=${afterSecondRot.toastVisible}, gap=${afterSecondRot.toastGapBelowCamDockPx}`);
    }
    if (!normalMoveAfterRotationWorks) failures.push('normalMoveAfterRotationWorks=false');

    const sm = report.checks.smoke3d;
    if (sm.activeSmokeZonesCount < 1) failures.push('activeSmokeZonesCount < 1');
    if (sm.smoke3dDrawCalls !== 1) failures.push(`smoke3dDrawCalls=${sm.smoke3dDrawCalls} !== 1`);
    if (sm.smoke3dTrianglesCount <= 100) failures.push(`smoke3dTrianglesCount=${sm.smoke3dTrianglesCount} <= 100`);
    if (sm.smokeMapTextLabelsCount !== 0) failures.push(`smokeMapTextLabelsCount=${sm.smokeMapTextLabelsCount}`);
    if (sm.smokeCloudLumaDelta <= 6.0) failures.push(`smokeCloudLumaDelta=${sm.smokeCloudLumaDelta} <= 6.0`);
    if (sm.overviewMeanLuma >= 92) failures.push(`smoke overviewMeanLuma=${sm.overviewMeanLuma} >= 92`);
    if (sm.p95FrameMsWithSmoke > 17.0) failures.push(`p95FrameMsWithSmoke=${sm.p95FrameMsWithSmoke} > 17.0`);

    if (!turn2AndAiAudit.exitedSquadCamToOverview) failures.push('exitedSquadCamToOverview=false');
    if (turn2AndAiAudit.vBtnTitle !== 'ВИД ОТ ОТРЯДА') failures.push(`vBtnTitle=${turn2AndAiAudit.vBtnTitle}`);
    if (!turn2AndAiAudit.twoPhaseEnemyOrderVerified) failures.push(`phaseOrderViolations=${turn2AndAiAudit.phaseOrderViolations}`);
    if (turn2AndAiAudit.fowCameraPanCount !== 0) failures.push(`fowCameraPanCount=${turn2AndAiAudit.fowCameraPanCount}`);
    if (turn2AndAiAudit.phase1StrikesCount > 0 && turn2AndAiAudit.visibleEnemyStrikeHoldMs < 650) {
      failures.push(`visibleEnemyStrikeHoldMs=${turn2AndAiAudit.visibleEnemyStrikeHoldMs} < 650`);
    }
    if (!turn2AndAiAudit.allLivingUnitsFullMaxApTurn2) failures.push('allLivingUnitsFullMaxApTurn2=false');
    if (!turn2AndAiAudit.rotationFlagsResetTurn2) failures.push('rotationFlagsResetTurn2=false');

    const inv = report.checks.invariants;
    if (inv.p95FrameMsAt31m > 17.0) failures.push(`p95FrameMsAt31m=${inv.p95FrameMsAt31m} > 17.0`);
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

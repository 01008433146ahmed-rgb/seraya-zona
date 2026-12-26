#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.22b Final Verification Audit (1 Chromium, 1 Page, 1080p + 720p):
//   Node 1: Strict 3-AP actual-cost move ceiling for infantry (both 2+1 heavy tile & 1+1+1 street)
//           Guarantees 5/5 AP ШТ ALWAYS ends with >= 2/5 AP and active 2-AP combat/grenade buttons!
//   Node 2: Zero floating semi-transparent blue-grey fog/roof slabs in SquadCam sky above cut buildings
//           (maxSquadCamCutBuildingVertexY <= 0.48, leftCutSkyMeanLuma & rightCutSkyMeanLuma <= 13.5, 0 slab px)
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_222b_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

function checkPortAlive(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function waitFrames(page, n = 4) {
  await page.evaluate((count) => new Promise((r) => {
    let i = 0;
    const step = () => (++i >= count ? r() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

function checkCssHas() {
  const css = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  return (css.match(/:has\s*\(/g) || []).length;
}

async function measureHudOverlaps(page) {
  return await page.evaluate(() => {
    const selectors = [
      '#hud6a-top-bar', '#hud6a-compass', '#hud6a-immersion-pill',
      '#hud6a-bl-unit', '#hud6a-weapons', '#hud6a-hq',
      '#hud6a-squad-strip', '#hud6a-end-turn', '#hud6a-minimap-box'
    ];
    const rects = [];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el || el.classList.contains('hidden')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ sel, r });
    }
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ix * iy > 16) overlaps++;
      }
    }
    const strip = document.getElementById('hud6a-squad-strip');
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    const rosterTotalCardsCount = strip ? strip.querySelectorAll('.hud6a-sq-tile').length : 0;
    return { hudOverlaps: overlaps, rosterHorizontalScrollPx, rosterTotalCardsCount };
  });
}

async function startBakhmutClean(page) {
  await page.evaluate(() => {
    window.__gzLoop.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      playerFaction: 'blue',
      rngSeed: 20261219
    });
  });
  await page.waitForFunction(() => {
    const app = window.__gzLoop;
    return Boolean(app?.inGame && app?.state?.scenarioId === 'bakhmut' && app?.renderer?.renderer3d?._buildings?.length > 0);
  }, null, { timeout: 30000 });
  await page.evaluate(() => {
    const btn = document.getElementById('btn-brief-start') || document.querySelector('#briefing-modal button.primary, .briefing-start-btn');
    if (btn) btn.click();
    document.getElementById('briefing-modal')?.classList.add('hidden');
    document.getElementById('title-screen')?.classList.add('hidden');
    window.__gzLoop?.renderer?.skipPreBattleFlyover?.();
  });
  await page.keyboard.press('Enter');
  await waitFrames(page, 16);
}

async function scanSkyBandsForFloatingRoofSlabs(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas) return { leftCutSkyMeanLuma: 0, rightCutSkyMeanLuma: 0, floatingRoofSlabPixelsCount: 0 };
    const w = 1920, h = 1080;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(glCanvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const scanBand = (x0, x1, y0, y1) => {
      let sum = 0, cnt = 0, slabPx = 0;
      for (let y = y0; y <= y1; y += 2) {
        let run = 0;
        for (let x = x0; x <= x1; x += 2) {
          const i = (y * w + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sum += luma;
          cnt++;
          // Detect blue-grey floating fog roof slab pixels (b >= 30 && b - r >= 8 && luma >= 20) in contiguous horizontal runs (excludes thin poles/wires!)
          const i2 = ((y + 10) * w + x) * 4;
          const r2 = d[i2], g2 = d[i2 + 1], b2 = d[i2 + 2];
          const luma2 = 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2;
          // 2D slab check (both y and y+10 must be blue-grey fog slab — ignores thin 1-2px horizontal overhead wires!)
          if (b >= 42 && (b - r) >= 14 && luma >= 30 && b2 >= 42 && (b2 - r2) >= 14 && luma2 >= 30) {
            run++;
            if (run >= 18) slabPx++;
          } else {
            run = 0;
          }
        }
      }
      return { meanLuma: cnt ? Number((sum / cnt).toFixed(2)) : 0, slabPx };
    };
    const left = scanBand(200, 760, 175, 255);
    const right = scanBand(1080, 1620, 175, 255);
    return {
      leftCutSkyMeanLuma: left.meanLuma,
      rightCutSkyMeanLuma: right.meanLuma,
      floatingRoofSlabPixelsCount: left.slabPx + right.slabPx
    };
  });
}

async function main() {
  const hostReused = await checkPortAlive(BASE_URL);
  if (!hostReused) {
    throw new Error(`Expected live static server at ${BASE_URL} (reuse active server!)`);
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

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });

    await startBakhmutClean(page);

    // Check Overview right-flank roofs & p95FrameMs first
    const roofBlackTriangleHolePixels = await page.evaluate(() => {
      const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
      if (!glCanvas) return 0;
      const w = 480, h = 270;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(glCanvas, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      let blackHolePx = 0;
      const x0 = Math.floor(w * 0.78), x1 = Math.floor(w * 0.97);
      const y0 = Math.floor(h * 0.18), y1 = Math.floor(h * 0.58);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          if (d[i] <= 1 && d[i + 1] <= 1 && d[i + 2] <= 1) blackHolePx++;
        }
      }
      return blackHolePx;
    });

    const p95FrameMs = await page.evaluate(() => new Promise((resolve) => {
      const dts = [];
      let prev = performance.now();
      const tick = (now) => {
        dts.push(now - prev);
        prev = now;
        if (dts.length >= 28) {
          dts.sort((a, b) => a - b);
          resolve(Number(dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(1)));
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    }));

    // ─── NODE 1 SCENARIO A: ШТ-1 with 5/5 AP takes a 2-AP heavy tile step -> 3/5 AP left, strictly 1-AP perimeter left! ───
    const scenAStep1 = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const sht1 = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      // Place ШТ-1 at full 5/5 AP with an adjacent 2-AP heavy tile (ruins/barricade) on the left tramway street
      sht1.ap = 5;
      sht1.maxAp = 5;
      sht1.moveApSpentThisTurn = 0;
      sht1.infantryMoveLockedThisTurn = false;
      const heavyTile = s.grid?.[sht1.y - 1]?.[sht1.x];
      if (heavyTile) heavyTile.hasBarricade = true; // Real 2-AP road barricade step!
      app.selectUnitById(sht1.uid, { forceCenter: true });
      const mv0 = s.highlights?.move || [];
      const t2ap = mv0.find((m) => m.x === sht1.x && m.y === sht1.y - 1);
      app._handleMapClick(t2ap.x, t2ap.y, 960, 540);
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      app.toggleSquadCam();
      const mvAfter2ap = s.highlights?.move || [];
      const maxRemainingMoveApCostInHighlights = mvAfter2ap.reduce((mx, m) => Math.max(mx, Number(m.cost) || 0), 0);
      return {
        step1Cost: t2ap.cost,
        apAfter2apStep: sht1.ap,
        spentAfter2apStep: sht1.moveApSpentThisTurn,
        maxRemainingMoveApCostInHighlights,
        moveCountAfter2apStep: mvAfter2ap.length
      };
    });
    await waitFrames(page, 14);
    // Screenshot 1: ШТ-1 in SquadCam after 2-AP step (3/5 AP, strictly 1-AP perimeter left, clean sky)
    await page.screenshot({ path: path.join(OUT_DIR, '222b_squadcam_sht1_after_2ap_step_strictly_1ap_perim_left.png') });

    // Take the final 1-AP step -> 2/5 AP left, moveApSpentThisTurn === 3, highlights.move === [], 2-AP combat buttons ACTIVE!
    const scenAStep2 = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const sht1 = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const mv1 = s.highlights?.move || [];
      const t1ap = mv1.find((m) => m.x === sht1.x && m.y === sht1.y - 1 && m.cost === 1)
        || mv1.find((m) => m.cost === 1);
      app._handleMapClick(t1ap.x, t1ap.y, 960, 540);
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      s.hoverTile = null;
      app._updateHoverContext();
      app.ui?.updateHud?.(s, app.uiState);
      const grenBtn = document.getElementById('hud6a-w-grenade');
      const defBtn = document.getElementById('hud6a-tact-defend');
      const grenadeButtonEnabledAt2Ap = Boolean(grenBtn && !grenBtn.disabled && !grenBtn.classList.contains('is-disabled'));
      const defendButtonEnabledAt2Ap = Boolean(defBtn && !defBtn.disabled && !defBtn.classList.contains('is-disabled'));
      // Check max vertex Y across all active cutBuf meshes in renderer3d
      const r3d = app.renderer.renderer3d;
      let maxCutVertexY = 0;
      for (const b of (r3d._buildings || [])) {
        if (b && Number.isFinite(b.maxCutY) && b.maxCutY > maxCutVertexY) {
          maxCutVertexY = b.maxCutY;
        }
      }
      return {
        apAfterExhaust: sht1.ap,
        spentAfterExhaust: sht1.moveApSpentThisTurn,
        moveLenAfterExhaust: (s.highlights?.move || []).length,
        grenadeButtonEnabledAt2Ap,
        defendButtonEnabledAt2Ap,
        maxSquadCamCutBuildingVertexY: Number(maxCutVertexY.toFixed(3))
      };
    });
    await waitFrames(page, 14);
    const sht1SkyScan = await scanSkyBandsForFloatingRoofSlabs(page);
    // Screenshot 2: ШТ-1 exhausted 3-AP move -> 2/5 AP combat-ready + clean sky between cut 5-story buildings!
    await page.screenshot({ path: path.join(OUT_DIR, '222b_squadcam_sht1_exhausted_3ap_move_has_2of5_ap_combat_ready_clean_sky.png') });

    // ─── NODE 1 SCENARIO B: Fresh ШТ-2 (5/5 AP) takes 3 consecutive 1-AP road steps (1 + 1 + 1) -> 2/5 AP left! ───
    const scenB = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      app.exitSquadCam?.(true);
      const assUnits = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1] || assUnits[0];
      app.selectUnitById(sht2.uid, { forceCenter: true });
      const steps = [];
      for (let k = 0; k < 3; k++) {
        const mv = s.highlights?.move || [];
        const pick = mv.find((m) => m.cost === 1 && m.x === sht2.x && m.y === sht2.y - 1)
          || mv.find((m) => m.cost === 1 && Math.abs(m.x - sht2.x) + Math.abs(m.y - sht2.y) === 1);
        if (!pick) break;
        app._handleMapClick(pick.x, pick.y, 960, 540);
        app.renderer?.renderer3d?._unitMarches?.clear?.();
        const afterMv = s.highlights?.move || [];
        const maxPathApCost = afterMv.reduce((mx, m) => Math.max(mx, Number(m.cost) || 0), 0);
        steps.push({ ap: sht2.ap, spent: sht2.moveApSpentThisTurn, maxPathApCost, moveLen: afterMv.length });
      }
      return { steps };
    });

    // ─── NODE 2B: ШТ-2 Courtyard side-angle SquadCam -> 0 floating roof slabs ───
    await startBakhmutClean(page);
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const assUnits = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1] || assUnits[0];
      app.selectUnitById(sht2.uid, { forceCenter: true });
      app.toggleSquadCam();
    });
    await waitFrames(page, 12);
    await page.keyboard.press('KeyE'); // West courtyard turn matching 221b_squadcam_sht2_courtyard (both flanks cut!)
    await waitFrames(page, 16);
    const sht2CourtyardScan = await page.evaluate(() => {
      const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
      if (!glCanvas) return { floatingRoofSlabPixelsCount: 0 };
      const w = 1920, h = 1080;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(glCanvas, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      // Scan sky band above the cut courtyard building on the right (x: 980..1720, y: 175..255) for floating blue-grey fog roof slabs
      let slabPx = 0;
      for (let y = 175; y <= 255; y += 2) {
        let run = 0;
        for (let x = 980; x <= 1720; x += 2) {
          const i = (y * w + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const i2 = ((y + 10) * w + x) * 4;
          const r2 = d[i2], g2 = d[i2 + 1], b2 = d[i2 + 2];
          const luma2 = 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2;
          // 2D slab check (both y and y+10 must be blue-grey fog slab — ignores thin 1-2px horizontal overhead wires!)
          if (b >= 42 && (b - r) >= 14 && luma >= 30 && b2 >= 42 && (b2 - r2) >= 14 && luma2 >= 30) {
            run++;
            if (run >= 18) slabPx++;
          } else {
            run = 0;
          }
        }
      }
      return { floatingRoofSlabPixelsCount: slabPx };
    });
    // Screenshot 3: ШТ-2 courtyard side view with both flanks cut & zero floating roof slabs
    await page.screenshot({ path: path.join(OUT_DIR, '222b_squadcam_sht2_courtyard_zero_floating_roof_slabs.png') });

    // Regression: look South at ally EW -> 0 blue sky band
    await page.keyboard.press('KeyQ');
    await waitFrames(page, 16);
    const squadCamSkyBlueEwDomePixels = await page.evaluate(() => {
      const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
      if (!glCanvas) return 0;
      const w = 480, h = 270;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(glCanvas, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      let blueSkyPx = 0;
      for (let y = Math.floor(h * 0.06); y < Math.floor(h * 0.34); y++) {
        for (let x = Math.floor(w * 0.08); x < Math.floor(w * 0.92); x++) {
          const i = (y * w + x) * 4;
          if (d[i + 2] > 110 && (d[i + 2] - d[i]) > 38 && d[i + 1] > 75) blueSkyPx++;
        }
      }
      return blueSkyPx;
    });

    await page.evaluate(() => { window.__gzLoop.exitSquadCam?.(true); });
    await waitFrames(page, 8);

    // Regression: click all 13 roster cards -> 0 false reload & 0 EW status banner
    const regUi = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      let falseReloadCalloutOnRosterSelectCount = 0;
      let ewStatusBannerFramesOnSelectInEwZone = 0;
      for (const card of cards) {
        card.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        for (const c of (app.renderer?._calloutPool || [])) {
          if (c && c.active && /перезарядк|reloading/i.test(String(c.text || ''))) falseReloadCalloutOnRosterSelectCount++;
        }
        for (const id of ['click-feedback-toast', 'praise-toast', 'hover-warn-pill', 'hq-radio-dispatch', 'radio-comms-banner']) {
          const el = document.getElementById(id);
          if (el && !el.classList.contains('hidden')) {
            const txt = String(el.textContent || '');
            if (/перезарядк|reloading/i.test(txt)) falseReloadCalloutOnRosterSelectCount++;
            if (/включена\s+рэб|купол\s+рэб|радиус\s+\d+\s*кл/i.test(txt)) ewStatusBannerFramesOnSelectInEwZone++;
          }
        }
      }
      return { falseReloadCalloutOnRosterSelectCount, ewStatusBannerFramesOnSelectInEwZone };
    });

    const hud1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const hud720 = await measureHudOverlaps(page);

    const cssHasCount = checkCssHas();
    const metrics = {
      cssHasCount,
      node1_strict3ApCost: {
        scenarioA_heavy2Plus1: {
          step1Cost: scenAStep1.step1Cost,
          apAfter2apStep: scenAStep1.apAfter2apStep,
          spentAfter2apStep: scenAStep1.spentAfter2apStep,
          maxRemainingMoveApCostInHighlights: scenAStep1.maxRemainingMoveApCostInHighlights,
          apAfterExhaust: scenAStep2.apAfterExhaust,
          spentAfterExhaust: scenAStep2.spentAfterExhaust,
          moveLenAfterExhaust: scenAStep2.moveLenAfterExhaust,
          grenadeButtonEnabledAt2Ap: scenAStep2.grenadeButtonEnabledAt2Ap,
          defendButtonEnabledAt2Ap: scenAStep2.defendButtonEnabledAt2Ap
        },
        scenarioB_street1Plus1Plus1: scenB.steps
      },
      node2_zeroFloatingRoofSlabs: {
        maxSquadCamCutBuildingVertexY: scenAStep2.maxSquadCamCutBuildingVertexY,
        leftCutSkyMeanLuma: sht1SkyScan.leftCutSkyMeanLuma,
        rightCutSkyMeanLuma: sht1SkyScan.rightCutSkyMeanLuma,
        floatingRoofSlabPixelsCount: sht1SkyScan.floatingRoofSlabPixelsCount,
        sht2CourtyardFloatingRoofSlabPixels: sht2CourtyardScan.floatingRoofSlabPixelsCount,
        roofBlackTriangleHolePixels
      },
      regressions: {
        falseReloadCalloutOnRosterSelectCount: regUi.falseReloadCalloutOnRosterSelectCount,
        ewStatusBannerFramesOnSelectInEwZone: regUi.ewStatusBannerFramesOnSelectInEwZone,
        squadCamSkyBlueEwDomePixels
      },
      p95FrameMs,
      hud1080,
      hud720,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    const sB = scenB.steps;
    const ok = Boolean(
      cssHasCount === 0 &&
      scenAStep1.step1Cost === 2 &&
      scenAStep1.apAfter2apStep === 3 &&
      scenAStep1.spentAfter2apStep === 2 &&
      scenAStep1.maxRemainingMoveApCostInHighlights === 1 &&
      scenAStep2.apAfterExhaust === 2 &&
      scenAStep2.spentAfterExhaust === 3 &&
      scenAStep2.moveLenAfterExhaust === 0 &&
      scenAStep2.grenadeButtonEnabledAt2Ap &&
      scenAStep2.defendButtonEnabledAt2Ap &&
      sB.length === 3 &&
      sB[0].ap === 4 && sB[0].spent === 1 && sB[0].maxPathApCost <= 2 &&
      sB[1].ap === 3 && sB[1].spent === 2 && sB[1].maxPathApCost === 1 &&
      sB[2].ap === 2 && sB[2].spent === 3 && sB[2].moveLen === 0 &&
      scenAStep2.maxSquadCamCutBuildingVertexY <= 0.48 &&
      sht1SkyScan.leftCutSkyMeanLuma <= 13.5 &&
      sht1SkyScan.rightCutSkyMeanLuma <= 13.5 &&
      sht1SkyScan.floatingRoofSlabPixelsCount === 0 &&
      sht2CourtyardScan.floatingRoofSlabPixelsCount === 0 &&
      roofBlackTriangleHolePixels === 0 &&
      regUi.falseReloadCalloutOnRosterSelectCount === 0 &&
      regUi.ewStatusBannerFramesOnSelectInEwZone === 0 &&
      squadCamSkyBlueEwDomePixels === 0 &&
      p95FrameMs <= 17.0 &&
      hud1080.hudOverlaps === 0 &&
      hud720.hudOverlaps === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0
    );

    console.log(JSON.stringify({ ok, hostReused, metrics, consoleErrors, pageErrors }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

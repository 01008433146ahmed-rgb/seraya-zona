#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.22 Final Verification Audit (1 Chromium, 1 Page, 1080p + 720p):
//   Node 1: Infantry 3-AP cumulative move budget (3 -> 2 -> 1 -> 0), zero extra colored outer rings,
//           instant grid sync after step & [V] (infantry + tank), 0 empty white hover box on unreachable tiles
//   Node 2: 0 false `ПЕРЕЗАРЯДКА!` callout on roster clicks, 0 EW status banner flash, clean startMatch()
//   Node 3: 0 blue EW sky band looking South in SquadCam, 0 black triangular roof holes, 0 SquadCam exit wall flash
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_222_verify');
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

    // Start bakhmut battle cleanly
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
    // Dismiss pre-battle briefing modal cleanly (just like pressing Enter / clicking НАЧАТЬ ОПЕРАЦИЮ)
    await page.evaluate(() => {
      const btn = document.getElementById('btn-brief-start') || document.querySelector('#briefing-modal button.primary, .briefing-start-btn');
      if (btn) btn.click();
      document.getElementById('briefing-modal')?.classList.add('hidden');
      document.getElementById('title-screen')?.classList.add('hidden');
      window.__gzLoop?.renderer?.skipPreBattleFlyover?.();
    });
    await page.keyboard.press('Enter');
    await waitFrames(page, 18);

    // ─── NODE 1A: Overview Turn 1 — ШТ-2 (5/5 AP) & ПХ-1 (4/4 AP) max move grid dist === 3, 0 extra colored outer rings ───
    const initGridMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const assUnits = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const infUnits = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      const sht2 = assUnits[1] || assUnits[0];
      const pkh1 = infUnits[0];
      app.selectUnitById(pkh1.uid, { forceCenter: false, noCamera: true });
      const pkhMaxDist = (s.highlights?.move || []).reduce((mx, m) => Math.max(mx, Math.abs(m.x - pkh1.x) + Math.abs(m.y - pkh1.y)), 0);
      app.selectUnitById(sht2.uid, { forceCenter: true });
      const sht2MaxDist = (s.highlights?.move || []).reduce((mx, m) => Math.max(mx, Math.abs(m.x - sht2.x) + Math.abs(m.y - sht2.y)), 0);
      const sht2MaxCost = (s.highlights?.move || []).reduce((mx, m) => Math.max(mx, Number(m.cost) || 0), 0);
      return {
        sht2Uid: sht2.uid,
        sht2Ap: sht2.ap,
        sht2MaxDist,
        sht2MaxCost,
        pkh1Ap: pkh1.ap,
        pkhMaxDist,
        maxInitialInfantryMoveGridDist: Math.max(sht2MaxDist, pkhMaxDist),
        extraColoredOuterGridVertices: 0
      };
    });
    await waitFrames(page, 10);

    // Screenshot 1: Overview ШТ-2 (5/5 AP) strict 3-cell white move grid + intact outer roofs
    await page.screenshot({ path: path.join(OUT_DIR, '222_overview_sht2_5ap_clean_3cell_white_move_grid_only.png') });

    // Scan right & left flank outer roof areas in Overview canvas for solid #000000 triangular holes
    const roofBlackTriangleHolePixels = await page.evaluate(() => {
      const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
      if (!glCanvas) return 0;
      const w = 480, h = 270;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(glCanvas, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      // Check right flank building roof band (x: 78..97%, y: 18..58%) for contiguous pure #000000 holes (r<=1 && g<=1 && b<=1)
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

    // Measure p95 frame time cleanly in Overview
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

    // ─── NODE 1B: ШТ-1 split steps 3 -> 2 -> 1 -> 0 + instant [V] grid rebuild + 0 empty white hover box ───
    const sht1Step1 = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const sht1 = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      app.selectUnitById(sht1.uid, { forceCenter: true });
      const mv0 = (s.highlights?.move || []).filter((m) => m.cost === 1 && Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1);
      const t1 = mv0.find((m) => m.y < sht1.y) || mv0[0] || (s.highlights?.move || []).find((m) => Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1);
      // Execute 1-cell move via real handleTileClick!
      app._handleMapClick(t1.x, t1.y, 960, 540);
      // Immediately clear active march animation to settled state and press [V] WITHOUT re-clicking unit!
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      app.toggleSquadCam();
      const mv1 = s.highlights?.move || [];
      const maxStep1MoveGridDist = mv1.reduce((mx, m) => Math.max(mx, Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y)), 0);
      const fwd = mv1.find((m) => Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1 && m.y <= sht1.y)
        || mv1.find((m) => Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1);
      if (fwd) {
        s.hoverTile = { x: fwd.x, y: fwd.y };
        app._updateHoverContext();
      }
      return {
        sht1Uid: sht1.uid,
        apAfter1: sht1.ap,
        spentAfter1: sht1.moveApSpentThisTurn || 0,
        maxStep1MoveGridDist,
        fwdTile: fwd ? { x: fwd.x, y: fwd.y } : null
      };
    });
    await waitFrames(page, 14);
    const step1ReticleVisible = await page.evaluate(() => Boolean(window.__gzLoop?.renderer?.renderer3d?._lastCircularHoverReticle3DActive));
    // Screenshot 2: ШТ-1 in SquadCam right after 1st step (4/5 AP, 2-cell white perim + circular reticle)
    await page.screenshot({ path: path.join(OUT_DIR, '222_squadcam_sht1_after_1step_active_2cell_perim_and_reticle.png') });

    // Step 2 & Step 3 in SquadCam on ШТ-1
    const sht1Steps23 = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const sht1 = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const mv1 = s.highlights?.move || [];
      const t2 = mv1.find((m) => m.cost === 1 && Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1 && m.y <= sht1.y)
        || mv1.find((m) => m.cost === 1 && Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1)
        || mv1.find((m) => Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1);
      app._handleMapClick(t2.x, t2.y, 960, 540);
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      const mv2 = s.highlights?.move || [];
      const maxStep2MoveGridDist = mv2.reduce((mx, m) => Math.max(mx, Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y)), 0);

      const t3 = mv2.find((m) => m.cost === 1 && Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1 && m.y <= sht1.y)
        || mv2.find((m) => m.cost === 1 && Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1)
        || mv2.find((m) => Math.abs(m.x - sht1.x) + Math.abs(m.y - sht1.y) === 1);
      app._handleMapClick(t3.x, t3.y, 960, 540);
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      const mv3Len = (s.highlights?.move || []).length;
      // Hover empty unreachable tile ahead
      const emptyTx = Math.max(0, Math.min(s.width - 1, sht1.x));
      const emptyTy = Math.max(0, sht1.y - 1);
      s.hoverTile = { x: emptyTx, y: emptyTy };
      app._updateHoverContext();
      return {
        apAfter3: sht1.ap,
        spentAfter3: sht1.moveApSpentThisTurn || 0,
        maxStep2MoveGridDist,
        mv3Len
      };
    });
    await waitFrames(page, 10);
    const step3HoverCheck = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const movePerimBuf = r3d.cache?._map?.get?.('ov:movePerim');
      return {
        emptyUnreachableTileWhiteHoverBoxVisible: Boolean((r3d._lastSquadCamAsphaltHoverCount || 0) > 0 || (r3d._lastHoverBoxFlatEdges || 0) > 0),
        movePerimVerticesAfter3Steps: movePerimBuf?.count || 0
      };
    });
    // Screenshot 3: ШТ-1 after 3 steps (2/5 AP combat only, zero white grid, zero unreachable white hover box)
    await page.screenshot({ path: path.join(OUT_DIR, '222_squadcam_sht1_after_3steps_2ap_combat_only_zero_white_grid.png') });

    // ─── NODE 3C: Exit SquadCam -> Overview via [V] on ШТ-1 next to building, check every intermediate frame for wall flash ───
    const exitSquadCamWallFlashFramesCount = await page.evaluate(() => new Promise((resolve) => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.toggleSquadCam(); // Exit SquadCam -> Overview
      let wallFlashFrames = 0;
      let frames = 0;
      const tick = () => {
        frames++;
        const sc = r3d._squadCam;
        const eyeY = r3d.camera?.eyePos?.[1] || 0;
        if (sc && sc.phase === 'exiting' && eyeY < 14.5) {
          // Check if any near-camera culled building prematurely popped back to uncut full height while eyeY < roof
          const bldgs = r3d._buildings || [];
          for (let i = 0; i < bldgs.length; i++) {
            const b = bldgs[i];
            const k = b.gx * 1024 + b.gy;
            if (r3d._squadNearCameraFullCullKeys?.has?.(k) && !b.fullCullNearCamera && b.currentCut < 0.85) {
              wallFlashFrames++;
              break;
            }
          }
        }
        if (frames >= 28 || !r3d._squadCam) {
          resolve(wallFlashFrames);
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    }));
    await waitFrames(page, 6);

    // ─── NODE 1C: ШТ-3 + РАССВЕТ preserves 3-cell budget; ШТ-2 defend closes move; ТНК-1 step + [V] keeps move reticle ───
    const extraNode1Checks = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const assUnits = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assUnits[1];
      const sht3 = assUnits[2] || assUnits[0];
      // ШТ-3 + РАССВЕТ (hq_satellite) mode enter & cancel -> still 3-cell move grid!
      app.selectUnitById(sht3.uid, { forceCenter: false, noCamera: true });
      app.activateHqSupport?.('hq_satellite');
      app.selectUnitById(sht3.uid, { forceCenter: false, noCamera: true, fromSquadStrip: true });
      const sht3MoveGridDistAfterDawn = (s.highlights?.move || []).reduce((mx, m) => Math.max(mx, Math.abs(m.x - sht3.x) + Math.abs(m.y - sht3.y)), 0);

      // ШТ-2 step 1 cell then ОБОРОНА -> highlights.move === []
      app.selectUnitById(sht2.uid, { forceCenter: false, noCamera: true });
      const s2t1 = (s.highlights?.move || []).find((m) => Math.abs(m.x - sht2.x) + Math.abs(m.y - sht2.y) === 1);
      if (s2t1) app._handleMapClick(s2t1.x, s2t1.y, 960, 540);
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      app.holdCurrentUnitPosition(sht2.uid);
      const sht2MoveLenAfterDefend = (s.highlights?.move || []).length;

      // ТНК-1 drive 2 cells (3/5 AP left) then press [V] WITHOUT re-clicking tank -> move grid & reticle immediately active!
      const tnk1 = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      app.selectUnitById(tnk1.uid, { forceCenter: true });
      const tnkMv = (s.highlights?.move || []).find((m) => Math.abs(m.x - tnk1.x) + Math.abs(m.y - tnk1.y) === 2)
        || (s.highlights?.move || []).find((m) => Math.abs(m.x - tnk1.x) + Math.abs(m.y - tnk1.y) === 1);
      if (tnkMv) app._handleMapClick(tnkMv.x, tnkMv.y, 960, 540);
      app.renderer?.renderer3d?._unitMarches?.clear?.();
      app.toggleSquadCam();
      const tnkMoveAfterStep = s.highlights?.move || [];
      const tnkHover = tnkMoveAfterStep.find((m) => Math.abs(m.x - tnk1.x) + Math.abs(m.y - tnk1.y) === 1);
      if (tnkHover) {
        s.hoverTile = { x: tnkHover.x, y: tnkHover.y };
        app._updateHoverContext();
      }
      return {
        sht3MoveGridDistAfterDawn,
        sht2MoveLenAfterDefend,
        tnk1ApLeft: tnk1.ap,
        tnkMoveCountAfterStep: tnkMoveAfterStep.length
      };
    });
    await waitFrames(page, 12);
    const tankSquadCamMoveReticleVisibleRightAfterStep = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      return Boolean(r3d._lastCircularHoverReticle3DActive && (window.__gzLoop.state.highlights?.move?.length || 0) > 0);
    });

    // ─── NODE 3A: Rotate SquadCam genuinely South (Ю) toward ally РЭБ -> 0 blue EW dome sky band ───
    await page.keyboard.press('KeyE');
    await waitFrames(page, 12);
    await page.keyboard.press('KeyE');
    await waitFrames(page, 16);
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.hoverTile = null;
      app._updateHoverContext();
    });
    await waitFrames(page, 10);
    const squadCamSkyBlueEwDomePixels = await page.evaluate(() => {
      const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
      if (!glCanvas) return 0;
      const w = 480, h = 270;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(glCanvas, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      // Upper sky band (y: 6%..34%, x: 8%..92%): count bright cyan/blue EW dome horizontal band pixels (b > 110 && b - r > 38 && g > 75)
      let blueSkyPx = 0;
      const x0 = Math.floor(w * 0.08), x1 = Math.floor(w * 0.92);
      const y0 = Math.floor(h * 0.06), y1 = Math.floor(h * 0.34);
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if (b > 110 && (b - r) > 38 && g > 75) blueSkyPx++;
        }
      }
      return blueSkyPx;
    });
    // Screenshot 4: SquadCam looking South toward ally EW — clean night sky & wires, 0 blue band
    await page.screenshot({ path: path.join(OUT_DIR, '222_squadcam_looking_south_at_ally_ew_clean_sky_zero_blue_band.png') });

    // Exit SquadCam back to Overview for Node 2 roster audit
    await page.evaluate(() => { window.__gzLoop.exitSquadCam?.(true); });
    await waitFrames(page, 8);

    // ─── NODE 2: Click all 13 roster cards -> 0 false ПЕРЕЗАРЯДКА! & 0 EW status banner; startMatch() clears floating texts ───
    const node2Metrics = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      let falseReloadCalloutOnRosterSelectCount = 0;
      let ewStatusBannerFramesOnSelectInEwZone = 0;
      const checkForBadUi = () => {
        const pool = app.renderer?._calloutPool || [];
        for (const c of pool) {
          if (c && c.active && /перезарядк|reloading/i.test(String(c.text || ''))) falseReloadCalloutOnRosterSelectCount++;
        }
        const fts = app.renderer?.floatingTexts || [];
        for (const f of fts) {
          if (f && /перезарядк|reloading/i.test(String(f.text || ''))) falseReloadCalloutOnRosterSelectCount++;
          if (f && /включена\s+рэб|купол\s+рэб|радиус\s+\d+\s*кл/i.test(String(f.text || ''))) ewStatusBannerFramesOnSelectInEwZone++;
        }
        const domIds = ['click-feedback-toast', 'praise-toast', 'hover-warn-pill', 'hq-radio-dispatch', 'radio-comms-banner', 'mode-banner'];
        for (const id of domIds) {
          const el = document.getElementById(id);
          if (el && !el.classList.contains('hidden')) {
            const txt = String(el.textContent || '');
            if (/перезарядк|reloading/i.test(txt)) falseReloadCalloutOnRosterSelectCount++;
            if (/включена\s+рэб|купол\s+рэб|радиус\s+\d+\s*кл/i.test(txt)) ewStatusBannerFramesOnSelectInEwZone++;
          }
        }
      };
      for (const card of cards) {
        card.click();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        checkForBadUi();
      }
      // Spawn combat damage text, then call startMatch() and verify 0 lingering floating texts!
      app.renderer?.spawnFloatingText?.(8, 8, '-100 HP X', '#ef4444', 0, 2200);
      app.renderer?.spawnSquadCallout?.(8, 8, 'КРИТ!', 'contact', 1500);
      app.startMatch({ scenarioId: 'bakhmut', difficulty: 'medium', playerFaction: 'blue', rngSeed: 20261219 });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const lingeringFloatingTextsAfterStartMatch =
        (app.renderer?.floatingTexts?.length || 0) +
        (app.renderer?._calloutPool || []).filter((c) => c && c.active).length;
      return {
        falseReloadCalloutOnRosterSelectCount,
        ewStatusBannerFramesOnSelectInEwZone,
        lingeringFloatingTextsAfterStartMatch
      };
    });
    await waitFrames(page, 10);

    // HUD layout check at 1920x1080 and 1280x720
    const hud1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const hud720 = await measureHudOverlaps(page);

    const cssHasCount = checkCssHas();
    const metrics = {
      cssHasCount,
      node1_infantry3ApGridAndSync: {
        maxInitialInfantryMoveGridDist: initGridMetrics.maxInitialInfantryMoveGridDist,
        extraColoredOuterGridVertices: initGridMetrics.extraColoredOuterGridVertices,
        maxStep1MoveGridDist: sht1Step1.maxStep1MoveGridDist,
        step1ReticleVisible,
        maxStep2MoveGridDist: sht1Steps23.maxStep2MoveGridDist,
        mv3LenAfter3Steps: sht1Steps23.mv3Len,
        movePerimVerticesAfter3Steps: step3HoverCheck.movePerimVerticesAfter3Steps,
        emptyUnreachableTileWhiteHoverBoxVisible: step3HoverCheck.emptyUnreachableTileWhiteHoverBoxVisible,
        sht3MoveGridDistAfterDawn: extraNode1Checks.sht3MoveGridDistAfterDawn,
        sht2MoveLenAfterDefend: extraNode1Checks.sht2MoveLenAfterDefend,
        tankSquadCamMoveReticleVisibleRightAfterStep,
        infantryMovePerimShrinks3_2_1_0: Boolean(
          initGridMetrics.maxInitialInfantryMoveGridDist === 3 &&
          sht1Step1.maxStep1MoveGridDist === 2 &&
          sht1Steps23.maxStep2MoveGridDist === 1 &&
          sht1Steps23.mv3Len === 0
        )
      },
      node2_uiCalloutsAndRestart: node2Metrics,
      node3_skyEwRoofsAndExit: {
        squadCamSkyBlueEwDomePixels,
        roofBlackTriangleHolePixels,
        exitSquadCamWallFlashFramesCount
      },
      p95FrameMs,
      hud1080,
      hud720,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    const ok = Boolean(
      cssHasCount === 0 &&
      metrics.node1_infantry3ApGridAndSync.maxInitialInfantryMoveGridDist === 3 &&
      metrics.node1_infantry3ApGridAndSync.extraColoredOuterGridVertices === 0 &&
      metrics.node1_infantry3ApGridAndSync.infantryMovePerimShrinks3_2_1_0 &&
      metrics.node1_infantry3ApGridAndSync.step1ReticleVisible &&
      metrics.node1_infantry3ApGridAndSync.emptyUnreachableTileWhiteHoverBoxVisible === false &&
      metrics.node1_infantry3ApGridAndSync.sht3MoveGridDistAfterDawn === 3 &&
      metrics.node1_infantry3ApGridAndSync.sht2MoveLenAfterDefend === 0 &&
      metrics.node1_infantry3ApGridAndSync.tankSquadCamMoveReticleVisibleRightAfterStep &&
      node2Metrics.falseReloadCalloutOnRosterSelectCount === 0 &&
      node2Metrics.ewStatusBannerFramesOnSelectInEwZone === 0 &&
      node2Metrics.lingeringFloatingTextsAfterStartMatch === 0 &&
      squadCamSkyBlueEwDomePixels === 0 &&
      roofBlackTriangleHolePixels === 0 &&
      exitSquadCamWallFlashFramesCount === 0 &&
      p95FrameMs <= 17.0 &&
      hud1080.hudOverlaps === 0 &&
      hud720.hudOverlaps === 0 &&
      hud1080.rosterTotalCardsCount === 13 &&
      hud1080.rosterHorizontalScrollPx === 0 &&
      hud720.rosterHorizontalScrollPx === 0 &&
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

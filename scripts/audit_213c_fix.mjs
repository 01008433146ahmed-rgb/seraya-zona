#!/usr/bin/env node
/**
 * Stage 2.13c-fix Pixel-Verified Audit (1080p & 720p) on http://127.0.0.1:8765/
 * Verifies all 3 nodes + 2.13b-fix3 / 2.13c locks + saves 4 crisp 1080p PNGs in tmp_213c_fix_verify/:
 *   1. 213c_fix_mortar_splash_full_grid_and_epicenter.png
 *   2. 213c_fix_artudar_full_squares_no_tetris.png
 *   3. 213c_fix_squadcam_btr_aim_no_white_slab_clean_tires.png
 *   4. 213c_fix_squadcam_open_street_splash_grid.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8765';
const OUT_DIR = path.resolve('tmp_213c_fix_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function launchBattle(page) {
  await page.goto(`${BASE_URL}/index.html`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });
  await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    loop.ui.setLang?.('ru');
    loop.state.lang = 'ru';
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let i = 0; i < 16; i++) await new Promise((r) => requestAnimationFrame(r));
  });
}

async function runViewportAudit(browser, width, height, saveShots) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await launchBattle(page);

  const report = { viewport: `${width}x${height}`, ok: true, failed: [], metrics: {} };
  const check = (name, cond, detail) => {
    report.metrics[name] = detail !== undefined ? detail : cond;
    if (!cond) {
      report.ok = false;
      report.failed.push({ name, detail });
    }
  };

  // ── NODE 1A: Mortar Splash Full S×S Cell Grid + Red-Orange Epicenter + Multi-Enemy (-42 / -21) + 0 Fog Leaks ──
  const mortarRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    const mortar = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
    const enemies = state.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
    const enemyTank = enemies.find((e) => e.typeId === 'tnk');
    if (enemyTank) {
      enemyTank.maxHp = 270;
      enemyTank.hp = 270;
      enemyTank.spotted = true;
      if (state.fog?.player?.[enemyTank.y]) state.fog.player[enemyTank.y][enemyTank.x] = 0;
    }

    const epicX = mortar.x;
    const epicY = Math.max(2, mortar.y - 2);
    const e0 = enemies[0];
    const e1 = enemies[1];
    const e2 = enemies[2];
    e0.x = epicX; e0.y = epicY; e0.spotted = true; e0.hp = Math.min(e0.maxHp, 70);
    e1.x = epicX + 1; e1.y = epicY; e1.spotted = true; e1.hp = Math.min(e1.maxHp, 70);
    e2.x = epicX - 1; e2.y = epicY; e2.spotted = false; e2.concealedFor = { player: true };
    if (state.fog?.player?.[epicY]) {
      state.fog.player[epicY][epicX] = 0;
      state.fog.player[epicY][epicX + 1] = 0;
      state.fog.player[epicY][epicX - 1] = 2;
    }

    loop.selectUnitById(mortar.uid, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    state.hoverTile = { x: epicX, y: epicY };
    loop.uiState.weaponSelectActive = true;
    loop.uiState.hoveredEnemy = e0;
    loop.uiState.fireLine = {
      fromX: mortar.x, fromY: mortar.y,
      toX: epicX, toY: epicY,
      status: 'ready',
      isIndirect: true,
      aoeRadius: 1
    };
    loop.uiState.targetCallouts = {
      available: [{ uid: e0.uid, x: epicX, y: epicY, expectedDamage: 42, predictedDmg: 42 }]
    };
    for (let i = 0; i < 14; i++) await new Promise((r) => requestAnimationFrame(r));

    // Read real WebGL framebuffer pixels along the 4 internal/epicenter edges around (epicX, epicY)
    const gl = r3d.gl;
    const vw = r3d.canvas.width, vh = r3d.canvas.height;
    const pxBuf = new Uint8Array(vw * vh * 4);
    gl.finish();
    gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
    const sampleWarmAround = (wx, wz) => {
      const sp = r3d.projectWorldToScreen?.(wx, 0.046, wz) || r3d.projectTileToScreen(state, wx / 2 - 0.5, wz / 2 - 0.5, 0.046);
      if (!sp) return 0;
      const cx = Math.round(sp.x), cy = Math.round(vh - 1 - sp.y);
      let hits = 0;
      for (let dy = -6; dy <= 6; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= vh) continue;
        for (let dx = -6; dx <= 6; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= vw) continue;
          const idx = (y * vw + x) * 4;
          const R = pxBuf[idx], G = pxBuf[idx + 1], B = pxBuf[idx + 2];
          if (R > 125 && (R - B) > 35 && G > 55) hits++;
        }
      }
      return hits;
    };
    const S = 2.0;
    const internalMidpoints = [
      [(epicX + 0.5) * S, epicY * S],       // N edge of epicenter
      [(epicX + 0.5) * S, (epicY + 1) * S], // S edge of epicenter
      [epicX * S, (epicY + 0.5) * S],       // W edge of epicenter
      [(epicX + 1) * S, (epicY + 0.5) * S]  // E edge of epicenter
    ];
    let visibleInternal = 0;
    const edgeHits = internalMidpoints.map(([wx, wz]) => {
      const h = sampleWarmAround(wx, wz);
      if (h > 0) visibleInternal++;
      return h;
    });

    const ms = r2d._lastUnitMarkerStats || {};
    const splashList = ms.splashPreviewEnemies || [];
    const tankFullRec = enemyTank ? (ms.enemyFullHpBarFillRatios || []).find((r) => r.uid === enemyTank.uid) : null;
    return {
      splashInternalEdgesEmitted: r3d._splashInternalEdgesEmitted || 0,
      splashInternalEdgesVisibleCount: visibleInternal,
      edgeHits,
      splashCount: splashList.length,
      foggedEnemyPreviewLeakCount: splashList.some((rec) => rec.uid === e2.uid) ? 1 : 0,
      enemyTankFullHpRatio: tankFullRec ? tankFullRec.fillRatio : 1,
      glLinesGridDrawCalls: r3d._glLinesGridDrawCalls || 0,
      glLinesSplashDrawCalls: r3d._glLinesSplashDrawCalls || 0
    };
  });

  check('splashInternalEdgesVisibleCountGe4', mortarRes.splashInternalEdgesVisibleCount >= 4 && mortarRes.splashInternalEdgesEmitted >= 4, mortarRes);
  check('mortarMultiEnemySplashPreview', mortarRes.splashCount >= 2, mortarRes.splashCount);
  check('foggedEnemyPreviewLeakCountZero', mortarRes.foggedEnemyPreviewLeakCount === 0, mortarRes.foggedEnemyPreviewLeakCount);
  check('enemyFullHpBarRatioIs1', mortarRes.enemyTankFullHpRatio === 1, mortarRes.enemyTankFullHpRatio);
  check('glLinesZero', mortarRes.glLinesGridDrawCalls === 0 && mortarRes.glLinesSplashDrawCalls === 0, mortarRes);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_fix_mortar_splash_full_grid_and_epicenter.png') });
  }

  // ── NODE 1B: "АРТУДАР" (pendingTelegraphs) Full S×S Squares with Internal Dividers (No Tetris!) ──
  const artudarRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    state.hoverTile = null;
    loop.uiState.fireLine = null;
    loop.uiState.weaponSelectActive = false;
    const rightUnit = state.units.find((u) => u.alive && u.team === 'player' && u.x >= 9);
    if (rightUnit) {
      loop.selectUnitById(rightUnit.uid, { forceCenter: false, silent: true });
      loop._recomputeHighlights();
    }
    // Place telegraph centered on open street (11, 10) so all 5 S×S squares and internal dividers are clearly visible!
    state.pendingTelegraphs = [{
      sourceUid: 999,
      impactTiles: [
        { x: 11, y: 10, isCenter: true },
        { x: 10, y: 10, isCenter: false },
        { x: 12, y: 10, isCenter: false },
        { x: 11, y: 9, isCenter: false },
        { x: 11, y: 11, isCenter: false }
      ]
    }];
    for (let i = 0; i < 14; i++) await new Promise((r) => requestAnimationFrame(r));

    const gl = r3d.gl;
    const vw = r3d.canvas.width, vh = r3d.canvas.height;
    const pxBuf = new Uint8Array(vw * vh * 4);
    gl.finish();
    gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
    const sampleWarmAround = (wx, wz) => {
      const sp = r3d.projectWorldToScreen?.(wx, 0.046, wz) || r3d.projectTileToScreen(state, wx / 2 - 0.5, wz / 2 - 0.5, 0.046);
      if (!sp) return 0;
      const cx = Math.round(sp.x), cy = Math.round(vh - 1 - sp.y);
      let hits = 0;
      for (let dy = -6; dy <= 6; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= vh) continue;
        for (let dx = -6; dx <= 6; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= vw) continue;
          const idx = (y * vw + x) * 4;
          const R = pxBuf[idx], G = pxBuf[idx + 1], B = pxBuf[idx + 2];
          if (R > 125 && (R - B) > 35 && G > 55) hits++;
        }
      }
      return hits;
    };
    const S = 2.0;
    const mids = [
      [11.5 * S, 10 * S],
      [11.5 * S, 11 * S],
      [11 * S, 10.5 * S],
      [12 * S, 10.5 * S]
    ];
    let visInt = 0;
    const edgeHits = mids.map(([wx, wz]) => {
      const h = sampleWarmAround(wx, wz);
      if (h > 0) visInt++;
      return h;
    });
    const ms = r2d._lastUnitMarkerStats || {};
    return {
      telegraphInternalEdgesEmitted: r3d._telegraphInternalEdgesEmitted || 0,
      telegraphInternalEdgesVisibleCount: visInt,
      edgeHits,
      telegraphLabeledBadgesCount: ms.telegraphLabeledBadgesCount || 0
    };
  });

  check('telegraphInternalEdgesVisibleGe2', artudarRes.telegraphInternalEdgesVisibleCount >= 2 && artudarRes.telegraphInternalEdgesEmitted >= 4, artudarRes);
  check('telegraphBadgeDrawn', artudarRes.telegraphLabeledBadgesCount >= 1, artudarRes.telegraphLabeledBadgesCount);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_fix_artudar_full_squares_no_tetris.png') });
  }

  // ── NODE 2 & NODE 3: SquadCam Exact Repeat of BTR Aim (No White L-Slab, Clean 4 Black Tires, Aim-Fade!) ──
  const sqBtrRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    state.pendingTelegraphs = [];

    const assUnit = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const btrUnit = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
    btrUnit.x = Math.min(state.width - 2, assUnit.x + 1);
    btrUnit.y = assUnit.y;

    loop.selectUnitById(assUnit.uid, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    r3d.enterSquadCam?.(state, assUnit);

    // 1. Capture baseline WebGL frame in SquadCam with NO splash/hover on BTR to locate black tire pixels in bottom-right
    state.hoverTile = null;
    state.activeActionMode = 'normal';
    loop.uiState.assaultWeaponMode = 'rifle';
    loop.uiState.weaponSelectActive = false;
    for (let i = 0; i < 24; i++) await new Promise((r) => requestAnimationFrame(r));

    const gl = r3d.gl;
    const vw = r3d.canvas.width, vh = r3d.canvas.height;
    const baseBuf = new Uint8Array(vw * vh * 4);
    gl.finish();
    gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, baseBuf);

    // 2. Now aim HQ Artillery / Grenade splash directly at the neighbor BTR tile (exact repeat of shot #6!)
    state.hoverTile = { x: btrUnit.x, y: btrUnit.y };
    state.activeActionMode = 'hq_artillery';
    loop.uiState.weaponSelectActive = true;
    for (let i = 0; i < 16; i++) await new Promise((r) => requestAnimationFrame(r));

    const aimBuf = new Uint8Array(vw * vh * 4);
    gl.finish();
    gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, aimBuf);

    // Check right-bottom quadrant around BTR wheels/undercarriage:
    //   a) squadCamNearWhiteSlabPixels: thick pure-white (R>210,G>210,B>210) slab pixels under BTR in bottom-right
    //   b) btrTireLineBleedPixels: dark rubber tire pixels inside the projected screen bounding boxes of the BTR's 4 tires
    const xStart = Math.floor(vw * 0.60);
    const xEnd = Math.floor(vw * 0.99);
    const yStartGL = Math.floor(vh * 0.08);
    const yEndGL = Math.floor(vh * 0.36);

    let whiteSlabPx = 0;
    for (let y = yStartGL; y < yEndGL; y++) {
      for (let x = xStart; x < xEnd; x++) {
        const idx = (y * vw + x) * 4;
        const bR = baseBuf[idx], bG = baseBuf[idx + 1], bB = baseBuf[idx + 2];
        const aR = aimBuf[idx], aG = aimBuf[idx + 1], aB = aimBuf[idx + 2];
        const bLuma = 0.299 * bR + 0.587 * bG + 0.114 * bB;
        const aLuma = 0.299 * aR + 0.587 * aG + 0.114 * aB;
        if (aR > 210 && aG > 210 && aB > 210 && (aLuma - bLuma) > 60) {
          whiteSlabPx++;
        }
      }
    }

    // Project BTR left-side 4 wheel centers (facing SquadCam camera) to sample ACTUAL black rubber tire pixels
    let tireBleedPx = 0;
    let darkTireSampleCount = 0;
    const S = 2.0;
    const btrCx = (btrUnit.x + 0.5) * S;
    const btrCz = (btrUnit.y + 0.5) * S;
    const tireOffsets = [
      [-0.55, 0.28, -0.62],
      [-0.55, 0.28, -0.20],
      [-0.55, 0.28,  0.22],
      [-0.55, 0.28,  0.62]
    ];
    for (let ti = 0; ti < tireOffsets.length; ti++) {
      const [ox, oy, oz] = tireOffsets[ti];
      const sp = r3d.projectWorldToScreen?.(btrCx + ox, oy, btrCz + oz)
        || r3d.projectTileToScreen(state, btrUnit.x + ox / S, btrUnit.y + oz / S, oy);
      if (!sp) continue;
      const cx = Math.round(sp.x), cy = Math.round(vh - 1 - sp.y);
      const rad = Math.round(vh * 0.028);
      for (let dy = -rad; dy <= rad; dy++) {
        const y = cy + dy;
        if (y < 0 || y >= vh) continue;
        for (let dx = -rad; dx <= rad; dx++) {
          const x = cx + dx;
          if (x < 0 || x >= vw) continue;
          const idx = (y * vw + x) * 4;
          const bLuma = 0.299 * baseBuf[idx] + 0.587 * baseBuf[idx + 1] + 0.114 * baseBuf[idx + 2];
          if (bLuma < 34) {
            darkTireSampleCount++;
            const aR = aimBuf[idx], aB = aimBuf[idx + 2];
            if (aR > 120 && (aR - aB) > 40) tireBleedPx++;
          }
        }
      }
    }

    const ms = r2d._lastUnitMarkerStats || {};
    return {
      squadCamNearWhiteSlabPixels: whiteSlabPx,
      btrTireLineBleedPixels: tireBleedPx,
      darkTireSampleCount,
      sqOccluderBoxesCount: r3d._sqOccluderBoxesCount || 0,
      squadCamSelfUnitMarkerCount: ms.squadCamSelfUnitMarkerCount || 0,
      squadCamAimFadedNeighborCount: ms.squadCamAimFadedNeighborCount || 0,
      glLinesSplashDrawCalls: r3d._glLinesSplashDrawCalls || 0
    };
  });

  check('squadCamNearWhiteSlabPixelsZero', sqBtrRes.squadCamNearWhiteSlabPixels === 0, sqBtrRes.squadCamNearWhiteSlabPixels);
  check('btrTireLineBleedPixelsZero', sqBtrRes.btrTireLineBleedPixels === 0, {
    bleed: sqBtrRes.btrTireLineBleedPixels,
    tireSamples: sqBtrRes.darkTireSampleCount,
    occluders: sqBtrRes.sqOccluderBoxesCount
  });
  check('squadCamSelfUnitMarkerCountZero', sqBtrRes.squadCamSelfUnitMarkerCount === 0, sqBtrRes.squadCamSelfUnitMarkerCount);
  check('squadCamAimFadeTriggered', sqBtrRes.squadCamAimFadedNeighborCount >= 1, sqBtrRes.squadCamAimFadedNeighborCount);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_fix_squadcam_btr_aim_no_white_slab_clean_tires.png') });
  }

  // ── NODE 1C + NODE 3B: SquadCam Open Northern Street Splash Grid (Clean BTR Tires on Right, BTR Marker Visible) ──
  const sqStreetRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    const assUnit = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    state.hoverTile = { x: assUnit.x, y: Math.max(1, assUnit.y - 2) };
    state.activeActionMode = 'hq_artillery';
    for (let i = 0; i < 14; i++) await new Promise((r) => requestAnimationFrame(r));
    const ms = r2d._lastUnitMarkerStats || {};
    return {
      squadCamSelfUnitMarkerCount: ms.squadCamSelfUnitMarkerCount || 0,
      squadCamNeighborAllyMarkersCount: ms.squadCamNeighborAllyMarkersCount || 0,
      squadCamAimFadedNeighborCount: ms.squadCamAimFadedNeighborCount || 0,
      splashInternalEdgesEmitted: r3d._splashInternalEdgesEmitted || 0,
      glLinesSplashDrawCalls: r3d._glLinesSplashDrawCalls || 0
    };
  });

  check('sqStreetSplashInternalEdges', sqStreetRes.splashInternalEdgesEmitted >= 4 && sqStreetRes.glLinesSplashDrawCalls === 0, sqStreetRes);
  check('sqStreetNeighborMarkerVisibleNotFaded', sqStreetRes.squadCamNeighborAllyMarkersCount >= 1 && sqStreetRes.squadCamAimFadedNeighborCount === 0, sqStreetRes);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_fix_squadcam_open_street_splash_grid.png') });
  }

  check('consoleErrorsZero', consoleErrors.length === 0, consoleErrors);
  check('pageErrorsZero', pageErrors.length === 0, pageErrors);

  await ctx.close();
  return report;
}

(async () => {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runViewportAudit(browser, 1920, 1080, true);
    const r720 = await runViewportAudit(browser, 1280, 720, false);
    const summary = { ok: r1080.ok && r720.ok, results: [r1080, r720] };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();

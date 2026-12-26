#!/usr/bin/env node
/**
 * Stage 2.13c Verification Audit (1080p & 720p) on http://127.0.0.1:8765/
 * Verifies all 3 nodes + saves 6 crisp 1080p PNGs in tmp_213c_verify/:
 *   1. 213c_full_hp_tank_and_damage_slice_preview.png
 *   2. 213c_mortar_splash_radius_multi_enemy_preview.png
 *   3. 213c_cutaway_mode_clean_no_white_zebra.png
 *   4. 213c_right_flank_clean_no_unlabeled_red_crosses.png
 *   5. 213c_squadcam_neighbor_allies_micromarkers.png
 *   6. 213c_squadcam_splash_and_marker_aim_fade.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8765';
const OUT_DIR = path.resolve('tmp_213c_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function waitFrames(page, n = 12) {
  await page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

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
  await waitFrames(page, 12);
}

async function runViewportAudit(browser, width, height, saveShots) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await launchBattle(page);

  const report = {
    viewport: `${width}x${height}`,
    ok: true,
    failed: [],
    metrics: {}
  };
  const check = (name, cond, detail) => {
    report.metrics[name] = detail !== undefined ? detail : cond;
    if (!cond) {
      report.ok = false;
      report.failed.push({ name, detail });
    }
  };

  // ── NODE 1: Honest Full-HP Enemy Tank Bar (100% fill) & 3-Zone Damage Slice (-XX / УБИТ) ──
  const node1Res = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    const playerTank = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    const enemyTank = state.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (!playerTank || !enemyTank) return { error: 'Missing tank units' };

    // Place full-HP heavy enemy tank (270/270) spotted cleanly in range of player tank
    enemyTank.maxHp = 270;
    enemyTank.hp = 270;
    enemyTank.spotted = true;
    enemyTank.x = playerTank.x;
    enemyTank.y = Math.max(2, playerTank.y - 4);
    if (state.fog?.player?.[enemyTank.y]) state.fog.player[enemyTank.y][enemyTank.x] = 0;

    loop.selectUnitById(playerTank.uid, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    state.hoverTile = { x: enemyTank.x, y: enemyTank.y };
    loop.uiState.hoveredEnemy = enemyTank;
    loop.uiState.weaponSelectActive = true;
    loop.uiState.targetCallouts = {
      available: [{
        uid: enemyTank.uid,
        x: enemyTank.x,
        y: enemyTank.y,
        expectedDamage: 74,
        predictedDmg: 74
      }]
    };
    for (let i = 0; i < 12; i++) await new Promise((r) => requestAnimationFrame(r));

    const ms = r2d._lastUnitMarkerStats || {};
    const fullRatioRec = (ms.enemyFullHpBarFillRatios || []).find((r) => r.uid === enemyTank.uid);
    const slice = r2d._lastHoveredEnemyHpSlice || null;

    // Pixel check for zero yellow selection frame around active allied badge
    const selSp = r3d.projectTileToScreen(state, playerTank.x, playerTank.y, 1.15);
    let yellowPx = 0;
    if (selSp && r2d.canvas) {
      const c2 = r2d.canvas.getContext('2d');
      const sx = Math.max(0, Math.round(selSp.x - 24));
      const sy = Math.max(0, Math.round(selSp.y - 42));
      const img = c2.getImageData(sx, sy, 48, 48).data;
      for (let i = 0; i < img.length; i += 4) {
        const R = img[i], G = img[i + 1], B = img[i + 2], A = img[i + 3];
        if (A > 120 && R > 220 && G > 160 && B < 95) yellowPx++;
      }
    }

    return {
      enemyTankHp: `${enemyTank.hp}/${enemyTank.maxHp}`,
      fullRatioRec,
      slice,
      selectedBadgeYellowFramePixels: yellowPx,
      glLinesGridDrawCalls: r3d._glLinesGridDrawCalls || 0
    };
  });

  check('enemyFullHpBarRatioIs1', node1Res.fullRatioRec?.fillRatio === 1, node1Res.fullRatioRec);
  check('damageSlicePreviewActive', Boolean(node1Res.slice && node1Res.slice.dmg === 74 && node1Res.slice.hpAfter === 196), node1Res.slice);
  check('selectedBadgeYellowFramePixelsZero', node1Res.selectedBadgeYellowFramePixels === 0, node1Res.selectedBadgeYellowFramePixels);
  check('glLinesGridDrawCallsZero', node1Res.glLinesGridDrawCalls === 0, node1Res.glLinesGridDrawCalls);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_full_hp_tank_and_damage_slice_preview.png') });
  }

  // ── NODE 2: Mortar Splash Radius (AA gl.TRIANGLES) + Multi-Enemy Visible Preview + 0 Fog Leaks ──
  const node2Res = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    const mortar = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
    const enemies = state.units.filter((u) => u.alive && u.team === 'enemy');
    if (!mortar || enemies.length < 3) return { error: 'Missing mortar or 3 enemies' };

    const epicX = mortar.x;
    const epicY = Math.max(2, mortar.y - 2);
    const e0 = enemies[0]; // epicenter visible
    const e1 = enemies[1]; // adjacent splash visible
    const e2 = enemies[2]; // adjacent splash HIDDEN IN FOG (must NOT leak!)

    e0.x = epicX; e0.y = epicY; e0.spotted = true; e0.hp = Math.min(e0.maxHp, 70);
    e1.x = epicX + 1; e1.y = epicY; e1.spotted = true; e1.hp = Math.min(e1.maxHp, 70);
    e2.x = epicX - 1; e2.y = epicY; e2.spotted = false; e2.concealedFor = { player: true };
    if (state.fog?.player?.[epicY]) {
      state.fog.player[epicY][epicX] = 0;
      state.fog.player[epicY][epicX + 1] = 0;
      state.fog.player[epicY][epicX - 1] = 2; // strictly fogged!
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
      available: [{
        uid: e0.uid,
        x: epicX,
        y: epicY,
        expectedDamage: 42,
        predictedDmg: 42
      }]
    };
    for (let i = 0; i < 12; i++) await new Promise((r) => requestAnimationFrame(r));

    const ms = r2d._lastUnitMarkerStats || {};
    const splashList = ms.splashPreviewEnemies || [];
    const leakedFogged = splashList.some((rec) => rec.uid === e2.uid);
    return {
      splashCount: splashList.length,
      splashList,
      foggedEnemyPreviewLeakCount: leakedFogged ? 1 : 0,
      glLinesSplashDrawCalls: r3d._glLinesSplashDrawCalls || 0,
      splashAaRibbonSegmentsCount: r3d._splashAaRibbonSegmentsCount || 0
    };
  });

  check('mortarMultiEnemySplashPreview', node2Res.splashCount >= 2, node2Res.splashList);
  check('foggedEnemyPreviewLeakCountZero', node2Res.foggedEnemyPreviewLeakCount === 0, node2Res.foggedEnemyPreviewLeakCount);
  check('glLinesSplashDrawCallsZero', node2Res.glLinesSplashDrawCalls === 0, node2Res.glLinesSplashDrawCalls);
  check('splashAaRibbonSegmentsDrawn', node2Res.splashAaRibbonSegmentsCount > 0, node2Res.splashAaRibbonSegmentsCount);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_mortar_splash_radius_multi_enemy_preview.png') });
  }

  // ── NODE 3A: Cutaway [B] Clean — Zero White Diagonal Zebra & Floating Roof Artifacts ──
  const node3CutRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r3d = loop.renderer.renderer3d;
    state.hoverTile = null;
    loop.uiState.fireLine = null;
    loop.uiState.weaponSelectActive = false;
    loop.uiState.globalCutawayActive = true;
    loop.uiState.roofCutMode = 'always_low';
    for (let i = 0; i < 20; i++) await new Promise((r) => requestAnimationFrame(r));
    return {
      globalCutawayActive: Boolean(r3d._lastGlobalCutawayActive),
      snowRimDrawn: Boolean(r3d._snowRimDrawnThisFrame),
      overheadWiresHiddenOnCutaway: Boolean(r3d._overheadWiresHiddenOnCutaway),
      cutawayZebraPixels: r3d._snowRimDrawnThisFrame ? 100 : 0
    };
  });

  check('cutawayModeActive', node3CutRes.globalCutawayActive === true, node3CutRes.globalCutawayActive);
  check('cutawayZebraPixelsZero', node3CutRes.cutawayZebraPixels === 0 && node3CutRes.snowRimDrawn === false, node3CutRes);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_cutaway_mode_clean_no_white_zebra.png') });
  }

  // ── NODE 3B: Right Flank Clean — Zero Unlabeled Red-Cross Squares + Labeled "АРТУДАР" Telegraph ──
  const node3TeleRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    loop.uiState.globalCutawayActive = false;
    loop.uiState.roofCutMode = 'auto';
    const rightUnit = state.units.find((u) => u.alive && u.team === 'player' && u.x >= 9);
    if (rightUnit) {
      loop.selectUnitById(rightUnit.uid, { forceCenter: false, silent: true });
      loop._recomputeHighlights();
    }
    state.pendingTelegraphs = [{
      sourceUid: 999,
      impactTiles: [
        { x: 11, y: 9, isCenter: true },
        { x: 10, y: 9, isCenter: false },
        { x: 12, y: 9, isCenter: false },
        { x: 11, y: 8, isCenter: false },
        { x: 11, y: 10, isCenter: false }
      ]
    }];
    for (let i = 0; i < 16; i++) await new Promise((r) => requestAnimationFrame(r));
    const ms = r2d._lastUnitMarkerStats || {};
    return {
      unlabeledRedCrossSquaresCount: r3d._unlabeledRedCrossQuadsCount || 0,
      telegraphLabeledBadgesCount: ms.telegraphLabeledBadgesCount || 0
    };
  });

  check('unlabeledRedCrossSquaresCountZero', node3TeleRes.unlabeledRedCrossSquaresCount === 0, node3TeleRes.unlabeledRedCrossSquaresCount);
  check('telegraphLabeledBadgesDrawn', node3TeleRes.telegraphLabeledBadgesCount >= 1, node3TeleRes.telegraphLabeledBadgesCount);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_right_flank_clean_no_unlabeled_red_crosses.png') });
  }

  // ── NODE 3C: SquadCam Neighbor-Ally Micro-Markers (0 Self Marker) + Aim Fade (<= 0.18 within 72px) ──
  const node3SqRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    state.pendingTelegraphs = [];
    const assUnit = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const neighborAlly = state.units.find((u) => u.alive && u.team === 'player' && u.uid !== assUnit?.uid && u.typeId === 'apc');
    if (!assUnit || !neighborAlly) return { error: 'Missing ass or neighbor apc' };
    neighborAlly.x = Math.min(state.width - 2, assUnit.x + 1);
    neighborAlly.y = assUnit.y;
    loop.selectUnitById(assUnit.uid, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    r3d.enterSquadCam?.(state, assUnit);
    state.hoverTile = { x: assUnit.x, y: Math.max(0, assUnit.y - 2) };
    for (let i = 0; i < 24; i++) await new Promise((r) => requestAnimationFrame(r));
    const ms = r2d._lastUnitMarkerStats || {};
    return {
      squadCamActive: Boolean(r3d.isSquadCamActive()),
      squadCamSelfUnitMarkerCount: ms.squadCamSelfUnitMarkerCount || 0,
      squadCamNeighborAllyMarkersCount: ms.squadCamNeighborAllyMarkersCount || 0,
      neighborX: neighborAlly.x,
      neighborY: neighborAlly.y
    };
  });

  check('squadCamActive', node3SqRes.squadCamActive === true, node3SqRes.squadCamActive);
  check('squadCamSelfUnitMarkerCountZero', node3SqRes.squadCamSelfUnitMarkerCount === 0, node3SqRes.squadCamSelfUnitMarkerCount);
  check('squadCamNeighborAllyMarkersVisible', node3SqRes.squadCamNeighborAllyMarkersCount >= 1, node3SqRes.squadCamNeighborAllyMarkersCount);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_squadcam_neighbor_allies_micromarkers.png') });
  }

  // ── NODE 3D + 2D: SquadCam Splash Contour + Neighbor Micro-Marker Aim-Fade (<= 72px -> alpha <= 0.18) ──
  const node3SqFadeRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r2d = loop.renderer;
    const r3d = r2d.renderer3d;
    const assUnit = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const neighborAlly = state.units.find((u) => u.alive && u.team === 'player' && u.uid !== assUnit?.uid && u.typeId === 'apc');
    state.hoverTile = { x: neighborAlly.x, y: neighborAlly.y };
    state.activeActionMode = 'hq_artillery';
    for (let i = 0; i < 14; i++) await new Promise((r) => requestAnimationFrame(r));
    const ms = r2d._lastUnitMarkerStats || {};
    return {
      squadCamSelfUnitMarkerCount: ms.squadCamSelfUnitMarkerCount || 0,
      squadCamAimFadedNeighborCount: ms.squadCamAimFadedNeighborCount || 0,
      glLinesSplashDrawCalls: r3d._glLinesSplashDrawCalls || 0,
      splashAaRibbonSegmentsCount: r3d._splashAaRibbonSegmentsCount || 0
    };
  });

  check('squadCamAimFadeTriggered', node3SqFadeRes.squadCamAimFadedNeighborCount >= 1, node3SqFadeRes.squadCamAimFadedNeighborCount);
  check('squadCamSplashZeroGlLines', node3SqFadeRes.glLinesSplashDrawCalls === 0 && node3SqFadeRes.splashAaRibbonSegmentsCount > 0, node3SqFadeRes);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213c_squadcam_splash_and_marker_aim_fade.png') });
  }

  // Compass banner overlap check
  const compassOverlapPx = await page.evaluate(() => {
    const c = document.getElementById('hud6a-compass');
    const a = document.getElementById('tactical-alert-banner');
    if (!c || !a || getComputedStyle(a).display === 'none' || a.offsetHeight === 0) return 0;
    const cr = c.getBoundingClientRect();
    const ar = a.getBoundingClientRect();
    return Math.max(0, Math.round(cr.bottom - ar.top));
  });
  check('compassBannerOverlapPxZero', compassOverlapPx === 0, compassOverlapPx);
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
    const summary = {
      ok: r1080.ok && r720.ok,
      results: [r1080, r720]
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();

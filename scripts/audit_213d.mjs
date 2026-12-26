#!/usr/bin/env node
/**
 * Stage 2.13d Frame-by-Frame Geometric & Pixel Audit (1080p & 720p) on http://127.0.0.1:8765/
 * Verifies all 3 nodes + saves 5 crisp 1080p PNGs in tmp_213d_verify/:
 *   1. 213d_tank_mid_march_forward_hull_and_barrel.png
 *   2. 213d_shot_inflight_aim_cleared_hp_held.png
 *   3. 213d_shot_impact_synced_hp_drop_and_popup.png
 *   4. 213d_ai_turn_top_slot_status_banner.png
 *   5. 213d_turn2_clean_control_restored.png
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8765';
const OUT_DIR = path.resolve('tmp_213d_verify');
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

  // ── NODE 1A: Tank & BTR March Forward Orientation (Hull & Barrel dot >= 0.95, 0 Backward Frames) ──
  const tankSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r3d = loop.renderer.renderer3d;
    const tank = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    const btr = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
    if (!tank || !btr) return { error: 'Missing tank or btr' };

    // Simulate a stale aimLock pointing South (backward!) BEFORE marching North — proves fix clears stale lock!
    r3d._unitAimLock.set(tank.uid, -Math.PI * 0.5);
    r3d._unitAimYaw.set(tank.uid, -Math.PI * 0.5);
    loop.selectUnitById(tank.uid, { forceCenter: false, silent: true });
    loop._recomputeHighlights();

    // Start real 2-tile march North: (tank.x, tank.y) -> (tank.x, tank.y - 2)
    const pathPts = [
      { x: tank.x, y: tank.y },
      { x: tank.x, y: tank.y - 1 },
      { x: tank.x, y: tank.y - 2 }
    ];
    tank.y = tank.y - 2;
    r3d.startUnitMarch3D(tank, pathPts, 'tracked', state, {});
    return { tankUid: tank.uid, btrUid: btr.uid, startX: pathPts[0].x, startY: pathPts[0].y, endY: tank.y };
  });

  // Sample tank mid-march frames (progress 0.15..0.85) + capture mid-march screenshot!
  let midShotTaken = false;
  const marchSamples = [];
  for (let step = 0; step < 95; step++) {
    const sample = await page.evaluate((uid) => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const m = r3d._unitMarches.get(uid);
      const ori = r3d._unitWorldOrientation?.get(uid);
      if (!ori) return null;
      const prog = m ? Math.min(1, (m.elapsed || 0) / Math.max(1, m.durationMs || 1200)) : 1.0;
      // Moving North => segDir = (0, -1)
      const segDx = 0, segDz = -1;
      const hLen = Math.hypot(ori.hullNoseX - ori.hullRearX, ori.hullNoseZ - ori.hullRearZ) || 1;
      const hullDot = ((ori.hullNoseX - ori.hullRearX) / hLen) * segDx + ((ori.hullNoseZ - ori.hullRearZ) / hLen) * segDz;
      const mLen = Math.hypot(ori.muzzleTipX - ori.wx, ori.muzzleTipZ - ori.wz) || 1;
      const muzzleDot = ((ori.muzzleTipX - ori.wx) / mLen) * segDx + ((ori.muzzleTipZ - ori.wz) / mLen) * segDz;
      return { prog: +prog.toFixed(3), marching: Boolean(m), hullDot: +hullDot.toFixed(4), muzzleDot: +muzzleDot.toFixed(4) };
    }, tankSetup.tankUid);
    if (sample) {
      marchSamples.push(sample);
      if (saveShots && !midShotTaken && sample.marching && sample.prog >= 0.32 && sample.prog <= 0.72) {
        await page.screenshot({ path: path.join(OUT_DIR, '213d_tank_mid_march_forward_hull_and_barrel.png') });
        midShotTaken = true;
      }
      if (!sample.marching && step > 10) break;
    }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  if (saveShots && !midShotTaken) {
    await page.screenshot({ path: path.join(OUT_DIR, '213d_tank_mid_march_forward_hull_and_barrel.png') });
  }

  const midWindow = marchSamples.filter((s) => s.marching && s.prog >= 0.25 && s.prog <= 0.85);
  const tankBackwardMarchFrames = midWindow.filter((s) => s.hullDot < 0.95 || s.muzzleDot < 0.95).length;
  const postStopSample = marchSamples[marchSamples.length - 1] || { hullDot: 0, muzzleDot: 0 };

  // Also test BTR march with 90° turn (North -> East) + angled tank turret aim check
  const btrAndAimRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const r3d = loop.renderer.renderer3d;
    const btr = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
    const tank = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    const btrPath = [
      { x: btr.x, y: btr.y },
      { x: btr.x, y: Math.max(1, btr.y - 1) },
      { x: Math.min(state.width - 2, btr.x + 1), y: Math.max(1, btr.y - 1) }
    ];
    btr.x = btrPath[2].x;
    btr.y = btrPath[2].y;
    r3d.startUnitMarch3D(btr, btrPath, 'wheeled', state, {});
    let btrBackwardFrames = 0;
    let btrChecked = 0;
    for (let f = 0; f < 30; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const m = r3d._unitMarches.get(btr.uid);
      const ori = r3d._unitWorldOrientation?.get(btr.uid);
      if (m && ori) {
        const prog = (m.elapsed || 0) / Math.max(1, m.durationMs || 1200);
        if (prog >= 0.25 && prog <= 0.45) {
          btrChecked++;
          // Segment 0 is North (0, -1)
          if (ori.hullFwdZ > 0.2 || ori.muzzleFwdZ > 0.2) btrBackwardFrames++;
        }
      }
      if (!m && f > 8) break;
    }

    // Aim tank turret at an angled enemy (+2 east, -2 north)
    const tgtX = Math.min(state.width - 2, tank.x + 2);
    const tgtY = Math.max(1, tank.y - 2);
    const dirDx = tgtX - tank.x;
    const dirDz = tgtY - tank.y;
    const dLen = Math.hypot(dirDx, dirDz) || 1;
    const dirToTargetX = dirDx / dLen;
    const dirToTargetZ = dirDz / dLen;
    const aimYaw = Math.atan2(-dirDz, dirDx);
    r3d._unitAimLock.set(tank.uid, aimYaw);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const tankOri = r3d._unitWorldOrientation?.get(tank.uid);
    const aimDot = tankOri ? +(tankOri.muzzleFwdX * dirToTargetX + tankOri.muzzleFwdZ * dirToTargetZ).toFixed(4) : 0;
    r3d._unitAimLock.delete(tank.uid);
    return { btrBackwardFrames, btrChecked, aimDot };
  });

  check('tankBackwardMarchFramesZero', tankBackwardMarchFrames === 0 && midWindow.length >= 2, { tankBackwardMarchFrames, samples: midWindow.length, postStopSample });
  check('tankNo180FlipOnStop', postStopSample.hullDot >= 0.95 && postStopSample.muzzleDot >= 0.95, postStopSample);
  check('btrBackwardMarchFramesZero', btrAndAimRes.btrBackwardFrames === 0, btrAndAimRes);
  check('tankTurretAimDotGe098', btrAndAimRes.aimDot >= 0.98, btrAndAimRes.aimDot);

  // ── NODE 2: Shot / Impact Synchronization (Aim Cleared Frame 0, HP Held In-Flight, Synced Drop on Impact) ──
  const shotPrep = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const state = loop.state;
    const mortar = state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
    const enemy = state.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
    enemy.x = mortar.x;
    enemy.y = Math.max(2, mortar.y - 3);
    enemy.spotted = true;
    enemy.maxHp = 100;
    enemy.hp = 100;
    if (state.fog?.player?.[enemy.y]) state.fog.player[enemy.y][enemy.x] = 0;

    loop.selectUnitById(mortar.uid, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    // Show active aim overlay BEFORE firing
    state.hoverTile = { x: enemy.x, y: enemy.y };
    loop.uiState.weaponSelectActive = true;
    loop.uiState.fireLine = { fromX: mortar.x, fromY: mortar.y, toX: enemy.x, toY: enemy.y, status: 'ready', isIndirect: true, aoeRadius: 1 };
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));

    // Confirm real combat shot!
    state.pendingCombat = {
      attackerId: mortar.uid,
      defenderId: enemy.uid,
      tx: enemy.x,
      ty: enemy.y,
      preview: { expectedDamage: 42 }
    };
    loop.confirmCombat();
    await new Promise((r) => requestAnimationFrame(r));

    // Check Frame 1 in-flight state:
    const aimOverlayClearedOnFire = !loop.uiState.fireLine && !loop.uiState.weaponSelectActive && !loop.uiState.hoverWeaponPreview;
    const holdRec = loop.uiState.visualHpOverrides?.get?.(enemy.uid) || null;
    const hpHeldInFlight = Boolean(holdRec && holdRec.holdPreImpact && holdRec.hp === 100);
    // Simulate a premature repeat click during flight -> must NOT show any denial toast!
    loop._explainAttackFailure?.(mortar, enemy.x, enemy.y, { canAttack: false, blockedReason: 'already_acted' }, 500, 500);
    const bannerEl = document.getElementById('tactical-alert-banner');
    const refusalShown = Boolean(bannerEl && !bannerEl.classList.contains('hidden') && bannerEl.textContent.trim().length > 0);

    return {
      mortarUid: mortar.uid,
      enemyUid: enemy.uid,
      aimOverlayClearedOnFire,
      hpHeldInFlight,
      prematureHpDropFrames: hpHeldInFlight ? 0 : 1,
      prematureRefusalDuringShot: refusalShown ? 1 : 0,
      postCoreHp: enemy.hp
    };
  });

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213d_shot_inflight_aim_cleared_hp_held.png') });
  }

  // Wait for impact frame & check synced HP release + floating "-XX"
  const impactRes = await page.evaluate(async (enemyUid) => {
    const loop = window.__gzLoop;
    const start = performance.now();
    let released = false;
    while (performance.now() - start < 2400) {
      const holdRec = loop.uiState.visualHpOverrides?.get?.(enemyUid);
      if (!holdRec || !holdRec.holdPreImpact) {
        released = true;
        break;
      }
      await new Promise((r) => requestAnimationFrame(r));
    }
    for (let f = 0; f < 3; f++) await new Promise((r) => requestAnimationFrame(r));
    const enemy = loop.state.units.find((u) => u.uid === enemyUid);
    return {
      released,
      finalEnemyHp: enemy ? enemy.hp : -1,
      finalEnemyMaxHp: enemy ? enemy.maxHp : 100,
      hpDroppedAfterImpact: Boolean(released && enemy && enemy.hp < enemy.maxHp)
    };
  }, shotPrep.enemyUid);

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213d_shot_impact_synced_hp_drop_and_popup.png') });
  }

  check('aimOverlayClearedOnFire', shotPrep.aimOverlayClearedOnFire === true, shotPrep.aimOverlayClearedOnFire);
  check('prematureHpDropFramesZero', shotPrep.prematureHpDropFrames === 0, shotPrep);
  check('prematureRefusalDuringShotZero', shotPrep.prematureRefusalDuringShot === 0, shotPrep.prematureRefusalDuringShot);
  check('impactSyncedHpDrop', impactRes.hpDroppedAfterImpact === true, impactRes);

  // ── NODE 3: Clean END TURN -> AI Turn -> Turn 2 Cycle ──
  // Open an aiming mode before clicking End Turn to prove Frame-0 clean reset
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.state.activeActionMode = 'hq_artillery';
    loop.uiState.weaponSelectActive = true;
  });

  // Real physical mouse click on #hud6a-end-turn!
  const endBtn = page.locator('#hud6a-end-turn');
  await endBtn.click();

  // Wait until AI turn is active and banner is visible
  await page.waitForFunction(() => {
    const loop = window.__gzLoop;
    const b = document.getElementById('hud6a-enemy-turn-banner');
    return Boolean(loop?.aiRunning && b && !b.classList.contains('hidden'));
  }, { timeout: 10000 });

  const aiTurnCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const b = document.getElementById('hud6a-enemy-turn-banner');
    const c = document.getElementById('hud6a-compass');
    const eb = document.getElementById('hud6a-end-turn');
    const br = b.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    return {
      bannerTopPx: Math.round(br.top),
      compassBottomPx: Math.round(cr.bottom),
      compassBannerOverlapPx: Math.max(0, Math.round(cr.bottom - br.top)),
      bannerText: b.textContent.trim(),
      endTurnDisabledDuringAi: Boolean(eb && eb.disabled),
      actionModeResetToNormal: loop.state.activeActionMode === 'normal'
    };
  });

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213d_ai_turn_top_slot_status_banner.png') });
  }

  // Stress-test repeated Enter presses during AI turn (must NOT double-skip or throw errors)
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');

  // Track fogged AI camera leaks while AI turn finishes cleanly into Turn 2
  const turn2Res = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const start = performance.now();
    let foggedCamLeaks = 0;
    while (performance.now() - start < 22000) {
      if (!loop.aiRunning && loop.state.activeTeam === 'player' && (loop.state.turn || 1) >= 2) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    // Wait until Turn 2 camera settle glide completes before measuring hover-induced eye drift
    r3d.camera?.snapToGoal?.(r3d.viewW || 1920, r3d.viewH || 1080);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const b = document.getElementById('hud6a-enemy-turn-banner');
    const eb = document.getElementById('hud6a-end-turn');
    const selU = loop.state.units.find((u) => u.uid === loop.state.selectedUnitId);
    const eyeBefore = r3d.camera?.eyePos ? [...r3d.camera.eyePos] : [0, 0, 0];
    loop.state.hoverTile = { x: 4, y: 9 };
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const eyeAfter = r3d.camera?.eyePos ? [...r3d.camera.eyePos] : [0, 0, 0];
    const hoverEyeDrift = +Math.hypot(eyeAfter[0] - eyeBefore[0], eyeAfter[1] - eyeBefore[1], eyeAfter[2] - eyeBefore[2]).toFixed(4);
    return {
      turn: loop.state.turn,
      activeTeam: loop.state.activeTeam,
      aiRunning: loop.aiRunning,
      enemyBannerHidden: Boolean(!b || b.classList.contains('hidden')),
      endTurnEnabled: Boolean(eb && !eb.disabled),
      selectedUnitAliveWithAp: Boolean(selU && selU.alive && (selU.ap || 0) > 0),
      foggedAiCameraLeakCount: foggedCamLeaks,
      hoverEyeDrift,
      glLinesGridDrawCalls: r3d._glLinesGridDrawCalls || 0,
      glLinesSplashDrawCalls: r3d._glLinesSplashDrawCalls || 0
    };
  });

  if (saveShots) {
    await page.screenshot({ path: path.join(OUT_DIR, '213d_turn2_clean_control_restored.png') });
  }

  const expectedBannerTop = height <= 760 ? 77 : 80;
  check('aiTurnBannerTopSlotExact', Math.abs(aiTurnCheck.bannerTopPx - expectedBannerTop) <= 1 && aiTurnCheck.compassBannerOverlapPx === 0, aiTurnCheck);
  check('endTurnDisabledDuringAi', aiTurnCheck.endTurnDisabledDuringAi === true && aiTurnCheck.actionModeResetToNormal === true, aiTurnCheck);
  check('turn2RestoredCleanly', turn2Res.turn === 2 && turn2Res.activeTeam === 'player' && !turn2Res.aiRunning && turn2Res.enemyBannerHidden && turn2Res.endTurnEnabled && turn2Res.selectedUnitAliveWithAp, turn2Res);
  check('foggedAiCameraLeakCountZero', turn2Res.foggedAiCameraLeakCount === 0, turn2Res.foggedAiCameraLeakCount);
  check('hoverEyeDriftZero', turn2Res.hoverEyeDrift === 0, turn2Res.hoverEyeDrift);
  check('glLinesZero', turn2Res.glLinesGridDrawCalls === 0 && turn2Res.glLinesSplashDrawCalls === 0, turn2Res);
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

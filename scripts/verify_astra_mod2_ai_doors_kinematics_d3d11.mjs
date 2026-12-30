import assert from 'node:assert/strict';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('dist', async (page, refs, budget) => {
  const shot = (name) => page.screenshot({ path: `${refs}/mod2_${name}_d3d11.png` });
  const waitBanner = () => page.waitForFunction(() =>
    !L.uiState.turnBannerVisible &&
    document.querySelector('#hud6a-turn-banner')?.classList.contains('hidden')
  );
  await waitBanner();

  // ── 1. Baseline static draw budget (64), zero hover eye drift, 3D crater rim seating & +-0.52m tank bypass ──
  const baseline = await page.evaluate(async () => {
    const v = new URL(document.querySelector('script[type="module"]').src).search;
    window.__mod2Imports = {
      map: await import('/src/core/map.js' + v),
      units: await import('/src/core/units.js' + v),
      combat: await import('/src/core/combat.js' + v),
      ai: await import('/src/core/ai.js' + v),
      director: await import('/src/ui/tacticalDirector.js' + v),
      vis: await import('/src/view/visibility.js' + v)
    };
    L.renderer.alignCamera3DToFront(S, true);
    await __measureFrames(10);
    const eyeBeforeHover = [...R.camera.eyePos];
    window.__mod2EyeBeforeHover = eyeBeforeHover;
    return {
      fullStaticDrawCount: __staticDrawCount()
    };
  });

  await page.mouse.move(860, 580);
  await page.mouse.move(1180, 510, { steps: 15 });

  const stage1 = await page.evaluate(async () => {
    const hoverEyeDriftInitial = Math.hypot(
      ...R.camera.eyePos.map((val, i) => val - window.__mod2EyeBeforeHover[i])
    );

    const { map, units, combat, director } = window.__mod2Imports;
    const draw = R.render.bind(R);
    let clock = performance.now() / 1000;
    R.render = (s, ui) => draw(s, ui, 0, clock);
    window.stepScene = (n = 1, dt = 16) => {
      for (let k = 0; k < n; k++) {
        clock += dt / 1000;
        R.syncActiveToastCutaways?.(S, L.renderer.floatingTexts);
        draw(S, L.uiState, dt, clock);
      }
    };
    window.stepScene2DAnd3D = (n = 1, dt = 16) => {
      for (let k = 0; k < n; k++) {
        clock += dt / 1000;
        R.syncActiveToastCutaways?.(S, L.renderer.floatingTexts);
        draw(S, L.uiState, dt, clock);
        for (const ft of L.renderer.floatingTexts) {
          if (ft.delay > 0) ft.delay = Math.max(0, ft.delay - dt);
          else ft.elapsed += dt;
        }
        L.renderer.floatingTexts = L.renderer.floatingTexts.filter((ft) => ft.elapsed < ft.duration);
      }
    };
    window.restoreClock = () => { R.render = draw; };

    const savedSnap = JSON.parse(JSON.stringify({
      units: S.units.map((u) => ({ uid: u.uid, x: u.x, y: u.y, hp: u.hp, ap: u.ap, alive: u.alive, spotted: u.spotted, ewActive: u.ewActive, facingYaw: u.facingYaw, aimYaw: u.aimYaw }))
    }));

    // Verify crater rim seating for МН (mor), БПЛА (fpv_fiber), ШТ (ass), ПК (inf)
    const cr = R._cleanRoadsTelemetry.cratersWorld.find((c) => S.grid?.[c.gy]?.[c.gx]?.type === 'road') || R._cleanRoadsTelemetry.cratersWorld[0];
    const craterChecks = [];
    for (const tid of ['mor', 'fpv_fiber', 'ass', 'inf']) {
      const u = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === tid);
      const oldX = u.x, oldY = u.y;
      const occ = S.units.find((x) => x !== u && x.alive && x.x === cr.gx && x.y === cr.gy);
      if (occ) { occ.x = 0; occ.y = 13; }
      u.x = cr.gx;
      u.y = cr.gy;
      R._invalidateUnitWorldMatsEntry(u.uid);
      R._staticSlotCache?.delete?.(u.uid);
      stepScene(2, 16);
      if (tid === 'mor' || tid === 'fpv_fiber') {
        const meta = R._lastRenderedUnitMeta.get(u.uid);
        const dist = Math.hypot(meta.wx - cr.cx, meta.wz - cr.cz);
        craterChecks.push({ typeId: tid, dist: +dist.toFixed(3), rad: +cr.rad.toFixed(3) });
      } else {
        const sc = R._staticSlotCache?.get?.(u.uid);
        const cYaw = Math.cos(R._lastRenderedUnitMeta.get(u.uid)?.baseYaw || 0);
        const sYaw = Math.sin(R._lastRenderedUnitMeta.get(u.uid)?.baseYaw || 0);
        const m = R._lastRenderedUnitMeta.get(u.uid);
        let minSoldierDist = Infinity;
        const countS = tid === 'ass' ? 4 : 5;
        for (let si = 0; si < countS; si++) {
          const lx = sc?.offsets?.[si * 2] ?? 0;
          const lz = sc?.offsets?.[si * 2 + 1] ?? 0;
          const swx = m.wx + lx * cYaw + lz * sYaw;
          const swz = m.wz - lx * sYaw + lz * cYaw;
          minSoldierDist = Math.min(minSoldierDist, Math.hypot(swx - cr.cx, swz - cr.cz));
        }
        craterChecks.push({ typeId: tid, dist: +minSoldierDist.toFixed(3), rad: +cr.rad.toFixed(3) });
      }
      u.x = oldX;
      u.y = oldY;
      if (occ) { occ.x = cr.gx; occ.y = cr.gy; }
      R._invalidateUnitWorldMatsEntry(u.uid);
      R._staticSlotCache?.delete?.(u.uid);
    }

    // Verify +-0.52m friendly-vehicle lateral spline bypass for infantry passing an allied tank
    const ass = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'ass');
    const tnk = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'tnk');
    tnk.x = 6; tnk.y = 11;
    ass.x = 6; ass.y = 12;
    const bypassMarch = L.renderer.startUnitMarch(ass, [{ x: 6, y: 12 }, { x: 6, y: 11 }, { x: 6, y: 10 }], 'foot', S, { moveCamMode: 'hq' });
    const bypassPlan = bypassMarch?.plan || R._unitMarches.get(ass.uid)?.storyPlan;
    const maxLatBypassM = Math.max(0, ...(bypassPlan?.controlPoints || []).map((cp) => Math.hypot(cp.ox || 0, cp.oz || 0)));
    R._unitMarches.delete(ass.uid);

    // Verify shifted SE house portal (16,10 -> 16,9: ox=-0.87, oz=0.56) AND middle block portal (8,10 -> 8,9: ox=0.5, oz=0.52)
    const sePortal = map.getCellPortal(S, 16, 9, 16, 10);
    ass.x = 16; ass.y = 10;
    L.renderer.startUnitMarch(ass, [{ x: 16, y: 10 }, { x: 16, y: 9 }], 'foot', S, { moveCamMode: 'hq' });
    const seMarchPlan = R._unitMarches.get(ass.uid)?.storyPlan;
    const sePortalUsed = seMarchPlan?.portalsUsed?.[0] || null;
    R._unitMarches.delete(ass.uid);

    // Restore positions before staging Shot 1
    for (const s0 of savedSnap.units) {
      const u = S.units.find((x) => x.uid === s0.uid);
      if (u) Object.assign(u, s0);
    }

    // ── Stage Shot 1: Porch Door Entry (8,10 -> 8,9 shifted ox=+0.50m) + Auto-Cutaway + Interior Combat Toast ──
    const assEntry = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'ass');
    const assRoomShooter = S.units.filter((x) => x.alive && x.team === 'player' && x.typeId === 'ass')[1];
    const enemyGarrison = S.units.find((x) => x.alive && x.team === 'enemy' && (x.typeId === 'ass' || x.typeId === 'inf'));
    const placeClean = (u, gx, gy) => {
      const occ = S.units.find((v) => v !== u && v.alive && v.x === gx && v.y === gy);
      if (occ) { occ.x = 1; occ.y = gy >= 10 ? 12 : 2; }
      u.x = gx; u.y = gy; u.embarkedInId = null;
    };
    // 1) Room firefight inside front_center_low_3x2 ((8,8) -> (7,8)) AND porch entry into front_center_low_3x2 ((8,10) -> (8,9)) right in the center!
    placeClean(assRoomShooter, 8, 8);
    placeClean(enemyGarrison, 7, 8);
    enemyGarrison.spotted = true;
    S.fog.player[8][7] = 0;
    S.fog.player[8][8] = 0;

    placeClean(assEntry, 8, 10);
    S.fog.player[10][8] = 0;
    S.fog.player[9][8] = 0;
    const midPortal = map.getCellPortal(S, 8, 9, 8, 10);
    assEntry.x = 8; assEntry.y = 9;
    L.renderer.startUnitMarch(assEntry, [{ x: 8, y: 10 }, { x: 8, y: 9 }], 'foot', S, { moveCamMode: 'hq' });
    const entryMarch = R._unitMarches.get(assEntry.uid);
    const cutImmediateOnEntry = R.getBuildingCutRec(8, 9)?.currentCut;
    const midPortalUsed = entryMarch?.storyPlan?.portalsUsed?.[0] || null;

    // Step entry march across doorway crossing (dt=20ms <= 28ms cap, 42 steps -> fullU reaches ~0.84 right under concrete porch awning at wx=17.50, wz=19.52!)
    let minDoorPassErrM = Infinity;
    for (let k = 0; k < 42; k++) {
      stepScene2DAnd3D(1, 20);
      const sRec = R._unitMoveSettleMap.get(assEntry.uid);
      if (sRec && sRec.count > 0) {
        for (let si = 0; si < Math.min(4, sRec.count); si++) {
          const sp = sRec.poses[si];
          if (sp && Number.isFinite(sp.wx)) {
            minDoorPassErrM = Math.min(minDoorPassErrM, Math.hypot(sp.wx - (17.0 + midPortal.ox), sp.wz - (19.0 + midPortal.oz)));
          }
        }
      }
    }

    // Trigger real interior room combat at (8,8) -> (7,8) so cutaway opens BEFORE shot and holds 1.1s after -ОЗ toast!
    const prevEnemyHp = enemyGarrison.hp;
    const pv = combat.previewAttack(S, assRoomShooter, 7, 8, { weaponMode: 'mg' });
    if (!pv.valid) throw new Error('Interior preview invalid: ' + JSON.stringify(pv));
    R.setOverviewOpticalAnchor(17.0, 0.45, 18.8, {
      immediate: true,
      dist: 19.8,
      pitch: 0.74,
      yaw: 0,
      screenUpBias: 0.02,
      followUnitId: -1
    });
    S.selectedUnitId = assEntry.uid;
    S.pendingCombat = { attackerId: assRoomShooter.uid, defenderId: enemyGarrison.uid, tx: 7, ty: 8, preview: pv };
    L.confirmCombat();
    const cutBeforeImpact = R.getBuildingCutRec(7, 8)?.currentCut;
    stepScene2DAnd3D(14, 22);
    L.renderer.render(S, L.uiState);
    L.ui.updateHud(S, L.uiState);
    L.ui._clearTurnPhaseBanner?.(false);
    const toastActiveNow = L.renderer.floatingTexts.some((ft) => Math.round(ft.gx ?? ft.x) === 7 && Math.round(ft.gy ?? ft.y) === 8 && ft.kind === 'damage_hp');
    const cutDuringToast = R.getBuildingCutRec(7, 8)?.currentCut;

    return {
      hoverEyeDriftInitial,
      craterChecks,
      vehicleBypassCount: bypassPlan?.vehicleBypassCount || 0,
      maxLatBypassM: +maxLatBypassM.toFixed(3),
      sePortal,
      sePortalUsed,
      midPortal,
      midPortalUsed,
      cutImmediateOnEntry,
      minDoorPassErrM: +minDoorPassErrM.toFixed(3),
      prevEnemyHp,
      afterEnemyHp: enemyGarrison.hp,
      cutBeforeImpact,
      cutDuringToast,
      toastActiveNow,
      closedRoofInteriorHitsCount: R._closedRoofInteriorHitsCount || 0
    };
  });

  console.log('[mod2:stage1]', JSON.stringify(stage1));
  await shot('porch_door_entry_and_auto_cutaway');

  // Verify 1.1s post-toast hold and clean close after toast expires, then Stage Shot 2 (Tank Reverse Scoot + Mortar + REB)
  const stage2 = await page.evaluate(async () => {
    const { units, combat } = window.__mod2Imports;
    // Finish entry march and advance until -ОЗ toast finishes (re-sync 3D hold after screenshot rAF frames where R.render had dt=0)
    L._cancelAutoCycleTimer?.();
    S.selectedUnitId = null;
    let mGuard0 = 0;
    while (R._unitMarches.size > 0 && mGuard0++ < 120) stepScene2DAnd3D(1, 22);
    const targetCompId = R.getBuildingCutRec(7, 8)?.componentId;
    const remToasts = L.renderer.floatingTexts.filter(
      (ft) => R.getBuildingCutRec(Math.round(ft.gx ?? ft.x), Math.round(ft.gy ?? ft.y))?.componentId === targetCompId
    );
    const maxRemToastMs = remToasts.reduce((mx, ft) => Math.max(mx, Math.max(0, (ft.duration || 1350) - (ft.elapsed || 0)) + Math.max(0, ft.delay || 0)), 0);
    R._autoCutComponentHolds.set(targetCompId, maxRemToastMs + 1100);
    let guard = 0;
    while (
      L.renderer.floatingTexts.some((ft) => R.getBuildingCutRec(Math.round(ft.gx ?? ft.x), Math.round(ft.gy ?? ft.y))?.componentId === targetCompId) &&
      guard++ < 260
    ) {
      stepScene2DAnd3D(1, 22);
    }
    // +850 ms after toast completion: must STILL be cut (1.1s hold!)
    stepScene2DAnd3D(34, 25);
    const cutAt900msAfterToast = R.getBuildingCutRec(7, 8)?.currentCut;
    // +450 ms more (total 1.30s after toast completion): must close back cleanly to 0!
    stepScene2DAnd3D(18, 25);
    const cutAt1300msAfterToast = R.getBuildingCutRec(7, 8)?.currentCut;

    // ── Test 90° forward BTR turn smoothness (max frame hullYaw step <= 22°) ──
    const apc = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'apc');
    apc.x = 4; apc.y = 11; apc.facingYaw = 0;
    R._unitFacingYaw.set(apc.uid, 0);
    R._unitLastHullYaw.set(apc.uid, 0);
    L.renderer.startUnitMarch(apc, [{ x: 4, y: 11 }, { x: 6, y: 11 }, { x: 6, y: 10 }], 'wheeled', S, { moveCamMode: 'hq' });
    let maxApcTurnStepDeg = 0;
    let prevApcYaw = R._unitLastHullYaw.get(apc.uid);
    for (let f = 0; f < 130 && R._unitMarches.has(apc.uid); f++) {
      stepScene2DAnd3D(1, 18);
      const curY = R._unitLastHullYaw.get(apc.uid);
      const d = Math.abs(R._yawDelta(curY, prevApcYaw)) * (180 / Math.PI);
      if (d > maxApcTurnStepDeg) maxApcTurnStepDeg = d;
      prevApcYaw = curY;
    }

    // ── Stage Shot 2: Tank Shoot-and-Scoot Reverse Gear + Active Mortar 82mm Flight + Deployed REB Dome ──
    const tnk = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'tnk');
    const ew = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'ew');
    const mor = S.units.find((x) => x.alive && x.team === 'player' && x.typeId === 'mor');
    const enemyTarget = S.units.find((x) => x.alive && x.team === 'enemy' && (x.typeId === 'apc' || x.typeId === 'tnk' || x.typeId === 'inf'));
    const enemyMorTarget = S.units.find((x) => x.alive && x.team === 'enemy' && x !== enemyTarget);

    const place = (u, gx, gy) => {
      const occ = S.units.find((v) => v !== u && v.alive && v.x === gx && v.y === gy);
      if (occ) { occ.x = 1; occ.y = gy >= 10 ? 13 : 1; }
      u.x = gx; u.y = gy; u.embarkedInId = null;
    };

    place(ew, 8, 11);
    if (!ew.ewActive) {
      ew.ap = Math.max(2, ew.ap || 2);
      ew.acted = false;
      combat.activateEw(S, ew);
    }
    place(mor, 7, 12);
    mor.ap = 3; mor.combatApSpent = 0; mor.acted = false; mor.attacked = false; mor.ammo = Math.max(2, mor.ammo || 2);

    place(enemyTarget, 6, 6);
    enemyTarget.spotted = true;
    S.fog.player[6][6] = 0;

    place(enemyMorTarget, 9, 8);
    enemyMorTarget.spotted = true;
    S.fog.player[8][9] = 0;

    place(tnk, 6, 10);
    tnk.ap = 4; tnk.moveApSpent = 0; tnk.combatApSpent = 0; tnk.acted = false; tnk.attacked = false;
    const northYaw = Math.PI * 0.5;
    tnk.facingYaw = northYaw;
    tnk.aimYaw = northYaw;
    R._unitFacingYaw.set(tnk.uid, northYaw);
    R._unitLastHullYaw.set(tnk.uid, northYaw);
    R._unitAimYaw.set(tnk.uid, northYaw);

    R.setOverviewOpticalAnchor(15.0, 0.45, 20.8, {
      immediate: true,
      dist: 22.8,
      pitch: 0.73,
      yaw: 0,
      screenUpBias: 0.02,
      followUnitId: -1
    });

    // 1) Tank fires North at (6,6), then immediately reverses 1 cell South (6,10 -> 6,11) in Reverse Gear!
    const tnkPv = combat.previewAttack(S, tnk, 6, 6);
    if (tnkPv.valid) {
      S.pendingCombat = { attackerId: tnk.uid, defenderId: enemyTarget.uid, tx: 6, ty: 6, preview: tnkPv };
      L.confirmCombat();
      stepScene2DAnd3D(16, 20);
    }
    tnk.ap = Math.max(2, tnk.ap || 2);
    tnk.moveApSpent = 0;
    const revMove = units.UnitManager.moveUnit(S, tnk, 6, 11, [{ x: 6, y: 10 }, { x: 6, y: 11 }]);
    L.renderer.startUnitMarch(tnk, revMove.path, 'tracked', S, { moveCamMode: 'hq', reverseGear: revMove.reverseGear });

    // 2) Mortar launches 82mm bomb toward (9,8) while Tank is backing up in Reverse Gear & REB dome is active!
    const morPv = combat.previewAttack(S, mor, 9, 8);
    if (!morPv.valid) throw new Error('Mortar preview invalid: ' + JSON.stringify(morPv));
    S.pendingCombat = { attackerId: mor.uid, defenderId: enemyMorTarget.uid, tx: 9, ty: 8, preview: morPv };
    L.confirmCombat();

    let maxTankRevHullDeviationDeg = 0;
    let maxTankRevAimDeviationDeg = 0;
    let maxTankFrameYawStepDeg = 0;
    let prevTankHull = R._unitLastHullYaw.get(tnk.uid);
    for (let f = 0; f < 16; f++) {
      stepScene2DAnd3D(1, 20);
      const curHull = R._unitLastHullYaw.get(tnk.uid);
      const ori = R._unitWorldOrientation.get(tnk.uid);
      const devHull = Math.abs(R._yawDelta(curHull, northYaw)) * (180 / Math.PI);
      const devAim = ori ? Math.abs(R._yawDelta(ori.muzzleYaw, northYaw)) * (180 / Math.PI) : 0;
      const stepD = Math.abs(R._yawDelta(curHull, prevTankHull)) * (180 / Math.PI);
      maxTankRevHullDeviationDeg = Math.max(maxTankRevHullDeviationDeg, devHull);
      maxTankRevAimDeviationDeg = Math.max(maxTankRevAimDeviationDeg, devAim);
      maxTankFrameYawStepDeg = Math.max(maxTankFrameYawStepDeg, stepD);
      prevTankHull = curHull;
    }
    S.selectedUnitId = tnk.uid;
    L.renderer.render(S, L.uiState);
    L.ui.updateHud(S, L.uiState);
    return {
      cutAt900msAfterToast,
      cutAt1300msAfterToast,
      maxApcTurnStepDeg: +maxApcTurnStepDeg.toFixed(3),
      reverseGearTriggered: Boolean(revMove.reverseGear),
      ewActive: Boolean(ew.ewActive),
      mortarInFlight: Boolean(R._lastMortarFlightTelemetry?.tracerVisible),
      maxTankRevHullDeviationDeg: +maxTankRevHullDeviationDeg.toFixed(3),
      maxTankRevAimDeviationDeg: +maxTankRevAimDeviationDeg.toFixed(3),
      maxTankFrameYawStepDeg: +maxTankFrameYawStepDeg.toFixed(3)
    };
  });

  console.log('[mod2:stage2]', JSON.stringify(stage2));
  await shot('tank_reverse_scoot_and_active_mortar_reb');

  // Finish reverse settle & verify hoverEyeDrift === 0 after stop, then run 4-Round Tactical Survival + Centered Camera Gate!
  const stage3 = await page.evaluate(async () => {
    let settleGuard = 0;
    while ((R._unitMarches.size > 0 || R._fx3d.some((f) => f && f.contactSync && !f.contactFired)) && settleGuard++ < 120) {
      stepScene2DAnd3D(2, 22);
    }
    R.storyMoveCam?.cancel?.();
    S.selectedUnitId = null;
    R.setOverviewOpticalAnchor(15.0, 0.45, 20.8, {
      immediate: true,
      dist: 22.8,
      pitch: 0.73,
      yaw: 0,
      screenUpBias: 0.02,
      followUnitId: -1
    });
    restoreClock();
    await __measureFrames(4);
    window.__eyeAfterStop = [...R.camera.eyePos];
    return { settled: true };
  });
  void stage3;
  await page.mouse.move(940, 540);
  await page.mouse.move(1110, 470, { steps: 10 });

  const stage4 = await page.evaluate(async () => {
    const hoverEyeDriftAfterStop = Math.hypot(
      ...R.camera.eyePos.map((val, i) => val - window.__eyeAfterStop[i])
    );

    const { units, combat, ai, director, vis, map } = window.__mod2Imports;
    // Start a clean 20-turn Bakhmut match (seed 23366) to execute 4 full rounds of commander play + centered camera audit!
    L.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      rngSeed: 23366,
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    S = window.S = L.state;
    R = window.R = L.renderer.renderer3d;
    S.scenario = {
      ...S.scenario,
      victoryCondition: { ...S.scenario.victoryCondition, maxTurns: 20 }
    };
    L.ui._clearTurnPhaseBanner?.(false);
    L.uiState.turnBannerVisible = false;
    document.querySelector('#hud6a-turn-banner')?.classList.add('hidden');
    L.ui.updateHud(S, L.uiState);
    L.ui._clearTurnPhaseBanner?.(false);

    const hold1x = director.computeAutoBattlePostStrikeHoldMs(1);
    const hold2x = director.computeAutoBattlePostStrikeHoldMs(2);
    const hold4x = director.computeAutoBattlePostStrikeHoldMs(4);

    // Deterministic fast scene stepping across 4 complete rounds (Player Hard + Enemy Medium)
    const draw = R.render.bind(R);
    let clock = performance.now() / 1000;
    R.render = (s, ui) => draw(s, ui, 0, clock);
    const tickFrames = (n = 4, dt = 22) => {
      for (let k = 0; k < n; k++) {
        clock += dt / 1000;
        R.syncActiveToastCutaways?.(S, L.renderer.floatingTexts);
        draw(S, L.uiState, dt, clock);
        for (const ft of L.renderer.floatingTexts) {
          if (ft.delay > 0) ft.delay = Math.max(0, ft.delay - dt);
          else ft.elapsed += dt;
        }
        L.renderer.floatingTexts = L.renderer.floatingTexts.filter((ft) => ft.elapsed < ft.duration);
      }
    };

    const projectNorm = (gx, gy) => {
      const sp = R.projectTileToScreen(S, gx, gy, 0.35);
      if (!sp || !sp.visible) return null;
      return { xn: sp.x / (R.viewW || 1920), yn: sp.y / (R.viewH || 1080), px: sp.x, py: sp.y };
    };

    const strikeScreenY = [];
    const strikeSamples = [];
    let skippedColdRearMoves = 0;
    let mortarShots4Rounds = 0;
    let rebStopTogglesCount = 0;
    let portalMoves4Rounds = 0;
    let reverseMoves4Rounds = 0;
    let capturedRound4StrikeFrame = false;

    for (let round = 1; round <= 4 && !S.over; round++) {
      S.turn = round;
      for (const team of ['player', 'enemy']) {
        if (S.over) break;
        const isBlue = team === 'player';
        S.activeTeam = team;
        L.uiState.aiRunning = !isBlue;
        if (round !== 1 || !isBlue) {
          units.startTeamTurn(S, team);
        }
        L.ui._clearTurnPhaseBanner?.(false);
        L.uiState.turnBannerVisible = false;
        document.querySelector('#hud6a-turn-banner')?.classList.add('hidden');
        combat.checkVictory(S);

        let ewActCountThisTurn = 0;
        for (let step = 0; step < 64 && !S.over; step++) {
          const order = ai.planNextTeamAction(S, team, {
            difficulty: isBlue ? 'hard' : S.aiDifficulty,
            allowSatellite: isBlue,
            doctrine: isBlue ? 'assault' : 'balanced'
          });
          if (!order) break;
          const u = S.units.find((v) => v.uid === order.unitId);
          if (u?.typeId === 'ew') {
            if (++ewActCountThisTurn > 1 || (u.ewActive && (order.ability === 'ew' || order.activateEw))) {
              rebStopTogglesCount++;
            }
          }

          const isVisibleAction = isBlue ||
            (u && vis.visibleToPlayer(S, u, u.x, u.y)) ||
            (order.toX != null && order.toY != null && S.units.some((p) => p.alive && p.team === 'player' && p.x === order.toX && p.y === order.toY));

          const zb = R.getOverviewZoomBounds(S);
          const camPlan = isVisibleAction
            ? director.planAutoBattleCameraFrame(S, order, {
                speed: 1,
                curDist: R.camera.goalDistance || 22.4,
                minDist: zb.minDist,
                maxDist: zb.maxDist,
                projectNorm
              })
            : { skipCamera: true, isStrike: false, reason: 'hidden_enemy' };

          if (isBlue && camPlan.skipCamera && camPlan.reason === 'cold_1tile_shift') {
            skippedColdRearMoves++;
          }
          if (!camPlan.skipCamera) {
            R.camera.userCameraDistance = camPlan.dist;
            R.camera.goalDistance = camPlan.dist;
            L._focusOverviewOnTileOptical(S, camPlan.focusGx, camPlan.focusGy, false, 0.45, camPlan.screenUpBias, 320, -1);
            for (let cf = 0; cf < 34; cf++) {
              tickFrames(1, 22);
              if (camPlan.isStrike) {
                const ptCheck = projectNorm(camPlan.targetGx, camPlan.targetGy);
                if (ptCheck && ptCheck.xn >= 0.24 && ptCheck.xn <= 0.76 && ptCheck.yn >= 0.25 && ptCheck.yn <= 0.73) break;
              } else if (cf >= 12) {
                break;
              }
            }
          }

          if (isBlue && order.type === 'satellite') {
            L.triggerSectorSatellitePulse(order);
            tickFrames(10, 24);
            continue;
          }

          const act = ai.applyTeamAction(S, team, order);
          if (!act) break;
          if (act.type === 'fire' && u?.typeId === 'mor') mortarShots4Rounds++;
          if (act.reverseGear) reverseMoves4Rounds++;
          const path = act.path || act.result?.path;
          if (Array.isArray(path) && path.length >= 2) {
            for (let pi = 1; pi < path.length; pi++) {
              if (!S.grid[path[pi - 1].y][path[pi - 1].x].buildingId && S.grid[path[pi].y][path[pi].x].buildingId) {
                portalMoves4Rounds++;
              }
            }
            if (isVisibleAction && u) {
              L.renderer.startUnitMarch(u, path, u.typeId === 'tnk' ? 'tracked' : u.typeId === 'apc' || u.typeId === 'ew' || u.typeId === 'supply_truck' ? 'wheeled' : (['fpv', 'fpv_fiber', 'rec'].includes(u.typeId) ? 'uav_crew' : 'foot'), S, {
                moveCamMode: 'hq',
                reverseGear: Boolean(act.reverseGear)
              });
              tickFrames(18, 24);
            }
          }

          if (act.type === 'fire' && isVisibleAction) {
            if (act.events?.length) {
              L._enrichDamageEvents(act.events, u, S.units.find((x) => x.x === act.toX && x.y === act.toY));
              L.renderer.spawnCombatEvents(act.events, S.lang);
            }
            tickFrames(10, 22);
            const pt = projectNorm(act.toX, act.toY);
            if (pt) {
              strikeScreenY.push(Math.round(pt.py));
              strikeSamples.push({
                round,
                team,
                attacker: u?.typeId,
                toX: act.toX,
                toY: act.toY,
                xNorm: +pt.xn.toFixed(4),
                yNorm: +pt.yn.toFixed(4),
                yPx: Math.round(pt.py)
              });
              if (round === 4 && isBlue && !capturedRound4StrikeFrame) {
                capturedRound4StrikeFrame = true;
                S.selectedUnitId = u?.uid ?? null;
                R.storyMoveCam?.cancel?.();
                document.getElementById('story-cam-pill')?.classList.add('hidden');
                L.uiState.autoBattleActive = true;
                L.uiState.autobattleMode = 'overview';
                L.uiState.autoBattleStatus = 'БАЛАНС · РАУНД 4 · ОГОНЬ';
                L.ui.updateHud(S, L.uiState);
                L.ui._clearTurnPhaseBanner?.(false);
                L.uiState.turnBannerVisible = false;
                document.querySelector('#hud6a-turn-banner')?.classList.add('hidden');
                L.renderer.render(S, L.uiState);
                window.__readyForRound4Shot = true;
              }
            }
            tickFrames(14, 24);
          }
        }
        if (round === 4 && isBlue && capturedRound4StrikeFrame) {
          // Pause right at Round 4 player strike frame so outer Playwright takes the clean Turn 4 screenshot!
          break;
        }
        units.endTeamTurn(S, team);
        combat.checkVictory(S);
      }
      if (round === 4 && capturedRound4StrikeFrame) break;
    }

    if (!capturedRound4StrikeFrame) {
      // Ensure Round 4 HUD & centered frame are rendered even if Round 4 had pure maneuver before enemy turn
      S.turn = 4;
      S.activeTeam = 'player';
      L.uiState.aiRunning = false;
      const visE = S.units.find((e) => e.alive && e.team === 'enemy' && vis.visibleToPlayer(S, e));
      const pShooter = S.units.find((p) => p.alive && p.team === 'player' && p.typeId !== 'hq_bunker');
      if (visE && pShooter) {
        const fp = director.planAutoBattleCameraFrame(S, {
          type: 'attack',
          unitId: pShooter.uid,
          fromX: pShooter.x,
          fromY: pShooter.y,
          toX: visE.x,
          toY: visE.y
        }, { speed: 1, curDist: 22.4, minDist: 21.6, maxDist: 30.8, projectNorm });
        R.camera.userCameraDistance = fp.dist;
        R.camera.goalDistance = fp.dist;
        L._focusOverviewOnTileOptical(S, fp.focusGx, fp.focusGy, true, 0.45, fp.screenUpBias, 0, -1);
      }
      tickFrames(6, 20);
      L.renderer.render(S, L.uiState);
      L.ui.updateHud(S, L.uiState);
    }

    const playerRoster = S.units.filter((u) => u.team === 'player' && u.typeId !== 'hq_bunker');
    const playerLossesRound4 = playerRoster.filter((u) => !u.alive).length;

    return {
      hoverEyeDriftAfterStop,
      hold1x,
      hold2x,
      hold4x,
      skippedColdRearMoves,
      mortarShots4Rounds,
      rebStopTogglesCount,
      portalMoves4Rounds,
      reverseMoves4Rounds,
      playerAliveRound4: playerRoster.length - playerLossesRound4,
      playerLossesRound4,
      strikeSamplesCount: strikeSamples.length,
      minStrikeY: strikeScreenY.length ? Math.min(...strikeScreenY) : null,
      maxStrikeY: strikeScreenY.length ? Math.max(...strikeScreenY) : null,
      strikeSamples: strikeSamples.slice(0, 12),
      maxHullYawStepDeg: R._maxHullYawStepDeg || 0,
      reverseHullFlipCount: R._reverseHullFlipCount || 0,
      closedRoofInteriorHitsCount: R._closedRoofInteriorHitsCount || 0
    };
  });

  console.log('[mod2:stage4]', JSON.stringify(stage4));
  await shot('turn4_tactical_survival_centered_cam');

  // ── Final Strict FoW Check (3D + Minimap), Static Draw Budget (64) & 110-Frame Live rAF Perf ──
  const finalAudit = await page.evaluate(async () => {
    const { map } = window.__mod2Imports;
    const { UNIT_TYPES } = await import('/src/core/config.js' + new URL(document.querySelector('script[type="module"]').src).search);
    restoreClock?.();
    L.uiState.autoBattleActive = false;
    L.uiState.aiRunning = false;
    S.activeTeam = 'player';
    S.selectedUnitId = null;
    S.highlights.move = [];
    S.highlights.attack = [];
    L.renderer.floatingTexts.length = 0;
    R.resetBuildingCutawayImmediate();
    R._unitMarches.clear();
    R._fx3d.length = 0;

    // Force strict FoW check: mark unobserved enemies spotted=true with fog=1 or stale clear cell without live observer
    const allies = S.units.filter((v) => v.team === 'player' && v.alive && v.hp > 0 && v.embarkedInId == null);
    const enemies = S.units.filter((u) => u.alive && u.team === 'enemy' && u.embarkedInId == null);
    let hiddenCount = 0;
    for (const e of enemies) {
      const observed = allies.some((v) =>
        Math.max(Math.abs(v.x - e.x), Math.abs(v.y - e.y)) <= (v.vision ?? UNIT_TYPES[v.typeId].vision) &&
        map.hasLos(S, v.x, v.y, e.x, e.y)
      );
      if (!observed) {
        hiddenCount++;
        e.spotted = false;
        S.fog.player[e.y][e.x] = 1;
      }
    }
    if (hiddenCount === 0 && enemies.length > 0) {
      const e0 = enemies[0];
      e0.x = 1; e0.y = 0; e0.spotted = false;
      S.fog.player[0][1] = 1;
      hiddenCount = 1;
    }

    L.renderer.alignCamera3DToFront(S, true);
    await __measureFrames(10);
    L.ui.syncHud6aMinimap(S, L.uiState, R);
    const hiddenEnemies = enemies.filter((e) => S.fog.player[e.y][e.x] === 1 && !e.spotted);
    const unspottedRenderedEnemies3DCount = hiddenEnemies.filter((e) => R._lastRenderedUnitMeta.has(e.uid)).length;
    const visibleEnemiesCount = enemies.length - hiddenEnemies.length;
    const minimapStats = L.ui._lastMinimapStats;
    const unspottedMinimapEnemyDotsCount = Math.max(0, (minimapStats?.visibleEnemyDotsDrawn || 0) - visibleEnemiesCount);
    const fusedVboStats = R.getFusedUnitVboStats();
    // Verify static draw budget on clean undamaged battlefield (64) without dynamic HE facade breach VBOs
    L.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      rngSeed: 23366,
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    S = window.S = L.state;
    R = window.R = L.renderer.renderer3d;
    L.renderer.alignCamera3DToFront(S, true);
    await __measureFrames(6);
    const staticDrawCountFinal = __staticDrawCount();
    const perf = await __measureFrames(110);

    return {
      hiddenEnemiesChecked: hiddenEnemies.length,
      unspottedRenderedEnemies3DCount,
      unspottedMinimapEnemyDotsCount,
      staticDrawCountFinal,
      fusedVboLeaked: fusedVboStats.leaked,
      perf
    };
  });

  console.log('[mod2:final]', JSON.stringify(finalAudit));

  // ── Assertions ──
  assert.equal(baseline.fullStaticDrawCount, 64);
  assert.equal(budget.staticDrawCount, 64);
  assert.equal(finalAudit.staticDrawCountFinal, 64);
  assert.equal(stage1.hoverEyeDriftInitial, 0);
  assert.equal(stage4.hoverEyeDriftAfterStop, 0);

  // 1. Portals & lateral tank bypass & crater rim seating
  assert.ok(stage1.midPortal && stage1.midPortalUsed && Math.abs(stage1.midPortalUsed.ox - 0.5) < 1e-4);
  assert.ok(stage1.sePortal && stage1.sePortalUsed && Math.abs(stage1.sePortalUsed.ox - (-0.87)) < 1e-4);
  assert.ok(stage1.minDoorPassErrM <= 0.34, `Expected soldier pass through porch door <= 0.34m, got ${stage1.minDoorPassErrM}`);
  assert.ok(stage1.vehicleBypassCount >= 1 && stage1.maxLatBypassM >= 0.48, `Expected +-0.52m bypass, got ${stage1.maxLatBypassM}`);
  for (const cc of stage1.craterChecks) {
    assert.ok(cc.dist >= cc.rad * 0.88, `Crew ${cc.typeId} too close to crater center: ${JSON.stringify(cc)}`);
  }

  // 2. Auto-cutaway before contact & 1.1s hold after -ОЗ toast
  assert.equal(stage1.cutImmediateOnEntry, 1);
  assert.equal(stage1.cutBeforeImpact, 1);
  assert.equal(stage1.cutDuringToast, 1);
  assert.equal(stage1.closedRoofInteriorHitsCount, 0);
  assert.equal(stage2.cutAt900msAfterToast, 1);
  assert.equal(stage2.cutAt1300msAfterToast, 0);
  assert.equal(stage4.closedRoofInteriorHitsCount, 0);

  // 3. Reverse gear without 180° flip & smooth hullYaw turns (<= 22° per frame)
  assert.equal(stage2.reverseGearTriggered, true);
  assert.equal(stage2.ewActive, true);
  assert.equal(stage2.mortarInFlight, true);
  assert.ok(stage2.maxTankRevHullDeviationDeg <= 20, `Tank flipped hull during reverse: ${stage2.maxTankRevHullDeviationDeg}°`);
  assert.ok(stage2.maxTankRevAimDeviationDeg <= 25, `Tank lost turret aim sector during reverse: ${stage2.maxTankRevAimDeviationDeg}°`);
  assert.ok(stage2.maxApcTurnStepDeg <= 22, `APC turn step exceeded 22°: ${stage2.maxApcTurnStepDeg}°`);
  assert.ok(stage2.maxTankFrameYawStepDeg <= 22, `Tank frame yaw step exceeded 22°: ${stage2.maxTankFrameYawStepDeg}°`);
  assert.ok(stage4.maxHullYawStepDeg <= 22, `4-round max hullYaw step exceeded 22°: ${stage4.maxHullYawStepDeg}°`);
  assert.equal(stage4.reverseHullFlipCount, 0);

  // 4. Centered AutoBattle camera & 740..850 ms post-explosion hold (scaled 2x/4x, min 260 ms) & 4-round survival
  assert.ok(stage4.hold1x >= 740 && stage4.hold1x <= 850, `1x hold out of 740..850ms: ${stage4.hold1x}`);
  assert.ok(stage4.hold2x >= 260 && stage4.hold2x <= 430, `2x hold unexpected: ${stage4.hold2x}`);
  assert.equal(stage4.hold4x, 260);
  assert.equal(stage4.rebStopTogglesCount, 0);
  assert.ok(stage4.mortarShots4Rounds >= 1, `Expected active mortar fire in 4 rounds, got ${stage4.mortarShots4Rounds}`);
  assert.ok(stage4.playerLossesRound4 <= 3, `Expected <= 3 losses by Round 4, got ${stage4.playerLossesRound4}`);
  assert.ok(stage4.strikeSamplesCount >= 2, `Expected >= 2 visible strikes sampled, got ${stage4.strikeSamplesCount}`);
  for (const s of stage4.strikeSamples) {
    assert.ok(
      s.yPx >= Math.round(0.22 * 1080) && s.yPx <= Math.round(0.76 * 1080),
      `Strike target outside y:[0.22..0.76]*1080: ${JSON.stringify(s)}`
    );
  }

  // 5. Strict FoW & Performance
  assert.ok(finalAudit.hiddenEnemiesChecked >= 1);
  assert.equal(finalAudit.unspottedRenderedEnemies3DCount, 0);
  assert.equal(finalAudit.unspottedMinimapEnemyDotsCount, 0);
  assert.equal(finalAudit.fusedVboLeaked, 0);
  assert.ok(finalAudit.perf.p95FrameMs <= 16.8, `p95FrameMs ${finalAudit.perf.p95FrameMs} > 16.8ms`);
});

console.log('[astra-mod2] PASS');

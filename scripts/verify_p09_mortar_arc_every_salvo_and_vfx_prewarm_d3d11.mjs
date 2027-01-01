import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p09');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p09_01_mortar_launch_muzzle_blast_and_climb_d3d11.png',
  'p09_02_mortar_steep_arc_apex_over_bakhmut_blocks_d3d11.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(40, 20);

  const shot = async (idx) => {
    const filePath = path.join(outDir, shotNames[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) COLD-START PRE-WARM AUDIT & VERY FIRST RPG-7 SHOT + BASELINE p95FrameMs
  // ═══════════════════════════════════════════════════════════════════════════
  const coldStartAudit = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    const requiredPrewarmKeys = [
      'prim:pg7v_rocket',
      'prim:rpg7_tube',
      'prim:mortar82_bomb',
      'prim:arta152_shell',
      'prim:cruise_missile_3d',
      'prim:fpv_mini',
      'prim:fpv_fiber_flight',
      'prim:lowpoly_grenade',
      'ov:flightFiber',
      'ov:mortarArc'
    ];
    const missingPrewarmKeys = requiredPrewarmKeys.filter((k) => !R.cache._map.has(k));
    const prewarmDurationMs = R._perfStartup?.heavyOrdnancePrewarmMs ?? null;

    // Measure clean steady-state 60 Hz p95FrameMs
    const p95FrameMs = await frames(120);

    // Save pristine initial units snapshot BEFORE any shot is fired
    window.__initUnitsSnapP09 = JSON.parse(JSON.stringify(S.units));
    window.__initFogSnapP09 = JSON.parse(JSON.stringify(S.fog));

    // Fire the VERY FIRST cold-start RPG-7 shot in this fresh match and measure exact render frame cost!
    const sht1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enemyVeh = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'tnk' || u.typeId === 'inf'));
    sht1.x = 6; sht1.y = 10;
    enemyVeh.x = 6; enemyVeh.y = 8;
    enemyVeh.spotted = true;
    S.fog.player[8][6] = 0;
    R._unitWorldMatsCache?.delete?.(sht1.uid);
    R._unitWorldMatsCache?.delete?.(enemyVeh.uid);
    focusCell(6, 9, 18);
    select(sht1);
    await frames(10);

    L.setAssaultWeaponMode('rpg');
    S.pendingCombat = {
      attackerId: sht1.uid,
      defenderId: enemyVeh.uid,
      tx: enemyVeh.x,
      ty: enemyVeh.y
    };
    let coldFirstRpgRenderMs = null;
    const coldRpgBreakdown = { shadowMs: 0, fx3dMs: 0, vfxMs: 0, postMs: 0 };
    const origRenderRpg = R.render;
    const origShadow = R._drawShadowPass;
    const origFx3D = R._renderFx3D;
    const origPost = R._runPostProcess;
    const origVfxUpd = R.vfx.updateAndRender;
    R._drawShadowPass = function () {
      const t = performance.now();
      const r = origShadow.apply(this, arguments);
      if (coldFirstRpgRenderMs === null) coldRpgBreakdown.shadowMs += +(performance.now() - t).toFixed(2);
      return r;
    };
    R._renderFx3D = function () {
      const t = performance.now();
      const r = origFx3D.apply(this, arguments);
      if (coldFirstRpgRenderMs === null) coldRpgBreakdown.fx3dMs += +(performance.now() - t).toFixed(2);
      return r;
    };
    R.vfx.updateAndRender = function () {
      const t = performance.now();
      const r = origVfxUpd.apply(this, arguments);
      if (coldFirstRpgRenderMs === null) coldRpgBreakdown.vfxMs += +(performance.now() - t).toFixed(2);
      return r;
    };
    R._runPostProcess = function () {
      const t = performance.now();
      const r = origPost.apply(this, arguments);
      if (coldFirstRpgRenderMs === null) coldRpgBreakdown.postMs += +(performance.now() - t).toFixed(2);
      return r;
    };
    R.render = function () {
      const t0 = performance.now();
      const res = origRenderRpg.apply(this, arguments);
      if (coldFirstRpgRenderMs === null) {
        coldFirstRpgRenderMs = +(performance.now() - t0).toFixed(2);
      }
      return res;
    };
    try {
      L.confirmCombat();
      await frames(3);
    } finally {
      R.render = origRenderRpg;
      R._drawShadowPass = origShadow;
      R._renderFx3D = origFx3D;
      R._runPostProcess = origPost;
      R.vfx.updateAndRender = origVfxUpd;
    }
    await frames(42);

    return {
      gpu,
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      prewarmDurationMs,
      missingPrewarmKeys,
      p95FrameMs,
      coldFirstRpgRenderMs,
      coldRpgBreakdown
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) 6 CONSECUTIVE MORTAR SALVOS (МН-1 & МН-2 BACK-TO-BACK IN AUTOBATTLE ON 1x & 2x,
  //    AGAINST STREET TARGETS AND 5-STORY BUILDING GARRISONS) + 2 LIVE SCREENSHOTS
  // ═══════════════════════════════════════════════════════════════════════════
  await page.evaluate(() => {
    window.__p09CaptureStage = 'none'; // 'launch' -> 'captured_launch' -> 'apex' -> 'done'
  });

  let shot1Path = null;
  let shot2Path = null;
  await page.exposeFunction('__p09TakeShot', async (idx) => {
    const p = await shot(idx);
    if (idx === 0) shot1Path = p;
    else if (idx === 1) shot2Path = p;
    return p;
  });

  const salvoAudit = await page.evaluate(async () => {
    const gl = R.gl;
    const origRender = R.render;
    const origBind = R._bindPbrAttribs;
    const origDrawArrays = gl.drawArrays;
    const origPlayOrder = L._playCommanderOrder.bind(L);
    const origDetonateMortar = R._detonateMortarShellContact.bind(R);

    const salvos = [];
    let currentSalvo = null;
    let currentBoundBuf = null;
    let frameDrewMortarBomb = false;
    let frameDrewMortarArc = false;
    let coldFirstMortarRenderMs = null;

    R._bindPbrAttribs = function (shader, buf) {
      currentBoundBuf = buf;
      return origBind.apply(this, arguments);
    };
    gl.drawArrays = function (mode, first, count) {
      if (count > 0 && currentBoundBuf) {
        if (currentBoundBuf === R.cache._map.get('prim:mortar82_bomb')) {
          frameDrewMortarBomb = true;
        }
        if (currentBoundBuf === R.cache._map.get('ov:mortarArc')) {
          frameDrewMortarArc = true;
        }
      }
      return origDrawArrays.apply(gl, arguments);
    };

    L._playCommanderOrder = function (st, order, camPlan) {
      const ordU = order?.unitId != null ? st.units.find((u) => u && u.uid === order.unitId) : null;
      const isMorAttack = Boolean(order?.type === 'attack' && ordU && (ordU.typeId === 'mor' || ordU.typeId === 'mortar'));
      if (isMorAttack) {
        const tgtU = (order.targetId != null ? st.units.find((u) => u && u.uid === order.targetId) : null) ||
          st.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === order.toX && u.y === order.toY);
        const tgtTile = st.grid?.[order.toY]?.[order.toX];
        const isBuildingGarrison = Boolean(tgtTile && (tgtTile.type === 'building' || tgtTile.type === 'urban_block'));
        currentSalvo = {
          salvoIndex: salvos.length + 1,
          speed: L._autoBattle?.speed || 1,
          attackerUid: ordU.uid,
          attackerCallsign: ordU.uid === 11 ? 'МН-1' : 'МН-2',
          from: [ordU.x, ordU.y],
          to: [order.toX, order.toY],
          targetKind: isBuildingGarrison ? '5f_building_garrison' : 'street_target',
          targetUnitId: tgtU?.uid ?? null,
          preShotTargetHp: tgtU?.hp ?? null,
          stepStartedAtMs: performance.now(),
          firstBombFrameAtMs: null,
          startDelayMs: null,
          muzzleBurstCountAtStart: R.vfx?._mortarMuzzleBurstsCount || 0,
          muzzleBurstSpawned: false,
          consecutiveVisibleFrames: 0,
          currentStreak: 0,
          totalBombAndArcFrames: 0,
          inViewportFrames: 0,
          maxArcVertexAlpha: 0,
          observedPeakWy: 0,
          prematureDamageBeforeContact: false,
          prematureDetonationBeforeApex: false,
          detonatedAtEndOfArc: false,
          damageAppliedOnContactFrame: false,
          targetBuildingCutawayOnContact: !isBuildingGarrison,
          finalProgressAtDetonation: 0
        };
        salvos.push(currentSalvo);
      }
      return origPlayOrder(st, order, camPlan);
    };

    R._detonateMortarShellContact = function (st, fx) {
      if (currentSalvo && fx?.isMortarShell) {
        const prog = fx.duration > 0 ? (fx.elapsed / fx.duration) : 1;
        currentSalvo.finalProgressAtDetonation = +prog.toFixed(3);
        if (prog < 0.92) {
          currentSalvo.prematureDetonationBeforeApex = true;
        } else {
          currentSalvo.detonatedAtEndOfArc = true;
        }
        const bRec = R.getBuildingCutRec(Math.round(fx.toX), Math.round(fx.toY));
        if (bRec && bRec.wantCut) {
          currentSalvo.targetBuildingCutawayOnContact = true;
        }
      }
      return origDetonateMortar(st, fx);
    };

    R.render = function (st, uiSt, dtMs, timeSec) {
      frameDrewMortarBomb = false;
      frameDrewMortarArc = false;
      currentBoundBuf = null;
      const liveMorFx = R._fx3d.find((f) => f && f.isMortarShell && !f.impactTriggered);
      const tRender0 = performance.now();
      const ret = origRender.call(R, st, uiSt, dtMs, timeSec);
      const renderCostMs = performance.now() - tRender0;

      if (currentSalvo) {
        if ((R.vfx?._mortarMuzzleBurstsCount || 0) > currentSalvo.muzzleBurstCountAtStart) {
          currentSalvo.muzzleBurstSpawned = true;
        }
        if (frameDrewMortarBomb && coldFirstMortarRenderMs === null) {
          coldFirstMortarRenderMs = +renderCostMs.toFixed(2);
        }
        if (frameDrewMortarBomb && currentSalvo.firstBombFrameAtMs === null) {
          currentSalvo.firstBombFrameAtMs = performance.now();
          currentSalvo.startDelayMs = +Math.max(0, currentSalvo.firstBombFrameAtMs - currentSalvo.stepStartedAtMs).toFixed(2);
        }
        if (frameDrewMortarBomb && frameDrewMortarArc) {
          currentSalvo.totalBombAndArcFrames++;
          currentSalvo.currentStreak++;
          if (currentSalvo.currentStreak > currentSalvo.consecutiveVisibleFrames) {
            currentSalvo.consecutiveVisibleFrames = currentSalvo.currentStreak;
          }
          const arcEntry = R.cache._map.get('ov:mortarArc');
          const arcCpu = R._mortarArcCpuBuf;
          if (arcEntry && arcCpu && arcEntry.count > 0) {
            const vLim = Math.min(arcCpu.length, arcEntry.count * 11);
            for (let ai = 10; ai < vLim; ai += 11) {
              if (arcCpu[ai] > currentSalvo.maxArcVertexAlpha) {
                currentSalvo.maxArcVertexAlpha = +arcCpu[ai].toFixed(3);
              }
            }
          }
          const tel = R._lastMortarFlightTelemetry;
          if (tel && Number.isFinite(tel.py)) {
            if (tel.py > currentSalvo.observedPeakWy) {
              currentSalvo.observedPeakWy = +tel.py.toFixed(3);
            }
            const proj = R.camera.projectToScreen(tel.px, tel.py, tel.pz, 1920, 1080, {});
            if (proj && proj.visible && proj.x >= 40 && proj.x <= 1880 && proj.y >= 20 && proj.y <= 1060) {
              currentSalvo.inViewportFrames++;
            }
          }
          // Check that visual HP override holds pre-shot HP strictly until contact frame!
          if (liveMorFx && (liveMorFx.elapsed / Math.max(1, liveMorFx.duration)) < 0.90 && currentSalvo.targetUnitId != null) {
            const heldEntry = uiSt?.visualHpOverrides?.get?.(currentSalvo.targetUnitId);
            if (!heldEntry || heldEntry.hp !== currentSalvo.preShotTargetHp) {
              currentSalvo.prematureDamageBeforeContact = true;
            }
          }
          // Trigger stop-frame screenshots on Salvo #1 (launch blast) and Salvo #2 (steep mid-arc apex over 5F blocks)
          if (liveMorFx) {
            const uProg = liveMorFx.elapsed / Math.max(1, liveMorFx.duration);
            if (currentSalvo.salvoIndex === 1 && window.__p09CaptureStage === 'none' && uProg >= 0.06 && uProg <= 0.22) {
              window.__p09CaptureStage = 'want_launch_shot';
            } else if (currentSalvo.salvoIndex === 2 && window.__p09CaptureStage === 'captured_launch' && uProg >= 0.44 && uProg <= 0.64) {
              window.__p09CaptureStage = 'want_apex_shot';
            }
          }
        } else if (!liveMorFx || liveMorFx.impactTriggered) {
          currentSalvo.currentStreak = 0;
          if (currentSalvo.detonatedAtEndOfArc) {
            const bRecAfter = R.getBuildingCutRec(currentSalvo.to[0], currentSalvo.to[1]);
            if (bRecAfter && bRecAfter.wantCut) {
              currentSalvo.targetBuildingCutawayOnContact = true;
            }
            if (currentSalvo.targetUnitId != null) {
              const heldAfter = uiSt?.visualHpOverrides?.get?.(currentSalvo.targetUnitId);
              const actualU = st.units.find((u) => u && u.uid === currentSalvo.targetUnitId);
              if (!heldAfter && actualU && actualU.hp < currentSalvo.preShotTargetHp) {
                currentSalvo.damageAppliedOnContactFrame = true;
              }
            }
          }
        }
      }
      return ret;
    };

    // Helper to run 1 real AutoBattle wave where МН-1 and МН-2 fire back-to-back in the same turn
    const runBackToBackMortarAutoBattleWave = async (speed, target1Spec, target2Spec) => {
      S.units = JSON.parse(JSON.stringify(window.__initUnitsSnapP09));
      S.fog = JSON.parse(JSON.stringify(window.__initFogSnapP09));
      S.turn = 1;
      S.activeTeam = 'player';
      S.over = false;
      if (S.aiMemory?.player) {
        S.aiMemory.player.lkpByUnitId = {};
        S.aiMemory.player.fireOriginTiles = [];
        S.aiMemory.player.unclearedAmbushRooms = [];
        S.aiMemory.player.clearedRooms = {};
        S.aiMemory.player.turn = 0;
        S.aiMemory.player.actions = 0;
        S.aiMemory.player.activeUid = null;
        S.aiMemory.player.completed = [];
        S.aiMemory.player.swappedPairsTurn = [];
        S.aiMemory.player.scoot = null;
      }
      R._fx3d.length = 0;
      R._unitMarches.clear();

      const morList = S.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'mortar'));
      const mn1 = morList[0];
      const mn2 = morList[1];
      mn1.x = target1Spec.morX; mn1.y = target1Spec.morY; mn1.ap = 2; mn1.moveApSpent = mn1.maxMoveAp || 3; mn1.combatApSpent = 0; mn1.ammo = 6; mn1.attacked = false; mn1.acted = false; mn1.didActionThisTurn = false;
      mn2.x = target2Spec.morX; mn2.y = target2Spec.morY; mn2.ap = 2; mn2.moveApSpent = mn2.maxMoveAp || 3; mn2.combatApSpent = 0; mn2.ammo = 6; mn2.attacked = false; mn2.acted = false; mn2.didActionThisTurn = false;

      // Exhaust other player units for this turn so AutoBattle planner executes strictly МН-1 & МН-2 back-to-back!
      for (const u of S.units) {
        if (u && u.team === 'player' && u.uid !== mn1.uid && u.uid !== mn2.uid) {
          u.ap = 0;
          u.combatApSpent = u.maxCombatAp || 2;
          u.moveApSpent = u.maxMoveAp || 3;
          u.attacked = true;
          u.acted = true;
          u.didActionThisTurn = true;
        }
      }
      // Disable off-map HQ support strikes/satellite so planner goes straight into the two mortar salvos
      if (S.hqSupport?.player?.hq_satellite) S.hqSupport.player.hq_satellite.cooldownLeft = 3;
      if (S.hqSupport?.player?.hq_artillery) S.hqSupport.player.hq_artillery.cooldownLeft = 3;
      if (S.hqSupport?.player?.hq_missile) S.hqSupport.player.hq_missile.cooldownLeft = 3;

      // Position strictly 2 spotted enemy targets (1 for МН-1 in range, 1 for МН-2 in range; neutralize other enemies out of range)
      const enemies = S.units.filter((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf');
      for (const u of S.units) {
        if (u && u.team === 'enemy' && u !== enemies[0] && u !== enemies[1] && u.typeId !== 'hq_bunker') {
          u.alive = false;
        }
      }
      const e1 = enemies[0];
      const e2 = enemies[1];
      e1.x = target1Spec.tx; e1.y = target1Spec.ty; e1.hp = 100; e1.maxHp = 100; e1.alive = true; e1.spotted = true; e1.concealedFor = {};
      e2.x = target2Spec.tx; e2.y = target2Spec.ty; e2.hp = 100; e2.maxHp = 100; e2.alive = true; e2.spotted = true; e2.concealedFor = {};
      for (let yy = 0; yy < S.height; yy++) {
        for (let xx = 0; xx < S.width; xx++) S.fog.player[yy][xx] = 1;
      }
      S.fog.player[e1.y][e1.x] = 0;
      S.fog.player[e2.y][e2.x] = 0;
      R._unitWorldMatsCache?.delete?.(e1.uid);
      R._unitWorldMatsCache?.delete?.(e2.uid);
      R._unitWorldMatsCache?.delete?.(mn1.uid);
      R._unitWorldMatsCache?.delete?.(mn2.uid);
      focusCell(8, 9, 20);
      await frames(8);

      const startCount = salvos.length;
      L.setAutoBattleSpeed(speed);
      L.toggleAutoBattleMode('turn'); // Single-turn AutoBattle executes МН-1 & МН-2 back-to-back!

      const deadline = performance.now() + 18000;
      while (performance.now() < deadline) {
        if (window.__p09CaptureStage === 'want_launch_shot') {
          window.__p09CaptureStage = 'capturing_launch';
          await window.__p09TakeShot(0);
          window.__p09CaptureStage = 'captured_launch';
        } else if (window.__p09CaptureStage === 'want_apex_shot') {
          window.__p09CaptureStage = 'capturing_apex';
          await window.__p09TakeShot(1);
          window.__p09CaptureStage = 'done';
        }
        await new Promise((res) => requestAnimationFrame(res));
        const waveSalvos = salvos.slice(startCount);
        if (
          waveSalvos.length >= 2 &&
          waveSalvos.every((sv) => sv.detonatedAtEndOfArc) &&
          !R._fx3d.some((f) => f && f.isMortarShell)
        ) {
          await frames(10);
          L.stopAutoBattleWithCleanReturn();
          break;
        }
      }
      L.stopAutoBattleWithCleanReturn();
      await frames(6);
    };

    try {
      // Wave 1 (1x): Salvo #1 МН-1 -> street target [6, 7]; Salvo #2 МН-2 -> 5-story building garrison [11, 6]
      await runBackToBackMortarAutoBattleWave(
        1,
        { morX: 5, morY: 12, tx: 6, ty: 7 },
        { morX: 12, morY: 12, tx: 11, ty: 6 }
      );
      // Wave 2 (1x): Salvo #3 МН-1 -> 5-story building garrison [3, 6]; Salvo #4 МН-2 -> street target [10, 7]
      await runBackToBackMortarAutoBattleWave(
        1,
        { morX: 4, morY: 12, tx: 3, ty: 6 },
        { morX: 11, morY: 12, tx: 10, ty: 7 }
      );
      // Wave 3 (2x): Salvo #5 МН-1 -> street target [5, 7]; Salvo #6 МН-2 -> 5-story building garrison [7, 6]
      await runBackToBackMortarAutoBattleWave(
        2,
        { morX: 5, morY: 12, tx: 5, ty: 7 },
        { morX: 8, morY: 12, tx: 7, ty: 6 }
      );
    } finally {
      R.render = origRender;
      R._bindPbrAttribs = origBind;
      gl.drawArrays = origDrawArrays;
      L._playCommanderOrder = origPlayOrder;
      R._detonateMortarShellContact = origDetonateMortar;
    }

    return {
      coldFirstMortarRenderMs,
      salvos,
      rendererCompletedSalvos: R._completedMortarSalvos || []
    };
  });

  if (!shot1Path) shot1Path = await shot(0);
  if (!shot2Path) shot2Path = await shot(1);

  const salvos = salvoAudit.salvos;
  const renderedMortarArcsSalvos = salvos.filter(
    (s) =>
      s.muzzleBurstSpawned &&
      s.startDelayMs !== null &&
      s.startDelayMs <= 60 &&
      s.consecutiveVisibleFrames >= 18 &&
      s.inViewportFrames >= 14 &&
      s.maxArcVertexAlpha >= 0.75 &&
      s.detonatedAtEndOfArc &&
      !s.prematureDamageBeforeContact &&
      !s.prematureDetonationBeforeApex &&
      s.damageAppliedOnContactFrame &&
      s.targetBuildingCutawayOnContact
  ).length;
  const droppedMortarArcsCount = Math.max(0, 6 - renderedMortarArcsSalvos);
  const maxStartDelayMs = salvos.length > 0 ? Math.max(...salvos.map((s) => s.startDelayMs ?? 999)) : 999;
  const minConsecutiveArcFrames = salvos.length > 0 ? Math.min(...salvos.map((s) => s.consecutiveVisibleFrames)) : 0;
  const firstHeavyShotMaxFrameMs = +Math.max(
    coldStartAudit.coldFirstRpgRenderMs || 0,
    salvoAudit.coldFirstMortarRenderMs || 0
  ).toFixed(2);

  const report = {
    gpu: coldStartAudit.gpu,
    viewport: coldStartAudit.viewport,
    scenario: coldStartAudit.scenario,
    prewarmDurationMs: coldStartAudit.prewarmDurationMs,
    missingPrewarmKeys: coldStartAudit.missingPrewarmKeys,
    p95FrameMs: coldStartAudit.p95FrameMs,
    coldFirstRpgRenderMs: coldStartAudit.coldFirstRpgRenderMs,
    coldRpgBreakdown: coldStartAudit.coldRpgBreakdown,
    coldFirstMortarRenderMs: salvoAudit.coldFirstMortarRenderMs,
    firstHeavyShotMaxFrameMs,
    totalSalvosTested: salvos.length,
    renderedMortarArcsSalvos: `${renderedMortarArcsSalvos}/6`,
    renderedMortarArcsCount: renderedMortarArcsSalvos,
    droppedMortarArcsCount,
    maxStartDelayMs,
    minConsecutiveArcFrames,
    salvos,
    screenshots: [shot1Path, shot2Path],
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'p09_mortar_arc_and_prewarm_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(report.missingPrewarmKeys, []);
  assert.equal(report.totalSalvosTested, 6, `Expected 6 mortar salvos, got ${report.totalSalvosTested}`);
  assert.equal(report.renderedMortarArcsCount, 6, `Expected 6/6 rendered mortar arcs, got ${report.renderedMortarArcsSalvos}`);
  assert.equal(report.droppedMortarArcsCount, 0, `Expected 0 dropped mortar arcs, got ${report.droppedMortarArcsCount}`);
  assert.ok(report.maxStartDelayMs <= 60, `maxStartDelayMs=${report.maxStartDelayMs}ms > 60ms`);
  assert.ok(report.minConsecutiveArcFrames >= 18, `minConsecutiveArcFrames=${report.minConsecutiveArcFrames} < 18`);
  assert.ok(report.firstHeavyShotMaxFrameMs <= 20.5, `firstHeavyShotMaxFrameMs=${report.firstHeavyShotMaxFrameMs}ms > 20.5ms`);
  assert.ok(report.p95FrameMs <= 16.8, `p95FrameMs=${report.p95FrameMs}ms > 16.8ms`);

  console.log('[verify_p09_mortar_arc_every_salvo_and_vfx_prewarm_d3d11] PASS');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

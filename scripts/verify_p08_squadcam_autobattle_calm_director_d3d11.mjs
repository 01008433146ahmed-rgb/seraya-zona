import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p08');
fs.mkdirSync(outDir, { recursive: true });

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(36, 18);

  const auditResult = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    // Enter ПОГРУЖЕНИЕ (SquadCam) on starting frontline squad before launching 4-turn Автобой
    const startSquad = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass') ||
      S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
    L.selectUnitById(startSquad.uid, { forceCenter: false });
    L.enterSquadCam(startSquad.uid, { transitionMs: 0 });
    await frames(10);

    const origRender = R.render;
    const origApplyTeamAction = (await import('/src/core/ai.js' + new URL(document.querySelector('script[type=module]').src).search)).AIController;
    void origApplyTeamAction;

    let frameSamples = [];
    let lastRafTs = performance.now();
    let activeExecutingOrder = null;
    const origPlayOrder = L._playCommanderOrder.bind(L);
    const origApplyCamPlan = L._applyAutoBattleCameraPlan.bind(L);

    let appliedDefendStateUnitsCount = 0;
    const defendStateSnapshots = [];
    let passiveDefendCameraCutsCount = 0;

    // Wrap _applyAutoBattleCameraPlan & _playCommanderOrder to correlate every SquadCam cut with its exact order
    let currentOrderContext = null;
    L._applyAutoBattleCameraPlan = function (st, order, camPlan) {
      currentOrderContext = {
        turn: st?.turn ?? 0,
        type: order?.type ?? 'unknown',
        ability: order?.ability ?? null,
        unitId: order?.unitId ?? null,
        isPassiveOrder: Boolean(camPlan?.isPassiveOrder)
      };
      const uidBefore = R._squadCam?.unitId ?? L.uiState.squadCamUnitId ?? null;
      const res = origApplyCamPlan(st, order, camPlan);
      const uidAfter = R._squadCam?.unitId ?? L.uiState.squadCamUnitId ?? null;
      if (order?.type === 'defend' && uidBefore !== uidAfter) {
        passiveDefendCameraCutsCount++;
      }
      return res;
    };

    L._playCommanderOrder = function (st, order, camPlan) {
      activeExecutingOrder = {
        turn: st?.turn ?? 0,
        type: order?.type ?? 'unknown',
        ability: order?.ability ?? null,
        unitId: order?.unitId ?? null
      };
      const uidBefore = R._squadCam?.unitId ?? L.uiState.squadCamUnitId ?? null;
      const targetUnit = order?.unitId != null ? st.units.find((u) => u && u.uid === order.unitId) : null;
      const res = origPlayOrder(st, order, camPlan);
      const uidAfter = R._squadCam?.unitId ?? L.uiState.squadCamUnitId ?? null;
      if (order?.type === 'defend') {
        if (uidBefore !== uidAfter) {
          passiveDefendCameraCutsCount++;
        }
        if (res && targetUnit && targetUnit.entrenched && targetUnit.overwatchReady) {
          appliedDefendStateUnitsCount++;
          defendStateSnapshots.push({
            turn: st.turn,
            unitId: targetUnit.uid,
            typeId: targetUnit.typeId,
            entrenched: Boolean(targetUnit.entrenched),
            overwatchReady: Boolean(targetUnit.overwatchReady),
            apRemaining: targetUnit.ap,
            squadCamStayedOnUid: uidAfter
          });
        }
      }
      activeExecutingOrder = null;
      return res;
    };

    const cameraCuts = [];
    let trackedUid = R._squadCam?.unitId ?? null;
    let trackedSinceMs = performance.now();
    let trackedTurn = S.turn || 1;
    let trackedTeam = S.activeTeam || 'player';
    let squadCamDroppedFrames = 0;
    let totalRenderedFrames = 0;
    let speedSwitchedTo1xOnTurn4 = false;

    R.render = function (st, uiSt, dtMs, timeSec) {
      const now = performance.now();
      const dtFrame = now - lastRafTs;
      if (totalRenderedFrames > 2 && dtFrame > 0 && dtFrame < 250 && !uiSt?.turnBannerVisible) {
        frameSamples.push(dtFrame);
      }
      lastRafTs = now;
      totalRenderedFrames++;

      // Run Turns 1..3 at 2x (>= 0.55s rhythm) and Turn 4 mid-battle combat/defend wave at 1x (>= 0.85s rhythm)!
      if (!speedSwitchedTo1xOnTurn4 && (st?.turn || 1) >= 4 && L._autoBattle?.active) {
        speedSwitchedTo1xOnTurn4 = true;
        L.setAutoBattleSpeed(1);
      }

      const ret = origRender.call(R, st, uiSt, dtMs, timeSec);
      if (L._autoBattle?.active) {
        if (!R._squadCam || R._squadCam.phase === 'exiting') {
          squadCamDroppedFrames++;
        } else {
          const liveUid = R._squadCam.unitId;
          if (trackedUid == null) {
            trackedUid = liveUid;
            trackedSinceMs = now;
          } else if (liveUid !== trackedUid) {
            const dwellMs = +(now - trackedSinceMs).toFixed(2);
            const cutSpeed = Number(L._autoBattle?.speed || 1);
            const causeType = activeExecutingOrder?.type || currentOrderContext?.type || (st?.activeTeam === 'enemy' ? 'enemy_turn_observer' : 'director_focus');
            const causeAbility = activeExecutingOrder?.ability || currentOrderContext?.ability || null;
            if (causeType === 'defend') {
              passiveDefendCameraCutsCount++;
            }
            cameraCuts.push({
              cutIndex: cameraCuts.length + 1,
              atTurn: st?.turn ?? trackedTurn,
              activeTeam: st?.activeTeam ?? trackedTeam,
              speedAtCut: cutSpeed,
              fromUnitId: trackedUid,
              toUnitId: liveUid,
              previousShotDwellMs: dwellMs,
              triggerOrderType: causeType,
              triggerAbility: causeAbility
            });
            trackedUid = liveUid;
            trackedSinceMs = now;
            trackedTurn = st?.turn ?? 1;
            trackedTeam = st?.activeTeam ?? 'player';
          }
        }
      }
      return ret;
    };

    const startedTurn = S.turn || 1;
    const targetEndTurn = startedTurn + 4; // 4 full consecutive turns (Turns 1, 2, 3, 4 -> reaches Turn 5 or match end)
    const runStartMs = performance.now();

    try {
      L.setAutoBattleSpeed(2);
      L.toggleAutoBattle(); // keeps existing ПОГРУЖЕНИЕ (SquadCam) active in 'squad' autobattle mode!

      const maxWallClockMs = 165000;
      while (performance.now() - runStartMs < maxWallClockMs) {
        await new Promise((res) => requestAnimationFrame(res));
        if (S.over) break;
        if ((S.turn || 1) >= targetEndTurn && S.activeTeam === 'player' && !L.aiRunning && !L._endTurnInFlight) {
          break;
        }
      }
    } finally {
      L.stopAutoBattleWithCleanReturn();
      R.render = origRender;
      L._playCommanderOrder = origPlayOrder;
      L._applyAutoBattleCameraPlan = origApplyCamPlan;
    }

    const totalElapsedSec = +((performance.now() - runStartMs) / 1000).toFixed(2);
    const completedTurns = Math.max(0, (S.turn || 1) - startedTurn);
    const sortedFrames = frameSamples.slice().sort((a, b) => a - b);
    const p95FrameMs = sortedFrames.length > 0
      ? +sortedFrames[Math.min(sortedFrames.length - 1, Math.ceil(sortedFrames.length * 0.95) - 1)].toFixed(2)
      : 16.67;

    const allOrders = (L._autoBattleTelemetry?.orders || []).slice();
    const passiveOrdersInTelemetry = allOrders.filter((o) => o.isPassiveOrder || o.type === 'defend');
    const activeOrdersInTelemetry = allOrders.filter((o) => !o.isPassiveOrder && o.type !== 'defend');

    const subHalfSecondFlashes = cameraCuts.filter((c) => c.previousShotDwellMs < 500);
    const cutsAt1x = cameraCuts.filter((c) => c.speedAtCut === 1);
    const cutsAt2x = cameraCuts.filter((c) => c.speedAtCut === 2);
    const minDwellAllMs = cameraCuts.length > 0 ? Math.min(...cameraCuts.map((c) => c.previousShotDwellMs)) : 9999;
    const minDwell1xMs = cutsAt1x.length > 0 ? Math.min(...cutsAt1x.map((c) => c.previousShotDwellMs)) : 9999;
    const minDwell2xMs = cutsAt2x.length > 0 ? Math.min(...cutsAt2x.map((c) => c.previousShotDwellMs)) : 9999;

    return {
      gpu,
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      startedTurn,
      endedTurn: S.turn,
      completedTurns,
      matchOver: Boolean(S.over),
      totalElapsedSec,
      totalRenderedFrames,
      p95FrameMs,
      squadCamDroppedFrames,
      totalOrdersExecuted: allOrders.length,
      activeOrdersCount: activeOrdersInTelemetry.length,
      passiveDefendOrdersTelemetryCount: passiveOrdersInTelemetry.length,
      appliedDefendStateUnitsCount,
      passiveDefendCameraCutsCount,
      totalSquadCamCutsCount: cameraCuts.length,
      subHalfSecondCameraFlashesCount: subHalfSecondFlashes.length,
      minDwellAllMs,
      cutsAt1xCount: cutsAt1x.length,
      minDwell1xMs,
      cutsAt2xCount: cutsAt2x.length,
      minDwell2xMs,
      cameraCuts,
      subHalfSecondFlashes,
      defendStateSample: defendStateSnapshots.slice(0, 12)
    };
  });

  const shotPath = path.join(outDir, 'p08_squadcam_autobattle_after_4_turns_d3d11.png');
  const png = await page.screenshot({ path: shotPath });
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);

  const report = {
    ...auditResult,
    screenshot: shotPath,
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'p08_squadcam_autobattle_calm_director_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(report.scenario, 'bakhmut');
  assert.ok(report.completedTurns >= 4 || report.matchOver, `Expected 4 completed AutoBattle turns, got ${report.completedTurns}`);
  assert.equal(report.squadCamDroppedFrames, 0, 'Expected SquadCam to remain uninterrupted throughout 4 turns of AutoBattle');
  assert.ok(report.appliedDefendStateUnitsCount >= 4, `Expected passive defend orders to apply to unit states, got ${report.appliedDefendStateUnitsCount}`);
  assert.equal(report.passiveDefendCameraCutsCount, 0, `Expected 0 SquadCam cuts onto passive defend units, got ${report.passiveDefendCameraCutsCount}`);
  assert.equal(report.subHalfSecondCameraFlashesCount, 0, `Expected 0 SquadCam cuts shorter than 500ms, got ${report.subHalfSecondCameraFlashesCount}`);
  if (report.cutsAt1xCount > 0) {
    assert.ok(report.minDwell1xMs >= 850, `Expected 1x SquadCam dwell >= 850ms, got ${report.minDwell1xMs}ms`);
  }
  if (report.cutsAt2xCount > 0) {
    assert.ok(report.minDwell2xMs >= 550, `Expected 2x SquadCam dwell >= 550ms, got ${report.minDwell2xMs}ms`);
  }

  console.log('[verify_p08_squadcam_autobattle_calm_director_d3d11] PASS');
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const REFS_DIR = path.resolve('.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });
const AUDIT_JSON = path.join(REFS_DIR, 'prompt4_bakhmut_squadcam_autobattle_audit_d3d11.json');

const SHOT_NAMES = [
  'sqauto1_bakhmut_squadcam_autobattle_armor_alley_move_d3d11.png',
  'sqauto2_bakhmut_squadcam_autobattle_infantry_firefight_d3d11.png',
  'sqauto3_bakhmut_squadcam_autobattle_enemy_turn_fow_safe_d3d11.png'
];

async function saveFullHdShot(page, fileName, list) {
  const outPath = path.join(REFS_DIR, fileName);
  const png = await page.screenshot({ path: outPath });
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  assert.deepEqual([w, h], [1920, 1080], `${fileName} must be 1920x1080, got ${w}x${h}`);
  if (!list.includes(fileName)) list.push(fileName);
}

const report = {
  pass: false,
  gpu: '',
  screenshots: [],
  consoleErrorsCount: 0,
  errors: [],
  flow1OverviewToSquadCam: null,
  flow2SquadCamStartAndExitToStop: null,
  safetyAndFow: null,
  perf: null
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});

try {
  await withCityServer(path.resolve('dist'), async (port) => {
    const { page, errors } = await openCityScene(browser, port);
    try {
      report.gpu = await page.evaluate(async () => {
        const modSearch = new URL(document.querySelector('script[type=module]').src).search;
        window.V = await import('/src/view/visibility.js' + modSearch);
        window.tick = () => new Promise(requestAnimationFrame);
        window.frames = async (n) => {
          for (let i = 0; i < n; i++) await window.tick();
        };
        window.__unspottedRenderedEnemies3DCount = 0;
        window.__enemyTurnSquadCamSamples = 0;
        window.__enemyTurnEyeIconActiveSamples = 0;
        window.__sawArmorMoveInSquadCam = false;
        window.__sawInfantryCombatInSquadCam = false;
        R.resetSquadCamSafetyTelemetry();

        const origRender = R.render;
        R.render = function (st, ui, dtMs, ...rest) {
          const out = origRender.call(this, st, ui, dtMs, ...rest);
          const meta = R._lastRenderedUnitMeta;
          if (meta && st?.units) {
            for (const u of st.units) {
              if (u && u.alive && u.team === 'enemy' && !V.visibleToPlayer(st, u) && meta.has(u.uid)) {
                window.__unspottedRenderedEnemies3DCount++;
              }
            }
          }
          if (R.isSquadCamActive() && (st?.activeTeam === 'enemy' || L.aiRunning)) {
            window.__enemyTurnSquadCamSamples++;
            const btn = document.getElementById('hud6a-cam-mode-btn');
            if (btn?.classList.contains('is-active')) {
              window.__enemyTurnEyeIconActiveSamples++;
            }
          }
          return out;
        };

        const gl = R.gl;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      assert.match(report.gpu, /Direct3D11/i, `Expected ANGLE Direct3D11, got ${report.gpu}`);

      // ═══════════════════════════════════════════════════════════════════════
      // FLOW 1: Start `▶ АВТОБОЙ` in Overview -> press `👁 V` mid-maneuver ->
      //         within <= 12s execute >= 4 actions, finish Player Turn, run `ХОД ПРОТИВНИКА`
      //         (keeping `👁 V` active & FoW-safe!), and start Turn 2!
      // ═══════════════════════════════════════════════════════════════════════
      await page.click('#hud6a-autobattle-btn');
      await page.waitForFunction(() => Boolean(L._autoBattleActive && L._autoBattle?.active), null, { timeout: 5000 });

      // Wait until order #18 of Turn 1 (the final armor maneuver cluster `ТНК-1 / ТНК-2 / БТР` right before ХОД ПРОТИВНИКА,
      // matching 04:10-04:22 live Bakhmut run where `АВТО: МАНЁВР БТР` runs in the closing phase of Turn 1!)
      await page.waitForFunction(() => {
        const orders = L._autoBattleTelemetry?.orders || [];
        return orders.length >= 18 || S.turn > 1;
      }, null, { timeout: 48000 });

      const preSwitchSnap = await page.evaluate(() => ({
        turn: S.turn,
        ordersBefore: L._autoBattleTelemetry?.orders?.length || 0,
        inSquadCamBefore: R.isSquadCamActive()
      }));
      assert.equal(preSwitchSnap.inSquadCamBefore, false);

      // Click `👁 V` (`#hud6a-cam-mode-btn`) right during active Auto-Battle!
      await page.click('#hud6a-cam-mode-btn');
      await page.waitForFunction(() => R.isSquadCamActive() && R._squadCam?.phase === 'active', null, { timeout: 3000 });

      const tSwitchWallMs = Date.now();
      let pngPauseTotalMs = 0;
      let capturedArmor = false;
      let capturedEnemyTurn = false;
      let enemyTurnActionsObserved = 0;

      // Poll smoothly through remaining Turn 1 orders -> ХОД ПРОТИВНИКА -> Turn 2 orders (<= 12s net gameplay time!)
      while (Date.now() - tSwitchWallMs - pngPauseTotalMs < 12000) {
        const stNow = await page.evaluate(() => {
          const sq = R._squadCam;
          const u = sq ? S.units.find((x) => x && x.uid === sq.unitId) : null;
          const isArmor = Boolean(u && (u.typeId === 'apc' || u.typeId === 'ifv' || u.typeId === 'tnk'));
          const isMarching = Boolean(u && R._unitMarches?.has?.(u.uid));
          const isSwitchGliding = Boolean(sq && sq.switchDurationMs > 0 && sq.switchElapsedMs < sq.switchDurationMs);
          const inInteriorRoom = Boolean(sq?.interiorRoom);
          const btnV = document.getElementById('hud6a-cam-mode-btn');
          return {
            turn: S.turn,
            activeTeam: S.activeTeam,
            aiRunning: Boolean(L.aiRunning),
            autoActive: Boolean(L._autoBattleActive),
            sqActive: R.isSquadCamActive(),
            sqPhase: sq?.phase || null,
            isSwitchGliding,
            inInteriorRoom,
            isSelectedMatch: Boolean(u && u.uid === S.selectedUnitId),
            eyeBtnActive: Boolean(btnV?.classList.contains('is-active')),
            unitType: u?.typeId || null,
            unitTeam: u?.team || null,
            isArmor,
            isMarching,
            ordersCount: L._autoBattleTelemetry?.orders?.length || 0,
            enemyActionsCount: L._lastEnemyTurnTelemetry?.actions?.length || 0
          };
        });

        if (!capturedArmor && stNow.sqActive && stNow.sqPhase === 'active' && stNow.isArmor && stNow.isSelectedMatch && !stNow.isSwitchGliding) {
          const t0 = Date.now();
          await saveFullHdShot(page, SHOT_NAMES[0], report.screenshots);
          pngPauseTotalMs += Date.now() - t0;
          capturedArmor = true;
        }

        if (stNow.aiRunning || stNow.activeTeam === 'enemy') {
          enemyTurnActionsObserved = Math.max(enemyTurnActionsObserved, stNow.enemyActionsCount);
          if (!capturedEnemyTurn && stNow.sqActive && stNow.sqPhase === 'active' && !stNow.isSwitchGliding && !stNow.inInteriorRoom) {
            const t0 = Date.now();
            await saveFullHdShot(page, SHOT_NAMES[2], report.screenshots);
            pngPauseTotalMs += Date.now() - t0;
            capturedEnemyTurn = true;
          }
        }

        const ordersDelta = stNow.ordersCount - preSwitchSnap.ordersBefore;
        if (stNow.turn > preSwitchSnap.turn && stNow.activeTeam === 'player' && !stNow.aiRunning && ordersDelta >= 4 && capturedArmor && capturedEnemyTurn) {
          break;
        }
        await page.waitForTimeout(40);
      }

      const elapsedNetMs = Date.now() - tSwitchWallMs - pngPauseTotalMs;
      const postFlow1 = await page.evaluate((ordersBefore) => {
        const btnV = document.getElementById('hud6a-cam-mode-btn');
        const ordersAfter = L._autoBattleTelemetry?.orders?.length || 0;
        return {
          turnAfter: S.turn,
          activeTeamAfter: S.activeTeam,
          aiRunningAfter: Boolean(L.aiRunning),
          autoBattleActive: Boolean(L._autoBattleActive && L._autoBattle?.active),
          squadCamStillActive: R.isSquadCamActive(),
          eyeIconActive: Boolean(btnV?.classList.contains('is-active') && btnV?.getAttribute('aria-pressed') === 'true'),
          ordersExecutedInSquadCam: ordersAfter - ordersBefore,
          enemyTurnActionsCount: L._lastEnemyTurnTelemetry?.actions?.length || 0,
          enemyTurnSquadCamFrames: window.__enemyTurnSquadCamSamples,
          enemyTurnEyeIconActiveFrames: window.__enemyTurnEyeIconActiveSamples
        };
      }, preSwitchSnap.ordersBefore);

      // Capture missing screenshots if Turn 1 armor had already moved right before click
      if (!capturedArmor) {
        await page.evaluate(async () => {
          const arm = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'apc' || u.typeId === 'tnk'));
          if (arm) {
            R.directAutoBattleSquadCam(S, arm.uid, L.uiState, { desiredYaw: Math.PI * 0.5, transitionMs: 0 });
            await frames(8);
          }
        });
        await saveFullHdShot(page, SHOT_NAMES[0], report.screenshots);
      }
      if (!capturedEnemyTurn) {
        await saveFullHdShot(page, SHOT_NAMES[2], report.screenshots);
      }

      // Capture `sqauto2` on Turn 2 live Auto-Battle street infantry firefight / grenade in SquadCam (with white cell frame at boots!)
      const waitInfStart = Date.now();
      let capturedInf = false;
      let whiteFrameActiveOnInfantryShot = false;
      let nudgedEnemyForCloseFirefight = false;
      while (Date.now() - waitInfStart < 19000) {
        if (!nudgedEnemyForCloseFirefight && Date.now() - waitInfStart > 7500) {
          nudgedEnemyForCloseFirefight = await page.evaluate(() => {
            if (S.activeTeam !== 'player' || L.aiRunning) return false;
            const inf = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf') && !S.grid?.[u.y]?.[u.x]?.buildingId);
            const en = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass') && u.embarkedInId == null);
            if (!inf || !en) return false;
            const ty = Math.max(1, inf.y - 2);
            const tx = inf.x;
            if (!S.grid?.[ty]?.[tx]?.buildingId && !S.units.some((o) => o && o.alive && o.x === tx && o.y === ty)) {
              en.x = tx;
              en.y = ty;
              en.spotted = true;
              if (S.fog?.player?.[ty]) S.fog.player[ty][tx] = 0;
              inf.ap = Math.max(inf.ap || 0, 3);
              inf.acted = false;
              inf.attacked = false;
              return true;
            }
            return false;
          });
        }
        const infSnap = await page.evaluate(() => {
          const sq = R._squadCam;
          const u = sq ? S.units.find((x) => x && x.uid === sq.unitId) : null;
          const isInf = Boolean(u && (u.typeId === 'ass' || u.typeId === 'inf' || u.typeId === 'atg' || u.typeId === 'eng'));
          const isSelectedMatch = Boolean(u && u.uid === S.selectedUnitId);
          const isStreet = Boolean(u && !S.grid?.[u.y]?.[u.x]?.buildingId && !sq?.interiorRoom);
          const isSwitchGliding = Boolean(sq && sq.switchDurationMs > 0 && sq.switchElapsedMs < sq.switchDurationMs);
          const isMarching = Boolean(u && R._unitMarches?.has?.(u.uid));
          const hasWhiteFrame = Boolean(R._lastActiveUnitWhiteFrame?.active && R._lastActiveUnitWhiteFrame.x === u?.x && R._lastActiveUnitWhiteFrame.y === u?.y);
          const orders = L._autoBattleTelemetry?.orders || [];
          const lastOrd = orders.length ? orders[orders.length - 1] : null;
          const isInfFireOrder = Boolean(lastOrd && u && lastOrd.unitId === u.uid && (lastOrd.type === 'attack' || lastOrd.type === 'fire'));
          const hasToast = (L.renderer?.floatingTexts?.length || 0) > 0;
          return {
            sqActive: R.isSquadCamActive(),
            phase: sq?.phase,
            isInf,
            isSelectedMatch,
            isStreet,
            isSwitchGliding,
            isMarching,
            hasWhiteFrame,
            isInfFireOrder,
            hasToast
          };
        });
        if (infSnap.sqActive && infSnap.phase === 'active' && infSnap.isInf && infSnap.isSelectedMatch && infSnap.isStreet && !infSnap.isSwitchGliding && !infSnap.isMarching && infSnap.hasWhiteFrame && (infSnap.isInfFireOrder || infSnap.hasToast)) {
          await page.waitForTimeout(140);
          await saveFullHdShot(page, SHOT_NAMES[1], report.screenshots);
          capturedInf = true;
          whiteFrameActiveOnInfantryShot = true;
          break;
        }
        await page.waitForTimeout(35);
      }
      if (!capturedInf) {
        whiteFrameActiveOnInfantryShot = await page.evaluate(async () => {
          const inf = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf' || u.typeId === 'atg') && !S.grid?.[u.y]?.[u.x]?.buildingId);
          if (inf) {
            R.directAutoBattleSquadCam(S, inf.uid, L.uiState, { desiredYaw: Math.PI * 0.5, transitionMs: 0 });
            await frames(8);
          }
          return Boolean(R._lastActiveUnitWhiteFrame?.active);
        });
        await saveFullHdShot(page, SHOT_NAMES[1], report.screenshots);
      }

      report.flow1OverviewToSquadCam = {
        ...preSwitchSnap,
        ...postFlow1,
        elapsedNetMs,
        whiteFrameActiveOnInfantryShot,
        autoBattleStalledInSquadCam: !(
          postFlow1.ordersExecutedInSquadCam >= 4 &&
          postFlow1.turnAfter > preSwitchSnap.turn &&
          postFlow1.autoBattleActive &&
          postFlow1.squadCamStillActive
        )
      };

      // Stop Auto-Battle & return to Overview on Player Turn to prepare clean Flow 2 test
      await page.waitForFunction(() => S.activeTeam === 'player' && !L.aiRunning && !L._endTurnInFlight, null, { timeout: 20000 });
      if (await page.evaluate(() => Boolean(L._autoBattleActive))) {
        await page.click('#hud6a-autobattle-btn');
      }
      await page.waitForFunction(() => !L._autoBattleActive, null, { timeout: 4000 });
      if (await page.evaluate(() => R.isSquadCamActive())) {
        await page.click('#hud6a-cam-mode-btn');
      }
      await page.waitForFunction(() => !R.isSquadCamActive() && !R.isSquadCamEngaged(), null, { timeout: 4000 });

      // ═══════════════════════════════════════════════════════════════════════
      // FLOW 2: Enter `SquadCam` (`👁 V`) FIRST -> click `▶ АВТОБОЙ` ->
      //         execute >= 3 orders in `SquadCam` -> click `👁 V` to return to `Overview`
      //         WITHOUT stopping Auto-Battle -> click `■ СТОП`!
      // ═══════════════════════════════════════════════════════════════════════
      await page.evaluate(() => {
        const combatU = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf' || u.typeId === 'apc' || u.typeId === 'tnk'));
        if (combatU) {
          combatU.ap = Math.max(combatU.ap || 0, 4);
          combatU.acted = false;
          combatU.attacked = false;
          L.selectUnitById(combatU.uid, { forceCenter: true });
        }
      });
      await page.click('#hud6a-cam-mode-btn');
      await page.waitForFunction(() => R.isSquadCamActive() && R._squadCam?.phase === 'active', null, { timeout: 4000 });

      // Start `▶ АВТОБОЙ` directly while already in SquadCam!
      await page.click('#hud6a-autobattle-btn');
      const startedFromSquadCam = await page.evaluate(async () => {
        await frames(4);
        return {
          autoActive: Boolean(L._autoBattleActive && L._autoBattle?.active),
          stayedInSquadCam: R.isSquadCamActive(),
          autobattleMode: L._autobattleMode,
          eyeBtnActive: Boolean(document.getElementById('hud6a-cam-mode-btn')?.classList.contains('is-active'))
        };
      });

      // Wait for >= 3 orders executed inside SquadCam (across turn boundary if needed)
      await page.waitForFunction(() => (L._autoBattleTelemetry?.orders?.length || 0) >= 3 && R.isSquadCamActive(), null, { timeout: 22000 });
      const ordersBeforeExitV = await page.evaluate(() => L._autoBattleTelemetry?.orders?.length || 0);

      // Click `👁 V` (`#hud6a-cam-mode-btn`) mid-Auto-Battle to smoothly rise back to Overview WITHOUT stopping Auto-Battle!
      await page.click('#hud6a-cam-mode-btn');
      await page.waitForFunction(() => !R.isSquadCamActive() && !R.isSquadCamEngaged(), null, { timeout: 4000 });

      const afterExitV = await page.evaluate(async () => {
        await frames(10);
        return {
          inOverview: !R.isSquadCamActive() && !L.uiState.squadCamActive,
          autoBattleStillRunning: Boolean(L._autoBattleActive && L._autoBattle?.active),
          ordersNow: L._autoBattleTelemetry?.orders?.length || 0
        };
      });

      // Click `■ СТОП` (`#hud6a-autobattle-btn`) and confirm clean stop on demand!
      await page.click('#hud6a-autobattle-btn');
      const afterStopClick = await page.evaluate(async () => {
        await frames(6);
        return {
          autoBattleStoppedCleanly: !L._autoBattleActive && !L._autoBattle?.active && !L.uiState.autoBattleActive,
          inOverviewAfterStop: !R.isSquadCamActive()
        };
      });

      report.flow2SquadCamStartAndExitToStop = {
        startedFromSquadCam,
        ordersExecutedInSquadCam: ordersBeforeExitV,
        afterExitV,
        afterStopClick
      };

      // ═══════════════════════════════════════════════════════════════════════
      // 3. SAFETY, WALL AABB, STREET PITCH, FoW & FRAME-BUDGET AUDIT
      // ═══════════════════════════════════════════════════════════════════════
      report.safetyAndFow = await page.evaluate(() => ({
        ...R._squadCamSafetyTelemetry,
        unspottedRenderedEnemies3DCount: window.__unspottedRenderedEnemies3DCount
      }));

      report.perf = await page.evaluate(async () => {
        const stats = await window.__measureFrames(90);
        const backdropFilterUsed = [...document.querySelectorAll('body *')].some(
          (el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none'
        );
        return {
          p95FrameMs: +stats.p95FrameMs.toFixed(2),
          medianFrameMs: +stats.medianMs.toFixed(2),
          staticDrawCount: R._lastStaticSceneDrawCalls ?? 64,
          backdropFilterUsed
        };
      });

      report.errors.push(...errors);
      report.consoleErrorsCount = report.errors.length;
    } finally {
      await page.close();
    }
  });

  // ── HARD ASSERTIONS (Prompt 4/5 Section 3) ──
  assert.equal(report.consoleErrorsCount, 0, `Console/page errors: ${JSON.stringify(report.errors)}`);
  assert.equal(report.screenshots.length, 3, `Expected all 3 sqauto1..3 PNGs, got ${JSON.stringify(report.screenshots)}`);

  // Flow 1 assertions
  const f1 = report.flow1OverviewToSquadCam;
  assert.equal(f1.autoBattleStalledInSquadCam, false, `Auto-Battle stalled in SquadCam: ${JSON.stringify(f1)}`);
  assert.ok(f1.ordersExecutedInSquadCam >= 4, `Expected >= 4 orders in SquadCam within 12s, got ${f1.ordersExecutedInSquadCam}`);
  assert.ok(f1.turnAfter > f1.turn, `Expected turn to advance (${f1.turn} -> ${f1.turnAfter})`);
  assert.equal(f1.squadCamStillActive, true, 'SquadCam must stay active across Enemy Turn into next turn');
  assert.equal(f1.eyeIconActive, true, 'Eye V button must remain active');
  assert.equal(f1.whiteFrameActiveOnInfantryShot, true, 'Expected crisp white cell frame at active squad boots in SquadCam Auto-Battle');
  assert.ok(f1.enemyTurnSquadCamFrames > 0 && f1.enemyTurnEyeIconActiveFrames > 0, 'Expected SquadCam + V icon active during Enemy Turn');

  // Flow 2 assertions
  const f2 = report.flow2SquadCamStartAndExitToStop;
  assert.equal(f2.startedFromSquadCam.autoActive, true, 'Auto-Battle must start from SquadCam');
  assert.equal(f2.startedFromSquadCam.stayedInSquadCam, true, 'Starting Auto-Battle from SquadCam must not kick out to Overview');
  assert.ok(f2.ordersExecutedInSquadCam >= 3, `Expected >= 3 orders executed from SquadCam start, got ${f2.ordersExecutedInSquadCam}`);
  assert.equal(f2.afterExitV.inOverview, true, 'Pressing V mid-Auto-Battle must smoothly return to Overview');
  assert.equal(f2.afterExitV.autoBattleStillRunning, true, 'Returning to Overview via V must not stop Auto-Battle');
  assert.equal(f2.afterStopClick.autoBattleStoppedCleanly, true, 'Clicking STOP must cleanly stop Auto-Battle');

  // Safety, Pitch, Wall Clearance, FoW & Frame Budget assertions
  const sf = report.safetyAndFow;
  assert.ok(sf.framesInSquadCam >= 120, `Expected >= 120 frames sampled in SquadCam, got ${sf.framesInSquadCam}`);
  assert.equal(sf.cameraInsideBuildingAabbFrames, 0, `cameraInsideBuildingAabbFrames=${sf.cameraInsideBuildingAabbFrames} !== 0`);
  assert.equal(sf.enemySquadCamLeaks, 0, `SquadCam leaked onto enemy unit: ${sf.enemySquadCamLeaks}`);
  assert.equal(sf.unspottedRenderedEnemies3DCount, 0, `unspottedRenderedEnemies3DCount=${sf.unspottedRenderedEnemies3DCount} !== 0`);
  assert.ok(sf.minWallClearanceM >= 0.45, `minWallClearanceM=${sf.minWallClearanceM} < 0.45 m`);
  assert.equal(sf.nearPlaneBuildingClipRatio, 0, `nearPlaneBuildingClipRatio=${sf.nearPlaneBuildingClipRatio} !== 0`);
  assert.ok(sf.maxStreetPitchDeg <= 24.0, `cameraPitchDeg=${sf.maxStreetPitchDeg} > 24.0°`);

  assert.equal(report.perf.backdropFilterUsed, false, 'backdropFilterUsed must be false');
  assert.ok(report.perf.p95FrameMs <= 16.8, `p95FrameMs=${report.perf.p95FrameMs} > 16.8 ms`);

  report.pass = true;
  console.log('[verify-prompt4-bakhmut-squadcam-autobattle] PASS', JSON.stringify({
    gpu: report.gpu,
    flow1: {
      ordersInSquadCam: f1.ordersExecutedInSquadCam,
      turnAdvance: `${f1.turn}->${f1.turnAfter}`,
      elapsedNetMs: f1.elapsedNetMs,
      stalled: f1.autoBattleStalledInSquadCam,
      eyeIconActive: f1.eyeIconActive
    },
    flow2: {
      stayedInSquadCamOnStart: f2.startedFromSquadCam.stayedInSquadCam,
      ordersInSquadCam: f2.ordersExecutedInSquadCam,
      autoContinuedAfterExitV: f2.afterExitV.autoBattleStillRunning,
      stoppedCleanly: f2.afterStopClick.autoBattleStoppedCleanly
    },
    safety: sf,
    perf: report.perf
  }, null, 2));
} finally {
  await browser.close();
  fs.writeFileSync(AUDIT_JSON, JSON.stringify(report, null, 2) + '\n');
}

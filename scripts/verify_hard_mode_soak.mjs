// GREY ZONE 2026 — Maximum Difficulty ("Minority" / Hard AI) Multi-Map Soak & RC3.1 UX Verification
// Verifies across 3 maps (`bakhmut`, `free_battle`, `avdiivka`):
//   1. Spawn integrity: 0 out-of-bounds units, 0 overlapping tiles, 100% starting player squads inside viewport.
//   2. 3–4 full player -> AI turn cycles per map: movement, direct/splash fire, FPV strike, HQ Spy Satellite,
//      Supply Truck AoE refill, and full AI execution (MLRS/EW/HQ) returning control to player with 0 softlocks.
//   3. Strict AI HQ cap: AI executes <= 1 HQ support ability per turn (even when all 3 HQ orders are ready!).
//   4. RC3.1 UX checks: no dashed anchor line in Spy Satellite mode, faster Satellite PiP (<= 2.1s),
//      guaranteed `-XX HP` damage popups (incl. adjacent identical splash), and 0 console/page errors.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(process.cwd());
const PORT = 8773;
const URL = `http://127.0.0.1:${PORT}/index.html`;

async function waitForServer(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Dev server did not respond within ${timeoutMs}ms`);
}

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) =>
      new Promise((res) => {
        let i = 0;
        const step = () => {
          if (++i >= n) res();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

async function verifyMapHardSoak(page, scenarioId, turnsTarget, defensePreset = 'roaming_arty') {
  const startInfo = await page.evaluate(
    async ({ scId, preset }) => {
      const loop = window.__gzLoop;
      if (!loop) throw new Error('window.__gzLoop missing');
      window.__gzFastAutoBattle = true;
      loop.startMatch({
        scenarioId: scId,
        operationDifficulty: 'minority',
        aiDifficulty: 'hard',
        defensePreset: preset,
        skipFlyover: true,
        skipOpsBrief: true,
        conveyorMode: scId === 'bakhmut' ? 'flexible' : 'free',
        rngSeed: 2026 + scId.length * 37
      });
      // Allow camera snap + render
      const s = loop.state;
      const r3d = loop.renderer?.renderer3d;
      if (r3d?.camera) {
        r3d.camera.snapToGoal(loop.renderer.viewW || 1280, loop.renderer.viewH || 720);
      }
      loop.renderer?.render?.(s, loop.uiState);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const vw = loop.renderer?.viewW || 1280;
      const vh = loop.renderer?.viewH || 720;
      const seenTiles = new Map();
      const overlaps = [];
      const outOfBounds = [];
      const playerOutOfViewport = [];
      let playerCount = 0;
      let enemyCount = 0;

      for (const u of s.units || []) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        if (u.team === 'player') playerCount++;
        else enemyCount++;
        if (u.x < 0 || u.y < 0 || u.x >= s.width || u.y >= s.height) {
          outOfBounds.push({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y });
        }
        const key = `${u.x},${u.y}`;
        if (seenTiles.has(key)) {
          overlaps.push({ key, a: seenTiles.get(key), b: `${u.team}:${u.typeId}#${u.uid}` });
        } else {
          seenTiles.set(key, `${u.team}:${u.typeId}#${u.uid}`);
        }
        if (u.team === 'player' && r3d?.projectTileToScreen) {
          const sp = r3d.projectTileToScreen(s, u.x, u.y, 0.55);
          const inside = Boolean(
            sp &&
            sp.visible &&
            sp.x >= 4 &&
            sp.x <= vw - 4 &&
            sp.y >= 4 &&
            sp.y <= vh - 4
          );
          if (!inside) {
            playerOutOfViewport.push({
              uid: u.uid,
              typeId: u.typeId,
              x: u.x,
              y: u.y,
              sp: sp ? { x: Math.round(sp.x), y: Math.round(sp.y), visible: sp.visible } : null,
              vw,
              vh
            });
          }
        }
      }

      return {
        scenarioId: s.scenarioId,
        opDiff: s.operationDifficulty,
        aiDiff: s.aiDifficulty,
        width: s.width,
        height: s.height,
        camDist: Number((r3d?.camera?.distance || 0).toFixed(2)),
        playerCount,
        enemyCount,
        outOfBounds,
        overlaps,
        playerOutOfViewport
      };
    },
    { scId: scenarioId, preset: defensePreset }
  );

  assert.equal(startInfo.opDiff, 'minority', `${scenarioId}: expected minority difficulty`);
  assert.ok(startInfo.playerCount >= 4, `${scenarioId}: expected >= 4 player squads, got ${startInfo.playerCount}`);
  assert.ok(startInfo.enemyCount >= 5, `${scenarioId}: expected >= 5 enemy squads, got ${startInfo.enemyCount}`);
  assert.equal(startInfo.outOfBounds.length, 0, `${scenarioId}: out-of-bounds units: ${JSON.stringify(startInfo.outOfBounds)}`);
  assert.equal(startInfo.overlaps.length, 0, `${scenarioId}: overlapping spawn tiles: ${JSON.stringify(startInfo.overlaps)}`);
  assert.equal(
    startInfo.playerOutOfViewport.length,
    0,
    `${scenarioId}: starting player troops outside viewport (dist=${startInfo.camDist}): ${JSON.stringify(startInfo.playerOutOfViewport)}`
  );

  // On Bakhmut, also verify RC3.1 Spy Satellite dashed anchor suppression, faster duration, AoE Supply Truck, and guaranteed splash -HP popups!
  if (scenarioId === 'bakhmut') {
    const uxCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { UnitManager } = await import('/src/core/units.js');

      // A. Spy Satellite mode suppresses dashed anchor line from selected unit to cursor
      const firstAlly = s.units.find((u) => u.alive && u.team === 'player' && u.typeId !== 'supply_truck');
      loop.selectUnitById(firstAlly.uid, { noCamera: true });
      loop.toggleHqMode('hq_satellite');
      s.hoverTile = { x: Math.max(0, firstAlly.x - 2), y: Math.max(0, firstAlly.y - 2) };
      loop.renderer.render(s, loop.uiState);
      const anchorLineInSatMode = Boolean(loop.renderer._lastUnitMarkerStats?.anchorLineDrawn);
      loop.cancelActionMode();

      // B. Multi-stop Supply Truck AoE route covers BOTH nearby squad AND distant FPV Fiber (`fpv_fiber`) in ONE turn!
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      let aoeCount = 0;
      let aoePoolDelta = -1;
      let aoeAllFull = false;
      let multiStopStops = 0;
      let multiStopCoveredFpv = false;
      if (truck) {
        const needyAllies = s.units
          .filter((u) => u.alive && u.team === 'player' && u.uid !== truck.uid && u.maxAmmo > 0 && u.typeId !== 'supply_truck')
          .slice(0, 3);
        const saved = needyAllies.map((u) => ({ uid: u.uid, x: u.x, y: u.y, ammo: u.ammo }));
        const savedTruck = { ap: truck.ap, pool: truck.supplyPool, charges: truck.resupplyCharges };
        const offsets = [[1, 0], [-1, 0], [0, -1]];
        needyAllies.forEach((u, idx) => {
          u.x = Math.max(1, Math.min(s.width - 2, truck.x + offsets[idx][0]));
          u.y = Math.max(1, Math.min(s.height - 2, truck.y + offsets[idx][1]));
          u.ammo = 0;
        });
        truck.ap = 3;
        truck.supplyPool = 6;
        truck.resupplyCharges = 6;
        const aoeRes = UnitManager.resupplyArea(s, truck, { radius: 3 });
        aoeCount = aoeRes?.resuppliedCount || 0;
        aoePoolDelta = 6 - (truck.supplyPool ?? 0);
        aoeAllFull = needyAllies.every((u) => u.ammo === u.maxAmmo);
        // Restore coordinates/ammo so normal soak starts clean
        saved.forEach((snap) => {
          const u = s.units.find((x) => x.uid === snap.uid);
          if (u) { u.x = snap.x; u.y = snap.y; u.ammo = snap.ammo; }
        });
        truck.ap = savedTruck.ap;
        truck.supplyPool = savedTruck.pool;
        truck.resupplyCharges = savedTruck.charges;

        // Also test multi-stop route planning with a nearby tank (ammo=1) AND a distant FPV Fiber (ammo=0)
        const { AIController } = await import('/src/core/ai.js');
        const fpvUnit = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
        const nearUnit = s.units.find((u) => u.alive && u.team === 'player' && u.uid !== truck.uid && u.uid !== fpvUnit?.uid && u.maxAmmo > 0 && u.typeId !== 'supply_truck');
        if (fpvUnit && nearUnit) {
          const svFpv = { x: fpvUnit.x, y: fpvUnit.y, ammo: fpvUnit.ammo };
          const svNear = { x: nearUnit.x, y: nearUnit.y, ammo: nearUnit.ammo };
          nearUnit.x = Math.max(1, Math.min(s.width - 2, truck.x + 1));
          nearUnit.y = truck.y;
          nearUnit.ammo = Math.max(0, nearUnit.maxAmmo - 1);
          fpvUnit.x = Math.max(1, Math.min(s.width - 2, truck.x - 5));
          fpvUnit.y = truck.y;
          fpvUnit.ammo = 0;
          truck.supplyPool = 6;
          truck.resupplyCharges = 6;
          const routePlan = AIController.planCoreAutoSupplyRoute(s, truck, { rearSupplyAuto: true, resupplyRadius: 3, maxStops: 4 });
          multiStopStops = routePlan?.stops?.length || 0;
          multiStopCoveredFpv = Boolean(routePlan?.resupplyTargets?.some((u) => u.uid === fpvUnit.uid));
          fpvUnit.x = svFpv.x; fpvUnit.y = svFpv.y; fpvUnit.ammo = svFpv.ammo;
          nearUnit.x = svNear.x; nearUnit.y = svNear.y; nearUnit.ammo = svNear.ammo;
          truck.supplyPool = savedTruck.pool;
          truck.resupplyCharges = savedTruck.charges;
        }
      }

      // C. Guaranteed `-16 HP` popups even when 2 adjacent tiles take identical splash damage simultaneously
      loop.renderer.floatingTexts = [];
      loop.renderer.spawnCombatEvents([
        { type: 'damage', x: 6, y: 6, amount: 16, killed: false },
        { type: 'damage', x: 7, y: 6, amount: 16, killed: false },
        { type: 'damage', x: 6, y: 7, amount: 24, killed: true }
      ], 'ru');
      const hpPopups = loop.renderer.floatingTexts
        .filter((ft) => ft.kind === 'damage_hp')
        .map((ft) => ({ x: ft.gx, y: ft.gy, text: ft.text }));

      // D. Direct AI HQ Cap Stress Check: give enemy AI ALL 3 HQ abilities ready simultaneously!
      const { createInitialState } = await import('/src/core/state.js');
      const { MapEngine } = await import('/src/core/map.js');
      const { AIController } = await import('/src/core/ai.js');
      const stCap = createInitialState({
        scenarioId: 'bakhmut',
        operationDifficulty: 'minority',
        aiDifficulty: 'hard',
        rngSeed: 777
      });
      MapEngine.generateMap(stCap);
      UnitManager.spawnScenarioForces(stCap, { defensePreset: 'roaming_arty' });
      stCap.activeTeam = 'enemy';
      stCap.turn = 3;
      stCap.hqSupport.ai.hq_satellite = { charges: 3, cooldownLeft: 0 };
      stCap.hqSupport.ai.hq_artillery = { charges: 3, cooldownLeft: 0 };
      stCap.hqSupport.ai.hq_missile = { charges: 2, cooldownLeft: 0 };
      // Spot several player units for AI so AI wants to fire HQ strikes after satellite
      for (const u of stCap.units) {
        if (u.team === 'player' && u.alive) {
          u.spotted = true;
          if (stCap.fog?.ai?.[u.y]) stCap.fog.ai[u.y][u.x] = 0;
          if (stCap.fog?.enemy?.[u.y]) stCap.fog.enemy[u.y][u.x] = 0;
        }
      }
      let aiHqActionsInStressTurn = 0;
      const aiHqTypes = [];
      for (let stepIdx = 0; stepIdx < 120; stepIdx++) {
        const res = AIController.executeNextAiAction(stCap);
        if (!res || res.done) break;
        if (res.action?.type === 'hq') {
          aiHqActionsInStressTurn++;
          aiHqTypes.push(res.action.supportId);
        }
      }

      return {
        anchorLineInSatMode,
        aoeCount,
        aoePoolDelta,
        aoeAllFull,
        multiStopStops,
        multiStopCoveredFpv,
        hpPopups,
        aiHqActionsInStressTurn,
        aiHqTypes
      };
    });

    assert.equal(uxCheck.anchorLineInSatMode, false, 'Spy Satellite mode must hide dashed anchor line from selected unit to cursor');
    assert.equal(uxCheck.aoeCount, 3, `Supply Truck AoE must refill all 3 needy squads in radius, got ${uxCheck.aoeCount}`);
    assert.equal(uxCheck.aoePoolDelta, 1, `Supply Truck AoE must spend only 1 cargo charge for the whole group, got ${uxCheck.aoePoolDelta}`);
    assert.equal(uxCheck.aoeAllFull, true, 'All 3 squads around Supply Truck must have full ammo after AoE refill');
    assert.ok(uxCheck.multiStopStops >= 2, `Multi-stop Supply Truck route must plan >= 2 stops when nearby + distant FPV need ammo, got ${uxCheck.multiStopStops}`);
    assert.equal(uxCheck.multiStopCoveredFpv, true, 'Multi-stop Supply Truck route must reach and include dry FPV Fiber');
    assert.equal(uxCheck.hpPopups.length, 3, `All 3 damage events (incl. adjacent identical -16 HP splash) must spawn HP popups, got ${JSON.stringify(uxCheck.hpPopups)}`);
    assert.ok(uxCheck.hpPopups.some((p) => p.text === '-16 HP'), `Expected "-16 HP" popup, got ${JSON.stringify(uxCheck.hpPopups)}`);
    assert.ok(uxCheck.aiHqActionsInStressTurn <= 1, `AI must execute strictly <= 1 HQ support per turn even when all 3 are ready, got ${uxCheck.aiHqActionsInStressTurn} (${uxCheck.aiHqTypes.join(', ')})`);
    console.log(`[hard-soak] RC3.1 UX checks OK (satAnchorHidden=true, supplyAoE=${uxCheck.aoeCount}/1charge, multiStop=${uxCheck.multiStopStops}+fpv, hpPopups=${uxCheck.hpPopups.length}, aiHqStressCap=${uxCheck.aiHqActionsInStressTurn})`);
  }

  // Run 3–4 full Player -> AI turn cycles on this map
  let totalPlayerMoves = 0;
  let totalPlayerShots = 0;
  let totalFpvStrikes = 0;
  let totalSatCalls = 0;
  let maxAiHqPerTurn = 0;
  let completedTurns = 0;

  for (let tIdx = 0; tIdx < turnsTarget; tIdx++) {
    const turnBefore = await page.evaluate(() => window.__gzLoop.state.turn);
    const overBefore = await page.evaluate(() => Boolean(window.__gzLoop.state.over));
    if (overBefore) break;

    const turnActionRes = await page.evaluate(async (turnIdx) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { MapEngine } = await import('/src/core/map.js');
      const { CombatSystem } = await import('/src/core/combat.js');
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      let moves = 0;
      let shots = 0;
      let fpvShots = 0;
      let satCalls = 0;
      let satDurationSec = null;

      // Turn 1: trigger Spy Satellite HQ support
      if (turnIdx === 0 && CombatSystem.canUseHqSupport(s, 'player', 'hq_satellite')) {
        const hq = getHommHqState(s);
        hq.ordersLeft = Math.max(1, hq.ordersLeft || 1);
        hq.supplyPoints = Math.max(100, hq.supplyPoints || 100);
        const enemyUnit = s.units.find((u) => u.alive && u.team === 'enemy');
        const tx = enemyUnit ? enemyUnit.x : Math.floor(s.width / 2);
        const ty = enemyUnit ? enemyUnit.y : 2;
        loop.toggleHqMode('hq_satellite');
        loop._handleMapClick(tx, ty);
        satCalls++;
        if (loop._demo3dCtrl?.isActive?.()) {
          satDurationSec = loop._demo3dCtrl.lastDurationSec || null;
          loop._demo3dCtrl.skip?.();
        }
      }

      // Move up to 2 player squads onto reachable tiles
      const movers = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId !== 'supply_truck' && u.typeId !== 'hq_bunker' && (u.ap || 0) >= 2);
      for (const u of movers.slice(0, 2)) {
        const reach = MapEngine.getReachableTiles(s, u) || [];
        if (reach.length > 0) {
          // Pick a safe forward reachable tile
          reach.sort((a, b) => a.y - b.y);
          loop.selectUnitById(u.uid, { noCamera: true });
          loop._handleMapClick(reach[0].x, reach[0].y);
          moves++;
        }
      }

      // Fire FPV drone if alive and has ammo/target (advance toward nearest spotted enemy first if out of range!)
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'fpv_fiber' || u.typeId === 'fpv') && !u.acted && (u.ap || 0) >= 2 && (u.ammo || 0) > 0);
      if (fpv) {
        let tgts = CombatSystem.getValidAttackTargets(s, fpv) || [];
        if (tgts.length === 0 && (fpv.ap || 0) >= 3) {
          const reachFpv = MapEngine.getReachableTiles(s, fpv) || [];
          const visEn = s.units.filter((e) => e.alive && e.team === 'enemy' && (e.spotted || s.fog?.player?.[e.y]?.[e.x] === 0));
          const refE = visEn[0] || s.units.find((e) => e.alive && e.team === 'enemy');
          if (reachFpv.length > 0 && refE) {
            reachFpv.sort((a, b) => (Math.abs(a.x - refE.x) + Math.abs(a.y - refE.y)) - (Math.abs(b.x - refE.x) + Math.abs(b.y - refE.y)));
            // Pick a tile that leaves >= 2 AP for firing if possible, else closest forward tile
            const stepForFire = reachFpv.find((r) => (fpv.ap - (r.cost || 1)) >= 2) || reachFpv[0];
            loop.selectUnitById(fpv.uid, { noCamera: true });
            loop._handleMapClick(stepForFire.x, stepForFire.y);
            moves++;
            tgts = CombatSystem.getValidAttackTargets(s, fpv) || [];
          }
        }
        if (tgts.length > 0) {
          loop.selectUnitById(fpv.uid, { noCamera: true });
          loop._handleMapClick(tgts[0].x, tgts[0].y);
          fpvShots++;
          shots++;
          if (loop._demo3dCtrl?.isActive?.()) {
            loop._demo3dCtrl.skip?.();
          }
        }
      }

      // Fire 1 regular combat squad if any has a valid target
      const shooters = s.units.filter((u) => u.alive && u.team === 'player' && !u.acted && (u.ap || 0) >= 2 && u.typeId !== 'fpv' && u.typeId !== 'fpv_fiber' && u.typeId !== 'supply_truck');
      for (const u of shooters) {
        const tgts = CombatSystem.getValidAttackTargets(s, u) || [];
        if (tgts.length > 0) {
          loop.selectUnitById(u.uid, { noCamera: true });
          loop._handleMapClick(tgts[0].x, tgts[0].y);
          shots++;
          break;
        }
      }

      // Snapshot enemy HQ charges BEFORE AI turn to verify AI uses <= 1 HQ support per turn!
      const enemyHqBefore = {
        sat: s.hqSupport?.ai?.hq_satellite?.charges ?? 0,
        art: s.hqSupport?.ai?.hq_artillery?.charges ?? 0,
        mis: s.hqSupport?.ai?.hq_missile?.charges ?? 0
      };

      // End player turn cleanly and let AI execute its entire turn
      loop.endPlayerTurn();

      return { moves, shots, fpvShots, satCalls, satDurationSec, enemyHqBefore };
    }, tIdx);

    if (turnActionRes.satDurationSec != null) {
      assert.ok(
        turnActionRes.satDurationSec <= 2.15,
        `${scenarioId}: Spy Satellite PiP duration must be sped up (<= 2.15s), got ${turnActionRes.satDurationSec}s`
      );
    }

    // Wait for AI turn to finish and hand control back to player (or match over), max 25s -> 0 softlocks!
    await page.waitForFunction(
      (prevTurn) => {
        const loop = window.__gzLoop;
        if (!loop?.state) return false;
        if (loop.state.over) return true;
        return !loop.aiRunning && loop.state.activeTeam === 'player' && loop.state.turn > prevTurn;
      },
      turnBefore,
      { timeout: 25000 }
    );

    const afterTurn = await page.evaluate((beforeHq) => {
      const s = window.__gzLoop.state;
      const afterHq = {
        sat: s.hqSupport?.ai?.hq_satellite?.charges ?? 0,
        art: s.hqSupport?.ai?.hq_artillery?.charges ?? 0,
        mis: s.hqSupport?.ai?.hq_missile?.charges ?? 0
      };
      const usedSat = Math.max(0, beforeHq.sat - afterHq.sat);
      const usedArt = Math.max(0, beforeHq.art - afterHq.art);
      const usedMis = Math.max(0, beforeHq.mis - afterHq.mis);
      const hqSpent = usedSat + usedArt + usedMis;
      const qHqCount = s.aiQueue?.summary?.hqCount ?? 0;
      return {
        turn: s.turn,
        activeTeam: s.activeTeam,
        aiRunning: Boolean(window.__gzLoop.aiRunning),
        over: Boolean(s.over),
        hqSpent,
        qHqCount
      };
    }, turnActionRes.enemyHqBefore);

    const turnAiHq = Math.max(afterTurn.hqSpent, afterTurn.qHqCount);
    maxAiHqPerTurn = Math.max(maxAiHqPerTurn, turnAiHq);
    assert.ok(
      turnAiHq <= 1,
      `${scenarioId} turn ${turnBefore}: AI used ${turnAiHq} HQ abilities in one turn (must be <= 1)!`
    );
    if (!afterTurn.over) {
      assert.equal(afterTurn.activeTeam, 'player', `${scenarioId}: AI must return control to player`);
      assert.equal(afterTurn.aiRunning, false, `${scenarioId}: aiRunning must be false after AI turn`);
      assert.equal(afterTurn.turn, turnBefore + 1, `${scenarioId}: turn counter must advance cleanly`);
    }

    totalPlayerMoves += turnActionRes.moves;
    totalPlayerShots += turnActionRes.shots;
    totalFpvStrikes += turnActionRes.fpvShots;
    totalSatCalls += turnActionRes.satCalls;
    completedTurns++;
    await waitFrames(page, 2);
  }

  console.log(
    `[hard-soak] ${scenarioId.toUpperCase()} (minority/hard) PASS — spawn ${startInfo.playerCount}v${startInfo.enemyCount} (0 overlaps, 100% viewport fit @ dist=${startInfo.camDist}), turns=${completedTurns}, moves=${totalPlayerMoves}, shots=${totalPlayerShots}, fpv=${totalFpvStrikes}, sat=${totalSatCalls}, maxAiHq/turn=${maxAiHqPerTurn}`
  );
}

async function main() {
  const serverProc = spawn(process.execPath, ['scripts/dev_server.mjs'], {
    cwd: ROOT,
    env: { ...process.env, GZ_PORT: String(PORT) },
    stdio: 'ignore'
  });

  let browser;
  const pageErrors = [];
  const consoleErrors = [];

  try {
    await waitForServer(URL);
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist'
      ]
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 15000 });
    await waitFrames(page, 4);

    // 3 maps on Maximum Difficulty (`minority` / Hard AI)
    await verifyMapHardSoak(page, 'bakhmut', 4, 'roaming_arty');
    await verifyMapHardSoak(page, 'free_battle', 4, 'ew_fortress');
    await verifyMapHardSoak(page, 'avdiivka', 3, 'crossfire_atgm');

    assert.equal(pageErrors.length, 0, `Unexpected pageerror(s):\n${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console.error(s):\n${consoleErrors.join('\n')}`);
    console.log('[hard-soak] ALL 3 MAX-DIFFICULTY MAPS PASSED (0 softlocks, AI HQ <= 1/turn, 100% viewport fit, 0 errors)!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[hard-soak] FAIL:', err);
  process.exit(1);
});

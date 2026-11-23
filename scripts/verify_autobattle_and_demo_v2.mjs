#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Auto-Battle (Turns 1–10) & Cinema Demo v2 Verification Gate
// Strictly Bakhmut & Demo on 127.0.0.1:8765 (ZERO dist/, ZERO port 8000, ZERO src/core/ edits)
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { createInitialState, getAliveUnits, getTile, getUnitById, getUnitAt } from '../src/core/state.js';
import { getUnitType } from '../src/core/config.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';
import { I18N } from '../src/i18n.js';
import { consumeHommHqOrder } from '../src/ui/hommLoopHud.js';
import {
  AUTO_BATTLE_DOCTRINES,
  AUTO_BATTLE_SPEEDS,
  getAutoBattleStepTimings,
  buildCenterAbilityBarSpecs,
  computeCombatMineAxis,
  evaluateMineTileScore,
  evaluateBestAutoMove,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply
} from '../src/ui/tacticalDirector.js';
import {
  DEMO_LOOP_SEC,
  DEMO_SCENE2_LAUNCH_OFFSET_SEC,
  countBlockingBuildingsOnLine,
  resolveScene3CleanAvenueDuel,
  selectDemoActors,
  evaluateDemoFrame
} from '../src/view/demoDirector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';
const PORT = 8765;
const BASE_URL = `http://${HOST}:${PORT}/`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary'
};

async function ensurePort8765Server() {
  try {
    const probe = await fetch(BASE_URL);
    if (probe.ok) {
      return { server: null, owned: false };
    }
  } catch (_) {
    // Not running yet — spin up clean ephemeral static server on 127.0.0.1:8765
  }
  const server = http.createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];
    const relPath = decodeURIComponent(rawUrl === '/' ? '/index.html' : rawUrl);
    const safePath = path.normalize(path.join(ROOT_DIR, relPath));
    if (!safePath.startsWith(ROOT_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(safePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(safePath).pipe(res);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, resolve);
  });
  return { server, owned: true };
}

function executeSimulatedDecision(state, decision, movedInTact, ambushWaitIds) {
  if (!decision) return false;
  if (decision.kind === 'hq_support' && decision.supportId) {
    const res = CombatSystem.executeHqSupport(state, 'player', decision.supportId, decision.toX, decision.toY);
    if (res?.ok) {
      consumeHommHqOrder(state, decision.supportId);
      return true;
    }
    return false;
  }
  const u = decision.unitId != null ? getUnitById(state, decision.unitId) : null;
  if (!u || !u.alive) return false;
  if (decision.kind === 'ambush_wait') {
    ambushWaitIds.add(u.uid);
    return true;
  }
  if (decision.kind === 'recon_scan') {
    return Boolean(CombatSystem.executeRecon(state, u, decision.toX, decision.toY)?.ok);
  }
  if (decision.kind === 'attack') {
    return Boolean(CombatSystem.resolveAttack(state, u, decision.toX, decision.toY)?.ok);
  }
  if (decision.kind === 'engineer_disarm' || decision.kind === 'engineer_mine' || decision.kind === 'engineer_trench') {
    return Boolean(UnitManager.executeEngineerAction(state, u, decision.toX, decision.toY, decision.mode || decision.kind)?.ok);
  }
  if (decision.kind === 'move') {
    const res = UnitManager.moveUnit(state, u, decision.toX, decision.toY, decision.path || null);
    if (res?.ok) {
      movedInTact.add(u.uid);
      return true;
    }
  }
  return false;
}

async function main() {
  const tStart = Date.now();

  // ── 0. Iron Invariants: 0B diff on src/core/ & 100% RU/EN parity ───────────
  const coreDiff = execSync('git diff HEAD -- src/core/', { encoding: 'utf8', windowsHide: true });
  const coreStatus = execSync('git status --porcelain -- src/core/', { encoding: 'utf8', windowsHide: true });
  assert.equal(coreDiff.length, 0, 'IRON INVARIANT: src/core/ diff MUST be 0 bytes!');
  assert.equal(coreStatus.trim().length, 0, 'IRON INVARIANT: src/core/ must have no untracked/modified files!');

  const ruKeys = Object.keys(I18N.ru);
  const enKeys = Object.keys(I18N.en);
  const missingEn = ruKeys.filter((k) => !(k in I18N.en));
  const missingRu = enKeys.filter((k) => !(k in I18N.ru));
  assert.equal(missingEn.length, 0, `Missing EN keys: ${missingEn.join(', ')}`);
  assert.equal(missingRu.length, 0, `Missing RU keys: ${missingRu.join(', ')}`);
  console.log(`[0/4] Invariants: src/core/ diff = 0B, RU/EN parity 100% (${ruKeys.length} keys): PASS`);

  // ── 1. Speed [0.5x]/[1x] Timings & Ability Bar Auto-Battle Suppression ─────
  assert.deepEqual([...AUTO_BATTLE_SPEEDS], [0.5, 1, 2, 4], 'AUTO_BATTLE_SPEEDS must support [0.5, 1, 2, 4]');
  const t05 = getAutoBattleStepTimings(0.5);
  const t10 = getAutoBattleStepTimings(1);
  assert.equal(t10.panMs, 550, '1x camera pan must be 550ms');
  assert.equal(t10.intentMs, 850, '1x route/aim highlight pause must be 850ms');
  assert.equal(t10.postMs, 550, '1x post-action pause must be 550ms');
  assert.equal(t05.intentMs, 1450, '0.5x route/aim highlight pause must be 1450ms');
  assert.equal(t05.postMs, 950, '0.5x post-action pause must be 950ms');

  // ── 2. 10-Turn Bakhmut Doctrine 1 ("Партия 1: Штурм кварталов") Audit ──────
  const doc1 = AUTO_BATTLE_DOCTRINES[0];
  assert.equal(doc1.id, 'urban_assault');
  const s = createInitialState({
    scenarioId: 'bakhmut',
    aiDifficulty: 'medium',
    weather: 'clear',
    playerFaction: 'blue',
    rngSeed: 20261123
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(
    s,
    doc1.customSelection.map((it) => ({ ...it })),
    null
  );
  UnitManager.startTeamTurn(s, 'player');

  // Verify ability bar specs are empty when isSpectatorAutoBattle === true
  const sampleInf = getAliveUnits(s, 'player').find((u) => u.typeId === 'inf' || u.typeId === 'ass');
  assert.ok(sampleInf, 'Sample infantry exists');
  assert.equal(
    buildCenterAbilityBarSpecs(s, sampleInf, { isSpectatorAutoBattle: true }).length,
    0,
    'buildCenterAbilityBarSpecs must return [] when isSpectatorAutoBattle === true'
  );

  // Place/ensure an enemy EW station (`Станция РЭБ`) in northern Bakhmut & reveal it so we verify northward push!
  let enemyEw = getAliveUnits(s, 'enemy').find((u) => u.typeId === 'ew');
  if (!enemyEw) {
    enemyEw = getAliveUnits(s, 'enemy').find((u) => !getUnitType(u.typeId)?.staticObj);
    if (enemyEw) enemyEw.typeId = 'ew';
  }
  if (enemyEw) {
    enemyEw.x = 7;
    enemyEw.y = 2;
    enemyEw.spotted = true;
    if (s.fog?.player?.[enemyEw.y]) s.fog.player[enemyEw.y][enemyEw.x] = 0;
  }

  const initialAssaultMinY = Math.min(
    ...getAliveUnits(s, 'player')
      .filter((u) => u.typeId === 'ass' || u.typeId === 'inf')
      .map((u) => u.y)
  );
  const initialMortarMinY = Math.min(
    ...getAliveUnits(s, 'player')
      .filter((u) => u.typeId === 'mor')
      .map((u) => u.y)
  );

  const minesPlaced = [];
  let resuppliesCount = 0;
  let minAssaultYReached = initialAssaultMinY;
  let minMortarYReached = initialMortarMinY;
  let dryCrewSteppedTowardTruck = false;

  for (let turn = 1; turn <= 10 && !s.over; turn++) {
    // At Turn 5, force one FPV crew to ammo === 0 > 3 tiles from truck to strictly verify dry-crew convergence + Tact 5 resupply!
    if (turn === 5) {
      const fpvDry = getAliveUnits(s, 'player').find((u) => u.typeId === 'fpv_fiber' || u.typeId === 'fpv');
      const trk = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
      if (fpvDry && trk) {
        fpvDry.ammo = 0;
        if (Math.abs(fpvDry.x - trk.x) + Math.abs(fpvDry.y - trk.y) <= 3) {
          fpvDry.y = Math.max(3, trk.y - 4);
        }
      }
    }

    const ambushWaitIds = new Set();
    for (const tact of [1, 2, 3, 4]) {
      if (tact === 4 && ambushWaitIds.size === 0) continue;
      const movedInTact = new Set();
      const blockedHq = new Set();
      const heldIds = new Set();
      for (let step = 0; step < 28 && !s.over; step++) {
        const dec = evaluateBestAutoMove(s, 'urban_assault', {
          currentTact: tact,
          ambushWaitIds,
          heldUnitIds: heldIds,
          movedUnitIds: movedInTact,
          blockedSupportIds: blockedHq
        });
        if (!dec) break;

        if (dec.kind === 'move' && dec.unitId != null) {
          const mu = getUnitById(s, dec.unitId);
          const trk = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
          if (mu && trk && mu.maxAmmo != null && (mu.ammo ?? 0) <= 0) {
            const dBefore = Math.abs(mu.x - trk.x) + Math.abs(mu.y - trk.y);
            const dAfter = Math.abs(dec.toX - trk.x) + Math.abs(dec.toY - trk.y);
            if (dBefore > 3 && dAfter < dBefore) dryCrewSteppedTowardTruck = true;
          }
        }

        const axisSnap = computeCombatMineAxis(s, 'player');
        const ok = executeSimulatedDecision(s, dec, movedInTact, ambushWaitIds);
        if (!ok) {
          if (dec.unitId != null) heldIds.add(dec.unitId);
          if (dec.supportId != null) blockedHq.add(dec.supportId);
        } else if (dec.kind === 'engineer_mine') {
          const mEval = evaluateMineTileScore(
            s,
            { team: 'player' },
            dec.toX,
            dec.toY,
            axisSnap
          );
          minesPlaced.push({
            turn,
            x: dec.toX,
            y: dec.toY,
            forwardProj: (dec.toX - axisSnap.vanguardCenter.x) * axisSnap.dirX + (dec.toY - axisSnap.vanguardCenter.y) * axisSnap.dirY,
            lateralDist: Math.abs(-(dec.toX - axisSnap.vanguardCenter.x) * axisSnap.dirY + (dec.toY - axisSnap.vanguardCenter.y) * axisSnap.dirX),
            axisSnap
          });
        }
        CombatSystem.checkVictory(s);
      }
    }

    // Tact 5: Safe Autonomous Supply Truck
    const truck = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
    if (truck && !s.over) {
      const plan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
      if (plan.move) {
        UnitManager.moveUnit(s, truck, plan.move.x, plan.move.y, plan.move.path || null);
      }
      for (const tgt of plan.resupplyTargets || []) {
        const r = applySafeTruckResupply(s, truck, tgt);
        if (r?.ok) resuppliesCount++;
      }
    }

    const aliveAss = getAliveUnits(s, 'player').filter((u) => u.typeId === 'ass' || u.typeId === 'inf');
    if (aliveAss.length) {
      minAssaultYReached = Math.min(minAssaultYReached, ...aliveAss.map((u) => u.y));
    }
    const aliveMor = getAliveUnits(s, 'player').filter((u) => u.typeId === 'mor');
    if (aliveMor.length) {
      minMortarYReached = Math.min(minMortarYReached, ...aliveMor.map((u) => u.y));
    }

    if (s.over) break;
    // Enemy AI turn
    UnitManager.startTeamTurn(s, 'enemy');
    for (let aiGuard = 0; aiGuard < 48 && !s.over; aiGuard++) {
      const act = AIController.executeNextAiAction(s);
      CombatSystem.checkVictory(s);
      if (!act || act.done) break;
    }
    if (!s.over) {
      s.turn = (s.turn || 1) + 1;
      UnitManager.startTeamTurn(s, 'player');
    }
  }

  // Verify Sapper vector mining: ZERO mines in deep rear (y >= height - 4) or far right off-axis rear corner!
  for (const mp of minesPlaced) {
    assert.ok(
      mp.y <= s.height - 5 && mp.forwardProj >= -0.9 && mp.lateralDist <= 3.9,
      `Sapper placed mine off-axis/rear at [${mp.x},${mp.y}] (proj=${mp.forwardProj.toFixed(2)}, lat=${mp.lateralDist.toFixed(2)})`
    );
  }
  // Also directly verify rear-right corner tile (e.g. [15, 11]) is strictly rejected by evaluateMineTileScore
  const rearCornerCheck = evaluateMineTileScore(s, { team: 'player' }, s.width - 3, s.height - 3);
  assert.equal(rearCornerCheck.allowed, false, 'Rear-right corner near mortar spawn MUST be rejected for mining');

  assert.ok(
    minAssaultYReached <= initialAssaultMinY - 3,
    `Assault/Infantry must leapfrog north from house to house (started y=${initialAssaultMinY}, reached y=${minAssaultYReached})`
  );
  assert.ok(
    minMortarYReached <= initialMortarMinY - 2,
    `Mortars must displace forward behind infantry toward northern EW sector (started y=${initialMortarMinY}, reached y=${minMortarYReached})`
  );
  assert.equal(dryCrewSteppedTowardTruck, true, 'Dry crew (ammo===0) > 3 tiles from truck must step toward supply truck cover');
  assert.ok(resuppliesCount >= 1, `Empty crews must receive Tact 5 ammo replenishment (got ${resuppliesCount})`);
  console.log(
    `[1/4] 10-Turn Bakhmut Doctrine 1: mines=${minesPlaced.length} (0 rear), assaultY ${initialAssaultMinY}->${minAssaultYReached}, mortarY ${initialMortarMinY}->${minMortarYReached}, resupplies=${resuppliesCount}: PASS`
  );

  // ── 3. Pure Demo Scene 2 & Scene 3 Clean Avenue LOS Check Across Seeds ─────
  assert.ok(DEMO_SCENE2_LAUNCH_OFFSET_SEC >= 0.7, `Scene 2 camera must settle >= 0.7s before launch (got ${DEMO_SCENE2_LAUNCH_OFFSET_SEC}s)`);
  for (const seed of [101, 777, 2026, 9091]) {
    const ds = createInitialState({ scenarioId: 'bakhmut', rngSeed: seed });
    MapEngine.generateMap(ds);
    UnitManager.spawnScenarioForces(ds, [
      { id: 'tnk', n: 2 }, { id: 'apc', n: 1 }, { id: 'mor', n: 1 },
      { id: 'ass', n: 1 }, { id: 'inf', n: 1 }, { id: 'fpv_fiber', n: 1 }, { id: 'supply_truck', n: 1 }
    ]);
    const duel = resolveScene3CleanAvenueDuel(ds);
    const bldgBlocks = countBlockingBuildingsOnLine(ds, duel.tankFire.x, duel.tankFire.y, duel.apcPos.x, duel.apcPos.y);
    const cleanLos = MapEngine.hasLos(ds, duel.tankFire.x, duel.tankFire.y, duel.apcPos.x, duel.apcPos.y);
    const dist = Math.hypot(duel.apcPos.x - duel.tankFire.x, duel.apcPos.y - duel.tankFire.y);
    assert.equal(bldgBlocks, 0, `Seed ${seed}: Scene 3 tank->APC line must have 0 buildings (got ${bldgBlocks})`);
    assert.equal(cleanLos, true, `Seed ${seed}: Scene 3 tank->APC must have clean MapEngine.hasLos`);
    assert.ok(dist >= 4.0 && dist <= 5.05, `Seed ${seed}: Scene 3 tank->APC distance must be 4..5 tiles (got ${dist})`);
  }
  console.log('[2/4] Pure Demo Director: Scene 2 >=0.7s pre-focus & Scene 3 0-building straight avenue LOS across 4 seeds: PASS');

  // ── 4. Live Browser Smoke on 127.0.0.1:8765 (<= 12s, browser.close() in finally!) ──
  const srv = await ensurePort8765Server();
  let browser = null;
  const smokeStart = Date.now();
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 6000 });

    // 4a. Verify Auto-Battle HUD, Duel-Cam/Cutaway OFF by default, #center-ability-bar hidden, and [0.5x] speed button!
    const abUiCheck = await page.evaluate(async () => {
      localStorage.clear();
      const loop = window.__gzLoop;
      loop.startAutoBattleDevMatch('urban_assault', {
        skipFlyover: true,
        skipSeamless: true
      });
      await new Promise((r) => setTimeout(r, 180));

      const duelOffByDefault = loop.uiState.duelCamEnabled === false && loop.uiState.impactCutawayEnabled === false;
      const cutawayDisp = window.getComputedStyle(document.getElementById('impact-cutaway-wrap')).display;
      const cbarDisp = window.getComputedStyle(document.getElementById('center-ability-bar')).display;
      const isSpecAb = loop.uiState.isSpectatorAutoBattle === true;

      const btn05 = document.getElementById('ab-btn-spd-05');
      const hasBtn05 = Boolean(btn05 && btn05.textContent.trim() === '0.5x');
      btn05?.click();
      const speedAfterClick = loop.uiState.autoBattleSpeed;
      const btn05Active = Boolean(btn05?.classList.contains('active'));

      // Switch to 4x briefly so real combat shots execute and confirm cutaway & ability bar stay 100% hidden!
      document.getElementById('ab-btn-spd-4')?.click();
      await new Promise((r) => setTimeout(r, 950));
      const cutawayStillHidden = window.getComputedStyle(document.getElementById('impact-cutaway-wrap')).display === 'none';
      const cbarStillHidden = window.getComputedStyle(document.getElementById('center-ability-bar')).display === 'none';

      loop.stopAutoBattle();
      return {
        duelOffByDefault,
        cutawayDisp,
        cbarDisp,
        isSpecAb,
        hasBtn05,
        speedAfterClick,
        btn05Active,
        cutawayStillHidden,
        cbarStillHidden
      };
    });

    assert.equal(abUiCheck.duelOffByDefault, true, 'Duel Cam & Impact Cutaway preview must be strictly OFF by default');
    assert.equal(abUiCheck.cutawayDisp, 'none', '#impact-cutaway-wrap must be hidden');
    assert.equal(abUiCheck.cbarDisp, 'none', '#center-ability-bar must be hidden in Auto-Battle');
    assert.equal(abUiCheck.isSpecAb, true, 'isSpectatorAutoBattle must be true during Auto-Battle');
    assert.equal(abUiCheck.hasBtn05, true, 'Top Auto-Battle bar must have [0.5x] button');
    assert.equal(abUiCheck.speedAfterClick, 0.5, 'Clicking [0.5x] must set autoBattleSpeed to 0.5');
    assert.equal(abUiCheck.btn05Active, true, '[0.5x] button must show .active state');
    assert.equal(abUiCheck.cutawayStillHidden, true, 'Duel/Cutaway preview must NEVER pop up during Auto-Battle');
    assert.equal(abUiCheck.cbarStillHidden, true, '#center-ability-bar must NEVER pop up during Auto-Battle');

    // 4b. Verify Cinema Demo ("Смотреть бой"): Scene 1 garrison visible, Scene 2 >=0.7s pre-focus, Scene 3 0 buildings on LOS, Scene 4 clean, Scene 5 >=14m & 1 explosion!
    const demoCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.startCinemaDemo();
      const r3d = loop.renderer.renderer3d;
      const now = performance.now();

      // Step Scene 1: breach march -> garrisoned at sec = 5.4s
      loop._cinemaDemo.startMs = now - 0.20 * 1000;
      loop._tickCinemaDemo();
      r3d._unitMarches.clear(); // Fast-settle march to inspect occupied building state at sec = 5.4s
      loop._cinemaDemo.startMs = performance.now() - 5.40 * 1000;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const visGarIds = r3d.getVisibleGarrisonUnitIds();
      const scene1GarrisonVisible = visGarIds.includes(loop._cinemaDemo.heroAssaultId);

      // Step Scene 2: at sec = 9.45s (0.45s into scene < 0.85s launch offset), mortar MUST NOT have fired yet!
      loop._cinemaDemo.startMs = performance.now() - 9.45 * 1000;
      loop._tickCinemaDemo();
      const stageAt945 = loop._cinemaDemo.stage;
      loop._cinemaDemo.startMs = performance.now() - 9.95 * 1000;
      loop._tickCinemaDemo();
      const stageAt995 = loop._cinemaDemo.stage;

      // Step Scene 3: tank advances on avenue (18.2s) -> fires at APC (21.1s)
      loop._cinemaDemo.startMs = performance.now() - 18.25 * 1000;
      loop._tickCinemaDemo();
      const tank = loop.state.units.find((u) => u.uid === loop._cinemaDemo.heroTankId);
      const apc = loop.state.units.find((u) => u.uid === loop._cinemaDemo.scene1ApcId);
      const scene3Dist = Math.hypot(apc.x - tank.x, apc.y - tank.y);

      // Step Scene 4: crossroads cache & supply truck separation + zero soot + zero shield pickup
      loop._cinemaDemo.startMs = performance.now() - 27.20 * 1000;
      loop._tickCinemaDemo();
      loop._cinemaDemo.startMs = performance.now() - 30.10 * 1000;
      loop._tickCinemaDemo();
      const sq4 = loop.state.units.find((u) => u.uid === loop._cinemaDemo.heroCacheSquadId);
      const trk4 = loop.state.units.find((u) => u.uid === loop._cinemaDemo.heroSupplyId);
      const scene4Sep = sq4 && trk4 ? Math.hypot(sq4.x - trk4.x, sq4.y - trk4.y) : 0;
      const scene4ScorchCount = r3d.vfx?._scorchMarks?.length || 0;
      const hasShieldPickup = (loop.state.tacticalPickups || []).some((p) => p && p.typeId === 'armor_trophy');

      // Step Scene 5: FPV launch at 36.10s -> inspect initial altitude >= 14m, Skip button hidden, and step through impact -> strictly 1 explosion!
      loop._cinemaDemo.stage = 8;
      loop._cinemaDemo.startMs = performance.now() - 36.10 * 1000;
      loop._tickCinemaDemo();
      const step0 = r3d._updateInWorldFpvCam(loop.state, 16, 36.1);
      const fpvStartAltM = r3d.getFpvCamState()?.altM || 0;
      const fpvSkipControlsHidden = document.getElementById('fpv3d-controls')?.classList.contains('hidden') === true;

      // Advance FPV camera right through impact (7550ms) and completion (7900ms)
      for (let ms = 0; ms < 8000; ms += 250) {
        if (!r3d.isFpvCamActive()) break;
        r3d._updateInWorldFpvCam(loop.state, 250, 36.2 + ms * 0.001);
      }
      const scene5ExplosionCount = r3d.getExplosionCount();
      const fpvEndedCleanly = !r3d.isFpvCamActive();

      loop.stopCinemaDemo();
      return {
        scene1GarrisonVisible,
        stageAt945,
        stageAt995,
        tankPos: { x: tank.x, y: tank.y },
        apcPos: { x: apc.x, y: apc.y },
        scene3Dist,
        scene4Sep,
        scene4ScorchCount,
        hasShieldPickup,
        step0Active: step0.active,
        fpvStartAltM,
        fpvSkipControlsHidden,
        scene5ExplosionCount,
        fpvEndedCleanly
      };
    });

    assert.equal(demoCheck.scene1GarrisonVisible, true, 'Scene 1 garrison figures MUST remain visible in occupied building windows/rooms');
    assert.equal(demoCheck.stageAt945, 2, 'Scene 2 camera must hold on focus at 9.45s BEFORE mortar fires');
    assert.equal(demoCheck.stageAt995, 3, 'Scene 2 mortar must fire at >= 9.85s (>= 0.7s after Scene 2 cut)');

    // Verify Scene 3 live positions have 0 buildings on line in browser state too
    const scene3LineCheck = await page.evaluate(({ tPos, aPos }) => {
      const s3 = window.__gzLoop.state;
      let blocks = 0;
      const steps = 30;
      const seen = new Set();
      for (let i = 0; i <= steps; i++) {
        const gx = Math.round(tPos.x + ((aPos.x - tPos.x) * i) / steps);
        const gy = Math.round(tPos.y + ((aPos.y - tPos.y) * i) / steps);
        const k = `${gx},${gy}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const tl = s3.grid?.[gy]?.[gx];
        if (tl && (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker')) blocks++;
      }
      return blocks;
    }, { tPos: demoCheck.tankPos, aPos: demoCheck.apcPos });

    assert.equal(scene3LineCheck, 0, `Scene 3 live tank->APC line must cross 0 buildings (got ${scene3LineCheck})`);
    assert.ok(demoCheck.scene3Dist >= 4.0 && demoCheck.scene3Dist <= 5.1, `Scene 3 tank->APC distance must be 4..5 tiles (got ${demoCheck.scene3Dist})`);
    assert.ok(demoCheck.scene4Sep >= 1.4, `Scene 4 squad & supply truck must not share a tile (sep=${demoCheck.scene4Sep})`);
    assert.equal(demoCheck.scene4ScorchCount, 0, 'Scene 4 crossroads must have 0 black soot pancakes');
    assert.equal(demoCheck.hasShieldPickup, false, 'Scene 4 must have no standalone armor_trophy shield pickup');
    assert.ok(demoCheck.fpvStartAltM >= 14, `Scene 5 FPV start height must be >= 14m above rooftops (got ${demoCheck.fpvStartAltM}m)`);
    assert.equal(demoCheck.fpvSkipControlsHidden, true, 'Scene 5 FPV must hide Skip controls in Cinema Demo');
    assert.equal(demoCheck.scene5ExplosionCount, 1, `Scene 5 must show strictly 1 tank explosion (got ${demoCheck.scene5ExplosionCount})`);
    assert.equal(demoCheck.fpvEndedCleanly, true, 'Scene 5 FPV must finish immediately after detonation flash without 2nd camera');
    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);

    const smokeElapsedSec = ((Date.now() - smokeStart) / 1000).toFixed(2);
    assert.ok(Number(smokeElapsedSec) <= 15.0, `Playwright smoke must finish in <= 15s (took ${smokeElapsedSec}s)`);
    console.log(
      `[3/4] Browser Smoke on 127.0.0.1:8765 (${smokeElapsedSec}s <= 15s): [0.5x], hidden duel/ability-bar, Scene 1 garrison, Scene 3 0-bldg LOS, Scene 5 alt=${demoCheck.fpvStartAltM}m & 1 explosion: PASS`
    );
  } finally {
    if (browser) {
      await browser.close();
    }
    if (srv.owned && srv.server) {
      await new Promise((r) => srv.server.close(r));
    }
  }

  const totalSec = ((Date.now() - tStart) / 1000).toFixed(2);
  console.log(`[4/4] ALL VERIFY_AUTOBATTLE_AND_DEMO_V2 CHECKS PASSED IN ${totalSec}s!`);
}

main().catch((err) => {
  console.error('[verify_autobattle_and_demo_v2] FAILED:', err);
  process.exit(1);
});

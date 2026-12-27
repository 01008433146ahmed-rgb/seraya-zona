#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Queue 4/5 Automated Verification:
//   1. Enemy armor & escort differentiation across difficulty tiers (`easy`/`advantage`,
//      `medium`/`parity`, `hard`/`minority`) on Bakhmut (`18x14`), with 0 spawns on `y >= 7`.
//   2. 10 full combat turns across all 3 difficulty tiers x 2 seeds x 2 twin runs:
//      - `byteIdentical === true` (100% deterministic `src/core/` simulation)
//      - `maxAiTurnComputeMs <= 25 ms` (0 freezes / infinite loops)
//      - Active enemy armor & maneuver advance from `y <= 2` into `>= 2` distinct flanking
//        corridors (`x = 6` West Flank, `x = 10` Center-Right, `x = 14` East Flank) at `y >= 4`.
//   3. Single-process Chromium ANGLE D3D11 (`1920x1080`, GTX 1080 Ti) render check on an active
//      enemy armor flanking turn:
//      - `p95FrameMs <= 16.8 ms` over 120 live rAF frames (separate from `readPixels`)
//      - 0 console / WebGL / enemy mesh errors
//      - Saves `.research/refs/q10_ai_armor_flanking_d3d11.png`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { chromium } from 'playwright';

import { getUnitType } from '../src/core/config.js';
import { serializeState, getAliveUnits } from '../src/core/state.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { runAiTurnSync } from '../src/core/ai.js';

const ROOT = process.cwd();
const REFS_DIR = path.join(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const HEADLESS_ONLY = process.argv.includes('--headless-only');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
        const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
        const full = path.resolve(rootDir, rel);
        if (!full.startsWith(path.resolve(rootDir))) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        fs.createReadStream(full).pipe(res);
      } catch (err) {
        res.writeHead(500);
        res.end(String(err));
      }
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function classifyFlankCorridor(x) {
  if (x <= 7) return 'west_flank_x6';
  if (x >= 12) return 'east_flank_x14';
  return 'center_flank_x10';
}

function summarizeEnemyRoster(state) {
  const counts = { tnk: 0, apc: 0, tec: 0, ass: 0, inf: 0, atg: 0, mor: 0, ew: 0, fpv_fiber: 0, mrl: 0 };
  const armorCoords = [];
  let maxEnemyStartY = 0;
  for (const u of state.units) {
    if (!u || !u.alive || u.team !== 'enemy' || u.typeId === 'hq_bunker') continue;
    counts[u.typeId] = (counts[u.typeId] || 0) + 1;
    if (u.y > maxEnemyStartY) maxEnemyStartY = u.y;
    const ut = getUnitType(u.typeId);
    if (ut?.category === 'armor') {
      armorCoords.push({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, lane: classifyFlankCorridor(u.x) });
    }
  }
  armorCoords.sort((a, b) => a.x - b.x || a.uid - b.uid);
  const armorSig = `tnk:${counts.tnk}|apc:${counts.apc}|tec:${counts.tec}`;
  return { counts, armorCoords, armorSig, maxEnemyStartY };
}

function simulateTenCombatTurns(launchOpts) {
  const state = UnitManager.createScenarioBattle({
    scenarioId: 'bakhmut',
    weather: 'clear',
    playerFaction: 'blue',
    ...launchOpts
  });

  const initialArmor = state.units
    .filter((u) => u && u.alive && u.team === 'enemy' && getUnitType(u.typeId)?.category === 'armor')
    .map((u) => ({ uid: u.uid, typeId: u.typeId, startX: u.x, startY: u.y }));

  for (const ia of initialArmor) {
    assert.ok(ia.startY <= 2, `Enemy armor ${ia.typeId}#${ia.uid} must start at y <= 2 (got y=${ia.startY})`);
  }

  let maxEnemyAiMs = 0;
  let totalEnemyMoves = 0;
  let totalEnemyAttacks = 0;
  const armorCorridorsEnteredAtY4 = new Set();
  const groupCorridorsEnteredAtY4 = new Set();
  const advancedArmorUids = new Set();
  const turnSnapshots = [];

  for (let turn = 1; turn <= 10 && !state.over; turn++) {
    // Player side executes tactical AI turn so a real 10-turn combined-arms battle unfolds
    runAiTurnSync(state, 'player');
    UnitManager.endTeamTurn(state, 'player');
    CombatSystem.checkVictory(state);
    if (state.over) break;

    UnitManager.startTeamTurn(state, 'enemy');
    const t0 = performance.now();
    const aiRes = runAiTurnSync(state, 'enemy');
    const elapsedMs = performance.now() - t0;
    if (elapsedMs > maxEnemyAiMs) maxEnemyAiMs = elapsedMs;

    assert.equal(aiRes.ok, true, `AI turn ${turn} failed to complete cleanly`);
    assert.ok(aiRes.actions.length < 180, `AI turn ${turn} exceeded step guard (${aiRes.actions.length})`);
    totalEnemyMoves += aiRes.summary?.moveCount || 0;
    totalEnemyAttacks += aiRes.summary?.attackCount || 0;

    const enemyArmorNow = [];
    for (const u of getAliveUnits(state, 'enemy')) {
      if (u.typeId === 'hq_bunker') continue;
      const ut = getUnitType(u.typeId);
      if (u.y >= 4) {
        const lane = classifyFlankCorridor(u.x);
        groupCorridorsEnteredAtY4.add(lane);
        if (ut?.category === 'armor') {
          armorCorridorsEnteredAtY4.add(lane);
          advancedArmorUids.add(u.uid);
        }
      }
      if (ut?.category === 'armor') {
        enemyArmorNow.push({
          uid: u.uid,
          typeId: u.typeId,
          x: u.x,
          y: u.y,
          hp: u.hp,
          lane: classifyFlankCorridor(u.x),
          entrenched: Boolean(u.entrenched)
        });
      }
    }

    turnSnapshots.push({
      turn,
      elapsedMs: +elapsedMs.toFixed(2),
      enemyArmorNow
    });

    UnitManager.endTeamTurn(state, 'enemy');
    CombatSystem.checkVictory(state);
    if (!state.over && turn < 10) {
      state.turn += 1;
      UnitManager.startTeamTurn(state, 'player');
    }
  }

  const serialized = serializeState(state);
  const sha256 = createHash('sha256').update(serialized).digest('hex');

  return {
    sha256,
    serializedBytes: serialized.length,
    finalTurn: state.turn,
    over: state.over,
    winner: state.winner,
    maxEnemyAiMs: +maxEnemyAiMs.toFixed(2),
    totalEnemyMoves,
    totalEnemyAttacks,
    initialArmor,
    advancedArmorCount: advancedArmorUids.size,
    armorCorridorsEnteredAtY4: [...armorCorridorsEnteredAtY4].sort(),
    groupCorridorsEnteredAtY4: [...groupCorridorsEnteredAtY4].sort(),
    turnSnapshots
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// PART 1: ENEMY ARMOR PROGRESSION BY DIFFICULTY (BOTH `operationDifficulty` & `aiDifficulty`)
// ═══════════════════════════════════════════════════════════════════════════
const opEasy = summarizeEnemyRoster(UnitManager.createScenarioBattle({ scenarioId: 'bakhmut', operationDifficulty: 'advantage', rngSeed: 20260401 }));
const opMed = summarizeEnemyRoster(UnitManager.createScenarioBattle({ scenarioId: 'bakhmut', operationDifficulty: 'parity', rngSeed: 20260401 }));
const opHard = summarizeEnemyRoster(UnitManager.createScenarioBattle({ scenarioId: 'bakhmut', operationDifficulty: 'minority', rngSeed: 20260401 }));

const aiEasy = summarizeEnemyRoster(UnitManager.createScenarioBattle({ scenarioId: 'bakhmut', aiDifficulty: 'easy', rngSeed: 20260401 }));
const aiMed = summarizeEnemyRoster(UnitManager.createScenarioBattle({ scenarioId: 'bakhmut', aiDifficulty: 'medium', rngSeed: 20260401 }));
const aiHard = summarizeEnemyRoster(UnitManager.createScenarioBattle({ scenarioId: 'bakhmut', aiDifficulty: 'hard', rngSeed: 20260401 }));

console.log('[ARMOR_BY_DIFFICULTY]', {
  easy_advantage: { sig: opEasy.armorSig, armorCoords: opEasy.armorCoords, maxEnemyStartY: opEasy.maxEnemyStartY },
  medium_parity: { sig: opMed.armorSig, armorCoords: opMed.armorCoords, maxEnemyStartY: opMed.maxEnemyStartY },
  hard_minority: { sig: opHard.armorSig, armorCoords: opHard.armorCoords, maxEnemyStartY: opHard.maxEnemyStartY },
  directAiTiers: { easy: aiEasy.armorSig, medium: aiMed.armorSig, hard: aiHard.armorSig }
});

// Verify Starter / Easy: light wheeled/BTR support (0 tanks, 1 APC + 1 wheeled technical) + deep infantry ambushes
assert.equal(opEasy.counts.tnk, 0, 'Easy/Advantage must spawn 0 heavy tanks');
assert.equal(opEasy.counts.apc, 1, 'Easy/Advantage must spawn 1 BTR support vehicle');
assert.equal(opEasy.counts.tec, 1, 'Easy/Advantage must spawn 1 light wheeled technical');
assert.ok(opEasy.counts.inf >= 3 && opEasy.counts.ass >= 2, 'Easy/Advantage must emphasize infantry ambushes in depth');
assert.equal(aiEasy.armorSig, opEasy.armorSig, 'Direct aiDifficulty=easy must match starter armor profile');

// Verify Standard / Medium: balanced 1 Tank + 1 BTR on separated northern flank approaches
assert.equal(opMed.counts.tnk, 1, 'Medium/Parity must spawn 1 support tank');
assert.equal(opMed.counts.apc, 1, 'Medium/Parity must spawn 1 BTR');
assert.ok(
  Math.abs(opMed.armorCoords[0].x - opMed.armorCoords[1].x) >= 4,
  `Medium/Parity armor must deploy on separated northern flanks (got x=${opMed.armorCoords.map((a) => a.x).join(',')})`
);
assert.equal(aiMed.armorSig, opMed.armorSig, 'Direct aiDifficulty=medium must match standard armor profile');

// Verify High / Hard: reinforced 2 Tanks + 1 escort BTR across separated flanks + coordinated RPG/assault escort
assert.equal(opHard.counts.tnk, 2, 'Hard/Minority must spawn 2 tanks');
assert.equal(opHard.counts.apc, 1, 'Hard/Minority must spawn 1 escort BTR');
assert.ok(opHard.counts.ass >= 3, 'Hard/Minority must include >= 3 coordinated assault/RPG groups');
const hardDistinctLanes = new Set(opHard.armorCoords.map((a) => a.lane));
assert.ok(hardDistinctLanes.size >= 2, `Hard/Minority armor must span >= 2 separated northern flank lanes (got ${[...hardDistinctLanes]})`);
assert.equal(aiHard.armorSig, opHard.armorSig, 'Direct aiDifficulty=hard must match reinforced armor profile');

// Pairwise distinctness & starting zone guard (never spawning near player's y = 11..13 avenue)
assert.notEqual(opEasy.armorSig, opMed.armorSig);
assert.notEqual(opMed.armorSig, opHard.armorSig);
assert.notEqual(opEasy.armorSig, opHard.armorSig);
for (const tierSummary of [opEasy, opMed, opHard]) {
  assert.ok(tierSummary.maxEnemyStartY <= 6, `Enemy units must never spawn near southern avenue (maxEnemyStartY=${tierSummary.maxEnemyStartY})`);
  for (const ac of tierSummary.armorCoords) {
    assert.ok(ac.y <= 2, `Enemy armor ${ac.typeId} must stage on northern line y <= 2 (got y=${ac.y})`);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PART 2: 10-TURN STRESS, FLANKING CORRIDOR ADVANCE & DETERMINISM BENCHMARK
// ═══════════════════════════════════════════════════════════════════════════
const DIFFICULTY_CASES = [
  { label: 'easy', operationDifficulty: 'advantage', combatDifficulty: 'standard' },
  { label: 'medium', operationDifficulty: 'parity', combatDifficulty: 'veteran' },
  { label: 'hard', operationDifficulty: 'minority', combatDifficulty: 'hardcore' }
];
const BENCH_SEEDS = [20260401, 20260819];

let globalPeakAiMs = 0;
for (const diffCase of DIFFICULTY_CASES) {
  for (const seed of BENCH_SEEDS) {
    const runA = simulateTenCombatTurns({ ...diffCase, rngSeed: seed });
    const runB = simulateTenCombatTurns({ ...diffCase, rngSeed: seed });
    const byteIdentical = runA.sha256 === runB.sha256;
    if (runA.maxEnemyAiMs > globalPeakAiMs) globalPeakAiMs = runA.maxEnemyAiMs;

    console.log(`[SIM_10T:${diffCase.label}:seed=${seed}]`, {
      byteIdentical,
      sha256: runA.sha256.slice(0, 16),
      finalTurn: runA.finalTurn,
      maxEnemyAiMs: runA.maxEnemyAiMs,
      totalEnemyMoves: runA.totalEnemyMoves,
      totalEnemyAttacks: runA.totalEnemyAttacks,
      advancedArmorCount: runA.advancedArmorCount,
      armorCorridorsAtY4: runA.armorCorridorsEnteredAtY4,
      groupCorridorsAtY4: runA.groupCorridorsEnteredAtY4
    });

    assert.equal(byteIdentical, true, `Non-deterministic state divergence on ${diffCase.label} seed=${seed}`);
    assert.ok(
      runA.maxEnemyAiMs <= 25.0,
      `AI turn compute ${runA.maxEnemyAiMs}ms exceeded 25ms i7-6700 budget on ${diffCase.label} seed=${seed}`
    );
    assert.ok(
      runA.armorCorridorsEnteredAtY4.length >= 2,
      `Enemy armor on ${diffCase.label} seed=${seed} must advance from y<=2 into >=2 distinct flanking corridors (y>=4), got: ${runA.armorCorridorsEnteredAtY4.join(',')}`
    );
    assert.ok(
      runA.groupCorridorsEnteredAtY4.length >= 2,
      `Enemy tactical groups on ${diffCase.label} seed=${seed} must occupy >=2 flanking corridors (y>=4)`
    );
  }
}
console.log(`[HEADLESS_BENCH_OK] All 3 difficulties x 2 seeds x 2 twin 10-turn runs byteIdentical=true, peakAiTurnMs=${globalPeakAiMs.toFixed(2)}ms <= 25ms!`);

if (HEADLESS_ONLY) {
  process.exit(0);
}

// ═══════════════════════════════════════════════════════════════════════════
// PART 3: SINGLE-PROCESS CHROMIUM ANGLE D3D11 (1920x1080) LIVE RENDER & PERF CHECK
// ═══════════════════════════════════════════════════════════════════════════
const { server, port } = await startStaticServer(ROOT);
let browser = null;

try {
  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--window-size=1920,1080'
    ]
  });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();

  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('favicon')) errors.push(`console.error: ${txt}`);
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate(() => {
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      scenarioId: 'bakhmut',
      operationDifficulty: 'minority',
      combatDifficulty: 'hardcore',
      rngSeed: 20260401,
      weather: 'clear',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  });

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => {
    const L = window.__gzLoop;
    const R = L?.renderer?.renderer3d;
    return Boolean(L && L.inGame && L.state && L.state.units?.length > 10 && R && R.gl && Array.isArray(R._buildings) && R._buildings.length > 10);
  }, null, { timeout: 30000 });

  // Advance 2 combat turns via core deterministic AI so enemy flanking armor (`2 x tnk` + `1 x apc`)
  // rolls out of `y <= 2` into both West (`x = 6`) and East (`x = 14`) / Center (`x = 10`) flanking avenues (`y >= 4`),
  // spot the flanking corridor tiles so their 3D rigs render crisply in Overview, and frame the flanking corridors!
  const flankSceneInfo = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    const { UnitManager: UM } = await import('/src/core/units.js');
    const { runAiTurnSync: runAi } = await import('/src/core/ai.js');
    const { MapEngine: ME } = await import('/src/core/map.js');
    const { getUnitType: getUT } = await import('/src/core/config.js');
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');

    for (let t = 1; t <= 2 && !S.over; t++) {
      runAi(S, 'player');
      UM.endTeamTurn(S, 'player');
      if (S.over) break;
      UM.startTeamTurn(S, 'enemy');
      runAi(S, 'enemy');
      UM.endTeamTurn(S, 'enemy');
      if (!S.over) {
        S.turn += 1;
        UM.startTeamTurn(S, 'player');
      }
    }

    const enemyArmor = S.units.filter(
      (u) => u && u.alive && u.team === 'enemy' && getUT(u.typeId)?.category === 'armor'
    );
    // Reveal fog around the flanking enemy armor so the 3D scene displays their actual flanking positions & rigs
    for (const ea of enemyArmor) {
      ea.spotted = true;
      if (ea.concealedFor) ea.concealedFor.player = false;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const ny = ea.y + dy;
          const nx = ea.x + dx;
          if (S.fog?.player?.[ny] && nx >= 0 && nx < S.width) {
            S.fog.player[ny][nx] = 0;
          }
        }
      }
    }
    ME.updateFog(S);
    for (const ea of enemyArmor) {
      ea.spotted = true;
      if (ea.concealedFor) ea.concealedFor.player = false;
      if (S.fog?.player?.[ea.y]) S.fog.player[ea.y][ea.x] = 0;
    }
    UM.syncUnitTacticalStatuses(S);
    L.ui.updateHud(S, L.uiState);

    // Verify every active enemy unit type has a valid multi-node 3D rig with finite vertices
    const rigChecks = [];
    for (const u of S.units) {
      if (!u || !u.alive || u.team !== 'enemy') continue;
      const rig = getUnitRig3D(u.typeId, S.aiFaction || 'red');
      rigChecks.push({
        uid: u.uid,
        typeId: u.typeId,
        x: u.x,
        y: u.y,
        nodeCount: rig?.nodes?.length || 0
      });
    }

    // Frame tactical Overview looking across the northern/mid-quarter flanking avenues (x = 6, 10, 14; y = 4..8)
    R.camera.clearShake();
    R.camera.goalX = R.camera.targetX = 18.5;
    R.camera.goalY = R.camera.targetY = 1.6;
    R.camera.goalZ = R.camera.targetZ = 13.5;
    R.camera.goalDistance = R.camera.distance = 24.5;
    R.camera.goalPitch = R.camera.pitch = 0.60;
    R.camera.goalYaw = R.camera.yaw = 0.18;
    if (R._overviewSpring) {
      R._overviewSpring.x = R._overviewSpring.goalX = 18.5;
      R._overviewSpring.z = R._overviewSpring.goalZ = 13.5;
      R._overviewSpring.dist = R._overviewSpring.goalDist = 24.5;
      R._overviewSpring.pitch = R._overviewSpring.goalPitch = 0.60;
      R._overviewSpring.yaw = R._overviewSpring.goalYaw = 0.18;
      R._overviewSpring.followUnitId = -1;
    }
    R._overviewManualPanned = true;

    await new Promise((resolve) => {
      let n = 0;
      const tick = () => (++n >= 18 ? resolve() : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    });

    const glErr = gl.getError();
    return {
      gpuRenderer,
      glErr,
      turn: S.turn,
      operationDifficulty: S.operationDifficulty,
      enemyArmor: enemyArmor.map((u) => ({
        uid: u.uid,
        typeId: u.typeId,
        x: u.x,
        y: u.y,
        hp: u.hp,
        entrenched: Boolean(u.entrenched)
      })),
      rigChecks
    };
  });

  console.log('[D3D11_FLANK_SCENE]', flankSceneInfo);
  assert.ok(/D3D11/i.test(flankSceneInfo.gpuRenderer), `Expected ANGLE D3D11 GPU, got: ${flankSceneInfo.gpuRenderer}`);
  assert.equal(flankSceneInfo.glErr, 0, `Expected gl.getError() === 0, got ${flankSceneInfo.glErr}`);
  assert.ok(flankSceneInfo.enemyArmor.length >= 2, 'At least 2 enemy armor vehicles must be active in flanking scene');
  for (const rc of flankSceneInfo.rigChecks) {
    assert.ok(rc.nodeCount >= 2, `Enemy unit ${rc.typeId}#${rc.uid} missing valid 3D rig (nodeCount=${rc.nodeCount})`);
  }
  const distinctD3d11Lanes = new Set(
    flankSceneInfo.enemyArmor.filter((u) => u.y >= 4).map((u) => classifyFlankCorridor(u.x))
  );
  assert.ok(
    distinctD3d11Lanes.size >= 2,
    `Expected enemy armor in >= 2 flanking corridors (y>=4) in D3D11 scene, got ${JSON.stringify(flankSceneInfo.enemyArmor)}`
  );

  const outPng = path.join(REFS_DIR, 'q10_ai_armor_flanking_d3d11.png');
  await page.screenshot({ path: outPng });

  // Measure 120 clean live rAF frames separately from screenshot / readPixels
  const perfRes = await page.evaluate(async () => {
    const deltas = [];
    await new Promise((resolve) => {
      let last = performance.now();
      let count = 0;
      const step = (now) => {
        deltas.push(now - last);
        last = now;
        if (++count >= 120) resolve();
        else requestAnimationFrame(step);
      };
      requestAnimationFrame((t0) => {
        last = t0;
        requestAnimationFrame(step);
      });
    });
    deltas.sort((a, b) => a - b);
    return {
      frames: deltas.length,
      p50FrameMs: +deltas[Math.floor(deltas.length * 0.50)].toFixed(2),
      p95FrameMs: +deltas[Math.floor(deltas.length * 0.95)].toFixed(2)
    };
  });
  console.log('[D3D11_PERF_120F]', perfRes);
  assert.ok(perfRes.p95FrameMs <= 16.8, `p95FrameMs=${perfRes.p95FrameMs}ms exceeds 16.8ms budget`);
  assert.equal(errors.length, 0, `Unexpected runtime errors: ${errors.join('; ')}`);

  console.log('[PASS] verify_ai_flanking_and_armor — ALL DIFFICULTY ARMOR, MULTI-LANE FLANKING, DETERMINISM & D3D11 GATES VERIFIED!');
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((ok) => server.close(ok));
}

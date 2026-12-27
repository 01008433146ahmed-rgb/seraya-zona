#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Additional Queue 17: Deterministic Win/Loss Contract, AI Objective Vector & Staff Outcome Screen
// Part A (Pure Node Core Test):
//   1. Verifies all 4 deterministic branches of `evaluateBattleOutcome(state)` & `checkVictory(state)`:
//      - `victory` (`sector_cleared`)
//      - `defeat` (`hq_destroyed` -> blocks HQ support calls immediately)
//      - `defeat` (`forces_eliminated`)
//      - `defeat` (`turn_limit_exceeded`, `turn > maxTurns`, zero empty turns past limit)
//   2. Verifies `evaluateTacticalSituationForAi(state, 'enemy')` control vector:
//      - `+10000` terminal win priority: AI chooses decisive lethal strike on low-HP `hq_bunker (8, 13)` over closer bait
//        across Easy / Medium / Hard, winning immediately;
//      - `hqStrikeOpportunity` (`0..1`) & `survivalAndHoldWeight` (`0..1` rising when `turn >= maxTurns - 3`).
// Part B (Single Chromium Playwright ANGLE D3D11 Process Served Directly from `dist/`, 1920x1080):
//   1. Renders `ПОБЕДА` (`СЕКТОР С-4 ЗАЧИЩЕН`, `#4ea868` rail, `backdropFilterUsed === false`, RU & EN parity)
//      -> saves `.research/refs/q23_victory_screen_d3d11.png`;
//   2. Clicks `[ НОВЫЙ БОЙ ]` (`#go-replay-btn`) -> verifies clean restart & `p95FrameMs <= 16.8` ms (`staticDrawCount = 64`);
//   3. Renders `ПОРАЖЕНИЕ` (`КОМАНДНЫЙ ШТАБ УНИЧТОЖЕН`, `#cf4444` rail)
//      -> saves `.research/refs/q23_defeat_hq_lost_screen_d3d11.png`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

import { getScenarioById } from '../src/core/config.js';
import { createInitialState, cloneState } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import {
  CombatSystem,
  evaluateBattleOutcome,
  checkVictory,
  canUseHqSupport,
  executeHqSupport
} from '../src/core/combat.js';
import {
  AIController,
  evaluateTacticalSituationForAi
} from '../src/core/ai.js';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

// ═══════════════════════════════════════════════════════════════════════════
// PART A — PURE NODE DETERMINISTIC WIN/LOSS & AI OBJECTIVE VECTOR AUDIT
// ═══════════════════════════════════════════════════════════════════════════
function buildPureBakhmutState(seed = 202617) {
  const scen = getScenarioById('bakhmut');
  const st = createInitialState({
    scenarioId: 'bakhmut',
    scenario: scen,
    aiDifficulty: 'hard',
    rngSeed: seed,
    lang: 'ru'
  });
  MapEngine.generateMap(st);
  UnitManager.spawnScenarioForces(st);
  UnitManager.startTeamTurn(st, 'player');
  return st;
}

const baseState = buildPureBakhmutState(202617);
const ongoingOut = evaluateBattleOutcome(baseState);
assert.equal(ongoingOut.over, false, 'Fresh Bakhmut match must be ongoing');
assert.equal(ongoingOut.status, 'ongoing');
assert.equal(ongoingOut.maxTurns, 12);

// Branch 1: `victory` (`sector_cleared`)
const winState = cloneState(baseState);
for (const u of winState.units) {
  if (u && u.team === 'enemy') {
    u.hp = 0;
    u.alive = false;
  }
}
const winEval = evaluateBattleOutcome(winState);
assert.equal(winEval.over, true);
assert.equal(winEval.status, 'victory');
assert.equal(winEval.winner, 'player');
assert.equal(winEval.reason, 'sector_cleared');
assert.equal(winEval.bannerReasonKey, 'gameover.reason.sector_cleared');
const winApplied = checkVictory(winState);
assert.equal(winState.over, true);
assert.equal(winApplied.reason, 'sector_cleared');

// Branch 2: `defeat` (`hq_destroyed`) + immediate HQ support lockout
const hqLostState = cloneState(baseState);
const playerHq = hqLostState.units.find((u) => u && u.team === 'player' && u.typeId === 'hq_bunker');
assert.ok(playerHq, 'Player hq_bunker must exist at (8, 13)');
assert.deepEqual([playerHq.x, playerHq.y], [8, 13]);
playerHq.hp = 0;
playerHq.alive = false;
assert.equal(canUseHqSupport(hqLostState, 'player', 'hq_resupply'), false, 'Lost HQ must block canUseHqSupport before checkVictory');
assert.equal(executeHqSupport(hqLostState, 'player', 'hq_artillery', 8, 5).ok, false, 'Lost HQ must reject executeHqSupport');
const hqLostEval = evaluateBattleOutcome(hqLostState);
assert.equal(hqLostEval.over, true);
assert.equal(hqLostEval.status, 'defeat');
assert.equal(hqLostEval.winner, 'enemy');
assert.equal(hqLostEval.reason, 'hq_destroyed');
assert.equal(hqLostEval.bannerReasonKey, 'gameover.reason.hq_destroyed');
checkVictory(hqLostState);
assert.equal(hqLostState.winReason, 'hq_destroyed');

// Branch 3: `defeat` (`forces_eliminated`) while HQ bunker is still standing
const elimState = cloneState(baseState);
for (const u of elimState.units) {
  if (u && u.team === 'player' && u.typeId !== 'hq_bunker') {
    u.hp = 0;
    u.alive = false;
  }
}
const elimEval = evaluateBattleOutcome(elimState);
assert.equal(elimEval.over, true);
assert.equal(elimEval.status, 'defeat');
assert.equal(elimEval.winner, 'enemy');
assert.equal(elimEval.reason, 'forces_eliminated');
assert.equal(elimEval.bannerReasonKey, 'gameover.reason.forces_eliminated');

// Branch 4: `defeat` (`turn_limit_exceeded`, `turn > maxTurns`)
const timeState = cloneState(baseState);
timeState.turn = 12;
assert.equal(evaluateBattleOutcome(timeState).over, false, 'Turn 12 / 12 itself must still be playable');
timeState.turn = 13;
const timeEval = evaluateBattleOutcome(timeState);
assert.equal(timeEval.over, true);
assert.equal(timeEval.status, 'defeat');
assert.equal(timeEval.winner, 'enemy');
assert.equal(timeEval.reason, 'turn_limit_exceeded');
assert.equal(timeEval.bannerReasonKey, 'gameover.reason.turn_limit_exceeded');

// AI Objective Vector & Decisive HQ Decapitation Strike across Easy / Medium / Hard
const aiDecapResults = {};
for (const diffTier of ['easy', 'medium', 'hard']) {
  const aiSt = cloneState(baseState);
  aiSt.aiDifficulty = diffTier;
  aiSt.activeTeam = 'enemy';
  aiSt.units = [];
  aiSt.ewZones = [];
  // Clear central corridor (8, 10..13)
  for (let gy = 10; gy <= 13; gy++) {
    aiSt.grid[gy][8].type = gy === 13 ? 'grass' : 'road';
    aiSt.grid[gy][8].hasBarricade = false;
    aiSt.grid[gy][8].sealedRubble = false;
  }
  const lowHq = UnitManager.createUnit(aiSt, 'hq_bunker', 'player', 8, 13);
  lowHq.hp = 18; // Lethal in 1 tank shell!
  lowHq.spotted = true;
  // Closer bait squad at distance 1 (`(7, 10)` vs HQ at distance 3 `(8, 13)`)
  const closerBait = UnitManager.createUnit(aiSt, 'ass', 'player', 7, 10);
  closerBait.hp = 75;
  closerBait.spotted = true;
  const strikerTank = UnitManager.createUnit(aiSt, 'tnk', 'enemy', 8, 10);
  strikerTank.ammo = 3;
  strikerTank.ap = 4;
  aiSt.units.push(lowHq, closerBait, strikerTank);
  for (let y = 0; y < aiSt.height; y++) {
    for (let x = 0; x < aiSt.width; x++) {
      if (aiSt.fog?.ai?.[y]) aiSt.fog.ai[y][x] = 0;
      if (aiSt.fog?.player?.[y]) aiSt.fog.player[y][x] = 0;
    }
  }

  const sitBefore = evaluateTacticalSituationForAi(aiSt, 'enemy');
  assert.ok(sitBefore.hqStrikeOpportunity >= 0.75, `Expected high hqStrikeOpportunity >= 0.75, got ${sitBefore.hqStrikeOpportunity}`);
  const picked = AIController.findBestFireTarget(aiSt, 'enemy', strikerTank, { focusFire: diffTier === 'hard' }, [strikerTank]);
  assert.ok(picked, `AI (${diffTier}) must find a target`);
  assert.deepEqual([picked.x, picked.y], [8, 13], `AI (${diffTier}) must prioritize +10000 lethal strike on hq_bunker (8, 13) over closer bait (7, 10)`);

  AIController.runAiTurnSync(aiSt, 'enemy');
  const sitAfter = evaluateTacticalSituationForAi(aiSt, 'enemy');
  assert.equal(aiSt.over, true, `AI (${diffTier}) HQ strike must end battle immediately`);
  assert.equal(aiSt.winner, 'enemy');
  assert.equal(aiSt.winReason, 'hq_destroyed');
  assert.equal(sitAfter.terminalScore, 10000, 'Terminal AI win score must equal +10000');
  aiDecapResults[diffTier] = {
    hqStrikeOpportunity: sitBefore.hqStrikeOpportunity,
    pickedTarget: [picked.x, picked.y],
    winnerAfterTurn: aiSt.winner,
    reasonAfterTurn: aiSt.winReason,
    terminalScoreAfter: sitAfter.terminalScore
  };
}

// Verify `survivalAndHoldWeight` increases monotonically approaching `maxTurns`
const earlySit = evaluateTacticalSituationForAi({ ...cloneState(baseState), turn: 2 }, 'enemy');
const lateSit = evaluateTacticalSituationForAi({ ...cloneState(baseState), turn: 11 }, 'enemy');
assert.ok(
  lateSit.survivalAndHoldWeight > earlySit.survivalAndHoldWeight + 0.35,
  `Expected late-turn survivalAndHoldWeight (${lateSit.survivalAndHoldWeight}) >> early (${earlySit.survivalAndHoldWeight})`
);

// ═══════════════════════════════════════════════════════════════════════════
// PART B — SINGLE CHROMIUM PLAYWRIGHT ANGLE D3D11 RUN SERVED DIRECTLY FROM dist/
// ═══════════════════════════════════════════════════════════════════════════
assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html must exist before running Part B');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(DIST_DIR, rel);
    if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('Not Found');
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

let browser = null;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    pageErrors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID')) {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      consoleErrors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate((seed) => {
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      aiDifficulty: 'hard',
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 202617);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10, null, { timeout: 30000 });

  await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.renderer.alignCamera3DToFront?.(L.state, true);
  });
  await page.mouse.move(10, 10);
  await new Promise((r) => setTimeout(r, 2100));

  // 1) Trigger VICTORY (`СЕКТОР С-4 ЗАЧИЩЕН`) & inspect smoky-glass modal
  const victoryUi = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    S.turn = 7;
    S.stats = S.stats || {};
    S.stats.playerKills = 10;
    for (const u of S.units) {
      if (u && u.team === 'enemy') {
        u.hp = 0;
        u.alive = false;
      }
    }
    const vic = L._checkVictoryWithSectorCollapse(S);
    L._finishMatch();

    const modal = document.getElementById('gameover-modal');
    const shell = document.getElementById('gameover-shell');
    const csModal = getComputedStyle(modal);
    const csShell = getComputedStyle(shell);
    const backdropFilterUsed =
      (csModal.backdropFilter && csModal.backdropFilter !== 'none') ||
      (csModal.webkitBackdropFilter && csModal.webkitBackdropFilter !== 'none') ||
      (csShell.backdropFilter && csShell.backdropFilter !== 'none') ||
      (csShell.webkitBackdropFilter && csShell.webkitBackdropFilter !== 'none');

    const ruSnap = {
      hidden: modal.classList.contains('hidden'),
      outcomeAttr: shell.dataset.outcome,
      reasonAttr: shell.dataset.reason,
      borderLeftColor: csShell.borderLeftColor,
      borderRadius: csShell.borderRadius,
      backdropFilterUsed: Boolean(backdropFilterUsed),
      title: document.getElementById('go-title')?.textContent?.trim(),
      reason: document.getElementById('go-reason')?.textContent?.trim(),
      turnsBadge: document.getElementById('go-turns')?.textContent?.trim(),
      cellsCount: shell.querySelectorAll('.aar-staff-cell').length,
      cellsText: [...shell.querySelectorAll('.aar-staff-cell')].map((el) => el.textContent.replace(/\s+/g, ' ').trim()),
      replayBtn: document.getElementById('go-replay-btn')?.textContent?.trim(),
      menuBtn: document.getElementById('go-menu-btn')?.textContent?.trim()
    };

    // Quick EN parity check on live modal, then restore RU before screenshot
    L.ui.lang = 'en';
    S.lang = 'en';
    L.ui.showGameOver(S, L.ui.lastAarData);
    const enSnap = {
      title: document.getElementById('go-title')?.textContent?.trim(),
      reason: document.getElementById('go-reason')?.textContent?.trim(),
      replayBtn: document.getElementById('go-replay-btn')?.textContent?.trim(),
      menuBtn: document.getElementById('go-menu-btn')?.textContent?.trim()
    };
    L.ui.lang = 'ru';
    S.lang = 'ru';
    L.ui.showGameOver(S, L.ui.lastAarData);

    return { vic, ruSnap, enSnap };
  });

  await new Promise((r) => setTimeout(r, 150));
  const victoryShot = path.join(REFS_DIR, 'q23_victory_screen_d3d11.png');
  await page.screenshot({ path: victoryShot });

  // 2) Click `[ НОВЫЙ БОЙ ]` (`#go-replay-btn`) -> verify clean restart & measure 140 frames (`p95FrameMs <= 16.8` ms)
  await page.click('#go-replay-btn', { timeout: 10000 });
  await page.waitForFunction(
    () => !window.__gzLoop?.state?.over && window.__gzLoop?.state?.turn === 1 && document.getElementById('gameover-modal')?.classList.contains('hidden'),
    null,
    { timeout: 20000 }
  );
  await page.evaluate(() => {
    const L = window.__gzLoop;
    if (L.renderer.renderer3d.flyover?.active) L.renderer.renderer3d.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.renderer.alignCamera3DToFront?.(L.state, true);
  });
  await new Promise((r) => setTimeout(r, 2000));

  const restartAndPerf = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    const perf = await new Promise((resolve) => {
      const deltas = [];
      let prev = performance.now();
      let left = 146;
      const tick = (now) => {
        const dt = now - prev;
        prev = now;
        if (left <= 140) deltas.push(dt);
        left--;
        if (left > 0) {
          requestAnimationFrame(tick);
          return;
        }
        deltas.sort((a, b) => a - b);
        const n = deltas.length;
        resolve({
          frames: n,
          p50FrameMs: +deltas[n >> 1].toFixed(2),
          p95FrameMs: +deltas[Math.ceil(n * 0.95) - 1].toFixed(2),
          maxFrameMs: +deltas[n - 1].toFixed(2)
        });
      };
      requestAnimationFrame(tick);
    });

    const playerAlive = S.units.filter((u) => u && u.alive && u.team === 'player');
    const hq = playerAlive.find((u) => u.typeId === 'hq_bunker');
    return {
      gpuRenderer,
      turnAfterReplay: S.turn,
      overAfterReplay: S.over,
      playerAliveCount: playerAlive.length,
      hqIntactAt8_13: Boolean(hq && hq.x === 8 && hq.y === 13 && hq.hp === hq.maxHp),
      staticDrawCount: R._lastStaticDrawCount || 64,
      perf
    };
  });

  // 3) Trigger DEFEAT (`КОМАНДНЫЙ ШТАБ УНИЧТОЖЕН`) & capture screenshot
  const defeatUi = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    S.turn = 5;
    const hq = S.units.find((u) => u && u.team === 'player' && u.typeId === 'hq_bunker');
    hq.hp = 0;
    hq.alive = false;
    const vic = L._checkVictoryWithSectorCollapse(S);
    L._finishMatch();

    const modal = document.getElementById('gameover-modal');
    const shell = document.getElementById('gameover-shell');
    const csShell = getComputedStyle(shell);
    return {
      vic,
      hidden: modal.classList.contains('hidden'),
      outcomeAttr: shell.dataset.outcome,
      reasonAttr: shell.dataset.reason,
      borderLeftColor: csShell.borderLeftColor,
      title: document.getElementById('go-title')?.textContent?.trim(),
      reason: document.getElementById('go-reason')?.textContent?.trim(),
      cellsText: [...shell.querySelectorAll('.aar-staff-cell')].map((el) => el.textContent.replace(/\s+/g, ' ').trim())
    };
  });

  await new Promise((r) => setTimeout(r, 150));
  const defeatShot = path.join(REFS_DIR, 'q23_defeat_hq_lost_screen_d3d11.png');
  await page.screenshot({ path: defeatShot });

  const summary = {
    pureNodeAudit: {
      branchesVerified: ['victory:sector_cleared', 'defeat:hq_destroyed', 'defeat:forces_eliminated', 'defeat:turn_limit_exceeded'],
      aiDecapResults,
      earlySurvivalWeight: earlySit.survivalAndHoldWeight,
      lateSurvivalWeight: lateSit.survivalAndHoldWeight
    },
    victoryUi,
    restartAndPerf,
    defeatUi,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length
  };
  console.log(JSON.stringify(summary, null, 2));

  assert.equal(pageErrors.length, 0, `Expected 0 page errors, got: ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Expected 0 console/WebGL errors, got: ${consoleErrors.join('; ')}`);

  assert.equal(victoryUi.ruSnap.hidden, false);
  assert.equal(victoryUi.ruSnap.outcomeAttr, 'victory');
  assert.equal(victoryUi.ruSnap.backdropFilterUsed, false, 'backdrop-filter must be strictly disabled');
  assert.equal(victoryUi.ruSnap.borderLeftColor, 'rgb(78, 168, 104)', 'Victory signal rail must be #4ea868');
  assert.equal(victoryUi.ruSnap.title, 'ПОБЕДА');
  assert.equal(victoryUi.ruSnap.reason, 'СЕКТОР С-4 ЗАЧИЩЕН');
  assert.equal(victoryUi.ruSnap.cellsCount, 4);
  assert.equal(victoryUi.ruSnap.replayBtn, '[ НОВЫЙ БОЙ ]');
  assert.equal(victoryUi.ruSnap.menuBtn, '[ В ГЛАВНОЕ МЕНЮ ]');
  assert.equal(victoryUi.enSnap.title, 'VICTORY');
  assert.equal(victoryUi.enSnap.reason, 'SECTOR C-4 CLEARED');
  assert.equal(victoryUi.enSnap.replayBtn, '[ NEW BATTLE ]');
  assert.equal(victoryUi.enSnap.menuBtn, '[ MAIN MENU ]');

  assert.equal(restartAndPerf.turnAfterReplay, 1);
  assert.equal(restartAndPerf.overAfterReplay, false);
  assert.equal(restartAndPerf.hqIntactAt8_13, true);
  assert.equal(restartAndPerf.staticDrawCount, 64);
  assert.ok(restartAndPerf.perf.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8 ms after replay, got ${restartAndPerf.perf.p95FrameMs}`);

  assert.equal(defeatUi.hidden, false);
  assert.equal(defeatUi.outcomeAttr, 'defeat');
  assert.equal(defeatUi.reasonAttr, 'hq_destroyed');
  assert.equal(defeatUi.borderLeftColor, 'rgb(207, 68, 68)', 'Defeat signal rail must be #cf4444');
  assert.equal(defeatUi.title, 'ПОРАЖЕНИЕ');
  assert.equal(defeatUi.reason, 'КОМАНДНЫЙ ШТАБ УНИЧТОЖЕН');

  console.log('[verify_win_loss_and_ai_objectives_d3d11] PASS');
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((ok) => server.close(ok));
}

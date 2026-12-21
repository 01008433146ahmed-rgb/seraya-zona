#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Night Pack v2 Fast Verification Gate (<= 15s hard budget)
// Verifies Stages 1–5 on 127.0.0.1:8765 (ZERO src/core/ diff, <=14/15 samplers,
// <=18 turn Bakhmut win, >=5 tile operator leash, <=3 mines & 0 endgame mines,
// 3D text clutter purge, hidden Demo #center-ability-bar, separated Scene 1
// truck/tank tiles, and 2-phase 1st-person Scene 5 FPV -> NO VIDEO SIGNAL -> BDA).
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const execFileAsync = promisify(execFile);

import { createInitialState, getAliveUnits, getTile, getUnitById, getUnitAt } from '../src/core/state.js';
import { getUnitType } from '../src/core/config.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';
import { I18N } from '../src/i18n.js';
import { consumeHommHqOrder, resetHommHqTurnSlot } from '../src/ui/hommLoopHud.js';
import { damageTracker } from '../src/view/damageModel.js';
import {
  AUTO_BATTLE_DOCTRINES,
  getAutoBattleStepTimings,
  OPERATOR_LEASH_UNIT_SET,
  OPERATOR_LEASH_MIN_TILES,
  MAX_FRIENDLY_ACTIVE_MINES,
  countFriendlyActiveMines,
  countEnemyMobileGroundUnits,
  evaluateMineTileScore,
  evaluateBestAutoMove,
  evaluateSectorCollapseVictory,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply
} from '../src/ui/tacticalDirector.js';
import { resolveScene3CleanAvenueDuel } from '../src/view/demoDirector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const NODE_BIN = fs.existsSync('C:\\Project\\radar\\bin\\node.exe')
  ? 'C:\\Project\\radar\\bin\\node.exe'
  : process.execPath;
const BASE_URL = 'http://127.0.0.1:8765/index.html';

function simulateBakhmutDoctrine(docId, seed = 202604) {
  const doc = AUTO_BATTLE_DOCTRINES.find((d) => d.id === docId) || AUTO_BATTLE_DOCTRINES[0];
  const s = createInitialState({
    scenarioId: 'bakhmut',
    aiDifficulty: 'medium',
    weather: 'clear',
    playerFaction: 'blue',
    lang: 'ru',
    rngSeed: seed
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s, doc.customSelection.map((it) => ({ ...it })), {});
  damageTracker.reset();

  let minOperatorDist = Infinity;
  let maxMines = 0;
  let endgameMinesPlaced = 0;

  for (let turn = 1; turn <= 18 && !s.over; turn++) {
    s.turn = turn;
    s.activeTeam = 'player';
    UnitManager.startTeamTurn(s, 'player');
    resetHommHqTurnSlot(s);
    const ambushIds = new Set();

    for (let tact = 1; tact <= 4 && !s.over; tact++) {
      const heldIds = new Set();
      const movedInTact = new Set();
      const blockedHq = new Set();
      for (let step = 0; step < 28 && !s.over; step++) {
        const dec = evaluateBestAutoMove(s, doc.id, {
          currentTact: tact,
          ambushWaitIds: ambushIds,
          heldUnitIds: heldIds,
          movedUnitIds: movedInTact,
          blockedSupportIds: blockedHq
        });
        if (!dec) break;

        if (dec.kind === 'hq_support') {
          const r = CombatSystem.executeHqSupport(s, 'player', dec.supportId, dec.toX, dec.toY);
          if (r?.ok) consumeHommHqOrder(s, dec.supportId);
          else blockedHq.add(dec.supportId);
        } else {
          const u = getUnitById(s, dec.unitId);
          if (!u || !u.alive) break;
          if (dec.kind === 'ambush_wait') {
            ambushIds.add(u.uid);
          } else if (dec.kind === 'recon_scan') {
            const r = CombatSystem.executeRecon(s, u, dec.toX, dec.toY);
            if (!r?.ok) heldIds.add(u.uid);
          } else if (dec.kind === 'attack') {
            const defBefore = getUnitAt(s, dec.toX, dec.toY);
            const r = CombatSystem.resolveAttack(s, u, dec.toX, dec.toY);
            if (!r?.ok) heldIds.add(u.uid);
            else if (defBefore) {
              damageTracker.recordHit(defBefore, {
                fromX: u.x,
                fromY: u.y,
                warhead: getUnitType(u.typeId)?.warhead || 'kinetic',
                damage: r.damage || 25,
                killed: Boolean(r.killed || !defBefore.alive),
                hpAfter: defBefore.hp,
                maxHp: defBefore.maxHp
              });
            }
          } else if (dec.kind.startsWith('engineer_')) {
            const mobBefore = countEnemyMobileGroundUnits(s);
            const r = UnitManager.executeEngineerAction(s, u, dec.toX, dec.toY, dec.mode || dec.kind);
            if (!r?.ok) heldIds.add(u.uid);
            else if ((dec.mode || dec.kind) === 'engineer_mine' && mobBefore <= 1) {
              endgameMinesPlaced++;
            }
          } else if (dec.kind === 'move') {
            const r = UnitManager.moveUnit(s, u, dec.toX, dec.toY, dec.path || null);
            if (!r?.ok) {
              heldIds.add(u.uid);
            } else {
              movedInTact.add(u.uid);
              if (OPERATOR_LEASH_UNIT_SET.has(u.typeId)) {
                for (const e of getAliveUnits(s, 'enemy')) {
                  const md = Math.abs(u.x - e.x) + Math.abs(u.y - e.y);
                  if (md < minOperatorDist) minOperatorDist = md;
                }
              }
            }
          } else {
            heldIds.add(u.uid);
          }
        }
        maxMines = Math.max(maxMines, countFriendlyActiveMines(s));
        evaluateSectorCollapseVictory(s, damageTracker);
        CombatSystem.checkVictory(s);
      }
    }

    if (!s.over) {
      // Tact 5 auto-supply
      for (const trk of getAliveUnits(s, 'player').filter((u) => u.typeId === 'supply_truck')) {
        const plan = planSafeAutoSupplyTurn(s, trk);
        if (plan.move) UnitManager.moveUnit(s, trk, plan.move.x, plan.move.y, plan.move.path || null);
        for (const ally of (plan.resupplyTargets || []).slice(0, 2)) {
          applySafeTruckResupply(s, trk, ally);
        }
      }
      // Enemy turn
      s.activeTeam = 'enemy';
      UnitManager.startTeamTurn(s, 'enemy');
      AIController.resetAiQueue(s);
      for (let aiGuard = 0; aiGuard < 48 && !s.over; aiGuard++) {
        const step = AIController.executeNextAiAction(s);
        evaluateSectorCollapseVictory(s, damageTracker);
        CombatSystem.checkVictory(s);
        if (!step || step.done) break;
      }
    }
  }

  const dummySapper = { uid: 999, typeId: 'eng', team: 'player', x: 6, y: 8 };
  return {
    won: s.over && s.winner === 'player',
    turns: s.turn,
    minOperatorDist,
    maxMines,
    endgameMinesPlaced,
    endgameMineScore: evaluateMineTileScore(s, dummySapper, 6, 7, null).score
  };
}

async function main() {
  const t0 = Date.now();

  // Launch Chromium in parallel with pure CPU invariant & AI checks to stay well under <= 15s!
  let browser = null;
  const browserPromise = chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    // Run Git diff, shader/core guard AND Chromium page navigation concurrently for < 10s wall-clock!
    const gitPromise = execFileAsync('git', ['diff', 'v0.2_pre_night_pack_v2', '--', 'src/core/'], {
      cwd: ROOT_DIR,
      windowsHide: true
    });
    const guardPromise = execFileAsync(NODE_BIN, ['scripts/guard_invariants.mjs'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      windowsHide: true
    });
    const pageReadyPromise = (async () => {
      browser = await browserPromise;
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), { timeout: 6000 });
      return { page, pageErrors };
    })();

    const ruKeys = Object.keys(I18N.ru);
    const enKeys = Object.keys(I18N.en);
    assert.equal(ruKeys.length, enKeys.length, `RU/EN key count mismatch: ${ruKeys.length} vs ${enKeys.length}`);
    assert.equal(ruKeys.filter((k) => !(k in I18N.en)).length, 0, 'Missing EN keys');
    assert.equal(
      Object.values(I18N.ru).filter((v) => /крепост/i.test(String(v))).length,
      0,
      'Word «Крепость» must be completely purged from I18N.ru'
    );

    const t05 = getAutoBattleStepTimings(0.5);
    assert.ok(t05.panMs >= 800 && t05.intentMs >= 1400, '[0.5x] step timings must remain intact');

    // ── 2. Stage 2 Endgame AI & Operator Leash Simulation across Doctrines ──
    const simCases = [
      ['urban_assault', 42],
      ['drone_ambush', 202604],
      ['armor_spearhead', 42]
    ];
    const simSummary = [];
    for (const [docId, seed] of simCases) {
      const sim = simulateBakhmutDoctrine(docId, seed);
      assert.equal(sim.won, true, `Bakhmut ${docId} (seed=${seed}) must win in <= 18 turns (turn=${sim.turns})`);
      assert.ok(sim.turns <= 18, `Bakhmut ${docId} victory took ${sim.turns} > 18 turns`);
      assert.ok(
        sim.minOperatorDist >= OPERATOR_LEASH_MIN_TILES,
        `${docId} operator safety leash violated: min distance ${sim.minOperatorDist} < ${OPERATOR_LEASH_MIN_TILES}`
      );
      assert.ok(
        sim.maxMines <= MAX_FRIENDLY_ACTIVE_MINES,
        `${docId} friendly mines exceeded cap ${MAX_FRIENDLY_ACTIVE_MINES}: got ${sim.maxMines}`
      );
      assert.equal(sim.endgameMinesPlaced, 0, `${docId} must place 0 mines when <= 1 mobile ground enemy remains`);
      assert.ok(sim.endgameMineScore <= -9999, `Endgame mine score must be <= -9999 (got ${sim.endgameMineScore})`);
      simSummary.push(`${docId}:T${sim.turns}(leash=${sim.minOperatorDist},mines=${sim.maxMines})`);
    }

    const simDuelState = createInitialState({ scenarioId: 'bakhmut', rngSeed: 101 });
    MapEngine.generateMap(simDuelState);
    const duel3 = resolveScene3CleanAvenueDuel(simDuelState);
    assert.ok(duel3 && duel3.dist >= 4, 'resolveScene3CleanAvenueDuel() must remain intact');

    const [{ stdout: coreDiff }, { stdout: guardOut }, { page, pageErrors }] = await Promise.all([
      gitPromise,
      guardPromise,
      pageReadyPromise
    ]);
    assert.equal(coreDiff.length, 0, 'src/core/ MUST have 0 bytes diff');
    assert.ok(guardOut.includes('shaders3d.js=14/15'), `Expected shaders3d.js=14/15 in guard output: ${guardOut}`);

    console.log(
      `[1/2] Pure Invariants & Bakhmut AI PASS [${simSummary.join(', ')}], i18n=${ruKeys.length}/${enKeys.length}`
    );

    // ── 3. Live Browser Smoke on 127.0.0.1:8765 (strictly <= 15s, browser.close() in finally!) ──
    const browserChecks = await page.evaluate(async () => {
      const loop = window.__gzLoop;

      // 1) Main Menu: career rank badge hidden
      const careerBtn = document.getElementById('title-career-btn');
      const careerHidden = !careerBtn || window.getComputedStyle(careerBtn).display === 'none';

      // 2) Start Cinema Demo ("Смотреть бой")
      document.getElementById('menu-mode-demo').click();
      await new Promise((r) => setTimeout(r, 80));

      const r3d = loop.renderer.renderer3d;
      const cbarDemoDisp = window.getComputedStyle(document.getElementById('center-ability-bar')).display;
      const audioBtnText = document.getElementById('btn-demo-audio-mode')?.textContent?.trim() || '';

      // Scene 1: check zero overlapping alive units & Supply Truck distance from all Tanks
      loop._cinemaDemo.startMs = performance.now() - 800;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);

      const alive = loop.state.units.filter((u) => u && u.alive);
      const coordSet = new Set(alive.map((u) => `${u.x},${u.y}`));
      const allTilesUnique = coordSet.size === alive.length;
      const supply = alive.find((u) => u.typeId === 'supply_truck');
      const tanks = alive.filter((u) => u.typeId === 'tnk');
      const minTruckTankDist = supply && tanks.length
        ? Math.min(...tanks.map((tk) => Math.hypot(tk.x - supply.x, tk.y - supply.y)))
        : 99;

      // Check zero banned 3D/2D floating text clutter (`+35% ДОМ`, `КРЕПОСТЬ`, `ПОДАВЛЕНО`)
      const floatingTexts = (loop.renderer.floatingTexts || []).map((f) => String(f.text || ''));
      const hasClutterText = floatingTexts.some((txt) => /\+35%\s*ДОМ|КРЕПОСТЬ|ПОДАВЛЕНО/i.test(txt));

      // Scene cut 1->2 inertia check: camera target must equal goal immediately on cut!
      loop._cinemaDemo.startMs = performance.now() - 9050;
      loop._tickCinemaDemo();
      const cam = r3d.camera;
      const cutZeroInertia =
        Math.abs(cam.targetX - cam.goalX) < 1e-4 &&
        Math.abs(cam.targetZ - cam.goalZ) < 1e-4 &&
        (cam.velX || 0) === 0;

      // Scene 5: 1st-person InWorldFpvStrike from 17m -> 0.3s NO VIDEO SIGNAL -> Overhead Recon BDA!
      loop._cinemaDemo.stage = 8;
      loop._cinemaDemo.startMs = performance.now() - 36100;
      loop._tickCinemaDemo();

      const stepLaunch = r3d._updateInWorldFpvCam(loop.state, 16, 36.12);
      const osdLaunch = r3d.getFpvCamState();
      const fpvStartAlt = osdLaunch?.altM || 0;

      r3d._updateInWorldFpvCam(loop.state, 2400, 38.52);
      const osdDive = r3d.getFpvCamState();
      const fpvControlsHiddenInDemo = document.getElementById('fpv3d-controls')?.classList.contains('hidden') === true;

      // Step into 0.3s NO VIDEO SIGNAL window (elapsed ~ 3780ms > impactMs 3680ms)
      r3d._updateInWorldFpvCam(loop.state, 1360, 39.88);
      const osdNoSig = r3d.getFpvCamState();

      // Step into Recon Drone BDA phase (elapsed ~ 4350ms > 3980ms)
      r3d._updateInWorldFpvCam(loop.state, 570, 40.45);
      const osdBda = r3d.getFpvCamState();

      // Lifecycle background pause check (`suspend()`)
      loop.pauseForBackground();
      await new Promise((r) => setTimeout(r, 40));
      const suspendedState = loop._bgPaused === true;
      loop.resumeFromBackground();
      loop.stopCinemaDemo();

      return {
        careerHidden,
        cbarDemoDisp,
        audioBtnText,
        allTilesUnique,
        minTruckTankDist,
        hasClutterText,
        cutZeroInertia,
        fpvActive: stepLaunch.active,
        fpvStartAlt,
        divePhase: osdDive?.phase,
        diveAlt: osdDive?.altM,
        diveVtx: osdDive?.vtxLabel,
        fpvControlsHiddenInDemo,
        noSigPhase: osdNoSig?.phase,
        bdaPhase: osdBda?.phase,
        bdaAlt: osdBda?.altM,
        suspendedState
      };
    });

    assert.equal(browserChecks.careerHidden, true, '#title-career-btn must be hidden in Main Menu');
    assert.equal(browserChecks.cbarDemoDisp, 'none', '#center-ability-bar must be hidden in Demo (isDemoMode)');
    assert.ok(browserChecks.audioBtnText.includes('Звук'), `Header audio button missing: ${browserChecks.audioBtnText}`);
    assert.equal(browserChecks.allTilesUnique, true, 'All Demo Scene 1 units must occupy distinct tiles');
    assert.ok(browserChecks.minTruckTankDist >= 2.0, `Supply Truck overlaps/crowds Tank in Scene 1: dist=${browserChecks.minTruckTankDist}`);
    assert.equal(browserChecks.hasClutterText, false, '3D map must have zero +35% ДОМ / КРЕПОСТЬ / ПОДАВЛЕНО clutter');
    assert.equal(browserChecks.cutZeroInertia, true, 'Scene boundary cut must have zero camera inertia');
    assert.equal(browserChecks.fpvActive, true, 'Scene 5 1st-person InWorldFpvStrike must be active');
    assert.ok(browserChecks.fpvStartAlt >= 15 && browserChecks.fpvStartAlt <= 18, `Scene 5 FPV start alt must be ~17m (got ${browserChecks.fpvStartAlt}m)`);
    assert.ok(browserChecks.diveAlt < browserChecks.fpvStartAlt, `Scene 5 FPV must dive downward from 17m (got ${browserChecks.diveAlt}m)`);
    assert.equal(browserChecks.diveVtx, '5.8G', 'Scene 5 FPV OSD must report 5.8G');
    assert.equal(browserChecks.fpvControlsHiddenInDemo, true, '#fpv3d-controls must stay hidden in Demo');
    assert.equal(browserChecks.noSigPhase, 'no_signal', `Expected 0.3s no_signal phase on FPV hit, got ${browserChecks.noSigPhase}`);
    assert.equal(browserChecks.bdaPhase, 'bda_recon', `Expected overhead bda_recon phase after static cut, got ${browserChecks.bdaPhase}`);
    assert.ok(browserChecks.bdaAlt >= 35, `Recon Drone BDA camera must be overhead (alt=${browserChecks.bdaAlt}m)`);
    assert.equal(browserChecks.suspendedState, true, 'pauseForBackground() must pause loop & suspend audio');
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);
  } finally {
    const b = browser || (await browserPromise.catch(() => null));
    if (b) {
      await b.close().catch(() => {});
    }
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  assert.ok(Number(elapsedSec) <= 15.0, `verify_night_pack_v2 exceeded 15s budget: ${elapsedSec}s`);
  console.log(`[2/2] Live Browser & Demo 5-Scene Gate PASS in ${elapsedSec}s (<= 15s)!`);
}

main().catch((err) => {
  console.error('[verify_night_pack_v2] FAILED:', err);
  process.exit(1);
});

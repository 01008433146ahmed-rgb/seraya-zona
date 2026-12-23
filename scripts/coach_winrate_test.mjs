// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Coach Winrate Gate (100% Best-Move Following Harness)
// Executes EVERY micro-advice from AIController.computeBestPlayerMove(state)
// step-by-step for BLUE across all 7 campaign scenarios & all 3 tutorials.
// Run: node scripts/coach_winrate_test.mjs
// ═══════════════════════════════════════════════════════════════════════

import { SCENARIOS, TUTORIAL_SCENARIOS, COMMANDER_TRAITS, getUnitType } from '../src/core/config.js';
import { createInitialState, getAliveUnits, getUnitById, getUnitAt } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';

const MAX_TURNS = 24;
const SEEDS_PER_SCENARIO = 10; // 7 scenarios * 10 seeds = 70 campaign matches + 9 tutorial runs

function executeCoachStep(state, step) {
  if (!step || step.kind === 'end_turn') return { done: true, ok: true };

  if (step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile') {
    const res = CombatSystem.executeHqSupport(state, 'player', step.kind, step.toX, step.toY);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }

  const u = step.unitId != null ? getUnitById(state, step.unitId) : null;
  if (!u || !u.alive) return { done: false, ok: false, reason: 'missing_unit' };

  if (step.kind === 'move' || step.kind === 'hq_capture') {
    const res = UnitManager.moveUnit(state, u, step.toX, step.toY);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }
  if (step.kind === 'paradrop') {
    const res = UnitManager.deployParatrooper(state, u, step.toX, step.toY);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }
  if (step.kind === 'attack') {
    const res = CombatSystem.resolveAttack(state, u, step.toX, step.toY);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }
  if (step.kind === 'recon' || step.kind === 'sigint') {
    const res = CombatSystem.executeRecon(state, u, step.toX, step.toY);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }
  if (step.kind === 'ew') {
    const res = CombatSystem.activateEw(state, u);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }
  if (step.kind === 'resupply') {
    const target =
      step.targetId != null
        ? getUnitById(state, step.targetId)
        : getUnitAt(state, step.toX, step.toY);
    if (!target) return { done: false, ok: false, reason: 'missing_resupply_target' };
    const res = UnitManager.resupplyUnit(state, u, target);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }
  if (
    step.kind === 'engineer_trench' ||
    step.kind === 'engineer_bunker' ||
    step.kind === 'engineer_mine' ||
    step.kind === 'engineer_disarm' ||
    step.kind === 'repair'
  ) {
    const res = UnitManager.executeEngineerAction(state, u, step.toX, step.toY, step.kind);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || null };
  }

  return { done: false, ok: false, reason: `unknown_kind:${step.kind}` };
}

function runCoachMatch(scenario, seed, difficulty = 'medium', forcedCommanderTraitId = null) {
  const state = createInitialState({
    scenarioId: scenario.id,
    weather: scenario.defaultWeather || 'clear',
    aiDifficulty: scenario.isTutorial ? (scenario.diff || 'easy') : difficulty,
    rngSeed: seed
  });
  MapEngine.generateMap(state);

  if (scenario.isTutorial) {
    UnitManager.spawnScenarioForces(state, null, null);
  } else {
    const pool = UnitManager.generateCommanderPool(state, 3);
    const chosenCommander = forcedCommanderTraitId && COMMANDER_TRAITS[forcedCommanderTraitId]
      ? {
          id: `cmd_forced_${forcedCommanderTraitId}`,
          callsignKey: 'commander.callsign.sokil',
          rankKey: 'commander.rank.major',
          traitId: forcedCommanderTraitId,
          traitNameKey: COMMANDER_TRAITS[forcedCommanderTraitId].nameKey,
          traitDescKey: COMMANDER_TRAITS[forcedCommanderTraitId].descKey,
          rarity: COMMANDER_TRAITS[forcedCommanderTraitId].rarity,
          seed
        }
      : pool[seed % pool.length];
    const loadout = {
      commander: chosenCommander,
      attachments: { k9_dog: 1, thermal_optics: 1, trench_ew: 0 },
      enemyAttachments: { k9_dog: 1, thermal_optics: seed % 2, trench_ew: 0 }
    };
    UnitManager.spawnScenarioForces(state, null, loadout);
  }

  // Verify bridge-to-HQ rear depth on procedural random river maps (>= 6 tiles from both HQs)
  let minBridgeHqDist = 99;
  if (scenario.mapGen === 'random') {
    const pHq = state.units.find((u) => u.team === 'player' && u.typeId === 'hq_bunker');
    const eHq = state.units.find((u) => u.team === 'enemy' && u.typeId === 'hq_bunker');
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (state.grid?.[y]?.[x]?.type === 'bridge') {
          if (pHq) minBridgeHqDist = Math.min(minBridgeHqDist, Math.abs(x - pHq.x) + Math.abs(y - pHq.y));
          if (eHq) minBridgeHqDist = Math.min(minBridgeHqDist, Math.abs(x - eHq.x) + Math.abs(y - eHq.y));
        }
      }
    }
  }

  let illegalAdvice = 0;
  let loopErrors = 0;
  let spamResupplies = 0;
  let stalemateCycles = 0;
  let consecutivePassiveTurns = 0;
  let infLostEarly = 0;
  let lossesT1T2 = 0;
  let totalSteps = 0;

  for (let turn = 1; turn <= MAX_TURNS && !state.over; turn++) {
    state.turn = turn;
    state.activeTeam = 'player';
    state.phase = 0;
    UnitManager.startTeamTurn(state, 'player');
    CombatSystem.checkVictory(state);
    if (state.over) break;

    const seenKeys = new Set();
    let actionsThisTurn = 0;
    let guard = 0;

    while (guard++ < 80 && !state.over) {
      let step = AIController.computeBestPlayerMove(state);
      // Mirror GameLoop._buildFallbackReadyStep so isolated units (e.g. behind a blown bridge)
      // still execute a valid attack or advance step instead of idling!
      if ((!step || step.kind === 'end_turn') && actionsThisTurn === 0) {
        const ready = getAliveUnits(state, 'player').filter((u) => {
          const d = getUnitType(u.typeId);
          return d && !d.staticObj && d.damage > 0 && u.embarkedInId == null && (u.ap || 0) >= 1;
        });
        for (const u of ready) {
          if (!u.acted) {
            const tgts = CombatSystem.getValidAttackTargets(state, u) || [];
            if (tgts.length > 0) {
              step = { kind: 'attack', unitId: u.uid, toX: tgts[0].x, toY: tgts[0].y };
              break;
            }
          }
          if (!u.moved) {
            const mvs = MapEngine.getReachableTiles(state, u) || [];
            if (mvs.length > 0) {
              const eHq = state.units.find((e) => e.alive && e.team === 'enemy' && e.typeId === 'hq_bunker');
              const gx = eHq ? eHq.x : Math.floor(state.width / 2);
              const gy = eHq ? eHq.y : 1;
              mvs.sort((a, b) => (Math.abs(a.x - gx) + Math.abs(a.y - gy)) - (Math.abs(b.x - gx) + Math.abs(b.y - gy)));
              step = { kind: 'move', unitId: u.uid, toX: mvs[0].x, toY: mvs[0].y };
              break;
            }
          }
        }
      }
      if (!step || step.kind === 'end_turn') break;

      // Guardrail: verify no spam resupply (ammo >= 2 & battery >= 3 & not wounded/immobilized)
      if (step.kind === 'resupply') {
        const tgt = step.targetId != null ? getUnitById(state, step.targetId) : getUnitAt(state, step.toX, step.toY);
        if (tgt) {
          const lowAmmo = tgt.maxAmmo != null && tgt.ammo != null && tgt.ammo <= 1;
          const lowBat = tgt.maxBattery != null && tgt.battery != null && tgt.battery <= 2;
          if (!tgt.hasWounded && tgt.status !== 'immobilized' && tgt.status !== 'exhausted' && !lowAmmo && !lowBat) {
            spamResupplies++;
          }
        }
      }

      const key = `${step.kind}:${step.unitId ?? 'hq'}:${step.toX},${step.toY}`;
      if (seenKeys.has(key)) {
        loopErrors++;
        break;
      }
      seenKeys.add(key);

      const exec = executeCoachStep(state, step);
      if (!exec.ok) {
        illegalAdvice++;
        break;
      }
      actionsThisTurn++;
      totalSteps++;
      CombatSystem.checkVictory(state);
    }

    const aliveActionable = getAliveUnits(state, 'player').filter((u) => {
      const d = getUnitType(u.typeId);
      if (!d || d.staticObj || d.damage <= 0 || u.embarkedInId != null) return false;
      const canMove = !u.moved && (u.ap || 0) >= 1 && (MapEngine.getReachableTiles(state, u) || []).length > 0;
      const canShoot = !u.acted && (CombatSystem.getValidAttackTargets(state, u) || []).length > 0;
      return canMove || canShoot;
    });
    if (actionsThisTurn === 0 && aliveActionable.length > 0 && !state.over) {
      consecutivePassiveTurns++;
      if (consecutivePassiveTurns >= 2) stalemateCycles++;
    } else {
      consecutivePassiveTurns = 0;
    }

    if (turn <= 2) {
      infLostEarly = state.units.filter(
        (u) => u.team === 'player' && !u.alive && (u.typeId === 'inf' || u.typeId === 'ass')
      ).length;
    }

    if (state.over) break;

    // Enemy turn
    state.activeTeam = 'enemy';
    state.phase = 0;
    UnitManager.startTeamTurn(state, 'enemy');
    CombatSystem.checkVictory(state);
    if (state.over) break;

    AIController.runAiTurnSync(state, 'enemy');
    CombatSystem.checkVictory(state);

    if (turn <= 2) {
      lossesT1T2 = state.units.filter((u) => u.team === 'player' && !u.alive).length;
    }
  }

  const enemyEwUnit = state.units.find((u) => u.team === 'enemy' && u.typeId === 'ew');
  return {
    scenarioId: scenario.id,
    isTutorial: Boolean(scenario.isTutorial),
    seed,
    won: state.over && state.winner === 'player',
    winner: state.over ? state.winner : 'timeout',
    winReasonKey: state.winReasonKey || 'timeout',
    turns: state.turn,
    shots: state.stats?.shotsFired || 0,
    enemyEwDestroyed: Boolean(enemyEwUnit && !enemyEwUnit.alive),
    totalSteps,
    illegalAdvice,
    loopErrors,
    spamResupplies,
    stalemateCycles,
    infLostEarly,
    lossesT1T2,
    minBridgeHqDist,
    playerAlive: getAliveUnits(state, 'player').length,
    enemyAlive: getAliveUnits(state, 'enemy').length
  };
}

const t0 = Date.now();
console.log('═══════════════════════════════════════════════════════════════');
console.log('GREY ZONE 2026 — COACH WINRATE GATE (100% Best-Move Execution)');
console.log('═══════════════════════════════════════════════════════════════');

// 1. Tutorials (3 lessons x 3 seeds each = 9 runs, must be 100%)
let tutWins = 0;
let tutTotal = 0;
let totalIllegal = 0;
let totalLoops = 0;
let totalSpamResupply = 0;
let totalStalemates = 0;
let tut3IntegrityOk = true;

console.log('\n--- TUTORIALS (General Staff 3 Lessons) ---');
for (const sc of TUTORIAL_SCENARIOS) {
  let w = 0;
  let turnsSum = 0;
  let minT = 99;
  let minShots = 999;
  let ewKilledCount = 0;
  for (let s = 1; s <= 3; s++) {
    const r = runCoachMatch(sc, 1000 + s * 17);
    tutTotal++;
    if (r.won) {
      w++;
      tutWins++;
      turnsSum += r.turns;
      minT = Math.min(minT, r.turns);
      minShots = Math.min(minShots, r.shots);
      if (r.enemyEwDestroyed) ewKilledCount++;
      if (sc.id === 'tut_3_night_hq') {
        if (r.turns < 3 || !r.enemyEwDestroyed || r.shots <= 0) {
          tut3IntegrityOk = false;
        }
      }
    } else if (sc.id === 'tut_3_night_hq') {
      tut3IntegrityOk = false;
    }
    totalIllegal += r.illegalAdvice;
    totalLoops += r.loopErrors;
    totalSpamResupply += r.spamResupplies;
    totalStalemates += r.stalemateCycles;
  }
  const extra =
    sc.id === 'tut_3_night_hq'
      ? ` | MinT:${minT} (>=3) | EWKill:${ewKilledCount}/3 | MinShots:${minShots} (>0)`
      : '';
  console.log(
    `  ${sc.id.padEnd(20)} | Wins: ${w}/3 (${Math.round((w / 3) * 100)}%) | AvgWinT: ${w ? (turnsSum / w).toFixed(1) : '-'}${extra}`
  );
}

// 2. Campaign Scenarios (7 scenarios x SEEDS_PER_SCENARIO seeds, tested on medium & hard? Default matches are scenario.diff or medium)
let campWins = 0;
let campTotal = 0;
let campWinTurnsSum = 0;
let campLossesT1T2Sum = 0;

console.log('\n--- CAMPAIGN SCENARIOS (Player follows 100% Coach advice vs AI) ---');
for (const sc of SCENARIOS) {
  let w = 0;
  let l = 0;
  let to = 0;
  let turnsSum = 0;
  let stale = 0;
  let ill = 0;
  let spam = 0;
  let lossT1T2Sum = 0;
  const reasons = [];

  for (let i = 0; i < SEEDS_PER_SCENARIO; i++) {
    const seed = 2026 + i * 97 + sc.id.length * 13;
    const diff = sc.diff === 'hard' ? 'hard' : sc.diff === 'easy' ? 'easy' : 'medium';
    const r = runCoachMatch(sc, seed, diff);
    campTotal++;
    lossT1T2Sum += r.lossesT1T2;
    campLossesT1T2Sum += r.lossesT1T2;
    if (r.won) {
      w++;
      campWins++;
      turnsSum += r.turns;
      campWinTurnsSum += r.turns;
    } else if (r.winner === 'enemy') {
      l++;
      reasons.push(`L(T${r.turns})`);
    } else {
      to++;
      reasons.push(`TO(P${r.playerAlive}/E${r.enemyAlive})`);
    }
    stale += r.stalemateCycles;
    ill += r.illegalAdvice;
    spam += r.spamResupplies;
    totalIllegal += r.illegalAdvice;
    totalLoops += r.loopErrors;
    totalSpamResupply += r.spamResupplies;
    totalStalemates += r.stalemateCycles;
  }

  console.log(
    `  ${sc.id.padEnd(20)} | W:${w}/${SEEDS_PER_SCENARIO} (${String(Math.round((w / SEEDS_PER_SCENARIO) * 100)).padStart(3)}%) | L:${l} TO:${to} | AvgWinT:${w ? (turnsSum / w).toFixed(1).padStart(4) : '   -'} | T1-2Loss:${(lossT1T2Sum / SEEDS_PER_SCENARIO).toFixed(2)} | Stale:${stale} Ill:${ill} SpamSup:${spam} ${reasons.join(' ')}`
  );
}

// 3. Free Battle Skirmish Suite (42 matches: ALL 6 Commander Presets x 7 procedural river seeds!)
const freeSc = SCENARIOS.find((s) => s.id === 'free_battle');
const allCommanderTraits = Object.keys(COMMANDER_TRAITS);
const FREE_SEEDS_PER_CMD = 7; // 6 commanders * 7 seeds = 42 matches (>= 40!)
let freeWins = 0;
let freeTotal = 0;
let freeBridgeDepthOk = true;
let worstBridgeDist = 99;

console.log('\n--- FREE BATTLE SUITE (42 Matches: All 6 Commander Presets x 7 Procedural River Seeds) ---');
for (const traitId of allCommanderTraits) {
  let w = 0;
  let l = 0;
  let to = 0;
  let turnsSum = 0;
  let lossSum = 0;
  let minB = 99;
  const reasons = [];

  for (let i = 0; i < FREE_SEEDS_PER_CMD; i++) {
    const seed = 7001 + i * 131 + traitId.length * 29;
    const diff = i % 3 === 2 ? 'hard' : 'medium';
    const r = runCoachMatch(freeSc, seed, diff, traitId);
    freeTotal++;
    lossSum += r.lossesT1T2;
    minB = Math.min(minB, r.minBridgeHqDist);
    worstBridgeDist = Math.min(worstBridgeDist, r.minBridgeHqDist);
    if (r.minBridgeHqDist < 6) freeBridgeDepthOk = false;
    if (r.won) {
      w++;
      freeWins++;
      turnsSum += r.turns;
    } else if (r.winner === 'enemy') {
      l++;
      reasons.push(`L(T${r.turns})`);
    } else {
      to++;
      reasons.push(`TO(P${r.playerAlive}/E${r.enemyAlive})`);
    }
    totalIllegal += r.illegalAdvice;
    totalLoops += r.loopErrors;
    totalSpamResupply += r.spamResupplies;
    totalStalemates += r.stalemateCycles;
  }

  console.log(
    `  ${traitId.padEnd(20)} | W:${w}/${FREE_SEEDS_PER_CMD} (${String(Math.round((w / FREE_SEEDS_PER_CMD) * 100)).padStart(3)}%) | L:${l} TO:${to} | AvgWinT:${w ? (turnsSum / w).toFixed(1).padStart(4) : '   -'} | T1-2Loss:${(lossSum / FREE_SEEDS_PER_CMD).toFixed(2)} | MinBridgeHQ:${minB} ${reasons.join(' ')}`
  );
}

const campWinPct = (campWins / campTotal) * 100;
const freeWinPct = (freeWins / freeTotal) * 100;
const tutWinPct = (tutWins / tutTotal) * 100;
const avgWinTurns = campWins > 0 ? campWinTurnsSum / campWins : 0;
const avgLossesT1T2 = campTotal > 0 ? campLossesT1T2Sum / campTotal : 0;

console.log('\n═══════════════════════════════════════════════════════════════');
console.log(
  `SUMMARY (${Date.now() - t0}ms): Campaign: ${campWins}/${campTotal} (${campWinPct.toFixed(1)}%) | FreeBattle: ${freeWins}/${freeTotal} (${freeWinPct.toFixed(1)}%) | Tutorials: ${tutWins}/${tutTotal} (${tutWinPct.toFixed(1)}%)`
);
console.log(
  `Avg WinT: ${avgWinTurns.toFixed(1)} (7-13) | Avg T1-2 Loss: ${avgLossesT1T2.toFixed(2)} (<=1.0) | MinBridgeHQ: ${worstBridgeDist} (>=6) | Stale: ${totalStalemates} | Ill: ${totalIllegal} | Loops: ${totalLoops} | SpamSup: ${totalSpamResupply}`
);
console.log('═══════════════════════════════════════════════════════════════');

const passed =
  campWinPct >= 85 &&
  freeWinPct >= 85 &&
  freeBridgeDepthOk &&
  tutWinPct === 100 &&
  tut3IntegrityOk &&
  avgWinTurns >= 5 &&
  avgWinTurns <= 13.5 &&
  avgLossesT1T2 <= 1.0 &&
  totalStalemates === 0 &&
  totalIllegal === 0 &&
  totalLoops === 0 &&
  totalSpamResupply === 0;

if (!passed) {
  console.error('COACH WINRATE GATE: FAILED');
  process.exit(1);
} else {
  console.log('COACH WINRATE GATE: PASSED!');
}

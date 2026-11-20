// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — General Staff Autonomous Stress-Test & Balance Suite
// Runs 168+ full AI-vs-AI battles directly on pure src/core/ ES6 modules.
// Zero external dependencies. Run with: node scripts/night_sim.mjs
// ═══════════════════════════════════════════════════════════════════════

import {
  SCENARIOS,
  WEATHER,
  UNIT_TYPES,
  ATTACHMENTS,
  getUnitType
} from '../src/core/config.js';
import {
  createInitialState,
  serializeState,
  deserializeState,
  getAliveUnits
} from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';

const WEATHER_IDS = Object.keys(WEATHER);
const MAX_TURNS = 32;

function assertNoNaN(state, context) {
  const checkNum = (val, label) => {
    if (typeof val === 'number' && !Number.isFinite(val)) {
      throw new Error(`Non-finite number (${val}) at ${label} in ${context}`);
    }
  };
  checkNum(state.turn, 'state.turn');
  checkNum(state.phase, 'state.phase');
  checkNum(state.rngSeed, 'state.rngSeed');
  for (const [k, v] of Object.entries(state.stats || {})) {
    checkNum(v, `state.stats.${k}`);
  }
  for (const u of state.units || []) {
    checkNum(u.hp, `unit#${u.uid}.hp`);
    checkNum(u.maxHp, `unit#${u.uid}.maxHp`);
    checkNum(u.ap, `unit#${u.uid}.ap`);
    checkNum(u.maxAp, `unit#${u.uid}.maxAp`);
    checkNum(u.xp, `unit#${u.uid}.xp`);
    checkNum(u.x, `unit#${u.uid}.x`);
    checkNum(u.y, `unit#${u.uid}.y`);
    if (u.ammo !== null && u.ammo !== undefined) checkNum(u.ammo, `unit#${u.uid}.ammo`);
    if (u.battery !== null && u.battery !== undefined) checkNum(u.battery, `unit#${u.uid}.battery`);
  }
}

function runSingleMatch({
  scenarioId,
  weather,
  seed,
  difficulty = 'hard',
  playerFaction = null,
  aiFaction = null,
  equalAttachments = false
}) {
  const opts = {
    scenarioId,
    weather,
    aiDifficulty: difficulty,
    rngSeed: seed
  };
  if (playerFaction) opts.playerFaction = playerFaction;
  if (aiFaction) opts.aiFaction = aiFaction;

  let state = createInitialState(opts);
  MapEngine.generateMap(state);

  const pool = UnitManager.generateCommanderPool(state, 3);
  const pickedCmd = pool[seed % pool.length];
  const loadout = {
    commander: pickedCmd,
    attachments: equalAttachments
      ? { k9_dog: 1, thermal_optics: 1, trench_ew: 1 }
      : { k9_dog: 1, thermal_optics: seed % 2, trench_ew: seed % 3 === 0 ? 1 : 0 },
    enemyAttachments: equalAttachments
      ? { k9_dog: 1, thermal_optics: 1, trench_ew: 1 }
      : { k9_dog: 1, thermal_optics: (seed + 1) % 2, trench_ew: (seed + 1) % 3 === 0 ? 1 : 0 }
  };

  UnitManager.spawnScenarioForces(state, null, loadout);

  const bonyaCount = state.units.filter(
    (u) => u.dogCallsignKey === ATTACHMENTS.k9_dog.easterEggCallsignKey
  ).length;
  const futureGenCount =
    (state.commanders?.player?.traitId === 'future_general' ? 1 : 0) +
    (state.commanders?.enemy?.traitId === 'future_general' ? 1 : 0);

  let serializationChecks = 0;
  let reachedNight = false;
  let totalActions = 0;

  for (let turn = 1; turn <= MAX_TURNS && !state.over; turn++) {
    state.turn = turn;
    state.activeTeam = 'player';
    state.phase = 0;
    UnitManager.startTeamTurn(state, 'player');
    if (state.timeOfDay === 'night') reachedNight = true;

    CombatSystem.checkVictory(state);
    if (state.over) break;

    const pRes = AIController.runAiTurnSync(state, 'player');
    totalActions += pRes.actions.length;
    assertNoNaN(state, `${scenarioId}/${weather}/seed=${seed}/T${turn}P`);

    // Mid-battle JSON round-trip check
    if (turn === 3 || turn === 9) {
      const json1 = serializeState(state);
      const restored = deserializeState(json1);
      const json2 = serializeState(restored);
      if (json1 !== json2) {
        throw new Error(`Serialization round-trip drift at ${scenarioId}/${weather}/seed=${seed}/T${turn}`);
      }
      state = restored;
      serializationChecks++;
    }

    CombatSystem.checkVictory(state);
    if (state.over) break;

    state.activeTeam = 'enemy';
    state.phase = 0;
    UnitManager.startTeamTurn(state, 'enemy');
    CombatSystem.checkVictory(state);
    if (state.over) break;

    const eRes = AIController.runAiTurnSync(state, 'enemy');
    totalActions += eRes.actions.length;
    assertNoNaN(state, `${scenarioId}/${weather}/seed=${seed}/T${turn}E`);
    CombatSystem.checkVictory(state);
  }

  // Tie-break on turn cap by surviving cost value for balance diagnostics
  let timeoutWinner = 'draw';
  if (!state.over) {
    const pVal = getAliveUnits(state, 'player').reduce((s, u) => s + (getUnitType(u.typeId)?.cost || 2) * (u.hp / u.maxHp), 0);
    const eVal = getAliveUnits(state, 'enemy').reduce((s, u) => s + (getUnitType(u.typeId)?.cost || 2) * (u.hp / u.maxHp), 0);
    if (pVal > eVal * 1.15) timeoutWinner = 'player';
    else if (eVal > pVal * 1.15) timeoutWinner = 'enemy';
  }

  const winner = state.over ? state.winner : timeoutWinner;
  const winnerFaction =
    winner === 'player'
      ? state.playerFaction
      : winner === 'enemy'
        ? state.aiFaction
        : 'draw';

  const unitKills = {};
  const unitSpawned = {};
  for (const u of state.units) {
    unitSpawned[u.typeId] = (unitSpawned[u.typeId] || 0) + 1;
    unitKills[u.typeId] = (unitKills[u.typeId] || 0) + (u.kills || 0);
  }

  return {
    scenarioId,
    weather,
    seed,
    over: state.over,
    winner,
    winnerFaction,
    playerFaction: state.playerFaction,
    aiFaction: state.aiFaction,
    turns: state.turn,
    totalActions,
    serializationChecks,
    reachedNight,
    bonyaCount,
    futureGenCount,
    stats: { ...state.stats },
    unitKills,
    unitSpawned
  };
}

function main() {
  const t0 = Date.now();
  const results = [];
  const errors = [];

  // 1. Campaign & Weather Matrix: 7 scenarios x 4 weathers x 5 seeds = 140 battles
  let seedCounter = 1001;
  for (const sc of SCENARIOS) {
    for (const w of WEATHER_IDS) {
      for (let i = 0; i < 5; i++) {
        const seed = seedCounter++;
        try {
          const r = runSingleMatch({
            scenarioId: sc.id,
            weather: w,
            seed,
            difficulty: i % 2 === 0 ? 'hard' : 'medium'
          });
          results.push({ group: 'campaign', ...r });
        } catch (err) {
          errors.push({ scenarioId: sc.id, weather: w, seed, message: err.stack || String(err) });
        }
      }
    }
  }

  // 2. Equal-Conditions Faction Balance Suite: 40 battles on free_battle (20 Blue-as-Player + 20 Red-as-Player)
  for (let i = 0; i < 40; i++) {
    const seed = 5000 + i;
    const weather = WEATHER_IDS[i % WEATHER_IDS.length];
    const swapSides = i >= 20;
    try {
      const r = runSingleMatch({
        scenarioId: 'free_battle',
        weather,
        seed,
        difficulty: 'medium',
        playerFaction: swapSides ? 'red' : 'blue',
        aiFaction: swapSides ? 'blue' : 'red',
        equalAttachments: true
      });
      results.push({ group: 'equal', ...r });
    } catch (err) {
      errors.push({ scenarioId: 'free_battle_eq', weather, seed, message: err.stack || String(err) });
    }
  }

  const elapsedMs = Date.now() - t0;

  // Aggregate stats
  const byScenario = {};
  const byWeather = {};
  const unitStats = {};
  const equalFactions = { blue: 0, red: 0, draw: 0, total: 0, playerWins: 0, enemyWins: 0 };
  const totals = {
    matches: results.length,
    decisive: 0,
    totalTurns: 0,
    serChecks: 0,
    reachedNight: 0,
    wounded: 0,
    evacuated: 0,
    woundedLost: 0,
    concussions: 0,
    k9Warnings: 0,
    trenchEwJams: 0,
    dronesJammed: 0,
    bonyaCount: 0,
    futureGenCount: 0
  };

  for (const r of results) {
    if (r.over) totals.decisive++;
    totals.totalTurns += r.turns;
    totals.serChecks += r.serializationChecks;
    if (r.reachedNight) totals.reachedNight++;
    totals.wounded += r.stats.woundedCount || 0;
    totals.evacuated += r.stats.woundedEvacuated || 0;
    totals.woundedLost += r.stats.woundedLost || 0;
    totals.concussions += r.stats.concussions || 0;
    totals.k9Warnings += r.stats.k9Warnings || 0;
    totals.trenchEwJams += r.stats.trenchEwJams || 0;
    totals.dronesJammed += r.stats.dronesJammed || 0;
    totals.bonyaCount += r.bonyaCount;
    totals.futureGenCount += r.futureGenCount;

    if (r.group === 'campaign') {
      if (!byScenario[r.scenarioId]) byScenario[r.scenarioId] = { player: 0, enemy: 0, draw: 0, total: 0, turns: 0 };
      const bs = byScenario[r.scenarioId];
      bs.total++;
      bs.turns += r.turns;
      if (r.winner === 'player') bs.player++;
      else if (r.winner === 'enemy') bs.enemy++;
      else bs.draw++;
    } else {
      equalFactions.total++;
      if (r.winner === 'player') equalFactions.playerWins++;
      else if (r.winner === 'enemy') equalFactions.enemyWins++;
      if (r.winnerFaction === 'blue') equalFactions.blue++;
      else if (r.winnerFaction === 'red') equalFactions.red++;
      else equalFactions.draw++;
    }

    if (!byWeather[r.weather]) byWeather[r.weather] = { blue: 0, red: 0, draw: 0, total: 0 };
    const bw = byWeather[r.weather];
    bw.total++;
    if (r.winnerFaction === 'blue') bw.blue++;
    else if (r.winnerFaction === 'red') bw.red++;
    else bw.draw++;

    for (const [tid, spawned] of Object.entries(r.unitSpawned)) {
      if (!unitStats[tid]) unitStats[tid] = { spawned: 0, kills: 0 };
      unitStats[tid].spawned += spawned;
      unitStats[tid].kills += r.unitKills[tid] || 0;
    }
  }

  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`GREY ZONE 2026 — NIGHT SIM REPORT (${results.length} matches in ${elapsedMs}ms)`);
  console.log('═══════════════════════════════════════════════════════════════');
  console.log(`Errors: ${errors.length} | Decisive: ${totals.decisive}/${totals.matches} | Avg Turns: ${(totals.totalTurns / Math.max(1, totals.matches)).toFixed(1)} | JSON Round-Trips: ${totals.serChecks}`);
  console.log(`Night Reached: ${totals.reachedNight} | Wounded: ${totals.wounded} (Evac: ${totals.evacuated}, Lost: ${totals.woundedLost}) | Concussions: ${totals.concussions}`);
  console.log(`K9 Warnings: ${totals.k9Warnings} | Bonya Spawns: ${totals.bonyaCount} | Trench EW Jams: ${totals.trenchEwJams} | Total UAV Jams: ${totals.dronesJammed} | Future Generals: ${totals.futureGenCount}`);
  console.log('\n--- CAMPAIGN SCENARIOS (Player vs Enemy) ---');
  for (const [scId, s] of Object.entries(byScenario)) {
    const pPct = ((s.player / s.total) * 100).toFixed(0);
    const ePct = ((s.enemy / s.total) * 100).toFixed(0);
    const dPct = ((s.draw / s.total) * 100).toFixed(0);
    console.log(`  ${scId.padEnd(20)} | P:${String(s.player).padStart(2)} (${pPct.padStart(3)}%) | E:${String(s.enemy).padStart(2)} (${ePct.padStart(3)}%) | D:${String(s.draw).padStart(2)} (${dPct.padStart(2)}%) | AvgT: ${(s.turns / s.total).toFixed(1)}`);
  }

  console.log('\n--- EQUAL-CONDITIONS FACTION BALANCE (free_battle, 40 swapped matches) ---');
  const eqDecisive = Math.max(1, equalFactions.blue + equalFactions.red);
  console.log(`  BLUE: ${equalFactions.blue}/${equalFactions.total} (${((equalFactions.blue / eqDecisive) * 100).toFixed(1)}% of decisive)`);
  console.log(`  RED : ${equalFactions.red}/${equalFactions.total} (${((equalFactions.red / eqDecisive) * 100).toFixed(1)}% of decisive)`);
  console.log(`  DRAW: ${equalFactions.draw}/${equalFactions.total} | 1st-Turn (Player) Wins: ${equalFactions.playerWins} vs 2nd-Turn (Enemy) Wins: ${equalFactions.enemyWins}`);

  console.log('\n--- WEATHER SPLIT (All Matches, Blue vs Red) ---');
  for (const [wId, w] of Object.entries(byWeather)) {
    console.log(`  ${wId.padEnd(14)} | Blue: ${String(w.blue).padStart(2)} | Red: ${String(w.red).padStart(2)} | Draw: ${String(w.draw).padStart(2)}`);
  }

  console.log('\n--- TOP UNIT KILL EFFICIENCY (Kills / Spawned) ---');
  const rankedUnits = Object.entries(unitStats)
    .filter(([, u]) => u.spawned >= 10)
    .map(([id, u]) => ({ id, cost: UNIT_TYPES[id]?.cost || 1, spawned: u.spawned, kills: u.kills, kpu: u.kills / u.spawned, kpc: u.kills / (u.spawned * (UNIT_TYPES[id]?.cost || 1)) }))
    .sort((a, b) => b.kpu - a.kpu);
  for (const u of rankedUnits.slice(0, 12)) {
    console.log(`  ${u.id.padEnd(13)} | cost:${u.cost} | spawned:${String(u.spawned).padStart(4)} | kills:${String(u.kills).padStart(4)} | K/unit:${u.kpu.toFixed(2)} | K/cost:${u.kpc.toFixed(2)}`);
  }

  if (errors.length > 0) {
    console.error('\nERRORS DETECTED:');
    for (const e of errors.slice(0, 5)) {
      console.error(e);
    }
    process.exit(1);
  }
}

main();

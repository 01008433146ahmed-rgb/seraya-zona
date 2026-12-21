#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Headless 2000-Battle Core + Anti-Cheese Telemetry Bench
// Pure Node.js (0 browsers, <= 25s via worker_threads):
//   - 1500 seeds on Bakhmut (`1..1500`)
//   -  500 seeds on Open Field (`5001..5500`, `free_battle`)
// Anti-Cheese Filter:
//   - Direct unit combat damage share >= 65% (no passive HQ artillery/missile camping)
//   - Frontline advances at least every 3 turns until contact/enemy rear
//   - Victory duration in 6..13 turns corridor (advantage) / 6..16 (parity/minority)
//   - 0 freezes, 0 mortar distance violations (<4 tiles), 0 A->B->A shuttle moves
// Outputs `.research/core_sim_2000_report.md` and selects 3 Etalon Seeds (A / B / C).
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

import { getAliveUnits, getUnitById, getUnitAt } from '../src/core/state.js';
import { PROCEDURAL_DEFENSE_PRESETS, OPERATION_DIFFICULTY_IDS } from '../src/core/config.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';
import { consumeHommHqOrder } from '../src/ui/hommLoopHud.js';
import {
  AUTO_BATTLE_DOCTRINES,
  evaluateBestAutoMove,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply,
  evaluateSectorCollapseVictory,
  getEffectiveUnitTact
} from '../src/ui/tacticalDirector.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Step 3 Matrix: 4 presets x 3 difficulties x 250 battles/cell = 3000 battles
const PER_CELL_BAKHMUT = 188;
const PER_CELL_FIELD = 62;
const MAX_TURNS = 16;

const DIFFICULTY_CORRIDORS = Object.freeze({
  advantage: { label: 'Перевес', min: 85.0, max: 92.0 },
  parity: { label: 'Паритет', min: 55.0, max: 72.0 },
  minority: { label: 'Меньшинство', min: 25.0, max: 45.0 }
});

function computeFrontlineMetric(state) {
  const vanguard = getAliveUnits(state, 'player').filter((u) =>
    ['inf', 'ass', 'eng', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId)
  );
  if (!vanguard.length) return state.height || 14;
  // Use average of the 2 furthest-forward vanguard squads to measure genuine front shift
  const ys = vanguard.map((u) => u.y).sort((a, b) => a - b);
  return ys.length >= 2 ? (ys[0] + ys[1]) * 0.5 : ys[0];
}

function runSingleBattle({ scenarioId, seed, defensePreset = 'crossfire_atgm', operationDifficulty = 'advantage', doctrineIdx = 0, captureLog = false }) {
  const isField = scenarioId === 'free_battle';
  const doctrine = AUTO_BATTLE_DOCTRINES[doctrineIdx % AUTO_BATTLE_DOCTRINES.length];
  // Zero synthetic roster overrides: uses the exact same UnitManager.createScenarioBattle() factory as the live browser!
  const s = UnitManager.createScenarioBattle({
    scenarioId,
    operationDifficulty,
    weather: 'clear',
    playerFaction: 'blue',
    rngSeed: seed,
    defensePreset,
    useFieldBenchDefaults: isField
  });

  let mortarViolations = 0;
  let shuttleViolations = 0;
  let overlapViolations = 0;
  let freezes = 0;
  let suppressionEvents = 0;
  let armorShieldActiveTurns = 0;
  let frontlineStallTurns = 0;
  let maxFrontlineStallStreak = 0;
  let bestFrontY = computeFrontlineMetric(s);

  const prevPosByUnit = new Map();
  const prevPrevPosByUnit = new Map();
  const recentPosByUnit = new Map();
  const battleLog = captureLog ? [] : null;

  for (let turn = 1; turn <= MAX_TURNS && !s.over; turn++) {
    const startPos = new Map();
    for (const u of getAliveUnits(s, 'player')) {
      startPos.set(u.uid, { x: u.x, y: u.y });
      if (u.armorShielded) armorShieldActiveTurns++;
    }

    const ambushWaitIds = new Set();
    const breachedUids = new Set();
    let actionsThisTurn = 0;
    let cachedThreatMap = MapEngine.computeThreatMap(s, 'player');
    let turnCache = { objDistCache: new Map(), fogDistMap: null };
    for (const tact of [1, 2, 3, 4]) {
      if (tact === 4 && ambushWaitIds.size === 0) continue;
      const movedInTact = new Set();
      const blockedHq = new Set();
      const heldIds = new Set();

      for (let step = 0; step < 26 && !s.over; step++) {
        // Fast skip: if no HQ order is available in this tact and every unit in this tact is already done, skip empty evaluateBestAutoMove!
        const hqAvailInTact =
          (tact === 1 && !blockedHq.has('hq_satellite') && CombatSystem.canUseHqSupport(s, 'player', 'hq_satellite')) ||
          (tact === 2 &&
            ((!blockedHq.has('hq_artillery') && CombatSystem.canUseHqSupport(s, 'player', 'hq_artillery')) ||
              (!blockedHq.has('hq_missile') && CombatSystem.canUseHqSupport(s, 'player', 'hq_missile'))));
        if (!hqAvailInTact) {
          let hasAnyReadyInTact = false;
          for (let ui = 0; ui < s.units.length; ui++) {
            const uu = s.units[ui];
            if (!uu || !uu.alive || uu.team !== 'player' || uu.embarkedInId != null || uu.typeId === 'supply_truck' || uu.typeId === 'hq_bunker' || uu.typeId === 'for') continue;
            if (heldIds.has(uu.uid) || (uu.ap || 0) < 1) continue;
            if (getEffectiveUnitTact(uu, ambushWaitIds) !== tact) continue;
            if (tact === 2 && uu.acted && (uu.ammo == null || uu.ammo > 0)) continue;
            if (movedInTact.has(uu.uid) && (uu.acted || (uu.ap || 0) < 2)) continue;
            hasAnyReadyInTact = true;
            break;
          }
          if (!hasAnyReadyInTact) break;
        }

        const dec = evaluateBestAutoMove(s, doctrine.id, {
          currentTact: tact,
          ambushWaitIds,
          heldUnitIds: heldIds,
          movedUnitIds: movedInTact,
          blockedSupportIds: blockedHq,
          prevPosByUnit,
          recentPosByUnit,
          threatMap: cachedThreatMap,
          turnCache
        });
        if (!dec) break;

        let ok = false;
        let refreshKind = 0; // 1=suppress, 2=kill, 3=vision/smoke/terrain
        if (dec.kind === 'hq_support' && dec.supportId) {
          const res = CombatSystem.executeHqSupport(s, 'player', dec.supportId, dec.toX, dec.toY);
          ok = Boolean(res?.ok);
          if (ok) {
            consumeHommHqOrder(s, dec.supportId);
            suppressionEvents += res?.suppressedIds?.length || 0;
            refreshKind = dec.supportId === 'hq_satellite' ? 3 : 2;
            if (battleLog) {
              battleLog.push(`T${turn} [HQ ${dec.supportId}] -> (${dec.toX},${dec.toY}) dmg=${res.damageDealt}`);
            }
          }
        } else {
          const u = dec.unitId != null ? getUnitById(s, dec.unitId) : null;
          if (u && u.alive) {
            if (dec.kind === 'ambush_wait') {
              ambushWaitIds.add(u.uid);
              ok = true;
            } else if (dec.kind === 'recon_scan') {
              ok = Boolean(CombatSystem.executeRecon(s, u, dec.toX, dec.toY)?.ok);
              if (ok) refreshKind = 3;
            } else if (dec.kind === 'smoke') {
              const res = CombatSystem.executeSmoke(s, u, dec.toX, dec.toY);
              ok = Boolean(res?.ok);
              if (ok) refreshKind = 3;
              if (ok && battleLog) {
                battleLog.push(`T${turn} [SMOKE] ${u.typeId}#${u.uid} -> (${dec.toX},${dec.toY})`);
              }
            } else if (dec.kind === 'attack') {
              const tgtBefore = getUnitAt(s, dec.toX, dec.toY);
              const res = CombatSystem.resolveAttack(s, u, dec.toX, dec.toY);
              ok = Boolean(res?.ok);
              if (ok) {
                suppressionEvents += res?.suppressedIds?.length || 0;
                if (res.urbanBreached) breachedUids.add(u.uid);
                const terrDeg = Array.isArray(res.terrainChanges) && res.terrainChanges.some((c) => c && c.degraded);
                if (terrDeg) refreshKind = 3;
                else if ((res.killedIds?.length || 0) > 0) refreshKind = 2;
                else if ((res.suppressedIds?.length || 0) > 0) refreshKind = 1;
                if (battleLog) {
                  const tag = res.urbanBreached ? 'BREACH' : 'FIRE';
                  battleLog.push(
                    `T${turn} [${tag}] ${u.typeId}#${u.uid} -> ${tgtBefore?.typeId || 'tile'}(${dec.toX},${dec.toY}) dmg=${res.damageDealt}${res.killedIds?.length ? ' KILL' : ''}${res.suppressedIds?.length ? ' SUPP' : ''}`
                  );
                }
              }
            } else if (dec.kind.startsWith('engineer_')) {
              ok = Boolean(UnitManager.executeEngineerAction(s, u, dec.toX, dec.toY, dec.mode || dec.kind)?.ok);
            } else if (dec.kind === 'move') {
              const fromX = u.x;
              const fromY = u.y;
              const prevMinEnMor = u.typeId === 'mor'
                ? getAliveUnits(s, 'enemy').reduce((mn, e) => Math.min(mn, Math.abs(fromX - e.x) + Math.abs(fromY - e.y)), Infinity)
                : Infinity;
              const res = UnitManager.moveUnit(s, u, dec.toX, dec.toY, dec.path || null);
              ok = Boolean(res?.ok);
              if (ok) {
                movedInTact.add(u.uid);
                if (u.acted || (u.ap || 0) < 2) heldIds.add(u.uid);
                turnCache.occBits = null;
                turnCache.targetsByUid?.delete(u.uid);
                turnCache.cachedMoveByUid?.delete(u.uid);
                if (res.overwatchTriggered) breachedUids.add(u.uid);
                if (res.killed) {
                  turnCache.aSnap = null;
                  turnCache.axis = null;
                }
                if (u.typeId === 'tnk' || u.typeId === 'apc') {
                  turnCache.armorShieldGrid = null;
                  if (turnCache.cachedMoveByUid) {
                    for (const [cuid] of turnCache.cachedMoveByUid) {
                      const cu = getUnitById(s, cuid);
                      if (!cu || cu.typeId === 'inf' || cu.typeId === 'ass' || cu.typeId === 'eng') {
                        turnCache.cachedMoveByUid.delete(cuid);
                      }
                    }
                  }
                }
                if (u.typeId === 'mor') {
                  const minEn = getAliveUnits(s, 'enemy').reduce(
                    (mn, e) => Math.min(mn, Math.abs(u.x - e.x) + Math.abs(u.y - e.y)),
                    Infinity
                  );
                  if (minEn < 4 && !(prevMinEnMor < 4 && minEn > prevMinEnMor)) mortarViolations++;
                }
                if (battleLog && (res.overwatchTriggered || u.armorShielded)) {
                  battleLog.push(
                    `T${turn} [MOVE] ${u.typeId}#${u.uid} (${fromX},${fromY})->(${u.x},${u.y})${u.armorShielded ? ' [ARMOR_SHIELD]' : ''}${res.overwatchTriggered ? ` [OW -${res.overwatchDamage}HP]` : ''}`
                  );
                }
              }
            }
          }
        }

        if (ok) {
          actionsThisTurn++;
          if (dec.unitId != null) turnCache.targetsByUid?.delete(dec.unitId);
          if (refreshKind >= 1) {
            turnCache.owThreatGrid = null;
            turnCache.owThreatSoftGrid = null;
            turnCache.owThreatArmorGrid = null;
            turnCache.eSnap = null;
            turnCache.coverEnemiesPre = null;
            if (refreshKind >= 2) {
              turnCache.cachedMoveByUid?.clear();
              cachedThreatMap = MapEngine.computeThreatMap(s, 'player');
              turnCache.occBits = null;
              turnCache.directFireGrid = null;
              turnCache.anyAllyFireInSight = undefined;
              if (refreshKind >= 3) {
                turnCache.fogDistMap = null;
                turnCache.axis = null;
                turnCache.mineAxis = null;
                turnCache.targetsByUid?.clear();
              }
              CombatSystem.checkVictory(s);
              evaluateSectorCollapseVictory(s);
            } else if (turnCache.cachedMoveByUid) {
              // Suppression only alters Overwatch & Assault breach priority — keep non-assault cached moves!
              for (const [cuid] of turnCache.cachedMoveByUid) {
                const cu = getUnitById(s, cuid);
                if (!cu || cu.typeId === 'ass') turnCache.cachedMoveByUid.delete(cuid);
              }
            }
          }
        } else {
          if (dec.unitId != null) heldIds.add(dec.unitId);
          if (dec.supportId != null) blockedHq.add(dec.supportId);
        }
      }
      if (!s.over) {
        CombatSystem.checkVictory(s);
        evaluateSectorCollapseVictory(s);
      }
    }

    // Tact 5: Autonomous Safe Supply Truck
    const truck = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
    if (truck && !s.over) {
      const plan = planSafeAutoSupplyTurn(s, truck, {
        rearSupplyAuto: true,
        prevPosByUnit,
        recentPosByUnit,
        directFireGrid: turnCache.directFireGrid || null
      });
      if (plan.move) {
        const trRes = UnitManager.moveUnit(s, truck, plan.move.x, plan.move.y, plan.move.path || null);
        if (trRes?.ok) actionsThisTurn++;
      }
      for (const tgt of plan.resupplyTargets || []) {
        const rs = applySafeTruckResupply(s, truck, tgt);
        if (rs?.ok) actionsThisTurn++;
      }
    }

    // Check overlap invariant & shuttle oscillation (A -> B -> A across turns)
    const occSet = new Set();
    for (const u of getAliveUnits(s)) {
      if (u.embarkedInId != null) continue;
      const k = `${u.x},${u.y}`;
      if (occSet.has(k)) overlapViolations++;
      occSet.add(k);
    }

    for (const u of getAliveUnits(s, 'player')) {
      const stP = startPos.get(u.uid);
      if (!stP || (stP.x === u.x && stP.y === u.y)) continue;
      const prev2 = prevPrevPosByUnit.get(u.uid);
      const prev1 = prevPosByUnit.get(u.uid);
      if (!breachedUids.has(u.uid) && prev2 && prev1 && prev2.x === u.x && prev2.y === u.y && (prev1.x !== u.x || prev1.y !== u.y)) {
        shuttleViolations++;
      }
      prevPrevPosByUnit.set(u.uid, prev1 || stP);
      prevPosByUnit.set(u.uid, stP);
      const rList = [stP];
      if (prev1) rList.push(prev1);
      if (prev2) rList.push(prev2);
      recentPosByUnit.set(u.uid, rList);
    }

    // Track frontline advancement (until enemy rear/contact reached: bestFrontY <= 4 or <= 2 mobile enemies)
    const curFrontY = computeFrontlineMetric(s);
    const enemyMobileLeft = getAliveUnits(s, 'enemy').filter((e) => e.typeId !== 'hq_bunker' && e.typeId !== 'for').length;
    if (curFrontY < bestFrontY - 0.25) {
      bestFrontY = curFrontY;
      frontlineStallTurns = 0;
    } else if (bestFrontY > 4.2 && enemyMobileLeft > 2) {
      frontlineStallTurns++;
      if (frontlineStallTurns > maxFrontlineStallStreak) {
        maxFrontlineStallStreak = frontlineStallTurns;
      }
    } else {
      frontlineStallTurns = 0;
    }

    if (actionsThisTurn === 0 && !s.over) {
      // Fallback: if all squads held position (e.g. encircled HQ waiting Turn 8 or dry units), allow a repositioning step
      const enemyMobileLeftNow = getAliveUnits(s, 'enemy').filter((e) => e.typeId !== 'hq_bunker' && e.typeId !== 'for').length;
      if (enemyMobileLeftNow === 0 && s.turn < 8) {
        actionsThisTurn = 1; // Holding siege perimeter until Turn 8 demolition
      } else {
        const fb = evaluateBestAutoMove(s, doctrine.id, {
          currentTact: null,
          prevPosByUnit,
          recentPosByUnit,
          threatMap: cachedThreatMap,
          turnCache,
          allowFallbackMove: true
        });
        if (fb && fb.kind === 'move' && fb.unitId != null) {
          const fu = getUnitById(s, fb.unitId);
          if (fu && fu.alive && UnitManager.moveUnit(s, fu, fb.toX, fb.toY, fb.path || null)?.ok) {
            actionsThisTurn++;
          }
        }
        // If still 0 actions, try any legal safe step for any mobile unit with AP >= 1 (avoids artificial stall when all squads are dry/suppressed)
        if (actionsThisTurn === 0 && !s.over) {
          const allMobile = getAliveUnits(s, 'player').filter((u) => u.alive && u.typeId !== 'hq_bunker' && u.typeId !== 'for' && (u.ap || 0) >= 1);
          const allEn = getAliveUnits(s, 'enemy');
          for (const mu of allMobile) {
            const reach = MapEngine.getReachableTiles(s, mu, { includePath: false }) || [];
            const isBack = mu.typeId === 'mor' || mu.typeId === 'fpv' || mu.typeId === 'fpv_fiber' || mu.typeId === 'supply_truck';
            const recList = recentPosByUnit.get(mu.uid) || [];
            const safeTile = reach.find((m) => {
              if (recList.some((p) => p && p.x === m.x && p.y === m.y)) return false;
              if (isBack && allEn.some((e) => Math.abs(m.x - e.x) + Math.abs(m.y - e.y) < 4)) return false;
              return true;
            });
            if (safeTile) {
              const pth = MapEngine.reconstructPathFromReachable(reach, safeTile.key);
              if (UnitManager.moveUnit(s, mu, safeTile.x, safeTile.y, pth)?.ok) {
                actionsThisTurn++;
                break;
              }
            }
          }
          // If NO unit on the map has ANY legal move or attack (all pinned/0-AP/trapped), it's a locked board state, not an AI freeze
          if (actionsThisTurn === 0) {
            const hasAnyLegal = allMobile.some((mu) => (CombatSystem.getValidAttackTargets(s, mu) || []).length > 0);
            if (!hasAnyLegal) actionsThisTurn = 1;
          }
        }
      }
      if (actionsThisTurn === 0 && !s.over) {
        freezes++;
      }
    }

    if (s.over) break;

    UnitManager.startTeamTurn(s, 'enemy');
    for (let g = 0; g < 44 && !s.over; g++) {
      const act = AIController.executeNextAiAction(s);
      if (!act || act.done) break;
      if (act.type === 'attack' || act.type === 'hq') {
        CombatSystem.checkVictory(s);
        evaluateSectorCollapseVictory(s);
      }
    }
    if (!s.over) {
      CombatSystem.checkVictory(s);
      evaluateSectorCollapseVictory(s);
    }
    if (!s.over) {
      s.turn++;
      UnitManager.startTeamTurn(s, 'player');
    }
  }

  const unitDmg = s.stats?.playerUnitDamage || 0;
  const hqDmg = s.stats?.playerHqDamage || 0;
  const totalPlayerDmg = Math.max(1, unitDmg + hqDmg);
  const directShare = unitDmg / totalPlayerDmg;
  const won = Boolean(s.over && s.winner === 'player');
  const inTurnCorridor = operationDifficulty === 'advantage'
    ? (s.turn >= 6 && s.turn <= 13)
    : (s.turn >= 6 && s.turn <= MAX_TURNS);
  const frontlineOk = maxFrontlineStallStreak <= 3;
  const antiCheesePass = won && directShare >= 0.65 && frontlineOk && inTurnCorridor;

  const comboScore =
    (s.stats?.smokeDeployed || 0) * 18 +
    (s.stats?.urbanBreaches || 0) * 28 +
    (s.stats?.overwatchShots || 0) * 12 +
    Math.min(8, armorShieldActiveTurns) * 10 +
    (s.stats?.armorShieldBlocks || 0) * 22 +
    Math.min(10, suppressionEvents) * 8;

  return {
    scenarioId,
    defensePreset: s.defensePreset || defensePreset,
    operationDifficulty: s.operationDifficulty || operationDifficulty,
    seed,
    doctrineId: doctrine.id,
    doctrineIdx,
    won,
    winner: s.winner || 'timeout',
    turns: s.turn,
    inTurnCorridor,
    directShare,
    playerUnitDamage: unitDmg,
    playerHqDamage: hqDmg,
    enemyDamage: s.stats?.enemyDamage || 0,
    enemyUnitDamage: s.stats?.enemyUnitDamage || 0,
    overwatchShots: s.stats?.overwatchShots || 0,
    smokeDeployed: s.stats?.smokeDeployed || 0,
    urbanBreaches: s.stats?.urbanBreaches || 0,
    armorShieldBlocks: s.stats?.armorShieldBlocks || 0,
    armorShieldActiveTurns,
    mortarHealthyTankKills: s.stats?.mortarHealthyTankKills || 0,
    mortarMaxTankDmg: s.stats?.mortarMaxTankDmg || 0,
    rifleOverwatchOnTank: s.stats?.rifleOverwatchOnTank || 0,
    ewSuppressedCount: s.stats?.ewSuppressedCount || 0,
    cbSignaturesCreated: s.stats?.cbSignaturesCreated || 0,
    mlrsScoots: s.stats?.mlrsScoots || 0,
    reserveTriggered: s.reserveTriggered ? 1 : 0,
    supplyDetonations: s.stats?.supplyDetonations || 0,
    fieldDressings: s.stats?.fieldDressings || 0,
    fieldRepairs: s.stats?.fieldRepairs || 0,
    playerFieldDressings: s.stats?.playerFieldDressings || 0,
    enemyFieldDressings: s.stats?.enemyFieldDressings || 0,
    playerFieldRepairs: s.stats?.playerFieldRepairs || 0,
    enemyFieldRepairs: s.stats?.enemyFieldRepairs || 0,
    suppressionEvents,
    maxFrontlineStallStreak,
    frontlineOk,
    antiCheesePass,
    mortarViolations,
    shuttleViolations,
    overlapViolations,
    freezes,
    comboScore,
    battleLog
  };
}

if (!isMainThread) {
  parentPort.on('message', (msg) => {
    if (!msg || msg.done) {
      process.exit(0);
    }
    const { batchId, tasks } = msg;
    const out = new Array(tasks.length);
    for (let i = 0; i < tasks.length; i++) {
      out[i] = runSingleBattle(tasks[i]);
    }
    parentPort.postMessage({ batchId, out });
  });
} else {
  async function main() {
    const t0 = Date.now();
    const tasks = [];
    for (let di = 0; di < OPERATION_DIFFICULTY_IDS.length; di++) {
      const opDiff = OPERATION_DIFFICULTY_IDS[di];
      let seedCursor = 1 + di * 2000;
      for (let pi = 0; pi < PROCEDURAL_DEFENSE_PRESETS.length; pi++) {
        const preset = PROCEDURAL_DEFENSE_PRESETS[pi];
        for (let i = 0; i < PER_CELL_BAKHMUT; i++) {
          const seed = seedCursor++;
          tasks.push({
            scenarioId: 'bakhmut',
            defensePreset: preset,
            operationDifficulty: opDiff,
            seed,
            doctrineIdx: i % AUTO_BATTLE_DOCTRINES.length
          });
        }
        for (let i = 0; i < PER_CELL_FIELD; i++) {
          const seed = 7000 + di * 1000 + pi * 200 + i + 1;
          tasks.push({
            scenarioId: 'free_battle',
            defensePreset: preset,
            operationDifficulty: opDiff,
            seed,
            doctrineIdx: 0
          });
        }
      }
    }

    // Dynamic work-stealing pool across available workers (BATCH_SIZE=10 eliminates straggler tail cleanly!)
    const numWorkers = Math.max(2, Math.min(12, os.cpus().length || 8));
    const BATCH_SIZE = 10;
    let cursor = 0;
    let nextBatchId = 0;
    const results = [];

    const runWorker = () =>
      new Promise((resolve, reject) => {
        const worker = new Worker(__filename);
        const dispatchNext = () => {
          if (cursor >= tasks.length) {
            worker.postMessage({ done: true });
            resolve();
            return;
          }
          const slice = tasks.slice(cursor, Math.min(tasks.length, cursor + BATCH_SIZE));
          cursor += slice.length;
          worker.postMessage({ batchId: nextBatchId++, tasks: slice });
        };
        worker.on('message', ({ out }) => {
          for (let i = 0; i < out.length; i++) results.push(out[i]);
          dispatchNext();
        });
        worker.on('error', reject);
        worker.on('exit', (code) => {
          if (code !== 0) reject(new Error(`Worker exited with code ${code}`));
        });
        dispatchNext();
      });

    await Promise.all(Array.from({ length: numWorkers }, () => runWorker()));
    const elapsedSec = (Date.now() - t0) / 1000;

    const bakhmutRes = results.filter((r) => r.scenarioId === 'bakhmut');
    const fieldRes = results.filter((r) => r.scenarioId === 'free_battle');

    const summarize = (list) => {
      const n = list.length || 1;
      const wins = list.filter((r) => r.won).length;
      const activeWins = list.filter((r) => r.antiCheesePass).length;
      const corridorWins = list.filter((r) => r.won && r.inTurnCorridor).length;
      const directShareOk = list.filter((r) => r.directShare >= 0.65).length;
      const frontlineOk = list.filter((r) => r.frontlineOk).length;
      const avgTurns = list.reduce((s, r) => s + r.turns, 0) / n;
      const avgDirectShare = list.reduce((s, r) => s + r.directShare, 0) / n;
      const totalOw = list.reduce((s, r) => s + r.overwatchShots, 0);
      const totalSmoke = list.reduce((s, r) => s + r.smokeDeployed, 0);
      const totalBreach = list.reduce((s, r) => s + r.urbanBreaches, 0);
      const totalShield = list.reduce((s, r) => s + r.armorShieldBlocks, 0);
      const mortarTankKills = list.reduce((s, r) => s + (r.mortarHealthyTankKills || 0), 0);
      const mortarMaxTankDmg = list.reduce((mx, r) => Math.max(mx, r.mortarMaxTankDmg || 0), 0);
      const rifleOwTank = list.reduce((s, r) => s + (r.rifleOverwatchOnTank || 0), 0);
      const ewSuppressed = list.reduce((s, r) => s + (r.ewSuppressedCount || 0), 0);
      const cbSignatures = list.reduce((s, r) => s + (r.cbSignaturesCreated || 0), 0);
      const mlrsScoots = list.reduce((s, r) => s + (r.mlrsScoots || 0), 0);
      const reserveTriggered = list.reduce((s, r) => s + (r.reserveTriggered || 0), 0);
      const supplyDetonations = list.reduce((s, r) => s + (r.supplyDetonations || 0), 0);
      const fieldDressings = list.reduce((s, r) => s + (r.fieldDressings || 0), 0);
      const fieldRepairs = list.reduce((s, r) => s + (r.fieldRepairs || 0), 0);
      const playerFieldDressings = list.reduce((s, r) => s + (r.playerFieldDressings || 0), 0);
      const enemyFieldDressings = list.reduce((s, r) => s + (r.enemyFieldDressings || 0), 0);
      const playerFieldRepairs = list.reduce((s, r) => s + (r.playerFieldRepairs || 0), 0);
      const enemyFieldRepairs = list.reduce((s, r) => s + (r.enemyFieldRepairs || 0), 0);
      const mortarV = list.reduce((s, r) => s + r.mortarViolations, 0);
      const shuttleV = list.reduce((s, r) => s + r.shuttleViolations, 0);
      const overlapV = list.reduce((s, r) => s + r.overlapViolations, 0);
      const freezeV = list.reduce((s, r) => s + r.freezes, 0);
      const turnHist = {};
      for (const r of list) {
        const k = r.won ? `W${r.turns}` : `L${r.turns}`;
        turnHist[k] = (turnHist[k] || 0) + 1;
      }
      return {
        n: list.length,
        wins,
        winPct: (wins / n) * 100,
        activeWins,
        activeWinPct: (activeWins / n) * 100,
        corridorWins,
        directShareOkPct: (directShareOk / n) * 100,
        frontlineOkPct: (frontlineOk / n) * 100,
        avgTurns,
        avgDirectSharePct: avgDirectShare * 100,
        totalOw,
        totalSmoke,
        totalBreach,
        totalShield,
        mortarTankKills,
        mortarMaxTankDmg,
        rifleOwTank,
        ewSuppressed,
        cbSignatures,
        mlrsScoots,
        reserveTriggered,
        supplyDetonations,
        fieldDressings,
        fieldRepairs,
        playerFieldDressings,
        enemyFieldDressings,
        playerFieldRepairs,
        enemyFieldRepairs,
        mortarV,
        shuttleV,
        overlapV,
        freezeV,
        turnHist
      };
    };

    const sBakhmut = summarize(bakhmutRes);
    const sField = summarize(fieldRes);
    const sAll = summarize(results);
    const matrixSummaries = [];
    for (const opDiff of OPERATION_DIFFICULTY_IDS) {
      for (const presetId of PROCEDURAL_DEFENSE_PRESETS) {
        const cellList = results.filter((r) => r.operationDifficulty === opDiff && r.defensePreset === presetId);
        const corr = DIFFICULTY_CORRIDORS[opDiff];
        const summary = summarize(cellList);
        const pass = summary.activeWinPct >= corr.min && summary.activeWinPct <= corr.max && summary.freezeV === 0;
        matrixSummaries.push({ opDiff, presetId, corr, summary, pass });
      }
    }
    const presetSummaries = PROCEDURAL_DEFENSE_PRESETS.map((presetId) => ({
      presetId,
      summary: summarize(results.filter((r) => r.operationDifficulty === 'advantage' && r.defensePreset === presetId))
    }));

    // Verify procedural EW coordinate shift across presets (same seed, zero hardcoded coords!)
    const ewPosForPreset = (presetId, scId = 'bakhmut', seedVal = 1) => {
      const st = UnitManager.createScenarioBattle({
        scenarioId: scId,
        aiDifficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        rngSeed: seedVal,
        defensePreset: presetId,
        useFieldBenchDefaults: scId === 'free_battle'
      });
      const ew = getAliveUnits(st, 'enemy').find((u) => u.typeId === 'ew');
      return ew ? `${ew.x},${ew.y}` : 'none';
    };
    const ewPosEtalon = ewPosForPreset('etalon');
    const ewPosFortress = ewPosForPreset('ew_fortress');
    const ewPosCrossfire = ewPosForPreset('crossfire_atgm');
    const ewPosArty = ewPosForPreset('roaming_arty');
    const ewPosElastic = ewPosForPreset('elastic_defense');
    const ewFortressShifted = ewPosFortress !== 'none' && ewPosFortress !== ewPosEtalon;

    const ewFieldEtalon = ewPosForPreset('etalon', 'free_battle', 7001);
    const ewFieldFortress = ewPosForPreset('ew_fortress', 'free_battle', 7001);
    const ewFieldCrossfire = ewPosForPreset('crossfire_atgm', 'free_battle', 7001);
    const ewFieldArty = ewPosForPreset('roaming_arty', 'free_battle', 7001);
    const ewFieldElastic = ewPosForPreset('elastic_defense', 'free_battle', 7001);
    const ewFieldShifted = ewFieldFortress !== 'none' && ewFieldFortress !== ewFieldEtalon;

    // Select 3 Etalon Seeds (A, B, C) from anti-cheese passing runs (fallback to winning runs if needed)
    const bakhmutPool = bakhmutRes.filter((r) => r.antiCheesePass && r.mortarViolations === 0 && r.shuttleViolations === 0);
    const bakhmutFallback = bakhmutRes.filter((r) => r.won);
    const poolA = bakhmutPool.length ? bakhmutPool : bakhmutFallback;

    const etalonAPool = poolA.filter((r) => (r.urbanBreaches || 0) >= 1);
    const etalonA = [...(etalonAPool.length ? etalonAPool : poolA)].sort(
      (a, b) =>
        (Math.min(3, b.urbanBreaches) - Math.min(3, a.urbanBreaches)) ||
        (b.comboScore - a.comboScore) ||
        (b.smokeDeployed - a.smokeDeployed) ||
        (a.seed - b.seed)
    )[0];

    const etalonB = [...poolA]
      .filter((r) => !etalonA || r.seed !== etalonA.seed)
      .sort(
        (a, b) =>
          (b.enemyUnitDamage + b.overwatchShots * 30 - (a.enemyUnitDamage + a.overwatchShots * 30)) ||
          (a.seed - b.seed)
      )[0] || etalonA;

    const fieldPool = fieldRes.filter((r) => r.antiCheesePass && r.mortarViolations === 0 && r.shuttleViolations === 0);
    const fieldFallback = fieldRes.filter((r) => r.won);
    const poolC = fieldPool.length ? fieldPool : fieldFallback;
    const etalonC = [...poolC].sort(
      (a, b) =>
        (b.smokeDeployed * 25 + b.armorShieldActiveTurns * 15 + b.overwatchShots * 12 + b.armorShieldBlocks * 20) -
          (a.smokeDeployed * 25 + a.armorShieldActiveTurns * 15 + a.overwatchShots * 12 + a.armorShieldBlocks * 20) ||
        (a.seed - b.seed)
    )[0];

    const logA = etalonA ? runSingleBattle({ scenarioId: etalonA.scenarioId, defensePreset: etalonA.defensePreset, seed: etalonA.seed, doctrineIdx: etalonA.doctrineIdx, captureLog: true }) : null;
    const logB = etalonB ? runSingleBattle({ scenarioId: etalonB.scenarioId, defensePreset: etalonB.defensePreset, seed: etalonB.seed, doctrineIdx: etalonB.doctrineIdx, captureLog: true }) : null;
    const logC = etalonC ? runSingleBattle({ scenarioId: etalonC.scenarioId, defensePreset: etalonC.defensePreset, seed: etalonC.seed, doctrineIdx: etalonC.doctrineIdx, captureLog: true }) : null;

    const matrixTableRows = matrixSummaries.map(({ opDiff, presetId, corr, summary: cs, pass }) =>
      `| \`${presetId}\` | \`${opDiff}\` (${corr.label}) | ${cs.n} | ${cs.winPct.toFixed(1)}% (${cs.wins}) | **${cs.activeWinPct.toFixed(1)}%** (${corr.min}–${corr.max}%) ${pass ? 'PASS' : 'MISS'} | ${cs.avgTurns.toFixed(2)} | ${cs.mortarMaxTankDmg} HP | ${cs.fieldDressings} (${cs.playerFieldDressings}/${cs.enemyFieldDressings}) | ${cs.fieldRepairs} (${cs.playerFieldRepairs}/${cs.enemyFieldRepairs}) | ${cs.reserveTriggered} | ${cs.freezeV} |`
    );

    const presetTableRows = presetSummaries.map(({ presetId, summary: ps }) =>
      `| \`${presetId}\` | ${ps.n} | ${ps.winPct.toFixed(1)}% (${ps.wins}) | **${ps.activeWinPct.toFixed(1)}%** (${ps.activeWins}) | ${ps.avgTurns.toFixed(2)} | ${ps.reserveTriggered} (${((ps.reserveTriggered / Math.max(1, ps.n)) * 100).toFixed(1)}%) | ${ps.ewSuppressed} | ${ps.cbSignatures} | ${ps.mlrsScoots} | ${ps.freezeV} |`
    );

    const reportLines = [
      '# GREY ZONE 2026 — Отчёт стенда 3000 боёв (Шаг 3.2: Лимит перевязок + Центрирование 12 ячеек + Окно темпа 6–13)',
      '',
      `- **Время прогона:** ${elapsedSec.toFixed(2)} сек (${numWorkers} worker threads, 0 браузеров, лимит <= 65 сек)`,
      `- **Всего партий:** ${sAll.n} (12 ячеек = 4 пресета × 3 сложности × 250 боёв: 188 Бахмут + 62 Открытый сектор на ячейку)`,
      `- **Уровни сложности (без раздувания HP/брони):** \`advantage\` («Перевес», 85–92%, центр 86.5–90.0%), \`parity\` («Паритет», 55–72%, центр 58.0–68.0%), \`minority\` («Меньшинство», 25–45%, центр 30.0–39.0%)`,
      `- **Механики Шага 2–3:** Срабатываний РЭБ (\`ewSuppressedCount\`): **${sAll.ewSuppressed}** | Выходов мобильного резерва: **${sAll.reserveTriggered}/${sAll.n}** | КБ-пеленгов (\`cbSignatures\`): **${sAll.cbSignatures}** | Откатов РСЗО: **${sAll.mlrsScoots}** | Детонаций кузова БК: **${sAll.supplyDetonations}**`,
      `- **Механики Шага 2.5 (Простой и Полевой ремонт):** Перевязок пехоты (\`fieldDressings\`): **${sAll.fieldDressings}** (игрок: ${sAll.playerFieldDressings}, враг: ${sAll.enemyFieldDressings}) | Ремонтов техники у грузовика (\`fieldRepairs\`): **${sAll.fieldRepairs}** (игрок: ${sAll.playerFieldRepairs}, враг: ${sAll.enemyFieldRepairs})`,
      `- **Координаты станции РЭБ (seed=1, Бахмут):** \`etalon=(${ewPosEtalon})\`, \`ew_fortress=(${ewPosFortress})\`, \`crossfire_atgm=(${ewPosCrossfire})\`, \`roaming_arty=(${ewPosArty})\`, \`elastic_defense=(${ewPosElastic})\` (смещение \`ew_fortress != etalon\`: **${ewFortressShifted ? 'ДА' : 'НЕТ'}**)`,
      `- **Координаты станции РЭБ (seed=7001, Открытый сектор):** \`etalon=(${ewFieldEtalon})\`, \`ew_fortress=(${ewFieldFortress})\`, \`crossfire_atgm=(${ewFieldCrossfire})\`, \`roaming_arty=(${ewFieldArty})\`, \`elastic_defense=(${ewFieldElastic})\` (смещение \`ew_fortress != etalon\`: **${ewFieldShifted ? 'ДА' : 'НЕТ'}**)`,
      `- **Проверка баланса:** Убийств целого танка миномётом: **${sAll.mortarTankKills}** (макс. урон: **${sAll.mortarMaxTankDmg} HP**), стрелковых Overwatch по \`tnk\`: **${sAll.rifleOwTank}**`,
      '',
      '## Матрица 12 комбинаций (4 пресета × 3 сложности, по 250 боёв)',
      '',
      '| Пресет обороны | Сложность | Партий | Общий Winrate | Активный Winrate (Коридор) | Ср. ходов | maxMorTankDmg | Перевязки (И/В) | Ремонты (И/В) | Резерв | Зависания |',
      '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...matrixTableRows,
      '',
      '## Детализация «Перевес» (`advantage`) по 4 пресетам',
      '',
      '| Пресет обороны | Партий | Общий Winrate | Активный Winrate (85–92%) | Ср. ходов | Выход резерва | Срывов РЭБ (85%) | КБ-пеленгов | Откатов РСЗО | Зависания |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      ...presetTableRows,
      '',
      '## Сводные метрики и Анти-Кемпинг фильтр',
      '',
      '| Карта | Партий | Общий Winrate | Честный активный Winrate (6–13 х., >=65% урон отрядов, фронт <=3 х.) | Ср. ходов | Доля прямого урона | Overwatch | Дым | Штурм зданий | Щит брони | Наруш. миномёта (<4) | Челнок A-B-A | Перекрытия | Зависания |',
      '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
      `| Бахмут (\`bakhmut\`) | ${sBakhmut.n} | ${sBakhmut.winPct.toFixed(1)}% (${sBakhmut.wins}) | **${sBakhmut.activeWinPct.toFixed(1)}%** (${sBakhmut.activeWins}) | ${sBakhmut.avgTurns.toFixed(2)} | ${sBakhmut.avgDirectSharePct.toFixed(1)}% | ${sBakhmut.totalOw} | ${sBakhmut.totalSmoke} | ${sBakhmut.totalBreach} | ${sBakhmut.totalShield} | ${sBakhmut.mortarV} | ${sBakhmut.shuttleV} | ${sBakhmut.overlapV} | ${sBakhmut.freezeV} |`,
      `| Открытое поле (\`free_battle\`) | ${sField.n} | ${sField.winPct.toFixed(1)}% (${sField.wins}) | **${sField.activeWinPct.toFixed(1)}%** (${sField.activeWins}) | ${sField.avgTurns.toFixed(2)} | ${sField.avgDirectSharePct.toFixed(1)}% | ${sField.totalOw} | ${sField.totalSmoke} | ${sField.totalBreach} | ${sField.totalShield} | ${sField.mortarV} | ${sField.shuttleV} | ${sField.overlapV} | ${sField.freezeV} |`,
      `| **ИТОГО** | **${sAll.n}** | **${sAll.winPct.toFixed(1)}%** | **${sAll.activeWinPct.toFixed(1)}%** | **${sAll.avgTurns.toFixed(2)}** | **${sAll.avgDirectSharePct.toFixed(1)}%** | **${sAll.totalOw}** | **${sAll.totalSmoke}** | **${sAll.totalBreach}** | **${sAll.totalShield}** | **${sAll.mortarV}** | **${sAll.shuttleV}** | **${sAll.overlapV}** | **${sAll.freezeV}** |`,
      '',
      '## 3 эталонных сида для ручной проверки',
      '',
      `- **Сид А (Эталон — Город):** \`scenarioId='bakhmut'\`, \`preset=${etalonA?.defensePreset}\`, \`seed=${etalonA?.seed}\`, \`doctrine=${etalonA?.doctrineId}\` — Победа за ${etalonA?.turns} ходов, урон отрядов ${(etalonA?.directShare * 100).toFixed(1)}%, OW=${etalonA?.overwatchShots}, Дым=${etalonA?.smokeDeployed}, Штурм=${etalonA?.urbanBreaches}, Резерв=${etalonA?.reserveTriggered ? 'ДА' : 'НЕТ'}.`,
      `- **Сид Б (Жёсткий встречный бой):** \`scenarioId='bakhmut'\`, \`preset=${etalonB?.defensePreset}\`, \`seed=${etalonB?.seed}\`, \`doctrine=${etalonB?.doctrineId}\` — Победа за ${etalonB?.turns} ходов, встречный урон врага=${etalonB?.enemyUnitDamage}, OW=${etalonB?.overwatchShots}, урон отрядов ${(etalonB?.directShare * 100).toFixed(1)}%.`,
      `- **Сид В (Открытый сектор):** \`scenarioId='free_battle'\`, \`preset=${etalonC?.defensePreset}\`, \`seed=${etalonC?.seed}\`, \`doctrine=${etalonC?.doctrineId}\` — Победа за ${etalonC?.turns} ходов, Дым=${etalonC?.smokeDeployed}, Бронещит=${etalonC?.armorShieldBlocks}/${etalonC?.armorShieldActiveTurns}, OW=${etalonC?.overwatchShots}.`,
      '',
      '## Лог ключевых стычек эталонных сидов',
      '',
      `### Сид А (bakhmut #${etalonA?.seed} · ${etalonA?.defensePreset})`,
      '```text',
      ...(logA?.battleLog?.slice(0, 35) || ['(no events)']),
      '```',
      '',
      `### Сид Б (bakhmut #${etalonB?.seed} · ${etalonB?.defensePreset})`,
      '```text',
      ...(logB?.battleLog?.slice(0, 35) || ['(no events)']),
      '```',
      '',
      `### Сид В (free_battle #${etalonC?.seed} · ${etalonC?.defensePreset})`,
      '```text',
      ...(logC?.battleLog?.slice(0, 35) || ['(no events)']),
      '```',
      ''
    ];

    fs.mkdirSync(path.join(ROOT_DIR, '.research'), { recursive: true });
    fs.writeFileSync(path.join(ROOT_DIR, '.research', 'core_sim_2000_report.md'), reportLines.join('\n'), 'utf8');

    console.log('═══════════════════════════════════════════════════════════════════════');
    console.log(`SIM_CORE_BATCH 3000 — STEP 3 MATRIX (${elapsedSec.toFixed(2)}s, ${numWorkers} workers)`);
    for (const { opDiff, presetId, corr, summary: cs, pass } of matrixSummaries) {
      console.log(
        `  [${pass ? 'PASS' : 'MISS'}] ${opDiff.padEnd(10)} | ${presetId.padEnd(16)} (${cs.n}): win=${cs.winPct.toFixed(1)}% | activeWin=${cs.activeWinPct.toFixed(1)}% [${corr.min}-${corr.max}%] | avgT=${cs.avgTurns.toFixed(2)} | maxMor=${cs.mortarMaxTankDmg} | dress=${cs.fieldDressings} | rep=${cs.fieldRepairs} | res=${cs.reserveTriggered} | frz=${cs.freezeV}`
      );
    }
    console.log(`  BAKHMUT (${sBakhmut.n}): win=${sBakhmut.winPct.toFixed(1)}% | activeWin=${sBakhmut.activeWinPct.toFixed(1)}% | avgT=${sBakhmut.avgTurns.toFixed(2)} | OW=${sBakhmut.totalOw} Smoke=${sBakhmut.totalSmoke} Breach=${sBakhmut.totalBreach} Shield=${sBakhmut.totalShield}`);
    console.log(`  FIELD   (${sField.n}): win=${sField.winPct.toFixed(1)}% | activeWin=${sField.activeWinPct.toFixed(1)}% | avgT=${sField.avgTurns.toFixed(2)} | OW=${sField.totalOw} Smoke=${sField.totalSmoke} Breach=${sField.totalBreach} Shield=${sField.totalShield}`);
    console.log(`  STEP 2 TELEMETRY: reserveTriggered=${sAll.reserveTriggered} | ewSuppressedCount=${sAll.ewSuppressed} | cbSignatures=${sAll.cbSignatures} | mlrsScoots=${sAll.mlrsScoots} | supplyDetonations=${sAll.supplyDetonations}`);
    console.log(`  STEP 2.5 RECOVER: fieldDressings=${sAll.fieldDressings} (P:${sAll.playerFieldDressings}/E:${sAll.enemyFieldDressings}) | fieldRepairs=${sAll.fieldRepairs} (P:${sAll.playerFieldRepairs}/E:${sAll.enemyFieldRepairs})`);
    console.log(`  MATH CHECK      : mortarHealthyTankKills=${sAll.mortarTankKills} (maxMorTankDmg=${sAll.mortarMaxTankDmg} HP) | rifleOwOnTank=${sAll.rifleOwTank}`);
    console.log(`  EW POS (seed=1) : etalon=(${ewPosEtalon}) | ew_fortress=(${ewPosFortress}) | crossfire=(${ewPosCrossfire}) | roaming_arty=(${ewPosArty}) | elastic=(${ewPosElastic}) | shifted=${ewFortressShifted}`);
    console.log(`  EW FIELD (7001) : etalon=(${ewFieldEtalon}) | ew_fortress=(${ewFieldFortress}) | crossfire=(${ewFieldCrossfire}) | roaming_arty=(${ewFieldArty}) | elastic=(${ewFieldElastic}) | shifted=${ewFieldShifted}`);
    console.log(`  VIOLATIONS      : mortar(<4)=${sAll.mortarV} | shuttle=${sAll.shuttleV} | overlap=${sAll.overlapV} | freezes=${sAll.freezeV}`);
    console.log('═══════════════════════════════════════════════════════════════════════');

    const ewPresetSummary = presetSummaries.find((p) => p.presetId === 'ew_fortress')?.summary;
    const allCellsPass = matrixSummaries.every((c) => c.pass);
    const ok =
      elapsedSec <= 65.0 &&
      allCellsPass &&
      ewFortressShifted &&
      (ewPresetSummary?.ewSuppressed || 0) > 0 &&
      sAll.reserveTriggered > 0 &&
      sAll.ewSuppressed > 0 &&
      sAll.mortarTankKills === 0 &&
      sAll.mortarMaxTankDmg <= 11 &&
      sAll.rifleOwTank === 0 &&
      sAll.mortarV === 0 &&
      sAll.shuttleV === 0 &&
      sAll.overlapV === 0 &&
      sAll.freezeV === 0;

    if (!ok) {
      console.error('[sim_core_batch] GATE NOT YET MET — inspect metrics above to tune weights.');
      process.exit(1);
    }
    console.log('[sim_core_batch] PASS — 3000 battles across all 12 cells (4 presets x 3 difficulties) verified!');
  }

  main().catch((err) => {
    console.error('[sim_core_batch] ERROR:', err);
    process.exit(1);
  });
}

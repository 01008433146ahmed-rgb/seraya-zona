// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Deterministic 3-Level Tactical AI Commander
// STRICT CORE RULE: 100% deterministic, JSON-serializable queue, zero DOM.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  AI_DIFFICULTIES,
  TERRAIN,
  WARHEADS,
  HQ_SUPPORT,
  BAKHMUT_TACTICAL_V2,
  BAKHMUT_FLANK_CORRIDORS,
  isBakhmutTacticalV2,
  getUnitType,
  getCombatDifficulty
} from './config.js';
import {
  isInBounds,
  getTile,
  getElevation,
  getUnitAt,
  getUnitById,
  getAliveUnits,
  addSummaryEvent
} from './state.js';
import { MapEngine } from './map.js';
import { UnitManager } from './units.js';
import { CombatSystem } from './combat.js';

function getUid(unit) {
  return unit ? (unit.uid ?? unit.id) : null;
}

function getTypeDef(unit) {
  if (!unit) return null;
  return getUnitType(unit.typeId || unit.id);
}

function manhattanDist(x1, y1, x2, y2) {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

export const AI_OBJECTIVE_WEIGHTS = Object.freeze({
  terminalWinScore: 10000,
  terminalLossPenalty: -10000,
  hqStrikeWeight: 1350,
  hqBreakthroughMoveWeight: 420,
  rearSupportRaidWeight: 260,
  survivalCoverWeight: 245,
  survivalThreatPenaltyMult: 1.95,
  endgameTurnsThreshold: 3
});

function isCombatManeuverUnit(u) {
  if (!u || !u.alive || (u.hp || 0) <= 0 || u.embarkedInId != null) return false;
  if (u.typeId === 'hq_bunker' || u.typeId === 'for' || u.typeId === 'supply_truck' || u.typeId === 'rec' || u.typeId === 'ew') {
    return false;
  }
  const d = getTypeDef(u);
  return Boolean(d && !d.staticObj && d.category !== 'recon' && (d.damage || 0) > 0);
}

/**
 * Pure deterministic tactical objective evaluator for AI action selection (`src/core/ai.js`).
 * Links `CombatSystem.evaluateBattleOutcome(state)` directly to normalized control signals:
 *   - `terminalScore`: `+10000` if `aiTeam` has won, `-10000` if `aiTeam` has lost, `0` while ongoing
 *   - `hqStrikeOpportunity` (`0..1`): priority of breaking through / striking opponent `hq_bunker` & rear `y = 13` support
 *   - `survivalAndHoldWeight` (`0..1`): priority of holding strong cover & preserving squads when `turn >= maxTurns - 3` or leading on casualties
 * @param {object} state
 * @param {'enemy'|'player'} [aiTeam='enemy']
 * @param {object|null} [customWeights=null]
 * @returns {object}
 */
export function evaluateTacticalSituationForAi(state, aiTeam = 'enemy', customWeights = null) {
  const weights = customWeights ? { ...AI_OBJECTIVE_WEIGHTS, ...customWeights } : AI_OBJECTIVE_WEIGHTS;
  const oppTeam = getOppTeam(aiTeam);
  const outcome = CombatSystem.evaluateBattleOutcome(state);

  let terminalScore = 0;
  if (outcome.over) {
    if (outcome.winner === aiTeam) terminalScore = weights.terminalWinScore;
    else if (outcome.winner === oppTeam) terminalScore = weights.terminalLossPenalty;
  }

  const allUnits = Array.isArray(state?.units) ? state.units : [];
  const ownAlive = getAliveUnits(state, aiTeam).filter((u) => u.embarkedInId == null);
  const oppAlive = getAliveUnits(state, oppTeam).filter((u) => u.embarkedInId == null);
  const ownCombat = ownAlive.filter(isCombatManeuverUnit);
  const oppCombat = oppAlive.filter(isCombatManeuverUnit);

  const oppHq = oppAlive.find((u) => u.typeId === 'hq_bunker') || null;
  const ownHq = ownAlive.find((u) => u.typeId === 'hq_bunker') || null;

  // 1) Compute `hqStrikeOpportunity` (0..1): direct reachability, open flank corridors to (8, 13), and HQ damage vulnerability
  let hqStrikeOpportunity = 0;
  if (oppHq && oppHq.alive) {
    const hqMax = Math.max(1, oppHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450);
    const hqMissingFrac = Math.max(0, Math.min(1, 1 - (oppHq.hp || 0) / hqMax));
    let directShootersOnHq = 0;
    let lethalShooterOnHq = false;
    let closestStrikeDist = Infinity;

    for (let i = 0; i < ownCombat.length; i++) {
      const au = ownCombat[i];
      const d = manhattanDist(au.x, au.y, oppHq.x, oppHq.y);
      if (d < closestStrikeDist) closestStrikeDist = d;
      const ut = getTypeDef(au);
      const { minRange, maxRange } = CombatSystem.getEffectiveAttackRange(state, au);
      const bypassLos = Boolean(ut?.category === 'drone' || ut?.abilities?.includes('indirect') || ut?.abilities?.includes('drone'));
      if (d >= (minRange || 1) && d <= (maxRange || 1) && (bypassLos || MapEngine.hasLos(state, au.x, au.y, oppHq.x, oppHq.y))) {
        directShootersOnHq++;
        if ((ut?.damage || 0) >= (oppHq.hp || 1) * 0.75) {
          lethalShooterOnHq = true;
        }
      }
    }

    // Count opposing armor / anti-armor blockers screening the approaches around `oppHq`
    let hqGuardScreenCount = 0;
    for (let i = 0; i < oppCombat.length; i++) {
      const gu = oppCombat[i];
      if (
        (gu.typeId === 'tnk' || gu.typeId === 'apc' || gu.typeId === 'atg' || gu.typeId === 'ass') &&
        Math.abs(gu.x - oppHq.x) <= 4 &&
        Math.abs(gu.y - oppHq.y) <= 3
      ) {
        hqGuardScreenCount++;
      }
    }

    const screenOpenFactor = hqGuardScreenCount === 0 ? 1.0 : hqGuardScreenCount === 1 ? 0.62 : hqGuardScreenCount === 2 ? 0.30 : 0.10;
    const proximityFactor = Number.isFinite(closestStrikeDist)
      ? Math.max(0, Math.min(1, (11 - closestStrikeDist) / 7))
      : 0;

    hqStrikeOpportunity =
      screenOpenFactor * 0.36 +
      proximityFactor * 0.24 +
      hqMissingFrac * 0.40 +
      (directShootersOnHq > 0 ? 0.34 : 0) +
      (lethalShooterOnHq || (oppHq.hp || 0) <= 95 ? 0.35 : 0);
    hqStrikeOpportunity = Number(Math.max(0, Math.min(1, hqStrikeOpportunity)).toFixed(3));
  }

  // 2) Compute `survivalAndHoldWeight` (0..1): ramps up as `turn >= maxTurns - 3` or when AI leads on casualty exchange
  const ownInitial = Math.max(1, allUnits.filter((u) => u && u.team === aiTeam && u.typeId !== 'hq_bunker' && u.typeId !== 'for').length);
  const oppInitial = Math.max(1, allUnits.filter((u) => u && u.team === oppTeam && u.typeId !== 'hq_bunker' && u.typeId !== 'for').length);
  const ownAliveFrac = ownCombat.length / ownInitial;
  const oppAliveFrac = oppCombat.length / oppInitial;
  const forceBalanceRatio = Number((ownAliveFrac - oppAliveFrac).toFixed(3));

  let turnPressure = 0;
  const maxTurns = outcome.maxTurns;
  const curTurn = outcome.turn;
  if (maxTurns !== null && aiTeam === 'enemy') {
    const endgameStartTurn = Math.max(2, maxTurns - weights.endgameTurnsThreshold);
    if (curTurn >= endgameStartTurn) {
      turnPressure = Math.min(1, (curTurn - endgameStartTurn + 1) / (weights.endgameTurnsThreshold + 1));
    }
  }
  const casualtyLeadFactor = forceBalanceRatio > 0.08
    ? Math.min(0.65, forceBalanceRatio * 1.35)
    : 0;
  const lowForcePreservation = ownCombat.length <= 2 ? 0.35 : 0;
  const survivalAndHoldWeight = Number(
    Math.max(0, Math.min(1, turnPressure * 0.72 + casualtyLeadFactor + lowForcePreservation)).toFixed(3)
  );

  return {
    outcome,
    terminalScore,
    hqStrikeOpportunity,
    survivalAndHoldWeight,
    forceBalanceRatio,
    turnsRemaining: outcome.turnsRemaining,
    oppHqExists: Boolean(oppHq),
    oppHqAlive: Boolean(oppHq && oppHq.alive),
    oppHqUid: oppHq ? getUid(oppHq) : null,
    oppHqX: oppHq ? oppHq.x : null,
    oppHqY: oppHq ? oppHq.y : null,
    oppHqHp: oppHq ? (oppHq.hp || 0) : 0,
    oppCombatAlive: oppCombat.length,
    oppLastCombatUid: oppCombat.length === 1 ? getUid(oppCombat[0]) : null,
    ownCombatAlive: ownCombat.length,
    ownLastCombatUid: ownCombat.length === 1 ? getUid(ownCombat[0]) : null,
    ownHqUid: ownHq ? getUid(ownHq) : null,
    weights
  };
}

function computeObjectiveTargetBonus(state, team, target, targetType, preview, sit) {
  if (!target || !targetType || !preview || !sit) return 0;
  const w = sit.weights || AI_OBJECTIVE_WEIGHTS;
  let bonus = 0;

  // Terminal Win Signal (+10000): destroying opponent's HQ bunker OR opponent's last combat-capable squad!
  const isLethalHit = Boolean(preview.isLethal || (preview.expectedDamage || 0) >= (target.hp || 1));
  if (targetType.id === 'hq_bunker') {
    if (isLethalHit) {
      return w.terminalWinScore;
    }
    const hqMax = Math.max(1, target.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450);
    const missingFrac = Math.max(0, Math.min(1, 1 - (target.hp || 0) / hqMax));
    bonus += Math.round(sit.hqStrikeOpportunity * w.hqStrikeWeight * (0.45 + 0.55 * missingFrac));
  } else if (isLethalHit && sit.oppCombatAlive === 1 && getUid(target) === sit.oppLastCombatUid) {
    return w.terminalWinScore;
  }

  // Exposed rear-line support raid (`mor`, `ew`, `supply_truck` on y = 13 / near HQ) when HQ corridor is opening
  if (
    sit.hqStrikeOpportunity >= 0.30 &&
    (targetType.id === 'mor' || targetType.id === 'ew' || targetType.id === 'supply_truck') &&
    (sit.oppHqY == null || Math.abs(target.y - sit.oppHqY) <= 1)
  ) {
    bonus += Math.round(sit.hqStrikeOpportunity * w.rearSupportRaidWeight);
  }
  return bonus;
}

function getCombatDiff(state, team = 'enemy') {
  if (team !== 'enemy') return getCombatDifficulty('standard');
  return getCombatDifficulty(state?.combatDifficulty);
}

function getDifficultyProfile(state, team = 'enemy') {
  const base = AI_DIFFICULTIES[state?.aiDifficulty] || AI_DIFFICULTIES.medium;
  const cDiff = getCombatDiff(state, team);
  if (!cDiff || !cDiff.focusFireOverride) return base;
  return {
    ...base,
    usesRecon: true,
    usesEw: true,
    buildsFortifications: true,
    usesHqSupport: true,
    focusFire: true
  };
}

function getOppTeam(team) {
  return team === 'player' ? 'enemy' : 'player';
}

function getFogKey(team) {
  return team === 'enemy' ? 'ai' : 'player';
}

function isOpponentKnownToTeam(state, team, oppUnit, allowRer = false) {
  if (!oppUnit || !oppUnit.alive || oppUnit.embarkedInId != null) return false;
  if (oppUnit.spotted) return true;
  if (allowRer && Array.isArray(state.rerBearings)) {
    const hit = state.rerBearings.some(
      (b) => b && b.team === team && ((b.tx === oppUnit.x && b.ty === oppUnit.y) || (b.bearingX === oppUnit.x && b.bearingY === oppUnit.y))
    );
    if (hit) return true;
  }
  const fogKey = getFogKey(team);
  if (state.fog?.[fogKey]?.[oppUnit.y]?.[oppUnit.x] === 0) {
    return oppUnit.concealedFor?.[team] !== true;
  }
  return false;
}

function getKnownOpponents(state, team, allowRer = false) {
  const oppTeam = getOppTeam(team);
  const fogKey = getFogKey(team);
  const oppUnits = getAliveUnits(state, oppTeam).filter((u) => u.embarkedInId == null);
  const fogReady = Array.isArray(state.fog?.[fogKey]) && getAliveUnits(state, team).some((u) => u.embarkedInId == null && state.fog[fogKey][u.y]?.[u.x] === 0);
  if (!fogReady) return oppUnits;
  return oppUnits.filter((u) => isOpponentKnownToTeam(state, team, u, allowRer));
}

function getSuspectedOpponentFocalPoint(state, team) {
  const oppTeam = getOppTeam(team);
  const known = getKnownOpponents(state, team, true);
  if (known.length > 0) {
    const sx = known.reduce((s, u) => s + u.x, 0) / known.length;
    const sy = known.reduce((s, u) => s + u.y, 0) / known.length;
    return { x: Math.round(sx), y: Math.round(sy) };
  }

  const bearings = (state.rerBearings || []).filter((b) => b && b.team === team);
  if (bearings.length > 0) {
    return { x: bearings[0].tx ?? bearings[0].bearingX, y: bearings[0].ty ?? bearings[0].bearingY };
  }

  if (Array.isArray(state.cbSignatures) && state.cbSignatures.length > 0) {
    const curTurn = state.turn || 1;
    const oppSig = state.cbSignatures.find(
      (sig) => sig && sig.team !== team && curTurn <= (sig.expiresTurn ?? curTurn)
    );
    if (oppSig) {
      return { x: oppSig.x, y: oppSig.y };
    }
  }

  const oppHq = getAliveUnits(state, oppTeam).find((u) => u.typeId === 'hq_bunker');
  if (oppHq) {
    return { x: oppHq.x, y: oppHq.y };
  }

  const oppHub = (state.supplyNodes || []).find((n) => n.team === oppTeam && n.active !== false);
  if (oppHub) {
    return { x: oppHub.x, y: oppHub.y };
  }

  const ownAlive = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);
  if (ownAlive.length > 0) {
    const cx = ownAlive.reduce((s, u) => s + u.x, 0) / ownAlive.length;
    const cy = ownAlive.reduce((s, u) => s + u.y, 0) / ownAlive.length;
    const mx = Math.max(1, Math.min(state.width - 2, Math.round(state.width - 1 - cx)));
    const my = Math.max(1, Math.min(state.height - 2, Math.round(state.height - 1 - cy)));
    return { x: mx, y: my };
  }

  return { x: Math.floor(state.width / 2), y: oppTeam === 'player' ? Math.max(0, state.height - 2) : 1 };
}

function createEmptyQueue(turn, team = 'enemy') {
  return {
    turn,
    team,
    stage: 0,
    done: false,
    stepCount: 0,
    hqSatelliteUsed: false,
    hqStrikeUsed: false,
    hqSupportUsedThisTurn: false,
    processedRecon: [],
    processedEw: [],
    processedSmoke: [],
    processedFire: [],
    processedPostMoveFire: [],
    processedResupply: [],
    processedMove: [],
    processedEng: [],
    summary: {
      attackCount: 0,
      attackDamage: 0,
      moveCount: 0,
      trenchCount: 0,
      mineCount: 0,
      ewCount: 0,
      reconCount: 0,
      resupplyCount: 0,
      hqCount: 0
    }
  };
}

/**
 * Reset the deterministic step-by-step AI action queue at the start of an AI team's turn.
 * @param {object} state
 * @param {'enemy'|'player'} [team='enemy']
 * @returns {object}
 */
export function resetAiQueue(state, team = 'enemy') {
  if (!state) return null;
  state.aiQueue = createEmptyQueue(state.turn, team);
  return state.aiQueue;
}

function chooseReconCoordinates(state, team, unit, radius) {
  const oppTeam = getOppTeam(team);
  const fogKey = getFogKey(team);
  const unitType = getTypeDef(unit);
  const isRadio = unitType?.controlLink === 'radio';
  const oppEwZones = (state.ewZones || []).filter((z) => z && z.active !== false && z.team === oppTeam);
  const bearings = (state.rerBearings || []).filter((b) => b && b.team === team);
  const focal = getSuspectedOpponentFocalPoint(state, team);

  let bestCoord = null;
  let bestScore = -Infinity;

  for (let y = 1; y < state.height - 1; y += 2) {
    for (let x = 1; x < state.width - 1; x += 2) {
      if (isRadio) {
        const inEw = oppEwZones.some((z) => manhattanDist(x, y, z.x, z.y) <= (z.radius || 4));
        if (inEw) continue;
      }

      let fogCount = 0;
      let coverInterest = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > radius) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (!isInBounds(state, nx, ny)) continue;
          if (state.fog?.[fogKey]?.[ny]?.[nx] !== 0) {
            fogCount += 1;
            const tile = getTile(state, nx, ny);
            const terr = TERRAIN[tile?.type];
            if (terr && (terr.cover > 0 || terr.isRoad)) {
              coverInterest += 0.4;
            }
          }
        }
      }

      if (fogCount === 0) continue;

      let rerBonus = 0;
      for (const b of bearings) {
        const bx = b.tx ?? b.bearingX;
        const by = b.ty ?? b.bearingY;
        if (manhattanDist(x, y, bx, by) <= radius) rerBonus += 18;
      }

      const distToFocal = manhattanDist(x, y, focal.x, focal.y);
      const score = fogCount * 2 + coverInterest + rerBonus - distToFocal * 0.6;
      if (score > bestScore) {
        bestScore = score;
        bestCoord = { x, y };
      }
    }
  }

  return bestCoord || focal;
}

/**
 * Deterministic Anti-Clumping cluster scanner: finds 2+ opposing squads grouped within `radius` (Chebyshev).
 */
export function findOpponentClusters(state, team = 'enemy', radius = 1, knownOppsOverride = null) {
  if (!state) return [];
  const opps = Array.isArray(knownOppsOverride)
    ? knownOppsOverride.filter((u) => u && u.alive && u.embarkedInId == null)
    : getKnownOpponents(state, team, true);
  if (opps.length < 2) return [];

  const r = Math.max(1, Number(radius) || 1);
  const candidateKeys = [];
  const seenKey = Object.create(null);
  const addCand = (cx, cy) => {
    if (!isInBounds(state, cx, cy)) return;
    const k = `${cx},${cy}`;
    if (seenKey[k]) return;
    seenKey[k] = true;
    candidateKeys.push({ x: cx, y: cy });
  };

  for (let i = 0; i < opps.length; i++) {
    const u = opps[i];
    addCand(u.x, u.y);
    for (let j = i + 1; j < opps.length; j++) {
      const v = opps[j];
      if (Math.max(Math.abs(u.x - v.x), Math.abs(u.y - v.y)) <= r * 2) {
        addCand(Math.round((u.x + v.x) / 2), Math.round((u.y + v.y) / 2));
      }
    }
  }

  const clusters = [];
  for (let ci = 0; ci < candidateKeys.length; ci++) {
    const c = candidateKeys[ci];
    const unitIds = [];
    let totalCost = 0;
    for (let oi = 0; oi < opps.length; oi++) {
      const u = opps[oi];
      if (Math.abs(u.x - c.x) <= r && Math.abs(u.y - c.y) <= r) {
        unitIds.push(getUid(u));
        totalCost += getTypeDef(u)?.cost || 2;
      }
    }
    if (unitIds.length >= 2) {
      clusters.push({
        x: c.x,
        y: c.y,
        count: unitIds.length,
        unitIds,
        totalCost
      });
    }
  }

  clusters.sort(
    (a, b) =>
      (b.count - a.count) ||
      (b.totalCost - a.totalCost) ||
      (a.y - b.y) ||
      (a.x - b.x)
  );
  return clusters;
}

/**
 * Evaluate Anti-Clumping priority bonus for striking coordinate (targetX, targetY).
 * Penalizes clumped opponent formations with strong weight for AoE artillery/mortars, HQ strikes, and FPV drones.
 */
export function evaluateAntiClumpingBonus(state, team, attacker, targetX, targetY, preview = null) {
  if (!state) return { clusterCount: 0, bonus: 0 };
  const oppTeam = getOppTeam(team);
  const attType = getTypeDef(attacker);
  const cDiff = getCombatDiff(state, team);
  const minUnits = cDiff.antiClumpMinUnits || 2;
  const weight = cDiff.antiClumpWeight || 1.0;

  const hitUids = Object.create(null);
  let clusterCount = 0;
  const countUnit = (u) => {
    if (!u || !u.alive || u.team !== oppTeam || u.embarkedInId != null) return;
    const id = String(getUid(u));
    if (hitUids[id]) return;
    hitUids[id] = true;
    clusterCount += 1;
  };

  if (Array.isArray(preview?.aoeCoords) && preview.aoeCoords.length > 0) {
    countUnit(getUnitAt(state, targetX, targetY));
    for (let i = 0; i < preview.aoeCoords.length; i++) {
      const c = preview.aoeCoords[i];
      countUnit(getUnitAt(state, c.x, c.y));
    }
  }

  // Also inspect immediate Chebyshev neighborhood (radius = max(1, attType.aoe)) for clumped formations
  const scanR = Math.max(1, attType?.aoe || 0);
  const oppAlive = getAliveUnits(state, oppTeam);
  for (let i = 0; i < oppAlive.length; i++) {
    const u = oppAlive[i];
    if (u.embarkedInId != null) continue;
    if (Math.abs(u.x - targetX) <= scanR && Math.abs(u.y - targetY) <= scanR) {
      countUnit(u);
    }
  }

  if (clusterCount < minUnits) {
    return { clusterCount, bonus: 0 };
  }

  const extraTargets = clusterCount - 1;
  const isAoE = Boolean((attType?.aoe || 0) > 0 || attType?.category === 'artillery');
  const isFpvOrDrone = Boolean(
    attType &&
    (['fpv', 'fpv_fiber', 'bmb', 'aid'].includes(attType.id) || attType.category === 'drone')
  );

  let baseBonus = 45;
  if (isAoE) {
    baseBonus = cDiff.antiClumpArtilleryBonus || 180;
  } else if (isFpvOrDrone) {
    baseBonus = cDiff.antiClumpFpvBonus || 90;
  }

  const bonus = Math.round(extraTargets * baseBonus * weight);
  return { clusterCount, bonus };
}

export function chooseHqArtilleryTarget(state, knownPlayers, team = 'enemy') {
  if (!knownPlayers.length) return null;
  const cDiff = getCombatDiff(state, team);
  const minCluster = cDiff.antiClumpMinUnits || 2;
  const hqClumpBonus = cDiff.antiClumpHqBonus || 130;
  const clumpWeight = cDiff.antiClumpWeight || 1.0;

  let best = null;
  let bestScore = -Infinity;

  // Candidate centers: every known player tile + cluster midpoints for 2+ adjacent squads
  const centers = [];
  const seen = Object.create(null);
  const pushCenter = (cx, cy) => {
    if (!isInBounds(state, cx, cy)) return;
    const k = `${cx},${cy}`;
    if (seen[k]) return;
    seen[k] = true;
    centers.push({ x: cx, y: cy });
  };
  for (const p of knownPlayers) pushCenter(p.x, p.y);
  const clusters = findOpponentClusters(state, team, 1, knownPlayers);
  for (const cl of clusters) pushCenter(cl.x, cl.y);

  for (const center of centers) {
    // Symmetrical rule: HQ Artillery requires a LIVE spotter (Recon UAV or friendly troops — Satellite alone is NOT enough!)
    if (!CombatSystem.hasLiveSpotterForZone(state, team, center.x, center.y, 1)) continue;

    let score = 0;
    let hits = 0;
    let hitsBuilding = false;
    for (const p of knownPlayers) {
      if (Math.abs(p.x - center.x) <= 1 && Math.abs(p.y - center.y) <= 1) {
        hits += 1;
        const pType = getTypeDef(p);
        const pTile = getTile(state, p.x, p.y);
        score += (pType?.cost || 2) * 20 + (p.status !== 'concussed' ? 18 : 0);
        if (pTile && (pTile.type === 'building' || pTile.type === 'bunker')) {
          score += 55;
          hitsBuilding = true;
        }
      }
    }
    if (hits >= minCluster) {
      score += Math.round((hits - 1) * hqClumpBonus * clumpWeight);
    }
    // Fire HQ Artillery at clusters of 2+ spotted player squads OR fortified high-rise buildings (60% -> 25% ruins + concussion!)
    if (hits >= minCluster || hitsBuilding) {
      if (score > bestScore) {
        bestScore = score;
        best = { x: center.x, y: center.y, score, hits };
      }
    }
  }
  return best;
}

export function chooseHqMissileTarget(state, knownPlayers, team = 'enemy') {
  if (!knownPlayers.length) return null;
  const oppTeam = getOppTeam(team);
  const cDiff = getCombatDiff(state, team);
  const threshold = cDiff.hqMissileThreshold || 100;
  const sit = evaluateTacticalSituationForAi(state, team);
  let best = null;
  let bestScore = -Infinity;

  for (const p of knownPlayers) {
    const pType = getTypeDef(p);
    const shielded = CombatSystem.hasAirDefenseCover(state, p.x, p.y, oppTeam, getUid(p));
    // Never throw away our cruise missile into active mobile Air Defense / EW interception (90% blocked)!
    if (shielded) continue;

    let score = (pType?.cost || 2) * 24;
    const estMslDmg = pType?.id === 'hq_bunker' ? 57 : (pType?.armor >= 2 ? 62 : 88);
    if (pType?.id === 'hq_bunker') {
      if ((p.hp || 0) <= estMslDmg) {
        score += sit.weights.terminalWinScore;
      } else {
        score += (p.hp <= 120 ? 280 : 105) + Math.round(sit.hqStrikeOpportunity * sit.weights.hqStrikeWeight * 0.55);
      }
    } else if (sit.oppCombatAlive === 1 && getUid(p) === sit.oppLastCombatUid && (p.hp || 0) <= estMslDmg) {
      score += sit.weights.terminalWinScore;
    } else if (pType?.id === 'mrl') score += 155;
    else if (pType?.id === 'ew' || pType?.id === 'rer_station') score += 135;
    else if (pType?.id === 'mor' || pType?.id === 'supply_truck') score += 110;
    else if (pType?.id === 'tnk') score += 95;
    else if (pType?.id === 'atg' || pType?.id === 'fpv' || pType?.id === 'fpv_fiber') score += 80;
    if (p.hp <= 115 && p.hp >= 30) score += Math.round(35 * (cDiff.finisherBonusMult || 1));

    // Anti-Clumping awareness: prioritize priority target sitting inside a dense player cluster
    let nearbyCount = 0;
    for (const o of knownPlayers) {
      if (getUid(o) !== getUid(p) && Math.abs(o.x - p.x) <= 1 && Math.abs(o.y - p.y) <= 1) {
        nearbyCount += 1;
      }
    }
    if (nearbyCount > 0) {
      score += Math.round(nearbyCount * (cDiff.antiClumpHqBonus || 130) * 0.65 * (cDiff.antiClumpWeight || 1));
    }

    if (score > bestScore) {
      bestScore = score;
      best = { x: p.x, y: p.y, score };
    }
  }
  return best && best.score >= threshold ? best : null;
}

function scoreHardTarget(state, team, attacker, targetItem, ownUnits, sit = null) {
  const oppTeam = getOppTeam(team);
  const attType = getTypeDef(attacker);
  const target = targetItem.targetId ? getUnitAt(state, targetItem.x, targetItem.y) : getUnitAt(state, targetItem.x, targetItem.y);
  const targetType = getTypeDef(target);
  const preview = targetItem.preview;
  const cDiff = getCombatDiff(state, team);
  const finisherMult = cDiff.finisherBonusMult || 1.0;
  const aiSit = sit || evaluateTacticalSituationForAi(state, team);

  let score = preview.expectedDamage * (cDiff.aiAggression || 1.0);
  const antiClump = evaluateAntiClumpingBonus(state, team, attacker, targetItem.x, targetItem.y, preview);
  score += antiClump.bonus;

  if (!target || !targetType) {
    return score * 0.5 + antiClump.bonus * 0.5;
  }

  score += computeObjectiveTargetBonus(state, team, target, targetType, preview, aiSit);

  const attCost = Math.max(1, attType?.cost || 1);
  const defCost = Math.max(1, targetType.cost || 1);

  score += (defCost / attCost) * 45;
  if (preview.isLethal) score += Math.round(600 * finisherMult);
  const missingHpRatio = 1 - target.hp / Math.max(1, target.maxHp);
  score += Math.round(missingHpRatio * 160 * finisherMult);
  // Extra focus-fire finish bonus on Veteran / Hardcore for wounded squads below 60% HP
  if (finisherMult > 1.05 && missingHpRatio >= 0.4) {
    score += Math.round(110 * finisherMult);
  }

  if (attType?.counters?.strongAgainst?.includes(targetType.id)) {
    score += 80;
  }

  const aiHasRadioDrones = ownUnits.some((u) => {
    const ut = getTypeDef(u);
    return ut && ut.controlLink === 'radio' && ut.damage > 0 && (u.ammo === null || u.ammo > 0);
  });

  if (targetType.id === 'hq_bunker') score += target.hp <= 140 ? 320 : 145;
  if (targetType.id === 'ew' && aiHasRadioDrones) score += 200;
  if (targetType.id === 'supply_truck') score += 140;
  if (targetType.id === 'rer_station' || targetType.id === 'mrl' || targetType.id === 'atg') score += 95;
  if (targetType.id === 'tnk' && ['fpv', 'fpv_fiber', 'atg', 'aid'].includes(attType?.id)) score += 120;

  // Stage 2.8c Node 3: Zeroing-in rule ("пристрелка") — player units camped >= 2 consecutive turns
  // on the same spotted tile receive top fire priority from enemy mortars & FPV drones!
  if (
    isBakhmutTacticalV2(state) &&
    (attType?.id === 'mor' || attType?.id === 'fpv' || attType?.id === 'fpv_fiber' || attType?.category === 'drone') &&
    (target.stationaryTurns || 0) >= (BAKHMUT_TACTICAL_V2.ZEROED_IN_MIN_TURNS || 2) &&
    CombatSystem.isTileSpottedForTeam(state, team, target.x, target.y)
  ) {
    score += (BAKHMUT_TACTICAL_V2.ZEROED_IN_SCORE_BONUS || 380) + Math.min(3, (target.stationaryTurns || 2) - 1) * 90;
  }

  if (Array.isArray(preview.aoeCoords) && preview.aoeCoords.length > 0) {
    for (const c of preview.aoeCoords) {
      const sp = getUnitAt(state, c.x, c.y);
      if (sp && sp.alive && sp.team === oppTeam) {
        score += Math.round(preview.expectedDamage * GAME_CONSTANTS.AOE_SPLASH_MULT);
      }
    }
  }

  return score;
}

function getFireOrderPriority(unit) {
  const id = getTypeDef(unit)?.id;
  if (id === 'fpv_fiber' || id === 'crm' || id === 'bal') return 0;
  if (id === 'mrl' || id === 'mor' || id === 'atg') return 1;
  if (id === 'tnk' || id === 'apc' || id === 'hel') return 2;
  return 3;
}

export function findBestFireTarget(state, team, unit, diff, ownUnits) {
  const validTargets = CombatSystem.getValidAttackTargets(state, unit);
  let candidates = validTargets;
  const cDiff = getCombatDiff(state, team);
  const unitType = getTypeDef(unit);

  if (state.aiDifficulty !== 'easy' || cDiff.focusFireOverride) {
    candidates = validTargets.filter(
      (t) => t.preview && (!t.preview.jammed || (t.preview.ewJamChance || 0) < 0.5) && t.preview.expectedDamage > 0
    );
  }

  // Anti-Clumping: AoE artillery/mortars also evaluate cluster centers (including empty midpoint tiles between 2+ clumped units!)
  if (unitType && unitType.aoe > 0) {
    const clusters = findOpponentClusters(state, team, Math.max(1, unitType.aoe));
    for (let ci = 0; ci < clusters.length; ci++) {
      const cl = clusters[ci];
      const exists = candidates.some((c) => c.x === cl.x && c.y === cl.y);
      if (exists) continue;
      const prev = CombatSystem.previewAttack(state, unit, cl.x, cl.y);
      if (prev.valid && !prev.jammed) {
        const occ = getUnitAt(state, cl.x, cl.y);
        candidates.push({
          x: cl.x,
          y: cl.y,
          targetId: occ && occ.team !== team ? getUid(occ) : null,
          preview: prev
        });
      }
    }
  }

  // Artillery (`mor`, `mrl`) can shell opposing counter-battery signatures (`cbSignatures`) through fog!
  if (!candidates.length) {
    if (unitType && unitType.aoe > 0 && Array.isArray(state.cbSignatures)) {
      const curTurn = state.turn || 1;
      for (const sig of state.cbSignatures) {
        if (!sig || sig.team === team || curTurn > (sig.expiresTurn ?? curTurn)) continue;
        const prev = CombatSystem.previewAttack(state, unit, sig.x, sig.y);
        if (prev.valid && !prev.jammed) {
          candidates.push({ x: sig.x, y: sig.y, targetId: null, preview: prev });
        }
      }
    }
  }

  // Hard / Veteran / Hardcore AI can also shell detected RER bearings with indirect / AOE artillery
  if (!candidates.length && (diff?.focusFire || cDiff.focusFireOverride)) {
    if (unitType && unitType.aoe > 0) {
      const bearings = (state.rerBearings || []).filter((b) => b && b.team === team);
      for (const b of bearings) {
        const bx = b.tx ?? b.bearingX;
        const by = b.ty ?? b.bearingY;
        const prev = CombatSystem.previewAttack(state, unit, bx, by);
        if (prev.valid && !prev.jammed) {
          candidates.push({ x: bx, y: by, targetId: b.targetId || null, preview: prev });
        }
      }
    }
  }

  if (!candidates.length) return null;

  const aiSit = evaluateTacticalSituationForAi(state, team);

  if (isBakhmutTacticalV2(state)) {
    candidates.sort(
      (a, b) => scoreHardTarget(state, team, unit, b, ownUnits, aiSit) - scoreHardTarget(state, team, unit, a, ownUnits, aiSit)
    );
    return candidates[0];
  }

  if (state.aiDifficulty === 'easy' && !cDiff.focusFireOverride) {
    candidates.sort((a, b) => {
      const ta = getUnitAt(state, a.x, a.y);
      const tb = getUnitAt(state, b.x, b.y);
      const oa = computeObjectiveTargetBonus(state, team, ta, getTypeDef(ta), a.preview, aiSit);
      const ob = computeObjectiveTargetBonus(state, team, tb, getTypeDef(tb), b.preview, aiSit);
      if (oa !== ob) return ob - oa;
      return manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y);
    });
    return candidates[0];
  }

  if (state.aiDifficulty === 'medium' && !cDiff.focusFireOverride) {
    candidates.sort((a, b) => {
      const ta = getUnitAt(state, a.x, a.y);
      const tb = getUnitAt(state, b.x, b.y);
      const oa = computeObjectiveTargetBonus(state, team, ta, getTypeDef(ta), a.preview, aiSit);
      const ob = computeObjectiveTargetBonus(state, team, tb, getTypeDef(tb), b.preview, aiSit);
      const ca = evaluateAntiClumpingBonus(state, team, unit, a.x, a.y, a.preview).bonus;
      const cb = evaluateAntiClumpingBonus(state, team, unit, b.x, b.y, b.preview).bonus;
      const sa = a.preview.expectedDamage + (a.preview.isLethal ? 300 : 0) + ca + oa;
      const sb = b.preview.expectedDamage + (b.preview.isLethal ? 300 : 0) + cb + ob;
      return sb - sa;
    });
    return candidates[0];
  }

  candidates.sort(
    (a, b) => scoreHardTarget(state, team, unit, b, ownUnits, aiSit) - scoreHardTarget(state, team, unit, a, ownUnits, aiSit)
  );
  return candidates[0];
}

function getBakhmutCorridorAxis(x) {
  if (x <= 7) return 6;
  if (x >= 12) return 14;
  return 10;
}

function computeBakhmutFlankPlan(ownUnits) {
  const armorUnits = [];
  const infUnits = [];
  for (let i = 0; i < ownUnits.length; i++) {
    const u = ownUnits[i];
    if (!u || !u.alive || u.embarkedInId != null) continue;
    const ut = getTypeDef(u);
    if (!ut) continue;
    if (ut.category === 'armor') armorUnits.push(u);
    else if (ut.id === 'ass' || ut.id === 'inf' || ut.id === 'atg') infUnits.push(u);
  }
  armorUnits.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (getUid(a) - getUid(b)));
  infUnits.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (getUid(a) - getUid(b)));

  const armorLaneByUid = Object.create(null);
  const activeLanes = [];
  if (armorUnits.length === 1) {
    const lx = armorUnits[0].x <= 8 ? 6 : 14;
    armorLaneByUid[getUid(armorUnits[0])] = lx;
    activeLanes.push(lx);
  } else if (armorUnits.length === 2) {
    armorLaneByUid[getUid(armorUnits[0])] = 6;
    armorLaneByUid[getUid(armorUnits[1])] = 14;
    activeLanes.push(6, 14);
  } else if (armorUnits.length >= 3) {
    const order = BAKHMUT_FLANK_CORRIDORS || [6, 10, 14];
    for (let i = 0; i < armorUnits.length; i++) {
      const lx = i === 0 ? order[0] : (i === armorUnits.length - 1 ? order[2] : order[i % order.length]);
      armorLaneByUid[getUid(armorUnits[i])] = lx;
      if (!activeLanes.includes(lx)) activeLanes.push(lx);
    }
  }

  const escortLanes = activeLanes.length >= 2 ? activeLanes : [6, 14];
  const infLaneByUid = Object.create(null);
  for (let i = 0; i < infUnits.length; i++) {
    const iu = infUnits[i];
    // Split west-half and east-half infantry across the active flanking corridors deterministically
    const laneIdx = escortLanes.length === 2
      ? (i < Math.ceil(infUnits.length / 2) ? 0 : 1)
      : (i % escortLanes.length);
    infLaneByUid[getUid(iu)] = escortLanes[laneIdx];
  }

  return {
    armorUnits,
    infUnits,
    armorLaneByUid,
    infLaneByUid,
    escortLanes
  };
}

function countAdjacentUrbanWalls(state, x, y) {
  let walls = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const t = getTile(state, x + dx, y + dy);
    if (t && (t.type === 'building' || t.type === 'urban_block' || t.type === 'bunker')) {
      walls++;
    }
  }
  return walls;
}

function computeOptimalArmorFacingYaw(state, unit, knownOpps) {
  if (!unit) return -Math.PI / 2;
  let bestOpp = null;
  let bestDanger = -Infinity;
  for (let i = 0; i < (knownOpps || []).length; i++) {
    const opp = knownOpps[i];
    if (!opp || !opp.alive) continue;
    const ot = getTypeDef(opp);
    if (!ot || (ot.damage || 0) <= 0) continue;
    const d = manhattanDist(unit.x, unit.y, opp.x, opp.y);
    if (d > 8) continue;
    let danger = (ot.damage || 20) - d * 6;
    if (opp.typeId === 'tnk' || opp.typeId === 'atg') danger += 65;
    else if (opp.typeId === 'ass' && (opp.rpgAmmo ?? 0) > 0) danger += 70;
    else if (opp.typeId === 'apc') danger += 30;
    if (MapEngine.hasLos(state, unit.x, unit.y, opp.x, opp.y)) danger += 40;
    if (danger > bestDanger) {
      bestDanger = danger;
      bestOpp = opp;
    }
  }
  if (!bestOpp) {
    return unit.team === 'enemy' ? -Math.PI / 2 : Math.PI / 2;
  }
  const dx = bestOpp.x - unit.x;
  const dy = bestOpp.y - unit.y;
  if (dx === 0 && dy === 0) return unit.team === 'enemy' ? -Math.PI / 2 : Math.PI / 2;
  return Math.atan2(-dy, dx);
}

function chooseMoveDestination(state, team, unit, reachable, diff, threatMap, knownOpps, ownUnits) {
  if (!reachable || !reachable.length) return null;
  const unitType = getTypeDef(unit);
  if (!unitType) return null;

  const oppTeam = getOppTeam(team);
  const focal = getSuspectedOpponentFocalPoint(state, team);
  const nearestEnemy = knownOpps.length
    ? [...knownOpps].sort((a, b) => manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y))[0]
    : focal;

  // Wounded infantry ("300-e") seeks nearest medevac carrier or friendly hub before Golden Hour expires
  if (unit.hasWounded) {
    const evacPoints = ownUnits
      .filter((u) => getUid(u) !== getUid(unit) && (u.typeId === 'supply_truck' || u.typeId === 'apc' || u.typeId === 'hel'))
      .map((u) => ({ x: u.x, y: u.y }));
    for (const hub of state.supplyNodes || []) {
      if (hub.team === team && hub.active !== false) {
        evacPoints.push({ x: hub.x, y: hub.y });
      }
    }
    if (evacPoints.length > 0) {
      let bestEvac = null;
      let bestScore = -Infinity;
      const curBestD = Math.min(...evacPoints.map((p) => manhattanDist(unit.x, unit.y, p.x, p.y)));
      for (const cand of reachable) {
        const d = Math.min(...evacPoints.map((p) => manhattanDist(cand.x, cand.y, p.x, p.y)));
        const threat = threatMap?.[cand.y]?.[cand.x] || 0;
        const sc = -d * 35 - threat * 0.5 + (d <= 1 ? 150 : 0);
        if (d < curBestD && sc > bestScore) {
          bestScore = sc;
          bestEvac = cand;
        }
      }
      if (bestEvac) return bestEvac;
    }
  }

  const isBakhmutEnemy = isBakhmutTacticalV2(state) && team === 'enemy';
  if (state.aiDifficulty === 'easy' && !isBakhmutEnemy) {
    const curDist = manhattanDist(unit.x, unit.y, nearestEnemy.x, nearestEnemy.y);
    const curEuclid = (unit.x - nearestEnemy.x) ** 2 + (unit.y - nearestEnemy.y) ** 2;
    const sorted = [...reachable].sort((a, b) => {
      const da = manhattanDist(a.x, a.y, nearestEnemy.x, nearestEnemy.y);
      const db = manhattanDist(b.x, b.y, nearestEnemy.x, nearestEnemy.y);
      if (da !== db) return da - db;
      const ea = (a.x - nearestEnemy.x) ** 2 + (a.y - nearestEnemy.y) ** 2;
      const eb = (b.x - nearestEnemy.x) ** 2 + (b.y - nearestEnemy.y) ** 2;
      if (ea !== eb) return ea - eb;
      const ca = TERRAIN[getTile(state, a.x, a.y)?.type]?.cover || 0;
      const cb = TERRAIN[getTile(state, b.x, b.y)?.type]?.cover || 0;
      return cb - ca;
    });
    const best = sorted[0];
    if (!best) return null;
    const bestDist = manhattanDist(best.x, best.y, nearestEnemy.x, nearestEnemy.y);
    if (bestDist < curDist) return best;
    const bestEuclid = (best.x - nearestEnemy.x) ** 2 + (best.y - nearestEnemy.y) ** 2;
    if (curDist > 2 && bestDist <= curDist && bestEuclid < curEuclid) return best;
    return null;
  }

  const { minRange, maxRange } = CombatSystem.getEffectiveAttackRange(state, unit);
  const isSupport = ['supply_truck', 'ew', 'rer_station', 'rec'].includes(unitType.id);
  const isStandOff = ['mor', 'mrl', 'atg', 'fpv', 'fpv_fiber', 'bmb', 'aid'].includes(unitType.id);
  const isMud = state.weather === 'mud_thaw';

  // Find needy or wounded ally for supply truck, or armor cluster for EW
  let allyTarget = null;
  if (unitType.id === 'supply_truck') {
    const resupplyR = unitType.supplyRadius || GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2;
    const plan = planCoreAutoSupplyTurn(state, unit, { resupplyRadius: resupplyR });
    if (!plan || !plan.move) return null;
    const matched = reachable.find((r) => r.x === plan.move.x && r.y === plan.move.y);
    return matched || plan.move;
  } else if (unitType.id === 'ew') {
    const armor = ownUnits.filter((u) => {
      const ut = getTypeDef(u);
      return ut && (ut.category === 'armor' || ut.category === 'artillery');
    });
    if (armor.length) {
      allyTarget = {
        x: Math.round(armor.reduce((s, u) => s + u.x, 0) / armor.length),
        y: Math.round(armor.reduce((s, u) => s + u.y, 0) / armor.length)
      };
    }
  }

  const isBacklineAnchor = ['mor', 'fpv', 'fpv_fiber', 'supply_truck'].includes(unitType.id);
  const allAliveOpps = getAliveUnits(state, oppTeam).filter((o) => o && o.alive && o.embarkedInId == null);
  const ownFrontUnits = ownUnits.filter((a) => ['inf', 'ass', 'eng', 'par', 'tnk', 'apc', 'ifv'].includes(a.typeId));
  let ownFrontMaxY = -Infinity;
  let ownFrontMinY = Infinity;
  for (let fi = 0; fi < ownFrontUnits.length; fi++) {
    const fy = ownFrontUnits[fi].y;
    if (fy > ownFrontMaxY) ownFrontMaxY = fy;
    if (fy < ownFrontMinY) ownFrontMinY = fy;
  }
  // If a backline anchor (`mor`/`fpv`/`fpv_fiber`) already has a target in range from a safe (>=4) tile, hold position (0 shuttling!)
  if (isBacklineAnchor && unitType.id !== 'supply_truck') {
    let curSafeDist = Infinity;
    for (let oi = 0; oi < allAliveOpps.length; oi++) {
      const d = manhattanDist(unit.x, unit.y, allAliveOpps[oi].x, allAliveOpps[oi].y);
      if (d < curSafeDist) curSafeDist = d;
    }
    const hasTargetNow = !unit.acted && (CombatSystem.getValidAttackTargets(state, unit) || []).length > 0;
    if (curSafeDist >= 4 && (hasTargetNow || unit.acted)) {
      return null;
    }
  }

  const teamEwZones = [];
  if (diff.focusFire && (unitType.id === 'tnk' || unitType.id === 'apc' || unitType.id === 'tec') && Array.isArray(state.ewZones)) {
    for (let i = 0; i < state.ewZones.length; i++) {
      const z = state.ewZones[i];
      if (z && z.active !== false && z.team === team) teamEwZones.push(z);
    }
  }
  const ownArmorUnits = [];
  if (unitType.category === 'infantry' || unitType.category === 'armor') {
    for (let i = 0; i < ownUnits.length; i++) {
      const ut = getTypeDef(ownUnits[i]);
      if (ut?.category === 'armor') ownArmorUnits.push(ownUnits[i]);
    }
  }

  const aiSit = evaluateTacticalSituationForAi(state, team);
  const bakhmutFlankPlan = isBakhmutEnemy ? computeBakhmutFlankPlan(ownUnits) : null;
  const selfUid = getUid(unit);
  const assignedArmorLaneX = bakhmutFlankPlan ? (bakhmutFlankPlan.armorLaneByUid[selfUid] || getBakhmutCorridorAxis(unit.x)) : 10;
  const assignedInfLaneX = bakhmutFlankPlan ? (bakhmutFlankPlan.infLaneByUid[selfUid] || getBakhmutCorridorAxis(unit.x)) : 10;
  const knownOppArmor = [];
  const knownOppAntiArmor = [];
  for (let ki = 0; ki < knownOpps.length; ki++) {
    const ko = knownOpps[ki];
    if (!ko || !ko.alive) continue;
    const kt = getTypeDef(ko);
    if (kt?.category === 'armor') knownOppArmor.push(ko);
    if (
      ko.typeId === 'tnk' ||
      ko.typeId === 'atg' ||
      ko.typeId === 'apc' ||
      (ko.typeId === 'ass' && (ko.rpgAmmo ?? 1) > 0 && !ko.suppressed)
    ) {
      knownOppAntiArmor.push(ko);
    }
  }

  const scoreTile = (x, y, moveApCost = 0) => {
    const tile = getTile(state, x, y);
    const terrain = TERRAIN[tile?.type] || TERRAIN.grass;
    const cover = terrain.cover || 0;
    const threat = threatMap?.[y]?.[x] || 0;
    const elev = getElevation(state, x, y);
    let score = 0;

    // Terminal Self-Preservation (-10000): never walk our last surviving combat unit into guaranteed lethal enemy fire!
    if (aiSit.ownCombatAlive === 1 && selfUid === aiSit.ownLastCombatUid && (x !== unit.x || y !== unit.y)) {
      const effThreat = threat * (1 - cover * 0.65);
      if (effThreat >= (unit.hp || 1)) {
        return aiSit.weights.terminalLossPenalty;
      }
    }

    if (isBacklineAnchor) {
      let minOppD = Infinity;
      for (let oi = 0; oi < allAliveOpps.length; oi++) {
        const d = manhattanDist(x, y, allAliveOpps[oi].x, allAliveOpps[oi].y);
        if (d < minOppD) minOppD = d;
      }
      const minSafeRear = isBakhmutTacticalV2(state) ? 5 : 4;
      if (minOppD < minSafeRear) return -10000;
      if (isBakhmutTacticalV2(state) && team === 'enemy' && y > 3) return -10000;
      if ((unitType.id === 'supply_truck' || unitType.id === 'fpv_fiber') && terrain.isRoad && threat > 0) {
        return -10000;
      }
      if (ownFrontUnits.length > 0) {
        if (team === 'enemy') {
          if (y > ownFrontMaxY) return -10000;
        } else {
          if (y < ownFrontMinY) return -10000;
        }
      }
    }

    // Active Multi-Lane Flanking, 5-Story Corner-Peeking & Coordinated Infantry Flank-Screen on Bakhmut (18x14)
    if (isBakhmutEnemy) {
      const tt = tile?.type || 'grass';
      const hpRatio = (unit.hp || 1) / Math.max(1, unit.maxHp || 100);
      const canShootAfterMove =
        !unit.acted &&
        (unit.ammo == null || unit.ammo > 0) &&
        (unit.ap - moveApCost >= GAME_CONSTANTS.ATTACK_AP_COST - 1e-6);

      if (unitType.id === 'ass' || unitType.id === 'inf' || unitType.id === 'atg') {
        if (tt === 'building' || tt === 'bunker') score += 205;
        else if (tt === 'ruins' || tt === 'trench') score += 125;
        else if (tt === 'road') score -= 165;

        // Leave rear y <= 2 idle strip and occupy flank cover sections screening friendly armor corridors
        if (y <= 1) score -= 90;
        else if (y === 2) score -= 35;
        else if (y >= 3 && y <= 8) score += 55 + Math.min(3, y - 3) * 10;
        else if (y >= 10) score -= 210;

        const dLane = Math.abs(x - assignedInfLaneX);
        if (dLane <= 2) score += 110 - dLane * 24;
        else score -= Math.min(90, (dLane - 2) * 18);

        // Escort friendly armor moving down its flanking avenue from adjacent building sections
        for (let ai = 0; ai < ownArmorUnits.length; ai++) {
          const au = ownArmorUnits[ai];
          if (!au.alive) continue;
          const dxA = Math.abs(x - au.x);
          const dyA = y - au.y;
          if (dxA >= 1 && dxA <= 2 && dyA >= -1 && dyA <= 2 && cover >= 0.35) {
            score += 95;
            break;
          }
        }

        // Prevent stacking >= 2 friendly infantry squads right next to each other when another flank needs cover
        for (let ii = 0; ii < ownUnits.length; ii++) {
          const al = ownUnits[ii];
          if (al.uid === unit.uid || !al.alive) continue;
          if ((al.typeId === 'ass' || al.typeId === 'inf') && manhattanDist(x, y, al.x, al.y) <= 1) {
            score -= 85;
          }
        }
      } else if (unitType.category === 'armor') {
        // 1. Road corridor adherence & multi-lane flanking assignment (`x = 6`, `x = 10`, `x = 14` + `x = 2` west connector)
        if (tt === 'road') score += 125;
        else score -= 85;

        const isOuterFlank = x === 6 || x === 14 || (assignedArmorLaneX === 6 && x === 2 && y >= 4 && y <= 7);
        if (isOuterFlank) score += 48;
        const distToAssignedLane = (assignedArmorLaneX === 6 && x === 2 && y >= 4 && y <= 7)
          ? 1
          : Math.abs(x - assignedArmorLaneX);
        score += Math.max(-75, 135 - distToAssignedLane * 28);

        // 2. Lane De-Confliction: heavily penalize stacking >= 2 friendly vehicles in the same longitudinal corridor!
        const candCorridor = getBakhmutCorridorAxis(x);
        for (let ai = 0; ai < ownArmorUnits.length; ai++) {
          const al = ownArmorUnits[ai];
          if (al.uid === unit.uid || !al.alive) continue;
          const dVeh = manhattanDist(x, y, al.x, al.y);
          if (dVeh < 2) score -= 240;
          else if (dVeh === 2) score -= 120;
          if (al.y >= 3 && y >= 3 && getBakhmutCorridorAxis(al.x) === candCorridor && Math.abs(x - al.x) <= 2) {
            score -= 265;
          }
        }

        // 3. Eliminate rear-row y = 0..2 camping & reward active entry into flanking combat corridors (y = 4..8, or y = 9..12 when HQ strike corridor is open!)
        const hasAmmo = unit.ammo == null || unit.ammo > 0;
        const hqPush = aiSit.hqStrikeOpportunity >= 0.42 && aiSit.oppHqAlive && aiSit.survivalAndHoldWeight < 0.65;
        if (hpRatio >= 0.40 && hasAmmo) {
          if (y <= 1) score -= 155;
          else if (y === 2) score -= 110;
          else if (y === 3) score -= 40;
          else if (y >= 4 && y <= 8) score += 95 + Math.min(3, y - 4) * 20;
          else if (hqPush && y >= 9 && y <= 12) {
            score += Math.round(aiSit.hqStrikeOpportunity * aiSit.weights.hqBreakthroughMoveWeight * 0.65);
          }
        }
        if (y > 8 && !hqPush) {
          score -= (y - 8) * 155;
        }
        if (hqPush && aiSit.oppHqX != null && aiSit.oppHqY != null) {
          const dHq = manhattanDist(x, y, aiSit.oppHqX, aiSit.oppHqY);
          if (dHq >= (minRange || 1) && dHq <= (maxRange || 4) && MapEngine.hasLos(state, x, y, aiSit.oppHqX, aiSit.oppHqY)) {
            score += Math.round(aiSit.hqStrikeOpportunity * aiSit.weights.hqBreakthroughMoveWeight);
          } else {
            score += Math.max(0, 10 - dHq) * Math.round(aiSit.hqStrikeOpportunity * 22);
          }
        }

        // 4. Southward & lateral avenue sightlines + 5-Story Corner-Peeking (`выход из-за угла корпуса`)
        let southSight = 0;
        for (let sy = y + 1; sy <= Math.min(state.height - 1, y + (maxRange || 4)); sy++) {
          const st = getTile(state, x, sy);
          if (!st || st.type === 'building' || st.type === 'urban_block') break;
          southSight++;
        }
        if (y >= 4) {
          score += southSight * 24;
        } else {
          score += Math.min(2, southSight) * 8;
        }

        const adjWalls = countAdjacentUrbanWalls(state, x, y);
        if (tt === 'road' && y >= 4 && y <= 8 && adjWalls > 0) {
          // Hull-down / corner-peek next to 5-story panel block
          score += 82 + Math.min(2, adjWalls) * 16;
        }

        // Narrow unscreened inner courtyard caution away from primary through-corridors
        if (y === 7 && x !== 6 && x !== 10 && x !== 14 && x !== 2) {
          const hasCloseInfEscort = ownUnits.some(
            (al) => al.alive && (al.typeId === 'ass' || al.typeId === 'inf') && manhattanDist(x, y, al.x, al.y) <= 2
          );
          if (!hasCloseInfEscort) score -= 145;
        }

        // 5. Enfilade / Side-Armor Flanking on Player Armor + Anti-RPG Standoff + Focus-Fire Self-Preservation
        let hasValidShotFromTile = false;
        let exposedAntiArmorShooters = 0;
        let maskedAntiArmorShooters = 0;

        for (let ki = 0; ki < knownOpps.length; ki++) {
          const opp = knownOpps[ki];
          if (!opp || !opp.alive) continue;
          const dOpp = manhattanDist(x, y, opp.x, opp.y);

          // Respect RPG-7 (range <= 3) and ATGM ambushes in tight quarters
          const isRpgThreat = opp.typeId === 'ass' && (opp.rpgAmmo ?? 1) > 0 && !opp.suppressed;
          const isAtgThreat = opp.typeId === 'atg' && !opp.suppressed;
          if (isRpgThreat) {
            if (dOpp <= 2) score -= 360;
            else if (dOpp === 3) score -= canShootAfterMove ? 140 : 265;
          } else if (isAtgThreat && dOpp <= 3) {
            score -= 180;
          }

          // Check fire contact & side/rear armor enfilade from candidate tile
          if (dOpp >= (minRange || 1) && dOpp <= (maxRange || 4) && MapEngine.hasLos(state, x, y, opp.x, opp.y)) {
            hasValidShotFromTile = true;
            if (opp.typeId === 'tnk' || opp.typeId === 'apc') {
              const arc = CombatSystem.computeVehicleHitArc({ x, y }, opp, opp.x, opp.y);
              if (arc.hitArc === 'rear') score += canShootAfterMove ? 185 : 85;
              else if (arc.hitArc === 'flank') score += canShootAfterMove ? 155 : 70;
              else score += canShootAfterMove ? 55 : 20;
            }
          }
        }

        // Approach bonus for flanking player armor laterally even before closing into final firing LOS
        for (let oa = 0; oa < knownOppArmor.length; oa++) {
          const pArm = knownOppArmor[oa];
          if (Math.abs(x - pArm.x) >= 3 && y >= 4) {
            score += 52;
            break;
          }
        }

        for (let aa = 0; aa < knownOppAntiArmor.length; aa++) {
          const thrOpp = knownOppAntiArmor[aa];
          const thrRange = getTypeDef(thrOpp)?.range || 4;
          const dThr = manhattanDist(x, y, thrOpp.x, thrOpp.y);
          if (dThr <= Math.max(thrRange, thrOpp.typeId === 'ass' ? 3 : thrRange)) {
            if (MapEngine.hasLos(state, thrOpp.x, thrOpp.y, x, y)) {
              exposedAntiArmorShooters++;
            } else if (adjWalls > 0) {
              maskedAntiArmorShooters++;
            }
          }
        }

        score += Math.min(3, maskedAntiArmorShooters) * 42;
        if (hasValidShotFromTile) {
          score += canShootAfterMove ? 175 : 35;
        }
        if (exposedAntiArmorShooters >= 2 && (!canShootAfterMove || hpRatio < 0.72 || unit.acted)) {
          // Pull back behind 5-story corner instead of sitting helplessly in multi-gun anti-armor crossfire!
          score -= 245;
        }
      }
    }

    if (isMud) {
      if (unitType.chassis === 'wheeled' && !terrain.isRoad) score -= 250;
      else if (unitType.chassis === 'tracked' && !terrain.isRoad) score -= 30;
    }

    if (tile?.mineOwner === oppTeam && tile.mineDetectedBy?.includes(team)) {
      score -= 500;
    }

    if (unitType.id === 'supply_truck' && allyTarget) {
      const dAlly = manhattanDist(x, y, allyTarget.x, allyTarget.y);
      score -= Math.abs(dAlly - 1) * 18;
      score -= threat * 2.0;
      score += cover * 35;
      return score;
    }

    if (unitType.id === 'ew' && allyTarget) {
      const cDiffMv = getCombatDiff(state, team);
      const dArmor = manhattanDist(x, y, allyTarget.x, allyTarget.y);
      score -= dArmor * 14;
      if ((cDiffMv.ewClusterPriority || 1) > 1.05 && knownOpps.length >= 2) {
        const cl = findOpponentClusters(state, team, 1, knownOpps)[0];
        if (cl) {
          const dCluster = manhattanDist(x, y, cl.x, cl.y);
          const ewR = (unitType.ewRadius || 4) + (cDiffMv.enemyEwRadiusBonus || 0);
          score -= Math.abs(dCluster - ewR) * 8 * cDiffMv.ewClusterPriority;
        }
      }
      score -= threat * 1.6;
      score += cover * 45;
      return score;
    }

    const cDiffMv = getCombatDiff(state, team);
    const aggr = cDiffMv.aiAggression || 1.0;
    const dTarget = manhattanDist(x, y, nearestEnemy.x, nearestEnemy.y);
    if (isStandOff || isSupport) {
      const idealDist = unitType.id === 'rer_station' ? 6 : Math.max(3, (maxRange || 5) - 1);
      score -= Math.abs(dTarget - idealDist) * 14;
      score += cover * 75;
      score += elev * 10;
      score -= threat * (diff.focusFire ? 1.8 : 1.0);
    } else {
      const idealDist = Math.max(1, (maxRange || 3) - 1);
      if (unit.acted && unit.hp < unit.maxHp * 0.5) {
        score += cover * 85 - threat * 1.8 + dTarget * 4;
      } else if (knownOpps.length === 0 && !isBacklineAnchor && !isSupport) {
        // Actively advance through fog into contact rather than camping in rear buildings
        score -= Math.abs(dTarget - idealDist) * (24 * aggr);
        score += cover * 22;
        score += elev * 6;
        score -= threat * ((unitType.category === 'armor' ? 0.35 : 0.85) / aggr);
      } else {
        score -= Math.abs(dTarget - idealDist) * (12 * aggr);
        score += cover * 55;
        score += elev * 8;
        score -= threat * ((unitType.category === 'armor' ? 0.45 : 1.1) / aggr);
      }

      if (teamEwZones.length > 0) {
        for (let zi = 0; zi < teamEwZones.length; zi++) {
          const z = teamEwZones[zi];
          if (Math.abs(x - z.x) + Math.abs(y - z.y) <= (z.radius || 4)) {
            score += 18;
            break;
          }
        }
      }

      if (ownArmorUnits.length > 0) {
        for (let ai = 0; ai < ownArmorUnits.length; ai++) {
          const au = ownArmorUnits[ai];
          if (Math.abs(x - au.x) + Math.abs(y - au.y) <= 2) {
            score += 16;
            break;
          }
        }
      }
    }

    // Objective Vector: Survival & Sector-Hold discipline when approaching `maxTurns` (`turn >= maxTurns - 3`) or leading on casualties
    if (aiSit.survivalAndHoldWeight >= 0.25 && !isSupport) {
      const holdW = aiSit.survivalAndHoldWeight;
      score += Math.round(cover * holdW * aiSit.weights.survivalCoverWeight);
      score -= threat * holdW * 0.95;
      if (isBakhmutEnemy && cover < 0.15 && y >= 9 && aiSit.hqStrikeOpportunity < 0.65) {
        score -= Math.round(190 * holdW);
      }
    }

    return score;
  };

  let bestTile = null;
  let bestScore = scoreTile(unit.x, unit.y, 0) + 2; // small inertia against pointless 1-tile shuffle

  for (const cand of reachable) {
    const s = scoreTile(cand.x, cand.y, cand.cost || 0);
    if (s > bestScore) {
      bestScore = s;
      bestTile = cand;
    }
  }

  return bestTile;
}

function runStage0(state, q, diff) {
  const team = q.team || 'enemy';
  if (!q._telegraphsResolvedThisTurn) {
    q._telegraphsResolvedThisTurn = true;
    const tgRes = CombatSystem.resolvePendingTelegraphs?.(state, team);
    if (tgRes && tgRes.resolvedCount > 0) {
      q.summary.attackCount = (q.summary.attackCount || 0) + tgRes.resolvedCount;
      q.summary.attackDamage = (q.summary.attackDamage || 0) + (tgRes.totalDamage || 0);
      return {
        type: 'telegraph_strike',
        unitId: null,
        events: tgRes.events || [],
        summaryKey: 'summary.mortar_telegraph_hit'
      };
    }
  }
  if (!diff.usesRecon && !diff.usesEw && !diff.usesHqSupport) return null;

  const cDiff = getCombatDiff(state, team);
  const maxHqPerTurn = cDiff.hqMaxActionsPerTurn || 1;
  if (
    diff.usesHqSupport &&
    (q.summary?.hqCount || 0) < maxHqPerTurn &&
    !q.hqSatelliteUsed &&
    CombatSystem.canUseHqSupport(state, team, 'hq_satellite')
  ) {
    q.hqSatelliteUsed = true;
    const coord = chooseReconCoordinates(state, team, null, 4);
    if (coord) {
      const res = CombatSystem.executeHqSupport(state, team, 'hq_satellite', coord.x, coord.y);
      if (res?.ok) {
        q.summary.hqCount += 1;
        if (q.summary.hqCount >= maxHqPerTurn) {
          q.hqSupportUsedThisTurn = true;
          q.hqStrikeUsed = true;
        }
        return {
          type: 'hq',
          supportId: 'hq_satellite',
          unitId: null,
          fromX: coord.x,
          fromY: coord.y,
          toX: coord.x,
          toY: coord.y,
          events: res.events || [],
          summaryKey: 'summary.hq_strike'
        };
      }
    }
  }

  const ownUnits = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);
  ownUnits.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (getUid(a) - getUid(b)));

  if (diff.usesRecon) {
    for (const unit of ownUnits) {
      const uid = getUid(unit);
      if (q.processedRecon.includes(uid)) continue;
      const uType = getTypeDef(unit);
      const canRecon =
        (uType?.reconRadius || 0) > 0 ||
        (uType?.rerRadius || 0) > 0 ||
        uType?.abilities?.includes('recon_drone') ||
        uType?.abilities?.includes('global_recon') ||
        uType?.abilities?.includes('sigint_scan');
      if (!canRecon) continue;
      q.processedRecon.push(uid);

      if (unit.acted || unit.ap < GAME_CONSTANTS.RECON_AP_COST) continue;
      if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

      const coord =
        uType.id === 'rer_station'
          ? { x: unit.x, y: unit.y }
          : chooseReconCoordinates(state, team, unit, uType.reconRadius || 4);
      const res = CombatSystem.executeRecon(state, unit, coord.x, coord.y);
      if (res?.ok) {
        q.summary.reconCount += 1;
        return {
          type: 'recon',
          unitId: uid,
          fromX: unit.x,
          fromY: unit.y,
          toX: coord.x,
          toY: coord.y,
          events: res.events || [],
          summaryKey: 'summary.recon_used'
        };
      }
    }
  }

  if (diff.usesEw) {
    for (const unit of ownUnits) {
      const uid = getUid(unit);
      if (q.processedEw.includes(uid)) continue;
      const uType = getTypeDef(unit);
      if (!uType || (!(uType.ewRadius > 0) && !uType.abilities?.includes('jam_drones'))) continue;
      q.processedEw.push(uid);

      if (unit.acted || unit.ap < GAME_CONSTANTS.EW_AP_COST) continue;
      if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

      const res = CombatSystem.activateEw(state, unit);
      if (res?.ok) {
        q.summary.ewCount += 1;
        return {
          type: 'ew',
          unitId: uid,
          fromX: unit.x,
          fromY: unit.y,
          toX: unit.x,
          toY: unit.y,
          events: [
            {
              type: 'ew',
              fromX: unit.x,
              fromY: unit.y,
              x: unit.x,
              y: unit.y,
              radius: res.ewZone?.radius || 4,
              spriteType: 'ew'
            }
          ],
          summaryKey: 'summary.ew_activated'
        };
      }
    }
  }

  // Defensive Smoke Countermeasure (lower threshold on Veteran / Hardcore -> immediate smoke screen for wounded/threatened squads)
  if ((diff.usesEw || diff.focusFire) && CombatSystem.canUseSmoke && CombatSystem.executeSmoke) {
    if (!Array.isArray(q.processedSmoke)) q.processedSmoke = [];
    const smokeThreshold = cDiff.smokeCounterThreshold ?? 0.35;
    const knownOpps = getKnownOpponents(state, team, true);
    if (knownOpps.length > 0) {
      for (const unit of ownUnits) {
        const uid = getUid(unit);
        if (q.processedSmoke.includes(uid)) continue;
        if (!CombatSystem.canUseSmoke(state, unit)) continue;
        q.processedSmoke.push(uid);

        const smRange = CombatSystem.getSmokeRange?.(state, unit);
        if (!smRange) continue;
        // Find most vulnerable friendly squad OR focused flanking armor (`tnk`/`apc`) within smoke range
        let protectTarget = null;
        let bestUrgency = 0;
        for (const ally of ownUnits) {
          const d = manhattanDist(unit.x, unit.y, ally.x, ally.y);
          if (d < smRange.minRange || d > smRange.maxRange) continue;
          const ratio = (ally.hp || 0) / Math.max(1, ally.maxHp || 100);
          const allyType = getTypeDef(ally);
          const isFlankingArmor = Boolean(allyType?.category === 'armor' && ally.y >= 4);
          let directShooters = 0;
          let nearEnemy = false;
          for (let ei = 0; ei < knownOpps.length; ei++) {
            const e = knownOpps[ei];
            const de = manhattanDist(ally.x, ally.y, e.x, e.y);
            if (de <= 6) nearEnemy = true;
            if (
              isFlankingArmor &&
              (e.typeId === 'tnk' || e.typeId === 'atg' || e.typeId === 'apc' || (e.typeId === 'ass' && de <= 3)) &&
              de <= (getTypeDef(e)?.range || 4) &&
              MapEngine.hasLos(state, e.x, e.y, ally.x, ally.y)
            ) {
              directShooters++;
            }
          }
          let urgency = 0;
          if (nearEnemy && ratio <= smokeThreshold + 1e-6) {
            urgency = (1.0 - ratio) * 100 + 25;
          } else if (isFlankingArmor && ((directShooters >= 2 && ratio <= 0.90) || (directShooters >= 1 && ratio <= 0.68))) {
            urgency = directShooters * 38 + (1.0 - ratio) * 85;
          }
          if (urgency > bestUrgency) {
            bestUrgency = urgency;
            protectTarget = ally;
          }
        }
        if (protectTarget) {
          const res = CombatSystem.executeSmoke(state, unit, protectTarget.x, protectTarget.y);
          if (res?.ok) {
            return {
              type: 'smoke',
              unitId: uid,
              fromX: unit.x,
              fromY: unit.y,
              toX: protectTarget.x,
              toY: protectTarget.y,
              events: res.events || [],
              summaryKey: 'summary.smoke_deployed'
            };
          }
        }
      }
    }
  }

  return null;
}

function runStage1(state, q, diff, budget = null) {
  const team = q.team || 'enemy';
  const cDiff = getCombatDiff(state, team);
  const maxHqPerTurn = cDiff.hqMaxActionsPerTurn || 1;
  const knownOpps = q._stage1Opps || (q._stage1Opps = getKnownOpponents(state, team, true));
  const ownUnits = [];
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u && u.alive && u.team === team && u.embarkedInId == null) ownUnits.push(u);
  }
  // Stage 2.23i Node 2.1: Deterministic West-to-East front-wave order (x -> y -> uid) for Phase 1 Static Contact Strikes
  ownUnits.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (getUid(a) - getUid(b)));

  if (
    diff.usesHqSupport &&
    (q.summary?.hqCount || 0) < maxHqPerTurn &&
    !q.hqStrikeUsed &&
    knownOpps.length > 0
  ) {
    if (CombatSystem.canUseHqSupport(state, team, 'hq_missile')) {
      const missileTarget = chooseHqMissileTarget(state, knownOpps, team);
      if (missileTarget) {
        q.hqStrikeUsed = true;
        const res = CombatSystem.executeHqSupport(state, team, 'hq_missile', missileTarget.x, missileTarget.y);
        if (res?.ok) {
          q.summary.hqCount += 1;
          if (q.summary.hqCount >= maxHqPerTurn) {
            q.hqSupportUsedThisTurn = true;
            q.hqSatelliteUsed = true;
          }
          return {
            type: 'hq',
            supportId: 'hq_missile',
            intercepted: Boolean(res.intercepted),
            unitId: null,
            fromX: missileTarget.x,
            fromY: missileTarget.y,
            toX: missileTarget.x,
            toY: missileTarget.y,
            events: res.events || [],
            summaryKey: 'summary.enemy_hq_missile'
          };
        }
      }
    }
    if ((q.summary?.hqCount || 0) < maxHqPerTurn && CombatSystem.canUseHqSupport(state, team, 'hq_artillery')) {
      const artyTarget = chooseHqArtilleryTarget(state, knownOpps, team);
      if (artyTarget) {
        q.hqStrikeUsed = true;
        const res = CombatSystem.executeHqSupport(state, team, 'hq_artillery', artyTarget.x, artyTarget.y);
        if (res?.ok) {
          q.summary.hqCount += 1;
          if (q.summary.hqCount >= maxHqPerTurn) {
            q.hqSupportUsedThisTurn = true;
            q.hqSatelliteUsed = true;
          }
          return {
            type: 'hq',
            supportId: 'hq_artillery',
            unitId: null,
            fromX: artyTarget.x,
            fromY: artyTarget.y,
            toX: artyTarget.x,
            toY: artyTarget.y,
            events: res.events || [],
            summaryKey: 'summary.enemy_hq_arty'
          };
        }
      }
    }
  }

  if (state.aiDifficulty !== 'easy') {
    for (const truck of ownUnits) {
      const truckUid = getUid(truck);
      if (q.processedResupply.includes(truckUid)) continue;
      const tType = getTypeDef(truck);
      if (!tType?.abilities?.includes('resupply')) continue;

      if (truck.ap < GAME_CONSTANTS.RESUPPLY_AP_COST || (truck.resupplyCharges !== undefined && truck.resupplyCharges <= 0)) {
        q.processedResupply.push(truckUid);
        continue;
      }

      const r = tType.supplyRadius || 2;
      const inRangeNeedy = ownUnits
        .map((ally) => {
          const prio = getAutoSupplyPriority(ally, truckUid);
          if (!prio) return null;
          const dist = manhattanDist(truck.x, truck.y, ally.x, ally.y);
          if (dist > r) return null;
          return { ally, prio, dist };
        })
        .filter(Boolean)
        .sort(
          (a, b) =>
            (a.prio.tier - b.prio.tier) ||
            (a.prio.subRank - b.prio.subRank) ||
            (a.dist - b.dist) ||
            (getUid(a.ally) - getUid(b.ally))
        );
      const needy = inRangeNeedy[0]?.ally || null;

      if (!needy) {
        q.processedResupply.push(truckUid);
        continue;
      }

      const res = UnitManager.resupplyUnit?.(state, truck, needy);
      q.processedResupply.push(truckUid);
      if (res?.ok) {
        q.summary.resupplyCount += 1;
        return {
          type: 'resupply',
          unitId: truckUid,
          fromX: truck.x,
          fromY: truck.y,
          toX: needy.x,
          toY: needy.y,
          events: [],
          summaryKey: 'summary.resupplied'
        };
      }
    }
  }

  if (!q._sortedShooterIds) {
    q._sortedShooterIds = [...ownUnits]
      .sort((a, b) => getFireOrderPriority(a) - getFireOrderPriority(b))
      .map((u) => getUid(u));
  }
  for (let si = 0; si < q._sortedShooterIds.length; si++) {
    const uid = q._sortedShooterIds[si];
    if (q.processedFire.includes(uid)) continue;
    q.processedFire.push(uid);
    let unit = null;
    for (let oi = 0; oi < ownUnits.length; oi++) {
      if (getUid(ownUnits[oi]) === uid) {
        unit = ownUnits[oi];
        break;
      }
    }
    if (!unit || !unit.alive) continue;

    const uType = getTypeDef(unit);
    if (!uType || uType.damage <= 0 || uType.range <= 0) continue;
    if (unit.acted || unit.ap < GAME_CONSTANTS.ATTACK_AP_COST) continue;
    if (unit.ammo !== null && unit.ammo !== undefined && unit.ammo <= 0) continue;
    if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

    // Fast Manhattan pre-check: skip getValidAttackTargets when no known opponent is within max range + 2!
    const approxMaxR = (uType.range || 3) + 2;
    let anyInRange = approxMaxR >= 50;
    if (!anyInRange) {
      for (let ki = 0; ki < knownOpps.length; ki++) {
        const opp = knownOpps[ki];
        if (opp && opp.alive && Math.abs(opp.x - unit.x) + Math.abs(opp.y - unit.y) <= approxMaxR) {
          anyInRange = true;
          break;
        }
      }
    }
    if (!anyInRange) continue;

    const targetItem = findBestFireTarget(state, team, unit, diff, ownUnits);
    if (!targetItem) {
      if (budget && --budget.remaining <= 0) {
        budget.yielded = true;
        return null;
      }
      continue;
    }

    const launchX = unit.x;
    const launchY = unit.y;
    if (isBakhmutTacticalV2(state) && team === 'enemy' && unit.typeId === 'mor') {
      const tgSet = CombatSystem.scheduleMortarTelegraph(state, unit, targetItem.x, targetItem.y);
      if (tgSet?.ok) {
        q.processedMove.push(uid);
        return {
          type: 'mortar_telegraph',
          unitId: uid,
          fromX: launchX,
          fromY: launchY,
          toX: targetItem.x,
          toY: targetItem.y,
          events: tgSet.events || [],
          summaryKey: 'summary.mortar_telegraph_set'
        };
      }
    }
    const res = CombatSystem.resolveAttack(state, unit, targetItem.x, targetItem.y);
    if (res?.ok) {
      q.summary.attackCount += 1;
      q.summary.attackDamage += res.damageDealt || 0;

      // Step 2 Shoot-and-Scoot: immediately after firing, enemy MLRS (`mrl`) relocates 1-2 passable road tiles,
      // leaving its counter-battery signature (`cbSignatures`) pinned on the old launch tile!
      let scootedTo = null;
      let scootOwEvents = [];
      if (unit.typeId === 'mrl' && unit.alive && unit.status !== 'immobilized') {
        const savedAp = unit.ap;
        unit.ap = Math.max(unit.ap || 0, 2);
        const reach = MapEngine.getReachableTiles?.(state, unit, { includePath: false }) || [];
        const scootCandidates = reach.filter((r) => {
          const d = manhattanDist(launchX, launchY, r.x, r.y);
          if (d < 1 || d > 2) return false;
          const tl = getTile(state, r.x, r.y);
          if (!tl || (tl.mineOwner && tl.mineOwner !== team && tl.mineDetectedBy?.includes(team))) return false;
          return true;
        });
        if (scootCandidates.length > 0) {
          const oppFocal = getSuspectedOpponentFocalPoint(state, team);
          scootCandidates.sort((a, b) => {
            const ta = getTile(state, a.x, a.y);
            const tb = getTile(state, b.x, b.y);
            const roadA = ta?.type === 'road' ? 1 : 0;
            const roadB = tb?.type === 'road' ? 1 : 0;
            if (roadB !== roadA) return roadB - roadA;
            const dA = manhattanDist(a.x, a.y, oppFocal.x, oppFocal.y);
            const dB = manhattanDist(b.x, b.y, oppFocal.x, oppFocal.y);
            if (dB !== dA) return dB - dA;
            return manhattanDist(launchX, launchY, b.x, b.y) - manhattanDist(launchX, launchY, a.x, a.y);
          });
          const bestScoot = scootCandidates[0];
          const scootPath = MapEngine.reconstructPathFromReachable?.(reach, bestScoot.key) || null;
          const mvRes = UnitManager.moveUnit?.(state, unit, bestScoot.x, bestScoot.y, scootPath);
          if (mvRes?.ok) {
            scootedTo = { x: unit.x, y: unit.y };
            if (Array.isArray(mvRes.overwatchEvents) && mvRes.overwatchEvents.length > 0) {
              scootOwEvents = mvRes.overwatchEvents;
            }
            if (state.stats) state.stats.mlrsScoots = (state.stats.mlrsScoots || 0) + 1;
            q.processedMove.push(uid);
          } else {
            unit.ap = savedAp;
          }
        } else {
          unit.ap = savedAp;
        }
      }

      return {
        type: 'fire',
        unitId: uid,
        fromX: launchX,
        fromY: launchY,
        toX: targetItem.x,
        toY: targetItem.y,
        scootedTo,
        overwatchEvents: scootOwEvents,
        events: res.events || [],
        summaryKey: 'summary.attacked'
      };
    }
  }

  return null;
}

function runStage2(state, q, diff, budget = null) {
  const team = q.team || 'enemy';
  const ownUnits = [];
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (u && u.alive && u.team === team && u.embarkedInId == null) ownUnits.push(u);
  }
  // Stage 2.23i Node 2.1: Deterministic West-to-East front-wave order (x -> y -> uid) for Phase 2 Maneuver
  ownUnits.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (getUid(a) - getUid(b)));
  let knownOpps = q._stage2Opps || null;
  let threatMap = state.aiDifficulty === 'easy' ? null : (q._threatMap || null);
  if (state.aiDifficulty !== 'easy' && !threatMap) {
    threatMap = q._threatMap = MapEngine.computeThreatMap?.(state, team) || null;
    if (budget) {
      budget.yielded = true;
      return null;
    }
  }

  for (const unit of ownUnits) {
    const uid = getUid(unit);
    if (q.processedMove.includes(uid)) continue;
    q.processedMove.push(uid);

    const uType = getTypeDef(unit);
    if (!uType || uType.staticObj || uType.oneShot || unit.embarkedInId != null) continue;
    if (unit.moved || unit.ap <= 0 || unit.status === 'immobilized') continue;

    // Fast skip for backline anchors already holding a safe (>=4) position after firing
    if (unit.acted && (uType.id === 'mor' || uType.id === 'fpv' || uType.id === 'fpv_fiber')) {
      const oppTeam2 = getOppTeam(team);
      let safe4 = true;
      for (let oi = 0; oi < state.units.length; oi++) {
        const ou = state.units[oi];
        if (ou && ou.alive && ou.team === oppTeam2 && ou.embarkedInId == null && Math.abs(ou.x - unit.x) + Math.abs(ou.y - unit.y) < 4) {
          safe4 = false;
          break;
        }
      }
      if (safe4) continue;
    }

    const reachable = MapEngine.getReachableTiles?.(state, unit, { includePath: false }) || [];
    if (!reachable.length) {
      if (budget && --budget.remaining <= 0) {
        budget.yielded = true;
        return null;
      }
      continue;
    }

    if (!knownOpps) {
      knownOpps = q._stage2Opps = getKnownOpponents(state, team, true);
    }

    const dest = chooseMoveDestination(state, team, unit, reachable, diff, threatMap, knownOpps, ownUnits);
    if (!dest || (dest.x === unit.x && dest.y === unit.y)) {
      if (isBakhmutTacticalV2(state) && team === 'enemy' && !unit.acted) {
        const holdTile = getTile(state, unit.x, unit.y);
        const holdCover = holdTile && (holdTile.type === 'building' || holdTile.type === 'ruins' || holdTile.type === 'bunker' || holdTile.type === 'trench');
        if ((uType.id === 'ass' || uType.id === 'inf') && holdCover) {
          unit.entrenched = true;
          unit.ambushPosture = true;
          UnitManager.syncUnitTacticalStatuses?.(state);
        } else if (uType.category === 'armor') {
          unit.facingYaw = computeOptimalArmorFacingYaw(state, unit, knownOpps);
          unit.entrenched = true;
          unit.ambushPosture = true;
          UnitManager.syncUnitTacticalStatuses?.(state);
        }
      }
      if (budget && --budget.remaining <= 0) {
        budget.yielded = true;
        return null;
      }
      continue;
    }

    const fromX = unit.x;
    const fromY = unit.y;
    const destPath = dest.path || MapEngine.reconstructPathFromReachable?.(reachable, dest.key) || null;
    const moveRes = UnitManager.moveUnit?.(state, unit, dest.x, dest.y, destPath);
    if (moveRes?.ok) {
      if (isBakhmutTacticalV2(state) && team === 'enemy' && unit.alive && !unit.acted) {
        const endTile = getTile(state, unit.x, unit.y);
        const endCover = endTile && (endTile.type === 'building' || endTile.type === 'ruins' || endTile.type === 'bunker' || endTile.type === 'trench');
        if ((uType.id === 'ass' || uType.id === 'inf') && endCover) {
          unit.entrenched = true;
          unit.ambushPosture = true;
          UnitManager.syncUnitTacticalStatuses?.(state);
        } else if (uType.category === 'armor') {
          unit.facingYaw = computeOptimalArmorFacingYaw(state, unit, knownOpps);
          unit.entrenched = true;
          unit.ambushPosture = true;
          UnitManager.syncUnitTacticalStatuses?.(state);
        }
      }
      q._stage2Opps = null;
      q.summary.moveCount += 1;
      const events = [];
      if (moveRes.mineTriggered) {
        events.push({ type: 'explosion', x: unit.x, y: unit.y, scale: 1 });
      }
      CombatSystem.checkVictory(state);
      return {
        type: 'move',
        unitId: uid,
        fromX,
        fromY,
        toX: unit.x,
        toY: unit.y,
        overwatchTriggered: Boolean(moveRes.overwatchTriggered),
        overwatchDamage: moveRes.overwatchDamage || 0,
        overwatchEvents: Array.isArray(moveRes.overwatchEvents) ? moveRes.overwatchEvents : [],
        events,
        summaryKey: 'summary.moved'
      };
    }
  }

  return null;
}

function runStage2bFire(state, q, diff, budget = null) {
  const team = q.team || 'enemy';
  const ownUnits = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);
  ownUnits.sort((a, b) => (a.x - b.x) || (a.y - b.y) || (getUid(a) - getUid(b)));
  const knownOpps = getKnownOpponents(state, team, true);
  if (knownOpps.length === 0) return null;

  if (!Array.isArray(q.processedPostMoveFire)) q.processedPostMoveFire = [];
  for (const unit of ownUnits) {
    const uid = getUid(unit);
    if (q.processedPostMoveFire.includes(uid)) continue;
    q.processedPostMoveFire.push(uid);

    if (!unit.alive || unit.acted || unit.ap < GAME_CONSTANTS.ATTACK_AP_COST) continue;
    const uType = getTypeDef(unit);
    if (!uType || uType.damage <= 0 || uType.range <= 0) continue;
    if (unit.ammo !== null && unit.ammo !== undefined && unit.ammo <= 0) continue;
    if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

    const approxMaxR = (uType.range || 3) + 2;
    let anyInRange = approxMaxR >= 50;
    if (!anyInRange) {
      for (let ki = 0; ki < knownOpps.length; ki++) {
        const opp = knownOpps[ki];
        if (opp && opp.alive && Math.abs(opp.x - unit.x) + Math.abs(opp.y - unit.y) <= approxMaxR) {
          anyInRange = true;
          break;
        }
      }
    }
    if (!anyInRange) continue;

    const targetItem = findBestFireTarget(state, team, unit, diff, ownUnits);
    if (!targetItem) {
      if (budget && --budget.remaining <= 0) {
        budget.yielded = true;
        return null;
      }
      continue;
    }

    const launchX = unit.x;
    const launchY = unit.y;
    if (isBakhmutTacticalV2(state) && team === 'enemy' && unit.typeId === 'mor') {
      const tgSet = CombatSystem.scheduleMortarTelegraph(state, unit, targetItem.x, targetItem.y);
      if (tgSet?.ok) {
        q.processedMove.push(uid);
        return {
          type: 'mortar_telegraph',
          unitId: uid,
          fromX: launchX,
          fromY: launchY,
          toX: targetItem.x,
          toY: targetItem.y,
          events: tgSet.events || [],
          summaryKey: 'summary.mortar_telegraph_set'
        };
      }
    }
    const res = CombatSystem.resolveAttack(state, unit, targetItem.x, targetItem.y);
    if (res?.ok) {
      q.summary.attackCount += 1;
      q.summary.attackDamage += res.damageDealt || 0;
      return {
        type: 'fire',
        unitId: uid,
        fromX: launchX,
        fromY: launchY,
        toX: targetItem.x,
        toY: targetItem.y,
        events: res.events || [],
        summaryKey: 'summary.attacked'
      };
    }
  }

  return null;
}

function runStage3(state, q, diff) {
  if (!diff.buildsFortifications) return null;
  const team = q.team || 'enemy';
  const oppTeam = getOppTeam(team);

  const engUnits = [];
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (!u || !u.alive || u.team !== team || u.embarkedInId != null || u.ap < 1) continue;
    const uid = getUid(u);
    if (q.processedEng.includes(uid)) continue;
    const ab = getTypeDef(u)?.abilities;
    if (!ab || ab.length === 0) continue;
    if (ab.includes('build_trench') || ab.includes('build_bunker') || ab.includes('lay_mine') || ab.includes('clear_mine')) {
      engUnits.push(u);
    }
  }
  if (engUnits.length === 0) return null;
  const knownOpps = getKnownOpponents(state, team, true);
  const focal = getSuspectedOpponentFocalPoint(state, team);

  for (const unit of engUnits) {
    const uid = getUid(unit);
    q.processedEng.push(uid);
    const uType = getTypeDef(unit);
    const ab = uType?.abilities || [];

    const discount = Array.isArray(unit.traits) && unit.traits.includes('sapper_expert') ? 1 : 0;

    // 1. Disarm adjacent enemy mines or repair adjacent immobilized friendly armor
    if (ab.includes('clear_mine')) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = unit.x + dx;
        const ny = unit.y + dy;
        const tile = getTile(state, nx, ny);
        if (tile?.type === 'minefield' && tile.mineOwner === oppTeam && unit.ap >= Math.max(1, GAME_CONSTANTS.DISARM_MINE_AP_COST - discount)) {
          const res = UnitManager.executeEngineerAction?.(state, unit, nx, ny, 'engineer_disarm');
          if (res?.ok) {
            return {
              type: 'engineer',
              unitId: uid,
              fromX: unit.x,
              fromY: unit.y,
              toX: nx,
              toY: ny,
              events: [],
              summaryKey: 'summary.built_trenches'
            };
          }
        }
        const adjAlly = getUnitAt(state, nx, ny);
        if (adjAlly && adjAlly.team === team && adjAlly.status === 'immobilized' && unit.ap >= Math.max(1, 2 - discount)) {
          const res = UnitManager.executeEngineerAction?.(state, unit, nx, ny, 'repair');
          if (res?.ok) {
            return {
              type: 'engineer',
              unitId: uid,
              fromX: unit.x,
              fromY: unit.y,
              toX: nx,
              toY: ny,
              events: [],
              summaryKey: 'summary.resupplied'
            };
          }
        }
      }
    }

    // 2. Lay mines on chokepoints / approaches toward opponent on Hard
    if (diff.focusFire && ab.includes('lay_mine') && unit.ap >= Math.max(1, GAME_CONSTANTS.LAY_MINE_AP_COST - discount)) {
      let bestMineTile = null;
      let bestMineScore = -Infinity;
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = unit.x + dx;
        const ny = unit.y + dy;
        const tile = getTile(state, nx, ny);
        if (!tile || (tile.type !== 'grass' && tile.type !== 'crater' && tile.type !== 'road') || getUnitAt(state, nx, ny)) continue;
        const dPlayer = manhattanDist(nx, ny, focal.x, focal.y);
        let s = -dPlayer + (tile.type === 'road' ? 15 : 0);
        for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const adj = getTile(state, nx + ax, ny + ay);
          if (adj && TERRAIN[adj.type]?.isRoad) s += 6;
        }
        if (s > bestMineScore) {
          bestMineScore = s;
          bestMineTile = { x: nx, y: ny };
        }
      }
      if (bestMineTile) {
        const res = UnitManager.executeEngineerAction?.(state, unit, bestMineTile.x, bestMineTile.y, 'engineer_mine');
        if (res?.ok) {
          q.summary.mineCount += 1;
          return {
            type: 'engineer',
            unitId: uid,
            fromX: unit.x,
            fromY: unit.y,
            toX: bestMineTile.x,
            toY: bestMineTile.y,
            events: [],
            summaryKey: 'summary.laid_mines'
          };
        }
      }
    }

    // 3. Dig trench or bunker on open contested ground
    const curTile = getTile(state, unit.x, unit.y);
    const nearFront =
      knownOpps.length === 0 ||
      knownOpps.some((p) => manhattanDist(unit.x, unit.y, p.x, p.y) <= 8);

    if (nearFront && curTile && (curTile.type === 'grass' || curTile.type === 'crater')) {
      const mode = diff.focusFire && ab.includes('build_bunker') ? 'engineer_bunker' : ab.includes('build_trench') ? 'engineer_trench' : null;
      const apNeed = Math.max(
        1,
        (mode === 'engineer_bunker' ? GAME_CONSTANTS.BUILD_BUNKER_AP_COST : GAME_CONSTANTS.BUILD_TRENCH_AP_COST) - discount
      );
      if (mode && unit.ap >= apNeed) {
        const res = UnitManager.executeEngineerAction?.(state, unit, unit.x, unit.y, mode);
        if (res?.ok) {
          q.summary.trenchCount += 1;
          return {
            type: 'engineer',
            unitId: uid,
            fromX: unit.x,
            fromY: unit.y,
            toX: unit.x,
            toY: unit.y,
            events: [],
            summaryKey: 'summary.built_trenches'
          };
        }
      }
    }
  }

  return null;
}

function flushAiTurnSummary(state, q) {
  const s = q.summary;
  const team = q.team || 'enemy';
  let wrote = false;
  if (s.reconCount > 0) {
    addSummaryEvent(state, 'summary.recon_used', { count: s.reconCount }, team);
    wrote = true;
  }
  if (s.ewCount > 0) {
    addSummaryEvent(state, 'summary.ew_activated', { count: s.ewCount }, team);
    wrote = true;
  }
  if (s.attackCount > 0) {
    addSummaryEvent(state, 'summary.attacked', { count: s.attackCount, damage: s.attackDamage }, team);
    wrote = true;
  }
  if (s.moveCount > 0) {
    addSummaryEvent(state, 'summary.moved', { count: s.moveCount }, team);
    wrote = true;
  }
  if (s.trenchCount > 0) {
    addSummaryEvent(state, 'summary.built_trenches', { count: s.trenchCount }, team);
    wrote = true;
  }
  if (s.mineCount > 0) {
    addSummaryEvent(state, 'summary.laid_mines', { count: s.mineCount }, team);
    wrote = true;
  }
  if (s.resupplyCount > 0) {
    addSummaryEvent(state, 'summary.resupplied', { count: s.resupplyCount }, team);
    wrote = true;
  }
  if (!wrote && s.hqCount === 0) {
    addSummaryEvent(state, 'summary.no_actions', {}, team);
  }
}

/**
 * Execute ONE discrete AI tactical step for smooth camera & animation playback.
 * @param {object} state
 * @param {'enemy'|'player'|null} [teamOverride=null]
 * @returns {{ done: boolean, action: object|null }}
 */
export function executeNextAiAction(state, teamOverride = null, opts = null) {
  if (!state || state.over) {
    return { done: true, action: null, yielded: false };
  }
  const targetTeam = teamOverride || state.aiQueue?.team || 'enemy';
  if (!state.aiQueue || state.aiQueue.turn !== state.turn || state.aiQueue.team !== targetTeam) {
    resetAiQueue(state, targetTeam);
  }

  const q = state.aiQueue;
  if (q.done || q.stepCount >= 180) {
    q.done = true;
    return { done: true, action: null, yielded: false };
  }

  const diff = getDifficultyProfile(state, targetTeam);
  const stageHandlers = [runStage0, runStage1, runStage2, runStage2bFire, runStage3];
  const maxPerTick = opts && Number.isFinite(opts.maxUnitsPerTick) && opts.maxUnitsPerTick > 0
    ? opts.maxUnitsPerTick
    : null;

  while (q.stage <= 4) {
    state.phase = q.stage === 3 ? 1 : (q.stage === 4 ? 3 : q.stage);
    const budget = maxPerTick ? { remaining: maxPerTick, yielded: false } : null;
    const action = stageHandlers[q.stage](state, q, diff, budget);
    if (action) {
      if (action.aiPhase == null) {
        action.aiPhase = q.stage <= 1 ? 1 : 2;
      }
      q.stepCount += 1;
      CombatSystem.checkVictory(state);
      return { done: false, action, yielded: false };
    }
    if (budget?.yielded) {
      // Yield back to browser rAF between heavy unit evaluations without advancing stage!
      return { done: false, action: null, yielded: true };
    }
    q.stage += 1;
  }

  q.done = true;
  flushAiTurnSummary(state, q);
  CombatSystem.checkVictory(state);
  return { done: true, action: null, yielded: false };
}

/**
 * Execute the entire AI turn synchronously until completion (for headless server / tests).
 * @param {object} state
 * @param {'enemy'|'player'} [team='enemy']
 * @returns {{ ok: boolean, actions: Array, summary: object }}
 */
export function runAiTurnSync(state, team = 'enemy') {
  if (!state || state.over) {
    return { ok: false, actions: [], summary: null };
  }

  if (state.activeTeam !== team) {
    state.activeTeam = team;
    UnitManager.startTeamTurn?.(state, team);
    CombatSystem.checkVictory(state);
    if (state.over) {
      return { ok: true, actions: [], summary: null };
    }
  }
  resetAiQueue(state, team);

  const actions = [];
  let guard = 0;
  while (guard++ < 200 && !state.over) {
    const step = executeNextAiAction(state, team);
    if (!step || step.done) break;
    if (step.action) actions.push(step.action);
  }

  return {
    ok: true,
    actions,
    summary: state.aiQueue ? { ...state.aiQueue.summary } : null
  };
}

const COACH_REAR_TYPES = new Set([
  'supply_truck',
  'mor',
  'fpv',
  'fpv_fiber',
  'ew',
  'rer_station',
  'mrl',
  'bmb',
  'rec'
]);
const COACH_STRIKE_SUPPORT_TYPES = new Set(['fpv', 'fpv_fiber', 'mor', 'mrl', 'bmb', 'atg']);
const COACH_INFANTRY_TYPES = new Set(['inf', 'ass', 'par']);
const COACH_ARMOR_MOBILE_TYPES = new Set(['tnk', 'apc', 'hel', 'tec', 'usv']);

function coachTileExposed(state, x, y, threatMap, visibleEnemies = null) {
  if (threatMap?.[y]?.[x] > 0) return true;
  const enemies =
    visibleEnemies ||
    getAliveUnits(state, 'enemy').filter(
      (e) =>
        e.embarkedInId == null &&
        (e.spotted || (state.fog?.player?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true))
    );
  for (const e of enemies) {
    const eDef = getTypeDef(e);
    if (!eDef || eDef.damage <= 0) continue;
    const dist = manhattanDist(e.x, e.y, x, y);
    const dangerR = Math.max(4, (eDef.range || 3) + 2);
    if (dist <= dangerR && (eDef.aoe > 0 || eDef.id === 'fpv' || eDef.id === 'fpv_fiber' || eDef.category === 'drone' || eDef.abilities?.includes('drone') || MapEngine.hasLos(state, e.x, e.y, x, y))) {
      return true;
    }
  }
  return false;
}

function coachHasCoverShield(state, x, y) {
  for (const [dx, dy] of [[0, -1], [-1, -1], [1, -1], [-1, 0], [1, 0]]) {
    const nb = getTile(state, x + dx, y + dy);
    if (nb && (nb.type === 'urban_block' || nb.type === 'building' || nb.type === 'forest')) {
      return true;
    }
  }
  return false;
}

/**
 * Strict resupply need gate: NEVER suggest resupplying healthy units with ammo >= 2 and battery >= 3.
 */
function coachIsDepletedForResupply(ally) {
  if (!ally || !ally.alive) return false;
  if (ally.hasWounded) return true;
  if (ally.status === 'immobilized' || ally.status === 'exhausted') return true;
  if (ally.maxAmmo != null && ally.ammo != null && ally.ammo < ally.maxAmmo && ally.ammo <= 1) return true;
  if (ally.maxBattery != null && ally.battery != null && ally.battery < ally.maxBattery && ally.battery <= 2) return true;
  return false;
}

function coachIsInEnemyEwDome(state, x, y) {
  for (const z of state.ewZones || []) {
    if (!z || z.active === false || z.team !== 'enemy') continue;
    if (manhattanDist(z.x, z.y, x, y) <= (z.radius || 4)) return true;
  }
  return false;
}

function coachTileThreatInfo(state, x, y, unit, threatMap, visibleEnemies) {
  const tile = getTile(state, x, y);
  const cover = TERRAIN[tile?.type]?.cover || 0;
  const inThreatMap = (threatMap?.[y]?.[x] || 0) > 0;
  let shooterCount = 0;
  let directShooterCount = 0;
  let totalExpectedDmg = 0;
  let heavyThreat = false;

  const uDef = getTypeDef(unit);
  for (const e of visibleEnemies) {
    const eDef = getTypeDef(e);
    if (!eDef || eDef.damage <= 0 || eDef.range <= 0) continue;
    if (e.ammo != null && e.ammo <= 0) continue;
    if (e.battery != null && e.battery <= 0) continue;
    const dist = manhattanDist(e.x, e.y, x, y);
    const { minRange, maxRange } = CombatSystem.getEffectiveAttackRange(state, e);
    if (dist < minRange || dist > maxRange) continue;
    const bypassLos =
      eDef.id === 'fpv' ||
      eDef.id === 'fpv_fiber' ||
      eDef.category === 'drone' ||
      eDef.abilities?.includes('drone') ||
      eDef.category === 'artillery' ||
      eDef.warhead === 'he_area' ||
      eDef.warhead === 'top_attack';
    if (!bypassLos && !MapEngine.hasLos(state, e.x, e.y, x, y)) continue;

    shooterCount += 1;
    if (!bypassLos) directShooterCount += 1;
    const wh = WARHEADS[eDef.warhead] || WARHEADS.small_arms;
    const typeMult = uDef?.armor > 0 ? (wh.armorMult ?? 1) : (wh.infantryMult ?? 1);
    const effCover = Math.max(0, cover * (1 - (wh.coverBypassRatio || 0)));
    const estDmg = Math.max(4, Math.round(eDef.damage * typeMult * (1 - effCover)));
    totalExpectedDmg += estDmg;
    if (eDef.damage >= 50 || e.typeId === 'tnk' || e.typeId === 'apc' || e.typeId === 'mrl') {
      heavyThreat = true;
    }
  }

  const isCover = cover >= 0.25;
  const isStrongCover = cover >= 0.4;
  const hp = unit?.hp || 60;
  const isCrossfire = shooterCount >= 2 || totalExpectedDmg >= hp * 0.45;
  const isDirectExposedOpen = !isCover && directShooterCount >= 1;
  const isExposedOpen = !isCover && (inThreatMap || shooterCount >= 1);

  return {
    cover,
    inThreatMap,
    shooterCount,
    directShooterCount,
    totalExpectedDmg,
    heavyThreat,
    isCover,
    isStrongCover,
    isCrossfire,
    isDirectExposedOpen,
    isExposedOpen
  };
}

function coachGetEnemyRearCenter(state) {
  return { x: Math.floor(state.width * 0.5), y: 1 };
}

/**
 * Fast unweighted grid BFS from (goalX, goalY) respecting terrain passability (water / urban_block)
 * so units cleanly navigate around urban walls and river bends to reach bridges & enemy HQ!
 */
function coachBuildWalkDistMap(state, goalX, goalY, chassis = 'foot') {
  const w = state.width;
  const h = state.height;
  const dist = Array.from({ length: h }, () => new Int16Array(w).fill(9999));
  if (!isInBounds(state, goalX, goalY)) return dist;

  const isAir = chassis === 'air_low' || chassis === 'air_high';
  const isNaval = chassis === 'naval';
  const isVeh = chassis === 'wheeled' || chassis === 'tracked';
  const frozen = state.weather === 'winter_frost';

  const canEnter = (x, y) => {
    const t = state.grid?.[y]?.[x];
    if (!t) return false;
    if (isAir) return true;
    const td = TERRAIN[t.type];
    if (!td) return false;
    if (isNaval) return Boolean(td.navalPassable || t.type === 'water' || t.type === 'bridge');
    if (t.type === 'water' && !frozen) return false;
    if (t.type === 'urban_block') return false;
    if (isVeh && !td.vehiclePassable) {
      if (chassis === 'tracked' && (t.type === 'ruins' || t.type === 'crater')) return true;
      return false;
    }
    return Boolean(td.footPassable || td.vehiclePassable);
  };

  const qx = new Int16Array(w * h);
  const qy = new Int16Array(w * h);
  let head = 0;
  let tail = 0;

  // Seed goal tile (for naval units with land goals, seed closest water/bridge tiles so USVs navigate river bends cleanly!)
  if (isNaval && !canEnter(goalX, goalY)) {
    let bestD = 999;
    const seeds = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!canEnter(x, y)) continue;
        const d = manhattanDist(x, y, goalX, goalY);
        if (d < bestD) {
          bestD = d;
          seeds.length = 0;
          seeds.push([x, y]);
        } else if (d === bestD) {
          seeds.push([x, y]);
        }
      }
    }
    for (const [sx, sy] of seeds) {
      dist[sy][sx] = 0;
      qx[tail] = sx;
      qy[tail] = sy;
      tail++;
    }
  } else {
    dist[goalY][goalX] = 0;
    qx[tail] = goalX;
    qy[tail] = goalY;
    tail++;
  }

  const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  while (head < tail) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    const nd = dist[cy][cx] + 1;
    for (let i = 0; i < 4; i++) {
      const nx = cx + dirs[i][0];
      const ny = cy + dirs[i][1];
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      if (dist[ny][nx] <= nd) continue;
      if (!canEnter(nx, ny)) continue;
      dist[ny][nx] = nd;
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }
  return dist;
}

function coachPickBestReconTile(state, radius = 4, avoidEnemyEw = true) {
  const w = state.width;
  const h = state.height;
  const fog = state.fog?.player;
  const contacts = (state.intelContacts || []).filter((c) => c && c.team === 'player');
  const enemyRear = coachGetEnemyRearCenter(state);
  const centerX = enemyRear.x;
  const targetBandY = state.turn === 1 ? Math.max(2, Math.floor(h * 0.30)) : 1;

  let best = null;
  let bestScore = -1e9;

  for (let y = 0; y < Math.max(2, h - 1); y++) {
    for (let x = 0; x < w; x++) {
      if (avoidEnemyEw && coachIsInEnemyEwDome(state, x, y)) continue;
      let fogCount = 0;
      let rearFogCount = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > radius) continue;
          const ny = y + dy;
          const nx = x + dx;
          if (ny < 0 || ny >= h || nx < 0 || nx >= w) continue;
          if (fog?.[ny]?.[nx] === 1) {
            fogCount++;
            if (ny <= Math.ceil(h * 0.45)) rearFogCount++;
          }
        }
      }
      const hitsHub =
        Boolean(fog?.[enemyRear.y]?.[enemyRear.x] === 1 && manhattanDist(x, y, enemyRear.x, enemyRear.y) <= radius);
      const hitsContact = contacts.some((c) => manhattanDist(x, y, c.x, c.y) <= Math.max(2, radius - 1));
      if (fogCount < 2 && !hitsHub && !hitsContact) continue;

      let sc = fogCount * 3.5 + rearFogCount * 3.5;
      sc -= Math.abs(y - targetBandY) * 6.0;
      sc -= Math.abs(x - centerX) * (state.turn === 1 ? 5.5 : 4.0);

      if (hitsContact) sc += 155;
      if (hitsHub) sc += state.turn >= 2 ? 185 : 45;

      if (sc > bestScore) {
        bestScore = sc;
        best = { x, y, fogCount, hitsHub, hitsContact, score: sc };
      }
    }
  }
  return best;
}

function coachGetObjectiveAnchor(state, visibleEnemies, enemyHqVisible) {
  if (enemyHqVisible) {
    return { x: enemyHqVisible.x, y: enemyHqVisible.y, kind: 'hq', unit: enemyHqVisible };
  }

  if (visibleEnemies.length > 0) {
    let bestE = visibleEnemies[0];
    let bestVal = -1e9;
    for (const e of visibleEnemies) {
      const eDef = getTypeDef(e);
      let v = (eDef?.cost || 2) * 14 + (e.maxHp - e.hp) * 0.3;
      if (e.typeId === 'ew' || e.typeId === 'rer_station') v += 45;
      if (e.typeId === 'mrl' || e.typeId === 'tnk' || e.typeId === 'mor') v += 35;
      if (e.typeId === 'hq_bunker') v += 80;
      if (v > bestVal) {
        bestVal = v;
        bestE = e;
      }
    }
    return { x: bestE.x, y: bestE.y, kind: 'enemy', unit: bestE };
  }

  const contacts = (state.intelContacts || []).filter((c) => c && c.team === 'player');
  if (contacts.length > 0) {
    const pri = contacts.find((c) => c.kind === 'intel_hq') || contacts[0];
    return { x: pri.x, y: pri.y, kind: 'intel', unit: null };
  }

  const fog = state.fog?.player;
  const enemyRear = coachGetEnemyRearCenter(state);
  if (fog?.[enemyRear.y]?.[enemyRear.x] === 1) {
    return { x: enemyRear.x, y: enemyRear.y, kind: 'enemy_rear', unit: null };
  }

  // Hunt down remaining fogged tiles in the northern 80% so we NEVER stall when enemy rear is empty
  let bestFog = null;
  let bestFogSc = -1e9;
  for (let y = 0; y < Math.max(1, state.height - 1); y++) {
    for (let x = 0; x < state.width; x++) {
      if (fog?.[y]?.[x] !== 1) continue;
      const sc = (state.height - y) * 3 - Math.abs(x - enemyRear.x);
      if (sc > bestFogSc) {
        bestFogSc = sc;
        bestFog = { x, y, kind: 'fog_hunt', unit: null };
      }
    }
  }
  if (bestFog) return bestFog;

  return {
    x: enemyRear.x,
    y: enemyRear.y,
    kind: 'enemy_rear',
    unit: null
  };
}

function coachPickHqArtilleryTarget(state, visibleEnemies, playerHq = null) {
  if (!visibleEnemies.length) return null;
  const fog = state.fog?.player;
  const def = HQ_SUPPORT.hq_artillery;
  if (!def) return null;

  const candidates = new Map();
  for (const e of visibleEnemies) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = e.x + dx;
        const ty = e.y + dy;
        if (!isInBounds(state, tx, ty)) continue;
        // STRICT LIVE SPOTTER RULE: at least 1 tile in 3x3 zone must be observed by Recon UAV or friendly troops!
        if (!CombatSystem.hasLiveSpotterForZone(state, 'player', tx, ty, def.radius ?? 1)) continue;
        candidates.set(`${tx},${ty}`, { x: tx, y: ty });
      }
    }
  }

  let best = null;
  for (const c of candidates.values()) {
    let sc = 0;
    let hits = 0;
    let hitsBuilding = false;
    let hitsHqThreat = false;
    let primaryTarget = null;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = c.x + dx;
        const ny = c.y + dy;
        const u = getUnitAt(state, nx, ny);
        if (!u || !u.alive) continue;
        const tile = getTile(state, nx, ny);
        if (u.team === 'player') {
          if (tile?.type === 'building' || tile?.type === 'bunker') sc -= 35;
          continue;
        }
        const vis = u.spotted || (fog?.[ny]?.[nx] === 0 && u.concealedFor?.player !== true);
        if (!vis) continue;
        hits++;
        const uDef = getTypeDef(u);
        // Primary value of rebalanced HQ Artillery: suppression/concussion (-2 AP) + demolishing 60% buildings into ruins!
        sc += (uDef?.cost || 2) * 10 + (u.status !== 'concussed' && !uDef?.staticObj ? 26 : 0);
        if (playerHq && manhattanDist(u.x, u.y, playerHq.x, playerHq.y) <= 4) {
          sc += uDef?.category === 'infantry' ? 160 : 95;
          hitsHqThreat = true;
        }
        if (u.typeId === 'mrl' || u.typeId === 'tnk' || u.typeId === 'ew' || u.typeId === 'mor') sc += 32;
        if (tile?.type === 'building' || tile?.type === 'bunker') {
          sc += 65;
          hitsBuilding = true;
        }
        if (!primaryTarget || (uDef?.cost || 0) > (getTypeDef(primaryTarget)?.cost || 0)) {
          primaryTarget = u;
        }
      }
    }
    if (hits >= 2) sc += (hits - 1) * 65;
    if ((hits >= 2 || hitsBuilding || hitsHqThreat) && (!best || sc > best.score)) {
      best = { x: c.x, y: c.y, score: sc, hits, primaryTarget };
    }
  }
  return best && best.score >= 65 ? best : null;
}

function coachPickHqMissileTarget(state, visibleEnemies, enemyHqVisible, hqEscortAlive, playerHq = null) {
  const fog = state.fog?.player;
  let best = null;
  for (const e of visibleEnemies) {
    const directSpotted = fog?.[e.y]?.[e.x] === 0 || Boolean(e.spotted);
    if (!directSpotted) continue;
    // HONEST AIR DEFENSE CHECK: NEVER waste our 1 cruise missile into 90% mobile AD/EW interception!
    const shielded = CombatSystem.hasAirDefenseCover(state, e.x, e.y, 'enemy', getUid(e));
    if (shielded) continue;

    const eDef = getTypeDef(e);
    let sc = (eDef?.cost || 2) * 18;
    let whyKey = 'coach.why_hq_missile';

    if (playerHq && manhattanDist(e.x, e.y, playerHq.x, playerHq.y) <= 4) {
      sc += eDef?.category === 'infantry' ? 280 : 195;
      whyKey = 'coach.why_hq_defend';
    } else if (e.typeId === 'mrl') {
      sc += 270;
      whyKey = 'coach.why_hq_missile';
    } else if (hqEscortAlive && (e.typeId === 'ew' || e.typeId === 'rer_station')) {
      sc += 245;
      whyKey = 'coach.why_break_hq_cover';
    } else if (e.typeId === 'mor') {
      sc += 235; // Enemy Mortar is the #1 killer on the map (50 HP -> clean cruise missile delete!)
    } else if (e.typeId === 'ew' || e.typeId === 'supply_truck') {
      sc += 195; // Clean one-shot on unarmored priority support!
    } else if (e.typeId === 'hq_bunker') {
      sc += e.hp <= 85 ? 260 : 145;
      whyKey = 'coach.why_finish_hq';
    } else if (e.typeId === 'tnk' || e.typeId === 'hel') {
      sc += e.hp <= 170 ? 195 : 135;
    } else if (e.typeId === 'apc' || e.typeId === 'for') {
      sc += 125;
    } else if (e.typeId === 'fpv' || e.typeId === 'fpv_fiber' || e.typeId === 'atg' || e.typeId === 'rec') {
      sc += 105;
    } else {
      sc += 45;
    }

    if (!best || sc > best.score) {
      best = { enemy: e, eDef, score: sc, whyKey };
    }
  }
  return best && best.score >= 115 ? best : null;
}

function coachScoreAttack(state, u, uDef, enemy, eDef, pv, hqEscortAlive, playerHq = null, hasActiveCombatThreats = false) {
  const eTile = getTile(state, enemy.x, enemy.y);
  const lethalBonus = pv.isLethal ? ((eDef?.cost || 2) >= 3 || enemy.typeId === 'mor' || enemy.typeId === 'fpv' || enemy.typeId === 'fpv_fiber' ? 110 : 88) : 0;
  let score = pv.expectedDamage * 1.18 + lethalBonus + (eDef?.cost || 2) * 9;
  let whyKey = 'coach.why_strike_general';

  // EMERGENCY: Neutralize enemies threatening our own Field HQ (especially infantry that could capture it!)
  if (playerHq && manhattanDist(enemy.x, enemy.y, playerHq.x, playerHq.y) <= 5) {
    const isInfIntruder = eDef?.category === 'infantry';
    const dHq = manhattanDist(enemy.x, enemy.y, playerHq.x, playerHq.y);
    score += isInfIntruder ? (dHq <= 2 ? 380 : 270) : 185;
    whyKey = 'coach.why_hq_defend';
  }

  // Focus-fire wounded enemies to secure kills
  if (enemy.hp < enemy.maxHp) score += 32;

  // Prefer indirect / drone fire before close-range infantry so cover & armor are cracked first
  if (uDef?.category === 'drone' || uDef?.category === 'artillery' || u.typeId === 'atg') {
    score += 24;
  }

  // AoE splash bonus
  if ((pv.aoeCoords?.length || 0) > 1) {
    let extraHits = 0;
    for (const c of pv.aoeCoords) {
      if (c.x === enemy.x && c.y === enemy.y) continue;
      const splashU = getUnitAt(state, c.x, c.y);
      if (splashU && splashU.alive && splashU.team === 'enemy') extraHits++;
    }
    score += extraHits * 60;
  }

  // Chain Priority 1: Fiber-Optic FPV breaking Enemy EW dome / HQ Air-Defense cover
  if (whyKey !== 'coach.why_hq_defend') {
    if (u.typeId === 'fpv_fiber' && (enemy.typeId === 'ew' || enemy.typeId === 'rer_station')) {
      score += 245;
      whyKey = 'coach.why_fiber_ew';
    } else if (hqEscortAlive && (enemy.typeId === 'ew' || enemy.typeId === 'rer_station' || enemy.typeId === 'tec')) {
      score += 215;
      whyKey = 'coach.why_break_hq_cover';
    } else if (enemy.typeId === 'rec' || enemy.typeId === 'rer_station') {
      // Counter-Spotter Priority: shoot down enemy Recon UAVs to blind enemy HQ Artillery!
      score += 155;
      whyKey = 'coach.why_kill_enemy_recon';
    } else if (
      (u.typeId === 'mor' || u.typeId === 'mrl' || u.typeId === 'bmb') &&
      (eTile?.type === 'building' || eTile?.type === 'bunker')
    ) {
      score += 180;
      whyKey = 'coach.why_arty_building';
    } else if (
      (u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'atg' || u.typeId === 'aid' || u.typeId === 'usv') &&
      (enemy.typeId === 'tnk' || enemy.typeId === 'apc' || enemy.typeId === 'mrl')
    ) {
      score += 185;
      whyKey = 'coach.why_fpv_armor';
    } else if (enemy.typeId === 'hq_bunker') {
      if (pv.hqIntercepted) {
        score -= 120;
        whyKey = 'coach.why_break_hq_cover';
      } else if (pv.isLethal || enemy.hp <= 220 || !hasActiveCombatThreats) {
        score += 250;
        whyKey = 'coach.why_finish_hq';
      } else {
        score += 35;
        whyKey = 'coach.why_finish_hq';
      }
    } else if (enemy.typeId === 'mrl') {
      score += 245;
      whyKey = 'coach.why_fpv_armor';
    } else if (enemy.typeId === 'mor') {
      score += 220; // Counter-battery priority #1: delete enemy mortars immediately!
    } else if (enemy.typeId === 'ew') {
      score += 195; // Strip enemy EW dome so our radio FPVs fly free!
    } else if (enemy.typeId === 'fpv' || enemy.typeId === 'fpv_fiber' || enemy.typeId === 'bmb') {
      score += 185; // Fragile 30 HP high-DPS crews -> instant value delete!
    } else if (enemy.typeId === 'tnk' || enemy.typeId === 'apc' || enemy.typeId === 'hel') {
      score += 115;
    } else if (u.typeId === 'ass' || u.typeId === 'inf') {
      score += eTile?.type === 'ruins' || enemy.status === 'suppressed' || enemy.status === 'concussed' ? 130 : 90;
      whyKey = 'coach.why_assault';
    }
  }

  // Overkill conservation: avoid wasting scarce ammo (<=3) on nearly-dead low-value infantry if non-hq
  if (
    whyKey !== 'coach.why_hq_defend' &&
    u.maxAmmo != null &&
    u.maxAmmo <= 3 &&
    enemy.hp <= 15 &&
    (eDef?.cost || 2) <= 2 &&
    enemy.typeId !== 'hq_bunker'
  ) {
    score -= 35;
  }

  return { score, whyKey };
}

function coachCountAdjacentAllies(playerUnits, x, y, excludeUid) {
  let c = 0;
  for (const a of playerUnits) {
    if (a.uid === excludeUid) continue;
    if (manhattanDist(a.x, a.y, x, y) <= 1) c++;
  }
  return c;
}

function coachInEnemyRushDanger(state, x, y, visibleEnemies) {
  for (const e of visibleEnemies) {
    const eDef = getTypeDef(e);
    if (!eDef || eDef.damage <= 0 || eDef.staticObj) continue;
    if (['tnk', 'apc', 'ass', 'inf', 'tec', 'hel'].includes(e.typeId)) {
      const rushReach = Math.min(7, (eDef.range || 3) + (e.typeId === 'tnk' || e.typeId === 'apc' || e.typeId === 'hel' ? 2 : 1));
      if (manhattanDist(e.x, e.y, x, y) <= rushReach) return true;
    }
  }
  return false;
}

/**
 * Pure deterministic "Chess Best-Move Engine" for the player's turn.
 * Evaluates the live board from scratch after every action and returns the #1 tactical micro-move
 * with exact source unit, target tile [X,Y], and tactical explanation ("WHY").
 * Zero DOM/UI strings — returns pure i18n keys + params.
 * @param {object} state
 * @returns {object|null}
 */
function _computeBestPlayerMoveRaw(state) {
  if (!state || state.over || state.activeTeam !== 'player') return null;

  const mode = state.activeActionMode || 'normal';
  const threatMap = MapEngine.computeThreatMap(state, 'player');
  const playerUnits = getAliveUnits(state, 'player').filter((u) => {
    const d = getTypeDef(u);
    return d && !d.staticObj && u.embarkedInId == null;
  });
  const visibleEnemies = getAliveUnits(state, 'enemy').filter((e) => {
    if (e.embarkedInId != null) return false;
    return e.spotted || (state.fog?.player?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true);
  });
  const enemyHqVisible = visibleEnemies.find((e) => e.typeId === 'hq_bunker') || null;
  const playerHq = getAliveUnits(state, 'player').find((u) => u.typeId === 'hq_bunker') || null;
  const hqEscortAlive = Boolean(enemyHqVisible && CombatSystem.hasHqAirDefenseCover(state, enemyHqVisible));
  const anchor = coachGetObjectiveAnchor(state, visibleEnemies, enemyHqVisible);

  // 0. If player manually armed an HQ Support button, guide them to the optimal legal tile
  if (mode === 'hq_satellite') {
    const bestSat = coachPickBestReconTile(state, HQ_SUPPORT.hq_satellite?.radius || 4, false);
    const tx = bestSat ? bestSat.x : anchor.x;
    const ty = bestSat ? bestSat.y : Math.min(state.height - 2, Math.max(1, anchor.y));
    return {
      kind: 'hq_satellite',
      unitId: null,
      fromX: null,
      fromY: null,
      toX: tx,
      toY: ty,
      moveKey: 'coach.move_sat_scan',
      whyKey: 'coach.why_sat_scan',
      params: { x: tx, y: ty },
      accent: '#38bdf8',
      highlightBtnId: 'hq-btn-hq_satellite'
    };
  }
  if (mode === 'hq_artillery') {
    const arty = coachPickHqArtilleryTarget(state, visibleEnemies, playerHq);
    if (arty) {
      return {
        kind: 'hq_artillery',
        unitId: null,
        fromX: null,
        fromY: null,
        toX: arty.x,
        toY: arty.y,
        moveKey: 'coach.move_hq_arty',
        whyKey: 'coach.why_hq_arty',
        params: { x: arty.x, y: arty.y },
        accent: '#ef4444',
        highlightBtnId: 'hq-btn-hq_artillery'
      };
    }
  }
  if (mode === 'hq_missile') {
    const mis = coachPickHqMissileTarget(state, visibleEnemies, enemyHqVisible, hqEscortAlive, playerHq);
    if (mis) {
      return {
        kind: 'hq_missile',
        unitId: null,
        fromX: null,
        fromY: null,
        toX: mis.enemy.x,
        toY: mis.enemy.y,
        moveKey: 'coach.move_hq_missile',
        whyKey: mis.whyKey,
        params: { target: mis.eDef?.nameKey || 'unit.hq_bunker.name', x: mis.enemy.x, y: mis.enemy.y },
        accent: '#ef4444',
        highlightBtnId: 'hq-btn-hq_missile'
      };
    }
  }

  // 1. INSTANT VICTORY CHECK: Infantry / Assault / Sapper capturing a critically crippled (<=15% HP) & unguarded (2t) Enemy HQ!
  if (enemyHqVisible && CombatSystem.canCaptureHq(state, enemyHqVisible)) {
    for (const u of playerUnits) {
      const uDef = getTypeDef(u);
      if (uDef?.category !== 'infantry' || u.moved || (u.ap || 0) < 1 || u.status === 'immobilized') continue;
      const reach = MapEngine.getReachableTiles(state, u) || [];
      const capTile = reach.find((m) => manhattanDist(m.x, m.y, enemyHqVisible.x, enemyHqVisible.y) <= 1);
      if (capTile) {
        return {
          kind: 'hq_capture',
          unitId: u.uid,
          unitNameKey: uDef.nameKey,
          fromX: u.x,
          fromY: u.y,
          toX: capTile.x,
          toY: capTile.y,
          moveKey: 'coach.move_hq_capture',
          whyKey: 'coach.why_hq_capture',
          params: { unit: uDef.nameKey, x: capTile.x, y: capTile.y },
          accent: '#f59e0b',
          highlightBtnId: null
        };
      }
    }
  }

  // 1A. TUTORIAL 3 ("Night Raid on HQ") Guided Tactical Chain (RC4.8: NO Recon UAV — recon via HQ Spy Satellite!):
  // Turn 1: HQ Spy Satellite reveals the APC roadblock & EW jammer in the dark.
  // Turn 2: Fiber-Optic FPV destroys EW (stripping HQ air defense), ATGM destroys APC roadblock.
  // Turn 3+: Cruise Missile + direct fire / assault finish the uncovered Enemy HQ to 0 HP!
  if (state.scenarioId === 'tut_3_night_hq') {
    const tutEw = visibleEnemies.find((e) => e.typeId === 'ew') || null;
    const tutApc = visibleEnemies.find((e) => e.typeId === 'apc') || null;
    if ((!tutApc || !tutEw || !enemyHqVisible) && CombatSystem.canUseHqSupport(state, 'player', 'hq_satellite')) {
      const scoutTarget = (!tutApc || !tutEw)
        ? { x: 6, y: 4 }
        : { x: 6, y: 2 };
      return {
        kind: 'hq_satellite',
        unitId: null,
        unitNameKey: 'hq.hq_satellite.name',
        fromX: null,
        fromY: null,
        toX: scoutTarget.x,
        toY: scoutTarget.y,
        moveKey: 'coach.move_hq_sat',
        whyKey: 'coach.why_hq_sat',
        params: { x: scoutTarget.x, y: scoutTarget.y },
        accent: '#38bdf8',
        highlightBtnId: 'hq-btn-hq_satellite'
      };
    }
  }

  // 1B. EMERGENCY HQ DEFENSE: If our Field HQ is critically damaged (<=25% HP) and hostile infantry approaches (<=4t), guard it!
  if (playerHq && playerHq.hp <= Math.floor((playerHq.maxHp || 450) * 0.25)) {
    const hqIntruder = visibleEnemies.find((e) => {
      const eDef = getTypeDef(e);
      return eDef?.category === 'infantry' && manhattanDist(e.x, e.y, playerHq.x, playerHq.y) <= 4;
    });
    if (hqIntruder) {
      const alreadyGuarded = playerUnits.some((u) => manhattanDist(u.x, u.y, playerHq.x, playerHq.y) <= 1);
      if (!alreadyGuarded) {
        let bestGuard = null;
        for (const u of playerUnits) {
          if (u.moved || (u.ap || 0) < 1 || u.status === 'immobilized') continue;
          const reach = MapEngine.getReachableTiles(state, u) || [];
          const adj = reach.find((m) => manhattanDist(m.x, m.y, playerHq.x, playerHq.y) <= 1);
          if (!adj) continue;
          const pref = u.typeId === 'supply_truck' || u.typeId === 'rec' || u.typeId === 'eng' ? 30 : 15;
          const sc = pref - manhattanDist(u.x, u.y, playerHq.x, playerHq.y);
          if (!bestGuard || sc > bestGuard.score) {
            bestGuard = { unit: u, uDef: getTypeDef(u), tile: adj, score: sc };
          }
        }
        if (bestGuard) {
          return {
            kind: 'move',
            unitId: bestGuard.unit.uid,
            unitNameKey: bestGuard.uDef?.nameKey || 'unit.inf.name',
            fromX: bestGuard.unit.x,
            fromY: bestGuard.unit.y,
            toX: bestGuard.tile.x,
            toY: bestGuard.tile.y,
            moveKey: 'coach.move_hq_defend',
            whyKey: 'coach.why_hq_defend',
            params: { unit: bestGuard.uDef?.nameKey, x: bestGuard.tile.x, y: bestGuard.tile.y },
            accent: '#ef4444',
            highlightBtnId: null
          };
        }
      }
    }
  }

  // 1C. IRON PRIORITY: SAVE HQ & STRIKE SPOTTED THREATS FIRST
  // (NEVER fly Recon UAV to a distant empty fog corner [13,3] when an enemy is within <=7t of HQ or already threatening our squads!)
  const hasActiveCombatThreats = visibleEnemies.some(
    (e) => e.typeId !== 'hq_bunker' && e.typeId !== 'supply_truck'
  );
  const closeHqThreats = visibleEnemies.filter((e) => {
    if (e.typeId === 'hq_bunker' || e.typeId === 'supply_truck') return false;
    const dHq = playerHq ? manhattanDist(e.x, e.y, playerHq.x, playerHq.y) : 99;
    return dHq <= 7;
  });

  // 1C-HQ. PRE-STRIKE HQ ARTILLERY / MISSILE ON HQ BREAKTHROUGH (breaks 60% cover & concusses BEFORE squads shoot!)
  if (closeHqThreats.length > 0) {
    if (CombatSystem.canUseHqSupport(state, 'player', 'hq_artillery')) {
      const emArty = coachPickHqArtilleryTarget(state, closeHqThreats, playerHq);
      if (emArty) {
        return {
          kind: 'hq_artillery',
          unitId: null,
          fromX: null,
          fromY: null,
          toX: emArty.x,
          toY: emArty.y,
          moveKey: 'coach.move_hq_arty',
          whyKey: 'coach.why_hq_defend',
          params: { x: emArty.x, y: emArty.y },
          accent: '#ef4444',
          highlightBtnId: 'hq-btn-hq_artillery'
        };
      }
    }
    if (CombatSystem.canUseHqSupport(state, 'player', 'hq_missile')) {
      const emMis = coachPickHqMissileTarget(state, closeHqThreats, null, false, playerHq);
      if (emMis) {
        return {
          kind: 'hq_missile',
          unitId: null,
          fromX: null,
          fromY: null,
          toX: emMis.enemy.x,
          toY: emMis.enemy.y,
          moveKey: 'coach.move_hq_missile',
          whyKey: 'coach.why_hq_defend',
          params: { target: emMis.eDef?.nameKey || 'unit.tnk.name', x: emMis.enemy.x, y: emMis.enemy.y },
          accent: '#ef4444',
          highlightBtnId: 'hq-btn-hq_missile'
        };
      }
    }
  }

  if (visibleEnemies.length > 0) {
    let bestImmediateStrike = null;
    for (const u of playerUnits) {
      if (u.acted || (u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST) continue;
      if ((u.deployCooldownLeft || 0) > 0) continue;
      const uDef = getTypeDef(u);
      const targets = CombatSystem.getValidAttackTargets(state, u) || [];
      for (const tg of targets) {
        const pv = tg.preview;
        if (!pv || pv.jammed || pv.expectedDamage <= 0) continue;
        const enemy = getUnitAt(state, tg.x, tg.y);
        if (!enemy || !enemy.alive || enemy.team !== 'enemy') continue;
        if (enemy.typeId === 'hq_bunker' || enemy.typeId === 'supply_truck') continue;
        const vis =
          enemy.spotted || (state.fog?.player?.[enemy.y]?.[enemy.x] === 0 && enemy.concealedFor?.player !== true);
        if (!vis) continue;
        const eDef = getTypeDef(enemy);
        const dPlayerHq = playerHq ? manhattanDist(enemy.x, enemy.y, playerHq.x, playerHq.y) : 99;
        const minAllyDist = playerUnits.reduce(
          (bestD, a) => Math.min(bestD, manhattanDist(enemy.x, enemy.y, a.x, a.y)),
          99
        );
        const isArmoredOrHeavy =
          enemy.typeId === 'tnk' ||
          enemy.typeId === 'apc' ||
          enemy.typeId === 'mrl' ||
          enemy.typeId === 'hel' ||
          enemy.typeId === 'bmb';
        // Immediate pre-recon strike for ANY threat within <=7t of HQ, or close frontline engagement (<=4t, armor/bomber <=6t)
        const isImmediateThreat =
          dPlayerHq <= 7 ||
          minAllyDist <= 4 ||
          (isArmoredOrHeavy && minAllyDist <= 6);
        if (!isImmediateThreat) continue;

        const { score, whyKey } = coachScoreAttack(
          state,
          u,
          uDef,
          enemy,
          eDef,
          pv,
          hqEscortAlive,
          playerHq,
          hasActiveCombatThreats
        );
        let immScore = score;
        if (dPlayerHq <= 7) immScore += 165;
        else if (minAllyDist <= 4) immScore += 75;
        if (isArmoredOrHeavy) immScore += 55;
        if (!bestImmediateStrike || immScore > bestImmediateStrike.score) {
          bestImmediateStrike = { unit: u, enemy, uDef, eDef, pv, score: immScore, whyKey };
        }
      }
    }

    if (bestImmediateStrike) {
      return {
        kind: 'attack',
        unitId: bestImmediateStrike.unit.uid,
        unitNameKey: bestImmediateStrike.uDef?.nameKey || 'unit.inf.name',
        targetId: bestImmediateStrike.enemy.uid,
        targetNameKey: bestImmediateStrike.eDef?.nameKey || 'unit.inf.name',
        fromX: bestImmediateStrike.unit.x,
        fromY: bestImmediateStrike.unit.y,
        toX: bestImmediateStrike.enemy.x,
        toY: bestImmediateStrike.enemy.y,
        moveKey: 'coach.move_attack',
        whyKey: bestImmediateStrike.whyKey,
        params: {
          unit: bestImmediateStrike.uDef?.nameKey,
          target: bestImmediateStrike.eDef?.nameKey,
          x: bestImmediateStrike.enemy.x,
          y: bestImmediateStrike.enemy.y,
          dmg: bestImmediateStrike.pv.expectedDamage
        },
        accent: '#ef4444',
        highlightBtnId: null
      };
    }

    // 1D. CLOSE-RANGE EMERGENCY SHOOT-AFTER-MOVE: If an enemy is dangerously close to our HQ (<= 7t)
    // and a ready striker can step safely into firing range and engage THIS turn, do it BEFORE distant recon!
    if (closeHqThreats.length > 0) {
      let bestEmergencyMove = null;
      for (const u of playerUnits) {
        if (u.moved || u.acted || u.status === 'immobilized') continue;
        if ((u.deployCooldownLeft || 0) > 0) continue;
        const uDef = getTypeDef(u);
        if (!uDef || uDef.damage <= 0 || uDef.range <= 0) continue;
        if ((u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST + 1) continue;
        if (u.ammo != null && u.ammo <= 0) continue;
        if (u.battery != null && u.battery <= 0) continue;
        const isRearStriker = COACH_STRIKE_SUPPORT_TYPES.has(u.typeId);
        const reach = MapEngine.getReachableTiles(state, u) || [];
        for (const m of reach) {
          if (u.ap - m.cost < GAME_CONSTANTS.ATTACK_AP_COST) continue;
          const th = coachTileThreatInfo(state, m.x, m.y, u, threatMap, visibleEnemies);
          if (isRearStriker && th.directShooterCount > 0) continue;
          if (!isRearStriker && th.isCrossfire) continue;
          const simUnit = { ...u, x: m.x, y: m.y, ap: u.ap - m.cost };
          const simTargets = CombatSystem.getValidAttackTargets(state, simUnit) || [];
          for (const tg of simTargets) {
            const pv = tg.preview;
            if (!pv || pv.jammed || pv.expectedDamage <= 0) continue;
            const enemy = closeHqThreats.find((ce) => ce.x === tg.x && ce.y === tg.y);
            if (!enemy) continue;
            const eDef = getTypeDef(enemy);
            const { score } = coachScoreAttack(
              state,
              simUnit,
              uDef,
              enemy,
              eDef,
              pv,
              hqEscortAlive,
              playerHq,
              hasActiveCombatThreats
            );
            const adjAllies = coachCountAdjacentAllies(playerUnits, m.x, m.y, u.uid);
            const crowdPen = adjAllies >= 2 ? 55 : adjAllies === 1 ? 18 : 0;
            const sc = score + th.cover * 45 - th.totalExpectedDmg * 0.8 - crowdPen;
            if (!bestEmergencyMove || sc > bestEmergencyMove.score) {
              bestEmergencyMove = { unit: u, uDef, tile: m, enemy, eDef, score: sc };
            }
          }
        }
      }
      if (bestEmergencyMove) {
        return {
          kind: 'move',
          unitId: bestEmergencyMove.unit.uid,
          unitNameKey: bestEmergencyMove.uDef?.nameKey || 'unit.inf.name',
          fromX: bestEmergencyMove.unit.x,
          fromY: bestEmergencyMove.unit.y,
          toX: bestEmergencyMove.tile.x,
          toY: bestEmergencyMove.tile.y,
          moveKey: 'coach.move_push_range',
          whyKey: 'coach.why_hq_defend',
          params: {
            unit: bestEmergencyMove.uDef?.nameKey,
            target: bestEmergencyMove.eDef?.nameKey,
            x: bestEmergencyMove.tile.x,
            y: bestEmergencyMove.tile.y
          },
          accent: '#ef4444',
          highlightBtnId: null
        };
      }
    }
  }

  // 2. RECONNAISSANCE & SKY CONTROL
  // 2A. Recon UAV scan:
  //   - Priority #2 when close threats (<=7t of HQ) exist: SPOT (+20% damage!) THAT close threat from a safe non-EW tile!
  //   - HARD BAN on sending Recon UAV to distant empty fog corners [13,3] while a visible enemy is within <=7t of HQ!
  const readyRec = playerUnits.find((u) => {
    const d = getTypeDef(u);
    return (
      d?.abilities?.includes('recon_drone') &&
      !u.acted &&
      (u.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST &&
      (u.battery == null || u.battery > 0) &&
      !coachIsInEnemyEwDome(state, u.x, u.y)
    );
  });
  if (readyRec) {
    const rDef = getTypeDef(readyRec);
    const rRad = rDef?.reconRadius || 4;
    const unspottedClose = closeHqThreats.find((e) => !e.spotted);
    if (unspottedClose) {
      let bestSpot = null;
      for (let dy = -rRad; dy <= rRad; dy++) {
        for (let dx = -rRad; dx <= rRad; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > rRad) continue;
          const sx = unspottedClose.x + dx;
          const sy = unspottedClose.y + dy;
          if (sx < 0 || sx >= state.width || sy < 0 || sy >= state.height) continue;
          if (coachIsInEnemyEwDome(state, sx, sy)) continue;
          const coveredClose = closeHqThreats.filter(
            (e) => !e.spotted && manhattanDist(sx, sy, e.x, e.y) <= rRad
          ).length;
          const sc = coveredClose * 40 - manhattanDist(sx, sy, unspottedClose.x, unspottedClose.y) * 5;
          if (!bestSpot || sc > bestSpot.sc) {
            bestSpot = { x: sx, y: sy, sc };
          }
        }
      }
      if (bestSpot) {
        return {
          kind: 'recon',
          unitId: readyRec.uid,
          unitNameKey: rDef?.nameKey || 'unit.rec.name',
          fromX: readyRec.x,
          fromY: readyRec.y,
          toX: bestSpot.x,
          toY: bestSpot.y,
          moveKey: 'coach.move_recon',
          whyKey: 'coach.why_recon_spot_threat',
          params: { unit: rDef?.nameKey || 'unit.rec.name', x: bestSpot.x, y: bestSpot.y },
          accent: '#38bdf8',
          highlightBtnId: null
        };
      }
    }

    if (closeHqThreats.length === 0 && (visibleEnemies.length < 3 || !enemyHqVisible)) {
      const bestFog = coachPickBestReconTile(state, rRad, true);
      if (bestFog && (bestFog.fogCount >= 2 || bestFog.hitsHub || bestFog.hitsContact)) {
        return {
          kind: 'recon',
          unitId: readyRec.uid,
          unitNameKey: rDef?.nameKey || 'unit.rec.name',
          fromX: readyRec.x,
          fromY: readyRec.y,
          toX: bestFog.x,
          toY: bestFog.y,
          moveKey: 'coach.move_recon',
          whyKey: 'coach.why_recon',
          params: { unit: rDef?.nameKey || 'unit.rec.name', x: bestFog.x, y: bestFog.y },
          accent: '#38bdf8',
          highlightBtnId: null
        };
      }
    }
  }

  // 2B. SIGINT / RER scan
  const readyRer = playerUnits.find(
    (u) => u.typeId === 'rer_station' && !u.acted && (u.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST
  );
  if (readyRer && (visibleEnemies.length < 4 || !enemyHqVisible)) {
    const rDef = getTypeDef(readyRer);
    return {
      kind: 'sigint',
      unitId: readyRer.uid,
      unitNameKey: rDef?.nameKey || 'unit.rer_station.name',
      fromX: readyRer.x,
      fromY: readyRer.y,
      toX: readyRer.x,
      toY: readyRer.y,
      moveKey: 'coach.move_sigint',
      whyKey: 'coach.why_sigint',
      params: { unit: rDef?.nameKey || 'unit.rer_station.name', x: readyRer.x, y: readyRer.y },
      accent: '#38bdf8',
      highlightBtnId: null
    };
  }

  // 2C. Activate Player EW Dome (fallback if not triggered in 1C-0)
  const readyEw = playerUnits.find((u) => {
    const d = getTypeDef(u);
    return (
      (d?.ewRadius > 0 || d?.abilities?.includes('jam_drones')) &&
      !u.acted &&
      !u.ewActive &&
      (u.ap || 0) >= GAME_CONSTANTS.EW_AP_COST &&
      (u.battery == null || u.battery > 0)
    );
  });
  if (readyEw) {
    const ewDef = getTypeDef(readyEw);
    const r = ewDef?.ewRadius || 4;
    const protectsAllies = getAliveUnits(state, 'player').some(
      (a) => a.uid !== readyEw.uid && manhattanDist(a.x, a.y, readyEw.x, readyEw.y) <= r
    );
    if (protectsAllies) {
      return {
        kind: 'ew',
        unitId: readyEw.uid,
        unitNameKey: ewDef?.nameKey || 'unit.ew.name',
        fromX: readyEw.x,
        fromY: readyEw.y,
        toX: readyEw.x,
        toY: readyEw.y,
        moveKey: 'coach.move_ew',
        whyKey: 'coach.why_ew',
        params: { unit: ewDef?.nameKey || 'unit.ew.name', x: readyEw.x, y: readyEw.y },
        accent: '#a855f7',
        highlightBtnId: null
      };
    }
  }

  // 2D. HQ Satellite (EW-immune deep recon when no unjammed Recon UAV is ready and no unspotted HQ threat is active)
  const hasUnspottedHqThreat = closeHqThreats.some((e) => !e.spotted);
  if (!hasUnspottedHqThreat && CombatSystem.canUseHqSupport(state, 'player', 'hq_satellite')) {
    const hasAnyRec = playerUnits.some((u) => getTypeDef(u)?.abilities?.includes('recon_drone'));
    const shouldUseSat =
      !readyRec &&
      (visibleEnemies.length < (hasAnyRec ? 2 : 3) ||
        (!enemyHqVisible && state.turn >= 2) ||
        (state.intelContacts || []).some((c) => c && c.team === 'player'));
    if (shouldUseSat) {
      const bestSat = coachPickBestReconTile(state, HQ_SUPPORT.hq_satellite?.radius || 4, false);
      if (bestSat && (bestSat.fogCount >= 4 || bestSat.hitsHub || bestSat.hitsContact)) {
        return {
          kind: 'hq_satellite',
          unitId: null,
          fromX: null,
          fromY: null,
          toX: bestSat.x,
          toY: bestSat.y,
          moveKey: 'coach.move_sat_scan',
          whyKey: 'coach.why_sat_scan',
          params: { x: bestSat.x, y: bestSat.y },
          accent: '#38bdf8',
          highlightBtnId: 'hq-btn-hq_satellite'
        };
      }
    }
  }

  // 3. OFF-MAP HQ STRIKES (Actively deploy ready Cruise Missiles & HQ Artillery on spotted threats / HQ!)
  if (CombatSystem.canUseHqSupport(state, 'player', 'hq_missile') && visibleEnemies.length > 0) {
    const mis = coachPickHqMissileTarget(state, visibleEnemies, enemyHqVisible, hqEscortAlive, playerHq);
    if (mis) {
      return {
        kind: 'hq_missile',
        unitId: null,
        fromX: null,
        fromY: null,
        toX: mis.enemy.x,
        toY: mis.enemy.y,
        moveKey: 'coach.move_hq_missile',
        whyKey: mis.whyKey,
        params: { target: mis.eDef?.nameKey || 'unit.hq_bunker.name', x: mis.enemy.x, y: mis.enemy.y },
        accent: '#ef4444',
        highlightBtnId: 'hq-btn-hq_missile'
      };
    }
  }

  if (CombatSystem.canUseHqSupport(state, 'player', 'hq_artillery') && visibleEnemies.length > 0) {
    const arty = coachPickHqArtilleryTarget(state, visibleEnemies, playerHq);
    if (arty) {
      return {
        kind: 'hq_artillery',
        unitId: null,
        fromX: null,
        fromY: null,
        toX: arty.x,
        toY: arty.y,
        moveKey: 'coach.move_hq_arty',
        whyKey: 'coach.why_hq_arty',
        params: { x: arty.x, y: arty.y },
        accent: '#ef4444',
        highlightBtnId: 'hq-btn-hq_artillery'
      };
    }
  }

  // 4. OPTIMAL TACTICAL STRIKE CHAIN (Remaining spotted targets, e.g. Enemy HQ or newly revealed units!)
  let bestStrike = null;
  for (const u of playerUnits) {
    if (u.acted || (u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST) continue;
    const uDef = getTypeDef(u);
    const targets = CombatSystem.getValidAttackTargets(state, u) || [];
    for (const tg of targets) {
      const pv = tg.preview;
      if (!pv || pv.jammed || pv.expectedDamage <= 0) continue;
      const enemy = getUnitAt(state, tg.x, tg.y);
      if (!enemy || !enemy.alive || enemy.team !== 'enemy') continue;
      const vis =
        enemy.spotted || (state.fog?.player?.[enemy.y]?.[enemy.x] === 0 && enemy.concealedFor?.player !== true);
      if (!vis) continue;
      const eDef = getTypeDef(enemy);
      const { score, whyKey } = coachScoreAttack(
        state,
        u,
        uDef,
        enemy,
        eDef,
        pv,
        hqEscortAlive,
        playerHq,
        hasActiveCombatThreats
      );
      if (!bestStrike || score > bestStrike.score) {
        bestStrike = { unit: u, enemy, uDef, eDef, pv, score, whyKey };
      }
    }
  }

  if (bestStrike) {
    return {
      kind: 'attack',
      unitId: bestStrike.unit.uid,
      unitNameKey: bestStrike.uDef?.nameKey || 'unit.inf.name',
      targetId: bestStrike.enemy.uid,
      targetNameKey: bestStrike.eDef?.nameKey || 'unit.inf.name',
      fromX: bestStrike.unit.x,
      fromY: bestStrike.unit.y,
      toX: bestStrike.enemy.x,
      toY: bestStrike.enemy.y,
      moveKey: 'coach.move_attack',
      whyKey: bestStrike.whyKey,
      params: {
        unit: bestStrike.uDef?.nameKey,
        target: bestStrike.eDef?.nameKey,
        x: bestStrike.enemy.x,
        y: bestStrike.enemy.y,
        dmg: bestStrike.pv.expectedDamage
      },
      accent: '#ef4444',
      highlightBtnId: null
    };
  }

  // 5. STRICT ZERO-SPAM RESUPPLY (ONLY for wounded "300", immobilized, ammo <= 1, or battery <= 2!)
  let bestResupply = null;
  for (const truck of playerUnits) {
    if (truck.typeId !== 'supply_truck' || (truck.ap || 0) < GAME_CONSTANTS.RESUPPLY_AP_COST) continue;
    if ((truck.resupplyCharges || 0) <= 0) continue;
    const rad = GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2;
    for (const ally of playerUnits) {
      if (ally.uid === truck.uid) continue;
      if (manhattanDist(ally.x, ally.y, truck.x, truck.y) > rad) continue;
      if (!coachIsDepletedForResupply(ally)) continue;

      let urg = 0;
      if (ally.hasWounded) urg += 220;
      if (ally.maxAmmo != null && ally.ammo <= 0) urg += 160;
      else if (ally.maxAmmo != null && ally.ammo === 1) urg += 85;
      if (ally.maxBattery != null && ally.battery <= 0) urg += 130;
      else if (ally.maxBattery != null && ally.battery <= 2) urg += 55;
      if (ally.status === 'immobilized') urg += 120;

      if (!bestResupply || urg > bestResupply.urg) {
        bestResupply = { truck, ally, urg };
      }
    }
  }

  if (bestResupply) {
    const tDef = getTypeDef(bestResupply.truck);
    const nDef = getTypeDef(bestResupply.ally);
    return {
      kind: 'resupply',
      unitId: bestResupply.truck.uid,
      unitNameKey: tDef?.nameKey || 'unit.supply_truck.name',
      targetId: bestResupply.ally.uid,
      targetNameKey: nDef?.nameKey || 'unit.inf.name',
      fromX: bestResupply.truck.x,
      fromY: bestResupply.truck.y,
      toX: bestResupply.ally.x,
      toY: bestResupply.ally.y,
      moveKey: 'coach.move_resupply',
      whyKey: 'coach.why_resupply',
      params: { unit: tDef?.nameKey, target: nDef?.nameKey, x: bestResupply.ally.x, y: bestResupply.ally.y },
      accent: '#4ade80',
      highlightBtnId: null
    };
  }

  // 6. SAPPER IMMEDIATE UTILITY: Disarm adjacent detected enemy mines or repair immobilized armor
  for (const eng of playerUnits) {
    if (eng.typeId !== 'eng' || (eng.ap || 0) < 1) continue;
    const discount = Array.isArray(eng.traits) && eng.traits.includes('sapper_expert') ? 1 : 0;
    const disarmCost = Math.max(1, (GAME_CONSTANTS.DISARM_MINE_AP_COST || 1) - discount);
    const repairCost = Math.max(1, 2 - discount);
    const eDef = getTypeDef(eng);

    if (eng.ap >= disarmCost) {
      for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = eng.x + dx;
        const ny = eng.y + dy;
        const tile = getTile(state, nx, ny);
        const detected =
          tile?.type === 'minefield' &&
          tile.mineOwner !== 'player' &&
          Array.isArray(tile.mineDetectedBy) &&
          tile.mineDetectedBy.includes('player');
        if (detected) {
          return {
            kind: 'engineer_disarm',
            unitId: eng.uid,
            unitNameKey: eDef?.nameKey || 'unit.eng.name',
            fromX: eng.x,
            fromY: eng.y,
            toX: nx,
            toY: ny,
            moveKey: 'coach.move_disarm',
            whyKey: 'coach.why_disarm',
            params: { unit: eDef?.nameKey || 'unit.eng.name', x: nx, y: ny },
            accent: '#38bdf8',
            highlightBtnId: null
          };
        }
      }
    }

    if (eng.ap >= repairCost) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = eng.x + dx;
        const ny = eng.y + dy;
        const adj = getUnitAt(state, nx, ny);
        if (adj && adj.alive && adj.team === 'player' && adj.status === 'immobilized') {
          const aDef = getTypeDef(adj);
          return {
            kind: 'repair',
            unitId: eng.uid,
            unitNameKey: eDef?.nameKey || 'unit.eng.name',
            fromX: eng.x,
            fromY: eng.y,
            toX: nx,
            toY: ny,
            moveKey: 'coach.move_repair',
            whyKey: 'coach.why_repair',
            params: { unit: eDef?.nameKey || 'unit.eng.name', target: aDef?.nameKey || 'unit.tnk.name', x: nx, y: ny },
            accent: '#38bdf8',
            highlightBtnId: null
          };
        }
      }
    }
  }

  // 7. EVACUATE WOUNDED ("300-e"), PULL BACK EXPOSED REAR SUPPORT, OR RELOAD EMPTY STRIKERS
  const wounded = playerUnits.find((u) => u.hasWounded && !u.moved && (u.ap || 0) >= 1 && u.status !== 'immobilized');
  if (wounded) {
    const evacHub = getAliveUnits(state, 'player').find(
      (a) => a.uid !== wounded.uid && ['supply_truck', 'apc', 'hel', 'hq_bunker'].includes(a.typeId)
    );
    if (evacHub && manhattanDist(wounded.x, wounded.y, evacHub.x, evacHub.y) > 1) {
      const reach = MapEngine.getReachableTiles(state, wounded) || [];
      if (reach.length > 0) {
        reach.sort((a, b) => {
          const da = manhattanDist(a.x, a.y, evacHub.x, evacHub.y) + (threatMap?.[a.y]?.[a.x] > 0 ? 5 : 0);
          const db = manhattanDist(b.x, b.y, evacHub.x, evacHub.y) + (threatMap?.[b.y]?.[b.x] > 0 ? 5 : 0);
          return da - db;
        });
        const dest = reach[0];
        if (manhattanDist(dest.x, dest.y, evacHub.x, evacHub.y) < manhattanDist(wounded.x, wounded.y, evacHub.x, evacHub.y)) {
          const uDef = getTypeDef(wounded);
          return {
            kind: 'move',
            unitId: wounded.uid,
            unitNameKey: uDef?.nameKey || 'unit.inf.name',
            fromX: wounded.x,
            fromY: wounded.y,
            toX: dest.x,
            toY: dest.y,
            moveKey: 'coach.move_evac',
            whyKey: 'coach.why_evac',
            params: { unit: uDef?.nameKey, x: dest.x, y: dest.y },
            accent: '#f59e0b',
            highlightBtnId: null
          };
        }
      }
    }
  }

  // Identify sole HQ guard when an enemy approaches our Field HQ (NEVER pull them away!)
  let soleHqGuardUid = null;
  if (playerHq) {
    const threatNearHq = visibleEnemies.some((e) => manhattanDist(e.x, e.y, playerHq.x, playerHq.y) <= 5);
    if (threatNearHq) {
      const guards = playerUnits.filter((u) => manhattanDist(u.x, u.y, playerHq.x, playerHq.y) <= 1);
      if (guards.length === 1) soleHqGuardUid = guards[0].uid;
    }
  }

  // Protect fragile rear crews (EW, RER, Recon, Supply Truck) when threatened OR when an enemy APC/Tank/Assault/Bomber closes within <=4 tiles;
  // strike rear crews (FPV, Mortar, MLRS) pull back when exposed after firing or dry!
  const exposedRear = playerUnits.find((u) => {
    if (
      !COACH_REAR_TYPES.has(u.typeId) ||
      u.uid === soleHqGuardUid ||
      u.moved ||
      (u.ap || 0) < 1 ||
      u.status === 'immobilized'
    ) {
      return false;
    }
    const isPureFragile =
      u.typeId === 'supply_truck' ||
      u.typeId === 'rec' ||
      u.typeId === 'ew' ||
      u.typeId === 'rer_station';
    const closeRusher =
      isPureFragile &&
      visibleEnemies.some(
        (e) =>
          ['tnk', 'apc', 'ass', 'bmb', 'hel', 'tec'].includes(e.typeId) &&
          manhattanDist(u.x, u.y, e.x, e.y) <= 4
      );
    const inThreat = (threatMap?.[u.y]?.[u.x] || 0) > 0;
    if (!inThreat && !closeRusher) return false;
    return (
      closeRusher ||
      isPureFragile ||
      u.acted ||
      (u.maxAmmo != null && u.ammo <= 0)
    );
  });
  if (exposedRear) {
    const reach = MapEngine.getReachableTiles(state, exposedRear) || [];
    const curMinEnemyDist = visibleEnemies.reduce(
      (bestD, e) => Math.min(bestD, manhattanDist(exposedRear.x, exposedRear.y, e.x, e.y)),
      99
    );
    const safeRetreats = reach.filter((m) => {
      const nextMinEnemyDist = visibleEnemies.reduce(
        (bestD, e) => Math.min(bestD, manhattanDist(m.x, m.y, e.x, e.y)),
        99
      );
      return (threatMap?.[m.y]?.[m.x] || 0) === 0 && nextMinEnemyDist >= curMinEnemyDist;
    });
    if (safeRetreats.length > 0) {
      safeRetreats.sort((a, b) => {
        const minDa = visibleEnemies.reduce((d, e) => Math.min(d, manhattanDist(a.x, a.y, e.x, e.y)), 99);
        const minDb = visibleEnemies.reduce((d, e) => Math.min(d, manhattanDist(b.x, b.y, e.x, e.y)), 99);
        const sa =
          minDa * 14 +
          (!coachTileExposed(state, a.x, a.y, threatMap, visibleEnemies) ? 40 : 0) +
          (coachHasCoverShield(state, a.x, a.y) ? 28 : 0) +
          (exposedRear.typeId === 'supply_truck' && MapEngine.getTruckHqDistance(state, 'player', a.x, a.y).connected ? 60 : 0) +
          a.y * 2 -
          coachCountAdjacentAllies(playerUnits, a.x, a.y, exposedRear.uid) * 14;
        const sb =
          minDb * 14 +
          (!coachTileExposed(state, b.x, b.y, threatMap, visibleEnemies) ? 40 : 0) +
          (coachHasCoverShield(state, b.x, b.y) ? 28 : 0) +
          (exposedRear.typeId === 'supply_truck' && MapEngine.getTruckHqDistance(state, 'player', b.x, b.y).connected ? 60 : 0) +
          b.y * 2 -
          coachCountAdjacentAllies(playerUnits, b.x, b.y, exposedRear.uid) * 14;
        return sb - sa;
      });
      const dest = safeRetreats[0];
      const uDef = getTypeDef(exposedRear);
      return {
        kind: 'move',
        unitId: exposedRear.uid,
        unitNameKey: uDef?.nameKey || 'unit.inf.name',
        fromX: exposedRear.x,
        fromY: exposedRear.y,
        toX: dest.x,
        toY: dest.y,
        moveKey: 'coach.move_retreat',
        whyKey: 'coach.why_retreat',
        params: { unit: uDef?.nameKey, x: dest.x, y: dest.y },
        accent: '#f59e0b',
        highlightBtnId: null
      };
    }
  }

  // 7C. Empty-ammo / empty-battery strike unit pulls toward Supply Truck OR friendly HQ to reload!
  const reloadHub =
    playerUnits.find((u) => u.typeId === 'supply_truck' && (u.resupplyCharges || 0) > 0) || playerHq;
  if (reloadHub) {
    for (const u of playerUnits) {
      if (u.uid === reloadHub.uid || u.uid === soleHqGuardUid || u.moved || (u.ap || 0) < 1 || u.status === 'immobilized') continue;
      const isDry =
        (u.maxAmmo != null && u.ammo === 0) ||
        (u.maxBattery != null && u.battery === 0) ||
        (!u.inSupply && (u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST && u.typeId !== 'usv');
      if (!isDry) continue;
      const curM = manhattanDist(u.x, u.y, reloadHub.x, reloadHub.y);
      if (curM <= (GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2)) continue;
      const uDef = getTypeDef(u);
      const rMap = coachBuildWalkDistMap(state, reloadHub.x, reloadHub.y, uDef?.chassis || 'foot');
      const curD = rMap?.[u.y]?.[u.x] < 9000 ? rMap[u.y][u.x] : curM;
      const reach = MapEngine.getReachableTiles(state, u) || [];
      const safe = reach.filter((m) => {
        const th = coachTileThreatInfo(state, m.x, m.y, u, threatMap, visibleEnemies);
        const md = rMap?.[m.y]?.[m.x] < 9000 ? rMap[m.y][m.x] : manhattanDist(m.x, m.y, reloadHub.x, reloadHub.y);
        return th.directShooterCount === 0 && md < curD;
      });
      if (safe.length > 0) {
        safe.sort((a, b) => {
          const da = rMap?.[a.y]?.[a.x] < 9000 ? rMap[a.y][a.x] : manhattanDist(a.x, a.y, reloadHub.x, reloadHub.y);
          const db = rMap?.[b.y]?.[b.x] < 9000 ? rMap[b.y][b.x] : manhattanDist(b.x, b.y, reloadHub.x, reloadHub.y);
          return da - db;
        });
        const dest = safe[0];
        return {
          kind: 'move',
          unitId: u.uid,
          unitNameKey: uDef?.nameKey || 'unit.fpv.name',
          fromX: u.x,
          fromY: u.y,
          toX: dest.x,
          toY: dest.y,
          moveKey: 'coach.move_reload_pullback',
          whyKey: 'coach.why_reload_pullback',
          params: { unit: uDef?.nameKey, x: dest.x, y: dest.y },
          accent: '#4ade80',
          highlightBtnId: null
        };
      }
    }
  }

  // 8. SHOOT-AFTER-MOVE POSITIONING (Move into firing range with >=2 AP left so unit strikes THIS turn!)
  const hasFrontline = playerUnits.some(
    (u) => COACH_INFANTRY_TYPES.has(u.typeId) || COACH_ARMOR_MOBILE_TYPES.has(u.typeId)
  );
  const frontlineAllies = playerUnits.filter(
    (u) => COACH_INFANTRY_TYPES.has(u.typeId) || COACH_ARMOR_MOBILE_TYPES.has(u.typeId)
  );
  const combatAllies = playerUnits.filter((u) => u.typeId !== 'supply_truck');
  const frontlineY =
    frontlineAllies.length > 0
      ? Math.min(...frontlineAllies.map((u) => u.y))
      : combatAllies.length > 0
        ? Math.min(...combatAllies.map((u) => u.y))
        : Math.floor(state.height * 0.5);

  if (visibleEnemies.length > 0) {
    let bestShootMove = null;
    for (const u of playerUnits) {
      if (u.uid === soleHqGuardUid || u.moved || u.acted || u.status === 'immobilized') continue;
      const uDef = getTypeDef(u);
      if (!uDef || uDef.damage <= 0 || uDef.range <= 0) continue;
      if ((u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST + 1) continue;
      if (u.ammo != null && u.ammo <= 0) continue;
      if (u.battery != null && u.battery <= 0) continue;

      const reach = MapEngine.getReachableTiles(state, u) || [];
      const isRearStriker = COACH_STRIKE_SUPPORT_TYPES.has(u.typeId);
      const isFootInf = COACH_INFANTRY_TYPES.has(u.typeId) || u.typeId === 'eng';
      const relaxIndirect = state.turn >= 3 || visibleEnemies.length <= 2;

      for (const m of reach) {
        if (u.ap - m.cost < GAME_CONSTANTS.ATTACK_AP_COST) continue;
        const th = coachTileThreatInfo(state, m.x, m.y, u, threatMap, visibleEnemies);
        if (isRearStriker) {
          if (th.directShooterCount > 0) continue;
          if (!relaxIndirect && th.inThreatMap && u.typeId !== 'mor' && u.typeId !== 'atg') continue;
          if (hasFrontline && m.y < frontlineY) continue; // Rear strike crews never charge ahead of frontline!
          if (state.turn <= 2 && coachInEnemyRushDanger(state, m.x, m.y, visibleEnemies)) continue;
        }
        if (isFootInf && (th.isCrossfire || (relaxIndirect ? th.isDirectExposedOpen : th.isExposedOpen))) continue;
        if (!isRearStriker && !isFootInf && th.totalExpectedDmg >= u.hp * 0.52) continue;

        const simUnit = { ...u, x: m.x, y: m.y, ap: u.ap - m.cost };
        const simTargets = CombatSystem.getValidAttackTargets(state, simUnit) || [];
        for (const tg of simTargets) {
          const pv = tg.preview;
          if (!pv || pv.jammed || pv.expectedDamage <= 0) continue;
          const enemy = getUnitAt(state, tg.x, tg.y);
          if (!enemy || !enemy.alive || enemy.team !== 'enemy') continue;
          const vis =
            enemy.spotted || (state.fog?.player?.[enemy.y]?.[enemy.x] === 0 && enemy.concealedFor?.player !== true);
          if (!vis) continue;
          const eDef = getTypeDef(enemy);
          const { score } = coachScoreAttack(
            state,
            simUnit,
            uDef,
            enemy,
            eDef,
            pv,
            hqEscortAlive,
            playerHq,
            hasActiveCombatThreats
          );
          const adjAllies = coachCountAdjacentAllies(playerUnits, m.x, m.y, u.uid);
          const crowdPenalty = adjAllies >= 2 ? 48 : adjAllies === 1 ? 18 : 0;
          let moveSc = score + th.cover * 55 - th.totalExpectedDmg * 0.85 - crowdPenalty;
          if (coachHasCoverShield(state, m.x, m.y)) moveSc += 18;
          if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) moveSc += 12;
          if (!bestShootMove || moveSc > bestShootMove.score) {
            bestShootMove = { unit: u, uDef, tile: m, enemy, eDef, score: moveSc };
          }
        }
      }
    }

    if (bestShootMove) {
      return {
        kind: 'move',
        unitId: bestShootMove.unit.uid,
        unitNameKey: bestShootMove.uDef?.nameKey || 'unit.inf.name',
        fromX: bestShootMove.unit.x,
        fromY: bestShootMove.unit.y,
        toX: bestShootMove.tile.x,
        toY: bestShootMove.tile.y,
        moveKey: 'coach.move_push_range',
        whyKey: 'coach.why_push_range',
        params: {
          unit: bestShootMove.uDef?.nameKey,
          target: bestShootMove.eDef?.nameKey,
          x: bestShootMove.tile.x,
          y: bestShootMove.tile.y
        },
        accent: '#f59e0b',
        highlightBtnId: null
      };
    }
  }

  // 9. TACTICAL ADVANCE & ANTI-STALEMATE PUSH (Preserves Infantry, pushes Strike/Recon/Sappers to finish Enemy HQ!)
  const relaxIndirectPush =
    state.turn >= 3 || visibleEnemies.length <= 2 || Boolean(enemyHqVisible);

  // 9A. Paratrooper Turn-1 Paradrop onto a safe high-value flank cover tile near enemy rear (Turn 1 only per deployParatrooper rules!)
  if (state.turn === 1) {
    const para = playerUnits.find(
      (u) => u.typeId === 'par' && !u.moved && (u.ap || 0) >= GAME_CONSTANTS.PARADROP_AP_COST
    );
    if (para) {
      const dropGoal =
        visibleEnemies.find((e) => ['mrl', 'ew', 'mor', 'supply_truck'].includes(e.typeId)) ||
        coachGetEnemyRearCenter(state);
      let bestDrop = null;
      for (let y = 1; y < Math.max(4, state.height - 3); y++) {
        for (let x = 1; x < state.width - 1; x++) {
          const tile = getTile(state, x, y);
          if (!tile || getUnitAt(state, x, y)) continue;
          if (!Number.isFinite(MapEngine.getMoveCost(state, para, x, y))) continue;
          const th = coachTileThreatInfo(state, x, y, para, threatMap, visibleEnemies);
          if (th.directShooterCount > 0 || th.shooterCount > 0) continue;
          if (!th.isCover) continue;
          const dGoal = manhattanDist(x, y, dropGoal.x, dropGoal.y);
          if (dGoal < 3 || dGoal > 6) continue;
          const sc =
            th.cover * 120 -
            Math.abs(dGoal - 4) * 14 +
            (tile.type === 'building' ? 40 : tile.type === 'trench' ? 28 : tile.type === 'forest' ? 18 : 0) -
            coachCountAdjacentAllies(playerUnits, x, y, para.uid) * 10;
          if (!bestDrop || sc > bestDrop.score) {
            bestDrop = { x, y, score: sc };
          }
        }
      }
      if (bestDrop) {
        const pDef = getTypeDef(para);
        return {
          kind: 'paradrop',
          unitId: para.uid,
          unitNameKey: pDef?.nameKey || 'unit.par.name',
          fromX: para.x,
          fromY: para.y,
          toX: bestDrop.x,
          toY: bestDrop.y,
          moveKey: 'coach.move_paradrop',
          whyKey: 'coach.why_paradrop',
          params: { unit: pDef?.nameKey || 'unit.par.name', x: bestDrop.x, y: bestDrop.y },
          accent: '#38bdf8',
          highlightBtnId: null
        };
      }
    }
  }

  const walkDistCache = new Map();
  const getWalkDist = (gx, gy, chassis) => {
    const key = `${gx},${gy},${chassis}`;
    if (!walkDistCache.has(key)) {
      walkDistCache.set(key, coachBuildWalkDistMap(state, gx, gy, chassis));
    }
    return walkDistCache.get(key);
  };

  let bestMove = null;
  const enemyRearCenter = coachGetEnemyRearCenter(state);
  for (const u of playerUnits) {
    if (u.uid === soleHqGuardUid || u.moved || (u.ap || 0) < 1 || u.typeId === 'supply_truck' || u.status === 'immobilized') continue;
    const uDef = getTypeDef(u);
    const reach = MapEngine.getReachableTiles(state, u) || [];
    if (!reach.length) continue;

    const isInf = COACH_INFANTRY_TYPES.has(u.typeId);
    const isSapper = u.typeId === 'eng';
    const isStrikeRear = COACH_STRIKE_SUPPORT_TYPES.has(u.typeId);
    const isArmorMob = COACH_ARMOR_MOBILE_TYPES.has(u.typeId);
    const isRec = u.typeId === 'rec';
    const isEwOrRer = u.typeId === 'ew' || u.typeId === 'rer_station';

    // If enemies are actively assaulting our HQ (<=6t), rally ground units to defend HQ first!
    const urgentHqThreats = closeHqThreats.filter(
      (e) => playerHq && manhattanDist(e.x, e.y, playerHq.x, playerHq.y) <= 6
    );
    const hqDefenseTarget =
      urgentHqThreats.length > 0 && playerHq
        ? [...urgentHqThreats].sort(
            (a, b) => manhattanDist(a.x, a.y, playerHq.x, playerHq.y) - manhattanDist(b.x, b.y, playerHq.x, playerHq.y)
          )[0]
        : null;
    const unitAnchor =
      hqDefenseTarget && (isInf || isSapper || isArmorMob || isStrikeRear)
        ? { x: hqDefenseTarget.x, y: hqDefenseTarget.y }
        : u.typeId === 'par' && u.y <= 3
          ? enemyHqVisible
            ? { x: enemyHqVisible.x, y: enemyHqVisible.y }
            : enemyRearCenter
          : anchor;

    // True BFS pathfinding distance around rivers, bridges, and urban_block walls!
    const dMap = getWalkDist(unitAnchor.x, unitAnchor.y, uDef?.chassis || 'foot');
    const rawCurWalk = dMap?.[u.y]?.[u.x] ?? 9999;
    const useWalkDist = rawCurWalk < 9000;
    const curDist = useWalkDist ? rawCurWalk : manhattanDist(u.x, u.y, unitAnchor.x, unitAnchor.y);

    const curTile = getTile(state, u.x, u.y);
    const curCover = TERRAIN[curTile?.type]?.cover || 0;
    const rangeInfo = uDef.range > 0 ? CombatSystem.getEffectiveAttackRange(state, u) : { minRange: 0, maxRange: 0 };
    const effRange = rangeInfo.maxRange || 0;

    // Determine whether this unit actually SHOULD move right now
    if (isStrikeRear) {
      const distTrueAnchor = manhattanDist(u.x, u.y, unitAnchor.x, unitAnchor.y);
      const desiredRange =
        visibleEnemies.length === 0
          ? 2 // If nothing is visible, advance to lift fog & spot enemy rear/HQ!
          : Math.max(3, effRange - (u.typeId === 'fpv_fiber' ? 0 : 1));
      if (distTrueAnchor <= desiredRange && (threatMap?.[u.y]?.[u.x] || 0) === 0) continue;
    } else if (isRec) {
      const distTrueAnchor = manhattanDist(u.x, u.y, unitAnchor.x, unitAnchor.y);
      const desiredRecDist = visibleEnemies.length === 0 ? 4 : hasFrontline ? 6 : 4;
      if (distTrueAnchor <= desiredRecDist && (threatMap?.[u.y]?.[u.x] || 0) === 0) continue;
    } else if (isEwOrRer) {
      const targetX = playerHq ? playerHq.x : Math.floor(state.width / 2);
      const targetY = Math.min(state.height - 2, frontlineY + 2);
      if (
        Math.abs(u.y - targetY) <= 1 &&
        Math.abs(u.x - targetX) <= 2 &&
        (threatMap?.[u.y]?.[u.x] || 0) === 0
      ) {
        continue;
      }
    } else if (isInf && u.typeId !== 'par' && state.turn <= 2 && curCover >= 0.4 && visibleEnemies.length > 0 && curDist <= 5) {
      // Debut Infantry Preservation: already anchored in strong cover (building/trench) near enemies -> hold & let drones/arty soften!
      continue;
    }

    for (const m of reach) {
      const tile = getTile(state, m.x, m.y);
      const th = coachTileThreatInfo(state, m.x, m.y, u, threatMap, visibleEnemies);
      const mWalk = dMap?.[m.y]?.[m.x] ?? 9999;
      const distGoal = useWalkDist && mWalk < 9000 ? mWalk : manhattanDist(m.x, m.y, unitAnchor.x, unitAnchor.y);
      const progress = curDist - distGoal;
      const adjAllies = coachCountAdjacentAllies(playerUnits, m.x, m.y, u.uid);
      const isChokepoint = tile?.type === 'bridge' || tile?.type === 'road';
      const crowdPenalty = adjAllies >= 2 ? (isChokepoint ? 18 : 42) : adjAllies === 1 ? 15 : 0;

      // Avoid mud bogging for wheeled vehicles when off-road
      const mudBogPenalty =
        state.weather === 'mud_thaw' && uDef?.chassis === 'wheeled' && !TERRAIN[tile?.type]?.isRoad ? 40 : 0;

      // ROLE-BASED SAFETY GATES (strict in debut, anti-rush keep-back for rear crews, never paralyzed by lone mortar/drone!)
      if (isStrikeRear || isRec || isEwOrRer) {
        if (th.directShooterCount > 0) continue;
        if (!relaxIndirectPush && th.inThreatMap) continue;
        if (hasFrontline && (visibleEnemies.length > 0 || state.turn === 1) && m.y < frontlineY) continue; // Rear units NEVER charge ahead of frontline on Turn 1 or into active enemies!
        if (state.turn <= 2 && coachInEnemyRushDanger(state, m.x, m.y, visibleEnemies)) continue;
        if (th.totalExpectedDmg >= (u.hp || 40) * 0.72) continue;
        // Artillery (MLRS/Mortar with minRange) NEVER drives point-blank into its own dead zone!
        if ((uDef?.minRange || 0) >= 2) {
          const minSafeStandOff = u.typeId === 'mrl' ? 5 : 3;
          if (manhattanDist(m.x, m.y, unitAnchor.x, unitAnchor.y) < minSafeStandOff) continue;
          if (visibleEnemies.some((e) => manhattanDist(m.x, m.y, e.x, e.y) < minSafeStandOff)) continue;
        }
      }
      if (isInf) {
        // Doctrine #1: NEVER march infantry into crossfire or direct open-ground fire (except emergency HQ defense, safe bridge assault, or decisive endgame!)
        const defendingDamagedHq = Boolean(hqDefenseTarget && playerHq && playerHq.hp < playerHq.maxHp);
        const decisiveEndgame = Boolean(
          (state.turn >= 8 && (!hasActiveCombatThreats || (enemyHqVisible && visibleEnemies.length <= 2))) ||
          (state.turn >= 11 && enemyHqVisible && visibleEnemies.length <= 4 && th.totalExpectedDmg < (u.hp || 60) * 0.65)
        );
        const bridgeBreakthrough = Boolean(
          state.turn >= 6 &&
          tile?.type === 'bridge' &&
          progress >= 1 &&
          th.directShooterCount <= 1 &&
          th.totalExpectedDmg < (u.hp || 60) * 0.55
        );
        if (!defendingDamagedHq && !decisiveEndgame && !bridgeBreakthrough && th.isCrossfire) continue;
        if (state.turn <= 2) {
          if (th.isExposedOpen) continue;
          if (!th.isCover && distGoal <= 6 && visibleEnemies.length > 0) continue;
        } else if (!defendingDamagedHq && !decisiveEndgame && !bridgeBreakthrough) {
          if (th.isDirectExposedOpen) continue;
          if (!th.isCover && th.heavyThreat) continue;
        }
      }
      if (isSapper) {
        if (th.isCrossfire || th.isDirectExposedOpen) continue;
        if (hasFrontline && state.turn <= 2 && th.isExposedOpen) continue;
      }
      if (isArmorMob) {
        if (th.totalExpectedDmg >= u.hp * 0.5) continue;
        if (u.typeId === 'tec' && (th.isDirectExposedOpen || th.isCrossfire)) continue;
        // Never fly attack helicopters blindly ahead of frontline into hidden ATGM ambushes on Turns 1-2!
        if (u.typeId === 'hel' && state.turn <= 2 && hasFrontline && m.y < frontlineY) continue;
        // Keep tanks supported by infantry on Turns 1-2 rather than diving solo into ATGM traps!
        const footAllies = playerUnits.filter((a) => COACH_INFANTRY_TYPES.has(a.typeId));
        if (u.typeId === 'tnk' && state.turn <= 2 && footAllies.length > 0) {
          const footFrontY = Math.min(...footAllies.map((a) => a.y));
          if (m.y < footFrontY - 2) continue;
        }
      }

      let sc = -1e9;
      let whyKey = 'coach.why_advance';

      if (isInf) {
        // ZERO OSCILLATION: never walk backwards just to hop into a rear building!
        // Only require progress >= 2 to leave strong cover when enemies are actively visible nearby.
        if (progress < 0) continue;
        if (progress === 0 && !(th.isStrongCover && curCover < 0.4)) continue;
        if (curCover >= 0.4 && !th.isCover && progress < 2 && visibleEnemies.length > 0 && curDist <= 6) continue;

        sc = progress * 17 - mudBogPenalty - crowdPenalty;
        if (tile?.type === 'building' && curTile?.type !== 'building') {
          sc += 68;
          whyKey = 'coach.why_building';
        } else if ((tile?.type === 'trench' || tile?.type === 'bunker') && curCover < 0.4) {
          sc += 52;
          whyKey = 'coach.why_trench';
        } else if (tile?.type === 'forest' || tile?.type === 'ruins') {
          sc += 34;
        } else if (!th.isCover) {
          sc -= state.turn <= 2 ? 28 : 6;
        }
        if (th.directShooterCount > 0) sc -= 32;
        else if (th.shooterCount > 0) sc -= 12;
        if (u.typeId !== 'par') {
          if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) sc += 14;
          else sc -= state.turn <= 3 ? 14 : 4;
        } else {
          sc += 24; // Paratroopers spearhead enemy rear / HQ capture!
        }
        if (enemyHqVisible && manhattanDist(m.x, m.y, enemyHqVisible.x, enemyHqVisible.y) <= 2) {
          sc += 110;
          whyKey = 'coach.why_finish_hq';
        }
      } else if (isSapper) {
        const vanguardMode =
          !hasFrontline ||
          (enemyHqVisible && manhattanDist(u.x, u.y, enemyHqVisible.x, enemyHqVisible.y) <= 8) ||
          visibleEnemies.length === 0;
        if (vanguardMode) {
          if (progress <= 0 && !(progress === 0 && th.isStrongCover && curCover < 0.4)) continue;
          sc = progress * 19 + (th.isCover ? 40 : -6) - crowdPenalty;
          if (tile?.type === 'building' || tile?.type === 'trench' || tile?.type === 'ruins') sc += 25;
          if (enemyHqVisible && manhattanDist(m.x, m.y, enemyHqVisible.x, enemyHqVisible.y) <= 3) sc += 90;
          if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) sc += 10;
          whyKey = 'coach.why_sapper_vanguard';
        } else {
          const behind = m.y - frontlineY;
          if (progress <= 0) continue;
          sc = progress * 11 + (th.isCover ? 22 : 0) + (behind >= 0 && behind <= 3 ? 26 : 0) - crowdPenalty;
          if (coachHasCoverShield(state, m.x, m.y)) sc += 16;
          const nearRoad = [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => TERRAIN[getTile(state, m.x + dx, m.y + dy)?.type]?.isRoad);
          if (nearRoad) sc += 18;
          whyKey = 'coach.why_sapper_vanguard';
        }
      } else if (isStrikeRear) {
        if (progress <= 0) continue;
        sc = progress * 18 + (coachHasCoverShield(state, m.x, m.y) ? 30 : 0) + (th.isCover ? 20 : 0) - mudBogPenalty - crowdPenalty;
        if (manhattanDist(m.x, m.y, unitAnchor.x, unitAnchor.y) <= effRange) sc += 45;
        if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) sc += 12;
        if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'mor' || u.typeId === 'mrl') sc += 14;
        whyKey = 'coach.why_push_range';
      } else if (isArmorMob) {
        if (progress <= 0) continue;
        sc = progress * 17 + (th.isCover ? 20 : 0) - th.totalExpectedDmg * 0.65 - mudBogPenalty - crowdPenalty;
        if (manhattanDist(m.x, m.y, unitAnchor.x, unitAnchor.y) <= effRange) sc += 34;
        if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) sc += 12;
        if (u.typeId === 'hel') sc += 18;
        whyKey = 'coach.why_advance';
      } else if (isRec) {
        if (progress <= 0) continue;
        sc = progress * 14 + (coachHasCoverShield(state, m.x, m.y) ? 26 : 0) + (th.isCover ? 22 : 0) - crowdPenalty;
        if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) sc += 10;
        whyKey = 'coach.why_recon';
      } else if (isEwOrRer) {
        const targetX = playerHq ? playerHq.x : Math.floor(state.width / 2);
        const targetY = Math.min(state.height - 2, frontlineY + 2);
        const dGain =
          manhattanDist(u.x, u.y, targetX, targetY) - manhattanDist(m.x, m.y, targetX, targetY);
        if (dGain <= 0) continue;
        sc = dGain * 15 + (coachHasCoverShield(state, m.x, m.y) ? 28 : 0) - mudBogPenalty - crowdPenalty;
        whyKey = 'coach.why_ew';
      }

      const minMoveThreshold = progress >= 1 ? -65 : -40;
      if (sc > minMoveThreshold && (!bestMove || sc > bestMove.score)) {
        bestMove = { unit: u, uDef, tile: m, score: sc, whyKey };
      }
    }
  }

  if (bestMove) {
    return {
      kind: 'move',
      unitId: bestMove.unit.uid,
      unitNameKey: bestMove.uDef?.nameKey || 'unit.inf.name',
      fromX: bestMove.unit.x,
      fromY: bestMove.unit.y,
      toX: bestMove.tile.x,
      toY: bestMove.tile.y,
      moveKey: 'coach.move_pos',
      whyKey: bestMove.whyKey,
      params: { unit: bestMove.uDef?.nameKey, x: bestMove.tile.x, y: bestMove.tile.y },
      accent: '#4ade80',
      highlightBtnId: null
    };
  }

  // 10. SAPPER FORTIFICATION & MINING (Dig trenches on key lines, lay mines on armor roads!)
  let existingPlayerMines = 0;
  for (let y = 0; y < state.height; y++) {
    for (let x = 0; x < state.width; x++) {
      if (state.grid?.[y]?.[x]?.type === 'minefield' && state.grid[y][x].mineOwner === 'player') {
        existingPlayerMines++;
      }
    }
  }

  for (const eng of playerUnits) {
    if (eng.typeId !== 'eng' || (eng.ap || 0) < 1) continue;
    const eDef = getTypeDef(eng);
    const discount = Array.isArray(eng.traits) && eng.traits.includes('sapper_expert') ? 1 : 0;
    const mineCost = Math.max(1, (GAME_CONSTANTS.LAY_MINE_AP_COST || 1) - discount);
    const trenchCost = Math.max(1, (GAME_CONSTANTS.BUILD_TRENCH_AP_COST || 2) - discount);
    const distAnchor = manhattanDist(eng.x, eng.y, anchor.x, anchor.y);

    // 10A. Lay mine on forward road approach (max 3 mines on map)
    if (existingPlayerMines < 3 && eng.ap >= mineCost && distAnchor <= 9) {
      let bestMine = null;
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
        const nx = eng.x + dx;
        const ny = eng.y + dy;
        const tile = getTile(state, nx, ny);
        if (!tile || getUnitAt(state, nx, ny)) continue;
        if (tile.type !== 'road') continue;
        if (manhattanDist(nx, ny, anchor.x, anchor.y) >= distAnchor) continue;
        bestMine = { x: nx, y: ny };
        break;
      }
      if (bestMine) {
        return {
          kind: 'engineer_mine',
          unitId: eng.uid,
          unitNameKey: eDef?.nameKey || 'unit.eng.name',
          fromX: eng.x,
          fromY: eng.y,
          toX: bestMine.x,
          toY: bestMine.y,
          moveKey: 'coach.move_mine',
          whyKey: 'coach.why_mine',
          params: { unit: eDef?.nameKey || 'unit.eng.name', x: bestMine.x, y: bestMine.y },
          accent: '#38bdf8',
          highlightBtnId: null
        };
      }
    }

    // 10B. Dig trench on contested open ground (skip when storming a visible nearby Enemy HQ!)
    const curTile = getTile(state, eng.x, eng.y);
    const stormingHq = Boolean(enemyHqVisible && manhattanDist(eng.x, eng.y, enemyHqVisible.x, enemyHqVisible.y) <= 7);
    if (
      !stormingHq &&
      eng.ap >= trenchCost &&
      curTile &&
      (curTile.type === 'grass' || curTile.type === 'crater') &&
      distAnchor <= 8 &&
      eng.y <= state.height - 3
    ) {
      return {
        kind: 'engineer_trench',
        unitId: eng.uid,
        unitNameKey: eDef?.nameKey || 'unit.eng.name',
        fromX: eng.x,
        fromY: eng.y,
        toX: eng.x,
        toY: eng.y,
        moveKey: 'coach.move_trench_dig',
        whyKey: 'coach.why_trench_dig',
        params: { unit: eDef?.nameKey || 'unit.eng.name', x: eng.x, y: eng.y },
        accent: '#38bdf8',
        highlightBtnId: null
      };
    }
  }

  // 11. SAFE SUPPLY TRUCK POSITIONING (Follows advancing strike group behind cover within 7-tile HQ leash!)
  const truck = playerUnits.find(
    (u) => u.typeId === 'supply_truck' && u.uid !== soleHqGuardUid && !u.moved && (u.ap || 0) >= 1 && u.status !== 'immobilized'
  );
  if (truck && combatAllies.length > 0) {
    const needyAllies = combatAllies.filter((u) => !u.inSupply || coachIsDepletedForResupply(u));
    const avgAllyY = combatAllies.reduce((s, u) => s + u.y, 0) / combatAllies.length;
    const shouldFollow = needyAllies.length > 0 || truck.y - avgAllyY >= 3.2;

    if (shouldFollow) {
      const frontX = Math.round(combatAllies.reduce((sum, u) => sum + u.x, 0) / combatAllies.length);
      const { truckRadius } = MapEngine.getSupplyParams(state, 'player');
      const scoreTruck = (x, y) => {
        if (coachTileExposed(state, x, y, threatMap, visibleEnemies)) return -1e9;
        if (!MapEngine.getTruckHqDistance(state, 'player', x, y).connected) return -1e9;
        const tTile = getTile(state, x, y);
        let sc = coachHasCoverShield(state, x, y) ? 45 : 0;
        if (state.weather === 'mud_thaw' && !TERRAIN[tTile?.type]?.isRoad) sc -= 35;
        const behind = y - frontlineY;
        if (behind >= 2 && behind <= 4) sc += 32;
        else if (behind <= 0) sc -= 80;
        for (const a of needyAllies) {
          const d = manhattanDist(a.x, a.y, x, y);
          if (coachIsDepletedForResupply(a) && d <= 2) sc += 55;
          else if (d <= truckRadius) sc += 28;
        }
        for (const a of combatAllies) {
          if (manhattanDist(a.x, a.y, x, y) <= truckRadius) sc += 6;
        }
        sc -= Math.abs(x - frontX) * 2.2;
        return sc;
      };
      const curSc = scoreTruck(truck.x, truck.y);
      let bestSpot = null;
      let bestSc = curSc;
      for (const m of MapEngine.getReachableTiles(state, truck) || []) {
        const sc = scoreTruck(m.x, m.y);
        if (sc > bestSc) {
          bestSc = sc;
          bestSpot = m;
        }
      }
      if (bestSpot && bestSc >= curSc + 15) {
        const tDef = getTypeDef(truck);
        return {
          kind: 'move',
          unitId: truck.uid,
          unitNameKey: tDef?.nameKey || 'unit.supply_truck.name',
          fromX: truck.x,
          fromY: truck.y,
          toX: bestSpot.x,
          toY: bestSpot.y,
          moveKey: 'coach.move_truck',
          whyKey: 'coach.why_truck',
          params: { unit: tDef?.nameKey, x: bestSpot.x, y: bestSpot.y },
          accent: '#4ade80',
          highlightBtnId: null
        };
      }
    }
  }

  // 11.5 ANTI-STALEMATE OBJECTIVE PUSH (Turn 6+: if a combat squad still has AP & moves, never stall passively!)
  if ((state.turn || 1) >= 6) {
    const aliveEnemies = getAliveUnits(state, 'enemy');
    const targetAnchor =
      aliveEnemies.find((e) => e.typeId === 'hq_bunker') ||
      aliveEnemies[0] ||
      null;
    if (targetAnchor) {
      for (const u of combatAllies) {
        if (u.uid === soleHqGuardUid || u.moved || u.acted || (u.ap || 0) < 1 || u.status === 'immobilized') continue;
        if (u.ammo === 0 || u.battery === 0) continue;
        const d = getTypeDef(u);
        if (!d || d.staticObj || (d.damage || 0) <= 0) continue;
        const moves = MapEngine.getReachableTiles(state, u) || [];
        if (!moves.length) continue;
        const curDist = manhattanDist(u.x, u.y, targetAnchor.x, targetAnchor.y);
        let bestTile = null;
        let bestScore = -1e9;
        for (const m of moves) {
          const nd = manhattanDist(m.x, m.y, targetAnchor.x, targetAnchor.y);
          if (nd >= curDist) continue;
          const tile = getTile(state, m.x, m.y);
          const cover = (TERRAIN[tile?.type]?.cover || 0) * 30;
          const risk = (threatMap?.[m.y]?.[m.x] || 0) * 18;
          const sc = (curDist - nd) * 24 + cover - risk;
          if (sc > bestScore) {
            bestScore = sc;
            bestTile = m;
          }
        }
        if (bestTile) {
          return {
            kind: 'move',
            unitId: u.uid,
            unitNameKey: d.nameKey,
            fromX: u.x,
            fromY: u.y,
            toX: bestTile.x,
            toY: bestTile.y,
            moveKey: 'coach.move_push_range',
            whyKey: 'coach.why_push_range',
            params: { unit: d.nameKey, x: bestTile.x, y: bestTile.y },
            accent: '#4ade80',
            highlightBtnId: null
          };
        }
      }
    }
  }

  // 12. End Turn when all actionable squads completed orders and rear units are safe
  return {
    kind: 'end_turn',
    unitId: null,
    fromX: null,
    fromY: null,
    toX: null,
    toY: null,
    moveKey: 'coach.move_end_turn',
    whyKey: 'coach.why_end_turn',
    params: {},
    accent: '#fbbf24',
    highlightBtnId: 'btn-end-turn'
  };
}

/**
 * Pure deterministic RC3.9 Staff Advisor Validator:
 * Verifies every recommendation directly against real core engine checks:
 *  - Move orders: passable, unoccupied, inside MapEngine.getReachableTiles AND MapEngine.findPath <= unit.ap.
 *  - Attack orders: AP/ammo/battery, effective range, clean LOS (for direct-fire), CombatSystem.previewAttack.valid
 *    AND present in CombatSystem.getValidAttackTargets.
 *  - HQ / Recon / EW / Resupply / Engineer: real availability & bounds.
 * @param {object} state
 * @param {object|null} advice
 * @returns {boolean}
 */
export function validateStaffAdvice(state, advice) {
  if (!state || !advice || typeof advice !== 'object') return false;
  const kind = advice.kind;
  if (kind === 'end_turn' || kind === 'next_unit' || kind === 'toggle_flir') return true;

  if (kind === 'hq_satellite' || kind === 'hq_artillery' || kind === 'hq_missile') {
    if (!CombatSystem.canUseHqSupport(state, 'player', kind)) return false;
    return advice.toX != null && advice.toY != null && isInBounds(state, advice.toX, advice.toY);
  }

  const unit = advice.unitId != null ? getUnitById(state, advice.unitId) : null;
  if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return false;
  if (unit.typeId === 'supply_truck') return false;
  const uDef = getTypeDef(unit);
  if (!uDef) return false;

  const hasDest = advice.toX != null && advice.toY != null && isInBounds(state, advice.toX, advice.toY);

  // 1. Move-like orders: strict passability, occupancy, reachability & A* path cost <= AP check
  if (kind === 'move' || kind === 'hq_capture' || kind === 'truck' || kind === 'advance' || kind === 'push_range') {
    if (!hasDest) return false;
    if (uDef.staticObj || unit.status === 'immobilized' || (unit.ap || 0) <= 0) return false;
    if (advice.toX === unit.x && advice.toY === unit.y) return false;
    const occ = getUnitAt(state, advice.toX, advice.toY);
    if (occ && occ.uid !== unit.uid) return false;
    const reach = MapEngine.getReachableTiles(state, unit) || [];
    if (!reach.some((m) => m.x === advice.toX && m.y === advice.toY)) return false;
    const pathRes = MapEngine.findPath(state, unit, advice.toX, advice.toY);
    if (!pathRes || !pathRes.reachable || pathRes.cost > (unit.ap || 0) + 1e-6) return false;
    return true;
  }

  // 2. Attack / FPV orders: validate through the EXACT same final attack admissibility gate
  //    as the player click handler (range, position, LOS, EW jam, ammo, battery, AP, visibility)!
  if (kind === 'attack' || kind === 'fpv') {
    if (!hasDest) return false;
    const gate = CombatSystem.canExecutePlayerAttack(state, unit, advice.toX, advice.toY, { rejectJammed: true });
    if (!gate || !gate.valid) return false;
    return true;
  }

  // 3. Recon orders
  if (kind === 'recon') {
    if (!hasDest) return false;
    if (unit.acted || (unit.ap || 0) < (GAME_CONSTANTS.RECON_AP_COST || 1)) return false;
    if (unit.battery != null && unit.battery <= 0) return false;
    if (unit.ammo != null && unit.ammo <= 0) return false;
    return true;
  }

  // 4. Resupply orders
  if (kind === 'resupply') {
    if ((unit.ap || 0) < 1 || (unit.resupplyCharges ?? 0) <= 0) return false;
    const ally = advice.targetId != null
      ? getUnitById(state, advice.targetId)
      : (hasDest ? getUnitAt(state, advice.toX, advice.toY) : null);
    if (!ally || !ally.alive || ally.team !== 'player') return false;
    const r = uDef.supplyRadius || 2;
    return manhattanDist(unit.x, unit.y, ally.x, ally.y) <= r;
  }

  // 5. EW / SIGINT / Engineer / Paradrop
  if (kind === 'ew' || kind === 'sigint') {
    return !unit.acted && (unit.ap || 0) >= 1;
  }
  if (kind === 'engineer_mine' || kind === 'engineer_trench' || kind === 'engineer_disarm' || kind === 'engineer_repair' || kind === 'repair') {
    return !unit.acted && (unit.ap || 0) >= 1 && hasDest;
  }
  if (kind === 'paradrop') {
    return !unit.moved && (unit.ap || 0) >= (GAME_CONSTANTS.PARADROP_AP_COST || 2) && hasDest && !getUnitAt(state, advice.toX, advice.toY);
  }

  return true;
}

function buildValidatedCoreFallbackAdvice(state) {
  const playerUnits = getAliveUnits(state, 'player').filter((u) => {
    const d = getTypeDef(u);
    return d && !d.staticObj && u.embarkedInId == null && u.typeId !== 'supply_truck' && (u.ap || 0) > 0;
  });
  const visibleEnemies = getAliveUnits(state, 'enemy').filter((e) => {
    if (e.embarkedInId != null) return false;
    return e.spotted || (state.fog?.player?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true);
  });
  const enemyHqVisible = visibleEnemies.find((e) => e.typeId === 'hq_bunker') || null;
  const anchor = coachGetObjectiveAnchor(state, visibleEnemies, enemyHqVisible);

  // 1. Validated direct/indirect combat strike
  for (const u of playerUnits) {
    if (u.acted || (u.ap || 0) < (GAME_CONSTANTS.ATTACK_AP_COST || 2)) continue;
    const uDef = getTypeDef(u);
    const targets = CombatSystem.getValidAttackTargets(state, u) || [];
    for (const tg of targets) {
      if (!tg.preview?.valid || tg.preview?.jammed || (tg.preview?.expectedDamage || 0) <= 0) continue;
      const eUnit = getUnitAt(state, tg.x, tg.y);
      const eDef = eUnit ? getTypeDef(eUnit) : null;
      const cand = {
        kind: uDef?.category === 'drone' ? 'fpv' : 'attack',
        unitId: u.uid,
        unitNameKey: uDef?.nameKey || u.typeId,
        fromX: u.x,
        fromY: u.y,
        toX: tg.x,
        toY: tg.y,
        moveKey: 'coach.move_attack',
        whyKey: 'coach.why_strike_general',
        params: {
          unit: uDef?.nameKey || u.typeId,
          target: eDef?.nameKey || 'unit.inf.name',
          x: tg.x,
          y: tg.y,
          dmg: Math.round(tg.preview.expectedDamage || uDef?.damage || 20)
        },
        accent: '#f59e0b',
        highlightBtnId: null
      };
      if (validateStaffAdvice(state, cand)) return cand;
    }
  }

  // 2. Validated reachable movement toward objective
  for (const u of playerUnits) {
    if (u.status === 'immobilized') continue;
    const uDef = getTypeDef(u);
    const reach = MapEngine.getReachableTiles(state, u) || [];
    if (!reach.length) continue;
    let bestTile = null;
    let bestDist = Infinity;
    for (const m of reach) {
      if (getUnitAt(state, m.x, m.y)) continue;
      const d = manhattanDist(m.x, m.y, anchor.x, anchor.y);
      if (d < bestDist) {
        bestDist = d;
        bestTile = m;
      }
    }
    if (bestTile) {
      const cand = {
        kind: 'move',
        unitId: u.uid,
        unitNameKey: uDef?.nameKey || u.typeId,
        fromX: u.x,
        fromY: u.y,
        toX: bestTile.x,
        toY: bestTile.y,
        moveKey: 'coach.move_pos',
        whyKey: 'coach.why_advance',
        params: { unit: uDef?.nameKey || u.typeId, x: bestTile.x, y: bestTile.y },
        accent: '#4ade80',
        highlightBtnId: null
      };
      if (validateStaffAdvice(state, cand)) return cand;
    }
  }

  return {
    kind: 'end_turn',
    unitId: null,
    fromX: null,
    fromY: null,
    toX: null,
    toY: null,
    moveKey: 'coach.move_end_turn',
    whyKey: 'coach.why_end_turn',
    params: {},
    accent: '#fbbf24',
    highlightBtnId: 'btn-end-turn'
  };
}

export function computeBestPlayerMove(state) {
  if (!state || state.over || state.activeTeam !== 'player') return null;
  const raw = _computeBestPlayerMoveRaw(state);
  if (raw && validateStaffAdvice(state, raw)) {
    return raw;
  }
  return buildValidatedCoreFallbackAdvice(state);
}

// ═══════════════════════════════════════════════════════════════════════════
// RC4.12 CORE DETERMINISTIC AUTO-SUPPLY TRUCK PLANNER (100% pure src/core/)
// Strict priority:
//   Tier 0: ammo === 0 AND (fpv_fiber | mor) — highest priority!
//   Tier 1: ammo === 0 (any other combat unit, by proximity)
//   Tier 2: partial ammo/battery (< max) or immobilized
//   Tier 3: damaged HP (< maxHp) or wounded
// ═══════════════════════════════════════════════════════════════════════════

export function getAutoSupplyPriority(ally, truckUid = null) {
  if (!ally || !ally.alive || ally.embarkedInId != null) return null;
  if (truckUid != null && getUid(ally) === truckUid) return null;
  if (ally.typeId === 'supply_truck') return null;
  const aDef = getTypeDef(ally);
  if (!aDef || aDef.staticObj) return null;

  const curAmmo = ally.ammo ?? ally.maxAmmo;
  const dryAmmo = ally.maxAmmo != null && ally.maxAmmo > 0 && curAmmo <= 0;
  const lowAmmo = ally.maxAmmo != null && ally.maxAmmo > 0 && curAmmo < ally.maxAmmo;
  const lowBat = ally.maxBattery != null && ally.maxBattery > 0 && (ally.battery ?? ally.maxBattery) < ally.maxBattery;
  const damagedHp = (ally.maxHp || 0) > 0 && (ally.hp ?? ally.maxHp) < ally.maxHp;
  const needsMed = Boolean(ally.hasWounded);
  const immobilized = ally.status === 'immobilized';

  if (!dryAmmo && !lowAmmo && !lowBat && !damagedHp && !needsMed && !immobilized) {
    return null;
  }

  const subRank =
    ally.typeId === 'fpv_fiber' ? 0 :
    ally.typeId === 'fpv' ? 1 :
    ally.typeId === 'mor' ? 2 :
    (ally.typeId === 'atg' || ally.typeId === 'mrl') ? 3 : 4;

  const isFpvOrMor = ally.typeId === 'fpv_fiber' || ally.typeId === 'fpv' || ally.typeId === 'mor';
  let tier = 3;
  if (dryAmmo) {
    tier = isFpvOrMor ? 0 : 1;
  } else if (lowAmmo || lowBat || immobilized) {
    // Low-ammo / low-battery FPV drones (`fpv`, `fpv_fiber`) get elevated priority so supply trucks reliably reach them!
    tier = (ally.typeId === 'fpv_fiber' || ally.typeId === 'fpv') ? 1 : 2;
  }

  return {
    tier,
    subRank,
    dryAmmo,
    lowAmmo,
    lowBat,
    damagedHp,
    needsMed,
    immobilized
  };
}

export function buildTruckDistanceFieldToTarget(state, truck, targetX, targetY, resupplyRadius = 3) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const dist = new Float64Array(W * H);
  dist.fill(Infinity);
  if (!state || !truck) return dist;

  const visited = new Uint8Array(W * H);
  const team = truck.team || 'player';
  const truckUid = getUid(truck);
  const open = [];

  for (let gy = Math.max(0, targetY - resupplyRadius); gy <= Math.min(H - 1, targetY + resupplyRadius); gy++) {
    for (let gx = Math.max(0, targetX - resupplyRadius); gx <= Math.min(W - 1, targetX + resupplyRadius); gx++) {
      if (manhattanDist(gx, gy, targetX, targetY) > resupplyRadius) continue;
      const stepC = MapEngine.getMoveCost(state, truck, gx, gy);
      if (!Number.isFinite(stepC)) continue;
      const idx = gy * W + gx;
      dist[idx] = 0;
      open.push(idx);
    }
  }
  if (open.length === 0 && isInBounds(state, targetX, targetY)) {
    const tIdx = targetY * W + targetX;
    dist[tIdx] = 0;
    open.push(tIdx);
  }

  let steps = 0;
  const maxSteps = W * H * 4;
  while (open.length > 0 && steps++ < maxSteps) {
    let bestPos = 0;
    let bestD = dist[open[0]];
    for (let i = 1; i < open.length; i++) {
      if (dist[open[i]] < bestD) {
        bestD = dist[open[i]];
        bestPos = i;
      }
    }
    const uIdx = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();
    if (visited[uIdx]) continue;
    visited[uIdx] = 1;

    const ux = uIdx % W;
    const uy = (uIdx - ux) / W;
    for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
      const nx = ux + dx;
      const ny = uy + dy;
      if (!isInBounds(state, nx, ny)) continue;
      const nIdx = ny * W + nx;
      if (visited[nIdx]) continue;
      const tl = getTile(state, nx, ny);
      if (!tl) continue;
      if (
        tl.type === 'minefield' &&
        tl.mineOwner !== team &&
        Array.isArray(tl.mineDetectedBy) &&
        tl.mineDetectedBy.includes(team)
      ) {
        continue;
      }
      const occ = getUnitAt(state, nx, ny);
      if (occ && occ.alive && getUid(occ) !== truckUid && occ.team !== team) continue;
      const stepCost = MapEngine.getMoveCost(state, truck, nx, ny);
      if (!Number.isFinite(stepCost)) continue;
      const allyJamPen = (occ && occ.alive && getUid(occ) !== truckUid && occ.team === team) ? 0.12 : 0;
      const nd = bestD + stepCost + allyJamPen;
      if (nd < dist[nIdx]) {
        dist[nIdx] = nd;
        open.push(nIdx);
      }
    }
  }
  return dist;
}

function _isTruckTileUnderVisibleDirectFireCore(state, gx, gy, team, visibleEnemies) {
  for (let i = 0; i < visibleEnemies.length; i++) {
    const enemy = visibleEnemies[i];
    const uType = getTypeDef(enemy);
    if (!uType || (uType.damage || 0) <= 0 || (uType.range || 0) >= 50) continue;
    if (enemy.ammo != null && enemy.ammo <= 0) continue;
    if (enemy.battery != null && enemy.battery <= 0) continue;
    const d = manhattanDist(enemy.x, enemy.y, gx, gy);
    if (d <= 1) return true;
    const isIndirectOrDrone = Boolean(
      uType.category === 'drone' ||
      uType.abilities?.includes('indirect') ||
      uType.chassis === 'air_low' ||
      uType.chassis === 'air_high'
    );
    if (isIndirectOrDrone) continue;
    let maxR = uType.range || 1;
    if (!enemy.inSupply && maxR > 2) maxR = Math.max(2, maxR - 1);
    const minR = uType.minRange || 0;
    if (d >= minR && d <= maxR && MapEngine.hasLos(state, enemy.x, enemy.y, gx, gy)) {
      return true;
    }
  }
  return false;
}

function _normalizeTruckMovePath(state, truck, cand) {
  if (!cand) return null;
  if (Array.isArray(cand.path) && cand.path.length >= 2) {
    return cand;
  }
  const fp = MapEngine.findPath?.(state, truck, cand.x, cand.y);
  const path = Array.isArray(fp?.path) && fp.path.length >= 2
    ? fp.path
    : [{ x: truck.x, y: truck.y }, { x: cand.x, y: cand.y }];
  return { ...cand, path };
}

export function planCoreAutoSupplyTurn(state, truck, opts = {}) {
  const rearSupplyAuto = opts.rearSupplyAuto !== false;
  const empty = {
    skipZeroSec: true,
    stoppedByToggle: false,
    move: null,
    resupplyTargets: [],
    waitBehindCover: false
  };
  if (!state || !truck || !truck.alive) return empty;
  if (!rearSupplyAuto) return { ...empty, stoppedByToggle: true };

  const truckPool = truck.supplyPool ?? truck.resupplyCharges;
  if (typeof truckPool === 'number' && truckPool <= 0) return empty;

  const team = truck.team || 'player';
  const oppTeam = getOppTeam(team);
  const truckUid = getUid(truck);
  const resupplyRadius = opts.resupplyRadius ?? 3;
  const maxTargets = opts.maxTargets ?? 2;
  const maxCharges = typeof truckPool === 'number'
    ? Math.min(maxTargets, truckPool)
    : maxTargets;

  const ownUnits = getAliveUnits(state, team);
  const needyEntries = [];
  for (let i = 0; i < ownUnits.length; i++) {
    const ally = ownUnits[i];
    const prio = getAutoSupplyPriority(ally, truckUid);
    if (!prio) continue;
    needyEntries.push({
      unit: ally,
      prio,
      dist: manhattanDist(truck.x, truck.y, ally.x, ally.y)
    });
  }
  if (needyEntries.length === 0) return empty;

  // Strict RC4.12 priority order:
  //   Tier 0: ammo === 0 AND (fpv_fiber | mor)
  //   Tier 1: ammo === 0 (other combat units by proximity)
  //   Tier 2: partial ammo/battery or immobilized
  //   Tier 3: damaged HP / wounded
  needyEntries.sort(
    (a, b) =>
      (a.prio.tier - b.prio.tier) ||
      (a.dist - b.dist) ||
      (a.prio.subRank - b.prio.subRank) ||
      (getUid(a.unit) - getUid(b.unit))
  );

  const needyUnits = needyEntries.map((e) => e.unit);
  const prioByUid = new Map(needyEntries.map((e) => [getUid(e.unit), e.prio]));
  const leadEntry = needyEntries[0];
  const leadNeedy = leadEntry.unit;
  const topTier = leadEntry.prio.tier;
  const hasDryAmmo = topTier <= 1;

  const filterTargetsForPool = (candidatesInRange) => {
    if (!candidatesInRange.length) return [];
    if (hasDryAmmo && typeof truckPool === 'number' && truckPool <= 2) {
      const dryOnly = candidatesInRange.filter((u) => (prioByUid.get(getUid(u))?.tier ?? 99) <= 1);
      if (dryOnly.length > 0) return dryOnly.slice(0, maxCharges);
    }
    return candidatesInRange.slice(0, maxCharges);
  };

  // 1) Already within resupply distance of a top-priority needy ally -> resupply right here (0 twitching!)
  const alreadyInRange = needyUnits.filter((a) => manhattanDist(truck.x, truck.y, a.x, a.y) <= resupplyRadius);
  if (alreadyInRange.some((a) => (prioByUid.get(getUid(a))?.tier ?? 99) <= topTier)) {
    return {
      skipZeroSec: false,
      stoppedByToggle: false,
      move: null,
      resupplyTargets: filterTargetsForPool(alreadyInRange),
      waitBehindCover: false
    };
  }

  // 2) Build candidate reachable lists: safe > passable (no enemy adj) > urgent (ammo === 0 last-resort)
  const fogGrid = state.fog?.[getFogKey(team)];
  const visibleEnemies = getAliveUnits(state, oppTeam).filter(
    (e) => e && e.alive && e.embarkedInId == null && Boolean(e.spotted || (fogGrid?.[e.y]?.[e.x] === 0 && e.concealedFor?.[team] !== true))
  );

  const rawReach = MapEngine.getReachableTiles(state, truck) || [];
  const urgentCandidates = [{ x: truck.x, y: truck.y, cost: 0, path: [{ x: truck.x, y: truck.y }] }];
  const defaultPassable = [{ x: truck.x, y: truck.y, cost: 0, path: [{ x: truck.x, y: truck.y }] }];
  const defaultSafe = [{ x: truck.x, y: truck.y, cost: 0, path: [{ x: truck.x, y: truck.y }] }];

  for (let i = 0; i < rawReach.length; i++) {
    const m = rawReach[i];
    if (!m || (m.x === truck.x && m.y === truck.y)) continue;
    const tl = getTile(state, m.x, m.y);
    if (tl?.type === 'minefield' && tl.mineOwner !== team && Array.isArray(tl.mineDetectedBy) && tl.mineDetectedBy.includes(team)) {
      continue;
    }
    const occ = getUnitAt(state, m.x, m.y);
    if (occ && occ.alive && getUid(occ) !== truckUid) continue;

    const cand = _normalizeTruckMovePath(state, truck, { x: m.x, y: m.y, cost: m.cost || 1, path: m.path });
    urgentCandidates.push(cand);

    let minEnemyD = Infinity;
    for (let ei = 0; ei < visibleEnemies.length; ei++) {
      const d = manhattanDist(m.x, m.y, visibleEnemies[ei].x, visibleEnemies[ei].y);
      if (d < minEnemyD) minEnemyD = d;
    }
    if (minEnemyD > 1) {
      defaultPassable.push(cand);
      const reqDist = (tl?.type === 'road' || tl?.type === 'bridge') ? 4 : 3;
      if (minEnemyD >= reqDist && !_isTruckTileUnderVisibleDirectFireCore(state, m.x, m.y, team, visibleEnemies)) {
        defaultSafe.push(cand);
      }
    }
  }

  const safeCandidates = Array.isArray(opts.safeCandidates) ? opts.safeCandidates : defaultSafe;
  const passableCandidates = Array.isArray(opts.passableCandidates) ? opts.passableCandidates : defaultPassable;

  const isCover = (gx, gy) => {
    const tl = getTile(state, gx, gy);
    if (!tl) return false;
    if (typeof opts.isCoverTileFn === 'function') return Boolean(opts.isCoverTileFn(tl));
    return tl.type === 'building' || tl.type === 'ruins' || tl.type === 'trench' || tl.type === 'bunker' || tl.type === 'forest';
  };
  const isAdjBldg = (gx, gy) => {
    if (typeof opts.isAdjBuildingFn === 'function') return Boolean(opts.isAdjBuildingFn(state, gx, gy));
    for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
      const tl = getTile(state, gx + dx, gy + dy);
      if (tl && (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker')) return true;
    }
    return false;
  };

  // 3) Direct 1-turn delivery to top-priority needy ally (safe -> passable -> urgent if ammo===0)
  const pickDeliveryFrom = (candidates, reqTier) => {
    let best = null;
    let bestScore = -1e9;
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const inRange = needyUnits.filter((a) => manhattanDist(cand.x, cand.y, a.x, a.y) <= resupplyRadius);
      if (!inRange.length) continue;
      const coversTier = inRange.some((a) => (prioByUid.get(getUid(a))?.tier ?? 99) <= reqTier);
      if (!coversTier) continue;
      const coversLead = inRange.some((a) => getUid(a) === getUid(leadNeedy));
      const chosen = filterTargetsForPool(inRange);
      const bldgShield = isAdjBldg(cand.x, cand.y) ? 20 : 0;
      const coverBonus = isCover(cand.x, cand.y) ? 16 : 0;
      const dLead = manhattanDist(cand.x, cand.y, leadNeedy.x, leadNeedy.y);
      const score = (coversLead ? 500 : 0) + chosen.length * 120 + bldgShield + coverBonus - dLead * 6 - (cand.cost || 0) * 4;
      if (score > bestScore) {
        bestScore = score;
        best = { cand, targets: chosen };
      }
    }
    return best;
  };

  const bestDelivery =
    pickDeliveryFrom(safeCandidates, topTier) ||
    pickDeliveryFrom(passableCandidates, topTier) ||
    (hasDryAmmo ? pickDeliveryFrom(urgentCandidates, topTier) : null);

  if (bestDelivery) {
    const mv = (bestDelivery.cand.x !== truck.x || bestDelivery.cand.y !== truck.y)
      ? _normalizeTruckMovePath(state, truck, bestDelivery.cand)
      : null;
    return {
      skipZeroSec: false,
      stoppedByToggle: false,
      move: mv,
      resupplyTargets: bestDelivery.targets,
      waitBehindCover: false
    };
  }

  // 4) Multi-turn shortest safe path approach: try needy units in strict priority order so truck NEVER freezes at base!
  const W = state.width || 18;
  for (let ni = 0; ni < needyEntries.length; ni++) {
    const targetEntry = needyEntries[ni];
    const targetUnit = targetEntry.unit;
    const targetDry = targetEntry.prio.tier <= 1;
    const distField = buildTruckDistanceFieldToTarget(state, truck, targetUnit.x, targetUnit.y, resupplyRadius);
    const curPathDist = distField[truck.y * W + truck.x];
    const curManhattan = manhattanDist(truck.x, truck.y, targetUnit.x, targetUnit.y);

    const pickApproachFrom = (candidates) => {
      let best = null;
      let bestFieldD = curPathDist;
      let bestManh = curManhattan;
      let bestCover = -1;
      let bestCost = Infinity;
      for (let i = 0; i < candidates.length; i++) {
        const cand = candidates[i];
        if (cand.x === truck.x && cand.y === truck.y) continue;
        const fd = distField[cand.y * W + cand.x];
        const md = manhattanDist(cand.x, cand.y, targetUnit.x, targetUnit.y);
        const getsCloserByField = Number.isFinite(fd) && (fd < curPathDist - 1e-6);
        const getsCloserByManh = !Number.isFinite(curPathDist) && md < curManhattan;
        if (!getsCloserByField && !getsCloserByManh) continue;
        const cov = (isAdjBldg(cand.x, cand.y) ? 2 : 0) + (isCover(cand.x, cand.y) ? 1 : 0);
        const cost = cand.cost || 0;
        const better =
          (Number.isFinite(fd) && fd < bestFieldD - 1e-6) ||
          (Math.abs(fd - bestFieldD) <= 1e-6 && (md < bestManh || (md === bestManh && (cov > bestCover || (cov === bestCover && cost < bestCost)))));
        if (better) {
          best = cand;
          bestFieldD = fd;
          bestManh = md;
          bestCover = cov;
          bestCost = cost;
        }
      }
      return best;
    };

    const approachMove =
      pickApproachFrom(safeCandidates) ||
      pickApproachFrom(passableCandidates) ||
      (targetDry ? pickApproachFrom(urgentCandidates) : null);

    if (approachMove) {
      const normMove = _normalizeTruckMovePath(state, truck, approachMove);
      const arrivedInRange = needyUnits.filter((a) => manhattanDist(normMove.x, normMove.y, a.x, a.y) <= resupplyRadius);
      // When driving urgently toward a dry-ammo unit (fpv_fiber / mor), don't waste limited charges on minor HP scratches en route
      const targetsOnWay = targetDry
        ? arrivedInRange.filter((a) => (prioByUid.get(getUid(a))?.tier ?? 99) <= 1)
        : arrivedInRange;
      return {
        skipZeroSec: false,
        stoppedByToggle: false,
        move: normMove,
        resupplyTargets: filterTargetsForPool(targetsOnWay),
        waitBehindCover: false
      };
    }
  }

  return {
    skipZeroSec: false,
    stoppedByToggle: false,
    move: null,
    resupplyTargets: filterTargetsForPool(alreadyInRange),
    waitBehindCover: alreadyInRange.length === 0
  };
}

/**
 * Multi-Stop Deterministic Auto-Supply Route Planner (100% pure src/core/):
 * Plans sequential AoE supply stops within a single Tact-5 turn so the Supply Truck visits
 * multiple needy clusters (explicitly including `fpv` and `fpv_fiber` drones!) in one turn,
 * driving smoothly from stop to stop and replenishing all allies within `resupplyRadius` at each stop.
 */
export function planCoreAutoSupplyRoute(state, truck, opts = {}) {
  const rearSupplyAuto = opts.rearSupplyAuto !== false;
  const empty = {
    skipZeroSec: true,
    stoppedByToggle: false,
    stops: [],
    move: null,
    resupplyTargets: [],
    waitBehindCover: false
  };
  if (!state || !truck || !truck.alive) return empty;
  if (!rearSupplyAuto) return { ...empty, stoppedByToggle: true };

  const truckPool = truck.supplyPool ?? truck.resupplyCharges;
  if (typeof truckPool === 'number' && truckPool <= 0) return empty;

  const team = truck.team || 'player';
  const oppTeam = getOppTeam(team);
  const truckUid = getUid(truck);
  const resupplyRadius = opts.resupplyRadius ?? 3;
  const poolLimit = typeof truckPool === 'number' ? truckPool : 6;
  const baseMaxDeliveryStops = Math.max(
    1,
    Math.min(Number(opts.maxStops) || poolLimit, poolLimit)
  );

  const ownUnits = getAliveUnits(state, team);
  const remaining = [];
  for (let i = 0; i < ownUnits.length; i++) {
    const ally = ownUnits[i];
    const prio = getAutoSupplyPriority(ally, truckUid);
    if (!prio) continue;
    remaining.push({ unit: ally, uid: getUid(ally), prio });
  }
  if (remaining.length === 0) return empty;

  const fogGrid = state.fog?.[getFogKey(team)];
  const visibleEnemies = getAliveUnits(state, oppTeam).filter(
    (e) => e && e.alive && e.embarkedInId == null && Boolean(e.spotted || (fogGrid?.[e.y]?.[e.x] === 0 && e.concealedFor?.[team] !== true))
  );

  const isCover = (gx, gy) => {
    const tl = getTile(state, gx, gy);
    if (!tl) return false;
    return tl.type === 'building' || tl.type === 'ruins' || tl.type === 'trench' || tl.type === 'bunker' || tl.type === 'forest';
  };
  const isAdjBldg = (gx, gy) => {
    for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
      const tl = getTile(state, gx + dx, gy + dy);
      if (tl && (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker')) return true;
    }
    return false;
  };
  const isDryFpvEntry = (e) =>
    Boolean(e && e.prio?.tier === 0 && (e.unit.typeId === 'fpv_fiber' || e.unit.typeId === 'fpv'));

  const origX = truck.x;
  const origY = truck.y;
  const origAp = truck.ap;
  const stops = [];
  let simX = origX;
  let simY = origY;
  let remainingSet = remaining.slice();
  let deliveryStops = 0;

  try {
    let legGuard = 0;
    const maxLegs = 12;
    while (remainingSet.length > 0 && deliveryStops < poolLimit && legGuard++ < maxLegs) {
      const hasDryFpvLeft = remainingSet.some(isDryFpvEntry);
      // Do NOT stop at baseMaxDeliveryStops while any dry FPV (`fpv_fiber`/`fpv`) still needs ammo & cargo remains!
      if (deliveryStops >= baseMaxDeliveryStops && !hasDryFpvLeft) break;

      remainingSet.sort(
        (a, b) =>
          (a.prio.tier - b.prio.tier) ||
          (manhattanDist(simX, simY, a.unit.x, a.unit.y) - manhattanDist(simX, simY, b.unit.x, b.unit.y)) ||
          (a.prio.subRank - b.prio.subRank) ||
          (a.uid - b.uid)
      );

      // If needy squads are already in AoE radius right here, deliver first UNLESS a dry FPV waits elsewhere
      // and current radius only holds low-priority HP scratches (prevent wasting last cargo charge before FPV!).
      const inRangeHere = remainingSet.filter((e) => manhattanDist(simX, simY, e.unit.x, e.unit.y) <= resupplyRadius);
      if (inRangeHere.length > 0) {
        const hereHasCritical = inRangeHere.some((e) => e.prio.tier <= 1);
        const dryFpvOutsideHere = remainingSet.some(
          (e) => isDryFpvEntry(e) && manhattanDist(simX, simY, e.unit.x, e.unit.y) > resupplyRadius
        );
        const canSpareStopHere = !dryFpvOutsideHere || hereHasCritical || (poolLimit - deliveryStops > 1);
        if (canSpareStopHere) {
          const coveredHereUids = new Set(inRangeHere.map((e) => e.uid));
          stops.push({
            move: null,
            toX: simX,
            toY: simY,
            coverUids: [...coveredHereUids],
            isTransitOnly: false
          });
          deliveryStops++;
          remainingSet = remainingSet.filter((e) => !coveredHereUids.has(e.uid));
          if (remainingSet.length === 0 || deliveryStops >= poolLimit) break;
          if (deliveryStops >= baseMaxDeliveryStops && !remainingSet.some(isDryFpvEntry)) break;
        }
      }

      // Compute reachable move candidates from simulated current stop `(simX, simY)`
      truck.x = simX;
      truck.y = simY;
      truck.ap = Math.max(origAp || 0, truck.maxAp || 4);
      const rawReach = MapEngine.getReachableTiles(state, truck) || [];
      const urgentCandidates = [];
      const passableCandidates = [];
      const safeCandidates = [];

      for (let i = 0; i < rawReach.length; i++) {
        const m = rawReach[i];
        if (!m || (m.x === simX && m.y === simY)) continue;
        const tl = getTile(state, m.x, m.y);
        if (tl?.type === 'minefield' && tl.mineOwner !== team && Array.isArray(tl.mineDetectedBy) && tl.mineDetectedBy.includes(team)) {
          continue;
        }
        const occ = getUnitAt(state, m.x, m.y);
        if (occ && occ.alive && getUid(occ) !== truckUid) continue;
        const cand = _normalizeTruckMovePath(state, truck, { x: m.x, y: m.y, cost: m.cost || 1, path: m.path });
        urgentCandidates.push(cand);

        let minEnemyD = Infinity;
        for (let ei = 0; ei < visibleEnemies.length; ei++) {
          const d = manhattanDist(m.x, m.y, visibleEnemies[ei].x, visibleEnemies[ei].y);
          if (d < minEnemyD) minEnemyD = d;
        }
        if (minEnemyD > 1) {
          passableCandidates.push(cand);
          const reqDist = (tl?.type === 'road' || tl?.type === 'bridge') ? 4 : 3;
          if (minEnemyD >= reqDist && !_isTruckTileUnderVisibleDirectFireCore(state, m.x, m.y, team, visibleEnemies)) {
            safeCandidates.push(cand);
          }
        }
      }

      const lead = remainingSet[0];
      const topTier = lead.prio.tier;
      const hasHighPrio = topTier <= 1;
      const dryFpvWaiting = remainingSet.some(isDryFpvEntry);

      const pickStop = (cands, requireDryFpv = false) => {
        let best = null;
        let bestScore = -1e9;
        for (let i = 0; i < cands.length; i++) {
          const c = cands[i];
          const cov = remainingSet.filter((e) => manhattanDist(c.x, c.y, e.unit.x, e.unit.y) <= resupplyRadius);
          if (cov.length === 0) continue;
          const coversDryFpv = cov.some(isDryFpvEntry);
          if (requireDryFpv && !coversDryFpv) continue;
          // When dry FPV is waiting and only 1 cargo charge remains, never burn that charge on non-FPV scratches!
          if (dryFpvWaiting && !coversDryFpv && (poolLimit - deliveryStops <= 1)) continue;
          let prioSum = 0;
          let coversLead = false;
          for (let ci = 0; ci < cov.length; ci++) {
            const it = cov[ci];
            if (it.uid === lead.uid) coversLead = true;
            const isFpv = it.unit.typeId === 'fpv_fiber' || it.unit.typeId === 'fpv';
            prioSum += (4 - it.prio.tier) * 180 + (isFpv ? 220 : 0);
          }
          const score =
            (coversDryFpv ? 900 : 0) +
            (coversLead ? 520 : 0) +
            prioSum +
            cov.length * 130 +
            (isAdjBldg(c.x, c.y) ? 18 : 0) +
            (isCover(c.x, c.y) ? 14 : 0) -
            (c.cost || 0) * 4;
          if (score > bestScore) {
            bestScore = score;
            best = { cand: c, cov };
          }
        }
        return best;
      };

      // Strictly prioritize delivering to any reachable dry FPV (`fpv_fiber`/`fpv`) first!
      const dryFpvDelivery = dryFpvWaiting
        ? (pickStop(safeCandidates, true) || pickStop(passableCandidates, true) || pickStop(urgentCandidates, true))
        : null;

      // Only accept a non-FPV stop if no dry FPV is currently waiting OR we have spare cargo AND this stop covers critical units
      const delivery =
        dryFpvDelivery ||
        (!dryFpvWaiting
          ? (pickStop(safeCandidates, false) || pickStop(passableCandidates, false) || (hasHighPrio ? pickStop(urgentCandidates, false) : null))
          : null);

      if (delivery) {
        const mv = _normalizeTruckMovePath(state, truck, delivery.cand);
        const covUids = new Set(delivery.cov.map((e) => e.uid));
        stops.push({
          move: mv,
          toX: mv.x,
          toY: mv.y,
          coverUids: [...covUids],
          isTransitOnly: false
        });
        deliveryStops++;
        simX = mv.x;
        simY = mv.y;
        remainingSet = remainingSet.filter((e) => !covUids.has(e.uid));
        continue;
      }

      // Otherwise drive an approach/transit leg toward the highest-priority remaining needy squad (e.g. far-flank fpv_fiber!)
      // Transit legs do NOT consume deliveryStops or truckPool!
      const W = state.width || 18;
      let approached = false;
      for (let ri = 0; ri < remainingSet.length; ri++) {
        const tgt = remainingSet[ri];
        const distField = buildTruckDistanceFieldToTarget(state, truck, tgt.unit.x, tgt.unit.y, resupplyRadius);
        const curFd = distField[simY * W + simX];
        const curMd = manhattanDist(simX, simY, tgt.unit.x, tgt.unit.y);
        const pickApp = (cands) => {
          let best = null;
          let bestFd = curFd;
          let bestMd = curMd;
          for (let i = 0; i < cands.length; i++) {
            const c = cands[i];
            const fd = distField[c.y * W + c.x];
            const md = manhattanDist(c.x, c.y, tgt.unit.x, tgt.unit.y);
            const closer = (Number.isFinite(fd) && fd < bestFd - 1e-6) || (!Number.isFinite(curFd) && md < bestMd);
            if (closer) {
              best = c;
              bestFd = fd;
              bestMd = md;
            }
          }
          return best;
        };
        const app =
          pickApp(safeCandidates) ||
          pickApp(passableCandidates) ||
          (tgt.prio.tier <= 1 ? pickApp(urgentCandidates) : null);
        if (app) {
          const mv = _normalizeTruckMovePath(state, truck, app);
          const covOnWay = remainingSet.filter((e) => manhattanDist(mv.x, mv.y, e.unit.x, e.unit.y) <= resupplyRadius);
          const covHasDryFpv = covOnWay.some(isDryFpvEntry);
          const deliverOnWay =
            covOnWay.length > 0 &&
            (!dryFpvWaiting || covHasDryFpv || (covOnWay.some((e) => e.prio.tier <= 1) && (poolLimit - deliveryStops > 1)));
          const covUids = deliverOnWay ? new Set(covOnWay.map((e) => e.uid)) : new Set();
          stops.push({
            move: mv,
            toX: mv.x,
            toY: mv.y,
            coverUids: [...covUids],
            isTransitOnly: !deliverOnWay
          });
          if (deliverOnWay) {
            deliveryStops++;
            remainingSet = remainingSet.filter((e) => !covUids.has(e.uid));
          }
          simX = mv.x;
          simY = mv.y;
          approached = true;
          break;
        }
      }
      if (!approached) break;
    }
  } finally {
    truck.x = origX;
    truck.y = origY;
    truck.ap = origAp;
  }

  if (stops.length === 0) return empty;
  const allCoverUids = new Set();
  for (let i = 0; i < stops.length; i++) {
    for (const uid of stops[i].coverUids) allCoverUids.add(uid);
  }
  const coveredUnits = remaining.filter((e) => allCoverUids.has(e.uid)).map((e) => e.unit);
  return {
    skipZeroSec: false,
    stoppedByToggle: false,
    stops,
    move: stops[0]?.move || null,
    resupplyTargets: coveredUnits,
    waitBehindCover: false
  };
}

export const AIController = Object.freeze({
  AI_OBJECTIVE_WEIGHTS,
  evaluateTacticalSituationForAi,
  resetAiQueue,
  executeNextAiAction,
  runAiTurnSync,
  computeBestPlayerMove,
  validateStaffAdvice,
  getAutoSupplyPriority,
  buildTruckDistanceFieldToTarget,
  planCoreAutoSupplyTurn,
  planCoreAutoSupplyRoute,
  findOpponentClusters,
  evaluateAntiClumpingBonus,
  findBestFireTarget,
  chooseHqArtilleryTarget,
  chooseHqMissileTarget
});

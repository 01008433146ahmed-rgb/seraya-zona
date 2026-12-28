// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Rear-Echelon Advice Guard (filterRearEchelonAdvice)
// Pure presentation-side tactical filter (ZERO src/core/ mutations!):
//   - Strictly forbids Advisor from pushing supply_truck, ew, rer_station,
//     or hq_bunker ahead of friendly combat units, within <3 tiles of fog,
//     or into enemy fire!
//   - On Turns 1–2 prioritizes Satellite Recon / UAV / Infantry / Armor so
//     the Supply Truck is NEVER sent to burn in the center of Bakhmut!
// ═══════════════════════════════════════════════════════════════════════════

import { UNIT_TYPES, TERRAIN, getUnitType } from '../core/config.js?v=7e041e77d854';
import { getAliveUnits, getTile, getUnitAt, getUnitById, isInBounds } from '../core/state.js?v=7e041e77d854';
import { MapEngine } from '../core/map.js?v=7e041e77d854';
import { CombatSystem } from '../core/combat.js?v=7e041e77d854';
import {
  isSquadFreshFullAp,
  sortSquadsByTacticalPriority,
  getSquadTurnPriorityRank,
  shouldSkipSupplyTruckInQueue
} from '../ui/tacticalDirector.js?v=7e041e77d854';

export const REAR_ECHELON_TYPES = Object.freeze(
  new Set(['supply_truck', 'ew', 'rer_station', 'hq_bunker'])
);

export function isRearEchelonUnit(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : (unitOrType?.typeId || unitOrType?.id);
  return REAR_ECHELON_TYPES.has(typeId);
}

function manhattan(ax, ay, bx, by) {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

/**
 * Compute minimum Manhattan distance from tile (tx, ty) to ANY fogged tile (fog.player[y][x] === 1).
 */
export function getMinDistanceToFog(state, tx, ty) {
  const fog = state?.fog?.player;
  if (!fog || !state) return 99;
  const H = state.height || fog.length;
  const W = state.width || (fog[0]?.length || 0);
  let best = 99;
  for (let y = 0; y < H; y++) {
    const row = fog[y];
    if (!row) continue;
    for (let x = 0; x < W; x++) {
      if (row[x] === 1) {
        const d = Math.abs(x - tx) + Math.abs(y - ty);
        if (d < best) best = d;
        if (best === 0) return 0;
      }
    }
  }
  return best;
}

/**
 * Compute forward progress along the vector from friendly HQ/rear toward enemy center.
 */
function getFrontAxis(state) {
  const player = getAliveUnits(state, 'player');
  const enemy = getAliveUnits(state, 'enemy');
  const W = state?.width || 16;
  const H = state?.height || 12;
  const px = player.length ? player.reduce((s, u) => s + u.x, 0) / player.length : W * 0.5;
  const py = player.length ? player.reduce((s, u) => s + u.y, 0) / player.length : H * 0.8;
  const ex = enemy.length ? enemy.reduce((s, u) => s + u.x, 0) / enemy.length : W * 0.5;
  const ey = enemy.length ? enemy.reduce((s, u) => s + u.y, 0) / enemy.length : H * 0.2;
  const dx = ex - px;
  const dy = ey - py;
  const len = Math.hypot(dx, dy) || 1;
  return { fx: dx / len, fy: dy / len, px, py, ex, ey };
}

/**
 * Check if moving a rear-echelon unit to (tx, ty) violates safety doctrine:
 *  - Ahead of friendly frontline combat units
 *  - Closer than 3 tiles to Fog of War
 *  - Inside enemy threat map / direct enemy fire
 */
export function isUnsafeRearEchelonTile(state, tx, ty, threatMap = null) {
  if (!state || tx == null || ty == null) return true;

  // 1. Strictly forbid tiles under enemy threat / direct fire
  const tMap = threatMap || MapEngine.computeThreatMap(state, 'player');
  if ((tMap?.[ty]?.[tx] || 0) > 0) return true;

  const visibleEnemies = getAliveUnits(state, 'enemy').filter((e) => {
    const fogged = state.fog?.player?.[e.y]?.[e.x] === 1;
    return e.spotted || (!fogged && !e.concealedFor?.player);
  });
  for (const e of visibleEnemies) {
    const eDef = getUnitType(e.typeId);
    const eRange = Math.max(2, eDef?.range || 2);
    if (manhattan(tx, ty, e.x, e.y) <= eRange + 1) return true;
  }

  // 2. Strictly forbid tiles closer than 3 tiles to Fog of War
  const fogDist = getMinDistanceToFog(state, tx, ty);
  if (fogDist < 3) return true;

  // 3. Strictly forbid moving ahead of friendly frontline combat squads
  const axis = getFrontAxis(state);
  const combatAllies = getAliveUnits(state, 'player').filter((u) => {
    if (isRearEchelonUnit(u) || u.embarkedInId != null) return false;
    const d = getUnitType(u.typeId);
    return d && !d.staticObj && (d.damage || 0) > 0;
  });
  if (combatAllies.length > 0) {
    let maxFrontProj = -Infinity;
    for (const a of combatAllies) {
      const proj = (a.x - axis.px) * axis.fx + (a.y - axis.py) * axis.fy;
      if (proj > maxFrontProj) maxFrontProj = proj;
    }
    const tileProj = (tx - axis.px) * axis.fx + (ty - axis.py) * axis.fy;
    // Must stay at least 0.5 tiles behind the combat frontline!
    if (tileProj > maxFrontProj - 0.5) return true;
  }

  return false;
}

/**
 * Pick best safe frontline fallback recommendation when rear-echelon advice is blocked:
 * Priority: 1. HQ Satellite Recon ([9,4] on Bakhmut or densest fog center)
 *           2. Recon UAV scout / spotter
 *           3. Immediate combat strike (Armor / Infantry / Assault / FPV)
 *           4. Safe frontline advance by Armor / Assault / Infantry
 */
function buildSafeFrontlineFallback(state, threatMap) {
  const playerUnits = getAliveUnits(state, 'player');
  const fog = state.fog?.player;

  // 1. HQ Satellite Recon on Turn 1–2 if online & ready
  const playerHq = playerUnits.find((u) => u.typeId === 'hq_bunker');
  const commsOk = !playerHq || (playerHq.alive && playerHq.hp >= Math.ceil((playerHq.maxHp || 450) * 0.5));
  const sat = state.hqSupport?.player?.hq_satellite;
  if (commsOk && sat && (sat.charges || 0) > 0 && (sat.cooldownLeft || 0) === 0 && fog) {
    // Showcase Bakhmut priority sector [9,4] if still fogged
    let bestX = null;
    let bestY = null;
    let bestFogCount = 0;
    if (state.scenarioId === 'bakhmut' && isInBounds(state, 9, 4) && fog[4]?.[9] === 1) {
      bestX = 9;
      bestY = 4;
      bestFogCount = 25;
    } else {
      const axis = getFrontAxis(state);
      const W = state.width || 16;
      const H = state.height || 12;
      for (let y = 2; y < H - 2; y++) {
        for (let x = 2; x < W - 2; x++) {
          if (fog[y]?.[x] !== 1) continue;
          let cnt = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (fog[y + dy]?.[x + dx] === 1) cnt++;
            }
          }
          const nearCenter = 10 - Math.hypot(x - (axis.px + axis.ex) * 0.5, y - (axis.py + axis.ey) * 0.5) * 0.6;
          const sc = cnt + nearCenter;
          if (sc > bestFogCount) {
            bestFogCount = sc;
            bestX = x;
            bestY = y;
          }
        }
      }
    }
    if (bestX != null && bestY != null && bestFogCount >= 5) {
      return {
        kind: 'hq_satellite',
        unitId: null,
        fromX: null,
        fromY: null,
        toX: bestX,
        toY: bestY,
        moveKey: 'coach.move_sat_scan',
        whyKey: 'coach.why_sat_scan',
        params: { x: bestX, y: bestY },
        accent: '#22d3ee',
        highlightBtnId: 'hq-btn-hq_satellite'
      };
    }
  }

  // 2. Recon UAV forward scout
  const reconUav = playerUnits.find((u) => {
    const d = getUnitType(u.typeId);
    return d && (d.abilities || []).includes('recon_drone') && !u.acted && (u.ap || 0) >= 1 && (u.battery == null || u.battery > 0);
  });
  if (reconUav && fog) {
    const rDef = getUnitType(reconUav.typeId);
    const castRange = Math.max(4, (rDef?.vision || 4) + (rDef?.reconRadius || 3));
    const axis = getFrontAxis(state);
    let bestTile = null;
    let bestSc = -1e9;
    for (let y = 1; y < (state.height || 12) - 1; y++) {
      for (let x = 1; x < (state.width || 16) - 1; x++) {
        if (fog[y]?.[x] !== 1) continue;
        const dist = manhattan(reconUav.x, reconUav.y, x, y);
        if (dist > castRange) continue;
        const proj = (x - axis.px) * axis.fx + (y - axis.py) * axis.fy;
        const sc = 30 - Math.abs(dist - Math.min(castRange, 5)) * 3 + proj * 1.5;
        if (sc > bestSc) {
          bestSc = sc;
          bestTile = { x, y };
        }
      }
    }
    if (bestTile) {
      return {
        kind: 'recon',
        unitId: reconUav.uid,
        unitNameKey: rDef?.nameKey || 'unit.rec.name',
        fromX: reconUav.x,
        fromY: reconUav.y,
        toX: bestTile.x,
        toY: bestTile.y,
        moveKey: 'coach.move_recon',
        whyKey: 'coach.why_recon',
        params: { unit: rDef?.nameKey || 'unit.rec.name', x: bestTile.x, y: bestTile.y },
        accent: '#38bdf8',
        highlightBtnId: null
      };
    }
  }

  // 3. Immediate frontline combat strike (never rear-echelon!)
  const combatReady = playerUnits
    .filter((u) => {
      if (isRearEchelonUnit(u) || u.embarkedInId != null) return false;
      const d = getUnitType(u.typeId);
      return d && !d.staticObj && (u.ap || 0) >= 1;
    })
    .sort((a, b) => {
      const rank = (id) =>
        id === 'tnk' ? 0 : id === 'apc' ? 1 : id === 'ass' ? 2 : id === 'inf' ? 3 : id === 'atg' ? 4 : 5;
      return rank(a.typeId) - rank(b.typeId);
    });

  for (const u of combatReady) {
    if (u.acted) continue;
    const targets = CombatSystem.getValidAttackTargets(state, u) || [];
    const validTg = targets.find((tg) => CombatSystem.canExecutePlayerAttack(state, u, tg.x, tg.y, { rejectJammed: true })?.valid);
    if (validTg) {
      const tg = validTg;
      const uDef = getUnitType(u.typeId);
      const eUnit = getUnitAt(state, tg.x, tg.y);
      const eDef = eUnit ? getUnitType(eUnit.typeId) : null;
      return {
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
          dmg: Math.round(tg.expectedDamage || uDef?.damage || 25)
        },
        accent: '#f59e0b',
        highlightBtnId: null
      };
    }
  }

  // 4. Advance armor / assault / infantry toward front into cover
  const axis = getFrontAxis(state);
  for (const u of combatReady) {
    if (u.moved) continue;
    const moves = MapEngine.getReachableTiles(state, u) || [];
    if (!moves.length) continue;
    const uDef = getUnitType(u.typeId);
    const curProj = (u.x - axis.px) * axis.fx + (u.y - axis.py) * axis.fy;
    let bestMove = null;
    let bestSc = -1e9;
    for (const m of moves) {
      if (getUnitAt(state, m.x, m.y)) continue;
      const pCheck = MapEngine.findPath(state, u, m.x, m.y);
      if (!pCheck || !pCheck.reachable || pCheck.cost > (u.ap || 0) + 1e-6) continue;
      const proj = (m.x - axis.px) * axis.fx + (m.y - axis.py) * axis.fy;
      const tile = getTile(state, m.x, m.y);
      const cover = (TERRAIN[tile?.type]?.cover || 0) * 40;
      const risk = (threatMap?.[m.y]?.[m.x] || 0) * 20;
      const sc = (proj - curProj) * 22 + cover - risk;
      if (sc > bestSc) {
        bestSc = sc;
        bestMove = m;
      }
    }
    if (bestMove) {
      return {
        kind: 'move',
        unitId: u.uid,
        unitNameKey: uDef?.nameKey || u.typeId,
        fromX: u.x,
        fromY: u.y,
        toX: bestMove.x,
        toY: bestMove.y,
        moveKey: 'coach.move_pos',
        whyKey: 'coach.why_advance',
        params: { unit: uDef?.nameKey || u.typeId, x: bestMove.x, y: bestMove.y },
        accent: '#4ade80',
        highlightBtnId: null
      };
    }
  }

  return null;
}

/**
 * Filter Advisor recommendation to guarantee rear-echelon protection (Supply Truck, EW, SIGINT, HQ).
 * Returns either the original safe advice OR a safe frontline replacement!
 */
export function filterRearEchelonAdvice(state, advice, opts = {}) {
  if (!state || !advice || advice.unitId == null) return advice;
  const u = getUnitById(state, advice.unitId);
  if (!u || !u.alive || !isRearEchelonUnit(u)) return advice;

  // Smart Supply Truck Standby: when ALL friendly units have full ammo (>= 95%), never nag to drive the truck!
  if (shouldSkipSupplyTruckInQueue(state, u)) {
    const threatMapFull = opts.threatMap || MapEngine.computeThreatMap(state, 'player');
    const replacement = buildSafeFrontlineFallback(state, threatMapFull);
    if (replacement) return replacement;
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

  // Resupplying an adjacent friendly unit in-place or activating EW in-place without advancing is safe
  if (advice.kind === 'ew' || advice.kind === 'sigint' || advice.kind === 'resupply') {
    if ((state.turn || 1) > 2) return advice;
  }

  const threatMap = opts.threatMap || MapEngine.computeThreatMap(state, 'player');
  const isTurn12 = (state.turn || 1) <= 2;
  const isMoveLike =
    advice.kind === 'move' ||
    advice.kind === 'truck' ||
    advice.kind === 'push_range' ||
    advice.kind === 'advance' ||
    advice.toX != null;

  // On Turns 1–2: STRICTLY prioritize Satellite/Recon/Infantry/Armor over moving rear echelon!
  if (isTurn12) {
    const replacement = buildSafeFrontlineFallback(state, threatMap);
    if (replacement) return replacement;
  }

  // On ANY turn: categorically forbid moving rear-echelon unit ahead of frontline, <3 tiles from fog, or into enemy fire!
  if (isMoveLike && advice.toX != null && advice.toY != null) {
    if (isUnsafeRearEchelonTile(state, advice.toX, advice.toY, threatMap)) {
      const replacement = buildSafeFrontlineFallback(state, threatMap);
      if (replacement) return replacement;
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
  }

  return advice;
}

/**
 * Enforce strict tactical turn priority on Staff Advisor ("Совет штаба"):
 * - Never sends a half-moved unit around for a second loop while fresh untouched full-AP squads
 *   (Recon UAV, Assault Group, Infantry, Armor) are waiting with full steps!
 */
export function enforceTacticalPriorityAdvice(state, advice, opts = {}) {
  if (!state || !advice || advice.unitId == null) return advice;
  // HQ support orders are always allowed
  if (advice.kind === 'hq_satellite' || advice.kind === 'hq_artillery' || advice.kind === 'hq_missile') {
    return advice;
  }
  const advisedUnit = getUnitById(state, advice.unitId);
  if (!advisedUnit || !advisedUnit.alive) return advice;

  // RC4.2: Immediate combat/FPV strikes are allowed ONLY when they pass the exact same final attack gate as player clicks!
  if (advice.kind === 'attack' || advice.kind === 'fpv') {
    if (advice.toX != null && advice.toY != null) {
      const gate = CombatSystem.canExecutePlayerAttack(state, advisedUnit, advice.toX, advice.toY, { rejectJammed: true });
      if (gate && gate.valid) {
        return advice;
      }
    }
    const threatMapInvalid = opts.threatMap || MapEngine.computeThreatMap(state, 'player');
    const safeRep = buildSafeFrontlineFallback(state, threatMapInvalid);
    return safeRep || null;
  }

  const isHalfMoved = Boolean(advisedUnit.moved) && !isSquadFreshFullAp(advisedUnit);
  const advisedRank = getSquadTurnPriorityRank(advisedUnit.typeId);

  const freshCandidates = sortSquadsByTacticalPriority(
    getAliveUnits(state, 'player').filter((u) => {
      if (!u || !u.alive || u.embarkedInId != null || isRearEchelonUnit(u)) return false;
      const d = getUnitType(u.typeId);
      if (!d || d.staticObj) return false;
      return isSquadFreshFullAp(u);
    })
  );

  if (!freshCandidates.length) return advice;

  // Redirect if Advisor picked a half-moved unit while fresh full-AP squads exist,
  // OR if Advisor skipped a fresh Recon UAV to move a lower-priority unit without an immediate shot
  const leadFresh = freshCandidates[0];
  const skippedFreshRecon = leadFresh.typeId === 'rec' && advisedRank > 0 && advice.kind !== 'recon';
  if (!isHalfMoved && !skippedFreshRecon) return advice;
  if (leadFresh.uid === advisedUnit.uid) return advice;

  const threatMap = opts.threatMap || MapEngine.computeThreatMap(state, 'player');
  const fog = state.fog?.player;
  const uDef = getUnitType(leadFresh.typeId);

  // 1. Fresh Recon UAV: scan nearest fogged sector or advance toward fog
  if ((leadFresh.typeId === 'rec' || leadFresh.typeId === 'uav') && fog) {
    const rMoves = MapEngine.getReachableTiles(state, leadFresh) || [];
    const axis = getFrontAxis(state);
    let bestTile = null;
    let bestSc = -1e9;
    const castRange = Math.max(4, (uDef?.vision || 4) + (uDef?.reconRadius || 3));
    for (let y = 1; y < (state.height || 12) - 1; y++) {
      for (let x = 1; x < (state.width || 16) - 1; x++) {
        if (fog[y]?.[x] !== 1) continue;
        const dist = manhattan(leadFresh.x, leadFresh.y, x, y);
        if (dist > castRange) continue;
        const proj = (x - axis.px) * axis.fx + (y - axis.py) * axis.fy;
        const sc = 30 - Math.abs(dist - Math.min(castRange, 5)) * 3 + proj * 1.5;
        if (sc > bestSc) {
          bestSc = sc;
          bestTile = { x, y };
        }
      }
    }
    if (bestTile) {
      return {
        kind: 'recon',
        unitId: leadFresh.uid,
        unitNameKey: uDef?.nameKey || 'unit.rec.name',
        fromX: leadFresh.x,
        fromY: leadFresh.y,
        toX: bestTile.x,
        toY: bestTile.y,
        moveKey: 'coach.move_recon',
        whyKey: 'coach.why_recon',
        params: { unit: uDef?.nameKey || 'unit.rec.name', x: bestTile.x, y: bestTile.y },
        accent: '#38bdf8',
        highlightBtnId: null
      };
    }
    if (rMoves.length > 0) {
      const m = rMoves[0];
      return {
        kind: 'move',
        unitId: leadFresh.uid,
        unitNameKey: uDef?.nameKey || 'unit.rec.name',
        fromX: leadFresh.x,
        fromY: leadFresh.y,
        toX: m.x,
        toY: m.y,
        moveKey: 'coach.move_scout_fog',
        whyKey: 'coach.why_scout_fog',
        params: { unit: uDef?.nameKey || 'unit.rec.name', x: m.x, y: m.y },
        accent: '#38bdf8',
        highlightBtnId: null
      };
    }
  }

  // 2. Fresh Assault / Infantry / Armor: immediate attack if available, else advance into forward cover
  const axis = getFrontAxis(state);
  for (const cand of freshCandidates) {
    const cDef = getUnitType(cand.typeId);
    const tgs = CombatSystem.getValidAttackTargets(state, cand) || [];
    const validTg = tgs.find((tg) => CombatSystem.canExecutePlayerAttack(state, cand, tg.x, tg.y, { rejectJammed: true })?.valid);
    if (validTg) {
      const tg = validTg;
      const eUnit = getUnitAt(state, tg.x, tg.y);
      const eDef = eUnit ? getUnitType(eUnit.typeId) : null;
      return {
        kind: cDef?.category === 'drone' ? 'fpv' : 'attack',
        unitId: cand.uid,
        unitNameKey: cDef?.nameKey || cand.typeId,
        fromX: cand.x,
        fromY: cand.y,
        toX: tg.x,
        toY: tg.y,
        moveKey: 'coach.move_attack',
        whyKey: 'coach.why_strike_general',
        params: {
          unit: cDef?.nameKey || cand.typeId,
          target: eDef?.nameKey || 'unit.inf.name',
          x: tg.x,
          y: tg.y,
          dmg: Math.round(tg.expectedDamage || cDef?.damage || 25)
        },
        accent: '#f59e0b',
        highlightBtnId: null
      };
    }
    const moves = MapEngine.getReachableTiles(state, cand) || [];
    if (!moves.length) continue;
    const curProj = (cand.x - axis.px) * axis.fx + (cand.y - axis.py) * axis.fy;
    let bestMove = null;
    let bestSc = -1e9;
    for (const m of moves) {
      if (getUnitAt(state, m.x, m.y)) continue;
      const pCheck = MapEngine.findPath(state, cand, m.x, m.y);
      if (!pCheck || !pCheck.reachable || pCheck.cost > (cand.ap || 0) + 1e-6) continue;
      const proj = (m.x - axis.px) * axis.fx + (m.y - axis.py) * axis.fy;
      const tile = getTile(state, m.x, m.y);
      const cover = (TERRAIN[tile?.type]?.cover || 0) * 44;
      const risk = (threatMap?.[m.y]?.[m.x] || 0) * 18;
      const sc = (proj - curProj) * 22 + cover - risk;
      if (sc > bestSc) {
        bestSc = sc;
        bestMove = m;
      }
    }
    if (bestMove) {
      return {
        kind: 'move',
        unitId: cand.uid,
        unitNameKey: cDef?.nameKey || cand.typeId,
        fromX: cand.x,
        fromY: cand.y,
        toX: bestMove.x,
        toY: bestMove.y,
        moveKey: 'coach.move_pos',
        whyKey: 'coach.why_advance',
        params: { unit: cDef?.nameKey || cand.typeId, x: bestMove.x, y: bestMove.y },
        accent: '#4ade80',
        highlightBtnId: null
      };
    }
  }

  return advice;
}

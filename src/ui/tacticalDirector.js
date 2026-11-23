// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Semi-Auto "Smart HQ [Auto]" Tactical Director
// 100% UI / presentation-layer advisor & click-guard (ZERO src/core/ edits!)
//
// Core capabilities:
//   1. Echelon separation:
//      - 1st Echelon (Assault & Armor): inf, ass, par, eng, tnk, apc, ifv, atg
//      - 2nd Echelon (Fragile Rear/Support): supply_truck, mrl, sam, aid, ew,
//        rer_station, mor, rec, fpv, fpv_fiber, bmb
//   2. Physical click-block on suicidal 2nd-echelon moves:
//      - Blocks moving AHEAD of the live 1st-echelon frontline (tanks/infantry)
//      - Blocks moving < 3 tiles from Fog of War (unless intentional Alt+Click!)
//   3. 1st-Echelon Emerald Cover Highlights (+35% building/ruins/trench/bunker/forest),
//      dimming exposed asphalt near spawn & gentle cursor cover magnet.
//   4. 1-Click "Deploy Vanguard to Cover" (Turns 1–2) & Supply Truck 1-Click
//      "Pull Up Behind Infantry (Into Cover)" + End-Turn Rear-Echelon Safety Check.
// ═══════════════════════════════════════════════════════════════════════════

import { getAliveUnits, getTile, getUnitAt, isInBounds } from '../core/state.js';
import { getUnitType } from '../core/config.js';
import { MapEngine } from '../core/map.js';

export const FIRST_ECHELON_TYPES = Object.freeze([
  'inf', 'ass', 'par', 'eng', 'tnk', 'apc', 'ifv', 'atg'
]);

export const SECOND_ECHELON_TYPES = Object.freeze([
  'supply_truck', 'mrl', 'sam', 'aid', 'ew', 'rer_station', 'mor', 'rec', 'fpv', 'fpv_fiber', 'bmb'
]);

const FIRST_ECHELON_SET = new Set(FIRST_ECHELON_TYPES);
const SECOND_ECHELON_SET = new Set(SECOND_ECHELON_TYPES);

export const COVER_TERRAIN_SET = new Set([
  'building', 'urban_block', 'ruins', 'trench', 'bunker', 'forest'
]);

export const OPEN_EXPOSED_TERRAIN_SET = new Set([
  'road', 'grass', 'bridge', 'pontoon'
]);

export const FOG_SAFETY_MARGIN_TILES = 3;

export function getUnitEchelon(typeId) {
  if (SECOND_ECHELON_SET.has(typeId)) return 2;
  if (FIRST_ECHELON_SET.has(typeId)) return 1;
  const def = getUnitType(typeId);
  if (def && (def.category === 'support' || def.category === 'artillery' || def.category === 'uav' || def.category === 'recon')) {
    return 2;
  }
  return 1;
}

export function isSecondEchelonUnit(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  return getUnitEchelon(typeId) === 2;
}

export function isCoverTerrain(tile) {
  if (!tile) return false;
  return COVER_TERRAIN_SET.has(tile.type);
}

/**
 * Compute Manhattan/Chebyshev minimum distance from (tx, ty) to ANY active Fog of War tile (`fog[y][x] !== 0`).
 * Returns `Infinity` if the entire map is revealed (no fog tiles exist).
 */
export function distanceToNearestFog(state, tx, ty, team = 'player') {
  const fog = state?.fog?.[team];
  if (!fog || !fog.length) return Infinity;
  const H = state.height || fog.length;
  const W = state.width || (fog[0]?.length || 0);
  let best = Infinity;
  for (let y = 0; y < H; y++) {
    const row = fog[y];
    if (!row) continue;
    for (let x = 0; x < W; x++) {
      if (row[x] !== 0) {
        const d = Math.hypot(x - tx, y - ty);
        if (d < best) best = d;
      }
    }
  }
  return best;
}

/**
 * Compute normalized frontline axis from player's staging/rear toward enemy center,
 * plus the furthest-forward projection of alive 1st-echelon units (tanks/infantry).
 */
export function computeFrontlineAxis(state, team = 'player') {
  const allies = getAliveUnits(state, team).filter((u) => u && !getUnitType(u.typeId)?.staticObj);
  const enemies = getAliveUnits(state, team === 'player' ? 'enemy' : 'player').filter((u) => u && !getUnitType(u.typeId)?.staticObj);
  const W = state?.width || 18;
  const H = state?.height || 14;

  const avg = (list, fallbackX, fallbackY) => {
    if (!list.length) return { x: fallbackX, y: fallbackY };
    return {
      x: list.reduce((s, u) => s + u.x, 0) / list.length,
      y: list.reduce((s, u) => s + u.y, 0) / list.length
    };
  };

  const allyCenter = avg(allies, W * 0.5, H * 0.78);
  const enemyCenter = avg(enemies, W * 0.5, H * 0.22);

  let dx = enemyCenter.x - allyCenter.x;
  let dy = enemyCenter.y - allyCenter.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) {
    dx = 0;
    dy = -1;
  } else {
    dx /= len;
    dy /= len;
  }

  const frontUnits = allies.filter((u) => getUnitEchelon(u.typeId) === 1);
  const proj = (x, y) => x * dx + y * dy;

  let frontlineMaxProj = -Infinity;
  let frontlineAvgProj = 0;
  let rearMinProj = Infinity;

  if (frontUnits.length > 0) {
    for (const u of frontUnits) {
      const p = proj(u.x, u.y);
      if (p > frontlineMaxProj) frontlineMaxProj = p;
      frontlineAvgProj += p;
    }
    frontlineAvgProj /= frontUnits.length;
  } else {
    frontlineMaxProj = proj(allyCenter.x, allyCenter.y);
    frontlineAvgProj = frontlineMaxProj;
  }

  for (const u of allies) {
    const p = proj(u.x, u.y);
    if (p < rearMinProj) rearMinProj = p;
  }
  if (!Number.isFinite(rearMinProj)) rearMinProj = frontlineAvgProj - 2;

  return {
    dirX: dx,
    dirY: dy,
    allyCenter,
    enemyCenter,
    frontUnitsCount: frontUnits.length,
    frontlineMaxProj,
    frontlineAvgProj,
    rearMinProj,
    project: proj
  };
}

/**
 * Evaluate whether moving `unit` to `(tx, ty)` is physically forbidden under "Smart HQ [Auto]":
 *   - Fragile 2nd-echelon units CANNOT move ahead of alive 1st-echelon frontline (tanks/infantry),
 *     NOR within < 3 tiles of Fog of War, unless the player explicitly holds `Alt` (`altOverride: true`).
 */
export function evaluateSecondEchelonMove(state, unit, tx, ty, opts = {}) {
  const smartHqAuto = opts.smartHqAuto !== false;
  const altOverride = Boolean(opts.altOverride);

  if (!smartHqAuto || altOverride || !state || !unit || !isSecondEchelonUnit(unit)) {
    return { forbidden: false, reason: null, fogDist: Infinity, aheadBy: 0 };
  }

  const axis = opts.axis || computeFrontlineAxis(state, unit.team || 'player');
  const tileProj = axis.project(tx, ty);
  const fogDist = distanceToNearestFog(state, tx, ty, unit.team || 'player');

  // Rule A: Cannot advance ahead of our live 1st-echelon frontline (allow 0.35 tolerance for diagonal alignment)
  const aheadBy = axis.frontUnitsCount > 0 ? (tileProj - (axis.frontlineMaxProj - 0.15)) : 0;
  if (axis.frontUnitsCount > 0 && aheadBy > 0.25) {
    return {
      forbidden: true,
      reason: 'ahead_of_frontline',
      fogDist,
      aheadBy
    };
  }

  // Rule B: Cannot move closer than 3 tiles to Fog of War (unreconnoitered ambush zone!)
  if (fogDist < FOG_SAFETY_MARGIN_TILES) {
    return {
      forbidden: true,
      reason: 'too_close_to_fog',
      fogDist,
      aheadBy
    };
  }

  return { forbidden: false, reason: null, fogDist, aheadBy };
}

/**
 * Annotate reachable move tiles with Smart HQ visual tiers:
 *   - For 1st Echelon:
 *       'emerald_cover' = forward real cover (+35% building/urban_block/ruins/trench/bunker/forest)
 *       'dim_spawn'     = exposed open asphalt/grass behind or near rear spawn line
 *       'normal'        = standard advance tile
 *   - For 2nd Echelon:
 *       'forbidden'     = red-hatched blocked tile (ahead of frontline OR < 3 tiles from fog)
 *       'rear_safe'     = safe rear support tile (preferring cover behind 1st echelon)
 */
export function annotateReachableMoves(state, unit, reachableTiles, opts = {}) {
  if (!state || !unit || !Array.isArray(reachableTiles)) {
    return { annotated: [], forbiddenTiles: [], emeraldCoverTiles: [], dimSpawnTiles: [] };
  }
  const smartHqAuto = opts.smartHqAuto !== false;
  const axis = computeFrontlineAxis(state, unit.team || 'player');
  const echelon = getUnitEchelon(unit.typeId);
  const unitProj = axis.project(unit.x, unit.y);

  const annotated = [];
  const forbiddenTiles = [];
  const emeraldCoverTiles = [];
  const dimSpawnTiles = [];

  for (let i = 0; i < reachableTiles.length; i++) {
    const m = reachableTiles[i];
    const tile = getTile(state, m.x, m.y);
    const tileProj = axis.project(m.x, m.y);
    let tier = 'normal';
    let forbidReason = null;

    if (smartHqAuto) {
      if (echelon === 2) {
        const chk = evaluateSecondEchelonMove(state, unit, m.x, m.y, { smartHqAuto: true, axis });
        if (chk.forbidden) {
          tier = 'forbidden';
          forbidReason = chk.reason;
          forbiddenTiles.push({ x: m.x, y: m.y, reason: chk.reason });
        } else {
          tier = isCoverTerrain(tile) ? 'emerald_cover' : 'rear_safe';
          if (tier === 'emerald_cover') emeraldCoverTiles.push({ x: m.x, y: m.y });
        }
      } else {
        // 1st Echelon: light up forward real cover (+35%) in bright emerald; dim exposed open asphalt near spawn!
        const isCov = isCoverTerrain(tile);
        const isForwardOrHold = tileProj >= unitProj - 0.55;
        const nearRearSpawn = tileProj <= axis.rearMinProj + 1.65;
        if (isCov && isForwardOrHold) {
          tier = 'emerald_cover';
          emeraldCoverTiles.push({ x: m.x, y: m.y });
        } else if (!isCov && OPEN_EXPOSED_TERRAIN_SET.has(tile?.type) && (nearRearSpawn || tileProj < unitProj - 0.3)) {
          tier = 'dim_spawn';
          dimSpawnTiles.push({ x: m.x, y: m.y });
        }
      }
    }

    annotated.push({
      ...m,
      smartTier: tier,
      forbidReason
    });
  }

  return { annotated, forbiddenTiles, emeraldCoverTiles, dimSpawnTiles };
}

/**
 * Gentle cursor magnet for 1st-echelon units: if player hovers exposed asphalt within 1 tile
 * of a reachable emerald cover tile (building/trench/ruins/forest), return that cover tile!
 */
export function findCursorCoverMagnet(state, unit, hoverTile, reachableTiles, smartHqAuto = true) {
  if (!smartHqAuto || !state || !unit || !hoverTile || !Array.isArray(reachableTiles)) return null;
  if (getUnitEchelon(unit.typeId) !== 1) return null;
  const hTile = getTile(state, hoverTile.x, hoverTile.y);
  if (isCoverTerrain(hTile)) return null; // Already hovering real cover!

  let best = null;
  let bestScore = -Infinity;
  const axis = computeFrontlineAxis(state, unit.team || 'player');
  for (let i = 0; i < reachableTiles.length; i++) {
    const m = reachableTiles[i];
    if (Math.max(Math.abs(m.x - hoverTile.x), Math.abs(m.y - hoverTile.y)) > 1) continue;
    const tl = getTile(state, m.x, m.y);
    if (!isCoverTerrain(tl)) continue;
    const bonus = (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker') ? 30
      : (tl.type === 'trench' || tl.type === 'ruins') ? 22 : 14;
    const score = bonus + axis.project(m.x, m.y) * 2.5 - Math.hypot(m.x - hoverTile.x, m.y - hoverTile.y) * 4;
    if (score > bestScore) {
      bestScore = score;
      best = { x: m.x, y: m.y, tileType: tl.type };
    }
  }
  return best;
}

/**
 * Plan 1-click "Deploy Vanguard to Cover" moves for Turns 1–2:
 * picks the best forward emerald cover tile for each alive 1st-echelon unit with remaining AP!
 */
export function planVanguardCoverDeployment(state, team = 'player') {
  if (!state) return [];
  const axis = computeFrontlineAxis(state, team);
  const candidates = getAliveUnits(state, team).filter((u) => {
    if (!u || (u.ap || 0) <= 0) return false;
    if (getUnitEchelon(u.typeId) !== 1) return false;
    const curTile = getTile(state, u.x, u.y);
    // Skip infantry already fortified inside a strong building/trench/bunker
    if ((u.typeId === 'inf' || u.typeId === 'ass') && curTile && (curTile.type === 'building' || curTile.type === 'urban_block' || curTile.type === 'bunker')) {
      return false;
    }
    return true;
  });

  const claimed = new Set();
  const plan = [];

  for (const u of candidates) {
    const reach = MapEngine.getReachableTiles(state, u) || [];
    if (!reach.length) continue;
    const uProj = axis.project(u.x, u.y);
    let best = null;
    let bestScore = -Infinity;

    for (const m of reach) {
      const key = `${m.x},${m.y}`;
      if (claimed.has(key)) continue;
      if (getUnitAt(state, m.x, m.y)) continue;
      const tl = getTile(state, m.x, m.y);
      const isCov = isCoverTerrain(tl);
      const gain = axis.project(m.x, m.y) - uProj;
      if (gain < -0.5) continue;

      let sc = gain * 9.0;
      if (isCov) {
        if (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker') sc += 32;
        else if (tl.type === 'trench' || tl.type === 'ruins') sc += 25;
        else if (tl.type === 'forest') sc += 18;
      } else if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv') {
        // Armor can advance along roads if flanking a building/cover
        sc += tl?.type === 'road' ? 8 : 2;
      } else {
        sc -= 14;
      }

      if (sc > bestScore) {
        bestScore = sc;
        best = m;
      }
    }

    if (best && bestScore > 2) {
      claimed.add(`${best.x},${best.y}`);
      plan.push({ unitId: u.uid, typeId: u.typeId, toX: best.x, toY: best.y, path: best.path || null });
    }
  }

  return plan;
}

/**
 * Find the safest cover tile directly BEHIND frontline infantry/armor for a Supply Truck (`supply_truck`)
 * obeying all Smart HQ 2nd-echelon safety rules!
 */
export function findSupplyFollowCoverTile(state, truck) {
  if (!state || !truck || !truck.alive || (truck.ap || 0) <= 0) return null;
  const reach = MapEngine.getReachableTiles(state, truck) || [];
  if (!reach.length) return null;
  const axis = computeFrontlineAxis(state, truck.team || 'player');
  const frontlineInf = getAliveUnits(state, truck.team || 'player').filter(
    (u) => u.uid !== truck.uid && getUnitEchelon(u.typeId) === 1
  );
  if (!frontlineInf.length) return null;

  // Prefer the frontline unit most in need of ammo, or the centroid of infantry
  frontlineInf.sort((a, b) => (a.ammo ?? 99) - (b.ammo ?? 99));
  const anchor = frontlineInf[0];

  let best = null;
  let bestScore = -Infinity;
  for (const m of reach) {
    const chk = evaluateSecondEchelonMove(state, truck, m.x, m.y, { smartHqAuto: true, axis });
    if (chk.forbidden) continue;
    const distAnchor = Math.hypot(m.x - anchor.x, m.y - anchor.y);
    if (distAnchor > 4.2) continue;
    const tl = getTile(state, m.x, m.y);
    const isBehind = axis.project(m.x, m.y) <= axis.project(anchor.x, anchor.y) - 0.35;
    let sc = (isBehind ? 24 : 4) - Math.abs(distAnchor - 1.6) * 8.0;
    if (isCoverTerrain(tl)) sc += 20;
    if (chk.fogDist >= 4) sc += 6;
    if (sc > bestScore) {
      bestScore = sc;
      best = m;
    }
  }
  return best;
}

/**
 * End-Turn Safety Guard: check if any fragile 2nd-echelon unit is exposed ahead of the frontline
 * or < 3 tiles from fog while still having AP to pull back!
 */
export function auditEndTurnSafety(state, team = 'player', smartHqAuto = true) {
  if (!smartHqAuto || !state) return { safe: true, exposedRearUnits: [] };
  const axis = computeFrontlineAxis(state, team);
  const exposedRearUnits = [];
  for (const u of getAliveUnits(state, team)) {
    if (!isSecondEchelonUnit(u) || (u.ap || 0) <= 0) continue;
    const chk = evaluateSecondEchelonMove(state, u, u.x, u.y, { smartHqAuto: true, axis });
    if (chk.forbidden) {
      exposedRearUnits.push({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, reason: chk.reason });
    }
  }
  return {
    safe: exposedRearUnits.length === 0,
    exposedRearUnits
  };
}

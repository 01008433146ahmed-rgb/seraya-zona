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
import { getUnitType, HQ_SUPPORT, CHASSIS, TERRAIN, GAME_CONSTANTS, VETERAN_TRAITS } from '../core/config.js';
import { MapEngine } from '../core/map.js';
import { CombatSystem } from '../core/combat.js';

export const FIRST_ECHELON_TYPES = Object.freeze([
  'inf', 'ass', 'par', 'eng', 'tnk', 'apc', 'ifv', 'atg', 'tec', 'hel'
]);

// Drones & UAVs are NEVER restricted by the 2nd-echelon rear barrier — they fly freely into fog & ahead of infantry!
export const DRONE_EXEMPT_TYPES = Object.freeze([
  'uav', 'rec', 'fpv', 'fpv_fiber', 'bmb', 'aid', 'sat'
]);

// Ground unarmored rear support & artillery/EW crews ONLY
export const SECOND_ECHELON_TYPES = Object.freeze([
  'supply_truck', 'mor', 'mortar', 'mrl', 'mlrs', 'sam', 'aa', 'ew', 'sigint', 'rer_station', 'hq', 'hq_bunker'
]);

export const FIRE_SUPPORT_CREW_TYPES = Object.freeze([
  'mor', 'fpv', 'fpv_fiber', 'atg', 'mrl'
]);

const FIRST_ECHELON_SET = new Set(FIRST_ECHELON_TYPES);
const DRONE_EXEMPT_SET = new Set(DRONE_EXEMPT_TYPES);
const SECOND_ECHELON_SET = new Set(SECOND_ECHELON_TYPES);
const FIRE_SUPPORT_CREW_SET = new Set(FIRE_SUPPORT_CREW_TYPES);

export function isFireSupportCrew(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  return FIRE_SUPPORT_CREW_SET.has(typeId);
}

/**
 * Returns all alive friendly units (excluding supply trucks & static objects)
 * whose ammo or battery is below `threshold` (default 95%) or which are out of supply.
 */
export function getAlliesNeedingResupply(state, team = 'player', threshold = 0.95) {
  if (!state) return [];
  const allies = getAliveUnits(state, team);
  const needy = [];
  for (let i = 0; i < allies.length; i++) {
    const a = allies[i];
    if (!a || !a.alive || a.typeId === 'supply_truck') continue;
    const d = getUnitType(a.typeId);
    if (!d || d.staticObj) continue;
    const lowAmmo = a.maxAmmo != null && a.maxAmmo > 0 && ((a.ammo ?? a.maxAmmo) / a.maxAmmo) < threshold;
    const lowBat = a.maxBattery != null && a.maxBattery > 0 && ((a.battery ?? a.maxBattery) / a.maxBattery) < threshold;
    const outSup = a.inSupply === false;
    if (lowAmmo || lowBat || outSup) {
      needy.push({
        uid: a.uid,
        x: a.x,
        y: a.y,
        typeId: a.typeId,
        lowAmmo,
        lowBat,
        outSup
      });
    }
  }
  return needy;
}

/**
 * True when ALL friendly combat units on the map have >= 95% ammo/battery and are in supply.
 */
export function isArmyAmmoFull(state, team = 'player', threshold = 0.95) {
  return getAlliesNeedingResupply(state, team, threshold).length === 0;
}

/**
 * Smart Supply Truck queue filter: skip `supply_truck` from auto-selection & Tab cycling
 * whenever all friendly units on the map have full ammo (>= 95%) and nobody needs logistics!
 */
export function shouldSkipSupplyTruckInQueue(state, unit) {
  if (!state || !unit || unit.typeId !== 'supply_truck') return false;
  return isArmyAmmoFull(state, unit.team || 'player', 0.95);
}

/**
 * Tile telemetry card (`#tile-telemetry` / `#tile-info`) is hidden by default during battle
 * so it doesn't blink in the top-left corner on every mouse move; shown ONLY when Alt is held
 * (and never in Cinema Demo mode).
 */
export function shouldShowTileInfoCard(uiState = {}) {
  if (!uiState || uiState.cinemaDemoActive) return false;
  return Boolean(uiState.altHeld);
}

/**
 * Single-Strike Guarantee: hard-blocks secondary action cameras (`ReelShotCam / StoryMoveCam / DuelCam`)
 * whenever a strike was ALREADY shown via `InWorldFpvStrike` (or is an FPV/bomber drone strike).
 */
export function shouldBlockSecondaryStrikeCam(attackerOrType, opts = {}) {
  if (opts?.handledByInWorldFpv || opts?.fpvCamActive) return true;
  const typeId = typeof attackerOrType === 'string' ? attackerOrType : attackerOrType?.typeId;
  return typeId === 'fpv' || typeId === 'fpv_fiber' || typeId === 'bmb' || typeId === 'aid';
}

/**
 * Instant-read tactical role badge ("WHO IT BEATS / HOW TO USE IT") shown at the top of the
 * right-hand unit card AND in the `#center-ability-bar` header.
 */
export function getUnitCombatRoleBadge(typeId) {
  switch (typeId) {
    case 'fpv':
    case 'fpv_fiber':
    case 'atg':
      return { labelKey: 'role.badge.anti_armor', tone: 'amber' };
    case 'mor':
    case 'mrl':
    case 'art':
      return { labelKey: 'role.badge.indirect_fire', tone: 'orange' };
    case 'inf':
    case 'ass':
    case 'par':
      return { labelKey: 'role.badge.assault_inf', tone: 'emerald' };
    case 'eng':
      return { labelKey: 'role.badge.sappers', tone: 'cyan' };
    case 'rec':
    case 'uav':
    case 'sat':
      return { labelKey: 'role.badge.recon_uav', tone: 'sky' };
    case 'tnk':
    case 'apc':
    case 'ifv':
    case 'tec':
      return { labelKey: 'role.badge.armor_spear', tone: 'blue' };
    case 'supply_truck':
      return { labelKey: 'role.badge.supply', tone: 'sky' };
    case 'ew':
    case 'rer_station':
      return { labelKey: 'role.badge.ew_sigint', tone: 'purple' };
    default:
      return null;
  }
}

export const COVER_TERRAIN_SET = new Set([
  'building', 'ruins', 'trench', 'bunker', 'forest'
]);

export const OPEN_EXPOSED_TERRAIN_SET = new Set([
  'road', 'grass', 'bridge', 'pontoon'
]);

export const FOG_SAFETY_MARGIN_TILES = 3;

/**
 * Strict Combat Turn Priority Order (Block 2):
 *   0: Recon drones (rec, uav, sat) — ALWAYS start turn first to clear fog!
 *   1: Assault groups & Infantry (ass, inf, par) — seize cover & buildings
 *   2: Tanks, APCs & ATGMs (tnk, apc, ifv, atg, tec, hel) — armor spearhead
 *   3: Mortars & Strike FPVs (mor, mrl, fpv, fpv_fiber, bmb, aid, crm, bal, sbm) — fire support
 *   4: Sappers & Supply Truck / Rear (eng, supply_truck, ew, rer_station, for) — engineering & logistics
 */
export function getSquadTurnPriorityRank(typeId) {
  switch (typeId) {
    case 'rec':
    case 'uav':
    case 'sat':
      return 0;
    case 'ass':
    case 'inf':
    case 'par':
      return 1;
    case 'tnk':
    case 'apc':
    case 'ifv':
    case 'atg':
    case 'tec':
    case 'hel':
      return 2;
    case 'mor':
    case 'mrl':
    case 'fpv':
    case 'fpv_fiber':
    case 'bmb':
    case 'aid':
    case 'crm':
    case 'bal':
    case 'sbm':
      return 3;
    case 'eng':
    case 'supply_truck':
    case 'ew':
    case 'rer_station':
    case 'for':
    default:
      return 4;
  }
}

export function isSquadFreshFullAp(unit) {
  if (!unit || !unit.alive) return false;
  const maxAp = unit.maxAp || 1;
  return !unit.moved && !unit.acted && (unit.ap || 0) >= maxAp - 0.01;
}

/**
 * Sort actionable squads so untouched full-AP squads ALWAYS precede partially-moved squads,
 * and within each tier follow strict tactical priority:
 *   1) Recon -> 2) Assault & Infantry -> 3) Armor & ATGM -> 4) Mortar & Strike FPV -> 5) Sappers & Supply
 */
export function sortSquadsByTacticalPriority(units) {
  if (!Array.isArray(units) || units.length <= 1) return Array.isArray(units) ? [...units] : [];
  return [...units].sort((a, b) => {
    const freshA = isSquadFreshFullAp(a) ? 0 : 1;
    const freshB = isSquadFreshFullAp(b) ? 0 : 1;
    if (freshA !== freshB) return freshA - freshB;

    const rankA = getSquadTurnPriorityRank(a.typeId);
    const rankB = getSquadTurnPriorityRank(b.typeId);
    if (rankA !== rankB) return rankA - rankB;

    // Within Assault & Infantry tier, prefer Assault (ass) slightly ahead of line infantry (inf)
    if (rankA === 1 && a.typeId !== b.typeId) {
      const sub = (id) => (id === 'ass' ? 0 : id === 'inf' ? 1 : 2);
      if (sub(a.typeId) !== sub(b.typeId)) return sub(a.typeId) - sub(b.typeId);
    }
    // Within Sappers & Supply tier, put Sappers (eng) before Supply Truck
    if (rankA === 4 && a.typeId !== b.typeId) {
      const sub = (id) => (id === 'eng' ? 0 : id === 'supply_truck' ? 1 : 2);
      if (sub(a.typeId) !== sub(b.typeId)) return sub(a.typeId) - sub(b.typeId);
    }
    return (a.uid || 0) - (b.uid || 0);
  });
}

/**
 * Pick the initial squad to auto-select at Turn 1 / start of every Player Turn:
 * ALWAYS selects the first available Recon UAV (`rec` / `uav`) so the player opens by scouting fog!
 */
export function pickFirstTurnSquad(state, readyUnits = null) {
  const pool = Array.isArray(readyUnits)
    ? readyUnits.filter((u) => u && u.alive && (u.ap || 0) >= 1)
    : getAliveUnits(state, 'player').filter((u) => {
        const def = getUnitType(u.typeId);
        return def && !def.staticObj && u.embarkedInId == null && (u.ap || 0) >= 1;
      });
  if (!pool.length) return null;
  const recon = pool.find((u) => u.typeId === 'rec' || u.typeId === 'uav');
  if (recon) return recon;
  return sortSquadsByTacticalPriority(pool)[0] || null;
}

/**
 * Pick the next squad for auto-switch (after 0.45s) or Tab cycling:
 * - Never loops back to a half-moved unit while untouched full-AP squads (e.g. fresh Assault 4/4 AP) exist!
 * - Strictly respects tactical echelon order 1..5.
 */
export function pickNextPrioritySquad(state, readyUnits, currentUnitId = null, visitedIds = null) {
  const pool = (Array.isArray(readyUnits) ? readyUnits : []).filter((u) => u && u.alive);
  if (!pool.length) return null;

  const others = currentUnitId != null ? pool.filter((u) => u.uid !== currentUnitId) : pool;
  const candidates = others.length > 0 ? others : pool;
  const sorted = sortSquadsByTacticalPriority(candidates);

  // Separate untouched full-AP squads from partially-moved squads
  const freshAll = sorted.filter((u) => isSquadFreshFullAp(u));
  if (freshAll.length > 0) {
    if (visitedIds instanceof Set && visitedIds.size > 0) {
      const freshUnvisited = freshAll.filter((u) => !visitedIds.has(u.uid));
      if (freshUnvisited.length > 0) return freshUnvisited[0];
    }
    return freshAll[0];
  }

  // Only partially-moved squads remain: prefer unvisited ones so Tab never ping-pongs the same squad
  if (visitedIds instanceof Set && visitedIds.size > 0) {
    const partialUnvisited = sorted.filter((u) => !visitedIds.has(u.uid));
    if (partialUnvisited.length > 0) return partialUnvisited[0];
  }
  return sorted[0];
}

export function isDroneUnit(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  if (!typeId) return false;
  if (DRONE_EXEMPT_SET.has(typeId)) return true;
  const def = getUnitType(typeId);
  if (!def) return false;
  return Boolean(
    def.category === 'drone' ||
    def.category === 'uav' ||
    def.chassis === 'uav_crew' ||
    def.chassis === 'air_high'
  );
}

export function getUnitEchelon(typeId) {
  if (isDroneUnit(typeId)) return 0; // Aerial/UAV tier — exempt from 2nd-echelon ground barrier
  if (SECOND_ECHELON_SET.has(typeId)) return 2;
  if (FIRST_ECHELON_SET.has(typeId)) return 1;
  const def = getUnitType(typeId);
  if (def && (def.category === 'support' || def.category === 'artillery')) {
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
  const canMineTiles = [];

  const uDef = getUnitType(unit.typeId);
  const canLayMineUnit = Boolean(!unit.acted && (unit.typeId === 'eng' || uDef?.abilities?.includes('lay_mine')));
  const sapperDiscount = unit.traits?.includes('sapper_expert')
    ? (VETERAN_TRAITS.sapper_expert?.engineerApDiscount || 1)
    : 0;
  const mineApCost = Math.max(1, (GAME_CONSTANTS.LAY_MINE_AP_COST || 2) - sapperDiscount);

  const hasAdjacentMineSpot = (gx, gy) => {
    const dirs = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    for (let d = 0; d < dirs.length; d++) {
      const nx = gx + dirs[d][0];
      const ny = gy + dirs[d][1];
      if (!isInBounds(state, nx, ny)) continue;
      const nt = getTile(state, nx, ny);
      if (!nt || (nt.type !== 'grass' && nt.type !== 'crater' && nt.type !== 'road')) continue;
      const occ = getUnitAt(state, nx, ny);
      if (occ && occ.uid !== unit.uid) continue;
      return true;
    }
    return false;
  };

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
      } else if (echelon === 0) {
        // Drones / UAVs: unrestricted tactical air mobility (never dimmed or blocked!)
        tier = 'normal';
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

    const apAfter = Math.max(0, Number(((unit.ap || 0) - (m.cost || 0)).toFixed(2)));
    const postSalvoCalm = Boolean(isFireSupportCrew(unit) && unit.acted && tier !== 'forbidden');
    if (postSalvoCalm) {
      tier = 'post_salvo_calm';
    }
    const canMineAfterMove = Boolean(
      canLayMineUnit &&
      tier !== 'forbidden' &&
      apAfter >= mineApCost - 1e-6 &&
      hasAdjacentMineSpot(m.x, m.y)
    );
    if (canMineAfterMove) {
      canMineTiles.push({ x: m.x, y: m.y, apAfter });
    }

    annotated.push({
      ...m,
      smartTier: tier,
      postSalvoCalm,
      forbidReason,
      apAfter,
      canMineAfterMove
    });
  }

  return { annotated, forbiddenTiles, emeraldCoverTiles, dimSpawnTiles, canMineTiles };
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
    const bonus = (tl.type === 'building' || tl.type === 'bunker') ? 30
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
    if ((u.typeId === 'inf' || u.typeId === 'ass') && curTile && (curTile.type === 'building' || curTile.type === 'bunker')) {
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
        if (tl.type === 'building' || tl.type === 'bunker') sc += 32;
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

/**
 * Pure honest diagnosis for clicking a `building` or `urban_block` tile outside `reachable` (Block 3):
 * Strictly follows `src/core/` passability truth (foot/uav_crew CAN enter `building`; only vehicles cannot;
 * `urban_block` is an impassable barrier for all ground units).
 * NEVER lies about "Vehicles cannot enter buildings" when Infantry or Sappers are selected!
 */
export function diagnoseBuildingClick(state, unit, x, y) {
  if (!state || !unit) return null;
  const tile = getTile(state, x, y);
  if (!tile || (tile.type !== 'building' && tile.type !== 'urban_block')) return null;

  const uDef = getUnitType(unit.typeId);
  const chassisId = uDef?.chassis || unit.chassis || 'foot';
  const chassis = CHASSIS[chassisId] || CHASSIS.foot;
  const terrain = TERRAIN[tile.type];

  // Vehicle attempting to enter building or urban_block -> honest vehicle message
  if (chassis?.isVehicle && !terrain?.vehiclePassable) {
    return {
      kind: 'vehicle_building',
      titleKey: 'click.impassable_bldg_t',
      adviceKey: 'click.impassable_bldg_a',
      params: {},
      level: 'warn'
    };
  }

  // Foot / UAV crew clicking an impassable solid `urban_block` (not an enterable tactical strongpoint)
  if (tile.type === 'urban_block' && !terrain?.footPassable) {
    if (unit.typeId === 'eng') {
      return {
        kind: 'sapper_street',
        titleKey: 'click.sapper_street_t',
        adviceKey: 'click.sapper_street_a',
        params: {},
        level: 'info'
      };
    }
    return {
      kind: 'urban_block_sealed',
      titleKey: 'click.urban_block_t',
      adviceKey: 'click.urban_block_a',
      params: {},
      level: 'info'
    };
  }

  // Foot / UAV crew clicking a real enterable `building` (src/core/ permits entry, cost = 2 AP + elev)
  if (tile.type === 'building' && terrain?.footPassable && !chassis?.isVehicle) {
    const occ = getUnitAt(state, x, y);
    if (occ && occ.uid !== unit.uid) {
      if (occ.team !== unit.team) {
        return {
          kind: 'building_enemy',
          titleKey: 'click.bldg_enemy_t',
          adviceKey: 'click.bldg_enemy_a',
          params: {},
          level: 'warn'
        };
      }
      return {
        kind: 'building_ally',
        titleKey: 'click.impassable_t',
        adviceKey: 'click.impassable_a',
        params: {},
        level: 'info'
      };
    }

    const pathRes = MapEngine.findPath(state, unit, x, y);
    if (pathRes.reachable && pathRes.cost > (unit.ap || 0) + 1e-6) {
      const need = Math.ceil(pathRes.cost);
      const left = Math.max(0, Math.floor(unit.ap || 0));
      return {
        kind: 'building_need_ap',
        titleKey: 'click.bldg_need_ap_t',
        adviceKey: 'click.bldg_need_ap_a',
        params: { need, left },
        level: 'warn'
      };
    }
    return {
      kind: 'building_blocked',
      titleKey: 'click.bldg_blocked_t',
      adviceKey: 'click.bldg_blocked_a',
      params: {},
      level: 'warn'
    };
  }

  return null;
}

/**
 * Build exact single-arc + 3x3 impact zone preview specification for HQ Artillery (`hq_artillery`)
 * and HQ Missile (`hq_missile`) targeting modes.
 * Guarantees STRICTLY ONE clean ballistic arc to the hovered tile (NEVER a 100-arc fan!)
 * and a crisp 3x3 red-amber impact square on the ground.
 */
export function buildHqArtilleryPreviewSpec(state, hoverTile, mode = 'hq_artillery') {
  if (!state || !hoverTile || !isInBounds(state, hoverTile.x, hoverTile.y)) {
    return { mode, arcCount: 0, arc: null, impactTiles: [], center: null };
  }
  const W = state.width || 16;
  const H = state.height || 12;
  const playerHq = getAliveUnits(state, 'player').find((u) => u.typeId === 'hq_bunker');
  const from = playerHq
    ? { x: playerHq.x, y: playerHq.y }
    : { x: Math.floor(W * 0.5), y: H - 1 };

  const impactTiles = [];
  const radius = mode === 'hq_artillery' ? 1 : 0;
  for (let gy = Math.max(0, hoverTile.y - radius); gy <= Math.min(H - 1, hoverTile.y + radius); gy++) {
    for (let gx = Math.max(0, hoverTile.x - radius); gx <= Math.min(W - 1, hoverTile.x + radius); gx++) {
      impactTiles.push({ x: gx, y: gy, isCenter: gx === hoverTile.x && gy === hoverTile.y });
    }
  }

  return {
    mode,
    arcCount: 1,
    arc: {
      from,
      to: { x: hoverTile.x, y: hoverTile.y }
    },
    impactTiles,
    center: { x: hoverTile.x, y: hoverTile.y }
  };
}

/**
 * Pure helper (Node-testable): build exact core-truth ability buttons with AP costs & shortfall subtexts
 * for the bottom-center Command Bar (`#center-ability-bar`).
 * Includes `[Q] Закрепиться на позиции -> След. отряд` FIRST for every mobile squad,
 * exact core engineer/infantry AP abilities, and Supply Truck 3-tile aura status!
 */
export function buildCenterAbilityBarSpecs(state, unit, uiState = {}) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || state.activeTeam !== 'player' || state.over) {
    return [];
  }
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return [];

  const ab = def.abilities || [];
  const tile = getTile(state, unit.x, unit.y);
  const tType = tile?.type || 'grass';
  const discount = unit.traits?.includes('sapper_expert')
    ? (VETERAN_TRAITS.sapper_expert?.engineerApDiscount || 1)
    : 0;
  const engCost = (base) => Math.max(1, base - discount);
  const curAp = Math.max(0, Math.floor(unit.ap || 0));
  const rawAp = unit.ap || 0;
  const heldSet = uiState?.heldUnitIds;
  const isHeld = Boolean(
    heldSet instanceof Set
      ? heldSet.has(unit.uid)
      : (Array.isArray(heldSet) && heldSet.includes(unit.uid))
  );
  const specs = [];

  // 0. HARD RULE: Render Hold Position [Q] ONLY while the squad genuinely has AP left (`ap > 0`)!
  // At `ap === 0`, NEVER show Hold Position [Q] so exhausted squads auto-switch cleanly without dead-ending!
  if (rawAp > 0) {
    specs.push({
      id: 'hold_position',
      labelKey: isHeld ? 'cbar.hold_done' : 'cbar.hold_position',
      apCost: 0,
      allAp: false,
      isHoldBtn: true,
      hotkeyBadge: 'Q',
      disabled: false,
      shortfall: null,
      reasonKey: null,
      cls: isHeld ? 'cbar-btn-hold cbar-btn-hold-done' : 'cbar-btn-hold',
      active: isHeld
    });
  }

  // 0b. Supply Truck Aura Status Pill (3-tile auto-resupply aura + standby/needy state)
  if (unit.typeId === 'supply_truck') {
    const needy = getAlliesNeedingResupply(state, 'player', 0.95);
    specs.push({
      id: 'supply_aura_status',
      labelKey: 'cbar.supply_aura_status',
      apCost: 0,
      allAp: false,
      isStatusOnly: true,
      disabled: true,
      shortfall: null,
      reasonKey: needy.length > 0 ? 'cbar.supply_need_count' : 'cbar.supply_standby_full',
      reasonParams: needy.length > 0 ? { n: needy.length } : null,
      cls: needy.length > 0 ? 'cbar-status-supply cbar-status-supply-need' : 'cbar-status-supply',
      active: false
    });
  }

  const isInfantryOrSapper = ['eng', 'inf', 'ass', 'par', 'atg'].includes(unit.typeId);

  // 1. Lay Mine (eng) — exact core AP cost: GAME_CONSTANTS.LAY_MINE_AP_COST (2 AP, 1 with sapper_expert)
  if (ab.includes('lay_mine')) {
    const cost = engCost(GAME_CONSTANTS.LAY_MINE_AP_COST || 2);
    const hasAp = rawAp >= cost - 1e-6;
    specs.push({
      id: 'engineer_mine',
      labelKey: 'cbar.lay_mine',
      apCost: cost,
      allAp: false,
      disabled: !hasAp,
      shortfall: !hasAp ? { need: cost, left: curAp } : null,
      cls: 'cbar-btn-mine',
      active: state.activeActionMode === 'engineer_mine'
    });
  }

  // 2. Build Trench (eng, inf) — exact core AP cost: GAME_CONSTANTS.BUILD_TRENCH_AP_COST (3 AP, 2 with sapper_expert)
  if (ab.includes('build_trench')) {
    const cost = engCost(GAME_CONSTANTS.BUILD_TRENCH_AP_COST || 3);
    const terrainOk = tType === 'grass' || tType === 'crater';
    const hasAp = rawAp >= cost - 1e-6;
    specs.push({
      id: 'engineer_trench',
      labelKey: 'cbar.build_trench',
      apCost: cost,
      allAp: false,
      disabled: !hasAp || !terrainOk,
      shortfall: !hasAp ? { need: cost, left: curAp } : null,
      reasonKey: hasAp && !terrainOk ? 'cbar.need_open_ground' : null,
      cls: 'cbar-btn-trench',
      active: state.activeActionMode === 'engineer_trench'
    });
  }

  // 3. Disarm Mine (eng) — exact core AP cost: GAME_CONSTANTS.DISARM_MINE_AP_COST (1 AP)
  if (ab.includes('clear_mine')) {
    const cost = engCost(GAME_CONSTANTS.DISARM_MINE_AP_COST || 1);
    let hasNearbyMine = false;
    for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const mt = getTile(state, unit.x + dx, unit.y + dy);
      if (
        mt &&
        mt.type === 'minefield' &&
        (mt.mineOwner === 'player' || (Array.isArray(mt.mineDetectedBy) && mt.mineDetectedBy.includes('player')))
      ) {
        hasNearbyMine = true;
        break;
      }
    }
    const hasAp = rawAp >= cost - 1e-6;
    specs.push({
      id: 'engineer_disarm',
      labelKey: 'cbar.disarm_mine',
      apCost: cost,
      allAp: false,
      disabled: !hasAp || !hasNearbyMine,
      shortfall: !hasAp ? { need: cost, left: curAp } : null,
      reasonKey: hasAp && !hasNearbyMine ? 'cbar.no_mines_near' : null,
      cls: 'cbar-btn-disarm',
      active: state.activeActionMode === 'engineer_disarm'
    });
  }

  // 4. Build Bunker (eng) — exact core AP cost: GAME_CONSTANTS.BUILD_BUNKER_AP_COST (3 AP, 2 with sapper_expert)
  if (ab.includes('build_bunker')) {
    const cost = engCost(GAME_CONSTANTS.BUILD_BUNKER_AP_COST || 3);
    const terrainOk = tType === 'grass' || tType === 'crater' || tType === 'trench';
    const hasAp = rawAp >= cost - 1e-6;
    specs.push({
      id: 'engineer_bunker',
      labelKey: 'cbar.build_bunker',
      apCost: cost,
      allAp: false,
      disabled: !hasAp || !terrainOk,
      shortfall: !hasAp ? { need: cost, left: curAp } : null,
      reasonKey: hasAp && !terrainOk ? 'cbar.need_open_ground' : null,
      cls: 'cbar-btn-bunker',
      active: state.activeActionMode === 'engineer_bunker'
    });
  }

  // 5. Drill / Entrench in place (for infantry/sappers/ATGM — consumes ALL remaining AP, requires >= 1 AP & !acted)
  if (isInfantryOrSapper && !def.oneShot) {
    const hasAp = rawAp >= 1 && !unit.acted;
    const armedConfirm = uiState?.antiGrailArmedUid === unit.uid;
    specs.push({
      id: 'drill_entrench',
      labelKey: armedConfirm ? 'homm.antigrail_btn_confirm' : 'cbar.drill',
      apCost: null,
      allAp: true,
      disabled: !hasAp,
      shortfall: rawAp < 1 ? { need: 1, left: curAp } : null,
      reasonKey: rawAp >= 1 && unit.acted ? 'cbar.already_acted' : null,
      cls: armedConfirm ? 'cbar-btn-armed' : 'cbar-btn-drill',
      active: false
    });
  }

  return specs;
}

/**
 * STRICT Auto-Switch Eligibility Guard (Playtest-10 Fix):
 * Automatic timer switch to the next squad is permitted ONLY when the current squad has
 * truly exhausted ALL possible actions (`canMove === false && canAttack === false && canUseAnyAbility === false && hasRemainingStep === false`),
 * every action camera (`ReelShotCam / FPV / StoryMoveCam`) has finished, AND the player's cursor
 * is NOT hovering over `#center-ability-bar` or over a visible enemy tile!
 */
export function evaluateUnitAutoSwitchEligibility(state, unit, uiState = {}) {
  const base = {
    canAutoSwitch: false,
    canMove: false,
    canAttack: false,
    canUseAnyAbility: false,
    hasRemainingStep: false,
    pointerBusy: Boolean(uiState?.pointerOverAbilityBar || uiState?.pointerOverEnemyTile),
    actionCamBusy: Boolean(uiState?.actionCamBusy)
  };
  if (!state || state.over || state.activeTeam !== 'player') return base;
  if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) {
    return { ...base, canAutoSwitch: !base.pointerBusy && !base.actionCamBusy };
  }
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) {
    return { ...base, canAutoSwitch: !base.pointerBusy && !base.actionCamBusy };
  }

  const rawAp = unit.ap || 0;
  const hasRemainingStep = rawAp >= 1;
  const moves = hasRemainingStep ? (MapEngine.getReachableTiles(state, unit) || []) : [];
  const canMove = moves.length > 0;

  let canAttack = false;
  if (!unit.acted) {
    const targets = CombatSystem.getValidAttackTargets(state, unit) || [];
    canAttack = targets.length > 0;
  }

  // Check ALL non-hold interactive buttons on #center-ability-bar + unit special abilities
  // Passive counters (drone battery, supply aura pill, empty attack slot with 0 targets) NEVER block auto-switch!
  const barSpecs = buildCenterAbilityBarSpecs(state, unit, uiState);
  let canUseAnyAbility = barSpecs.some((sp) => !sp.disabled && !sp.isHoldBtn && !sp.isStatusOnly);
  if (!canUseAnyAbility && !unit.acted && hasRemainingStep) {
    const ab = def.abilities || [];
    if (ab.includes('jam_drones') && !unit.ewActive && (unit.battery == null || unit.battery > 0)) {
      canUseAnyAbility = true;
    } else if (
      (ab.includes('recon_drone') || ab.includes('global_recon') || ab.includes('sigint_scan')) &&
      rawAp >= (GAME_CONSTANTS.RECON_AP_COST || 1) &&
      (unit.battery == null || unit.battery > 0)
    ) {
      canUseAnyAbility = true;
    } else if (
      !def.oneShot &&
      def.chassis !== 'air_low' &&
      def.chassis !== 'air_high' &&
      def.chassis !== 'naval'
    ) {
      // Any eligible ground squad with >= 1 AP and !acted can still use Entrench/Drill!
      canUseAnyAbility = true;
    }
  }
  if (!canUseAnyAbility && hasRemainingStep && Array.isArray(unit.cargoIds) && unit.cargoIds.length > 0) {
    canUseAnyAbility = true;
  }

  const canAutoSwitch =
    !base.actionCamBusy &&
    !base.pointerBusy &&
    !hasRemainingStep &&
    !canMove &&
    !canAttack &&
    !canUseAnyAbility;

  return {
    canAutoSwitch,
    canMove,
    canAttack,
    canUseAnyAbility,
    hasRemainingStep,
    pointerBusy: base.pointerBusy,
    actionCamBusy: base.actionCamBusy
  };
}


// ═══════════════════════════════════════════════════════════════════════════
// INSTANT ATTACK TARGET CALLOUTS & CONTEXTUAL FPV TARGET PROFILES
// (100% presentation/UI layer — ZERO src/core/ edits!)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Compute instant, complete target acquisition callouts for EVERY discovered enemy on the map
 * whenever the player selects any unit or HQ strike mode:
 *   - `available`: enemies that can be struck RIGHT NOW (with expected damage, hit%, cover%, lethal flag)
 *   - `blocked`: discovered enemies that CANNOT be struck right now, with explicit reason:
 *       'ew_blocked' | 'out_of_range' | 'too_close' | 'no_los' | 'no_ammo' | 'no_ap' | 'no_spotter'
 */
export function computeAttackTargetCallouts(state, attacker, opts = {}) {
  const empty = { available: [], blocked: [], all: [] };
  if (!state || state.activeTeam !== 'player' || state.over) return empty;
  const hqMode = opts.hqMode || null;
  const fog = state.fog?.player;

  // Gather ALL discovered live enemies on the battlefield
  const visibleEnemies = getAliveUnits(state, 'enemy').filter((e) => {
    if (!e || !e.alive) return false;
    const isFogged = fog?.[e.y]?.[e.x] === 1;
    return Boolean(e.spotted || (!isFogged && e.concealedFor?.player !== true));
  });
  if (!visibleEnemies.length) return empty;

  const available = [];
  const blocked = [];

  // Mode A: Off-map HQ Strike (Artillery / Missile)
  if (hqMode === 'hq_artillery' || hqMode === 'hq_missile') {
    const hqDef = HQ_SUPPORT[hqMode];
    const baseDmg = hqDef?.damage || (hqMode === 'hq_missile' ? 58 : 26);
    for (const e of visibleEnemies) {
      const canHit = hqMode === 'hq_artillery'
        ? CombatSystem.hasLiveSpotterForZone(state, 'player', e.x, e.y, 1)
        : true;
      const item = {
        uid: e.uid,
        x: e.x,
        y: e.y,
        typeId: e.typeId,
        available: canHit,
        expectedDamage: baseDmg,
        minDamage: Math.round(baseDmg * 0.85),
        maxDamage: Math.round(baseDmg * 1.15),
        hitChance: 100,
        coverPct: 0,
        isLethal: baseDmg >= (e.hp || 1),
        jammed: false,
        reason: canHit ? null : 'no_spotter'
      };
      if (canHit) available.push(item);
      else blocked.push(item);
    }
    return { available, blocked, all: [...available, ...blocked] };
  }

  // Mode B: Selected Combat Unit (Mortar, FPV Radio/Fiber, Tank, Infantry, ATGM, MLRS, etc.)
  if (!attacker || !attacker.alive || attacker.team !== 'player') return empty;
  const aDef = getUnitType(attacker.typeId);
  if (!aDef || ((aDef.damage || 0) <= 0 && aDef.category !== 'drone')) return empty;

  const bonusFn = typeof opts.computeArtifactBonusFn === 'function' ? opts.computeArtifactBonusFn : null;
  const rangeInfo = CombatSystem.getEffectiveAttackRange(state, attacker);
  const validList = CombatSystem.getValidAttackTargets(state, attacker) || [];
  const validSet = new Set(validList.map((tg) => `${tg.x},${tg.y}`));

  for (const e of visibleEnemies) {
    const preview = CombatSystem.previewAttack(state, attacker, e.x, e.y);
    const inValid = validSet.has(`${e.x},${e.y}`);
    const dist = Math.abs(attacker.x - e.x) + Math.abs(attacker.y - e.y);
    const jammed = Boolean(preview?.jammed && aDef.controlLink === 'radio');

    if (preview && preview.valid && inValid && !jammed) {
      let expDmg = Math.round(preview.expectedDamage || aDef.damage || 20);
      if (bonusFn) {
        expDmg += Math.max(0, Math.round(bonusFn(expDmg) || 0));
      }
      const coverPct = Math.round((preview.coverReduction || preview.coverBonus || 0) * 100);
      const hitChance = Math.round(
        preview.hitChance != null
          ? (preview.hitChance <= 1 ? preview.hitChance * 100 : preview.hitChance)
          : 92
      );
      available.push({
        uid: e.uid,
        x: e.x,
        y: e.y,
        typeId: e.typeId,
        available: true,
        expectedDamage: expDmg,
        minDamage: Math.round((preview.minDamage ?? expDmg * 0.85)),
        maxDamage: Math.round((preview.maxDamage ?? expDmg * 1.15)),
        hitChance,
        coverPct,
        isLethal: Boolean(preview.isLethal || expDmg >= (e.hp || 1)),
        jammed: false,
        reason: null
      });
    } else {
      let reason = 'out_of_range';
      const rk = String(preview?.reasonKey || '');
      if (jammed || rk.includes('jam') || rk.includes('ew')) {
        reason = 'ew_blocked';
      } else if ((attacker.maxAmmo > 0 && (attacker.ammo || 0) <= 0) || rk.includes('ammo')) {
        reason = 'no_ammo';
      } else if ((attacker.ap || 0) <= 0 || rk.includes('ap') || rk.includes('fired')) {
        reason = 'no_ap';
      } else if (dist < (rangeInfo?.minRange || 0) || rk.includes('min_range') || rk.includes('too_close')) {
        reason = 'too_close';
      } else if (dist > (rangeInfo?.maxRange || aDef.range || 1) || rk.includes('range')) {
        reason = 'out_of_range';
      } else if (rk.includes('los') || rk.includes('line_of_sight')) {
        reason = 'no_los';
      }
      blocked.push({
        uid: e.uid,
        x: e.x,
        y: e.y,
        typeId: e.typeId,
        available: false,
        expectedDamage: 0,
        minDamage: 0,
        maxDamage: 0,
        hitChance: 0,
        coverPct: 0,
        isLethal: false,
        jammed: reason === 'ew_blocked',
        reason
      });
    }
  }

  return { available, blocked, all: [...available, ...blocked] };
}

/**
 * Compute full weapon Attack Range Grid (both from current unit position and dynamically
 * from a hovered green movement tile for Move-and-Fire Preview!).
 * Respects minRange..maxRange (e.g. Mortar 2–7 ring), LOS for direct-fire weapons,
 * and returns visible enemies reachable from `origin` so the renderer can draw live sightlines
 * and "Can hit from here!" badges before the player commits the move.
 */
export function computeAttackRangeGrid(state, unit, fromPos = null) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || state.over) return null;
  const def = getUnitType(unit.typeId);
  if (!def) return null;

  const isCombat = (def.damage || 0) > 0 && (def.range || 0) > 0;
  if (!isCombat) return null;

  const rangeInfo = CombatSystem.getEffectiveAttackRange(state, unit) || {};
  const minRange = Math.max(1, rangeInfo.minRange ?? def.minRange ?? 1);
  const maxRange = Math.min(12, rangeInfo.maxRange ?? def.range ?? 0);
  if (maxRange <= 0) return null;

  const ox = fromPos && Number.isFinite(fromPos.x) ? fromPos.x : unit.x;
  const oy = fromPos && Number.isFinite(fromPos.y) ? fromPos.y : unit.y;
  const isPreview = Boolean(fromPos && (ox !== unit.x || oy !== unit.y));

  const W = state.width || 16;
  const H = state.height || 12;
  const tiles = [];
  const tileSet = new Set();

  const x0 = Math.max(0, ox - maxRange);
  const x1 = Math.min(W - 1, ox + maxRange);
  const y0 = Math.max(0, oy - maxRange);
  const y1 = Math.min(H - 1, oy + maxRange);

  for (let gy = y0; gy <= y1; gy++) {
    for (let gx = x0; gx <= x1; gx++) {
      const d = Math.abs(gx - ox) + Math.abs(gy - oy);
      if (d >= minRange && d <= maxRange) {
        tiles.push({ x: gx, y: gy, dist: d });
        tileSet.add(`${gx},${gy}`);
      }
    }
  }

  const borderTiles = [];
  for (let i = 0; i < tiles.length; i++) {
    const tl = tiles[i];
    const n = !tileSet.has(`${tl.x},${tl.y - 1}`);
    const s = !tileSet.has(`${tl.x},${tl.y + 1}`);
    const e = !tileSet.has(`${tl.x + 1},${tl.y}`);
    const w = !tileSet.has(`${tl.x - 1},${tl.y}`);
    if (n || s || e || w) {
      borderTiles.push({ x: tl.x, y: tl.y, n, s, e, w });
    }
  }

  // Determine which currently discovered live enemies would be in sights from (ox, oy)
  const isIndirect = Boolean(
    def.category === 'artillery' ||
    def.category === 'drone' ||
    def.category === 'strike' ||
    unit.typeId === 'mor' ||
    unit.typeId === 'mrl' ||
    def.indirect
  );
  const fog = state.fog?.player;
  const visibleEnemies = getAliveUnits(state, 'enemy').filter((en) => {
    if (!en || !en.alive) return false;
    const isFogged = fog?.[en.y]?.[en.x] === 1;
    return Boolean(en.spotted || (!isFogged && en.concealedFor?.player !== true));
  });

  const hasAmmo = unit.maxAmmo == null || (unit.ammo || 0) > 0;
  const reachableEnemies = [];
  if (hasAmmo) {
    for (const en of visibleEnemies) {
      const d = Math.abs(en.x - ox) + Math.abs(en.y - oy);
      if (d < minRange || d > maxRange) continue;
      if (!isIndirect && !MapEngine.hasLos(state, ox, oy, en.x, en.y)) continue;
      // Radio drones respect visible enemy EW domes
      let jammed = false;
      if (def.controlLink === 'radio' && Array.isArray(state.ewZones)) {
        for (const z of state.ewZones) {
          if (z && z.team && z.team !== unit.team) {
            const dz = Math.abs(en.x - z.x) + Math.abs(en.y - z.y);
            if (dz <= (z.radius || 3)) {
              jammed = true;
              break;
            }
          }
        }
      }
      if (jammed) continue;
      reachableEnemies.push({
        uid: en.uid,
        x: en.x,
        y: en.y,
        typeId: en.typeId,
        dist: d
      });
    }
  }

  return {
    unitId: unit.uid,
    typeId: unit.typeId,
    origin: { x: ox, y: oy },
    minRange,
    maxRange,
    isPreview,
    isIndirect,
    tiles,
    borderTiles,
    reachableEnemies
  };
}

/**
 * Screen-Space Badge Collision Solver (Stage 2):
 * Prevents floating 3D tactical badges ("IN SIGHT", "Can hit from here!", selected squad nameplate,
 * "+35% COVER", "OUT OF RANGE") from overlapping on screen.
 *   - Keeps at most `maxVisible` (default 3) highest-priority badges simultaneously
 *   - Pushes colliding rects apart vertically by >= `gapY` (default 6px) inside [minY..maxY]
 */
export function resolveScreenBadgeCollisions(items, opts = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const gapY = opts.gapY ?? 6;
  const gapX = opts.gapX ?? 6;
  const maxVisible = opts.maxVisible ?? 3;
  const minX = opts.minX ?? 8;
  const maxX = opts.maxX ?? 1272;
  const minY = opts.minY ?? 54;
  const maxY = opts.maxY ?? 680;

  // Sort by priority desc, preserving stable order on tie
  const ranked = items
    .map((it, idx) => ({ ...it, _origIdx: idx, priority: it.priority ?? 0 }))
    .sort((a, b) => (b.priority - a.priority) || (a._origIdx - b._origIdx))
    .slice(0, Math.max(1, maxVisible));

  const overlaps = (ax, ay, aw, ah, b) =>
    ax < b.x + b.w + gapX &&
    ax + aw + gapX > b.x &&
    ay < b.y + b.h + gapY &&
    ay + ah + gapY > b.y;

  const placed = [];
  for (let i = 0; i < ranked.length; i++) {
    const it = ranked[i];
    const w = Math.max(20, it.w || 80);
    const h = Math.max(16, it.h || 22);
    const x = Math.max(minX, Math.min(Math.max(minX, maxX - w), it.x ?? minX));
    const baseY = Math.max(minY, Math.min(Math.max(minY, maxY - h), it.y ?? minY));

    let y = baseY;
    let found = !placed.some((p) => overlaps(x, y, w, h, p));

    // Try nudging upward first (keeping badge above unit/target), then downward if hitting top HUD
    if (!found) {
      let candUp = baseY;
      for (let step = 0; step < 8; step++) {
        const hit = placed.find((p) => overlaps(x, candUp, w, h, p));
        if (!hit) {
          y = candUp;
          found = true;
          break;
        }
        candUp = hit.y - h - gapY;
        if (candUp < minY) break;
      }
    }
    if (!found) {
      let candDown = baseY;
      for (let step = 0; step < 8; step++) {
        const hit = placed.find((p) => overlaps(x, candDown, w, h, p));
        if (!hit) {
          y = candDown;
          found = true;
          break;
        }
        candDown = hit.y + hit.h + gapY;
        if (candDown + h > maxY) break;
      }
    }

    y = Math.max(minY, Math.min(Math.max(minY, maxY - h), y));
    placed.push({ ...it, x, y, w, h });
  }

  return placed;
}

const FPV_ARMOR_TYPES = new Set(['tnk', 'apc', 'ifv']);
const FPV_INFANTRY_TYPES = new Set(['inf', 'ass', 'par', 'eng', 'atg', 'atgm', 'mor', 'mortar', 'uav', 'rec', 'fpv', 'fpv_fiber', 'bmb']);
const FPV_SOFT_VEHICLE_TYPES = new Set(['supply_truck', 'ew', 'rer_station', 'mrl', 'mlrs', 'sam', 'aid', 'aa', 'art']);

/**
 * Resolve contextual FPV targeting zones, auto-strike button label & map-aware radio callout
 * strictly matched to the target's real class (Armor vs Infantry/Crews vs Soft Vehicles/EW/AA)
 * and battlefield biome (Urban city blocks vs open terrain)!
 */
export function classifyFpvTargetProfile(targetTypeId, state = null) {
  let targetClass = 'armor';
  if (FPV_INFANTRY_TYPES.has(targetTypeId)) {
    targetClass = 'infantry';
  } else if (FPV_SOFT_VEHICLE_TYPES.has(targetTypeId)) {
    targetClass = 'soft_vehicle';
  } else if (FPV_ARMOR_TYPES.has(targetTypeId)) {
    targetClass = 'armor';
  } else {
    const def = getUnitType(targetTypeId);
    if (def?.chassis === 'foot') targetClass = 'infantry';
    else if (def?.chassis === 'wheeled') targetClass = 'soft_vehicle';
  }

  // Detect urban map so radio callout NEVER mentions "trees" in stone city blocks!
  const scId = state?.scenarioId || '';
  const mapGen = state?.scenario?.mapGen || '';
  const isUrbanMap = Boolean(
    scId === 'bakhmut' || scId === 'avdiivka' || scId === 'mariupol' ||
    mapGen === 'urban' || mapGen === 'siege' || mapGen === 'industrial'
  );

  if (targetClass === 'infantry') {
    return {
      targetClass: 'infantry',
      isUrbanMap,
      autoBtnKey: 'fpv3d.auto_strike_infantry',
      zones: {
        top: 'fpv3d.inf_zone_window',
        side: 'fpv3d.inf_zone_firing_point',
        center: 'fpv3d.inf_zone_center',
        autoLock: 'fpv3d.inf_zone_auto_lock'
      },
      hitFloats: {
        top: 'fpv3d.inf_hit_window',
        side: 'fpv3d.inf_hit_firing_point',
        center: 'fpv3d.inf_hit_center'
      },
      radioKey: isUrbanMap ? 'radio.fpv_urban_infantry' : 'radio.fpv_field_infantry'
    };
  }

  if (targetClass === 'soft_vehicle') {
    return {
      targetClass: 'soft_vehicle',
      isUrbanMap,
      autoBtnKey: 'fpv3d.auto_strike_soft',
      zones: {
        top: 'fpv3d.soft_zone_antenna',
        side: 'fpv3d.soft_zone_cab',
        center: 'fpv3d.soft_zone_cargo',
        autoLock: 'fpv3d.soft_zone_auto_lock'
      },
      hitFloats: {
        top: 'fpv3d.soft_hit_antenna',
        side: 'fpv3d.soft_hit_cab',
        center: 'fpv3d.soft_hit_cargo'
      },
      radioKey: isUrbanMap ? 'radio.fpv_urban_soft' : 'radio.fpv_field_soft'
    };
  }

  return {
    targetClass: 'armor',
    isUrbanMap,
    autoBtnKey: 'fpv3d.auto_strike_btn',
    zones: {
      top: 'fpv3d.zone_cage',
      side: 'fpv3d.zone_tracks',
      center: 'fpv3d.zone_rear_turret',
      autoLock: 'fpv3d.zone_auto_lock'
    },
    hitFloats: {
      top: 'fpv3d.hit_cage_float',
      side: 'fpv3d.hit_tracks_float',
      center: 'fpv3d.hit_rear_float'
    },
    radioKey: isUrbanMap ? 'radio.fpv_urban_armor' : 'radio.fpv_launch'
  };
}

/**
 * Hard per-unit AI step watchdog (3.5s) — guarantees the Enemy Turn phase
 * NEVER deadlocks even if a camera promise, VFX timer, or animation hangs.
 */
export const AI_UNIT_STEP_WATCHDOG_MS = 3500;

export function runWithStepWatchdog(stepPromise, watchdogMs = AI_UNIT_STEP_WATCHDOG_MS, onTimeout = null) {
  const limit = Math.max(50, Number(watchdogMs) || AI_UNIT_STEP_WATCHDOG_MS);
  let timerId = null;
  let settled = false;
  return new Promise((resolve) => {
    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      resolve(res);
    };
    timerId = setTimeout(() => {
      if (typeof onTimeout === 'function') {
        try {
          onTimeout();
        } catch (_) {}
      }
      finish({ timedOut: true, ok: false });
    }, limit);
    Promise.resolve(stepPromise)
      .then((value) => finish({ timedOut: false, ok: true, value }))
      .catch((error) => finish({ timedOut: false, ok: false, error }));
  });
}

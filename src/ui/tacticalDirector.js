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
import { getUnitType, HQ_SUPPORT, CHASSIS, TERRAIN, WEATHER, GAME_CONSTANTS, VETERAN_TRAITS } from '../core/config.js';
import { MapEngine } from '../core/map.js';
import { CombatSystem } from '../core/combat.js';
import { UnitManager } from '../core/units.js';
import { canIssueHommHqOrder, isHommHqAllowedInTact } from './hommLoopHud.js';
import { getPickupAt, getActivePickups } from './tacticalPickups.js';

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

export const AUTO_SUPPLY_TRIGGER_THRESHOLD = 0.50;

/**
 * Returns all alive friendly units (excluding supply trucks & static objects)
 * whose ammo or battery dropped to `<= threshold` (default 50%: e.g. <= 1/3 for FPV/mortar or <= 2/4..5 for inf/tank)
 * or which are out of supply.
 */
export function getAlliesNeedingResupply(state, team = 'player', threshold = AUTO_SUPPLY_TRIGGER_THRESHOLD) {
  if (!state) return [];
  const allies = getAliveUnits(state, team);
  const needy = [];
  for (let i = 0; i < allies.length; i++) {
    const a = allies[i];
    if (!a || !a.alive || a.typeId === 'supply_truck') continue;
    const d = getUnitType(a.typeId);
    if (!d || d.staticObj) continue;
    // Strict Tact 5 ammo trigger threshold: only dispatch Supply Truck when an ally's ammo <= 50% maxAmmo!
    const lowAmmo = a.maxAmmo != null && a.maxAmmo > 0 && ((a.ammo ?? a.maxAmmo) / a.maxAmmo) <= threshold + 1e-6;
    if (!lowAmmo) continue;
    const lowBat = a.maxBattery != null && a.maxBattery > 0 && ((a.battery ?? a.maxBattery) / a.maxBattery) <= threshold + 1e-6;
    const outSup = a.inSupply === false;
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
  return needy;
}

/**
 * True when NO friendly combat unit needs urgent resupply (all have > 50% ammo/battery and are in supply).
 */
export function isArmyAmmoFull(state, team = 'player', threshold = AUTO_SUPPLY_TRIGGER_THRESHOLD) {
  return getAlliesNeedingResupply(state, team, threshold).length === 0;
}

/**
 * Smart Supply Truck queue filter:
 * Excludes `supply_truck` from manual click-through & Tab cycling whenever the 5-tact
 * autonomous rear conveyor is enabled (`conveyorEnabled !== false`), or when all allies have > 50% ammo!
 */
export function shouldSkipSupplyTruckInQueue(state, unit, opts = {}) {
  if (!state || !unit || unit.typeId !== 'supply_truck') return false;
  if (opts?.conveyorEnabled === true) return true;
  return isArmyAmmoFull(state, unit.team || 'player', AUTO_SUPPLY_TRIGGER_THRESHOLD);
}

// ═══════════════════════════════════════════════════════════════════════════
// 5-TACT ROUND CONVEYOR ON BAKHMUT & SAFE AUTONOMOUS REAR TRUCK (TACT 5)
// 100% presentation / controller layer — ZERO src/core/ mutations!
// ═══════════════════════════════════════════════════════════════════════════

export const CONVEYOR_MODES = Object.freeze(['strict', 'flexible', 'free']);

export const TACT_STEPS = Object.freeze([
  Object.freeze({ num: 1, id: 'recon', shortKey: 'tact.1.short', titleKey: 'tact.1.title', hqAllowed: Object.freeze(['hq_satellite']) }),
  Object.freeze({ num: 2, id: 'suppress', shortKey: 'tact.2.short', titleKey: 'tact.2.title', hqAllowed: Object.freeze(['hq_artillery', 'hq_missile']) }),
  Object.freeze({ num: 3, id: 'breach', shortKey: 'tact.3.short', titleKey: 'tact.3.title', hqAllowed: Object.freeze([]) }),
  Object.freeze({ num: 4, id: 'finisher', shortKey: 'tact.4.short', titleKey: 'tact.4.title', hqAllowed: Object.freeze([]) }),
  Object.freeze({ num: 5, id: 'auto_rear', shortKey: 'tact.5.short', titleKey: 'tact.5.title', hqAllowed: Object.freeze([]) })
]);

const TACT1_RECON_SET = new Set(['rec', 'uav', 'sat', 'rer_station']);
const TACT2_SUPPRESS_SET = new Set(['mor', 'mortar', 'mrl', 'mlrs', 'fpv_fiber', 'fpv', 'atg', 'atgm', 'bmb', 'aid', 'crm', 'bal', 'sbm']);

function _hasUidInCollection(coll, uid) {
  if (!coll || uid == null) return false;
  if (coll instanceof Set) return coll.has(uid);
  if (Array.isArray(coll)) return coll.includes(uid);
  return false;
}

/**
 * Base tact number (1..5) for a unit or typeId before `[W]` Ambush deferral:
 *   1: Recon UAVs (`rec`, `uav`, `sat`, `rer_station`)
 *   2: Suppression & Strike Crews (`mor`, `fpv_fiber`, `fpv`, `atg`, `mrl`, `bmb`, `aid`)
 *   3: Breach & Engineers (`eng`, `ass`, `inf`, `par`, `tnk`, `apc`, `ifv` + remaining mobile ground units)
 *   5: Autonomous Supply Truck (`supply_truck`)
 *   0: Static objects (`hq_bunker`, `for`)
 */
export function getUnitBaseTact(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  if (!typeId) return 0;
  const def = getUnitType(typeId);
  if (def?.staticObj) return 0;
  if (typeId === 'supply_truck') return 5;
  if (TACT1_RECON_SET.has(typeId)) return 1;
  if (TACT2_SUPPRESS_SET.has(typeId)) return 2;
  return 3;
}

/**
 * Effective tact number (1..5) accounting for Tact 2 `[W]` Ambush deferral into Tact 4 (`finisher`).
 */
export function getEffectiveUnitTact(unit, ambushWaitIds = null) {
  if (!unit) return 0;
  const base = getUnitBaseTact(unit);
  if (base === 0 || base === 5) return base;
  if (base === 2 && _hasUidInCollection(ambushWaitIds, unit.uid)) {
    return 4;
  }
  return base;
}

/**
 * Returns true if `unit` is permitted to receive orders right now under `tactState`.
 *   - `supply_truck` is ALWAYS excluded from manual click-through (acts autonomously in Tact 5).
 *   - `strict`: only units belonging to `tactState.currentTact` can act.
 *   - `flexible` / `free`: manual override inside the round is permitted for all non-truck combat units.
 */
export function canUnitActInTact(state, unit, tactState = null) {
  if (!state || !unit || !unit.alive || unit.team !== 'player') return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  if (unit.typeId === 'supply_truck' && tactState?.enabled !== false) return false;
  if (!tactState || !tactState.enabled || tactState.mode === 'free' || tactState.mode === 'flexible') {
    return true;
  }
  const curTact = Number(tactState.currentTact) || 1;
  return getEffectiveUnitTact(unit, tactState.ambushWaitIds) === curTact;
}

/**
 * Key Ambush `[W]` Mechanic:
 * A Tact 2 fire-support crew (`mor`, `fpv_fiber`, `fpv`, `atg`) with `ap > 0` and `!acted`
 * can press `⏳ В засаду [W]` in Tact 2 to defer its strike into **Tact 4 (Fire Finisher)**
 * after Tact 3 infantry/armor reveal enemy units around corners!
 */
export function canDeferToAmbushTact4(state, unit, tactState = null) {
  if (!state || !unit || !unit.alive || unit.team !== 'player') return false;
  if (unit.acted || (unit.ap || 0) <= 0) return false;
  if (!tactState || !tactState.enabled || tactState.mode === 'free') return false;
  if ((Number(tactState.currentTact) || 1) !== 2) return false;
  if (getUnitBaseTact(unit) !== 2) return false;
  if (_hasUidInCollection(tactState.ambushWaitIds, unit.uid)) return false;
  return true;
}

/**
 * Build pure view-model for `#initiative-strip` at the bottom of the screen (Steps 1..5).
 */
export function computeInitiativeStripModel(state, tactState = null, uiState = {}) {
  if (!state || state.over || !tactState || !tactState.enabled || tactState.mode === 'free') {
    return { visible: false, currentTact: 1, mode: tactState?.mode || 'free', steps: [] };
  }
  const curTact = Math.max(1, Math.min(5, Number(tactState.currentTact) || 1));
  const heldSet = uiState?.heldUnitIds;
  const ambushIds = tactState.ambushWaitIds;
  const mobile = getAliveUnits(state, 'player').filter((u) => {
    const def = getUnitType(u.typeId);
    return u && u.alive && u.embarkedInId == null && def && !def.staticObj;
  });

  const steps = TACT_STEPS.map((st) => {
    const unitsInStep = mobile.filter((u) => getEffectiveUnitTact(u, ambushIds) === st.num);
    const readyUnits = unitsInStep.filter((u) => {
      if (st.num === 5) {
        return uiState?.rearSupplyAuto !== false && !isArmyAmmoFull(state, 'player', AUTO_SUPPLY_TRIGGER_THRESHOLD);
      }
      if (_hasUidInCollection(heldSet, u.uid)) return false;
      return (u.ap || 0) >= 1;
    });
    let status = 'pending';
    if (state.activeTeam !== 'player' || uiState?.aiRunning) {
      status = 'done';
    } else if (st.num < curTact) {
      status = (st.num === 4 && unitsInStep.length === 0) ? 'skipped' : 'done';
    } else if (st.num === curTact) {
      status = 'active';
    } else if (st.num === 4 && unitsInStep.length === 0 && curTact > 2) {
      status = 'skipped';
    } else if (st.num === 5 && (unitsInStep.length === 0 || uiState?.rearSupplyAuto === false || isArmyAmmoFull(state, 'player', AUTO_SUPPLY_TRIGGER_THRESHOLD))) {
      status = curTact === 5 ? 'active' : 'pending';
    }
    return {
      ...st,
      status,
      totalCount: unitsInStep.length,
      readyCount: readyUnits.length,
      leadUnitId: readyUnits[0]?.uid ?? unitsInStep[0]?.uid ?? null,
      unitTypes: unitsInStep.slice(0, 4).map((u) => u.typeId)
    };
  });

  return {
    visible: true,
    currentTact: curTact,
    mode: tactState.mode || 'strict',
    ambushCount: mobile.filter((u) => getEffectiveUnitTact(u, ambushIds) === 4).length,
    steps
  };
}

export const MAX_AUTO_RESUPPLY_TARGETS = 2;
export const AUTO_RESUPPLY_RADIUS = 3;

/**
 * Hard Survival Filter: returns TRUE if `(gx, gy)` is inside the direct-fire envelope (range + clear LOS)
 * of ANY alive discovered enemy (`spotted` or un-fogged & unconcealed), OR adjacent (`<= 1` tile) to any visible enemy.
 * Capital buildings (`building` / `urban_block`) block `MapEngine.hasLos`, allowing the supply truck to shelter behind them!
 */
export function isTileUnderVisibleEnemyDirectFire(state, gx, gy, team = 'player') {
  if (!state || !isInBounds(state, gx, gy)) return true;
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const fogGrid = state.fog?.[team === 'enemy' ? 'ai' : 'player'];
  const weather = WEATHER[state.weather] || WEATHER.clear;
  const enemies = getAliveUnits(state, enemyTeam);

  for (let i = 0; i < enemies.length; i++) {
    const enemy = enemies[i];
    if (!enemy || !enemy.alive || enemy.embarkedInId != null) continue;
    const isVisible = Boolean(
      enemy.spotted ||
      (fogGrid?.[enemy.y]?.[enemy.x] === 0 && enemy.concealedFor?.[team] !== true)
    );
    if (!isVisible) continue;

    const uType = getUnitType(enemy.typeId);
    if (!uType || (uType.damage || 0) <= 0 || (uType.range || 0) >= 50) continue;
    if (enemy.ammo != null && enemy.ammo <= 0) continue;
    if (enemy.battery != null && enemy.battery <= 0) continue;

    const d = Math.abs(enemy.x - gx) + Math.abs(enemy.y - gy);
    if (d <= 1) return true;

    const isIndirectOrDrone = Boolean(
      uType.category === 'drone' ||
      uType.abilities?.includes('indirect') ||
      CHASSIS[uType.chassis]?.isAir
    );
    if (isIndirectOrDrone) continue;

    let maxRange = uType.range || 1;
    if (!enemy.inSupply && maxRange > 2) {
      maxRange = Math.max(2, maxRange - 1);
    }
    const minRange = uType.minRange || 0;
    if (d >= minRange && d <= maxRange && MapEngine.hasLos(state, enemy.x, enemy.y, gx, gy)) {
      return true;
    }
  }
  return false;
}

function _isAdjacentToCapitalBuilding(state, gx, gy) {
  for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1], [-1, -1], [1, -1]]) {
    const tl = getTile(state, gx + dx, gy + dy);
    if (tl && (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker')) {
      return true;
    }
  }
  return false;
}

/**
 * Compute all tiles reachable by `truck` this turn where EVERY tile along the route AND the destination
 * is strictly outside direct fire of all discovered enemies (`!isTileUnderVisibleEnemyDirectFire`).
 */
export function computeSafeSupplyTruckReachable(state, truck) {
  if (!state || !truck || !truck.alive) return [];
  const team = truck.team || 'player';
  const maxAp = Math.max(0, truck.ap || 0);
  const W = state.width || 18;
  const H = state.height || 14;
  const distArr = new Float64Array(W * H);
  const prevArr = new Int32Array(W * H);
  distArr.fill(Infinity);
  prevArr.fill(-1);

  const startIdx = truck.y * W + truck.x;
  distArr[startIdx] = 0;
  const open = [startIdx];
  const visited = new Uint8Array(W * H);

  const maxDijkstraSteps = W * H * 4;
  let dijkstraSteps = 0;
  while (open.length > 0 && dijkstraSteps++ < maxDijkstraSteps) {
    let bestPos = 0;
    let bestCost = distArr[open[0]];
    for (let i = 1; i < open.length; i++) {
      if (distArr[open[i]] < bestCost) {
        bestCost = distArr[open[i]];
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

      const tile = getTile(state, nx, ny);
      if (!tile) continue;
      // Avoid detected enemy minefields
      if (
        tile.type === 'minefield' &&
        tile.mineOwner !== team &&
        Array.isArray(tile.mineDetectedBy) &&
        tile.mineDetectedBy.includes(team)
      ) {
        continue;
      }
      // Hard survival filter on every route step!
      if (isTileUnderVisibleEnemyDirectFire(state, nx, ny, team)) continue;

      const occ = getUnitAt(state, nx, ny);
      if (occ && occ.alive && occ.uid !== truck.uid) {
        // Cannot pass through visible enemies
        if (occ.team !== team) continue;
      }

      const stepCost = MapEngine.getMoveCost(state, truck, nx, ny);
      if (!Number.isFinite(stepCost)) continue;
      const nc = bestCost + stepCost;
      if (nc <= maxAp + 1e-6 && nc < distArr[nIdx]) {
        distArr[nIdx] = nc;
        prevArr[nIdx] = uIdx;
        open.push(nIdx);
      }
    }
  }

  const results = [];
  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      const idx = gy * W + gx;
      if (!Number.isFinite(distArr[idx])) continue;
      const occ = getUnitAt(state, gx, gy);
      if (occ && occ.alive && occ.uid !== truck.uid) continue;
      if (isTileUnderVisibleEnemyDirectFire(state, gx, gy, team)) continue;

      // Reconstruct safe path (strictly bounded against any cyclic parent edge)
      const path = [];
      let cur = idx;
      let pathGuard = 0;
      const maxPathSteps = W * H + 4;
      while (cur !== -1 && pathGuard++ < maxPathSteps) {
        const cx = cur % W;
        const cy = (cur - cx) / W;
        path.push({ x: cx, y: cy });
        cur = prevArr[cur];
      }
      path.reverse();
      results.push({ x: gx, y: gy, cost: distArr[idx], path });
    }
  }
  return results;
}

function _computeAllyNeedUrgency(allyUnit) {
  let frac = 1.0;
  if (allyUnit.maxAmmo != null && allyUnit.maxAmmo > 0) {
    frac = Math.min(frac, (allyUnit.ammo ?? allyUnit.maxAmmo) / allyUnit.maxAmmo);
  }
  if (allyUnit.maxBattery != null && allyUnit.maxBattery > 0) {
    frac = Math.min(frac, (allyUnit.battery ?? allyUnit.maxBattery) / allyUnit.maxBattery);
  }
  if (allyUnit.inSupply === false || allyUnit.status === 'out_of_supply') {
    frac = Math.min(frac, 0.25);
  }
  // Higher score = more urgent need; completely dry (ammo === 0) FPV/Mortar/ATGM crews get #1 priority!
  let urgency = (1.0 - frac) * 100;
  const isDryAmmo = allyUnit.maxAmmo != null && allyUnit.maxAmmo > 0 && (allyUnit.ammo ?? 0) <= 0;
  if (isDryAmmo && ['fpv_fiber', 'fpv', 'mor', 'atg', 'mrl'].includes(allyUnit.typeId)) {
    urgency += 165;
  } else if (isDryAmmo) {
    urgency += 95;
  }
  if (allyUnit.hasWounded) urgency += 35;
  if (allyUnit.status === 'immobilized') urgency += 25;
  if (['tnk', 'mor', 'fpv_fiber', 'fpv', 'atg', 'ass'].includes(allyUnit.typeId)) urgency += 8;
  return urgency;
}

export function isWithinTruckResupplyRadius(tx, ty, ax, ay, maxRadius = AUTO_RESUPPLY_RADIUS) {
  const dx = Math.abs(tx - ax);
  const dy = Math.abs(ty - ay);
  // Strict Manhattan <= 3 guarantees both Euclidean <= 3 and Chebyshev <= 3
  return (dx + dy) <= maxRadius;
}

/**
 * Plan Tact 5 Autonomous Safe Supply Truck execution:
 *   1) If `rearSupplyAuto === false` (`Тыл: Стоп`) -> 0 movement, 0 forward advance (`stoppedByToggle: true`).
 *   2) If all allies have >= 95% ammo/battery -> skips in 0 sec (`skipZeroSec: true`).
 *   3) Routes ONLY along tiles safe from visible enemy direct fire, sheltering behind capital buildings,
 *      and picks at most `MAX_AUTO_RESUPPLY_TARGETS` (2) neediest allies within radius 3 tiles.
 *   4) If forward squads pushed right under enemy guns and NO safe tile exists within 3 tiles,
 *      does NOT drive into fire — waits behind nearest cover with `waitBehindCover: true`!
 */
export function planSafeAutoSupplyTurn(state, truck, opts = {}) {
  const rearSupplyAuto = opts.rearSupplyAuto !== false;
  if (!state || !truck || !truck.alive) {
    return { skipZeroSec: true, stoppedByToggle: false, move: null, resupplyTargets: [], waitBehindCover: false };
  }
  if (!rearSupplyAuto) {
    return { skipZeroSec: true, stoppedByToggle: true, move: null, resupplyTargets: [], waitBehindCover: false };
  }
  if (typeof truck.resupplyCharges === 'number' && truck.resupplyCharges <= 0) {
    return { skipZeroSec: true, stoppedByToggle: false, move: null, resupplyTargets: [], waitBehindCover: false };
  }

  const team = truck.team || 'player';
  const rawNeedy = getAlliesNeedingResupply(state, team, AUTO_SUPPLY_TRIGGER_THRESHOLD);
  if (rawNeedy.length === 0) {
    return { skipZeroSec: true, stoppedByToggle: false, move: null, resupplyTargets: [], waitBehindCover: false };
  }

  const needyUnits = rawNeedy
    .map((n) => (state.units || []).find((u) => u && u.alive && u.uid === n.uid))
    .filter(Boolean)
    .sort((a, b) => _computeAllyNeedUrgency(b) - _computeAllyNeedUrgency(a));

  if (!needyUnits.length) {
    return { skipZeroSec: true, stoppedByToggle: false, move: null, resupplyTargets: [], waitBehindCover: false };
  }

  const safeCandidates = computeSafeSupplyTruckReachable(state, truck);
  if (!safeCandidates.length) {
    return { skipZeroSec: false, stoppedByToggle: false, move: null, resupplyTargets: [], waitBehindCover: true };
  }

  const axis = computeFrontlineAxis(state, team);
  const maxCharges = typeof truck.resupplyCharges === 'number'
    ? Math.min(MAX_AUTO_RESUPPLY_TARGETS, truck.resupplyCharges)
    : MAX_AUTO_RESUPPLY_TARGETS;

  let bestDelivery = null;
  let bestDeliveryScore = -1e9;

  for (const cand of safeCandidates) {
    const inRangeNeedy = needyUnits.filter((a) => isWithinTruckResupplyRadius(cand.x, cand.y, a.x, a.y, AUTO_RESUPPLY_RADIUS));
    if (!inRangeNeedy.length) continue;

    const hasDryInRange = inRangeNeedy.some((a) => a.maxAmmo != null && a.maxAmmo > 0 && (a.ammo ?? 0) <= 0);
    // Never park ahead of our 1st-echelon frontline (slight +0.65 tolerance when rescuing a dry 0-ammo crew from a safe non-LOS tile)
    const maxProjLimit = hasDryInRange ? axis.frontlineMaxProj + 0.65 : axis.frontlineMaxProj + 0.15;
    if (axis.frontUnitsCount > 0 && axis.project(cand.x, cand.y) > maxProjLimit) {
      continue;
    }

    const chosen = inRangeNeedy.slice(0, maxCharges);
    const urgencySum = chosen.reduce((s, a) => s + _computeAllyNeedUrgency(a), 0);
    const tl = getTile(state, cand.x, cand.y);
    const bldgShield = _isAdjacentToCapitalBuilding(state, cand.x, cand.y) ? 26 : 0;
    const coverBonus = isCoverTerrain(tl) ? 22 : 0;
    const leash = MapEngine.getTruckHqDistance(state, team, cand.x, cand.y);
    const leashBonus = leash?.connected ? 18 : -25;
    const score = chosen.length * 140 + urgencySum + bldgShield + coverBonus + leashBonus - cand.cost * 2.5;

    if (score > bestDeliveryScore) {
      bestDeliveryScore = score;
      bestDelivery = { cand, targets: chosen };
    }
  }

  if (bestDelivery) {
    const mv = (bestDelivery.cand.x !== truck.x || bestDelivery.cand.y !== truck.y)
      ? bestDelivery.cand
      : null;
    return {
      skipZeroSec: false,
      stoppedByToggle: false,
      move: mv,
      resupplyTargets: bestDelivery.targets,
      waitBehindCover: false
    };
  }

  // No safe tile within 3 tiles of needy units yet (either far away or right under enemy guns):
  // Advance safely behind cover / capital buildings toward the highest-priority dry crew without entering enemy LOS!
  const leadNeedy = needyUnits[0];
  const leadIsDryCrew = leadNeedy.maxAmmo != null && (leadNeedy.ammo ?? 0) <= 0;
  let bestWait = null;
  let bestWaitScore = -1e9;
  const enemyTeamForTruck = team === 'player' ? 'enemy' : 'player';
  const noMobileEnemyGround = countEnemyMobileGroundUnits(state, enemyTeamForTruck) === 0;
  for (const cand of safeCandidates) {
    const projCap = leadIsDryCrew ? axis.frontlineMaxProj + 0.35 : axis.frontlineMaxProj - 0.25;
    if (axis.frontUnitsCount > 0 && axis.project(cand.x, cand.y) > projCap) {
      continue;
    }
    if (!noMobileEnemyGround && !leadIsDryCrew) {
      const fogDist = distanceToNearestFog(state, cand.x, cand.y, team);
      if (fogDist < 2.2) continue;
    }
    const tl = getTile(state, cand.x, cand.y);
    const shielded = _isAdjacentToCapitalBuilding(state, cand.x, cand.y) || isCoverTerrain(tl);
    const dNeedy = Math.hypot(cand.x - leadNeedy.x, cand.y - leadNeedy.y);
    const targetGap = leadIsDryCrew ? 2.0 : 3.2;
    const sc = (shielded ? 45 : 0) - Math.abs(dNeedy - targetGap) * 14.0 - cand.cost * 1.2;
    if (sc > bestWaitScore) {
      bestWaitScore = sc;
      bestWait = cand;
    }
  }

  const waitMove = bestWait && (bestWait.x !== truck.x || bestWait.y !== truck.y) ? bestWait : null;
  return {
    skipZeroSec: false,
    stoppedByToggle: false,
    move: waitMove,
    resupplyTargets: [],
    waitBehindCover: true
  };
}

/**
 * Execute replenishment from `truck` to `targetUnit` (within <= 3 tiles) using `UnitManager.resupplyUnit`
 * when inside core radius 2, or identical JSON state replenishment at radius 3 (ZERO src/core/ edits!).
 */
export function applySafeTruckResupply(state, truck, targetUnit) {
  if (!state || !truck || !truck.alive || !targetUnit || !targetUnit.alive) {
    return { ok: false };
  }
  if (!isWithinTruckResupplyRadius(truck.x, truck.y, targetUnit.x, targetUnit.y, AUTO_RESUPPLY_RADIUS)) {
    return { ok: false };
  }
  if (typeof truck.resupplyCharges === 'number' && truck.resupplyCharges <= 0) {
    return { ok: false };
  }

  const manhattan = Math.abs(truck.x - targetUnit.x) + Math.abs(truck.y - targetUnit.y);
  if (manhattan <= (GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2) && (truck.ap || 0) >= (GAME_CONSTANTS.RESUPPLY_AP_COST || 1)) {
    const coreRes = UnitManager.resupplyUnit(state, truck, targetUnit);
    if (coreRes?.ok) return coreRes;
  }

  let changed = false;
  if (targetUnit.maxAmmo != null && (targetUnit.ammo ?? targetUnit.maxAmmo) < targetUnit.maxAmmo) {
    targetUnit.ammo = targetUnit.maxAmmo;
    changed = true;
  }
  if (targetUnit.maxBattery != null && (targetUnit.battery ?? targetUnit.maxBattery) < targetUnit.maxBattery) {
    targetUnit.battery = targetUnit.maxBattery;
    changed = true;
  }
  if (targetUnit.status === 'immobilized') {
    targetUnit.status = targetUnit.inSupply ? 'combat_ready' : 'out_of_supply';
    delete targetUnit._recoverTurn;
    changed = true;
  }
  if (targetUnit.inSupply === false || targetUnit.status === 'out_of_supply' || targetUnit.status === 'exhausted') {
    targetUnit.inSupply = true;
    targetUnit.outOfSupplyTurns = 0;
    targetUnit.status = 'combat_ready';
    changed = true;
  }
  if (targetUnit.hasWounded) {
    const evRes = UnitManager.evacuateWounded?.(state, targetUnit, 'supply_truck');
    if (evRes?.ok) changed = true;
  }
  if (!changed) return { ok: false };

  truck.ap = Math.max(0, (truck.ap || 0) - 1);
  truck.acted = true;
  if (typeof truck.resupplyCharges === 'number') {
    truck.resupplyCharges = Math.max(0, truck.resupplyCharges - 1);
  }
  if (state.stats) {
    state.stats.resupplies = (state.stats.resupplies || 0) + 1;
  }
  return { ok: true };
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
  // Strictly hide manual ability bar during Spectator Auto-Battle & Cinema Demo so buttons never bounce over the viewport!
  if (uiState?.isSpectatorAutoBattle || uiState?.autoBattleActive || uiState?.isDemoMode || uiState?.cinemaDemoActive) {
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

  // Autonomous Supply Truck (Tact 5): never show manual action buttons; show clean Tact 5 status pill!
  if (unit.typeId === 'supply_truck' && Boolean(uiState?.tactState?.enabled)) {
    specs.push({
      id: 'supply_aura_status',
      labelKey: 'cbar.supply_aura_status',
      apCost: 0,
      allAp: false,
      isStatusOnly: true,
      disabled: true,
      shortfall: null,
      reasonKey: 'rear.auto_tact5_note',
      reasonParams: null,
      cls: 'cbar-status-supply',
      active: false
    });
    return specs;
  }

  // Strict Conveyor Guard: clicking a squad from another tact shows ONLY stats + "Acts in Tact N" (zero action buttons!)
  if (uiState?.tactState?.enabled && uiState.tactState.mode === 'strict' && !canUnitActInTact(state, unit, uiState.tactState)) {
    return [];
  }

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

  // 0a. KEY AMBUSH MECHANIC [W] in Tact 2: defer fire-support crew (`mor`, `fpv_fiber`, `fpv`, `atg`) into Tact 4!
  if (canDeferToAmbushTact4(state, unit, uiState?.tactState)) {
    specs.push({
      id: 'ambush_wait',
      labelKey: 'cbar.ambush_wait',
      apCost: 0,
      allAp: false,
      isHoldBtn: true,
      isAmbushBtn: true,
      hotkeyBadge: 'W',
      disabled: false,
      shortfall: null,
      reasonKey: null,
      cls: 'cbar-btn-ambush',
      active: false
    });
  }

  // 0b. Supply Truck Aura Status Pill (fallback when 5-tact conveyor is disabled)
  if (unit.typeId === 'supply_truck') {
    const needy = getAlliesNeedingResupply(state, 'player', AUTO_SUPPLY_TRIGGER_THRESHOLD);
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

// ═══════════════════════════════════════════════════════════════════════════
// DEV AUTO-BATTLE ("HEROES-STYLE") — 3 TACTICAL CHESS DOCTRINES ON BAKHMUT
// 100% honest core-rule evaluation (ZERO src/core/ edits!)
// ═══════════════════════════════════════════════════════════════════════════

export const AUTO_BATTLE_STEP_WATCHDOG_MS = 5500;
export const AUTO_BATTLE_SPEEDS = Object.freeze([0.5, 1, 2, 4]);

/**
 * Comfortable Spectator Auto-Battle step timings:
 *   - 0.5x (detailed study): 0.85s pan -> 1.45s highlighted route/aim pause -> action -> 0.95s post-action pause
 *   - 1x   (default):        0.55s pan -> 0.85s highlighted route/aim pause -> action -> 0.55s post-action pause
 *   - 2x / 4x:               fast forward
 */
export function getAutoBattleStepTimings(rawSpeed = 1) {
  const spd = Number(rawSpeed);
  if (Math.abs(spd - 0.5) < 0.01) {
    return { speed: 0.5, panMs: 850, intentMs: 1450, postMs: 950, watchdogMs: 7200 };
  }
  if (Math.abs(spd - 2) < 0.01) {
    return { speed: 2, panMs: 280, intentMs: 425, postMs: 275, watchdogMs: 4200 };
  }
  if (Math.abs(spd - 4) < 0.01) {
    return { speed: 4, panMs: 140, intentMs: 215, postMs: 140, watchdogMs: 3600 };
  }
  return { speed: 1, panMs: 550, intentMs: 850, postMs: 550, watchdogMs: 5500 };
}

export const AUTO_BATTLE_DOCTRINES = Object.freeze([
  Object.freeze({
    id: 'urban_assault',
    num: 1,
    nameKey: 'autobattle.doc_urban',
    shortKey: 'autobattle.doc_urban_short',
    descKey: 'autobattle.doc_urban_desc',
    customSelection: Object.freeze([
      { id: 'rec', n: 1 },
      { id: 'inf', n: 2 },
      { id: 'ass', n: 2 },
      { id: 'mor', n: 2 },
      { id: 'fpv_fiber', n: 1 },
      { id: 'fpv', n: 1 },
      { id: 'eng', n: 1 },
      { id: 'supply_truck', n: 1 }
    ])
  }),
  Object.freeze({
    id: 'drone_ambush',
    num: 2,
    nameKey: 'autobattle.doc_drone',
    shortKey: 'autobattle.doc_drone_short',
    descKey: 'autobattle.doc_drone_desc',
    customSelection: Object.freeze([
      { id: 'rec', n: 1 },
      { id: 'inf', n: 2 },
      { id: 'ass', n: 1 },
      { id: 'eng', n: 1 },
      { id: 'atg', n: 2 },
      { id: 'fpv_fiber', n: 2 },
      { id: 'fpv', n: 1 },
      { id: 'mor', n: 1 },
      { id: 'supply_truck', n: 1 }
    ])
  }),
  Object.freeze({
    id: 'armor_spearhead',
    num: 3,
    nameKey: 'autobattle.doc_armor',
    shortKey: 'autobattle.doc_armor_short',
    descKey: 'autobattle.doc_armor_desc',
    customSelection: Object.freeze([
      { id: 'rec', n: 1 },
      { id: 'tnk', n: 2 },
      { id: 'apc', n: 2 },
      { id: 'ass', n: 2 },
      { id: 'mor', n: 1 },
      { id: 'fpv_fiber', n: 1 },
      { id: 'supply_truck', n: 1 }
    ])
  })
]);

export const AUTO_BATTLE_DOCTRINE_MAP = Object.freeze(
  Object.fromEntries(AUTO_BATTLE_DOCTRINES.map((d) => [d.id, d]))
);

export function getAutoBattleDoctrine(id) {
  return AUTO_BATTLE_DOCTRINE_MAP[id] || AUTO_BATTLE_DOCTRINES[0];
}

function _isVisibleEnemyForAuto(state, e) {
  if (!e || !e.alive || e.team === 'player' || e.embarkedInId != null) return false;
  if (e.spotted) return true;
  const fogged = state.fog?.player?.[e.y]?.[e.x] === 1;
  return !fogged && e.concealedFor?.player !== true;
}

function _countFogAround(state, cx, cy, rad = 3) {
  const fog = state?.fog?.player;
  if (!fog) return 0;
  let cnt = 0;
  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > rad) continue;
      if (fog[cy + dy]?.[cx + dx] === 1) cnt++;
    }
  }
  return cnt;
}

function _countAdjRoadNeighbors(state, x, y) {
  let n = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (getTile(state, x + dx, y + dy)?.type === 'road') n++;
  }
  return n;
}

export const OPERATOR_LEASH_UNIT_SET = new Set(['fpv', 'fpv_fiber', 'atg', 'atgm', 'mor']);
export const FPV_OPERATOR_LEASH_UNIT_SET = new Set(['fpv', 'fpv_fiber']);
export const FPV_OPERATOR_LEASH_MIN_TILES = 3;
export const HEAVY_OPERATOR_LEASH_MIN_TILES = 4;
export const OPERATOR_LEASH_MIN_TILES = FPV_OPERATOR_LEASH_MIN_TILES;
export const MAX_FRIENDLY_ACTIVE_MINES = 3;

export function getOperatorLeashMinTiles(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  if (FPV_OPERATOR_LEASH_UNIT_SET.has(typeId)) return FPV_OPERATOR_LEASH_MIN_TILES;
  if (OPERATOR_LEASH_UNIT_SET.has(typeId)) return HEAVY_OPERATOR_LEASH_MIN_TILES;
  return 0;
}

export function countFriendlyActiveMines(state, team = 'player') {
  if (!state || !Array.isArray(state.grid)) return 0;
  let cnt = 0;
  for (let y = 0; y < state.grid.length; y++) {
    const row = state.grid[y];
    if (!row) continue;
    for (let x = 0; x < row.length; x++) {
      const tl = row[x];
      if (tl && tl.type === 'minefield' && tl.mineOwner === team) cnt++;
    }
  }
  return cnt;
}

export function isEnemyMobileUnit(unit) {
  if (!unit || !unit.alive || unit.embarkedInId != null) return false;
  if (unit.typeId === 'hq_bunker' || unit.typeId === 'for' || unit.typeId === 'supply_truck' || unit.typeId === 'rec' || unit.typeId === 'uav') return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj || def.category === 'recon' || (def.ap || unit.maxAp || 0) <= 0) return false;
  if ((def.damage || 0) <= 0) return false;
  if (unit.status === 'immobilized') return false;
  return true;
}

export function countEnemyMobileGroundUnits(state, enemyTeam = 'enemy') {
  const enemies = getAliveUnits(state, enemyTeam);
  let cnt = 0;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!isEnemyMobileUnit(e)) continue;
    if (e.typeId === 'supply_truck') continue;
    const def = getUnitType(e.typeId);
    if (!def || def.chassis === 'air_low' || def.chassis === 'air_high' || def.chassis === 'naval') continue;
    if (def.chassis === 'uav_crew' && e.typeId === 'rec') continue;
    cnt++;
  }
  return cnt;
}

/**
 * Safety leash for fire-support operators:
 *   - `fpv` / `fpv_fiber`: >= 3 tiles from every live enemy AND >= 2 tiles behind friendly vanguard (`ass`/`inf`/`eng`/`tnk`)
 *   - `mor` / `atg` / `atgm`: >= 4 tiles from every live enemy AND behind friendly vanguard
 */
export function evaluateOperatorLeash(state, unit, tx, ty, axis = null) {
  if (!state || !unit || !OPERATOR_LEASH_UNIT_SET.has(unit.typeId)) {
    return { allowed: true, minEnemyDist: Infinity, requiredMinDist: 0, behindFront: true, isRetreat: false };
  }
  const team = unit.team || 'player';
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const minEnemyLeash = getOperatorLeashMinTiles(unit);
  const liveMobileEnemies = getAliveUnits(state, enemyTeam).filter((e) => isEnemyMobileUnit(e));
  const liveStrongholds = getAliveUnits(state, enemyTeam).filter((e) => e && e.alive && (e.typeId === 'hq_bunker' || e.typeId === 'for'));

  const allies = getAliveUnits(state, team).filter((a) => a && a.alive && a.uid !== unit.uid && a.embarkedInId == null);
  const coreFront = allies.filter((a) => ['ass', 'inf', 'eng', 'tnk'].includes(a.typeId));
  const frontPool = coreFront.length > 0
    ? coreFront
    : allies.filter((a) => ['par', 'apc', 'ifv'].includes(a.typeId));

  let curMinDist = Infinity;
  let nextMinDist = Infinity;
  const visibleLeashEnemies = liveMobileEnemies.filter((e) => _isVisibleEnemyForAuto(state, e));
  const hqExposedEndgame = liveMobileEnemies.length <= 2 && liveStrongholds.some((sh) => _isVisibleEnemyForAuto(state, sh));
  // Keep operators safely leashed behind living frontline; relax leash to 2 when ZERO frontline spotters remain OR enemy HQ is exposed in endgame!
  const relaxFogLeash = (frontPool.length === 0 && visibleLeashEnemies.length === 0) || hqExposedEndgame;
  const enemyDistPool = (!relaxFogLeash && liveMobileEnemies.length > 0) ? liveMobileEnemies : liveStrongholds;
  const effectiveMinLeash = (!relaxFogLeash && liveMobileEnemies.length > 0) ? minEnemyLeash : 2;
  for (let i = 0; i < enemyDistPool.length; i++) {
    const e = enemyDistPool[i];
    const dCur = Math.abs(unit.x - e.x) + Math.abs(unit.y - e.y);
    const dNext = Math.abs(tx - e.x) + Math.abs(ty - e.y);
    if (dCur < curMinDist) curMinDist = dCur;
    if (dNext < nextMinDist) nextMinDist = dNext;
  }

  const ax = axis || computeFrontlineAxis(state, team);
  const H = state.height || 14;
  const enemyDirectShooters = liveMobileEnemies.filter((e) => {
    const ed = getUnitType(e.typeId);
    if (!ed || (ed.damage || 0) <= 0) return false;
    if (['mor', 'mrl', 'fpv', 'fpv_fiber', 'ew', 'rec', 'uav', 'bmb', 'aid'].includes(e.typeId)) return false;
    return true;
  });
  let behindFront = true;
  if (frontPool.length > 0 && enemyDirectShooters.length > 0) {
    let frontMaxProj = -Infinity;
    let frontLeadY = Infinity;
    for (let i = 0; i < frontPool.length; i++) {
      const f = frontPool[i];
      const p = ax.project(f.x, f.y);
      if (p > frontMaxProj) frontMaxProj = p;
      if (f.y < frontLeadY) frontLeadY = f.y;
    }
    const nextProj = ax.project(tx, ty);
    const isHeavyArty = unit.typeId === 'mor' || unit.typeId === 'mrl';
    const isFiberFpv = unit.typeId === 'fpv_fiber';
    const nextInCover = isCoverTerrain(getTile(state, tx, ty));
    const rearMargin = isHeavyArty && frontLeadY <= H - 4 ? 2 : (isFiberFpv && nextInCover ? 0.5 : 1);
    if (nextProj > frontMaxProj - (rearMargin - 0.30)) behindFront = false;
    if (team === 'player' && ax.dirY < -0.35 && ty < frontLeadY + (isFiberFpv && nextInCover ? 0.25 : rearMargin)) behindFront = false;
  }

  const allowed = nextMinDist >= effectiveMinLeash && behindFront;
  const isRetreat = allowed && curMinDist < effectiveMinLeash;
  return {
    allowed,
    minEnemyDist: nextMinDist,
    requiredMinDist: effectiveMinLeash,
    behindFront,
    isRetreat
  };
}

export function hasCombatCapableMobileSquads(state, team = 'player') {
  if (!state) return false;
  const alive = getAliveUnits(state, team);
  return alive.some((u) => {
    if (!u || !u.alive || u.embarkedInId != null) return false;
    if (u.typeId === 'hq_bunker' || u.typeId === 'for' || u.typeId === 'supply_truck' || u.typeId === 'rec' || u.typeId === 'uav') return false;
    const def = getUnitType(u.typeId);
    if (!def || def.staticObj || def.category === 'recon') return false;
    return (def.damage || 0) > 0;
  });
}

/**
 * Sector Collapse Rule (Endgame anti-stall & anti-16-empty-turns guard):
 *   1) If player has 0 combat-capable mobile squads left while enemy still has live armed squads,
 *      end immediately as Defeat instead of clicking through 15+ empty turns!
 *   2) If the enemy has 0 mobile squads left, >= 3 of 4 nodes of the final Stronghold/HQ are knocked out
 *      (or HP <= 34% maxHp), AND a friendly ground squad has closed within <= 3 tiles of the HQ,
 *      secure immediate Victory without dragging past Turn 14!
 */
export function evaluateSectorCollapseVictory(state, damageTrackerRef = null) {
  if (!state) return { collapsed: false };
  if (state.over) {
    return { collapsed: true, winner: state.winner || null, winReasonKey: state.winReasonKey || null };
  }
  const enemyAlive = getAliveUnits(state, 'enemy');
  const enemyMobile = enemyAlive.filter((e) => isEnemyMobileUnit(e));

  // Anti-16-empty-turns guard: if player has ZERO combat-capable mobile units left while enemy still fights
  if (!hasCombatCapableMobileSquads(state, 'player') && enemyMobile.length > 0) {
    state.over = true;
    state.winner = 'enemy';
    state.winReasonKey = 'summary.defeat_elim';
    return { collapsed: true, winner: 'enemy', winReasonKey: state.winReasonKey };
  }

  if (enemyMobile.length > 0) {
    return { collapsed: false };
  }

  const enemyStrongholds = enemyAlive.filter((e) => e.typeId === 'hq_bunker' || e.typeId === 'for');
  if (enemyStrongholds.length === 0) {
    state.over = true;
    state.winner = 'player';
    state.winReasonKey = 'summary.victory_elim';
    return { collapsed: true, winner: 'player', winReasonKey: state.winReasonKey };
  }

  const enemyHq = enemyStrongholds.find((e) => e.typeId === 'hq_bunker') || enemyStrongholds[0];
  if (!enemyHq || enemyStrongholds.length > 1) {
    return { collapsed: false };
  }

  const maxHp = Math.max(1, enemyHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450);
  const hpRatio = (enemyHq.hp || 0) / maxHp;
  const dmgRec = damageTrackerRef?.getRecord?.(enemyHq) || null;
  const sectors = Array.isArray(dmgRec?.sectors) ? dmgRec.sectors : null;
  const destroyedNodes = sectors ? sectors.filter((v) => v >= 2).length : 0;
  const crippledNodes = sectors ? sectors.filter((v) => v >= 1).length : 0;
  const threeOfFourOut = destroyedNodes >= 3 || hpRatio <= 0.45 || (crippledNodes >= 3 && hpRatio <= 0.50);
  if (!threeOfFourOut) {
    return { collapsed: false };
  }

  const playerGroundNearHq = getAliveUnits(state, 'player').some((u) => {
    if (!u || !u.alive || u.embarkedInId != null) return false;
    const d = getUnitType(u.typeId);
    if (!d || d.staticObj || d.chassis === 'air_low' || d.chassis === 'air_high' || d.chassis === 'naval') return false;
    if (u.typeId === 'rec' || u.typeId === 'uav') return false;
    const md = Math.abs(u.x - enemyHq.x) + Math.abs(u.y - enemyHq.y);
    const ed = Math.hypot(u.x - enemyHq.x, u.y - enemyHq.y);
    return md <= 3 || ed <= 3.15;
  });

  if (!playerGroundNearHq) {
    return { collapsed: false };
  }

  enemyHq.hp = 0;
  enemyHq.alive = false;
  enemyHq.captured = true;
  state.over = true;
  state.winner = 'player';
  state.winReasonKey = 'summary.victory_hq_captured';
  return { collapsed: true, winner: 'player', winReasonKey: state.winReasonKey };
}

/**
 * Compute vector from the center of friendly forward assault squads toward the center of mass
 * of revealed enemy forces (or nearest enemy control point / northern HQ sector when 0 contacts exist).
 */
export function computeCombatMineAxis(state, team = 'player') {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const allies = getAliveUnits(state, team).filter((u) => u && u.embarkedInId == null && !getUnitType(u.typeId)?.staticObj);
  const vanguard = allies.filter((u) => ['ass', 'inf', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId));
  const vanPool = vanguard.length > 0 ? vanguard : allies;
  const vanguardCenter = vanPool.length > 0
    ? {
        x: vanPool.reduce((s, u) => s + u.x, 0) / vanPool.length,
        y: vanPool.reduce((s, u) => s + u.y, 0) / vanPool.length
      }
    : { x: W * 0.5, y: H * 0.72 };

  const allEnemies = getAliveUnits(state, enemyTeam).filter((e) => e && e.alive && e.embarkedInId == null);
  const visibleEnemies = team === 'player'
    ? allEnemies.filter((e) => _isVisibleEnemyForAuto(state, e))
    : allEnemies.filter((e) => e.spotted || state.fog?.ai?.[e.y]?.[e.x] === 0);

  let enemyFocus = null;
  if (visibleEnemies.length > 0) {
    enemyFocus = {
      x: visibleEnemies.reduce((s, e) => s + e.x, 0) / visibleEnemies.length,
      y: visibleEnemies.reduce((s, e) => s + e.y, 0) / visibleEnemies.length
    };
  } else {
    const enemyHq = getAliveUnits(state, enemyTeam).find((e) => e.typeId === 'hq_bunker');
    enemyFocus = enemyHq
      ? { x: enemyHq.x, y: enemyHq.y }
      : { x: Math.floor(W * 0.5), y: 2 };
  }

  let dirX = enemyFocus.x - vanguardCenter.x;
  let dirY = enemyFocus.y - vanguardCenter.y;
  const len = Math.hypot(dirX, dirY);
  if (len < 0.5) {
    dirX = 0;
    dirY = team === 'player' ? -1 : 1;
  } else {
    dirX /= len;
    dirY /= len;
  }

  const rearUnits = allies.filter((u) => ['mor', 'supply_truck'].includes(u.typeId));
  const rearCenter = rearUnits.length > 0
    ? {
        x: rearUnits.reduce((s, u) => s + u.x, 0) / rearUnits.length,
        y: rearUnits.reduce((s, u) => s + u.y, 0) / rearUnits.length
      }
    : null;

  const friendlyMineCount = countFriendlyActiveMines(state, team);
  const enemyMobileGroundCount = countEnemyMobileGroundUnits(state, enemyTeam);

  return {
    vanguardCenter,
    enemyFocus,
    rearCenter,
    dirX,
    dirY,
    hasContacts: visibleEnemies.length > 0,
    friendlyMineCount,
    enemyMobileGroundCount,
    miningAllowed: friendlyMineCount < MAX_FRIENDLY_ACTIVE_MINES && enemyMobileGroundCount > 1
  };
}

/**
 * Score a candidate sapper mine tile `(mx, my)` strictly along the forward combat vector:
 *   - Hard ceiling: MAX 3 active friendly mine tiles on the map (`friendlyMineCount >= 3` -> `<= -9999`)
 *   - Hard endgame ban: returns `<= -9999` (`-10000`) whenever the enemy has `<= 1` mobile ground squad left!
 *   - Must sit on a road or road intersection (`road` or >= 2 road neighbors) in the forward hemisphere
 */
export function evaluateMineTileScore(state, sapper, mx, my, mineAxis = null) {
  if (!state || !isInBounds(state, mx, my)) {
    return { allowed: false, score: -10000, forwardProj: -99, lateralDist: 99, adjRoads: 0 };
  }
  const team = sapper?.team || 'player';
  const ax = mineAxis || computeCombatMineAxis(state, team);
  if (ax.friendlyMineCount >= MAX_FRIENDLY_ACTIVE_MINES || ax.enemyMobileGroundCount <= 1) {
    return {
      allowed: false,
      score: -10000,
      reason: ax.friendlyMineCount >= MAX_FRIENDLY_ACTIVE_MINES ? 'mine_cap_reached' : 'endgame_no_mobile_enemies',
      forwardProj: -99,
      lateralDist: 99,
      adjRoads: 0
    };
  }
  const mt = getTile(state, mx, my);
  if (!mt || !['road', 'grass', 'crater'].includes(mt.type) || mt.type === 'minefield') {
    return { allowed: false, score: -10000, forwardProj: -99, lateralDist: 99, adjRoads: 0 };
  }
  if (getUnitAt(state, mx, my)) {
    return { allowed: false, score: -10000, forwardProj: -99, lateralDist: 99, adjRoads: 0 };
  }
  const H = state.height || 14;
  const adjRoads = _countAdjRoadNeighbors(state, mx, my);
  const onRoadOrCross = mt.type === 'road' || adjRoads >= 2;
  if (!onRoadOrCross) {
    return { allowed: false, score: -10000, forwardProj: -99, lateralDist: 99, adjRoads };
  }

  const relX = mx - ax.vanguardCenter.x;
  const relY = my - ax.vanguardCenter.y;
  const forwardProj = relX * ax.dirX + relY * ax.dirY;
  const lateralDist = Math.abs(-relX * ax.dirY + relY * ax.dirX);

  // Hard reject rear spawn zone, behind-vanguard hemisphere, and far off-axis corners!
  if (my >= H - 4 || my < 2) {
    return { allowed: false, score: -10000, forwardProj, lateralDist, adjRoads };
  }
  if (forwardProj < -0.85 || lateralDist > 3.85) {
    return { allowed: false, score: -10000, forwardProj, lateralDist, adjRoads };
  }
  if (ax.rearCenter) {
    const rearProj = (mx - ax.rearCenter.x) * ax.dirX + (my - ax.rearCenter.y) * ax.dirY;
    if (rearProj < 1.2) {
      return { allowed: false, score: -10000, forwardProj, lateralDist, adjRoads };
    }
  }

  const dEnemy = Math.hypot(mx - ax.enemyFocus.x, my - ax.enemyFocus.y);
  const score =
    136 +
    (mt.type === 'road' ? 32 : 0) +
    adjRoads * 14 +
    Math.min(5.0, Math.max(0, forwardProj)) * 10 -
    lateralDist * 14 -
    Math.max(0, dEnemy - 6.5) * 4;

  return { allowed: score > 95, score, forwardProj, lateralDist, adjRoads };
}

function _computeWalkableObjectiveDistMap(state, unit, goalX, goalY) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const dist = new Int16Array(W * H);
  dist.fill(-1);
  if (!state || goalX == null || goalY == null) return dist;
  const gx0 = Math.max(0, Math.min(W - 1, Math.round(goalX)));
  const gy0 = Math.max(0, Math.min(H - 1, Math.round(goalY)));
  const def = getUnitType(unit?.typeId);
  const isFoot = !def || def.chassis === 'foot';
  const canPass = (tx, ty) => {
    if (!isInBounds(state, tx, ty)) return false;
    const tl = getTile(state, tx, ty);
    if (!tl) return false;
    if (tl.type === 'water' || tl.type === 'urban_block') return false;
    if (!isFoot && (tl.type === 'building' || tl.type === 'bunker')) return false;
    if (tl.type === 'minefield' && tl.mineOwner !== 'player') return false;
    return true;
  };
  const qx = new Int16Array(W * H);
  const qy = new Int16Array(W * H);
  let head = 0;
  let tail = 0;
  const startIdx = gy0 * W + gx0;
  dist[startIdx] = 0;
  qx[tail] = gx0;
  qy[tail] = gy0;
  tail++;
  const maxSteps = W * H * 2;
  let steps = 0;
  const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  while (head < tail && steps++ < maxSteps) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    const cd = dist[cy * W + cx];
    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d][0];
      const ny = cy + dirs[d][1];
      if (!canPass(nx, ny)) continue;
      const nIdx = ny * W + nx;
      if (dist[nIdx] !== -1) continue;
      dist[nIdx] = cd + 1;
      qx[tail] = nx;
      qy[tail] = ny;
      tail++;
    }
  }
  return dist;
}

function _findNearestFreeBuilding(state, x, y, enemyAnchor) {
  const W = state.width || 18;
  const H = state.height || 14;
  const curDistEn = Math.hypot(x - enemyAnchor.x, y - enemyAnchor.y);
  let bestForward = null;
  let bestForwardScore = -1e9;
  let bestFallback = null;
  let bestFallbackScore = -1e9;

  for (let gy = 1; gy <= H - 3; gy++) {
    for (let gx = 1; gx <= W - 2; gx++) {
      if (gx === x && gy === y) continue;
      const tl = getTile(state, gx, gy);
      if (!tl || (tl.type !== 'building' && tl.type !== 'bunker' && tl.type !== 'ruins' && tl.type !== 'trench')) continue;
      const occ = getUnitAt(state, gx, gy);
      if (occ && occ.alive) continue;
      const dSelf = Math.hypot(gx - x, gy - y);
      const dEn = Math.hypot(gx - enemyAnchor.x, gy - enemyAnchor.y);
      const typeBonus = tl.type === 'building' ? 42 : tl.type === 'bunker' ? 34 : 14;
      if (dEn < curDistEn - 0.65) {
        const fSc = typeBonus + (curDistEn - dEn) * 14 - dSelf * 5.2;
        if (fSc > bestForwardScore) {
          bestForwardScore = fSc;
          bestForward = { x: gx, y: gy, type: tl.type };
        }
      } else {
        const sc = typeBonus - dSelf * 4.5 - dEn * 2.5;
        if (sc > bestFallbackScore) {
          bestFallbackScore = sc;
          bestFallback = { x: gx, y: gy, type: tl.type };
        }
      }
    }
  }
  return bestForward || bestFallback;
}

function _findKeyCrossroad(state, x, y, mineAxis = null) {
  const W = state.width || 18;
  const H = state.height || 14;
  const ax = mineAxis || computeCombatMineAxis(state, 'player');
  let best = null;
  let bestScore = -1e9;
  for (let gy = 3; gy <= H - 5; gy++) {
    for (let gx = 2; gx <= W - 3; gx++) {
      const evalMine = evaluateMineTileScore(state, { team: 'player' }, gx, gy, ax);
      if (!evalMine.allowed) continue;
      const sc = evalMine.score - Math.hypot(gx - x, gy - y) * 3.2;
      if (sc > bestScore) {
        bestScore = sc;
        best = { x: gx, y: gy };
      }
    }
  }
  if (best) return best;
  const fallbackX = Math.max(2, Math.min(W - 3, Math.round((ax.vanguardCenter.x + ax.enemyFocus.x) * 0.5)));
  const fallbackY = Math.max(3, Math.min(H - 5, Math.round((ax.vanguardCenter.y + ax.enemyFocus.y) * 0.5)));
  return { x: fallbackX, y: fallbackY };
}

/**
 * Evaluate the single best honest tactical action for the player's allied Auto-Battle AI
 * strictly obeying the active 5-Tact round conveyor (`opts.currentTact` in 1..4; Tact 5 uses `planSafeAutoSupplyTurn`):
 *   1) `urban_assault`   — Recon/Satellite -> Mortars/HQ Arty (+ [W] FPV ambush) -> Sappers & Infantry into `building` -> Tact 4 finisher -> Tact 5 safe truck
 *   2) `drone_ambush`    — Recon spotting (+20%) -> [W] FPV/ATGM ambush deferral -> Sapper crossroad mines & trenches + Infantry screen -> Tact 4 swarm finisher
 *   3) `armor_spearhead` — Recon -> HQ Cruise Missile + [W] FPV reserve -> Tank/APC spaced avenue push + Sappers/Assault flanks -> Tact 4 finisher
 *
 * Returns null when all squads of `currentTact` have exhausted useful moves (signaling clean advance to next Tact).
 */
export function evaluateBestAutoMove(state, doctrineId = 'urban_assault', opts = {}) {
  if (!state || state.over || state.activeTeam !== 'player') return null;

  const doc = getAutoBattleDoctrine(doctrineId);
  const dId = doc.id;
  const currentTact = opts.currentTact != null ? Number(opts.currentTact) : null;
  if (currentTact === 5) return null; // Tact 5 runs via planSafeAutoSupplyTurn

  const ambushWaitIds = opts.ambushWaitIds instanceof Set ? opts.ambushWaitIds : new Set();
  const heldUnitIds = opts.heldUnitIds instanceof Set ? opts.heldUnitIds : new Set();
  const movedUnitIds = opts.movedUnitIds instanceof Set ? opts.movedUnitIds : new Set();
  const blockedSupportIds = opts.blockedSupportIds instanceof Set ? opts.blockedSupportIds : new Set();
  const tactOpts = currentTact != null ? { enabled: true, mode: 'strict', currentTact } : null;

  const threatMap = opts.threatMap || MapEngine.computeThreatMap(state, 'player');
  const hqCheck = typeof opts.canUseHq === 'function'
    ? (id) => !blockedSupportIds.has(id) && isHommHqAllowedInTact(id, tactOpts) && opts.canUseHq(id)
    : (id) => !blockedSupportIds.has(id) && canIssueHommHqOrder(state, id, tactOpts) && CombatSystem.canUseHqSupport(state, 'player', id);

  const allAllies = getAliveUnits(state, 'player').filter((u) => {
    const def = getUnitType(u.typeId);
    return u && u.alive && u.embarkedInId == null && def && !def.staticObj;
  });
  const allies = allAllies.filter((u) => {
    if (u.typeId === 'supply_truck') return false;
    if (heldUnitIds.has(u.uid)) return false;
    if (currentTact != null) {
      return getEffectiveUnitTact(u, ambushWaitIds) === currentTact;
    }
    return true;
  });

  const allEnemies = getAliveUnits(state, 'enemy').filter((e) => e && e.alive && e.embarkedInId == null);
  const visibleEnemies = allEnemies.filter((e) => _isVisibleEnemyForAuto(state, e));
  const enemyMobileUnits = allEnemies.filter((e) => isEnemyMobileUnit(e));
  const endgameNoMobileEnemies = enemyMobileUnits.length === 0;
  const enemyStrongholdNodes = allEnemies.filter((e) => e.typeId === 'hq_bunker' || e.typeId === 'for');
  const allRemainingEnemiesVisible = allEnemies.length > 0 && visibleEnemies.length === allEnemies.length;
  const unspottedPriorityEnemy = visibleEnemies.find(
    (e) => !e.spotted && ['tnk', 'apc', 'ifv', 'ew', 'mrl', 'hq_bunker'].includes(e.typeId)
  );
  const reconAlreadyLoiteringOverRemaining = Boolean(allRemainingEnemiesVisible && !unspottedPriorityEnemy);
  const mineAxis = computeCombatMineAxis(state, 'player');

  // Objective anchor prioritizes dangerous penetrators near friendly HQ FIRST, then nearest LIVE mobile enemy, then HQ!
  const playerHqUnit = getAliveUnits(state, 'player').find((u) => u.typeId === 'hq_bunker');
  const visibleMobileEnemies = visibleEnemies.filter(
    (e) => e && e.alive && e.typeId !== 'hq_bunker' && e.typeId !== 'for'
  );
  const hqThreatEnemy = playerHqUnit && visibleMobileEnemies.length
    ? [...visibleMobileEnemies]
        .filter((e) => Math.abs(e.x - playerHqUnit.x) + Math.abs(e.y - playerHqUnit.y) <= 6)
        .sort(
          (a, b) =>
            (Math.abs(a.x - playerHqUnit.x) + Math.abs(a.y - playerHqUnit.y)) -
            (Math.abs(b.x - playerHqUnit.x) + Math.abs(b.y - playerHqUnit.y))
        )[0]
    : null;
  const priorityEnemy = hqThreatEnemy || (visibleMobileEnemies.length
    ? ([...visibleMobileEnemies].sort(
        (a, b) =>
          Math.hypot(a.x - mineAxis.vanguardCenter.x, a.y - mineAxis.vanguardCenter.y) -
          Math.hypot(b.x - mineAxis.vanguardCenter.x, b.y - mineAxis.vanguardCenter.y)
      )[0])
    : visibleEnemies.length
      ? visibleEnemies[0]
      : null);
  const enemyAnchor = priorityEnemy
    ? { x: priorityEnemy.x, y: priorityEnemy.y }
    : mineAxis.enemyFocus;

  const axis = computeFrontlineAxis(state, 'player');
  const supplyTrucks = allAllies.filter(
    (a) => a.typeId === 'supply_truck' && a.alive && (a.resupplyCharges == null || a.resupplyCharges > 0)
  );

  // Check whether ANY friendly combat squad currently has a live enemy inside firing range
  const anyAllyFireInSight = allAllies.some((a) => {
    const ad = getUnitType(a.typeId);
    if (!ad || (ad.damage || 0) <= 0 || a.typeId === 'supply_truck') return false;
    if (a.maxAmmo != null && (a.ammo ?? 0) <= 0) return false;
    const tgs = CombatSystem.getValidAttackTargets(state, a) || [];
    return tgs.some((tg) => {
      const en = getUnitAt(state, tg.x, tg.y);
      if (!en || !en.alive || en.team === 'player') return false;
      const pv = CombatSystem.previewAttack(state, a, tg.x, tg.y);
      return Boolean(pv && pv.valid && !((pv.jammed || pv.ewJammed) && ad.controlLink === 'radio'));
    });
  });

  const vanguardSquads = allAllies.filter((a) => ['ass', 'inf', 'eng', 'tnk', 'par', 'apc', 'ifv'].includes(a.typeId));
  const vanguardLeadY = vanguardSquads.length > 0
    ? Math.min(...vanguardSquads.map((v) => v.y))
    : Math.floor((state.height || 14) * 0.65);

  const candidates = [];
  const objDistCache = new Map();
  const getCachedObjDistMap = (unit, gx, gy) => {
    const d = getUnitType(unit?.typeId);
    const key = `${(!d || d.chassis === 'foot') ? 'f' : 'v'}:${Math.round(gx)},${Math.round(gy)}`;
    let m = objDistCache.get(key);
    if (!m) {
      m = _computeWalkableObjectiveDistMap(state, unit, gx, gy);
      objDistCache.set(key, m);
    }
    return m;
  };

  // ── A. HQ SUPPORT ACTIONS (Tact 1: Satellite ONLY; Tact 2: Artillery & Cruise Missile ONLY) ──
  const canSat = hqCheck('hq_satellite');
  const canArty = hqCheck('hq_artillery');
  const canMissile = hqCheck('hq_missile');

  // 1) Satellite Recon (Tact 1): priority #1 on Turn 1 or whenever unrevealed enemies remain!
  if (canSat && !allRemainingEnemiesVisible && (visibleEnemies.length < 3 || state.turn === 1)) {
    let bestSat = null;
    let bestFog = -1;
    const W = state.width || 18;
    const H = state.height || 14;
    for (let gy = 1; gy <= Math.min(H - 4, 8); gy += 2) {
      for (let gx = 3; gx <= W - 4; gx += 2) {
        const fc = _countFogAround(state, gx, gy, 3);
        const centerBonus = 12 - Math.abs(gx - W * 0.5) * 1.2 - Math.abs(gy - 3) * 1.5;
        const sc = fc * 4.5 + centerBonus;
        if (fc >= 1 && sc > bestFog) {
          bestFog = sc;
          bestSat = { x: gx, y: gy, fc };
        }
      }
    }
    if (bestSat && bestSat.fc >= 1) {
      const satPriority =
        dId === 'urban_assault' ? 245 :
        dId === 'drone_ambush' ? 238 :
        visibleEnemies.length === 0 ? 225 : 155;
      candidates.push({
        kind: 'hq_support',
        supportId: 'hq_satellite',
        unitId: null,
        fromX: bestSat.x,
        fromY: bestSat.y,
        toX: bestSat.x,
        toY: bestSat.y,
        score: satPriority,
        actionLabelKey: 'autobattle.act_hq_sat'
      });
    }
  }

  // 2) HQ Artillery Salvo (Tact 2, 3x3 AOE): strikes HVT clusters (`mrl`, `ew`, `tnk`, `apc`, infantry) strictly FIRST in Tact 2!
  const isLiveMobileTarget = (e) =>
    Boolean(e && e.alive && e.team !== 'player' && e.embarkedInId == null && e.typeId !== 'hq_bunker' && e.typeId !== 'for');
  const getHvtPriorityBonus = (e) => {
    if (!e) return 0;
    const turn = state.turn || 1;
    const earlyWave = turn >= 2 && turn <= 5 ? 1.25 : 1.0;
    if (e.typeId === 'mrl' || e.typeId === 'mlrs') return Math.round(165 * earlyWave);
    if (e.typeId === 'ew') return Math.round(155 * earlyWave);
    if (e.typeId === 'tnk') return Math.round(140 * earlyWave);
    if (e.typeId === 'apc' || e.typeId === 'ifv') return Math.round(98 * earlyWave);
    return 0;
  };

  if (canArty && visibleEnemies.length > 0) {
    const liveSpotterEnemies = visibleEnemies.filter(
      (e) => isLiveMobileTarget(e) && CombatSystem.hasLiveSpotterForZone(state, 'player', e.x, e.y, 1)
    );
    const hasLiveArtyTarget = liveSpotterEnemies.length > 0 || visibleMobileEnemies.length > 0;
    let bestArty = null;
    let bestArtyScore = -1e9;
    for (const e of visibleEnemies) {
      if (!CombatSystem.hasLiveSpotterForZone(state, 'player', e.x, e.y, 1)) continue;
      const isStrongholdCenter = e.typeId === 'hq_bunker' || e.typeId === 'for';
      if (isStrongholdCenter && (hasLiveArtyTarget || (e.typeId === 'for' ? enemyMobileUnits.length > 0 : enemyMobileUnits.length > 2))) {
        // Hard penalty -5000: NEVER waste HQ artillery on empty stronghold walls while live enemies are fighting!
        continue;
      }
      let clusterScore = 0;
      let liveHits = 0;
      let hqThreatInBlast = false;
      for (const oe of visibleEnemies) {
        const md = Math.abs(oe.x - e.x) + Math.abs(oe.y - e.y);
        if (md <= 2) {
          const tl = getTile(state, oe.x, oe.y);
          const inBldg = tl?.type === 'building' || tl?.type === 'ruins' || tl?.type === 'trench';
          if (isLiveMobileTarget(oe)) {
            liveHits++;
            const isInfCluster = ['inf', 'ass', 'mor', 'atg', 'atgm', 'eng', 'ew', 'mrl'].includes(oe.typeId);
            const missingFrac = 1 - Math.max(0, oe.hp || 0) / Math.max(1, oe.maxHp || 100);
            const hvtBonus = getHvtPriorityBonus(oe);
            const baseUnitVal = (md === 0 ? 48 : 34) + (isInfCluster ? 30 : 12) + (inBldg ? 24 : 0) + missingFrac * 45 + hvtBonus;
            clusterScore += baseUnitVal * 10;
            if (playerHqUnit && Math.abs(oe.x - playerHqUnit.x) + Math.abs(oe.y - playerHqUnit.y) <= 6) {
              hqThreatInBlast = true;
            }
          } else if (!hasLiveArtyTarget && (endgameNoMobileEnemies || (oe.typeId === 'hq_bunker' && enemyMobileUnits.length <= 2))) {
            clusterScore += 320;
          } else {
            clusterScore -= 5000;
          }
        }
      }
      if (hqThreatInBlast) clusterScore += 8000;
      const allyNear = allAllies.some((a) => Math.abs(a.x - e.x) <= 1 && Math.abs(a.y - e.y) <= 1);
      if (allyNear) clusterScore -= 3500;
      if ((liveHits > 0 || endgameNoMobileEnemies || (!hasLiveArtyTarget && e.typeId === 'hq_bunker' && enemyMobileUnits.length <= 2)) && clusterScore > bestArtyScore) {
        bestArtyScore = clusterScore;
        bestArty = e;
      }
    }
    if (bestArty && bestArtyScore > 120) {
      const docBoost = dId === 'urban_assault' ? 350 : 220;
      const hqFirstLock = currentTact === 2 ? 24500 : 0;
      candidates.push({
        kind: 'hq_support',
        supportId: 'hq_artillery',
        unitId: null,
        fromX: bestArty.x,
        fromY: bestArty.y,
        toX: bestArty.x,
        toY: bestArty.y,
        targetUid: bestArty.uid,
        score: hqFirstLock + docBoost + bestArtyScore,
        actionLabelKey: 'autobattle.act_hq_arty'
      });
    }
  }

  // 3) HQ Cruise Missile (Tact 2): surgical strike FIRST on revealed HVT (`mrl`, `ew`, `tnk`, `apc`)!
  if (canMissile && visibleEnemies.length > 0) {
    const liveVisibleEnemies = visibleEnemies.filter((e) => isLiveMobileTarget(e));
    const hasLiveMissileTarget = liveVisibleEnemies.length > 0;
    let bestTarget = null;
    let bestVal = -1e9;
    for (const e of visibleEnemies) {
      const isStrongholdTarget = e.typeId === 'hq_bunker' || e.typeId === 'for';
      if (isStrongholdTarget && (hasLiveMissileTarget || (e.typeId === 'for' ? enemyMobileUnits.length > 0 : enemyMobileUnits.length > 2))) {
        continue;
      }
      let val = 0;
      if (isLiveMobileTarget(e)) {
        let base = 42 + getHvtPriorityBonus(e);
        if (['mor', 'atg', 'atgm', 'fpv_fiber'].includes(e.typeId)) base += 65;
        else if (['ass', 'inf', 'fpv'].includes(e.typeId)) base += 34;
        const missingFrac = 1 - Math.max(0, e.hp || 0) / Math.max(1, e.maxHp || 100);
        base += missingFrac * 55;
        if (dId === 'armor_spearhead' && ['tnk', 'apc', 'atg', 'ass'].includes(e.typeId)) base += 30;
        if (dId === 'drone_ambush' && (e.typeId === 'ew' || e.typeId === 'mrl')) base += 55;
        val = base * 10;
        if (playerHqUnit && Math.abs(e.x - playerHqUnit.x) + Math.abs(e.y - playerHqUnit.y) <= 6) {
          val += 8000;
        }
      } else if (!hasLiveMissileTarget && (endgameNoMobileEnemies || (e.typeId === 'hq_bunker' && enemyMobileUnits.length <= 2))) {
        val = 480;
      } else {
        val = -5000;
      }
      if (val > bestVal) {
        bestVal = val;
        bestTarget = e;
      }
    }
    if (bestTarget && bestVal > 100) {
      const docBoost = dId === 'armor_spearhead' ? 420 : dId === 'drone_ambush' ? 320 : 280;
      const hqFirstLock = currentTact === 2 ? 26000 : 0;
      candidates.push({
        kind: 'hq_support',
        supportId: 'hq_missile',
        unitId: null,
        fromX: bestTarget.x,
        fromY: bestTarget.y,
        toX: bestTarget.x,
        toY: bestTarget.y,
        targetUid: bestTarget.uid,
        score: hqFirstLock + docBoost + bestVal,
        actionLabelKey: 'autobattle.act_hq_missile'
      });
    }
  }

  // ── B. PER-UNIT ACTIONS WITHIN CURRENT TACT ──
  const readyFpvOrAtgmInTact2 = currentTact === 2
    ? allies.filter((u) => !u.acted && (u.ap || 0) >= 1 && ['fpv_fiber', 'fpv', 'atg'].includes(u.typeId))
    : [];
  const desiredAmbushReserve = dId === 'drone_ambush' ? 2 : 1;

  for (const u of allies) {
    const def = getUnitType(u.typeId);
    if (!def) continue;
    const rawAp = u.ap || 0;
    if (rawAp < 1) continue;
    const alreadyMoved = movedUnitIds.has(u.uid);
    const tileHere = getTile(state, u.x, u.y);
    const ab = def.abilities || [];
    const isDryAmmo = u.maxAmmo != null && u.maxAmmo > 0 && (u.ammo ?? 0) <= 0;
    // Tact 2 zero-idle & post-shot safety guard: once an artillery/FPV/ATGM crew has fired (`u.acted`),
    // never waste AP walking a fragile 30-HP operator forward onto exposed streets after shooting!
    if (currentTact === 2 && u.acted && (rawAp <= 1 || (OPERATOR_LEASH_UNIT_SET.has(u.typeId) && !isDryAmmo))) continue;
    const isScarceSupport = ['fpv', 'fpv_fiber', 'mor', 'mrl', 'atg', 'atgm'].includes(u.typeId);
    const hasVisibleLiveMobile = visibleEnemies.some((ve) => isLiveMobileTarget(ve));
    const curUnitTargets = !u.acted && !isDryAmmo
      ? (CombatSystem.getValidAttackTargets(state, u) || []).filter((tg) => {
          const en = getUnitAt(state, tg.x, tg.y);
          if (!en || !en.alive || en.team === 'player') return false;
          const isSh = en.typeId === 'hq_bunker' || en.typeId === 'for';
          if (isSh && (en.typeId === 'for' ? enemyMobileUnits.length > 0 : enemyMobileUnits.length > 2) && (isScarceSupport || hasVisibleLiveMobile)) {
            return false;
          }
          const pv = CombatSystem.previewAttack(state, u, tg.x, tg.y);
          return Boolean(pv && pv.valid && !((pv.jammed || pv.ewJammed) && def.controlLink === 'radio'));
        })
      : [];

    // Fast Tact 4 (`finisher`): deferred ambush crews ONLY fire at revealed targets; if 0 targets exist, skip instantly (0s)!
    if (currentTact === 4 && curUnitTargets.length === 0) {
      continue;
    }

    // B0. Tact 2 Ambush Deferral `[W]` -> Tact 4 (`finisher`):
    // NEVER defer blindly from southern spawn! Move forward behind infantry FIRST; defer `[W]` ONLY when
    // already standing in forward working overwatch (3..5 tiles from frontline/enemy) waiting for assault spotters!
    if (currentTact === 2 && !u.acted && getUnitBaseTact(u) === 2 && !ambushWaitIds.has(u.uid)) {
      const H = state.height || 14;
      const curMdAnchor = Math.abs(u.x - enemyAnchor.x) + Math.abs(u.y - enemyAnchor.y);
      const distBehindLead = Math.max(0, u.y - vanguardLeadY);
      const effR = CombatSystem.getEffectiveAttackRange(state, u)?.maxRange || def.range || 4;
      const hvtWithinApproach = visibleMobileEnemies.some(
        (ve) => ['mrl', 'ew', 'tnk', 'apc', 'ifv'].includes(ve.typeId) && Math.abs(ve.x - u.x) + Math.abs(ve.y - u.y) <= effR + 2
      );
      const endgameHqClose = enemyMobileUnits.length <= 2 && visibleMobileEnemies.length === 0;
      const onForwardOverwatch =
        !hvtWithinApproach &&
        !endgameHqClose &&
        u.y <= H - 4 &&
        distBehindLead >= 2 &&
        distBehindLead <= 5 &&
        curMdAnchor <= Math.max(effR + 2, 6);
      if (curUnitTargets.length === 0 && !isDryAmmo && onForwardOverwatch) {
        candidates.push({
          kind: 'ambush_wait',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: u.x,
          toY: u.y,
          score: 88,
          actionLabelKey: 'autobattle.act_ambush_wait'
        });
      }
    }

    // B1. Recon Drone Scan (`rec`): if already illuminating all remaining HQ/enemy nodes, finish Tact 1 in 0 sec without flying back & forth!
    if ((u.typeId === 'rec' || u.typeId === 'uav') && reconAlreadyLoiteringOverRemaining) {
      continue;
    }
    if (
      !u.acted &&
      (ab.includes('recon_drone') || ab.includes('global_recon')) &&
      rawAp >= (GAME_CONSTANTS.RECON_AP_COST || 1) &&
      (u.battery == null || u.battery > 0)
    ) {
      const unspottedArmor = visibleEnemies.find((e) => !e.spotted && ['tnk', 'apc', 'ifv', 'ew', 'mrl'].includes(e.typeId));
      const scanTarget = unspottedArmor || visibleEnemies.find((e) => !e.spotted) || null;
      const fogHere = _countFogAround(state, u.x, u.y, 4);
      if (scanTarget && Math.abs(scanTarget.x - u.x) + Math.abs(scanTarget.y - u.y) <= (def.reconRadius || 5) + 1) {
        const sc = (dId === 'drone_ambush' ? 232 : dId === 'urban_assault' ? 228 : 190) + (unspottedArmor ? 22 : 0);
        candidates.push({
          kind: 'recon_scan',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: scanTarget.x,
          toY: scanTarget.y,
          targetUid: scanTarget.uid,
          score: sc,
          actionLabelKey: 'autobattle.act_recon'
        });
      } else if (!allRemainingEnemiesVisible && alreadyMoved && fogHere >= 5) {
        candidates.push({
          kind: 'recon_scan',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: u.x,
          toY: u.y,
          score: (dId === 'urban_assault' || dId === 'drone_ambush') ? 210 : 175,
          actionLabelKey: 'autobattle.act_recon'
        });
      }
    }

    // B2. Direct / Indirect Combat Attacks (`attack`) — Strict Live-First x10, Focus Fire & +8000 HQ Emergency Defense!
    if (!u.acted && !isDryAmmo) {
      const rawTargets = CombatSystem.getValidAttackTargets(state, u) || [];
      const validEntries = [];
      for (const tg of rawTargets) {
        const enemy = getUnitAt(state, tg.x, tg.y);
        if (!enemy || !enemy.alive || enemy.team === 'player') continue;
        const pv = CombatSystem.previewAttack(state, u, tg.x, tg.y);
        if (!pv || !pv.valid) continue;
        if ((pv.jammed || pv.ewJammed) && def.controlLink === 'radio') continue;
        validEntries.push({ tg, enemy, pv });
      }
      const hasLiveTargetInRange = validEntries.some((entry) => isLiveMobileTarget(entry.enemy));
      const isScarceFireSupport = ['fpv', 'fpv_fiber', 'mor', 'mrl', 'atg', 'atgm'].includes(u.typeId);

      for (const { tg, enemy, pv } of validEntries) {
        const eTile = getTile(state, enemy.x, enemy.y);
        const eInBldg = eTile?.type === 'building' || eTile?.type === 'ruins' || eTile?.type === 'trench';
        const isArmorOrHvt = ['tnk', 'apc', 'ifv', 'ew', 'mrl'].includes(enemy.typeId);
        const isDangerousCrew = ['mor', 'atg', 'atgm', 'fpv_fiber', 'fpv'].includes(enemy.typeId);
        const isInfClusterTarget = ['inf', 'ass', 'mor', 'eng', 'atg', 'atgm'].includes(enemy.typeId);
        const isStrongholdTarget = enemy.typeId === 'hq_bunker' || enemy.typeId === 'for';
        const dmg = pv.expectedDamage || pv.damage || def.damage || 20;

        // Rule 1: NEVER shoot empty stronghold nodes while ANY live mobile enemy is in firing range!
        if (isStrongholdTarget) {
          if (hasLiveTargetInRange) continue;
          // Empty fortifications (`for`) are NEVER worth shooting while mobile enemies live
          if (enemy.typeId === 'for' && enemyMobileUnits.length > 0) continue;
          // In active mid-battle (> 2 enemy mobile squads alive), scarce fire support saves ammo for live enemies
          if (isScarceFireSupport && enemyMobileUnits.length > 2) continue;
          // Never chip enemy HQ if an enemy is threatening our own HQ!
          if (hqThreatEnemy) continue;
          const distToHqTarget = Math.abs(u.x - enemy.x) + Math.abs(u.y - enemy.y);
          if (!endgameNoMobileEnemies && enemyMobileUnits.length > 2 && distToHqTarget > 3) continue;
          const shScore = (endgameNoMobileEnemies || enemyMobileUnits.length <= 2)
            ? 1650 + dmg * 5 + (dmg >= (enemy.hp || 1) ? 2500 : 0)
            : 950 + dmg * 4 + (dmg >= (enemy.hp || 1) ? 2500 : 0);
          candidates.push({
            kind: 'attack',
            unitId: u.uid,
            fromX: u.x,
            fromY: u.y,
            toX: tg.x,
            toY: tg.y,
            targetUid: enemy.uid,
            score: shScore,
            actionLabelKey: 'autobattle.act_attack'
          });
          continue;
        }

        // Live mobile enemy: x10 base tactical value + Strict Focus Fire + Role Matching + Emergency HQ Defense!
        const maxHp = Math.max(1, enemy.maxHp || 100);
        const curHp = Math.max(1, enemy.hp || 1);
        const missingHpFrac = Math.max(0, Math.min(1, 1 - curHp / maxHp));
        const willKill = dmg >= curHp;
        const killBonus = willKill ? 140 : 0;
        const focusFireBonus = missingHpFrac > 0.02 ? (55 + missingHpFrac * 115) : 0;
        const spotBonus = enemy.spotted ? 18 : 0;
        const tact4FinisherBonus = currentTact === 4 ? 42 : 0;

        const roleHvtBonus = getHvtPriorityBonus(enemy);
        let roleBase = 65 + dmg * 0.65 + killBonus + focusFireBonus + spotBonus + tact4FinisherBonus + roleHvtBonus;

        // Role specialization:
        // - FPV & ATGM strictly hunt MRL/EW/TNK/APC & dangerous fire crews!
        // - Mortar & MRL smash HVT & clusters of live enemy infantry / assault / mortars in buildings!
        if (u.typeId === 'fpv_fiber' || u.typeId === 'fpv' || u.typeId === 'atg' || u.typeId === 'atgm') {
          if (isArmorOrHvt) roleBase += 145;
          else if (isDangerousCrew) roleBase += 75;
          else roleBase += 18;
          if (enemy.typeId === 'ew' && u.typeId === 'fpv_fiber') roleBase += 95;
        } else if (u.typeId === 'mor' || u.typeId === 'mrl') {
          if (isInfClusterTarget) roleBase += 82 + (eInBldg ? 36 : 0);
          else if (enemy.typeId === 'ew' || enemy.typeId === 'mrl') roleBase += 95;
          // Count splash hits on neighboring live enemies (avoid friendly fire!)
          const aoeRad = def.aoe || 1;
          let splashLive = 0;
          let splashAlly = false;
          for (const oe of visibleEnemies) {
            if (oe.uid === enemy.uid || !isLiveMobileTarget(oe)) continue;
            if (Math.abs(oe.x - enemy.x) + Math.abs(oe.y - enemy.y) <= aoeRad) splashLive++;
          }
          for (const al of allAllies) {
            if (Math.abs(al.x - enemy.x) + Math.abs(al.y - enemy.y) <= aoeRad) {
              splashAlly = true;
              break;
            }
          }
          roleBase += splashLive * 75 - (splashAlly ? 240 : 0);
        } else if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv') {
          roleBase += (isArmorOrHvt ? 92 : 38) + (enemy.y * 2);
        } else {
          // Infantry / Assault / Sapper: focus nearest forward & wounded threats
          const dClose = Math.abs(u.x - enemy.x) + Math.abs(u.y - enemy.y);
          roleBase += Math.max(0, 7 - dClose) * 10 + (isDangerousCrew ? 30 : 0);
        }

        // Apply x10 live-enemy multiplier + +8000 Emergency HQ Defense!
        let sc = roleBase * 10;
        if (playerHqUnit && Math.abs(enemy.x - playerHqUnit.x) + Math.abs(enemy.y - playerHqUnit.y) <= 6) {
          sc += 8000;
        }

        candidates.push({
          kind: 'attack',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: tg.x,
          toY: tg.y,
          targetUid: enemy.uid,
          score: sc,
          actionLabelKey: 'autobattle.act_attack'
        });
      }
    }

    // B3. Sapper Engineer Actions in Tact 3 (`engineer_disarm` ahead of armor FIRST, `engineer_mine` <= 3 cap, `engineer_trench` only with >1 mobile enemies)
    if (ab.includes('clear_mine') && rawAp >= (GAME_CONSTANTS.DISARM_MINE_AP_COST || 1)) {
      for (const [dx, dy] of [[0, 0], [0, -1], [1, 0], [-1, 0], [0, 1]]) {
        const mx = u.x + dx;
        const my = u.y + dy;
        const mt = getTile(state, mx, my);
        if (
          mt &&
          mt.type === 'minefield' &&
          mt.mineOwner !== 'player' &&
          Array.isArray(mt.mineDetectedBy) &&
          mt.mineDetectedBy.includes('player')
        ) {
          candidates.push({
            kind: 'engineer_disarm',
            mode: 'engineer_disarm',
            unitId: u.uid,
            fromX: u.x,
            fromY: u.y,
            toX: mx,
            toY: my,
            score: 235,
            actionLabelKey: 'autobattle.act_disarm'
          });
        }
      }
    }

    // Only DIRECT-FIRE unsuppressed enemies pin open asphalt streets; indirect rear crews (mor/mrl/fpv/ew) must be rushed!
    const unsuppressedDirectEnemies = enemyMobileUnits.filter((e) => {
      if (e.status === 'suppressed') return false;
      const ed = getUnitType(e.typeId);
      if (!ed || (ed.damage || 0) <= 0) return false;
      if (['mor', 'mrl', 'fpv', 'fpv_fiber', 'ew', 'rec', 'uav', 'bmb', 'aid'].includes(e.typeId)) return false;
      return true;
    });
    const isExposedOpenNearUnsuppressed = (gx, gy, maxDist = 3) => {
      const tl = getTile(state, gx, gy);
      const cov = TERRAIN[tl?.type]?.cover || 0;
      if (cov > 0) return false;
      for (let i = 0; i < unsuppressedDirectEnemies.length; i++) {
        const en = unsuppressedDirectEnemies[i];
        const md = Math.abs(en.x - gx) + Math.abs(en.y - gy);
        if (md <= maxDist) return true;
      }
      return isTileUnderVisibleEnemyDirectFire(state, gx, gy, 'player');
    };

    if (
      ab.includes('lay_mine') &&
      mineAxis.miningAllowed &&
      enemyMobileUnits.length > 2 &&
      !(visibleMobileEnemies.length === 0 && (state.turn || 1) >= 7) &&
      rawAp >= (GAME_CONSTANTS.LAY_MINE_AP_COST || 2) &&
      !isExposedOpenNearUnsuppressed(u.x, u.y, 3)
    ) {
      const mineDirs = [[0, -1], [1, 0], [-1, 0], [0, 1]];
      for (const [dx, dy] of mineDirs) {
        const mx = u.x + dx;
        const my = u.y + dy;
        const mineEval = evaluateMineTileScore(state, u, mx, my, mineAxis);
        if (!mineEval.allowed || mineEval.score <= -9999) continue;
        const docMineBoost = dId === 'drone_ambush' ? 32 : 0;
        candidates.push({
          kind: 'engineer_mine',
          mode: 'engineer_mine',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: mx,
          toY: my,
          score: mineEval.score + docMineBoost,
          actionLabelKey: 'autobattle.act_mine'
        });
      }
    }

    if (
      ab.includes('build_trench') &&
      mineAxis.enemyMobileGroundCount > 1 &&
      !u.acted &&
      rawAp >= (GAME_CONSTANTS.BUILD_TRENCH_AP_COST || 3) &&
      (tileHere?.type === 'grass' || tileHere?.type === 'crater') &&
      !isExposedOpenNearUnsuppressed(u.x, u.y, 3) &&
      u.y <= Math.floor((state.height || 14) * 0.68) &&
      Math.abs((u.x - mineAxis.vanguardCenter.x) * -mineAxis.dirY + (u.y - mineAxis.vanguardCenter.y) * mineAxis.dirX) <= 3.5
    ) {
      const trSc = dId === 'drone_ambush' && u.typeId === 'eng' ? 126 : 78;
      candidates.push({
        kind: 'engineer_trench',
        mode: 'engineer_trench',
        unitId: u.uid,
        fromX: u.x,
        fromY: u.y,
        toX: u.x,
        toY: u.y,
        score: trSc,
        actionLabelKey: 'autobattle.act_trench'
      });
    }

    // B5. Tactical Movement (`move`) — strictly once per unit per tact so bots never jitter back & forth!
    if (alreadyMoved) continue;

    const moves = MapEngine.getReachableTiles(state, u) || [];
    if (!moves.length) continue;

    const nearestBldg = (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'eng')
      ? _findNearestFreeBuilding(state, u.x, u.y, enemyAnchor)
      : null;
    const keyCross = (u.typeId === 'eng' && mineAxis.miningAllowed)
      ? _findKeyCrossroad(state, u.x, u.y, mineAxis)
      : null;
    const targetStronghold = enemyStrongholdNodes.length > 0
      ? [...enemyStrongholdNodes].sort(
          (a, b) => Math.hypot(a.x - u.x, a.y - u.y) - Math.hypot(b.x - u.x, b.y - u.y)
        )[0]
      : null;
    const hasNearbyDirectShooters = enemyMobileUnits.some((en) => {
      const ed = getUnitType(en.typeId);
      if (!ed || (ed.damage || 0) <= 0 || ed.category === 'artillery' || en.typeId === 'mor' || en.typeId === 'mrl') return false;
      return Math.abs(en.x - u.x) + Math.abs(en.y - u.y) <= Math.min(4, ed.range || 3) + 1;
    });
    const sapperAssaultMode = Boolean(
      u.typeId === 'eng' &&
      !isDryAmmo &&
      (endgameNoMobileEnemies || enemyMobileUnits.length <= 2 || (!mineAxis.miningAllowed && !hasNearbyDirectShooters))
    );
    const hasLiveVisibleEnemyWithin5 = visibleMobileEnemies.some(
      (ve) => Math.abs(ve.x - u.x) + Math.abs(ve.y - u.y) <= 5
    );
    const areaClearNorthGoal = !hasLiveVisibleEnemyWithin5 && curUnitTargets.length === 0 && (state.turn || 1) >= 7
      ? (targetStronghold || enemyAnchor)
      : enemyAnchor;
    const objDistMap = ['inf', 'ass', 'eng', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId)
      ? getCachedObjDistMap(u, areaClearNorthGoal.x, areaClearNorthGoal.y)
      : null;
    const hqPushDistMap = (endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 2) && targetStronghold && ['ass', 'inf', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId)
      ? getCachedObjDistMap(u, targetStronghold.x, targetStronghold.y)
      : null;
    const mapW = state.width || 18;
    const curPathDist = objDistMap ? objDistMap[u.y * mapW + u.x] : -1;
    const curDistToEnemy = Math.hypot(u.x - enemyAnchor.x, u.y - enemyAnchor.y);
    const curManhattanToEnemy = Math.abs(u.x - enemyAnchor.x) + Math.abs(u.y - enemyAnchor.y);
    const hasEuclideanProgressMove = moves.some(
      (mv) => (mv.x !== u.x || mv.y !== u.y) && (curDistToEnemy - Math.hypot(mv.x - enemyAnchor.x, mv.y - enemyAnchor.y)) > 0.35
    );
    const enemyHasAoe = enemyMobileUnits.some((e) => e.typeId === 'mrl' || e.typeId === 'mor');
    const effRange = CombatSystem.getEffectiveAttackRange(state, u)?.maxRange || def.range || 3;

    // Nearest active supply truck for dry (`ammo === 0`) crews & sappers needing replenishment
    let nearestTruck = null;
    let curTruckManhattan = Infinity;
    if (isDryAmmo && supplyTrucks.length > 0) {
      for (const tr of supplyTrucks) {
        const md = Math.abs(u.x - tr.x) + Math.abs(u.y - tr.y);
        if (md < curTruckManhattan) {
          curTruckManhattan = md;
          nearestTruck = tr;
        }
      }
    }

    // Cover-holding survival check for Infantry & Assault:
    // Forbid stepping out from building/ruins/trench onto exposed asphalt ONLY when a live visible enemy is within <= 5 tiles!
    const inStrongCoverNow = Boolean(
      tileHere && (tileHere.type === 'building' || tileHere.type === 'ruins' || tileHere.type === 'trench' || tileHere.type === 'bunker')
    );
    const infCanFireFromCover = (u.typeId === 'inf' || u.typeId === 'ass') && inStrongCoverNow && (
      curUnitTargets.length > 0 ||
      (hasLiveVisibleEnemyWithin5 && u.acted && visibleEnemies.some((ve) => isLiveMobileTarget(ve) && Math.abs(ve.x - u.x) + Math.abs(ve.y - u.y) <= effRange + 1))
    );

    // Detect stalemate / clear-area condition requiring forward house-hopping & northern HQ push!
    // In `drone_ambush`, hold ambush line ONLY on early Turns 1–2 while enemy frontline is intact; then leapfrog north!
    const holdAmbushLine = dId === 'drone_ambush' && (state.turn || 1) <= 2 && mineAxis.enemyMobileGroundCount >= 5 && u.y <= 7 && hasLiveVisibleEnemyWithin5;
    const needForwardPush =
      !holdAmbushLine &&
      !isDryAmmo &&
      !infCanFireFromCover &&
      curUnitTargets.length === 0 &&
      (endgameNoMobileEnemies || !hasLiveVisibleEnemyWithin5 || !anyAllyFireInSight || curManhattanToEnemy > effRange) &&
      curManhattanToEnemy > 1;

    let bestMove = null;
    let bestMoveScore = -1e9;

    for (const m of moves) {
      if (m.x === u.x && m.y === u.y) continue;
      const mt = getTile(state, m.x, m.y);
      if (!mt) continue;
      // Never walk onto detected enemy mines!
      if (mt.type === 'minefield' && mt.mineOwner !== 'player') continue;

      const cover = TERRAIN[mt.type]?.cover || 0;
      const isDestCover = Boolean(mt.type === 'building' || mt.type === 'ruins' || mt.type === 'trench' || mt.type === 'bunker' || mt.type === 'forest');

      // HARD SURVIVABILITY GUARD #1: Sappers (`eng`) NEVER step onto exposed asphalt/grass (0% cover)
      // when a live visible enemy is within <= 5 tiles / unsuppressed direct fire!
      if (u.typeId === 'eng' && hasLiveVisibleEnemyWithin5 && !endgameNoMobileEnemies && cover <= 0 && isExposedOpenNearUnsuppressed(m.x, m.y, 3)) {
        continue;
      }

      // HARD SURVIVABILITY GUARD #2: Infantry & Assault already in cover (`building`/`ruins`/`trench`/`bunker`)
      // NEVER step out onto exposed 0% cover asphalt ONLY when a live visible enemy is within <= 5 tiles!
      if ((u.typeId === 'inf' || u.typeId === 'ass') && hasLiveVisibleEnemyWithin5 && !endgameNoMobileEnemies) {
        if (infCanFireFromCover && !isDestCover) continue;
        if (inStrongCoverNow && cover <= 0 && isExposedOpenNearUnsuppressed(m.x, m.y, 3)) continue;
      }

      const nextTruckMdCheck = nearestTruck ? (Math.abs(m.x - nearestTruck.x) + Math.abs(m.y - nearestTruck.y)) : Infinity;
      const isDryStepToTruck = Boolean(
        isDryAmmo &&
        nearestTruck &&
        curTruckManhattan > AUTO_RESUPPLY_RADIUS &&
        nextTruckMdCheck < curTruckManhattan &&
        !isTileUnderVisibleEnemyDirectFire(state, m.x, m.y, 'player')
      );

      // Operator safety leash for `fpv`, `fpv_fiber`, `atg`/`atgm` and `mor` (dry crews stepping safely to supply truck always permitted!)
      const isLeashedOperator = OPERATOR_LEASH_UNIT_SET.has(u.typeId);
      let operatorLeash = null;
      if (isLeashedOperator && !isDryStepToTruck) {
        operatorLeash = evaluateOperatorLeash(state, u, m.x, m.y, axis);
        if (!operatorLeash.allowed) continue;
      } else if (!isDryStepToTruck && isSecondEchelonUnit(u) && !DRONE_EXEMPT_SET.has(u.typeId)) {
        const chk = evaluateSecondEchelonMove(state, u, m.x, m.y, { smartHqAuto: true, axis });
        if (chk.forbidden) {
          const safelyBehindInf =
            chk.reason === 'too_close_to_fog' &&
            axis.frontUnitsCount > 0 &&
            axis.project(m.x, m.y) <= axis.frontlineMaxProj - 2.6 &&
            !isTileUnderVisibleEnemyDirectFire(state, m.x, m.y, 'player');
          if (!safelyBehindInf) continue;
        }
      }

      const dEnemy = Math.hypot(m.x - enemyAnchor.x, m.y - enemyAnchor.y);
      const nextPathDist = objDistMap ? objDistMap[m.y * mapW + m.x] : -1;
      const rawPathProgress = (curPathDist > 0 && nextPathDist >= 0) ? (curPathDist - nextPathDist) : 0;
      const usePathEscape = !hasLiveVisibleEnemyWithin5 && (!hasEuclideanProgressMove || (state.turn || 1) >= 7 || endgameNoMobileEnemies);
      const pathProgress = usePathEscape ? rawPathProgress : 0;
      const progress = Math.max(curDistToEnemy - dEnemy, pathProgress);
      const threat = threatMap?.[m.y]?.[m.x] || 0;
      const hasPickup = Boolean(getPickupAt(state, m.x, m.y));
      // Move-and-Fire Same Turn awareness: prefer tiles that leave >= ATTACK_AP_COST (2 AP)
      // AND immediately bring a live mobile enemy (or endgame HQ) into firing range + LOS!
      const apAfterMove = rawAp - (Number(m.cost) || 0);
      let canFireAfterMove = false;
      if (!u.acted && !isDryAmmo && curUnitTargets.length === 0 && (def.damage || 0) > 0 && apAfterMove >= (GAME_CONSTANTS.ATTACK_AP_COST || 2)) {
        const minR = def.minRange || 0;
        const needsLos = !ab.includes('indirect') && def.category !== 'drone' && !['mor', 'mrl', 'fpv', 'fpv_fiber', 'bmb', 'aid'].includes(u.typeId);
        const firePool = visibleMobileEnemies.length > 0 ? visibleMobileEnemies : (endgameNoMobileEnemies ? enemyStrongholdNodes : []);
        for (let fi = 0; fi < firePool.length; fi++) {
          const fe = firePool[fi];
          const md = Math.abs(m.x - fe.x) + Math.abs(m.y - fe.y);
          if (md >= minR && md <= effRange && (!needsLos || MapEngine.hasLos(state, m.x, m.y, fe.x, fe.y))) {
            if (def.controlLink === 'radio' && def.category === 'drone') {
              const ewCheck = CombatSystem.checkEwJamming?.(state, { ...u, x: m.x, y: m.y }, fe.x, fe.y);
              if (ewCheck?.jammed) continue;
            }
            canFireAfterMove = true;
            break;
          }
        }
      }
      let mSc = -1e6;

      // Retreat ONLY after firing (or when 0 valid targets in sight) so operators ALWAYS shoot first before displacing!
      if (operatorLeash?.isRetreat && curUnitTargets.length === 0) {
        mSc = 132 + Math.min(8, operatorLeash.minEnemyDist) * 8 + cover * 24 - threat * 16;
      } else if (isDryStepToTruck) {
        // Dry FPV / Mortar / ATGM / Sapper (`eng`) / Infantry crew (`ammo === 0`) steps 1–2 tiles toward Supply Truck!
        const closerBy = curTruckManhattan - nextTruckMdCheck;
        mSc = 320 + closerBy * 34 + cover * 24 - threat * 14;
      } else if (isDryAmmo && ['fpv_fiber', 'fpv', 'mor', 'atg', 'atgm', 'mrl', 'eng'].includes(u.typeId)) {
        // Already within <= 3 tiles of Supply Truck: hold cover for Tact 5 ammo resupply!
        continue;
      } else if (hqThreatEnemy && !isDryAmmo && curUnitTargets.length === 0) {
        // Emergency HQ Defense intercept movement: pull combat squads toward any enemy within <= 6 tiles of our HQ!
        const curHqThDist = Math.hypot(u.x - hqThreatEnemy.x, u.y - hqThreatEnemy.y);
        const nextHqThDist = Math.hypot(m.x - hqThreatEnemy.x, m.y - hqThreatEnemy.y);
        const interceptProg = curHqThDist - nextHqThDist;
        if (interceptProg > 0.2) {
          mSc = 480 + interceptProg * 45 + cover * 35 - threat * 8;
        }
      } else if (sapperAssaultMode) {
        // Endgame / Clear-Sector Sapper Assault Mode: purposefully advance along walkable street toward northern HQ/enemies!
        const assaultTarget = enemyMobileUnits.length > 0 && hasLiveVisibleEnemyWithin5 ? enemyAnchor : (targetStronghold || enemyAnchor);
        const curShDist = Math.hypot(u.x - assaultTarget.x, u.y - assaultTarget.y);
        const nextShDist = Math.hypot(m.x - assaultTarget.x, m.y - assaultTarget.y);
        const shProg = Math.max(curShDist - nextShDist, pathProgress);
        if (shProg > 0.25 || nextShDist <= 2.0) {
          mSc = 192 + shProg * 36 + cover * 28 - (hasLiveVisibleEnemyWithin5 && hasNearbyDirectShooters ? threat * 8 : threat * 3);
        }
      } else if ((endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 2) && ['ass', 'inf', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId) && curUnitTargets.length === 0) {
        // Endgame Decisive Push along real walkable street to enemy HQ (never detour into dead-end ruin pockets!)
        const pushTarget = targetStronghold || enemyAnchor;
        const curEndD = hqPushDistMap ? hqPushDistMap[u.y * mapW + u.x] : -1;
        const nextEndD = hqPushDistMap ? hqPushDistMap[m.y * mapW + m.x] : -1;
        const shProg = (curEndD > 0 && nextEndD >= 0)
          ? (curEndD - nextEndD)
          : (Math.hypot(u.x - pushTarget.x, u.y - pushTarget.y) - Math.hypot(m.x - pushTarget.x, m.y - pushTarget.y));
        if (shProg > 0.20) {
          mSc = 196 + shProg * 42 + cover * 18 - (hasLiveVisibleEnemyWithin5 ? threat * 6 : threat * 2);
        }
      } else if (u.typeId === 'rec' || u.typeId === 'uav') {
        if (reconAlreadyLoiteringOverRemaining) continue;
        const curFog = _countFogAround(state, u.x, u.y, 4);
        const nextFog = _countFogAround(state, m.x, m.y, 4);
        const minAaEnemyMd = allEnemies.reduce((acc, e) => {
          const ed = getUnitType(e.typeId);
          if (!ed || !['sam', 'aa', 'hel', 'apc', 'ifv'].includes(e.typeId)) return acc;
          return Math.min(acc, Math.abs(m.x - e.x) + Math.abs(m.y - e.y));
        }, Infinity);
        const minAnyEnemyMd = allEnemies.reduce(
          (acc, e) => Math.min(acc, Math.abs(m.x - e.x) + Math.abs(m.y - e.y)),
          Infinity
        );
        if (minAaEnemyMd < 3 || minAnyEnemyMd < 2) continue;

        let fogSumX = 0;
        let fogSumY = 0;
        let fogCnt = 0;
        let northFogSumX = 0;
        let northFogSumY = 0;
        let northFogCnt = 0;
        const fogGrid = state.fog?.player;
        if (Array.isArray(fogGrid)) {
          const H = state.height || 14;
          const W = state.width || 18;
          const northBandMaxY = Math.max(4, Math.floor(H * 0.45));
          for (let gy = 1; gy <= Math.max(2, H - 4); gy++) {
            for (let gx = 1; gx < W - 1; gx++) {
              if (fogGrid[gy]?.[gx] === 1) {
                fogSumX += gx;
                fogSumY += gy;
                fogCnt++;
                if (gy <= northBandMaxY) {
                  northFogSumX += gx;
                  northFogSumY += gy;
                  northFogCnt++;
                }
              }
            }
          }
        }
        const scoutTx = unspottedPriorityEnemy
          ? unspottedPriorityEnemy.x
          : (!hasLiveVisibleEnemyWithin5 && northFogCnt > 0)
            ? northFogSumX / northFogCnt
            : fogCnt > 0
              ? fogSumX / fogCnt
              : (targetStronghold?.x ?? enemyAnchor.x);
        const scoutTy = unspottedPriorityEnemy
          ? unspottedPriorityEnemy.y
          : (!hasLiveVisibleEnemyWithin5 && northFogCnt > 0)
            ? northFogSumY / northFogCnt
            : fogCnt > 0
              ? fogSumY / fogCnt
              : (targetStronghold?.y ?? enemyAnchor.y);
        const scoutGain = Math.hypot(u.x - scoutTx, u.y - scoutTy) - Math.hypot(m.x - scoutTx, m.y - scoutTy);
        const northSweepGain = !hasLiveVisibleEnemyWithin5 ? Math.max(0, u.y - m.y) * 14 : 0;
        if (scoutGain <= 0.25 && nextFog <= curFog && northSweepGain <= 0) continue;
        mSc = 112 + nextFog * 7.5 + scoutGain * 20 + northSweepGain - threat * 6;
        if (dId === 'urban_assault' || dId === 'drone_ambush') mSc += 42;
      } else if (OPERATOR_LEASH_UNIT_SET.has(u.typeId) && curUnitTargets.length === 0 && !isDryAmmo) {
        // Leashed operator (`fpv`/`fpv_fiber` >= 3 tiles, `mor`/`atg`/`atgm` >= 4 tiles) with ammo & 0 targets:
        // Prioritize visible HVTs (`mrl`, `ew`, `tnk`, `apc`) sitting 1-2 tiles beyond strike radius so `fpv_fiber` closes into cover!
        const nearestHvtForOp = [...visibleMobileEnemies].sort(
          (a, b) =>
            (Math.abs(a.x - u.x) + Math.abs(a.y - u.y) - getHvtPriorityBonus(a) * 0.025) -
            (Math.abs(b.x - u.x) + Math.abs(b.y - u.y) - getHvtPriorityBonus(b) * 0.025)
        )[0] || null;
        const noFrontlineSpotters = vanguardSquads.length === 0 && visibleEnemies.length === 0;
        const endgameHqFocus = (endgameNoMobileEnemies || noFrontlineSpotters || (enemyMobileUnits.length <= 2 && visibleMobileEnemies.length === 0)) && targetStronghold;
        const opAnchor = endgameHqFocus
          ? targetStronghold
          : (hqThreatEnemy || nearestHvtForOp || enemyAnchor);
        const minOpDist = (endgameNoMobileEnemies || noFrontlineSpotters) ? 2 : getOperatorLeashMinTiles(u);
        const isFpvOp = FPV_OPERATOR_LEASH_UNIT_SET.has(u.typeId);
        const curMd = Math.abs(u.x - opAnchor.x) + Math.abs(u.y - opAnchor.y);
        const nextMd = Math.abs(m.x - opAnchor.x) + Math.abs(m.y - opAnchor.y);
        const idealMd = isFpvOp
          ? Math.max(minOpDist, Math.min(effRange, 4))
          : Math.max(minOpDist, Math.min(effRange, 6));
        const curGapErr = Math.abs(curMd - idealMd);
        const nextGapErr = Math.abs(nextMd - idealMd);
        const targetCoverY = Math.min((state.height || 14) - 2, vanguardLeadY + (isFpvOp ? 1 : 2));
        const northGain = m.y < u.y ? Math.max(0, Math.abs(u.y - targetCoverY) - Math.abs(m.y - targetCoverY)) : 0;
        const entersRange = nextMd <= effRange && nextMd < curMd;
        const fiberNearClose = u.typeId === 'fpv_fiber' && curMd > effRange && curMd <= effRange + 2 && nextMd <= effRange;
        if (canFireAfterMove || (nextGapErr < curGapErr && m.y <= u.y) || northGain > 0 || entersRange || fiberNearClose) {
          mSc =
            (isFpvOp ? 158 : 136) +
            Math.max(0, curGapErr - nextGapErr) * 32 +
            northGain * 16 +
            (entersRange ? 64 : 0) +
            (fiberNearClose ? 140 : 0) +
            (canFireAfterMove ? 260 : 0) +
            cover * 32 -
            threat * 14;
        }
      } else if ((u.typeId === 'inf' || u.typeId === 'ass') && needForwardPush) {
        // House-to-House Bounding Advance: prefer buildings/cover FIRST, and when <= 5 tiles is clear allow stepping onto open roads
        // around U-shaped urban blocks (`pathProgress > 0`) straight toward northern enemy HQ!
        const bProg = nearestBldg
          ? Math.hypot(u.x - nearestBldg.x, u.y - nearestBldg.y) - Math.hypot(m.x - nearestBldg.x, m.y - nearestBldg.y)
          : progress;
        const nextMdToEnemy = Math.abs(m.x - enemyAnchor.x) + Math.abs(m.y - enemyAnchor.y);
        const entersWeaponRange = nextMdToEnemy <= effRange && nextMdToEnemy < curManhattanToEnemy;
        const safeOpen = !hasLiveVisibleEnemyWithin5 || !isExposedOpenNearUnsuppressed(m.x, m.y, 3);
        const turn1Overextend = (state.turn || 1) === 1 && m.y < 7 && dId === 'urban_assault';
        if (turn1Overextend && mt.type !== 'building') {
          mSc = -150;
        } else if (mt.type === 'building' && (progress > 0.35 || pathProgress > 0 || entersWeaponRange)) {
          mSc = 192 + progress * 24 + bProg * 14 + (entersWeaponRange ? 28 : 0) - threat * 12;
        } else if ((mt.type === 'ruins' || mt.type === 'trench' || mt.type === 'bunker' || mt.type === 'forest') && (progress > 0.35 || pathProgress > 0 || bProg > 0.45 || entersWeaponRange)) {
          mSc = 136 + progress * 18 + bProg * 16 + (entersWeaponRange ? 26 : 0) - threat * 12;
        } else if (safeOpen && (entersWeaponRange || progress > 0.5 || pathProgress > 0 || bProg > 0.65)) {
          const adjWall = _isAdjacentToCapitalBuilding(state, m.x, m.y) ? 22 : 0;
          const clearStepBoost = !hasLiveVisibleEnemyWithin5 && pathProgress > 0 ? 18 : 0;
          mSc = 96 + progress * 18 + bProg * 18 + cover * 32 + adjWall + clearStepBoost + (entersWeaponRange ? 32 : 0) - threat * 16;
        } else {
          mSc = -120;
        }
      } else if (dId === 'urban_assault') {
        if (u.typeId === 'inf' || u.typeId === 'ass') {
          mSc = 0;
          if (mt.type === 'building') {
            mSc += 128 + progress * 12;
          } else if (mt.type === 'ruins' || mt.type === 'trench') {
            mSc += 64 + progress * 10;
          } else if (!isExposedOpenNearUnsuppressed(m.x, m.y, 4)) {
            mSc += progress * 10 + cover * 40;
          } else {
            mSc -= 140;
          }
          if (nearestBldg && tileHere?.type !== 'building') {
            const bProg = Math.hypot(u.x - nearestBldg.x, u.y - nearestBldg.y) - Math.hypot(m.x - nearestBldg.x, m.y - nearestBldg.y);
            mSc += bProg * 20;
          }
          if (hasLiveVisibleEnemyWithin5 && tileHere?.type === 'building' && mt.type !== 'building') mSc -= 95;
          mSc -= threat * 12;
        } else if (u.typeId === 'eng') {
          const cProg = keyCross
            ? Math.hypot(u.x - keyCross.x, u.y - keyCross.y) - Math.hypot(m.x - keyCross.x, m.y - keyCross.y)
            : progress;
          const offAxis = Math.abs((m.x - mineAxis.vanguardCenter.x) * -mineAxis.dirY + (m.y - mineAxis.vanguardCenter.y) * mineAxis.dirX);
          mSc = 72 + cProg * 20 + progress * 8 + cover * 36 - offAxis * 8 - threat * 14;
        } else if (u.typeId === 'mor') {
          const idealDist = Math.max(4, effRange - 1.5);
          mSc = 55 - Math.abs(dEnemy - idealDist) * 14 + cover * 25 - threat * 22;
        } else if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') {
          const idealDist = Math.max(3, effRange - 1);
          mSc = 48 - Math.abs(dEnemy - idealDist) * 12 - threat * 16;
        } else {
          mSc = 35 + progress * 9 + cover * 28 - threat * 10;
        }
      } else if (dId === 'drone_ambush') {
        if (u.typeId === 'eng') {
          const cProg = keyCross
            ? Math.hypot(u.x - keyCross.x, u.y - keyCross.y) - Math.hypot(m.x - keyCross.x, m.y - keyCross.y)
            : progress;
          const adjR = _countAdjRoadNeighbors(state, m.x, m.y);
          const offAxis = Math.abs((m.x - mineAxis.vanguardCenter.x) * -mineAxis.dirY + (m.y - mineAxis.vanguardCenter.y) * mineAxis.dirX);
          mSc = 85 + cProg * 22 + adjR * 9 + cover * 36 - offAxis * 8 - threat * 14;
        } else if (u.typeId === 'fpv_fiber' || u.typeId === 'fpv' || u.typeId === 'atg') {
          const idealDist = Math.max(3.5, effRange - 0.8);
          const distImprovement = Math.abs(curDistToEnemy - idealDist) - Math.abs(dEnemy - idealDist);
          mSc = 76 + distImprovement * 20 + cover * 28 - threat * 18;
          if (dEnemy < 3.0) mSc -= 60;
        } else if (u.typeId === 'inf') {
          const holdBand = mt.type === 'building' || mt.type === 'trench' || mt.type === 'ruins';
          mSc = 64 + (holdBand ? 72 : 0) + Math.min(progress, 4) * 16 - threat * 12;
          if (hasLiveVisibleEnemyWithin5 && tileHere?.type === 'building' && !holdBand) mSc -= 95;
        } else {
          mSc = 35 + progress * 8 + cover * 24 - threat * 12;
        }
      } else if (dId === 'armor_spearhead') {
        if (u.typeId === 'tnk' || u.typeId === 'apc') {
          const onRoad = mt.type === 'road' ? 32 : 0;
          const tooCloseVeh = allAllies.some(
            (a) => a.uid !== u.uid && ['tnk', 'apc', 'ifv'].includes(a.typeId) && Math.hypot(a.x - m.x, a.y - m.y) < 2.0
          );
          const clumpPenalty = tooCloseVeh ? 65 : 0;
          const crossfirePenalty = threat >= 2 ? threat * 14 : threat * 5;
          mSc = 96 + progress * 20 + onRoad + (hasPickup ? 48 : 0) - clumpPenalty - crossfirePenalty;
        } else if (u.typeId === 'ass') {
          const onFlank = Math.abs(m.x - (state.width || 18) * 0.5) >= 3 ? 22 : 0;
          const covBonus = mt.type === 'building' ? 62 : mt.type === 'ruins' ? 34 : 0;
          mSc = 72 + progress * 15 + onFlank + covBonus + (hasPickup ? 32 : 0) - threat * 12;
        } else if (u.typeId === 'mor' || u.typeId === 'fpv_fiber') {
          const idealDist = Math.max(4, effRange - 1);
          mSc = 48 - Math.abs(dEnemy - idealDist) * 10 - threat * 18;
        } else {
          mSc = 40 + progress * 10 + cover * 20 - threat * 10;
        }
      }

      if (canFireAfterMove && mSc > 0) {
        mSc += (u.typeId === 'inf' || u.typeId === 'ass') && cover <= 0 ? 75 : 220;
      }

      if (hasPickup && u.typeId !== 'mor' && u.typeId !== 'supply_truck') {
        mSc += 26;
      }

      // Anti-MLRS conga-line dispersal: avoid stacking infantry/assault/sappers adjacent on open road while enemy MLRS/mortar lives
      if (enemyHasAoe && ['inf', 'ass', 'eng'].includes(u.typeId) && cover <= 0) {
        const adjAllies = allAllies.filter(
          (a) => a.uid !== u.uid && a.typeId !== 'supply_truck' && Math.abs(a.x - m.x) + Math.abs(a.y - m.y) <= 1
        ).length;
        if (adjAllies > 0) mSc -= adjAllies * 28;
      } else if (enemyHasAoe && isDryStepToTruck && OPERATOR_LEASH_UNIT_SET.has(u.typeId)) {
        const adjOps = allAllies.filter(
          (a) => a.uid !== u.uid && OPERATOR_LEASH_UNIT_SET.has(a.typeId) && Math.abs(a.x - m.x) + Math.abs(a.y - m.y) <= 1
        ).length;
        if (adjOps > 0) mSc -= adjOps * 35;
      }

      if (mSc > bestMoveScore) {
        bestMoveScore = mSc;
        bestMove = m;
      }
    }

    if (bestMove && bestMoveScore > 22) {
      candidates.push({
        kind: 'move',
        unitId: u.uid,
        fromX: u.x,
        fromY: u.y,
        toX: bestMove.x,
        toY: bestMove.y,
        path: bestMove.path || null,
        score: bestMoveScore,
        actionLabelKey: getTile(state, bestMove.x, bestMove.y)?.type === 'building'
          ? 'autobattle.act_enter_bldg'
          : 'autobattle.act_move'
      });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

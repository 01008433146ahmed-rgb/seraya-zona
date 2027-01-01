import { t } from '../i18n.js?v=6fe11027e5cb';
import { visibleToPlayer } from '../view/visibility.js?v=6fe11027e5cb';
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

import { getAliveUnits, getTile, getUnitAt, isInBounds } from '../core/state.js?v=6fe11027e5cb';
import { getUnitType, getUtilityAp, getAvailableMoveAp, spendCombatAp, getWeaponApCost, HQ_SUPPORT, CHASSIS, TERRAIN, WEATHER, GAME_CONSTANTS, VETERAN_TRAITS, BAKHMUT_PLAYER_ROSTER } from '../core/config.js?v=6fe11027e5cb';
import { MapEngine } from '../core/map.js?v=6fe11027e5cb';
import { CombatSystem } from '../core/combat.js?v=6fe11027e5cb';
import { UnitManager, previewIdleRecovery } from '../core/units.js?v=6fe11027e5cb';
import { getAutoSupplyPriority, planCoreAutoSupplyTurn } from '../core/ai.js?v=6fe11027e5cb';
export { previewIdleRecovery };
import { canIssueHommHqOrder, isHommHqAllowedInTact } from './hommLoopHud.js?v=6fe11027e5cb';
import { getPickupAt, getActivePickups } from './tacticalPickups.js?v=6fe11027e5cb';

export function hasTucha(type) {
  return ['tnk', 'btr', 'apc', 'ifv', 'ew'].includes(type);
}

// executeSmoke recomputes LOS before returning. Preserve what was observable
// at release, including the near side of a screen that will close that LOS.
export function smokeObservation(state) {
  const visible = new Set();
  for (const u of state.units) {
    if (u.alive && u.team === 'enemy' && (hasTucha(u.typeId) || CombatSystem.getSmokeRange(state, u)) &&
        visibleToPlayer(state, u)) visible.add(u.uid);
  }
  return { visible, fog: state.fog?.player?.map(row => row.slice()) };
}

export function describeSmoke(state, u, result, callsign, role, observation = null) {
  if (!result?.ok || !u) return null;
  const ev = result.events?.find(e => e.type === 'smoke' && e.unitId === u.uid);
  if (!ev || !Array.isArray(ev.tiles) || !ev.tiles.length) return null;
  const curTurn = state.turn || 1;
  const tiles = ev.tiles.filter(p =>
    state.smokeTiles?.some(st => st && st.team === u.team && st.x === p.x && st.y === p.y &&
      (st.expiresTurn > curTurn || st.turnsLeft > 0))
  );
  if (!tiles.length) return null;
  const own = u.team === 'player';
  const seen = own || (observation ? observation.visible.has(u.uid) : visibleToPlayer(state, u));
  const fog = observation?.fog || state.fog?.player;
  const visibleTiles = own ? tiles : tiles.filter(p => fog?.[p.y]?.[p.x] === 0);
  if (!seen && !visibleTiles.length) return null;
  const anchor = visibleTiles.find(p => p.x === ev.x && p.y === ev.y) || visibleTiles[0];
  const armor = hasTucha(u.typeId);
  const lang = state.lang;
  const screen = t(lang, 'commander.smoke');
  const name = own ? callsign : t(lang, 'smoke.enemy');
  const label = !seen ? t(lang, 'smoke.incoming') :
    !own && armor ? t(lang, 'smoke.enemyArmor', { role }) :
    name + ' • ' + (armor ? t(lang, 'smoke.tucha') : screen);
  // Hidden sources never enter a camera plan, audio pan, log or VFX record.
  return {
    deployerUid: seen ? u.uid : null, deployerTeam: u.team, deployerCallsign: seen ? callsign : null,
    launcherKind: !seen ? 'incoming' : armor ? 'tucha' : u.typeId === 'mor' ? 'mortar' : 'hand',
    fromTile: seen ? { x: ev.fromX ?? u.x, y: ev.fromY ?? u.y } : null,
    targetSmokeTiles: own ? tiles : visibleTiles, visibleTiles, fog,
    target: own ? { x: ev.x, y: ev.y } : (anchor || { x: u.x, y: u.y }),
    label, status: own ? t(lang, 'commander.report', {
      doctrine: t(lang, 'commander.' + (state.autoDoctrine || 'balanced')), unit: callsign, order: screen
    }) : label
  };
}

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

export function hasUnspottedEnemies(state) {
  if (!state) return false;
  const fog = state.fog?.player;
  const enemies = getAliveUnits(state, 'enemy').filter((e) => e && e.alive && e.embarkedInId == null);
  if (!enemies.length) return false;
  return enemies.some(
    en => !visibleToPlayer(state,en)
  );
}

/**
 * Step 7.2: Classify unit recovery verb for combat log & turn summary (outside src/core/):
 *   - 'maintenance': UAVs / drones (`rec`, `uav`, `fpv`, `fpv_fiber`, `opt`, `bmb`, `aid`, `sat`, `usv`)
 *   - 'repair': armor, vehicles, artillery, EW/support rigs (`tnk`, `apc`, `ifv`, `tec`, `mrl`, `mor`, `supply_truck`, `ew`, `rer_station`, `hel`)
 *   - 'dressing': infantry, assault, sappers, ATGM, paratroops
 */
export function getFieldRecoveryVerbKind(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  if (!typeId) return 'dressing';
  if (
    typeId === 'rec' ||
    typeId === 'uav' ||
    typeId === 'fpv' ||
    typeId === 'fpv_fiber' ||
    typeId === 'opt' ||
    typeId === 'bmb' ||
    typeId === 'aid' ||
    typeId === 'sat' ||
    typeId === 'usv'
  ) {
    return 'maintenance';
  }
  const def = getUnitType(typeId);
  if (def && (def.category === 'drone' || def.category === 'recon' || def.chassis === 'uav_crew' || def.chassis === 'air_high')) {
    return 'maintenance';
  }
  if (
    typeId === 'tnk' ||
    typeId === 'apc' ||
    typeId === 'ifv' ||
    typeId === 'tec' ||
    typeId === 'mrl' ||
    typeId === 'mor' ||
    typeId === 'supply_truck' ||
    typeId === 'ew' ||
    typeId === 'rer_station' ||
    typeId === 'hel'
  ) {
    return 'repair';
  }
  if (def && (CHASSIS[def.chassis]?.isVehicle || def.category === 'armor' || def.category === 'artillery' || def.category === 'air' || def.category === 'naval')) {
    return 'repair';
  }
  return 'dressing';
}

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
export function getAlliesNeedingResupply(state, team = 'player', _threshold = AUTO_SUPPLY_TRIGGER_THRESHOLD) {
  if (!state) return [];
  const allies = getAliveUnits(state, team);
  const needy = [];
  for (let i = 0; i < allies.length; i++) {
    const a = allies[i];
    const prio = getAutoSupplyPriority(a);
    if (!prio) continue;
    needy.push({
      uid: a.uid,
      x: a.x,
      y: a.y,
      typeId: a.typeId,
      tier: prio.tier,
      subRank: prio.subRank,
      dryAmmo: prio.dryAmmo,
      lowAmmo: prio.lowAmmo,
      lowBat: prio.lowBat,
      damagedHp: prio.damagedHp,
      damagedVeh: prio.damagedHp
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
export function shouldSkipSupplyTruckInQueue(state, unit, _opts = {}) {
  if (!state || !unit || unit.typeId !== 'supply_truck') return false;
  // RC4.4: Supply Truck is permanently in autonomous background rear-echelon mode (NEVER in Tab / auto-switch cycle!)
  return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// 5-TACT ROUND CONVEYOR ON BAKHMUT & SAFE AUTONOMOUS REAR TRUCK (TACT 5)
// 100% presentation / controller layer — ZERO src/core/ mutations!
// ═══════════════════════════════════════════════════════════════════════════

export const CONVEYOR_MODES = Object.freeze(['strict', 'flexible', 'free']);

export const TACT_STEPS = Object.freeze([
  Object.freeze({ num: 1, id: 'recon', shortKey: 'tact.1.short', titleKey: 'tact.1.title', hqAllowed: Object.freeze(['hq_satellite', 'hq_artillery', 'hq_missile']) }),
  Object.freeze({ num: 2, id: 'suppress', shortKey: 'tact.2.short', titleKey: 'tact.2.title', hqAllowed: Object.freeze(['hq_satellite', 'hq_artillery', 'hq_missile']) }),
  Object.freeze({ num: 3, id: 'breach', shortKey: 'tact.3.short', titleKey: 'tact.3.title', hqAllowed: Object.freeze(['hq_satellite', 'hq_artillery', 'hq_missile']) }),
  Object.freeze({ num: 4, id: 'finisher', shortKey: 'tact.4.short', titleKey: 'tact.4.title', hqAllowed: Object.freeze(['hq_satellite', 'hq_artillery', 'hq_missile']) }),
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
  if (unit.typeId === 'supply_truck') return false;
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
        return uiState?.rearSupplyAuto === true && !isArmyAmmoFull(state, 'player', AUTO_SUPPLY_TRIGGER_THRESHOLD);
      }
      if (st.num === 1) {
        if (!hasUnspottedEnemies(state)) return false;
        if (tactState.tact1Exited && curTact !== 1) return false;
        if ((u.typeId === 'rec' || u.typeId === 'uav') && isReconDroneDoneForPrimary(state, u)) return false;
      }
      if (_hasUidInCollection(heldSet, u.uid)) return false;
      if ((u.ap || 0) <= 0) return false;
      return hasMeaningfulActions(state, u, { ...uiState, heldUnitIds: heldSet, tactState });
    });
    let status = 'pending';
    if (state.activeTeam !== 'player' || uiState?.aiRunning) {
      status = 'done';
    } else if (st.num === curTact) {
      status = 'active';
    } else if (st.num === 4 && unitsInStep.length === 0) {
      status = 'skipped';
    } else if (st.num === 5) {
      status = curTact === 5 ? 'active' : 'pending';
    } else if (readyUnits.length === 0) {
      status = 'done';
    } else {
      status = 'pending';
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
export function computeSafeSupplyTruckReachable(state, truck, directFireGrid = null) {
  if (!state || !truck || !truck.alive) return [];
  const team = truck.team || 'player';
  const maxAp = MapEngine.getRemainingMoveApBudget(truck);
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

  const oppTeam = team === 'player' ? 'enemy' : 'player';
  const fogKey = team === 'player' ? 'player' : 'ai';
  const fogGrid = state.fog?.[fogKey];
  const visibleEnemiesForLeash = getAliveUnits(state, oppTeam).filter((e) => {
    if (!e || !e.alive || e.embarkedInId != null) return false;
    return Boolean(e.spotted || (fogGrid?.[e.y]?.[e.x] === 0 && e.concealedFor?.[team] !== true));
  });
  const isTooCloseToVisibleEnemy = (qx, qy, tileType = null) => {
    const reqDist = (tileType === 'road' || tileType === 'bridge') ? 4 : 3;
    for (let ei = 0; ei < visibleEnemiesForLeash.length; ei++) {
      const en = visibleEnemiesForLeash[ei];
      if (Math.abs(qx - en.x) + Math.abs(qy - en.y) < reqDist) return true;
    }
    return false;
  };
  const startTileHere = getTile(state, truck.x, truck.y);
  const startTooClose = isTooCloseToVisibleEnemy(truck.x, truck.y, startTileHere?.type);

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
      // Hard survival filter on every route step: NEVER cross direct-fire avenues or step <3-4 tiles from visible enemies!
      if (directFireGrid && directFireGrid[nIdx] !== -1 ? directFireGrid[nIdx] === 1 : isTileUnderVisibleEnemyDirectFire(state, nx, ny, team)) continue;
      if (!startTooClose && isTooCloseToVisibleEnemy(nx, ny, tile.type)) continue;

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
      if (directFireGrid && directFireGrid[idx] !== -1 ? directFireGrid[idx] === 1 : isTileUnderVisibleEnemyDirectFire(state, gx, gy, team)) continue;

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

function _getAutoSupplyTier(allyUnit) {
  if (!allyUnit) return 99;
  if (allyUnit.maxAmmo != null && allyUnit.maxAmmo > 0 && (allyUnit.ammo ?? allyUnit.maxAmmo) <= 0) {
    return 0; // Highest priority: completely out of ammo (ammo === 0)
  }
  const partialAmmo = allyUnit.maxAmmo != null && allyUnit.maxAmmo > 0 && (allyUnit.ammo ?? allyUnit.maxAmmo) < allyUnit.maxAmmo;
  const partialBat = allyUnit.maxBattery != null && allyUnit.maxBattery > 0 && (allyUnit.battery ?? allyUnit.maxBattery) < allyUnit.maxBattery;
  if (partialAmmo || partialBat || allyUnit.status === 'immobilized') {
    return 1; // Second priority: partial ammo/battery refill
  }
  return 2; // Third priority: HP repair / wounded evacuation
}

function _buildTruckDistanceFieldToTarget(state, truck, targetX, targetY) {
  const W = state.width || 18;
  const H = state.height || 14;
  const dist = new Float64Array(W * H);
  dist.fill(Infinity);
  const visited = new Uint8Array(W * H);
  const team = truck.team || 'player';
  const open = [];

  // Seed every passable tile within resupply radius (<= AUTO_RESUPPLY_RADIUS) of (targetX, targetY) at cost 0!
  for (let gy = Math.max(0, targetY - AUTO_RESUPPLY_RADIUS); gy <= Math.min(H - 1, targetY + AUTO_RESUPPLY_RADIUS); gy++) {
    for (let gx = Math.max(0, targetX - AUTO_RESUPPLY_RADIUS); gx <= Math.min(W - 1, targetX + AUTO_RESUPPLY_RADIUS); gx++) {
      if (!isWithinTruckResupplyRadius(gx, gy, targetX, targetY, AUTO_RESUPPLY_RADIUS)) continue;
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
      if (tl.type === 'minefield' && tl.mineOwner !== team && Array.isArray(tl.mineDetectedBy) && tl.mineDetectedBy.includes(team)) {
        continue;
      }
      const occ = getUnitAt(state, nx, ny);
      if (occ && occ.alive && occ.uid !== truck.uid && occ.team !== team) continue;
      const stepCost = MapEngine.getMoveCost(state, truck, nx, ny);
      if (!Number.isFinite(stepCost)) continue;
      const nd = bestD + stepCost;
      if (nd < dist[nIdx]) {
        dist[nIdx] = nd;
        open.push(nIdx);
      }
    }
  }
  return dist;
}

function _computePassableTruckReachable(state, truck) {
  const W = state.width || 18;
  const H = state.height || 14;
  const team = truck.team || 'player';
  const oppTeam = team === 'player' ? 'enemy' : 'player';
  const fogGrid = state.fog?.[team === 'player' ? 'player' : 'ai'];
  const visibleEnemies = getAliveUnits(state, oppTeam).filter(
    (e) => e && e.alive && e.embarkedInId == null && Boolean(e.spotted || (fogGrid?.[e.y]?.[e.x] === 0 && e.concealedFor?.[team] !== true))
  );
  const raw = MapEngine.getReachableTiles(state, truck) || [];
  const out = [{ x: truck.x, y: truck.y, cost: 0, path: [{ x: truck.x, y: truck.y }] }];
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i];
    if (m.x === truck.x && m.y === truck.y) continue;
    const tl = getTile(state, m.x, m.y);
    if (tl?.type === 'minefield' && tl.mineOwner !== team && Array.isArray(tl.mineDetectedBy) && tl.mineDetectedBy.includes(team)) continue;
    const occ = getUnitAt(state, m.x, m.y);
    if (occ && occ.alive && occ.uid !== truck.uid) continue;
    let adjEnemy = false;
    for (let ei = 0; ei < visibleEnemies.length; ei++) {
      const en = visibleEnemies[ei];
      if (Math.abs(m.x - en.x) + Math.abs(m.y - en.y) <= 1) {
        adjEnemy = true;
        break;
      }
    }
    if (adjEnemy) continue;
    const fpFallback = MapEngine.findPath?.(state, truck, m.x, m.y);
    const path = Array.isArray(m.path) && m.path.length >= 2
      ? m.path
      : (Array.isArray(fpFallback?.path) && fpFallback.path.length >= 2 ? fpFallback.path : [{ x: truck.x, y: truck.y }, { x: m.x, y: m.y }]);
    out.push({ x: m.x, y: m.y, cost: m.cost || 1, path });
  }
  return out;
}

/**
 * Plan Tact 5 Autonomous Supply Truck execution (RC4.12):
 * Delegates directly to deterministic `planCoreAutoSupplyTurn` in `src/core/ai.js` with strict ammo===0 priority:
 *   Tier 0: ammo === 0 AND (`fpv_fiber` | `mor`)
 *   Tier 1: ammo === 0 (remaining combat units by proximity)
 *   Tier 2: partial ammo/battery or immobilized
 *   Tier 3: damaged HP / wounded
 * Never idles at base while any dry-ammo ally is reachable; stays calm (0 twitching) when army is 100% full.
 */
export function planSafeAutoSupplyTurn(state, truck, opts = {}) {
  const rearSupplyAuto = opts.rearSupplyAuto !== false;
  if (!state || !truck || !truck.alive) {
    return { skipZeroSec: true, stoppedByToggle: false, move: null, resupplyTargets: [], waitBehindCover: false };
  }
  if (!rearSupplyAuto) {
    return { skipZeroSec: true, stoppedByToggle: true, move: null, resupplyTargets: [], waitBehindCover: false };
  }
  const safeCandidates = computeSafeSupplyTruckReachable(state, truck, opts.directFireGrid || null);
  const passableCandidates = _computePassableTruckReachable(state, truck);
  return planCoreAutoSupplyTurn(state, truck, {
    rearSupplyAuto,
    resupplyRadius: AUTO_RESUPPLY_RADIUS,
    maxTargets: MAX_AUTO_RESUPPLY_TARGETS,
    safeCandidates,
    passableCandidates,
    isCoverTileFn: isCoverTerrain,
    isAdjBuildingFn: _isAdjacentToCapitalBuilding
  });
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
  const remPool = truck.supplyPool ?? truck.resupplyCharges;
  if (typeof remPool === 'number' && remPool <= 0) {
    return { ok: false };
  }

  const manhattan = Math.abs(truck.x - targetUnit.x) + Math.abs(truck.y - targetUnit.y);
  if (manhattan <= (GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2) && getUtilityAp(truck) >= (GAME_CONSTANTS.RESUPPLY_AP_COST || 1)) {
    const coreRes = UnitManager.resupplyUnit(state, truck, targetUnit);
    if (coreRes?.ok) return coreRes;
  }

  let ammoRestored = 0;
  let batteryRestored = 0;
  let hpRestored = 0;
  let unbogged = false;
  let woundedEvacuated = false;
  let supplyRestored = false;

  if (targetUnit.maxAmmo != null && targetUnit.maxAmmo > 0 && (targetUnit.ammo ?? targetUnit.maxAmmo) < targetUnit.maxAmmo) {
    ammoRestored = targetUnit.maxAmmo - (targetUnit.ammo ?? 0);
    targetUnit.ammo = targetUnit.maxAmmo;
  }
  if (targetUnit.maxBattery != null && targetUnit.maxBattery > 0 && (targetUnit.battery ?? targetUnit.maxBattery) < targetUnit.maxBattery) {
    batteryRestored = targetUnit.maxBattery - (targetUnit.battery ?? 0);
    targetUnit.battery = targetUnit.maxBattery;
  }
  // RC4.0: Smoke grenades are strictly 1 per battle (never refilled by supply trucks).
  if (targetUnit.status === 'immobilized') {
    targetUnit.status = targetUnit.inSupply ? 'combat_ready' : 'out_of_supply';
    delete targetUnit._recoverTurn;
    unbogged = true;
  }
  if (targetUnit.status === 'out_of_supply' || targetUnit.status === 'exhausted') {
    targetUnit.inSupply = true;
    targetUnit.outOfSupplyTurns = 0;
    targetUnit.status = 'combat_ready';
    supplyRestored = true;
  }
  if (targetUnit.hasWounded) {
    const evRes = UnitManager.evacuateWounded?.(state, targetUnit, 'supply_truck');
    if (evRes?.ok) woundedEvacuated = true;
  }
  // RC4.8: Autonomous Supply Truck repairs/heals ANY damaged friendly unit (up to 100% max HP)!
  if (targetUnit.maxHp > 0 && (targetUnit.hp || 0) < targetUnit.maxHp) {
    const repairAmt = Math.max(15, Math.round(targetUnit.maxHp * 0.25));
    const nextHp = Math.min(targetUnit.maxHp, (targetUnit.hp || 0) + repairAmt);
    hpRestored = Math.max(0, nextHp - (targetUnit.hp || 0));
    targetUnit.hp = nextHp;
  }
  const changed = Boolean(ammoRestored > 0 || batteryRestored > 0 || hpRestored > 0 || unbogged || woundedEvacuated || supplyRestored);
  if (!changed) return { ok: false, ammoRestored: 0, batteryRestored: 0, hpRestored: 0, unbogged: false, woundedEvacuated: false };

  spendCombatAp(truck, 1);
  truck.acted = true;
  if (typeof remPool === 'number') {
    const nextPool = Math.max(0, remPool - 1);
    truck.supplyPool = nextPool;
    truck.resupplyCharges = nextPool;
  }
  if (state.stats) {
    state.stats.resupplies = (state.stats.resupplies || 0) + 1;
  }
  return { ok: true, ammoRestored, batteryRestored, hpRestored, unbogged, woundedEvacuated };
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

/**
 * Step 7.1 Single-Line Action Prompt for the bottom-center Command Bar (`#cbar-action-prompt`),
 * giving new players an unmistakable immediate instruction directly in their eye-line.
 */
export function getUnitActionPromptKey(state, unit) {
  const mode = state?.activeActionMode || 'normal';
  if (mode === 'hq_satellite') return 'cbar.prompt.hq_satellite';
  if (mode === 'hq_artillery') return 'cbar.prompt.hq_artillery';
  if (mode === 'hq_missile') return 'cbar.prompt.hq_missile';
  if (mode === 'hq_resupply') return 'cbar.prompt.hq_resupply';
  if (!unit || !unit.alive) return null;
  switch (unit.typeId) {
    case 'rec':
    case 'uav':
    case 'sat':
      return (state?.turn || 1) === 1 ? 'cbar.prompt.recon_t1' : 'cbar.prompt.recon';
    case 'ass':
    case 'inf':
    case 'par':
      return 'cbar.prompt.assault';
    case 'mor':
    case 'mrl':
    case 'art':
      return 'cbar.prompt.mortar';
    case 'fpv':
    case 'fpv_fiber':
    case 'bmb':
    case 'aid':
      return 'cbar.prompt.fpv';
    case 'eng':
      return 'cbar.prompt.sappers';
    case 'tnk':
    case 'apc':
    case 'ifv':
    case 'atg':
    case 'tec':
      return 'cbar.prompt.armor';
    default:
      return 'cbar.prompt.support';
  }
}

/**
 * Step 7.1 Turn-1 Recon Waypoint Finder:
 * For an active Recon Drone (`rec` / `uav`) on Turn 1, returns the best reachable tile on or right
 * beside the nearest Fog of War edge ahead so a new player immediately sees where to fly first.
 */
export function findRecommendedReconTile(state, unit, moveTiles = null) {
  if (!state || state.over || state.activeTeam !== 'player' || (state.turn || 1) < 1) return null;
  if (!unit || !unit.alive || unit.team !== 'player') return null;
  if (unit.typeId !== 'rec' && unit.typeId !== 'uav') return null;
  if ((unit.ap || 0) < 1 || unit.moved || unit.acted) return null;

  const fog = state.fog?.player;
  if (!Array.isArray(fog) || !state.grid) return null;

  const candidates = Array.isArray(moveTiles) && moveTiles.length > 0
    ? moveTiles
    : (MapEngine.getReachableTiles(state, unit) || []);
  if (!candidates.length) return null;

  // Estimate enemy center of mass (or opposite side of map) so recon advances forward
  const W = state.width || 18;
  const H = state.height || 14;
  const enemies = getAliveUnits(state, 'enemy');
  let aimX = W * 0.5;
  let aimY = Math.max(1, Math.floor(H * 0.22));
  if (enemies.length > 0) {
    let sx = 0, sy = 0;
    for (let i = 0; i < enemies.length; i++) {
      sx += enemies[i].x;
      sy += enemies[i].y;
    }
    aimX = sx / enemies.length;
    aimY = sy / enemies.length;
  }

  const def = getUnitType(unit.typeId);
  // RC3 Fix: evaluate fog reveal strictly inside the real recon scanner radius (matching getReconRevealRadius),
  // never placing "ТОЧКА РАЗВЕДКИ" onto an already-revealed tile with revealCount === 0 (e.g. Turn 2 after Satellite)!
  let revealR = def?.reconRadius || GAME_CONSTANTS.RECON_REVEAL_RADIUS_FALLBACK || 4;
  if ((unit.traits || []).includes('uav_master')) revealR += 1;
  if (state?.weather === 'fog_wind' && def?.id !== 'sat') revealR = Math.max(2, revealR - 1);
  let best = null;
  let bestScore = -1e9;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!c || !isInBounds(state, c.x, c.y)) continue;
    if (c.x === unit.x && c.y === unit.y) continue;
    const isFogTile = fog[c.y]?.[c.x] === 1;
    let adjFog = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = c.x + dx, ny = c.y + dy;
      if (isInBounds(state, nx, ny) && fog[ny]?.[nx] === 1) {
        adjFog = true;
        break;
      }
    }
    // Count fog tiles revealed within actual recon radius around candidate
    let revealCount = 0;
    for (let gy = Math.max(0, c.y - revealR); gy <= Math.min(H - 1, c.y + revealR); gy++) {
      for (let gx = Math.max(0, c.x - revealR); gx <= Math.min(W - 1, c.x + revealR); gx++) {
        if (Math.abs(gx - c.x) + Math.abs(gy - c.y) <= revealR && fog[gy]?.[gx] === 1) {
          revealCount++;
        }
      }
    }
    if (revealCount <= 0) continue;

    // Prefer a tile right on the nearest fog frontier (in fog or adjacent to fog) along forward axis
    const dFromUnit = Math.hypot(c.x - unit.x, c.y - unit.y);
    const dToAim = Math.hypot(c.x - aimX, c.y - aimY);
    const frontierBonus = isFogTile ? 28 : (adjFog ? 22 : 0);
    // Slight preference for mid-flight edge (3..5 tiles forward) rather than deep suicide corner
    const idealDistPenalty = Math.abs(dFromUnit - 3.6) * 3.5;
    const score = revealCount * 2.2 + frontierBonus - dToAim * 2.4 - idealDistPenalty;
    if (score > bestScore) {
      bestScore = score;
      best = { x: c.x, y: c.y, revealCount, revealsFogCount: revealCount, revealRadius: revealR, isFogTile };
    }
  }
  return best;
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
      return 0; // Step 6.3: Recon UAVs open the turn first (clean perimeter contour, 0 building x-ray!)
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
      return 4;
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
    // Within Sappers, EW & Supply tier, put Sappers (eng) -> EW/RER -> Supply Truck
    if (rankA === 4 && a.typeId !== b.typeId) {
      const sub = (id) => (id === 'eng' ? 0 : (id === 'ew' || id === 'rer_station') ? 1 : id === 'supply_truck' ? 2 : 3);
      if (sub(a.typeId) !== sub(b.typeId)) return sub(a.typeId) - sub(b.typeId);
    }
    return (a.uid || 0) - (b.uid || 0);
  });
}

/**
 * Pick the initial squad to auto-select at Turn 1 / start of every Player Turn (Step 6.3):
 * Opens with live active Recon UAV (`rec` / `uav` / `sat`) so recon sweeps the sector first
 * (clean perimeter contour, 0 solid grid, 0 building x-ray), then falls straight into the
 * first combat-ready assault/ground vanguard if Recon UAV is dead or already idle.
 */
export function pickFirstTurnSquad(state, readyUnits = null) {
  const pool = Array.isArray(readyUnits)
    ? readyUnits.filter((u) => u && u.alive && (u.ap || 0) >= 1)
    : getAliveUnits(state, 'player').filter((u) => {
        const def = getUnitType(u.typeId);
        return def && !def.staticObj && u.embarkedInId == null && (u.ap || 0) >= 1;
      });
  if (!pool.length) return null;

  const isReconType = (tId) => tId === 'rec' || tId === 'uav' || tId === 'sat';
  const reconReady = hasUnspottedEnemies(state)
    ? pool.filter((u) => isReconType(u.typeId) && !u.acted && (u.battery == null || u.battery > 0))
    : [];
  if (reconReady.length > 0) {
    return sortSquadsByTacticalPriority(reconReady)[0] || reconReady[0];
  }

  const groundStrike = pool.filter((u) => !isReconType(u.typeId));
  const vanguardCombat = groundStrike.filter((u) => u.typeId !== 'ew' && u.typeId !== 'rer_station' && u.typeId !== 'supply_truck');
  const candidates = vanguardCombat.length > 0 ? vanguardCombat : (groundStrike.length > 0 ? groundStrike : pool);
  const sorted = sortSquadsByTacticalPriority(candidates);

  if (state && groundStrike.length > 0) {
    const fog = state.fog?.player;
    const visEnemies = getAliveUnits(state, 'enemy').filter((e) => {
      if (!e || !e.alive || e.embarkedInId != null) return false;
      return visibleToPlayer(state,e);
    });
    if (visEnemies.length > 0) {
      const inContact = sorted.filter((u) => {
        const def = getUnitType(u.typeId);
        if (!def) return false;
        const hasFireTarget =
          !u.acted &&
          getUtilityAp(u) >= GAME_CONSTANTS.ATTACK_AP_COST &&
          (CombatSystem.getValidAttackTargets(state, u) || []).length > 0;
        if (hasFireTarget && getSquadTurnPriorityRank(u.typeId) <= 3) return true;
        return visEnemies.some((e) => Math.abs(e.x - u.x) + Math.abs(e.y - u.y) <= 5) && getSquadTurnPriorityRank(u.typeId) <= 2;
      });
      if (inContact.length > 0) return inContact[0];
    }
  }

  // On Turn 1 start of Bakhmut (3-echelon front), highlight Stormtrooper #2 on the central avenue (Card #2 in strip)
  if (state && state.scenarioId === 'bakhmut' && (state.turn || 1) === 1) {
    const freshAss = sorted.filter((u) => u.typeId === 'ass' && isSquadFreshFullAp(u));
    if (freshAss.length >= 2) {
      const midX = (state.width || 18) * 0.5;
      let bestCentral = freshAss[0];
      let bestDx = Math.abs(bestCentral.x - midX);
      for (let i = 1; i < freshAss.length; i++) {
        const dx = Math.abs(freshAss[i].x - midX);
        if (dx < bestDx) {
          bestDx = dx;
          bestCentral = freshAss[i];
        }
      }
      return bestCentral;
    }
  }

  return sorted[0] || null;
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
export function buildFogDistMap(state, team = 'player') {
  const fog = state?.fog?.[team];
  const H = state?.height || fog?.length || 14;
  const W = state?.width || (fog?.[0]?.length || 18);
  const size = W * H;
  const dist = new Int16Array(size);
  dist.fill(-1);
  if (!fog || !fog.length) return dist;
  const qx = new Int16Array(size);
  const qy = new Int16Array(size);
  let head = 0;
  let tail = 0;
  for (let y = 0; y < H; y++) {
    const row = fog[y];
    if (!row) continue;
    for (let x = 0; x < W; x++) {
      if (row[x] !== 0) {
        const idx = y * W + x;
        dist[idx] = 0;
        qx[tail] = x;
        qy[tail] = y;
        tail++;
      }
    }
  }
  if (tail === 0) return dist; // no fog anywhere -> -1 means Infinity
  while (head < tail) {
    const cx = qx[head];
    const cy = qy[head];
    head++;
    const nd = dist[cy * W + cx] + 1;
    if (cx > 0) { const i = cy * W + (cx - 1); if (dist[i] === -1) { dist[i] = nd; qx[tail] = cx - 1; qy[tail] = cy; tail++; } }
    if (cx + 1 < W) { const i = cy * W + (cx + 1); if (dist[i] === -1) { dist[i] = nd; qx[tail] = cx + 1; qy[tail] = cy; tail++; } }
    if (cy > 0) { const i = (cy - 1) * W + cx; if (dist[i] === -1) { dist[i] = nd; qx[tail] = cx; qy[tail] = cy - 1; tail++; } }
    if (cy + 1 < H) { const i = (cy + 1) * W + cx; if (dist[i] === -1) { dist[i] = nd; qx[tail] = cx; qy[tail] = cy + 1; tail++; } }
  }
  return dist;
}

export function distanceToNearestFog(state, tx, ty, team = 'player', fogDistMap = null) {
  if (fogDistMap) {
    const W = state?.width || 18;
    const d = fogDistMap[ty * W + tx];
    return d == null || d < 0 ? Infinity : d;
  }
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

  // RC4.12: Mortars (`mor`/`mortar`) are NEVER artificially blocked from moving onto any passable tile!
  // Only return a non-blocking `warning` when stepping into enemy close-contact range (<= 2 tiles).
  if (unit && (unit.typeId === 'mor' || unit.typeId === 'mortar')) {
    let contactWarn = false;
    if (state && unit.team === 'player') {
      const fog = state.fog?.player;
      const enemies = getAliveUnits(state, 'enemy');
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e || !e.alive || e.embarkedInId != null) continue;
        const vis = visibleToPlayer(state,e);
        if (!vis) continue;
        if (Math.abs(tx - e.x) + Math.abs(ty - e.y) <= 2) {
          contactWarn = true;
          break;
        }
      }
    }
    return { forbidden: false, reason: null, warning: contactWarn ? 'contact_zone' : null, fogDist: Infinity, aheadBy: 0 };
  }

  if (!smartHqAuto || altOverride || !state || !unit || !isSecondEchelonUnit(unit)) {
    return { forbidden: false, reason: null, warning: null, fogDist: Infinity, aheadBy: 0 };
  }

  const axis = opts.axis || computeFrontlineAxis(state, unit.team || 'player');
  const tileProj = axis.project(tx, ty);
  const fogDist = distanceToNearestFog(state, tx, ty, unit.team || 'player', opts.fogDistMap || null);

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
        // Drones / UAVs: unrestricted tactical mobility; dismounted FPV crews also highlight enterable cover!
        if ((unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber') && isCoverTerrain(tile)) {
          tier = 'emerald_cover';
          emeraldCoverTiles.push({ x: m.x, y: m.y });
        } else {
          tier = 'normal';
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

    const moveCost = Number.isFinite(m.cost) ? m.cost : 1;
    const apAfter = Math.max(0, Number(((unit.ap || 0) - moveCost).toFixed(2)));
    const fireApCost = uDef?.attackApCost ?? GAME_CONSTANTS.ATTACK_AP_COST ?? 2;
    const hasFired = Boolean(unit.acted || unit.attacked);
    const canStillFireNow = Boolean(
      !hasFired &&
      (uDef?.damage || 0) > 0 &&
      (uDef?.range || 0) > 0 &&
      (unit.ammo == null || unit.ammo > 0) &&
      (unit.battery == null || unit.battery > 0)
    );
    const canFireAfterMove = canStillFireNow && getUtilityAp(unit) >= fireApCost - 1e-6;
    const isSprintNoFire = false;
    const postSalvoCalm = Boolean(
      isFireSupportCrew(unit) &&
      hasFired &&
      unit.typeId !== 'fpv' &&
      unit.typeId !== 'fpv_fiber' &&
      tier !== 'forbidden'
    );
    if (postSalvoCalm) {
      tier = 'post_salvo_calm';
    }
    const canMineAfterMove = Boolean(
      canLayMineUnit &&
      tier !== 'forbidden' &&
      getUtilityAp(unit) >= mineApCost - 1e-6 &&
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
      canFireAfterMove,
      isSprintNoFire,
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
    if (!u || u.typeId === 'supply_truck' || u.autoMode || shouldSkipSupplyTruckInQueue(state, u)) continue;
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

  // Foot / UAV crew clicking a passable `building` or climbable `urban_block` barricade (src/core/ permits entry at 2-3 AP)
  if ((tile.type === 'building' || tile.type === 'urban_block') && terrain?.footPassable && !chassis?.isVehicle) {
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
    const moveBudget = MapEngine.getRemainingMoveApBudget(unit);
    if (pathRes.reachable && pathRes.cost > moveBudget + 1e-6) {
      const need = Math.ceil(pathRes.cost);
      const left = Math.floor(moveBudget);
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
/**
 * Step 9: Deterministic, read-only Hold Position `[Q]` recovery forecast for ANY selected squad.
 * Guarantees the button and tooltip ALWAYS tell the player whether pressing `[Q]` heals HP
 * (e.g. `(+12 HP)`) or grants `0 HP` and the exact reason (`нет снабжения`, `потрачены ОД`, `нет грузовика тыла`, etc.).
 */
export function describeHoldRecoveryForecast(unit, state, preview = null) {
  const rec = preview || previewIdleRecovery(unit, state);
  if (rec?.eligible && (rec.healAmount || 0) > 0) {
    if (rec.kind === 'field_dressing') {
      const p = {
        hp: rec.healAmount,
        left: rec.fieldDressingsLeft ?? 0,
        max: rec.maxFieldDressings ?? 2
      };
      return {
        isPositive: true,
        healAmount: rec.healAmount,
        shortKey: 'recovery.preview_dressing_charges',
        shortParams: p,
        tooltipKey: 'recovery.preview_dressing_charges',
        tooltipParams: p
      };
    }
    return {
      isPositive: true,
      healAmount: rec.healAmount,
      shortKey: 'recovery.preview_repair',
      shortParams: { hp: rec.healAmount },
      tooltipKey: 'recovery.preview_repair',
      tooltipParams: { hp: rec.healAmount }
    };
  }
  if (rec?.eligible && rec.kind === 'clear_suppression') {
    return {
      isPositive: true,
      healAmount: 0,
      shortKey: 'recovery.preview_unsuppress',
      shortParams: {},
      tooltipKey: 'recovery.preview_unsuppress',
      tooltipParams: {}
    };
  }

  const reason = rec?.reason || null;
  const fullHp = unit && (unit.hp || 0) >= (unit.maxHp || 1);
  let key = fullHp ? 'recovery.preview_none_full_hp' : 'recovery.preview_none_unsupported';
  if (reason === 'acted') key = 'recovery.preview_none_acted';
  else if (reason === 'out_of_supply') key = 'recovery.preview_none_no_supply';
  else if (reason === 'no_truck') key = 'recovery.preview_none_no_truck';
  else if (reason === 'no_cover') key = 'recovery.preview_none_no_cover';
  else if (reason === 'enemy_adjacent') key = 'recovery.preview_none_enemy_adjacent';
  else if (reason === 'at_cap') key = fullHp ? 'recovery.preview_none_full_hp' : 'recovery.preview_none_at_cap';
  else if (reason === 'no_medkits') key = 'recovery.preview_none_no_medkits';
  else if (reason === 'suppressed') key = 'recovery.preview_none_suppressed';
  else if (unit && (unit.moved || unit.acted || unit.attacked || unit.didActionThisTurn)) {
    key = 'recovery.preview_none_acted';
  } else if (unit && unit.inSupply === false) {
    key = 'recovery.preview_none_no_supply';
  }

  return {
    isPositive: false,
    healAmount: 0,
    shortKey: key,
    shortParams: {},
    tooltipKey: key,
    tooltipParams: {}
  };
}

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
  const curAp = getUtilityAp(unit);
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

  // 0. Unified Entrench [G] ("Окопаться") for ground units, or Hold [G] ("Ожидание") for air drones (AP > 0)
  if (rawAp > 0) {
    const isAirDrone = Boolean(
      def.chassis === 'air_low' ||
      def.chassis === 'air_high' ||
      unit.typeId === 'rec' ||
      unit.typeId === 'uav' ||
      unit.typeId === 'fpv' ||
      unit.typeId === 'fpv_fiber' ||
      unit.typeId === 'bmb' ||
      unit.typeId === 'aid'
    );
    const idlePreview = previewIdleRecovery(unit, state);
    const forecast = describeHoldRecoveryForecast(unit, state, idlePreview);
    const isFullHpSub = forecast.shortKey === 'recovery.preview_none_full_hp';
    const droneHoldReason = isAirDrone
      ? (forecast.shortKey === 'recovery.preview_none_acted' ? forecast.shortKey : null)
      : (isFullHpSub ? 'recovery.preview_none_full_hp' : forecast.shortKey);
    const droneHoldTooltip = isAirDrone
      ? (forecast.shortKey === 'recovery.preview_none_acted' ? forecast.tooltipKey : 'recovery.drone_hold_sub')
      : forecast.tooltipKey;
    const unitTile = getTile(state, unit.x, unit.y);
    const inStaticCover = Boolean(
      !isAirDrone &&
      (unitTile?.type === 'building' ||
        unitTile?.type === 'ruins' ||
        unitTile?.type === 'bunker' ||
        unitTile?.type === 'trench')
    );
    const canEntrenchDefense = Boolean(
      !isAirDrone &&
      def &&
      !def.staticObj &&
      unit.typeId !== 'supply_truck' &&
      def.chassis !== 'naval'
    );
    const holdLabelKey = !canEntrenchDefense
      ? ((isHeld || unit.entrenched) ? 'cbar.drone_hold_done' : 'cbar.drone_hold')
      : (inStaticCover ? 'cbar.in_cover_end_turn' : ((isHeld || unit.entrenched) ? 'cbar.hold_done' : 'cbar.hold_position'));
    specs.push({
      id: 'hold_position',
      labelKey: holdLabelKey,
      apCost: 0,
      allAp: false,
      isHoldBtn: true,
      hotkeyBadge: 'G',
      disabled: false,
      shortfall: null,
      reasonKey: droneHoldReason,
      reasonParams: droneHoldReason ? forecast.shortParams : null,
      tooltipKey: droneHoldTooltip,
      tooltipParams: forecast.tooltipParams,
      isRecoveryHint: forecast.isPositive,
      recoveryForecast: forecast,
      cls: (isHeld || unit.entrenched) ? 'cbar-btn-hold cbar-btn-hold-done' : 'cbar-btn-hold',
      active: isHeld || Boolean(unit.entrenched)
    });
  }

  // 0a. RC4.0: Separate "В засаду" (ambush_wait) button removed — unified into single "Оборона [G]" (`hold_position`) button!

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

  // 0c. Explicit Fire / Aim Order Button (`fire_mode`) for all combat units:
  // Visually disabled whenever unit already fired (`acted`), lacks AP (`ap < fireApCost`), or has 0 ammo!
  if ((def.damage || 0) > 0 && (def.range || 0) > 0) {
    const fireApCost = GAME_CONSTANTS.ATTACK_AP_COST || 2;
    const outOfAmmo = unit.ammo != null && unit.ammo <= 0;
    const outOfBattery = unit.battery != null && unit.battery <= 0;
    const lackAp = getUtilityAp(unit) < fireApCost - 1e-6;
    const alreadyFired = Boolean(unit.acted);
    const fireDisabled = alreadyFired || lackAp || outOfAmmo || outOfBattery;
    let fireReasonKey = null;
    let fireReasonParams = null;
    if (alreadyFired) {
      fireReasonKey = 'target.blocked_acted';
    } else if (lackAp) {
      fireReasonKey = 'target.blocked_ap';
      fireReasonParams = { need: fireApCost };
    } else if (outOfAmmo) {
      fireReasonKey = 'target.blocked_ammo';
    } else if (outOfBattery) {
      fireReasonKey = 'fail.no_battery';
    }
    const isFpvLaunch = unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber';
    const fireActionId = isFpvLaunch ? 'fpv_launch' : 'fire_mode';
    specs.push({
      id: fireActionId,
      labelKey: 'cbar.fire',
      apCost: fireApCost,
      allAp: false,
      hotkeyBadge: 'A',
      disabled: fireDisabled,
      shortfall: null,
      reasonKey: fireReasonKey,
      reasonParams: fireReasonParams,
      cls: 'cbar-btn-fire',
      active: state.activeActionMode === fireActionId
    });
  }

  const isInfantryOrSapper = ['eng', 'inf', 'ass', 'par', 'atg'].includes(unit.typeId);

  // Step 5: Contextual Bandage (ONLY when bleeding) & Stabilize (ONLY when adjacent ally is critically wounded) — 0 idle HUD clutter!
  if (unit.bleeding && !unit.critWounded) {
    const hasApB = getUtilityAp(unit) >= 1;
    specs.push({
      id: 'field_bandage',
      labelKey: 'cbar.field_bandage',
      apCost: 1,
      allAp: false,
      hotkeyBadge: 'H',
      disabled: !UnitManager.canUseMedkit(unit),
      shortfall: !hasApB ? { need: 1, left: curAp } : null,
      cls: 'cbar-btn-bandage',
      active: false
    });
  }
  const hasAdjCritAlly = Boolean(
    isInfantryOrSapper &&
    !unit.critWounded &&
    (state.units || []).some((a) => a && a.alive && a.critWounded && a.team === unit.team && a.uid !== unit.uid && Math.abs(a.x - unit.x) + Math.abs(a.y - unit.y) === 1)
  );
  if (hasAdjCritAlly) {
    const hasApSt = getUtilityAp(unit) >= 1;
    specs.push({
      id: 'field_stabilize',
      labelKey: 'cbar.field_stabilize',
      apCost: 1,
      allAp: false,
      hotkeyBadge: 'H',
      disabled: !hasApSt,
      shortfall: !hasApSt ? { need: 1, left: curAp } : null,
      cls: 'cbar-btn-stabilize',
      active: state.activeActionMode === 'field_stabilize'
    });
  }

  // Step 5: Field Engineering (Sandbags & AP Mines — shown in tactical overview bar or on sapper `eng`; also accessible via [B]/[M] hotkeys!)
  const showFieldEngBtns = Boolean(!uiState?.squadCamActive || unit.typeId === 'eng');
  if (showFieldEngBtns && isInfantryOrSapper && (unit.sandbagCharges || 0) > 0 && !unit.critWounded) {
    const hasApSb = getUtilityAp(unit) >= 1 - 1e-6 && !unit.acted;
    specs.push({
      id: 'engineer_sandbag',
      labelKey: 'cbar.field_sandbag',
      apCost: 1,
      allAp: false,
      hotkeyBadge: 'B',
      disabled: !hasApSb,
      shortfall: !hasApSb ? { need: 1, left: curAp } : null,
      cls: 'cbar-btn-sandbag',
      active: state.activeActionMode === 'engineer_sandbag'
    });
  }
  if (showFieldEngBtns && isInfantryOrSapper && (unit.apMineCharges || 0) > 0 && !unit.critWounded) {
    const hasApAm = getUtilityAp(unit) >= 1 - 1e-6 && !unit.acted;
    specs.push({
      id: 'engineer_ap_mine',
      labelKey: 'cbar.field_ap_mine',
      apCost: 1,
      allAp: false,
      hotkeyBadge: 'M',
      disabled: !hasApAm,
      shortfall: !hasApAm ? { need: 1, left: curAp } : null,
      cls: 'cbar-btn-ap-mine',
      active: state.activeActionMode === 'engineer_ap_mine'
    });
  }

  // 1. Lay Mine (eng) — exact core AP cost: GAME_CONSTANTS.LAY_MINE_AP_COST (2 AP, 1 with sapper_expert)
  if (ab.includes('lay_mine')) {
    const cost = engCost(GAME_CONSTANTS.LAY_MINE_AP_COST || 2);
    const hasAp = getUtilityAp(unit) >= cost - 1e-6;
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

  // 2. Separate engineer_trench removed in RC3.4 (unified into single Entrench [G] button)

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
    const hasAp = getUtilityAp(unit) >= cost - 1e-6;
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
    const hasAp = getUtilityAp(unit) >= cost - 1e-6;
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

  // 4b. Smoke Screen (`smoke`) for Mortar (`mor`), Infantry (`inf`), and Assault (`ass`) — strict 1/battle limit (`1/1` -> `0/1`)
  if (unit.typeId === 'mor' || unit.typeId === 'inf' || unit.typeId === 'ass') {
    const smCost = GAME_CONSTANTS.SMOKE_AP_COST || 1;
    const smCd = Math.max(0, unit.smokeCooldown || 0);
    const maxSm = Math.max(1, Number(unit.maxSmokeCharges ?? def.smokeCharges ?? 1));
    const curSm = Math.max(0, Math.min(maxSm, Number(unit.smokeCharges ?? maxSm)));
    const hasCharges = curSm > 0;
    const hasAp = getUtilityAp(unit) >= smCost - 1e-6;
    const disabled = !hasAp || unit.acted || smCd > 0 || !hasCharges;
    specs.push({
      id: 'smoke',
      labelKey: 'cbar.smoke_charges',
      labelParams: { left: curSm, max: maxSm },
      apCost: smCost,
      allAp: false,
      hotkeyBadge: 'S',
      disabled,
      shortfall: (!hasAp && hasCharges) ? { need: smCost, left: curAp } : null,
      reasonKey: !hasCharges ? 'cbar.smoke_spent' : (smCd > 0 ? 'cbar.smoke_cd' : (unit.acted ? 'cbar.already_acted' : null)),
      reasonParams: smCd > 0 ? { n: smCd } : null,
      tooltipKey: 'cbar.smoke_tooltip',
      tooltipParams: {},
      cls: 'cbar-btn-smoke',
      active: state.activeActionMode === 'smoke'
    });
  }

  // 5. Legacy "Муштра" (drill_entrench) button removed in RC3.4 — unified into single Entrench [G] action!

  return specs;
}

/**
 * STRICT Auto-Switch Eligibility Guard (Playtest-10 Fix):
 * Automatic timer switch to the next squad is permitted ONLY when the current squad has
 * truly exhausted ALL possible actions (`canMove === false && canAttack === false && canUseAnyAbility === false && hasRemainingStep === false`),
 * every action camera (`ReelShotCam / FPV / StoryMoveCam`) has finished, AND the player's cursor
 * is NOT hovering over `#center-ability-bar` or over a visible enemy tile!
 */
/**
 * Unified Step 2.2 check: returns true if `unit` still has any meaningful action left this turn.
 * A unit is considered exhausted (`false`) when:
 *   - it cannot fire (`acted` || `ap < fireApCost` || 0 ammo || 0 battery || unarmed), AND
 *   - it cannot use a meaningful special ability (smoke / supply / recon / EW / engineer / unload), AND
 *   - either `ap <= 1` OR it has 0 reachable move tiles.
 */
/**
 * Returns true if a Recon UAV (`rec` / `uav`) has fulfilled its Round 1 duty this turn:
 * either it already moved once (`unit.moved`), acted, OR it is already loitering in sensor
 * range illuminating at least one visible enemy squad.
 */
export function isReconDroneDoneForPrimary(state, unit) {
  if (!state || !unit || !unit.alive) return false;
  if (unit.typeId !== 'rec' && unit.typeId !== 'uav') return false;
  if (unit.moved || unit.acted || unit.attacked) return true;
  if (!hasUnspottedEnemies(state)) return true;
  const def = getUnitType(unit.typeId);
  const visR = Math.max(4, def?.vision || 5);
  const fog = state.fog?.player;
  const enemies = getAliveUnits(state, 'enemy');
  for (let i = 0; i < enemies.length; i++) {
    const en = enemies[i];
    if (!en || !en.alive || en.embarkedInId != null) continue;
    if (Math.abs(en.x - unit.x) + Math.abs(en.y - unit.y) <= visR) {
      const visible = visibleToPlayer(state,en);
      if (visible) return true;
    }
  }
  return false;
}

/**
 * Round 1 Queue (`isPrimaryReady`):
 * - Smoke (`smoke`) does NOT hold units in Round 1 (remains manually usable via click).
 * - Any squad that already fired (`acted || attacked`) immediately exits Round 1 (falls into Round 2 Cleanup if AP remains).
 * - Recon UAV (`rec` / `uav`) exits Round 1 after its 1st move this turn or if already spotting an enemy.
 * - Otherwise stays in Round 1 if it can fire at a valid target, use a non-smoke special ability, or has `ap >= 2` & moves.
 */
export function isPrimaryReady(unit, state, uiState = {}) {
  if (!state || state.over || state.activeTeam !== 'player') return false;
  if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  const heldSet = uiState?.heldUnitIds;
  if (
    (heldSet instanceof Set && heldSet.has(unit.uid)) ||
    (Array.isArray(heldSet) && heldSet.includes(unit.uid))
  ) {
    return false;
  }
  const conveyorEnabled = uiState?.tactState?.enabled !== false;
  if (shouldSkipSupplyTruckInQueue(state, unit, { conveyorEnabled })) return false;

  const rawAp = unit.ap || 0;
  if (rawAp < 1 - 1e-6) return false;
  if (!hasMeaningfulActions(state, unit, uiState)) return false;

  // Recon drone exits Round 1 after first move or while already illuminating an enemy
  if ((unit.typeId === 'rec' || unit.typeId === 'uav') && isReconDroneDoneForPrimary(state, unit)) {
    return false;
  }

  // Any squad that already fired cannot fire again -> immediately exits Round 1 into Round 2 (Cleanup) if AP remains!
  const hasFired = Boolean(unit.acted || unit.attacked);
  if (hasFired) {
    if (Array.isArray(unit.cargoIds) && unit.cargoIds.length > 0 && getUtilityAp(unit) >= 1) return true;
    return false;
  }

  const fireApCost = def.attackApCost ?? GAME_CONSTANTS.ATTACK_AP_COST ?? 2;
  const hasAmmo = unit.maxAmmo == null || (unit.ammo || 0) > 0;
  const hasBattery = unit.maxBattery == null || (unit.battery || 0) > 0;
  const canFireNow = Boolean(
    getUtilityAp(unit) >= fireApCost - 1e-6 &&
    hasAmmo &&
    hasBattery &&
    (def.damage || 0) > 0 &&
    (def.range || 0) > 0
  );
  if (canFireNow) {
    const targets = CombatSystem.getValidAttackTargets(state, unit) || [];
    if (targets.length > 0) return true;
  }

  // Non-smoke meaningful special abilities (EW, recon/sigint, supply, cargo unload, engineer)
  const ab = def.abilities || [];
  if (ab.includes('jam_drones') && !unit.ewActive && getUtilityAp(unit) >= GAME_CONSTANTS.EW_AP_COST && hasBattery) {
    return true;
  }
  if (
    (ab.includes('recon_drone') || ab.includes('global_recon') || ab.includes('sigint_scan')) &&
    getUtilityAp(unit) >= (GAME_CONSTANTS.RECON_AP_COST || 1) &&
    hasBattery
  ) {
    return true;
  }
  if (unit.typeId === 'supply_truck' && (unit.supplyPool ?? unit.resupplyCharges ?? 0) > 0 && getUtilityAp(unit) >= GAME_CONSTANTS.RESUPPLY_AP_COST) {
    return true;
  }
  if (Array.isArray(unit.cargoIds) && unit.cargoIds.length > 0 && getUtilityAp(unit) >= 1) {
    return true;
  }
  if (
    ab.includes('lay_mine') ||
    ab.includes('clear_mine') ||
    ab.includes('build_trench') ||
    ab.includes('build_bunker') ||
    ab.includes('repair_unit')
  ) {
    const barSpecs = buildCenterAbilityBarSpecs(state, unit, {
      ...uiState,
      tactState: { enabled: false }
    });
    const hasEngineerSpec = barSpecs.some(
      (sp) =>
        !sp.disabled &&
        !sp.isHoldBtn &&
        !sp.isStatusOnly &&
        sp.id !== 'fire_mode' &&
        sp.id !== 'fpv_launch' &&
        sp.id !== 'drill_entrench'
    );
    if (hasEngineerSpec) return true;
  }

  // Meaningful movement in Round 1:
  // FPV strike drones (`fpv`, `fpv_fiber`) with remaining AP >= 1 & reachable reposition tiles stay in auto-switch cycle;
  // other squads remain in Round 1 while AP >= 2 & reachable tiles exist.
  const minMovePrimaryAp = (unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber') ? 1 : 2;
  if (getAvailableMoveAp(unit) < minMovePrimaryAp - 1e-6) return false;
  const moves = MapEngine.getReachableTiles(state, unit) || [];
  return moves.length > 0;
}

/**
 * Round 2 Queue (`isCleanupReady` — manual "Доводка / Cleanup" via Tab or direct map click):
 * Not in Round 1 (`!isPrimaryReady`), still has `ap > 0` AND `hasMeaningfulActions(state, unit) === true`
 * (e.g., a real 1-AP step, shot, smoke, medkit/field-dressing, truck repair/resupply, or ambush).
 * Dead-end units with `1 AP` and `hasMeaningfulActions === false` are automatically excluded!
 */
/**
 * Step 6.3 Round-2 Vehicle Guard:
 * Returns `true` when a ground vehicle (`tnk`, `apc`, `ifv`, `tec`, etc.) has only `1 AP` left,
 * has NO valid shot, NO smoke screen, NO repair/unload action, AND every reachable 1-AP step tile
 * lies under visible enemy direct fire — so Tab / Round 2 auto-skips it without forcing the player
 * to manually press Hold (`Q`) on an APC sitting under enemy guns!
 */
export function isVehicle1ApTrappedUnderFire(state, unit) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return false;
  if (unit.typeId === 'supply_truck') return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  const chassis = CHASSIS[def.chassis];
  if (!chassis?.isVehicle) return false;

  const rawAp = unit.ap || 0;
  if (rawAp < 1 - 1e-6 || rawAp >= 2 - 1e-6) return false;

  const hasFired = Boolean(unit.acted || unit.attacked);
  const fireApCost = def.attackApCost ?? GAME_CONSTANTS.ATTACK_AP_COST ?? 2;
  const hasAmmo = unit.maxAmmo == null || (unit.ammo || 0) > 0;
  const hasBattery = unit.maxBattery == null || (unit.battery || 0) > 0;
  if (!hasFired && getUtilityAp(unit) >= fireApCost - 1e-6 && hasAmmo && hasBattery && (def.damage || 0) > 0 && (def.range || 0) > 0) {
    const targets = CombatSystem.getValidAttackTargets(state, unit) || [];
    if (targets.length > 0) return false;
  }

  // Smoke available?
  const ab = def.abilities || [];
  if (
    !hasFired &&
    (ab.includes('smoke') || unit.typeId === 'apc' || unit.typeId === 'tnk' || unit.typeId === 'ifv') &&
    (unit.smokeCharges || 0) > 0 &&
    (unit.smokeCooldown || 0) <= 0 &&
    getUtilityAp(unit) >= (GAME_CONSTANTS.SMOKE_AP_COST || 1) - 1e-6
  ) {
    return false;
  }

  // Idle/field repair or cargo unload available?
  const idlePrev = previewIdleRecovery(unit, state);
  if (idlePrev?.eligible) return false;
  if (Array.isArray(unit.cargoIds) && unit.cargoIds.length > 0) return false;
  if (ab.includes('jam_drones') && !unit.ewActive && hasBattery) return false;

  const moves = MapEngine.getReachableTiles(state, unit) || [];
  if (moves.length === 0) return false; // 0-move dead-end is already handled by hasMeaningfulActions

  const team = unit.team || 'player';
  for (let i = 0; i < moves.length; i++) {
    if (!isTileUnderVisibleEnemyDirectFire(state, moves[i].x, moves[i].y, team)) {
      return false; // At least one safe 1-AP step exists!
    }
  }
  return true;
}

export function isReconDrone1ApDoneInRound2(unit) {
  if (!unit || !unit.alive) return false;
  if (unit.typeId !== 'rec' && unit.typeId !== 'uav') return false;
  const rawAp = unit.ap || 0;
  if (rawAp > 1 + 1e-6) return false;
  const spentAny = Boolean(
    unit.moved ||
    unit.acted ||
    unit.attacked ||
    (unit.maxAp != null && rawAp < unit.maxAp - 1e-6)
  );
  return spentAny;
}

export function isCleanupReady(unit, state, uiState = {}) {
  if (!state || state.over || state.activeTeam !== 'player') return false;
  if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  const heldSet = uiState?.heldUnitIds;
  if (
    (heldSet instanceof Set && heldSet.has(unit.uid)) ||
    (Array.isArray(heldSet) && heldSet.includes(unit.uid))
  ) {
    return false;
  }
  const conveyorEnabled = uiState?.tactState?.enabled !== false;
  if (shouldSkipSupplyTruckInQueue(state, unit, { conveyorEnabled })) return false;

  // Step 7.2: Recon Drone (`rec` / `uav`) NEVER enters Round 2 Cleanup at ANY remaining AP (1..4 AP).
  // The commander can still click it manually at any time, but auto-queue/Tab never loops back to it.
  if (unit.typeId === 'rec' || unit.typeId === 'uav') return false;

  const rawAp = unit.ap || 0;
  if (rawAp <= 0) return false;
  if (isPrimaryReady(unit, state, uiState)) return false;
  if (isVehicle1ApTrappedUnderFire(state, unit)) return false;
  return hasMeaningfulActions(state, unit, uiState);
}

/**
 * Pure UI check for Step 4 dead-end `1 AP` auto-closing:
 * Supports both `(state, unit, uiState)` and `(unit, state, uiState)` signatures.
 * Returns `true` iff `unit` has at least one real tactical action remaining this turn:
 *   1) >= 1 reachable move tile (excluding 1-AP vehicles whose every step is under visible enemy direct fire), OR
 *   2) >= 1 valid attack target with sufficient AP/ammo/battery, OR
 *   3) >= 1 usable active skill / consumable (infantry field dressing with `fieldDressingsLeft > 0` & `hp < maxHp`,
 *      smoke screen, truck resupply/repair, EW dome, recon/SIGINT scan, cargo unload, ambush deferral, or engineer skill).
 */
export function hasMeaningfulActions(arg1, arg2, uiState = {}) {
  const isFirstState = Boolean(arg1 && Array.isArray(arg1.grid));
  const state = isFirstState ? arg1 : arg2;
  const unit = isFirstState ? arg2 : arg1;

  if (!state || state.over || state.activeTeam !== 'player') return false;
  if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return false;
  return !uiState?.heldUnitIds?.has?.(unit.uid) && CombatSystem.hasAnyAvailableAction(state, unit);
}

/**
 * Single source of truth for real combat action AP cost per weapon slot (`mg`, `grenade`, `rpg`)
 * for the active unit. Shared 1:1 across HUD badges, slot selection, attack/breach checks, and denial toasts.
 */
export function getWeaponActionApCost(state, unit, weaponMode = 'mg') {
  return getWeaponApCost(unit, weaponMode);
}

export function canUnitUseWeaponSlot(state, unit, weaponMode = 'mg') {
  const cost = getWeaponActionApCost(state, unit, weaponMode);
  if (!unit || !unit.alive || unit.critWounded) {
    return { ok: false, cost, reason: 'unavailable', left: 0 };
  }
  const ap = getUtilityAp(unit);
  const left = Math.max(0, Math.floor(ap + 1e-6));
  if (unit.acted || unit.attacked) {
    return { ok: false, cost, reason: 'already_acted', left };
  }
  if (ap < cost - 1e-6) {
    return { ok: false, cost, reason: 'no_ap', left };
  }
  if (weaponMode === 'grenade') {
    if (unit.maxGrenadeAmmo != null && (unit.grenadeAmmo ?? 0) <= 0) {
      return { ok: false, cost, reason: 'no_ammo', left };
    }
  } else if (weaponMode === 'rpg') {
    if (unit.maxRpgAmmo != null && (unit.rpgAmmo ?? 0) <= 0) {
      return { ok: false, cost, reason: 'no_ammo', left };
    }
  } else if (unit.ammo != null && unit.ammo <= 0) {
    return { ok: false, cost, reason: 'no_ammo', left };
  }
  if (unit.maxBattery != null && unit.maxBattery > 0 && (unit.battery ?? 0) <= 0) {
    return { ok: false, cost, reason: 'no_battery', left };
  }
  return { ok: true, cost, reason: null, left };
}

/**
 * Unified attack-denial reason with strict priority (shared by hover callouts AND click error toast):
 *   1. already_acted -> 2. no_ap -> 3. no_ammo -> 4. too_close -> 5. out_of_range -> 6. no_los -> 7. ew_blocked
 */
export function getAttackDenialReason(state, attacker, tx, ty, preview = null, weaponMode = 'mg') {
  const aDef = attacker ? getUnitType(attacker.typeId) : null;
  const wpnOpts = attacker?.typeId === 'ass' ? { weaponMode } : null;
  const rangeInfo = attacker && state ? CombatSystem.getEffectiveAttackRange(state, attacker, wpnOpts) : null;
  const minR = rangeInfo?.minRange ?? aDef?.minRange ?? 1;
  const maxR = rangeInfo?.maxRange ?? aDef?.range ?? 1;
  const fireApCost = getWeaponActionApCost(state, attacker, weaponMode);
  const dist = attacker ? Math.abs((attacker.x || 0) - tx) + Math.abs((attacker.y || 0) - ty) : 0;
  const rk = String(preview?.reasonKey || '');
  const jammed = Boolean(preview?.jammed && aDef?.controlLink === 'radio');

  if (attacker?.acted || attacker?.attacked || rk === 'fail.already_acted') {
    return {
      reason: 'already_acted',
      reasonParams: {},
      titleKey: 'click.already_acted_t',
      adviceKey: 'click.already_acted_a'
    };
  }
  if ((getUtilityAp(attacker)) < fireApCost - 1e-6 || rk === 'fail.no_ap') {
    return {
      reason: 'no_ap',
      reasonParams: { need: fireApCost, left: Math.max(0, Math.floor(getUtilityAp(attacker))) },
      titleKey: 'click.no_ap_fire_t',
      adviceKey: 'click.no_ap_fire_a'
    };
  }
  if ((attacker?.maxAmmo > 0 && (attacker?.ammo || 0) <= 0) || rk === 'fail.no_ammo') {
    return {
      reason: 'no_ammo',
      reasonParams: {},
      titleKey: 'click.no_ammo_t',
      adviceKey: 'click.no_ammo_a'
    };
  }
  if ((attacker?.maxBattery > 0 && (attacker?.battery || 0) <= 0) || rk === 'fail.no_battery') {
    return {
      reason: 'no_battery',
      reasonParams: {},
      titleKey: 'target.blocked_battery',
      adviceKey: 'click.no_ammo_a'
    };
  }
  if (preview?.blockedReason === 'needs_spot' || rk === 'fail.needs_spot') {
    return {
      reason: 'needs_spot',
      reasonParams: {},
      titleKey: 'fail.needs_spot',
      adviceKey: 'cbar.prompt.hq_satellite'
    };
  }
  if (preview?.blockedReason === 'ew_jammed' || rk === 'fail.ew_jammed') {
    return {
      reason: 'ew_jammed',
      reasonParams: {},
      titleKey: 'fail.ew_jammed',
      adviceKey: 'combat.jammed_warning'
    };
  }
  if (dist < minR || rk === 'fail.too_close' || rk.includes('min_range')) {
    return {
      reason: 'too_close',
      reasonParams: { min: minR },
      titleKey: 'click.too_close_t',
      adviceKey: 'click.too_close_a'
    };
  }
  if (dist > maxR || rk === 'fail.too_far' || rk.includes('range')) {
    return {
      reason: 'out_of_range',
      reasonParams: { max: maxR, need: Math.max(1, dist - maxR) },
      titleKey: 'click.out_of_range_t',
      adviceKey: 'click.out_of_range_a'
    };
  }
  const bypassesLos = Boolean(
    CombatSystem.unitBypassesLos?.(aDef) ||
    attacker?.typeId === 'fpv' ||
    attacker?.typeId === 'fpv_fiber' ||
    aDef?.category === 'drone' ||
    aDef?.abilities?.includes('drone') ||
    aDef?.abilities?.includes('indirect')
  );
  if (!bypassesLos && (rk === 'fail.no_los' || rk.includes('los') || rk.includes('line_of_sight'))) {
    const blocker = state && attacker ? (MapEngine.findLosBlocker?.(state, attacker.x, attacker.y, tx, ty) || null) : null;
    return {
      reason: 'no_los',
      reasonParams: {},
      blocker,
      blockerKind: blocker?.kind || 'building',
      titleKey: 'click.no_los_t',
      adviceKey: 'click.no_los_a'
    };
  }
  if (jammed || rk.includes('jam') || rk.includes('ew')) {
    return {
      reason: 'ew_blocked',
      reasonParams: {},
      titleKey: 'click.ew_warn_t',
      adviceKey: 'click.ew_warn_a'
    };
  }
  if (bypassesLos) {
    return {
      reason: 'out_of_range',
      reasonParams: { max: maxR, need: Math.max(1, dist - maxR) },
      titleKey: 'click.out_of_range_t',
      adviceKey: 'click.out_of_range_a'
    };
  }
  const fallbackBlocker = state && attacker ? (MapEngine.findLosBlocker?.(state, attacker.x, attacker.y, tx, ty) || null) : null;
  return {
    reason: 'no_los',
    reasonParams: {},
    blocker: fallbackBlocker,
    blockerKind: fallbackBlocker?.kind || 'building',
    titleKey: 'click.no_los_t',
    adviceKey: 'click.no_los_a'
  };
}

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

  const meaningful = isPrimaryReady(unit, state, uiState);
  const rawAp = unit.ap || 0;
  const movesAll = MapEngine.getReachableTiles(state, unit, { includePath: false });
  const hasRemainingStep = movesAll.length > 0;
  const canMove = movesAll.length > 0;
  let canAttack = false;
  if (!unit.acted && getUtilityAp(unit) >= (GAME_CONSTANTS.ATTACK_AP_COST || 2)) {
    const targets = CombatSystem.getValidAttackTargets(state, unit) || [];
    canAttack = targets.length > 0;
  }

  const isReconUnit = unit.typeId === 'rec' || unit.typeId === 'uav';
  const canReconAct = Boolean(
    isReconUnit &&
    !unit.acted &&
    getUtilityAp(unit) >= (GAME_CONSTANTS.RECON_AP_COST || 1) - 1e-6 &&
    (unit.battery == null || unit.battery > 0) &&
    (unit.ammo == null || unit.ammo > 0)
  );
  const hasAvailableActions = hasMeaningfulActions(state,unit,uiState);

  // RC4.2 Strict AP > 0 Focus Retention:
  // Auto-switch to the next squad triggers ONLY when `ap === 0` OR no actionable move/attack/recon remains!
  // If Recon Drone still has AP > 0 after flying or scanning (e.g. 2/4 AP), focus strictly stays on it.
  const isGroundCombatSquad = !isDroneUnit(unit) && unit.typeId !== 'supply_truck';
  const hasFired = Boolean(unit.acted || unit.attacked);
  const trapped1ApVeh = isVehicle1ApTrappedUnderFire(state, unit);
  const keepHonest1ApFocus = Boolean(
    isGroundCombatSquad && hasAvailableActions &&
    rawAp >= 1 - 1e-6 &&
    !trapped1ApVeh &&
    (uiState?.afterMove === true || !hasFired) &&
    (movesAll.length > 0 || (!unit.entrenched && !hasFired))
  );
  const keepApActionsFocus = Boolean(
    rawAp > 1e-6 &&
    hasAvailableActions &&
    !trapped1ApVeh
  );
  // RC4.4 Strict Recon Drone AP > 0 Focus Retention:
  // After moving or scanning (1 AP), while Recon Drone still has ap > 0, NEVER auto-switch away!
  // When ap === 0, focus releases cleanly to the next squad.
  const keepReconApFocus = Boolean(isReconUnit && hasAvailableActions);

  // Auto-switch ONLY when AP is exhausted (`rawAp <= 0`) OR no available actions remain (or trapped 1-AP vehicle)!
  const canAutoSwitch =
    !base.actionCamBusy &&
    !meaningful &&
    !keepHonest1ApFocus &&
    !keepApActionsFocus &&
    !keepReconApFocus;

  return {
    canAutoSwitch,
    canMove,
    canAttack,
    canUseAnyAbility: Boolean(canReconAct || (meaningful && !canMove && !canAttack)),
    hasRemainingStep,
    keepHonest1ApFocus,
    keepApActionsFocus,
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
        ewStatus: null,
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
  const weaponMode = attacker.typeId === 'ass' ? (opts?.weaponMode || 'mg') : 'mg';
  const wpnOpts = attacker.typeId === 'ass' ? { weaponMode } : null;
  const validList = CombatSystem.getValidAttackTargets(state, attacker, wpnOpts) || [];
  const validSet = new Set(validList.map((tg) => `${tg.x},${tg.y}`));
  const seenCoords = new Set();

  const resolveEwStatus = (tx, ty, preview) => {
    if (attacker.typeId === 'fpv' || attacker.typeId === 'fpv_fiber' || aDef.controlLink === 'radio') {
      const ewVis = CombatSystem.isTileInEnemyEwDome?.(state, 'player', tx, ty, { visibleOnly: true });
      if (ewVis?.inDome || preview?.ewPierce || (preview?.ewJamChance || 0) > 0 || preview?.jammed) {
        return (attacker.typeId === 'fpv_fiber' || aDef.controlLink === 'fiber_optic' || aDef.abilities?.includes('ew_immune'))
          ? 'pierce'
          : 'jam_risk';
      }
    }
    return null;
  };

  for (const e of visibleEnemies) {
    seenCoords.add(`${e.x},${e.y}`);
    const preview = CombatSystem.previewAttack(state, attacker, e.x, e.y, wpnOpts);
    const inValid = validSet.has(`${e.x},${e.y}`);
    const ewStatus = resolveEwStatus(e.x, e.y, preview);

    if (preview && preview.valid && inValid) {
      let expDmg = Math.round(preview.expectedDamage || aDef.damage || 20);
      if (bonusFn) {
        expDmg += Math.max(0, Math.round(bonusFn(expDmg) || 0));
        if (attacker.typeId === 'mor') {
          const eDef = getUnitType(e.typeId);
          if (eDef && !eDef.staticObj) {
            if (eDef.id === 'tnk' || (eDef.armor || 0) >= 2) {
              expDmg = Math.min(Math.min(11, GAME_CONSTANTS.MORTAR_VS_TANK_MAX_DMG || 11), expDmg);
            } else if (eDef.id === 'apc' || eDef.id === 'ifv' || eDef.armor === 1) {
              expDmg = Math.min(GAME_CONSTANTS.MORTAR_VS_APC_MAX_DMG || 25, expDmg);
            }
          }
        }
      }
      // Single source of truth: read `coverPct` directly from CombatSystem.previewAttack!
      const coverPct = Math.round(
        preview.coverPct != null
          ? preview.coverPct
          : (preview.coverReduction || preview.coverBonus || 0) * 100
      );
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
        predictedDmg: expDmg,
        expectedHpAfter: Math.max(0, (e.hp || 0) - expDmg),
        minDamage: Math.round((preview.minDamage ?? expDmg * 0.85)),
        maxDamage: Math.round((preview.maxDamage ?? expDmg * 1.15)),
        hitChance,
        coverPct,
        isLethal: Boolean(preview.isLethal || expDmg >= (e.hp || 1)),
        hitArc: preview.hitArc || null,
        flankHit: Boolean(preview.flankHit),
        rearHit: Boolean(preview.rearHit),
        jammed: Boolean(preview.jammed),
        ewPierce: Boolean(preview.ewPierce || ewStatus === 'pierce'),
        ewJamChance: preview.ewJamChance || (ewStatus === 'jam_risk' ? 0.85 : 0),
        ewStatus,
        penetration: preview.penetration || null,
        crossfire: preview.crossfire || null,
        reason: null,
        reasonParams: {}
      });
    } else {
      const denial = getAttackDenialReason(state, attacker, e.x, e.y, preview, weaponMode);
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
        jammed: denial.reason === 'ew_blocked',
        ewStatus,
        reason: denial.reason,
        reasonParams: denial.reasonParams,
        blocker: denial.blocker || null,
        blockerKind: denial.blockerKind || null
      });
    }
  }

  if (attacker && attacker.maxBattery != null && attacker.maxBattery > 0 && (attacker.battery ?? 0) <= 0) {
    blocked.push({
      uid: attacker.uid,
      x: attacker.x,
      y: attacker.y,
      typeId: attacker.typeId,
      available: false,
      expectedDamage: 0,
      minDamage: 0,
      maxDamage: 0,
      hitChance: 0,
      coverPct: 0,
      isLethal: false,
      jammed: false,
      ewStatus: 'clear',
      reason: 'no_battery',
      reasonParams: {},
      blocker: null,
      blockerKind: null
    });
  }

  // Also include active counter-battery signatures (`cbSignatures`) if reachable by selected artillery/drone!
  const cbList = Array.isArray(state.cbSignatures) ? state.cbSignatures : [];
  const curTurnCb = state.turn || 1;
  for (const cs of cbList) {
    if (!cs || cs.team === 'player' || curTurnCb > (cs.expiresTurn ?? curTurnCb)) continue;
    const ck = `${cs.x},${cs.y}`;
    if (seenCoords.has(ck) || !validSet.has(ck)) continue;
    const preview = CombatSystem.previewAttack(state, attacker, cs.x, cs.y);
    if (!preview || !preview.valid) continue;
    seenCoords.add(ck);
    let expDmg = Math.round(preview.expectedDamage || aDef.damage || 20);
    if (bonusFn) expDmg += Math.max(0, Math.round(bonusFn(expDmg) || 0));
    const ewStatus = resolveEwStatus(cs.x, cs.y, preview);
    available.push({
      uid: cs.unitId ?? -1,
      x: cs.x,
      y: cs.y,
      typeId: cs.typeId || 'mrl',
      available: true,
      isCbSignature: true,
      expectedDamage: expDmg,
      minDamage: Math.round(preview.minDamage ?? expDmg * 0.85),
      maxDamage: Math.round(preview.maxDamage ?? expDmg * 1.15),
      hitChance: Math.round(preview.hitChance != null ? (preview.hitChance <= 1 ? preview.hitChance * 100 : preview.hitChance) : 85),
      coverPct: Math.round(preview.coverPct ?? 0),
      isLethal: Boolean(preview.isLethal),
      jammed: Boolean(preview.jammed),
      ewPierce: Boolean(preview.ewPierce || ewStatus === 'pierce'),
      ewJamChance: preview.ewJamChance || (ewStatus === 'jam_risk' ? 0.85 : 0),
      ewStatus,
      reason: null,
      reasonParams: {}
    });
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
// A HUD query must not set detectedByPlayer on simulation zones. During a
// synced strike the last powered dome remains visible until projectile contact.
export function radioLinkBlocked(state, unit, ui, x = unit.x, y = unit.y) {
  if (unit.typeId !== 'fpv' || unit.fiberOptic || unit.ewImmune) return false;
  const inside = z => Math.min(Math.abs(z.x-unit.x)+Math.abs(z.y-unit.y),
    Math.abs(z.x-x)+Math.abs(z.y-y)) <= Math.max(1, z.radius || 4);
  for (const z of state.ewZones || []) {
    if (z.team === unit.team || z.active === false || z.turnsLeft <= 0 || !inside(z)) continue;
    const owner = state.units.find(u => u.uid === (z.unitUid ?? z.unitId));
    if (!owner || owner.alive) return true;
  }
  if (ui?.visualHpOverrides?.size) {
    for (const h of ui.visualHpOverrides.values()) {
      if (h.holdPreImpact && h.ewZone && h.ewZone.team !== unit.team && inside(h.ewZone)) return true;
    }
  }
  return false;
}

export function computeAttackRangeGrid(state, unit, fromPos = null, opts = null) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || state.over) return null;
  if (fromPos && (unit.acted || unit.attacked)) return null;
  const def = getUnitType(unit.typeId);
  if (!def) return null;

  const isCombat = (def.damage || 0) > 0 && (def.range || 0) > 0;
  if (!isCombat) return null;

  const wpnOpts = (unit.typeId === 'ass' && opts?.weaponMode) ? { weaponMode: opts.weaponMode } : null;
  const rangeInfo = CombatSystem.getEffectiveAttackRange(state, unit, wpnOpts) || {};
  const minRange = Math.max(1, rangeInfo.minRange ?? def.minRange ?? 1);
  const maxRange = Math.min(12, rangeInfo.maxRange ?? def.range ?? 0);
  if (maxRange <= 0) return null;

  const ox = fromPos && Number.isFinite(fromPos.x) ? fromPos.x : unit.x;
  const oy = fromPos && Number.isFinite(fromPos.y) ? fromPos.y : unit.y;
  const isPreview = Boolean(fromPos && (ox !== unit.x || oy !== unit.y));
  const radio = unit.typeId === 'fpv' && (isPreview ? { ...unit, x: ox, y: oy } : unit);
  if (radio && radioLinkBlocked(state, radio, opts?.ui)) return null;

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
      if (radio && radioLinkBlocked(state, radio, opts?.ui, gx, gy)) continue;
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
    CombatSystem.unitBypassesLos?.(def) ||
    unit.typeId === 'fpv' ||
    unit.typeId === 'fpv_fiber' ||
    def.category === 'artillery' ||
    def.category === 'drone' ||
    def.category === 'strike' ||
    unit.typeId === 'mor' ||
    unit.typeId === 'mrl' ||
    def.abilities?.includes('drone') ||
    def.abilities?.includes('indirect') ||
    def.indirect
  );
  const fog = state.fog?.player;
  const visibleEnemies = getAliveUnits(state, 'enemy').filter((en) => {
    if (!en || !en.alive) return false;
    const isFogged = fog?.[en.y]?.[en.x] === 1;
    return Boolean(en.spotted || (!isFogged && en.concealedFor?.player !== true));
  });

  const reqCombatAp = getWeaponActionApCost(state, unit, wpnOpts?.weaponMode || 'mg');
  const hasCombatAp = getUtilityAp(unit) >= reqCombatAp - 1e-6;
  const hasAmmo = wpnOpts?.weaponMode === 'rpg'
    ? (unit.maxRpgAmmo == null || (unit.rpgAmmo ?? 0) > 0)
    : wpnOpts?.weaponMode === 'grenade'
      ? (unit.maxGrenadeAmmo == null || (unit.grenadeAmmo ?? 0) > 0)
      : (unit.maxAmmo == null || (unit.ammo || 0) > 0);
  const reachableEnemies = [];
  if (hasAmmo && hasCombatAp) {
    for (const en of visibleEnemies) {
      const d = Math.abs(en.x - ox) + Math.abs(en.y - oy);
      if (d < minRange || d > maxRange) continue;
      if (!isIndirect && !MapEngine.hasLos(state, ox, oy, en.x, en.y)) continue;
      // Check visible enemy EW dome status for FPV / FPV-Fiber pre-click badges (`⚠ 85% СРЫВ` vs `100% ПРОБОЙ`)
      let ewStatus = null;
      if (unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber' || def.controlLink === 'radio') {
        const ewVis = CombatSystem.isTileInEnemyEwDome?.(state, unit.team || 'player', en.x, en.y, { visibleOnly: true });
        if (ewVis?.inDome) {
          ewStatus = (unit.typeId === 'fpv_fiber' || def.controlLink === 'fiber_optic' || def.abilities?.includes('ew_immune'))
            ? 'pierce'
            : 'jam_risk';
        }
      }
      reachableEnemies.push({
        uid: en.uid,
        x: en.x,
        y: en.y,
        typeId: en.typeId,
        dist: d,
        ewStatus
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

/**
 * Post-explosion camera hold duration for Auto-Battle strikes:
 *   - 1x: 780 ms (strictly inside 740..850 ms) for standard ordnance;
 *         960 ms (strictly inside 850..1100 ms) for FPV / strike drones
 *   - 2x: scaled by 1/2
 *   - 4x: scaled by 1/4 (minimum 260 ms)
 */
export function computeAutoBattlePostStrikeHoldMs(rawSpeed = 1, isFpv = false) {
  if (isFpv) return computeFpvPostStrikeHoldMs(rawSpeed);
  const spd = Math.max(0.5, Math.min(4, Number(rawSpeed) || 1));
  return Math.max(260, Math.round(780 / spd));
}

/**
 * Visible 3D flight duration for Strike FPV / БПЛА (`fpv`, `fpv_fiber`) across manual combat,
 * Spectator Auto-Battle, and Enemy AI Turn:
 *   - 1x (default): 1460..1620 ms (1.46..1.62 s — readable arc & terminal dive through cutaway corridor)
 *   - 2x / 4x:      scaled faster ONLY when user explicitly selects > 1x speed
 *   - 0.5x:         detailed slow-study flight
 */
export function computeFpvStrikeFlightMs(tileDist = 6, rawSpeed = 1) {
  const dist = Math.max(1, Number(tileDist) || 6);
  const baseMs = Math.round(Math.max(1460, Math.min(1620, 1450 + dist * 11)));
  const spd = Number(rawSpeed) || 1;
  if (spd > 1.05) {
    return Math.max(420, Math.round(baseMs / Math.min(4, spd)));
  }
  if (spd > 0 && spd < 0.95) {
    return Math.min(2200, Math.round(baseMs / Math.max(0.5, spd)));
  }
  return baseMs;
}

/**
 * Post-contact readability hold for FPV / БПЛА strikes (~0.85..1.10 s at 1x).
 */
export function computeFpvPostStrikeHoldMs(rawSpeed = 1) {
  const spd = Number(rawSpeed) || 1;
  if (spd > 1.05) {
    return Math.max(300, Math.round(960 / Math.min(4, spd)));
  }
  return 960;
}

/**
 * Visible 3D high-angle ballistic flight duration for 82-mm Mortar (`mor`, `МН-1`, `МН-2`):
 *   - 1x (default): 640..770 ms (~0.64..0.77 s — full steep parabola from tube mouth over rooftops to target)
 *   - 2x:           365..430 ms (~22..26 frames at 60 Hz, strictly >= 18 frames)
 *   - 4x:           325..355 ms (~20..22 frames at 60 Hz, strictly >= 18 frames)
 *   - 0.5x:         930..1115 ms
 */
export function computeMortarStrikeFlightMs(tileDist = 6, rawSpeed = 1) {
  const dist = Math.max(1, Number(tileDist) || 6);
  const baseMs = Math.round(Math.max(640, Math.min(770, 625 + dist * 14)));
  const spd = Number(rawSpeed) || 1;
  if (spd >= 3.5) {
    return Math.max(325, Math.round(baseMs * 0.46));
  }
  if (spd >= 1.8) {
    return Math.max(365, Math.round(baseMs * 0.56));
  }
  if (spd > 0 && spd < 0.85) {
    return Math.min(1200, Math.round(baseMs * 1.45));
  }
  return baseMs;
}

/**
 * Corridor camera framing for 82-mm Mortar (`mor`) indirect strikes so the firing baseplate puff,
 * the soaring high-angle ballistic parabola over 5-story rooftops, and the contact explosion + `-ОЗ`
 * toast all stay clearly visible inside the 1920x1080 viewport.
 */
export function planMortarCorridorCameraFrame(state, fromX, fromY, toX, toY, opts = {}) {
  const minDist = Math.max(19.5, Number(opts.minDist) || 21.6);
  const maxDist = Math.min(32.0, Number(opts.maxDist) || 30.8);
  const tx = Number(toX);
  const ty = Number(toY);
  const shooterVisible = Boolean(
    Number.isFinite(fromX) &&
    Number.isFinite(fromY) &&
    opts.shooterVisible !== false
  );
  const sx = shooterVisible ? Number(fromX) : tx;
  const sy = shooterVisible ? Number(fromY) : ty;
  const halfDx = Math.abs(tx - sx) * 0.5;
  const halfDy = Math.abs(ty - sy) * 0.5;
  const tileDist = Math.hypot(tx - sx, ty - sy);
  const rawFocusX = sx * 0.40 + tx * 0.60;
  const rawFocusY = sy * 0.42 + ty * 0.58;
  const neededDist = Math.max(23.8, halfDy * 2.0 * 3.35 + 4.4, halfDx * 2.0 * 2.95 + 4.2);
  const dist = Math.max(minDist, Math.min(maxDist, neededDist));
  const maxOffX = dist * 0.145;
  const maxOffY = dist * 0.185;
  const focusGx = Math.max(tx - maxOffX, Math.min(tx + maxOffX, rawFocusX));
  const focusGy = Math.max(ty - maxOffY, Math.min(ty + maxOffY, rawFocusY));
  return {
    focusGx,
    focusGy,
    targetGx: tx,
    targetGy: ty,
    shooterGx: sx,
    shooterGy: sy,
    dist,
    screenUpBias: 0.028,
    mortarFlightMs: computeMortarStrikeFlightMs(tileDist, opts.speed),
    postExplosionHoldMs: computeAutoBattlePostStrikeHoldMs(opts.speed, false)
  };
}

/**
 * Pure cinematic filter for Auto-Battle / Auto-Turn orders:
 * Returns true ONLY when an order performs a real visible combat/tactical action
 * (movement to a new cell, swap, attack/fire/grenade/mortar/FPV, smoke screen,
 * recon/satellite/HQ strike, or healing/resupply).
 * Returns false for passive turn-ending holds (`defend` / `ОБОРОНА`, 0-tile stay, passive EW toggle).
 */
export function isActiveAutoBattleCameraOrder(state, order) {
  if (!state || !order) return false;
  const t = order.type;
  if (
    t === 'defend' ||
    t === 'hold' ||
    t === 'wait' ||
    t === 'skip' ||
    t === 'pass' ||
    t === 'end_turn' ||
    t === 'entrench'
  ) {
    return false;
  }
  if (t === 'satellite' || t === 'hq' || t === 'attack' || t === 'fire' || t === 'swap' || t === 'resupply') {
    return true;
  }
  const units = Array.isArray(state.units) ? state.units : [];
  const u = order.unitId != null ? units.find((x) => x && x.uid === order.unitId) || null : null;
  if (t === 'move') {
    const fx = Number.isFinite(order.fromX) ? Math.round(order.fromX) : (u ? u.x : null);
    const fy = Number.isFinite(order.fromY) ? Math.round(order.fromY) : (u ? u.y : null);
    const tx = Number.isFinite(order.toX) ? Math.round(order.toX) : fx;
    const ty = Number.isFinite(order.toY) ? Math.round(order.toY) : fy;
    if (fx != null && fy != null && tx != null && ty != null && tx === fx && ty === fy) {
      if (!Array.isArray(order.path) || order.path.length < 2) return false;
      const last = order.path[order.path.length - 1];
      if (!last || (Math.round(last.x) === fx && Math.round(last.y) === fy)) return false;
    }
    return true;
  }
  if (t === 'ability' || t === 'smoke' || t === 'recon' || t === 'medkit' || t === 'heal') {
    const ab = t === 'ability' ? order.ability : t;
    return ab === 'smoke' || ab === 'recon' || ab === 'medkit' || ab === 'heal' || ab === 'resupply';
  }
  return false;
}

/**
 * Calm readable minimum dwell duration on an active SquadCam focus before cutting to a different squad:
 *   - 0.5x: 1250 ms
 *   - 1x:    900 ms (>= 0.85 s requirement)
 *   - 2x:    580 ms (>= 0.55 s requirement, > 0.50 s flash floor)
 *   - 4x:    520 ms (> 0.50 s flash floor)
 */
export function computeAutoBattleSquadCamMinDwellMs(rawSpeed = 1) {
  const spd = Number(rawSpeed) || 1;
  if (Math.abs(spd - 0.5) < 0.05) return 1250;
  if (spd >= 3.5) return 520;
  if (spd >= 1.8) return 580;
  return 900;
}

/**
 * Smooth camera framing plan for `operator -> target` FPV / БПЛА strike corridor
 * so both the cutaway approach arc and terminal dive cell stay inside the central viewport.
 */
export function planFpvCorridorCameraFrame(state, fromX, fromY, toX, toY, opts = {}) {
  const minDist = Math.max(19.5, Number(opts.minDist) || 21.6);
  const maxDist = Math.min(32.0, Number(opts.maxDist) || 30.8);
  const tx = Number(toX);
  const ty = Number(toY);
  const shooterVisible = Boolean(
    Number.isFinite(fromX) &&
    Number.isFinite(fromY) &&
    opts.shooterVisible !== false
  );
  const sx = shooterVisible ? Number(fromX) : tx;
  const sy = shooterVisible ? Number(fromY) : ty;
  const halfDx = Math.abs(tx - sx) * 0.5;
  const halfDy = Math.abs(ty - sy) * 0.5;
  // Bias 62% toward target so terminal dive, explosion, and [-ОЗ] toast sit near screen center
  // while keeping the climb & mid-flight cutaway corridor inside the frustum (>= 90% frames visible).
  const rawFocusX = sx * 0.38 + tx * 0.62;
  const rawFocusY = sy * 0.38 + ty * 0.62;
  const neededDist = Math.max(22.6, halfDy * 2.0 * 3.85 + 3.8, halfDx * 2.0 * 3.30 + 3.8);
  const dist = Math.max(minDist, Math.min(maxDist, neededDist));
  const maxOffX = dist * 0.118;
  const maxOffY = dist * 0.098;
  const focusGx = Math.max(tx - maxOffX, Math.min(tx + maxOffX, rawFocusX));
  const focusGy = Math.max(ty - maxOffY, Math.min(ty + maxOffY, rawFocusY));
  return {
    focusGx,
    focusGy,
    targetGx: tx,
    targetGy: ty,
    shooterGx: sx,
    shooterGy: sy,
    dist,
    screenUpBias: 0.024,
    postExplosionHoldMs: computeFpvPostStrikeHoldMs(opts.speed)
  };
}

/**
 * Street-level SquadCam Auto-Battle Director (Prompt 4/5):
 * Computes the allied anchor squad, forward street/fire yaw, and optional temporary elevation peek
 * (ONLY for indirect mortar / FPV / HQ strikes over buildings, keeping street actions <= 21.5° pitch).
 */
export function planAutoBattleSquadCamPose(state, order, opts = {}) {
  if (!state || !order) return null;
  if (!isActiveAutoBattleCameraOrder(state, order)) return null;
  const units = Array.isArray(state.units) ? state.units : [];
  let focusUnit = order.unitId != null
    ? units.find((u) => u && u.alive && u.team === 'player' && u.uid === order.unitId && u.typeId !== 'hq_bunker') || null
    : null;

  const tx = Number.isFinite(order.toX) ? Number(order.toX) : null;
  const ty = Number.isFinite(order.toY) ? Number(order.toY) : null;

  if (!focusUnit) {
    // Off-map HQ support / satellite: observe from the alive mobile allied squad closest to target (or current SquadCam unit)
    const curU = opts.currentSquadCamUid != null
      ? units.find((u) => u && u.alive && u.team === 'player' && u.uid === opts.currentSquadCamUid && u.typeId !== 'hq_bunker') || null
      : null;
    if (tx != null && ty != null) {
      let best = curU;
      let bestD = curU ? Math.hypot(curU.x - tx, curU.y - ty) : Infinity;
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null || u.typeId === 'hq_bunker') continue;
        const d = Math.hypot(u.x - tx, u.y - ty);
        if (d + 1.5 < bestD) {
          bestD = d;
          best = u;
        }
      }
      focusUnit = best;
    } else {
      focusUnit = curU || units.find((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker') || null;
    }
  }
  if (!focusUnit) return null;

  let lookDx = 0;
  let lookDy = -1;
  const isStrike = order.type === 'attack' || order.type === 'fire' ||
    (order.type === 'hq' && order.supportId !== 'hq_satellite');

  if (isStrike && tx != null && ty != null && (tx !== focusUnit.x || ty !== focusUnit.y)) {
    lookDx = tx - focusUnit.x;
    lookDy = ty - focusUnit.y;
  } else if ((order.type === 'move' || order.type === 'swap') && Array.isArray(order.path) && order.path.length >= 2) {
    const p0 = order.path[0];
    const pLast = order.path[Math.min(2, order.path.length - 1)];
    if (p0 && pLast && (pLast.x !== p0.x || pLast.y !== p0.y)) {
      lookDx = pLast.x - p0.x;
      lookDy = pLast.y - p0.y;
    } else if (tx != null && ty != null && (tx !== focusUnit.x || ty !== focusUnit.y)) {
      lookDx = tx - focusUnit.x;
      lookDy = ty - focusUnit.y;
    }
  } else if (tx != null && ty != null && (tx !== focusUnit.x || ty !== focusUnit.y)) {
    lookDx = tx - focusUnit.x;
    lookDy = ty - focusUnit.y;
  } else {
    // Stationary defend / medkit / ability: look toward nearest spotted enemy (or North toward frontline, never South at rear fence!)
    let nearestEnemy = null;
    let bestEnDist = Infinity;
    for (let i = 0; i < units.length; i++) {
      const eu = units[i];
      if (!eu || !eu.alive || eu.team === 'player' || eu.embarkedInId != null) continue;
      if (!visibleToPlayer(state, eu)) continue;
      const d = Math.hypot(eu.x - focusUnit.x, eu.y - focusUnit.y);
      if (d < bestEnDist) {
        bestEnDist = d;
        nearestEnemy = eu;
      }
    }
    if (nearestEnemy && (nearestEnemy.x !== focusUnit.x || nearestEnemy.y !== focusUnit.y)) {
      lookDx = nearestEnemy.x - focusUnit.x;
      lookDy = nearestEnemy.y - focusUnit.y;
    } else {
      lookDx = 0;
      lookDy = -1;
    }
  }

  const desiredYaw = Math.atan2(-lookDy, lookDx);
  const tid = focusUnit.typeId;
  const isIndirectOrFpv = Boolean(
    isStrike && (
      order.type === 'hq' ||
      tid === 'fpv' ||
      tid === 'fpv_fiber' ||
      tid === 'mor' ||
      tid === 'mortar'
    )
  );
  const spd = Math.max(0.5, Math.min(4, Number(opts.speed) || 1));
  const tileDist = (tx != null && ty != null) ? Math.hypot(tx - focusUnit.x, ty - focusUnit.y) : 5;
  const liftDurationMs = isIndirectOrFpv
    ? ((tid === 'fpv' || tid === 'fpv_fiber')
        ? (computeFpvStrikeFlightMs(tileDist, spd) + Math.round(520 / Math.max(1, spd)))
        : Math.round(1150 / Math.max(1, spd)))
    : 0;

  return {
    unitId: focusUnit.uid,
    desiredYaw,
    isStrike,
    isMove: order.type === 'move' || order.type === 'swap',
    isIndirectOrFpv,
    liftMeters: isIndirectOrFpv ? 1.32 : 0,
    liftDurationMs,
    targetGx: tx,
    targetGy: ty
  };
}

/**
 * FoW-safe Enemy Turn SquadCam Observer selector (Prompt 4/5):
 * NEVER places SquadCam behind an enemy unit. Anchors on the attacked allied squad (or nearest observing
 * allied squad) and turns gaze toward the acting enemy ONLY if that enemy is legitimately visible under FoW.
 */
export function planEnemyTurnSquadCamObserver(state, act, currentSquadCamUid = null) {
  if (!state || !act) return null;
  if (
    act.type === 'defend' ||
    act.type === 'hold' ||
    act.type === 'wait' ||
    act.type === 'ew' ||
    act.type === 'entrench'
  ) {
    return null;
  }
  const units = Array.isArray(state.units) ? state.units : [];
  const tx = Number.isFinite(act.toX) ? Number(act.toX) : null;
  const ty = Number.isFinite(act.toY) ? Number(act.toY) : null;
  const fx = Number.isFinite(act.fromX) ? Number(act.fromX) : null;
  const fy = Number.isFinite(act.fromY) ? Number(act.fromY) : null;

  // 1. Prefer the directly attacked alive allied squad
  let directlyAttackedAlly = null;
  if ((act.type === 'fire' || act.type === 'attack' || act.type === 'hq') && tx != null && ty != null) {
    directlyAttackedAlly = units.find(
      (u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker' &&
        Math.round(u.x) === Math.round(tx) && Math.round(u.y) === Math.round(ty)
    ) || null;
  }
  let ally = directlyAttackedAlly;

  const curAlly = currentSquadCamUid != null
    ? units.find((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.uid === currentSquadCamUid && u.typeId !== 'hq_bunker') || null
    : null;

  // Keep SquadCam calmly anchored on the current alive allied squad during non-attack enemy maneuvers
  // instead of jumping across different allied observers every 0.3s!
  if (!ally && curAlly) {
    ally = curAlly;
  }

  const isIndoorTile = (u) => Boolean(state.grid?.[u.y]?.[u.x]?.buildingId);
  const refX = tx ?? fx;
  const refY = ty ?? fy;
  if (!ally && refX != null && refY != null) {
    if (curAlly && !isIndoorTile(curAlly) && Math.hypot(curAlly.x - refX, curAlly.y - refY) <= 5.5) {
      ally = curAlly;
    } else {
      let bestScore = Infinity;
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null || u.typeId === 'hq_bunker') continue;
        // Prefer open-street / courtyard observers over indoor partition rooms unless indoor squad is directly attacked
        const d = Math.hypot(u.x - refX, u.y - refY) + (isIndoorTile(u) ? 4.5 : 0);
        if (d < bestScore) {
          bestScore = d;
          ally = u;
        }
      }
    }
  }
  if (!ally) {
    ally = (curAlly && !isIndoorTile(curAlly) ? curAlly : null) ||
      units.find((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker' && !isIndoorTile(u)) ||
      curAlly ||
      units.find((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker') ||
      null;
  }
  if (!ally) return null;

  // 2. Strict FoW check on enemy actor before turning camera toward enemy position!
  const enemyUnit = act.unitId != null ? units.find((u) => u && u.uid === act.unitId) || null : null;
  const enemyGx = act.type === 'move' ? (tx ?? fx) : (fx ?? tx);
  const enemyGy = act.type === 'move' ? (ty ?? fy) : (fy ?? ty);
  const enemyVisible = Boolean(
    enemyGx != null &&
    enemyGy != null &&
    enemyUnit &&
    enemyUnit.team === 'enemy' &&
    visibleToPlayer(state, enemyUnit, enemyGx, enemyGy)
  );

  let desiredYaw = null;
  if (enemyVisible && (Math.round(enemyGx) !== ally.x || Math.round(enemyGy) !== ally.y)) {
    desiredYaw = Math.atan2(-(enemyGy - ally.y), enemyGx - ally.x);
  } else if (act.type === 'hq' && tx != null && ty != null && (Math.round(tx) !== ally.x || Math.round(ty) !== ally.y)) {
    desiredYaw = Math.atan2(-(ty - ally.y), tx - ally.x);
  } else {
    // Unspotted enemy action: keep honest gaze toward nearest spotted enemy (or North down the street toward frontline)
    let nearestVisEn = null;
    let bestVisD = Infinity;
    for (let i = 0; i < units.length; i++) {
      const eu = units[i];
      if (!eu || !eu.alive || eu.team !== 'enemy' || eu.embarkedInId != null) continue;
      if (!visibleToPlayer(state, eu)) continue;
      const d = Math.hypot(eu.x - ally.x, eu.y - ally.y);
      if (d < bestVisD) {
        bestVisD = d;
        nearestVisEn = eu;
      }
    }
    if (nearestVisEn && (nearestVisEn.x !== ally.x || nearestVisEn.y !== ally.y)) {
      desiredYaw = Math.atan2(-(nearestVisEn.y - ally.y), nearestVisEn.x - ally.x);
    } else {
      desiredYaw = Math.PI * 0.5;
    }
  }

  return {
    allyUnitId: ally.uid,
    desiredYaw,
    enemyVisible,
    isDirectTargetAlly: Boolean(directlyAttackedAlly)
  };
}

/**
 * Calm Auto-Battle Camera Framing Director:
 *   1. Skips camera glides on cold 1-tile rear shifts without fire contact (and stationary utility/defend orders).
 *   2. On any fire/strike order, frames the midpoint `(shooter, target)` with auto-selected zoom distance
 *      and safe target tether so BOTH the target AND its single `-ОЗ` damage toast sit cleanly inside
 *      the central screen window `x: [24%..76%], y: [24%..74%]` (well below `#hud6a-ai-bar`), holding
 *      `740..850 ms` after explosion (scaled at `2x / 4x`, min `260 ms`).
 */
export function planAutoBattleCameraFrame(state, order, opts = {}) {
  const postExplosionHoldMs = computeAutoBattlePostStrikeHoldMs(opts.speed);
  if (!state || !order) {
    return { skipCamera: true, isStrike: false, reason: 'empty', postExplosionHoldMs };
  }
  if (!isActiveAutoBattleCameraOrder(state, order)) {
    return {
      skipCamera: true,
      isPassiveOrder: true,
      isStrike: false,
      reason: 'passive_defend_hold',
      postExplosionHoldMs: 0
    };
  }
  if (order.type === 'satellite') {
    // The full-map order has no cursor. Frame the northern staging area on Bakhmut.
    const city = state.scenarioId === 'bakhmut';
    const focusGx = city ? Math.floor(state.width / 2) : order.targetX ?? order.toX ?? Math.floor(state.width / 2);
    const focusGy = city ? Math.floor(state.height / 4) : order.targetY ?? order.toY ?? Math.floor(state.height / 2);
    return { skipCamera: false, isStrike: false, reason: 'satellite_scan', focusGx, focusGy,
      panMs: 530, scanMs: 1160, postExplosionHoldMs: 650 };
  }

  const u = order.unitId != null
    ? (state.units || []).find((x) => x && x.uid === order.unitId)
    : null;
  const minDist = Math.max(19.5, Number(opts.minDist) || 21.6);
  const maxDist = Math.min(32.0, Number(opts.maxDist) || 30.8);
  const curDist = Number.isFinite(opts.curDist) ? opts.curDist : 22.4;
  const projectNorm = typeof opts.projectNorm === 'function' ? opts.projectNorm : null;
  const inCentralWindow = (gx, gy) => {
    if (!projectNorm || !Number.isFinite(gx) || !Number.isFinite(gy)) return false;
    const p = projectNorm(gx, gy);
    return Boolean(p && p.xn >= 0.25 && p.xn <= 0.75 && p.yn >= 0.27 && p.yn <= 0.73);
  };

  const isStrike = order.type === 'attack' || order.type === 'fire' ||
    (order.type === 'hq' && order.supportId !== 'hq_satellite');
  if (isStrike && Number.isFinite(order.toX) && Number.isFinite(order.toY)) {
    const tx = order.toX;
    const ty = order.toY;
    const fromX = Number.isFinite(order.fromX) ? order.fromX : u?.x;
    const fromY = Number.isFinite(order.fromY) ? order.fromY : u?.y;
    const shooterVisible = Boolean(
      Number.isFinite(fromX) &&
      Number.isFinite(fromY) &&
      (!u || u.team === 'player' || visibleToPlayer(state, u, fromX, fromY))
    );
    const isFpvOrder = Boolean(u && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
    if (isFpvOrder) {
      const fpvPlan = planFpvCorridorCameraFrame(state, fromX, fromY, tx, ty, {
        minDist,
        maxDist,
        shooterVisible,
        speed: opts.speed
      });
      return {
        skipCamera: false,
        isStrike: true,
        isFpvStrike: true,
        reason: 'fpv_corridor',
        ...fpvPlan
      };
    }
    const isMortarOrder = Boolean(u && (u.typeId === 'mor' || u.typeId === 'mortar'));
    if (isMortarOrder) {
      const morPlan = planMortarCorridorCameraFrame(state, fromX, fromY, tx, ty, {
        minDist,
        maxDist,
        shooterVisible,
        speed: opts.speed
      });
      return {
        skipCamera: false,
        isStrike: true,
        isMortarStrike: true,
        reason: 'mortar_corridor',
        ...morPlan
      };
    }
    const sx = shooterVisible ? fromX : tx;
    const sy = shooterVisible ? fromY : ty;
    const halfDx = Math.abs(tx - sx) * 0.5;
    const halfDy = Math.abs(ty - sy) * 0.5;
    const rawMidX = (sx + tx) * 0.5;
    const rawMidY = (sy + ty) * 0.5;

    // Auto-zoom so midpoint (shooter, target) fits comfortably while keeping target + toast inside [24%..74%] Y
    const neededDist = Math.max(22.2, halfDy * 2.0 * 3.85 + 3.4, halfDx * 2.0 * 3.25 + 3.4);
    const dist = Math.max(minDist, Math.min(maxDist, neededDist));
    const maxOffX = dist * 0.102;
    const maxOffY = dist * 0.088;
    const focusGx = Math.max(tx - maxOffX, Math.min(tx + maxOffX, rawMidX));
    const focusGy = Math.max(ty - maxOffY, Math.min(ty + maxOffY, rawMidY));

    return {
      skipCamera: false,
      isStrike: true,
      reason: 'strike_midpoint',
      focusGx,
      focusGy,
      targetGx: tx,
      targetGy: ty,
      shooterGx: sx,
      shooterGy: sy,
      dist,
      screenUpBias: 0.018,
      postExplosionHoldMs
    };
  }

  const fromX = Number.isFinite(order.fromX) ? order.fromX : (u?.x ?? order.toX);
  const fromY = Number.isFinite(order.fromY) ? order.fromY : (u?.y ?? order.toY);
  const toX = Number.isFinite(order.toX) ? order.toX : fromX;
  const toY = Number.isFinite(order.toY) ? order.toY : fromY;
  if (!Number.isFinite(toX) || !Number.isFinite(toY)) {
    return { skipCamera: true, isStrike: false, reason: 'no_coords', postExplosionHoldMs };
  }

  const stepTiles = Math.abs(toX - fromX) + Math.abs(toY - fromY);
  const destTile = getTile(state, Math.round(toX), Math.round(toY));
  const enteringBuilding = Boolean(destTile?.buildingId && !getTile(state, Math.round(fromX), Math.round(fromY))?.buildingId);
  let nearContact = Boolean(order.targetId != null || order.peek || order.ability === 'smoke');
  if (!nearContact && enteringBuilding) {
    const oppTeam = (u?.team || 'player') === 'player' ? 'enemy' : 'player';
    const enemies = getAliveUnits(state, oppTeam);
    for (let i = 0; i < enemies.length; i++) {
      const en = enemies[i];
      if (!en || !en.alive || en.embarkedInId != null) continue;
      if (en.team === 'enemy' && !visibleToPlayer(state, en)) continue;
      if (Math.abs(en.x - toX) + Math.abs(en.y - toY) <= 4) {
        nearContact = true;
        break;
      }
    }
  }

  // Skip camera flights on cold 1-tile rear shifts (or 0-tile ability/defend/EW) without fire contact!
  if (stepTiles <= 1 && !nearContact && (order.type !== 'move' || inCentralWindow(fromX,fromY))) {
    return { skipCamera: true, isStrike: false, reason: 'cold_1tile_shift', postExplosionHoldMs };
  }
  if (inCentralWindow(fromX, fromY) && inCentralWindow(toX, toY)) {
    return { skipCamera: true, isStrike: false, reason: 'already_in_calm_window', postExplosionHoldMs };
  }

  return {
    skipCamera: false,
    isStrike: false,
    reason: 'frontline_maneuver',
    focusGx: order.type === 'move' ? fromX : (fromX + toX) * 0.5,
    focusGy: order.type === 'move' ? fromY : (fromY + toY) * 0.5,
    targetGx: toX,
    targetGy: toY,
    dist: Math.max(minDist, Math.min(25.6, Math.max(22.2, curDist))),
    screenUpBias: 0.032,
    postExplosionHoldMs
  };
}

export const AUTO_BATTLE_DOCTRINES = Object.freeze([
  Object.freeze({
    id: 'urban_assault',
    num: 1,
    nameKey: 'autobattle.doc_urban',
    shortKey: 'autobattle.doc_urban_short',
    descKey: 'autobattle.doc_urban_desc',
    customSelection: BAKHMUT_PLAYER_ROSTER
  }),
  Object.freeze({
    id: 'drone_ambush',
    num: 2,
    nameKey: 'autobattle.doc_drone',
    shortKey: 'autobattle.doc_drone_short',
    descKey: 'autobattle.doc_drone_desc',
    customSelection: BAKHMUT_PLAYER_ROSTER
  }),
  Object.freeze({
    id: 'armor_spearhead',
    num: 3,
    nameKey: 'autobattle.doc_armor',
    shortKey: 'autobattle.doc_armor_short',
    descKey: 'autobattle.doc_armor_desc',
    customSelection: BAKHMUT_PLAYER_ROSTER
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
  return visibleToPlayer(state,e);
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

export const OPERATOR_LEASH_UNIT_SET = new Set(['fpv', 'fpv_fiber', 'atg', 'atgm', 'mor', 'supply_truck']);
export const BACKLINE_ANCHOR_UNIT_SET = new Set(['mor', 'supply_truck']);
export const FPV_OPERATOR_LEASH_UNIT_SET = new Set(['fpv', 'fpv_fiber']);
export const FPV_OPERATOR_LEASH_MIN_TILES = 3;
export const HEAVY_OPERATOR_LEASH_MIN_TILES = 4;
export const OPERATOR_LEASH_MIN_TILES = 4;
export const MAX_FRIENDLY_ACTIVE_MINES = 3;

export function getOperatorLeashMinTiles(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  if (BACKLINE_ANCHOR_UNIT_SET.has(typeId)) return 4;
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
export function evaluateOperatorLeash(state, unit, tx, ty, axis = null, precomp = null) {
  if (!state || !unit || !OPERATOR_LEASH_UNIT_SET.has(unit.typeId)) {
    return { allowed: true, minEnemyDist: Infinity, requiredMinDist: 0, behindFront: true, isRetreat: false };
  }
  const team = unit.team || 'player';
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const isStrictBackline = BACKLINE_ANCHOR_UNIT_SET.has(unit.typeId);
  const isFpvOp = FPV_OPERATOR_LEASH_UNIT_SET.has(unit.typeId);
  const minEnemyLeash = getOperatorLeashMinTiles(unit);

  const allAliveEnemies = precomp?.allAliveEnemies || getAliveUnits(state, enemyTeam).filter((e) => e && e.alive && e.embarkedInId == null);
  const liveMobileEnemies = precomp?.liveMobileEnemies || allAliveEnemies.filter((e) => isEnemyMobileUnit(e));

  let curMinDist = Infinity;
  let nextMinDist = Infinity;
  const enemyDistPool = isStrictBackline ? allAliveEnemies : (liveMobileEnemies.length > 0 ? liveMobileEnemies : allAliveEnemies);
  let effectiveMinLeash = isStrictBackline ? 4 : minEnemyLeash;
    if (isFpvOp) {
      const fpvEffR = precomp?.unitEffRange ?? (CombatSystem.getEffectiveAttackRange(state, unit)?.maxRange || 4);
      // Strict rear leash for fpv_fiber / fpv: >= 3 tiles from live enemies (and >= 4 on open roads/avenues for fpv_fiber!)
      const destTileLeash = getTile(state, tx, ty);
      const onOpenRoad = Boolean(destTileLeash && (destTileLeash.type === 'road' || destTileLeash.type === 'bridge'));
      const baseFpvLeash = (unit.typeId === 'fpv_fiber' && onOpenRoad) ? 4 : 3;
      effectiveMinLeash = Math.min(liveMobileEnemies.length === 0 ? 2 : baseFpvLeash, Math.max(2, fpvEffR));
    }
  const ux = unit.x;
  const uy = unit.y;
  for (let i = 0; i < enemyDistPool.length; i++) {
    const e = enemyDistPool[i];
    const dCur = Math.abs(ux - e.x) + Math.abs(uy - e.y);
    const dNext = Math.abs(tx - e.x) + Math.abs(ty - e.y);
    if (dCur < curMinDist) curMinDist = dCur;
    if (dNext < nextMinDist) nextMinDist = dNext;
  }

  const ax = axis || computeFrontlineAxis(state, team);
  let behindFront = true;
  let frontCount = 0;
  let frontMaxProj = -Infinity;
  let frontLeadY = Infinity;
  if (precomp && precomp.frontCount !== undefined) {
    frontCount = precomp.frontCount;
    frontMaxProj = precomp.frontMaxProj;
    frontLeadY = precomp.frontLeadY;
  } else {
    const units = state.units;
    for (let i = 0; i < units.length; i++) {
      const a = units[i];
      if (!a || !a.alive || a.team !== team || a.uid === unit.uid || a.embarkedInId != null) continue;
      const tid = a.typeId;
      if (tid !== 'ass' && tid !== 'inf' && tid !== 'eng' && tid !== 'par' && tid !== 'tnk' && tid !== 'apc' && tid !== 'ifv') continue;
      frontCount++;
      const p = ax.project(a.x, a.y);
      if (p > frontMaxProj) frontMaxProj = p;
      if (a.y < frontLeadY) frontLeadY = a.y;
    }
  }
  if (frontCount > 0) {
    const nextProj = ax.project(tx, ty);
    const margin = isFpvOp ? -0.25 : (isStrictBackline ? 0.05 : 0.35);
    if (nextProj > frontMaxProj - margin) behindFront = false;
    if (!isFpvOp && team === 'player' && ax.dirY < -0.35 && ty < frontLeadY) behindFront = false;
  }

  const isRetreat = curMinDist < effectiveMinLeash && nextMinDist > curMinDist && behindFront;
  const allowed = (nextMinDist >= effectiveMinLeash && behindFront) || isRetreat;
  return {
    allowed,
    minEnemyDist: nextMinDist,
    requiredMinDist: effectiveMinLeash,
    behindFront,
    isRetreat
  };
}

export function hasCombatCapableMobileSquads(state, team = 'player') {
  return CombatSystem.hasCombatCapableForces(state, team);
}

/**
 * Sector Collapse Rule (Endgame anti-stall & fair defeat check):
 *   1) Player loses ONLY when ZERO combat-capable squads remain able to inflict damage
 *      (`CombatSystem.hasCombatCapableForces(state, 'player') === false`) while enemy still holds forces.
 *      Living mortar (`mor`) or FPV drones (`fpv`/`fpv_fiber`) with ammo > 0 (or with a living supply_truck)
 *      ALWAYS continue the battle!
 *   2) If the enemy has 0 mobile squads left, >= 3 of 4 nodes of the final Stronghold/HQ are knocked out
 *      (or HP <= 45% maxHp after Turn 8 / <= 15% earlier), AND a friendly ground squad has closed within <= 3 tiles of the HQ,
 *      secure immediate Victory without dragging past Turn 14!
 */
export function evaluateSectorCollapseVictory(state, damageTrackerRef = null) {
  if (!state) return { collapsed: false };
  if (state.over) {
    return { collapsed: true, winner: state.winner || null, winReasonKey: state.winReasonKey || null };
  }
  const enemyAlive = getAliveUnits(state, 'enemy');
  const enemyMobile = enemyAlive.filter((e) => isEnemyMobileUnit(e));

  // Fair defeat rule: only lose when player truly has zero damage-capable squads left (including mor / fpv / fpv_fiber with ammo > 0 or supply_truck).
  if (!CombatSystem.hasCombatCapableForces(state, 'player') && enemyAlive.length > 0 && !state.scenario?.isPuzzle && state.scenarioId !== 'training_ground') {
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
  // Allow clean garrison surrender from Turn >= 6 once all mobile defenders are eliminated & HQ is broken/encircled
  const surrenderThreshold = (state.turn || 1) >= 6 ? 0.45 : 0.15;
  const threeOfFourOut = destroyedNodes >= 3 || hpRatio <= surrenderThreshold || ((state.turn || 1) >= 7 && crippledNodes >= 3 && hpRatio <= 0.55);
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

  const hasSapper = allies.some((u) => u.typeId === 'eng');
  const friendlyMineCount = hasSapper ? countFriendlyActiveMines(state, team) : 0;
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

let _walkQx = null;
let _walkQy = null;

function _computeWalkableObjectiveDistMap(state, unit, goalX, goalY) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const size = W * H;
  const dist = new Int16Array(size);
  dist.fill(-1);
  if (!state || goalX == null || goalY == null) return dist;
  const gx0 = Math.max(0, Math.min(W - 1, Math.round(goalX)));
  const gy0 = Math.max(0, Math.min(H - 1, Math.round(goalY)));
  const def = getUnitType(unit?.typeId);
  const isFoot = !def || def.chassis === 'foot' || def.chassis === 'uav_crew';
  const grid = state.grid;
  const canPass = (tx, ty) => {
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
    const tl = grid[ty][tx];
    if (!tl) return false;
    const tt = tl.type;
    if (tt === 'water' || tt === 'urban_block') return false;
    if (!isFoot && (tt === 'building' || tt === 'ruins' || tt === 'bunker' || tt === 'forest' || tt === 'trench')) {
      return false;
    }
    if (tt === 'minefield' && tl.mineOwner !== 'player') return false;
    return true;
  };
  if (!_walkQx || _walkQx.length < size * 3) {
    _walkQx = new Int16Array(size * 3);
    _walkQy = new Int16Array(size * 3);
  }
  const qx = _walkQx;
  const qy = _walkQy;
  let head = 0;
  let tail = 0;
  if (canPass(gx0, gy0)) {
    const startIdx = gy0 * W + gx0;
    dist[startIdx] = 0;
    qx[tail] = gx0;
    qy[tail] = gy0;
    tail++;
  } else {
    // Target sits inside a building/ruins/forest impassable to vehicles: seed ALL vehicle-passable firing positions within 1..3 tiles!
    for (let r = 1; r <= 3 && tail === 0; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const md = Math.abs(dx) + Math.abs(dy);
          if (md === 0 || md > r) continue;
          const sx = gx0 + dx;
          const sy = gy0 + dy;
          if (!canPass(sx, sy)) continue;
          const sIdx = sy * W + sx;
          if (dist[sIdx] !== -1) continue;
          dist[sIdx] = md;
          qx[tail] = sx;
          qy[tail] = sy;
          tail++;
        }
      }
    }
    if (tail === 0) {
      const startIdx = gy0 * W + gx0;
      dist[startIdx] = 0;
      qx[tail] = gx0;
      qy[tail] = gy0;
      tail++;
    }
  }
  const maxSteps = W * H * 3;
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
      const tl = grid[ny][nx];
      const stepW = !isFoot ? (tl.type === 'road' || tl.type === 'bridge' ? 1 : 3) : 1;
      const nd = cd + stepW;
      if (dist[nIdx] !== -1 && dist[nIdx] <= nd) continue;
      dist[nIdx] = nd;
      if (tail < qx.length) {
        qx[tail] = nx;
        qy[tail] = ny;
        tail++;
      }
    }
  }
  return dist;
}

function _findNearestFreeBuilding(state, x, y, enemyAnchor, occSet = null, coverTiles = null) {
  const W = state.width || 18;
  const H = state.height || 14;
  const curDistEn = Math.hypot(x - enemyAnchor.x, y - enemyAnchor.y);
  let bestForward = null;
  let bestForwardScore = -1e9;
  let bestFallback = null;
  let bestFallbackScore = -1e9;

  if (coverTiles) {
    for (let i = 0; i < coverTiles.length; i++) {
      const ct = coverTiles[i];
      const gx = ct.x;
      const gy = ct.y;
      if (gx === x && gy === y) continue;
      if (occSet ? occSet[gy * W + gx] : getUnitAt(state, gx, gy)?.alive) continue;
      const dSelf = Math.hypot(gx - x, gy - y);
      const dEn = Math.hypot(gx - enemyAnchor.x, gy - enemyAnchor.y);
      const typeBonus = ct.bonus;
      if (dEn < curDistEn - 0.65) {
        const fSc = typeBonus + (curDistEn - dEn) * 14 - dSelf * 5.2;
        if (fSc > bestForwardScore) {
          bestForwardScore = fSc;
          bestForward = ct;
        }
      } else {
        const sc = typeBonus - dSelf * 4.5 - dEn * 2.5;
        if (sc > bestFallbackScore) {
          bestFallbackScore = sc;
          bestFallback = ct;
        }
      }
    }
    return bestForward || bestFallback;
  }

  const grid = state.grid;
  for (let gy = 1; gy <= H - 3; gy++) {
    const row = grid[gy];
    if (!row) continue;
    for (let gx = 1; gx <= W - 2; gx++) {
      if (gx === x && gy === y) continue;
      const tl = row[gx];
      if (!tl || (tl.type !== 'building' && tl.type !== 'bunker' && tl.type !== 'ruins' && tl.type !== 'trench')) continue;
      if (occSet ? occSet[gy * W + gx] : getUnitAt(state, gx, gy)?.alive) continue;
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

  const turnCache = opts.turnCache || null;
  let aSnap = turnCache?.aSnap || null;
  if (!aSnap) {
    const allAllies0 = [];
    const vanguardSquads0 = [];
    const supplyTrucks0 = [];
    let playerHqUnit0 = null;
    const unitsAll = state.units || [];
    for (let i = 0; i < unitsAll.length; i++) {
      const u = unitsAll[i];
      if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null) continue;
      if (u.typeId === 'hq_bunker') {
        playerHqUnit0 = u;
        continue;
      }
      const def = getUnitType(u.typeId);
      if (!def || def.staticObj) continue;
      allAllies0.push(u);
      const tid = u.typeId;
      if (tid === 'ass' || tid === 'inf' || tid === 'eng' || tid === 'tnk' || tid === 'par' || tid === 'apc' || tid === 'ifv') {
        vanguardSquads0.push(u);
      } else if (tid === 'supply_truck' && (u.resupplyCharges == null || u.resupplyCharges > 0)) {
        supplyTrucks0.push(u);
      }
    }
    allAllies0.sort((a, b) => {
      const ra = a.typeId === 'tnk' ? 0 : (a.typeId === 'apc' || a.typeId === 'ifv') ? 1 : a.typeId === 'ass' ? 2 : a.typeId === 'inf' ? 3 : a.typeId === 'eng' ? 4 : (a.typeId === 'rec' || a.typeId === 'uav') ? 5 : 6;
      const rb = b.typeId === 'tnk' ? 0 : (b.typeId === 'apc' || b.typeId === 'ifv') ? 1 : b.typeId === 'ass' ? 2 : b.typeId === 'inf' ? 3 : b.typeId === 'eng' ? 4 : (b.typeId === 'rec' || b.typeId === 'uav') ? 5 : 6;
      return (ra - rb) || (a.uid - b.uid);
    });
    aSnap = { allAllies: allAllies0, vanguardSquads: vanguardSquads0, supplyTrucks: supplyTrucks0, playerHqUnit: playerHqUnit0 };
    if (turnCache) turnCache.aSnap = aSnap;
  }
  const { allAllies, vanguardSquads, supplyTrucks, playerHqUnit } = aSnap;
  const allies = [];
  for (let i = 0; i < allAllies.length; i++) {
    const u = allAllies[i];
    if (!u.alive || u.typeId === 'supply_truck' || heldUnitIds.has(u.uid)) continue;
    if (currentTact != null && getEffectiveUnitTact(u, ambushWaitIds) !== currentTact) continue;
    allies.push(u);
  }

  const targetsByUidCache = turnCache ? (turnCache.targetsByUid || (turnCache.targetsByUid = new Map())) : null;
  let eSnap = turnCache?.eSnap || null;
  if (!eSnap) {
    const allEnemies0 = getAliveUnits(state, 'enemy').filter((e) => e && e.alive && e.embarkedInId == null);
    const visibleEnemies0 = allEnemies0.filter((e) => _isVisibleEnemyForAuto(state, e));
    const enemyMobileUnits0 = allEnemies0.filter((e) => isEnemyMobileUnit(e));
    const enemyStrongholdNodes0 = allEnemies0.filter((e) => e.typeId === 'hq_bunker' || e.typeId === 'for');
    const visibleMobileEnemies0 = visibleEnemies0.filter(
      (e) => e && e.alive && e.typeId !== 'hq_bunker' && e.typeId !== 'for'
    );
    const unsuppressedDirectEnemies0 = enemyMobileUnits0.filter((e) => {
      if (e.status === 'suppressed') return false;
      const ed = getUnitType(e.typeId);
      if (!ed || (ed.damage || 0) <= 0) return false;
      if (['mor', 'mrl', 'fpv', 'fpv_fiber', 'ew', 'rec', 'uav', 'bmb', 'aid'].includes(e.typeId)) return false;
      return true;
    });
    const enemyHasAoe0 = enemyMobileUnits0.some((e) => e.typeId === 'mrl' || e.typeId === 'mor');
    const enemyByPos0 = new Map();
    const mapW0Init = state.width || 18;
    for (let i = 0; i < allEnemies0.length; i++) {
      const e = allEnemies0[i];
      enemyByPos0.set(e.y * mapW0Init + e.x, e);
    }
    eSnap = {
      allEnemies: allEnemies0,
      enemyByPos: enemyByPos0,
      visibleEnemies: visibleEnemies0,
      enemyMobileUnits: enemyMobileUnits0,
      endgameNoMobileEnemies: enemyMobileUnits0.length === 0,
      enemyStrongholdNodes: enemyStrongholdNodes0,
      visibleMobileEnemies: visibleMobileEnemies0,
      unsuppressedDirectEnemies: unsuppressedDirectEnemies0,
      enemyHasAoe: enemyHasAoe0,
      allRemainingEnemiesVisible: allEnemies0.length > 0 && visibleEnemies0.length === allEnemies0.length,
      unspottedPriorityEnemy: visibleEnemies0.find(
        (e) => !e.spotted && ['tnk', 'apc', 'ifv', 'ew', 'mrl', 'hq_bunker'].includes(e.typeId)
      )
    };
    eSnap.reconAlreadyLoiteringOverRemaining = Boolean(eSnap.allRemainingEnemiesVisible && !eSnap.unspottedPriorityEnemy);
    if (turnCache) turnCache.eSnap = eSnap;
  }
  const {
    allEnemies,
    visibleEnemies,
    enemyMobileUnits,
    endgameNoMobileEnemies,
    enemyStrongholdNodes,
    visibleMobileEnemies,
    unsuppressedDirectEnemies,
    enemyHasAoe,
    allRemainingEnemiesVisible,
    unspottedPriorityEnemy,
    reconAlreadyLoiteringOverRemaining
  } = eSnap;
  const mineAxis = (turnCache && turnCache.mineAxis)
    ? turnCache.mineAxis
    : computeCombatMineAxis(state, 'player');
  if (turnCache && !turnCache.mineAxis) turnCache.mineAxis = mineAxis;

  // Objective anchor prioritizes dangerous penetrators near friendly HQ FIRST, then nearest LIVE mobile enemy, then HQ!
  let hqThreatEnemy = eSnap.hqThreatEnemy;
  let priorityEnemy = eSnap.priorityEnemy;
  let enemyAnchor = eSnap.enemyAnchor;
  if (enemyAnchor === undefined) {
    hqThreatEnemy = null;
    if (playerHqUnit && visibleMobileEnemies.length) {
      let bestHqD = 8;
      for (let i = 0; i < visibleMobileEnemies.length; i++) {
        const e = visibleMobileEnemies[i];
        const d = Math.abs(e.x - playerHqUnit.x) + Math.abs(e.y - playerHqUnit.y);
        if (d <= 7 && d < bestHqD) {
          bestHqD = d;
          hqThreatEnemy = e;
        }
      }
    }
    if (hqThreatEnemy) {
      priorityEnemy = hqThreatEnemy;
    } else if (visibleMobileEnemies.length) {
      let bestV = null;
      let bestVd = Infinity;
      const vcx = mineAxis.vanguardCenter.x;
      const vcy = mineAxis.vanguardCenter.y;
      for (let i = 0; i < visibleMobileEnemies.length; i++) {
        const e = visibleMobileEnemies[i];
        const dx = e.x - vcx;
        const dy = e.y - vcy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestVd) {
          bestVd = d2;
          bestV = e;
        }
      }
      priorityEnemy = bestV;
    } else {
      priorityEnemy = visibleEnemies.length ? visibleEnemies[0] : null;
    }
    enemyAnchor = priorityEnemy ? { x: priorityEnemy.x, y: priorityEnemy.y } : mineAxis.enemyFocus;
    eSnap.hqThreatEnemy = hqThreatEnemy;
    eSnap.priorityEnemy = priorityEnemy;
    eSnap.enemyAnchor = enemyAnchor;
  }

  const axis = (turnCache && turnCache.axis)
    ? turnCache.axis
    : computeFrontlineAxis(state, 'player');
  if (turnCache && !turnCache.axis) turnCache.axis = axis;

  // Fast cached check whether ANY friendly combat squad currently has a live enemy inside firing range
  let anyAllyFireInSight = turnCache?.anyAllyFireInSight;
  if (anyAllyFireInSight === undefined) {
    anyAllyFireInSight = visibleMobileEnemies.length > 0 && allAllies.some((a) => {
      const ad = getUnitType(a.typeId);
      if (!ad || (ad.damage || 0) <= 0 || a.typeId === 'supply_truck') return false;
      if (a.maxAmmo != null && (a.ammo ?? 0) <= 0) return false;
      const maxR = ad.range || 3;
      const minR = ad.minRange || 1;
      const isInd = Boolean(CombatSystem.unitBypassesLos?.(ad) || a.typeId === 'fpv' || a.typeId === 'fpv_fiber' || ad.abilities?.includes('indirect') || ad.abilities?.includes('drone') || ad.category === 'drone');
      for (let vi = 0; vi < visibleMobileEnemies.length; vi++) {
        const en = visibleMobileEnemies[vi];
        const d = Math.abs(a.x - en.x) + Math.abs(a.y - en.y);
        if (d >= minR && d <= maxR && (isInd || MapEngine.hasLos(state, a.x, a.y, en.x, en.y))) {
          return true;
        }
      }
      return false;
    });
    if (turnCache) turnCache.anyAllyFireInSight = anyAllyFireInSight;
  }

  let vanguardLeadY = Math.floor((state.height || 14) * 0.65);
  if (vanguardSquads.length > 0) {
    vanguardLeadY = Infinity;
    for (let i = 0; i < vanguardSquads.length; i++) {
      if (vanguardSquads[i].y < vanguardLeadY) vanguardLeadY = vanguardSquads[i].y;
    }
  }

  const candidates = [];
  const objDistCache = turnCache?.objDistCache || new Map();
  if (turnCache && !turnCache.objDistCache) turnCache.objDistCache = objDistCache;
  let fogDistMap = turnCache?.fogDistMap || null;
  const getFogDistMap = () => {
    if (!fogDistMap) {
      fogDistMap = buildFogDistMap(state, 'player');
      if (turnCache) turnCache.fogDistMap = fogDistMap;
    }
    return fogDistMap;
  };
  let reconFogCentroid = null;
  const getReconFogCentroid = () => {
    if (reconFogCentroid) return reconFogCentroid;
    let fogSumX = 0, fogSumY = 0, fogCnt = 0;
    let northFogSumX = 0, northFogSumY = 0, northFogCnt = 0;
    const fogGrid = state.fog?.player;
    if (Array.isArray(fogGrid)) {
      const H = state.height || 14;
      const W = state.width || 18;
      const northBandMaxY = Math.max(4, Math.floor(H * 0.45));
      for (let gy = 1; gy <= Math.max(2, H - 4); gy++) {
        const row = fogGrid[gy];
        if (!row) continue;
        for (let gx = 1; gx < W - 1; gx++) {
          if (row[gx] === 1) {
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
    reconFogCentroid = { fogSumX, fogSumY, fogCnt, northFogSumX, northFogSumY, northFogCnt };
    return reconFogCentroid;
  };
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

  // Lazy O(1) tactical lookup grids (computed ONLY when Pass 2 movement or exposure checks actually run!)
  const mapWPre = state.width || 18;
  const mapHPre = state.height || 14;
  const mapSizePre = mapWPre * mapHPre;

  // 1) Friendly Armor Shielding grid (adjacent to living friendly tnk/apc AND within <= 6 tiles tactical contact!)
  let _armorShieldGrid = turnCache?.armorShieldGrid || null;
  const getArmorShieldGrid = () => {
    if (_armorShieldGrid) return _armorShieldGrid;
    _armorShieldGrid = new Uint8Array(mapSizePre);
    const contactRange = GAME_CONSTANTS.ARMOR_SHIELD_CONTACT_RANGE || 6;
    const tryMark = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= mapWPre || gy >= mapHPre) return;
      for (let ei = 0; ei < allEnemies.length; ei++) {
        const en = allEnemies[ei];
        if (Math.abs(gx - en.x) + Math.abs(gy - en.y) <= contactRange) {
          _armorShieldGrid[gy * mapWPre + gx] = 1;
          return;
        }
      }
    };
    for (let i = 0; i < allAllies.length; i++) {
      const a = allAllies[i];
      if (a.typeId !== 'tnk' && a.typeId !== 'apc') continue;
      tryMark(a.x - 1, a.y);
      tryMark(a.x + 1, a.y);
      tryMark(a.x, a.y - 1);
      tryMark(a.x, a.y + 1);
    }
    if (turnCache) turnCache.armorShieldGrid = _armorShieldGrid;
    return _armorShieldGrid;
  };

  // 2) Lazy per-cell Visible Enemy Overwatch threat cache split by target armor discipline (soft vs armor)
  let _owThreatSoftGrid = turnCache?.owThreatSoftGrid || null;
  let _owThreatArmorGrid = turnCache?.owThreatArmorGrid || null;
  let _owSoftWatchers = null;
  let _owArmorWatchers = null;
  const maxOwRPre = GAME_CONSTANTS.OVERWATCH_RANGE || 4;
  const queryOwThreatAt = (gx, gy, isArmoredMover = false) => {
    const idx = gy * mapWPre + gx;
    let gridRef = isArmoredMover ? _owThreatArmorGrid : _owThreatSoftGrid;
    if (!gridRef) {
      gridRef = new Int8Array(mapSizePre);
      gridRef.fill(-1);
      if (isArmoredMover) {
        _owThreatArmorGrid = gridRef;
        if (turnCache) turnCache.owThreatArmorGrid = gridRef;
      } else {
        _owThreatSoftGrid = gridRef;
        if (turnCache) turnCache.owThreatSoftGrid = gridRef;
      }
    }
    const cached = gridRef[idx];
    if (cached !== -1) return cached;
    const tl = state.grid[gy]?.[gx];
    if (!tl || (TERRAIN[tl.type]?.cover || 0) > 0 || MapEngine.isTileSmoked(state, gx, gy)) {
      gridRef[idx] = 0;
      return 0;
    }
    let watchers = isArmoredMover ? _owArmorWatchers : _owSoftWatchers;
    if (!watchers) {
      watchers = [];
      for (let i = 0; i < visibleMobileEnemies.length; i++) {
        const w = visibleMobileEnemies[i];
        if (!w.overwatchReady || w.suppressed || MapEngine.isTileSmoked(state, w.x, w.y)) continue;
        if (isArmoredMover ? (w.typeId === 'atg' || w.typeId === 'tnk') : (w.typeId === 'inf' || w.typeId === 'ass')) {
          watchers.push(w);
        }
      }
      if (isArmoredMover) _owArmorWatchers = watchers;
      else _owSoftWatchers = watchers;
    }
    let cnt = 0;
    for (let i = 0; i < watchers.length; i++) {
      const w = watchers[i];
      const d = Math.abs(gx - w.x) + Math.abs(gy - w.y);
      if (d >= 1 && d <= maxOwRPre && MapEngine.hasLos(state, w.x, w.y, gx, gy)) {
        cnt++;
      }
    }
    gridRef[idx] = cnt;
    return cnt;
  };

  // 3) Lazy per-cell Visible Enemy Direct-Fire cache (-1=unknown, 0=safe, 1=under fire)
  let _directFireGrid = turnCache?.directFireGrid || null;
  let _dfShooters = null;
  const queryDirectFireAt = (gx, gy) => {
    const idx = gy * mapWPre + gx;
    if (!_directFireGrid) {
      _directFireGrid = new Int8Array(mapSizePre);
      _directFireGrid.fill(-1);
      if (turnCache) turnCache.directFireGrid = _directFireGrid;
    }
    const cached = _directFireGrid[idx];
    if (cached !== -1) return cached === 1;
    if (!_dfShooters) {
      _dfShooters = [];
      for (let i = 0; i < visibleMobileEnemies.length; i++) {
        const en = visibleMobileEnemies[i];
        const ed = getUnitType(en.typeId);
        if (!ed || (ed.damage || 0) <= 0 || (ed.range || 0) >= 50) continue;
        if (en.ammo != null && en.ammo <= 0) continue;
        if (en.battery != null && en.battery <= 0) continue;
        const isInd = Boolean(ed.category === 'drone' || ed.abilities?.includes('indirect') || CHASSIS[ed.chassis]?.isAir);
        const maxR = isInd ? 1 : (!en.inSupply && (ed.range || 1) > 2 ? Math.max(2, ed.range - 1) : (ed.range || 1));
        const minR = isInd ? 0 : (ed.minRange || 0);
        _dfShooters.push({ x: en.x, y: en.y, isInd, maxR, minR });
      }
    }
    let hit = 0;
    for (let i = 0; i < _dfShooters.length; i++) {
      const sh = _dfShooters[i];
      const d = Math.abs(gx - sh.x) + Math.abs(gy - sh.y);
      if (d <= 1 || (d >= sh.minR && d <= sh.maxR && !sh.isInd && MapEngine.hasLos(state, sh.x, sh.y, gx, gy))) {
        hit = 1;
        break;
      }
    }
    _directFireGrid[idx] = hit;
    return hit === 1;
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
    if (e.typeId === 'mrl' || e.typeId === 'mlrs') return Math.round(180 * earlyWave);
    if (e.typeId === 'ew') return Math.round(165 * earlyWave);
    if (e.typeId === 'atg' || e.typeId === 'atgm') return Math.round(150 * earlyWave);
    if (e.typeId === 'mor') return Math.round(135 * earlyWave);
    if (e.typeId === 'tnk') return Math.round(145 * earlyWave);
    if (e.typeId === 'apc' || e.typeId === 'ifv') return Math.round(105 * earlyWave);
    if (e.isReserve) return Math.round(115 * earlyWave);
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
          } else if (!hasLiveArtyTarget && (state.turn || 1) >= 8 && (endgameNoMobileEnemies || (oe.typeId === 'hq_bunker' && enemyMobileUnits.length <= 2))) {
            clusterScore += 320;
          } else {
            clusterScore -= 5000;
          }
        }
      }
      if (hqThreatInBlast) clusterScore += 8000;
      const allyNear = allAllies.some((a) => Math.abs(a.x - e.x) <= 1 && Math.abs(a.y - e.y) <= 1);
      if (allyNear) clusterScore -= 3500;
      if ((liveHits > 0 || ((state.turn || 1) >= 8 && (endgameNoMobileEnemies || (!hasLiveArtyTarget && e.typeId === 'hq_bunker' && enemyMobileUnits.length <= 2)))) && clusterScore > bestArtyScore) {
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
        if (['mor', 'atg', 'atgm', 'fpv_fiber'].includes(e.typeId)) base += (e.typeId === 'atg' || e.typeId === 'atgm') ? 115 : 65;
        else if (['ass', 'inf', 'fpv'].includes(e.typeId)) base += 34;
        const missingFrac = 1 - Math.max(0, e.hp || 0) / Math.max(1, e.maxHp || 100);
        base += missingFrac * 55;
        if (dId === 'armor_spearhead' && ['tnk', 'apc', 'atg', 'ass'].includes(e.typeId)) base += 30;
        if (dId === 'drone_ambush' && (e.typeId === 'ew' || e.typeId === 'mrl')) base += 55;
        val = base * 10;
        if (playerHqUnit && Math.abs(e.x - playerHqUnit.x) + Math.abs(e.y - playerHqUnit.y) <= 6) {
          val += 8000;
        }
      } else if (!hasLiveMissileTarget && (state.turn || 1) >= 8 && (endgameNoMobileEnemies || (e.typeId === 'hq_bunker' && enemyMobileUnits.length <= 2))) {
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
  // 3b) Counter-Battery HQ Artillery on active `cbSignatures` (when enemy mor fires from fog without burning scarce HQ Missile!)
  if (canArty && Array.isArray(state.cbSignatures) && state.cbSignatures.length > 0) {
    const curTurnCb = state.turn || 1;
    for (const sig of state.cbSignatures) {
      if (!sig || sig.team === 'player' || curTurnCb > (sig.expiresTurn ?? curTurnCb)) continue;
      if (sig.unitType === 'mor') {
        const allyNear = allAllies.some((a) => Math.abs(a.x - sig.x) <= 1 && Math.abs(a.y - sig.y) <= 1);
        if (!allyNear) {
          candidates.push({
            kind: 'hq_support',
            supportId: 'hq_artillery',
            unitId: null,
            fromX: sig.x,
            fromY: sig.y,
            toX: sig.x,
            toY: sig.y,
            score: (currentTact === 2 ? 24200 : 0) + 1750,
            actionLabelKey: 'autobattle.act_hq_arty'
          });
          break;
        }
      }
    }
  }

  // ── B. PER-UNIT ACTIONS WITHIN CURRENT TACT (Two-Pass: Pass 1 = Combat/Recon/Smoke/Eng; Pass 2 = Ordered Combined-Arms Movement) ──
  const readyFpvOrAtgmInTact2 = currentTact === 2
    ? allies.filter((u) => !u.acted && getUtilityAp(u) >= 2 && (u.typeId === 'fpv_fiber' || u.typeId === 'fpv' || u.typeId === 'atg'))
    : [];
  const desiredAmbushReserve = dId === 'drone_ambush' ? 2 : 1;
  // `allies` is already ordered by combined-arms priority from `aSnap.allAllies`!
  const orderedAllies = allies;
  const moveEvalQueue = [];

  const isExposedOpenNearUnsuppressed = (gx, gy, maxDist = 3) => {
    const tl = state.grid[gy]?.[gx];
    const cov = tl ? (TERRAIN[tl.type]?.cover || 0) : 0;
    if (cov > 0) return false;
    for (let i = 0; i < unsuppressedDirectEnemies.length; i++) {
      const en = unsuppressedDirectEnemies[i];
      const md = Math.abs(en.x - gx) + Math.abs(en.y - gy);
      if (md <= maxDist) return true;
    }
    return queryDirectFireAt(gx, gy);
  };

  const hasVisibleLiveMobile = visibleMobileEnemies.length > 0;
  const hasFriendlySmokeNow = Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0 && state.smokeTiles.some(
    (s) => s && s.team === 'player' && (s.expiresTurn ?? state.turn) >= state.turn
  );

  for (const u of orderedAllies) {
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
    const isScarceSupport = u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'mor' || u.typeId === 'mrl' || u.typeId === 'atg' || u.typeId === 'atgm';
    let rawTargetsForUnit = [];
    if (!u.acted && !isDryAmmo) {
      if (targetsByUidCache && targetsByUidCache.has(u.uid)) {
        rawTargetsForUnit = targetsByUidCache.get(u.uid);
      } else {
        rawTargetsForUnit = CombatSystem.getValidAttackTargets(state, u) || [];
        if (targetsByUidCache) targetsByUidCache.set(u.uid, rawTargetsForUnit);
      }
    }
    const validTargetEntries = [];
    const eByPos = eSnap.enemyByPos;
    for (let ti = 0; ti < rawTargetsForUnit.length; ti++) {
      const tg = rawTargetsForUnit[ti];
      const en = eByPos ? eByPos.get(tg.y * mapWPre + tg.x) : getUnitAt(state, tg.x, tg.y);
      const pv = tg.preview || CombatSystem.previewAttack(state, u, tg.x, tg.y);
      if (!pv || !pv.valid) continue;
      if ((pv.jammed || pv.ewJammed) && def.controlLink === 'radio') {
        // Honest Fog of War: only avoid enemy EW dome when the enemy EW unit is actually visible!
        const visEw = CombatSystem.isTileInEnemyEwDome?.(state, 'player', tg.x, tg.y, { visibleOnly: true });
        if (visEw?.inDome) continue;
      }
      if (!en || !en.alive || en.team === 'player') {
        // Allow counter-battery shelling of active `cbSignatures` bearings in fog by mortars
        if (tg.isCbSignature && (u.typeId === 'mor' || u.typeId === 'mrl')) {
          validTargetEntries.push({
            tg,
            enemy: { uid: -1, typeId: 'mor', x: tg.x, y: tg.y, hp: 50, maxHp: 50, alive: true, team: 'enemy', isCbProxy: true },
            pv
          });
        }
        continue;
      }
      validTargetEntries.push({ tg, enemy: en, pv });
    }
    const isFpvUnit = u.typeId === 'fpv_fiber' || u.typeId === 'fpv';
    const hasLiveInValid = validTargetEntries.some(({ enemy: en }) => isLiveMobileTarget(en));
    const curUnitTargets = validTargetEntries.filter(({ enemy: en }) => {
      const isSh = en.typeId === 'hq_bunker' || en.typeId === 'for';
      if (!isSh) return true;
      if (hasLiveInValid) return false;
      if (isFpvUnit) {
        // FPV / FPV-Fiber crews with ammo > 0 ALWAYS engage a visible HQ/stronghold in range when no live mobile enemy is in range!
        return en.typeId === 'hq_bunker' || enemyMobileUnits.length === 0;
      }
      if ((en.typeId === 'for' ? enemyMobileUnits.length > 0 : enemyMobileUnits.length > 2) && (isScarceSupport || hasVisibleLiveMobile)) {
        return false;
      }
      return true;
    });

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
      const hvtWithinApproach = isFpvUnit
        ? visibleEnemies.some((ve) => Math.abs(ve.x - u.x) + Math.abs(ve.y - u.y) <= effR + 2)
        : visibleMobileEnemies.some(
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
      getUtilityAp(unit) >= (GAME_CONSTANTS.RECON_AP_COST || 1) &&
      (u.battery == null || u.battery > 0)
    ) {
      const unspottedArmor = visibleEnemies.find((e) => !e.spotted && ['tnk', 'apc', 'ifv', 'ew', 'mrl'].includes(e.typeId));
      const scanTarget = unspottedArmor || visibleEnemies.find((e) => !e.spotted) || null;
      const activeCbSig = Array.isArray(state.cbSignatures)
        ? state.cbSignatures.find(
            (sig) =>
              sig &&
              sig.team !== 'player' &&
              (state.turn || 1) <= (sig.expiresTurn ?? (state.turn || 1)) &&
              Math.abs(sig.x - u.x) + Math.abs(sig.y - u.y) <= (def.reconRadius || 5) + 2
          )
        : null;
      const fogHere = _countFogAround(state, u.x, u.y, 4);
      if (activeCbSig) {
        candidates.push({
          kind: 'recon_scan',
          unitId: u.uid,
          fromX: u.x,
          fromY: u.y,
          toX: activeCbSig.x,
          toY: activeCbSig.y,
          score: 248,
          actionLabelKey: 'autobattle.act_recon'
        });
      } else if (scanTarget && Math.abs(scanTarget.x - u.x) + Math.abs(scanTarget.y - u.y) <= (def.reconRadius || 5) + 1) {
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
    if (!u.acted && !isDryAmmo && validTargetEntries.length > 0) {
      const validEntries = validTargetEntries;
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
          if (enemy.typeId === 'for' && enemyMobileUnits.length > 0) continue;
          if (!isFpvUnit && isScarceFireSupport && enemyMobileUnits.length > 2) continue;
          if (hqThreatEnemy) continue;
          const distToHqTarget = Math.abs(u.x - enemy.x) + Math.abs(u.y - enemy.y);
          if (!isFpvUnit && !endgameNoMobileEnemies && enemyMobileUnits.length > 2 && distToHqTarget > 3) continue;
          // Hold final bunker demolition salvo until Turn >= 8 so combined-arms assault finishes naturally inside the 8-13 corridor
          if ((state.turn || 1) < 8 && (enemy.hp || 0) <= Math.max(175, dmg + 85)) continue;
          const shScore = isFpvUnit
            ? 2400 + dmg * 5 + (dmg >= (enemy.hp || 1) ? 2500 : 0)
            : (endgameNoMobileEnemies || enemyMobileUnits.length <= 2)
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
        const killBonus = willKill ? 340 : 0;
        const focusFireBonus = missingHpFrac > 0.02 ? (95 + missingHpFrac * 190) : 0;
        const spotBonus = enemy.spotted ? 22 : 0;
        const tact4FinisherBonus = currentTact === 4 ? 50 : 0;

        const roleHvtBonus = getHvtPriorityBonus(enemy);
        const reserveFlankBonus = enemy.isReserve ? 135 : 0;
        const cbBonus = CombatSystem.hasCbSignatureAt?.(state, 'player', tg.x, tg.y) ? (enemy.isCbProxy ? 65 : 185) : 0;
        let roleBase = 65 + dmg * 0.65 + killBonus + focusFireBonus + spotBonus + tact4FinisherBonus + roleHvtBonus + reserveFlankBonus + cbBonus;

        // Role specialization:
        // - FPV & FPV-Fiber strictly enforce priority: ew -> mrl/mlrs -> tnk/apc -> hq_bunker/mor -> infantry,
        //   and ALWAYS fire at any visible target in range before idle maneuvers!
        // - Mortar & MRL smash HVT & clusters of live enemy infantry / assault / mortars in buildings!
        if (u.typeId === 'fpv_fiber' || u.typeId === 'fpv') {
          // Conserve scarce fiber-optic spools (maxAmmo=2): NEVER spend them on garrisoned infantry for < 25 dmg
          // while priority enemy HVTs (`ew`, `mrl`, `tnk`, `apc`, `atg`) are still alive on the map!
          if (
            u.typeId === 'fpv_fiber' &&
            !willKill &&
            dmg < 25 &&
            eInBldg &&
            ['inf', 'ass', 'eng', 'par'].includes(enemy.typeId) &&
            allEnemies.some((ae) => ae && ae.alive && ['ew', 'mrl', 'mlrs', 'tnk', 'apc', 'ifv', 'atg', 'atgm'].includes(ae.typeId))
          ) {
            continue;
          }
          let fpvTier = 115; // inf, ass, eng, rec, other
          if (enemy.typeId === 'ew') fpvTier = 490;
          else if (enemy.typeId === 'mrl' || enemy.typeId === 'mlrs') fpvTier = 445;
          else if (enemy.typeId === 'atg' || enemy.typeId === 'atgm') fpvTier = 405;
          else if (enemy.typeId === 'tnk') fpvTier = 355;
          else if (enemy.typeId === 'apc' || enemy.typeId === 'ifv') fpvTier = 315;
          else if (enemy.typeId === 'mor') fpvTier = 295;
          else if (enemy.typeId === 'fpv_fiber' || enemy.typeId === 'fpv') fpvTier = 215;
          roleBase += fpvTier;
          if (enemy.typeId === 'ew' && u.typeId === 'fpv_fiber') roleBase += 220;
          if (pv.ewPierce && u.typeId === 'fpv_fiber') roleBase += 95;
        } else if (u.typeId === 'atg' || u.typeId === 'atgm') {
          if (isArmorOrHvt) roleBase += 145;
          else if (isDangerousCrew) roleBase += 75;
          else roleBase += 18;
        } else if (u.typeId === 'mor' || u.typeId === 'mrl') {
          if (enemy.typeId === 'atg' || enemy.typeId === 'atgm' || enemy.typeId === 'mor' || enemy.typeId === 'mrl') {
            const atgFocus = (enemy.typeId === 'atg' || enemy.typeId === 'atgm') ? 55 : 0;
            roleBase += 235 + atgFocus + (eInBldg ? 72 : 0) + (!enemy.suppressed ? 65 : 0);
          } else if (isInfClusterTarget) {
            roleBase += 135 + (eInBldg ? 72 : 0) + (!enemy.suppressed ? 55 : 0);
          } else if (enemy.typeId === 'ew') {
            roleBase += 165;
          } else if (u.typeId === 'mor' && enemy.typeId === 'tnk') {
            // 82mm mortar only scratches heavy tank optics (6-12 HP) — prefer suppressing infantry/ATGM/EW unless tank is unsuppressed priority
            roleBase -= enemy.suppressed ? 240 : 125;
          } else if (u.typeId === 'mor' && (enemy.typeId === 'apc' || enemy.typeId === 'ifv')) {
            roleBase -= 45;
          }
          // Count splash hits on neighboring live enemies (avoid friendly fire & danger-close on breaching Assault!)
          const aoeRad = def.aoe || 1;
          let splashLive = 0;
          let splashAlly = false;
          let assAtDoorway = false;
          for (const oe of visibleEnemies) {
            if (oe.uid === enemy.uid || !isLiveMobileTarget(oe)) continue;
            if (Math.abs(oe.x - enemy.x) + Math.abs(oe.y - enemy.y) <= aoeRad) splashLive++;
          }
          for (const al of allAllies) {
            const ad = Math.abs(al.x - enemy.x) + Math.abs(al.y - enemy.y);
            if (ad <= aoeRad) {
              splashAlly = true;
              if (eInBldg && al.typeId === 'ass' && !al.acted && getUtilityAp(al) >= 2 && (al.ammo == null || al.ammo > 0)) {
                assAtDoorway = true;
              }
              break;
            }
          }
          // Danger-Close Fire Shift: never shell a building where our own Assault squad is at the doorway ready to breach!
          if (assAtDoorway && visibleMobileEnemies.length > 1) {
            continue;
          }
          roleBase += splashLive * 75 - (splashAlly ? 280 : 0);
          // Once a building garrison is already suppressed and an Assault squad is closing in (<=3 tiles), shift mortar fire to unsuppressed targets!
          if (eInBldg && enemy.suppressed) {
            const assClosing = allAllies.some(
              (al) => al.typeId === 'ass' && !al.acted && getUtilityAp(al) >= 2 && (al.ammo == null || al.ammo > 0) && Math.abs(al.x - enemy.x) + Math.abs(al.y - enemy.y) <= 3
            );
            if (assClosing) roleBase -= 180;
          }
        } else if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv') {
          roleBase += (isArmorOrHvt ? 115 : 38) + (enemy.y * 2);
          if (eInBldg && isInfClusterTarget) roleBase -= 40;
        } else {
          // Infantry / Assault / Sapper: focus nearest forward & wounded threats
          const dClose = Math.abs(u.x - enemy.x) + Math.abs(u.y - enemy.y);
          roleBase += Math.max(0, 7 - dClose) * 10 + (isDangerousCrew ? 30 : 0);
        }

        // Apply x10 live-enemy multiplier + Urban Breach bonus + +8000 Emergency HQ Defense!
        let sc = roleBase * 10;
        const distShot = Math.abs(u.x - enemy.x) + Math.abs(u.y - enemy.y);
        if (pv.isUrbanBreach) {
          sc += 18000 + (willKill ? 6000 : 0) + (enemy.suppressed ? 2000 : 0);
        } else if (u.typeId === 'ass' && eInBldg && distShot > 1 && !alreadyMoved && getAvailableMoveAp(u) >= 1 && getUtilityAp(u) >= 2) {
          // Don't waste `ass` turn shooting into 70% concrete from dist===2 when it can step adjacent & breach with grenades!
          sc = Math.min(sc, 145);
        }
        if (enemy.overwatchReady && !enemy.suppressed) {
          // Prioritize suppressing or eliminating active enemy Overwatch defenders in windows!
          sc += u.typeId === 'mor' ? 1400 : 520;
        }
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

    // B2b. Surgical Tactical Smoke (`smoke`): ONLY when unit has NO direct combat shot right now
    // AND an unsuppressed enemy Overwatch watcher threatens advancing vanguard (max 1 active friendly smoke cloud at once!)
    if (
      !u.acted &&
      !hasFriendlySmokeNow &&
      curUnitTargets.length === 0 &&
      CombatSystem.canUseSmoke?.(state, u) &&
      enemyMobileUnits.length > 0 &&
      (u.typeId === 'mor' || u.typeId === 'inf' || u.typeId === 'ass')
    ) {
      const smokeR = CombatSystem.getSmokeRange(state, u);
      const activeOwWatchers = visibleMobileEnemies.filter(
        (e) => e.overwatchReady && !e.suppressed && !MapEngine.isTileSmoked(state, e.x, e.y)
      );
      if (smokeR && activeOwWatchers.length > 0) {
        let bestSmoke = null;
        let bestSmokeSc = -1e9;
        for (const ow of activeOwWatchers) {
          const dDirect = Math.abs(u.x - ow.x) + Math.abs(u.y - ow.y);
          const candidateSpots = [];
          if (dDirect >= smokeR.minRange && dDirect <= smokeR.maxRange) {
            candidateSpots.push({ x: ow.x, y: ow.y, bonus: 140 });
          } else if (u.typeId === 'inf' || u.typeId === 'ass') {
            const stepX = ow.x === u.x ? 0 : (ow.x > u.x ? 1 : -1);
            const stepY = ow.y === u.y ? 0 : (ow.y > u.y ? 1 : -1);
            const fx = u.x + stepX;
            const fy = u.y + stepY;
            if (isInBounds(state, fx, fy) && (TERRAIN[getTile(state, fx, fy)?.type]?.cover || 0) <= 0) {
              candidateSpots.push({ x: fx, y: fy, bonus: 60 });
            }
          }
          const nearbyVanguard = vanguardSquads.filter(
            (v) => !v.moved && getAvailableMoveAp(v) >= 2 && Math.abs(v.x - ow.x) + Math.abs(v.y - ow.y) <= 5 && !MapEngine.isArmorShieldedAt(state, v, v.x, v.y)
          ).length;
          if (nearbyVanguard === 0) continue;
          for (const sp of candidateSpots) {
            const sc = 240 + nearbyVanguard * 55 + sp.bonus;
            if (sc > bestSmokeSc) {
              bestSmokeSc = sc;
              bestSmoke = sp;
            }
          }
        }
        if (bestSmoke && bestSmokeSc >= 320) {
          candidates.push({
            kind: 'smoke',
            unitId: u.uid,
            fromX: u.x,
            fromY: u.y,
            toX: bestSmoke.x,
            toY: bestSmoke.y,
            score: bestSmokeSc,
            actionLabelKey: 'autobattle.act_smoke'
          });
        }
      }
    }

    // B3. Sapper Engineer Actions in Tact 3 (`engineer_disarm` ahead of armor FIRST, `engineer_mine` <= 3 cap, `engineer_trench` only with >1 mobile enemies)
    if (ab.includes('clear_mine') && getUtilityAp(u) >= (GAME_CONSTANTS.DISARM_MINE_AP_COST || 1)) {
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

    if (
      ab.includes('lay_mine') &&
      mineAxis.miningAllowed &&
      enemyMobileUnits.length > 2 &&
      !(visibleMobileEnemies.length === 0 && (state.turn || 1) >= 7) &&
      getUtilityAp(u) >= (GAME_CONSTANTS.LAY_MINE_AP_COST || 2) &&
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
      getUtilityAp(u) >= (GAME_CONSTANTS.BUILD_TRENCH_AP_COST || 3) &&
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

    // Defer Pass 2 movement evaluation so ALL units' attacks/recon/smoke/engineering are scored FIRST!
    if (!alreadyMoved) {
      moveEvalQueue.push({ u, def, ab, rawAp, isDryAmmo, tileHere, curUnitTargets });
    }
  }

  // If Pass 1 already produced a live combat strike / HQ order / recon / smoke (score >= 220) and there is no HQ emergency,
  // only allow Pass 2 for Assault Urban Breach setup (`ass` with >=2 AP) or urgent dry-ammo resupply steps!
  // If Pass 1 already produced a live combat strike / HQ order / recon / smoke (score >= 220) and there is no HQ emergency,
  // only allow Pass 2 for Assault Urban Breach setup (`ass` with >=3 AP & within <=4 tiles of cover enemy) or urgent dry-ammo resupply!
  const bestPass1Score = candidates.reduce((mx, c) => Math.max(mx, c.score), -1e9);
  let coverEnemiesPre = turnCache?.coverEnemiesPre;
  if (!coverEnemiesPre) {
    coverEnemiesPre = [];
    for (let i = 0; i < visibleMobileEnemies.length; i++) {
      const ve = visibleMobileEnemies[i];
      const vt = state.grid[ve.y]?.[ve.x]?.type;
      if (vt === 'building' || vt === 'ruins' || vt === 'trench') coverEnemiesPre.push(ve);
    }
    if (turnCache) turnCache.coverEnemiesPre = coverEnemiesPre;
  }
  const hasVisibleCoverEnemy = coverEnemiesPre.length > 0;
  // Prioritize `ass` first in Pass 2 only in Tact 3 when a visible enemy sits in cover
  if (currentTact === 3 && hasVisibleCoverEnemy && moveEvalQueue.length > 1) {
    let firstAssIdx = -1;
    for (let i = 1; i < moveEvalQueue.length; i++) {
      if (moveEvalQueue[i].u.typeId === 'ass') { firstAssIdx = i; break; }
    }
    if (firstAssIdx > 0) {
      moveEvalQueue.sort((a, b) => (a.u.typeId === 'ass' ? 0 : 1) - (b.u.typeId === 'ass' ? 0 : 1));
    }
  }
  const canAssReachBreachQuick = (it) => {
    if (currentTact !== 3 || !hasVisibleCoverEnemy || bestPass1Score >= 14000) return false;
    if (it.u.typeId !== 'ass' || it.u.acted || it.isDryAmmo || getAvailableMoveAp(it.u) < 1 || getUtilityAp(it.u) < 2) return false;
    for (let i = 0; i < coverEnemiesPre.length; i++) {
      const ve = coverEnemiesPre[i];
      if (Math.abs(ve.x - it.u.x) + Math.abs(ve.y - it.u.y) <= 4) return true;
    }
    return false;
  };
  const pass2HighBar = !hqThreatEnemy && bestPass1Score >= 220;
  const runPass2Moves = !pass2HighBar || (bestPass1Score < 14000 && moveEvalQueue.some((it) => canAssReachBreachQuick(it) || (it.isDryAmmo && bestPass1Score < 500)));
  const armorShieldGrid = runPass2Moves ? getArmorShieldGrid() : null;
  // Precompute operator-leash frontline bounds ONCE for Pass 2 (eliminates millions of per-tile .filter() calls!)
  let leashFrontMaxProj = -Infinity;
  let leashFrontLeadY = Infinity;
  for (let i = 0; i < vanguardSquads.length; i++) {
    const v = vanguardSquads[i];
    const p = axis.project(v.x, v.y);
    if (p > leashFrontMaxProj) leashFrontMaxProj = p;
    if (v.y < leashFrontLeadY) leashFrontLeadY = v.y;
  }
  const leashPrecomp = {
    allAliveEnemies: allEnemies,
    liveMobileEnemies: enemyMobileUnits,
    frontCount: vanguardSquads.length,
    frontMaxProj: leashFrontMaxProj,
    frontLeadY: leashFrontLeadY
  };

  const cachedMoveByUid = turnCache && !opts.allowFallbackMove
    ? (turnCache.cachedMoveByUid || (turnCache.cachedMoveByUid = new Map()))
    : null;
  const mapW0 = state.width || 18;
  const mapH0 = state.height || 14;
  if (runPass2Moves && !turnCache?.occBits) {
    const ob = new Uint8Array(mapW0 * mapH0);
    for (let ui = 0; ui < (state.units || []).length; ui++) {
      const au = state.units[ui];
      if (au && au.alive && au.embarkedInId == null && au.x >= 0 && au.y >= 0 && au.x < mapW0 && au.y < mapH0) {
        ob[au.y * mapW0 + au.x] = 1;
      }
    }
    if (turnCache) turnCache.occBits = ob;
  }
  const occBitsPre = turnCache?.occBits || null;

  for (let qi = 0; runPass2Moves && qi < moveEvalQueue.length; qi++) {
    const { u, def, ab, rawAp, isDryAmmo, tileHere, curUnitTargets } = moveEvalQueue[qi];
    if (pass2HighBar && !(canAssReachBreachQuick(moveEvalQueue[qi]) || (isDryAmmo && bestPass1Score < 500))) {
      continue;
    }
    // Backline Anchor Hold Rule: if `mor`, `fpv`, `fpv_fiber` already has a target in range (or already fired)
    // from a safe tile, STAND STILL (never burn AP on idle maneuvers instead of shooting)!
    if (BACKLINE_ANCHOR_UNIT_SET.has(u.typeId) || FPV_OPERATOR_LEASH_UNIT_SET.has(u.typeId)) {
      if (curUnitTargets.length > 0 && !u.acted && !isDryAmmo) {
        continue;
      }
      leashPrecomp.unitEffRange = undefined;
      const curLeash = evaluateOperatorLeash(state, u, u.x, u.y, axis, leashPrecomp);
      if (curLeash.allowed && (curUnitTargets.length > 0 || u.acted)) {
        continue;
      }
    }

    // O(1) turnCache reuse for unchanged non-moving units in the same tact (turns O(N^2) Pass 2 into O(N)!)
    if (cachedMoveByUid && cachedMoveByUid.has(u.uid)) {
      const cm = cachedMoveByUid.get(u.uid);
      if (cm === null) {
        continue;
      }
      if (
        cm.fromX === u.x &&
        cm.fromY === u.y &&
        getAvailableMoveAp(u) >= (cm._cost || 0) - 1e-5 &&
        (!occBitsPre || occBitsPre[cm.toY * mapW0 + cm.toX] === 0)
      ) {
        candidates.push(cm);
        continue;
      }
      cachedMoveByUid.delete(u.uid);
    }

    const moves = MapEngine.getReachableTiles(state, u, { includePath: false }) || [];
    if (!moves.length) {
      if (cachedMoveByUid) cachedMoveByUid.set(u.uid, null);
      continue;
    }
    const movesCameFrom = moves._cameFrom || null;
    const movesWidth = moves._width || state.width || 18;
    if (turnCache && !turnCache.coverTiles) {
      const ct = [];
      for (let gy = 1; gy <= mapH0 - 3; gy++) {
        const row = state.grid[gy];
        if (!row) continue;
        for (let gx = 1; gx <= mapW0 - 2; gx++) {
          const tl = row[gx];
          if (!tl) continue;
          const tt = tl.type;
          if (tt === 'building' || tt === 'bunker' || tt === 'ruins' || tt === 'trench') {
            ct.push({ x: gx, y: gy, type: tt, bonus: tt === 'building' ? 42 : tt === 'bunker' ? 34 : 14 });
          }
        }
      }
      turnCache.coverTiles = ct;
    }
    const nearestBldg = (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'eng')
      ? _findNearestFreeBuilding(state, u.x, u.y, enemyAnchor, turnCache?.occBits || null, turnCache?.coverTiles || null)
      : null;
    let keyCross = null;
    if (u.typeId === 'eng' && mineAxis.miningAllowed) {
      if (turnCache && turnCache.keyCross !== undefined) {
        keyCross = turnCache.keyCross;
      } else {
        keyCross = _findKeyCrossroad(state, u.x, u.y, mineAxis);
        if (turnCache) turnCache.keyCross = keyCross;
      }
    }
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
    const mapW = state.width || 18;
    const curDistToEnemy = Math.hypot(u.x - enemyAnchor.x, u.y - enemyAnchor.y);
    const curManhattanToEnemy = Math.abs(u.x - enemyAnchor.x) + Math.abs(u.y - enemyAnchor.y);
    const hasEuclideanProgressMove = !hasLiveVisibleEnemyWithin5
      ? moves.some(
          (mv) => (mv.x !== u.x || mv.y !== u.y) && (curDistToEnemy - Math.hypot(mv.x - enemyAnchor.x, mv.y - enemyAnchor.y)) > 0.35
        )
      : true;
    const needsObjDist =
      ['inf', 'ass', 'eng', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId) &&
      ((!hasLiveVisibleEnemyWithin5 && (!hasEuclideanProgressMove || (state.turn || 1) >= 7 || endgameNoMobileEnemies)) ||
        ((endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 2 || (state.turn || 1) >= 7) && curUnitTargets.length === 0));
    const objDistMap = needsObjDist
      ? getCachedObjDistMap(u, areaClearNorthGoal.x, areaClearNorthGoal.y)
      : null;
    const hqPushDistMap = (endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 2) && targetStronghold && ['ass', 'inf', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId)
      ? getCachedObjDistMap(u, targetStronghold.x, targetStronghold.y)
      : null;
    const curPathDist = objDistMap ? objDistMap[u.y * mapW + u.x] : -1;
    const effRange = CombatSystem.getEffectiveAttackRange(state, u)?.maxRange || def.range || 3;
    leashPrecomp.unitEffRange = effRange;
    const minRUnit = def.minRange || 0;
    const needsLosUnit = !ab.includes('indirect') && def.category !== 'drone' && !['mor', 'mrl', 'fpv', 'fpv_fiber', 'bmb', 'aid'].includes(u.typeId);
    const isFpvMoveUnit = u.typeId === 'fpv_fiber' || u.typeId === 'fpv';
    const firePoolUnit = isFpvMoveUnit
      ? visibleEnemies
      : (visibleMobileEnemies.length > 0 ? visibleMobileEnemies : (endgameNoMobileEnemies ? enemyStrongholdNodes : []));
    const canEverFireAfterMove = !u.acted && !isDryAmmo && curUnitTargets.length === 0 && (def.damage || 0) > 0 && firePoolUnit.length > 0;
    const atkApReq = GAME_CONSTANTS.ATTACK_AP_COST || 2;
    const otherAlliedVehs = (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv')
      ? allAllies.filter((a) => a.uid !== u.uid && (a.typeId === 'tnk' || a.typeId === 'apc' || a.typeId === 'ifv'))
      : null;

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
    const holdAmbushLine = false;
    const needForwardPush =
      !holdAmbushLine &&
      !isDryAmmo &&
      !infCanFireFromCover &&
      curUnitTargets.length === 0 &&
      (endgameNoMobileEnemies || !hasLiveVisibleEnemyWithin5 || !anyAllyFireInSight || curManhattanToEnemy > effRange) &&
      curManhattanToEnemy > 1;

    let bestMove = null;
    let bestMoveScore = -1e9;

    const hasActiveVisibleOw = visibleMobileEnemies.some((e) => e.overwatchReady && !e.suppressed);
    const prevTile = opts.prevPosByUnit?.get?.(u.uid) || null;
    const recentTilesList = opts.recentPosByUnit?.get?.(u.uid) || null;
    const isStrictBackline = BACKLINE_ANCHOR_UNIT_SET.has(u.typeId);
    const isLeashedOperator = OPERATOR_LEASH_UNIT_SET.has(u.typeId);
    const reconFogStats = (u.typeId === 'rec' || u.typeId === 'uav') ? getReconFogCentroid() : null;
    const allyInfListForArmor = (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv')
      ? allAllies.filter((a) => ['inf', 'ass', 'eng'].includes(a.typeId))
      : null;

    const canFireFromCandidateTile = (mx, my, apAfter) => {
      if (!canEverFireAfterMove || apAfter < atkApReq) return false;
      for (let fi = 0; fi < firePoolUnit.length; fi++) {
        const fe = firePoolUnit[fi];
        const md = Math.abs(mx - fe.x) + Math.abs(my - fe.y);
        if (md >= minRUnit && md <= effRange && (!needsLosUnit || MapEngine.hasLos(state, mx, my, fe.x, fe.y))) {
          if (def.controlLink === 'radio' && def.category === 'drone') {
            const ewCheck = CombatSystem.isTargetJammedByEw?.(state, { ...u, x: mx, y: my }, fe.x, fe.y);
            if (ewCheck?.jammed) continue;
          }
          return true;
        }
      }
      return false;
    };

    // Hoist backtrack tiles & breachable cover enemies outside `for (const m of moves)` (zero per-tile closure alloc!)
    const rt0 = Array.isArray(recentTilesList) ? recentTilesList[0] : null;
    const rt1 = Array.isArray(recentTilesList) ? recentTilesList[1] : null;
    const rt2 = Array.isArray(recentTilesList) ? recentTilesList[2] : null;
    const ptx = prevTile ? prevTile.x : -999;
    const pty = prevTile ? prevTile.y : -999;
    const r0x = rt0 ? rt0.x : -999, r0y = rt0 ? rt0.y : -999;
    const r1x = rt1 ? rt1.x : -999, r1y = rt1 ? rt1.y : -999;
    const r2x = rt2 ? rt2.x : -999, r2y = rt2 ? rt2.y : -999;
    const breachCoverEnemies = (u.typeId === 'ass' && !u.acted && !isDryAmmo)
      ? visibleMobileEnemies.filter((ve) => {
          const vt = state.grid[ve.y]?.[ve.x]?.type;
          return vt === 'building' || vt === 'ruins' || vt === 'trench';
        })
      : null;
    const alreadyAdjBreachHere = Boolean(
      breachCoverEnemies && breachCoverEnemies.length > 0 &&
      breachCoverEnemies.some((ve) => Math.abs(ve.x - u.x) + Math.abs(ve.y - u.y) === 1)
    );
    const eAncX = enemyAnchor.x;
    const eAncY = enemyAnchor.y;

    for (const m of moves) {
      if (m.x === u.x && m.y === u.y) continue;
      // Anti-shuttle memory: never oscillate right back to any of the last 2 turn tiles (A -> B -> A or A -> B -> C -> A)!
      const isBacktrackTile =
        (m.x === ptx && m.y === pty) ||
        (m.x === r0x && m.y === r0y) ||
        (m.x === r1x && m.y === r1y) ||
        (m.x === r2x && m.y === r2y);
      const mt = state.grid[m.y]?.[m.x];
      if (!mt) continue;
      // Never walk onto detected enemy mines!
      if (mt.type === 'minefield' && mt.mineOwner !== 'player') continue;

      const cover = TERRAIN[mt.type]?.cover || 0;
      const isDestCover = mt.type === 'building' || mt.type === 'ruins' || mt.type === 'trench' || mt.type === 'bunker' || mt.type === 'forest';
      const canReceiveArmorShield = u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'eng';
      const isArmorShieldedMove = canReceiveArmorShield && armorShieldGrid[m.y * mapWPre + m.x] === 1;
      const isSmokedDest = MapEngine.isTileSmoked(state, m.x, m.y);
      const isArmoredMover = (def.armor || 0) > 0 || u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv';
      let owStepCount = 0;
      if (hasActiveVisibleOw) {
        if (cover <= 0 && !isArmorShieldedMove && !isSmokedDest) {
          owStepCount += queryOwThreatAt(m.x, m.y, isArmoredMover);
        }
        // Check intermediate tiles along path via O(1) lazy owThreat cache!
        if (movesCameFrom && m.key != null) {
          let tr = movesCameFrom[m.key];
          let trGuard = 0;
          const startK = u.y * movesWidth + u.x;
          while (tr !== -1 && tr !== startK && trGuard++ < 12) {
            if (!canReceiveArmorShield || armorShieldGrid[tr] === 0) {
              const wx = tr % movesWidth;
              owStepCount += queryOwThreatAt(wx, (tr - wx) / movesWidth, isArmoredMover);
            }
            tr = movesCameFrom[tr];
          }
        }
      }

      // HARD SURVIVABILITY GUARD #1: Sappers (`eng`) avoid exposed asphalt right next to unsuppressed direct shooters unless shielded
      if (u.typeId === 'eng' && hasLiveVisibleEnemyWithin5 && !endgameNoMobileEnemies && cover <= 0 && !isArmorShieldedMove && !isSmokedDest && isExposedOpenNearUnsuppressed(m.x, m.y, 2)) {
        continue;
      }

      // HARD SURVIVABILITY GUARD #2: Infantry & Assault only hold strong cover when they can ACTUALLY fire from cover!
      let isAdjBreachSetup = false;
      if (breachCoverEnemies && breachCoverEnemies.length > 0 && getUtilityAp(u) >= atkApReq) {
        for (let bi = 0; bi < breachCoverEnemies.length; bi++) {
          const ve = breachCoverEnemies[bi];
          if (Math.abs(ve.x - m.x) + Math.abs(ve.y - m.y) === 1) {
            isAdjBreachSetup = true;
            break;
          }
        }
      }
      if ((u.typeId === 'inf' || u.typeId === 'ass') && infCanFireFromCover && !isDestCover && !isArmorShieldedMove && !isSmokedDest && !isAdjBreachSetup) {
        continue;
      }

      // HARD ANTI-SHUTTLE GUARD: never step right back to recent tiles unless retreating from <4 enemy leash or dry-ammo resupply!
      const nextTruckMdCheck = nearestTruck ? (Math.abs(m.x - nearestTruck.x) + Math.abs(m.y - nearestTruck.y)) : Infinity;
      const isArmoredDry = u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv';
      const isDryStepToTruck = Boolean(
        isDryAmmo &&
        nearestTruck &&
        curTruckManhattan > AUTO_RESUPPLY_RADIUS &&
        nextTruckMdCheck < curTruckManhattan &&
        (isArmoredDry || !queryDirectFireAt(m.x, m.y))
      );

      // Backline Anchor (`mor`, `fpv`, `fpv_fiber`, `supply_truck`): HARD >= 4 tiles from EVERY alive enemy along ENTIRE path
      // AND forbid stepping onto exposed enemy-covered road avenues (`fpv_fiber` / `supply_truck`)!
      let operatorLeash = null;
      if (isStrictBackline) {
        if ((u.typeId === 'fpv_fiber' || u.typeId === 'supply_truck') && (mt.type === 'road' || mt.type === 'bridge') && queryDirectFireAt(m.x, m.y)) {
          continue;
        }
        operatorLeash = evaluateOperatorLeash(state, u, m.x, m.y, axis, leashPrecomp);
        if (!operatorLeash.allowed) continue;
        // Also ensure no intermediate waypoint dips < 4 tiles from any alive enemy (prevents Overwatch mid-path stop <4!)
        if (movesCameFrom && m.key != null) {
          let pathDipsClose = false;
          let tr = movesCameFrom[m.key];
          let trGuard = 0;
          const startK = u.y * movesWidth + u.x;
          while (tr !== -1 && tr !== startK && trGuard++ < 12 && !pathDipsClose) {
            const wx = tr % movesWidth;
            const wy = (tr - wx) / movesWidth;
            for (let ei = 0; ei < allEnemies.length; ei++) {
              const en = allEnemies[ei];
              if (Math.abs(wx - en.x) + Math.abs(wy - en.y) < 4) {
                pathDipsClose = true;
                break;
              }
            }
            tr = movesCameFrom[tr];
          }
          if (pathDipsClose) continue;
        }
      } else if (isLeashedOperator && !isDryStepToTruck) {
        operatorLeash = evaluateOperatorLeash(state, u, m.x, m.y, axis, leashPrecomp);
        if (!operatorLeash.allowed) continue;
      } else if (!isDryStepToTruck && isSecondEchelonUnit(u) && !DRONE_EXEMPT_SET.has(u.typeId)) {
        const chk = evaluateSecondEchelonMove(state, u, m.x, m.y, { smartHqAuto: true, axis, fogDistMap: getFogDistMap() });
        if (chk.forbidden) {
          const safelyBehindInf =
            chk.reason === 'too_close_to_fog' &&
            axis.frontUnitsCount > 0 &&
            axis.project(m.x, m.y) <= axis.frontlineMaxProj - 2.6 &&
            !queryDirectFireAt(m.x, m.y);
          if (!safelyBehindInf) continue;
        }
      }
      if (isBacktrackTile) {
        continue;
      }

      const dxEA = m.x - eAncX;
      const dyEA = m.y - eAncY;
      const dEnemy = Math.sqrt(dxEA * dxEA + dyEA * dyEA);
      const nextPathDist = objDistMap ? objDistMap[m.y * mapW + m.x] : -1;
      const rawPathProgress = (curPathDist > 0 && nextPathDist >= 0) ? (curPathDist - nextPathDist) : 0;
      const usePathEscape = !hasLiveVisibleEnemyWithin5 && (!hasEuclideanProgressMove || (state.turn || 1) >= 7 || endgameNoMobileEnemies);
      const pathProgress = usePathEscape ? rawPathProgress : 0;
      const progress = Math.max(curDistToEnemy - dEnemy, pathProgress);
      const threat = threatMap?.[m.y]?.[m.x] || 0;
      const hasPickup = Array.isArray(state.tacticalPickups) && state.tacticalPickups.length > 0 && Boolean(getPickupAt(state, m.x, m.y));
      // Lazy Move-and-Fire Same Turn check (zero per-tile closure allocation!)
      const apAfterMove = getUtilityAp(u);
      let _cfamCache = -1;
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
      } else if ((endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 4 || (state.turn || 1) >= 5) && ['ass', 'inf', 'par', 'tnk', 'apc', 'ifv'].includes(u.typeId) && curUnitTargets.length === 0) {
        // Decisive Combined-Arms Push along real walkable street/road toward priority enemy or HQ (prevents Turn 14+ stalls!)
        const pushTarget = (endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 2) ? (targetStronghold || enemyAnchor) : enemyAnchor;
        const pMap = (endgameNoMobileEnemies || mineAxis.enemyMobileGroundCount <= 2) ? (hqPushDistMap || objDistMap) : objDistMap;
        const curEndD = pMap ? pMap[u.y * mapW + u.x] : -1;
        const nextEndD = pMap ? pMap[m.y * mapW + m.x] : -1;
        const shProg = (curEndD > 0 && nextEndD >= 0)
          ? (curEndD - nextEndD)
          : (Math.hypot(u.x - pushTarget.x, u.y - pushTarget.y) - Math.hypot(m.x - pushTarget.x, m.y - pushTarget.y));
        const roadBonus = (u.typeId === 'tnk' || u.typeId === 'apc') && (mt.type === 'road' || mt.type === 'bridge') ? 32 : 0;
        const armorInfSync = allyInfListForArmor && allyInfListForArmor.length > 0
          ? (allyInfListForArmor.some((a) => Math.abs(a.x - m.x) + Math.abs(a.y - m.y) <= 2) ? 38 : 0)
          : 0;
        if (shProg > 0.1 || (_cfamCache === -1 ? (_cfamCache = canFireFromCandidateTile(m.x, m.y, apAfterMove) ? 1 : 0) : _cfamCache) === 1) {
          mSc = 225 + Math.min(8, Math.max(0, shProg)) * 42 + cover * 26 + roadBonus + armorInfSync - (hasLiveVisibleEnemyWithin5 ? threat * 4 : threat * 1.5);
        }
      } else if (u.typeId === 'rec' || u.typeId === 'uav') {
        if (reconAlreadyLoiteringOverRemaining) continue;
        let minAaEnemyMd = Infinity;
        let minAnyEnemyMd = Infinity;
        for (let ei = 0; ei < allEnemies.length; ei++) {
          const e = allEnemies[ei];
          const md = Math.abs(m.x - e.x) + Math.abs(m.y - e.y);
          if (md < minAnyEnemyMd) minAnyEnemyMd = md;
          const et = e.typeId;
          if ((et === 'sam' || et === 'aa' || et === 'hel' || et === 'apc' || et === 'ifv') && md < minAaEnemyMd) {
            minAaEnemyMd = md;
          }
        }
        if (minAaEnemyMd < 3 || minAnyEnemyMd < 2) continue;
        const curFog = _countFogAround(state, u.x, u.y, 4);
        const nextFog = _countFogAround(state, m.x, m.y, 4);

        const { fogSumX, fogSumY, fogCnt, northFogSumX, northFogSumY, northFogCnt } = reconFogStats;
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
        let nearestHvtForOp = null;
        let bestHvtScore = Infinity;
        for (let ei = 0; ei < visibleMobileEnemies.length; ei++) {
          const e = visibleMobileEnemies[ei];
          const sc = Math.abs(e.x - u.x) + Math.abs(e.y - u.y) - getHvtPriorityBonus(e) * 0.025;
          if (sc < bestHvtScore) {
            bestHvtScore = sc;
            nearestHvtForOp = e;
          }
        }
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
        const cfOp = (_cfamCache === -1 ? (_cfamCache = canFireFromCandidateTile(m.x, m.y, apAfterMove) ? 1 : 0) : _cfamCache) === 1;
        // For FPV/Fiber-FPV crews: strongly prioritize 1-2 AP repositioning tiles that leave >= 2 AP to fire THIS TURN
        // over burning all 4 AP on an idle maneuver that prevents launching a drone!
        if (cfOp || (nextGapErr < curGapErr && m.y <= u.y) || northGain > 0 || entersRange || fiberNearClose) {
          mSc =
            (isFpvOp ? 158 : 136) +
            Math.max(0, curGapErr - nextGapErr) * 32 +
            northGain * 16 +
            (entersRange ? 64 : 0) +
            (fiberNearClose ? 140 : 0) +
            (cfOp ? (isFpvOp ? 1150 : 260) : 0) +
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
        } else if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv') {
          const onRoad = mt.type === 'road' || mt.type === 'bridge' ? 42 : 0;
          const roadProg = Math.max(progress, rawPathProgress);
          const tooCloseVeh = allAllies.some(
            (a) => a.uid !== u.uid && ['tnk', 'apc', 'ifv'].includes(a.typeId) && Math.hypot(a.x - m.x, a.y - m.y) < 2.0
          );
          const allyInfList = allyInfListForArmor || [];
          const minAllyInfD = allyInfList.reduce((mn, a) => Math.min(mn, Math.abs(a.x - m.x) + Math.abs(a.y - m.y)), 99);
          const nearAllyInf = minAllyInfD === 1 ? 65 : minAllyInfD === 2 ? 28 : 0;
          const earlySoloPenalty = (state.turn || 1) <= 2 && allyInfList.length > 0 && minAllyInfD > 3 ? 115 : 0;
          mSc = 120 + roadProg * 30 + onRoad + nearAllyInf - (tooCloseVeh ? 55 : 0) - earlySoloPenalty - threat * (u.typeId === 'tnk' ? 4 : 8);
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
        } else if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv') {
          const onRoad = mt.type === 'road' || mt.type === 'bridge' ? 42 : 0;
          const roadProg = Math.max(progress, rawPathProgress);
          const allyInfList = allyInfListForArmor || [];
          const minAllyInfD = allyInfList.reduce((mn, a) => Math.min(mn, Math.abs(a.x - m.x) + Math.abs(a.y - m.y)), 99);
          const nearAllyInf = minAllyInfD === 1 ? 65 : minAllyInfD === 2 ? 28 : 0;
          const earlySoloPenalty = (state.turn || 1) <= 2 && allyInfList.length > 0 && minAllyInfD > 3 ? 115 : 0;
          mSc = 120 + roadProg * 30 + onRoad + nearAllyInf - earlySoloPenalty - threat * (u.typeId === 'tnk' ? 4 : 8);
        } else if (u.typeId === 'fpv_fiber' || u.typeId === 'fpv' || u.typeId === 'atg') {
          const idealDist = Math.max(4, effRange - 0.8);
          const distImprovement = Math.abs(curDistToEnemy - idealDist) - Math.abs(dEnemy - idealDist);
          mSc = 76 + distImprovement * 20 + cover * 28 - threat * 18;
        } else if (u.typeId === 'inf' || u.typeId === 'ass') {
          const holdBand = mt.type === 'building' || mt.type === 'trench' || mt.type === 'ruins';
          mSc = 68 + (holdBand ? 72 : 0) + Math.min(progress, 4) * 18 - threat * 12;
          if (hasLiveVisibleEnemyWithin5 && tileHere?.type === 'building' && !holdBand) mSc -= 95;
        } else {
          mSc = 35 + progress * 8 + cover * 24 - threat * 12;
        }
      } else if (dId === 'armor_spearhead') {
        if (u.typeId === 'tnk' || u.typeId === 'apc') {
          const onRoad = mt.type === 'road' || mt.type === 'bridge' ? 40 : 0;
          const roadProg = Math.max(progress, rawPathProgress);
          const tooCloseVeh = allAllies.some(
            (a) => a.uid !== u.uid && ['tnk', 'apc', 'ifv'].includes(a.typeId) && Math.hypot(a.x - m.x, a.y - m.y) < 2.0
          );
          const allyInfList = allyInfListForArmor || [];
          const minAllyInfD = allyInfList.reduce((mn, a) => Math.min(mn, Math.abs(a.x - m.x) + Math.abs(a.y - m.y)), 99);
          const nearAllyInf = minAllyInfD === 1 ? 58 : minAllyInfD === 2 ? 24 : 0;
          const earlySoloPenalty = (state.turn || 1) <= 2 && allyInfList.length > 0 && minAllyInfD > 3 ? 110 : 0;
          const clumpPenalty = tooCloseVeh ? 65 : 0;
          const crossfirePenalty = threat >= 2 ? threat * 10 : threat * 4;
          mSc = 112 + roadProg * 28 + onRoad + nearAllyInf + (hasPickup ? 48 : 0) - clumpPenalty - earlySoloPenalty - crossfirePenalty;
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

      // Anti-shuttle penalty for backtracking without retreat/ammo urgency
      if (isBacktrackTile && !operatorLeash?.isRetreat && !isDryStepToTruck) {
        mSc -= 420;
      }

      // Close-combat 4-unit synergy bonuses:
      // 1) Armor Shielding: inf/ass/eng stepping adjacent to friendly tnk/apc on open ground gets +35% defense & OW immunity!
      if (isArmorShieldedMove && cover <= 0) {
        mSc += 155;
      }
      // 2) Overwatch avoidance: heavy penalty for stepping into unsuppressed enemy Overwatch without armor/smoke!
      if (owStepCount > 0) {
        mSc -= owStepCount * (u.typeId === 'tnk' ? 28 : 165);
      }
      // 3) Urban Breach setup & active close-in: Assault (`ass`) aggressively closes on buildings/ruins/trenches
      //    occupied by enemy infantry (especially suppressed garrisons under smoke or armor shield), NEVER suiciding into active Overwatch!
      let isAdjBreachSuppressed = false;
      let breachApproachBonus = 0;
      if (breachCoverEnemies && breachCoverEnemies.length > 0 && !alreadyAdjBreachHere) {
        for (let bi = 0; bi < breachCoverEnemies.length; bi++) {
          const ve = breachCoverEnemies[bi];
          const dNow = Math.abs(ve.x - u.x) + Math.abs(ve.y - u.y);
          const dNext = Math.abs(ve.x - m.x) + Math.abs(ve.y - m.y);
          if (dNext === 1 && isAdjBreachSetup && ve.suppressed) {
            isAdjBreachSuppressed = true;
          }
          if (owStepCount === 0 && dNow <= 6 && dNext < dNow && dNext <= 4) {
            const gain = dNow - dNext;
            const suppBoost = ve.suppressed ? 240 : 95;
            const protectBoost = (isDestCover || isArmorShieldedMove || isSmokedDest) ? 180 : 0;
            const closeBonus = dNext === 1 ? 360 : dNext === 2 ? 190 : 0;
            const candBonus = 220 + gain * 90 + suppBoost + protectBoost + closeBonus;
            if (candBonus > breachApproachBonus) breachApproachBonus = candBonus;
          }
        }
      }
      if (isAdjBreachSetup && !alreadyAdjBreachHere && (owStepCount === 0 || isAdjBreachSuppressed || isDestCover || isArmorShieldedMove || isSmokedDest)) {
        mSc = Math.max(mSc, 200) + 14000 + (isAdjBreachSuppressed ? 2400 : 0) + ((isDestCover || isArmorShieldedMove || isSmokedDest) ? 650 : 0) - owStepCount * 1200;
      } else if (breachApproachBonus > 0 && !alreadyAdjBreachHere && (!pass2HighBar || bestPass1Score < 900)) {
        mSc = Math.max(mSc, 120) + breachApproachBonus;
      }

      if (mSc > 0 && canEverFireAfterMove && apAfterMove >= atkApReq) {
        const cfBonus = (u.typeId === 'inf' || u.typeId === 'ass') && cover <= 0 && !isArmorShieldedMove ? 75 : 220;
        // Skip expensive hasLos raycast if even WITH the move-and-fire bonus this tile cannot beat bestMoveScore!
        if (mSc + cfBonus + 30 > bestMoveScore && (_cfamCache === -1 ? (_cfamCache = canFireFromCandidateTile(m.x, m.y, apAfterMove) ? 1 : 0) : _cfamCache) === 1) {
          mSc += cfBonus;
        }
      }

      if (hasPickup && u.typeId !== 'mor' && u.typeId !== 'supply_truck') {
        mSc += 26;
      }

      // Anti-MLRS conga-line dispersal: zero-allocation loop (avoid stacking adjacent on open road while enemy MLRS/mortar lives)
      if (enemyHasAoe && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'eng') && cover <= 0) {
        let adjAllies = 0;
        for (let ai = 0; ai < allAllies.length; ai++) {
          const a = allAllies[ai];
          if (a.uid !== u.uid && a.typeId !== 'supply_truck' && Math.abs(a.x - m.x) + Math.abs(a.y - m.y) <= 1) adjAllies++;
        }
        if (adjAllies > 0) mSc -= adjAllies * 28;
      } else if (enemyHasAoe && isDryStepToTruck && isLeashedOperator) {
        let adjOps = 0;
        for (let ai = 0; ai < allAllies.length; ai++) {
          const a = allAllies[ai];
          if (a.uid !== u.uid && OPERATOR_LEASH_UNIT_SET.has(a.typeId) && Math.abs(a.x - m.x) + Math.abs(a.y - m.y) <= 1) adjOps++;
        }
        if (adjOps > 0) mSc -= adjOps * 35;
      }

      if (mSc > bestMoveScore) {
        bestMoveScore = mSc;
        bestMove = m;
      }
    }

    const minMoveThresh = opts.allowFallbackMove ? -500 : 22;
    if (bestMove && bestMoveScore > minMoveThresh) {
      const bestPath = bestMove.path || MapEngine.reconstructPathFromReachable?.(moves, bestMove.key) || null;
      const moveCand = {
        kind: 'move',
        unitId: u.uid,
        fromX: u.x,
        fromY: u.y,
        toX: bestMove.x,
        toY: bestMove.y,
        path: bestPath,
        _cost: Number(bestMove.cost) || 0,
        score: bestMoveScore,
        actionLabelKey: getTile(state, bestMove.x, bestMove.y)?.type === 'building'
          ? 'autobattle.act_enter_bldg'
          : 'autobattle.act_move'
      };
      if (cachedMoveByUid) cachedMoveByUid.set(u.uid, moveCand);
      candidates.push(moveCand);
      if (!hqThreatEnemy && bestPass1Score < 200 && bestMoveScore >= 75) {
        break;
      }
    } else if (cachedMoveByUid) {
      cachedMoveByUid.set(u.uid, null);
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}

// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Unit Lifecycle, Placement, Supply, XP & SIGINT/RER
// STRICT CORE RULE: 100% deterministic, JSON-serializable, zero DOM/UI strings.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  FACTIONS,
  CHASSIS,
  WEATHER,
  TERRAIN,
  VETERAN_TRAITS,
  UNIT_LIST,
  AI_DIFFICULTIES,
  getUnitType
} from './config.js';
import {
  nextRand,
  isInBounds,
  getTile,
  getUnitById,
  getUnitAt,
  getAliveUnits,
  addSummaryEvent
} from './state.js';
import { MapEngine, manhattanDist } from './map.js';

const CARDINAL_DIRS = Object.freeze([
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
]);

const TRAIT_PREFERENCES = Object.freeze({
  fpv: ['uav_master', 'deadeye_gunner'],
  fpv_fiber: ['uav_master', 'deadeye_gunner'],
  bmb: ['uav_master', 'deadeye_gunner'],
  rec: ['uav_master'],
  aid: ['uav_master', 'deadeye_gunner'],
  usv: ['uav_master', 'deadeye_gunner'],
  atg: ['atgm_ace', 'deadeye_gunner', 'urban_stalker'],
  hel: ['atgm_ace', 'deadeye_gunner'],
  eng: ['sapper_expert', 'urban_stalker', 'iron_commander'],
  ass: ['urban_stalker', 'iron_commander', 'deadeye_gunner'],
  inf: ['urban_stalker', 'iron_commander', 'deadeye_gunner'],
  par: ['urban_stalker', 'iron_commander', 'deadeye_gunner'],
  mor: ['counter_battery', 'iron_commander'],
  mrl: ['counter_battery', 'iron_commander'],
  tnk: ['iron_commander', 'deadeye_gunner', 'atgm_ace'],
  apc: ['iron_commander', 'deadeye_gunner'],
  tec: ['deadeye_gunner', 'iron_commander'],
  ew: ['iron_commander'],
  rer_station: ['iron_commander'],
  supply_truck: ['iron_commander'],
  for: ['iron_commander']
});

/**
 * Instantiate a clean, JSON-serializable unit object from UNIT_TYPES + faction modifiers.
 * @param {object} state
 * @param {string} typeId
 * @param {'player'|'enemy'} team
 * @param {number} x
 * @param {number} y
 * @returns {object}
 */
export function createUnit(state, typeId, team, x, y) {
  const uType = getUnitType(typeId);
  if (!uType) {
    throw new Error(`Unknown unit type: ${typeId}`);
  }

  const faction = team === 'player' ? state.playerFaction : state.aiFaction;
  const mods = FACTIONS[faction]?.modifiers || {};
  const isArmored = uType.armor > 0 || uType.category === 'armor';
  const maxHp = isArmored
    ? Math.round(uType.hp * (mods.armorBonus || 1.0))
    : uType.hp;

  const uid = state.nextUnitId++;

  return {
    uid,
    id: uid,
    typeId: uType.id,
    team,
    faction,
    x,
    y,
    alive: true,
    hp: maxHp,
    maxHp,
    ap: uType.ap,
    maxAp: uType.ap,
    ammo: uType.ammo,
    maxAmmo: uType.ammo,
    battery: uType.battery,
    maxBattery: uType.battery,
    resupplyCharges: uType.resupplyCharges ?? null,
    maxResupplyCharges: uType.resupplyCharges ?? null,
    status: 'combat_ready',
    inSupply: true,
    xp: 0,
    veteranRank: 0,
    traits: [],
    kills: 0,
    acted: false,
    moved: false,
    ewActive: false,
    spotted: false,
    concealedFor: { player: false, enemy: false },
    cargoIds: [],
    embarkedInId: null
  };
}

function normalizeSelectionList(selection) {
  if (!selection) return [];

  if (Array.isArray(selection)) {
    const out = [];
    for (const item of selection) {
      if (!item) continue;
      if (typeof item === 'string') {
        out.push({ id: item, n: 1 });
      } else {
        const typeId = item.id || item.typeId || item.template?.id;
        const count = item.n ?? item.count ?? 1;
        if (typeId && count > 0) {
          out.push({ id: typeId, n: count });
        }
      }
    }
    return out;
  }

  if (typeof selection === 'object') {
    if (Array.isArray(selection.units)) {
      return normalizeSelectionList(selection.units);
    }
    const out = [];
    for (const [key, val] of Object.entries(selection)) {
      if (typeof val === 'number' && val > 0 && getUnitType(key)) {
        out.push({ id: key, n: val });
      } else if (val && typeof val === 'object') {
        const typeId = val.id || val.typeId || val.template?.id || key;
        const count = val.n ?? val.count ?? 0;
        if (count > 0 && getUnitType(typeId)) {
          out.push({ id: typeId, n: count });
        }
      }
    }
    return out;
  }

  return [];
}

function buildDefaultBattlegroup(state, factionId, budget) {
  const pool = UNIT_LIST.filter(
    (u) => (u.faction === 'both' || u.faction === factionId) && !u.oneShot && u.id !== 'for'
  );
  const preferredOrder = [
    'inf',
    'atg',
    'fpv',
    'rec',
    'apc',
    'supply_truck',
    'mor',
    'ew',
    'fpv_fiber',
    'tnk',
    'tec',
    'rer_station',
    'eng',
    'ass'
  ];

  const counts = new Map();
  let spent = 0;

  // Seed core combined-arms backbone first
  for (const id of preferredOrder) {
    const t = getUnitType(id);
    if (!t || (t.faction !== 'both' && t.faction !== factionId)) continue;
    if (spent + t.cost <= budget) {
      counts.set(id, (counts.get(id) || 0) + 1);
      spent += t.cost;
    }
  }

  // Fill remaining budget deterministically
  let guard = 0;
  while (spent < budget && guard < 40) {
    guard++;
    const affordable = pool.filter((u) => u.cost <= budget - spent);
    if (affordable.length === 0) break;
    const pick = affordable[Math.floor(nextRand(state) * affordable.length)];
    counts.set(pick.id, (counts.get(pick.id) || 0) + 1);
    spent += pick.cost;
  }

  return Array.from(counts.entries()).map(([id, n]) => ({ id, n }));
}

function canPlaceOnTile(state, uType, team, x, y) {
  if (!isInBounds(state, x, y)) return false;
  if (getUnitAt(state, x, y)) return false;

  const tile = getTile(state, x, y);
  const terrain = tile ? TERRAIN[tile.type] : null;
  if (!tile || !terrain) return false;

  if (tile.type === 'minefield' && tile.mineOwner !== team) return false;

  const chassis = CHASSIS[uType.chassis || 'foot'];
  if (!chassis) return false;

  if (chassis.isNaval) {
    return tile.type === 'water' || tile.type === 'bridge';
  }
  if (chassis.isAir) {
    return tile.type !== 'water';
  }
  if (chassis.isVehicle) {
    return terrain.vehiclePassable;
  }
  return terrain.footPassable;
}

function scoreSpawnTile(state, uType, team, x, y, hub) {
  const tile = getTile(state, x, y);
  const h = state.height;
  const isPlayer = team === 'player';

  let score = 0;
  const distToFront = isPlayer ? h - 1 - y : y;

  // Artillery/support prefer rear; infantry/armor prefer forward lines
  if (uType.category === 'artillery' || uType.id === 'rec' || uType.id === 'rer_station') {
    score -= distToFront * 2;
  } else if (uType.id === 'supply_truck') {
    score += 20;
    if (hub) {
      score -= manhattanDist(x, y, hub.x, hub.y) * 5;
    }
  } else {
    score += distToFront * 3;
  }

  if (uType.id === 'supply_truck' || uType.chassis === 'wheeled' || uType.chassis === 'tracked') {
    if (tile.type === 'road') score += 16;
    if (tile.type === 'grass') score += 4;
  }

  if (uType.chassis === 'foot') {
    if (tile.type === 'trench') score += 18;
    else if (tile.type === 'bunker') score += 16;
    else if (tile.type === 'building') score += 14;
    else if (tile.type === 'forest') score += 12;
    else if (tile.type === 'ruins') score += 10;
  }

  if (uType.id === 'usv') {
    if (tile.type === 'water') score += 40;
    score -= Math.abs(y - Math.floor(h / 2)) * 2;
  }

  // Slight deterministic tiebreaker
  score += nextRand(state) * 0.5;
  return score;
}

function findSpawnTileForUnit(state, uType, team) {
  const w = state.width;
  const h = state.height;
  const hub = (state.supplyNodes || []).find((n) => n.team === team) || null;
  const isPlayer = team === 'player';

  const yStart = uType.chassis === 'naval' ? 0 : isPlayer ? Math.floor(h * 0.58) : 0;
  const yEnd = uType.chassis === 'naval' ? h - 1 : isPlayer ? h - 1 : Math.floor(h * 0.42);

  let best = null;
  let bestScore = -Infinity;

  for (let y = yStart; y <= yEnd; y++) {
    for (let x = 0; x < w; x++) {
      if (!canPlaceOnTile(state, uType, team, x, y)) continue;
      const sc = scoreSpawnTile(state, uType, team, x, y, hub);
      if (sc > bestScore) {
        bestScore = sc;
        best = { x, y };
      }
    }
  }

  if (best) return best;

  // Fallback across entire map if preferred deployment half was full
  for (let y = 0; y < h; y++) {
    const row = isPlayer ? h - 1 - y : y;
    for (let x = 0; x < w; x++) {
      if (canPlaceOnTile(state, uType, team, x, row)) {
        return { x, y: row };
      }
    }
  }

  return null;
}

function placeCuratedKyivForces(state, list, team) {
  const w = state.width;
  const h = state.height;
  if (w < 16 || h < 10) return list;

  const streamY = Math.floor(h * 0.45);
  const playerHubY = Math.min(h - 2, 10);

  const curated =
    team === 'enemy'
      ? {
          tnk: [[11, 2], [8, 2]],
          apc: [[10, 2], [6, 2]],
          ew: [[7, 2]],
          tec: [[12, 2]],
          inf: [[5, 2], [10, 1]],
          supply_truck: [[9, 2]],
          mrl: [[4, 1]],
          rec: [[6, 1]]
        }
      : {
          atg: [[12, streamY + 2], [5, streamY + 2]],
          inf: [[7, streamY + 2], [14, streamY + 2]],
          fpv: [[9, playerHubY - 1], [11, playerHubY - 1]],
          fpv_fiber: [[6, playerHubY - 1]],
          rec: [[8, playerHubY - 1]],
          mor: [[7, playerHubY]],
          supply_truck: [[4, playerHubY - 1]],
          rer_station: [[4, playerHubY]]
        };

  const remaining = [];
  for (const entry of list) {
    const uType = getUnitType(entry.id);
    if (!uType) continue;
    const slots = curated[entry.id] || [];
    let unplaced = 0;

    for (let i = 0; i < entry.n; i++) {
      let placed = false;
      while (slots.length > 0 && !placed) {
        const [sx, sy] = slots.shift();
        if (canPlaceOnTile(state, uType, team, sx, sy)) {
          state.units.push(createUnit(state, entry.id, team, sx, sy));
          placed = true;
        }
      }
      if (!placed) unplaced++;
    }

    if (unplaced > 0) {
      remaining.push({ id: entry.id, n: unplaced });
    }
  }

  return remaining;
}

/**
 * Scan nearby tiles around engineer/recon units of team and mark detected enemy minefields.
 * @param {object} state
 * @param {'player'|'enemy'} team
 */
export function detectNearbyMines(state, team) {
  const units = getAliveUnits(state, team);
  for (const u of units) {
    if (u.embarkedInId !== null) continue;
    const uType = getUnitType(u.typeId);
    const isSapper = u.typeId === 'eng' || uType?.abilities?.includes('clear_mine');
    if (!isSapper) continue;

    const radius = u.traits?.includes('sapper_expert')
      ? VETERAN_TRAITS.sapper_expert.mineDetectRadius || 2
      : 1;

    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > radius) continue;
        const nx = u.x + dx;
        const ny = u.y + dy;
        const tile = getTile(state, nx, ny);
        if (tile && tile.type === 'minefield' && tile.mineOwner !== team) {
          if (!Array.isArray(tile.mineDetectedBy)) tile.mineDetectedBy = [];
          if (!tile.mineDetectedBy.includes(team)) {
            tile.mineDetectedBy.push(team);
          }
        }
      }
    }
  }
}

/**
 * Spawn scenario or custom player & AI forces onto state.grid, then initialize
 * supply lines, SIGINT/RER bearings, mine detection, and fog of war.
 * @param {object} state
 * @param {any} [playerSelection=null]
 * @returns {object}
 */
export function spawnScenarioForces(state, playerSelection = null) {
  state.units = [];
  state.nextUnitId = 1;
  state.ewZones = [];
  state.rerBearings = [];
  state.spottedTiles = [];

  const scenario = state.scenario;
  let playerList = normalizeSelectionList(playerSelection);
  if (playerList.length === 0) {
    if (scenario?.presetForces?.player) {
      playerList = normalizeSelectionList(scenario.presetForces.player);
    } else {
      playerList = buildDefaultBattlegroup(
        state,
        state.playerFaction,
        state.budget || GAME_CONSTANTS.DEFAULT_BUDGET
      );
    }
  }

  const playerCost = playerList.reduce((sum, item) => {
    const t = getUnitType(item.id);
    return sum + (t ? t.cost * item.n : 0);
  }, 0);

  let enemyList = [];
  if (scenario?.presetForces?.enemy) {
    enemyList = normalizeSelectionList(scenario.presetForces.enemy);
  } else {
    const diffBonus = AI_DIFFICULTIES[state.aiDifficulty]?.budgetBonus || 0;
    const baseBudget = playerCost > 0 ? playerCost : (state.budget || GAME_CONSTANTS.DEFAULT_BUDGET);
    const aiBudget = baseBudget + diffBonus;
    enemyList = buildDefaultBattlegroup(state, state.aiFaction, aiBudget);
  }

  if (state.scenarioId === 'kyiv_highway_2022') {
    playerList = placeCuratedKyivForces(state, playerList, 'player');
    enemyList = placeCuratedKyivForces(state, enemyList, 'enemy');
  }

  for (const [team, list] of [
    ['player', playerList],
    ['enemy', enemyList]
  ]) {
    for (const entry of list) {
      const uType = getUnitType(entry.id);
      if (!uType) continue;
      for (let i = 0; i < entry.n; i++) {
        const pos = findSpawnTileForUnit(state, uType, team);
        if (pos) {
          state.units.push(createUnit(state, entry.id, team, pos.x, pos.y));
        }
      }
    }
  }

  detectNearbyMines(state, 'player');
  detectNearbyMines(state, 'enemy');
  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);

  return state;
}

/**
 * Move unit to (tx, ty) using A* pathfinding (or pathOverride), checking mud bogging and enemy mines.
 * @param {object} state
 * @param {object} unit
 * @param {number} tx
 * @param {number} ty
 * @param {Array<{ x: number, y: number }>|null} [pathOverride=null]
 * @returns {{ ok: boolean, reasonKey: string|null, path: Array<{x:number,y:number}>, cost: number, bogged: boolean, mineTriggered: boolean, mineDamage: number, killed: boolean }}
 */
export function moveUnit(state, unit, tx, ty, pathOverride = null) {
  const fail = (reasonKey) => ({
    ok: false,
    reasonKey,
    path: [],
    cost: 0,
    bogged: false,
    mineTriggered: false,
    mineDamage: 0,
    killed: false
  });

  if (!unit || !unit.alive) return fail('hud.select_unit');
  if (unit.embarkedInId !== null) return fail('hud.mode_normal');
  const uType = getUnitType(unit.typeId);
  if (uType?.staticObj) return fail('hud.mode_normal');
  if (unit.status === 'immobilized') return fail('status.immobilized.desc');
  if (!isInBounds(state, tx, ty)) return fail('hud.mode_normal');

  if (unit.x === tx && unit.y === ty) {
    return {
      ok: true,
      reasonKey: null,
      path: [{ x: tx, y: ty }],
      cost: 0,
      bogged: false,
      mineTriggered: false,
      mineDamage: 0,
      killed: false
    };
  }

  const destOcc = getUnitAt(state, tx, ty);
  if (destOcc && destOcc.uid !== unit.uid) return fail('hud.mode_normal');

  let pathResult = null;
  if (Array.isArray(pathOverride) && pathOverride.length >= 2) {
    const fullCheck = MapEngine.findPath(state, unit, tx, ty);
    if (fullCheck.reachable && fullCheck.cost <= unit.ap + 1e-6) {
      pathResult = { reachable: true, cost: fullCheck.cost, path: pathOverride };
    }
  } else {
    pathResult = MapEngine.findPath(state, unit, tx, ty);
  }

  // Turn 1 airborne paradrop fallback when target is unreachable by foot or outside AP
  const canParadrop =
    !pathOverride &&
    uType?.abilities?.includes('paradrop') &&
    !unit.moved &&
    state.turn === 1 &&
    unit.ap >= GAME_CONSTANTS.PARADROP_AP_COST &&
    (!pathResult || !pathResult.reachable || pathResult.cost > unit.ap + 1e-6);

  if (canParadrop) {
    const drop = deployParatrooper(state, unit, tx, ty);
    if (!drop.ok) return fail(drop.reasonKey);
    return {
      ok: true,
      reasonKey: null,
      path: [
        { x: drop.fromX, y: drop.fromY },
        { x: tx, y: ty }
      ],
      cost: GAME_CONSTANTS.PARADROP_AP_COST,
      bogged: false,
      mineTriggered: drop.mineTriggered,
      mineDamage: drop.mineDamage,
      killed: drop.killed
    };
  }

  if (!pathResult || !pathResult.reachable || pathResult.cost > unit.ap + 1e-6) {
    return fail('hud.mode_normal');
  }

  unit.ap = Math.max(0, Math.round((unit.ap - pathResult.cost) * 100) / 100);
  const chassis = CHASSIS[uType?.chassis || 'foot'];
  const walkedPath = [];
  let mineTriggered = false;
  let mineDamage = 0;
  let killed = false;
  let bogged = false;

  for (const step of pathResult.path) {
    if (step.x === unit.x && step.y === unit.y) {
      walkedPath.push({ x: step.x, y: step.y });
      continue;
    }

    unit.x = step.x;
    unit.y = step.y;
    unit.moved = true;
    walkedPath.push({ x: step.x, y: step.y });

    if (unit.ewActive && Array.isArray(state.ewZones)) {
      const ewZone = state.ewZones.find((z) => z.unitId === unit.uid);
      if (ewZone) {
        ewZone.x = unit.x;
        ewZone.y = unit.y;
      }
    }

    const tile = getTile(state, step.x, step.y);
    if (
      !chassis?.isAir &&
      tile &&
      tile.type === 'minefield' &&
      tile.mineOwner &&
      tile.mineOwner !== unit.team
    ) {
      const dmg = TERRAIN.minefield.mineDamage || 60;
      unit.hp = Math.max(0, unit.hp - dmg);
      tile.type = 'crater';
      tile.hp = 0;
      tile.maxHp = 0;
      tile.mineOwner = null;
      tile.mineDetectedBy = [];
      tile.scorched = true;
      state.stats.minesTriggered = (state.stats.minesTriggered || 0) + 1;
      mineTriggered = true;
      mineDamage += dmg;

      addSummaryEvent(
        state,
        'summary.mine_hit',
        { unit: uType.nameKey, unitKey: uType.nameKey, damage: dmg },
        unit.team
      );

      if (unit.hp <= 0) {
        unit.alive = false;
        killed = true;
        handleCarrierDestroyedCargo(state, unit);
      }
      break;
    }
  }

  // Mud thaw bogging roll if surviving unit ended on non-road ground
  if (unit.alive && !killed && !mineTriggered && state.weather === 'mud_thaw') {
    const endTile = getTile(state, unit.x, unit.y);
    const endTerrain = endTile ? TERRAIN[endTile.type] : null;
    if (
      WEATHER.mud_thaw.mudBogging &&
      chassis &&
      chassis.bogChanceInMud > 0 &&
      endTerrain &&
      !endTerrain.isRoad
    ) {
      if (nextRand(state) < chassis.bogChanceInMud) {
        unit.status = 'immobilized';
        unit._recoverTurn = state.turn + 2;
        bogged = true;
        addSummaryEvent(
          state,
          'summary.bogged_down',
          { unit: uType.nameKey, unitKey: uType.nameKey },
          unit.team
        );
      }
    }
  }

  detectNearbyMines(state, unit.team);
  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);

  return {
    ok: true,
    reasonKey: null,
    path: walkedPath,
    cost: pathResult.cost,
    bogged,
    mineTriggered,
    mineDamage,
    killed
  };
}

function handleCarrierDestroyedCargo(state, carrier) {
  if (!Array.isArray(carrier.cargoIds) || carrier.cargoIds.length === 0) return;
  for (const pUid of carrier.cargoIds) {
    const passenger = getUnitById(state, pUid);
    if (passenger && passenger.alive) {
      passenger.hp = 0;
      passenger.alive = false;
      passenger.embarkedInId = null;
    }
  }
  carrier.cargoIds = [];
}

/**
 * Deploy paratrooper unit anywhere passable and unoccupied on Turn 1.
 * @param {object} state
 * @param {object} unit
 * @param {number} tx
 * @param {number} ty
 * @returns {{ ok: boolean, reasonKey: string|null, fromX?: number, fromY?: number, mineTriggered?: boolean, mineDamage?: number, killed?: boolean }}
 */
export function deployParatrooper(state, unit, tx, ty) {
  if (!unit || !unit.alive) return { ok: false, reasonKey: 'hud.select_unit' };
  const uType = getUnitType(unit.typeId);
  if (!uType?.abilities?.includes('paradrop')) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (state.turn !== 1 || unit.moved) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (unit.ap < GAME_CONSTANTS.PARADROP_AP_COST) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (!isInBounds(state, tx, ty) || getUnitAt(state, tx, ty)) {
    return { ok: false, reasonKey: 'hud.mode_paratroop' };
  }
  if (!Number.isFinite(MapEngine.getMoveCost(state, unit, tx, ty))) {
    return { ok: false, reasonKey: 'hud.mode_paratroop' };
  }

  const fromX = unit.x;
  const fromY = unit.y;
  unit.ap = Math.max(0, unit.ap - GAME_CONSTANTS.PARADROP_AP_COST);
  unit.x = tx;
  unit.y = ty;
  unit.moved = true;

  let mineTriggered = false;
  let mineDamage = 0;
  let killed = false;

  const tile = getTile(state, tx, ty);
  if (tile && tile.type === 'minefield' && tile.mineOwner && tile.mineOwner !== unit.team) {
    const dmg = TERRAIN.minefield.mineDamage || 60;
    unit.hp = Math.max(0, unit.hp - dmg);
    tile.type = 'crater';
    tile.hp = 0;
    tile.maxHp = 0;
    tile.mineOwner = null;
    tile.mineDetectedBy = [];
    tile.scorched = true;
    state.stats.minesTriggered = (state.stats.minesTriggered || 0) + 1;
    mineTriggered = true;
    mineDamage = dmg;
    addSummaryEvent(
      state,
      'summary.mine_hit',
      { unit: uType.nameKey, unitKey: uType.nameKey, damage: dmg },
      unit.team
    );
    if (unit.hp <= 0) {
      unit.alive = false;
      killed = true;
    }
  }

  detectNearbyMines(state, unit.team);
  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);

  return {
    ok: true,
    reasonKey: null,
    fromX,
    fromY,
    mineTriggered,
    mineDamage,
    killed
  };
}

/**
 * Embark an adjacent foot unit into a friendly APC or helicopter transport.
 * Embarked passengers move off-grid (-1, -1) until disembarkUnit so getUnitAt always resolves carrier.
 * @param {object} state
 * @param {object} passenger
 * @param {object} carrier
 * @returns {{ ok: boolean, reasonKey: string|null }}
 */
export function embarkUnit(state, passenger, carrier) {
  if (!passenger?.alive || !carrier?.alive) {
    return { ok: false, reasonKey: 'hud.select_unit' };
  }
  if (passenger.team !== carrier.team || passenger.uid === carrier.uid) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (passenger.embarkedInId !== null || (passenger.cargoIds?.length || 0) > 0) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }

  const pType = getUnitType(passenger.typeId);
  const cType = getUnitType(carrier.typeId);
  if (!pType || pType.chassis !== 'foot' || pType.staticObj) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (!cType || (cType.id !== 'apc' && cType.id !== 'hel')) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }

  if (!Array.isArray(carrier.cargoIds)) carrier.cargoIds = [];
  if (carrier.cargoIds.length >= 2) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (manhattanDist(passenger.x, passenger.y, carrier.x, carrier.y) > 1 || passenger.ap < 1) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }

  passenger.ap = Math.max(0, passenger.ap - 1);
  passenger.moved = true;
  passenger.embarkedInId = carrier.uid;
  passenger.x = -1;
  passenger.y = -1;
  carrier.cargoIds.push(passenger.uid);

  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);

  return { ok: true, reasonKey: null };
}

/**
 * Disembark a passenger from carrier onto an adjacent passable unoccupied tile (tx, ty).
 * @param {object} state
 * @param {object} carrier
 * @param {number} tx
 * @param {number} ty
 * @returns {{ ok: boolean, reasonKey: string|null, unitId?: number, mineTriggered?: boolean, killed?: boolean }}
 */
export function disembarkUnit(state, carrier, tx, ty) {
  if (!carrier?.alive || !Array.isArray(carrier.cargoIds) || carrier.cargoIds.length === 0) {
    return { ok: false, reasonKey: 'hud.select_unit' };
  }
  if (!isInBounds(state, tx, ty) || getUnitAt(state, tx, ty)) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (manhattanDist(carrier.x, carrier.y, tx, ty) !== 1) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }

  const pUid = carrier.cargoIds[carrier.cargoIds.length - 1];
  const passenger = getUnitById(state, pUid);
  if (!passenger || !passenger.alive) {
    carrier.cargoIds.pop();
    return { ok: false, reasonKey: 'hud.select_unit' };
  }
  if (!Number.isFinite(MapEngine.getMoveCost(state, passenger, tx, ty))) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }

  carrier.cargoIds.pop();
  passenger.embarkedInId = null;
  passenger.x = tx;
  passenger.y = ty;
  passenger.moved = true;

  let mineTriggered = false;
  let killed = false;
  const tile = getTile(state, tx, ty);
  if (tile && tile.type === 'minefield' && tile.mineOwner && tile.mineOwner !== passenger.team) {
    const dmg = TERRAIN.minefield.mineDamage || 60;
    const pType = getUnitType(passenger.typeId);
    passenger.hp = Math.max(0, passenger.hp - dmg);
    tile.type = 'crater';
    tile.hp = 0;
    tile.maxHp = 0;
    tile.mineOwner = null;
    tile.mineDetectedBy = [];
    tile.scorched = true;
    state.stats.minesTriggered = (state.stats.minesTriggered || 0) + 1;
    mineTriggered = true;
    addSummaryEvent(
      state,
      'summary.mine_hit',
      { unit: pType?.nameKey || passenger.typeId, unitKey: pType?.nameKey, damage: dmg },
      passenger.team
    );
    if (passenger.hp <= 0) {
      passenger.alive = false;
      killed = true;
    }
  }

  detectNearbyMines(state, carrier.team);
  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);

  return {
    ok: true,
    reasonKey: null,
    unitId: passenger.uid,
    mineTriggered,
    killed
  };
}

/**
 * Resupply ammo, UAV battery, and unbog immobilized friendly vehicles from a supply_truck.
 * @param {object} state
 * @param {object} truckUnit
 * @param {object} targetUnit
 * @returns {{ ok: boolean, reasonKey: string|null, ammoRestored: number, batteryRestored: number, unbogged: boolean }}
 */
export function resupplyUnit(state, truckUnit, targetUnit) {
  const fail = (reasonKey) => ({
    ok: false,
    reasonKey,
    ammoRestored: 0,
    batteryRestored: 0,
    unbogged: false
  });

  if (!truckUnit?.alive || !targetUnit?.alive) return fail('hud.select_unit');
  if (truckUnit.team !== targetUnit.team) return fail('hud.mode_resupply');

  const truckType = getUnitType(truckUnit.typeId);
  if (!truckType || (truckType.id !== 'supply_truck' && !truckType.abilities?.includes('resupply'))) {
    return fail('hud.mode_resupply');
  }
  if (truckUnit.ap < GAME_CONSTANTS.RESUPPLY_AP_COST) {
    return fail('hud.mode_resupply');
  }
  if (typeof truckUnit.resupplyCharges === 'number' && truckUnit.resupplyCharges <= 0) {
    return fail('hud.no_ammo');
  }

  const radius = truckType.supplyRadius || 2;
  if (manhattanDist(truckUnit.x, truckUnit.y, targetUnit.x, targetUnit.y) > radius) {
    return fail('hud.mode_resupply');
  }

  let ammoRestored = 0;
  let batteryRestored = 0;
  let unbogged = false;

  if (targetUnit.maxAmmo !== null && targetUnit.ammo < targetUnit.maxAmmo) {
    ammoRestored = targetUnit.maxAmmo - targetUnit.ammo;
    targetUnit.ammo = targetUnit.maxAmmo;
  }
  if (targetUnit.maxBattery !== null && targetUnit.battery < targetUnit.maxBattery) {
    batteryRestored = targetUnit.maxBattery - targetUnit.battery;
    targetUnit.battery = targetUnit.maxBattery;
  }
  if (targetUnit.status === 'immobilized') {
    targetUnit.status = targetUnit.inSupply ? 'combat_ready' : 'out_of_supply';
    delete targetUnit._recoverTurn;
    unbogged = true;
  }
  if (targetUnit.status === 'out_of_supply') {
    targetUnit.inSupply = true;
    targetUnit.status = 'combat_ready';
  }

  if (ammoRestored === 0 && batteryRestored === 0 && !unbogged) {
    return fail('hud.supply_ok');
  }

  truckUnit.ap = Math.max(0, truckUnit.ap - GAME_CONSTANTS.RESUPPLY_AP_COST);
  truckUnit.acted = true;
  if (typeof truckUnit.resupplyCharges === 'number') {
    truckUnit.resupplyCharges = Math.max(0, truckUnit.resupplyCharges - 1);
  }
  state.stats.resupplies = (state.stats.resupplies || 0) + 1;

  return {
    ok: true,
    reasonKey: null,
    ammoRestored,
    batteryRestored,
    unbogged
  };
}

/**
 * Award XP to unit, track kills, promote veteranRank, and unlock role-appropriate traits.
 * @param {object} state
 * @param {object} unit
 * @param {number} xpAmount
 * @param {boolean} [isKill=false]
 * @returns {{ promoted: boolean, newRank: number, newTrait: string|null, xp: number }}
 */
export function awardXp(state, unit, xpAmount, isKill = false) {
  if (!unit) {
    return { promoted: false, newRank: 0, newTrait: null, xp: 0 };
  }

  unit.xp = (unit.xp || 0) + Math.max(0, Math.round(xpAmount));
  if (isKill) {
    unit.kills = (unit.kills || 0) + 1;
  }

  let newRank = 0;
  for (const threshold of GAME_CONSTANTS.VETERAN_XP_THRESHOLDS) {
    if (unit.xp >= threshold) newRank++;
  }

  const promoted = newRank > (unit.veteranRank || 0);
  unit.veteranRank = newRank;
  let newTrait = null;

  if (!Array.isArray(unit.traits)) unit.traits = [];
  if (promoted && unit.traits.length < GAME_CONSTANTS.MAX_TRAITS_PER_UNIT) {
    const uType = getUnitType(unit.typeId);
    const candidates = TRAIT_PREFERENCES[unit.typeId] || [];
    for (const traitId of candidates) {
      const tDef = VETERAN_TRAITS[traitId];
      if (!tDef) continue;
      if (!unit.traits.includes(traitId)) {
        newTrait = traitId;
        break;
      }
    }

    if (!newTrait && uType) {
      for (const [traitId, tDef] of Object.entries(VETERAN_TRAITS)) {
        if (
          tDef.categories.includes(uType.category) &&
          !unit.traits.includes(traitId)
        ) {
          newTrait = traitId;
          break;
        }
      }
    }

    if (newTrait) {
      unit.traits.push(newTrait);
      const traitDef = VETERAN_TRAITS[newTrait];
      if (newTrait === 'iron_commander' && traitDef.maxHpMult) {
        const bonusHp = Math.round(unit.maxHp * (traitDef.maxHpMult - 1));
        unit.maxHp += bonusHp;
        if (unit.alive) unit.hp = Math.min(unit.maxHp, unit.hp + bonusHp);
      }
      addSummaryEvent(
        state,
        'summary.unit_promoted',
        {
          unit: uType?.nameKey || unit.typeId,
          unitKey: uType?.nameKey || unit.typeId,
          trait: traitDef.nameKey,
          traitKey: traitDef.nameKey
        },
        unit.team
      );
    }
  }

  return {
    promoted,
    newRank: unit.veteranRank,
    newTrait,
    xp: unit.xp
  };
}

/**
 * Passive SIGINT / RER triangulation scanning enemy radio emitters and EW stations
 * within rerRadius (even inside fog of war) and populating state.rerBearings.
 * @param {object} state
 * @returns {Array<object>}
 */
export function updateRerBearings(state) {
  const bearings = [];

  for (const team of ['player', 'enemy']) {
    const enemyTeam = team === 'player' ? 'enemy' : 'player';
    const observers = getAliveUnits(state, team).filter(
      (u) => u.typeId === 'rer_station' && u.embarkedInId === null
    );
    if (observers.length === 0) continue;

    const enemies = getAliveUnits(state, enemyTeam);
    for (const obs of observers) {
      const obsType = getUnitType(obs.typeId);
      const factionReachBonus = obs.faction === 'blue' ? 1 : 0;
      const rerRadius = (obsType?.rerRadius || 9) + factionReachBonus;

      for (const enemy of enemies) {
        if (enemy.embarkedInId !== null) continue;
        const eType = getUnitType(enemy.typeId);
        const radioEmit = eType?.signature?.radioEmit || 0;
        if (radioEmit <= 0 && !enemy.ewActive) continue;

        const dist = manhattanDist(obs.x, obs.y, enemy.x, enemy.y);
        if (dist > rerRadius) continue;

        let signalType = 'comms';
        if (enemy.ewActive || eType?.id === 'ew') {
          signalType = 'ew';
        } else if (eType?.category === 'drone' || eType?.category === 'recon') {
          signalType = 'uav_radio';
        }

        bearings.push({
          observerId: obs.id,
          targetId: enemy.id,
          team,
          tx: enemy.x,
          ty: enemy.y,
          bearingX: enemy.x,
          bearingY: enemy.y,
          signalType,
          signalStrength: enemy.ewActive ? 10 : radioEmit
        });
      }
    }
  }

  state.rerBearings = bearings;
  return bearings;
}

/**
 * Initialize a team's turn: decrement HQ cooldowns, clear own expired EW zones,
 * refresh supply lines, apply status AP penalties/recovery, drain/recharge UAV batteries,
 * and refresh RER bearings & fog of war.
 * @param {object} state
 * @param {'player'|'enemy'} team
 */
export function startTeamTurn(state, team) {
  const weather = WEATHER[state.weather] || WEATHER.clear;

  // Decrement HQ support cooldowns for this team
  const hqKey = team === 'enemy' ? (state.hqSupport?.enemy ? 'enemy' : 'ai') : team;
  const teamHq = state.hqSupport?.[hqKey];
  if (teamHq) {
    for (const asset of Object.values(teamHq)) {
      if (asset && asset.cooldownLeft > 0) {
        asset.cooldownLeft--;
      }
    }
  }

  // Expire this team's previous-turn EW zones so EW stations reactivate in Phase 0
  if (Array.isArray(state.ewZones)) {
    state.ewZones = state.ewZones.filter((z) => z.team !== team);
  }
  for (const u of getAliveUnits(state, team)) {
    u.ewActive = false;
  }

  // Clear stale 'spotted' markers on opposing units from last turn cycle
  const otherTeam = team === 'player' ? 'enemy' : 'player';
  for (const opp of getAliveUnits(state, otherTeam)) {
    opp.spotted = false;
  }

  // Update supply connectivity first so AP and battery logic see current inSupply
  MapEngine.updateSupplyLines(state);

  const teamUnits = getAliveUnits(state, team);
  for (const unit of teamUnits) {
    const uType = getUnitType(unit.typeId);

    // Process temporary suppressed / immobilized lifecycle
    if (unit.status === 'suppressed' || unit.status === 'immobilized') {
      if (unit._recoverTurn && state.turn >= unit._recoverTurn) {
        unit.status = unit.inSupply ? 'combat_ready' : 'out_of_supply';
        delete unit._recoverTurn;
      } else if (!unit._recoverTurn) {
        unit._recoverTurn = state.turn + 1;
      }
    }

    // Reset action points with tactical penalties
    let nextAp = unit.maxAp;
    if (unit.status === 'suppressed') {
      nextAp = Math.max(
        unit.maxAp > 0 ? 1 : 0,
        nextAp - GAME_CONSTANTS.SUPPRESSED_AP_PENALTY
      );
    }
    if (!unit.inSupply && unit.maxAp > 0) {
      nextAp = Math.max(1, nextAp - GAME_CONSTANTS.OUT_OF_SUPPLY_AP_PENALTY);
    }
    if (unit.status === 'immobilized') {
      // Immobilized units cannot move (0 move tiles) but keep limited turret/fire AP if applicable
      nextAp = Math.min(nextAp, unit.maxAp);
    }

    unit.ap = nextAp;
    unit.acted = false;
    unit.moved = false;

    // UAV / electronic battery drain & recharge
    if (
      unit.maxBattery !== null &&
      unit.maxBattery !== undefined &&
      !uType?.oneShot
    ) {
      const extraDrain = weather.droneBatteryDrainExtra || 0;
      if (unit.inSupply) {
        const netCharge = Math.max(1, 2 - extraDrain);
        unit.battery = Math.min(unit.maxBattery, (unit.battery ?? 0) + netCharge);
      } else {
        let drain = 1 + extraDrain;
        if (
          unit.traits?.includes('uav_master') &&
          nextRand(state) < (VETERAN_TRAITS.uav_master.batterySaveChance || 0.5)
        ) {
          drain = Math.max(0, drain - 1);
        }
        unit.battery = Math.max(0, (unit.battery ?? 0) - drain);
      }
    }

    // Supply truck replenishes cargo when connected to rear hub
    if (
      unit.typeId === 'supply_truck' &&
      unit.inSupply &&
      unit.maxResupplyCharges !== null
    ) {
      unit.resupplyCharges = unit.maxResupplyCharges;
    }

    // Rear hub passive ammo top-off when parked right next to a friendly hub
    if (
      unit.inSupply &&
      unit.maxAmmo !== null &&
      unit.ammo < unit.maxAmmo
    ) {
      const nearHub = (state.supplyNodes || []).some(
        (n) => n.team === team && n.active && manhattanDist(unit.x, unit.y, n.x, n.y) <= 2
      );
      if (nearHub) {
        unit.ammo = Math.min(unit.maxAmmo, unit.ammo + 1);
      }
    }
  }

  detectNearbyMines(state, team);
  updateRerBearings(state);
  MapEngine.updateFog(state);
}

/**
 * Execute engineering & field fortification actions: trench, bunker, mobile fort,
 * mine laying, mine clearing, and immobilized vehicle field repair.
 * @param {object} state
 * @param {object} unit
 * @param {number} tx
 * @param {number} ty
 * @param {string} mode
 * @returns {{ ok: boolean, reasonKey: string|null, mode?: string, tx?: number, ty?: number, newTerrain?: string, repairedUnitId?: number }}
 */
export function executeEngineerAction(state, unit, tx, ty, mode) {
  if (!unit?.alive) return { ok: false, reasonKey: 'hud.select_unit' };
  if (!isInBounds(state, tx, ty)) return { ok: false, reasonKey: 'hud.mode_normal' };

  const tile = getTile(state, tx, ty);
  const uType = getUnitType(unit.typeId);
  if (!tile || !uType) return { ok: false, reasonKey: 'hud.mode_normal' };

  const dist = manhattanDist(unit.x, unit.y, tx, ty);
  const discount = unit.traits?.includes('sapper_expert')
    ? VETERAN_TRAITS.sapper_expert.engineerApDiscount || 1
    : 0;
  const apCostFor = (base) => Math.max(1, base - discount);
  const abilities = uType.abilities || [];

  if (mode === 'engineer_trench') {
    if (!abilities.includes('build_trench')) return { ok: false, reasonKey: 'hud.mode_normal' };
    if (dist > 1) return { ok: false, reasonKey: 'hud.mode_engineer_trench' };
    const occ = getUnitAt(state, tx, ty);
    if (occ && occ.uid !== unit.uid) return { ok: false, reasonKey: 'hud.mode_engineer_trench' };
    if (tile.type !== 'grass' && tile.type !== 'crater') {
      return { ok: false, reasonKey: 'hud.mode_engineer_trench' };
    }
    const cost = apCostFor(GAME_CONSTANTS.BUILD_TRENCH_AP_COST);
    if (unit.ap < cost) return { ok: false, reasonKey: 'hud.mode_engineer_trench' };

    tile.type = 'trench';
    tile.hp = TERRAIN.trench.hp;
    tile.maxHp = TERRAIN.trench.hp;
    unit.ap = Math.max(0, unit.ap - cost);
    unit.acted = true;
    state.stats.trenchesBuilt = (state.stats.trenchesBuilt || 0) + 1;
    MapEngine.updateFog(state);
    return { ok: true, reasonKey: null, mode, tx, ty, newTerrain: 'trench' };
  }

  if (mode === 'engineer_bunker') {
    if (!abilities.includes('build_bunker')) return { ok: false, reasonKey: 'hud.mode_normal' };
    if (dist > 1) return { ok: false, reasonKey: 'hud.mode_engineer_bunker' };
    const occ = getUnitAt(state, tx, ty);
    if (occ && occ.uid !== unit.uid) return { ok: false, reasonKey: 'hud.mode_engineer_bunker' };
    if (tile.type !== 'grass' && tile.type !== 'crater' && tile.type !== 'trench') {
      return { ok: false, reasonKey: 'hud.mode_engineer_bunker' };
    }
    const cost = apCostFor(GAME_CONSTANTS.BUILD_BUNKER_AP_COST);
    if (unit.ap < cost) return { ok: false, reasonKey: 'hud.mode_engineer_bunker' };

    tile.type = 'bunker';
    tile.hp = TERRAIN.bunker.hp;
    tile.maxHp = TERRAIN.bunker.hp;
    unit.ap = Math.max(0, unit.ap - cost);
    unit.acted = true;
    state.stats.bunkersBuilt = (state.stats.bunkersBuilt || 0) + 1;
    MapEngine.updateFog(state);
    return { ok: true, reasonKey: null, mode, tx, ty, newTerrain: 'bunker' };
  }

  if (mode === 'engineer_fort') {
    const canDeployFort =
      abilities.includes('deploy_bunker') || abilities.includes('build_bunker');
    if (!canDeployFort) return { ok: false, reasonKey: 'hud.mode_normal' };

    if (unit.typeId === 'for') {
      if (dist !== 0 || unit.acted) return { ok: false, reasonKey: 'hud.mode_engineer_fort' };
      if (tile.type !== 'grass' && tile.type !== 'crater' && tile.type !== 'trench' && tile.type !== 'ruins') {
        return { ok: false, reasonKey: 'hud.mode_engineer_fort' };
      }
      tile.type = 'bunker';
      tile.hp = TERRAIN.bunker.hp;
      tile.maxHp = TERRAIN.bunker.hp;
      unit.acted = true;
      state.stats.bunkersBuilt = (state.stats.bunkersBuilt || 0) + 1;
      MapEngine.updateFog(state);
      return { ok: true, reasonKey: null, mode, tx, ty, newTerrain: 'bunker' };
    }

    return executeEngineerAction(state, unit, tx, ty, 'engineer_bunker');
  }

  if (mode === 'engineer_mine') {
    if (!abilities.includes('lay_mine')) return { ok: false, reasonKey: 'hud.mode_normal' };
    if (dist !== 1 || getUnitAt(state, tx, ty)) {
      return { ok: false, reasonKey: 'hud.mode_engineer_mine' };
    }
    if (tile.type !== 'grass' && tile.type !== 'crater' && tile.type !== 'road') {
      return { ok: false, reasonKey: 'hud.mode_engineer_mine' };
    }
    const cost = apCostFor(GAME_CONSTANTS.LAY_MINE_AP_COST);
    if (unit.ap < cost) return { ok: false, reasonKey: 'hud.mode_engineer_mine' };

    tile.type = 'minefield';
    tile.hp = TERRAIN.minefield.hp;
    tile.maxHp = TERRAIN.minefield.hp;
    tile.mineOwner = unit.team;
    tile.mineDetectedBy = [unit.team];
    unit.ap = Math.max(0, unit.ap - cost);
    unit.acted = true;
    state.stats.minesLaid = (state.stats.minesLaid || 0) + 1;
    return { ok: true, reasonKey: null, mode, tx, ty, newTerrain: 'minefield' };
  }

  if (mode === 'engineer_disarm') {
    if (!abilities.includes('clear_mine')) return { ok: false, reasonKey: 'hud.mode_normal' };
    if (dist > 1 || tile.type !== 'minefield') {
      return { ok: false, reasonKey: 'hud.mode_engineer_disarm' };
    }
    const cost = apCostFor(GAME_CONSTANTS.DISARM_MINE_AP_COST);
    if (unit.ap < cost) return { ok: false, reasonKey: 'hud.mode_engineer_disarm' };

    tile.type = 'grass';
    tile.hp = 0;
    tile.maxHp = 0;
    tile.mineOwner = null;
    tile.mineDetectedBy = [];
    unit.ap = Math.max(0, unit.ap - cost);
    unit.acted = true;
    return { ok: true, reasonKey: null, mode, tx, ty, newTerrain: 'grass' };
  }

  if (mode === 'engineer_repair' || mode === 'repair') {
    const canRepair =
      unit.typeId === 'eng' ||
      abilities.includes('clear_mine') ||
      abilities.includes('build_bunker');
    if (!canRepair || dist > 1) return { ok: false, reasonKey: 'hud.mode_normal' };
    const target = getUnitAt(state, tx, ty);
    if (!target || target.team !== unit.team || target.status !== 'immobilized') {
      return { ok: false, reasonKey: 'hud.mode_normal' };
    }
    const cost = apCostFor(GAME_CONSTANTS.DISARM_MINE_AP_COST);
    if (unit.ap < cost) return { ok: false, reasonKey: 'hud.mode_normal' };

    target.status = target.inSupply ? 'combat_ready' : 'out_of_supply';
    delete target._recoverTurn;
    target.hp = Math.min(target.maxHp, target.hp + 10);
    unit.ap = Math.max(0, unit.ap - cost);
    unit.acted = true;
    return { ok: true, reasonKey: null, mode, tx, ty, repairedUnitId: target.uid };
  }

  return { ok: false, reasonKey: 'hud.mode_normal' };
}

export const UnitManager = Object.freeze({
  createUnit,
  spawnScenarioForces,
  moveUnit,
  deployParatrooper,
  embarkUnit,
  disembarkUnit,
  resupplyUnit,
  awardXp,
  updateRerBearings,
  startTeamTurn,
  executeEngineerAction,
  detectNearbyMines
});

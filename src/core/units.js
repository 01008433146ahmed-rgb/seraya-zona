// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Unit Lifecycle, Placement, Supply, XP & SIGINT/RER
// STRICT CORE RULE: 100% deterministic, JSON-serializable, zero DOM/UI strings.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  FACTIONS,
  CHASSIS,
  WEATHER,
  TIME_OF_DAY,
  TERRAIN,
  VETERAN_TRAITS,
  COMMANDER_TRAITS,
  COMMANDER_CALLSIGNS,
  COMMANDER_RANKS,
  ATTACHMENTS,
  K9_CALLSIGNS,
  UNIT_LIST,
  AI_DIFFICULTIES,
  DRILL_CONFIG,
  getUnitDrillPips,
  getUnitType,
  getScenarioDefaultRoster,
  unitHasThermal
} from './config.js';
import {
  createInitialState,
  nextRand,
  nextRandInt,
  isInBounds,
  getTile,
  getUnitById,
  getUnitAt,
  getAliveUnits,
  addSummaryEvent,
  syncTimeOfDay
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

export function getTeamCommander(state, team) {
  if (!state) return null;
  if (state.commanders && state.commanders[team]) {
    return state.commanders[team];
  }
  if (team === 'player' && state.leader) return state.leader;
  return null;
}

export function getCommanderTrait(state, team) {
  const cmd = getTeamCommander(state, team);
  return cmd?.traitId ? COMMANDER_TRAITS[cmd.traitId] || null : null;
}

function pickWeightedCommanderTrait(state, usedTraitIds, forceRare = false) {
  const all = Object.values(COMMANDER_TRAITS).filter((tr) => !usedTraitIds.includes(tr.id));
  if (!all.length) return Object.values(COMMANDER_TRAITS)[0];
  if (forceRare) {
    const rare = all.find((tr) => tr.rarity === 'rare');
    if (rare) return rare;
  }
  const totalWeight = all.reduce((s, tr) => s + (tr.weight || 10), 0);
  let r = nextRand(state) * totalWeight;
  for (const tr of all) {
    r -= tr.weight || 10;
    if (r <= 0) return tr;
  }
  return all[all.length - 1];
}

/**
 * Deterministically generate a pool of random commanders for pre-battle selection.
 * @param {object} state
 * @param {number} [count=3]
 * @returns {Array<object>}
 */
export function generateCommanderPool(state, count = GAME_CONSTANTS.COMMANDER_POOL_SIZE || 3) {
  const pool = [];
  const usedTraits = [];
  const usedCallsigns = [];
  const rerolls = state.commanderRerolls || 0;

  for (let i = 0; i < count; i++) {
    // Guarantee rare Future General appears on 2nd reroll if not rolled naturally yet
    const forceRare = i === 0 && rerolls > 0 && rerolls % 2 === 0;
    const trait = pickWeightedCommanderTrait(state, usedTraits, forceRare);
    usedTraits.push(trait.id);

    const availableCalls = COMMANDER_CALLSIGNS.filter((k) => !usedCallsigns.includes(k));
    const callPool = availableCalls.length ? availableCalls : COMMANDER_CALLSIGNS;
    const callsignKey = callPool[Math.floor(nextRand(state) * callPool.length)];
    usedCallsigns.push(callsignKey);

    const rankKey = COMMANDER_RANKS[Math.floor(nextRand(state) * COMMANDER_RANKS.length)];
    const seed = nextRandInt(state, 1000, 999999);

    pool.push({
      id: `cmd_${rerolls}_${i + 1}`,
      callsignKey,
      rankKey,
      traitId: trait.id,
      traitNameKey: trait.nameKey,
      traitDescKey: trait.descKey,
      rarity: trait.rarity,
      seed
    });
  }

  state.commanderPool = pool;
  if (!state.commanders) state.commanders = { player: null, enemy: null };
  if (!state.commanders.player && pool.length > 0) {
    state.commanders.player = JSON.parse(JSON.stringify(pool[0]));
    state.leader = state.commanders.player;
  }
  return pool;
}

/**
 * Reroll (rotate) the pre-battle pool of 3 commanders deterministically.
 * @param {object} state
 * @returns {Array<object>}
 */
export function rerollCommanderPool(state) {
  state.commanderRerolls = (state.commanderRerolls || 0) + 1;
  const pool = generateCommanderPool(state, GAME_CONSTANTS.COMMANDER_POOL_SIZE || 3);
  if (pool.length > 0) {
    selectCommander(state, 'player', pool[0]);
  }
  return pool;
}

/**
 * Assign a commander (by pool id or plain object) to a team.
 * @param {object} state
 * @param {'player'|'enemy'} team
 * @param {string|object} commanderOrId
 * @returns {object|null}
 */
export function selectCommander(state, team, commanderOrId) {
  if (!state) return null;
  if (!state.commanders) state.commanders = { player: null, enemy: null };

  let picked = null;
  if (typeof commanderOrId === 'string') {
    picked = (state.commanderPool || []).find((c) => c.id === commanderOrId) || null;
  } else if (commanderOrId && typeof commanderOrId === 'object' && commanderOrId.traitId) {
    picked = commanderOrId;
  }

  const clone = picked ? JSON.parse(JSON.stringify(picked)) : null;
  state.commanders[team] = clone;
  if (team === 'player') {
    state.leader = clone;
  }
  return clone;
}

export function canEquipAttachment(unit, attachmentId) {
  if (!unit || !ATTACHMENTS[attachmentId]) return false;
  const att = ATTACHMENTS[attachmentId];
  const uType = getUnitType(unit.typeId);
  if (!uType) return false;
  if (uType.oneShot || uType.staticObj) return false;
  if (!att.eligibleCategories.includes(uType.category)) return false;
  const current = Array.isArray(unit.attachments) ? unit.attachments : [];
  if (current.includes(attachmentId)) return false;
  if (current.length >= (GAME_CONSTANTS.MAX_ATTACHMENTS_PER_UNIT || 2)) return false;
  return true;
}

/**
 * Attach tactical equipment or K9 dog to a unit deterministically.
 * @param {object} state
 * @param {object} unit
 * @param {string} attachmentId
 * @returns {{ ok: boolean, attachmentId: string|null, dogCallsignKey: string|null, isBonya: boolean }}
 */
export function equipAttachment(state, unit, attachmentId) {
  if (!canEquipAttachment(unit, attachmentId)) {
    return { ok: false, attachmentId: null, dogCallsignKey: null, isBonya: false };
  }
  if (!Array.isArray(unit.attachments)) unit.attachments = [];
  unit.attachments.push(attachmentId);

  const att = ATTACHMENTS[attachmentId];
  let dogCallsignKey = unit.dogCallsignKey || null;
  let isBonya = false;

  if (att.grantsThermal) {
    unit.hasThermal = true;
  }

  if (attachmentId === 'k9_dog') {
    const roll = nextRand(state);
    if (roll < (att.easterEggChance || 0.18)) {
      dogCallsignKey = att.easterEggCallsignKey;
      isBonya = true;
    } else {
      dogCallsignKey = K9_CALLSIGNS[Math.floor(nextRand(state) * K9_CALLSIGNS.length)];
    }
    unit.dogCallsignKey = dogCallsignKey;
  }

  return { ok: true, attachmentId, dogCallsignKey, isBonya };
}

/**
 * Instantiate a clean, JSON-serializable unit object from UNIT_TYPES + faction & commander modifiers.
 * @param {object} state
 * @param {string} typeId
 * @param {'player'|'enemy'} team
 * @param {number} x
 * @param {number} y
 * @param {object} [options]
 * @returns {object}
 */
export function createUnit(state, typeId, team, x, y, options = {}) {
  const uType = getUnitType(typeId);
  if (!uType) {
    throw new Error(`Unknown unit type: ${typeId}`);
  }

  const faction = team === 'player' ? state.playerFaction : state.aiFaction;
  const mods = FACTIONS[faction]?.modifiers || {};
  const cmdTrait = getCommanderTrait(state, team);
  const isArmored = uType.armor > 0 || uType.category === 'armor';
  const maxHp = uType.isHq
    ? (GAME_CONSTANTS.HQ_BUNKER_HP || uType.hp || 250)
    : isArmored
      ? Math.round(uType.hp * (mods.armorBonus || 1.0))
      : uType.hp;

  let baseAp = uType.ap;
  if (baseAp > 0 && cmdTrait) {
    if (cmdTrait.infantryApBonus && uType.category === 'infantry') {
      baseAp += cmdTrait.infantryApBonus;
    }
    if (cmdTrait.transportApBonus && (uType.id === 'supply_truck' || uType.id === 'apc')) {
      baseAp += cmdTrait.transportApBonus;
    }
  }

  let baseBattery = uType.battery;
  if (baseBattery !== null && baseBattery !== undefined && !uType.oneShot && cmdTrait?.droneBatteryBonus) {
    if (uType.category === 'drone' || uType.category === 'recon') {
      baseBattery += cmdTrait.droneBatteryBonus;
    }
  }

  const uid = state.nextUnitId++;

  const unit = {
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
    ap: baseAp,
    maxAp: baseAp,
    ammo: uType.ammo,
    maxAmmo: uType.ammo,
    battery: baseBattery,
    maxBattery: baseBattery,
    resupplyCharges: uType.resupplyCharges ?? null,
    maxResupplyCharges: uType.resupplyCharges ?? null,
    deployCooldownLeft: uType.initialDeployCooldown || 0,
    hasThermal: Boolean(uType.hasThermal),
    status: 'combat_ready',
    hasWounded: false,
    woundedTimer: 0,
    woundedEvacuatedCount: 0,
    attachments: [],
    dogCallsignKey: null,
    inSupply: true,
    xp: 0,
    veteranRank: 0,
    traits: [],
    kills: 0,
    acted: false,
    moved: false,
    suppressed: false,
    overwatchUsedThisTurn: false,
    overwatchReady: false,
    smokeCooldown: 0,
    armorShielded: false,
    drill: Math.max(0, Math.min(100, Math.round(Number(options.drill) || 0))),
    entrenched: Boolean(options.entrenched),
    drilledThisTurn: false,
    ewActive: false,
    spotted: false,
    outOfSupplyTurns: 0,
    concealedFor: { player: false, enemy: false },
    cargoIds: [],
    embarkedInId: null
  };

  if (Array.isArray(options.attachments)) {
    for (const attId of options.attachments) {
      equipAttachment(state, unit, attId);
    }
  }

  return unit;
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

/**
 * Build a balanced combined-arms battlegroup tailored to faction & commander specialty.
 * ALWAYS guarantees a strong frontline guard (minimum 2 Infantry/Assault + 1 ATGM = >=3 frontline combat squads)
 * so NO commander preset (including EW Specialist) ever spawns as naked fragile antennas!
 */
export function buildCommanderBattlegroup(state, factionId, budget, commanderTraitId = null) {
  const isRed = factionId === 'red';
  const maxSupportCaps = { ew: 1, rer_station: 1, supply_truck: 1, rec: 1 };

  // Curated combined-arms rosters per faction & commander doctrine — ALL guarantee >= 2-3 frontline squads (inf/ass/atg)
  // AND symmetric combat power between BLUE & RED so equal-conditions skirmishes stay strictly balanced (45-55%)!
  const DOCTRINE_ROSTERS = {
    ew_specialist: isRed
      ? ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'ew', 'rer_station', 'fpv_fiber', 'fpv', 'mor', 'mor']
      : ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'ew', 'rer_station', 'fpv_fiber', 'fpv', 'mor', 'mor'],
    uav_ace: isRed
      ? ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'bmb', 'ew', 'ass', 'mor']
      : ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'bmb', 'ew', 'ass', 'mor'],
    artillery_master: isRed
      ? ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'mor', 'mor', 'fpv_fiber', 'fpv', 'ew']
      : ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'mor', 'mor', 'fpv_fiber', 'fpv', 'ew'],
    stormtrooper: isRed
      ? ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'bmb', 'ew']
      : ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'bmb', 'ew'],
    logistics_chief: isRed
      ? ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew']
      : ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew'],
    future_general: isRed
      ? ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew', 'bmb']
      : ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew', 'bmb']
  };

  const fallbackOrder = isRed
    ? ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv', 'apc', 'mor', 'ew', 'fpv_fiber', 'ass', 'tnk']
    : ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'ass', 'mor', 'ew', 'apc', 'eng'];

  const order = (commanderTraitId && DOCTRINE_ROSTERS[commanderTraitId]) || fallbackOrder;
  const counts = new Map();
  let spent = 0;

  for (const id of order) {
    const t = getUnitType(id);
    if (!t || (t.faction !== 'both' && t.faction !== factionId)) continue;
    const cap = maxSupportCaps[id];
    if (cap != null && (counts.get(id) || 0) >= cap) continue;
    if (spent + t.cost <= budget) {
      counts.set(id, (counts.get(id) || 0) + 1);
      spent += t.cost;
    }
  }

  // Spend leftover points only on combat units (never stacking extra naked EW/RER/supply trucks!)
  const combatFillers = ['inf', 'ass', 'atg', 'fpv_fiber', 'fpv', 'mor', 'eng', 'bmb'];
  let guard = 0;
  while (spent < budget && guard < 30) {
    guard++;
    const affordable = combatFillers
      .map((id) => getUnitType(id))
      .filter((u) => u && (u.faction === 'both' || u.faction === factionId) && u.cost > 0 && u.cost <= budget - spent);
    if (affordable.length === 0) break;
    const pick = state
      ? affordable[Math.floor(nextRand(state) * affordable.length)]
      : affordable[0];
    counts.set(pick.id, (counts.get(pick.id) || 0) + 1);
    spent += pick.cost;
  }

  return Array.from(counts.entries()).map(([id, n]) => ({ id, n }));
}

function buildDefaultBattlegroup(state, factionId, budget, commanderTraitId = null) {
  return buildCommanderBattlegroup(state, factionId, budget, commanderTraitId);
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
    if (uType.chassis === 'wheeled' && terrain.wheeledPassable === false) return false;
    return terrain.vehiclePassable;
  }
  return terrain.footPassable;
}

function scoreSpawnTile(state, uType, team, x, y, hub, placedAllies = null, teamTrucks = null) {
  const tile = state.grid[y]?.[x];
  const w = state.width;
  const h = state.height;
  const isPlayer = team === 'player';
  const cx = hub ? hub.x : Math.floor(w / 2);
  const cy = hub ? hub.y : (isPlayer ? h - 2 : 1);

  let score = 0;
  const distToFront = isPlayer ? h - 1 - y : y;

  // Artillery/support/EW prefer rear center near HQ so EW dome shields the core battlegroup & HQ on Turn 1!
  if (uType.category === 'artillery' || uType.id === 'rec' || uType.id === 'rer_station' || uType.id === 'ew') {
    score -= distToFront * 2;
    score -= Math.abs(x - cx) * 2.4;
  } else if (uType.id === 'supply_truck') {
    // Anchor the right/outer flank ~4-5 tiles from central HQ so its R=4 dome covers flank squads on Turn 1!
    const flankTargetX = Math.min(w - 3, cx + 4);
    const flankTargetY = isPlayer ? Math.max(0, h - 3) : Math.min(h - 1, 2);
    const hqDist = manhattanDist(x, y, cx, cy);
    score += 35;
    score -= manhattanDist(x, y, flankTargetX, flankTargetY) * 6;
    if (hqDist >= 3 && hqDist <= 6) score += 20;
    else if (hqDist > 7) score -= 120;
  } else {
    score += distToFront * 3;
  }

  // Hard Turn-1 supply guarantee: every starting squad (except air_high/naval) MUST sit inside HQ (R=5) or flank Supply Truck (R=4) dome!
  const hqRadius = GAME_CONSTANTS.HQ_SUPPLY_RADIUS || 5;
  const truckRadius = GAME_CONSTANTS.TRUCK_SUPPLY_RADIUS || 4;
  if (uType.id !== 'supply_truck' && uType.chassis !== 'naval' && uType.chassis !== 'air_high') {
    const hqDist = manhattanDist(x, y, cx, cy);
    const trucks = teamTrucks || (state.units || []).filter((u) => u.alive && u.team === team && u.typeId === 'supply_truck');
    let minTruckDist = 99;
    for (let ti = 0; ti < trucks.length; ti++) {
      const td = Math.abs(x - trucks[ti].x) + Math.abs(y - trucks[ti].y);
      if (td < minTruckDist) minTruckDist = td;
    }
    const inStartSupply = hqDist <= hqRadius || minTruckDist <= truckRadius;
    if (inStartSupply) {
      score += 340;
    } else {
      const excess = Math.min(hqDist - hqRadius, minTruckDist - truckRadius);
      score -= 340 + Math.max(1, excess) * 45;
    }
  }

  if (uType.id === 'supply_truck' || uType.chassis === 'wheeled' || uType.chassis === 'tracked') {
    if (tile.type === 'road') score += 16;
    if (tile.type === 'grass') score += 4;
  }

  if (uType.chassis === 'foot' || uType.chassis === 'uav_crew') {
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

  // Anti-cluster dispersion: keep >= 1-2 empty tiles between starting squads so one AoE salvo NEVER wipes 4-5 units!
  const alliesList = placedAllies || (state.units || []).filter((u) => u.alive && u.team === team);
  for (let ai = 0; ai < alliesList.length; ai++) {
    const ally = alliesList[ai];
    const d = Math.abs(x - ally.x) + Math.abs(y - ally.y);
    if (ally.typeId === 'hq_bunker') {
      if (d === 1 && uType.id !== 'inf' && uType.id !== 'ass') score -= 24;
      continue;
    }
    if (d === 1) score -= 135;
    else if (d === 2) score -= 24;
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
  const mapGen = state.scenario?.mapGen || 'random';
  const isUrban = mapGen === 'urban' || mapGen === 'siege';
  const isDefense = mapGen === 'defense';

  // Wide neutral buffer zone between armies on Turn 1 so enemy tanks NEVER reach our HQ on Turn 1!
  const playerBandTop = isUrban
    ? Math.max(0, h - 3)
    : isDefense
      ? Math.max(0, h - 4)
      : Math.max(Math.ceil(h * 0.68), h - 3);
  const enemyBandBottom = isUrban
    ? Math.min(h - 1, 2)
    : isDefense
      ? Math.min(h - 1, 2)
      : Math.min(Math.floor(h * 0.25), 2);

  const yStart = uType.chassis === 'naval' ? 0 : isPlayer ? playerBandTop : 0;
  const yEnd = uType.chassis === 'naval' ? h - 1 : isPlayer ? h - 1 : enemyBandBottom;

  const placedAllies = (state.units || []).filter((u) => u.alive && u.team === team);
  const teamTrucks = placedAllies.filter((u) => u.typeId === 'supply_truck');
  let best = null;
  let bestScore = -Infinity;

  for (let y = yStart; y <= yEnd; y++) {
    for (let x = 0; x < w; x++) {
      if (!canPlaceOnTile(state, uType, team, x, y)) continue;
      const sc = scoreSpawnTile(state, uType, team, x, y, hub, placedAllies, teamTrucks);
      if (sc > bestScore) {
        bestScore = sc;
        best = { x, y };
      }
    }
  }

  if (best) return best;

  // Fallback within own half first (prevents enemy tanks spawning behind player!)
  const halfStart = isPlayer ? Math.floor(h * 0.5) : 0;
  const halfEnd = isPlayer ? h - 1 : Math.floor(h * 0.5) - 1;
  for (let y = halfStart; y <= halfEnd; y++) {
    const row = isPlayer ? halfEnd - (y - halfStart) : y;
    for (let x = 0; x < w; x++) {
      if (canPlaceOnTile(state, uType, team, x, row)) {
        return { x, y: row };
      }
    }
  }

  // Last-resort fallback across entire map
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

function spawnTeamHqBunker(state, team) {
  const hqType = getUnitType('hq_bunker');
  if (!hqType) return null;

  const hub = (state.supplyNodes || []).find((n) => n.team === team && n.type === 'hub') || null;
  // Always anchor Field HQ near the CENTER of the team's rear strip so both flanks stay supplied
  const centerX = Math.floor(state.width / 2);
  const centerY = team === 'player' ? state.height - 2 : 1;
  let pos = null;

  if (canPlaceOnTile(state, hqType, team, centerX, centerY)) {
    pos = { x: centerX, y: centerY };
  } else {
    for (let r = 1; r <= 5 && !pos; r++) {
      for (let dy = -r; dy <= r && !pos; dy++) {
        for (let dx = -r; dx <= r && !pos; dx++) {
          if (Math.abs(dx) + Math.abs(dy) !== r) continue;
          const nx = centerX + dx;
          const ny = centerY + dy;
          if (team === 'player' && ny < state.height - 3) continue;
          if (team === 'enemy' && ny > 2) continue;
          if (canPlaceOnTile(state, hqType, team, nx, ny)) {
            pos = { x: nx, y: ny };
          }
        }
      }
    }
  }

  if (!pos) {
    pos = findSpawnTileForUnit(state, hqType, team);
  }

  if (!pos) return null;
  const hq = createUnit(state, 'hq_bunker', team, pos.x, pos.y);
  state.units.push(hq);
  if (hub) {
    hub.x = pos.x;
    hub.y = pos.y;
    hub.unitUid = hq.uid;
  }
  return hq;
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
          tnk: [[13, 1], [6, 1]],
          apc: [[10, 1], [4, 1]],
          ew: [[8, 1]],
          tec: [[15, 1]],
          inf: [[3, 2], [12, 2]],
          supply_truck: [[14, 0]],
          mrl: [[4, 0]],
          rec: [[7, 0]]
        }
      : {
          atg: [[12, streamY + 3], [8, streamY + 3]],
          inf: [[10, streamY + 3], [14, streamY + 3]],
          fpv: [[6, playerHubY - 1], [11, playerHubY - 1]],
          fpv_fiber: [[6, playerHubY]],
          rec: [[9, playerHubY - 1]],
          mor: [[8, playerHubY + 1]],
          supply_truck: [[13, playerHubY]],
          rer_station: [[11, playerHubY + 1]]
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
  const units = state.units;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.team !== team || u.embarkedInId !== null) continue;
    const isSapper = u.typeId === 'eng';
    const hasK9 = Array.isArray(u.attachments) && u.attachments.length > 0 && u.attachments.includes('k9_dog');
    if (!isSapper && !hasK9) continue;

    let radius = isSapper
      ? (u.traits?.includes('sapper_expert') ? (VETERAN_TRAITS.sapper_expert.mineDetectRadius || 2) : 1)
      : (ATTACHMENTS.k9_dog?.mineDetectRadius || 1);
    if (isSapper && hasK9) {
      radius = Math.max(radius, 2);
    }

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
 * Evacuate wounded personnel ("300-e") from an infantry unit, restoring partial HP and preserving veteran status.
 * @param {object} state
 * @param {object} unit
 * @param {string} [source='medevac']
 * @returns {{ ok: boolean, healed: number }}
 */
export function evacuateWounded(state, unit, source = 'medevac') {
  if (!state || !unit || !unit.alive || !unit.hasWounded) {
    return { ok: false, healed: 0 };
  }
  const uType = getUnitType(unit.typeId);
  const heal = Math.max(10, Math.round(unit.maxHp * (GAME_CONSTANTS.WOUNDED_EVAC_HEAL_RATIO || 0.35)));
  unit.hasWounded = false;
  unit.woundedTimer = 0;
  unit.woundedEvacuatedCount = (unit.woundedEvacuatedCount || 0) + 1;
  unit.hp = Math.min(unit.maxHp, unit.hp + heal);
  // EU4-style Drill Dilution: fresh unblooded reinforcements slightly dilute veteran cohesion!
  if ((unit.drill || 0) > 0) {
    const dil = Math.max(DRILL_CONFIG.REINFORCE_DILUTION_MIN, Math.round((heal / Math.max(1, unit.maxHp)) * 55));
    unit.drill = Math.max(0, Math.round((unit.drill || 0) - dil));
  }
  if (unit.status === 'concussed') {
    unit.status = unit.inSupply ? 'combat_ready' : 'out_of_supply';
    unit.suppressed = false;
    delete unit._recoverTurn;
  }
  if (state.stats) {
    state.stats.woundedEvacuated = (state.stats.woundedEvacuated || 0) + 1;
  }
  awardXp(state, unit, 15, false);
  addSummaryEvent(
    state,
    'summary.wounded_evacuated',
    { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId, source },
    unit.team
  );
  return { ok: true, healed: heal };
}

/**
 * Automatically evacuate a wounded unit if adjacent to friendly supply_truck, APC, helicopter, or rear supply hub.
 * @param {object} state
 * @param {object} unit
 * @returns {{ ok: boolean, healed: number }}
 */
export function tryAutoEvacuateWounded(state, unit) {
  if (!state || !unit || !unit.alive || !unit.hasWounded) {
    return { ok: false, healed: 0 };
  }
  if (unit.embarkedInId !== null) {
    return evacuateWounded(state, unit, 'carrier');
  }

  const nearHub = (state.supplyNodes || []).some(
    (n) => n.team === unit.team && n.active !== false && manhattanDist(unit.x, unit.y, n.x, n.y) <= 2
  );
  if (nearHub) {
    return evacuateWounded(state, unit, 'hub');
  }

  const allies = getAliveUnits(state, unit.team);
  const evacAlly = allies.find(
    (a) =>
      a.uid !== unit.uid &&
      a.embarkedInId === null &&
      (a.typeId === 'supply_truck' || a.typeId === 'apc' || a.typeId === 'hel') &&
      manhattanDist(unit.x, unit.y, a.x, a.y) <= 1
  );
  if (evacAlly) {
    return evacuateWounded(state, unit, evacAlly.typeId);
  }

  return { ok: false, healed: 0 };
}

function checkAdjacentEvacuationsForCarrier(state, carrier) {
  if (!carrier?.alive || carrier.embarkedInId !== null) return;
  if (carrier.typeId !== 'supply_truck' && carrier.typeId !== 'apc' && carrier.typeId !== 'hel') return;
  const allies = getAliveUnits(state, carrier.team);
  for (const ally of allies) {
    if (
      ally.uid !== carrier.uid &&
      ally.hasWounded &&
      ally.embarkedInId === null &&
      manhattanDist(carrier.x, carrier.y, ally.x, ally.y) <= 1
    ) {
      evacuateWounded(state, ally, carrier.typeId);
    }
  }
}

function applyCommanderHqPerks(state, team) {
  const trait = getCommanderTrait(state, team);
  if (!trait) return;
  const hqKey = team === 'enemy' ? (state.hqSupport?.enemy ? 'enemy' : 'ai') : team;
  const teamHq = state.hqSupport?.[hqKey];
  if (!teamHq) return;

  if (trait.hqSatelliteBonus && teamHq.hq_satellite) {
    teamHq.hq_satellite.charges += trait.hqSatelliteBonus;
  }
  if (trait.hqArtyCooldownDelta && teamHq.hq_artillery) {
    teamHq.hq_artillery.maxCooldown = Math.max(1, (teamHq.hq_artillery.maxCooldown || 3) + trait.hqArtyCooldownDelta);
  }
}

function applyLoadoutAttachments(state, team, loadoutMap = null) {
  const units = getAliveUnits(state, team);
  const map = loadoutMap && typeof loadoutMap === 'object' ? loadoutMap : {};
  let anyApplied = false;

  // Map format: { k9_dog: count, thermal_optics: count, trench_ew: count } OR { unitTypeId: [attId, ...] }
  for (const [key, val] of Object.entries(map)) {
    if (ATTACHMENTS[key] && typeof val === 'number' && val > 0) {
      let left = Math.floor(val);
      const sorted = [...units].sort((a, b) => {
        // Prefer sappers/infantry for K9, frontline units for thermal/EW
        const score = (u) => {
          if (key === 'k9_dog') return u.typeId === 'eng' ? 3 : u.typeId === 'inf' ? 2 : u.typeId === 'ass' ? 1 : 0;
          if (key === 'thermal_optics') return u.typeId === 'atg' ? 3 : u.typeId === 'inf' ? 2 : u.typeId === 'fpv' ? 2 : 1;
          return u.typeId === 'tnk' ? 3 : u.typeId === 'apc' ? 2 : u.typeId === 'inf' ? 2 : 1;
        };
        return score(b) - score(a);
      });
      for (const u of sorted) {
        if (left <= 0) break;
        if (equipAttachment(state, u, key).ok) {
          left--;
          anyApplied = true;
        }
      }
    } else if (Array.isArray(val)) {
      const matching = units.filter((u) => u.typeId === key);
      for (const attId of val) {
        const target = matching.find((u) => canEquipAttachment(u, attId));
        if (target && equipAttachment(state, target, attId).ok) {
          anyApplied = true;
        }
      }
    }
  }

  // Thematic default: if no custom loadout attachments specified for team, grant 1 K9 dog to lead sapper/infantry
  if (!anyApplied && Object.keys(map).length === 0) {
    const k9Host =
      units.find((u) => u.typeId === 'eng' && canEquipAttachment(u, 'k9_dog')) ||
      units.find((u) => u.typeId === 'inf' && canEquipAttachment(u, 'k9_dog')) ||
      units.find((u) => canEquipAttachment(u, 'k9_dog'));
    if (k9Host) {
      equipAttachment(state, k9Host, 'k9_dog');
    }
  }
}

/**
 * Spawn scenario or custom player & AI forces onto state.grid, then initialize
 * commanders, attachments, supply lines, SIGINT/RER bearings, mine detection, and fog of war.
 * @param {object} state
 * @param {any} [playerSelection=null]
 * @param {object|null} [loadoutOptions=null]
 * @returns {object}
 */
function placeTutorialForces(state) {
  const scId = state.scenarioId;
  if (scId === 'tut_1_fpv') {
    state.units.push(createUnit(state, 'inf', 'player', 6, 7));
    state.units.push(createUnit(state, 'rec', 'player', 4, 8));
    state.units.push(createUnit(state, 'fpv', 'player', 7, 7));
    state.units.push(createUnit(state, 'tnk', 'enemy', 6, 2));
    state.units.push(createUnit(state, 'inf', 'enemy', 8, 2));
    return true;
  }
  if (scId === 'tut_2_ew_supply') {
    const fiber = createUnit(state, 'fpv_fiber', 'player', 5, 7);
    fiber.ammo = 1; // Starts low so player experiences truck resupply (1/3 -> 3/3)!
    state.units.push(fiber);
    state.units.push(createUnit(state, 'mor', 'player', 6, 7));
    state.units.push(createUnit(state, 'ass', 'player', 6, 6));
    state.units.push(createUnit(state, 'supply_truck', 'player', 4, 7));

    const enemyEw = createUnit(state, 'ew', 'enemy', 4, 4);
    enemyEw.ewActive = true;
    state.units.push(enemyEw);
    state.ewZones.push({
      unitUid: enemyEw.uid,
      unitId: enemyEw.uid,
      team: 'enemy',
      x: enemyEw.x,
      y: enemyEw.y,
      radius: 4,
      turn: 1,
      turnsLeft: 2,
      active: true
    });
    state.units.push(createUnit(state, 'inf', 'enemy', 6, 4));
    return true;
  }
  if (scId === 'tut_3_night_hq') {
    // Tune enemy HQ bunker HP for a crisp 3-5 turn night-raid tutorial (requires real fire + missile, never a Turn-1 walk-in!)
    const enemyHq = state.units.find((u) => u.team === 'enemy' && u.typeId === 'hq_bunker');
    if (enemyHq) {
      enemyHq.maxHp = 240;
      enemyHq.hp = 240;
    }

    // Player task force staged 9-10 tiles south of Enemy HQ [6,1]
    state.units.push(createUnit(state, 'rec', 'player', 4, 10));
    state.units.push(createUnit(state, 'fpv_fiber', 'player', 5, 9));
    state.units.push(createUnit(state, 'ass', 'player', 6, 10, { attachments: ['thermal_optics'] }));
    state.units.push(createUnit(state, 'atg', 'player', 8, 10, { attachments: ['thermal_optics'] }));
    state.units.push(createUnit(state, 'supply_truck', 'player', 9, 11));

    // Enemy EW / Air-Defense shield next to HQ [6,1] (within 4t -> blocks cruise missiles by 90% until destroyed!)
    const enemyEw = createUnit(state, 'ew', 'enemy', 5, 3);
    enemyEw.ewActive = true;
    state.units.push(enemyEw);
    state.ewZones.push({
      unitUid: enemyEw.uid,
      unitId: enemyEw.uid,
      team: 'enemy',
      x: enemyEw.x,
      y: enemyEw.y,
      radius: 3,
      turn: 1,
      turnsLeft: 3,
      active: true
    });
    // Enemy APC entrenched directly on the highway choke point [6,5] blocking any rush toward HQ!
    state.units.push(createUnit(state, 'apc', 'enemy', 6, 5));
    return true;
  }
  return false;
}

export function spawnScenarioForces(state, playerSelection = null, loadoutOptions = null) {
  state.units = [];
  state.nextUnitId = 1;
  state.ewZones = [];
  state.rerBearings = [];
  state.intelContacts = [];
  state.spottedTiles = [];

  if (!state.commanders) state.commanders = { player: null, enemy: null };
  if (loadoutOptions?.commander) {
    selectCommander(state, 'player', loadoutOptions.commander);
  } else if (!state.commanders.player) {
    if (!state.commanderPool || state.commanderPool.length === 0) {
      generateCommanderPool(state);
    } else {
      selectCommander(state, 'player', state.commanderPool[0]);
    }
  }
  if (loadoutOptions?.enemyCommander) {
    selectCommander(state, 'enemy', loadoutOptions.enemyCommander);
  } else if (!state.commanders.enemy) {
    const enemyTrait = pickWeightedCommanderTrait(state, [], false);
    const callsignKey = COMMANDER_CALLSIGNS[Math.floor(nextRand(state) * COMMANDER_CALLSIGNS.length)];
    const rankKey = COMMANDER_RANKS[Math.floor(nextRand(state) * COMMANDER_RANKS.length)];
    selectCommander(state, 'enemy', {
      id: 'cmd_enemy_1',
      callsignKey,
      rankKey,
      traitId: enemyTrait.id,
      traitNameKey: enemyTrait.nameKey,
      traitDescKey: enemyTrait.descKey,
      rarity: enemyTrait.rarity,
      seed: nextRandInt(state, 1000, 999999)
    });
  }

  applyCommanderHqPerks(state, 'player');
  applyCommanderHqPerks(state, 'enemy');

  // Spawn destructible Field HQ Command Bunkers (КП) first in each side's rear
  spawnTeamHqBunker(state, 'player');
  if (!state.scenario?.noEnemyHq) {
    spawnTeamHqBunker(state, 'enemy');
  }

  if (state.scenario?.isTutorial && placeTutorialForces(state)) {
    detectNearbyMines(state, 'player');
    detectNearbyMines(state, 'enemy');
    MapEngine.updateSupplyLines(state);
    updateRerBearings(state);
    MapEngine.updateFog(state);
    updateIntelContacts(state);
    return state;
  }

  const scenario = state.scenario;
  let playerList = normalizeSelectionList(playerSelection);
  if (playerList.length === 0) {
    if (scenario?.presetForces?.player) {
      playerList = normalizeSelectionList(scenario.presetForces.player);
    } else {
      playerList = buildDefaultBattlegroup(
        state,
        state.playerFaction,
        state.budget || GAME_CONSTANTS.DEFAULT_BUDGET,
        state.commanders?.player?.traitId || null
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
    // Free Battle parity: keep AI budget equal to player's (no unfair army-size snowball; Hard AI wins via tactics/focusFire!)
    const rawDiffBonus = AI_DIFFICULTIES[state.aiDifficulty]?.budgetBonus || 0;
    const diffBonus = state.scenarioId === 'free_battle' ? Math.min(1, rawDiffBonus) : rawDiffBonus;
    const maxAllowedBudget = state.budget || GAME_CONSTANTS.DEFAULT_BUDGET;
    const baseBudget = playerCost > 0 ? Math.min(playerCost, maxAllowedBudget) : maxAllowedBudget;
    const aiBudget = baseBudget + diffBonus;
    enemyList = buildDefaultBattlegroup(
      state,
      state.aiFaction,
      aiBudget,
      state.commanders?.enemy?.traitId || null
    );
  }

  if (state.scenarioId === 'bridgehead_2026') {
    state.opStage = 1;
  }

  if (state.scenarioId === 'training_ground') {
    // Handcrafted 4-step Sister-Test Training Ground placement:
    // 1. Assault/Infantry Squad at [6,8] (1-click advance onto bridge overlook height [6,6]!)
    // 2. Fiber-FPV drone at [7,7] (under anti-drone net, range 4 reaches enemy tank [7,3] in 1 click!)
    // 3. Reserve Infantry at [8,7] (1-click Entrench/Drill to earn first Golden Pip!)
    // 4. Recon UAV at [9,6] (keeps enemy tank clearly visible across the bridge!)
    const uLead = createUnit(state, 'inf', 'player', 6, 8);
    uLead.trainingRole = 'lead_inf';
    const uRes = createUnit(state, 'inf', 'player', 8, 7);
    uRes.trainingRole = 'reserve_inf';
    const uFpv = createUnit(state, 'fpv_fiber', 'player', 7, 7);
    uFpv.trainingRole = 'fpv_striker';
    const uRec = createUnit(state, 'rec', 'player', 9, 6);
    uRec.trainingRole = 'spotter';
    const eTnk = createUnit(state, 'tnk', 'enemy', 7, 3);
    eTnk.hp = 68; // Guarantees a thrilling 1-strike 3D FPV kill on the bridgehead tank!
    eTnk.spotted = true;
    eTnk.trainingRole = 'target_tank';
    state.units.push(uLead, uRes, uFpv, uRec, eTnk);
    state.trainingStage = 1;
    playerList = [];
    enemyList = [];
  } else if (state.scenarioId === 'kyiv_highway_2022') {
    playerList = placeCuratedKyivForces(state, playerList, 'player');
    enemyList = placeCuratedKyivForces(state, enemyList, 'enemy');
  }

  for (const [team, rawList] of [
    ['player', playerList],
    ['enemy', enemyList]
  ]) {
    // Spawn supply_truck FIRST so its relay dome is known when dispersing flank squads
    const list = [...rawList].sort((a, b) => (a.id === 'supply_truck' ? -1 : b.id === 'supply_truck' ? 1 : 0));
    // Spawn supply_truck first so its flank dome is established before remaining squads pick tiles
    const orderedList = [
      ...list.filter((e) => e.id === 'supply_truck'),
      ...list.filter((e) => e.id !== 'supply_truck')
    ];
    for (const entry of orderedList) {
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

  const playerAtts = loadoutOptions?.attachments || state.loadoutAttachments || {};
  applyLoadoutAttachments(state, 'player', playerAtts);
  applyLoadoutAttachments(state, 'enemy', loadoutOptions?.enemyAttachments || {});

  detectNearbyMines(state, 'player');
  detectNearbyMines(state, 'enemy');
  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);
  updateIntelContacts(state);
  syncUnitTacticalStatuses(state);

  return state;
}

/**
 * Synchronize derived deterministic tactical flags (`suppressed`, `armorShielded`, `overwatchReady`)
 * on every alive unit so Core, AI, and UI share 100% identical state truth.
 */
// Zero-allocation scratch buffers reset at entry of syncUnitTacticalStatuses (100% pure & deterministic)
const _syncPArmorX = new Int16Array(64);
const _syncPArmorY = new Int16Array(64);
const _syncEArmorX = new Int16Array(64);
const _syncEArmorY = new Int16Array(64);
const _syncPPosX = new Int16Array(128);
const _syncPPosY = new Int16Array(128);
const _syncEPosX = new Int16Array(128);
const _syncEPosY = new Int16Array(128);

export function syncUnitTacticalStatuses(state) {
  if (!state || !Array.isArray(state.units)) return;
  const units = state.units;
  const n = units.length;
  let pArmN = 0;
  let eArmN = 0;
  let pPosN = 0;
  let ePosN = 0;
  for (let i = 0; i < n; i++) {
    const u = units[i];
    if (!u || !u.alive || u.embarkedInId !== null) continue;
    if (u.team === 'player') {
      if (pPosN < 128) {
        _syncPPosX[pPosN] = u.x;
        _syncPPosY[pPosN] = u.y;
        pPosN++;
      }
      if ((u.typeId === 'tnk' || u.typeId === 'apc') && pArmN < 64) {
        _syncPArmorX[pArmN] = u.x;
        _syncPArmorY[pArmN] = u.y;
        pArmN++;
      }
    } else {
      if (ePosN < 128) {
        _syncEPosX[ePosN] = u.x;
        _syncEPosY[ePosN] = u.y;
        ePosN++;
      }
      if ((u.typeId === 'tnk' || u.typeId === 'apc') && eArmN < 64) {
        _syncEArmorX[eArmN] = u.x;
        _syncEArmorY[eArmN] = u.y;
        eArmN++;
      }
    }
  }
  const grid = state.grid;
  const contactRange = GAME_CONSTANTS.ARMOR_SHIELD_CONTACT_RANGE || 6;
  for (let i = 0; i < n; i++) {
    const u = units[i];
    if (!u) continue;
    if (!u.alive || u.embarkedInId !== null) {
      u.suppressed = false;
      u.armorShielded = false;
      u.overwatchReady = false;
      continue;
    }
    const isSupp = u.status === 'suppressed' || u.status === 'concussed';
    u.suppressed = isSupp;
    const tid = u.typeId;
    let shielded = false;
    if (tid === 'inf' || tid === 'ass' || tid === 'eng') {
      const isPlayer = u.team === 'player';
      const ax = isPlayer ? _syncPArmorX : _syncEArmorX;
      const ay = isPlayer ? _syncPArmorY : _syncEArmorY;
      const aLen = isPlayer ? pArmN : eArmN;
      let adjArmor = false;
      for (let j = 0; j < aLen; j++) {
        if (Math.abs(u.x - ax[j]) + Math.abs(u.y - ay[j]) === 1) {
          adjArmor = true;
          break;
        }
      }
      if (adjArmor) {
        const ox = isPlayer ? _syncEPosX : _syncPPosX;
        const oy = isPlayer ? _syncEPosY : _syncPPosY;
        const oLen = isPlayer ? ePosN : pPosN;
        for (let k = 0; k < oLen; k++) {
          if (Math.abs(u.x - ox[k]) + Math.abs(u.y - oy[k]) <= contactRange) {
            shielded = true;
            break;
          }
        }
      }
    }
    u.armorShielded = shielded;
    let owReady = false;
    if (
      !isSupp &&
      !u.overwatchUsedThisTurn &&
      (tid === 'inf' || tid === 'ass' || tid === 'atg' || tid === 'tnk') &&
      (u.ammo === null || u.ammo === undefined || u.ammo > 0)
    ) {
      const tt = grid[u.y]?.[u.x]?.type;
      owReady = tid === 'tnk'
        ? tt !== 'water'
        : (tt === 'building' || tt === 'ruins' || tt === 'bunker' || tt === 'trench');
    }
    u.overwatchReady = owReady;
  }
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
  let precompStepCosts = null;
  if (Array.isArray(pathOverride) && pathOverride.length >= 2) {
    const p0 = pathOverride[0];
    const pEnd = pathOverride[pathOverride.length - 1];
    if (p0.x === unit.x && p0.y === unit.y && pEnd.x === tx && pEnd.y === ty) {
      let validOverride = true;
      let totalOverrideCost = 0;
      const scArr = new Array(pathOverride.length);
      scArr[0] = 0;
      for (let pi = 1; pi < pathOverride.length; pi++) {
        const prev = pathOverride[pi - 1];
        const cur = pathOverride[pi];
        if (Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y) !== 1) {
          validOverride = false;
          break;
        }
        const sc = MapEngine.getStepCost(state, unit, prev.x, prev.y, cur.x, cur.y);
        if (!Number.isFinite(sc)) {
          validOverride = false;
          break;
        }
        scArr[pi] = sc;
        totalOverrideCost = Math.round((totalOverrideCost + sc) * 100) / 100;
      }
      if (validOverride && totalOverrideCost <= unit.ap + 1e-6) {
        pathResult = { reachable: true, cost: totalOverrideCost, path: pathOverride };
        precompStepCosts = scArr;
      }
    }
    if (!pathResult) {
      const fullCheck = MapEngine.findPath(state, unit, tx, ty);
      if (fullCheck.reachable && fullCheck.cost <= unit.ap + 1e-6) {
        pathResult = { reachable: true, cost: fullCheck.cost, path: fullCheck.path };
      }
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

  const startAp = unit.ap;
  let apLeft = unit.ap;
  const chassis = CHASSIS[uType?.chassis || 'foot'];
  const walkedPath = [];
  let mineTriggered = false;
  let mineDamage = 0;
  let overwatchTriggered = false;
  let overwatchDamage = 0;
  const overwatchEvents = [];
  let killed = false;
  let bogged = false;
  let prevX = unit.x;
  let prevY = unit.y;
  let lastSafeUnoccupied = { x: unit.x, y: unit.y };

  const unitsArr = state.units;
  const selfUid = unit.uid;
  const isTileOccupiedByOther = (qx, qy) => {
    for (let ui = 0; ui < unitsArr.length; ui++) {
      const o = unitsArr[ui];
      if (o && o.alive && o.uid !== selfUid && o.embarkedInId === null && o.x === qx && o.y === qy) {
        return true;
      }
    }
    return false;
  };

  for (let stepIdx = 0; stepIdx < pathResult.path.length; stepIdx++) {
    const step = pathResult.path[stepIdx];
    if (step.x === unit.x && step.y === unit.y) {
      walkedPath.push({ x: step.x, y: step.y });
      continue;
    }

    const stepCost = precompStepCosts ? precompStepCosts[stepIdx] : MapEngine.getStepCost(state, unit, prevX, prevY, step.x, step.y);
    const curSharedWithAlly = isTileOccupiedByOther(unit.x, unit.y);
    if (!curSharedWithAlly && apLeft + 1e-6 < stepCost) {
      break;
    }
    apLeft = Math.max(0, Math.round((apLeft - stepCost) * 100) / 100);

    unit.x = step.x;
    unit.y = step.y;
    prevX = step.x;
    prevY = step.y;
    unit.moved = true;
    unit.entrenched = false;
    walkedPath.push({ x: step.x, y: step.y });

    if (!isTileOccupiedByOther(step.x, step.y)) {
      lastSafeUnoccupied = { x: step.x, y: step.y };
    }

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

    // Automatic Cover Overwatch: unsuppressed enemy inf/ass/atg in cover fires 1 reactive shot/turn
    // (50% weapon damage & -1 AP) when a ground unit steps onto an open unsmoked, unshielded tile within <=4 tiles & LOS.
    if (unit.alive && !killed && !chassis?.isAir && !chassis?.isNaval) {
      const owThreats = MapEngine.getOverwatchThreatsForTile(state, unit, step.x, step.y, { visibleOnly: false });
      if (owThreats.length > 0) {
        for (let oi = 0; oi < owThreats.length; oi++) {
          const thr = owThreats[oi];
          const watcher = getUnitById(state, thr.watcherId);
          if (!watcher || !watcher.alive || watcher.overwatchUsedThisTurn) continue;
          const wType = getUnitType(watcher.typeId);
          watcher.overwatchUsedThisTurn = true;
          watcher.overwatchReady = false;
          if (watcher.ammo !== null && watcher.ammo !== undefined) {
            watcher.ammo = Math.max(0, watcher.ammo - 1);
          }

          const dmg = thr.damage;
          const apPen = thr.apPenalty || 1;
          unit.hp = Math.max(0, unit.hp - dmg);
          apLeft = Math.max(0, Math.round((apLeft - apPen) * 100) / 100);
          overwatchTriggered = true;
          overwatchDamage += dmg;

          if (state.stats) {
            state.stats.overwatchShots = (state.stats.overwatchShots || 0) + 1;
            if ((watcher.typeId === 'inf' || watcher.typeId === 'ass') && unit.typeId === 'tnk') {
              state.stats.rifleOverwatchOnTank = (state.stats.rifleOverwatchOnTank || 0) + 1;
            }
            if (watcher.team === 'player') {
              state.stats.playerDamage = (state.stats.playerDamage || 0) + dmg;
              state.stats.playerUnitDamage = (state.stats.playerUnitDamage || 0) + dmg;
            } else {
              state.stats.enemyDamage = (state.stats.enemyDamage || 0) + dmg;
              state.stats.enemyUnitDamage = (state.stats.enemyUnitDamage || 0) + dmg;
            }
          }

          let owKilled = false;
          if (unit.hp <= 0) {
            unit.hp = 0;
            unit.alive = false;
            killed = true;
            owKilled = true;
            if (state.stats) {
              if (unit.team === 'enemy') state.stats.playerKills = (state.stats.playerKills || 0) + 1;
              else state.stats.enemyKills = (state.stats.enemyKills || 0) + 1;
            }
            handleCarrierDestroyedCargo(state, unit);
          }

          overwatchEvents.push({
            type: 'overwatch',
            watcherId: watcher.uid,
            watcherTypeId: watcher.typeId,
            fromX: watcher.x,
            fromY: watcher.y,
            toX: step.x,
            toY: step.y,
            targetId: unit.uid,
            damage: dmg,
            apLost: apPen,
            killed: owKilled
          });

          addSummaryEvent(
            state,
            'summary.overwatch_hit',
            {
              attacker: wType?.nameKey || watcher.typeId,
              target: uType?.nameKey || unit.typeId,
              damage: dmg
            },
            watcher.team
          );

          if (owKilled) break;
        }
        if (killed) break;
      }
    }
  }

  // Hard invariant: two alive ground units can NEVER end up standing on the same tile!
  if (unit.alive && !killed) {
    if (isTileOccupiedByOther(unit.x, unit.y)) {
      unit.x = lastSafeUnoccupied.x;
      unit.y = lastSafeUnoccupied.y;
    }
  }
  unit.ap = apLeft;
  const actualCost = Math.max(0, Math.round((startAp - apLeft) * 100) / 100);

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

  let evacuated = false;
  let hqCaptured = false;
  if (unit.alive && !killed) {
    if (unit.hasWounded) {
      evacuated = tryAutoEvacuateWounded(state, unit).ok;
    }
    if (unit.typeId === 'supply_truck' || unit.typeId === 'apc' || unit.typeId === 'hel') {
      checkAdjacentEvacuationsForCarrier(state, unit);
    }

    // Infantry can ONLY capture a critically crippled (<=15% HP) enemy Field HQ with ZERO living guards within 2 tiles!
    if (uType?.category === 'infantry' && !uType.staticObj) {
      const oppTeam = unit.team === 'player' ? 'enemy' : 'player';
      const enemyHq = getAliveUnits(state, oppTeam).find(
        (u) => u.typeId === 'hq_bunker' && manhattanDist(unit.x, unit.y, u.x, u.y) <= 1
      );
      if (enemyHq) {
        const maxHqHp = enemyHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450;
        const captureHpLimit = Math.floor(maxHqHp * (GAME_CONSTANTS.HQ_CAPTURE_MAX_HP_RATIO ?? 0.15));
        const guardRadius = GAME_CONSTANTS.HQ_CAPTURE_GUARD_RADIUS ?? 2;
        const guarded = getAliveUnits(state, oppTeam).some(
          (g) => g.uid !== enemyHq.uid && g.embarkedInId === null && manhattanDist(g.x, g.y, enemyHq.x, enemyHq.y) <= guardRadius
        );
        if (enemyHq.hp <= captureHpLimit && !guarded) {
          enemyHq.hp = 0;
          enemyHq.alive = false;
          enemyHq.captured = true;
          hqCaptured = true;
          addSummaryEvent(
            state,
            unit.team === 'player' ? 'summary.victory_hq_captured' : 'summary.defeat_hq_captured',
            {},
            unit.team
          );
        }
      }
    }
  }

  if (unit.typeId === 'eng' || (Array.isArray(unit.attachments) && unit.attachments.length > 0)) {
    detectNearbyMines(state, unit.team);
  }
  if (unit.typeId === 'supply_truck' || unit.typeId === 'hq_bunker') {
    MapEngine.updateSupplyLines(state, unit.team);
  } else {
    MapEngine.updateUnitSupplyQuick(state, unit);
  }
  updateRerBearings(state);
  MapEngine.updateFogForMovedUnit(state, unit);
  // Keep moving unit's concealment up-to-date for opposing observers without repainting opponent's static fog grid
  if (unit.alive && unit.embarkedInId === null) {
    const oppTeam = unit.team === 'player' ? 'enemy' : 'player';
    const tileNow = getTile(state, unit.x, unit.y);
    const covC = tileNow ? (TERRAIN[tileNow.type]?.concealment ?? 0) : 0;
    const uStealth = uType?.signature?.stealth ?? 3;
    if (!unit.concealedFor) unit.concealedFor = { player: false, enemy: false };
    if (unit.spotted || covC < 2 || uStealth < 5) {
      unit.concealedFor[oppTeam] = false;
    } else {
      let closeOpp = false;
      for (let oi = 0; oi < unitsArr.length; oi++) {
        const ou = unitsArr[oi];
        if (!ou || !ou.alive || ou.team !== oppTeam || ou.embarkedInId !== null) continue;
        if (Math.abs(ou.x - unit.x) + Math.abs(ou.y - unit.y) <= 2) {
          closeOpp = true;
          break;
        }
      }
      unit.concealedFor[oppTeam] = !closeOpp;
    }
  }
  updateIntelContacts(state);
  syncUnitTacticalStatuses(state);

  return {
    ok: true,
    reasonKey: null,
    path: walkedPath,
    cost: actualCost,
    bogged,
    mineTriggered,
    mineDamage,
    overwatchTriggered,
    overwatchDamage,
    overwatchEvents,
    killed,
    evacuated,
    hqCaptured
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

  if (unit.typeId === 'eng' || (Array.isArray(unit.attachments) && unit.attachments.length > 0)) {
    detectNearbyMines(state, unit.team);
  }
  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);
  updateIntelContacts(state);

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
  if (!pType || (pType.chassis !== 'foot' && pType.chassis !== 'uav_crew') || pType.staticObj) {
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

  if (passenger.hasWounded) {
    evacuateWounded(state, passenger, carrier.typeId);
  }

  MapEngine.updateSupplyLines(state);
  updateRerBearings(state);
  MapEngine.updateFog(state);
  updateIntelContacts(state);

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
  updateIntelContacts(state);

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

  const radius = GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2;
  if (manhattanDist(truckUnit.x, truckUnit.y, targetUnit.x, targetUnit.y) > radius) {
    return fail('hud.mode_resupply');
  }

  let ammoRestored = 0;
  let batteryRestored = 0;
  let unbogged = false;
  let woundedEvacuated = false;
  let supplyRestored = false;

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
  if (targetUnit.status === 'out_of_supply' || targetUnit.status === 'exhausted') {
    targetUnit.inSupply = true;
    targetUnit.outOfSupplyTurns = 0;
    targetUnit.status = 'combat_ready';
    supplyRestored = true;
  }
  if (targetUnit.hasWounded) {
    woundedEvacuated = evacuateWounded(state, targetUnit, 'supply_truck').ok;
  }

  if (ammoRestored === 0 && batteryRestored === 0 && !unbogged && !woundedEvacuated && !supplyRestored) {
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
    unbogged,
    woundedEvacuated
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

  const cmdTrait = getCommanderTrait(state, unit.team);
  let mult = cmdTrait?.xpMult || 1.0;
  if (unit.dogCallsignKey === ATTACHMENTS.k9_dog?.easterEggCallsignKey) {
    mult *= ATTACHMENTS.k9_dog?.bonyaXpBonus || 1.1;
  }

  unit.xp = (unit.xp || 0) + Math.max(0, Math.round(xpAmount * mult));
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
  let hasAnyRer = false;
  const allUnits = state.units;
  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (u && u.alive && u.typeId === 'rer_station' && u.embarkedInId === null) {
      hasAnyRer = true;
      break;
    }
  }
  if (!hasAnyRer) {
    if (state.rerBearings && state.rerBearings.length > 0) state.rerBearings = [];
    return state.rerBearings || [];
  }
  const bearings = [];

  for (const team of ['player', 'enemy']) {
    const enemyTeam = team === 'player' ? 'enemy' : 'player';
    const observers = getAliveUnits(state, team).filter(
      (u) => u.typeId === 'rer_station' && u.embarkedInId === null
    );
    if (observers.length === 0) continue;

    const cmdTrait = getCommanderTrait(state, team);
    const cmdRerBonus = cmdTrait?.rerRadiusBonus || 0;
    const enemies = getAliveUnits(state, enemyTeam);
    for (const obs of observers) {
      const obsType = getUnitType(obs.typeId);
      const factionReachBonus = obs.faction === 'blue' ? 1 : 0;
      const rerRadius = (obsType?.rerRadius || 9) + factionReachBonus + cmdRerBonus;

      for (const enemy of enemies) {
        if (enemy.embarkedInId !== null) continue;
        const eType = getUnitType(enemy.typeId);
        const radioEmit = eType?.signature?.radioEmit || 0;
        // Honest Fog of War: passive SIGINT only locks onto actively transmitting EW domes or emitters that acted
        const isActivelyTransmitting =
          Boolean(enemy.ewActive) ||
          (Boolean(enemy.acted) && radioEmit > 0 && eType?.controlLink !== 'fiber_optic');
        if (!isActivelyTransmitting) continue;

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
  updateIntelContacts(state);
  return bearings;
}

const DYNAMIC_INTEL_OFFSETS = Object.freeze([
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
  { dx: 1, dy: 1 },
  { dx: -1, dy: 1 },
  { dx: 1, dy: -1 },
  { dx: -1, dy: -1 },
  { dx: 2, dy: 0 },
  { dx: -2, dy: 0 },
  { dx: 0, dy: 2 },
  { dx: 0, dy: -2 }
]);

function deterministicDynamicOffset(uid, turn, salt) {
  const idx = (((uid * 2654435761) ^ ((turn + 1) * 40503) ^ (salt * 12289)) >>> 0) % DYNAMIC_INTEL_OFFSETS.length;
  return DYNAMIC_INTEL_OFFSETS[idx];
}

/**
 * Record a temporary (1-2 turns) approximate intelligence marker ('? SALVO' or '? RADIO TX')
 * with 1-2 tile uncertainty when a fogged enemy fires or launches a radio drone.
 * Fiber-optic drones (fpv_fiber) leave ZERO signature.
 * @param {object} state
 * @param {'player'|'enemy'} observerTeam
 * @param {'intel_salvo'|'intel_radio_tx'} kind
 * @param {object} sourceUnit
 * @returns {object|null}
 */
export function recordDynamicIntelContact(state, observerTeam, kind, sourceUnit) {
  if (!state || !sourceUnit || !sourceUnit.alive) return null;
  if (sourceUnit.team === observerTeam) return null;

  const srcType = getUnitType(sourceUnit.typeId);
  if (!srcType) return null;

  // Fiber-optic drones are completely silent & RF-free: leave zero trace!
  if (srcType.controlLink === 'fiber_optic') return null;

  // Only create fog markers if source is actually hidden in fog of war
  const obsFog = state.fog?.[observerTeam];
  const isVisible =
    Boolean(sourceUnit.spotted) ||
    (obsFog?.[sourceUnit.y]?.[sourceUnit.x] === 0 && sourceUnit.concealedFor?.[observerTeam] !== true);
  if (isVisible) return null;

  if (kind === 'intel_radio_tx') {
    const usesRadio = srcType.controlLink === 'radio' || Boolean(sourceUnit.ewActive) || srcType.id === 'ew';
    if (!usesRadio) return null;
    // Radio interception requires an alive EW or RER/SIGINT station on the observing team
    const hasSigintAsset = getAliveUnits(state, observerTeam).some(
      (u) => u.embarkedInId === null && (u.typeId === 'ew' || u.typeId === 'rer_station')
    );
    if (!hasSigintAsset) return null;
  }

  if (!Array.isArray(state.intelContacts)) state.intelContacts = [];

  const curTurn = state.turn || 1;
  const off = deterministicDynamicOffset(
    sourceUnit.uid || 1,
    curTurn,
    kind === 'intel_radio_tx' ? 37 : 13
  );
  const cx = Math.max(0, Math.min(state.width - 1, sourceUnit.x + off.dx));
  const cy = Math.max(0, Math.min(state.height - 1, sourceUnit.y + off.dy));

  const isRadio = kind === 'intel_radio_tx';
  const contact = {
    id: `${kind}_${sourceUnit.uid}`,
    team: observerTeam,
    kind,
    x: cx,
    y: cy,
    sourceX: sourceUnit.x,
    sourceY: sourceUnit.y,
    sourceUnitId: sourceUnit.uid,
    createdTurn: curTurn,
    expiresTurn: curTurn + 2,
    radius: 2,
    labelKey: isRadio ? 'intel.radio_tx.label' : 'intel.salvo.label',
    shortKey: isRadio ? 'intel.radio_tx.short' : 'intel.salvo.short',
    sourceKey: isRadio ? 'intel.radio_tx.source' : 'intel.salvo.source'
  };

  // Replace existing contact from the same source + kind
  state.intelContacts = state.intelContacts.filter(
    (c) => !(c && c.team === observerTeam && c.sourceUnitId === sourceUnit.uid && c.kind === kind)
  );
  state.intelContacts.push(contact);
  return contact;
}

/**
 * Maintain dynamic intelligence contacts: prune expired markers (>2 turns) and markers
 * whose origin tile or unit has been revealed out of Fog of War.
 * Generates ZERO static turn-1 spoiler contacts!
 * @param {object} state
 * @returns {Array<object>}
 */
export function updateIntelContacts(state) {
  if (!state) return [];
  if (!Array.isArray(state.intelContacts)) {
    state.intelContacts = [];
    return state.intelContacts;
  }
  if (state.intelContacts.length === 0) return state.intelContacts;

  const curTurn = state.turn || 1;
  state.intelContacts = state.intelContacts.filter((c) => {
    if (!c) return false;
    // Prune expired dynamic contacts (1-2 turn lifetime)
    if (c.expiresTurn !== undefined && curTurn > c.expiresTurn) return false;
    // Legacy/static spoiler kinds are never kept
    if (c.kind !== 'intel_salvo' && c.kind !== 'intel_radio_tx') return false;

    const obsFog = state.fog?.[c.team];
    // If the approximate marker tile AND source tile are revealed, clear the mystery marker
    if (obsFog?.[c.y]?.[c.x] === 0 && (c.sourceX === undefined || obsFog?.[c.sourceY]?.[c.sourceX] === 0)) {
      return false;
    }

    if (c.sourceUnitId != null) {
      const src = state.units?.find((u) => u.uid === c.sourceUnitId);
      if (!src || !src.alive) return false;
      const visible =
        Boolean(src.spotted) ||
        (obsFog?.[src.y]?.[src.x] === 0 && src.concealedFor?.[c.team] !== true);
      if (visible) return false;
    }

    return true;
  });

  return state.intelContacts;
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
  const timeSync =
    state.scenarioId === 'training_ground'
      ? ((state.timeOfDay = 'dawn'), { changed: false, next: 'dawn' })
      : state.scenarioId === 'bridgehead_2026' && state.opStage === 3
        ? ((state.timeOfDay = 'night'), { changed: false, next: 'night' })
        : state.scenario?.defaultTimeOfDay === 'night' && (state.turn || 1) <= 4
          ? ((state.timeOfDay = 'night'), { changed: false, next: 'night' })
          : syncTimeOfDay(state);
  if (timeSync.changed && team === 'player') {
    const timeDef = TIME_OF_DAY[timeSync.next] || TIME_OF_DAY.day;
    addSummaryEvent(state, 'summary.time_changed', { time: timeDef.nameKey, timeKey: timeDef.nameKey }, 'player');
  }

  // Decrement HQ support cooldowns starting from Turn 2 (preserve initial Turn-1 cooldowns on Arty/Missile!)
  if ((state.turn || 1) > 1) {
    const hqKey = team === 'enemy' ? (state.hqSupport?.enemy ? 'enemy' : 'ai') : team;
    const teamHq = state.hqSupport?.[hqKey];
    if (teamHq) {
      for (const asset of Object.values(teamHq)) {
        if (asset && asset.cooldownLeft > 0) {
          asset.cooldownLeft--;
        }
      }
    }
  }

  // Expire this team's previous-turn EW zones so EW stations reactivate in Phase 0
  if (Array.isArray(state.ewZones)) {
    state.ewZones = state.ewZones.filter((z) => z.team !== team);
  }
  // Expire this team's smoke screens after 1 full round
  let smokeExpired = false;
  if (Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0) {
    const curTurn = state.turn || 1;
    const prevLen = state.smokeTiles.length;
    state.smokeTiles = state.smokeTiles.filter(
      (s) => s && !(s.team === team && curTurn >= (s.expiresTurn ?? curTurn))
    );
    smokeExpired = state.smokeTiles.length !== prevLen;
  }
  for (const u of getAliveUnits(state)) {
    // Every turn transition refreshes reactive Overwatch quota (1 shot per enemy turn)
    u.overwatchUsedThisTurn = false;
    if (u.team === team) {
      u.ewActive = false;
      if ((state.turn || 1) > 1 && (u.smokeCooldown || 0) > 0) {
        u.smokeCooldown = Math.max(0, u.smokeCooldown - 1);
      }
    }
  }

  // Clear stale 'spotted' markers on opposing units from last turn cycle
  const otherTeam = team === 'player' ? 'enemy' : 'player';
  for (const opp of getAliveUnits(state, otherTeam)) {
    if (state.scenarioId === 'training_ground' && opp.trainingRole === 'target_tank') {
      opp.spotted = true;
      continue;
    }
    opp.spotted = false;
  }

  // Update supply connectivity first so AP and battery logic see current inSupply
  MapEngine.updateSupplyLines(state, team);

  const teamUnits = getAliveUnits(state, team);
  for (const unit of teamUnits) {
    const uType = getUnitType(unit.typeId);

    // Golden Hour ("300-e") evacuation check & timer countdown
    if (unit.hasWounded) {
      const evacRes = tryAutoEvacuateWounded(state, unit);
      if (!evacRes.ok) {
        unit.woundedTimer = Math.max(0, (unit.woundedTimer ?? GAME_CONSTANTS.WOUNDED_EVAC_TURNS) - 1);
        if (unit.woundedTimer <= 0) {
          const bleed = Math.max(10, Math.round(unit.maxHp * (GAME_CONSTANTS.WOUNDED_BLEED_RATIO || 0.35)));
          unit.hp = Math.max(0, unit.hp - bleed);
          unit.hasWounded = false;
          unit.woundedTimer = 0;
          if (state.stats) {
            state.stats.woundedLost = (state.stats.woundedLost || 0) + 1;
          }
          addSummaryEvent(
            state,
            'summary.wounded_lost',
            { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId },
            unit.team
          );
          if (unit.hp <= 0) {
            unit.alive = false;
            handleCarrierDestroyedCargo(state, unit);
            continue;
          } else {
            unit.veteranRank = Math.max(0, (unit.veteranRank || 0) - 1);
            unit.status = 'suppressed';
            unit._recoverTurn = state.turn + 1;
          }
        }
      }
    }

    // Decrement initial deployment cooldown (e.g., MLRS battery setup on Turns 1-2)
    if ((state.turn || 1) > 1 && (unit.deployCooldownLeft || 0) > 0) {
      unit.deployCooldownLeft = Math.max(0, unit.deployCooldownLeft - 1);
    }

    // Process temporary suppressed / concussed / immobilized lifecycle
    if (unit.status === 'suppressed' || unit.status === 'concussed' || unit.status === 'immobilized') {
      if (unit._recoverTurn && state.turn >= unit._recoverTurn) {
        unit.status = unit.inSupply ? 'combat_ready' : 'out_of_supply';
        unit.suppressed = false;
        delete unit._recoverTurn;
      } else if (!unit._recoverTurn) {
        unit._recoverTurn = state.turn + 1;
      }
    }
    unit.suppressed = unit.status === 'suppressed' || unit.status === 'concussed';

    // Track consecutive turns out of supply -> Turn 1: Out of Supply (-1 AP), Turn 2+: Exhausted (-2 AP + combat penalties)
    const isExemptFromSupply = Boolean(uType?.staticObj || uType?.isHq || uType?.chassis === 'air_high' || unit.embarkedInId !== null);
    if (!isExemptFromSupply) {
      if (unit.inSupply) {
        unit.outOfSupplyTurns = 0;
        if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
          unit.status = 'combat_ready';
        }
      } else {
        unit.outOfSupplyTurns = (unit.outOfSupplyTurns || 0) + 1;
        if (unit.outOfSupplyTurns >= 2) {
          if (unit.status === 'combat_ready' || unit.status === 'out_of_supply') {
            unit.status = 'exhausted';
          }
        } else if (unit.status === 'combat_ready') {
          unit.status = 'out_of_supply';
        }
      }
    }

    // Reset action points with tactical penalties
    let nextAp = unit.maxAp;
    if (unit.status === 'suppressed') {
      nextAp = Math.max(
        unit.maxAp > 0 ? 1 : 0,
        nextAp - GAME_CONSTANTS.SUPPRESSED_AP_PENALTY
      );
    } else if (unit.status === 'concussed') {
      nextAp = Math.max(
        unit.maxAp > 0 ? 1 : 0,
        nextAp - GAME_CONSTANTS.CONCUSSED_AP_PENALTY
      );
    }
    if (unit.hasWounded && unit.maxAp > 0) {
      nextAp = Math.max(1, nextAp - (GAME_CONSTANTS.WOUNDED_AP_PENALTY || 1));
    }
    if (!unit.inSupply && unit.maxAp > 0) {
      const supplyPenalty =
        unit.status === 'exhausted' || (unit.outOfSupplyTurns || 0) >= 2
          ? (GAME_CONSTANTS.EXHAUSTED_AP_PENALTY || 2)
          : GAME_CONSTANTS.OUT_OF_SUPPLY_AP_PENALTY;
      // Exhaustion severely cuts mobility & combat output (-22% dmg, -15% hit), but non-suppressed combat squads
      // with maxAp >= 3 still retain 2 AP so they can fire in place instead of freezing permanently at enemy HQ!
      const minFloor =
        unit.maxAp >= 3 && unit.status !== 'suppressed' && unit.status !== 'concussed' && !unit.hasWounded
          ? 2
          : 1;
      nextAp = Math.max(minFloor, nextAp - supplyPenalty);
    }
    if (unit.status === 'immobilized') {
      // Immobilized units cannot move (0 move tiles) but keep limited turret/fire AP if applicable
      nextAp = Math.min(nextAp, unit.maxAp);
    }

    unit.ap = nextAp;
    // Phase 4: Automatic Drill & Entrench on Skip Turn without Moving!
    // Frontline player ground squads that hold position without moving/acting conduct field cohesion & dig in (+25% drill).
    if (
      team === 'player' &&
      (state.turn || 1) > 1 &&
      !unit.moved &&
      !unit.acted &&
      !unit.drilledThisTurn &&
      !uType?.staticObj &&
      !uType?.oneShot &&
      uType?.id !== 'supply_truck' &&
      uType?.chassis !== 'uav_crew' &&
      uType?.chassis !== 'air_low' &&
      uType?.chassis !== 'air_high' &&
      uType?.chassis !== 'naval' &&
      unit.status !== 'suppressed' &&
      unit.status !== 'concussed'
    ) {
      const prevDrill = unit.drill || 0;
      const prevPips = getUnitDrillPips(unit).totalPips;
      unit.drill = Math.min(100, prevDrill + DRILL_CONFIG.SKIP_TURN_GAIN);
      unit.entrenched = true;
      const newPips = getUnitDrillPips(unit).totalPips;
      if (newPips > prevPips) {
        addSummaryEvent(
          state,
          'summary.drill_pip_earned',
          { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId, pips: newPips },
          team
        );
      }
    }

    unit.acted = false;
    unit.moved = false;
    unit.drilledThisTurn = false;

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

    // Supply truck replenishes cargo when near HQ / rear hub (<=3 tiles)
    if (
      unit.typeId === 'supply_truck' &&
      unit.maxResupplyCharges !== null
    ) {
      const nearHq =
        (typeof unit.hqDistance === 'number' && unit.hqDistance <= 3) ||
        (state.supplyNodes || []).some(
          (n) => n.team === team && n.active && manhattanDist(unit.x, unit.y, n.x, n.y) <= 2
        );
      if (nearHq) {
        unit.resupplyCharges = unit.maxResupplyCharges;
      }
    }
  }

  // Turn-start automatic resupply within 1-2 tiles of HQ (free) or Supply Truck (consumes 1 cargo charge)
  const resupplyR = GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2;
  const teamHqUnit = teamUnits.find((u) => u.typeId === 'hq_bunker' && u.alive);
  const teamTrucks = teamUnits.filter(
    (u) => u.typeId === 'supply_truck' && u.alive && u.embarkedInId === null && (u.resupplyCharges || 0) > 0
  );

  for (const unit of teamUnits) {
    if (!unit.alive || unit.embarkedInId !== null || unit.typeId === 'supply_truck' || unit.typeId === 'hq_bunker') {
      continue;
    }
    const needsAmmo = unit.maxAmmo !== null && unit.ammo < unit.maxAmmo;
    const needsBat = unit.maxBattery !== null && unit.battery < unit.maxBattery;
    const needsMed = Boolean(unit.hasWounded);
    if (!needsAmmo && !needsBat && !needsMed) continue;

    const nearHq =
      (teamHqUnit && manhattanDist(unit.x, unit.y, teamHqUnit.x, teamHqUnit.y) <= resupplyR) ||
      (state.supplyNodes || []).some(
        (n) => n.team === team && n.active && manhattanDist(unit.x, unit.y, n.x, n.y) <= resupplyR
      );

    if (nearHq) {
      if (needsAmmo) unit.ammo = unit.maxAmmo;
      if (needsBat) unit.battery = unit.maxBattery;
      if (needsMed) evacuateWounded(state, unit, 'hq_bunker');
      continue;
    }

    const nearbyTruck = teamTrucks.find(
      (tr) => (tr.resupplyCharges || 0) > 0 && manhattanDist(unit.x, unit.y, tr.x, tr.y) <= resupplyR
    );
    if (nearbyTruck) {
      if (needsAmmo) unit.ammo = unit.maxAmmo;
      if (needsBat) unit.battery = unit.maxBattery;
      if (needsMed) evacuateWounded(state, unit, 'supply_truck');
      nearbyTruck.resupplyCharges = Math.max(0, nearbyTruck.resupplyCharges - 1);
      if (state.stats) state.stats.resupplies = (state.stats.resupplies || 0) + 1;
    }
  }

  detectNearbyMines(state, team);
  updateRerBearings(state);
  MapEngine.updateFog(state, smokeExpired ? null : team);
  updateIntelContacts(state);
  syncUnitTacticalStatuses(state);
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

  if (mode === 'engineer_pontoon') {
    const canBridge = unit.typeId === 'eng' || abilities.includes('build_trench') || abilities.includes('build_bunker');
    if (!canBridge || dist > 1) return { ok: false, reasonKey: 'hud.mode_engineer_pontoon' };
    if (tile.type !== 'water') return { ok: false, reasonKey: 'hud.mode_engineer_pontoon' };
    const cost = apCostFor(2);
    if (unit.ap < cost) return { ok: false, reasonKey: 'hud.mode_engineer_pontoon' };

    tile.type = 'pontoon';
    tile.hp = TERRAIN.pontoon.hp;
    tile.maxHp = TERRAIN.pontoon.hp;
    tile.destroyedBridge = false;
    unit.ap = Math.max(0, unit.ap - cost);
    unit.acted = true;
    state.stats.pontoonsBuilt = (state.stats.pontoonsBuilt || 0) + 1;
    MapEngine.updateSupplyLines?.(state);
    MapEngine.updateFog(state);
    return { ok: true, reasonKey: null, mode, tx, ty, newTerrain: 'pontoon' };
  }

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

export function executeDrill(state, unit) {
  if (!state || !unit || !unit.alive) return { ok: false, reasonKey: 'hud.select_unit' };
  const uType = getUnitType(unit.typeId);
  if (!uType || uType.staticObj || uType.oneShot || uType.chassis === 'air_low' || uType.chassis === 'air_high' || uType.chassis === 'naval') {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if ((unit.ap || 0) < 1 || unit.acted) {
    return { ok: false, reasonKey: 'hud.no_ap' };
  }
  const prevDrill = Math.max(0, Math.min(100, Math.round(unit.drill || 0)));
  const prevPips = getUnitDrillPips(unit).totalPips;
  unit.drill = Math.min(100, prevDrill + DRILL_CONFIG.ACTION_GAIN);
  unit.entrenched = true;
  unit.drilledThisTurn = true;
  unit.ap = 0;
  unit.acted = true;
  const pipsInfo = getUnitDrillPips(unit);
  const gainedPip = pipsInfo.totalPips > prevPips;
  awardXp(state, unit, 10, false);
  if (state.stats) {
    state.stats.drillsCompleted = (state.stats.drillsCompleted || 0) + 1;
  }
  addSummaryEvent(
    state,
    gainedPip ? 'summary.drill_pip_earned' : 'summary.unit_drilled',
    {
      unit: uType.nameKey,
      unitKey: uType.nameKey,
      drill: unit.drill,
      pips: pipsInfo.totalPips
    },
    unit.team
  );
  MapEngine.updateFog(state);
  return {
    ok: true,
    reasonKey: null,
    prevDrill,
    drill: unit.drill,
    prevPips,
    newPips: pipsInfo.totalPips,
    gainedPip
  };
}

/**
 * Pure deterministic 3-stage progression for flagship "Battle for the Bridgehead" operation:
 * Stage 1 (Dawn): Seize river crossing -> Stage 2 (Dusk): Armored + FPV counterattack ->
 * Stage 3 (Night): Thermal night breakthrough to the commanding Kurgan hill.
 * @param {object} state
 * @returns {{ changed: boolean, stage: number, spawnedIds: number[] }}
 */
export function advanceBridgeheadStage(state) {
  if (!state || state.scenarioId !== 'bridgehead_2026' || state.over) {
    return { changed: false, stage: state?.opStage || 1, spawnedIds: [] };
  }
  const curStage = state.opStage || 1;
  const playerAlive = getAliveUnits(state, 'player');
  const enemyAlive = getAliveUnits(state, 'enemy');

  const groundCrossedNorth = playerAlive.some((u) => {
    const def = getUnitType(u.typeId);
    if (!def || def.staticObj || def.chassis === 'air_low' || def.chassis === 'air_high' || def.chassis === 'uav_crew') {
      return false;
    }
    return u.y <= 5;
  });

  if (curStage === 1 && ((state.turn || 1) >= 3 || groundCrossedNorth)) {
    state.opStage = 2;
    state.timeOfDay = 'dusk';
    const spawnedIds = [];
    const spawnCoords = [
      [11, 2], [12, 2], [10, 2], [13, 2], [9, 2], [6, 2], [5, 2], [14, 2]
    ];
    for (const typeId of ['tnk', 'fpv']) {
      const slot = spawnCoords.find(([sx, sy]) => {
        if (!isInBounds(state, sx, sy)) return false;
        const tile = getTile(state, sx, sy);
        if (!tile || tile.type === 'water' || tile.type === 'urban_block') return false;
        return !getUnitAt(state, sx, sy);
      });
      if (slot) {
        const u = createUnit(state, typeId, 'enemy', slot[0], slot[1]);
        state.units.push(u);
        spawnedIds.push(u.uid);
      }
    }
    addSummaryEvent(state, 'summary.op_stage2', {}, 'player');
    MapEngine.updateFog(state);
    return { changed: true, stage: 2, spawnedIds };
  }

  const playerNearKurgan = playerAlive.some((u) => {
    const def = getUnitType(u.typeId);
    return def && !def.staticObj && u.y <= 3;
  });
  const enemyCombatLeft = enemyAlive.filter((u) => u.typeId !== 'hq_bunker').length;

  if (curStage === 2 && ((state.turn || 1) >= 5 || enemyCombatLeft <= 5 || playerNearKurgan)) {
    state.opStage = 3;
    state.timeOfDay = 'night';
    addSummaryEvent(state, 'summary.op_stage3', {}, 'player');
    MapEngine.updateFog(state);
    return { changed: true, stage: 3, spawnedIds: [] };
  }

  return { changed: false, stage: curStage, spawnedIds: [] };
}

/**
 * Single Source of Truth Battle Factory used identically by BOTH live browser (`src/main.js`)
 * and the 2000-battle headless bench (`scripts/sim_core_batch.mjs`).
 * Guarantees 100% parity of starting terrain, rosters, HQ placement, supply lines, and PRNG sequence.
 * @param {object} [options]
 * @returns {object}
 */
export function createScenarioBattle(options = {}) {
  const scenarioId = options.scenarioId || 'bakhmut';
  const state = createInitialState({
    scenarioId,
    aiDifficulty: options.aiDifficulty ?? options.difficulty ?? 'medium',
    weather: options.weather,
    playerFaction: options.playerFaction,
    loadoutAttachments: options.attachments || options.loadoutAttachments || {},
    rngSeed: options.rngSeed ?? options.seed,
    lang: options.lang
  });

  MapEngine.generateMap(state);

  const defaults = getScenarioDefaultRoster(scenarioId, {
    useFieldBenchDefaults: Boolean(options.useFieldBenchDefaults)
  });

  const explicitEnemy =
    Array.isArray(options.enemySelection) && options.enemySelection.length > 0
      ? options.enemySelection
      : (!state.scenario?.presetForces?.enemy && defaults?.enemy ? defaults.enemy : null);

  if (explicitEnemy && state.scenario) {
    state.scenario = {
      ...state.scenario,
      presetForces: {
        ...(state.scenario.presetForces || {}),
        enemy: explicitEnemy.map((it) => ({ ...it }))
      }
    };
  }

  const explicitPlayer =
    options.customSelection ||
    options.playerSelection ||
    (!state.scenario?.presetForces?.player && defaults?.player ? defaults.player : null);

  spawnScenarioForces(state, explicitPlayer, {
    commander: options.commander || null,
    attachments: options.attachments || options.loadoutAttachments || {}
  });

  startTeamTurn(state, 'player');
  return state;
}

export const UnitManager = Object.freeze({
  createScenarioBattle,
  createUnit,
  buildCommanderBattlegroup,
  spawnScenarioForces,
  syncUnitTacticalStatuses,
  moveUnit,
  deployParatrooper,
  embarkUnit,
  disembarkUnit,
  resupplyUnit,
  awardXp,
  executeDrill,
  advanceBridgeheadStage,
  updateRerBearings,
  updateIntelContacts,
  recordDynamicIntelContact,
  startTeamTurn,
  executeEngineerAction,
  detectNearbyMines,
  generateCommanderPool,
  rerollCommanderPool,
  selectCommander,
  getTeamCommander,
  getCommanderTrait,
  canEquipAttachment,
  equipAttachment,
  evacuateWounded,
  tryAutoEvacuateWounded,
  unitHasThermal
});

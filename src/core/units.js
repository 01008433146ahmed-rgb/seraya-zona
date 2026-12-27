// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Unit Lifecycle, Placement, Supply, XP & SIGINT/RER
// STRICT CORE RULE: 100% deterministic, JSON-serializable, zero DOM/UI strings.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  IDLE_DRESSING_TYPES,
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
  UNIT_CALLSIGN_POOLS,
  UNIT_LIST,
  AI_DIFFICULTIES,
  OPERATION_DIFFICULTIES,
  getOperationDifficulty,
  getCombatDifficulty,
  DRILL_CONFIG,
  DEFENSE_PRESETS,
  PROCEDURAL_DEFENSE_PRESETS,
  getUnitDrillPips,
  getUnitType,
  getUtilityAp,
  getScenarioDefaultRoster,
  unitHasThermal,
  BAKHMUT_AMMO_PROFILE,
  BAKHMUT_TACTICAL_V2,
  BAKHMUT_FLANK_CORRIDORS,
  BAKHMUT_ENEMY_ARMOR_PROFILES,
  resolveEnemyDifficultyTier,
  isBakhmutTacticalV2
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
  syncTimeOfDay,
  syncAshStormState,
  initSecondaryObjective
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

function getSquadCallsignPoolKey(uType) {
  if (!uType) return 'support';
  const id = uType.id;
  if (
    id === 'fpv' || id === 'fpv_fiber' || id === 'rec' || id === 'uav' ||
    id === 'bmb' || id === 'aid' || id === 'sbm' ||
    uType.category === 'drone' || uType.category === 'recon'
  ) {
    return 'drone';
  }
  if (
    id === 'tnk' || id === 'apc' || id === 'ifv' || id === 'tec' || id === 'aaa' || id === 'sam' ||
    uType.category === 'armor'
  ) {
    return 'armor';
  }
  if (
    id === 'inf' || id === 'ass' || id === 'eng' || id === 'med' || id === 'snp' || id === 'par' || id === 'mg' ||
    uType.category === 'infantry'
  ) {
    return 'infantry';
  }
  return 'support';
}

/**
 * Assign a unique deterministic squad callsign from UNIT_CALLSIGN_POOLS by branch.
 * Pure & JSON-serializable (stores callsignKey + optional numeric suffix callsignNum).
 * @param {object} state
 * @param {object} unit
 * @returns {{ callsignKey: string|null, callsignNum: number }}
 */
export function assignUnitCallsign(state, unit) {
  if (!state || !unit || unit.team !== 'player') {
    return { callsignKey: unit?.callsignKey || null, callsignNum: unit?.callsignNum || 0 };
  }
  if (unit.callsignKey) {
    return { callsignKey: unit.callsignKey, callsignNum: unit.callsignNum || 0 };
  }
  const uType = getUnitType(unit.typeId);
  const poolKey = getSquadCallsignPoolKey(uType);
  const pool = UNIT_CALLSIGN_POOLS[poolKey] || UNIT_CALLSIGN_POOLS.support;

  if (!Array.isArray(state._usedSquadCallsigns)) {
    state._usedSquadCallsigns = [];
  }
  for (const existing of state.units || []) {
    if (existing && existing.team === 'player' && existing.callsignKey) {
      const tag = existing.callsignNum >= 2
        ? `${existing.callsignKey}#${existing.callsignNum}`
        : existing.callsignKey;
      if (!state._usedSquadCallsigns.includes(tag)) {
        state._usedSquadCallsigns.push(tag);
      }
    }
  }

  let preferred = null;
  if (unit.typeId === 'supply_truck') preferred = 'callsign.squad.caravan';
  else if (unit.typeId === 'hq_bunker') preferred = 'callsign.squad.base';
  else if (unit.typeId === 'art' || unit.typeId === 'mrl') preferred = 'callsign.squad.peony';

  let chosenKey = null;
  let chosenNum = 0;

  if (preferred && pool.includes(preferred) && !state._usedSquadCallsigns.includes(preferred)) {
    chosenKey = preferred;
  } else {
    const unusedInPool = pool.filter((k) => !state._usedSquadCallsigns.includes(k));
    if (unusedInPool.length > 0) {
      chosenKey = unusedInPool[0];
    } else {
      outer: for (let num = 2; num <= 12; num++) {
        for (const k of pool) {
          const tag = `${k}#${num}`;
          if (!state._usedSquadCallsigns.includes(tag)) {
            chosenKey = k;
            chosenNum = num;
            break outer;
          }
        }
      }
      if (!chosenKey) {
        chosenKey = pool[0];
        chosenNum = (state._usedSquadCallsigns.length || 1) + 1;
      }
    }
  }

  const finalTag = chosenNum >= 2 ? `${chosenKey}#${chosenNum}` : chosenKey;
  state._usedSquadCallsigns.push(finalTag);
  unit.callsignKey = chosenKey;
  unit.callsignNum = chosenNum;
  return { callsignKey: chosenKey, callsignNum: chosenNum };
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
    // Assault squads always use the fixed 5 AP pool, on either team.
    if (cmdTrait.infantryApBonus && uType.category === 'infantry' && uType.id !== 'ass') {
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
  const maxFieldDressings = isIdleDressingType(uType.id)
    ? (GAME_CONSTANTS.IDLE_FIELD_DRESSING_CHARGES ?? 2)
    : 0;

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
    fiberOptic: Boolean(uType.fiberOptic || uType.controlLink === 'fiber_optic'),
    ewImmune: Boolean(uType.ewImmune || uType.controlLink === 'fiber_optic' || uType.abilities?.includes('ew_immune')),
    ap: baseAp,
    maxAp: baseAp,
    maxMoveAp: uType.maxMoveAp ?? baseAp,
    moveApSpent: 0,
    ammo: uType.ammo,
    maxAmmo: uType.ammo,
    grenadeAmmo: uType.id === 'ass' ? 2 : null,
    maxGrenadeAmmo: uType.id === 'ass' ? 2 : null,
    rpgAmmo: uType.id === 'ass' ? 2 : null,
    maxRpgAmmo: uType.id === 'ass' ? 2 : null,
    battery: baseBattery,
    maxBattery: baseBattery,
    smokeCharges: uType.smokeCharges ?? null,
    maxSmokeCharges: uType.smokeCharges ?? null,
    fieldDressingsLeft: maxFieldDressings,
    maxFieldDressings,
    supplyPool: uType.supplyPool ?? (uType.id === 'supply_truck' ? (GAME_CONSTANTS.SUPPLY_TRUCK_POOL || 6) : null),
    maxSupplyPool: uType.supplyPool ?? (uType.id === 'supply_truck' ? (GAME_CONSTANTS.SUPPLY_TRUCK_POOL || 6) : null),
    resupplyCharges: uType.supplyPool ?? uType.resupplyCharges ?? null,
    maxResupplyCharges: uType.supplyPool ?? uType.resupplyCharges ?? null,
    deployCooldownLeft: uType.initialDeployCooldown || 0,
    hasThermal: Boolean(uType.hasThermal),
    status: 'combat_ready',
    hasWounded: false,
    woundedTimer: 0,
    woundedEvacuatedCount: 0,
    bleeding: false,
    bleedDamage: 0,
    critWounded: false,
    critWoundTurns: 0,
    morale: 100,
    moraleState: 'steady',
    fireVectorsThisTurn: [],
    sandbagCharges: uType.id === 'eng' ? 3 : (uType.chassis === 'foot' && !uType.staticObj ? 2 : 0),
    maxSandbagCharges: uType.id === 'eng' ? 3 : (uType.chassis === 'foot' && !uType.staticObj ? 2 : 0),
    apMineCharges: uType.id === 'eng' ? 3 : (['inf', 'ass', 'par'].includes(uType.id) ? 1 : 0),
    maxApMineCharges: uType.id === 'eng' ? 3 : (['inf', 'ass', 'par'].includes(uType.id) ? 1 : 0),
    bandageCharges: (uType.chassis === 'foot' && !uType.staticObj) ? 2 : 0,
    maxBandageCharges: (uType.chassis === 'foot' && !uType.staticObj) ? 2 : 0,
    attachments: [],
    callsignKey: options.callsignKey || null,
    callsignNum: Number.isFinite(options.callsignNum) ? options.callsignNum : 0,
    dogCallsignKey: null,
    inSupply: true,
    xp: 0,
    veteranRank: 0,
    isVeteran: Boolean(options.isVeteran),
    critRadioSent: false,
    traits: [],
    kills: Number.isFinite(options.kills) ? options.kills : 0,
    acted: false,
    moved: false,
    didActionThisTurn: false,
    swappedThisTurn: false,
    rotatedThisTurn: false,
    suppressed: false,
    suppressedTurns: 0,
    suppressedApPenalty: 0,
    stationaryTurns: 0,
    turnStartX: x,
    turnStartY: y,
    ambushPosture: false,
    facingYaw: team === 'enemy' ? -Math.PI / 2 : Math.PI / 2,
    overwatch: false,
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

  if (team === 'player' && !unit.callsignKey) {
    assignUnitCallsign(state, unit);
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
      ? ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'ew', 'rer_station', 'fpv_fiber', 'fpv', 'mor', 'mor']
      : ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'ew', 'rer_station', 'fpv_fiber', 'fpv', 'mor', 'mor'],
    uav_ace: isRed
      ? ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'bmb', 'ew', 'ass', 'mor']
      : ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'bmb', 'ew', 'ass', 'mor'],
    artillery_master: isRed
      ? ['inf', 'inf', 'ass', 'atg', 'fpv_fiber', 'supply_truck', 'mor', 'mor', 'fpv_fiber', 'fpv', 'ew']
      : ['inf', 'inf', 'ass', 'atg', 'fpv_fiber', 'supply_truck', 'mor', 'mor', 'fpv_fiber', 'fpv', 'ew'],
    stormtrooper: isRed
      ? ['inf', 'inf', 'ass', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'bmb', 'ew']
      : ['inf', 'inf', 'ass', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'bmb', 'ew'],
    logistics_chief: isRed
      ? ['inf', 'inf', 'ass', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew']
      : ['inf', 'inf', 'ass', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew'],
    future_general: isRed
      ? ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew', 'bmb']
      : ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'mor', 'mor', 'ew', 'bmb']
  };

  const fallbackOrder = isRed
    ? ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'fpv', 'apc', 'mor', 'ew', 'fpv_fiber', 'ass', 'tnk']
    : ['inf', 'inf', 'atg', 'fpv_fiber', 'supply_truck', 'fpv_fiber', 'fpv', 'ass', 'mor', 'ew', 'apc', 'eng'];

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
  if (!tile || !terrain || tile.sealedRubble) return false;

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
    if (
      tile.type === 'building' ||
      tile.type === 'urban_block' ||
      tile.type === 'ruins' ||
      tile.type === 'barricade' ||
      tile.hasBarricade ||
      tile.type === 'bunker' ||
      tile.type === 'trench' ||
      tile.type === 'forest'
    ) {
      return false;
    }
    if (uType.chassis === 'wheeled' && terrain.wheeledPassable === false) return false;
    return terrain.vehiclePassable;
  }
  if (uType.id === 'mor' && (tile.type === 'building' || tile.type === 'urban_block')) {
    return false;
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

  if (!isPlayer && state.scenarioId === 'bakhmut') {
    score += scoreBakhmutEnemyFlankSpawn(state, uType, x, y, alliesList);
  }

  // RC4.2 Steppe / Mobile Spawn Freedom: ensure fpv_fiber & mobile crews never spawn boxed in map corners or obstacle pockets!
  if (isPlayer && (state.scenarioId === 'free_battle' || uType.id === 'fpv_fiber')) {
    let freeAdj = 0;
    for (let di = 0; di < CARDINAL_DIRS.length; di++) {
      const nx = x + CARDINAL_DIRS[di][0];
      const ny = y + CARDINAL_DIRS[di][1];
      if (canPlaceOnTile(state, uType, team, nx, ny)) freeAdj++;
    }
    if (freeAdj >= 2) score += Math.min(4, freeAdj) * 32;
    else score -= 240;
    if ((x === 0 || x === w - 1) && y >= h - 2) score -= 90;
  }

  // Slight deterministic tiebreaker
  score += nextRand(state) * 0.5;
  return score;
}

function countAdjacentRoads(state, x, y) {
  let count = 0;
  for (let i = 0; i < CARDINAL_DIRS.length; i++) {
    const t = getTile(state, x + CARDINAL_DIRS[i][0], y + CARDINAL_DIRS[i][1]);
    if (t && (t.type === 'road' || t.type === 'bridge')) count++;
  }
  return count;
}

function hasRoadLosFromTile(state, x, y, maxDist = 5) {
  const h = state.height;
  const w = state.width;
  for (let dy = 1; dy <= maxDist; dy++) {
    const ny = y + dy;
    if (ny >= h) break;
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      if (nx < 0 || nx >= w) continue;
      if (Math.abs(dx) + dy > maxDist) continue;
      const t = state.grid[ny]?.[nx];
      if (t && (t.type === 'road' || t.type === 'bridge')) {
        if (MapEngine.hasLos(state, x, y, nx, ny)) return true;
      }
    }
  }
  return false;
}

function countDomeTacticalTiles(state, x, y, radius = 4) {
  let coverCount = 0;
  let roadCount = 0;
  const w = state.width;
  const h = state.height;
  const x0 = Math.max(0, x - radius);
  const x1 = Math.min(w - 1, x + radius);
  const y0 = Math.max(0, y - radius);
  const y1 = Math.min(h - 1, y + radius);
  for (let gy = y0; gy <= y1; gy++) {
    for (let gx = x0; gx <= x1; gx++) {
      if (Math.abs(gx - x) + Math.abs(gy - y) > radius) continue;
      const t = state.grid[gy]?.[gx];
      if (!t) continue;
      const tr = TERRAIN[t.type];
      if (tr?.isRoad) roadCount++;
      if ((tr?.cover || 0) > 0) coverCount++;
    }
  }
  return { coverCount, roadCount };
}

function scorePresetEnemySpawnTile(state, uType, x, y, presetId, hub, placedAllies, ewUnit, flankSign) {
  const tile = state.grid[y]?.[x];
  const terr = tile ? TERRAIN[tile.type] : null;
  const w = state.width;
  const h = state.height;
  const cx = hub ? hub.x : Math.floor(w / 2);
  const cy = hub ? hub.y : 1;
  const cover = terr?.cover || 0;
  const isRoad = Boolean(terr?.isRoad);
  const isForest = tile?.type === 'forest';
  const isOpenSector = state.scenarioId === 'free_battle';
  const isUrbanCover = tile?.type === 'building' || tile?.type === 'ruins' || tile?.type === 'trench' || tile?.type === 'bunker';
  const adjRoads = countAdjacentRoads(state, x, y);
  const hqDist = manhattanDist(x, y, cx, cy);
  const ewRadius = GAME_CONSTANTS.EW_DOME_RADIUS || 4;

  let score = 0;

  if (presetId === 'crossfire_atgm') {
    if (uType.id === 'atg') {
      // Opposite-flank crossfire ATGMs in building/ruins/trench/forest with LOS onto road avenues
      const placedAtgs = placedAllies.filter((a) => a.typeId === 'atg');
      const targetSide = placedAtgs.length % 2 === 0 ? -1 : 1;
      const sideOffset = (x - cx) * targetSide;
      score += sideOffset >= 2 ? 95 : sideOffset > 0 ? 35 : -55;
      score += isUrbanCover ? 70 : cover > 0 ? 45 : -25;
      if (isOpenSector) {
        // Open Sector: lock ATGMs into opposite-flank bunkers/strongpoints/windbreaks holding flanking corridors
        if (tile?.type === 'bunker' || tile?.type === 'building') score += 80;
        else if (tile?.type === 'trench') score += 62;
        else if (isForest) score += 48;
        if (sideOffset >= 3) score += 45;
        if (y >= 3 && y <= 5) score += 32;
      }
      if (hasRoadLosFromTile(state, x, y, 6)) score += 65;
      if (adjRoads > 0) score += 20;
      score += y * 10; // overlooking belt without over-extending into early stalemate
    } else if (uType.id === 'inf' || uType.id === 'ass') {
      score += isUrbanCover ? 75 : cover > 0 ? 35 : -20;
      if (isOpenSector && isForest) score += 28;
      if (adjRoads > 0) score += 32;
      score += y * 16;
    } else if (uType.id === 'tnk' || uType.id === 'apc') {
      score += isRoad ? 55 : 0;
      if (adjRoads >= 2) score += 25;
      score += y * 8;
      score -= Math.abs(x - cx) * 2.5;
    } else if (uType.id === 'ew') {
      // Rear flank EW station offset from HQ so it never clumps on the HQ tile, staying in the rear belt (y <= cy)
      const desiredX = Math.max(1, Math.min(w - 2, cx - flankSign * 4));
      score -= Math.abs(x - desiredX) * 20;
      score -= Math.abs(y - cy) * 18;
      if (y > cy) score -= 90;
      if (hqDist <= 1) score -= 180;
      else if (hqDist >= 3 && hqDist <= 6) score += 65;
      if (cover > 0) score += 24;
      if (isRoad || adjRoads > 0) score += 16;
    } else {
      score -= y * 10;
      if (cover > 0) score += 25;
    }
  } else if (presetId === 'ew_fortress') {
    if (uType.id === 'ew') {
      // Central-forward EW Fortress node: shifted off HQ into the heart of the defensive line (y = cy + 2),
      // shielding main armor group + HQ approaches with R=4 dome while staying behind front infantry screen!
      const forwardY = isOpenSector
        ? Math.min(Math.floor(h * 0.32), Math.max(cy + 2, 3))
        : Math.min(Math.floor(h * 0.30), Math.max(cy + 2, 2));
      const desiredX = Math.max(2, Math.min(w - 3, cx + flankSign * (isOpenSector ? 1 : 2)));
      const domeStats = countDomeTacticalTiles(state, x, y, ewRadius);
      score -= Math.abs(x - desiredX) * 18;
      score -= Math.abs(y - forwardY) * 26;
      if (y === forwardY || y === forwardY + 1) score += 125;
      else if (y > forwardY + 1) score -= 50;
      else score -= 110;
      if (isOpenSector && y <= cy + 1) score -= 140;
      if (hqDist <= 1) score -= 240;
      else if (hqDist >= 2 && hqDist <= ewRadius) score += 135;
      else if (hqDist === ewRadius + 1) score += 45;
      score += Math.min(48, domeStats.roadCount * 3.5 + domeStats.coverCount * 2.2);
      if (isUrbanCover || cover > 0) score += 32;
      if (isRoad || adjRoads > 0) score += 26;
    } else if (uType.id === 'tnk' || uType.id === 'apc') {
      const ewX = ewUnit ? ewUnit.x : Math.max(2, Math.min(w - 3, cx + flankSign * 2));
      const ewY = ewUnit ? ewUnit.y : Math.min(Math.floor(h * 0.36), Math.max(cy + 2, 3));
      const dEw = manhattanDist(x, y, ewX, ewY);
      score += dEw <= 3 ? 145 : dEw <= ewRadius ? 95 : -95;
      score += isRoad ? 35 : 0;
      score += y * 8;
    } else if (uType.id === 'inf' || uType.id === 'ass') {
      const ewX = ewUnit ? ewUnit.x : cx;
      const ewY = ewUnit ? ewUnit.y : Math.max(cy + 2, 3);
      const dEw = manhattanDist(x, y, ewX, ewY);
      score += dEw <= ewRadius ? 85 : -20;
      score += isUrbanCover ? 65 : cover > 0 ? 32 : -10;
      score += y * 14;
    } else {
      const ewX = ewUnit ? ewUnit.x : cx;
      const ewY = ewUnit ? ewUnit.y : Math.max(cy + 2, 3);
      const dEw = manhattanDist(x, y, ewX, ewY);
      score += dEw <= ewRadius ? 45 : 0;
      score -= y * 8;
      score -= hqDist * 4;
      if (cover > 0 || isRoad) score += 20;
    }
  } else if (presetId === 'roaming_arty') {
    if (uType.id === 'mrl') {
      // Roaming MLRS strictly on road corridor with >= 2 adjacent road tiles for shoot-and-scoot!
      score += isRoad ? 145 : -120;
      score += adjRoads * 48;
      score -= y * 12; // 2nd line rear road
      score += Math.abs(x - cx) >= 2 ? 28 : 0;
    } else if (uType.id === 'mor') {
      score -= y * 10;
      score += isUrbanCover ? 68 : cover > 0 ? 48 : 0;
      // Spread 2 mortars onto opposite sides of center
      const placedMors = placedAllies.filter((a) => a.typeId === 'mor');
      const side = placedMors.length % 2 === 0 ? -1 : 1;
      score += (x - cx) * side >= 2 ? 58 : 0;
    } else if (uType.id === 'atg') {
      // Forward road-screen ATGM protecting artillery avenues from armored spearhead
      score += isUrbanCover ? 80 : cover > 0 ? 45 : -25;
      if (hasRoadLosFromTile(state, x, y, 6)) score += 72;
      if (adjRoads > 0) score += 25;
      score += y * 15;
    } else if (uType.id === 'ew') {
      // Rear flank road EW protecting artillery park, offset from HQ
      const desiredX = Math.max(1, Math.min(w - 2, cx + flankSign * 4));
      score -= Math.abs(x - desiredX) * 18;
      score -= Math.abs(y - Math.max(0, cy)) * 10;
      if (hqDist <= 1) score -= 180;
      else if (hqDist >= 3 && hqDist <= 6) score += 60;
      if (isRoad || adjRoads > 0) score += 28;
    } else if (uType.id === 'inf' || uType.id === 'ass') {
      score += y * 18;
      score += isUrbanCover ? 78 : cover > 0 ? 38 : -15;
    } else if (uType.id === 'tnk' || uType.id === 'apc') {
      score += isRoad ? 45 : 0;
      score += y * 12;
    } else {
      score -= y * 10;
      score -= Math.abs(x - cx) * 3;
    }
  } else if (presetId === 'elastic_defense') {
    // Deep echeloned defense near HQ with assault ambushes along road approaches
    if (uType.id === 'ass') {
      score += isUrbanCover ? 95 : cover > 0 ? 40 : -35;
      if (isOpenSector && (tile?.type === 'bunker' || tile?.type === 'building' || tile?.type === 'trench')) score += 32;
      else if (isOpenSector && isForest) score += 22;
      if (adjRoads > 0) score += 48;
      score += hqDist >= 2 && hqDist <= 5 ? 70 : -hqDist * 8;
      score += y * 10;
    } else if (uType.id === 'inf' || uType.id === 'atg') {
      score += isUrbanCover ? 75 : cover > 0 ? 35 : -20;
      if (isOpenSector && (tile?.type === 'bunker' || tile?.type === 'trench' || isForest)) score += 24;
      score += hqDist <= 4 ? 65 : -hqDist * 6;
      if (hasRoadLosFromTile(state, x, y, 5)) score += 35;
    } else if (uType.id === 'tnk' || uType.id === 'apc') {
      score += hqDist <= 4 ? 85 : -hqDist * 10;
      score += isRoad ? 40 : 0;
    } else if (uType.id === 'ew') {
      // Deep lateral EW beside HQ (2..4 tiles away, never on HQ doorstep!)
      const desiredX = Math.max(1, Math.min(w - 2, cx + flankSign * 3));
      score -= Math.abs(x - desiredX) * 20;
      score -= Math.abs(y - cy) * 14;
      if (hqDist <= 1) score -= 180;
      else if (hqDist >= 2 && hqDist <= 4) score += 80;
      if (cover > 0 || isRoad) score += 20;
    } else {
      score += hqDist <= 3 ? 75 : -hqDist * 12;
      if (cover > 0) score += 20;
    }
  }

  // Hard supply proximity & anti-cluster dispersion
  const hqRadius = GAME_CONSTANTS.HQ_SUPPLY_RADIUS || 5;
  if (hqDist <= hqRadius + 2) score += 160;
  else score -= (hqDist - hqRadius) * 25;

  for (let ai = 0; ai < placedAllies.length; ai++) {
    const ally = placedAllies[ai];
    const d = Math.abs(x - ally.x) + Math.abs(y - ally.y);
    if (ally.typeId === 'hq_bunker') {
      if (d === 1 && uType.id !== 'inf' && uType.id !== 'ass') score -= 24;
      continue;
    }
    if (d === 1) score -= 125;
    else if (d === 2) score -= 20;
  }

  if (state.scenarioId === 'bakhmut') {
    score += scoreBakhmutEnemyFlankSpawn(state, uType, x, y, placedAllies);
  }

  score += nextRand(state) * 0.5;
  return score;
}

/**
 * Deterministic Bakhmut (18x14) northern flank staging for enemy armor & coordinated flank-screen infantry:
 *   - Armor (`tnk`, `apc`, `tec`) stages at northern corridor entrances (`y = 1..2`) aligned with separated
 *     longitudinal avenues (`x = 6` West Flank, `x = 14` East Flank, `x = 10` Center-Right), never clumped in one column.
 *   - Assault / infantry ambush groups (`ass`, `inf`, `atg`) disperse across Row-2 strongpoints & corridor flanks (`y = 2..5`).
 */
function scoreBakhmutEnemyFlankSpawn(state, uType, x, y, placedAllies) {
  if (!state || !uType) return 0;
  const tile = state.grid?.[y]?.[x];
  const isRoad = tile?.type === 'road' || tile?.type === 'bridge';
  let bonus = 0;

  if (uType.category === 'armor') {
    // Anchor strictly on northern staging line y = 1..2 at separated flank corridor heads (x = 6, 14, 10)
    if (y === 1 || y === 2) bonus += 165;
    else if (y === 0) bonus += 20;
    else bonus -= (y - 2) * 260;

    if (isRoad) bonus += 95;
    const dOuterFlank = Math.min(Math.abs(x - 6), Math.abs(x - 14));
    const dCenterLane = Math.abs(x - 10);
    // Prefer outer flank corridor heads (x=6 and x=14) first, then x=10 for 3rd vehicle on Hard
    const placedArmor = (placedAllies || []).filter((a) => {
      const at = getUnitType(a.typeId);
      return at && at.category === 'armor';
    });
    if (placedArmor.length < 2) {
      bonus += Math.max(0, 130 - dOuterFlank * 34);
    } else {
      const dAnyCorridor = Math.min(dOuterFlank, dCenterLane);
      bonus += Math.max(0, 125 - dAnyCorridor * 32);
    }

    for (let i = 0; i < placedArmor.length; i++) {
      const dx = Math.abs(x - placedArmor[i].x);
      if (dx <= 2) bonus -= 420;
      else if (dx <= 3) bonus -= 180;
      else if (dx >= 6) bonus += 145;
      else bonus += 65;
    }
  } else if (uType.id === 'ass' || uType.id === 'inf' || uType.id === 'atg') {
    // Emphasize deep quarter cover ambushes flanking the x=6, x=10, x=14 corridors (strictly north of y >= 7)
    if (y >= 3 && y <= 5) {
      if (tile?.type === 'building' || tile?.type === 'bunker') bonus += 95;
      else if (tile?.type === 'ruins' || tile?.type === 'trench') bonus += 55;
    }
    const nearFlankLane = Math.min(Math.abs(x - 6), Math.abs(x - 14), Math.abs(x - 2));
    if (nearFlankLane <= 2) bonus += 38;
    const placedInf = (placedAllies || []).filter((a) => a.typeId === 'ass' || a.typeId === 'inf' || a.typeId === 'atg');
    const westInf = placedInf.filter((a) => a.x <= 8).length;
    const eastInf = placedInf.filter((a) => a.x >= 9).length;
    if (westInf > eastInf && x >= 10) bonus += 52;
    else if (eastInf > westInf && x <= 7) bonus += 52;
  }
  return bonus;
}

/**
 * Apply deterministic 3-tier enemy armor & escort progression on Bakhmut (`18x14`):
 *   - `easy` (`advantage` / `easy`): light wheeled/BTR support (`1 x apc`, `1 x tec`, `0 x tnk`, `0 x mrl`) + deep infantry ambushes;
 *   - `medium` (`parity` / `medium`): balanced `1 x tnk` + `1 x apc` on opposite northern flank approaches;
 *   - `hard` (`minority` / `hard`): reinforced `2 x tnk` + `1 x apc` + coordinated RPG/assault (`ass >= 3`) & ATGM flank screens.
 */
export function applyBakhmutEnemyArmorProgression(enemyList, tier = 'easy') {
  const profile = BAKHMUT_ENEMY_ARMOR_PROFILES[tier] || BAKHMUT_ENEMY_ARMOR_PROFILES.easy;
  const counts = new Map();
  for (const item of normalizeSelectionList(enemyList)) {
    const uType = getUnitType(item.id);
    if (!uType) continue;
    // Strip baseline armor (`tnk`, `apc`, `tec`) so the exact difficulty tier armor package is applied cleanly
    if (uType.category === 'armor') continue;
    if (!profile.allowMlrs && item.id === 'mrl') {
      counts.set('inf', (counts.get('inf') || 0) + item.n);
      continue;
    }
    counts.set(item.id, (counts.get(item.id) || 0) + item.n);
  }

  for (const arm of profile.armor) {
    counts.set(arm.id, (counts.get(arm.id) || 0) + arm.n);
  }
  if ((counts.get('ass') || 0) < profile.minAssault) {
    counts.set('ass', profile.minAssault);
  }
  if ((counts.get('inf') || 0) < profile.minInfantry) {
    counts.set('inf', profile.minInfantry);
  }
  if (profile.minAtgm > 0 && (counts.get('atg') || 0) < profile.minAtgm) {
    counts.set('atg', profile.minAtgm);
  }

  return Array.from(counts.entries()).map(([id, n]) => ({ id, n }));
}

function findSpawnTileForUnit(state, uType, team, presetOpts = null) {
  const w = state.width;
  const h = state.height;
  const hub = (state.supplyNodes || []).find((n) => n.team === team) || null;
  const isPlayer = team === 'player';
  const mapGen = state.scenario?.mapGen || 'random';
  const isUrban = mapGen === 'urban' || mapGen === 'siege';
  const isDefense = mapGen === 'defense';
  const presetId = !isPlayer && presetOpts?.presetId && presetOpts.presetId !== 'etalon' ? presetOpts.presetId : null;

  // Wide neutral buffer zone between armies on Turn 1 so enemy tanks NEVER reach our HQ on Turn 1!
  const playerBandTop = isUrban
    ? Math.max(0, h - 3)
    : isDefense
      ? Math.max(0, h - 4)
      : Math.max(Math.ceil(h * 0.68), h - 3);
  let enemyBandBottom = isUrban
    ? Math.min(h - 1, 2)
    : isDefense
      ? Math.min(h - 1, 2)
      : Math.min(Math.floor(h * 0.25), 2);

  // Procedural defense presets can place forward ambush/ATGM/assault/EW-fortress elements onto the enemy defense belt (y <= 4..5)
  if (presetId) {
    const maxPresetY = Math.min(Math.floor(h * 0.42), 5);
    if (
      (presetId === 'crossfire_atgm' && (uType.id === 'atg' || uType.id === 'inf' || uType.id === 'ass')) ||
      (presetId === 'elastic_defense' && (uType.id === 'ass' || uType.id === 'atg')) ||
      (presetId === 'roaming_arty' && (uType.id === 'inf' || uType.id === 'ass' || uType.id === 'atg')) ||
      (presetId === 'ew_fortress' && (uType.id === 'ew' || uType.id === 'inf' || uType.id === 'ass' || uType.id === 'apc' || uType.id === 'tnk'))
    ) {
      enemyBandBottom = Math.max(enemyBandBottom, maxPresetY);
    } else {
      enemyBandBottom = Math.max(enemyBandBottom, Math.min(3, Math.floor(h * 0.30)));
    }
  }
  if (!isPlayer && state.scenarioId === 'bakhmut') {
    if (uType.category === 'armor') {
      // Enemy armor on Bakhmut strictly starts on northern line y = 0..2 and advances into flank corridors!
      enemyBandBottom = Math.min(h - 1, 2);
    } else if (uType.id === 'ass' || uType.id === 'inf' || uType.id === 'atg') {
      // Infantry ambush groups can garrison Row-2 quarter depth (y <= 5), never near southern avenue (y >= 7)!
      enemyBandBottom = Math.max(enemyBandBottom, Math.min(h - 1, 5));
    }
  }

  const yStart = uType.chassis === 'naval' ? 0 : isPlayer ? playerBandTop : 0;
  const yEnd = uType.chassis === 'naval' ? h - 1 : isPlayer ? h - 1 : enemyBandBottom;

  const placedAllies = (state.units || []).filter((u) => u.alive && u.team === team);
  const teamTrucks = placedAllies.filter((u) => u.typeId === 'supply_truck');
  const ewUnit = presetId ? placedAllies.find((u) => u.typeId === 'ew') || null : null;
  const flankSign = presetOpts?.flankSign ?? 1;
  let best = null;
  let bestScore = -Infinity;

  for (let y = yStart; y <= yEnd; y++) {
    for (let x = 0; x < w; x++) {
      if (!canPlaceOnTile(state, uType, team, x, y)) continue;
      const sc = presetId
        ? scorePresetEnemySpawnTile(state, uType, x, y, presetId, hub, placedAllies, ewUnit, flankSign)
        : scoreSpawnTile(state, uType, team, x, y, hub, placedAllies, teamTrucks);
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
  // Always anchor Field HQ near the CENTER of the team's rear strip so both flanks stay supplied.
  // On Bakhmut (18x14), anchor player HQ at rear fence row (8, 13) centered on the middle 5-storey block (x=7..9) between tnk #1 (6,12) and tnk #2 (10,12).
  const isBakhmutPlayerHq = state.scenarioId === 'bakhmut' && team === 'player' && state.height >= 14;
  const centerX = isBakhmutPlayerHq ? 8 : Math.floor(state.width / 2);
  const centerY = isBakhmutPlayerHq ? state.height - 1 : (team === 'player' ? state.height - 2 : 1);
  if (isBakhmutPlayerHq) {
    const hqRearTile = getTile(state, centerX, centerY);
    if (hqRearTile && hqRearTile.type === 'crater') {
      hqRearTile.type = 'grass';
    }
  }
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

function placeCuratedBakhmutPlayerForces(state, list, { isProceduralEligible = false, opDiff = null } = {}) {
  const w = state.width;
  const h = state.height;
  if (w < 18 || h < 14) return list;

  // 3-echelon full-width southern front deployment on Bakhmut (18x14, gx=0..17, gy=10..13):
  //   1st Echelon (front line at first block corners, gy=10, left -> right):
  //     ass #1 (2,10 left passage), inf #1 (5,10 left-center corner), ass #2 (10,10 central avenue, Turn-1 active),
  //     inf #2 (12,10 right-center corner), ass #3 (15,10 right passage)
  //   2nd Echelon (street axes behind infantry, gy=12):
  //     apc (2,12 left street), tnk #1 (6,12 left-center avenue), tnk #2 (10,12 right-center avenue)
  //   3rd Echelon (rear line along southern PO-2 fence, gy=13, with hq_bunker centered at (8,13)):
  //     fpv (4,13), mor #1 (5,13), mor #2 (11,13), ew (13,13), fpv_fiber (16,13)
  const curated = {
    ass: [[2, 10], [10, 10], [15, 10]],
    inf: [[5, 10], [12, 10]],
    tnk: [[6, 12], [10, 12]],
    apc: [[2, 12]],
    mor: [[5, 13], [11, 13]],
    fpv: [[4, 13]],
    fpv_fiber: [[16, 13]],
    ew: [[13, 13]]
  };

  const remaining = [];
  for (const entry of list) {
    const uType = getUnitType(entry.id);
    if (!uType) continue;
    const slots = curated[entry.id] ? [...curated[entry.id]] : [];
    let unplaced = 0;

    for (let i = 0; i < entry.n; i++) {
      let placed = false;
      while (slots.length > 0 && !placed) {
        const [sx, sy] = slots.shift();
        if (sy >= h - 3) {
          const stTile = getTile(state, sx, sy);
          if (stTile && stTile.type === 'crater') {
            stTile.type = 'grass';
          }
        }
        if (canPlaceOnTile(state, uType, 'player', sx, sy)) {
          const u = createUnit(state, entry.id, 'player', sx, sy);
          const ammoProf = BAKHMUT_AMMO_PROFILE[u.typeId];
          if (ammoProf) {
            if ('ammo' in ammoProf) {
              u.ammo = ammoProf.ammo;
              u.maxAmmo = ammoProf.ammo;
            }
            if ('grenadeAmmo' in ammoProf) {
              u.grenadeAmmo = ammoProf.grenadeAmmo;
              u.maxGrenadeAmmo = ammoProf.grenadeAmmo;
            }
            if ('rpgAmmo' in ammoProf) {
              u.rpgAmmo = ammoProf.rpgAmmo;
              u.maxRpgAmmo = ammoProf.rpgAmmo;
            }
          }
          if (isProceduralEligible && opDiff && opDiff.id !== 'advantage') {
            if (u.typeId === 'supply_truck' && Number.isFinite(opDiff.playerSupplyPool)) {
              u.supplyPool = opDiff.playerSupplyPool;
              u.maxSupplyPool = opDiff.playerSupplyPool;
              u.resupplyCharges = opDiff.playerSupplyPool;
              u.maxResupplyCharges = opDiff.playerSupplyPool;
            }
            if ((opDiff.playerAmmoDelta || 0) < 0 && typeof u.ammo === 'number' && u.ammo > 1) {
              u.ammo = Math.max(1, u.ammo + opDiff.playerAmmoDelta);
              u.maxAmmo = Math.max(1, u.ammo);
            }
            if ((opDiff.playerSmokeDelta || 0) < 0 && typeof u.smokeCharges === 'number' && u.smokeCharges > 1) {
              u.smokeCharges = Math.max(1, u.smokeCharges + opDiff.playerSmokeDelta);
              u.maxSmokeCharges = Math.max(1, u.smokeCharges);
            }
          }
          state.units.push(u);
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
    unit.status = 'combat_ready';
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
    state.units.push(createUnit(state, 'fpv', 'player', 7, 7));
    state.units.push(createUnit(state, 'tnk', 'enemy', 6, 2));
    state.units.push(createUnit(state, 'inf', 'enemy', 8, 2));
    return true;
  }
  if (scId === 'tut_2_ew_supply') {
    const fiber = createUnit(state, 'fpv_fiber', 'player', 5, 7);
    fiber.ammo = 2; // Ready for immediate EW strike through jamming dome
    state.units.push(fiber);
    state.units.push(createUnit(state, 'mor', 'player', 6, 7));
    state.units.push(createUnit(state, 'ass', 'player', 6, 6));
    state.units.push(createUnit(state, 'supply_truck', 'player', 4, 7));

    // Step 1 target: Enemy EW station at [4,4] (visible on Turn 1; destroying it MUST NOT end the lesson!)
    const enemyEw = createUnit(state, 'ew', 'enemy', 4, 4);
    enemyEw.ewActive = true;
    enemyEw.spotted = true;
    if (enemyEw.concealedFor) enemyEw.concealedFor.player = false;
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

    // Step 2/3 target: Fortified infantry garrison inside building [6,4] (requires Mortar + Assault after EW falls)
    const garrison = createUnit(state, 'inf', 'enemy', 6, 4);
    garrison.maxHp = 120;
    garrison.hp = 120;
    garrison.entrenched = true;
    garrison.spotted = true;
    if (garrison.concealedFor) garrison.concealedFor.player = false;
    state.units.push(garrison);
    return true;
  }
  if (scId === 'tut_3_night_hq') {
    // Tune enemy HQ bunker HP for a crisp 3-5 turn night-raid tutorial (requires real fire + missile, never a Turn-1 walk-in!)
    const enemyHq = state.units.find((u) => u.team === 'enemy' && u.typeId === 'hq_bunker');
    if (enemyHq) {
      enemyHq.maxHp = 240;
      enemyHq.hp = 240;
    }

    // RC4.8: Lesson 3 starts without Recon UAV — night recon runs via HQ Spy Satellite!
    // Stage Fiber-FPV at frontline ruins [5,7] so APC [6,5] (d=3) & EW [5,3] (d=4) are cleanly inside normal strike range,
    // and spread south squads neatly so markers never collide.
    state.units.push(createUnit(state, 'fpv_fiber', 'player', 5, 7));
    state.units.push(createUnit(state, 'ass', 'player', 6, 9, { attachments: ['thermal_optics'] }));
    state.units.push(createUnit(state, 'atg', 'player', 8, 9, { attachments: ['thermal_optics'] }));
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

/**
 * Apply pure tactical difficulty adjustments (roster delta ONLY — never synthetic HP/armor inflation)
 * for the `(presetId, operationDifficulty)` factory.
 */
export function applyOperationDifficultyToRosters(playerList, enemyList, presetId, operationDifficultyId = 'advantage', opts = {}) {
  const opDiff = getOperationDifficulty(operationDifficultyId);
  const pMap = new Map();
  for (const it of playerList || []) {
    if (it && it.id && it.n > 0) pMap.set(it.id, (pMap.get(it.id) || 0) + it.n);
  }
  const eMap = new Map();
  for (const it of enemyList || []) {
    if (it && it.id && it.n > 0) eMap.set(it.id, (eMap.get(it.id) || 0) + it.n);
  }

  if (opDiff.id !== 'advantage') {
    if (!opts.lockPlayerRoster) {
      for (const rem of opDiff.playerRosterRemove || []) {
        const cur = pMap.get(rem.id) || 0;
        const next = Math.max(0, cur - (rem.n || 0));
        if (next > 0) pMap.set(rem.id, next);
        else pMap.delete(rem.id);
      }
    }
    if (!opts.lockEnemyRoster) {
      for (const add of opDiff.enemyRosterAddGlobal || []) {
        if (add && add.id && add.n > 0) {
          eMap.set(add.id, (eMap.get(add.id) || 0) + add.n);
        }
      }
      const presetAdds = opDiff.enemyRosterAddByPreset?.[presetId] || [];
      for (const add of presetAdds) {
        if (add && add.id && add.n > 0) {
          eMap.set(add.id, (eMap.get(add.id) || 0) + add.n);
        }
      }
    }
  }

  return {
    playerList: Array.from(pMap.entries()).map(([id, n]) => ({ id, n })),
    enemyList: Array.from(eMap.entries()).map(([id, n]) => ({ id, n }))
  };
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

  // Resolve defense preset deterministically via core PRNG for non-tutorial battles
  const requestedPreset = loadoutOptions?.defensePreset || state.defensePresetMode || 'auto';
  const isProceduralEligible =
    !state.scenario?.isTutorial &&
    !state.scenario?.isPuzzle &&
    state.scenarioId !== 'training_ground' &&
    state.scenarioId !== 'kyiv_highway_2022';

  let activePreset = 'etalon';
  if (isProceduralEligible) {
    if (PROCEDURAL_DEFENSE_PRESETS.includes(requestedPreset)) {
      activePreset = requestedPreset;
    } else if (requestedPreset === 'auto') {
      const idx = nextRandInt(state, 0, PROCEDURAL_DEFENSE_PRESETS.length - 1);
      activePreset = PROCEDURAL_DEFENSE_PRESETS[idx];
    } else {
      activePreset = 'etalon';
    }
  }
  state.defensePresetMode = requestedPreset;
  state.defensePreset = activePreset;
  state.reserveTriggered = false;
  state.reserveTriggerTurn = null;
  state.reserveSpawnCoords = [];
  state.cbSignatures = [];

  const presetDef = DEFENSE_PRESETS[activePreset] || null;
  const presetFlankSign = nextRand(state) < 0.5 ? -1 : 1;

  let enemyList = [];
  if (activePreset !== 'etalon' && presetDef?.enemyRoster && !loadoutOptions?.lockEnemyRoster) {
    enemyList = normalizeSelectionList(presetDef.enemyRoster);
  } else if (scenario?.presetForces?.enemy) {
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

  const opDiffId = state.operationDifficulty || 'advantage';
  const opDiff = getOperationDifficulty(opDiffId);
  if (!state.enemyArmorTier) {
    state.enemyArmorTier = resolveEnemyDifficultyTier(state);
  }
  if (isProceduralEligible && opDiff.id !== 'advantage') {
    const adjusted = applyOperationDifficultyToRosters(playerList, enemyList, activePreset, opDiff.id, {
      lockPlayerRoster: Boolean(loadoutOptions?.lockPlayerRoster),
      lockEnemyRoster: Boolean(loadoutOptions?.lockEnemyRoster)
    });
    playerList = adjusted.playerList;
    enemyList = adjusted.enemyList;
  }
  // Sector Bakhmut 3-tier tactical enemy armor & escort progression (`easy` / `medium` / `hard`)
  if (state.scenarioId === 'bakhmut' && !loadoutOptions?.lockEnemyRoster) {
    enemyList = applyBakhmutEnemyArmorProgression(enemyList, state.enemyArmorTier);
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
  } else if (state.scenarioId === 'bakhmut') {
    playerList = placeCuratedBakhmutPlayerForces(state, playerList, { isProceduralEligible, opDiff });
  }

  // Spawn priority: supply_truck first; on Bakhmut place enemy armor early onto separated northern flank corridor heads
  for (const [team, rawList] of [
    ['player', playerList],
    ['enemy', enemyList]
  ]) {
    const spawnPriority = (id) => {
      if (id === 'supply_truck') return 0;
      if (team === 'enemy' && state.scenarioId === 'bakhmut' && (id === 'tnk' || id === 'apc' || id === 'tec')) return 1;
      if (team === 'enemy' && activePreset === 'ew_fortress' && id === 'ew') return 1;
      if (team === 'enemy' && activePreset === 'roaming_arty' && (id === 'mrl' || id === 'mor')) return 1;
      if (team === 'enemy' && activePreset === 'crossfire_atgm' && id === 'atg') return 1;
      if (team === 'enemy' && activePreset === 'elastic_defense' && id === 'ass') return 1;
      return 2;
    };
    const orderedList = [...rawList].sort((a, b) => spawnPriority(a.id) - spawnPriority(b.id));
    const presetOpts = team === 'enemy' ? { presetId: activePreset, flankSign: presetFlankSign } : null;
    for (const entry of orderedList) {
      const uType = getUnitType(entry.id);
      if (!uType) continue;
      for (let i = 0; i < entry.n; i++) {
        const pos = findSpawnTileForUnit(state, uType, team, presetOpts);
        if (pos) {
          const u = createUnit(state, entry.id, team, pos.x, pos.y);
          if (team === 'player' && isProceduralEligible && opDiff.id !== 'advantage') {
            if (u.typeId === 'supply_truck' && Number.isFinite(opDiff.playerSupplyPool)) {
              u.supplyPool = opDiff.playerSupplyPool;
              u.maxSupplyPool = opDiff.playerSupplyPool;
              u.resupplyCharges = opDiff.playerSupplyPool;
              u.maxResupplyCharges = opDiff.playerSupplyPool;
            }
            if ((opDiff.playerAmmoDelta || 0) < 0 && typeof u.ammo === 'number' && u.ammo > 1) {
              u.ammo = Math.max(1, u.ammo + opDiff.playerAmmoDelta);
              u.maxAmmo = Math.max(1, u.ammo);
            }
            if ((opDiff.playerSmokeDelta || 0) < 0 && typeof u.smokeCharges === 'number' && u.smokeCharges > 1) {
              u.smokeCharges = Math.max(1, u.smokeCharges + opDiff.playerSmokeDelta);
              u.maxSmokeCharges = Math.max(1, u.smokeCharges);
            }
          }
          if (team === 'enemy' && activePreset === 'roaming_arty' && entry.id === 'mrl') {
            u.deployCooldownLeft = 1; // Roaming MLRS ready from Turn 2!
          }
          state.units.push(u);
        }
      }
    }
  }

  // RC4.2 Steppe Breakthrough Guarantee: player `fpv_fiber` MUST have >= 2 reachable green movement tiles on Turn 1!
  if (state.scenarioId === 'free_battle') {
    const fiberUnits = getAliveUnits(state, 'player').filter((u) => u.typeId === 'fpv_fiber');
    const fiberDef = getUnitType('fpv_fiber');
    for (let fi = 0; fi < fiberUnits.length; fi++) {
      const fu = fiberUnits[fi];
      const curReach = MapEngine.getReachableTiles(state, fu) || [];
      if (curReach.length >= 2) continue;
      // Search player deployment band (h-4..h-1) deterministically for a free tile with >= 2 reachable moves
      const h = state.height;
      const w = state.width;
      const yMin = Math.max(0, h - 4);
      let relocated = false;
      for (let ry = h - 2; ry >= yMin && !relocated; ry--) {
        for (let rx = 1; rx < w - 1 && !relocated; rx++) {
          if (!canPlaceOnTile(state, fiberDef, 'player', rx, ry)) continue;
          const prevX = fu.x;
          const prevY = fu.y;
          fu.x = rx;
          fu.y = ry;
          const testReach = MapEngine.getReachableTiles(state, fu) || [];
          if (testReach.length >= 2) {
            relocated = true;
          } else {
            fu.x = prevX;
            fu.y = prevY;
          }
        }
      }
      // Last-resort guarantee: clear up to 2 adjacent impassable tiles to open grass next to fpv_fiber
      if (!relocated) {
        let opened = 0;
        for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
          if (opened >= 2) break;
          const nx = fu.x + dx;
          const ny = fu.y + dy;
          if (!isInBounds(state, nx, ny) || getUnitAt(state, nx, ny)) continue;
          const nt = getTile(state, nx, ny);
          if (nt && nt.type !== 'grass' && nt.type !== 'road') {
            nt.type = 'grass';
            opened++;
          }
        }
      }
    }
  }

  // Activate EW domes at battle start (radius 4) symmetrically for enemy and allied EW stations
  // so Turn-1 EW jamming physics (radio UAV jammed, fiber-optic UAV immune) are immediately live!
  const allowAutoPlayerEw = !state.scenario?.isTutorial && !state.scenario?.isPuzzle;
  const initialEwUnits = getAliveUnits(state).filter(
    (u) => u.typeId === 'ew' && (u.team === 'enemy' || allowAutoPlayerEw)
  );
  for (const ew of initialEwUnits) {
    ew.ewActive = true;
    const ewDef = getUnitType(ew.typeId);
    const baseR = ewDef?.ewRadius || GAME_CONSTANTS.EW_DOME_RADIUS || 4;
    const r = ew.team === 'enemy'
      ? baseR + (getCombatDifficulty(state?.combatDifficulty).enemyEwRadiusBonus || 0)
      : baseR;
    state.ewZones.push({
      unitUid: ew.uid,
      unitId: ew.uid,
      team: ew.team,
      x: ew.x,
      y: ew.y,
      radius: r,
      turn: 1,
      turnsLeft: 2,
      active: true
    });
  }

  // Record initial enemy combat count for Step 2 Mobile Reserve (>=45% loss trigger)
  state.initialEnemyCombatCount = getAliveUnits(state, 'enemy').filter(
    (u) => u.typeId !== 'hq_bunker' && u.typeId !== 'for'
  ).length;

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
      u.overwatch = false;
      u.inCover = false;
      u.inForestStealth = false;
      continue;
    }
    const isSupp = u.status === 'suppressed' || u.status === 'concussed';
    u.suppressed = isSupp;
    const uTileSync = grid?.[u.y]?.[u.x] || null;
    const uTerrainSync = uTileSync ? TERRAIN[uTileSync.type] : null;
    const uDefSync = getUnitType(u.typeId);
    const oppKeySync = u.team === 'player' ? 'enemy' : 'player';
    u.inCover = Boolean(!uDefSync?.staticObj && uTerrainSync && (uTerrainSync.cover || 0) >= 0.25);
    u.inForestStealth = Boolean(
      !uDefSync?.staticObj &&
      uTileSync &&
      uTileSync.type === 'forest' &&
      !uTileSync.felledTrees &&
      u.concealedFor?.[oppKeySync] === true
    );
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
    const uDefOw = getUnitType(tid);
    const isDirectOwType = Boolean(
      uDefOw &&
      uDefOw.category !== 'artillery' &&
      !uDefOw.abilities?.includes('indirect') &&
      (tid === 'inf' || tid === 'ass' || tid === 'atg' || tid === 'tnk' || (u.entrenched && (tid === 'apc' || tid === 'ifv')))
    );
    const isV2DefendArmor = Boolean(
      isBakhmutTacticalV2(state) && u.entrenched && (tid === 'tnk' || tid === 'apc')
    );
    if (
      !isSupp &&
      (isV2DefendArmor || (!u.spotted && !u.ambushRevealed)) &&
      !u.overwatchUsedThisTurn &&
      isDirectOwType &&
      (u.ammo === null || u.ammo === undefined || u.ammo > 0)
    ) {
      const tt = grid[u.y]?.[u.x]?.type;
      owReady = (u.entrenched || tid === 'tnk')
        ? tt !== 'water'
        : (tt === 'building' || tt === 'ruins' || tt === 'bunker' || tt === 'trench');
    }
    u.overwatchReady = owReady;
    u.overwatch = owReady;
  }
  syncArmorFireLanes(state);
}

/**
 * Stage 2.10a Node 2.1: Pure defend/overwatch activation eligibility rule.
 * Under Bakhmut tacticalRulesV2, armor (`tnk`, `apc`) can explicitly activate [F] Defend / overwatch
 * with >= 1 AP remaining; non-bakhmut scenarios (e.g. `kyiv_highway_2022`) keep exact baseline behavior.
 */
export function canUnitActivateDefend(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  const ap = Number(unit.ap || 0);
  if (isBakhmutTacticalV2(state) && (unit.typeId === 'tnk' || unit.typeId === 'apc')) {
    return ap >= 1 - 1e-6;
  }
  return ap > 1e-6;
}

export function syncArmorFireLanes(state) {
  if (!state) return [];
  if (!isBakhmutTacticalV2(state)) {
    state.armorFireLanes = [];
    return state.armorFireLanes;
  }
  const lanes = [];
  const units = state.units || [];
  const pFog = state.fog?.player;
  const curTurn = state.turn || 1;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.embarkedInId != null || u.team !== 'enemy') continue;
    if (u.typeId !== 'tnk' && u.typeId !== 'apc' && u.typeId !== 'ifv') continue;
    const isSupp = u.suppressed || u.status === 'suppressed' || u.status === 'concussed';
    if (isSupp) continue;
    const inAmbushDefend = Boolean(u.entrenched || u.ambushPosture || u.overwatch || u.overwatchReady);
    if (!inAmbushDefend) continue;
    const fogVis = Array.isArray(pFog) ? pFog[u.y]?.[u.x] === 0 : true;
    const spotTileVis = Array.isArray(state.spottedTiles) && state.spottedTiles.some((st) => (
      st && st.team === 'player' && (st.expiresTurn == null || st.expiresTurn >= curTurn) &&
      (Math.abs(st.x - u.x) + Math.abs(st.y - u.y)) <= (st.radius ?? 0)
    ));
    const isVisibleToPlayer = Boolean(u.spotted || spotTileVis || (fogVis && u.concealedFor?.player !== true));
    if (!isVisibleToPlayer) continue;

    const uDef = getUnitType(u.typeId);
    const maxR = Math.max(3, uDef?.range || (u.typeId === 'tnk' ? 5 : 4));
    const yaw = Number.isFinite(u.facingYaw) ? u.facingYaw : -Math.PI / 2;
    const fx = Math.cos(yaw);
    const fy = -Math.sin(yaw);
    const dirX = Math.abs(fx) >= 0.38 ? Math.sign(fx) : 0;
    const dirY = Math.abs(fy) >= 0.38 ? Math.sign(fy) : (dirX === 0 ? 1 : 0);
    const tiles = [];
    for (let ty = Math.max(0, u.y - maxR); ty <= Math.min(state.height - 1, u.y + maxR); ty++) {
      for (let tx = Math.max(0, u.x - maxR); tx <= Math.min(state.width - 1, u.x + maxR); tx++) {
        if (tx === u.x && ty === u.y) continue;
        const dist = Math.abs(tx - u.x) + Math.abs(ty - u.y);
        if (dist < 1 || dist > maxR) continue;
        const vx = tx - u.x;
        const vy = ty - u.y;
        const vLen = Math.hypot(vx, vy);
        if (vLen < 1e-6) continue;
        const dot = (fx * vx + fy * vy) / vLen;
        // Narrow tactical street corridor (~+-26 deg around barrel facing)
        if (dot < 0.895) continue;
        const tl = state.grid?.[ty]?.[tx];
        if (!tl || tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'water') continue;
        if (typeof MapEngine?.hasLos === 'function' && !MapEngine.hasLos(state, u.x, u.y, tx, ty)) continue;
        tiles.push({ x: tx, y: ty, dist });
      }
    }
    if (tiles.length > 0) {
      tiles.sort((a, b) => a.dist - b.dist || a.y - b.y || a.x - b.x);
      lanes.push({
        sourceUid: u.uid,
        typeId: u.typeId,
        fromX: u.x,
        fromY: u.y,
        dirX,
        dirY,
        facingYaw: yaw,
        tiles
      });
    }
  }
  state.armorFireLanes = lanes;
  return lanes;
}

function recordMoveCost(unit, cost) {
  const spent = unit.moveApSpent ?? unit.moveApSpentThisTurn ?? 0;
  unit.moveApSpent = Math.round((spent + cost) * 100) / 100;
  unit.moveApSpentThisTurn = unit.moveApSpent; // Legacy replay/telemetry field.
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
    halted: false,
    haltReason: null,
    haltReasonKey: null,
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
      halted: false,
      haltReason: null,
      haltReasonKey: null,
      killed: false
    };
  }

  const destOcc = getUnitAt(state, tx, ty);
  if (destOcc && destOcc.uid !== unit.uid) return fail('hud.mode_normal');

  const moveBudget = MapEngine.getRemainingMoveApBudget(unit);
  if (moveBudget <= 0) return fail('click.no_ap_t');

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
        const sc = MapEngine.getStepCost(state, unit, prev.x, prev.y, cur.x, cur.y, null, Math.max(0, moveBudget - totalOverrideCost));
        if (!Number.isFinite(sc)) {
          validOverride = false;
          break;
        }
        scArr[pi] = sc;
        totalOverrideCost = Math.round((totalOverrideCost + sc) * 100) / 100;
      }
      if (validOverride && totalOverrideCost <= moveBudget + 1e-6) {
        pathResult = { reachable: true, cost: totalOverrideCost, path: pathOverride };
        precompStepCosts = scArr;
      }
    }
    if (!pathResult) {
      const fullCheck = MapEngine.findPath(state, unit, tx, ty);
      if (fullCheck.reachable && fullCheck.cost <= moveBudget + 1e-6) {
        pathResult = { reachable: true, cost: fullCheck.cost, path: fullCheck.path };
      }
    }
  } else {
    const foundPath = MapEngine.findPath(state, unit, tx, ty);
    if (foundPath && foundPath.reachable && foundPath.cost <= moveBudget + 1e-6) {
      pathResult = foundPath;
    } else {
      pathResult = { reachable: false, cost: foundPath?.cost ?? Infinity, path: [] };
    }
  }

  // Turn 1 airborne paradrop fallback when target is unreachable by foot or outside AP
  const canParadrop =
    !pathOverride &&
    uType?.abilities?.includes('paradrop') &&
    !unit.moved &&
    state.turn === 1 &&
    moveBudget >= GAME_CONSTANTS.PARADROP_AP_COST &&
    (!pathResult || !pathResult.reachable || pathResult.cost > moveBudget + 1e-6);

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
      halted: Boolean(drop.mineTriggered),
      haltReason: drop.mineTriggered ? 'mine_hit' : null,
      haltReasonKey: drop.mineTriggered ? 'halt.mine_hit' : null,
      killed: drop.killed
    };
  }

  if (!pathResult || !pathResult.reachable || pathResult.cost > moveBudget + 1e-6) {
    return fail('hud.mode_normal');
  }

  const startAp = unit.ap;
  let apLeft = unit.ap;
  let moveBudgetLeft = moveBudget;
  const chassis = CHASSIS[uType?.chassis || 'foot'];
  const walkedPath = [];
  let mineTriggered = false;
  let mineDamage = 0;
  let overwatchTriggered = false;
  let overwatchDamage = 0;
  let overwatchFromHidden = false;
  const overwatchEvents = [];
  let haltReason = null; // 'mine_hit' | 'ambush' | 'suppressed' | null
  let killed = false;
  let bogged = false;
  let prevX = unit.x;
  let prevY = unit.y;
  let lastSafeUnoccupied = { x: unit.x, y: unit.y };
  const teamFogGrid = state.fog?.[unit.team === 'enemy' ? 'ai' : 'player'] || null;
  const oppTeamForMove = unit.team === 'player' ? 'enemy' : 'player';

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
  const findHiddenEnemyAt = (qx, qy) => {
    for (let ui = 0; ui < unitsArr.length; ui++) {
      const o = unitsArr[ui];
      if (o && o.alive && o.team === oppTeamForMove && o.embarkedInId === null && o.x === qx && o.y === qy) {
        return o;
      }
    }
    return null;
  };

  for (let stepIdx = 0; stepIdx < pathResult.path.length; stepIdx++) {
    const step = pathResult.path[stepIdx];
    if (step.x === unit.x && step.y === unit.y) {
      walkedPath.push({ x: step.x, y: step.y });
      continue;
    }

    // RC3.9/RC4.0: Fog-of-war ambush check — if an opposing unit occupies the next step along the route,
    // reveal it and halt immediately BEFORE colliding with it. Only label as 'ambush' for direct-fire threats with LOS!
    const blockingEnemy = findHiddenEnemyAt(step.x, step.y);
    if (blockingEnemy) {
      blockingEnemy.spotted = true;
      if (blockingEnemy.concealedFor) blockingEnemy.concealedFor[unit.team] = false;
      const bType = getUnitType(blockingEnemy.typeId);
      const isDirectThreat = Boolean(
        bType &&
        (bType.damage || 0) > 0 &&
        bType.category !== 'artillery' &&
        !bType.abilities?.includes('indirect') &&
        MapEngine.hasLos(state, unit.x, unit.y, blockingEnemy.x, blockingEnemy.y)
      );
      if (isDirectThreat) {
        haltReason = 'ambush';
      }
      break;
    }

    const stepCost = precompStepCosts ? precompStepCosts[stepIdx] : MapEngine.getStepCost(state, unit, prevX, prevY, step.x, step.y, null, moveBudgetLeft);
    if (apLeft + 1e-6 < stepCost || moveBudgetLeft + 1e-6 < stepCost) {
      if (overwatchTriggered && !haltReason) {
        haltReason = overwatchFromHidden ? 'ambush' : 'suppressed';
      }
      break;
    }
    apLeft = Math.max(0, Math.round((apLeft - stepCost) * 100) / 100);
    moveBudgetLeft = Math.max(0, Math.round((moveBudgetLeft - stepCost) * 100) / 100);

    const moveDx = step.x - prevX;
    const moveDy = step.y - prevY;
    if (moveDx !== 0 || moveDy !== 0) {
      unit.facingYaw = Math.atan2(-moveDy, moveDx);
    }
    unit.x = step.x;
    unit.y = step.y;
    prevX = step.x;
    prevY = step.y;
    unit.moved = true;
    unit.didActionThisTurn = true;
    unit.entrenched = false;
    unit.ambushPosture = false;
    unit.stationaryTurns = 0;
    walkedPath.push({ x: step.x, y: step.y });

    if (!isTileOccupiedByOther(step.x, step.y)) {
      lastSafeUnoccupied = { x: step.x, y: step.y };
    }

    if (unit.ewActive && Array.isArray(state.ewZones)) {
      const ewZone = state.ewZones.find((z) => z && (z.unitId === unit.uid || z.unitUid === unit.uid));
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
      haltReason = 'mine_hit';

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

    // Step 5: Anti-Personnel Field Mine trigger (hidden from enemy until stepped on: deals damage + suppression + morale shock!)
    if (
      !chassis?.isAir &&
      tile &&
      tile.apMineOwner &&
      tile.apMineOwner !== unit.team
    ) {
      const apDmg = Math.max(12, Math.round(tile.apMineDamage || 32));
      unit.hp = Math.max(0, unit.hp - apDmg);
      tile.apMineOwner = null;
      tile.apMineDetectedBy = [];
      tile.scorched = true;
      state.stats.minesTriggered = (state.stats.minesTriggered || 0) + 1;
      mineTriggered = true;
      mineDamage += apDmg;
      haltReason = 'mine_hit';
      unit.status = 'suppressed';
      unit.suppressed = true;
      unit._recoverTurn = (state.turn || 1) + 1;
      adjustUnitMorale(state, unit, -15);
      addSummaryEvent(
        state,
        'summary.ap_mine_hit',
        { unit: uType.nameKey, unitKey: uType.nameKey, damage: apDmg },
        unit.team
      );
      if (unit.hp <= 0) {
        if (unit.team === 'player' && uType?.chassis === 'foot' && !uType?.staticObj && !unit.critWounded) {
          unit.hp = 1;
          unit.alive = true;
          unit.critWounded = true;
          unit.critWoundTurns = 2;
          unit.bleeding = false;
          unit.ap = 0;
          unit.acted = true;
          unit.status = 'immobilized';
          addSummaryEvent(state, 'summary.crit_wounded', { unit: uType.nameKey, unitKey: uType.nameKey }, unit.team);
        } else {
          unit.alive = false;
          killed = true;
          handleCarrierDestroyedCargo(state, unit);
        }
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
          // RC4.0: Never trigger ambush/overwatch from indirect artillery/mortars or watchers lacking direct LOS!
          if (!wType || wType.category === 'artillery' || wType.abilities?.includes('indirect')) continue;
          if (!MapEngine.hasLos(state, watcher.x, watcher.y, step.x, step.y)) continue;
          const watcherWasHidden = Boolean(
            !watcher.spotted &&
            (teamFogGrid?.[watcher.y]?.[watcher.x] === 1 || watcher.concealedFor?.[unit.team] === true)
          );
          if (watcherWasHidden) overwatchFromHidden = true;
          watcher.overwatchUsedThisTurn = true;
          watcher.didActionThisTurn = true;
          watcher.overwatchReady = false;
          watcher.overwatch = false;
          // Stage 5.8 Node 1.2: Firing an ambush/overwatch shot immediately exposes the shooter's tile
          // for the current AND next turn so the ambushed squad can retaliate with Rifle/Grenade/RPG!
          watcher.spotted = true;
          watcher.ambushRevealed = true;
          if (!watcher.concealedFor) watcher.concealedFor = { player: false, enemy: false };
          watcher.concealedFor[unit.team] = false;
          if (teamFogGrid?.[watcher.y]) {
            teamFogGrid[watcher.y][watcher.x] = 0;
          }
          if (!Array.isArray(state.spottedTiles)) state.spottedTiles = [];
          const owExpTurn = (state.turn || 1) + 1;
          const existingOwSpot = state.spottedTiles.find(
            (st) => st && st.team === unit.team && st.x === watcher.x && st.y === watcher.y && st.source === 'ambush_fire'
          );
          if (existingOwSpot) {
            existingOwSpot.expiresTurn = Math.max(existingOwSpot.expiresTurn || owExpTurn, owExpTurn);
          } else {
            state.spottedTiles.push({
              x: watcher.x,
              y: watcher.y,
              radius: 0,
              team: unit.team,
              expiresTurn: owExpTurn,
              source: 'ambush_fire',
              spotterUnitId: unit.uid ?? null
            });
          }
          if (thr.isRpgAmbush && watcher.maxRpgAmmo != null) {
            watcher.rpgAmmo = Math.max(0, (watcher.rpgAmmo ?? 0) - 1);
          } else if (watcher.ammo !== null && watcher.ammo !== undefined) {
            watcher.ammo = Math.max(0, watcher.ammo - 1);
          }

          const hpBefore = unit.hp;
          const rawDmg = thr.damage;
          const apPen = thr.apPenalty || 1;
          unit.hp = Math.max(0, unit.hp - rawDmg);
          const dmg = Math.max(0, hpBefore - unit.hp);
          if (thr.isRpgAmbush) {
            apLeft = 0;
            unit.ap = 0;
          } else {
            apLeft = Math.max(0, Math.round((apLeft - apPen) * 100) / 100);
          }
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
            hpBefore,
            hpAfter: unit.hp,
            apLost: apPen,
            wasHidden: watcherWasHidden,
            isRpgAmbush: Boolean(thr.isRpgAmbush),
            hitArc: thr.isRpgAmbush ? 'flank' : null,
            flankHit: Boolean(thr.isRpgAmbush),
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

          if (owKilled || thr.isRpgAmbush) {
            haltReason = (watcherWasHidden || thr.isRpgAmbush) ? 'ambush' : 'suppressed';
            break;
          }
        }
        if (killed) break;
      }
    }

    // RC3.9/RC4.0: Ambush encounter in Fog of War — stepping adjacent (dist <= 1) to a previously unseen
    // DIRECT-FIRE enemy with clear LOS while more steps remain halts the advance immediately so the commander can react.
    // Strictly excludes indirect artillery/mortars and enemies behind LOS-blocking buildings!
    if (unit.alive && !killed && !chassis?.isAir && stepIdx < pathResult.path.length - 1) {
      let spottedAmbush = false;
      const stepTileCur = getTile(state, step.x, step.y);
      for (let ui = 0; ui < unitsArr.length; ui++) {
        const ou = unitsArr[ui];
        if (!ou || !ou.alive || ou.team !== oppTeamForMove || ou.embarkedInId !== null) continue;
        if (Math.abs(ou.x - step.x) + Math.abs(ou.y - step.y) <= 1) {
          const ouType = getUnitType(ou.typeId);
          const isDirectAmbushUnit = Boolean(
            ouType &&
            (ouType.damage || 0) > 0 &&
            ouType.category !== 'artillery' &&
            !ouType.abilities?.includes('indirect')
          );
          if (!isDirectAmbushUnit) continue;
          const ouTile = getTile(state, ou.x, ou.y);
          // Exclude enemies lacking direct LOS (or separated by impassable urban blocks)
          if (ouTile?.type === 'urban_block' || stepTileCur?.type === 'urban_block') continue;
          if (!MapEngine.hasLos(state, ou.x, ou.y, step.x, step.y)) continue;
          const wasUnseen = !ou.spotted && (teamFogGrid?.[ou.y]?.[ou.x] === 1 || ou.concealedFor?.[unit.team] === true);
          if (wasUnseen) {
            ou.spotted = true;
            if (ou.concealedFor) ou.concealedFor[unit.team] = false;
            spottedAmbush = true;
          }
        }
      }
      if (spottedAmbush) {
        haltReason = 'ambush';
        break;
      }
    }
  }

  // Hard invariant: two alive ground units can NEVER end up standing on the same tile!
  if (unit.alive && !killed) {
    if (isTileOccupiedByOther(unit.x, unit.y)) {
      unit.x = lastSafeUnoccupied.x;
      unit.y = lastSafeUnoccupied.y;
    }
    // RC4.0: Auto-cover in buildings/ruins — infantry & assault squads automatically gain cover/entrenched defense on entry!
    const finalTile = getTile(state, unit.x, unit.y);
    if (
      finalTile &&
      (finalTile.type === 'building' || finalTile.type === 'ruins') &&
      (unit.typeId === 'inf' || unit.typeId === 'ass' || uType?.category === 'infantry')
    ) {
      unit.entrenched = true;
    }
  }
  unit.ap = apLeft;
  // Only walked steps count against the cap. Overwatch and AP cleanup are separate.
  recordMoveCost(unit, moveBudget - moveBudgetLeft);
  trimUnusableFractionalAp(state, unit);
  const actualCost = Math.max(0, Math.round((startAp - unit.ap) * 100) / 100);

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
  _refreshUnitConcealmentAfterMove(state, unit, uType);
  updateIntelContacts(state);
  syncUnitTacticalStatuses(state);

  const reachedTarget = unit.x === tx && unit.y === ty;
  if (!haltReason && !reachedTarget) {
    if (mineTriggered) haltReason = 'mine_hit';
    else if (overwatchTriggered) haltReason = overwatchFromHidden ? 'ambush' : 'suppressed';
  }
  const halted = Boolean(haltReason);

  // RC4.4 Ambush AP Clean Exit: if a combat unit halts in an ambush (`halt.ambush`) with leftover AP
  // strictly below its minimum attack cost (e.g. tank at 1 AP when attack costs 2 AP), zero out AP
  // immediately so the squad never hangs as dead weight and auto-switch advances cleanly.
  let ambushApZeroed = false;
  if (unit.alive && !killed && haltReason === 'ambush' && (unit.ap || 0) > 0) {
    const fireApCost = uType?.attackApCost ?? GAME_CONSTANTS.ATTACK_AP_COST ?? 2;
    const isCombatUnit = Boolean(uType && !uType.staticObj && (uType.damage || 0) > 0 && (uType.range || 0) > 0);
    if (isCombatUnit && unit.ap < fireApCost - 1e-6) {
      unit.ap = 0;
      ambushApZeroed = true;
    }
  }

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
    halted,
    haltReason,
    haltReasonKey: haltReason ? `halt.${haltReason}` : null,
    ambushApZeroed,
    killed,
    evacuated,
    hqCaptured
  };
}

function _refreshUnitConcealmentAfterMove(state, unit, uType) {
  if (!state || !unit || !unit.alive || unit.embarkedInId !== null) return;
  const oppTeam = unit.team === 'player' ? 'enemy' : 'player';
  const tileNow = getTile(state, unit.x, unit.y);
  const rawCovC = tileNow ? (TERRAIN[tileNow.type]?.concealment ?? 0) : 0;
  const covC = tileNow?.felledTrees ? Math.max(0, rawCovC - 1) : rawCovC;
  const uStealth = uType?.signature?.stealth ?? 3;
  const isFootInForest = Boolean(tileNow?.type === 'forest' && !tileNow.felledTrees && uType?.chassis === 'foot');
  const isNightNow = (state.timeOfDay || 'day') === 'night';
  const hideDist = isNightNow ? 1 : 2;
  const canStealthHere = isFootInForest || (covC >= (isNightNow ? 1 : 2) && uStealth >= (isNightNow ? 4 : 5));
  if (!unit.concealedFor) unit.concealedFor = { player: false, enemy: false };
  if (!canStealthHere || uType?.staticObj) {
    unit.concealedFor[oppTeam] = false;
    return;
  }
  const inOppSpottedZone = (state.spottedTiles || []).some(
    (sz) => sz && sz.team === oppTeam && manhattanDist(sz.x, sz.y, unit.x, unit.y) <= sz.radius
  );
  let exposedByOpp = inOppSpottedZone;
  if (!exposedByOpp) {
    const unitsArr = state.units || [];
    for (let oi = 0; oi < unitsArr.length; oi++) {
      const ou = unitsArr[oi];
      if (!ou || !ou.alive || ou.team !== oppTeam || ou.embarkedInId !== null) continue;
      const dOpp = Math.abs(ou.x - unit.x) + Math.abs(ou.y - unit.y);
      if (dOpp <= hideDist) {
        exposedByOpp = true;
        break;
      }
      const oDef = getUnitType(ou.typeId);
      if ((oDef?.category === 'recon' || oDef?.abilities?.includes('recon_drone')) && dOpp <= (oDef.vision || 4)) {
        exposedByOpp = true;
        break;
      }
    }
  }
  if (!exposedByOpp) {
    unit.spotted = false;
    unit.concealedFor[oppTeam] = true;
  } else {
    unit.concealedFor[oppTeam] = false;
  }
}

// The same bounded flood supplies previews and orders. Only a validated rotation
// may end on an occupied tile, and the partner pays one movement AP to respond.
export function getMovementOptions(state, unit) {
  const moves = [], swaps = [];
  for (const route of MapEngine.getReachableTiles(state, unit, { includeAllies: true })) {
    const ally = getUnitAt(state, route.x, route.y);
    if (!ally) {
      moves.push(route);
    } else if (checkSwapRoute(state, unit, ally, route).ok) {
      swaps.push({ ...route, swapUnitId: ally.uid });
    }
  }
  return { moves, swaps };
}

export function canSwapUnits(state, unitA, unitB) {
  return checkSwapRoute(state, unitA, unitB, null);
}

function checkSwapRoute(state, unitA, unitB, route) {
  if (!state || !unitA || !unitB || !unitA.alive || !unitB.alive) {
    return { ok: false, reason: 'invalid', reasonKey: 'swap.err_invalid', costA: Infinity, costB: Infinity };
  }
  if (unitA.uid === unitB.uid || unitA.team !== unitB.team) {
    return { ok: false, reason: 'invalid', reasonKey: 'swap.err_invalid', costA: Infinity, costB: Infinity };
  }
  if (unitA.embarkedInId != null || unitB.embarkedInId != null) {
    return { ok: false, reason: 'embarked', reasonKey: 'swap.err_embarked', costA: Infinity, costB: Infinity };
  }
  const defA = getUnitType(unitA.typeId);
  const defB = getUnitType(unitB.typeId);
  if (
    !defA || !defB ||
    defA.staticObj || defB.staticObj ||
    (unitA.maxAp || 0) <= 0 || (unitB.maxAp || 0) <= 0
  ) {
    return { ok: false, reason: 'static', reasonKey: 'swap.err_static', costA: Infinity, costB: Infinity };
  }
  if (unitA.status === 'immobilized' || unitB.status === 'immobilized') {
    return { ok: false, reason: 'immobilized', reasonKey: 'swap.err_immobilized', costA: Infinity, costB: Infinity };
  }
  if (unitA.rotatedThisTurn || unitB.rotatedThisTurn || unitA.swappedThisTurn || unitB.swappedThisTurn) {
    return { ok: false, reason: 'already_swapped', reasonKey: 'swap.err_once_per_turn', costA: Infinity, costB: Infinity };
  }
  if (!isInBounds(state, unitA.x, unitA.y) || !isInBounds(state, unitB.x, unitB.y)) {
    return { ok: false, reason: 'invalid', reasonKey: 'swap.err_invalid', costA: Infinity, costB: Infinity };
  }
  const orthoDist = Math.abs(unitA.x - unitB.x) + Math.abs(unitA.y - unitB.y);
  if (orthoDist < 1 || orthoDist > 3) {
    return { ok: false, reason: 'not_adjacent', reasonKey: 'swap.err_not_adjacent', costA: Infinity, costB: Infinity };
  }

  const costB = 1;
  if (!Number.isFinite(MapEngine.getMoveCost(state, unitA, unitB.x, unitB.y)) ||
      !Number.isFinite(MapEngine.getMoveCost(state, unitB, unitA.x, unitA.y))) {
    return { ok: false, reason: 'impassable', reasonKey: 'swap.err_impassable', costA: Infinity, costB };
  }
  const budget = MapEngine.getRemainingMoveApBudget(unitA);
  if (!route && budget > 0) {
    route = MapEngine.getReachableTiles(state, unitA, { includeAllies: true })
      .find(m => m.x === unitB.x && m.y === unitB.y);
  }
  const costA = route?.cost ?? Infinity;
  if (costA > budget + 1e-6 || MapEngine.getRemainingMoveApBudget(unitB) < costB) {
    return { ok: false, reason: 'no_ap', reasonKey: 'swap.err_no_ap', costA, costB };
  }
  if (route.path.length > 4) {
    return { ok: false, reason: 'not_adjacent', reasonKey: 'swap.err_not_adjacent', costA, costB };
  }
  return { ok: true, reason: null, reasonKey: null, costA, costB, path: route.path };
}

/**
 * Pure deterministic rotation (atomic position swap) between two mobile allies.
 * Safely updates coordinates, AP, building/ruins garrison auto-cover, EW zones, supply, fog of war,
 * concealment, RER bearings, and tactical statuses without ever leaving two units on one tile.
 * @param {object} state
 * @param {object} unitA
 * @param {object} unitB
 * @returns {object}
 */
export function swapUnits(state, unitA, unitB) {
  const check = canSwapUnits(state, unitA, unitB);
  if (!check.ok) {
    return {
      ok: false,
      reason: check.reason,
      reasonKey: check.reasonKey,
      unitAId: unitA?.uid ?? null,
      unitBId: unitB?.uid ?? null,
      costA: check.costA,
      costB: check.costB,
      fromA: null,
      toA: null,
      fromB: null,
      toB: null,
      pathA: [],
      pathB: []
    };
  }

  const ax = unitA.x;
  const ay = unitA.y;
  const bx = unitB.x;
  const by = unitB.y;
  const costA = check.costA;
  const costB = check.costB;
  const defA = getUnitType(unitA.typeId);
  const defB = getUnitType(unitB.typeId);

  // Atomic coordinate exchange (never leaves duplicate tile occupancy)
  unitA.x = bx;
  unitA.y = by;
  unitB.x = ax;
  unitB.y = ay;

  // Charge both the total AP pool and the per-turn movement cap.
  unitA.ap = Math.max(0, Math.round(((unitA.ap || 0) - costA) * 100) / 100);
  unitB.ap = Math.max(0, Math.round(((unitB.ap || 0) - costB) * 100) / 100);
  recordMoveCost(unitA, costA);
  recordMoveCost(unitB, costB);

  unitA.moved = true;
  unitA.didActionThisTurn = true;
  unitA.swappedThisTurn = true;
  unitA.rotatedThisTurn = true;
  unitA.entrenched = false;

  unitB.moved = true;
  unitB.didActionThisTurn = true;
  unitB.swappedThisTurn = true;
  unitB.rotatedThisTurn = true;
  unitB.entrenched = false;

  const pair = [
    [unitA, defA],
    [unitB, defB]
  ];
  for (let i = 0; i < pair.length; i++) {
    const u = pair[i][0];
    const def = pair[i][1];
    const finalTile = getTile(state, u.x, u.y);
    if (
      finalTile &&
      (finalTile.type === 'building' || finalTile.type === 'ruins') &&
      (u.typeId === 'inf' || u.typeId === 'ass' || def?.category === 'infantry')
    ) {
      u.entrenched = true;
    }
    if (u.ewActive && Array.isArray(state.ewZones)) {
      const ewZone = state.ewZones.find((z) => z && (z.unitId === u.uid || z.unitUid === u.uid));
      if (ewZone) {
        ewZone.x = u.x;
        ewZone.y = u.y;
      }
    }
    if (u.hasWounded) {
      tryAutoEvacuateWounded(state, u);
    }
    if (u.typeId === 'supply_truck' || u.typeId === 'apc' || u.typeId === 'hel') {
      checkAdjacentEvacuationsForCarrier(state, u);
    }
    if (u.typeId === 'eng' || (Array.isArray(u.attachments) && u.attachments.length > 0)) {
      detectNearbyMines(state, u.team);
    }
    if (u.typeId === 'supply_truck' || u.typeId === 'hq_bunker') {
      MapEngine.updateSupplyLines(state, u.team);
    } else {
      MapEngine.updateUnitSupplyQuick(state, u);
    }
    MapEngine.updateFogForMovedUnit(state, u);
    _refreshUnitConcealmentAfterMove(state, u, def);
  }

  updateRerBearings(state);
  updateIntelContacts(state);
  syncUnitTacticalStatuses(state);

  addSummaryEvent(
    state,
    'summary.units_swapped',
    {
      unitA: defA?.nameKey || unitA.typeId,
      unitB: defB?.nameKey || unitB.typeId
    },
    unitA.team
  );

  return {
    ok: true,
    reason: null,
    reasonKey: null,
    unitAId: unitA.uid,
    unitBId: unitB.uid,
    costA,
    costB,
    fromA: { x: ax, y: ay },
    toA: { x: bx, y: by },
    fromB: { x: bx, y: by },
    toB: { x: ax, y: ay },
    pathA: check.path,
    pathB: check.path.slice().reverse()
  };
}

/**
 * Zero out dead leftover AP stubs (e.g. `0.5/4` or `0.5/5` after slope movement, or a trapped
 * vehicle with 1 AP surrounded only by 3-AP offroad) whenever the unit cannot fire, cannot use
 * any special ability, and has AP strictly below the cheapest passable adjacent step.
 * 100% pure & deterministic.
 * @param {object} state
 * @param {object} unit
 * @returns {boolean}
 */
export function trimUnusableFractionalAp(state, unit) {
  if (!state || !unit || !unit.alive || (unit.ap || 0) <= 0) return false;
  const uDef = getUnitType(unit.typeId);
  if (!uDef || uDef.staticObj) return false;

  const curAp = unit.ap;
  if (uDef.maxMoveAp != null && curAp >= 1 && canUnitActivateDefend(state, unit)) return false;
  const hasFired = Boolean(unit.acted || unit.attacked);
  const fireApCost = uDef.attackApCost ?? GAME_CONSTANTS.ATTACK_AP_COST ?? 2;
  const hasAmmo = unit.maxAmmo == null || (unit.ammo || 0) > 0;
  const hasBattery = unit.maxBattery == null || (unit.battery || 0) > 0;
  if (
    !hasFired &&
    curAp >= fireApCost - 1e-6 &&
    (uDef.damage || 0) > 0 &&
    (uDef.range || 0) > 0 &&
    hasAmmo &&
    hasBattery
  ) {
    return false;
  }

  // If AP >= 1, keep it if any 1-AP special action is still available
  if (curAp >= 1 - 1e-6) {
    const ab = uDef.abilities || [];
    if (
      !hasFired &&
      (unit.typeId === 'mor' || unit.typeId === 'inf' || unit.typeId === 'ass') &&
      (unit.smokeCooldown || 0) <= 0 &&
      (unit.smokeCharges == null || unit.smokeCharges > 0) &&
      curAp >= (GAME_CONSTANTS.SMOKE_AP_COST || 1) - 1e-6
    ) {
      return false;
    }
    if (!hasFired && ab.includes('jam_drones') && !unit.ewActive && hasBattery) return false;
    if (
      !hasFired &&
      (ab.includes('recon_drone') || ab.includes('global_recon') || ab.includes('sigint_scan')) &&
      hasBattery
    ) {
      return false;
    }
    if (unit.typeId === 'supply_truck' && (unit.supplyPool ?? unit.resupplyCharges ?? 0) > 0) return false;
    if (Array.isArray(unit.cargoIds) && unit.cargoIds.length > 0) return false;
    if (
      ab.includes('lay_mine') ||
      ab.includes('clear_mine') ||
      ab.includes('build_trench') ||
      ab.includes('build_bunker') ||
      ab.includes('repair_unit')
    ) {
      return false;
    }
  }

  let minStepCost = Infinity;
  for (let d = 0; d < CARDINAL_DIRS.length; d++) {
    const nx = unit.x + CARDINAL_DIRS[d][0];
    const ny = unit.y + CARDINAL_DIRS[d][1];
    if (!isInBounds(state, nx, ny)) continue;
    const occ = getUnitAt(state, nx, ny);
    if (occ && occ.alive && occ.uid !== unit.uid) continue;
    const sc = MapEngine.getStepCost(state, unit, unit.x, unit.y, nx, ny);
    if (Number.isFinite(sc) && sc < minStepCost) {
      minStepCost = sc;
    }
  }

  if (MapEngine.getRemainingMoveApBudget(unit) + 1e-6 < minStepCost) {
    unit.ap = 0;
    return true;
  }
  return false;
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
  if (MapEngine.getRemainingMoveApBudget(unit) < GAME_CONSTANTS.PARADROP_AP_COST) {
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
  recordMoveCost(unit, GAME_CONSTANTS.PARADROP_AP_COST);
  unit.x = tx;
  unit.y = ty;
  unit.moved = true;
  unit.didActionThisTurn = true;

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
  if (manhattanDist(passenger.x, passenger.y, carrier.x, carrier.y) > 1 || MapEngine.getRemainingMoveApBudget(passenger) < 1) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }

  passenger.ap = Math.max(0, passenger.ap - 1);
  recordMoveCost(passenger, 1);
  passenger.moved = true;
  passenger.didActionThisTurn = true;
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
  passenger.didActionThisTurn = true;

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
  const isEasySupply = state?.operationDifficulty === 'advantage' || state?.aiDifficulty === 'easy';
  const maxPool = Math.max(1, truckUnit.maxSupplyPool ?? truckUnit.maxResupplyCharges ?? GAME_CONSTANTS.SUPPLY_TRUCK_POOL ?? 6);
  let remPool = truckUnit.supplyPool ?? truckUnit.resupplyCharges;
  if (isEasySupply && typeof remPool === 'number' && remPool <= 0) {
    remPool = maxPool;
    truckUnit.supplyPool = maxPool;
    truckUnit.resupplyCharges = maxPool;
  }
  if (typeof remPool === 'number' && remPool <= 0) {
    return fail('hud.no_ammo');
  }

  const radius = GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2;
  if (manhattanDist(truckUnit.x, truckUnit.y, targetUnit.x, targetUnit.y) > radius) {
    return fail('hud.mode_resupply');
  }

  let ammoRestored = 0;
  let batteryRestored = 0;
  let smokeRestored = 0;
  let unbogged = false;
  let woundedEvacuated = false;
  let supplyRestored = false;

  if (targetUnit.maxAmmo !== null && targetUnit.ammo < targetUnit.maxAmmo) {
    ammoRestored = targetUnit.maxAmmo - targetUnit.ammo;
    targetUnit.ammo = targetUnit.maxAmmo;
  }
  if (targetUnit.maxGrenadeAmmo != null && (targetUnit.grenadeAmmo ?? 0) < targetUnit.maxGrenadeAmmo) {
    ammoRestored += targetUnit.maxGrenadeAmmo - (targetUnit.grenadeAmmo ?? 0);
    targetUnit.grenadeAmmo = targetUnit.maxGrenadeAmmo;
  }
  if (targetUnit.maxRpgAmmo != null && (targetUnit.rpgAmmo ?? 0) < targetUnit.maxRpgAmmo) {
    ammoRestored += targetUnit.maxRpgAmmo - (targetUnit.rpgAmmo ?? 0);
    targetUnit.rpgAmmo = targetUnit.maxRpgAmmo;
  }
  if (targetUnit.maxBattery !== null && targetUnit.battery < targetUnit.maxBattery) {
    batteryRestored = targetUnit.maxBattery - targetUnit.battery;
    targetUnit.battery = targetUnit.maxBattery;
  }
  // RC4.0: Smoke grenades are strictly limited to 1 per battle (never refilled by supply trucks/HQ).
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
  let hpRestored = 0;
  if (targetUnit.maxHp > 0 && (targetUnit.hp || 0) < targetUnit.maxHp) {
    const repairAmt = Math.max(15, Math.round(targetUnit.maxHp * 0.25));
    const nextHp = Math.min(targetUnit.maxHp, (targetUnit.hp || 0) + repairAmt);
    hpRestored = Math.max(0, nextHp - (targetUnit.hp || 0));
    targetUnit.hp = nextHp;
  }

  if (ammoRestored === 0 && batteryRestored === 0 && smokeRestored === 0 && hpRestored === 0 && !unbogged && !woundedEvacuated && !supplyRestored) {
    return fail('hud.supply_ok');
  }

  truckUnit.ap = Math.max(0, truckUnit.ap - GAME_CONSTANTS.RESUPPLY_AP_COST);
  truckUnit.acted = true;
  truckUnit.didActionThisTurn = true;
  if (typeof remPool === 'number') {
    const nextPool = Math.max(0, remPool - 1);
    truckUnit.supplyPool = nextPool;
    truckUnit.resupplyCharges = nextPool;
  }
  state.stats.resupplies = (state.stats.resupplies || 0) + 1;

  return {
    ok: true,
    reasonKey: null,
    ammoRestored,
    batteryRestored,
    smokeRestored,
    hpRestored,
    unbogged,
    woundedEvacuated
  };
}

/**
 * Area-of-Effect (AoE) Resupply: replenishes ALL needy friendly squads within `radius` around `truckUnit`
 * in a single action (spending 1 AP and 1 cargo charge total per AoE delivery).
 */
export function resupplyArea(state, truckUnit, opts = {}) {
  const empty = (reasonKey) => ({
    ok: false,
    reasonKey,
    targets: [],
    resuppliedCount: 0,
    totalAmmoRestored: 0,
    totalBatteryRestored: 0,
    totalHpRestored: 0
  });

  if (!state || !truckUnit?.alive) return empty('hud.select_unit');
  const truckType = getUnitType(truckUnit.typeId);
  if (!truckType || (truckType.id !== 'supply_truck' && !truckType.abilities?.includes('resupply'))) {
    return empty('hud.mode_resupply');
  }
  const apCost = opts.ignoreAp ? 0 : (GAME_CONSTANTS.RESUPPLY_AP_COST || 1);
  if ((truckUnit.ap || 0) < apCost) {
    return empty('hud.mode_resupply');
  }
  const isEasySupply = state?.operationDifficulty === 'advantage' || state?.aiDifficulty === 'easy';
  const maxPool = Math.max(1, truckUnit.maxSupplyPool ?? truckUnit.maxResupplyCharges ?? GAME_CONSTANTS.SUPPLY_TRUCK_POOL ?? 6);
  let remPool = truckUnit.supplyPool ?? truckUnit.resupplyCharges;
  if (isEasySupply && typeof remPool === 'number' && remPool <= 0) {
    remPool = maxPool;
    truckUnit.supplyPool = maxPool;
    truckUnit.resupplyCharges = maxPool;
  }
  if (typeof remPool === 'number' && remPool <= 0) {
    return empty('hud.no_ammo');
  }

  const radius = Math.max(1, Number(opts.radius) || GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2);
  const allies = getAliveUnits(state, truckUnit.team).filter((u) => {
    if (!u || !u.alive || u.uid === truckUnit.uid || u.embarkedInId != null) return false;
    if (u.typeId === 'supply_truck') return false;
    const def = getUnitType(u.typeId);
    if (!def || def.staticObj) return false;
    return manhattanDist(truckUnit.x, truckUnit.y, u.x, u.y) <= radius;
  });

  const targets = [];
  let totalAmmoRestored = 0;
  let totalBatteryRestored = 0;
  let totalHpRestored = 0;

  for (let i = 0; i < allies.length; i++) {
    const targetUnit = allies[i];
    let ammoRestored = 0;
    let batteryRestored = 0;
    let hpRestored = 0;
    let unbogged = false;
    let woundedEvacuated = false;
    let supplyRestored = false;

    if (targetUnit.maxAmmo !== null && targetUnit.maxAmmo !== undefined && targetUnit.ammo < targetUnit.maxAmmo) {
      ammoRestored = targetUnit.maxAmmo - targetUnit.ammo;
      targetUnit.ammo = targetUnit.maxAmmo;
    }
    if (targetUnit.maxBattery !== null && targetUnit.maxBattery !== undefined && targetUnit.battery < targetUnit.maxBattery) {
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
    if (targetUnit.maxHp > 0 && (targetUnit.hp || 0) < targetUnit.maxHp) {
      const repairAmt = Math.max(15, Math.round(targetUnit.maxHp * 0.25));
      const nextHp = Math.min(targetUnit.maxHp, (targetUnit.hp || 0) + repairAmt);
      hpRestored = Math.max(0, nextHp - (targetUnit.hp || 0));
      targetUnit.hp = nextHp;
    }

    if (ammoRestored > 0 || batteryRestored > 0 || hpRestored > 0 || unbogged || woundedEvacuated || supplyRestored) {
      totalAmmoRestored += ammoRestored;
      totalBatteryRestored += batteryRestored;
      totalHpRestored += hpRestored;
      targets.push({
        uid: targetUnit.uid,
        x: targetUnit.x,
        y: targetUnit.y,
        ammoRestored,
        batteryRestored,
        hpRestored,
        unbogged,
        woundedEvacuated,
        supplyRestored
      });
    }
  }

  if (targets.length === 0) {
    return empty('hud.supply_ok');
  }

  truckUnit.ap = Math.max(0, (truckUnit.ap || 0) - apCost);
  truckUnit.acted = true;
  truckUnit.didActionThisTurn = true;
  if (typeof remPool === 'number') {
    const nextPool = Math.max(0, remPool - 1);
    truckUnit.supplyPool = nextPool;
    truckUnit.resupplyCharges = nextPool;
  }
  if (state.stats) {
    state.stats.resupplies = (state.stats.resupplies || 0) + targets.length;
  }

  return {
    ok: true,
    reasonKey: null,
    targets,
    resuppliedCount: targets.length,
    totalAmmoRestored,
    totalBatteryRestored,
    totalHpRestored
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

  const vetKillThreshold = GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2;
  let becameVeteran = false;
  if (!unit.isVeteran && (unit.kills || 0) >= vetKillThreshold) {
    unit.isVeteran = true;
    becameVeteran = true;
    const uTypeVet = getUnitType(unit.typeId);
    addSummaryEvent(
      state,
      'summary.unit_veteran',
      {
        unit: uTypeVet?.nameKey || unit.typeId,
        unitKey: uTypeVet?.nameKey || unit.typeId,
        callsignKey: unit.callsignKey || null,
        callsignNum: unit.callsignNum || 0,
        kills: unit.kills
      },
      unit.team
    );
  }

  let newRank = 0;
  for (const threshold of GAME_CONSTANTS.VETERAN_XP_THRESHOLDS) {
    if (unit.xp >= threshold) newRank++;
  }
  if (unit.isVeteran && newRank < 1) {
    newRank = 1;
  }

  const promoted = newRank > (unit.veteranRank || 0) || becameVeteran;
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
    becameVeteran,
    newRank: unit.veteranRank,
    newTrait,
    xp: unit.xp,
    kills: unit.kills || 0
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

function isIdleDressingType(typeId) {
  return IDLE_DRESSING_TYPES.includes(typeId);
}

function getMaxFieldDressings(unit) {
  if (!unit || !isIdleDressingType(unit.typeId)) return 0;
  if (Number.isFinite(unit.maxFieldDressings)) {
    return Math.max(0, Math.floor(unit.maxFieldDressings));
  }
  return GAME_CONSTANTS.IDLE_FIELD_DRESSING_CHARGES ?? 2;
}

function getFieldDressingsLeft(unit) {
  if (!unit || !isIdleDressingType(unit.typeId)) return 0;
  if (Number.isFinite(unit.fieldDressingsLeft)) {
    return Math.max(0, Math.floor(unit.fieldDressingsLeft));
  }
  return getMaxFieldDressings(unit);
}

function isIdleCoverTerrain(terrainType) {
  return terrainType === 'building' || terrainType === 'ruins' || terrainType === 'trench' || terrainType === 'bunker';
}

function isIdleVehicleType(typeId) {
  return typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv' || typeId === 'mrl' || typeId === 'ew';
}

function isUnitIdleForRecovery(unit) {
  if (!unit || !unit.alive || unit.embarkedInId != null) return false;
  return !unit.moved && !unit.acted && !unit.attacked && !unit.didActionThisTurn && !unit.overwatchUsedThisTurn;
}

function hasAdjacentEnemyForRecovery(state, unit, visibleOnly = false) {
  const oppTeam = unit.team === 'player' ? 'enemy' : 'player';
  const fogKey = unit.team === 'enemy' ? 'ai' : 'player';
  const fogGrid = visibleOnly ? state.fog?.[fogKey] : null;
  const fogInitialized = Boolean(visibleOnly && Array.isArray(fogGrid) && fogGrid[unit.y]?.[unit.x] === 0);
  const units = state.units || [];
  for (let i = 0; i < units.length; i++) {
    const e = units[i];
    if (!e || !e.alive || e.team !== oppTeam || e.embarkedInId != null) continue;
    if (Math.abs(e.x - unit.x) + Math.abs(e.y - unit.y) > 1) continue;
    if (!visibleOnly || !fogInitialized) return true;
    const isVisible = Boolean(
      e.spotted || (fogGrid[e.y]?.[e.x] === 0 && e.concealedFor?.[unit.team] !== true)
    );
    if (isVisible) return true;
  }
  return false;
}

function findRepairSupplyTruck(state, unit) {
  const maxR = GAME_CONSTANTS.IDLE_REPAIR_TRUCK_RADIUS || 2;
  const units = state.units || [];
  let bestTruck = null;
  let bestPool = -1;
  let bestDist = 999;
  for (let i = 0; i < units.length; i++) {
    const tr = units[i];
    if (!tr || !tr.alive || tr.team !== unit.team || tr.embarkedInId != null) continue;
    if (tr.typeId !== 'supply_truck') continue;
    const pool = tr.supplyPool ?? tr.resupplyCharges ?? 0;
    if (pool <= 0) continue;
    const d = Math.abs(tr.x - unit.x) + Math.abs(tr.y - unit.y);
    if (d < 1 || d > maxR) continue;
    if (
      !bestTruck ||
      pool > bestPool ||
      (pool === bestPool && d < bestDist) ||
      (pool === bestPool && d === bestDist && (tr.uid ?? tr.id ?? 0) < (bestTruck.uid ?? bestTruck.id ?? 0))
    ) {
      bestTruck = tr;
      bestPool = pool;
      bestDist = d;
    }
  }
  return bestTruck;
}

/**
 * Pure deterministic preview of expected end-of-turn idle recovery or truck field repair for `unit`.
 * Performs ZERO state mutations; shared by core & UI/inspector/Hold-Position button.
 * @param {object} unit
 * @param {object} state
 * @returns {{ eligible: boolean, kind: 'field_dressing'|'field_repair'|'clear_suppression'|null, healAmount: number, hpBefore: number, hpAfter: number, capHp: number, supplyCost: number, truckId: number|null, truckPool: number, clearsSuppression: boolean, reason: string|null }}
 */
export function previewIdleRecovery(unit, state) {
  const capRatio = GAME_CONSTANTS.IDLE_RECOVERY_CAP_RATIO ?? 0.80;
  const maxHp = Math.max(1, Number(unit?.maxHp) || 1);
  const hpBefore = Math.max(0, Number(unit?.hp) || 0);
  const capHp = Math.floor(maxHp * capRatio);
  const dressingsLeft = getFieldDressingsLeft(unit);
  const maxDressings = getMaxFieldDressings(unit);
  const none = {
    eligible: false,
    kind: null,
    healAmount: 0,
    hpBefore,
    hpAfter: hpBefore,
    capHp,
    supplyCost: 0,
    truckId: null,
    truckPool: 0,
    fieldDressingsLeft: dressingsLeft,
    maxFieldDressings: maxDressings,
    clearsSuppression: false,
    reason: null
  };
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return none;
  if (!isUnitIdleForRecovery(unit)) return { ...none, reason: 'acted' };

  const isSupp = Boolean(unit.suppressed || unit.status === 'suppressed' || unit.status === 'concussed');

  if (isIdleDressingType(unit.typeId)) {
    if (dressingsLeft <= 0) return { ...none, reason: 'no_medkits' };
    const tile = getTile(state, unit.x, unit.y);
    if (!tile || !isIdleCoverTerrain(tile.type)) return { ...none, reason: 'no_cover' };
    if (isSupp) return { ...none, reason: 'suppressed' };
    if (unit.inSupply === false || unit.status === 'out_of_supply' || unit.status === 'exhausted') {
      return { ...none, reason: 'out_of_supply' };
    }
    if (hasAdjacentEnemyForRecovery(state, unit, true)) return { ...none, reason: 'enemy_adjacent' };
    if (hpBefore >= capHp) return { ...none, reason: 'at_cap' };

    const rawHeal = Math.max(1, Math.round(maxHp * (GAME_CONSTANTS.IDLE_INFANTRY_HEAL_RATIO ?? 0.12)));
    const hpAfter = Math.min(capHp, hpBefore + rawHeal);
    const healAmount = Math.max(0, hpAfter - hpBefore);
    if (healAmount <= 0) return { ...none, reason: 'at_cap' };
    return {
      eligible: true,
      kind: 'field_dressing',
      healAmount,
      hpBefore,
      hpAfter,
      capHp,
      supplyCost: 0,
      truckId: null,
      truckPool: 0,
      fieldDressingsLeft: dressingsLeft,
      maxFieldDressings: maxDressings,
      clearsSuppression: false,
      reason: null
    };
  }

  if (isIdleVehicleType(unit.typeId)) {
    const enemyAdj = hasAdjacentEnemyForRecovery(state, unit, false);
    if (!enemyAdj && hpBefore < capHp) {
      const truck = findRepairSupplyTruck(state, unit);
      if (truck) {
        const rawRepair = Math.max(1, Math.round(maxHp * (GAME_CONSTANTS.IDLE_VEHICLE_REPAIR_RATIO ?? 0.15)));
        const hpAfter = Math.min(capHp, hpBefore + rawRepair);
        const healAmount = Math.max(0, hpAfter - hpBefore);
        if (healAmount > 0) {
          return {
            eligible: true,
            kind: 'field_repair',
            healAmount,
            hpBefore,
            hpAfter,
            capHp,
            supplyCost: 1,
            truckId: truck.uid ?? truck.id ?? null,
            truckPool: truck.supplyPool ?? truck.resupplyCharges ?? 0,
            clearsSuppression: isSupp,
            reason: null
          };
        }
      }
    }
    if (isSupp) {
      return {
        eligible: true,
        kind: 'clear_suppression',
        healAmount: 0,
        hpBefore,
        hpAfter: hpBefore,
        capHp,
        supplyCost: 0,
        truckId: null,
        truckPool: 0,
        clearsSuppression: true,
        reason: null
      };
    }
    return { ...none, reason: enemyAdj ? 'enemy_adjacent' : (hpBefore >= capHp ? 'at_cap' : 'no_truck') };
  }

  return none;
}

/**
 * Process symmetric end-of-turn idle recovery for `team`:
 *   - Infantry/Assault/UAV crews (`inf`, `ass`, `fpv`, `fpv_fiber`, excl. `rec`) idle in cover,
 *     unsuppressed, in supply, with no visible enemy at dist<=1 and hp < floor(maxHp*0.80):
 *     heal +Math.round(maxHp * 0.12) capped at Math.floor(maxHp * 0.80) (`field_dressing`).
 *   - Armor & special vehicles (`tnk`, `apc`, `ifv`, `mrl`, `ew`) idle:
 *     always clear suppression; repair +Math.round(maxHp * 0.15) (cap 80%) ONLY if no adjacent
 *     enemy (dist<=1) and alive friendly `supply_truck` within 1..2 tiles has cargo > 0
 *     (spends 1 cargo charge per repair; deterministic priority by loss ratio desc, then uid asc).
 * @param {object} state
 * @param {'player'|'enemy'} team
 * @returns {{ recoveryEvents: Array<object> }}
 */
export function endTeamTurn(state, team, opts = null) {
  const recoveryEvents = [];
  if (!state || state.over) {
    return { recoveryEvents };
  }

  const capRatio = GAME_CONSTANTS.IDLE_RECOVERY_CAP_RATIO ?? 0.80;
  const infRatio = GAME_CONSTANTS.IDLE_INFANTRY_HEAL_RATIO ?? 0.12;
  const vehRatio = GAME_CONSTANTS.IDLE_VEHICLE_REPAIR_RATIO ?? 0.15;
  const allUnits = state.units || [];
  const repairCandidates = [];

  for (let i = 0; i < allUnits.length; i++) {
    const unit = allUnits[i];
    if (!unit || !unit.alive || unit.team !== team || unit.embarkedInId != null) continue;
    if (!isUnitIdleForRecovery(unit)) continue;

    const uType = getUnitType(unit.typeId);
    const maxHp = Math.max(1, Number(unit.maxHp) || 1);
    const capHp = Math.floor(maxHp * capRatio);
    const isSupp = Boolean(unit.suppressed || unit.status === 'suppressed' || unit.status === 'concussed');

    if (isIdleDressingType(unit.typeId)) {
      const dressingsBefore = getFieldDressingsLeft(unit);
      if (isSupp || unit.hp >= capHp || dressingsBefore <= 0) continue;
      const tile = getTile(state, unit.x, unit.y);
      const inCover = Boolean(tile && isIdleCoverTerrain(tile.type));
      const inSupply = unit.inSupply !== false && unit.status !== 'out_of_supply' && unit.status !== 'exhausted';
      if (inCover && inSupply && !hasAdjacentEnemyForRecovery(state, unit, true)) {
        const hpBefore = unit.hp;
        const rawHeal = Math.max(1, Math.round(maxHp * infRatio));
        const hpAfter = Math.min(capHp, hpBefore + rawHeal);
        const healed = Math.max(0, hpAfter - hpBefore);
        if (healed > 0) {
          const maxDressings = getMaxFieldDressings(unit);
          const dressingsAfter = Math.max(0, dressingsBefore - 1);
          unit.hp = hpAfter;
          unit.fieldDressingsLeft = dressingsAfter;
          unit.maxFieldDressings = maxDressings;
          if (state.stats) {
            state.stats.fieldDressings = (state.stats.fieldDressings || 0) + 1;
            if (team === 'player') state.stats.playerFieldDressings = (state.stats.playerFieldDressings || 0) + 1;
            else state.stats.enemyFieldDressings = (state.stats.enemyFieldDressings || 0) + 1;
          }
          recoveryEvents.push({
            type: 'field_dressing',
            team,
            unitId: unit.uid,
            typeId: unit.typeId,
            x: unit.x,
            y: unit.y,
            hpBefore,
            hpAfter,
            healed,
            maxHp,
            capHp,
            dressingsBefore,
            dressingsAfter,
            maxDressings
          });
          addSummaryEvent(
            state,
            'summary.field_dressing',
            {
              unit: uType?.nameKey || unit.typeId,
              unitKey: uType?.nameKey || unit.typeId,
              healed,
              hpBefore,
              hpAfter,
              left: dressingsAfter,
              max: maxDressings
            },
            team
          );
        }
      }
      continue;
    }

    if (isIdleVehicleType(unit.typeId)) {
      if (isSupp) {
        unit.suppressed = false;
        unit.status = unit.inSupply === false ? 'out_of_supply' : 'combat_ready';
        delete unit._recoverTurn;
        recoveryEvents.push({
          type: 'suppression_cleared',
          team,
          unitId: unit.uid,
          typeId: unit.typeId,
          x: unit.x,
          y: unit.y,
          clearedSuppression: true
        });
      }
      if (unit.hp < capHp && !hasAdjacentEnemyForRecovery(state, unit, false)) {
        repairCandidates.push(unit);
      }
    }
  }

  // Deterministic repair priority: highest loss fraction first, then lowest unit id
  if (repairCandidates.length > 0) {
    repairCandidates.sort((a, b) => {
      const lossA = (Math.max(1, a.maxHp) - a.hp) / Math.max(1, a.maxHp);
      const lossB = (Math.max(1, b.maxHp) - b.hp) / Math.max(1, b.maxHp);
      if (Math.abs(lossB - lossA) > 1e-9) return lossB - lossA;
      return (a.uid ?? a.id ?? 0) - (b.uid ?? b.id ?? 0);
    });

    for (let i = 0; i < repairCandidates.length; i++) {
      const unit = repairCandidates[i];
      const truck = findRepairSupplyTruck(state, unit);
      if (!truck) continue;
      const maxHp = Math.max(1, Number(unit.maxHp) || 1);
      const capHp = Math.floor(maxHp * capRatio);
      const hpBefore = unit.hp;
      const rawRepair = Math.max(1, Math.round(maxHp * vehRatio));
      const hpAfter = Math.min(capHp, hpBefore + rawRepair);
      const healed = Math.max(0, hpAfter - hpBefore);
      if (healed <= 0) continue;

      unit.hp = hpAfter;
      const poolBefore = truck.supplyPool ?? truck.resupplyCharges ?? 0;
      const poolAfter = Math.max(0, poolBefore - 1);
      truck.supplyPool = poolAfter;
      truck.resupplyCharges = poolAfter;
      const maxPool = truck.maxSupplyPool ?? truck.maxResupplyCharges ?? GAME_CONSTANTS.SUPPLY_TRUCK_POOL ?? 6;
      const uType = getUnitType(unit.typeId);

      if (state.stats) {
        state.stats.fieldRepairs = (state.stats.fieldRepairs || 0) + 1;
        if (team === 'player') state.stats.playerFieldRepairs = (state.stats.playerFieldRepairs || 0) + 1;
        else state.stats.enemyFieldRepairs = (state.stats.enemyFieldRepairs || 0) + 1;
      }
      recoveryEvents.push({
        type: 'field_repair',
        team,
        unitId: unit.uid,
        typeId: unit.typeId,
        x: unit.x,
        y: unit.y,
        hpBefore,
        hpAfter,
        healed,
        maxHp,
        capHp,
        truckId: truck.uid,
        truckX: truck.x,
        truckY: truck.y,
        poolBefore,
        poolAfter,
        maxPool
      });
      addSummaryEvent(
        state,
        'summary.field_repair',
        {
          unit: uType?.nameKey || unit.typeId,
          unitKey: uType?.nameKey || unit.typeId,
          healed,
          hpBefore,
          hpAfter,
          poolAfter,
          maxPool
        },
        team
      );
    }
  }

  for (let i = 0; i < allUnits.length; i++) {
    const u = allUnits[i];
    if (u && u.team === team) u.didActionThisTurn = false;
  }

  state.lastRecoveryEvents = recoveryEvents;
  state._currentTurnOwner = null;
  if (!opts?.skipSync) {
    syncUnitTacticalStatuses(state);
  }
  return { recoveryEvents };
}

/**
 * Initialize a team's turn: finalize opposing side's end-of-turn idle recovery if not yet processed,
 * decrement HQ cooldowns, clear own expired EW zones,
 * refresh supply lines, apply status AP penalties/recovery, drain/recharge UAV batteries,
 * and refresh RER bearings & fog of war.
 * @param {object} state
 * @param {'player'|'enemy'} team
 * @returns {{ recoveryEvents: Array<object> }}
 */
export function startTeamTurn(state, team) {
  let recoveryEvents = [];
  const endingTeam = team === 'player' ? 'enemy' : 'player';
  if (state._currentTurnOwner === endingTeam && !state.over) {
    const endRes = endTeamTurn(state, endingTeam, { skipSync: true });
    recoveryEvents = endRes.recoveryEvents || [];
  }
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
  const stormSync = syncAshStormState(state);
  if (stormSync.changed && team === 'player') {
    if (stormSync.next.phase === 'warning') {
      addSummaryEvent(state, 'summary.ash_storm_warning', { turns: stormSync.next.turnsUntil }, 'player');
    } else if (stormSync.next.phase === 'active') {
      addSummaryEvent(state, 'summary.ash_storm_active', { turns: stormSync.next.turnsRemaining }, 'player');
    }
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
  // Prune expired counter-battery signatures (`expiresTurn < curTurn`)
  if (Array.isArray(state.cbSignatures) && state.cbSignatures.length > 0) {
    const curTurnCb = state.turn || 1;
    state.cbSignatures = state.cbSignatures.filter((sig) => sig && curTurnCb <= (sig.expiresTurn ?? curTurnCb));
  }
  // Expire this team's smoke screens & illumination flares after their 2-turn duration
  let smokeExpired = false;
  if (Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0) {
    const curTurn = state.turn || 1;
    const prevLen = state.smokeTiles.length;
    state.smokeTiles = state.smokeTiles.filter(
      (s) => s && !(s.team === team && curTurn >= (s.expiresTurn ?? curTurn))
    );
    smokeExpired = state.smokeTiles.length !== prevLen;
  }
  if (Array.isArray(state.flareTiles) && state.flareTiles.length > 0) {
    const curTurn = state.turn || 1;
    state.flareTiles = state.flareTiles.filter(
      (f) => f && !(f.team === team && curTurn >= (f.expiresTurn ?? curTurn))
    );
  }
  const sustainPassivePlayerEw =
    team === 'player' &&
    !state.scenario?.isTutorial &&
    !state.scenario?.isPuzzle;
  for (const u of getAliveUnits(state)) {
    // Every turn transition refreshes reactive Overwatch quota (1 shot per enemy turn)
    u.overwatchUsedThisTurn = false;
    if (u.team === team) {
      if (sustainPassivePlayerEw && u.typeId === 'ew' && (u.battery == null || u.battery > 0)) {
        u.ewActive = true;
        const ewDef = getUnitType(u.typeId);
        const r = ewDef?.ewRadius || GAME_CONSTANTS.EW_DOME_RADIUS || 4;
        if (!Array.isArray(state.ewZones)) state.ewZones = [];
        state.ewZones.push({
          unitUid: u.uid,
          unitId: u.uid,
          team: 'player',
          x: u.x,
          y: u.y,
          radius: r,
          turn: state.turn || 1,
          turnsLeft: 2,
          active: true
        });
      } else {
        u.ewActive = false;
      }
      u.swappedThisTurn = false;
      u.rotatedThisTurn = false;
      if ((state.turn || 1) >= 2 && !getUnitType(u.typeId)?.staticObj) {
        // Cleanly clear previous-turn «Оборона» / active overwatch stance at the start of the team's new turn
        u.entrenched = false;
        u.overwatchReady = false;
        u.overwatch = false;
        u.ambushMode = false;
      }
      if ((state.turn || 1) > 1 && (u.smokeCooldown || 0) > 0) {
        u.smokeCooldown = Math.max(0, u.smokeCooldown - 1);
      }
      if ((state.turn || 1) > 1 && (u.flareCooldown || 0) > 0) {
        u.flareCooldown = Math.max(0, u.flareCooldown - 1);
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
    opp.ambushRevealed = false;
  }

  // Update supply connectivity first so AP and battery logic see current inSupply
  MapEngine.updateSupplyLines(state, team);
  state.lastTurnDamageEvents = [];

  const teamUnits = getAliveUnits(state, team);
  const teamHqForSupply = teamUnits.find((u) => u.typeId === 'hq_bunker' && u.alive);
  const teamSupplyNodes = (state.supplyNodes || []).filter((n) => n && n.team === team);
  const isEasySupplyTurn = state.operationDifficulty === 'advantage' || state.aiDifficulty === 'easy';
  const isHardSupplyTurn = state.operationDifficulty === 'minority' || state.aiDifficulty === 'hard';
  for (const unit of teamUnits) {
    const uType = getUnitType(unit.typeId);
    unit.maxMoveAp ??= uType?.maxMoveAp ?? unit.maxAp;
    unit.moveApSpent = 0;
    unit.moveApSpentThisTurn = 0;

    // Reset critical-HP radio alert flag once squad recovers above 45% HP
    if (unit.critRadioSent && unit.maxHp > 0 && unit.hp >= unit.maxHp * 0.45) {
      unit.critRadioSent = false;
    }

    // Prevent long-battle ammo softlocks (Turn 18+):
    // - Easy ('advantage' / 'easy'): supply truck automatically restores full pool every turn.
    // - Medium / Hard: full instant reload near friendly HQ or supply node; steady logistics cycle otherwise.
    if (unit.typeId === 'supply_truck' && (state.turn || 1) > 1) {
      const maxPool = Math.max(1, unit.maxSupplyPool ?? unit.maxResupplyCharges ?? GAME_CONSTANTS.SUPPLY_TRUCK_POOL ?? 6);
      const curPool = Math.max(0, unit.supplyPool ?? unit.resupplyCharges ?? 0);
      if (curPool < maxPool) {
        let nextPool = curPool;
        if (isEasySupplyTurn) {
          nextPool = maxPool;
        } else {
          const hqRad = GAME_CONSTANTS.HQ_SUPPLY_RADIUS || 5;
          const nearHq = Boolean(teamHqForSupply && manhattanDist(unit.x, unit.y, teamHqForSupply.x, teamHqForSupply.y) <= hqRad);
          const nearNode = teamSupplyNodes.some((n) => manhattanDist(unit.x, unit.y, n.x, n.y) <= 3);
          if (nearHq || nearNode) {
            nextPool = maxPool;
          } else if (unit.inSupply) {
            nextPool = Math.min(maxPool, curPool + (isHardSupplyTurn ? 1 : 2));
          } else if ((state.turn || 1) % 2 === 0) {
            // Guaranteed logistics trickle even deep in contested sector so player never softlocks without ammo
            nextPool = Math.min(maxPool, curPool + 1);
          }
        }
        if (nextPool > curPool) {
          unit.supplyPool = nextPool;
          unit.resupplyCharges = nextPool;
          if (curPool === 0 && unit.team === 'player') {
            addSummaryEvent(
              state,
              'summary.supply_truck_refilled',
              { cur: nextPool, max: maxPool },
              'player'
            );
          }
        }
      }
    }

    // Clear per-turn crossfire incoming fire vectors at start of team turn
    unit.fireVectorsThisTurn = [];

    // Step 5: Critical Wound 2-turn stabilization countdown (player infantry incapacitated until stabilized by adjacent ally!)
    if (unit.critWounded) {
      unit.critWoundTurns = Math.max(0, (unit.critWoundTurns ?? 2) - 1);
      if (unit.critWoundTurns <= 0) {
        unit.hp = 0;
        unit.alive = false;
        unit.critWounded = false;
        state.lastTurnDamageEvents.push({
          type: 'damage',
          x: unit.x,
          y: unit.y,
          amount: 1,
          killed: true,
          targetId: unit.uid,
          reason: 'crit_wound_expired'
        });
        addSummaryEvent(
          state,
          'summary.crit_wound_lost',
          { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId },
          unit.team
        );
        // Nearby allies suffer morale shock on losing a critically wounded squadmate
        for (const ally of state.units) {
          if (!ally || !ally.alive || ally.uid === unit.uid || ally.team !== unit.team) continue;
          if (Math.abs(ally.x - unit.x) + Math.abs(ally.y - unit.y) <= 3) {
            adjustUnitMorale(state, ally, -18);
          }
        }
        handleCarrierDestroyedCargo(state, unit);
        continue;
      }
      unit.ap = 0;
      unit.acted = true;
      unit.moved = true;
      unit.status = 'immobilized';
      unit.suppressed = true;
      continue;
    }

    // Step 5: Active Bleeding tick at turn start (stopped by Bandage action for 1 AP)
    if (unit.bleeding && !uType?.staticObj) {
      const bTick = Math.max(6, Math.round(unit.bleedDamage || Math.round(unit.maxHp * 0.10)));
      unit.hp = Math.max(0, unit.hp - bTick);
      state.lastTurnDamageEvents.push({
        type: 'damage',
        x: unit.x,
        y: unit.y,
        amount: bTick,
        killed: unit.hp <= 0,
        targetId: unit.uid,
        reason: 'bleeding_tick'
      });
      addSummaryEvent(
        state,
        'summary.bleed_tick',
        { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId, damage: bTick },
        unit.team
      );
      adjustUnitMorale(state, unit, -5);
      if (unit.hp <= 0) {
        if (unit.team === 'player' && uType?.chassis === 'foot' && !unit.critWounded) {
          unit.hp = 1;
          unit.critWounded = true;
          unit.critWoundTurns = 2;
          unit.bleeding = false;
          unit.bleedDamage = 0;
          unit.ap = 0;
          unit.acted = true;
          unit.moved = true;
          unit.status = 'immobilized';
          unit.suppressed = true;
          addSummaryEvent(state, 'summary.crit_wounded', { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId }, unit.team);
          continue;
        }
        unit.alive = false;
        unit.bleeding = false;
        handleCarrierDestroyedCargo(state, unit);
        continue;
      }
    }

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
          state.lastTurnDamageEvents.push({
            type: 'damage',
            x: unit.x,
            y: unit.y,
            amount: bleed,
            killed: unit.hp <= 0,
            targetId: unit.uid,
            reason: 'wounded_bleed'
          });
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
    let consumeSuppressedTurnsPenalty = 0;
    if ((unit.suppressedTurns || 0) > 0) {
      consumeSuppressedTurnsPenalty = unit.suppressedApPenalty || GAME_CONSTANTS.SUPPRESSED_AP_PENALTY || 2;
      unit.suppressedTurns = Math.max(0, (unit.suppressedTurns || 0) - 1);
      if (unit.suppressedTurns === 0) {
        unit.suppressedApPenalty = 0;
        if (unit.status === 'suppressed') {
          unit.status = 'combat_ready';
        }
        unit.suppressed = false;
        delete unit._recoverTurn;
      } else {
        unit.status = 'suppressed';
        unit.suppressed = true;
      }
    } else if (unit.status === 'suppressed' || unit.status === 'concussed' || unit.status === 'immobilized') {
      if (unit._recoverTurn && state.turn >= unit._recoverTurn) {
        unit.status = 'combat_ready';
        unit.suppressed = false;
        delete unit._recoverTurn;
      } else if (!unit._recoverTurn) {
        unit._recoverTurn = state.turn + 1;
      }
    }
    unit.suppressed = unit.status === 'suppressed' || unit.status === 'concussed';

    // Stage 2.23i Node 1.1: HQ supply radius never inflicts an AP penalty or out_of_supply/exhausted status
    unit.outOfSupplyTurns = 0;
    if (unit.status === 'out_of_supply' || unit.status === 'exhausted') {
      unit.status = 'combat_ready';
    }

    // Reset action points with tactical penalties
    // Stage 2.16a Node 1: Every alive non-incapacitated mobile squad guarantees minTurnStartAp = min(2, maxAp)
    // at the start of its own turn even after heavy ambush / suppression so squads can always retreat to cover (0/4 paralysis fixed!).
    const minTurnStartAp = (!uType?.staticObj && (unit.maxAp || 0) > 0) ? Math.min(2, unit.maxAp) : 0;
    const hadSuppressionAtTurnStart = Boolean(
      consumeSuppressedTurnsPenalty > 0 ||
      unit.status === 'suppressed' ||
      unit.status === 'concussed' ||
      unit.suppressed
    );
    let nextAp = unit.maxAp;
    if (consumeSuppressedTurnsPenalty > 0) {
      nextAp = Math.max(
        minTurnStartAp,
        nextAp - consumeSuppressedTurnsPenalty
      );
    } else if (unit.status === 'suppressed') {
      nextAp = Math.max(
        minTurnStartAp,
        nextAp - GAME_CONSTANTS.SUPPRESSED_AP_PENALTY
      );
    } else if (unit.status === 'concussed') {
      nextAp = Math.max(
        minTurnStartAp,
        nextAp - GAME_CONSTANTS.CONCUSSED_AP_PENALTY
      );
    }
    if (unit.hasWounded && unit.maxAp > 0) {
      nextAp = Math.max(minTurnStartAp, nextAp - (GAME_CONSTANTS.WOUNDED_AP_PENALTY || 1));
    }
    // Stage 2.23i Node 1.1: HQ supply-radius `-1 AP` penalty completely removed (all mobile units start with full maxAp unless suppressed/wounded)
    if (unit.status === 'immobilized') {
      // Immobilized units cannot move (0 move tiles) but keep limited turret/fire AP if applicable
      nextAp = Math.min(nextAp, unit.maxAp);
    }

    // Step 5: Squad Morale turn-start recovery (cover + allied proximity) & broken-morale AP penalty
    if (!uType?.staticObj && !uType?.oneShot && uType?.chassis !== 'air_low' && uType?.chassis !== 'air_high') {
      const mTile = getTile(state, unit.x, unit.y);
      const inCoverHere = Boolean(
        unit.entrenched ||
        mTile?.hasSandbags ||
        (mTile && ['building', 'ruins', 'trench', 'bunker', 'barricade'].includes(mTile.type))
      );
      let nearAllies = 0;
      for (const ally of state.units) {
        if (!ally || !ally.alive || ally.critWounded || ally.uid === unit.uid || ally.team !== unit.team) continue;
        if (Math.abs(ally.x - unit.x) + Math.abs(ally.y - unit.y) <= 2) nearAllies++;
      }
      let moraleDelta = 0;
      if (inCoverHere) moraleDelta += 8;
      if (nearAllies > 0) moraleDelta += Math.min(12, nearAllies * 6);
      if (!unit.suppressed && unit.status !== 'suppressed' && unit.status !== 'concussed') moraleDelta += 4;
      if (moraleDelta > 0) adjustUnitMorale(state, unit, moraleDelta);
      else adjustUnitMorale(state, unit, 0);
      if (unit.moraleState === 'broken' && nextAp > minTurnStartAp) {
        nextAp = Math.max(minTurnStartAp, nextAp - 1);
      }
    }

    if (minTurnStartAp > 0 && nextAp < minTurnStartAp) {
      nextAp = minTurnStartAp;
    }
    unit.turnStartSuppressed = hadSuppressionAtTurnStart;
    unit.turnStartApPenalty = Math.max(0, (unit.maxAp || 0) - nextAp);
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
    unit.attacked = false;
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

    // Step 2 Scarcity: supply_truck cargo (`supplyPool = 6`) is strictly finite for the entire battle (no infinite HQ refill)!
  }

  // Track stationary consecutive turns for player squads (anti-turtle zeroing-in rule on bakhmut)
  if (isBakhmutTacticalV2(state) && team === 'enemy') {
    for (const pu of state.units || []) {
      if (!pu || !pu.alive || pu.team !== 'player' || pu.embarkedInId != null) continue;
      const pDef = getUnitType(pu.typeId);
      if (!pDef || pDef.staticObj) continue;
      if (pu.turnStartX === pu.x && pu.turnStartY === pu.y && !pu.moved) {
        pu.stationaryTurns = (pu.stationaryTurns || 0) + 1;
      } else {
        pu.stationaryTurns = 0;
      }
      pu.turnStartX = pu.x;
      pu.turnStartY = pu.y;
    }
  } else if (team === 'player') {
    for (const pu of state.units || []) {
      if (!pu || !pu.alive || pu.team !== 'player') continue;
      pu.turnStartX = pu.x;
      pu.turnStartY = pu.y;
    }
  }

  // Turn-start automatic resupply within 1-2 tiles of HQ (free) or Supply Truck (consumes 1 cargo from finite supplyPool)
  const resupplyR = GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2;
  const teamHqUnit = teamUnits.find((u) => u.typeId === 'hq_bunker' && u.alive);
  const teamTrucks = teamUnits.filter(
    (u) => u.typeId === 'supply_truck' && u.alive && u.embarkedInId === null && (u.supplyPool ?? u.resupplyCharges ?? 0) > 0
  );

  for (const unit of teamUnits) {
    if (!unit.alive || unit.embarkedInId !== null || unit.typeId === 'supply_truck' || unit.typeId === 'hq_bunker') {
      continue;
    }
    const needsAmmo = unit.maxAmmo !== null && unit.ammo < unit.maxAmmo;
    const needsBat = unit.maxBattery !== null && unit.battery < unit.maxBattery;
    // RC4.0: Strict 1 smoke grenade per battle (not refilled by HQ/supply truck).
    const needsSmoke = false;
    const needsMed = Boolean(unit.hasWounded);
    if (!needsAmmo && !needsBat && !needsSmoke && !needsMed) continue;

    const nearHq =
      (teamHqUnit && manhattanDist(unit.x, unit.y, teamHqUnit.x, teamHqUnit.y) <= resupplyR) ||
      (state.supplyNodes || []).some(
        (n) => n.team === team && n.active && manhattanDist(unit.x, unit.y, n.x, n.y) <= resupplyR
      );

    if (nearHq) {
      if (needsAmmo) unit.ammo = unit.maxAmmo;
      if (needsBat) unit.battery = unit.maxBattery;
      if (needsSmoke) unit.smokeCharges = unit.maxSmokeCharges;
      if (needsMed) evacuateWounded(state, unit, 'hq_bunker');
      continue;
    }

    // Auto-truck resupply at turn start triggers whenever a nearby unit spent ammo (ammo < maxAmmo),
    // has low battery, or wounded — while NEVER burning cargo on full-ammo units!
    const urgentNeed =
      needsAmmo ||
      (needsBat && (unit.battery ?? 0) <= 1) ||
      needsMed;
    if (!urgentNeed) continue;

    const nearbyTruck = teamTrucks.find(
      (tr) => (tr.supplyPool ?? tr.resupplyCharges ?? 0) > 0 && manhattanDist(unit.x, unit.y, tr.x, tr.y) <= resupplyR
    );
    if (nearbyTruck) {
      if (needsAmmo) unit.ammo = unit.maxAmmo;
      if (needsBat) unit.battery = unit.maxBattery;
      if (needsSmoke) unit.smokeCharges = unit.maxSmokeCharges;
      if (needsMed) evacuateWounded(state, unit, 'supply_truck');
      const curPool = nearbyTruck.supplyPool ?? nearbyTruck.resupplyCharges ?? 0;
      const nextPool = Math.max(0, curPool - 1);
      nearbyTruck.supplyPool = nextPool;
      nearbyTruck.resupplyCharges = nextPool;
      nearbyTruck.didActionThisTurn = true;
      if (state.stats) state.stats.resupplies = (state.stats.resupplies || 0) + 1;
    }
  }

  // Step 2: Check one-shot Enemy Mobile Reserve arrival at start of enemy turn
  if (team === 'enemy') {
    checkAndTriggerMobileReserve(state);
  }

  detectNearbyMines(state, team);
  updateRerBearings(state);
  MapEngine.updateFog(state, smokeExpired ? null : team);
  updateIntelContacts(state);
  syncUnitTacticalStatuses(state);
  state._currentTurnOwner = team;
  return { recoveryEvents };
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
    unit.didActionThisTurn = true;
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
    unit.didActionThisTurn = true;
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
    unit.didActionThisTurn = true;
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
      unit.didActionThisTurn = true;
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
    unit.didActionThisTurn = true;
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
    unit.didActionThisTurn = true;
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
    unit.didActionThisTurn = true;
    return { ok: true, reasonKey: null, mode, tx, ty, repairedUnitId: target.uid };
  }

  // Step 5: Hell Let Loose Field Engineering — Sandbag Cover & Anti-Personnel Mine (1 AP, limited charges)
  if (mode === 'engineer_sandbag' || mode === 'engineer_ap_mine') {
    const chk = canPlaceFieldEngineering(state, unit, tx, ty, mode);
    if (!chk.ok) return { ok: false, reasonKey: chk.reasonKey || 'hud.mode_normal' };
    if (mode === 'engineer_sandbag') {
      tile.hasSandbags = true;
      tile.sandbagOwner = unit.team;
      tile.sandbagHp = 45;
      tile.sandbagYaw = (tx === unit.x && ty === unit.y)
        ? (unit.team === 'player' ? Math.PI * 0.5 : -Math.PI * 0.5)
        : Math.atan2(-(ty - unit.y), tx - unit.x);
      unit.sandbagCharges = Math.max(0, (unit.sandbagCharges || 1) - 1);
      unit.ap = Math.max(0, unit.ap - 1);
      unit.acted = true;
      unit.didActionThisTurn = true;
      adjustUnitMorale(state, unit, 4);
      addSummaryEvent(state, 'summary.sandbags_built', { x: tx, y: ty }, unit.team);
      return { ok: true, reasonKey: null, mode, tx, ty, placed: 'sandbags' };
    }
    tile.apMineOwner = unit.team;
    tile.apMineDetectedBy = [unit.team];
    tile.apMineDamage = 32;
    unit.apMineCharges = Math.max(0, (unit.apMineCharges || 1) - 1);
    unit.ap = Math.max(0, unit.ap - 1);
    unit.acted = true;
    unit.didActionThisTurn = true;
    state.stats.minesLaid = (state.stats.minesLaid || 0) + 1;
    addSummaryEvent(state, 'summary.ap_mine_laid', { x: tx, y: ty }, unit.team);
    return { ok: true, reasonKey: null, mode, tx, ty, placed: 'ap_mine' };
  }

  return { ok: false, reasonKey: 'hud.mode_normal' };
}

/**
 * Pure deterministic morale clamp & state sync (`steady` >= 70 | `shaken` 40..69 | `broken` < 40).
 */
export function adjustUnitMorale(state, unit, delta = 0) {
  if (!unit) return 100;
  const cur = Number.isFinite(unit.morale) ? unit.morale : 100;
  const next = Math.max(0, Math.min(100, Math.round(cur + (delta || 0))));
  unit.morale = next;
  unit.moraleState = next >= 70 ? 'steady' : next >= 40 ? 'shaken' : 'broken';
  return next;
}

/**
 * Pure deterministic validator for Field Engineering placement (`engineer_sandbag` | `engineer_ap_mine`).
 * Drives both 3D green/red preview ribbon and actual execution (1 AP, own or adjacent passable tile).
 */
export function canPlaceFieldEngineering(state, unit, tx, ty, mode) {
  if (!state || !unit || !unit.alive || unit.critWounded || unit.embarkedInId != null) {
    return { ok: false, reasonKey: 'hud.select_unit' };
  }
  if (getUtilityAp(unit) < 1 || unit.acted) {
    return { ok: false, reasonKey: 'hud.no_ap' };
  }
  if (!isInBounds(state, tx, ty)) return { ok: false, reasonKey: 'hud.mode_normal' };
  const dist = Math.abs(unit.x - tx) + Math.abs(unit.y - ty);
  if (dist > 1) return { ok: false, reasonKey: 'fail.too_far' };
  const tile = getTile(state, tx, ty);
  if (!tile) return { ok: false, reasonKey: 'hud.mode_normal' };
  const validGround = ['grass', 'road', 'crater', 'ruins', 'trench', 'forest'].includes(tile.type);
  if (!validGround) return { ok: false, reasonKey: 'hud.mode_normal' };
  const occ = getUnitAt(state, tx, ty);
  if (occ && occ.uid !== unit.uid) return { ok: false, reasonKey: 'hud.mode_normal' };

  if (mode === 'engineer_sandbag') {
    if ((unit.sandbagCharges || 0) <= 0) return { ok: false, reasonKey: 'combat.no_sandbags' };
    if (tile.hasSandbags || tile.type === 'barricade' || tile.type === 'minefield') {
      return { ok: false, reasonKey: 'hud.mode_normal' };
    }
    return { ok: true, reasonKey: null };
  }
  if (mode === 'engineer_ap_mine') {
    if ((unit.apMineCharges || 0) <= 0) return { ok: false, reasonKey: 'combat.no_ap_mines' };
    if (tile.apMineOwner || tile.type === 'minefield') {
      return { ok: false, reasonKey: 'hud.mode_normal' };
    }
    return { ok: true, reasonKey: null };
  }
  return { ok: false, reasonKey: 'hud.mode_normal' };
}

/**
 * Step 5: Stop active bleeding via Field Bandage (1 AP, restores +6 HP and +6 morale).
 */
export function executeFieldBandage(state, unit) {
  if (!state || !unit || !unit.alive || unit.critWounded) return { ok: false, reasonKey: 'hud.select_unit' };
  if (!unit.bleeding) return { ok: false, reasonKey: 'hud.ready' };
  if ((unit.ap || 0) < 1) return { ok: false, reasonKey: 'hud.no_ap' };
  if (typeof unit.bandageCharges === 'number' && unit.bandageCharges <= 0) {
    return { ok: false, reasonKey: 'combat.no_bandages' };
  }
  unit.bleeding = false;
  unit.bleedDamage = 0;
  if (typeof unit.bandageCharges === 'number') {
    unit.bandageCharges = Math.max(0, unit.bandageCharges - 1);
  }
  const heal = Math.min(6, Math.max(0, (unit.maxHp || 100) - (unit.hp || 0)));
  unit.hp = Math.min(unit.maxHp || 100, (unit.hp || 1) + heal);
  unit.ap = Math.max(0, unit.ap - 1);
  unit.didActionThisTurn = true;
  adjustUnitMorale(state, unit, 6);
  addSummaryEvent(state, 'summary.bandaged', { unit: getUnitType(unit.typeId)?.nameKey || unit.typeId }, unit.team);
  return { ok: true, reasonKey: null, healed: heal, unitId: unit.uid };
}

/**
 * Step 5: Stabilize an adjacent critically wounded allied squad before its 2-turn timer expires (1 AP).
 */
export function executeFieldStabilize(state, medic, tx, ty) {
  if (!state || !medic || !medic.alive || medic.critWounded) return { ok: false, reasonKey: 'hud.select_unit' };
  if ((medic.ap || 0) < 1) return { ok: false, reasonKey: 'hud.no_ap' };
  if (!isInBounds(state, tx, ty)) return { ok: false, reasonKey: 'hud.mode_normal' };
  const dist = Math.abs(medic.x - tx) + Math.abs(medic.y - ty);
  if (dist !== 1) return { ok: false, reasonKey: 'fail.too_far' };
  const target = getUnitAt(state, tx, ty);
  if (!target || !target.alive || target.team !== medic.team || !target.critWounded) {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  target.critWounded = false;
  target.critWoundTurns = 0;
  target.bleeding = false;
  target.bleedDamage = 0;
  const restoredHp = Math.max(15, Math.round((target.maxHp || 100) * 0.25));
  target.hp = Math.min(target.maxHp || 100, restoredHp);
  target.status = 'suppressed';
  target.suppressed = true;
  target._recoverTurn = (state.turn || 1) + 1;
  medic.ap = Math.max(0, medic.ap - 1);
  medic.acted = true;
  medic.didActionThisTurn = true;
  adjustUnitMorale(state, medic, 12);
  adjustUnitMorale(state, target, 18);
  addSummaryEvent(state, 'summary.stabilized', { unit: getUnitType(target.typeId)?.nameKey || target.typeId }, medic.team);
  return { ok: true, reasonKey: null, targetId: target.uid, restoredHp };
}

export function executeDrill(state, unit) {
  if (!state || !unit || !unit.alive) return { ok: false, reasonKey: 'hud.select_unit' };
  const uType = getUnitType(unit.typeId);
  if (!uType || uType.staticObj || uType.oneShot || uType.chassis === 'air_low' || uType.chassis === 'air_high' || uType.chassis === 'naval') {
    return { ok: false, reasonKey: 'hud.mode_normal' };
  }
  if (getUtilityAp(unit) < 1 || unit.acted) {
    return { ok: false, reasonKey: 'hud.no_ap' };
  }
  const prevDrill = Math.max(0, Math.min(100, Math.round(unit.drill || 0)));
  const prevPips = getUnitDrillPips(unit).totalPips;
  unit.drill = Math.min(100, prevDrill + DRILL_CONFIG.ACTION_GAIN);
  unit.entrenched = true;
  unit.drilledThisTurn = true;
  unit.ap = 0;
  unit.acted = true;
  unit.didActionThisTurn = true;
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
 * Step 2: One-shot Enemy Mobile Reserve arrival (APC/Tank + Assault Group) entering strictly
 * via passable flank road tiles (zero hardcoded coordinates) when:
 *   - >= 45% of initial enemy combat forces are destroyed, OR
 *   - any player combat squad reaches the far third of the map (`y <= Math.floor(height / 3)`).
 * @param {object} state
 * @returns {{ triggered: boolean, units: Array<object>, x: number|null, y: number|null, flank: string|null }}
 */
export function checkAndTriggerMobileReserve(state) {
  const empty = { triggered: false, units: [], x: null, y: null, flank: null };
  if (!state || state.over || state.reserveTriggered) return empty;
  if (state.scenario?.isTutorial || state.scenario?.isPuzzle || state.scenarioId === 'training_ground') {
    return empty;
  }
  const initCount = state.initialEnemyCombatCount || 0;
  if (initCount < 4) return empty;

  const enemyCombatAlive = getAliveUnits(state, 'enemy').filter(
    (u) => u.typeId !== 'hq_bunker' && u.typeId !== 'for'
  ).length;
  const lostRatio = (initCount - enemyCombatAlive) / Math.max(1, initCount);

  const farThirdY = Math.max(2, Math.floor((state.height || 14) / 3));
  const playerCombat = getAliveUnits(state, 'player').filter((u) => {
    const def = getUnitType(u.typeId);
    return (
      def &&
      !def.staticObj &&
      def.chassis !== 'air_high' &&
      u.typeId !== 'rec' &&
      u.typeId !== 'supply_truck'
    );
  });
  const enteredFarThird = playerCombat.some((u) => u.y <= farThirdY);

  const opDiff = getOperationDifficulty(state.operationDifficulty || 'advantage');
  let lossThreshold = Number.isFinite(state.reserveLossRatio)
    ? state.reserveLossRatio
    : (opDiff.reserveLossRatio ?? GAME_CONSTANTS.RESERVE_LOSS_TRIGGER_RATIO ?? 0.45);
  // Open Sector maneuver tuning: counter-flank reserve commits earlier on open steppe when defending high-pressure presets
  if (state.scenarioId === 'free_battle') {
    if (opDiff.id === 'parity' && state.defensePreset === 'ew_fortress') {
      lossThreshold = Math.min(lossThreshold, 0.26);
    } else if (opDiff.id === 'minority' && state.defensePreset === 'crossfire_atgm') {
      lossThreshold = Math.min(lossThreshold, 0.22);
    }
  }
  if (lostRatio < lossThreshold && !enteredFarThird) {
    return empty;
  }

  const w = state.width || 18;
  const h = state.height || 14;
  // Choose vehicle type deterministically via core PRNG: balanced per defense preset + operation difficulty
  const baseTankReserveChance =
    state.defensePreset === 'crossfire_atgm'
      ? 0.72
      : state.defensePreset === 'ew_fortress'
        ? 0.80
        : state.defensePreset === 'elastic_defense'
          ? 0.62
          : state.defensePreset === 'roaming_arty'
            ? (state.scenarioId === 'free_battle' ? 0.82 : 0.35)
            : 0.25;
  const tankReserveChance = Math.min(1, baseTankReserveChance + (opDiff.reserveTankBonus || 0));
  const preferTank = nextRand(state) < tankReserveChance;
  let vehTypeId = preferTank ? 'tnk' : 'apc';
  if (state.scenarioId === 'bakhmut') {
    const bTier = resolveEnemyDifficultyTier(state);
    if (bTier === 'easy') vehTypeId = 'apc';
    else if (bTier === 'hard') vehTypeId = 'tnk';
  }
  const vehType = getUnitType(vehTypeId);
  const assType = getUnitType('ass');
  if (!vehType || !assType) return empty;

  // Target the flank closer to the advancing player vanguard so the reserve genuinely counter-flanks!
  const avgPlayerX = playerCombat.length
    ? playerCombat.reduce((s, u) => s + u.x, 0) / playerCombat.length
    : w * 0.5;
  const preferRight = avgPlayerX >= w * 0.5;
  const maxSpawnY = Math.min(h - 4, Math.max(3, Math.floor(h * 0.52)));

  let bestVehPos = null;
  let bestVehScore = -Infinity;
  for (let y = 1; y <= maxSpawnY; y++) {
    for (let x = 0; x < w; x++) {
      const isLeftFlank = x <= 2;
      const isRightFlank = x >= w - 3;
      if (!isLeftFlank && !isRightFlank) continue;
      if (!canPlaceOnTile(state, vehType, 'enemy', x, y)) continue;
      const tile = getTile(state, x, y);
      const isRoad = tile?.type === 'road' || tile?.type === 'bridge';
      const onPreferredFlank = preferRight ? isRightFlank : isLeftFlank;
      const edgeDist = Math.min(x, w - 1 - x);
      const minPlayerDist = playerCombat.reduce((mn, p) => Math.min(mn, manhattanDist(x, y, p.x, p.y)), 99);
      if (minPlayerDist <= 1) continue; // never spawn literally on top of a player squad
      let sc = (isRoad ? 140 : 15) + (onPreferredFlank ? 45 : 0) - edgeDist * 18;
      if (minPlayerDist >= 3 && minPlayerDist <= 7) sc += 40;
      else if (minPlayerDist === 2) sc -= 15;
      sc += countAdjacentRoads(state, x, y) * 14 + nextRand(state) * 0.5;
      if (sc > bestVehScore) {
        bestVehScore = sc;
        bestVehPos = { x, y, flank: isRightFlank ? 'east' : 'west' };
      }
    }
  }

  if (!bestVehPos) return empty;

  const veh = createUnit(state, vehTypeId, 'enemy', bestVehPos.x, bestVehPos.y);
  veh.isReserve = true;
  state.units.push(veh);

  // Place accompanying Assault group (`ass`) on an adjacent passable tile (preferring cover/road)
  let bestAssPos = null;
  let bestAssScore = -Infinity;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const d = Math.abs(dx) + Math.abs(dy);
      if (d < 1 || d > 2) continue;
      const nx = bestVehPos.x + dx;
      const ny = bestVehPos.y + dy;
      if (!canPlaceOnTile(state, assType, 'enemy', nx, ny)) continue;
      const tl = getTile(state, nx, ny);
      const terr = tl ? TERRAIN[tl.type] : null;
      const sc = (d === 1 ? 45 : 20) + ((terr?.cover || 0) * 60) + (tl?.type === 'road' ? 18 : 0) + nextRand(state) * 0.5;
      if (sc > bestAssScore) {
        bestAssScore = sc;
        bestAssPos = { x: nx, y: ny };
      }
    }
  }

  const spawned = [veh];
  if (bestAssPos) {
    const ass = createUnit(state, 'ass', 'enemy', bestAssPos.x, bestAssPos.y);
    ass.isReserve = true;
    state.units.push(ass);
    spawned.push(ass);
  }

  // Extra mobile reserve reinforcements for higher operation difficulties (parity / minority)
  const extraReserveTypes = [
    ...(opDiff.reserveExtraUnits || []),
    ...(opDiff.reserveExtraUnitsByPreset?.[state.defensePreset] || [])
  ];
  // Open Sector: roaming_arty & fortified steppe counter-flanks commit an extra escort squad to match urban choke density
  if (state.scenarioId === 'free_battle') {
    if (opDiff.id === 'advantage' && state.defensePreset === 'roaming_arty') {
      extraReserveTypes.push('ass');
    } else if (opDiff.id === 'parity' && state.defensePreset === 'ew_fortress') {
      extraReserveTypes.push('inf');
    } else if (opDiff.id === 'minority' && state.defensePreset === 'crossfire_atgm') {
      extraReserveTypes.push('inf');
    }
  }
  for (let ei = 0; ei < extraReserveTypes.length; ei++) {
    const exTypeId = extraReserveTypes[ei];
    const exType = getUnitType(exTypeId);
    if (!exType) continue;
    let bestExPos = null;
    let bestExScore = -Infinity;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const d = Math.abs(dx) + Math.abs(dy);
        if (d < 1 || d > 3) continue;
        const nx = bestVehPos.x + dx;
        const ny = bestVehPos.y + dy;
        if (!canPlaceOnTile(state, exType, 'enemy', nx, ny)) continue;
        const tl = getTile(state, nx, ny);
        const terr = tl ? TERRAIN[tl.type] : null;
        const sc = (d === 1 ? 45 : d === 2 ? 25 : 10) + ((terr?.cover || 0) * 50) + (tl?.type === 'road' ? 22 : 0) + nextRand(state) * 0.5;
        if (sc > bestExScore) {
          bestExScore = sc;
          bestExPos = { x: nx, y: ny };
        }
      }
    }
    if (bestExPos) {
      const exUnit = createUnit(state, exTypeId, 'enemy', bestExPos.x, bestExPos.y);
      exUnit.isReserve = true;
      state.units.push(exUnit);
      spawned.push(exUnit);
    }
  }

  state.reserveTriggered = true;
  state.reserveTriggerTurn = state.turn || 1;
  state.reserveSpawnCoords = spawned.map((u) => ({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y }));
  if (state.stats) {
    state.stats.reserveTriggeredCount = (state.stats.reserveTriggeredCount || 0) + 1;
  }

  addSummaryEvent(
    state,
    'summary.enemy_reserve_arrived',
    { x: veh.x, y: veh.y, vehKey: vehType.nameKey },
    'enemy'
  );

  MapEngine.updateSupplyLines(state);
  MapEngine.updateFog(state);
  syncUnitTacticalStatuses(state);

  return {
    triggered: true,
    units: spawned,
    x: veh.x,
    y: veh.y,
    flank: bestVehPos.flank
  };
}

/**
 * Single Source of Truth Battle Factory used identically by BOTH live browser (`src/main.js`)
 * and the 2000-battle headless bench (`scripts/sim_core_batch.mjs`).
 * Guarantees 100% parity of starting terrain, rosters, HQ placement, supply lines, and PRNG sequence.
 * @param {object} [options]
 * @returns {object}
 */
/**
 * Pure deterministic veteran carryover: applies saved meta-roster veterans onto newly spawned player squads.
 * Matches by exact `typeId` first, then by `category` (excluding supply_truck/hq_bunker cross-class).
 */
export function applyVeteranRosterCarryover(state, veteranRoster = []) {
  if (!state || !Array.isArray(veteranRoster) || veteranRoster.length === 0) return 0;
  if (state.scenario?.isTutorial || state.scenario?.isPuzzle || state.scenarioId === 'training_ground') {
    return 0;
  }

  const playerUnits = (state.units || []).filter(
    (u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker'
  );
  if (!playerUnits.length) return 0;

  const usedRosterIdx = [];
  const usedCallsigns = [];
  let appliedCount = 0;

  const assignEntry = (unit, entry, idx) => {
    usedRosterIdx.push(idx);
    if (entry.callsignKey) {
      const baseTag = entry.callsignNum >= 2 ? `${entry.callsignKey}#${entry.callsignNum}` : entry.callsignKey;
      if (!usedCallsigns.includes(baseTag)) {
        unit.callsignKey = entry.callsignKey;
        unit.callsignNum = entry.callsignNum || 0;
        usedCallsigns.push(baseTag);
      }
    }
    unit.xp = Math.max(unit.xp || 0, Math.floor(Number(entry.xp) || 0));
    unit.kills = Math.max(unit.kills || 0, Math.floor(Number(entry.kills) || 0));
    let calcRank = Math.max(unit.veteranRank || 0, Math.floor(Number(entry.veteranRank) || 0));
    let xpRank = 0;
    for (const threshold of GAME_CONSTANTS.VETERAN_XP_THRESHOLDS) {
      if (unit.xp >= threshold) xpRank++;
    }
    calcRank = Math.max(calcRank, xpRank);
    const vetThreshold = GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2;
    unit.isVeteran = Boolean(unit.isVeteran || entry.isVeteran || unit.kills >= vetThreshold || calcRank >= 1);
    if (unit.isVeteran && calcRank < 1) calcRank = 1;
    unit.veteranRank = calcRank;

    if (!Array.isArray(unit.traits)) unit.traits = [];
    if (Array.isArray(entry.traits)) {
      for (const trId of entry.traits) {
        const tDef = VETERAN_TRAITS[trId];
        if (!tDef || unit.traits.includes(trId)) continue;
        if (unit.traits.length >= (GAME_CONSTANTS.MAX_TRAITS_PER_UNIT || 3)) break;
        unit.traits.push(trId);
        if (trId === 'iron_commander' && tDef.maxHpMult) {
          const bonusHp = Math.round(unit.maxHp * (tDef.maxHpMult - 1));
          unit.maxHp += bonusHp;
          unit.hp = Math.min(unit.maxHp, unit.hp + bonusHp);
        }
      }
    }
    unit.carriedOverVeteran = true;
    appliedCount += 1;
  };

  // Pass 1: exact typeId match
  for (let ui = 0; ui < playerUnits.length; ui++) {
    const unit = playerUnits[ui];
    for (let ri = 0; ri < veteranRoster.length; ri++) {
      if (usedRosterIdx.includes(ri)) continue;
      const entry = veteranRoster[ri];
      if (entry && entry.typeId === unit.typeId) {
        assignEntry(unit, entry, ri);
        break;
      }
    }
  }

  // Pass 2: same category fallback (except supply_truck)
  for (let ui = 0; ui < playerUnits.length; ui++) {
    const unit = playerUnits[ui];
    if (unit.carriedOverVeteran || unit.typeId === 'supply_truck') continue;
    const uType = getUnitType(unit.typeId);
    const cat = uType?.category || null;
    if (!cat) continue;
    for (let ri = 0; ri < veteranRoster.length; ri++) {
      if (usedRosterIdx.includes(ri)) continue;
      const entry = veteranRoster[ri];
      if (!entry || entry.typeId === 'supply_truck') continue;
      const eType = getUnitType(entry.typeId);
      const eCat = entry.category || eType?.category || null;
      if (eCat === cat) {
        assignEntry(unit, entry, ri);
        break;
      }
    }
  }

  // Re-sync used callsign registry on state so no subsequent unit duplicates a carried-over callsign
  state._usedSquadCallsigns = [];
  for (let i = 0; i < playerUnits.length; i++) {
    const u = playerUnits[i];
    if (u.callsignKey) {
      const tag = u.callsignNum >= 2 ? `${u.callsignKey}#${u.callsignNum}` : u.callsignKey;
      if (!state._usedSquadCallsigns.includes(tag)) {
        state._usedSquadCallsigns.push(tag);
      }
    }
  }

  return appliedCount;
}

export function createScenarioBattle(options = {}) {
  const scenarioId = options.scenarioId || 'bakhmut';
  const hasExplicitOpDiff = Boolean(options.operationDifficulty && OPERATION_DIFFICULTIES[options.operationDifficulty]);
  const operationDifficulty = hasExplicitOpDiff
    ? options.operationDifficulty
    : 'advantage';
  const opDiffDef = getOperationDifficulty(operationDifficulty);
  const resolvedAiDifficulty = hasExplicitOpDiff
    ? (options.aiDifficultyOverride || opDiffDef.aiDifficulty || 'medium')
    : (options.aiDifficulty ?? options.difficulty ?? opDiffDef.aiDifficulty ?? 'medium');
  const resolvedEnemyArmorTier = resolveEnemyDifficultyTier({
    ...options,
    _hasExplicitOpDiff: hasExplicitOpDiff,
    operationDifficulty,
    aiDifficulty: resolvedAiDifficulty
  });

  const state = createInitialState({
    scenarioId,
    operationDifficulty,
    combatDifficulty: options.combatDifficulty || 'standard',
    secondaryObjectiveId: options.secondaryObjectiveId || null,
    aiDifficulty: resolvedAiDifficulty,
    hqSupplyBudget: options.hqSupplyBudget,
    weather: options.weather,
    playerFaction: options.playerFaction,
    loadoutAttachments: options.attachments || options.loadoutAttachments || {},
    rngSeed: options.rngSeed ?? options.seed,
    lang: options.lang,
    defensePreset: options.defensePreset || (options.etalonSeedId ? 'etalon' : 'auto')
  });
  state.enemyArmorTier = resolvedEnemyArmorTier;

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
    attachments: options.attachments || options.loadoutAttachments || {},
    defensePreset: state.defensePresetMode,
    lockPlayerRoster: Boolean(options.customSelection || options.playerSelection),
    lockEnemyRoster: Boolean(Array.isArray(options.enemySelection) && options.enemySelection.length > 0)
  });

  if (Array.isArray(options.veteranRoster) && options.veteranRoster.length > 0) {
    applyVeteranRosterCarryover(state, options.veteranRoster);
  }

  initSecondaryObjective(state, options.secondaryObjectiveId || null);

  startTeamTurn(state, 'player');
  return state;
}

export function unitNeedsAmmoResupply(unit) {
  if (!unit || !unit.alive || unit.embarkedInId != null) return false;
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  if (unit.maxAmmo != null && unit.maxAmmo > 0 && (unit.ammo ?? 0) < unit.maxAmmo) return true;
  if (unit.maxGrenadeAmmo != null && unit.maxGrenadeAmmo > 0 && (unit.grenadeAmmo ?? 0) < unit.maxGrenadeAmmo) return true;
  if (unit.maxRpgAmmo != null && unit.maxRpgAmmo > 0 && (unit.rpgAmmo ?? 0) < unit.maxRpgAmmo) return true;
  return false;
}

export function refillUnitAmmoFull(unit) {
  if (!unit || !unit.alive) return { restored: 0, main: 0, grenade: 0, rpg: 0, battery: 0 };
  let main = 0;
  let grenade = 0;
  let rpg = 0;
  let battery = 0;
  if (unit.maxAmmo != null && unit.maxAmmo > 0 && (unit.ammo ?? 0) < unit.maxAmmo) {
    main = unit.maxAmmo - (unit.ammo ?? 0);
    unit.ammo = unit.maxAmmo;
  }
  if (unit.maxGrenadeAmmo != null && unit.maxGrenadeAmmo > 0 && (unit.grenadeAmmo ?? 0) < unit.maxGrenadeAmmo) {
    grenade = unit.maxGrenadeAmmo - (unit.grenadeAmmo ?? 0);
    unit.grenadeAmmo = unit.maxGrenadeAmmo;
  }
  if (unit.maxRpgAmmo != null && unit.maxRpgAmmo > 0 && (unit.rpgAmmo ?? 0) < unit.maxRpgAmmo) {
    rpg = unit.maxRpgAmmo - (unit.rpgAmmo ?? 0);
    unit.rpgAmmo = unit.maxRpgAmmo;
  }
  if (unit.maxBattery != null && unit.maxBattery > 0 && (unit.battery ?? 0) < unit.maxBattery) {
    battery = unit.maxBattery - (unit.battery ?? 0);
    unit.battery = unit.maxBattery;
  }
  return { restored: main + grenade + rpg + battery, main, grenade, rpg, battery };
}

export function isPassiveUntouchedEw(unit) {
  if (!unit || !unit.alive || unit.typeId !== 'ew') return false;
  const ap = Number(unit.ap) || 0;
  const maxAp = Number(unit.maxAp) || 0;
  return maxAp > 0 && ap >= maxAp - 1e-6 && !unit.moved && !unit.acted && !unit.didActionThisTurn;
}

export const UnitManager = Object.freeze({
  createScenarioBattle,
  applyVeteranRosterCarryover,
  applyOperationDifficultyToRosters,
  applyBakhmutEnemyArmorProgression,
  createUnit,
  assignUnitCallsign,
  buildCommanderBattlegroup,
  spawnScenarioForces,
  checkAndTriggerMobileReserve,
  syncUnitTacticalStatuses,
  canUnitActivateDefend,
  syncArmorFireLanes,
  moveUnit,
  getMovementOptions,
  canSwapUnits,
  swapUnits,
  trimUnusableFractionalAp,
  deployParatrooper,
  embarkUnit,
  disembarkUnit,
  resupplyUnit,
  resupplyArea,
  unitNeedsAmmoResupply,
  refillUnitAmmoFull,
  isPassiveUntouchedEw,
  awardXp,
  executeDrill,
  advanceBridgeheadStage,
  updateRerBearings,
  updateIntelContacts,
  recordDynamicIntelContact,
  previewIdleRecovery,
  endTeamTurn,
  startTeamTurn,
  executeEngineerAction,
  canPlaceFieldEngineering,
  executeFieldBandage,
  executeFieldStabilize,
  adjustUnitMorale,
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

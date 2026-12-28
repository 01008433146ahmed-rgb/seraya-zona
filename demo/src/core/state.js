// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Serializable Game State & Deterministic PRNG
// STRICT CORE RULE: 100% deterministic, JSON-serializable, zero DOM/UI strings.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  resetAp,
  IDLE_DRESSING_TYPES,
  ASH_STORM_CONFIG,
  HQ_SUPPORT,
  PHASES,
  WEATHER,
  TIME_OF_DAY,
  FACTIONS,
  AI_DIFFICULTIES,
  OPERATION_DIFFICULTIES,
  COMBAT_DIFFICULTIES,
  SECONDARY_OBJECTIVES,
  getOperationDifficulty,
  getCombatDifficulty,
  getSecondaryObjectiveDef,
  getDefaultSecondaryObjectiveForScenario,
  getScenarioById,
  getTimeOfDayForTurn
} from './config.js?v=7e041e77d854';

export const ACTION_MODES = Object.freeze([
  'normal',
  'fire_mode',
  'recon_scan',
  'fpv_launch',
  'hq_satellite',
  'hq_artillery',
  'hq_missile',
  'hq_resupply',
  'paratroop',
  'embark',
  'engineer_trench',
  'engineer_bunker',
  'engineer_mine',
  'engineer_fort',
  'engineer_disarm',
  'engineer_repair',
  'engineer_pontoon',
  'engineer_sandbag',
  'engineer_ap_mine',
  'field_bandage',
  'field_stabilize',
  'drill_entrench',
  'smoke',
  'flare',
  'repair',
  'resupply'
]);

/**
 * Deterministic Mulberry32 PRNG advancing state.rngSeed.
 * Returns a float in [0, 1).
 * @param {object} state
 * @returns {number}
 */
export function nextRand(state) {
  let t = (state.rngSeed = ((state.rngSeed >>> 0) + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Deterministic integer in [min, max] inclusive using state.rngSeed.
 * @param {object} state
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function nextRandInt(state, min, max) {
  const lo = Math.ceil(min);
  const hi = Math.floor(max);
  return lo + Math.floor(nextRand(state) * (hi - lo + 1));
}

function createTeamHqSupport(scenario = null, team = 'player', combatDifficulty = 'standard') {
  const support = {};
  const cDiff = team === 'enemy' ? getCombatDifficulty(combatDifficulty) : null;
  const cdDelta = cDiff ? (cDiff.hqCooldownDelta || 0) : 0;
  const extraCharges = cDiff ? (cDiff.hqExtraCharges || 0) : 0;
  for (const [id, def] of Object.entries(HQ_SUPPORT)) {
    let startCd = def.initialCooldown ?? 0;
    if (team === 'player' && id === 'hq_missile') {
      if (Number.isInteger(scenario?.tutorialMissileTurn)) {
        startCd = Math.max(0, scenario.tutorialMissileTurn - 1);
      } else if (scenario?.tutorialReadyMissile) {
        startCd = 0;
      }
    }
    const maxCd = team === 'enemy' ? Math.max(1, (def.cooldown ?? 1) + cdDelta) : def.cooldown;
    const initCd = team === 'enemy' ? Math.max(0, startCd + cdDelta) : startCd;
    const initCharges = Number.isFinite(def.initialCharges)
      ? def.initialCharges + extraCharges
      : def.initialCharges;
    support[id] = {
      id,
      charges: initCharges,
      cooldownLeft: initCd,
      maxCooldown: maxCd
    };
  }
  return support;
}

function createEmptyGrid(width, height, state) {
  const grid = [];
  const elevation = [];
  const playerFog = [];
  const aiFog = [];

  for (let y = 0; y < height; y++) {
    const row = [];
    const elevRow = [];
    const pFogRow = [];
    const aFogRow = [];
    for (let x = 0; x < width; x++) {
      row.push({
        x,
        y,
        type: 'grass',
        hp: 0,
        maxHp: 0,
        mineOwner: null,
        mineDetectedBy: [],
        variant: nextRandInt(state, 0, 9999),
        scorched: false,
        antiDroneNet: false,
        felledTrees: false,
        hasWreck: false,
        craterDepth: 0
      });
      elevRow.push(0);
      pFogRow.push(1);
      aFogRow.push(1);
    }
    grid.push(row);
    elevation.push(elevRow);
    playerFog.push(pFogRow);
    aiFog.push(aFogRow);
  }

  return {
    grid,
    elevation,
    fog: {
      player: playerFog,
      ai: aiFog
    }
  };
}

/**
 * Create a fresh, 100% JSON-serializable GameState object.
 * @param {object} [options]
 * @returns {object}
 */
export function createTeamMemory() {
  return {
    lkpByUnitId: {}, fireOriginTiles: [], unclearedAmbushRooms: [], clearedRooms: {},
    turn: 0, swappedPairsTurn: [], actions: 0, activeUid: null, completed: []
  };
}

// The observation boundary is shared by manual play, replay and both commanders.
export function observeSector(state, team) {
  const fog = state.fog[team === 'enemy' ? 'ai' : 'player'];
  const m = state.aiMemory?.[team];
  if (!fog || !m) return;
  const curTurn = state.turn || 1;
  const spots = state.spottedTiles;
  for (const key in m.lkpByUnitId) {
    const p = m.lkpByUnitId[key];
    if (curTurn - p.turn >= 4 || fog[p.y]?.[p.x] === 0) delete m.lkpByUnitId[key];
  }
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (!u.alive || u.team === team || u.embarkedInId != null) continue;
    let inSpot = false;
    if (Array.isArray(spots)) {
      for (let si = 0; si < spots.length; si++) {
        const st = spots[si];
        if (st && st.team === team && (st.expiresTurn == null || st.expiresTurn >= curTurn) &&
            Math.abs(st.x - u.x) + Math.abs(st.y - u.y) <= (st.radius ?? 0)) {
          inSpot = true;
          break;
        }
      }
    }
    if (state.fogEnabled === false || u.spotted || u.ambushRevealed || inSpot ||
        (fog[u.y]?.[u.x] === 0 && !u.concealedFor?.[team])) {
      m.lkpByUnitId[u.uid] = {
        x: u.x, y: u.y, typeId: u.typeId, hp: u.hp,
        ammo: u.ammo, rpgAmmo: u.rpgAmmo, turn: curTurn
      };
    }
  }
  m.fireOriginTiles = m.fireOriginTiles.filter(p => curTurn - p.turn <= 1);
  m.unclearedAmbushRooms.length = 0;
  for (let y = 0; y < state.height; y++) for (let x = 0; x < state.width; x++) {
    const k = y * state.width + x;
    if (state.grid[y][x]?.type !== 'building' || m.clearedRooms[k]) continue;
    let adjOwn = false;
    if (!fog[y][x]) {
      for (let ui = 0; ui < state.units.length; ui++) {
        const u = state.units[ui];
        if (u.alive && u.team === team && u.embarkedInId == null && Math.abs(u.x - x) + Math.abs(u.y - y) <= 1) {
          adjOwn = true;
          break;
        }
      }
    }
    if (adjOwn) m.clearedRooms[k] = true;
    else m.unclearedAmbushRooms.push(k);
  }
}

export function createInitialState(options = {}) {
  const scenarioTemplate = options.scenario
    ? options.scenario
    : getScenarioById(options.scenarioId || 'kyiv_highway_2022');

  const scenario = scenarioTemplate
    ? JSON.parse(JSON.stringify(scenarioTemplate))
    : null;

  const width = Number.isInteger(options.width)
    ? options.width
    : (scenario?.width || GAME_CONSTANTS.DEFAULT_WIDTH);

  const height = Number.isInteger(options.height)
    ? options.height
    : (scenario?.height || GAME_CONSTANTS.DEFAULT_HEIGHT);

  const weatherId = WEATHER[options.weather]
    ? options.weather
    : (scenario?.defaultWeather && WEATHER[scenario.defaultWeather]
        ? scenario.defaultWeather
        : 'clear');

  const playerFaction = FACTIONS[options.playerFaction]
    ? options.playerFaction
    : (scenario?.playerFaction || 'blue');

  const aiFaction = FACTIONS[options.aiFaction]
    ? options.aiFaction
    : (scenario?.aiFaction || (playerFaction === 'blue' ? 'red' : 'blue'));

  const operationDifficulty = OPERATION_DIFFICULTIES[options.operationDifficulty]
    ? options.operationDifficulty
    : 'advantage';
  const opDiffDef = getOperationDifficulty(operationDifficulty);

  const combatDifficulty = COMBAT_DIFFICULTIES[options.combatDifficulty]
    ? options.combatDifficulty
    : 'standard';

  const aiDifficulty = AI_DIFFICULTIES[options.aiDifficulty]
    ? options.aiDifficulty
    : (opDiffDef.aiDifficulty || 'medium');

  const defaultHqBudget = scenario?.isTutorial
    ? 150
    : (scenario?.id === 'free_battle' && operationDifficulty === 'advantage'
      ? 160
      : (opDiffDef.hqSupplyBudget ?? 150));
  const hqSupplyBudget = Number.isFinite(options.hqSupplyBudget)
    ? options.hqSupplyBudget
    : defaultHqBudget;
  const reserveLossRatio = Number.isFinite(options.reserveLossRatio)
    ? options.reserveLossRatio
    : (opDiffDef.reserveLossRatio ?? GAME_CONSTANTS.RESERVE_LOSS_TRIGGER_RATIO ?? 0.45);

  const lang = options.lang === 'en' || options.lang === 'ru' ? options.lang : 'ru';
  const rngSeed = options.rngSeed !== undefined
    ? (options.rngSeed >>> 0)
    : GAME_CONSTANTS.DEFAULT_RNG_SEED;

  const supplyNodes = (scenario?.supplyHubs || []).map((hub, idx) => ({
    id: `hub_${idx + 1}`,
    team: hub.team,
    x: hub.x,
    y: hub.y,
    radius: hub.radius || GAME_CONSTANTS.DEFAULT_SUPPLY_RANGE,
    type: 'hub',
    unitUid: null,
    active: true
  }));

  const state = {
    version: GAME_CONSTANTS.VERSION,
    rngSeed,
    nextUnitId: 1,

    // Theater & Match Config
    scenarioId: scenario ? scenario.id : (options.scenarioId || 'free_battle'),
    scenario,
    width,
    height,
    weather: weatherId,
    ashStorm: computeAshStormForTurn(1),
    timeOfDay: TIME_OF_DAY[options.timeOfDay]
      ? options.timeOfDay
      : (scenario?.defaultTimeOfDay && TIME_OF_DAY[scenario.defaultTimeOfDay]
          ? scenario.defaultTimeOfDay
          : getTimeOfDayForTurn(1)),
    playerFaction,
    aiFaction,
    aiDifficulty,
    operationDifficulty,
    combatDifficulty,
    secondaryObjective: {
      id: SECONDARY_OBJECTIVES[options.secondaryObjectiveId]
        ? options.secondaryObjectiveId
        : getDefaultSecondaryObjectiveForScenario(scenario ? scenario.id : (options.scenarioId || 'free_battle')),
      status: 'in_progress',
      targetTurns: 10,
      targetIds: [],
      targetCount: 0,
      progressCount: 0,
      hasPlayerHq: false,
      hqIntact: true
    },
    hqSupplyBudget,
    reserveLossRatio,
    budget: options.budget ?? scenario?.budget ?? GAME_CONSTANTS.DEFAULT_BUDGET,
    lang,

    // Commanders & Pre-battle Attachments
    commanderPool: [],
    commanderRerolls: 0,
    commanders: {
      player: null,
      enemy: null
    },
    leader: null,
    loadoutAttachments: options.loadoutAttachments
      ? JSON.parse(JSON.stringify(options.loadoutAttachments))
      : {},

    // Map & Visibility Layers
    grid: [],
    elevation: [],
    fog: {
      player: [],
      ai: []
    },
    spottedTiles: [],

    // Turn & Phase State
    turn: 1,
    phase: 0,
    activeTeam: 'player',
    _currentTurnOwner: null,
    lastRecoveryEvents: [],

    // Forces & Electronic Battlefield
    units: [],
    aiMemory: { player: createTeamMemory(), enemy: createTeamMemory() },
    autoDoctrine: 'balanced',
    supplyNodes,
    ewZones: [],
    smokeTiles: [],
    flareTiles: [],
    rerBearings: [],
    cbSignatures: [],
    intelContacts: [],

    // Step 2: Procedural Defense Presets & Mobile Enemy Reserve
    defensePresetMode: options.defensePreset || 'auto',
    defensePreset: options.defensePreset && options.defensePreset !== 'auto' ? options.defensePreset : 'etalon',
    reserveTriggered: false,
    reserveTriggerTurn: null,
    reserveSpawnCoords: [],
    initialEnemyCombatCount: 0,

    // Persistent Battlefield Memory & Operation Stage Progression
    wrecks: [],
    cutSupplyConvoys: [],
    pendingTelegraphs: [],
    armorFireLanes: [],
    operationStage: 1,
    stageHistory: [],

    // Off-map Command Assets (100% symmetrical pool for Player & AI on Standard; scaled for AI on Veteran/Hardcore)
    hqSupport: {
      player: createTeamHqSupport(scenario, 'player', 'standard'),
      ai: createTeamHqSupport(scenario, 'enemy', combatDifficulty)
    },

    // Selection & UI Interaction State
    selectedUnitId: null,
    hoverTile: null,
    activeActionMode: 'normal',
    pendingCombat: null,
    highlights: {
      move: [],
      attack: [],
      recon: [],
      engineer: [],
      resupply: [],
      smoke: [],
      flare: []
    },

    // Match Outcome & Telemetry
    turnSummary: [],
    over: false,
    winner: null,
    winReasonKey: null,
    stats: {
      playerKills: 0,
      enemyKills: 0,
      playerDamage: 0,
      enemyDamage: 0,
      playerUnitDamage: 0,
      playerHqDamage: 0,
      enemyUnitDamage: 0,
      enemyHqDamage: 0,
      overwatchShots: 0,
      smokeDeployed: 0,
      urbanBreaches: 0,
      armorShieldBlocks: 0,
      shotsFired: 0,
      dronesLaunched: 0,
      dronesJammed: 0,
      ewSuppressedCount: 0,
      cbSignaturesCreated: 0,
      reserveTriggeredCount: 0,
      supplyDetonations: 0,
      mlrsScoots: 0,
      trenchesBuilt: 0,
      bunkersBuilt: 0,
      minesLaid: 0,
      minesTriggered: 0,
      resupplies: 0,
      fieldDressings: 0,
      fieldRepairs: 0,
      playerFieldDressings: 0,
      enemyFieldDressings: 0,
      playerFieldRepairs: 0,
      enemyFieldRepairs: 0,
      woundedCount: 0,
      woundedEvacuated: 0,
      woundedLost: 0,
      concussions: 0,
      k9Warnings: 0,
      trenchEwJams: 0
    }
  };

  const spatial = createEmptyGrid(width, height, state);
  state.grid = spatial.grid;
  state.elevation = spatial.elevation;
  state.fog = spatial.fog;

  return state;
}

/**
 * Serialize a GameState object to a JSON string.
 * @param {object} state
 * @returns {string}
 */
export function serializeState(state) {
  return JSON.stringify(state);
}

/**
 * Deserialize a JSON string (or clone a plain state object) into a validated GameState.
 * @param {string|object} json
 * @returns {object}
 */
export function deserializeState(json) {
  const parsed = typeof json === 'string' ? JSON.parse(json) : JSON.parse(JSON.stringify(json));
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.grid)) {
    throw new Error('Invalid serialized GameState payload');
  }

  parsed.rngSeed = (parsed.rngSeed >>> 0) || GAME_CONSTANTS.DEFAULT_RNG_SEED;
  parsed.nextUnitId = parsed.nextUnitId || (parsed.units?.length || 0) + 1;
  parsed.units = Array.isArray(parsed.units) ? parsed.units : [];
  parsed.autoDoctrine ??= 'balanced';
  parsed.aiMemory ??= {};
  for (const team of ['player','enemy']) parsed.aiMemory[team] = { ...createTeamMemory(), ...parsed.aiMemory[team] };
  const defaultMedkits = GAME_CONSTANTS.IDLE_FIELD_DRESSING_CHARGES ?? 2;
  for (let ui = 0; ui < parsed.units.length; ui++) {
    const u = parsed.units[ui];
    if (!u) continue;
    resetAp(u, true);
    const isDressing = IDLE_DRESSING_TYPES.includes(u.typeId);
    if (isDressing) {
      if (!Number.isFinite(u.maxFieldDressings)) u.maxFieldDressings = defaultMedkits;
      if (!Number.isFinite(u.fieldDressingsLeft)) u.fieldDressingsLeft = u.maxFieldDressings;
    } else {
      if (!Number.isFinite(u.maxFieldDressings)) u.maxFieldDressings = 0;
      if (!Number.isFinite(u.fieldDressingsLeft)) u.fieldDressingsLeft = 0;
    }
  }
  parsed.supplyNodes = Array.isArray(parsed.supplyNodes) ? parsed.supplyNodes : [];
  parsed.ewZones = Array.isArray(parsed.ewZones) ? parsed.ewZones : [];
  parsed.smokeTiles = Array.isArray(parsed.smokeTiles) ? parsed.smokeTiles : [];
  parsed.flareTiles = Array.isArray(parsed.flareTiles) ? parsed.flareTiles : [];
  parsed.rerBearings = Array.isArray(parsed.rerBearings) ? parsed.rerBearings : [];
  parsed.cbSignatures = Array.isArray(parsed.cbSignatures) ? parsed.cbSignatures : [];
  parsed.intelContacts = Array.isArray(parsed.intelContacts) ? parsed.intelContacts : [];
  parsed.defensePresetMode = parsed.defensePresetMode || 'auto';
  parsed.defensePreset = parsed.defensePreset || 'etalon';
  parsed.operationDifficulty = OPERATION_DIFFICULTIES[parsed.operationDifficulty] ? parsed.operationDifficulty : 'advantage';
  parsed.combatDifficulty = COMBAT_DIFFICULTIES[parsed.combatDifficulty] ? parsed.combatDifficulty : 'standard';
  if (!parsed.secondaryObjective || !SECONDARY_OBJECTIVES[parsed.secondaryObjective.id]) {
    const defSecId = getDefaultSecondaryObjectiveForScenario(parsed.scenarioId || 'free_battle');
    parsed.secondaryObjective = {
      id: defSecId,
      status: 'in_progress',
      targetTurns: SECONDARY_OBJECTIVES.blitzkrieg.turnLimitsByScenario?.[parsed.scenarioId] || 10,
      targetIds: [],
      targetCount: 0,
      progressCount: 0,
      hasPlayerHq: false,
      hqIntact: true
    };
  }
  const parsedOpDiff = getOperationDifficulty(parsed.operationDifficulty);
  parsed.hqSupplyBudget = Number.isFinite(parsed.hqSupplyBudget) ? parsed.hqSupplyBudget : (parsedOpDiff.hqSupplyBudget ?? 150);
  parsed.reserveLossRatio = Number.isFinite(parsed.reserveLossRatio) ? parsed.reserveLossRatio : (parsedOpDiff.reserveLossRatio ?? GAME_CONSTANTS.RESERVE_LOSS_TRIGGER_RATIO ?? 0.45);
  parsed.reserveTriggered = Boolean(parsed.reserveTriggered);
  parsed.reserveTriggerTurn = Number.isFinite(parsed.reserveTriggerTurn) ? parsed.reserveTriggerTurn : null;
  parsed.reserveSpawnCoords = Array.isArray(parsed.reserveSpawnCoords) ? parsed.reserveSpawnCoords : [];
  parsed.initialEnemyCombatCount = Number.isFinite(parsed.initialEnemyCombatCount) ? parsed.initialEnemyCombatCount : 0;
  parsed.wrecks = Array.isArray(parsed.wrecks) ? parsed.wrecks : [];
  parsed.cutSupplyConvoys = Array.isArray(parsed.cutSupplyConvoys) ? parsed.cutSupplyConvoys : [];
  parsed.pendingTelegraphs = Array.isArray(parsed.pendingTelegraphs) ? parsed.pendingTelegraphs : [];
  parsed.armorFireLanes = Array.isArray(parsed.armorFireLanes) ? parsed.armorFireLanes : [];
  parsed.operationStage = Number.isFinite(parsed.operationStage) ? parsed.operationStage : 1;
  parsed.stageHistory = Array.isArray(parsed.stageHistory) ? parsed.stageHistory : [];
  parsed.spottedTiles = Array.isArray(parsed.spottedTiles) ? parsed.spottedTiles : [];
  parsed.turnSummary = Array.isArray(parsed.turnSummary) ? parsed.turnSummary : [];
  parsed._currentTurnOwner = parsed._currentTurnOwner || null;
  parsed.lastRecoveryEvents = Array.isArray(parsed.lastRecoveryEvents) ? parsed.lastRecoveryEvents : [];
  parsed.highlights = parsed.highlights || { move: [], attack: [], recon: [], engineer: [], resupply: [], smoke: [] };
  if (!Array.isArray(parsed.highlights.smoke)) parsed.highlights.smoke = [];
  parsed.hqSupport = parsed.hqSupport || {
    player: createTeamHqSupport(),
    ai: createTeamHqSupport()
  };
  parsed.activeActionMode = parsed.activeActionMode || 'normal';
  parsed.timeOfDay = TIME_OF_DAY[parsed.timeOfDay]
    ? parsed.timeOfDay
    : getTimeOfDayForTurn(parsed.turn || 1);
  parsed.commanderPool = Array.isArray(parsed.commanderPool) ? parsed.commanderPool : [];
  parsed.commanderRerolls = Number.isFinite(parsed.commanderRerolls) ? parsed.commanderRerolls : 0;
  parsed.commanders = parsed.commanders && typeof parsed.commanders === 'object'
    ? { player: parsed.commanders.player || null, enemy: parsed.commanders.enemy || null }
    : { player: parsed.leader || null, enemy: null };
  parsed.leader = parsed.commanders.player || parsed.leader || null;
  parsed.loadoutAttachments =
    parsed.loadoutAttachments && typeof parsed.loadoutAttachments === 'object'
      ? parsed.loadoutAttachments
      : {};
  parsed.stats = Object.assign(
    {
      playerKills: 0,
      enemyKills: 0,
      playerDamage: 0,
      enemyDamage: 0,
      playerUnitDamage: 0,
      playerHqDamage: 0,
      enemyUnitDamage: 0,
      enemyHqDamage: 0,
      overwatchShots: 0,
      smokeDeployed: 0,
      urbanBreaches: 0,
      armorShieldBlocks: 0,
      shotsFired: 0,
      dronesLaunched: 0,
      dronesJammed: 0,
      ewSuppressedCount: 0,
      cbSignaturesCreated: 0,
      reserveTriggeredCount: 0,
      supplyDetonations: 0,
      mlrsScoots: 0,
      trenchesBuilt: 0,
      bunkersBuilt: 0,
      minesLaid: 0,
      minesTriggered: 0,
      resupplies: 0,
      fieldDressings: 0,
      fieldRepairs: 0,
      playerFieldDressings: 0,
      enemyFieldDressings: 0,
      playerFieldRepairs: 0,
      enemyFieldRepairs: 0,
      woundedCount: 0,
      woundedEvacuated: 0,
      woundedLost: 0,
      concussions: 0,
      k9Warnings: 0,
      trenchEwJams: 0
    },
    parsed.stats || {}
  );
  return parsed;
}

export function syncTimeOfDay(state) {
  if (!state) return { changed: false, prev: 'day', next: 'day' };
  const prev = state.timeOfDay || 'day';
  const fixedTod = state.scenario?.fixedTimeOfDay || (state.scenarioId === 'bakhmut' || state.scenarioId === 'free_battle' ? 'day' : null);
  if (fixedTod && TIME_OF_DAY[fixedTod]) {
    state.timeOfDay = fixedTod;
    return { changed: prev !== fixedTod, prev, next: fixedTod };
  }
  const startPhase = state.scenario?.defaultTimeOfDay || 'day';
  const next = getTimeOfDayForTurn(state.turn || 1, startPhase);
  state.timeOfDay = next;
  return { changed: prev !== next, prev, next };
}

/**
 * Deep clone a GameState deterministically via JSON round-trip.
 * @param {object} state
 * @returns {object}
 */
export function cloneState(state) {
  return deserializeState(serializeState(state));
}

export function isInBounds(state, x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < state.width && y < state.height;
}

export function getTile(state, x, y) {
  if (!isInBounds(state, x, y)) return null;
  return state.grid[y][x] || null;
}

export function getElevation(state, x, y) {
  if (!isInBounds(state, x, y)) return 0;
  return state.elevation[y]?.[x] ?? 0;
}

export function getUnitById(state, uid) {
  if (uid === null || uid === undefined) return null;
  return state.units.find((u) => u.uid === uid) || null;
}

export function getUnitAt(state, x, y) {
  if (!isInBounds(state, x, y)) return null;
  return state.units.find((u) => u.alive && u.x === x && u.y === y) || null;
}

export function getAliveUnits(state, team = null) {
  return state.units.filter((u) => u.alive && (!team || u.team === team));
}

export function getSelectedUnit(state) {
  const unit = getUnitById(state, state.selectedUnitId);
  return unit && unit.alive ? unit : null;
}

export function setSelectedUnit(state, uid) {
  if (uid === null || uid === undefined) {
    state.selectedUnitId = null;
    return null;
  }
  const unit = getUnitById(state, uid);
  state.selectedUnitId = unit && unit.alive ? unit.uid : null;
  return state.selectedUnitId ? unit : null;
}

export function setHoverTile(state, tile) {
  if (!tile || !isInBounds(state, tile.x, tile.y)) {
    state.hoverTile = null;
    return null;
  }
  state.hoverTile = { x: tile.x, y: tile.y };
  return state.hoverTile;
}

export function setActionMode(state, mode) {
  state.activeActionMode = ACTION_MODES.includes(mode) ? mode : 'normal';
  return state.activeActionMode;
}

export function setPhase(state, phaseIndex) {
  const clamped = Math.max(0, Math.min(PHASES.length - 1, phaseIndex | 0));
  state.phase = clamped;
  return state.phase;
}

export function clearHighlights(state) {
  state.highlights = {
    move: [],
    attack: [],
    recon: [],
    engineer: [],
    resupply: [],
    fpvRange: [],
    smoke: [],
    flare: []
  };
}

export function addSummaryEvent(state, key, params = {}, team = state.activeTeam) {
  state.turnSummary.push({
    turn: state.turn,
    team,
    key,
    params
  });
}

export function clearTurnSummary(state) {
  state.turnSummary = [];
}

/**
 * Initialize or re-bind the optional tactical Secondary Objective for a match.
 * 100% deterministic and JSON-serializable.
 */
export function initSecondaryObjective(state, objectiveId = null) {
  if (!state) return null;
  const scId = state.scenarioId || state.scenario?.id || 'free_battle';
  const id = SECONDARY_OBJECTIVES[objectiveId]
    ? objectiveId
    : (SECONDARY_OBJECTIVES[state.secondaryObjective?.id]
      ? state.secondaryObjective.id
      : getDefaultSecondaryObjectiveForScenario(scId));

  const blitzDef = getSecondaryObjectiveDef('blitzkrieg');
  const targetTurns = blitzDef.turnLimitsByScenario?.[scId] || blitzDef.defaultTurnLimit || 10;

  const cleanDef = getSecondaryObjectiveDef('clean_sweep');
  const prioritySet = cleanDef.priorityTypes || ['mor', 'mrl', 'ew', 'rer_station', 'hq_bunker'];
  const enemies = (state.units || []).filter((u) => u && u.team === 'enemy' && u.alive);
  let targets = enemies.filter((u) => prioritySet.includes(u.typeId));
  if (targets.length === 0) {
    targets = enemies.slice(0, Math.min(2, enemies.length));
  }
  const targetIds = targets.map((u) => u.uid);
  const hasPlayerHq = (state.units || []).some((u) => u && u.team === 'player' && u.typeId === 'hq_bunker' && u.alive);

  state.secondaryObjective = {
    id,
    status: 'in_progress',
    targetTurns,
    targetIds,
    targetCount: targetIds.length,
    progressCount: 0,
    hasPlayerHq,
    hqIntact: true
  };
  return evaluateSecondaryObjective(state);
}

/**
 * Evaluate and update state.secondaryObjective.status ('in_progress' | 'completed' | 'failed').
 */
export function evaluateSecondaryObjective(state) {
  if (!state || !state.secondaryObjective) return null;
  const sec = state.secondaryObjective;
  const id = SECONDARY_OBJECTIVES[sec.id] ? sec.id : 'no_losses';
  const playerUnits = (state.units || []).filter((u) => u && u.team === 'player');
  const deadPlayerCount = playerUnits.filter((u) => !u.alive).length;
  const statLosses = Math.max(deadPlayerCount, state.stats?.enemyKills || 0);

  if (id === 'no_losses') {
    sec.progressCount = statLosses;
    if (statLosses > 0) {
      sec.status = 'failed';
    } else if (state.over) {
      sec.status = state.winner === 'player' ? 'completed' : 'failed';
    } else {
      sec.status = 'in_progress';
    }
    return sec;
  }

  if (id === 'blitzkrieg') {
    const curTurn = state.turn || 1;
    const limit = sec.targetTurns || 10;
    sec.progressCount = curTurn;
    if (curTurn > limit) {
      sec.status = 'failed';
    } else if (state.over) {
      sec.status = state.winner === 'player' ? 'completed' : 'failed';
    } else {
      sec.status = 'in_progress';
    }
    return sec;
  }

  // clean_sweep: destroy priority enemy support/artillery/HQ targets while keeping own HQ intact (if present)
  const playerHq = playerUnits.find((u) => u.typeId === 'hq_bunker');
  const hqIntact = !sec.hasPlayerHq || Boolean(playerHq && playerHq.alive);
  sec.hqIntact = hqIntact;

  const tIds = Array.isArray(sec.targetIds) ? sec.targetIds : [];
  let destroyed = 0;
  for (let i = 0; i < tIds.length; i++) {
    const u = getUnitById(state, tIds[i]);
    if (!u || !u.alive) destroyed += 1;
  }
  sec.progressCount = destroyed;
  sec.targetCount = tIds.length;

  if (!hqIntact) {
    sec.status = 'failed';
  } else if (tIds.length > 0 && destroyed >= tIds.length) {
    sec.status = 'completed';
  } else if (state.over) {
    sec.status = state.winner === 'player' && tIds.length === 0 ? 'completed' : 'failed';
  } else {
    sec.status = 'in_progress';
  }
  return sec;
}

export function computeAshStormForTurn(turn = 1) {
  const t = Math.max(1, Math.floor(Number(turn) || 1));
  const cycle = ASH_STORM_CONFIG.CYCLE_TURNS || 5;
  const activeStart = ASH_STORM_CONFIG.ACTIVE_START ?? 3;
  const warnOffset = ASH_STORM_CONFIG.WARNING_OFFSET ?? 2;
  const pos = (t - 1) % cycle;
  if (pos >= activeStart) {
    return {
      cycleTurns: cycle,
      phase: 'active',
      turnsUntil: 0,
      turnsRemaining: Math.max(1, cycle - pos),
      visionPenalty: ASH_STORM_CONFIG.VISION_PENALTY_BASE || 2,
      intensity: 1.0
    };
  }
  if (pos === warnOffset) {
    return {
      cycleTurns: cycle,
      phase: 'warning',
      turnsUntil: 1,
      turnsRemaining: 0,
      visionPenalty: 0,
      intensity: 0.35
    };
  }
  return {
    cycleTurns: cycle,
    phase: 'calm',
    turnsUntil: Math.max(1, activeStart - pos),
    turnsRemaining: 0,
    visionPenalty: 0,
    intensity: 0.0
  };
}

export function syncAshStormState(state) {
  if (!state) return { changed: false, prevPhase: 'calm', next: computeAshStormForTurn(1) };
  const prevPhase = state.ashStorm?.phase || 'calm';
  const next = computeAshStormForTurn(state.turn || 1);
  state.ashStorm = next;
  return { changed: prevPhase !== next.phase, prevPhase, next };
}

export const GameState = Object.freeze({
  ACTION_MODES,
  createInitialState,
  serializeState,
  deserializeState,
  cloneState,
  nextRand,
  nextRandInt,
  isInBounds,
  getTile,
  getElevation,
  getUnitById,
  getUnitAt,
  getAliveUnits,
  getSelectedUnit,
  setSelectedUnit,
  setHoverTile,
  setActionMode,
  setPhase,
  clearHighlights,
  addSummaryEvent,
  clearTurnSummary,
  syncTimeOfDay,
  computeAshStormForTurn,
  syncAshStormState,
  initSecondaryObjective,
  evaluateSecondaryObjective
});

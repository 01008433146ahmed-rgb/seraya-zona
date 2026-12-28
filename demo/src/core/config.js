// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Core Simulation Configuration
// STRICT CORE RULE: 100% deterministic, zero DOM/Canvas/WebAudio/UI strings.
// ═══════════════════════════════════════════════════════════════════════

export const GAME_CONSTANTS = Object.freeze({
  VERSION: '2026.1.0',
  TILE_W: 64,
  TILE_H: 32,
  DEFAULT_WIDTH: 16,
  DEFAULT_HEIGHT: 12,
  DEFAULT_BUDGET: 30,
  DEFAULT_RNG_SEED: 20260224,
  MIN_ELEVATION: 0,
  MAX_ELEVATION: 3,

  // Action Point costs
  ATTACK_AP_COST: 2,
  RECON_AP_COST: 1,
  EW_AP_COST: 2,
  PARADROP_AP_COST: 2,
  BUILD_TRENCH_AP_COST: 2,
  BUILD_BUNKER_AP_COST: 2,
  DEPLOY_FORT_AP_COST: 1,
  LAY_MINE_AP_COST: 2,
  DISARM_MINE_AP_COST: 1,
  RESUPPLY_AP_COST: 1,
  SMOKE_AP_COST: 1,
  SMOKE_COOLDOWN: 2,
  SMOKE_RADIUS: 1,
  SMOKE_DURATION_TURNS: 2,
  FLARE_AP_COST: 1,
  FLARE_COOLDOWN: 1,
  FLARE_RADIUS: 2,
  FLARE_DURATION_TURNS: 2,

  // Tactical Close-Combat & Mobility Rules (Step 1 / 1.5 / 2 Core)
  OVERWATCH_RANGE: 4,
  OVERWATCH_DAMAGE_MULT: 0.5,
  OVERWATCH_AP_PENALTY: 1,
  ARMOR_SHIELD_DEFENSE: 0.35,
  ARMOR_SHIELD_CONTACT_RANGE: 6,
  URBAN_RANGED_COVER_BUILDING: 0.70,
  URBAN_RANGED_COVER_RUINS: 0.65,
  MORTAR_VS_TANK_MIN_DMG: 6,
  MORTAR_VS_TANK_MAX_DMG: 11,
  MORTAR_VS_APC_MIN_DMG: 18,
  MORTAR_VS_APC_MAX_DMG: 25,
  ASSAULT_GRENADE_MAX_RANGE: 2,
  ASSAULT_RPG_MAX_RANGE: 3,
  ASSAULT_RPG_ARMOR_DAMAGE: 60,
  ASSAULT_GRENADE_TANK_MIN_DMG: 10,
  ASSAULT_GRENADE_TANK_MAX_DMG: 14,
  VEHICLE_ROAD_COST: 1,
  VEHICLE_OPEN_COST: 3,
  EW_DOME_RADIUS: 4,
  EW_RADIO_JAM_CHANCE: 0.85,
  SUPPLY_TRUCK_POOL: 6,
  SUPPLY_COOKOFF_MIN_DMG: 25,
  SUPPLY_COOKOFF_MAX_DMG: 35,
  RESERVE_LOSS_TRIGGER_RATIO: 0.45,
  IDLE_RECOVERY_CAP_RATIO: 0.80,
  IDLE_INFANTRY_HEAL_RATIO: 0.12,
  IDLE_FIELD_DRESSING_CHARGES: 1,
  IDLE_VEHICLE_REPAIR_RATIO: 0.15,
  IDLE_REPAIR_TRUCK_RADIUS: 2,

  // Combat & Tactical Modifiers
  SPOTTED_DAMAGE_MULT: 1.2,
  HEIGHT_ADVANTAGE_MULT: 1.15,
  HEIGHT_DISADVANTAGE_MULT: 0.9,
  AOE_SPLASH_MULT: 0.5,
  SUPPRESSED_AP_PENALTY: 1,
  SUPPRESSED_DAMAGE_MULT: 0.75,
  OUT_OF_SUPPLY_AP_PENALTY: 1,
  EXHAUSTED_AP_PENALTY: 2,
  EXHAUSTED_DAMAGE_MULT: 0.78,
  EXHAUSTED_HIT_PENALTY: 0.15,
  EXHAUSTED_SUPPRESS_BONUS: 0.2,
  HQ_SUPPLY_RADIUS: 5,
  TRUCK_HQ_LEASH: 7,
  TRUCK_SUPPLY_RADIUS: 4,
  TRUCK_RESUPPLY_RADIUS: 2,
  DEFAULT_SUPPLY_RANGE: 5,
  MIN_DAMAGE_ROLL: 0.9,
  MAX_DAMAGE_ROLL: 1.1,
  RECON_REVEAL_RADIUS_FALLBACK: 4,
  MOVE_REVEAL_RADIUS: 2,
  START_REVEAL_RADIUS: 3,

  // Progression
  VETERAN_XP_THRESHOLDS: [40, 100, 180],
  VETERAN_KILL_THRESHOLD: 2,
  VETERAN_DAMAGE_MULT: 1.10,
  VETERAN_COVER_DAMAGE_MULT: 0.85,
  KILL_XP_REWARD: 35,
  MAX_TRAITS_PER_UNIT: 2,

  // Day/Night Cycle
  TIME_OF_DAY_TURNS: 4,

  // Wounded ("300-e" / Golden Hour) & Concussion
  WOUNDED_EVAC_TURNS: 4,
  WOUNDED_AP_PENALTY: 1,
  WOUNDED_HP_THRESHOLD: 0.65,
  WOUNDED_BLEED_RATIO: 0.35,
  WOUNDED_EVAC_HEAL_RATIO: 0.35,
  CONCUSSED_AP_PENALTY: 2,
  CONCUSSED_DAMAGE_MULT: 0.7,

  // Attachments & Commanders
  MAX_ATTACHMENTS_PER_UNIT: 2,
  COMMANDER_POOL_SIZE: 3,

  // HQ Command Bunker ("Throne")
  HQ_BUNKER_HP: 450,
  HQ_COMMS_THRESHOLD: 0.5,
  HQ_OFFMAP_RESIST: 0.65,
  HQ_AIRDEF_RADIUS: 4,
  HQ_AIRDEF_MISSILE_CUT: 0.90,
  HQ_ARTY_TRENCH_REDUCTION: 0.50,
  HQ_CAPTURE_MAX_HP_RATIO: 0.15,
  HQ_CAPTURE_GUARD_RADIUS: 2
});

export const IDLE_DRESSING_TYPES = Object.freeze(['inf', 'ass', 'fpv', 'fpv_fiber']);

export const ASH_STORM_CONFIG = Object.freeze({
  CYCLE_TURNS: 5,
  WARNING_OFFSET: 2,
  ACTIVE_START: 3,
  ACTIVE_DURATION: 2,
  VISION_PENALTY_BASE: 2,
  VISION_PENALTY_LONG: 3,
  MIN_EFFECTIVE_VISION: 2
});

export const DRILL_CONFIG = Object.freeze({
  ACTION_GAIN: 35,
  SKIP_TURN_GAIN: 25,
  PIP_FIRE_THRESHOLD: 35,     // Golden Pip 1 (Огонь): +12% precision/damage & +1 vision
  PIP_COVER_THRESHOLD: 70,    // Golden Pip 2 (Укрытие и Броня): -18% incoming artillery & assault dmg
  PIP_AIR_THRESHOLD: 100,     // Golden Pip 3 (Воздушный пост): 35% chance to shoot down incoming FPV!
  FIRE_DAMAGE_MULT: 1.12,
  FIRE_VISION_BONUS: 1,
  COVER_DAMAGE_MULT: 0.82,
  AIR_WATCH_INTERCEPT_CHANCE: 0.35,
  CASUALTY_DILUTION_MULT: 75,
  REINFORCE_DILUTION_MIN: 14
});

export function getUnitDrillPips(unit) {
  const drill = Math.max(0, Math.min(100, Math.round(Number(unit?.drill) || 0)));
  const firePip = drill >= DRILL_CONFIG.PIP_FIRE_THRESHOLD;
  const coverPip = drill >= DRILL_CONFIG.PIP_COVER_THRESHOLD;
  const airWatchPip = drill >= DRILL_CONFIG.PIP_AIR_THRESHOLD;
  const totalPips = (firePip ? 1 : 0) + (coverPip ? 1 : 0) + (airWatchPip ? 1 : 0);
  return { drill, firePip, coverPip, airWatchPip, totalPips };
}

export const TIME_OF_DAY_ORDER = Object.freeze(['dawn', 'day', 'dusk', 'night']);

export const TIME_OF_DAY = Object.freeze({
  day: Object.freeze({
    id: 'day',
    code: 'DAY',
    nameKey: 'time.day.name',
    descKey: 'time.day.desc',
    visionMult: 1.0,
    opticRangeDelta: 0,
    thermalVisionBonus: 0,
    thermalDamageMult: 1.0,
    daylightNightDamageMult: 1.0,
    nightBomberDamageMult: 1.0,
    nightBomberRangeBonus: 0,
    ambientTint: 'rgba(0,0,0,0)'
  }),
  dusk: Object.freeze({
    id: 'dusk',
    code: 'DSK',
    nameKey: 'time.dusk.name',
    descKey: 'time.dusk.desc',
    visionMult: 0.85,
    opticRangeDelta: 0,
    thermalVisionBonus: 1,
    thermalDamageMult: 1.05,
    daylightNightDamageMult: 0.95,
    nightBomberDamageMult: 1.1,
    nightBomberRangeBonus: 0,
    ambientTint: 'rgba(180,95,45,0.14)'
  }),
  night: Object.freeze({
    id: 'night',
    code: 'NGT',
    nameKey: 'time.night.name',
    descKey: 'time.night.desc',
    visionMult: 0.55,
    opticRangeDelta: -1,
    thermalVisionBonus: 2,
    thermalDamageMult: 1.12,
    daylightNightDamageMult: 0.88,
    nightBomberDamageMult: 1.25,
    nightBomberRangeBonus: 1,
    ambientTint: 'rgba(8,16,32,0.38)'
  }),
  dawn: Object.freeze({
    id: 'dawn',
    code: 'DWN',
    nameKey: 'time.dawn.name',
    descKey: 'time.dawn.desc',
    visionMult: 0.85,
    opticRangeDelta: 0,
    thermalVisionBonus: 1,
    thermalDamageMult: 1.05,
    daylightNightDamageMult: 0.96,
    nightBomberDamageMult: 1.05,
    nightBomberRangeBonus: 0,
    ambientTint: 'rgba(95,120,165,0.12)'
  })
});

export function getTimeOfDayForTurn(turn, startTime = 'day') {
  const safeTurn = Math.max(1, Number.isFinite(turn) ? Math.floor(turn) : 1);
  const startIdx = Math.max(0, TIME_OF_DAY_ORDER.indexOf(startTime));
  const step = Math.floor((safeTurn - 1) / GAME_CONSTANTS.TIME_OF_DAY_TURNS);
  return TIME_OF_DAY_ORDER[(startIdx + step) % TIME_OF_DAY_ORDER.length];
}

export const AI_DIFFICULTIES = Object.freeze({
  easy: Object.freeze({
    id: 'easy',
    nameKey: 'diff.easy.name',
    budgetBonus: 0,
    usesRecon: false,
    usesEw: false,
    buildsFortifications: false,
    usesHqSupport: false,
    focusFire: false
  }),
  medium: Object.freeze({
    id: 'medium',
    nameKey: 'diff.medium.name',
    budgetBonus: 0,
    usesRecon: true,
    usesEw: true,
    buildsFortifications: true,
    usesHqSupport: true,
    focusFire: false
  }),
  hard: Object.freeze({
    id: 'hard',
    nameKey: 'diff.hard.name',
    budgetBonus: 3,
    usesRecon: true,
    usesEw: true,
    buildsFortifications: true,
    usesHqSupport: true,
    focusFire: true
  })
});

export const PHASES = Object.freeze([
  Object.freeze({
    index: 0,
    id: 'recon',
    nameKey: 'phase.recon.name',
    shortKey: 'phase.recon.short',
    hintKey: 'phase.recon.hint',
    descKey: 'phase.recon.desc',
    color: '#f0c040'
  }),
  Object.freeze({
    index: 1,
    id: 'fire',
    nameKey: 'phase.fire.name',
    shortKey: 'phase.fire.short',
    hintKey: 'phase.fire.hint',
    descKey: 'phase.fire.desc',
    color: '#ff5252'
  }),
  Object.freeze({
    index: 2,
    id: 'maneuver',
    nameKey: 'phase.maneuver.name',
    shortKey: 'phase.maneuver.short',
    hintKey: 'phase.maneuver.hint',
    descKey: 'phase.maneuver.desc',
    color: '#4caf50'
  }),
  Object.freeze({
    index: 3,
    id: 'engineer',
    nameKey: 'phase.engineer.name',
    shortKey: 'phase.engineer.short',
    hintKey: 'phase.engineer.hint',
    descKey: 'phase.engineer.desc',
    color: '#4fc3f7'
  })
]);

export const FACTIONS = Object.freeze({
  blue: Object.freeze({
    id: 'blue',
    nameKey: 'faction.blue.name',
    shortKey: 'faction.blue.short',
    descKey: 'faction.blue.desc',
    doctrineKey: 'faction.blue.doctrine',
    color: '#3b82f6',
    accentColor: '#60a5fa',
    modifiers: Object.freeze({
      visionBonus: 1,
      precisionBonus: 1.06,
      supplyRange: 8,
      armorBonus: 1.0,
      artilleryBonus: 1.0,
      ewRadiusBonus: 0,
      counterBatteryBonus: 1.1
    })
  }),
  red: Object.freeze({
    id: 'red',
    nameKey: 'faction.red.name',
    shortKey: 'faction.red.short',
    descKey: 'faction.red.desc',
    doctrineKey: 'faction.red.doctrine',
    color: '#ef4444',
    accentColor: '#f87171',
    modifiers: Object.freeze({
      visionBonus: 0,
      precisionBonus: 1.0,
      supplyRange: 7,
      armorBonus: 1.13,
      artilleryBonus: 1.13,
      ewRadiusBonus: 1,
      counterBatteryBonus: 1.0
    })
  })
});

export const CHASSIS = Object.freeze({
  foot: Object.freeze({
    id: 'foot',
    nameKey: 'chassis.foot.name',
    descKey: 'chassis.foot.desc',
    isVehicle: false,
    isAir: false,
    isNaval: false,
    roadCost: 1.0,
    mudPenaltyMult: 1.1,
    bogChanceInMud: 0
  }),
  uav_crew: Object.freeze({
    id: 'uav_crew',
    nameKey: 'chassis.uav_crew.name',
    descKey: 'chassis.uav_crew.desc',
    isVehicle: false,
    isAir: false,
    isNaval: false,
    roadCost: 1.0,
    mudPenaltyMult: 1.1,
    bogChanceInMud: 0
  }),
  wheeled: Object.freeze({
    id: 'wheeled',
    nameKey: 'chassis.wheeled.name',
    descKey: 'chassis.wheeled.desc',
    isVehicle: true,
    isAir: false,
    isNaval: false,
    roadCost: 1.0,
    mudPenaltyMult: 3.0,
    bogChanceInMud: 0.45
  }),
  tracked: Object.freeze({
    id: 'tracked',
    nameKey: 'chassis.tracked.name',
    descKey: 'chassis.tracked.desc',
    isVehicle: true,
    isAir: false,
    isNaval: false,
    roadCost: 1.0,
    mudPenaltyMult: 1.8,
    bogChanceInMud: 0.12
  }),
  air_low: Object.freeze({
    id: 'air_low',
    nameKey: 'chassis.air_low.name',
    descKey: 'chassis.air_low.desc',
    isVehicle: true,
    isAir: true,
    isNaval: false,
    roadCost: 1.0,
    mudPenaltyMult: 1.0,
    bogChanceInMud: 0
  }),
  air_high: Object.freeze({
    id: 'air_high',
    nameKey: 'chassis.air_high.name',
    descKey: 'chassis.air_high.desc',
    isVehicle: false,
    isAir: true,
    isNaval: false,
    roadCost: 1.0,
    mudPenaltyMult: 1.0,
    bogChanceInMud: 0
  }),
  naval: Object.freeze({
    id: 'naval',
    nameKey: 'chassis.naval.name',
    descKey: 'chassis.naval.desc',
    isVehicle: true,
    isAir: false,
    isNaval: true,
    roadCost: 1.0,
    mudPenaltyMult: 1.0,
    bogChanceInMud: 0
  })
});

export const CONTROL_LINKS = Object.freeze({
  radio: Object.freeze({
    id: 'radio',
    nameKey: 'link.radio.name',
    descKey: 'link.radio.desc',
    jammedByBasicEw: true,
    jammedByAdvEw: true,
    jamImmune: false,
    radioEmitting: true,
    maxTetherRange: null
  }),
  fiber_optic: Object.freeze({
    id: 'fiber_optic',
    nameKey: 'link.fiber_optic.name',
    descKey: 'link.fiber_optic.desc',
    jammedByBasicEw: false,
    jammedByAdvEw: false,
    jamImmune: true,
    radioEmitting: false,
    maxTetherRange: 6
  }),
  autonomous: Object.freeze({
    id: 'autonomous',
    nameKey: 'link.autonomous.name',
    descKey: 'link.autonomous.desc',
    jammedByBasicEw: false,
    jammedByAdvEw: true,
    jamImmune: false,
    radioEmitting: false,
    maxTetherRange: null
  }),
  satellite: Object.freeze({
    id: 'satellite',
    nameKey: 'link.satellite.name',
    descKey: 'link.satellite.desc',
    jammedByBasicEw: false,
    jammedByAdvEw: false,
    jamImmune: true,
    radioEmitting: true,
    maxTetherRange: null
  }),
  crew: Object.freeze({
    id: 'crew',
    nameKey: 'link.crew.name',
    descKey: 'link.crew.desc',
    jammedByBasicEw: false,
    jammedByAdvEw: false,
    jamImmune: true,
    radioEmitting: false,
    maxTetherRange: null
  })
});

export const WARHEADS = Object.freeze({
  top_attack: Object.freeze({
    id: 'top_attack',
    nameKey: 'warhead.top_attack.name',
    descKey: 'warhead.top_attack.desc',
    armorMult: 1.75,
    infantryMult: 0.85,
    coverBypassRatio: 0.45,
    destroysCover: false,
    suppressChance: 0.3,
    animType: 'drone'
  }),
  kinetic: Object.freeze({
    id: 'kinetic',
    nameKey: 'warhead.kinetic.name',
    descKey: 'warhead.kinetic.desc',
    armorMult: 1.75,
    infantryMult: 0.8,
    coverBypassRatio: 0.25,
    destroysCover: true,
    suppressChance: 0.2,
    animType: 'tracer'
  }),
  he_area: Object.freeze({
    id: 'he_area',
    nameKey: 'warhead.he_area.name',
    descKey: 'warhead.he_area.desc',
    armorMult: 0.9,
    infantryMult: 1.25,
    coverBypassRatio: 0.35,
    destroysCover: true,
    suppressChance: 0.65,
    animType: 'arc'
  }),
  emp_jam: Object.freeze({
    id: 'emp_jam',
    nameKey: 'warhead.emp_jam.name',
    descKey: 'warhead.emp_jam.desc',
    armorMult: 0,
    infantryMult: 0,
    coverBypassRatio: 1.0,
    destroysCover: false,
    suppressChance: 0,
    animType: 'emp'
  }),
  small_arms: Object.freeze({
    id: 'small_arms',
    nameKey: 'warhead.small_arms.name',
    descKey: 'warhead.small_arms.desc',
    armorMult: 0.4,
    infantryMult: 1.15,
    coverBypassRatio: 0.0,
    destroysCover: false,
    suppressChance: 0.25,
    animType: 'tracer'
  }),
  recon: Object.freeze({
    id: 'recon',
    nameKey: 'warhead.recon.name',
    descKey: 'warhead.recon.desc',
    armorMult: 0,
    infantryMult: 0,
    coverBypassRatio: 0,
    destroysCover: false,
    suppressChance: 0,
    animType: 'recon'
  })
});

export const WEATHER = Object.freeze({
  clear: Object.freeze({
    id: 'clear',
    nameKey: 'weather.clear.name',
    descKey: 'weather.clear.desc',
    code: 'CLR',
    visionMult: 1.0,
    droneRangeDelta: 0,
    droneBatteryDrainExtra: 0,
    wheeledOffroadMult: 1.0,
    trackedOffroadMult: 1.0,
    footOffroadMult: 1.0,
    lightDroneDamageMult: 1.0,
    freezesWater: false,
    mudBogging: false
  }),
  mud_thaw: Object.freeze({
    id: 'mud_thaw',
    nameKey: 'weather.mud_thaw.name',
    descKey: 'weather.mud_thaw.desc',
    code: 'MUD',
    visionMult: 0.95,
    droneRangeDelta: 0,
    droneBatteryDrainExtra: 0,
    wheeledOffroadMult: 3.0,
    trackedOffroadMult: 1.8,
    footOffroadMult: 1.15,
    lightDroneDamageMult: 0.95,
    freezesWater: false,
    mudBogging: true
  }),
  winter_frost: Object.freeze({
    id: 'winter_frost',
    nameKey: 'weather.winter_frost.name',
    descKey: 'weather.winter_frost.desc',
    code: 'FRZ',
    visionMult: 1.0,
    droneRangeDelta: -1,
    droneBatteryDrainExtra: 1,
    wheeledOffroadMult: 0.95,
    trackedOffroadMult: 0.95,
    footOffroadMult: 1.05,
    lightDroneDamageMult: 1.0,
    freezesWater: true,
    mudBogging: false
  }),
  fog_wind: Object.freeze({
    id: 'fog_wind',
    nameKey: 'weather.fog_wind.name',
    descKey: 'weather.fog_wind.desc',
    code: 'FOG',
    visionMult: 0.65,
    droneRangeDelta: -1,
    droneBatteryDrainExtra: 0,
    wheeledOffroadMult: 1.1,
    trackedOffroadMult: 1.05,
    footOffroadMult: 1.0,
    lightDroneDamageMult: 0.8,
    freezesWater: false,
    mudBogging: false
  })
});

export const TERRAIN = Object.freeze({
  grass: Object.freeze({
    id: 'grass',
    nameKey: 'terrain.grass.name',
    descKey: 'terrain.grass.desc',
    cover: 0,
    moveCost: 1,
    concealment: 0,
    blocksLos: false,
    vehiclePassable: true,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: false,
    hp: 0,
    degradesTo: null,
    mineDamage: 0,
    baseHeight: 0,
    minimapColor: '#424a36'
  }),
  forest: Object.freeze({
    id: 'forest',
    nameKey: 'terrain.forest.name',
    descKey: 'terrain.forest.desc',
    cover: 0.30,
    moveCost: 2,
    concealment: 2,
    blocksLos: true,
    vehiclePassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: true,
    hp: 90,
    degradesTo: 'crater',
    mineDamage: 0,
    baseHeight: 1,
    minimapColor: '#2a3525'
  }),
  road: Object.freeze({
    id: 'road',
    nameKey: 'terrain.road.name',
    descKey: 'terrain.road.desc',
    cover: 0,
    moveCost: 1,
    concealment: 0,
    blocksLos: false,
    vehiclePassable: true,
    footPassable: true,
    navalPassable: false,
    isRoad: true,
    destructible: false,
    hp: 0,
    degradesTo: null,
    mineDamage: 0,
    baseHeight: 0,
    minimapColor: '#5a5a4a'
  }),
  bridge: Object.freeze({
    id: 'bridge',
    nameKey: 'terrain.bridge.name',
    descKey: 'terrain.bridge.desc',
    cover: 0,
    moveCost: 1,
    concealment: 0,
    blocksLos: false,
    vehiclePassable: true,
    footPassable: true,
    navalPassable: true,
    isRoad: true,
    destructible: true,
    hp: 140,
    degradesTo: 'water',
    mineDamage: 0,
    baseHeight: 0,
    minimapColor: '#7a7a6a'
  }),
  pontoon: Object.freeze({
    id: 'pontoon',
    nameKey: 'terrain.pontoon.name',
    descKey: 'terrain.pontoon.desc',
    cover: 0,
    moveCost: 2,
    concealment: 0,
    blocksLos: false,
    vehiclePassable: true,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    isWaterCrossing: true,
    destructible: true,
    hp: 70,
    degradesTo: 'water',
    mineDamage: 0,
    baseHeight: 0,
    minimapColor: '#527788'
  }),
  urban_block: Object.freeze({
    id: 'urban_block',
    nameKey: 'terrain.urban_block.name',
    descKey: 'terrain.urban_block.desc',
    cover: 0.55,
    moveCost: 3,
    footMoveCost: 3,
    footClimbMinAp: 2,
    heavyClimb: true,
    isHeavyObstacle: true,
    concealment: 2,
    blocksLos: true,
    vehiclePassable: false,
    wheeledPassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: false,
    hp: 0,
    degradesTo: null,
    mineDamage: 0,
    baseHeight: 2,
    visionBonus: 0,
    minimapColor: '#252a34'
  }),
  building: Object.freeze({
    id: 'building',
    nameKey: 'terrain.building.name',
    descKey: 'terrain.building.desc',
    cover: 0.70,
    moveCost: 2,
    footMoveCost: 2,
    isHeavyObstacle: true,
    concealment: 3,
    blocksLos: true,
    vehiclePassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: true,
    hp: 140,
    degradesTo: 'ruins',
    mineDamage: 0,
    baseHeight: 2,
    visionBonus: 2,
    minimapColor: '#5a6a8a'
  }),
  ruins: Object.freeze({
    id: 'ruins',
    nameKey: 'terrain.ruins.name',
    descKey: 'terrain.ruins.desc',
    bonusKey: 'terrain.ruins.bonus',
    cover: 0.65,
    moveCost: 2,
    footMoveCost: 2,
    footClimbMinAp: 2,
    heavyClimb: true,
    isHeavyObstacle: true,
    concealment: 1,
    blocksLos: false,
    vehiclePassable: false,
    wheeledPassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: false,
    hp: 0,
    degradesTo: null,
    mineDamage: 0,
    baseHeight: 0,
    visionBonus: 0,
    minimapColor: '#4a4a3a'
  }),
  barricade: Object.freeze({
    id: 'barricade',
    nameKey: 'terrain.barricade.name',
    descKey: 'terrain.barricade.desc',
    bonusKey: 'terrain.barricade.bonus',
    cover: 0.55,
    moveCost: 2,
    footMoveCost: 2,
    footClimbMinAp: 2,
    heavyClimb: true,
    isHeavyObstacle: true,
    concealment: 1,
    blocksLos: false,
    vehiclePassable: false,
    wheeledPassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: true,
    hp: 90,
    degradesTo: 'ruins',
    mineDamage: 0,
    baseHeight: 0,
    visionBonus: 0,
    minimapColor: '#6b6352'
  }),
  crater: Object.freeze({
    id: 'crater',
    nameKey: 'terrain.crater.name',
    descKey: 'terrain.crater.desc',
    bonusKey: 'terrain.crater.bonus',
    cover: 0.20,
    moveCost: 1,
    footMoveCost: 1,
    vehicleMovePenalty: 1,
    concealment: 1,
    blocksLos: false,
    vehiclePassable: true,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: false,
    hp: 0,
    degradesTo: null,
    mineDamage: 0,
    baseHeight: -1,
    minimapColor: '#3a3a2a'
  }),
  trench: Object.freeze({
    id: 'trench',
    nameKey: 'terrain.trench.name',
    descKey: 'terrain.trench.desc',
    bonusKey: 'terrain.trench.bonus',
    cover: 0.45,
    artySplashReduction: 0.25,
    moveCost: 1,
    footMoveCost: 1,
    concealment: 2,
    blocksLos: false,
    vehiclePassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: true,
    hp: 80,
    degradesTo: 'crater',
    mineDamage: 0,
    baseHeight: -1,
    minimapColor: '#6a5a3a'
  }),
  bunker: Object.freeze({
    id: 'bunker',
    nameKey: 'terrain.bunker.name',
    descKey: 'terrain.bunker.desc',
    cover: 0.65,
    moveCost: 2,
    footMoveCost: 2,
    isHeavyObstacle: true,
    concealment: 3,
    blocksLos: true,
    vehiclePassable: false,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: true,
    hp: 120,
    degradesTo: 'ruins',
    mineDamage: 0,
    baseHeight: 1,
    minimapColor: '#5a5a4a'
  }),
  minefield: Object.freeze({
    id: 'minefield',
    nameKey: 'terrain.minefield.name',
    descKey: 'terrain.minefield.desc',
    cover: 0,
    moveCost: 1,
    concealment: 0,
    blocksLos: false,
    vehiclePassable: true,
    footPassable: true,
    navalPassable: false,
    isRoad: false,
    destructible: true,
    hp: 20,
    degradesTo: 'crater',
    mineDamage: 60,
    baseHeight: 0,
    minimapColor: '#3a6a2a'
  }),
  water: Object.freeze({
    id: 'water',
    nameKey: 'terrain.water.name',
    descKey: 'terrain.water.desc',
    cover: 0,
    moveCost: 2,
    concealment: 0,
    blocksLos: false,
    vehiclePassable: false,
    footPassable: false,
    navalPassable: true,
    icePassableFoot: true,
    iceMoveCost: 2,
    isRoad: false,
    destructible: false,
    hp: 0,
    degradesTo: null,
    mineDamage: 0,
    baseHeight: -1,
    minimapColor: '#1a4a7a'
  })
});

export const UNIT_STATUSES = Object.freeze({
  combat_ready: Object.freeze({
    id: 'combat_ready',
    nameKey: 'status.combat_ready.name',
    descKey: 'status.combat_ready.desc',
    color: '#4caf50'
  }),
  suppressed: Object.freeze({
    id: 'suppressed',
    nameKey: 'status.suppressed.name',
    descKey: 'status.suppressed.desc',
    color: '#ff9800'
  }),
  concussed: Object.freeze({
    id: 'concussed',
    nameKey: 'status.concussed.name',
    descKey: 'status.concussed.desc',
    color: '#fbbf24'
  }),
  immobilized: Object.freeze({
    id: 'immobilized',
    nameKey: 'status.immobilized.name',
    descKey: 'status.immobilized.desc',
    color: '#f44336'
  }),
  out_of_supply: Object.freeze({
    id: 'out_of_supply',
    nameKey: 'status.out_of_supply.name',
    descKey: 'status.out_of_supply.desc',
    color: '#a855f7'
  }),
  exhausted: Object.freeze({
    id: 'exhausted',
    nameKey: 'status.exhausted.name',
    descKey: 'status.exhausted.desc',
    color: '#dc2626'
  })
});

export const VETERAN_TRAITS = Object.freeze({
  uav_master: Object.freeze({
    id: 'uav_master',
    nameKey: 'trait.uav_master.name',
    descKey: 'trait.uav_master.desc',
    categories: ['drone', 'recon'],
    rangeBonus: 1,
    damageMult: 1.2,
    batterySaveChance: 0.5
  }),
  atgm_ace: Object.freeze({
    id: 'atgm_ace',
    nameKey: 'trait.atgm_ace.name',
    descKey: 'trait.atgm_ace.desc',
    categories: ['infantry', 'armor', 'air'],
    rangeBonus: 1,
    antiArmorMult: 1.25
  }),
  urban_stalker: Object.freeze({
    id: 'urban_stalker',
    nameKey: 'trait.urban_stalker.name',
    descKey: 'trait.urban_stalker.desc',
    categories: ['infantry'],
    urbanCoverBonus: 0.15,
    closeDamageMult: 1.2
  }),
  iron_commander: Object.freeze({
    id: 'iron_commander',
    nameKey: 'trait.iron_commander.name',
    descKey: 'trait.iron_commander.desc',
    categories: ['infantry', 'armor', 'artillery', 'support'],
    suppressImmune: true,
    maxHpMult: 1.15
  }),
  deadeye_gunner: Object.freeze({
    id: 'deadeye_gunner',
    nameKey: 'trait.deadeye_gunner.name',
    descKey: 'trait.deadeye_gunner.desc',
    categories: ['infantry', 'armor', 'air'],
    damageMult: 1.15,
    coverBypassBonus: 0.1
  }),
  counter_battery: Object.freeze({
    id: 'counter_battery',
    nameKey: 'trait.counter_battery.name',
    descKey: 'trait.counter_battery.desc',
    categories: ['artillery'],
    rangeBonus: 1,
    spottedDamageMult: 1.2
  }),
  sapper_expert: Object.freeze({
    id: 'sapper_expert',
    nameKey: 'trait.sapper_expert.name',
    descKey: 'trait.sapper_expert.desc',
    categories: ['infantry'],
    engineerApDiscount: 1,
    mineDetectRadius: 2
  })
});

export const UNIT_TYPES = Object.freeze({
  inf: Object.freeze({
    id: 'inf',
    faction: 'both',
    category: 'infantry',
    cost: 2,
    hp: 80,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 3,
    minRange: 1,
    damage: 24,
    aoe: 0,
    vision: 4,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 2, radioEmit: 1, stealth: 6 }),
    ammo: null,
    battery: null,
    smokeCharges: 1,
    warhead: 'small_arms',
    spriteType: 'inf',
    armor: 0,
    abilities: ['build_trench', 'suppressing_fire', 'smoke'],
    counters: Object.freeze({ strongAgainst: ['atg', 'rec'], weakAgainst: ['mor', 'mrl', 'bmb'] }),
    nameKey: 'unit.inf.name',
    descKey: 'unit.inf.desc'
  }),
  ass: Object.freeze({
    id: 'ass',
    faction: 'both',
    category: 'infantry',
    cost: 3,
    hp: 75,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 2,
    minRange: 1,
    damage: 36,
    aoe: 0,
    vision: 4,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 3, radioEmit: 1, stealth: 5 }),
    ammo: 6,
    battery: null,
    smokeCharges: 1,
    warhead: 'small_arms',
    spriteType: 'ass',
    armor: 0,
    abilities: ['clear_building', 'smoke'],
    counters: Object.freeze({ strongAgainst: ['for', 'inf', 'ew', 'rer_station'], weakAgainst: ['apc', 'mor', 'tnk'] }),
    nameKey: 'unit.ass.name',
    descKey: 'unit.ass.desc'
  }),
  atg: Object.freeze({
    id: 'atg',
    faction: 'both',
    category: 'infantry',
    cost: 3,
    hp: 50,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 6,
    minRange: 2,
    damage: 72,
    aoe: 0,
    vision: 4,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 3, radioEmit: 1, stealth: 6 }),
    ammo: 4,
    battery: null,
    warhead: 'kinetic',
    spriteType: 'atg',
    armor: 0,
    abilities: ['anti_armor'],
    counters: Object.freeze({ strongAgainst: ['apc', 'tnk', 'tec', 'hel'], weakAgainst: ['mor', 'fpv', 'inf'] }),
    nameKey: 'unit.atg.name',
    descKey: 'unit.atg.desc'
  }),
  mor: Object.freeze({
    id: 'mor',
    faction: 'both',
    category: 'artillery',
    cost: 3,
    hp: 50,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 7,
    minRange: 2,
    damage: 38,
    aoe: 1,
    vision: 3,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 5, radioEmit: 1, stealth: 4 }),
    ammo: 6,
    battery: null,
    smokeCharges: 1,
    warhead: 'he_area',
    spriteType: 'mor',
    armor: 0,
    abilities: ['indirect', 'aoe', 'destroy_cover', 'smoke'],
    counters: Object.freeze({ strongAgainst: ['inf', 'atg', 'for', 'ew'], weakAgainst: ['fpv', 'par', 'mrl'] }),
    nameKey: 'unit.mor.name',
    descKey: 'unit.mor.desc'
  }),
  fpv: Object.freeze({
    id: 'fpv',
    faction: 'both',
    category: 'drone',
    cost: 3,
    hp: 30,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 6,
    minRange: 1,
    damage: 64,
    aoe: 0,
    vision: 4,
    chassis: 'uav_crew',
    controlLink: 'radio',
    fiberOptic: false,
    ewImmune: false,
    signature: Object.freeze({ thermal: 2, radioEmit: 8, stealth: 5 }),
    ammo: 1,
    battery: 4,
    warhead: 'top_attack',
    spriteType: 'fpv',
    armor: 0,
    abilities: ['drone', 'anti_armor'],
    counters: Object.freeze({ strongAgainst: ['tnk', 'apc', 'mrl', 'mor', 'supply_truck', 'hq_bunker'], weakAgainst: ['ew', 'rer_station'] }),
    nameKey: 'unit.fpv.name',
    descKey: 'unit.fpv.desc'
  }),
  fpv_fiber: Object.freeze({
    id: 'fpv_fiber',
    faction: 'both',
    category: 'drone',
    cost: 3,
    hp: 30,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 6,
    minRange: 1,
    damage: 72,
    aoe: 0,
    vision: 4,
    chassis: 'uav_crew',
    controlLink: 'fiber_optic',
    fiberOptic: true,
    ewImmune: true,
    signature: Object.freeze({ thermal: 2, radioEmit: 0, stealth: 7 }),
    ammo: 1,
    battery: 3,
    warhead: 'top_attack',
    spriteType: 'fpv_fiber',
    armor: 0,
    abilities: ['drone', 'anti_armor', 'ew_immune'],
    counters: Object.freeze({ strongAgainst: ['ew', 'tnk', 'apc', 'rer_station', 'supply_truck', 'hq_bunker'], weakAgainst: ['inf', 'mor', 'ass'] }),
    nameKey: 'unit.fpv_fiber.name',
    descKey: 'unit.fpv_fiber.desc'
  }),
  rec: Object.freeze({
    id: 'rec',
    faction: 'both',
    category: 'recon',
    cost: 2,
    hp: 30,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 0,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 5,
    reconRadius: 4,
    chassis: 'uav_crew',
    controlLink: 'radio',
    signature: Object.freeze({ thermal: 2, radioEmit: 7, stealth: 5 }),
    ammo: null,
    battery: 5,
    warhead: 'recon',
    spriteType: 'rec',
    armor: 0,
    hasThermal: true,
    abilities: ['recon_drone', 'spotter'],
    counters: Object.freeze({ strongAgainst: ['for', 'atg', 'supply_truck'], weakAgainst: ['ew', 'rer_station', 'tec'] }),
    nameKey: 'unit.rec.name',
    descKey: 'unit.rec.desc'
  }),
  bmb: Object.freeze({
    id: 'bmb',
    faction: 'both',
    category: 'drone',
    cost: 2,
    hp: 35,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 5,
    minRange: 1,
    damage: 54,
    aoe: 0,
    vision: 4,
    chassis: 'uav_crew',
    controlLink: 'radio',
    signature: Object.freeze({ thermal: 3, radioEmit: 7, stealth: 4 }),
    ammo: 3,
    battery: 4,
    warhead: 'top_attack',
    spriteType: 'bmb',
    armor: 0,
    hasThermal: true,
    isNightBomber: true,
    abilities: ['drone', 'ignore_cover', 'night_bomber'],
    counters: Object.freeze({ strongAgainst: ['inf', 'ass', 'atg', 'for'], weakAgainst: ['ew', 'rer_station'] }),
    nameKey: 'unit.bmb.name',
    descKey: 'unit.bmb.desc'
  }),
  ew: Object.freeze({
    id: 'ew',
    faction: 'both',
    category: 'support',
    cost: 3,
    hp: 55,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 0,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 3,
    ewRadius: 4,
    chassis: 'tracked',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 6, radioEmit: 10, stealth: 1 }),
    ammo: null,
    battery: 4,
    warhead: 'emp_jam',
    spriteType: 'ew',
    armor: 0,
    abilities: ['jam_drones'],
    counters: Object.freeze({ strongAgainst: ['fpv', 'rec', 'bmb', 'hel'], weakAgainst: ['fpv_fiber', 'rer_station', 'crm', 'bal', 'aid'] }),
    nameKey: 'unit.ew.name',
    descKey: 'unit.ew.desc'
  }),
  rer_station: Object.freeze({
    id: 'rer_station',
    faction: 'both',
    category: 'recon',
    cost: 3,
    hp: 45,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 0,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 4,
    rerRadius: 9,
    chassis: 'wheeled',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 4, radioEmit: 1, stealth: 4 }),
    ammo: null,
    battery: null,
    warhead: 'recon',
    spriteType: 'rer_station',
    armor: 0,
    abilities: ['sigint_scan', 'spotter'],
    counters: Object.freeze({ strongAgainst: ['ew', 'fpv', 'rec', 'bmb', 'sat'], weakAgainst: ['fpv_fiber', 'mor', 'tec'] }),
    nameKey: 'unit.rer_station.name',
    descKey: 'unit.rer_station.desc'
  }),
  supply_truck: Object.freeze({
    id: 'supply_truck',
    faction: 'both',
    category: 'support',
    cost: 2,
    hp: 70,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 0,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 3,
    supplyRadius: 2,
    resupplyCharges: 6,
    supplyPool: 6,
    chassis: 'wheeled',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 6, radioEmit: 2, stealth: 2 }),
    ammo: null,
    battery: null,
    warhead: 'recon',
    spriteType: 'supply_truck',
    armor: 0,
    abilities: ['resupply', 'supply_node'],
    counters: Object.freeze({ strongAgainst: [], weakAgainst: ['fpv', 'fpv_fiber', 'atg', 'tec', 'hel'] }),
    nameKey: 'unit.supply_truck.name',
    descKey: 'unit.supply_truck.desc'
  }),
  eng: Object.freeze({
    id: 'eng',
    faction: 'both',
    category: 'infantry',
    cost: 3,
    hp: 65,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 2,
    minRange: 1,
    damage: 18,
    aoe: 0,
    vision: 4,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 2, radioEmit: 1, stealth: 6 }),
    ammo: 4,
    battery: null,
    warhead: 'small_arms',
    spriteType: 'eng',
    armor: 0,
    abilities: ['build_bunker', 'build_trench', 'lay_mine', 'clear_mine'],
    counters: Object.freeze({ strongAgainst: ['tnk', 'apc', 'supply_truck'], weakAgainst: ['mor', 'bmb', 'ass'] }),
    nameKey: 'unit.eng.name',
    descKey: 'unit.eng.desc'
  }),
  apc: Object.freeze({
    id: 'apc',
    faction: 'both',
    category: 'armor',
    cost: 5,
    hp: 155,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 4,
    minRange: 1,
    damage: 38,
    aoe: 0,
    vision: 4,
    chassis: 'wheeled',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 8, radioEmit: 3, stealth: 2 }),
    ammo: 6,
    battery: null,
    warhead: 'kinetic',
    spriteType: 'apc',
    armor: 1,
    hasThermal: true,
    abilities: ['armored', 'suppressing_fire'],
    counters: Object.freeze({ strongAgainst: ['inf', 'ass', 'tec', 'par'], weakAgainst: ['atg', 'fpv', 'fpv_fiber', 'eng'] }),
    nameKey: 'unit.apc.name',
    descKey: 'unit.apc.desc'
  }),
  tec: Object.freeze({
    id: 'tec',
    faction: 'both',
    category: 'armor',
    cost: 3,
    hp: 75,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 4,
    minRange: 1,
    damage: 26,
    aoe: 0,
    vision: 5,
    chassis: 'wheeled',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 6, radioEmit: 2, stealth: 3 }),
    ammo: 6,
    battery: null,
    warhead: 'small_arms',
    spriteType: 'tec',
    armor: 0,
    abilities: ['fast_flank', 'aa_light'],
    counters: Object.freeze({ strongAgainst: ['rec', 'rer_station', 'supply_truck', 'par', 'hel'], weakAgainst: ['apc', 'tnk', 'atg'] }),
    nameKey: 'unit.tec.name',
    descKey: 'unit.tec.desc'
  }),
  tnk: Object.freeze({
    id: 'tnk',
    faction: 'both',
    category: 'armor',
    cost: 8,
    hp: 100,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 5,
    minRange: 1,
    damage: 74,
    aoe: 0,
    vision: 4,
    chassis: 'tracked',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 10, radioEmit: 4, stealth: 1 }),
    ammo: 5,
    battery: null,
    warhead: 'kinetic',
    spriteType: 'tnk',
    armor: 2,
    hasThermal: true,
    abilities: ['armored', 'destroy_cover'],
    counters: Object.freeze({ strongAgainst: ['apc', 'for', 'inf', 'ass', 'tec'], weakAgainst: ['fpv', 'fpv_fiber', 'atg', 'eng', 'usv'] }),
    nameKey: 'unit.tnk.name',
    descKey: 'unit.tnk.desc'
  }),
  crm: Object.freeze({
    id: 'crm',
    faction: 'blue',
    category: 'strike',
    cost: 4,
    hp: 15,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 99,
    minRange: 1,
    damage: 125,
    aoe: 0,
    vision: 2,
    chassis: 'air_high',
    controlLink: 'satellite',
    signature: Object.freeze({ thermal: 9, radioEmit: 3, stealth: 3 }),
    ammo: 1,
    battery: 1,
    warhead: 'top_attack',
    spriteType: 'crm',
    armor: 0,
    oneShot: true,
    abilities: ['one_shot', 'ignore_cover', 'ew_immune'],
    counters: Object.freeze({ strongAgainst: ['ew', 'tnk', 'mrl', 'for', 'bunker'], weakAgainst: [] }),
    nameKey: 'unit.crm.name',
    descKey: 'unit.crm.desc'
  }),
  for: Object.freeze({
    id: 'for',
    faction: 'both',
    category: 'fortification',
    cost: 2,
    hp: 110,
    ap: 0,
    maxMoveAp: 0,
    maxCombatAp: 0,
    range: 0,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 2,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 1, radioEmit: 0, stealth: 5 }),
    ammo: null,
    battery: null,
    warhead: 'recon',
    spriteType: 'for',
    armor: 1,
    staticObj: true,
    abilities: ['stationary', 'deploy_bunker'],
    counters: Object.freeze({ strongAgainst: ['mor', 'inf'], weakAgainst: ['ass', 'bal', 'crm', 'sbm'] }),
    nameKey: 'unit.for.name',
    descKey: 'unit.for.desc'
  }),
  hq_bunker: Object.freeze({
    id: 'hq_bunker',
    faction: 'both',
    category: 'fortification',
    cost: 0,
    hp: 450,
    ap: 0,
    maxMoveAp: 0,
    maxCombatAp: 0,
    range: 0,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 4,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 7, radioEmit: 9, stealth: 2 }),
    ammo: null,
    battery: null,
    warhead: 'recon',
    spriteType: 'hq_bunker',
    armor: 2,
    staticObj: true,
    isHq: true,
    abilities: ['stationary', 'hq_command', 'supply_node'],
    counters: Object.freeze({ strongAgainst: ['inf'], weakAgainst: ['crm', 'bal', 'sbm', 'fpv', 'fpv_fiber', 'mrl', 'mor', 'ass'] }),
    nameKey: 'unit.hq_bunker.name',
    descKey: 'unit.hq_bunker.desc'
  }),
  sat: Object.freeze({
    id: 'sat',
    faction: 'blue',
    category: 'recon',
    cost: 5,
    hp: 15,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 99,
    minRange: 0,
    damage: 0,
    aoe: 0,
    vision: 8,
    reconRadius: 6,
    chassis: 'air_high',
    controlLink: 'satellite',
    signature: Object.freeze({ thermal: 0, radioEmit: 5, stealth: 8 }),
    ammo: 1,
    battery: 1,
    warhead: 'recon',
    spriteType: 'sat',
    armor: 0,
    hasThermal: true,
    oneShot: true,
    abilities: ['global_recon', 'one_shot', 'ew_immune'],
    counters: Object.freeze({ strongAgainst: ['ew', 'mor', 'mrl', 'tnk'], weakAgainst: ['rer_station'] }),
    nameKey: 'unit.sat.name',
    descKey: 'unit.sat.desc'
  }),
  bal: Object.freeze({
    id: 'bal',
    faction: 'red',
    category: 'strike',
    cost: 7,
    hp: 15,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 99,
    minRange: 3,
    damage: 155,
    aoe: 2,
    vision: 2,
    chassis: 'air_high',
    controlLink: 'autonomous',
    signature: Object.freeze({ thermal: 10, radioEmit: 2, stealth: 1 }),
    ammo: 1,
    battery: 1,
    warhead: 'he_area',
    spriteType: 'bal',
    armor: 0,
    oneShot: true,
    abilities: ['one_shot', 'aoe', 'ew_immune', 'destroy_cover'],
    counters: Object.freeze({ strongAgainst: ['for', 'ew', 'tnk', 'apc', 'inf'], weakAgainst: [] }),
    nameKey: 'unit.bal.name',
    descKey: 'unit.bal.desc'
  }),
  mrl: Object.freeze({
    id: 'mrl',
    faction: 'red',
    category: 'artillery',
    cost: 5,
    hp: 85,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 8,
    minRange: 3,
    damage: 38,
    aoe: 2,
    initialDeployCooldown: 2,
    vision: 3,
    chassis: 'wheeled',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 9, radioEmit: 3, stealth: 1 }),
    ammo: 4,
    battery: null,
    warhead: 'he_area',
    spriteType: 'mrl',
    armor: 0,
    abilities: ['indirect', 'aoe', 'destroy_cover'],
    counters: Object.freeze({ strongAgainst: ['inf', 'for', 'atg', 'eng'], weakAgainst: ['fpv', 'fpv_fiber', 'crm'] }),
    nameKey: 'unit.mrl.name',
    descKey: 'unit.mrl.desc'
  }),
  hel: Object.freeze({
    id: 'hel',
    faction: 'red',
    category: 'air',
    cost: 6,
    hp: 125,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 5,
    minRange: 1,
    damage: 55,
    aoe: 0,
    vision: 6,
    chassis: 'air_low',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 9, radioEmit: 5, stealth: 2 }),
    ammo: 4,
    battery: null,
    warhead: 'kinetic',
    spriteType: 'hel',
    armor: 1,
    hasThermal: true,
    abilities: ['flying', 'anti_armor', 'fast_flank'],
    counters: Object.freeze({ strongAgainst: ['tnk', 'apc', 'supply_truck', 'usv'], weakAgainst: ['ew', 'tec', 'atg'] }),
    nameKey: 'unit.hel.name',
    descKey: 'unit.hel.desc'
  }),
  par: Object.freeze({
    id: 'par',
    faction: 'both',
    category: 'infantry',
    cost: 4,
    hp: 70,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 3,
    minRange: 1,
    damage: 28,
    aoe: 0,
    vision: 5,
    chassis: 'foot',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 2, radioEmit: 2, stealth: 6 }),
    ammo: 5,
    battery: null,
    warhead: 'small_arms',
    spriteType: 'par',
    armor: 0,
    abilities: ['paradrop'],
    counters: Object.freeze({ strongAgainst: ['mor', 'mrl', 'supply_truck', 'rer_station'], weakAgainst: ['apc', 'tnk', 'tec'] }),
    nameKey: 'unit.par.name',
    descKey: 'unit.par.desc'
  }),
  sbm: Object.freeze({
    id: 'sbm',
    faction: 'red',
    category: 'strike',
    cost: 8,
    hp: 20,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 99,
    minRange: 2,
    damage: 105,
    aoe: 3,
    vision: 4,
    chassis: 'air_high',
    controlLink: 'crew',
    signature: Object.freeze({ thermal: 10, radioEmit: 6, stealth: 1 }),
    ammo: 1,
    battery: 1,
    warhead: 'he_area',
    spriteType: 'sbm',
    armor: 0,
    oneShot: true,
    abilities: ['one_shot', 'aoe', 'destroy_cover', 'carpet_bomb'],
    counters: Object.freeze({ strongAgainst: ['for', 'inf', 'apc', 'tnk'], weakAgainst: [] }),
    nameKey: 'unit.sbm.name',
    descKey: 'unit.sbm.desc'
  }),
  aid: Object.freeze({
    id: 'aid',
    faction: 'blue',
    category: 'drone',
    cost: 4,
    hp: 40,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 6,
    minRange: 1,
    damage: 62,
    aoe: 0,
    vision: 4,
    chassis: 'uav_crew',
    controlLink: 'autonomous',
    signature: Object.freeze({ thermal: 3, radioEmit: 1, stealth: 6 }),
    ammo: 3,
    battery: 4,
    warhead: 'top_attack',
    spriteType: 'aid',
    armor: 0,
    hasThermal: true,
    abilities: ['drone', 'anti_armor', 'adv_ew_only'],
    counters: Object.freeze({ strongAgainst: ['ew', 'tnk', 'apc', 'mrl'], weakAgainst: ['inf', 'tec'] }),
    nameKey: 'unit.aid.name',
    descKey: 'unit.aid.desc'
  }),
  usv: Object.freeze({
    id: 'usv',
    faction: 'blue',
    category: 'naval',
    cost: 3,
    hp: 50,
    ap: 5,
    maxMoveAp: 3,
    maxCombatAp: 2,
    range: 4,
    minRange: 1,
    damage: 95,
    aoe: 0,
    vision: 5,
    chassis: 'naval',
    controlLink: 'satellite',
    signature: Object.freeze({ thermal: 5, radioEmit: 4, stealth: 5 }),
    ammo: 1,
    battery: 3,
    warhead: 'top_attack',
    spriteType: 'usv',
    armor: 0,
    oneShot: true,
    abilities: ['drone', 'one_shot', 'anti_armor', 'naval_only', 'destroy_bridge'],
    counters: Object.freeze({ strongAgainst: ['tnk', 'apc', 'for', 'bridge'], weakAgainst: ['hel', 'atg', 'tec'] }),
    nameKey: 'unit.usv.name',
    descKey: 'unit.usv.desc'
  })
});

export const UNIT_LIST = Object.freeze(Object.values(UNIT_TYPES));

export function getUnitType(typeId) {
  return UNIT_TYPES[typeId] || null;
}

export function getWeaponApCost() {
  return GAME_CONSTANTS.ATTACK_AP_COST;
}

export function getAvailableMoveAp(unit) {
  return Math.max(0, (unit?.maxMoveAp ?? getUnitType(unit?.typeId)?.maxMoveAp ?? 0) - (unit?.moveApSpent ?? 0));
}

export function getAvailableCombatAp(unit) {
  return Math.max(0, (unit?.maxCombatAp ?? getUnitType(unit?.typeId)?.maxCombatAp ?? 0) - (unit?.combatApSpent ?? 0));
}

export const getUtilityAp = getAvailableCombatAp;

// Only the two spent counters are authoritative. Keep legacy totals for replays and saves.
export function syncAp(unit) {
  unit.moveApSpent = Math.min(unit.maxMoveAp, Math.max(0, Math.round(unit.moveApSpent * 100) / 100));
  unit.combatApSpent = Math.min(unit.maxCombatAp, Math.max(0, unit.combatApSpent));
  unit.moveApSpentThisTurn = unit.moveApSpent;
  unit.maxAp = unit.maxMoveAp + unit.maxCombatAp;
  unit.ap = getAvailableMoveAp(unit) + getAvailableCombatAp(unit);
}

export function resetAp(unit, migrate = false) {
  const def = getUnitType(unit.typeId);
  const walked = unit.moveApSpent ?? unit.moveApSpentThisTurn ?? 0;
  const oldCost = Math.max(0, (unit.maxAp ?? 5) - (unit.ap ?? 0) - walked);
  const closed = migrate && unit.combatApSpent == null &&
    (unit.critWounded || !unit.alive || (unit.ap === 0 && !unit.attacked && !walked));
  unit.maxMoveAp = def?.maxMoveAp ?? 0;
  unit.maxCombatAp = def?.maxCombatAp ?? 0;
  unit.moveApSpent = closed ? unit.maxMoveAp : migrate ? walked : 0;
  unit.combatApSpent = closed ? unit.maxCombatAp : migrate
    ? unit.combatApSpent ?? (unit.attacked || unit.attackedThisTurn ? 2 : Math.ceil(oldCost))
    : 0;
  syncAp(unit);
}

export function spendCombatAp(unit, cost) {
  unit.combatApSpent += cost;
  syncAp(unit);
}

export function finishActivation(unit) {
  unit.moveApSpent = unit.maxMoveAp;
  unit.combatApSpent = unit.maxCombatAp;
  syncAp(unit);
}

export const HQ_SUPPORT = Object.freeze({
  hq_satellite: Object.freeze({
    id: 'hq_satellite',
    nameKey: 'hq.hq_satellite.name',
    descKey: 'hq.hq_satellite.desc',
    phase: 0,
    cooldown: 2,
    initialCooldown: 0,
    initialCharges: 4,
    radius: 32,
    fullSector: true,
    damage: 0,
    warhead: 'recon',
    actionMode: 'hq_satellite',
    revealsFog: true,
    spotsEnemies: true
  }),
  hq_artillery: Object.freeze({
    id: 'hq_artillery',
    nameKey: 'hq.hq_artillery.name',
    descKey: 'hq.hq_artillery.desc',
    phase: 1,
    cooldown: 4,
    initialCooldown: 2,
    initialCharges: 2,
    radius: 1,
    damage: 24,
    terrainDamage: 160,
    warhead: 'he_area',
    actionMode: 'hq_artillery',
    destroysCover: true,
    createsCraters: true,
    requiresSpotter: true
  }),
  hq_missile: Object.freeze({
    id: 'hq_missile',
    nameKey: 'hq.hq_missile.name',
    descKey: 'hq.hq_missile.desc',
    phase: 1,
    cooldown: 4,
    initialCooldown: 3,
    initialCharges: 1,
    radius: 0,
    damage: 88,
    warhead: 'top_attack',
    actionMode: 'hq_missile',
    ignoresCover: true
  }),
  hq_resupply: Object.freeze({
    id: 'hq_resupply',
    nameKey: 'hq.hq_resupply.name',
    descKey: 'hq.hq_resupply.desc',
    phase: 2,
    cooldown: 2,
    initialCooldown: 0,
    initialCharges: 99,
    unlimited: true,
    range: 28,
    radius: 0,
    damage: 0,
    warhead: 'recon',
    actionMode: 'hq_resupply',
    targetsAllies: true
  })
});

export const BAKHMUT_PLAYER_ROSTER = Object.freeze([
  Object.freeze({ id: 'ass', n: 3 }),
  Object.freeze({ id: 'inf', n: 2 }),
  Object.freeze({ id: 'tnk', n: 2 }),
  Object.freeze({ id: 'apc', n: 1 }),
  Object.freeze({ id: 'mor', n: 2 }),
  Object.freeze({ id: 'fpv', n: 1 }),
  Object.freeze({ id: 'fpv_fiber', n: 1 }),
  Object.freeze({ id: 'ew', n: 1 })
]);

export const BAKHMUT_AMMO_PROFILE = Object.freeze({
  ass: Object.freeze({ ammo: null, grenadeAmmo: 2, rpgAmmo: 2 }),
  inf: Object.freeze({ ammo: null, grenadeAmmo: 2, rpgAmmo: null }),
  mor: Object.freeze({ ammo: 3 }),
  tnk: Object.freeze({ ammo: 3 }),
  apc: Object.freeze({ ammo: 3 }),
  fpv: Object.freeze({ ammo: 1 }),
  fpv_fiber: Object.freeze({ ammo: 1 })
});

export const BAKHMUT_TACTICAL_V2 = Object.freeze({
  TURN_LIMIT: 12,
  FRONT_ARMOR_MULT: 0.70,
  FLANK_ARMOR_MULT: 1.50,
  REAR_ARMOR_MULT: 1.50,
  RIFLE_VS_TANK_FRONT_MAX_DMG: 1,
  RIFLE_VS_TANK_SIDE_MAX_DMG: 3,
  TANK_VS_TANK_BASE_DMG: 48,
  TANK_VS_TANK_FRONT_DMG: 44,
  FPV_VS_TANK_BASE_DMG: 46,
  FPV_VS_TANK_FRONT_DMG: 44,
  FPV_FIBER_VS_TANK_BASE_DMG: 50,
  FPV_FIBER_VS_TANK_FRONT_DMG: 48,
  RPG_VS_TANK_BASE_DMG: 48,
  RPG_VS_TANK_FRONT_DMG: 36,
  ATG_VS_TANK_BASE_DMG: 52,
  ATG_VS_TANK_FRONT_DMG: 46,
  APC_VS_TANK_FRONT_MAX_DMG: 8,
  APC_VS_INF_OPEN_MULT: 1.38,
  APC_VS_INF_LIGHT_COVER_MULT: 1.18,
  APC_VS_INF_HEAVY_COVER_MULT: 0.58,
  APC_VS_TANK_FRONT_MULT: 0.14,
  APC_SUPPRESS_AP_PENALTY: 2,
  TANK_VS_ARMOR_MULT: 1.20,
  TANK_VS_FORT_MULT: 1.25,
  RPG_AMBUSH_ARMOR_HP_FRAC: 0.45,
  RPG_AMBUSH_MAX_RANGE: 3,
  MORTAR_TELEGRAPH_RADIUS: 1,
  ZEROED_IN_MIN_TURNS: 2,
  ZEROED_IN_SCORE_BONUS: 380
});

export function isBakhmutTacticalV2(state) {
  return Boolean(state && state.scenarioId === 'bakhmut');
}

export const BAKHMUT_FLANK_CORRIDORS = Object.freeze([0, 6, 10, 14]);

export const BAKHMUT_ENEMY_ARMOR_PROFILES = Object.freeze({
  easy: Object.freeze({
    tier: 'easy',
    armor: Object.freeze([
      Object.freeze({ id: 'apc', n: 1 }),
      Object.freeze({ id: 'tec', n: 1 })
    ]),
    minAssault: 2,
    minInfantry: 3,
    minAtgm: 0,
    allowMlrs: false,
    reserveVehicles: Object.freeze(['apc'])
  }),
  medium: Object.freeze({
    tier: 'medium',
    armor: Object.freeze([
      Object.freeze({ id: 'tnk', n: 1 }),
      Object.freeze({ id: 'apc', n: 1 })
    ]),
    minAssault: 2,
    minInfantry: 2,
    minAtgm: 1,
    allowMlrs: true,
    reserveVehicles: Object.freeze(['apc', 'tnk'])
  }),
  hard: Object.freeze({
    tier: 'hard',
    armor: Object.freeze([
      Object.freeze({ id: 'tnk', n: 2 }),
      Object.freeze({ id: 'apc', n: 1 })
    ]),
    minAssault: 3,
    minInfantry: 2,
    minAtgm: 1,
    allowMlrs: true,
    reserveVehicles: Object.freeze(['tnk'])
  })
});

export function resolveEnemyDifficultyTier(input = null) {
  if (!input || typeof input !== 'object') return 'easy';
  if (input.enemyArmorTier === 'easy' || input.enemyArmorTier === 'medium' || input.enemyArmorTier === 'hard') {
    return input.enemyArmorTier;
  }
  const hasExplicitOp = Boolean(input._hasExplicitOpDiff);
  const opId = input.operationDifficulty;
  if (opId === 'minority') return 'hard';
  if (opId === 'parity') return 'medium';
  if (hasExplicitOp && opId === 'advantage') return 'easy';
  const aiId = input.aiDifficulty || input.difficulty;
  if (aiId === 'hard') return 'hard';
  if (aiId === 'medium') return 'medium';
  if (aiId === 'easy') return 'easy';
  if (input.combatDifficulty === 'hardcore') return 'hard';
  if (input.combatDifficulty === 'veteran') return 'medium';
  return 'easy';
}

export const OPERATION_DIFFICULTY_IDS = Object.freeze(['advantage', 'parity', 'minority']);

export const OPERATION_DIFFICULTIES = Object.freeze({
  advantage: Object.freeze({
    id: 'advantage',
    nameKey: 'opdiff.advantage.name',
    shortKey: 'opdiff.advantage.short',
    descKey: 'opdiff.advantage.desc',
    summaryKey: 'opdiff.advantage.summary',
    aiDifficulty: 'medium',
    hqSupplyBudget: 150,
    playerSupplyPool: 6,
    playerAmmoDelta: 0,
    playerSmokeDelta: 0,
    playerRosterRemove: Object.freeze([]),
    enemyRosterAddGlobal: Object.freeze([]),
    enemyRosterAddByPreset: Object.freeze({}),
    reserveLossRatio: 0.45,
    reserveExtraUnits: Object.freeze([]),
    reserveExtraUnitsByPreset: Object.freeze({
      crossfire_atgm: Object.freeze(['ass']),
      ew_fortress: Object.freeze(['atg']),
      roaming_arty: Object.freeze([]),
      elastic_defense: Object.freeze([])
    }),
    reserveTankBonus: 0.15
  }),
  parity: Object.freeze({
    id: 'parity',
    nameKey: 'opdiff.parity.name',
    shortKey: 'opdiff.parity.short',
    descKey: 'opdiff.parity.desc',
    summaryKey: 'opdiff.parity.summary',
    aiDifficulty: 'hard',
    hqSupplyBudget: 100,
    playerSupplyPool: 5,
    playerAmmoDelta: -1,
    playerSmokeDelta: 0,
    playerRosterRemove: Object.freeze([Object.freeze({ id: 'apc', n: 1 })]),
    enemyRosterAddGlobal: Object.freeze([]),
    enemyRosterAddByPreset: Object.freeze({
      crossfire_atgm: Object.freeze([Object.freeze({ id: 'atg', n: 1 }), Object.freeze({ id: 'apc', n: 1 })]),
      ew_fortress: Object.freeze([Object.freeze({ id: 'atg', n: 1 })]),
      roaming_arty: Object.freeze([Object.freeze({ id: 'apc', n: 1 })]),
      elastic_defense: Object.freeze([Object.freeze({ id: 'atg', n: 1 })])
    }),
    reserveLossRatio: 0.36,
    reserveExtraUnits: Object.freeze([]),
    reserveExtraUnitsByPreset: Object.freeze({}),
    reserveTankBonus: 0.40
  }),
  minority: Object.freeze({
    id: 'minority',
    nameKey: 'opdiff.minority.name',
    shortKey: 'opdiff.minority.short',
    descKey: 'opdiff.minority.desc',
    summaryKey: 'opdiff.minority.summary',
    aiDifficulty: 'hard',
    hqSupplyBudget: 90,
    playerSupplyPool: 4,
    playerAmmoDelta: -1,
    playerSmokeDelta: 0,
    playerRosterRemove: Object.freeze([Object.freeze({ id: 'tnk', n: 1 })]),
    enemyRosterAddGlobal: Object.freeze([]),
    enemyRosterAddByPreset: Object.freeze({
      crossfire_atgm: Object.freeze([Object.freeze({ id: 'tnk', n: 1 })]),
      ew_fortress: Object.freeze([Object.freeze({ id: 'atg', n: 1 })]),
      roaming_arty: Object.freeze([Object.freeze({ id: 'atg', n: 1 })]),
      elastic_defense: Object.freeze([Object.freeze({ id: 'apc', n: 1 })])
    }),
    reserveLossRatio: 0.30,
    reserveExtraUnits: Object.freeze([]),
    reserveExtraUnitsByPreset: Object.freeze({
      elastic_defense: Object.freeze(['atg'])
    }),
    reserveTankBonus: 0.40
  })
});

export function getOperationDifficulty(id) {
  return OPERATION_DIFFICULTIES[id] || OPERATION_DIFFICULTIES.advantage;
}

export const COMBAT_DIFFICULTY_IDS = Object.freeze(['standard', 'veteran', 'hardcore']);

export const COMBAT_DIFFICULTIES = Object.freeze({
  standard: Object.freeze({
    id: 'standard',
    nameKey: 'cdiff.standard.name',
    shortKey: 'cdiff.standard.short',
    descKey: 'cdiff.standard.desc',
    aiAggression: 1.0,
    finisherBonusMult: 1.0,
    focusFireOverride: false,
    hqCooldownDelta: 0,
    hqExtraCharges: 0,
    enemyEwRadiusBonus: 0,
    antiClumpMinUnits: 2,
    antiClumpWeight: 1.0,
    antiClumpArtilleryBonus: 180,
    antiClumpFpvBonus: 90,
    antiClumpHqBonus: 130,
    smokeCounterThreshold: 0.35,
    ewClusterPriority: 1.0,
    hqMissileThreshold: 100,
    hqMaxActionsPerTurn: 1
  }),
  veteran: Object.freeze({
    id: 'veteran',
    nameKey: 'cdiff.veteran.name',
    shortKey: 'cdiff.veteran.short',
    descKey: 'cdiff.veteran.desc',
    aiAggression: 1.28,
    finisherBonusMult: 1.65,
    focusFireOverride: true,
    hqCooldownDelta: -1,
    hqExtraCharges: 1,
    enemyEwRadiusBonus: 0,
    antiClumpMinUnits: 2,
    antiClumpWeight: 1.75,
    antiClumpArtilleryBonus: 340,
    antiClumpFpvBonus: 175,
    antiClumpHqBonus: 260,
    smokeCounterThreshold: 0.58,
    ewClusterPriority: 1.6,
    hqMissileThreshold: 78,
    hqMaxActionsPerTurn: 1
  }),
  hardcore: Object.freeze({
    id: 'hardcore',
    nameKey: 'cdiff.hardcore.name',
    shortKey: 'cdiff.hardcore.short',
    descKey: 'cdiff.hardcore.desc',
    aiAggression: 1.55,
    finisherBonusMult: 2.35,
    focusFireOverride: true,
    hqCooldownDelta: -2,
    hqExtraCharges: 2,
    enemyEwRadiusBonus: 1,
    antiClumpMinUnits: 2,
    antiClumpWeight: 2.5,
    antiClumpArtilleryBonus: 540,
    antiClumpFpvBonus: 270,
    antiClumpHqBonus: 400,
    smokeCounterThreshold: 0.80,
    ewClusterPriority: 2.3,
    hqMissileThreshold: 55,
    hqMaxActionsPerTurn: 2
  })
});

export function getCombatDifficulty(id) {
  return COMBAT_DIFFICULTIES[id] || COMBAT_DIFFICULTIES.standard;
}

export const SECONDARY_OBJECTIVE_IDS = Object.freeze(['no_losses', 'blitzkrieg', 'clean_sweep']);

export const SECONDARY_OBJECTIVES = Object.freeze({
  no_losses: Object.freeze({
    id: 'no_losses',
    nameKey: 'secobj.no_losses.name',
    shortKey: 'secobj.no_losses.short',
    descKey: 'secobj.no_losses.desc'
  }),
  blitzkrieg: Object.freeze({
    id: 'blitzkrieg',
    nameKey: 'secobj.blitzkrieg.name',
    shortKey: 'secobj.blitzkrieg.short',
    descKey: 'secobj.blitzkrieg.desc',
    defaultTurnLimit: 10,
    turnLimitsByScenario: Object.freeze({
      bakhmut: 10,
      free_battle: 10,
      avdiivka: 12,
      dnipro: 12,
      mariupol: 12,
      trench_defense: 10,
      bridgehead_2026: 12
    })
  }),
  clean_sweep: Object.freeze({
    id: 'clean_sweep',
    nameKey: 'secobj.clean_sweep.name',
    shortKey: 'secobj.clean_sweep.short',
    descKey: 'secobj.clean_sweep.desc',
    priorityTypes: Object.freeze(['mor', 'mrl', 'ew', 'rer_station', 'hq_bunker'])
  })
});

export function getSecondaryObjectiveDef(id) {
  return SECONDARY_OBJECTIVES[id] || SECONDARY_OBJECTIVES.no_losses;
}

export function getDefaultSecondaryObjectiveForScenario(scenarioId) {
  const map = {
    bakhmut: 'no_losses',
    free_battle: 'blitzkrieg',
    avdiivka: 'clean_sweep',
    dnipro: 'blitzkrieg',
    mariupol: 'no_losses',
    trench_defense: 'clean_sweep',
    bridgehead_2026: 'blitzkrieg'
  };
  return map[scenarioId] || 'no_losses';
}

export const PROCEDURAL_DEFENSE_PRESETS = Object.freeze([
  'crossfire_atgm',
  'ew_fortress',
  'roaming_arty',
  'elastic_defense'
]);

export const DEFENSE_PRESETS = Object.freeze({
  etalon: Object.freeze({
    id: 'etalon',
    nameKey: 'preset.etalon.name',
    shortKey: 'preset.etalon.short',
    descKey: 'preset.etalon.desc',
    enemyRoster: null
  }),
  auto: Object.freeze({
    id: 'auto',
    nameKey: 'preset.auto.name',
    shortKey: 'preset.auto.short',
    descKey: 'preset.auto.desc',
    enemyRoster: null
  }),
  crossfire_atgm: Object.freeze({
    id: 'crossfire_atgm',
    nameKey: 'preset.crossfire_atgm.name',
    shortKey: 'preset.crossfire_atgm.short',
    descKey: 'preset.crossfire_atgm.desc',
    enemyRoster: Object.freeze([
      Object.freeze({ id: 'atg', n: 2 }),
      Object.freeze({ id: 'inf', n: 2 }),
      Object.freeze({ id: 'ass', n: 1 }),
      Object.freeze({ id: 'tnk', n: 1 }),
      Object.freeze({ id: 'apc', n: 1 }),
      Object.freeze({ id: 'mor', n: 1 }),
      Object.freeze({ id: 'ew', n: 1 })
    ])
  }),
  ew_fortress: Object.freeze({
    id: 'ew_fortress',
    nameKey: 'preset.ew_fortress.name',
    shortKey: 'preset.ew_fortress.short',
    descKey: 'preset.ew_fortress.desc',
    enemyRoster: Object.freeze([
      Object.freeze({ id: 'ew', n: 1 }),
      Object.freeze({ id: 'tnk', n: 2 }),
      Object.freeze({ id: 'apc', n: 1 }),
      Object.freeze({ id: 'inf', n: 2 }),
      Object.freeze({ id: 'ass', n: 1 }),
      Object.freeze({ id: 'mor', n: 1 }),
      Object.freeze({ id: 'fpv_fiber', n: 1 }),
      Object.freeze({ id: 'mrl', n: 1 })
    ])
  }),
  roaming_arty: Object.freeze({
    id: 'roaming_arty',
    nameKey: 'preset.roaming_arty.name',
    shortKey: 'preset.roaming_arty.short',
    descKey: 'preset.roaming_arty.desc',
    enemyRoster: Object.freeze([
      Object.freeze({ id: 'mor', n: 2 }),
      Object.freeze({ id: 'mrl', n: 1 }),
      Object.freeze({ id: 'atg', n: 1 }),
      Object.freeze({ id: 'inf', n: 2 }),
      Object.freeze({ id: 'ass', n: 1 }),
      Object.freeze({ id: 'tnk', n: 1 }),
      Object.freeze({ id: 'apc', n: 1 }),
      Object.freeze({ id: 'ew', n: 1 })
    ])
  }),
  elastic_defense: Object.freeze({
    id: 'elastic_defense',
    nameKey: 'preset.elastic_defense.name',
    shortKey: 'preset.elastic_defense.short',
    descKey: 'preset.elastic_defense.desc',
    enemyRoster: Object.freeze([
      Object.freeze({ id: 'ass', n: 3 }),
      Object.freeze({ id: 'inf', n: 2 }),
      Object.freeze({ id: 'atg', n: 1 }),
      Object.freeze({ id: 'tnk', n: 1 }),
      Object.freeze({ id: 'apc', n: 1 }),
      Object.freeze({ id: 'mor', n: 1 }),
      Object.freeze({ id: 'ew', n: 1 })
    ])
  })
});

export const FIELD_BENCH_PLAYER_ROSTER = Object.freeze([
  Object.freeze({ id: 'tnk', n: 2 }),
  Object.freeze({ id: 'apc', n: 2 }),
  Object.freeze({ id: 'ass', n: 2 }),
  Object.freeze({ id: 'inf', n: 2 }),
  Object.freeze({ id: 'mor', n: 2 }),
  Object.freeze({ id: 'fpv', n: 1 }),
  Object.freeze({ id: 'fpv_fiber', n: 2 }),
  Object.freeze({ id: 'supply_truck', n: 1 })
]);

export const FIELD_BENCH_ENEMY_ROSTER = Object.freeze([
  Object.freeze({ id: 'tnk', n: 1 }),
  Object.freeze({ id: 'apc', n: 1 }),
  Object.freeze({ id: 'inf', n: 2 }),
  Object.freeze({ id: 'ass', n: 1 }),
  Object.freeze({ id: 'atg', n: 1 }),
  Object.freeze({ id: 'mor', n: 1 }),
  Object.freeze({ id: 'ew', n: 1 }),
  Object.freeze({ id: 'fpv', n: 1 })
]);

export function getScenarioDefaultRoster(scenarioId, { useFieldBenchDefaults = false } = {}) {
  if (scenarioId === 'bakhmut') {
    return {
      player: BAKHMUT_PLAYER_ROSTER.map((it) => ({ ...it })),
      enemy: null
    };
  }
  if (scenarioId === 'free_battle' && useFieldBenchDefaults) {
    return {
      player: FIELD_BENCH_PLAYER_ROSTER.map((it) => ({ ...it })),
      enemy: FIELD_BENCH_ENEMY_ROSTER.map((it) => ({ ...it }))
    };
  }
  return null;
}

export const SCENARIOS = Object.freeze([
  Object.freeze({
    id: 'bridgehead_2026',
    iconTag: 'OP1',
    diff: 'medium',
    width: 22,
    height: 15,
    mapGen: 'bridgehead',
    defaultWeather: 'clear',
    defaultTimeOfDay: 'dawn',
    hasThreeStages: true,
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 34,
    nameKey: 'scenario.bridgehead_2026.name',
    descKey: 'scenario.bridgehead_2026.desc',
    objKey: 'scenario.bridgehead_2026.obj',
    tipsKey: 'scenario.bridgehead_2026.tips',
    lessonKey: 'scenario.bridgehead_2026.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 10, y: 13, radius: 6 }),
      Object.freeze({ team: 'enemy', x: 11, y: 1, radius: 6 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'tnk', n: 1 },
        { id: 'apc', n: 1 },
        { id: 'ass', n: 1 },
        { id: 'inf', n: 2 },
        { id: 'atg', n: 1 },
        { id: 'eng', n: 1 },
        { id: 'rec', n: 1 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'fpv', n: 1 },
        { id: 'mor', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'tnk', n: 1 },
        { id: 'apc', n: 2 },
        { id: 'inf', n: 2 },
        { id: 'atg', n: 1 },
        { id: 'ew', n: 1 },
        { id: 'mor', n: 1 },
        { id: 'fpv', n: 1 },
        { id: 'supply_truck', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'kyiv_highway_2022',
    iconTag: 'HWY',
    diff: 'medium',
    width: 20,
    height: 12,
    mapGen: 'highway_ambush',
    defaultWeather: 'mud_thaw',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 28,
    nameKey: 'scenario.kyiv_highway_2022.name',
    descKey: 'scenario.kyiv_highway_2022.desc',
    objKey: 'scenario.kyiv_highway_2022.obj',
    tipsKey: 'scenario.kyiv_highway_2022.tips',
    lessonKey: 'scenario.kyiv_highway_2022.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 10, y: 10, radius: 5 }),
      Object.freeze({ team: 'enemy', x: 10, y: 1, radius: 5 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'atg', n: 2 },
        { id: 'fpv', n: 2 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'rec', n: 1 },
        { id: 'inf', n: 2 },
        { id: 'mor', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'tnk', n: 2 },
        { id: 'apc', n: 2 },
        { id: 'ew', n: 1 },
        { id: 'inf', n: 2 },
        { id: 'mor', n: 1 },
        { id: 'fpv', n: 1 },
        { id: 'supply_truck', n: 1 },
        { id: 'tec', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'bakhmut',
    iconTag: 'URB',
    diff: 'hard',
    width: 18,
    height: 14,
    mapGen: 'urban',
    defaultWeather: 'clear',
    defaultTimeOfDay: 'day',
    fixedTimeOfDay: 'day',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 30,
    nameKey: 'scenario.bakhmut.name',
    descKey: 'scenario.bakhmut.desc',
    objKey: 'scenario.bakhmut.obj',
    tipsKey: 'scenario.bakhmut.tips',
    lessonKey: 'scenario.bakhmut.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all', maxTurns: 12 }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 9, y: 12, radius: 5 }),
      Object.freeze({ team: 'enemy', x: 9, y: 1, radius: 5 })
    ]),
    presetForces: Object.freeze({
      player: BAKHMUT_PLAYER_ROSTER,
      enemy: Object.freeze([
        { id: 'ass', n: 2 },
        { id: 'inf', n: 2 },
        { id: 'tnk', n: 1 },
        { id: 'apc', n: 1 },
        { id: 'mor', n: 1 },
        { id: 'ew', n: 1 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'inf', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'avdiivka',
    iconTag: 'IND',
    diff: 'medium',
    width: 16,
    height: 12,
    mapGen: 'industrial',
    defaultWeather: 'fog_wind',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 30,
    nameKey: 'scenario.avdiivka.name',
    descKey: 'scenario.avdiivka.desc',
    objKey: 'scenario.avdiivka.obj',
    tipsKey: 'scenario.avdiivka.tips',
    lessonKey: 'scenario.avdiivka.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 8, y: 10, radius: 5 }),
      Object.freeze({ team: 'enemy', x: 8, y: 1, radius: 5 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'inf', n: 2 },
        { id: 'atg', n: 2 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'rec', n: 1 },
        { id: 'rer_station', n: 1 },
        { id: 'eng', n: 2 },
        { id: 'mor', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'tnk', n: 1 },
        { id: 'apc', n: 2 },
        { id: 'inf', n: 2 },
        { id: 'ew', n: 1 },
        { id: 'mrl', n: 1 },
        { id: 'bmb', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'dnipro',
    iconTag: 'RIV',
    diff: 'hard',
    width: 20,
    height: 12,
    mapGen: 'river',
    defaultWeather: 'fog_wind',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 30,
    nameKey: 'scenario.dnipro.name',
    descKey: 'scenario.dnipro.desc',
    objKey: 'scenario.dnipro.obj',
    tipsKey: 'scenario.dnipro.tips',
    lessonKey: 'scenario.dnipro.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 10, y: 10, radius: 5 }),
      Object.freeze({ team: 'enemy', x: 10, y: 1, radius: 5 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'par', n: 2 },
        { id: 'inf', n: 2 },
        { id: 'usv', n: 2 },
        { id: 'rec', n: 1 },
        { id: 'fpv', n: 1 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'atg', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'inf', n: 2 },
        { id: 'apc', n: 1 },
        { id: 'tnk', n: 1 },
        { id: 'ew', n: 1 },
        { id: 'mrl', n: 1 },
        { id: 'atg', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'mariupol',
    iconTag: 'SIE',
    diff: 'hard',
    width: 20,
    height: 14,
    mapGen: 'siege',
    defaultWeather: 'clear',
    playerFaction: 'red',
    aiFaction: 'blue',
    budget: 34,
    nameKey: 'scenario.mariupol.name',
    descKey: 'scenario.mariupol.desc',
    objKey: 'scenario.mariupol.obj',
    tipsKey: 'scenario.mariupol.tips',
    lessonKey: 'scenario.mariupol.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 10, y: 12, radius: 5 }),
      Object.freeze({ team: 'enemy', x: 10, y: 1, radius: 5 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'inf', n: 2 },
        { id: 'ass', n: 2 },
        { id: 'tnk', n: 1 },
        { id: 'mrl', n: 1 },
        { id: 'ew', n: 1 },
        { id: 'hel', n: 1 },
        { id: 'fpv', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'inf', n: 2 },
        { id: 'ass', n: 2 },
        { id: 'atg', n: 2 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'rer_station', n: 1 },
        { id: 'for', n: 2 }
      ])
    })
  }),
  Object.freeze({
    id: 'trench_defense',
    iconTag: 'DEF',
    diff: 'medium',
    width: 18,
    height: 10,
    mapGen: 'defense',
    defaultWeather: 'winter_frost',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 30,
    nameKey: 'scenario.trench_defense.name',
    descKey: 'scenario.trench_defense.desc',
    objKey: 'scenario.trench_defense.obj',
    tipsKey: 'scenario.trench_defense.tips',
    lessonKey: 'scenario.trench_defense.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 8, y: 9, radius: 7 }),
      Object.freeze({ team: 'enemy', x: 8, y: 0, radius: 6 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'inf', n: 3 },
        { id: 'atg', n: 2 },
        { id: 'fpv', n: 2 },
        { id: 'fpv_fiber', n: 1 },
        { id: 'ew', n: 1 },
        { id: 'eng', n: 2 },
        { id: 'mor', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'tnk', n: 2 },
        { id: 'apc', n: 2 },
        { id: 'mrl', n: 1 },
        { id: 'ew', n: 1 },
        { id: 'fpv', n: 1 },
        { id: 'inf', n: 2 },
        { id: 'bmb', n: 1 },
        { id: 'supply_truck', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'free_battle',
    iconTag: 'SKR',
    diff: 'medium',
    width: 16,
    height: 14,
    mapGen: 'random',
    defaultWeather: 'clear',
    defaultTimeOfDay: 'day',
    fixedTimeOfDay: 'day',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 30,
    nameKey: 'scenario.free_battle.name',
    descKey: 'scenario.free_battle.desc',
    objKey: 'scenario.free_battle.obj',
    tipsKey: 'scenario.free_battle.tips',
    lessonKey: 'scenario.free_battle.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 8, y: 12, radius: 5 }),
      Object.freeze({ team: 'enemy', x: 8, y: 1, radius: 5 })
    ]),
    presetForces: null
  })
]);

export const TUTORIAL_SCENARIOS = Object.freeze([
  Object.freeze({
    id: 'tut_1_fpv',
    isTutorial: true,
    lessonIndex: 1,
    noEnemyHq: true,
    iconTag: 'L-1',
    diff: 'easy',
    width: 12,
    height: 10,
    mapGen: 'tutorial_1',
    defaultWeather: 'clear',
    defaultTimeOfDay: 'day',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 14,
    nameKey: 'tutorial.l1.name',
    descKey: 'tutorial.l1.desc',
    objKey: 'tutorial.l1.obj',
    tipsKey: 'tutorial.l1.tips',
    lessonKey: 'tutorial.l1.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 6, y: 8, radius: 6 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'inf', n: 1 },
        { id: 'fpv', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'tnk', n: 1 },
        { id: 'inf', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'tut_2_ew_supply',
    isTutorial: true,
    lessonIndex: 2,
    noEnemyHq: true,
    iconTag: 'L-2',
    diff: 'easy',
    width: 12,
    height: 10,
    mapGen: 'tutorial_2',
    defaultWeather: 'clear',
    defaultTimeOfDay: 'day',
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 16,
    nameKey: 'tutorial.l2.name',
    descKey: 'tutorial.l2.desc',
    objKey: 'tutorial.l2.obj',
    tipsKey: 'tutorial.l2.tips',
    lessonKey: 'tutorial.l2.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 6, y: 8, radius: 6 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'fpv_fiber', n: 1 },
        { id: 'mor', n: 1 },
        { id: 'ass', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'ew', n: 1 },
        { id: 'inf', n: 1 }
      ])
    })
  }),
  Object.freeze({
    id: 'tut_3_night_hq',
    isTutorial: true,
    lessonIndex: 3,
    noEnemyHq: false,
    iconTag: 'L-3',
    diff: 'medium',
    width: 12,
    height: 13,
    mapGen: 'tutorial_3',
    defaultWeather: 'clear',
    defaultTimeOfDay: 'night',
    tutorialMissileTurn: 3,
    playerFaction: 'blue',
    aiFaction: 'red',
    budget: 20,
    nameKey: 'tutorial.l3.name',
    descKey: 'tutorial.l3.desc',
    objKey: 'tutorial.l3.obj',
    tipsKey: 'tutorial.l3.tips',
    lessonKey: 'tutorial.l3.lesson',
    victoryCondition: Object.freeze({ type: 'eliminate_all' }),
    supplyHubs: Object.freeze([
      Object.freeze({ team: 'player', x: 6, y: 11, radius: 6 }),
      Object.freeze({ team: 'enemy', x: 6, y: 1, radius: 5 })
    ]),
    presetForces: Object.freeze({
      player: Object.freeze([
        { id: 'fpv_fiber', n: 1 },
        { id: 'ass', n: 1 },
        { id: 'atg', n: 1 },
        { id: 'supply_truck', n: 1 }
      ]),
      enemy: Object.freeze([
        { id: 'ew', n: 1 },
        { id: 'apc', n: 1 }
      ])
    })
  })
]);

export const TRAINING_GROUND_SCENARIO = Object.freeze({
  id: 'training_ground',
  isTutorial: true,
  isTrainingGround: true,
  lessonIndex: 0,
  noEnemyHq: true,
  iconTag: 'TRG',
  diff: 'easy',
  width: 14,
  height: 11,
  mapGen: 'training_ground',
  defaultWeather: 'clear',
  defaultTimeOfDay: 'dawn',
  playerFaction: 'blue',
  aiFaction: 'red',
  budget: 18,
  nameKey: 'training.ground.name',
  descKey: 'training.ground.desc',
  objKey: 'training.ground.obj',
  tipsKey: 'training.ground.tips',
  lessonKey: 'training.ground.lesson',
  victoryCondition: Object.freeze({ type: 'eliminate_all' }),
  supplyHubs: Object.freeze([
    Object.freeze({ team: 'player', x: 7, y: 9, radius: 7 })
  ]),
  presetForces: Object.freeze({
    player: Object.freeze([
      { id: 'inf', n: 2 },
      { id: 'fpv_fiber', n: 1 },
      { id: 'rec', n: 1 }
    ]),
    enemy: Object.freeze([
      { id: 'tnk', n: 1 }
    ])
  })
});

export const SCENARIO_MAP = Object.freeze(
  Object.fromEntries([...SCENARIOS, ...TUTORIAL_SCENARIOS, TRAINING_GROUND_SCENARIO].map((sc) => [sc.id, sc]))
);

export function getScenarioById(id) {
  return SCENARIO_MAP[id] || null;
}

export const COMMANDER_TRAITS = Object.freeze({
  future_general: Object.freeze({
    id: 'future_general',
    nameKey: 'commander.trait.future_general.name',
    descKey: 'commander.trait.future_general.desc',
    rarity: 'rare',
    weight: 14,
    xpMult: 2.0,
    hqSatelliteBonus: 1
  }),
  uav_ace: Object.freeze({
    id: 'uav_ace',
    nameKey: 'commander.trait.uav_ace.name',
    descKey: 'commander.trait.uav_ace.desc',
    rarity: 'uncommon',
    weight: 22,
    droneRangeBonus: 1,
    droneDamageMult: 1.15,
    droneBatteryBonus: 1
  }),
  artillery_master: Object.freeze({
    id: 'artillery_master',
    nameKey: 'commander.trait.artillery_master.name',
    descKey: 'commander.trait.artillery_master.desc',
    rarity: 'uncommon',
    weight: 22,
    artilleryDamageMult: 1.18,
    artilleryRangeBonus: 1,
    hqArtyCooldownDelta: -1
  }),
  stormtrooper: Object.freeze({
    id: 'stormtrooper',
    nameKey: 'commander.trait.stormtrooper.name',
    descKey: 'commander.trait.stormtrooper.desc',
    rarity: 'common',
    weight: 26,
    infantryApBonus: 1,
    closeDamageMult: 1.15,
    suppressResist: 0.25
  }),
  ew_specialist: Object.freeze({
    id: 'ew_specialist',
    nameKey: 'commander.trait.ew_specialist.name',
    descKey: 'commander.trait.ew_specialist.desc',
    rarity: 'uncommon',
    weight: 20,
    ewRadiusBonus: 1,
    rerRadiusBonus: 1
  }),
  logistics_chief: Object.freeze({
    id: 'logistics_chief',
    nameKey: 'commander.trait.logistics_chief.name',
    descKey: 'commander.trait.logistics_chief.desc',
    rarity: 'common',
    weight: 24,
    supplyRangeBonus: 2,
    transportApBonus: 1,
    woundedTimerBonus: 1
  })
});

export const COMMANDER_CALLSIGNS = Object.freeze([
  'commander.callsign.sokil',
  'commander.callsign.buran',
  'commander.callsign.korsar',
  'commander.callsign.skif',
  'commander.callsign.granit',
  'commander.callsign.volk',
  'commander.callsign.yastreb',
  'commander.callsign.sever',
  'commander.callsign.vektor',
  'commander.callsign.kobra',
  'commander.callsign.altair',
  'commander.callsign.grom'
]);

export const COMMANDER_RANKS = Object.freeze([
  'commander.rank.captain',
  'commander.rank.major',
  'commander.rank.lt_col'
]);

export const ATTACHMENTS = Object.freeze({
  k9_dog: Object.freeze({
    id: 'k9_dog',
    tag: 'K9',
    cost: 1,
    nameKey: 'attachment.k9_dog.name',
    descKey: 'attachment.k9_dog.desc',
    eligibleCategories: Object.freeze(['infantry']),
    mineDetectRadius: 1,
    droneDamageMult: 0.72,
    suppressResist: 0.45,
    woundedChanceMult: 0.65,
    easterEggChance: 0.18,
    easterEggCallsignKey: 'attachment.k9_dog.callsign_bonya',
    bonyaXpBonus: 1.1
  }),
  thermal_optics: Object.freeze({
    id: 'thermal_optics',
    tag: 'FLIR',
    cost: 1,
    nameKey: 'attachment.thermal_optics.name',
    descKey: 'attachment.thermal_optics.desc',
    eligibleCategories: Object.freeze(['infantry', 'drone', 'recon', 'armor']),
    grantsThermal: true
  }),
  trench_ew: Object.freeze({
    id: 'trench_ew',
    tag: 'REW',
    cost: 2,
    nameKey: 'attachment.trench_ew.name',
    descKey: 'attachment.trench_ew.desc',
    eligibleCategories: Object.freeze(['infantry', 'armor', 'artillery', 'support']),
    jamRadius: 1,
    jamChance: 0.55
  })
});

export const K9_CALLSIGNS = Object.freeze([
  'attachment.k9_dog.callsign_patron',
  'attachment.k9_dog.callsign_rex',
  'attachment.k9_dog.callsign_balkan',
  'attachment.k9_dog.callsign_dik'
]);

export const UNIT_CALLSIGN_POOLS = Object.freeze({
  infantry: Object.freeze([
    'callsign.squad.cedar',
    'callsign.squad.birch',
    'callsign.squad.granite',
    'callsign.squad.diamond',
    'callsign.squad.taiga'
  ]),
  armor: Object.freeze([
    'callsign.squad.hammer',
    'callsign.squad.buran',
    'callsign.squad.thunder',
    'callsign.squad.vulcan'
  ]),
  drone: Object.freeze([
    'callsign.squad.falcon',
    'callsign.squad.swift',
    'callsign.squad.kite'
  ]),
  support: Object.freeze([
    'callsign.squad.peony',
    'callsign.squad.aspen',
    'callsign.squad.base',
    'callsign.squad.caravan'
  ])
});

export function unitHasThermal(unit) {
  if (!unit) return false;
  if (unit.hasThermal) return true;
  if (Array.isArray(unit.attachments) && unit.attachments.includes('thermal_optics')) return true;
  const uType = getUnitType(unit.typeId || unit.id);
  return Boolean(uType?.hasThermal);
}

/**
 * 3 curated benchmark Etalon Seeds from the 2000-battle anti-cheese bench (`scripts/sim_core_batch.mjs`)
 * for instant deterministic manual inspection & regression testing.
 */
export const ETALON_SEEDS = Object.freeze({
  A: Object.freeze({
    id: 'A',
    labelKey: 'etalon.seed_a.label',
    descKey: 'etalon.seed_a.desc',
    scenarioId: 'bakhmut',
    seed: 150,
    doctrineId: 'armor_spearhead',
    weather: 'clear',
    aiDifficulty: 'medium',
    customSelection: BAKHMUT_PLAYER_ROSTER
  }),
  B: Object.freeze({
    id: 'B',
    labelKey: 'etalon.seed_b.label',
    descKey: 'etalon.seed_b.desc',
    scenarioId: 'bakhmut',
    seed: 1203,
    doctrineId: 'armor_spearhead',
    weather: 'clear',
    aiDifficulty: 'medium',
    customSelection: BAKHMUT_PLAYER_ROSTER
  }),
  C: Object.freeze({
    id: 'C',
    labelKey: 'etalon.seed_c.label',
    descKey: 'etalon.seed_c.desc',
    scenarioId: 'free_battle',
    seed: 5191,
    doctrineId: 'urban_assault',
    weather: 'clear',
    aiDifficulty: 'medium',
    customSelection: FIELD_BENCH_PLAYER_ROSTER,
    enemySelection: FIELD_BENCH_ENEMY_ROSTER
  })
});

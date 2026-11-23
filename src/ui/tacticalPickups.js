// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Contested Crossroads Caches & Squad Artifacts
// Pure UI/View-layer tactical pickup manager (ZERO src/core/ modifications).
// Places 4–6 visible-through-fog 3D weapon caches with light beacons in
// Bakhmut, Lessons 1–3, and campaign maps; handles player & AI competition,
// Ruby Attack / Gold Defense squad artifacts, and Undo snapshots.
// ═══════════════════════════════════════════════════════════════════════════

import { getTile, getUnitAt, getAliveUnits } from '../core/state.js';
import { getUnitType } from '../core/config.js';
import { MapEngine } from '../core/map.js';
import { UnitManager } from '../core/units.js';
import { grantHommHqSupply } from './hommLoopHud.js';

export const INFANTRY_ARMOR_TYPES = new Set(['inf', 'ass', 'eng', 'atg', 'atgm', 'par']);

/**
 * Pure helper: resolve honest infantry vs armored-vehicle copy keys for `armor_trophy` pickup.
 * Infantry (`inf`, `ass`, `eng`, `atg`/`atgm`) receives SAPI body-armor plates & ammo text,
 * NEVER tank ERA (`ДЗ`) text!
 */
export function getArmorPickupCopyKeys(unit) {
  const tid = typeof unit === 'string' ? unit : (unit?.typeId || '');
  const def = tid ? getUnitType(tid) : null;
  const isInfantry = INFANTRY_ARMOR_TYPES.has(tid) || def?.chassis === 'foot';
  if (isInfantry) {
    return {
      descKey: 'pickup.armor_trophy.desc_inf',
      radioKey: 'radio.pickup_armor_inf'
    };
  }
  return {
    descKey: 'pickup.armor_trophy.desc',
    radioKey: 'radio.pickup_armor'
  };
}

export const PICKUP_TYPES = Object.freeze({
  ammo_pallet: {
    id: 'ammo_pallet',
    icon: '📦',
    nameKey: 'pickup.ammo_pallet.name',
    shortKey: 'pickup.ammo_pallet.short',
    descKey: 'pickup.ammo_pallet.desc',
    radioKey: 'radio.pickup_ammo',
    colorHex: '#38bdf8',
    beaconRgb: [0.18, 0.72, 1.0],
    meshKey: 'prim:pickup_ammo'
  },
  atgm_cache: {
    id: 'atgm_cache',
    icon: '🚀',
    nameKey: 'pickup.atgm_cache.name',
    shortKey: 'pickup.atgm_cache.short',
    descKey: 'pickup.atgm_cache.desc',
    radioKey: 'radio.pickup_atgm',
    colorHex: '#fb7185',
    beaconRgb: [1.0, 0.22, 0.34],
    meshKey: 'prim:pickup_atgm'
  },
  armor_trophy: {
    id: 'armor_trophy',
    icon: '🛡',
    nameKey: 'pickup.armor_trophy.name',
    shortKey: 'pickup.armor_trophy.short',
    descKey: 'pickup.armor_trophy.desc',
    radioKey: 'radio.pickup_armor',
    colorHex: '#fbbf24',
    beaconRgb: [1.0, 0.78, 0.16],
    meshKey: 'prim:pickup_shield'
  },
  recon_terminal: {
    id: 'recon_terminal',
    icon: '📡',
    nameKey: 'pickup.recon_terminal.name',
    shortKey: 'pickup.recon_terminal.short',
    descKey: 'pickup.recon_terminal.desc',
    radioKey: 'radio.pickup_recon',
    colorHex: '#34d399',
    beaconRgb: [0.16, 0.94, 0.56],
    meshKey: 'prim:pickup_recon'
  }
});

export const PICKUP_ORDER = Object.freeze([
  'atgm_cache',
  'ammo_pallet',
  'armor_trophy',
  'recon_terminal',
  'ammo_pallet',
  'atgm_cache'
]);

// Curated contested neutral crossroads presets for Bakhmut & Tutorials 1–3
const SCENARIO_PICKUP_PRESETS = Object.freeze({
  bakhmut: [
    { x: 6, y: 7, typeId: 'atgm_cache' },
    { x: 10, y: 7, typeId: 'armor_trophy' },
    { x: 2, y: 7, typeId: 'ammo_pallet' },
    { x: 14, y: 7, typeId: 'recon_terminal' },
    { x: 6, y: 5, typeId: 'ammo_pallet' },
    { x: 11, y: 8, typeId: 'atgm_cache' }
  ],
  tut_1_fpv: [
    { x: 6, y: 5, typeId: 'atgm_cache' },
    { x: 4, y: 4, typeId: 'ammo_pallet' },
    { x: 8, y: 4, typeId: 'armor_trophy' },
    { x: 3, y: 6, typeId: 'recon_terminal' }
  ],
  tut_2_ew_supply: [
    { x: 6, y: 5, typeId: 'ammo_pallet' },
    { x: 4, y: 5, typeId: 'atgm_cache' },
    { x: 8, y: 6, typeId: 'armor_trophy' },
    { x: 2, y: 5, typeId: 'recon_terminal' }
  ],
  tut_3_night_hq: [
    { x: 6, y: 6, typeId: 'recon_terminal' },
    { x: 4, y: 6, typeId: 'atgm_cache' },
    { x: 8, y: 6, typeId: 'armor_trophy' },
    { x: 5, y: 7, typeId: 'ammo_pallet' },
    { x: 8, y: 8, typeId: 'ammo_pallet' }
  ]
});

const _pickupStore = new WeakMap();

function _isPassableCacheTile(state, x, y) {
  const tile = getTile(state, x, y);
  if (!tile) return false;
  const bad = tile.type === 'water' || tile.type === 'minefield' || tile.type === 'urban_block' || tile.type === 'building';
  if (bad) return false;
  if (getUnitAt(state, x, y)) return false;
  return true;
}

function _findNearestValidCacheTile(state, targetX, targetY, usedKeys) {
  for (let r = 0; r <= 4; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = targetX + dx;
        const ny = targetY + dy;
        const key = `${nx},${ny}`;
        if (usedKeys.has(key)) continue;
        if (_isPassableCacheTile(state, nx, ny)) {
          return { x: nx, y: ny };
        }
      }
    }
  }
  return null;
}

function _buildDynamicNeutralSeeds(state) {
  const w = state.width || 16;
  const h = state.height || 12;
  const midY = Math.floor(h * 0.5);
  const candidates = [
    { x: Math.floor(w * 0.32), y: midY, typeId: 'atgm_cache' },
    { x: Math.floor(w * 0.68), y: midY, typeId: 'armor_trophy' },
    { x: Math.floor(w * 0.5), y: Math.max(2, midY - 1), typeId: 'recon_terminal' },
    { x: Math.floor(w * 0.2), y: Math.min(h - 3, midY + 1), typeId: 'ammo_pallet' },
    { x: Math.floor(w * 0.82), y: Math.max(2, midY - 1), typeId: 'ammo_pallet' }
  ];
  return candidates;
}

function _ensureStore(state) {
  if (!state) return null;
  let store = _pickupStore.get(state);
  if (!store) {
    store = {
      initialized: false,
      pickups: [],
      unitArtifacts: {}
    };
    _pickupStore.set(state, store);
  }
  if (!store.initialized && Array.isArray(state.grid) && state.grid.length > 0) {
    initTacticalPickups(state);
  }
  return store;
}

/**
 * Deterministically spawn 4–6 tactical weapon caches on contested neutral crossroads.
 */
export function initTacticalPickups(state) {
  if (!state || !Array.isArray(state.grid) || !state.grid.length) return [];
  let store = _pickupStore.get(state);
  if (!store) {
    store = { initialized: false, pickups: [], unitArtifacts: {} };
    _pickupStore.set(state, store);
  }
  if (store.initialized && store.pickups.length > 0) return store.pickups;

  const scenId = state.scenarioId || state.scenario?.id || '';
  const seeds = SCENARIO_PICKUP_PRESETS[scenId] || _buildDynamicNeutralSeeds(state);
  const usedKeys = new Set();
  const pickups = [];

  seeds.forEach((seed, idx) => {
    const pos = _findNearestValidCacheTile(state, seed.x, seed.y, usedKeys);
    if (!pos) return;
    usedKeys.add(`${pos.x},${pos.y}`);
    const typeId = PICKUP_TYPES[seed.typeId] ? seed.typeId : PICKUP_ORDER[idx % PICKUP_ORDER.length];
    pickups.push({
      id: `cache_${idx}_${typeId}`,
      typeId,
      x: pos.x,
      y: pos.y,
      collected: false,
      collectedByTeam: null,
      collectedTurn: null
    });
  });

  store.initialized = true;
  store.pickups = pickups;
  return pickups;
}

export function getAllPickups(state) {
  const store = _ensureStore(state);
  return store ? store.pickups : [];
}

export function getActivePickups(state) {
  const store = _ensureStore(state);
  if (!store) return [];
  return store.pickups.filter((p) => !p.collected);
}

export function getPickupAt(state, x, y) {
  const store = _ensureStore(state);
  if (!store) return null;
  return store.pickups.find((p) => !p.collected && p.x === x && p.y === y) || null;
}

export function getUnitArtifacts(state, unitId) {
  const store = _ensureStore(state);
  if (!store || unitId == null) {
    return { attackArtifact: false, defenseArtifact: false, defenseCharges: 0 };
  }
  const rec = store.unitArtifacts[unitId];
  if (!rec) {
    return { attackArtifact: false, defenseArtifact: false, defenseCharges: 0 };
  }
  return {
    attackArtifact: Boolean(rec.attackArtifact),
    defenseArtifact: Boolean(rec.defenseArtifact && (rec.defenseCharges || 0) > 0),
    defenseCharges: rec.defenseCharges || 0
  };
}

export function equipUnitArtifact(state, unitId, typeId) {
  const store = _ensureStore(state);
  if (!store || unitId == null) return;
  if (!store.unitArtifacts[unitId]) {
    store.unitArtifacts[unitId] = {
      attackArtifact: false,
      defenseArtifact: false,
      defenseCharges: 0
    };
  }
  const rec = store.unitArtifacts[unitId];
  if (typeId === 'atgm_cache') {
    rec.attackArtifact = true;
  } else if (typeId === 'armor_trophy') {
    rec.defenseArtifact = true;
    rec.defenseCharges = Math.max(1, rec.defenseCharges || 0);
  }
}

function _applyPickupReward(state, unit, pickup) {
  const typeId = pickup.typeId;
  const team = unit.team || 'player';
  if (typeId === 'ammo_pallet') {
    if (unit.maxAmmo != null) unit.ammo = unit.maxAmmo;
    if (unit.maxBattery != null) unit.battery = unit.maxBattery;
    if (unit.status === 'out_of_supply') unit.status = 'combat_ready';
    unit.acted = false;
    unit.ap = (unit.ap || 0) + 1;
  } else if (typeId === 'atgm_cache') {
    equipUnitArtifact(state, unit.uid, 'atgm_cache');
    unit.drill = Math.max(unit.drill || 0, 35);
  } else if (typeId === 'armor_trophy') {
    equipUnitArtifact(state, unit.uid, 'armor_trophy');
    unit.drill = Math.max(unit.drill || 0, 70);
  } else if (typeId === 'recon_terminal') {
    // Reveal Fog of War in radius 4 around terminal & spot enemy units
    const fogGrid = state.fog?.[team];
    const r = 4;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r + 1) continue;
        const nx = pickup.x + dx;
        const ny = pickup.y + dy;
        if (ny >= 0 && ny < state.height && nx >= 0 && nx < state.width) {
          if (fogGrid?.[ny]) fogGrid[ny][nx] = 0;
          const uAt = getUnitAt(state, nx, ny);
          if (uAt && uAt.alive && uAt.team !== team) {
            uAt.spotted = true;
            if (uAt.concealedFor) uAt.concealedFor[team] = false;
          }
        }
      }
    }
    if (team === 'player') {
      grantHommHqSupply(state, 40, 1);
      const sat = state.hqSupport?.player?.hq_satellite;
      if (sat && (sat.charges || 0) <= 0) {
        sat.charges = 1;
      }
    }
  }
}

/**
 * Checks all tiles along `path` (or unit's current tile) and collects any active pickups.
 */
export function collectPickupsAlongPath(state, unit, path = null) {
  if (!state || !unit || !unit.alive) return [];
  const def = getUnitType(unit.typeId);
  if (def?.chassis === 'air_high' || def?.oneShot) return [];

  const steps = Array.isArray(path) && path.length > 0 ? path : [{ x: unit.x, y: unit.y }];
  const collectedEvents = [];

  for (const pt of steps) {
    const p = getPickupAt(state, pt.x, pt.y);
    if (!p) continue;
    p.collected = true;
    p.collectedByTeam = unit.team || 'player';
    p.collectedTurn = state.turn || 1;
    _applyPickupReward(state, unit, p);
    collectedEvents.push({
      pickup: p,
      def: PICKUP_TYPES[p.typeId],
      team: unit.team || 'player',
      unitId: unit.uid,
      x: p.x,
      y: p.y
    });
  }
  return collectedEvents;
}

/**
 * Calculates Ruby Attack Artifact (+35% AP salvo boost) for combat preview & execution.
 */
export function computeArtifactAttackBonus(state, attacker, baseDamage) {
  if (!state || !attacker) return 0;
  const art = getUnitArtifacts(state, attacker.uid);
  if (!art.attackArtifact) return 0;
  return Math.max(8, Math.round((baseDamage || 20) * 0.35));
}

/**
 * Applies Ruby Attack Artifact bonus penetration damage after `CombatSystem.resolveAttack`.
 */
export function applyArtifactAttackPostResolve(state, attacker, tx, ty, res) {
  if (!state || !attacker || !res?.ok || res?.jammed) return null;
  const art = getUnitArtifacts(state, attacker.uid);
  if (!art.attackArtifact) return null;

  const dmgEv = (res.events || []).find((e) => e && e.type === 'damage');
  const baseDmg = dmgEv?.amount || getUnitType(attacker.typeId)?.damage || 24;
  const bonusDmg = computeArtifactAttackBonus(state, attacker, baseDmg);
  if (bonusDmg <= 0) return null;

  const target = getUnitAt(state, tx, ty);
  if (target && target.alive && target.team !== attacker.team) {
    target.hp = Math.max(0, target.hp - bonusDmg);
    if (dmgEv) dmgEv.amount = (dmgEv.amount || 0) + bonusDmg;
    if (target.hp <= 0) {
      target.alive = false;
      attacker.kills = (attacker.kills || 0) + 1;
    }
  }
  return { bonusDmg, x: tx, y: ty };
}

const SHIELDED_THREAT_SPRITES = new Set([
  'fpv',
  'fpv_fiber',
  'bmb',
  'loc',
  'mor',
  'art',
  'mrl',
  'tos',
  'crm',
  'hq_artillery',
  'hq_missile'
]);

/**
 * Intercepts the first incoming FPV / drone / artillery / missile strike on a squad
 * carrying the Gold Defense Artifact (`armor_trophy`), cutting incoming damage by 75%!
 */
export function interceptIncomingWithDefenseArtifact(state, attackerTypeOrMode, warhead, events) {
  if (!state || !Array.isArray(events) || !events.length) return [];
  const store = _ensureStore(state);
  if (!store) return [];

  const isEligibleStrike =
    SHIELDED_THREAT_SPRITES.has(attackerTypeOrMode) ||
    warhead === 'he_area' ||
    warhead === 'top_attack';
  if (!isEligibleStrike) return [];

  const intercepts = [];
  for (const ev of events) {
    if (!ev || ev.type !== 'damage' || !(ev.amount > 0)) continue;
    let victim = null;
    if (ev.targetId != null || ev.uid != null) {
      victim = (state.units || []).find((u) => u.uid === (ev.targetId ?? ev.uid)) || null;
    }
    if (!victim && ev.x != null && ev.y != null) {
      victim =
        getUnitAt(state, ev.x, ev.y) ||
        (state.units || []).find((u) => u.x === ev.x && u.y === ev.y) ||
        null;
    }
    if (!victim) continue;
    const rec = store.unitArtifacts[victim.uid];
    if (!rec || !rec.defenseArtifact || (rec.defenseCharges || 0) <= 0) continue;

    const prevented = Math.max(1, Math.round(ev.amount * 0.75));
    rec.defenseCharges -= 1;
    if (rec.defenseCharges <= 0) rec.defenseArtifact = false;

    victim.hp = Math.min(victim.maxHp || 100, (victim.hp || 0) + prevented);
    if (victim.hp > 0 && !victim.alive) {
      victim.alive = true;
    }
    ev.amount = Math.max(1, ev.amount - prevented);
    intercepts.push({
      unit: victim,
      prevented,
      x: victim.x,
      y: victim.y
    });
  }
  return intercepts;
}

/**
 * Active AI competition for contested caches: any enemy mobile ground unit with
 * remaining AP within reach of an uncollected cache advances onto it and claims it!
 */
export function runEnemyCacheCompetition(state) {
  // Never let AI steal contested caches on Turns 1–2 while the player is staging their vanguard!
  if (!state || state.over || (state.turn || 1) <= 2) return [];
  const active = getActivePickups(state);
  if (!active.length) return [];

  const steps = [];
  const enemies = getAliveUnits(state, 'enemy').filter((u) => {
    const d = getUnitType(u.typeId);
    if (!d || d.staticObj || d.oneShot || d.chassis === 'air_high' || d.chassis === 'air_low') return false;
    if (d.id === 'supply_truck' || d.id === 'ew' || d.id === 'rer_station') return false;
    return (u.ap || 0) >= 1 && u.embarkedInId == null;
  });

  for (const u of enemies) {
    const remainingPickups = getActivePickups(state);
    if (!remainingPickups.length) break;
    const reachable = MapEngine.getReachableTiles(state, u) || [];
    if (!reachable.length) continue;

    // 1. Direct capture if a cache is inside current reachable tiles!
    let bestHit = null;
    let bestDist = Infinity;
    for (const p of remainingPickups) {
      const rTile = reachable.find((r) => r.x === p.x && r.y === p.y);
      if (rTile) {
        const d = Math.abs(p.x - u.x) + Math.abs(p.y - u.y);
        if (d < bestDist) {
          bestDist = d;
          bestHit = { pickup: p, reach: rTile };
        }
      }
    }

    if (bestHit) {
      const fromX = u.x;
      const fromY = u.y;
      const path = bestHit.reach.path || [
        { x: fromX, y: fromY },
        { x: bestHit.pickup.x, y: bestHit.pickup.y }
      ];
      // Use UnitManager-compatible pure state move if no unit occupies it
      if (!getUnitAt(state, bestHit.pickup.x, bestHit.pickup.y)) {
        const mv = UnitManager.moveUnit(state, u, bestHit.pickup.x, bestHit.pickup.y, path);
        if (!mv?.ok) {
          u.x = bestHit.pickup.x;
          u.y = bestHit.pickup.y;
          u.ap = Math.max(0, (u.ap || 0) - (bestHit.reach.cost || 1));
          MapEngine.updateFog(state, 'enemy');
        }
        const collected = collectPickupsAlongPath(state, u, path);
        steps.push({
          unit: u,
          fromX,
          fromY,
          toX: u.x,
          toY: u.y,
          path,
          collected
        });
      }
    }
  }
  return steps;
}

export function exportPickupsSnapshot(state) {
  const store = _ensureStore(state);
  if (!store) return null;
  return JSON.parse(
    JSON.stringify({
      initialized: store.initialized,
      pickups: store.pickups,
      unitArtifacts: store.unitArtifacts
    })
  );
}

export function restorePickupsSnapshot(state, snap) {
  if (!state || !snap) return;
  _pickupStore.set(state, JSON.parse(JSON.stringify(snap)));
}

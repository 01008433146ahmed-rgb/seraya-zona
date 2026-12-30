// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Modular 2.5D Armor & Strongpoint Damage
// "Battleships"-style per-unit structural node tracker (Pure view layer:
// ZERO state mutations, deterministic vector mapping, strict HP sync).
// ═══════════════════════════════════════════════════════════════════════

import { UNIT_TYPES } from '../core/config.js?v=83a7cc5e61e8';
import { t } from '../i18n.js?v=83a7cc5e61e8';

export const NODE_INTACT = 0;
export const NODE_DAMAGED = 1;
export const NODE_DESTROYED = 2;

const VEHICLE_SPRITES = new Set([
  'tnk',
  'apc',
  'ifv',
  'mrl',
  'mlrs',
  'bal',
  'supply_truck',
  'ew',
  'rer_station',
  'tec',
  'hel',
  'usv',
  'crm',
  'sbm',
  'sat'
]);

const MOBILE_VEHICLE_TYPES = new Set([
  'tnk',
  'apc',
  'ifv',
  'mrl',
  'mlrs',
  'supply_truck',
  'ew',
  'rer_station',
  'tec',
  'hel',
  'usv'
]);

export const VEHICLE_SECTORS = [
  { id: 'front', nameKey: 'dmg.sec.veh.front', accKey: 'dmg.sec.veh.front_acc' },
  { id: 'flank', nameKey: 'dmg.sec.veh.flank', accKey: 'dmg.sec.veh.flank_acc' },
  { id: 'turret', nameKey: 'dmg.sec.veh.turret', accKey: 'dmg.sec.veh.turret_acc' },
  { id: 'rear', nameKey: 'dmg.sec.veh.rear', accKey: 'dmg.sec.veh.rear_acc' }
];

export const STRONGPOINT_SECTORS = [
  { id: 'parapet', nameKey: 'dmg.sec.pos.parapet', accKey: 'dmg.sec.pos.parapet_acc' },
  { id: 'mast', nameKey: 'dmg.sec.pos.mast', accKey: 'dmg.sec.pos.mast_acc' },
  { id: 'shelter', nameKey: 'dmg.sec.pos.shelter', accKey: 'dmg.sec.pos.shelter_acc' },
  { id: 'ammo_gen', nameKey: 'dmg.sec.pos.ammo_gen', accKey: 'dmg.sec.pos.ammo_gen_acc' }
];

export function getUnitUid(unit) {
  if (!unit) return null;
  return unit.uid ?? unit.id ?? null;
}

export function getDamageArchetype(typeId) {
  if (MOBILE_VEHICLE_TYPES.has(typeId)) return 'vehicle';
  const def = UNIT_TYPES[typeId];
  const sp = def?.spriteType || typeId;
  if (VEHICLE_SPRITES.has(sp) || def?.chassis === 'tracked' || def?.chassis === 'wheeled') return 'vehicle';
  return 'strongpoint';
}

export function getSectorCatalog(archetype) {
  return archetype === 'vehicle' ? VEHICLE_SECTORS : STRONGPOINT_SECTORS;
}

function deterministicHash(n) {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/**
 * Determine which physical sector (0..3) and side ('left'|'right'|'top'|'front'|'rear')
 * an incoming attack vector strikes on `target`.
 */
export function resolveAttackVector({
  fromX,
  fromY,
  toX,
  toY,
  targetTeam = 'enemy',
  archetype = 'vehicle',
  warhead = 'kinetic',
  attackerSprite = 'inf',
  existingSectors = null,
  seed = 1
}) {
  const dx = (fromX ?? toX) - (toX ?? 0);
  const dy = (fromY ?? toY) - (toY ?? 0);

  // Screen-isometric vector from target toward attacker (matches renderer isoToScreen axes)
  const isoX = dx - dy;
  const isoY = (dx + dy) * 0.5;
  const dist = Math.hypot(dx, dy);

  // Facing forward direction: enemy faces SW (+y, -x), player faces NE (-y, +x)
  const fdx = targetTeam === 'player' ? 0.5 : -0.5;
  const fdy = targetTeam === 'player' ? -0.86 : 0.86;
  const ndx = dist > 0.001 ? dx / dist : fdx;
  const ndy = dist > 0.001 ? dy / dist : fdy;

  const dot = ndx * fdx + ndy * fdy; // +1 = head-on front, -1 = rear
  const cross = fdx * ndy - fdy * ndx; // >0 = right flank, <0 = left flank
  const side = isoX >= 0 ? 'right' : 'left';

  const isTopAttack =
    warhead === 'top_attack' ||
    warhead === 'he_area' ||
    ['fpv', 'fpv_fiber', 'bmb', 'aid', 'crm', 'bal', 'sbm', 'mor', 'mrl'].includes(attackerSprite);

  // Ranked candidate sector order based on real physical approach + warhead type
  let prefs;
  let angleKind = 'flank';

  if (archetype === 'vehicle') {
    if (isTopAttack) {
      if (dot < -0.25) {
        prefs = [3, 2, 1, 0]; // Rear top-dive -> Engine deck / MTO then turret roof
        angleKind = 'rear';
      } else if (Math.abs(cross) > 0.52) {
        prefs = [1, 2, 3, 0]; // Flank FPV dive -> Flank ERA/skirt or turret roof
        angleKind = side;
      } else {
        prefs = [2, 1, 3, 0]; // Classic top-attack -> Turret roof/optics
        angleKind = 'top';
      }
    } else if (dot < -0.25) {
      prefs = [3, 1, 2, 0]; // Rear shot -> MTO / ammo rack
      angleKind = 'rear';
    } else if (Math.abs(cross) > 0.45) {
      prefs = [1, 2, 3, 0]; // Side shot -> Tracks & side skirts
      angleKind = side;
    } else {
      prefs = [0, 2, 1, 3]; // Frontal shot -> Glacis / VLD
      angleKind = 'front';
    }
  } else {
    // Strongpoint / crew: 0=parapet, 1=mast/weapon, 2=shelter/dugout, 3=ammo/gen
    if (isTopAttack) {
      if (attackerSprite === 'bmb' || warhead === 'he_area' || attackerSprite === 'mor' || attackerSprite === 'mrl') {
        prefs = [2, 0, 3, 1]; // Overhead shell -> dugout roof & parapet
        angleKind = 'top';
      } else if (dot < -0.2) {
        prefs = [3, 2, 1, 0]; // Rear drone -> ammo/generator
        angleKind = 'rear';
      } else {
        prefs = [1, 2, 3, 0]; // Precision drone -> antenna mast / weapon / shelter
        angleKind = 'top';
      }
    } else if (dot < -0.25) {
      prefs = [3, 2, 1, 0];
      angleKind = 'rear';
    } else if (Math.abs(cross) > 0.48) {
      prefs = [1, 0, 2, 3];
      angleKind = side;
    } else {
      prefs = [0, 1, 2, 3];
      angleKind = 'front';
    }
  }

  // Prefer the first candidate that is NOT already completely destroyed (encourages Battleships progression!)
  let chosen = prefs[0];
  if (Array.isArray(existingSectors)) {
    const alivePref = prefs.find((idx) => existingSectors[idx] < NODE_DESTROYED);
    if (alivePref !== undefined) {
      chosen = alivePref;
    } else {
      // Fallback deterministic pick if all destroyed (finishing blow)
      chosen = prefs[Math.floor(deterministicHash(seed) * prefs.length) % prefs.length];
    }
  }

  return {
    sectorIdx: chosen,
    side,
    angleKind,
    isTopAttack,
    approachX: isoX,
    approachY: isoY
  };
}

/**
 * Guarantee strict mathematical correspondence between physical node severity
 * and the unit's true HP ratio from src/core/ (zero drift!).
 */
function enforceHpSync(record, hp, maxHp, preferredIdx = null) {
  const safeMax = Math.max(1, maxHp || 1);
  const clampedHp = Math.max(0, hp ?? safeMax);
  const ratio = clampedHp / safeMax;

  if (clampedHp <= 0) {
    record.sectors = [NODE_DESTROYED, NODE_DESTROYED, NODE_DESTROYED, NODE_DESTROYED];
    return;
  }
  if (ratio >= 0.995) {
    record.sectors = [NODE_INTACT, NODE_INTACT, NODE_INTACT, NODE_INTACT];
    return;
  }

  // Target total damage points across 4 nodes (0..8 scale, max 7 while still alive so >=1 node survives!)
  // 75-99% HP -> 1..2 pts (1 breached)
  // 42-74% HP -> 3..4 pts (2 breached, 1-2 KO -> 2 nodes remaining!)
  // 18-41% HP -> 5..6 pts (3 breached, >=2 KO -> 1 last intact node!)
  // 1-17% HP  -> 7 pts    (3 KO + 1 breached -> hanging by a thread!)
  let minPts = 1;
  let maxPts = 2;
  if (ratio < 0.18) {
    minPts = 7;
    maxPts = 7;
  } else if (ratio < 0.42) {
    minPts = 5;
    maxPts = 6;
  } else if (ratio < 0.75) {
    minPts = 3;
    maxPts = 4;
  }

  const sumPts = () => record.sectors.reduce((s, v) => s + v, 0);

  // Deterministic escalation order starting with preferredIdx
  const order = [];
  if (preferredIdx !== null && preferredIdx >= 0 && preferredIdx < 4) order.push(preferredIdx);
  const seedBase = (record.uid || 1) * 37 + 13;
  const fallback = [1, 2, 0, 3];
  const rot = seedBase % 4;
  for (let i = 0; i < 4; i++) {
    const idx = fallback[(i + rot) % 4];
    if (!order.includes(idx)) order.push(idx);
  }

  // Escalate if below minPts (never turn all 4 into NODE_DESTROYED while unit is still alive!)
  let guard = 0;
  while (sumPts() < minPts && guard < 16) {
    guard++;
    const destroyedCount = record.sectors.filter((v) => v === NODE_DESTROYED).length;
    // First damage intact nodes or destroy damaged nodes while keeping at least 1 non-destroyed node
    let progressed = false;
    for (const idx of order) {
      const cur = record.sectors[idx];
      if (cur === NODE_INTACT) {
        record.sectors[idx] = NODE_DAMAGED;
        progressed = true;
        break;
      }
      if (cur === NODE_DAMAGED && destroyedCount < 3) {
        record.sectors[idx] = NODE_DESTROYED;
        progressed = true;
        break;
      }
    }
    if (!progressed) break;
  }

  // De-escalate if unit was repaired/healed above maxPts
  guard = 0;
  while (sumPts() > maxPts && guard < 16) {
    guard++;
    let reduced = false;
    for (let i = order.length - 1; i >= 0; i--) {
      const idx = order[i];
      if (record.sectors[idx] > NODE_INTACT) {
        record.sectors[idx]--;
        reduced = true;
        break;
      }
    }
    if (!reduced) break;
  }

  // Guarantee at least 1 sector is not fully destroyed while HP > 0
  if (record.sectors.every((v) => v === NODE_DESTROYED)) {
    const keepIdx = order[order.length - 1];
    record.sectors[keepIdx] = NODE_DAMAGED;
  }
}

const ARMOR_COMBAT_TYPES = new Set(['tnk', 'apc', 'ifv']);
const INFANTRY_COMBAT_TYPES = new Set(['inf', 'ass', 'eng', 'mor', 'fpv', 'fpv_fiber', 'atg', 'rec', 'par', 'bmb', 'aid']);
const HQ_BUNKER_TYPES = new Set(['hq_bunker', 'for']);

function getVerdictAndBadgeKeys(archetype, sectorIdx, side, nextState, killed, remainingNodes, typeId = null) {
  // Step 2: Tank hit-zone terminology (БАШНЯ, ПРАВ. БОРТ, ДЗ СОРВАНА, МАСКА ОРУДИЯ) applies STRICTLY to armor (tnk/apc/ifv)!
  if (typeId && HQ_BUNKER_TYPES.has(typeId)) {
    if (killed) {
      return {
        verdictKey: 'dmg.verdict.hq.destroyed',
        verdictParams: {},
        badgeKey: 'dmg.badge.hq.destroyed',
        badgeParams: {}
      };
    }
    const isFiringPt = sectorIdx === 1 || sectorIdx === 3;
    return {
      verdictKey: isFiringPt ? 'dmg.verdict.hq.firing_point' : 'dmg.verdict.hq.concrete',
      verdictParams: {},
      badgeKey: isFiringPt ? 'dmg.badge.hq.firing_point' : 'dmg.badge.hq.concrete',
      badgeParams: {}
    };
  }

  if (typeId && INFANTRY_COMBAT_TYPES.has(typeId)) {
    if (killed) {
      return {
        verdictKey: 'dmg.verdict.inf.destroyed',
        verdictParams: {},
        badgeKey: 'dmg.badge.inf.destroyed',
        badgeParams: {}
      };
    }
    if (sectorIdx === 1) {
      return {
        verdictKey: 'dmg.verdict.inf.flank',
        verdictParams: {},
        badgeKey: 'dmg.badge.inf.flank',
        badgeParams: {}
      };
    }
    if (sectorIdx === 2) {
      return {
        verdictKey: 'dmg.verdict.inf.suppressed',
        verdictParams: {},
        badgeKey: 'dmg.badge.inf.suppressed',
        badgeParams: {}
      };
    }
    return {
      verdictKey: 'dmg.verdict.inf.direct',
      verdictParams: {},
      badgeKey: 'dmg.badge.inf.direct',
      badgeParams: {}
    };
  }

  const isMobileVehicle = Boolean(typeId && MOBILE_VEHICLE_TYPES.has(typeId));
  const effArchetype = isMobileVehicle ? 'vehicle' : archetype;
  const isTrueArmor = typeId ? ARMOR_COMBAT_TYPES.has(typeId) : effArchetype === 'vehicle';
  if (effArchetype === 'vehicle' && !isTrueArmor) {
    // Soft/support vehicles (supply_truck, mrl, ew, tec, hel, usv, etc.) — NEVER tank turret/ERA nor fortification parapet/log-roof/field-ammo jargon!
    if (killed) {
      return {
        verdictKey: 'dmg.verdict.veh.cookoff',
        verdictParams: {},
        badgeKey: 'dmg.badge.veh.cookoff',
        badgeParams: {}
      };
    }
    return {
      verdictKey: sectorIdx === 3 ? 'dmg.verdict.veh.rear_dmg' : 'dmg.verdict.inf.direct',
      verdictParams: {},
      badgeKey: sectorIdx === 3 ? 'dmg.badge.soft.cargo' : 'dmg.badge.inf.direct',
      badgeParams: {}
    };
  }

  if (killed) {
    return effArchetype === 'vehicle'
      ? {
          verdictKey: 'dmg.verdict.veh.cookoff',
          verdictParams: {},
          badgeKey: 'dmg.badge.veh.cookoff',
          badgeParams: {}
        }
      : {
          verdictKey: 'dmg.verdict.pos.annihilated',
          verdictParams: {},
          badgeKey: 'dmg.badge.pos.annihilated',
          badgeParams: {}
        };
  }

  const isKo = nextState >= NODE_DESTROYED;
  if (effArchetype === 'vehicle') {
    if (sectorIdx === 0) {
      return {
        verdictKey: isKo ? 'dmg.verdict.veh.front_kill' : 'dmg.verdict.veh.front_dmg',
        verdictParams: {},
        badgeKey: 'dmg.badge.veh.front',
        badgeParams: {}
      };
    }
    if (sectorIdx === 1) {
      const isLeft = side === 'left';
      return {
        verdictKey: isLeft
          ? (isKo ? 'dmg.verdict.veh.flank_left_kill' : 'dmg.verdict.veh.flank_left_dmg')
          : (isKo ? 'dmg.verdict.veh.flank_right_kill' : 'dmg.verdict.veh.flank_right_dmg'),
        verdictParams: {},
        badgeKey: isLeft ? 'dmg.badge.veh.flank_left' : 'dmg.badge.veh.flank_right',
        badgeParams: {}
      };
    }
    if (sectorIdx === 2) {
      return {
        verdictKey: isKo ? 'dmg.verdict.veh.turret_kill' : 'dmg.verdict.veh.turret_dmg',
        verdictParams: {},
        badgeKey: 'dmg.badge.veh.turret',
        badgeParams: {}
      };
    }
    return {
      verdictKey: isKo ? 'dmg.verdict.veh.rear_kill' : 'dmg.verdict.veh.rear_dmg',
      verdictParams: {},
      badgeKey: 'dmg.badge.veh.rear',
      badgeParams: {}
    };
  }

  // Strongpoint verdicts
  if (sectorIdx === 0) {
    return {
      verdictKey: isKo ? 'dmg.verdict.pos.parapet_kill' : 'dmg.verdict.pos.parapet_dmg',
      verdictParams: {},
      badgeKey: 'dmg.badge.pos.parapet',
      badgeParams: {}
    };
  }
  if (sectorIdx === 1) {
    return {
      verdictKey: isKo ? 'dmg.verdict.pos.mast_kill' : 'dmg.verdict.pos.mast_dmg',
      verdictParams: {},
      badgeKey: 'dmg.badge.pos.mast',
      badgeParams: {}
    };
  }
  if (sectorIdx === 2) {
    return {
      verdictKey: isKo ? 'dmg.verdict.pos.shelter_kill' : 'dmg.verdict.pos.shelter_dmg',
      verdictParams: { rem: Math.max(1, remainingNodes) },
      badgeKey: 'dmg.badge.pos.shelter',
      badgeParams: {}
    };
  }
  return {
    verdictKey: isKo ? 'dmg.verdict.pos.ammo_gen_kill' : 'dmg.verdict.pos.ammo_gen_dmg',
    verdictParams: {},
    badgeKey: 'dmg.badge.pos.ammo_gen',
    badgeParams: {}
  };
}

class DamageTracker {
  constructor() {
    this._records = new Map();
    this._hitSeq = 0;
  }

  reset() {
    this._records.clear();
    this._hitSeq = 0;
  }

  _ensureRecord(unit) {
    const uid = getUnitUid(unit);
    if (uid === null || uid === undefined) return null;
    let rec = this._records.get(uid);
    if (!rec) {
      const archetype = getDamageArchetype(unit.typeId);
      rec = {
        uid,
        typeId: unit.typeId,
        archetype,
        sectors: [NODE_INTACT, NODE_INTACT, NODE_INTACT, NODE_INTACT],
        flankSide: (uid % 2 === 0) ? 'right' : 'left',
        lastHitSector: -1,
        lastHitAt: 0,
        hitHistory: []
      };
      this._records.set(uid, rec);
    }
    enforceHpSync(rec, unit.hp, unit.maxHp, null);
    return rec;
  }

  /**
   * Retrieve synchronized damage record for any unit on the battlefield.
   */
  getRecord(unit) {
    return this._ensureRecord(unit);
  }

  /**
   * True if this unit already has a recorded fatal kill hit (prevents re-matching old wrecks on shared tiles).
   */
  isRecordedKilled(unit) {
    const uid = getUnitUid(unit);
    if (uid === null || uid === undefined) return false;
    const rec = this._records.get(uid);
    return Boolean(rec && rec.hitHistory.some((h) => h.killed));
  }

  /**
   * Record a physical weapon strike on `target`, updating the corresponding
   * Battleships node and returning a rich ImpactReport for cutaway & map markers.
   */
  recordHit({
    attacker = null,
    target = null,
    fromX = null,
    fromY = null,
    toX = 0,
    toY = 0,
    warhead = 'kinetic',
    attackerSprite = 'inf',
    damage = 0,
    killed = false,
    hpAfter = null,
    maxHp = null
  }) {
    if (!target) return null;
    this._hitSeq++;
    const rec = this._ensureRecord(target);
    if (!rec) return null;

    const ax = fromX ?? attacker?.x ?? toX;
    const ay = fromY ?? attacker?.y ?? toY;
    const tx = toX ?? target.x ?? 0;
    const ty = toY ?? target.y ?? 0;

    const vec = resolveAttackVector({
      fromX: ax,
      fromY: ay,
      toX: tx,
      toY: ty,
      targetTeam: target.team || 'enemy',
      archetype: rec.archetype,
      warhead,
      attackerSprite,
      existingSectors: rec.sectors,
      seed: this._hitSeq * 97 + (rec.uid || 1) * 13
    });

    const idx = vec.sectorIdx;
    const prevState = rec.sectors[idx];
    const effMax = Math.max(1, maxHp ?? target.maxHp ?? 100);
    const effHp = killed ? 0 : Math.max(0, hpAfter ?? target.hp ?? 0);
    const dmgFrac = damage / effMax;

    if (idx === 1) {
      rec.flankSide = vec.side;
    }

    // Advance the struck sector directly based on hit severity
    if (killed) {
      rec.sectors = [NODE_DESTROYED, NODE_DESTROYED, NODE_DESTROYED, NODE_DESTROYED];
    } else if (dmgFrac >= 0.34 || prevState >= NODE_DAMAGED) {
      rec.sectors[idx] = NODE_DESTROYED;
    } else {
      rec.sectors[idx] = Math.max(prevState, NODE_DAMAGED);
    }

    // Strictly synchronize overall node severity with real HP percentage
    enforceHpSync(rec, effHp, effMax, idx);

    const nextState = rec.sectors[idx];
    const breachedCount = rec.sectors.filter((s) => s > NODE_INTACT).length;
    const destroyedCount = rec.sectors.filter((s) => s === NODE_DESTROYED).length;
    const remainingNodes = rec.sectors.filter((s) => s < NODE_DESTROYED).length;

    rec.lastHitSector = idx;
    rec.lastHitAt = Date.now();
    rec.hitHistory.push({
      sectorIdx: idx,
      side: vec.side,
      damage,
      warhead,
      attackerSprite,
      killed
    });

    const keys = getVerdictAndBadgeKeys(
      rec.archetype,
      idx,
      rec.flankSide,
      nextState,
      killed,
      remainingNodes,
      target.typeId
    );

    const catalog = getSectorCatalog(rec.archetype);
    return {
      targetUid: rec.uid,
      targetTypeId: target.typeId,
      targetFaction: target.faction || (target.team === 'player' ? 'blue' : 'red'),
      targetTeam: target.team || 'enemy',
      archetype: rec.archetype,
      sectorIdx: idx,
      sectorId: catalog[idx].id,
      sectorNameKey: idx === 1 && rec.archetype === 'vehicle'
        ? (rec.flankSide === 'left' ? 'dmg.sec.veh.flank_left' : 'dmg.sec.veh.flank_right')
        : catalog[idx].nameKey,
      side: rec.flankSide,
      angleKind: vec.angleKind,
      isTopAttack: vec.isTopAttack,
      approachX: vec.approachX,
      approachY: vec.approachY,
      warhead,
      attackerSprite,
      damage,
      killed,
      hpAfter: effHp,
      maxHp: effMax,
      prevState,
      nextState,
      breachedCount,
      destroyedCount,
      remainingNodes,
      sectors: [...rec.sectors],
      ...keys
    };
  }

  /**
   * Predict which physical node an attacker will hit next (for Hover / Combat Preview).
   */
  previewIncomingSector(attacker, target) {
    if (!attacker || !target) return null;
    const rec = this._ensureRecord(target);
    if (!rec) return null;
    const aDef = UNIT_TYPES[attacker.typeId];
    const vec = resolveAttackVector({
      fromX: attacker.x,
      fromY: attacker.y,
      toX: target.x,
      toY: target.y,
      targetTeam: target.team || 'enemy',
      archetype: rec.archetype,
      warhead: aDef?.warhead || 'kinetic',
      attackerSprite: aDef?.spriteType || attacker.typeId,
      existingSectors: rec.sectors,
      seed: (rec.uid || 1) * 31 + attacker.x * 7 + attacker.y * 11
    });
    const catalog = getSectorCatalog(rec.archetype);
    const nameKey =
      vec.sectorIdx === 1 && rec.archetype === 'vehicle'
        ? (vec.side === 'left' ? 'dmg.sec.veh.flank_left' : 'dmg.sec.veh.flank_right')
        : catalog[vec.sectorIdx].nameKey;
    return {
      sectorIdx: vec.sectorIdx,
      sectorId: catalog[vec.sectorIdx].id,
      nameKey,
      side: vec.side,
      angleKind: vec.angleKind
    };
  }

  /**
   * Build the localized "Battleships" tactical finish-off prompt for hover badges & inspector.
   */
  getFinishHint(unit, lang = 'ru') {
    const rec = this._ensureRecord(unit);
    if (!rec) return '';
    const catalog = getSectorCatalog(rec.archetype);
    const breached = rec.sectors.filter((s) => s > NODE_INTACT).length;
    const surviving = [];
    for (let i = 0; i < 4; i++) {
      if (rec.sectors[i] < NODE_DESTROYED) {
        surviving.push(t(lang, catalog[i].accKey));
      }
    }
    const targetsStr = surviving.slice(0, 2).join(' / ') || t(lang, catalog[3].accKey);
    if (breached === 0) {
      return t(lang, 'dmg.finish_all_intact', { targets: targetsStr });
    }
    if (surviving.length <= 1) {
      return t(lang, 'dmg.finish_last_node', { breached, targets: targetsStr });
    }
    return t(lang, 'dmg.finish_hint', { breached, targets: targetsStr });
  }
}

export const damageTracker = new DamageTracker();

// ═══════════════════════════════════════════════════════════════════════
// CRISP 4-SECTOR "BATTLESHIPS" SILHOUETTE DIAGRAM RENDERER (Zero shadowBlur)
// Shared across Hover Callout, Right Inspector, Combat Preview & 2.5D Cutaway
// ═══════════════════════════════════════════════════════════════════════

function getSectorColors(state, isTargetHighlight = false, flashAlpha = 0, anyDamaged = false) {
  if (flashAlpha > 0.05) {
    return {
      fill: `rgba(255, 210, 120, ${(0.35 + flashAlpha * 0.55).toFixed(2)})`,
      stroke: '#ffffff',
      lw: 1.8
    };
  }
  if (state === NODE_DESTROYED) {
    return {
      fill: 'rgba(127, 17, 25, 0.88)',
      stroke: '#ef4444',
      lw: 1.25
    };
  }
  if (state === NODE_DAMAGED) {
    return {
      fill: 'rgba(154, 52, 18, 0.72)',
      stroke: '#fb923c',
      lw: 1.25
    };
  }
  if (isTargetHighlight) {
    return {
      fill: 'rgba(245, 158, 11, 0.28)',
      stroke: '#fbbf24',
      lw: 1.55
    };
  }
  if (anyDamaged) {
    // Surviving intact node on a wounded target glows crisp amber -> "Finish here!"
    return {
      fill: 'rgba(217, 119, 6, 0.16)',
      stroke: '#f59e0b',
      lw: 1.25
    };
  }
  return {
    fill: 'rgba(34, 62, 52, 0.45)',
    stroke: '#4ade80',
    lw: 1.0
  };
}

function drawBreachCross(ctx, cx, cy, r, col = '#fecaca') {
  ctx.strokeStyle = col;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cx - r, cy - r);
  ctx.lineTo(cx + r, cy + r);
  ctx.moveTo(cx + r, cy - r);
  ctx.lineTo(cx - r, cy + r);
  ctx.stroke();
}

/**
 * Draw a 4-sector Battleships-style structural silhouette diagram inside box (x, y, w, h).
 * Works cleanly for both `vehicle` (top-down armor schematic) and `strongpoint` (dugout schematic).
 */
export function drawDamageSilhouetteDiagram(ctx, unitOrRecord, opts = {}) {
  if (!ctx || !unitOrRecord) return;
  const {
    x = 0,
    y = 0,
    w = 64,
    h = 56,
    highlightSectorIdx = -1,
    flashSectorIdx = -1,
    flashAlpha = 0,
    showNumbers = false
  } = opts;

  const rec = unitOrRecord.sectors ? unitOrRecord : damageTracker.getRecord(unitOrRecord);
  if (!rec) return;
  const sectors = rec.sectors || [0, 0, 0, 0];
  const anyDamaged = sectors.some((s) => s > NODE_INTACT);

  ctx.save();
  ctx.translate(x + w * 0.5, y + h * 0.5);
  const sx = w / 68;
  const sy = h / 60;
  ctx.scale(sx, sy);

  // Subtle tactical grid crosshair behind diagram
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(-30, 0); ctx.lineTo(30, 0);
  ctx.moveTo(0, -26); ctx.lineTo(0, 26);
  ctx.stroke();

  if (rec.archetype === 'vehicle') {
    // ── Top-Down Armored Vehicle Schematic (Nose UP) ──
    // Sector 1: Left & Right Tracks / Side Skirts (Ходовая и бортовые экраны)
    const cFlank = getSectorColors(
      sectors[1],
      highlightSectorIdx === 1,
      flashSectorIdx === 1 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cFlank.fill;
    ctx.strokeStyle = cFlank.stroke;
    ctx.lineWidth = cFlank.lw;
    // Left flank skirt
    ctx.beginPath();
    ctx.rect(-23, -18, 8, 36);
    ctx.rect(15, -18, 8, 36);
    ctx.fill();
    ctx.stroke();
    // Track tread ticks
    ctx.strokeStyle = 'rgba(10, 14, 18, 0.5)';
    ctx.lineWidth = 0.8;
    for (let ty = -14; ty <= 14; ty += 5.5) {
      ctx.beginPath();
      ctx.moveTo(-23, ty); ctx.lineTo(-15, ty);
      ctx.moveTo(15, ty); ctx.lineTo(23, ty);
      ctx.stroke();
    }
    if (sectors[1] === NODE_DESTROYED) {
      const sideX = rec.flankSide === 'left' ? -19 : 19;
      drawBreachCross(ctx, sideX, 0, 3.4);
    }

    // Sector 0: Front Glacis / VLD (Лоб / ВЛД)
    const cFront = getSectorColors(
      sectors[0],
      highlightSectorIdx === 0,
      flashSectorIdx === 0 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cFront.fill;
    ctx.strokeStyle = cFront.stroke;
    ctx.lineWidth = cFront.lw;
    ctx.beginPath();
    ctx.moveTo(-14, -10);
    ctx.lineTo(-12, -23);
    ctx.lineTo(12, -23);
    ctx.lineTo(14, -10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (sectors[0] === NODE_DESTROYED) drawBreachCross(ctx, 0, -16.5, 3.2);

    // Sector 3: Rear Engine Deck / MTO (Корма / МТО)
    const cRear = getSectorColors(
      sectors[3],
      highlightSectorIdx === 3,
      flashSectorIdx === 3 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cRear.fill;
    ctx.strokeStyle = cRear.stroke;
    ctx.lineWidth = cRear.lw;
    ctx.beginPath();
    ctx.rect(-14, 10, 28, 13);
    ctx.fill();
    ctx.stroke();
    // Engine louver bars
    ctx.strokeStyle = 'rgba(15, 20, 26, 0.55)';
    ctx.lineWidth = 0.85;
    for (let lx = -9; lx <= 9; lx += 6) {
      ctx.beginPath(); ctx.moveTo(lx, 12.5); ctx.lineTo(lx, 20.5); ctx.stroke();
    }
    if (sectors[3] === NODE_DESTROYED) drawBreachCross(ctx, 0, 16.5, 3.2);

    // Sector 2: Central Turret / Optics / Main Gun (Башня / Оптика)
    const cTurret = getSectorColors(
      sectors[2],
      highlightSectorIdx === 2,
      flashSectorIdx === 2 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cTurret.fill;
    ctx.strokeStyle = cTurret.stroke;
    ctx.lineWidth = cTurret.lw;
    ctx.beginPath();
    ctx.moveTo(-9, -8);
    ctx.lineTo(9, -8);
    ctx.lineTo(11, 4);
    ctx.lineTo(7, 9);
    ctx.lineTo(-7, 9);
    ctx.lineTo(-11, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Gun barrel pointing upward
    ctx.strokeStyle = cTurret.stroke;
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(0, -8); ctx.lineTo(0, -27); ctx.stroke();
    if (sectors[2] === NODE_DESTROYED) drawBreachCross(ctx, 0, 0.5, 3.6);

    if (showNumbers) {
      ctx.font = 'bold 7px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      if (sectors[0] !== NODE_DESTROYED) ctx.fillText('1', 0, -16);
      if (sectors[1] !== NODE_DESTROYED) ctx.fillText('2', 19, 0);
      if (sectors[2] !== NODE_DESTROYED) ctx.fillText('3', 0, 1);
      if (sectors[3] !== NODE_DESTROYED) ctx.fillText('4', 0, 16.5);
    }
  } else {
    // ── Strongpoint / Dugout 4-Node Tactical Schematic ──
    // Sector 0: Curved Front Sandbag Parapet (Бруствер и мешки)
    const cPar = getSectorColors(
      sectors[0],
      highlightSectorIdx === 0,
      flashSectorIdx === 0 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cPar.fill;
    ctx.strokeStyle = cPar.stroke;
    ctx.lineWidth = cPar.lw;
    ctx.beginPath();
    ctx.moveTo(-24, -6);
    ctx.quadraticCurveTo(0, -25, 24, -6);
    ctx.lineTo(20, 0);
    ctx.quadraticCurveTo(0, -14, -20, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (sectors[0] === NODE_DESTROYED) drawBreachCross(ctx, 0, -14, 3.2);

    // Sector 2: Central Dugout / Crew Shelter (Укрытие расчёта)
    const cShel = getSectorColors(
      sectors[2],
      highlightSectorIdx === 2,
      flashSectorIdx === 2 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cShel.fill;
    ctx.strokeStyle = cShel.stroke;
    ctx.lineWidth = cShel.lw;
    ctx.beginPath();
    ctx.rect(-14, -4, 28, 16);
    ctx.fill();
    ctx.stroke();
    // Timber roof lines
    ctx.strokeStyle = 'rgba(15, 20, 26, 0.45)';
    ctx.lineWidth = 0.8;
    for (let ly = -1; ly <= 9; ly += 4) {
      ctx.beginPath(); ctx.moveTo(-12, ly); ctx.lineTo(12, ly); ctx.stroke();
    }
    if (sectors[2] === NODE_DESTROYED) drawBreachCross(ctx, 0, 4, 3.5);

    // Sector 1: Comms Mast / Weapon Emplacement (Мачта / Орудие — bottom-left)
    const cMast = getSectorColors(
      sectors[1],
      highlightSectorIdx === 1,
      flashSectorIdx === 1 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cMast.fill;
    ctx.strokeStyle = cMast.stroke;
    ctx.lineWidth = cMast.lw;
    ctx.beginPath();
    ctx.arc(-16, 17, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (sectors[1] === NODE_DESTROYED) {
      drawBreachCross(ctx, -16, 17, 3.0);
    } else {
      ctx.strokeStyle = cMast.stroke;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-16, 21); ctx.lineTo(-16, 12);
      ctx.moveTo(-19, 14); ctx.lineTo(-13, 14);
      ctx.stroke();
    }

    // Sector 3: Field Ammo Crate / Generator (Полевой БК / Генератор — bottom-right)
    const cAmmo = getSectorColors(
      sectors[3],
      highlightSectorIdx === 3,
      flashSectorIdx === 3 ? flashAlpha : 0,
      anyDamaged
    );
    ctx.fillStyle = cAmmo.fill;
    ctx.strokeStyle = cAmmo.stroke;
    ctx.lineWidth = cAmmo.lw;
    ctx.beginPath();
    ctx.rect(7, 11, 16, 12);
    ctx.fill();
    ctx.stroke();
    if (sectors[3] === NODE_DESTROYED) drawBreachCross(ctx, 15, 17, 3.0);

    if (showNumbers) {
      ctx.font = 'bold 7px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8fafc';
      if (sectors[0] !== NODE_DESTROYED) ctx.fillText('1', 0, -14);
      if (sectors[1] !== NODE_DESTROYED) ctx.fillText('2', -16, 17);
      if (sectors[2] !== NODE_DESTROYED) ctx.fillText('3', 0, 4);
      if (sectors[3] !== NODE_DESTROYED) ctx.fillText('4', 15, 17);
    }
  }

  ctx.restore();
}

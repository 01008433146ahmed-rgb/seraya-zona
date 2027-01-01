// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — HoMM3-Inspired Turn Loop HUD & Step Trail
// Pure UI/presentation helper module (ZERO mutations to src/core/):
//   1. Field HQ as "Castle" (`1/1 Order per Turn` + finite `HQ Supply Budget`
//      with clear costs for Satellite, Artillery & Cruise Missile).
//   2. Dual Squad Flasks ("Ходилка" emerald AP segments + "Мана" cobalt Ammo/Battery)
//      + Multi-Turn 3D "Boot" Chevron Trail (green = this turn, translucent grey =
//      next turn) + Context Tip Emblem (`Штурм дома +35%`, `Прицел с уроном`, `Подбор схрона`).
//   3. "Anti-Grail" Spawn Guard: isolates turn-burning `Окопаться / Муштра` into a
//      quiet lower utility row and requires double-confirmation when a full-AP squad
//      stands exposed in the starting spawn stack!
// ═══════════════════════════════════════════════════════════════════════════

import { GAME_CONSTANTS, UNIT_TYPES, getUnitType } from '../core/config.js?v=6fe11027e5cb';
import { getTile, getUnitAt, getAliveUnits, isInBounds } from '../core/state.js?v=6fe11027e5cb';
import { MapEngine } from '../core/map.js?v=6fe11027e5cb';
import { CombatSystem } from '../core/combat.js?v=6fe11027e5cb';

export const HQ_ORDER_COSTS = {
  hq_satellite: 15,
  hq_artillery: 45,
  hq_missile: 65,
  hq_resupply: 0
};

export const HQ_SUPPLY_PER_TURN = 0;

export function getHqSupplyPerTurn(state) {
  return Number.isFinite(state?.hqSupplyPerTurn) ? state.hqSupplyPerTurn : HQ_SUPPLY_PER_TURN;
}

const hommRegistry = new WeakMap();

function computeInitialSupplyBudget(state) {
  if (!state) return 140;
  if (Number.isFinite(state.hqSupplyBudget)) return state.hqSupplyBudget;
  if (state.scenario?.isTutorial) return 150;
  const scId = state.scenarioId || '';
  if (scId === 'bakhmut' || scId === 'mariupol' || scId === 'avdiivka') return 150;
  if (scId === 'free_battle') return 160;
  return 140;
}

/**
 * Retrieve or initialize HoMM HQ Castle turn-slot & supply treasury for a match state.
 */
export function getHommHqState(state) {
  if (!state || typeof state !== 'object') {
    return { ordersLeft: 1, maxOrdersPerTurn: 1, supplyPoints: 140, maxSupplyPoints: 140, lastResetTurn: 1, ordersUsedTotal: 0 };
  }
  let rec = hommRegistry.get(state);
  if (!rec) {
    const budget = computeInitialSupplyBudget(state);
    rec = {
      ordersLeft: 1,
      maxOrdersPerTurn: 1,
      supplyPoints: budget,
      maxSupplyPoints: budget,
      lastResetTurn: state.turn || 1,
      ordersUsedTotal: 0
    };
    hommRegistry.set(state, rec);
  }
  // Auto-refresh 1/1 HQ Castle slot whenever a new player turn begins!
  const curTurn = state.turn || 1;
  if (rec.lastResetTurn !== curTurn && state.activeTeam === 'player') {
    rec.ordersLeft = rec.maxOrdersPerTurn;
    rec.lastResetTurn = curTurn;
  }
  return rec;
}

export function resetHommHqTurnSlot(state) {
  const rec = getHommHqState(state);
  rec.ordersLeft = rec.maxOrdersPerTurn;
  rec.lastResetTurn = state?.turn || 1;
  return rec;
}

export function getHqOrderCost(supportId) {
  return HQ_ORDER_COSTS[supportId] ?? 35;
}

/**
 * Check whether `supportId` is allowed in the active 5-Tact conveyor phase.
 * Step 6.1: HQ Support (Satellite, Artillery, Missile) is decoupled from Tact number
 * and available from Turn 1 in ANY tact as long as supply budget, turn slot & cooldown allow.
 */
export function isHommHqAllowedInTact(supportId, tactOpts = null) {
  return Boolean(supportId);
}

/**
 * Check whether the Field HQ Castle can issue `supportId` this turn:
 * requires 1/1 turn slot available + enough HQ Supply Points + core cooldown/charges ready
 * + allowed in the active 5-Tact conveyor window (if active).
 */
export function canIssueHommHqOrder(state, supportId, tactOpts = null) {
  if (!state || state.activeTeam !== 'player' || state.over) return false;
  if (supportId === 'hq_resupply' || supportId === 'hq_satellite') {
    return CombatSystem.canUseHqSupport(state, 'player', supportId);
  }
  if (!isHommHqAllowedInTact(supportId, tactOpts)) return false;
  const rec = getHommHqState(state);
  if (rec.ordersLeft < 1) return false;
  const cost = getHqOrderCost(supportId);
  if (rec.supplyPoints < cost) return false;
  return CombatSystem.canUseHqSupport(state, 'player', supportId);
}

/**
 * Consume the 1/1 HQ Castle turn slot and deduct HQ Supply Points after a successful HQ support strike/scan.
 */
export function consumeHommHqOrder(state, supportId) {
  const rec = getHommHqState(state);
  if (supportId === 'hq_resupply' || supportId === 'hq_satellite') {
    return { ...rec, spent: 0 };
  }
  const cost = getHqOrderCost(supportId);
  rec.ordersLeft = Math.max(0, rec.ordersLeft - 1);
  rec.supplyPoints = Math.max(0, rec.supplyPoints - cost);
  rec.ordersUsedTotal += 1;
  return { ...rec, spent: cost };
}

/**
 * Grant bonus HQ Supply Points & optionally accelerate HQ cooldowns (e.g. from Emerald Recon Terminal pickup!).
 */
export function grantHommHqSupply(state, amount = 35, reduceCooldowns = 0) {
  const rec = getHommHqState(state);
  rec.supplyPoints = Math.min(rec.maxSupplyPoints + 60, rec.supplyPoints + Math.max(0, amount));
  if (reduceCooldowns > 0 && state?.hqSupport?.player) {
    for (const slot of Object.values(state.hqSupport.player)) {
      if (slot && typeof slot.cooldownLeft === 'number' && slot.cooldownLeft > 0) {
        slot.cooldownLeft = Math.max(0, slot.cooldownLeft - reduceCooldowns);
      }
    }
  }
  return rec;
}

/**
 * Export/Import serializable snapshot so Undo [Z] and Save/Continue preserve exact HQ budget & slot!
 */
export function exportHommHqSnapshot(state) {
  const rec = getHommHqState(state);
  return { ...rec };
}

export function restoreHommHqSnapshot(state, snap) {
  if (!state || !snap) return;
  hommRegistry.set(state, {
    ordersLeft: snap.ordersLeft ?? 1,
    maxOrdersPerTurn: snap.maxOrdersPerTurn ?? 1,
    supplyPoints: snap.supplyPoints ?? 140,
    maxSupplyPoints: snap.maxSupplyPoints ?? 140,
    lastResetTurn: snap.lastResetTurn ?? (state.turn || 1),
    ordersUsedTotal: snap.ordersUsedTotal ?? 0
  });
}

// ── 2. Dual Squad Flasks ("Ходилка" Walk AP + "Мана" Ammo/Battery) ──────────

export function computeUnitFlaskMetrics(u) {
  if (!u) return null;
  const def = UNIT_TYPES[u.typeId] || getUnitType(u.typeId);
  if (!def || def.staticObj) return null;

  const maxWalk = Math.max(1, Math.min(6, Math.round(u.maxAp || def.ap || 2)));
  const curWalk = u.acted && def.oneShot ? 0 : Math.max(0, Math.min(maxWalk, Math.floor((u.ap || 0) + 0.001)));

  let curMana = 0;
  let maxMana = 0;
  let manaKind = 'ammo';
  if (u.maxAmmo != null && u.maxAmmo > 0) {
    maxMana = Math.min(6, u.maxAmmo);
    curMana = Math.round((Math.max(0, u.ammo ?? 0) / u.maxAmmo) * maxMana);
    if ((u.ammo ?? 0) > 0 && curMana === 0) curMana = 1;
    manaKind = 'ammo';
  } else if (u.maxBattery != null && u.maxBattery > 0) {
    maxMana = Math.min(6, u.maxBattery);
    curMana = Math.round((Math.max(0, u.battery ?? 0) / u.maxBattery) * maxMana);
    if ((u.battery ?? 0) > 0 && curMana === 0) curMana = 1;
    manaKind = 'battery';
  } else if (u.resupplyCharges != null) {
    maxMana = Math.max(1, Math.min(6, u.maxResupplyCharges ?? 4));
    curMana = Math.max(0, Math.min(maxMana, u.resupplyCharges));
    manaKind = 'supply';
  } else if ((def.damage || 0) > 0) {
    // Rifle / assault / sapper squads: show 3-segment tactical magazine/salvo flask!
    maxMana = 3;
    curMana = u.status === 'out_of_supply' ? 1 : (u.acted ? 2 : 3);
    manaKind = 'ammo';
  }

  return {
    curWalk,
    maxWalk,
    walkFrac: curWalk / Math.max(1, maxWalk),
    curMana,
    maxMana,
    manaFrac: maxMana > 0 ? curMana / maxMana : 0,
    hasMana: maxMana > 0,
    manaKind
  };
}

// ── 3. HoMM Multi-Turn Step Trail ("Сапожки": Green This Turn + Grey Next Turn + Tip Context) ──

/**
 * Compute shortest multi-turn path from `unit` to hovered `(tx, ty)` up to 2 turns of movement,
 * tagging each step as `thisTurn` (green boot chevron) or `nextTurn` (translucent grey boot chevron),
 * plus the contextual action emblem at the tip (`assault_bldg`, `attack`, `pickup`, `trench`, `move`)!
 */
export function computeHoMMStepTrail(state, unit, tx, ty, opts = {}) {
  if (!state || !state.grid || !unit || !unit.alive || unit.team !== 'player') return null;
  if (!isInBounds(state, tx, ty)) return null;
  if (tx === unit.x && ty === unit.y) return null;

  const def = UNIT_TYPES[unit.typeId] || getUnitType(unit.typeId);
  if (!def || def.staticObj) return null;

  const fog = state.fog?.player;
  const hoverEnemy = getUnitAt(state, tx, ty);
  const isVisibleEnemy = Boolean(
    hoverEnemy &&
    hoverEnemy.alive &&
    hoverEnemy.team !== 'player' &&
    (hoverEnemy.spotted || (fog?.[ty]?.[tx] === 0 && hoverEnemy.concealedFor?.player !== true))
  );

  // Case A: Direct in-range attack on a visible enemy from current position!
  if (isVisibleEnemy && !unit.acted) {
    const pv = CombatSystem.previewAttack(state, unit, tx, ty);
    if (pv && pv.valid) {
      return {
        steps: [],
        path: [{ x: unit.x, y: unit.y }, { x: tx, y: ty }],
        tip: {
          x: tx,
          y: ty,
          kind: 'attack',
          expectedDamage: Math.round(pv.expectedDamage || 0),
          isLethal: Boolean(pv.isLethal)
        }
      };
    }
  }

  // Determine destination tile (if hovering a visible enemy out of range, path to best firing/adjacent tile!)
  let goalX = tx;
  let goalY = ty;
  let attackTargetAfterMove = null;
  if (isVisibleEnemy) {
    attackTargetAfterMove = hoverEnemy;
    let bestAdj = null;
    let bestDist = Infinity;
    const maxR = Math.max(1, def.range || 1);
    const minR = def.minRange || 0;
    for (let gy = Math.max(0, ty - maxR); gy <= Math.min(state.height - 1, ty + maxR); gy++) {
      for (let gx = Math.max(0, tx - maxR); gx <= Math.min(state.width - 1, tx + maxR); gx++) {
        const dToE = Math.abs(gx - tx) + Math.abs(gy - ty);
        if (dToE < minR || dToE > maxR) continue;
        if (getUnitAt(state, gx, gy) && (gx !== unit.x || gy !== unit.y)) continue;
        if (!Number.isFinite(MapEngine.getMoveCost(state, unit, gx, gy))) continue;
        const dFromU = Math.hypot(gx - unit.x, gy - unit.y);
        if (dFromU < bestDist) {
          bestDist = dFromU;
          bestAdj = { x: gx, y: gy };
        }
      }
    }
    if (!bestAdj) return null;
    goalX = bestAdj.x;
    goalY = bestAdj.y;
  } else {
    // Cannot stop on another unit
    const occ = getUnitAt(state, goalX, goalY);
    if (occ && occ.alive && occ.team === 'player') return null;
    if (!Number.isFinite(MapEngine.getMoveCost(state, unit, goalX, goalY))) return null;
  }

  // Fast Dijkstra from (unit.x, unit.y) to (goalX, goalY) up to 2.5 turns of AP
  const curAp = Math.max(0, unit.ap || 0);
  const nextTurnAp = Math.max(1, unit.maxAp || def.ap || 2);
  const maxBudget = curAp + nextTurnAp * 1.65;

  const W = state.width;
  const H = state.height;
  const distArr = new Float64Array(W * H);
  const prevArr = new Int32Array(W * H);
  distArr.fill(Infinity);
  prevArr.fill(-1);

  const startIdx = unit.y * W + unit.x;
  const goalIdx = goalY * W + goalX;
  distArr[startIdx] = 0;

  // Compact binary-free open queue (grid is ~14x12 to 22x16 = max 352 cells -> < 0.05ms!)
  const open = [startIdx];
  const visited = new Uint8Array(W * H);

  while (open.length > 0) {
    let bestPos = 0;
    let bestCost = distArr[open[0]];
    for (let i = 1; i < open.length; i++) {
      const c = distArr[open[i]];
      if (c < bestCost) {
        bestCost = c;
        bestPos = i;
      }
    }
    const uIdx = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();

    if (visited[uIdx]) continue;
    visited[uIdx] = 1;
    if (uIdx === goalIdx) break;
    if (bestCost >= maxBudget) continue;

    const ux = uIdx % W;
    const uy = (uIdx - ux) / W;

    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = ux + dx;
      const ny = uy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nIdx = ny * W + nx;
      if (visited[nIdx]) continue;

      // Check unit blocking (visible units block passing except own start)
      const blocker = getUnitAt(state, nx, ny);
      if (blocker && blocker.alive) {
        const blkVis = blocker.team === 'player' || blocker.spotted || fog?.[ny]?.[nx] === 0;
        if (blkVis && blocker.team !== unit.team) continue;
        if (blocker.team === unit.team && nIdx === goalIdx) continue;
      }

      const stepCost = MapEngine.getMoveCost(state, unit, nx, ny);
      if (!Number.isFinite(stepCost)) continue;
      const nc = bestCost + stepCost;
      if (nc <= maxBudget && nc < distArr[nIdx]) {
        distArr[nIdx] = nc;
        prevArr[nIdx] = uIdx;
        open.push(nIdx);
      }
    }
  }

  if (!Number.isFinite(distArr[goalIdx])) return null;

  // Reconstruct tile chain
  const rawChain = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const cx = cur % W;
    const cy = (cur - cx) / W;
    rawChain.push({ x: cx, y: cy, cumCost: distArr[cur] });
    cur = prevArr[cur];
  }
  rawChain.reverse();
  if (rawChain.length < 2) return null;

  const steps = [];
  let hasNextTurnSteps = false;
  for (let i = 1; i < rawChain.length; i++) {
    const prev = rawChain[i - 1];
    const pt = rawChain[i];
    const thisTurn = pt.cumCost <= curAp + 0.01 && curAp >= 1;
    if (!thisTurn) hasNextTurnSteps = true;
    steps.push({
      x: pt.x,
      y: pt.y,
      fromX: prev.x,
      fromY: prev.y,
      yaw: Math.atan2(-(pt.y - prev.y), pt.x - prev.x),
      cumCost: pt.cumCost,
      thisTurn
    });
  }

  // Determine Contextual Tip Emblem
  const pickupFinder = typeof opts.getPickupAt === 'function' ? opts.getPickupAt : null;
  const pickupHere = pickupFinder ? pickupFinder(goalX, goalY) : null;
  const destTile = getTile(state, goalX, goalY);
  const dType = destTile?.type || 'grass';

  let tip = { x: goalX, y: goalY, kind: hasNextTurnSteps ? 'next_turn' : 'move' };
  if (attackTargetAfterMove) {
    const estDmg = Math.max(10, Math.round((def.damage || 35) * 0.85));
    tip = {
      x: attackTargetAfterMove.x,
      y: attackTargetAfterMove.y,
      kind: 'attack',
      expectedDamage: estDmg,
      thisTurnAttack: !hasNextTurnSteps && curAp - distArr[goalIdx] >= (GAME_CONSTANTS.ATTACK_AP_COST || 1)
    };
  } else if (pickupHere) {
    tip = {
      x: goalX,
      y: goalY,
      kind: 'pickup',
      pickupType: pickupHere.kind
    };
  } else if ((def.chassis === 'foot' || unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber') && (dType === 'building' || dType === 'ruins')) {
    const garrison = getUnitAt(state, goalX, goalY);
    const hasEnemyGarrison = Boolean(
      garrison &&
      garrison.alive &&
      garrison.team !== 'player' &&
      (garrison.spotted || state.fog?.player?.[goalY]?.[goalX] === 0)
    );
    tip = {
      x: goalX,
      y: goalY,
      kind: hasEnemyGarrison ? 'assault_bldg' : 'occupy_bldg',
      terrainType: dType,
      hasEnemyGarrison,
      coverBonusPct: dType === 'ruins'
        ? Math.round((GAME_CONSTANTS.URBAN_RANGED_COVER_RUINS || 0.65) * 100)
        : Math.round((GAME_CONSTANTS.URBAN_RANGED_COVER_BUILDING || 0.70) * 100)
    };
  } else if ((def.chassis === 'foot' || unit.typeId === 'fpv' || unit.typeId === 'fpv_fiber') && (dType === 'trench' || dType === 'bunker')) {
    tip = {
      x: goalX,
      y: goalY,
      kind: 'trench',
      coverBonusPct: 25
    };
  }

  return {
    steps,
    path: rawChain.map((p) => ({ x: p.x, y: p.y })),
    hasNextTurnSteps,
    totalCost: distArr[goalIdx],
    tip
  };
}

// ── 4. "Anti-Grail" Protection for Turn-Burning `Окопаться / Муштра` ─────────

const COVER_TERRAIN_SET = new Set(['building', 'ruins', 'trench', 'bunker', 'crater', 'forest']);

/**
 * Returns true if `unit` has FULL movement points (`ap >= maxAp`) and is standing exposed
 * in the rear/spawn stack outside cover — where clicking `Окопаться / Муштра` by mistake
 * wastes the squad's entire turn on respawn!
 */
export function shouldRequireAntiGrailConfirm(state, unit) {
  if (!state || !unit || !unit.alive || unit.team !== 'player') return false;
  // Never block explicit Training Ground Step 4 drill lesson!
  if (state.scenarioId === 'training_ground') return false;

  const def = UNIT_TYPES[unit.typeId] || getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;

  const maxAp = unit.maxAp || def.ap || 2;
  const hasFullSteps = (unit.ap || 0) >= maxAp - 0.01 && !unit.moved;
  if (!hasFullSteps) return false;

  if (unit.entrenched) return false;
  const tile = getTile(state, unit.x, unit.y);
  if (tile && (COVER_TERRAIN_SET.has(tile.type) || tile.hasWreck)) {
    return false;
  }

  // Check if in starting spawn stack (Turn 1–2, near friendly HQ, or clustered with >=2 allies)
  if ((state.turn || 1) <= 2) return true;

  const allies = getAliveUnits(state, 'player');
  const hq = allies.find((a) => a.typeId === 'hq_bunker');
  if (hq && (Math.abs(unit.x - hq.x) + Math.abs(unit.y - hq.y)) <= 4) {
    return true;
  }
  const adjAllies = allies.filter(
    (a) => a.uid !== unit.uid && Math.abs(a.x - unit.x) + Math.abs(a.y - unit.y) <= 2
  );
  return adjAllies.length >= 2;
}

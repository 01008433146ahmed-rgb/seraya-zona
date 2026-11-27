// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — UI Interaction & 1-Click Guide Validator
// Single source of truth for:
//   1) Special ability ground range overlays (Recon UAV, RER, Supply Truck, Sappers)
//   2) Direct 1-click special ability execution on non-combat / support units
//   3) Strict 1-click reachability validation for Advisor ("Подсказка штаба")
//      and 3D/2D Step-1/Step-2 arrows (2-step approach -> final target sync).
// Pure presentation/UI helper layer (ZERO edits to src/core/).
// ═══════════════════════════════════════════════════════════════════════════

import { GAME_CONSTANTS, getUnitType } from '../core/config.js';
import { getTile, getUnitAt, getUnitById, getAliveUnits, isInBounds } from '../core/state.js';
import { MapEngine } from '../core/map.js';
import { CombatSystem } from '../core/combat.js';

export function getReconCastRange(state, unit) {
  if (!unit) return 0;
  const def = getUnitType(unit.typeId);
  if (!def) return 0;
  const ab = def.abilities || [];
  if (ab.includes('global_recon') || def.id === 'sat') return 99;
  if (ab.includes('sigint_scan') || def.id === 'rer_station') {
    const base = def.rerRadius || 9;
    const bonus = state?.commander?.rerRadiusBonus || 0;
    return base + bonus;
  }
  if (ab.includes('recon_drone') || (def.reconRadius || 0) > 0) {
    let r = Math.max(7, (def.vision || 5) + 3); // 8 tiles base for Recon UAV (covers tactical front realistically!)
    if ((unit.traits || []).includes('uav_master')) r += 1;
    if (state?.weather === 'fog_wind') r = Math.max(6, r - 1);
    return r;
  }
  return 0;
}

export function getReconRevealRadius(state, unit) {
  const def = unit ? getUnitType(unit.typeId) : null;
  if (!def) return 4;
  if (def.id === 'rer_station') return def.rerRadius || 9;
  let r = def.reconRadius || GAME_CONSTANTS.RECON_REVEAL_RADIUS_FALLBACK || 4;
  if ((unit.traits || []).includes('uav_master')) r += 1;
  if (state?.weather === 'fog_wind' && def.id !== 'sat') r = Math.max(2, r - 1);
  return r;
}

export function allyNeedsResupply(ally) {
  if (!ally || !ally.alive) return false;
  const lowAmmo = ally.maxAmmo != null && (ally.ammo ?? ally.maxAmmo) < ally.maxAmmo;
  const lowBat = ally.maxBattery != null && (ally.battery ?? ally.maxBattery) < ally.maxBattery;
  const outSup = ally.inSupply === false;
  return Boolean(lowAmmo || lowBat || outSup);
}

/**
 * True for unarmed Recon UAVs (`rec` / `uav`) which illuminate targets (+20% accuracy/damage for allies)
 * and NEVER fire direct weapons (`range === 0`, `damage === 0`).
 */
export function isUnarmedReconScout(unitOrType) {
  const typeId = typeof unitOrType === 'string' ? unitOrType : unitOrType?.typeId;
  if (!typeId) return false;
  const def = getUnitType(typeId);
  if (!def) return false;
  if ((def.damage || 0) > 0) return false;
  const ab = def.abilities || [];
  return typeId === 'rec' || typeId === 'uav' || ab.includes('recon_drone');
}

/**
 * Dedicated Recon Drone (`rec`/`uav`) enemy-click resolver:
 *   - NEVER emits a combat weapon range error (`range 0-0`)!
 *   - If enemy is already inside illumination radius -> `{ kind: 'already_illuminated' }`
 *   - If enemy is farther & drone has AP/moves -> picks safest reachable tile on the boundary of illumination (`{ kind: 'fly_to_illuminate', tile }`)
 *   - Otherwise -> `{ kind: 'cannot_reach_illum' }`
 */
export function resolveReconDroneEnemyClick(state, unit, targetEnemy) {
  if (!state || !unit || !unit.alive || !targetEnemy || !targetEnemy.alive) return null;
  if (!isUnarmedReconScout(unit)) return null;
  const def = getUnitType(unit.typeId);
  const illumRadius = Math.max(3, def?.vision || 5);
  const dist = Math.abs(unit.x - targetEnemy.x) + Math.abs(unit.y - targetEnemy.y);

  if (dist <= illumRadius) {
    return { kind: 'already_illuminated', dist, illumRadius };
  }

  // Try to fly onto the safest reachable tile on the boundary of the illumination radius
  const reach = MapEngine.getReachableTiles(state, unit) || [];
  let bestBoundary = null;
  let bestBoundaryScore = -Infinity;
  let bestApproach = null;
  let bestApproachScore = -Infinity;

  for (let i = 0; i < reach.length; i++) {
    const r = reach[i];
    const dToEnemy = Math.abs(r.x - targetEnemy.x) + Math.abs(r.y - targetEnemy.y);
    if (dToEnemy <= illumRadius) {
      // Prefer safe outer edge of illumination (dToEnemy close to illumRadius, at least 2 tiles away from enemy)
      const safety = dToEnemy >= 2 ? 20 + dToEnemy * 4 : dToEnemy * 2;
      const costPen = (r.cost || 1) * 1.5;
      const sc = safety - costPen;
      if (sc > bestBoundaryScore) {
        bestBoundaryScore = sc;
        bestBoundary = r;
      }
    } else if (dToEnemy < dist) {
      const sc = (dist - dToEnemy) * 10 - (r.cost || 1) * 1.2;
      if (sc > bestApproachScore) {
        bestApproachScore = sc;
        bestApproach = r;
      }
    }
  }

  if (bestBoundary) {
    return { kind: 'fly_to_illuminate', tile: bestBoundary, reachesBoundary: true, dist, illumRadius };
  }
  if (bestApproach) {
    return { kind: 'fly_to_illuminate', tile: bestApproach, reachesBoundary: false, dist, illumRadius };
  }
  return { kind: 'cannot_reach_illum', dist, illumRadius };
}

/**
 * Compute visible special-ability ground envelope (cyan/teal dashed border + subtle tint)
 * whenever a Recon UAV, RER Station, Supply Truck, or Sapper squad is selected.
 */
export function getUnitSpecialAbilityZone(state, unit) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return null;
  const def = getUnitType(unit.typeId);
  if (!def) return null;
  const ab = def.abilities || [];

  // 1. Recon UAV / Satellite / RER Station
  if (ab.includes('recon_drone') || ab.includes('global_recon') || ab.includes('sigint_scan')) {
    const canAct =
      !unit.acted &&
      (unit.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST &&
      (unit.battery == null || unit.battery > 0) &&
      (unit.ammo == null || unit.ammo > 0);
    const isGlobal = ab.includes('global_recon') || def.id === 'sat';
    if (!canAct) {
      // Unarmed Recon UAV (`rec`/`uav`) STILL radiates its active target-illumination contour (+20% accuracy/damage for allies!)
      if (isUnarmedReconScout(unit)) {
        const illumRadius = Math.max(3, def.vision || 5);
        const tiles = [];
        const borderTiles = [];
        for (let y = Math.max(0, unit.y - illumRadius); y <= Math.min(state.height - 1, unit.y + illumRadius); y++) {
          for (let x = Math.max(0, unit.x - illumRadius); x <= Math.min(state.width - 1, unit.x + illumRadius); x++) {
            const d = Math.abs(x - unit.x) + Math.abs(y - unit.y);
            if (d >= 1 && d <= illumRadius) {
              tiles.push({ x, y });
              const isMapEdge = x === 0 || y === 0 || x === state.width - 1 || y === state.height - 1;
              if (d === illumRadius || (d < illumRadius && isMapEdge)) {
                borderTiles.push({ x, y });
              }
            }
          }
        }
        return {
          kind: 'recon_designator',
          castRange: illumRadius,
          effectRadius: illumRadius,
          isGlobal: false,
          tiles,
          borderTiles,
          targetTiles: []
        };
      }
      return null;
    }
    const castRange = getReconCastRange(state, unit);
    const effectRadius = getReconRevealRadius(state, unit);
    const tiles = [];
    const borderTiles = [];
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const d = Math.abs(x - unit.x) + Math.abs(y - unit.y);
        if (isGlobal || d <= castRange) {
          if (d > 0) tiles.push({ x, y });
          const isMapEdge = x === 0 || y === 0 || x === state.width - 1 || y === state.height - 1;
          if (isGlobal ? isMapEdge : d === castRange || (d < castRange && isMapEdge)) {
            borderTiles.push({ x, y });
          }
        }
      }
    }
    return {
      kind: ab.includes('sigint_scan') ? 'rer' : 'recon',
      castRange,
      effectRadius,
      isGlobal,
      tiles,
      borderTiles,
      targetTiles: []
    };
  }

  // 2. Supply Truck (3-tile cyan/blue dashed supply aura + allies needing ammo/battery)
  if (ab.includes('resupply') || def.id === 'supply_truck') {
    const auraRadius = Math.max(3, def.supplyRadius || 3);
    const activeRadius = def.supplyRadius || 2;
    const tiles = [];
    const borderTiles = [];
    const targetTiles = [];
    const needyAllies = [];
    for (let y = Math.max(0, unit.y - auraRadius); y <= Math.min(state.height - 1, unit.y + auraRadius); y++) {
      for (let x = Math.max(0, unit.x - auraRadius); x <= Math.min(state.width - 1, unit.x + auraRadius); x++) {
        const d = Math.abs(x - unit.x) + Math.abs(y - unit.y);
        if (d >= 1 && d <= auraRadius) {
          tiles.push({ x, y });
          if (d === auraRadius) borderTiles.push({ x, y });
          const ally = getUnitAt(state, x, y);
          const allyDamagedVeh = Boolean(
            ally &&
            ['tnk', 'apc', 'ifv', 'mrl', 'ew'].includes(ally.typeId) &&
            (ally.hp || 0) < Math.floor((ally.maxHp || 1) * (GAME_CONSTANTS.IDLE_RECOVERY_CAP_RATIO ?? 0.80))
          );
          if (ally && ally.alive && ally.team === 'player' && ally.uid !== unit.uid && (allyNeedsResupply(ally) || allyDamagedVeh)) {
            if (d <= activeRadius) {
              targetTiles.push({ x, y, uid: ally.uid });
            }
          }
        }
      }
    }
    const allAllies = getAliveUnits(state, 'player');
    for (let i = 0; i < allAllies.length; i++) {
      const a = allAllies[i];
      if (!a || !a.alive || a.uid === unit.uid || a.typeId === 'supply_truck') continue;
      const dDef = getUnitType(a.typeId);
      if (!dDef || dDef.staticObj) continue;
      const lowAmmo = a.maxAmmo != null && a.maxAmmo > 0 && ((a.ammo ?? a.maxAmmo) / a.maxAmmo) < 0.95;
      const lowBat = a.maxBattery != null && a.maxBattery > 0 && ((a.battery ?? a.maxBattery) / a.maxBattery) < 0.95;
      const damagedVeh = ['tnk', 'apc', 'ifv', 'mrl', 'ew'].includes(a.typeId) && (a.hp || 0) < Math.floor((a.maxHp || 1) * (GAME_CONSTANTS.IDLE_RECOVERY_CAP_RATIO ?? 0.80));
      if (lowAmmo || lowBat || a.inSupply === false || damagedVeh) {
        needyAllies.push({ x: a.x, y: a.y, uid: a.uid });
      }
    }
    return { kind: 'resupply', castRange: auraRadius, effectRadius: auraRadius, isGlobal: false, tiles, borderTiles, targetTiles, needyAllies };
  }

  // 3. Sappers / Engineers (Adjacent disarm mine & repair immobilized armor!)
  const canClearMine = ab.includes('clear_mine') || def.id === 'eng';
  const canRepair = def.id === 'eng' || ab.includes('clear_mine') || ab.includes('build_bunker');
  if (canClearMine || canRepair) {
    const canAct = !unit.acted && (unit.ap || 0) >= 1;
    if (!canAct) return null;
    const tiles = [];
    const borderTiles = [];
    const targetTiles = [];
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      const nx = unit.x + dx;
      const ny = unit.y + dy;
      if (!isInBounds(state, nx, ny)) continue;
      const tile = getTile(state, nx, ny);
      tiles.push({ x: nx, y: ny });
      borderTiles.push({ x: nx, y: ny });
      const ally = getUnitAt(state, nx, ny);
      if (canClearMine && tile?.type === 'minefield') {
        targetTiles.push({ x: nx, y: ny, action: 'engineer_disarm' });
      } else if (canRepair && ally && ally.alive && ally.team === 'player' && ally.status === 'immobilized') {
        targetTiles.push({ x: nx, y: ny, uid: ally.uid, action: 'repair' });
      }
    }
    return { kind: 'engineer', castRange: 1, effectRadius: 0, isGlobal: false, tiles, borderTiles, targetTiles };
  }

  return null;
}

/**
 * Determine whether clicking (tx, ty) in normal mode should immediately trigger
 * a non-combat / support unit's primary special ability (1-click UX without hunting side buttons).
 */
export function resolveDirectAbilityClick(state, unit, tx, ty, guideStep = null) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || !isInBounds(state, tx, ty)) return null;
  const def = getUnitType(unit.typeId);
  if (!def) return null;
  const ab = def.abilities || [];
  const dist = Math.abs(unit.x - tx) + Math.abs(unit.y - ty);
  const clickedUnit = getUnitAt(state, tx, ty);
  const tile = getTile(state, tx, ty);
  const fogged = state.fog?.player?.[ty]?.[tx] === 1;
  const isReachable = (state.highlights?.move || []).some((m) => m.x === tx && m.y === ty);
  const targetEnemy = clickedUnit && clickedUnit.alive && clickedUnit.team !== 'player' ? clickedUnit : null;
  const enemyVisible = Boolean(targetEnemy && (targetEnemy.spotted || (!fogged && targetEnemy.concealedFor?.player !== true)));

  // 1. Recon UAV / Satellite / RER Station — direct recon scan on enemies, fogged tiles, or out-of-move tiles inside castRange!
  if ((ab.includes('recon_drone') || ab.includes('global_recon') || ab.includes('sigint_scan')) && (def.damage || 0) <= 0) {
    const canAct =
      !unit.acted &&
      (unit.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST &&
      (unit.battery == null || unit.battery > 0) &&
      (unit.ammo == null || unit.ammo > 0);
    if (!canAct) return null;
    const castRange = getReconCastRange(state, unit);
    const guideTargetsHere = Boolean(
      guideStep &&
      guideStep.kind === 'recon' &&
      guideStep.unitId === unit.uid &&
      guideStep.toX === tx &&
      guideStep.toY === ty
    );
    // Do NOT intercept clicking another friendly unit (that should select the friend)
    if (clickedUnit && clickedUnit.alive && clickedUnit.team === 'player' && clickedUnit.uid !== unit.uid) {
      return null;
    }
    const wantsRecon = enemyVisible || fogged || !isReachable || guideTargetsHere || (tx === unit.x && ty === unit.y && ab.includes('sigint_scan'));
    if (!wantsRecon) return null;
    if (dist <= castRange) {
      return { action: 'recon', tx, ty, castRange, effectRadius: getReconRevealRadius(state, unit) };
    }
    return { action: 'recon_out_of_range', tx, ty, dist, castRange, need: dist - castRange };
  }

  // 2. Supply Truck — 1-click resupply directly onto a needy ally inside supplyRadius!
  if (ab.includes('resupply') || def.id === 'supply_truck') {
    const castRange = def.supplyRadius || 2;
    if (
      clickedUnit &&
      clickedUnit.alive &&
      clickedUnit.team === 'player' &&
      clickedUnit.uid !== unit.uid &&
      dist >= 1 &&
      dist <= castRange &&
      (unit.ap || 0) >= 1 &&
      (unit.resupplyCharges ?? 0) > 0 &&
      allyNeedsResupply(clickedUnit)
    ) {
      return { action: 'resupply', targetUnit: clickedUnit, tx, ty };
    }
  }

  // 3. Sappers — 1-click disarm adjacent minefield or repair adjacent immobilized ally!
  const canClearMine = ab.includes('clear_mine') || def.id === 'eng';
  const canRepair = def.id === 'eng' || ab.includes('clear_mine') || ab.includes('build_bunker');
  if ((canClearMine || canRepair) && !unit.acted && (unit.ap || 0) >= 1 && dist === 1) {
    if (canClearMine && tile?.type === 'minefield') {
      return { action: 'engineer_disarm', tx, ty };
    }
    if (canRepair && clickedUnit && clickedUnit.alive && clickedUnit.team === 'player' && clickedUnit.status === 'immobilized') {
      return { action: 'repair', targetUnit: clickedUnit, tx, ty };
    }
  }

  return null;
}

function pickBestApproachTile(state, unit, goalX, goalY, preferAttackGoal = false) {
  const reach = MapEngine.getReachableTiles(state, unit) || [];
  if (!reach.length) return null;
  let best = null;
  let bestScore = -Infinity;
  const origDist = Math.abs(unit.x - goalX) + Math.abs(unit.y - goalY);
  for (let i = 0; i < reach.length; i++) {
    const r = reach[i];
    const d = Math.abs(r.x - goalX) + Math.abs(r.y - goalY);
    const tile = getTile(state, r.x, r.y);
    // Avoid stepping blindly onto known mines during approach
    if (tile?.type === 'minefield') continue;
    let sc = (origDist - d) * 20 - d * 2 - (r.cost || 1) * 0.5;
    if (preferAttackGoal) {
      const def = getUnitType(unit.typeId);
      const maxR = def?.range || 1;
      const minR = def?.minRange || 0;
      if (d <= maxR && d >= minR) sc += 35;
    }
    if (tile?.type === 'forest' || tile?.type === 'trench' || tile?.type === 'building') sc += 3;
    if (sc > bestScore) {
      bestScore = sc;
      best = r;
    }
  }
  return best || reach[0];
}

/**
 * Strictly validate any Advisor recommendation so that STEP 2 is ALWAYS 100% executable
 * with ONE valid click right now! If a recommended attack/recon/resupply is currently out
 * of range, automatically converts STEP 2 into an explicit reachable GREEN approach tile
 * ("Сначала подлетите/подойдите ближе сюда"), transitioning cleanly to the final target
 * on the very next frame after arrival.
 */
export function sanitizeGuideStepOneClick(state, step) {
  if (!state || !step || step.kind === 'end_turn' || step.kind === 'toggle_flir') return step;

  const mode = state.activeActionMode || 'normal';

  // HQ support actions: check availability & require button click first if mode not yet armed
  if (step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile') {
    if (!CombatSystem.canUseHqSupport(state, 'player', step.kind)) return null;
    const btnMap = {
      hq_satellite: 'hq-btn-hq_satellite',
      hq_artillery: 'hq-btn-hq_artillery',
      hq_missile: 'hq-btn-hq_missile'
    };
    if (mode !== step.kind) {
      return {
        ...step,
        needsBtnFirst: true,
        highlightBtnId: step.highlightBtnId || btnMap[step.kind]
      };
    }
    return { ...step, needsBtnFirst: false };
  }

  const unit = step.unitId != null ? getUnitById(state, step.unitId) : null;
  if (!unit || !unit.alive || unit.team !== 'player' || unit.embarkedInId != null) return null;
  const uDef = getUnitType(unit.typeId);
  if (!uDef) return null;

  const hasDest = step.toX != null && step.toY != null && isInBounds(state, step.toX, step.toY);

  // 1. Validate ATTACK / FPV strike
  if (step.kind === 'attack' || step.kind === 'fpv') {
    if (!hasDest) return null;
    const bypassLos = Boolean(
      uDef.abilities?.includes('indirect') ||
      uDef.category === 'drone' ||
      uDef.category === 'artillery' ||
      ['fpv', 'fpv_fiber', 'bmb', 'aid', 'crm', 'bal', 'mor', 'mrl'].includes(uDef.id)
    );
    const hasLosOk = bypassLos || MapEngine.hasLos(state, unit.x, unit.y, step.toX, step.toY);
    const pv = hasLosOk ? CombatSystem.previewAttack(state, unit, step.toX, step.toY) : null;
    const validTargets = pv && pv.valid ? (CombatSystem.getValidAttackTargets(state, unit) || []) : [];
    if (pv && pv.valid && validTargets.some((tg) => tg.x === step.toX && tg.y === step.toY)) {
      return { ...step, fromX: unit.x, fromY: unit.y, validatedOneClick: true };
    }
    // Out of range / no LOS right now -> convert ONLY into a strictly verified reachable GREEN approach step!
    const hasAmmo = unit.maxAmmo == null || (unit.ammo ?? 0) > 0;
    const hasBat = unit.maxBattery == null || (unit.battery ?? 0) > 0;
    if (!unit.acted && (unit.ap || 0) >= 1 && hasAmmo && hasBat) {
      const appr = pickBestApproachTile(state, unit, step.toX, step.toY, true);
      if (appr && !getUnitAt(state, appr.x, appr.y)) {
        const apprPath = MapEngine.findPath(state, unit, appr.x, appr.y);
        if (apprPath && apprPath.reachable && apprPath.cost <= (unit.ap || 0) + 1e-6) {
          return {
            ...step,
            kind: 'move',
            isApproachStep: true,
            approachFor: 'attack',
            finalGoal: { x: step.toX, y: step.toY },
            fromX: unit.x,
            fromY: unit.y,
            toX: appr.x,
            toY: appr.y,
            accent: '#4ade80',
            moveKey: 'coach.move_approach',
            whyKey: 'coach.why_approach',
            params: {
              ...(step.params || {}),
              unit: uDef.nameKey,
              x: appr.x,
              y: appr.y,
              gx: step.toX,
              gy: step.toY
            },
            validatedOneClick: true
          };
        }
      }
    }
    return null;
  }

  // 2. Validate RECON scan
  if (step.kind === 'recon') {
    if (!hasDest) return null;
    const canAct =
      !unit.acted &&
      (unit.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST &&
      (unit.battery == null || unit.battery > 0) &&
      (unit.ammo == null || unit.ammo > 0);
    if (!canAct) return null;

    const castRange = getReconCastRange(state, unit);
    const dist = Math.abs(unit.x - step.toX) + Math.abs(unit.y - step.toY);
    if (dist <= castRange) {
      return {
        ...step,
        fromX: unit.x,
        fromY: unit.y,
        castRange,
        validatedOneClick: true
      };
    }
    // Target is outside Recon UAV's real scanner range -> STEP 2 MUST point to reachable GREEN approach tile!
    const appr = pickBestApproachTile(state, unit, step.toX, step.toY, false);
    if (appr) {
      return {
        ...step,
        kind: 'move',
        isApproachStep: true,
        approachFor: 'recon',
        finalGoal: { x: step.toX, y: step.toY },
        fromX: unit.x,
        fromY: unit.y,
        toX: appr.x,
        toY: appr.y,
        accent: '#4ade80',
        moveKey: 'coach.move_approach_recon',
        whyKey: 'coach.why_approach_recon',
        params: {
          ...(step.params || {}),
          unit: uDef.nameKey,
          x: appr.x,
          y: appr.y,
          gx: step.toX,
          gy: step.toY
        },
        validatedOneClick: true
      };
    }
    return null;
  }

  // 3. Validate RESUPPLY
  if (step.kind === 'resupply') {
    if ((unit.ap || 0) < 1 || (unit.resupplyCharges ?? 0) <= 0) return null;
    const targetAlly = step.targetId != null
      ? getUnitById(state, step.targetId)
      : (hasDest ? getUnitAt(state, step.toX, step.toY) : null);
    if (!targetAlly || !targetAlly.alive || targetAlly.team !== 'player' || !allyNeedsResupply(targetAlly)) {
      return null;
    }
    const r = uDef.supplyRadius || 2;
    const dist = Math.abs(unit.x - targetAlly.x) + Math.abs(unit.y - targetAlly.y);
    if (dist <= r) {
      return {
        ...step,
        fromX: unit.x,
        fromY: unit.y,
        toX: targetAlly.x,
        toY: targetAlly.y,
        targetId: targetAlly.uid,
        validatedOneClick: true
      };
    }
    const appr = pickBestApproachTile(state, unit, targetAlly.x, targetAlly.y, false);
    if (appr) {
      return {
        ...step,
        kind: 'move',
        isApproachStep: true,
        approachFor: 'resupply',
        finalGoal: { x: targetAlly.x, y: targetAlly.y },
        fromX: unit.x,
        fromY: unit.y,
        toX: appr.x,
        toY: appr.y,
        accent: '#4ade80',
        moveKey: 'coach.move_approach',
        whyKey: 'coach.why_approach',
        params: { ...(step.params || {}), unit: uDef.nameKey, x: appr.x, y: appr.y },
        validatedOneClick: true
      };
    }
    return null;
  }

  // 4. Validate EW activation
  if (step.kind === 'ew') {
    if (unit.acted || (unit.ap || 0) < 1) return null;
    return { ...step, fromX: unit.x, fromY: unit.y, toX: unit.x, toY: unit.y, validatedOneClick: true };
  }

  // 5. Validate MOVE (strict passability, occupancy & A* path cost <= AP check!)
  if (step.kind === 'move' || step.kind === 'hq_capture' || step.kind === 'truck' || step.kind === 'advance' || step.kind === 'push_range') {
    if (!hasDest) return null;
    if (uDef.staticObj || unit.status === 'immobilized' || (unit.ap || 0) <= 0) return null;
    const reach = MapEngine.getReachableTiles(state, unit) || [];
    if (!reach.length) return null;
    const exact = reach.find((m) => m.x === step.toX && m.y === step.toY);
    if (exact && !getUnitAt(state, exact.x, exact.y)) {
      const pathExact = MapEngine.findPath(state, unit, exact.x, exact.y);
      if (pathExact && pathExact.reachable && pathExact.cost <= (unit.ap || 0) + 1e-6) {
        return { ...step, fromX: unit.x, fromY: unit.y, validatedOneClick: true };
      }
    }
    // Impassable / unreachable target tile MUST be rejected so Advisor switches to a valid unit or end_turn!
    return null;
  }

  return step;
}

/**
 * Compute hover preview tiles for Recon UAV / RER scanner radius around hovered (hx, hy)
 * when hovering inside the unit's special ability cast range.
 */
export function getReconHoverPreviewTiles(state, unit, hx, hy) {
  if (!state || !unit || !isInBounds(state, hx, hy)) return null;
  const zone = getUnitSpecialAbilityZone(state, unit);
  if (!zone || (zone.kind !== 'recon' && zone.kind !== 'rer')) return null;
  const dist = Math.abs(unit.x - hx) + Math.abs(unit.y - hy);
  if (!zone.isGlobal && dist > zone.castRange) return null;
  const r = zone.kind === 'rer' ? 2 : zone.effectRadius;
  const out = [];
  for (let y = Math.max(0, hy - r); y <= Math.min(state.height - 1, hy + r); y++) {
    for (let x = Math.max(0, hx - r); x <= Math.min(state.width - 1, hx + r); x++) {
      if (Math.abs(x - hx) + Math.abs(y - hy) <= r) {
        out.push({ x, y });
      }
    }
  }
  return out;
}

/**
 * Step 9: Deterministic Recon Drone (`rec` / `uav`) hover targeting evaluation for ALL turns (1..N).
 * Always returns reachability, dashed-line status, green reticle footprint & exact fog-tile reveal count:
 *   - 'reveal_fog':       inside recon castRange & will uncover N fog tiles (`РАЗВЕДКА: ВСКРОЕТ N КЛ.`)
 *   - 'already_revealed': inside recon castRange & 0 fogged tiles in footprint (`УЖЕ РАЗВЕДАНО`)
 *   - 'out_of_range':     outside castRange or insufficient AP (`ВНЕ РАДИУСА ОД`)
 */
export function computeReconHoverInfo(state, unit, hx, hy) {
  if (!state || !unit || !unit.alive || unit.team !== 'player' || !isInBounds(state, hx, hy)) return null;
  if (!isUnarmedReconScout(unit)) return null;
  if (unit.x === hx && unit.y === hy) return null;

  const def = getUnitType(unit.typeId);
  const scanRange = getReconCastRange(state, unit);
  const scanRevealRadius = getReconRevealRadius(state, unit);
  const dist = Math.abs(unit.x - hx) + Math.abs(unit.y - hy);
  const hasAp = (unit.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST;
  const canScan = !unit.acted && hasAp && (unit.battery == null || unit.battery > 0);
  const moveReachable = (unit.ap || 0) >= 1 && (state.highlights?.move || []).some((m) => m.x === hx && m.y === hy);

  const inRange = canScan ? dist <= scanRange : moveReachable;
  const revealRadius = canScan ? scanRevealRadius : Math.max(3, def?.vision || 5);
  const castRange = canScan ? scanRange : Math.max(1, Math.floor(unit.ap || 0));

  const fog = state.fog?.player;
  let fogRevealCount = 0;
  const previewTiles = [];
  for (let y = Math.max(0, hy - revealRadius); y <= Math.min(state.height - 1, hy + revealRadius); y++) {
    for (let x = Math.max(0, hx - revealRadius); x <= Math.min(state.width - 1, hx + revealRadius); x++) {
      if (Math.abs(x - hx) + Math.abs(y - hy) <= revealRadius) {
        if (inRange) previewTiles.push({ x, y });
        if (fog?.[y]?.[x] === 1) fogRevealCount++;
      }
    }
  }

  let status = 'out_of_range';
  if (inRange) {
    status = fogRevealCount > 0 ? 'reveal_fog' : 'already_revealed';
  }

  return {
    tx: hx,
    ty: hy,
    fromX: unit.x,
    fromY: unit.y,
    dist,
    castRange,
    revealRadius,
    inRange,
    canAct: canScan || moveReachable,
    fogRevealCount,
    status,
    previewTiles
  };
}

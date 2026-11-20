// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Deterministic 3-Level Tactical AI Commander
// STRICT CORE RULE: 100% deterministic, JSON-serializable queue, zero DOM.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  AI_DIFFICULTIES,
  TERRAIN,
  getUnitType
} from './config.js';
import {
  isInBounds,
  getTile,
  getElevation,
  getUnitAt,
  getAliveUnits,
  addSummaryEvent
} from './state.js';
import { MapEngine } from './map.js';
import { UnitManager } from './units.js';
import { CombatSystem } from './combat.js';

function getUid(unit) {
  return unit ? (unit.uid ?? unit.id) : null;
}

function getTypeDef(unit) {
  if (!unit) return null;
  return getUnitType(unit.typeId || unit.id);
}

function manhattanDist(x1, y1, x2, y2) {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

function getDifficultyProfile(state) {
  return AI_DIFFICULTIES[state?.aiDifficulty] || AI_DIFFICULTIES.medium;
}

function isPlayerUnitKnownToAi(state, pUnit, allowRer = false) {
  if (!pUnit || !pUnit.alive || pUnit.embarkedInId != null) return false;
  if (pUnit.spotted) return true;
  if (allowRer && Array.isArray(state.rerBearings)) {
    const hit = state.rerBearings.some(
      (b) => b && b.team === 'enemy' && ((b.tx === pUnit.x && b.ty === pUnit.y) || (b.bearingX === pUnit.x && b.bearingY === pUnit.y))
    );
    if (hit) return true;
  }
  if (state.fog?.ai?.[pUnit.y]?.[pUnit.x] === 0) {
    return pUnit.concealedFor?.enemy !== true;
  }
  return false;
}

function getKnownPlayerUnits(state, allowRer = false) {
  const playerUnits = getAliveUnits(state, 'player').filter((u) => u.embarkedInId == null);
  const fogReady = Array.isArray(state.fog?.ai) && getAliveUnits(state, 'enemy').some((u) => u.embarkedInId == null && state.fog.ai[u.y]?.[u.x] === 0);
  if (!fogReady) return playerUnits;
  return playerUnits.filter((u) => isPlayerUnitKnownToAi(state, u, allowRer));
}

function getSuspectedPlayerFocalPoint(state) {
  const known = getKnownPlayerUnits(state, true);
  if (known.length > 0) {
    const sx = known.reduce((s, u) => s + u.x, 0) / known.length;
    const sy = known.reduce((s, u) => s + u.y, 0) / known.length;
    return { x: Math.round(sx), y: Math.round(sy) };
  }

  const bearings = (state.rerBearings || []).filter((b) => b && b.team === 'enemy');
  if (bearings.length > 0) {
    return { x: bearings[0].tx ?? bearings[0].bearingX, y: bearings[0].ty ?? bearings[0].bearingY };
  }

  const playerHub = (state.supplyNodes || []).find((n) => n.team === 'player' && n.active !== false);
  if (playerHub) {
    return { x: playerHub.x, y: playerHub.y };
  }

  return { x: Math.floor(state.width / 2), y: Math.max(0, state.height - 2) };
}

function createEmptyQueue(turn) {
  return {
    turn,
    stage: 0,
    done: false,
    stepCount: 0,
    hqSatelliteUsed: false,
    hqStrikeUsed: false,
    processedRecon: [],
    processedEw: [],
    processedFire: [],
    processedResupply: [],
    processedMove: [],
    processedEng: [],
    summary: {
      attackCount: 0,
      attackDamage: 0,
      moveCount: 0,
      trenchCount: 0,
      mineCount: 0,
      ewCount: 0,
      reconCount: 0,
      resupplyCount: 0,
      hqCount: 0
    }
  };
}

/**
 * Reset the deterministic step-by-step AI action queue at the start of the enemy turn.
 * @param {object} state
 * @returns {object}
 */
export function resetAiQueue(state) {
  if (!state) return null;
  state.aiQueue = createEmptyQueue(state.turn);
  return state.aiQueue;
}

function chooseReconCoordinates(state, unit, radius) {
  const unitType = getTypeDef(unit);
  const isRadio = unitType?.controlLink === 'radio';
  const playerEwZones = (state.ewZones || []).filter((z) => z && z.active !== false && z.team === 'player');
  const bearings = (state.rerBearings || []).filter((b) => b && b.team === 'enemy');
  const focal = getSuspectedPlayerFocalPoint(state);

  let bestCoord = null;
  let bestScore = -Infinity;

  for (let y = 1; y < state.height - 1; y += 2) {
    for (let x = 1; x < state.width - 1; x += 2) {
      if (isRadio) {
        const inEw = playerEwZones.some((z) => manhattanDist(x, y, z.x, z.y) <= (z.radius || 4));
        if (inEw) continue;
      }

      let fogCount = 0;
      let coverInterest = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.abs(dx) + Math.abs(dy) > radius) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (!isInBounds(state, nx, ny)) continue;
          if (state.fog?.ai?.[ny]?.[nx] !== 0) {
            fogCount += 1;
            const tile = getTile(state, nx, ny);
            const terr = TERRAIN[tile?.type];
            if (terr && (terr.cover > 0 || terr.isRoad)) {
              coverInterest += 0.4;
            }
          }
        }
      }

      if (fogCount === 0) continue;

      let rerBonus = 0;
      for (const b of bearings) {
        const bx = b.tx ?? b.bearingX;
        const by = b.ty ?? b.bearingY;
        if (manhattanDist(x, y, bx, by) <= radius) rerBonus += 18;
      }

      const distToFocal = manhattanDist(x, y, focal.x, focal.y);
      const score = fogCount * 2 + coverInterest + rerBonus - distToFocal * 0.6;
      if (score > bestScore) {
        bestScore = score;
        bestCoord = { x, y };
      }
    }
  }

  return bestCoord || focal;
}

function chooseHqArtilleryTarget(state, knownPlayers) {
  if (!knownPlayers.length) return null;
  let best = null;
  let bestScore = -Infinity;

  for (const center of knownPlayers) {
    let score = 0;
    let hits = 0;
    for (const p of knownPlayers) {
      if (Math.abs(p.x - center.x) <= 1 && Math.abs(p.y - center.y) <= 1) {
        hits += 1;
        const pType = getTypeDef(p);
        score += (pType?.cost || 2) * 20 + (p.hp <= 60 ? 25 : 0);
      }
    }
    const tile = getTile(state, center.x, center.y);
    if (tile && ['building', 'bunker', 'trench'].includes(tile.type)) score += 20;
    if (hits >= 2 || score >= 75) {
      if (score > bestScore) {
        bestScore = score;
        best = { x: center.x, y: center.y, score };
      }
    }
  }
  return best;
}

function chooseHqMissileTarget(state, knownPlayers) {
  if (!knownPlayers.length) return null;
  let best = null;
  let bestScore = -Infinity;

  for (const p of knownPlayers) {
    const pType = getTypeDef(p);
    let score = (pType?.cost || 2) * 25;
    if (pType?.id === 'ew') score += 90;
    if (pType?.id === 'tnk') score += 70;
    if (pType?.id === 'mrl' || pType?.id === 'rer_station') score += 60;
    if (p.hp <= 150 && p.hp >= 40) score += 35;
    if (score > bestScore) {
      bestScore = score;
      best = { x: p.x, y: p.y, score };
    }
  }
  return best && best.score >= 85 ? best : null;
}

function scoreHardTarget(state, attacker, targetItem, enemyUnits) {
  const attType = getTypeDef(attacker);
  const target = targetItem.targetId ? getUnitAt(state, targetItem.x, targetItem.y) : null;
  const targetType = getTypeDef(target);
  const preview = targetItem.preview;

  let score = preview.expectedDamage;
  if (!target || !targetType) {
    return score * 0.5;
  }

  const attCost = Math.max(1, attType?.cost || 1);
  const defCost = Math.max(1, targetType.cost || 1);

  score += (defCost / attCost) * 45;
  if (preview.isLethal) score += 600;
  score += (1 - target.hp / Math.max(1, target.maxHp)) * 160;

  if (attType?.counters?.strongAgainst?.includes(targetType.id)) {
    score += 80;
  }

  const aiHasRadioDrones = enemyUnits.some((u) => {
    const ut = getTypeDef(u);
    return ut && ut.controlLink === 'radio' && ut.damage > 0 && (u.ammo === null || u.ammo > 0);
  });

  if (targetType.id === 'ew' && aiHasRadioDrones) score += 200;
  if (targetType.id === 'supply_truck') score += 140;
  if (targetType.id === 'rer_station' || targetType.id === 'mrl' || targetType.id === 'atg') score += 95;
  if (targetType.id === 'tnk' && ['fpv', 'fpv_fiber', 'atg', 'aid'].includes(attType?.id)) score += 120;

  if (Array.isArray(preview.aoeCoords) && preview.aoeCoords.length > 0) {
    for (const c of preview.aoeCoords) {
      const sp = getUnitAt(state, c.x, c.y);
      if (sp && sp.alive && sp.team === 'player') {
        score += Math.round(preview.expectedDamage * GAME_CONSTANTS.AOE_SPLASH_MULT);
      }
    }
  }

  return score;
}

function getFireOrderPriority(unit) {
  const id = getTypeDef(unit)?.id;
  if (id === 'fpv_fiber' || id === 'crm' || id === 'bal') return 0;
  if (id === 'mrl' || id === 'mor' || id === 'atg') return 1;
  if (id === 'tnk' || id === 'apc' || id === 'hel') return 2;
  return 3;
}

function findBestFireTarget(state, unit, diff, enemyUnits) {
  const validTargets = CombatSystem.getValidAttackTargets(state, unit);
  let candidates = validTargets;

  if (state.aiDifficulty !== 'easy') {
    candidates = validTargets.filter((t) => t.preview && !t.preview.jammed && t.preview.expectedDamage > 0);
  }

  // Hard AI can also shell detected RER bearings with indirect / AOE artillery
  if (!candidates.length && diff.focusFire) {
    const unitType = getTypeDef(unit);
    if (unitType && unitType.aoe > 0) {
      const bearings = (state.rerBearings || []).filter((b) => b && b.team === 'enemy');
      for (const b of bearings) {
        const bx = b.tx ?? b.bearingX;
        const by = b.ty ?? b.bearingY;
        const prev = CombatSystem.previewAttack(state, unit, bx, by);
        if (prev.valid && !prev.jammed) {
          candidates.push({ x: bx, y: by, targetId: b.targetId || null, preview: prev });
        }
      }
    }
  }

  if (!candidates.length) return null;

  if (state.aiDifficulty === 'easy') {
    candidates.sort((a, b) => manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y));
    return candidates[0];
  }

  if (state.aiDifficulty === 'medium') {
    candidates.sort((a, b) => {
      const sa = a.preview.expectedDamage + (a.preview.isLethal ? 300 : 0);
      const sb = b.preview.expectedDamage + (b.preview.isLethal ? 300 : 0);
      return sb - sa;
    });
    return candidates[0];
  }

  candidates.sort(
    (a, b) => scoreHardTarget(state, unit, b, enemyUnits) - scoreHardTarget(state, unit, a, enemyUnits)
  );
  return candidates[0];
}

function chooseMoveDestination(state, unit, reachable, diff, threatMap, knownPlayers, enemyUnits) {
  if (!reachable || !reachable.length) return null;
  const unitType = getTypeDef(unit);
  if (!unitType) return null;

  const focal = getSuspectedPlayerFocalPoint(state);
  const nearestEnemy = knownPlayers.length
    ? [...knownPlayers].sort((a, b) => manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y))[0]
    : focal;

  if (state.aiDifficulty === 'easy') {
    const sorted = [...reachable].sort(
      (a, b) => manhattanDist(a.x, a.y, nearestEnemy.x, nearestEnemy.y) - manhattanDist(b.x, b.y, nearestEnemy.x, nearestEnemy.y)
    );
    const curDist = manhattanDist(unit.x, unit.y, nearestEnemy.x, nearestEnemy.y);
    const best = sorted[0];
    return manhattanDist(best.x, best.y, nearestEnemy.x, nearestEnemy.y) < curDist ? best : null;
  }

  const { maxRange } = CombatSystem.getEffectiveAttackRange(state, unit);
  const isSupport = ['supply_truck', 'ew', 'rer_station', 'rec'].includes(unitType.id);
  const isStandOff = ['mor', 'mrl', 'atg', 'fpv', 'fpv_fiber', 'bmb', 'aid'].includes(unitType.id);
  const isMud = state.weather === 'mud_thaw';

  // Find needy ally for supply truck or armor cluster for EW
  let allyTarget = null;
  if (unitType.id === 'supply_truck') {
    const needy = enemyUnits
      .filter((u) => getUid(u) !== getUid(unit) && (u.status === 'immobilized' || u.inSupply === false || (u.ammo !== null && u.ammo <= 1) || (u.battery !== null && u.battery <= 1)))
      .sort((a, b) => manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y));
    allyTarget = needy[0] || enemyUnits.find((u) => getUid(u) !== getUid(unit)) || null;
  } else if (unitType.id === 'ew') {
    const armor = enemyUnits.filter((u) => {
      const ut = getTypeDef(u);
      return ut && (ut.category === 'armor' || ut.category === 'artillery');
    });
    if (armor.length) {
      allyTarget = {
        x: Math.round(armor.reduce((s, u) => s + u.x, 0) / armor.length),
        y: Math.round(armor.reduce((s, u) => s + u.y, 0) / armor.length)
      };
    }
  }

  const scoreTile = (x, y) => {
    const tile = getTile(state, x, y);
    const terrain = TERRAIN[tile?.type] || TERRAIN.grass;
    const cover = terrain.cover || 0;
    const threat = threatMap?.[y]?.[x] || 0;
    const elev = getElevation(state, x, y);
    let score = 0;

    if (isMud) {
      if (unitType.chassis === 'wheeled' && !terrain.isRoad) score -= 250;
      else if (unitType.chassis === 'tracked' && !terrain.isRoad) score -= 30;
    }

    if (tile?.mineOwner === 'player' && tile.mineDetectedBy?.includes('enemy')) {
      score -= 500;
    }

    if (unitType.id === 'supply_truck' && allyTarget) {
      const dAlly = manhattanDist(x, y, allyTarget.x, allyTarget.y);
      score -= Math.abs(dAlly - 1) * 18;
      score -= threat * 2.0;
      score += cover * 35;
      return score;
    }

    if (unitType.id === 'ew' && allyTarget) {
      const dArmor = manhattanDist(x, y, allyTarget.x, allyTarget.y);
      score -= dArmor * 14;
      score -= threat * 1.6;
      score += cover * 45;
      return score;
    }

    const dTarget = manhattanDist(x, y, nearestEnemy.x, nearestEnemy.y);
    if (isStandOff || isSupport) {
      const idealDist = unitType.id === 'rer_station' ? 6 : Math.max(3, (maxRange || 5) - 1);
      score -= Math.abs(dTarget - idealDist) * 14;
      score += cover * 75;
      score += elev * 10;
      score -= threat * (diff.focusFire ? 1.8 : 1.0);
    } else {
      const idealDist = Math.max(1, (maxRange || 3) - 1);
      if (unit.acted && unit.hp < unit.maxHp * 0.5) {
        score += cover * 85 - threat * 1.8 + dTarget * 4;
      } else {
        score -= Math.abs(dTarget - idealDist) * 12;
        score += cover * 55;
        score += elev * 8;
        score -= threat * (unitType.category === 'armor' ? 0.45 : 1.1);
      }

      if (diff.focusFire && (unitType.id === 'tnk' || unitType.id === 'apc')) {
        const coveredByEw = (state.ewZones || []).some(
          (z) => z && z.active !== false && z.team === 'enemy' && manhattanDist(x, y, z.x, z.y) <= (z.radius || 4)
        );
        if (coveredByEw) score += 18;
      }

      if (diff.focusFire && unitType.category === 'infantry') {
        const nearArmor = enemyUnits.some((u) => {
          const ut = getTypeDef(u);
          return ut?.category === 'armor' && manhattanDist(x, y, u.x, u.y) <= 2;
        });
        if (nearArmor) score += 16;
      }
    }

    return score;
  };

  let bestTile = null;
  let bestScore = scoreTile(unit.x, unit.y) + 2; // small inertia against pointless 1-tile shuffle

  for (const cand of reachable) {
    const s = scoreTile(cand.x, cand.y);
    if (s > bestScore) {
      bestScore = s;
      bestTile = cand;
    }
  }

  return bestTile;
}

function runStage0(state, q, diff) {
  if (!diff.usesRecon && !diff.usesEw && !diff.usesHqSupport) return null;

  if (diff.usesHqSupport && !q.hqSatelliteUsed && CombatSystem.canUseHqSupport(state, 'enemy', 'hq_satellite')) {
    q.hqSatelliteUsed = true;
    const coord = chooseReconCoordinates(state, null, 4);
    if (coord) {
      const res = CombatSystem.executeHqSupport(state, 'enemy', 'hq_satellite', coord.x, coord.y);
      if (res?.ok) {
        q.summary.hqCount += 1;
        return {
          type: 'hq',
          unitId: null,
          fromX: coord.x,
          fromY: coord.y,
          toX: coord.x,
          toY: coord.y,
          events: res.events || [],
          summaryKey: 'summary.hq_strike'
        };
      }
    }
  }

  const enemyUnits = getAliveUnits(state, 'enemy').filter((u) => u.embarkedInId == null);

  if (diff.usesRecon) {
    for (const unit of enemyUnits) {
      const uid = getUid(unit);
      if (q.processedRecon.includes(uid)) continue;
      const uType = getTypeDef(unit);
      const canRecon =
        (uType?.reconRadius || 0) > 0 ||
        (uType?.rerRadius || 0) > 0 ||
        uType?.abilities?.includes('recon_drone') ||
        uType?.abilities?.includes('global_recon') ||
        uType?.abilities?.includes('sigint_scan');
      if (!canRecon) continue;
      q.processedRecon.push(uid);

      if (unit.acted || unit.ap < GAME_CONSTANTS.RECON_AP_COST) continue;
      if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

      const coord =
        uType.id === 'rer_station'
          ? { x: unit.x, y: unit.y }
          : chooseReconCoordinates(state, unit, uType.reconRadius || 4);
      const res = CombatSystem.executeRecon(state, unit, coord.x, coord.y);
      if (res?.ok) {
        q.summary.reconCount += 1;
        return {
          type: 'recon',
          unitId: uid,
          fromX: unit.x,
          fromY: unit.y,
          toX: coord.x,
          toY: coord.y,
          events: res.events || [],
          summaryKey: 'summary.recon_used'
        };
      }
    }
  }

  if (diff.usesEw) {
    for (const unit of enemyUnits) {
      const uid = getUid(unit);
      if (q.processedEw.includes(uid)) continue;
      const uType = getTypeDef(unit);
      if (!uType || (!(uType.ewRadius > 0) && !uType.abilities?.includes('jam_drones'))) continue;
      q.processedEw.push(uid);

      if (unit.acted || unit.ap < GAME_CONSTANTS.EW_AP_COST) continue;
      if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

      const res = CombatSystem.activateEw(state, unit);
      if (res?.ok) {
        q.summary.ewCount += 1;
        return {
          type: 'ew',
          unitId: uid,
          fromX: unit.x,
          fromY: unit.y,
          toX: unit.x,
          toY: unit.y,
          events: [
            {
              type: 'ew',
              fromX: unit.x,
              fromY: unit.y,
              x: unit.x,
              y: unit.y,
              radius: res.ewZone?.radius || 4,
              spriteType: 'ew'
            }
          ],
          summaryKey: 'summary.ew_activated'
        };
      }
    }
  }

  return null;
}

function runStage1(state, q, diff) {
  const knownPlayers = getKnownPlayerUnits(state, true);
  const enemyUnits = getAliveUnits(state, 'enemy').filter((u) => u.embarkedInId == null);

  if (diff.usesHqSupport && !q.hqStrikeUsed && knownPlayers.length > 0) {
    if (CombatSystem.canUseHqSupport(state, 'enemy', 'hq_missile')) {
      const missileTarget = chooseHqMissileTarget(state, knownPlayers);
      if (missileTarget) {
        q.hqStrikeUsed = true;
        const res = CombatSystem.executeHqSupport(state, 'enemy', 'hq_missile', missileTarget.x, missileTarget.y);
        if (res?.ok) {
          q.summary.hqCount += 1;
          return {
            type: 'hq',
            unitId: null,
            fromX: missileTarget.x,
            fromY: missileTarget.y,
            toX: missileTarget.x,
            toY: missileTarget.y,
            events: res.events || [],
            summaryKey: 'summary.hq_strike'
          };
        }
      }
    }
    if (CombatSystem.canUseHqSupport(state, 'enemy', 'hq_artillery')) {
      const artyTarget = chooseHqArtilleryTarget(state, knownPlayers);
      if (artyTarget) {
        q.hqStrikeUsed = true;
        const res = CombatSystem.executeHqSupport(state, 'enemy', 'hq_artillery', artyTarget.x, artyTarget.y);
        if (res?.ok) {
          q.summary.hqCount += 1;
          return {
            type: 'hq',
            unitId: null,
            fromX: artyTarget.x,
            fromY: artyTarget.y,
            toX: artyTarget.x,
            toY: artyTarget.y,
            events: res.events || [],
            summaryKey: 'summary.hq_strike'
          };
        }
      }
    }
  }

  if (state.aiDifficulty !== 'easy') {
    for (const truck of enemyUnits) {
      const truckUid = getUid(truck);
      if (q.processedResupply.includes(truckUid)) continue;
      const tType = getTypeDef(truck);
      if (!tType?.abilities?.includes('resupply')) continue;

      if (truck.ap < GAME_CONSTANTS.RESUPPLY_AP_COST || (truck.resupplyCharges !== undefined && truck.resupplyCharges <= 0)) {
        q.processedResupply.push(truckUid);
        continue;
      }

      const r = tType.supplyRadius || 2;
      const needy = enemyUnits.find((ally) => {
        if (getUid(ally) === truckUid) return false;
        if (manhattanDist(truck.x, truck.y, ally.x, ally.y) > r) return false;
        const needsAmmo = ally.maxAmmo != null && ally.ammo != null && ally.ammo < ally.maxAmmo;
        const needsBat = ally.maxBattery != null && ally.battery != null && ally.battery < ally.maxBattery;
        return ally.status === 'immobilized' || needsAmmo || needsBat;
      });

      if (!needy) {
        q.processedResupply.push(truckUid);
        continue;
      }

      const res = UnitManager.resupplyUnit?.(state, truck, needy);
      q.processedResupply.push(truckUid);
      if (res?.ok) {
        q.summary.resupplyCount += 1;
        return {
          type: 'resupply',
          unitId: truckUid,
          fromX: truck.x,
          fromY: truck.y,
          toX: needy.x,
          toY: needy.y,
          events: [],
          summaryKey: 'summary.resupplied'
        };
      }
    }
  }

  const shooters = [...enemyUnits].sort((a, b) => getFireOrderPriority(a) - getFireOrderPriority(b));
  for (const unit of shooters) {
    const uid = getUid(unit);
    if (q.processedFire.includes(uid)) continue;
    q.processedFire.push(uid);

    const uType = getTypeDef(unit);
    if (!uType || uType.damage <= 0 || uType.range <= 0) continue;
    if (unit.acted || unit.ap < GAME_CONSTANTS.ATTACK_AP_COST) continue;
    if (unit.ammo !== null && unit.ammo !== undefined && unit.ammo <= 0) continue;
    if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

    const targetItem = findBestFireTarget(state, unit, diff, enemyUnits);
    if (!targetItem) continue;

    const res = CombatSystem.resolveAttack(state, unit, targetItem.x, targetItem.y);
    if (res?.ok) {
      q.summary.attackCount += 1;
      q.summary.attackDamage += res.damageDealt || 0;
      return {
        type: 'fire',
        unitId: uid,
        fromX: unit.x,
        fromY: unit.y,
        toX: targetItem.x,
        toY: targetItem.y,
        events: res.events || [],
        summaryKey: 'summary.attacked'
      };
    }
  }

  return null;
}

function runStage2(state, q, diff) {
  const enemyUnits = getAliveUnits(state, 'enemy').filter((u) => u.embarkedInId == null);
  const knownPlayers = getKnownPlayerUnits(state, true);
  const threatMap =
    state.aiDifficulty === 'easy' ? null : MapEngine.computeThreatMap?.(state, 'enemy');

  for (const unit of enemyUnits) {
    const uid = getUid(unit);
    if (q.processedMove.includes(uid)) continue;
    q.processedMove.push(uid);

    const uType = getTypeDef(unit);
    if (!uType || uType.staticObj || uType.oneShot || unit.embarkedInId != null) continue;
    if (unit.moved || unit.ap <= 0 || unit.status === 'immobilized') continue;

    const reachable = MapEngine.getReachableTiles?.(state, unit) || [];
    if (!reachable.length) continue;

    const dest = chooseMoveDestination(state, unit, reachable, diff, threatMap, knownPlayers, enemyUnits);
    if (!dest || (dest.x === unit.x && dest.y === unit.y)) continue;

    const fromX = unit.x;
    const fromY = unit.y;
    const moveRes = UnitManager.moveUnit?.(state, unit, dest.x, dest.y, dest.path || null);
    if (moveRes?.ok) {
      q.summary.moveCount += 1;
      const events = [];
      if (moveRes.mineTriggered) {
        events.push({ type: 'explosion', x: unit.x, y: unit.y, scale: 1 });
      }
      CombatSystem.checkVictory(state);
      return {
        type: 'move',
        unitId: uid,
        fromX,
        fromY,
        toX: unit.x,
        toY: unit.y,
        events,
        summaryKey: 'summary.moved'
      };
    }
  }

  return null;
}

function runStage3(state, q, diff) {
  if (!diff.buildsFortifications) return null;

  const enemyUnits = getAliveUnits(state, 'enemy').filter((u) => u.embarkedInId == null);
  const knownPlayers = getKnownPlayerUnits(state, true);
  const focal = getSuspectedPlayerFocalPoint(state);

  for (const unit of enemyUnits) {
    const uid = getUid(unit);
    if (q.processedEng.includes(uid)) continue;
    q.processedEng.push(uid);

    const uType = getTypeDef(unit);
    const ab = uType?.abilities || [];
    if (
      !ab.includes('build_trench') &&
      !ab.includes('build_bunker') &&
      !ab.includes('lay_mine') &&
      !ab.includes('clear_mine')
    ) {
      continue;
    }

    const discount = Array.isArray(unit.traits) && unit.traits.includes('sapper_expert') ? 1 : 0;

    // 1. Disarm adjacent enemy mines or repair adjacent immobilized friendly armor
    if (ab.includes('clear_mine')) {
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = unit.x + dx;
        const ny = unit.y + dy;
        const tile = getTile(state, nx, ny);
        if (tile?.type === 'minefield' && tile.mineOwner === 'player' && unit.ap >= Math.max(1, GAME_CONSTANTS.DISARM_MINE_AP_COST - discount)) {
          const res = UnitManager.executeEngineerAction?.(state, unit, nx, ny, 'engineer_disarm');
          if (res?.ok) {
            return {
              type: 'engineer',
              unitId: uid,
              fromX: unit.x,
              fromY: unit.y,
              toX: nx,
              toY: ny,
              events: [],
              summaryKey: 'summary.built_trenches'
            };
          }
        }
        const adjAlly = getUnitAt(state, nx, ny);
        if (adjAlly && adjAlly.team === 'enemy' && adjAlly.status === 'immobilized' && unit.ap >= Math.max(1, 2 - discount)) {
          const res = UnitManager.executeEngineerAction?.(state, unit, nx, ny, 'repair');
          if (res?.ok) {
            return {
              type: 'engineer',
              unitId: uid,
              fromX: unit.x,
              fromY: unit.y,
              toX: nx,
              toY: ny,
              events: [],
              summaryKey: 'summary.resupplied'
            };
          }
        }
      }
    }

    // 2. Lay mines on chokepoints / approaches toward player on Hard
    if (diff.focusFire && ab.includes('lay_mine') && unit.ap >= Math.max(1, GAME_CONSTANTS.LAY_MINE_AP_COST - discount)) {
      let bestMineTile = null;
      let bestMineScore = -Infinity;
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const nx = unit.x + dx;
        const ny = unit.y + dy;
        const tile = getTile(state, nx, ny);
        if (!tile || (tile.type !== 'grass' && tile.type !== 'crater' && tile.type !== 'road') || getUnitAt(state, nx, ny)) continue;
        const dPlayer = manhattanDist(nx, ny, focal.x, focal.y);
        let s = -dPlayer + (tile.type === 'road' ? 15 : 0);
        for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const adj = getTile(state, nx + ax, ny + ay);
          if (adj && TERRAIN[adj.type]?.isRoad) s += 6;
        }
        if (s > bestMineScore) {
          bestMineScore = s;
          bestMineTile = { x: nx, y: ny };
        }
      }
      if (bestMineTile) {
        const res = UnitManager.executeEngineerAction?.(state, unit, bestMineTile.x, bestMineTile.y, 'engineer_mine');
        if (res?.ok) {
          q.summary.mineCount += 1;
          return {
            type: 'engineer',
            unitId: uid,
            fromX: unit.x,
            fromY: unit.y,
            toX: bestMineTile.x,
            toY: bestMineTile.y,
            events: [],
            summaryKey: 'summary.laid_mines'
          };
        }
      }
    }

    // 3. Dig trench or bunker on open contested ground
    const curTile = getTile(state, unit.x, unit.y);
    const nearFront =
      knownPlayers.length === 0 ||
      knownPlayers.some((p) => manhattanDist(unit.x, unit.y, p.x, p.y) <= 8);

    if (nearFront && curTile && (curTile.type === 'grass' || curTile.type === 'crater')) {
      const mode = diff.focusFire && ab.includes('build_bunker') ? 'engineer_bunker' : ab.includes('build_trench') ? 'engineer_trench' : null;
      const apNeed = Math.max(
        1,
        (mode === 'engineer_bunker' ? GAME_CONSTANTS.BUILD_BUNKER_AP_COST : GAME_CONSTANTS.BUILD_TRENCH_AP_COST) - discount
      );
      if (mode && unit.ap >= apNeed) {
        const res = UnitManager.executeEngineerAction?.(state, unit, unit.x, unit.y, mode);
        if (res?.ok) {
          q.summary.trenchCount += 1;
          return {
            type: 'engineer',
            unitId: uid,
            fromX: unit.x,
            fromY: unit.y,
            toX: unit.x,
            toY: unit.y,
            events: [],
            summaryKey: 'summary.built_trenches'
          };
        }
      }
    }
  }

  return null;
}

function flushAiTurnSummary(state, q) {
  const s = q.summary;
  let wrote = false;
  if (s.reconCount > 0) {
    addSummaryEvent(state, 'summary.recon_used', { count: s.reconCount }, 'enemy');
    wrote = true;
  }
  if (s.ewCount > 0) {
    addSummaryEvent(state, 'summary.ew_activated', { count: s.ewCount }, 'enemy');
    wrote = true;
  }
  if (s.attackCount > 0) {
    addSummaryEvent(state, 'summary.attacked', { count: s.attackCount, damage: s.attackDamage }, 'enemy');
    wrote = true;
  }
  if (s.moveCount > 0) {
    addSummaryEvent(state, 'summary.moved', { count: s.moveCount }, 'enemy');
    wrote = true;
  }
  if (s.trenchCount > 0) {
    addSummaryEvent(state, 'summary.built_trenches', { count: s.trenchCount }, 'enemy');
    wrote = true;
  }
  if (s.mineCount > 0) {
    addSummaryEvent(state, 'summary.laid_mines', { count: s.mineCount }, 'enemy');
    wrote = true;
  }
  if (s.resupplyCount > 0) {
    addSummaryEvent(state, 'summary.resupplied', { count: s.resupplyCount }, 'enemy');
    wrote = true;
  }
  if (!wrote && s.hqCount === 0) {
    addSummaryEvent(state, 'summary.no_actions', {}, 'enemy');
  }
}

/**
 * Execute ONE discrete AI tactical step for smooth camera & animation playback.
 * @param {object} state
 * @returns {{ done: boolean, action: object|null }}
 */
export function executeNextAiAction(state) {
  if (!state || state.over) {
    return { done: true, action: null };
  }
  if (!state.aiQueue || state.aiQueue.turn !== state.turn) {
    resetAiQueue(state);
  }

  const q = state.aiQueue;
  if (q.done || q.stepCount >= 180) {
    q.done = true;
    return { done: true, action: null };
  }

  const diff = getDifficultyProfile(state);
  const stageHandlers = [runStage0, runStage1, runStage2, runStage3];

  while (q.stage <= 3) {
    state.phase = q.stage;
    const action = stageHandlers[q.stage](state, q, diff);
    if (action) {
      q.stepCount += 1;
      CombatSystem.checkVictory(state);
      return { done: false, action };
    }
    q.stage += 1;
  }

  q.done = true;
  flushAiTurnSummary(state, q);
  CombatSystem.checkVictory(state);
  return { done: true, action: null };
}

/**
 * Execute the entire AI turn synchronously until completion (for headless server / tests).
 * @param {object} state
 * @returns {{ ok: boolean, actions: Array, summary: object }}
 */
export function runAiTurnSync(state) {
  if (!state || state.over) {
    return { ok: false, actions: [], summary: null };
  }

  if (state.activeTeam !== 'enemy') {
    state.activeTeam = 'enemy';
    UnitManager.startTeamTurn?.(state, 'enemy');
  }
  resetAiQueue(state);

  const actions = [];
  let guard = 0;
  while (guard++ < 200 && !state.over) {
    const step = executeNextAiAction(state);
    if (!step || step.done) break;
    if (step.action) actions.push(step.action);
  }

  return {
    ok: true,
    actions,
    summary: state.aiQueue ? { ...state.aiQueue.summary } : null
  };
}

export const AIController = Object.freeze({
  resetAiQueue,
  executeNextAiAction,
  runAiTurnSync
});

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

function getOppTeam(team) {
  return team === 'player' ? 'enemy' : 'player';
}

function getFogKey(team) {
  return team === 'enemy' ? 'ai' : 'player';
}

function isOpponentKnownToTeam(state, team, oppUnit, allowRer = false) {
  if (!oppUnit || !oppUnit.alive || oppUnit.embarkedInId != null) return false;
  if (oppUnit.spotted) return true;
  if (allowRer && Array.isArray(state.rerBearings)) {
    const hit = state.rerBearings.some(
      (b) => b && b.team === team && ((b.tx === oppUnit.x && b.ty === oppUnit.y) || (b.bearingX === oppUnit.x && b.bearingY === oppUnit.y))
    );
    if (hit) return true;
  }
  const fogKey = getFogKey(team);
  if (state.fog?.[fogKey]?.[oppUnit.y]?.[oppUnit.x] === 0) {
    return oppUnit.concealedFor?.[team] !== true;
  }
  return false;
}

function getKnownOpponents(state, team, allowRer = false) {
  const oppTeam = getOppTeam(team);
  const fogKey = getFogKey(team);
  const oppUnits = getAliveUnits(state, oppTeam).filter((u) => u.embarkedInId == null);
  const fogReady = Array.isArray(state.fog?.[fogKey]) && getAliveUnits(state, team).some((u) => u.embarkedInId == null && state.fog[fogKey][u.y]?.[u.x] === 0);
  if (!fogReady) return oppUnits;
  return oppUnits.filter((u) => isOpponentKnownToTeam(state, team, u, allowRer));
}

function getSuspectedOpponentFocalPoint(state, team) {
  const oppTeam = getOppTeam(team);
  const known = getKnownOpponents(state, team, true);
  if (known.length > 0) {
    const sx = known.reduce((s, u) => s + u.x, 0) / known.length;
    const sy = known.reduce((s, u) => s + u.y, 0) / known.length;
    return { x: Math.round(sx), y: Math.round(sy) };
  }

  const bearings = (state.rerBearings || []).filter((b) => b && b.team === team);
  if (bearings.length > 0) {
    return { x: bearings[0].tx ?? bearings[0].bearingX, y: bearings[0].ty ?? bearings[0].bearingY };
  }

  const oppHub = (state.supplyNodes || []).find((n) => n.team === oppTeam && n.active !== false);
  if (oppHub) {
    return { x: oppHub.x, y: oppHub.y };
  }

  return { x: Math.floor(state.width / 2), y: oppTeam === 'player' ? Math.max(0, state.height - 2) : 1 };
}

function createEmptyQueue(turn, team = 'enemy') {
  return {
    turn,
    team,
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
 * Reset the deterministic step-by-step AI action queue at the start of an AI team's turn.
 * @param {object} state
 * @param {'enemy'|'player'} [team='enemy']
 * @returns {object}
 */
export function resetAiQueue(state, team = 'enemy') {
  if (!state) return null;
  state.aiQueue = createEmptyQueue(state.turn, team);
  return state.aiQueue;
}

function chooseReconCoordinates(state, team, unit, radius) {
  const oppTeam = getOppTeam(team);
  const fogKey = getFogKey(team);
  const unitType = getTypeDef(unit);
  const isRadio = unitType?.controlLink === 'radio';
  const oppEwZones = (state.ewZones || []).filter((z) => z && z.active !== false && z.team === oppTeam);
  const bearings = (state.rerBearings || []).filter((b) => b && b.team === team);
  const focal = getSuspectedOpponentFocalPoint(state, team);

  let bestCoord = null;
  let bestScore = -Infinity;

  for (let y = 1; y < state.height - 1; y += 2) {
    for (let x = 1; x < state.width - 1; x += 2) {
      if (isRadio) {
        const inEw = oppEwZones.some((z) => manhattanDist(x, y, z.x, z.y) <= (z.radius || 4));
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
          if (state.fog?.[fogKey]?.[ny]?.[nx] !== 0) {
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
    if (pType?.id === 'hq_bunker') score += p.hp <= 150 ? 220 : 120;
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

function scoreHardTarget(state, team, attacker, targetItem, ownUnits) {
  const oppTeam = getOppTeam(team);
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

  const aiHasRadioDrones = ownUnits.some((u) => {
    const ut = getTypeDef(u);
    return ut && ut.controlLink === 'radio' && ut.damage > 0 && (u.ammo === null || u.ammo > 0);
  });

  if (targetType.id === 'hq_bunker') score += target.hp <= 140 ? 320 : 145;
  if (targetType.id === 'ew' && aiHasRadioDrones) score += 200;
  if (targetType.id === 'supply_truck') score += 140;
  if (targetType.id === 'rer_station' || targetType.id === 'mrl' || targetType.id === 'atg') score += 95;
  if (targetType.id === 'tnk' && ['fpv', 'fpv_fiber', 'atg', 'aid'].includes(attType?.id)) score += 120;

  if (Array.isArray(preview.aoeCoords) && preview.aoeCoords.length > 0) {
    for (const c of preview.aoeCoords) {
      const sp = getUnitAt(state, c.x, c.y);
      if (sp && sp.alive && sp.team === oppTeam) {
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

function findBestFireTarget(state, team, unit, diff, ownUnits) {
  const validTargets = CombatSystem.getValidAttackTargets(state, unit);
  let candidates = validTargets;

  if (state.aiDifficulty !== 'easy') {
    candidates = validTargets.filter((t) => t.preview && !t.preview.jammed && t.preview.expectedDamage > 0);
  }

  // Hard AI can also shell detected RER bearings with indirect / AOE artillery
  if (!candidates.length && diff.focusFire) {
    const unitType = getTypeDef(unit);
    if (unitType && unitType.aoe > 0) {
      const bearings = (state.rerBearings || []).filter((b) => b && b.team === team);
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
    (a, b) => scoreHardTarget(state, team, unit, b, ownUnits) - scoreHardTarget(state, team, unit, a, ownUnits)
  );
  return candidates[0];
}

function chooseMoveDestination(state, team, unit, reachable, diff, threatMap, knownOpps, ownUnits) {
  if (!reachable || !reachable.length) return null;
  const unitType = getTypeDef(unit);
  if (!unitType) return null;

  const oppTeam = getOppTeam(team);
  const focal = getSuspectedOpponentFocalPoint(state, team);
  const nearestEnemy = knownOpps.length
    ? [...knownOpps].sort((a, b) => manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y))[0]
    : focal;

  // Wounded infantry ("300-e") seeks nearest medevac carrier or friendly hub before Golden Hour expires
  if (unit.hasWounded) {
    const evacPoints = ownUnits
      .filter((u) => getUid(u) !== getUid(unit) && (u.typeId === 'supply_truck' || u.typeId === 'apc' || u.typeId === 'hel'))
      .map((u) => ({ x: u.x, y: u.y }));
    for (const hub of state.supplyNodes || []) {
      if (hub.team === team && hub.active !== false) {
        evacPoints.push({ x: hub.x, y: hub.y });
      }
    }
    if (evacPoints.length > 0) {
      let bestEvac = null;
      let bestScore = -Infinity;
      const curBestD = Math.min(...evacPoints.map((p) => manhattanDist(unit.x, unit.y, p.x, p.y)));
      for (const cand of reachable) {
        const d = Math.min(...evacPoints.map((p) => manhattanDist(cand.x, cand.y, p.x, p.y)));
        const threat = threatMap?.[cand.y]?.[cand.x] || 0;
        const sc = -d * 35 - threat * 0.5 + (d <= 1 ? 150 : 0);
        if (d < curBestD && sc > bestScore) {
          bestScore = sc;
          bestEvac = cand;
        }
      }
      if (bestEvac) return bestEvac;
    }
  }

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

  // Find needy or wounded ally for supply truck, or armor cluster for EW
  let allyTarget = null;
  if (unitType.id === 'supply_truck') {
    const woundedAllies = ownUnits
      .filter((u) => getUid(u) !== getUid(unit) && u.hasWounded)
      .sort((a, b) => (a.woundedTimer || 4) - (b.woundedTimer || 4));
    const needy = ownUnits
      .filter((u) => getUid(u) !== getUid(unit) && (u.status === 'immobilized' || u.inSupply === false || (u.ammo !== null && u.ammo <= 1) || (u.battery !== null && u.battery <= 1)))
      .sort((a, b) => manhattanDist(unit.x, unit.y, a.x, a.y) - manhattanDist(unit.x, unit.y, b.x, b.y));
    allyTarget = woundedAllies[0] || needy[0] || ownUnits.find((u) => getUid(u) !== getUid(unit)) || null;
  } else if (unitType.id === 'ew') {
    const armor = ownUnits.filter((u) => {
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

    if (tile?.mineOwner === oppTeam && tile.mineDetectedBy?.includes(team)) {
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
          (z) => z && z.active !== false && z.team === team && manhattanDist(x, y, z.x, z.y) <= (z.radius || 4)
        );
        if (coveredByEw) score += 18;
      }

      if (diff.focusFire && unitType.category === 'infantry') {
        const nearArmor = ownUnits.some((u) => {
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
  const team = q.team || 'enemy';

  if (diff.usesHqSupport && !q.hqSatelliteUsed && CombatSystem.canUseHqSupport(state, team, 'hq_satellite')) {
    q.hqSatelliteUsed = true;
    const coord = chooseReconCoordinates(state, team, null, 4);
    if (coord) {
      const res = CombatSystem.executeHqSupport(state, team, 'hq_satellite', coord.x, coord.y);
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

  const ownUnits = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);

  if (diff.usesRecon) {
    for (const unit of ownUnits) {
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
          : chooseReconCoordinates(state, team, unit, uType.reconRadius || 4);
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
    for (const unit of ownUnits) {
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
  const team = q.team || 'enemy';
  const knownOpps = getKnownOpponents(state, team, true);
  const ownUnits = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);

  if (diff.usesHqSupport && !q.hqStrikeUsed && knownOpps.length > 0) {
    if (CombatSystem.canUseHqSupport(state, team, 'hq_missile')) {
      const missileTarget = chooseHqMissileTarget(state, knownOpps);
      if (missileTarget) {
        q.hqStrikeUsed = true;
        const res = CombatSystem.executeHqSupport(state, team, 'hq_missile', missileTarget.x, missileTarget.y);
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
    if (CombatSystem.canUseHqSupport(state, team, 'hq_artillery')) {
      const artyTarget = chooseHqArtilleryTarget(state, knownOpps);
      if (artyTarget) {
        q.hqStrikeUsed = true;
        const res = CombatSystem.executeHqSupport(state, team, 'hq_artillery', artyTarget.x, artyTarget.y);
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
    for (const truck of ownUnits) {
      const truckUid = getUid(truck);
      if (q.processedResupply.includes(truckUid)) continue;
      const tType = getTypeDef(truck);
      if (!tType?.abilities?.includes('resupply')) continue;

      if (truck.ap < GAME_CONSTANTS.RESUPPLY_AP_COST || (truck.resupplyCharges !== undefined && truck.resupplyCharges <= 0)) {
        q.processedResupply.push(truckUid);
        continue;
      }

      const r = tType.supplyRadius || 2;
      const needy = ownUnits.find((ally) => {
        if (getUid(ally) === truckUid) return false;
        if (manhattanDist(truck.x, truck.y, ally.x, ally.y) > r) return false;
        const needsAmmo = ally.maxAmmo != null && ally.ammo != null && ally.ammo < ally.maxAmmo;
        const needsBat = ally.maxBattery != null && ally.battery != null && ally.battery < ally.maxBattery;
        return ally.hasWounded || ally.status === 'immobilized' || needsAmmo || needsBat;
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

  const shooters = [...ownUnits].sort((a, b) => getFireOrderPriority(a) - getFireOrderPriority(b));
  for (const unit of shooters) {
    const uid = getUid(unit);
    if (q.processedFire.includes(uid)) continue;
    q.processedFire.push(uid);

    const uType = getTypeDef(unit);
    if (!uType || uType.damage <= 0 || uType.range <= 0) continue;
    if (unit.acted || unit.ap < GAME_CONSTANTS.ATTACK_AP_COST) continue;
    if (unit.ammo !== null && unit.ammo !== undefined && unit.ammo <= 0) continue;
    if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) continue;

    const targetItem = findBestFireTarget(state, team, unit, diff, ownUnits);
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
  const team = q.team || 'enemy';
  const ownUnits = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);
  const knownOpps = getKnownOpponents(state, team, true);
  const threatMap =
    state.aiDifficulty === 'easy' ? null : MapEngine.computeThreatMap?.(state, team);

  for (const unit of ownUnits) {
    const uid = getUid(unit);
    if (q.processedMove.includes(uid)) continue;
    q.processedMove.push(uid);

    const uType = getTypeDef(unit);
    if (!uType || uType.staticObj || uType.oneShot || unit.embarkedInId != null) continue;
    if (unit.moved || unit.ap <= 0 || unit.status === 'immobilized') continue;

    const reachable = MapEngine.getReachableTiles?.(state, unit) || [];
    if (!reachable.length) continue;

    const dest = chooseMoveDestination(state, team, unit, reachable, diff, threatMap, knownOpps, ownUnits);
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
  const team = q.team || 'enemy';
  const oppTeam = getOppTeam(team);

  const ownUnits = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);
  const knownOpps = getKnownOpponents(state, team, true);
  const focal = getSuspectedOpponentFocalPoint(state, team);

  for (const unit of ownUnits) {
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
        if (tile?.type === 'minefield' && tile.mineOwner === oppTeam && unit.ap >= Math.max(1, GAME_CONSTANTS.DISARM_MINE_AP_COST - discount)) {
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
        if (adjAlly && adjAlly.team === team && adjAlly.status === 'immobilized' && unit.ap >= Math.max(1, 2 - discount)) {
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

    // 2. Lay mines on chokepoints / approaches toward opponent on Hard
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
      knownOpps.length === 0 ||
      knownOpps.some((p) => manhattanDist(unit.x, unit.y, p.x, p.y) <= 8);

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
  const team = q.team || 'enemy';
  let wrote = false;
  if (s.reconCount > 0) {
    addSummaryEvent(state, 'summary.recon_used', { count: s.reconCount }, team);
    wrote = true;
  }
  if (s.ewCount > 0) {
    addSummaryEvent(state, 'summary.ew_activated', { count: s.ewCount }, team);
    wrote = true;
  }
  if (s.attackCount > 0) {
    addSummaryEvent(state, 'summary.attacked', { count: s.attackCount, damage: s.attackDamage }, team);
    wrote = true;
  }
  if (s.moveCount > 0) {
    addSummaryEvent(state, 'summary.moved', { count: s.moveCount }, team);
    wrote = true;
  }
  if (s.trenchCount > 0) {
    addSummaryEvent(state, 'summary.built_trenches', { count: s.trenchCount }, team);
    wrote = true;
  }
  if (s.mineCount > 0) {
    addSummaryEvent(state, 'summary.laid_mines', { count: s.mineCount }, team);
    wrote = true;
  }
  if (s.resupplyCount > 0) {
    addSummaryEvent(state, 'summary.resupplied', { count: s.resupplyCount }, team);
    wrote = true;
  }
  if (!wrote && s.hqCount === 0) {
    addSummaryEvent(state, 'summary.no_actions', {}, team);
  }
}

/**
 * Execute ONE discrete AI tactical step for smooth camera & animation playback.
 * @param {object} state
 * @param {'enemy'|'player'|null} [teamOverride=null]
 * @returns {{ done: boolean, action: object|null }}
 */
export function executeNextAiAction(state, teamOverride = null) {
  if (!state || state.over) {
    return { done: true, action: null };
  }
  const targetTeam = teamOverride || state.aiQueue?.team || 'enemy';
  if (!state.aiQueue || state.aiQueue.turn !== state.turn || state.aiQueue.team !== targetTeam) {
    resetAiQueue(state, targetTeam);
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
 * @param {'enemy'|'player'} [team='enemy']
 * @returns {{ ok: boolean, actions: Array, summary: object }}
 */
export function runAiTurnSync(state, team = 'enemy') {
  if (!state || state.over) {
    return { ok: false, actions: [], summary: null };
  }

  if (state.activeTeam !== team) {
    state.activeTeam = team;
    UnitManager.startTeamTurn?.(state, team);
    CombatSystem.checkVictory(state);
    if (state.over) {
      return { ok: true, actions: [], summary: null };
    }
  }
  resetAiQueue(state, team);

  const actions = [];
  let guard = 0;
  while (guard++ < 200 && !state.over) {
    const step = executeNextAiAction(state, team);
    if (!step || step.done) break;
    if (step.action) actions.push(step.action);
  }

  return {
    ok: true,
    actions,
    summary: state.aiQueue ? { ...state.aiQueue.summary } : null
  };
}

const COACH_REAR_TYPES = new Set([
  'supply_truck',
  'mor',
  'fpv',
  'fpv_fiber',
  'ew',
  'rer_station',
  'mrl',
  'bmb',
  'rec'
]);
const COACH_FRONTLINE_TYPES = new Set(['ass', 'inf', 'apc', 'tnk', 'tec', 'atg', 'eng', 'hel', 'par']);

function coachTileExposed(state, x, y, threatMap) {
  if (threatMap?.[y]?.[x] > 0) return true;
  const enemies = getAliveUnits(state, 'enemy').filter((e) => e.embarkedInId == null);
  for (const e of enemies) {
    const visible = e.spotted || state.fog?.player?.[e.y]?.[e.x] === 0;
    if (!visible) continue;
    const eDef = getTypeDef(e);
    if (!eDef || eDef.damage <= 0) continue;
    const dist = manhattanDist(e.x, e.y, x, y);
    const dangerR = Math.max(4, (eDef.range || 3) + 2);
    if (dist <= dangerR && MapEngine.hasLos(state, e.x, e.y, x, y)) {
      return true;
    }
  }
  return false;
}

function coachHasCoverShield(state, x, y) {
  for (const [dx, dy] of [[0, -1], [-1, -1], [1, -1], [-1, 0], [1, 0]]) {
    const nb = getTile(state, x + dx, y + dy);
    if (nb && (nb.type === 'urban_block' || nb.type === 'building' || nb.type === 'forest')) {
      return true;
    }
  }
  return false;
}

/**
 * Pure deterministic "Chess Best-Move Engine" for the player's turn.
 * Evaluates the live board from scratch after every action and returns the #1 tactical micro-move
 * with exact source unit, target tile [X,Y], and tactical explanation ("WHY").
 * Zero DOM/UI strings — returns pure i18n keys + params.
 * @param {object} state
 * @returns {object|null}
 */
export function computeBestPlayerMove(state) {
  if (!state || state.over || state.activeTeam !== 'player') return null;

  const mode = state.activeActionMode || 'normal';
  const threatMap = MapEngine.computeThreatMap(state, 'player');
  const playerUnits = getAliveUnits(state, 'player').filter((u) => {
    const d = getTypeDef(u);
    return d && !d.staticObj && u.embarkedInId == null;
  });
  const visibleEnemies = getAliveUnits(state, 'enemy').filter((e) => {
    if (e.embarkedInId != null) return false;
    return e.spotted || (state.fog?.player?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true);
  });

  // If player manually armed Satellite mode, guide them to the best fogged sector
  if (mode === 'hq_satellite') {
    const dyn = (state.intelContacts || []).find((c) => c && c.team === 'player');
    const tx = dyn ? dyn.x : Math.floor(state.width * 0.5);
    const ty = dyn ? dyn.y : 2;
    return {
      kind: 'hq_satellite',
      unitId: null,
      fromX: null,
      fromY: null,
      toX: tx,
      toY: ty,
      moveKey: 'coach.move_sat_scan',
      whyKey: 'coach.why_sat_scan',
      params: { x: tx, y: ty },
      accent: '#38bdf8',
      highlightBtnId: null
    };
  }

  // 1. Emergency: pull exposed unarmored support unit OUT of active enemy fire (threatMap > 0)
  //    (only if it has no high-priority lethal strike right now!)
  const exposedRear = playerUnits.find(
    (u) =>
      COACH_REAR_TYPES.has(u.typeId) &&
      (u.ap || 0) >= 1 &&
      threatMap?.[u.y]?.[u.x] > 0 &&
      (u.typeId === 'supply_truck' || (CombatSystem.getValidAttackTargets(state, u) || []).length === 0)
  );
  if (exposedRear) {
    const reach = MapEngine.getReachableTiles(state, exposedRear) || [];
    const safeRetreats = reach.filter((m) => !coachTileExposed(state, m.x, m.y, threatMap));
    if (safeRetreats.length > 0) {
      safeRetreats.sort((a, b) => {
        const sa = (coachHasCoverShield(state, a.x, a.y) ? 25 : 0) + a.y * 3;
        const sb = (coachHasCoverShield(state, b.x, b.y) ? 25 : 0) + b.y * 3;
        return sb - sa;
      });
      const dest = safeRetreats[0];
      const uDef = getTypeDef(exposedRear);
      return {
        kind: 'move',
        unitId: exposedRear.uid,
        unitNameKey: uDef?.nameKey || 'unit.inf.name',
        fromX: exposedRear.x,
        fromY: exposedRear.y,
        toX: dest.x,
        toY: dest.y,
        moveKey: 'coach.move_retreat',
        whyKey: 'coach.why_retreat',
        params: { unit: uDef?.nameKey, x: dest.x, y: dest.y },
        accent: '#f59e0b',
        highlightBtnId: null
      };
    }
  }

  // 2. Evacuate wounded ("300-e") squad toward nearest Supply Truck / APC / HQ
  const wounded = playerUnits.find((u) => u.hasWounded && (u.ap || 0) >= 1);
  if (wounded) {
    const evacHub = getAliveUnits(state, 'player').find(
      (a) => a.uid !== wounded.uid && ['supply_truck', 'apc', 'hel', 'hq_bunker'].includes(a.typeId)
    );
    const reach = MapEngine.getReachableTiles(state, wounded) || [];
    if (evacHub && reach.length > 0) {
      reach.sort(
        (a, b) =>
          manhattanDist(a.x, a.y, evacHub.x, evacHub.y) - manhattanDist(b.x, b.y, evacHub.x, evacHub.y)
      );
      const dest = reach[0];
      const uDef = getTypeDef(wounded);
      return {
        kind: 'move',
        unitId: wounded.uid,
        unitNameKey: uDef?.nameKey || 'unit.inf.name',
        fromX: wounded.x,
        fromY: wounded.y,
        toX: dest.x,
        toY: dest.y,
        moveKey: 'coach.move_evac',
        whyKey: 'coach.why_evac',
        params: { unit: uDef?.nameKey, x: dest.x, y: dest.y },
        accent: '#f59e0b',
        highlightBtnId: null
      };
    }
  }

  // 3. Optimal Tactical Strike Chain (Fiber->EW -> Mortar->Building -> FPV/ATGM->Armor -> Assault -> HQ)
  const enemyHq = getAliveUnits(state, 'enemy').find((u) => u.typeId === 'hq_bunker');
  const hqEscortAlive = Boolean(enemyHq && CombatSystem.hasHqAirDefenseCover(state, enemyHq));
  let bestStrike = null;

  for (const u of playerUnits) {
    if (u.acted || (u.ap || 0) < GAME_CONSTANTS.ATTACK_AP_COST) continue;
    const uDef = getTypeDef(u);
    const targets = CombatSystem.getValidAttackTargets(state, u) || [];
    for (const tg of targets) {
      const pv = tg.preview;
      if (!pv || pv.jammed || pv.expectedDamage <= 0) continue;
      const enemy = getUnitAt(state, tg.x, tg.y);
      if (!enemy || !enemy.alive || enemy.team !== 'enemy') continue;
      const vis = enemy.spotted || (state.fog?.player?.[enemy.y]?.[enemy.x] === 0 && enemy.concealedFor?.player !== true);
      if (!vis) continue;

      const eDef = getTypeDef(enemy);
      const eTile = getTile(state, enemy.x, enemy.y);
      let score = pv.expectedDamage * 1.1 + (pv.isLethal ? 55 : 0);
      let whyKey = 'coach.why_strike_general';

      // Chain Priority 1: Fiber-Optic FPV breaking Enemy EW dome / HQ Air-Defense cover
      if (u.typeId === 'fpv_fiber' && (enemy.typeId === 'ew' || enemy.typeId === 'rer_station')) {
        score += 240;
        whyKey = 'coach.why_fiber_ew';
      } else if (hqEscortAlive && (enemy.typeId === 'ew' || enemy.typeId === 'rer_station')) {
        score += 195;
        whyKey = 'coach.why_break_hq_cover';
      } else if (
        (u.typeId === 'mor' || u.typeId === 'mrl' || u.typeId === 'bmb') &&
        (eTile?.type === 'building' || eTile?.type === 'bunker')
      ) {
        // Chain Priority 2: Artillery/Mortar demolishing enemy strongpoint building into ruins
        score += 170;
        whyKey = 'coach.why_arty_building';
      } else if (
        (u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'atg' || u.typeId === 'aid') &&
        (enemy.typeId === 'tnk' || enemy.typeId === 'apc' || enemy.typeId === 'mrl')
      ) {
        // Chain Priority 3: Top-attack FPV / ATGM vs Armor
        score += 160;
        whyKey = 'coach.why_fpv_armor';
      } else if (enemy.typeId === 'hq_bunker') {
        // Chain Priority 5: Finishing Enemy HQ (penalized if escort air-defense still blocks missiles)
        score += pv.hqIntercepted ? -100 : 210;
        whyKey = pv.hqIntercepted ? 'coach.why_break_hq_cover' : 'coach.why_finish_hq';
      } else if (u.typeId === 'ass' || u.typeId === 'inf') {
        score += eTile?.type === 'ruins' || enemy.status === 'suppressed' ? 120 : 85;
        whyKey = 'coach.why_assault';
      }

      if (!bestStrike || score > bestStrike.score) {
        bestStrike = { unit: u, enemy, uDef, eDef, pv, score, whyKey };
      }
    }
  }

  if (bestStrike) {
    return {
      kind: 'attack',
      unitId: bestStrike.unit.uid,
      unitNameKey: bestStrike.uDef?.nameKey || 'unit.inf.name',
      targetId: bestStrike.enemy.uid,
      targetNameKey: bestStrike.eDef?.nameKey || 'unit.inf.name',
      fromX: bestStrike.unit.x,
      fromY: bestStrike.unit.y,
      toX: bestStrike.enemy.x,
      toY: bestStrike.enemy.y,
      moveKey: 'coach.move_attack',
      whyKey: bestStrike.whyKey,
      params: {
        unit: bestStrike.uDef?.nameKey,
        target: bestStrike.eDef?.nameKey,
        x: bestStrike.enemy.x,
        y: bestStrike.enemy.y,
        dmg: bestStrike.pv.expectedDamage
      },
      accent: '#ef4444',
      highlightBtnId: null
    };
  }

  // 4. Urgent Truck Resupply if an adjacent squad (<=2t) has depleted ammo/battery/wounded (e.g. FPV 1/3)
  for (const truck of playerUnits) {
    if (truck.typeId !== 'supply_truck' || (truck.ap || 0) < GAME_CONSTANTS.RESUPPLY_AP_COST) continue;
    if ((truck.resupplyCharges || 0) <= 0) continue;
    const needy = playerUnits.find(
      (a) =>
        a.uid !== truck.uid &&
        manhattanDist(a.x, a.y, truck.x, truck.y) <= (GAME_CONSTANTS.TRUCK_RESUPPLY_RADIUS || 2) &&
        (a.hasWounded ||
          (a.maxAmmo !== null && a.ammo < a.maxAmmo) ||
          (a.maxBattery !== null && a.battery < a.maxBattery))
    );
    if (needy) {
      const tDef = getTypeDef(truck);
      const nDef = getTypeDef(needy);
      return {
        kind: 'resupply',
        unitId: truck.uid,
        unitNameKey: tDef?.nameKey || 'unit.supply_truck.name',
        targetId: needy.uid,
        targetNameKey: nDef?.nameKey || 'unit.inf.name',
        fromX: truck.x,
        fromY: truck.y,
        toX: needy.x,
        toY: needy.y,
        moveKey: 'coach.move_resupply',
        whyKey: 'coach.why_resupply',
        params: { unit: tDef?.nameKey, target: nDef?.nameKey, x: needy.x, y: needy.y },
        accent: '#4ade80',
        highlightBtnId: null
      };
    }
  }

  // 5. Debut Recon: if enemies are hidden in fog (<2 visible) and Recon UAV is ready, launch Recon pass!
  if (visibleEnemies.length < 2) {
    const recDrone = playerUnits.find((u) => {
      const d = getTypeDef(u);
      return (
        d?.abilities?.includes('recon_drone') &&
        !u.acted &&
        (u.ap || 0) >= GAME_CONSTANTS.RECON_AP_COST &&
        (u.battery == null || u.battery > 0)
      );
    });
    if (recDrone) {
      // Pick the best fogged tile ahead of our frontline (center-north)
      let bestFog = { x: Math.floor(state.width * 0.5), y: Math.max(2, Math.floor(state.height * 0.28)) };
      let bestFogScore = -1e9;
      for (let y = 1; y < Math.floor(state.height * 0.65); y++) {
        for (let x = 2; x < state.width - 2; x++) {
          if (state.fog?.player?.[y]?.[x] !== 1) continue;
          let fogNeighbors = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (state.fog?.player?.[y + dy]?.[x + dx] === 1) fogNeighbors++;
            }
          }
          const sc = fogNeighbors * 4 - Math.abs(x - Math.floor(state.width * 0.5)) * 2 - Math.abs(y - Math.floor(state.height * 0.3)) * 3;
          if (sc > bestFogScore) {
            bestFogScore = sc;
            bestFog = { x, y };
          }
        }
      }
      const rDef = getTypeDef(recDrone);
      return {
        kind: 'recon',
        unitId: recDrone.uid,
        unitNameKey: rDef?.nameKey || 'unit.rec.name',
        fromX: recDrone.x,
        fromY: recDrone.y,
        toX: bestFog.x,
        toY: bestFog.y,
        moveKey: 'coach.move_recon',
        whyKey: 'coach.why_recon',
        params: { unit: rDef?.nameKey, x: bestFog.x, y: bestFog.y },
        accent: '#38bdf8',
        highlightBtnId: null
      };
    }
  }

  // 6. Debut & Maneuver: best frontline squad seizing a Strongpoint Building (+2 vision, 60% cover), Trench, or Flank
  let bestMove = null;
  const goalX = Math.floor(state.width * 0.5);
  const goalY = 2;

  for (const u of playerUnits) {
    if (!COACH_FRONTLINE_TYPES.has(u.typeId) || u.moved || (u.ap || 0) < 1) continue;
    const uDef = getTypeDef(u);
    const reach = MapEngine.getReachableTiles(state, u) || [];
    if (!reach.length) continue;
    const isSquishy = u.typeId === 'atg' || u.typeId === 'eng';

    for (const m of reach) {
      const exposed = coachTileExposed(state, m.x, m.y, threatMap);
      if (isSquishy && exposed) continue;
      const tile = getTile(state, m.x, m.y);
      const curTile = getTile(state, u.x, u.y);
      const distGoal = manhattanDist(m.x, m.y, goalX, goalY);
      const curDist = manhattanDist(u.x, u.y, goalX, goalY);
      const progress = curDist - distGoal;
      if (progress <= 0 && tile?.type !== 'building' && tile?.type !== 'trench') continue;

      let sc = progress * 12;
      let whyKey = 'coach.why_advance';
      if (tile?.type === 'building' && curTile?.type !== 'building') {
        sc += 65;
        whyKey = 'coach.why_building';
      } else if ((tile?.type === 'trench' || tile?.type === 'bunker') && curTile?.type !== 'trench') {
        sc += 34;
        whyKey = 'coach.why_trench';
      } else if (tile?.type === 'ruins' || tile?.type === 'forest') {
        sc += 18;
      }

      if (MapEngine.isTileInSupply(state, 'player', m.x, m.y, u)) sc += 14;
      else sc -= 22;
      if (exposed) sc -= (tile?.type === 'building' || tile?.type === 'trench' ? 14 : 45);
      if (u.typeId === 'inf' || u.typeId === 'ass') sc += 8;

      if (!bestMove || sc > bestMove.score) {
        bestMove = { unit: u, uDef, tile: m, score: sc, whyKey };
      }
    }
  }

  if (bestMove) {
    return {
      kind: 'move',
      unitId: bestMove.unit.uid,
      unitNameKey: bestMove.uDef?.nameKey || 'unit.inf.name',
      fromX: bestMove.unit.x,
      fromY: bestMove.unit.y,
      toX: bestMove.tile.x,
      toY: bestMove.tile.y,
      moveKey: 'coach.move_pos',
      whyKey: bestMove.whyKey,
      params: { unit: bestMove.uDef?.nameKey, x: bestMove.tile.x, y: bestMove.tile.y },
      accent: '#4ade80',
      highlightBtnId: null
    };
  }

  // 7. Safe Supply Truck positioning behind cover (2-3 tiles behind frontline, NEVER exposed!)
  const truck = playerUnits.find((u) => u.typeId === 'supply_truck' && !u.moved && (u.ap || 0) >= 1);
  if (truck) {
    const combatAllies = playerUnits.filter((u) => u.uid !== truck.uid);
    const needyAllies = combatAllies.filter(
      (u) =>
        !u.inSupply ||
        u.hasWounded ||
        (u.maxAmmo !== null && u.ammo < u.maxAmmo) ||
        (u.maxBattery !== null && u.battery < u.maxBattery)
    );
    if (combatAllies.length > 0 && needyAllies.length > 0) {
      const frontY = Math.min(...combatAllies.map((u) => u.y));
      const frontX = Math.round(combatAllies.reduce((sum, u) => sum + u.x, 0) / combatAllies.length);
      const { truckRadius } = MapEngine.getSupplyParams(state, 'player');
      const scoreTruck = (x, y) => {
        if (coachTileExposed(state, x, y, threatMap)) return -1e9;
        if (!MapEngine.getTruckHqDistance(state, 'player', x, y).connected) return -1e9;
        let sc = coachHasCoverShield(state, x, y) ? 45 : 0;
        const behind = y - frontY;
        if (behind >= 2 && behind <= 3) sc += 32;
        else if (behind <= 0) sc -= 80;
        for (const a of needyAllies) {
          const d = manhattanDist(a.x, a.y, x, y);
          if (d <= 2) sc += 36;
          else if (d <= truckRadius) sc += 20;
        }
        sc -= Math.abs(x - frontX) * 2.5;
        return sc;
      };
      const curSc = scoreTruck(truck.x, truck.y);
      let bestSpot = null;
      let bestSc = curSc;
      for (const m of MapEngine.getReachableTiles(state, truck) || []) {
        const sc = scoreTruck(m.x, m.y);
        if (sc > bestSc) {
          bestSc = sc;
          bestSpot = m;
        }
      }
      if (bestSpot && bestSc >= curSc + 18) {
        const tDef = getTypeDef(truck);
        return {
          kind: 'move',
          unitId: truck.uid,
          unitNameKey: tDef?.nameKey || 'unit.supply_truck.name',
          fromX: truck.x,
          fromY: truck.y,
          toX: bestSpot.x,
          toY: bestSpot.y,
          moveKey: 'coach.move_truck',
          whyKey: 'coach.why_truck',
          params: { unit: tDef?.nameKey, x: bestSpot.x, y: bestSpot.y },
          accent: '#4ade80',
          highlightBtnId: null
        };
      }
    }
  }

  // 8. End Turn when all key squads acted and rear units are safe
  return {
    kind: 'end_turn',
    unitId: null,
    fromX: null,
    fromY: null,
    toX: null,
    toY: null,
    moveKey: 'coach.move_end_turn',
    whyKey: 'coach.why_end_turn',
    params: {},
    accent: '#fbbf24',
    highlightBtnId: 'btn-end-turn'
  };
}

export const AIController = Object.freeze({
  resetAiQueue,
  executeNextAiAction,
  runAiTurnSync,
  computeBestPlayerMove
});

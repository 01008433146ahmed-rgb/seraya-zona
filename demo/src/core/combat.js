// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Pure Combat Resolution, EW Jamming, Recon & Victory
// STRICT CORE RULE: 100% deterministic, zero DOM/Canvas/WebAudio/UI strings.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  FACTIONS,
  CONTROL_LINKS,
  WARHEADS,
  WEATHER,
  TIME_OF_DAY,
  TERRAIN,
  VETERAN_TRAITS,
  COMMANDER_TRAITS,
  ATTACHMENTS,
  HQ_SUPPORT,
  DRILL_CONFIG,
  getUnitDrillPips,
  getUnitType,
  getWeaponApCost,
  getUtilityAp, getAvailableCombatAp, spendCombatAp, finishActivation,
  getCombatDifficulty,
  unitHasThermal,
  BAKHMUT_TACTICAL_V2,
  isBakhmutTacticalV2
} from './config.js?v=7e041e77d854';
import {
  nextRand,
  nextRandInt,
  isInBounds,
  getTile,
  getElevation,
  getUnitById,
  getUnitAt,
  getAliveUnits,
  addSummaryEvent,
  evaluateSecondaryObjective,
  observeSector
} from './state.js?v=7e041e77d854';
import { MapEngine } from './map.js?v=7e041e77d854';
import { UnitManager } from './units.js?v=7e041e77d854';

function getUid(unit) {
  return unit ? (unit.uid ?? unit.id) : null;
}

function getTypeDef(unit) {
  if (!unit) return null;
  return getUnitType(unit.typeId || unit.id);
}

function getOpposingTeam(team) {
  return team === 'player' ? 'enemy' : 'player';
}

function manhattanDist(x1, y1, x2, y2) {
  return Math.abs(x1 - x2) + Math.abs(y1 - y2);
}

function hasTrait(unit, traitId) {
  return Array.isArray(unit?.traits) && unit.traits.includes(traitId);
}

function hasAttachment(unit, attId) {
  return Array.isArray(unit?.attachments) && unit.attachments.includes(attId);
}

function getTeamCommanderTrait(state, team) {
  const cmd = state?.commanders?.[team] || (team === 'player' ? state?.leader : null);
  return cmd?.traitId ? COMMANDER_TRAITS[cmd.traitId] || null : null;
}

function hasEnemyTrenchEwNear(state, attackerTeam, tx, ty) {
  const enemyTeam = getOpposingTeam(attackerTeam);
  const enemies = getAliveUnits(state, enemyTeam);
  const radius = ATTACHMENTS.trench_ew?.jamRadius || 1;
  return enemies.some(
    (e) =>
      e.embarkedInId == null &&
      hasAttachment(e, 'trench_ew') &&
      manhattanDist(e.x, e.y, tx, ty) <= radius
  );
}

function getTeamModifiers(state, team) {
  const factionId = team === 'player' ? state.playerFaction : state.aiFaction;
  return FACTIONS[factionId]?.modifiers || {};
}

function getFogGrid(state, team) {
  const fogKey = team === 'enemy' ? 'ai' : 'player';
  return state?.fog?.[fogKey] || null;
}

function isFogInitializedForTeam(state, team, unit) {
  const fogGrid = getFogGrid(state, team);
  if (!Array.isArray(fogGrid)) return false;
  if (!unit) return true;
  if (unit.x < 0 || unit.y < 0) return true;
  return fogGrid[unit.y]?.[unit.x] === 0;
}

function hasRerDetectionAt(state, team, x, y) {
  if (!Array.isArray(state.rerBearings)) return false;
  return state.rerBearings.some(
    (b) => b && b.team === team && ((b.tx === x && b.ty === y) || (b.bearingX === x && b.bearingY === y))
  );
}

export function hasCbSignatureAt(state, team, x, y) {
  if (!state || !Array.isArray(state.cbSignatures) || state.cbSignatures.length === 0) return false;
  const curTurn = state.turn || 1;
  return state.cbSignatures.some(
    (sig) =>
      sig &&
      sig.team !== team &&
      sig.x === x &&
      sig.y === y &&
      curTurn <= (sig.expiresTurn ?? curTurn)
  );
}

export function isTileInEnemyEwDome(state, attackerTeam, tx, ty, { visibleOnly = false } = {}) {
  const empty = { inDome: false, ewUnitId: null, ewX: null, ewY: null, ewRadius: 0 };
  if (!state || !Array.isArray(state.ewZones) || state.ewZones.length === 0) return empty;
  const fogGrid = visibleOnly ? getFogGrid(state, attackerTeam) : null;
  for (let i = 0; i < state.ewZones.length; i++) {
    const ew = state.ewZones[i];
    if (!ew || ew.active === false) continue;
    if (ew.turnsLeft !== undefined && ew.turnsLeft <= 0) continue;
    if (ew.team === attackerTeam) continue;
    const ownerUid = ew.unitUid ?? ew.unitId ?? null;
    let owner = null;
    if (ownerUid !== null) {
      owner = getUnitById(state, ownerUid);
      if (owner && !owner.alive) continue;
    }
    if (visibleOnly) {
      const ewVisible = Boolean(
        owner?.spotted ||
        (fogGrid?.[ew.y]?.[ew.x] === 0 && owner?.concealedFor?.[attackerTeam] !== true)
      );
      if (!ewVisible) continue;
    }
    const radius = Math.max(1, ew.radius || GAME_CONSTANTS.EW_DOME_RADIUS || 4);
    if (manhattanDist(tx, ty, ew.x, ew.y) <= radius) {
      return { inDome: true, ewUnitId: ownerUid, ewX: ew.x, ewY: ew.y, ewRadius: radius };
    }
  }
  return empty;
}

export function isEnemyKnownToTeam(state, team, enemy, allowRer = false) {
  if (!enemy || !enemy.alive || enemy.embarkedInId != null) return false;
  if (state.fogEnabled === false || enemy.spotted || enemy.ambushRevealed) return true;
  if (allowRer && (hasRerDetectionAt(state, team, enemy.x, enemy.y) || hasCbSignatureAt(state, team, enemy.x, enemy.y))) {
    return true;
  }
  const curTurn = state?.turn || 1;
  const inSpottedTiles = Array.isArray(state?.spottedTiles) && state.spottedTiles.some((st) => {
    if (!st || st.team !== team) return false;
    if (st.expiresTurn != null && st.expiresTurn < curTurn) return false;
    const rad = st.radius ?? 0;
    return manhattanDist(st.x, st.y, enemy.x, enemy.y) <= rad;
  });
  if (inSpottedTiles) return true;
  const fogGrid = getFogGrid(state, team);
  if (fogGrid?.[enemy.y]?.[enemy.x] === 0) {
    if (enemy.concealedFor?.[team] === true) return false;
    return true;
  }
  return false;
}

export function unitBypassesLos(unitType) {
  if (!unitType) return false;
  if (unitType.id === 'fpv' || unitType.id === 'fpv_fiber') return true;
  if (unitType.abilities?.includes('indirect') || unitType.abilities?.includes('drone')) return true;
  if (unitType.chassis === 'air_low' || unitType.chassis === 'air_high') return true;
  if (unitType.category === 'drone' && unitType.chassis !== 'naval') return true;
  return false;
}

function isUnitLowSupply(unit) {
  return unit.inSupply === false || unit.status === 'out_of_supply';
}

function resolveRollDamage(state, expectedDamage) {
  const minR = GAME_CONSTANTS.MIN_DAMAGE_ROLL ?? 0.9;
  const maxR = GAME_CONSTANTS.MAX_DAMAGE_ROLL ?? 1.1;
  const roll = minR + nextRand(state) * (maxR - minR);
  return Math.max(1, Math.round(expectedDamage * roll));
}

/**
 * Shared deterministic armor damage reduction & capping for indirect mortar / HE strikes.
 * Used identically by `previewAttack` and `resolveAttack` (direct + splash) so UI forecasts
 * never diverge from actual combat resolution.
 * @param {object} unitType
 * @param {object|null} targetType
 * @param {number} rawDamage
 * @param {{ isSplash?: boolean }} [opts]
 * @returns {{ expectedDamage: number, minDamage: number, maxDamage: number, capMin: number|null, capMax: number|null }}
 */
export function computeIndirectArmorDamageRange(unitType, targetType, rawDamage, opts = {}) {
  const minRoll = GAME_CONSTANTS.MIN_DAMAGE_ROLL ?? 0.9;
  const maxRoll = GAME_CONSTANTS.MAX_DAMAGE_ROLL ?? 1.1;
  const baseExpected = Math.max(1, Math.round(rawDamage));
  let expectedDamage = baseExpected;
  let minDamage = Math.max(1, Math.round(rawDamage * minRoll));
  let maxDamage = Math.max(1, Math.round(rawDamage * maxRoll));
  let capMin = null;
  let capMax = null;

  if (unitType?.id === 'mor' && targetType && !targetType.staticObj) {
    if (opts.isSplash) {
      if (targetType.id === 'tnk' || (targetType.armor || 0) >= 2) {
        capMax = 6;
        expectedDamage = Math.min(capMax, baseExpected);
        minDamage = Math.min(capMax, minDamage);
        maxDamage = Math.min(capMax, maxDamage);
      } else if (targetType.id === 'apc' || targetType.id === 'ifv' || targetType.armor === 1) {
        capMax = 12;
        expectedDamage = Math.min(capMax, baseExpected);
        minDamage = Math.min(capMax, minDamage);
        maxDamage = Math.min(capMax, maxDamage);
      }
    } else if (targetType.id === 'tnk' || (targetType.armor || 0) >= 2) {
      // Heavy MBT armor vs 82mm mortar fragmentation: strict <= 11 HP cap (optics/tracks + guaranteed suppression)
      capMin = GAME_CONSTANTS.MORTAR_VS_TANK_MIN_DMG || 6;
      capMax = Math.min(11, GAME_CONSTANTS.MORTAR_VS_TANK_MAX_DMG || 11);
      const scaled = Math.round(rawDamage * 0.22);
      expectedDamage = Math.max(capMin, Math.min(capMax - 1, scaled));
      minDamage = Math.max(capMin, Math.round(expectedDamage * minRoll));
      maxDamage = Math.min(capMax, Math.round(expectedDamage * maxRoll));
    } else if (targetType.id === 'apc' || targetType.id === 'ifv' || targetType.armor === 1) {
      // Medium APC/IFV armor vs 82mm mortar: respects cover reduction while capping open-field hits at 18..25 HP
      capMin = GAME_CONSTANTS.MORTAR_VS_APC_MIN_DMG || 18;
      capMax = GAME_CONSTANTS.MORTAR_VS_APC_MAX_DMG || 25;
      const scaled = Math.max(1, Math.round(rawDamage * 0.55));
      const coverAdjustedMin = rawDamage < capMin ? Math.max(1, Math.min(capMin, scaled)) : capMin;
      expectedDamage = Math.max(coverAdjustedMin, Math.min(capMax - 2, scaled));
      minDamage = Math.max(Math.min(capMin - 2, coverAdjustedMin), Math.round(expectedDamage * minRoll));
      maxDamage = Math.min(capMax, Math.round(expectedDamage * maxRoll));
      capMin = minDamage;
    }
  }

  return { expectedDamage, minDamage, maxDamage, capMin, capMax };
}

function clampRolledDamageToPreview(rolledDamage, unitType, targetType, preview, opts = null) {
  let dmg = Math.max(1, Math.round(rolledDamage));
  if (unitType?.id === 'mor' && targetType && !targetType.staticObj) {
    if (preview && preview.minDamage > 0 && preview.maxDamage >= preview.minDamage) {
      dmg = Math.max(preview.minDamage, Math.min(preview.maxDamage, dmg));
    }
    if (targetType.id === 'tnk' || (targetType.armor || 0) >= 2) {
      const capMin = GAME_CONSTANTS.MORTAR_VS_TANK_MIN_DMG || 6;
      const capMax = Math.min(11, GAME_CONSTANTS.MORTAR_VS_TANK_MAX_DMG || 11);
      dmg = Math.max(capMin, Math.min(capMax, dmg));
    } else if (targetType.id === 'apc' || targetType.id === 'ifv' || targetType.armor === 1) {
      const capMax = GAME_CONSTANTS.MORTAR_VS_APC_MAX_DMG || 25;
      dmg = Math.min(capMax, dmg);
    }
  } else if (
    unitType?.id === 'ass' &&
    opts?.weaponMode === 'grenade' &&
    targetType &&
    !targetType.staticObj &&
    (targetType.id === 'tnk' || (targetType.armor || 0) >= 2)
  ) {
    const gMin = GAME_CONSTANTS.ASSAULT_GRENADE_TANK_MIN_DMG || 10;
    const gMax = GAME_CONSTANTS.ASSAULT_GRENADE_TANK_MAX_DMG || 14;
    dmg = Math.max(gMin, Math.min(gMax, dmg));
  } else if (preview && preview.minDamage === 0 && preview.maxDamage <= 1) {
    dmg = Math.max(0, Math.min(preview.maxDamage, dmg));
  }
  return dmg;
}

function removeOwnedEwZones(state, unitUid) {
  if (!Array.isArray(state.ewZones) || unitUid === null || unitUid === undefined) return;
  state.ewZones = state.ewZones.filter((z) => z && z.unitUid !== unitUid && z.unitId !== unitUid);
}

export function computeVehicleHitArc(attacker, target, tx, ty) {
  if (!attacker || !target) return { hitArc: null, flankHit: false, rearHit: false, angleDeg: null };
  const targetType = getTypeDef(target);
  const isVehicle = Boolean(
    targetType &&
    !targetType.staticObj &&
    (targetType.id === 'tnk' || targetType.id === 'apc' || targetType.id === 'ifv' || (targetType.armor || 0) >= 1)
  );
  if (!isVehicle) return { hitArc: null, flankHit: false, rearHit: false, angleDeg: null };
  const defaultYaw = target.team === 'enemy' ? -Math.PI / 2 : Math.PI / 2;
  const yaw = Number.isFinite(target.facingYaw) ? target.facingYaw : defaultYaw;
  const fx = Math.cos(yaw);
  const fy = -Math.sin(yaw);
  const dx = attacker.x - tx;
  const dy = attacker.y - ty;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return { hitArc: 'front', flankHit: false, rearHit: false, angleDeg: 0 };
  const dot = Math.max(-1, Math.min(1, (fx * dx + fy * dy) / len));
  const angleDeg = Math.round((Math.acos(dot) * 180) / Math.PI);
  if (angleDeg <= 45) {
    return { hitArc: 'front', flankHit: false, rearHit: false, angleDeg };
  }
  if (angleDeg <= 135) {
    return { hitArc: 'flank', flankHit: true, rearHit: false, angleDeg };
  }
  return { hitArc: 'rear', flankHit: false, rearHit: true, angleDeg };
}

export function isTileSpottedForTeam(state, team, tx, ty) {
  if (!state || !isInBounds(state, tx, ty)) return false;
  if (state.fogEnabled === false || hasCbSignatureAt(state, team, tx, ty)) return true;
  const target = getUnitAt(state, tx, ty);
  const teamFog = getFogGrid(state, team);
  const fogRevealed = Array.isArray(teamFog) ? teamFog[ty]?.[tx] === 0 : true;
  const curTurn = state.turn || 1;
  const inSpottedTiles = Array.isArray(state.spottedTiles) && state.spottedTiles.some((st) => {
    if (!st || st.team !== team) return false;
    if (st.expiresTurn != null && st.expiresTurn < curTurn) return false;
    const rad = st.radius ?? 0;
    return manhattanDist(st.x, st.y, tx, ty) <= rad;
  });
  if (target && target.alive && target.team !== team) {
    if (target.spotted || target.ambushRevealed) return true;
    if (inSpottedTiles) return true;
    if (hasRerDetectionAt(state, team, tx, ty)) return true;
    if (target.concealedFor?.[team] === true) return false;
    return fogRevealed;
  }
  return Boolean(fogRevealed || inSpottedTiles);
}

function applyDamageToUnit(state, attacker, target, amount, warheadDef, suppressChance, events, killedIds, suppressedIds) {
  if (!target || !target.alive || amount <= 0) return { amount: 0, killed: false, ambushBroken: false };

  const targetUid = getUid(target);
  const targetType = getTypeDef(target);
  const wasAmbushOrOverwatch = Boolean(
    target.overwatch ||
    target.overwatchReady ||
    target.entrenched ||
    target.ambushPosture ||
    (target.concealedFor && (target.concealedFor.player || target.concealedFor.enemy))
  );
  let ambushBroken = false;
  if (isBakhmutTacticalV2(state) && amount > 0) {
    target.overwatch = false;
    target.overwatchReady = false;
    target.overwatchUsedThisTurn = true;
    target.ambushRevealed = true;
    target.entrenched = false;
    target.ambushPosture = false;
    if (target.concealedFor) {
      target.concealedFor.player = false;
      target.concealedFor.enemy = false;
    }
    if (Array.isArray(state.pendingTelegraphs) && state.pendingTelegraphs.length > 0) {
      state.pendingTelegraphs = state.pendingTelegraphs.filter((tg) => tg && tg.sourceUid !== targetUid);
    }
    if (wasAmbushOrOverwatch) {
      ambushBroken = true;
      events.push({ type: 'ambush_broken', unitId: targetUid, x: target.x, y: target.y });
      addSummaryEvent(
        state,
        'summary.ambush_broken',
        { unit: targetType?.nameKey || target.typeId, unitKey: targetType?.nameKey || target.typeId },
        target.team
      );
    }
  }
  target.hp -= amount;

  if (state.stats) {
    const isUnitAttacker = Boolean(attacker && typeof attacker === 'object');
    if (attacker?.team === 'player' || attacker === 'player') {
      state.stats.playerDamage = (state.stats.playerDamage || 0) + amount;
      if (isUnitAttacker) {
        state.stats.playerUnitDamage = (state.stats.playerUnitDamage || 0) + amount;
      } else {
        state.stats.playerHqDamage = (state.stats.playerHqDamage || 0) + amount;
      }
    } else {
      state.stats.enemyDamage = (state.stats.enemyDamage || 0) + amount;
      if (isUnitAttacker) {
        state.stats.enemyUnitDamage = (state.stats.enemyUnitDamage || 0) + amount;
      } else {
        state.stats.enemyHqDamage = (state.stats.enemyHqDamage || 0) + amount;
      }
    }
  }

  let killed = false;
  let critWoundedNow = false;
  if (target.hp <= 0) {
    const isMassiveOverkill = Boolean(
      (warheadDef?.id === 'he_area' || warheadDef?.id === 'top_attack') &&
      Math.abs(target.hp) >= Math.round((target.maxHp || 100) * 0.35)
    );
    const canEnterCritWound = Boolean(
      target.team === 'player' &&
      targetType?.chassis === 'foot' &&
      !targetType?.staticObj &&
      !targetType?.oneShot &&
      !target.critWounded &&
      !isMassiveOverkill
    );
    if (canEnterCritWound) {
      target.hp = 1;
      target.alive = true;
      target.critWounded = true;
      target.critWoundTurns = 2;
      target.bleeding = false;
      target.bleedDamage = 0;
      finishActivation(target);
      target.acted = true;
      target.moved = true;
      target.status = 'immobilized';
      target.suppressed = true;
      critWoundedNow = true;
      UnitManager.adjustUnitMorale?.(state, target, -25);
      for (const ally of state.units || []) {
        if (!ally || !ally.alive || ally.uid === targetUid || ally.team !== target.team) continue;
        if (manhattanDist(ally.x, ally.y, target.x, target.y) <= 3) {
          UnitManager.adjustUnitMorale?.(state, ally, -15);
        }
      }
      events.push({ type: 'crit_wounded', unitId: targetUid, x: target.x, y: target.y, turns: 2 });
      addSummaryEvent(state, 'summary.crit_wounded', { unit: targetType?.nameKey || target.typeId, unitKey: targetType?.nameKey || target.typeId }, target.team);
    } else {
      target.hp = 0;
      target.alive = false;
      target.critWounded = false;
      target.bleeding = false;
      killed = true;
      killedIds.push(targetUid);
      removeOwnedEwZones(state, targetUid);
      if (attacker && typeof attacker === 'object' && attacker.alive) {
        UnitManager.adjustUnitMorale?.(state, attacker, 10);
      }
      for (const ally of state.units || []) {
        if (!ally || !ally.alive || ally.uid === targetUid || ally.team !== target.team) continue;
        if (manhattanDist(ally.x, ally.y, target.x, target.y) <= 3) {
          UnitManager.adjustUnitMorale?.(state, ally, -15);
        }
      }
    }
  }
  if (killed) {

    // Permanent Battlefield Memory: destroyed armored/wheeled vehicles leave charred persistent wrecks
    // until match end, smoking continuously & providing +15% cover bonus to infantry on this tile!
    const deadChassis = targetType?.chassis || 'foot';
    if (deadChassis === 'tracked' || deadChassis === 'wheeled') {
      if (!Array.isArray(state.wrecks)) state.wrecks = [];
      const wreckTile = getTile(state, target.x, target.y);
      const alreadyHas = state.wrecks.some((w) => w && w.x === target.x && w.y === target.y);
      if (!alreadyHas && wreckTile && wreckTile.type !== 'water') {
        const defaultYaw = target.team === 'player' ? Math.PI * 0.5 : -Math.PI * 0.5;
        const inheritedYaw = Number.isFinite(target.facingYaw) ? target.facingYaw : defaultYaw;
        state.wrecks.push({
          id: `wreck_${targetUid}_t${state.turn}`,
          unitId: targetUid,
          typeId: target.typeId,
          faction: target.faction || (target.team === 'player' ? state.playerFaction : state.aiFaction),
          x: target.x,
          y: target.y,
          yaw: inheritedYaw,
          turretOff: Boolean(
            (target.typeId === 'tnk' || target.typeId === 'apc') &&
            (warheadDef?.id === 'top_attack' || amount >= 45)
          )
        });
        wreckTile.hasWreck = true;
        wreckTile.scorched = true;
      }
    }

    if (Array.isArray(target.cargoIds) && target.cargoIds.length > 0) {
      for (const pUid of target.cargoIds) {
        const passenger = getUnitById(state, pUid);
        if (passenger && passenger.alive) {
          passenger.hp = 0;
          passenger.alive = false;
          passenger.embarkedInId = null;
          killedIds.push(getUid(passenger));
          if (passenger.team === 'player') {
            events.push({
              type: 'squad_radio',
              trigger: 'unit_lost',
              unitId: getUid(passenger),
              callsignKey: passenger.callsignKey || null,
              callsignNum: passenger.callsignNum || 0,
              unitTypeKey: getTypeDef(passenger)?.nameKey || passenger.typeId,
              lineKey: 'radio.trig.unit_lost',
              x: target.x,
              y: target.y,
              urgent: true
            });
          }
        }
      }
      target.cargoIds = [];
    }

    if (target.team === 'player') {
      events.push({
        type: 'squad_radio',
        trigger: 'unit_lost',
        unitId: targetUid,
        callsignKey: target.callsignKey || null,
        callsignNum: target.callsignNum || 0,
        unitTypeKey: targetType?.nameKey || target.typeId,
        lineKey: 'radio.trig.unit_lost',
        x: target.x,
        y: target.y,
        urgent: true
      });
    }

    if (state.stats) {
      if (target.team === 'enemy') {
        state.stats.playerKills = (state.stats.playerKills || 0) + 1;
      } else {
        state.stats.enemyKills = (state.stats.enemyKills || 0) + 1;
      }
    }
    let xpRes = null;
    if (attacker && typeof attacker === 'object' && attacker.alive !== undefined) {
      xpRes = UnitManager.awardXp?.(state, attacker, Math.round(amount * 0.4) + GAME_CONSTANTS.KILL_XP_REWARD, true) || null;
      if (attacker.team === 'player' && target.team === 'enemy') {
        const attType = getTypeDef(attacker);
        const attUid = getUid(attacker);
        if (xpRes?.becameVeteran) {
          const vetLines = ['radio.trig.vet_1', 'radio.trig.vet_2'];
          const vetKey = vetLines[nextRandInt(state, 0, vetLines.length - 1)];
          events.push({
            type: 'squad_radio',
            trigger: 'veteran_promoted',
            unitId: attUid,
            callsignKey: attacker.callsignKey || null,
            callsignNum: attacker.callsignNum || 0,
            unitTypeKey: attType?.nameKey || attacker.typeId,
            kills: attacker.kills || GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2,
            lineKey: vetKey,
            x: attacker.x,
            y: attacker.y
          });
        } else {
          const isVehicleTarget = Boolean(
            targetType?.armor > 0 ||
            targetType?.category === 'armor' ||
            targetType?.chassis === 'tracked' ||
            targetType?.chassis === 'wheeled'
          );
          const killLines = isVehicleTarget
            ? ['radio.trig.kill_armor_1', 'radio.trig.kill_armor_2', 'radio.trig.kill_1']
            : ['radio.trig.kill_1', 'radio.trig.kill_2', 'radio.trig.kill_3'];
          const killKey = killLines[nextRandInt(state, 0, killLines.length - 1)];
          events.push({
            type: 'squad_radio',
            trigger: 'kill',
            unitId: attUid,
            callsignKey: attacker.callsignKey || null,
            callsignNum: attacker.callsignNum || 0,
            unitTypeKey: attType?.nameKey || attacker.typeId,
            lineKey: killKey,
            x: target.x,
            y: target.y
          });
        }
      }
    }

    // Step 2 Scarcity Risk: destroying a supply_truck with remaining cargo (supplyPool > 0)
    // detonates its ammo load — 25..35 HP shrapnel + suppression in radius 1!
    if (target.typeId === 'supply_truck') {
      const remPool = target.supplyPool ?? target.resupplyCharges ?? 0;
      if (remPool > 0) {
        target.supplyPool = 0;
        target.resupplyCharges = 0;
        if (state.stats) {
          state.stats.supplyDetonations = (state.stats.supplyDetonations || 0) + 1;
        }
        events.push({
          type: 'explosion',
          x: target.x,
          y: target.y,
          scale: 1.55,
          warhead: 'he_area',
          ammoCookoff: true
        });
        addSummaryEvent(
          state,
          'summary.supply_detonated',
          { x: target.x, y: target.y, pool: remPool },
          target.team
        );
        const minC = GAME_CONSTANTS.SUPPLY_COOKOFF_MIN_DMG || 25;
        const maxC = GAME_CONSTANTS.SUPPLY_COOKOFF_MAX_DMG || 35;
        const nearby = getAliveUnits(state).filter(
          (u) =>
            u.uid !== targetUid &&
            u.embarkedInId == null &&
            manhattanDist(u.x, u.y, target.x, target.y) <= 1
        );
        for (const nu of nearby) {
          const cookDmg = nextRandInt(state, minC, maxC);
          applyDamageToUnit(state, attacker, nu, cookDmg, WARHEADS.he_area, 0, events, killedIds, suppressedIds);
          if (nu.alive && !getTypeDef(nu)?.staticObj) {
            nu.status = 'suppressed';
            nu.suppressed = true;
            nu.overwatchReady = false;
            nu.overwatch = false;
            nu._recoverTurn = (state.turn || 1) + 1;
            const nuUid = getUid(nu);
            if (!suppressedIds.includes(nuUid)) suppressedIds.push(nuUid);
            events.push({ type: 'suppress', unitId: nuUid, x: nu.x, y: nu.y });
          }
        }
      }
    }
  } else if (!critWoundedNow) {
    // EU4-style Drill Dilution on casualties: losing squad members erodes cohesion & drill!
    if ((target.drill || 0) > 0 && amount > 0 && target.maxHp > 0) {
      const lossRatio = amount / target.maxHp;
      const drillLoss = Math.max(4, Math.round(lossRatio * (DRILL_CONFIG.CASUALTY_DILUTION_MULT || 75)));
      target.drill = Math.max(0, Math.round((target.drill || 0) - drillLoss));
    }
    // Step 5: Heavy hit morale drop & Bleeding infliction on surviving foot squads
    if (amount >= Math.max(15, Math.round((target.maxHp || 100) * 0.22))) {
      UnitManager.adjustUnitMorale?.(state, target, -10);
    }
    if (
      targetType?.chassis === 'foot' &&
      !targetType?.staticObj &&
      !target.bleeding &&
      !target.critWounded &&
      (amount >= Math.max(15, Math.round((target.maxHp || 100) * 0.25)) ||
        (target.hp <= Math.round((target.maxHp || 100) * 0.55) && amount >= 12))
    ) {
      const guaranteedBleed = amount >= Math.round((target.maxHp || 100) * 0.35);
      if (guaranteedBleed || nextRand(state) < 0.65) {
        target.bleeding = true;
        target.bleedDamage = Math.max(6, Math.round((target.maxHp || 100) * 0.10));
        events.push({ type: 'bleeding_inflicted', unitId: targetUid, x: target.x, y: target.y, bleedDamage: target.bleedDamage });
      }
    }
    if (attacker && typeof attacker === 'object' && attacker.alive !== undefined) {
      UnitManager.awardXp?.(state, attacker, Math.round(amount * 0.35), false);
    }
    const targetCmdTrait = getTeamCommanderTrait(state, target.team);
    const k9Resist = hasAttachment(target, 'k9_dog') ? (ATTACHMENTS.k9_dog.suppressResist || 0.45) : 0;
    const cmdResist = targetCmdTrait?.suppressResist || 0;
    const effectiveSuppressChance = Math.max(0, suppressChance * (1 - k9Resist) * (1 - cmdResist));

    const canSuppress =
      !hasTrait(target, 'iron_commander') &&
      !targetType?.staticObj &&
      effectiveSuppressChance > 0 &&
      target.status !== 'immobilized';
    if (canSuppress && nextRand(state) < effectiveSuppressChance) {
      UnitManager.adjustUnitMorale?.(state, target, -12);
      const isConcussiveHit =
        targetType?.category === 'infantry' &&
        (warheadDef?.id === 'he_area' || warheadDef?.id === 'top_attack' || amount >= 25);
      if (isConcussiveHit && nextRand(state) < 0.45) {
        target.status = 'concussed';
        target.suppressed = true;
        target.overwatchReady = false;
        target.overwatch = false;
        target._recoverTurn = state.turn + 1;
        suppressedIds.push(targetUid);
        if (state.stats) state.stats.concussions = (state.stats.concussions || 0) + 1;
        events.push({ type: 'concuss', unitId: targetUid, x: target.x, y: target.y });
      } else {
        target.status = 'suppressed';
        target.suppressed = true;
        target.overwatchReady = false;
        target.overwatch = false;
        target._recoverTurn = state.turn + 1;
        suppressedIds.push(targetUid);
        events.push({ type: 'suppress', unitId: targetUid, x: target.x, y: target.y });
      }
    }

    // Wounded ("300-e" / Golden Hour) roll for surviving infantry
    if (
      targetType?.category === 'infantry' &&
      !targetType.staticObj &&
      !target.hasWounded &&
      (target.hp <= target.maxHp * (GAME_CONSTANTS.WOUNDED_HP_THRESHOLD || 0.65) || amount >= 20)
    ) {
      const tile = getTile(state, target.x, target.y);
      let woundChance = 0.45;
      if (hasAttachment(target, 'k9_dog')) {
        woundChance *= ATTACHMENTS.k9_dog.woundedChanceMult || 0.65;
      }
      if (tile?.type === 'bunker') {
        woundChance *= 0.65;
      }
      if (nextRand(state) < woundChance) {
        const extraTimer = targetCmdTrait?.woundedTimerBonus || 0;
        const evacTimer = (GAME_CONSTANTS.WOUNDED_EVAC_TURNS || 4) + extraTimer;
        target.hasWounded = true;
        target.woundedTimer = evacTimer;
        if (state.stats) state.stats.woundedCount = (state.stats.woundedCount || 0) + 1;
        events.push({ type: 'wounded', unitId: targetUid, x: target.x, y: target.y, timer: evacTimer });
        addSummaryEvent(
          state,
          'summary.unit_wounded',
          { unit: targetType.nameKey, unitKey: targetType.nameKey, turns: evacTimer },
          target.team
        );
      }
    }

    // Critical damage radio callout (HP < 35%, fires strictly once per HP drop)
    if (
      target.team === 'player' &&
      target.alive &&
      !targetType?.staticObj &&
      target.maxHp > 0 &&
      (target.hp / target.maxHp) < 0.35 &&
      !target.critRadioSent
    ) {
      target.critRadioSent = true;
      const isArmorCrit = Boolean(
        (targetType?.armor || 0) > 0 ||
        targetType?.category === 'armor' ||
        targetType?.chassis === 'tracked' ||
        targetType?.chassis === 'wheeled'
      );
      const critLines = isArmorCrit
        ? ['radio.trig.crit_armor_1', 'radio.trig.crit_armor_2']
        : ['radio.trig.crit_inf_1', 'radio.trig.crit_inf_2', 'radio.trig.crit_inf_3'];
      const critKey = critLines[nextRandInt(state, 0, critLines.length - 1)];
      events.push({
        type: 'squad_radio',
        trigger: 'critical_hp',
        unitId: targetUid,
        callsignKey: target.callsignKey || null,
        callsignNum: target.callsignNum || 0,
        unitTypeKey: targetType?.nameKey || target.typeId,
        lineKey: critKey,
        x: target.x,
        y: target.y
      });
    }
  }

  events.push({
    type: 'damage',
    unitId: targetUid,
    attackerTypeId: attacker?.typeId || null,
    x: target.x,
    y: target.y,
    amount,
    killed
  });

  return { amount, killed, ambushBroken };
}

/**
 * Determine if an attack or sortie from `attacker` to `(tx, ty)` is jammed by opposing EW domes.
 * @param {object} state
 * @param {object} attacker
 * @param {number} tx
 * @param {number} ty
 * @returns {{ jammed: boolean, ewUnitId: string|number|null, reasonKey: string|null }}
 */
export function isTargetJammedByEw(state, attacker, tx, ty) {
  const empty = { jammed: false, ewUnitId: null, reasonKey: null };
  if (!state || !attacker || !state.ewZones || state.ewZones.length === 0) return empty;

  const unitType = getTypeDef(attacker);
  if (!unitType) return empty;
  if (attacker.fiberOptic || attacker.ewImmune || unitType.fiberOptic || unitType.ewImmune || unitType.abilities?.includes('ew_immune')) {
    return empty;
  }

  const link = CONTROL_LINKS[unitType.controlLink];
  if (!link || link.jamImmune) return empty;
  if (unitType.controlLink === 'fiber_optic' || unitType.controlLink === 'satellite' || unitType.controlLink === 'crew') {
    return empty;
  }

  const zones = Array.isArray(state.ewZones) ? state.ewZones : [];
  for (const ew of zones) {
    if (!ew || ew.active === false) continue;
    if (ew.turnsLeft !== undefined && ew.turnsLeft <= 0) continue;
    if (ew.team === attacker.team) continue;

    const ownerUid = ew.unitUid ?? ew.unitId ?? null;
    if (ownerUid !== null) {
      const owner = getUnitById(state, ownerUid);
      if (owner && !owner.alive) continue;
    }

    const radius = Math.max(1, ew.radius || GAME_CONSTANTS.EW_DOME_RADIUS || 4);
    const dTarget = manhattanDist(tx, ty, ew.x, ew.y);
    const dAttacker = manhattanDist(attacker.x, attacker.y, ew.x, ew.y);

    if (unitType.controlLink === 'radio') {
      if (dTarget <= radius || dAttacker <= radius) {
        if (attacker.team === 'player') ew.detectedByPlayer = true;
        return { jammed: true, ewUnitId: ownerUid, ewX: ew.x, ewY: ew.y, ewRadius: radius, reasonKey: 'combat.jammed_warning' };
      }
    } else if (unitType.controlLink === 'autonomous') {
      const coreRadius = Math.max(1, Math.floor(radius * 0.45));
      if (dTarget <= coreRadius) {
        if (attacker.team === 'player') ew.detectedByPlayer = true;
        return { jammed: true, ewUnitId: ownerUid, ewX: ew.x, ewY: ew.y, ewRadius: radius, reasonKey: 'combat.jammed_warning' };
      }
    }
  }

  return empty;
}

/**
 * Pure check whether a radio-controlled unit is currently standing inside an active enemy EW dome.
 * Fiber-optic (`fpv_fiber` / `fiberOptic: true`) and crewed units are ALWAYS immune (`jammed: false`).
 */
export function isUnitJammedByEnemyEw(state, unit) {
  if (!state || !unit || !unit.alive) return { jammed: false, ewUnitId: null, reasonKey: null };
  return isTargetJammedByEw(state, unit, unit.x, unit.y);
}

/**
 * Compute effective attack range `{ minRange, maxRange }` incorporating weather,
 * fiber-optic tether limits, supply status, and veteran traits.
 * @param {object} state
 * @param {object} unit
 * @returns {{ minRange: number, maxRange: number }}
 */
export function getEffectiveAttackRange(state, unit, opts = null) {
  const unitType = getTypeDef(unit);
  if (!unitType || unitType.range <= 0 || unitType.damage <= 0) {
    return { minRange: 0, maxRange: 0 };
  }

  const minRange = unitType.minRange ?? 1;
  let maxRange = unitType.range;
  if (unitType.id === 'ass') {
    if (opts?.weaponMode === 'grenade') {
      maxRange = GAME_CONSTANTS.ASSAULT_GRENADE_MAX_RANGE || 2;
    } else if (opts?.weaponMode === 'rpg') {
      maxRange = GAME_CONSTANTS.ASSAULT_RPG_MAX_RANGE || 3;
    }
  }

  if (maxRange >= 90) {
    return { minRange, maxRange };
  }

  const isFiberFpv = unitType.id === 'fpv_fiber' || unitType.controlLink === 'fiber_optic';
  const link = CONTROL_LINKS[unitType.controlLink];
  if (link && link.maxTetherRange !== null && link.maxTetherRange !== undefined) {
    maxRange = Math.min(maxRange, link.maxTetherRange);
  }

  const isUav =
    unitType.category === 'drone' ||
    unitType.category === 'recon' ||
    unitType.abilities?.includes('drone');
  const weather = WEATHER[state?.weather];
  // RC4.4: Fiber-optic FPV flies on a physical spool above ground obstacles — never truncated below nominal tether range by wind/fog or ground supply breaks!
  if (isUav && !isFiberFpv && weather && weather.droneRangeDelta) {
    maxRange += weather.droneRangeDelta;
  }

  // Day/Night cycle range adjustments
  const timeDef = TIME_OF_DAY[state?.timeOfDay] || TIME_OF_DAY.day;
  const hasThermal = unitHasThermal(unit);
  if (unitType.isNightBomber && timeDef.nightBomberRangeBonus) {
    maxRange += timeDef.nightBomberRangeBonus;
  } else if (
    !hasThermal &&
    timeDef.opticRangeDelta &&
    unitType.category !== 'artillery' &&
    unitType.controlLink !== 'fiber_optic'
  ) {
    maxRange += timeDef.opticRangeDelta;
  }

  // Commander trait range bonuses
  const cmdTrait = getTeamCommanderTrait(state, unit.team);
  if (cmdTrait) {
    if (cmdTrait.droneRangeBonus && ['drone', 'recon'].includes(unitType.category) && unitType.controlLink !== 'fiber_optic') {
      maxRange += cmdTrait.droneRangeBonus;
    }
    if (cmdTrait.artilleryRangeBonus && unitType.category === 'artillery') {
      maxRange += cmdTrait.artilleryRangeBonus;
    }
  }

  if (hasTrait(unit, 'uav_master') && ['drone', 'recon'].includes(unitType.category)) {
    maxRange += VETERAN_TRAITS.uav_master.rangeBonus || 1;
  }
  if (hasTrait(unit, 'atgm_ace')) {
    maxRange += VETERAN_TRAITS.atgm_ace.rangeBonus || 1;
  }
  if (hasTrait(unit, 'counter_battery') && unitType.category === 'artillery') {
    maxRange += VETERAN_TRAITS.counter_battery.rangeBonus || 1;
  }

  const isCloseInfantryAssault = unitType.id === 'ass' && (!opts?.weaponMode || opts.weaponMode === 'mg' || opts.weaponMode === 'rpg');
  if (!isFiberFpv && !isCloseInfantryAssault && isUnitLowSupply(unit) && maxRange > 2) {
    maxRange -= 1;
  }

  if (isFiberFpv) {
    const nominalFiber = Math.max(unitType.range || 4, link?.maxTetherRange || 4);
    maxRange = Math.max(nominalFiber, maxRange);
  }
  maxRange = Math.max(minRange, Math.max(1, maxRange));
  return { minRange, maxRange };
}

function computeCounterMultiplier(unitType, warhead, targetType, tile, attacker) {
  let mult = 1.0;

  if (targetType) {
    const isArmored = targetType.armor > 0;
    const isSoft =
      targetType.armor === 0 &&
      ['infantry', 'recon', 'support'].includes(targetType.category);

    if (isArmored) {
      mult *= warhead.armorMult ?? 1.0;
    } else if (isSoft) {
      mult *= warhead.infantryMult ?? 1.0;
    }

    if (unitType.counters?.strongAgainst?.includes(targetType.id)) {
      mult *= targetType.armor > 0 ? 1.15 : 1.25;
    } else if (unitType.counters?.weakAgainst?.includes(targetType.id) && mult >= 0.8) {
      mult *= 0.85;
    }

    if (
      (unitType.id === 'inf' || unitType.id === 'ass' || unitType.id === 'eng' || unitType.id === 'par' || unitType.abilities?.includes('clear_building')) &&
      (tile?.type === 'building' || tile?.type === 'bunker' || tile?.type === 'ruins' || targetType.id === 'for' || targetType.id === 'hq_bunker')
    ) {
      // Close-quarters bunker assault (RPGs / breaching charges / grenades) overcomes heavy bunker armor
      if (targetType.id === 'hq_bunker') {
        const hqMult = unitType.id === 'ass' || unitType.id === 'eng' ? 1.55 : unitType.id === 'par' ? 1.35 : 1.2;
        mult = Math.max(mult, 1.0) * hqMult;
      } else if (unitType.id !== 'inf') {
        mult *= 1.35;
      }
    } else if (targetType.id === 'hq_bunker' && (warhead.destroysCover || unitType.abilities?.includes('destroy_cover'))) {
      mult *= 1.35;
    }

    if (isArmored && hasTrait(attacker, 'atgm_ace')) {
      mult *= VETERAN_TRAITS.atgm_ace.antiArmorMult || 1.25;
    }
  } else if (tile?.type === 'bridge' && unitType.abilities?.includes('destroy_bridge')) {
    mult *= 1.6;
  }

  return mult;
}

/**
 * Predict combat outcome from `attacker` against tile `(tx, ty)` without mutating state.
 * @param {object} state
 * @param {object} attacker
 * @param {number} tx
 * @param {number} ty
 * @returns {object}
 */
export function previewAttack(state, attacker, tx, ty, opts = null) {
  const attackerUid = getUid(attacker);
  const unitType = getTypeDef(attacker);
  const invalidBase = {
    valid: false,
    reasonKey: 'fail.already_acted',
    reasonParams: {},
    jammed: false,
    jamReasonKey: null,
    attackerId: attackerUid,
    targetId: null,
    tx,
    ty,
    expectedDamage: 0,
    minDamage: 0,
    maxDamage: 0,
    hitChance: 0,
    coverPct: 0,
    heightBonus: 0,
    weatherMult: 1,
    counterMult: 1,
    counterNoteKey: null,
    isLethal: false,
    armorBypass: false,
    suppressChance: 0,
    aoeCoords: [],
    destroysCover: false
  };

  if (opts?.weaponMode === 'knife') {
    const knifeChk = canKnifeCutFiber(state, attacker, tx, ty);
    if (!knifeChk.ok) {
      return { ...invalidBase, reasonKey: knifeChk.reasonKey || 'weapon_hint.knife_fiber_only_short' };
    }
  }

  if (!state || !attacker || !attacker.alive || attacker.critWounded || attacker.embarkedInId != null || !unitType) {
    return invalidBase;
  }
  if (unitType.damage <= 0 || unitType.range <= 0) {
    return { ...invalidBase, reasonKey: 'fail.no_weapon' };
  }
  if (attacker.acted) {
    return { ...invalidBase, reasonKey: 'fail.already_acted' };
  }
  if ((attacker.deployCooldownLeft || 0) > 0) {
    return {
      ...invalidBase,
      reasonKey: 'fail.deploying',
      reasonParams: { turns: attacker.deployCooldownLeft }
    };
  }
  const shotCost = getWeaponApCost(attacker, opts?.weaponMode);
  if (getAvailableCombatAp(attacker) < shotCost) {
    return {
      ...invalidBase,
      reasonKey: 'fail.no_ap',
      reasonParams: { cur: getAvailableCombatAp(attacker), need: shotCost }
    };
  }
  if (opts?.weaponMode === 'grenade') {
    if (attacker.maxGrenadeAmmo != null && (attacker.grenadeAmmo ?? 0) <= 0) {
      return {
        ...invalidBase,
        reasonKey: 'fail.no_ammo',
        reasonParams: { cur: 0, max: attacker.maxGrenadeAmmo }
      };
    }
  } else if (opts?.weaponMode === 'rpg') {
    if (attacker.maxRpgAmmo != null && (attacker.rpgAmmo ?? 0) <= 0) {
      return {
        ...invalidBase,
        reasonKey: 'fail.no_ammo',
        reasonParams: { cur: 0, max: attacker.maxRpgAmmo }
      };
    }
  } else if (attacker.ammo !== null && attacker.ammo !== undefined && attacker.ammo <= 0) {
    return {
      ...invalidBase,
      reasonKey: 'fail.no_ammo',
      reasonParams: { cur: 0, max: attacker.maxAmmo ?? 0 }
    };
  }
  if (attacker.battery !== null && attacker.battery !== undefined && attacker.battery <= 0) {
    return {
      ...invalidBase,
      reasonKey: 'fail.no_battery',
      reasonParams: { cur: 0, max: attacker.maxBattery ?? 0 }
    };
  }
  if (!isInBounds(state, tx, ty)) {
    return { ...invalidBase, reasonKey: 'hud.ready' };
  }

  const target = getUnitAt(state, tx, ty);
  const tile = getTile(state, tx, ty);
  if (target && target.team === attacker.team) {
    return { ...invalidBase, reasonKey: 'hud.ready' };
  }

  const { minRange, maxRange } = getEffectiveAttackRange(state, attacker, opts);
  const dist = manhattanDist(attacker.x, attacker.y, tx, ty);
  if (dist > maxRange) {
    return {
      ...invalidBase,
      reasonKey: 'fail.too_far',
      reasonParams: { dist, max: maxRange }
    };
  }
  if (dist < minRange) {
    return {
      ...invalidBase,
      reasonKey: 'fail.too_close',
      reasonParams: { dist, min: minRange }
    };
  }

  if (!unitBypassesLos(unitType) && typeof MapEngine?.hasLos === 'function') {
    if (!MapEngine.hasLos(state, attacker.x, attacker.y, tx, ty)) {
      return { ...invalidBase, reasonKey: 'fail.no_los' };
    }
  }

  const aoeCoords = [];
  if (unitType.aoe > 0) {
    for (let dy = -unitType.aoe; dy <= unitType.aoe; dy++) {
      for (let dx = -unitType.aoe; dx <= unitType.aoe; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (Math.abs(dx) + Math.abs(dy) > unitType.aoe) continue;
        const nx = tx + dx;
        const ny = ty + dy;
        if (isInBounds(state, nx, ny)) {
          aoeCoords.push({ x: nx, y: ny });
        }
      }
    }
  }

  if (!target) {
    const canBridgeStrike = tile?.type === 'bridge' && unitType.abilities?.includes('destroy_bridge');
    const isCbTarget = hasCbSignatureAt(state, attacker.team, tx, ty);
    const canAoeGround =
      (unitType.aoe > 0 || (isCbTarget && (unitType.category === 'drone' || unitType.abilities?.includes('indirect')))) &&
      (TERRAIN[tile?.type]?.destructible ||
        hasRerDetectionAt(state, attacker.team, tx, ty) ||
        isCbTarget ||
        aoeCoords.some((c) => {
          const u = getUnitAt(state, c.x, c.y);
          return u && u.alive && u.team !== attacker.team;
        }));
    if (!canBridgeStrike && !canAoeGround) {
      return { ...invalidBase, reasonKey: 'hud.ready' };
    }
  }

  const warhead = WARHEADS[unitType.warhead] || WARHEADS.small_arms;
  const targetType = target ? getTypeDef(target) : null;
  const terrain = TERRAIN[tile?.type] || TERRAIN.grass;
  const destroysCover = Boolean(
    warhead.destroysCover ||
      unitType.abilities?.includes('destroy_cover') ||
      (tile?.type === 'bridge' && unitType.abilities?.includes('destroy_bridge'))
  );

  const ewCheck = isTargetJammedByEw(state, attacker, tx, ty);
  const ewDomeInfo = isTileInEnemyEwDome(state, attacker.team, tx, ty);
  const ewDomeActive = Boolean(ewCheck.jammed || ewDomeInfo.inDome);
  const ewJamChance = ewCheck.jammed ? (GAME_CONSTANTS.EW_RADIO_JAM_CHANCE ?? 0.85) : 0;
  const ewPierce = Boolean(
    ewDomeInfo.inDome &&
    (unitType.controlLink === 'fiber_optic' || unitType.abilities?.includes('ew_immune'))
  );

  const isV2 = isBakhmutTacticalV2(state);
  if (isV2) {
    const isIndirectOrDrone = Boolean(
      unitType.id === 'mor' ||
      unitType.id === 'fpv' ||
      unitType.id === 'fpv_fiber' ||
      unitType.category === 'drone' ||
      unitType.abilities?.includes('indirect')
    );
    if (isIndirectOrDrone && !isTileSpottedForTeam(state, attacker.team, tx, ty)) {
      return {
        ...invalidBase,
        valid: false,
        canAttack: false,
        blockedReason: 'needs_spot',
        reasonKey: 'fail.needs_spot'
      };
    }
    const isRadioDrone = Boolean(
      unitType.id === 'fpv' ||
      (unitType.category === 'drone' && unitType.controlLink === 'radio')
    );
    if (isRadioDrone && (ewCheck.jammed || ewDomeInfo.inDome)) {
      return {
        ...invalidBase,
        valid: false,
        canAttack: false,
        jammed: true,
        ewDomeActive: true,
        blockedReason: 'ew_jammed',
        reasonKey: 'fail.ew_jammed',
        ewUnitId: ewCheck.ewUnitId ?? ewDomeInfo.ewUnitId ?? null
      };
    }
  }

  const counterMult = computeCounterMultiplier(unitType, warhead, targetType, tile, attacker);

  // Small-arms bullet penetration through vehicle wrecks, live vehicles/trucks & light barricades (-35%..-45% damage)
  let penetration = null;
  if (
    target &&
    warhead.id === 'small_arms' &&
    !unitBypassesLos(unitType) &&
    dist >= 2 &&
    typeof MapEngine?.findFirePenetrationObstacle === 'function'
  ) {
    const penHit = MapEngine.findFirePenetrationObstacle(
      state,
      attacker.x,
      attacker.y,
      tx,
      ty,
      attackerUid,
      getUid(target)
    );
    if (penHit) {
      const isHeavySmallArms = Boolean(
        unitType.id === 'ass' ||
        unitType.id === 'apc' ||
        unitType.id === 'ifv' ||
        unitType.id === 'tec'
      );
      let penaltyPct = 35;
      let noteKey = 'combat.pen_barricade';
      if (penHit.kind === 'vehicle') {
        penaltyPct = isHeavySmallArms ? 38 : 45;
        noteKey = 'combat.pen_vehicle';
      } else if (penHit.kind === 'wreck') {
        penaltyPct = isHeavySmallArms ? 36 : 42;
        noteKey = 'combat.pen_wreck';
      } else {
        penaltyPct = isHeavySmallArms ? 35 : 38;
        noteKey = 'combat.pen_barricade';
      }
      penetration = {
        x: penHit.x,
        y: penHit.y,
        kind: penHit.kind,
        isIntermediate: Boolean(penHit.isIntermediate),
        penaltyPct,
        mult: Number((1 - penaltyPct / 100).toFixed(2)),
        noteKey
      };
    }
  }

  let rawCover = terrain ? terrain.cover : 0;
  // Blasted/felled trees lose half of their forest cover protection
  if (tile?.felledTrees && tile.type === 'forest') {
    rawCover = Math.min(rawCover, 0.14);
  }
  // Step 5: Field-engineered sandbags grant real +30% tactical cover!
  if (tile?.hasSandbags && target && !targetType?.staticObj) {
    rawCover = Math.min(0.65, rawCover + 0.30);
  }
  // Charred armored wrecks grant real +15% field cover to dismounted infantry standing on that tile
  // (skipped when direct small-arms penetration already models firing through that wreck so it doesn't double-penalize!)
  if (
    tile?.hasWreck &&
    target &&
    (targetType?.chassis === 'foot' || targetType?.chassis === 'uav_crew') &&
    !(penetration && !penetration.isIntermediate && penetration.kind === 'wreck')
  ) {
    rawCover = Math.min(0.65, rawCover + 0.15);
  }
  if (penetration && !penetration.isIntermediate && penetration.kind === 'barricade') {
    // Avoid double-stacking full barricade tile cover on top of bullet penetration attenuation
    rawCover = Math.min(rawCover, 0.15);
  }
  if (target && hasTrait(target, 'urban_stalker') && (tile?.type === 'building' || tile?.type === 'ruins')) {
    rawCover = Math.min(0.85, rawCover + (VETERAN_TRAITS.urban_stalker.urbanCoverBonus || 0.15));
  }

  let bypass = warhead.coverBypassRatio || 0;
  if (unitType.id === 'crm') {
    bypass = 1.0;
  }
  const isUrbanBreach = Boolean(
    unitType.id === 'ass' &&
    target &&
    dist === 1 &&
    (tile?.type === 'building' || tile?.type === 'ruins' || tile?.type === 'trench')
  );
  const isAssaultFragInCover = Boolean(
    unitType.id === 'ass' &&
    opts?.weaponMode === 'grenade' &&
    target &&
    !targetType?.armor &&
    !targetType?.staticObj &&
    dist <= (GAME_CONSTANTS.ASSAULT_GRENADE_MAX_RANGE || 2) &&
    (tile?.type === 'building' || tile?.type === 'urban_block' || tile?.type === 'ruins' || tile?.type === 'trench' || tile?.type === 'bunker')
  );
  if (isUrbanBreach) {
    bypass = 1.0;
  } else if (isAssaultFragInCover) {
    bypass = Math.max(bypass, 0.55);
  } else if (
    unitType.abilities?.includes('clear_building') &&
    (tile?.type === 'building' || tile?.type === 'bunker' || tile?.type === 'ruins')
  ) {
    bypass = Math.min(1.0, bypass + 0.35);
  }
  if (hasTrait(attacker, 'deadeye_gunner')) {
    bypass = Math.min(1.0, bypass + (VETERAN_TRAITS.deadeye_gunner.coverBypassBonus || 0.1));
  }

  const armorShielded = Boolean(target && rawCover <= 0 && MapEngine.isArmorShieldedAt?.(state, target, tx, ty));
  const armorShieldMult = armorShielded ? (1 - (GAME_CONSTANTS.ARMOR_SHIELD_DEFENSE || 0.35)) : 1.0;

  let effectiveCover = Math.max(0, Math.min(0.85, rawCover * (1 - bypass)));
  // Step 1.5 Urban Fortification Rule: concrete buildings (70%) and ruins (65%) strongly shield infantry inside
  // against ranged direct fire (dist > 1: small arms, tanks) — while F-1 grenades thrown into rooms bypass wall cover
  // and plunging 82-mm mortar bombs (`mor`) flush out ambushes at 50% cover!
  const isHeavyStrategicStrike = unitType.id === 'crm' || unitType.id === 'bal' || unitType.id === 'sbm';
  if (
    !isUrbanBreach &&
    !isAssaultFragInCover &&
    !isHeavyStrategicStrike &&
    dist > 1 &&
    target &&
    !targetType?.armor &&
    !targetType?.staticObj &&
    targetType?.id !== 'rec' &&
    (tile?.type === 'building' || tile?.type === 'ruins')
  ) {
    const urbanFloor = unitType.id === 'mor'
      ? (tile.type === 'building' ? 0.50 : 0.45)
      : (tile.type === 'building'
          ? (GAME_CONSTANTS.URBAN_RANGED_COVER_BUILDING || 0.70)
          : (GAME_CONSTANTS.URBAN_RANGED_COVER_RUINS || 0.65));
    effectiveCover = Math.max(effectiveCover, urbanFloor);
  }

  const coverPct = Math.round((armorShielded ? (GAME_CONSTANTS.ARMOR_SHIELD_DEFENSE || 0.35) : effectiveCover) * 100);
  let coverMult = (1 - effectiveCover) * armorShieldMult;
  // Close-quarters Urban Breach punishes garrisons (especially suppressed defenders) so `ass` clears & occupies!
  if (isUrbanBreach) {
    const breachMult = (target?.suppressed || target?.status === 'suppressed' || target?.status === 'concussed') ? 1.40 : 1.25;
    coverMult *= breachMult;
  }
  // Trenches provide extra fragmentation protection against HE artillery/mortar salvos
  if (warhead.id === 'he_area' && terrain?.artySplashReduction > 0 && (!targetType || !targetType.armor)) {
    coverMult *= 1 - terrain.artySplashReduction;
  }
  // MLRS rockets disperse across a wide area; fortified buildings, bunkers & trenches blunt hits on dismounted squads
  if (unitType.id === 'mrl' && (!targetType || !targetType.armor)) {
    if (tile?.type === 'building' || tile?.type === 'bunker') {
      coverMult *= 0.65;
    } else if (tile?.type === 'trench') {
      coverMult *= 0.68;
    }
  }

  const elevAtt = getElevation(state, attacker.x, attacker.y);
  const elevDef = getElevation(state, tx, ty);
  let heightMult = 1.0;
  let heightBonus = 0;
  if (elevAtt > elevDef) {
    heightMult = GAME_CONSTANTS.HEIGHT_ADVANTAGE_MULT;
    heightBonus = Number((heightMult - 1).toFixed(2));
  } else if (elevAtt < elevDef && !unitBypassesLos(unitType)) {
    heightMult = GAME_CONSTANTS.HEIGHT_DISADVANTAGE_MULT;
    heightBonus = Number((heightMult - 1).toFixed(2));
  }

  const weather = WEATHER[state.weather];
  const isLightDrone = unitType.category === 'drone';
  const weatherMult = isLightDrone ? (weather?.lightDroneDamageMult ?? 1.0) : 1.0;

  // Time of day & thermal / night-bomber modifiers
  const timeDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;
  const attackerThermal = unitHasThermal(attacker);
  let timeOfDayMult = 1.0;
  if (unitType.isNightBomber) {
    timeOfDayMult = timeDef.nightBomberDamageMult ?? 1.0;
  } else if (attackerThermal) {
    timeOfDayMult = timeDef.thermalDamageMult ?? 1.0;
  } else if (!target?.spotted) {
    timeOfDayMult = timeDef.daylightNightDamageMult ?? 1.0;
  }

  const attMods = getTeamModifiers(state, attacker.team);
  let factionMult = 1.0;
  if (unitType.category === 'artillery') {
    factionMult *= attMods.artilleryBonus || 1.0;
  } else if (unitType.warhead === 'kinetic' || unitType.warhead === 'top_attack' || unitType.category === 'infantry') {
    factionMult *= attMods.precisionBonus || 1.0;
  }
  if (targetType && (targetType.category === 'artillery' || targetType.id === 'ew')) {
    factionMult *= attMods.counterBatteryBonus || 1.0;
  }

  // Commander damage modifiers
  const attCmdTrait = getTeamCommanderTrait(state, attacker.team);
  let commanderMult = 1.0;
  if (attCmdTrait) {
    if (attCmdTrait.droneDamageMult && isLightDrone) {
      commanderMult *= attCmdTrait.droneDamageMult;
    }
    if (attCmdTrait.artilleryDamageMult && unitType.category === 'artillery') {
      commanderMult *= attCmdTrait.artilleryDamageMult;
    }
    if (attCmdTrait.closeDamageMult && unitType.category === 'infantry' && dist <= 3) {
      commanderMult *= attCmdTrait.closeDamageMult;
    }
  }

  // Target K9 early UAV warning & Trench EW micro-jammer
  const isDroneStrike = unitType.category === 'drone' || unitType.abilities?.includes('drone');
  const k9Warning = Boolean(target && isDroneStrike && hasAttachment(target, 'k9_dog'));
  const k9Mult = k9Warning ? (ATTACHMENTS.k9_dog.droneDamageMult || 0.72) : 1.0;
  const trenchEwJamChance =
    unitType.controlLink === 'radio' && !unitType.abilities?.includes('ew_immune') && hasEnemyTrenchEwNear(state, attacker.team, tx, ty)
      ? (ATTACHMENTS.trench_ew.jamChance || 0.55)
      : 0;

  let statusMult = 1.0;
  if (attacker.status === 'suppressed') {
    statusMult *= GAME_CONSTANTS.SUPPRESSED_DAMAGE_MULT;
  } else if (attacker.status === 'concussed') {
    statusMult *= GAME_CONSTANTS.CONCUSSED_DAMAGE_MULT || 0.7;
  } else if (attacker.status === 'exhausted') {
    statusMult *= GAME_CONSTANTS.EXHAUSTED_DAMAGE_MULT || 0.78;
  }
  if (isUnitLowSupply(attacker) && attacker.status !== 'exhausted') {
    statusMult *= 0.9;
  }

  let spottedMult = 1.0;
  if (target?.spotted) {
    spottedMult *= GAME_CONSTANTS.SPOTTED_DAMAGE_MULT;
  }
  if (hasTrait(attacker, 'counter_battery') && target && (target.spotted || targetType?.category === 'artillery')) {
    spottedMult *= VETERAN_TRAITS.counter_battery.spottedDamageMult || 1.2;
  }

  let traitMult = 1.0;
  if (hasTrait(attacker, 'uav_master') && ['drone', 'recon'].includes(unitType.category)) {
    traitMult *= VETERAN_TRAITS.uav_master.damageMult || 1.2;
  }
  if (hasTrait(attacker, 'urban_stalker') && dist <= 2) {
    traitMult *= VETERAN_TRAITS.urban_stalker.closeDamageMult || 1.2;
  }
  if (hasTrait(attacker, 'deadeye_gunner')) {
    traitMult *= VETERAN_TRAITS.deadeye_gunner.damageMult || 1.15;
  }

  const isMissileAttack = ['crm', 'bal', 'sbm'].includes(unitType.id);
  const hqIntercepted = Boolean(
    target && target.typeId === 'hq_bunker' && isMissileAttack && hasHqAirDefenseCover(state, target)
  );
  const hqAdMult = hqIntercepted ? 1 - (GAME_CONSTANTS.HQ_AIRDEF_MISSILE_CUT || 0.7) : 1.0;

  // Phase 4: Drill Pips (Fire Pip: +12% precision/damage | Cover Pip: -18% incoming artillery/assault/fire damage)
  const attPips = getUnitDrillPips(attacker);
  const defPips = target ? getUnitDrillPips(target) : { coverPip: false, airWatchPip: false };
  const drillAttMult = attPips.firePip ? (DRILL_CONFIG.FIRE_DAMAGE_MULT || 1.12) : 1.0;
  const drillDefMult = defPips.coverPip ? (DRILL_CONFIG.COVER_DAMAGE_MULT || 0.82) : 1.0;
  const entrenchMult = target?.entrenched ? 0.75 : 1.0;

  // Veteran Combat Status (2+ kills): +10% outgoing damage, -15% incoming damage while in cover
  const vetKillThreshold = GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2;
  const isAttackerVeteran = Boolean(attacker?.isVeteran || (attacker?.kills || 0) >= vetKillThreshold);
  const isTargetVeteran = Boolean(target?.isVeteran || (target?.kills || 0) >= vetKillThreshold);
  const targetHasCover = Boolean(rawCover > 0 || effectiveCover > 0 || armorShielded || target?.entrenched);
  const veteranAttMult = isAttackerVeteran ? (GAME_CONSTANTS.VETERAN_DAMAGE_MULT || 1.10) : 1.0;
  const veteranDefMult = (isTargetVeteran && targetHasCover) ? (GAME_CONSTANTS.VETERAN_COVER_DAMAGE_MULT || 0.85) : 1.0;

  // Step 5: Crossfire / Flanking bonus (+25% multi-vector angle >= 60 deg, or +20% flanking cover)
  const crossfire = target ? computeCrossfireBonus(state, attacker, target, tx, ty) : null;
  const crossfireMult = crossfire ? crossfire.mult : 1.0;

  const penetrationMult = penetration ? penetration.mult : 1.0;

  const isAssRpgVsArmor = Boolean(
    unitType.id === 'ass' &&
    opts?.weaponMode === 'rpg' &&
    targetType &&
    !targetType.staticObj &&
    (targetType.id === 'tnk' || (targetType.armor || 0) >= 1)
  );
  const isAssGrenadeVsHeavyArmor = Boolean(
    unitType.id === 'ass' &&
    opts?.weaponMode === 'grenade' &&
    targetType &&
    !targetType.staticObj &&
    (targetType.id === 'tnk' || (targetType.armor || 0) >= 2)
  );
  const effectiveBaseDamage = isAssRpgVsArmor
    ? (GAME_CONSTANTS.ASSAULT_RPG_ARMOR_DAMAGE || 60)
    : unitType.damage;
  const effectiveCounterMult = isAssRpgVsArmor ? 1.0 : counterMult;

  const vehicleArcInfo = target
    ? computeVehicleHitArc(attacker, target, tx, ty)
    : { hitArc: null, flankHit: false, rearHit: false, angleDeg: null };
  let v2RoleMult = 1.0;
  let v2ArcMult = 1.0;
  let v2ForceRifleVsTankCap = false;
  let v2RifleVsTankCapValue = BAKHMUT_TACTICAL_V2.RIFLE_VS_TANK_FRONT_MAX_DMG ?? 1;
  let v2ForceSuppressInf = false;
  let v2ExactTankDamage = null;
  const isInfRifleSmallArms = Boolean(
    (unitType.id === 'inf' || unitType.id === 'par' || unitType.id === 'eng' || (unitType.id === 'ass' && (!opts?.weaponMode || opts.weaponMode === 'mg'))) &&
    warhead.id === 'small_arms'
  );
  // Tank heavy steel & ERA reliably deflect rifle/PKM bullets on ALL scenarios (0-1 HP front, <= 3 HP optics scratch on side/rear)
  if (isInfRifleSmallArms && target && targetType && !targetType.staticObj && (targetType.id === 'tnk' || (targetType.armor || 0) >= 2)) {
    v2ForceRifleVsTankCap = true;
    v2RifleVsTankCapValue = (vehicleArcInfo.flankHit || vehicleArcInfo.rearHit)
      ? (BAKHMUT_TACTICAL_V2.RIFLE_VS_TANK_SIDE_MAX_DMG ?? 3)
      : (BAKHMUT_TACTICAL_V2.RIFLE_VS_TANK_FRONT_MAX_DMG ?? 1);
  }
  if (isAssaultFragInCover) {
    v2ForceSuppressInf = true;
  }
  if (unitType.id === 'inf' && target && targetType && !targetType.staticObj && !(targetType.armor >= 1) && tile?.type !== 'building' && tile?.type !== 'bunker') {
    v2ForceSuppressInf = true;
  }
  if (isV2 && target && targetType && !targetType.staticObj) {
    if (warhead.id !== 'top_attack') {
      if (vehicleArcInfo.hitArc === 'front') {
        v2ArcMult = BAKHMUT_TACTICAL_V2.FRONT_ARMOR_MULT;
      } else if (vehicleArcInfo.hitArc === 'flank') {
        v2ArcMult = BAKHMUT_TACTICAL_V2.FLANK_ARMOR_MULT;
      } else if (vehicleArcInfo.hitArc === 'rear') {
        v2ArcMult = BAKHMUT_TACTICAL_V2.REAR_ARMOR_MULT;
      }
    }
    // Calibrated Tank TTK on Bakhmut (maxHp = 100):
    //   - Front hits hold 2-3 shots (~36-48 HP, ZERO frontal one-shots)
    //   - Flank / Rear hits apply +50% (1.50x -> ~69-78 HP)
    if (targetType.id === 'tnk') {
      const isSideOrRear = vehicleArcInfo.flankHit || vehicleArcInfo.rearHit;
      const sideMult = vehicleArcInfo.rearHit
        ? BAKHMUT_TACTICAL_V2.REAR_ARMOR_MULT
        : BAKHMUT_TACTICAL_V2.FLANK_ARMOR_MULT;
      if (unitType.id === 'tnk') {
        v2ExactTankDamage = isSideOrRear
          ? Math.round(BAKHMUT_TACTICAL_V2.TANK_VS_TANK_BASE_DMG * sideMult)
          : BAKHMUT_TACTICAL_V2.TANK_VS_TANK_FRONT_DMG;
      } else if (unitType.id === 'fpv') {
        v2ExactTankDamage = isSideOrRear
          ? Math.round(BAKHMUT_TACTICAL_V2.FPV_VS_TANK_BASE_DMG * sideMult)
          : BAKHMUT_TACTICAL_V2.FPV_VS_TANK_FRONT_DMG;
      } else if (unitType.id === 'fpv_fiber') {
        v2ExactTankDamage = isSideOrRear
          ? Math.round(BAKHMUT_TACTICAL_V2.FPV_FIBER_VS_TANK_BASE_DMG * sideMult)
          : BAKHMUT_TACTICAL_V2.FPV_FIBER_VS_TANK_FRONT_DMG;
      } else if (isAssRpgVsArmor) {
        v2ExactTankDamage = isSideOrRear
          ? Math.round(BAKHMUT_TACTICAL_V2.RPG_VS_TANK_BASE_DMG * sideMult)
          : BAKHMUT_TACTICAL_V2.RPG_VS_TANK_FRONT_DMG;
      } else if (unitType.id === 'atg') {
        v2ExactTankDamage = isSideOrRear
          ? Math.round((BAKHMUT_TACTICAL_V2.ATG_VS_TANK_BASE_DMG || 52) * sideMult)
          : (BAKHMUT_TACTICAL_V2.ATG_VS_TANK_FRONT_DMG || 46);
      }
    }
    if (unitType.id === 'apc') {
      if (targetType.category === 'infantry' || targetType.chassis === 'foot') {
        const tt = tile?.type || 'grass';
        if (tt === 'building' || tt === 'bunker') {
          v2RoleMult = BAKHMUT_TACTICAL_V2.APC_VS_INF_HEAVY_COVER_MULT;
        } else if (rawCover > 0) {
          v2RoleMult = BAKHMUT_TACTICAL_V2.APC_VS_INF_LIGHT_COVER_MULT;
          v2ForceSuppressInf = true;
        } else {
          v2RoleMult = BAKHMUT_TACTICAL_V2.APC_VS_INF_OPEN_MULT;
          v2ForceSuppressInf = true;
        }
      } else if (targetType.id === 'tnk' && vehicleArcInfo.hitArc === 'front') {
        v2RoleMult = BAKHMUT_TACTICAL_V2.APC_VS_TANK_FRONT_MULT;
      }
    } else if (unitType.id === 'tnk') {
      if (targetType.id === 'tnk' || targetType.id === 'apc' || targetType.id === 'ifv') {
        v2RoleMult = BAKHMUT_TACTICAL_V2.TANK_VS_ARMOR_MULT;
      } else if (tile?.type === 'building' || tile?.type === 'bunker' || targetType.id === 'for') {
        v2RoleMult = BAKHMUT_TACTICAL_V2.TANK_VS_FORT_MULT;
      } else if ((targetType.category === 'infantry' || targetType.chassis === 'foot') && rawCover === 0) {
        v2ForceSuppressInf = true;
      }
    }
  }

  const rawDamage =
    effectiveBaseDamage *
    effectiveCounterMult *
    v2RoleMult *
    v2ArcMult *
    coverMult *
    penetrationMult *
    crossfireMult *
    heightMult *
    weatherMult *
    timeOfDayMult *
    factionMult *
    commanderMult *
    k9Mult *
    statusMult *
    spottedMult *
    traitMult *
    hqAdMult *
    drillAttMult *
    drillDefMult *
    entrenchMult *
    veteranAttMult *
    veteranDefMult;

  const dmgRange = computeIndirectArmorDamageRange(unitType, targetType, rawDamage, { isSplash: false });
  let expectedDamage = dmgRange.expectedDamage;
  let minDamage = dmgRange.minDamage;
  let maxDamage = dmgRange.maxDamage;
  if (v2ExactTankDamage !== null) {
    expectedDamage = v2ExactTankDamage;
    minDamage = v2ExactTankDamage;
    maxDamage = v2ExactTankDamage;
  } else if (isV2 && unitType.id === 'apc' && targetType?.id === 'tnk' && vehicleArcInfo.hitArc === 'front') {
    const apcCap = BAKHMUT_TACTICAL_V2.APC_VS_TANK_FRONT_MAX_DMG ?? 8;
    expectedDamage = Math.min(apcCap, Math.max(1, expectedDamage));
    minDamage = expectedDamage;
    maxDamage = expectedDamage;
  }
  if (v2ForceRifleVsTankCap) {
    const cap = v2RifleVsTankCapValue;
    expectedDamage = Math.min(cap, Math.max(0, expectedDamage));
    minDamage = isV2 ? expectedDamage : 0;
    maxDamage = Math.min(cap, Math.max(0, maxDamage));
  }
  if (isAssGrenadeVsHeavyArmor) {
    const gMin = GAME_CONSTANTS.ASSAULT_GRENADE_TANK_MIN_DMG || 10;
    const gMax = GAME_CONSTANTS.ASSAULT_GRENADE_TANK_MAX_DMG || 14;
    expectedDamage = Math.max(gMin, Math.min(gMax, expectedDamage));
    minDamage = isV2 ? expectedDamage : Math.max(gMin, Math.min(gMax, minDamage));
    maxDamage = isV2 ? expectedDamage : Math.max(minDamage, Math.min(gMax, maxDamage));
  } else if (isV2) {
    minDamage = expectedDamage;
    maxDamage = expectedDamage;
  }

  const hitStatusMult =
    attacker.status === 'concussed'
      ? 0.8
      : attacker.status === 'exhausted'
        ? 1 - (GAME_CONSTANTS.EXHAUSTED_HIT_PENALTY || 0.15)
        : attacker.status === 'suppressed'
          ? 0.85
          : 1;
  const moraleHitMult =
    attacker.moraleState === 'broken'
      ? 0.82
      : attacker.moraleState === 'shaken'
        ? 0.92
        : 1.0;
  const hitChance = isV2
    ? 1.0
    : Number(
      Math.max(
        0.42,
        Math.min(
          0.99,
          0.95 *
            weatherMult *
            (1 - effectiveCover * 0.25) *
            hitStatusMult *
            moraleHitMult *
            (1 - trenchEwJamChance * 0.35)
        )
      ).toFixed(2)
    );

  let suppressChance = 0;
  if (target && !hasTrait(target, 'iron_commander') && !targetType?.staticObj) {
    suppressChance = warhead.suppressChance || 0;
    if (unitType.id === 'mor') {
      suppressChance = (targetType?.id === 'tnk' || (targetType?.armor || 0) >= 2)
        ? 1.0
        : Math.max(suppressChance, 0.85);
    }
    if (unitType.abilities?.includes('suppressing_fire')) {
      suppressChance = Math.min(0.9, suppressChance + 0.25);
    }
    if (crossfire && crossfire.suppressBonus > 0) {
      suppressChance = Math.min(0.95, suppressChance + crossfire.suppressBonus);
    }
    if (target.status === 'exhausted') {
      suppressChance = Math.min(0.95, suppressChance + (GAME_CONSTANTS.EXHAUSTED_SUPPRESS_BONUS || 0.2));
    }
    if (k9Warning) {
      suppressChance *= 0.5;
    }
    // RC3.9: Ordinary small-arms infantry without ATGM/anti-armor cannot suppress heavy armor (tanks, APC/IFV) at range > 1.
    // Preserves full suppression for ATGMs, artillery, mortars, tanks, drones, and point-blank combat (dist <= 1).
    const targetIsHeavyArmor = Boolean(
      targetType.id === 'tnk' ||
      targetType.id === 'apc' ||
      targetType.id === 'ifv' ||
      (targetType.armor || 0) >= 1
    );
    const attackerIsRifleSmallArms = Boolean(
      warhead.id === 'small_arms' &&
      unitType.id !== 'atg' &&
      unitType.id !== 'tnk' &&
      unitType.category !== 'artillery' &&
      unitType.category !== 'armor' &&
      !unitType.abilities?.includes('anti_armor')
    );
    if (targetIsHeavyArmor && attackerIsRifleSmallArms && dist > 1) {
      suppressChance = 0;
    }
    if (v2ForceSuppressInf) {
      suppressChance = isV2 ? 1.0 : Math.max(suppressChance, 0.88);
    }
  }

  const armorBypass = Boolean(
    isAssRpgVsArmor ||
      warhead.id === 'top_attack' ||
      warhead.id === 'kinetic' ||
      hasTrait(attacker, 'atgm_ace') ||
      hasTrait(attacker, 'deadeye_gunner')
  );

  const counterNoteKey = counterMult >= 1.2 ? 'combat.armor_bonus' : null;
  const isLethal = Boolean(target && expectedDamage >= target.hp);

  return {
    valid: true,
    canAttack: true,
    blockedReason: null,
    reasonKey: ewCheck.jammed ? 'hud.jammed' : null,
    jammed: Boolean(ewCheck.jammed),
    jamReasonKey: ewCheck.jammed ? (ewCheck.reasonKey || 'combat.jammed_warning') : null,
    ewDomeActive,
    ewJamChance,
    ewPierce,
    ewBypassed: Boolean(ewPierce),
    hitArc: vehicleArcInfo.hitArc,
    flankHit: vehicleArcInfo.flankHit,
    rearHit: vehicleArcInfo.rearHit,
    ewUnitId: ewCheck.ewUnitId ?? ewDomeInfo.ewUnitId ?? null,
    attackerId: attackerUid,
    targetId: getUid(target),
    tx,
    ty,
    expectedDamage,
    predictedDmg: expectedDamage,
    expectedHpAfter: target ? Math.max(0, (target.hp || 0) - expectedDamage) : null,
    minDamage,
    maxDamage,
    hitChance,
    coverPct,
    heightBonus,
    weatherMult,
    timeOfDayMult: Number(timeOfDayMult.toFixed(2)),
    trenchEwJamChance,
    k9Warning,
    hqIntercepted,
    counterMult: Number(counterMult.toFixed(2)),
    counterNoteKey,
    isLethal,
    isUrbanBreach,
    armorShielded,
    armorBypass,
    suppressChance,
    aoeCoords,
    destroysCover,
    penetration,
    crossfire
  };
}

/**
 * List all valid attack targets (and destructible bridge targets for USVs) for `attacker`.
 * @param {object} state
 * @param {object} attacker
 * @returns {Array<{ x: number, y: number, targetId: string|number|null, preview: object }>}
 */
export function hasAnyAvailableAction(state, unit) {
  const def = getUnitType(unit?.typeId);
  if (!state || state.over || !def || def.staticObj || !unit.alive || unit.hp <= 0 ||
      unit.critWounded || unit.embarkedInId != null || unit.ambushPosture) return false;
  if (UnitManager.canUnitActivateDefend(state, unit) || UnitManager.canUseMedkit(unit)) return true;
  if (MapEngine.getRemainingMoveApBudget(unit) > 0) {
    const { moves, swaps } = UnitManager.getMovementOptions(state, unit);
    if (moves.length || swaps.length) return true;
  }
  const left = getAvailableCombatAp(unit);
  if (left < 1 || unit.acted || unit.battery === 0 || unit.deployCooldownLeft > 0 || unit.cooldown > 0) return false;
  if (canUseSmoke(state, unit) || canUseFlare(state, unit)) return true;
  if (unit.typeId === 'ew') return !unit.ewActive && left >= GAME_CONSTANTS.EW_AP_COST;
  if (def.abilities.some(a => a === 'recon_drone' || a === 'global_recon' || a === 'sigint_scan')) {
    return left >= GAME_CONSTANTS.RECON_AP_COST && !isUnitJammedByEnemyEw(state, unit).jammed &&
      Boolean(getFogGrid(state, unit.team)?.some(row => row.includes(1)));
  }
  if (left < getWeaponApCost() || unit.attacked) return false;
  return getValidAttackTargets(state, unit).some(({targetId, preview}) => {
    const target = getUnitById(state, targetId);
    return target && isEnemyKnownToTeam(state, unit.team, target) &&
      (unit.typeId !== 'fpv' || !preview.ewJamChance);
  });
}

export function getValidAttackTargets(state, attacker, opts = null) {
  if (!state || !attacker || !attacker.alive) return [];
  const unitType = getTypeDef(attacker);
  if (!unitType || unitType.damage <= 0 || unitType.range <= 0) return [];
  if (attacker.acted || getAvailableCombatAp(attacker) < getWeaponApCost(attacker, opts?.weaponMode)) return [];
  if ((attacker.deployCooldownLeft || 0) > 0) return [];
  const ammo = opts?.weaponMode === 'rpg' ? attacker.rpgAmmo : opts?.weaponMode === 'grenade' ? attacker.grenadeAmmo : attacker.ammo;
  if (ammo != null && ammo <= 0) return [];
  if (attacker.battery !== null && attacker.battery !== undefined && attacker.battery <= 0) return [];

  const fogActive = isFogInitializedForTeam(state, attacker.team, attacker);
  const bypassLos = unitBypassesLos(unitType);
  const allowRerTargeting = bypassLos || unitType.aoe > 0;
  const opposingTeam = getOpposingTeam(attacker.team);
  const { minRange, maxRange } = getEffectiveAttackRange(state, attacker, opts);
  const canDestroyBridge = Boolean(unitType.abilities?.includes('destroy_bridge'));
  const hasCbSigs = allowRerTargeting && Array.isArray(state.cbSignatures) && state.cbSignatures.length > 0;
  const seenKeys = (canDestroyBridge || hasCbSigs) ? new Set() : null;
  const results = [];
  const units = state.units;
  const ax = attacker.x;
  const ay = attacker.y;

  for (let i = 0; i < units.length; i++) {
    const enemy = units[i];
    if (!enemy || !enemy.alive || enemy.team !== opposingTeam || enemy.embarkedInId !== null) continue;
    const dist = Math.abs(ax - enemy.x) + Math.abs(ay - enemy.y);
    if (dist < minRange || dist > maxRange) continue;
    if (fogActive && !isEnemyKnownToTeam(state, attacker.team, enemy, allowRerTargeting)) {
      continue;
    }
    if (!bypassLos && !MapEngine.hasLos(state, ax, ay, enemy.x, enemy.y)) {
      continue;
    }
    const preview = previewAttack(state, attacker, enemy.x, enemy.y, opts);
    if (preview.valid) {
      if (seenKeys) seenKeys.add(`${enemy.x},${enemy.y}`);
      results.push({
        x: enemy.x,
        y: enemy.y,
        targetId: getUid(enemy),
        preview
      });
    }
  }

  // Allow indirect artillery and drones to fire at active counter-battery bearings (`cbSignatures`) through fog
  if (hasCbSigs) {
    const curTurn = state.turn || 1;
    for (let i = 0; i < state.cbSignatures.length; i++) {
      const sig = state.cbSignatures[i];
      if (!sig || sig.team === attacker.team || curTurn > (sig.expiresTurn ?? curTurn)) continue;
      const k = `${sig.x},${sig.y}`;
      if (seenKeys.has(k)) continue;
      const dist = Math.abs(ax - sig.x) + Math.abs(ay - sig.y);
      if (dist < minRange || dist > maxRange) continue;
      const preview = previewAttack(state, attacker, sig.x, sig.y);
      if (preview.valid) {
        seenKeys.add(k);
        results.push({ x: sig.x, y: sig.y, targetId: preview.targetId || null, isCbSignature: true, preview });
      }
    }
  }

  if (canDestroyBridge) {
    const teamFog = getFogGrid(state, attacker.team);
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (seenKeys.has(`${x},${y}`)) continue;
        const dist = Math.abs(ax - x) + Math.abs(ay - y);
        if (dist < minRange || dist > maxRange) continue;
        const tile = getTile(state, x, y);
        if (tile?.type !== 'bridge') continue;
        if (fogActive && teamFog?.[y]?.[x] !== 0) continue;
        const preview = previewAttack(state, attacker, x, y);
        if (preview.valid) {
          results.push({ x, y, targetId: null, preview });
        }
      }
    }
  }

  return results;
}

/**
 * Pick the highest-value tactical target for UI ⭐ priority callout.
 * @param {object} state
 * @param {object} attacker
 * @returns {{ x: number, y: number, targetId: string|number|null, score: number, counterNoteKey: string|null }|null}
 */
export function getPriorityTarget(state, attacker) {
  const unitType = getTypeDef(attacker);
  if (!unitType) return null;

  const targets = getValidAttackTargets(state, attacker).filter(
    (item) => item.preview && !item.preview.jammed && item.preview.expectedDamage > 0
  );
  if (!targets.length) return null;

  const attCost = Math.max(1, unitType.cost || 1);
  let best = null;

  for (const item of targets) {
    const target = item.targetId ? getUnitById(state, item.targetId) : getUnitAt(state, item.x, item.y);
    const targetType = getTypeDef(target);
    let score = item.preview.expectedDamage;

    if (target && targetType) {
      const defCost = Math.max(1, targetType.cost || 1);
      const costEfficiency = defCost / attCost;
      const hpRatio = Math.min(1.5, item.preview.expectedDamage / Math.max(1, target.hp));
      const lethality = item.preview.isLethal ? 2.2 : 0.6 + hpRatio;
      const counterMult = item.preview.counterMult || 1.0;
      const counterBonus = unitType.counters?.strongAgainst?.includes(targetType.id) ? 1.25 : 1.0;
      score = costEfficiency * lethality * counterMult * counterBonus * (item.preview.expectedDamage / 10);
    }

    if (!best || score > best.score) {
      best = {
        x: item.x,
        y: item.y,
        targetId: item.targetId,
        score: Number(score.toFixed(2)),
        counterNoteKey: item.preview.counterNoteKey
      };
    }
  }

  return best;
}

/**
 * Execute a deterministic attack from `attacker` at `(tx, ty)`.
 * @param {object} state
 * @param {object} attacker
 * @param {number} tx
 * @param {number} ty
 * @returns {{ ok: boolean, reasonKey: string|null, jammed: boolean, damageDealt: number, killedIds: Array, suppressedIds: Array, events: Array, terrainChanges: Array }}
 */
export function resolveAttack(state, attacker, tx, ty, opts = null) {
  const preview = previewAttack(state, attacker, tx, ty, opts);
  if (!preview.valid) {
    return {
      ok: false,
      canAttack: false,
      blockedReason: preview.blockedReason || null,
      reasonKey: preview.reasonKey,
      jammed: Boolean(preview.jammed),
      damageDealt: 0,
      killedIds: [],
      suppressedIds: [],
      events: [],
      terrainChanges: []
    };
  }

  const unitType = getTypeDef(attacker);
  const warhead = WARHEADS[unitType.warhead] || WARHEADS.small_arms;
  const attackerUid = getUid(attacker);

  const observer = getOpposingTeam(attacker.team);
  if (!isEnemyKnownToTeam(state, observer, attacker)) {
    const fo = state.aiMemory[observer].fireOriginTiles;
    const prevFo = fo.find(p => p.x === attacker.x && p.y === attacker.y);
    if (prevFo) prevFo.turn = state.turn;
    else fo.push({ x: attacker.x, y: attacker.y, turn: state.turn });
  }
  if (state.grid[ty][tx].type === 'building') state.aiMemory[attacker.team].clearedRooms[ty * state.width + tx] = true;

  // A direct-fire order uses the shot cost and closes firing, leaving unused steps available.
  spendCombatAp(attacker, getWeaponApCost(attacker, opts?.weaponMode));
  attacker.attacked = true;
  attacker.acted = true;
  attacker.didActionThisTurn = true;
  UnitManager.trimUnusableFractionalAp?.(state, attacker);

  if (state.stats) {
    state.stats.shotsFired = (state.stats.shotsFired || 0) + 1;
    if (unitType.category === 'drone' || unitType.abilities?.includes('drone')) {
      state.stats.dronesLaunched = (state.stats.dronesLaunched || 0) + 1;
    }
    if (attacker.team === 'player' && (unitType.id === 'fpv_fiber' || unitType.id === 'fpv')) {
      state.stats.playerFpvShots = (state.stats.playerFpvShots || 0) + 1;
      if (unitType.id === 'fpv_fiber') {
        state.stats.playerFpvFiberShots = (state.stats.playerFpvFiberShots || 0) + 1;
      }
    }
  }

  const prevAmmo = attacker.ammo ?? null;
  if (opts?.weaponMode === 'grenade' && attacker.maxGrenadeAmmo != null) {
    attacker.grenadeAmmo = Math.max(0, (attacker.grenadeAmmo ?? 0) - 1);
  } else if (opts?.weaponMode === 'rpg' && attacker.maxRpgAmmo != null) {
    attacker.rpgAmmo = Math.max(0, (attacker.rpgAmmo ?? 0) - 1);
  } else if (attacker.ammo !== null && attacker.ammo !== undefined) {
    attacker.ammo = Math.max(0, attacker.ammo - 1);
  }
  if (attacker.battery !== null && attacker.battery !== undefined) {
    const saveChance = hasTrait(attacker, 'uav_master') ? (VETERAN_TRAITS.uav_master.batterySaveChance || 0.5) : 0;
    if (saveChance <= 0 || nextRand(state) >= saveChance) {
      attacker.battery = Math.max(0, attacker.battery - 1);
    }
  }

  const events = [];
  if (
    attacker.team === 'player' &&
    attacker.alive &&
    !unitType.oneShot &&
    (attacker.maxAmmo || 0) > 0 &&
    prevAmmo > 0 &&
    attacker.ammo === 0
  ) {
    const ammoLines = ['radio.trig.ammo_1', 'radio.trig.ammo_2', 'radio.trig.ammo_3'];
    const ammoKey = ammoLines[nextRandInt(state, 0, ammoLines.length - 1)];
    events.push({
      type: 'squad_radio',
      trigger: 'ammo_empty',
      unitId: attackerUid,
      callsignKey: attacker.callsignKey || null,
      callsignNum: attacker.callsignNum || 0,
      unitTypeKey: unitType.nameKey || attacker.typeId,
      lineKey: ammoKey,
      x: attacker.x,
      y: attacker.y
    });
  }
  const killedIds = [];
  const suppressedIds = [];
  const terrainChanges = [];

  // Step 2 Honest 85% EW Dome Probability Check (deterministic core PRNG):
  // Radio-controlled FPV/drones inside an active enemy EW dome (R=4) crash 85% of the time (0 dmg, -1 ammo).
  // Fiber-optic FPV (`fpv_fiber`) has ewJamChance === 0 -> 100% pierce!
  const ewDomeCrash =
    (preview.ewJamChance || 0) > 0 &&
    nextRand(state) < preview.ewJamChance;
  const trenchEwJammed =
    !ewDomeCrash &&
    (preview.trenchEwJamChance || 0) > 0 &&
    nextRand(state) < preview.trenchEwJamChance;

  // Phase 4: Air Watch Golden Pip (Пипс Воздушного поста) — 35% deterministic chance to spot & shoot down
  // incoming FPV drone with small-arms fire before impact!
  const isIncomingFpv = unitType.id === 'fpv' || unitType.id === 'fpv_fiber';
  let airWatchGuard = null;
  if (isIncomingFpv && !ewDomeCrash && !trenchEwJammed) {
    const defTeam = getOpposingTeam(attacker.team);
    const defenders = getAliveUnits(state, defTeam);
    airWatchGuard = defenders.find(
      (d) => d.alive && d.embarkedInId === null && manhattanDist(d.x, d.y, tx, ty) <= 1 && getUnitDrillPips(d).airWatchPip
    ) || null;
  }
  const shotDownByAirWatch = Boolean(
    airWatchGuard && nextRand(state) < (DRILL_CONFIG.AIR_WATCH_INTERCEPT_CHANCE || 0.35)
  );

  if (shotDownByAirWatch) {
    events.push({
      type: 'air_watch_intercept',
      fromX: attacker.x,
      fromY: attacker.y,
      x: tx,
      y: ty,
      defenderId: getUid(airWatchGuard)
    });
    addSummaryEvent(
      state,
      'summary.air_watch_shotdown',
      { unit: getUnitType(airWatchGuard.typeId)?.nameKey || airWatchGuard.typeId },
      airWatchGuard.team
    );
    if (unitType.oneShot) {
      attacker.alive = false;
      attacker.hp = 0;
      attacker.ammo = 0;
      removeOwnedEwZones(state, attackerUid);
    }
    MapEngine.updateFog?.(state);
    checkVictory(state);
    return {
      ok: true,
      reasonKey: 'summary.air_watch_shotdown',
      jammed: false,
      jammedCrash: false,
      shotDownByAirWatch: true,
      damageDealt: 0,
      killedIds: [],
      suppressedIds: [],
      events,
      terrainChanges: []
    };
  }

  if (ewDomeCrash || trenchEwJammed) {
    if (state.stats) {
      state.stats.dronesJammed = (state.stats.dronesJammed || 0) + 1;
      state.stats.ewSuppressedCount = (state.stats.ewSuppressedCount || 0) + 1;
      if (trenchEwJammed) {
        state.stats.trenchEwJams = (state.stats.trenchEwJams || 0) + 1;
      }
    }
    addSummaryEvent(state, 'summary.drones_jammed', { count: 1 }, attacker.team);
    events.push({
      type: 'jam',
      x: tx,
      y: ty,
      fromX: attacker.x,
      fromY: attacker.y,
      unitId: attackerUid,
      jammedCrash: true,
      trenchEw: trenchEwJammed,
      reasonKey: preview.jamReasonKey || 'combat.jammed_warning'
    });
    if (unitType.oneShot) {
      attacker.alive = false;
      attacker.hp = 0;
      attacker.ammo = 0;
    } else if (unitType.controlLink === 'radio') {
      UnitManager.recordDynamicIntelContact?.(state, getOpposingTeam(attacker.team), 'intel_radio_tx', attacker);
    }
    return {
      ok: true,
      reasonKey: preview.jamReasonKey || 'combat.jammed_warning',
      jammed: true,
      jammedCrash: true,
      damageDealt: 0,
      killedIds,
      suppressedIds,
      events,
      terrainChanges
    };
  }

  events.push({
    type: 'projectile',
    attackerId: attacker.uid,
    warhead: unitType.warhead,
    animType: warhead.animType,
    spriteType: unitType.spriteType,
    fromX: attacker.x,
    fromY: attacker.y,
    toX: tx,
    toY: ty,
    team: attacker.team
  });

  const primaryTargetPre = getUnitAt(state, tx, ty);
  const primaryTargetPreType = primaryTargetPre ? getTypeDef(primaryTargetPre) : null;
  let primaryDamage = isBakhmutTacticalV2(state)
    ? preview.expectedDamage
    : clampRolledDamageToPreview(
      resolveRollDamage(state, preview.expectedDamage),
      unitType,
      primaryTargetPreType,
      preview,
      opts
    );
  // Anti-Fog-Oneshot Column Protection: unseen fire from black fog never deletes a full-HP combat unit in 1 shot,
  // EXCEPT precision `fpv_fiber` strikes and counter-battery strikes onto `cbSignatures` bearings!
  const isPrecisionOrCbStrike =
    unitType.id === 'fpv_fiber' ||
    hasCbSignatureAt(state, attacker.team, tx, ty);
  if (
    !isPrecisionOrCbStrike &&
    primaryTargetPre &&
    primaryTargetPre.alive &&
    primaryTargetPre.team !== attacker.team &&
    primaryTargetPre.hp === primaryTargetPre.maxHp &&
    primaryTargetPre.maxHp >= 65 &&
    primaryTargetPre.typeId !== 'hq_bunker' &&
    !unitType.oneShot &&
    !isEnemyKnownToTeam(state, primaryTargetPre.team, attacker, false)
  ) {
    primaryDamage = Math.min(primaryDamage, Math.floor(primaryTargetPre.maxHp * 0.80));
  }
  const explosionScale = unitType.aoe > 0 ? 1 + unitType.aoe * 0.4 : (primaryDamage >= 80 ? 1.3 : 0.9);
  events.push({
    type: 'explosion',
    x: tx,
    y: ty,
    scale: explosionScale,
    warhead: unitType.warhead
  });

  let totalDamage = 0;
  let urbanBreached = false;
  let ambushBroken = false;
  const target = getUnitAt(state, tx, ty);
  if (target && target.alive && target.team !== attacker.team) {
    const preTargetHp = target.hp;
    const preTargetMaxHp = target.maxHp || 100;
    if (preview.armorShielded && state.stats) {
      state.stats.armorShieldBlocks = (state.stats.armorShieldBlocks || 0) + 1;
    }
    if (preview.hqIntercepted) {
      events.push({ type: 'hq_intercept', x: target.x, y: target.y });
    }
    if (preview.k9Warning) {
      if (state.stats) state.stats.k9Warnings = (state.stats.k9Warnings || 0) + 1;
      events.push({
        type: 'k9_warn',
        unitId: getUid(target),
        x: tx,
        y: ty,
        dogCallsignKey: target.dogCallsignKey || 'attachment.k9_dog.callsign_patron'
      });
    }
    // Step 5: Record incoming fire vector on target for subsequent Crossfire angle (>= 60 deg) detection this turn
    if (target) {
      if (!Array.isArray(target.fireVectorsThisTurn)) target.fireVectorsThisTurn = [];
      const vx = tx - attacker.x;
      const vy = ty - attacker.y;
      const vLen = Math.hypot(vx, vy);
      if (vLen > 0.01) {
        target.fireVectorsThisTurn.push({ dx: vx / vLen, dy: vy / vLen, turn: state.turn || 1 });
      }
      if (preview.crossfire) {
        UnitManager.adjustUnitMorale?.(state, attacker, 8);
        UnitManager.adjustUnitMorale?.(state, target, -14);
      }
    }
    if (preview.penetration) {
      events.push({
        type: 'penetration_hit',
        x: preview.penetration.x,
        y: preview.penetration.y,
        fromX: attacker.x,
        fromY: attacker.y,
        toX: tx,
        toY: ty,
        kind: preview.penetration.kind,
        penaltyPct: preview.penetration.penaltyPct
      });
    }
    const res = applyDamageToUnit(
      state,
      attacker,
      target,
      primaryDamage,
      warhead,
      preview.suppressChance,
      events,
      killedIds,
      suppressedIds
    );
    if (res.ambushBroken) ambushBroken = true;
    if (
      isBakhmutTacticalV2(state) &&
      res.amount > 0 &&
      target.alive &&
      (unitType.id === 'apc' || unitType.id === 'tnk') &&
      preview.suppressChance >= 1.0 &&
      !hasTrait(target, 'iron_commander')
    ) {
      target.status = 'suppressed';
      target.suppressed = true;
      target.suppressedTurns = 1;
      target.suppressedApPenalty = BAKHMUT_TACTICAL_V2.APC_SUPPRESS_AP_PENALTY || 2;
      if (!suppressedIds.includes(getUid(target))) suppressedIds.push(getUid(target));
    }
    const dmgEv = events.length > 0 ? events[events.length - 1] : null;
    if (dmgEv && dmgEv.type === 'damage' && dmgEv.unitId === getUid(target)) {
      const targetDef = primaryTargetPreType;
      const isHeavyArmor = Boolean(
        (targetDef?.armor || 0) >= 2 ||
        target.typeId === 'tnk' ||
        target.typeId === 'apc' ||
        target.typeId === 'ifv'
      );
      const isCritHit = Boolean(
        res.amount > 0 && (
          preview.isUrbanBreach ||
          (warhead.id === 'top_attack' && isHeavyArmor) ||
          (preview.expectedDamage > 0 && res.amount >= Math.ceil(preview.expectedDamage * 1.07) && res.amount >= 20) ||
          res.amount >= Math.round(preTargetMaxHp * 0.48)
        )
      );
      const isRicochetHit = Boolean(
        !res.killed &&
        isHeavyArmor &&
        res.amount > 0 &&
        res.amount <= Math.max(10, Math.round(preTargetMaxHp * 0.12)) &&
        !preview.armorBypass
      );
      const isCoverSaved = Boolean(
        !res.killed &&
        res.amount > 0 &&
        !isCritHit &&
        !isRicochetHit &&
        ((preview.coverPct || 0) >= 25 || preview.armorShielded)
      );
      dmgEv.coverPct = preview.coverPct || 0;
      dmgEv.armorShielded = Boolean(preview.armorShielded);
      dmgEv.isCrit = isCritHit;
      dmgEv.isRicochet = isRicochetHit;
      dmgEv.coverSaved = isCoverSaved;
    }
    totalDamage += res.amount;
    if (unitType.id === 'mor' && target.typeId === 'tnk' && state.stats) {
      state.stats.mortarMaxTankDmg = Math.max(state.stats.mortarMaxTankDmg || 0, res.amount);
      if (res.killed && preTargetHp >= preTargetMaxHp * 0.5) {
        state.stats.mortarHealthyTankKills = (state.stats.mortarHealthyTankKills || 0) + 1;
      }
    }

    // Urban Breach: Assault squad (`ass`) attacking adjacent (dist === 1) building/ruins/trench
    // neutralizes 100% cover on hit/kill while keeping the squad strictly on its own tile (NO sudden teleport/camera jump!).
    if (preview.isUrbanBreach && res.killed && attacker.alive) {
      urbanBreached = true;
      if (state.stats) {
        state.stats.urbanBreaches = (state.stats.urbanBreaches || 0) + 1;
      }
      events.push({
        type: 'urban_breach',
        unitId: attackerUid,
        fromX: attacker.x,
        fromY: attacker.y,
        toX: tx,
        toY: ty
      });
      addSummaryEvent(
        state,
        'summary.urban_breach',
        { unit: unitType.nameKey, unitKey: unitType.nameKey, x: tx, y: ty },
        attacker.team
      );
    }
  }

  for (const coord of preview.aoeCoords) {
    const splashUnit = getUnitAt(state, coord.x, coord.y);
    if (splashUnit && splashUnit.alive && splashUnit.team !== attacker.team) {
      const splashTile = getTile(state, coord.x, coord.y);
      const splashTerr = TERRAIN[splashTile?.type] || TERRAIN.grass;
      const splashType = getTypeDef(splashUnit);
      const splashDist = manhattanDist(tx, ty, coord.x, coord.y);
      const distMult = splashDist >= 2 ? 0.32 : GAME_CONSTANTS.AOE_SPLASH_MULT;
      const splashRawCover = splashTerr?.cover || 0;
      const splashBypass = warhead.coverBypassRatio || 0;
      let effSplashCover = Math.max(0, Math.min(0.85, splashRawCover * (1 - splashBypass)));
      if (
        !splashType?.armor &&
        !splashType?.staticObj &&
        (splashTile?.type === 'building' || splashTile?.type === 'ruins') &&
        unitType.id !== 'crm' && unitType.id !== 'bal' && unitType.id !== 'sbm'
      ) {
        effSplashCover = Math.max(
          effSplashCover,
          splashTile.type === 'building'
            ? (GAME_CONSTANTS.URBAN_RANGED_COVER_BUILDING || 0.70)
            : (GAME_CONSTANTS.URBAN_RANGED_COVER_RUINS || 0.65)
        );
      }
      let splashCoverMult = 1 - effSplashCover;
      if (unitType.id === 'mrl' && (!splashType || !splashType.armor)) {
        if (splashTile?.type === 'building' || splashTile?.type === 'bunker' || splashTile?.type === 'trench') {
          splashCoverMult *= 0.68;
        }
      }
      const trenchShrapnelMult =
        warhead.id === 'he_area' && splashTerr?.artySplashReduction > 0 && (!splashType || !splashType.armor)
          ? 1 - splashTerr.artySplashReduction
          : 1;
      const splashVetThreshold = GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2;
      const splashIsVetCover = Boolean(
        (splashUnit.isVeteran || (splashUnit.kills || 0) >= splashVetThreshold) &&
        (splashRawCover > 0 || effSplashCover > 0 || splashUnit.entrenched)
      );
      const splashVetMult = splashIsVetCover ? (GAME_CONSTANTS.VETERAN_COVER_DAMAGE_MULT || 0.85) : 1.0;
      const rawSplashDmg = Math.max(
        1,
        Math.round(primaryDamage * distMult * splashCoverMult * trenchShrapnelMult * splashVetMult)
      );
      const splashDmg = computeIndirectArmorDamageRange(unitType, splashType, rawSplashDmg, { isSplash: true }).expectedDamage;
      events.push({ type: 'explosion', x: coord.x, y: coord.y, scale: splashDist >= 2 ? 0.5 : 0.65, warhead: unitType.warhead });
      const res = applyDamageToUnit(
        state,
        attacker,
        splashUnit,
        splashDmg,
        warhead,
        preview.suppressChance * (splashDist >= 2 ? 0.45 : 0.7) * trenchShrapnelMult,
        events,
        killedIds,
        suppressedIds
      );
      totalDamage += res.amount;
    }
  }

  if (preview.destroysCover && typeof MapEngine?.applyTerrainDamage === 'function') {
    const canDropBridge = Boolean(unitType.abilities?.includes('destroy_bridge'));
    const tChange = MapEngine.applyTerrainDamage(state, tx, ty, primaryDamage, true, canDropBridge);
    if (tChange && (tChange.damaged || tChange.degraded)) terrainChanges.push({ x: tx, y: ty, ...tChange });
    if (unitType.aoe > 0) {
      const splashTerrDmg = Math.round(primaryDamage * GAME_CONSTANTS.AOE_SPLASH_MULT);
      for (const coord of preview.aoeCoords) {
        const sc = MapEngine.applyTerrainDamage(state, coord.x, coord.y, splashTerrDmg, true, false);
        if (sc && (sc.damaged || sc.degraded)) terrainChanges.push({ x: coord.x, y: coord.y, ...sc });
      }
    }
    for (const u of state.units) {
      if (!u.alive) removeOwnedEwZones(state, getUid(u));
    }
  }

  // Honest Fog of War: dynamic approximate markers (1-2 tile offset, 2 turns TTL) instead of magic reveal.
  // Fiber-optic drones (fpv_fiber) leave ZERO trace; radio drones emit '? RADIO TX' only if observer has EW/RER.
  // Step 2 Counter-Battery (`cbSignatures`): every `mor` or `mrl` salvo from Fog of War leaves an exact bearing
  // `{ x, y, team, unitType, expiresTurn: turn + 1 }` visible through fog on the next turn!
  const enemyTeam = getOpposingTeam(attacker.team);
  if (!unitType.oneShot && attacker.alive) {
    if (
      (unitType.id === 'mor' || unitType.id === 'mrl' || unitType.id === 'mlrs') &&
      !isEnemyKnownToTeam(state, enemyTeam, attacker, false)
    ) {
      if (!Array.isArray(state.cbSignatures)) state.cbSignatures = [];
      const curTurn = state.turn || 1;
      state.cbSignatures = state.cbSignatures.filter(
        (sig) => !(sig && sig.team === attacker.team && sig.unitId === attackerUid)
      );
      state.cbSignatures.push({
        x: attacker.x,
        y: attacker.y,
        team: attacker.team,
        observerTeam: enemyTeam,
        unitType: unitType.id,
        unitId: attackerUid,
        createdTurn: curTurn,
        expiresTurn: curTurn + 1
      });
      if (state.stats) {
        state.stats.cbSignaturesCreated = (state.stats.cbSignaturesCreated || 0) + 1;
      }
      events.push({
        type: 'cb_signature',
        x: attacker.x,
        y: attacker.y,
        team: attacker.team,
        unitType: unitType.id
      });
    }
    if (unitType.controlLink === 'radio') {
      UnitManager.recordDynamicIntelContact?.(state, enemyTeam, 'intel_radio_tx', attacker);
    } else if (unitType.controlLink !== 'fiber_optic') {
      UnitManager.recordDynamicIntelContact?.(state, enemyTeam, 'intel_salvo', attacker);
    }
  }

  if (unitType.oneShot) {
    attacker.alive = false;
    attacker.hp = 0;
    attacker.ammo = 0;
    removeOwnedEwZones(state, attackerUid);
  }

  const terrainDegraded = terrainChanges.some((c) => c && c.degraded);
  const supplyTopologyChanged =
    terrainDegraded ||
    killedIds.some((kid) => {
      const ku = getUnitById(state, kid);
      return ku && (ku.typeId === 'hq_bunker' || ku.typeId === 'supply_truck');
    });
  if (supplyTopologyChanged) {
    MapEngine.updateSupplyLines?.(state);
  }
  if (killedIds.length > 0 && state.aiMemory?.[attacker.team]?.lkpByUnitId) {
    for (let ki = 0; ki < killedIds.length; ki++) {
      delete state.aiMemory[attacker.team].lkpByUnitId[killedIds[ki]];
    }
  }
  if (killedIds.length > 0 || terrainDegraded || Boolean(unitType.oneShot)) {
    UnitManager.updateRerBearings?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);
    MapEngine.updateFog?.(state, terrainDegraded ? null : attacker.team);
  } else if (urbanBreached) {
    MapEngine.updateFogForMovedUnit?.(state, attacker);
  }
  UnitManager.syncUnitTacticalStatuses?.(state);
  checkVictory(state);

  return {
    ok: true,
    canAttack: true,
    blockedReason: null,
    reasonKey: null,
    jammed: false,
    ewBypassed: Boolean(preview.ewBypassed),
    hitArc: preview.hitArc || null,
    flankHit: Boolean(preview.flankHit),
    rearHit: Boolean(preview.rearHit),
    ambushBroken,
    urbanBreached,
    penetration: preview.penetration || null,
    crossfire: preview.crossfire || null,
    damageDealt: totalDamage,
    killedIds,
    suppressedIds,
    events,
    terrainChanges
  };
}

/**
 * Check whether an RPG-capable squad (`ass` or `atg`) can breach a destructible blind wall,
 * locked compound gate (`urban_block`), empty `building` wall, or `barricade` at `(tx, ty)`.
 */
export function canRpgBreachTile(state, attacker, tx, ty) {
  if (!state || !attacker || !attacker.alive || attacker.embarkedInId != null) return false;
  if (attacker.acted || attacker.attacked || getAvailableCombatAp(attacker) < getWeaponApCost(attacker, 'rpg')) return false;
  if (attacker.typeId !== 'ass' && attacker.typeId !== 'atg') return false;
  if (attacker.typeId === 'atg' && attacker.ammo === 0) return false;
  if (attacker.maxRpgAmmo != null && (attacker.rpgAmmo ?? 0) <= 0) return false;
  if (!isInBounds(state, tx, ty)) return false;
  const tile = getTile(state, tx, ty);
  if (!tile) return false;
  const isBreachable = Boolean(
    tile.type === 'urban_block' ||
    tile.type === 'building' ||
    tile.type === 'barricade' ||
    tile.hasBarricade
  );
  if (!isBreachable) return false;
  // Occupied enemy/friendly tiles use normal combat/interaction rather than empty wall breach
  if (getUnitAt(state, tx, ty)) return false;
  const dist = manhattanDist(attacker.x, attacker.y, tx, ty);
  const { maxRange } = getEffectiveAttackRange(state, attacker);
  const breachMaxRange = Math.max(3, maxRange || 2);
  if (dist < 1 || dist > breachMaxRange) return false;
  if (typeof MapEngine?.hasLos === 'function' && !MapEngine.hasLos(state, attacker.x, attacker.y, tx, ty)) {
    return false;
  }
  return true;
}

/**
 * Pure deterministic RPG wall/gate breach: blasts open `urban_block` / `building` / `barricade`
 * into a passable breached rubble opening (`ruins` + `breachedWall = true`), refreshing LoS,
 * supply lines, and Fog of War cleanly.
 */
export function resolveRpgWallBreach(state, attacker, tx, ty) {
  const empty = { ok: false, reasonKey: 'hud.ready', terrainChanges: [], events: [] };
  if (!canRpgBreachTile(state, attacker, tx, ty)) return empty;
  const tile = getTile(state, tx, ty);
  const oldType = tile.type;

  spendCombatAp(attacker, getWeaponApCost(attacker, 'rpg'));
  if (attacker.typeId === 'atg') attacker.ammo--;
  attacker.acted = true;
  attacker.attacked = true;
  if (attacker.maxRpgAmmo != null && (attacker.rpgAmmo ?? 0) > 0) {
    attacker.rpgAmmo = Math.max(0, (attacker.rpgAmmo ?? 0) - 1);
  } else if (typeof attacker.ammo === 'number' && attacker.ammo > 0) {
    attacker.ammo = Math.max(0, attacker.ammo - 1);
  }

  tile.type = 'ruins';
  // Retire only the destroyed cell of a composite shell. Its neighbours still block fire.
  if (tile.sealedRubble) delete tile.sealedRubble;
  if (oldType === 'building' && isBakhmutTacticalV2(state)) state.elevation[ty][tx] = 0;
  tile.breachedWall = true;
  tile.breachedFrom = oldType;
  tile.hasBarricade = false;
  tile.damaged = true;
  tile.scorched = true;
  tile.hp = 0;
  tile.maxHp = 0;

  const terrainChanges = [{
    x: tx,
    y: ty,
    damaged: true,
    degraded: true,
    oldType,
    newType: 'ruins',
    breachedWall: true
  }];
  const events = [
    { type: 'explosion', x: tx, y: ty, scale: 1.15, warhead: 'top_attack', isWallBreach: true }
  ];

  addSummaryEvent(state, 'summary.wall_breached', { x: tx, y: ty });
  MapEngine.updateSupplyLines?.(state);
  UnitManager.updateRerBearings?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);
  MapEngine.updateFog?.(state, null);
  checkVictory(state);

  return {
    ok: true,
    reasonKey: null,
    x: tx,
    y: ty,
    oldType,
    newType: 'ruins',
    breachedWall: true,
    terrainChanges,
    events
  };
}

/**
 * Execute UAV, satellite, or SIGINT recon action at `(tx, ty)`.
 * @param {object} state
 * @param {object} unit
 * @param {number} tx
 * @param {number} ty
 * @returns {{ ok: boolean, reasonKey: string|null, jammed: boolean, revealedCount: number, spottedUnitIds: Array, events: Array }}
 */
export function executeRecon(state, unit, tx = unit?.x, ty = unit?.y) {
  const empty = { ok: false, reasonKey: 'hud.ready', jammed: false, revealedCount: 0, spottedUnitIds: [], events: [] };
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return empty;
  const unitType = getTypeDef(unit);
  if (!unitType) return empty;

  const canRecon =
    (unitType.reconRadius || 0) > 0 ||
    (unitType.rerRadius || 0) > 0 ||
    unitType.abilities?.includes('recon_drone') ||
    unitType.abilities?.includes('global_recon') ||
    unitType.abilities?.includes('sigint_scan');
  if (!canRecon) return empty;

  if (unit.acted || getAvailableCombatAp(unit) < GAME_CONSTANTS.RECON_AP_COST) {
    return { ...empty, reasonKey: 'hud.fired' };
  }
  if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) {
    return { ...empty, reasonKey: 'hud.no_battery' };
  }
  if (unit.ammo !== null && unit.ammo !== undefined && unit.ammo <= 0) {
    return { ...empty, reasonKey: 'hud.no_ammo' };
  }
  if (!isInBounds(state, tx, ty)) return empty;

  const unitUid = getUid(unit);
  const events = [];

  spendCombatAp(unit, GAME_CONSTANTS.RECON_AP_COST);
  unit.acted = true;
  unit.didActionThisTurn = true;

  if (unitType.category === 'drone' || unitType.abilities?.includes('drone')) {
    if (state.stats) state.stats.dronesLaunched = (state.stats.dronesLaunched || 0) + 1;
  }

  if (unit.ammo !== null && unit.ammo !== undefined) {
    unit.ammo = Math.max(0, unit.ammo - 1);
  }
  if (unit.battery !== null && unit.battery !== undefined) {
    const saveChance = hasTrait(unit, 'uav_master') ? (VETERAN_TRAITS.uav_master.batterySaveChance || 0.5) : 0;
    if (saveChance <= 0 || nextRand(state) >= saveChance) {
      unit.battery = Math.max(0, unit.battery - 1);
    }
  }

  const ewCheck = isTargetJammedByEw(state, unit, tx, ty);
  if (ewCheck.jammed) {
    if (state.stats) state.stats.dronesJammed = (state.stats.dronesJammed || 0) + 1;
    addSummaryEvent(state, 'summary.drones_jammed', { count: 1 }, unit.team);
    events.push({
      type: 'jam',
      x: tx,
      y: ty,
      fromX: unit.x,
      fromY: unit.y,
      unitId: unitUid,
      reasonKey: ewCheck.reasonKey
    });
    return {
      ok: true,
      reasonKey: ewCheck.reasonKey,
      jammed: true,
      revealedCount: 0,
      spottedUnitIds: [],
      events
    };
  }

  const spottedUnitIds = [];
  let revealedCount = 0;

  if (unitType.id === 'rer_station') {
    UnitManager.updateRerBearings?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);
    const scanR = unitType.rerRadius || 9;
    const teamFog = getFogGrid(state, unit.team);
    const enemies = getAliveUnits(state, getOpposingTeam(unit.team));
    for (const enemy of enemies) {
      if (enemy.embarkedInId != null) continue;
      const eType = getTypeDef(enemy);
      const emitting = (eType?.signature?.radioEmit || 0) > 0 || enemy.ewActive;
      if (emitting && manhattanDist(unit.x, unit.y, enemy.x, enemy.y) <= scanR) {
        enemy.spotted = true;
        spottedUnitIds.push(getUid(enemy));
        if (teamFog?.[enemy.y]?.[enemy.x] !== 0) {
          revealedCount += 1;
        }
        MapEngine.revealArea?.(state, unit.team, enemy.x, enemy.y, 1, true, 'recon_uav', unitUid);
      }
    }
    events.push({
      type: 'recon',
      fromX: unit.x,
      fromY: unit.y,
      x: unit.x,
      y: unit.y,
      radius: scanR,
      unitId: unitUid,
      spriteType: unitType.spriteType
    });
  } else {
    let radius = unitType.reconRadius || GAME_CONSTANTS.RECON_REVEAL_RADIUS_FALLBACK;
    if (hasTrait(unit, 'uav_master')) radius += 1;
    if (state.weather === 'fog_wind' && unitType.id !== 'sat') {
      radius = Math.max(2, radius - 1);
    }

    const beforeVisible = new Set();
    const teamFog = getFogGrid(state, unit.team);
    if (Array.isArray(teamFog)) {
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          if (teamFog[y]?.[x] === 0) beforeVisible.add(`${x},${y}`);
        }
      }
    }

    MapEngine.revealArea?.(state, unit.team, tx, ty, radius, true, 'recon_uav', unitUid);

    if (Array.isArray(teamFog)) {
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          if (teamFog[y]?.[x] === 0 && !beforeVisible.has(`${x},${y}`)) {
            revealedCount += 1;
          }
        }
      }
    }

    const enemies = getAliveUnits(state, getOpposingTeam(unit.team));
    for (const enemy of enemies) {
      if (enemy.embarkedInId != null) continue;
      if (manhattanDist(tx, ty, enemy.x, enemy.y) <= radius) {
        enemy.spotted = true;
        enemy.ambushRevealed = true;
        enemy.overwatchReady = false;
        enemy.overwatch = false;
        if (enemy.concealedFor) enemy.concealedFor[unit.team] = false;
        spottedUnitIds.push(getUid(enemy));
      }
    }

    events.push({
      type: 'recon',
      fromX: unit.x,
      fromY: unit.y,
      x: tx,
      y: ty,
      radius,
      unitId: unitUid,
      spriteType: unitType.spriteType
    });
  }

  if (unitType.oneShot) {
    unit.alive = false;
    unit.hp = 0;
    unit.ammo = 0;
  } else if (unitType.controlLink === 'radio') {
    UnitManager.recordDynamicIntelContact?.(state, getOpposingTeam(unit.team), 'intel_radio_tx', unit);
  }

  UnitManager.updateRerBearings?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);
  observeSector(state, unit.team);

  return {
    ok: true,
    reasonKey: null,
    jammed: false,
    revealedCount,
    spottedUnitIds,
    events
  };
}

/**
 * Activate or refresh an EW jamming dome centered on `unit`.
 * @param {object} state
 * @param {object} unit
 * @returns {{ ok: boolean, reasonKey: string|null, ewZone: object|null }}
 */
export function activateEw(state, unit) {
  if (!state || !unit || !unit.alive) {
    return { ok: false, reasonKey: 'hud.ready', ewZone: null };
  }
  const unitType = getTypeDef(unit);
  if (!unitType || (!(unitType.ewRadius > 0) && !unitType.abilities?.includes('jam_drones'))) {
    return { ok: false, reasonKey: 'hud.ready', ewZone: null };
  }
  if (unit.acted || unit.ewActive || unit.cooldown > 0 || unit.deployCooldownLeft > 0 || getAvailableCombatAp(unit) < GAME_CONSTANTS.EW_AP_COST) {
    return { ok: false, reasonKey: 'hud.fired', ewZone: null };
  }
  if (unit.battery !== null && unit.battery !== undefined && unit.battery <= 0) {
    return { ok: false, reasonKey: 'hud.no_battery', ewZone: null };
  }

  const unitUid = getUid(unit);
  spendCombatAp(unit, GAME_CONSTANTS.EW_AP_COST);
  unit.acted = true;
  unit.didActionThisTurn = true;
  unit.ewActive = true;
  if (unit.battery !== null && unit.battery !== undefined) {
    unit.battery = Math.max(0, unit.battery - 1);
  }

  const baseEwRadius = unitType.ewRadius || GAME_CONSTANTS.EW_DOME_RADIUS || 4;
  const cDiffEwBonus = unit.team === 'enemy' ? (getCombatDifficulty(state?.combatDifficulty).enemyEwRadiusBonus || 0) : 0;
  const radius = baseEwRadius + cDiffEwBonus;

  removeOwnedEwZones(state, unitUid);
  const ewZone = {
    unitUid,
    unitId: unitUid,
    team: unit.team,
    x: unit.x,
    y: unit.y,
    radius,
    turn: state.turn,
    turnsLeft: 2,
    active: true
  };
  if (!Array.isArray(state.ewZones)) state.ewZones = [];
  state.ewZones.push(ewZone);

  UnitManager.recordDynamicIntelContact?.(state, getOpposingTeam(unit.team), 'intel_radio_tx', unit);
  UnitManager.updateRerBearings?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);

  return { ok: true, reasonKey: null, ewZone };
}

function getHqSlot(state, team, supportId) {
  const hqKey = team === 'enemy' ? (state?.hqSupport?.enemy ? 'enemy' : 'ai') : team;
  return state?.hqSupport?.[hqKey]?.[supportId] || null;
}

/**
 * Retrieve the team's physical Field HQ Command Bunker unit (if present in match).
 * @param {object} state
 * @param {'player'|'enemy'} team
 * @returns {object|null}
 */
/**
 * Check whether an incoming missile at `(tx, ty)` is intercepted by `defenderTeam`'s
 * mobile Air Defense / AA / EW escort within radius 4 (85-100% damage blocked!).
 * - Mobile AA/SAM (`aa_light` / `air_defense`, e.g. `tec`) protects itself AND allies within 4 tiles.
 * - EW/Radar escorts (`ew`, `rer_station`, `jam_drones`) protect other allies & HQ within 4 tiles.
 */
export function hasAirDefenseCover(state, tx, ty, defenderTeam, targetUnitUid = null) {
  if (!state || !defenderTeam) return false;
  const r = GAME_CONSTANTS.HQ_AIRDEF_RADIUS || 4;
  const targetUnit = targetUnitUid != null ? getUnitById(state, targetUnitUid) : getUnitAt(state, tx, ty);
  const isTargetHq = Boolean(targetUnit && targetUnit.typeId === 'hq_bunker');
  return getAliveUnits(state, defenderTeam).some((u) => {
    if (u.embarkedInId != null) return false;
    const def = getTypeDef(u);
    if (!def) return false;
    const isDedicatedAa = Boolean(def.abilities?.includes('aa_light') || def.abilities?.includes('air_defense'));
    // EW/Radar escorts shield the Field HQ bunker against off-map decapitation missiles,
    // while field garrisons/armor in buildings are ONLY intercepted by dedicated AA (`aa_light`/`air_defense`)!
    const isEwEscort =
      isTargetHq &&
      (u.typeId === 'ew' || u.typeId === 'rer_station' || Boolean(def.abilities?.includes('jam_drones')));
    if (!isDedicatedAa && !isEwEscort) return false;
    if (!isDedicatedAa && targetUnitUid != null && getUid(u) === targetUnitUid) return false;
    return manhattanDist(u.x, u.y, tx, ty) <= r;
  });
}

/**
 * Check whether an HQ bunker still has alive EW / Air-Defense escort within 4 tiles.
 */
export function hasHqAirDefenseCover(state, hqUnit) {
  if (!state || !hqUnit || !hqUnit.alive) return false;
  return hasAirDefenseCover(state, hqUnit.x, hqUnit.y, hqUnit.team, getUid(hqUnit));
}

/**
 * Check whether `team` has a LIVE artillery spotter observing at least one tile of the
 * `(2*radius+1)x(2*radius+1)` barrage zone around `(tx, ty)`:
 *   - Either an active Recon UAV / SIGINT spot zone from an alive spotter this turn (`source === 'recon_uav'`),
 *   - Or direct vision from an alive non-embarked friendly unit.
 * Satellite-only fog clearance (`source === 'satellite'`) is NOT sufficient for HQ Artillery!
 */
export function hasLiveSpotterForZone(state, team, tx, ty, radius = 1) {
  if (!state || !team || !isInBounds(state, tx, ty)) return false;

  const weather = WEATHER[state.weather] || WEATHER.clear;
  const visionMult = weather.visionMult ?? 1.0;
  const timeDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;
  const isNight = timeDef.id === 'night';
  const isLowLight = isNight || timeDef.id === 'dusk' || timeDef.id === 'dawn';
  const factionId = team === 'player' ? state.playerFaction : state.aiFaction;
  const visionBonus = FACTIONS[factionId]?.modifiers?.visionBonus || 0;

  const aliveFriendly = getAliveUnits(state, team).filter((u) => u.embarkedInId == null);
  const liveReconSpots = (state.spottedTiles || []).filter((s) => {
    if (!s || s.team !== team) return false;
    if ((s.expiresTurn ?? state.turn) < state.turn) return false;
    if (s.source === 'satellite') return false;
    if (s.spotterUnitId != null) {
      const sp = getUnitById(state, s.spotterUnitId);
      if (!sp || !sp.alive) return false;
    }
    return true;
  });

  // Precompute effective vision for each alive friendly unit
  const observers = aliveFriendly.map((u) => {
    const uType = getTypeDef(u);
    const hasThermal = unitHasThermal(u);
    const elevBonus = getElevation(state, u.x, u.y) >= 1 ? 1 : 0;
    const tile = getTile(state, u.x, u.y);
    const bBonus = tile ? (TERRAIN[tile.type]?.visionBonus || 0) : 0;
    const tBonus = hasThermal && isLowLight ? (timeDef.thermalVisionBonus || 0) : 0;
    const baseVis = (uType?.vision || 3) + visionBonus + elevBonus + bBonus + tBonus;
    const timeMult = hasThermal ? 1.0 : (timeDef.visionMult ?? 1.0);
    const effVis = Math.max(2, Math.round(baseVis * visionMult * timeMult));
    const isRecon =
      uType?.category === 'recon' ||
      uType?.abilities?.includes('recon_drone') ||
      uType?.abilities?.includes('global_recon') ||
      (hasThermal && isNight);
    return { u, effVis, isRecon };
  });

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (!isInBounds(state, nx, ny)) continue;

      // 1. Live Recon UAV / SIGINT spotter pass this turn
      for (const s of liveReconSpots) {
        if (manhattanDist(s.x, s.y, nx, ny) <= (s.radius || 4)) {
          return true;
        }
      }

      // 2. Direct vision from an alive friendly unit
      for (const obs of observers) {
        if (manhattanDist(obs.u.x, obs.u.y, nx, ny) > obs.effVis) continue;
        if (obs.isRecon || MapEngine.hasLos(state, obs.u.x, obs.u.y, nx, ny)) {
          return true;
        }
      }
    }
  }

  return false;
}

export function getTeamHqUnit(state, team) {
  if (!state || !Array.isArray(state.units)) return null;
  return state.units.find((u) => u.team === team && u.typeId === 'hq_bunker') || null;
}

/**
 * Check whether the team's HQ Command Bunker is intact enough (>=50% HP) to operate HQ support assets.
 * @param {object} state
 * @param {'player'|'enemy'} team
 * @returns {boolean}
 */
export function isHqCommsOnline(state, team, supportId = null) {
  const hq = getTeamHqUnit(state, team);
  if (!hq) return true; // Backward-compatibility for custom states without an hq_bunker
  if (!hq.alive) return false;
  if (supportId === 'hq_satellite') return hq.hp > 0;
  const threshold = GAME_CONSTANTS.HQ_COMMS_THRESHOLD ?? 0.5;
  return hq.hp >= Math.ceil((hq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450) * threshold);
}

/**
 * Check if `team` can currently deploy off-map `supportId` (Free Turn: no phase lock, requires intact HQ >=50% HP).
 * @param {object} state
 * @param {string} team
 * @param {string} supportId
 * @returns {boolean}
 */
export function getHqResupplyTargets(state, team = 'player') {
  if (!state || !Array.isArray(state.units)) return [];
  return getAliveUnits(state, team).filter((u) => UnitManager.unitNeedsAmmoResupply?.(u));
}

export function canUseHqSupport(state, team, supportId) {
  if (!state || state.over) return false;
  if (state.activeTeam !== team) return false;
  if (!isHqCommsOnline(state, team, supportId)) return false;
  const def = HQ_SUPPORT[supportId];
  const slot = getHqSlot(state, team, supportId);
  if (!def || !slot) return false;
  if (!def.unlimited && slot.charges <= 0) return false;
  if ((slot.cooldownLeft || 0) > 0) return false;
  return true;
}

/**
 * Execute an off-map HQ support strike or satellite recon at `(tx, ty)`.
 * @param {object} state
 * @param {string} team
 * @param {string} supportId
 * @param {number} tx
 * @param {number} ty
 * @returns {object}
 */
export function executeHqSupport(state, team, supportId, tx, ty) {
  const fail = {
    ok: false,
    reasonKey: 'hq.no_charges',
    supportId,
    damageDealt: 0,
    killedIds: [],
    suppressedIds: [],
    revealedCount: 0,
    spottedUnitIds: [],
    events: [],
    terrainChanges: []
  };

  if (!state || state.over || !isInBounds(state, tx, ty)) return fail;
  if (!isHqCommsOnline(state, team, supportId)) return { ...fail, reasonKey: 'hq.comms_disrupted' };
  const def = HQ_SUPPORT[supportId];
  const slot = getHqSlot(state, team, supportId);
  if (!def || !slot) return fail;
  if (!def.unlimited && slot.charges <= 0) return fail;
  if ((slot.cooldownLeft || 0) > 0) return { ...fail, reasonKey: 'hq.cooldown' };

  // Off-map HQ Ammo Drop (`hq_resupply`): requires a live friendly unit with spent ammo (ammo < maxAmmo).
  // Never wastes cooldown or charges if clicked on a full-ammo unit or empty tile!
  if (supportId === 'hq_resupply') {
    const ally = getUnitAt(state, tx, ty);
    if (!ally || !ally.alive || ally.team !== team || !UnitManager.unitNeedsAmmoResupply?.(ally)) {
      return { ...fail, reasonKey: 'hq.resupply_full' };
    }
    if (!def.unlimited) slot.charges -= 1;
    slot.cooldownLeft = slot.maxCooldown ?? def.cooldown;
    if (state.stats && team === 'player') {
      state.stats.playerHqOrders = (state.stats.playerHqOrders || 0) + 1;
    }
    const refill = UnitManager.refillUnitAmmoFull(ally);
    UnitManager.syncUnitTacticalStatuses?.(state);
    return {
      ok: true,
      reasonKey: null,
      supportId,
      resuppliedUnitId: getUid(ally),
      refill,
      intercepted: false,
      damageDealt: 0,
      killedIds: [],
      suppressedIds: [],
      revealedCount: 0,
      spottedUnitIds: [],
      events: [{ type: 'resupply', x: tx, y: ty, unitId: getUid(ally) }],
      terrainChanges: []
    };
  }

  const isCbZoneTarget = hasCbSignatureAt(state, team, tx, ty);

  // Off-map HQ Artillery requires a LIVE spotter OR a counter-battery signature (`cbSignatures`)
  if (supportId === 'hq_artillery') {
    if (isBakhmutTacticalV2(state)) {
      if (!isTileSpottedForTeam(state, team, tx, ty)) {
        return { ...fail, canAttack: false, blockedReason: 'needs_spot', reasonKey: 'fail.needs_spot' };
      }
    } else if (!isCbZoneTarget && !hasLiveSpotterForZone(state, team, tx, ty, def.radius ?? 1)) {
      return { ...fail, reasonKey: 'hq.need_spotter' };
    }
  }

  // Off-map HQ Cruise Missile requires direct target spotting OR a counter-battery signature (`cbSignatures`)
  if (supportId === 'hq_missile') {
    if (isBakhmutTacticalV2(state)) {
      if (!isTileSpottedForTeam(state, team, tx, ty)) {
        return { ...fail, canAttack: false, blockedReason: 'needs_spot', reasonKey: 'fail.needs_spot' };
      }
    } else {
      const teamFog = getFogGrid(state, team);
      const tileRevealed = Array.isArray(teamFog) ? teamFog[ty]?.[tx] === 0 : true;
      const directSpottedUnit = getUnitAt(state, tx, ty);
      const isDirectlySpotted = Boolean(
        tileRevealed ||
        isCbZoneTarget ||
        (directSpottedUnit && directSpottedUnit.alive && directSpottedUnit.spotted)
      );
      if (!isDirectlySpotted) {
        return { ...fail, reasonKey: 'hq.need_spot' };
      }
    }
  }

  if (!def.unlimited) slot.charges -= 1;
  slot.cooldownLeft = slot.maxCooldown ?? def.cooldown;
  if (state.stats && team === 'player') {
    state.stats.playerHqOrders = (state.stats.playerHqOrders || 0) + 1;
  }

  const events = [];
  const killedIds = [];
  const suppressedIds = [];
  const spottedUnitIds = [];
  const terrainChanges = [];
  let damageDealt = 0;
  let revealedCount = 0;
  let intercepted = false;

  const originX = team === 'player' ? 0 : Math.max(0, state.width - 1);
  const originY = team === 'player' ? Math.max(0, state.height - 1) : 0;

  if (supportId === 'hq_satellite') {
    const isFullSector = Boolean(def.fullSector || (def.radius || 0) >= 30);
    const radius = isFullSector ? Math.max(def.radius || 32, (state.width || 18) + (state.height || 14)) : (def.radius || 4);
    const teamFog = getFogGrid(state, team);
    const before = new Set();
    if (Array.isArray(teamFog)) {
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          if (teamFog[y]?.[x] === 0) before.add(`${x},${y}`);
        }
      }
    }

    MapEngine.revealArea?.(state, team, tx, ty, radius, true, 'satellite', null);

    if (Array.isArray(teamFog)) {
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          if (isFullSector && teamFog[y]) {
            teamFog[y][x] = 0;
          }
          if (teamFog[y]?.[x] === 0 && !before.has(`${x},${y}`)) {
            revealedCount += 1;
          }
        }
      }
    }

    const enemies = getAliveUnits(state, getOpposingTeam(team));
    for (const enemy of enemies) {
      if (enemy.embarkedInId != null) continue;
      if (isFullSector || manhattanDist(tx, ty, enemy.x, enemy.y) <= radius) {
        enemy.spotted = true;
        enemy.ambushRevealed = true;
        enemy.overwatchReady = false;
        enemy.overwatch = false;
        if (enemy.concealedFor) enemy.concealedFor[team] = false;
        spottedUnitIds.push(getUid(enemy));
      }
    }
    UnitManager.syncUnitTacticalStatuses?.(state);

    events.push({
      type: 'recon',
      fromX: originX,
      fromY: originY,
      x: tx,
      y: ty,
      radius,
      spriteType: 'sat'
    });
  } else if (supportId === 'hq_artillery') {
    const warhead = WARHEADS[def.warhead] || WARHEADS.he_area;
    const radius = def.radius ?? 1;
    const mods = getTeamModifiers(state, team);

    events.push({
      type: 'projectile',
      warhead: def.warhead,
      animType: warhead.animType,
      spriteType: 'mrl',
      fromX: originX,
      fromY: originY,
      toX: tx,
      toY: ty,
      team
    });

    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = tx + dx;
        const ny = ty + dy;
        if (!isInBounds(state, nx, ny)) continue;

        events.push({
          type: 'explosion',
          x: nx,
          y: ny,
          scale: dx === 0 && dy === 0 ? 1.25 : 0.85,
          warhead: def.warhead
        });

        const unit = getUnitAt(state, nx, ny);
        if (unit && unit.alive && unit.team !== team) {
          const tile = getTile(state, nx, ny);
          const terrain = TERRAIN[tile?.type] || TERRAIN.grass;
          const uType = getTypeDef(unit);
          // Moderate shrapnel damage (12-18 base), extra -50% in trenches, NEVER one-shots a healthy squad or tank!
          const isTrench = tile?.type === 'trench' || tile?.type === 'bunker';
          const trenchCut = isTrench ? 1 - (GAME_CONSTANTS.HQ_ARTY_TRENCH_REDUCTION || 0.5) : 1.0;
          const armorCut = uType?.armor >= 2 ? 0.65 : uType?.armor === 1 ? 0.85 : 1.0;
          const hqResistMult =
            unit.typeId === 'hq_bunker' ? 1 - (GAME_CONSTANTS.HQ_OFFMAP_RESIST || 0.65) : 1.0;
          const baseExp = Math.max(
            4,
            Math.round((def.damage || 16) * armorCut * trenchCut * hqResistMult * (mods.artilleryBonus || 1.0))
          );
          let dmg = resolveRollDamage(state, baseExp);
          // Guarantee HQ artillery NEVER one-shots a healthy unit (maxHp >= 25), except direct CB strikes on cbSignatures
          if (!isCbZoneTarget && unit.hp === unit.maxHp && unit.maxHp >= 25) {
            dmg = Math.min(dmg, Math.max(1, unit.maxHp - 1));
          }
          const res = applyDamageToUnit(
            state,
            team,
            unit,
            dmg,
            warhead,
            0.0,
            events,
            killedIds,
            suppressedIds
          );
          damageDealt += res.amount;

          // Primary tactical effect of HQ Artillery: guaranteed Concussion / Suppression (-2 AP & accuracy penalty for 1 turn!)
          if (unit.alive && !uType?.staticObj && !hasTrait(unit, 'iron_commander')) {
            unit.status = 'concussed';
            unit.suppressed = true;
            unit.overwatchReady = false;
            unit.overwatch = false;
            unit._recoverTurn = state.turn + 1;
            const uUid = getUid(unit);
            if (!suppressedIds.includes(uUid)) suppressedIds.push(uUid);
            if (state.stats) {
              state.stats.concussionsApplied = (state.stats.concussionsApplied || 0) + 1;
            }
            events.push({ type: 'concuss', x: unit.x, y: unit.y, unitId: uUid });
          }
        }

        // Demolish buildings (60% -> 25% ruins) and blast open ground into craters!
        const tBefore = getTile(state, nx, ny);
        if (def.destroysCover && typeof MapEngine?.applyTerrainDamage === 'function') {
          const tc = MapEngine.applyTerrainDamage(state, nx, ny, def.terrainDamage || 160, true);
          if (tc && (tc.damaged || tc.degraded)) terrainChanges.push({ x: nx, y: ny, ...tc });
        }
        if (def.createsCraters && tBefore && tBefore.type === 'grass') {
          const isCenter = dx === 0 && dy === 0;
          if (isCenter || nextRand(state) < 0.45) {
            tBefore.type = 'crater';
            tBefore.hp = 0;
            tBefore.maxHp = 0;
            tBefore.scorched = true;
            terrainChanges.push({ x: nx, y: ny, damaged: true, degraded: true, oldType: 'grass', newType: 'crater' });
          }
        }
      }
    }

    if (team === 'enemy') {
      addSummaryEvent(state, 'summary.enemy_hq_arty', { x: tx, y: ty }, 'enemy');
    }
  } else if (supportId === 'hq_missile') {
    const warhead = WARHEADS[def.warhead] || WARHEADS.top_attack;
    const oppTeam = getOpposingTeam(team);
    const unit = getUnitAt(state, tx, ty);
    const targetUid = unit && unit.alive && unit.team !== team ? getUid(unit) : null;
    intercepted = hasAirDefenseCover(state, tx, ty, oppTeam, targetUid);

    events.push({
      type: 'projectile',
      warhead: def.warhead,
      animType: 'missile',
      spriteType: 'crm',
      fromX: originX,
      fromY: originY,
      toX: tx,
      toY: ty,
      team,
      intercepted
    });

    if (intercepted) {
      events.push({ type: 'hq_intercept', x: tx, y: ty, team });
      addSummaryEvent(state, 'summary.missile_intercepted', { x: tx, y: ty }, oppTeam);
    } else {
      events.push({
        type: 'explosion',
        x: tx,
        y: ty,
        scale: 1.5,
        warhead: def.warhead
      });
    }

    if (unit && unit.alive && unit.team !== team) {
      const uType = getTypeDef(unit);
      const tgtTile = getTile(state, tx, ty);
      // Concrete-piercing precision missile (`hq_missile`):
      // Ignores 70% building/ruins cover (at most 15-18% cover reduction vs garrisons in structures),
      // so it NEVER deals 9 HP to an infantry garrison in a building!
      // - Unarmored priority targets / garrisons in buildings: ~82-101 dmg -> decisive bunker-buster hit!
      // - Heavy Tank (265-307 HP, armor 2): ~163 dmg -> leaves ~35-45% HP + status 300 (never one-shots!)
      // - APC (155-180 HP, armor 1): ~110 dmg -> leaves ~30-40% HP
      // - Field HQ (450 HP): 65% off-map resist -> ~57 dmg
      const targetMult =
        uType?.armor >= 2 ? 1.85 : uType?.armor === 1 ? 1.25 : 1.15;
      const busterCoverMult =
        unit.typeId === 'hq_bunker'
          ? 1.0
          : (tgtTile?.type === 'building' || tgtTile?.type === 'bunker')
            ? 0.82
            : (tgtTile?.type === 'ruins' || tgtTile?.type === 'trench')
              ? 0.85
              : 1.0;
      const hqResistMult =
        unit.typeId === 'hq_bunker' ? 1 - (GAME_CONSTANTS.HQ_OFFMAP_RESIST || 0.65) : 1.0;
      const adCutMult = intercepted ? 1 - (GAME_CONSTANTS.HQ_AIRDEF_MISSILE_CUT || 0.9) : 1.0;
      let expected = Math.max(1, Math.round((def.damage || 88) * targetMult * busterCoverMult * hqResistMult * adCutMult));
      let dmg = resolveRollDamage(state, expected);

      // Guarantee a full-HP heavy tank is NEVER one-shot by a single cruise missile (leaves >=35% HP)
      if (!intercepted && uType?.armor >= 2 && unit.typeId !== 'hq_bunker' && unit.hp >= unit.maxHp * 0.95) {
        dmg = Math.min(dmg, Math.round(unit.maxHp * 0.62));
      }

      const res = applyDamageToUnit(
        state,
        team,
        unit,
        dmg,
        warhead,
        intercepted ? 0 : 0.6,
        events,
        killedIds,
        suppressedIds
      );
      damageDealt += res.amount;

      // Non-intercepted cruise missile hit on surviving armored vehicle / tank inflicts crew trauma ("300-e")!
      if (!intercepted && unit.alive && uType?.armor > 0 && !uType?.staticObj && !unit.hasWounded) {
        unit.hasWounded = true;
        unit.woundedTimer = GAME_CONSTANTS.WOUNDED_EVAC_TURNS || 4;
        if (state.stats) state.stats.woundedTriggered = (state.stats.woundedTriggered || 0) + 1;
        events.push({ type: 'wounded', x: unit.x, y: unit.y, unitId: getUid(unit), timer: unit.woundedTimer });
      }
    }

    if (!intercepted && typeof MapEngine?.applyTerrainDamage === 'function') {
      const tc = MapEngine.applyTerrainDamage(state, tx, ty, def.damage, true);
      if (tc && (tc.damaged || tc.degraded)) terrainChanges.push({ x: tx, y: ty, ...tc });
    }

    if (team === 'enemy') {
      addSummaryEvent(state, 'summary.enemy_hq_missile', { x: tx, y: ty }, 'enemy');
    }
  }

  for (const u of state.units) {
    if (!u.alive) removeOwnedEwZones(state, getUid(u));
  }

  MapEngine.updateSupplyLines?.(state);
  UnitManager.updateRerBearings?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);
  if (killedIds.length > 0 && state.aiMemory?.[team]?.lkpByUnitId) {
    for (let ki = 0; ki < killedIds.length; ki++) {
      delete state.aiMemory[team].lkpByUnitId[killedIds[ki]];
    }
  }
  if (supportId !== 'hq_satellite') {
    MapEngine.updateFog?.(state);
  } else {
    observeSector(state, team);
  }
  checkVictory(state);

  return {
    ok: true,
    reasonKey: null,
    supportId,
    intercepted,
    damageDealt,
    killedIds,
    suppressedIds,
    revealedCount,
    spottedUnitIds,
    events,
    terrainChanges
  };
}

/**
 * Compute tactical relationships for `unit`: targets it can damage/kill, enemies threatening it,
 * and friendly support synergies (supply, EW, recon/SIGINT).
 * @param {object} state
 * @param {object} unit
 * @returns {{ canKill: Array, threatenedBy: Array, synergies: Array }}
 */
export function getUnitRelationships(state, unit) {
  const empty = { canKill: [], threatenedBy: [], synergies: [] };
  if (!state || !unit || !unit.alive) return empty;

  const unitUid = getUid(unit);
  const unitType = getTypeDef(unit);
  if (!unitType) return empty;

  const fogActive = isFogInitializedForTeam(state, unit.team, unit);
  const canKill = [];
  const threatenedBy = [];
  const synergies = [];

  // Outgoing offensive links
  const savedActed = unit.acted;
  const simAttacker = { ...unit, acted: false, combatApSpent: 0 };
  const opposingUnits = getAliveUnits(state, getOpposingTeam(unit.team));

  for (const enemy of opposingUnits) {
    if (fogActive && !isEnemyKnownToTeam(state, unit.team, enemy, unitBypassesLos(unitType))) {
      continue;
    }

    if (!savedActed && getAvailableCombatAp(unit) >= GAME_CONSTANTS.ATTACK_AP_COST) {
      const outPrev = previewAttack(state, unit, enemy.x, enemy.y);
      if (outPrev.valid && !outPrev.jammed && outPrev.expectedDamage > 0) {
        canKill.push({
          unitId: getUid(enemy),
          targetId: getUid(enemy),
          x: enemy.x,
          y: enemy.y,
          expectedDamage: outPrev.expectedDamage,
          isLethal: outPrev.isLethal
        });
      }
    } else {
      const outPrev = previewAttack(state, simAttacker, enemy.x, enemy.y);
      if (outPrev.valid && !outPrev.jammed && outPrev.expectedDamage > 0 && outPrev.isLethal) {
        canKill.push({
          unitId: getUid(enemy),
          targetId: getUid(enemy),
          x: enemy.x,
          y: enemy.y,
          expectedDamage: outPrev.expectedDamage,
          isLethal: true
        });
      }
    }

    // Incoming threats from visible/known enemies
    if (fogActive && !isEnemyKnownToTeam(state, 'player', enemy, false) && unit.team === 'player') {
      continue;
    }
    const eType = getTypeDef(enemy);
    if (!eType || eType.damage <= 0 || eType.range <= 0) continue;
    if (enemy.ammo !== null && enemy.ammo !== undefined && enemy.ammo <= 0) continue;
    if (enemy.battery !== null && enemy.battery !== undefined && enemy.battery <= 0) continue;

    const simEnemy = { ...enemy, acted: false, combatApSpent: 0 };
    const incPrev = previewAttack(state, simEnemy, unit.x, unit.y);
    if (incPrev.valid && !incPrev.jammed && incPrev.expectedDamage > 0) {
      threatenedBy.push({
        unitId: getUid(enemy),
        x: enemy.x,
        y: enemy.y,
        expectedDamage: incPrev.expectedDamage,
        isLethal: incPrev.isLethal
      });
    }
  }

  // Friendly synergies
  const allies = getAliveUnits(state, unit.team);
  for (const ally of allies) {
    if (ally.embarkedInId != null) continue;
    const allyUid = getUid(ally);
    if (allyUid === unitUid) continue;
    const allyType = getTypeDef(ally);
    if (!allyType) continue;
    const dist = manhattanDist(unit.x, unit.y, ally.x, ally.y);

    if (
      (allyType.id === 'supply_truck' && dist <= (allyType.supplyRadius || 2) + 1) ||
      (unitType.id === 'supply_truck' && dist <= (unitType.supplyRadius || 2) + 1)
    ) {
      synergies.push({ unitId: allyUid, x: ally.x, y: ally.y, kind: 'supply' });
    } else if (
      (allyType.id === 'ew' && ally.ewActive && dist <= (allyType.ewRadius || 4)) ||
      (unitType.id === 'ew' && unit.ewActive && dist <= (unitType.ewRadius || 4))
    ) {
      synergies.push({ unitId: allyUid, x: ally.x, y: ally.y, kind: 'ew' });
    } else if (
      ((allyType.category === 'recon' && ['artillery', 'drone', 'infantry'].includes(unitType.category)) ||
        (unitType.category === 'recon' && ['artillery', 'drone', 'infantry'].includes(allyType.category))) &&
      dist <= 7
    ) {
      synergies.push({ unitId: allyUid, x: ally.x, y: ally.y, kind: 'recon' });
    }
  }

  canKill.sort((a, b) => Number(b.isLethal) - Number(a.isLethal) || b.expectedDamage - a.expectedDamage);
  threatenedBy.sort((a, b) => Number(b.isLethal) - Number(a.isLethal) || b.expectedDamage - a.expectedDamage);

  return { canKill, threatenedBy, synergies };
}

/**
 * Evaluate scenario victory/defeat conditions and update `state.over`, `state.winner`, `state.winReasonKey`.
 * @param {object} state
 * @returns {{ over: boolean, winner: string|null, winReasonKey: string|null }}
 */
export function canCaptureHq(state, hqUnit) {
  if (!state || !hqUnit || !hqUnit.alive || hqUnit.typeId !== 'hq_bunker') return false;
  const maxHp = hqUnit.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450;
  const maxCaptureHp = Math.floor(maxHp * (GAME_CONSTANTS.HQ_CAPTURE_MAX_HP_RATIO ?? 0.15));
  if (hqUnit.hp > maxCaptureHp) return false;
  const guardRadius = GAME_CONSTANTS.HQ_CAPTURE_GUARD_RADIUS ?? 2;
  const guarded = getAliveUnits(state, hqUnit.team).some(
    (g) => g.uid !== hqUnit.uid && g.embarkedInId === null && manhattanDist(g.x, g.y, hqUnit.x, hqUnit.y) <= guardRadius
  );
  return !guarded;
}

/**
 * Check whether `team` still has at least one combat-capable squad able to inflict damage:
 * any alive non-static, non-recon squad with `damage > 0` (e.g. `tnk`, `apc`, `inf`, `ass`, `eng`,
 * `mor`, `fpv`, `fpv_fiber`, `atg`, `mrl`, `bmb`, `par`, `tec`, `hel`, `aid`, `usv`) that either
 * currently has ammo & battery remaining (`ammo > 0` / unlimited), OR can be resupplied by a living
 * friendly `supply_truck` with remaining resupply charges.
 * @param {object} state
 * @param {'player'|'enemy'} [team='player']
 * @returns {boolean}
 */
export function hasCombatCapableForces(state, team = 'player') {
  if (!state) return false;
  const alive = getAliveUnits(state, team);
  const hasActiveSupplyTruck = alive.some(
    (u) =>
      u &&
      u.alive &&
      u.embarkedInId == null &&
      u.typeId === 'supply_truck' &&
      (u.resupplyCharges == null || u.resupplyCharges > 0)
  );
  const canCallHqPodvoz = Boolean(
    state.hqSupport?.[team]?.hq_resupply &&
    isHqCommsOnline(state, team)
  );
  return alive.some((u) => {
    if (!u || !u.alive || u.embarkedInId != null) return false;
    if (u.typeId === 'hq_bunker' || u.typeId === 'for' || u.typeId === 'supply_truck') return false;
    const def = getTypeDef(u);
    if (!def || def.staticObj || def.category === 'recon') return false;
    if ((def.damage || 0) <= 0) return false;
    const hasAmmo = u.ammo === null || u.ammo === undefined || u.ammo > 0;
    const hasBattery = u.battery === null || u.battery === undefined || u.battery > 0;
    if (hasAmmo && hasBattery) return true;
    if (def.oneShot) return false;
    return hasActiveSupplyTruck || canCallHqPodvoz;
  });
}

export function getScenarioMaxTurns(state) {
  if (!state || state.disableTurnLimit) return null;
  const vc = state.scenario?.victoryCondition;
  if (Number.isFinite(vc?.maxTurns) && vc.maxTurns > 0) return vc.maxTurns;
  if (Number.isFinite(state.maxTurns) && state.maxTurns > 0) return state.maxTurns;
  if (Number.isFinite(state.scenario?.maxTurns) && state.scenario.maxTurns > 0) return state.scenario.maxTurns;
  if (isBakhmutTacticalV2(state)) return BAKHMUT_TACTICAL_V2.TURN_LIMIT || 12;
  return null;
}

function mapReasonToBannerKey(status, reason) {
  if (status === 'victory') return 'gameover.reason.sector_cleared';
  if (reason === 'hq_destroyed') return 'gameover.reason.hq_destroyed';
  if (reason === 'turn_limit_exceeded') return 'gameover.reason.turn_limit_exceeded';
  if (reason === 'forces_eliminated') return 'gameover.reason.forces_eliminated';
  return status === 'draw' ? 'gameover.draw' : 'gameover.reason.forces_eliminated';
}

function inferReasonFromLegacyState(state) {
  if (state?.winReason) return state.winReason;
  const rk = String(state?.winReasonKey || '');
  if (state?.winner === 'player') return 'sector_cleared';
  if (rk.includes('defeat_hq')) return 'hq_destroyed';
  if (rk.includes('turn_limit')) return 'turn_limit_exceeded';
  if (state?.winner === 'draw') return 'mutual_destruction';
  return 'forces_eliminated';
}

/**
 * Unified pure deterministic evaluator of battle state & win/loss outcome (`src/core/`).
 * Works identically without side effects for core simulation, UI after-action report, auto-battle, and AI planning.
 * @param {object} state
 * @returns {object}
 */
export function evaluateBattleOutcome(state) {
  if (!state) {
    return {
      over: false,
      status: 'ongoing',
      winner: null,
      reason: null,
      winReasonKey: null,
      bannerReasonKey: null,
      turn: 1,
      maxTurns: null,
      turnsRemaining: null,
      playerHqAlive: false,
      playerHqHp: 0,
      playerHqMaxHp: 0,
      enemyHqExists: false,
      enemyHqAlive: false,
      playerCombatAlive: 0,
      playerMobileAlive: 0,
      playerMobileTotal: 0,
      enemyCombatAlive: 0,
      enemyMobileAlive: 0,
      enemyMobileTotal: 0,
      enemyDestroyedCount: 0,
      enemyArmorDestroyedCount: 0,
      enemyHqCollapsedCapture: false
    };
  }

  const allUnits = Array.isArray(state.units) ? state.units : [];
  const playerAlive = getAliveUnits(state, 'player');
  const enemyAlive = getAliveUnits(state, 'enemy');
  const playerHq = getTeamHqUnit(state, 'player');
  const enemyHq = getTeamHqUnit(state, 'enemy');
  const maxTurnLimit = getScenarioMaxTurns(state);
  const curTurn = Math.max(1, Number(state.turn) || 1);
  const turnsRemaining = maxTurnLimit !== null ? Math.max(0, maxTurnLimit - curTurn + 1) : null;

  const isMobileUnit = (u) => {
    if (!u || u.typeId === 'hq_bunker' || u.typeId === 'for') return false;
    const d = getTypeDef(u);
    return Boolean(d && !d.staticObj);
  };
  const isCombatUnit = (u) => {
    if (!isMobileUnit(u) || u.typeId === 'supply_truck' || u.typeId === 'rec' || u.typeId === 'ew') return false;
    const d = getTypeDef(u);
    return Boolean(d && d.category !== 'recon' && (d.damage || 0) > 0);
  };

  const playerMobileAll = allUnits.filter((u) => u && u.team === 'player' && isMobileUnit(u));
  const playerMobileLive = playerMobileAll.filter((u) => u.alive && (u.hp || 0) > 0);
  const playerCombatLive = playerMobileLive.filter(isCombatUnit);

  const enemyMobileAll = allUnits.filter((u) => u && u.team === 'enemy' && isMobileUnit(u));
  const enemyMobileLive = enemyMobileAll.filter((u) => u.alive && (u.hp || 0) > 0);
  const enemyCombatLive = enemyMobileLive.filter(isCombatUnit);

  const enemyDestroyedCount = allUnits.filter(
    (u) => u && u.team === 'enemy' && (!u.alive || (u.hp || 0) <= 0)
  ).length;
  const enemyArmorDestroyedCount = allUnits.filter((u) => {
    if (!u || u.team !== 'enemy' || (u.alive && (u.hp || 0) > 0)) return false;
    const d = getTypeDef(u);
    return Boolean(d && (d.category === 'armor' || d.chassis === 'tracked' || d.chassis === 'wheeled'));
  }).length;

  const playerHqAlive = playerHq ? Boolean(playerHq.alive && (playerHq.hp || 0) > 0) : true;
  const playerHqMaxHp = playerHq ? Math.max(1, playerHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450) : 0;
  const playerHqHp = (playerHq && playerHqAlive) ? Math.max(0, Math.round(playerHq.hp || 0)) : 0;
  const enemyHqExists = Boolean(enemyHq);
  const enemyHqAlive = enemyHq ? Boolean(enemyHq.alive && (enemyHq.hp || 0) > 0) : false;

  const baseMetrics = {
    turn: curTurn,
    maxTurns: maxTurnLimit,
    turnsRemaining,
    playerHqAlive,
    playerHqHp,
    playerHqMaxHp,
    enemyHqExists,
    enemyHqAlive,
    playerCombatAlive: playerCombatLive.length,
    playerMobileAlive: playerMobileLive.length,
    playerMobileTotal: playerMobileAll.length,
    enemyCombatAlive: enemyCombatLive.length,
    enemyMobileAlive: enemyMobileLive.length,
    enemyMobileTotal: enemyMobileAll.length,
    enemyDestroyedCount,
    enemyArmorDestroyedCount
  };

  if (state.over) {
    const winner = state.winner || 'enemy';
    const status = winner === 'player' ? 'victory' : (winner === 'draw' ? 'draw' : 'defeat');
    const reason = inferReasonFromLegacyState(state);
    return {
      ...baseMetrics,
      over: true,
      status,
      winner,
      reason,
      winReasonKey: state.winReasonKey || (status === 'victory' ? 'summary.victory_elim' : 'summary.defeat_elim'),
      bannerReasonKey: state.bannerReasonKey || mapReasonToBannerKey(status, reason),
      enemyHqCollapsedCapture: false
    };
  }

  let over = false;
  let status = 'ongoing';
  let winner = null;
  let reason = null;
  let winReasonKey = null;
  let enemyHqCollapsedCapture = false;

  const playerHqDown = Boolean(playerHq && (!playerHq.alive || (playerHq.hp || 0) <= 0));
  const enemyHqDown = Boolean(enemyHq && (!enemyHq.alive || (enemyHq.hp || 0) <= 0));
  const vc = state.scenario?.victoryCondition;

  if (playerHqDown && enemyHqDown) {
    over = true;
    status = 'draw';
    winner = 'draw';
    reason = 'mutual_destruction';
    winReasonKey = 'gameover.draw';
  } else if (playerHqDown) {
    over = true;
    status = 'defeat';
    winner = 'enemy';
    reason = 'hq_destroyed';
    winReasonKey = playerHq.captured ? 'summary.defeat_hq_captured' : 'summary.defeat_hq';
  } else if (enemyHqDown) {
    over = true;
    status = 'victory';
    winner = 'player';
    reason = 'sector_cleared';
    winReasonKey = enemyHq.captured ? 'summary.victory_hq_captured' : 'summary.victory_hq';
  } else if (playerAlive.length === 0 && enemyAlive.length === 0) {
    over = true;
    status = 'draw';
    winner = 'draw';
    reason = 'mutual_destruction';
    winReasonKey = 'gameover.draw';
  } else if (enemyAlive.length === 0) {
    if (state.scenarioId === 'training_ground') {
      const hasDrilledPip = playerAlive.some((u) => getUnitDrillPips(u).totalPips >= 1);
      if (hasDrilledPip) {
        over = true;
        status = 'victory';
        winner = 'player';
        reason = 'sector_cleared';
        winReasonKey = 'training.ground.done_title';
      }
    } else {
      over = true;
      status = 'victory';
      winner = 'player';
      reason = 'sector_cleared';
      winReasonKey = 'summary.victory_elim';
    }
  } else if (
    playerMobileLive.length === 0 ||
    (!hasCombatCapableForces(state, 'player') &&
      enemyAlive.length > 0 &&
      !state.scenario?.isPuzzle &&
      state.scenarioId !== 'training_ground')
  ) {
    over = true;
    status = 'defeat';
    winner = 'enemy';
    reason = 'forces_eliminated';
    winReasonKey = 'summary.defeat_elim';
  } else {
    // Check sector clearance / enemy defense collapse BEFORE turn-limit defeat so clearing the sector on the final turn still wins!
    if (
      !state.scenario?.isPuzzle &&
      !state.scenario?.isTutorial &&
      state.scenarioId !== 'training_ground'
    ) {
      const prog = getVictoryProgress(state);
      if (prog.defenseForcesBroken) {
        const enemyFortsAlive = enemyAlive.some((u) => u.typeId === 'for');
        if ((!enemyHq || !enemyHq.alive) && !enemyFortsAlive) {
          over = true;
          status = 'victory';
          winner = 'player';
          reason = 'sector_cleared';
          winReasonKey = 'summary.victory_collapse';
        } else if (enemyHq && enemyHq.alive && !enemyFortsAlive) {
          const maxHp = Math.max(1, enemyHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450);
          const hqRatio = (enemyHq.hp || 0) / maxHp;
          const groundAllies = playerAlive.filter((u) => {
            if (!u || !u.alive || u.embarkedInId != null) return false;
            const d = getTypeDef(u);
            if (!d || d.staticObj || d.chassis === 'air_low' || d.chassis === 'air_high' || d.chassis === 'naval') return false;
            return u.typeId !== 'rec' && u.typeId !== 'supply_truck';
          });
          const nearHq = groundAllies.filter((u) => manhattanDist(u.x, u.y, enemyHq.x, enemyHq.y) <= 4).length;
          const encircleHq = groundAllies.filter((u) => manhattanDist(u.x, u.y, enemyHq.x, enemyHq.y) <= 5).length;
          const hqCollapses =
            hqRatio <= 0.15 ||
            (curTurn >= 6 && hqRatio <= 0.45 && nearHq >= 1) ||
            (curTurn >= 7 && prog.enemyAlive === 0 && hqRatio <= 0.50) ||
            (curTurn >= 8 && hqRatio <= 0.55 && nearHq >= 1) ||
            (curTurn >= 8 && encircleHq >= 2 && hqRatio <= 0.75);
          if (hqCollapses) {
            over = true;
            status = 'victory';
            winner = 'player';
            reason = 'sector_cleared';
            winReasonKey = 'summary.victory_hq_captured';
            enemyHqCollapsedCapture = true;
          }
        }
      }
    }

    if (!over && vc?.type === 'hold_turns' && vc.turns && curTurn > vc.turns) {
      over = true;
      status = 'victory';
      winner = 'player';
      reason = 'sector_cleared';
      winReasonKey = 'gameover.victory';
    } else if (
      !over &&
      (vc?.type === 'capture' || vc?.type === 'reach_objective') &&
      Number.isInteger(vc.targetX) &&
      Number.isInteger(vc.targetY)
    ) {
      const r = vc.radius || 0;
      const captured = playerAlive.some((u) => manhattanDist(u.x, u.y, vc.targetX, vc.targetY) <= r);
      if (captured) {
        over = true;
        status = 'victory';
        winner = 'player';
        reason = 'sector_cleared';
        winReasonKey = 'gameover.victory';
      }
    } else if (!over && vc?.type === 'convoy_intercept') {
      const targetTypes = Array.isArray(vc.targetUnitTypes) ? vc.targetUnitTypes : ['supply_truck', 'tnk', 'apc'];
      const convoyLeft = enemyAlive.some((u) => targetTypes.includes(u.typeId || u.id));
      if (!convoyLeft) {
        over = true;
        status = 'victory';
        winner = 'player';
        reason = 'sector_cleared';
        winReasonKey = 'gameover.victory';
      }
    }

    // Strict Operation Turn Limit enforcement (`turn > maxTurns`, zero empty turns past `ХОД X / Y`!)
    if (!over && maxTurnLimit !== null && curTurn > maxTurnLimit) {
      over = true;
      status = 'defeat';
      winner = 'enemy';
      reason = 'turn_limit_exceeded';
      winReasonKey = 'summary.defeat_turn_limit';
    }
  }

  const bannerReasonKey = over ? mapReasonToBannerKey(status, reason) : null;
  return {
    ...baseMetrics,
    over,
    status,
    winner,
    reason,
    winReasonKey,
    bannerReasonKey,
    enemyHqCollapsedCapture
  };
}

/**
 * Pure deterministic victory progress & defense-collapse evaluator (`src/core/`).
 * Returns concrete numbers toward victory (key points / HQ, remaining combat-capable threats,
 * collapse percentage 0..100, and concise battle stage key) without mutating state.
 * @param {object} state
 * @returns {object}
 */
export function getVictoryProgress(state) {
  if (!state) {
    return {
      over: false,
      winner: null,
      keyPointsCaptured: 0,
      keyPointsTotal: 0,
      keyPointsRemaining: 0,
      hqExists: false,
      hqAlive: false,
      hqHp: 0,
      hqMaxHp: 0,
      hqHpPct: null,
      hqThresholdPct: 45,
      enemyInitial: 0,
      enemyAlive: 0,
      enemyThreatsAlive: 0,
      enemiesToCollapse: 0,
      reservePending: false,
      isBrokenLoneSurvivor: false,
      defenseForcesBroken: false,
      collapsePct: 0,
      stage: 'opening',
      stageKey: 'victory_progress.stage.opening'
    };
  }

  const allUnits = Array.isArray(state.units) ? state.units : [];
  const enemyHq = getTeamHqUnit(state, 'enemy');
  const enemyHasTruck = allUnits.some(
    (u) =>
      u &&
      u.alive &&
      u.team === 'enemy' &&
      u.embarkedInId == null &&
      u.typeId === 'supply_truck' &&
      (u.supplyPool == null || u.supplyPool > 0) &&
      (u.resupplyCharges == null || u.resupplyCharges > 0)
  );
  const playerHasTruck = allUnits.some(
    (u) =>
      u &&
      u.alive &&
      u.team === 'player' &&
      u.embarkedInId == null &&
      u.typeId === 'supply_truck' &&
      (u.supplyPool == null || u.supplyPool > 0) &&
      (u.resupplyCharges == null || u.resupplyCharges > 0)
  );

  const isCombatThreat = (u, hasTruck) => {
    if (!u || !u.alive || u.embarkedInId != null) return false;
    if (u.typeId === 'hq_bunker' || u.typeId === 'for' || u.typeId === 'supply_truck' || u.typeId === 'rec' || u.typeId === 'ew') {
      return false;
    }
    const def = getTypeDef(u);
    if (!def || def.staticObj || def.category === 'recon' || (def.damage || 0) <= 0) return false;
    const hasAmmo = u.ammo === null || u.ammo === undefined || u.ammo > 0;
    const hasBattery = u.battery === null || u.battery === undefined || u.battery > 0;
    return (hasAmmo && hasBattery) || hasTruck;
  };

  const enemyCombatAll = allUnits.filter(
    (u) => u && u.team === 'enemy' && u.typeId !== 'hq_bunker' && u.typeId !== 'for'
  );
  const enemyMobileAlive = enemyCombatAll.filter((u) => u.alive);
  const enemyThreats = enemyMobileAlive.filter((u) => isCombatThreat(u, enemyHasTruck));
  const playerCombatAlive = allUnits.filter(
    (u) => u && u.team === 'player' && isCombatThreat(u, playerHasTruck)
  ).length;

  const isReserveEligible =
    !state.scenario?.isTutorial &&
    !state.scenario?.isPuzzle &&
    state.scenarioId !== 'training_ground' &&
    (state.initialEnemyCombatCount || 0) >= 4;
  const reservePending = Boolean(isReserveEligible && !state.reserveTriggered);

  let isBrokenLoneSurvivor = false;
  if (!reservePending && enemyMobileAlive.length === 1 && playerCombatAlive >= 3) {
    const lone = enemyMobileAlive[0];
    const loneHpRatio = (lone.hp || 0) / Math.max(1, lone.maxHp || 1);
    const loneIsThreat = isCombatThreat(lone, enemyHasTruck);
    if (!loneIsThreat || loneHpRatio <= 0.35) {
      isBrokenLoneSurvivor = true;
    }
  }

  const defenseForcesBroken = !reservePending && (enemyThreats.length === 0 || isBrokenLoneSurvivor);
  const enemiesToCollapse = state.over && state.winner === 'player'
    ? 0
    : (defenseForcesBroken ? 0 : enemyThreats.length);

  // Key points / HQ tracking
  const vc = state.scenario?.victoryCondition;
  const isCaptureObjective = vc?.type === 'capture' || vc?.type === 'reach_objective';
  const hqExists = Boolean(enemyHq);
  const hqAlive = Boolean(enemyHq && enemyHq.alive);
  const hqMaxHp = hqExists ? Math.max(1, enemyHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450) : 0;
  const hqHp = hqAlive ? Math.max(0, Math.round(enemyHq.hp || 0)) : 0;
  const hqHpPct = hqExists ? (hqAlive ? Math.round((hqHp / hqMaxHp) * 100) : 0) : null;
  const hqThresholdPct = 45;

  let keyPointsTotal = 0;
  let keyPointsCaptured = 0;
  if (isCaptureObjective) {
    keyPointsTotal = 1;
    keyPointsCaptured = state.over && state.winner === 'player' ? 1 : 0;
  } else if (hqExists) {
    keyPointsTotal = 1;
    keyPointsCaptured = hqAlive ? 0 : 1;
  }
  const keyPointsRemaining = Math.max(0, keyPointsTotal - keyPointsCaptured);

  // Collapse percentage (0..100%)
  const enemyInitial = Math.max(state.initialEnemyCombatCount || 0, enemyCombatAll.length);
  const enemyDestroyed = Math.max(0, enemyCombatAll.length - enemyMobileAlive.length);
  let collapsePct = 0;
  if (state.over && state.winner === 'player') {
    collapsePct = 100;
  } else if (hqExists && !hqAlive) {
    collapsePct = 100;
  } else {
    const effectiveTotal = Math.max(1, enemyCombatAll.length + (reservePending ? 2 : 0));
    const forceRatio = defenseForcesBroken
      ? 1.0
      : Math.max(0, Math.min(1, enemyDestroyed / effectiveTotal));
    if (hqExists) {
      const hqDmgProgress = Math.max(0, Math.min(1, (100 - (hqHpPct ?? 100)) / (100 - hqThresholdPct)));
      collapsePct = Math.round(forceRatio * 72 + hqDmgProgress * 28);
    } else {
      collapsePct = Math.round(forceRatio * 100);
    }
    if (!state.over) {
      collapsePct = Math.max(0, Math.min(99, collapsePct));
    }
  }

  let stage = 'opening';
  if (state.over) {
    stage = state.winner === 'player' ? 'victory' : 'defeat';
  } else if (collapsePct >= 82 || (defenseForcesBroken && (!hqExists || (hqHpPct ?? 100) <= 60)) || enemiesToCollapse <= 1) {
    stage = 'endgame';
  } else if (collapsePct >= 55) {
    stage = 'breakthrough';
  } else if (collapsePct >= 28) {
    stage = 'pressure';
  } else if (collapsePct >= 8 || (state.turn || 1) >= 2) {
    stage = 'engagement';
  }

  return {
    over: Boolean(state.over),
    winner: state.winner || null,
    keyPointsCaptured,
    keyPointsTotal,
    keyPointsRemaining,
    hqExists,
    hqAlive,
    hqHp,
    hqMaxHp,
    hqHpPct,
    hqThresholdPct,
    enemyInitial,
    enemyAlive: enemyMobileAlive.length,
    enemyThreatsAlive: enemyThreats.length,
    enemiesToCollapse,
    reservePending,
    isBrokenLoneSurvivor,
    defenseForcesBroken,
    collapsePct,
    stage,
    stageKey: `victory_progress.stage.${stage}`
  };
}

export function checkVictory(state) {
  if (!state) return { over: false, status: 'ongoing', winner: null, reason: null, winReasonKey: null, bannerReasonKey: null };
  const outcome = evaluateBattleOutcome(state);
  if (outcome.over) {
    if (outcome.enemyHqCollapsedCapture) {
      const enemyHq = getTeamHqUnit(state, 'enemy');
      if (enemyHq && enemyHq.alive) {
        enemyHq.hp = 0;
        enemyHq.alive = false;
        enemyHq.captured = true;
      }
    }
    state.over = true;
    state.winner = outcome.winner;
    state.winReason = outcome.reason;
    state.winReasonKey = outcome.winReasonKey;
    state.bannerReasonKey = outcome.bannerReasonKey;
    state.activeActionMode = 'normal';
  }
  evaluateSecondaryObjective(state);
  return {
    over: outcome.over,
    status: outcome.status,
    winner: outcome.winner,
    reason: outcome.reason,
    winReasonKey: outcome.winReasonKey,
    bannerReasonKey: outcome.bannerReasonKey
  };
}

/**
 * Return valid smoke deployment range `{ minRange, maxRange }` for `mor` (working fire range)
 * or `inf / ass` (distance <= 2). Returns null for units without smoke capability.
 */
export function getSmokeRange(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return null;
  if (unit.typeId === 'mor') {
    const r = getEffectiveAttackRange(state, unit);
    return { minRange: Math.max(1, r.minRange || 2), maxRange: Math.max(2, r.maxRange || 7) };
  }
  if (
    unit.typeId === 'inf' ||
    unit.typeId === 'ass' ||
    unit.typeId === 'rec' ||
    unit.typeId === 'sni' ||
    unit.typeId === 'atg' ||
    unit.typeId === 'aid'
  ) {
    return { minRange: 0, maxRange: 3 };
  }
  if (unit.typeId === 'tnk' || unit.typeId === 'apc' || unit.typeId === 'ifv') {
    return { minRange: 0, maxRange: 2 };
  }
  return null;
}

export function getFlareRange(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return null;
  const def = getTypeDef(unit);
  if (!def || def.staticObj) return null;
  if (def.chassis === 'air_low' || def.chassis === 'air_high' || def.chassis === 'naval') return null;
  if (!['ass','inf','par','eng','mor','atg'].includes(unit.typeId)) return null;
  return { minRange: 1, maxRange: 5 };
}

export function canUseFlare(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return false;
  if (!getFlareRange(state, unit)) return false;
  if (unit.flareCharges !== null && unit.flareCharges !== undefined && unit.flareCharges <= 0) return false;
  if ((unit.flareCooldown || 0) > 0) return false;
  if (getUtilityAp(unit) < (GAME_CONSTANTS.FLARE_AP_COST || 1)) return false;
  return true;
}

export function getFlareAffectedTiles(state, tx, ty, radius = GAME_CONSTANTS.FLARE_RADIUS || 2) {
  if (!state || !isInBounds(state, tx, ty)) return [];
  const out = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const nx = tx + dx;
      const ny = ty + dy;
      if (!isInBounds(state, nx, ny)) continue;
      out.push({ x: nx, y: ny });
    }
  }
  return out;
}

/**
 * Step 11/12: Launch an illumination flare (1 AP) into a target tile (range 1..5).
 * Lasts 2 full turns, neutralizing dusk/ash-storm vision penalties and stripping enemy concealment in radius 2.
 */
export function executeFlare(state, unit, tx, ty) {
  const empty = { ok: false, reasonKey: 'hud.ready', tiles: [], events: [] };
  if (!state || !unit || !unit.alive || !isInBounds(state, tx, ty)) return empty;
  const range = getFlareRange(state, unit);
  if (!range) return { ...empty, reasonKey: 'fail.no_weapon' };
  if (unit.flareCharges !== null && unit.flareCharges !== undefined && unit.flareCharges <= 0) {
    return { ...empty, reasonKey: 'fail.no_ammo' };
  }
  if ((unit.flareCooldown || 0) > 0) {
    return { ...empty, reasonKey: 'hq.cooldown', cooldownLeft: unit.flareCooldown };
  }
  const apCost = GAME_CONSTANTS.FLARE_AP_COST || 1;
  if (getUtilityAp(unit) < apCost) {
    return { ...empty, reasonKey: 'fail.no_ap' };
  }
  const dist = manhattanDist(unit.x, unit.y, tx, ty);
  if (dist < range.minRange || dist > range.maxRange) {
    return { ...empty, reasonKey: dist > range.maxRange ? 'fail.too_far' : 'fail.too_close' };
  }

  const radius = GAME_CONSTANTS.FLARE_RADIUS || 2;
  const litTiles = getFlareAffectedTiles(state, tx, ty, radius);
  spendCombatAp(unit, apCost);
  unit.didActionThisTurn = true;
  unit.flareCooldown = GAME_CONSTANTS.FLARE_COOLDOWN || 1;
  if (typeof unit.flareCharges === 'number') {
    unit.flareCharges = Math.max(0, unit.flareCharges - 1);
  }

  if (!Array.isArray(state.flareTiles)) state.flareTiles = [];
  const curTurn = state.turn || 1;
  const expiresTurn = curTurn + (GAME_CONSTANTS.FLARE_DURATION_TURNS || 2);
  const existing = state.flareTiles.find((f) => f && f.x === tx && f.y === ty && f.team === unit.team);
  if (existing) {
    existing.expiresTurn = Math.max(existing.expiresTurn || curTurn, expiresTurn);
    existing.radius = Math.max(existing.radius || radius, radius);
  } else {
    state.flareTiles.push({
      x: tx,
      y: ty,
      team: unit.team,
      radius,
      createdTurn: curTurn,
      expiresTurn
    });
  }

  if (state.stats) {
    state.stats.flaresLaunched = (state.stats.flaresLaunched || 0) + 1;
  }

  const uType = getTypeDef(unit);
  addSummaryEvent(
    state,
    'summary.flare_launched',
    { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId, x: tx, y: ty },
    unit.team
  );

  MapEngine.updateFog?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);

  const events = [
    {
      type: 'flare',
      unitId: getUid(unit),
      fromX: unit.x,
      fromY: unit.y,
      x: tx,
      y: ty,
      radius,
      tiles: litTiles
    }
  ];

  return { ok: true, reasonKey: null, tx, ty, radius, tiles: litTiles, events };
}

export function canUseSmoke(state, unit) {
  if (!state || !unit || !unit.alive || unit.embarkedInId != null) return false;
  if (!getSmokeRange(state, unit)) return false;
  if (unit.acted) return false;
  if (unit.smokeCharges !== null && unit.smokeCharges !== undefined && unit.smokeCharges <= 0) return false;
  if ((unit.smokeCooldown || 0) > 0) return false;
  if (getUtilityAp(unit) < (GAME_CONSTANTS.SMOKE_AP_COST || 1)) return false;
  return true;
}

/**
 * Returns true if a tile is an impassable solid building block where a smoke cloud cannot settle.
 */
export function isSmokeTileBlocked(tile) {
  if (!tile) return true;
  if (tile.type === 'urban_block') return true;
  const tDef = TERRAIN[tile.type];
  if (tDef && tDef.blocksLos && tDef.footPassable === false && tDef.vehiclePassable === false) {
    return true;
  }
  return false;
}

/**
 * Compute all valid (non-impassable-building) tiles of an R=1 smoke cross centered at (tx, ty).
 * Side arms hitting impassable buildings are clipped/skipped rather than blocking the entire smoke drop.
 */
export function getSmokeAffectedTiles(state, tx, ty, radius = GAME_CONSTANTS.SMOKE_RADIUS || 1) {
  if (!state || !isInBounds(state, tx, ty)) return [];
  const out = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > radius) continue;
      const nx = tx + dx;
      const ny = ty + dy;
      if (!isInBounds(state, nx, ny)) continue;
      const tile = getTile(state, nx, ny);
      if (isSmokeTileBlocked(tile)) continue;
      out.push({ x: nx, y: ny });
    }
  }
  return out;
}

/**
 * Deploy a 1-tile-radius smoke screen lasting 1 full round, blocking LOS and disabling Overwatch through smoke.
 * Impassable building tiles in the cross are clipped/skipped as long as at least 1 valid tile remains.
 */
export function executeSmoke(state, unit, tx, ty) {
  const empty = { ok: false, reasonKey: 'hud.ready', tiles: [], events: [] };
  if (!state || !unit || !unit.alive || !isInBounds(state, tx, ty)) return empty;
  const range = getSmokeRange(state, unit);
  if (!range) return { ...empty, reasonKey: 'fail.no_weapon' };
  if (unit.acted) return { ...empty, reasonKey: 'fail.already_acted' };
  if (unit.smokeCharges !== null && unit.smokeCharges !== undefined && unit.smokeCharges <= 0) {
    return { ...empty, reasonKey: 'fail.no_ammo' };
  }
  if ((unit.smokeCooldown || 0) > 0) {
    return { ...empty, reasonKey: 'hq.cooldown', cooldownLeft: unit.smokeCooldown };
  }
  const apCost = GAME_CONSTANTS.SMOKE_AP_COST || 1;
  if (getUtilityAp(unit) < apCost) {
    return { ...empty, reasonKey: 'fail.no_ap' };
  }
  const dist = manhattanDist(unit.x, unit.y, tx, ty);
  if (dist < range.minRange || dist > range.maxRange) {
    return { ...empty, reasonKey: dist > range.maxRange ? 'fail.too_far' : 'fail.too_close' };
  }

  const radius = GAME_CONSTANTS.SMOKE_RADIUS || 1;
  const validTargets = getSmokeAffectedTiles(state, tx, ty, radius);
  if (validTargets.length === 0) {
    return { ...empty, reasonKey: 'hover.bldg_impassable' };
  }

  spendCombatAp(unit, apCost);
  unit.acted = true;
  unit.didActionThisTurn = true;
  unit.smokeCooldown = GAME_CONSTANTS.SMOKE_COOLDOWN || 2;
  if (typeof unit.smokeCharges === 'number') {
    unit.smokeCharges = Math.max(0, unit.smokeCharges - 1);
  }

  if (!Array.isArray(state.smokeTiles)) state.smokeTiles = [];
  const curTurn = state.turn || 1;
  const expiresTurn = curTurn + (GAME_CONSTANTS.SMOKE_DURATION_TURNS || 2);
  const deployed = [];

  for (let i = 0; i < validTargets.length; i++) {
    const { x: nx, y: ny } = validTargets[i];
    const existing = state.smokeTiles.find((s) => s && s.x === nx && s.y === ny && s.team === unit.team);
    if (existing) {
      existing.expiresTurn = Math.max(existing.expiresTurn || curTurn, expiresTurn);
    } else {
      state.smokeTiles.push({
        x: nx,
        y: ny,
        team: unit.team,
        createdTurn: curTurn,
        expiresTurn
      });
    }
    deployed.push({ x: nx, y: ny });
  }

  if (state.stats) {
    state.stats.smokeDeployed = (state.stats.smokeDeployed || 0) + 1;
  }

  const uType = getTypeDef(unit);
  addSummaryEvent(
    state,
    'summary.smoke_deployed',
    { unit: uType?.nameKey || unit.typeId, unitKey: uType?.nameKey || unit.typeId, x: tx, y: ty },
    unit.team
  );

  MapEngine.updateFog?.(state);
  UnitManager.syncUnitTacticalStatuses?.(state);

  const events = [
    {
      type: 'smoke',
      unitId: getUid(unit),
      fromX: unit.x,
      fromY: unit.y,
      x: tx,
      y: ty,
      radius,
      tiles: deployed
    }
  ];

  return { ok: true, reasonKey: null, tx, ty, radius, tiles: deployed, events };
}

/**
 * RC4.2 Single Source of Truth for final player/advisor attack admissibility (range, position,
 * LOS, EW jamming, ammo, battery, AP, and live target visibility).
 * Shared identically by player click handlers, AI advisor (`validateStaffAdvice`), `adviceGuard`,
 * and `sanitizeGuideStepOneClick` so the Advisor NEVER draws an arc that fails on click!
 * @param {object} state
 * @param {object} attacker
 * @param {number} tx
 * @param {number} ty
 * @param {{ rejectJammed?: boolean }} [opts]
 * @returns {{ valid: boolean, preview: object|null, reasonKey: string|null, reasonParams: object }}
 */
export function canExecutePlayerAttack(state, attacker, tx, ty, opts = {}) {
  if (!state || !attacker || !attacker.alive || !isInBounds(state, tx, ty)) {
    return { valid: false, preview: null, reasonKey: 'hud.ready', reasonParams: {} };
  }
  const preview = previewAttack(state, attacker, tx, ty, opts);
  if (!preview || !preview.valid) {
    return {
      valid: false,
      preview: preview || null,
      reasonKey: preview?.reasonKey || 'fail.no_los',
      reasonParams: preview?.reasonParams || {}
    };
  }
  if (opts.rejectJammed && preview.jammed) {
    return {
      valid: false,
      preview,
      reasonKey: 'fail.ew_jammed',
      reasonParams: {}
    };
  }
  const validTargets = getValidAttackTargets(state, attacker, opts) || [];
  const inValidList = validTargets.some((tg) => tg.x === tx && tg.y === ty);
  if (!inValidList) {
    return {
      valid: false,
      preview,
      reasonKey: 'fail.too_far',
      reasonParams: {}
    };
  }
  return { valid: true, preview, reasonKey: null, reasonParams: {} };
}

/**
 * Step 5: Pure deterministic Crossfire / Flanking calculator.
 *  - Multi-vector Crossfire (+25% dmg, +25% suppression): target was engaged this turn from another vector >= 60 deg
 *    OR is suppressed/under threat from a second allied squad in direct LoS & range at angle >= 60 deg.
 *  - Cover Flank / Rear (+20% dmg, +20% suppression): target is in directional cover / sandbags and attacker fires
 *    at >= 75 deg off target's front facing.
 */
export function computeCrossfireBonus(state, attacker, target, tx, ty) {
  if (!state || !attacker || !target || !attacker.alive || !target.alive) return null;
  const attType = getTypeDef(attacker);
  if (!attType || unitBypassesLos(attType)) return null;
  const vx = tx - attacker.x;
  const vy = ty - attacker.y;
  const vLen = Math.hypot(vx, vy);
  if (vLen < 0.01) return null;
  const nvx = vx / vLen;
  const nvy = vy / vLen;

  // Condition A1: Already fired upon this turn from another direction >= 60 deg (cos(60) = 0.5)
  const curTurn = state.turn || 1;
  if (Array.isArray(target.fireVectorsThisTurn)) {
    for (let i = 0; i < target.fireVectorsThisTurn.length; i++) {
      const fv = target.fireVectorsThisTurn[i];
      if (!fv || fv.turn !== curTurn) continue;
      const dot = nvx * fv.dx + nvy * fv.dy;
      if (dot <= 0.501) {
        const angleDeg = Math.round(Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI));
        return {
          bonusPct: 25,
          mult: 1.25,
          suppressBonus: 0.25,
          angleDeg,
          isFlankOnly: false,
          noteKey: 'combat.crossfire_bonus'
        };
      }
    }
  }

  // Condition A2: Target is suppressed/pinned and another ally has direct LoS & range at angle >= 60 deg
  const isPinnedOrThreatened = Boolean(
    target.suppressed || target.status === 'suppressed' || target.status === 'concussed'
  );
  if (isPinnedOrThreatened && Array.isArray(state.units)) {
    const attUid = getUid(attacker);
    for (let i = 0; i < state.units.length; i++) {
      const ally = state.units[i];
      if (!ally || !ally.alive || ally.critWounded || ally.team !== attacker.team || getUid(ally) === attUid) continue;
      const aDef = getTypeDef(ally);
      if (!aDef || aDef.damage <= 0 || unitBypassesLos(aDef)) continue;
      const dAlly = manhattanDist(ally.x, ally.y, tx, ty);
      if (dAlly < 1 || dAlly > (aDef.range || 3) + 1) continue;
      if (typeof MapEngine?.hasLos === 'function' && !MapEngine.hasLos(state, ally.x, ally.y, tx, ty)) continue;
      const ax = tx - ally.x;
      const ay = ty - ally.y;
      const aLen = Math.hypot(ax, ay);
      if (aLen < 0.01) continue;
      const dot = nvx * (ax / aLen) + nvy * (ay / aLen);
      if (dot <= 0.501) {
        const angleDeg = Math.round(Math.acos(Math.max(-1, Math.min(1, dot))) * (180 / Math.PI));
        return {
          bonusPct: 25,
          mult: 1.25,
          suppressBonus: 0.25,
          angleDeg,
          isFlankOnly: false,
          noteKey: 'combat.crossfire_bonus'
        };
      }
    }
  }

  // Condition B: Flanking a covered/sandbagged target >= 75 deg off its facing direction
  const tile = getTile(state, tx, ty);
  const inCover = Boolean(
    target.entrenched ||
    tile?.hasSandbags ||
    (tile && ['trench', 'barricade', 'ruins', 'building'].includes(tile.type))
  );
  if (inCover && Number.isFinite(target.facingYaw)) {
    // Target faces (cos(yaw), -sin(yaw)); incoming shot vector from target toward attacker is (-nvx, -nvy)
    const fx = Math.cos(target.facingYaw);
    const fy = -Math.sin(target.facingYaw);
    const dotFace = fx * (-nvx) + fy * (-nvy);
    // cos(75 deg) ~= 0.2588: if attacker is at flank or rear (dotFace <= 0.26)
    if (dotFace <= 0.26) {
      const angleDeg = Math.round(Math.acos(Math.max(-1, Math.min(1, dotFace))) * (180 / Math.PI));
      return {
        bonusPct: 20,
        mult: 1.20,
        suppressBonus: 0.20,
        angleDeg,
        isFlankOnly: true,
        noteKey: 'combat.flank_bonus'
      };
    }
  }

  return null;
}

/**
 * Pure deterministic check: Knife is STRICTLY restricted to severing adjacent fiber-optic cables / fiber-optic FPV links
 * (Chebyshev distance <= 1). Useless against infantry, vehicles, radio drones, and obstacles.
 */
export function canKnifeCutFiber(state, attacker, tx, ty) {
  if (!state || !attacker || !attacker.alive || attacker.critWounded || attacker.embarkedInId != null) {
    return { ok: false, reasonKey: 'weapon_hint.knife_fiber_only_short', target: null };
  }
  if (attacker.typeId !== 'ass' && attacker.typeId !== 'inf') {
    return { ok: false, reasonKey: 'weapon_hint.knife_fiber_only_short', target: null };
  }
  if (getUtilityAp(attacker) < 1) {
    return { ok: false, reasonKey: 'fail.no_ap', target: null };
  }
  if (!isInBounds(state, tx, ty)) {
    return { ok: false, reasonKey: 'weapon_hint.knife_fiber_only_short', target: null };
  }
  const cheb = Math.max(Math.abs(tx - attacker.x), Math.abs(ty - attacker.y));
  if (cheb > 1) {
    return { ok: false, reasonKey: 'weapon_hint.knife_fiber_only_short', target: null };
  }
  const target = getUnitAt(state, tx, ty);
  const targetDef = target ? getTypeDef(target) : null;
  const isEnemyFiberUnit = Boolean(
    target &&
    target.alive &&
    target.embarkedInId == null &&
    target.team !== attacker.team &&
    (target.typeId === 'fpv_fiber' || targetDef?.controlLink === 'fiber_optic')
  );
  if (isEnemyFiberUnit) {
    return { ok: true, reasonKey: null, target, kind: 'fpv_fiber' };
  }
  const tile = getTile(state, tx, ty);
  if (tile && tile.hasFiberCable && !target) {
    return { ok: true, reasonKey: null, target: null, kind: 'tile_fiber' };
  }
  return { ok: false, reasonKey: 'weapon_hint.knife_fiber_only_short', target: null };
}

export function scheduleMortarTelegraph(state, mortarUnit, tx, ty) {
  if (!state || !mortarUnit || !mortarUnit.alive || mortarUnit.typeId !== 'mor') {
    return { ok: false, reasonKey: 'hud.ready', telegraph: null };
  }
  const preview = previewAttack(state, mortarUnit, tx, ty);
  if (!preview.valid) {
    return {
      ok: false,
      canAttack: false,
      blockedReason: preview.blockedReason || null,
      reasonKey: preview.reasonKey,
      telegraph: null
    };
  }
  spendCombatAp(mortarUnit, GAME_CONSTANTS.ATTACK_AP_COST);
  mortarUnit.acted = true;
  mortarUnit.didActionThisTurn = true;
  if (mortarUnit.ammo !== null && mortarUnit.ammo !== undefined) {
    mortarUnit.ammo = Math.max(0, mortarUnit.ammo - 1);
  }
  if (!Array.isArray(state.pendingTelegraphs)) state.pendingTelegraphs = [];
  state.pendingTelegraphs = state.pendingTelegraphs.filter((tg) => tg && tg.sourceUid !== mortarUnit.uid);
  const curTurn = state.turn || 1;
  const radius = BAKHMUT_TACTICAL_V2.MORTAR_TELEGRAPH_RADIUS ?? 1;
  const impactTiles = [{ x: tx, y: ty, isCenter: true }];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx === 0 && dy === 0) continue;
      if (Math.abs(dx) + Math.abs(dy) > radius) continue;
      const nx = tx + dx;
      const ny = ty + dy;
      if (isInBounds(state, nx, ny)) {
        impactTiles.push({ x: nx, y: ny, isCenter: false });
      }
    }
  }
  const telegraph = {
    id: curTurn * 1000 + mortarUnit.uid,
    kind: 'mortar_salvo',
    team: mortarUnit.team,
    sourceUid: mortarUnit.uid,
    fromX: mortarUnit.x,
    fromY: mortarUnit.y,
    tx,
    ty,
    radius,
    impactTiles,
    scheduledTurn: curTurn,
    resolvesOnTurn: curTurn + 1
  };
  state.pendingTelegraphs.push(telegraph);
  addSummaryEvent(state, 'summary.mortar_telegraph_set', { x: tx, y: ty }, mortarUnit.team);
  UnitManager.syncUnitTacticalStatuses?.(state);
  return {
    ok: true,
    telegraph,
    events: [{ type: 'mortar_telegraph', sourceUid: mortarUnit.uid, fromX: mortarUnit.x, fromY: mortarUnit.y, x: tx, y: ty, radius }]
  };
}

export function resolvePendingTelegraphs(state, team = 'enemy') {
  if (!state || !Array.isArray(state.pendingTelegraphs) || state.pendingTelegraphs.length === 0) {
    return { resolvedCount: 0, cancelledCount: 0, totalDamage: 0, killedIds: [], suppressedIds: [], events: [] };
  }
  const curTurn = state.turn || 1;
  const remaining = [];
  const events = [];
  const killedIds = [];
  const suppressedIds = [];
  let resolvedCount = 0;
  let cancelledCount = 0;
  let totalDamage = 0;

  for (let i = 0; i < state.pendingTelegraphs.length; i++) {
    const tg = state.pendingTelegraphs[i];
    if (!tg) continue;
    if (tg.team !== team) {
      remaining.push(tg);
      continue;
    }
    const src = getUnitById(state, tg.sourceUid);
    const srcBroken = !src || !src.alive || src.critWounded || src.suppressed || src.status === 'suppressed' || src.status === 'concussed';
    if (srcBroken) {
      cancelledCount += 1;
      continue;
    }
    if (curTurn < (tg.resolvesOnTurn ?? (tg.scheduledTurn + 1))) {
      remaining.push(tg);
      continue;
    }
    resolvedCount += 1;
    const uType = getTypeDef(src) || getUnitType('mor');
    const warhead = WARHEADS[uType?.warhead || 'he_area'] || WARHEADS.he_area;
    events.push({
      type: 'projectile',
      attackerId: src.uid,
      warhead: 'he_area',
      animType: warhead.animType,
      spriteType: 'mor',
      fromX: src.x,
      fromY: src.y,
      toX: tg.tx,
      toY: tg.ty,
      team
    });
    const tiles = Array.isArray(tg.impactTiles) && tg.impactTiles.length > 0
      ? tg.impactTiles
      : [{ x: tg.tx, y: tg.ty, isCenter: true }];
    for (let ti = 0; ti < tiles.length; ti++) {
      const it = tiles[ti];
      if (!isInBounds(state, it.x, it.y)) continue;
      events.push({ type: 'explosion', x: it.x, y: it.y, scale: it.isCenter ? 1.2 : 0.85, warhead: 'he_area' });
      const victim = getUnitAt(state, it.x, it.y);
      if (!victim || !victim.alive || victim.team === team) continue;
      const vType = getTypeDef(victim);
      const vTile = getTile(state, it.x, it.y);
      const cov = vTile ? (TERRAIN[vTile.type]?.cover || 0) : 0;
      const rawBase = (uType?.damage || 38) * (it.isCenter ? 1.0 : (GAME_CONSTANTS.AOE_SPLASH_MULT || 0.5)) * (1 - cov * 0.45);
      const dmg = computeIndirectArmorDamageRange(uType, vType, rawBase, { isSplash: !it.isCenter }).expectedDamage;
      const hitRes = applyDamageToUnit(state, src, victim, dmg, warhead, it.isCenter ? 0.85 : 0.45, events, killedIds, suppressedIds);
      totalDamage += hitRes.amount;
    }
    addSummaryEvent(state, 'summary.mortar_telegraph_hit', { x: tg.tx, y: tg.ty }, team);
  }
  state.pendingTelegraphs = remaining;
  UnitManager.syncUnitTacticalStatuses?.(state);
  MapEngine.updateFog?.(state);
  checkVictory(state);
  return { resolvedCount, cancelledCount, totalDamage, killedIds, suppressedIds, events };
}

export const CombatSystem = Object.freeze({
  unitBypassesLos,
  isTargetJammedByEw,
  isTileInEnemyEwDome,
  hasCbSignatureAt,
  getEffectiveAttackRange,
  computeIndirectArmorDamageRange,
  computeCrossfireBonus,
  previewAttack,
  canExecutePlayerAttack,
  canKnifeCutFiber,
  canRpgBreachTile,
  resolveRpgWallBreach,
  getValidAttackTargets, hasAnyAvailableAction, isEnemyKnownToTeam,
  getPriorityTarget,
  resolveAttack,
  getSmokeRange,
  isSmokeTileBlocked,
  getSmokeAffectedTiles,
  canUseSmoke,
  executeSmoke,
  getFlareRange,
  canUseFlare,
  getFlareAffectedTiles,
  executeFlare,
  executeRecon,
  activateEw,
  getTeamHqUnit,
  canCaptureHq,
  hasAirDefenseCover,
  hasHqAirDefenseCover,
  hasLiveSpotterForZone,
  isHqCommsOnline,
  computeVehicleHitArc,
  isTileSpottedForTeam,
  scheduleMortarTelegraph,
  resolvePendingTelegraphs,
  syncArmorFireLanes: UnitManager.syncArmorFireLanes,
  getHqResupplyTargets,
  isUnitJammedByEnemyEw,
  canUseHqSupport,
  executeHqSupport,
  getUnitRelationships,
  hasCombatCapableForces,
  getScenarioMaxTurns,
  evaluateBattleOutcome,
  getVictoryProgress,
  checkVictory
});

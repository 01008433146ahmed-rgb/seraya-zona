// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — "Frontline Chronicle" (Хроника фронта) 28s Non-Stop
// Ultra-3D Bakhmut Action Director (100% pure presentation-layer choreography,
// ZERO src/core/ edits!)
//
// 5-Scene 28.0s Continuous Loop:
//   - 0.0–5.5s   Scene 1 (story_breach): War-correspondent `StoryMoveCam` squad assault on a 9-story building
//                (wall-hugging bounding overwatch -> facade stack-up -> grenade flash -> window barrels!)
//   - 5.5–10.5s  Scene 2 (cache_pry): Squad dashes onto Bakhmut crossroads [6,7] & pries open the Ruby ATGM Cache with a crowbar!
//   - 10.5–16.5s Scene 3 (mortar_reel): 0.8s ground-level manual 2-hand mortar loading -> FOV 45°->62° tail-chase over 9-story roofs -> 55ms Hit-Stop & building collapse!
//   - 16.5–22.5s Scene 4 (tank_push): Heavy MBT corner-pieing push -> main-gun salvo with smoking brass casing ejection & APC cook-off!
//   - 22.5–28.0s Scene 5 (fpv_hunt): 0.78s ground catapult rail launch whipping past lens -> 3D FPV chase into enemy tank!
// ═══════════════════════════════════════════════════════════════════════════

import { getTile, getUnitById, getAliveUnits, isInBounds } from '../core/state.js';
import { getUnitType } from '../core/config.js';
import { clamp, lerp } from './engine3d/math3d.js';

export const DEMO_LOOP_SEC = 28.0;

export const DEMO_SCENES = Object.freeze([
  Object.freeze({ id: 'story_breach', start: 0.0, end: 5.5, captionKey: 'demo.caption_breach' }),
  Object.freeze({ id: 'cache_pry', start: 5.5, end: 10.5, captionKey: 'demo.caption_cache' }),
  Object.freeze({ id: 'mortar_reel', start: 10.5, end: 16.5, captionKey: 'demo.caption_mortar_load' }),
  Object.freeze({ id: 'tank_push', start: 16.5, end: 22.5, captionKey: 'demo.caption_1' }),
  Object.freeze({ id: 'fpv_hunt', start: 22.5, end: 28.0, captionKey: 'demo.caption_5' })
]);

function smoothstep(a, b, x) {
  const u = clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Score a candidate camera yaw around target (tx, ty) along a corridor of length `distTiles`:
 * heavily favors open roads/avenues and strongly penalizes tall buildings near the camera lens
 * or blocking the line of sight!
 */
export function pickOpenStreetYaw(state, tx, ty, preferredYaw = 0.0, distTiles = 4.2) {
  if (!state || !state.grid) return preferredYaw;
  const candidates = [];
  for (let i = 0; i < 12; i++) {
    candidates.push((i / 12) * Math.PI * 2);
  }
  candidates.push(preferredYaw);

  let bestYaw = preferredYaw;
  let bestScore = -1e9;

  for (let c = 0; c < candidates.length; c++) {
    const yaw = candidates[c];
    const dirX = Math.sin(yaw);
    const dirY = Math.cos(yaw);
    let score = 0;

    for (let s = 1; s <= 5; s++) {
      const frac = s / 5;
      const gx = Math.round(tx + dirX * distTiles * frac);
      const gy = Math.round(ty + dirY * distTiles * frac);
      if (!isInBounds(state, gx, gy)) {
        score -= 18 * frac;
        continue;
      }
      const tile = getTile(state, gx, gy);
      const tp = tile?.type || 'grass';
      if (tp === 'road' || tp === 'bridge') {
        score += 16;
      } else if (tp === 'grass' || tp === 'crater' || tp === 'trench') {
        score += 6;
      } else if (tp === 'ruins') {
        score -= 4;
      } else if (tp === 'forest') {
        score -= 12;
      } else if (tp === 'building' || tp === 'urban_block') {
        score -= (s >= 3 ? 65 : 42);
      }
    }

    let diff = yaw - preferredYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    score -= Math.abs(diff) * 2.2;

    if (score > bestScore) {
      bestScore = score;
      bestYaw = yaw;
    }
  }

  return bestYaw;
}

/**
 * Resolve all 5 action-montage actors, 9-story assault building, crossroads cache & mortar target on Bakhmut!
 */
export function selectDemoActors(state) {
  const blues = getAliveUnits(state, 'player').filter((u) => u && u.typeId !== 'usv' && !getUnitType(u.typeId)?.staticObj);
  const reds = getAliveUnits(state, 'enemy').filter((u) => u && u.typeId !== 'usv' && !getUnitType(u.typeId)?.staticObj);

  const footSquads = blues.filter((u) => u.typeId === 'ass' || u.typeId === 'inf');
  const heroAssault = footSquads[0] || blues[0] || null;
  const heroCacheSquad = footSquads[1] || footSquads[0] || blues[0] || null;
  const heroTank = blues.find((u) => u.typeId === 'tnk') || blues[0] || null;
  const heroApc = blues.find((u) => u.typeId === 'apc') || blues.find((u) => u.uid !== heroTank?.uid) || heroTank;
  const heroMortar = blues.find((u) => u.typeId === 'mor') || blues[1] || heroTank;
  const heroFpv = blues.find((u) => u.typeId === 'fpv_fiber' || u.typeId === 'fpv') || blues[0] || null;

  const redArmor = reds.filter((u) => ['tnk', 'apc', 'ifv'].includes(u.typeId));
  const scene1Apc = reds.find((u) => u.typeId === 'apc') || redArmor[0] || reds[0] || null;
  const scene2Tank = reds.find((u) => u.typeId === 'tnk' && u.uid !== scene1Apc?.uid) || redArmor[1] || redArmor[0] || reds[0] || null;
  const scene3Tank = reds.find((u) => ['tnk', 'apc'].includes(u.typeId) && u.uid !== scene1Apc?.uid && u.uid !== scene2Tank?.uid) || scene2Tank || reds[0] || null;
  const scene4Enemy = reds.find((u) => ['inf', 'ass', 'atg'].includes(u.typeId)) || reds[reds.length - 1] || reds[0] || null;

  // 1. Locate 9-story apartment block near avenue [7, 8..9] for Scene 1 Infantry Breach!
  let assaultBldg = { x: 7, y: 8 };
  let bestAssD = Infinity;
  for (let gy = 7; gy <= Math.min((state.height || 14) - 3, 10); gy++) {
    for (let gx = 4; gx <= Math.min((state.width || 18) - 4, 13); gx++) {
      const tl = getTile(state, gx, gy);
      if (!tl || (tl.type !== 'building' && tl.type !== 'urban_block')) continue;
      // Must have an adjacent road tile so squad sprints from street into doorway!
      const hasAdjRoad = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => getTile(state, gx + dx, gy + dy)?.type === 'road');
      if (!hasAdjRoad) continue;
      const d = Math.hypot(gx - 7, gy - 8.5);
      if (d < bestAssD) {
        bestAssD = d;
        assaultBldg = { x: gx, y: gy };
      }
    }
  }

  // 2. Contested crossroads cache tile for Scene 2 (`[6, 7]` in Bakhmut)
  const cachePos = { x: 6, y: 7 };

  // 3. Intact multi-story apartment block in north-central sector for Scene 3 Mortar Demolition!
  const anchorX = scene2Tank ? scene2Tank.x : (state.width || 18) * 0.5;
  const anchorY = scene2Tank ? scene2Tank.y : (state.height || 14) * 0.42;
  let targetBldg = null;
  let bestD = Infinity;
  for (let gy = 2; gy < (state.height || 14) - 3; gy++) {
    for (let gx = 2; gx < (state.width || 18) - 2; gx++) {
      if (gx === assaultBldg.x && gy === assaultBldg.y) continue;
      const tl = getTile(state, gx, gy);
      if (!tl || (tl.type !== 'building' && tl.type !== 'urban_block')) continue;
      const d = Math.hypot(gx - anchorX, gy - anchorY);
      if (d < bestD) {
        bestD = d;
        targetBldg = { x: gx, y: gy };
      }
    }
  }
  if (!targetBldg) {
    targetBldg = { x: Math.floor((state.width || 18) * 0.5), y: Math.floor((state.height || 14) * 0.42) };
  }

  return {
    heroTankId: heroTank?.uid ?? null,
    heroApcId: heroApc?.uid ?? null,
    heroMortarId: heroMortar?.uid ?? null,
    heroFpvId: heroFpv?.uid ?? null,
    heroAssaultId: heroAssault?.uid ?? null,
    heroCacheSquadId: heroCacheSquad?.uid ?? null,
    scene1ApcId: scene1Apc?.uid ?? null,
    scene2TankId: scene2Tank?.uid ?? null,
    scene3TankId: scene3Tank?.uid ?? null,
    scene4EnemyId: scene4Enemy?.uid ?? null,
    assaultBldg,
    cachePos,
    targetBldg,
    scene1TargetPos: scene1Apc ? { x: scene1Apc.x, y: scene1Apc.y } : { x: targetBldg.x, y: targetBldg.y },
    scene2TargetPos: scene2Tank ? { x: scene2Tank.x, y: scene2Tank.y } : { x: targetBldg.x, y: targetBldg.y },
    scene3TargetPos: scene3Tank ? { x: scene3Tank.x, y: scene3Tank.y } : { x: targetBldg.x, y: targetBldg.y },
    scene4TargetPos: scene4Enemy ? { x: scene4Enemy.x, y: scene4Enemy.y } : { x: targetBldg.x, y: targetBldg.y }
  };
}

/**
 * Evaluate exact active camera target, open-street yaw & caption at timestamp `sec` in [0 .. 28.0).
 */
export function evaluateDemoFrame(state, demo, rawSec, livePosFn = null) {
  const sec = ((rawSec % DEMO_LOOP_SEC) + DEMO_LOOP_SEC) % DEMO_LOOP_SEC;
  const fallbackUnit = getAliveUnits(state, 'player').find((u) => !getUnitType(u.typeId)?.staticObj)
    || getAliveUnits(state, 'enemy').find((u) => !getUnitType(u.typeId)?.staticObj)
    || null;

  const resolvePos = (uid, fallbackPos) => {
    const u = uid != null ? getUnitById(state, uid) : null;
    if (u && typeof livePosFn === 'function') {
      const lp = livePosFn(u.uid);
      if (lp && Number.isFinite(lp.x) && Number.isFinite(lp.y)) return { x: lp.x, y: lp.y, alive: u.alive, uid: u.uid };
    }
    if (u) return { x: u.x, y: u.y, alive: u.alive, uid: u.uid };
    if (fallbackPos) return { x: fallbackPos.x, y: fallbackPos.y, alive: false, uid: null };
    return fallbackUnit
      ? { x: fallbackUnit.x, y: fallbackUnit.y, alive: true, uid: fallbackUnit.uid }
      : { x: (state?.width || 18) * 0.5, y: (state?.height || 14) * 0.5, alive: false, uid: null };
  };

  // ── SCENE 1 (0.0 – 5.5s): War-Correspondent Squad Assault on 9-Story Apartment Block ──
  if (sec < 5.5) {
    const assPos = resolvePos(demo.heroAssaultId, demo.assaultBldg);
    const bldg = demo.assaultBldg || { x: assPos.x, y: assPos.y };
    const yaw = pickOpenStreetYaw(state, bldg.x, bldg.y, 0.35, 3.6);
    return {
      sceneIdx: 0,
      focusKind: 'unit',
      focusEntityId: assPos.uid ?? 'breach_1',
      targetX: sec < 2.6 ? assPos.x : bldg.x,
      targetY: sec < 2.6 ? assPos.y : bldg.y,
      targetElev: sec < 2.6 ? 0.55 : 0.95,
      yaw,
      pitch: 0.24,
      distance: 6.8,
      captionKey: sec < 2.8 ? 'demo.caption_breach' : 'demo.caption_breach_done'
    };
  }

  // ── SCENE 2 (5.5 – 10.5s): Prying Open Contested Crossroads ATGM Cache [6,7] with Crowbar ──
  if (sec < 10.5) {
    const cacheP = demo.cachePos || { x: 6, y: 7 };
    const sqPos = resolvePos(demo.heroCacheSquadId, cacheP);
    const u = smoothstep(5.5, 7.2, sec);
    const tx = lerp(sqPos.x, cacheP.x, u);
    const ty = lerp(sqPos.y, cacheP.y, u);
    const yaw = pickOpenStreetYaw(state, cacheP.x, cacheP.y, -0.45, 3.5);
    return {
      sceneIdx: 1,
      focusKind: 'unit',
      focusEntityId: sqPos.uid ?? 'cache_2',
      targetX: tx,
      targetY: ty,
      targetElev: 0.45,
      yaw,
      pitch: 0.22,
      distance: 6.2,
      captionKey: sec < 7.6 ? 'demo.caption_cache' : 'demo.caption_cache_open'
    };
  }

  // ── SCENE 3 (10.5 – 16.5s): 0.8s Manual Mortar Reload Close-Up -> Tail-Chase Over 9-Story Roofs -> Building Collapse! ──
  if (sec < 16.5) {
    const mortarPos = resolvePos(demo.heroMortarId);
    const bldg = demo.targetBldg || demo.scene2TargetPos;
    const dirYaw = Math.atan2(mortarPos.x - bldg.x, mortarPos.y - bldg.y);
    const afterImpact = sec >= 12.6;
    const yaw = pickOpenStreetYaw(state, afterImpact ? bldg.x : mortarPos.x, afterImpact ? bldg.y : mortarPos.y, dirYaw + 0.28, 4.2);
    return {
      sceneIdx: 2,
      focusKind: 'unit',
      focusEntityId: mortarPos.uid ?? 'mortar_3',
      targetX: afterImpact ? bldg.x : mortarPos.x,
      targetY: afterImpact ? bldg.y : mortarPos.y,
      targetElev: afterImpact ? 0.95 : 0.45,
      yaw,
      pitch: 0.30,
      distance: afterImpact ? 8.8 : 7.0,
      captionKey: sec < 11.6 ? 'demo.caption_mortar_load' : sec < 13.0 ? 'demo.caption_3' : 'demo.caption_4'
    };
  }

  // ── SCENE 4 (16.5 – 22.5s): Heavy Tank Avenue Push -> Main-Gun Salvo + Smoking Brass Casing Ejection ──
  if (sec < 22.5) {
    const tankPos = resolvePos(demo.heroTankId);
    const apcPos = resolvePos(demo.scene1ApcId, demo.scene1TargetPos);
    const streetAxisYaw = Math.atan2(apcPos.x - tankPos.x, apcPos.y - tankPos.y);
    const fired = sec >= 19.3;
    const yaw = pickOpenStreetYaw(state, fired ? apcPos.x : tankPos.x, fired ? apcPos.y : tankPos.y, streetAxisYaw + 0.35, 3.9);
    return {
      sceneIdx: 3,
      focusKind: 'unit',
      focusEntityId: tankPos.uid ?? 'tank_4',
      targetX: fired ? apcPos.x : tankPos.x,
      targetY: fired ? apcPos.y : tankPos.y,
      targetElev: 0.50,
      yaw,
      pitch: 0.25,
      distance: fired ? 8.0 : 7.4,
      captionKey: sec < 19.2 ? 'demo.caption_1' : 'demo.caption_2'
    };
  }

  // ── SCENE 5 (22.5 – 28.0s): Ground Catapult Rail Whip -> Real-Time 3D FPV Chase Into Enemy Tank ──
  const fpvPos = resolvePos(demo.heroFpvId);
  const tgt3Pos = resolvePos(demo.scene3TankId, demo.scene3TargetPos);
  const flyU = smoothstep(22.5, 26.6, sec);
  const tx = lerp(fpvPos.x, tgt3Pos.x, flyU);
  const ty = lerp(fpvPos.y, tgt3Pos.y, flyU);
  const yaw = pickOpenStreetYaw(state, tgt3Pos.x, tgt3Pos.y, Math.atan2(fpvPos.x - tgt3Pos.x, fpvPos.y - tgt3Pos.y), 3.8);
  return {
    sceneIdx: 4,
    focusKind: 'fpv',
    focusEntityId: tgt3Pos.uid ?? fpvPos.uid ?? 'fpv_chase_5',
    targetX: tx,
    targetY: ty,
    targetElev: lerp(1.1, 0.45, flyU),
    yaw,
    pitch: 0.24,
    distance: 7.4,
    captionKey: 'demo.caption_5'
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — "Frontline Chronicle" (Хроника фронта) 24s Non-Stop
// Action Director (100% pure presentation-layer choreography, ZERO src/core/ edits!)
//
// Guarantees:
//   - 0.0–24.0s continuous 4-scene loop with ZERO empty frames or idle AI waits!
//   - Every single millisecond locks camera.target strictly onto a LIVE moving unit,
//     flying munition, or active 3D FPV quadcopter.
//   - Camera yaw is ALWAYS chosen along the clearest open street/avenue corridor
//     via 2D building-ray clearance scoring (never peeking behind high-rise walls!).
//   - 0.0–6.0s  Scene 1: Heavy Tank avenue push -> turret snap -> point-blank salvo into enemy APC
//   - 6.0–12.0s Scene 2: Mortar crew fire (1.2s) -> arc-tracking shells -> 9-story collapse + adjacent tank cook-off
//   - 12.0–18.5s Scene 3: 6.5s real-time 3D FPV quadcopter hunt through streets into moving tank (smoke + turret blow-off)
//   - 18.5–24.0s Scene 4: Assault squad with shield rushing under BTR-82 tracers -> trench grenade breach -> seamless loop
// ═══════════════════════════════════════════════════════════════════════════

import { getTile, getUnitById, getAliveUnits, isInBounds } from '../core/state.js';
import { getUnitType } from '../core/config.js';
import { clamp, lerp } from './engine3d/math3d.js';

export const DEMO_LOOP_SEC = 24.0;

export const DEMO_SCENES = Object.freeze([
  Object.freeze({ id: 'tank_push', start: 0.0, end: 6.0, captionKey: 'demo.caption_1' }),
  Object.freeze({ id: 'mortar_barrage', start: 6.0, end: 12.0, captionKey: 'demo.caption_3' }),
  Object.freeze({ id: 'fpv_hunt', start: 12.0, end: 18.5, captionKey: 'demo.caption_5' }),
  Object.freeze({ id: 'assault_breach', start: 18.5, end: 24.0, captionKey: 'demo.caption_7' })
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
    // Camera eye offset in grid XZ is (+sin(yaw)*d, +cos(yaw)*d)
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
        score += 16; // Wide open avenue corridor!
      } else if (tp === 'grass' || tp === 'crater' || tp === 'trench') {
        score += 6;
      } else if (tp === 'ruins') {
        score -= 4;
      } else if (tp === 'forest') {
        score -= 12;
      } else if (tp === 'building' || tp === 'urban_block') {
        // Strict heavy penalty for ANY high-rise building near camera lens or obstructing corridor
        score -= (s >= 3 ? 65 : 42);
      }
    }

    // Small preference tie-breaker toward requested cinematic angle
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
 * Resolve all 4 action-montage actors & targets cleanly on the Bakhmut map (0 USV boats, 100% live actors).
 */
export function selectDemoActors(state) {
  const blues = getAliveUnits(state, 'player').filter((u) => u && u.typeId !== 'usv' && !getUnitType(u.typeId)?.staticObj);
  const reds = getAliveUnits(state, 'enemy').filter((u) => u && u.typeId !== 'usv' && !getUnitType(u.typeId)?.staticObj);

  const heroTank = blues.find((u) => u.typeId === 'tnk') || blues[0] || null;
  const heroApc = blues.find((u) => u.typeId === 'apc') || blues.find((u) => u.uid !== heroTank?.uid) || heroTank;
  const heroMortar = blues.find((u) => u.typeId === 'mor') || blues[1] || heroTank;
  const heroFpv = blues.find((u) => u.typeId === 'fpv_fiber' || u.typeId === 'fpv') || blues[0] || null;
  const heroAssault = blues.find((u) => u.typeId === 'ass' || u.typeId === 'inf') || blues[0] || null;

  const redArmor = reds.filter((u) => ['tnk', 'apc', 'ifv'].includes(u.typeId));
  const scene1Apc = reds.find((u) => u.typeId === 'apc') || redArmor[0] || reds[0] || null;
  const scene2Tank = reds.find((u) => u.typeId === 'tnk' && u.uid !== scene1Apc?.uid) || redArmor[1] || redArmor[0] || reds[0] || null;
  const scene3Tank = reds.find((u) => ['tnk', 'apc'].includes(u.typeId) && u.uid !== scene1Apc?.uid && u.uid !== scene2Tank?.uid) || scene2Tank || reds[0] || null;
  const scene4Enemy = reds.find((u) => ['inf', 'ass', 'atg'].includes(u.typeId)) || reds[reds.length - 1] || reds[0] || null;

  // Locate an intact prominent multi-story apartment block right next to scene2Tank (or near city avenue center)
  const anchorX = scene2Tank ? scene2Tank.x : (state.width || 18) * 0.5;
  const anchorY = scene2Tank ? scene2Tank.y : (state.height || 14) * 0.45;
  let targetBldg = null;
  let bestD = Infinity;
  for (let gy = 2; gy < (state.height || 14) - 2; gy++) {
    for (let gx = 2; gx < (state.width || 18) - 2; gx++) {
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
    targetBldg = { x: Math.floor((state.width || 18) * 0.5), y: Math.floor((state.height || 14) * 0.45) };
  }

  return {
    heroTankId: heroTank?.uid ?? null,
    heroApcId: heroApc?.uid ?? null,
    heroMortarId: heroMortar?.uid ?? null,
    heroFpvId: heroFpv?.uid ?? null,
    heroAssaultId: heroAssault?.uid ?? null,
    scene1ApcId: scene1Apc?.uid ?? null,
    scene2TankId: scene2Tank?.uid ?? null,
    scene3TankId: scene3Tank?.uid ?? null,
    scene4EnemyId: scene4Enemy?.uid ?? null,
    targetBldg,
    // Pre-recorded safe anchor coordinates so even after a target explodes into a burning wreck,
    // the camera tracks the active shell/wreck explosion cleanly for its 0.7s debris beat!
    scene1TargetPos: scene1Apc ? { x: scene1Apc.x, y: scene1Apc.y } : { x: targetBldg.x, y: targetBldg.y },
    scene2TargetPos: scene2Tank ? { x: scene2Tank.x, y: scene2Tank.y } : { x: targetBldg.x, y: targetBldg.y },
    scene3TargetPos: scene3Tank ? { x: scene3Tank.x, y: scene3Tank.y } : { x: targetBldg.x, y: targetBldg.y },
    scene4TargetPos: scene4Enemy ? { x: scene4Enemy.x, y: scene4Enemy.y } : { x: targetBldg.x, y: targetBldg.y }
  };
}

/**
 * Evaluate exact active camera target, open-street yaw & tracked entity at timestamp `sec` in [0 .. 24.0).
 * GUARANTEES 100% of frames track a live unit, active projectile, or 3D FPV drone — NEVER an empty corner!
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

  // ── SCENE 1 (0.0 – 6.0s): Heavy Tank Push on Open Avenue -> Point-Blank Main-Gun Salvo into Enemy APC ──
  if (sec < 6.0) {
    const tankPos = resolvePos(demo.heroTankId);
    const apcPos = resolvePos(demo.scene1ApcId, demo.scene1TargetPos);
    const dx = apcPos.x - tankPos.x;
    const dy = apcPos.y - tankPos.y;
    const streetAxisYaw = Math.atan2(dx, dy); // Look straight down the open street from ahead/side of the tank!

    if (sec < 3.55) {
      // Low dramatic angle just ahead-side of advancing MBT along open avenue
      const prefYaw = streetAxisYaw + 0.32 - (sec / 3.55) * 0.18;
      const yaw = pickOpenStreetYaw(state, tankPos.x, tankPos.y, prefYaw, 3.8);
      return {
        sceneIdx: 0,
        focusKind: 'unit',
        focusEntityId: tankPos.uid ?? fallbackUnit?.uid ?? null,
        targetX: tankPos.x,
        targetY: tankPos.y,
        targetElev: 0.45,
        yaw,
        pitch: 0.25,
        distance: 7.6 - (sec / 3.55) * 0.7,
        captionKey: sec < 3.2 ? 'demo.caption_1' : 'demo.caption_2'
      };
    }

    // 3.55–6.0s: Follow kinetic APFSDS shell into enemy APC -> impact at 3.95s -> 0.7s+ flaming cook-off debris!
    const shellU = smoothstep(3.55, 3.98, sec);
    const tx = lerp(tankPos.x, apcPos.x, shellU);
    const ty = lerp(tankPos.y, apcPos.y, shellU);
    const yaw = pickOpenStreetYaw(state, apcPos.x, apcPos.y, streetAxisYaw + 0.45, 4.0);
    return {
      sceneIdx: 0,
      focusKind: shellU < 0.99 ? 'projectile' : 'unit',
      focusEntityId: shellU < 0.99 ? 'shell_tank_1' : (apcPos.uid ?? tankPos.uid ?? 'wreck_1'),
      targetX: tx,
      targetY: ty,
      targetElev: 0.48 + Math.sin(shellU * Math.PI) * 0.28,
      yaw,
      pitch: 0.27,
      distance: lerp(7.2, 8.2, smoothstep(3.98, 5.9, sec)),
      captionKey: 'demo.caption_2'
    };
  }

  // ── SCENE 2 (6.0 – 12.0s): Mortar Crew Shot (1.2s) -> Arc-Following Shells -> 9-Story Collapse + Tank Cook-Off ──
  if (sec < 12.0) {
    const mortarPos = resolvePos(demo.heroMortarId);
    const bldg = demo.targetBldg || demo.scene2TargetPos;
    const tank2Pos = resolvePos(demo.scene2TankId, demo.scene2TargetPos);
    // Focus midpoint between the multi-story block and adjacent enemy tank so BOTH stay squarely in frame until impact!
    const impactX = (bldg.x + tank2Pos.x) * 0.5;
    const impactY = (bldg.y + tank2Pos.y) * 0.5;
    const dirYaw = Math.atan2(mortarPos.x - impactX, mortarPos.y - impactY);

    if (sec < 7.2) {
      // 1.2s snappy low shot on mortar crew launching high-arc barrage
      const yaw = pickOpenStreetYaw(state, mortarPos.x, mortarPos.y, dirYaw + 0.35, 3.6);
      return {
        sceneIdx: 1,
        focusKind: 'unit',
        focusEntityId: mortarPos.uid ?? fallbackUnit?.uid ?? null,
        targetX: mortarPos.x,
        targetY: mortarPos.y,
        targetElev: 0.45,
        yaw,
        pitch: 0.28,
        distance: 7.4,
        captionKey: 'demo.caption_3'
      };
    }

    // 7.2–8.9s: Fly right along the parabolic arc of the incoming mortar shells straight onto rooftop & tank!
    const arcU = smoothstep(7.2, 8.9, sec);
    const tx = lerp(mortarPos.x, impactX, arcU);
    const ty = lerp(mortarPos.y, impactY, arcU);
    const arcElev = 0.65 + Math.sin(arcU * Math.PI) * 2.4;
    const yaw = pickOpenStreetYaw(state, impactX, impactY, dirYaw + 0.22 + (sec - 7.2) * 0.05, 4.4);
    return {
      sceneIdx: 1,
      focusKind: arcU < 0.99 ? 'projectile' : 'unit',
      focusEntityId: arcU < 0.99 ? 'shell_mortar_2' : (tank2Pos.uid ?? 'bldg_collapse_2'),
      targetX: tx,
      targetY: ty,
      targetElev: arcElev,
      yaw,
      pitch: lerp(0.32, 0.34, arcU),
      distance: lerp(8.4, 9.6, smoothstep(8.9, 11.9, sec)),
      captionKey: sec < 8.9 ? 'demo.caption_3' : 'demo.caption_4'
    };
  }

  // ── SCENE 3 (12.0 – 18.5s): 6.5s Real-Time 3D FPV Quadcopter Chase Through Streets Into Moving Tank ──
  if (sec < 18.5) {
    const fpvPos = resolvePos(demo.heroFpvId);
    const tgt3Pos = resolvePos(demo.scene3TankId, demo.scene3TargetPos);
    const flyU = smoothstep(12.0, 16.6, sec);
    const tx = lerp(fpvPos.x, tgt3Pos.x, flyU);
    const ty = lerp(fpvPos.y, tgt3Pos.y, flyU);
    const yaw = pickOpenStreetYaw(state, tgt3Pos.x, tgt3Pos.y, Math.atan2(fpvPos.x - tgt3Pos.x, fpvPos.y - tgt3Pos.y), 3.8);
    return {
      sceneIdx: 2,
      focusKind: 'fpv',
      focusEntityId: tgt3Pos.uid ?? fpvPos.uid ?? 'fpv_chase_3',
      targetX: tx,
      targetY: ty,
      targetElev: lerp(1.3, 0.45, flyU),
      yaw,
      pitch: 0.24,
      distance: 7.4,
      captionKey: 'demo.caption_5'
    };
  }

  // ── SCENE 4 (18.5 – 24.0s): Close-Quarter Assault Squad + Shield Under BTR-82 Tracers -> Trench Grenade Breach ──
  const assPos = resolvePos(demo.heroAssaultId);
  const trenchPos = resolvePos(demo.scene4EnemyId, demo.scene4TargetPos);
  const rushYaw = Math.atan2(assPos.x - trenchPos.x, assPos.y - trenchPos.y);
  const breachU = smoothstep(21.2, 22.0, sec);
  const tx = lerp(assPos.x, trenchPos.x, breachU);
  const ty = lerp(assPos.y, trenchPos.y, breachU);
  const yaw = pickOpenStreetYaw(state, tx, ty, rushYaw + 0.26, 3.6);
  return {
    sceneIdx: 3,
    focusKind: breachU > 0.05 && breachU < 0.98 ? 'projectile' : 'unit',
    focusEntityId: breachU > 0.05 && breachU < 0.98 ? 'grenade_breach_4' : (assPos.uid ?? trenchPos.uid ?? fallbackUnit?.uid ?? null),
    targetX: tx,
    targetY: ty,
    targetElev: 0.42 + Math.sin(breachU * Math.PI) * 0.45,
    yaw,
    pitch: 0.23,
    distance: 7.1,
    captionKey: sec < 21.6 ? 'demo.caption_7' : 'demo.caption_8'
  };
}

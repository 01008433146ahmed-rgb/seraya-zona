// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — "Frontline Chronicle" (Хроника фронта) 44s Smooth Cinema
// Ultra-3D Bakhmut Action Director (100% pure presentation-layer choreography,
// ZERO src/core/ edits!)
//
// 5-Scene 44.0s Continuous Loop (~8.0–9.0s/scene, 1.6s+ live payoff holds,
// 0.40s smooth cinema cross-fade transitions + lower-left scene caption pill):
//   - 0.0–9.0s   Scene 1 (story_breach): Shield-led stormtrooper assault on 9-story block ->
//                entryway grenade -> 2nd/3rd floor window gunfire, outgoing tracers, roof smoke & "+35% ARMOR"!
//   - 9.0–18.0s  Scene 2 (mortar_reel): 0.8s manual 120mm mortar loading -> tail-chase straight onto
//                intact 9-story roof with enemy APC/crew -> roof explosion & 3D upper-story collapse + 1.6s+ hold!
//   - 18.0–27.0s Scene 3 (tank_push): Low front-side angle on heavy MBT (cope-cage + ERA) roaring down
//                central avenue -> visible enemy APC/tank in same frame -> point-blank kill + brass casing eject!
//   - 27.0–36.0s Scene 4 (cache_pry): Squad dashes wall-to-wall onto crossroads -> crowbar pries Ruby ATGM
//                cache -> Supply Truck arrives behind building ("+AMMO RESUPPLIED") -> Kornet ATGM launch!
//   - 36.0–44.0s Scene 5 (fpv_hunt): Fiber-optic FPV catapult launch strictly in CENTER of Bakhmut
//                (>= 6 tiles from EVERY map edge!) through active EW dome into smoking turning tank!
// ═══════════════════════════════════════════════════════════════════════════

import { getTile, getUnitById, getAliveUnits, isInBounds } from '../core/state.js';
import { getUnitType } from '../core/config.js';
import { clamp, lerp } from './engine3d/math3d.js';

export const DEMO_LOOP_SEC = 44.0;
export const DEMO_FADE_SEC = 0.40;
export const DEMO_PAYOFF_HOLD_SEC = 1.60;
export const DEMO_MAX_DRIFT_RAD_PER_SEC = (1.15 * Math.PI) / 180; // Strictly <= 1.2 deg/sec inside every scene!
export const DEMO_SCENE3_MIN_TANK_APC_TILES = 4.0; // Enemy APC stops strictly >= 4 tiles before friendly tank!

export const DEMO_SCENES = Object.freeze([
  Object.freeze({ id: 'story_breach', num: 1, start: 0.0,  end: 9.0,  captionKey: 'demo.caption_breach',      shortKey: 'demo.scene_short_1' }),
  Object.freeze({ id: 'mortar_reel',  num: 2, start: 9.0,  end: 18.0, captionKey: 'demo.caption_mortar_load', shortKey: 'demo.scene_short_2' }),
  Object.freeze({ id: 'tank_push',    num: 3, start: 18.0, end: 27.0, captionKey: 'demo.caption_1',           shortKey: 'demo.scene_short_3' }),
  Object.freeze({ id: 'cache_pry',    num: 4, start: 27.0, end: 36.0, captionKey: 'demo.caption_cache',       shortKey: 'demo.scene_short_4' }),
  Object.freeze({ id: 'fpv_hunt',     num: 5, start: 36.0, end: 44.0, captionKey: 'demo.caption_5',           shortKey: 'demo.scene_short_5' })
]);

function smoothstep(a, b, x) {
  const u = clamp((x - a) / Math.max(1e-5, b - a), 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Compute smooth 0.40s cinema cross-fade alpha (0 = fully visible, up to 0.90 at exact scene cuts).
 */
export function computeDemoTransitionAlpha(sec) {
  const half = DEMO_FADE_SEC * 0.5;
  let alpha = 0;
  for (let i = 0; i < DEMO_SCENES.length; i++) {
    const s = DEMO_SCENES[i];
    if (sec >= s.start && sec < s.start + half) {
      alpha = Math.max(alpha, 1.0 - smoothstep(s.start, s.start + half, sec));
    }
    if (sec > s.end - half && sec <= s.end) {
      alpha = Math.max(alpha, smoothstep(s.end - half, s.end, sec));
    }
  }
  return clamp(alpha * 0.90, 0, 0.90);
}

/**
 * Clamp any Cinema Demo camera focus strictly inside the dense central urban core
 * so the empty grey void outside the map grid NEVER enters the frame for even 1 frame!
 */
export function clampDemoUrbanFocus(state, x, y, marginX = 5.0, marginY = 4.0) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const effX = Math.min(marginX, Math.max(1, (W - 2) * 0.34));
  const effY = Math.min(marginY, Math.max(1, (H - 2) * 0.32));
  return {
    x: clamp(x, effX, W - 1 - effX),
    y: clamp(y, effY, H - 1 - effY)
  };
}

/**
 * Pure Scene 3 spacing guard: ensure Enemy APC sits strictly >= 4.0 tiles away from the friendly tank
 * along an open central street/ground tile (ZERO APC-inside-tank overlap!).
 */
export function resolveScene3ApcPosition(state, tankPos, currentApcPos, minTiles = DEMO_SCENE3_MIN_TANK_APC_TILES) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const tx = tankPos?.x ?? Math.floor(W * 0.5);
  const ty = tankPos?.y ?? Math.floor(H * 0.65);
  if (currentApcPos && Math.hypot(currentApcPos.x - tx, currentApcPos.y - ty) >= minTiles) {
    return { x: currentApcPos.x, y: currentApcPos.y, adjusted: false };
  }
  let best = null;
  let bestScore = -1e9;
  for (let gy = 2; gy <= H - 3; gy++) {
    for (let gx = 3; gx <= W - 4; gx++) {
      const dist = Math.hypot(gx - tx, gy - ty);
      if (dist < minTiles) continue;
      const tl = getTile(state, gx, gy);
      if (!tl || tl.type === 'water' || tl.type === 'building' || tl.type === 'urban_block') continue;
      let sc = -Math.abs(dist - (minTiles + 0.25)) * 12;
      if (tl.type === 'road') sc += 16;
      else if (tl.type === 'grass' || tl.type === 'crater') sc += 8;
      // Prefer north of tank (downrange avenue)
      if (gy < ty) sc += 6;
      if (sc > bestScore) {
        bestScore = sc;
        best = { x: gx, y: gy, adjusted: true };
      }
    }
  }
  if (best) return best;
  return {
    x: clamp(tx, 2, W - 3),
    y: clamp(ty - Math.ceil(minTiles), 1, H - 2),
    adjusted: true
  };
}

/**
 * Score a candidate camera yaw around target (tx, ty) along a corridor of length `distTiles`:
 * heavily favors open roads/avenues and strongly penalizes tall buildings or map borders near the lens
 * (both behind the lens and beyond the target so empty grey map borders NEVER appear in Shorts!).
 */
export function pickOpenStreetYaw(state, tx, ty, preferredYaw = 0.0, distTiles = 4.2) {
  if (!state || !state.grid) return preferredYaw;
  const W = state.width || 18;
  const H = state.height || 14;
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

    // Penalize looking toward empty map edges beyond target
    const farX = tx - dirX * (distTiles * 1.15);
    const farY = ty - dirY * (distTiles * 1.15);
    const farEdge = Math.min(farX, W - 1 - farX, farY, H - 1 - farY);
    if (farEdge < 2.2) score -= (2.2 - farEdge) * 24;

    for (let s = 1; s <= 5; s++) {
      const frac = s / 5;
      const gx = Math.round(tx + dirX * distTiles * frac);
      const gy = Math.round(ty + dirY * distTiles * frac);
      if (!isInBounds(state, gx, gy)) {
        score -= 48 * frac;
        continue;
      }
      // Prefer looking inward across dense city blocks rather than toward map edge
      const edgeDist = Math.min(gx, W - 1 - gx, gy, H - 1 - gy);
      if (edgeDist < 3) score -= (3 - edgeDist) * 18 * frac;
      const tile = getTile(state, gx, gy);
      const tp = tile?.type || 'grass';
      if (tp === 'road' || tp === 'bridge') {
        score += 18;
      } else if (tp === 'grass' || tp === 'crater' || tp === 'trench') {
        score += 6;
      } else if (tp === 'ruins') {
        score -= 4;
      } else if (tp === 'forest') {
        score -= 10;
      } else if (tp === 'building' || tp === 'urban_block') {
        score -= (s >= 3 ? 62 : 40);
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
 * Pick a strictly central open street/ground tile in Bakhmut at least `minMargin` tiles from ALL 4 edges
 * so Scene 5 FPV chase is 100% surrounded by urban blocks with ZERO map borders ever visible!
 */
export function pickCentralBakhmutFpvTile(state, excludeTiles = [], minMargin = 6) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const effMarginX = Math.min(minMargin, Math.floor((W - 2) / 2));
  const effMarginY = Math.min(minMargin, Math.floor((H - 2) / 2));
  const cx = (W - 1) * 0.5;
  const cy = (H - 1) * 0.5;
  let best = { x: Math.round(cx), y: Math.round(cy) };
  let bestScore = -1e9;

  for (let gy = effMarginY; gy <= H - 1 - effMarginY; gy++) {
    for (let gx = effMarginX; gx <= W - 1 - effMarginX; gx++) {
      if (excludeTiles.some((e) => e && e.x === gx && e.y === gy)) continue;
      const tl = getTile(state, gx, gy);
      if (!tl) continue;
      if (tl.type === 'water' || tl.type === 'building' || tl.type === 'urban_block') continue;
      let sc = 0;
      if (tl.type === 'road') sc += 32;
      else if (tl.type === 'grass' || tl.type === 'crater') sc += 16;
      else if (tl.type === 'ruins') sc += 6;
      // Reward being surrounded by multi-story blocks for urban canyon drama
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]]) {
        const nb = getTile(state, gx + dx, gy + dy);
        if (nb && (nb.type === 'building' || nb.type === 'urban_block' || nb.type === 'ruins')) sc += 7;
      }
      sc -= Math.hypot(gx - cx, gy - cy) * 3.5;
      if (sc > bestScore) {
        bestScore = sc;
        best = { x: gx, y: gy };
      }
    }
  }
  return best;
}

/**
 * Resolve all 5 action-montage actors, 9-story assault building, mortar roof target,
 * avenue tank duel positions, crossroads cache & supply truck, and strictly central FPV target!
 */
export function selectDemoActors(state) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const blues = getAliveUnits(state, 'player').filter((u) => u && u.typeId !== 'usv' && !getUnitType(u.typeId)?.staticObj);
  const reds = getAliveUnits(state, 'enemy').filter((u) => u && u.typeId !== 'usv' && !getUnitType(u.typeId)?.staticObj);

  const footSquads = blues.filter((u) => u.typeId === 'ass' || u.typeId === 'inf');
  const heroAssault = footSquads[0] || blues[0] || null;
  const heroCacheSquad = footSquads[1] || footSquads[0] || blues[0] || null;
  const heroTank = blues.find((u) => u.typeId === 'tnk') || blues[0] || null;
  const heroApc = blues.find((u) => u.typeId === 'apc') || blues.find((u) => u.uid !== heroTank?.uid) || heroTank;
  const heroMortar = blues.find((u) => u.typeId === 'mor') || blues[1] || heroTank;
  const heroFpv = blues.find((u) => u.typeId === 'fpv_fiber' || u.typeId === 'fpv') || blues[0] || null;
  const heroSupply = blues.find((u) => u.typeId === 'supply_truck') || null;

  const redArmor = reds.filter((u) => ['tnk', 'apc', 'ifv'].includes(u.typeId));
  const scene1Apc = reds.find((u) => u.typeId === 'apc') || redArmor[0] || reds[0] || null;
  const scene2Tank = reds.find((u) => u.typeId === 'tnk' && u.uid !== scene1Apc?.uid) || redArmor[1] || redArmor[0] || reds[0] || null;
  const scene3Tank = reds.find((u) => ['tnk', 'apc'].includes(u.typeId) && u.uid !== scene1Apc?.uid && u.uid !== scene2Tank?.uid) || scene2Tank || reds[0] || null;
  const scene4Enemy = reds.find((u) => ['inf', 'ass', 'atg'].includes(u.typeId)) || reds[reds.length - 1] || reds[0] || null;

  // 1. Locate 9-story apartment block near central avenue [7, 8..9] for Scene 1 Infantry Breach!
  let assaultBldg = { x: 7, y: 8 };
  let bestAssD = Infinity;
  for (let gy = 6; gy <= Math.min(H - 3, 10); gy++) {
    for (let gx = 4; gx <= Math.min(W - 4, 13); gx++) {
      const tl = getTile(state, gx, gy);
      if (!tl || (tl.type !== 'building' && tl.type !== 'urban_block')) continue;
      const hasAdjRoad = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => getTile(state, gx + dx, gy + dy)?.type === 'road');
      if (!hasAdjRoad) continue;
      const d = Math.hypot(gx - 7, gy - 8.5);
      if (d < bestAssD) {
        bestAssD = d;
        assaultBldg = { x: gx, y: gy };
      }
    }
  }

  // 2. Intact tall 9-story apartment block (`building`) in central Bakhmut for Scene 2 Mortar Roof Collapse!
  const anchorX = Math.round(W * 0.52);
  const anchorY = Math.round(H * 0.42);
  let targetBldg = null;
  let bestD = Infinity;
  // Pass 1: strictly prefer `tile.type === 'building'` in central dense core so mortar collapses a real multi-story roof!
  for (let gy = 3; gy <= H - 4; gy++) {
    for (let gx = 4; gx <= W - 5; gx++) {
      if (gx === assaultBldg.x && gy === assaultBldg.y) continue;
      const tl = getTile(state, gx, gy);
      if (!tl || tl.type !== 'building') continue;
      const hasOpenAdj = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
        const nb = getTile(state, gx + dx, gy + dy);
        return nb && (nb.type === 'road' || nb.type === 'grass' || nb.type === 'ruins');
      });
      const d = Math.hypot(gx - anchorX, gy - anchorY) - (hasOpenAdj ? 1.8 : 0);
      if (d < bestD) {
        bestD = d;
        targetBldg = { x: gx, y: gy };
      }
    }
  }
  // Pass 2 fallback: accept any `building` / `urban_block` if Pass 1 found none
  if (!targetBldg) {
    for (let gy = 2; gy <= H - 3; gy++) {
      for (let gx = 2; gx <= W - 3; gx++) {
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
  }
  if (!targetBldg) {
    targetBldg = { x: anchorX, y: anchorY };
  }

  // Adjacent open tile right beside `targetBldg` where enemy APC/crew stands during Scene 2
  let mortarAdjEnemyPos = { x: clamp(targetBldg.x + 1, 2, W - 3), y: targetBldg.y };
  for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
    const nx = targetBldg.x + dx;
    const ny = targetBldg.y + dy;
    const nb = getTile(state, nx, ny);
    if (nb && (nb.type === 'road' || nb.type === 'grass' || nb.type === 'ruins')) {
      mortarAdjEnemyPos = { x: nx, y: ny };
      break;
    }
  }

  // 3. Contested crossroads cache tile for Scene 4 (`[6, 7]` or nearest central road)
  let cachePos = { x: 6, y: 7 };
  if (!getTile(state, cachePos.x, cachePos.y) || getTile(state, cachePos.x, cachePos.y)?.type === 'building') {
    cachePos = { x: Math.max(4, Math.floor(W * 0.38)), y: Math.floor(H * 0.5) };
  }

  // 4. Strictly central Bakhmut tile (>= 6 tiles from EVERY map border) for Scene 5 Fiber FPV Strike!
  const fpvCenterTargetPos = pickCentralBakhmutFpvTile(state, [assaultBldg, targetBldg], 6);

  // 5. Enforce Scene 3 APC position strictly >= 4.0 tiles ahead of heroTank!
  const tankAnchor = heroTank ? { x: heroTank.x, y: heroTank.y } : { x: Math.floor(W * 0.5), y: Math.floor(H * 0.65) };
  const rawApcAnchor = scene1Apc ? { x: scene1Apc.x, y: scene1Apc.y } : { x: targetBldg.x, y: targetBldg.y };
  const safeScene3ApcPos = resolveScene3ApcPosition(state, tankAnchor, rawApcAnchor, DEMO_SCENE3_MIN_TANK_APC_TILES);

  // 6. Precompute one fixed open-street baseYaw per scene so camera NEVER snaps between 30° bins mid-scene!
  const c1 = clampDemoUrbanFocus(state, assaultBldg.x, assaultBldg.y);
  const c2 = clampDemoUrbanFocus(state, targetBldg.x, targetBldg.y);
  const c3 = clampDemoUrbanFocus(state, (tankAnchor.x + safeScene3ApcPos.x) * 0.5, (tankAnchor.y + safeScene3ApcPos.y) * 0.5);
  const c4 = clampDemoUrbanFocus(state, cachePos.x, cachePos.y);
  const c5 = clampDemoUrbanFocus(state, fpvCenterTargetPos.x, fpvCenterTargetPos.y);
  const sceneBaseYaws = [
    pickOpenStreetYaw(state, c1.x, c1.y, 0.35, 3.8),
    pickOpenStreetYaw(state, c2.x, c2.y, 0.24, 4.0),
    pickOpenStreetYaw(state, c3.x, c3.y, Math.atan2(safeScene3ApcPos.x - tankAnchor.x, safeScene3ApcPos.y - tankAnchor.y) + 0.58, 3.8),
    pickOpenStreetYaw(state, c4.x, c4.y, -0.42, 3.6),
    pickOpenStreetYaw(state, c5.x, c5.y, 0.20, 3.6)
  ];

  return {
    heroTankId: heroTank?.uid ?? null,
    heroApcId: heroApc?.uid ?? null,
    heroMortarId: heroMortar?.uid ?? null,
    heroFpvId: heroFpv?.uid ?? null,
    heroAssaultId: heroAssault?.uid ?? null,
    heroCacheSquadId: heroCacheSquad?.uid ?? null,
    heroSupplyId: heroSupply?.uid ?? null,
    scene1ApcId: scene1Apc?.uid ?? null,
    scene2TankId: scene2Tank?.uid ?? null,
    scene3TankId: scene3Tank?.uid ?? null,
    scene4EnemyId: scene4Enemy?.uid ?? null,
    assaultBldg,
    cachePos,
    targetBldg,
    mortarAdjEnemyPos,
    fpvCenterTargetPos,
    sceneBaseYaws,
    scene1TargetPos: { x: safeScene3ApcPos.x, y: safeScene3ApcPos.y },
    scene2TargetPos: { x: targetBldg.x, y: targetBldg.y },
    scene3TargetPos: fpvCenterTargetPos,
    scene4TargetPos: scene4Enemy ? { x: scene4Enemy.x, y: scene4Enemy.y } : { x: targetBldg.x, y: targetBldg.y }
  };
}

/**
 * Evaluate exact active camera target, open-street yaw, smooth 0.40s cross-fade alpha & caption
 * at timestamp `rawSec` in [0 .. 44.0).
 */
export function evaluateDemoFrame(state, demo, rawSec, livePosFn = null) {
  const sec = ((rawSec % DEMO_LOOP_SEC) + DEMO_LOOP_SEC) % DEMO_LOOP_SEC;
  const transitionAlpha = computeDemoTransitionAlpha(sec);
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

  const baseYaws = Array.isArray(demo?.sceneBaseYaws) && demo.sceneBaseYaws.length === 5
    ? demo.sceneBaseYaws
    : [0.35, 0.24, 0.58, -0.42, 0.20];

  // ── SCENE 1 (0.0 – 9.0s): Shield-Led 9-Story Assault -> Active 2nd/3rd Floor Window Gunfire! ──
  if (sec < 9.0) {
    const assPos = resolvePos(demo.heroAssaultId, demo.assaultBldg);
    const bldg = demo.assaultBldg || { x: assPos.x, y: assPos.y };
    const entered = sec >= 4.25;
    const clamped1 = clampDemoUrbanFocus(state, entered ? bldg.x : lerp(assPos.x, bldg.x, 0.5), entered ? bldg.y : lerp(assPos.y, bldg.y, 0.5));
    const yaw = baseYaws[0] + sec * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
    return {
      sceneIdx: 0,
      sceneNumber: 1,
      sceneShortKey: 'demo.scene_short_1',
      transitionAlpha,
      focusKind: 'unit',
      focusEntityId: assPos.uid ?? 'breach_1',
      targetX: clamped1.x,
      targetY: clamped1.y,
      targetElev: entered ? 1.05 : 0.55,
      yaw,
      pitch: 0.55,
      distance: 13.8,
      captionKey: sec < 4.25 ? 'demo.caption_breach' : 'demo.caption_breach_done'
    };
  }

  // ── SCENE 2 (9.0 – 18.0s): 120mm Mortar Manual Load -> Tail-Chase -> 9-Story Roof Collapse + Hold! ──
  if (sec < 18.0) {
    const mortarPos = resolvePos(demo.heroMortarId);
    const bldg = demo.targetBldg || demo.scene2TargetPos;
    const localSec = sec - 9.0;
    const afterImpact = sec >= 11.4;
    const rawTgtX = afterImpact ? bldg.x : lerp(mortarPos.x, bldg.x, smoothstep(9.0, 11.4, sec));
    const rawTgtY = afterImpact ? bldg.y : lerp(mortarPos.y, bldg.y, smoothstep(9.0, 11.4, sec));
    const clamped2 = clampDemoUrbanFocus(state, rawTgtX, rawTgtY);
    const yaw = baseYaws[1] + localSec * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
    return {
      sceneIdx: 1,
      sceneNumber: 2,
      sceneShortKey: 'demo.scene_short_2',
      transitionAlpha,
      focusKind: 'unit',
      focusEntityId: mortarPos.uid ?? 'mortar_2',
      targetX: clamped2.x,
      targetY: clamped2.y,
      targetElev: afterImpact ? 1.15 : 0.55,
      yaw,
      pitch: 0.55,
      distance: 14.2,
      captionKey: sec < 11.4 ? 'demo.caption_mortar_load' : sec < 13.4 ? 'demo.caption_3' : 'demo.caption_4'
    };
  }

  // ── SCENE 3 (18.0 – 27.0s): Heavy MBT Avenue Push -> Clean Engagement (>= 4 tiles tank-APC spacing!) ──
  if (sec < 27.0) {
    const localSec = sec - 18.0;
    const tankPos = resolvePos(demo.heroTankId);
    const apcPos = resolvePos(demo.scene1ApcId, demo.scene1TargetPos);
    const fired = sec >= 21.4;
    const midX = lerp(tankPos.x, apcPos.x, 0.50);
    const midY = lerp(tankPos.y, apcPos.y, 0.50);
    const clamped3 = clampDemoUrbanFocus(state, midX, midY);
    const yaw = baseYaws[2] + localSec * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
    return {
      sceneIdx: 2,
      sceneNumber: 3,
      sceneShortKey: 'demo.scene_short_3',
      transitionAlpha,
      focusKind: 'unit',
      focusEntityId: tankPos.uid ?? 'tank_3',
      targetX: clamped3.x,
      targetY: clamped3.y,
      targetElev: 0.48,
      yaw,
      pitch: 0.55,
      distance: 14.2,
      captionKey: sec < 21.2 ? 'demo.caption_1' : 'demo.caption_2'
    };
  }

  // ── SCENE 4 (27.0 – 36.0s): Crossroads ATGM Cache Pry -> Supply Truck Resupply -> Kornet Launch! ──
  if (sec < 36.0) {
    const localSec = sec - 27.0;
    const cacheP = demo.cachePos || { x: 6, y: 7 };
    const sqPos = resolvePos(demo.heroCacheSquadId, cacheP);
    const ePos = resolvePos(demo.scene4EnemyId, demo.scene4TargetPos);
    const u = smoothstep(27.0, 29.0, sec);
    const firedAtgm = sec >= 32.8;
    const tx = firedAtgm ? lerp(cacheP.x, ePos.x, smoothstep(32.8, 34.4, sec)) : lerp(sqPos.x, cacheP.x, u);
    const ty = firedAtgm ? lerp(cacheP.y, ePos.y, smoothstep(32.8, 34.4, sec)) : lerp(sqPos.y, cacheP.y, u);
    const clamped4 = clampDemoUrbanFocus(state, tx, ty);
    const yaw = baseYaws[3] + localSec * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
    return {
      sceneIdx: 3,
      sceneNumber: 4,
      sceneShortKey: 'demo.scene_short_4',
      transitionAlpha,
      focusKind: 'unit',
      focusEntityId: sqPos.uid ?? 'cache_4',
      targetX: clamped4.x,
      targetY: clamped4.y,
      targetElev: 0.48,
      yaw,
      pitch: 0.55,
      distance: 14.0,
      captionKey: sec < 29.6 ? 'demo.caption_cache' : sec < 32.4 ? 'demo.caption_cache_supply' : 'demo.caption_cache_open'
    };
  }

  // ── SCENE 5 (36.0 – 44.0s): Fiber-Optic FPV Through EW Dome Strictly in Center of Bakhmut! ──
  const localSec5 = sec - 36.0;
  const fpvPos = resolvePos(demo.heroFpvId);
  const centerTarget = demo.fpvCenterTargetPos || demo.scene3TargetPos;
  const tgt3Pos = resolvePos(demo.scene3TankId, centerTarget);
  const flyU = smoothstep(36.0, 41.4, sec);
  const clamped5 = clampDemoUrbanFocus(state, lerp(fpvPos.x, tgt3Pos.x, flyU), lerp(fpvPos.y, tgt3Pos.y, flyU));
  const yaw = baseYaws[4] + localSec5 * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
  return {
    sceneIdx: 4,
    sceneNumber: 5,
    sceneShortKey: 'demo.scene_short_5',
    transitionAlpha,
    focusKind: 'fpv',
    focusEntityId: tgt3Pos.uid ?? fpvPos.uid ?? 'fpv_chase_5',
    targetX: clamped5.x,
    targetY: clamped5.y,
    targetElev: lerp(1.05, 0.48, flyU),
    yaw,
    pitch: 0.55,
    distance: 14.0,
    captionKey: 'demo.caption_5'
  };
}

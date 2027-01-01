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

import { getTile, getUnitById, getAliveUnits, isInBounds } from '../core/state.js?v=6fe11027e5cb';
import { getUnitType } from '../core/config.js?v=6fe11027e5cb';
import { MapEngine } from '../core/map.js?v=6fe11027e5cb';
import { clamp, lerp } from './engine3d/math3d.js?v=6fe11027e5cb';

export const DEMO_LOOP_SEC = 37.2;
export const DEMO_FADE_SEC = 0.40;
export const DEMO_PAYOFF_HOLD_SEC = 1.60;
export const DEMO_MAX_DRIFT_RAD_PER_SEC = (1.15 * Math.PI) / 180; // Strictly <= 1.2 deg/sec inside every scene!
export const DEMO_SCENE2_LAUNCH_OFFSET_SEC = 0.80; // Camera holds on focus >= 0.7s BEFORE mortar shell launch!
export const DEMO_SCENE2_FLIGHT_SEC = 2.00; // Smooth ballistic tracking before roof detonation at 9.80s!
export const DEMO_SCENE3_MIN_TANK_APC_TILES = 4.0; // Enemy APC stops strictly 4..5 tiles down the same open street!

export const DEMO_SCENES = Object.freeze([
  Object.freeze({ id: 'story_breach', num: 1, start: 0.0,  end: 7.0,  captionKey: 'demo.caption_breach',       shortKey: 'demo.scene_short_1' }),
  Object.freeze({ id: 'mortar_reel',  num: 2, start: 7.0,  end: 13.8, captionKey: 'demo.caption_mortar_load',  shortKey: 'demo.scene_short_2' }),
  Object.freeze({ id: 'tank_push',    num: 3, start: 13.8, end: 20.2, captionKey: 'demo.caption_1',            shortKey: 'demo.scene_short_3' }),
  Object.freeze({ id: 'cache_pry',    num: 4, start: 20.2, end: 27.4, captionKey: 'demo.caption_cache_supply', shortKey: 'demo.scene_short_4' }),
  Object.freeze({ id: 'fpv_hunt',     num: 5, start: 27.4, end: 37.2, captionKey: 'demo.caption_5',            shortKey: 'demo.scene_short_5' })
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
 * Count how many capital building / bunker tiles intersect the straight line from (x0, y0) to (x1, y1).
 * Must be STRICTLY 0 for Scene 3 Tank vs APC open-avenue engagement!
 */
export function countBlockingBuildingsOnLine(state, x0, y0, x1, y1) {
  if (!state) return 0;
  const steps = Math.max(8, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 6));
  const visited = new Set();
  let count = 0;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const gx = Math.round(lerp(x0, x1, t));
    const gy = Math.round(lerp(y0, y1, t));
    const key = `${gx},${gy}`;
    if (visited.has(key)) continue;
    visited.add(key);
    const tl = getTile(state, gx, gy);
    if (tl && (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker')) {
      count++;
    }
  }
  return count;
}

/**
 * Step 5: Strict friendly-fire corridor check along the segment `(shooter) -> (targetX, targetY)`.
 * Returns `{ blocked, blockingUnits }` whenever ANY alive friendly infantry or vehicle stands
 * within `halfWidthTiles` (default `0.72` tiles) of the firing ray between shooter and target.
 */
export function hasFriendlyOnFireLine(state, shooter, targetX, targetY, opts = {}) {
  if (!state || !shooter || targetX == null || targetY == null) {
    return { blocked: false, blockingUnits: [] };
  }
  const getLive = typeof opts.getLiveTilePos === 'function' ? opts.getLiveTilePos : null;
  const sLive = getLive ? getLive(shooter.uid) : null;
  const sx = sLive ? sLive.x : shooter.x;
  const sy = sLive ? sLive.y : shooter.y;
  const dx = targetX - sx;
  const dy = targetY - sy;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return { blocked: false, blockingUnits: [] };
  const len = Math.sqrt(lenSq);
  const halfWidth = Number.isFinite(opts.halfWidthTiles) ? opts.halfWidthTiles : 0.72;
  const team = shooter.team || 'player';
  const blockingUnits = [];

  const units = state.units || [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.embarkedInId != null) continue;
    if (u.uid === shooter.uid || u.team !== team) continue;
    const uLive = getLive ? getLive(u.uid) : null;
    const ux = uLive ? uLive.x : u.x;
    const uy = uLive ? uLive.y : u.y;
    const px = ux - sx;
    const py = uy - sy;
    const t = (px * dx + py * dy) / lenSq;
    if (t <= 0.02 || t >= 0.98) continue;
    const projX = sx + dx * t;
    const projY = sy + dy * t;
    const perpDist = Math.hypot(ux - projX, uy - projY);
    if (perpDist <= halfWidth) {
      blockingUnits.push({ uid: u.uid, typeId: u.typeId, x: ux, y: uy, t, perpDist, segLen: len });
    }
  }
  return { blocked: blockingUnits.length > 0, blockingUnits };
}

/**
 * Step 5: Relocate any friendly units obstructing the direct-fire segment `(shooter) -> (targetX, targetY)`
 * onto nearby open tiles strictly outside the fire corridor (`perpDist >= 1.65` tiles).
 */
export function clearFriendlyFireCorridor(state, shooter, targetX, targetY, pinnedIds = [], opts = {}) {
  const initial = hasFriendlyOnFireLine(state, shooter, targetX, targetY, opts);
  if (!initial.blocked) {
    return { relocatedCount: 0, stillBlocked: false };
  }
  const W = state.width || 18;
  const H = state.height || 14;
  const pinnedSet = new Set(pinnedIds || []);
  pinnedSet.add(shooter.uid);
  const sx = shooter.x;
  const sy = shooter.y;
  const dx = targetX - sx;
  const dy = targetY - sy;
  const lenSq = Math.max(1e-6, dx * dx + dy * dy);
  const taken = new Set(
    (state.units || [])
      .filter((u) => u && u.alive && u.embarkedInId == null)
      .map((u) => `${u.x},${u.y}`)
  );

  const distToFireSegment = (gx, gy) => {
    const t = clamp(((gx - sx) * dx + (gy - sy) * dy) / lenSq, 0, 1);
    const px = sx + dx * t;
    const py = sy + dy * t;
    return Math.hypot(gx - px, gy - py);
  };

  let relocatedCount = 0;
  for (let i = 0; i < initial.blockingUnits.length; i++) {
    const blk = initial.blockingUnits[i];
    if (pinnedSet.has(blk.uid)) continue;
    const unit = getUnitById(state, blk.uid);
    if (!unit || !unit.alive) continue;
    let best = null;
    let bestScore = Infinity;
    for (let gy = 1; gy <= H - 2; gy++) {
      for (let gx = 1; gx <= W - 2; gx++) {
        const key = `${gx},${gy}`;
        if (taken.has(key)) continue;
        const tl = getTile(state, gx, gy);
        if (!tl || tl.type === 'water' || tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker') continue;
        const segD = distToFireSegment(gx, gy);
        if (segD < 1.65) continue;
        const moveD = Math.hypot(gx - unit.x, gy - unit.y);
        if (moveD < bestScore) {
          bestScore = moveD;
          best = { x: gx, y: gy };
        }
      }
    }
    if (best) {
      taken.delete(`${unit.x},${unit.y}`);
      unit.x = best.x;
      unit.y = best.y;
      taken.add(`${best.x},${best.y}`);
      if (typeof opts.onRelocate === 'function') {
        opts.onRelocate(unit);
      }
      relocatedCount++;
    }
  }
  const after = hasFriendlyOnFireLine(state, shooter, targetX, targetY, opts);
  return { relocatedCount, stillBlocked: after.blocked };
}

/**
 * Find a 100% unobstructed straight open avenue in central Bakhmut for Scene 3 Tank vs APC duel:
 *   - `tankStart` -> `tankFire` (1 tile advance along the same avenue) -> `apcPos` (4..5 tiles ahead)
 *   - ZERO `building` / `urban_block` / `water` tiles anywhere on the line AND `MapEngine.hasLos === true`!
 */
export function resolveScene3CleanAvenueDuel(state) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const cx = (W - 1) * 0.5;
  const cy = (H - 1) * 0.5;
  const dirs = [
    [0, -1], // North along vertical avenue
    [1, 0],  // East along horizontal avenue
    [-1, 0], // West along horizontal avenue
    [0, 1]   // South along vertical avenue
  ];
  const isOpenVehicleTile = (gx, gy) => {
    if (!isInBounds(state, gx, gy)) return false;
    const tl = getTile(state, gx, gy);
    if (!tl) return false;
    return tl.type !== 'building' && tl.type !== 'urban_block' && tl.type !== 'bunker' && tl.type !== 'water';
  };

  let best = null;
  let bestScore = -1e9;

  for (let gy = 2; gy <= H - 3; gy++) {
    for (let gx = 2; gx <= W - 3; gx++) {
      if (!isOpenVehicleTile(gx, gy)) continue;
      for (const [dx, dy] of dirs) {
        for (const fireDist of [4, 5]) {
          const ax = gx + dx * fireDist;
          const ay = gy + dy * fireDist;
          if (ax < 2 || ax > W - 3 || ay < 2 || ay > H - 3) continue;
          if (!isOpenVehicleTile(ax, ay)) continue;

          // Verify every intermediate cell on the straight segment is open & building-free
          let allClear = true;
          let roadCount = 0;
          for (let s = 0; s <= fireDist; s++) {
            const sx = gx + dx * s;
            const sy = gy + dy * s;
            if (!isOpenVehicleTile(sx, sy)) {
              allClear = false;
              break;
            }
            if (getTile(state, sx, sy)?.type === 'road') roadCount++;
          }
          if (!allClear) continue;
          if (countBlockingBuildingsOnLine(state, gx, gy, ax, ay) !== 0) continue;
          if (!MapEngine.hasLos(state, gx, gy, ax, ay)) continue;

          // Optional 1-tile start position right behind tankFire on the same open street
          const backX = gx - dx;
          const backY = gy - dy;
          const hasBackStep =
            backX >= 2 && backX <= W - 3 && backY >= 2 && backY <= H - 3 &&
            isOpenVehicleTile(backX, backY) &&
            countBlockingBuildingsOnLine(state, backX, backY, ax, ay) === 0 &&
            MapEngine.hasLos(state, backX, backY, ax, ay);

          const midX = (gx + ax) * 0.5;
          const midY = (gy + ay) * 0.5;
          const sc =
            roadCount * 24 +
            (hasBackStep ? 26 : 0) +
            (dy === -1 ? 14 : 0) -
            Math.hypot(midX - cx, midY - cy) * 5.5;

          if (sc > bestScore) {
            bestScore = sc;
            best = {
              tankStart: hasBackStep ? { x: backX, y: backY } : { x: gx, y: gy },
              tankFire: { x: gx, y: gy },
              apcPos: { x: ax, y: ay },
              dist: fireDist
            };
          }
        }
      }
    }
  }

  if (best) return best;
  return {
    tankStart: { x: 6, y: 8 },
    tankFire: { x: 6, y: 7 },
    apcPos: { x: 6, y: 3 },
    dist: 4
  };
}

/**
 * Pure Scene 3 spacing & clean-LOS guard: ensure Enemy APC sits strictly 4..5 tiles away from the friendly tank
 * along an unobstructed line of sight with ZERO buildings (`countBlockingBuildingsOnLine === 0`).
 */
export function resolveScene3ApcPosition(state, tankPos, currentApcPos, minTiles = DEMO_SCENE3_MIN_TANK_APC_TILES) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const tx = tankPos?.x ?? Math.floor(W * 0.5);
  const ty = tankPos?.y ?? Math.floor(H * 0.65);
  if (currentApcPos) {
    const curDist = Math.hypot(currentApcPos.x - tx, currentApcPos.y - ty);
    const curTl = getTile(state, currentApcPos.x, currentApcPos.y);
    if (
      curDist >= minTiles &&
      curDist <= 5.5 &&
      curTl &&
      curTl.type !== 'water' &&
      curTl.type !== 'building' &&
      curTl.type !== 'urban_block' &&
      countBlockingBuildingsOnLine(state, tx, ty, currentApcPos.x, currentApcPos.y) === 0 &&
      MapEngine.hasLos(state, tx, ty, currentApcPos.x, currentApcPos.y)
    ) {
      return { x: currentApcPos.x, y: currentApcPos.y, adjusted: false };
    }
  }
  let best = null;
  let bestScore = -1e9;
  for (let gy = 2; gy <= H - 3; gy++) {
    for (let gx = 2; gx <= W - 3; gx++) {
      const dist = Math.hypot(gx - tx, gy - ty);
      if (dist < minTiles || dist > 5.6) continue;
      const tl = getTile(state, gx, gy);
      if (!tl || tl.type === 'water' || tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'bunker') continue;
      if (countBlockingBuildingsOnLine(state, tx, ty, gx, gy) !== 0) continue;
      if (!MapEngine.hasLos(state, tx, ty, gx, gy)) continue;
      const straightAxis = (gx === tx || gy === ty) ? 28 : 0;
      let sc = straightAxis - Math.abs(dist - 4.4) * 12;
      if (tl.type === 'road') sc += 20;
      else if (tl.type === 'grass' || tl.type === 'crater') sc += 8;
      if (gy < ty) sc += 6;
      if (sc > bestScore) {
        bestScore = sc;
        best = { x: gx, y: gy, adjusted: true };
      }
    }
  }
  if (best) return best;
  const duel = resolveScene3CleanAvenueDuel(state);
  return { x: duel.apcPos.x, y: duel.apcPos.y, adjusted: true };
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
    let wrapGuard = 0;
    while (diff > Math.PI && wrapGuard++ < 16) diff -= Math.PI * 2;
    while (diff < -Math.PI && wrapGuard++ < 16) diff += Math.PI * 2;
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
 * Resolve Scene 4 street stage:
 *  - `atgPos`: calm sidewalk/wall corner tile beside an open street (`grass`/`crater`/`road`, next to building wall)
 *  - `supStart -> supMid -> supStop`: strictly 100% `road` lane parallel beside `atgPos` (truck never collides or crosses sidewalk!)
 *  - `enemyPos`: 3..4 tiles down the open street with 0 blocking buildings & clear ATGM rocket LOS!
 */
export function resolveScene4StreetStage(state, excludeTiles = []) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const cx = (W - 1) * 0.5;
  const cy = (H - 1) * 0.5;
  const isExcluded = (gx, gy) => excludeTiles.some((e) => e && Math.hypot(e.x - gx, e.y - gy) < 1.2);
  const isOpenFoot = (gx, gy) => {
    if (!isInBounds(state, gx, gy)) return false;
    const tl = getTile(state, gx, gy);
    return Boolean(tl && (tl.type === 'grass' || tl.type === 'road' || tl.type === 'crater' || tl.type === 'ruins'));
  };
  const isRoad = (gx, gy) => Boolean(isInBounds(state, gx, gy) && getTile(state, gx, gy)?.type === 'road');
  const isOpenVeh = (gx, gy) => {
    if (!isInBounds(state, gx, gy)) return false;
    const tl = getTile(state, gx, gy);
    return Boolean(tl && (tl.type === 'road' || tl.type === 'grass' || tl.type === 'crater'));
  };

  let best = null;
  let bestScore = -1e9;
  const streetDirs = [[0, -1], [0, 1], [1, 0], [-1, 0]];

  for (let gy = 3; gy <= H - 4; gy++) {
    for (let gx = 3; gx <= W - 4; gx++) {
      if (!isOpenFoot(gx, gy) || isExcluded(gx, gy)) continue;
      const atgTl = getTile(state, gx, gy);
      let adjWalls = 0;
      for (const [wx, wy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const wtl = getTile(state, gx + wx, gy + wy);
        if (wtl && (wtl.type === 'building' || wtl.type === 'urban_block')) adjWalls++;
      }

      for (const [dx, dy] of streetDirs) {
        // Road lane offset laterally (-dy, dx) or (dy, -dx) parallel to ATGM curb!
        for (const sideSign of [1, -1]) {
          const sxStop = gx - dy * sideSign;
          const syStop = gy + dx * sideSign;
          const sxMid = sxStop - dx;
          const syMid = syStop - dy;
          const sxStart = sxStop - dx * 2;
          const syStart = syStop - dy * 2;
          if (sxStop < 2 || sxStop > W - 3 || syStop < 2 || syStop > H - 3) continue;
          if (sxStart < 1 || sxStart > W - 2 || syStart < 1 || syStart > H - 2) continue;
          if (!isRoad(sxStop, syStop) || !isRoad(sxMid, syMid) || !isRoad(sxStart, syStart)) continue;

          // Target enemy straight ahead down the street from the curb or street lane
          for (const dist of [3, 4]) {
            for (const targetLat of [0, 1]) {
              const ex = gx + dx * dist + (-dy * sideSign) * targetLat;
              const ey = gy + dy * dist + (dx * sideSign) * targetLat;
              if (ex < 2 || ex > W - 3 || ey < 2 || ey > H - 3) continue;
              if (!isOpenVeh(ex, ey) || isExcluded(ex, ey)) continue;
              if (countBlockingBuildingsOnLine(state, gx, gy, ex, ey) !== 0) continue;
              if (!MapEngine.hasLos(state, gx, gy, ex, ey)) continue;

              // Ensure supply stop never sits directly on ATGM flight ray!
              const rayLen = Math.hypot(ex - gx, ey - gy) || 1;
              const cross = Math.abs((sxStop - gx) * (ey - gy) - (syStop - gy) * (ex - gx)) / rayLen;
              if (cross < 0.72) continue;

              const enemyTl = getTile(state, ex, ey);
              let sc = 0;
              if (atgTl.type === 'grass' && adjWalls >= 1) sc += 34; // True sidewalk right next to building wall!
              else if (atgTl.type === 'road') sc += 14;
              if (enemyTl.type === 'road') sc += 26;
              if (dist === 4) sc += 8;
              sc += Math.min(2, adjWalls) * 10;
              sc -= Math.hypot((gx + ex) * 0.5 - cx, (gy + ey) * 0.5 - cy) * 4.2;

              if (sc > bestScore) {
                bestScore = sc;
                best = {
                  atgPos: { x: gx, y: gy },
                  supStart: { x: sxStart, y: syStart },
                  supMid: { x: sxMid, y: syMid },
                  supStop: { x: sxStop, y: syStop },
                  enemyPos: { x: ex, y: ey },
                  streetMid: {
                    x: gx * 0.45 + sxStop * 0.15 + ex * 0.40,
                    y: gy * 0.45 + syStop * 0.15 + ey * 0.40
                  }
                };
              }
            }
          }
        }
      }
    }
  }

  if (best) return best;
  const fx = clamp(Math.floor(W * 0.36), 3, W - 5);
  const fy = clamp(Math.floor(H * 0.55), 3, H - 4);
  return {
    atgPos: { x: fx, y: fy },
    supStart: { x: fx - 1, y: Math.min(H - 2, fy + 2) },
    supMid: { x: fx - 1, y: fy + 1 },
    supStop: { x: fx - 1, y: fy },
    enemyPos: { x: fx, y: Math.max(2, fy - 3) },
    streetMid: { x: fx - 0.15, y: fy - 1.2 }
  };
}

/**
 * Resolve Scene 5 wide open cardinal road corridor (`4..5` tiles long) ending at a central Bakhmut intersection
 * with 0 building/ruin beams anywhere along flight axis!
 */
export function resolveScene5OpenAvenueCorridor(state, excludeTiles = []) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const cx = (W - 1) * 0.5;
  const cy = (H - 1) * 0.5;
  const isClearRoadCell = (gx, gy) => {
    if (!isInBounds(state, gx, gy)) return false;
    const tl = getTile(state, gx, gy);
    return Boolean(tl && (tl.type === 'road' || tl.type === 'grass' || tl.type === 'crater'));
  };
  let best = null;
  let bestScore = -1e9;
  const dirs = [[0, -1], [0, 1], [1, 0], [-1, 0]];

  for (let ty = 4; ty <= H - 5; ty++) {
    for (let tx = 4; tx <= W - 5; tx++) {
      if (excludeTiles.some((e) => e && e.x === tx && e.y === ty)) continue;
      const ttl = getTile(state, tx, ty);
      if (!ttl || ttl.type !== 'road') continue;

      let canyonWalls = 0;
      for (const [bx, by] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]]) {
        const btl = getTile(state, tx + bx, ty + by);
        if (btl && (btl.type === 'building' || btl.type === 'urban_block')) canyonWalls++;
      }

      for (const [dx, dy] of dirs) {
        for (const dist of [4, 5]) {
          const fx = tx - dx * dist;
          const fy = ty - dy * dist;
          if (fx < 2 || fx > W - 3 || fy < 2 || fy > H - 3) continue;
          let openCount = 0;
          let roadCount = 0;
          let blocked = false;
          for (let s = 0; s <= dist; s++) {
            const gx = fx + dx * s;
            const gy = fy + dy * s;
            if (!isClearRoadCell(gx, gy)) {
              blocked = true;
              break;
            }
            openCount++;
            if (getTile(state, gx, gy)?.type === 'road') roadCount++;
          }
          if (blocked || openCount < dist + 1) continue;
          if (countBlockingBuildingsOnLine(state, fx, fy, tx, ty) !== 0) continue;

          const sc =
            roadCount * 36 +
            canyonWalls * 8 +
            (dist === 4 ? 10 : 6) -
            Math.hypot(tx - cx, ty - cy) * 5.0;
          if (sc > bestScore) {
            bestScore = sc;
            best = {
              fromX: fx,
              fromY: fy,
              toX: tx,
              toY: ty,
              avenueYaw: Math.atan2(-(ty - fy), tx - fx)
            };
          }
        }
      }
    }
  }

  if (best) return best;
  const c = pickCentralBakhmutFpvTile(state, excludeTiles, 5);
  return {
    fromX: c.x,
    fromY: clamp(c.y + 4, 2, H - 3),
    toX: c.x,
    toY: c.y,
    avenueYaw: Math.PI * 0.5
  };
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
  const heroAssault = blues.find((u) => u.typeId === 'ass') || footSquads[0] || blues[0] || null;
  const heroCacheSquad =
    blues.find((u) => u.typeId === 'inf' && u.uid !== heroAssault?.uid) ||
    footSquads.find((u) => u.uid !== heroAssault?.uid) ||
    heroAssault;
  const heroTank = blues.find((u) => u.typeId === 'tnk') || blues[0] || null;
  const heroApc = blues.find((u) => u.typeId === 'apc') || blues.find((u) => u.uid !== heroTank?.uid) || heroTank;
  const heroMortar = blues.find((u) => u.typeId === 'mor') || blues[1] || heroTank;
  const heroFpv = blues.find((u) => u.typeId === 'fpv_fiber' || u.typeId === 'fpv') || blues[0] || null;
  const heroSupply = blues.find((u) => u.typeId === 'supply_truck') || null;

  const redArmor = reds.filter((u) => ['tnk', 'apc', 'ifv'].includes(u.typeId));
  const scene1Apc = reds.find((u) => u.typeId === 'apc') || redArmor[0] || reds[0] || null;
  const scene2Tank = reds.find((u) => u.typeId === 'tnk' && u.uid !== scene1Apc?.uid) || redArmor[1] || redArmor[0] || reds[0] || null;
  const scene3Tank = reds.find((u) => ['tnk', 'apc'].includes(u.typeId) && u.uid !== scene1Apc?.uid && u.uid !== scene2Tank?.uid) || scene2Tank || reds[0] || null;
  const scene4Enemy =
    reds.find((u) => ['apc', 'ifv', 'tnk'].includes(u.typeId) && u.uid !== scene3Tank?.uid) ||
    redArmor[0] ||
    reds.find((u) => ['inf', 'ass', 'atg'].includes(u.typeId)) ||
    reds[reds.length - 1] ||
    reds[0] ||
    null;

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

  // 3. Contested Scene 4 street stage (calm sidewalk ATGM + parallel road supply truck + open street target)
  const scene4Street = resolveScene4StreetStage(state, [assaultBldg, targetBldg]);
  const cachePos = scene4Street.atgPos;
  const cacheSupplyPos = scene4Street.supStop;

  // 4. Open central Bakhmut straight road corridor for Scene 5 Fiber FPV Strike (0 building/ruin clipping!)
  const fpvCorridor = resolveScene5OpenAvenueCorridor(state, [assaultBldg, targetBldg, cachePos, scene4Street.enemyPos]);
  const fpvCenterTargetPos = { x: fpvCorridor.toX, y: fpvCorridor.toY };

  // 5. Enforce Scene 3 Tank & Enemy APC strictly on ONE straight unobstructed open avenue (4..5 tiles, 0 buildings!)
  const scene3Duel = resolveScene3CleanAvenueDuel(state);
  const tankAnchor = scene3Duel.tankFire;
  const safeScene3ApcPos = scene3Duel.apcPos;

  // 6. Precompute one fixed open-street baseYaw per scene so camera NEVER snaps between 30° bins mid-scene!
  const c1 = clampDemoUrbanFocus(state, assaultBldg.x, assaultBldg.y);
  const c2 = clampDemoUrbanFocus(state, targetBldg.x, targetBldg.y);
  const c3 = clampDemoUrbanFocus(state, (tankAnchor.x + safeScene3ApcPos.x) * 0.5, (tankAnchor.y + safeScene3ApcPos.y) * 0.5);
  const c4 = clampDemoUrbanFocus(state, scene4Street.streetMid.x, scene4Street.streetMid.y);
  const c5 = clampDemoUrbanFocus(state, fpvCenterTargetPos.x, fpvCenterTargetPos.y);
  const s4PrefYaw = Math.atan2(scene4Street.enemyPos.x - cachePos.x, scene4Street.enemyPos.y - cachePos.y) + 0.42;
  const sceneBaseYaws = [
    pickOpenStreetYaw(state, c1.x, c1.y, 0.35, 3.8),
    pickOpenStreetYaw(state, c2.x, c2.y, 0.24, 4.0),
    pickOpenStreetYaw(state, c3.x, c3.y, Math.atan2(safeScene3ApcPos.x - tankAnchor.x, safeScene3ApcPos.y - tankAnchor.y) + 0.58, 3.8),
    pickOpenStreetYaw(state, c4.x, c4.y, s4PrefYaw, 4.2),
    pickOpenStreetYaw(state, c5.x, c5.y, fpvCorridor.avenueYaw + 0.22, 3.8)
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
    cacheSupplyPos,
    scene4Street,
    fpvCorridor,
    scene3Duel,
    targetBldg,
    mortarAdjEnemyPos,
    fpvCenterTargetPos,
    sceneBaseYaws,
    scene1TargetPos: { x: safeScene3ApcPos.x, y: safeScene3ApcPos.y },
    scene2TargetPos: { x: targetBldg.x, y: targetBldg.y },
    scene3TargetPos: fpvCenterTargetPos,
    scene4TargetPos: { x: scene4Street.enemyPos.x, y: scene4Street.enemyPos.y }
  };
}

/**
 * Evaluate exact active camera target, open-street yaw, smooth 0.40s cross-fade alpha & caption
 * at timestamp `rawSec` in [0 .. 37.2).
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

  // ── SCENE 1 (0.0 – 7.0s): Shield-Led 9-Story Assault -> Active 2nd/3rd Floor Window Gunfire! ──
  if (sec < 7.0) {
    const assPos = resolvePos(demo.heroAssaultId, demo.assaultBldg);
    const bldg = demo.assaultBldg || { x: assPos.x, y: assPos.y };
    const entered = sec >= 3.70;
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
      captionKey: sec < 3.70 ? 'demo.caption_breach' : 'demo.caption_breach_done'
    };
  }

  // ── SCENE 2 (7.0 – 13.8s): Camera holds on focus 0.80s BEFORE mortar launch -> smooth shell tracking -> roof collapse! ──
  if (sec < 13.8) {
    const mortarPos = resolvePos(demo.heroMortarId);
    const bldg = demo.targetBldg || demo.scene2TargetPos;
    const localSec = sec - 7.0;
    const launchSec = 7.0 + DEMO_SCENE2_LAUNCH_OFFSET_SEC; // 7.80s (>= 0.70s pre-launch camera hold!)
    const impactSec = launchSec + DEMO_SCENE2_FLIGHT_SEC;  // 9.80s
    const startFocusX = lerp(mortarPos.x, bldg.x, 0.18);
    const startFocusY = lerp(mortarPos.y, bldg.y, 0.18);
    let rawTgtX = startFocusX;
    let rawTgtY = startFocusY;
    let tgtElev = 0.55;
    if (sec >= impactSec) {
      rawTgtX = bldg.x;
      rawTgtY = bldg.y;
      tgtElev = 1.15;
    } else if (sec > launchSec) {
      const trackP = smoothstep(launchSec, impactSec - 0.22, sec);
      const arcP = clamp((sec - launchSec) / DEMO_SCENE2_FLIGHT_SEC, 0, 1);
      rawTgtX = lerp(startFocusX, bldg.x, trackP);
      rawTgtY = lerp(startFocusY, bldg.y, trackP);
      tgtElev = lerp(0.55, 1.15, trackP) + Math.sin(arcP * Math.PI) * 0.85;
    }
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
      targetElev: tgtElev,
      yaw,
      pitch: 0.55,
      distance: 14.2,
      captionKey: sec < impactSec ? 'demo.caption_mortar_load' : sec < 11.4 ? 'demo.caption_3' : 'demo.caption_4'
    };
  }

  // ── SCENE 3 (13.8 – 20.2s): Heavy MBT Avenue Push -> Clean Engagement (>= 4 tiles tank-APC spacing!) ──
  if (sec < 20.2) {
    const localSec = sec - 13.8;
    const tankPos = resolvePos(demo.heroTankId);
    const apcPos = resolvePos(demo.scene1ApcId, demo.scene1TargetPos);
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
      captionKey: sec < 16.65 ? 'demo.caption_1' : 'demo.caption_2'
    };
  }

  // ── SCENE 4 (20.2 – 27.4s): Calm Street ATGM Squad + Parallel Supply Truck Resupply -> Horizontal ATGM Shot (0 jump!) ──
  if (sec < 27.4) {
    const localSec = sec - 20.2;
    const st4 = demo.scene4Street || {};
    const atgP = st4.atgPos || demo.cachePos || { x: 6, y: 7 };
    const eP = st4.enemyPos || demo.scene4TargetPos || { x: atgP.x, y: Math.max(2, atgP.y - 3) };
    const mid = st4.streetMid || { x: lerp(atgP.x, eP.x, 0.44), y: lerp(atgP.y, eP.y, 0.44) };
    // Continuous steady street framing: subtle 0.16 drift along open street without any abrupt snap to target!
    const settlePan = smoothstep(23.8, 25.4, sec) * 0.16;
    const clamped4 = clampDemoUrbanFocus(state, lerp(mid.x, eP.x, settlePan), lerp(mid.y, eP.y, settlePan));
    const yaw = baseYaws[3] + localSec * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
    return {
      sceneIdx: 3,
      sceneNumber: 4,
      sceneShortKey: 'demo.scene_short_4',
      transitionAlpha,
      focusKind: 'unit',
      focusEntityId: demo.heroCacheSquadId ?? 'cache_4',
      targetX: clamped4.x,
      targetY: clamped4.y,
      targetElev: 0.48,
      yaw,
      pitch: 0.56,
      distance: 15.6,
      captionKey: sec < 23.95 ? 'demo.caption_cache_supply' : 'demo.caption_cache_open'
    };
  }

  // ── SCENE 5 (27.4 – 37.2s): Fiber-Optic FPV Down Open Bakhmut Avenue -> Clean BDA! ──
  const localSec5 = sec - 27.4;
  const corr = demo.fpvCorridor || {
    fromX: demo.fpvCenterTargetPos?.x ?? 9,
    fromY: Math.min((state?.height || 14) - 3, (demo.fpvCenterTargetPos?.y ?? 7) + 4),
    toX: demo.fpvCenterTargetPos?.x ?? 9,
    toY: demo.fpvCenterTargetPos?.y ?? 7
  };
  const tgt3Pos = resolvePos(demo.scene3TankId, { x: corr.toX, y: corr.toY });
  const flyU = smoothstep(27.4, 31.1, sec);
  const clamped5 = clampDemoUrbanFocus(state, lerp(corr.fromX, tgt3Pos.x, flyU), lerp(corr.fromY, tgt3Pos.y, flyU));
  const yaw = baseYaws[4] + localSec5 * DEMO_MAX_DRIFT_RAD_PER_SEC * 0.85;
  return {
    sceneIdx: 4,
    sceneNumber: 5,
    sceneShortKey: 'demo.scene_short_5',
    transitionAlpha,
    focusKind: 'fpv',
    focusEntityId: tgt3Pos.uid ?? 'fpv_chase_5',
    targetX: clamped5.x,
    targetY: clamped5.y,
    targetElev: lerp(1.05, 0.48, flyU),
    yaw,
    pitch: 0.55,
    distance: 14.0,
    captionKey: 'demo.caption_5'
  };
}

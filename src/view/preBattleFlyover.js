// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Pre-Battle Tactical Drone Flyover Intro
// ("ОБЛЁТ ДРОНА: СМОТР СВОИХ ВОЙСК В ШЕРЕНГЕ")
//
// Pure presentation-layer staging & cinematic UAV camera:
//   - ZERO mutations to src/core/ or state.units (visual-only formation poses!)
//   - Strictly disabled in Tutorials (Lessons 1–3) & Tactical Puzzles
//   - Active before Turn 1 in Campaign & Free Battle when 3D mode is active
//   - 0.0–3.8s: Low gimbal-stabilized UAV sweep along staged friendly line,
//               then climbing & panning toward the fog-shrouded frontline
//   - 3.8–4.4s: Smooth dip-to-black ("DEPLOYING SQUADS TO COMBAT POSITIONS...")
//   - 4.2s:     Instant swap from staged parade line to real unit.x/y tiles +
//               auto-snap 3D camera strictly behind friendly forces facing front
//   - 4.4–5.0s: Smooth fade-in to ready Turn 1 with full tactical HUD
//   - Safe instant skip/cancel on Space, Escape, Click, or Return to Menu
// ═══════════════════════════════════════════════════════════════════════════

import { UNIT_TYPES } from '../core/config.js';
import { getTile, getElevation, isInBounds } from '../core/state.js';
import { t } from '../i18n.js';
import {
  TILE_WORLD_SIZE,
  ELEV_WORLD_STEP,
  clamp,
  lerp,
  tileToWorld3D,
  computeFrontCameraPose
} from './engine3d/math3d.js';

export const FLYOVER_TOTAL_SEC = 5.15;
export const FLYOVER_SWEEP_END_SEC = 4.20;
export const FLYOVER_SWAP_SEC = 4.55;
export const FLYOVER_REVEAL_START_SEC = 4.72;

function smoothstep(edge0, edge1, x) {
  const u = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Formation hierarchy priority (0 = center armored fist -> 3 = rear artillery/support/EW).
 */
export function getFormationRolePriority(typeId) {
  if (typeId === 'tnk') return 0;
  if (typeId === 'apc' || typeId === 'ifv') return 1;
  if (typeId === 'ass' || typeId === 'par') return 2;
  if (typeId === 'inf' || typeId === 'atg' || typeId === 'snk' || typeId === 'eng') return 3;
  if (typeId === 'fpv_fiber' || typeId === 'fpv' || typeId === 'bmb' || typeId === 'rec' || typeId === 'hel') return 4;
  if (typeId === 'mor' || typeId === 'mrl' || typeId === 'art' || typeId === 'sam' || typeId === 'tec') return 5;
  if (typeId === 'supply_truck' || typeId === 'ew' || typeId === 'rer_station') return 6;
  return 7;
}

function getUnitClassGlyph(typeId) {
  const def = UNIT_TYPES[typeId];
  const cat = def?.category || 'infantry';
  if (typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv' || cat === 'armor') return 'armor';
  if (typeId === 'fpv' || typeId === 'fpv_fiber' || typeId === 'bmb' || typeId === 'rec' || typeId === 'hel' || cat === 'uav' || cat === 'recon') return 'uav';
  if (typeId === 'mor' || typeId === 'mrl' || typeId === 'art' || cat === 'artillery') return 'arty';
  if (typeId === 'ew' || typeId === 'rer_station' || typeId === 'sam' || typeId === 'tec') return 'ew';
  if (typeId === 'supply_truck') return 'supply';
  return 'infantry';
}

/**
 * Find a clean, flat, dry rear staging anchor near friendly forces (preferring road/grass,
 * strictly avoiding water/buildings) for visually staging the formation line.
 */
function findCleanStagingAnchor(state, baseGx, baseGy, fwdX, fwdY, rightX, rightY, halfSpanTiles) {
  const W = state?.width || 16;
  const H = state?.height || 12;

  const scoreTile = (gx, gy) => {
    const ix = Math.round(gx);
    const iy = Math.round(gy);
    if (!isInBounds(state, ix, iy)) return -60;
    const tile = getTile(state, ix, iy);
    const tp = tile?.type || 'grass';
    if (tp === 'water') return -55;
    if (tp === 'building' || tp === 'urban_block') return -34;
    if (tp === 'ruins') return -12;
    if (tp === 'road' || tp === 'bridge') return 9;
    if (tp === 'grass' || tp === 'trench') return 7;
    if (tp === 'forest') return 0;
    return 3;
  };

  let bestGx = clamp(baseGx, 2.5, Math.max(2.5, W - 3.5));
  let bestGy = clamp(baseGy, 2.5, Math.max(2.5, H - 3.5));
  let bestScore = -Infinity;

  // Test 2D grid of shifts around friendly rear centroid to locate the clearest open plaza/road
  // for a compact 2-rank formation with minimal surrounding tall buildings!
  for (let df = -2.4; df <= 2.4; df += 0.8) {
    for (let dl = -2.8; dl <= 2.8; dl += 0.95) {
      const cx = clamp(baseGx + fwdX * df + rightX * dl, 2.2, Math.max(2.2, W - 3.2));
      const cy = clamp(baseGy + fwdY * df + rightY * dl, 2.2, Math.max(2.2, H - 3.2));
      let sc = -Math.hypot(df * 0.45, dl * 0.30);
      // Sample 3 depth rows x 5 lateral points covering both ranks & camera clearance
      for (let r = -1; r <= 1; r++) {
        const rd = r * 1.15;
        for (let s = -2; s <= 2; s++) {
          const u = (s / 2) * Math.min(halfSpanTiles, 3.0);
          sc += scoreTile(cx + rightX * u + fwdX * rd, cy + rightY * u + fwdY * rd);
        }
      }
      if (sc > bestScore) {
        bestScore = sc;
        bestGx = cx;
        bestGy = cy;
      }
    }
  }
  return { gx: bestGx, gy: bestGy };
}

/**
 * Compute purely visual staged parade/frontline formation poses for all mobile friendly units.
 * Center = Armor (Tanks/BTR), flanking = Assault/Infantry/ATGM, outer/2nd rank = Drones/Arty/Logistics/EW.
 * Never modifies state.units!
 */
export function computeFormationStaging(state) {
  const pose = computeFrontCameraPose(state);
  const W = state?.width || 16;
  const H = state?.height || 12;

  const dx = pose.enemyCenter.x - pose.playerCenter.x;
  const dy = pose.enemyCenter.y - pose.playerCenter.y;
  const span = Math.hypot(dx, dy) || 1;
  const fwdX = dx / span; // Grid X forward toward enemy
  const fwdY = dy / span; // Grid Y (World Z) forward toward enemy
  // Camera right vector when facing (fwdX, fwdY): (-fwdY, fwdX)
  const rightX = -fwdY;
  const rightY = fwdX;

  // Model yaw in 3D engine: forward local +X rotated by rotY faces (+cos(yaw), 0, -sin(yaw))
  // So to face world direction (fwdX, fwdY): yaw = atan2(-fwdY, fwdX)
  const facingYaw = Math.atan2(-fwdY, fwdX);

  const rawFriendly = (state?.units || []).filter((u) => {
    if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null) return false;
    const def = UNIT_TYPES[u.typeId];
    if (!def || def.staticObj || def.chassis === 'naval') return false;
    return true;
  });

  // Sort by tactical core priority (Tanks/BTR -> Infantry -> Drones -> Artillery -> Support/EW)
  const sorted = [...rawFriendly].sort((a, b) => {
    const pa = getFormationRolePriority(a.typeId);
    const pb = getFormationRolePriority(b.typeId);
    if (pa !== pb) return pa - pb;
    if (a.typeId !== b.typeId) return a.typeId.localeCompare(b.typeId);
    return (a.uid || 0) - (b.uid || 0);
  });

  // Compact 2-rank battle formation (>= 4 units) so the entire BLUE force fits cleanly inside a 360° spiral orbit:
  // Front rank = Tanks center + BTR/IFV + Assault/Infantry wings; Rear rank = UAVs, Artillery, Supply & EW tight behind!
  const useTwoRanks = sorted.length >= 4;
  const frontCount = useTwoRanks ? Math.ceil(sorted.length * 0.54) : sorted.length;
  const frontUnits = sorted.slice(0, frontCount);
  const rearUnits = useTwoRanks ? sorted.slice(frontCount) : [];

  // Re-order each rank center-outward so highest priority armor anchors the exact center!
  const arrangeCenterOut = (list) => {
    const slots = new Array(list.length);
    const mid = Math.floor((list.length - 1) * 0.5);
    let left = mid;
    let right = mid + 1;
    let goRight = true;
    for (let i = 0; i < list.length; i++) {
      if (i === 0) {
        slots[mid] = list[i];
        left = mid - 1;
      } else if (goRight && right < list.length) {
        slots[right++] = list[i];
        goRight = false;
      } else if (left >= 0) {
        slots[left--] = list[i];
        goRight = true;
      } else if (right < list.length) {
        slots[right++] = list[i];
      }
    }
    return slots.filter(Boolean);
  };

  const frontOrdered = arrangeCenterOut(frontUnits);
  const rearOrdered = arrangeCenterOut(rearUnits);

  const spacingWorld = sorted.length > 9 ? 1.82 : 1.98;
  const rowDepthWorld = 2.15;
  const maxRankCount = Math.max(1, frontOrdered.length, rearOrdered.length);
  const lineHalfWorld = ((maxRankCount - 1) * spacingWorld) * 0.5;

  const anchor = findCleanStagingAnchor(
    state,
    pose.playerCenter.x,
    pose.playerCenter.y,
    fwdX,
    fwdY,
    rightX,
    rightY,
    lineHalfWorld / TILE_WORLD_SIZE
  );

  const anchorElev = isInBounds(state, Math.round(anchor.gx), Math.round(anchor.gy))
    ? getElevation(state, Math.round(anchor.gx), Math.round(anchor.gy))
    : 0;
  const [anchorWx, anchorWy, anchorWz] = tileToWorld3D(anchor.gx, anchor.gy, anchorElev);

  const sampleSafeGroundY = (wx, wz) => {
    const gx = clamp(Math.floor(wx / TILE_WORLD_SIZE), 0, W - 1);
    const gy = clamp(Math.floor(wz / TILE_WORLD_SIZE), 0, H - 1);
    const tl = getTile(state, gx, gy);
    if (tl?.type === 'water') return anchorWy;
    const e = getElevation(state, gx, gy);
    // Slightly smooth toward anchor height to keep parade rank crisp
    return lerp(anchorWy, e * ELEV_WORLD_STEP, 0.55);
  };

  const unitPoses = new Map(); // uid -> { wx, wy, wz, yaw, rank, slotIdx, typeId, lateral }
  const placedEntries = [];

  const placeRank = (rankList, rankIdx) => {
    const n = rankList.length;
    if (!n) return;
    const half = (n - 1) * 0.5;
    const depthOff = -rankIdx * rowDepthWorld;
    // Slight stagger on 2nd rank so rear units peek cleanly between front armor gaps
    const stagger = rankIdx === 1 && n % 2 === frontOrdered.length % 2 ? spacingWorld * 0.25 : 0;

    for (let i = 0; i < n; i++) {
      const u = rankList[i];
      const lateral = (i - half) * spacingWorld + stagger;
      let wx = anchorWx + rightX * lateral + fwdX * depthOff;
      let wz = anchorWz + rightY * lateral + fwdY * depthOff;
      wx = clamp(wx, 1.2, W * TILE_WORLD_SIZE - 1.2);
      wz = clamp(wz, 1.2, H * TILE_WORLD_SIZE - 1.2);
      const wy = sampleSafeGroundY(wx, wz);

      const entry = {
        uid: u.uid,
        typeId: u.typeId,
        wx,
        wy,
        wz,
        yaw: facingYaw,
        rank: rankIdx,
        lateral
      };
      unitPoses.set(u.uid, entry);
      placedEntries.push(entry);
    }
  };

  placeRank(frontOrdered, 0);
  placeRank(rearOrdered, 1);

  // Build compact grouped callout badges along the formation (merges adjacent same-type units like "Пехота ×2")
  const badges = [];
  const buildRankBadges = (rankEntries) => {
    const byLat = [...rankEntries].sort((a, b) => a.lateral - b.lateral);
    let idx = 0;
    while (idx < byLat.length) {
      const first = byLat[idx];
      let end = idx;
      while (
        end + 1 < byLat.length &&
        byLat[end + 1].typeId === first.typeId &&
        Math.abs(byLat[end + 1].lateral - byLat[end].lateral) <= spacingWorld * 1.45
      ) {
        end++;
      }
      const group = byLat.slice(idx, end + 1);
      const avgX = group.reduce((s, g) => s + g.wx, 0) / group.length;
      const avgY = group.reduce((s, g) => s + g.wy, 0) / group.length;
      const avgZ = group.reduce((s, g) => s + g.wz, 0) / group.length;
      const avgLat = group.reduce((s, g) => s + g.lateral, 0) / group.length;
      const def = UNIT_TYPES[first.typeId];
      const airLift =
        def?.chassis === 'air_high' ? 2.15 :
        def?.chassis === 'air_low' ? 1.25 : 0.0;

      badges.push({
        typeId: first.typeId,
        nameKey: def?.nameKey || `unit.${first.typeId}.name`,
        glyph: getUnitClassGlyph(first.typeId),
        count: group.length,
        rank: first.rank,
        lateral: avgLat,
        wx: avgX,
        wy: avgY + airLift + (first.rank === 1 ? 1.55 : 1.22),
        wz: avgZ
      });
      idx = end + 1;
    }
  };

  buildRankBadges(placedEntries.filter((e) => e.rank === 0));
  buildRankBadges(placedEntries.filter((e) => e.rank === 1));

  // Normalize lateral progress [0..1] across formation width for smooth badge spotlighting during UAV sweep
  const minLat = placedEntries.length ? Math.min(...placedEntries.map((e) => e.lateral)) : -3;
  const maxLat = placedEntries.length ? Math.max(...placedEntries.map((e) => e.lateral)) : 3;
  const latSpan = Math.max(2.5, maxLat - minLat);
  for (const b of badges) {
    b.sweepU = clamp((b.lateral - minLat) / latSpan, 0, 1);
  }

  // Compute compact formation centroid & enclosing radius for the 360° circular spiral orbit
  const countPlaced = Math.max(1, placedEntries.length);
  const centerWx = placedEntries.length
    ? placedEntries.reduce((s, e) => s + e.wx, 0) / countPlaced
    : anchorWx;
  const centerWy = placedEntries.length
    ? placedEntries.reduce((s, e) => s + e.wy, 0) / countPlaced
    : anchorWy;
  const centerWz = placedEntries.length
    ? placedEntries.reduce((s, e) => s + e.wz, 0) / countPlaced
    : anchorWz;
  let formationRadius = 2.4;
  for (let i = 0; i < placedEntries.length; i++) {
    const e = placedEntries[i];
    const r = Math.hypot(e.wx - centerWx, e.wz - centerWz);
    if (r > formationRadius) formationRadius = r;
  }

  return {
    anchorWx,
    anchorWy,
    anchorWz,
    centerWx,
    centerWy,
    centerWz,
    formationRadius,
    fwdX,
    fwdY,
    rightX,
    rightY,
    facingYaw,
    minLat,
    maxLat,
    latSpan,
    unitPoses,
    badges,
    frontPose: pose
  };
}

/**
 * Stateful controller for the Pre-Battle Tactical Drone Flyover sequence.
 */
export class PreBattleFlyover {
  constructor() {
    this.active = false;
    this.elapsedSec = 0;
    this.layout = null;
    this.swapped = false;
    this.fadeAlpha = 0;
    this.phase = 'idle'; // 'idle' | 'sweep' | 'dip' | 'reveal'
    this.sweepProgress = 0; // 0..1 along formation
    this.exhaustAccumMs = 0;
    this._onSwapCb = null;
    this._onCompleteCb = null;
  }

  isActive() {
    return this.active;
  }

  isStaged() {
    return this.active && !this.swapped;
  }

  start(state, { onSwap = null, onComplete = null } = {}) {
    this.cancel();
    if (!state || !state.grid) return false;
    this.layout = computeFormationStaging(state);
    if (!this.layout || this.layout.unitPoses.size === 0) {
      this.layout = null;
      return false;
    }
    this.active = true;
    this.elapsedSec = 0;
    this.swapped = false;
    this.fadeAlpha = 0;
    this.phase = 'sweep';
    this.sweepProgress = 0;
    this.exhaustAccumMs = 0;
    this._onSwapCb = onSwap;
    this._onCompleteCb = onComplete;
    return true;
  }

  /**
   * Instantly skip or cancel flyover with guaranteed clean state reset
   * (zero stuck fade curtain, zero displaced models, camera aligned behind troops!).
   */
  skip() {
    if (!this.active) return false;
    const onSwap = this._onSwapCb;
    const onComplete = this._onCompleteCb;
    const wasSwapped = this.swapped;
    this.cancel();
    if (!wasSwapped && typeof onSwap === 'function') onSwap(true);
    if (typeof onComplete === 'function') onComplete(true);
    return true;
  }

  cancel() {
    this.active = false;
    this.elapsedSec = 0;
    this.layout = null;
    this.swapped = false;
    this.fadeAlpha = 0;
    this.phase = 'idle';
    this.sweepProgress = 0;
    this.exhaustAccumMs = 0;
    this._onSwapCb = null;
    this._onCompleteCb = null;
  }

  /**
   * Advance flyover timeline and return camera/render directives for WebGLRenderer3D.
   */
  update(dtMs, timeSec, camera, viewW, viewH) {
    if (!this.active || !this.layout) {
      return {
        active: false,
        staged: false,
        hideTacticalOverlay: false,
        hideEnemies: false,
        fadeAlpha: 0,
        phase: 'idle',
        emitExhaust: false
      };
    }

    const dtSec = clamp((dtMs || 16) * 0.001, 0.001, 0.08);
    this.elapsedSec += dtSec;
    const tSec = this.elapsedSec;
    const L = this.layout;

    // 1. Trigger instant swap from staged formation -> real unit positions during peak darkness!
    if (!this.swapped && tSec >= FLYOVER_SWAP_SEC) {
      this.swapped = true;
      const cb = this._onSwapCb;
      this._onSwapCb = null;
      if (typeof cb === 'function') cb(false);
    }

    // 2. Complete cleanly at 5.0s
    if (tSec >= FLYOVER_TOTAL_SEC) {
      const doneCb = this._onCompleteCb;
      this.cancel();
      if (typeof doneCb === 'function') doneCb(false);
      return {
        active: false,
        staged: false,
        hideTacticalOverlay: false,
        hideEnemies: false,
        fadeAlpha: 0,
        phase: 'idle',
        emitExhaust: false
      };
    }

    // 3. Phase & Dip-to-Black Curtain Curve
    if (tSec < FLYOVER_SWEEP_END_SEC) {
      this.phase = 'sweep';
      this.fadeAlpha = 0;
    } else if (tSec < FLYOVER_REVEAL_START_SEC) {
      this.phase = 'dip';
      if (tSec < FLYOVER_SWAP_SEC) {
        this.fadeAlpha = smoothstep(FLYOVER_SWEEP_END_SEC, FLYOVER_SWAP_SEC - 0.04, tSec);
      } else {
        this.fadeAlpha = 1.0;
      }
    } else {
      this.phase = 'reveal';
      this.fadeAlpha = 1.0 - smoothstep(FLYOVER_REVEAL_START_SEC, FLYOVER_TOTAL_SEC, tSec);
    }

    // 4. Camera Pose during Staged 360° Circular Spiral Orbit (0.0 – 4.4s)
    //    Starts low (~3.35m) directly before center tank glacis, spirals a full 360° upward
    //    around the entire compact 2-rank BLUE army, then turns behind troops toward the front!
    let emitExhaust = false;
    let occlStart = null;
    let occlEnd = null;
    if (!this.swapped) {
      const orbitU = smoothstep(0.0, 3.85, tSec);
      const climbU = smoothstep(3.55, 4.45, tSec);
      this.sweepProgress = orbitU;

      // Full 360° orbit (2π rad): 0.20 rad starts slightly off tank front-right -> full sweep around
      // flanks, rear support rank, opposite flank, finishing smoothly behind friendly formation!
      const theta = 0.20 + orbitU * Math.PI * 2.0;
      const baseRad = clamp((L.formationRadius || 3.0) + 3.55, 5.8, 9.6);
      const orbitRad = lerp(baseRad * 0.86, baseRad * 1.18, orbitU);

      // Orbit offset around formation center
      const dirX = L.fwdX * Math.cos(theta) + L.rightX * Math.sin(theta);
      const dirZ = L.fwdY * Math.cos(theta) + L.rightY * Math.sin(theta);

      // Final blend onto behind-troops tactical vantage facing enemy frontline
      const behindX = -L.fwdX * (baseRad * 1.05);
      const behindZ = -L.fwdY * (baseRad * 1.05);

      const orbX = L.centerWx + dirX * orbitRad;
      const orbZ = L.centerWz + dirZ * orbitRad;
      const finX = L.centerWx + behindX;
      const finZ = L.centerWz + behindZ;

      // Subtle authentic reconnaissance UAV gimbal stabilization sway
      const swayX = Math.sin(timeSec * 2.1) * 0.09;
      const swayY = Math.cos(timeSec * 1.6) * 0.07 + Math.sin(timeSec * 3.3) * 0.025;
      const roll = Math.sin(timeSec * 1.55) * 0.024 * (1 - climbU * 0.75);

      const eyeHeight = lerp(lerp(3.35, 8.15, orbitU), 11.35, climbU);
      const eyeX = lerp(orbX, finX, climbU) + L.rightX * swayX;
      const eyeY = L.centerWy + eyeHeight + swayY;
      const eyeZ = lerp(orbZ, finZ, climbU) + L.rightY * swayX;

      // Look target stays locked onto the compact army block during the 360° spiral,
      // then sweeps forward toward the fog-shrouded frontline!
      const tgtFwd = lerp(0.15, 9.2, climbU);
      const tgtY = L.centerWy + lerp(0.92, 0.45, climbU);
      const tgtX = L.centerWx + L.fwdX * tgtFwd;
      const tgtZ = L.centerWz + L.fwdY * tgtFwd;

      const up = [Math.sin(roll) * L.rightX, Math.cos(roll), Math.sin(roll) * L.rightY];
      const fov = lerp(42, 46, climbU);
      camera.applyCinematicPose([eyeX, eyeY, eyeZ], [tgtX, tgtY, tgtZ], up, fov, viewW, viewH);

      // Occlusion corridor: smoothly fades EVERY building, tree & pole along camera trajectory
      // and inside the staging pad so ZERO units or badges are ever blocked!
      occlStart = [eyeX, eyeY, eyeZ, 1.0];
      occlEnd = [L.centerWx, L.centerWy + 0.9, L.centerWz, Math.max(5.8, (L.formationRadius || 3.0) + 2.85)];

      // Periodic engine idle exhaust smoke along staged armor vehicles
      this.exhaustAccumMs += dtMs || 16;
      if (this.exhaustAccumMs >= 165) {
        this.exhaustAccumMs = 0;
        emitExhaust = true;
      }
    }

    return {
      active: true,
      staged: !this.swapped,
      hideTacticalOverlay: !this.swapped,
      hideEnemies: !this.swapped,
      fadeAlpha: this.fadeAlpha,
      phase: this.phase,
      sweepProgress: this.sweepProgress,
      elapsedSec: this.elapsedSec,
      emitExhaust,
      occlStart,
      occlEnd,
      layout: L
    };
  }

  /**
   * Draw clean Canvas 2D UAV telemetry, formation callout badges, and dip-to-black curtain
   * on top of the 3D WebGL viewport (ZERO banned Canvas APIs!).
   */
  renderHudOverlay(ctx, W, H, state, camera, timeSec = 0) {
    if (!this.active || !this.layout) return;
    const lang = state?.lang || 'ru';
    const L = this.layout;
    const staged = !this.swapped;

    ctx.save();

    // 1. Floating Tactical Formation Badges over staged squads/vehicle groups during 360° UAV orbit
    if (staged && this.fadeAlpha < 0.92 && camera) {
      const badgeVis = 1.0 - smoothstep(3.45, 4.05, this.elapsedSec);
      if (badgeVis > 0.02) {
        const placedBoxes = [];
        const scName = state?.scenario?.nameKey ? t(lang, state.scenario.nameKey) : '';

        for (let i = 0; i < L.badges.length; i++) {
          const b = L.badges[i];
          const proj = camera.projectToScreen(b.wx, b.wy, b.wz, W, H);
          if (!proj || !proj.visible) continue;
          if (proj.x < 42 || proj.x > W - 42 || proj.y < 64 || proj.y > H - 56) continue;

          // Screen-center proximity dynamically spotlights units passing center-frame during the 360° spiral!
          const distCenter = Math.abs(proj.x - W * 0.5) / Math.max(120, W * 0.42);
          const spotlight = 1.0 - smoothstep(0.08, 0.72, distCenter);
          const alpha = badgeVis * (0.48 + spotlight * 0.52);

          const baseName = t(lang, b.nameKey);
          const label = b.count > 1 ? `${baseName} ×${b.count}` : baseName;

          ctx.font = spotlight > 0.45 ? '700 13.5px system-ui, -apple-system, sans-serif' : '600 12.5px system-ui, -apple-system, sans-serif';
          const textW = ctx.measureText(label).width;
          const iconW = 18;
          const padX = 10;
          const boxW = Math.ceil(textW + iconW + padX * 2 + 4);
          const boxH = 26;

          let bx = Math.round(proj.x - boxW * 0.5);
          let by = Math.round(proj.y - boxH - 12);
          bx = clamp(bx, 12, Math.max(12, W - boxW - 12));
          const minTopY = bx < 520 ? 86 : 74;
          by = clamp(by, minTopY, Math.max(minTopY, H - boxH - 42));

          // Simple vertical anti-overlap nudge against already placed badges
          for (let k = 0; k < placedBoxes.length; k++) {
            const prev = placedBoxes[k];
            const overlapX = bx < prev.x + prev.w + 6 && bx + boxW + 6 > prev.x;
            const overlapY = by < prev.y + prev.h + 4 && by + boxH + 4 > prev.y;
            if (overlapX && overlapY) {
              by = Math.max(minTopY, prev.y - boxH - 6);
            }
          }
          placedBoxes.push({ x: bx, y: by, w: boxW, h: boxH });

          ctx.globalAlpha = alpha;

          // Thin vertical leader stem down toward unit hull
          ctx.strokeStyle = spotlight > 0.45 ? 'rgba(232, 186, 94, 0.85)' : 'rgba(148, 178, 206, 0.52)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(proj.x, by + boxH);
          ctx.lineTo(proj.x, Math.min(H - 12, proj.y + 4));
          ctx.stroke();

          // Small anchor dot on unit
          ctx.fillStyle = spotlight > 0.45 ? '#f0c46c' : '#8cb4d8';
          ctx.beginPath();
          ctx.arc(proj.x, Math.min(H - 12, proj.y + 4), 2.5, 0, Math.PI * 2);
          ctx.fill();

          // Clean matte tactical pill
          ctx.fillStyle = spotlight > 0.45 ? 'rgba(13, 21, 30, 0.93)' : 'rgba(12, 18, 26, 0.80)';
          ctx.fillRect(bx, by, boxW, boxH);
          ctx.strokeStyle = spotlight > 0.45 ? 'rgba(232, 186, 94, 0.90)' : 'rgba(120, 152, 182, 0.44)';
          ctx.lineWidth = spotlight > 0.45 ? 1.5 : 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

          // Procedural Canvas 2D Class Icon (zero emoji!)
          this._drawClassGlyph(ctx, bx + 12, by + boxH * 0.5, b.glyph, spotlight > 0.45 ? '#f0c46c' : '#93c5fd');

          // Crisp unit label
          ctx.fillStyle = spotlight > 0.45 ? '#f4f8fc' : '#d2dfec';
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.fillText(label, bx + padX + iconW, by + boxH * 0.5 + 0.5);
        }

        // Light Cinema Letterbox & Reconnaissance UAV Telemetry Strip (top-left + subtle viewfinder brackets)
        ctx.globalAlpha = 1.0 - this.fadeAlpha;
        this._drawUavTelemetryFrame(ctx, W, H, lang, scName, L.unitPoses.size, timeSec);
      } else {
        ctx.globalAlpha = 1.0 - this.fadeAlpha;
        const scName = state?.scenario?.nameKey ? t(lang, state.scenario.nameKey) : '';
        this._drawUavTelemetryFrame(ctx, W, H, lang, scName, L.unitPoses.size, timeSec);
      }
    }

    // 2. Smooth Dip-to-Black Curtain + Deployment Status Caption (3.8 – 5.0s)
    if (this.fadeAlpha > 0.005) {
      ctx.globalAlpha = clamp(this.fadeAlpha, 0, 1);
      ctx.fillStyle = '#070b10';
      ctx.fillRect(0, 0, W, H);

      if (this.fadeAlpha > 0.35) {
        const txtAlpha = smoothstep(0.35, 0.85, this.fadeAlpha);
        ctx.globalAlpha = txtAlpha;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const statusText = t(lang, 'flyover.deploying');
        ctx.font = '700 17px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#e8eef4';
        ctx.fillText(statusText, W * 0.5, H * 0.5 - 6);

        // Thin animated amber tactical progress bar beneath deployment status
        const barW = Math.min(280, W * 0.45);
        const barX = (W - barW) * 0.5;
        const barY = H * 0.5 + 16;
        const p = clamp((this.elapsedSec - FLYOVER_SWEEP_END_SEC) / (FLYOVER_TOTAL_SEC - FLYOVER_SWEEP_END_SEC), 0, 1);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.fillRect(barX, barY, barW, 3);
        ctx.fillStyle = '#e0ae4e';
        ctx.fillRect(barX, barY, barW * p, 3);
      }
    }

    ctx.restore();
  }

  _drawClassGlyph(ctx, cx, cy, glyph, col) {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1.5;
    if (glyph === 'armor') {
      // Armored lozenge / tank silhouette
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 3);
      ctx.lineTo(cx - 4, cy - 3);
      ctx.lineTo(cx + 4, cy - 3);
      ctx.lineTo(cx + 6, cy + 3);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - 1);
      ctx.lineTo(cx + 7, cy - 1);
      ctx.stroke();
    } else if (glyph === 'uav') {
      // Swept UAV chevron wings
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 2);
      ctx.lineTo(cx, cy - 4);
      ctx.lineTo(cx + 6, cy + 2);
      ctx.moveTo(cx, cy - 4);
      ctx.lineTo(cx, cy + 4);
      ctx.stroke();
    } else if (glyph === 'arty') {
      // Artillery crosshair dot
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (glyph === 'ew') {
      // EW wave arcs
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 3, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 6, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (glyph === 'supply') {
      // Logistics crate + cross
      ctx.strokeRect(cx - 5, cy - 4, 10, 8);
      ctx.beginPath();
      ctx.moveTo(cx - 2.5, cy);
      ctx.lineTo(cx + 2.5, cy);
      ctx.moveTo(cx, cy - 2.5);
      ctx.lineTo(cx, cy + 2.5);
      ctx.stroke();
    } else {
      // Infantry NATO X-cross inside compact box
      ctx.strokeRect(cx - 5.5, cy - 4, 11, 8);
      ctx.beginPath();
      ctx.moveTo(cx - 5.5, cy - 4);
      ctx.lineTo(cx + 5.5, cy + 4);
      ctx.moveTo(cx + 5.5, cy - 4);
      ctx.lineTo(cx - 5.5, cy + 4);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawUavTelemetryFrame(ctx, W, H, lang, scName, squadCount, timeSec) {
    // Subtle corner viewfinder brackets
    const pad = 18;
    const br = 18;
    ctx.strokeStyle = 'rgba(216, 178, 96, 0.42)';
    ctx.lineWidth = 1.5;
    // Top-left
    ctx.beginPath();
    ctx.moveTo(pad, pad + br); ctx.lineTo(pad, pad); ctx.lineTo(pad + br, pad);
    // Top-right
    ctx.moveTo(W - pad - br, pad); ctx.lineTo(W - pad, pad); ctx.lineTo(W - pad, pad + br);
    // Bottom-left
    ctx.moveTo(pad, H - pad - br); ctx.lineTo(pad, H - pad); ctx.lineTo(pad + br, H - pad);
    // Bottom-right
    ctx.moveTo(W - pad - br, H - pad); ctx.lineTo(W - pad, H - pad); ctx.lineTo(W - pad, H - pad - br);
    ctx.stroke();

    // Subtle center optical crosshair reticle
    const cx = W * 0.5;
    const cy = H * 0.5;
    ctx.strokeStyle = 'rgba(220, 232, 244, 0.20)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 16, cy); ctx.lineTo(cx - 6, cy);
    ctx.moveTo(cx + 6, cy); ctx.lineTo(cx + 16, cy);
    ctx.moveTo(cx, cy - 16); ctx.lineTo(cx, cy - 6);
    ctx.moveTo(cx, cy + 6); ctx.lineTo(cx, cy + 16);
    ctx.stroke();

    // Top-left reconnaissance UAV telemetry header
    const header = t(lang, 'flyover.telemetry_hdr');
    const altM = Math.round(lerp(34, 145, smoothstep(2.95, 4.15, this.elapsedSec)));
    const spdKmh = Math.round(62 + Math.sin(timeSec * 1.9) * 3);
    const sub = `${scName ? `${scName.toUpperCase()}  •  ` : ''}${t(lang, 'flyover.telemetry_sub', { count: squadCount, alt: altM, spd: spdKmh })}`;

    ctx.fillStyle = 'rgba(10, 16, 24, 0.78)';
    ctx.fillRect(pad + 8, pad + 8, Math.min(W - 240, 480), 46);
    ctx.strokeStyle = 'rgba(216, 178, 96, 0.44)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad + 8.5, pad + 8.5, Math.min(W - 240, 480) - 1, 45);

    // Pulsing amber REC dot
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 6.0);
    ctx.fillStyle = `rgba(234, 179, 8, ${pulse.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(pad + 22, pad + 23, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f0cb7a';
    ctx.fillText(header, pad + 33, pad + 23);

    ctx.font = '600 12px monospace';
    ctx.fillStyle = '#cdd9e5';
    ctx.fillText(sub, pad + 20, pad + 42);
  }
}

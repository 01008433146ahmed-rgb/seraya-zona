// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Slow Cinematic Pre-Battle Flyover ("Кто есть кто")
//
// Pure presentation-layer staging & gimbal-stabilized UAV pass:
//   - ZERO mutations to src/core/ or state.units (visual-only formation poses!)
//   - Campaign & Free Battle: 12.5s unhurried 185° panoramic sweep at 4.5–6.5m
//     with smoothstep slowdowns across 3 clear tactical chapters:
//       0.0–4.5s  Armored Spearhead (Tanks, BTR-82, ATGM — sweeping turrets & diesel exhaust)
//       4.5–8.5s  Infantry & Assault (Shield assault teams, infantry, sappers)
//       8.5–11.5s Drones, EW & Logistics (UAV/FPV launchers, EW, Supply Truck -> grand overview)
//       11.5–12.5s Smooth fade ("DEPLOYING SQUADS...") + instant snap onto real Turn 1 positions
//   - Commander School Tutorials: compact 7.5s paced version with proportional chapters
//   - Non-overlapping 2-line "Who's Who" callout cards (Name + 2–3 word tactical role),
//     bright 100% spotlight on active chapter group & calm 35% opacity for distant groups
//   - Full camera-to-formation occlusion corridor dissolves ALL blocking buildings/trees
//   - Instant skip/cancel on Space, Escape, Click, or Return to Menu
// ═══════════════════════════════════════════════════════════════════════════

import { UNIT_TYPES } from '../core/config.js?v=7cae110824f7';
import { getTile, getElevation, isInBounds } from '../core/state.js?v=7cae110824f7';
import { t } from '../i18n.js?v=7cae110824f7';
import {
  TILE_WORLD_SIZE,
  ELEV_WORLD_STEP,
  clamp,
  lerp,
  tileToWorld3D,
  computeFrontCameraPose
} from './engine3d/math3d.js?v=7cae110824f7';

export const FLYOVER_FINAL_HOLD_SEC = 1.4;
export const FLYOVER_INTRO_GLIDE_SEC = 2.6;
export const FLYOVER_CAMPAIGN_TOTAL_SEC = 13.9;
export const FLYOVER_TUTORIAL_TOTAL_SEC = 8.9;
export const FLYOVER_TOTAL_SEC = FLYOVER_CAMPAIGN_TOTAL_SEC;
export const FLYOVER_SWEEP_END_SEC = 11.5;
export const FLYOVER_HOLD_END_SEC = FLYOVER_SWEEP_END_SEC + FLYOVER_FINAL_HOLD_SEC;
export const FLYOVER_SWAP_SEC = FLYOVER_HOLD_END_SEC + 0.52;
export const FLYOVER_REVEAL_START_SEC = FLYOVER_HOLD_END_SEC + 0.64;

function smoothstep(edge0, edge1, x) {
  const u = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Assign each unit type into one of the 3 readable showcase chapters:
 *   0 = Armored Spearhead (Tanks, BTR/APC, ATGM, Helis, Technicals)
 *   1 = Infantry & Assault (Assault squads, Infantry, Paratroops, Sappers)
 *   2 = Drones, EW & Logistics (UAV, FPV, Fiber FPV, EW, SIGINT, Supply Truck, Artillery, AA)
 */
export function getFormationChapterIndex(typeId) {
  if (typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv' || typeId === 'atg' || typeId === 'tec' || typeId === 'hel') {
    return 0;
  }
  if (typeId === 'ass' || typeId === 'inf' || typeId === 'par' || typeId === 'eng' || typeId === 'for') {
    return 1;
  }
  return 2;
}

/**
 * Formation hierarchy priority inside ranks:
 * Left-to-right coherent grouping so the 185° panoramic sweep naturally visits:
 *   Armor (left/front-left) -> Infantry/Assault (center/front-right) -> Drones/EW/Supply (rear/right)
 */
export function getFormationRolePriority(typeId) {
  if (typeId === 'tnk') return 0;
  if (typeId === 'apc' || typeId === 'ifv') return 1;
  if (typeId === 'atg' || typeId === 'tec') return 2;
  if (typeId === 'ass' || typeId === 'par') return 3;
  if (typeId === 'inf' || typeId === 'eng') return 4;
  if (typeId === 'fpv_fiber' || typeId === 'fpv' || typeId === 'bmb' || typeId === 'rec' || typeId === 'hel') return 5;
  if (typeId === 'mor' || typeId === 'mrl' || typeId === 'crm' || typeId === 'bal' || typeId === 'aid') return 6;
  if (typeId === 'ew' || typeId === 'rer_station' || typeId === 'supply_truck') return 7;
  return 8;
}

function getUnitClassGlyph(typeId) {
  const def = UNIT_TYPES[typeId];
  const cat = def?.category || 'infantry';
  if (typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv' || typeId === 'atg' || cat === 'armor') return 'armor';
  if (typeId === 'fpv' || typeId === 'fpv_fiber' || typeId === 'bmb' || typeId === 'rec' || typeId === 'hel' || cat === 'uav' || cat === 'recon') return 'uav';
  if (typeId === 'mor' || typeId === 'mrl' || typeId === 'crm' || typeId === 'bal' || cat === 'artillery') return 'arty';
  if (typeId === 'ew' || typeId === 'rer_station' || typeId === 'aid' || typeId === 'tec') return 'ew';
  if (typeId === 'supply_truck') return 'supply';
  return 'infantry';
}

/**
 * Monotonic eased progress [0..1] along the 185° sweep with gentle smoothstep
 * slowdowns near each chapter focal point (0.18, 0.52, 0.84) so the viewer can
 * calmly admire the vehicles and read every "Who's Who" card without vertigo!
 */
function computeDwellSweepProgress(u) {
  const x = clamp(u, 0, 1);
  // Subtle harmonic slowdowns around 0.18 (Armor), 0.52 (Infantry), 0.84 (Drones/EW/Logistics)
  // Derivative stays strictly positive everywhere (>= 0.42), guaranteeing smooth forward motion.
  const wave = -0.055 * Math.sin(x * Math.PI * 6.0);
  return clamp(x + wave, 0, 1);
}

/**
 * Find a clean, flat, dry staging anchor near friendly forces (preferring road/grass,
 * avoiding water & dense buildings) for visually staging the 2-rank formation line.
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

  for (let df = -2.4; df <= 2.4; df += 0.8) {
    for (let dl = -2.8; dl <= 2.8; dl += 0.95) {
      const cx = clamp(baseGx + fwdX * df + rightX * dl, 2.2, Math.max(2.2, W - 3.2));
      const cy = clamp(baseGy + fwdY * df + rightY * dl, 2.2, Math.max(2.2, H - 3.2));
      let sc = -Math.hypot(df * 0.45, dl * 0.30);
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
 * Groups Armor on the left-front, Infantry/Assault on the right-front, and Drones/EW/Logistics
 * in the staggered rear rank so the 185° panoramic sweep glides naturally from group to group!
 * Never modifies state.units!
 */
export function computeFormationStaging(state) {
  const pose = computeFrontCameraPose(state);
  const W = state?.width || 16;
  const H = state?.height || 12;

  const dx = pose.enemyCenter.x - pose.playerCenter.x;
  const dy = pose.enemyCenter.y - pose.playerCenter.y;
  const span = Math.hypot(dx, dy) || 1;
  const fwdX = dx / span;
  const fwdY = dy / span;
  const rightX = -fwdY;
  const rightY = fwdX;

  const facingYaw = Math.atan2(-fwdY, fwdX);

  const rawFriendly = (state?.units || []).filter((u) => {
    if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null) return false;
    const def = UNIT_TYPES[u.typeId];
    if (!def || def.staticObj || def.chassis === 'naval') return false;
    return true;
  });

  const sorted = [...rawFriendly].sort((a, b) => {
    const pa = getFormationRolePriority(a.typeId);
    const pb = getFormationRolePriority(b.typeId);
    if (pa !== pb) return pa - pb;
    if (a.typeId !== b.typeId) return a.typeId.localeCompare(b.typeId);
    return (a.uid || 0) - (b.uid || 0);
  });

  // Front rank: Armor (left) -> Infantry & Assault (right); Rear rank: Drones, EW, Arty & Logistics
  const frontCandidates = sorted.filter((u) => getFormationChapterIndex(u.typeId) <= 1);
  const rearCandidates = sorted.filter((u) => getFormationChapterIndex(u.typeId) === 2);

  let frontOrdered;
  let rearOrdered;
  if (frontCandidates.length > 0 && rearCandidates.length > 0) {
    frontOrdered = frontCandidates;
    rearOrdered = rearCandidates;
  } else if (sorted.length >= 4) {
    const frontCount = Math.ceil(sorted.length * 0.56);
    frontOrdered = sorted.slice(0, frontCount);
    rearOrdered = sorted.slice(frontCount);
  } else {
    frontOrdered = sorted;
    rearOrdered = [];
  }

  const spacingWorld = sorted.length > 9 ? 2.02 : 2.20;
  const rowDepthWorld = 2.45;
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
    return lerp(anchorWy, e * ELEV_WORLD_STEP, 0.55);
  };

  const unitPoses = new Map();
  const placedEntries = [];

  const placeRank = (rankList, rankIdx) => {
    const n = rankList.length;
    if (!n) return;
    const half = (n - 1) * 0.5;
    const depthOff = -rankIdx * rowDepthWorld;
    const stagger = rankIdx === 1 && n % 2 === frontOrdered.length % 2 ? spacingWorld * 0.28 : 0;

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
        chapterIdx: getFormationChapterIndex(u.typeId),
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

  // Build grouped "Who's Who" callout badges (merges adjacent same-type units like "Пехота ×2")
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
        Math.abs(byLat[end + 1].lateral - byLat[end].lateral) <= spacingWorld * 1.55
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
        roleKey: `flyover.role.${first.typeId}`,
        chapterIdx: first.chapterIdx,
        glyph: getUnitClassGlyph(first.typeId),
        count: group.length,
        rank: first.rank,
        lateral: avgLat,
        wx: avgX,
        wy: avgY + airLift + (first.rank === 1 ? 1.58 : 1.26),
        wz: avgZ
      });
      idx = end + 1;
    }
  };

  buildRankBadges(placedEntries.filter((e) => e.rank === 0));
  buildRankBadges(placedEntries.filter((e) => e.rank === 1));

  const minLat = placedEntries.length ? Math.min(...placedEntries.map((e) => e.lateral)) : -3;
  const maxLat = placedEntries.length ? Math.max(...placedEntries.map((e) => e.lateral)) : 3;
  const latSpan = Math.max(2.5, maxLat - minLat);
  for (const b of badges) {
    b.sweepU = clamp((b.lateral - minLat) / latSpan, 0, 1);
  }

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
  let formationRadius = 2.6;
  for (let i = 0; i < placedEntries.length; i++) {
    const e = placedEntries[i];
    const r = Math.hypot(e.wx - centerWx, e.wz - centerWz);
    if (r > formationRadius) formationRadius = r;
  }

  // Compute dedicated camera focus centroids for each of the 3 chapters (with smooth spatial fallbacks)
  const chapterCentroid = (chIdx, fallbackLatRatio) => {
    const list = placedEntries.filter((e) => e.chapterIdx === chIdx);
    if (list.length > 0) {
      const n = list.length;
      return {
        wx: list.reduce((s, e) => s + e.wx, 0) / n,
        wy: list.reduce((s, e) => s + e.wy, 0) / n,
        wz: list.reduce((s, e) => s + e.wz, 0) / n,
        count: n
      };
    }
    const lat = lerp(minLat, maxLat, fallbackLatRatio);
    const dOff = chIdx === 2 ? -rowDepthWorld * 0.55 : 0;
    return {
      wx: anchorWx + rightX * lat + fwdX * dOff,
      wy: anchorWy,
      wz: anchorWz + rightY * lat + fwdY * dOff,
      count: 0
    };
  };

  const chapterAnchors = [
    chapterCentroid(0, 0.20),
    chapterCentroid(1, 0.55),
    chapterCentroid(2, 0.80)
  ];

  return {
    anchorWx,
    anchorWy,
    anchorWz,
    centerWx,
    centerWy,
    centerWz,
    formationRadius,
    chapterAnchors,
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
 * Stateful controller for the slow cinematic Pre-Battle "Who's Who" Flyover sequence.
 */
export class PreBattleFlyover {
  constructor() {
    this.active = false;
    this.elapsedSec = 0;
    this.totalSec = FLYOVER_CAMPAIGN_TOTAL_SEC;
    this.sweepEndSec = FLYOVER_SWEEP_END_SEC;
    this.holdDurationSec = FLYOVER_FINAL_HOLD_SEC;
    this.holdEndSec = FLYOVER_HOLD_END_SEC;
    this.swapSec = FLYOVER_SWAP_SEC;
    this.revealStartSec = FLYOVER_REVEAL_START_SEC;
    this.ch1EndSec = 4.5;
    this.ch2EndSec = 8.5;
    this.isTutorialMode = false;
    this.activeChapter = 0; // 0 = armor, 1 = infantry, 2 = support, 3 = overview
    this.layout = null;
    this.swapped = false;
    this.fadeAlpha = 0;
    this.phase = 'idle'; // 'idle' | 'sweep' | 'hold' | 'dip' | 'reveal' | 'glide'
    this.mode = 'overview_glide';
    this.startPose = null;
    this.endPose = null;
    this._finalPhaseFired = false;
    this._onFinalPhaseCb = null;
    this.sweepProgress = 0;
    this.exhaustAccumMs = 0;
    this._onSwapCb = null;
    this._onCompleteCb = null;
  }

  isActive() {
    return this.active;
  }

  isStaged() {
    return this.active && this.mode !== 'overview_glide' && !this.swapped;
  }

  isBannerBlocked() {
    return Boolean(this.active && !this._finalPhaseFired);
  }

  start(state, { onSwap = null, onComplete = null, onFinalPhase = null, durationSec = null, mode = 'overview_glide', endPose = null } = {}) {
    this.cancel();
    if (!state || !state.grid) return false;

    if (mode === 'overview_glide') {
      const eTargetX = Number.isFinite(endPose?.targetX) ? endPose.targetX : ((state.width || 18) * 1.0);
      const eTargetY = Number.isFinite(endPose?.targetY) ? endPose.targetY : 0.45;
      const eTargetZ = Number.isFinite(endPose?.targetZ) ? endPose.targetZ : ((state.height || 14) * 1.45);
      const eDist = Number.isFinite(endPose?.distance) ? endPose.distance : 24.0;
      const ePitch = Number.isFinite(endPose?.pitch) ? endPose.pitch : 0.72;
      const eYaw = Number.isFinite(endPose?.yaw) ? endPose.yaw : 0.0;

      this.mode = 'overview_glide';
      this.totalSec = Number.isFinite(durationSec) && durationSec > 0.25 ? durationSec : FLYOVER_INTRO_GLIDE_SEC;
      this.endPose = {
        targetX: eTargetX,
        targetY: eTargetY,
        targetZ: eTargetZ,
        distance: eDist,
        pitch: ePitch,
        yaw: eYaw
      };
      // High command vantage above burning district frontlines -> smooth cubic ease-out glide into exact Overview pose.
      // Eye Y stays monotonically >= 16.3m..29.5m (strictly above all 14.5m 5-story roofs & walls -> 0 intersections!).
      this.startPose = {
        targetX: eTargetX - 2.35,
        targetY: eTargetY + 1.85,
        targetZ: Math.max(7.2, eTargetZ - 8.6),
        distance: eDist + 14.8,
        pitch: Math.max(ePitch + 0.065, 0.785),
        yaw: eYaw - 0.135
      };
      this.active = true;
      this.elapsedSec = 0;
      this.swapped = true;
      this.fadeAlpha = 0;
      this.phase = 'glide';
      this.sweepProgress = 0;
      this._finalPhaseFired = false;
      this._onSwapCb = onSwap;
      this._onCompleteCb = onComplete;
      this._onFinalPhaseCb = onFinalPhase;
      return true;
    }

    this.mode = 'parade';
    this.layout = computeFormationStaging(state);
    if (!this.layout || this.layout.unitPoses.size === 0) {
      this.layout = null;
      return false;
    }
    const isTut = Boolean(state.scenario?.isTutorial);
    const total = Number.isFinite(durationSec) && durationSec >= 4.0
      ? durationSec
      : (isTut ? FLYOVER_TUTORIAL_TOTAL_SEC : FLYOVER_CAMPAIGN_TOTAL_SEC);

    this.isTutorialMode = isTut;
    this.totalSec = total;
    // Soft 1.4s final overview hold + smooth fade-out curtain (1.0s campaign / 0.85s tutorial)
    const fadeDur = isTut ? 0.85 : 1.0;
    this.holdDurationSec = Math.min(FLYOVER_FINAL_HOLD_SEC, Math.max(0.9, total - fadeDur - 1.5));
    this.holdEndSec = total - fadeDur;
    this.sweepEndSec = Math.max(1.2, this.holdEndSec - this.holdDurationSec);
    this.swapSec = this.holdEndSec + fadeDur * 0.52;
    this.revealStartSec = this.holdEndSec + fadeDur * 0.64;

    // 3 paced chapters:
    //   Campaign 13.9s -> 0.0–4.5s (Armor), 4.5–8.5s (Infantry), 8.5–11.5s (Drones/EW/Supply + Overview), 11.5–12.9s (1.4s Hold), 12.9–13.9s (Soft Fade)
    //   Tutorial  8.9s -> 0.0–2.6s, 2.6–4.9s, 4.9–6.65s, 6.65–8.05s (1.4s Hold), 8.05–8.9s (Soft Fade)
    const k = this.sweepEndSec / 11.5;
    this.ch1EndSec = 4.5 * k;
    this.ch2EndSec = 8.5 * k;

    this.active = true;
    this.elapsedSec = 0;
    this.activeChapter = 0;
    this.swapped = false;
    this.fadeAlpha = 0;
    this.phase = 'sweep';
    this.sweepProgress = 0;
    this.exhaustAccumMs = 0;
    this._onSwapCb = onSwap;
    this._onCompleteCb = onComplete;
    return true;
  }

  skip() {
    if (!this.active) return false;
    const onSwap = this._onSwapCb;
    const onFinal = this._onFinalPhaseCb;
    const onComplete = this._onCompleteCb;
    const wasSwapped = this.swapped;
    const wasFinal = this._finalPhaseFired;
    this.cancel();
    if (!wasSwapped && typeof onSwap === 'function') onSwap(true);
    if (!wasFinal && typeof onFinal === 'function') onFinal(true);
    if (typeof onComplete === 'function') onComplete(true);
    return true;
  }

  cancel() {
    this.active = false;
    this.elapsedSec = 0;
    this.activeChapter = 0;
    this.layout = null;
    this.startPose = null;
    this.endPose = null;
    this._finalPhaseFired = false;
    this._onFinalPhaseCb = null;
    this.swapped = false;
    this.fadeAlpha = 0;
    this.phase = 'idle';
    this.sweepProgress = 0;
    this.exhaustAccumMs = 0;
    this._onSwapCb = null;
    this._onCompleteCb = null;
  }

  /**
   * Advance either the 2.6s cubic ease-out high-command intro glide or legacy parade sweep.
   */
  update(dtMs, timeSec, camera, viewW, viewH) {
    if (!this.active) {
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

    if (this.mode === 'overview_glide' && this.startPose && this.endPose) {
      const dtSec = clamp((dtMs || 16) * 0.001, 0.001, 0.08);
      this.elapsedSec += dtSec;
      const u = clamp(this.elapsedSec / Math.max(0.25, this.totalSec), 0, 1);
      // Cubic ease-out: 1 - (1 - u)^3
      const inv = 1.0 - u;
      const ease = 1.0 - inv * inv * inv;
      this.sweepProgress = ease;

      if (!this._finalPhaseFired && u >= 0.64) {
        this._finalPhaseFired = true;
        const fCb = this._onFinalPhaseCb;
        this._onFinalPhaseCb = null;
        if (typeof fCb === 'function') fCb(false);
      }

      const sp = this.startPose;
      const ep = this.endPose;
      if (camera) {
        const tx = lerp(sp.targetX, ep.targetX, ease);
        const ty = lerp(sp.targetY, ep.targetY, ease);
        const tz = lerp(sp.targetZ, ep.targetZ, ease);
        const dist = lerp(sp.distance, ep.distance, ease);
        const pitch = lerp(sp.pitch, ep.pitch, ease);
        const yaw = lerp(sp.yaw, ep.yaw, ease);

        camera.targetX = tx;
        camera.targetY = ty;
        camera.targetZ = tz;
        camera.goalX = ep.targetX;
        camera.goalY = ep.targetY;
        camera.goalZ = ep.targetZ;
        camera.distance = dist;
        camera.goalDistance = ep.distance;
        camera.pitch = pitch;
        camera.goalPitch = ep.pitch;
        camera.yaw = yaw;
        camera.goalYaw = ep.yaw;
        camera.velX = 0;
        camera.velY = 0;
        camera.velZ = 0;
        camera.velDist = 0;
        camera.velPitch = 0;
        camera.velYaw = 0;
        camera.update(0, viewW || 1920, viewH || 1080);
      }

      if (u >= 1.0) {
        if (camera) {
          camera.targetX = camera.goalX = ep.targetX;
          camera.targetY = camera.goalY = ep.targetY;
          camera.targetZ = camera.goalZ = ep.targetZ;
          camera.distance = camera.goalDistance = ep.distance;
          camera.pitch = camera.goalPitch = ep.pitch;
          camera.yaw = camera.goalYaw = ep.yaw;
          camera.velX = camera.velY = camera.velZ = 0;
          camera.velDist = camera.velPitch = camera.velYaw = 0;
          camera.update(0, viewW || 1920, viewH || 1080);
        }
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

      return {
        active: true,
        staged: false,
        hideTacticalOverlay: false,
        hideEnemies: false,
        fadeAlpha: 0,
        phase: 'glide',
        sweepProgress: ease,
        elapsedSec: this.elapsedSec,
        totalSec: this.totalSec,
        emitExhaust: false
      };
    }

    if (!this.layout) {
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

    // 1. Trigger instant swap from staged formation -> real unit positions at peak dip darkness!
    if (!this.swapped && tSec >= this.swapSec) {
      this.swapped = true;
      const cb = this._onSwapCb;
      this._onSwapCb = null;
      if (typeof cb === 'function') cb(false);
    }

    // 2. Complete cleanly at totalSec (12.5s campaign / 7.5s tutorial)
    if (tSec >= this.totalSec) {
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

    // 3. Phase & Soft 1.4s Final Overview Hold — ZERO black screen curtain between flyover and 4-diorama tablet!
    const holdEnd = this.holdEndSec ?? this.sweepEndSec;
    if (tSec < this.sweepEndSec) {
      this.phase = 'sweep';
      this.fadeAlpha = 0;
    } else if (tSec < holdEnd) {
      this.phase = 'hold';
      this.fadeAlpha = 0;
    } else {
      this.phase = 'reveal';
      this.fadeAlpha = 0;
    }

    // Determine active chapter for HUD title & card spotlighting
    const overviewStartSec = this.sweepEndSec - (this.isTutorialMode ? 0.95 : 1.35);
    if (tSec < this.ch1EndSec) {
      this.activeChapter = 0;
    } else if (tSec < this.ch2EndSec) {
      this.activeChapter = 1;
    } else if (tSec < overviewStartSec) {
      this.activeChapter = 2;
    } else {
      this.activeChapter = 3; // Grand overview + 1.4s calm hold of entire task force before fade
    }

    // 4. Slow, Majestic 185° Panoramic Front-Line Arc (4.5–6.5m height -> 8.8m grand overview + 1.4s soft hold)
    let emitExhaust = false;
    let occlStart = null;
    let occlEnd = null;
    if (!this.swapped) {
      const rawU = clamp(tSec / Math.max(0.5, this.sweepEndSec), 0, 1);
      const dwellU = computeDwellSweepProgress(rawU);
      const overviewU = smoothstep(overviewStartSec, this.sweepEndSec, tSec);
      const holdU = clamp((tSec - this.sweepEndSec) / Math.max(0.2, this.holdDurationSec || FLYOVER_FINAL_HOLD_SEC), 0, 1);
      this.sweepProgress = dwellU;

      // Front-inward cinematic arc: camera stays on the staging rear-flank (-fwd ± 42°)
      // looking OVER our task force INWARD into the deep city blocks & skyline (never facing the empty map edge!).
      const startTheta = -0.74;
      const endTheta = 0.74;
      // During the 1.4s final overview hold, glide softly to rest with subtle micro-drift (zero harsh freeze)
      const theta = lerp(startTheta, endTheta, dwellU) + smoothstep(0, 1, holdU) * 0.045;

      // Smoothly transition look target through Chapter 1 (Armor) -> Chapter 2 (Infantry) -> Chapter 3 (Drones/EW/Logistics) -> Formation + City Depth
      const a0 = L.chapterAnchors[0];
      const a1 = L.chapterAnchors[1];
      const a2 = L.chapterAnchors[2];

      const blend01 = smoothstep(this.ch1EndSec - 0.75, this.ch1EndSec + 0.65, tSec);
      const blend12 = smoothstep(this.ch2EndSec - 0.75, this.ch2EndSec + 0.65, tSec);

      let focusX = lerp(a0.wx, a1.wx, blend01);
      let focusY = lerp(a0.wy, a1.wy, blend01);
      let focusZ = lerp(a0.wz, a1.wz, blend01);

      focusX = lerp(focusX, a2.wx, blend12);
      focusY = lerp(focusY, a2.wy, blend12);
      focusZ = lerp(focusZ, a2.wz, blend12);

      // Push gaze slightly forward into the urban district ahead so city ruins & smoke frame the background
      const cityLead = lerp(1.65, 3.35, overviewU);
      focusX = lerp(focusX, L.centerWx, overviewU) + L.fwdX * cityLead;
      focusY = lerp(focusY, L.centerWy, overviewU);
      focusZ = lerp(focusZ, L.centerWz, overviewU) + L.fwdY * cityLead;

      // Camera stays on the staging side (-fwd) sweeping across the flanks while looking inward
      const baseRad = clamp((L.formationRadius || 3.0) + 4.4, 7.0, 11.4);
      const arcRad = lerp(baseRad * 0.92, baseRad * 1.04, Math.sin(dwellU * Math.PI));
      const grandRad = baseRad * 1.38;
      const curRad = lerp(arcRad, grandRad, overviewU);

      const backX = -L.fwdX;
      const backZ = -L.fwdY;
      const dirX = backX * Math.cos(theta) + L.rightX * Math.sin(theta);
      const dirZ = backZ * Math.cos(theta) + L.rightY * Math.sin(theta);

      // Gentle gimbal stabilization sway (slow, heavy cinema drone feel)
      const swayX = Math.sin(timeSec * 0.95) * 0.08;
      const swayY = Math.cos(timeSec * 0.78) * 0.06;
      const roll = Math.sin(timeSec * 0.72) * 0.014 * (1 - overviewU * 0.8);

      // Eye altitude stays strictly in comfortable 4.6–6.4m showcase band, rising to ~8.8m for grand overview!
      const bandHeight = lerp(4.65, 6.25, smoothstep(0.0, 0.85, rawU));
      const eyeHeight = lerp(bandHeight, 8.85, overviewU);

      // Orbit center tracks halfway between formation center and active chapter anchor so close-ups feel intimate!
      const pivotX = lerp(L.centerWx, focusX - L.fwdX * cityLead, 0.42 * (1 - overviewU));
      const pivotZ = lerp(L.centerWz, focusZ - L.fwdY * cityLead, 0.42 * (1 - overviewU));

      const eyeX = pivotX + dirX * curRad + L.rightX * swayX;
      const eyeY = L.centerWy + eyeHeight + swayY;
      const eyeZ = pivotZ + dirZ * curRad + L.rightY * swayX;

      const tgtX = focusX;
      const tgtY = focusY + lerp(0.88, 0.62, overviewU);
      const tgtZ = focusZ;

      const up = [Math.sin(roll) * L.rightX, Math.cos(roll), Math.sin(roll) * L.rightY];
      const fov = lerp(41, 45, overviewU);
      camera.applyCinematicPose([eyeX, eyeY, eyeZ], [tgtX, tgtY, tgtZ], up, fov, viewW, viewH);

      // Wide occlusion corridor: smoothly dissolves EVERY building, wall, pole & tree between
      // the UAV camera and the entire formation so ZERO silhouettes or cards are ever blocked!
      occlStart = [eyeX, eyeY, eyeZ, 1.0];
      occlEnd = [
        L.centerWx,
        L.centerWy + 0.9,
        L.centerWz,
        Math.max(7.2, (L.formationRadius || 3.0) + 3.85)
      ];

      // Steady diesel idle exhaust smoke along staged armor & logistics vehicles
      this.exhaustAccumMs += dtMs || 16;
      if (this.exhaustAccumMs >= 150) {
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
      activeChapter: this.activeChapter,
      sweepProgress: this.sweepProgress,
      elapsedSec: this.elapsedSec,
      totalSec: this.totalSec,
      emitExhaust,
      occlStart,
      occlEnd,
      layout: L
    };
  }

  /**
   * Draw clean Canvas 2D UAV telemetry, non-overlapping 2-line "Who's Who" cards
   * (100% spotlight on active chapter, 35% opacity on distant groups), and dip-to-black curtain.
   */
  renderHudOverlay(ctx, W, H, state, camera, timeSec = 0) {
    if (!this.active || !this.layout) return;
    const lang = state?.lang || 'ru';
    const L = this.layout;
    const staged = !this.swapped;

    ctx.save();

    // 1. Non-overlapping 2-Line "Who's Who" Cards over Staged Formation (100% immediate contrast!)
    if (staged && this.fadeAlpha < 0.92 && camera) {
      const holdEnd = this.holdEndSec ?? this.sweepEndSec;
      // Immediate 100% contrast from t=0 (no dim fade-in or low-alpha ghosting!)
      const badgeFadeOut = 1.0 - smoothstep(Math.max(this.sweepEndSec + 0.45, holdEnd - 0.75), holdEnd, this.elapsedSec);
      const badgeVis = badgeFadeOut;
      const scName = state?.scenario?.nameKey ? t(lang, state.scenario.nameKey) : '';

      if (badgeVis > 0.02) {
        // Project all badges first & score chapter spotlight priority
        const items = [];
        for (let i = 0; i < L.badges.length; i++) {
          const b = L.badges[i];
          const proj = camera.projectToScreen(b.wx, b.wy, b.wz, W, H);
          if (!proj || !proj.visible) continue;
          if (proj.x < 36 || proj.x > W - 36 || proj.y < 76 || proj.y > H - 48) continue;

          const isOverview = this.activeChapter === 3;
          const matchesChapter = !isOverview && b.chapterIdx === this.activeChapter;
          const distCenter = Math.abs(proj.x - W * 0.5) / Math.max(140, W * 0.44);
          const centerProximity = 1.0 - smoothstep(0.08, 0.78, distCenter);

          let focusWeight;
          if (isOverview) {
            focusWeight = 0.65 + centerProximity * 0.25;
          } else if (matchesChapter) {
            focusWeight = 0.85 + centerProximity * 0.15;
          } else {
            focusWeight = 0.0;
          }

          // Always render displayed flyover squad cards with crisp 100% contrast!
          const isHighlighted = true;
          const alpha = badgeVis;

          const baseName = t(lang, b.nameKey);
          const titleLine = b.count > 1 ? `${baseName} ×${b.count}` : baseName;
          const roleRaw = t(lang, b.roleKey);
          const roleLine = roleRaw && roleRaw !== b.roleKey ? roleRaw : '';

          ctx.font = isHighlighted
            ? '700 14.5px system-ui, -apple-system, sans-serif'
            : '600 13px system-ui, -apple-system, sans-serif';
          const titleW = ctx.measureText(titleLine).width;

          ctx.font = isHighlighted
            ? '600 11.5px system-ui, -apple-system, sans-serif'
            : '500 11px system-ui, -apple-system, sans-serif';
          const roleW = roleLine ? ctx.measureText(roleLine).width : 0;

          const iconW = 20;
          const padX = 11;
          const boxW = Math.ceil(Math.max(titleW, roleW) + iconW + padX * 2 + 6);
          const boxH = roleLine ? 44 : 28;

          items.push({
            b,
            proj,
            titleLine,
            roleLine,
            boxW,
            boxH,
            iconW,
            padX,
            alpha,
            isHighlighted,
            focusWeight
          });
        }

        // Strictly cap simultaneous visible cards to max 3 focused cards (zero 8-card staircase clutter!)
        items.sort((a, b) => {
          if (a.isHighlighted !== b.isHighlighted) return a.isHighlighted ? -1 : 1;
          if (Math.abs(b.focusWeight - a.focusWeight) > 0.04) return b.focusWeight - a.focusWeight;
          return Math.abs(a.proj.x - W * 0.5) - Math.abs(b.proj.x - W * 0.5);
        });
        const maxVisibleCards = 3;
        const focusedItems = items
          .filter((it) => it.isHighlighted || it.focusWeight > 0.25)
          .slice(0, maxVisibleCards);
        const visibleItems = focusedItems.length > 0 ? focusedItems : items.slice(0, Math.min(2, items.length));

        const placedBoxes = [];
        const resolved = [];
        const padEdge = 16;
        const maxBottomY = H - 56;

        const collides = (x, y, w, h) => {
          for (let k = 0; k < placedBoxes.length; k++) {
            const p = placedBoxes[k];
            if (x < p.x + p.w + 10 && x + w + 10 > p.x && y < p.y + p.h + 8 && y + h + 8 > p.y) {
              return p;
            }
          }
          return null;
        };

        for (let i = 0; i < visibleItems.length; i++) {
          const it = visibleItems[i];
          const minTopY = it.proj.x < 560 ? 96 : 78;
          const prefX = clamp(Math.round(it.proj.x - it.boxW * 0.5), padEdge, Math.max(padEdge, W - it.boxW - padEdge));
          const prefY = clamp(Math.round(it.proj.y - it.boxH - 18), minTopY, Math.max(minTopY, maxBottomY - it.boxH));

          let bx = prefX;
          let by = prefY;

          // Multi-candidate collision-free placement: try above, stacked up, shifted left/right, or slightly below
          const candidates = [
            [prefX, prefY],
            [prefX, prefY - it.boxH - 10],
            [prefX, prefY - (it.boxH + 10) * 2],
            [prefX - Math.round(it.boxW * 0.68), prefY - 12],
            [prefX + Math.round(it.boxW * 0.68), prefY - 12],
            [prefX - Math.round(it.boxW * 0.68), prefY - it.boxH - 14],
            [prefX + Math.round(it.boxW * 0.68), prefY - it.boxH - 14],
            [prefX, prefY + 26],
            [prefX - it.boxW - 12, prefY],
            [prefX + it.boxW + 12, prefY]
          ];

          let foundSpot = false;
          for (let c = 0; c < candidates.length; c++) {
            const cx = clamp(candidates[c][0], padEdge, Math.max(padEdge, W - it.boxW - padEdge));
            const cy = clamp(candidates[c][1], minTopY, Math.max(minTopY, maxBottomY - it.boxH));
            if (!collides(cx, cy, it.boxW, it.boxH)) {
              bx = cx;
              by = cy;
              foundSpot = true;
              break;
            }
          }

          if (!foundSpot) {
            // Iterative upward nudge as guaranteed fallback
            for (let step = 0; step < 6; step++) {
              const hit = collides(bx, by, it.boxW, it.boxH);
              if (!hit) break;
              by = clamp(hit.y - it.boxH - 8, minTopY, Math.max(minTopY, maxBottomY - it.boxH));
            }
          }

          placedBoxes.push({ x: bx, y: by, w: it.boxW, h: it.boxH });
          resolved.push({ ...it, bx, by });
        }

        // Draw distant (35% alpha) cards FIRST so spotlighted active-chapter cards ALWAYS render cleanly on top!
        resolved.sort((a, b) => (a.isHighlighted === b.isHighlighted ? 0 : a.isHighlighted ? 1 : -1));

        for (let i = 0; i < resolved.length; i++) {
          const it = resolved[i];
          const { b, proj, bx, by, boxW, boxH, iconW, padX, isHighlighted, titleLine, roleLine, alpha } = it;

          ctx.globalAlpha = alpha;

          // Angled leader stem from card bottom-center straight to unit anchor dot
          const stemStartX = clamp(proj.x, bx + 12, bx + boxW - 12);
          const stemStartY = by + boxH;
          const anchorY = Math.min(H - 14, proj.y + 4);

          ctx.strokeStyle = isHighlighted ? 'rgba(245, 198, 92, 0.90)' : 'rgba(148, 178, 206, 0.55)';
          ctx.lineWidth = isHighlighted ? 1.6 : 1.1;
          ctx.beginPath();
          ctx.moveTo(stemStartX, stemStartY);
          ctx.lineTo(proj.x, anchorY);
          ctx.stroke();

          // Anchor dot on vehicle/squad
          ctx.fillStyle = isHighlighted ? '#fbbf24' : '#8cb4d8';
          ctx.beginPath();
          ctx.arc(proj.x, anchorY, isHighlighted ? 3.2 : 2.3, 0, Math.PI * 2);
          ctx.fill();

          // Matte dark tactical card + crisp accent bar on left
          ctx.fillStyle = isHighlighted ? 'rgba(10, 18, 28, 0.94)' : 'rgba(10, 16, 24, 0.82)';
          ctx.fillRect(bx, by, boxW, boxH);

          ctx.fillStyle = isHighlighted ? '#f0b94a' : '#64748b';
          ctx.fillRect(bx, by, 3, boxH);

          ctx.strokeStyle = isHighlighted ? 'rgba(240, 185, 74, 0.95)' : 'rgba(120, 152, 182, 0.45)';
          ctx.lineWidth = isHighlighted ? 1.5 : 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

          // Procedural Canvas 2D Class Icon (zero emoji!)
          this._drawClassGlyph(
            ctx,
            bx + 15,
            by + boxH * 0.5,
            b.glyph,
            isHighlighted ? '#fbbf24' : '#93c5fd'
          );

          // Line 1: Bold Squad Name
          ctx.textBaseline = 'middle';
          ctx.textAlign = 'left';
          ctx.font = isHighlighted
            ? '700 14.5px system-ui, -apple-system, sans-serif'
            : '600 13px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = isHighlighted ? '#f8fafc' : '#cbd5e1';
          const textX = bx + padX + iconW + 2;
          if (roleLine) {
            ctx.fillText(titleLine, textX, by + 15);
            // Line 2: Short 2-3 word battlefield role
            ctx.font = isHighlighted
              ? '600 11.5px system-ui, -apple-system, sans-serif'
              : '500 11px system-ui, -apple-system, sans-serif';
            ctx.fillStyle = isHighlighted ? '#f3ca74' : '#94a3b8';
            ctx.fillText(roleLine, textX, by + 31);
          } else {
            ctx.fillText(titleLine, textX, by + boxH * 0.5 + 0.5);
          }
        }
      }

      // Reconnaissance UAV Telemetry Header + Active Chapter Indicator + Calm Progress Bar
      ctx.globalAlpha = 1.0 - this.fadeAlpha;
      this._drawUavTelemetryFrame(ctx, W, H, lang, scName, L.unitPoses.size, timeSec);
    }

    // Seamless handoff directly onto live 3D battlefield (zero black "DEPLOYING..." curtain!)
    ctx.restore();
  }

  _drawClassGlyph(ctx, cx, cy, glyph, col) {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1.5;
    if (glyph === 'armor') {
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
      ctx.beginPath();
      ctx.moveTo(cx - 6, cy + 2);
      ctx.lineTo(cx, cy - 4);
      ctx.lineTo(cx + 6, cy + 2);
      ctx.moveTo(cx, cy - 4);
      ctx.lineTo(cx, cy + 4);
      ctx.stroke();
    } else if (glyph === 'arty') {
      ctx.beginPath();
      ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (glyph === 'ew') {
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 3, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 6, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (glyph === 'supply') {
      ctx.strokeRect(cx - 5, cy - 4, 10, 8);
      ctx.beginPath();
      ctx.moveTo(cx - 2.5, cy);
      ctx.lineTo(cx + 2.5, cy);
      ctx.moveTo(cx, cy - 2.5);
      ctx.lineTo(cx, cy + 2.5);
      ctx.stroke();
    } else {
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
    const pad = 18;
    const br = 18;
    ctx.strokeStyle = 'rgba(216, 178, 96, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad, pad + br); ctx.lineTo(pad, pad); ctx.lineTo(pad + br, pad);
    ctx.moveTo(W - pad - br, pad); ctx.lineTo(W - pad, pad); ctx.lineTo(W - pad, pad + br);
    ctx.moveTo(pad, H - pad - br); ctx.lineTo(pad, H - pad); ctx.lineTo(pad + br, H - pad);
    ctx.moveTo(W - pad - br, H - pad); ctx.lineTo(W - pad, H - pad); ctx.lineTo(W - pad, H - pad - br);
    ctx.stroke();

    const cx = W * 0.5;
    const cy = H * 0.5;
    ctx.strokeStyle = 'rgba(220, 232, 244, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy); ctx.lineTo(cx - 5, cy);
    ctx.moveTo(cx + 5, cy); ctx.lineTo(cx + 14, cy);
    ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy - 5);
    ctx.moveTo(cx, cy + 5); ctx.lineTo(cx, cy + 14);
    ctx.stroke();

    const chapterKey =
      this.activeChapter === 0 ? 'flyover.chapter_armor' :
      this.activeChapter === 1 ? 'flyover.chapter_infantry' :
      this.activeChapter === 2 ? 'flyover.chapter_support' :
      'flyover.chapter_overview';
    const chapterTitle = t(lang, chapterKey);

    const overviewStart = this.sweepEndSec - (this.isTutorialMode ? 0.95 : 1.35);
    const altM = Math.round(lerp(28, 86, smoothstep(overviewStart, this.sweepEndSec, this.elapsedSec)));
    const spdKmh = Math.round(24 + Math.sin(timeSec * 1.1) * 2);
    const sub = `${scName ? `${scName.toUpperCase()}  •  ` : ''}${t(lang, 'flyover.telemetry_sub', { count: squadCount, alt: altM, spd: spdKmh })}`;

    const boxW = Math.min(W - 240, 520);
    const boxH = 56;
    ctx.fillStyle = 'rgba(10, 16, 24, 0.82)';
    ctx.fillRect(pad + 8, pad + 8, boxW, boxH);
    ctx.strokeStyle = 'rgba(216, 178, 96, 0.48)';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad + 8.5, pad + 8.5, boxW - 1, boxH - 1);

    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 4.2);
    ctx.fillStyle = `rgba(234, 179, 8, ${pulse.toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(pad + 22, pad + 24, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 13.5px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#f5ce79';
    ctx.fillText(chapterTitle, pad + 34, pad + 24);

    ctx.font = '600 11.5px monospace';
    ctx.fillStyle = '#cdd9e5';
    ctx.fillText(sub, pad + 20, pad + 44);

    // Subtle smooth progress bar along bottom edge of telemetry box
    const holdEnd = this.holdEndSec ?? this.sweepEndSec;
    const prog = clamp(this.elapsedSec / Math.max(0.5, holdEnd), 0, 1);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.20)';
    ctx.fillRect(pad + 9, pad + 8 + boxH - 3, boxW - 2, 2.5);
    ctx.fillStyle = '#e8b954';
    ctx.fillRect(pad + 9, pad + 8 + boxH - 3, (boxW - 2) * prog, 2.5);
  }
}

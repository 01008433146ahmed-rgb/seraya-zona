import { visibleToPlayer } from './visibility.js?v=7cae110824f7';
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Isometric 2D Vector Canvas Renderer
// Pure ES6 presentation module: reads state cleanly, ZERO state mutation,
// ZERO external libraries, ZERO Unicode emoji in Canvas sprites.
// ═══════════════════════════════════════════════════════════════════════

import {
  GAME_CONSTANTS,
  TERRAIN,
  UNIT_TYPES,
  HQ_SUPPORT,
  FACTIONS,
  WEATHER,
  TIME_OF_DAY,
  getUnitType,
  getUnitDrillPips,
  unitHasThermal
} from '../core/config.js?v=7cae110824f7';
import {
  isInBounds,
  getTile,
  getElevation,
  getUnitById,
  getUnitAt,
  getAliveUnits,
  getSelectedUnit
} from '../core/state.js?v=7cae110824f7';
import {
  isoToScreen,
  screenToIso,
  screenToIsoWithElevation,
  hasLos
} from '../core/map.js?v=7cae110824f7';
import { CombatSystem } from '../core/combat.js?v=7cae110824f7';
import { t } from '../i18n.js?v=7cae110824f7';
import { resolveScreenBadgeCollisions, buildHqArtilleryPreviewSpec, isPrimaryReady, isCleanupReady, hasMeaningfulActions } from '../ui/tacticalDirector.js?v=7cae110824f7';
import { hdAtlas } from './hdAssets.js?v=7cae110824f7';
import { webglStrikeEngine } from './webglStrikeEngine.js?v=7cae110824f7';
import { Renderer3D } from './engine3d/renderer3d.js?v=7cae110824f7';
import {
  damageTracker,
  drawDamageSilhouetteDiagram,
  NODE_INTACT,
  NODE_DESTROYED
} from './damageModel.js?v=7cae110824f7';
import { impactCutaway } from './impactCutaway.js?v=7cae110824f7';
import { soundEngine } from './sound.js?v=7cae110824f7';
import { computeUnitFlaskMetrics } from '../ui/hommLoopHud.js?v=7cae110824f7';
import { getUnitArtifacts, PICKUP_TYPES } from '../ui/tacticalPickups.js?v=7cae110824f7';

const TILE_W = GAME_CONSTANTS.TILE_W; // 64
const TILE_H = GAME_CONSTANTS.TILE_H; // 32
const ELEV_STEP = 8;

// ── Deterministic Spatial Hash (prevents flicker in render loops) ────────

function hash2d(x, y, salt = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileHashInt(x, y, mod, salt = 0) {
  if (mod <= 1) return 0;
  return Math.floor(hash2d(x, y, salt) * mod) % mod;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function resolveUnit(state, idOrUid) {
  if (idOrUid === null || idOrUid === undefined) return null;
  return getUnitById(state, idOrUid)
    || state.units?.find((u) => u.id === idOrUid || u.uid === idOrUid)
    || null;
}

function drawIsoDiamondPath(ctx, hw = TILE_W * 0.5, hh = TILE_H * 0.5) {
  ctx.beginPath();
  ctx.moveTo(0, -hh);
  ctx.lineTo(hw, 0);
  ctx.lineTo(0, hh);
  ctx.lineTo(-hw, 0);
  ctx.closePath();
}

function drawStarPolygon(ctx, cx, cy, outerR, innerR, points = 5) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (i * Math.PI) / points - Math.PI * 0.5;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

// ── Deterministic 2D Overlay Plate AABB De-Overlap Solver (Step 3.1) ────

function aabbIntersects(a, b, pad = 0) {
  return (
    a.x < b.x + b.w + pad &&
    a.x + a.w + pad > b.x &&
    a.y < b.y + b.h + pad &&
    a.y + a.h + pad > b.y
  );
}

function aabbOverlapArea(a, b) {
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (ox <= 0) return 0;
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (oy <= 0) return 0;
  return ox * oy;
}

function countAabbOverlaps(rects) {
  let overlaps = 0;
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length; j++) {
      if (aabbIntersects(a, rects[j], 0)) overlaps++;
    }
  }
  return overlaps;
}

function pickBestHoverCardPlacement(sp, cw, ch, obstacles, placedPlateRects, bounds, anchorPlateRect = null) {
  const minX = bounds.minX;
  const maxX = Math.max(minX, bounds.maxX - cw);
  const minY = bounds.minY;
  const maxY = Math.max(minY, bounds.maxY - ch);
  const gap = 10;
  const rawCands = [];
  if (anchorPlateRect) {
    const ax = anchorPlateRect.x;
    const ay = anchorPlateRect.y;
    const aw = anchorPlateRect.w;
    const ah = anchorPlateRect.h;
    const acx = ax + aw * 0.5;
    const acy = ay + ah * 0.5;
    rawCands.push(
      { side: 'top', x: acx - cw * 0.5, y: ay - ch - gap },
      { side: 'right', x: ax + aw + gap + 2, y: acy - ch * 0.5 },
      { side: 'left', x: ax - cw - gap - 2, y: acy - ch * 0.5 },
      { side: 'bottom', x: acx - cw * 0.5, y: ay + ah + gap + 2 },
      { side: 'top_right', x: ax + aw + gap, y: ay - ch - gap },
      { side: 'top_left', x: ax - cw - gap, y: ay - ch - gap },
      { side: 'bottom_right', x: ax + aw + gap, y: ay + ah + gap },
      { side: 'bottom_left', x: ax - cw - gap, y: ay + ah + gap },
      { side: 'top_far', x: acx - cw * 0.5, y: ay - ch - 46 },
      { side: 'right_far', x: ax + aw + 36, y: acy - ch * 0.5 },
      { side: 'left_far', x: ax - cw - 36, y: acy - ch * 0.5 },
      { side: 'bottom_far', x: acx - cw * 0.5, y: ay + ah + 36 }
    );
  } else {
    rawCands.push(
      { side: 'top', x: sp.x - cw * 0.5, y: sp.y - ch - 46 },
      { side: 'right', x: sp.x + 68, y: sp.y - ch * 0.5 },
      { side: 'left', x: sp.x - cw - 68, y: sp.y - ch * 0.5 },
      { side: 'bottom', x: sp.x - cw * 0.5, y: sp.y + 38 },
      { side: 'top_far', x: sp.x - cw * 0.5, y: sp.y - ch - 82 },
      { side: 'right_far', x: sp.x + 96, y: sp.y - ch * 0.5 - 12 },
      { side: 'left_far', x: sp.x - cw - 96, y: sp.y - ch * 0.5 - 12 },
      { side: 'bottom_far', x: sp.x - cw * 0.5, y: sp.y + 72 }
    );
  }
  let best = null;
  let bestScore = Infinity;
  for (let i = 0; i < rawCands.length; i++) {
    const rc = rawCands[i];
    const cx = Math.round(clamp(rc.x, minX, maxX));
    const cy = Math.round(clamp(rc.y, minY, maxY));
    const rect = { x: cx, y: cy, w: cw, h: ch, side: rc.side };
    let score = i * 4;
    score += (Math.abs(cx - rc.x) + Math.abs(cy - rc.y)) * 3.0;
    for (let oi = 0; oi < obstacles.length; oi++) {
      score += aabbOverlapArea(rect, obstacles[oi]) * 40.0;
    }
    if (anchorPlateRect) {
      const paddedAnchor = {
        x: anchorPlateRect.x - 4,
        y: anchorPlateRect.y - 4,
        w: anchorPlateRect.w + 8,
        h: anchorPlateRect.h + 8
      };
      score += aabbOverlapArea(rect, paddedAnchor) * 200.0;
    }
    for (let pi = 0; pi < placedPlateRects.length; pi++) {
      const pr = placedPlateRects[pi];
      const padded = { x: pr.x - 2, y: pr.y - 2, w: pr.w + 4, h: pr.h + 4 };
      score += aabbOverlapArea(rect, padded) * 60.0;
    }
    if (score < bestScore) {
      bestScore = score;
      best = rect;
    }
  }
  return best || {
    x: Math.round(clamp(sp.x - cw * 0.5, minX, maxX)),
    y: Math.round(clamp(sp.y - ch - 46, minY, maxY)),
    w: cw,
    h: ch,
    side: 'top'
  };
}

function solveOverlayPlateLayout(plates, fixedObstacles, bounds, hoverCardRect = null, subpixel = false) {
  const sorted = plates.slice().sort((a, b) => {
    if ((b.priority || 0) !== (a.priority || 0)) return (b.priority || 0) - (a.priority || 0);
    const dy = Math.round(a.y) - Math.round(b.y);
    if (dy !== 0) return dy;
    const dx = Math.round(a.x) - Math.round(b.x);
    if (dx !== 0) return dx;
    return String(a.id || '').localeCompare(String(b.id || ''));
  });

  const hardObstacles = fixedObstacles.slice();
  if (hoverCardRect) {
    hardObstacles.push({
      x: hoverCardRect.x - 4,
      y: hoverCardRect.y - 4,
      w: hoverCardRect.w + 8,
      h: hoverCardRect.h + 8
    });
  }

  const placed = [];
  const defaultGap = 3;
  const isFree = (rx, ry, w, h, pad) => {
    const test = { x: rx, y: ry, w, h };
    for (let i = 0; i < hardObstacles.length; i++) {
      if (aabbIntersects(test, hardObstacles[i], 0)) return false;
    }
    for (let i = 0; i < placed.length; i++) {
      if (aabbIntersects(test, placed[i].rect, pad)) return false;
    }
    return true;
  };

  const clampPos = (x, y, w, h) => {
    const cx = clamp(x, bounds.minX, Math.max(bounds.minX, bounds.maxX - w));
    const cy = clamp(y, bounds.minY, Math.max(bounds.minY, bounds.maxY - h));
    return subpixel ? { x: cx, y: cy } : { x: Math.round(cx), y: Math.round(cy) };
  };

  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    const gap = p.kind === 'unit_plate' ? 6 : (p.kind === 'target_avail' ? 4 : defaultGap);
    const base = clampPos(p.x, p.y, p.w, p.h);

    // If a secondary plate's natural anchor sits directly underneath the black hover aim card,
    // prefer nudging away cleanly, or hide it if no close slot exists so the card stays crisp.
    const underHoverCard = Boolean(hoverCardRect && aabbIntersects({ x: base.x, y: base.y, w: p.w, h: p.h }, hoverCardRect, 2));

    if (isFree(base.x, base.y, p.w, p.h, gap)) {
      placed.push({ plate: p, rect: { x: base.x, y: base.y, w: p.w, h: p.h }, shiftDist: 0 });
      continue;
    }

    const maxShift = Math.min(52, p.maxShift ?? 52);
    const candidates = [];

    // 1. Direct push-apart proposals around every colliding blocker (cardinal + diagonal separation for dense clusters)
    const testBase = { x: base.x, y: base.y, w: p.w, h: p.h };
    const blockers = [];
    for (let hi = 0; hi < hardObstacles.length; hi++) {
      if (aabbIntersects(testBase, hardObstacles[hi], gap)) blockers.push(hardObstacles[hi]);
    }
    for (let pi = 0; pi < placed.length; pi++) {
      if (aabbIntersects(testBase, placed[pi].rect, gap)) blockers.push(placed[pi].rect);
    }
    for (let bi = 0; bi < blockers.length; bi++) {
      const b = blockers[bi];
      candidates.push(
        { x: base.x, y: b.y - p.h - gap },
        { x: base.x, y: b.y + b.h + gap },
        { x: b.x - p.w - gap, y: base.y },
        { x: b.x + b.w + gap, y: base.y },
        { x: b.x - p.w - gap, y: b.y - p.h - gap },
        { x: b.x + b.w + gap, y: b.y - p.h - gap },
        { x: b.x - p.w - gap, y: b.y + b.h + gap },
        { x: b.x + b.w + gap, y: b.y + b.h + gap }
      );
    }

    // 2. Deterministic concentric ring search tightly bounded within maxShift <= 52px
    const stepY = Math.max(8, Math.min(13, Math.round(p.h * 0.40) + 2));
    const stepX = Math.max(10, Math.min(18, Math.round(p.w * 0.30) + 2));
    for (let ring = 1; ring <= 6; ring++) {
      const dy = ring * stepY;
      const dx = ring * stepX;
      candidates.push(
        { x: base.x, y: base.y - dy },
        { x: base.x, y: base.y + dy },
        { x: base.x - dx, y: base.y },
        { x: base.x + dx, y: base.y },
        { x: base.x - dx, y: base.y - dy },
        { x: base.x + dx, y: base.y - dy },
        { x: base.x - dx, y: base.y + dy },
        { x: base.x + dx, y: base.y + dy }
      );
    }

    let bestSlot = null;
    let bestDistSq = Infinity;
    for (let ci = 0; ci < candidates.length; ci++) {
      const c = clampPos(candidates[ci].x, candidates[ci].y, p.w, p.h);
      const distSq = (c.x - base.x) * (c.x - base.x) + (c.y - base.y) * (c.y - base.y);
      if (distSq > maxShift * maxShift) continue;
      if (distSq >= bestDistSq) continue;
      if (isFree(c.x, c.y, p.w, p.h, gap)) {
        bestDistSq = distSq;
        bestSlot = c;
      }
    }

    // Fallback pass with tighter 1px gap strictly inside maxShift (never overshoot 52px!)
    if (!bestSlot) {
      for (let ci = 0; ci < candidates.length; ci++) {
        const c = clampPos(candidates[ci].x, candidates[ci].y, p.w, p.h);
        const distSq = (c.x - base.x) * (c.x - base.x) + (c.y - base.y) * (c.y - base.y);
        if (distSq > maxShift * maxShift) continue;
        if (distSq >= bestDistSq) continue;
        if (isFree(c.x, c.y, p.w, p.h, 1)) {
          bestDistSq = distSq;
          bestSlot = c;
        }
      }
    }

    if (bestSlot) {
      const shiftDist = Math.hypot(bestSlot.x - base.x, bestSlot.y - base.y);
      // Secondary labels pushed far out from underneath the hover fire card are suppressed to keep aim view clean
      if (underHoverCard && p.canHide !== false && shiftDist > 68) {
        continue;
      }
      placed.push({ plate: p, rect: { x: bestSlot.x, y: bestSlot.y, w: p.w, h: p.h }, shiftDist });
    }
    // If no collision-free slot exists, drop low-priority plate cleanly -> guarantees overlapCount === 0
  }

  return placed;
}

function getFactionPalette(faction) {
  if (faction === 'red') {
    return {
      hull: '#684439',
      hullDark: '#4a2f27',
      hullLight: '#85584a',
      armor: '#594238',
      uniform: '#6c493b',
      uniformDark: '#4d3329',
      iff: '#ef4444',
      iffBright: '#fca5a5',
      glow: 'rgba(239, 68, 68, 0.35)'
    };
  }
  return {
    hull: '#4b6b45',
    hullDark: '#334a2f',
    hullLight: '#64895d',
    armor: '#3f5a5e',
    uniform: '#486841',
    uniformDark: '#2f472b',
    iff: '#3b82f6',
    iffBright: '#93c5fd',
    glow: 'rgba(59, 130, 246, 0.35)'
  };
}

// ═══════════════════════════════════════════════════════════════════════
// TerrGfx — Procedural Isometric Terrain & Diorama Cutaway Drawing
// ═══════════════════════════════════════════════════════════════════════

export const TerrGfx = {
  /**
   * Draw isometric ground tile surface (centered at 0,0).
   */
  drawGround(ctx, state, tile, elev, timeSec) {
    const type = tile.type || 'grass';
    const weather = state.weather || 'clear';
    const v = tile.variant ?? (tile.x * 31 + tile.y * 17);
    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;

    ctx.save();
    drawIsoDiamondPath(ctx, hw, hh);

    switch (type) {
      case 'water':
        this._drawWater(ctx, tile, weather, timeSec, hw, hh);
        break;
      case 'road':
        this._drawRoad(ctx, state, tile, weather, hw, hh);
        break;
      case 'bridge':
      case 'pontoon':
        this._drawBridge(ctx, state, tile, weather, timeSec, hw, hh);
        break;
      case 'forest':
        this._drawForestBase(ctx, tile, weather, v, hw, hh);
        break;
      case 'urban_block':
        this._drawUrbanBase(ctx, '#262b33', '#1a1e24', tile, weather);
        break;
      case 'building':
        this._drawUrbanBase(ctx, '#474c58', '#383c47', tile, weather);
        break;
      case 'ruins':
        this._drawRuins(ctx, tile, weather, v, hw, hh);
        break;
      case 'crater':
        this._drawCrater(ctx, tile, weather, v);
        break;
      case 'trench':
        this._drawTrench(ctx, tile, weather, v);
        break;
      case 'bunker':
        this._drawGrassBase(ctx, tile, weather, v, hw, hh, true);
        break;
      case 'minefield':
        this._drawMinefield(ctx, state, tile, weather, v, hw, hh);
        break;
      case 'grass':
      default:
        this._drawGrassBase(ctx, tile, weather, v, hw, hh, false);
        break;
    }

    // Subtle elevation shading + crisp tactical bevel
    if (elev > 0) {
      drawIsoDiamondPath(ctx, hw, hh);
      ctx.fillStyle = `rgba(255, 255, 230, ${elev * 0.03})`;
      ctx.fill();
    }

    // Scorch decal on battle-damaged terrain
    if (tile.scorched && type !== 'water') {
      ctx.fillStyle = 'rgba(20, 16, 12, 0.35)';
      ctx.beginPath();
      ctx.ellipse(
        (hash2d(tile.x, tile.y, 9) - 0.5) * 14,
        (hash2d(tile.x, tile.y, 10) - 0.5) * 6,
        10,
        5,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    drawIsoDiamondPath(ctx, hw, hh);
    ctx.strokeStyle = type === 'water' ? 'rgba(15, 40, 70, 0.32)' : 'rgba(10, 14, 18, 0.24)';
    ctx.lineWidth = 0.7;
    ctx.stroke();
    ctx.restore();
  },

  /**
   * Draw inner elevation skirts where tile is higher than SW or SE neighbor.
   */
  drawInnerCliffFaces(ctx, state, x, y, elev) {
    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    const swElev = isInBounds(state, x, y + 1) ? getElevation(state, x, y + 1) : elev;
    const seElev = isInBounds(state, x + 1, y) ? getElevation(state, x + 1, y) : elev;

    if (elev > swElev) {
      const drop = (elev - swElev) * ELEV_STEP;
      ctx.fillStyle = '#43382c';
      ctx.beginPath();
      ctx.moveTo(-hw, 0);
      ctx.lineTo(0, hh);
      ctx.lineTo(0, hh + drop);
      ctx.lineTo(-hw, drop);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#3d4330';
      ctx.beginPath();
      ctx.moveTo(-hw, 0);
      ctx.lineTo(0, hh);
      ctx.lineTo(0, hh + Math.min(3, drop));
      ctx.lineTo(-hw, Math.min(3, drop));
      ctx.closePath();
      ctx.fill();
    }

    if (elev > seElev) {
      const drop = (elev - seElev) * ELEV_STEP;
      ctx.fillStyle = '#332a20';
      ctx.beginPath();
      ctx.moveTo(0, hh);
      ctx.lineTo(hw, 0);
      ctx.lineTo(hw, drop);
      ctx.lineTo(0, hh + drop);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#2f3526';
      ctx.beginPath();
      ctx.moveTo(0, hh);
      ctx.lineTo(hw, 0);
      ctx.lineTo(hw, Math.min(3, drop));
      ctx.lineTo(0, hh + Math.min(3, drop));
      ctx.closePath();
      ctx.fill();
    }
  },

  /**
   * Draw volumetric 3D Earth Cutaway ("срез земли") along the SW and SE map edges.
   */
  drawEdgeCutaway(ctx, state, tile, elev) {
    const isSwEdge = tile.y === state.height - 1;
    const isSeEdge = tile.x === state.width - 1;
    if (!isSwEdge && !isSeEdge) return;

    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    // Flat tabletop base: higher elevation tiles show thicker soil cross-section
    const depth = 26 + elev * ELEV_STEP;
    const isWater = tile.type === 'water';
    const isFrost = state.weather === 'winter_frost';
    const isRoad = tile.type === 'road' || tile.type === 'bridge';

    const drawFace = (x1, y1, x2, y2, shade) => {
      const topLip = 3.5;
      const soilH = 6.5;
      const clayH = 9.0;

      // Top rim (grass turf / asphalt / frozen or liquid water slab)
      if (isWater) {
        ctx.fillStyle = isFrost
          ? (shade === 'sw' ? '#9fd0ec' : '#7eb6d9')
          : (shade === 'sw' ? '#1c5c8c' : '#144369');
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x2, y2 + 9);
        ctx.lineTo(x1, y1 + 9);
        ctx.closePath();
        ctx.fill();

        // Riverbed below water
        ctx.fillStyle = shade === 'sw' ? '#2e2a26' : '#211e1b';
        ctx.beginPath();
        ctx.moveTo(x1, y1 + 9);
        ctx.lineTo(x2, y2 + 9);
        ctx.lineTo(x2, y2 + depth);
        ctx.lineTo(x1, y1 + depth);
        ctx.closePath();
        ctx.fill();
      } else {
        // Turf / road overhang
        let lipCol = shade === 'sw' ? '#3d6b2d' : '#2e5222';
        if (isFrost) lipCol = shade === 'sw' ? '#b7cedb' : '#94aebf';
        if (isRoad) lipCol = shade === 'sw' ? '#585a56' : '#414340';
        ctx.fillStyle = lipCol;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.lineTo(x2, y2 + topLip);
        ctx.lineTo(x1, y1 + topLip);
        ctx.closePath();
        ctx.fill();

        // Dark topsoil layer
        ctx.fillStyle = shade === 'sw' ? '#433022' : '#322318';
        ctx.beginPath();
        ctx.moveTo(x1, y1 + topLip);
        ctx.lineTo(x2, y2 + topLip);
        ctx.lineTo(x2, y2 + topLip + soilH);
        ctx.lineTo(x1, y1 + topLip + soilH);
        ctx.closePath();
        ctx.fill();

        // Ochre clay / earth strata
        ctx.fillStyle = shade === 'sw' ? '#634730' : '#4a3523';
        ctx.beginPath();
        ctx.moveTo(x1, y1 + topLip + soilH);
        ctx.lineTo(x2, y2 + topLip + soilH);
        ctx.lineTo(x2, y2 + topLip + soilH + clayH);
        ctx.lineTo(x1, y1 + topLip + soilH + clayH);
        ctx.closePath();
        ctx.fill();

        // Subtle sedimentary rock speckling
        ctx.fillStyle = 'rgba(25, 18, 12, 0.25)';
        const midX = (x1 + x2) * 0.5;
        const midY = (y1 + y2) * 0.5 + topLip + soilH + 4;
        ctx.fillRect(midX - 5, midY, 4, 2);
        ctx.fillRect(midX + 4, midY + 2, 3, 2);

        // Deep bedrock slate base
        ctx.fillStyle = shade === 'sw' ? '#2c2930' : '#1e1c22';
        ctx.beginPath();
        ctx.moveTo(x1, y1 + topLip + soilH + clayH);
        ctx.lineTo(x2, y2 + topLip + soilH + clayH);
        ctx.lineTo(x2, y2 + depth);
        ctx.lineTo(x1, y1 + depth);
        ctx.closePath();
        ctx.fill();
      }

      // Crisp bottom tabletop bevel highlight & outline
      ctx.strokeStyle = 'rgba(130, 155, 175, 0.22)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1 + depth);
      ctx.lineTo(x2, y2 + depth);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(8, 10, 14, 0.65)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1, y1 + depth);
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2, y2 + depth);
      ctx.stroke();
    };

    if (isSwEdge) drawFace(-hw, 0, 0, hh, 'sw');
    if (isSeEdge) drawFace(0, hh, hw, 0, 'se');
  },

  /**
   * Draw tall 3D terrain structures (forest trees, multi-story buildings, bunkers).
   */
  drawElevatedFeature(ctx, state, tile, isOccupied = false) {
    const type = tile.type;
    const weather = state.weather || 'clear';
    const v = tile.variant ?? (tile.x * 19 + tile.y * 43);

    if (type === 'forest') {
      ctx.save();
      if (isOccupied) ctx.globalAlpha = 0.72;
      const isFrost = weather === 'winter_frost';
      const isMud = weather === 'mud_thaw';
      const trees = [
        { tx: -11, ty: -3, s: 0.9 },
        { tx: 10, ty: -2, s: 0.85 },
        { tx: -1, ty: -7, s: 1.05 }
      ];
      for (let i = 0; i < trees.length; i++) {
        const tr = trees[i];
        const jx = (hash2d(tile.x, tile.y, i + 1) - 0.5) * 4;
        const jy = (hash2d(tile.x, tile.y, i + 11) - 0.5) * 3;
        const px = tr.tx + jx;
        const py = tr.ty + jy;
        const s = tr.s;

        // Shadow
        ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
        ctx.beginPath();
        ctx.ellipse(px + 2, py + 7 * s, 6 * s, 2.8 * s, 0, 0, Math.PI * 2);
        ctx.fill();

        // Trunk
        ctx.fillStyle = '#4e351d';
        ctx.fillRect(px - 1.2, py + 1, 2.4, 6 * s);

        // 3-tier muted autumn/wartime Donbas pine & brush foliage
        const cDark = tile.scorched ? '#262920' : (isMud ? '#222b1e' : '#242e1f');
        const cMid = tile.scorched ? '#33362b' : (isMud ? '#2d3726' : '#303b28');
        const cTop = tile.scorched ? '#404336' : (isMud ? '#39442e' : '#3d4932');

        ctx.fillStyle = cDark;
        ctx.beginPath();
        ctx.moveTo(px, py - 8 * s);
        ctx.lineTo(px + 7.5 * s, py + 3 * s);
        ctx.lineTo(px - 7.5 * s, py + 3 * s);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = cMid;
        ctx.beginPath();
        ctx.moveTo(px, py - 13 * s);
        ctx.lineTo(px + 6 * s, py - 2 * s);
        ctx.lineTo(px - 6 * s, py - 2 * s);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = cTop;
        ctx.beginPath();
        ctx.moveTo(px, py - 17 * s);
        ctx.lineTo(px + 4 * s, py - 7 * s);
        ctx.lineTo(px - 4 * s, py - 7 * s);
        ctx.closePath();
        ctx.fill();

        if (isFrost) {
          ctx.fillStyle = 'rgba(225, 240, 255, 0.72)';
          ctx.beginPath();
          ctx.moveTo(px, py - 17 * s);
          ctx.lineTo(px + 3 * s, py - 11 * s);
          ctx.lineTo(px - 3 * s, py - 11 * s);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
      return;
    }

    if (type === 'building') {
      ctx.save();
      if (isOccupied) ctx.globalAlpha = 0.78;
      const bw = 22;
      const bh = 23 + (v % 3) * 3;
      const bx = -bw * 0.5;
      const by = -bh + 4;
      const isDamaged = tile.maxHp > 0 && tile.hp < tile.maxHp * 0.7;

      // Cast shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.beginPath();
      ctx.moveTo(bx + bw, by + bh);
      ctx.lineTo(bx + bw + 12, by + bh - 4);
      ctx.lineTo(bx + 12, by + bh - 8);
      ctx.lineTo(bx, by + bh);
      ctx.closePath();
      ctx.fill();

      // Front concrete panel wall (textured desaturated Soviet concrete)
      ctx.fillStyle = isDamaged ? '#545153' : '#5f636a';
      ctx.fillRect(bx, by, bw, bh);
      // Subtle concrete panel seams
      ctx.strokeStyle = 'rgba(20, 22, 26, 0.22)';
      ctx.lineWidth = 0.6;
      ctx.beginPath();
      ctx.moveTo(bx, by + bh * 0.5);
      ctx.lineTo(bx + bw, by + bh * 0.5);
      ctx.moveTo(bx + bw * 0.5, by);
      ctx.lineTo(bx + bw * 0.5, by + bh);
      ctx.stroke();

      // Right isometric side wall
      ctx.fillStyle = isDamaged ? '#3f3d3f' : '#464a51';
      ctx.beginPath();
      ctx.moveTo(bx + bw, by);
      ctx.lineTo(bx + bw + 7, by - 4);
      ctx.lineTo(bx + bw + 7, by + bh - 4);
      ctx.lineTo(bx + bw, by + bh);
      ctx.closePath();
      ctx.fill();

      // Roof slab + parapet
      ctx.fillStyle = weather === 'winter_frost' ? '#b8c8d8' : '#3d424e';
      ctx.beginPath();
      ctx.moveTo(bx - 1, by);
      ctx.lineTo(bx + 6, by - 5);
      ctx.lineTo(bx + bw + 8, by - 5);
      ctx.lineTo(bx + bw + 1, by);
      ctx.closePath();
      ctx.fill();

      // Roof sandbag parapet on tactical strongpoint + comms mast
      ctx.fillStyle = '#8a7a56';
      for (let sb = 0; sb < 4; sb++) {
        ctx.beginPath();
        ctx.ellipse(bx + 3 + sb * 5.2, by - 1, 2.7, 1.4, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(bx + 18, by - 3);
      ctx.lineTo(bx + 18, by - 11);
      ctx.stroke();

      // Bright lit firing-slit windows (high contrast vs dark urban_block barriers)
      const rows = Math.floor((bh - 5) / 6);
      for (let wy = 0; wy < rows; wy++) {
        for (let wx = 0; wx < 3; wx++) {
          const h = hash2d(tile.x, tile.y, wy * 7 + wx + 3);
          const broken = isDamaged && h > 0.65;
          ctx.fillStyle = broken
            ? '#1c181a'
            : h > 0.35
              ? 'rgba(253, 224, 128, 0.86)'
              : 'rgba(125, 211, 252, 0.65)';
          ctx.fillRect(bx + 2.5 + wx * 6.5, by + 3 + wy * 6, 4, 3.6);
        }
      }

      // Clear ground-floor open doorway + turquoise-green tactical cover lintel on enterable `building`
      ctx.fillStyle = '#070b10';
      ctx.fillRect(bx + bw * 0.5 - 3, by + bh - 6.5, 6, 6.5);
      ctx.fillStyle = '#2dd4bf';
      ctx.fillRect(bx + bw * 0.5 - 3.5, by + bh - 7.5, 7, 1.3);

      // Battle damage cracks
      if (isDamaged || tile.scorched) {
        ctx.strokeStyle = 'rgba(20, 18, 18, 0.75)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx + 4, by + 2);
        ctx.lineTo(bx + 9, by + 10);
        ctx.lineTo(bx + 7, by + 17);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (type === 'urban_block') {
      // Impassable blind industrial/warehouse barrier — lower, darker, flat roof, NO windows, NO doorway, rubble barrier
      const bw = 24;
      const bh = 13 + Math.floor(hash2d(tile.x, tile.y, 41) * 5);
      const bx = -12;
      const by = 4 - bh;

      ctx.save();
      // Ground shadow
      ctx.fillStyle = 'rgba(4, 6, 10, 0.48)';
      ctx.beginPath();
      ctx.moveTo(bx + bw, by + bh);
      ctx.lineTo(bx + bw + 9, by + bh - 4);
      ctx.lineTo(bx + bw + 9, by + bh - 1);
      ctx.lineTo(bx + 3, by + bh + 4);
      ctx.closePath();
      ctx.fill();

      // Dark blind front concrete wall (no windows, no doorway)
      ctx.fillStyle = '#262b33';
      ctx.fillRect(bx, by, bw, bh);
      // Subtle industrial corrugation ribs
      ctx.strokeStyle = 'rgba(12, 15, 20, 0.55)';
      ctx.lineWidth = 0.8;
      for (let rx = bx + 4; rx < bx + bw; rx += 5) {
        ctx.beginPath();
        ctx.moveTo(rx, by + 1);
        ctx.lineTo(rx, by + bh - 1);
        ctx.stroke();
      }
      // Sealed brick-rubble barricade across bottom front edge
      ctx.fillStyle = '#5c372d';
      ctx.fillRect(bx + 3, by + bh - 3.5, 7, 3.2);
      ctx.fillStyle = '#474c54';
      ctx.fillRect(bx + 11, by + bh - 4.0, 9, 3.8);

      // Darker side wall
      ctx.fillStyle = '#1d2128';
      ctx.beginPath();
      ctx.moveTo(bx + bw, by);
      ctx.lineTo(bx + bw + 6, by - 3.5);
      ctx.lineTo(bx + bw + 6, by + bh - 3.5);
      ctx.lineTo(bx + bw, by + bh);
      ctx.closePath();
      ctx.fill();

      // Flat industrial tar roof
      ctx.fillStyle = weather === 'winter_frost' ? '#8c9aa8' : '#232730';
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + 6, by - 3.5);
      ctx.lineTo(bx + bw + 6, by - 3.5);
      ctx.lineTo(bx + bw, by);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(71, 85, 105, 0.35)';
      ctx.lineWidth = 0.6;
      ctx.stroke();

      // Simple dark industrial vent box
      ctx.fillStyle = '#363c46';
      ctx.fillRect(bx + 6, by - 4.5, 7, 2.2);
      ctx.restore();
      return;
    }

    if (type === 'bunker') {
      ctx.save();
      if (isOccupied) ctx.globalAlpha = 0.8;
      // Sandbag collar
      ctx.fillStyle = '#7e7052';
      for (let i = -3; i <= 3; i++) {
        ctx.beginPath();
        ctx.ellipse(i * 4.2, 4, 3.2, 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Reinforced concrete pillbox dome
      ctx.fillStyle = '#5e6266';
      ctx.beginPath();
      ctx.arc(0, -1, 12, Math.PI, 0);
      ctx.lineTo(12, 4);
      ctx.lineTo(-12, 4);
      ctx.closePath();
      ctx.fill();

      // Concrete top bevel
      ctx.fillStyle = weather === 'winter_frost' ? '#b7cad8' : '#73787d';
      ctx.beginPath();
      ctx.ellipse(0, -6, 8, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();

      // Firing embrasure slit
      ctx.fillStyle = '#141618';
      ctx.fillRect(-6, -2.5, 12, 3);
      ctx.strokeStyle = '#2d3136';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(-6, -2.5, 12, 3);
      ctx.restore();
    }
  },

  /**
   * Draw camouflaged Supply Hub depot (tents, ammo crates, fuel drums, pennant).
   */
  drawSupplyHub(ctx, node, factionColor) {
    ctx.save();
    // Wooden pallet / concrete pad
    ctx.fillStyle = 'rgba(40, 44, 38, 0.65)';
    ctx.beginPath();
    ctx.moveTo(-14, 0);
    ctx.lineTo(0, -7);
    ctx.lineTo(14, 0);
    ctx.lineTo(0, 7);
    ctx.closePath();
    ctx.fill();

    // Camo logistics tent
    ctx.fillStyle = '#4e5d3b';
    ctx.beginPath();
    ctx.moveTo(-11, 1);
    ctx.lineTo(-11, -7);
    ctx.lineTo(-3, -12);
    ctx.lineTo(5, -7);
    ctx.lineTo(5, 1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#3b472c';
    ctx.beginPath();
    ctx.moveTo(-3, -12);
    ctx.lineTo(5, -7);
    ctx.lineTo(5, 1);
    ctx.lineTo(-3, 1);
    ctx.closePath();
    ctx.fill();

    // Ammo crates
    ctx.fillStyle = '#7b683e';
    ctx.fillRect(5, -4, 6, 4.5);
    ctx.strokeStyle = '#3a301c';
    ctx.lineWidth = 0.6;
    ctx.strokeRect(5, -4, 6, 4.5);

    // Fuel drums
    ctx.fillStyle = '#8b4534';
    ctx.fillRect(-13, -3, 3, 5);
    ctx.fillStyle = '#4a6b48';
    ctx.fillRect(-9.5, -2, 3, 5);

    // Faction pennant mast
    ctx.strokeStyle = '#cfd8dc';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-3, -12);
    ctx.lineTo(-3, -21);
    ctx.stroke();

    ctx.fillStyle = factionColor;
    ctx.beginPath();
    ctx.moveTo(-3, -21);
    ctx.lineTo(6, -18.5);
    ctx.lineTo(-3, -16);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  },

  // ── Private Ground Detail Painters ──

  _drawGrassBase(ctx, tile, weather, v, hw, hh, darker) {
    const g = ctx.createLinearGradient(-hw, -hh, hw, hh);
    if (weather === 'winter_frost') {
      g.addColorStop(0, darker ? '#75858c' : '#8a9aa3');
      g.addColorStop(0.5, darker ? '#65757d' : '#7b8c95');
      g.addColorStop(1, darker ? '#7b8b93' : '#94a5ae');
    } else if (weather === 'mud_thaw') {
      g.addColorStop(0, darker ? '#383b2b' : '#434532');
      g.addColorStop(0.5, darker ? '#413d2c' : '#4b4532');
      g.addColorStop(1, darker ? '#393d2c' : '#444633');
    } else {
      // Grounded autumn Donbas steppe palette: muted olive-ochre turf & dry burnt grass
      g.addColorStop(0, darker ? '#3e4431' : '#4b513b');
      g.addColorStop(0.5, darker ? '#363b2b' : '#424734');
      g.addColorStop(1, darker ? '#444834' : '#52563e');
    }
    ctx.fillStyle = g;
    ctx.fill();

    if (weather === 'mud_thaw') {
      // Muddy patches & rain puddle
      const px = (hash2d(tile.x, tile.y, 1) - 0.5) * 20;
      const py = (hash2d(tile.x, tile.y, 2) - 0.5) * 8;
      ctx.fillStyle = 'rgba(62, 49, 34, 0.55)';
      ctx.beginPath();
      ctx.ellipse(px, py, 9, 4.5, 0.2, 0, Math.PI * 2);
      ctx.fill();
      if (v % 3 === 0) {
        ctx.fillStyle = 'rgba(84, 102, 108, 0.32)';
        ctx.beginPath();
        ctx.ellipse(px + 2, py, 5, 2.2, 0.1, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weather === 'winter_frost') {
      ctx.fillStyle = 'rgba(215, 228, 238, 0.28)';
      ctx.beginPath();
      ctx.ellipse((hash2d(tile.x, tile.y, 3) - 0.5) * 18, (hash2d(tile.x, tile.y, 4) - 0.5) * 7, 10, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Dry steppe soil patch & muted autumn grass tufts (deterministic)
      if (v % 2 === 0) {
        const bx = (hash2d(tile.x, tile.y, 5) - 0.5) * 18;
        const by = (hash2d(tile.x, tile.y, 6) - 0.5) * 7;
        ctx.fillStyle = 'rgba(86, 73, 52, 0.26)';
        ctx.beginPath();
        ctx.ellipse(bx, by, 8, 3.6, 0.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(138, 132, 94, 0.30)';
      ctx.lineWidth = 0.7;
      for (let i = 0; i < 4; i++) {
        const gx = (hash2d(tile.x, tile.y, 20 + i) - 0.5) * 26;
        const gy = (hash2d(tile.x, tile.y, 30 + i) - 0.5) * 11;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx - 1.5, gy - 3.2);
        ctx.moveTo(gx + 1.5, gy);
        ctx.lineTo(gx + 2.5, gy - 2.8);
        ctx.stroke();
      }
    }
  },

  _drawForestBase(ctx, tile, weather, v, hw, hh) {
    ctx.fillStyle = weather === 'winter_frost' ? '#53626a' : '#2f3727';
    ctx.fill();
    ctx.fillStyle = 'rgba(18, 22, 14, 0.34)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 18, 8, 0, 0, Math.PI * 2);
    ctx.fill();
  },

  _drawRoad(ctx, state, tile, weather, hw, hh) {
    // Grass/mud shoulder outside road stripe
    this._drawGrassBase(ctx, tile, weather, tile.variant || 0, hw, hh, true);

    const isRoadLike = (nx, ny) => {
      const nt = getTile(state, nx, ny);
      return nt && (nt.type === 'road' || nt.type === 'bridge');
    };
    const nN = isRoadLike(tile.x, tile.y - 1);
    const nS = isRoadLike(tile.x, tile.y + 1);
    const nW = isRoadLike(tile.x - 1, tile.y);
    const nE = isRoadLike(tile.x + 1, tile.y);

    ctx.save();
    drawIsoDiamondPath(ctx, hw, hh);
    ctx.clip();

    const drawSegment = (x1, y1, x2, y2) => {
      // Dusty weathered grey asphalt roadbed
      ctx.strokeStyle = weather === 'mud_thaw' ? '#45443e' : '#4a4d50';
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Tire wear ruts & dust
      ctx.strokeStyle = 'rgba(24, 24, 22, 0.28)';
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Faded worn highway center stripe
      ctx.strokeStyle = 'rgba(186, 174, 130, 0.26)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
    };

    const hasNS = nN || nS;
    const hasWE = nW || nE;

    if (!hasNS && !hasWE) {
      drawSegment(-16, -8, 16, 8);
    } else {
      if (nN) drawSegment(0, 0, 16, -8);
      if (nS) drawSegment(0, 0, -16, 8);
      if (nW) drawSegment(0, 0, -16, -8);
      if (nE) drawSegment(0, 0, 16, 8);
      if (hasNS && !nN) drawSegment(0, 0, 16, -8);
      if (hasNS && !nS) drawSegment(0, 0, -16, 8);
      if (hasWE && !nW) drawSegment(0, 0, -16, -8);
      if (hasWE && !nE) drawSegment(0, 0, 16, 8);
    }
    ctx.restore();
  },

  _drawBridge(ctx, state, tile, weather, timeSec, hw, hh) {
    this._drawWater(ctx, tile, weather, timeSec, hw, hh);

    const nW = getTile(state, tile.x - 1, tile.y);
    const nE = getTile(state, tile.x + 1, tile.y);
    const alongX = (nW && (nW.type === 'road' || nW.type === 'bridge'))
      || (nE && (nE.type === 'road' || nE.type === 'bridge'));

    ctx.save();
    // Bridge deck span
    ctx.strokeStyle = '#6c727a';
    ctx.lineWidth = 16;
    ctx.beginPath();
    if (alongX) {
      ctx.moveTo(-18, -9);
      ctx.lineTo(18, 9);
    } else {
      ctx.moveTo(18, -9);
      ctx.lineTo(-18, 9);
    }
    ctx.stroke();

    // Guardrails
    ctx.strokeStyle = '#a0a8b0';
    ctx.lineWidth = 1.5;
    if (alongX) {
      ctx.beginPath();
      ctx.moveTo(-16, -15);
      ctx.lineTo(16, 1);
      ctx.moveTo(-16, -3);
      ctx.lineTo(16, 13);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(16, -15);
      ctx.lineTo(-16, 1);
      ctx.moveTo(16, -3);
      ctx.lineTo(-16, 13);
      ctx.stroke();
    }

    // Center stripe
    ctx.strokeStyle = 'rgba(235, 200, 90, 0.55)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    if (alongX) {
      ctx.moveTo(-16, -8);
      ctx.lineTo(16, 8);
    } else {
      ctx.moveTo(16, -8);
      ctx.lineTo(-16, 8);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  },

  _drawWater(ctx, tile, weather, timeSec, hw, hh) {
    if (weather === 'winter_frost') {
      const g = ctx.createLinearGradient(-hw, -hh, hw, hh);
      g.addColorStop(0, '#8dbbd8');
      g.addColorStop(0.5, '#a8d1ea');
      g.addColorStop(1, '#7eaec9');
      ctx.fillStyle = g;
      ctx.fill();

      // Ice cracks
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-12, -3);
      ctx.lineTo(-2, 1);
      ctx.lineTo(7, -4);
      ctx.moveTo(-2, 1);
      ctx.lineTo(4, 6);
      ctx.stroke();
      return;
    }

    const g = ctx.createLinearGradient(-hw, -hh, hw, hh);
    g.addColorStop(0, '#164570');
    g.addColorStop(0.5, '#205b8e');
    g.addColorStop(1, '#143f66');
    ctx.fillStyle = g;
    ctx.fill();

    // Animated wave ripples
    ctx.strokeStyle = 'rgba(130, 205, 255, 0.28)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i < 3; i++) {
      const phase = timeSec * 1.4 + i * 1.3 + tile.x * 0.4;
      const yOff = -5 + i * 5;
      const shift = Math.sin(phase) * 3;
      ctx.beginPath();
      ctx.moveTo(-16, yOff);
      ctx.quadraticCurveTo(-5 + shift, yOff - 2, 4, yOff);
      ctx.quadraticCurveTo(11 - shift, yOff + 2, 17, yOff);
      ctx.stroke();
    }
  },

  _drawUrbanBase(ctx, colA, colB, tile, weather) {
    const g = ctx.createLinearGradient(-24, -12, 24, 12);
    g.addColorStop(0, weather === 'winter_frost' ? '#7b8794' : colA);
    g.addColorStop(1, weather === 'winter_frost' ? '#616d7a' : colB);
    ctx.fillStyle = g;
    ctx.fill();
  },

  _drawRuins(ctx, tile, weather, v, hw, hh) {
    this._drawUrbanBase(ctx, '#43413b', '#312f2a', tile, weather);
    const frost = weather === 'winter_frost';

    // Scattered rubble base & crushed concrete gravel
    ctx.fillStyle = frost ? '#7c858e' : '#57534a';
    ctx.beginPath();
    ctx.ellipse(0, 1.5, 16, 8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Jagged back-left broken masonry wall (3D isometric rear corner)
    ctx.fillStyle = frost ? '#7a8088' : '#6e685e';
    ctx.beginPath();
    ctx.moveTo(-15, 0);
    ctx.lineTo(-15, -9);
    ctx.lineTo(-10, -12);
    ctx.lineTo(-6, -8);
    ctx.lineTo(-1, -11);
    ctx.lineTo(2, -5);
    ctx.lineTo(2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(20, 18, 16, 0.7)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Dark interior shadow & shattered window cutout
    ctx.fillStyle = '#24211e';
    ctx.fillRect(-12, -7.5, 4, 4);

    // Jagged back-right concrete wall slab
    ctx.fillStyle = frost ? '#666e76' : '#565249';
    ctx.beginPath();
    ctx.moveTo(4, -1);
    ctx.lineTo(4, -11);
    ctx.lineTo(9, -13);
    ctx.lineTo(13, -7);
    ctx.lineTo(15, -8);
    ctx.lineTo(15, 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tilted fallen concrete slabs & bricks on the ground
    ctx.fillStyle = '#7e786c';
    ctx.fillRect(-8, 1, 7, 3.5);
    ctx.fillStyle = '#8b4d3b';
    ctx.fillRect(2, 2.5, 4.5, 2.5);
    ctx.fillRect(-13, 3, 3.8, 2);

    // Exposed rusted rebar rods sticking out of broken concrete
    ctx.strokeStyle = '#9a5836';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-10, -11); ctx.lineTo(-13, -15.5);
    ctx.moveTo(-8, -10); ctx.lineTo(-7, -14.5);
    ctx.moveTo(9, -12); ctx.lineTo(12, -16);
    ctx.stroke();
  },

  _drawCrater(ctx, tile, weather, v) {
    this._drawGrassBase(ctx, tile, weather, v, TILE_W * 0.5, TILE_H * 0.5, true);
    const frost = weather === 'winter_frost';

    // Radial scorched blast streaks (ejecta rays)
    ctx.strokeStyle = 'rgba(20, 16, 12, 0.48)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + hash2d(tile.x, tile.y, i + 5) * 0.35;
      const r1 = 9 + hash2d(tile.x, tile.y, i + 15) * 3;
      const r2 = 16 + hash2d(tile.x, tile.y, i + 25) * 5;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1 * 0.52);
      ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2 * 0.52);
      ctx.stroke();
    }

    // Jagged polygonal blast rim (NO flat smooth brown circle!)
    const drawJaggedPoly = (rx, ry, seedOff) => {
      ctx.beginPath();
      const pts = 12;
      for (let i = 0; i < pts; i++) {
        const a = (i / pts) * Math.PI * 2;
        const jit = 0.8 + hash2d(tile.x, tile.y, seedOff + i) * 0.38;
        const px = Math.cos(a) * rx * jit;
        const py = Math.sin(a) * ry * jit;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Raised earth ejecta lip
    drawJaggedPoly(15.5, 8.2, 40);
    ctx.fillStyle = frost ? '#54585c' : '#5e4932';
    ctx.fill();
    ctx.strokeStyle = 'rgba(25, 19, 13, 0.65)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Inner steep charred slope
    drawJaggedPoly(11.5, 6.0, 60);
    const cg = ctx.createRadialGradient(-2, -1, 1, 0, 1, 12);
    cg.addColorStop(0, '#120e0a');
    cg.addColorStop(0.6, '#281f16');
    cg.addColorStop(1, '#443423');
    ctx.fillStyle = cg;
    ctx.fill();

    // Deep blackened crater pit + cracked rim highlights
    drawJaggedPoly(6.5, 3.4, 80);
    ctx.fillStyle = '#0e0b08';
    ctx.fill();

    // Scattered dirt clods around blast lip
    ctx.fillStyle = frost ? '#788088' : '#745c3f';
    for (let c = 0; c < 6; c++) {
      const a = c * 1.05 + hash2d(tile.x, tile.y, 90 + c);
      const cx = Math.cos(a) * 14.5;
      const cy = Math.sin(a) * 7.6;
      ctx.fillRect(cx - 1.5, cy - 1, 3, 2);
    }
  },

  _drawTrench(ctx, tile, weather, v) {
    this._drawGrassBase(ctx, tile, weather, v, TILE_W * 0.5, TILE_H * 0.5, false);
    const frost = weather === 'winter_frost';

    // Outer excavated earth spoil parapet along zig-zag trench
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = frost ? '#686e72' : '#6c563a';
    ctx.lineWidth = 13.5;
    ctx.beginPath();
    ctx.moveTo(-17, 2.5);
    ctx.lineTo(-8, -3.5);
    ctx.lineTo(1, 2.2);
    ctx.lineTo(10, -3.5);
    ctx.lineTo(17, 1.5);
    ctx.stroke();

    // Inner timber-shored trench wall highlight
    ctx.strokeStyle = '#4c3b26';
    ctx.lineWidth = 8.4;
    ctx.beginPath();
    ctx.moveTo(-17, 2.5);
    ctx.lineTo(-8, -3.5);
    ctx.lineTo(1, 2.2);
    ctx.lineTo(10, -3.5);
    ctx.lineTo(17, 1.5);
    ctx.stroke();

    // Deep shadowed zig-zag trench floor
    ctx.strokeStyle = '#1b150e';
    ctx.lineWidth = 5.2;
    ctx.beginPath();
    ctx.moveTo(-16.5, 2.8);
    ctx.lineTo(-8, -3.0);
    ctx.lineTo(1, 2.6);
    ctx.lineTo(10, -3.0);
    ctx.lineTo(16.5, 1.8);
    ctx.stroke();

    // Wooden duckboard planks inside the zig-zag
    ctx.strokeStyle = 'rgba(138, 108, 72, 0.55)';
    ctx.lineWidth = 1;
    for (const [px, py] of [[-12, 0], [-4, -0.8], [5, -0.5], [13, -0.5]]) {
      ctx.beginPath();
      ctx.moveTo(px - 1.5, py - 1.5);
      ctx.lineTo(px + 1.5, py + 1.5);
      ctx.stroke();
    }

    // Rear sandbag breastwork along upper zig-zag bends
    const bags = [
      [-13, -3.5], [-8, -6.5], [-3, -4.2],
      [6, -5.8], [11, -6.2], [15, -3.2]
    ];
    for (const [bx, by] of bags) {
      ctx.fillStyle = frost ? '#9da6a8' : '#9c8b64';
      ctx.beginPath();
      ctx.ellipse(bx, by, 2.9, 1.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3b3120';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  },

  /**
   * 2nd-layer Foreground Cover Parapet drawn OVER the lower half of entrenched infantry/crews
   * (coordinates centered on the unit sprite at 0,0; tile center is at y = +7).
   */
  drawCoverForeground(ctx, coverType, tile, weather = 'clear') {
    const frost = weather === 'winter_frost';
    ctx.save();
    if (coverType === 'trench') {
      // Foreground earth parapet lip right across soldier's waist/chest
      ctx.fillStyle = frost ? '#646b70' : '#655035';
      ctx.beginPath();
      ctx.moveTo(-16, 7);
      ctx.lineTo(-10, 2.5);
      ctx.lineTo(0, 4.5);
      ctx.lineTo(10, 2.5);
      ctx.lineTo(16, 7);
      ctx.lineTo(11, 10.5);
      ctx.lineTo(-11, 10.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#2a2014';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Sandbag row directly in front of entrenched soldier's torso
      const frontBags = [
        [-10.5, 4.0], [-5.2, 3.0], [0, 3.6], [5.2, 3.0], [10.5, 4.0],
        [-7.5, 6.2], [-2.2, 6.4], [2.8, 6.4], [7.8, 6.2]
      ];
      for (const [bx, by] of frontBags) {
        ctx.fillStyle = frost ? '#a6afb2' : '#a8966b';
        ctx.beginPath();
        ctx.ellipse(bx, by, 3.1, 1.7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#362c1c';
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
    } else if (coverType === 'crater') {
      // Foreground jagged crater lip & dirt clods hiding soldier's legs
      ctx.fillStyle = frost ? '#565b60' : '#58442e';
      ctx.beginPath();
      ctx.moveTo(-15, 6.5);
      ctx.lineTo(-10, 3.2);
      ctx.lineTo(-4, 4.6);
      ctx.lineTo(2, 2.8);
      ctx.lineTo(9, 4.4);
      ctx.lineTo(15, 6.8);
      ctx.lineTo(10, 10.2);
      ctx.lineTo(-10, 10.2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#231910';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // Charred edge & thrown clods
      ctx.fillStyle = '#2d2217';
      ctx.fillRect(-7, 4.8, 4.5, 2.2);
      ctx.fillRect(3, 4.5, 5, 2.2);
      ctx.fillStyle = frost ? '#848d94' : '#765e40';
      ctx.fillRect(-12, 6.5, 3, 2);
      ctx.fillRect(9.5, 6.5, 3.2, 2);
    } else if (coverType === 'ruins') {
      // Foreground jagged broken brick/concrete wall parapet with firing gap & rebar
      ctx.fillStyle = frost ? '#788088' : '#6a6359';
      ctx.beginPath();
      ctx.moveTo(-15, 9.5);
      ctx.lineTo(-15, 1.5);
      ctx.lineTo(-9, 0.5);
      ctx.lineTo(-4, 3.5);
      ctx.lineTo(3, 3.2);
      ctx.lineTo(8, 0.2);
      ctx.lineTo(14.5, 2.0);
      ctx.lineTo(14.5, 9.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#221f1c';
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // Shattered red brick accents & concrete rubble chunk in front
      ctx.fillStyle = '#8d4d3a';
      ctx.fillRect(-12.5, 3.5, 4.5, 2.5);
      ctx.fillRect(8.5, 3.0, 4, 2.5);
      ctx.fillStyle = '#857f73';
      ctx.fillRect(-6, 5.5, 11, 3.8);
      ctx.strokeStyle = '#332f2a';
      ctx.strokeRect(-6, 5.5, 11, 3.8);

      // Rebar tip sticking out of foreground breach
      ctx.strokeStyle = '#9a5836';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-9, 0.5); ctx.lineTo(-11, -3.0);
      ctx.moveTo(8, 0.2); ctx.lineTo(10.5, -2.8);
      ctx.stroke();
    }
    ctx.restore();
  },

  _drawMinefield(ctx, state, tile, weather, v, hw, hh) {
    this._drawGrassBase(ctx, tile, weather, v, hw, hh, false);
    const visibleToPlayer =
      tile.mineOwner === 'player'
      || (Array.isArray(tile.mineDetectedBy) && tile.mineDetectedBy.includes('player'));

    if (!visibleToPlayer) return;

    // Subtle hazard discs + warning triangle for owner/detector
    ctx.fillStyle = '#2b2b2b';
    const spots = [[-8, 1], [6, -2], [1, 4]];
    for (const [mx, my] of spots) {
      ctx.beginPath();
      ctx.ellipse(mx, my, 2.6, 1.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(mx, my, 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2b2b2b';
    }

    // Tiny hazard triangle badge
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.85)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(4, -2);
    ctx.lineTo(-4, -2);
    ctx.closePath();
    ctx.stroke();
  }
};

// ═══════════════════════════════════════════════════════════════════════
// UnitGfx — 25 Procedural Canvas 2D Vector Unit Sprites (Zero Emoji)
// ═══════════════════════════════════════════════════════════════════════

export const UnitGfx = {
  /**
   * Draw full unit on battlefield (ground shadow, selection halo, sprite, HUD badges).
   */
  drawUnit(ctx, unit, opts = {}) {
    const {
      selected = false,
      hovered = false,
      timeMs = 0,
      isPriority = false,
      lang = 'ru',
      coverType = null,
      tile = null,
      weather = 'clear',
      isHd = false,
      isFlir = false
    } = opts;

    const unitDef = UNIT_TYPES[unit.typeId];
    const spriteType = unitDef?.spriteType || unit.typeId;
    const faction = unit.faction || (unit.team === 'player' ? 'blue' : 'red');
    const pal = getFactionPalette(faction);
    const isAir = unitDef && (unitDef.chassis === 'air_low' || unitDef.chassis === 'air_high');
    const isEntrenched =
      Boolean(unitDef) &&
      !unitDef.staticObj &&
      (unitDef.chassis === 'foot' || unitDef.chassis === 'uav_crew') &&
      (coverType === 'trench' || coverType === 'crater' || coverType === 'ruins');

    ctx.save();

    // Compact FLIR thermal ground glow strictly UNDER the unit footprint (alpha <= 0.23, NEVER washing out sprite!)
    if (isFlir) {
      const heat = clamp((unitDef?.signature?.thermal ?? 4) / 10, 0.25, 1.0);
      const glowSp = hdAtlas.getVfx()?.flirUnderGlow;
      const underAlpha = clamp(0.11 + heat * 0.12, 0.11, 0.23);
      if (glowSp) {
        const sc = 0.72 + heat * 0.24; // stays strictly inside tile (max ~34x18px)
        const gw = glowSp.w * sc;
        const gh = glowSp.h * sc;
        ctx.save();
        ctx.globalAlpha = underAlpha;
        ctx.drawImage(glowSp.canvas, -gw * 0.5, 8 - gh * 0.5, gw, gh);
        ctx.restore();
      } else {
        ctx.fillStyle = `rgba(226, 238, 250, ${underAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(0, 8, 12 + heat * 3, 5 + heat * 1.5, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const isDamaged = unit.maxHp > 0 && unit.hp < unit.maxHp * 0.5;

    // Ground shadow (skip flat shadow in HD mode because pre-baked HD sprites include dense AO shadows)
    if (!isEntrenched && !isHd) {
      ctx.fillStyle = isAir ? 'rgba(0, 0, 0, 0.18)' : 'rgba(0, 0, 0, 0.34)';
      ctx.beginPath();
      ctx.ellipse(0, 9, isAir ? 10 : 12, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Neat low-profile tactical faction base trim in 2.5D HD ("аккуратная подложка базы" — BLUE vs RED)
    if (isHd) {
      const isRed = faction === 'red';
      ctx.save();
      ctx.fillStyle = isRed
        ? (isFlir ? 'rgba(239, 68, 68, 0.14)' : 'rgba(239, 68, 68, 0.16)')
        : (isFlir ? 'rgba(56, 189, 248, 0.14)' : 'rgba(56, 189, 248, 0.15)');
      ctx.beginPath();
      ctx.ellipse(0, 9.2, 15.2, 6.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isRed
        ? (isFlir ? 'rgba(248, 113, 113, 0.72)' : 'rgba(239, 68, 68, 0.68)')
        : (isFlir ? 'rgba(125, 211, 252, 0.72)' : 'rgba(56, 189, 248, 0.66)');
      ctx.lineWidth = 1.35;
      ctx.beginPath();
      ctx.ellipse(0, 9.2, 15.2, 6.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      // Subtle front/rear tactical heading ticks on base trim
      ctx.strokeStyle = isRed ? 'rgba(254, 202, 202, 0.75)' : 'rgba(224, 242, 254, 0.75)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-16.2, 9.2); ctx.lineTo(-13.6, 9.2);
      ctx.moveTo(13.6, 9.2); ctx.lineTo(16.2, 9.2);
      ctx.stroke();
      ctx.restore();
    }

    // Selection or hover halo
    if (selected) {
      const pulse = 0.55 + 0.45 * Math.sin(timeMs * 0.005);
      ctx.strokeStyle = '#f0c040';
      ctx.lineWidth = isHd ? 2.5 : 2.2;
      ctx.beginPath();
      ctx.ellipse(0, 9, 17.5, 7.5, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(240, 192, 64, ${pulse * 0.42})`;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.ellipse(0, 9, 20.5, 8.8, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (hovered) {
      ctx.strokeStyle = 'rgba(72, 176, 209, 0.78)';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.ellipse(0, 9, 16.5, 6.9, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Active EW pulsing dome indicator right around emitter unit
    if (unit.ewActive) {
      const ewWave = (timeMs * 0.002) % 1;
      ctx.strokeStyle = `rgba(168, 85, 247, ${0.55 * (1 - ewWave)})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(0, 6, 10 + ewWave * 15, 4 + ewWave * 6.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    const drawCoreSprite = () => {
      if (isHd) {
        const hdSp = hdAtlas.getUnitSprite(spriteType, faction, isFlir, isDamaged);
        if (hdSp) {
          hdAtlas.blit(ctx, hdSp, 0, 0);
          // Permanent Battleships sector battle-scar decals directly on the wounded unit's hull!
          if (unit.maxHp > 0 && unit.hp < unit.maxHp) {
            const dmgRec = damageTracker.getRecord(unit);
            if (dmgRec?.sectors) {
              for (let sIdx = 0; sIdx < 4; sIdx++) {
                const stVal = dmgRec.sectors[sIdx];
                if (stVal > NODE_INTACT) {
                  const scarSp = hdAtlas.getScarDecal(
                    dmgRec.archetype,
                    sIdx,
                    dmgRec.flankSide,
                    isFlir,
                    stVal >= NODE_DESTROYED
                  );
                  if (scarSp) hdAtlas.blit(ctx, scarSp, 0, 0);
                }
              }
            }
          }
          hdAtlas.drawAnimatedUnitOverlay(ctx, spriteType, faction, timeMs, isFlir);
          return;
        }
      }
      this.drawSprite(ctx, spriteType, faction, timeMs, { isThumbnail: false, unit });
    };

    // Draw the unit sprite (with 2-layer depth clipping + foreground parapet when entrenched!)
    if (isEntrenched) {
      const sinkY = coverType === 'trench' ? 4.4 : coverType === 'crater' ? 4.8 : 2.8;
      const clipBottomY = coverType === 'ruins' ? 4.8 : 3.6;

      ctx.save();
      ctx.beginPath();
      ctx.rect(-34, -40, 68, 40 + clipBottomY);
      ctx.clip();
      ctx.translate(0, sinkY);
      drawCoreSprite();
      ctx.restore();

      // Layer 2: Foreground parapet / sandbags / crater lip / broken wall drawn OVER soldier's lower body
      if (isHd) {
        const fgPack = hdAtlas.getWeatherPack(isFlir ? 'flir' : weather);
        const fgSp = fgPack?.coverFg?.[coverType];
        if (fgSp) hdAtlas.blit(ctx, fgSp, 0, 0);
        else TerrGfx.drawCoverForeground(ctx, coverType, tile, weather);
      } else {
        TerrGfx.drawCoverForeground(ctx, coverType, tile, weather);
      }
    } else {
      drawCoreSprite();
    }

    // HUD micro-badges (always cleanly above foreground parapet)
    this._drawUnitHud(ctx, unit, pal, isPriority, lang, isHd);

    ctx.restore();
  },

  /**
   * Draw clean vector sprite for a unit typeId / spriteType.
   * Works both in-world and inside Army Builder / Inspector thumbnails.
   */
  drawSprite(ctx, spriteType, faction = 'blue', timeMs = 0, opts = {}) {
    const pal = getFactionPalette(faction);
    const tSec = timeMs * 0.001;
    const isThumb = Boolean(opts.isThumbnail);
    const bob = isThumb ? 0 : Math.sin(tSec * 4.2) * 1.4;
    const rot = isThumb ? 0.6 : tSec * 14;

    ctx.save();
    switch (spriteType) {
      case 'inf': {
        // Buddy silhouette slightly behind
        ctx.fillStyle = pal.uniformDark;
        ctx.fillRect(-6, -6, 5, 9);
        ctx.beginPath();
        ctx.arc(-3.5, -8.5, 3, 0, Math.PI * 2);
        ctx.fill();
        // Front rifleman
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-2.5, -7, 6.5, 10.5);
        ctx.fillStyle = '#2d3339';
        ctx.fillRect(-2.5, -5, 6.5, 4); // plate carrier
        ctx.fillStyle = '#d6b497';
        ctx.beginPath();
        ctx.arc(0.5, -10, 3.3, 0, Math.PI * 2);
        ctx.fill();
        // Tactical helmet
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(0.5, -10.8, 3.8, Math.PI, 0);
        ctx.fill();
        // Rifle
        ctx.strokeStyle = '#1d2226';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-1, -2);
        ctx.lineTo(10, -8);
        ctx.stroke();
        // Legs
        ctx.fillStyle = '#22262a';
        ctx.fillRect(-2, 3.5, 2.2, 4.5);
        ctx.fillRect(1.5, 3.5, 2.2, 4.5);
        break;
      }

      case 'ass': {
        // Heavy operator + ballistic shield
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-3, -7, 7, 11);
        ctx.fillStyle = '#1f262d';
        ctx.fillRect(-2, -11.5, 6, 4);
        // Heavy helmet + glowing optic visor
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(1, -10.5, 4, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(-1.5, -11, 5, 1.8);
        // Ballistic shield with viewport
        ctx.fillStyle = '#2b343e';
        ctx.fillRect(-8, -9, 5.5, 13);
        ctx.strokeStyle = pal.iff;
        ctx.lineWidth = 0.9;
        ctx.strokeRect(-8, -9, 5.5, 13);
        ctx.fillStyle = '#93c5fd';
        ctx.fillRect(-6.8, -7, 3, 2);
        // Carbine barrel
        ctx.strokeStyle = '#15191d';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(4, -3);
        ctx.lineTo(10, -6);
        ctx.stroke();
        break;
      }

      case 'atg': {
        // Kneeling ATGM gunner
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-6, -4, 6, 8);
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(-3, -7.5, 3.4, 0, Math.PI * 2);
        ctx.fill();
        // Tripod
        ctx.strokeStyle = '#3a3f45';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(2, -5);
        ctx.lineTo(-1, 5);
        ctx.moveTo(2, -5);
        ctx.lineTo(6, 5);
        ctx.stroke();
        // Launch tube + CLU optic
        ctx.fillStyle = '#4e5d48';
        ctx.fillRect(-2, -10, 14, 3.4);
        ctx.fillStyle = '#24292e';
        ctx.fillRect(0, -13, 4, 3);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(11.5, -10, 3, 3.4);
        break;
      }

      case 'mor': {
        // Baseplate + angled 82mm mortar tube + kneeling crew
        ctx.fillStyle = '#343a40';
        ctx.fillRect(-6, 3, 12, 3);
        ctx.save();
        ctx.translate(-1, 3);
        ctx.rotate(-0.42);
        ctx.fillStyle = '#525b64';
        ctx.fillRect(-1.8, -15, 3.6, 15);
        ctx.fillStyle = '#7b848e';
        ctx.fillRect(-2.3, -15.5, 4.6, 2);
        ctx.restore();
        // Bipod
        ctx.strokeStyle = '#2a2e33';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-4, -7);
        ctx.lineTo(-8, 4);
        ctx.stroke();
        // Loader silhouette
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(4, -4, 5, 8);
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(6.5, -7, 3.1, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'fpv': {
        // Kneeling FPV operator in VR goggles holding twin-stick controller + tripod relay antenna
        // Kneeling legs & torso
        ctx.fillStyle = '#1f252b';
        ctx.fillRect(-5, 3, 7, 3); // kneeling boot/shin
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-4, -3.5, 6.5, 7);
        ctx.fillStyle = '#2a3138';
        ctx.fillRect(-4, -2, 6.5, 3.2); // vest
        // Head + helmet + glowing FPV goggles visor
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(-0.8, -6.5, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-3.6, -7.6, 5.8, 2.5);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(-2.8, -7.1, 4.2, 1.3); // visor glow
        // Twin-stick radio controller held in hands
        ctx.fillStyle = '#334155';
        ctx.fillRect(1.5, -1.5, 5.2, 3);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(2.4, -2.5, 0.8, 1.2);
        ctx.fillRect(4.8, -2.5, 0.8, 1.2);

        // Tripod relay antenna mast beside operator
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(9, 5); ctx.lineTo(10.5, 1); ctx.lineTo(12, 5);
        ctx.moveTo(10.5, 1); ctx.lineTo(10.5, -13);
        ctx.stroke();
        // Patch antenna head + radio wave arcs
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(8.5, -14.5, 4, 2.5);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(10.5, -14, 4.2, -2.4, -0.7);
        ctx.stroke();

        // Hovering Radio Micro-Quadrotor ready to launch
        const dy = -17 + bob;
        ctx.fillStyle = '#252c34';
        ctx.fillRect(-5.5, dy - 1.5, 11, 3);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-2.5, dy + 1.5, 5, 2.2); // PG-7 warhead
        ctx.strokeStyle = pal.iffBright;
        ctx.lineWidth = 0.9;
        const pts = [[-5.5, dy - 2], [5.5, dy - 2], [-5.5, dy + 2], [5.5, dy + 2]];
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.arc(pts[i][0], pts[i][1], 2.8, rot + i, rot + i + 2.4);
          ctx.stroke();
        }
        break;
      }

      case 'fpv_fiber': {
        // Kneeling FPV operator in goggles + controller + SILVER fiber-optic spool drum
        ctx.fillStyle = '#1f252b';
        ctx.fillRect(-6, 3, 7, 3);
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-5, -3.5, 6.5, 7);
        ctx.fillStyle = '#2a3138';
        ctx.fillRect(-5, -2, 6.5, 3.2);
        // Helmet + cyan-lit optical goggles
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(-1.8, -6.5, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-4.6, -7.6, 5.8, 2.5);
        ctx.fillStyle = '#67e8f9';
        ctx.fillRect(-3.8, -7.1, 4.2, 1.3);
        // Controller in hands
        ctx.fillStyle = '#334155';
        ctx.fillRect(1, -1.5, 4.8, 2.8);

        // Distinctive silver-metallic fiber-optic cable spool drum on ground beside operator
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.ellipse(9.5, 2.5, 4.2, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.9;
        ctx.stroke();
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.arc(9.5, 2.5, 1.5, 0, Math.PI * 2);
        ctx.fill();
        // Silver-cyan coiled fiber glint
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(9.5, 2.5, 2.8, 0.3, 4.8);
        ctx.stroke();

        // Hovering Fiber-Optic Quadrotor offset forward
        const dx = 3.5;
        const dy = -18 + bob;
        // Glinting silver-cyan fiber-optic strand running from spool to drone
        ctx.strokeStyle = '#bae6fd';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(9.5, 0);
        ctx.quadraticCurveTo(9, -9, dx, dy + 1.5);
        ctx.stroke();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.moveTo(9.5, 0);
        ctx.quadraticCurveTo(9, -9, dx, dy + 1.5);
        ctx.stroke();

        // Drone frame + warhead
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(dx - 5.5, dy - 1.5, 11, 3);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(dx - 2.2, dy + 1.5, 4.6, 2.2);
        ctx.strokeStyle = '#67e8f9';
        ctx.lineWidth = 0.9;
        const fpts = [[dx - 5.5, dy - 2], [dx + 5.5, dy - 2], [dx - 5.5, dy + 2], [dx + 5.5, dy + 2]];
        for (let i = 0; i < 4; i++) {
          ctx.beginPath();
          ctx.arc(fpts[i][0], fpts[i][1], 2.7, rot + i, rot + i + 2.4);
          ctx.stroke();
        }
        break;
      }

      case 'rec': {
        // Operator with rugged tablet
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-3.5, -3, 6, 8);
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(-0.5, -6.2, 3.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(-5, -1, 5, 3);
        // Fixed-wing / VTOL recon UAV hovering overhead
        const ry = -16 + bob * 0.9;
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath();
        ctx.moveTo(-12, ry);
        ctx.lineTo(0, ry - 2.5);
        ctx.lineTo(12, ry);
        ctx.lineTo(0, ry + 1.8);
        ctx.closePath();
        ctx.fill();
        // EO/IR Gimbal ball
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.arc(0, ry + 2.5, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(0, ry + 2.7, 1, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'bmb': {
        // Heavy agricultural hexacopter bomber drone
        const by = -14 + bob;
        ctx.fillStyle = '#334155';
        ctx.fillRect(-9, by - 2, 18, 3.5);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-4, by - 4, 8, 3);
        // Suspended mortar munitions
        ctx.fillStyle = '#ea580c';
        ctx.beginPath();
        ctx.ellipse(-2.5, by + 3.5, 1.8, 3.2, 0, 0, Math.PI * 2);
        ctx.ellipse(2.5, by + 3.5, 1.8, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        // Wide rotors
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.7)';
        ctx.lineWidth = 1;
        for (const rx of [-9, 0, 9]) {
          ctx.beginPath();
          ctx.arc(rx, by - 2, 3.2, rot, rot + 2.6);
          ctx.stroke();
        }
        break;
      }

      case 'ew': {
        // Armored tracked EW carrier + parabolic jamming dish
        ctx.fillStyle = pal.hull;
        ctx.fillRect(-11, -3, 22, 8);
        ctx.fillStyle = '#1b1f23';
        ctx.fillRect(-11, 4, 22, 3.5);
        // Telescopic mast + parabolic dish
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(-1.2, -16, 2.4, 13);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(0, -18, 5.5, Math.PI * 0.85, Math.PI * 0.15, true);
        ctx.closePath();
        ctx.fill();
        // Pulsing interference waves
        const pulse = isThumb ? 0 : (tSec * 2) % 1;
        ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
        ctx.lineWidth = 1;
        for (let i = 1; i <= 2; i++) {
          ctx.beginPath();
          ctx.arc(0, -18, 5 + i * 3.8 + pulse * 2, Math.PI * 1.15, Math.PI * 1.85);
          ctx.stroke();
        }
        break;
      }

      case 'rer_station': {
        // 6x6 mobile SIGINT vehicle + tall rotating directional antenna array
        ctx.fillStyle = pal.hull;
        ctx.fillRect(-12, -3, 24, 7.5);
        ctx.fillStyle = pal.hullDark;
        ctx.fillRect(-12, -8, 8, 5.5); // armored cab
        ctx.fillStyle = '#93c5fd';
        ctx.fillRect(-10, -7, 4, 2.5);
        // Wheels
        ctx.fillStyle = '#181b1f';
        for (const wx of [-8, 1, 8]) {
          ctx.beginPath();
          ctx.arc(wx, 5.5, 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
        // Tall SIGINT mast
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(4, -3);
        ctx.lineTo(4, -19);
        ctx.stroke();
        // Rotating interferometer crossbar array
        const span = Math.cos(isThumb ? 0.5 : tSec * 2.4) * 7;
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(4 - span, -18);
        ctx.lineTo(4 + span, -18);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(4 - span - 1, -20.5, 2, 5);
        ctx.fillRect(4 + span - 1, -20.5, 2, 5);
        break;
      }

      case 'supply_truck': {
        // Military 6x6 supply truck with canvas canopy & crates
        // Cargo bed
        ctx.fillStyle = pal.hullDark;
        ctx.fillRect(-4, -9, 16, 11);
        ctx.fillStyle = pal.hullLight;
        ctx.fillRect(-4, -10, 16, 3); // ribbed canvas top
        // Cab
        ctx.fillStyle = pal.hull;
        ctx.fillRect(-13, -7, 9, 9);
        ctx.fillStyle = 'rgba(147, 197, 253, 0.55)';
        ctx.fillRect(-11.5, -5.5, 5, 3.2);
        // Visible ammo crate & fuel drum on rear rack
        ctx.fillStyle = '#d97706';
        ctx.fillRect(7, -4, 4.5, 4);
        ctx.fillStyle = '#b91c1c';
        ctx.fillRect(12, -4, 2.5, 4.5);
        // Chassis & tires
        ctx.fillStyle = '#181b1f';
        for (const wx of [-9, 2, 8]) {
          ctx.beginPath();
          ctx.arc(wx, 3.5, 2.7, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'eng': {
        // Combat engineer with yellow helmet stripe & mine-detector sweep wand
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-3, -6, 6.5, 10);
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(0, -9, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(-3.5, -11.5, 7, 2); // engineering visor/stripe
        // Mine sweep wand
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(3, -2);
        ctx.lineTo(10, 6);
        ctx.stroke();
        ctx.strokeStyle = '#f59e0b';
        ctx.beginPath();
        ctx.ellipse(10, 6.5, 3.2, 1.4, 0, 0, Math.PI * 2);
        ctx.stroke();
        break;
      }

      case 'apc': {
        // 8x8 sloped APC / IFV with 30mm autocannon turret
        ctx.fillStyle = pal.hull;
        ctx.beginPath();
        ctx.moveTo(-14, -2);
        ctx.lineTo(-10, -8);
        ctx.lineTo(11, -8);
        ctx.lineTo(14, -2);
        ctx.lineTo(14, 3);
        ctx.lineTo(-14, 3);
        ctx.closePath();
        ctx.fill();
        // Turret + 30mm barrel
        ctx.fillStyle = pal.hullLight;
        ctx.fillRect(-4, -12, 8, 4);
        ctx.fillStyle = '#2d343b';
        ctx.fillRect(4, -10.8, 10, 1.8);
        // Wheels
        ctx.fillStyle = '#16191d';
        for (let i = -10; i <= 10; i += 6.5) {
          ctx.beginPath();
          ctx.arc(i, 4, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'tec': {
        // Fast armed tactical buggy with roll cage & heavy AA MG
        ctx.fillStyle = pal.hull;
        ctx.fillRect(-11, -4, 22, 6.5);
        // Roll cage & cab
        ctx.strokeStyle = pal.hullDark;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(-9, -9, 9, 5);
        ctx.fillStyle = 'rgba(147, 197, 253, 0.45)';
        ctx.fillRect(-8, -8, 5, 3);
        // Pintle AA machine gun
        ctx.fillStyle = '#262b30';
        ctx.fillRect(2, -10, 1.8, 6);
        ctx.fillRect(1, -11.5, 9, 2);
        // Off-road tires
        ctx.fillStyle = '#14171a';
        ctx.beginPath();
        ctx.arc(-7, 4, 3, 0, Math.PI * 2);
        ctx.arc(7, 4, 3, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'tnk': {
        // Heavy Main Battle Tank with ERA bricks & 125mm gun
        ctx.fillStyle = '#191d21';
        ctx.fillRect(-16, 1.5, 32, 5);
        for (let i = -12; i <= 12; i += 6) {
          ctx.fillStyle = '#333940';
          ctx.beginPath();
          ctx.arc(i, 4, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        // Hull
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.moveTo(-16, 1.5);
        ctx.lineTo(-12, -5.5);
        ctx.lineTo(13, -5.5);
        ctx.lineTo(16, 1.5);
        ctx.closePath();
        ctx.fill();
        // ERA reactive armor blocks
        ctx.fillStyle = pal.hullLight;
        for (const bx of [-11, -6, 5, 10]) {
          ctx.fillRect(bx, -5, 3.5, 2.5);
        }
        // Low-profile turret + 125mm gun
        ctx.fillStyle = pal.hull;
        ctx.beginPath();
        ctx.ellipse(0, -8.5, 8.5, 4.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2b3137';
        ctx.fillRect(7, -9.8, 16, 2.6);
        ctx.fillStyle = '#3b424a';
        ctx.fillRect(13, -10.3, 3.5, 3.5); // bore evacuator
        break;
      }

      case 'crm': {
        // Cruise missile with swept wings & exhaust glow
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(-12, 0);
        ctx.lineTo(10, -2.2);
        ctx.lineTo(14, 0);
        ctx.lineTo(10, 2.2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#64748b';
        ctx.beginPath();
        ctx.moveTo(-2, -1);
        ctx.lineTo(-8, -8);
        ctx.lineTo(-4, -1);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-2, 1);
        ctx.lineTo(-8, 8);
        ctx.lineTo(-4, 1);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(10, -1.5, 3.5, 3);
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(-13, 0, 2, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'for': {
        // Mobile reinforced concrete pillbox fortification
        ctx.fillStyle = '#686e73';
        ctx.fillRect(-13, -7, 26, 12);
        ctx.fillStyle = '#7f868c';
        ctx.fillRect(-14, -9, 28, 3);
        ctx.fillStyle = '#181b1e';
        ctx.fillRect(-8, -3, 16, 3); // firing slit
        ctx.fillStyle = '#8b7a58';
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.ellipse(i * 5, 5, 2.8, 1.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'hq_bunker': {
        // Reinforced Field HQ Command Post (КП) — bunker + blast door + SIGINT mast + Starlink dish
        // Perimeter sandbag blast berm
        ctx.fillStyle = '#7d6e4c';
        for (let i = -3; i <= 3; i++) {
          ctx.beginPath();
          ctx.ellipse(i * 4.8, 6.5, 3.2, 1.8, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // Main armored concrete blockhouse
        ctx.fillStyle = '#525b66';
        ctx.fillRect(-16, -9, 32, 15);
        ctx.fillStyle = '#38404a';
        ctx.fillRect(10, -9, 6, 15);
        // Camo-net roof slab with faction stripe
        ctx.fillStyle = pal.hullDark;
        ctx.fillRect(-17, -12, 34, 4);
        ctx.fillStyle = pal.iff;
        ctx.fillRect(-16, -11, 32, 1.5);
        // Armored blast door & lit command slit
        ctx.fillStyle = '#1b2026';
        ctx.fillRect(-5, -3, 10, 9);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(-5, -3, 10, 9);
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(-13, -5, 5, 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(8, -5, 4, 2);
        // Tall SIGINT / Radio Command Mast
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(-10, -12);
        ctx.lineTo(-10, -27);
        ctx.moveTo(-14, -23);
        ctx.lineTo(-6, -23);
        ctx.moveTo(-13, -19);
        ctx.lineTo(-7, -19);
        ctx.stroke();
        // Blinking command beacon at mast tip
        ctx.fillStyle = pal.iffBright;
        ctx.beginPath();
        ctx.arc(-10, -27.5, 1.8, 0, Math.PI * 2);
        ctx.fill();
        // White Starlink satellite terminal dish on right roof
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(8, -12);
        ctx.lineTo(8, -17);
        ctx.stroke();
        ctx.save();
        ctx.translate(8, -18);
        ctx.rotate(-0.35);
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-5, -1.5, 10, 3);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(-5, -1.5, 10, 3);
        ctx.restore();
        break;
      }

      case 'sat': {
        // Orbital recon satellite with solar wings + sensor dish
        ctx.save();
        ctx.translate(0, -8 + bob * 0.7);
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(-3, -4, 6, 8);
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(-15, -3.5, 11, 7);
        ctx.fillRect(4, -3.5, 11, 7);
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 0.6;
        ctx.strokeRect(-15, -3.5, 11, 7);
        ctx.strokeRect(4, -3.5, 11, 7);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(0, 6, 3.5, 0, Math.PI);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'bal': {
        // Ballistic missile TEL launcher pad
        ctx.fillStyle = pal.hullDark;
        ctx.fillRect(-10, 0, 20, 5);
        ctx.save();
        ctx.translate(0, 0);
        ctx.rotate(-0.35);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(-2.5, -21, 5, 20);
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(-2.5, -21);
        ctx.lineTo(0, -27);
        ctx.lineTo(2.5, -21);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'mrl': {
        // MLRS rocket launcher truck with elevated 12-tube pod
        ctx.fillStyle = pal.hull;
        ctx.fillRect(-13, -2, 26, 6.5);
        ctx.fillStyle = pal.hullDark;
        ctx.fillRect(-13, -8, 8, 6);
        // Rocket tube pod
        ctx.save();
        ctx.translate(2, -5);
        ctx.rotate(-0.28);
        ctx.fillStyle = '#363d44';
        ctx.fillRect(-6, -8, 15, 8);
        ctx.fillStyle = '#14171a';
        for (let r = 0; r < 2; r++) {
          for (let c = 0; c < 4; c++) {
            ctx.beginPath();
            ctx.arc(-3.5 + c * 3.5, -5.5 + r * 3.5, 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
        ctx.fillStyle = '#16191d';
        for (const wx of [-9, 1, 8]) {
          ctx.beginPath();
          ctx.arc(wx, 5.5, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }

      case 'hel': {
        // Attack helicopter with tandem cockpit, stub wings & spinning rotors
        ctx.save();
        ctx.translate(0, -6 + bob);
        ctx.fillStyle = pal.hull;
        ctx.beginPath();
        ctx.ellipse(-1, 0, 10, 4.2, 0, 0, Math.PI * 2);
        ctx.fill();
        // Tail boom
        ctx.fillRect(8, -1.5, 10, 2.2);
        ctx.fillRect(16, -5, 2, 5);
        // Tandem cockpit glass
        ctx.fillStyle = 'rgba(125, 211, 252, 0.65)';
        ctx.beginPath();
        ctx.ellipse(-5, -1, 5, 2.4, 0.25, Math.PI * 0.85, Math.PI * 1.9);
        ctx.fill();
        // Stub wing + ATGM pod
        ctx.fillStyle = '#2d343a';
        ctx.fillRect(-2, 1, 6, 3);
        // Spinning rotor blur
        const blade = Math.cos(rot * 0.7) * 16;
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-blade, -6);
        ctx.lineTo(blade, -6);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.fillRect(-1.5, -6.5, 3, 3);
        ctx.restore();
        break;
      }

      case 'par': {
        // Airborne paratrooper with overhead canopy
        ctx.fillStyle = pal.uniform;
        ctx.fillRect(-3, -4, 6, 8);
        ctx.fillStyle = pal.hullDark;
        ctx.beginPath();
        ctx.arc(0, -7.2, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.iff;
        ctx.beginPath();
        ctx.ellipse(0, -10.2, 3.8, 1.4, 0, 0, Math.PI * 2);
        ctx.fill();
        // Parachute canopy + lines
        ctx.fillStyle = 'rgba(203, 213, 225, 0.35)';
        ctx.beginPath();
        ctx.arc(0, -19, 9, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(-9, -19);
        ctx.lineTo(-2, -8);
        ctx.moveTo(9, -19);
        ctx.lineTo(2, -8);
        ctx.stroke();
        break;
      }

      case 'sbm': {
        // Swept-wing heavy strategic bomber
        ctx.save();
        ctx.translate(0, -7 + bob * 0.8);
        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.ellipse(0, 0, 14, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(2, -2);
        ctx.lineTo(-15, -9);
        ctx.lineTo(-11, -1);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(2, 2);
        ctx.lineTo(-15, 9);
        ctx.lineTo(-11, 1);
        ctx.closePath();
        ctx.fill();
        // 4 engine pods
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-7, -5.5, 4, 1.8);
        ctx.fillRect(-7, 3.7, 4, 1.8);
        ctx.restore();
        break;
      }

      case 'aid': {
        // Autonomous X-wing AI loitering munition with glowing red optical eye
        ctx.save();
        ctx.translate(0, -7 + bob);
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.ellipse(0, 0, 10, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.hullLight;
        ctx.beginPath();
        ctx.moveTo(1, -1);
        ctx.lineTo(-9, -7);
        ctx.lineTo(-5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(1, 1);
        ctx.lineTo(-9, 7);
        ctx.lineTo(-5, 0);
        ctx.closePath();
        ctx.fill();
        // Glowing autonomous optical seeker eye
        const eyeGlow = isThumb ? 0.95 : 0.55 + 0.45 * Math.sin(tSec * 6);
        ctx.fillStyle = `rgba(239, 68, 68, ${eyeGlow})`;
        ctx.beginPath();
        ctx.arc(8, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'usv': {
        // Explosive Unmanned Surface Vessel with water wake
        ctx.save();
        ctx.translate(0, bob * 0.6);
        // Water wake V
        ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-11, 1);
        ctx.lineTo(-17, -2);
        ctx.moveTo(-11, 2);
        ctx.lineTo(-17, 5);
        ctx.stroke();
        // Sleek dark grey hull
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(-12, 2);
        ctx.lineTo(-10, -2.5);
        ctx.lineTo(8, -2.5);
        ctx.lineTo(13, 0.5);
        ctx.lineTo(9, 3.5);
        ctx.lineTo(-10, 3.5);
        ctx.closePath();
        ctx.fill();
        // SATCOM dome + impact sensor mast
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.arc(-2, -3.5, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(10, -1, 2.5, 2);
        ctx.restore();
        break;
      }

      default: {
        // Clean vector diamond tactical marker (NO Unicode glyph)
        ctx.fillStyle = pal.hull;
        ctx.beginPath();
        ctx.moveTo(0, -10);
        ctx.lineTo(8, -2);
        ctx.lineTo(0, 6);
        ctx.lineTo(-8, -2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.iffBright;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        break;
      }
    }
    ctx.restore();
  },

  /** @private */
  _drawUnitHud(ctx, unit, pal, isPriority, lang, isHd = false) {
    const hpRatio = clamp((unit.hp || 0) / Math.max(1, unit.maxHp || 1), 0, 1);

    // HP Bar background (high-contrast dark border in 2.5D HD so it pops cleanly over textured terrain)
    ctx.fillStyle = isHd ? 'rgba(5, 8, 12, 0.94)' : 'rgba(8, 12, 16, 0.88)';
    ctx.fillRect(-14.5, -23.5, 29, 4.8);
    if (isHd) {
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.32)';
      ctx.lineWidth = 0.6;
      ctx.strokeRect(-14.5, -23.5, 29, 4.8);
    }
    ctx.fillStyle = hpRatio > 0.6 ? '#4caf50' : hpRatio > 0.3 ? '#f59e0b' : '#ef4444';
    ctx.fillRect(-13.4, -22.4, 26.8 * hpRatio, 2.6);

    // Compact Ammo / Battery bar directly under HP bar for instant 2.5D HD tactical legibility
    if (isHd) {
      const def = UNIT_TYPES[unit.typeId];
      const hasBat = unit.battery != null && def?.battery > 0;
      const hasAmmo = unit.ammo != null && def?.ammo > 0;
      if (hasBat || hasAmmo) {
        const resRatio = clamp(
          hasBat ? unit.battery / def.battery : unit.ammo / def.ammo,
          0,
          1
        );
        ctx.fillStyle = 'rgba(5, 8, 12, 0.9)';
        ctx.fillRect(-14.5, -18.4, 29, 2.4);
        ctx.fillStyle = hasBat
          ? (resRatio <= 0.25 ? '#f97316' : '#38bdf8')
          : (resRatio <= 0.25 ? '#ef4444' : '#eab308');
        ctx.fillRect(-13.6, -17.9, 27.2 * resRatio, 1.4);
      }
    }

    // Faction IFF badge dot
    ctx.fillStyle = pal.iff;
    ctx.beginPath();
    ctx.arc(-16.5, -21, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#05080c';
    ctx.lineWidth = isHd ? 1.0 : 0.7;
    ctx.stroke();

    // Veteran rank stars (1-3 crisp vector polygons)
    const rank = unit.veteranRank || 0;
    if (rank > 0) {
      for (let r = 0; r < Math.min(rank, 3); r++) {
        ctx.fillStyle = '#fbbf24';
        drawStarPolygon(ctx, -6 + r * 6, -27.5, 2.9, 1.3, 5);
        ctx.fill();
        if (isHd) {
          ctx.strokeStyle = '#090d12';
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }
      }
    }

    // AP pips below unit (friendly or spotted)
    const maxAp = Math.min(unit.maxAp || 0, 6);
    if (maxAp > 0 && unit.team === 'player') {
      const startX = -((maxAp - 1) * 4.2) * 0.5;
      if (isHd) {
        const pillW = maxAp * 4.2 + 4.5;
        roundRectPath(ctx, -pillW * 0.5, 11.4, pillW, 4.4, 2);
        ctx.fillStyle = 'rgba(6, 10, 15, 0.84)';
        ctx.fill();
      }
      for (let i = 0; i < maxAp; i++) {
        ctx.fillStyle = i < (unit.ap || 0) ? '#38bdf8' : 'rgba(42, 56, 74, 0.92)';
        ctx.beginPath();
        ctx.arc(startX + i * 4.2, 13.6, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Status warning chips (suppressed / immobilized / out_of_supply / low ammo/battery)
    let badgeX = 16;
    const drawBadge = (bgColor, shape) => {
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.arc(badgeX, -21, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0b0f14';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      ctx.strokeStyle = '#fff';
      ctx.fillStyle = '#fff';
      ctx.lineWidth = 1.1;
      if (shape === 'excl') {
        ctx.fillRect(badgeX - 0.6, -23.2, 1.2, 2.6);
        ctx.fillRect(badgeX - 0.6, -19.8, 1.2, 1.1);
      } else if (shape === 'lock') {
        ctx.beginPath();
        ctx.moveTo(badgeX - 2, -23);
        ctx.lineTo(badgeX + 2, -19);
        ctx.moveTo(badgeX + 2, -23);
        ctx.lineTo(badgeX - 2, -19);
        ctx.stroke();
      } else if (shape === 'supply') {
        ctx.beginPath();
        ctx.moveTo(badgeX - 2.2, -21);
        ctx.lineTo(badgeX - 0.6, -21);
        ctx.moveTo(badgeX + 0.6, -21);
        ctx.lineTo(badgeX + 2.2, -21);
        ctx.stroke();
      } else if (shape === 'low') {
        ctx.fillRect(badgeX - 1.5, -22.5, 3, 3);
      } else if (shape === 'med') {
        ctx.fillRect(badgeX - 2.2, -21.7, 4.4, 1.4);
        ctx.fillRect(badgeX - 0.7, -23.2, 1.4, 4.4);
      } else if (shape === 'concuss') {
        ctx.beginPath();
        ctx.arc(badgeX, -21, 2.0, 0, Math.PI * 1.4);
        ctx.stroke();
      }
      badgeX += 9;
    };

    if (unit.hasWounded) drawBadge('#dc2626', 'med');
    if (unit.status === 'concussed') drawBadge('#eab308', 'concuss');
    if (unit.status === 'suppressed') drawBadge('#f59e0b', 'excl');
    if (unit.status === 'immobilized') drawBadge('#ef4444', 'lock');
    // Supply status lives cleanly in right-side Unit Card (zero map clutter!)
    if ((unit.ammo !== null && unit.ammo <= 1) || (unit.battery !== null && unit.battery <= 1)) {
      drawBadge('#ea580c', 'low');
    }

    // Attachment micro-badges (K9 dog / Trench EW / Thermal Optics)
    const atts = Array.isArray(unit.attachments) ? unit.attachments : [];
    if (atts.length > 0 && unit.team === 'player') {
      let tagX = -15;
      ctx.font = 'bold 7.5px monospace';
      ctx.textAlign = 'left';
      for (const attId of atts) {
        const lbl = attId === 'k9_dog' ? 'K9' : attId === 'thermal_optics' ? 'IR' : 'EW';
        const col = attId === 'k9_dog' ? '#fde047' : attId === 'thermal_optics' ? '#f8fafc' : '#38bdf8';
        ctx.fillStyle = 'rgba(8, 12, 18, 0.85)';
        ctx.fillRect(tagX - 1, 5.5, 13, 8);
        ctx.fillStyle = col;
        ctx.fillText(lbl, tagX, 12);
        tagX += 14.5;
      }
    }

    // Wounded Golden Hour countdown pill
    if (unit.hasWounded && unit.team === 'player') {
      ctx.font = 'bold 8px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(127, 29, 29, 0.92)';
      ctx.fillRect(-13, -36, 26, 9);
      ctx.fillStyle = '#fecaca';
      ctx.fillText(`300:${unit.woundedTimer || 0}`, 0, -29);
    }

    // Stage 2.27-fix (?v=227b): Suppress ALL overhead 2D/DOM markers over hq_bunker (pure 3D field comms post only).
    if (false && unit.typeId === 'hq_bunker') {
      const maxHq = Math.max(1, Math.round(unit.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450));
      const curHq = Math.max(0, Math.round(unit.hp || 0));
      const intact = curHq >= Math.ceil(maxHq * 0.5);
      const label = `${lang === 'en' ? 'HQ' : 'ШТАБ'} ${curHq}/${maxHq}`;
      ctx.font = 'bold 8.5px monospace';
      const boxW = Math.max(46, Math.ceil(ctx.measureText(label).width + 8));
      ctx.textAlign = 'center';
      ctx.fillStyle = intact ? 'rgba(12, 24, 36, 0.94)' : 'rgba(127, 29, 29, 0.96)';
      ctx.fillRect(-boxW * 0.5, -38, boxW, 11);
      ctx.strokeStyle = intact ? '#fbbf24' : '#ef4444';
      ctx.lineWidth = 0.9;
      ctx.strokeRect(-boxW * 0.5, -38, boxW, 11);
      ctx.fillStyle = intact ? '#fde047' : '#fecaca';
      ctx.fillText(label, 0, -29.5);
    }

    // Spotted indicator on enemy
    if (unit.spotted && unit.team !== 'player') {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-14, -14);
      ctx.lineTo(-14, -18);
      ctx.lineTo(-10, -18);
      ctx.moveTo(14, -14);
      ctx.lineTo(14, -18);
      ctx.lineTo(10, -18);
      ctx.stroke();
    }
  }
};

/**
 * Draw crisp vector thumbnail onto a UI card or inspector <canvas>.
 * @param {HTMLCanvasElement} canvasEl
 * @param {string} typeId
 * @param {'blue'|'red'} [faction='blue']
 */
export function drawUnitThumbnail(canvasEl, typeId, faction = 'blue') {
  if (!canvasEl || typeof canvasEl.getContext !== 'function') return;
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;

  const w = canvasEl.width || 48;
  const h = canvasEl.height || 40;
  const def = UNIT_TYPES[typeId];
  const spriteType = def?.spriteType || typeId;
  const pal = getFactionPalette(faction);

  ctx.clearRect(0, 0, w, h);

  // Dark tactical slate backdrop with subtle radial glow
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.55, 2, w * 0.5, h * 0.55, Math.max(w, h) * 0.7);
  bg.addColorStop(0, pal.glow);
  bg.addColorStop(0.55, 'rgba(18, 25, 34, 0.92)');
  bg.addColorStop(1, 'rgba(10, 14, 20, 0.98)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle corner reticle ticks
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(2, 7); ctx.lineTo(2, 2); ctx.lineTo(7, 2);
  ctx.moveTo(w - 7, 2); ctx.lineTo(w - 2, 2); ctx.lineTo(w - 2, 7);
  ctx.moveTo(2, h - 7); ctx.lineTo(2, h - 2); ctx.lineTo(7, h - 2);
  ctx.moveTo(w - 7, h - 2); ctx.lineTo(w - 2, h - 2); ctx.lineTo(w - 2, h - 7);
  ctx.stroke();

  const scale = Math.min(w / 46, h / 38);
  ctx.save();
  ctx.translate(w * 0.5, h * 0.62);
  ctx.scale(scale, scale);
  const hdSp = hdAtlas.getUnitSprite(spriteType, faction, false);
  if (hdSp) {
    ctx.scale(0.86, 0.86);
    hdAtlas.blit(ctx, hdSp, 0, -2);
    hdAtlas.drawAnimatedUnitOverlay(ctx, spriteType, faction, 0, false);
  } else {
    UnitGfx.drawSprite(ctx, spriteType, faction, 0, { isThumbnail: true });
  }
  ctx.restore();
}

// ═══════════════════════════════════════════════════════════════════════
// Renderer — Full Tactical Isometric Viewport + Overlays + VFX + Minimap
// ═══════════════════════════════════════════════════════════════════════

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLCanvasElement|null} [minimapCanvas=null]
   */
  constructor(canvas, minimapCanvas = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.minimapCanvas = minimapCanvas;
    this.minimapCtx = minimapCanvas ? minimapCanvas.getContext('2d') : null;

    this.viewW = canvas.width || 1280;
    this.viewH = canvas.height || 720;
    this.dpr = 1;

    // Camera state (world center coordinates) — +38% starting zoom for full 16:9 tactical immersion
    this.camX = 0;
    this.camY = 0;
    this.camTargetX = 0;
    this.camTargetY = 0;
    this.zoom = 1.16;

    // Active VFX pools
    this.animations = [];
    this.particles = [];
    this.floatingTexts = [];
    this.supplyArcs = [];
    this.contactReveals = [];
    this._ambushCues = [];
    this._incomingFireArrowsSpawnedCount = 0;
    this._incomingFireArrowsRenderedCount = 0;
    // Pre-allocated 8-slot SquadCam hit-marker pool (zero hot-loop GC!)
    this._hitMarkers = Array.from({ length: 8 }, () => ({
      active: false,
      gx: 0,
      gy: 0,
      elapsed: 0,
      delay: 0,
      duration: 210,
      killed: false,
      weaponMode: 'mg'
    }));
    // Pre-allocated 8-slot 0-GC diegetic micro-callout pool above squads (~1.2-1.6s, zero HUD overlap!)
    this._calloutPool = Array.from({ length: 8 }, () => ({
      active: false,
      gx: 0,
      gy: 0,
      text: '',
      tone: 'info',
      elapsed: 0,
      duration: 1400
    }));
    this._hitMarkerTotalSpawned = 0;
    this._lastHitMarkerMeta = null;
    // Pre-allocated flat 16-slot floating-text AABB anti-overlap buffers (zero per-frame GC in render()!)
    this._ftPlacedX = new Float32Array(16);
    this._ftPlacedY = new Float32Array(16);
    this._ftPlacedW = new Float32Array(16);
    this._ftPlacedH = new Float32Array(16);
    this._ftOrderScratch = new Int32Array(16);
    this._lastFloatingOverlapCount = 0;
    this.weatherParticles = [];
    this._wrecks = [];
    this._unitRecoils = [];
    this._pendingAudioCues = [];
    this._aimLineSuppressMs = 0;
    this._unitSelectPulse2d = new Map();
    this._lastHoverState2d = { x: -1, y: -1, kind: 'none' };
    this._reactionSpawnCount = 0;
    this._pendingCutaways = [];
    this._trackMarks = new Map();
    this._camGlide = null;
    this._perfSamples = new Float32Array(60);
    this._perfCount = 0;
    this._perfIdx = 0;
    this._perfModeKey = '';
    this._lastWeatherKind = null;
    this._lastFrameMs = 0;

    // Documentary UAV Optics / FLIR / EW Interference & PiP FPV Cam state
    this._ewGlitchMs = 0;
    this._pipState = null;
    this._flirNoiseCanvas = null;
    this._flirNoisePattern = null;
    this._vignetteCache = { w: 0, h: 0, isFlir: null, grad: null };
    this._initFlirNoisePattern();
    // Pre-warm default HD atlas packs ('clear' + 'flir') once at startup for zero-hitch G/V toggling
    hdAtlas.ensureReady('clear');
    hdAtlas.ensureReady('flir');
    this.pipCanvas = typeof document !== 'undefined' ? document.getElementById('pip-canvas') : null;
    this.pipCtx = this.pipCanvas ? this.pipCanvas.getContext('2d') : null;
    this.pipWrap = typeof document !== 'undefined' ? document.getElementById('pip-cam-wrap') : null;
    this.pipTitleEl = typeof document !== 'undefined' ? document.getElementById('pip-title') : null;
    this.pipSubEl = typeof document !== 'undefined' ? document.getElementById('pip-sub') : null;
    this.canvas3d = typeof document !== 'undefined' ? document.getElementById('game-canvas-3d') : null;
    // Cached DOM refs & dirty-flag state so render() never touches DOM or runs getElementById when state is unchanged
    this._domCutCornerBtn = typeof document !== 'undefined' ? document.getElementById('btn-cam3d-cutaway') : null;
    this._domFpvCtrl = typeof document !== 'undefined' ? document.getElementById('fpv3d-controls') : null;
    this._domSkipFpvBtn = typeof document !== 'undefined' ? document.getElementById('btn-skip-fpv3d') : null;
    this._domSkipFlyBtn = typeof document !== 'undefined' ? document.getElementById('btn-skip-flyover') : null;
    this._domMapCorner = typeof document !== 'undefined' ? document.getElementById('map-corner-cam') : null;
    this._domGameScreen = typeof document !== 'undefined' ? document.getElementById('game-screen') : null;
    this._lastRenderDomFlags = {
      is3d: null,
      showFpvCtrl: null,
      flyStaged: null,
      hideMapCorner: null,
      fpvActive: null
    };
    // Reusable scratch collections for 2D projected HUD (ZERO per-frame Set/Array churn)
    this._overlayPlates = [];
    this._scratchEnterable = new Set();
    this._scratchThreatRing = new Set();
    this._scratchContactUid = new Set();
    this._scratchContactTile = new Set();
    this.cam3dBar = typeof document !== 'undefined' ? document.getElementById('cam3d-bar') : null;
    this.renderer3d = this.canvas3d ? new Renderer3D(this.canvas3d) : null;
    this._is3dActive = false;
    this._tiltPreset = 'std';

    // Projection synced pixel-for-pixel with MapEngine
    this._isoFn = isoToScreen;
    this._fromIsoFn = screenToIso;

    this.resize();
  }

  /**
   * Clear match-scoped transient decals (wrecks, particles, animations) on new match start.
   */
  resetMatchVisuals() {
    this.animations = [];
    this.particles = [];
    this.floatingTexts = [];
    this.supplyArcs = [];
    this.contactReveals = [];
    this._ambushCues = [];
    this._incomingFireArrowsSpawnedCount = 0;
    this._incomingFireArrowsRenderedCount = 0;
    if (Array.isArray(this._hitMarkers)) {
      for (let hi = 0; hi < this._hitMarkers.length; hi++) {
        this._hitMarkers[hi].active = false;
      }
    }
    if (Array.isArray(this._calloutPool)) {
      for (let ci = 0; ci < this._calloutPool.length; ci++) {
        this._calloutPool[ci].active = false;
      }
    }
    this._hitMarkerTotalSpawned = 0;
    this._lastHitMarkerMeta = null;
    // Pre-allocated flat 16-slot floating-text AABB anti-overlap buffers (zero per-frame GC in render()!)
    this._ftPlacedX = new Float32Array(16);
    this._ftPlacedY = new Float32Array(16);
    this._ftPlacedW = new Float32Array(16);
    this._ftPlacedH = new Float32Array(16);
    this._ftOrderScratch = new Int32Array(16);
    this._lastFloatingOverlapCount = 0;
    this._wrecks = [];
    this._unitRecoils = [];
    this._pendingAudioCues = [];
    this._aimLineSuppressMs = 0;
    this._unitSelectPulse2d = new Map();
    this._lastHoverState2d = { x: -1, y: -1, kind: 'none' };
    this._lastSwapTooltipRendered = null;
    this._reactionSpawnCount = 0;
    this._pendingCutaways = [];
    this._trackMarks = new Map();
    this._camGlide = null;
    this._lastFrameMs = 0;
    damageTracker.reset();
    impactCutaway.dismiss();
    webglStrikeEngine.sleep();
    soundEngine.stopTransientSfx?.();
    this.renderer3d?.resetMatch();
  }

  isCutawayActive() {
    return impactCutaway.isActive() || this._pendingCutaways.length > 0;
  }

  isPipCamActive() {
    return Boolean(this._pipState || this.renderer3d?.isFpvCamActive?.());
  }

  dismissCutaway() {
    this._pendingCutaways = [];
    impactCutaway.dismiss();
  }

  /**
   * Block 1: Animate story-driven 3D troop march along Cover-Hugging Spline + Bounding Overwatch + Breach!
   */
  startUnitMarch(unit, path, chassis = 'foot', state = null, opts = {}) {
    return this.renderer3d?.startUnitMarch3D?.(unit, path, chassis, state, opts) || null;
  }

  /**
   * Stamp persistent tank tracks / muddy wheeled ruts along vehicle movement routes (O(1) map decals).
   */
  recordTrackPath(path, chassis = 'tracked') {
    if (!Array.isArray(path) || path.length < 2) return;
    if (chassis !== 'tracked' && chassis !== 'wheeled') return;
    const isTracked = chassis === 'tracked';
    for (let i = 0; i < path.length; i++) {
      const cur = path[i];
      if (!cur || cur.x === undefined || cur.y === undefined) continue;
      const prev = i > 0 ? path[i - 1] : null;
      const next = i < path.length - 1 ? path[i + 1] : null;
      let axis = 'x';
      if (prev && next) {
        const dx1 = cur.x - prev.x;
        const dy1 = cur.y - prev.y;
        const dx2 = next.x - cur.x;
        const dy2 = next.y - cur.y;
        if (dx1 !== dx2 && dy1 !== dy2) axis = 'turn';
        else axis = Math.abs(dx1 || dx2) >= Math.abs(dy1 || dy2) ? 'x' : 'y';
      } else {
        const ref = next || prev;
        if (ref) {
          axis = Math.abs(ref.x - cur.x) >= Math.abs(ref.y - cur.y) ? 'x' : 'y';
        }
      }
      const key = `${cur.x},${cur.y}`;
      const existing = this._trackMarks.get(key);
      if (existing && existing.isTracked && !isTracked) continue;
      if (this._trackMarks.size >= 180 && !existing) {
        const firstKey = this._trackMarks.keys().next().value;
        if (firstKey !== undefined) this._trackMarks.delete(firstKey);
      }
      this._trackMarks.set(key, { axis, isTracked });
    }
  }

  /**
   * Play expressive concrete collapse / bridge demolition animation with billowing grey dust & flying debris.
   */
  spawnStructureCollapse(gx, gy, isBridge = false) {
    soundEngine.playStructureCollapse(isBridge, this.getTileAudioPan(this._lastState, gx, gy));
    this.renderer3d?.spawnStructureCollapse3D(gx, gy, isBridge);
    this.animations.push({
      kind: 'structure_collapse',
      x: gx,
      y: gy,
      isBridge,
      elapsed: 0,
      duration: isBridge ? 980 : 920,
      blocking: false
    });
  }

  clearBlockingAnimations() {
    if (Array.isArray(this.animations)) {
      for (const a of this.animations) {
        if (a && a.blocking) a.blocking = false;
      }
    }
    this._camGlide = null;
  }

  /**
   * Smooth ease-out camera director glide over 220-280ms to a combat sector.
   */
  glideTo(state, gx, gy, durationMs = 250) {
    if (!state) return;
    const ix = clamp(Math.round(gx), 0, state.width - 1);
    const iy = clamp(Math.round(gy), 0, state.height - 1);
    const elev = getElevation(state, ix, iy);
    this.renderer3d?.camera?.centerOnTile(gx, gy, elev, false);
    const target = this._isoFn(gx, gy, elev);
    this._camGlide = {
      startX: this.camX,
      startY: this.camY,
      targetX: target.x,
      targetY: target.y,
      elapsed: 0,
      duration: clamp(durationMs, 180, 380)
    };
    this.camTargetX = target.x;
    this.camTargetY = target.y;
  }

  /**
   * Stage 2.23r: Directional Fog-of-War incoming fire arrows are disabled (`incomingFireArrowsSpawnedCount === 0`).
   * Combat 3D tracers, muzzle flashes, impacts, and `-HP` popups remain intact.
   */
  spawnIncomingBearing(_opts = null) {
    // Intentionally disabled (no thick red directional arrows over the map)
  }

  /**
   * Replay the most recent FPV PiP + 2.5D Armor Cutaway strike in 1 click.
   */
  replayStrike(state, spec) {
    if (!spec) return;
    if (state && spec.tx != null && spec.ty != null) {
      this.glideTo(state, spec.tx, spec.ty, 240);
    }
    const useInWorld3d = Boolean(this._is3dActive && this.renderer3d?.available && spec.pipSpec && spec.pipSpec.mode !== 'assault');
    if (spec.pipSpec) {
      this.triggerPipCam({ ...spec.pipSpec, lang: state?.lang || spec.lang || 'ru' });
    }
    if (spec.impactReport && !useInWorld3d) {
      this._pendingCutaways = [];
      impactCutaway.trigger(spec.impactReport, state?.lang || spec.lang || 'ru');
    }
  }

  /**
   * Resize canvas cleanly to match container with HiDPI scaling.
   */
  resize() {
    if (!this.canvas) return;
    const parent = this.canvas.parentElement;
    const cssW = Math.max(1, parent?.clientWidth || this.canvas.clientWidth || this.canvas.width || 1280);
    const cssH = Math.max(1, parent?.clientHeight || this.canvas.clientHeight || this.canvas.height || 720);
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.dpr = dpr;
    this.viewW = cssW;
    this.viewH = cssH;

    const targetW = Math.floor(cssW * dpr);
    const targetH = Math.floor(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    this.renderer3d?.resize(cssW, cssH);
  }

  orbit3D(deltaYaw, deltaPitch = 0, directDrag = false) {
    if (this.renderer3d?.isSquadCamActive?.()) {
      this.renderer3d.adjustSquadCamOrbit?.(deltaYaw, deltaPitch);
      return;
    }
    this.renderer3d?.camera.orbitBy(deltaYaw, deltaPitch, directDrag);
  }

  setSquadCamOrbitHold(dir = 0) {
    return Boolean(this.renderer3d?.setSquadCamOrbitHold?.(dir));
  }

  stepSquadCamCardinal(stepDir = 1) {
    return Boolean(this.renderer3d?.stepSquadCamCardinal?.(stepDir));
  }

  setSquadCamEdgePointer(_nx = 0.5, _ny = 0.5, _active = false) {
    return false;
  }

  resetSquadCamOrbit() {
    return Boolean(this.renderer3d?.resetSquadCamOrbit?.());
  }

  cycleTilt3D() {
    const order = ['std', 'low', 'high'];
    this._tiltPreset = order[(order.indexOf(this._tiltPreset) + 1) % order.length];
    this.renderer3d?.camera.setPitchPreset(this._tiltPreset);
    return this._tiltPreset;
  }

  alignCamera3DToFront(state, immediate = false) {
    this._tiltPreset = 'std';
    this._squadEyeActive = false;
    if (!this.renderer3d?.camera) return null;
    if (immediate && this.renderer3d.isPreBattleFlyoverActive?.()) {
      this.renderer3d.cancelPreBattleFlyover();
    }
    const pose = this.renderer3d.camera.alignToFront(state, immediate, this.viewW || 900, this.viewH || 720);
    this.zoom = this.renderer3d.camera.getZoomFactor(true);
    return pose;
  }

  toggleSquadEyeCamera3D(state, unit = null) {
    if (!this.renderer3d?.camera || !state) return false;
    if (this._squadEyeActive) {
      this._squadEyeActive = false;
      this._tiltPreset = 'std';
      this.renderer3d.camera.alignToFront(state, false, this.viewW || 900, this.viewH || 720);
      this.zoom = this.renderer3d.camera.getZoomFactor(true);
      return false;
    }
    const target =
      (unit && unit.alive ? unit : null) ||
      (state.units || []).find((u) => u && u.alive && u.team === 'player' && u.uid === state.selectedUnitId) ||
      (state.units || []).find((u) => u && u.alive && u.team === 'player' && !UNIT_TYPES[u.typeId]?.staticObj) ||
      null;
    if (!target) return false;
    const elev = isInBounds(state, target.x, target.y) ? getElevation(state, target.x, target.y) : 0;
    const frontYaw = this.renderer3d.camera.homeYaw ?? this.renderer3d.camera.yaw ?? 0;
    this.renderer3d.camera.setSquadEyeView(target.x, target.y, elev, frontYaw, false);
    this._squadEyeActive = true;
    this._tiltPreset = 'low';
    this.zoom = this.renderer3d.camera.getZoomFactor(true);
    return true;
  }

  getLiveCameraZoom() {
    if (this._is3dActive && this.renderer3d?.camera) {
      return this.renderer3d.camera.getZoomFactor(false);
    }
    return this.zoom || 1.0;
  }

  adoptCamera3DPose(pose) {
    if (!this.renderer3d?.camera || !pose) return;
    this.renderer3d.camera.adoptPose(pose);
  }

  alignCamera3DToFullOverview(state, immediate = false) {
    this._tiltPreset = 'std';
    if (!this.renderer3d?.camera) return null;
    if (immediate && this.renderer3d.isPreBattleFlyoverActive?.()) {
      this.renderer3d.cancelPreBattleFlyover();
    }
    return this.renderer3d.camera.alignToFullFrontOverview(state, immediate, this.viewW || 1280, this.viewH || 720);
  }

  startPreBattleFlyover(state, opts = {}) {
    return this.renderer3d?.startPreBattleFlyover?.(state, opts) || false;
  }

  skipPreBattleFlyover() {
    return this.renderer3d?.skipPreBattleFlyover?.() || false;
  }

  cancelPreBattleFlyover() {
    this.renderer3d?.cancelPreBattleFlyover?.();
  }

  isPreBattleFlyoverActive() {
    return Boolean(this.renderer3d?.isPreBattleFlyoverActive?.());
  }

  registerPreStrikeTarget(snapshot, impactDelayMs = 460, opts = null) {
    this.renderer3d?.registerPreStrikeTarget?.(snapshot, impactDelayMs, opts);
  }

  triggerActionDuelCam(state, attacker, targetSnap, res = {}) {
    return this.renderer3d?.triggerActionDuelCam?.(state, attacker, targetSnap, res) || false;
  }

  isDuelCamActive() {
    return Boolean(this.renderer3d?.isDuelCamActive?.());
  }

  skipDuelCam() {
    return this.renderer3d?.skipDuelCam?.() || false;
  }

  isStoryMoveCamActive() {
    return Boolean(this.renderer3d?.isStoryMoveCamActive?.());
  }

  skipStoryMoveCam() {
    return this.renderer3d?.skipStoryMoveCam?.() || false;
  }

  resetCamera3D(state, immediate = false) {
    this._tiltPreset = 'std';
    if (state && this.renderer3d?.camera) {
      if (state.scenarioId === 'free_battle' || state.scenarioId === 'bakhmut') {
        this.renderer3d.camera.userCameraDistance = null;
        this.renderer3d.camera.alignToFullFrontOverview(state, immediate, this.viewW || 1280, this.viewH || 720);
        return;
      }
      this.renderer3d.camera.alignToFront(state, immediate, this.viewW || 900, this.viewH || 720);
      return;
    }
    const cx = state ? state.width * 0.5 : 7;
    const cy = state ? state.height * 0.5 : 6;
    this.renderer3d?.camera.resetView(cx, cy, immediate, state);
  }

  /**
   * Smoothly or immediately center camera on tile coordinates (gx, gy).
   * @param {object} state
   * @param {number} gx
   * @param {number} gy
   * @param {boolean} [immediate=false]
   */
  centerOn(state, gx, gy, immediate = false) {
    const ix = Math.round(gx);
    const iy = Math.round(gy);
    const elev = state && isInBounds(state, ix, iy) ? getElevation(state, ix, iy) : 0;
    if (this.renderer3d) {
      if (this.renderer3d.isPreBattleFlyoverActive?.()) {
        this.renderer3d.cancelPreBattleFlyover();
      }
      if (!this.renderer3d.isSquadCamActive?.() && typeof this.renderer3d.setOverviewOpticalAnchor === 'function') {
        this.renderer3d.markOverviewManualPan?.(true);
        const curDist = this.renderer3d._ovSpring?.goalDist || this.renderer3d.camera?.goalDistance || this.renderer3d.camera?.distance || 24.0;
        const curPitch = this.renderer3d._ovSpring?.goalPitch ?? this.renderer3d.camera?.goalPitch ?? 0.72;
        const curYaw = this.renderer3d._ovSpring?.goalYaw ?? this.renderer3d.camera?.goalYaw ?? 0;
        this.renderer3d.setOverviewOpticalAnchor(
          (gx + 0.5) * 2.0,
          elev * 0.55 + 0.45,
          (gy + 0.5) * 2.0,
          { immediate: Boolean(immediate), dist: curDist, pitch: curPitch, yaw: curYaw, followUnitId: -1 }
        );
      } else {
        this.renderer3d.camera?.centerOnTile(gx, gy, elev, immediate);
      }
    }
    const w = this._isoFn(gx, gy, elev);
    this.camTargetX = w.x;
    this.camTargetY = w.y;
    if (immediate) {
      this.camX = w.x;
      this.camY = w.y;
    }
  }

  /**
   * Smart auto-zoom framing BOTH our ready squad AND the target tile in 3D & 2D simultaneously
   * with a generous 30% margin so the player never has to scroll the mouse wheel manually!
   */
  /**
   * Collect unit + reachable green tiles + extra target tiles as [{x, y, elev}].
   */
  _collectUnitEnvelopePoints(state, unit, reachableTiles = null, extraTiles = []) {
    const pts = [];
    const pushTile = (gx, gy) => {
      if (gx == null || gy == null) return;
      const ix = clamp(Math.round(gx), 0, (state.width || 1) - 1);
      const iy = clamp(Math.round(gy), 0, (state.height || 1) - 1);
      const elev = isInBounds(state, ix, iy) ? getElevation(state, ix, iy) : 0;
      pts.push({ x: gx, y: gy, elev });
    };
    if (unit) pushTile(unit.x, unit.y);
    const moves = Array.isArray(reachableTiles) && reachableTiles.length
      ? reachableTiles
      : (unit && state.selectedUnitId === unit.uid && Array.isArray(state.highlights?.move) ? state.highlights.move : []);
    if (moves.length > 0) {
      for (let i = 0; i < moves.length; i++) {
        pushTile(moves[i].x, moves[i].y);
      }
    } else if (unit) {
      const rad = Math.max(2, Math.min(4, unit.maxAp || 3));
      pushTile(unit.x - rad, unit.y - rad);
      pushTile(unit.x + rad, unit.y + rad);
    }
    if (Array.isArray(extraTiles)) {
      for (let i = 0; i < extraTiles.length; i++) {
        if (extraTiles[i]) pushTile(extraTiles[i].x, extraTiles[i].y);
      }
    }
    return pts;
  }

  /**
   * STEADY WARGAME CAMERA (ZOOM-OUT ONLY):
   * Pans camera cleanly onto `unit` + its FULL green movement radius + optional target tiles.
   * NEVER auto-zooms IN! Only zooms OUT if current zoom cuts off the movement radius / target.
   */
  frameUnitEnvelope3D(state, unit, reachableTiles = null, extraTiles = [], immediate = false, opts = null) {
    if (!state || !unit) return;
    this._squadEyeActive = false;
    const pts = this._collectUnitEnvelopePoints(state, unit, reachableTiles, extraTiles);
    if (!pts.length) return;
    const hasExtras = Boolean(extraTiles && extraTiles.length > 0);
    const anchorTile = hasExtras ? null : pts[0];
    this.renderer3d?.camera?.frameTileBounds(pts, immediate, this.viewW || 1280, this.viewH || 720, 1.5, {
      anchorTile,
      centerOnAnchor: !hasExtras && !opts?.adviceMode,
      preserveUserZoom: !opts?.adviceMode,
      adviceMode: Boolean(opts?.adviceMode)
    });

    // 2D / 2.5D isometric pan: center directly on selected unit when no extraTiles!
    if (!hasExtras && pts[0]) {
      const uIso = this._isoFn(pts[0].x, pts[0].y, pts[0].elev);
      this.camTargetX = uIso.x;
      this.camTargetY = uIso.y;
      if (immediate) {
        this.camX = this.camTargetX;
        this.camY = this.camTargetY;
      }
      return;
    }
    let minIsoX = Infinity, maxIsoX = -Infinity, minIsoY = Infinity, maxIsoY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = this._isoFn(pts[i].x, pts[i].y, pts[i].elev);
      if (p.x < minIsoX) minIsoX = p.x;
      if (p.x > maxIsoX) maxIsoX = p.x;
      if (p.y < minIsoY) minIsoY = p.y;
      if (p.y > maxIsoY) maxIsoY = p.y;
    }
    if (Number.isFinite(minIsoX)) {
      this.camTargetX = (minIsoX + maxIsoX) * 0.5;
      this.camTargetY = (minIsoY + maxIsoY) * 0.5;
      if (this._is3dActive && this.renderer3d?.camera) {
        // Keep 2D zoom mirror monotonic non-increasing too
        this.zoom = Math.min(this.zoom || 1.0, this.renderer3d.camera.getZoomFactor(true));
      } else if (this.viewW > 120 && this.viewH > 120) {
        const spanX = (maxIsoX - minIsoX) + TILE_W * 4.0;
        const spanY = (maxIsoY - minIsoY) + TILE_H * 4.5;
        const safeW = Math.max(260, this.viewW - 140);
        const safeH = Math.max(200, this.viewH - 205);
        const fitZoom = clamp(Math.min(safeW / Math.max(1, spanX), safeH / Math.max(1, spanY)), 0.55, 1.0);
        this.zoom = Math.min(this.zoom || 1.0, fitZoom);
      }
      if (immediate) {
        this.camX = this.camTargetX;
        this.camY = this.camTargetY;
      }
    }
  }

  /**
   * Direct LMB click on a unit on the 3D/2D map:
   * NEVER moves camera center and NEVER zooms in; only softly zooms out if extreme manual zoom clips the green radius!
   */
  ensureUnitRadiusFitsZoomOutOnly(state, unit, reachableTiles = null) {
    if (!state || !unit) return;
    if (!this._is3dActive || !this.renderer3d?.camera) return;
    // Only engage if player manually zoomed WAY in (dist < 22); otherwise stay 100% motionless!
    if ((this.renderer3d.camera.goalDistance || 31) >= 22.0) return;
    const pts = this._collectUnitEnvelopePoints(state, unit, reachableTiles, []);
    if (!pts.length) return;
    this.renderer3d.camera.ensurePointsFitZoomOutOnly(pts, this.viewW || 1280, this.viewH || 720, 0.8);
  }

  /**
   * 60% Central Viewport Deadzone Check:
   * Returns true iff tile (gx, gy) is already visible inside the central 60% of the viewport
   * under the current `userCameraDistance`. Strictly preserves `userCameraDistance`.
   */
  isTileInCentralDeadzone(state, gx, gy, deadzoneRatio = 0.60) {
    if (!state || gx == null || gy == null) return false;
    const ix = clamp(Math.round(gx), 0, (state.width || 1) - 1);
    const iy = clamp(Math.round(gy), 0, (state.height || 1) - 1);
    const elev = isInBounds(state, ix, iy) ? getElevation(state, ix, iy) : 0;
    const vw = Math.max(320, this.viewW || 1280);
    const vh = Math.max(240, this.viewH || 720);
    if (this._is3dActive && this.renderer3d?.camera) {
      return this.renderer3d.camera.isTileInCentralDeadzone(gx, gy, elev, vw, vh, deadzoneRatio);
    }
    const p = this._isoFn(gx, gy, elev);
    const sx = (p.x - this.camTargetX) * (this.zoom || 1.0) + vw * 0.5;
    const sy = (p.y - this.camTargetY) * (this.zoom || 1.0) + vh * 0.5;
    const mx = (1.0 - clamp(deadzoneRatio, 0.25, 0.90)) * 0.5;
    return sx >= vw * mx && sx <= vw * (1.0 - mx) && sy >= vh * mx && sy <= vh * (1.0 - mx);
  }

  /**
   * Compute normalized stereo pan [-0.85 .. +0.85] for event at tile (gx, gy).
   */
  getTileAudioPan(state, gx, gy) {
    const s = state || this._lastState;
    if (!s || gx == null || gy == null) return 0;
    const ix = clamp(Math.round(gx), 0, (s.width || 1) - 1);
    const iy = clamp(Math.round(gy), 0, (s.height || 1) - 1);
    const elev = isInBounds(s, ix, iy) ? getElevation(s, ix, iy) : 0;
    const vw = Math.max(320, this.viewW || 1280);
    const vh = Math.max(240, this.viewH || 720);
    if (this._is3dActive && this.renderer3d?.camera?.getTileScreenPan) {
      return this.renderer3d.camera.getTileScreenPan(gx, gy, elev, vw, vh);
    }
    const p = this._isoFn(gx, gy, elev);
    const sx = (p.x - this.camTargetX) * (this.zoom || 1.0) + vw * 0.5;
    return clamp(((sx / vw) * 2.0 - 1.0) * 0.85, -0.85, 0.85);
  }

  pullBackForMortarTarget(state, mortarUnit, targetTile = null) {
    if (!state || !mortarUnit || !this._is3dActive || !this.renderer3d?.camera) return;
    const e1 = isInBounds(state, mortarUnit.x, mortarUnit.y) ? getElevation(state, mortarUnit.x, mortarUnit.y) : 0;
    const fromTile = { x: mortarUnit.x, y: mortarUnit.y, elev: e1 };
    let toTile = null;
    if (targetTile && targetTile.x != null && targetTile.y != null) {
      const ix = clamp(Math.round(targetTile.x), 0, (state.width || 1) - 1);
      const iy = clamp(Math.round(targetTile.y), 0, (state.height || 1) - 1);
      toTile = { x: ix, y: iy, elev: isInBounds(state, ix, iy) ? getElevation(state, ix, iy) : 0 };
    }
    this.renderer3d.camera.pullBackForMortar?.(fromTile, toTile, 1.35, this.viewW || 1280, this.viewH || 720);
  }

  frameTwoTiles3D(state, tileA, tileB, immediate = false, opts = null) {
    if (!state || !tileA || !tileB) return;
    this._squadEyeActive = false;
    const e1 = isInBounds(state, Math.round(tileA.x), Math.round(tileA.y)) ? getElevation(state, Math.round(tileA.x), Math.round(tileA.y)) : 0;
    const e2 = isInBounds(state, Math.round(tileB.x), Math.round(tileB.y)) ? getElevation(state, Math.round(tileB.x), Math.round(tileB.y)) : 0;
    this.renderer3d?.camera.frameTwoTiles(tileA.x, tileA.y, e1, tileB.x, tileB.y, e2, immediate, this.viewW || 1280, this.viewH || 720, null, opts);
    const pA = this._isoFn(tileA.x, tileA.y, e1);
    const pB = this._isoFn(tileB.x, tileB.y, e2);
    const mx = (tileA.x + tileB.x) * 0.5;
    const my = (tileA.y + tileB.y) * 0.5;
    const w = this._isoFn(mx, my, (e1 + e2) * 0.5);
    this.camTargetX = w.x;
    this.camTargetY = w.y;
    if (this._is3dActive && this.renderer3d?.camera) {
      this.zoom = Math.min(this.zoom || 1.0, this.renderer3d.camera.getZoomFactor(true));
    } else if (this.viewW > 120 && this.viewH > 120) {
      const dx2d = Math.abs(pB.x - pA.x) + TILE_W * 4.5;
      const dy2d = Math.abs(pB.y - pA.y) + TILE_H * 5.0;
      const fitZoom = clamp(Math.min(Math.max(260, this.viewW - 140) / Math.max(1, dx2d), Math.max(200, this.viewH - 205) / Math.max(1, dy2d)), 0.55, 1.0);
      this.zoom = Math.min(this.zoom || 1.0, fitZoom);
    }
    if (immediate) {
      this.camX = w.x;
      this.camY = w.y;
    }
  }

  /**
   * Focus a single tactical target (e.g. HQ Satellite [9,4]) strictly ZOOM-OUT ONLY (never auto-zooms in!).
   */
  focusSingleTile3D(state, gx, gy, radiusTiles = 3.5, immediate = false, opts = null) {
    if (!state || gx == null || gy == null) return;
    this._squadEyeActive = false;
    const ix = clamp(Math.round(gx), 0, (state.width || 1) - 1);
    const iy = clamp(Math.round(gy), 0, (state.height || 1) - 1);
    const elev = isInBounds(state, ix, iy) ? getElevation(state, ix, iy) : 0;
    this.renderer3d?.camera.focusSingleTile(gx, gy, elev, immediate, this.viewW || 1280, this.viewH || 720, radiusTiles, null, opts);
    const w = this._isoFn(gx, gy, elev);
    this.camTargetX = w.x;
    this.camTargetY = w.y;
    if (this._is3dActive && this.renderer3d?.camera) {
      this.zoom = Math.min(this.zoom || 1.0, this.renderer3d.camera.getZoomFactor(true));
    } else if (this.viewW > 120 && this.viewH > 120) {
      const spanX = (radiusTiles * 2 + 4) * TILE_W;
      const spanY = (radiusTiles * 2 + 4) * TILE_H;
      const fitZoom = clamp(Math.min(Math.max(260, this.viewW - 140) / spanX, Math.max(200, this.viewH - 205) / spanY), 0.55, 1.0);
      this.zoom = Math.min(this.zoom || 1.0, fitZoom);
    }
    if (immediate) {
      this.camX = w.x;
      this.camY = w.y;
    }
  }

  /**
   * Pan camera target by screen-pixel delta (dx, dy).
   * @param {number} dx
   * @param {number} dy
   */
  panBy(dx, dy, state = null) {
    this._camGlide = null;
    if (this._is3dActive && this.renderer3d) {
      this.renderer3d.camera.panScreenDelta(dx, dy, state?.width || 16, state?.height || 14);
      return;
    }
    this.camTargetX += dx / this.zoom;
    this.camTargetY += dy / this.zoom;
    this.camX += dx / this.zoom;
    this.camY += dy / this.zoom;
  }

  /**
   * Zoom camera smoothly around optional viewport anchor (anchorX, anchorY).
   * @param {number} factor
   * @param {number|null} [anchorX=null]
   * @param {number|null} [anchorY=null]
   */
  zoomBy(factor, anchorX = null, anchorY = null, state = null) {
    if (this._is3dActive && this.renderer3d) {
      if (this.renderer3d.isSquadCamActive?.()) {
        // Stage 2.18b Node 2.1: Mouse wheel NEVER switches Overview <-> SquadCam or alters SquadCam street pose!
        return;
      }
      this.renderer3d.zoomOverviewAtCursor(factor, anchorX, anchorY, state || this._lastState);
      return;
    }
    const oldZoom = this.zoom;
    const newZoom = clamp(oldZoom * factor, 0.38, 2.4);
    if (Math.abs(newZoom - oldZoom) < 0.0001) return;

    if (Number.isFinite(anchorX) && Number.isFinite(anchorY)) {
      const worldX = (anchorX - this.viewW * 0.5) / oldZoom + this.camX;
      const worldY = (anchorY - this.viewH * 0.5) / oldZoom + this.camY;
      this.zoom = newZoom;
      this.camX = worldX - (anchorX - this.viewW * 0.5) / newZoom;
      this.camY = worldY - (anchorY - this.viewH * 0.5) / newZoom;
      this.camTargetX = this.camX;
      this.camTargetY = this.camY;
    } else {
      this.zoom = newZoom;
    }
  }

  /**
   * Convert viewport canvas CSS coordinates to map tile coordinates { x, y } | null.
   * Uses exact 3D raycasting in "3D ТВД" mode or MapEngine.screenToIsoWithElevation in 2D/2.5D modes.
   * @param {object} state
   * @param {number} canvasX
   * @param {number} canvasY
   * @returns {{ x: number, y: number } | null}
   */
  screenToMapTile(state, canvasX, canvasY, opts = null) {
    if (!state || !state.grid) return null;
    if (this._is3dActive && this.renderer3d?.available) {
      return this.renderer3d.screenToMapTile(state, canvasX, canvasY, opts);
    }
    const wx = (canvasX - this.viewW * 0.5) / this.zoom + this.camX;
    const wy = (canvasY - this.viewH * 0.5) / this.zoom + this.camY;
    return screenToIsoWithElevation(state, wx, wy);
  }

  /**
   * Hit-test rendered 2D screen unit plaques (`_unitPlateHitboxes`, sorted top-most Z first)
   * so clicking on a separated plaque always selects/targets THAT exact unit without neighbor 3D mesh hijack.
   */
  pickUnitPlateAt(canvasX, canvasY, opts = {}) {
    const boxes = this._unitPlateHitboxes;
    if (!Array.isArray(boxes) || boxes.length === 0) return null;
    const pad = opts.pad ?? 2;
    const teamFilter = opts.team || null;
    for (let i = 0; i < boxes.length; i++) {
      const hb = boxes[i];
      if (!hb || !hb.rect) continue;
      if (teamFilter && hb.team !== teamFilter) continue;
      const r = hb.rect;
      if (
        canvasX >= r.x - pad &&
        canvasX <= r.x + r.w + pad &&
        canvasY >= r.y - pad &&
        canvasY <= r.y + r.h + pad
      ) {
        return {
          uid: hb.uid,
          x: hb.x,
          y: hb.y,
          team: hb.team,
          typeId: hb.typeId,
          rect: r
        };
      }
    }
    return null;
  }

  /**
   * Project map tile (gx, gy) + optional world vertical lift yOffset to viewport canvas pixel { x, y, visible }.
   * Works seamlessly in both 3D WebGL mode and 2D/2.5D isometric modes (used for magnetic advice target capture!).
   */
  projectTileToScreen(state, gx, gy, yOffset = 0) {
    if (!state || !state.grid || gx == null || gy == null) return null;
    if (this._is3dActive && this.renderer3d?.available) {
      return this.renderer3d.projectTileToScreen(state, gx, gy, yOffset);
    }
    const elev = isInBounds(state, Math.round(gx), Math.round(gy))
      ? getElevation(state, Math.round(gx), Math.round(gy))
      : 0;
    const iso = this._isoFn(gx, gy, elev);
    const z = this.zoom || 1;
    return {
      x: (iso.x - this.camX) * z + this.viewW * 0.5,
      y: (iso.y - this.camY - yOffset * 18) * z + this.viewH * 0.5,
      visible: true
    };
  }

  /**
   * Convert click/drag coordinates on the rectangular minimap canvas to grid tile { x, y }.
   */
  minimapPixelToTile(state, mx, my) {
    if (!state || !this.minimapCanvas) return null;
    const rect = this.minimapCanvas.getBoundingClientRect();
    const w = Math.max(1, rect.width || this.minimapCanvas.width || 192);
    const h = Math.max(1, rect.height || this.minimapCanvas.height || 116);
    const gx = clamp((mx / w) * state.width - 0.5, 0, state.width - 1);
    const gy = clamp((my / h) * state.height - 0.5, 0, state.height - 1);
    return { x: gx, y: gy };
  }

  /**
   * Trigger damped camera shake in 3D (and 2D fallback) with zero camera drift after decay.
   */
  triggerCameraShake(intensity = 0.55, durationMs = 320, delayMs = 0) {
    this.renderer3d?.triggerCameraShake?.(intensity, durationMs, delayMs);
  }

  setSquadCamAutoExitHandler(fn) {
    this.renderer3d?.setSquadCamAutoExitHandler?.(fn);
  }

  enterSquadCam(state, unitId = null, uiState = null) {
    return this.renderer3d?.enterSquadCam?.(state, unitId, uiState) || false;
  }

  recoverSquadCamAfterTurn(state, unitId = null, uiState = null) {
    return this.renderer3d?.recoverSquadCamAfterTurn?.(state, unitId, uiState) || false;
  }

  exitSquadCam(immediate = false) {
    return this.renderer3d?.exitSquadCam?.(immediate) || false;
  }

  isSquadCamActive() {
    return this.renderer3d?.isSquadCamActive?.() || false;
  }

  getSquadCamTelemetry() {
    return this.renderer3d?.getSquadCamTelemetry?.() || { active: false, engaged: false, phase: 'off', unitId: null };
  }

  triggerWeaponSwapAnim3D(uid, weaponKind = 'mg') {
    return this.renderer3d?.triggerWeaponSwapAnim3D?.(uid, weaponKind) || false;
  }

  slewUnitFacingToward(uid, targetYaw, durationMs = 300) {
    return this.renderer3d?.slewUnitFacingToward?.(uid, targetYaw, durationMs) || false;
  }

  spawnIncomingFireFx3D(state, fromX, fromY, toX, toY, opts = {}) {
    return this.renderer3d?.spawnIncomingFireFx3D?.(state, fromX, fromY, toX, toY, opts) || { ok: false, reason: 'no_3d' };
  }

  markAmbushTile(state, gx, gy, forceWindow = null) {
    return this.renderer3d?.markAmbushTile?.(state, gx, gy, forceWindow) || false;
  }

  getAmbushMarkers() {
    return this.renderer3d?.getAmbushMarkers?.() || [];
  }

  /**
   * Schedule a match-scoped audio callback synchronized to render frame time.
   * Cleared instantaneously in resetMatchVisuals() on scenario switch / restart.
   */
  scheduleMatchAudio(delayMs, fn) {
    if (typeof fn !== 'function') return;
    const d = Math.max(0, Number(delayMs) || 0);
    if (d <= 0) {
      fn();
      return;
    }
    this._pendingAudioCues.push({ remainingMs: d, fn });
  }

  /**
   * Immediately suppress all aiming/targeting lines (3D fireLine, ballistic arc, reconHoverLine, 2D aim arrow)
   * while an attack order is slewing or a projectile/drone is in flight.
   */
  suppressAimLines(durationMs = 600) {
    const dur = Math.max(0, Number(durationMs) || 0);
    if (dur > this._aimLineSuppressMs) {
      this._aimLineSuppressMs = dur;
    }
    if (this.renderer3d) {
      this.renderer3d._aimLineSuppressMs = this._aimLineSuppressMs;
      this.renderer3d.cache?.deleteKey?.('ov:fireLines');
      this.renderer3d._overlayFireLinesEmpty = true;
      this.renderer3d._overlaySig = '';
    }
  }

  triggerHqArtillerySalvo(tx, ty, opts = null) {
    const meta = this.renderer3d?.triggerHqArtillerySalvo3D?.(tx, ty, opts) || null;
    const offsets = meta?.offsetsMs || [340, 450, 570];
    const dxList = [0, 0, 0, 0, -1];
    const dyList = [0, 0, 0, -1, 0];
    for (let i = 0; i < offsets.length; i++) {
      this.animations.push({
        kind: 'delayed_explosion',
        x: tx + (dxList[i] || 0),
        y: ty + (dyList[i] || 0),
        scale: i === 0 ? 1.46 : 1.38,
        elapsed: 0,
        delay: offsets[i],
        duration: 110,
        triggered: false,
        blocking: i === 0
      });
    }
    return meta;
  }

  triggerHqCruiseMissile(tx, ty, opts = null) {
    const meta = this.renderer3d?.triggerHqCruiseMissile3D?.(tx, ty, opts) || null;
    const impMs = meta?.impactDelayMs ?? 1120;
    this.animations.push({
      kind: 'delayed_explosion',
      x: tx,
      y: ty,
      scale: 1.65,
      elapsed: 0,
      delay: impMs,
      duration: 130,
      triggered: false,
      blocking: true
    });
    return meta || { tx, ty, firstDelayMs: 0, flightDurationMs: 1120, impactDelayMs: impMs };
  }

  /**
   * Queue visual projectiles, explosions, rings, and floating texts from combat/turn events.
   * @param {Array<object>} events
   * @param {string} [lang='ru']
   * @param {object|null} [opts=null]
   * @returns {{ preFireDelayMs: number, impactDelayMs: number }}
   */
  spawnCombatEvents(events, lang = 'ru', opts = null) {
    if (!Array.isArray(events)) return { preFireDelayMs: 0, impactDelayMs: 0 };

    const isHqArtySalvo = Boolean(opts?.hqArtillerySalvo);
    const isHqCruiseMissile = Boolean(opts?.hqCruiseMissile);
    const skipGenericProjectile = Boolean(opts?.skipGenericProjectile);
    const deferDamageToContact = Boolean(opts?.deferDamageToContact);
    const immediateLaunch = Boolean(opts?.immediate);
    const preSlewedLaunch = Boolean(opts?.preSlewed);
    const targetIsAir = Boolean(opts?.targetIsAir);
    const hasFixedImpact = Number.isFinite(opts?.fixedImpactMs);
    const fixedImpactMs = hasFixedImpact ? Math.max(0, Math.round(opts.fixedImpactMs)) : 0;
    let maxPreFireDelayMs = 0;
    let projectileEndMs = hasFixedImpact
      ? fixedImpactMs
      : (isHqArtySalvo ? Math.max(0, Number(opts?.firstDelayMs ?? 60)) : 0);
    let lastProjFrom = null;
    let pendingHeavyShake = null; // { intensity, durationMs, delayMs }
    let has3dMortarContact = false;
    let has3dDirectOrMissileContact = isHqCruiseMissile;
    for (const ev of events) {
      if (!ev) continue;
      if (this.renderer3d?._lastState) {
        const stCut = this.renderer3d._lastState;
        if (ev.fromX != null && ev.fromY != null && stCut.grid?.[Math.round(ev.fromY)]?.[Math.round(ev.fromX)]?.buildingId) {
          const attCut = ev.attackerId != null ? stCut.units?.find((u) => u && u.uid === ev.attackerId) : null;
          if (!attCut || attCut.team === 'player' || visibleToPlayer(stCut, attCut, ev.fromX, ev.fromY)) {
            this.renderer3d.openBuildingCutAtTile?.(stCut, ev.fromX, ev.fromY, 1550);
          }
        }
        const tCutX = ev.toX ?? ev.x;
        const tCutY = ev.toY ?? ev.y;
        if (tCutX != null && tCutY != null && stCut.grid?.[Math.round(tCutY)]?.[Math.round(tCutX)]?.buildingId) {
          const defCut = ev.unitId != null
            ? stCut.units?.find((u) => u && u.uid === ev.unitId)
            : stCut.units?.find((u) => u && u.x === Math.round(tCutX) && u.y === Math.round(tCutY));
          if (!defCut || defCut.team === 'player' || ev.team === 'player' || visibleToPlayer(stCut, defCut, tCutX, tCutY)) {
            this.renderer3d.openBuildingCutAtTile?.(stCut, tCutX, tCutY, 1550);
          }
        }
      }
      if (deferDamageToContact && ev.type !== 'projectile') continue;
      if (ev.type === 'projectile') {
        if (isHqArtySalvo || isHqCruiseMissile) continue;
        if (ev.fromX !== undefined && ev.fromY !== undefined) {
          lastProjFrom = { x: ev.fromX, y: ev.fromY };
          if (ev.team === 'enemy' && this.renderer3d?._lastState) {
            this.renderer3d.markAmbushTile?.(this.renderer3d._lastState, ev.fromX, ev.fromY);
          }
        }
        if (skipGenericProjectile) {
          // Dedicated assault/MANPADS 3D projectile already launched on frame 0; only sync facing/recoil!
          this.renderer3d?.recordUnitFire(ev.attackerId, ev.fromX ?? ev.toX, ev.fromY ?? ev.toY, ev.toX, ev.toY, {
            warhead: ev.warhead,
            spriteType: ev.spriteType,
            team: ev.team,
            immediate: true,
            skipProjectiles: true,
            targetIsAir
          });
          continue;
        }
        const isMissile = ev.animType === 'missile'
          || ['crm', 'bal', 'sbm'].includes(ev.spriteType)
          || ev.fromX === undefined;
        const isUsv = ev.spriteType === 'usv';
        const isBomberDrop = ev.spriteType === 'bmb';
        const isDrone = !isMissile && !isUsv && !isBomberDrop
          && (ev.animType === 'drone' || ['fpv', 'fpv_fiber', 'aid'].includes(ev.spriteType));
        const isTankDirect = !isMissile && !isDrone && !isUsv && !isBomberDrop && ev.spriteType === 'tnk';
        const isBtrDirect = !isMissile && !isDrone && !isUsv && !isBomberDrop && (ev.spriteType === 'apc' || ev.spriteType === 'ifv');
        const isMortar = !isMissile && !isDrone && !isUsv && !isBomberDrop && (ev.spriteType === 'mor' || ev.spriteType === 'mortar');
        const isArc = !isMissile && !isDrone && !isUsv && !isBomberDrop && !isTankDirect && !isBtrDirect && (isMortar || ev.animType === 'arc' || ev.warhead === 'he_area');
        const isAtgm = ev.spriteType === 'atg' || ev.spriteType === 'atgm';
        const isTankOrAtgm = !isMissile && !isDrone && !isArc && (['tnk', 'atg', 'atgm'].includes(ev.spriteType) || ev.warhead === 'top_attack');
        const isAutocannon = !isMissile && !isDrone && !isArc && !isTankOrAtgm && ['apc', 'ifv', 'aa', 'hel'].includes(ev.spriteType);
        const tileDist = (ev.fromX !== undefined && ev.fromY !== undefined && ev.toX !== undefined && ev.toY !== undefined)
          ? Math.hypot(ev.toX - ev.fromX, ev.toY - ev.fromY)
          : 3;
        const isFpvStrikeDrone = isDrone && (ev.spriteType === 'fpv' || ev.spriteType === 'fpv_fiber');
        let dur = isBomberDrop
          ? 1480
          : isFpvStrikeDrone
            ? (opts?.fpvFlightMs || Math.round(clamp(380+tileDist*6,380,460)))
            : isDrone
              ? 2450
              : isMortar
                ? Math.round(clamp(260+tileDist*8,260,350))
                : isTankDirect
                  ? Math.round(clamp(145 + tileDist * 16, 145, 235))
                  : isBtrDirect
                    ? Math.round(clamp(120 + tileDist * 13, 120, 185))
                    : isArc
                      ? Math.round(clamp(540 + tileDist * 26, 540, 820))
                      : isMissile
                        ? 1120
                        : isUsv
                          ? 480
                          : isAtgm
                            ? Math.round(clamp(280 + tileDist * 20, 280, 440))
                            : Math.round(clamp(130 + tileDist * 12, 130, 200));
        if (isMortar && this.renderer3d?.available) {
          has3dMortarContact = true;
        }
        if ((isTankDirect || isBtrDirect || isAtgm || isMissile || isFpvStrikeDrone) && this.renderer3d?.available) {
          has3dDirectOrMissileContact = true;
        }
        let preFireDelayMs = 0;
        if (isMissile && this.renderer3d?.available) {
          const cmMeta = this.renderer3d.triggerHqCruiseMissile3D?.(ev.toX, ev.toY, {
            team: ev.team || 'enemy',
            flightDurationMs: dur,
            onImpact: opts?.onProjectileContact
          });
          dur = cmMeta?.impactDelayMs ?? dur;
        } else {
          preFireDelayMs = Number(
            this.renderer3d?.recordUnitFire(ev.attackerId, ev.fromX ?? ev.toX, ev.fromY ?? ev.toY, ev.toX, ev.toY, {
              warhead: ev.warhead,
              spriteType: ev.spriteType,
              team: ev.team,
              flightDurationMs: dur,
              immediate: immediateLaunch,
              preSlewed: preSlewedLaunch,
              targetIsAir,
              onContact: (isMortar || isTankDirect || isBtrDirect || isAtgm || isFpvStrikeDrone) ? opts?.onProjectileContact : undefined
            })
          ) || 0;
        }
        if (preFireDelayMs > maxPreFireDelayMs) maxPreFireDelayMs = preFireDelayMs;
        if (!hasFixedImpact) {
          projectileEndMs = Math.max(projectileEndMs, preFireDelayMs + dur);
        }
        const exact3dSync = has3dMortarContact || has3dDirectOrMissileContact;
        const shakeDelayMs = Math.round(preFireDelayMs + dur * (exact3dSync ? 1.0 : 0.92));
        // Damped camera shake / micro-jolt synced strictly to shell arrival (maxDrift = 0):
        if (isMissile) {
          if (!has3dDirectOrMissileContact) {
            pendingHeavyShake = { intensity: 0.112, durationMs: 340, delayMs: shakeDelayMs };
          }
        } else if (isMortar) {
          if (!has3dMortarContact && (!pendingHeavyShake || pendingHeavyShake.intensity < 0.048)) {
            pendingHeavyShake = { intensity: 0.048, durationMs: 160, delayMs: shakeDelayMs };
          }
        } else if (isArc || ['art', 'mrl'].includes(ev.spriteType)) {
          if (!pendingHeavyShake || pendingHeavyShake.intensity < 0.088) {
            pendingHeavyShake = { intensity: 0.088, durationMs: 220, delayMs: shakeDelayMs };
          }
        } else if (isTankOrAtgm) {
          if (!has3dDirectOrMissileContact && (!pendingHeavyShake || pendingHeavyShake.intensity < 0.068)) {
            pendingHeavyShake = { intensity: 0.068, durationMs: 175, delayMs: shakeDelayMs };
          }
        } else if (isAutocannon) {
          if (!has3dDirectOrMissileContact && (!pendingHeavyShake || pendingHeavyShake.intensity < 0.035)) {
            pendingHeavyShake = { intensity: 0.035, durationMs: 120, delayMs: shakeDelayMs };
          }
        }
        this.animations.push({
          kind: isBomberDrop ? 'bomber_drop' : isUsv ? 'usv' : isArc ? 'arc' : isDrone ? 'drone' : isMissile ? 'missile' : 'tracer',
          spriteType: ev.spriteType || 'inf',
          warhead: ev.warhead || 'small_arms',
          fromX: ev.fromX ?? ev.toX,
          fromY: ev.fromY ?? ev.toY,
          toX: ev.toX,
          toY: ev.toY,
          elapsed: -preFireDelayMs,
          duration: dur,
          blocking: !isDrone && !isBomberDrop
        });
        // Lightweight muzzle flash + tactile firing recoil kickback (pure presentation, zero state mutation)
        if (!isDrone && !isBomberDrop && !isUsv && ev.fromX !== undefined && ev.fromY !== undefined) {
          const isHeavy = isArc || isMissile || ['tnk', 'apc', 'mrl', 'mor', 'atg', 'bal'].includes(ev.spriteType);
          this.animations.push({
            kind: 'muzzle_flash',
            fromX: ev.fromX,
            fromY: ev.fromY,
            toX: ev.toX,
            toY: ev.toY,
            heavy: isHeavy,
            elapsed: -preFireDelayMs,
            duration: isArc || isMissile ? 220 : 155,
            blocking: false
          });
          // Reverse-vector kickback impulse on firing unit tile
          const dxGrid = (ev.toX ?? ev.fromX) - ev.fromX;
          const dyGrid = (ev.toY ?? ev.fromY) - ev.fromY;
          const sx = (dxGrid - dyGrid);
          const sy = (dxGrid + dyGrid) * 0.5;
          const len = Math.hypot(sx, sy) || 1;
          const mag = isHeavy ? 5.2 : 2.8;
          this._unitRecoils.push({
            gx: ev.fromX,
            gy: ev.fromY,
            rx: -(sx / len) * mag,
            ry: -(sy / len) * mag,
            elapsed: -preFireDelayMs,
            duration: isHeavy ? 210 : 140
          });
        }
      } else if (ev.type === 'penetration_hit') {
        const penDelayMs = hasFixedImpact ? Math.round(fixedImpactMs * 0.55) : (projectileEndMs > 0 ? Math.round(projectileEndMs * 0.45) : 35);
        this.renderer3d?.spawnPenetrationSparks3D?.(ev.x, ev.y, ev.fromX, ev.fromY, ev.kind, penDelayMs);
      } else if (ev.type === 'crit_wounded') {
        if (deferDamageToContact) continue;
        const exactC = has3dMortarContact || has3dDirectOrMissileContact;
        const cwDelay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * (exactC ? 1.0 : 0.92)) : 0);
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'combat.crit_wounded_float', { n: ev.turns || 2 }), '#f87171', cwDelay, 2400);
      } else if (ev.type === 'bleeding_inflicted') {
        if (deferDamageToContact) continue;
        const exactB = has3dMortarContact || has3dDirectOrMissileContact;
        const blDelay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * (exactB ? 1.0 : 0.92)) : 0);
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'combat.bleeding_float'), '#fb7185', blDelay, 1900);
      } else if (ev.type === 'explosion') {
        if (isHqArtySalvo || isHqCruiseMissile) continue;
        const fpv3dActive = Boolean(this._is3dActive && this.renderer3d?.isFpvCamActive?.());
        if (!fpv3dActive && !skipGenericProjectile) {
          const exactE = has3dMortarContact || has3dDirectOrMissileContact;
          const expDelayMs = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * (exactE ? 1.0 : 0.92)) : 0);
          if (!exactE) {
            this.renderer3d?.spawnExplosion3D(ev.x, ev.y, ev.scale || 1, false, expDelayMs);
          }
          this.animations.push({
            kind: 'delayed_explosion',
            x: ev.x,
            y: ev.y,
            scale: ev.scale || 1,
            elapsed: 0,
            delay: expDelayMs,
            duration: 100,
            triggered: false,
            blocking: true
          });
        }
      } else if (ev.type === 'damage') {
        if (deferDamageToContact) continue;
        const fpv3dActive = Boolean(this._is3dActive && this.renderer3d?.isFpvCamActive?.());
        const rep = ev.impactReport || null;
        const isFpvDamage = Boolean(
          ev.attackerTypeId === 'fpv' ||
          ev.attackerTypeId === 'fpv_fiber' ||
          rep?.attackerSprite === 'fpv' ||
          rep?.attackerSprite === 'fpv_fiber'
        );
        const exactD = has3dMortarContact || has3dDirectOrMissileContact;
        const delay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * (exactD ? 1.0 : 0.92)) : 0);
        if (ev.killed && ev.x !== undefined && ev.y !== undefined && !fpv3dActive && !skipGenericProjectile && (!exactD || rep?.archetype === 'vehicle')) {
          this.renderer3d?.spawnExplosion3D(ev.x, ev.y, 1.35, rep?.archetype === 'vehicle', delay);
        }
        const rawDmg = Number(ev.amount ?? ev.damage ?? 0);
        const dmgVal = Number.isFinite(rawDmg) ? Math.max(0, Math.round(rawDmg)) : 0;
        const hitUid = ev.unitId ?? ev.targetId ?? ev.uid ?? null;
        if (dmgVal > 0 && hitUid != null && !fpv3dActive) {
          this.renderer3d?.triggerUnitHitFeedback?.(hitUid, {
            fromX: lastProjFrom?.x ?? null,
            fromY: lastProjFrom?.y ?? null,
            toX: ev.x,
            toY: ev.y,
            damage: dmgVal,
            killed: Boolean(ev.killed),
            delayMs: Math.round(delay)
          });
        }
        if (dmgVal > 0 && ev.x !== undefined && ev.y !== undefined && !fpv3dActive) {
          const hpLbl = t(lang, 'hud6a.hp_unit');
          const parts = ['-'+dmgVal+' '+hpLbl];
          if (ev.isCrit) parts.push(t(lang,'react.crit').replace(/!$/,''));
          if (ev.suppressed || events.some(e=>e.type==='suppress' && e.x===ev.x && e.y===ev.y))
            parts.push(t(lang,'hud6a.status_suppressed'));
          if (ev.killed) parts.push(t(lang,'hud6a.roster_lost'));
          const hpTxt = parts.join(' • ');
          this._pushDedupedFloatingText({
            kind: 'damage_hp',
            x: ev.x,
            y: ev.y,
            gx: ev.x,
            gy: ev.y,
            text: hpTxt,
            severity: ev.killed ? 'kill' : 'hit',
            delay,
            elapsed: 0,
            duration: ev.killed ? 2100 : 1850
          });
        } else if (dmgVal <= 0 && ev.x !== undefined && ev.y !== undefined && !fpv3dActive) {
          this.spawnUnitReaction(ev.x, ev.y, ev.isRicochet ? 'ricochet' : 'miss', lang, delay);
        }
        if (isFpvDamage) {
          // RC3.9: Dry tactical FPV kill feedback only when destroyed without numeric damage_hp popup (never emit 0/-0 HP)
          if (!fpv3dActive && dmgVal <= 0 && ev.killed) {
            this.spawnFloatingText(ev.x, ev.y, t(lang, 'fpv3d.result_killed_float'), '#f87171', delay, 2200);
          }
        } else if (rep) {
          if (dmgVal <= 0) {
            const badgeText = t(lang, rep.badgeKey, rep.badgeParams || {});
            this.spawnBreachTag(ev.x, ev.y, badgeText, rep.killed ? 'kill' : 'breach', delay);
          }
          // Bottom-left 3D Duel/Impact Cutaway card is strictly OFF by default in all battle & auto-battle modes!
          const allowCutaway = Boolean(
            this._lastUiState?.impactCutawayEnabled === true &&
            !this._lastUiState?.autoBattleActive &&
            !this._lastUiState?.isSpectatorAutoBattle &&
            !this._lastUiState?.cinemaDemoActive
          );
          if (!fpv3dActive && allowCutaway) {
            this._pendingCutaways.push({
              report: rep,
              lang,
              delay: projectileEndMs > 0 ? Math.min(projectileEndMs * 0.74, 960) : 40
            });
          }
        } else if (dmgVal <= 0) {
          const fallbackBadge = ev.killed
            ? t(lang, 'dmg.badge.inf.destroyed')
            : t(lang, 'dmg.badge.inf.direct');
          this.spawnBreachTag(ev.x, ev.y, fallbackBadge, ev.killed ? 'kill' : 'breach', delay);
        }
        if (ev.killed && ev.x !== undefined && ev.y !== undefined) {
          // Persist smoldering battlefield wreck decal purely in presentation layer (zero state mutation)
          if (this._wrecks.length < 18 && !this._wrecks.some((w) => w.x === ev.x && w.y === ev.y)) {
            this._wrecks.push({ x: ev.x, y: ev.y, seed: (ev.x * 73 + ev.y * 137) & 0xffff });
          }
        }
      } else if (ev.type === 'suppress') {
        if (deferDamageToContact) continue;
        if (ev.x !== undefined && ev.y !== undefined && !Boolean(this._is3dActive && this.renderer3d?.isFpvCamActive?.())) {
          const exactS = has3dMortarContact || has3dDirectOrMissileContact;
          const supDelay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * (exactS ? 1.0 : 0.92)) : 0);
          this.spawnUnitReaction(ev.x, ev.y, 'suppressed', lang, supDelay);
        }
      } else if (ev.type === 'miss') {
        if (ev.x !== undefined && ev.y !== undefined && !Boolean(this._is3dActive && this.renderer3d?.isFpvCamActive?.())) {
          const missDelay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * 0.92) : 0);
          this.spawnUnitReaction(ev.x, ev.y, ev.isRicochet ? 'ricochet' : 'miss', lang, missDelay);
        }
      } else if (ev.type === 'concuss') {
        const concDelay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * 0.92) : 0);
        this.spawnFloatingText(ev.x, ev.y, `${t(lang, 'status.concussed.name')}!`, '#fde047', concDelay);
      } else if (ev.type === 'wounded') {
        const wndDelay = hasFixedImpact ? fixedImpactMs : (projectileEndMs > 0 ? Math.round(projectileEndMs * 0.92) : 0);
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'status.wounded.badge', { turns: ev.timer || 4 }), '#ff5252', wndDelay);
      } else if (ev.type === 'k9_warn') {
        const dogName = t(lang, ev.dogCallsignKey || 'attachment.k9_dog.callsign_patron');
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'attachment.k9_dog.warn_float', { dog: dogName }), '#fde047', 60);
      } else if (ev.type === 'hq_intercept') {
        this.animations.push({
          kind: 'emp_ring',
          x: ev.x,
          y: ev.y,
          elapsed: 0,
          duration: 850,
          color: '#38bdf8',
          blocking: false
        });
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'hq.ad_intercept_float'), '#38bdf8', 30);
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'hq.airdef_intercept'), '#bae6fd', 260);
      } else if (ev.type === 'jam') {
        this._ewGlitchMs = 1350;
        if (ev.jammedCrash && ev.fromX !== undefined && ev.fromY !== undefined && this.renderer3d?.available) {
          const jamDist = Math.hypot((ev.x ?? ev.fromX) - ev.fromX, (ev.y ?? ev.fromY) - ev.fromY);
          this.renderer3d.recordUnitFire(ev.unitId, ev.fromX, ev.fromY, ev.x ?? ev.fromX, ev.y ?? ev.fromY, {
            warhead: 'top_attack',
            spriteType: 'fpv',
            jammedCrash: true,
            immediate: true,
            flightDurationMs: Math.round(clamp(980 + jamDist * 55, 1020, 1420))
          });
        }
        this.animations.push({
          kind: 'emp_ring',
          x: ev.x,
          y: ev.y,
          elapsed: 0,
          duration: 620,
          color: '#ef4444',
          blocking: true
        });
        this.spawnEwJamBanner(ev.x, ev.y, lang);
      } else if (ev.type === 'recon') {
        // Stage 2.18c Node 2.3: Never trigger player's golden РАССВЕТ satellite reveal ring during Enemy Turn / End Turn!
        const isEnemyReconEv = Boolean(ev.team === 'enemy' || (this._lastRenderedState && this._lastRenderedState.activeTeam !== 'player'));
        if (!isEnemyReconEv) {
          const isSat = ev.spriteType === 'sat';
          if (isSat) {
            this.renderer3d?.triggerSatelliteRevealWave?.(ev.x, ev.y, ev.radius || 4, 1100);
          }
          this.animations.push({
            kind: 'recon_wave',
            x: ev.x,
            y: ev.y,
            radius: ev.radius || 4,
            isSatellite: isSat,
            elapsed: 0,
            duration: isSat ? 1100 : 620,
            blocking: false
          });
        }
      } else if (ev.type === 'ew') {
        this.animations.push({
          kind: 'emp_ring',
          x: ev.x,
          y: ev.y,
          elapsed: 0,
          duration: 650,
          color: '#38bdf8',
          blocking: false
        });
      } else if (ev.type === 'supply') {
        this.renderer3d?.spawnSupplyDrop3D(ev.x, ev.y);
        this.spawnFloatingText(ev.x, ev.y, `+${t(lang, 'hud.supply_ok')}`, '#4ade80', 0);
      } else if (ev.type === 'bog') {
        this.spawnFloatingText(ev.x, ev.y, t(lang, 'status.immobilized.name'), '#f87171', 0);
      } else if (ev.type === 'mine') {
        this.animations.push({
          kind: 'delayed_explosion',
          x: ev.x,
          y: ev.y,
          scale: 1.15,
          elapsed: 0,
          delay: 0,
          duration: 60,
          triggered: false,
          blocking: false
        });
        const rawMineDmg = Number(ev.amount ?? ev.damage ?? 0);
        const mineDmg = Number.isFinite(rawMineDmg) ? Math.max(0, Math.round(rawMineDmg)) : 0;
        const hasPairedDmg = events.some((other) => other && other.type === 'damage' && other.x === ev.x && other.y === ev.y && (other.amount || other.damage || 0) > 0);
        if (mineDmg > 0 && !hasPairedDmg) {
          const mineHpLbl = t(lang, 'hud6a.hp_unit');
          this._pushDedupedFloatingText({
            kind: 'damage_hp',
            x: ev.x,
            y: ev.y,
            gx: ev.x,
            gy: ev.y,
            text: ev.killed ? `-${mineDmg} ${mineHpLbl} ✕` : `-${mineDmg} ${mineHpLbl}`,
            severity: ev.killed ? 'kill' : 'hit',
            color: ev.killed ? '#fecaca' : '#fff1f2',
            borderColor: ev.killed ? '#ef4444' : '#f97316',
            bgColor: ev.killed ? 'rgba(69, 10, 10, 0.96)' : 'rgba(54, 12, 10, 0.94)',
            delay: 0,
            elapsed: 0,
            duration: 1950
          });
        } else if (!hasPairedDmg) {
          const mineBadge = ev.impactReport
            ? t(lang, ev.impactReport.badgeKey, ev.impactReport.badgeParams || {})
            : t(lang, 'dmg.badge.inf.direct');
          this.spawnBreachTag(ev.x, ev.y, mineBadge, 'kill', 0);
        }
        const allowMineCutaway = Boolean(
          this._lastUiState?.impactCutawayEnabled === true &&
          !this._lastUiState?.autoBattleActive &&
          !this._lastUiState?.isSpectatorAutoBattle &&
          !this._lastUiState?.cinemaDemoActive
        );
        if (ev.impactReport && allowMineCutaway) {
          this._pendingCutaways.push({ report: ev.impactReport, lang, delay: 80 });
        }
      }
    }
    if (pendingHeavyShake && !Boolean(this._is3dActive && this.renderer3d?.isFpvCamActive?.())) {
      this.triggerCameraShake(pendingHeavyShake.intensity, pendingHeavyShake.durationMs, pendingHeavyShake.delayMs);
    }
    return {
      preFireDelayMs: maxPreFireDelayMs,
      impactDelayMs: projectileEndMs > 0 ? Math.round(projectileEndMs * 0.92) : 0
    };
  }

  /**
   * Anti-overlap deduplicator for world-anchored combat callout tags:
   *  - Strictly <= 1 main result tag per tile `(gx, gy)` (no stacked caps duplicates!)
   *  - Higher priority (`kill` > `breach` > status/utility) replaces weaker tags on the same tile
   *  - Neighboring tiles (`<= 1` tile apart) get vertical `slotOffsetPx` separation so labels never collide!
   */
  getActionTimingStats() {
    return this.renderer3d?.getActionTimingStats?.() || null;
  }

  getStreetLifeStats() {
    return this.renderer3d?.getStreetLifeStats?.() || null;
  }

  getAlleyEchoStats() {
    return this.renderer3d?.getAlleyEchoStats?.() || null;
  }

  getBattleScarsStats() {
    return this.renderer3d?.getBattleScarsStats?.() || null;
  }

  getSectorClearStats() {
    return this.renderer3d?.getSectorClearStats?.() || null;
  }

  _isZeroHpPopupText(text) {
    if (!text) return false;
    const s = String(text).trim();
    if (!s) return false;
    if (/^[-−–+]?\s*0+(?:[.,]0+)?\s*(?:HP|ОЗ|БРОНЯ)(?:\s*✕)?$/i.test(s)) return true;
    const dmgOnlyMatch = s.match(/^[-−–]\s*(\d+(?:[.,]\d+)?)\s*(?:HP|ОЗ|БРОНЯ)(?:\s*✕)?$/i);
    if (dmgOnlyMatch) {
      const val = Math.round(Number(dmgOnlyMatch[1].replace(',', '.')));
      if (!Number.isFinite(val) || val <= 0) return true;
    }
    return false;
  }

  _pushDedupedFloatingText(entry) {
    const gx = entry.gx ?? entry.x;
    const gy = entry.gy ?? entry.y;
    const cleanText = String(entry.text || '').trim();
    if (!cleanText || this._isZeroHpPopupText(cleanText)) return;
    if (entry.kind === 'damage_hp') {
      const hpMatch = cleanText.match(/[-−–]?\s*(\d+(?:[.,]\d+)?)\s*(?:HP|ОЗ|БРОНЯ)/i);
      const hpVal = hpMatch ? Math.round(Number(hpMatch[1].replace(',', '.'))) : 0;
      if (!Number.isFinite(hpVal) || hpVal <= 0) return;
    }
    if (/^(?:★|пуск\s+(?:дрон|fpv)|launch\s+(?:drone|fpv))/i.test(cleanText)) return;
    entry.text = cleanText;
    const prio =
      entry.kind === 'damage_hp'
        ? 6
        : entry.kind === 'move_halt'
          ? 5
          : entry.kind === 'ambush_intercept'
            ? 4
            : entry.kind === 'unit_reaction'
              ? (entry.reactionPriority || 3)
              : entry.kind === 'breach_tag'
                ? (entry.severity === 'kill' ? 3 : 2)
                : (entry.large ? 2 : 1);
    entry.priority = prio;

    // One outcome per cell. Secondary labels cannot cover an active damage report.
    for (let i=this.floatingTexts.length-1;i>=0;i--) {
      const other=this.floatingTexts[i];
      if (!other || (other.gx ?? other.x)!==gx || (other.gy ?? other.y)!==gy) continue;
      if (other.elapsed < other.duration && other.priority>prio) return;
      this.floatingTexts.splice(i,1);
    }
    entry.text = '[ '+cleanText.replace(/^\[\s*|\s*\]$/g,'').replace(/!$/,'')+' ]';
    entry.color='#e6e2d8';
    entry.borderColor='rgba(180,174,157,.40)';
    entry.bgColor='rgba(10,14,18,.90)';

    // 2. Deterministic vertical slot allocation + time staggering so damage, status & reactions
    //    NEVER overlap on the same or adjacent tiles (`<= 1`)!
    const SLOT_STRIDE_PX = 36;
    let usedSlotsMask = 0;
    for (let i = 0; i < this.floatingTexts.length; i++) {
      const ex = this.floatingTexts[i];
      if (!ex || ex.elapsed >= ex.duration) continue;
      const exGx = ex.gx ?? ex.x;
      const exGy = ex.gy ?? ex.y;
      if (Math.abs(exGx - gx) <= 1 && Math.abs(exGy - gy) <= 1) {
        const sIdx = Number.isFinite(ex.slotIdx) ? ex.slotIdx : Math.round((ex.slotOffsetPx || 0) / SLOT_STRIDE_PX);
        if (sIdx >= 0 && sIdx < 8) usedSlotsMask |= (1 << sIdx);
      }
    }
    // Stage 5.16d Node 3 + Step 2.2 + Stage 2.15c Node 3.1: Vertical slotOffsetPx (36px stride) + ~1.35s guaranteed damage_hp visibility!
    entry.duration = Math.max(entry.duration || 1400, (entry.delay || 0) + (entry.kind === 'damage_hp' ? 1350 : 1250));
    // Strict density cap in eye-level SquadCam: preserve both ambush_intercept & damage_hp without evicting either
    const inSqCamCap = Boolean(this.renderer3d?.isSquadCamActive?.());
    if (inSqCamCap && this.floatingTexts.length >= 5) {
      let evictIdx = -1;
      for (let i = 0; i < this.floatingTexts.length; i++) {
        const ex = this.floatingTexts[i];
        if (!ex) continue;
        if (evictIdx === -1 || (ex.priority || 1) < (this.floatingTexts[evictIdx].priority || 1)) {
          evictIdx = i;
        }
      }
      if (evictIdx >= 0) this.floatingTexts.splice(evictIdx, 1);
    }
    let freeSlot = entry.kind === 'ambush_intercept' ? 0 : 0;
    while (freeSlot < 6 && (usedSlotsMask & (1 << freeSlot)) !== 0) {
      freeSlot++;
    }
    entry.slotIdx = freeSlot;
    entry.slotOffsetPx = freeSlot * SLOT_STRIDE_PX;
    if (
      this.renderer3d?._lastState &&
      Number.isFinite(gx) &&
      Number.isFinite(gy) &&
      (entry.kind === 'damage_hp' || entry.kind === 'ambush_intercept' || entry.kind === 'move_halt' || entry.kind === 'unit_reaction' || entry.kind === 'breach_tag')
    ) {
      const stToast = this.renderer3d._lastState;
      if (stToast.grid?.[Math.round(gy)]?.[Math.round(gx)]?.buildingId) {
        this.renderer3d.openBuildingCutAtTile?.(stToast, gx, gy, (entry.duration || 1350) + 1100);
      }
    }
    this.floatingTexts.push(entry);
  }

  /**
   * Forward tactile selection / order pulse to 3D renderer and lightweight 2D fallback map.
   */
  triggerUnitFeedback(uid, kind = 'select', tile = null) {
    const mode = kind === 'move' || kind === 'attack' ? kind : 'select';
    this.renderer3d?.triggerUnitSelectPulse?.(uid, mode, tile);
    if (uid != null) {
      this._unitSelectPulse2d.set(uid, { age: 0, durationMs: mode === 'select' ? 280 : 220, kind: mode });
    }
  }

  /**
   * Spawn a compact, unobtrusive i18n-localized unit combat micro-reaction pill above (gx, gy).
   * @param {number} gx
   * @param {number} gy
   * @param {'crit'|'suppressed'|'cover_save'|'ricochet'|'miss'} reactionType
   * @param {string} [lang='ru']
   * @param {number} [delayMs=0]
   */
  spawnUnitReaction(gx, gy, reactionType, lang = 'ru', delayMs = 0) {
    const specs = {
      crit: {
        key: 'react.crit',
        color: '#fef08a',
        borderColor: '#facc15',
        bgColor: 'rgba(58, 30, 6, 0.94)',
        reactionPriority: 4,
        duration: 1550
      },
      ricochet: {
        key: 'react.ricochet',
        color: '#e2e8f0',
        borderColor: '#94a3b8',
        bgColor: 'rgba(15, 23, 36, 0.93)',
        reactionPriority: 4,
        duration: 1450
      },
      miss: {
        key: 'react.miss',
        color: '#e2e8f0',
        borderColor: '#94a3b8',
        bgColor: 'rgba(15, 23, 36, 0.93)',
        reactionPriority: 4,
        duration: 1400
      },
      suppressed: {
        key: 'react.suppressed',
        color: '#fed7aa',
        borderColor: '#fb923c',
        bgColor: 'rgba(52, 22, 8, 0.94)',
        reactionPriority: 3,
        duration: 1500
      },
      cover_save: {
        key: 'react.cover_save',
        color: '#bae6fd',
        borderColor: '#38bdf8',
        bgColor: 'rgba(8, 30, 46, 0.93)',
        reactionPriority: 2,
        duration: 1450
      }
    };
    const spec = specs[reactionType] || specs.crit;
    const label = t(lang || 'ru', spec.key);
    this._reactionSpawnCount = (this._reactionSpawnCount || 0) + 1;
    this._pushDedupedFloatingText({
      kind: 'unit_reaction',
      reactionType,
      reactionKey: spec.key,
      reactionPriority: spec.reactionPriority,
      x: gx,
      y: gy,
      gx,
      gy,
      text: label,
      color: spec.color,
      borderColor: spec.borderColor,
      bgColor: spec.bgColor,
      delay: Math.max(0, Number(delayMs) || 0),
      elapsed: 0,
      duration: spec.duration
    });
  }

  /**
   * Read-only telemetry for Playwright verification of unit facing, click pulse, hover feedback, and combat reactions.
   */
  getAliveFeedbackTelemetry() {
    const r3d = this.renderer3d?.getUnitFeedbackTelemetry?.() || null;
    const activeReactions = this.floatingTexts
      .filter((ft) => ft && ft.kind === 'unit_reaction' && ft.elapsed < ft.duration)
      .map((ft) => ({
        gx: ft.gx ?? ft.x,
        gy: ft.gy ?? ft.y,
        reactionType: ft.reactionType,
        reactionKey: ft.reactionKey,
        text: ft.text,
        slotIdx: ft.slotIdx ?? 0,
        slotOffsetPx: ft.slotOffsetPx ?? 0
      }));
    return {
      r3d,
      hover2d: { ...(this._lastHoverState2d || { x: -1, y: -1, kind: 'none' }) },
      activeFloatingCount: this.floatingTexts.length,
      activeReactions,
      reactionSpawnCount: this._reactionSpawnCount || 0
    };
  }

  /**
   * Spawn crisp tactical subsystem breach callout tag (replaces arcade "-70" jumping numbers).
   */
  spawnBreachTag(gx, gy, text, severity = 'breach', delayMs = 0) {
    this._pushDedupedFloatingText({
      kind: 'breach_tag',
      x: gx,
      y: gy,
      gx,
      gy,
      text: String(text),
      severity,
      color: severity === 'kill' ? '#fecaca' : '#fde68a',
      delay: delayMs,
      elapsed: 0,
      duration: severity === 'kill' ? 1750 : 1500
    });
  }

  /**
   * Spawn floating world-anchored combat text at tile (gx, gy).
   */
  spawnHitMarker(gx, gy, opts = null) {
    if (!Array.isArray(this._hitMarkers) || !Number.isFinite(gx) || !Number.isFinite(gy)) return;
    let slot = null;
    for (let i = 0; i < this._hitMarkers.length; i++) {
      if (!this._hitMarkers[i].active) {
        slot = this._hitMarkers[i];
        break;
      }
    }
    if (!slot) slot = this._hitMarkers[0];
    const delayMs = Math.max(0, Number(opts?.delayMs) || 0);
    const durationMs = clamp(Number(opts?.durationMs) || 210, 180, 240);
    const killed = Boolean(opts?.killed);
    const weaponMode = opts?.weaponMode || 'mg';
    slot.active = true;
    slot.gx = gx;
    slot.gy = gy;
    slot.elapsed = 0;
    slot.delay = delayMs;
    slot.duration = durationMs;
    slot.killed = killed;
    slot.weaponMode = weaponMode;
    this._hitMarkerTotalSpawned = (this._hitMarkerTotalSpawned || 0) + 1;
    this._lastHitMarkerMeta = { gx, gy, killed, weaponMode, durationMs, delayMs };
  }

  getHitMarkerTelemetry() {
    let activeCount = 0;
    let visibleCount = 0;
    if (Array.isArray(this._hitMarkers)) {
      for (let i = 0; i < this._hitMarkers.length; i++) {
        const hm = this._hitMarkers[i];
        if (!hm || !hm.active) continue;
        activeCount++;
        if (hm.elapsed >= hm.delay) visibleCount++;
      }
    }
    return {
      activeCount,
      visibleCount,
      totalSpawned: this._hitMarkerTotalSpawned || 0,
      lastMarker: this._lastHitMarkerMeta ? { ...this._lastHitMarkerMeta } : null
    };
  }

  isVisualBusy() {
    if (this.renderer3d?.isVisualBusy?.()) return true;
    if (Array.isArray(this.animations)) {
      for (let i = 0; i < this.animations.length; i++) {
        const a = this.animations[i];
        if (!a || !a.blocking) continue;
        const totalDur = (Number(a.delay) || 0) + (Number(a.duration) || 0);
        if ((Number(a.elapsed) || 0) < totalDur) return true;
      }
    }
    return false;
  }

  spawnFloatingText(gx, gy, text, color = '#fbbf24', delayMs = 0, durationMs = 1400) {
    const str = String(text ?? '');
    if (/включена\s+рэб|купол\s+рэб|ew\s+(?:dome|active|enabled|on)|радиус\s+\d+\s*кл/i.test(str)) return;
    // Stage 2.36 (?v=236a): Suppress ОБОРОНА ✓ / DEFENDING ✓ floating text spam during АВТОБОЙ and Enemy Turn
    const isBotOrEnemyPhase = Boolean(
      this._lastUiState?.autoBattleActive ||
      this._lastUiState?.aiRunning ||
      (this._lastRenderedState && this._lastRenderedState.activeTeam !== 'player')
    );
    if (isBotOrEnemyPhase && /оборона\s*✓|снята\s+оборона|defending\s*✓|defense\s+cancelled/i.test(str)) {
      return;
    }
    this._pushDedupedFloatingText({
      x: gx,
      y: gy,
      gx,
      gy,
      text: str,
      color,
      delay: delayMs,
      elapsed: 0,
      duration: Math.max(800, durationMs || 1400),
      large: (durationMs || 0) >= 2000
    });
  }

  /**
   * Zero-GC diegetic tactical micro-callout above a squad (~1.2-1.6s, compact font, HUD-safe!).
   * @param {number} gx
   * @param {number} gy
   * @param {string} text
   * @param {'info'|'warn'|'overwatch'|'contact'} [tone='info']
   * @param {number} [durationMs=1400]
   */
  spawnSquadCallout(gx, gy, text, tone = 'info', durationMs = 1400, opts = null) {
    if (!text || !Array.isArray(this._calloutPool)) return;
    const str = String(text);
    // Stage 2.22 Node 2.1: Never emit false `Перезарядка!` / `ПЕРЕЗАРЯДКА!` callouts unless explicitly triggered by 0-ammo weapon click!
    if (!opts?.allowReloadCallout && /перезарядк|reloading/i.test(str)) return;
    if (/включена\s+рэб|купол\s+рэб|ew\s+(?:dome|active|enabled|on)|радиус\s+\d+\s*кл/i.test(str)) return;
    const rx = Math.round(gx);
    const ry = Math.round(gy);
    let slot = null;
    let oldestIdx = 0;
    let maxAge = -1;
    for (let i = 0; i < this._calloutPool.length; i++) {
      const c = this._calloutPool[i];
      if (c.active && c.gx === rx && c.gy === ry) { slot = c; break; }
      if (!c.active && !slot) slot = c;
      if (c.elapsed > maxAge) { maxAge = c.elapsed; oldestIdx = i; }
    }
    if (!slot) slot = this._calloutPool[oldestIdx];
    slot.active = true;
    slot.gx = rx;
    slot.gy = ry;
    slot.text = String(text);
    slot.tone = tone || 'info';
    slot.elapsed = 0;
    slot.duration = clamp(durationMs || 1400, 1200, 1600);
  }

  /**
   * RC3.9: High-contrast movement interruption banner directly above the halted squad (~2.5s readable hold).
   * @param {number} gx
   * @param {number} gy
   * @param {string} text
   * @param {'ambush'|'mine_hit'|'suppressed'} [reason='ambush']
   * @param {number} [durationMs=2500]
   */
  spawnMoveHaltBanner(gx, gy, text, reason = 'ambush', durationMs = 2500) {
    // Stage 2.20b Node 2.1: Never stack duplicate `Остановлен: засада` badge on top of unified `◈ ПЕРЕХВАТ ЗАСАДЫ · -XX HP`!
    if (reason === 'ambush' && this._lastAmbushIntercept && Date.now() - (this._lastAmbushIntercept.atMs || 0) < 2200) {
      return;
    }
    const palette = reason === 'mine_hit'
      ? { bg: 'rgba(69, 10, 10, 0.96)', border: '#ef4444', fg: '#fecaca' }
      : reason === 'suppressed'
        ? { bg: 'rgba(67, 20, 7, 0.96)', border: '#fb923c', fg: '#fed7aa' }
        : { bg: 'rgba(54, 24, 6, 0.96)', border: '#f59e0b', fg: '#fef08a' };
    this._pushDedupedFloatingText({
      kind: 'move_halt',
      reason,
      large: true,
      x: gx,
      y: gy,
      gx,
      gy,
      text: String(text),
      bgColor: palette.bg,
      borderColor: palette.border,
      color: palette.fg,
      delay: 0,
      elapsed: 0,
      duration: Math.max(2200, Math.min(2800, Number(durationMs) || 2500))
    });
  }

  /**
   * RC3.6: Prominent red 2.4s world-anchored banner over target tile when FPV/drone link is jammed by EW.
   */
  spawnEwJamBanner(gx, gy, lang = 'ru') {
    if (gx == null || gy == null) return;
    this._pushDedupedFloatingText({
      kind: 'ew_jam_banner',
      x: gx,
      y: gy,
      gx,
      gy,
      text: t(lang, 'hud.ew_link_jammed'),
      color: '#ffffff',
      bgColor: 'rgba(153, 27, 27, 0.96)',
      borderColor: '#f87171',
      delay: 40,
      elapsed: 0,
      duration: 2400,
      large: true
    });
  }

  /**
   * Step 6.1: High-contrast floating "ПЕРЕХВАТ ЗАСАДЫ" / "AMBUSH INTERCEPT" marker
   * + brief directional fire-vector accent from ambush shooter to halted squad.
   */
  spawnAmbushInterceptCue({ fromX, fromY, toX, toY, label = 'ПЕРЕХВАТ ЗАСАДЫ', dmg = null, unitId = null, lang = 'ru' } = {}) {
    if (toX == null || toY == null) return;
    // Stage 2.20b Node 2.1: Single unified military badge (`◈ ПЕРЕХВАТ ЗАСАДЫ · -XX HP` / `БЕЗ УРОНА`) —
    // purges competing duplicate `damage_hp` / `move_halt` / `ambush_intercept` badges on the intercepted tile!
    const baseLbl = String(label || (lang === 'en' ? 'AMBUSH INTERCEPT' : 'ПЕРЕХВАТ ЗАСАДЫ')).trim().replace(/^◈\s*/, '');
    let text = `◈ ${baseLbl}`;
    if (Number.isFinite(dmg)) {
      const ambHpLbl = t(lang, 'hud6a.hp_unit');
      text = dmg > 0
        ? `◈ ${baseLbl} · -${Math.round(dmg)} ${ambHpLbl}`
        : `◈ ${baseLbl} · ${lang === 'en' ? 'NO DMG' : 'БЕЗ УРОНА'}`;
    }
    // Stage 2.23r: Directional ambush/incoming-fire arrow vectors (`this._ambushCues`) are disabled;
    // keep ONLY the floating damage/ambush badge (`◈ ПЕРЕХВАТ ЗАСАДЫ · -XX HP`) and 3D tracers/sparks!
    this._ambushCues = [];
    if (Array.isArray(this.floatingTexts)) {
      this.floatingTexts = this.floatingTexts.filter((ft) => {
        if (!ft) return false;
        const fx = ft.gx ?? ft.x;
        const fy = ft.gy ?? ft.y;
        const sameTarget = (fx === toX && fy === toY) || (fx === fromX && fy === fromY);
        if (sameTarget && (ft.kind === 'ambush_intercept' || ft.kind === 'move_halt' || ft.kind === 'damage_hp')) {
          return false;
        }
        return true;
      });
    }
    this._pushDedupedFloatingText({
      kind: 'ambush_intercept',
      x: toX,
      y: toY,
      gx: toX,
      gy: toY,
      text,
      color: '#f8fafc',
      bgColor: 'rgba(13, 18, 26, 0.94)',
      borderColor: '#b91c1c',
      delay: 0,
      elapsed: 0,
      duration: 2150,
      large: true
    });
    this._lastAmbushIntercept = {
      label: text,
      fromX: fromX ?? toX,
      fromY: fromY ?? toY,
      toX,
      toY,
      unitId,
      atMs: Date.now()
    };
    if (this._lastTelemetrySnapshot) {
      this._lastTelemetrySnapshot.lastAmbushIntercept = { ...this._lastAmbushIntercept };
    }
  }

  /**
   * Tact 5: Spawn sky-blue resupply arc + 3D crate drop + `+БК (1/2)` floating label (0.8s).
   */
  spawnSupplyArc(fromX, fromY, toX, toY, labelText = '', durationMs = 800) {
    const dur = Math.max(500, durationMs || 800);
    this.supplyArcs.push({
      fromX,
      fromY,
      toX,
      toY,
      labelText: String(labelText || ''),
      elapsed: 0,
      duration: dur
    });
    this.renderer3d?.spawnSupplyArc3D?.(fromX, fromY, toX, toY, dur);
    this.renderer3d?.spawnSupplyDrop3D?.(toX, toY);
    if (labelText) {
      this.spawnFloatingText(toX, toY, labelText, '#38bdf8', 0, dur + 450);
    }
  }

  /**
   * Vivid "ОБНАРУЖЕН ВРАГ!" contact reveal FX:
   *  - 3 bright expanding red radar rings on the ground around each newly revealed enemy
   *  - Thin dashed detection line from scout/drone/satellite to the revealed tile
   *  - Tall high-contrast "⚠ КОНТАКТ!" callout marker for 3.5 seconds
   */
  spawnEnemyContactReveal(discoveries, sourceTile = null, lang = 'ru', opts = {}) {
    if (!Array.isArray(discoveries) || !discoveries.length) return;
    const isPlayerReveal = opts?.duringPlayerTurn !== false;
    const label = t(lang, isPlayerReveal ? 'hud.enemy_spotted' : 'hud.contact_alert');
    this._lastContactRevealLabel = label;
    if (this._lastTelemetrySnapshot) {
      this._lastTelemetrySnapshot.lastContactRevealLabel = label;
    }
    for (let i = 0; i < discoveries.length; i++) {
      const d = discoveries[i];
      if (!d || d.x == null || d.y == null) continue;
      // Step 3.1: Deduplicate ОБНАРУЖЕН strictly by unit uid AND tile (x,y) so badges never stack!
      this.contactReveals = this.contactReveals.filter((c) => {
        if (d.uid != null && c.uid != null && c.uid === d.uid) return false;
        if (c.x === d.x && c.y === d.y) return false;
        return true;
      });
      this.contactReveals.push({
        uid: d.uid ?? null,
        x: d.x,
        y: d.y,
        fromX: sourceTile?.x ?? null,
        fromY: sourceTile?.y ?? null,
        label,
        elapsed: 0,
        duration: 1400
      });
    }
  }

  /**
   * Whether blocking combat animations are currently playing.
   * @returns {boolean}
   */
  hasActiveAnimations() {
    const list = this.animations;
    if (!Array.isArray(list) || list.length === 0) return false;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let anyBlocking = false;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (!a || !a.blocking) continue;
      const dur = Math.max(0, Number(a.duration) || 0);
      const elapsed = Number(a.elapsed) || 0;
      if (a._watchStartMs == null) a._watchStartMs = nowMs;
      // Hard 2.2s wall-clock watchdog so no lingering blocking VFX can ever freeze player input
      if (elapsed >= dur || (nowMs - a._watchStartMs) > 2200) {
        a.blocking = false;
        continue;
      }
      anyBlocking = true;
    }
    return anyBlocking;
  }

  /**
   * Trigger the documentary PiP Action / FPV Cam window for 1.8-2.5 seconds.
   * @param {object} spec
   */
  triggerPipCam(spec) {
    if (!spec) return;
    if (!this.pipWrap && typeof document !== 'undefined') {
      this.pipCanvas = document.getElementById('pip-canvas');
      this.pipCtx = this.pipCanvas ? this.pipCanvas.getContext('2d') : null;
      this.pipWrap = document.getElementById('pip-cam-wrap');
      this.pipTitleEl = document.getElementById('pip-title');
      this.pipSubEl = document.getElementById('pip-sub');
    }
    const lang = spec.lang || 'ru';
    const mode = spec.mode || 'fpv_radio';

    // Stage 2.21 Node 2.1: Instant frame-0 2D/canvas PiP for 82mm Mortar Salvo (`ЗАЛП МН`, 820ms fall to impact, 0 dead wait!)
    if (mode === 'mortar_salvo' || spec.forceCanvasPip) {
      const pipDurMs = Number(spec.durationMs) || (mode === 'mortar_salvo' ? 1120 : 1720);
      this._pipState = {
        ...spec,
        mode,
        lang,
        elapsed: 0,
        duration: pipDurMs,
        durationMs: pipDurMs,
        seed: ((spec.toX || 0) * 31 + (spec.toY || 0) * 17) & 0xFFFF
      };
      if (this.pipWrap) {
        if (this._is3dActive && mode === 'mortar_salvo') {
          // Stage 5.4a: Keep 3D mortar viewport clean without premature top-right PiP box colliding with minimap!
          this.pipWrap.classList.add('hidden');
        } else {
          this.pipWrap.classList.remove('hidden');
        }
      }
      if (this.pipTitleEl) {
        this.pipTitleEl.textContent = mode === 'mortar_salvo'
          ? (lang === 'en' ? 'MORTAR SALVO · 82MM' : 'ЗАЛП МН · 82-ММ')
          : (lang === 'en' ? 'FPV · TARGET HIT' : 'FPV · ПОРАЖЕНИЕ');
      }
      if (this.pipSubEl) {
        this.pipSubEl.textContent = mode === 'mortar_salvo'
          ? (lang === 'en' ? 'LIVE TELEMETRY' : 'ПОДЛЁТ 0.8с')
          : (lang === 'en' ? 'OPTICAL FEED' : 'ОПТИЧЕСКИЙ КАНАЛ');
      }
      return;
    }

    // RC4.2: Globally disable the top-right 2D PiP & impactCutaway inset for ALL squads
    // (assault, infantry, tanks, APC, ATGM, mortar, FPV). Only in-world 3D FPV camera remains for FPV/drone strikes;
    // all other strikes show pure 3D battlefield VFX + floating damage numbers with zero PiP popups!
    this._pipState = null;
    this._pendingCutaways = [];
    impactCutaway.dismiss();
    if (this.pipWrap) this.pipWrap.classList.add('hidden');
    if (mode === 'assault' || !this._is3dActive || !this.renderer3d?.available) {
      if (typeof spec.onFinish === 'function') {
        try { spec.onFinish(); } catch (_) {}
      }
      return;
    }
    if (this._is3dActive && this.renderer3d?.available) {
      spec._usedInWorldFpv = true;
      this.renderer3d.startInWorldFpvStrike(spec);
      const isDemoFpv = Boolean(spec.cinemaDemoActive || this._lastUiState?.cinemaDemoActive);
      if (typeof document !== 'undefined') {
        const ctrl = document.getElementById('fpv3d-controls');
        if (isDemoFpv) {
          if (ctrl) ctrl.classList.add('hidden');
        } else {
          if (ctrl) ctrl.classList.remove('hidden');
          const skipBtn = document.getElementById('btn-skip-fpv3d');
          if (skipBtn) {
            skipBtn.textContent = t(lang, 'fpv3d.skip');
            skipBtn.classList.remove('hidden');
          }
        }
      }
      const diveDurSec = Number.isFinite(spec.flightDurationMs)
        ? Math.max(0.75, spec.flightDurationMs * 0.001)
        : (spec.jammed ? 3.4 : 4.65);
      soundEngine.playFpvDive({
        isFiber: mode === 'fpv_fiber' || Boolean(spec.isFiber),
        inEwZone: Boolean(spec.inEwZone || spec.jammed),
        jammed: Boolean(spec.jammed),
        durationSec: diveDurSec,
        contactTimeSec: diveDurSec,
        pan: this.getTileAudioPan(this._lastState, spec.toX, spec.toY),
        triggerCookoff: Boolean(spec.killed || spec.isVehicleTarget)
      });
      return;
    }

    const durationMs = clamp(spec.durationMs || 2250, 1800, 2600);
    const seed = Math.floor(Math.random() * 10000);

    let titleKey = 'pip.fpv_radio';
    let subKey = 'pip.radio_fpv';
    if (mode === 'fpv_fiber') {
      titleKey = 'pip.fpv_fiber';
      subKey = 'pip.radio_fiber';
    } else if (mode === 'bomber_flir') {
      titleKey = 'pip.bomber_flir';
      subKey = 'pip.radio_fpv';
    } else if (mode === 'assault') {
      titleKey = 'pip.assault_cam';
      const idx = (seed % 3) + 1;
      subKey = `pip.radio_assault_${idx}`;
    }

    this._pipState = {
      mode,
      attackerType: spec.attackerType || 'fpv',
      targetType: spec.targetType || 'tnk',
      targetFaction: spec.targetFaction || 'red',
      terrainType: spec.terrainType || 'grass',
      sectorsBefore: spec.sectorsBefore || [0, 0, 0, 0],
      attackYaw: spec.attackYaw ?? 0.65,
      jammed: Boolean(spec.jammed),
      inEwZone: Boolean(spec.inEwZone || spec.jammed),
      lang,
      elapsed: 0,
      duration: durationMs,
      seed,
      title: t(lang, titleKey),
      subtitle: t(lang, subKey)
    };

    if (this.pipWrap) {
      this.pipWrap.classList.remove('hidden', 'pip-fiber', 'pip-jammed');
      if (mode === 'fpv_fiber') this.pipWrap.classList.add('pip-fiber');
      if (this._pipState.jammed) this.pipWrap.classList.add('pip-jammed');
    }
    if (this.pipTitleEl) this.pipTitleEl.textContent = this._pipState.title;
    if (this.pipSubEl) this.pipSubEl.textContent = this._pipState.subtitle;

    // Synchronize rising FPV dive motor whine / EW static crackle / analog cut on camBus
    if (mode === 'fpv_radio' || mode === 'fpv_fiber' || mode === 'bomber_flir') {
      soundEngine.playFpvDive({
        isFiber: mode === 'fpv_fiber',
        inEwZone: this._pipState.inEwZone,
        jammed: this._pipState.jammed,
        durationSec: durationMs * 0.00086
      });
    }
  }

  hidePipCam() {
    if (this._pipState || this.renderer3d?.isFpvCamActive?.()) {
      soundEngine.stopCamAudio();
      webglStrikeEngine.sleep();
    }
    this._pipState = null;
    this.renderer3d?.stopInWorldFpvStrike?.();
    if (this.pipWrap) {
      this.pipWrap.classList.add('hidden');
    }
    if (typeof document !== 'undefined') {
      document.getElementById('fpv3d-controls')?.classList.add('hidden');
      document.getElementById('btn-skip-fpv3d')?.classList.add('hidden');
      document.getElementById('game-screen')?.classList.remove('fpv3d-active');
    }
  }

  /**
   * Full frame render of battlefield, overlays, units, VFX, weather, camera matrix (OPTIC / FLIR), OSD & PiP.
   * @param {object} state
   * @param {object} [uiState={}]
   */
  render(state, uiState = {}) {
    if (!this.ctx || !state || !state.grid) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dtMs = this._lastFrameMs ? Math.min(64, nowMs - this._lastFrameMs) : 16;
    this._lastFrameMs = nowMs;
    const timeSec = nowMs * 0.001;
    if (this._ewGlitchMs > 0) this._ewGlitchMs = Math.max(0, this._ewGlitchMs - dtMs);
    if (this._aimLineSuppressMs > 0) {
      this._aimLineSuppressMs = Math.max(0, this._aimLineSuppressMs - dtMs);
      if (this.renderer3d) this.renderer3d._aimLineSuppressMs = this._aimLineSuppressMs;
    }
    if (this._unitRecoils.length > 0) {
      let rw = 0;
      for (let i = 0; i < this._unitRecoils.length; i++) {
        const r = this._unitRecoils[i];
        r.elapsed += dtMs;
        if (r.elapsed < r.duration) this._unitRecoils[rw++] = r;
      }
      this._unitRecoils.length = rw;
    }
    if (this._pendingAudioCues.length > 0) {
      let aw = 0;
      for (let i = 0; i < this._pendingAudioCues.length; i++) {
        const cue = this._pendingAudioCues[i];
        cue.remainingMs -= dtMs;
        if (cue.remainingMs <= 0) {
          try { cue.fn(); } catch {}
        } else {
          this._pendingAudioCues[aw++] = cue;
        }
      }
      this._pendingAudioCues.length = aw;
    }

    const cameraMode = uiState.cameraMode || 'optic';
    this._lastCameraMode = cameraMode;
    this._lastUiState = uiState;
    const isFlir = cameraMode === 'flir' || cameraMode === 'flir_green';
    const is3d = uiState.graphicsMode === '3d' && Boolean(this.renderer3d?.available);
    const isHd = uiState.graphicsMode === 'hd25d' || (uiState.graphicsMode === '3d' && !is3d);
    this._is3dActive = is3d;
    const domFlags = this._lastRenderDomFlags;
    if (domFlags.is3d !== is3d) {
      domFlags.is3d = is3d;
      if (this.canvas3d) this.canvas3d.classList.toggle('hidden', !is3d);
      if (this.cam3dBar) this.cam3dBar.classList.add('hidden');
      if (this._domCutCornerBtn) this._domCutCornerBtn.classList.toggle('hidden', !is3d);
    }
    if (isHd) {
      hdAtlas.ensureReady(isFlir ? 'flir' : (state.weather || 'clear'));
    }
    const frameStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const ctx = this.ctx;
    const W = this.viewW;
    const H = this.viewH;

    if (is3d) {
      try {
        this.renderer3d.syncActiveToastCutaways?.(state, this.floatingTexts);
        this.renderer3d.render(state, uiState, dtMs, timeSec);
      } catch (err3d) {
        if (nowMs - (this._last3dErrWarnMs || 0) > 2000) {
          this._last3dErrWarnMs = nowMs;
          console.warn('[Renderer] WebGL frame exception recovered safely:', err3d);
        }
      }
      const fpv3d = this.renderer3d.getFpvCamState?.() || null;
      const isDemoNow = Boolean(uiState?.isDemoMode || uiState?.cinemaDemoActive || fpv3d?.isDemo);
      const showFpvInteractiveCtrl = Boolean(fpv3d && !isDemoNow && fpv3d.phase !== 'no_signal' && fpv3d.phase !== 'bda_recon');
      const flyActive = Boolean(this.renderer3d.isPreBattleFlyoverActive?.());
      const flyStaged = Boolean(flyActive && this.renderer3d.flyover?.isStaged?.());
      const hideMapCorner = Boolean(fpv3d || flyActive || isDemoNow);
      const fpvActive = Boolean(fpv3d);
      if (domFlags.showFpvCtrl !== showFpvInteractiveCtrl) {
        domFlags.showFpvCtrl = showFpvInteractiveCtrl;
        if (this._domFpvCtrl) this._domFpvCtrl.classList.toggle('hidden', !showFpvInteractiveCtrl);
        if (this._domSkipFpvBtn) this._domSkipFpvBtn.classList.toggle('hidden', !showFpvInteractiveCtrl);
      }
      if (domFlags.flyStaged !== flyStaged) {
        domFlags.flyStaged = flyStaged;
        if (this._domSkipFlyBtn) this._domSkipFlyBtn.classList.toggle('hidden', !flyStaged);
      }
      if (domFlags.hideMapCorner !== hideMapCorner) {
        domFlags.hideMapCorner = hideMapCorner;
        if (this._domMapCorner) this._domMapCorner.classList.toggle('hidden', hideMapCorner);
      }
      if (domFlags.fpvActive !== fpvActive) {
        domFlags.fpvActive = fpvActive;
        if (this._domGameScreen) this._domGameScreen.classList.toggle('fpv3d-active', fpvActive);
      }
      let skippedStationary2dHud = false;
      let ewCachedVal = null;
      if (!fpv3d && !flyStaged && !flyActive && (state.weather || 'clear') === 'clear') {
        const ewCheck = this._computeEwInterference(state);
        ewCachedVal = ewCheck;
        const showDbgCheck = this._isDebugOverlayEnabled();
        let hasLive2dTransient = Boolean(
          ewCheck > 0 ||
          showDbgCheck ||
          this._tacticalAlert ||
          uiState?.cinemaDemoActive ||
          uiState?.isPanorama ||
          (this.floatingTexts && this.floatingTexts.length > 0) ||
          (this.animations && this.animations.length > 0) ||
          (this.contactReveals && this.contactReveals.length > 0) ||
          (this.supplyArcs && this.supplyArcs.length > 0) ||
          (this.renderer3d?._unitMarches && this.renderer3d._unitMarches.size > 0) ||
          (this.renderer3d?._satRevealWave) ||
          (state.hoverTile && this.renderer3d?._isMapPointerHoverActive?.(state, uiState))
        );
        if (!hasLive2dTransient && Array.isArray(this._calloutPool)) {
          for (let ci = 0; ci < this._calloutPool.length; ci++) {
            if (this._calloutPool[ci]?.active) { hasLive2dTransient = true; break; }
          }
        }
        if (!hasLive2dTransient && Array.isArray(this._hitMarkers)) {
          for (let hi = 0; hi < this._hitMarkers.length; hi++) {
            if (this._hitMarkers[hi]?.active) { hasLive2dTransient = true; break; }
          }
        }
        const isSqNow2d = Boolean(this.renderer3d?.isSquadCamActive?.() || uiState?.squadCamActive);
        if (!hasLive2dTransient && isSqNow2d && (this.renderer3d?.getActiveAmbushFacadeAnchorCount?.() || 0) > 0) {
          hasLive2dTransient = true;
        }
        const vp = this.renderer3d?.camera?.vpMat;
        if (!hasLive2dTransient && vp) {
          let h2d = 2166136261;
          for (let mi = 0; mi < 16; mi++) {
            h2d = Math.imul(h2d ^ Math.round(vp[mi] * 4000), 16777619);
          }
          h2d = Math.imul(h2d ^ ((W << 12) | H), 16777619);
          h2d = Math.imul(h2d ^ ((state.turn || 0) * 131 + (state.selectedUnitId ?? -1) * 17 + (isSqNow2d ? 97 : 0)), 16777619);
          h2d = Math.imul(h2d ^ ((uiState?.globalCutawayActive ? 53 : 0) + (state.lang === 'en' ? 29 : 0) + (state.activeTeam === 'player' ? 11 : 0)), 16777619);
          const actStr = state.activeActionMode || 'normal';
          h2d = Math.imul(h2d ^ (actStr.charCodeAt(0) + actStr.length * 37), 16777619);
          const wpnStr = uiState?.assaultWeaponMode || 'mg';
          h2d = Math.imul(h2d ^ (wpnStr.charCodeAt(0) * 71), 16777619);
          const uArr = state.units || [];
          for (let ui = 0; ui < uArr.length; ui++) {
            const uu = uArr[ui];
            if (!uu || !uu.alive || uu.embarkedInId != null) continue;
            const visOv = uiState?.visualHpOverrides?.get?.(uu.uid);
            const effHp = visOv ? Math.round(visOv.hp || 0) : Math.round(uu.hp || 0);
            const uPack = ((uu.uid & 255) << 20) | ((uu.x & 63) << 14) | ((uu.y & 63) << 8) | ((effHp & 127) << 1) | ((uu.ap || 0) > 0 ? 1 : 0);
            h2d = Math.imul(h2d ^ uPack, 16777619);
            const uFlags = (uu.spotted ? 1 : 0) | (uu.entrenched ? 2 : 0) | (uu.suppressed ? 4 : 0) | (uu.defending ? 8 : 0);
            h2d = Math.imul(h2d ^ uFlags, 16777619);
          }
          h2d = h2d >>> 0;
          if (this._last2dHudStaticHashValid && this._last2dHudStaticHash === h2d) {
            skippedStationary2dHud = true;
            this._2dHudDirtySkipCount = (this._2dHudDirtySkipCount || 0) + 1;
          } else {
            this._last2dHudStaticHash = h2d;
            this._last2dHudStaticHashValid = true;
          }
        } else {
          this._last2dHudStaticHashValid = false;
        }
      } else {
        this._last2dHudStaticHashValid = false;
      }
      if (!skippedStationary2dHud) {
        if (this.weatherParticles.length > 0 && (state.weather || 'clear') === 'clear') {
          this.weatherParticles.length = 0;
        }
        ctx.save();
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);
        if (fpv3d) {
          this._renderInWorldFpvHud(ctx, W, H, fpv3d, timeSec);
        } else if (flyStaged) {
          this._updateAndRenderWeather(ctx, state.weather || 'clear', W, H, dtMs, timeSec, true, false);
          this.renderer3d.flyover?.renderHudOverlay(ctx, W, H, state, this.renderer3d.camera, timeSec);
        } else {
          this._render3dProjectedHud(ctx, state, uiState, dtMs, timeSec);
          this._updateAndRenderWeather(ctx, state.weather || 'clear', W, H, dtMs, timeSec, true, isFlir);
          const ewIntensity = ewCachedVal ?? this._computeEwInterference(state);
          if (ewIntensity > 0) {
            this._renderEwInterference(ctx, W, H, timeSec, ewIntensity, state.lang || 'ru');
          }
          const showDebugOsd = this._isDebugOverlayEnabled();
          if (!isDemoNow && showDebugOsd) {
            this._renderUavOsd(ctx, state, W, H, timeSec, isFlir, ewIntensity, true);
          } else {
            this._lastUavTelemetryRect = null;
            this._lastBottomLeftStamp = '';
            if (this._lastTelemetrySnapshot) this._lastTelemetrySnapshot.uavTelemetryRect = null;
          }
          this._renderTacticalAlert(ctx, W, H, dtMs, timeSec);
          if (flyActive) {
            // Smooth reveal fade-in curtain after troops are on their real combat tiles!
            this.renderer3d.flyover?.renderHudOverlay(ctx, W, H, state, this.renderer3d.camera, timeSec);
          }
        }
        ctx.restore();
      }
    } else {
      if (typeof document !== 'undefined') {
        document.getElementById('btn-skip-flyover')?.classList.add('hidden');
      }
      // Smooth camera director glide (220-280ms ease-out cubic) or standard lerp
      if (this._camGlide) {
        this._camGlide.elapsed += dtMs;
        const tG = clamp(this._camGlide.elapsed / this._camGlide.duration, 0, 1);
        const ease = 1 - Math.pow(1 - tG, 3);
        this.camX = this._camGlide.startX + (this._camGlide.targetX - this._camGlide.startX) * ease;
        this.camY = this._camGlide.startY + (this._camGlide.targetY - this._camGlide.startY) * ease;
        if (tG >= 1) {
          this.camX = this._camGlide.targetX;
          this.camY = this._camGlide.targetY;
          this._camGlide = null;
        }
      } else {
        this.camX += (this.camTargetX - this.camX) * 0.16;
        this.camY += (this.camTargetY - this.camY) * 0.16;
      }

      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

      // 1. Biome-matched grounded landscape background (eliminates black space void!)
      this._drawBackdrop(ctx, state, W, H, isFlir);

      // World camera transform
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-this.camX, -this.camY);

      // 2. Seamless full-viewport surrounding borderland terrain + AO sector tiles
      this._renderBorderlandApron(ctx, state, timeSec, isFlir, isHd);
      this._renderTerrainPass(ctx, state, timeSec, isHd, isFlir);

      if (isFlir && !isHd) {
        this._applyFastFlirGrade(ctx, W, H);
      }
      if (isFlir) {
        this._renderFlirCraterContours(ctx, state);
      }

      this._renderSectorBoundary(ctx, state, isFlir);

      // 3. Tactical ground overlays
      this._renderHighlights(ctx, state, uiState, timeSec);
      this._renderThreatOverlay(ctx, state, uiState);
      this._renderSupplyLines(ctx, state, uiState, timeSec);
      this._renderEwDomes(ctx, state, uiState, timeSec);
      this._renderReconSectors(ctx, state, timeSec);
      this._renderHoverPath(ctx, state, uiState);

      // 4. Depth-sorted elevated structures, supply hubs, wrecks, and crisp alive units
      this._renderObjectsAndUnits(ctx, state, uiState, nowMs, isHd, isFlir);
      if (isHd) {
        this._renderHdAmbientVfx(ctx, state, timeSec, isFlir);
        this._renderHdNightAccents(ctx, state, timeSec, isFlir);
      }

      // 5. Fog of war shroud, clickable Intel Contacts & SIGINT/RER bearings
      this._renderFogOfWar(ctx, state, isFlir);
      this._renderIntelContacts(ctx, state, uiState, timeSec);
      this._renderRerBearings(ctx, state, timeSec);

      // 6. Relationship arrows, Priority target reticle & Guided Tactical Assistant
      this._renderRelationships(ctx, state, uiState);
      this._renderPriorityTarget(ctx, state, uiState, timeSec);
      this._renderGuideOverlay(ctx, state, uiState, timeSec);

      // 7. Combat animations, explosions, contact reveals, floating combat text & TOPMOST hover tooltips
      this._updateAndRenderAnimations(ctx, state, dtMs, timeSec, isFlir, isHd);
      this._updateAndRenderParticles(ctx, dtMs, isFlir, isHd);
      this._updateAndRenderContactReveals2D(ctx, state, dtMs);
      this._updateAndRenderFloatingTexts(ctx, state, dtMs);
      this._renderTopmostTooltips(ctx, state, uiState);

      ctx.restore(); // End world camera transform

      // 8. Screen-space ambient weather particles + urban ash & low battle haze
      this._updateAndRenderWeather(ctx, state.weather || 'clear', W, H, dtMs, timeSec, isHd, isFlir);
      if (isHd) {
        this._renderUrbanAshAndHaze(ctx, state, W, H, timeSec, isFlir);
      }

      // 9. Documentary Camera Matrix post-grade + UAV OSD
      const ewIntensity = this._computeEwInterference(state);
      this._renderCameraPostProcess(ctx, state, W, H, timeSec, isFlir);
      if (ewIntensity > 0) {
        this._renderEwInterference(ctx, W, H, timeSec, ewIntensity, state.lang || 'ru');
      }
      if (this._isDebugOverlayEnabled()) {
        this._renderUavOsd(ctx, state, W, H, timeSec, isFlir, ewIntensity, isHd);
      } else {
        this._lastUavTelemetryRect = null;
        this._lastBottomLeftStamp = '';
      }
      this._renderTacticalAlert(ctx, W, H, dtMs, timeSec);

      ctx.restore();
    }

    // 10. (RC3.6: Minimap removed from release HUD)

    // 11. Procedural PiP Action / FPV Cam & 2.5D Armor Destruction Cutaway (3-state strikeCamMode: full | pip | off)
    const strikeCamMode = uiState.strikeCamMode || (uiState.pipEnabled === false ? 'off' : 'full');
    if (strikeCamMode === 'off') {
      if (this._pipState) this.hidePipCam();
      if (this._pendingCutaways.length) this._pendingCutaways = [];
    } else if (this._pipState) {
      this._updateAndRenderPip(dtMs, timeSec);
    }

    const allowCutawayNow = Boolean(
      uiState?.impactCutawayEnabled === true &&
      !uiState?.autoBattleActive &&
      !uiState?.isSpectatorAutoBattle &&
      !uiState?.cinemaDemoActive
    );
    if (!allowCutawayNow) {
      if (this._pendingCutaways.length) this._pendingCutaways = [];
      if (impactCutaway.isActive()) impactCutaway.dismiss();
    } else if (this._pendingCutaways.length > 0) {
      const nextCut = [];
      for (const item of this._pendingCutaways) {
        item.delay -= dtMs;
        if (item.delay <= 0) {
          if (strikeCamMode === 'full') {
            impactCutaway.trigger(item.report, item.lang);
          }
        } else {
          nextCut.push(item);
        }
      }
      this._pendingCutaways = nextCut;
    }
    if (impactCutaway.isActive()) {
      impactCutaway.updateAndRender(dtMs, timeSec);
    }

    // Lightweight rolling frame-time telemetry (strict < 8-10ms budget verification)
    if (typeof performance !== 'undefined' && typeof window !== 'undefined') {
      const gfxTag = is3d ? '3d' : isHd ? 'hd25d' : 'schematic';
      const modeKey = `${gfxTag}/${cameraMode}`;
      if (this._perfModeKey !== modeKey) {
        this._perfModeKey = modeKey;
        this._perfCount = 0;
        this._perfIdx = 0;
      }
      const elapsed = performance.now() - frameStartMs;
      this._perfSamples[this._perfIdx] = elapsed;
      this._perfIdx = (this._perfIdx + 1) % this._perfSamples.length;
      if (this._perfCount < this._perfSamples.length) this._perfCount++;
      let sum = 0;
      let max = 0;
      for (let i = 0; i < this._perfCount; i++) {
        const v = this._perfSamples[i];
        sum += v;
        if (v > max) max = v;
      }
      window.__gzPerf = {
        lastMs: Number(elapsed.toFixed(2)),
        avgMs: Number((sum / Math.max(1, this._perfCount)).toFixed(2)),
        maxMs: Number(max.toFixed(2)),
        samples: this._perfCount,
        graphicsMode: gfxTag,
        cameraMode
      };
      // Periodically reflect perf + leak diagnostics into #btn-gfx-mode data-* (zero layout cost)
      if ((this._perfCount === 1 || (this._perfIdx % 10) === 0) && typeof document !== 'undefined') {
        const gfxEl = document.getElementById('btn-gfx-mode');
        if (gfxEl) {
          gfxEl.dataset.perf = `${window.__gzPerf.avgMs.toFixed(2)}ms avg / ${window.__gzPerf.maxMs.toFixed(2)}ms max (${modeKey})`;
          const vboN = this.renderer3d ? this.renderer3d.getBufferCount() : 0;
          const err3d = this.renderer3d?.lastError ? ` err3d=${this.renderer3d.lastError.slice(0, 60)}` : '';
          gfxEl.dataset.diag = `audio=${soundEngine.getActiveNodeCount()} anim=${this.animations.length} dmg=${damageTracker._records.size} ruts=${this._trackMarks.size} vbo=${vboN}${err3d}`;
        }
      }
    }
  }

  /**
   * Projected crisp 2D tactical overlays over the live 3D WebGL scene:
   * Unit HP/AP/faction bars, numbered Step 1/2 beacons & floating combat texts!
   */
  /**
   * Stage 3: Fullscreen Transparent In-World 3D FPV Strike HUD & Slow-Motion Payoff Letterbox.
   * Zero banned 2D APIs (no ctx.filter / shadowBlur / getImageData).
   */
  _renderInWorldFpvHud(ctx, W, H, fpv, timeSec) {
    const lang = fpv.lang || 'ru';

    // Stage 2.21b Node 1.2: Clean dark-tactical impact freeze (ZERO grey TV-static snow / NO VIDEO SIGNAL!)
    if (fpv.phase === 'no_signal') {
      ctx.fillStyle = 'rgba(8, 12, 18, 0.78)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(10, 15, 22, 0.92)';
      ctx.fillRect(W * 0.5 - 92, H * 0.5 - 16, 184, 32);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(W * 0.5 - 92, H * 0.5 - 16, 184, 32);
      ctx.font = 'bold 12px Consolas, monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lang === 'en' ? 'TARGET HIT' : 'ЦЕЛЬ ПОРАЖЕНА', W * 0.5, H * 0.5);
      return;
    }
    if (false && fpv.phase === 'no_signal') {
      ctx.fillStyle = 'rgba(12, 14, 18, 0.90)';
      ctx.fillRect(0, 0, W, H);
      // Lazily build 3 tiny 192x108 fine per-pixel analog snow tiles (0 WebGL VRAM, <0.15ms blit)
      if (!this._fpvGrainTiles && typeof document !== 'undefined') {
        this._fpvGrainTiles = [];
        const GW = 192;
        const GH = 108;
        for (let tIdx = 0; tIdx < 3; tIdx++) {
          const gc = document.createElement('canvas');
          gc.width = GW;
          gc.height = GH;
          const gctx = gc.getContext('2d');
          if (!gctx) continue;
          const img = gctx.createImageData(GW, GH);
          const data = img.data;
          let s = ((tIdx + 1) * 2654435761) >>> 0;
          const next = () => {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            return s / 4294967296;
          };
          for (let i = 0; i < data.length; i += 4) {
            const r = next();
            const r2 = next();
            const lum = Math.floor((r * 0.65 + r2 * 0.35) * 230 + 12);
            data[i] = lum;
            data[i + 1] = lum;
            data[i + 2] = Math.min(255, lum + 5);
            data[i + 3] = Math.floor(90 + Math.abs(r - 0.5) * 320);
          }
          gctx.putImageData(img, 0, 0);
          this._fpvGrainTiles.push(gc);
        }
      }
      let sRnd = (Math.floor(timeSec * 9973) + 1337) >>> 0;
      const rnd = () => {
        sRnd = (Math.imul(sRnd, 1664525) + 1013904223) >>> 0;
        return sRnd / 4294967296;
      };
      if (this._fpvGrainTiles && this._fpvGrainTiles.length > 0) {
        const tile = this._fpvGrainTiles[Math.floor(rnd() * this._fpvGrainTiles.length)];
        const flipX = rnd() > 0.5 ? -1 : 1;
        const flipY = rnd() > 0.5 ? -1 : 1;
        const jx = (rnd() - 0.5) * 22;
        const jy = (rnd() - 0.5) * 12;
        ctx.save();
        ctx.globalAlpha = 0.72;
        ctx.imageSmoothingEnabled = true;
        ctx.translate(W * 0.5 + jx, H * 0.5 + jy);
        ctx.scale(flipX, flipY);
        ctx.drawImage(tile, -W * 0.54, -H * 0.54, W * 1.08, H * 1.08);
        ctx.restore();
      }
      // Subtle 1px horizontal CRT scanlines
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      for (let sy = 0; sy < H; sy += 3) {
        ctx.fillRect(0, sy, W, 1);
      }
      // Thin horizontal scanline jitter tears (0.8..1.4px fine analog sync streaks)
      for (let ti = 0; ti < 48; ti++) {
        const ty = Math.floor(rnd() * H) + 0.5;
        const tw = W * (0.08 + rnd() * 0.42);
        const tx = rnd() * (W - tw);
        const bright = rnd() > 0.44;
        const lum = bright ? Math.floor(205 + rnd() * 48) : Math.floor(12 + rnd() * 28);
        const alpha = (0.18 + rnd() * 0.34).toFixed(3);
        ctx.fillStyle = `rgba(${lum}, ${lum}, ${lum}, ${alpha})`;
        ctx.fillRect(tx, ty, tw, 0.8 + rnd() * 0.7);
      }
      // Soft rolling V-sync hum gradient
      for (let bi = 0; bi < 2; bi++) {
        const by = rnd() * H;
        const bh = Math.max(14, H * (0.05 + rnd() * 0.08));
        const grad = ctx.createLinearGradient(0, by, 0, by + bh);
        grad.addColorStop(0, 'rgba(210, 218, 226, 0)');
        grad.addColorStop(0.5, 'rgba(210, 218, 226, 0.14)');
        grad.addColorStop(1, 'rgba(210, 218, 226, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, by, W, bh);
      }
      const boxW = 360;
      const boxH = 54;
      ctx.fillStyle = 'rgba(6, 9, 14, 0.86)';
      ctx.fillRect(W * 0.5 - boxW * 0.5, H * 0.5 - boxH * 0.5, boxW, boxH);
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(W * 0.5 - boxW * 0.5, H * 0.5 - boxH * 0.5, boxW, boxH);
      ctx.font = 'bold 20px Consolas, monospace';
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('NO VIDEO SIGNAL', W * 0.5, H * 0.5 - 6);
      ctx.font = 'bold 11px Consolas, monospace';
      ctx.fillStyle = '#fca5a5';
      ctx.fillText('5.8G CARRIER LOST · VTX 0 mW', W * 0.5, H * 0.5 + 15);
      return;
    }

    // Phase B2: Overhead "Recon Drone" Objective-Control BDA Camera HUD!
    if (fpv.phase === 'bda_recon') {
      const pad = 28;
      const cLen = 32;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pad, pad + cLen); ctx.lineTo(pad, pad); ctx.lineTo(pad + cLen, pad);
      ctx.moveTo(W - pad - cLen, pad); ctx.lineTo(W - pad, pad); ctx.lineTo(W - pad, pad + cLen);
      ctx.moveTo(pad, H - pad - cLen); ctx.lineTo(pad, H - pad); ctx.lineTo(pad + cLen, H - pad);
      ctx.moveTo(W - pad - cLen, H - pad); ctx.lineTo(W - pad, H - pad); ctx.lineTo(W - pad, H - pad - cLen);
      ctx.stroke();

      // Central EO stabilizing reticle locked on the cooking-off tank
      const cx = W * 0.5;
      const cy = H * 0.52;
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(cx - 56, cy - 42, 112, 84);
      ctx.beginPath();
      ctx.moveTo(cx - 76, cy); ctx.lineTo(cx - 38, cy);
      ctx.moveTo(cx + 38, cy); ctx.lineTo(cx + 76, cy);
      ctx.moveTo(cx, cy - 58); ctx.lineTo(cx, cy - 28);
      ctx.moveTo(cx, cy + 28); ctx.lineTo(cx, cy + 58);
      ctx.stroke();

      const hdr = lang === 'en'
        ? 'RECON UAV · OBJECTIVE BDA · EO 4.0X'
        : 'ОБЪЕКТИВНЫЙ КОНТРОЛЬ · РАЗВЕДДРОН EO 4.0X';
      ctx.font = 'bold 13px Consolas, monospace';
      const hw = ctx.measureText(hdr).width + 28;
      ctx.fillStyle = 'rgba(7, 13, 22, 0.86)';
      ctx.fillRect(W * 0.5 - hw * 0.5, 22, hw, 28);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(W * 0.5 - hw * 0.5, 22, hw, 28);
      ctx.fillStyle = '#7dd3fc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(hdr, W * 0.5, 36);

      const vehBdaTypes = new Set(['tnk', 'apc', 'ifv', 'mrl', 'mlrs', 'supply_truck', 'ew']);
      const isKilledBda = Boolean(fpv.killed);
      const isVehBda = vehBdaTypes.has(fpv.targetType);
      const bdaStatus = isKilledBda
        ? t(lang, isVehBda ? 'fpv3d.bda_veh_killed' : 'fpv3d.bda_inf_killed')
        : t(lang, fpv.targetSuppressed ? 'fpv3d.bda_hit_suppressed' : 'fpv3d.bda_hit_damaged', {
            dmg: Math.max(1, Math.round(fpv.damageDealt || 1))
          });
      this._lastFpvBdaText = bdaStatus;
      const sw = Math.min(W - 32, ctx.measureText(bdaStatus).width + 24);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillRect(cx - sw * 0.5, cy + 54, sw, 24);
      ctx.strokeStyle = isKilledBda ? '#fbbf24' : '#38bdf8';
      ctx.strokeRect(cx - sw * 0.5, cy + 54, sw, 24);
      ctx.fillStyle = isKilledBda ? '#fde047' : '#e0f2fe';
      ctx.fillText(bdaStatus, cx, cy + 66, sw - 12);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`ALT ${fpv.altM} m · LOITER`, pad + 12, H - pad - 14);
      return;
    }

    const isPayoff = fpv.phase === 'payoff' || fpv.phase === 'return';
    const accent = fpv.jammed ? '#ef4444' : '#fbbf24';

    // Impact optical flash
    if (fpv.flashAlpha > 0.01) {
      ctx.fillStyle = `rgba(255, 245, 215, ${clamp(fpv.flashAlpha, 0, 0.85).toFixed(2)})`;
      ctx.fillRect(0, 0, W, H);
    }

    if (isPayoff) {
      const barH = 30;
      ctx.fillStyle = 'rgba(4, 7, 12, 0.88)';
      ctx.fillRect(0, 0, W, barH);
      ctx.fillRect(0, H - barH, W, barH);

      const badge = t(lang, fpv.jammed ? 'fpv3d.ew_jammed' : 'fpv3d.payoff_badge');
      ctx.font = 'bold 12px Consolas, monospace';
      ctx.fillStyle = fpv.jammed ? '#fca5a5' : '#fde047';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, 22, barH * 0.5);
      return;
    }

    // 1. Subtle FPV Goggle Vignette + Spinning Prop Blades at Upper Corners
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.28)';
    ctx.lineWidth = 1.5;
    const pad = 22;
    const corner = 26;
    ctx.beginPath();
    ctx.moveTo(pad, pad + corner); ctx.lineTo(pad, pad); ctx.lineTo(pad + corner, pad);
    ctx.moveTo(W - pad - corner, pad); ctx.lineTo(W - pad, pad); ctx.lineTo(W - pad, pad + corner);
    ctx.moveTo(pad, H - pad - corner); ctx.lineTo(pad, H - pad); ctx.lineTo(pad + corner, H - pad);
    ctx.moveTo(W - pad - corner, H - pad); ctx.lineTo(W - pad, H - pad); ctx.lineTo(W - pad, H - pad - corner);
    ctx.stroke();

    if (!fpv.isFlir) {
      const spin = Math.sin(timeSec * 85) * 6;
      ctx.fillStyle = 'rgba(12, 16, 22, 0.28)';
      ctx.beginPath();
      ctx.ellipse(68, 28, 72 + spin, 14, -0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(W - 68, 28, 72 - spin, 14, 0.18, 0, Math.PI * 2);
      ctx.fill();

      // Twin copper FPV contact whiskers at bottom center
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.72)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W * 0.5 - 12, H);
      ctx.quadraticCurveTo(W * 0.5 - 28, H - 34, W * 0.5 - 8, H - 46);
      ctx.moveTo(W * 0.5 + 12, H);
      ctx.quadraticCurveTo(W * 0.5 + 28, H - 34, W * 0.5 + 8, H - 46);
      ctx.stroke();
    }

    // 2. Artificial Horizon Roll Indicator + Live Steering Crosshair + Weak-Spot Lock Box!
    const rx = fpv.reticleX * W;
    const ry = fpv.reticleY * H;
    const roll = Number(fpv.rollRad) || 0;
    ctx.save();
    ctx.translate(rx, ry);
    ctx.rotate(-roll);
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-78, 0); ctx.lineTo(-36, 0);
    ctx.moveTo(36, 0); ctx.lineTo(78, 0);
    ctx.moveTo(-78, 0); ctx.lineTo(-78, 7);
    ctx.moveTo(78, 0); ctx.lineTo(78, 7);
    ctx.stroke();
    ctx.restore();

    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rx - 26, ry); ctx.lineTo(rx - 9, ry);
    ctx.moveTo(rx + 9, ry); ctx.lineTo(rx + 26, ry);
    ctx.moveTo(rx, ry - 20); ctx.lineTo(rx, ry - 8);
    ctx.moveTo(rx, ry + 8); ctx.lineTo(rx, ry + 20);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(rx, ry, fpv.slowMo ? 36 : 24, 0, Math.PI * 2);
    ctx.stroke();

    if (fpv.targetScreen && !fpv.jammed) {
      const tx = clamp(fpv.targetScreen.x, 120, W - 120);
      const ty = clamp(fpv.targetScreen.y, 90, H - 90);
      const box = fpv.slowMo ? 44 : 30;
      const pulse = 0.72 + 0.28 * Math.sin(timeSec * 12);
      ctx.save();
      ctx.globalAlpha = pulse;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(tx - box, ty - box * 0.75, box * 2, box * 1.5);
      const weakTxt = t(lang, fpv.weakSpotKey || 'fpv3d.weak_roof');
      ctx.font = 'bold 12px Consolas, monospace';
      const ww = ctx.measureText(weakTxt).width + 18;
      ctx.fillStyle = 'rgba(8, 14, 22, 0.88)';
      ctx.fillRect(tx - ww * 0.5, ty - box * 0.75 - 26, ww, 21);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(tx - ww * 0.5, ty - box * 0.75 - 26, ww, 21);
      ctx.fillStyle = '#fef08a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(weakTxt, tx, ty - box * 0.75 - 15.5);
      ctx.restore();
    }

    // 3. Top Center Impact Countdown & VTX 5.8G Link Banner
    const topLabel = fpv.jammed
      ? t(lang, 'fpv3d.ew_jammed')
      : fpv.isFlir
        ? `${t(lang, 'fpv3d.flir_drop')} · ${fpv.countdownSec}s`
        : `FPV 5.8G CH-4 · ${fpv.countdownSec}s`;
    ctx.font = 'bold 13px Consolas, monospace';
    const tw = ctx.measureText(topLabel).width + 26;
    ctx.fillStyle = 'rgba(7, 12, 20, 0.86)';
    ctx.fillRect(W * 0.5 - tw * 0.5, 22, tw, 28);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(W * 0.5 - tw * 0.5, 22, tw, 28);
    ctx.fillStyle = fpv.jammed ? '#fca5a5' : '#fef08a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(topLabel, W * 0.5, 36);

    // 4. Left & Right Betaflight 5.8G / Battery Voltage / Roll Telemetry Columns
    const rollDeg = Math.round((roll * 180) / Math.PI);
    const voltStr = fpv.voltageV || '15.6';
    const cellStr = (Number(voltStr) / 4).toFixed(2);
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.fillStyle = 'rgba(7, 12, 20, 0.76)';
    ctx.fillRect(28, H * 0.5 - 56, 142, 108);
    ctx.fillRect(W - 176, H * 0.5 - 48, 148, 90);
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText(`ALT  ${fpv.altM} m`, 38, H * 0.5 - 36);
    ctx.fillText(`SPD  ${fpv.speedKmh} km/h`, 38, H * 0.5 - 14);
    ctx.fillText(`DIST ${fpv.distM} m`, 38, H * 0.5 + 8);
    ctx.fillText(`ROLL ${rollDeg >= 0 ? '+' : ''}${rollDeg}°`, 38, H * 0.5 + 28);
    ctx.fillStyle = fpv.inEwZone && !fpv.isFiber ? '#fbbf24' : '#4ade80';
    ctx.fillText(fpv.inEwZone ? 'RSSI -78dB' : 'RSSI -58dB', 38, H * 0.5 + 44);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#fef08a';
    ctx.fillText(`VTX 5.8G 800mW`, W - 38, H * 0.5 - 26);
    ctx.fillStyle = Number(voltStr) < 15.1 ? '#fbbf24' : '#e2e8f0';
    ctx.fillText(`BAT ${voltStr}V`, W - 38, H * 0.5 - 4);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`${cellStr}V / CELL`, W - 38, H * 0.5 + 18);

    // 5. Bottom Friendly Autopilot + Mouse Steer Tip (strictly hidden in Demo!)
    if (!fpv.jammed && !fpv.isDemo) {
      const tip = t(lang, 'fpv3d.autopilot_hint');
      ctx.font = 'bold 11.5px Consolas, monospace';
      const tipW = ctx.measureText(tip).width + 24;
      ctx.fillStyle = 'rgba(7, 12, 20, 0.82)';
      ctx.fillRect(W * 0.5 - tipW * 0.5, H - 58, tipW, 24);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1;
      ctx.strokeRect(W * 0.5 - tipW * 0.5, H - 58, tipW, 24);
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tip, W * 0.5, H - 46);
    }
  }

  /**
   * Crisp Role-Silhouette Emblem beside unit HP bar (ZERO NATO square boxes/crosses/circles, ZERO emoji!).
   * Silhouettes: Tank, APC/BTR, Infantry Helmet, Assault Shield, Quadcopter, Mortar Tube, Supply Truck, EW Radar.
   */
  _draw3dLodRoleIcon(ctx, x, y, sz, typeId, isPlayer, isSel, alpha) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    const cx = x + sz * 0.5;
    const cy = y + sz * 0.5;
    const s = sz / 16;

    // Clean circular matte tactical emblem (replaces NATO square box!)
    ctx.beginPath();
    ctx.arc(cx, cy, sz * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = isSel ? 'rgba(18, 24, 32, 0.96)' : 'rgba(9, 15, 22, 0.90)';
    ctx.fill();
    ctx.strokeStyle = isSel ? '#E2E8F0' : (isPlayer ? 'rgba(56, 189, 248, 0.85)' : 'rgba(239, 68, 68, 0.88)');
    ctx.lineWidth = isSel ? 1.25 : 1.05;
    ctx.stroke();

    const fg = isPlayer ? '#e8f4ff' : '#fecaca';
    ctx.strokeStyle = fg;
    ctx.fillStyle = fg;
    ctx.lineWidth = Math.max(1.1, 1.3 * s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (typeId === 'tnk') {
      // Tank silhouette: tracked lower hull + low turret + long gun barrel
      ctx.beginPath();
      ctx.moveTo(cx - 5.2 * s, cy + 3.0 * s);
      ctx.lineTo(cx - 4.4 * s, cy + 0.4 * s);
      ctx.lineTo(cx + 4.4 * s, cy + 0.4 * s);
      ctx.lineTo(cx + 5.2 * s, cy + 3.0 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx - 2.6 * s, cy + 0.4 * s);
      ctx.lineTo(cx - 1.6 * s, cy - 2.3 * s);
      ctx.lineTo(cx + 2.0 * s, cy - 2.3 * s);
      ctx.lineTo(cx + 2.6 * s, cy + 0.4 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + 1.4 * s, cy - 1.3 * s);
      ctx.lineTo(cx + 6.0 * s, cy - 1.8 * s);
      ctx.stroke();
    } else if (typeId === 'apc' || typeId === 'ifv' || typeId === 'tec') {
      // BTR / APC silhouette: sloped armored body + 3 wheels + autocannon
      ctx.beginPath();
      ctx.moveTo(cx - 5.0 * s, cy + 1.4 * s);
      ctx.lineTo(cx - 3.8 * s, cy - 1.6 * s);
      ctx.lineTo(cx + 2.6 * s, cy - 1.6 * s);
      ctx.lineTo(cx + 5.0 * s, cy + 1.4 * s);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx + 0.6 * s, cy - 1.8 * s);
      ctx.lineTo(cx + 5.4 * s, cy - 3.2 * s);
      ctx.stroke();
      for (const ox of [-3.1, 0, 3.1]) {
        ctx.beginPath();
        ctx.arc(cx + ox * s, cy + 3.1 * s, 1.2 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (typeId === 'ass') {
      // Stormtrooper ballistic shield silhouette with dark viewport visor slit
      ctx.beginPath();
      ctx.moveTo(cx - 3.8 * s, cy - 4.4 * s);
      ctx.lineTo(cx + 3.8 * s, cy - 4.4 * s);
      ctx.lineTo(cx + 3.8 * s, cy + 1.0 * s);
      ctx.lineTo(cx, cy + 5.0 * s);
      ctx.lineTo(cx - 3.8 * s, cy + 1.0 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0b131f';
      ctx.fillRect(cx - 2.3 * s, cy - 2.6 * s, 4.6 * s, 1.4 * s);
    } else if (typeId === 'supply_truck') {
      // Military logistics truck silhouette (cargo canopy + front cab + 2 wheels)
      ctx.fillRect(cx - 5.2 * s, cy - 2.8 * s, 6.4 * s, 4.4 * s);
      ctx.beginPath();
      ctx.moveTo(cx + 1.6 * s, cy - 1.8 * s);
      ctx.lineTo(cx + 3.8 * s, cy - 1.8 * s);
      ctx.lineTo(cx + 5.0 * s, cy + 0.2 * s);
      ctx.lineTo(cx + 5.0 * s, cy + 1.6 * s);
      ctx.lineTo(cx + 1.6 * s, cy + 1.6 * s);
      ctx.closePath();
      ctx.fill();
      for (const ox of [-3.0, 3.0]) {
        ctx.beginPath();
        ctx.arc(cx + ox * s, cy + 3.0 * s, 1.35 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (
      typeId === 'rec' || typeId === 'uav' || typeId === 'fpv' ||
      typeId === 'fpv_fiber' || typeId === 'bmb' || typeId === 'aid' || typeId === 'hel'
    ) {
      // Quadcopter silhouette: central fuselage + 4 diagonal arms + 4 spinning rotor discs
      ctx.lineWidth = Math.max(1.0, 1.15 * s);
      ctx.beginPath();
      ctx.moveTo(cx - 3.6 * s, cy - 3.4 * s);
      ctx.lineTo(cx + 3.6 * s, cy + 3.4 * s);
      ctx.moveTo(cx + 3.6 * s, cy - 3.4 * s);
      ctx.lineTo(cx - 3.6 * s, cy + 3.4 * s);
      ctx.stroke();
      ctx.fillRect(cx - 1.6 * s, cy - 2.0 * s, 3.2 * s, 4.0 * s);
      for (const [rx, ry] of [[-3.9, -3.5], [3.9, -3.5], [-3.9, 3.5], [3.9, 3.5]]) {
        ctx.beginPath();
        ctx.arc(cx + rx * s, cy + ry * s, 1.55 * s, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (typeId === 'mrl' || typeId === 'mor' || typeId === 'atg' || typeId === 'art' || typeId === 'bal') {
      // Mortar tube silhouette on baseplate & bipod legs (replaces NATO artillery circle!)
      ctx.beginPath();
      ctx.moveTo(cx - 4.6 * s, cy + 4.0 * s);
      ctx.lineTo(cx + 4.4 * s, cy + 4.0 * s);
      ctx.stroke();
      ctx.lineWidth = Math.max(1.8, 2.2 * s);
      ctx.beginPath();
      ctx.moveTo(cx - 2.6 * s, cy + 3.6 * s);
      ctx.lineTo(cx + 3.4 * s, cy - 3.8 * s);
      ctx.stroke();
      ctx.lineWidth = Math.max(1.0, 1.2 * s);
      ctx.beginPath();
      ctx.moveTo(cx + 0.4 * s, cy + 0.0 * s);
      ctx.lineTo(cx + 3.2 * s, cy + 3.8 * s);
      ctx.stroke();
    } else if (typeId === 'ew' || typeId === 'rer_station' || typeId === 'sam') {
      // EW / SIGINT parabolic radar dish on mast + signal wave arcs
      ctx.beginPath();
      ctx.moveTo(cx - 3.2 * s, cy + 4.2 * s);
      ctx.lineTo(cx - 1.0 * s, cy + 0.6 * s);
      ctx.lineTo(cx + 1.2 * s, cy + 4.2 * s);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx - 1.0 * s, cy - 0.6 * s, 2.8 * s, Math.PI * 0.65, Math.PI * 1.45);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 0.2 * s, cy - 1.0 * s, 3.2 * s, -Math.PI * 0.42, Math.PI * 0.18);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + 0.2 * s, cy - 1.0 * s, 5.2 * s, -Math.PI * 0.42, Math.PI * 0.18);
      ctx.stroke();
    } else if (typeId === 'hq_bunker') {
      // Command bunker flag silhouette
      ctx.beginPath();
      ctx.moveTo(cx - 2.8 * s, cy + 4.6 * s);
      ctx.lineTo(cx - 2.8 * s, cy - 4.4 * s);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 2.4 * s, cy - 4.2 * s);
      ctx.lineTo(cx + 4.4 * s, cy - 2.0 * s);
      ctx.lineTo(cx - 2.4 * s, cy + 0.4 * s);
      ctx.closePath();
      ctx.fill();
    } else {
      // Infantry combat helmet silhouette (dome + visor + neck guard — zero NATO cross!)
      ctx.beginPath();
      ctx.arc(cx - 0.3 * s, cy + 0.8 * s, 4.3 * s, Math.PI * 1.04, -0.05);
      ctx.lineTo(cx + 5.2 * s, cy + 1.6 * s);
      ctx.lineTo(cx + 4.4 * s, cy + 2.8 * s);
      ctx.lineTo(cx - 4.8 * s, cy + 2.8 * s);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  _render3dProjectedHud(ctx, state, uiState, dtMs, timeSec) {
    if (!this.renderer3d) return;
    const fog = state.fog?.player;
    const lang = state.lang || 'ru';
    const sel = getSelectedUnit(state);
    const units = state.units || [];

    const camDist = this.renderer3d.camera?.distance ?? 18;
    // WARNO Zoom-Adaptive Tactical LOD Class Icons:
    // Full crisp vector icon beside HP bar at high staff zoom (>= 21.5), smoothly shrinking & fading out
    // as player zooms down close to detailed 3D models (<= 14.5)!
    const lodIconFactor = clamp((camDist - 14.5) / 7.5, 0, 1);

    // 1. High-Contrast Tactical Markers, HP Bars, Class Tags & Status Chips above every visible 3D unit
    const revealAll = Boolean(uiState.spectatorRevealAll || uiState.cinemaDemoActive);
    const overlayPlates = this._overlayPlates;
    overlayPlates.length = 0;
    const pushTextPlate = (spec) => {
      overlayPlates.push({
        id: spec.id || `${spec.kind}_${overlayPlates.length}`,
        kind: spec.kind,
        priority: spec.priority ?? 80,
        zOrder: spec.zOrder ?? 20,
        canHide: spec.canHide !== false,
        maxShift: spec.maxShift,
        x: spec.x,
        y: spec.y,
        w: spec.w,
        h: spec.h,
        draw(c, rx, ry) {
          c.save();
          c.globalAlpha = spec.alpha ?? 0.96;
          if (spec.stemTo) {
            if (spec.stemTo.dashed) c.setLineDash([6, 4]);
            c.strokeStyle = spec.stemTo.col;
            c.lineWidth = spec.stemTo.dashed ? 1.5 : 1.8;
            c.beginPath();
            c.moveTo(rx + spec.w * 0.5, ry + spec.h);
            c.lineTo(spec.stemTo.x, spec.stemTo.y);
            c.stroke();
            if (spec.stemTo.dashed) c.setLineDash([]);
          }
          c.fillStyle = spec.bg;
          roundRectPath(c, rx, ry, spec.w, spec.h, spec.radius ?? 4);
          c.fill();
          c.strokeStyle = spec.border;
          c.lineWidth = spec.lineWidth ?? 1.5;
          c.stroke();
          c.font = spec.font || 'bold 12px system-ui, -apple-system, sans-serif';
          c.fillStyle = spec.fg;
          c.textAlign = 'center';
          c.textBaseline = 'middle';
          c.fillText(spec.text, rx + spec.w * 0.5, ry + spec.h * 0.5 + 0.5, spec.w - 8);
          c.restore();
        }
      });
    };
    let hoverFireCardSpec = null;
    let coverTooltipTextRendered = '';
    let inaccessibleBuildingTooltipRendered = '';
    let blockedTileTooltipRendered = '';
    let allyOccupiedTooltipRendered = '';
    let cbHoverTooltipRendered = '';
    let uniqueContactRevealsRendered = 0;
    const hasSelectedAlly = Boolean(sel && sel.alive && sel.team === 'player' && !uiState.cinemaDemoActive);
    let markerStats = this._markerStatsScratch;
    if (!markerStats) {
      markerStats = {
        visibleEnemies: 0,
        visibleEnemiesInBuildings: 0,
        visibleAllies: 0,
        squadCamAlliedBadgesCount: 0,
        overviewAlliedBadgesCount: 0,
        enemyBadges: [],
        hqBadges: [],
        allyTankAmbushPills: 0,
        holdingPositionBadgesCount: 0,
        streetOverwatchBadgesCount: 0,
        spotterMarkedBadgesCount: 0,
        trophyChargeBadgesCount: 0,
        veteranRankPlatesCount: 0,
        goldBorderPlatesCount: 0,
        dimmedAllyBadges: 0,
        selectedGoldenRingDrawn: false,
        selectedChevronDrawn: false,
        anchorLineDrawn: false,
        occludedTileOutlinesDrawn: 0,
        occludedUnitIds: [],
        unitTypeIconsCount: 0,
        iconTypesCovered: [],
        natoBoxIconCount: 0,
        silhouetteIconTypesCount: 0,
        iconStyle: 'silhouette'
      };
      this._markerStatsScratch = markerStats;
    } else {
      markerStats.visibleEnemies = 0;
      markerStats.visibleEnemiesInBuildings = 0;
      markerStats.visibleAllies = 0;
      markerStats.squadCamAlliedBadgesCount = 0;
      markerStats.overviewAlliedBadgesCount = 0;
      markerStats.enemyBadges.length = 0;
      if (markerStats.hqBadges) markerStats.hqBadges.length = 0;
      markerStats.allyTankAmbushPills = 0;
      markerStats.holdingPositionBadgesCount = 0;
      markerStats.streetOverwatchBadgesCount = 0;
      markerStats.spotterMarkedBadgesCount = 0;
      markerStats.trophyChargeBadgesCount = 0;
      markerStats.veteranRankPlatesCount = 0;
      markerStats.goldBorderPlatesCount = 0;
      markerStats.dimmedAllyBadges = 0;
      markerStats.dimmedAllyAlpha = undefined;
      markerStats.hoveredAllyRestored = false;
      markerStats.cleanupDimmedBadges = 0;
      markerStats.exhaustedDimmedBadges = 0;
      markerStats.bakhmutGraphiteAllyBadgesCount = 0;
      markerStats.garrisonCoverBadgesCount = 0;
      markerStats.squadCamWallOccludedEnemyShieldsCulled = 0;
      markerStats.activeTacticalRingCount = 0;
      markerStats.selectedGoldenRingDrawn = false;
      markerStats.selectedChevronDrawn = false;
      markerStats.anchorLineDrawn = false;
      markerStats.occludedTileOutlinesDrawn = 0;
      markerStats.occludedUnitIds.length = 0;
      markerStats.unitTypeIconsCount = 0;
      markerStats.iconTypesCovered.length = 0;
      markerStats.natoBoxIconCount = 0;
      markerStats.silhouetteIconTypesCount = 0;
      markerStats.iconStyle = 'silhouette';
    }

    const isSquadCamNow = Boolean(this.renderer3d?.isSquadCamActive?.() || uiState?.squadCamActive);
    const squadBlendNow = typeof this.renderer3d?.getSquadBlend === 'function'
      ? this.renderer3d.getSquadBlend()
      : (isSquadCamNow ? 1.0 : 0.0);
    const isCamMovingSubpixel = Boolean(
      this.renderer3d?.isCameraModeTransitioning?.() ||
      this.renderer3d?.isOverviewCameraMoving?.()
    );
    if (this.renderer3d) {
      if (!this.renderer3d._lastEnemyShieldRects) this.renderer3d._lastEnemyShieldRects = [];
      this.renderer3d._lastEnemyShieldRects.length = 0;
      if (typeof window !== 'undefined') {
        if (!window.__gzBadgeAudit257a) {
          window.__gzBadgeAudit257a = { stage: '257a', pointedEnemyShieldPaths: 0, allyBadges: [], enemyBadges: [] };
        } else {
          window.__gzBadgeAudit257a.pointedEnemyShieldPaths = 0;
          window.__gzBadgeAudit257a.allyBadges.length = 0;
          window.__gzBadgeAudit257a.enemyBadges.length = 0;
        }
      }
    }

    // Stage 5.14 Node 1.1: Removed large pulsing concentric turquoise reticle ellipses around active squad in Overview
    // (selection is denoted strictly by a restrained thin flat 3D cell border frame, overviewReticleRingCount = 0!).
    this._overviewReticleRingCount = 0;
    markerStats.greenCoverOvalsCount = 0;
    if (hasSelectedAlly && !isSquadCamNow && state.scenarioId !== 'bakhmut') {
      const onbCover = (uiState?.onboarding?.active && uiState.onboarding.step === 2)
        ? uiState.onboarding.coverTile
        : null;
      if (onbCover && isInBounds(state, onbCover.x, onbCover.y)) {
        const covSp = this.renderer3d.projectTileToScreen(state, onbCover.x, onbCover.y, 0.08);
        if (covSp && covSp.visible) {
          const cPulse = 0.5 + 0.5 * Math.sin(timeSec * 5.8);
          ctx.save();
          ctx.strokeStyle = `rgba(74, 182, 108, ${(0.70 + 0.20 * cPulse).toFixed(2)})`;
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.ellipse(covSp.x, covSp.y, 20 + cPulse * 4, 10 + cPulse * 2, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          markerStats.greenCoverOvalsCount++;
        }
      }
    }

    const squadCamUid = isSquadCamNow ? (this.renderer3d?.getSquadCamTelemetry?.()?.unitId ?? null) : null;
    const squadObserver = (sel && sel.alive && sel.team === 'player')
      ? sel
      : (squadCamUid != null ? getUnitById(state, squadCamUid) : null);
    const strictSquadLos = Boolean(
      (isSquadCamNow || uiState?.inLabyrinthQuarter) &&
      squadObserver &&
      squadObserver.alive &&
      squadObserver.team === 'player' &&
      !revealAll
    );

    // The facade anchor replaces the infantry shield for an active ambush.
    this._ambushSignsDrawn = 0;
    if (isSquadCamNow && !uiState?.cinemaDemoActive && !uiState?.isPanorama && this.renderer3d?.camera?.vpMat) {
      const ambAnchors = this.renderer3d.getActiveAmbushFacadeAnchors?.(state);
      const ambCount = this.renderer3d.getActiveAmbushFacadeAnchorCount?.() || 0;
      if (Array.isArray(ambAnchors) && ambCount > 0) {
        const mVp = this.renderer3d.camera.vpMat;
        const vwA = Math.max(1, ctx.canvas.width / (this.dpr || 1));
        const vhA = Math.max(1, ctx.canvas.height / (this.dpr || 1));
        const ambPulse = 0.88 + 0.12 * (0.5 + 0.5 * Math.sin((timeSec || 0) * ((Math.PI * 2) / 2.6)));
        for (let ai = 0; ai < ambCount; ai++) {
          const a = ambAnchors[ai];
          if (!a || !a.active) continue;
          if (strictSquadLos && squadObserver) {
            const chebA = Math.max(Math.abs(a.gx - squadObserver.x), Math.abs(a.gy - squadObserver.y));
            if (chebA > 1 && !hasLos(state, squadObserver.x, squadObserver.y, a.gx, a.gy)) continue;
          }
          // Stage 2.18c Node 3.2: Hide red ambush facade icon in SquadCam whenever another opaque non-cutaway
          // building sits between `camera.eyePos` and the ambush facade (`squadCamWallOccludedAmbushIconsCount === 0`)!
          if (this.renderer3d.isWorldPointOccludedBySolidBuilding?.(state, a.wx, a.wy, a.wz, a.gx, a.gy)) {
            continue;
          }
          const cw = mVp[3] * a.wx + mVp[7] * a.wy + mVp[11] * a.wz + mVp[15];
          if (cw <= 0.12) continue;
          const ndcX = (mVp[0] * a.wx + mVp[4] * a.wy + mVp[8] * a.wz + mVp[12]) / cw;
          const ndcY = (mVp[1] * a.wx + mVp[5] * a.wy + mVp[9] * a.wz + mVp[13]) / cw;
          const ndcZ = (mVp[2] * a.wx + mVp[6] * a.wy + mVp[10] * a.wz + mVp[14]) / cw;
          if (ndcZ < -1 || ndcZ > 1 || Math.abs(ndcX) > 0.94 || Math.abs(ndcY) > 0.92) continue;
          const sxRaw = (ndcX * 0.5 + 0.5) * vwA;
          const syRaw = (0.5 - ndcY * 0.5) * vhA;
          const sx = isCamMovingSubpixel ? sxRaw : Math.round(sxRaw);
          const sy = isCamMovingSubpixel ? syRaw : Math.round(syRaw);
          const minTopY = Math.abs(sx - vwA * 0.5) < 200 ? 96 : 46;
          if (sx < 40 || sx > vwA - 40 || sy < minTopY || sy > vhA - 114) continue;
          if (sx < 274 && sy > vhA - 244) continue;

          // Stage 2.57 (?v=257a): Unified strict square tactical instrument plaque (28x25, dark crimson #3A1418 + #C93B3B border, 0 pointed pentagons!)
          const hw = 14.0;
          const hh = 12.5;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.globalAlpha = 0.94 * ambPulse;

          roundRectPath(ctx, -hw - 0.5, -hh - 0.5, hw * 2 + 1.0, hh * 2 + 1.0, 3.0);
          ctx.strokeStyle = 'rgba(6, 8, 12, 0.95)';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          roundRectPath(ctx, -hw + 0.5, -hh + 0.5, hw * 2 - 1.0, hh * 2 - 1.0, 2.4);
          ctx.fillStyle = 'rgba(58, 20, 24, 0.92)';
          ctx.fill();
          ctx.lineWidth = 1.25;
          ctx.strokeStyle = '#C93B3B';
          ctx.stroke();

          // Crisp tactical firing-sector crosshair & central alert bar (strict military HUD geometry, 0 cartoon icons)
          ctx.strokeStyle = '#F8FAFC';
          ctx.lineWidth = 1.35;
          ctx.beginPath();
          ctx.arc(0, 0, 5.0, 0, Math.PI * 2);
          ctx.moveTo(-7.6, 0);
          ctx.lineTo(-4.0, 0);
          ctx.moveTo(4.0, 0);
          ctx.lineTo(7.6, 0);
          ctx.moveTo(0, -7.4);
          ctx.lineTo(0, -4.0);
          ctx.moveTo(0, 4.0);
          ctx.lineTo(0, 7.4);
          ctx.stroke();

          ctx.fillStyle = '#F8FAFC';
          ctx.fillRect(-1.0, -3.2, 2.0, 3.6);
          ctx.fillRect(-1.0, 1.4, 2.0, 1.8);
          this._ambushSignsDrawn++;
          ctx.restore();
        }
      }
    }
    const hasDirectSquadLos = (enemy) => {
      if (!strictSquadLos || !enemy || !squadObserver) return true;
      const obsType = UNIT_TYPES[squadObserver.typeId];
      if (
        squadObserver.typeId === 'fpv' ||
        squadObserver.typeId === 'fpv_fiber' ||
        squadObserver.typeId === 'uav' ||
        squadObserver.typeId === 'rec' ||
        squadObserver.typeId === 'bmb' ||
        squadObserver.typeId === 'mor' ||
        obsType?.category === 'drone' ||
        obsType?.abilities?.includes('indirect')
      ) {
        return true;
      }
      return hasLos(state, squadObserver.x, squadObserver.y, enemy.x, enemy.y);
    };
    markerStats.losHiddenEnemies = 0;

    // Stage 2.7b Node 2: Signature-cached 0-GC SquadCam allied badge occlusion & rear-distance attenuation
    // (Overview remains 100% untouched at full contrast; active unit, spotted enemies & ambushes stay strictly 1.0!).
    const vwSquadBadge = Math.max(1, ctx.canvas.width / (this.dpr || 1));
    const vhSquadBadge = Math.max(1, ctx.canvas.height / (this.dpr || 1));
    const badgeAudit = this._lastSquadCamBadgeAudit || (this._lastSquadCamBadgeAudit = {
      isSquadCam: false,
      activeAlpha: 1,
      enemyCount: 0,
      minEnemyAlpha: 1,
      nearLosCount: 0,
      nearLosAlpha: 0,
      occludedOrFarCount: 0,
      maxOccludedOrFarAlpha: 0,
      overviewReadyAllyCount: 0,
      overviewMinReadyAllyAlpha: 1
    });
    badgeAudit.isSquadCam = Boolean(isSquadCamNow);
    badgeAudit.activeAlpha = 1;
    badgeAudit.enemyCount = 0;
    badgeAudit.minEnemyAlpha = 1;
    badgeAudit.nearLosCount = 0;
    badgeAudit.nearLosAlpha = 0;
    badgeAudit.occludedOrFarCount = 0;
    badgeAudit.maxOccludedOrFarAlpha = 0;
    badgeAudit.overviewReadyAllyCount = 0;
    badgeAudit.overviewMinReadyAllyAlpha = 1;

    if (isSquadCamNow && !uiState?.cinemaDemoActive && this.renderer3d?.camera?.eyePos) {
      if (!this._sqCamAllyAlphaArr) this._sqCamAllyAlphaArr = new Float32Array(256);
      const camEyeB = this.renderer3d.camera.eyePos;
      const cQx = Math.round((camEyeB[0] || 0) * 4) | 0;
      const cQz = Math.round((camEyeB[2] || 0) * 4) | 0;
      const cutCntB = (this.renderer3d._squadOrbitCutKeys ? this.renderer3d._squadOrbitCutKeys.size : 0) | 0;
      let allyPosHash = 0;
      for (let ui = 0; ui < units.length; ui++) {
        const au = units[ui];
        if (au && au.alive && au.team === 'player') {
          allyPosHash = ((allyPosHash * 31) + ((au.uid & 63) << 8) + ((au.x & 31) << 3) + (au.y & 31)) | 0;
        }
      }
      const selSig = sel ? (((sel.uid & 255) << 12) | ((sel.x & 63) << 6) | (sel.y & 63)) : -1;
      const sigA = (((cQx & 2047) << 20) | ((cQz & 2047) << 8) | (cutCntB & 255)) | 0;
      const sigB = (allyPosHash ^ (selSig * 2654435761)) | 0;
      if (sigA !== this._lastSqCamAllySigA || sigB !== this._lastSqCamAllySigB) {
        this._lastSqCamAllySigA = sigA;
        this._lastSqCamAllySigB = sigB;
        this._sqCamAllyAlphaArr.fill(0.0);
        const camEx = camEyeB[0] || 0;
        const camEz = camEyeB[2] || 0;
        const gW = state.width || 18;
        const gH = state.height || 14;
        for (let ui = 0; ui < units.length; ui++) {
          const au = units[ui];
          if (!au || !au.alive || au.team !== 'player' || (sel && au.uid === sel.uid)) continue;
          const auDef = UNIT_TYPES[au.typeId];
          if (auDef?.staticObj) continue;
          const cheb = sel ? Math.max(Math.abs(au.x - sel.x), Math.abs(au.y - sel.y)) : 0;
          let occluded = cheb > 5;
          if (!occluded && Array.isArray(state.grid)) {
            const uWx = (au.x + 0.5) * 2.0;
            const uWz = (au.y + 0.5) * 2.0;
            const raySteps = Math.max(6, Math.min(12, cheb * 2 + 2));
            for (let s = 1; s < raySteps; s++) {
              const tRay = s / raySteps;
              const rx = camEx + (uWx - camEx) * tRay;
              const rz = camEz + (uWz - camEz) * tRay;
              const rgx = Math.floor(rx * 0.5);
              const rgy = Math.floor(rz * 0.5);
              if (rgx < 0 || rgy < 0 || rgx >= gW || rgy >= gH) continue;
              if (rgx === au.x && rgy === au.y) continue;
              if (sel && rgx === sel.x && rgy === sel.y) continue;
              const rType = state.grid[rgy]?.[rgx]?.type;
              if (rType === 'building' || rType === 'urban_block' || rType === 'bunker') {
                const cutF = this.renderer3d.getBuildingCutawayFactor?.(rgx, rgy) || 0;
                if (cutF < 0.45) {
                  occluded = true;
                  break;
                }
              }
            }
          }
          // Stage 2.13c Node 3: Show calm neighbor-ally micro-marker (alpha 0.82) ONLY for live unoccluded
          // allies within tactical street/flank vicinity (<= 5 tiles); hide occluded behind capital blocks (0.0).
          if (au.uid >= 0 && au.uid < 256) {
            this._sqCamAllyAlphaArr[au.uid] = occluded ? 0.0 : 0.82;
          }
        }
      }
    }

    // Stage 2.10v Node 3.1: Compact volumetric pulsing move target dot + tight thin ring (35-42% tile width, 0-GC!)
    markerStats.hoverMoveTargetReticleDrawn = false;
    markerStats.hoverMoveTargetTile = null;
    markerStats.hoverMoveTargetDiameterRatio = 0;
    markerStats.ringVisibleDuringMove = false;
    markerStats.blueDefenseRingCount = 0;
    markerStats.orangeUnitZoneFrameCount = 0;
    markerStats.uniformFriendlyMarkerShape = true;
    markerStats.activeUnitMarkerGold = false;
    markerStats.activeRingColorIsWhite = false;
    markerStats.activeUnitUnderGlowVisible = false;
    markerStats.postMoveZeroApRingFlashCount = this._postMoveZeroApRingFlashCount || 0;
    markerStats.ringSuppressedZeroApOrDone = false;
    markerStats.hpBarWidthRatioToIcon = 0;
    markerStats.mapOverheadHpBarsDrawnCount = 0;
    markerStats.leftWhiteStripeDrawCallsCount = 0;
    markerStats.squadCamSelfUnitMarkerCount = 0;
    markerStats.squadCamNeighborAllyMarkersCount = 0;
    markerStats.squadCamAimFadedNeighborCount = 0;
    markerStats.telegraphLabeledBadgesCount = 0;
    const splashPreviewArr = this._scratchSplashPreviewEnemies || (this._scratchSplashPreviewEnemies = []);
    splashPreviewArr.length = 0;
    markerStats.splashPreviewEnemies = splashPreviewArr;
    const fullHpRatiosArr = this._scratchFullHpRatios || (this._scratchFullHpRatios = []);
    fullHpRatiosArr.length = 0;
    markerStats.enemyFullHpBarFillRatios = fullHpRatiosArr;

    // Stage 2.13c Node 3: Pre-project hovered tile center in SquadCam for 72px aim-fade of neighbor-ally micro-markers (0-GC)
    let hovAimFadeX = -99999;
    let hovAimFadeY = -99999;
    if (isSquadCamNow && state.hoverTile && isInBounds(state, state.hoverTile.x, state.hoverTile.y) && typeof this.renderer3d?.projectTileToScreen === 'function') {
      const hsFade = this.renderer3d.projectTileToScreen(
        state,
        state.hoverTile.x,
        state.hoverTile.y,
        0.08,
        this._scratchProjFadeSp || (this._scratchProjFadeSp = { x: 0, y: 0, depth: 0, visible: false })
      );
      if (hsFade) {
        hovAimFadeX = hsFade.x;
        hovAimFadeY = hsFade.y;
      }
    }

    // Stage 2.13c Node 2: Compute active AOE splash preview spec ONCE per frame (strictly READ-ONLY from core rules)
    const activeSplashSpec = this._scratchActiveSplashSpec || (this._scratchActiveSplashSpec = {
      active: false,
      cx: -1,
      cy: -1,
      radius: 0,
      metric: 'manhattan',
      centerDmg: 0,
      splashMult: 0.5,
      source: ''
    });
    activeSplashSpec.active = false;
    if (
      state.activeTeam === 'player' &&
      !uiState.aiRunning &&
      !uiState.cinemaDemoActive &&
      state.hoverTile &&
      isInBounds(state, state.hoverTile.x, state.hoverTile.y)
    ) {
      const actModeSp = state.activeActionMode || 'normal';
      const hxSp = state.hoverTile.x;
      const hySp = state.hoverTile.y;
      if (actModeSp === 'hq_artillery') {
        const hqArtyDef = HQ_SUPPORT.hq_artillery || {};
        activeSplashSpec.active = true;
        activeSplashSpec.cx = hxSp;
        activeSplashSpec.cy = hySp;
        activeSplashSpec.radius = hqArtyDef.radius ?? 1;
        activeSplashSpec.metric = 'chebyshev';
        activeSplashSpec.centerDmg = hqArtyDef.damage || 60;
        activeSplashSpec.splashMult = GAME_CONSTANTS.AOE_SPLASH_MULT || 0.5;
        activeSplashSpec.source = 'hq_artillery';
      } else if (actModeSp === 'hq_missile') {
        const hqMisDef = HQ_SUPPORT.hq_missile || {};
        activeSplashSpec.active = true;
        activeSplashSpec.cx = hxSp;
        activeSplashSpec.cy = hySp;
        activeSplashSpec.radius = 0;
        activeSplashSpec.metric = 'manhattan';
        activeSplashSpec.centerDmg = hqMisDef.damage || 95;
        activeSplashSpec.splashMult = 0;
        activeSplashSpec.source = 'hq_missile';
      } else if (sel && sel.alive && sel.team === 'player' && (sel.ap || 0) > 0) {
        const selDefSp = UNIT_TYPES[sel.typeId];
        const rawFlSp = uiState.fireLine || uiState.hoverFireLine || null;
        const flSp = (rawFlSp && rawFlSp.fromX === sel.x && rawFlSp.fromY === sel.y && (rawFlSp.unitId == null || rawFlSp.unitId === sel.uid))
          ? rawFlSp
          : null;
        const isGrenadeAimSp = Boolean(sel.typeId === 'ass' && uiState.assaultWeaponMode === 'grenade');
        const isIndirectUnitSp = Boolean(sel.typeId === 'mor' || sel.typeId === 'art' || sel.typeId === 'mrl' || (selDefSp?.aoe || 0) > 0);
        const isExplicitCombatSp = Boolean(
          actModeSp === 'fire_mode' ||
          uiState.weaponSelectActive ||
          uiState.hoverWeaponPreview ||
          (uiState.weaponExplicitUid === sel.uid && uiState.weaponExplicitSlot === 'mg') ||
          isGrenadeAimSp
        );
        const splashRSp = isGrenadeAimSp
          ? Math.max(0, Number(flSp?.aoeRadius || 0))
          : (isIndirectUnitSp ? Math.max(1, Number(flSp?.aoeRadius || selDefSp?.aoe || 1)) : 0);
        if (splashRSp > 0) {
          let isValidSplashHover = Boolean(isExplicitCombatSp && flSp && flSp.toX === hxSp && flSp.toY === hySp && (flSp.status === 'ready' || flSp.status === 'clear'));
          if (!isValidSplashHover && Array.isArray(state.highlights?.attack)) {
            const enemyAtSp = getUnitAt(state, hxSp, hySp);
            if (enemyAtSp && enemyAtSp.alive && enemyAtSp.team !== 'player') {
              for (let ai = 0; ai < state.highlights.attack.length; ai++) {
                const aTile = state.highlights.attack[ai];
                if (aTile && aTile.x === hxSp && aTile.y === hySp) {
                  isValidSplashHover = true;
                  break;
                }
              }
            }
          }
          if (!isValidSplashHover && isExplicitCombatSp && isIndirectUnitSp && sel.ammo !== 0) {
            const dSelHov = Math.abs(sel.x - hxSp) + Math.abs(sel.y - hySp);
            const minRSp = selDefSp?.minRange || 0;
            const maxRSp = selDefSp?.range || 6;
            if (dSelHov >= minRSp && dSelHov <= maxRSp) {
              isValidSplashHover = true;
            }
          }
          if (isValidSplashHover) {
            const directAvailSp = Array.isArray(uiState?.targetCallouts?.available)
              ? uiState.targetCallouts.available.find((a) => a && a.x === hxSp && a.y === hySp)
              : null;
            activeSplashSpec.active = true;
            activeSplashSpec.cx = hxSp;
            activeSplashSpec.cy = hySp;
            activeSplashSpec.radius = splashRSp;
            activeSplashSpec.metric = 'manhattan';
            activeSplashSpec.centerDmg = Math.max(1, Math.round(
              directAvailSp?.predictedDmg ?? directAvailSp?.expectedDamage ?? selDefSp?.damage ?? 38
            ));
            activeSplashSpec.splashMult = GAME_CONSTANTS.AOE_SPLASH_MULT || 0.5;
            activeSplashSpec.source = isGrenadeAimSp ? 'grenade' : (sel.typeId || 'mor');
          }
        }
      }
    }
    if (
      state.scenarioId === 'bakhmut' &&
      !isSquadCamNow &&
      !uiState.cinemaDemoActive &&
      sel && sel.alive && sel.team === 'player' &&
      (sel.ap || 0) > 0 &&
      !sel.entrenched &&
      !uiState.heldUnitIds?.has?.(sel.uid) &&
      !this.renderer3d?._unitMarches?.has?.(sel.uid) &&
      state.activeTeam === 'player' &&
      !uiState.aiRunning &&
      state.hoverTile &&
      isInBounds(state, state.hoverTile.x, state.hoverTile.y)
    ) {
      const actModeHov = state.activeActionMode || 'normal';
      const isHqHov = actModeHov === 'hq_satellite' || actModeHov === 'hq_artillery' || actModeHov === 'hq_missile' || actModeHov === 'hq_resupply';
      const isWeaponAimHov = Boolean(
        actModeHov === 'fire_mode' ||
        actModeHov === 'fpv_launch' ||
        uiState.weaponSelectActive ||
        uiState.hoverWeaponPreview ||
        (sel.typeId === 'ass' && (
          uiState.assaultWeaponMode === 'grenade' ||
          uiState.assaultWeaponMode === 'rpg' ||
          uiState.assaultWeaponMode === 'knife'
        ))
      );
      const hx = state.hoverTile.x;
      const hy = state.hoverTile.y;
      const mvList = state.highlights?.move;
      let isReachableHov = false;
      if (!isHqHov && !isWeaponAimHov && Array.isArray(mvList) && !(sel.x === hx && sel.y === hy)) {
        for (let mi = 0; mi < mvList.length; mi++) {
          const m = mvList[mi];
          if (m && m.x === hx && m.y === hy && m.smartTier !== 'forbidden') {
            isReachableHov = true;
            break;
          }
        }
      }
      if (isReachableHov) {
        const occHov = getUnitAt(state, hx, hy);
        if (!occHov || !occHov.alive) {
          const has3dStencilReticle = Boolean(
            this.renderer3d?._lastCircularHoverReticle3DActive ||
            this.renderer3d?._lastHoverMoveTileActive
          );
          const hc = this.renderer3d.projectTileToScreen(state, hx, hy, 0.04);
          const he = this.renderer3d.projectTileToScreen(state, hx + 0.50, hy, 0.04);
          const hs = this.renderer3d.projectTileToScreen(state, hx, hy + 0.50, 0.04);
          if (hc && hc.visible && he && hs) {
            const halfTilePxX = Math.max(12, Math.hypot(he.x - hc.x, he.y - hc.y));
            const halfTilePxY = Math.max(8, Math.hypot(hs.x - hc.x, hs.y - hc.y));
            const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.8);
            const hrx = halfTilePxX * 0.39;
            const hry = halfTilePxY * 0.39;
            const ringStrokePx = 0.95;
            const dotCoreR = 1.45 + 0.30 * pulse;
            const dotHaloR = 2.45 + 0.45 * pulse;
            if (!has3dStencilReticle) {
              ctx.save();
              // Delicate cold glow along outer ring (ZERO thick fat donut!)
              ctx.strokeStyle = `rgba(186, 224, 255, ${(0.18 + 0.08 * pulse).toFixed(3)})`;
              ctx.lineWidth = 1.9;
              ctx.beginPath();
              ctx.ellipse(hc.x, hc.y, hrx, hry, 0, 0, Math.PI * 2);
              ctx.stroke();
              // Crisp thin white outer ring (39% of tile width)
              ctx.strokeStyle = 'rgba(248, 251, 255, 0.92)';
              ctx.lineWidth = ringStrokePx;
              ctx.beginPath();
              ctx.ellipse(hc.x, hc.y, hrx, hry, 0, 0, Math.PI * 2);
              ctx.stroke();
              // Compact pulsing center dot with wide clean air gap to outer ring
              ctx.fillStyle = `rgba(205, 232, 255, ${(0.28 + 0.16 * pulse).toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(hc.x, hc.y, dotHaloR, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#FFFFFF';
              ctx.beginPath();
              ctx.arc(hc.x, hc.y, dotCoreR, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            markerStats.hoverMoveTargetReticleDrawn = true;
            const diamRatio = +(hrx / halfTilePxX).toFixed(3);
            markerStats.hoverMoveTargetDiameterRatio = diamRatio;
            const dotMeta = this._hoverDotMetaScratch || (this._hoverDotMetaScratch = {
              diameterRatio: 0,
              ringStrokePx: 0,
              centerDotRadiusPx: 0,
              centerToRingClearGapRatio: 0
            });
            dotMeta.diameterRatio = diamRatio;
            dotMeta.ringStrokePx = ringStrokePx;
            dotMeta.centerDotRadiusPx = +dotCoreR.toFixed(2);
            dotMeta.centerToRingClearGapRatio = +Math.max(0, (hrx - dotHaloR) / Math.max(1, hrx)).toFixed(3);
            markerStats.hoverMoveTargetMeta = dotMeta;
            const scratchT = this._hoverMoveTargetTileScratch || (this._hoverMoveTargetTileScratch = { x: 0, y: 0 });
            scratchT.x = hx;
            scratchT.y = hy;
            markerStats.hoverMoveTargetTile = scratchT;
          }
        }
      }
    }

    let hqDomVisible = false;
    let hqDomX = 0;
    let hqDomY = 0;
    let hqDomText = '';
    let hqDomAlpha = 1.0;
    let hqDomDistM = 0;
    let hqDomOccluded = false;
    let hqDomInSquadCam = false;
    let hqDomHpRatio = 1.0;
    let hqDomTentTopScreenY = 0;

    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || u.embarkedInId != null) continue;
      const visHpHold = uiState?.visualHpOverrides?.get?.(u.uid);
      const effAlive = u.alive || Boolean(visHpHold?.holdPreImpact && (visHpHold.hp ?? 0) > 0);
      if (!effAlive) continue;
      const vis = revealAll || visibleToPlayer(state,u);
      if (!vis) continue;
      if (u.team !== 'player' && strictSquadLos && !hasDirectSquadLos(u)) {
        markerStats.losHiddenEnemies++;
        continue;
      }
      // Inside Bakhmut polygon SquadCam, keep the center street sightline clear by suppressing
      // the active squad's own bulky overhead nameplate (its exact HP/AP/Ammo stays on the bottom bar).
      if (strictSquadLos && state.scenarioId === 'bakhmut_polygon' && sel && u.uid === sel.uid) {
        continue;
      }
      // Stage 2.57 (?v=257a): ALL enemy units (including `tnk`, `for`, `fpv_fiber`, `ew`) render through the unified
      // 2D Canvas tactical badge pipeline below so container geometry (28x25 rounded square) and class silhouettes match
      // allied badges 1:1 with zero pointed pentagonal shields (`pointedEnemyShieldPaths === 0`)!
      const satRevealAlpha = u.team !== 'player'
        ? (this.renderer3d.getSatelliteRevealFactor?.(u.x, u.y) ?? 1.0)
        : 1.0;
      if (satRevealAlpha < 0.20) continue;
      const tile = getTile(state, u.x, u.y);
      const visPos = this.renderer3d.getUnitVisualWorldPos?.(
        state,
        u,
        this._scratchUnitVisPos5 || (this._scratchUnitVisPos5 = [0, 0, 0, 0, 0])
      );
      const livePos = this.renderer3d.getUnitLiveTilePos?.(u.uid);
      const isMarchingNow = Boolean(livePos && visPos && (Math.abs(visPos[3] - u.x) > 0.01 || Math.abs(visPos[4] - u.y) > 0.01));
      const isBldg = !isMarchingNow && tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins');
      const isCoverTile = Boolean(tile && (tile.type === 'building' || tile.type === 'ruins' || tile.type === 'bunker' || tile.type === 'trench'));
      const def = UNIT_TYPES[u.typeId];
      // Stage 5.16h Node 2 (Prompt 5/5): Suppress duplicate infantry shield on active ambush buildings STRICTLY in SquadCam
      // so SquadCam displays ONLY the crimson plinth + single special ambush facade marker, while Overview shows clean carmine class shields!
      if (
        u.team !== 'player' &&
        def?.chassis === 'foot' &&
        isBldg &&
        tile.type !== 'ruins' &&
        isSquadCamNow &&
        (state.scenarioId === 'bakhmut_polygon' || this.renderer3d?.hasActiveAmbushFacadeAt?.(u.x, u.y))
      ) {
        continue;
      }
      const bCut = (isBldg && tile.type !== 'ruins')
        ? (this.renderer3d.getBuildingCutawayFactor?.(u.x, u.y) || 0)
        : 0;
      const isSelPre = Boolean(sel && sel.uid === u.uid);
      const isVehChassis = Boolean(def && (def.chassis === 'tracked' || def.chassis === 'wheeled'));
      // Prompt 5/5 Section 3.2: Lift tactical class shields +2.0..2.6 m above helmets/turrets so figures stay 100% unobstructed.
      const isPlayerHqBunker = u.typeId === 'hq_bunker' && u.team === 'player';
      const liftY = u.typeId === 'hq_bunker'
        ? 2.05
        : isSquadCamNow
          ? (isBldg
            ? (tile.type === 'ruins' ? 1.95 : (2.50 + (1.92 - 2.50) * bCut))
            : def?.chassis === 'air_high' ? 2.48 : def?.chassis === 'air_low' ? 2.08 : (isSelPre ? (isVehChassis ? 2.05 : 1.95) : (isVehChassis ? 2.18 : 2.04)))
          : (isBldg
            ? (tile.type === 'ruins' ? 2.08 : (2.58 + (2.06 - 2.58) * bCut))
            : def?.chassis === 'air_high' ? 2.52 : def?.chassis === 'air_low' ? 2.14 : (isVehChassis ? 2.28 : 2.10));
      const projX = visPos ? visPos[3] : (livePos ? livePos.x : u.x);
      const projY = visPos ? visPos[4] : (livePos ? livePos.y : u.y);
      const spScratch = this._scratchProjUnitSp || (this._scratchProjUnitSp = { x: 0, y: 0, depth: 0, visible: false });
      let sp = null;
      if (isPlayerHqBunker && this.renderer3d?.camera?.projectToScreen) {
        const hqMeta = this.renderer3d._hqRigBoundsMeta;
        const hqScale = this.renderer3d._lastHqWorldScaleXZ ?? 1.0;
        const hqScaleY = this.renderer3d._lastHqWorldScaleY ?? hqScale;
        const hqWx = (u.x + 0.5) * 2.0 + (hqMeta ? ((hqMeta.minX + hqMeta.maxX) * 0.5 * hqScale) : 0);
        const hqWz = (u.y + 0.5) * 2.0 + (hqMeta ? ((hqMeta.minZ + hqMeta.maxZ) * 0.5 * hqScale) : 0);
        const hqGy = typeof this.renderer3d._sampleGroundY === 'function'
          ? this.renderer3d._sampleGroundY(hqWx, hqWz)
          : ((getElevation(state, u.x, u.y) || 0) * 0.55);
        const tentTopY = hqMeta && Number.isFinite(hqMeta.maxY) ? (hqMeta.maxY * hqScaleY) : 0.922;
        const vwProj = this.renderer3d.viewW || vwSquadBadge;
        const vhProj = this.renderer3d.viewH || vhSquadBadge;
        const rawHqSp = this.renderer3d.camera.projectToScreen(hqWx, hqGy + tentTopY + 1.08, hqWz, vwProj, vhProj, spScratch);
        sp = (rawHqSp && rawHqSp.visible) ? rawHqSp : null;
        const spTop = this.renderer3d.camera.projectToScreen(
          hqWx,
          hqGy + tentTopY,
          hqWz,
          vwProj,
          vhProj,
          this._scratchProjTentTopSp || (this._scratchProjTentTopSp = { x: 0, y: 0, depth: 0, visible: false })
        );
        if (spTop && spTop.visible) hqDomTentTopScreenY = spTop.y;
      } else {
        sp = this.renderer3d.projectTileToScreen(state, projX, projY, liftY, spScratch);
      }
      if (!sp || !sp.visible) continue;
      // Use the entire shield footprint including the HP strip. Resolve a stack
      // from the original roof anchor outwards, without accumulating drift.
      if (u.team !== 'player' && markerStats.enemyBadges.length) {
        const origin = Math.round(sp.x);
        const row = Math.round(sp.y);
        const badges = markerStats.enemyBadges;
        for (let step = 0; step <= badges.length * 2; step++) {
          const x = origin + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 34;
          if (x < 16 || x > vwSquadBadge - 16) continue;
          let occupied = false;
          for (let j = 0; j < badges.length; j++) {
            if (Math.abs(x - badges[j].x) < 32 && Math.abs(row - badges[j].y) < 34) {
              occupied = true;
              break;
            }
          }
          if (!occupied) {
            if (step) sp.x = x;
            break;
          }
        }
      }
      const groundSp = (!isSquadCamNow && !uiState.cinemaDemoActive)
        ? this.renderer3d.projectTileToScreen(
          state,
          projX,
          projY,
          0.03,
          this._scratchProjGroundSp || (this._scratchProjGroundSp = { x: 0, y: 0, depth: 0, visible: false })
        )
        : null;

      const isEnemy = u.team !== 'player';
      const isSel = sel && sel.uid === u.uid;
      let shieldDistance = 0;
      if (this.renderer3d?.camera?.eyePos) {
        const eye3D = this.renderer3d.camera.eyePos;
        const uWxD = (projX + 0.5) * 2.0;
        const uWzD = (projY + 0.5) * 2.0;
        const uGyD = typeof this.renderer3d._sampleGroundY === 'function'
          ? this.renderer3d._sampleGroundY(uWxD, uWzD)
          : ((getElevation(state, Math.round(projX), Math.round(projY)) || 0) * 0.55);
        shieldDistance = Math.hypot(uWxD - eye3D[0], (uGyD + 1.35) - eye3D[1], uWzD - eye3D[2]);
      }
      // In ground SquadCam (non-UAV), cull solid-building-occluded ally & enemy 2D shields
      // and compact/attenuate distant (> 28 m) shields (`opacity ~ 0.65`) without blocking foreground sights.
      const isHighUavSquadCam = Boolean(
        isSquadCamNow && sel && (sel.typeId === 'uav' || sel.typeId === 'rec' || sel.typeId === 'fpv' || sel.typeId === 'fpv_fiber')
      );
      let squadCamAllyFogAlpha = 1.0;
      if (isSquadCamNow && !isEnemy && !isSel && !uiState.cinemaDemoActive) {
        if (sp.x < -10 || sp.x > vwSquadBadge + 10 || sp.y < -10 || sp.y > vhSquadBadge + 10) continue;
        if (!isHighUavSquadCam && this.renderer3d?.camera?.eyePos) {
          const uWx = (projX + 0.5) * 2.0;
          const uWz = (projY + 0.5) * 2.0;
          const uGy = typeof this.renderer3d._sampleGroundY === 'function'
            ? this.renderer3d._sampleGroundY(uWx, uWz)
            : ((getElevation(state, Math.round(projX), Math.round(projY)) || 0) * 0.55);
          const uWy = uGy + 1.35;
          if (this.renderer3d.isWorldPointOccludedBySolidBuilding?.(state, uWx, uWy, uWz, Math.round(projX), Math.round(projY))) {
            continue;
          }
          squadCamAllyFogAlpha = shieldDistance > 28.0 ? 0.65 : (shieldDistance > 18.0 ? (0.92 - 0.27 * ((shieldDistance - 18.0) / 10.0)) : 0.92);
        }
      } else if (isSquadCamNow && isEnemy && !isHighUavSquadCam && !uiState.cinemaDemoActive && this.renderer3d?.camera?.eyePos) {
        if (sp.x < -10 || sp.x > vwSquadBadge + 10 || sp.y < -10 || sp.y > vhSquadBadge + 10) continue;
        const uWx = (projX + 0.5) * 2.0;
        const uWz = (projY + 0.5) * 2.0;
        const uGy = typeof this.renderer3d._sampleGroundY === 'function'
          ? this.renderer3d._sampleGroundY(uWx, uWz)
          : ((getElevation(state, Math.round(projX), Math.round(projY)) || 0) * 0.55);
        const occHi = Boolean(
          this.renderer3d.isWorldPointOccludedBySolidBuilding?.(state, uWx, uGy + 1.35, uWz, Math.round(projX), Math.round(projY))
        );
        const occLo = Boolean(
          this.renderer3d.isWorldPointOccludedBySolidBuilding?.(state, uWx, uGy + 0.85, uWz, Math.round(projX), Math.round(projY))
        );
        if (occHi && occLo) {
          markerStats.squadCamWallOccludedEnemyShieldsCulled = (markerStats.squadCamWallOccludedEnemyShieldsCulled || 0) + 1;
          continue;
        }
      }
      const tagKey = `unit_tag.${u.typeId}`;
      const rawTag = t(lang, tagKey);
      const baseClassTag = rawTag && rawTag !== tagKey ? rawTag : String(u.typeId || '').toUpperCase().slice(0, 4);
      let classTag = baseClassTag;
      if (u.typeId === 'supply_truck') {
        const curPool = u.supplyPool ?? u.resupplyCharges ?? 0;
        const maxPool = u.maxSupplyPool ?? u.maxResupplyCharges ?? 6;
        classTag = `${baseClassTag} ${curPool}/${maxPool}`;
        markerStats.supplyTruckBadgeText = classTag;
      } else if (u.typeId === 'hq_bunker') {
        const hqCur = Math.max(0, Math.round(u.hp || 0));
        const hqMax = Math.max(1, Math.round(u.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450));
        classTag = `${baseClassTag} ${hqCur}/${hqMax}`;
        if (!markerStats.hqBadges) markerStats.hqBadges = [];
        markerStats.hqBadges.push({
          uid: u.uid,
          team: u.team,
          text: classTag,
          hp: hqCur,
          maxHp: hqMax
        });
        hqDomVisible = false;
      }

      if (isEnemy) {
        markerStats.visibleEnemies++;
        if (isBldg) markerStats.visibleEnemiesInBuildings++;
        markerStats.enemyBadges.push({
          uid: u.uid,
          typeId: u.typeId,
          x: Math.round(sp.x),
          y: Math.round(sp.y),
          tileX: u.x,
          tileY: u.y,
          inBuilding: isBldg,
          iconClass: ''
        });
        markerStats.floatingEnemyIconsCount = markerStats.enemyBadges.length;
      }

      const isHoveredUnit = Boolean(state.hoverTile && state.hoverTile.x === u.x && state.hoverTile.y === u.y);
      let unitPrimary = false;
      let unitCleanup = false;
      if (!isEnemy && !def?.staticObj && state.activeTeam === 'player') {
        const rCache = this._unitReadyBadgeCache || (this._unitReadyBadgeCache = new Map());
        const isHeldNow = Boolean(
          (uiState?.heldUnitIds instanceof Set && uiState.heldUnitIds.has(u.uid)) ||
          (Array.isArray(uiState?.heldUnitIds) && uiState.heldUnitIds.includes(u.uid))
        );
        const rSig = `${state.scenarioId || ''}:${state.turn}:${u.x},${u.y}:${Math.round((u.ap || 0) * 10)}:${u.acted ? 1 : 0}:${u.attacked ? 1 : 0}:${u.ammo ?? -1}:${u.battery ?? -1}:${u.ewActive ? 1 : 0}:${isHeldNow ? 1 : 0}:${state.units?.length || 0}`;
        let cachedR = rCache.get(u.uid);
        if (!cachedR || cachedR.sig !== rSig) {
          const pVal = Boolean(isPrimaryReady(u, state, uiState));
          const cVal = !pVal && Boolean(isCleanupReady(u, state, uiState));
          cachedR = { sig: rSig, primary: pVal, cleanup: cVal };
          rCache.set(u.uid, cachedR);
        }
        unitPrimary = cachedR.primary;
        unitCleanup = cachedR.cleanup;
      }
      const unitExhausted = Boolean(
        !isEnemy &&
        !def?.staticObj &&
        !unitPrimary &&
        !unitCleanup
      );
      const isHqUnit = u.typeId === 'hq_bunker';
      const dimOtherAlly = hasSelectedAlly && !isEnemy && !isSel && !isHoveredUnit && !isHqUnit;
      const compactDimAlly = Boolean(dimOtherAlly && !uiState.cinemaDemoActive);
      const isEntrenchedAlly = Boolean(
        !isEnemy &&
        !def?.staticObj &&
        (u.entrenched || uiState.heldUnitIds?.has?.(u.uid))
      );

      // Stage 5.16d Node 2: Removed ground red target ticks under hostile vehicles!

      // Rooftop garrison cell rectangles (`drawGarrisonOutline`) & Step 6.3 occluded-enemy red rooftop diamonds removed
      // for clean architectural facades & roofs!
      this._lastRoofRectFramesDrawn = 0;
      this._lastFacadeRedOverlayDraws = 0;

      // Stage 2.11a Node 1.2 + Stage 2.12a Node 1.1 + Stage 2.12zh Node 1: Flat 3D-projected tactical white ring + warm underglow
      // strictly under an actionable active unit at rest (class-scaled radius clearing tank hull/turret, constant flat ground plane Y,
      // 0-GC scratch buffers, and 100% suppressed during movement, at 0 AP, in Defense/completed turn, or while auto-next timer is pending!).
      let activeRingTopY = null;
      let shouldDrawSelRing = false;
      if (isSel && !isEnemy && !def?.staticObj) {
        const isSelMovingNow = Boolean(
          isMarchingNow ||
          this.renderer3d?._unitMarches?.has?.(u.uid) ||
          this.renderer3d?.storyMoveCam?.isActive?.()
        );
        const isSelZeroAp = (u.ap || 0) <= 0;
        const isSelDefendingOrDone = Boolean(
          isEntrenchedAlly ||
          u.defending ||
          u.actedAll
        );
        const isAutoNextForSpentUnit = Boolean(
          uiState.autoCyclePending ||
          uiState.autoSwitchPending ||
          ((isSelZeroAp || isSelDefendingOrDone) &&
            typeof window !== 'undefined' &&
            window.__gzLoop?._autoCycleTimer != null)
        );
        if (isSelZeroAp || isSelDefendingOrDone || isAutoNextForSpentUnit) {
          markerStats.ringSuppressedZeroApOrDone = true;
        }
        const isHqModeForSelRing = Boolean(state.activeActionMode && state.activeActionMode.startsWith('hq_'));
        shouldDrawSelRing = Boolean(
          !isSquadCamNow &&
          !isHqModeForSelRing &&
          !uiState.cinemaDemoActive &&
          !isSelMovingNow &&
          !isSelZeroAp &&
          !isSelDefendingOrDone &&
          !isAutoNextForSpentUnit &&
          state.activeTeam === 'player' &&
          !uiState.aiRunning &&
          !state.over
        );
        this._lastSelRingDrawnInHqMode = Boolean(isHqModeForSelRing && shouldDrawSelRing);
      }
      const has3dStencilSelRing = Boolean(this.renderer3d?._lastSelRing3DDrawn && this.renderer3d?._lastSelRing3DMeta?.uid === u.uid);
      if (has3dStencilSelRing) {
        const meta3d = this.renderer3d._lastSelRing3DMeta;
        markerStats.activeTacticalRingCount = (markerStats.activeTacticalRingCount || 0) + 1;
        markerStats.activeTacticalRingUid = u.uid;
        markerStats.activeTacticalRingWorldRadiusM = meta3d.outerR;
        markerStats.activeTacticalRingInnerRadiusM = meta3d.innerR;
        markerStats.activeTacticalRingFlatY = meta3d.flatY;
        markerStats.activeTacticalRingColor = '#FFFFFF';
        markerStats.activeRingColorIsWhite = true;
        markerStats.activeUnitUnderGlowVisible = true;
        markerStats.tankRingClearsHull = true;
      } else if (shouldDrawSelRing) {
        const vp = this.renderer3d?.camera?.vpMat;
        const vwR = this.renderer3d?.viewW || this.viewW;
        const vhR = this.renderer3d?.viewH || this.viewH;
        if (vp && vwR > 0 && vhR > 0) {
          const N_RING = 36;
          if (!this._ringCos36) {
            this._ringCos36 = new Float32Array(N_RING);
            this._ringSin36 = new Float32Array(N_RING);
            this._ringOutX36 = new Float32Array(N_RING);
            this._ringOutY36 = new Float32Array(N_RING);
            this._ringInX36 = new Float32Array(N_RING);
            this._ringInY36 = new Float32Array(N_RING);
            for (let k = 0; k < N_RING; k++) {
              const ang = (k / N_RING) * Math.PI * 2;
              this._ringCos36[k] = Math.cos(ang);
              this._ringSin36[k] = Math.sin(ang);
            }
          }
          const isHeavyTankRing = u.typeId === 'tnk' || u.typeId === 'mrl' || u.typeId === 'art' || u.typeId === 'aa';
          const isMedVehRing = !isHeavyTankRing && (
            isVehChassis || u.typeId === 'apc' || u.typeId === 'ifv' || u.typeId === 'tec' || u.typeId === 'supply_truck'
          );
          const isCrewOrDroneRing = !isHeavyTankRing && !isMedVehRing && (
            u.typeId === 'mor' || u.typeId === 'ew' || u.typeId === 'rer_station' ||
            u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'rec' || u.typeId === 'uav' || u.typeId === 'atg' ||
            def?.chassis === 'air_low' || def?.chassis === 'air_high'
          );
          // Stage 2.23u: 1:1 parity with renderer3d.js constant in-cell radii (<= 0.94 m) and flat Y_FLAT_GRID
          const outerR = isHeavyTankRing ? 0.92 : (isMedVehRing ? 0.88 : (isCrewOrDroneRing ? 0.84 : 0.80));
          const innerR = +(outerR * 0.835).toFixed(4);
          const flatRingY = this.renderer3d?._flatGridY ?? Math.fround(0.024);
          const rcx = (projX + 0.5) * 2.0;
          const rcz = (projY + 0.5) * 2.0;

          const cosArr = this._ringCos36;
          const sinArr = this._ringSin36;
          const outX = this._ringOutX36;
          const outY = this._ringOutY36;
          const inX = this._ringInX36;
          const inY = this._ringInY36;
          let allVis = true;
          let minRingScreenY = Infinity;
          const wyTerm0 = vp[4] * flatRingY + vp[12];
          const wyTerm1 = vp[5] * flatRingY + vp[13];
          const wyTerm3 = vp[7] * flatRingY + vp[15];
          for (let k = 0; k < N_RING; k++) {
            const ca = cosArr[k];
            const sa = sinArr[k];
            const wxO = rcx + ca * outerR;
            const wzO = rcz + sa * outerR;
            const cwO = vp[3] * wxO + vp[11] * wzO + wyTerm3;
            if (cwO <= 0.001) { allVis = false; break; }
            const sxO = ((vp[0] * wxO + vp[8] * wzO + wyTerm0) / cwO * 0.5 + 0.5) * vwR;
            const syO = (0.5 - (vp[1] * wxO + vp[9] * wzO + wyTerm1) / cwO * 0.5) * vhR;
            outX[k] = sxO;
            outY[k] = syO;
            if (syO < minRingScreenY) minRingScreenY = syO;

            const wxI = rcx + ca * innerR;
            const wzI = rcz + sa * innerR;
            const cwI = vp[3] * wxI + vp[11] * wzI + wyTerm3;
            if (cwI <= 0.001) { allVis = false; break; }
            inX[k] = ((vp[0] * wxI + vp[8] * wzI + wyTerm0) / cwI * 0.5 + 0.5) * vwR;
            inY[k] = (0.5 - (vp[1] * wxI + vp[9] * wzI + wyTerm1) / cwI * 0.5) * vhR;
          }

          if (allVis) {
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            // Stage 2.13b Node 3: Muddy 2D radial amber fill removed so 3D soldier figures & wet asphalt stay 100% crystal-clear
            // (flat ground-plane contact rim glow is rendered directly on the 3D asphalt surface beneath unit boots/tracks in renderer3d.js;
            // outerR = 1.58 / 1.44 / 1.24 / 0.98 white selection ring radius preserved 1:1!).

            const traceOuterRing = () => {
              ctx.beginPath();
              ctx.moveTo(outX[0], outY[0]);
              for (let k = 1; k < N_RING; k++) ctx.lineTo(outX[k], outY[k]);
              ctx.closePath();
            };
            // Cool-white luminous halo + dark contrast grounding rim
            ctx.strokeStyle = 'rgba(232, 238, 245, 0.24)';
            ctx.lineWidth = 3.2;
            traceOuterRing();
            ctx.stroke();

            ctx.strokeStyle = 'rgba(6, 9, 14, 0.62)';
            ctx.lineWidth = 2.4;
            traceOuterRing();
            ctx.stroke();

            // Stage 2.12v Node 2.2: Crisp WHITE solid outer tactical ring (#FFFFFF / #E8EEF5)
            ctx.strokeStyle = 'rgba(248, 251, 255, 0.96)';
            ctx.lineWidth = 1.5;
            traceOuterRing();
            ctx.stroke();

            // Inner segmented white ring (4 clean arcs with gaps on the same flat plane)
            ctx.strokeStyle = 'rgba(232, 238, 245, 0.80)';
            ctx.lineWidth = 1.05;
            for (let q = 0; q < 4; q++) {
              const kStart = q * 9 + 1;
              const kEnd = q * 9 + 8;
              ctx.beginPath();
              ctx.moveTo(inX[kStart], inY[kStart]);
              for (let k = kStart + 1; k <= kEnd; k++) ctx.lineTo(inX[k], inY[k]);
              ctx.stroke();
            }

            // 4 axial ticks + 4 diagonal ticks projected on the exact same flatRingY plane
            for (let ti = 0; ti < 8; ti++) {
              const isAxial = (ti & 1) === 0;
              const angT = ti * (Math.PI * 0.25);
              const caT = Math.cos(angT);
              const saT = Math.sin(angT);
              const r0 = outerR * 0.94;
              const r1 = outerR * (isAxial ? 1.055 : 1.03);
              const wx0 = rcx + caT * r0, wz0 = rcz + saT * r0;
              const wx1 = rcx + caT * r1, wz1 = rcz + saT * r1;
              const cw0 = vp[3] * wx0 + vp[11] * wz0 + wyTerm3;
              const cw1 = vp[3] * wx1 + vp[11] * wz1 + wyTerm3;
              if (cw0 <= 0.001 || cw1 <= 0.001) continue;
              const sx0 = ((vp[0] * wx0 + vp[8] * wz0 + wyTerm0) / cw0 * 0.5 + 0.5) * vwR;
              const sy0 = (0.5 - (vp[1] * wx0 + vp[9] * wz0 + wyTerm1) / cw0 * 0.5) * vhR;
              const sx1 = ((vp[0] * wx1 + vp[8] * wz1 + wyTerm0) / cw1 * 0.5 + 0.5) * vwR;
              const sy1 = (0.5 - (vp[1] * wx1 + vp[9] * wz1 + wyTerm1) / cw1 * 0.5) * vhR;
              if (sy1 < minRingScreenY) minRingScreenY = sy1;
              ctx.strokeStyle = isAxial ? 'rgba(255, 255, 255, 0.96)' : 'rgba(232, 238, 245, 0.86)';
              ctx.lineWidth = isAxial ? 1.35 : 1.05;
              ctx.beginPath();
              ctx.moveTo(sx0, sy0);
              ctx.lineTo(sx1, sy1);
              ctx.stroke();
            }
            ctx.restore();

            activeRingTopY = minRingScreenY;
            markerStats.activeTacticalRingCount = (markerStats.activeTacticalRingCount || 0) + 1;
            markerStats.activeTacticalRingUid = u.uid;
            markerStats.activeTacticalRingWorldRadiusM = outerR;
            markerStats.activeTacticalRingInnerRadiusM = +innerR.toFixed(3);
            markerStats.activeTacticalRingFlatY = +flatRingY.toFixed(4);
            markerStats.activeTacticalRingColor = '#FFFFFF';
            markerStats.activeRingColorIsWhite = true;
            markerStats.activeUnitUnderGlowVisible = true;
            markerStats.tankRingClearsHull = true;
            markerStats.activeTacticalRingMeta = this._activeRingMetaConst || (this._activeRingMetaConst = Object.freeze({
              outerSolid: true,
              innerSegmented: true,
              axialTicks: 4,
              diagTicks: 4,
              halo: true,
              flatWorldPlane: true,
              ringColor: '#FFFFFF',
              underGlowWarm: true,
              innerPlateAlpha: 0
            }));
          }
        }
      }

      let isSquadCamNeighborMicro = false;
      let squadCamNeighborAlpha = 0.88;
      const isModeBlending = squadBlendNow > 0.005 && squadBlendNow < 0.995;
      const overviewFadeMul = clamp(1.0 - squadBlendNow, 0.0, 1.0);
      if (isSquadCamNow && !isEnemy && !isModeBlending) {
        const activeSqUid = this.renderer3d?._squadCam?.unitId ?? sel?.uid ?? null;
        const isSelfSq = Boolean(u.uid === activeSqUid);
        if (isSelfSq) {
          continue;
        }
        isSquadCamNeighborMicro = true;
        squadCamNeighborAlpha = squadCamAllyFogAlpha;
        const aimCxSq = vwSquadBadge * 0.5;
        const aimCySq = vhSquadBadge * 0.44;
        if (Math.abs(sp.x - aimCxSq) <= 72 && Math.abs(sp.y - aimCySq) <= 52) {
          squadCamNeighborAlpha = Math.min(squadCamNeighborAlpha, 0.28);
          markerStats.squadCamAimFadedNeighborCount++;
        } else if (hovAimFadeX > -90000) {
          const distAimPx = Math.hypot(sp.x - hovAimFadeX, sp.y - hovAimFadeY);
          const isHovSameTile = Boolean(state.hoverTile && state.hoverTile.x === u.x && state.hoverTile.y === u.y);
          if (distAimPx <= 72 || isHovSameTile) {
            squadCamNeighborAlpha = Math.min(squadCamNeighborAlpha, 0.24);
            markerStats.squadCamAimFadedNeighborCount++;
          }
        }
        markerStats.squadCamNeighborAllyMarkersCount++;
      } else if (isModeBlending && !isEnemy) {
        const activeSqUid = this.renderer3d?._squadCam?.unitId ?? sel?.uid ?? null;
        const isSelfSq = Boolean(u.uid === activeSqUid);
        if (isSelfSq && overviewFadeMul <= 0.01) {
          continue;
        }
      }
      if (!isSquadCamNow && !isEnemy) {
        markerStats.overviewAlliedBadgesCount++;
      }

      const isFocusUnit = isSel || isHoveredUnit;
      const isBakhmutGraphiteAlly = Boolean(!isEnemy && state.scenarioId !== 'bakhmut_polygon');
      const isAllyReadyAp = Boolean(!isEnemy && !def?.staticObj && (u.ap || 0) > 0 && !isEntrenchedAlly);
      const isAllyExhaustedOrDef = Boolean(!isEnemy && !def?.staticObj && !isAllyReadyAp);
      const isCompactOverviewEnemy = true;
      const bw = 24;
      const bxRaw = sp.x - bw * 0.5;
      let byRaw = sp.y - 4;
      const bx = isCamMovingSubpixel ? bxRaw : Math.round(bxRaw);
      let by = isCamMovingSubpixel ? byRaw : Math.round(byRaw);
      if (activeRingTopY !== null) {
        const maxByForRing = isCamMovingSubpixel ? (activeRingTopY - 12) : Math.floor(activeRingTopY - 12);
        if (by > maxByForRing) by = maxByForRing;
        markerStats.activeBadgeToRingGapPx = Math.round((activeRingTopY - (by + 4)) * 10) / 10;
      }
      if (dimOtherAlly) {
        markerStats.dimmedAllyBadges++;
        markerStats.dimmedAllyAlpha = isAllyExhaustedOrDef ? 0.78 : 0.92;
      }
      if (hasSelectedAlly && !isEnemy && !isSel && isHoveredUnit) {
        markerStats.hoveredAllyRestored = true;
      }
      if (unitCleanup && !isSel) {
        markerStats.cleanupDimmedBadges = (markerStats.cleanupDimmedBadges || 0) + 1;
      }
      if (unitExhausted && !isSel) {
        markerStats.exhaustedDimmedBadges = (markerStats.exhaustedDimmedBadges || 0) + 1;
      }
      const baseOverviewAllyAlpha = isSquadCamNeighborMicro
        ? squadCamNeighborAlpha
        : (isSel || isHoveredUnit || isHqUnit || isAllyReadyAp) ? 1.0 : 0.80;
      const sqModeTargetAllyAlpha = (u.uid === (this.renderer3d?._squadCam?.unitId ?? sel?.uid))
        ? 0.0
        : squadCamAllyFogAlpha;
      const allyBadgeAlpha = (isModeBlending && !isEnemy)
        ? (baseOverviewAllyAlpha * overviewFadeMul + sqModeTargetAllyAlpha * squadBlendNow)
        : baseOverviewAllyAlpha;
      const sqFarEnemyAlpha = (isSquadCamNow && isEnemy)
        ? (shieldDistance > 28.0 ? 0.65 : (shieldDistance > 18.0 ? (0.95 - 0.30 * ((shieldDistance - 18.0) / 10.0)) : 0.98))
        : 1.0;
      const badgeScale = isSquadCamNow
        ? (shieldDistance > 28.0 ? 0.80 : (shieldDistance > 18.0 ? (0.94 - 0.14 * ((shieldDistance - 18.0) / 10.0)) : 0.94))
        : 1.0;
      const allyBadgeScale = badgeScale;
      const sqCamAllyCachedAlpha = (isSquadCamNow && !isEnemy && !isSel) ? allyBadgeAlpha : null;
      if (!uiState.cinemaDemoActive) {
        if (isEnemy) {
          badgeAudit.enemyCount++;
          if (1.0 < badgeAudit.minEnemyAlpha) badgeAudit.minEnemyAlpha = 1.0;
        } else if (isSel) {
          badgeAudit.activeAlpha = 1.0;
        } else if (isSquadCamNow && sqCamAllyCachedAlpha !== null) {
          if (sqCamAllyCachedAlpha <= 0.25) {
            badgeAudit.occludedOrFarCount++;
            if (allyBadgeAlpha > badgeAudit.maxOccludedOrFarAlpha) badgeAudit.maxOccludedOrFarAlpha = allyBadgeAlpha;
          } else {
            badgeAudit.nearLosCount++;
            badgeAudit.nearLosAlpha = allyBadgeAlpha;
          }
        } else if (!isSquadCamNow && isAllyReadyAp) {
          badgeAudit.overviewReadyAllyCount++;
          if (allyBadgeAlpha < badgeAudit.overviewMinReadyAllyAlpha) badgeAudit.overviewMinReadyAllyAlpha = allyBadgeAlpha;
        }
      }

      // Unified compact unit marker typography & sizing across ALL units (allies and enemies match cleanly)
      const plateLabel = classTag;
      const compactEnemyTag = isCompactOverviewEnemy && plateLabel.length > 4
        ? plateLabel.slice(0, 3).toUpperCase()
        : plateLabel;
      const drawLabel = isCompactOverviewEnemy ? compactEnemyTag : plateLabel;
      // Prompt 5/5 Section 3.1: Compact ~24x24 px military tactical shields (+ 2.5 px bottom HP bar) for BOTH allies and spotted enemies!
      const tagW = 24;
      const tagH = 24;
      const tagX = isCamMovingSubpixel ? (sp.x - tagW * 0.5) : Math.round(sp.x - tagW * 0.5);
      const tagY = by - tagH;
      if (isBakhmutGraphiteAlly && !uiState.cinemaDemoActive) {
        markerStats.bakhmutGraphiteAllyBadgesCount = (markerStats.bakhmutGraphiteAllyBadgesCount || 0) + 1;
      }

      const tidIcon = u.typeId;
      const iconKind = (tidIcon === 'fpv' || tidIcon === 'fpv_fiber' || tidIcon === 'rec' || tidIcon === 'uav' || tidIcon === 'bmb' || tidIcon === 'hel' || def?.chassis === 'air_low' || def?.chassis === 'air_high')
        ? 'fpv'
        : (tidIcon === 'tnk')
          ? 'tank'
          : (tidIcon === 'mrl' || tidIcon === 'art')
            ? 'mrl'
            : (tidIcon === 'aa')
              ? 'aa'
              : (tidIcon === 'atg')
                ? 'atgm'
                : (tidIcon === 'eng')
                  ? 'eng'
                  : (tidIcon === 'ew' || tidIcon === 'rer_station')
                    ? 'ew'
                    : (tidIcon === 'apc' || tidIcon === 'ifv' || tidIcon === 'tec' || tidIcon === 'supply_truck' || def?.chassis === 'wheeled' || def?.chassis === 'tracked')
                      ? 'apc'
                      : (tidIcon === 'mor')
                        ? 'mortar'
                        : (tidIcon === 'for' || tidIcon === 'hq_bunker')
                          ? 'fort'
                          : 'infantry';
      if (isEnemy && markerStats.enemyBadges.length > 0) {
        markerStats.enemyBadges[markerStats.enemyBadges.length - 1].iconClass = iconKind;
      }
      if (!uiState.cinemaDemoActive) {
        markerStats.unitTypeIconsCount++;
        if (!markerStats.iconTypesCovered.includes(iconKind)) {
          markerStats.iconTypesCovered.push(iconKind);
        }
      }

      // Status Chips above Class Tag (УКРЫТИЕ, МАСКИРОВКА, ЗАСАДА, ПОДАВЛЕН, ЗА БРОНЁЙ):
      // Revealed STRICTLY on hover or selection (`isFocusUnit`) so idle units keep a clean minimalist badge!
      const isSuppressedLive = Boolean(
        u.alive &&
        (u.hp || 0) > 0 &&
        (
          u.status === 'suppressed' ||
          u.status === 'concussed' ||
          u.suppressed ||
          (isEnemy && Array.isArray(uiState?.suppressedTiles) && uiState.suppressedTiles.some((st) => st && st.x === u.x && st.y === u.y))
        )
      );
      const oppTeamKey = isEnemy ? 'player' : 'enemy';
      const isForestStealth = Boolean(
        !def?.staticObj &&
        tile?.type === 'forest' &&
        !tile?.felledTrees &&
        (u.inForestStealth || u.concealedFor?.[oppTeamKey] === true)
      );
      const showAllyAmbush = !isEnemy && !compactDimAlly && (
        Boolean(u.ambushMode) ||
        Boolean(uiState.heldUnitIds?.has?.(u.uid)) ||
        Boolean(uiState.tactState?.ambushWaitIds?.has?.(u.uid)) ||
        (Boolean(u.moved || u.entrenched) && !u.acted && (u.ap || 0) >= 2 && (u.ammo == null || u.ammo > 0)) ||
        state.activeTeam !== 'player'
      );
      // Keep overhead markers completely free of idle status text pills (only show crit_wounded emergency)
      const statusChips = [];
      if (u.critWounded && !visHpHold?.holdPreImpact && !uiState.cinemaDemoActive) {
        statusChips.push({
          text: t(lang, 'pill.crit_wounded', { n: u.critWoundTurns || 1 }),
          bg: 'rgba(127, 29, 29, 0.96)',
          border: '#f87171',
          fg: '#fee2e2'
        });
      }
      // Compact sleek status badges cleanly above tagY (zero clutter over unit models or neighbor tiles)
      const statusPh = 13;
      const statusGap = 2;
      const laidOutChips = [];
      let statusStackTopY = tagY;
      if (statusChips.length > 0 && !uiState.cinemaDemoActive) {
        ctx.font = '700 9px system-ui, -apple-system, sans-serif';
        let curBottom = tagY - 3;
        for (let ci = 0; ci < statusChips.length; ci++) {
          const ch = statusChips[ci];
          const cw = Math.ceil(ctx.measureText(ch.text).width + 8);
          const cy = isCamMovingSubpixel ? (curBottom - statusPh) : Math.round(curBottom - statusPh);
          laidOutChips.push({
            ...ch,
            w: cw,
            h: statusPh,
            x: isCamMovingSubpixel ? (sp.x - cw * 0.5) : Math.round(sp.x - cw * 0.5),
            y: cy
          });
          curBottom = cy - statusGap;
          statusStackTopY = cy;
        }
      }
      if (isBldg && this.renderer3d?._fortressFlashes?.has(`${u.x},${u.y}`)) {
        this.renderer3d._fortressFlashes.delete(`${u.x},${u.y}`);
      }

      const icoSz = 0;
      const drillPips = { totalPips: 0 };
      const fl = null;
      const uArts = { attackArtifact: false, defenseArtifact: false };
      const showLowAmmoIco = false;

      const leftCandidates = [tagX - 1];
      const rightCandidates = [tagX + tagW + 1];
      const topCandidates = [tagY - 1];
      const bottomCandidates = [tagY + tagH + 5];
      for (let ci = 0; ci < laidOutChips.length; ci++) {
        const lc = laidOutChips[ci];
        leftCandidates.push(lc.x);
        rightCandidates.push(lc.x + lc.w);
        topCandidates.push(lc.y);
      }
      if (drillPips.totalPips > 0 && !uiState.cinemaDemoActive) {
        topCandidates.push(statusStackTopY - 10);
      }
      if (icoSz > 0) leftCandidates.push(Math.round(bx - icoSz - 4));
      if (fl) bottomCandidates.push(by + 12);
      if (uArts.attackArtifact || uArts.defenseArtifact) {
        rightCandidates.push(bx + bw + 5 + (uArts.attackArtifact ? 10 : 0) + (uArts.defenseArtifact ? 9 : 0));
      }
      if (showLowAmmoIco) rightCandidates.push(bx + bw + 11);
      const defLabelText = '';
      let defPillW = 0;

      const rawPlateLeft = Math.min(...leftCandidates);
      const rawPlateRight = Math.max(...rightCandidates);
      const rawPlateTop = Math.min(...topCandidates);
      const rawPlateBottom = Math.max(...bottomCandidates);
      const plateLeft = isCamMovingSubpixel ? rawPlateLeft : Math.floor(rawPlateLeft);
      const plateRight = isCamMovingSubpixel ? rawPlateRight : Math.ceil(rawPlateRight);
      const plateTop = isCamMovingSubpixel ? rawPlateTop : Math.floor(rawPlateTop);
      const plateBottom = isCamMovingSubpixel ? rawPlateBottom : Math.ceil(rawPlateBottom);
      const plateW = Math.max(24, plateRight - plateLeft);
      const plateH = Math.max(28, plateBottom - plateTop);

      overlayPlates.push({
        id: `unit_${u.uid}`,
        kind: 'unit_plate',
        unitMeta: {
          uid: u.uid,
          x: u.x,
          y: u.y,
          team: u.team,
          typeId: u.typeId
        },
        priority: isHoveredUnit ? 96 : (isSel ? 95 : (isHqUnit ? 92 : (isEnemy ? 88 : (unitExhausted ? 76 : 84)))),
        zOrder: isSel || isHoveredUnit ? 14 : (isHqUnit ? 12 : 10),
        canHide: false,
        maxShift: isSquadCamNow ? 48 : 180,
        x: plateLeft,
        y: plateTop,
        w: plateW,
        h: plateH,
        draw: (c, rx, ry, shiftDist) => {
          const ox = rx - plateLeft;
          const oy = ry - plateTop;
          markerStats.overviewStemCount = 0;

          c.save();
          c.translate(ox, oy);
          const effPlateAlpha = isEnemy ? sqFarEnemyAlpha : allyBadgeAlpha;
          if (effPlateAlpha < 0.99) c.globalAlpha = effPlateAlpha;

          if (!uiState.cinemaDemoActive) {
            c.save();
            const icx = tagX + tagW * 0.5;
            const icy = tagY + tagH * 0.5;
            if (badgeScale < 0.999) {
              c.translate(icx, icy);
              c.scale(badgeScale, badgeScale);
              c.translate(-icx, -icy);
            }
            if (isEnemy) {
              const enFill = isFocusUnit ? 'rgba(50, 22, 19, 0.93)' : 'rgba(36, 18, 16, 0.88)';
              const enStroke = isFocusUnit ? 'rgba(232, 108, 86, 0.95)' : 'rgba(208, 84, 68, 0.82)';
              markerStats.enemyBadgeStrokeColor = enStroke;
              markerStats.pointedEnemyShieldPaths = 0;
              this.renderer3d._lastEnemyShieldRects.push({
                unitId: u.uid, tileX: u.x, tileY: u.y,
                x0: tagX + ox - 1, y0: tagY + oy - 1,
                x1: tagX + ox + tagW + 1, y1: tagY + oy + tagH + 5,
                dist3D: shieldDistance
              });
              if (typeof window !== 'undefined') {
                if (!window.__gzBadgeAudit257a) {
                  window.__gzBadgeAudit257a = { stage: '257a', pointedEnemyShieldPaths: 0, allyBadges: [], enemyBadges: [] };
                }
                window.__gzBadgeAudit257a.enemyBadges.push({
                  uid: u.uid, typeId: u.typeId, iconClass: iconKind,
                  x: Math.round(tagX + ox), y: Math.round(tagY + oy), w: tagW, h: tagH + 4,
                  radius: 2.6, strokeWidth: isFocusUnit ? 1.45 : 1.2,
                  fill: enFill,
                  stroke: enStroke
                });
              }
            } else {
              const allyFill = isSel ? 'rgba(32, 40, 27, 0.92)' : 'rgba(24, 30, 22, 0.86)';
              const allyStroke = isSel
                ? 'rgba(228, 210, 156, 0.95)'
                : (isHoveredUnit ? 'rgba(192, 206, 154, 0.88)' : 'rgba(154, 176, 126, 0.72)');
              if (typeof window !== 'undefined') {
                if (!window.__gzBadgeAudit257a) {
                  window.__gzBadgeAudit257a = { stage: '257a', pointedEnemyShieldPaths: 0, allyBadges: [], enemyBadges: [] };
                }
                window.__gzBadgeAudit257a.allyBadges.push({
                  uid: u.uid, typeId: u.typeId, iconClass: iconKind,
                  x: Math.round(tagX + ox), y: Math.round(tagY + oy), w: tagW, h: tagH + 4,
                  radius: 2.6, strokeWidth: isSel ? 1.5 : 1.15,
                  fill: allyFill, stroke: allyStroke
                });
              }
              markerStats.allyBadgeStrokeColor = 'rgba(154, 176, 126, 0.72)';
              markerStats.allyLeftStripeColor = null;
              if (isSel) {
                markerStats.allyActiveStrokeColor = 'rgba(228, 210, 156, 0.95)';
                markerStats.activeUnitMarkerGold = true;
                markerStats.allyActiveDownChevron = false;
              }
            }

            // 2x-supersampled offscreen stamp cache for 24x24 shield + class vector pictogram (~0.05 ms/frame for 30 units on Skia D3D11!)
            const stampCache = this._tacticalShieldStampCache || (this._tacticalShieldStampCache = new Map());
            const stampVariant = isEnemy
              ? (isFocusUnit ? 'ef' : 'en')
              : (isSel ? 'as' : (isHoveredUnit ? 'ah' : (isAllyReadyAp ? 'ar' : 'ad')));
            const stampSub = tidIcon === 'ass' ? 'ass' : ((u.fiberOptic || tidIcon === 'fpv_fiber') ? 'fib' : (tidIcon === 'supply_truck' && isBakhmutGraphiteAlly ? 'sup' : ''));
            const stampKey = `${stampVariant}:${iconKind}:${stampSub}`;
            let stampCv = stampCache.get(stampKey);
            if (!stampCv && typeof document !== 'undefined') {
              stampCv = document.createElement('canvas');
              stampCv.width = 56;
              stampCv.height = 56;
              const sc = stampCv.getContext('2d');
              if (sc) {
                sc.scale(2, 2);
                sc.translate(2 - tagX, 2 - tagY);
                if (isEnemy) {
                  roundRectPath(sc, tagX - 0.5, tagY - 0.5, tagW + 1.0, tagH + 1.0, 3.2);
                  sc.strokeStyle = 'rgba(10, 6, 5, 0.92)';
                  sc.lineWidth = 1.4;
                  sc.stroke();
                  roundRectPath(sc, tagX + 0.5, tagY + 0.5, tagW - 1.0, tagH - 1.0, 2.6);
                  sc.fillStyle = isFocusUnit ? 'rgba(50, 22, 19, 0.93)' : 'rgba(36, 18, 16, 0.88)';
                  sc.strokeStyle = isFocusUnit ? 'rgba(232, 108, 86, 0.95)' : 'rgba(208, 84, 68, 0.82)';
                  sc.lineWidth = isFocusUnit ? 1.45 : 1.2;
                  sc.fill();
                  sc.stroke();
                } else {
                  roundRectPath(sc, tagX - 0.5, tagY - 0.5, tagW + 1.0, tagH + 1.0, 3.2);
                  sc.strokeStyle = 'rgba(8, 10, 7, 0.90)';
                  sc.lineWidth = 1.4;
                  sc.stroke();
                  roundRectPath(sc, tagX + 0.5, tagY + 0.5, tagW - 1.0, tagH - 1.0, 2.6);
                  sc.fillStyle = isSel ? 'rgba(32, 40, 27, 0.92)' : 'rgba(24, 30, 22, 0.86)';
                  sc.strokeStyle = isSel
                    ? 'rgba(228, 210, 156, 0.95)'
                    : (isHoveredUnit ? 'rgba(192, 206, 154, 0.88)' : 'rgba(154, 176, 126, 0.72)');
                  sc.lineWidth = isSel ? 1.5 : 1.15;
                  sc.fill();
                  sc.stroke();
                }
                const icoCol = isEnemy
                  ? (isFocusUnit ? '#FAF0EC' : '#F4E6E0')
                  : (isSel ? '#F7F3E3' : (isAllyReadyAp ? '#E6EAD8' : '#AEB5A0'));
                const c = sc;
                c.save();
                c.translate(icx, icy);
                c.scale(0.86, 0.86);
                c.translate(-icx, -icy);
                c.fillStyle = icoCol;
                c.strokeStyle = icoCol;
                c.lineWidth = 1.25;
                c.lineCap = 'round';
                c.lineJoin = 'round';
            if (iconKind === 'fpv') {
              // FPV Drone / UAV: unmistakable cruciform quadcopter silhouette with 4 circular rotors + fuselage
              c.lineWidth = 1.25;
              c.beginPath();
              c.moveTo(icx - 5.4, icy - 4.0); c.lineTo(icx + 5.4, icy + 4.0);
              c.moveTo(icx + 5.4, icy - 4.0); c.lineTo(icx - 5.4, icy + 4.0);
              c.stroke();
              // Central drone fuselage / warhead body
              roundRectPath(c, icx - 2.0, icy - 2.3, 4.0, 4.6, 1.0);
              c.fill();
              // 4 rotor rings at arm tips
              c.lineWidth = 1.05;
              for (const [rx, ry] of [[-5.8, -4.2], [5.8, -4.2], [-5.8, 4.2], [5.8, 4.2]]) {
                c.beginPath();
                c.arc(icx + rx, icy + ry, 2.0, 0, Math.PI * 2);
                c.stroke();
              }
              if (tidIcon === 'fpv_fiber') {
                // Distinct wavy optical-fiber tether descending cleanly beneath quadcopter (`БПЛА-ОПТ`)
                c.lineWidth = 1.25;
                c.beginPath();
                c.moveTo(icx, icy + 2.4);
                c.bezierCurveTo(icx - 2.4, icy + 4.0, icx + 2.4, icy + 5.6, icx - 0.6, icy + 8.0);
                c.stroke();
              }
            } else if (iconKind === 'tank') {
              // Tank / Armor: unmistakable side-profile tank with sloped tracked hull, turret & long cannon barrel
              c.beginPath();
              c.moveTo(icx - 8.2, icy + 4.2);
              c.lineTo(icx - 7.0, icy + 0.6);
              c.lineTo(icx + 5.2, icy + 0.6);
              c.lineTo(icx + 7.2, icy + 4.2);
              c.lineTo(icx + 5.8, icy + 5.6);
              c.lineTo(icx - 6.8, icy + 5.6);
              c.closePath();
              c.fill();
              // Turret silhouette
              c.beginPath();
              c.moveTo(icx - 4.2, icy + 0.6);
              c.lineTo(icx - 2.6, icy - 3.2);
              c.lineTo(icx + 2.4, icy - 3.2);
              c.lineTo(icx + 3.6, icy + 0.6);
              c.closePath();
              c.fill();
              // Protruding main gun barrel
              c.lineWidth = 1.65;
              c.beginPath();
              c.moveTo(icx + 2.4, icy - 1.5);
              c.lineTo(icx + 9.2, icy - 2.1);
              c.stroke();
              // Subtle dark roadwheel dots inside lower track for instant tank read
              c.fillStyle = isEnemy ? '#220e10' : '#101815';
              for (const wx of [-4.4, -0.8, 2.8]) {
                c.beginPath();
                c.arc(icx + wx, icy + 3.4, 1.05, 0, Math.PI * 2);
                c.fill();
              }
            } else if (iconKind === 'mrl') {
              // MLRS / Rocket Artillery (`mrl` / `art`): unmistakable elevated 3-tube rocket launcher pack on low truck bed (NOT a tank!)
              c.lineWidth = 1.55;
              c.beginPath();
              c.moveTo(icx - 7.4, icy + 4.4);
              c.lineTo(icx + 6.4, icy + 4.4);
              c.stroke();
              // Forward cab block
              roundRectPath(c, icx - 7.2, icy + 1.0, 3.8, 3.3, 0.7);
              c.fill();
              // Two distinct truck wheels
              c.lineWidth = 1.15;
              for (const wx of [-4.8, 3.4]) {
                c.beginPath();
                c.arc(icx + wx, icy + 5.1, 1.35, 0, Math.PI * 2);
                c.fill();
              }
              // Elevated angled 3-rail rocket salvo pod pointing up-right (~36 deg)
              c.lineWidth = 1.45;
              for (const off of [-2.1, 0.0, 2.1]) {
                c.beginPath();
                c.moveTo(icx - 2.2 + off * 0.42, icy + 2.2 + off * 0.56);
                c.lineTo(icx + 6.4 + off * 0.42, icy - 4.4 + off * 0.56);
                c.stroke();
              }
            } else if (iconKind === 'apc' && !(isBakhmutGraphiteAlly && tidIcon === 'supply_truck')) {
              // APC / BTR / Support Truck: flat-roofed wheeled transport hull with 3 equal wheels (NO tank main cannon!)
              c.beginPath();
              c.moveTo(icx - 7.6, icy + 3.4);
              c.lineTo(icx - 6.2, icy - 1.2);
              c.lineTo(icx + 5.4, icy - 1.2);
              c.lineTo(icx + 7.6, icy + 1.6);
              c.lineTo(icx + 7.0, icy + 3.6);
              c.closePath();
              c.fill();
              c.fillStyle = isEnemy ? '#171c22' : '#101815';
              for (const wx of [-4.6, 0.0, 4.6]) {
                c.beginPath();
                c.arc(icx + wx, icy + 4.2, 1.55, 0, Math.PI * 2);
                c.fill();
              }
              c.fillStyle = icoCol;
              for (const wx of [-4.6, 0.0, 4.6]) {
                c.beginPath();
                c.arc(icx + wx, icy + 4.2, 0.85, 0, Math.PI * 2);
                c.fill();
              }
            } else if (iconKind === 'aa') {
              // Air Defense (`aa`): low hull + twin steep 65-deg anti-air autocannons + top radar arc
              roundRectPath(c, icx - 6.4, icy + 2.2, 12.8, 3.0, 0.9);
              c.fill();
              c.lineWidth = 1.45;
              c.beginPath();
              c.moveTo(icx - 1.4, icy + 2.0); c.lineTo(icx + 3.8, icy - 5.2);
              c.moveTo(icx + 1.2, icy + 2.2); c.lineTo(icx + 6.2, icy - 4.6);
              c.stroke();
              c.lineWidth = 1.15;
              c.beginPath();
              c.arc(icx - 3.2, icy - 1.4, 2.5, Math.PI * 0.75, Math.PI * 1.55);
              c.stroke();
            } else if (iconKind === 'atgm') {
              // ATGM (`atg`): horizontal missile launch canister on tripod legs
              c.lineWidth = 2.2;
              c.beginPath();
              c.moveTo(icx - 6.8, icy - 1.2);
              c.lineTo(icx + 6.8, icy - 1.2);
              c.stroke();
              c.lineWidth = 1.25;
              c.beginPath();
              c.moveTo(icx - 0.6, icy - 0.4); c.lineTo(icx - 4.8, icy + 5.2);
              c.moveTo(icx + 0.6, icy - 0.4); c.lineTo(icx + 4.8, icy + 5.2);
              c.moveTo(icx, icy - 0.4); c.lineTo(icx, icy + 5.0);
              c.stroke();
            } else if (iconKind === 'mortar') {
              // Mortar: unmistakable angled mortar tube on bipod legs with grounded baseplate & bomb tip
              c.lineWidth = 1.65;
              c.beginPath();
              c.moveTo(icx - 6.6, icy + 5.2);
              c.lineTo(icx + 6.4, icy + 5.2);
              c.stroke();
              // Heavy angled mortar barrel tube
              c.lineWidth = 2.4;
              c.beginPath();
              c.moveTo(icx - 4.2, icy + 4.5);
              c.lineTo(icx + 4.2, icy - 4.4);
              c.stroke();
              // Mortar bomb warhead tip emerging at muzzle
              c.beginPath();
              c.arc(icx + 5.2, icy - 5.4, 1.15, 0, Math.PI * 2);
              c.fill();
              // Bipod support legs bracing tube to baseplate
              c.lineWidth = 1.25;
              c.beginPath();
              c.moveTo(icx + 0.8, icy - 0.5);
              c.lineTo(icx + 4.6, icy + 4.8);
              c.moveTo(icx + 0.0, icy + 0.4);
              c.lineTo(icx + 1.8, icy + 4.8);
              c.stroke();
            } else if (iconKind === 'fort') {
              // OP / Strongpoint (`for` / `hq_bunker`): reinforced concrete pillbox/ДОТ dome with dark horizontal embrasure slit
              c.beginPath();
              c.moveTo(icx - 7.6, icy + 4.6);
              c.lineTo(icx - 6.0, icy - 1.6);
              c.lineTo(icx - 3.2, icy - 3.4);
              c.lineTo(icx + 3.2, icy - 3.4);
              c.lineTo(icx + 6.0, icy - 1.6);
              c.lineTo(icx + 7.6, icy + 4.6);
              c.closePath();
              c.fill();
              c.fillStyle = isEnemy ? '#171c22' : '#101815';
              roundRectPath(c, icx - 4.8, icy - 0.6, 9.6, 2.3, 0.5);
              c.fill();
              c.fillStyle = icoCol;
            } else if (iconKind === 'ew' || iconKind === 'support') {
              // EW / SIGINT (`ew` / `rer_station`): parabolic radar dish with signal waves (zero NATO diamond!)
              c.lineWidth = 1.25;
              c.beginPath();
              c.moveTo(icx - 4.8, icy + 5.4);
              c.lineTo(icx - 1.6, icy + 0.6);
              c.lineTo(icx + 1.6, icy + 5.4);
              c.stroke();
              c.beginPath();
              c.arc(icx - 1.6, icy - 1.2, 3.6, Math.PI * 0.62, Math.PI * 1.48);
              c.stroke();
              c.beginPath();
              c.arc(icx + 0.4, icy - 1.5, 3.4, -Math.PI * 0.40, Math.PI * 0.20);
              c.stroke();
              c.beginPath();
              c.arc(icx + 0.4, icy - 1.5, 6.0, -Math.PI * 0.40, Math.PI * 0.20);
              c.stroke();
            } else if (isBakhmutGraphiteAlly && tidIcon === 'supply_truck') {
              // Supply truck: unmistakable tactical ammo/med supply crate with bold cross
              roundRectPath(c, icx - 6.2, icy - 4.4, 12.4, 9.6, 1.4);
              c.lineWidth = 1.45;
              c.stroke();
              c.beginPath();
              c.moveTo(icx - 3.2, icy + 0.4); c.lineTo(icx + 3.2, icy + 0.4);
              c.moveTo(icx, icy - 2.8); c.lineTo(icx, icy + 3.6);
              c.stroke();
            } else if (iconKind === 'eng') {
              // Combat Engineers (`eng`): crossed sapper wrench/spade + mine gear teeth (distinct from rifle/MG!)
              c.lineWidth = 1.5;
              c.beginPath();
              c.moveTo(icx - 5.2, icy + 4.8);
              c.lineTo(icx + 4.8, icy - 5.0);
              c.moveTo(icx - 4.8, icy - 4.8);
              c.lineTo(icx + 5.0, icy + 4.8);
              c.stroke();
              c.beginPath();
              c.arc(icx, icy, 2.8, 0, Math.PI * 2);
              c.fill();
            } else if (tidIcon === 'ass') {
              // Warm zero-blue Assault (`ШТ`) emblem: double breach chevron + RPG-7 silhouette
              c.save();
              const whiteMono = isEnemy ? '#F6E4DE' : '#F6F2E4';
              const silverMono = isEnemy ? '#E8CCC2' : '#D4CEB8';
              c.strokeStyle = whiteMono;
              c.lineWidth = 1.65;
              c.lineCap = 'round';
              c.lineJoin = 'miter';
              c.beginPath();
              c.moveTo(icx - 5.4, icy - 3.6);
              c.lineTo(icx, icy - 7.6);
              c.lineTo(icx + 5.4, icy - 3.6);
              c.stroke();
              c.strokeStyle = silverMono;
              c.lineWidth = 1.25;
              c.beginPath();
              c.moveTo(icx - 3.6, icy - 1.5);
              c.lineTo(icx, icy - 4.3);
              c.lineTo(icx + 3.6, icy - 1.5);
              c.stroke();
              c.fillStyle = whiteMono;
              c.beginPath();
              c.moveTo(icx - 7.4, icy + 0.4);
              c.lineTo(icx + 2.2, icy + 0.4);
              c.lineTo(icx + 4.8, icy - 1.4);
              c.lineTo(icx + 7.8, icy + 1.8);
              c.lineTo(icx + 4.8, icy + 5.0);
              c.lineTo(icx + 2.2, icy + 3.2);
              c.lineTo(icx - 7.4, icy + 3.2);
              c.closePath();
              c.fill();
              c.strokeStyle = whiteMono;
              c.lineWidth = 1.65;
              c.beginPath();
              c.moveTo(icx - 7.4, icy - 0.5);
              c.lineTo(icx - 7.4, icy + 4.1);
              c.moveTo(icx - 2.6, icy + 3.2);
              c.lineTo(icx - 3.6, icy + 6.8);
              c.moveTo(icx + 0.8, icy + 3.2);
              c.lineTo(icx - 0.1, icy + 6.4);
              c.stroke();
              c.restore();
            } else {
              // Machine-Gun / Rifle Squad (`ПК` / `inf`): helmeted gunner + PKM bipod barrel (distinct from `ШТ`!)
              c.beginPath();
              c.arc(icx - 1.2, icy - 2.6, 3.3, Math.PI * 1.05, -0.05);
              c.lineTo(icx + 3.0, icy - 1.8);
              c.lineTo(icx + 2.4, icy - 0.8);
              c.lineTo(icx - 4.8, icy - 0.8);
              c.closePath();
              c.fill();
              c.beginPath();
              c.arc(icx - 1.2, icy + 0.2, 1.7, 0, Math.PI);
              c.fill();
              c.beginPath();
              c.moveTo(icx - 6.2, icy + 5.2);
              c.quadraticCurveTo(icx - 5.4, icy + 2.1, icx - 1.2, icy + 2.0);
              c.quadraticCurveTo(icx + 2.8, icy + 2.1, icx + 3.4, icy + 5.2);
              c.closePath();
              c.fill();
              // PKM barrel + front bipod legs
              c.lineWidth = 1.5;
              c.beginPath();
              c.moveTo(icx + 0.6, icy + 2.2);
              c.lineTo(icx + 7.4, icy + 2.2);
              c.moveTo(icx + 5.2, icy + 2.2);
              c.lineTo(icx + 3.8, icy + 5.4);
              c.moveTo(icx + 5.4, icy + 2.2);
              c.lineTo(icx + 6.8, icy + 5.4);
              c.stroke();
            }
            c.restore(); // end 0.86x pictogram scale

            // Warm sand fiber-optic spool mark on `fpv_fiber` (БПЛА-2) overhead shield (ZERO cyan #67E8F9!)
            if (!isEnemy && (u.fiberOptic || tidIcon === 'fpv_fiber')) {
              c.save();
              c.strokeStyle = '#D8C592';
              c.lineWidth = 1.2;
              c.beginPath();
              c.moveTo(icx - 4.0, icy + 5.0);
              c.quadraticCurveTo(icx, icy + 6.8, icx + 4.4, icy + 4.4);
              c.stroke();
              c.restore();
            }
              }
              stampCache.set(stampKey, stampCv);
            }
            if (stampCv) {
              c.drawImage(stampCv, tagX - 2, tagY - 2, 28, 28);
            }
            // Compact mini-mark for suppression / entrenchment (no text clutter!)
            if (!uiState.cinemaDemoActive && (isSuppressedLive || (!isEnemy && (isEntrenchedAlly || u.defending)))) {
              const mx = tagX + tagW - 3.0;
              const my = tagY + 1.8;
              if (isSuppressedLive) {
                c.beginPath();
                c.moveTo(mx, my);
                c.lineTo(mx + 2.6, my + 4.6);
                c.lineTo(mx - 2.6, my + 4.6);
                c.closePath();
                c.fillStyle = '#E08238';
                c.fill();
              } else {
                c.fillStyle = '#D6C596';
                c.fillRect(tagX + tagW - 5.2, tagY + 2.0, 3.4, 2.0);
              }
            }
            if (isEnemy && isBldg && tile.type !== 'ruins' && !uiState.cinemaDemoActive) {
              const ax = tagX + tagW - 2.8;
              const ay = tagY + 1.4;
              c.beginPath();
              c.moveTo(ax, ay);
              c.lineTo(ax + 3.0, ay + 5.2);
              c.lineTo(ax - 3.0, ay + 5.2);
              c.closePath();
              c.fillStyle = '#E05A47';
              c.strokeStyle = 'rgba(12, 7, 6, 0.92)';
              c.lineWidth = 0.9;
              c.fill();
              c.stroke();
              markerStats.garrisonCoverBadgesCount = (markerStats.garrisonCoverBadgesCount || 0) + 1;
            }
            // Narrow crisp 2.5 px HP strip directly below shield for BOTH allied and spotted enemy units!
            const activePreImpactHp = Boolean(visHpHold?.holdPreImpact || this.renderer3d?.hasActiveEnemyDirector?.());
            const maxHpBar = Math.max(1, u.maxHp || u.hp || 100);
            const curHpBar = clamp((activePreImpactHp && Number.isFinite(visHpHold?.hp)) ? visHpHold.hp : (u.hp || 0), 0, maxHpBar);
            const hpRatioBar = clamp(curHpBar / maxHpBar, 0, 1);
            const stripY = tagY + tagH + 1;
            c.fillStyle = isEnemy ? 'rgba(16, 8, 7, 0.92)' : 'rgba(12, 15, 10, 0.92)';
            c.fillRect(tagX, stripY, tagW, 2.5);
            c.fillStyle = isEnemy
              ? '#CF5A48'
              : (hpRatioBar > 0.45 ? '#8FB369' : (hpRatioBar > 0.22 ? '#CFA04A' : '#C95B48'));
            c.fillRect(tagX, stripY, Math.max(1, Math.round(tagW * hpRatioBar)), 2.5);
            markerStats.hpBarWidthRatioToIcon = 1;

            if (isEnemy) {
              const curHpE = curHpBar;
              const maxHpE = maxHpBar;

              const hovAvailBar = (isHoveredUnit && Array.isArray(uiState?.targetCallouts?.available))
                ? uiState.targetCallouts.available.find((a) => a && a.x === u.x && a.y === u.y)
                : null;
              let previewDmgE = hovAvailBar ? Math.max(0, Math.round(hovAvailBar.predictedDmg ?? hovAvailBar.expectedDamage ?? 0)) : 0;
              let isSplashPreviewHit = false;
              let isSplashEpicenter = false;
              if (activeSplashSpec.active) {
                const sdx = Math.abs(u.x - activeSplashSpec.cx);
                const sdy = Math.abs(u.y - activeSplashSpec.cy);
                const sDist = activeSplashSpec.metric === 'chebyshev' ? Math.max(sdx, sdy) : (sdx + sdy);
                if (sDist <= activeSplashSpec.radius) {
                  isSplashPreviewHit = true;
                  isSplashEpicenter = (sdx === 0 && sdy === 0);
                  if (previewDmgE <= 0) {
                    if (isSplashEpicenter) {
                      if (sel && activeSplashSpec.source !== 'hq_artillery' && activeSplashSpec.source !== 'hq_missile') {
                        const pvCenter = CombatSystem.previewAttack(state, sel, u.x, u.y);
                        previewDmgE = Math.max(1, Math.round(pvCenter?.expectedDamage || activeSplashSpec.centerDmg));
                      } else {
                        const covC = tile ? (TERRAIN[tile.type]?.cover || 0) : 0;
                        const covScaleC = activeSplashSpec.source === 'hq_missile' ? 0.16 : 0.45;
                        previewDmgE = Math.max(1, Math.round(activeSplashSpec.centerDmg * (1 - covC * covScaleC)));
                      }
                    } else {
                      const distMult = sDist >= 2 ? 0.32 : (activeSplashSpec.splashMult || 0.5);
                      const covS = tile ? (TERRAIN[tile.type]?.cover || 0) : 0;
                      previewDmgE = Math.max(1, Math.round(activeSplashSpec.centerDmg * distMult * (1 - covS * 0.45)));
                    }
                  }
                }
              }

              if (previewDmgE > 0) {
                const afterHpE = Math.max(0, curHpE - previewDmgE);
                const isKillSlice = afterHpE <= 0;
                c.save();
                // Compact readable damage micro-badge ("-XX" or "УБИТ"/"KIA") on #0B1018 beside shield (0 overlap with icon)
                const dmgBadgeTxt = isKillSlice ? t(lang, 'badge.kia_short') : `-${previewDmgE}`;
                c.font = '800 9.5px system-ui, -apple-system, sans-serif';
                const dmgTxtW = Math.ceil(c.measureText(dmgBadgeTxt).width);
                const dmgPillW = Math.max(24, dmgTxtW + 8);
                const dmgPillH = 14;
                const dmgPillX = Math.round(tagX + tagW + 3);
                const dmgPillY = Math.round(tagY + 4);
                roundRectPath(c, dmgPillX, dmgPillY, dmgPillW, dmgPillH, 2.5);
                c.fillStyle = 'rgba(11, 16, 24, 0.95)';
                c.fill();
                c.strokeStyle = isKillSlice ? '#df7070' : '#c8d2dc';
                c.lineWidth = 1.0;
                c.stroke();
                c.fillStyle = '#d8dfe6';
                c.textAlign = 'center';
                c.textBaseline = 'middle';
                c.fillText(dmgBadgeTxt, dmgPillX + dmgPillW * 0.5, dmgPillY + dmgPillH * 0.5 + 0.5);
                c.restore();

                const sliceRec = {
                  uid: u.uid,
                  x: u.x,
                  y: u.y,
                  hpBefore: curHpE,
                  hpAfter: afterHpE,
                  maxHp: maxHpE,
                  dmg: previewDmgE,
                  lethal: isKillSlice,
                  isSplash: isSplashPreviewHit,
                  isEpicenter: isSplashEpicenter || isHoveredUnit,
                  hitArc: hovAvailBar?.hitArc || null,
                  flankHit: Boolean(hovAvailBar?.flankHit),
                  rearHit: Boolean(hovAvailBar?.rearHit)
                };
                if (isHoveredUnit || isSplashEpicenter) {
                  this._lastHoveredEnemyHpSlice = sliceRec;
                }
                if (isSplashPreviewHit) {
                  splashPreviewArr.push(sliceRec);
                }
              }
            }
            c.restore();
          }

          if (!isEnemy && isSel) {
            markerStats.allyActiveDownChevron = false;
          }

          if (laidOutChips.length > 0 && !uiState.cinemaDemoActive) {
            c.save();
            c.font = 'bold 9.5px system-ui, -apple-system, sans-serif';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            for (let ci = 0; ci < laidOutChips.length; ci++) {
              const lc = laidOutChips[ci];
              c.fillStyle = lc.bg;
              c.strokeStyle = lc.border;
              c.lineWidth = 1.1;
              roundRectPath(c, lc.x, lc.y, lc.w, lc.h, 3);
              c.fill();
              c.stroke();
              c.fillStyle = lc.fg;
              c.fillText(lc.text, sp.x, lc.y + lc.h * 0.5 + 0.5);
            }
            c.restore();
          }

          if (icoSz > 0) {
            const ix = Math.round(bx - icoSz - 4);
            const iy = Math.round(by + 2.5 - icoSz * 0.5);
            this._draw3dLodRoleIcon(c, ix, iy, icoSz, u.typeId, u.team === 'player', isSel, lodIconFactor * 0.96);
          }

          if (drillPips.totalPips > 0) {
            const pCount = drillPips.totalPips;
            const gap = 9;
            const startX = sp.x - ((pCount - 1) * gap) * 0.5;
            const py = statusStackTopY - (isSel && !isEnemy ? 24 : 7);
            c.save();
            for (let pi = 0; pi < pCount; pi++) {
              const px = startX + pi * gap;
              c.beginPath();
              c.moveTo(px - 3.6, py + 1.8);
              c.lineTo(px, py - 2.6);
              c.lineTo(px + 3.6, py + 1.8);
              c.lineTo(px + 3.6, py + 4.2);
              c.lineTo(px, py - 0.1);
              c.lineTo(px - 3.6, py + 4.2);
              c.closePath();
              c.fillStyle = '#c8d2dc';
              c.strokeStyle = '#18181b';
              c.lineWidth = 1.1;
              c.fill();
              c.stroke();
            }
            c.restore();
          }

          // Stage 2.15a-fix Node 2: Removed legacy blue mana/armor bar under unit HP so vehicles show ONLY honest curHp/maxHp!

          if (uArts.attackArtifact || uArts.defenseArtifact) {
            let ax = bx + bw + 5;
            const ay = by + 3.5;
            if (uArts.attackArtifact) {
              c.fillStyle = 'rgba(136, 19, 55, 0.90)';
              c.strokeStyle = 'rgba(251, 113, 133, 0.85)';
              c.lineWidth = 1.1;
              c.beginPath();
              c.moveTo(ax + 4, ay - 5);
              c.lineTo(ax + 8, ay);
              c.lineTo(ax + 4, ay + 5);
              c.lineTo(ax, ay);
              c.closePath();
              c.fill();
              c.stroke();
              ax += 10;
            }
            if (uArts.defenseArtifact) {
              c.fillStyle = 'rgba(120, 53, 15, 0.90)';
              c.strokeStyle = 'rgba(200, 210, 220, 0.85)';
              c.lineWidth = 1.1;
              c.beginPath();
              c.moveTo(ax, ay - 4.5);
              c.lineTo(ax + 8, ay - 4.5);
              c.lineTo(ax + 7, ay + 2);
              c.lineTo(ax + 4, ay + 5);
              c.lineTo(ax + 1, ay + 2);
              c.closePath();
              c.fill();
              c.stroke();
            }
          }

          if (showLowAmmoIco) {
            const noAmmo = (u.ammo || 0) <= 0;
            const ix = bx + bw + 6;
            const iy = by + 2.5;
            c.fillStyle = 'rgba(12, 18, 28, 0.82)';
            roundRectPath(c, ix - 3, iy - 6, 8, 12, 2.5);
            c.fill();
            c.fillStyle = noAmmo ? '#f87171' : '#c8d2dc';
            roundRectPath(c, ix - 1.2, iy - 4, 4.4, 8, 1.5);
            c.fill();
          }

          c.restore();
        }
      });

      // Suppress floating overhead text nameplates — unit details belong in HUD / explicit target hover only
      if (false && (isSel || isHoveredUnit)) {
        const label = u.typeId === 'hq_bunker' ? t(lang, 'unit_tag.hq_bunker') : def ? t(lang, def.nameKey) : u.typeId;
        const normLabel = String(label || '').trim().toLowerCase();
        const normBaseTag = String(baseClassTag || '').trim().toLowerCase();
        const normFullTag = String(classTag || '').trim().toLowerCase();
        const TAG_NAME_EQUIV = {
          'мин': ['миномёт', 'миномет', '82мм'],
          'mort': ['mortar', '82mm'],
          'разв': ['разведдрон', 'бпла'],
          'uav': ['recon drone', 'uav', 'drone'],
          'fpv': ['fpv', 'фпв'],
          'опт': ['оптоволок', 'fpv'],
          'fbr': ['fiber', 'fpv'],
          'бтр': ['бтр', 'бмп'],
          'apc': ['btr', 'ifv', 'apc'],
          'штурм': ['штурмов'],
          'assault': ['assault'],
          'пех': ['пехот'],
          'inf': ['infantry'],
          'танк': ['танк', 'обт'],
          'tank': ['tank', 'mbt'],
          'пт': ['птрк'],
          'atgm': ['atgm'],
          'рэб': ['рэб'],
          'ew': ['ew', 'jammer'],
          'пво': ['пво'],
          'aa': ['air def', 'sam'],
          'сап': ['сапёр', 'сапер'],
          'eng': ['sapper', 'engineer'],
          'тыл': ['снабж', 'тыл'],
          'sup': ['supply'],
          'штаб': ['штаб', 'кп'],
          'hq': ['hq', 'command']
        };
        const equivHits = TAG_NAME_EQUIV[normBaseTag] || TAG_NAME_EQUIV[normFullTag] || [];
        const isEquivDuplicate = equivHits.some((kw) => normLabel.includes(kw));
        const isDuplicateName =
          normLabel === normBaseTag ||
          normLabel === normFullTag ||
          (normBaseTag.length >= 2 && normLabel.startsWith(normBaseTag)) ||
          isEquivDuplicate;
        const suppressOverviewBakhmutPlate = Boolean(state.scenarioId === 'bakhmut' && !this.renderer3d?.isSquadCamActive?.());
        if (!isDuplicateName && !suppressOverviewBakhmutPlate) {
          ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
          const tw = Math.ceil(ctx.measureText(label).width + 16);
          const th = 22;
          pushTextPlate({
            id: `nameplate_${u.uid}`,
            kind: 'nameplate',
            priority: isHoveredUnit ? 83 : 79,
            zOrder: 24,
            canHide: true,
            x: sp.x - tw * 0.5,
            y: plateTop - th - 4,
            w: tw,
            h: th,
            alpha: 0.96,
            text: label,
            bg: 'rgba(11, 16, 22, 0.95)',
            border: u.team === 'player' ? (isSel ? '#E2E8F0' : 'rgba(56, 189, 248, 0.85)') : 'rgba(239, 68, 68, 0.88)',
            fg: u.team === 'player' ? '#ffffff' : '#fecaca',
            font: 'bold 13px system-ui, -apple-system, sans-serif'
          });
        }
      }
    }

    markerStats.silhouetteIconTypesCount = markerStats.iconTypesCovered.length;
    markerStats.natoBoxIconCount = 0;
    this._lastUnitMarkerStats = markerStats;

    // 1a-move. Step 9: Crisp 2px dashed contours (`setLineDash([6, 4])`) on reachable ground move tiles:
    //   - Steel `#c8d2dc` for cover/ruins/buildings/trenches/bunkers/forest
    //   - Cyan  `#4CC9F0` for normal open movement
    //   - Strictly omits any tile occupied by another alive unit, and skips Recon UAV (`rec`/`uav`)!
    let dashedCoverContoursDrawn = 0;
    let dashedMoveContoursDrawn = 0;
    const isSelReconUav = Boolean(sel && sel.alive && (sel.typeId === 'rec' || sel.typeId === 'uav'));
    const isSelFpv = Boolean(sel && sel.alive && (sel.typeId === 'fpv' || sel.typeId === 'fpv_fiber'));
    // 1a-move-contours: Per-cell dashed outlines removed to avoid dotted grid artifacts over clean translucent 3D move underlay.

    // Stage 2.65 (?v=265a): Sync rigid 3-tier HQ marker (star + spaced ШТАБ/HQ + gradient HP bar) with SquadCam occlusion
    this._syncHqWorldDomLabel(hqDomVisible, hqDomX, hqDomY, hqDomText, hqDomAlpha, hqDomDistM, hqDomOccluded, hqDomInSquadCam, hqDomHpRatio, hqDomTentTopScreenY);

    // 1a-inf-buildings: Clear visual differentiation of buildings for selected infantry / assault squads:
    //   - Enterable unoccupied building in move range: soft emerald rooftop highlight + crisp vector Shield icon
    //   - Occupied building in move radius: compact "ЗАНЯТО" / "OCCUPIED" status badge
    //   - Impassable blocks / ruins: ZERO entry highlight or icon
    this._canvasFloatingRefusalPillsDrawn = 0;
    // Stage 2.16c Node 2.2: Unmistakable dark red-bordered danger label ("ОПАСНО: АРТУДАР ВРАГА" / "DANGER: ENEMY ARTILLERY")
    // in Overview only (strictly hidden during SquadCam and during any HQ support mode like ПОДВОЗ!).
    const isHqModeForTg = Boolean(
      state.activeActionMode === 'hq_resupply' ||
      state.activeActionMode === 'hq_satellite' ||
      state.activeActionMode === 'hq_recon' ||
      state.activeActionMode === 'hq_artillery' ||
      state.activeActionMode === 'hq_missile'
    );
    // Stage 2.20b Node 1.1: Preliminary enemy artillery spoiler banners (`ОПАСНО: АРТУДАР ВРАГА`) completely disabled.
    markerStats.telegraphLabeledBadgesCount = 0;

    const selDefForBldg = sel ? (UNIT_TYPES[sel.typeId] || getUnitType(sel.typeId)) : null;
    const isSelInfantryForCover = Boolean(
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      (sel.ap || 0) > 0 &&
      !uiState.cinemaDemoActive &&
      !state.over &&
      state.activeTeam === 'player' &&
      !(['hq_satellite', 'hq_artillery', 'hq_missile', 'hq_resupply'].includes(state.activeActionMode || '')) &&
      (sel.typeId === 'inf' || sel.typeId === 'ass' || selDefForBldg?.category === 'infantry')
    );
    // Stage 2.11a Node 1.3: ZERO permanent dashed building boxes and ZERO blue doorway shields!
    // Show ONLY a clean foundation-level perimeter contour strictly when hovering an enterable building reachable by selected infantry (roofHighlightBleedCount = 0!).
    markerStats.permanentBuildingShieldsCount = 0;
    markerStats.dashedBuildingBoxesCount = 0;
    markerStats.hoverBuildingBaseContourVisible = false;
    let enterableBuildingMarkersCount = 0;
    const isSelMovingForBldg = Boolean(sel && this.renderer3d?._unitMarches?.has?.(sel.uid));
    const isSelWeaponAimForBldg = Boolean(
      uiState.weaponSelectActive ||
      uiState.hoverWeaponPreview ||
      (sel && sel.typeId === 'ass' && (
        uiState.assaultWeaponMode === 'grenade' ||
        uiState.assaultWeaponMode === 'rpg' ||
        uiState.assaultWeaponMode === 'knife'
      ))
    );
    if (
      isSelInfantryForCover &&
      !isSelMovingForBldg &&
      !isSelWeaponAimForBldg &&
      state.hoverTile &&
      isInBounds(state, state.hoverTile.x, state.hoverTile.y) &&
      Array.isArray(state.highlights?.move) &&
      state.highlights.move.length > 0 &&
      typeof this.renderer3d?.projectTileToScreen === 'function'
    ) {
      const hxB = state.hoverTile.x;
      const hyB = state.hoverTile.y;
      const hTileB = getTile(state, hxB, hyB);
      if (state.scenarioId !== 'bakhmut' && hTileB && (hTileB.type === 'building' || hTileB.type === 'ruins') && !getUnitAt(state, hxB, hyB)) {
        let isReachableBldg = false;
        const moves = state.highlights.move;
        for (let mi = 0; mi < moves.length; mi++) {
          const mv = moves[mi];
          if (mv && mv.x === hxB && mv.y === hyB && mv.smartTier !== 'forbidden') {
            isReachableBldg = true;
            break;
          }
        }
        if (isReachableBldg) {
          const c0 = this.renderer3d.projectTileToScreen(state, hxB - 0.46, hyB - 0.46, 0.06);
          const c1 = this.renderer3d.projectTileToScreen(state, hxB + 0.46, hyB - 0.46, 0.06);
          const c2 = this.renderer3d.projectTileToScreen(state, hxB + 0.46, hyB + 0.46, 0.06);
          const c3 = this.renderer3d.projectTileToScreen(state, hxB - 0.46, hyB + 0.46, 0.06);
          if (c0?.visible && c1?.visible && c2?.visible && c3?.visible) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(c0.x, c0.y);
            ctx.lineTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y);
            ctx.lineTo(c3.x, c3.y);
            ctx.closePath();
            ctx.strokeStyle = 'rgba(6, 10, 16, 0.56)';
            ctx.lineWidth = 3.0;
            ctx.stroke();
            ctx.strokeStyle = 'rgba(196, 220, 242, 0.88)';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
            enterableBuildingMarkersCount = 1;
            markerStats.hoverBuildingBaseContourVisible = true;
          }
        }
      }
    }
    markerStats.enterableBuildingMarkersCount = enterableBuildingMarkersCount;

    // 1a-fpv-range. Stage 2.12a Node 2.2: Eliminated returning orange 2D FPV zone frame around BTR/FPV/allies
    // (FPV uses the unified cool steel-grey 3D perimeter contour; orangeUnitZoneFrameCount = 0, fpvSolidOrangeFill = false!)
    const fpvRangeEdgesDrawn = 0;
    if (isSelFpv) {
      this._lastFpvZoneStyle = {
        typeId: sel?.typeId || null,
        color: '#8EA2B6',
        dashed: false,
        lineWidth: 0,
        fillAlpha: 0,
        fpvSolidOrangeFill: false
      };
    }

    // 1a-rec-aim. Step 9: Live Recon Drone (`rec`/`uav`) Hover Aiming Line + Green Sector Reticle + Status Plaque
    //   Works cleanly on ALL turns (including Turn 4+ when fog remains & drone has 4/4 AP)!
    let reconHoverStatus = null;
    let reconHoverLabel = '';
    let reconHoverFogCount = 0;
    let reconHoverLineDrawn = false;
    let reconHoverReticleDrawn = false;
    const aimSuppressed2d = Boolean(this._aimLineSuppressMs > 0 || this.renderer3d?.hasActiveOutgoingAttackFx?.());
    const rhi = aimSuppressed2d ? null : uiState.reconHoverInfo;
    if (
      !uiState.cinemaDemoActive &&
      !state.over &&
      state.activeTeam === 'player' &&
      isSelReconUav &&
      rhi &&
      isInBounds(state, rhi.tx, rhi.ty)
    ) {
      const fromSp = this.renderer3d.projectTileToScreen(state, sel.x, sel.y, 1.45);
      const toSp = this.renderer3d.projectTileToScreen(state, rhi.tx, rhi.ty, 0.72);
      if (fromSp && fromSp.visible && toSp && toSp.visible) {
        reconHoverStatus = rhi.status;
        reconHoverFogCount = rhi.fogRevealCount || 0;
        const isReveal = rhi.status === 'reveal_fog';
        const isOutOfRange = rhi.status === 'out_of_range';
        const lineColor = isReveal
          ? '#34d399'
          : isOutOfRange
            ? '#c8d2dc'
            : '#94a3b8';
        const ringBg = isReveal
          ? 'rgba(6, 56, 36, 0.96)'
          : isOutOfRange
            ? 'rgba(72, 34, 8, 0.96)'
            : 'rgba(15, 23, 36, 0.94)';
        const ringFg = isReveal
          ? '#a7f3d0'
          : isOutOfRange
            ? '#d8dfe6'
            : '#cbd5e1';

        ctx.save();
        if (fromSp && fromSp.visible) {
          ctx.globalAlpha = 0.72;
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = 1.6;
          ctx.setLineDash([6, 4]);
          ctx.lineDashOffset = -timeSec * 22;
          ctx.beginPath();
          ctx.moveTo(fromSp.x, fromSp.y);
          ctx.lineTo(toSp.x, toSp.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1.0;
          reconHoverLineDrawn = true;
        }
        // Green/status tactical recon aiming reticle around cursor tile
        const rPulse = 0.5 + 0.5 * Math.sin(timeSec * 6.0);
        const rx = 22 + rPulse * 4;
        const ry = 11 + rPulse * 2;
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 2.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.ellipse(toSp.x, toSp.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(toSp.x - 10, toSp.y); ctx.lineTo(toSp.x - 3, toSp.y);
        ctx.moveTo(toSp.x + 3, toSp.y); ctx.lineTo(toSp.x + 10, toSp.y);
        ctx.moveTo(toSp.x, toSp.y - 7); ctx.lineTo(toSp.x, toSp.y - 2);
        ctx.moveTo(toSp.x, toSp.y + 2); ctx.lineTo(toSp.x, toSp.y + 7);
        ctx.stroke();
        ctx.restore();
        reconHoverReticleDrawn = true;

        reconHoverLabel = isReveal
          ? t(lang, 'recon.hover_reveals', { n: reconHoverFogCount })
          : isOutOfRange
            ? t(lang, 'recon.hover_out_of_range')
            : t(lang, 'recon.hover_already_revealed');
        if (isReveal) {
          ctx.font = '800 11.5px system-ui, -apple-system, sans-serif';
          const rlw = Math.min(this.viewW - 24, Math.ceil(ctx.measureText(reconHoverLabel).width + 18));
          const rlh = 22;
          pushTextPlate({
            id: `recon_hover_aim_${rhi.tx}_${rhi.ty}`,
            kind: 'recon_hover_aim',
            priority: 106,
            zOrder: 30,
            canHide: false,
            x: clamp(Math.round(toSp.x - rlw * 0.5), 10, Math.max(10, this.viewW - rlw - 10)),
            y: clamp(Math.round(toSp.y - ry - rlh - 6), 54, Math.max(54, this.viewH - rlh - 46)),
            w: rlw,
            h: rlh,
            alpha: 0.98,
            radius: 5,
            lineWidth: 1.8,
            text: reconHoverLabel,
            bg: ringBg,
            border: lineColor,
            fg: ringFg,
            font: '800 11.5px system-ui, -apple-system, sans-serif'
          });
        }
      }
    }

    // 1a-rec. RC4.7: Yellow "ТОЧКА РАЗВЕДКИ" waypoint marker removed from combat maps (recon handled via HQ Spy Satellite)
    const reconTargetMarkerSnap = null;

    // 1a-mine. Pulsing yellow-red "МИНЫ" beacons routed through AABB plate solver!
    // Queue 12: Cache minefield tile coordinates by scenario/turn/grid so 0-minefield maps (e.g. Bakhmut) skip ctx.measureText & 252-cell scans!
    if (!uiState.cinemaDemoActive && !state.over && Array.isArray(state.grid)) {
      const mineCacheKey = `${state.scenarioId || ''}|${state.turn || 0}|${state.stats?.minesPlaced || 0}|${state.stats?.minesTriggered || 0}`;
      if (this._mineScanCacheKey !== mineCacheKey) {
        this._mineScanCacheKey = mineCacheKey;
        const foundMines = this._cachedMineCoords || (this._cachedMineCoords = []);
        foundMines.length = 0;
        for (let gy = 0; gy < state.height; gy++) {
          const rowM = state.grid[gy];
          if (!rowM) continue;
          for (let gx = 0; gx < state.width; gx++) {
            if (rowM[gx]?.type === 'minefield') foundMines.push(gx, gy);
          }
        }
      }
      const mineCoords = this._cachedMineCoords;
      if (mineCoords && mineCoords.length > 0) {
        const mineLbl = t(lang, 'hud.mine_beacon');
        const mPulse = 0.72 + 0.28 * Math.sin(timeSec * 6.0);
        ctx.font = 'bold 10.5px system-ui, -apple-system, sans-serif';
        const mw = Math.ceil(ctx.measureText(mineLbl).width + 14);
        const mh = 18;
        for (let mi = 0; mi < mineCoords.length; mi += 2) {
          const gx = mineCoords[mi];
          const gy = mineCoords[mi + 1];
          const mt = state.grid[gy]?.[gx];
          if (!mt || mt.type !== 'minefield') continue;
          const visibleMine =
            mt.mineOwner === 'player' ||
            (Array.isArray(mt.mineDetectedBy) && mt.mineDetectedBy.includes('player'));
          if (!visibleMine) continue;
          const sp = this.renderer3d.projectTileToScreen(state, gx, gy, 0.92);
          if (!sp || !sp.visible) continue;
          pushTextPlate({
            id: `mine_${gx}_${gy}`,
            kind: 'mine_beacon',
            priority: 74,
            zOrder: 18,
            x: sp.x - mw * 0.5,
            y: sp.y - mh * 0.5,
            w: mw,
            h: mh,
            alpha: 0.94,
            text: mineLbl,
            bg: `rgba(127, 29, 29, ${(0.88 * mPulse).toFixed(2)})`,
            border: `rgba(200, 210, 220, ${(0.85 + 0.15 * mPulse).toFixed(2)})`,
            fg: '#d8dfe6',
            font: 'bold 10.5px system-ui, -apple-system, sans-serif',
            lineWidth: 1.4
          });
        }
      }
    }

    // 1a-sup. Blue "НУЖЕН БК" markers over allies needing resupply whenever Supply Truck is selected,
    //         AND compact dark `#0B1018` `+БК` badge with thin `#2DD4BF` border during HQ `ПОДВОЗ` (`hq_resupply`)!
    if (!uiState.cinemaDemoActive && state.activeTeam === 'player' && !state.over) {
      if (state.activeActionMode === 'hq_resupply' && Array.isArray(state.highlights?.resupply) && state.highlights.resupply.length > 0) {
        const podvozLbl = t(lang, 'hud6a.resupply_badge');
        ctx.font = '800 10.5px system-ui, -apple-system, sans-serif';
        const pw = Math.ceil(ctx.measureText(podvozLbl).width + 14);
        const ph = 18;
        for (let i = 0; i < state.highlights.resupply.length; i++) {
          const rt = state.highlights.resupply[i];
          if (!rt || !isInBounds(state, rt.x, rt.y)) continue;
          const sp = this.renderer3d.projectTileToScreen(state, rt.x, rt.y, 2.05);
          if (!sp || !sp.visible) continue;
          pushTextPlate({
            id: `podvoz_plus_ammo_${rt.x}_${rt.y}`,
            kind: 'podvoz_plus_ammo',
            priority: 95 - i,
            zOrder: 24,
            x: sp.x - pw * 0.5,
            y: sp.y - ph * 0.5,
            w: pw,
            h: ph,
            alpha: 0.96,
            radius: 4,
            lineWidth: 1.25,
            text: podvozLbl,
            bg: '#0A2016',
            border: '#4ADE80',
            fg: '#BBF7D0',
            font: '800 10.5px system-ui, -apple-system, sans-serif'
          });
        }
      } else {
        const selU = getSelectedUnit(state);
        const azSup = uiState.abilityZone;
        if (selU && selU.alive && selU.typeId === 'supply_truck' && azSup?.kind === 'resupply' && Array.isArray(azSup.needyAllies)) {
          const needLbl = t(lang, 'supply.needs_ammo_badge');
          ctx.font = 'bold 11.5px system-ui, -apple-system, sans-serif';
          const nw = Math.ceil(ctx.measureText(needLbl).width + 16);
          const nh = 21;
          for (let i = 0; i < azSup.needyAllies.length; i++) {
            const na = azSup.needyAllies[i];
            const sp = this.renderer3d.projectTileToScreen(state, na.x, na.y, 2.05);
            if (!sp || !sp.visible) continue;
            pushTextPlate({
              id: `needs_ammo_${na.x}_${na.y}`,
              kind: 'needs_ammo',
              priority: 92 - i,
              zOrder: 22,
              x: sp.x - nw * 0.5,
              y: sp.y - nh * 0.5,
              w: nw,
              h: nh,
              alpha: 0.96,
              text: needLbl,
              bg: 'rgba(12, 42, 72, 0.95)',
              border: '#38bdf8',
              fg: '#e0f2fe',
              font: 'bold 11.5px system-ui, -apple-system, sans-serif'
            });
          }
        }
      }
    }

    // 1b. Instant High-Contrast Attack Target Callouts (Compact availability badges + Z-top Hover Fire Card!)
    const actModeHud = state.activeActionMode || 'normal';
    const isHqTargetModeHud = actModeHud === 'hq_satellite' || actModeHud === 'hq_artillery' || actModeHud === 'hq_missile';
    const callouts = isHqTargetModeHud ? null : uiState.targetCallouts;
    let instantReachableCount = 0;
    let sprintHoverArcCount = 0;
    let hoveredTargetDamagePlatesCount = 0;
    this._lastHoveredEnemyHpSlice = null;
    if (!uiState.cinemaDemoActive && state.activeTeam === 'player' && !state.over && callouts) {
      const avail = Array.isArray(callouts.available) ? callouts.available : [];
      const blocked = Array.isArray(callouts.blocked) ? callouts.blocked : [];
      const pulse = 0.78 + 0.22 * Math.sin(timeSec * 6.5);
      instantReachableCount = avail.length;

      // Clean sky & cornices: suppress permanent floating red damage ovals (`◎-7`, `✕-52`);
      // detailed damage/hit forecast renders strictly via hoverFireCardSpec on explicit target hover!
      const targetAvailItems = [];
      if (targetAvailItems.length > 1) {
        targetAvailItems.sort((a, b) => (a.y - b.y) || (a.x - b.x) || a.id.localeCompare(b.id));
        const minGap = 6;
        const minY = 54;
        const maxBottomY = Math.max(100, this.viewH - 44);
        const minX = 8;
        const maxRightX = Math.max(120, this.viewW - 8);
        for (let i = 1; i < targetAvailItems.length; i++) {
          const cur = targetAvailItems[i];
          let guard = 0;
          let shifted = true;
          while (shifted && guard++ < 16) {
            shifted = false;
            for (let j = 0; j < i; j++) {
              const prev = targetAvailItems[j];
              const xOverlap = cur.x < prev.x + prev.w + minGap && cur.x + cur.w + minGap > prev.x;
              if (!xOverlap) continue;
              const yOverlap = cur.y < prev.y + prev.h + minGap && cur.y + cur.h + minGap > prev.y;
              if (yOverlap) {
                const upY = prev.y - cur.h - minGap;
                const downY = prev.y + prev.h + minGap;
                const rightX = prev.x + prev.w + minGap;
                const leftX = prev.x - cur.w - minGap;
                // Prefer lifting dense target plaques UPWARD above models before dropping onto neighbor tiles
                if (upY >= minY) {
                  cur.y = upY;
                } else if (rightX + cur.w <= maxRightX) {
                  cur.x = rightX;
                } else if (leftX >= minX) {
                  cur.x = leftX;
                } else if (downY + cur.h <= maxBottomY) {
                  cur.y = downY;
                } else {
                  cur.y = Math.max(minY, Math.min(maxBottomY - cur.h, upY));
                }
                shifted = true;
              }
            }
          }
        }
      }
      for (let i = 0; i < targetAvailItems.length; i++) {
        pushTextPlate(targetAvailItems[i]);
      }

      // Show strict-priority fire denial reason ONLY on the single enemy currently hovered by cursor
      let blockedTargetTooltipRendered = '';
      let hoverFireCardSnapshot = null;
      const hovTileNow = state.hoverTile;
      let hasHoldPreImpactNow = false;
      if (uiState?.visualHpOverrides && uiState.visualHpOverrides.size > 0) {
        uiState.visualHpOverrides.forEach((ov) => {
          if (ov && ov.holdPreImpact) hasHoldPreImpactNow = true;
        });
      }
      const hasActiveFlightNow = Boolean(aimSuppressed2d || hasHoldPreImpactNow);
      for (let i = 0; i < blocked.length; i++) {
        const bg = blocked[i];
        if (!hovTileNow || bg.x !== hovTileNow.x || bg.y !== hovTileNow.y) continue;
        if (bg.reason === 'already_acted') {
          if (hasActiveFlightNow) continue;
          const repClk = uiState?.repeatActedClickTile;
          if (!repClk || repClk.uid !== sel?.uid || repClk.turn !== state.turn || repClk.x !== bg.x || repClk.y !== bg.y) {
            continue;
          }
        } else if (hasActiveFlightNow && (bg.reason === 'no_ap' || bg.reason === 'no_ammo')) {
          continue;
        }
        const bgEnemy = getUnitAt(state, bg.x, bg.y);
        if (strictSquadLos && bgEnemy && bgEnemy.team !== 'player' && !hasDirectSquadLos(bgEnemy)) continue;
        const tTile = getTile(state, bg.x, bg.y);
        const isBldg = tTile && (tTile.type === 'building' || tTile.type === 'urban_block');
        const bCut = isBldg ? (this.renderer3d.getBuildingCutawayFactor?.(bg.x, bg.y) || 0) : 0;
        const sp = this.renderer3d.projectTileToScreen(state, bg.x, bg.y, isBldg ? (3.1 - 1.50 * bCut) : 1.95);
        if (!sp || !sp.visible) continue;
        const noLosKey =
          bg.blockerKind === 'building' ? 'target.blocked_los_building' :
          bg.blockerKind === 'smoke' ? 'target.blocked_los_smoke' :
          bg.blockerKind === 'forest' ? 'target.blocked_los_forest' :
          bg.blockerKind === 'terrain' ? 'target.blocked_los_terrain' :
          'target.blocked_los';
        const rKey =
          bg.reason === 'already_acted' ? 'target.blocked_acted' :
          bg.reason === 'no_ap' ? 'target.blocked_ap' :
          bg.reason === 'no_ammo' ? 'target.blocked_ammo' :
          bg.reason === 'no_battery' ? 'target.blocked_battery' :
          bg.reason === 'too_close' ? 'target.blocked_close' :
          bg.reason === 'out_of_range' ? 'target.blocked_range' :
          bg.reason === 'no_los' ? noLosKey :
          bg.reason === 'ew_blocked' ? 'target.blocked_ew' :
          'target.blocked_range';
        const bTxt = t(lang, rKey, bg.reasonParams || {});
        blockedTargetTooltipRendered = bTxt;
        // Stage 2.16b Node 3.2: All refusal/blocked messages render STRICTLY in the single top DOM slot under the compass!
        // Zero floating 2D-Canvas refusal plates over cursor tiles (canvasFloatingRefusalPillsDrawn === 0).
        continue;
      }

      // Step 3.1 Move-and-Fire Preview: compact target availability badges ONLY (ZERO long dashed fan lines across rooftops!)
      const harg = uiState.hoverAttackRangeGrid;
      const isSprintHover = Boolean(uiState.hoverSprintNoFire);
      const selCanFireForHover = Boolean(sel && !(sel.acted || sel.attacked));
      // Clean battlefield: suppress floating "🎯 В ДОСЯГАЕМОСТИ" / "След. ход" move-preview banners above enemies
      if (false && selCanFireForHover && harg && Array.isArray(harg.reachableEnemies) && harg.reachableEnemies.length > 0) {
        for (let i = 0; i < harg.reachableEnemies.length; i++) {
          const en = harg.reachableEnemies[i];
          const tTile = getTile(state, en.x, en.y);
          const isBldg = tTile && (tTile.type === 'building' || tTile.type === 'urban_block');
          const bCut = isBldg ? (this.renderer3d.getBuildingCutawayFactor?.(en.x, en.y) || 0) : 0;
          const sp = this.renderer3d.projectTileToScreen(state, en.x, en.y, isBldg ? (3.2 - 1.50 * bCut) : 2.1);
          if (!sp || !sp.visible) continue;
          if (isSprintHover) {
            const mutedLbl = t(lang, 'range.next_turn_muted');
            ctx.font = '700 10.5px system-ui, -apple-system, sans-serif';
            const pw = Math.min(this.viewW - 24, Math.ceil(ctx.measureText(mutedLbl).width + 14));
            const ph = 18;
            pushTextPlate({
              id: `move_fire_next_${en.uid ?? i}`,
              kind: 'move_fire_next_turn',
              priority: 72 - i,
              zOrder: 20,
              x: clamp(sp.x - pw * 0.5, 10, this.viewW - pw - 10),
              y: sp.y - ph * 0.5 - 12,
              w: pw,
              h: ph,
              alpha: 0.76,
              text: mutedLbl,
              bg: 'rgba(24, 30, 40, 0.86)',
              border: '#64748b',
              fg: '#cbd5e1',
              font: '700 10.5px system-ui, -apple-system, sans-serif',
              stemTo: null
            });
            continue;
          }
          const hitLbl = en.ewStatus === 'jam_risk'
            ? t(lang, 'range.can_hit_ew_jam')
            : en.ewStatus === 'pierce'
              ? t(lang, 'range.can_hit_ew_pierce')
              : t(lang, 'range.can_hit_from_here');
          const bgCol = en.ewStatus === 'jam_risk'
            ? 'rgba(110, 12, 20, 0.95)'
            : en.ewStatus === 'pierce'
              ? 'rgba(6, 56, 30, 0.95)'
              : 'rgba(67, 20, 7, 0.94)';
          const bdCol = en.ewStatus === 'jam_risk'
            ? '#f87171'
            : en.ewStatus === 'pierce'
              ? '#4ade80'
              : '#c8d2dc';
          const fgCol = en.ewStatus === 'jam_risk'
            ? '#fee2e2'
            : en.ewStatus === 'pierce'
              ? '#bbf7d0'
              : '#ffedd5';
          ctx.font = 'bold 11.5px system-ui, -apple-system, sans-serif';
          const pw = Math.min(this.viewW - 24, Math.ceil(ctx.measureText(hitLbl).width + 16));
          const ph = 21;
          pushTextPlate({
            id: `move_fire_${en.uid ?? i}`,
            kind: 'move_fire_preview',
            priority: 86 - i,
            zOrder: 22,
            x: clamp(sp.x - pw * 0.5, 10, this.viewW - pw - 10),
            y: sp.y - ph * 0.5 - 12,
            w: pw,
            h: ph,
            alpha: 0.96,
            text: hitLbl,
            bg: bgCol,
            border: bdCol,
            fg: fgCol,
            font: 'bold 11.5px system-ui, -apple-system, sans-serif',
            stemTo: null
          });
        }
      }

      // Clean single-line damage forecast tooltip (zero duplicate damage rows, zero overlap with enemy HP badge!)
      const hov = state.hoverTile;
      const hovAvailRaw = hov ? avail.find((a) => a.x === hov.x && a.y === hov.y) : null;
      const hovAvailEnemy = hovAvailRaw ? getUnitAt(state, hovAvailRaw.x, hovAvailRaw.y) : null;
      const hovAvail = (hovAvailRaw && (!strictSquadLos || !hovAvailEnemy || hovAvailEnemy.team === 'player' || hasDirectSquadLos(hovAvailEnemy)))
        ? hovAvailRaw
        : null;
      if (hovAvail) {
        const sp = this.renderer3d.projectTileToScreen(state, hovAvail.x, hovAvail.y, 1.5);
        if (sp && sp.visible) {
          const arcTag = hovAvail.flankHit
            ? t(lang, 'target.arc_flank')
            : (hovAvail.rearHit ? t(lang, 'target.arc_rear') : '');
          const arcPrefix = arcTag ? `[${arcTag}] ` : '';
          const weaponPrefix = hovAvail.weaponLabelKey ? `[${t(lang, hovAvail.weaponLabelKey)}] ` : '';
          const trophyPrefix = hovAvail.trophyBoosted ? `[${t(lang, 'target.trophy_tag')}] ` : '';
          const spotPrefix = hovAvail.spotterDesignated
            ? `[${t(lang, 'target.spotter_tag', { bonus: hovAvail.spotterBonusDmg || 15 })}] `
            : '';
          const guardPrefix = hovAvail.guardBoosted
            ? `[${t(lang, 'vet.guard_tag', { bonus: hovAvail.guardBonusDmg || 2 })}] `
            : '';
          const hovDefUnit = getUnitAt(state, hovAvail.x, hovAvail.y);
          const hovDefType = hovDefUnit ? (UNIT_TYPES[hovDefUnit.typeId] || getUnitType(hovDefUnit.typeId)) : null;
          const selUnitDef = sel ? (UNIT_TYPES[sel.typeId] || getUnitType(sel.typeId)) : null;
          const isInfVsHeavyArmor = Boolean(
            hovAvail.weaponMode !== 'rpg' &&
            sel &&
            hovDefUnit &&
            hovDefType &&
            (sel.typeId === 'inf' || sel.typeId === 'ass' || selUnitDef?.warhead === 'small_arms') &&
            (
              hovDefUnit.typeId === 'tnk' ||
              (hovDefType.armor || 0) >= 35 ||
              ((hovAvail.expectedDamage || 0) <= 12 && (hovDefType.chassis === 'tracked' || hovDefType.chassis === 'wheeled'))
            )
          );
          const isArmorPiercing = Boolean(
            (hovAvail.weaponMode === 'rpg' || selUnitDef?.warhead === 'top_attack' || selUnitDef?.warhead === 'kinetic' || sel?.typeId === 'atg' || sel?.typeId === 'tnk') &&
            hovDefType &&
            ((hovDefType.armor || 0) >= 20 || hovDefType.chassis === 'tracked' || hovDefType.chassis === 'wheeled')
          );
          const isSuppressing = Boolean(
            hovAvail.weaponMode === 'grenade' ||
            (selUnitDef && ((selUnitDef.aoe || 0) > 0 || selUnitDef.warhead === 'he_area' || sel?.typeId === 'mor' || sel?.typeId === 'mrl' || sel?.typeId === 'ass'))
          );
          let keyEffect = '';
          let accentBorder = '#fb7185';
          if (hovAvail.weaponOutOfRange) {
            keyEffect = t(lang, 'ass_weapon.out_of_range');
            accentBorder = '#c8d2dc';
          } else if (hovAvail.isLethal || (hovDefUnit && (hovAvail.expectedDamage || 0) >= (hovDefUnit.hp || 1))) {
            keyEffect = t(lang, 'target.eff_kill');
            accentBorder = '#c8d2dc';
          } else if (hovAvail.ewStatus === 'jam_risk') {
            keyEffect = t(lang, 'target.eff_ew_jam');
            accentBorder = '#f87171';
          } else if (hovAvail.ewStatus === 'pierce') {
            keyEffect = t(lang, 'target.eff_ew_pierce');
            accentBorder = '#4ade80';
          } else if (isInfVsHeavyArmor) {
            keyEffect = t(lang, 'target.eff_weak_armor');
            accentBorder = '#c8d2dc';
          } else if (hovAvail.isUrbanBreach) {
            keyEffect = t(lang, 'target.eff_breach');
            accentBorder = '#c8d2dc';
          } else if (isArmorPiercing) {
            keyEffect = t(lang, 'target.eff_ap');
            accentBorder = '#c8d2dc';
          } else if (hovAvail.crossfire && (hovAvail.crossfire.bonusPct || 0) > 0) {
            keyEffect = t(lang, hovAvail.crossfire.isFlankOnly ? 'target.eff_flank' : 'target.eff_crossfire', { pct: hovAvail.crossfire.bonusPct });
            accentBorder = '#c8d2dc';
          } else if (hovAvail.penetration && (hovAvail.penetration.penaltyPct || 0) > 0) {
            keyEffect = t(lang, 'target.eff_penetration', { pct: hovAvail.penetration.penaltyPct });
            accentBorder = '#c8d2dc';
          } else if (isSuppressing) {
            keyEffect = t(lang, 'target.eff_suppress');
            accentBorder = '#c8d2dc';
          } else if ((hovAvail.coverPct || 0) > 0) {
            keyEffect = t(lang, 'target.eff_cover', { cov: hovAvail.coverPct });
          }

          if (arcTag && accentBorder === '#fb7185') {
            accentBorder = '#c8d2dc';
          }
          const exactDmg = Math.max(0, Math.round(hovAvail.predictedDmg ?? hovAvail.expectedDamage ?? 0));
          const curDefHp = hovDefUnit ? Math.max(0, Math.round(hovDefUnit.hp || 0)) : null;
          const afterDefHp = curDefHp !== null ? Math.max(0, curDefHp - exactDmg) : null;
          const isBakhmutExact = state.scenarioId === 'bakhmut' && curDefHp !== null;
          const hovHpLbl = t(lang, 'hud6a.hp_unit');
          const coreStat = isBakhmutExact
            ? `−${exactDmg} ${hovHpLbl} (${curDefHp} → ${afterDefHp})${keyEffect ? ` · ${keyEffect}` : ''}`
            : (keyEffect
              ? t(lang, 'target.hover_compact_effect', { dmg: hovAvail.expectedDamage, effect: keyEffect })
              : t(lang, 'target.hover_compact_plain', { dmg: hovAvail.expectedDamage, hit: hovAvail.hitChance }));
          const indirect = sel?.typeId === 'mor' || sel?.typeId === 'mortar' ||
            (sel?.typeId === 'ass' && uiState.assaultWeaponMode === 'grenade');
          const compactAim = !hovAvail.weaponOutOfRange && (indirect || sel?.typeId === 'fpv' || sel?.typeId === 'fpv_fiber');
          const line1 = compactAim
            ? t(lang, indirect ? 'target.aim_suppress' : 'target.aim_strike', { dmg: exactDmg, hit: hovAvail.hitChance })
            : `${arcPrefix}${weaponPrefix}${trophyPrefix}${spotPrefix}${guardPrefix}${coreStat}`;
          hoverFireCardSnapshot = {
            expectedDamage: exactDmg,
            predictedDmg: exactDmg,
            expectedHpAfter: afterDefHp,
            hitArc: hovAvail.hitArc || null,
            flankHit: Boolean(hovAvail.flankHit),
            rearHit: Boolean(hovAvail.rearHit),
            arcTag,
            hitChance: hovAvail.hitChance,
            coverPct: hovAvail.coverPct,
            penetration: hovAvail.penetration || null,
            weaponMode: hovAvail.weaponMode || null,
            trophyBoosted: Boolean(hovAvail.trophyBoosted),
            spotterDesignated: Boolean(hovAvail.spotterDesignated),
            spotterBonusDmg: hovAvail.spotterBonusDmg || 0,
            guardBoosted: Boolean(hovAvail.guardBoosted),
            guardBonusDmg: hovAvail.guardBonusDmg || 0,
            text: line1,
            lines: [line1]
          };
          ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
          const w1 = ctx.measureText(line1).width;
          const cw = Math.min(this.viewW - 24, Math.ceil(w1 + 22));
          const ch = 26;
          hoverFireCardSpec = {
            sp,
            line1,
            compactAim,
            accentBorder: compactAim ? 'rgba(199, 205, 193, 0.32)' : accentBorder,
            cw,
            ch,
            targetUid: hovDefUnit?.uid ?? null,
            domShieldHpSlice: (hovDefUnit && ['tnk', 'for', 'fpv_fiber', 'ew'].includes(hovDefUnit.typeId) && exactDmg > 0)
              ? {
                uid: hovDefUnit.uid,
                hpBefore: curDefHp ?? (hovDefUnit.hp || 0),
                hpAfter: afterDefHp ?? Math.max(0, (hovDefUnit.hp || 0) - exactDmg),
                maxHp: Math.max(1, hovDefUnit.maxHp || 100),
                dmg: exactDmg,
                lethal: (afterDefHp ?? Math.max(0, (hovDefUnit.hp || 0) - exactDmg)) <= 0,
                hitArc: hovAvail.hitArc || null,
                flankHit: Boolean(hovAvail.flankHit),
                rearHit: Boolean(hovAvail.rearHit)
              }
              : null
          };
          if (hoverFireCardSpec.domShieldHpSlice) {
            this._lastHoveredEnemyHpSlice = hoverFireCardSpec.domShieldHpSlice;
          }
          hoveredTargetDamagePlatesCount += 1;
        }
      }
      this._lastBlockedTooltip = blockedTargetTooltipRendered;
      this._lastHoverFireCard = hoverFireCardSnapshot;
      // Step 4: Tactical hover marker «[РПГ] ПРОЛОМ» / «[RPG] BREACH» when aiming RPG at destructible wall/gate
      if (!hoverFireCardSpec && uiState.hoverRpgBreach) {
        const rb = uiState.hoverRpgBreach;
        const spB = this.renderer3d.projectTileToScreen(state, rb.x, rb.y, rb.tileType === 'barricade' ? 0.85 : 1.55);
        if (spB && spB.visible) {
          const line1 = t(lang, rb.isGate ? 'target.rpg_breach_gate_badge' : 'target.rpg_breach_badge');
          ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
          const w1 = ctx.measureText(line1).width;
          const cw = Math.min(this.viewW - 24, Math.ceil(w1 + 24));
          hoverFireCardSpec = {
            sp: spB,
            line1,
            accentBorder: '#c8d2dc',
            cw,
            ch: 26,
            targetUid: null
          };
        }
      }
    } else if (!uiState.cinemaDemoActive && state.activeTeam === 'player' && !state.over && actModeHud === 'hq_artillery' && uiState.targetCallouts?.available) {
      this._lastBlockedTooltip = '';
      let hqCardSnap = null;
      const hov = state.hoverTile;
      const hqAvail = hov ? uiState.targetCallouts.available.find((a) => a.x === hov.x && a.y === hov.y) : null;
      if (hqAvail) {
        const sp = this.renderer3d.projectTileToScreen(state, hqAvail.x, hqAvail.y, 1.5);
        if (sp && sp.visible) {
          const spotPrefix = hqAvail.spotterDesignated
            ? `[${t(lang, 'target.spotter_tag', { bonus: hqAvail.spotterBonusDmg || 15 })}] `
            : '';
          const hovDefUnit = getUnitAt(state, hqAvail.x, hqAvail.y);
          const line1 = `${spotPrefix}${t(lang, 'target.hover_compact_effect', {
            dmg: hqAvail.expectedDamage,
            effect: t(lang, 'target.eff_suppress')
          })}`;
          hqCardSnap = {
            expectedDamage: hqAvail.expectedDamage,
            hitChance: hqAvail.hitChance ?? 100,
            coverPct: hqAvail.coverPct ?? 0,
            weaponMode: 'hq_artillery',
            trophyBoosted: false,
            spotterDesignated: Boolean(hqAvail.spotterDesignated),
            spotterBonusDmg: hqAvail.spotterBonusDmg || 0,
            text: line1,
            lines: [line1]
          };
          ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
          const w1 = ctx.measureText(line1).width;
          const cw = Math.min(this.viewW - 24, Math.ceil(w1 + 22));
          hoverFireCardSpec = {
            sp,
            line1,
            accentBorder: '#c8d2dc',
            cw,
            ch: 26,
            targetUid: hovDefUnit?.uid ?? null
          };
          hoveredTargetDamagePlatesCount += 1;
        }
      }
      this._lastHoverFireCard = hqCardSnap;
    } else {
      this._lastBlockedTooltip = '';
      this._lastHoverFireCard = null;
    }

    // 1b-bis. Pre-Click Blueprint Telemetry: Incoming Fire / Overwatch lines ONLY on hovered move tile or hovered enemy (zero map-wide spiderweb!)
    const hovTelemetry = state.hoverTile;
    // Stage 2.18a Node 2.3: Suppress 2D hover badges (`[1 ОД]`/`[2 ОД]`, `[⇄ Ротация...]`, `[ОГОНЬ...]`, `⚠ ×N`) in SquadCam
    // whenever the 3D sightline `camEye -> (tileCenterX, groundY + 0.40, tileCenterZ)` is occluded by a non-cutaway solid building wall!
    const hovOccludedByWall2D = Boolean(
      this.renderer3d?.isSquadCamActive?.() &&
      hovTelemetry &&
      isInBounds(state, hovTelemetry.x, hovTelemetry.y) &&
      this.renderer3d?.isSquadCamTileBadgeOccludedByWall?.(state, hovTelemetry.x, hovTelemetry.y, 0.40)
    );
    if (hovOccludedByWall2D) {
      hoverFireCardSpec = null;
      this._lastHoverFireCard = null;
    }
    this._lastWallOccludedHoverBadgesCount = 0;
    let owTooltipRendered = '';
    let shieldTooltipRendered = '';
    let fanBannerRendered = '';
    let fanRaysDrawn = 0;
    let owRaysDrawn = 0;
    let shieldLinkDrawn = false;
    this._lastHoverCanvasRoutePlatesCount = 0;
    const allowHoverThreatLines2d = Boolean(!hovOccludedByWall2D && !isHqTargetModeHud && (uiState.hoverReachableMove || uiState.hoveredEnemy));
    if (!hovOccludedByWall2D && hovTelemetry && isInBounds(state, hovTelemetry.x, hovTelemetry.y) && !uiState.cinemaDemoActive) {
      const hSp = this.renderer3d.projectTileToScreen(state, hovTelemetry.x, hovTelemetry.y, 0.35);
      if (hSp && hSp.visible) {
        const fanList = allowHoverThreatLines2d && Array.isArray(uiState.hoverIncomingFireFan) ? uiState.hoverIncomingFireFan : [];
        const owList = allowHoverThreatLines2d && Array.isArray(uiState.hoverOverwatchThreats) ? uiState.hoverOverwatchThreats : [];
        const drawList = fanList.length > 0
          ? fanList
          : owList.map((w) => ({ ...w, isOverwatch: true, isHeavy: w.typeId === 'tnk' || w.typeId === 'atg' }));

        if (drawList.length > 0) {
          // Stage 2: Threatening fire sectors are drawn as depth-tested 3D flat red ground wedges in renderer3d.js!
          // ZERO 2D screen-space red ovals over building walls/roofs; keep only compact "⚠ ×N" badge on hovered tile.
          const seenRing = this._scratchThreatRing;
          seenRing.clear();
          for (let wi = 0; wi < drawList.length; wi++) {
            const w = drawList[wi];
            const rk = `${w.x},${w.y}`;
            if (seenRing.has(rk)) continue;
            seenRing.add(rk);
            if (w.isOverwatch) owRaysDrawn++;
          }

          const hasOw = owRaysDrawn > 0 || owList.length > 0;
          const hasHeavy = drawList.some((w) => w.isHeavy);
          const count = drawList.length;
          if (hasOw) {
            owTooltipRendered = `⚠ ×${count}`;
            fanBannerRendered = `⚠ ×${count}`;
          } else {
            fanBannerRendered = `⚠ ×${count}`;
          }

          // Stage 5.11 Node 2.3: Suppress duplicate canvas danger plaque whenever hovering a move route (unified into single compact DOM badge!)
          if (!uiState.hoverReachableMove && !uiState._cursorApPillActive) {
            ctx.font = '800 10.5px system-ui, -apple-system, sans-serif';
            const tw = Math.ceil(ctx.measureText(fanBannerRendered).width + 12);
            const th = 18;
            pushTextPlate({
              id: 'fan_banner',
              kind: 'fan_banner',
              priority: 93,
              zOrder: 28,
              x: clamp(Math.round(hSp.x + 14), 8, this.viewW - tw - 8),
              y: clamp(Math.round(hSp.y - 34), 56, this.viewH - th - 12),
              w: tw,
              h: th,
              radius: 4,
              lineWidth: 1.3,
              text: fanBannerRendered,
              bg: hasOw ? 'rgba(92, 10, 14, 0.92)' : (hasHeavy ? 'rgba(84, 22, 10, 0.92)' : 'rgba(67, 24, 8, 0.90)'),
              border: hasOw ? '#f87171' : (hasHeavy ? '#fb7185' : '#c8d2dc'),
              fg: hasOw ? '#fecaca' : '#ffedd5',
              font: '800 10.5px system-ui, -apple-system, sans-serif'
            });
            this._lastHoverCanvasRoutePlatesCount = (this._lastHoverCanvasRoutePlatesCount || 0) + 1;
          }
        }
        // Stage 5.14 Node 3.1: Removed round gold-and-black hover cover-shield circle on reachable move routes
        // (goldBlackRouteSignCount = 0; cover status is displayed calmly in standard squad HUD!).
        this._goldBlackRouteSignCount = 0;

        // Stage 5.11 Node 2.3: Unified DOM badge handles move routes (0 duplicate canvas plaques!)
        const apPrev = uiState.hoverApPreview;
        const hovTileObj = getTile(state, hovTelemetry.x, hovTelemetry.y);
        const hovTerrDef = hovTileObj ? TERRAIN[hovTileObj.type] : null;
        const terrStepCost = Number(hovTerrDef?.footMoveCost ?? hovTerrDef?.moveCost) || 1;
        const routeApCost = Number(apPrev?.cost) || 0;
        const isObstacleClimb = Boolean(apPrev?.crossesObstacle || hovTerrDef?.isHeavyObstacle || hovTileObj?.hasWreck || hovTileObj?.hasBarricade);
        if (uiState.hoverReachableMove && !isHqTargetModeHud && routeApCost > 0) {
          const displayCost = Number.isInteger(routeApCost) ? routeApCost : Number(routeApCost.toFixed(1));
          const costTxt = t(lang, 'telemetry.move_cost_hint', { cost: displayCost });
          this._lastSprintTooltip = '';
          this._lastApPreviewText = costTxt;
          // Unified single compact badge lives in #hover-warn-pill; never emit a second canvas AP plaque!
          if (!uiState._cursorApPillActive && false) {
            ctx.font = 'bold 11.5px system-ui, -apple-system, sans-serif';
            const tw = Math.min(this.viewW - 24, Math.ceil(ctx.measureText(costTxt).width + 16));
            const th = 20;
            pushTextPlate({
              id: 'ap_preview_cost',
              kind: 'ap_preview',
              priority: 88,
              zOrder: 26,
              x: clamp(hSp.x - tw * 0.5, 8, this.viewW - tw - 8),
              y: clamp(hSp.y + 18, 56, this.viewH - th - 12),
              w: tw,
              h: th,
              radius: 5,
              lineWidth: 1.4,
              text: costTxt,
              bg: isObstacleClimb ? 'rgba(46, 22, 6, 0.94)' : 'rgba(10, 32, 24, 0.94)',
              border: isObstacleClimb ? '#c8d2dc' : '#34d399',
              fg: isObstacleClimb ? '#d8dfe6' : '#d1fae5',
              font: 'bold 11.5px system-ui, -apple-system, sans-serif'
            });
            this._lastHoverCanvasRoutePlatesCount++;
          }
        } else {
          this._lastSprintTooltip = '';
          this._lastApPreviewText = '';
        }

        // RC4.2: Removed redundant green "За бронёй (+35%, без засады)" (`telemetry.armor_shield`) hover plaque!
      }
    }
    // RC4.9: Counter-Battery `ЗАСЕЧКА ЗАЛПА` map diamond & plaque removed from battlefield overlay.
    const cbDiamondsDrawn = 0;

    // Step 4: Isolated Fixed Top EW Status Banner (strictly decoupled from AABB plate obstacles so
    // enemy tank/APC badges NEVER get pushed upward on long stems when selecting radio/fiber FPV!)
    let ewHoverTooltipRendered = '';
    let ewHoverKind = null;
    // Stage 2.23i Node 3.1: Text label `ДЫМ · СКРЫТИЕ` on map completely removed (replaced by volumetric 3D smoke cloud)
    if (false && !uiState.cinemaDemoActive && Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0 && this.renderer3d?.projectTileToScreen) {
      let sxSum = 0, sySum = 0, sCnt = 0;
      for (let si = 0; si < state.smokeTiles.length; si++) {
        const st = state.smokeTiles[si];
        if (!st || !Number.isFinite(st.x) || !Number.isFinite(st.y)) continue;
        sxSum += st.x; sySum += st.y; sCnt++;
      }
      if (sCnt > 0) {
        const smCx = sxSum / sCnt;
        const smCy = sySum / sCnt;
        const spSm = this.renderer3d.projectTileToScreen(state, smCx, smCy, 1.55);
        if (spSm && spSm.visible) {
          const smTxt = t(lang, 'badge.smoke_concealment');
          ctx.font = '700 10px system-ui, -apple-system, sans-serif';
          const sw = Math.ceil(ctx.measureText(smTxt).width + 14);
          const sh = 18;
          pushTextPlate({
            id: 'smoke_concealment_cloud',
            kind: 'smoke_concealment',
            priority: 62,
            zOrder: 16,
            x: spSm.x - sw * 0.5,
            y: spSm.y - sh * 0.5,
            w: sw,
            h: sh,
            alpha: 0.90,
            radius: 4,
            lineWidth: 1.0,
            text: smTxt,
            bg: 'rgba(18, 28, 40, 0.88)',
            border: 'rgba(148, 163, 184, 0.72)',
            fg: '#CBD5E1',
            font: '700 10px system-ui, -apple-system, sans-serif'
          });
          this._lastSmokeTacticalLabelVisible = true;
        } else {
          this._lastSmokeTacticalLabelVisible = false;
        }
      }
    } else {
      this._lastSmokeTacticalLabelVisible = false;
    }

    let fixedEwBannerSpec = null;
    // Stage 2.19c Node 1.2: Strictly show hostile EW warning banner ONLY for radio-controlled FPV (`fpv`, !fiberOptic, !ewImmune)
    // — NEVER for Fiber-Optic `БПЛА-2` (`fpv_fiber`) or ground squads (`ghostEwBannerVisibleOnImmuneOrGround === false`)!
    if (
      !uiState.cinemaDemoActive &&
      state.activeTeam === 'player' &&
      !state.over &&
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      sel.typeId === 'fpv' &&
      !sel.fiberOptic &&
      !sel.ewImmune
    ) {
      const ewVisHover = hovTelemetry && isInBounds(state, hovTelemetry.x, hovTelemetry.y)
        ? CombatSystem.isTileInEnemyEwDome?.(state, 'player', hovTelemetry.x, hovTelemetry.y, { visibleOnly: true })
        : null;
      const isSelfInEw = Boolean(CombatSystem.isUnitJammedByEnemyEw?.(state, sel)?.jammed);
      if (isSelfInEw || ewVisHover?.inDome) {
        ewHoverKind = 'jam_risk';
        ewHoverTooltipRendered = t(lang, 'telemetry.ew_jam_risk');
        fixedEwBannerSpec = {
          text: ewHoverTooltipRendered,
          isFiber: false,
          kind: 'jam_risk'
        };
      }
    }

    // RC4.9: `РЕЗЕРВ ВРАГА` arrival pings & persistent flank edge markers removed from map overlay.
    const reservePingActive = false;
    const reservePingLabel = '';
    if (this._reservePings && this._reservePings.length > 0) {
      this._reservePings = [];
    }
    const reserveFlankMarkerVisible = false;
    const reserveFlankMarkerLabel = '';

    // Duplicate top red pill (`▲ ВРАГИ (N)`) & side red ovals (`◀/▶ ВРАГИ (N)`) completely removed:
    // unified top-center bar `#hud6a-tc` is the single clean force counter!
    this._edgeEnemyMarkers = [];

    // (Step 3.1: unified AABB layout, Z-top hoverFireCard & telemetry snapshot run right after contactReveals below!)

    // 2. Stage 4: Numbered Onboarding Beacons with Live LMB Mouse Icon (ШАГ 1 / ШАГ 2) projected into 3D!
    //    RC3.4: Strictly limited to Training scenarios (hidden in Bakhmut & Free Battle)!
    const isTrainingBeacons = Boolean(state.scenario?.isTutorial || state.scenario?.isPuzzle || state.scenarioId === 'training_ground');
    const actMode = state.activeActionMode || 'normal';
    const isHqTargetMode = actMode === 'hq_satellite' || actMode === 'hq_artillery' || actMode === 'hq_missile';
    const rawStep = uiState.guideStep || null;
    const isHqStep = Boolean(
      rawStep &&
      (rawStep.kind === 'hq_satellite' || rawStep.kind === 'hq_artillery' || rawStep.kind === 'hq_missile')
    );
    const hqMatchesMode = isHqTargetMode && isHqStep && rawStep.kind === actMode;
    const guideVisible = isTrainingBeacons && (uiState.guideEnabled !== false || Boolean(uiState.guideOnDemand)) && (!isHqTargetMode || hqMatchesMode);
    const step = guideVisible ? rawStep : null;
    if (step && state.activeTeam === 'player' && !state.over) {
      const simpleUi = uiState.beginnerMode !== false;
      const bounce = Math.abs(Math.sin(timeSec * 4.4)) * 7;
      const drawPill = (sx, sy, txt, border, withMouseIco = false, idTag = 'guide_pill') => {
        ctx.font = 'bold 14.5px system-ui, -apple-system, sans-serif';
        const tw = ctx.measureText(txt).width;
        const icoW = withMouseIco ? 24 : 0;
        const pw = Math.ceil(tw + 24 + icoW);
        const ph = 32;
        const cx = clamp(sx, pw * 0.5 + 12, this.viewW - pw * 0.5 - 12);
        const cy = clamp(sy, 94, this.viewH - 68);
        overlayPlates.push({
          id: idTag,
          kind: 'guide_beacon',
          priority: 94,
          zOrder: 28,
          canHide: false,
          maxShift: 96,
          x: Math.round(cx - pw * 0.5),
          y: Math.round(cy - ph * 0.5),
          w: pw,
          h: ph,
          draw(c, rx, ry) {
            const rcx = rx + pw * 0.5;
            const rcy = ry + ph * 0.5;
            c.save();
            c.font = 'bold 14.5px system-ui, -apple-system, sans-serif';
            c.fillStyle = 'rgba(12, 18, 26, 0.96)';
            c.strokeStyle = border;
            c.lineWidth = 2.0;
            c.beginPath();
            if (c.roundRect) c.roundRect(rx, ry, pw, ph, 7);
            else c.rect(rx, ry, pw, ph);
            c.fill();
            c.stroke();

            if (withMouseIco) {
              const mx = rx + 16;
              const my = rcy;
              c.fillStyle = '#1e293b';
              c.strokeStyle = '#cbd5e1';
              c.lineWidth = 1.3;
              c.beginPath();
              if (c.roundRect) c.roundRect(mx - 6.5, my - 9, 13, 18, 5);
              else c.rect(mx - 6.5, my - 9, 13, 18);
              c.fill();
              c.stroke();
              const lmbPulse = 0.55 + 0.45 * Math.sin(timeSec * 7.5);
              c.fillStyle = `rgba(200, 210, 220, ${lmbPulse.toFixed(2)})`;
              c.fillRect(mx - 5.5, my - 8, 5.5, 8);
              c.strokeStyle = '#94a3b8';
              c.beginPath();
              c.moveTo(mx, my - 9); c.lineTo(mx, my);
              c.moveTo(mx - 6.5, my); c.lineTo(mx + 6.5, my);
              c.stroke();
            }

            c.fillStyle = '#f8fafc';
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(txt, rcx + icoW * 0.5, rcy);
            c.restore();
          }
        });
      };

      const stepUnit = step.unitId != null
        ? (state.units || []).find((u) => u && u.alive && u.team === 'player' && u.uid === step.unitId) || null
        : null;
      const unitSelected = Boolean(stepUnit && state.selectedUnitId === stepUnit.uid);
      const isDroneAction = Boolean(stepUnit && ['fpv', 'fpv_fiber', 'aid', 'bmb'].includes(stepUnit.typeId));

      // Strict STEP 1 binding: ALWAYS anchor strictly to the live coordinates of advice.unitId (stepUnit),
      // NEVER to whatever unrelated unit the player happens to have selected right now!
      if (stepUnit && !unitSelected) {
        const sp1 = this.renderer3d.projectTileToScreen(state, stepUnit.x, stepUnit.y, 1.85);
        // Only draw pill when recommended unit is actually on-screen (never clamp onto a random edge unit!)
        if (sp1 && sp1.visible && sp1.x >= 20 && sp1.x <= this.viewW - 20 && sp1.y >= 40 && sp1.y <= this.viewH - 20) {
          const pillY = clamp(sp1.y - 38 - bounce, 94, this.viewH - 68);
          const pillX = clamp(sp1.x, 120, this.viewW - 120);
          // Crisp golden leader line & anchor dot pointing straight to the exact recommended squad!
          ctx.save();
          ctx.strokeStyle = 'rgba(200, 210, 220, 0.90)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(pillX, pillY + 16);
          ctx.lineTo(sp1.x, sp1.y + 6);
          ctx.stroke();
          ctx.fillStyle = '#c8d2dc';
          ctx.beginPath();
          ctx.arc(sp1.x, sp1.y + 6, 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          const uDef1 = UNIT_TYPES[stepUnit.typeId];
          const uName1 = uDef1 ? t(lang, uDef1.nameKey) : stepUnit.typeId;
          const wrongUnitPicked = state.selectedUnitId != null && state.selectedUnitId !== stepUnit.uid;
          const step1Label = wrongUnitPicked
            ? t(lang, 'beacon.step1_lmb_named', { unit: uName1 })
            : t(lang, simpleUi ? 'beacon.step1_lmb' : 'beacon.step1_select');
          drawPill(pillX, pillY, step1Label, '#c8d2dc', simpleUi);
        }
      }
      if (step.toTile && isHqStep) {
        // HQ Support Beacon projected STRICTLY ABOVE FOG OF WAR & rooftops!
        const tTile = getTile(state, step.toTile.x, step.toTile.y);
        const fogLift = (tTile?.type === 'building' || tTile?.type === 'urban_block') ? 3.55 : 2.25;
        const spHq = this.renderer3d.projectTileToScreen(state, step.toTile.x, step.toTile.y, fogLift);
        if (spHq && spHq.visible) {
          const armed = actMode === step.kind;
          const hqKey = !armed
            ? 'beacon.step1_hq_preview'
            : step.kind === 'hq_satellite'
              ? 'beacon.step2_hq_sat'
              : step.kind === 'hq_artillery'
                ? 'beacon.step2_hq_arty'
                : 'beacon.step2_hq_missile';
          const hqCol =
            step.kind === 'hq_satellite' ? '#d8dfe6' :
            step.kind === 'hq_artillery' ? '#c8d2dc' :
            '#ef4444';
          drawPill(
            spHq.x,
            spHq.y - 22 - bounce,
            t(lang, hqKey, { x: step.toTile.x, y: step.toTile.y }),
            hqCol,
            armed
          );
        }
      } else if (step.toTile && !step.needsBtnFirst && (!stepUnit || unitSelected)) {
        const sp2 = this.renderer3d.projectTileToScreen(state, step.toTile.x, step.toTile.y, 1.95);
        if (sp2 && sp2.visible) {
          let k = 'beacon.step2_preview';
          if (!step.fromTile || unitSelected) {
            if (step.isApproachStep) {
              k = step.approachFor === 'recon' ? 'beacon.step2_approach_recon' : 'beacon.step2_approach';
            } else if (step.kind === 'resupply') {
              k = 'beacon.step2_resupply';
            } else if (simpleUi) {
              if (step.kind === 'attack' || step.kind === 'fpv') {
                k = isDroneAction ? 'beacon.step2_drone_launch' : 'beacon.step2_fire_easy';
              } else if (step.kind === 'recon') {
                k = step.alreadyRevealed ? 'beacon.step2_spot_visible' : 'beacon.step2_recon_easy';
              } else {
                k = 'beacon.step2_move_easy';
              }
            } else {
              k = step.kind === 'attack' || step.kind === 'fpv'
                ? 'beacon.step2_attack'
                : step.kind === 'recon'
                  ? (step.alreadyRevealed ? 'beacon.step2_spot_visible' : 'beacon.step2_recon')
                  : 'beacon.step2_move';
            }
          }
          const col2 =
            step.kind === 'attack' || step.kind === 'fpv'
              ? '#c8d2dc'
              : step.kind === 'recon'
                ? '#22d3ee'
                : '#4ade80';
          drawPill(sp2.x, sp2.y - 24 - bounce, t(lang, k), col2, simpleUi && unitSelected);
        }
      }
    }

    // 2c. War-Correspondent Reportage Camera Indicator (`StoryMoveCam`)
    if (this.isStoryMoveCamActive()) {
      const recTxt = t(lang, 'story.cam_badge');
      ctx.save();
      ctx.font = 'bold 12px Consolas, monospace';
      const rw = ctx.measureText(recTxt).width + 32;
      const rx = this.viewW * 0.5 - rw * 0.5;
      const ry = 14;
      ctx.fillStyle = 'rgba(8, 13, 20, 0.84)';
      ctx.fillRect(rx, ry, rw, 24);
      ctx.strokeStyle = 'rgba(200, 210, 220, 0.72)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(rx, ry, rw, 24);
      // Pulsing REC dot
      ctx.fillStyle = Math.sin(timeSec * 8.0) > -0.2 ? '#ef4444' : '#7f1d1d';
      ctx.beginPath();
      ctx.arc(rx + 12, ry + 12, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#d8dfe6';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(recTxt, rx + 21, ry + 12.5);
      ctx.restore();
    }

    // 2d/2e. RC4.5: Ground hover cover/ruins plates ("ЗАНЯТЬ РУИНЫ: -45% ДАЛЬНИЙ ОГОНЬ", "ЗАНЯТЬ ЗДАНИЕ")
    //        and all pickup hover/scene labels are removed for clean map readability.
    // Stage 3.5: Also strictly suppress blocked/inaccessible plates when active squad has 0 AP or is Defending!
    const isAutoOrDemo = Boolean(uiState.cinemaDemoActive || uiState.isDemoMode || uiState.autoBattleActive || uiState.isSpectatorAutoBattle);
    const selForHoverGuard = getSelectedUnit(state);
    const selNoActionHoverOff = Boolean(
      selForHoverGuard &&
      selForHoverGuard.alive &&
      selForHoverGuard.team === 'player' &&
      ((selForHoverGuard.ap || 0) <= 0 || Boolean(selForHoverGuard.entrenched) || uiState.heldUnitIds?.has?.(selForHoverGuard.uid))
    );
    const inaccBldgCheck = !isAutoOrDemo && !uiState.isPanorama && !selNoActionHoverOff && state.activeTeam === 'player' && !state.over && (state.activeActionMode || 'normal') === 'normal'
      ? uiState.hoverInaccessibleBuilding
      : null;
    const blkTileCheck = !uiState.cinemaDemoActive && !selNoActionHoverOff && state.activeTeam === 'player' && !state.over
      ? uiState.hoverBlockedTile
      : null;
    void blkTileCheck;

    // 2e-bis. Explicit Hover Reason Tooltip on Inaccessible Buildings / Sealed Urban Blocks / Ally-Occupied Buildings
    const inaccBldg = inaccBldgCheck;
    if (inaccBldg && state.hoverTile && inaccBldg.x === state.hoverTile.x && inaccBldg.y === state.hoverTile.y) {
      const bObj = this.renderer3d?._buildings?.find((it) => it && it.gx === inaccBldg.x && it.gy === inaccBldg.y);
      const liftY = bObj ? Math.min((bObj.fullHeight || 1.9) + 0.25, 2.45) : 1.75;
      const bPt = this.renderer3d.projectTileToScreen(state, inaccBldg.x, inaccBldg.y, liftY);
      if (bPt && bPt.visible) {
        const reasonTxt = t(lang, inaccBldg.textKey, inaccBldg.params || {});
        const isAllyBldg = inaccBldg.kind === 'building_ally';
        if (isAllyBldg) allyOccupiedTooltipRendered = reasonTxt;
        else inaccessibleBuildingTooltipRendered = reasonTxt;
        // Stage 2.16b Node 3.2: Suppressed floating 2D-Canvas inaccessible-building refusal plate (single top DOM pill only!).
      }
    }

    // Step 4 & 6.3: Compact Pre-Click Blocked / Impassable OR Friendly-Occupied Tile Label
    const blkTile = blkTileCheck;
    if (
      blkTile &&
      (!inaccBldg || inaccBldg.x !== blkTile.x || inaccBldg.y !== blkTile.y) &&
      isInBounds(state, blkTile.x, blkTile.y)
    ) {
      const bPt = this.renderer3d.projectTileToScreen(state, blkTile.x, blkTile.y, 0.72);
      if (bPt && bPt.visible) {
        const blkTxt = t(lang, blkTile.reasonKey || 'hover.tile_blocked', blkTile.params || {});
        const isAllyOcc = blkTile.kind === 'ally_occupied';
        if (isAllyOcc) allyOccupiedTooltipRendered = blkTxt;
        else blockedTileTooltipRendered = blkTxt;
        // Stage 2.16b Node 3.2: Suppressed floating 2D-Canvas blocked-tile refusal plate (single top DOM pill only!).
      }
    }

    // 2e-ter. Adjacent Friendly Squad Swap Hover Plate (turquoise/gold badge OR concise refusal reason with RU/EN parity)
    this._lastSwapTooltipRendered = null;
    this._lastVisibleSwapBadgesCount = 0;
    const selSwapGuard = getSelectedUnit(state);
    const rawSwapTarget = !hovOccludedByWall2D && !isAutoOrDemo && !uiState.isPanorama && state.activeTeam === 'player' && !state.over && (state.activeActionMode || 'normal') === 'normal'
      ? uiState.hoverSwapTarget
      : null;
    const occSwapGuard = rawSwapTarget ? getUnitAt(state, rawSwapTarget.x, rawSwapTarget.y) : null;
    const swapTarget = (
      rawSwapTarget &&
      selSwapGuard &&
      !selSwapGuard.rotatedThisTurn &&
      !selSwapGuard.swappedThisTurn &&
      occSwapGuard &&
      !occSwapGuard.rotatedThisTurn &&
      !occSwapGuard.swappedThisTurn
    ) ? rawSwapTarget : null;
    const swapRefusal = !hovOccludedByWall2D && !swapTarget && !isAutoOrDemo && !uiState.isPanorama && state.activeTeam === 'player' && !state.over && (state.activeActionMode || 'normal') === 'normal'
      ? uiState.hoverSwapRefusal
      : null;
    if (
      swapTarget &&
      state.hoverTile &&
      swapTarget.x === state.hoverTile.x &&
      swapTarget.y === state.hoverTile.y &&
      isInBounds(state, swapTarget.x, swapTarget.y)
    ) {
      const sPt = this.renderer3d.projectTileToScreen(state, swapTarget.x, swapTarget.y, 0.92);
      if (sPt && sPt.visible) {
        const swapTxt = t(lang, 'hover.swap_ally', {
          unit: swapTarget.allyName || '',
          costA: swapTarget.costA ?? 1,
          costB: swapTarget.costB ?? 1
        });
        this._lastSwapTooltipRendered = { kind: 'swap', text: swapTxt, reason: null, x: swapTarget.x, y: swapTarget.y };
        this._lastVisibleSwapBadgesCount = 1;
        ctx.font = '800 11px system-ui, -apple-system, sans-serif';
        const sw = Math.min(this.viewW - 24, Math.ceil(ctx.measureText(swapTxt).width + 20));
        const sh = 22;
        pushTextPlate({
          id: `swap_ally_${swapTarget.x}_${swapTarget.y}`,
          kind: 'swap_ally',
          priority: 99,
          zOrder: 31,
          canHide: false,
          maxShift: 44,
          x: clamp(Math.round(sPt.x - sw * 0.5), 10, this.viewW - sw - 10),
          y: clamp(Math.round(sPt.y - sh - 12), 54, this.viewH - sh - 44),
          w: sw,
          h: sh,
          radius: 5,
          lineWidth: 1.6,
          text: swapTxt,
          bg: 'rgba(10, 38, 46, 0.96)',
          border: '#2dd4bf',
          fg: '#d8dfe6',
          font: '800 11px system-ui, -apple-system, sans-serif'
        });
      }
    } else if (
      swapRefusal &&
      state.hoverTile &&
      swapRefusal.x === state.hoverTile.x &&
      swapRefusal.y === state.hoverTile.y &&
      isInBounds(state, swapRefusal.x, swapRefusal.y)
    ) {
      const rPt = this.renderer3d.projectTileToScreen(state, swapRefusal.x, swapRefusal.y, 0.92);
      if (rPt && rPt.visible) {
        const refTxt = `✕ ${t(lang, swapRefusal.reasonKey || 'swap.err_invalid')}`;
        this._lastSwapTooltipRendered = {
          kind: 'swap_refusal',
          text: refTxt,
          reason: swapRefusal.reason || 'invalid',
          reasonKey: swapRefusal.reasonKey || 'swap.err_invalid',
          x: swapRefusal.x,
          y: swapRefusal.y
        };
        // Stage 2.16b Node 3.2: Suppressed floating 2D-Canvas swap-refusal plate (single top DOM pill only!).
      }
    }

    // Stage 5.16d Node 2: Drain contactReveals without drawing pulsing red ground ellipses under enemy units/buildings!
    if (this.contactReveals && this.contactReveals.length > 0) {
      this.contactReveals.length = 0;
    }

    // 3a. Step 3.1/4 Unified Deterministic 2D Plate AABB Collision Resolution + Z-Top Hover Fire Card + Isolated Top EW Banner!
    // Stage 2.12z Node 1: Cache DOM getBoundingClientRect() obstacles (refreshed on resize, pill visibility flip, or 350ms TTL)
    // to eliminate forced synchronous layout reflows on every 60fps frame during SquadCam hover & AI turn!
    let fixedObstacles = [];
    let hudSafeObstacles = [];
    let victoryPillClearOfCmdBar = true;
    let lowestTopPillBottomCanvasY = 44;
    let victoryPillBottomCanvasY = 44;
    let hudTopSafeY = 10;
    let hudBottomSafeY = Math.max(60, this.viewH - 40);
    let obsVisMask = 0;
    if (typeof document !== 'undefined' && this.canvas) {
      const domPillIds = this._domPillIdsConst || (this._domPillIdsConst = [
        'victory-progress-pill',
        'op-stage-pill',
        'hover-warn-pill',
        'hud6a-compass',
        'hud6a-immersion-pill',
        'hud6a-top-bar',
        'hud6a-tr',
        'hud6a-minimap',
        'hud6a-bc',
        'hud6a-br'
      ]);
      const pillEls = this._domPillElsCache || (this._domPillElsCache = new Array(domPillIds.length).fill(null));
      let visMask = 0;
      for (let di = 0; di < domPillIds.length; di++) {
        let el = pillEls[di];
        if (!el || !el.isConnected) {
          el = document.getElementById(domPillIds[di]);
          pillEls[di] = el;
        }
        if (el && !el.classList.contains('hidden')) visMask |= (1 << di);
      }
      obsVisMask = visMask;
      const nowObsMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const cache = this._fixedObsCache;
      if (
        cache &&
        cache.viewW === this.viewW &&
        cache.viewH === this.viewH &&
        cache.visMask === visMask &&
        (nowObsMs - cache.ts) < 5000
      ) {
        fixedObstacles = cache.fixedObstacles;
        hudSafeObstacles = cache.hudSafeObstacles || [];
        victoryPillClearOfCmdBar = cache.victoryPillClearOfCmdBar;
        lowestTopPillBottomCanvasY = cache.lowestTopPillBottomCanvasY;
        victoryPillBottomCanvasY = cache.victoryPillBottomCanvasY;
        hudTopSafeY = cache.hudTopSafeY ?? 10;
        hudBottomSafeY = cache.hudBottomSafeY ?? Math.max(60, this.viewH - 40);
      } else {
        const cvRect = this.canvas.getBoundingClientRect();
        const cmdEl = document.getElementById('cmd-bar');
        const cmdRect = cmdEl ? cmdEl.getBoundingClientRect() : null;
        for (let di = 0; di < domPillIds.length; di++) {
          if ((visMask & (1 << di)) === 0) continue;
          const idName = domPillIds[di];
          const el = pillEls[di] || document.getElementById(idName);
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) continue;
          const relLeft = Math.floor(r.left - cvRect.left - 6);
          const relTop = Math.floor(r.top - cvRect.top - 6);
          const relW = Math.ceil(r.width + 12);
          const relH = Math.ceil(r.height + 12);
          const relBottom = Math.ceil(r.bottom - cvRect.top);
          if (
            idName === 'victory-progress-pill' ||
            idName === 'op-stage-pill' ||
            idName === 'hover-warn-pill' ||
            idName === 'hud6a-compass' ||
            idName === 'hud6a-immersion-pill'
          ) {
            if (relBottom + 6 > lowestTopPillBottomCanvasY) lowestTopPillBottomCanvasY = relBottom + 6;
          }
          if (idName === 'hud6a-top-bar' || idName === 'hud6a-tr') {
            if (relBottom + 6 > hudTopSafeY) hudTopSafeY = relBottom + 6;
          }
          if (idName === 'hud6a-bc' || idName === 'hud6a-br') {
            const relTopEdge = Math.floor(r.top - cvRect.top - 6);
            if (relTopEdge > 120 && relTopEdge < hudBottomSafeY) hudBottomSafeY = relTopEdge;
          }
          if (idName === 'victory-progress-pill') {
            victoryPillBottomCanvasY = relBottom;
            if (cmdRect && cmdRect.height > 0) {
              victoryPillClearOfCmdBar = r.top >= cmdRect.bottom - 1;
            }
          }
          const obsBox = { x: relLeft, y: relTop, w: relW, h: relH };
          fixedObstacles.push(obsBox);
          if (idName.startsWith('hud6a-')) hudSafeObstacles.push(obsBox);
        }
        this._fixedObsCache = {
          viewW: this.viewW,
          viewH: this.viewH,
          visMask,
          ts: nowObsMs,
          fixedObstacles,
          hudSafeObstacles,
          victoryPillClearOfCmdBar,
          lowestTopPillBottomCanvasY,
          victoryPillBottomCanvasY,
          hudTopSafeY,
          hudBottomSafeY
        };
      }
    }

    const plateBounds = {
      minX: 10,
      maxX: Math.max(40, this.viewW - 10),
      minY: Math.max(10, hudTopSafeY),
      maxY: Math.max(60, hudBottomSafeY)
    };

    // Layout all unit/tactical plates FIRST so red enemy HP/status plates stay anchored and never overlap top-right HUD / minimap!
    let plateLayoutHash = 2166136261;
    plateLayoutHash = Math.imul(plateLayoutHash ^ ((this.viewW << 12) ^ this.viewH ^ (obsVisMask << 4) ^ (isCamMovingSubpixel ? 7 : 0)), 16777619);
    plateLayoutHash = Math.imul(plateLayoutHash ^ ((plateBounds.minY << 16) ^ plateBounds.maxY ^ overlayPlates.length), 16777619);
    for (let pi = 0; pi < overlayPlates.length; pi++) {
      const p = overlayPlates[pi];
      const uidH = p.unitMeta?.uid ?? (pi + 512);
      const kx = Math.round((p.x || 0) * 2) & 0xffff;
      const ky = Math.round((p.y || 0) * 2) & 0xffff;
      plateLayoutHash = Math.imul(plateLayoutHash ^ ((kx << 16) | ky), 16777619);
      plateLayoutHash = Math.imul(plateLayoutHash ^ ((uidH << 16) ^ ((p.w & 255) << 8) ^ (p.h & 255) ^ ((p.zOrder || 0) * 131) ^ ((p.priority || 0) * 17)), 16777619);
    }
    plateLayoutHash = plateLayoutHash >>> 0;

    let drawSortedPlates;
    let placedPlates;
    const plCache = this._plateLayoutCache;
    if (!isCamMovingSubpixel && plCache && plCache.hash === plateLayoutHash && plCache.count === overlayPlates.length) {
      const cachedEntries = plCache.sortedEntries;
      drawSortedPlates = new Array(cachedEntries.length);
      for (let ci = 0; ci < cachedEntries.length; ci++) {
        const ce = cachedEntries[ci];
        drawSortedPlates[ci] = {
          plate: overlayPlates[ce.origIdx],
          rect: { x: ce.x, y: ce.y, w: ce.w, h: ce.h },
          shiftDist: ce.shiftDist
        };
      }
      placedPlates = drawSortedPlates;
    } else {
      for (let pi = 0; pi < overlayPlates.length; pi++) overlayPlates[pi]._origLayoutIdx = pi;
      placedPlates = solveOverlayPlateLayout(overlayPlates, fixedObstacles, plateBounds, null, isCamMovingSubpixel);
      const unitPlaced = placedPlates.filter((it) => it && it.plate?.kind === 'unit_plate');
      // 1) Push any unit_plate clear of HUD panels rather than dropping it so 100% of visible units keep their class icon!
      if (hudSafeObstacles.length > 0) {
        for (let ui = 0; ui < unitPlaced.length; ui++) {
          const item = unitPlaced[ui];
          for (let hi = 0; hi < hudSafeObstacles.length; hi++) {
            const ho = hudSafeObstacles[hi];
            if (aabbIntersects(item.rect, ho, 0)) {
              if (ho.x <= 24 && ho.w < this.viewW * 0.4) {
                item.rect.x = Math.min(Math.max(plateBounds.minX, ho.x + ho.w + 4), Math.max(plateBounds.minX, plateBounds.maxX - item.rect.w));
              } else if (ho.y > this.viewH * 0.5) {
                item.rect.y = Math.max(plateBounds.minY, ho.y - item.rect.h - 4);
              } else if (ho.y < this.viewH * 0.25) {
                item.rect.y = Math.min(Math.max(plateBounds.minY, ho.y + ho.h + 4), Math.max(plateBounds.minY, plateBounds.maxY - item.rect.h));
              } else if (ho.x > this.viewW * 0.5) {
                item.rect.x = Math.max(plateBounds.minX, ho.x - item.rect.w - 4);
              }
            }
          }
        }
      }
      // 2) Guarantee strictly ZERO pairwise overlaps among all unit_plate tactical shields (`iconOverlapPairsCount === 0`)
      for (let pass = 0; pass < 12 && unitPlaced.length > 1; pass++) {
        let movedAny = false;
        for (let a = 0; a < unitPlaced.length; a++) {
          const ra = unitPlaced[a].rect;
          for (let b = a + 1; b < unitPlaced.length; b++) {
            const rb = unitPlaced[b].rect;
            const overlapX = Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x);
            const overlapY = Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y);
            if (overlapX > -2 && overlapY > -2) {
              movedAny = true;
              if (overlapX <= overlapY) {
                const pushX = Math.ceil((overlapX + 4) * 0.5);
                const dir = (ra.x + ra.w * 0.5) <= (rb.x + rb.w * 0.5) ? -1 : 1;
                ra.x = clamp(ra.x + dir * pushX, plateBounds.minX, Math.max(plateBounds.minX, plateBounds.maxX - ra.w));
                rb.x = clamp(rb.x - dir * pushX, plateBounds.minX, Math.max(plateBounds.minX, plateBounds.maxX - rb.w));
              } else {
                const pushY = Math.ceil((overlapY + 4) * 0.5);
                const dir = (ra.y + ra.h * 0.5) <= (rb.y + rb.h * 0.5) ? -1 : 1;
                ra.y = clamp(ra.y + dir * pushY, plateBounds.minY, Math.max(plateBounds.minY, plateBounds.maxY - ra.h));
                rb.y = clamp(rb.y - dir * pushY, plateBounds.minY, Math.max(plateBounds.minY, plateBounds.maxY - rb.h));
              }
            }
          }
        }
        if (!movedAny) break;
      }
      drawSortedPlates = placedPlates.slice().sort((a, b) => (a.plate.zOrder || 0) - (b.plate.zOrder || 0));
      if (!isCamMovingSubpixel) {
        const sortedEntries = new Array(drawSortedPlates.length);
        for (let si = 0; si < drawSortedPlates.length; si++) {
          const it = drawSortedPlates[si];
          sortedEntries[si] = {
            origIdx: it.plate._origLayoutIdx,
            x: it.rect.x,
            y: it.rect.y,
            w: it.rect.w,
            h: it.rect.h,
            shiftDist: it.shiftDist
          };
        }
        this._plateLayoutCache = {
          hash: plateLayoutHash,
          count: overlayPlates.length,
          sortedEntries
        };
      }
    }
    const drawnPlateRects = [];
    const targetAvailRects = [];
    const nextUnitPlateHitboxes = [];
    let hoveredEnemyPlateRect = null;
    let maxUnitPlateOffsetPx = 0;
    let maxPlateOffsetPx = 0;
    let friendlyClassIconsCount = 0;
    let enemyClassIconsCount = 0;
    let unspottedEnemyIconsCount = 0;
    for (let i = 0; i < drawSortedPlates.length; i++) {
      const item = drawSortedPlates[i];
      item.plate.draw(ctx, item.rect.x, item.rect.y, item.shiftDist);
      drawnPlateRects.push(item.rect);
      if (item.plate.kind === 'target_avail') targetAvailRects.push(item.rect);
      if (item.plate.kind === 'unit_plate' && item.plate.unitMeta) {
        const um = item.plate.unitMeta;
        if (um.team === 'player') {
          friendlyClassIconsCount++;
        } else {
          enemyClassIconsCount++;
          const uObj = getUnitById(state, um.uid);
          if (uObj && !revealAll && !visibleToPlayer(state, uObj)) {
            unspottedEnemyIconsCount++;
          }
        }
        const hitRect = { ...item.rect };
        nextUnitPlateHitboxes.push({
          ...item.plate.unitMeta,
          zOrder: item.plate.zOrder || 0,
          rect: hitRect
        });
        if (hoverFireCardSpec && hoverFireCardSpec.targetUid != null && item.plate.unitMeta.uid === hoverFireCardSpec.targetUid) {
          hoveredEnemyPlateRect = hitRect;
        }
      }
      const sd = Number(item.shiftDist || 0);
      if (sd > maxPlateOffsetPx) maxPlateOffsetPx = sd;
      if (item.plate.kind === 'unit_plate' && sd > maxUnitPlateOffsetPx) maxUnitPlateOffsetPx = sd;
    }
    let iconOverlapPairsCount = 0;
    for (let a = 0; a < nextUnitPlateHitboxes.length; a++) {
      const ra = nextUnitPlateHitboxes[a].rect;
      for (let b = a + 1; b < nextUnitPlateHitboxes.length; b++) {
        const rb = nextUnitPlateHitboxes[b].rect;
        if (ra.x < rb.x + rb.w - 1 && ra.x + ra.w > rb.x + 1 && ra.y < rb.y + rb.h - 1 && ra.y + ra.h > rb.y + 1) {
          iconOverlapPairsCount++;
        }
      }
    }
    this._lastClassIconsTelemetry = {
      friendlyClassIconsCount,
      enemyClassIconsCount,
      unspottedEnemyIconsCount,
      iconOverlapPairsCount
    };
    if (this._lastUnitMarkerStats) {
      this._lastUnitMarkerStats.friendlyClassIconsCount = friendlyClassIconsCount;
      this._lastUnitMarkerStats.enemyClassIconsCount = enemyClassIconsCount;
      this._lastUnitMarkerStats.unspottedEnemyIconsCount = unspottedEnemyIconsCount;
      this._lastUnitMarkerStats.iconOverlapPairsCount = iconOverlapPairsCount;
    }

    let hoverCardRect = null;
    let hoverCardSide = null;
    if (hoverFireCardSpec) {
      const placedCard = pickBestHoverCardPlacement(
        hoverFireCardSpec.sp,
        hoverFireCardSpec.cw,
        hoverFireCardSpec.ch,
        fixedObstacles,
        drawnPlateRects,
        plateBounds,
        hoveredEnemyPlateRect
      );
      hoverCardRect = { x: placedCard.x, y: placedCard.y, w: placedCard.w, h: placedCard.h };
      hoverCardSide = placedCard.side;
    }
    // Store rendered unit plaque hitboxes sorted top-most Z first for exact plaque-click selection!
    this._unitPlateHitboxes = nextUnitPlateHitboxes.sort((a, b) => (b.zOrder || 0) - (a.zOrder || 0));
    let targetAvailOverlaps = 0;
    for (let i = 0; i < targetAvailRects.length; i++) {
      for (let j = i + 1; j < targetAvailRects.length; j++) {
        if (aabbIntersects(targetAvailRects[i], targetAvailRects[j], 3)) targetAvailOverlaps++;
      }
    }

    // Draw Isolated Fixed Top EW Status Banner strictly below #victory-progress-pill (NEVER in AABB obstacles!)
    let ewBannerRect = null;
    let ewBannerBelowVictoryPill = true;
    if (fixedEwBannerSpec) {
      ctx.save();
      ctx.font = '800 11.5px system-ui, -apple-system, sans-serif';
      const ewTw = Math.min(this.viewW - 28, Math.ceil(ctx.measureText(fixedEwBannerSpec.text).width + 24));
      const ewTh = 24;
      const ewX = Math.round(clamp((this.viewW - ewTw) * 0.5, 12, Math.max(12, this.viewW - ewTw - 12)));
      const ewY = Math.round(Math.max(68, hudTopSafeY + 6, lowestTopPillBottomCanvasY + 8));
      ewBannerRect = { x: ewX, y: ewY, w: ewTw, h: ewTh };
      ewBannerBelowVictoryPill = ewY >= victoryPillBottomCanvasY;
      ctx.fillStyle = fixedEwBannerSpec.isFiber ? 'rgba(6, 56, 30, 0.94)' : 'rgba(104, 12, 20, 0.94)';
      roundRectPath(ctx, ewX, ewY, ewTw, ewTh, 6);
      ctx.fill();
      ctx.strokeStyle = fixedEwBannerSpec.isFiber ? '#4ade80' : '#f87171';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = fixedEwBannerSpec.isFiber ? '#bbf7d0' : '#fee2e2';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fixedEwBannerSpec.text, ewX + ewTw * 0.5, ewY + ewTh * 0.5 + 0.5, ewTw - 12);
      ctx.restore();
    }

    // Draw Clean Single-Line Hover Damage Forecast Tooltip STRICTLY LAST (zero overlap with enemy HP badge!)
    if (hoverFireCardSpec && hoverCardRect) {
      const { line1, accentBorder } = hoverFireCardSpec;
      const { x: cx0, y: cy0, w: cw, h: ch } = hoverCardRect;
      ctx.save();
      ctx.fillStyle = 'rgba(10, 14, 18, 0.90)';
      roundRectPath(ctx, cx0, cy0, cw, ch, hoverFireCardSpec.compactAim ? 3 : 6);
      ctx.fill();
      ctx.strokeStyle = accentBorder || '#fb7185';
      ctx.lineWidth = hoverFireCardSpec.compactAim ? 1 : 1.6;
      ctx.stroke();
      ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#d8dfe6';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(line1, cx0 + 11, cy0 + ch * 0.5 - (hoverFireCardSpec.domShieldHpSlice ? 1.5 : -0.5), cw - 20);
      if (hoverFireCardSpec.domShieldHpSlice) {
        const hs = hoverFireCardSpec.domShieldHpSlice;
        const barW = Math.max(28, cw - 22);
        const barX = cx0 + 11;
        const barY = cy0 + ch - 4.5;
        const remW = Math.round(barW * (hs.hpAfter / hs.maxHp));
        const sliceW = Math.max(2, Math.round(barW * (hs.hpBefore / hs.maxHp)) - remW);
        const pulseA = 0.36 + 0.64 * (0.5 + 0.5 * Math.sin(timeSec * 9.5));
        ctx.fillStyle = 'rgba(8, 10, 12, 0.94)';
        ctx.fillRect(barX, barY, barW, 3);
        if (remW > 0) {
          ctx.fillStyle = '#dc2626';
          ctx.fillRect(barX, barY + 0.5, remW, 2);
        }
        ctx.globalAlpha = pulseA;
        ctx.fillStyle = hs.lethal ? '#d8dfe6' : '#c8d2dc';
        ctx.fillRect(barX + remW, barY + 0.5, Math.min(barW - remW, sliceW), 2);
        if (remW > 0 && remW < barW) {
          ctx.globalAlpha = 1.0;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(barX + remW, barY + 0.5, 1, 2);
        }
      }
      ctx.restore();
      drawnPlateRects.push(hoverCardRect);
    }

    const overlapCount = countAabbOverlaps(drawnPlateRects);
    let hoverCardUnitPlateOverlaps = 0;
    if (hoverCardRect && Array.isArray(this._unitPlateHitboxes)) {
      for (let hi = 0; hi < this._unitPlateHitboxes.length; hi++) {
        const up = this._unitPlateHitboxes[hi]?.rect;
        if (up && aabbIntersects(hoverCardRect, up, 0)) {
          hoverCardUnitPlateOverlaps++;
        }
      }
    }
    const ovCounts3d = this.renderer3d?._lastOverlayCounts || {
      fireArcs3dCount: 0,
      threatLines3dCount: 0,
      stepGridTileCount: 0,
      routeSegCount: 0,
      reconSolidGridTilesDrawn: 0,
      reconPerimeterEdgesDrawn: 0,
      blockedHoverOutlineDrawn: false
    };
    const ovDepth3d = this.renderer3d?._lastOverlayDepthState || { stepGridDepthTest: false, depthFunc: null, polygonOffset: null, groundVerts: 0 };
    const debugOverlay = {
      fireArcsDrawn: ovCounts3d.fireArcs3dCount || 0,
      threatLinesDrawn: Math.max(fanRaysDrawn, ovCounts3d.threatLines3dCount || 0),
      hoverCardVisible: Boolean(hoverCardRect),
      hoverCardRect: hoverCardRect ? { ...hoverCardRect } : null,
      hoverCardSide,
      hoverCardUnitPlateOverlaps,
      platesDrawn: drawnPlateRects.length,
      overlapCount,
      maxUnitPlateOffsetPx: Number(maxUnitPlateOffsetPx.toFixed(1)),
      maxPlateOffsetPx: Number(maxPlateOffsetPx.toFixed(1)),
      contactRevealCount: uniqueContactRevealsRendered,
      stepGridDepthTest: Boolean(ovDepth3d.stepGridDepthTest),
      stepGridPolygonOffset: ovDepth3d.polygonOffset,
      stepGridTileCount: ovCounts3d.stepGridTileCount || 0,
      victoryPillClearOfCmdBar,
      buildingXrayCount: this.renderer3d?._lastBuildingXrayCount ?? 0,
      localWallCutCount: this.renderer3d?._lastLocalWallCutCount ?? 0,
      roofCutMode: this.renderer3d?._lastRoofCutMode || uiState.roofCutMode || uiState.buildingCutawayMode || 'auto',
      dimmedAllyBadges: markerStats.dimmedAllyBadges || 0,
      dimmedAllyAlpha: markerStats.dimmedAllyAlpha ?? 1.0,
      hoveredAllyRestored: Boolean(markerStats.hoveredAllyRestored),
      reconTargetMarker: reconTargetMarkerSnap,
      reconHoverStatus,
      reconHoverLabel,
      reconHoverFogCount,
      reconHoverLineDrawn,
      reconHoverReticleDrawn,
      guideArrows3dCount: ovCounts3d.guideArrows3dCount || 0,
      totalMapArrows: (ovCounts3d.totalMapArrows3d || 0) + (reconHoverLineDrawn ? 1 : 0),
      dashedCoverContoursDrawn,
      dashedMoveContoursDrawn,
      fpvRangeEdgesDrawn,
      visibleUnitBadgesCount: (markerStats.visibleAllies || 0) + (markerStats.visibleEnemies || 0),
      unitPlatesDrawn: placedPlates.filter((p) => p.plate?.kind === 'unit_plate').length,
      maxUnitPlateW: placedPlates.reduce((mx, p) => (p.plate?.kind === 'unit_plate' ? Math.max(mx, p.rect?.w || 0) : mx), 0),
      badPlateKinds: placedPlates
        .map((p) => p.plate?.kind)
        .filter((k) => k === 'target_avail' || k === 'move_fire_preview' || k === 'move_fire_next_turn' || k === 'nameplate_ally' || k === 'nameplate_enemy' || k === 'nameplate_selected'),
      hqBadges: markerStats.hqBadges || [],
      enemyBadges: markerStats.enemyBadges || [],
      floatingEnemyIconsCount: (markerStats.enemyBadges?.length || 0),
      bottomLeftStamp: this._lastBottomLeftStamp || '',
      reserveFlankMarkerVisible,
      reserveFlankMarkerLabel,
      hqSatSolidFillTiles: ovCounts3d.hqSatSolidFillTiles || 0,
      occludedTileOutlinesDrawn: markerStats.occludedTileOutlinesDrawn || 0,
      occludedUnitIds: markerStats.occludedUnitIds || [],
      reconSolidGridTilesDrawn: ovCounts3d.reconSolidGridTilesDrawn || 0,
      reconPerimeterEdgesDrawn: ovCounts3d.reconPerimeterEdgesDrawn || 0,
      blockedHoverOutlineDrawn: Boolean(ovCounts3d.blockedHoverOutlineDrawn),
      ewBannerVisible: Boolean(ewBannerRect),
      ewBannerFixedTop: Boolean(ewBannerRect),
      ewBannerInAabbObstacles: false,
      ewBannerRect: ewBannerRect ? { ...ewBannerRect } : null,
      ewBannerBelowVictoryPill,
      fpvClearance: this.renderer3d?._lastFpvClearanceTelemetry || null,
      terrainVisualMeta: this.renderer3d?._lastTerrainVisualMeta || null,
      uavTelemetryRect: this._lastUavTelemetryRect ? { ...this._lastUavTelemetryRect } : null,
      lastAmbushIntercept: this._lastAmbushIntercept ? { ...this._lastAmbushIntercept } : null,
      incomingFireArrowsSpawnedCount: this._incomingFireArrowsSpawnedCount || 0,
      incomingFireArrowsRenderedCount: this._incomingFireArrowsRenderedCount || 0,
      targetAvailCount: targetAvailRects.length,
      targetAvailOverlaps
    };
    this._lastDebugOverlay = debugOverlay;
    if (typeof window !== 'undefined') window.__gzDebugOverlay = debugOverlay;

    this._lastTelemetrySnapshot = {
      overwatchTooltip: owTooltipRendered,
      armorShieldTooltip: shieldTooltipRendered,
      incomingFirePill: fanBannerRendered,
      incomingFireFanCount: fanRaysDrawn,
      overwatchCount: owRaysDrawn,
      armorShieldLinkRendered: shieldLinkDrawn,
      fireLine: isHqTargetModeHud ? null : (uiState.hoverFireLine || null),
      activeArcCount: isHqTargetModeHud ? 0 : (uiState.hoverFireLine ? 1 : 0),
      ewHoverTooltip: ewHoverTooltipRendered,
      ewHoverKind,
      cbDiamondsDrawn,
      cbHoverTooltip: cbHoverTooltipRendered,
      coverTooltipText: coverTooltipTextRendered,
      inaccessibleBuildingTooltip: inaccessibleBuildingTooltipRendered,
      blockedTileTooltip: blockedTileTooltipRendered,
      allyOccupiedTooltip: allyOccupiedTooltipRendered,
      sprintTooltip: this._lastSprintTooltip || '',
      apPreviewText: this._lastApPreviewText || '',
      instantReachableCount,
      sprintHoverArcCount,
      blockedTargetTooltip: this._lastBlockedTooltip || '',
      hoverFireCard: this._lastHoverFireCard || null,
      hoveredTargetDamagePlatesCount,
      hoverCardUnitPlateOverlaps,
      mortarArcDashed: Boolean(this.renderer3d?._lastOverlayCounts?.mortarArcDashed),
      unitMarkerStats: this._lastUnitMarkerStats || null,
      offscreenEdgeMarkers: this._edgeEnemyMarkers.map((m) => ({ edge: m.edge, count: m.count, targetX: m.targetX, targetY: m.targetY })),
      tacticalAlert: this._tacticalAlert ? { text: this._tacticalAlert.text, severity: this._tacticalAlert.severity, remainingMs: Math.max(0, this._tacticalAlert.duration - this._tacticalAlert.elapsed) } : null,
      reservePingActive,
      reservePingLabel,
      ewDomeStyle: this.renderer3d?._lastEwStyleTelemetry || { dashedPerimeter: true, domeAlpha: 0.22, maxRingAlpha: 0.24, waveCount: 1 },
      lastContactRevealLabel: this._lastContactRevealLabel || '',
      lastAmbushIntercept: this._lastAmbushIntercept ? { ...this._lastAmbushIntercept } : null,
      uavTelemetryRect: this._lastUavTelemetryRect ? { ...this._lastUavTelemetryRect } : null,
      terrainVisualMeta: this.renderer3d?._lastTerrainVisualMeta || null,
      debugOverlay
    };

    // 3b. Tact 5 Sky-Blue Supply Arcs (ZERO `ПОДАВЛЕНО` text plates on empty asphalt or wrecks!)

    if (Array.isArray(this.supplyArcs) && this.supplyArcs.length > 0) {
      const aliveArcs = [];
      for (let ai = 0; ai < this.supplyArcs.length; ai++) {
        const arc = this.supplyArcs[ai];
        arc.elapsed += dtMs;
        if (arc.elapsed >= arc.duration) continue;
        aliveArcs.push(arc);
        const p = clamp(arc.elapsed / arc.duration, 0, 1);
        const p0 = this.renderer3d.projectTileToScreen(state, arc.fromX, arc.fromY, 0.85);
        const p1 = this.renderer3d.projectTileToScreen(state, arc.toX, arc.toY, 1.05);
        if (!p0 || !p1 || (!p0.visible && !p1.visible)) continue;
        const mx = (p0.x + p1.x) * 0.5;
        const my = Math.min(p0.y, p1.y) - 48;
        ctx.save();
        const arcAlpha = p > 0.78 ? (1 - p) / 0.22 : 0.95;
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -arc.elapsed * 0.06;
        // Stage 2.12z-fix: Zero-shadowBlur soft halo + core stroke (eliminates first-use Skia GPU blur shader stall)
        ctx.globalAlpha = arcAlpha * 0.28;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 8.4;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.quadraticCurveTo(mx, my, p1.x, p1.y);
        ctx.stroke();
        ctx.globalAlpha = arcAlpha;
        ctx.lineWidth = 3.2;
        ctx.stroke();
        ctx.restore();
      }
      this.supplyArcs = aliveArcs;
    }

    // 3a. Bright Golden (#d8dfe6) Spy Satellite Orbital Scan Wave & Flyby Trail over 3D map
    if (Array.isArray(this.animations) && this.animations.length > 0) {
      for (let i = 0; i < this.animations.length; i++) {
        const a = this.animations[i];
        if (!a || a.kind !== 'recon_wave' || !a.isSatellite || state?.activeTeam !== 'player') continue;
        const p = clamp((a.elapsed || 0) / Math.max(1, a.duration || 1150), 0, 1);
        const alpha = Math.max(0, 1 - p * p);
        const cSp = this.renderer3d.projectTileToScreen(state, a.x, a.y, 0.25);
        const edgeSp = this.renderer3d.projectTileToScreen(state, a.x + (a.radius || 4), a.y, 0.25);
        if (!cSp || !cSp.visible) continue;
        const maxR = edgeSp && edgeSp.visible
          ? Math.max(48, Math.hypot(edgeSp.x - cSp.x, edgeSp.y - cSp.y))
          : 150;
        ctx.save();
        // Stage 2.12z-fix: Replace ctx.shadowBlur = 16 (which stalled Chromium Skia GPU pipeline for ~133.3 ms on first HQ scan)
        // with zero-blur layered golden halo + crisp core strokes (full visual richness, 0 GPU blur stall).
        // Primary expanding #d8dfe6 orbital radar sweep ring (soft halo + core)
        ctx.beginPath();
        ctx.ellipse(cSp.x, cSp.y, maxR * p, maxR * 0.54 * p, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(200, 210, 220, ${(0.28 * alpha).toFixed(3)})`;
        ctx.lineWidth = 9.5;
        ctx.stroke();
        ctx.strokeStyle = `rgba(200, 210, 220, ${(0.98 * alpha).toFixed(3)})`;
        ctx.lineWidth = 3.4;
        ctx.stroke();
        // Warm golden inner echo ring
        const p2 = Math.max(0, p - 0.16);
        if (p2 > 0) {
          ctx.beginPath();
          ctx.ellipse(cSp.x, cSp.y, maxR * p2, maxR * 0.54 * p2, 0, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(200, 210, 220, ${(0.24 * alpha).toFixed(3)})`;
          ctx.lineWidth = 6.0;
          ctx.stroke();
          ctx.strokeStyle = `rgba(200, 210, 220, ${(0.82 * alpha).toFixed(3)})`;
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
        // Contrasting golden orbital pass streak + glowing satellite marker flying across sector
        const satX = cSp.x + (p - 0.5) * maxR * 1.45;
        const satY = cSp.y - 110 + (p - 0.5) * 28;
        const trailX = satX - 78;
        const trailY = satY - 14;
        const tGrad = ctx.createLinearGradient(trailX, trailY, satX, satY);
        tGrad.addColorStop(0, 'rgba(200, 210, 220, 0)');
        tGrad.addColorStop(1, `rgba(200, 210, 220, ${(0.96 * alpha).toFixed(3)})`);
        ctx.strokeStyle = tGrad;
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(trailX, trailY);
        ctx.lineTo(satX, satY);
        ctx.stroke();
        // Vertical golden orbital scan beam from satellite down to sector center
        const bGrad = ctx.createLinearGradient(satX, satY, cSp.x, cSp.y);
        bGrad.addColorStop(0, `rgba(200, 210, 220, ${(0.72 * alpha).toFixed(3)})`);
        bGrad.addColorStop(1, `rgba(200, 210, 220, ${(0.22 * alpha).toFixed(3)})`);
        ctx.strokeStyle = bGrad;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(satX, satY);
        ctx.lineTo(cSp.x, cSp.y);
        ctx.stroke();
        // Bright gold satellite diamond core + solar wings
        ctx.fillStyle = `rgba(200, 210, 220, ${alpha.toFixed(3)})`;
        ctx.strokeStyle = `rgba(200, 210, 220, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.fillRect(satX - 13, satY - 2.5, 8, 5);
        ctx.fillRect(satX + 5, satY - 2.5, 8, 5);
        ctx.beginPath();
        ctx.arc(satX, satY, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3b. Stage 2.23r: Directional ambush/incoming-fire arrows over 3D are completely disabled
    // (`incomingFireArrowsSpawnedCount === 0`, `incomingFireArrowsRenderedCount === 0`).
    const isSquadCamOverlay = Boolean(this.renderer3d?.isSquadCamActive?.() || uiState?.squadCamActive);
    const pX = this._ftPlacedX;
    const pY = this._ftPlacedY;
    const pW = this._ftPlacedW;
    const pH = this._ftPlacedH;
    let placedN = 0;
    if (Array.isArray(this._ambushCues) && this._ambushCues.length > 0) {
      this._ambushCues.length = 0;
    }
    this._lastTacticalInterceptVectorRendered = false;
    this._lastCartoonOrangeAmbushArrowDrawn = false;
    this._lastAmbushArrowDrawnInSquadCam = 0;

    // 4. Projected Floating Damage & Breach Texts (zero-GC 2D screen-zone anti-overlap + SquadCam aim-center guard!)
    const hudW = this.renderer3d.viewW || this.canvas?.clientWidth || 1280;
    const hudH = this.renderer3d.viewH || this.canvas?.clientHeight || 720;
    let overlapCountFrame = 0;
    const ftArr = this.floatingTexts;
    const orderBuf = this._ftOrderScratch;
    let ftWrite = 0;
    let readyN = 0;
    for (let i = 0; i < ftArr.length; i++) {
      const ft = ftArr[i];
      if (!ft || this._isZeroHpPopupText(ft.text)) continue;
      ft.elapsed += dtMs;
      if (ft.elapsed >= ft.duration) continue;
      const keptIdx = ftWrite;
      ftArr[ftWrite++] = ft;
      if (ft.elapsed < (ft.delay || 0)) continue;
      if (readyN < orderBuf.length) {
        orderBuf[readyN++] = keptIdx;
      }
    }
    ftArr.length = ftWrite;
    // Deterministic anchor-first ordering: ambush_intercept -> move_halt/ew_jam -> damage_hp -> reactions/other
    // Guarantees "ПЕРЕХВАТ ЗАСАДЫ" holds a rock-solid anchor while "-HP" stacks cleanly >= 37px away even at 0..400ms spawn lag!
    const kindOrderRank = (k) => (
      k === 'ambush_intercept' ? 0
        : (k === 'move_halt' || k === 'ew_jam_banner') ? 1
          : k === 'damage_hp' ? 2
            : 3
    );
    for (let oi = 1; oi < readyN; oi++) {
      const curIdx = orderBuf[oi];
      const curRank = kindOrderRank(ftArr[curIdx].kind);
      let oj = oi - 1;
      while (oj >= 0 && kindOrderRank(ftArr[orderBuf[oj]].kind) > curRank) {
        orderBuf[oj + 1] = orderBuf[oj];
        oj--;
      }
      orderBuf[oj + 1] = curIdx;
    }
    for (let ri = 0; ri < readyN; ri++) {
      const ft = ftArr[orderBuf[ri]];
      const p = clamp((ft.elapsed - (ft.delay || 0)) / Math.max(1, ft.duration - (ft.delay || 0)), 0, 1);
      const fx = ft.x ?? ft.gx;
      const fy = ft.y ?? ft.gy;
      let hasNearbyAmbushBanner = false;
      if (ft.kind === 'damage_hp') {
        for (let ai = 0; ai < readyN; ai++) {
          const ao = ftArr[orderBuf[ai]];
          if (ao && ao !== ft && ao.kind === 'ambush_intercept' && Math.abs((ao.gx ?? ao.x) - fx) <= 2 && Math.abs((ao.gy ?? ao.y) - fy) <= 2) {
            hasNearbyAmbushBanner = true;
            break;
          }
        }
      }
      const liftWorld =
        ft.kind === 'move_halt'
          ? (2.22 + p * 0.65)
          : ft.kind === 'ambush_intercept'
            ? (2.05 + p * 0.72)
            : hasNearbyAmbushBanner
              ? (2.05 + p * 0.72)
              : isSquadCamOverlay
                ? (2.10 + p * 0.90)
                : (1.75 + p * 1.05);
      const sp = this.renderer3d.projectTileToScreen(state, fx, fy, liftWorld);
      if (!sp || !sp.visible) continue;
      const extraAmbushLift = ft.kind === 'move_halt'
        ? 34
        : ft.kind === 'ambush_intercept'
          ? 16
          : hasNearbyAmbushBanner
            ? 54
            : 0;
      // In eye-level SquadCam, lift damage & suppression popups cleanly above the enemy silhouette & nameplate (0 overlap!)
      const extraSquadLift = isSquadCamOverlay
        ? (ft.kind === 'unit_reaction' ? 56 : ft.kind === 'damage_hp' ? 32 : 24)
        : 0;
      // Measure exact pill dimensions once per popup lifetime so 2D AABB anti-overlap matches drawn rect 1:1
      if (!ft._measuredW || ft._measuredText !== ft.text) {
        if (ft.kind === 'damage_hp') {
          ctx.font = '900 13.5px system-ui, -apple-system, sans-serif';
          ft._measuredW = Math.ceil(ctx.measureText(ft.text).width + 14);
          ft._measuredH = 22;
        } else if (ft.kind === 'unit_reaction') {
          ctx.font = '800 11.5px system-ui, -apple-system, sans-serif';
          ft._measuredW = Math.ceil(ctx.measureText(ft.text).width + 14);
          ft._measuredH = 19;
        } else if (ft.large) {
          ctx.font = ft.kind === 'move_halt' || ft.kind === 'ambush_intercept'
            ? '900 14.5px system-ui, -apple-system, sans-serif'
            : '800 16px system-ui, -apple-system, sans-serif';
          ft._measuredW = Math.ceil(ctx.measureText(ft.text).width + 24);
          ft._measuredH = ft.kind === 'move_halt' || ft.kind === 'ambush_intercept' ? 28 : 30;
        } else {
          ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
          ft._measuredW = Math.ceil(ctx.measureText(ft.text).width + 12);
          ft._measuredH = 20;
        }
        ft._measuredText = ft.text;
      }
      const estW = ft._measuredW;
      const estH = ft._measuredH;
      // Stage 2.15c Node 3.1: Clamp SquadCam damage popups strictly inside [110, viewH - 140] directly above target HP bar!
      const topSafeCeilY = isSquadCamOverlay ? 110 : 108;
      const botSafeFloorY = Math.max(144, hudH - (isSquadCamOverlay ? 140 : 124));
      const slotLiftPx = hasNearbyAmbushBanner ? Math.max(0, (ft.slotOffsetPx || 0) - 36) : (ft.slotOffsetPx || 0);
      let drawX = clamp(sp.x, estW * 0.5 + 14, Math.max(estW * 0.5 + 14, hudW - estW * 0.5 - (isSquadCamOverlay ? 108 : 14)));
      let drawY = clamp(sp.y - slotLiftPx - extraAmbushLift - extraSquadLift, topSafeCeilY, botSafeFloorY);
      // Keep center aim reticle zone open in SquadCam (never cover enemy torso / crosshair)
      if (isSquadCamOverlay) {
        const aimCx = hudW * 0.5;
        const aimCy = hudH * 0.44;
        if (Math.abs(drawX - aimCx) < (84 + estW * 0.35) && Math.abs(drawY - aimCy) < 44) {
          drawY = Math.max(topSafeCeilY, aimCy - 50 - estH * 0.5);
        }
      }
      // Deterministic vertical separation (>= 36px Y in <= 90px / pill-width X zone) with top & bottom stack fallback
      for (let pass = 0; pass < 6 && placedN > 0; pass++) {
        let hitAny = false;
        for (let pi = 0; pi < placedN; pi++) {
          const minDx = Math.max(90, (estW + pW[pi]) * 0.5 + 8);
          const minDy = Math.max(36, Math.ceil((estH + pH[pi]) * 0.5 + 12));
          if (Math.abs(drawX - pX[pi]) < minDx && Math.abs(drawY - pY[pi]) < minDy) {
            hitAny = true;
            const pushedY = pY[pi] - minDy;
            if (pushedY >= topSafeCeilY) {
              drawY = pushedY;
            } else {
              let maxBotY = pY[pi] + minDy;
              for (let pj = 0; pj < placedN; pj++) {
                const zDxJ = Math.max(90, (estW + pW[pj]) * 0.5 + 8);
                if (Math.abs(drawX - pX[pj]) < zDxJ) {
                  const mDyJ = Math.max(36, Math.ceil((estH + pH[pj]) * 0.5 + 12));
                  if (pY[pj] + mDyJ > maxBotY) maxBotY = pY[pj] + mDyJ;
                }
              }
              if (maxBotY <= botSafeFloorY) {
                drawY = maxBotY;
              } else {
                const dirSide = drawX >= pX[pi] ? 1 : -1;
                const latDx = (estW + pW[pi]) * 0.5 + 10;
                drawX = clamp(pX[pi] + dirSide * latDx, estW * 0.5 + 14, hudW - estW * 0.5 - (isSquadCamOverlay ? 108 : 14));
              }
            }
            break;
          }
        }
        if (!hitAny) break;
      }
      // Check post-resolution residual overlap (diagnostic only)
      for (let pi = 0; pi < placedN; pi++) {
        if (Math.abs(drawX - pX[pi]) < (estW + pW[pi]) * 0.5 && Math.abs(drawY - pY[pi]) < (estH + pH[pi]) * 0.5) {
          overlapCountFrame++;
        }
      }
      if (placedN < pX.length) {
        pX[placedN] = drawX;
        pY[placedN] = drawY;
        pW[placedN] = estW;
        pH[placedN] = estH;
        placedN++;
      }
      ctx.save();
      ctx.globalAlpha = ft.kind === 'move_halt'
        ? clamp(p < 0.78 ? 1 : (1 - p) / 0.22, 0, 1)
        : clamp(1 - p * p * 0.85, 0, 1);
      if (ft.kind === 'damage_hp') {
        ctx.font = '900 13.5px system-ui, -apple-system, sans-serif';
        const tw = Math.ceil(ctx.measureText(ft.text).width + 14);
        const th = 22;
        ctx.fillStyle = ft.bgColor || 'rgba(11, 16, 24, 0.96)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(drawX - tw * 0.5, drawY - th * 0.5, tw, th, 5);
        else ctx.rect(drawX - tw * 0.5, drawY - th * 0.5, tw, th);
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || ft.color || '#c8d2dc';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = ft.color || '#fff1f2';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ft.text, drawX, drawY + 0.5);
        this._lastDamagePopupRect = {
          text: ft.text,
          x: Math.round(drawX),
          y: Math.round(drawY),
          w: tw,
          h: th,
          inViewport: drawY >= topSafeCeilY && drawY <= botSafeFloorY && drawX >= 10 && drawX <= hudW - 10,
          ts: performance.now()
        };
      } else if (ft.kind === 'unit_reaction') {
        const popScale = p < 0.14 ? (0.82 + 0.24 * (p / 0.14)) : p < 0.24 ? (1.06 - 0.06 * ((p - 0.14) / 0.10)) : 1.0;
        ctx.translate(drawX, drawY);
        ctx.scale(popScale, popScale);
        ctx.font = '800 11.5px system-ui, -apple-system, sans-serif';
        const tw = Math.ceil(ctx.measureText(ft.text).width + 14);
        const th = 19;
        ctx.fillStyle = ft.bgColor || 'rgba(15, 23, 36, 0.93)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(-tw * 0.5, -th * 0.5, tw, th, 4);
        else ctx.rect(-tw * 0.5, -th * 0.5, tw, th);
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || ft.color || '#c8d2dc';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = ft.color || '#d8dfe6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ft.text, 0, 0.5);
      } else if (ft.large) {
        ctx.font = ft.kind === 'move_halt' || ft.kind === 'ambush_intercept'
          ? '900 14.5px system-ui, -apple-system, sans-serif'
          : '800 16px system-ui, -apple-system, sans-serif';
        const tw = ctx.measureText(ft.text).width + 24;
        const th = ft.kind === 'move_halt' || ft.kind === 'ambush_intercept' ? 28 : 30;
        ctx.fillStyle = ft.bgColor || 'rgba(10, 12, 18, 0.94)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(drawX - tw * 0.5, drawY - th * 0.5, tw, th, 6);
        else ctx.rect(drawX - tw * 0.5, drawY - th * 0.5, tw, th);
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || ft.color || '#c8d2dc';
        ctx.lineWidth = ft.kind === 'ambush_intercept' ? 2.4 : 2.0;
        ctx.stroke();
        ctx.fillStyle = ft.color || '#d8dfe6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ft.text, drawX, drawY + 0.5);
      } else {
        // Stage 2.15a Node 3: Render floating status pills ("ОБОРОНА ✓" / "DEFENSE ✓" etc.) on compact dark #0B1018 badge with 1px border
        ctx.font = '800 12.5px system-ui, -apple-system, sans-serif';
        const tw = Math.ceil(ctx.measureText(ft.text).width + 14);
        const th = 22;
        ctx.fillStyle = ft.bgColor || 'rgba(11, 16, 24, 0.90)';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(drawX - tw * 0.5, drawY - th * 0.5, tw, th, 4);
        else ctx.rect(drawX - tw * 0.5, drawY - th * 0.5, tw, th);
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || ft.color || 'rgba(200, 210, 220, 0.78)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = ft.color || '#d8dfe6';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ft.text, drawX, drawY + 0.5);
      }
      ctx.restore();
    }
    this._lastFloatingOverlapCount = overlapCountFrame;

    // 4a-bis. Diegetic 0-GC Micro-Callouts above squads (1.2-1.6s, compact HUD-safe pill!)
    if (Array.isArray(this._calloutPool) && !uiState.cinemaDemoActive && !uiState.isPanorama) {
      const isSq = Boolean(this.renderer3d?.isSquadCamActive?.());
      for (let ci = 0; ci < this._calloutPool.length; ci++) {
        const co = this._calloutPool[ci];
        if (!co || !co.active) continue;
        co.elapsed += dtMs;
        if (co.elapsed >= co.duration) {
          co.active = false;
          continue;
        }
        const sp = this.renderer3d.projectTileToScreen(state, co.gx, co.gy, 1.38);
        if (!sp || !sp.visible) continue;
        const p = clamp(co.elapsed / Math.max(1, co.duration), 0, 1);
        const alpha = p < 0.14 ? (p / 0.14) : (p > 0.72 ? Math.max(0, (1 - p) / 0.28) : 1.0);
        const driftY = p * 18;
        ctx.save();
        ctx.globalAlpha = alpha * 0.94;
        ctx.font = '700 10px system-ui, -apple-system, sans-serif';
        const tw = Math.ceil(ctx.measureText(co.text).width + 12);
        const th = 17;
        // Clamp cleanly inside safe center band so callouts NEVER overlap top bar, BL status card, BR weapon dock,
        // OR any active floatingTexts banner (e.g. `★ Отличный...` vs `Перезарядка!`)!
        const minX = isSq ? 268 : 16;
        const maxX = Math.max(minX + 10, this.viewW - (isSq ? 268 : 16) - tw);
        const drawX = clamp(Math.round(sp.x - tw * 0.5), minX, maxX);
        let drawY = clamp(Math.round(sp.y - 24 - driftY), 54, this.viewH - (isSq ? 210 : 72));
        for (let pass = 0; pass < 4 && placedN > 0; pass++) {
          let hitFt = false;
          for (let pi = 0; pi < placedN; pi++) {
            const ftL = pX[pi] - pW[pi] * 0.5 - 4;
            const ftR = pX[pi] + pW[pi] * 0.5 + 4;
            const ftT = pY[pi] - pH[pi] * 0.5 - 4;
            const ftB = pY[pi] + pH[pi] * 0.5 + 4;
            if (drawX < ftR && drawX + tw > ftL && drawY < ftB && drawY + th > ftT) {
              hitFt = true;
              const upY = Math.round(ftT - th - 6);
              drawY = upY >= 54 ? upY : Math.round(ftB + 6);
              break;
            }
          }
          if (!hitFt) break;
        }
        const borderCol = co.tone === 'contact'
          ? 'rgba(251, 113, 133, 0.85)'
          : co.tone === 'overwatch'
            ? 'rgba(74, 178, 108, 0.82)'
            : 'rgba(164, 176, 190, 0.44)';
        const textCol = co.tone === 'contact'
          ? '#fecdd3'
          : co.tone === 'overwatch'
            ? '#d1fae5'
            : '#e2e8f0';
        roundRectPath(ctx, drawX, drawY, tw, th, 4);
        ctx.fillStyle = 'rgba(8, 12, 18, 0.84)';
        ctx.fill();
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.fillStyle = textCol;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(co.text, drawX + tw * 0.5, drawY + th * 0.5 + 0.5);
        ctx.restore();
      }
    }

    // 4b. Concise SquadCam Tactical Hit-Marker Cross (~180-240ms, zero hot-loop GC)
    if (Array.isArray(this._hitMarkers)) {
      for (let hi = 0; hi < this._hitMarkers.length; hi++) {
        const hm = this._hitMarkers[hi];
        if (!hm.active) continue;
        hm.elapsed += dtMs;
        if (hm.elapsed >= hm.delay + hm.duration) {
          hm.active = false;
          continue;
        }
        if (hm.elapsed < hm.delay) continue;
        const hp = clamp((hm.elapsed - hm.delay) / Math.max(1, hm.duration), 0, 1);
        const sp = this.renderer3d.projectTileToScreen(state, hm.gx, hm.gy, 0.94);
        if (!sp || !sp.visible) continue;
        const alpha = hp < 0.16 ? (hp / 0.16) : Math.pow(1 - (hp - 0.16) / 0.84, 1.35);
        const gap = 4.5 + hp * 4.5;
        const arm = hm.killed ? (12.0 + hp * 3.2) : (9.2 + hp * 2.4);
        const isKnife = hm.weaponMode === 'knife';
        const col = isKnife
          ? '#67e8f9'
          : hm.killed
            ? '#ff4d4f'
            : hm.weaponMode === 'rpg'
              ? '#c8d2dc'
              : hm.weaponMode === 'grenade'
                ? '#6ee7b7'
                : '#fffbeb';
        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.lineCap = 'round';
        // Crisp dark outline so cross reads over both bright muzzle flash and misty corridor
        ctx.strokeStyle = 'rgba(6, 10, 16, 0.92)';
        ctx.lineWidth = hm.killed ? 4.6 : 3.9;
        ctx.beginPath();
        ctx.moveTo(sp.x - gap - arm, sp.y - gap - arm); ctx.lineTo(sp.x - gap, sp.y - gap);
        ctx.moveTo(sp.x + gap, sp.y - gap); ctx.lineTo(sp.x + gap + arm, sp.y - gap - arm);
        ctx.moveTo(sp.x - gap - arm, sp.y + gap + arm); ctx.lineTo(sp.x - gap, sp.y + gap);
        ctx.moveTo(sp.x + gap, sp.y + gap); ctx.lineTo(sp.x + gap + arm, sp.y + gap + arm);
        ctx.stroke();

        ctx.strokeStyle = col;
        ctx.lineWidth = hm.killed ? 2.6 : 2.2;
        ctx.stroke();
        // Weapon-coded accent: blast shock ring for Grenade/RPG, crisp steel diagonal slash for Knife intercept
        if (hm.weaponMode === 'grenade' || hm.weaponMode === 'rpg') {
          const ringR = (hm.weaponMode === 'rpg' ? 11 : 9) + hp * (hm.weaponMode === 'rpg' ? 13 : 9);
          ctx.strokeStyle = col;
          ctx.globalAlpha = clamp(alpha * 0.52, 0, 1);
          ctx.lineWidth = hm.weaponMode === 'rpg' ? 2.0 : 1.5;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, ringR, 0, Math.PI * 2);
          ctx.stroke();
        } else if (isKnife) {
          const slashSpan = 16 + hp * 8;
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(sp.x - slashSpan, sp.y + slashSpan * 0.65);
          ctx.lineTo(sp.x + slashSpan, sp.y - slashSpan * 0.65);
          ctx.stroke();
        }
        if (hm.killed) {
          ctx.globalAlpha = clamp(alpha, 0, 1);
          ctx.fillStyle = '#d8dfe6';
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, isKnife ? 2.8 : 2.3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Drain blocking animations timer cleanly in 3D mode (in-place compaction, 0 GC!)
    if (this.animations.length > 0) {
      let animWrite = 0;
      for (let ai = 0; ai < this.animations.length; ai++) {
        const a = this.animations[ai];
        a.elapsed += dtMs;
        if (a.elapsed < a.duration) this.animations[animWrite++] = a;
      }
      this.animations.length = animWrite;
    }
  }

  // ── Private Rendering Passes ──

  _tileToWorld(state, gx, gy) {
    const ix = clamp(Math.round(gx), 0, state.width - 1);
    const iy = clamp(Math.round(gy), 0, state.height - 1);
    const elev = getElevation(state, ix, iy);
    return this._isoFn(gx, gy, elev);
  }

  _drawBackdrop(ctx, state, W, H, isFlir = false) {
    const weather = state?.weather || 'clear';
    const mapGen = state?.scenario?.mapGen || 'random';
    const isUrban = mapGen === 'urban' || mapGen === 'siege' || mapGen === 'industrial';
    const bg = ctx.createRadialGradient(W * 0.5, H * 0.48, 80, W * 0.5, H * 0.5, Math.max(W, H) * 0.85);
    if (isFlir) {
      bg.addColorStop(0, '#1e2329');
      bg.addColorStop(0.6, '#13171c');
      bg.addColorStop(1, '#0b0e12');
    } else if (weather === 'winter_frost') {
      bg.addColorStop(0, '#4a5562');
      bg.addColorStop(0.6, '#36404c');
      bg.addColorStop(1, '#252d36');
    } else if (isUrban) {
      bg.addColorStop(0, '#2a3036');
      bg.addColorStop(0.6, '#1f252b');
      bg.addColorStop(1, '#161b20');
    } else if (weather === 'mud_thaw') {
      bg.addColorStop(0, '#2e2f24');
      bg.addColorStop(0.6, '#23241b');
      bg.addColorStop(1, '#181913');
    } else {
      bg.addColorStop(0, '#2c3024');
      bg.addColorStop(0.6, '#22261c');
      bg.addColorStop(1, '#171a13');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
  }

  /**
   * Seamless procedural surrounding terrain apron outside the active AO [0..w-1, 0..h-1]
   * so the battlefield fills the entire 16:9 screen continuously with roads, fields & city outskirts.
   */
  _renderBorderlandApron(ctx, state, timeSec, isFlir = false, isHd = false) {
    const w = state.width;
    const h = state.height;
    const margin = 9;
    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    const weather = state.weather || 'clear';
    const mapGen = state.scenario?.mapGen || 'random';
    const isUrban = mapGen === 'urban' || mapGen === 'siege' || mapGen === 'industrial';

    const baseFill = isFlir
      ? '#161b21'
      : weather === 'winter_frost'
        ? '#586470'
        : isUrban
          ? '#26292d'
          : weather === 'mud_thaw'
            ? '#333224'
            : '#2e3224';
    const altFill = isFlir
      ? '#12161b'
      : weather === 'winter_frost'
        ? '#4f5b67'
        : isUrban
          ? '#202327'
          : weather === 'mud_thaw'
            ? '#2b2a1f'
            : '#272b1f';
    const roadFill = isFlir ? '#1c222a' : weather === 'winter_frost' ? '#49525c' : '#34373b';

    // Visible world bounds for fast frustum culling
    const padX = (this.viewW * 0.65) / this.zoom;
    const padY = (this.viewH * 0.65) / this.zoom;

    ctx.save();
    for (let y = -margin; y < h + margin; y++) {
      for (let x = -margin; x < w + margin; x++) {
        if (x >= 0 && x < w && y >= 0 && y < h) continue;
        const p = this._isoFn(x, y, 0);
        if (
          p.x < this.camX - padX ||
          p.x > this.camX + padX ||
          p.y < this.camY - padY ||
          p.y > this.camY + padY
        ) {
          continue;
        }

        // Extend edge roads and rivers straight into surrounding borderland
        const clampedX = clamp(x, 0, w - 1);
        const clampedY = clamp(y, 0, h - 1);
        const edgeTile = state.grid[clampedY]?.[clampedX];
        const isExtRoad =
          edgeTile &&
          (edgeTile.type === 'road' || edgeTile.type === 'bridge') &&
          ((x < 0 || x >= w) ? y >= 0 && y < h : x >= 0 && x < w);
        const isExtWater =
          edgeTile &&
          edgeTile.type === 'water' &&
          ((x < 0 || x >= w) ? y >= 0 && y < h : x >= 0 && x < w);
        const waterFill = isFlir ? '#0d1116' : weather === 'winter_frost' ? '#6c95b0' : '#0f293d';

        const n = hash2d(x, y, 211);
        ctx.save();
        ctx.translate(p.x, p.y);
        drawIsoDiamondPath(ctx, hw + 0.6, hh + 0.35);
        ctx.fillStyle = isExtWater ? waterFill : isExtRoad ? roadFill : n > 0.5 ? baseFill : altFill;
        ctx.fill();
        ctx.strokeStyle = isHd ? 'rgba(8, 11, 15, 0.12)' : 'rgba(10, 14, 18, 0.16)';
        ctx.lineWidth = 0.55;
        ctx.stroke();

        // Subtle out-of-sector silhouettes (dim ruined roofs or sparse burnt shelterbelts)
        if (!isExtRoad && !isExtWater && isUrban && n > 0.64) {
          ctx.fillStyle = isFlir ? 'rgba(28, 34, 42, 0.72)' : 'rgba(20, 23, 27, 0.75)';
          ctx.fillRect(-10, -8, 20, 10);
          ctx.fillStyle = isFlir ? 'rgba(38, 46, 56, 0.78)' : 'rgba(32, 36, 42, 0.78)';
          ctx.fillRect(-10, -10, 20, 3);
        } else if (!isExtRoad && !isExtWater && !isUrban && n > 0.78) {
          ctx.fillStyle = isFlir
            ? 'rgba(32, 39, 48, 0.6)'
            : weather === 'winter_frost'
              ? 'rgba(65, 82, 72, 0.52)'
              : 'rgba(34, 32, 22, 0.6)';
          ctx.beginPath();
          ctx.arc(-4, -3, 4.8, 0, Math.PI * 2);
          ctx.arc(5, -1, 3.8, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  _renderSectorBoundary(ctx, state, isFlir) {
    const w = state.width;
    const h = state.height;
    const n = this._isoFn(0, 0, 0);
    const e = this._isoFn(w - 1, 0, 0);
    const s = this._isoFn(w - 1, h - 1, 0);
    const west = this._isoFn(0, h - 1, 0);

    ctx.save();
    ctx.strokeStyle = isFlir ? 'rgba(226, 232, 240, 0.38)' : 'rgba(224, 168, 54, 0.42)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(n.x, n.y - TILE_H * 0.5);
    ctx.lineTo(e.x + TILE_W * 0.5, e.y);
    ctx.lineTo(s.x, s.y + TILE_H * 0.5);
    ctx.lineTo(west.x - TILE_W * 0.5, west.y);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _renderTerrainPass(ctx, state, timeSec, isHd = false, isFlir = false) {
    if (!isHd) {
      for (let y = 0; y < state.height; y++) {
        for (let x = 0; x < state.width; x++) {
          const tile = state.grid[y][x];
          const elev = getElevation(state, x, y);
          const p = this._isoFn(x, y, elev);

          ctx.save();
          ctx.translate(p.x, p.y);
          TerrGfx.drawGround(ctx, state, tile, elev, timeSec);
          TerrGfx.drawInnerCliffFaces(ctx, state, x, y, elev);
          ctx.restore();
        }
      }
      return;
    }

    // 2.5D HD Fast-Blit Terrain Pass (high-res pre-baked tiles + biome-aware variants + seamless feathered edges)
    const packKey = isFlir ? 'flir' : (state.weather || 'clear');
    const pack = hdAtlas.getWeatherPack(packKey);
    const mapGen = state.scenario?.mapGen || 'random';
    const isIndustrialMap = mapGen === 'industrial' || mapGen === 'siege';
    const isUrbanMap = mapGen === 'urban' || mapGen === 'siege' || mapGen === 'industrial';
    const isSteppeFortMap =
      mapGen === 'defense' || mapGen === 'highway_ambush' || mapGen === 'random' || mapGen === 'tutorial_2';
    const isRiverMap = mapGen === 'river';
    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    const isRoadLike = (nx, ny) => {
      const nt = getTile(state, nx, ny);
      return nt && (nt.type === 'road' || nt.type === 'bridge' || nt.type === 'pontoon');
    };
    const isLandTile = (nx, ny) => {
      const nt = getTile(state, nx, ny);
      return nt && nt.type !== 'water' && nt.type !== 'bridge' && nt.type !== 'pontoon';
    };
    const railRow = Math.min(state.height - 2, Math.floor(state.height / 2) + 4);
    const railCol = Math.max(1, Math.floor(state.width / 2) - 4);

    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const tile = state.grid[y][x];
        const elev = getElevation(state, x, y);
        const p = this._isoFn(x, y, elev);
        const type = tile.type || 'grass';

        let sp = null;
        if (type === 'road') {
          const mask =
            (isRoadLike(x, y - 1) ? 1 : 0) |
            (isRoadLike(x, y + 1) ? 2 : 0) |
            (isRoadLike(x - 1, y) ? 4 : 0) |
            (isRoadLike(x + 1, y) ? 8 : 0);
          // Biome-specific roadside props: urban wrecks/poles vs steppe/highway FBS checkpoints
          const hClut = hash2d(x, y, 719);
          let cIdx = 0;
          if (isUrbanMap) {
            if (hClut > 0.89) cIdx = 1;
            else if (hClut > 0.80) cIdx = 4;
            else if (hClut > 0.72) cIdx = 2;
            else if (hClut > 0.64) cIdx = 3;
          } else if (isSteppeFortMap || isRiverMap) {
            if (hClut > 0.84) cIdx = 4; // Roadside FBS concrete blocks + sandbag checkpoint
            else if (hClut > 0.75) cIdx = 2;
          } else if (hClut > 0.90) {
            cIdx = 4;
          }
          sp = pack.roadClutter ? pack.roadClutter[cIdx][mask] : pack.road[mask];
        } else if (type === 'bridge' || type === 'pontoon') {
          const alongX = isRoadLike(x - 1, y) || isRoadLike(x + 1, y);
          // River & random maps showcase BOTH capital concrete bridges AND military PMP pontoon crossings
          const isPontoon =
            type === 'pontoon' ||
            (isRiverMap && x > Math.floor(state.width * 0.64)) ||
            (!isRiverMap && !isUrbanMap && ((x + y) % 5 === 0));
          const bVar = tileHashInt(x, y, 2, 149);
          if (isPontoon && pack.bridgePontoonX) {
            sp = alongX ? pack.bridgePontoonX[bVar] : pack.bridgePontoonY[bVar];
          } else if (pack.bridgeConcreteX) {
            sp = alongX ? pack.bridgeConcreteX[bVar] : pack.bridgeConcreteY[bVar];
          } else {
            sp = alongX ? pack.bridgeX : pack.bridgeY;
          }
        } else if (type === 'water') {
          const adjRoadX = isRoadLike(x - 1, y) || isRoadLike(x + 1, y);
          const adjRoadY = isRoadLike(x, y - 1) || isRoadLike(x, y + 1);
          const isBrokenBridge =
            Boolean(tile.scorched) && (adjRoadX || adjRoadY);
          if (isBrokenBridge && pack.brokenBridgeX) {
            sp = adjRoadX ? pack.brokenBridgeX : pack.brokenBridgeY;
          } else {
            const isShore =
              isLandTile(x - 1, y) || isLandTile(x + 1, y) || isLandTile(x, y - 1) || isLandTile(x, y + 1);
            if (isShore && pack.waterShore) {
              sp = pack.waterShore[tileHashInt(x, y, pack.waterShore.length, 19)];
            } else {
              sp = pack.water[tileHashInt(x, y, pack.water.length, 13)];
            }
          }
        } else if (type === 'crater') {
          sp = pack.crater[tileHashInt(x, y, pack.crater.length, 29)];
        } else if (type === 'trench') {
          sp = pack.trench[tileHashInt(x, y, pack.trench.length, 43)];
        } else if (type === 'ruins') {
          sp = pack.ruins[tileHashInt(x, y, pack.ruins.length, 61)];
        } else if (type === 'forest') {
          sp = tile.scorched && pack.forestBaseScorched
            ? pack.forestBaseScorched
            : pack.forestBase[tileHashInt(x, y, pack.forestBase.length, 73)];
        } else if (type === 'building' || type === 'urban_block') {
          if (isIndustrialMap && pack.industrialGround) {
            sp = pack.industrialGround[2 + tileHashInt(x, y, 2, 89)];
          } else {
            sp = pack.urbanBase[tileHashInt(x, y, pack.urbanBase.length, 89)];
          }
        } else if (type === 'minefield') {
          const visibleMine =
            tile.mineOwner === 'player' ||
            (Array.isArray(tile.mineDetectedBy) && tile.mineDetectedBy.includes('player'));
          if (visibleMine) {
            sp = Array.isArray(pack.mineVisible)
              ? pack.mineVisible[tileHashInt(x, y, pack.mineVisible.length, 127)]
              : pack.mineVisible;
          } else {
            sp = pack.mineHidden;
          }
        } else {
          // Biome-aware open ground: Avdiivka railway tracks & factory yards / Steppe dragon's teeth & AT ditches
          if (isIndustrialMap && pack.industrialGround) {
            if (y === railRow && x >= 1 && x <= state.width - 2) {
              sp = pack.industrialGround[0]; // Continuous factory rail spur along X
            } else if (x === railCol && y >= 1 && y <= state.height - 2) {
              sp = pack.industrialGround[1]; // Rail spur along Y
            } else if (elev >= 1 || hash2d(x, y, 521) > 0.56) {
              sp = pack.industrialGround[2 + tileHashInt(x, y, 2, 107)];
            } else {
              sp = pack.grass[tileHashInt(x, y, pack.grass.length, 107)];
            }
          } else if (isSteppeFortMap && pack.fortifiedGrass) {
            const hFort = hash2d(x, y, 811);
            const nearDefenseLine =
              (mapGen === 'defense' && y >= Math.floor(state.height * 0.28) && y <= Math.floor(state.height * 0.72) && hFort > 0.62) ||
              (mapGen === 'highway_ambush' && Math.abs(x - Math.floor(state.width / 2)) <= 4 && hFort > 0.74) ||
              ((mapGen === 'random' || mapGen === 'tutorial_2') && hFort > 0.85);
            if (nearDefenseLine) {
              sp = pack.fortifiedGrass[tileHashInt(x, y, pack.fortifiedGrass.length, 163)];
            } else {
              sp = pack.grass[tileHashInt(x, y, pack.grass.length, 107)];
            }
          } else {
            sp = pack.grass[tileHashInt(x, y, pack.grass.length, 107)];
          }
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        hdAtlas.blit(ctx, sp, 0, 0);

        // Persistent tank tread / muddy wheel rut prints along vehicle movement routes
        if (type !== 'water' && type !== 'bridge' && this._trackMarks.size > 0) {
          const rut = this._trackMarks.get(`${x},${y}`);
          if (rut) {
            const rutSp = hdAtlas.getTrackRutDecal(rut.axis, rut.isTracked, isFlir);
            if (rutSp) hdAtlas.blit(ctx, rutSp, 0, 0);
          }
        }

        // Subtle elevation shading & battle scorch mark
        if (elev > 0 && !isFlir) {
          drawIsoDiamondPath(ctx, hw, hh);
          ctx.fillStyle = `rgba(255, 248, 224, ${(elev * 0.028).toFixed(3)})`;
          ctx.fill();
        }
        if (tile.scorched && type !== 'water' && type !== 'crater') {
          ctx.save();
          ctx.scale(1, 0.48);
          const scGrad = ctx.createRadialGradient(0, 2, 1.5, 0, 2, 14);
          if (isFlir) {
            scGrad.addColorStop(0, 'rgba(12, 16, 20, 0.34)');
            scGrad.addColorStop(0.55, 'rgba(12, 16, 20, 0.16)');
            scGrad.addColorStop(1, 'rgba(12, 16, 20, 0)');
          } else {
            scGrad.addColorStop(0, 'rgba(18, 15, 13, 0.36)');
            scGrad.addColorStop(0.55, 'rgba(20, 17, 14, 0.16)');
            scGrad.addColorStop(1, 'rgba(20, 17, 14, 0)');
          }
          ctx.fillStyle = scGrad;
          ctx.beginPath();
          ctx.arc(0, 2, 14, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Ultra-subtle muted tactical grid (preserves seamless diorama canvas + cover legibility)
        drawIsoDiamondPath(ctx, hw, hh);
        if (type === 'trench' || type === 'ruins' || type === 'bunker' || type === 'crater') {
          ctx.strokeStyle = isFlir ? 'rgba(155, 175, 195, 0.22)' : 'rgba(214, 196, 146, 0.24)';
          ctx.lineWidth = 0.85;
        } else if (type === 'building' || type === 'forest') {
          ctx.strokeStyle = isFlir ? 'rgba(130, 145, 162, 0.16)' : 'rgba(145, 170, 142, 0.17)';
          ctx.lineWidth = 0.75;
        } else {
          ctx.strokeStyle = isFlir
            ? 'rgba(105, 120, 138, 0.11)'
            : type === 'water' ? 'rgba(10, 30, 52, 0.22)' : 'rgba(10, 14, 18, 0.14)';
          ctx.lineWidth = 0.55;
        }
        ctx.stroke();

        TerrGfx.drawInnerCliffFaces(ctx, state, x, y, elev);
        ctx.restore();
      }
    }
  }

  /**
   * Draw a crisp tactical zone overlay over a tile set:
   * - Ultra-transparent interior tint (alpha 0.08-0.11) so asphalt, craters & mud remain 100% readable
   * - Clean outer perimeter contour ONLY on boundary edges (zero muddy inner grid paint!)
   * - Neat tactical corner ticks ("угловые засечки") at outer zone corners.
   */
  _drawTileSetZone(ctx, state, coords, opts = {}) {
    if (!Array.isArray(coords) || coords.length === 0) return;
    const {
      fill = 'rgba(74, 222, 128, 0.09)',
      stroke = 'rgba(74, 222, 128, 0.78)',
      lineWidth = 1.75,
      dashed = false,
      dashPattern = [6, 4],
      dashOffset = 0,
      cornerTicks = true
    } = opts;

    const w = state.width;
    const h = state.height;
    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;

    const tileSet = new Set();
    const valid = [];
    for (const c of coords) {
      if (!c || c.x < 0 || c.y < 0 || c.x >= w || c.y >= h) continue;
      const key = c.y * w + c.x;
      if (tileSet.has(key)) continue;
      tileSet.add(key);
      valid.push(c);
    }
    if (valid.length === 0) return;

    ctx.save();

    // Pass 1: Subtle translucent interior fill (alpha ~0.08-0.11)
    ctx.fillStyle = fill;
    ctx.beginPath();
    for (const c of valid) {
      const p = this._tileToWorld(state, c.x, c.y);
      ctx.moveTo(p.x, p.y - hh);
      ctx.lineTo(p.x + hw, p.y);
      ctx.lineTo(p.x, p.y + hh);
      ctx.lineTo(p.x - hw, p.y);
      ctx.closePath();
    }
    ctx.fill();

    // Pass 2: Crisp outer perimeter edges ONLY where neighbor is outside tileSet
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (dashed) {
      ctx.setLineDash(dashPattern);
      ctx.lineDashOffset = dashOffset;
    }

    const has = (x, y) => x >= 0 && y >= 0 && x < w && y < h && tileSet.has(y * w + x);
    ctx.beginPath();
    for (const c of valid) {
      const p = this._tileToWorld(state, c.x, c.y);
      const x = c.x;
      const y = c.y;
      const topX = p.x;
      const topY = p.y - hh;
      const rightX = p.x + hw;
      const rightY = p.y;
      const botX = p.x;
      const botY = p.y + hh;
      const leftX = p.x - hw;
      const leftY = p.y;

      if (!has(x, y - 1)) { ctx.moveTo(topX, topY); ctx.lineTo(rightX, rightY); } // NE edge
      if (!has(x + 1, y)) { ctx.moveTo(rightX, rightY); ctx.lineTo(botX, botY); } // SE edge
      if (!has(x, y + 1)) { ctx.moveTo(botX, botY); ctx.lineTo(leftX, leftY); } // SW edge
      if (!has(x - 1, y)) { ctx.moveTo(leftX, leftY); ctx.lineTo(topX, topY); } // NW edge
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Pass 3: Crisp tactical corner ticks ("угловые засечки") at outer convex vertices
    if (cornerTicks) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth + 0.55;
      ctx.beginPath();
      const tick = 0.22; // 22% along each exposed corner edge
      for (const c of valid) {
        const p = this._tileToWorld(state, c.x, c.y);
        const nN = has(c.x, c.y - 1);
        const nE = has(c.x + 1, c.y);
        const nS = has(c.x, c.y + 1);
        const nW = has(c.x - 1, c.y);
        const topX = p.x, topY = p.y - hh;
        const rightX = p.x + hw, rightY = p.y;
        const botX = p.x, botY = p.y + hh;
        const leftX = p.x - hw, leftY = p.y;

        // Convex outer corner ticks (two adjacent missing neighbors)
        if (!nW && !nN) {
          ctx.moveTo(topX - hw * tick, topY + hh * tick);
          ctx.lineTo(topX, topY);
          ctx.lineTo(topX + hw * tick, topY + hh * tick);
        }
        if (!nN && !nE) {
          ctx.moveTo(rightX - hw * tick, rightY - hh * tick);
          ctx.lineTo(rightX, rightY);
          ctx.lineTo(rightX - hw * tick, rightY + hh * tick);
        }
        if (!nE && !nS) {
          ctx.moveTo(botX + hw * tick, botY - hh * tick);
          ctx.lineTo(botX, botY);
          ctx.lineTo(botX - hw * tick, botY - hh * tick);
        }
        if (!nS && !nW) {
          ctx.moveTo(leftX + hw * tick, leftY + hh * tick);
          ctx.lineTo(leftX, leftY);
          ctx.lineTo(leftX + hw * tick, leftY - hh * tick);
        }
      }
      ctx.stroke();
    }

    ctx.restore();
  }

  _renderHighlights(ctx, state, uiState, timeSec) {
    const hi = state.highlights || {};
    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 5);

    // Special ability ground envelope (Step 4: transparent interior contour for Recon UAV!)
    if (uiState.abilityZone?.tiles?.length) {
      const az = uiState.abilityZone;
      const isReconAz = az.kind === 'recon' || az.kind === 'recon_designator';
      const strokeCol = az.kind === 'resupply' ? 'rgba(45, 212, 191, 0.86)' : 'rgba(34, 211, 238, 0.86)';
      const fillCol = isReconAz
        ? 'rgba(0, 0, 0, 0)'
        : (az.kind === 'resupply' ? 'rgba(45, 212, 191, 0.065)' : 'rgba(34, 211, 238, 0.065)');
      this._drawTileSetZone(ctx, state, az.tiles, {
        fill: fillCol,
        stroke: strokeCol,
        lineWidth: 2.0,
        dashed: true,
        dashPattern: [7, 4]
      });
      if (az.targetTiles?.length) {
        this._drawTileSetZone(ctx, state, az.targetTiles, {
          fill: 'rgba(34, 211, 238, 0.20)',
          stroke: 'rgba(103, 232, 249, 0.96)',
          lineWidth: 2.2
        });
      }
    }
    if (uiState.reconHoverTiles?.length) {
      this._drawTileSetZone(ctx, state, uiState.reconHoverTiles, {
        fill: 'rgba(0, 0, 0, 0)',
        stroke: 'rgba(125, 211, 252, 0.92)',
        lineWidth: 1.8,
        dashed: true,
        dashPattern: [5, 3]
      });
    }

    // Weapon Attack Range Contour (2D / 2.5D mode): Thin dashed contour ONLY when ap > 0 (ZERO solid yellow fill on empty tiles!)
    const sel2d = getSelectedUnit(state);
    const sel2dHasAp = Boolean(sel2d && sel2d.alive && (sel2d.ap || 0) > 0);
    if (sel2dHasAp && !sel2d.acted && uiState.attackRangeGrid?.tiles?.length) {
      const dim = Boolean(uiState.hoverAttackRangeGrid);
      this._drawTileSetZone(ctx, state, uiState.attackRangeGrid.tiles, {
        fill: 'rgba(0, 0, 0, 0)',
        stroke: dim ? 'rgba(148, 168, 188, 0.28)' : 'rgba(148, 168, 188, 0.52)',
        lineWidth: 1.25,
        dashed: true,
        dashPattern: [5, 4]
      });
    }
    if (sel2dHasAp && uiState.hoverAttackRangeGrid?.tiles?.length) {
      const harg = uiState.hoverAttackRangeGrid;
      this._drawTileSetZone(ctx, state, harg.tiles, {
        fill: 'rgba(0, 0, 0, 0)',
        stroke: 'rgba(186, 204, 222, 0.68)',
        lineWidth: 1.35,
        dashed: true,
        dashPattern: [6, 4]
      });
      if (harg.reachableEnemies?.length) {
        const p0 = this._tileToWorld(state, harg.origin.x, harg.origin.y);
        const lang = state.lang || 'ru';
        const hitLbl = t(lang, 'range.can_hit_from_here');
        ctx.save();
        for (let i = 0; i < harg.reachableEnemies.length; i++) {
          const en = harg.reachableEnemies[i];
          const p1 = this._tileToWorld(state, en.x, en.y);
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = 'rgba(226, 232, 240, 0.85)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = 'bold 10.5px system-ui, -apple-system, sans-serif';
          const pw = ctx.measureText(hitLbl).width + 12;
          const ph = 18;
          ctx.fillStyle = 'rgba(16, 20, 26, 0.94)';
          ctx.fillRect(p1.x - pw * 0.5, p1.y - 36, pw, ph);
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1.2;
          ctx.strokeRect(p1.x - pw * 0.5, p1.y - 36, pw, ph);
          ctx.fillStyle = '#f1f5f9';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(hitLbl, p1.x, p1.y - 27);
        }
        ctx.restore();
      }
    }

    if (sel2dHasAp && hi.fpvRange?.length) {
      const isFiber2d = sel2d?.typeId === 'fpv_fiber';
      this._drawTileSetZone(ctx, state, hi.fpvRange, {
        fill: 'rgba(0, 0, 0, 0)',
        stroke: 'rgba(148, 168, 188, 0.52)',
        lineWidth: isFiber2d ? 1.4 : 1.5,
        dashed: !isFiber2d,
        dashPattern: [6, 4]
      });
    }
    const calmMoves = sel2dHasAp ? (hi.move || []).filter((m) => {
      if (!m || m.smartTier !== 'post_salvo_calm') return false;
      const occ = getUnitAt(state, m.x, m.y);
      return !(occ && occ.alive && occ.uid !== sel2d?.uid);
    }) : [];
    const activeMoves = (sel2dHasAp || state.activeActionMode === 'paratroop') ? (hi.move || []).filter((m) => {
      if (!m || m.smartTier === 'post_salvo_calm' || m.smartTier === 'forbidden') return false;
      const occ = getUnitAt(state, m.x, m.y);
      return !(occ && occ.alive && occ.uid !== sel2d?.uid);
    }) : [];
    const isRecon2d = Boolean(sel2d && (sel2d.typeId === 'rec' || sel2d.typeId === 'uav'));
    if (activeMoves.length > 0) {
      if (isRecon2d) {
        this._drawTileSetZone(ctx, state, activeMoves, {
          fill: 'rgba(0, 0, 0, 0)',
          stroke: '#4CC9F0',
          lineWidth: 2,
          dashed: true,
          dashPattern: [6, 4]
        });
      } else {
        const coverMoves2d = [];
        const openMoves2d = [];
        for (let i = 0; i < activeMoves.length; i++) {
          const m = activeMoves[i];
          const mt = getTile(state, m.x, m.y);
          const isCov = Boolean(
            m.smartTier === 'emerald_cover' ||
            (mt && (mt.type === 'building' || mt.type === 'ruins' || mt.type === 'trench' || mt.type === 'bunker' || mt.type === 'forest'))
          );
          if (isCov) coverMoves2d.push(m);
          else openMoves2d.push(m);
        }
        const isSteppe2d = state.scenarioId === 'free_battle';
        if (openMoves2d.length > 0) {
          this._drawTileSetZone(ctx, state, openMoves2d, {
            fill: isSteppe2d ? 'rgba(20, 242, 186, 0.20)' : 'rgba(34, 232, 118, 0.18)',
            stroke: isSteppe2d ? '#1CF2BA' : '#22E876',
            lineWidth: isSteppe2d ? 2.6 : 2.4,
            dashed: true,
            dashPattern: [6, 4]
          });
        }
        if (coverMoves2d.length > 0) {
          this._drawTileSetZone(ctx, state, coverMoves2d, {
            fill: isSteppe2d ? 'rgba(56, 245, 132, 0.24)' : 'rgba(56, 245, 132, 0.22)',
            stroke: '#38F584',
            lineWidth: 2.5,
            dashed: true,
            dashPattern: [6, 4]
          });
        }
      }
    }
    if (calmMoves.length > 0) {
      this._drawTileSetZone(ctx, state, calmMoves, {
        fill: 'rgba(74, 222, 128, 0.025)',
        stroke: 'rgba(134, 239, 172, 0.30)',
        lineWidth: 1.1,
        dashed: true,
        dashPattern: [5, 5]
      });
    }
    const canMineMoves = sel2dHasAp ? (hi.move || []).filter((m) => m && m.canMineAfterMove) : [];
    if (canMineMoves.length > 0) {
      this._drawTileSetZone(ctx, state, canMineMoves, {
        fill: 'rgba(64, 158, 92, 0.07)',
        stroke: 'rgba(92, 186, 118, 0.78)',
        lineWidth: 1.6,
        dashed: false
      });
    }
    // Stage 5.16d Node 2: Disabled pulsing red ground pads under enemy units!
    if (sel2dHasAp && hi.recon?.length) {
      this._drawTileSetZone(ctx, state, hi.recon, {
        fill: 'rgba(0, 0, 0, 0)',
        stroke: 'rgba(56, 189, 248, 0.65)',
        lineWidth: 1.35,
        dashed: true,
        dashPattern: [5, 4]
      });
    }
    this._drawTileSetZone(ctx, state, hi.engineer, {
      fill: 'rgba(56, 189, 248, 0.09)',
      stroke: 'rgba(56, 189, 248, 0.78)',
      lineWidth: 1.7
    });
    this._drawTileSetZone(ctx, state, hi.resupply, {
      fill: 'rgba(74, 222, 128, 0.10)',
      stroke: 'rgba(134, 239, 172, 0.85)',
      lineWidth: 1.8
    });

    // Instant 4-state hovered tile reticle (reachable move / cover / attack zone / blocked-unreachable)
    const hov = state.hoverTile;
    const sel2dPre = getSelectedUnit(state);
    const sel2dNoAction = Boolean(
      sel2dPre &&
      sel2dPre.alive &&
      sel2dPre.team === 'player' &&
      ((sel2dPre.ap || 0) <= 0 || Boolean(sel2dPre.entrenched) || uiState.heldUnitIds?.has?.(sel2dPre.uid))
    );
    const hBlk2d = sel2dNoAction ? null : uiState.hoverBlockedTile;
    if (hov && !sel2dNoAction && isInBounds(state, hov.x, hov.y)) {
      const sel2d = getSelectedUnit(state);
      const hasSelPlayer2d = Boolean(sel2d && sel2d.alive && sel2d.team === 'player');
      const isSelf2d = Boolean(hasSelPlayer2d && sel2d.x === hov.x && sel2d.y === hov.y);
      const isSwap2d = Boolean(
        hasSelPlayer2d && uiState.hoverSwapTarget && uiState.hoverSwapTarget.x === hov.x && uiState.hoverSwapTarget.y === hov.y
      );
      const isBlk2d = Boolean(hBlk2d && hBlk2d.kind !== 'ally_occupied' && hBlk2d.x === hov.x && hBlk2d.y === hov.y);
      const isAtk2d = Boolean(
        hasSelPlayer2d && (
          (uiState.hoveredEnemy && uiState.hoveredEnemy.x === hov.x && uiState.hoveredEnemy.y === hov.y) ||
          (hi.attack || []).some((a) => a.x === hov.x && a.y === hov.y)
        )
      );
      const isMv2d = Boolean(
        hasSelPlayer2d && !isBlk2d && !isAtk2d && (
          uiState.hoverReachableMove || (hi.move || []).some((m) => m.x === hov.x && m.y === hov.y)
        )
      );
      const hovTile2d = state.grid?.[hov.y]?.[hov.x];
      const isCover2d = Boolean(
        isMv2d && (
          (hovTile2d && ['forest', 'trench', 'bunker', 'ruins', 'building', 'urban_block'].includes(hovTile2d.type)) ||
          hovTile2d?.hasWreck ||
          uiState.hoverArmorShielded
        )
      );
      const hKind2d = isSwap2d
        ? 'swap'
        : isBlk2d
          ? 'blocked'
          : isAtk2d
            ? 'attack'
            : isCover2d
              ? 'cover'
              : isMv2d
                ? 'move'
                : (hasSelPlayer2d && !isSelf2d)
                  ? 'unreachable'
                  : 'neutral';
      this._lastHoverState2d = { x: hov.x, y: hov.y, kind: hKind2d };

      const p = this._tileToWorld(state, hov.x, hov.y);
      ctx.save();
      ctx.translate(p.x, p.y);
      drawIsoDiamondPath(ctx, hw, hh);
      if (hKind2d === 'swap') {
        ctx.fillStyle = 'rgba(45, 212, 191, 0.20)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(45, 212, 191, 0.98)';
        ctx.lineWidth = 2.3;
        ctx.stroke();
        drawIsoDiamondPath(ctx, hw * 0.72, hh * 0.72);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.95)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.font = '900 13px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#fef08a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⇄', 0, 0);
      } else if (hKind2d === 'blocked') {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.22)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.96)';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-hw * 0.42, -hh * 0.42);
        ctx.lineTo(hw * 0.42, hh * 0.42);
        ctx.moveTo(hw * 0.42, -hh * 0.42);
        ctx.lineTo(-hw * 0.42, hh * 0.42);
        ctx.stroke();
      } else if (hKind2d === 'attack') {
        // Stage 5.16d Node 2: No red tile highlight under hovered enemies!
      } else if (hKind2d === 'cover') {
        ctx.fillStyle = 'rgba(74, 168, 100, 0.19)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(104, 198, 128, 0.92)';
        ctx.lineWidth = 2.0;
        ctx.stroke();
      } else if (hKind2d === 'move') {
        ctx.fillStyle = 'rgba(64, 154, 88, 0.16)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(96, 186, 118, 0.88)';
        ctx.lineWidth = 1.9;
        ctx.stroke();
      } else if (hKind2d === 'unreachable') {
        ctx.fillStyle = 'rgba(220, 68, 74, 0.10)';
        ctx.fill();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = 'rgba(226, 98, 104, 0.78)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      ctx.restore();
    } else {
      this._lastHoverState2d = { x: -1, y: -1, kind: 'none' };
    }
  }

  _renderThreatOverlay(ctx, state, uiState) {
    if (!uiState.showThreatMap) return;
    const tMap = uiState.threatMap;
    if (!Array.isArray(tMap)) return;

    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (state.fog?.player?.[y]?.[x]) continue;
        const val = tMap[y]?.[x] || 0;
        if (val <= 0) continue;
        const alpha = clamp(0.08 + (val / 150) * 0.30, 0.08, 0.38);
        const p = this._tileToWorld(state, x, y);
        ctx.save();
        ctx.translate(p.x, p.y);
        drawIsoDiamondPath(ctx, hw - 1, hh - 0.5);
        ctx.fillStyle = `rgba(239, 68, 68, ${alpha.toFixed(3)})`;
        ctx.fill();
        ctx.restore();
      }
    }
  }

  _renderSupplyLines(ctx, state, uiState, timeSec) {
    const links = Array.isArray(state.supplyLinks) ? state.supplyLinks : [];
    const showAll = Boolean(uiState.showSupplyLines);
    const sel = getSelectedUnit(state);
    const selIsTruck = Boolean(sel && sel.alive && sel.team === 'player' && sel.typeId === 'supply_truck');
    const selIsHq = Boolean(sel && sel.alive && sel.team === 'player' && sel.typeId === 'hq_bunker');
    const lang = state.lang || 'ru';

    // Clean map: draw ZERO blue clutter lines when "Supply" toggle is OFF and no logistics asset is selected
    if (!showAll && !selIsTruck && !selIsHq) return;

    const drawSupplyZone = (gx, gy, radius, strokeCol, fillCol, dashed = false) => {
      const tiles = [];
      const minX = Math.max(0, gx - radius);
      const maxX = Math.min(state.width - 1, gx + radius);
      const minY = Math.max(0, gy - radius);
      const maxY = Math.min(state.height - 1, gy + radius);
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          if (Math.abs(tx - gx) + Math.abs(ty - gy) <= radius) {
            tiles.push({ x: tx, y: ty });
          }
        }
      }
      this._drawTileSetZone(ctx, state, tiles, {
        fill: fillCol,
        stroke: strokeCol,
        lineWidth: 1.8,
        dashed,
        dashPattern: [6, 4],
        dashOffset: -timeSec * 10,
        cornerTicks: true
      });
    };

    const drawTruckLeashBadge = (truck) => {
      const p = this._tileToWorld(state, truck.x, truck.y);
      const dist = truck.hqDistance ?? 0;
      const maxL = truck.hqLeashMax ?? 7;
      const ok = Boolean(truck.relayActive);
      const text = ok
        ? t(lang, 'supply.leash_ok', { dist, max: maxL })
        : dist >= 90
          ? t(lang, 'supply.leash_severed')
          : t(lang, 'supply.leash_cut', { dist, max: maxL });

      ctx.save();
      ctx.font = 'bold 9.5px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(text).width + 12;
      const bx = p.x - tw * 0.5;
      const by = p.y - 48;
      roundRectPath(ctx, bx, by, tw, 17, 4);
      ctx.fillStyle = ok ? 'rgba(12, 36, 22, 0.90)' : 'rgba(68, 16, 18, 0.94)';
      ctx.fill();
      ctx.strokeStyle = ok ? '#4ade80' : '#ef4444';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = ok ? '#86efac' : '#fecaca';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, p.x, by + 8.5);
      ctx.restore();
    };

    const playerUnits = getAliveUnits(state, 'player');

    // RC4.9: Removed decorative blue R=5 perimeter zone ring around allied Field HQ.

    // 2. Supply Truck distribution zone (3-tile cyan/blue dashed ring) + blue "НУЖЕН БК" badges
    const trucksToShow = showAll
      ? playerUnits.filter((u) => u.typeId === 'supply_truck' && u.embarkedInId === null)
      : selIsTruck
        ? [sel]
        : [];
    for (const truck of trucksToShow) {
      const r = 3;
      drawSupplyZone(
        truck.x,
        truck.y,
        r,
        'rgba(56, 189, 248, 0.90)',
        'rgba(56, 189, 248, 0.09)',
        true
      );
    }
    if (selIsTruck && Array.isArray(uiState.abilityZone?.needyAllies)) {
      const needLbl = t(lang, 'supply.needs_ammo_badge');
      ctx.save();
      ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
      for (const na of uiState.abilityZone.needyAllies) {
        const np = this._tileToWorld(state, na.x, na.y);
        const tw = ctx.measureText(needLbl).width + 12;
        const bx = np.x - tw * 0.5;
        const by = np.y - 44;
        roundRectPath(ctx, bx, by, tw, 17, 4);
        ctx.fillStyle = 'rgba(12, 42, 72, 0.95)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.fillStyle = '#e0f2fe';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(needLbl, np.x, by + 8.5);
      }
      ctx.restore();
    }

    // 3. Chain links (HQ -> Truck -> Squads) ONLY when "Supply" overlay button is ON (or HQ->Truck link when truck selected)
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.lineDashOffset = -timeSec * 14;

    for (const link of links) {
      if (!link || link.team !== 'player') continue;
      if (!showAll) {
        // When overlay OFF & truck selected: show only the clean HQ -> Truck leash line
        if (!selIsTruck || link.unitId !== sel.id) continue;
      }

      const p1 = this._tileToWorld(state, link.fromX, link.fromY);
      const p2 = this._tileToWorld(state, link.toX, link.toY);
      const isLeash = link.kind === 'hq_to_truck';
      ctx.strokeStyle = isLeash ? 'rgba(74, 222, 128, 0.68)' : 'rgba(56, 189, 248, 0.36)';
      ctx.lineWidth = isLeash ? 2.0 : 1.3;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y - 4);
      ctx.lineTo(p2.x, p2.y - 4);
      ctx.stroke();

      ctx.fillStyle = isLeash ? 'rgba(74, 222, 128, 0.85)' : 'rgba(56, 189, 248, 0.65)';
      ctx.beginPath();
      ctx.arc(p1.x, p1.y - 4, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _isEnemyEwVisible(state, ew) {
    if (!ew) return false;
    if (ew.team === 'player') return true;
    if (state.fog?.player?.[ew.y]?.[ew.x] === 0) return true;
    const owner = resolveUnit(state, ew.unitUid ?? ew.unitId);
    if (owner?.alive && owner?.spotted) return true;
    return Array.isArray(state.rerBearings) && state.rerBearings.some(
      (b) => b && b.team === 'player'
        && ((b.tx ?? b.bearingX) === ew.x && (b.ty ?? b.bearingY) === ew.y)
    );
  }

  _renderEwDomes(ctx, state, uiState, timeSec) {
    const zones = Array.isArray(state.ewZones) ? state.ewZones : [];
    if (zones.length === 0) return;

    const fullOverlay = uiState.showEwOverlay !== false;
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3.2);

    for (const ew of zones) {
      if (!this._isEnemyEwVisible(state, ew)) continue;
      if (!fullOverlay && ew.team !== 'player') continue;

      const radius = Math.max(1, Math.round(ew.radius || 4));
      const isPlayer = ew.team === 'player';
      const minX = Math.max(0, ew.x - radius);
      const maxX = Math.min(state.width - 1, ew.x + radius);
      const minY = Math.max(0, ew.y - radius);
      const maxY = Math.min(state.height - 1, ew.y + radius);
      const inZone = (tx, ty) => tx >= 0 && ty >= 0 && tx < state.width && ty < state.height && (Math.abs(tx - ew.x) + Math.abs(ty - ew.y)) <= radius;
      const hw = TILE_W * 0.5;
      const hh = TILE_H * 0.5;

      ctx.save();
      ctx.strokeStyle = isPlayer
        ? `rgba(56, 189, 248, ${0.32 + pulse * 0.12})`
        : `rgba(205, 56, 62, ${0.55 + pulse * 0.14})`;
      ctx.lineWidth = fullOverlay ? 1.5 : 1.0;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          if (!inZone(tx, ty)) continue;
          const c = this._tileToWorld(state, tx, ty);
          const nPt = [c.x, c.y - hh];
          const ePt = [c.x + hw, c.y];
          const sPt = [c.x, c.y + hh];
          const wPt = [c.x - hw, c.y];
          if (!inZone(tx, ty - 1)) { ctx.moveTo(wPt[0], wPt[1]); ctx.lineTo(nPt[0], nPt[1]); }
          if (!inZone(tx + 1, ty)) { ctx.moveTo(nPt[0], nPt[1]); ctx.lineTo(ePt[0], ePt[1]); }
          if (!inZone(tx, ty + 1)) { ctx.moveTo(ePt[0], ePt[1]); ctx.lineTo(sPt[0], sPt[1]); }
          if (!inZone(tx - 1, ty)) { ctx.moveTo(sPt[0], sPt[1]); ctx.lineTo(wPt[0], wPt[1]); }
        }
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  _renderReconSectors(ctx, state, timeSec) {
    const alivePlayer = getAliveUnits(state, 'player');
    for (const u of alivePlayer) {
      const def = UNIT_TYPES[u.typeId];
      if (!def || (u.typeId !== 'rec' && u.typeId !== 'rer_station')) continue;

      const center = this._tileToWorld(state, u.x, u.y);
      const rTiles = def.reconRadius || def.rerRadius || 4;
      const rx = rTiles * TILE_W * 0.42;
      const ry = rTiles * TILE_H * 0.42;
      const sweepAngle = timeSec * (u.typeId === 'rec' ? 1.1 : 0.7);

      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.fillStyle = u.typeId === 'rec'
        ? 'rgba(250, 204, 21, 0.045)'
        : 'rgba(245, 158, 11, 0.035)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.ellipse(0, 0, rx, ry, 0, sweepAngle, sweepAngle + 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  _renderHoverPath(ctx, state, uiState) {
    const actMode = state?.activeActionMode || 'normal';
    if (actMode === 'hq_satellite' || actMode === 'hq_artillery' || actMode === 'hq_missile' || actMode === 'fire_mode' || actMode === 'fpv_launch') return;
    if (uiState?.weaponSelectActive || uiState?.hoverWeaponPreview || uiState?.assaultWeaponMode === 'grenade' || uiState?.assaultWeaponMode === 'rpg' || uiState?.assaultWeaponMode === 'knife') return;
    const sel = getSelectedUnit(state);
    const hov = state.hoverTile;
    const rawPath = uiState.hoverPath;
    if (!sel || !sel.alive || sel.team !== 'player' || !hov || !Array.isArray(rawPath) || rawPath.length < 2) return;

    const pts = rawPath
      .map((node) => Array.isArray(node) ? { x: node[0], y: node[1] } : node)
      .filter((n) => n && isInBounds(state, n.x, n.y));
    if (pts.length < 2) return;

    ctx.save();
    // Clean slim contextual dashed route line strictly for selected unit -> hovered destination
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.76)';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    pts.forEach((pt, idx) => {
      const p = this._tileToWorld(state, pt.x, pt.y);
      if (idx === 0) ctx.moveTo(p.x, p.y - 2);
      else ctx.lineTo(p.x, p.y - 2);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * Topmost world-space UI pass rendered AFTER all units, status badges, fog, and markers
   * so hover route tooltips ("ВНЕ СНАБЖЕНИЯ (-1 ОД)" / "БЕЗОПАСНО") and Supply Truck leash pills
   * are NEVER overlapped by unit icons or status circles!
   */
  _renderTopmostTooltips(ctx, state, uiState) {
    const sel = getSelectedUnit(state);
    const lang = state.lang || 'ru';

    // 1. Selected Supply Truck HQ leash pill (topmost, opaque dark backing)
    if (sel && sel.alive && sel.team === 'player' && sel.typeId === 'supply_truck') {
      const p = this._tileToWorld(state, sel.x, sel.y);
      const dist = sel.hqDistance ?? 0;
      const maxL = sel.hqLeashMax ?? 7;
      const ok = Boolean(sel.relayActive);
      const text = ok
        ? t(lang, 'supply.leash_ok', { dist, max: maxL })
        : dist >= 90
          ? t(lang, 'supply.leash_severed')
          : t(lang, 'supply.leash_cut', { dist, max: maxL });

      ctx.save();
      ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(text).width + 14;
      const bx = p.x - tw * 0.5;
      const by = p.y - 52;
      roundRectPath(ctx, bx, by, tw, 18, 4);
      ctx.fillStyle = ok ? '#0b1e14' : '#2c0b0e';
      ctx.fill();
      ctx.strokeStyle = ok ? '#4ade80' : '#ef4444';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = ok ? '#bbf7d0' : '#fecaca';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, p.x, by + 9);
      ctx.restore();
    }

    // 2. Hover "Battleships" 4-Sector Armor/Strongpoint Callout Card on wounded or targeted visible units
    const hov = state.hoverTile;
    if (hov && isInBounds(state, hov.x, hov.y)) {
      const hu = getUnitAt(state, hov.x, hov.y);
      const isVisibleEnemy =
        hu &&
        hu.alive &&
        hu.team !== 'player' &&
        (hu.spotted || (!state.fog?.player?.[hu.y]?.[hu.x] && !hu.concealedFor?.player));
      const isWoundedAlly = hu && hu.alive && hu.team === 'player' && hu.maxHp > 0 && hu.hp < hu.maxHp;
      const isAimingAtEnemy =
        isVisibleEnemy &&
        sel &&
        sel.alive &&
        sel.team === 'player' &&
        (state.highlights?.attack || []).some((tg) => tg.x === hu.x && tg.y === hu.y);
      const isWoundedEnemy = isVisibleEnemy && hu.maxHp > 0 && hu.hp < hu.maxHp;

      if (isWoundedEnemy || isAimingAtEnemy || isWoundedAlly) {
        const dmgRec = damageTracker.getRecord(hu);
        const def = UNIT_TYPES[hu.typeId];
        const up = this._tileToWorld(state, hu.x, hu.y);
        const incoming = isAimingAtEnemy ? damageTracker.previewIncomingSector(sel, hu) : null;
        const breached = dmgRec ? dmgRec.sectors.filter((s) => s > NODE_INTACT).length : 0;
        const finishHint = damageTracker.getFinishHint(hu, lang);
        const unitLabel = def ? t(lang, def.nameKey) : hu.typeId;

        const cw = 216;
        const ch = 78;
        const cx = up.x - cw * 0.5;
        const cy = up.y - ch - 36;

        ctx.save();
        // Opaque crisp tactical dark card shadow & frame
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        roundRectPath(ctx, cx + 2, cy + 2.5, cw, ch, 5);
        ctx.fill();

        roundRectPath(ctx, cx, cy, cw, ch, 5);
        ctx.fillStyle = 'rgba(10, 15, 22, 0.96)';
        ctx.fill();
        ctx.strokeStyle = isAimingAtEnemy
          ? '#f59e0b'
          : hu.team !== 'player'
            ? '#ef4444'
            : '#38bdf8';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Left: Live 4-sector Battleships silhouette diagram (64×56)
        ctx.fillStyle = 'rgba(15, 23, 34, 0.9)';
        roundRectPath(ctx, cx + 6, cy + 10, 62, 58, 3);
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        drawDamageSilhouetteDiagram(ctx, dmgRec, {
          x: cx + 7,
          y: cy + 11,
          w: 60,
          h: 56,
          highlightSectorIdx: incoming ? incoming.sectorIdx : -1
        });

        // Right: Target name, thin HP bar, breached count & finish-off prompt
        const tx = cx + 74;
        const maxTw = cw - 80;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = 'bold 10px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = hu.team !== 'player' ? '#fca5a5' : '#bae6fd';
        ctx.fillText(unitLabel, tx, cy + 8, maxTw);

        // Thin precision HP bar
        const hpRatio = clamp((hu.hp || 0) / Math.max(1, hu.maxHp || 1), 0, 1);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(tx, cy + 23, maxTw - 44, 5);
        ctx.fillStyle = hpRatio > 0.5 ? '#22c55e' : hpRatio > 0.25 ? '#f59e0b' : '#ef4444';
        ctx.fillRect(tx, cy + 23, (maxTw - 44) * hpRatio, 5);
        ctx.font = 'bold 8.5px monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(`${hu.hp}/${hu.maxHp}`, tx + maxTw - 41, cy + 21, 41);

        // Node breach counter
        ctx.font = 'bold 9.5px monospace';
        ctx.fillStyle = breached > 0 ? '#fbbf24' : '#4ade80';
        ctx.fillText(t(lang, 'dmg.nodes_breached', { n: breached }), tx, cy + 33, maxTw);

        // Tactical finish-off / incoming impact prompt
        ctx.font = 'bold 8.8px system-ui, -apple-system, sans-serif';
        ctx.fillStyle = '#fde68a';
        const line2 = incoming
          ? t(lang, 'dmg.next_impact', { sector: t(lang, incoming.nameKey) })
          : finishHint.split('•').pop().trim();
        ctx.fillText(line2, tx, cy + 48, maxTw);

        if (incoming && breached > 0) {
          ctx.font = '8.2px system-ui, -apple-system, sans-serif';
          ctx.fillStyle = '#f87171';
          const shortFinish = finishHint.split('•').pop().trim();
          ctx.fillText(shortFinish, tx, cy + 61, maxTw);
        }

        ctx.restore();
      }
    }

    // 3. Hovered destination route safety / supply tooltip (topmost, opaque dark backing)
    const rawPath = uiState.hoverPath;
    if (!sel || !hov || !Array.isArray(rawPath) || rawPath.length < 2) return;

    const pts = rawPath
      .map((node) => (Array.isArray(node) ? { x: node[0], y: node[1] } : node))
      .filter((n) => n && isInBounds(state, n.x, n.y));
    if (pts.length < 2) return;

    const dest = pts[pts.length - 1];
    const dp = this._tileToWorld(state, dest.x, dest.y);
    const safety = uiState.hoverSafety || {};

    let label = t(lang, 'combat.safe');
    let bg = '#0b1e14';
    let border = '#4ade80';
    let fg = '#bbf7d0';

    if (safety.safe === false) {
      label = safety.outOfSupply
        ? `${t(lang, 'combat.danger')} • ${t(lang, 'supply.out_hover')}`
        : (safety.label || t(lang, 'combat.danger'));
      bg = '#2d0b0f';
      border = '#ef4444';
      fg = '#fecaca';
    } else if (safety.truckLeashBroken) {
      label = t(lang, 'supply.truck_cut_hover', { max: safety.truckLeashMax || 7 });
      bg = '#2d0b0f';
      border = '#ef4444';
      fg = '#fecaca';
    } else if (safety.outOfSupply) {
      label = t(lang, 'supply.out_hover');
      bg = '#1f0e29';
      border = '#c084fc';
      fg = '#f3e8ff';
    } else if (safety.bogRisk) {
      label = safety.label || t(lang, 'combat.mud_bog_risk');
      bg = '#2b1a09';
      border = '#f59e0b';
      fg = '#fef08a';
    }

    ctx.save();
    ctx.font = 'bold 10.5px system-ui, -apple-system, sans-serif';
    const textW = ctx.measureText(label).width;
    const pw = textW + 16;
    const ph = 20;
    const px = dp.x - pw * 0.5;
    const py = dp.y - 38;

    // Subtle drop shadow for crisp separation over any unit icon/badge underneath
    ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
    roundRectPath(ctx, px + 1.5, py + 2, pw, ph, 4);
    ctx.fill();

    roundRectPath(ctx, px, py, pw, ph, 4);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, dp.x, py + ph * 0.5 + 0.5);
    ctx.restore();
  }

  _renderObjectsAndUnits(ctx, state, uiState, nowMs, isHd = false, isFlir = false) {
    const sel = getSelectedUnit(state);
    const hov = state.hoverTile;
    const priority = uiState.priorityTarget;
    const lang = state.lang || 'ru';
    const weather = state.weather || 'clear';
    const hdPack = isHd ? hdAtlas.getWeatherPack(isFlir ? 'flir' : weather) : null;
    const hdVfx = isHd ? hdAtlas.getVfx() : null;

    const mapGen = state.scenario?.mapGen || 'random';
    const isIndustrialMap = mapGen === 'industrial' || mapGen === 'siege';

    // Collect drawable elevated terrain, supply nodes, wrecks, and visible units
    const drawables = [];

    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const tile = state.grid[y][x];
        const elev = getElevation(state, x, y);
        const isTerrikonPeak = isHd && isIndustrialMap && tile.type === 'grass' && elev >= 2;
        const occupant = getUnitAt(state, x, y);
        const visibleOccupant =
          occupant &&
          occupant.alive &&
          (occupant.team === 'player' ||
            occupant.spotted ||
            (!state.fog?.player?.[y]?.[x] && !occupant.concealedFor?.player))
            ? occupant
            : null;
        const isRuinsGarrison =
          isHd &&
          tile.type === 'ruins' &&
          Boolean(visibleOccupant) &&
          (UNIT_TYPES[visibleOccupant.typeId]?.chassis === 'foot' ||
            UNIT_TYPES[visibleOccupant.typeId]?.chassis === 'uav_crew');
        if (
          tile.type === 'forest' ||
          tile.type === 'building' ||
          tile.type === 'urban_block' ||
          tile.type === 'bunker' ||
          isTerrikonPeak ||
          isRuinsGarrison
        ) {
          drawables.push({
            kind: 'terrain',
            x,
            y,
            order: (x + y) * 10 + 1,
            tile,
            elev,
            isTerrikonPeak,
            isRuinsGarrison,
            occupied: Boolean(occupant),
            garrisonUnit: visibleOccupant
          });
        }
      }
    }

    if (isHd && this._wrecks.length > 0) {
      for (const w of this._wrecks) {
        if (!isInBounds(state, w.x, w.y) || state.fog?.player?.[w.y]?.[w.x]) continue;
        if (getUnitAt(state, w.x, w.y)) continue;
        drawables.push({
          kind: 'wreck',
          x: w.x,
          y: w.y,
          order: (w.x + w.y) * 10 + 1.5,
          wreck: w
        });
      }
    }

    const supplyNodes = Array.isArray(state.supplyNodes) ? state.supplyNodes : [];
    for (const node of supplyNodes) {
      if (!node || !node.active || node.type === 'truck' || node.unitUid) continue;
      if (node.team !== 'player' && state.fog?.player?.[node.y]?.[node.x]) continue;
      drawables.push({
        kind: 'supply_hub',
        x: node.x,
        y: node.y,
        order: (node.x + node.y) * 10 + 2,
        node
      });
    }

    const alive = getAliveUnits(state);
    for (const u of alive) {
      if (u.embarkedInId) continue;
      if (u.team !== 'player' && !u.spotted && (state.fog?.player?.[u.y]?.[u.x] || u.concealedFor?.player)) continue;
      drawables.push({
        kind: 'unit',
        x: u.x,
        y: u.y,
        order: (u.x + u.y) * 10 + 3,
        unit: u
      });
    }

    drawables.sort((a, b) => a.order - b.order || a.y - b.y || a.x - b.x);

    for (const item of drawables) {
      const p = this._tileToWorld(state, item.x, item.y);
      ctx.save();
      if (item.kind === 'terrain') {
        ctx.translate(p.x, p.y);
        if (isHd && hdPack) {
          const tType = item.tile.type;
          const alpha = item.occupied
            ? (item.isTerrikonPeak ? 0.56 : tType === 'forest' ? 0.68 : 0.76)
            : 1;
          let sp = null;
          if (item.isTerrikonPeak && hdPack.industrialFeature) {
            // Iconic Donbas coal slag heap / terrikon on elevated industrial ridge
            sp = hdPack.industrialFeature[3];
          } else if (tType === 'building') {
            const isDamaged =
              Boolean(item.tile.scorched) ||
              (item.tile.maxHp > 0 && item.tile.hp < item.tile.maxHp * 0.7);
            if (isIndustrialMap && hdPack.industrialFeature) {
              const hInd = hash2d(item.x, item.y, 467);
              if (hInd > 0.78) sp = hdPack.industrialFeature[1]; // Factory fuel cisterns
              else if (hInd > 0.58) sp = hdPack.industrialFeature[0]; // Rusted elevated pipelines
              else if (hInd > 0.42) sp = hdPack.hangar[tileHashInt(item.x, item.y, hdPack.hangar.length, 337)];
              else if (hInd > 0.30) sp = hdPack.industrialFeature[2]; // PO-2 concrete fence + substation
              else {
                const arr = isDamaged ? hdPack.buildingDamaged : hdPack.buildingIntact;
                sp = arr[tileHashInt(item.x, item.y, arr.length, 311)];
              }
            } else {
              const arr = isDamaged ? hdPack.buildingDamaged : hdPack.buildingIntact;
              sp = arr[tileHashInt(item.x, item.y, arr.length, 311)];
            }
          } else if (tType === 'urban_block') {
            if (isIndustrialMap && hdPack.industrialFeature) {
              const hInd = hash2d(item.x, item.y, 509);
              if (hInd > 0.72) sp = hdPack.industrialFeature[3]; // Coal slag heap
              else if (hInd > 0.50) sp = hdPack.industrialFeature[1]; // Cisterns
              else if (hInd > 0.28) sp = hdPack.industrialFeature[0]; // Pipelines
              else if (hInd > 0.14) sp = hdPack.industrialFeature[2]; // Concrete fence
              else sp = hdPack.hangar[tileHashInt(item.x, item.y, hdPack.hangar.length, 337)];
            } else {
              sp = hdPack.hangar[tileHashInt(item.x, item.y, hdPack.hangar.length, 337)];
            }
          } else if (tType === 'forest') {
            if (item.tile.scorched && hdPack.forestScorched) {
              sp = hdPack.forestScorched[tileHashInt(item.x, item.y, hdPack.forestScorched.length, 359)];
            } else {
              sp = hdPack.forest[tileHashInt(item.x, item.y, hdPack.forest.length, 353)];
            }
          } else if (tType === 'bunker') {
            sp = hdPack.bunker;
          }
          if (sp) hdAtlas.blit(ctx, sp, 0, 0, alpha);
          else if (!item.isRuinsGarrison) TerrGfx.drawElevatedFeature(ctx, state, item.tile, item.occupied);

          // Fortified Garrison Stronghold Overlay: sandbagged windows, rooftop camo net, ATGM/UAV mast & shield!
          if (item.garrisonUnit && (tType === 'building' || tType === 'urban_block' || item.isRuinsGarrison)) {
            const gDef = UNIT_TYPES[item.garrisonUnit.typeId];
            if (gDef && (gDef.chassis === 'foot' || gDef.chassis === 'uav_crew')) {
              const gKind = item.isRuinsGarrison
                ? 'ruins'
                : item.garrisonUnit.typeId === 'atg'
                  ? 'atgm'
                  : gDef.chassis === 'uav_crew'
                    ? 'uav'
                    : 'inf';
              const gFac = item.garrisonUnit.faction || (item.garrisonUnit.team === 'player' ? 'blue' : 'red');
              const gSp = hdAtlas.getGarrisonOverlay(gKind, gFac, isFlir);
              if (gSp) hdAtlas.blit(ctx, gSp, 0, 0, 0.96);
            }
            // RC4.8: Crisp high-contrast garrison tile outline in 2D/HD2.5D mode
            const isEnemyGar = item.garrisonUnit.team === 'enemy';
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(0, -15);
            ctx.lineTo(31, 0);
            ctx.lineTo(0, 15);
            ctx.lineTo(-31, 0);
            ctx.closePath();
            ctx.fillStyle = isEnemyGar ? 'rgba(239, 68, 68, 0.18)' : 'rgba(34, 211, 238, 0.16)';
            ctx.fill();
            ctx.strokeStyle = isEnemyGar ? '#ff3b3b' : '#22d3ee';
            ctx.lineWidth = 2.4;
            ctx.stroke();
            ctx.restore();
          }
        } else {
          TerrGfx.drawElevatedFeature(ctx, state, item.tile, item.occupied);
        }
      } else if (item.kind === 'wreck') {
        ctx.translate(p.x, p.y);
        if (hdVfx?.wreckArmor) hdAtlas.blit(ctx, hdVfx.wreckArmor, 0, 0);
      } else if (item.kind === 'supply_hub') {
        ctx.translate(p.x, p.y);
        const fId = item.node.team === 'player' ? state.playerFaction : state.aiFaction;
        if (isHd) {
          const sp = hdAtlas.getSupplyHubSprite(fId === 'red' ? 'red' : 'blue', isFlir);
          if (sp) hdAtlas.blit(ctx, sp, 0, 0);
          else TerrGfx.drawSupplyHub(ctx, item.node, FACTIONS[fId]?.color || '#3b82f6');
        } else {
          TerrGfx.drawSupplyHub(ctx, item.node, FACTIONS[fId]?.color || '#3b82f6');
        }
      } else if (item.kind === 'unit') {
        const u = item.unit;
        const uTile = state.grid?.[u.y]?.[u.x] || null;
        let recX = 0;
        let recY = 0;
        if (this._unitRecoils.length > 0) {
          for (const rc of this._unitRecoils) {
            if (rc.gx === u.x && rc.gy === u.y) {
              const k = Math.sin(clamp(rc.elapsed / rc.duration, 0, 1) * Math.PI);
              recX += rc.rx * k;
              recY += rc.ry * k;
            }
          }
        }
        ctx.translate(p.x + recX, p.y - 7 + recY);
        const isPri = Boolean(priority && (priority.targetId === u.uid || priority.targetId === u.id));
        const isSel = Boolean(sel && (sel.uid === u.uid || (sel.id && sel.id === u.id)));
        UnitGfx.drawUnit(ctx, u, {
          selected: isSel,
          hovered: Boolean(hov && hov.x === u.x && hov.y === u.y),
          timeMs: nowMs,
          isPriority: isPri,
          lang,
          coverType: uTile?.type || null,
          tile: uTile,
          weather,
          isHd,
          isFlir
        });
      }
      ctx.restore();
    }
  }

  /**
   * Lightweight 2.5D HD Ambient Battlefield VFX: rising plumes of black smoke and
   * glowing smoldering embers on damaged vehicles, wrecks, ruins, and scorched craters.
   * Uses pre-baked offscreen sprites ONLY (ZERO gradients, ZERO shadowBlur, < 0.25 ms).
   */
  _renderHdAmbientVfx(ctx, state, timeSec, isFlir = false) {
    const vfx = hdAtlas.getVfx();
    if (!vfx?.smokeDark || !vfx?.emberGlow) return;

    const emitters = [];
    const maxEmitters = 18;
    const mapGen = state.scenario?.mapGen || 'random';
    const isUrbanMap = mapGen === 'urban' || mapGen === 'siege' || mapGen === 'industrial';

    // 1. Destroyed vehicle wrecks (heavy lazy dark smoke + smoldering orange embers)
    for (const w of this._wrecks) {
      if (emitters.length >= maxEmitters) break;
      if (!isInBounds(state, w.x, w.y) || state.fog?.player?.[w.y]?.[w.x]) continue;
      emitters.push({ x: w.x, y: w.y, yOff: -6, intensity: 1.0, seed: w.seed || (w.x * 37 + w.y * 91) });
    }

    // 2. Damaged vehicles, fortifications & depleted infantry (HP < 50% heavy engine smoke/sparks!)
    for (const u of getAliveUnits(state)) {
      if (emitters.length >= maxEmitters) break;
      if (u.embarkedInId) continue;
      if (u.team !== 'player' && !u.spotted && (state.fog?.player?.[u.y]?.[u.x] || u.concealedFor?.player)) continue;
      const def = UNIT_TYPES[u.typeId];
      const isVeh = def && (
        def.chassis === 'tracked' ||
        def.chassis === 'wheeled' ||
        def.chassis === 'naval' ||
        def.chassis === 'air_low' ||
        def.staticObj
      );
      if (u.maxHp > 0 && u.hp < u.maxHp * 0.5) {
        emitters.push({
          x: u.x,
          y: u.y,
          yOff: isVeh ? -9 : -5,
          intensity: isVeh ? 1.12 : 0.54,
          noEmbers: !isVeh,
          seed: u.uid * 53 + u.x * 19
        });
      } else if (isVeh && u.maxHp > 0 && u.hp < u.maxHp * 0.65) {
        emitters.push({ x: u.x, y: u.y, yOff: -8, intensity: 0.78, seed: u.uid * 53 + u.x * 19 });
      }
    }

    // 3. Smoldering ruins, war-torn urban buildings & scorched craters (deterministic subset)
    for (let y = 0; y < state.height && emitters.length < maxEmitters; y++) {
      for (let x = 0; x < state.width && emitters.length < maxEmitters; x++) {
        if (state.fog?.player?.[y]?.[x]) continue;
        const tile = state.grid[y][x];
        if (!tile) continue;
        const isRuin = tile.type === 'ruins';
        const isScorched = Boolean(tile.scorched) || tile.type === 'crater';
        const isDamagedBldg =
          tile.type === 'building' &&
          (Boolean(tile.scorched) ||
            (tile.maxHp > 0 && tile.hp < tile.maxHp * 0.75) ||
            (isUrbanMap && hash2d(x, y, 613) > 0.72));
        if (!isRuin && !isScorched && !isDamagedBldg) continue;
        const h = hash2d(x, y, 409);
        if (
          isDamagedBldg ||
          (isRuin && h > 0.56) ||
          (tile.scorched && h > 0.48) ||
          (tile.type === 'crater' && h > 0.74)
        ) {
          emitters.push({
            x,
            y,
            yOff: isDamagedBldg ? -24 : -6,
            intensity: isDamagedBldg ? 0.9 : tile.scorched ? 0.82 : 0.68,
            seed: x * 131 + y * 257
          });
        }
      }
    }

    if (emitters.length === 0) return;

    const smokeSp = isFlir ? vfx.smokeLight : vfx.smokeDark;
    ctx.save();
    for (const em of emitters) {
      const p = this._tileToWorld(state, em.x, em.y);
      const baseX = p.x;
      const baseY = p.y + (em.yOff || -6);

      // 3 lazy rising smoke puffs per emitter (gentle thermal wisps in FLIR, heavy black plumes in Optic)
      for (let i = 0; i < 3; i++) {
        const phase = ((timeSec * 0.28 + i * 0.333 + (em.seed % 97) * 0.01) % 1);
        const driftX = Math.sin(timeSec * 0.8 + em.seed + i) * 4.5 + phase * 13;
        const riseY = -phase * 34 * em.intensity;
        const scale = (0.36 + phase * 0.78) * em.intensity;
        const alpha = (1 - phase) * (phase < 0.16 ? phase / 0.16 : 1) * (isFlir ? 0.16 : 0.66);
        const dw = smokeSp.w * scale;
        const dh = smokeSp.h * scale;
        ctx.globalAlpha = clamp(alpha, 0, 0.85);
        ctx.drawImage(smokeSp.canvas, baseX + driftX - dw * 0.5, baseY + riseY - dh * 0.5, dw, dh);
      }

      // 2 smoldering orange embers rising lazily (suppressed over dark ruins in FLIR & infantry dust wisps)
      if (!isFlir && !em.noEmbers) {
        for (let e = 0; e < 2; e++) {
          const ep = ((timeSec * 0.58 + e * 0.5 + (em.seed % 41) * 0.02) % 1);
          const ex = baseX + Math.sin(timeSec * 2.8 + em.seed + e * 2.1) * 5 + ep * 6;
          const ey = baseY - ep * 24;
          const es = (0.42 + (1 - ep) * 0.42) * em.intensity;
          const ew = vfx.emberGlow.w * es;
          const eh = vfx.emberGlow.h * es;
          ctx.globalAlpha = clamp((1 - ep) * 0.9, 0, 1);
          ctx.drawImage(vfx.emberGlow.canvas, ex - ew * 0.5, ey - eh * 0.5, ew, eh);
        }
      }
    }
    ctx.restore();
  }

  /**
   * 2.5D HD Dusk / Night atmospheric diorama accents (Optic mode only, < 0.15ms):
   * - Warm flickering firelight reflections inside blown-out windows of ruins & battle-scarred buildings
   * - Crisp cold pale-blue moonlight roof-edge contour highlights on elevated structures.
   * Uses pre-baked nightFireGlow sprites + crisp stroke segments (ZERO gradients, ZERO shadowBlur).
   */
  _renderHdNightAccents(ctx, state, timeSec, isFlir = false) {
    if (isFlir) return;
    const tod = state?.timeOfDay || 'day';
    if (tod !== 'dusk' && tod !== 'night') return;

    const vfx = hdAtlas.getVfx();
    const isNight = tod === 'night';
    const moonAlpha = isNight ? 0.34 : 0.22;
    const fireBaseAlpha = isNight ? 0.62 : 0.42;

    ctx.save();
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (state.fog?.player?.[y]?.[x]) continue;
        const tile = state.grid[y][x];
        if (!tile) continue;
        const type = tile.type;
        if (type !== 'ruins' && type !== 'building' && type !== 'urban_block' && type !== 'bunker') continue;

        const p = this._tileToWorld(state, x, y);
        const h = hash2d(x, y, 643);

        // 1. Warm flickering firelight in windows of ruins & damaged/burning buildings
        const hasFire =
          (type === 'ruins' && h > 0.38) ||
          (type === 'building' && (Boolean(tile.scorched) || h > 0.62));
        if (hasFire && vfx?.nightFireGlow) {
          const flick = 0.78 + 0.22 * Math.sin(timeSec * (5.2 + h * 4) + x * 3.1 + y * 5.7);
          const fx = p.x + (type === 'ruins' ? -7.5 : -6.0);
          const fy = p.y + (type === 'ruins' ? -7.5 : -18.5);
          const sz = (type === 'ruins' ? 22 : 26) * (0.9 + flick * 0.12);
          ctx.globalAlpha = clamp(fireBaseAlpha * flick, 0, 0.75);
          ctx.drawImage(vfx.nightFireGlow.canvas, fx - sz * 0.5, fy - sz * 0.5, sz, sz);
          // Crisp tiny glowing window ember pane inside ruins/facade
          ctx.globalAlpha = clamp((fireBaseAlpha + 0.22) * flick, 0, 0.92);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(fx - 1.8, fy - 1.5, 3.4, 2.8);
        }

        // 2. Cold pale-blue moonlight roof contour rim along NW roofline ("холодный лунный контур крыш")
        if (type === 'building' || type === 'urban_block' || type === 'bunker') {
          ctx.globalAlpha = moonAlpha;
          ctx.strokeStyle = '#bae6fd';
          ctx.lineWidth = 1.15;
          const roofH = type === 'building' ? 30 : type === 'urban_block' ? 16 : 9;
          const spanL = type === 'bunker' ? 13 : 20;
          const spanR = type === 'bunker' ? 13 : 19;
          const ox = p.x;
          const oy = p.y + 11 - roofH;
          ctx.beginPath();
          ctx.moveTo(ox - spanL, oy - spanL * 0.5);
          ctx.lineTo(ox - spanL + spanR, oy - (spanL + spanR) * 0.5);
          ctx.lineTo(ox + spanR, oy - spanR * 0.5);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  _renderFogOfWar(ctx, state, isFlir = false) {
    const fog = state.fog?.player;
    if (!Array.isArray(fog)) return;

    const hw = TILE_W * 0.5;
    const hh = TILE_H * 0.5;
    const isSteppeFog = state.scenarioId === 'free_battle';
    const fillCol = isFlir
      ? 'rgba(12, 16, 22, 0.64)'
      : isSteppeFog
        ? 'rgba(24, 27, 23, 0.62)'
        : 'rgba(18, 30, 46, 0.66)';
    const strokeCol = isFlir
      ? 'rgba(220, 230, 240, 0.03)'
      : isSteppeFog
        ? 'rgba(140, 148, 134, 0.04)'
        : 'rgba(56, 189, 248, 0.04)';
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (!fog[y]?.[x]) continue;
        const p = this._tileToWorld(state, x, y);
        ctx.save();
        ctx.translate(p.x, p.y);
        drawIsoDiamondPath(ctx, hw, hh);
        ctx.fillStyle = fillCol;
        ctx.fill();
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = 0.6;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  _renderIntelContacts(ctx, state, uiState, timeSec) {
    const contacts = Array.isArray(state.intelContacts) ? state.intelContacts : [];
    if (contacts.length === 0) return;

    const lang = state.lang || 'ru';
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3.8);
    const activeId = uiState.activeIntelContact?.id || null;
    const hov = state.hoverTile;

    for (const c of contacts) {
      if (!c || c.team !== 'player' || !isInBounds(state, c.x, c.y)) continue;
      const p = this._tileToWorld(state, c.x, c.y);
      const isSalvo = c.kind === 'intel_salvo';
      const isRadioTx = c.kind === 'intel_radio_tx';
      const isActive =
        activeId === c.id || (hov && hov.x === c.x && hov.y === c.y);

      const mainCol = isSalvo ? '#fb923c' : isRadioTx ? '#38bdf8' : '#f59e0b';
      const fillCol = isSalvo
        ? 'rgba(251, 146, 60, 0.14)'
        : isRadioTx
          ? 'rgba(56, 189, 248, 0.14)'
          : 'rgba(245, 158, 11, 0.14)';
      const shortKey = c.shortKey || (isSalvo ? 'intel.salvo.short' : 'intel.radio_tx.short');

      ctx.save();
      ctx.translate(p.x, p.y);

      // Dashed 1-2 tile uncertainty ellipse
      const radMult = (c.radius || 2) >= 2 ? 1.05 : 0.72;
      const rx = TILE_W * radMult;
      const ry = TILE_H * radMult;
      ctx.fillStyle = fillCol;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = mainCol;
      ctx.globalAlpha = isActive ? 0.95 : (0.45 + pulse * 0.35);
      ctx.lineWidth = isActive ? 2.0 : 1.3;
      ctx.setLineDash([5, 4]);
      ctx.lineDashOffset = -timeSec * 10;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // Center pulsing '?' badge
      const badgeR = isActive ? 12.5 : 10.5;
      ctx.fillStyle = 'rgba(10, 14, 20, 0.9)';
      ctx.beginPath();
      ctx.arc(0, -10, badgeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = mainCol;
      ctx.lineWidth = isActive ? 2.2 : 1.6;
      ctx.stroke();

      ctx.font = 'bold 13px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = mainCol;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', 0, -9.5);

      // Short readable tactical tag below badge
      const label = t(lang, shortKey);
      ctx.font = 'bold 9.5px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(label).width + 10;
      roundRectPath(ctx, -tw * 0.5, 4, tw, 15, 3);
      ctx.fillStyle = 'rgba(9, 13, 18, 0.88)';
      ctx.fill();
      ctx.strokeStyle = mainCol;
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(label, 0, 11.5);

      ctx.restore();
    }
  }

  _renderRerBearings(ctx, state, timeSec) {
    const bearings = Array.isArray(state.rerBearings) ? state.rerBearings : [];
    if (bearings.length === 0) return;

    const lang = state.lang || 'ru';
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.5);
    const sel = getSelectedUnit(state);
    const hov = state.hoverTile;

    for (const b of bearings) {
      if (!b || b.team !== 'player') continue;
      const obs = resolveUnit(state, b.observerId);
      const tx = b.tx ?? b.bearingX;
      const ty = b.ty ?? b.bearingY;
      if (!isInBounds(state, tx, ty)) continue;

      const tp = this._tileToWorld(state, tx, ty);
      const showBearingRay = Boolean(
        obs && obs.alive && ((sel && sel.uid === obs.uid) || (hov && hov.x === tx && hov.y === ty))
      );

      ctx.save();
      if (showBearingRay) {
        const op = this._tileToWorld(state, obs.x, obs.y);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.62)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([6, 4]);
        ctx.lineDashOffset = -timeSec * 18;
        ctx.beginPath();
        ctx.moveTo(op.x, op.y - 16);
        ctx.lineTo(tp.x, tp.y - 6);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Pulsing SIGINT emitter reticle (visible even in fog!)
      ctx.translate(tp.x, tp.y - 6);
      ctx.strokeStyle = `rgba(245, 158, 11, ${0.55 + pulse * 0.45})`;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(0, -11);
      ctx.lineTo(11, 0);
      ctx.lineTo(0, 11);
      ctx.lineTo(-11, 0);
      ctx.closePath();
      ctx.stroke();

      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = 'bold 9px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde68a';
      ctx.fillText(t(lang, 'combat.sigint_bearing'), 0, -15);
      ctx.restore();
    }
  }

  _renderRelationships(ctx, state, uiState) {
    const rel = uiState.relationships;
    const sel = getSelectedUnit(state);
    if (!rel || !sel || !sel.alive || sel.team !== 'player') return;
    if (this._aimLineSuppressMs > 0 || this.renderer3d?.hasActiveOutgoingAttackFx?.()) return;
    const hov = state.hoverTile;

    const sp = this._tileToWorld(state, sel.x, sel.y);
    const drawContextualAimArrow = (fromP, toP, color, label = '') => {
      const ang = Math.atan2(toP.y - fromP.y, toP.x - fromP.x);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(fromP.x, fromP.y - 10);
      ctx.lineTo(toP.x, toP.y - 10);
      ctx.stroke();
      ctx.setLineDash([]);

      const ax = toP.x - Math.cos(ang) * 9;
      const ay = toP.y - 10 - Math.sin(ang) * 9;
      ctx.beginPath();
      ctx.moveTo(toP.x - Math.cos(ang) * 3, toP.y - 10 - Math.sin(ang) * 3);
      ctx.lineTo(ax + Math.cos(ang + 2.4) * 5, ay + Math.sin(ang + 2.4) * 5);
      ctx.lineTo(ax + Math.cos(ang - 2.4) * 5, ay + Math.sin(ang - 2.4) * 5);
      ctx.closePath();
      ctx.fill();

      if (label) {
        const mx = (fromP.x + toP.x) * 0.5;
        const my = (fromP.y + toP.y) * 0.5 - 16;
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, mx, my);
      }
      ctx.restore();
    };

    // Strict contextual aiming: draw single arrow ONLY to the currently hovered target (ZERO multi-target arrow webs!)
    if (hov && Array.isArray(rel.canKill)) {
      for (const item of rel.canKill) {
        const target = item.unit || resolveUnit(state, item.targetId || item.unitId || item.uid);
        if (!target || !target.alive || target.x !== hov.x || target.y !== hov.y) continue;
        if (!target.spotted && state.fog?.player?.[target.y]?.[target.x]) continue;
        const tp = this._tileToWorld(state, target.x, target.y);
        const dmg = item.damage ?? item.expectedDamage;
        drawContextualAimArrow(sp, tp, 'rgba(74, 222, 128, 0.78)', dmg ? `-${dmg}` : '');
        break;
      }
    }

    // Stage 5.16d Node 2: Removed red ground rings under threatening enemies!
  }

  _renderPriorityTarget(ctx, state, uiState, timeSec) {
    const pri = uiState.priorityTarget;
    if (!pri || !isInBounds(state, pri.x, pri.y)) return;
    if (state.fog?.player?.[pri.y]?.[pri.x]) return;

    const p = this._tileToWorld(state, pri.x, pri.y);
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 6);
    const lang = state.lang || 'ru';

    ctx.save();
    ctx.translate(p.x, p.y - 8);
    ctx.strokeStyle = `rgba(251, 191, 36, ${0.45 + pulse * 0.55})`;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, 21 + pulse * 2, 0, Math.PI * 2);
    ctx.stroke();

    // Dark translucent label pill cleanly above unit HP bar and veteran stars
    const priLabel = t(lang, 'combat.priority');
    const hasDmg = pri.expectedDamage !== undefined;
    const dmgTag = hasDmg
      ? (pri.isLethal
        ? t(lang, 'combat.kill_tag', { dmg: pri.expectedDamage })
        : t(lang, 'combat.dmg_tag', { dmg: pri.expectedDamage }))
      : '';

    ctx.font = 'bold 9.5px system-ui, -apple-system, sans-serif';
    const w1 = ctx.measureText(priLabel).width + 14;
    const w2 = dmgTag ? ctx.measureText(dmgTag).width + 10 : 0;
    const boxW = Math.max(w1, w2) + 8;
    const boxH = dmgTag ? 24 : 14;
    const boxY = -36 - boxH;

    roundRectPath(ctx, -boxW * 0.5, boxY, boxW, boxH, 4);
    ctx.fillStyle = 'rgba(12, 16, 22, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Crisp vector star + localized tag
    ctx.fillStyle = '#fbbf24';
    drawStarPolygon(ctx, -boxW * 0.5 + 8, boxY + 7, 3.8, 1.7, 5);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(priLabel, 5, boxY + 10);

    if (dmgTag) {
      ctx.fillStyle = pri.isLethal ? '#ff5252' : '#fde047';
      ctx.fillText(dmgTag, 0, boxY + 20.5);
    }
    ctx.restore();
  }

  _renderGuideOverlay(ctx, state, uiState, timeSec) {
    const actMode = state.activeActionMode || 'normal';
    const isHqMode = actMode === 'hq_satellite' || actMode === 'hq_artillery' || actMode === 'hq_missile';
    const hov = state.hoverTile;

    // Live 2D/2.5D HQ Support Hover Radius Preview STRICTLY ABOVE FOG OF WAR!
    if (isHqMode && hov && isInBounds(state, hov.x, hov.y)) {
      ctx.save();
      const hw = TILE_W * 0.5;
      const hh = TILE_H * 0.5;
      if (actMode === 'hq_satellite') {
        const r = 4;
        const isInSat = (gx, gy) => isInBounds(state, gx, gy) && (Math.abs(gx - hov.x) + Math.abs(gy - hov.y)) <= r;
        const fogP = state.fog?.player;
        for (let gy = Math.max(0, hov.y - r); gy <= Math.min(state.height - 1, hov.y + r); gy++) {
          for (let gx = Math.max(0, hov.x - r); gx <= Math.min(state.width - 1, hov.x + r); gx++) {
            const d = Math.abs(gx - hov.x) + Math.abs(gy - hov.y);
            if (d > r) continue;
            const p = this._tileToWorld(state, gx, gy);
            // Bright gold (#FFD700) crisp outer perimeter edges only (ZERO solid interior fill!)
            ctx.strokeStyle = 'rgba(255, 215, 0, 0.96)';
            ctx.lineWidth = 2.4;
            ctx.setLineDash([7, 4]);
            if (!isInSat(gx, gy - 1)) {
              ctx.beginPath(); ctx.moveTo(p.x, p.y - hh); ctx.lineTo(p.x + hw, p.y); ctx.stroke();
            }
            if (!isInSat(gx + 1, gy)) {
              ctx.beginPath(); ctx.moveTo(p.x + hw, p.y); ctx.lineTo(p.x, p.y + hh); ctx.stroke();
            }
            if (!isInSat(gx, gy + 1)) {
              ctx.beginPath(); ctx.moveTo(p.x, p.y + hh); ctx.lineTo(p.x - hw, p.y); ctx.stroke();
            }
            if (!isInSat(gx - 1, gy)) {
              ctx.beginPath(); ctx.moveTo(p.x - hw, p.y); ctx.lineTo(p.x, p.y - hh); ctx.stroke();
            }
            ctx.setLineDash([]);
            if (d === 0) {
              ctx.beginPath();
              ctx.moveTo(p.x, p.y - hh); ctx.lineTo(p.x + hw, p.y); ctx.lineTo(p.x, p.y + hh); ctx.lineTo(p.x - hw, p.y);
              ctx.closePath();
              ctx.strokeStyle = '#FFD700';
              ctx.lineWidth = 2.6;
              ctx.stroke();
            }
            const uHere = getUnitAt(state, gx, gy);
            if (uHere && uHere.alive && uHere.team !== 'player' && (uHere.spotted || fogP?.[gy]?.[gx] === 0)) {
              ctx.beginPath();
              ctx.moveTo(p.x, p.y - hh); ctx.lineTo(p.x + hw, p.y); ctx.lineTo(p.x, p.y + hh); ctx.lineTo(p.x - hw, p.y);
              ctx.closePath();
              ctx.strokeStyle = '#E2A028';
              ctx.lineWidth = 2.2;
              ctx.stroke();
            }
          }
        }
      } else if (actMode === 'hq_artillery' || actMode === 'hq_missile') {
        const hqSpec = buildHqArtilleryPreviewSpec(state, hov, actMode);
        for (const it of hqSpec.impactTiles) {
          const p = this._tileToWorld(state, it.x, it.y);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y - hh); ctx.lineTo(p.x + hw, p.y); ctx.lineTo(p.x, p.y + hh); ctx.lineTo(p.x - hw, p.y);
          ctx.closePath();
          ctx.fillStyle = it.isCenter ? 'rgba(239, 68, 68, 0.32)' : 'rgba(245, 158, 11, 0.22)';
          ctx.fill();
          ctx.strokeStyle = it.isCenter ? '#f87171' : '#fbbf24';
          ctx.lineWidth = it.isCenter ? 2.1 : 1.5;
          ctx.stroke();
        }
        if (hqSpec.arcCount === 1 && hqSpec.arc) {
          const pFrom = this._tileToWorld(state, hqSpec.arc.from.x, hqSpec.arc.from.y);
          const pTo = this._tileToWorld(state, hqSpec.arc.to.x, hqSpec.arc.to.y);
          const midX = (pFrom.x + pTo.x) * 0.5;
          const midY = Math.min(pFrom.y, pTo.y) - Math.max(54, Math.hypot(pTo.x - pFrom.x, pTo.y - pFrom.y) * 0.28);
          ctx.beginPath();
          ctx.moveTo(pFrom.x, pFrom.y - 8);
          ctx.quadraticCurveTo(midX, midY, pTo.x, pTo.y - 4);
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.92)';
          ctx.lineWidth = 2.4;
          ctx.setLineDash([7, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.restore();
    }

    const rawStep = uiState.guideStep || null;
    const isHqStep = Boolean(
      rawStep &&
      (rawStep.kind === 'hq_satellite' || rawStep.kind === 'hq_artillery' || rawStep.kind === 'hq_missile')
    );
    const hqMatchesMode = isHqMode && isHqStep && rawStep.kind === actMode;
    if ((!uiState.guideEnabled && !uiState.guideOnDemand) || (isHqMode && !hqMatchesMode)) return;
    const step = rawStep;
    if (!step) return;

    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.6);
    const bounce = Math.abs(Math.sin(timeSec * 4.4)) * 8;
    const accent = step.accent || '#fbbf24';

    const liveStepUnit = step.unitId != null
      ? (state.units || []).find((u) => u && u.alive && u.team === 'player' && u.uid === step.unitId) || null
      : null;
    const srcTile = liveStepUnit
      ? { x: liveStepUnit.x, y: liveStepUnit.y }
      : step.fromTile;
    const hasFrom = Boolean(srcTile && isInBounds(state, srcTile.x, srcTile.y));
    const hasTo = Boolean(step.toTile && isInBounds(state, step.toTile.x, step.toTile.y));
    if (!hasFrom && !hasTo) return;

    ctx.save();

    // 1. Chess-style source unit beacon ring (strictly bound to live advice.unitId coordinates!)
    if (hasFrom) {
      const fp = this._tileToWorld(state, srcTile.x, srcTile.y);
      const rx = TILE_W * (0.42 + pulse * 0.06);
      const ry = TILE_H * (0.42 + pulse * 0.06);
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(fp.x, fp.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(254, 240, 138, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(fp.x, fp.y, rx * 0.72, ry * 0.72, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 2. Direct chess arrow from recommended unit -> exact target tile [X,Y]
    if (hasFrom && hasTo && (srcTile.x !== step.toTile.x || srcTile.y !== step.toTile.y)) {
      const fp = this._tileToWorld(state, srcTile.x, srcTile.y);
      const tp = this._tileToWorld(state, step.toTile.x, step.toTile.y);
      const x1 = fp.x;
      const y1 = fp.y - 10;
      const x2 = tp.x;
      const y2 = tp.y - 6;
      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5 - 24;

      // Dark outer casing for crisp readability over any terrain
      ctx.strokeStyle = 'rgba(8, 12, 18, 0.85)';
      ctx.lineWidth = 6.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();

      // Glowing animated chess trajectory arrow
      ctx.strokeStyle = accent;
      ctx.lineWidth = 3.2;
      ctx.setLineDash([8, 5]);
      ctx.lineDashOffset = -timeSec * 28;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Arrowhead tangent at destination
      const ang = Math.atan2(y2 - my, x2 - mx);
      ctx.fillStyle = accent;
      ctx.strokeStyle = '#090d12';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(x2 - Math.cos(ang - 0.45) * 13, y2 - Math.sin(ang - 0.45) * 13);
      ctx.lineTo(x2 - Math.cos(ang + 0.45) * 13, y2 - Math.sin(ang + 0.45) * 13);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    const showNumberedBeacons =
      Boolean(state.scenario?.isTutorial) ||
      (uiState.beginnerMode !== false && (state.turn || 1) <= 2);
    const lang = state.lang || 'ru';
    const unitAlreadySelected = Boolean(liveStepUnit && state.selectedUnitId === liveStepUnit.uid);

    const drawBeaconPill = (wx, wy, text, bg, border, fg = '#f8fafc', anchor = null) => {
      ctx.save();
      ctx.font = 'bold 13.5px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(text).width;
      const pw = tw + 20;
      const ph = 26;
      // Exact inverse of screen = (viewW/2, viewH/2) + (world - cam) * zoom
      const z = this.zoom || 1;
      const minWx = this.camX + (10 - this.viewW * 0.5) / z + pw * 0.5;
      const maxWx = this.camX + (this.viewW * 0.5 - 10) / z - pw * 0.5;
      const cwx = minWx < maxWx ? clamp(wx, minWx, maxWx) : wx;
      const minWy = this.camY + (88 - this.viewH * 0.5) / z + ph * 0.5;
      const maxWy = this.camY + (this.viewH * 0.5 - 52) / z - ph * 0.5;
      const cwy = minWy < maxWy ? clamp(wy, minWy, maxWy) : wy;
      if (anchor) {
        ctx.strokeStyle = border;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cwx, cwy + ph * 0.5);
        ctx.lineTo(anchor.x, anchor.y);
        ctx.stroke();
        ctx.fillStyle = border;
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      const px = cwx - pw * 0.5;
      const py = cwy - ph * 0.5;
      ctx.fillStyle = bg;
      ctx.strokeStyle = border;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(px, py, pw, ph, 6);
      else ctx.rect(px, py, pw, ph);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cwx, cwy + 0.5);
      ctx.restore();
    };

    // 3. Destination tile pulsing ring + bouncing pointer + numbered Step 1/2 beacons
    if (hasTo) {
      const tp = this._tileToWorld(state, step.toTile.x, step.toTile.y);
      ctx.save();
      ctx.translate(tp.x, tp.y);

      const rx = TILE_W * (0.40 + pulse * 0.08);
      const ry = TILE_H * (0.40 + pulse * 0.08);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();

      const ay = -42 - bounce;
      ctx.fillStyle = accent;
      ctx.strokeStyle = '#090d12';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, ay + 14);
      ctx.lineTo(-9, ay + 2);
      ctx.lineTo(-4, ay + 2);
      ctx.lineTo(-4, ay - 8);
      ctx.lineTo(4, ay - 8);
      ctx.lineTo(4, ay + 2);
      ctx.lineTo(9, ay + 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      if (showNumberedBeacons && (!liveStepUnit || unitAlreadySelected)) {
        const isHqS = step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile';
        const hqArmed = isHqS && actMode === step.kind;
        const step2Key = isHqS
          ? (!hqArmed
            ? 'beacon.step1_hq_preview'
            : step.kind === 'hq_satellite'
              ? 'beacon.step2_hq_sat'
              : step.kind === 'hq_artillery'
                ? 'beacon.step2_hq_arty'
                : 'beacon.step2_hq_missile')
          : step.isApproachStep
            ? (step.approachFor === 'recon' ? 'beacon.step2_approach_recon' : 'beacon.step2_approach')
            : step.kind === 'resupply'
              ? 'beacon.step2_resupply'
              : step.kind === 'attack' || step.kind === 'fpv'
                ? 'beacon.step2_attack'
                : step.kind === 'recon'
                  ? (step.alreadyRevealed ? 'beacon.step2_spot_visible' : 'beacon.step2_recon')
                  : step.kind === 'hq'
                    ? 'beacon.step2_hq'
                    : 'beacon.step2_move';
        drawBeaconPill(
          tp.x,
          tp.y - 62 - bounce * 0.7,
          t(lang, step2Key, { x: step.toTile.x, y: step.toTile.y }),
          'rgba(11, 17, 24, 0.96)',
          isHqS && step.kind === 'hq_satellite' ? '#FFD700' : accent,
          '#f8fafc',
          { x: tp.x, y: tp.y - 14 }
        );
      }
    }

    // Numbered STEP 1 beacon strictly bound to the live coordinates of advice.unitId when not selected yet!
    if (showNumberedBeacons && liveStepUnit && !unitAlreadySelected) {
      const fp = this._tileToWorld(state, liveStepUnit.x, liveStepUnit.y);
      const sx1 = this.viewW * 0.5 + (fp.x - this.camX) * (this.zoom || 1);
      const sy1 = this.viewH * 0.5 + (fp.y - this.camY) * (this.zoom || 1);
      if (sx1 >= 14 && sx1 <= this.viewW - 14 && sy1 >= 24 && sy1 <= this.viewH - 14) {
        const uDef2d = UNIT_TYPES[liveStepUnit.typeId];
        const uName2d = uDef2d ? t(lang, uDef2d.nameKey) : liveStepUnit.typeId;
        const lbl2d = state.selectedUnitId != null
          ? t(lang, 'beacon.step1_lmb_named', { unit: uName2d })
          : t(lang, 'beacon.step1_select');
        drawBeaconPill(
          fp.x,
          fp.y - 46 - bounce * 0.75,
          lbl2d,
          'rgba(32, 22, 8, 0.96)',
          '#fbbf24',
          '#fef08a',
          { x: fp.x, y: fp.y - 16 }
        );
      }
    }

    ctx.restore();
  }

  _updateAndRenderAnimations(ctx, state, dtMs, timeSec, isFlir = false, isHd = false) {
    const vfx = isHd ? hdAtlas.getVfx() : null;
    const remaining = [];
    for (const a of this.animations) {
      a.elapsed += dtMs;

      if (a.kind === 'delayed_explosion') {
        if (!a.triggered && a.elapsed >= (a.delay || 0)) {
          a.triggered = true;
          this._spawnExplosionParticles(state, a.x, a.y, a.scale);
        }
        if (a.elapsed < (a.delay || 0) + a.duration) {
          remaining.push(a);
        }
        continue;
      }

      const p = clamp(a.elapsed / Math.max(1, a.duration), 0, 1);

      if (a.kind === 'muzzle_flash') {
        if (isHd && vfx?.muzzleGlow) {
          const sp = this._tileToWorld(state, a.fromX, a.fromY);
          const ep = this._tileToWorld(state, a.toX, a.toY);
          const fromTile = getTile(state, a.fromX, a.fromY);
          const isBldgShot = fromTile?.type === 'building';
          const isRuinShot = fromTile?.type === 'ruins' || fromTile?.type === 'bunker';
          const elevOffY = isBldgShot ? -22 : isRuinShot ? -13 : -10;
          const ang = Math.atan2(ep.y - (sp.y + elevOffY), ep.x - sp.x);
          const fade = 1 - p;
          const sc = (a.heavy ? 1.25 : 0.85) * (0.7 + fade * 0.4);
          ctx.save();
          // Warm ground / facade window illumination under firing embrasure
          ctx.globalAlpha = fade * (isFlir ? 0.9 : 0.78);
          const gw = vfx.muzzleGlow.w * sc;
          const gh = vfx.muzzleGlow.h * sc;
          ctx.drawImage(vfx.muzzleGlow.canvas, sp.x + Math.cos(ang) * 8 - gw * 0.5, sp.y + elevOffY + 6 - gh * 0.5, gw, gh);
          if (isBldgShot) {
            // Bright firing window flash directly inside upper facade aperture!
            ctx.fillStyle = isFlir ? '#ffffff' : '#fde047';
            ctx.fillRect(sp.x - 4, sp.y + elevOffY - 2, 8, 5);
          }
          // Directional star muzzle flame burst
          ctx.translate(sp.x + Math.cos(ang) * 11, sp.y + elevOffY + Math.sin(ang) * 6);
          ctx.rotate(ang);
          ctx.fillStyle = isFlir ? '#ffffff' : '#fef08a';
          ctx.beginPath();
          ctx.moveTo(0, -2.5 * sc);
          ctx.lineTo(13 * sc, 0);
          ctx.lineTo(0, 2.5 * sc);
          ctx.lineTo(3 * sc, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      } else if (a.kind === 'structure_collapse') {
        // Expressive building collapse into concrete dust clouds OR bridge demolition splash!
        const c = this._tileToWorld(state, a.x, a.y);
        const sinkP = clamp(p / 0.55, 0, 1);
        const dustP = clamp(p, 0, 1);
        ctx.save();
        if (!a.isBridge) {
          // Collapsing upper concrete block sinking vertically with violent tremor
          if (sinkP < 0.95) {
            const tremor = Math.sin(p * 55) * 2.2 * (1 - sinkP);
            const dropY = sinkP * sinkP * 26;
            const remH = Math.max(4, 24 * (1 - sinkP * 0.85));
            ctx.globalAlpha = clamp(1 - sinkP * 0.7, 0.15, 0.95);
            ctx.fillStyle = isFlir ? '#38424d' : '#6c6a64';
            ctx.fillRect(c.x - 16 + tremor, c.y - remH - 6 + dropY, 16, remH);
            ctx.fillStyle = isFlir ? '#262d36' : '#4a4945';
            ctx.fillRect(c.x + tremor, c.y - remH - 6 + dropY, 16, remH);
          }
        }
        // Billowing grey concrete dust / white river spray puffs using pre-baked smoke sprites
        const dustSp = vfx?.smokeLight || vfx?.smokeDark;
        if (dustSp) {
          for (let i = 0; i < 6; i++) {
            const ang = (i / 6) * Math.PI * 2 + 0.35;
            const spread = (8 + dustP * 26);
            const dx = Math.cos(ang) * spread;
            const dy = Math.sin(ang) * spread * 0.5 - dustP * (a.isBridge ? 22 : 14);
            const sc = (0.55 + dustP * 0.95) * (i % 2 === 0 ? 1.1 : 0.85);
            const dw = dustSp.w * sc;
            const dh = dustSp.h * sc;
            ctx.globalAlpha = clamp((1 - dustP) * (a.isBridge ? 0.78 : 0.85), 0, 0.85);
            ctx.drawImage(dustSp.canvas, c.x + dx - dw * 0.5, c.y + dy - dh * 0.5, dw, dh);
          }
        }
        // Flying concrete/brick rubble fragments
        ctx.globalAlpha = clamp(1 - p * 1.1, 0, 1);
        for (let k = 0; k < 10; k++) {
          const ang = (k / 10) * Math.PI * 2;
          const dist = p * (20 + (k % 3) * 10);
          const rx = c.x + Math.cos(ang) * dist;
          const ry = c.y - 6 + Math.sin(ang) * dist * 0.5 - Math.sin(p * Math.PI) * (16 + (k % 4) * 5);
          ctx.fillStyle = a.isBridge
            ? (k % 2 === 0 ? '#bae6fd' : '#64748b')
            : (k % 2 === 0 ? '#8d4c38' : '#858076');
          ctx.fillRect(rx - 2, ry - 1.5, 4, 3);
        }
        ctx.restore();
      } else if (a.kind === 'incoming_bearing') {
        // Stage 2.23r: Directional Fog-of-War incoming fire arrows disabled (`incomingFireArrowsRenderedCount === 0`)
      } else if (a.kind === 'shockwave') {
        const c = this._tileToWorld(state, a.x, a.y);
        const maxR = 24 * (a.scale || 1);
        const rad = 6 + p * maxR;
        ctx.save();
        ctx.strokeStyle = isFlir ? 'rgba(240, 248, 255, 0.85)' : 'rgba(254, 215, 170, 0.82)';
        ctx.globalAlpha = clamp((1 - p) * 0.78, 0, 1);
        ctx.lineWidth = Math.max(0.8, 3.0 * (1 - p));
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, rad, rad * 0.48, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (a.kind === 'bomber_drop') {
        // Heavy "Baba Yaga" hexacopter sweeps over target, releases falling finned mortar shell straight down
        const sp = this._tileToWorld(state, a.fromX, a.fromY);
        const ep = this._tileToWorld(state, a.toX, a.toY);
        const flyP = clamp(p / 0.56, 0, 1);
        const hx = sp.x + (ep.x - sp.x) * flyP;
        const hy = sp.y - 38 + (ep.y - sp.y) * flyP - Math.sin(flyP * Math.PI) * 14;
        const gX = sp.x + (ep.x - sp.x) * flyP;
        const gY = sp.y - 2 + (ep.y - sp.y) * flyP;

        ctx.save();
        // Ground shadow under heavy bomber drone
        ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
        ctx.beginPath(); ctx.ellipse(gX, gY, 7.5, 3.4, 0, 0, Math.PI * 2); ctx.fill();

        // Falling finned 82mm mortar bomb released from hexacopter bay (p: 0.50 -> 0.96)
        if (p >= 0.48) {
          const dropP = clamp((p - 0.48) / 0.46, 0, 1);
          const bombY = hy + 6 + (ep.y - 6 - (hy + 6)) * (dropP * dropP);
          // Thin fall motion streak
          ctx.strokeStyle = isFlir ? 'rgba(235, 246, 255, 0.5)' : 'rgba(253, 224, 71, 0.45)';
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.moveTo(ep.x, Math.max(hy + 6, bombY - 12)); ctx.lineTo(ep.x, bombY); ctx.stroke();
          // Finned mortar shell body
          ctx.fillStyle = isFlir ? '#ffffff' : '#f59e0b';
          ctx.fillRect(ep.x - 1.8, bombY - 3.5, 3.6, 5.5);
          ctx.fillStyle = isFlir ? '#cbd8e6' : '#dc2626';
          ctx.fillRect(ep.x - 2.6, bombY - 5.0, 5.2, 1.6);
        }

        // Hexacopter heavy 6-arm bomber frame hovering above drop point
        ctx.translate(hx, hy);
        ctx.strokeStyle = '#0e1318';
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.moveTo(-10, 0); ctx.lineTo(10, 0);
        ctx.moveTo(-6.8, -4.5); ctx.lineTo(6.8, 4.5);
        ctx.moveTo(-6.8, 4.5); ctx.lineTo(6.8, -4.5);
        ctx.stroke();
        ctx.fillStyle = isFlir ? '#ffffff' : '#334155';
        ctx.fillRect(-5, -2.2, 10, 4.4);
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
        ctx.lineWidth = 1.0;
        for (const [rx, ry] of [[-10, 0], [10, 0], [-6.8, -4.5], [6.8, -4.5], [-6.8, 4.5], [6.8, 4.5]]) {
          ctx.beginPath(); ctx.arc(rx, ry, 2.8, timeSec * 22, timeSec * 22 + 2.6); ctx.stroke();
        }
        ctx.restore();
      } else if (a.kind === 'emp_ring') {
        const c = this._tileToWorld(state, a.x, a.y);
        const rad = 10 + p * 70;
        ctx.save();
        ctx.strokeStyle = a.color || '#a855f7';
        ctx.globalAlpha = 1 - p;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, rad, rad * 0.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (a.kind === 'recon_wave' && state?.activeTeam === 'player') {
        const c = this._tileToWorld(state, a.x, a.y);
        const maxR = (a.radius || 4) * TILE_W * 0.5;
        ctx.save();
        if (a.isSatellite) {
          // Bright golden (#FFD700) Spy Satellite orbital sweep with warm layered glow (zero shadowBlur GPU stall)
          const alpha = Math.max(0, 1 - p);
          // Outer golden ring (soft halo + core)
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, maxR * p, maxR * 0.5 * p, 0, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255, 215, 0, ${(0.26 * alpha).toFixed(3)})`;
          ctx.lineWidth = 8.8;
          ctx.stroke();
          ctx.strokeStyle = `rgba(255, 215, 0, ${(0.96 * alpha).toFixed(3)})`;
          ctx.lineWidth = 3.2;
          ctx.stroke();
          // Secondary inner warm gold echo ring
          const p2 = Math.max(0, p - 0.16);
          if (p2 > 0) {
            ctx.beginPath();
            ctx.ellipse(c.x, c.y, maxR * p2, maxR * 0.5 * p2, 0, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(255, 236, 130, ${(0.22 * alpha).toFixed(3)})`;
            ctx.lineWidth = 5.4;
            ctx.stroke();
            ctx.strokeStyle = `rgba(255, 236, 130, ${(0.78 * alpha).toFixed(3)})`;
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
          // Vertical golden orbital beam + contrasting crosshair lock at scan center
          const grad = ctx.createLinearGradient(c.x, c.y - 160, c.x, c.y);
          grad.addColorStop(0, 'rgba(255, 215, 0, 0)');
          grad.addColorStop(0.65, `rgba(255, 215, 0, ${(0.34 * alpha).toFixed(3)})`);
          grad.addColorStop(1, `rgba(255, 240, 150, ${(0.88 * alpha).toFixed(3)})`);
          ctx.fillStyle = grad;
          ctx.fillRect(c.x - 4, c.y - 160, 8, 160);
          ctx.strokeStyle = `rgba(255, 215, 0, ${(0.95 * alpha).toFixed(3)})`;
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(c.x - 14, c.y); ctx.lineTo(c.x + 14, c.y);
          ctx.moveTo(c.x, c.y - 8); ctx.lineTo(c.x, c.y + 8);
          ctx.stroke();
        } else {
          ctx.strokeStyle = `rgba(250, 204, 21, ${0.8 * (1 - p)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.ellipse(c.x, c.y, maxR * p, maxR * 0.5 * p, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        // Projectile flight (elevate origin directly out of upper windows/roof when firing from occupied buildings!)
        const sp = this._tileToWorld(state, a.fromX, a.fromY);
        const ep = this._tileToWorld(state, a.toX, a.toY);
        const fromT = getTile(state, a.fromX, a.fromY);
        const originLift = fromT?.type === 'building' ? 22 : fromT?.type === 'ruins' ? 13 : 10;
        let cx = sp.x + (ep.x - sp.x) * p;
        let cy = sp.y - originLift + (ep.y - 6 - (sp.y - originLift)) * p;

        if (a.kind === 'arc') {
          cy -= Math.sin(p * Math.PI) * 78;
        } else if (a.kind === 'drone') {
          cy -= Math.sin(p * Math.PI) * 28;
        } else if (a.kind === 'missile') {
          cx = ep.x - (1 - p) * 24;
          cy = ep.y - 140 * (1 - p) - 6;
        }

        ctx.save();
        if (a.kind === 'tracer') {
          if (isHd) {
            // Dense 3-round staggered tracer burst ("плотные трассеры очередей")
            const burstOffsets = [
              { dp: 0, ox: 0, oy: 0 },
              { dp: -0.14, ox: -2.5, oy: -2.0 },
              { dp: -0.28, ox: 2.2, oy: 1.6 }
            ];
            for (const b of burstOffsets) {
              const bp = clamp(p + b.dp, 0, 1);
              if (bp <= 0.01) continue;
              const tp = Math.max(0, bp - 0.18);
              const x1 = sp.x + (ep.x - sp.x) * tp + b.ox;
              const y1 = sp.y - 10 + (ep.y - sp.y) * tp + b.oy;
              const x2 = sp.x + (ep.x - sp.x) * bp + b.ox;
              const y2 = sp.y - 10 + (ep.y - sp.y) * bp + b.oy;
              ctx.strokeStyle = isFlir ? 'rgba(255, 255, 255, 0.9)' : 'rgba(251, 146, 60, 0.88)';
              ctx.lineWidth = 3.2;
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.stroke();
              ctx.strokeStyle = '#fef9c3';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.stroke();
            }
          } else {
            const tp = Math.max(0, p - 0.16);
            const tx = sp.x + (ep.x - sp.x) * tp;
            const ty = sp.y - 10 + (ep.y - sp.y) * tp;
            ctx.strokeStyle = 'rgba(253, 224, 71, 0.85)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(tx, ty);
            ctx.lineTo(cx, cy);
            ctx.stroke();
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (a.kind === 'arc') {
          if (isHd && vfx?.smokeLight) {
            // Dense smoky artillery/rocket arc trail ("дымные следы ракет")
            for (let s = 1; s <= 6; s++) {
              const tp = Math.max(0, p - s * 0.045);
              const sx = sp.x + (ep.x - sp.x) * tp;
              const sy = sp.y - 10 + (ep.y - sp.y) * tp - Math.sin(tp * Math.PI) * 78;
              const sc = 0.22 + s * 0.08;
              ctx.globalAlpha = clamp(0.65 - s * 0.09, 0.05, 0.7);
              const sw = vfx.smokeLight.w * sc;
              const sh = vfx.smokeLight.h * sc;
              ctx.drawImage(vfx.smokeLight.canvas, sx - sw * 0.5, sy - sh * 0.5, sw, sh);
            }
            ctx.globalAlpha = 1;
            if (vfx.fireCore) {
              ctx.drawImage(vfx.fireCore.canvas, cx - 8, cy - 8, 16, 16);
            }
          } else {
            ctx.fillStyle = '#fb923c';
            ctx.beginPath();
            ctx.arc(cx, cy, 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = 'rgba(148, 163, 184, 0.38)';
            ctx.beginPath();
            ctx.arc(cx - 3, cy + 4, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (a.kind === 'drone') {
          const groundX = sp.x + (ep.x - sp.x) * p;
          const groundY = sp.y - 4 + (ep.y - sp.y) * p;
          const ang = Math.atan2(ep.y - sp.y, ep.x - sp.x);

          // Ground drop shadow under soaring drone arc
          ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
          ctx.beginPath();
          ctx.ellipse(groundX, groundY, 5.5, 2.6, 0, 0, Math.PI * 2);
          ctx.fill();

          // Fiber-optic tether trailing back to operator spool
          if (a.spriteType === 'fpv_fiber') {
            ctx.strokeStyle = 'rgba(186, 230, 253, 0.82)';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(sp.x, sp.y - 8);
            ctx.quadraticCurveTo((sp.x + cx) * 0.5, cy + 16, cx, cy);
            ctx.stroke();
          }

          // Vector micro-quadrotor in banking flight (NO emoji!)
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(ang * 0.2);
          // Carbon X-frame arms
          ctx.strokeStyle = '#1e293b';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(-6, -3.5); ctx.lineTo(6, 3.5);
          ctx.moveTo(-6, 3.5); ctx.lineTo(6, -3.5);
          ctx.stroke();
          // Central fuselage + strapped warhead
          ctx.fillStyle = a.spriteType === 'fpv_fiber' ? '#38bdf8' : '#e2e8f0';
          ctx.fillRect(-3.5, -2, 7, 4);
          ctx.fillStyle = '#4d5c38';
          ctx.fillRect(-2, 1.5, 5, 2.2);
          // 4 spinning rotor blurs
          const rCol = a.spriteType === 'fpv_fiber' ? 'rgba(125, 211, 252, 0.85)' : 'rgba(248, 250, 252, 0.82)';
          ctx.strokeStyle = rCol;
          ctx.lineWidth = 0.9;
          for (const [rx, ry] of [[-6, -3.5], [6, -3.5], [-6, 3.5], [6, 3.5]]) {
            ctx.beginPath();
            ctx.arc(rx, ry, 2.4, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        } else if (a.kind === 'usv') {
          // Skimming USV craft with white water wake
          const ang = Math.atan2(ep.y - sp.y, ep.x - sp.x);
          ctx.translate(cx, cy + 8);
          ctx.rotate(ang);
          ctx.strokeStyle = 'rgba(186, 230, 253, 0.72)';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(-4, 0);
          ctx.lineTo(-14, -4);
          ctx.moveTo(-4, 0);
          ctx.lineTo(-14, 4);
          ctx.stroke();
          ctx.fillStyle = '#e2e8f0';
          ctx.beginPath();
          ctx.moveTo(6, 0);
          ctx.lineTo(-4, -2.5);
          ctx.lineTo(-4, 2.5);
          ctx.closePath();
          ctx.fill();
        } else {
          // Cruise / ballistic missile with dense volumetric smoke plume in 2.5D HD
          if (isHd && vfx?.smokeLight) {
            for (let s = 1; s <= 7; s++) {
              const sc = 0.25 + s * 0.09;
              ctx.globalAlpha = clamp(0.7 - s * 0.085, 0.08, 0.72);
              const sw = vfx.smokeLight.w * sc;
              const sh = vfx.smokeLight.h * sc;
              ctx.drawImage(vfx.smokeLight.canvas, cx - s * 2.5 - sw * 0.5, cy - s * 10 - sh * 0.5, sw, sh);
            }
            ctx.globalAlpha = 1;
            if (vfx.fireCore) {
              ctx.drawImage(vfx.fireCore.canvas, cx - 10, cy - 10, 20, 20);
            }
          } else {
            ctx.fillStyle = '#ef4444';
            ctx.beginPath();
            ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
            ctx.fill();
            for (let s = 1; s <= 5; s++) {
              ctx.fillStyle = `rgba(148, 163, 184, ${0.42 - s * 0.07})`;
              ctx.beginPath();
              ctx.arc(cx - s * 2.4, cy - s * 9, 3.5 - s * 0.4, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
        ctx.restore();
      }

      if (p < 1) {
        remaining.push(a);
      }
    }
    this.animations = remaining;
  }

  _spawnExplosionParticles(state, gx, gy, scale = 1) {
    const p = this._tileToWorld(state, gx, gy);
    const s = clamp(scale, 0.6, 2.2);
    // Crisp isometric expanding blast shockwave ring
    this.animations.push({
      kind: 'shockwave',
      x: gx,
      y: gy,
      scale: s,
      elapsed: 0,
      duration: 360,
      blocking: false
    });
    // 20 fire/spark particles + 8 smoke particles = 28-particle explosion
    for (let i = 0; i < 20; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.8 + Math.random() * 2.8) * s;
      this.particles.push({
        x: p.x,
        y: p.y - 8,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd * 0.65 - 1.6 * s,
        size: (2 + Math.random() * 3.2) * Math.sqrt(s),
        rgb: Math.random() > 0.40 ? '255, 96, 32' : '239, 44, 24',
        life: 360 + Math.random() * 280,
        elapsed: 0
      });
    }
    for (let i = 0; i < 8; i++) {
      this.particles.push({
        x: p.x + (Math.random() - 0.5) * 14,
        y: p.y - 8,
        vx: (Math.random() - 0.5) * 0.9,
        vy: -0.7 - Math.random() * 1.4,
        size: (4.5 + Math.random() * 5) * Math.sqrt(s),
        rgb: '68, 72, 78',
        life: 620 + Math.random() * 320,
        elapsed: 0
      });
    }
  }

  _updateAndRenderParticles(ctx, dtMs, isFlir = false, isHd = false) {
    const dtFactor = dtMs / 16.67;
    const vfx = isHd ? hdAtlas.getVfx() : null;
    const next = [];
    for (const pt of this.particles) {
      pt.elapsed += dtMs;
      const tNorm = pt.elapsed / pt.life;
      if (tNorm >= 1) continue;

      pt.x += pt.vx * dtFactor;
      pt.y += pt.vy * dtFactor;
      pt.vy += 0.08 * dtFactor;

      const alpha = 1 - tNorm;
      if (isHd && vfx && pt.size >= 4) {
        const isSmoke = pt.rgb.startsWith('68');
        const sp = isSmoke ? (isFlir ? vfx.smokeLight : vfx.smokeDark) : vfx.fireCore;
        const dim = pt.size * (isSmoke ? 3.2 + tNorm * 1.4 : 2.8 * (1 - tNorm * 0.35));
        ctx.globalAlpha = clamp(alpha * (isSmoke ? 0.8 : 0.95), 0, 1);
        ctx.drawImage(sp.canvas, pt.x - dim * 0.5, pt.y - dim * 0.5, dim, dim);
        ctx.globalAlpha = 1;
      } else {
        const rgb = isFlir ? '248, 252, 255' : pt.rgb;
        ctx.fillStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size * (1 - tNorm * 0.45), 0, Math.PI * 2);
        ctx.fill();
      }
      next.push(pt);
    }
    this.particles = next;
  }

  _updateAndRenderContactReveals2D(ctx, state, dtMs) {
    if (!this.contactReveals || !this.contactReveals.length) return;
    const next = [];
    for (let i = 0; i < this.contactReveals.length; i++) {
      const cr = this.contactReveals[i];
      cr.elapsed += dtMs;
      if (cr.elapsed >= cr.duration) continue;
      next.push(cr);
      const p = clamp(cr.elapsed / Math.max(1, cr.duration), 0, 1);
      const fade = p < 0.14 ? p / 0.14 : p > 0.65 ? clamp((1 - p) / 0.35, 0, 1) : 1;
      const gp = this._tileToWorld(state, cr.x, cr.y);
      ctx.save();
      for (let r = 0; r < 2; r++) {
        const cyc = ((cr.elapsed * 0.0011) + r * 0.5) % 1.0;
        const rx = 14 + cyc * 24;
        const ry = rx * 0.5;
        ctx.strokeStyle = `rgba(248, 113, 113, ${((1 - cyc) * fade * 0.75).toFixed(2)})`;
        ctx.lineWidth = 1.8 - cyc * 0.8;
        ctx.beginPath();
        ctx.ellipse(gp.x, gp.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    this.contactReveals = next;
  }

  _updateAndRenderFloatingTexts(ctx, state, dtMs) {
    const next = [];
    const pX = this._ftPlacedX;
    const pY = this._ftPlacedY;
    const pW = this._ftPlacedW;
    const pH = this._ftPlacedH;
    let placedN = 0;
    for (const ft of this.floatingTexts) {
      if (!ft || this._isZeroHpPopupText(ft.text)) continue;
      if (ft.delay > 0) {
        ft.delay -= dtMs;
        next.push(ft);
        continue;
      }
      ft.elapsed += dtMs;
      const tNorm = ft.elapsed / ft.duration;
      if (tNorm >= 1) continue;

      const p = this._tileToWorld(state, ft.gx, ft.gy);
      if (
        this._is3dActive &&
        this.renderer3d &&
        (ft.kind === 'damage_hp' || ft.kind === 'ambush_intercept' || ft.kind === 'unit_reaction') &&
        state.grid?.[Math.round(ft.gy)]?.[Math.round(ft.gx)]?.buildingId
      ) {
        const recToast = this.renderer3d.getBuildingCutRec?.(Math.round(ft.gx), Math.round(ft.gy));
        if (recToast && !recToast.isOutskirts) {
          if (!recToast.wantCut || (recToast.currentCut || 0) < 0.99) {
            this.renderer3d.openBuildingCutAtTile?.(state, ft.gx, ft.gy, Math.max(1100, (ft.duration - ft.elapsed) + 1100));
            if (!recToast.wantCut || (recToast.currentCut || 0) < 0.99) {
              this.renderer3d._closedRoofInteriorHitsCount = (this.renderer3d._closedRoofInteriorHitsCount || 0) + 1;
            }
          }
        }
      }
      const lift = tNorm * (ft.kind === 'breach_tag' ? 22 : 28);
      const alpha = tNorm < 0.72 ? 1 : (1 - tNorm) / 0.28;
      const slotY = ft.slotOffsetPx || 0;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      let tw = 64;
      let bh = 20;
      let baseCenterY = p.y - 28 - lift - slotY;
      if (ft.kind === 'ambush_intercept' || ft.kind === 'move_halt') {
        ctx.font = '900 11.5px system-ui, -apple-system, sans-serif';
        tw = Math.ceil(ctx.measureText(ft.text).width + 18);
        bh = 22;
        baseCenterY = p.y - (ft.kind === 'move_halt' ? 58 : 44) - lift;
      } else if (ft.kind === 'damage_hp') {
        ctx.font = '900 11.5px system-ui, -apple-system, sans-serif';
        tw = Math.ceil(ctx.measureText(ft.text).width + 14);
        bh = 20;
        baseCenterY = p.y - 42 - lift - slotY;
      } else if (ft.kind === 'unit_reaction') {
        ctx.font = '800 10px system-ui, -apple-system, sans-serif';
        tw = Math.ceil(ctx.measureText(ft.text).width + 12);
        bh = 17;
        baseCenterY = p.y - 36 - lift - slotY;
      } else if (ft.kind === 'breach_tag') {
        ctx.font = 'bold 9.5px monospace';
        tw = Math.ceil(ctx.measureText(ft.text).width + 14);
        bh = 17;
        baseCenterY = p.y - 38 - lift - slotY;
      } else {
        ctx.font = 'bold 11.5px system-ui, -apple-system, sans-serif';
        tw = Math.ceil(ctx.measureText(ft.text).width + 12);
        bh = 18;
      }
      let drawY = baseCenterY;
      for (let pass = 0; pass < 4 && placedN > 0; pass++) {
        let hit = false;
        for (let pi = 0; pi < placedN; pi++) {
          const minDx = Math.max(90, (tw + pW[pi]) * 0.5 + 6);
          const minDy = Math.max(32, Math.ceil((bh + pH[pi]) * 0.5 + 10));
          if (Math.abs(p.x - pX[pi]) < minDx && Math.abs(drawY - pY[pi]) < minDy) {
            drawY = pY[pi] - minDy;
            hit = true;
            break;
          }
        }
        if (!hit) break;
      }
      if (placedN < pX.length) {
        pX[placedN] = p.x;
        pY[placedN] = drawY;
        pW[placedN] = tw;
        pH[placedN] = bh;
        placedN++;
      }
      const bx = p.x - tw * 0.5;
      const by = drawY - bh * 0.5;
      if (ft.kind === 'ambush_intercept' || ft.kind === 'move_halt') {
        roundRectPath(ctx, bx, by, tw, bh, 4);
        ctx.fillStyle = ft.bgColor || 'rgba(127, 29, 29, 0.96)';
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || '#fbbf24';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ft.color || '#fef08a';
        ctx.fillText(ft.text, p.x, drawY + 0.5);
      } else if (ft.kind === 'damage_hp') {
        roundRectPath(ctx, bx, by, tw, bh, 4);
        ctx.fillStyle = ft.bgColor || 'rgba(54, 12, 10, 0.94)';
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || '#f97316';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ft.color || '#fff1f2';
        ctx.fillText(ft.text, p.x, drawY + 0.5);
      } else if (ft.kind === 'unit_reaction') {
        roundRectPath(ctx, bx, by, tw, bh, 4);
        ctx.fillStyle = ft.bgColor || 'rgba(15, 23, 36, 0.93)';
        ctx.fill();
        ctx.strokeStyle = ft.borderColor || ft.color || '#facc15';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ft.color || '#fef08a';
        ctx.fillText(ft.text, p.x, drawY + 0.5);
      } else if (ft.kind === 'breach_tag') {
        const isKill = ft.severity === 'kill';
        roundRectPath(ctx, bx, by, tw, bh, 3);
        ctx.fillStyle = isKill ? 'rgba(54, 10, 14, 0.94)' : 'rgba(14, 18, 25, 0.94)';
        ctx.fill();
        ctx.strokeStyle = isKill ? '#ef4444' : '#f59e0b';
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isKill ? '#fecaca' : '#fde68a';
        ctx.fillText(ft.text, p.x, drawY + 0.5);
      } else {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(0, 0, 0, 0.85)';
        ctx.fillText(ft.text, p.x + 1, drawY + 1);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, p.x, drawY);
      }
      ctx.restore();

      next.push(ft);
    }
    if (Array.isArray(this.supplyArcs) && this.supplyArcs.length > 0) {
      const aliveArcs2d = [];
      for (const arc of this.supplyArcs) {
        arc.elapsed += dtMs;
        if (arc.elapsed >= arc.duration) continue;
        aliveArcs2d.push(arc);
        const p = clamp(arc.elapsed / arc.duration, 0, 1);
        const p0 = this._tileToWorld(state, arc.fromX, arc.fromY);
        const p1 = this._tileToWorld(state, arc.toX, arc.toY);
        const mx = (p0.x + p1.x) * 0.5;
        const my = Math.min(p0.y, p1.y) - 34;
        ctx.save();
        ctx.globalAlpha = p > 0.78 ? (1 - p) / 0.22 : 0.92;
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y - 10);
        ctx.quadraticCurveTo(mx, my, p1.x, p1.y - 10);
        ctx.stroke();
        ctx.restore();
      }
      this.supplyArcs = aliveArcs2d;
    }
    this.floatingTexts = next;
  }

  _updateAndRenderWeather(ctx, weatherId, W, H, dtMs, timeSec, isHd = false, isFlir = false) {
    if (weatherId === 'clear') {
      if (this.weatherParticles.length > 0) this.weatherParticles.length = 0;
      this._lastWeatherKind = weatherId;
      return;
    }

    if (this._lastWeatherKind !== weatherId) {
      this._lastWeatherKind = weatherId;
      this.weatherParticles = [];
      const count = weatherId === 'fog_wind' ? 12 : weatherId === 'mud_thaw' ? 78 : 65;
      for (let i = 0; i < count; i++) {
        this.weatherParticles.push({
          x: Math.random() * W,
          y: Math.random() * H,
          speed: weatherId === 'mud_thaw'
            ? 8.5 + Math.random() * 5.5
            : weatherId === 'winter_frost'
              ? 0.8 + Math.random() * 1.1
              : 0.45 + Math.random() * 0.65,
          size: weatherId === 'fog_wind' ? 180 + Math.random() * 190 : 1.5 + Math.random() * 2,
          alpha: weatherId === 'fog_wind' ? 0.065 + Math.random() * 0.055 : 0.25 + Math.random() * 0.35,
          layer: i % 2
        });
      }
    }

    const dtFactor = dtMs / 16.67;
    ctx.save();
    if (weatherId === 'mud_thaw') {
      // Dual-layer slanted rain streaks ("косые струи дождя") in 2 fast batched strokes
      ctx.lineWidth = 1.05;
      ctx.strokeStyle = isFlir ? 'rgba(195, 210, 224, 0.22)' : 'rgba(176, 206, 234, 0.34)';
      ctx.beginPath();
      for (const p of this.weatherParticles) {
        const mult = p.layer === 0 ? 1.15 : 0.72;
        p.x -= p.speed * 0.34 * mult * dtFactor;
        p.y += p.speed * mult * dtFactor;
        if (p.y > H + 16) { p.y = -14; p.x = Math.random() * (W + 140); }
        if (p.x < -20) { p.x = W + 20; }
        if (p.layer === 0) {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - 5.2, p.y + 15.5);
        }
      }
      ctx.stroke();

      // Secondary distant rain drizzle layer
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = isFlir ? 'rgba(165, 180, 195, 0.14)' : 'rgba(148, 182, 212, 0.20)';
      ctx.beginPath();
      for (const p of this.weatherParticles) {
        if (p.layer !== 0) {
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - 3.2, p.y + 9.5);
        }
      }
      ctx.stroke();

      // Subtle animated raindrop ground splash rings in 2.5D HD (fast batched arcs, zero gradients)
      if (isHd && !isFlir) {
        ctx.strokeStyle = 'rgba(186, 214, 236, 0.24)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        for (let r = 0; r < 10; r++) {
          const ph = (timeSec * 1.65 + r * 0.29) % 1;
          const sx = hash2d(r, Math.floor(timeSec * 1.65 + r * 0.29), 307) * W;
          const sy = hash2d(r, Math.floor(timeSec * 1.65 + r * 0.29), 419) * H;
          const rad = 1.5 + ph * 6.5;
          ctx.moveTo(sx + rad, sy);
          ctx.ellipse(sx, sy, rad, rad * 0.45, 0, 0, Math.PI * 2);
        }
        ctx.stroke();
      }
    } else if (weatherId === 'winter_frost') {
      for (const p of this.weatherParticles) {
        p.x += Math.sin(timeSec + p.y * 0.02) * 0.45 * dtFactor;
        p.y += p.speed * dtFactor;
        if (p.y > H) { p.y = -6; p.x = Math.random() * W; }
        if (p.x < 0) p.x = W;
        if (p.x > W) p.x = 0;
        ctx.fillStyle = `rgba(225, 240, 255, ${p.alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (weatherId === 'fog_wind') {
      // Pre-baked low-layered horizontal mist ribbons (ZERO createRadialGradient, zero FPS drop!)
      const vfx = hdAtlas.getVfx();
      const fogSp = vfx?.fogRibbon || vfx?.smokeLight;
      if (fogSp) {
        for (const p of this.weatherParticles) {
          const spd = p.speed * (p.layer === 0 ? 1.35 : 0.7);
          p.x += spd * dtFactor;
          const dw = p.size * 2.4;
          const dh = p.size * 0.68;
          if (p.x - dw * 0.5 > W) {
            p.x = -dw * 0.5;
            p.y = H * (0.14 + Math.random() * 0.78);
          }
          const bobY = Math.sin(timeSec * 0.35 + p.size) * 8;
          ctx.globalAlpha = clamp(p.alpha * (isFlir ? 0.55 : 1.15), 0.02, 0.16);
          ctx.drawImage(fogSp.canvas, p.x - dw * 0.5, p.y + bobY - dh * 0.5, dw, dh);
        }
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = 'rgba(185, 200, 215, 0.06)';
        ctx.fillRect(0, 0, W, H);
      }
    }
    ctx.restore();
  }

  _renderMinimap(state, timeSec) {
    if (!this.minimapCanvas || !this.minimapCtx) return;
    const mctx = this.minimapCtx;
    const mw = this.minimapCanvas.width || 192;
    const mh = this.minimapCanvas.height || 116;
    const sx = mw / Math.max(1, state.width);
    const sy = mh / Math.max(1, state.height);

    mctx.fillStyle = '#090e14';
    mctx.fillRect(0, 0, mw, mh);

    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (state.fog?.player?.[y]?.[x]) {
          mctx.fillStyle = '#121923';
        } else {
          const tt = state.grid[y][x].type;
          if (tt === 'water' && state.weather === 'winter_frost') {
            mctx.fillStyle = '#8dbbd8';
          } else {
            mctx.fillStyle = TERRAIN[tt]?.minimapColor || '#3a6a2a';
          }
        }
        mctx.fillRect(x * sx, y * sy, sx + 0.6, sy + 0.6);
      }
    }

    // Subtle tactical coordinate grid
    mctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    mctx.lineWidth = 0.6;
    for (let gx = 4; gx < state.width; gx += 4) {
      mctx.beginPath();
      mctx.moveTo(gx * sx, 0);
      mctx.lineTo(gx * sx, mh);
      mctx.stroke();
    }
    for (let gy = 4; gy < state.height; gy += 4) {
      mctx.beginPath();
      mctx.moveTo(0, gy * sy);
      mctx.lineTo(mw, gy * sy);
      mctx.stroke();
    }

    // Supply hubs
    if (Array.isArray(state.supplyNodes)) {
      for (const n of state.supplyNodes) {
        if (!n || !n.active || n.type === 'truck' || n.unitUid) continue;
        if (n.team !== 'player' && state.fog?.player?.[n.y]?.[n.x]) continue;
        mctx.fillStyle = n.team === 'player' ? '#38bdf8' : '#fb923c';
        mctx.fillRect(n.x * sx - 1, n.y * sy - 1, sx + 2, sy + 2);
      }
    }

    // EW rings
    if (Array.isArray(state.ewZones)) {
      for (const ew of state.ewZones) {
        if (!this._isEnemyEwVisible(state, ew)) continue;
        mctx.strokeStyle = ew.team === 'player' ? 'rgba(56, 189, 248, 0.45)' : 'rgba(168, 85, 247, 0.45)';
        mctx.lineWidth = 1;
        mctx.beginPath();
        mctx.arc((ew.x + 0.5) * sx, (ew.y + 0.5) * sy, (ew.radius || 4) * sx, 0, Math.PI * 2);
        mctx.stroke();
      }
    }

    // Intel contact markers in fog ('?')
    if (Array.isArray(state.intelContacts)) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.5);
      mctx.font = 'bold 8px system-ui, sans-serif';
      mctx.textAlign = 'center';
      mctx.textBaseline = 'middle';
      for (const c of state.intelContacts) {
        if (!c || c.team !== 'player') continue;
        const cx = (c.x + 0.5) * sx;
        const cy = (c.y + 0.5) * sy;
        mctx.fillStyle = c.kind === 'intel_salvo'
          ? `rgba(251, 146, 60, ${0.65 + pulse * 0.35})`
          : `rgba(56, 189, 248, ${0.6 + pulse * 0.4})`;
        mctx.fillText('?', cx, cy);
      }
    }

    // Persistent Ambush Markers (enemy fired from fog or building — red diamond pinned until cleared!)
    const ambushSlots = this.renderer3d?.getAmbushMarkers?.();
    if (Array.isArray(ambushSlots) && ambushSlots.length > 0) {
      const aPulse = 0.5 + 0.5 * Math.sin(timeSec * 5.2);
      for (let ai = 0; ai < ambushSlots.length; ai++) {
        const am = ambushSlots[ai];
        if (!am || !am.active) continue;
        const ax = (am.gx + 0.5) * sx;
        const ay = (am.gy + 0.5) * sy;
        const ar = 3.2 + aPulse * 0.9;
        mctx.save();
        mctx.beginPath();
        mctx.moveTo(ax, ay - ar);
        mctx.lineTo(ax + ar, ay);
        mctx.lineTo(ax, ay + ar);
        mctx.lineTo(ax - ar, ay);
        mctx.closePath();
        mctx.fillStyle = `rgba(239, 68, 68, ${(0.78 + 0.22 * aPulse).toFixed(2)})`;
        mctx.strokeStyle = '#fef2f2';
        mctx.lineWidth = 0.95;
        mctx.fill();
        mctx.stroke();
        mctx.restore();
      }
    }

    // Units (HQ Bunker highlighted in gold)
    for (const u of getAliveUnits(state)) {
      if (u.embarkedInId) continue;
      if (!visibleToPlayer(state,u)) continue;
      if (u.typeId === 'hq_bunker') {
        mctx.fillStyle = u.team === 'player' ? '#fbbf24' : '#ff3b3b';
        mctx.fillRect(u.x * sx - 1.5, u.y * sy - 1.5, Math.max(5, sx + 3), Math.max(5, sy + 3));
        mctx.strokeStyle = '#ffffff';
        mctx.lineWidth = 0.8;
        mctx.strokeRect(u.x * sx - 1.5, u.y * sy - 1.5, Math.max(5, sx + 3), Math.max(5, sy + 3));
      } else {
        mctx.fillStyle = u.team === 'player' ? '#4ade80' : '#ef4444';
        mctx.fillRect(u.x * sx, u.y * sy, Math.max(2.4, sx), Math.max(2.4, sy));
      }
    }

    // RER bearing blips (pierce fog!)
    if (Array.isArray(state.rerBearings)) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 6);
      mctx.fillStyle = `rgba(251, 191, 36, ${0.5 + pulse * 0.5})`;
      for (const b of state.rerBearings) {
        if (!b || b.team !== 'player') continue;
        const bx = b.tx ?? b.bearingX;
        const by = b.ty ?? b.bearingY;
        mctx.beginPath();
        mctx.arc((bx + 0.5) * sx, (by + 0.5) * sy, 2.4, 0, Math.PI * 2);
        mctx.fill();
      }
    }

    // Axis-aligned rectangular white camera viewport frame (NO skewed diamonds/triangles!)
    const halfW = TILE_W * 0.5;
    const halfH = TILE_H * 0.5;
    const centerGx = (this.camX / halfW + this.camY / halfH) * 0.5;
    const centerGy = (this.camY / halfH - this.camX / halfW) * 0.5;

    // Estimate visible grid span proportional to viewport / zoom
    const spanX = clamp((this.viewW / (this.zoom * TILE_W)) * 0.92, 3, state.width);
    const spanY = clamp((this.viewH / (this.zoom * TILE_H)) * 0.62, 2.5, state.height);
    const rectW = clamp(spanX * sx, 16, mw - 2);
    const rectH = clamp(spanY * sy, 12, mh - 2);
    const rectX = clamp((centerGx + 0.5) * sx - rectW * 0.5, 1, mw - rectW - 1);
    const rectY = clamp((centerGy + 0.5) * sy - rectH * 0.5, 1, mh - rectH - 1);

    mctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    mctx.fillRect(rectX, rectY, rectW, rectH);
    mctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    mctx.lineWidth = 1.4;
    mctx.strokeRect(rectX, rectY, rectW, rectH);

    // Outer tactical tablet bezel
    mctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
    mctx.lineWidth = 1;
    mctx.strokeRect(0.5, 0.5, mw - 1, mh - 1);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // DOCUMENTARY UAV OPTICS / FLIR WHITE-HOT / EW STATIC / PiP FPV CAM
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Pre-bake a tiny 128x128 offscreen sensor-grain + scanline tile ONCE at startup.
   * Reused every FLIR frame as a single CanvasPattern fillRect (~0.05 ms, zero per-frame allocations).
   */
  _initFlirNoisePattern() {
    if (typeof document === 'undefined' || !this.ctx) return;
    const size = 128;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (!octx) return;

    // Clean subtle microbolometer grain only (ZERO horizontal VHS scanline stripes!)
    for (let i = 0; i < 240; i++) {
      const gx = Math.floor(hash2d(i, 7, 13) * size);
      const gy = Math.floor(hash2d(i, 19, 41) * size);
      const bright = hash2d(i, 31, 59) > 0.48;
      octx.fillStyle = bright ? 'rgba(235, 246, 255, 0.028)' : 'rgba(6, 10, 14, 0.036)';
      octx.fillRect(gx, gy, 1, 1);
    }

    this._flirNoiseCanvas = off;
    this._flirNoisePattern = this.ctx.createPattern(off, 'repeat');
  }

  /**
   * Ultra-fast 2-quad hardware composite FLIR grade (saturation -> monochrome + cold slate multiply).
   * Replaces ctx.filter on terrain/units which caused severe Chromium Skia GPU stalls.
   */
  _applyFastFlirGrade(ctx, W, H) {
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // 1. Single-pass monochrome desaturation (pure GPU composite, zero SVG filter shaders)
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    // 2. Cold dark thermal slate contrast grade
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = 'rgb(118, 132, 148)';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  _getVignetteGradient(ctx, W, H, isFlir) {
    const c = this._vignetteCache;
    if (c && c.w === W && c.h === H && c.isFlir === isFlir && c.grad) {
      return c.grad;
    }
    const vig = ctx.createRadialGradient(
      W * 0.5,
      H * 0.5,
      Math.min(W, H) * 0.34,
      W * 0.5,
      H * 0.5,
      Math.max(W, H) * 0.72
    );
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, isFlir ? 'rgba(0, 0, 0, 0.52)' : 'rgba(4, 8, 12, 0.42)');
    this._vignetteCache = { w: W, h: H, isFlir, grad: vig };
    return vig;
  }

  /**
   * Subtle FLIR crater rim contour ONLY (alpha <= 0.09, zero glowing white balls over craters/units!).
   * Unit thermal signatures are rendered crisply via pre-baked FLIR sprites + compact under-sprite glow.
   */
  _renderFlirCraterContours(ctx, state) {
    ctx.save();
    ctx.strokeStyle = 'rgba(215, 228, 240, 0.085)';
    ctx.lineWidth = 1.0;
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        if (state.fog?.player?.[y]?.[x]) continue;
        const tile = state.grid[y][x];
        if (!tile?.scorched && tile?.type !== 'crater') continue;
        const p = this._tileToWorld(state, x, y);
        const rx = tile.scorched ? 12.5 : 10.0;
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, rx, rx * 0.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /**
   * Ultra-lightweight urban battle atmosphere for Bakhmut / urban / siege / industrial maps:
   * sparse drifting ash flakes, rare glowing ash embers & 3 pre-baked low-alpha drifting haze wisps.
   * ZERO createRadialGradient / shadowBlur / ctx.filter (~0.12 ms total).
   */
  _renderUrbanAshAndHaze(ctx, state, W, H, timeSec, isFlir = false) {
    const mapGen = state?.scenario?.mapGen || 'random';
    const isUrban = mapGen === 'urban' || mapGen === 'siege' || mapGen === 'industrial';
    if (!isUrban) return;

    const vfx = hdAtlas.getVfx();
    ctx.save();

    // 1. 3 slow-drifting low battle haze wisps using pre-baked smokeLight (zero gradients!)
    if (vfx?.smokeLight) {
      ctx.globalAlpha = isFlir ? 0.032 : 0.055;
      for (let i = 0; i < 3; i++) {
        const spanW = W * 0.55;
        const spanH = H * 0.28;
        const hx = ((timeSec * (11 + i * 4) + i * 420) % (W + spanW)) - spanW * 0.5;
        const hy = H * (0.2 + i * 0.28) + Math.sin(timeSec * 0.35 + i * 2) * 18;
        ctx.drawImage(vfx.smokeLight.canvas, hx - spanW * 0.5, hy - spanH * 0.5, spanW, spanH);
      }
      ctx.globalAlpha = 1;
    }

    // 2. 32 sparse drifting ash flakes & occasional dim amber ember motes
    const count = 32;
    for (let i = 0; i < count; i++) {
      const seedA = hash2d(i, 17, 503);
      const seedB = hash2d(i, 31, 709);
      const spdX = 14 + seedA * 22;
      const spdY = 6 + seedB * 12;
      const ax = (seedA * W + timeSec * spdX + Math.sin(timeSec * 1.1 + i) * 16) % (W + 20) - 10;
      const ay = (seedB * H + timeSec * spdY + Math.cos(timeSec * 0.8 + i) * 10) % (H + 20) - 10;
      const isEmber = !isFlir && i % 8 === 0;
      ctx.fillStyle = isEmber
        ? 'rgba(251, 146, 60, 0.52)'
        : isFlir
          ? 'rgba(210, 224, 236, 0.16)'
          : 'rgba(182, 178, 170, 0.24)';
      const sz = isEmber ? 2.1 : 1.4 + (i % 2) * 0.7;
      ctx.fillRect(ax, ay, sz, sz * 0.75);
    }

    ctx.restore();
  }

  _computeEwInterference(state) {
    // Keep Demo Scenes 1–4 100% clean (Scene 5 FPV static is rendered exclusively inside `_renderInWorldFpvHud`)
    if (this._lastUiState?.isDemoMode || this._lastUiState?.cinemaDemoActive) return 0;
    let intensity = 0;
    if (this._ewGlitchMs > 0) {
      intensity = Math.max(intensity, clamp(this._ewGlitchMs / 950, 0.25, 0.92));
    }

    const enemyEw = (state.ewZones || []).filter((z) => z && z.active !== false && z.team !== 'player');
    if (enemyEw.length === 0) return intensity;

    const checkPoint = (gx, gy, weight) => {
      for (const z of enemyEw) {
        const d = Math.abs(gx - z.x) + Math.abs(gy - z.y);
        const r = Math.max(1, z.radius || 4);
        if (d <= r) {
          const proximity = 1 - d / (r + 1.2);
          intensity = Math.max(intensity, clamp(proximity * weight, 0.18, 0.8));
        }
      }
    };

    const sel = getSelectedUnit(state);
    if (sel && sel.alive) checkPoint(sel.x, sel.y, 0.65);
    if (state.hoverTile) checkPoint(state.hoverTile.x, state.hoverTile.y, 0.55);

    const camTile = this.screenToMapTile(state, this.viewW * 0.5, this.viewH * 0.5);
    if (camTile) checkPoint(camTile.x, camTile.y, 0.38);

    return clamp(intensity, 0, 0.95);
  }

  _renderCameraPostProcess(ctx, state, W, H, timeSec, isFlir) {
    ctx.save();

    if (!isFlir) {
      // Documentary Time-of-Day atmospheric tint
      const timeDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;
      if (timeDef.ambientTint && timeDef.ambientTint !== 'rgba(0,0,0,0)') {
        ctx.fillStyle = timeDef.ambientTint;
        ctx.fillRect(0, 0, W, H);
      }

      // Subtle documentary muted olive-slate sensor wash (eliminates flat board-game saturation)
      ctx.fillStyle = 'rgba(18, 26, 22, 0.08)';
      ctx.fillRect(0, 0, W, H);
    } else {
      // Pre-baked 128x128 FLIR sensor grain + scanlines (single tiled fillRect, ~0.05 ms!)
      if (this._flirNoisePattern) {
        const jx = Math.floor(hash2d(Math.floor(timeSec * 14), 3, 11) * 64);
        const jy = Math.floor(hash2d(Math.floor(timeSec * 14), 17, 29) * 64);
        ctx.save();
        ctx.translate(-jx, -jy);
        ctx.fillStyle = this._flirNoisePattern;
        ctx.fillRect(jx, jy, W + 64, H + 64);
        ctx.restore();
      }
    }

    // Cached documentary optical lens vignette (rebuilt only on resize or camera mode switch)
    ctx.fillStyle = this._getVignetteGradient(ctx, W, H, isFlir);
    ctx.fillRect(0, 0, W, H);

    ctx.restore();
  }

  _renderEwInterference(ctx, W, H, timeSec, intensity, lang) {
    ctx.save();
    const bands = Math.floor(3 + intensity * 8);
    for (let i = 0; i < bands; i++) {
      const hVal = hash2d(i, Math.floor(timeSec * 20), 71);
      const y = hVal * H;
      const bh = 1 + hash2d(i, Math.floor(timeSec * 16), 93) * (3 + intensity * 7);
      const alpha = (0.06 + hash2d(i, Math.floor(timeSec * 24), 17) * 0.16) * intensity;
      ctx.fillStyle = i % 3 === 0
        ? `rgba(180, 140, 255, ${alpha.toFixed(3)})`
        : `rgba(225, 235, 245, ${alpha.toFixed(3)})`;
      ctx.fillRect(0, y, W, bh);
    }

    // Lightweight static snow speckles (capped for <0.2ms draw time)
    const snowCount = Math.floor(18 + intensity * 42);
    ctx.fillStyle = `rgba(235, 242, 250, ${(0.22 * intensity).toFixed(3)})`;
    for (let i = 0; i < snowCount; i++) {
      const sx = hash2d(i, Math.floor(timeSec * 24), 3) * W;
      const sy = hash2d(i, Math.floor(timeSec * 24), 11) * H;
      ctx.fillRect(sx, sy, 2, 1.5);
    }

    // Stage 2.19c Node 1.2: NEVER draw ghost red `ПОМЕХИ РЭБ!` banner under compass for Fiber-Optic UAV-2 or ground units!
    const selNowEw = this._lastState?.selectedUnitId != null
      ? (this._lastState.units || []).find((u) => u && u.uid === this._lastState.selectedUnitId)
      : null;
    const allowGhostEwStrobe = Boolean(
      selNowEw &&
      selNowEw.typeId === 'fpv' &&
      !selNowEw.fiberOptic &&
      !selNowEw.ewImmune
    );
    if (allowGhostEwStrobe && intensity > 0.32 && Math.sin(timeSec * 12) > -0.25) {
      const txt = t(lang, 'osd.ew_jam');
      ctx.font = 'bold 11px monospace';
      const tw = ctx.measureText(txt).width + 18;
      const bx = W * 0.5 - tw * 0.5;
      const by = 42;
      ctx.fillStyle = 'rgba(127, 29, 29, 0.78)';
      ctx.fillRect(bx, by, tw, 20);
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.85)';
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, by, tw, 20);
      ctx.fillStyle = '#fecaca';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, W * 0.5, by + 10);
    }
    ctx.restore();
  }

  _isDebugOverlayEnabled() {
    if (this._cachedDebugOverlayEnabled !== undefined) return this._cachedDebugOverlayEnabled;
    let enabled = false;
    try {
      if (typeof window !== 'undefined' && window.location && typeof window.location.search === 'string') {
        enabled = new URLSearchParams(window.location.search).get('debug') === '1';
      }
    } catch {
      enabled = false;
    }
    this._cachedDebugOverlayEnabled = enabled;
    return enabled;
  }

  _renderUavOsd(ctx, state, W, H, timeSec, isFlir, ewIntensity, isHd = false) {
    const lang = state.lang || 'ru';
    const timeDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;
    const weatherDef = WEATHER[state.weather] || WEATHER.clear;
    const osdColor = isFlir ? 'rgba(232, 242, 250, 0.78)' : 'rgba(210, 232, 220, 0.74)';
    const dimColor = isFlir ? 'rgba(210, 224, 235, 0.28)' : 'rgba(148, 185, 165, 0.22)';

    ctx.save();

    // 1. Subtle center optical gimbal crosshair brackets (non-intrusive)
    const cx = W * 0.5;
    const cy = H * 0.5;
    ctx.strokeStyle = dimColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    // Center micro-ticks
    ctx.moveTo(cx - 18, cy); ctx.lineTo(cx - 7, cy);
    ctx.moveTo(cx + 7, cy); ctx.lineTo(cx + 18, cy);
    ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy - 5);
    ctx.moveTo(cx, cy + 5); ctx.lineTo(cx, cy + 14);
    // Corner sensor frame brackets
    const m = 18;
    const bLen = 14;
    ctx.moveTo(m, m + bLen); ctx.lineTo(m, m); ctx.lineTo(m + bLen, m);
    ctx.moveTo(W - m - bLen, m); ctx.lineTo(W - m, m); ctx.lineTo(W - m, m + bLen);
    ctx.moveTo(m, H - 42 - bLen); ctx.lineTo(m, H - 42); ctx.lineTo(m + bLen, H - 42);
    ctx.moveTo(W - m - bLen, H - 42); ctx.lineTo(W - m, H - 42); ctx.lineTo(W - m, H - 42 - bLen);
    ctx.stroke();

    // 2. Top-right (clear of #tile-telemetry on top-left) UAV Telemetry OSD bar
    const secs = Math.floor(timeSec) % 3600;
    const mm = String(Math.floor(secs / 60)).padStart(2, '0');
    const ss = String(secs % 60).padStart(2, '0');
    const liveCamZoom = this._is3dActive && this.renderer3d?.camera
      ? this.renderer3d.camera.getZoomFactor(false)
      : (this.zoom || 1.0);
    const gridRef = state.hoverTile
      ? `X:${String(state.hoverTile.x).padStart(2, '0')} Y:${String(state.hoverTile.y).padStart(2, '0')} • CAM ${liveCamZoom.toFixed(2)}X`
      : `CAM ${liveCamZoom.toFixed(2)}X`;
    const batPct = Math.max(42, 98 - (state.turn - 1) * 2);
    const sigBars = Math.max(1, Math.round((1 - ewIntensity * 0.85) * 4));
    const sigStr = 'I'.repeat(sigBars) + '.'.repeat(4 - sigBars);
    const modeLabel = this._is3dActive ? (state.lang === 'en' ? '3D THEATER' : '3D ТВД') : isHd ? '2.5D HD' : 'SCHEMATIC';
    const camSub = this._lastCameraMode === 'flir_green' ? 'NVG GREEN' : isFlir ? 'FLIR WHOT' : 'EO OPTIC';
    const camTag = `${modeLabel} • ${camSub}`;
    const perfAvg = typeof window !== 'undefined' && window.__gzPerf?.avgMs != null
      ? `${window.__gzPerf.avgMs.toFixed(1)}ms`
      : '0.0ms';

    const isNarrowViewport = W < 1060;
    ctx.font = isNarrowViewport
      ? 'bold 9.5px "JetBrains Mono", Consolas, monospace'
      : 'bold 10.5px "JetBrains Mono", Consolas, monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';

    const rx = W - 18;
    let ry = 10;
    const line1 = isNarrowViewport
      ? `${liveCamZoom.toFixed(2)}X | ${t(lang, 'osd.bat')} ${batPct}% | ${t(lang, 'osd.sig')} [${sigStr}] | 00:${mm}:${ss}`
      : `${camTag}  |  ${perfAvg}  |  ${gridRef}  |  ${t(lang, 'osd.bat')} ${batPct}%  |  ${t(lang, 'osd.sig')} [${sigStr}]  |  00:${mm}:${ss}`;

    // Subtle dark pill behind OSD text for crystal legibility
    const textW = ctx.measureText(line1).width + (isNarrowViewport ? 42 : 52);
    const pillH = isNarrowViewport ? 18 : 19;
    const pillX = rx - textW;

    // Guarantee ZERO bounding-box overlap with #victory-progress-pill AND #map-corner-cam across 720p/900p/1080p!
    if (typeof document !== 'undefined' && this.canvas) {
      const cvRect = this.canvas.getBoundingClientRect();
      if (cvRect.width > 0) {
        const vpEl = document.getElementById('victory-progress-pill');
        if (vpEl && !vpEl.classList.contains('hidden')) {
          const vpRect = vpEl.getBoundingClientRect();
          if (vpRect.width > 0 && vpRect.height > 0) {
            const vpRelRight = vpRect.right - cvRect.left;
            const vpRelBottom = vpRect.bottom - cvRect.top;
            if (pillX < vpRelRight + 10) {
              ry = Math.max(ry, Math.ceil(vpRelBottom) + 8);
            }
          }
        }
        const camEl = document.getElementById('map-corner-cam');
        if (camEl && !camEl.classList.contains('hidden')) {
          const camRect = camEl.getBoundingClientRect();
          if (camRect.width > 0 && camRect.height > 0) {
            const camRelLeft = camRect.left - cvRect.left;
            const camRelBottom = camRect.bottom - cvRect.top;
            if (pillX + textW + 8 > camRelLeft - 8 && ry < camRelBottom + 6) {
              ry = Math.max(ry, Math.ceil(camRelBottom) + 8);
            }
          }
        }
      }
    }

    const pillY = ry - 3;
    const pillW = textW + 8;
    ctx.fillStyle = 'rgba(6, 10, 14, 0.62)';
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 3);
    ctx.fill();

    // Publish exact viewport rect for Playwright HUD overlap telemetry
    if (this.canvas) {
      const cvR = this.canvas.getBoundingClientRect();
      this._lastUavTelemetryRect = {
        left: Math.round(cvR.left + pillX),
        top: Math.round(cvR.top + pillY),
        right: Math.round(cvR.left + pillX + pillW),
        bottom: Math.round(cvR.top + pillY + pillH)
      };
      if (this._lastTelemetrySnapshot) {
        this._lastTelemetrySnapshot.uavTelemetryRect = { ...this._lastUavTelemetryRect };
      }
    }

    // Blinking REC dot
    const recDotX = pillX + 9;
    if (Math.sin(timeSec * 4) > -0.2) {
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(recDotX, ry + 5.5, 3.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fca5a5';
    ctx.textAlign = 'left';
    ctx.fillText(t(lang, 'osd.rec'), recDotX + 6, ry + 0.5);

    ctx.fillStyle = osdColor;
    ctx.textAlign = 'right';
    ctx.fillText(line1, rx, ry + 0.5);

    // 3. Bottom-left time-of-day stamp (RC3.8: strictly time of day only — e.g. День / Day, zero weather/commander clutter)
    const line2 = t(lang, timeDef.nameKey);
    this._lastBottomLeftStamp = line2;
    ctx.textAlign = 'left';
    const w2 = ctx.measureText(line2).width + 14;
    const bx = 18;
    let by = H - 62;
    if (typeof document !== 'undefined' && this.canvas) {
      const cbarEl = document.getElementById('center-ability-bar');
      if (cbarEl && !cbarEl.classList.contains('hidden')) {
        const cvRect = this.canvas.getBoundingClientRect();
        const cbRect = cbarEl.getBoundingClientRect();
        if (cbRect.width > 0 && cbRect.height > 0 && cvRect.width > 0) {
          const cbRelLeft = cbRect.left - cvRect.left;
          const cbRelTop = cbRect.top - cvRect.top;
          if (bx - 6 + w2 > cbRelLeft - 6) {
            by = Math.min(by, Math.floor(cbRelTop) - 22);
          }
        }
      }
    }
    ctx.fillStyle = 'rgba(6, 10, 14, 0.58)';
    roundRectPath(ctx, bx - 6, by - 4, w2, 18, 3);
    ctx.fill();
    ctx.fillStyle = osdColor;
    ctx.fillText(line2, bx, by);

    // 4. Vertical White-Hot calibration strip on right edge when FLIR is active
    if (isFlir) {
      const barX = W - 18;
      const barY = H * 0.5 - 55;
      const barH = 110;
      const grad = ctx.createLinearGradient(0, barY, 0, barY + barH);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.5, '#7a8490');
      grad.addColorStop(1, '#10141a');
      ctx.fillStyle = grad;
      ctx.fillRect(barX, barY, 6, barH);
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(barX, barY, 6, barH);
      ctx.font = 'bold 8px monospace';
      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.fillText('H', barX + 3, barY - 10);
      ctx.fillText('C', barX + 3, barY + barH + 3);
    }

    ctx.restore();
  }

  /**
   * Spawn a procedural pulsing ground ring ping + canvas overlay label (e.g. Mobile Reserve flank arrival).
   */
  spawnReservePing(x, y, durationMs = 3600, label = '') {
    if (!this._reservePings) this._reservePings = [];
    this._reservePings.push({
      x,
      y,
      label: String(label || ''),
      elapsed: 0,
      duration: Math.max(1200, durationMs || 3600)
    });
  }

  /**
   * Hit-test clickable off-screen red enemy edge markers rendered at viewport edges.
   */
  hitTestEdgeEnemyMarker(sx, sy) {
    if (!Array.isArray(this._edgeEnemyMarkers) || this._edgeEnemyMarkers.length === 0) return null;
    for (let i = 0; i < this._edgeEnemyMarkers.length; i++) {
      const m = this._edgeEnemyMarkers[i];
      if (sx >= m.x - 4 && sx <= m.x + m.w + 4 && sy >= m.y - 4 && sy <= m.y + m.h + 4) {
        return m;
      }
    }
    return null;
  }

  /**
   * Display a prominent screen-space command alert banner (e.g. incoming hostile HQ strike, reserve flank arrival, or AD intercept).
   * @param {string} text
   * @param {'danger'|'warn'|'intercept'} [severity='danger']
   * @param {number} [durationMs=2600]
   * @param {{ preserveCoords?: boolean, maxDurationMs?: number }} [opts]
   */
  showTacticalAlert(text, severity = 'danger', durationMs = 2600, opts = {}) {
    if (!text) return;
    // Strip raw grid coordinates unless explicitly preserved (e.g. Mobile Reserve flank `[x,y]`)
    const clean = opts?.preserveCoords
      ? String(text).trim()
      : String(text)
          .replace(/\s*(?:по\s+квадрату|at|over)\s*[\(\[]\s*\d+\s*,\s*\d+\s*[\)\]]/gi, '')
          .replace(/\s*[\(\[]\s*\d+\s*,\s*\d+\s*[\)\]]/g, '')
          .trim();
    if (!clean) return;
    // Stage 2.21 Node 1.3: Block noisy EW radius & "unit in building" spam toasts in renderer fallback alert too
    if (/выполнил\s+задачу|already\s+(?:acted|completed|finished|spent)|нет\s+од|no\s+ap\s+left|включена\s+рэб|купол\s+рэб|ew\s+(?:dome|active|enabled|on)|радиус\s+[34]\s*кл|нажмите\s+на\s+юнита\s+в\s+здании|click\s+(?:the\s+)?unit\s+in\s+(?:the\s+)?building|unit\s+in\s+building/i.test(clean)) {
      return;
    }
    // Strict deduplication: never stack or spam identical red banners
    if (this._tacticalAlert && this._tacticalAlert.text === clean && this._tacticalAlert.elapsed < 1400) {
      this._tacticalAlert.elapsed = Math.min(this._tacticalAlert.elapsed, 300);
      return;
    }
    // Dismiss competing DOM banners so Canvas tactical alert at y=46 NEVER stacks on top of DOM toasts!
    if (typeof document !== 'undefined') {
      document.getElementById('click-feedback-toast')?.classList.add('hidden');
      document.getElementById('praise-toast')?.classList.add('hidden');
      document.getElementById('hq-radio-dispatch')?.classList.add('hidden');
      document.getElementById('radio-comms-banner')?.classList.add('hidden');
    }
    this._tacticalAlert = {
      text: clean,
      severity,
      elapsed: 0,
      duration: Math.min(durationMs, opts?.maxDurationMs || 2800)
    };
  }

  clearTacticalAlert() {
    this._tacticalAlert = null;
  }

  /**
   * Stage 2.16c Node 2.3: Purge any lingering golden satellite recon_wave animations & 3D reveal wave
   * so pressing КОНЕЦ ХОДА never flashes a residual yellow РАССВЕТ circle.
   */
  clearReconWaveAnimations() {
    if (Array.isArray(this.animations) && this.animations.length > 0) {
      this.animations = this.animations.filter((a) => !a || a.kind !== 'recon_wave');
    }
    this.renderer3d?.clearSatelliteRevealWave?.();
  }

  _renderTacticalAlert(ctx, W, H, dtMs, timeSec) {
    const al = this._tacticalAlert;
    if (!al) return;
    al.elapsed += dtMs;
    if (al.elapsed >= al.duration) {
      this._tacticalAlert = null;
      return;
    }

    const fadeOut = al.elapsed > al.duration - 450 ? Math.max(0, (al.duration - al.elapsed) / 450) : 1;
    const pulse = 0.72 + 0.28 * Math.sin(timeSec * 14);
    const isIntercept = al.severity === 'intercept';
    const isWarn = al.severity === 'warn';
    const bg = isIntercept
      ? 'rgba(8, 47, 73, 0.94)'
      : isWarn
        ? 'rgba(69, 26, 3, 0.94)'
        : 'rgba(69, 10, 10, 0.95)';
    const border = isIntercept ? '#38bdf8' : isWarn ? '#f59e0b' : '#ef4444';
    const fg = isIntercept ? '#e0f2fe' : isWarn ? '#fef08a' : '#fecaca';

    ctx.save();
    ctx.globalAlpha = fadeOut;
    ctx.font = 'bold 12px system-ui, -apple-system, sans-serif';
    const tw = ctx.measureText(al.text).width;
    const pw = Math.min(W - 36, Math.max(160, tw + 28));
    const ph = 26;
    const px = Math.max(12, Math.min(W - pw - 12, (W - pw) * 0.5));
    // Compact single safe-zone row right under top bar — does not cover enemy badges on battlefield
    const py = 46;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.50)';
    roundRectPath(ctx, px + 1, py + 2, pw, ph, 5);
    ctx.fill();

    roundRectPath(ctx, px, py, pw, ph, 5);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5 * pulse + 0.4;
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(al.text, px + pw * 0.5, py + ph * 0.5 + 0.5, pw - 16);
    ctx.restore();
  }

  _updateAndRenderPip(dtMs, timeSec) {
    const pip = this._pipState;
    if (!pip) return;
    const pipDur = Number(pip.duration || pip.durationMs) || 1120;
    pip.elapsed += dtMs;
    if (pip.elapsed >= pipDur) {
      if (typeof pip.onFinish === 'function') {
        const cb = pip.onFinish;
        pip.onFinish = null;
        try { cb(); } catch {}
      }
      this.hidePipCam();
      return;
    }
    if (!this.pipCtx || !this.pipCanvas) return;

    const ctx = this.pipCtx;
    const W = this.pipCanvas.width || 280;
    const H = this.pipCanvas.height || 168;
    const p = clamp(pip.elapsed / pipDur, 0, 1);

    ctx.save();
    ctx.clearRect(0, 0, W, H);

    if (pip.mode === 'assault') {
      this._renderPipAssaultCam(ctx, W, H, p, timeSec, pip);
    } else if (pip.mode === 'bomber_flir') {
      this._renderPipBomberFlir(ctx, W, H, p, timeSec, pip);
    } else if (pip.mode === 'mortar_salvo') {
      this._renderPipMortarSalvo(ctx, W, H, p, timeSec, pip);
    } else {
      this._renderPipFpvFeed(ctx, W, H, p, timeSec, pip);
    }

    ctx.restore();
  }

  _drawPipTargetSilhouette(ctx, targetType, cx, cy, scale, fill, stroke) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(scale, scale);
    ctx.fillStyle = fill;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1.2;

    const isArmor = ['tnk', 'apc', 'tec', 'ew', 'mrl', 'supply_truck', 'rer_station'].includes(targetType);
    const isAir = ['hel', 'sbm'].includes(targetType);
    const isFort = targetType === 'for' || targetType === 'hq_bunker';

    if (isArmor) {
      // Hull + turret silhouette
      ctx.fillRect(-20, -4, 40, 13);
      ctx.strokeRect(-20, -4, 40, 13);
      ctx.fillRect(-10, -12, 20, 8);
      ctx.strokeRect(-10, -12, 20, 8);
      if (targetType === 'tnk' || targetType === 'mrl') {
        ctx.beginPath();
        ctx.moveTo(8, -9);
        ctx.lineTo(26, -13);
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
    } else if (isAir) {
      ctx.beginPath();
      ctx.ellipse(0, 0, 18, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-24, -8); ctx.lineTo(24, -8);
      ctx.moveTo(0, -8); ctx.lineTo(0, -2);
      ctx.stroke();
    } else if (isFort) {
      ctx.beginPath();
      ctx.moveTo(-22, 10); ctx.lineTo(-16, -8); ctx.lineTo(16, -8); ctx.lineTo(22, 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#05080c';
      ctx.fillRect(-8, -3, 16, 4);
    } else {
      // Infantry / squad silhouette (3 figures)
      for (const ox of [-10, 0, 10]) {
        ctx.beginPath();
        ctx.arc(ox, -8, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillRect(ox - 2.6, -4.5, 5.2, 12);
      }
    }
    ctx.restore();
  }

  _drawPipStaticNoise(ctx, W, H, amount, timeSec) {
    if (amount <= 0.01) return;
    const count = Math.floor(amount * 680);
    for (let i = 0; i < count; i++) {
      const rx = hash2d(i, Math.floor(timeSec * 60), 19) * W;
      const ry = hash2d(i, Math.floor(timeSec * 60), 37) * H;
      const v = Math.floor(130 + hash2d(i, Math.floor(timeSec * 45), 53) * 125);
      ctx.fillStyle = `rgba(${v},${v},${v},${clamp(amount * 0.85, 0.1, 0.92).toFixed(2)})`;
      ctx.fillRect(rx, ry, 2 + (i % 3), 1.5);
    }
    // Horizontal analog tearing bars
    const bars = Math.floor(amount * 9);
    for (let b = 0; b < bars; b++) {
      const by = hash2d(b, Math.floor(timeSec * 30), 83) * H;
      const bh = 2 + hash2d(b, Math.floor(timeSec * 25), 97) * 7;
      ctx.fillStyle = `rgba(215, 225, 235, ${(amount * 0.42).toFixed(2)})`;
      ctx.fillRect(0, by, W, bh);
    }
  }

  _renderPipFpvFeed(ctx, W, H, p, timeSec, pip) {
    const isFiber = pip.mode === 'fpv_fiber';
    const diveP = clamp(p / 0.84, 0, 1);
    const impactPhase = p >= 0.84;
    const bankRad = Math.sin(timeSec * 4.2 + pip.seed) * 0.16 * (1 - diveP * 0.45);

    // 1. Live 3D WebGL perspective dive ("drone eyes") with automatic 2D wireframe fallback
    const rendered3d = webglStrikeEngine.renderFpvDive(ctx, W, H, pip, diveP, timeSec);
    if (!rendered3d) {
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate(bankRad);
      ctx.translate(-W * 0.5, -H * 0.5);

      const horizonY = H * (0.24 + diveP * 0.28);
      const skyGrad = ctx.createLinearGradient(0, -40, 0, horizonY);
      skyGrad.addColorStop(0, isFiber ? '#172838' : '#1b2024');
      skyGrad.addColorStop(1, isFiber ? '#334d63' : '#3a4046');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(-50, -50, W + 100, horizonY + 55);

      const gndGrad = ctx.createLinearGradient(0, horizonY, 0, H + 50);
      gndGrad.addColorStop(0, isFiber ? '#2c3d2a' : '#2d332c');
      gndGrad.addColorStop(1, isFiber ? '#141f14' : '#151915');
      ctx.fillStyle = gndGrad;
      ctx.fillRect(-50, horizonY, W + 100, H - horizonY + 60);

      ctx.strokeStyle = isFiber ? 'rgba(130, 195, 160, 0.25)' : 'rgba(165, 175, 160, 0.22)';
      ctx.lineWidth = 1;
      const vx = W * 0.5 + Math.sin(timeSec * 5 + pip.seed) * (1 - diveP) * 14;
      for (let i = -6; i <= 6; i++) {
        ctx.beginPath();
        ctx.moveTo(vx, horizonY);
        ctx.lineTo(vx + i * 52, H + 40);
        ctx.stroke();
      }
      for (let r = 1; r <= 7; r++) {
        const z = ((r / 7 + diveP * 2.8) % 1);
        const ry = horizonY + z * z * (H - horizonY + 30);
        ctx.beginPath();
        ctx.moveTo(-40, ry);
        ctx.lineTo(W + 40, ry);
        ctx.stroke();
      }

      const scale = 0.45 + diveP * diveP * 2.55;
      const wobbleX = (isFiber ? 2 : 5.5) * Math.sin(timeSec * 14 + pip.seed) * (1 - diveP * 0.65);
      const wobbleY = (isFiber ? 1.5 : 4.5) * Math.cos(timeSec * 11 + pip.seed) * (1 - diveP * 0.65);
      const tx = W * 0.5 + wobbleX;
      const ty = H * 0.52 + wobbleY;
      this._drawPipTargetSilhouette(
        ctx,
        pip.targetType,
        tx,
        ty,
        scale,
        isFiber ? '#202b24' : '#1f2326',
        isFiber ? '#7dd3fc' : '#cbd5e1'
      );
      ctx.restore();
    }

    // 2. Drone nose foreground in lens corners: spinning front propellers + strapped warhead & whiskers
    ctx.save();
    // Front carbon arms & spinning prop blur ellipses in top-left and top-right corners
    ctx.strokeStyle = '#0f141a';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-6, 38); ctx.lineTo(28, 18);
    ctx.moveTo(W + 6, 38); ctx.lineTo(W - 28, 18);
    ctx.stroke();

    const propAlpha = 0.28 + 0.14 * Math.sin(timeSec * 58);
    ctx.fillStyle = `rgba(15, 23, 32, ${propAlpha.toFixed(2)})`;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(26, 16, 26, 6, -0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(W - 26, 16, 26, 6, 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Strapped RPG warhead nose + twin copper contact whiskers at bottom center
    ctx.fillStyle = '#2f3b26';
    ctx.strokeStyle = '#111610';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 24, H + 4);
    ctx.lineTo(W * 0.5 - 12, H - 18);
    ctx.lineTo(W * 0.5 + 12, H - 18);
    ctx.lineTo(W * 0.5 + 24, H + 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Zip-tie strap
    ctx.strokeStyle = '#0b0e12';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 14, H - 10);
    ctx.lineTo(W * 0.5 + 14, H - 10);
    ctx.stroke();
    // Copper impact whiskers (characteristic FPV trigger wires)
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 4, H - 18);
    ctx.quadraticCurveTo(W * 0.5 - 12, H - 30, W * 0.5 - 3, H - 33);
    ctx.moveTo(W * 0.5 + 4, H - 18);
    ctx.quadraticCurveTo(W * 0.5 + 12, H - 30, W * 0.5 + 3, H - 33);
    ctx.stroke();
    ctx.restore();

    // 3. FPV Crosshair & Betaflight OSD + Impact Countdown
    ctx.strokeStyle = isFiber ? 'rgba(56, 189, 248, 0.88)' : 'rgba(226, 232, 240, 0.85)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(W * 0.5 - 14, H * 0.5); ctx.lineTo(W * 0.5 - 5, H * 0.5);
    ctx.moveTo(W * 0.5 + 5, H * 0.5); ctx.lineTo(W * 0.5 + 14, H * 0.5);
    ctx.moveTo(W * 0.5, H * 0.5 - 11); ctx.lineTo(W * 0.5, H * 0.5 - 4);
    ctx.moveTo(W * 0.5, H * 0.5 + 4); ctx.lineTo(W * 0.5, H * 0.5 + 11);
    ctx.stroke();

    const alt = Math.max(1, Math.round(48 * (1 - diveP)));
    const spd = Math.round(68 + diveP * 64);
    const remSec = Math.max(0.0, ((0.84 - p) * pip.duration) / 1000).toFixed(1);
    ctx.font = 'bold 9.5px monospace';
    ctx.fillStyle = isFiber ? '#7dd3fc' : '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText(`ALT ${alt}m`, 8, 16);
    ctx.fillText(`SPD ${spd}km/h`, 8, 28);
    ctx.fillText(isFiber ? 'FIBER: 100%' : `RSSI ${pip.inEwZone ? -94 : -68}dB`, 8, H - 10);
    ctx.textAlign = 'right';
    ctx.fillText('15.2V', W - 8, 16);
    ctx.fillText(isFiber ? 'OPTICAL' : '5.8GHz', W - 8, H - 10);

    // Center-top impact countdown pill ("0.2s TO IMPACT")
    if (!impactPhase) {
      const cdTxt = t(pip.lang, 'pip.impact_countdown', { sec: remSec });
      ctx.font = 'bold 10px monospace';
      const cdW = ctx.measureText(cdTxt).width + 14;
      ctx.fillStyle = 'rgba(10, 14, 18, 0.72)';
      roundRectPath(ctx, W * 0.5 - cdW * 0.5, 6, cdW, 16, 3);
      ctx.fill();
      ctx.fillStyle = parseFloat(remSec) <= 0.4 ? '#ff5252' : '#fde047';
      ctx.textAlign = 'center';
      ctx.fillText(cdTxt, W * 0.5, 17);
    }

    // 4. Stage 2.21 Node 1.2: ZERO grey TV-static snow overlay in FPV PiP!
    // 5. Terminal phase (last ~320ms after impact): clean dark-tactical freeze frame with crisp ЦЕЛЬ ПОРАЖЕНА badge (0 static snow!)
    if (impactPhase) {
      ctx.fillStyle = 'rgba(8, 12, 18, 0.72)';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(10, 15, 22, 0.92)';
      ctx.fillRect(W * 0.5 - 82, H * 0.5 - 15, 164, 30);
      ctx.strokeStyle = pip.jammed ? '#ef4444' : '#38bdf8';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(W * 0.5 - 82, H * 0.5 - 15, 164, 30);
      ctx.font = 'bold 11px monospace';
      ctx.fillStyle = pip.jammed ? '#fca5a5' : '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const terminalLbl = pip.jammed
        ? t(pip.lang, 'pip.ew_static')
        : (pip.lang === 'en' ? 'TARGET HIT' : 'ЦЕЛЬ ПОРАЖЕНА');
      ctx.fillText(terminalLbl, W * 0.5, H * 0.5);
    }
  }

  _renderPipBomberFlir(ctx, W, H, p, timeSec, pip) {
    // Top-down White-Hot FLIR 3D WebGL drop view (with automatic 2D fallback)
    const rendered3d = webglStrikeEngine.renderFpvDive(ctx, W, H, pip, clamp(p * 0.85, 0, 1), timeSec);
    const cx = W * 0.5 + Math.sin(timeSec * 3) * 3;
    const cy = H * 0.52 + Math.cos(timeSec * 2.5) * 2;
    if (!rendered3d) {
      ctx.fillStyle = '#14171c';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#1e232a';
      for (let i = 0; i < 14; i++) {
        const gx = hash2d(i, pip.seed, 1) * W;
        const gy = hash2d(i, pip.seed, 2) * H;
        ctx.fillRect(gx, gy, 28, 14);
      }
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 42);
      g.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      g.addColorStop(0.5, 'rgba(220, 230, 240, 0.45)');
      g.addColorStop(1, 'rgba(200, 210, 220, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, 42, 0, Math.PI * 2);
      ctx.fill();
      this._drawPipTargetSilhouette(ctx, pip.targetType, cx, cy, 1.35, '#ffffff', '#e2e8f0');
    }

    // Falling bomb reticle shrinking to center
    if (p < 0.78) {
      const r = 34 * (1 - p / 0.78) + 4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      // White-hot thermal blast bloom
      const bp = (p - 0.78) / 0.22;
      const br = 12 + bp * 75;
      const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, br);
      bg.addColorStop(0, 'rgba(255,255,255,1)');
      bg.addColorStop(0.6, `rgba(240,245,255,${(1 - bp * 0.4).toFixed(2)})`);
      bg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(cx, cy, br, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.font = 'bold 9.5px monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText('FLIR WHOT  ALT 110m', 8, 16);
  }

  _renderPipMortarSalvo(ctx, W, H, p, timeSec, pip) {
    // Stage 2.21 Node 2.1: Instant frame-0 82mm Mortar Salvo PiP (0ms dead wait, dynamic 820ms ballistic drop to impact, 0 TV snow!)
    const cx = W * 0.5;
    const cy = H * 0.56;
    const impactFrac = 0.73; // ~820ms of 1120ms total
    ctx.fillStyle = '#0c1118';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let gx = 24; gx < W; gx += 32) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H); ctx.stroke();
    }
    for (let gy = 20; gy < H; gy += 28) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke();
    }
    this._drawPipTargetSilhouette(ctx, pip.targetType, cx, cy, 1.15, '#334155', '#94a3b8');
    if (p < impactFrac) {
      const u = clamp(p / impactFrac, 0, 1);
      const r = 36 * (1 - u) + 5;
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.78)';
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      // Visible falling 82mm mortar bomb descending steeply into target center
      const mx = cx + (1 - u) * 28;
      const my = -8 + u * (cy + 8);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(mx + 6, my - 16); ctx.lineTo(mx, my); ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath(); ctx.arc(mx, my, 3, 0, Math.PI * 2); ctx.fill();
    } else {
      const bp = clamp((p - impactFrac) / (1 - impactFrac), 0, 1);
      // Gritty dark-tactical ash & concrete dust bloom (0 orange blob, 0 grey static snow!)
      const bg = ctx.createRadialGradient(cx, cy, 3, cx, cy, 18 + bp * 54);
      bg.addColorStop(0, `rgba(180, 194, 210, ${(0.55 * (1 - bp * 0.5)).toFixed(2)})`);
      bg.addColorStop(0.55, `rgba(72, 82, 96, ${(0.62 * (1 - bp * 0.35)).toFixed(2)})`);
      bg.addColorStop(1, 'rgba(18, 24, 32, 0)');
      ctx.fillStyle = bg;
      ctx.beginPath(); ctx.arc(cx, cy, 18 + bp * 54, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(10, 15, 22, 0.88)';
      ctx.fillRect(W * 0.5 - 72, H * 0.5 - 13, 144, 26);
      ctx.strokeStyle = '#94a3b8';
      ctx.strokeRect(W * 0.5 - 72, H * 0.5 - 13, 144, 26);
      ctx.font = 'bold 10.5px monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pip.lang === 'en' ? '82MM IMPACT' : '82-ММ РАЗРЫВ', W * 0.5, H * 0.5);
    }
    ctx.font = 'bold 9.5px monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(pip.lang === 'en' ? 'MORTAR SALVO · 82MM' : 'ЗАЛП МН · 82-ММ', 8, 16);
  }

  _renderPipAssaultCam(ctx, W, H, p, timeSec, pip) {
    // Wide-angle helmet/chest action-cam with handheld shake & muzzle flashes
    const shakeX = Math.sin(timeSec * 36 + pip.seed) * 3.5;
    const shakeY = Math.cos(timeSec * 29 + pip.seed) * 2.8;

    ctx.save();
    ctx.translate(shakeX, shakeY);

    // Overcast combat sky + ruined silhouette skyline
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.55);
    sky.addColorStop(0, '#1e2730');
    sky.addColorStop(1, '#3b444c');
    ctx.fillStyle = sky;
    ctx.fillRect(-10, -10, W + 20, H * 0.58);

    ctx.fillStyle = '#1b2024';
    ctx.fillRect(-10, H * 0.48, W + 20, H * 0.6);
    // Ruined walls / parapet shapes
    ctx.fillStyle = '#262b30';
    ctx.fillRect(10, H * 0.34, 48, 42);
    ctx.fillRect(W - 68, H * 0.31, 60, 48);

    // Enemy target silhouette ahead in sector
    this._drawPipTargetSilhouette(ctx, pip.targetType, W * 0.5, H * 0.52, 1.0 + p * 0.28, '#14171a', '#94a3b8');

    // Burst fire tracers & bright muzzle flash
    const burst = Math.sin(timeSec * 32) > 0.25 && p < 0.85;
    if (burst) {
      // Muzzle flash star at bottom-right rifle barrel
      const mx = W - 54;
      const my = H - 30;
      const mg = ctx.createRadialGradient(mx, my, 2, mx, my, 36);
      mg.addColorStop(0, 'rgba(255, 250, 210, 0.95)');
      mg.addColorStop(0.5, 'rgba(251, 146, 60, 0.65)');
      mg.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(mx, my, 36, 0, Math.PI * 2);
      ctx.fill();

      // Tracer streaks toward target
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.9)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(W * 0.5 + (hash2d(1, Math.floor(timeSec * 30), 7) - 0.5) * 28, H * 0.52 + (hash2d(2, Math.floor(timeSec * 30), 9) - 0.5) * 14);
      ctx.stroke();

      // Warm screen flash wash
      ctx.fillStyle = 'rgba(251, 191, 36, 0.09)';
      ctx.fillRect(-10, -10, W + 20, H + 20);
    }

    // Weapon barrel silhouette in foreground right
    ctx.fillStyle = '#0b0e12';
    ctx.beginPath();
    ctx.moveTo(W + 10, H + 10);
    ctx.lineTo(W - 58, H - 32);
    ctx.lineTo(W - 44, H - 38);
    ctx.lineTo(W + 10, H - 8);
    ctx.closePath();
    ctx.fill();

    ctx.restore();

    // Wide-angle GoPro lens vignette & timestamp
    const v = ctx.createRadialGradient(W * 0.5, H * 0.5, H * 0.25, W * 0.5, H * 0.5, W * 0.65);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.58)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, H);

    ctx.font = 'bold 9px monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText('CAM-02 WIDE 1080P60', 8, 15);
  }

  getStage3Weather() {
    return this.renderer3d?.getStage3Weather?.() || 'snow';
  }

  setStage3Weather(preset = 'snow') {
    return this.renderer3d?.setStage3Weather?.(preset) || 'snow';
  }

  cycleStage3Weather() {
    return this.renderer3d?.cycleStage3Weather?.() || 'snow';
  }

  getStage3Telemetry() {
    return this.renderer3d?.getStage3Telemetry?.() || null;
  }

  /**
   * Stage 2.50 (?v=250a): Zero-allocation analytical 3D Ray-vs-Building AABB LOS check for HQ world label in SquadCam.
   * Respects each building's live rendered height (`b.currentHeight`, honoring active Building Cutaway).
   */
  _isHqRayOccludedByBuilding(r3, ex, ey, ez, tx, ty, tz, hqGx, hqGy) {
    const bldgs = r3?._buildings;
    if (!Array.isArray(bldgs) || bldgs.length === 0) return false;
    const rdx = tx - ex;
    const rdy = ty - ey;
    const rdz = tz - ez;
    if (rdx * rdx + rdy * rdy + rdz * rdz < 0.09) return false;
    const minRx = (ex < tx ? ex : tx) - 1.15;
    const maxRx = (ex > tx ? ex : tx) + 1.15;
    const minRz = (ez < tz ? ez : tz) - 1.15;
    const maxRz = (ez > tz ? ez : tz) + 1.15;

    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      if (!b || b.isOutskirts) continue;
      if (b.gx === hqGx && b.gy === hqGy) continue;
      const curH = Number.isFinite(b.currentHeight) ? b.currentHeight : (b.fullHeight || 0);
      if (curH < 0.35) continue;
      const fs = b.facadeSpec;
      const cx = (Number.isFinite(b.wx) ? b.wx : (b.gx + 0.5) * 2.0) + (fs?.cxOff || 0);
      const cz = (Number.isFinite(b.wz) ? b.wz : (b.gy + 0.5) * 2.0) + (fs?.czOff || 0);
      if (cx < minRx || cx > maxRx || cz < minRz || cz > maxRz) continue;

      const hx = Math.max(0.90, (fs?.w || 1.80) * 0.5);
      const hz = Math.max(0.90, (fs?.d || 1.80) * 0.5);
      const yMin = (b.wy || 0);
      const yMax = yMin + curH;

      let tMin = 0.01;
      let tMax = 0.98;
      if (Math.abs(rdx) < 1e-6) {
        if (ex < cx - hx || ex > cx + hx) continue;
      } else {
        const invX = 1.0 / rdx;
        let t1 = (cx - hx - ex) * invX;
        let t2 = (cx + hx - ex) * invX;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }
      if (Math.abs(rdz) < 1e-6) {
        if (ez < cz - hz || ez > cz + hz) continue;
      } else {
        const invZ = 1.0 / rdz;
        let t1 = (cz - hz - ez) * invZ;
        let t2 = (cz + hz - ez) * invZ;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }
      if (Math.abs(rdy) < 1e-6) {
        if (ey < yMin || ey > yMax) continue;
      } else {
        const invY = 1.0 / rdy;
        let t1 = (yMin - ey) * invY;
        let t2 = (yMax - ey) * invY;
        if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
        if (t1 > tMin) tMin = t1;
        if (t2 < tMax) tMax = t2;
        if (tMin > tMax) continue;
      }
      return true;
    }
    return false;
  }

  _syncHqWorldDomLabel(visible, x = 0, y = 0, text = '', alpha = 1.0, distM = 0, occluded = false, inSquadCam = false, hpRatio = 1.0, tentTopScreenY = 0) {
    if (!this._hqWorldLabelState) {
      this._hqWorldLabelState = { visible: false, alpha: 0, distM: 0, occluded: false, inSquadCam: false, text: '', x: 0, y: 0, hpRatio: 1, hpTier: 'high', tentTopScreenY: 0 };
    }
    const stObj = this._hqWorldLabelState;
    const effVis = Boolean(visible && alpha > 0.005);
    const effAlpha = effVis ? Math.round(Math.max(0, Math.min(1, alpha)) * 100) * 0.01 : 0;
    const clampedRatio = Math.max(0, Math.min(1, Number.isFinite(hpRatio) ? hpRatio : 1));
    const hpTier = clampedRatio > 0.50 ? 'high' : (clampedRatio > 0.25 ? 'mid' : 'low');
    // Deadband hysteresis (0.62px) prevents +/-1px boundary flicker when resting near a half-pixel screen coordinate
    const prevRx = this._hqDomLastX;
    const prevRy = this._hqDomLastY;
    const rx = (prevRx !== undefined && Math.abs(x - prevRx) < 0.62) ? prevRx : Math.round(x);
    const ry = (prevRy !== undefined && Math.abs(y - prevRy) < 0.62) ? prevRy : Math.round(y);
    stObj.visible = effVis;
    stObj.alpha = effAlpha;
    stObj.distM = Math.round(distM * 100) * 0.01;
    stObj.occluded = Boolean(occluded);
    stObj.inSquadCam = Boolean(inSquadCam);
    stObj.text = '';
    stObj.x = rx;
    stObj.y = ry;
    stObj.hpRatio = Math.round(clampedRatio * 1000) * 0.001;
    stObj.hpTier = hpTier;
    stObj.tentTopScreenY = Math.round(tentTopScreenY);

    if (typeof document === 'undefined') return;
    const el = (this._hqWorldLabelEl && this._hqWorldLabelEl.isConnected)
      ? this._hqWorldLabelEl
      : (this._hqWorldLabelEl = document.getElementById('hud6a-hq-world-label'));
    if (!el) return;
    if (!effVis) {
      if (this._hqDomLastVis !== false) {
        this._hqDomLastVis = false;
        this._hqDomLastAlpha = 0;
        el.style.opacity = '0';
        el.classList.add('hidden');
      }
      return;
    }
    const fillEl = (this._hqWorldLabelFillEl && this._hqWorldLabelFillEl.isConnected)
      ? this._hqWorldLabelFillEl
      : (this._hqWorldLabelFillEl = el.querySelector('.hq-hp-fill'));
    const BADGE_OUTER_W = 28;
    const widthPx = `${Math.round(BADGE_OUTER_W * clampedRatio)}px`;
    if (fillEl && this._hqDomLastHpWidth !== widthPx) {
      this._hqDomLastHpWidth = widthPx;
      fillEl.style.width = widthPx;
    }
    if (this._hqDomLastHpTier !== hpTier) {
      this._hqDomLastHpTier = hpTier;
      el.setAttribute('data-hp-tier', hpTier);
    }
    if (this._hqDomLastX !== rx || this._hqDomLastY !== ry) {
      this._hqDomLastX = rx;
      this._hqDomLastY = ry;
      el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -100%)`;
    }
    if (this._hqDomLastAlpha !== effAlpha) {
      this._hqDomLastAlpha = effAlpha;
      el.style.opacity = String(effAlpha);
    }
    if (this._hqDomLastVis !== true) {
      this._hqDomLastVis = true;
      el.classList.remove('hidden');
    }
  }
}

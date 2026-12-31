// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Squad Story Move & War-Correspondent Camera
// Pure presentation module (ZERO mutations to src/core/):
//   1. Cover-Hugging Splines (shifts soldier paths from exposed road centers
//      toward adjacent building walls, concrete ruins, wrecks & craters).
//   2. Bounding Overwatch ("Перекат двойками") & Shield-Stack choreography
//      for 5-man infantry/stormtrooper squads + low danger creep & head-checks.
//   3. 0.55s Building Breach ("Stack-Up -> Frag Flash/Smoke -> Doorway Dive ->
//      2nd/3rd Floor Window Barrels & Occupied Fortress") & Trench Leap.
//   4. Urban Armor Corner-Pieing ("Нарезает угол"), Diesel Soot & Track Crush,
//      plus Rear Logistics Blind-Spot Parking & Stabilizer/Tripod Deployment.
//   5. Handheld War-Correspondent Camera (`StoryMoveCam`, 1.8–2.4s, 1.6–2.2m)
//      with smart significance filter, street-tension stray tracers, and
//      instant non-blocking cancel on ANY click or Space!
// ═══════════════════════════════════════════════════════════════════════════

import { getTile, getElevation, isInBounds, getAliveUnits } from '../core/state.js';
import { UNIT_TYPES } from '../core/config.js';
import { getRoomInteriorBounds3D, ROOM_FLOOR_Y } from './engine3d/terrain3dMeshes.js';
import { computePassageTightness, getCellPortal } from '../core/map.js';
import { TILE_WORLD_SIZE, clamp, tileToWorld3D } from './engine3d/math3d.js';
import { getBuildingGarrisonAnchor3D } from './engine3d/terrain3dMeshes.js';

export const MOVE_CAM_MODES = ['mini_film', 'assault_only', 'hq'];

const URBAN_WALL_TYPES = new Set(['building', 'urban_block']);
const HEAVY_COVER_TYPES = new Set(['ruins', 'bunker']);
const SOFT_COVER_TYPES = new Set(['crater', 'trench', 'forest']);

// Fit the whole formation before assigning soldiers. A corner impact leaves
// less than a quadrant of the real lip in the cell, so slide the arc's pivot
// inwards and score its four contacts against the actual fractured contour.
export function planCraterSquadSlots(cr, radiusAt) {
  const cx = (cr.gx + 0.5) * TILE_WORLD_SIZE, cz = (cr.gy + 0.5) * TILE_WORLD_SIZE;
  const dx = cx - cr.cx, dz = cz - cr.cz;
  const heading = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dz, dx) : Math.PI / 2;
  const trial = new Float64Array(8);
  const best = new Float32Array(8);
  let lowest = Infinity;
  for (const span of [130, 145, 120, 150]) {
    for (const turn of [0, -8, 8, -16, 16, -26, 26]) {
      const yaw = heading + turn * Math.PI / 180;
      const ux = Math.cos(yaw), uz = Math.sin(yaw);
      for (const offset of [0.52, 0.40, 0.62, 0.72, 0.80, 0.26, 0.12, 0]) {
        for (const radius of [0.74, 0.78, 0.83, 0.68, 0.89, 0.94, 1.04, 1.12]) {
          let score = Math.abs(turn) * 0.001;
          for (let j = 0; j < 4; j++) {
            const angle = yaw + (j - 1.5) * span * Math.PI / 540;
            const x = clamp(Math.cos(angle) * radius - ux * offset, -0.645, 0.645);
            const z = clamp(Math.sin(angle) * radius - uz * offset, -0.645, 0.645);
            const r = Math.hypot(dx + x, dz + z) / radiusAt(cr, Math.atan2(dz + z, dx + x));
            score += (r - 0.94) ** 2 + 60 * Math.max(0, 0.70 - r, r - 1.10) ** 2;
            for (let b = 0; b < 2 * j; b += 2) {
              const d = Math.hypot(x - trial[b], z - trial[b + 1]);
              if (d < 0.515) score = Infinity;
              else score -= 0.075 * d;
            }
            trial[2 * j] = x;
            trial[2 * j + 1] = z;
          }
          if (score >= lowest) continue;
          lowest = score;
          // Keep the first pair central when the squad loses a flanker.
          for (let j = 0; j < 4; j++) {
            const slot = [2, 0, 1, 3][j];
            best[2 * slot] = cx + trial[2 * j];
            best[2 * slot + 1] = cz + trial[2 * j + 1];
          }
        }
      }
    }
  }
  // Individual notches can put a contact just beyond the crest. Refine the
  // flanks first, keeping every already accepted pair at least 51 cm apart.
  for (const j of [4, 6, 0, 2]) {
    const x0 = best[j], z0 = best[j + 1];
    let cost = Infinity;
    for (let ix = -5; ix <= 5; ix++) for (let iz = -5; iz <= 5; iz++) {
      const x = x0 + ix * 0.02, z = z0 + iz * 0.02;
      if (Math.max(Math.abs(x - cx), Math.abs(z - cz)) > 0.651) continue;
      let nearest = Infinity;
      for (let b = 0; b < 8; b += 2) {
        if (j !== b) nearest = Math.min(nearest, Math.hypot(x - best[b], z - best[b + 1]));
      }
      if (nearest < 0.51) continue;
      const r = Math.hypot(x - cr.cx, z - cr.cz) / radiusAt(cr, Math.atan2(z - cr.cz, x - cr.cx));
      const penalty = (r - 0.94) ** 2 + 0.0007 * (ix * ix + iz * iz);
      if (penalty < cost) {
        best[j] = x;
        best[j + 1] = z;
        cost = penalty;
      }
    }
  }
  return best;
}

function shortestAngleDiff(target, current) {
  let d = target - current;
  let guard = 0;
  while (Number.isFinite(d) && d > Math.PI && guard++ < 16) d -= Math.PI * 2;
  while (Number.isFinite(d) && d < -Math.PI && guard++ < 16) d += Math.PI * 2;
  return Number.isFinite(d) ? d : 0;
}

function lerpAngle(a, b, t) {
  return a + shortestAngleDiff(b, a) * clamp(t, 0, 1);
}

function smoothstep01(x) {
  const u = clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * Stage 5.15 Node 2.4: Exact C1-continuous tail deceleration curve on [0, 1]:
 * Constant pace on [0, 0.80] smoothly decelerating to zero velocity (f'(1) = 0) at arrival u = 1.0,
 * eliminating abrupt velocity cutoffs at the end of movement while preserving mid-route barrier step-over speed!
 */
function decelTailMarchU(rawU) {
  const u = clamp(rawU, 0, 1);
  const u0 = 0.68;
  const m = 2.0 / (1.0 + u0);
  if (u <= u0) return m * u;
  const d = 1.0 - u;
  const a = m / (2.0 * (1.0 - u0));
  return 1.0 - a * d * d;
}

function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

/**
 * Inspect surrounding tiles around (gx, gy) to compute a cover-hugging world offset
 * pulling infantry away from bare road/grass centers toward adjacent walls, ruins, wrecks & craters.
 */
function computeTileCoverShift(state, gx, gy, tanX, tanZ, chassis = 'foot', isFinalStop = false, unitTypeId = 'inf') {
  if (!state || !state.grid || !isInBounds(state, gx, gy)) {
    return { ox: 0, oz: 0, coverScore: 0, coverKind: 'none', wallDirX: 0, wallDirZ: 0 };
  }
  const here = getTile(state, gx, gy);
  const hType = here?.type || 'grass';

  // Keep bridge/pontoon crossings strictly aligned along deck centerline
  if (hType === 'bridge' || hType === 'pontoon' || hType === 'water') {
    return { ox: 0, oz: 0, coverScore: 0, coverKind: 'bridge', wallDirX: 0, wallDirZ: 0 };
  }

  // Inside a crater or trench itself: hug the forward earthen rim slightly
  if (chassis === 'foot' && (hType === 'crater' || hType === 'trench')) {
    return {
      ox: tanX * 0.22,
      oz: tanZ * 0.22,
      coverScore: 0.75,
      coverKind: hType,
      wallDirX: tanX,
      wallDirZ: tanZ
    };
  }

  // Scan 8 neighbors for protective walls, ruins, wrecks, craters
  let bestScore = 0;
  let bestDx = 0;
  let bestDz = 0;
  let bestKind = 'none';

  const dirs = [
    [-1, 0, 1.0], [1, 0, 1.0], [0, -1, 1.0], [0, 1, 1.0],
    [-1, -1, 0.72], [1, -1, 0.72], [-1, 1, 0.72], [1, 1, 0.72]
  ];

  // Lateral normal to path tangent (prefer lateral shifts so spline doesn't backtrack)
  const latX = -tanZ;
  const latZ = tanX;

  for (let i = 0; i < dirs.length; i++) {
    const [dx, dy, distWeight] = dirs[i];
    const nx = gx + dx;
    const ny = gy + dy;
    if (!isInBounds(state, nx, ny)) continue;
    const nt = getTile(state, nx, ny);
    if (!nt) continue;

    let w = 0;
    let kind = 'none';
    if (URBAN_WALL_TYPES.has(nt.type)) {
      w = 1.0;
      kind = 'wall';
    } else if (HEAVY_COVER_TYPES.has(nt.type) || nt.hasWreck) {
      w = 0.84;
      kind = nt.hasWreck ? 'wreck' : 'ruins';
    } else if (SOFT_COVER_TYPES.has(nt.type)) {
      w = 0.58;
      kind = nt.type;
    }
    if (w <= 0) continue;

    const len = Math.hypot(dx, dy) || 1;
    const ndx = dx / len;
    const ndz = dy / len;
    // Prefer cover on the flanks of the march corridor
    const lateralAlign = Math.abs(ndx * latX + ndz * latZ);
    const score = w * distWeight * (0.55 + 0.45 * lateralAlign);
    if (score > bestScore) {
      bestScore = score;
      bestDx = ndx;
      bestDz = ndz;
      bestKind = kind;
    }
  }

  // Also check persistent wrecks array if present
  if (Array.isArray(state.wrecks)) {
    for (let i = 0; i < state.wrecks.length; i++) {
      const wr = state.wrecks[i];
      if (!wr) continue;
      const dx = wr.x - gx;
      const dy = wr.y - gy;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d <= 1.45) {
        const score = 0.88 * (d <= 1.05 ? 1.0 : 0.72);
        if (score > bestScore) {
          bestScore = score;
          bestDx = dx / d;
          bestDz = dy / d;
          bestKind = 'wreck';
        }
      }
    }
  }

  if (bestScore <= 0.05) {
    // Even on open streets with no immediate neighbor, add subtle organic off-center weave for foot squads
    if (chassis === 'foot' && (hType === 'road' || hType === 'grass')) {
      const hashSide = ((gx * 37 + gy * 19) % 2 === 0) ? 1 : -1;
      return {
        ox: latX * 0.24 * hashSide,
        oz: latZ * 0.24 * hashSide,
        coverScore: 0.15,
        coverKind: 'street_edge',
        wallDirX: latX * hashSide,
        wallDirZ: latZ * hashSide
      };
    }
    return { ox: 0, oz: 0, coverScore: 0, coverKind: 'none', wallDirX: 0, wallDirZ: 0 };
  }

  let mag = 0;
  if (chassis === 'foot') {
    // Pull infantry 0.42–0.58 world units right up near the building wall / crater / wreck!
    mag = bestKind === 'wall' ? 0.56 : bestKind === 'wreck' || bestKind === 'ruins' ? 0.48 : 0.38;
  } else if (unitTypeId === 'supply_truck' || unitTypeId === 'ew' || unitTypeId === 'rer_station') {
    // Fragile logistics & EW trucks tuck tightly into blind-spot wall cover on final stop!
    mag = isFinalStop && (bestKind === 'wall' || bestKind === 'ruins') ? 0.42 : 0.18;
  } else if (chassis === 'tracked' || chassis === 'wheeled') {
    mag = 0.16;
  }

  return {
    ox: bestDx * mag,
    oz: bestDz * mag,
    coverScore: bestScore,
    coverKind: bestKind,
    wallDirX: bestDx,
    wallDirZ: bestDz
  };
}

/**
 * Check if tile (gx, gy) is in a tense frontline zone (near Fog of War, enemy threat, or live enemy).
 */
function evaluateTileDanger(state, gx, gy, team = 'player', threatMap = null) {
  if (!state || !state.grid) return { inDanger: false, nearFog: false, nearEnemy: null };
  if (threatMap && threatMap[gy]?.[gx] > 0) {
    return { inDanger: true, nearFog: false, nearEnemy: null };
  }
  const fog = state.fog?.[team === 'player' ? 'player' : 'enemy'] || state.fog?.player;
  let nearFog = false;
  if (fog) {
    for (let dy = -2; dy <= 2 && !nearFog; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        if (fog[gy + dy]?.[gx + dx] === 1) {
          nearFog = true;
          break;
        }
      }
    }
  }
  const enemyTeam = team === 'player' ? 'enemy' : 'player';
  const enemies = getAliveUnits(state, enemyTeam);
  let closestEnemy = null;
  let closestDist = Infinity;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (!e || !e.alive) continue;
    const d = Math.abs(e.x - gx) + Math.abs(e.y - gy);
    if (d < closestDist) {
      closestDist = d;
      closestEnemy = e;
    }
  }
  const inDanger = nearFog || closestDist <= 6;
  return { inDanger, nearFog, nearEnemy: closestDist <= 8 ? closestEnemy : null, enemyDist: closestDist };
}

/**
 * For tanks & APCs emerging from behind a building onto a road/intersection,
 * compute the pre-aimed turret world yaw ("нарезает угол") down the dangerous avenue!
 */
function computeCornerPieYaw(state, gx, gy, segYaw, team = 'player', nearEnemy = null) {
  if (!state || !state.grid) return null;
  // Check if adjacent to a solid building block (emerging around a street corner)
  let adjBuilding = false;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const nt = getTile(state, gx + dx, gy + dy);
    if (nt && URBAN_WALL_TYPES.has(nt.type)) {
      adjBuilding = true;
      break;
    }
  }
  if (!adjBuilding) return null;

  if (nearEnemy) {
    const [wx, , wz] = tileToWorld3D(gx, gy, 0);
    const [ex, , ez] = tileToWorld3D(nearEnemy.x, nearEnemy.y, 0);
    return Math.atan2(-(ez - wz), ex - wx);
  }

  // Otherwise scan down the longest open road/street corridor toward enemy side
  const enemyBiasX = team === 'player' ? 1 : -1;
  let bestOpen = 0;
  let bestYaw = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    let clearSteps = 0;
    for (let step = 1; step <= 4; step++) {
      const t = getTile(state, gx + dx * step, gy + dy * step);
      if (!t || URBAN_WALL_TYPES.has(t.type) || t.type === 'water') break;
      clearSteps += t.type === 'road' ? 1.35 : 1.0;
    }
    const frontBonus = dx * enemyBiasX > 0 ? 0.6 : 0;
    if (clearSteps + frontBonus > bestOpen && clearSteps >= 2) {
      bestOpen = clearSteps + frontBonus;
      bestYaw = Math.atan2(-dy, dx);
    }
  }
  return bestYaw;
}

/**
 * Build a complete Cover-Hugging Spline & Tactical Choreography Plan for any unit path.
 */
export function buildCoverHuggingSpline(state, path, unit = null, opts = {}) {
  const pts = Array.isArray(path)
    ? path
        .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
        .filter((p, idx, arr) => idx === 0 || p.x !== arr[idx - 1].x || p.y !== arr[idx - 1].y)
    : [];

  const typeId = unit?.typeId || opts.typeId || 'inf';
  const def = UNIT_TYPES[typeId];
  const chassis = opts.chassis || def?.chassis || 'foot';
  const team = unit?.team || opts.team || 'player';
  const threatMap = opts.threatMap || null;

  if (pts.length < 2) {
    return {
      valid: false,
      controlPoints: [],
      totalWorldLen: 0,
      hasCoverShift: false,
      maxCoverShift: 0
    };
  }

  const firstTile = state ? getTile(state, pts[0].x, pts[0].y) : null;
  const lastPt = pts[pts.length - 1];
  const prevPt = pts[pts.length - 2];
  const destTile = state ? getTile(state, lastPt.x, lastPt.y) : null;
  const destType = destTile?.type || 'grass';

  const isFoot = chassis === 'foot' || chassis === 'uav_crew';
  const interiorFloorY = Number.isFinite(opts.interiorFloorY) ? opts.interiorFloorY : 0.414;
  const sampleGY = typeof opts.sampleGroundY === 'function' ? opts.sampleGroundY : null;
  const evalOutdoorGroundY = (wxSample, wzSample, fallbackWy) =>
    sampleGY ? sampleGY(wxSample, wzSample) : fallbackWy;
  const reverseGear = Boolean(opts.reverseGear || unit?.reverseGear);
  const isStrictCenterVehicle = Boolean(
    chassis === 'tracked' ||
    chassis === 'wheeled' ||
    ['supply_truck', 'apc', 'tnk', 'mrl', 'mlrs', 'ew', 'rer_station', 'tec', 'ifv'].includes(typeId)
  );
  // ALL ground units (vehicles AND infantry/stormtroopers) follow strict tile-center waypoints along passable streets/courtyards
  // so Catmull-Rom corner-cutting or wall-hug offsets NEVER drag squads through building geometry!
  const isStrictCenterWaypoints = isStrictCenterVehicle || isFoot;
  // A move ending in another room must not trigger the exterior window dive.
  const destRoom = isFoot && getRoomInteriorBounds3D(state,lastPt.x,lastPt.y);
  const lastEdge = destRoom && getCellPortal(state,lastPt.x,lastPt.y,prevPt.x,prevPt.y);
  const isAssaultEntry = isFoot && (destType === 'building' || destType === 'urban_block') &&
    (!destRoom || (Boolean(lastEdge) && chassis !== 'uav_crew'));
  const isTrenchEntry = isFoot && (destType === 'trench' || destType === 'bunker');
  const startInBuilding = isFoot && firstTile && (firstTile.type === 'building' || firstTile.type === 'urban_block');

  const controlPoints = [];
  const portalsUsed = [];
  let vehicleBypassCount = 0;
  let maxCoverShift = 0;
  let isDangerRoute = false;
  let crossesExposedStreet = false;
  let cornerPieCount = 0;
  let primaryEnemy = null;

  const isOpenLateralCell = (wxTest, wzTest) => {
    const cgx = Math.floor(wxTest / TILE_WORLD_SIZE);
    const cgy = Math.floor(wzTest / TILE_WORLD_SIZE);
    const ct = state ? getTile(state, cgx, cgy) : null;
    return Boolean(ct && !URBAN_WALL_TYPES.has(ct.type) && ct.type !== 'water');
  };

  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const elev = state ? getElevation(state, cur.x, cur.y) : 0;
    const [baseWx, baseWy, baseWz] = tileToWorld3D(cur.x, cur.y, elev);

    const tdx = (next.x - prev.x) || 1;
    const tdz = (next.y - prev.y) || 0;
    const tLen = Math.hypot(tdx, tdz) || 1;
    const tanX = tdx / tLen;
    const tanZ = tdz / tLen;

    const isStart = i === 0;
    const isEnd = i === pts.length - 1;
    const tileHere = state ? getTile(state, cur.x, cur.y) : null;
    const tType = tileHere?.type || 'grass';
    const room = isFoot && getRoomInteriorBounds3D(state,cur.x,cur.y);
    const inBuildingRoom = Boolean(isFoot && tileHere && (tType === 'building' || tType === 'urban_block' || tileHere.buildingId));

    let ox = 0;
    let oz = 0;
    let coverKind = 'none';
    let coverScore = 0;
    let allyBypassSide = 0;

    if (inBuildingRoom && !(isEnd && isAssaultEntry && !startInBuilding && pts.length === 2 && !getCellPortal(state, cur.x, cur.y, prev.x, prev.y))) {
      ox = room ? room.cx-baseWx : 0;
      oz = room ? room.cz-baseWz : 0;
      coverKind = isStart ? 'door_exit' : (isEnd ? 'interior_room' : 'room_transit');
      coverScore = 1.0;
    } else if (isStart && startInBuilding) {
      // Exiting a building: start inside the cutaway room before stepping through STREET_PORTALS
      ox = 0;
      oz = 0;
      coverKind = 'door_exit';
    } else if (isEnd && isAssaultEntry) {
      // Stopping at a building/ruin: spline ends right at the outer breach facade (stack-up point!)
      const adx = prev.x - cur.x;
      const adz = prev.y - cur.y;
      const aL = Math.hypot(adx, adz) || 1;
      const standOff = destType === 'ruins' ? 0.56 : 0.84;
      ox = (adx / aL) * standOff;
      oz = (adz / aL) * standOff;
      coverKind = 'breach_facade';
      coverScore = 1.0;
    } else if (isStrictCenterWaypoints) {
      // Ground vehicles & infantry follow exact tile-center waypoints with ZERO lateral/diagonal corner-cutting through building AABBs!
      ox = 0;
      oz = 0;
      if (isFoot) {
        // Smooth +-0.52 m lateral spline separation when infantry or UAV crew transits past a friendly vehicle/wreck
        if (!isStart && !isEnd && state && Array.isArray(state.units)) {
          const vehOnTile = tileHere?.hasWreck || state.units.some((vu) => {
            if (!vu || !vu.alive || vu.uid === unit?.uid || vu.embarkedInId != null) return false;
            if (vu.x !== cur.x || vu.y !== cur.y) return false;
            const vd = UNIT_TYPES[vu.typeId];
            return Boolean(vd && (vd.chassis === 'tracked' || vd.chassis === 'wheeled'));
          });
          if (vehOnTile) {
            const latX = -tanZ;
            const latZ = tanX;
            const okP = isOpenLateralCell(baseWx + latX * 0.62, baseWz + latZ * 0.62);
            const okN = isOpenLateralCell(baseWx - latX * 0.62, baseWz - latZ * 0.62);
            allyBypassSide = (okP && !okN) ? 1 : (okN && !okP) ? -1 : (((unit?.uid || cur.x + cur.y) & 1) === 0 ? 1 : -1);
            ox += latX * allyBypassSide * 0.52;
            oz += latZ * allyBypassSide * 0.52;
            vehicleBypassCount++;
          }
        }
        if (tType === 'ruins' && !tileHere?.breachedWall && !allyBypassSide) {
          // Open courtyard entry pocket is strictly on the East side (+X), clear of all 5 internal ruin obstacles
          ox += 0.44;
          oz += 0.02;
        } else if (tType === 'crater' && !allyBypassSide) {
          // Crater pit visual rim ~0.55m + 0.25m margin = 0.80m: skirt laterally around open side
          const latX = -tanZ;
          const latZ = tanX;
          const okP = isOpenLateralCell(baseWx + latX * 0.78, baseWz + latZ * 0.78);
          const okN = isOpenLateralCell(baseWx - latX * 0.78, baseWz - latZ * 0.78);
          const side = (okP && !okN) ? 1 : (okN && !okP) ? -1 : (((cur.x + cur.y) & 1) === 0 ? 1 : -1);
          ox = clamp(ox + latX * 0.76 * side, -0.78, 0.78);
          oz = clamp(oz + latZ * 0.76 * side, -0.78, 0.78);
        }
        if (Array.isArray(opts.staticCraters) && opts.staticCraters.length > 0) {
          for (let ci = 0; ci < opts.staticCraters.length; ci++) {
            const sc = opts.staticCraters[ci];
            if (!sc) continue;
            const cdx = (baseWx + ox) - sc.x;
            const cdz = (baseWz + oz) - sc.z;
            const cd = Math.hypot(cdx, cdz);
            const skirtR = isEnd
              ? clamp((sc.rad || 0.55) * 0.86, 0.44, 0.96)
              : clamp((sc.rad || 0.55) * 0.96, 0.52, 1.10);
            if (cd < skirtR) {
              const latX = -tanZ;
              const latZ = tanX;
              const side = (cdx * latX + cdz * latZ) >= 0 ? 1 : -1;
              const push = (skirtR - cd) + 0.04;
              ox = clamp(ox + latX * side * push, -0.82, 0.82);
              oz = clamp(oz + latZ * side * push, -0.82, 0.82);
            }
          }
        }
        if (Array.isArray(opts.streetPoles) && opts.streetPoles.length > 0) {
          for (let pi = 0; pi < opts.streetPoles.length; pi++) {
            const pole = opts.streetPoles[pi];
            if (!pole || Math.abs(pole.gx - cur.x) > 1 || Math.abs(pole.gy - cur.y) > 1) continue;
            const pdx = (baseWx + ox) - pole.px;
            const pdz = (baseWz + oz) - pole.pz;
            const pd = Math.hypot(pdx, pdz);
            if (pd < 0.72 && pd > 0.001) {
              const push = (0.72 - pd) * 0.55;
              ox = clamp(ox + (pdx / pd) * push, -0.36, 0.36);
              oz = clamp(oz + (pdz / pd) * push, -0.36, 0.36);
            }
          }
        }
      }
      coverKind = isStrictCenterVehicle ? 'road_center' : 'tile_center';
      coverScore = 0;
    } else if (!isStart || isFoot) {
      const shift = computeTileCoverShift(state, cur.x, cur.y, tanX, tanZ, chassis, isEnd, typeId);
      // Dampen start point slightly so unit doesn't teleport sideways at t=0
      const startScale = isStart ? 0.22 : (isEnd && !isFoot && typeId !== 'supply_truck' && typeId !== 'ew' && typeId !== 'rer_station' ? 0.15 : 1.0);
      ox = shift.ox * startScale;
      oz = shift.oz * startScale;
      coverKind = shift.coverKind;
      coverScore = shift.coverScore;
      const shiftMag = Math.hypot(ox, oz);
      if (shiftMag > maxCoverShift) maxCoverShift = shiftMag;
    }

    const danger = evaluateTileDanger(state, cur.x, cur.y, team, threatMap);
    if (danger.inDanger) isDangerRoute = true;
    if (danger.nearEnemy && !primaryEnemy) primaryEnemy = danger.nearEnemy;

    const isOpenStreet = tType === 'road' || tType === 'bridge' || tType === 'pontoon' ||
      (tType === 'grass' && coverScore < 0.45);
    if (!isStart && !isEnd && isOpenStreet && danger.inDanger) {
      crossesExposedStreet = true;
    } else if (pts.length === 2 && isOpenStreet && danger.inDanger && !isAssaultEntry) {
      crossesExposedStreet = true;
    }

    const segYaw = Math.atan2(-tanZ, tanX);
    let cornerPieYaw = null;
    if (typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv' || typeId === 'tec') {
      cornerPieYaw = computeCornerPieYaw(state, cur.x, cur.y, segYaw, team, danger.nearEnemy);
      if (cornerPieYaw !== null) cornerPieCount++;
    }

    const narrowFactor = isFoot
      ? Math.max(allyBypassSide ? 0.88 : 0, computePassageTightness(state, cur.x, cur.y, tanX, tanZ))
      : 0;

    const cpWx = baseWx + ox;
    const cpWz = baseWz + oz;
    const outdoorWy = evalOutdoorGroundY(cpWx, cpWz, baseWy);
    controlPoints.push({
      gx: cur.x,
      gy: cur.y,
      baseWx,
      baseWy: outdoorWy,
      baseWz,
      wx: cpWx,
      room,
      wy: room ? ROOM_FLOOR_Y : inBuildingRoom ? (baseWy + interiorFloorY) : outdoorWy,
      wz: cpWz,
      ox,
      oz,
      yaw: segYaw,
      coverKind: allyBypassSide ? 'ally_vehicle_bypass' : coverKind,
      coverScore,
      narrowFactor,
      allyBypassSide,
      tanX,
      tanZ,
      portalFunnel: 0,
      isPortal: false,
      inBuildingRoom,
      inDanger: danger.inDanger,
      nearFog: danger.nearFog,
      isOpenStreet,
      cornerPieYaw
    });
  }

  // Step 2.1 Nodes 1 & 2: Precompute 1-2 intermediate bypass waypoints ONCE at march start so foot squads enter
  // plain ruins strictly via the open East/South-East opening (never through North rebar slab, West brick/concrete wall,
  // or South-Center transverse partition) and skirt mid-segment road craters with +0.25m rim clearance (0-GC in render!).
  let bypassWaypointCount = 0;
  if (isFoot && state && controlPoints.length >= 2) {
    const refined = [controlPoints[0]];
    const cratersOpt = Array.isArray(opts.staticCraters) ? opts.staticCraters : null;
    const isPassableWorld = (wxTest, wzTest) => {
      const cgx = Math.floor(wxTest / TILE_WORLD_SIZE);
      const cgy = Math.floor(wzTest / TILE_WORLD_SIZE);
      const cTile = getTile(state, cgx, cgy);
      return Boolean(cTile && !URBAN_WALL_TYPES.has(cTile.type) && cTile.type !== 'water');
    };
    const pushBypassPt = (refCp, candWx, candWz, nextCp, kind, extra = null) => {
      const defaultWy = (!refCp.room && !nextCp.room)
        ? evalOutdoorGroundY(candWx, candWz, (refCp.wy + nextCp.wy) * 0.5)
        : (refCp.wy + nextCp.wy) * 0.5;
      refined.push({
        ...refCp,
        wx: candWx,
        wy: extra?.wy !== undefined ? extra.wy : defaultWy,
        wz: candWz,
        ox: candWx - refCp.baseWx,
        oz: candWz - refCp.baseWz,
        yaw: Math.atan2(-(nextCp.wz - candWz), nextCp.wx - candWx),
        coverKind: kind,
        ...(extra || null)
      });
      bypassWaypointCount++;
    };
    for (let i = 0; i < controlPoints.length - 1; i++) {
      const a = controlPoints[i];
      const b = controlPoints[i + 1];
      const tA = getTile(state, a.gx, a.gy);
      const tB = getTile(state, b.gx, b.gy);
      let inserted = false;

      // 0) Exact STREET_PORTALS doorway/porch-awning/breach routing across outside <-> building edges
      const enterPortal = getCellPortal(state, b.gx, b.gy, a.gx, a.gy);
      const exitPortal = !enterPortal ? getCellPortal(state, a.gx, a.gy, b.gx, b.gy) : null;
      const dx = b.gx-a.gx, dz = b.gy-a.gy;
      const door = a.room && b.room && a.room.doors[dx ? (dx>0 ? 'E' : 'W') : (dz>0 ? 'S' : 'N')];
      if (door && !door.exterior && Math.abs(dx)+Math.abs(dz) === 1) {
        pushBypassPt(a,door.wx,door.wz,b,'room_door',{
          wy:ROOM_FLOOR_Y, room:null, roomDoor:true, narrowFactor:1, portalFunnel:1,
          isPortal:true, portalDoorWx:door.wx, portalDoorWz:door.wz, portalNx:dx, portalNz:dz
        });
        inserted = true;
      } else if (enterPortal) {
        const doorWx = b.baseWx + enterPortal.ox;
        const doorWz = b.baseWz + enterPortal.oz;
        const appWx = doorWx + enterPortal.dx * 0.58;
        const appWz = doorWz + enterPortal.dy * 0.58;
        const inWx = doorWx - enterPortal.dx * 0.34;
        const inWz = doorWz - enterPortal.dy * 0.34;
        const roomY = b.room ? ROOM_FLOOR_Y : b.baseWy + interiorFloorY;
        const isTerminalEntry = (i === controlPoints.length - 2) && isAssaultEntry;
        if (isTerminalEntry) {
          // Run straight onto the exact porch steps (appWx, appWz); breachU then steps once across (doorWx, doorWz) into the room!
          b.wx = appWx;
          b.wz = appWz;
          b.wy = a.baseWy;
          b.ox = appWx - b.baseWx;
          b.oz = appWz - b.baseWz;
          b.narrowFactor = 1.0;
          b.portalFunnel = 0.94;
          b.isPortal = true;
          b.portalDoorWx = doorWx;
          b.portalDoorWz = doorWz;
          b.portalNx = enterPortal.dx;
          b.portalNz = enterPortal.dy;
        } else {
          pushBypassPt(a, appWx, appWz, b, 'portal_approach', {
            wy: a.baseWy,
            narrowFactor: 1.0,
            portalFunnel: 0.90,
            isPortal: true,
            portalDoorWx: doorWx,
            portalDoorWz: doorWz,
            portalNx: enterPortal.dx,
            portalNz: enterPortal.dy
          });
          pushBypassPt(b, doorWx, doorWz, b, 'portal_threshold', {
            wy: a.baseWy + interiorFloorY * 0.62,
            narrowFactor: 1.0,
            portalFunnel: 1.0,
            isPortal: true,
            portalDoorWx: doorWx,
            portalDoorWz: doorWz,
            portalNx: enterPortal.dx,
            portalNz: enterPortal.dy
          });
          pushBypassPt(b, inWx, inWz, b, 'portal_vestibule', {
            wy: roomY,
            narrowFactor: 1.0,
            portalFunnel: 0.92,
            isPortal: true,
            portalDoorWx: doorWx,
            portalDoorWz: doorWz,
            portalNx: enterPortal.dx,
            portalNz: enterPortal.dy
          });
        }
        portalsUsed.push({
          kind: 'enter',
          buildingId: tB?.buildingId || null,
          gx: b.gx,
          gy: b.gy,
          outsideGx: a.gx,
          outsideGy: a.gy,
          ox: enterPortal.ox,
          oz: enterPortal.oz,
          doorWx,
          doorWz
        });
        inserted = true;
      } else if (exitPortal) {
        const doorWx = a.baseWx + exitPortal.ox;
        const doorWz = a.baseWz + exitPortal.oz;
        const inWx = doorWx - exitPortal.dx * 0.34;
        const inWz = doorWz - exitPortal.dy * 0.34;
        const appWx = doorWx + exitPortal.dx * 0.58;
        const appWz = doorWz + exitPortal.dy * 0.58;
        const roomY = a.room ? ROOM_FLOOR_Y : a.baseWy + interiorFloorY;
        pushBypassPt(a, inWx, inWz, b, 'portal_vestibule', {
          wy: roomY,
          narrowFactor: 1.0,
          portalFunnel: 0.92,
          isPortal: true,
          portalDoorWx: doorWx,
          portalDoorWz: doorWz,
          portalNx: exitPortal.dx,
          portalNz: exitPortal.dy
        });
        pushBypassPt(a, doorWx, doorWz, b, 'portal_threshold', {
          wy: b.baseWy + interiorFloorY * 0.62,
          narrowFactor: 1.0,
          portalFunnel: 1.0,
          isPortal: true,
          portalDoorWx: doorWx,
          portalDoorWz: doorWz,
          portalNx: exitPortal.dx,
          portalNz: exitPortal.dy
        });
        pushBypassPt(b, appWx, appWz, b, 'portal_approach', {
          wy: b.baseWy,
          narrowFactor: 1.0,
          portalFunnel: 0.90,
          isPortal: true,
          portalDoorWx: doorWx,
          portalDoorWz: doorWz,
          portalNx: exitPortal.dx,
          portalNz: exitPortal.dy
        });
        portalsUsed.push({
          kind: 'exit',
          buildingId: tA?.buildingId || null,
          gx: a.gx,
          gy: a.gy,
          outsideGx: b.gx,
          outsideGy: b.gy,
          ox: exitPortal.ox,
          oz: exitPortal.oz,
          doorWx,
          doorWz
        });
        inserted = true;
      }

      // 0b) Smooth C1 lead-in / lead-out flanking arc (+-0.52 m) around friendly vehicles on intermediate tiles
      if (!inserted && b.allyBypassSide) {
        const latX = -b.tanZ;
        const latZ = b.tanX;
        const leadWx = b.baseWx - b.tanX * 0.72 + latX * b.allyBypassSide * 0.52;
        const leadWz = b.baseWz - b.tanZ * 0.72 + latZ * b.allyBypassSide * 0.52;
        if (isPassableWorld(leadWx, leadWz)) {
          pushBypassPt(b, leadWx, leadWz, b, 'ally_vehicle_lead_in', {
            wy: b.baseWy,
            narrowFactor: 0.88
          });
        }
      }
      if (!inserted && a.allyBypassSide) {
        const latX = -a.tanZ;
        const latZ = a.tanX;
        const outWx = a.baseWx + a.tanX * 0.72 + latX * a.allyBypassSide * 0.52;
        const outWz = a.baseWz + a.tanZ * 0.72 + latZ * a.allyBypassSide * 0.52;
        if (isPassableWorld(outWx, outWz)) {
          pushBypassPt(a, outWx, outWz, b, 'ally_vehicle_lead_out', {
            wy: a.baseWy,
            narrowFactor: 0.88
          });
        }
      }

      // 1) Plain ruin open-entry routing from ANY closed side (North, West, or South-Center partition)
      const bPlainRuin = Boolean(tB && tB.type === 'ruins' && !tB.breachedWall);
      const aPlainRuin = Boolean(tA && tA.type === 'ruins' && !tA.breachedWall);
      if (bPlainRuin && (a.gy < b.gy || a.gx < b.gx || a.gy > b.gy)) {
        if (a.gy < b.gy) {
          // Entering from North (-Z): bypass North rebar slab & North high wall via open NE shoulder -> East entry
          const c1x = b.baseWx + 0.58;
          const c1z = b.baseWz - 0.62;
          if (isPassableWorld(c1x, c1z)) {
            pushBypassPt(b, c1x, c1z, b, 'ruin_bypass');
            inserted = true;
          }
        } else if (a.gy > b.gy) {
          // Entering from South (+Z): skirt East of the South-Center low transverse partition (cx-0.14, cz+0.34)
          const c1x = b.baseWx + 0.52;
          const c1z = b.baseWz + 0.68;
          if (isPassableWorld(c1x, c1z)) {
            pushBypassPt(b, c1x, c1z, b, 'ruin_bypass');
            inserted = true;
          }
        } else if (a.gx < b.gx) {
          // Entering from West (-X, blind wall): arc around outer South edge (or North edge) into open East pocket!
          const s1x = b.baseWx - 0.42;
          const s1z = b.baseWz + 0.88;
          const s2x = b.baseWx + 0.54;
          const s2z = b.baseWz + 0.62;
          const n1x = b.baseWx - 0.42;
          const n1z = b.baseWz - 0.88;
          const n2x = b.baseWx + 0.56;
          const n2z = b.baseWz - 0.58;
          if (isPassableWorld(s1x, s1z) && isPassableWorld(s2x, s2z)) {
            pushBypassPt(b, s1x, s1z, b, 'ruin_bypass');
            pushBypassPt(b, s2x, s2z, b, 'ruin_bypass');
            inserted = true;
          } else if (isPassableWorld(n1x, n1z) && isPassableWorld(n2x, n2z)) {
            pushBypassPt(b, n1x, n1z, b, 'ruin_bypass');
            pushBypassPt(b, n2x, n2z, b, 'ruin_bypass');
            inserted = true;
          }
        }
      } else if (aPlainRuin && (b.gy < a.gy || b.gx < a.gx || b.gy > a.gy)) {
        if (b.gy < a.gy) {
          const c1x = a.baseWx + 0.58;
          const c1z = a.baseWz - 0.62;
          if (isPassableWorld(c1x, c1z)) {
            pushBypassPt(a, c1x, c1z, b, 'ruin_bypass');
            inserted = true;
          }
        } else if (b.gy > a.gy) {
          const c1x = a.baseWx + 0.52;
          const c1z = a.baseWz + 0.68;
          if (isPassableWorld(c1x, c1z)) {
            pushBypassPt(a, c1x, c1z, b, 'ruin_bypass');
            inserted = true;
          }
        } else if (b.gx < a.gx) {
          const s2x = a.baseWx + 0.54;
          const s2z = a.baseWz + 0.62;
          const s1x = a.baseWx - 0.42;
          const s1z = a.baseWz + 0.88;
          if (isPassableWorld(s2x, s2z) && isPassableWorld(s1x, s1z)) {
            pushBypassPt(a, s2x, s2z, b, 'ruin_bypass');
            pushBypassPt(a, s1x, s1z, b, 'ruin_bypass');
            inserted = true;
          }
        }
      }

      // 2) Mid-segment road crater skirt (smoothly skirts deep epicenter along crater rim/shoulder with terrain-bound wy)
      if (!inserted && cratersOpt && cratersOpt.length > 0) {
        const midX = (a.wx + b.wx) * 0.5;
        const midZ = (a.wz + b.wz) * 0.5;
        const sdx = b.wx - a.wx;
        const sdz = b.wz - a.wz;
        const sLen = Math.hypot(sdx, sdz) || 1;
        const latX = -sdz / sLen;
        const latZ = sdx / sLen;
        for (let ci = 0; ci < cratersOpt.length; ci++) {
          const sc = cratersOpt[ci];
          if (!sc) continue;
          const crR = Math.max(0.45, sc.rad || 0.55);
          const bypassR = clamp(crR * 0.96, 0.54, 1.12);
          const dMid = Math.hypot(midX - sc.x, midZ - sc.z);
          if (dMid < bypassR * 0.95) {
            const side = ((midX - sc.x) * latX + (midZ - sc.z) * latZ) >= 0 ? 1 : -1;
            const candWx = sc.x + latX * side * bypassR;
            const candWz = sc.z + latZ * side * bypassR;
            if (isPassableWorld(candWx, candWz)) {
              pushBypassPt(b, candWx, candWz, b, 'crater_bypass', {
                wy: evalOutdoorGroundY(candWx, candWz, (a.wy + b.wy) * 0.5)
              });
              break;
            }
          }
        }
      }
      refined.push(b);
    }
    if (bypassWaypointCount > 0) {
      controlPoints.length = 0;
      for (let ri = 0; ri < refined.length; ri++) controlPoints.push(refined[ri]);
    }
  }

  // Compute cumulative arc length
  let totalWorldLen = 0;
  controlPoints[0].cumLen = 0;
  for (let i = 1; i < controlPoints.length; i++) {
    const a = controlPoints[i - 1];
    const b = controlPoints[i];
    const segLen = Math.hypot(b.wx - a.wx, b.wz - a.wz);
    totalWorldLen += segLen;
    b.cumLen = totalWorldLen;
  }

  // Compute exact building facade doorway & upper window anchor when storming a building/ruins
  let entryFacade = null;
  if (isAssaultEntry) {
    const [bWx, bWy, bWz] = tileToWorld3D(lastPt.x, lastPt.y, state ? getElevation(state, lastPt.x, lastPt.y) : 0);
    const destPortal = state ? getCellPortal(state, lastPt.x, lastPt.y, prevPt.x, prevPt.y) : null;
    const adx = destPortal ? destPortal.dx : (prevPt.x - lastPt.x);
    const adz = destPortal ? destPortal.dy : (prevPt.y - lastPt.y);
    // Snap facade normal to dominant cardinal face of the rectangular building block
    let nx = 0, nz = 0;
    if (Math.abs(adx) >= Math.abs(adz)) {
      nx = adx >= 0 ? 1 : -1;
    } else {
      nz = adz >= 0 ? 1 : -1;
    }
    const tx = -nz;
    const tz = nx;
    const wallDist = destType === 'ruins' ? 0.44 : 0.70;
    const doorWxExact = destPortal ? (bWx + destPortal.ox) : (bWx + nx * wallDist);
    const doorWzExact = destPortal ? (bWz + destPortal.oz) : (bWz + nz * wallDist);
    const doorGroundWy = evalOutdoorGroundY(doorWxExact, doorWzExact, bWy);
    const garAnchor = destTile ? getBuildingGarrisonAnchor3D(destTile, lastPt.x, lastPt.y) : { y: 1.8 };
    entryFacade = {
      gx: lastPt.x,
      gy: lastPt.y,
      isRuins: destType === 'ruins',
      hasExactPortal: Boolean(destPortal),
      portalOx: destPortal ? destPortal.ox : (nx * wallDist),
      portalOz: destPortal ? destPortal.oz : (nz * wallDist),
      bldgWx: bWx,
      bldgWy: bWy,
      bldgWz: bWz,
      doorWx: doorWxExact,
      doorWy: destRoom ? ROOM_FLOOR_Y : (doorGroundWy + 0.04),
      doorWz: doorWzExact,
      nx,
      nz,
      tx,
      tz,
      inwardYaw: Math.atan2(nz, -nx),
      outwardYaw: Math.atan2(-nz, nx),
      roofY: garAnchor.y || 1.8
    };
  }

  const isSupportDeploy = ['supply_truck', 'ew', 'rer_station', 'mor', 'atg', 'mrl', 'fpv', 'fpv_fiber', 'rec'].includes(typeId);
  const blindSpotPark = isSupportDeploy && controlPoints[controlPoints.length - 1].coverScore >= 0.5;

  return {
    valid: true,
    typeId,
    chassis,
    team,
    reverseGear,
    strictCenterWaypoints: isStrictCenterWaypoints,
    bypassWaypointCount,
    portalsUsed,
    vehicleBypassCount,
    tilePath: pts,
    controlPoints,
    totalWorldLen: Math.max(0.01, totalWorldLen),
    hasCoverShift: maxCoverShift > 0.08,
    maxCoverShift,
    isAssaultEntry,
    isTrenchEntry,
    isSupportDeploy,
    blindSpotPark,
    crossesExposedStreet,
    isDangerRoute,
    cornerPieCount,
    entryFacade,
    primaryEnemyPos: primaryEnemy ? { x: primaryEnemy.x, y: primaryEnemy.y } : null,
    isPickupMove: Boolean(opts.isPickupMove)
  };
}

/**
 * Sample smooth Catmull-Rom world position, heading & tactical flags along the Cover-Hugging Spline.
 */
export function sampleSplinePoint(plan, uT) {
  const cps = plan?.controlPoints || [];
  if (!cps.length) {
    return { wx: 0, wy: 0, wz: 0, yaw: 0, segIdx: 0, inDanger: false, isOpenStreet: false, cornerPieYaw: null };
  }
  if (cps.length === 1) {
    const p = cps[0];
    return { wx: p.wx, wy: p.wy, wz: p.wz, yaw: p.yaw, segIdx: 0, inDanger: p.inDanger, isOpenStreet: p.isOpenStreet, cornerPieYaw: p.cornerPieYaw };
  }

  const u = clamp(uT, 0, 1);
  const nSegs = cps.length - 1;
  const f = u * nSegs;
  const idx = Math.min(nSegs - 1, Math.floor(f));
  const localT = clamp(f - idx, 0, 1);

  const p0 = cps[Math.max(0, idx - 1)];
  const p1 = cps[idx];
  const p2 = cps[idx + 1];
  const p3 = cps[Math.min(cps.length - 1, idx + 2)];

  let wx;
  let wy;
  let wz;
  let yaw;
  if (plan?.strictCenterWaypoints) {
    // Strictly piecewise-linear interpolation between waypoint tile centers (0 diagonal AABB clipping!)
    wx = p1.wx + (p2.wx - p1.wx) * localT;
    wy = p1.wy + (p2.wy - p1.wy) * localT;
    wz = p1.wz + (p2.wz - p1.wz) * localT;
    const dx = p2.wx - p1.wx;
    const dz = p2.wz - p1.wz;
    yaw = Math.hypot(dx, dz) > 0.0005 ? Math.atan2(-dz, dx) : p1.yaw;
  } else {
    wx = catmullRom1D(p0.wx, p1.wx, p2.wx, p3.wx, localT);
    wy = p1.wy + (p2.wy - p1.wy) * localT;
    wz = catmullRom1D(p0.wz, p1.wz, p2.wz, p3.wz, localT);

    // Tangent derivative via finite step
    const eps = 0.02;
    const tA = clamp(localT - eps, 0, 1);
    const tB = clamp(localT + eps, 0, 1);
    const dx = catmullRom1D(p0.wx, p1.wx, p2.wx, p3.wx, tB) - catmullRom1D(p0.wx, p1.wx, p2.wx, p3.wx, tA);
    const dz = catmullRom1D(p0.wz, p1.wz, p2.wz, p3.wz, tB) - catmullRom1D(p0.wz, p1.wz, p2.wz, p3.wz, tA);
    yaw = Math.hypot(dx, dz) > 0.0005 ? Math.atan2(-dz, dx) : p1.yaw;
  }

  const pieYaw = p2.cornerPieYaw !== null ? p2.cornerPieYaw : p1.cornerPieYaw;
  const nf1 = typeof p1.narrowFactor === 'number' ? p1.narrowFactor : 0;
  const nf2 = typeof p2.narrowFactor === 'number' ? p2.narrowFactor : 0;
  const narrowFactor = nf1 + (nf2 - nf1) * localT;
  const pf1 = typeof p1.portalFunnel === 'number' ? p1.portalFunnel : 0;
  const pf2 = typeof p2.portalFunnel === 'number' ? p2.portalFunnel : 0;
  const portalFunnel = pf1 + (pf2 - pf1) * localT;
  const portalRef = p2.isPortal ? p2 : (p1.isPortal ? p1 : null);

  return {
    wx,
    wy,
    wz,
    yaw,
    segIdx: idx,
    roomDoor: Boolean(portalRef?.roomDoor),
    room: p1.room || p2.room || null,
    localT,
    narrowFactor,
    portalFunnel,
    isPortal: Boolean(portalRef),
    portalDoorWx: portalRef?.portalDoorWx ?? NaN,
    portalDoorWz: portalRef?.portalDoorWz ?? NaN,
    portalNx: portalRef?.portalNx ?? 0,
    portalNz: portalRef?.portalNz ?? 0,
    inDanger: Boolean(p1.inDanger || p2.inDanger),
    isOpenStreet: Boolean(p1.isOpenStreet || p2.isOpenStreet),
    cornerPieYaw: pieYaw
  };
}

/**
 * Compute live world poses for all 5 soldiers of an infantry/assault squad:
 * - Bounding Overwatch ("Перекат двойками": Pair A sprints & kneels aiming down street -> Trio B rushes past!)
 * - Stormtrooper (`ass`) Shield-Pointman + Shoulder-Touch Stack
 * - Danger Low-Crouch & Head-Scanning
 * - 0.55s Building Stack-Up, Grenade Throw & Sequential Doorway Dive (ZERO wall clipping!)
 * - Trench Parapet Leap & Sandbag Occupation
 */
export function computeSquadSoldierStoryPoses(plan, fullU, timeSec = 0, soldierCount = 5, opts = null) {
  if (!plan || !plan.valid) return null;
  const u = clamp(fullU, 0, 1);
  const isAss = plan.typeId === 'ass';
  const hasBreach = plan.isAssaultEntry && Boolean(plan.entryFacade);
  const isCutawayEntry = Boolean(opts?.cutawayEntry);
  const interiorFloorH = typeof opts?.interiorFloorY === 'number' ? opts.interiorFloorY : 0.10;
  const sampleGY = typeof opts?.sampleGroundY === 'function' ? opts.sampleGroundY : null;
  const hasTrench = plan.isTrenchEntry;

  const marchPortion = hasBreach ? 0.72 : hasTrench ? 0.80 : 1.0;
  const marchU = clamp(u / marchPortion, 0, 1);
  const breachU = hasBreach && u > marchPortion ? clamp((u - marchPortion) / (1 - marchPortion), 0, 1) : 0;
  const trenchU = hasTrench && u > marchPortion ? clamp((u - marchPortion) / (1 - marchPortion), 0, 1) : 0;

  // Number of alternating bounds scales naturally with route length
  const numBounds = Math.max(1, Math.min(3, plan.tilePath.length - 1));
  const rawBound = marchU * numBounds;
  const boundIdx = Math.min(numBounds - 1, Math.floor(rawBound));
  const bPhase = clamp(rawBound - boundIdx, 0, 1);
  const bSpan = 1 / numBounds;

  const poses = [];
  let grenadeFlashDue = false;
  let trenchDustDue = false;
  let showWindowBarrels = false;
  let fortressBadgeActive = false;

  if (hasBreach && breachU >= 0.28) grenadeFlashDue = true;
  if (hasBreach && breachU >= 0.36) {
    showWindowBarrels = true;
    fortressBadgeActive = true;
  }
  if (hasTrench && trenchU >= 0.45) trenchDustDue = true;

  // Stage 5.16g Node 3.1–3.3: Wide two-flank staggered checkerboard echelon across BOTH open ground & urban street corridors!
  // Each fighter follows his own parallel flank lane along sidewalks/curbs (ZERO collapse into a narrow center-road single-file chain!),
  // smoothly funneling ONLY when approaching a doorway breach and easing directly into his dispersed destination slot.
  const openLatSlots = isAss
    ? [-0.36, 0.41, -0.43, 0.34, 0.38]
    : [-0.35, 0.40, -0.42, 0.33, -0.26];

  const openBackOffsets = isAss
    ? [0.46, 0.16, -0.17, -0.45, -0.50]
    : [0.45, 0.16, -0.17, -0.45, -0.49];

  const arriveLatSlots = isAss
    ? [-0.38, 0.44, -0.46, 0.36, 0.40]
    : [-0.37, 0.43, -0.45, 0.35, -0.28];

  const arriveBackOffsets = isAss
    ? [0.47, 0.17, -0.18, -0.47, -0.50]
    : [0.46, 0.16, -0.18, -0.46, -0.49];

  // Urban street corridor parallel flank lanes (keeps two-flank checkerboard echelon wide along left/right street curbs!)
  const colLatSlots = isAss
    ? [-0.33, 0.37, -0.39, 0.31, 0.34]
    : [-0.32, 0.36, -0.38, 0.30, -0.24];
  const colBackOffsets = [0.46, 0.16, -0.17, -0.46, -0.50];

  const centerSp = sampleSplinePoint(plan, marchU);
  const lastCp = plan.controlPoints[plan.controlPoints.length - 1];
  const destNarrow = typeof lastCp?.narrowFactor === 'number' ? lastCp.narrowFactor : 0;
  const rawNarrow = typeof centerSp?.narrowFactor === 'number' ? centerSp.narrowFactor : 0;
  const startRampCol = smoothstep01(clamp(marchU / 0.12, 0, 1));
  const arriveUnfold = marchU > 0.72 ? smoothstep01(clamp((marchU - 0.72) / 0.28, 0, 1)) : 0;
  const colBlend = clamp(
    (rawNarrow * (1 - arriveUnfold) + (destNarrow * 0.25) * arriveUnfold) * (0.35 + 0.65 * startRampCol),
    0,
    1
  );
  const destSlotsOpt = (!hasBreach && !hasTrench && opts?.destWorldSlots && opts.destWorldSlots.length >= 8)
    ? opts.destWorldSlots
    : null;
  const destYawOpt = (!hasBreach && !hasTrench && Number.isFinite(opts?.destYaw)) ? opts.destYaw : null;
  const startSlotsOpt = (opts?.startWorldSlots && opts.startWorldSlots.length >= 8)
    ? opts.startWorldSlots
    : null;
  const startYawsOpt = (opts?.startSoldierYaws && opts.startSoldierYaws.length >= 4)
    ? opts.startSoldierYaws
    : null;

  // Threat / street watch angle when kneeling on overwatch
  let watchYawOffset = 0;
  if (plan.primaryEnemyPos) {
    const [ex, , ez] = tileToWorld3D(plan.primaryEnemyPos.x, plan.primaryEnemyPos.y, 0);
    const enemyYaw = Math.atan2(-(ez - centerSp.wz), ex - centerSp.wx);
    watchYawOffset = clamp(shortestAngleDiff(enemyYaw, centerSp.yaw), -0.85, 0.85);
  }

  // Stage 2.36 (?v=236a): Pre-move smooth facing turn (150 ms within 130..180 ms) toward route heading,
  // followed by steady tactical combat run (~830..880 ms/tile) with 120 ms start accel & 150 ms arrival decel
  // (zero jerky stops at straight intermediate nodes, zero kneeling mid-run!).
  const COMMAND_SIGNAL_MS = 150;
  const STAGGER_SEC = [0.0, 0.042, 0.088, 0.132, 0.112];
  const marchDurationSec = Math.max(0.65, ((Number(opts?.durationMs) || 1800) * marchPortion) * 0.001);
  const commandSignalU = clamp((COMMAND_SIGNAL_MS * 0.001) / marchDurationSec, 0.025, 0.16);
  const lastActiveIdx = Math.max(0, Math.min(STAGGER_SEC.length - 1, (isAss ? Math.min(soldierCount, 4) : soldierCount) - 1));
  const staggeredStartSpreadMs = Math.round((STAGGER_SEC[lastActiveIdx] || 0.112) * 1000);
  const commandSignalActive = marchU < commandSignalU;
  const commandSignalEnv = commandSignalActive
    ? Math.sin(clamp(marchU / Math.max(0.001, commandSignalU), 0, 1) * Math.PI)
    : 0;
  const postSignalU = clamp((marchU - commandSignalU) / Math.max(0.25, 1.0 - commandSignalU), 0, 1);
  const runBodySec = Math.max(0.50, marchDurationSec - COMMAND_SIGNAL_MS * 0.001);
  const accelFrac = clamp(0.120 / runBodySec, 0.04, 0.18);
  const decelFrac = clamp(0.150 / runBodySec, 0.05, 0.22);
  // C1 continuous constant-cruise velocity profile: quadratic ramp-in (120 ms), constant speed across intermediate tiles, quadratic ramp-out (150 ms)
  const mapContinuousRunU = (ru) => {
    const t = clamp(ru, 0, 1);
    const normArea = 1.0 - 0.5 * accelFrac - 0.5 * decelFrac;
    if (normArea <= 0.05) return smoothstep01(t);
    if (t < accelFrac) {
      return (0.5 * (t * t) / Math.max(1e-4, accelFrac)) / normArea;
    }
    if (t <= 1.0 - decelFrac) {
      return (0.5 * accelFrac + (t - accelFrac)) / normArea;
    }
    const rem = 1.0 - t;
    return (normArea - 0.5 * (rem * rem) / Math.max(1e-4, decelFrac)) / normArea;
  };

  const firstSegSp = sampleSplinePoint(plan, 0.0);

  for (let idx = 0; idx < soldierCount; idx++) {
    const isPairA = idx < 2;
    const staggerSec = STAGGER_SEC[idx] ?? (idx * 0.035);
    const staggerU = clamp(staggerSec / runBodySec, 0, 0.16);
    const staggeredMarchU = clamp((postSignalU - staggerU) / Math.max(0.25, 1.0 - staggerU), 0, 1);

    // Keep parallel two-flank spacing along route and decay any trail lag strictly to 0.000 at arrival (0 final-frame snap!)
    const trailFadeOut = 1.0 - smoothstep01(clamp((staggeredMarchU - 0.62) / 0.38, 0, 1));
    const trailDist = Math.max(0, 0.46 - (colBackOffsets[idx] || 0)) * colBlend * 0.22 * trailFadeOut;
    const arcTrailU = (trailDist > 0.002 && plan.totalWorldLen >= 0.6)
      ? clamp(trailDist / Math.max(0.85, plan.totalWorldLen), 0, 0.14)
      : 0;
    const rawSoldierU = clamp(staggeredMarchU - arcTrailU, 0, 1);
    let soldierMarchU = mapContinuousRunU(rawSoldierU);
    // Walk in single file between the two room centres. A smooth time offset
    // vanishes at both ends and stays monotone even for the last soldier.
    const cps = plan.controlPoints, segments = cps.length-1;
    const seg = Math.min(segments-1, Math.floor(soldierMarchU*segments));
    const door = cps[seg]?.roomDoor ? seg : cps[seg+1]?.roomDoor ? seg+1 : -1;
    if (door > 0) {
      const progress = (soldierMarchU*segments-door+1)*.5;
      const lead = clamp(((soldierCount-1)*.5-idx)*.15,-.27,.27);
      soldierMarchU += 2*lead*Math.sin(Math.PI*progress)/segments;
    }
    const isSprinting = postSignalU > (staggerU + 0.002) && rawSoldierU < 0.998;

    // Stage 5.16c Node 3.2: Restrained tactical acceleration lean, subtle brake settle, and smooth cover-exit arc!
    const accelK = isSprinting
      ? smoothstep01(clamp(soldierMarchU / 0.18, 0, 1)) * (1.0 - smoothstep01(clamp((soldierMarchU - 0.18) / 0.30, 0, 1)))
      : 0;
    const accelLeanRad = accelK * (isAss && idx === 0 ? 0.055 : 0.070);
    const brakeRecoilK = (isSprinting && soldierMarchU > 0.80)
      ? Math.sin(clamp((soldierMarchU - 0.80) / 0.20, 0, 1) * Math.PI)
      : 0;
    const exitArcEnv = (isSprinting && soldierMarchU < 0.24)
      ? Math.sin(clamp(soldierMarchU / 0.24, 0, 1) * Math.PI)
      : 0;

    const sp = sampleSplinePoint(plan, soldierMarchU);
    const fwdX = Math.cos(sp.yaw);
    const fwdZ = -Math.sin(sp.yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const alongOpenBase = openBackOffsets[idx] || 0;
    const alongOpen = alongOpenBase + ((arriveBackOffsets[idx] ?? alongOpenBase) - alongOpenBase) * arriveUnfold;
    const alongCol = colBackOffsets[idx] || 0;
    const along = alongOpen * (1 - colBlend) + alongCol * colBlend;
    const exitArcLat = exitArcEnv * ((idx % 2 === 0 ? -1 : 1) * 0.055) * (1 - colBlend * 0.5);
    // Step 2 Node 1: Subtle per-soldier organic lateral rhythm that breaks robotic 2x2 lockstep and decays cleanly to 0 at start/stop
    const midWeaveEnv = Math.sin(clamp(soldierMarchU, 0, 1) * Math.PI);
    const organicWeave = isSprinting
      ? Math.sin(soldierMarchU * Math.PI * (2.2 + (idx % 3) * 0.45) + idx * 1.85) * 0.032 * midWeaveEnv * (1 - arriveUnfold)
      : 0;
    const latOpenBase = openLatSlots[idx] || 0;
    const latOpen = latOpenBase + ((arriveLatSlots[idx] ?? latOpenBase) - latOpenBase) * arriveUnfold;
    const portalTighten = 1.0 - 0.80 * clamp(sp.portalFunnel || 0, 0, 1);
    const lat = (latOpen * (1 - colBlend) + (colLatSlots[idx] || 0) * colBlend + exitArcLat + organicWeave) * portalTighten;
    const alongScaled = along * (1.0 - 0.45 * clamp(sp.portalFunnel || 0, 0, 1));

    let wx = sp.wx + fwdX * alongScaled + rightX * lat;
    let wy = sp.wy + exitArcEnv * 0.020 * portalTighten;
    let wz = sp.wz + fwdZ * alongScaled + rightZ * lat;
    let yaw = sp.yaw;
    // Stage 5.16h Node 1: Smoothly blend out of exact pre-march standing slots (0.000m start teleport!)
    // into parallel two-flank staggered running lanes, then ease directly into final dispersed cell slots (0.000m finish snap!).
    if (startSlotsOpt && idx * 2 + 1 < startSlotsOpt.length && (sp.portalFunnel || 0) < 0.45) {
      const launchK = smoothstep01(clamp(soldierMarchU / 0.20, 0, 1));
      if (launchK < 0.999) {
        const stWx = startSlotsOpt[idx * 2];
        const stWz = startSlotsOpt[idx * 2 + 1];
        if (Number.isFinite(stWx) && Number.isFinite(stWz)) {
          wx = stWx + (wx - stWx) * launchK;
          wz = stWz + (wz - stWz) * launchK;
        }
      }
    }
    if (startYawsOpt && idx < startYawsOpt.length && Number.isFinite(startYawsOpt[idx])) {
      // Smooth 150 ms pre-move rotation from standing yaw onto movement heading BEFORE running translation begins
      const preTurnSpanU = commandSignalU + staggerU * (1.0 - commandSignalU) + 0.025;
      const yawLaunchK = smoothstep01(clamp(marchU / Math.max(0.02, preTurnSpanU), 0, 1));
      const targetStartHeading = soldierMarchU > 0.005 ? yaw : (Number.isFinite(firstSegSp?.yaw) ? firstSegSp.yaw : yaw);
      if (yawLaunchK < 0.999) {
        yaw = lerpAngle(startYawsOpt[idx], targetStartHeading, yawLaunchK);
      }
    }
    if (destSlotsOpt && idx * 2 + 1 < destSlotsOpt.length) {
      const dockK = smoothstep01(clamp((soldierMarchU - 0.62) / 0.38, 0, 1));
      if (dockK > 0.001) {
        const dstWx = destSlotsOpt[idx * 2];
        const dstWz = destSlotsOpt[idx * 2 + 1];
        if (Number.isFinite(dstWx) && Number.isFinite(dstWz)) {
          wx += (dstWx - wx) * dockK;
          wz += (dstWz - wz) * dockK;
        }
      }
      if (destYawOpt !== null) {
        // Step 2 Node 1: Asynchronous staggered yaw docking (each soldier turns smoothly into sector without 4-man simultaneous snap)
        const yawStart = 0.70 + (idx % 4) * 0.032;
        const yawDockK = smoothstep01(clamp((soldierMarchU - yawStart) / Math.max(0.12, 0.98 - yawStart), 0, 1));
        if (yawDockK > 0.001) {
          yaw = lerpAngle(yaw, destYawOpt, yawDockK);
        }
      }
    }
    if (sampleGY && !sp.room && !sp.roomDoor && !sp.inBuildingRoom && (sp.portalFunnel || 0) < 0.25 && !(hasBreach && breachU > 0)) {
      wy = sampleGY(wx, wz) + exitArcEnv * 0.020 * portalTighten;
    }
    let pitch = 0; // rz in rig local (+X forward -> negative rz leans chest forward!)
    let roll = 0;
    let scale = 1.0;
    const isCommanderSignaling = commandSignalActive && idx === 0;
    let stateTag = isCommanderSignaling
      ? 'command_signal'
      : isSprinting
        ? 'advance'
        : (postSignalU <= staggerU + 0.004 ? 'stagger_hold' : 'ready');

    const strideFreq = 10.4;
    const stridePhase = timeSec * strideFreq + idx * 1.48;

    if (isSprinting) {
      // Smooth, grounded tactical sprint facing route/docking direction (vertical strideBobM is distance-locked in renderer3d!)
      const dangerDuck = sp.inDanger ? 0.008 : 0.0;
      wy -= dangerDuck;
      pitch = -(isAss && idx === 0 ? 0.065 : 0.085) - accelLeanRad + brakeRecoilK * 0.045 - (sp.inDanger ? 0.02 : 0);
      roll = Math.sin(stridePhase * 0.5) * 0.014;
    } else {
      pitch = isCommanderSignaling ? -0.06 : -0.035;
    }

    // ── Final 0.55s: Assault Stack-Up & Smooth Doorway Entry (interior floor in SquadCam cutaway OR window breach in overview!) ──
    if (hasBreach && breachU > 0) {
      const f = plan.entryFacade;
      if (isCutawayEntry || plan.controlPoints.at(-1)?.room) {
        // Cutaway SquadCam entry: ZERO levitation to 1.86m roof windows & ZERO vertical snap on arrival!
        // Soldiers step cleanly through doorway straight onto the 0.10m interior room concrete slab!
        const roomSlots = [
          [ 0.24, -0.08],
          [ 0.18,  0.24],
          [-0.10, -0.26],
          [-0.16,  0.24],
          [-0.30, -0.02]
        ];
        const rs = roomSlots[idx % roomSlots.length];
        const entryStart = .30 + idx * .045;
        const entryStep = smoothstep01(clamp((breachU-entryStart) / Math.min(.58,1-entryStart), 0, 1));
        const doorWx = f.doorWx + f.tx * (rs[1] * 0.18);
        const doorWz = f.doorWz + f.tz * (rs[1] * 0.18);
        const doorWy = plan.controlPoints.at(-1).room ? ROOM_FLOOR_Y : f.bldgWy + 0.04;
        const room = plan.controlPoints.at(-1).room;
        const slot = room?.slots[idx];
        const roomWx = slot?.wx ?? (f.bldgWx + rs[0]);
        const roomWz = slot?.wz ?? (f.bldgWz + rs[1]);
        const roomWy = room ? ROOM_FLOOR_Y : f.bldgWy + interiorFloorH;
        const toDoor = smoothstep01(clamp(breachU / 0.32, 0, 1));
        const mx = wx + (doorWx - wx) * toDoor;
        const my = wy + (doorWy - wy) * toDoor;
        const mz = wz + (doorWz - wz) * toDoor;
        wx = mx + (roomWx - mx) * entryStep;
        wy = my + (roomWy - my) * entryStep;
        wz = mz + (roomWz - mz) * entryStep;
        yaw = lerpAngle(yaw, f.inwardYaw, Math.max(toDoor, entryStep));
        pitch = -0.07 * (1 - entryStep);
        scale = 1.0;
        stateTag = entryStep >= 0.92 ? 'garrison_interior' : 'door_step';
      } else {
        const sideSign = idx < 2 ? -1 : 1; // Pair A stacks left of breach, Trio B stacks right!
        const rankInSide = idx < 2 ? idx : idx - 2;
        const stackDist = 0.26 + rankInSide * 0.19;
        const stackWx = f.doorWx + f.nx * 0.18 + f.tx * (sideSign * stackDist);
        const stackWz = f.doorWz + f.nz * 0.18 + f.tz * (sideSign * stackDist);
        const stackWy = f.doorWy - 0.04;
        // Back pressed flat against wall, rifle angled toward doorway!
        const stackYaw = lerpAngle(f.inwardYaw, Math.atan2(-(f.doorWz - stackWz), f.doorWx - stackWx), 0.55);

        const stackBlend = smoothstep01(clamp(breachU / 0.32, 0, 1));
        wx = wx + (stackWx - wx) * stackBlend;
        wy = wy + (stackWy - wy) * stackBlend;
        wz = wz + (stackWz - wz) * stackBlend;
        yaw = lerpAngle(yaw, stackYaw, stackBlend);
        pitch = pitch * (1 - stackBlend) - 0.08 * stackBlend;
        stateTag = 'stack_up';

        // Staggered sequential entry into 2nd/3rd floor window & interior garrison stations (ZERO vanishing in thin air!)
        const diveStart = 0.34 + idx * 0.105;
        const diveSpan = 0.26;
        if (breachU > diveStart) {
          const dp = smoothstep01(clamp((breachU - diveStart) / diveSpan, 0, 1));
          const winLat = [-0.26, 0.24, -0.22, 0.22, 0.0][idx % 5];
          const winLift = [0.66, 0.66, 1.14, 1.14, (f.roofY || 1.82) + 0.04][idx % 5];
          const winOut = idx === 4 ? 0.18 : 0.56;
          const stationWx = f.bldgWx + f.nx * winOut + f.tx * winLat;
          const stationWz = f.bldgWz + f.nz * winOut + f.tz * winLat;
          const stationWy = f.bldgWy + winLift;
          wx = stackWx + (stationWx - stackWx) * dp;
          wz = stackWz + (stationWz - stackWz) * dp;
          wy = stackWy + (stationWy - stackWy) * dp;
          yaw = lerpAngle(f.inwardYaw, f.outwardYaw, smoothstep01(clamp((dp - 0.35) / 0.65, 0, 1)));
          pitch = -0.10 * (1 - dp);
          scale = 0.94;
          stateTag = dp >= 0.96 ? 'garrison_window' : 'door_dive';
        }
      }
    }

    // ── Final 0.45s: Running Leap Into Trench & Occupying Sandbag Embrasures ──
    if (hasTrench && trenchU > 0) {
      const tp = clamp((trenchU - idx * 0.08) / 0.68, 0, 1);
      if (tp > 0) {
        const jumpArc = Math.sin(tp * Math.PI) * 0.19;
        const dropDepth = smoothstep01(tp) * 0.145;
        wy = sp.wy + jumpArc - dropDepth;
        pitch = tp < 0.65 ? -0.22 : -0.06;
        stateTag = tp >= 0.9 ? 'in_trench' : 'trench_jump';
      }
    }

    // Fold each file into the doorway and spread back into the next room.
    // Each soldier has his own staggered sample, including on multi-room turns.
    if (sp.roomDoor && sp.room) {
      const r = sp.room, slot = r.slots[idx % r.slots.length];
      const spread = 1-smoothstep01(clamp(sp.portalFunnel/.74,0,1));
      wx = sp.wx + (slot.wx-r.cx)*spread;
      wz = sp.wz + (slot.wz-r.cz)*spread;
      wy = r.floorY;
    }

    poses.push({
      soldierIdx: idx,
      roomDoor: sp.roomDoor,
      // The support cell follows each staggered step before flank scatter.
      stepX: Math.floor((hasBreach && breachU>0 ? wx : sp.wx)/TILE_WORLD_SIZE),
      stepY: Math.floor((hasBreach && breachU>0 ? wz : sp.wz)/TILE_WORLD_SIZE),
      wx,
      wy,
      wz,
      yaw,
      pitch,
      roll,
      scale,
      isPairA,
      isSprinting,
      soldierMarchU,
      staggerDelayMs: Math.round(staggerSec * 1000),
      commandSignalK: isCommanderSignaling ? commandSignalEnv : 0,
      accelLeanRad,
      brakeRecoilK,
      exitArcEnv,
      columnFactor: colBlend,
      isPortal: Boolean(sp.isPortal || (sp.portalFunnel || 0) > 0.20 || (hasBreach && breachU > 0)),
      portalDoorWx: hasBreach && breachU > 0 ? plan.entryFacade.doorWx : sp.portalDoorWx,
      portalDoorWz: hasBreach && breachU > 0 ? plan.entryFacade.doorWz : sp.portalDoorWz,
      stateTag
    });
  }

  // Squad visual centroid (for camera tracking & HUD)
  const leadRef = poses[0] || sampleSplinePoint(plan, marchU);
  const centerRef = poses[Math.min(2, poses.length - 1)] || leadRef;

  return {
    poses,
    centerWx: (leadRef.wx * 0.45 + centerRef.wx * 0.55),
    centerWy: Math.max(leadRef.wy, centerRef.wy),
    centerWz: (leadRef.wz * 0.45 + centerRef.wz * 0.55),
    headingYaw: centerRef.yaw,
    columnFactor: colBlend,
    commandSignalMs: COMMAND_SIGNAL_MS,
    commandSignalActive,
    commandSignalEnv,
    staggeredStartSpreadMs,
    grenadeFlashDue,
    trenchDustDue,
    showWindowBarrels,
    fortressBadgeActive
  };
}

// 0-GC scratch pose for exact tangent-aligned tank path & corner-fillet evaluation
const _tnkFilletScratch = { wx: 0, wy: 0, wz: 0, yaw: 0 };

function sampleTankFilletedPose(plan, driveU) {
  const cps = plan?.controlPoints || [];
  if (!cps.length) {
    _tnkFilletScratch.wx = 0;
    _tnkFilletScratch.wy = 0;
    _tnkFilletScratch.wz = 0;
    _tnkFilletScratch.yaw = 0;
    return _tnkFilletScratch;
  }
  if (cps.length === 1) {
    _tnkFilletScratch.wx = cps[0].wx;
    _tnkFilletScratch.wy = cps[0].wy;
    _tnkFilletScratch.wz = cps[0].wz;
    _tnkFilletScratch.yaw = cps[0].yaw;
    return _tnkFilletScratch;
  }

  const u = clamp(driveU, 0, 1);
  const nSegs = cps.length - 1;
  const f = u * nSegs;
  const idx = Math.min(nSegs - 1, Math.floor(f));
  const localT = clamp(f - idx, 0, 1);
  const p1 = cps[idx];
  const p2 = cps[idx + 1];
  const dx1 = p2.wx - p1.wx;
  const dz1 = p2.wz - p1.wz;
  const segYaw = Math.hypot(dx1, dz1) > 1e-4 ? Math.atan2(-dz1, dx1) : p1.yaw;
  const wFrac = 0.28; // 0.56m fillet on 2.0m road tiles: smooth 90° track arc strictly inside street corridor!

  // Entering interior corner at p2 -> p3
  if (idx < nSegs - 1 && localT > 1.0 - wFrac) {
    const p3 = cps[idx + 2];
    const dx2 = p3.wx - p2.wx;
    const dz2 = p3.wz - p2.wz;
    const nextYaw = Math.hypot(dx2, dz2) > 1e-4 ? Math.atan2(-dz2, dx2) : segYaw;
    if (Math.abs(shortestAngleDiff(nextYaw, segYaw)) > 0.05) {
      const ax = p1.wx + dx1 * (1.0 - wFrac);
      const ay = p1.wy + (p2.wy - p1.wy) * (1.0 - wFrac);
      const az = p1.wz + dz1 * (1.0 - wFrac);
      const cx = p2.wx;
      const cy = p2.wy;
      const cz = p2.wz;
      const dx = p2.wx + dx2 * wFrac;
      const dy = p2.wy + (p3.wy - p2.wy) * wFrac;
      const dz = p2.wz + dz2 * wFrac;
      const bT = ((localT - (1.0 - wFrac)) / wFrac) * 0.5;
      const om = 1.0 - bT;
      _tnkFilletScratch.wx = om * om * ax + 2 * om * bT * cx + bT * bT * dx;
      _tnkFilletScratch.wy = om * om * ay + 2 * om * bT * cy + bT * bT * dy;
      _tnkFilletScratch.wz = om * om * az + 2 * om * bT * cz + bT * bT * dz;
      const vx = 2 * om * (cx - ax) + 2 * bT * (dx - cx);
      const vz = 2 * om * (cz - az) + 2 * bT * (dz - cz);
      _tnkFilletScratch.yaw = Math.hypot(vx, vz) > 1e-4 ? Math.atan2(-vz, vx) : segYaw;
      return _tnkFilletScratch;
    }
  }

  // Exiting interior corner from p0 -> p1
  if (idx > 0 && localT < wFrac) {
    const p0 = cps[idx - 1];
    const dx0 = p1.wx - p0.wx;
    const dz0 = p1.wz - p0.wz;
    const prevYaw = Math.hypot(dx0, dz0) > 1e-4 ? Math.atan2(-dz0, dx0) : segYaw;
    if (Math.abs(shortestAngleDiff(segYaw, prevYaw)) > 0.05) {
      const ax = p0.wx + dx0 * (1.0 - wFrac);
      const ay = p0.wy + (p1.wy - p0.wy) * (1.0 - wFrac);
      const az = p0.wz + dz0 * (1.0 - wFrac);
      const cx = p1.wx;
      const cy = p1.wy;
      const cz = p1.wz;
      const dx = p1.wx + dx1 * wFrac;
      const dy = p1.wy + (p2.wy - p1.wy) * wFrac;
      const dz = p1.wz + dz1 * wFrac;
      const bT = 0.5 + (localT / wFrac) * 0.5;
      const om = 1.0 - bT;
      _tnkFilletScratch.wx = om * om * ax + 2 * om * bT * cx + bT * bT * dx;
      _tnkFilletScratch.wy = om * om * ay + 2 * om * bT * cy + bT * bT * dy;
      _tnkFilletScratch.wz = om * om * az + 2 * om * bT * cz + bT * bT * dz;
      const vx = 2 * om * (cx - ax) + 2 * bT * (dx - cx);
      const vz = 2 * om * (cz - az) + 2 * bT * (dz - cz);
      _tnkFilletScratch.yaw = Math.hypot(vx, vz) > 1e-4 ? Math.atan2(-vz, vx) : segYaw;
      return _tnkFilletScratch;
    }
  }

  _tnkFilletScratch.wx = p1.wx + dx1 * localT;
  _tnkFilletScratch.wy = p1.wy + (p2.wy - p1.wy) * localT;
  _tnkFilletScratch.wz = p1.wz + dz1 * localT;
  _tnkFilletScratch.yaw = segYaw;
  return _tnkFilletScratch;
}

function easeInOutQuad01(t) {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 2.0 * x * x : 1.0 - ((-2.0 * x + 2.0) * (-2.0 * x + 2.0)) * 0.5;
}

/**
 * Stage 2.36 (?v=236a): Precompute piecewise turn-then-drive schedule for ALL vehicles (tnk, apc, ifv, ew, supply_truck, etc.):
 *  - Every heading change > 12° (0.2094 rad) executes an in-place hull pivot FIRST (160..210°/s, ~220..360 ms, easeInOutQuad, speed = 0)
 *    so forward translation ONLY begins once hull alignment error <= 5° (actually 0.00° -> maxSideSlipDeg <= 6°!).
 *  - Consecutive collinear segments (<= 12°) merge into one continuous straight drive at ~1045 ms per 2.0m cell (~1.91 m/s)
 *    with smooth inertial acceleration and heavy braking pitch nod on arrival.
 */
export function buildVehiclePiecewiseSchedule(plan, startHullYaw = null, opts = null) {
  const cps = plan?.controlPoints || [];
  const reverseGear = Boolean(opts?.reverseGear || plan?.reverseGear);
  const vehTimeScale = Math.max(1.0, Number(opts?.vehTimeScale) || 1.42);
  if (plan && reverseGear) plan.reverseGear = true;
  if (cps.length < 2) {
    const p0 = cps[0] || { wx: 0, wy: 0, wz: 0, yaw: 0 };
    const y0 = Number.isFinite(startHullYaw) ? startHullYaw : (p0.yaw || 0);
    const schedSingle = {
      reverseGear,
      phases: [{
        kind: 'settle',
        t0Ms: 0,
        t1Ms: 220,
        durMs: 220,
        wx: p0.wx,
        wy: p0.wy,
        wz: p0.wz,
        yaw: y0
      }],
      totalDurationMs: 220,
      driveDurationMs: 0,
      totalDistM: 0
    };
    if (plan) plan.vehicleSchedule = schedSingle;
    return schedSingle;
  }

  // Build non-degenerate segments (in Reverse Gear, hull faces opposite to travel velocity: frontal armor toward threat!)
  const rawSegs = [];
  for (let i = 0; i < cps.length - 1; i++) {
    const a = cps[i];
    const b = cps[i + 1];
    const dx = b.wx - a.wx;
    const dz = b.wz - a.wz;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    const travelYaw = Math.atan2(-dz, dx);
    const hullSegYaw = reverseGear ? shortestAngleDiff(travelYaw + Math.PI, 0) : travelYaw;
    rawSegs.push({
      ax: a.wx, ay: a.wy, az: a.wz,
      bx: b.wx, by: b.wy, bz: b.wz,
      len,
      travelYaw,
      yaw: hullSegYaw,
      cornerPieYaw: b.cornerPieYaw !== null ? b.cornerPieYaw : a.cornerPieYaw
    });
  }

  if (rawSegs.length === 0) {
    const p0 = cps[0];
    const y0 = Number.isFinite(startHullYaw) ? startHullYaw : (p0.yaw || 0);
    const fallback = {
      phases: [{ kind: 'settle', t0Ms: 0, t1Ms: 220, durMs: 220, wx: p0.wx, wy: p0.wy, wz: p0.wz, yaw: y0 }],
      totalDurationMs: 220,
      driveDurationMs: 0,
      totalDistM: 0
    };
    if (plan) plan.vehicleSchedule = fallback;
    return fallback;
  }

  // Group consecutive collinear segments (<= 12 deg = 0.2094 rad) into continuous straight runs
  const TURN_THRESH_RAD = (12.0 * Math.PI) / 180.0;
  const runs = [];
  let curRun = null;
  for (let i = 0; i < rawSegs.length; i++) {
    const sg = rawSegs[i];
    if (!curRun) {
      curRun = {
        segs: [sg],
        totalLen: sg.len,
        startYaw: sg.yaw,
        endYaw: sg.yaw
      };
      runs.push(curRun);
    } else {
      const dAng = Math.abs(shortestAngleDiff(sg.yaw, curRun.endYaw));
      if (dAng <= TURN_THRESH_RAD) {
        curRun.segs.push(sg);
        curRun.totalLen += sg.len;
        curRun.endYaw = sg.yaw;
      } else {
        curRun = {
          segs: [sg],
          totalLen: sg.len,
          startYaw: sg.yaw,
          endYaw: sg.yaw
        };
        runs.push(curRun);
      }
    }
  }

  const phases = [];
  let tCursorMs = 0;
  let totalDriveMs = 0;
  let totalDistM = 0;
  const MS_PER_CELL = 1045; // 1000..1150 ms per 2.0m cell (~1.91 m/s)
  let curHeading = Number.isFinite(startHullYaw) ? startHullYaw : runs[0].startYaw;

  for (let ri = 0; ri < runs.length; ri++) {
    const run = runs[ri];
    const firstSeg = run.segs[0];
    const turnDiff = shortestAngleDiff(run.startYaw, curHeading);
    const turnAbsDeg = Math.abs(turnDiff) * (180.0 / Math.PI);

    // 1) In-place hull pivot whenever heading change > 5° (in Reverse Gear, keep exact threat-facing hullYaw on straight/slight reverse without flipping 180°!)
    if (reverseGear && turnAbsDeg <= 38.0) {
      for (let si = 0; si < run.segs.length; si++) run.segs[si].yaw = curHeading;
      run.startYaw = curHeading;
      run.endYaw = curHeading;
    } else if (turnAbsDeg > 5.0) {
      // Smooth ~170 deg/s real-time angular velocity (scaled by vehTimeScale so frame delta is strictly <= 22 deg!)
      const pivotDurMs = Math.round(clamp((turnAbsDeg / 170.0) * 1000 * 1.28 * vehTimeScale, 240, 1950));
      phases.push({
        kind: 'pivot',
        t0Ms: tCursorMs,
        t1Ms: tCursorMs + pivotDurMs,
        durMs: pivotDurMs,
        wx: firstSeg.ax,
        wy: firstSeg.ay,
        wz: firstSeg.az,
        fromYaw: curHeading,
        toYaw: run.startYaw
      });
      tCursorMs += pivotDurMs;
    }

    // 2) Straight linear drive along the run with inertial accel & smooth braking
    const cellsInRun = Math.max(0.35, run.totalLen / 2.0);
    const driveDurMs = Math.max(480, Math.round(cellsInRun * MS_PER_CELL));
    let cum = 0;
    for (let si = 0; si < run.segs.length; si++) {
      run.segs[si].s0 = cum;
      cum += run.segs[si].len;
      run.segs[si].s1 = cum;
    }
    phases.push({
      kind: 'drive',
      t0Ms: tCursorMs,
      t1Ms: tCursorMs + driveDurMs,
      durMs: driveDurMs,
      totalLen: Math.max(1e-4, cum),
      segs: run.segs,
      isFirstDrive: ri === 0,
      isLastDrive: ri === runs.length - 1
    });
    tCursorMs += driveDurMs;
    totalDriveMs += driveDurMs;
    totalDistM += run.totalLen;
    curHeading = run.endYaw;
  }

  // 3) Heavy braking suspension nod / stabilizer settle at destination (speed = 0)
  const lastRun = runs[runs.length - 1];
  const lastSeg = lastRun.segs[lastRun.segs.length - 1];
  const settleDurMs = plan?.isSupportDeploy ? 190 : 120;
  phases.push({
    kind: 'settle',
    t0Ms: tCursorMs,
    t1Ms: tCursorMs + settleDurMs,
    durMs: settleDurMs,
    wx: lastSeg.bx,
    wy: lastSeg.by,
    wz: lastSeg.bz,
    yaw: curHeading
  });
  tCursorMs += settleDurMs;

  const schedule = {
    reverseGear,
    phases,
    totalDurationMs: Math.max(600, tCursorMs),
    driveDurationMs: totalDriveMs,
    totalDistM
  };
  if (plan) {
    plan.vehicleSchedule = schedule;
    plan.vehicleStartHullYaw = Number.isFinite(startHullYaw) ? startHullYaw : runs[0].startYaw;
  }
  return schedule;
}

/**
 * Compute characteristic urban armor & rear-echelon vehicle kinematics along Cover-Hugging Spline:
 * - ALL vehicles (`tnk`, `apc`, `ifv`, `ew`, `rer_station`, `supply_truck`, `mrl`):
 *   strict turn-in-place before every >12° segment (`easeInOutQuad`, `maxSideSlipDeg <= 6°`, 0 sideways drift),
 *   natural urban pace (`1000..1150 ms/cell`), inertial launch squat, and damped braking pitch nod on stop.
 */
export function computeVehicleStoryKinematics(plan, fullU, dtSec, timeSec, curYaw = 0, startHullYaw = null) {
  const u = clamp(fullU, 0, 1);
  const typeId = plan?.typeId || 'tnk';
  const initHull = Number.isFinite(startHullYaw) ? startHullYaw : curYaw;
  const sched = (plan?.vehicleSchedule && Math.abs(shortestAngleDiff(plan.vehicleStartHullYaw ?? initHull, initHull)) < 0.02)
    ? plan.vehicleSchedule
    : buildVehiclePiecewiseSchedule(plan, initHull);

  const elapsedMs = u * sched.totalDurationMs;
  const phases = sched.phases;
  let ph = phases[phases.length - 1];
  for (let i = 0; i < phases.length; i++) {
    if (elapsedMs <= phases[i].t1Ms || i === phases.length - 1) {
      ph = phases[i];
      break;
    }
  }
  const localT = clamp((elapsedMs - ph.t0Ms) / Math.max(1, ph.durMs), 0, 1);

  let wx = 0;
  let wy = 0;
  let wz = 0;
  let hullYaw = initHull;
  let pitch = 0;
  let roll = 0;
  let barrelPitch = 0;
  let turretWorldYaw = null;
  let deployProgress = 0;
  let emitBlackDiesel = false;
  let emitTrackDebris = false;
  let wyBoost = 0;
  let isDriving = false;

  const isHeavyTrack = typeId === 'tnk' || typeId === 'ifv' || typeId === 'art' || typeId === 'aa';
  const isCombatTurret = typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv';
  const isSupportTruck = typeId === 'supply_truck' || typeId === 'ew' || typeId === 'rer_station' || typeId === 'mrl';

  if (ph.kind === 'pivot') {
    const easeP = easeInOutQuad01(localT);
    wx = ph.wx;
    wy = ph.wy;
    wz = ph.wz;
    hullYaw = lerpAngle(ph.fromYaw, ph.toYaw, easeP);
    const dTurn = shortestAngleDiff(ph.toYaw, ph.fromYaw);
    roll = Math.sin(localT * Math.PI) * clamp(-dTurn * 0.045, -0.055, 0.055);
    wyBoost = Math.abs(Math.sin(timeSec * 13.0)) * 0.008;
    if (typeId === 'apc' || typeId === 'ifv') {
      turretWorldYaw = lerpAngle(ph.fromYaw, ph.toYaw, clamp(easeP * 1.18, 0, 1));
    }
  } else if (ph.kind === 'drive') {
    isDriving = true;
    // Inertial ramp-in (first 160 ms of run) & smooth braking ramp-out (final 180 ms of run), constant cruise speed in between
    const aFrac = clamp(160 / Math.max(400, ph.durMs), 0.06, 0.22);
    const dFrac = clamp(180 / Math.max(400, ph.durMs), 0.07, 0.24);
    const normA = Math.max(0.1, 1.0 - 0.5 * aFrac - 0.5 * dFrac);
    let distFrac;
    if (localT < aFrac) {
      distFrac = (0.5 * (localT * localT) / aFrac) / normA;
    } else if (localT <= 1.0 - dFrac) {
      distFrac = (0.5 * aFrac + (localT - aFrac)) / normA;
    } else {
      const rem = 1.0 - localT;
      distFrac = (normA - 0.5 * (rem * rem) / dFrac) / normA;
    }
    const sDist = clamp(distFrac, 0, 1) * ph.totalLen;
    let seg = ph.segs[ph.segs.length - 1];
    for (let si = 0; si < ph.segs.length; si++) {
      if (sDist <= ph.segs[si].s1 || si === ph.segs.length - 1) {
        seg = ph.segs[si];
        break;
      }
    }
    const segU = clamp((sDist - seg.s0) / Math.max(1e-4, seg.len), 0, 1);
    wx = seg.ax + (seg.bx - seg.ax) * segU;
    wy = seg.ay + (seg.by - seg.ay) * segU;
    wz = seg.az + (seg.bz - seg.az) * segU;
    hullYaw = seg.yaw; // Strictly aligned with velocity vector (0.00° side-slip!)

    const isRev = Boolean(sched.reverseGear || plan?.reverseGear);
    const pitchDir = isRev ? -1 : 1;
    if (isCombatTurret && !isRev) {
      if (typeId !== 'tnk' && seg.cornerPieYaw !== null) {
        turretWorldYaw = seg.cornerPieYaw;
      } else if (typeId === 'apc') {
        turretWorldYaw = hullYaw + Math.sin(timeSec * 2.6) * 0.26;
      } else if (typeId === 'ifv') {
        turretWorldYaw = hullYaw + Math.sin(timeSec * 1.8) * 0.14;
      }
    }

    if (ph.isFirstDrive && localT < aFrac * 1.25) {
      const lp = Math.sin(clamp(localT / Math.max(0.05, aFrac * 1.25), 0, 1) * Math.PI);
      pitch = pitchDir * lp * (isHeavyTrack ? 0.068 : 0.045);
      emitBlackDiesel = true;
    } else if (localT > 1.0 - dFrac) {
      const bp = clamp((localT - (1.0 - dFrac)) / Math.max(0.05, dFrac), 0, 1);
      pitch = -pitchDir * Math.sin(bp * Math.PI * 0.5) * (isHeavyTrack ? 0.048 : 0.034);
    } else if (isSupportTruck) {
      pitch = Math.sin(timeSec * 7.4) * 0.024;
      roll = Math.sin(timeSec * 5.2) * 0.048;
      wyBoost = Math.abs(Math.sin(timeSec * 7.4)) * 0.022;
    } else {
      pitch = Math.sin(timeSec * 11.5) * 0.018;
      barrelPitch = Math.sin(timeSec * 11.5) * 0.010;
      roll = Math.cos(timeSec * 9.0) * 0.016;
      wyBoost = Math.abs(Math.sin(timeSec * 12.5)) * 0.016;
    }

    if (isCombatTurret && localT > 0.10 && localT < 0.90) {
      emitTrackDebris = true;
    }
  } else {
    // Final heavy braking pitch nod & stabilizer deployment at full stop
    wx = ph.wx;
    wy = ph.wy;
    wz = ph.wz;
    hullYaw = ph.yaw;
    const dive = Math.sin(localT * Math.PI) * (1.0 - localT * 0.45);
    if (isSupportTruck) {
      deployProgress = plan?.isSupportDeploy ? smoothstep01(localT) : 0;
      pitch = -0.045 * dive;
      roll = Math.sin(localT * Math.PI * 2.0) * (1.0 - localT) * 0.028;
    } else {
      pitch = -(typeId === 'tnk' ? 0.105 : 0.072) * dive;
      barrelPitch = -(typeId === 'tnk' ? 0.070 : 0.042) * dive;
    }
  }

  return {
    wx,
    wy: wy + wyBoost,
    wz,
    hullYaw,
    turretWorldYaw,
    pitch,
    roll,
    barrelPitch,
    deployProgress,
    emitBlackDiesel,
    emitTrackDebris,
    isDriving
  };
}

/**
 * Smart Significance Filter: decides whether to engage the low shoulder `StoryMoveCam`
 * so dramatic frontline moves feel like a war movie while routine rear steps never slow down play!
 */
export function evaluateStoryMoveTrigger(state, unit, path, plan, opts = {}) {
  const mode = MOVE_CAM_MODES.includes(opts.moveCamMode) ? opts.moveCamMode : 'mini_film';
  if (mode === 'hq') {
    return { triggerCam: false, reason: 'mode_hq', radioKey: null };
  }
  if (!unit || unit.team !== 'player' || !plan || !plan.valid) {
    return { triggerCam: false, reason: 'not_player_or_invalid', radioKey: null };
  }
  if (opts.cinemaDemoActive || opts.fpvActive || opts.flyoverActive) {
    return { triggerCam: false, reason: 'other_cinema_active', radioKey: null };
  }

  const steps = (plan.tilePath?.length || 1) - 1;
  const typeId = unit.typeId || 'inf';
  const isArmor = typeId === 'tnk' || typeId === 'apc' || typeId === 'ifv';
  const isFoot = plan.chassis === 'foot';

  // 1. Picking up a contested weapon cache / tactical artifact (always worthy!)
  if (plan.isPickupMove || opts.isPickupMove) {
    return {
      triggerCam: true,
      reason: 'pickup_cache',
      durationMs: 1950,
      radioCallsignKey: 'radio.callsign_platoon',
      radioLineKey: 'radio.move_pickup'
    };
  }

  // 2. Storming into a building, urban block, or ruins
  if (plan.isAssaultEntry) {
    return {
      triggerCam: true,
      reason: 'assault_building',
      durationMs: clamp(1850 + steps * 90, 1850, 2350),
      radioCallsignKey: 'radio.callsign_platoon',
      radioLineKey: 'radio.move_breach'
    };
  }

  // 3. Leaping into a frontline trench or bunker
  if (plan.isTrenchEntry && (plan.isDangerRoute || steps >= 2)) {
    return {
      triggerCam: true,
      reason: 'assault_trench',
      durationMs: 1900,
      radioCallsignKey: 'radio.callsign_platoon',
      radioLineKey: 'radio.move_trench'
    };
  }

  if (mode === 'assault_only') {
    return { triggerCam: false, reason: 'assault_only_filtered', radioKey: null };
  }

  // 4. Sprinting across an exposed street/avenue near enemy or Fog of War
  if (isFoot && plan.crossesExposedStreet && steps >= 2) {
    return {
      triggerCam: true,
      reason: 'street_dash',
      durationMs: clamp(1820 + steps * 85, 1820, 2300),
      radioCallsignKey: 'radio.callsign_platoon',
      radioLineKey: 'radio.move_street'
    };
  }

  // 5. Heavy Tank / APC urban corner-pieing breakthrough toward the front
  if (isArmor && steps >= 2 && (plan.cornerPieCount > 0 || plan.isDangerRoute)) {
    return {
      triggerCam: true,
      reason: 'armor_breakthrough',
      durationMs: clamp(1900 + steps * 80, 1900, 2380),
      radioCallsignKey: 'radio.callsign_armor',
      radioLineKey: 'radio.move_tank_corner'
    };
  }

  // 6. Flanking maneuver bringing an armed squad into close frontline contact
  if ((isFoot || isArmor) && steps >= 2 && plan.primaryEnemyPos) {
    const dst = plan.tilePath[plan.tilePath.length - 1];
    const dAfter = Math.abs(dst.x - plan.primaryEnemyPos.x) + Math.abs(dst.y - plan.primaryEnemyPos.y);
    if (dAfter <= 4) {
      return {
        triggerCam: true,
        reason: 'flank_contact',
        durationMs: 1920,
        radioCallsignKey: isArmor ? 'radio.callsign_armor' : 'radio.callsign_platoon',
        radioLineKey: isArmor ? 'radio.move_tank_corner' : 'radio.move_street'
      };
    }
  }

  // 7. Uniform "Mini-Film" combat movement camera (1.4s, ZERO cooldowns!) on EVERY combat squad move >= 2 tiles!
  const isCombatSquad = isFoot || isArmor || typeId === 'atg';
  if (mode === 'mini_film' && isCombatSquad && steps >= 2) {
    return {
      triggerCam: true,
      reason: 'combat_advance',
      durationMs: 1420,
      radioCallsignKey: isArmor ? 'radio.callsign_armor' : 'radio.callsign_platoon',
      radioLineKey: isArmor ? 'radio.move_tank_corner' : 'radio.move_street'
    };
  }

  // Routine 1-tile shuffle or rear-echelon move: keep steady overhead HQ camera!
  return { triggerCam: false, reason: 'routine_rear', radioKey: null };
}

/**
 * Handheld War-Correspondent Shoulder Camera (`StoryMoveCam`):
 * Tracks 1.65–2.15m off the ground slightly behind & to the side of the moving squad/tank,
 * smoothly rounding urban corners with subtle cameraman step-breathing & atmospheric street tracers!
 * Any mouse click or Spacebar cancels the camera immediately with ZERO turn/move blocking!
 */
export class StoryMoveCameraController {
  constructor() {
    this.active = false;
    this.session = null;
  }

  start(spec) {
    if (!spec || !spec.plan || !spec.plan.valid) return false;
    const dur = clamp(spec.durationMs || 1420, 1280, 2350);
    this.active = true;
    this.session = {
      unitUid: spec.unitUid,
      unitType: spec.unitType || spec.plan.typeId || 'inf',
      reason: spec.reason || 'street_dash',
      plan: spec.plan,
      startEye: Array.isArray(spec.startEye) ? [...spec.startEye] : [14, 18, 22],
      startTarget: Array.isArray(spec.startTarget) ? [...spec.startTarget] : [14, 0, 14],
      elapsedMs: 0,
      enterMs: 260,
      holdEndMs: dur - 310,
      totalMs: dur,
      smoothedEye: null,
      smoothedLook: null,
      tracersFired: 0,
      nextTracerAtMs: 440,
      cancelled: false
    };
    return true;
  }

  isActive() {
    return Boolean(this.active && this.session && !this.session.cancelled);
  }

  /**
   * Instant non-blocking dismissal on ANY mouse click or Space key:
   * camera immediately returns control to tactical view while unit keeps moving cleanly!
   */
  cancelByUser() {
    if (!this.active || !this.session) return false;
    this.session.cancelled = true;
    this.active = false;
    this.session = null;
    return true;
  }

  reset() {
    this.active = false;
    this.session = null;
  }

  /**
   * Advance war-correspondent camera by dtMs and compute pose + optional street-tension VFX.
   */
  update(dtMs, timeSec, liveUnitPose = null, tacEye = null, tacTarget = null) {
    const s = this.session;
    if (!this.active || !s || s.cancelled) {
      this.active = false;
      return { active: false };
    }

    s.elapsedMs += dtMs;
    if (s.elapsedMs >= s.totalMs) {
      this.active = false;
      this.session = null;
      return { active: false };
    }

    const prog = clamp(s.elapsedMs / Math.max(1, s.holdEndMs), 0, 1);
    const sp = liveUnitPose || sampleSplinePoint(s.plan, prog);
    const yaw = sp.yaw ?? 0;
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const isArmor = s.unitType === 'tnk' || s.unitType === 'apc' || s.unitType === 'ifv';
    // Elevated tactical follow framing (9.5–11.0m off ground!) so camera NEVER hits grey building walls
    // and keeps smooth rooftop cutaway over the moving squad!
    const backDist = isArmor ? 9.8 : s.reason === 'assault_building' ? 8.8 : 9.0;
    const sideSign = (s.plan.controlPoints[s.plan.controlPoints.length - 1]?.ox || 0) >= 0 ? -1 : 1;
    const sideDist = (isArmor ? 2.8 : 2.4) * sideSign;
    const camHeight = isArmor ? 10.6 : s.reason === 'assault_building' ? 9.8 : 9.4;

    // Gentle tactical drone stabilization sway
    const runCadence = prog < 0.88 ? 1.0 : 0.25;
    const stepBobY = Math.sin(timeSec * 3.2) * 0.06 * runCadence;
    const stepSwaySide = Math.cos(timeSec * 2.4) * 0.05 * runCadence;

    const goalEye = [
      sp.wx - fwdX * backDist + rightX * (sideDist + stepSwaySide),
      sp.wy + camHeight + stepBobY,
      sp.wz - fwdZ * backDist + rightZ * (sideDist + stepSwaySide)
    ];

    // Look slightly ahead of the squad toward the breach doorway / street corner!
    let lookWx = sp.wx + fwdX * (isArmor ? 2.4 : 1.65);
    let lookWy = sp.wy + (isArmor ? 0.85 : 0.72);
    let lookWz = sp.wz + fwdZ * (isArmor ? 2.4 : 1.65);
    if (s.reason === 'assault_building' && s.plan.entryFacade && prog > 0.55) {
      const bf = smoothstep01((prog - 0.55) / 0.45);
      const ef = s.plan.entryFacade;
      lookWx += (ef.doorWx - lookWx) * bf * 0.85;
      lookWy += (ef.doorWy + (prog > 0.82 ? 1.15 : 0.55) - lookWy) * bf;
      lookWz += (ef.doorWz - lookWz) * bf * 0.85;
    }

    const damp = clamp(dtMs * 0.014, 0.08, 0.45);
    if (!s.smoothedEye) {
      s.smoothedEye = [...goalEye];
      s.smoothedLook = [lookWx, lookWy, lookWz];
    } else {
      for (let k = 0; k < 3; k++) {
        s.smoothedEye[k] += (goalEye[k] - s.smoothedEye[k]) * damp;
      }
      s.smoothedLook[0] += (lookWx - s.smoothedLook[0]) * damp;
      s.smoothedLook[1] += (lookWy - s.smoothedLook[1]) * damp;
      s.smoothedLook[2] += (lookWz - s.smoothedLook[2]) * damp;
    }

    let eye = [...s.smoothedEye];
    let look = [...s.smoothedLook];
    let fov = isArmor ? 50 : 52;
    let occlStrength = 0.94;

    if (s.elapsedMs < s.enterMs) {
      const uIn = smoothstep01(s.elapsedMs / s.enterMs);
      eye = [
        s.startEye[0] + (eye[0] - s.startEye[0]) * uIn,
        s.startEye[1] + (eye[1] - s.startEye[1]) * uIn,
        s.startEye[2] + (eye[2] - s.startEye[2]) * uIn
      ];
      look = [
        s.startTarget[0] + (look[0] - s.startTarget[0]) * uIn,
        s.startTarget[1] + (look[1] - s.startTarget[1]) * uIn,
        s.startTarget[2] + (look[2] - s.startTarget[2]) * uIn
      ];
      fov = 42 + (fov - 42) * uIn;
      occlStrength = uIn * 0.94;
    } else if (s.elapsedMs > s.holdEndMs) {
      const uOut = smoothstep01((s.elapsedMs - s.holdEndMs) / Math.max(1, s.totalMs - s.holdEndMs));
      const dstEye = tacEye || s.startEye;
      const dstLook = tacTarget || s.startTarget;
      eye = [
        eye[0] + (dstEye[0] - eye[0]) * uOut,
        eye[1] + (dstEye[1] - eye[1]) * uOut,
        eye[2] + (dstEye[2] - eye[2]) * uOut
      ];
      look = [
        look[0] + (dstLook[0] - look[0]) * uOut,
        look[1] + (dstLook[1] - look[1]) * uOut,
        look[2] + (dstLook[2] - look[2]) * uOut
      ];
      fov = fov + (42 - fov) * uOut;
      occlStrength = (1 - uOut) * 0.94;
    }

    // Atmospheric Street Tension: 1–2 harmless stray tracer bursts streaking overhead or hitting behind last soldier's heel!
    let streetTracer = null;
    if (
      (s.plan.crossesExposedStreet || s.plan.isDangerRoute) &&
      s.tracersFired < 2 &&
      s.elapsedMs >= s.nextTracerAtMs &&
      s.elapsedMs < s.holdEndMs - 180
    ) {
      s.tracersFired++;
      s.nextTracerAtMs = s.elapsedMs + 520;
      const isHeelHit = s.tracersFired === 2;
      // Originate from distant enemy/fog direction across the avenue
      const srcDist = 11.5;
      const srcSide = sideSign * -4.2;
      const sx = sp.wx + fwdX * srcDist + rightX * srcSide;
      const sy = sp.wy + 2.35;
      const sz = sp.wz + fwdZ * srcDist + rightZ * srcSide;
      const tx = isHeelHit ? (sp.wx - fwdX * 0.95 + rightX * 0.42) : (sp.wx - fwdX * 0.35 - rightX * 1.35);
      const ty = isHeelHit ? (sp.wy + 0.24) : (sp.wy + 1.55);
      const tz = isHeelHit ? (sp.wz - fwdZ * 0.95 + rightZ * 0.42) : (sp.wz - fwdZ * 0.35 - rightZ * 1.35);
      streetTracer = { sx, sy, sz, tx, ty, tz, impactWall: isHeelHit };
    }

    return {
      active: true,
      eye,
      look,
      up: [0, 1, 0],
      fov,
      hideTacticalOverlay: s.elapsedMs < s.holdEndMs,
      occlStart: [eye[0], eye[1], eye[2], occlStrength],
      occlEnd: [sp.wx, sp.wy + 0.75, sp.wz, 2.85],
      streetTracer
    };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Step 3: Exterior Perimeter Lawns, Unified
// Intact 1-464 5-Story Panel Shells, Northern Forest Grass Base & SW Paving
// Pure View Layer (0 src/core diffs, 0 FROZEN_3D diffs, 0 extra samplers)
// ═══════════════════════════════════════════════════════════════════════════

import { shadeCol } from './meshBuilder.js?v=ee37263543a9';
import { evalNorthExitRoadY } from './arenaGridAlignment.js?v=ee37263543a9';
import {
  PANEL_ATTIC_H,
  PANEL_WALL_H,
  EAST_AVE_PO2_X,
  BAKHMUT_ROADS,
  panelConcrete1464,
  finishBakhmutMasonry,
  addPanelRoofRolls,
  addPanelRoofMast,
  addPanelRoofBox,
  emitPanelBay1464,
  emitBurntSovietWreck3D
} from './terrain3dMeshes.js?v=ee37263543a9';

const SE_TURN_X = 38.88;
const SE_BRANCH_WIDTH = 6.74;
const WEST_LIMIT = -130;
const EAST_LIMIT = 152;
const NORTH_LIMIT = -120;
const SOUTH_LIMIT = 144;
const LANE_HALF = 1.12;
const WALK_HALF = 1.58;
const TREE_BASE_RADIUS = 0.175;
const TREE_SHOULDER = 1.48;

const NW_RADIUS = 24.6;
const NW_START_Z = 18.5;
const NW_GRADE = 1.84;
const NW_TURN = Math.atan(NW_GRADE);
const NW_END_Z = NW_START_Z - NW_RADIUS * Math.sin(NW_TURN);
const NW_END_X = -10.15 - NW_RADIUS * (1 - Math.cos(NW_TURN));
const NW_WEST_LINKS = [-74, -63, -46, -38];
const NW_EAST_LINKS = [-55, -29.4];
const AVENUE_LINKS = [70.5, 86, 97];

// Muted dark-olive / forest tactical lawn (`overviewLuma < 92`, zero lime-green acid, zero bare brown dirt)
export const TACTICAL_LAWN_COL = Object.freeze([0.092, 0.134, 0.070]);
const TACTICAL_APRON_COL = Object.freeze([0.128, 0.130, 0.132]);
const TACTICAL_APRON_JOINT_COL = Object.freeze([0.082, 0.084, 0.086]);

function nwFrameAtZ(z) {
  if (z >= NW_START_Z) return [-10.15, z, 1, 0];
  if (z <= NW_END_Z) return [NW_END_X + NW_GRADE * (z - NW_END_Z), z, Math.cos(NW_TURN), -Math.sin(NW_TURN)];
  const nz = (z - NW_START_Z) / NW_RADIUS;
  const nx = Math.sqrt(Math.max(0, 1 - nz * nz));
  return [-10.15 - NW_RADIUS * (1 - nx), z, nx, nz];
}

function nwCenterXAtZ(z) {
  return nwFrameAtZ(z)[0];
}

function tangentZ(x, offset = 0) {
  return NW_END_Z + (x - NW_END_X - offset * Math.hypot(1, NW_GRADE)) / NW_GRADE;
}

function nwStations(fromZ) {
  const start = Math.asin(Math.max(0, Math.min(1, (NW_START_Z - fromZ) / NW_RADIUS)));
  const n = Math.max(1, Math.ceil((NW_TURN - start) * 32));
  const frames = [nwFrameAtZ(fromZ)];
  if (fromZ > NW_START_Z) frames.push(nwFrameAtZ(NW_START_Z));
  for (let i = 1; i < n; i++) {
    frames.push(nwFrameAtZ(NW_START_Z - NW_RADIUS * Math.sin(start + ((NW_TURN - start) * i) / n)));
  }
  frames.push(nwFrameAtZ(NW_END_Z), nwFrameAtZ(tangentZ(WEST_LIMIT)));
  return frames;
}

const DISTRICT_DRIVES = [
  [18, NORTH_LIMIT, 18, -0.18],
  [-11, -50, -11, -12.6],
  [47, -50, 47, -12.6],
  [-29.4, -12.6, -11, -12.6],
  [18, -12.6, 85, -12.6],
  [18, -24.5, 97, -24.5],
  [-55, -39, 97, -39],
  [-55, -50, 97, -50],
  [70.5, -50, 70.5, 20.65],
  [97, NORTH_LIMIT, 97, 20.65],
  [81.5, -39, 81.5, -24.5],
  [85, -24.5, 85, -12.6],
  [70.5, 4.5, 97, 4.5],
  [86, 4.5, 86, 20.65],
  [45.1, 7.05, 70.5, 7.05],
  [-55, -25.6, -29.4, -25.6],
  [-33, -50, -33, -25.6],
  ...NW_EAST_LINKS.map((x) => [x, x === -55 ? -50 : -25.6, x, tangentZ(x, 3.1)]),
  ...NW_WEST_LINKS.map((x) => [x, tangentZ(x, -3.1), x, 15]),
  [-74, 15, -38, 15],
  [-74, 0, -46, 0]
];

const ROAD_CLEAR_SEGMENTS = [
  ...DISTRICT_DRIVES.map((d) => [...d, WALK_HALF]),
  [WEST_LIMIT, 23.26, EAST_LIMIT, 23.26, 5.16],
  [-12.6, 7.79, 0, 7.79, 2.37],
  [0, 4.09, 40, 4.09, 3.57],
  [18, -3, 18, 0, 2.62],
  [
    SE_TURN_X + SE_BRANCH_WIDTH / 2,
    28.02,
    SE_TURN_X + SE_BRANCH_WIDTH / 2 + (SOUTH_LIMIT - 28.02) * 0.42,
    SOUTH_LIMIT,
    4.86
  ]
];
const NW_ROAD_FRAMES = nwStations(20);
for (let i = 1; i < NW_ROAD_FRAMES.length; i++) {
  const [x, z] = NW_ROAD_FRAMES[i - 1];
  const [u, v] = NW_ROAD_FRAMES[i];
  ROAD_CLEAR_SEGMENTS.push([x, z, u, v, 3.1 + 1.75]);
}

function roadClearance(x, z) {
  let min = Infinity;
  for (const [a, b, c, d, w] of ROAD_CLEAR_SEGMENTS) {
    const dx = c - a;
    const dz = d - b;
    const denom = dx * dx + dz * dz || 1;
    const f = Math.max(0, Math.min(1, ((x - a) * dx + (z - b) * dz) / denom));
    min = Math.min(min, Math.hypot(x - a - f * dx, z - b - f * dz) - w);
  }
  return min;
}

function emitUpQuad(mb, x0, z0, x1, z1, y, col, spec = 0.05, heat = -14) {
  const xa = Math.min(x0, x1);
  const xb = Math.max(x0, x1);
  const za = Math.min(z0, z1);
  const zb = Math.max(z0, z1);
  if (xb - xa < 1e-4 || zb - za < 1e-4) return;
  mb.addQuad([xa, y, zb], [xb, y, zb], [xb, y, za], [xa, y, za], col, spec, heat);
}

function emitWallQuad(mb, face, coord, u0, u1, y0, y1, col, spec = 0.10, heat = -17) {
  if (u1 - u0 < 1e-4 || y1 - y0 < 1e-4) return;
  if (face === 'S') {
    mb.addQuad([u0, y0, coord], [u1, y0, coord], [u1, y1, coord], [u0, y1, coord], col, spec, heat);
  } else if (face === 'N') {
    mb.addQuad([u1, y0, coord], [u0, y0, coord], [u0, y1, coord], [u1, y1, coord], col, spec, heat);
  } else if (face === 'E') {
    mb.addQuad([coord, y0, u1], [coord, y0, u0], [coord, y1, u0], [coord, y1, u1], col, spec, heat);
  } else {
    mb.addQuad([coord, y0, u0], [coord, y0, u1], [coord, y1, u1], [coord, y1, u0], col, spec, heat);
  }
}

/**
 * Sealed flat foundation cap for near-border SquadCam-cuttable perimeter shells
 * (`exteriorCutawayRoomsCount === 0` — ZERO interior rooms, corridors, party walls, or furniture).
 */
export function emitSealedOutskirtsFoundationCap3D(plinthMb, x0, x1, z0, z1) {
  if (!plinthMb) return;
  const w = x1 - x0;
  const d = z1 - z0;
  if (w < 0.1 || d < 0.1) return;
  const topY = 0.31;
  const botY = -0.10;
  const sideCol = [0.098, 0.102, 0.108];
  const capCol = [0.072, 0.076, 0.082];
  plinthMb.addBox((x0 + x1) * 0.5, (botY + topY) * 0.5, (z0 + z1) * 0.5, w, topY - botY, d, sideCol, {
    topCol: capCol,
    noBottom: true,
    spec: 0.05,
    heat: -14
  });
}

/**
 * Narrow concrete blind-area apron (`отмостка ~0.95–1.10 m`) + short entrance walkway approaches
 * around external buildings sitting inside green tactical courtyard lawns.
 */
export function emitExteriorBuildingApron3D(mb, x0, x1, z0, z1, apronY = 0.131, apronWidth = 1.02, doorAxes = null, courtFace = 'S') {
  if (!mb) return;
  const ax0 = x0 - apronWidth;
  const ax1 = x1 + apronWidth;
  const az0 = z0 - apronWidth;
  const az1 = z1 + apronWidth;
  // 4-strip ring collar around plinth (avoids large interior hidden overlap)
  emitUpQuad(mb, ax0, z1, ax1, az1, apronY, TACTICAL_APRON_COL, 0.08, -14);
  emitUpQuad(mb, ax0, az0, ax1, z0, apronY, TACTICAL_APRON_COL, 0.08, -14);
  emitUpQuad(mb, ax0, z0, x0, z1, apronY, TACTICAL_APRON_COL, 0.08, -14);
  emitUpQuad(mb, x1, z0, ax1, z1, apronY, TACTICAL_APRON_COL, 0.08, -14);

  // Subtle concrete expansion joints on visible apron perimeter
  for (let jx = Math.ceil(ax0 + 1.2); jx < ax1 - 0.6; jx += 2.2) {
    emitUpQuad(mb, jx, z1 + 0.06, jx + 0.022, az1 - 0.06, apronY + 0.0012, TACTICAL_APRON_JOINT_COL, 0.05, -14);
    emitUpQuad(mb, jx, az0 + 0.06, jx + 0.022, z0 - 0.06, apronY + 0.0012, TACTICAL_APRON_JOINT_COL, 0.05, -14);
  }
  for (let jz = Math.ceil(z0 + 1.0); jz < z1 - 0.6; jz += 2.2) {
    emitUpQuad(mb, ax0 + 0.06, jz, x0 - 0.06, jz + 0.022, apronY + 0.0012, TACTICAL_APRON_JOINT_COL, 0.05, -14);
    emitUpQuad(mb, x1 + 0.06, jz, ax1 - 0.06, jz + 0.022, apronY + 0.0012, TACTICAL_APRON_JOINT_COL, 0.05, -14);
  }

  // Short concrete entrance approach spurs (`~0.95 m` beyond apron) from stairwell doors
  if (Array.isArray(doorAxes) && doorAxes.length > 0) {
    const walkHalf = 0.58;
    const spurLen = 0.92;
    for (const u of doorAxes) {
      if (courtFace === 'S') {
        emitUpQuad(mb, u - walkHalf, az1, u + walkHalf, az1 + spurLen, apronY, TACTICAL_APRON_COL, 0.08, -14);
      } else if (courtFace === 'N') {
        emitUpQuad(mb, u - walkHalf, az0 - spurLen, u + walkHalf, az0, apronY, TACTICAL_APRON_COL, 0.08, -14);
      } else if (courtFace === 'E') {
        emitUpQuad(mb, ax1, u - walkHalf, ax1 + spurLen, u + walkHalf, apronY, TACTICAL_APRON_COL, 0.08, -14);
      } else if (courtFace === 'W') {
        emitUpQuad(mb, ax0 - spurLen, u - walkHalf, ax0, u + walkHalf, apronY, TACTICAL_APRON_COL, 0.08, -14);
      }
    }
  }
}

/**
 * Volumetric 3D `1-464` enclosed panel balcony (concrete slab with visible soffit + 3-sided
 * screen apron + dark inner cavity + top rail cap) in 42 triangles instead of 180+ bar micro-tris,
 * preserving full 3D silhouette/shadows from both Overview and street-level SquadCam at 60 FPS.
 */
function emitExterior3DBalcony1464(mb, isZFace, sgn, plane, midU, floorY, width, seed, matTag = -17) {
  const depth = 0.44;
  const slabH = 0.085;
  const railH = 0.90;
  const wallT = 0.048;
  const slabCol = [0.238, 0.234, 0.224];
  const palette = [
    [0.246, 0.252, 0.248],
    [0.224, 0.242, 0.248],
    [0.258, 0.246, 0.226],
    [0.212, 0.218, 0.222]
  ];
  const screenCol = shadeCol(palette[seed & 3], 0.88 + ((seed >>> 3) & 3) * 0.04);
  const railCapCol = shadeCol(slabCol, 1.06);

  const outCenter = plane + sgn * (depth * 0.5);
  const outFront = plane + sgn * (depth - wallT * 0.5);
  // 1) Floor slab (includes bottom soffit for street-level camera)
  mb.addBox(
    isZFace ? midU : outCenter,
    floorY + slabH * 0.5,
    isZFace ? outCenter : midU,
    isZFace ? width : depth,
    slabH,
    isZFace ? depth : width,
    slabCol,
    { noBottom: false, spec: 0.09, heat: matTag }
  );
  // 2) Front screen panel with brighter top handrail cap
  const screenMidY = floorY + slabH + railH * 0.5;
  mb.addBox(
    isZFace ? midU : outFront,
    screenMidY,
    isZFace ? outFront : midU,
    isZFace ? width : wallT,
    railH,
    isZFace ? wallT : width,
    screenCol,
    { topCol: railCapCol, noBottom: true, spec: 0.09, heat: matTag }
  );
  // 3) Left & right side return screens enclosing the 3D balcony cavity
  const sideSpan = Math.max(0.12, depth - wallT);
  const sideCenter = plane + sgn * (sideSpan * 0.5);
  for (const side of [-1, 1]) {
    const uSide = midU + side * (width * 0.5 - wallT * 0.5);
    mb.addBox(
      isZFace ? uSide : sideCenter,
      screenMidY,
      isZFace ? sideCenter : uSide,
      isZFace ? wallT : sideSpan,
      railH,
      isZFace ? sideSpan : wallT,
      shadeCol(screenCol, 0.90),
      { topCol: railCapCol, noBottom: true, spec: 0.08, heat: matTag }
    );
  }
}

/**
 * Unified Closed Static Exterior Shell for Intact 5-Story `1-464` Soviet Panel Houses
 * (`exteriorCutawayRoomsCount === 0`, 0 interior rooms/floors/furniture, 100% static VBO):
 *   - Aged weathered `1-464` concrete facade panels (`heat = -17`, `spec = 0.10` -> `uTex0` concrete grain & rain streaks)
 *   - Inter-panel horizontal & vertical dark seams, basement plinth with vents, attic frieze
 *   - Recessed 3D window openings (jambs, projecting sills, dark glass, T-frames)
 *   - Volumetric 3D balconies (`2F–5F`) + ground-floor stairwell entrances with 3D concrete canopies
 *   - Full 4-sided 3D roof parapet, dark ruberoid deck & rolls, roof exit penthouses, vent shafts & TV aerial mast
 */
export function emitIntactExteriorPanel5FShell3D(targetMb, apronMb, cx, cz, w, d, groundY = 0.120, seed = 464, opts = {}) {
  const {
    apronWidth = 1.04,
    apronY = groundY + 0.011,
    emitApron = true,
    compactFar = false
  } = opts;

  const shellStart = targetMb.data.length;
  const x0 = cx - w * 0.5;
  const x1 = cx + w * 0.5;
  const z0 = cz - d * 0.5;
  const z1 = cz + d * 0.5;
  const plinthTop = 0.50;
  const bodyH = PANEL_WALL_H;
  const parapetH = 0.16;
  const yRoof = groundY + bodyH;
  const yParTop = yRoof + parapetH;
  const step = (bodyH - plinthTop - PANEL_ATTIC_H) / 5;
  const alongX = w >= d;

  // Distance outside arena `[0..36] x [0..28]` for subtle atmospheric calmness (prevents any bright beige pop!)
  const dxOut = cx < 0 ? -cx : (cx > 36 ? cx - 36 : 0);
  const dzOut = cz < 0 ? -cz : (cz > 28 ? cz - 28 : 0);
  const distOut = Math.hypot(dxOut, dzOut);
  const distShade = Math.max(0.76, Math.min(0.95, 0.96 - Math.max(0, distOut - 10) * 0.0024));

  // 1) Buried concrete plinth + dark recessed seam backing core + attic frieze band
  targetMb.addBox(cx, groundY + 0.06, cz, Math.max(0.4, w - 0.22), 0.88, Math.max(0.4, d - 0.22), [0.106, 0.106, 0.104], {
    heat: -17,
    noBottom: true
  });
  targetMb.addBox(
    cx,
    groundY + (plinthTop + bodyH) * 0.5,
    cz,
    Math.max(0.4, w - 0.22),
    bodyH - plinthTop,
    Math.max(0.4, d - 0.22),
    [0.126, 0.134, 0.142],
    { heat: -17, noBottom: true }
  );
  const yAttic0 = groundY + plinthTop + 5 * step;
  const baseConcrete = shadeCol(panelConcrete1464(seed), 0.82);
  targetMb.addBox(cx, (yAttic0 + yRoof) * 0.5, cz, w, yRoof - yAttic0, d, baseConcrete, {
    heat: -17,
    spec: 0.10,
    noBottom: true
  });

  // Determine courtyard entrance side (faces inward / primary yard)
  const courtFace = alongX ? (cz < 0 ? 'S' : 'N') : (cx < 18 ? 'E' : 'W');
  const courtDoors = [];

  if (!compactFar) {
    // Near & mid-ring external 5-story buildings (`<= 58 m`): full `emitPanelBay1464` 3D bays, jambs, T-frames, 3D balconies & canopies
    const faces = [
      ['S', z1, x0, x1, true],
      ['N', z0, x0, x1, true],
      ['W', x0, z0, z1, false],
      ['E', x1, z0, z1, false]
    ];
    for (const [face, plane, start, end, isZFace] of faces) {
      const span = end - start;
      const isShortEnd = (alongX && !isZFace) || (!alongX && isZFace);
      if (isShortEnd && span <= 5.4) {
        // Authentic Soviet 1-464 blind 2-panel narrow end-wall (`глухой двухпанельный торец`) with central deformation seam & plinth vents
        const half = span * 0.5;
        const midU = start + half;
        for (let fl = 0; fl < 5; fl++) {
          const yA = groundY + plinthTop + fl * step + 0.016;
          const yB = groundY + plinthTop + (fl + 1) * step - 0.016;
          for (let p = 0; p < 2; p++) {
            const uA = p === 0 ? start : midU + 0.018;
            const uB = p === 0 ? midU - 0.018 : end;
            const k = Math.imul(seed + face.charCodeAt(0) * 53 + fl * 31 + p * 97, 2654435761) >>> 0;
            const pCol = shadeCol(panelConcrete1464(k), 0.82);
            emitWallQuad(targetMb, face, plane, uA, uB, yA, yB, pCol, 0.10, -17);
          }
        }
        const sgn = face === 'S' || face === 'E' ? 1 : -1;
        emitWallQuad(targetMb, face, plane - sgn * 0.008, start, end, groundY - 0.16, groundY + plinthTop, [0.132, 0.138, 0.136], 0.09, -17);
        for (const vOff of [-half * 0.46, half * 0.46]) {
          emitWallQuad(targetMb, face, plane + sgn * 0.004, midU + vOff - 0.11, midU + vOff + 0.11, groundY + 0.12, groundY + 0.20, [0.045, 0.050, 0.056], 0.05, -17);
        }
        continue;
      }

      const count = Math.max(3, Math.round(span / 1.22));
      const pitch = span / count;
      const isCourt = face === courtFace;
      const sections = Math.max(1, Math.min(3, Math.round(count / 6)));
      for (let c = 0; c < count; c++) {
        const section = Math.floor((c * sections) / count);
        const stair = isCourt && c === Math.floor(((section + 0.5) * count) / sections);
        if (stair) courtDoors.push(start + (c + 0.5) * pitch);
        const l = start + c * pitch;
        const r = l + pitch;
        // Volumetric 3D balcony rhythm on 2F..5F across both longitudinal facades
        const balcCol = !stair && (c % 3 === 1 || (count <= 4 && c === 1));
        for (let fl = 0; fl < 5; fl++) {
          const k = Math.imul(seed + face.charCodeAt(0) * 47 + c * 277 + fl * 31, 2654435761) >>> 0;
          const yLow = groundY + plinthTop + fl * step + 0.016;
          emitPanelBay1464(
            targetMb,
            face,
            plane,
            l + (c ? 0.016 : 0),
            r - (c + 1 < count ? 0.016 : 0),
            yLow,
            groundY + plinthTop + (fl + 1) * step - 0.016,
            k,
            {
              stair,
              entrance: stair && fl === 0,
              plinth: fl === 0,
              ground: apronY,
              joint: c + 1 < count,
              balcony: false
            }
          );
          if (fl > 0 && balcCol) {
            emitExterior3DBalcony1464(targetMb, isZFace, face === 'S' || face === 'E' ? 1 : -1, plane, (l + r) * 0.5, yLow - 0.012, Math.min(0.96, pitch * 0.88), k, -17);
          }
        }
        // Attic frieze vent aperture on even columns
        if (c % 2 === 0) {
          const sgn = face === 'S' || face === 'E' ? 1 : -1;
          const midC = (l + r) * 0.5;
          emitWallQuad(targetMb, face, plane + sgn * 0.006, midC - 0.075, midC + 0.075, yAttic0 + 0.12, yAttic0 + 0.21, [0.048, 0.054, 0.062], 0.06, -17);
        }
      }
    }
  } else {
    // Far outer horizon ring (`> 58 m`): lean 3D panel shell with inter-panel seams, recessed 3D window apertures, sills, 3D balconies, entrance canopy & full roof!
    const faces = [
      ['S', z1, x0, x1, true],
      ['N', z0, x0, x1, true],
      ['W', x0, z0, z1, false],
      ['E', x1, z0, z1, false]
    ];
    for (const [face, plane, start, end, isZFace] of faces) {
      const span = end - start;
      const sgn = face === 'S' || face === 'E' ? 1 : -1;
      const isShortEnd = (alongX && !isZFace) || (!alongX && isZFace);
      emitWallQuad(targetMb, face, plane - sgn * 0.006, start, end, groundY - 0.14, groundY + plinthTop, [0.132, 0.138, 0.136], 0.09, -17);
      if (isShortEnd && span <= 5.6) {
        const midU = (start + end) * 0.5;
        for (let fl = 0; fl < 5; fl++) {
          const yA = groundY + plinthTop + fl * step + 0.018;
          const yB = groundY + plinthTop + (fl + 1) * step - 0.018;
          const pColA = shadeCol(panelConcrete1464(seed + fl * 17), 0.80);
          const pColB = shadeCol(panelConcrete1464(seed + fl * 17 + 9), 0.80);
          emitWallQuad(targetMb, face, plane, start, midU - 0.018, yA, yB, pColA, 0.10, -17);
          emitWallQuad(targetMb, face, plane, midU + 0.018, end, yA, yB, pColB, 0.10, -17);
        }
        continue;
      }
      // Cull unseen outward rear window openings beyond 62m while keeping solid panel slabs & seams
      const facingArena = (isZFace ? (14 - cz) : (18 - cx)) * sgn > -8;
      const count = Math.max(3, Math.round(span / 1.32));
      const pitch = span / count;
      const isCourt = face === courtFace;
      const doorCol = Math.floor(count * 0.5);
      if (isCourt) courtDoors.push(start + (doorCol + 0.5) * pitch);

      for (let c = 0; c < count; c++) {
        const l = start + c * pitch + (c ? 0.016 : 0);
        const r = start + (c + 1) * pitch - (c + 1 < count ? 0.016 : 0);
        const midU = (l + r) * 0.5;
        const stair = isCourt && c === doorCol;
        const balcCol = facingArena && !stair && c % 3 === 1;
        for (let fl = 0; fl < 5; fl++) {
          const yA = groundY + plinthTop + fl * step + 0.016;
          const yB = groundY + plinthTop + (fl + 1) * step - 0.016;
          const k = Math.imul(seed + face.charCodeAt(0) * 41 + c * 193 + fl * 29, 2654435761) >>> 0;
          const pCol = shadeCol(panelConcrete1464(k), 0.82);
          if (!facingArena) {
            emitWallQuad(targetMb, face, plane, l, r, yA, yB, pCol, 0.10, -17);
            continue;
          }
          if (stair && fl === 0) {
            emitWallQuad(targetMb, face, plane, l, midU - 0.26, yA, yB, pCol, 0.10, -17);
            emitWallQuad(targetMb, face, plane, midU + 0.26, r, yA, yB, pCol, 0.10, -17);
            emitWallQuad(targetMb, face, plane - sgn * 0.08, midU - 0.26, midU + 0.26, apronY, yB - 0.08, [0.095, 0.112, 0.124], 0.09, -17);
            const canAxis = plane + sgn * 0.22;
            targetMb.addBox(isZFace ? midU : canAxis, yB - 0.05, isZFace ? canAxis : midU, isZFace ? 0.78 : 0.44, 0.075, isZFace ? 0.44 : 0.78, [0.295, 0.282, 0.252], {
              noBottom: false,
              spec: 0.09,
              heat: -17
            });
            continue;
          }
          const wHalf = Math.min((r - l) * 0.34, 0.27);
          const wy0 = yA + (yB - yA) * 0.21;
          const wy1 = yA + (yB - yA) * 0.82;
          // Single panel slab + proud dark recessed window aperture + concrete sill + T-frame transom (saves 3 quads/window!)
          emitWallQuad(targetMb, face, plane, l, r, yA, yB, pCol, 0.10, -17);
          emitWallQuad(targetMb, face, plane + sgn * 0.010, midU - wHalf, midU + wHalf, wy0, wy1, [0.040, 0.050, 0.062], 0.09, -17);
          emitWallQuad(targetMb, face, plane + sgn * 0.034, midU - wHalf - 0.02, midU + wHalf + 0.02, wy0 - 0.028, wy0, [0.285, 0.270, 0.242], 0.09, -17);
          const trY = wy0 + (wy1 - wy0) * 0.66;
          emitWallQuad(targetMb, face, plane + sgn * 0.016, midU - wHalf, midU + wHalf, trY - 0.015, trY + 0.015, [0.275, 0.260, 0.232], 0.09, -17);
          if (fl > 0 && balcCol) {
            emitExterior3DBalcony1464(targetMb, isZFace, sgn, plane, midU, yA - 0.012, Math.min(0.94, (r - l) * 0.92), k, -17);
          }
        }
      }
    }
  }

  // Normalize masonry palette via `finishBakhmutMasonry(..., yRoof)` + gentle distance shade so 0 bright beige blocks appear!
  finishBakhmutMasonry(targetMb.data, shellStart, yRoof);
  if (distShade < 0.999) {
    for (let i = shellStart; i < targetMb.data.length; i += 11) {
      targetMb.data[i + 6] *= distShade;
      targetMb.data[i + 7] *= distShade;
      targetMb.data[i + 8] *= distShade;
    }
  }

  // 2) Full 4-sided 3D roof parapet, dark tar/ruberoid deck, roll seams, exit penthouses, vent shafts & TV mast
  const tarBase = [0.048, 0.054, 0.064];
  const tarRoll = [0.066, 0.074, 0.086];
  const parSide = shadeCol([0.214, 0.216, 0.212], distShade);
  const parTop = shadeCol([0.258, 0.260, 0.254], distShade);
  const rim = 0.15;

  emitUpQuad(targetMb, x0 + 0.05, z0 + 0.05, x1 - 0.05, z1 - 0.05, yRoof + 0.002, tarBase, 0.05, -14);
  addPanelRoofRolls(targetMb, x0 + 0.20, x1 - 0.20, z0 + 0.20, z1 - 0.20, yRoof + 0.004, tarRoll, !alongX, compactFar);

  targetMb.addBox(cx, yRoof + parapetH * 0.5, z0 + rim * 0.5, w, parapetH, rim, parSide, {
    topCol: parTop,
    noBottom: true,
    spec: 0.06,
    heat: -14
  });
  targetMb.addBox(cx, yRoof + parapetH * 0.5, z1 - rim * 0.5, w, parapetH, rim, parSide, {
    topCol: parTop,
    noBottom: true,
    spec: 0.06,
    heat: -14
  });
  targetMb.addBox(x0 + rim * 0.5, yRoof + parapetH * 0.5, cz, rim, parapetH, Math.max(0.2, d - rim * 2), parSide, {
    topCol: parTop,
    noBottom: true,
    spec: 0.06,
    heat: -14
  });
  targetMb.addBox(x1 - rim * 0.5, yRoof + parapetH * 0.5, cz, rim, parapetH, Math.max(0.2, d - rim * 2), parSide, {
    topCol: parTop,
    noBottom: true,
    spec: 0.06,
    heat: -14
  });
  void yParTop;

  const roofPropsStart = targetMb.data.length;
  const longSpan = Math.max(w, d);
  const nSections = longSpan >= 15.0 ? 2 : 1;
  for (let s = 0; s < nSections; s++) {
    const frac = nSections === 1 ? -0.16 : (-0.26 + s * 0.52);
    const px = alongX ? cx + w * frac : cx - 0.28;
    const pz = alongX ? cz - 0.28 : cz + d * frac;
    addPanelRoofBox(targetMb, px, yRoof + 0.004, pz, 0.72, 0.56, 0.62, true, false);
    const vx = alongX ? cx + w * (frac + 0.32) : cx + 0.34;
    const vz = alongX ? cz + 0.34 : cz + d * (frac + 0.32);
    addPanelRoofBox(targetMb, vx, yRoof + 0.004, vz, alongX ? 0.62 : 0.38, alongX ? 0.38 : 0.62, 0.48, false, false);
  }
  const vx2 = alongX ? cx - w * 0.34 : cx + 0.30;
  const vz2 = alongX ? cz + 0.30 : cz - d * 0.34;
  addPanelRoofBox(targetMb, vx2, yRoof + 0.004, vz2, alongX ? 0.58 : 0.36, alongX ? 0.36 : 0.58, 0.46, false, compactFar);
  if (!compactFar) {
    addPanelRoofMast(
      targetMb,
      alongX ? cx + w * 0.28 : cx - 0.36,
      yRoof + 0.004,
      alongX ? cz - 0.36 : cz + d * 0.28,
      0.72,
      false
    );
  }
  for (let k = roofPropsStart; k < targetMb.data.length; k += 11) {
    targetMb.data[k + 6] *= distShade;
    targetMb.data[k + 7] *= distShade;
    targetMb.data[k + 8] *= distShade;
    targetMb.data[k + 9] = 0.06;
    targetMb.data[k + 10] = -14;
  }

  if (emitApron && apronMb) {
    emitExteriorBuildingApron3D(apronMb, x0, x1, z0, z1, apronY, apronWidth, courtDoors, courtFace);
  }
}

/**
 * Step 3 Node 1 + Node 4 + Node 5 Exterior Streetscape, Flush Tactical Lawns & SW Monolithic Paving:
 *   - Replaces all bare brown exterior dirt quads (`apron = [.079,.072,.062]`, `heat = -25`) on South, SW & SE
 *     with flush dark-olive tactical lawns (`TACTICAL_LAWN_COL`, `heat = -18`) + vertical sidewalk back-skirts;
 *   - Replaces the giant eastern/NE grey concrete courtyard slabs (`yardAsph` `29x20m` & `20x8m`) with green tactical
 *     courtyard lawns (`y = 0.120 m`) while keeping perimeter road sidewalks, the 5-bay parking pocket, SV-95 pole walks,
 *     and `~1.05 m` building plinth aprons;
 *   - Seals the SW courtyard pad around the narrow longitudinal 5-story building (`wx = -6.0..-2.2, wz = 11.2..18.86`)
 *     at a single flush height `Y = 0.134 m` with zero green grass holes (`greenGrassGapPixelsAtSht1Courtyard === 0`).
 */
export function emitStep3ExteriorStreetscape3D(mb, grid, noise) {
  void grid;
  const stone = [0.323, 0.318, 0.305];
  const paving = [0.210, 0.206, 0.197];
  const shade = (col, k) => col.map((v) => v * k);
  const swJointL = shade(paving, 0.57);
  const mutePaving = shade(paving, 0.72);
  const patch = (x, z, w, d, h, col, heat = -14, spec = 0.09) => {
    if (w <= 0 || d <= 0) return;
    mb.addQuad([x, h, z], [x, h, z + d], [x + w, h, z + d], [x + w, h, z], col, spec, heat);
  };
  const lawnBed = (x0, z0, x1, z1, y = 0.120) => {
    emitUpQuad(mb, x0, z0, x1, z1, y, TACTICAL_LAWN_COL, 0.02, -18);
  };
  // Vertical stone back-skirt along outer sidewalk edges so 0 open slits ever appear between 0.134m pavement and lawn!
  const backSkirt = (x0, z0, x1, z1, yTop = 0.134, yBot = 0.00) => {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return;
    const c = shade(stone, 0.56);
    mb.addQuad([x0, yBot, z0], [x1, yBot, z1], [x1, yTop, z1], [x0, yTop, z0], c, 0.08, -14);
    mb.addQuad([x1, yBot, z1], [x0, yBot, z0], [x0, yTop, z0], [x1, yTop, z1], c, 0.08, -14);
  };

  function curb(length, sample, buriedFace = false) {
    let prev;
    const section = (s, k) => {
      const [x, z, nx, nz] = sample(s);
      const p = (r, h) => [x + nx * r, h, z + nz * r];
      const row = [p(0, 0.012), p(0, 0.115), p(0.025, 0.14), p(0.15, 0.14)];
      if (prev) {
        for (let j = buriedFace ? 1 : 0; j < 3; j++) {
          const a = prev[j];
          const b = row[j];
          const c = row[j + 1];
          const d = prev[j + 1];
          const normal = j === 0 ? [-nx, 0, -nz] : j === 1 ? [-nx * 0.707, 0.707, -nz * 0.707] : [0, 1, 0];
          const col = shade(stone, k * [0.51, 0.96, 0.86][j]);
          const forward = (b[2] - a[2]) * nx > (b[0] - a[0]) * nz;
          for (const v of forward ? [a, b, c, a, c, d] : [a, d, c, a, c, b]) {
            mb.pushVertex(...v, ...normal, col, 0.1, -14);
          }
        }
      }
      prev = row;
    };
    section(0, 1);
    for (let i = 0; i < length; i++) {
      const end = Math.min(i + 1, length);
      const a = sample(i);
      const b = sample(end);
      if (a[2] !== b[2] || a[3] !== b[3]) {
        for (let n = 1; n < 6; n++) section(i + ((end - i) * n) / 6, 0.93);
      }
      section(Math.max(i, end - 0.024), 0.86 + 0.14 * noise(i, Math.floor(length * 31)));
      section(end, 0.46);
    }
  }

  // 1) Continuous south sidewalk below left crossing (`wx = -130 .. -2.18 m, wz = 25.87 .. 28.42 m`) + bus shelter pocket
  {
    const rSwL = 0.46;
    const cxSwL = -2.18 - rSwL;
    const czSwL = 25.87 + rSwL;
    patch(WEST_LIMIT, 25.87, cxSwL - WEST_LIMIT, 2.55, 0.134, paving);
    patch(cxSwL, czSwL, rSwL, 28.42 - czSwL, 0.134, paving);
    for (let k = 0; k < 10; k++) {
      const a0 = (k / 10) * (Math.PI * 0.5);
      const a1 = ((k + 1) / 10) * (Math.PI * 0.5);
      const p0 = [cxSwL + rSwL * Math.sin(a0), 0.1338, czSwL - rSwL * Math.cos(a0)];
      const p1 = [cxSwL + rSwL * Math.sin(a1), 0.1338, czSwL - rSwL * Math.cos(a1)];
      mb.addTri([cxSwL, 0.1338, czSwL], p1, p0, paving, 0.09, -14);
    }
    const strLen = cxSwL - WEST_LIMIT;
    const arcLen = rSwL * Math.PI * 0.5;
    const sideLen = 28.38 - czSwL;
    curb(strLen + arcLen + sideLen, (s) => {
      if (s < strLen) return [WEST_LIMIT + s, 25.87, 0, 1];
      if (s < strLen + arcLen) {
        const t = Math.min(Math.PI * 0.5, (s - strLen) / rSwL);
        return [cxSwL + rSwL * Math.sin(t), czSwL - rSwL * Math.cos(t), -Math.sin(t), Math.cos(t)];
      }
      return [-2.18, czSwL + (s - strLen - arcLen), -1, 0];
    });
    patch(-2.18, 28.02, 2.04, 0.44, 0.128, paving);
    backSkirt(-2.18, 28.02, -0.14, 28.02, 0.128, 0.00);
    backSkirt(WEST_LIMIT, 28.42, SE_TURN_X - 1.42, 28.46, 0.134, 0.00);
    for (let x = -92; x < -2.6; x += 1.5) patch(x, 26.03, 0.018, 2.35, 0.136, shade(paving, 0.56));
    patch(WEST_LIMIT, 27.05, -WEST_LIMIT - 2.6, 0.018, 0.137, shade(paving, 0.6));
    mb.addBox(-7.80, 0.062, 28.74, 4.88, 0.144, 0.70, paving, {
      topCol: paving,
      sideCol: shade(stone, 0.68),
      noBottom: true,
      spec: 0.09,
      heat: -14
    });
  }

  // Rear sidewalk tie-ins (`wz = 28.02..28.46 m` & `wz = -0.58..-0.24 m`), non-overlapping with SE sidewalk `[37.43..38.88]`
  patch(-0.14, 28.02, 28.10, 0.44, 0.134, paving);
  patch(27.96, 28.04, 2.08, 0.42, 0.128, paving);
  backSkirt(27.96, 28.04, 30.04, 28.04, 0.128, 0.00);
  patch(30.04, 28.02, (SE_TURN_X - 1.45) - 30.04, 0.44, 0.134, paving);
  patch(0.16, -0.58, 15.68, 0.34, 0.132, paving);
  patch(20.16, -0.58, 15.68, 0.34, 0.132, paving);

  const nwHalfW = 3.10;
  for (const side of [-1, 1]) {
    const inner = side * nwHalfW;
    const outer = inner + side * (side < 0 ? 1.75 : 1.32);
    const nx = Math.cos(NW_TURN);
    const nz = -Math.sin(NW_TURN);
    const links = side < 0 ? NW_WEST_LINKS : NW_EAST_LINKS;
    let left = WEST_LIMIT;
    const strip = (right, last) => {
      const p = (x, u) => [
        last && x === right ? NW_END_X + nx * u : x,
        0.1335,
        last && x === right ? NW_END_Z + nz * u : tangentZ(x, u)
      ];
      const a = p(left, inner);
      const b = p(right, inner);
      const c = p(right, outer);
      const d = p(left, outer);
      if (side < 0) mb.addQuad(a, d, c, b, shade(paving, 0.9), 0.09, -14);
      else mb.addQuad(a, b, c, d, shade(paving, 0.88), 0.09, -14);
      backSkirt(d[0], d[2], c[0], c[2], 0.1335, 0.00);
      curb((right - left) / (-nz), (s) => [left - s * nz, tangentZ(left - s * nz, inner), side * nx, side * nz]);
    };
    for (const x of links) {
      strip(x - LANE_HALF, false);
      left = x + LANE_HALF;
    }
    strip(NW_END_X + nx * inner, true);
  }

  // Western T-junction corner + smooth curved outer sidewalk along NW diagonal street (NO brown gravel shoulder — flush lawn!)
  {
    const rW = 2.15;
    const ARC_W = 12;
    const xCurbW0 = nwCenterXAtZ(20.65 - rW) - nwHalfW;
    const cxW = xCurbW0 - rW;
    const czW = 20.65 - rW;
    const westSwCol = shade(paving, 0.90);
    patch(WEST_LIMIT, 18.65, cxW - WEST_LIMIT, 2.00, 0.134, westSwCol);
    backSkirt(WEST_LIMIT, 18.65, cxW, 18.65, 0.134, 0.00);
    if (18.65 > czW) patch(WEST_LIMIT, czW, cxW - WEST_LIMIT, 18.65 - czW, 0.134, westSwCol);
    for (let k = 0; k < ARC_W; k++) {
      const a0 = (k / ARC_W) * (Math.PI * 0.5);
      const a1 = ((k + 1) / ARC_W) * (Math.PI * 0.5);
      const p0 = [cxW + rW * Math.sin(a0), 0.1338, czW + rW * Math.cos(a0)];
      const p1 = [cxW + rW * Math.sin(a1), 0.1338, czW + rW * Math.cos(a1)];
      mb.addTri([cxW, 0.1338, czW], p0, p1, westSwCol, 0.09, -14);
    }
    const nwSwPts = nwStations(czW).slice(0, -1);
    const nwSwNorms = nwSwPts.map(([, , nx, nz]) => [nx, nz]);
    for (let k = 0; k < nwSwPts.length - 1; k++) {
      const [x0, z0] = nwSwPts[k];
      const [x1, z1] = nwSwPts[k + 1];
      const [nx0, nz0] = nwSwNorms[k];
      const [nx1, nz1] = nwSwNorms[k + 1];
      const i0 = -nwHalfW;
      const o0 = -nwHalfW - 1.75;
      const pOut0 = [x0 + nx0 * o0, 0.1335, z0 + nz0 * o0];
      const pOut1 = [x1 + nx1 * o0, 0.1335, z1 + nz1 * o0];
      mb.addQuad(
        pOut0,
        [x0 + nx0 * i0, 0.1335, z0 + nz0 * i0],
        [x1 + nx1 * i0, 0.1335, z1 + nz1 * i0],
        pOut1,
        westSwCol,
        0.09,
        -14
      );
      backSkirt(pOut0[0], pOut0[2], pOut1[0], pOut1[2], 0.1335, 0.00);
    }
    const swCurveCum = [0];
    for (let k = 0; k < nwSwPts.length - 1; k++) {
      const [x0, z0] = nwSwPts[k];
      const [x1, z1] = nwSwPts[k + 1];
      const [nx0, nz0] = nwSwNorms[k];
      const [nx1, nz1] = nwSwNorms[k + 1];
      const ax = x0 - nx0 * nwHalfW;
      const az = z0 - nz0 * nwHalfW;
      const bx = x1 - nx1 * nwHalfW;
      const bz = z1 - nz1 * nwHalfW;
      swCurveCum.push(swCurveCum[k] + Math.hypot(bx - ax, bz - az));
    }
    const straightW = cxW - WEST_LIMIT;
    const arcW = rW * Math.PI * 0.5;
    const totalNwCurb = swCurveCum[swCurveCum.length - 1];
    curb(straightW + arcW + totalNwCurb, (s) => {
      if (s < straightW) return [WEST_LIMIT + s, 20.65, 0, -1];
      if (s < straightW + arcW) {
        const t = Math.min(Math.PI * 0.5, (s - straightW) / rW);
        return [cxW + rW * Math.sin(t), czW + rW * Math.cos(t), -Math.sin(t), -Math.cos(t)];
      }
      const u = Math.min(totalNwCurb, s - straightW - arcW);
      let seg = 0;
      while (seg + 1 < swCurveCum.length - 1 && swCurveCum[seg + 1] < u) seg++;
      const segLen = Math.max(1e-4, swCurveCum[seg + 1] - swCurveCum[seg]);
      const f = (u - swCurveCum[seg]) / segLen;
      const [x0, z0] = nwSwPts[seg];
      const [x1, z1] = nwSwPts[seg + 1];
      const [nx0, nz0] = nwSwNorms[seg];
      const [nx1, nz1] = nwSwNorms[seg + 1];
      const nx = nx0 + (nx1 - nx0) * f;
      const nz = nz0 + (nz1 - nz0) * f;
      const nl = Math.hypot(nx, nz) || 1;
      const unx = nx / nl;
      const unz = nz / nl;
      return [x0 + (x1 - x0) * f - unx * nwHalfW, z0 + (z1 - z0) * f - unz * nwHalfW, -unx, -unz];
    });
    for (let x = -92; x <= -16; x += 2.0) patch(x, 18.72, 0.018, 1.84, 0.1355, swJointL);
  }

  // 2) Node 5: Monolithic Flush SW Paved Courtyard Pad (`Y = 0.134 m`, ZERO green grass gap, ZERO Y-step, ZERO Z-fighting!)
  //    Covers the entire closed 4-corner lower-left island (`z = 10.16 .. 20.65 m`, `x = xCurbE(z) .. -0.04 m`)
  //    connecting seamlessly under & up to the southern end (`южный торец`) and plinth of the narrow longitudinal 5F house!
  {
    const Y_SW_MONO = 0.134;
    const [, , nxt, nzt] = nwFrameAtZ(11.40);
    const xEt = nwCenterXAtZ(11.40) + nxt * nwHalfW;
    const zEt = 11.40 + nzt * nwHalfW;
    const rSS = (zEt - 10.16) / Math.max(0.2, 1.0 - nzt);
    const cxSS = xEt + rSS * nxt;
    const czSS = 10.16 + rSS;
    const angSS = Math.atan2(nxt, nzt);

    const [, , nxb, nzb] = nwFrameAtZ(19.00);
    const xEb = nwCenterXAtZ(19.00) + nxb * nwHalfW;
    const zEb = 19.00 + nzb * nwHalfW;
    const rE = (20.65 - zEb) / Math.max(0.2, 1.0 + nzb);
    const cxE = xEb + rE * nxb;
    const czE = 20.65 - rE;
    const angE = Math.atan2(nxb, -nzb);

    const rB = 0.48;
    const cxB = -0.04 - rB;
    const czB = 20.65 - rB;
    const rNEb = 0.44;
    const cxNEb = -0.04 - rNEb;
    const czNEb = 10.16 + rNEb;

    const N_EC = 12;
    const eCurbPts = [];
    for (let i = 0; i <= N_EC; i++) {
      const zp = 11.40 + (7.60 * i) / N_EC;
      const [xc, , nx, nz] = nwFrameAtZ(zp);
      eCurbPts.push([xc + nx * nwHalfW, zp + nz * nwHalfW, nx, nz]);
    }

    // Non-overlapping flush partitioning at exact `Y_SW_MONO = 0.134 m` across the entire SW island (`xEt .. -0.04 x 10.16 .. 20.65`)
    for (let i = 0; i < N_EC; i++) {
      const [xa, za] = eCurbPts[i];
      const [xb, zb] = eCurbPts[i + 1];
      mb.addQuad([xa, Y_SW_MONO, za], [xb, Y_SW_MONO, zb], [-2.18, Y_SW_MONO, zb], [-2.18, Y_SW_MONO, za], paving, 0.09, -14);
    }
    patch(cxSS, 10.16, cxNEb - cxSS, zEt - 10.16, Y_SW_MONO, paving);
    mb.addTri([cxSS, Y_SW_MONO, czSS], [xEt, Y_SW_MONO, zEt], [cxSS, Y_SW_MONO, zEt], paving, 0.09, -14);
    // Flush southern strip from `zEt/zEb` (`19.00`) all the way to `20.65`, welding southern apron & paved pad seamlessly!
    patch(cxE, zEb, cxB - cxE, 20.65 - zEb, Y_SW_MONO, paving);
    mb.addTri([cxE, Y_SW_MONO, czE], [xEb, Y_SW_MONO, zEb], [cxE, Y_SW_MONO, zEb], paving, 0.09, -14);
    patch(-2.18, czNEb, 2.14, czB - czNEb, Y_SW_MONO, paving);
    patch(-2.18, 10.16, cxNEb - (-2.18), czNEb - 10.16, Y_SW_MONO, paving);
    patch(-2.18, czB, cxB - (-2.18), 20.65 - czB, Y_SW_MONO, paving);

    for (let k = 0; k < 12; k++) {
      const f0 = k / 12;
      const f1 = (k + 1) / 12;
      const u0 = angE * (1 - f0);
      const u1 = angE * (1 - f1);
      mb.addTri(
        [cxE, Y_SW_MONO, czE],
        [cxE - rE * Math.sin(u0), Y_SW_MONO, czE + rE * Math.cos(u0)],
        [cxE - rE * Math.sin(u1), Y_SW_MONO, czE + rE * Math.cos(u1)],
        paving,
        0.09,
        -14
      );
      const t0 = angSS * f0;
      const t1 = angSS * f1;
      mb.addTri(
        [cxSS, Y_SW_MONO, czSS],
        [cxSS - rSS * Math.sin(t0), Y_SW_MONO, czSS - rSS * Math.cos(t0)],
        [cxSS - rSS * Math.sin(t1), Y_SW_MONO, czSS - rSS * Math.cos(t1)],
        paving,
        0.09,
        -14
      );
      const a0 = f0 * (Math.PI * 0.5);
      const a1 = f1 * (Math.PI * 0.5);
      mb.addTri(
        [cxB, Y_SW_MONO, czB],
        [cxB + rB * Math.sin(a0), Y_SW_MONO, czB + rB * Math.cos(a0)],
        [cxB + rB * Math.sin(a1), Y_SW_MONO, czB + rB * Math.cos(a1)],
        paving,
        0.09,
        -14
      );
      mb.addTri(
        [cxNEb, Y_SW_MONO, czNEb],
        [cxNEb + rNEb * Math.cos(a0), Y_SW_MONO, czNEb - rNEb * Math.sin(a0)],
        [cxNEb + rNEb * Math.cos(a1), Y_SW_MONO, czNEb - rNEb * Math.sin(a1)],
        paving,
        0.09,
        -14
      );
    }

    const eCum = [0];
    for (let i = 0; i < N_EC; i++) {
      eCum.push(eCum[i] + Math.hypot(eCurbPts[i + 1][0] - eCurbPts[i][0], eCurbPts[i + 1][1] - eCurbPts[i][1]));
    }
    const lenTop = cxNEb - cxSS;
    const lenArcSS = rSS * angSS;
    const lenWestCurve = eCum[N_EC];
    const lenArcE = rE * angE;
    const lenBot = cxB - cxE;
    const lenArcB = rB * Math.PI * 0.5;
    const lenEast = czB - czNEb;
    const lenArcNEb = rNEb * Math.PI * 0.5;
    const s1 = lenTop;
    const s2 = s1 + lenArcSS;
    const s3 = s2 + lenWestCurve;
    const s4 = s3 + lenArcE;
    const s5 = s4 + lenBot;
    const s6 = s5 + lenArcB;
    const s7 = s6 + lenEast;
    const s8 = s7 + lenArcNEb;
    curb(s8, (s) => {
      if (s < s1) return [cxNEb - s, 10.16, 0, 1];
      if (s < s2) {
        const t = Math.min(angSS, (s - s1) / rSS);
        return [cxSS - rSS * Math.sin(t), czSS - rSS * Math.cos(t), Math.sin(t), Math.cos(t)];
      }
      if (s < s3) {
        const u = Math.min(lenWestCurve, s - s2);
        let seg = 0;
        while (seg + 1 < N_EC && eCum[seg + 1] < u) seg++;
        const f = (u - eCum[seg]) / Math.max(1e-4, eCum[seg + 1] - eCum[seg]);
        const A = eCurbPts[seg];
        const B = eCurbPts[seg + 1];
        const nx = A[2] + (B[2] - A[2]) * f;
        const nz = A[3] + (B[3] - A[3]) * f;
        const nl = Math.hypot(nx, nz) || 1;
        return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, nx / nl, nz / nl];
      }
      if (s < s4) {
        const u = Math.max(0, angE - (s - s3) / rE);
        return [cxE - rE * Math.sin(u), czE + rE * Math.cos(u), Math.sin(u), -Math.cos(u)];
      }
      if (s < s5) return [cxE + (s - s4), 20.65, 0, -1];
      if (s < s6) {
        const t = Math.min(Math.PI * 0.5, (s - s5) / rB);
        return [cxB + rB * Math.sin(t), czB + rB * Math.cos(t), -Math.sin(t), -Math.cos(t)];
      }
      if (s < s7) return [-0.04, czB - (s - s6), -1, 0];
      const t = Math.min(Math.PI * 0.5, (s - s7) / rNEb);
      return [cxNEb + rNEb * Math.cos(t), czNEb - rNEb * Math.sin(t), -Math.cos(t), Math.sin(t)];
    });

    // Crisp concrete slab joint lines across the unified SW courtyard paving (including south end of narrow 5F house!)
    for (let pz = 11.2; pz <= 19.8; pz += 1.45) patch(-2.16, pz, 2.04, 0.018, Y_SW_MONO + 0.0014, swJointL);
    for (let jx = -8.6; jx <= -1.2; jx += 1.50) patch(jx, 18.88, 0.018, 1.66, Y_SW_MONO + 0.0014, swJointL);
    patch(-7.20, 19.65, 6.95, 0.018, Y_SW_MONO + 0.0014, swJointL);
    patch(-1.14, 10.45, 0.018, 9.95, Y_SW_MONO + 0.0014, swJointL);
  }

  // Upper-Left `СЗ-дом` Island (`z = -18.0 .. 5.42 m`): perimeter road sidewalk + narrow building apron over green tactical lawn!
  {
    const rTop = 0.44;
    const cxT = -0.04 - rTop;
    const czT = 0.52 + rTop;
    const rSEu = 0.48;
    const cxSEu = -0.04 - rSEu;
    const czSEu = 5.42 - rSEu;
    const [, , nxu, nzu] = nwFrameAtZ(5.85);
    const xEu = nwCenterXAtZ(5.85) + nxu * nwHalfW;
    const zEu = 5.85 + nzu * nwHalfW;
    const rSWu = (5.42 - zEu) / Math.max(0.2, 1.0 + nzu);
    const cxSWu = xEu + rSWu * nxu;
    const czSWu = 5.42 - rSWu;
    const angSWu = Math.atan2(nxu, -nzu);

    const uCurbPts = nwStations(5.85)
      .slice(0, -1)
      .map(([x, z, nx, nz]) => [x + nx * nwHalfW, z + nz * nwHalfW, nx, nz]);
    const N_UNW = uCurbPts.length - 1;
    const uSwCol = shade(paving, 0.88);
    for (let i = 0; i < N_UNW; i++) {
      const [xa, za, nxa, nza] = uCurbPts[i];
      const [xb, zb, nxb, nzb] = uCurbPts[i + 1];
      const wSw = 1.32;
      const pInA = [xa + nxa * wSw, 0.1336, za + nza * wSw];
      const pInB = [xb + nxb * wSw, 0.1336, zb + nzb * wSw];
      mb.addQuad([xa, 0.1336, za], pInA, pInB, [xb, 0.1336, zb], uSwCol, 0.09, -14);
      backSkirt(pInA[0], pInA[2], pInB[0], pInB[2], 0.1336, 0.00);
    }
    // Narrow 0.95m concrete plinth apron around `СЗ-дом` (`wx = -7.0..-3.2, wz = -9.0..+4.6`) + perimeter sidewalk on `x = 0` & `z = 5.42`
    emitExteriorBuildingApron3D(mb, -7.00, -3.20, -9.00, 4.60, 0.131, 0.95, [-1.71], 'E');
    const innerX = xEu + nxu * 1.32;
    const innerZ = zEu + nzu * 1.32;
    mb.addQuad([innerX, 0.1337, innerZ], [xEu, 0.1337, zEu], [cxSWu, 0.1337, zEu], [cxSWu, 0.1337, czSWu - 0.15], uSwCol, 0.09, -14);
    patch(cxSWu, 4.35, cxSEu - cxSWu, 5.42 - 4.35, 0.1338, uSwCol);
    mb.addTri([cxSWu, 0.1338, czSWu], [xEu, 0.1338, zEu], [cxSWu, 0.1338, zEu], uSwCol, 0.09, -14);
    patch(-2.25, 0.52, -0.04 - (-2.25) - rTop, 5.42 - 0.52 - rSEu, 0.1336, paving);
    patch(-2.25, czT, 2.21, czSEu - czT, 0.1336, paving);

    for (let k = 0; k < 10; k++) {
      const f0 = k / 10;
      const f1 = (k + 1) / 10;
      const a0 = f0 * (Math.PI * 0.5);
      const a1 = f1 * (Math.PI * 0.5);
      mb.addTri([cxT, 0.1338, czT], [cxT + rTop * Math.cos(a0), 0.1338, czT - rTop * Math.sin(a0)], [cxT + rTop * Math.cos(a1), 0.1338, czT - rTop * Math.sin(a1)], paving, 0.09, -14);
      mb.addTri([cxSEu, 0.1338, czSEu], [cxSEu + rSEu * Math.cos(a1), 0.1338, czSEu + rSEu * Math.sin(a1)], [cxSEu + rSEu * Math.cos(a0), 0.1338, czSEu + rSEu * Math.sin(a0)], paving, 0.09, -14);
      const u0 = angSWu * f0;
      const u1 = angSWu * f1;
      mb.addTri([cxSWu, 0.1338, czSWu], [cxSWu - rSWu * Math.sin(u1), 0.1338, czSWu + rSWu * Math.cos(u1)], [cxSWu - rSWu * Math.sin(u0), 0.1338, czSWu + rSWu * Math.cos(u0)], uSwCol, 0.09, -14);
    }

    const uCum = [0];
    for (let i = 0; i < N_UNW; i++) {
      uCum.push(uCum[i] + Math.hypot(uCurbPts[i + 1][0] - uCurbPts[i][0], uCurbPts[i + 1][1] - uCurbPts[i][1]));
    }
    const uArcT = rTop * Math.PI * 0.5;
    const uDownE = czSEu - czT;
    const uArcSE = rSEu * Math.PI * 0.5;
    const uBotS = cxSEu - cxSWu;
    const uArcSW = rSWu * angSWu;
    const uUpNW = uCum[N_UNW];
    const q1 = uArcT;
    const q2 = q1 + uDownE;
    const q3 = q2 + uArcSE;
    const q4 = q3 + uBotS;
    const q5 = q4 + uArcSW;
    const q6 = q5 + uUpNW;
    curb(q6, (s) => {
      if (s < q1) {
        const t = Math.min(Math.PI * 0.5, s / rTop);
        return [cxT + rTop * Math.sin(t), czT - rTop * Math.cos(t), -Math.sin(t), Math.cos(t)];
      }
      if (s < q2) return [-0.04, czT + (s - q1), -1, 0];
      if (s < q3) {
        const t = Math.min(Math.PI * 0.5, (s - q2) / rSEu);
        return [cxSEu + rSEu * Math.cos(t), czSEu + rSEu * Math.sin(t), -Math.cos(t), -Math.sin(t)];
      }
      if (s < q4) return [cxSEu - (s - q3), 5.42, 0, -1];
      if (s < q5) {
        const u = Math.min(angSWu, (s - q4) / rSWu);
        return [cxSWu - rSWu * Math.sin(u), czSWu + rSWu * Math.cos(u), Math.sin(u), -Math.cos(u)];
      }
      const d = Math.min(uUpNW, s - q5);
      let seg = 0;
      while (seg + 1 < N_UNW && uCum[seg + 1] < d) seg++;
      const f = (d - uCum[seg]) / Math.max(1e-4, uCum[seg + 1] - uCum[seg]);
      const A = uCurbPts[seg];
      const B = uCurbPts[seg + 1];
      const nx = A[2] + (B[2] - A[2]) * f;
      const nz = A[3] + (B[3] - A[3]) * f;
      const nl = Math.hypot(nx, nz) || 1;
      return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, nx / nl, nz / nl];
    });
    for (let pz = 1.2; pz <= 4.8; pz += 1.15) patch(-2.22, pz, 2.12, 0.018, 0.1355, swJointL);
  }

  // 3) Unified Eastern Main Avenue (starts behind PO-2 fence `wx = 37.84`, zero protruding `20.65` lip at SHT-3!)
  //    & Smooth 12-Segment Circular BR-100 SE Exit Road
  patch(37.84, 19.87, 45.60 - 37.84, 0.78, 0.132, paving);
  backSkirt(37.84, 19.87, 37.84, 20.65, 0.132, 0.00);
  let left = 45.60;
  for (const right of [...AVENUE_LINKS.map((x) => x - LANE_HALF), EAST_LIMIT]) {
    patch(left, 18.65, right - left, 2.0, 0.132, shade(paving, 0.88));
    backSkirt(left, 18.65, right, 18.65, 0.132, 0.00);
    const start = left === 45.60 ? 37.84 : left;
    curb(right - start, (s) => [start + s, 20.65, 0, -1]);
    for (let x = Math.ceil(left); x < right - 0.02; x += 2) patch(x, 18.70, 0.018, 1.84, 0.134, swJointL);
    left = right + 2 * LANE_HALF;
  }

  {
    const eastSwC = shade(paving, 0.88);
    const slp = BAKHMUT_ROADS.seGrade;
    const nLen = Math.hypot(1, slp);
    const xTurnW = SE_TURN_X;
    const zTurnW = 28.02;
    const branchW = SE_BRANCH_WIDTH;
    const xTurnE = xTurnW + branchW;

    const r = 1.95;
    const ARC_SE = 12;
    const angle = Math.PI * 0.5 + Math.atan(slp);
    const cz = 25.87 + r;
    const cx = xTurnE + (cz - r * Math.cos(angle) - zTurnW) * slp + r * Math.sin(angle);
    const xEnd = cx - r * Math.sin(angle);
    const zEnd = cz - r * Math.cos(angle);
    const swW = 1.45;

    for (let seg = 0; seg < 12; seg++) {
      const zA = zTurnW + seg * 2.0;
      const zB = zA + 2.0;
      const xWA = xTurnW + (zA - zTurnW) * slp;
      const xWB = xTurnW + (zB - zTurnW) * slp;
      const xEA = xTurnE + (zA - zTurnW) * slp;
      const xEB = xTurnE + (zB - zTurnW) * slp;
      mb.addQuad([xWA - swW, 0.1335, zA], [xWB - swW, 0.1335, zB], [xWB, 0.1335, zB], [xWA, 0.1335, zA], paving, 0.09, -14);
      backSkirt(xWA - swW, zA, xWB - swW, zB, 0.1335, 0.00);
      mb.addQuad([xWA - swW + 0.10, 0.1355, zA], [xWA - swW + 0.10, 0.1355, zA + 0.02], [xWA - 0.10, 0.1355, zA + 0.02], [xWA - 0.10, 0.1355, zA], swJointL, 0.08, -14);
      const zAe = Math.max(zA, zEnd);
      if (zB > zAe + 0.02) {
        const xEAe = xTurnE + (zAe - zTurnW) * slp;
        mb.addQuad([xEAe, 0.1335, zAe], [xEB, 0.1335, zB], [xEB + swW, 0.1335, zB], [xEAe + swW, 0.1335, zAe], eastSwC, 0.09, -14);
        backSkirt(xEAe + swW, zAe, xEB + swW, zB, 0.1335, 0.00);
      }
    }
    curb((SOUTH_LIMIT - zTurnW) * nLen, (s) => {
      const dz = s / nLen;
      return [xTurnW + dz * slp, zTurnW + dz, -1 / nLen, slp / nLen];
    });

    const straight = EAST_LIMIT - cx;
    const arc = r * angle;
    const edge = (s) => {
      if (s < straight) return [EAST_LIMIT - s, 25.87, 0, 1];
      if (s < straight + arc) {
        const t = (s - straight) / r;
        return [cx - r * Math.sin(t), cz - r * Math.cos(t), Math.sin(t), Math.cos(t)];
      }
      const dz = (s - straight - arc) / nLen;
      return [xEnd + dz * slp, zEnd + dz, 1 / nLen, -slp / nLen];
    };
    const length = straight + arc + (SOUTH_LIMIT - zEnd) * nLen;
    curb(length, edge);
    const zBackEastAve = Math.max(28.42, zEnd);
    patch(cx, 25.87, straight, zBackEastAve - 25.87, 0.134, eastSwC);
    backSkirt(cx, zBackEastAve, EAST_LIMIT, zBackEastAve, 0.134, 0.00);
    const fanBack = [cx, 0.1338, zEnd];
    for (let i = 0; i < ARC_SE; i++) {
      const p = (k) => [cx - r * Math.sin((angle * k) / ARC_SE), 0.1338, cz - r * Math.cos((angle * k) / ARC_SE)];
      mb.addTri(fanBack, p(i), p(i + 1), eastSwC, 0.08, -14);
    }
    for (let jx = Math.ceil(cx + 0.8); jx < EAST_LIMIT; jx += 1.5) {
      patch(jx, 26.02, 0.018, 2.34, 0.1355, swJointL);
    }
    patch(cx + 0.3, 27.10, straight - 0.5, 0.018, 0.1355, swJointL);

    const runOut = (offset, width, y, color) => {
      const p = (z, u) => [xTurnW + (z - zTurnW) * slp + u, y, z];
      mb.addQuad(p(52, offset), p(SOUTH_LIMIT, offset), p(SOUTH_LIMIT, offset + width), p(52, offset + width), color, 0.04, -14);
      const outerU = offset < 0 ? offset : offset + width;
      backSkirt(xTurnW + (52 - zTurnW) * slp + outerU, 52, xTurnW + (SOUTH_LIMIT - zTurnW) * slp + outerU, SOUTH_LIMIT, y, 0.00);
    };
    runOut(-swW, swW, 0.131, paving);
    runOut(branchW, swW, 0.131, eastSwC);
  }

  // 4) Node 1: Continuous Flush Southern, SW & SE Tactical Lawns (`heat = -18`, `y = 0.126 m` flush behind `0.134 m` sidewalks — ZERO brown dirt!)
  {
    const slp = BAKHMUT_ROADS.seGrade;
    const zS0 = 28.38;
    const zS1 = SOUTH_LIMIT + 26.0;
    const xWestLawn0 = SE_TURN_X - 1.42 + (zS0 - 28.02) * slp;
    const xWestLawn1 = SE_TURN_X - 1.42 + (zS1 - 28.02) * slp;
    const xEastLawn0 = SE_TURN_X + SE_BRANCH_WIDTH + 1.42 + (zS0 - 28.02) * slp;
    const xEastLawn1 = SE_TURN_X + SE_BRANCH_WIDTH + 1.42 + (zS1 - 28.02) * slp;
    const yLawnS = 0.126;
    // South + SW continuous tactical lawn (from `x = -180` all the way to the western sidewalk of the SE road)
    mb.addQuad([-180.0, yLawnS, zS0], [-180.0, yLawnS, zS1], [xWestLawn1, yLawnS, zS1], [xWestLawn0, yLawnS, zS0], TACTICAL_LAWN_COL, 0.02, -18);
    // Entire SE exterior quadrant continuous tactical lawn (east of the SE road & south of the East Main Avenue sidewalk)
    mb.addQuad([xEastLawn0, yLawnS, zS0], [xEastLawn1, yLawnS, zS1], [200.0, yLawnS, zS1], [200.0, yLawnS, zS0], TACTICAL_LAWN_COL, 0.02, -18);
  }

  // West / NW exterior lawn bed (outside SW paved island)
  lawnBed(-180, -6.0, -7.75, 18.68, 0.118);

  // 5) Node 4: Near-East & NE Courtyard Tactical Lawns (`wx = 24.6 .. 200 m, wz = -12.6 .. 19.92 m`)
  //    Starts behind the `wx = 36.34` PO-2 fence (`wx = 36.38`) with closed vertical back-skirt so 0 green grass step protrudes behind SHT-3!
  lawnBed(24.55, -12.60, 200.0, -0.22, 0.120);
  lawnBed(36.38, -0.58, 39.65, 0.52, 0.120);
  lawnBed(36.38, 7.66, 200.0, 19.90, 0.120);
  backSkirt(36.38, 7.66, 36.38, 16.15, 0.120, 0.00);
  lawnBed(39.65, -0.58, 200.0, 7.66, 0.120);

  // Perimeter concrete sidewalk along the east side of the `wx = 36.26..39.65` northern connector & pole footpaths (`E0, E1, E2`)
  patch(39.65, 0.52, 1.15, 7.14, 0.132, mutePaving);
  curb(7.14, (s) => [39.65, 0.52 + s, 1, 0]);
  patch(36.70, -0.55, 3.16, 0.83, 0.132, mutePaving);
  patch(39.54, 9.99, 6.86, 0.78, 0.132, mutePaving);

  // Narrow `~1.02 m` concrete blind-area aprons (`отмостка`) around NE-1, NE-2, NE-3 & East 5F house `[57.4, 14.7]`
  emitExteriorBuildingApron3D(mb, 24.90, 33.30, -6.45, -2.65, 0.131, 0.98, [28.5], 'S');
  emitExteriorBuildingApron3D(mb, 36.42, 41.38, -8.55, -1.15, 0.131, 0.96, [-4.8], 'W');
  emitExteriorBuildingApron3D(mb, 41.55, 44.85, -3.45, 9.35, 0.131, 0.96, [1.2, 5.4], 'W');
  emitExteriorBuildingApron3D(mb, 46.80, 68.00, 9.60, 19.80, 0.132, 1.06, [52.0, 57.4, 62.8], 'N');

  // Compact 5-bay asphalt parking pocket (`45.35..56.35 x 2.00..5.93`) opening directly onto the `z = 7.05` driveway (`5.93..8.17`)
  {
    const yardAsph = [0.102, 0.103, 0.105];
    const parkLineC = [0.225, 0.224, 0.222];
    const parkOilC = [0.068, 0.072, 0.078];
    const px0 = 45.35;
    const px1 = 56.35;
    const pz0 = 2.00;
    const pz1 = 5.93;
    const rK = 0.36;
    const wWalk = 0.56;
    patch(px0, pz0, px1 - px0, pz1 - pz0, 0.125, yardAsph);
    patch(px0 - wWalk, pz0 - wWalk, px1 + wWalk - (px0 - wWalk), wWalk + 0.04, 0.132, mutePaving);
    patch(px0 - wWalk, pz0, wWalk + 0.04, pz1 - pz0, 0.132, mutePaving);
    patch(px1 - 0.04, pz0, wWalk + 0.04, pz1 - pz0, 0.132, mutePaving);
    const leftL = pz1 - (pz0 + rK);
    const arcK = rK * Math.PI * 0.5;
    const topL = px1 - rK - (px0 + rK);
    const rightL = pz1 - (pz0 + rK);
    const k1 = leftL;
    const k2 = k1 + arcK;
    const k3 = k2 + topL;
    const k4 = k3 + arcK;
    const k5 = k4 + rightL;
    curb(
      k5,
      (s) => {
        if (s < k1) return [px0, pz1 - s, -1, 0];
        if (s < k2) {
          const t = (s - k1) / rK;
          return [px0 + rK - rK * Math.cos(t), pz0 + rK - rK * Math.sin(t), -Math.cos(t), -Math.sin(t)];
        }
        if (s < k3) return [px0 + rK + (s - k2), pz0, 0, -1];
        if (s < k4) {
          const t = (s - k3) / rK;
          return [px1 - rK + rK * Math.sin(t), pz0 + rK - rK * Math.cos(t), Math.sin(t), -Math.cos(t)];
        }
        return [px1, pz0 + rK + (s - k4), 1, 0];
      },
      true
    );
    for (const x of BAKHMUT_ROADS.parkingLines) patch(x, 2.38, 0.062, 2.72, 0.1275, parkLineC);
    for (const x of [46.74, 52.62]) patch(x - 0.61, 2.64, 1.22, 2.12, 0.1265, parkOilC);
  }
}

/**
 * Step 3 Node 1 Southern & SE Park / Distant Skyline Builder:
 *   - Demolishes ALL 7 (+3 flank) low brown 1-story windowless boxes (`southernPlaceholderBoxesCount === 0`)
 *   - Grounds park & conifer trees on the green tactical lawn across South, SW, and SE
 *   - Upgrades distant southern 5-story houses (`z >= 56 m`) to unified intact 5-story `1-464` panel shells
 */
export function emitStep3SouthernHorizon3D(mb, outUnit) {
  const pushTreeTri = (a, b, c, col) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    for (const p of [a, b, c]) mb.pushVertex(p[0], p[1], p[2], nx, ny, nz, col, 0.03, -19);
  };

  const emitSouthLawnConifer = (x, z, h, r, seed) => {
    const y = 0.126;
    const bark = [0.072, 0.062, 0.050];
    const baseCol = shadeCol([0.104, 0.138, 0.102], 0.84 + 0.24 * outUnit(seed, 3, 731));
    const trunkBot = y - 0.32;
    const trunkTop = y + h * 0.46;
    mb.addCylinder(x, (trunkBot + trunkTop) * 0.5, z, 0.072, 0.145, trunkTop - trunkBot, 'y', 4, bark, {
      noCaps: true,
      heat: -19
    });
    for (let tier = 0; tier < 2; tier++) {
      const col = shadeCol(baseCol, 0.82 + tier * 0.20);
      const tip = [x + 0.18 * Math.cos(seed), y + h * (0.76 + 0.24 * tier), z + 0.18 * Math.sin(seed)];
      const rim = (k) => {
        const a = seed * 1.7 + k * Math.PI * 0.4 + tier * 0.55;
        const rr = r * (1 - tier * 0.30) * (0.84 + 0.24 * outUnit(seed + k, tier, 739));
        return [x + rr * Math.cos(a), y + h * (0.16 + 0.28 * tier + 0.08 * outUnit(seed, k, 743)), z + rr * Math.sin(a)];
      };
      for (let k = 0; k < 5; k++) pushTreeTri(rim((k + 1) % 5), rim(k), tip, col);
    }
  };

  // Natural park & shelterbelt trees standing directly on the South, SW, and SE green tactical lawn
  const southParkTrees = [
    [-44, 34, 4.5, 1.55], [-35, 36, 4.8, 1.62], [-26, 33.5, 4.3, 1.48], [-19, 35, 4.9, 1.65],
    [-13, 33.2, 4.2, 1.42], [-4, 35.5, 4.6, 1.52], [6, 34.2, 4.4, 1.48], [15, 36.4, 4.9, 1.64],
    [25, 34.6, 4.5, 1.52], [33, 35.8, 4.7, 1.56],
    // SE exterior quadrant park stands (east of SE diagonal road, `x > 48`)
    [54, 33.5, 4.6, 1.54], [62, 36.0, 5.0, 1.66], [71, 34.2, 4.5, 1.50], [82, 37.5, 4.8, 1.60],
    [58, 43.0, 5.1, 1.70], [68, 45.5, 4.7, 1.56], [79, 44.0, 5.2, 1.72],
    // Mid-south & outer-south park stands (`z = 44..62`, blending seamlessly into the outer forest ring on the tactical lawn!)
    [-52, 46, 4.9, 1.62], [-39, 47, 4.8, 1.60], [-24, 46, 5.1, 1.68], [-12, 48, 4.5, 1.50],
    [2, 47, 4.9, 1.62], [16, 48.5, 4.7, 1.58], [29, 46.5, 5.0, 1.65], [39, 49, 4.6, 1.52],
    [-46, 57, 5.2, 1.72], [-31, 58, 5.0, 1.65], [-16, 56, 5.3, 1.74], [-1, 58.5, 4.9, 1.64],
    [13, 56.5, 5.2, 1.70], [27, 58, 5.0, 1.66], [38, 56.5, 4.8, 1.60],
    [64, 54, 5.1, 1.68], [76, 56, 5.3, 1.74], [88, 53, 4.9, 1.62]
  ];
  southParkTrees.forEach(([tx, tz, th, tr], idx) => emitSouthLawnConifer(tx, tz, th, tr, 900 + idx));
  return { southParkTreesCount: southParkTrees.length };
}

/**
 * Step 3 Node 2 + Node 3 + Node 4 Northern Forest, Grass Base & Unified Outer 5-Story Panel Districts:
 *   - `northernForestGreyConcreteAreaM2 === 0`: full green tactical forest grass right up to the back of the northern
 *     PO-2 fence (`wz = -0.62`), the NW longitudinal house apron (`wx = -2.38`), and the northern exit road curb (`wx = 16.42`);
 *   - Evenly planted pines/spruces across the former bare southern strip (`wz = -5.8 .. -2.35 m`) with strict crown setback
 *     from the inner side of the northern fence (`crownMaxZ <= -1.08 m < -0.62 m`);
 *   - Replaces all giant grey concrete slabs in West, NW, North (behind NE-1/NE-2), NE, and East courtyards with
 *     tactical green lawns + perimeter road sidewalks + `~1.05 m` building aprons;
 *   - Upgrades all external 5-story buildings (`eastCourts`, `westCourts`, NW courts, horizon blocks) to unified intact
 *     `1-464` panel shells with 3D balconies, roof parapets & roof boxes (`exteriorCutawayRoomsCount === 0`).
 */
export function emitStep3NorthernForestAndOuterDistricts3D({ soilMb, cutFullMb, cutPlinthMb, outUnit, outHash }) {
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const clampRange = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  const pushTri = (mb, a, ca, b, cb, c, cc, wx, wy, wz, heatTag = -14) => {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    if (nx * wx + ny * wy + nz * wz >= 0) {
      mb.pushVertex(a[0], a[1], a[2], nx / nl, ny / nl, nz / nl, ca, 0.04, heatTag);
      mb.pushVertex(b[0], b[1], b[2], nx / nl, ny / nl, nz / nl, cb, 0.04, heatTag);
      mb.pushVertex(c[0], c[1], c[2], nx / nl, ny / nl, nz / nl, cc, 0.04, heatTag);
    } else {
      mb.pushVertex(a[0], a[1], a[2], -nx / nl, -ny / nl, -nz / nl, ca, 0.04, heatTag);
      mb.pushVertex(c[0], c[1], c[2], -nx / nl, -ny / nl, -nz / nl, cc, 0.04, heatTag);
      mb.pushVertex(b[0], b[1], b[2], -nx / nl, -ny / nl, -nz / nl, cb, 0.04, heatTag);
    }
  };

  const nearDiagNwRoad = (x, z, halfClear = 4.35) => {
    if (x > -8.2 || z > 12.0 || z < -49.0) return false;
    const slope = (nwCenterXAtZ(z + 0.1) - nwCenterXAtZ(z - 0.1)) / 0.2;
    return Math.abs(x - nwCenterXAtZ(z)) < halfClear * Math.hypot(1, slope);
  };

  const hitsNorthBuilding = (x, z, pad = 1.15) =>
    (x > -7.45 - pad && x < -2.95 + pad && z > -9.15 - pad && z < 5.15 + pad) ||
    (x > -11.20 - pad && x < -0.02 + pad && z > 4.45 - pad && z < 11.40 + pad) ||
    nearDiagNwRoad(x, z, 3.65 + pad * 0.75) ||
    (x > 24.85 - pad && x < 33.35 + pad && z > -6.50 - pad) ||
    (x > 36.35 - pad && x < 41.45 + pad && z > -8.60 - pad) ||
    (x > 41.50 - pad && x < 44.90 + pad && z > -3.55 - pad) ||
    (x > 43.80 - pad && x < 76.50 && z > -6.15 - pad);

  const BASE_COLS_N = 56;
  const ROWS_N = 26;
  const mapUtoX = (u) => {
    const s = u * 2.0 - 1.0;
    const curved = s * (0.64 + 0.36 * s * s);
    return 6.0 + curved * 104.0;
  };
  // Include exact seam knots [15.50, 15.56, 20.44, 20.50] so the depressed northern road trench
  // [15.56..20.44] transitions strictly underneath the [15.52..16.00] & [20.00..20.48] sidewalks
  // with ZERO sloped grass triangles intruding across [16.00..20.00]!
  const xColsN = (() => {
    const raw = [-180, 200, 15.50, 15.56, 20.44, 20.50];
    for (let i = 1; i < BASE_COLS_N - 1; i++) {
      const x = mapUtoX(i / (BASE_COLS_N - 1));
      if ((x > 15.30 && x < 15.75) || (x > 20.25 && x < 20.70)) continue;
      raw.push(x);
    }
    raw.sort((a, b) => a - b);
    return raw;
  })();
  const COLS_N = xColsN.length;

  // Level urban & forest ground plane (`0.095..0.118 m`) meeting `0.134 m` district sidewalks without cliffs or floating trunks!
  // Depressed cleanly below the `4.00 m` northern exit road (`wx in [15.55..20.45]`) so 0 grass/soil triangles poke through asphalt!
  const sampleSoilHeight = (x, z) => {
    if (x >= 15.55 && x <= 20.45) {
      return -0.025;
    }
    if (z >= -0.26) return 0.064;
    const h1 = Math.sin(x * 0.29 + 0.8) * Math.cos(z * 0.34 - 0.5);
    const h2 = Math.sin((x - z) * 0.62 + 1.7) * 0.5;
    const inCentralWoods = x >= -3.2 && x <= 24.6 && z <= -1.2 && z >= -26.0 ? 1.0 : 0.25;
    return 0.114 + (0.008 * h1 + 0.005 * h2) * inCentralWoods;
  };

  const soilPoint = (i, j) => {
    const v = j / (ROWS_N - 1);
    const x = xColsN[i];
    const z = j === ROWS_N - 1 ? -170 : -0.26 - Math.pow(v, 1.76) * 124.0;
    const n1 = outUnit(i, j, 216);
    const n2 = outUnit(i * 2 + 7, j * 2 + 3, 523);
    const patch = 0.5 + 0.5 * Math.sin(x * 0.38 + n1 * 2.1) * Math.cos(z * 0.42 - n2 * 1.9);
    const y = sampleSoilHeight(x, z);

    // Rich muted tactical olive-forest lawn across ALL northern forest & external courtyards (ZERO grey concrete overrides!)
    const inDenseCanopy =
      x >= -13.5 && x <= 24.6 && z <= -2.0 && z >= -25.5
        ? clamp01((-1.2 - z) / 3.4) * (1.0 - clamp01((x - 15.8) / 1.4) * (1.0 - clamp01((x - 20.2) / 1.4)))
        : 0.0;
    const baseR = TACTICAL_LAWN_COL[0] * (0.94 + 0.13 * patch);
    const baseG = TACTICAL_LAWN_COL[1] * (0.95 + 0.14 * patch);
    const baseB = TACTICAL_LAWN_COL[2] * (0.94 + 0.12 * patch);
    // Slightly deeper forest-moss green directly under dense pine canopy (still decisively green: G > R + 0.030, G > B + 0.044)
    const shadeK = 1.0 - 0.22 * inDenseCanopy;
    return {
      x,
      y,
      z,
      color: [baseR * shadeK, baseG * (1.0 - 0.16 * inDenseCanopy), baseB * shadeK]
    };
  };

  // Emit continuous `-18` tactical grass across the ENTIRE northern band (`z = -170 .. -0.26 m`) right up to the back of the northern fence!
  const emitSoil = () => {
    cutPlinthMb.addQuad(
      [-180, 0.012, -170],
      [-180, 0.012, -5.85],
      [200, 0.012, -5.85],
      [200, 0.012, -170],
      TACTICAL_LAWN_COL,
      0.02,
      -18
    );
    // Dedicated flush foreground forest grass bed (`wx = -14.5 .. 15.52` & `20.48 .. 24.85`, leaving `15.52..20.48` clear for the 4.00 m northern exit road & curbs!)
    emitUpQuad(soilMb, -14.5, -6.20, 15.52, -0.24, 0.112, TACTICAL_LAWN_COL, 0.02, -18);
    emitUpQuad(soilMb, 20.48, -6.20, 24.85, -0.24, 0.112, TACTICAL_LAWN_COL, 0.02, -18);

    let prevRow = Array.from({ length: COLS_N }, (_, i) => soilPoint(i, 0));
    for (let j = 1; j < ROWS_N; j++) {
      const row = Array.from({ length: COLS_N }, (_, i) => soilPoint(i, j));
      for (let i = 0; i < COLS_N - 1; i++) {
        const points = [prevRow[i], prevRow[i + 1], row[i + 1], prevRow[i], row[i + 1], row[i]];
        const intoCut = row[i].z < -5.85;
        for (const p of points) {
          // Strictly `heat = -18` everywhere (NEVER `-14`, which `shaders3d.js:515` desaturates to grey concrete!)
          if (intoCut) cutFullMb.pushVertex(p.x, p.y, p.z, 0, 1, 0, p.color, 0.03, -18);
          else soilMb.pushVertex(p.x, p.y, p.z, 0, 1, 0, p.color, 0.03, -18);
        }
      }
      prevRow = row;
    }
  };

  const sectorDefs = [
    { minX: -72.0, maxX: -20.0, cx: -42.0, cz: -20.0, w: 52.0, d: 38.0 },
    { minX: -20.0, maxX: -6.0, cx: -13.0, cz: -20.0, w: 16.0, d: 38.0 },
    { minX: -6.0, maxX: 8.0, cx: 1.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX: 8.0, maxX: 22.0, cx: 15.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX: 22.0, maxX: 36.0, cx: 29.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX: 36.0, maxX: 52.0, cx: 44.0, cz: -20.0, w: 16.0, d: 38.0 },
    { minX: 52.0, maxX: 76.0, cx: 63.0, cz: -20.0, w: 24.0, d: 38.0 }
  ];
  const tuftsBySector = sectorDefs.map(() => []);
  const shrubsBySector = sectorDefs.map(() => []);
  const treesBySector = sectorDefs.map(() => []);
  const pickSector = (x) => {
    for (let s = 0; s < sectorDefs.length - 1; s++) {
      if (x < sectorDefs[s].maxX) return s;
    }
    return sectorDefs.length - 1;
  };

  for (let i = 0; i < 48; i++) {
    const x = -9.5 + outUnit(i, 11, 701) * 33.5;
    const z = -1.05 - outUnit(i, 23, 709) * 5.6;
    if (hitsNorthBuilding(x, z, 0.45) || roadClearance(x, z) < 0.55) continue;
    tuftsBySector[pickSector(x)].push({ x, z, h: 0.14 + 0.24 * outUnit(i, 37, 719), seed: outHash(i, 91, 727) });
  }

  // Node 3: Evenly planted front & second rows filling the former 4–6 m bare strip behind the northern PO-2 fence (`wz = -0.62 m`)!
  // Strict crown clearance: `z + radius <= -1.08 m < -0.62 m` -> ZERO canopy overhang across the northern fence or over row-0 enemy markers!
  const southEdgeForestInfill = [
    // Row A (`wz = -2.38 .. -2.75 m`, right behind the northern fence, between NW house apron `-2.38` and northern road curb `15.84`)
    [-1.45, -2.42, 4.05, 1.06, 951],
    [ 0.35, -2.55, 4.35, 1.14, 952],
    [ 2.25, -2.38, 4.15, 1.08, 953],
    [ 4.10, -2.62, 4.50, 1.16, 954],
    [ 6.05, -2.44, 4.25, 1.10, 955],
    [ 7.95, -2.68, 4.55, 1.18, 956],
    [ 9.85, -2.42, 4.20, 1.08, 957],
    [11.75, -2.58, 4.45, 1.15, 958],
    [13.85, -2.48, 4.10, 1.06, 959],
    // East of northern exit road (`wx = 20.9 .. 23.6 m`, west of NE-1 apron)
    [21.25, -2.52, 4.05, 1.05, 960],
    [23.15, -2.64, 4.20, 1.10, 961],
    // Row B (`wz = -3.85 .. -4.45 m`, staggered between Row A trunks to weave seamlessly into the deep forest!)
    [-0.60, -3.95, 4.85, 1.28, 962],
    [ 1.35, -4.15, 5.15, 1.34, 963],
    [ 3.20, -3.88, 4.95, 1.30, 964],
    [ 5.15, -4.25, 5.30, 1.38, 965],
    [ 7.05, -3.92, 5.05, 1.32, 966],
    [ 8.95, -4.30, 5.35, 1.38, 967],
    [10.85, -3.96, 5.00, 1.32, 968],
    [12.85, -4.18, 4.85, 1.28, 969],
    [22.25, -4.08, 4.65, 1.24, 970]
  ];
  let southForestEdgeInfillTrees = 0;
  let maxSouthForestCrownZ = -99;
  for (const [tx, tz, th, tr, ts] of southEdgeForestInfill) {
    if (roadClearance(tx, tz) < TREE_SHOULDER + TREE_BASE_RADIUS) continue;
    const sec = pickSector(tx);
    treesBySector[sec].push({ x: tx, z: tz, h: th, radius: tr, seed: outHash(ts, 3, 977) });
    shrubsBySector[sec].push({ x: tx + 0.35, z: tz - 0.30, h: 0.68, seed: outHash(ts, 5, 983) });
    southForestEdgeInfillTrees++;
    if (tz + tr > maxSouthForestCrownZ) maxSouthForestCrownZ = tz + tr;
  }

  // Main Central Pine & Spruce Forest (`wx = -2.6 .. +24.5 m, wz = -24.5 .. -5.2 m`)
  for (let row = 0; row < 8; row++) {
    const far = row >= 4;
    const left = -2.6;
    const right = far ? 23.2 : 24.4;
    const count = far ? 9 : 11;
    for (let i = 0; i < count; i++) {
      const x = left + ((i + 0.16 + 0.70 * outUnit(i, row, 919)) * (right - left)) / count;
      const z = far
        ? -14.0 - (row - 4) * 2.35 - 1.15 * outUnit(i, row, 929)
        : -5.35 - row * 2.15 - 0.95 * outUnit(i, row, 929);
      if (hitsNorthBuilding(x, z, 1.25) || roadClearance(x, z) < TREE_SHOULDER + TREE_BASE_RADIUS) continue;
      const centerTaper = Math.exp(-Math.pow((x - 11.0) / 13.8, 2));
      const neEdgeTaper = x > 21.2 ? Math.max(0.54, 1.0 - (x - 21.2) * 0.13) : 1.0;
      const rearHorizonTaper = clampRange(1.0 - Math.max(0, -z - 9.5) * 0.030, 0.50, 1.0);
      const h = (5.3 + 2.3 * centerTaper + (1.8 + 1.4 * centerTaper) * outUnit(i, row, 937)) * neEdgeTaper * rearHorizonTaper;
      const radius = 1.42 + 0.98 * outUnit(i, row, 723);
      const sector = pickSector(x);
      treesBySector[sector].push({ x, z, h, radius, seed: outHash(i, row, 911) });
      if (row < 2) {
        const sx = x + 1.1 * outUnit(i, 1, 113) - 0.55;
        const sz = z + 0.65;
        if (!hitsNorthBuilding(sx, sz, 0.55) && roadClearance(sx, sz) > 0.9) {
          shrubsBySector[sector].push({ x: sx, z: sz, h: 0.65 + outUnit(i, 1, 829) * 0.62, seed: outHash(i, 1, 839) });
        }
      }
    }
  }

  const capNwFlankTreeH = (x, z, rawH, jitter) => {
    const gy = sampleSoilHeight(x, z);
    const maxTopWy = 6.85 + 0.435 * Math.min(0, z) + 0.58 * jitter;
    return clampRange(Math.min(rawH, maxTopWy - gy), 2.35, rawH);
  };

  // Controlled low conifer groups in NE-1/NE-2 gap & north of parking pocket
  const neLowGapScreen = [
    [34.35, -3.95, 2.22, 1.08, 301],
    [35.28, -5.05, 2.32, 1.12, 302],
    [34.48, -6.25, 2.18, 1.10, 303],
    [35.32, -7.35, 2.12, 1.06, 304]
  ];
  for (const [gx, gz, gh, gr, gs] of neLowGapScreen) {
    const sec = pickSector(gx);
    treesBySector[sec].push({ x: gx, z: gz, h: gh, radius: gr, seed: outHash(gs, 7, 503), darkTone: 0.84 });
  }
  const neParkingNorthEdge = [
    [46.20, -7.45, 3.05, 1.24, 311], [49.40, -7.80, 3.25, 1.30, 312], [52.80, -9.20, 3.15, 1.28, 313],
    [56.40, -9.40, 3.10, 1.28, 315], [60.10, -9.10, 2.90, 1.24, 316]
  ];
  for (const [px, pz, ph, pr, ps] of neParkingNorthEdge) {
    const sec = pickSector(px);
    treesBySector[sec].push({ x: px, z: pz, h: ph, radius: pr, seed: outHash(ps, 11, 661), darkTone: 0.86 });
  }

  // Dense NW pine thicket behind & west of `СЗ-дом`
  for (let row = 0; row < 4; row++) {
    for (let i = 0; i < 4; i++) {
      const x = -9.35 + ((i + 0.14 + 0.72 * outUnit(i, row, 401)) * 6.85) / 4;
      const z = -10.35 - row * 3.30 - 1.10 * outUnit(i, row, 409);
      if (hitsNorthBuilding(x, z, 0.45)) continue;
      const jit = outUnit(i, row, 419);
      const centralBlend = clamp01((x + 5.8) / 3.4);
      const rawH = 4.65 + 1.35 * jit;
      const h = capNwFlankTreeH(x, z, rawH, jit) * (1.0 - centralBlend) + rawH * centralBlend;
      const radius = 1.42 + 0.68 * outUnit(i, row, 421);
      treesBySector[pickSector(x)].push({ x, z, h, radius, seed: outHash(i + 80, row, 431), darkTone: 0.84 });
    }
  }
  const nwWestWallSpecs = [
    [-8.35, 2.65, 4.15, 1.28, 441], [-8.40, 0.25, 4.45, 1.34, 442], [-8.35, -2.20, 4.55, 1.38, 443],
    [-8.40, -4.75, 4.50, 1.36, 444], [-8.35, -7.30, 4.60, 1.40, 445],
    [-10.55, -1.65, 4.30, 1.32, 446], [-10.85, -4.35, 4.45, 1.36, 447], [-11.15, -7.05, 4.50, 1.40, 448],
    [-13.25, -6.25, 4.20, 1.32, 450], [-13.70, -9.05, 4.30, 1.34, 451]
  ];
  for (const [wxT, wzT, whT, wrT, wsT] of nwWestWallSpecs) {
    if (hitsNorthBuilding(wxT, wzT, 0.30)) continue;
    const jit = outUnit(wsT, 3, 457);
    const h = capNwFlankTreeH(wxT, wzT, whT, jit);
    treesBySector[pickSector(wxT)].push({ x: wxT, z: wzT, h, radius: wrT, seed: outHash(wsT, 5, 463), darkTone: 0.82 });
  }

  const emitGrassTuft = (t) => {
    const gy = sampleSoilHeight(t.x, t.z);
    const rootC = [0.072, 0.106, 0.056];
    const strawVar = (t.seed & 7) / 7;
    const tipC = [0.165 + strawVar * 0.045, 0.220 + strawVar * 0.042, 0.118 + strawVar * 0.024];
    const BLADES = 5;
    const baseYaw = (t.seed % 31) * 0.203;
    for (let k = 0; k < BLADES; k++) {
      const ang = baseYaw + (k * Math.PI * 2) / BLADES;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const px = -sa;
      const pz = ca;
      const bHalf = 0.066 + (k & 1) * 0.020;
      const splay = 0.18 + ((t.seed >>> (k + 1)) & 3) * 0.048;
      const bh = t.h * (0.78 + ((t.seed >>> (k + 2)) & 3) * 0.10);
      const pL = [t.x + ca * 0.025 + px * bHalf, gy - 0.005, t.z + sa * 0.025 + pz * bHalf];
      const pR = [t.x + ca * 0.025 - px * bHalf, gy - 0.005, t.z + sa * 0.025 - pz * bHalf];
      const pT = [t.x + ca * splay, gy + bh, t.z + sa * splay];
      pushTri(cutFullMb, pL, rootC, pR, rootC, pT, tipC, -ca * 0.25, 0.92, -sa * 0.25, -19);
    }
  };

  const emitUnderbrushShrub = (s) => {
    const gy = sampleSoilHeight(s.x, s.z);
    const coreDark = [0.068, 0.104, 0.062];
    const leafMid = [0.102, 0.148, 0.092];
    const leafTip = [0.118, 0.168, 0.104];
    for (let layer = 0; layer < 3; layer++) {
      const ly = gy + s.h * (0.28 + layer * 0.28);
      const rad = s.h * (0.70 - layer * 0.13);
      const droop = s.h * (0.20 - layer * 0.03);
      const lift = s.h * 0.15;
      const yaw0 = layer * 2.1 + (s.seed % 19) * 0.33;
      for (let k = 0; k < 3; k++) {
        const ang = yaw0 + (k * Math.PI * 2) / 3;
        const dx = Math.cos(ang);
        const dz = Math.sin(ang);
        const px = -dz;
        const pz = dx;
        const L = rad * (0.82 + ((s.seed >>> (layer * 3 + k)) & 3) * 0.11);
        const W = L * 0.50;
        const hub = [s.x, ly + lift, s.z];
        const fL = [s.x + dx * (L * 0.52) + px * W, ly + lift * 0.22 - droop * 0.30, s.z + dz * (L * 0.52) + pz * W];
        const fR = [s.x + dx * (L * 0.52) - px * W, ly + lift * 0.22 - droop * 0.30, s.z + dz * (L * 0.52) - pz * W];
        const tip = [s.x + dx * L, Math.max(gy + 0.03, ly - droop), s.z + dz * L];
        const cOut = layer === 2 ? leafTip : leafMid;
        pushTri(cutFullMb, hub, coreDark, fL, leafMid, tip, cOut, dx * 0.25, 0.92, dz * 0.25, -19);
        pushTri(cutFullMb, hub, coreDark, tip, cOut, fR, coreDark, dx * 0.25, 0.92, dz * 0.25, -19);
      }
    }
  };

  let totalOutskirtsTreesCount = 0;
  let floatingTreesCount = 0;
  let bushesOnSidewalksCount = 0;
  let treesOnOutskirtsRoadsCount = 0;
  let minTreeClearance = Infinity;
  let bushesOnAsphaltCount = 0;
  const recordGroundedTree = (x, z, groundY, trunkBotY) => {
    const clearance = roadClearance(x, z) - TREE_BASE_RADIUS;
    if (clearance < TREE_SHOULDER) treesOnOutskirtsRoadsCount++;
    minTreeClearance = Math.min(minTreeClearance, clearance);
    totalOutskirtsTreesCount++;
    if (trunkBotY > groundY - 0.18) floatingTreesCount++;
  };

  const emitTallPineOrSpruce = ({ x, z, h, radius, seed, darkTone = 1.0 }) => {
    const start = cutFullMb.data.length;
    const y = sampleSoilHeight(x, z);
    const near = z >= -9.6 && z <= 12.0;
    const midTier = !near && z >= -18.5;
    const dark = shadeCol([0.042, 0.064, 0.044], darkTone);
    const mid = shadeCol([0.094, 0.128, 0.080], darkTone);
    const top = shadeCol([0.164, 0.216, 0.132], darkTone);
    const bark = [0.071, 0.061, 0.049];
    const trunkBot = y - 0.34;
    const trunkTop = y + h * 0.56;
    cutFullMb.addCylinder(x, (trunkBot + trunkTop) * 0.5, z, 0.068, 0.175, trunkTop - trunkBot, 'y', near ? 4 : 3, bark, {
      noCaps: true
    });
    recordGroundedTree(x, z, y, trunkBot);

    const lobes = near ? 4 : midTier ? 4 : 3;
    for (let j = 0; j < lobes; j++) {
      const phase = (seed % 23) + j * 2.39;
      const t = j / (lobes - 1);
      const reach = radius * (0.38 - 0.32 * t);
      const cx = x + reach * Math.cos(phase);
      const cz = z + reach * Math.sin(phase);
      const r = radius * (near ? 0.88 - 0.52 * t : midTier ? 0.94 - 0.50 * t : 1 - 0.43 * t);
      const cy = y + h * (near ? 0.24 + 0.60 * t : midTier ? 0.24 + 0.58 * t : 0.32 + 0.50 * t);
      const apex = [cx + 0.12 * r, cy + h * (0.18 - 0.03 * t), cz - 0.15 * r];
      const hub = [cx, cy - h * 0.084, cz];
      const step = Math.PI / 3;
      const rim = (k) => {
        const a = phase + step * k;
        const len = r * (0.54 + 0.61 * outUnit(seed + k, j, 439));
        return [cx + len * Math.cos(a), cy + h * (0.084 * outUnit(seed + k, j, 322) - 0.05), cz + len * Math.sin(a)];
      };
      let a = rim(0);
      for (let k = 0; k < 6; k++) {
        const b = rim((k + 1) % 6);
        const dx = a[0] + b[0] - 2 * cx;
        const dz = a[2] + b[2] - 2 * cz;
        const shade = shadeCol(mid, 0.58 + 0.62 * outUnit(seed + k, j, 613));
        const tip = shadeCol(top, 0.62 + 0.38 * t);
        pushTri(cutFullMb, apex, tip, a, dark, b, shade, dx, 1, dz, -19);
        if (near) {
          if (j === 0) pushTri(cutFullMb, hub, dark, a, dark, b, shade, dx, -1, dz, -19);
          const fork = [cx + dx * 0.62, cy - h * (0.02 + 0.06 * outUnit(seed, k, 874)), cz + dz * 0.62];
          pushTri(cutFullMb, a, shade, b, mid, fork, dark, dx, 1, dz, -19);
        }
        a = b;
      }
    }
    for (let i = start; i < cutFullMb.data.length; i += 11) {
      cutFullMb.data[i + 9] = z;
      cutFullMb.data[i + 10] = -19;
    }
  };

  // All external 5-story residential blocks (East, NE, North behind NE-1/NE-2, NW, West, and Horizon Ring)
  const eastCourts = [
    [32, -18.7, 12.6, 4.4], [42, -19, 4.5, 6.5], [56, -17, 13, 4.8],
    [65, -18, 4.5, 6.6], [55, -4, 12.6, 4.3], [65, 0.6, 4.4, 8],
    [32, -31, 13.4, 4.6], [42, -32, 4.5, 9.6], [52, -32, 4.6, 10],
    [62, -34, 11.6, 4.4], [30, -44.5, 4.6, 6.8], [39, -46, 11.6, 4.6],
    [59, -45, 15, 4.5], [78, -44, 9, 4.4], [90, -45, 10, 4.8],
    [76, -31.5, 4.8, 9.6], [89, -31, 10.5, 4.6], [78, -17, 10, 4.8],
    [91, -14, 4.5, 13.6], [77, -3, 4.8, 9.4], [88, 0, 12, 4.6],
    [78, 14, 10, 4.5], [91, 12, 4.8, 11.6]
  ];
  const westCourts = [
    [-23.5, -17.5, 8.2, 4.2], [-33.0, -19.5, 4.3, 8.6],
    [-15, -22, 4.3, 10.6], [-24, -30.5, 11, 4.6], [-37, -32, 4.4, 9],
    [-47, -31, 10, 4.5], [-17, -44, 8.4, 4.7], [-27, -45, 8.4, 4.5],
    [-43, -45, 13, 4.7], [-61, -43, 8.6, 4.5],
    [-30, 6.5, 10.5, 4.5], [-42, 2, 4.4, 13], [-54, -9, 10, 4.8],
    [-55, 7, 12.5, 4.7], [-68, 7, 4.4, 10], [-68, -12, 4.7, 14],
    [-81, 9, 10, 4.6], [-81, -5, 10, 4.5], [-81, -19, 4.5, 12]
  ];
  const leftHorizonBlocks = [
    [-92.0, 2.0, 4.8, 12.8], [-94.0, -18.0, 4.8, 12.2], [-83.0, -47.0, 12.0, 4.8],
    [-74.0, -56.5, 14.5, 4.8], [-58.5, -55.0, 16.5, 5.0], [-45.0, -57.5, 9.8, 4.8],
    [-35.5, -55.5, 12.8, 4.6], [-23.5, -58.0, 13.6, 4.6], [-9.5, -61.5, 15.2, 4.8],
    [8.5, -63.0, 14.8, 4.8], [-80.0, -72.0, 14.8, 5.0], [-63.0, -70.5, 11.2, 4.8],
    [-50.5, -73.0, 15.6, 5.0], [-31.0, -71.5, 10.6, 4.8], [-17.5, -74.0, 14.2, 4.8]
  ];
  const rightHorizonBlocks = [
    [26.5, -60.0, 14.2, 4.8], [39.0, -56.0, 10.4, 4.8], [48.5, -57.5, 13.2, 4.8],
    [63.5, -55.5, 16.8, 5.0], [78.5, -57.0, 11.4, 4.8], [91.5, -59.5, 14.0, 4.8],
    [32.0, -72.5, 14.8, 5.0], [45.5, -70.5, 10.6, 5.0], [57.5, -73.5, 15.2, 5.0],
    [71.5, -71.5, 11.2, 5.0], [85.5, -74.0, 14.6, 5.0], [100.0, -28.0, 4.8, 12.8],
    [102.0, -6.0, 4.8, 13.2]
  ];

  const allOuterFiveStoryLots = [
    ...eastCourts.map((b) => ({ b, far: false })),
    ...westCourts.map((b) => ({ b, far: false })),
    ...leftHorizonBlocks.map((b) => ({ b, far: true })),
    ...rightHorizonBlocks.map((b) => ({ b, far: true }))
  ];
  const courts = [...eastCourts, ...westCourts];
  const skylineLots = [...leftHorizonBlocks, ...rightHorizonBlocks];

  const obstructsCourt = (x, z) =>
    allOuterFiveStoryLots.some(({ b: [cx, cz, w, d] }) => Math.abs(x - cx) < w * 0.5 + 1.35 && Math.abs(z - cz) < d * 0.5 + 1.35) ||
    roadClearance(x, z) < TREE_SHOULDER + TREE_BASE_RADIUS;

  let detailedOuterFiveStoryCount = 0;

  const regionOf = (x, z) => {
    if (x < -45) return 0;
    if (x < -5 && z > -42) return 1;
    if (x <= 20 && z <= 14) return 2;
    if (x <= 50 && z <= -4) return 3;
    if (x > 68) return 5;
    if (x > 26 && z <= 24) return 4;
    return 6;
  };
  const REGION_NAMES = [
    'outer_west_far',
    'outer_west_near',
    'outer_north_west',
    'outer_north_east',
    'outer_east_near',
    'outer_east_far',
    'outer_south_horizon'
  ];

  // Fullscreen far-sky dome triangle in permanent terrain batch (`aMat.y == -22`)
  const emitSkyDomeToSoil = () => {
    for (const [x, y] of [[-1, -1], [3, -1], [-1, 3]]) {
      soilMb.pushVertex(x, -2, -y, 0, 1, 0, [0, 0, 0], 0, -22);
    }
  };

  const emitSkylineStacksForRegion = (reg) => {
    const emitBoilerStack = (x, z, h) => {
      if (regionOf(x, z) !== reg) return;
      const y0 = sampleSoilHeight(x, z) - 0.6;
      const stackCol = [0.046, 0.054, 0.066];
      const capCol = [0.034, 0.040, 0.050];
      cutFullMb.addCylinder(x, y0 + (h + 0.6) * 0.5, z, 0.36, 0.78, h + 0.6, 'y', 8, stackCol, { heat: -21.0, noCaps: true });
      cutFullMb.addCylinder(x, y0 + h + 0.6, z, 0.43, 0.43, 0.24, 'y', 8, capCol, { heat: -21.0 });
    };
    const emitWaterTower = (x, z, h) => {
      if (regionOf(x, z) !== reg) return;
      const y0 = sampleSoilHeight(x, z) - 0.6;
      const shaftH = h * 0.70 + 0.6;
      const tankH = h * 0.30;
      const colShaft = [0.044, 0.052, 0.064];
      const colTank = [0.050, 0.060, 0.072];
      cutFullMb.addCylinder(x, y0 + shaftH * 0.5, z, 0.52, 0.82, shaftH, 'y', 8, colShaft, { heat: -21.0, noCaps: true });
      cutFullMb.addCylinder(x, y0 + shaftH + tankH * 0.5, z, 1.32, 1.18, tankH, 'y', 8, colTank, { heat: -21.0 });
      cutFullMb.addCylinder(x, y0 + shaftH + tankH + 0.22, z, 0.15, 1.36, 0.44, 'y', 8, colShaft, { heat: -21.0, noCaps: true });
    };
    emitBoilerStack(-53.5, -60.5, 13.5);
    emitWaterTower(-28.5, -60.0, 9.8);
    emitBoilerStack(58.8, -60.5, 14.6);
    emitWaterTower(70.8, -59.5, 10.8);
  };

  const standTree = (x, z, h, r, seed) => {
    if (roadClearance(x, z) < TREE_SHOULDER + TREE_BASE_RADIUS) return;
    const y = sampleSoilHeight(x, z);
    const tint = 0.85 + 0.15 * outUnit(seed, 7, 53);
    const color = shadeCol([0.109, 0.132, 0.104], tint);
    const stem = [0.077, 0.069, 0.062];
    const trunkBot = y - 0.34;
    const trunkTop = y + h * 0.48;
    cutFullMb.addCylinder(x, (trunkBot + trunkTop) * 0.5, z, 0.07, 0.12, trunkTop - trunkBot, 'y', 4, stem, {
      heat: -19,
      noCaps: true
    });
    recordGroundedTree(x, z, y, trunkBot);
    cutFullMb.addCylinder(x, y + h * 0.435, z, 0.17 * r, r, h * 0.57, 'y', 5, shadeCol(color, 0.87), {
      heat: -19,
      noCaps: true
    });
    cutFullMb.addCylinder(x, y + h * 0.725, z, 0.02, 0.77 * r, h * 0.55, 'y', 5, color, {
      heat: -19,
      noCaps: true
    });
  };

  const belts = [
    [25, -14, 19, 0], [24, -21.5, 44, 0], [23, -36.5, 45, 0], [26, -42, 39, 0],
    [49, -11.7, 13, 0], [60, 3, 0, 5], [68.5, -20, 0, 27],
    [73, -23, 0, 39], [81, -35, 0, 35], [89, -21, 0, 13], [88, 7, 0, 11],
    [-12, -36, 0, 21], [-18, -34, 0, 19], [-52, -36, 39, 0], [-50, -41.5, 36, 0],
    [-53, -24, 19, 0], [-35, -11, 0, 22], [-40, -5, 0, 17], [-59, -5, 11, 0],
    [-61, 2, 0, 11], [-72, -24, 0, 35], [-84, -27, 0, 39],
    [-84, -52, 68, 0], [23, -52, 71, 0], [4, -29, 0, 10], [9, -34, 0, 12], [-5, -32, 0, 14]
  ];
  const swWestGrove = [
    [-15.8, 9], [-18.2, 7.4], [-18.95, 10.2], [-16.5, 12], [-15.8, 14.6], [-18, 15.7],
    [-20.8, 14.2], [-23.4, 15.8], [-26.2, 14.8], [-29.5, 15.6], [-33.2, 15.2], [-22.0, 11.2], [-25.4, 9.6],
    [-16, 5], [-17, 3], [-18, 5], [-19, 2], [-21, 1], [-23, 0], [-25, -2],
    [-15, -5], [-17, -7], [-19, -9], [-21, -11], [-23, -13],
    [-16, -10], [-18, -12], [-20, -14], [-14, -13]
  ];
  const ringSectors = Array(24).fill(0);
  const allHorizonLots = [...courts, ...skylineLots];

  const emitDistrictRegion = (reg) => {
    emitSkylineStacksForRegion(reg);

    // 1) External 5-story `1-464` buildings belonging to this spatial sector
    allOuterFiveStoryLots.forEach(({ b: [bx, bz, bw, bd], far }, idx) => {
      if (regionOf(bx, bz) !== reg) return;
      const gy = sampleSoilHeight(bx, bz);
      const dxOut = bx < 0 ? -bx : (bx > 36 ? bx - 36 : 0);
      const dzOut = bz < 0 ? -bz : (bz > 28 ? bz - 28 : 0);
      const useCompactFar = far || Math.hypot(dxOut, dzOut) > 16.5;
      emitIntactExteriorPanel5FShell3D(cutFullMb, soilMb, bx, bz, bw, bd, gy, 310 + idx, {
        apronWidth: 1.04,
        apronY: Math.max(0.129, gy + 0.013),
        emitApron: true,
        compactFar: useCompactFar
      });
      detailedOuterFiveStoryCount++;
    });

    // 2) District street grid drives whose midpoint falls in this spatial sector
    //    Dark graphite asphalt matching interior wet asphalt + muted dark-grey concrete sidewalks & longitudinal curbs (0 transverse gate dams!)
    const pavement = [0.134, 0.136, 0.138];
    const curbTopCol = [0.178, 0.180, 0.182];
    const curbJointCol = [0.088, 0.090, 0.092];
    const asphalt = [0.038, 0.042, 0.048];
    const dashCol = [0.195, 0.198, 0.202];
    for (const [x0, z0, x1, z1] of DISTRICT_DRIVES) {
      if (regionOf((x0 + x1) * 0.5, (z0 + z1) * 0.5) !== reg) continue;
      const cross = z0 === z1;
      const a = cross ? x0 : z0;
      const b = cross ? x1 : z1;
      const axis = cross ? z0 : x0;
      const atGate = x0 === 18 && !cross;
      const cuts = DISTRICT_DRIVES.filter(([x, z, u, v]) =>
        cross ? x === u && z <= axis && v >= axis : z === v && x <= axis && u >= axis
      )
        .map(([x, z, u, v]) => (cross ? [x, z, v] : [z, x, u]))
        .filter(([t]) => t >= a && t <= b)
        .sort(([t], [s]) => t - s);

      if (atGate) {
        // The 4.00 m [16.00..20.00] wet-asphalt carriageway is emitted seamlessly in `terrain:cleanStreets`.
        // Here we emit ONLY longitudinal side sidewalks & curbs ([15.52..16.00] & [20.00..20.48], inside (15.25..20.75))
        // starting strictly north of the PO-2 gate posts (z <= -0.92), plus a clean dashed centerline (>= 1.65 m setbacks).
        const N_LANE_HALF = 2.00;
        const N_WALK_HALF = 2.48;
        const gateClearZ = -0.92;
        const emitNorthWalkSeg = (zStart, zEnd, side) => {
          if (zEnd <= zStart + 0.05) return;
          const nSub = Math.max(1, Math.ceil((zEnd - zStart) / 1.4));
          const uIn = side * N_LANE_HALF;
          const uCurb = side * (N_LANE_HALF + 0.14);
          const uOut = side * N_WALK_HALF;
          for (let k = 0; k < nSub; k++) {
            const za = zStart + ((zEnd - zStart) * k) / nSub;
            const zb = zStart + ((zEnd - zStart) * (k + 1)) / nSub;
            const ya = evalNorthExitRoadY(za);
            const yb = evalNorthExitRoadY(zb);
            const quad = (u0, u1, hOff, col) => {
              const xa = axis + Math.min(u0, u1);
              const xb = axis + Math.max(u0, u1);
              cutFullMb.addQuad([xa, yb + hOff, zb], [xb, yb + hOff, zb], [xb, ya + hOff, za], [xa, ya + hOff, za], col, 0.06, -14);
            };
            quad(uIn, uOut, 0.014, pavement);
            quad(uIn, uCurb, 0.020, curbTopCol);
            // Vertical longitudinal curb riser facing the carriageway (ZERO transverse faces!)
            const cx = axis + uIn;
            if (side < 0) {
              cutFullMb.addQuad([cx, ya - 0.004, za], [cx, yb - 0.004, zb], [cx, yb + 0.020, zb], [cx, ya + 0.020, za], curbTopCol, 0.06, -14);
            } else {
              cutFullMb.addQuad([cx, yb - 0.004, zb], [cx, ya - 0.004, za], [cx, ya + 0.020, za], [cx, yb + 0.020, zb], curbTopCol, 0.06, -14);
            }
          }
        };
        for (const side of [-1, 1]) {
          let segStart = a;
          for (const [t, min, max] of cuts) {
            if (side < 0 ? min === axis : max === axis) continue;
            emitNorthWalkSeg(segStart, Math.min(gateClearZ, t - LANE_HALF), side);
            segStart = t + LANE_HALF;
          }
          emitNorthWalkSeg(segStart, gateClearZ, side);
        }
        // Clean muted-white dashed centerline along wx = 18.00 (continuing seamlessly from megatexture [-2.65..-1.43] at 0.14 m width, 1.22 m dash, 2.44 m pitch)
        for (let zTop = -3.87; zTop - 1.22 >= a + 2.0; zTop -= 2.44) {
          const zBot = zTop - 1.22;
          const zMid = (zTop + zBot) * 0.5;
          if (cuts.some(([k]) => Math.abs(k - zMid) < LANE_HALF + 2.10)) continue;
          const yTop = evalNorthExitRoadY(zTop) + 0.0035;
          const yMid = evalNorthExitRoadY(zMid) + 0.0035;
          const yBot = evalNorthExitRoadY(zBot) + 0.0035;
          cutFullMb.addQuad([17.930, yTop, zTop], [18.070, yTop, zTop], [18.070, yMid, zMid], [17.930, yMid, zMid], dashCol, 0.05, -14);
          cutFullMb.addQuad([17.930, yMid, zMid], [18.070, yMid, zMid], [18.070, yBot, zBot], [17.930, yBot, zBot], dashCol, 0.05, -14);
        }
        continue;
      }

      const nwStart = !cross && NW_WEST_LINKS.includes(x0);
      const nwEnd = !cross && NW_EAST_LINKS.includes(x0);
      const atAvenue = z1 === 20.65;
      const pocket = cross && z0 === 7.05;
      const first = nwStart || pocket ? a : (cross && x0 === 18 ? 20.00 : a - LANE_HALF);
      const last = nwEnd || atAvenue ? b : b + LANE_HALF;
      const point = (s, t, h) => {
        if (cross) return [s, h, axis + t];
        if (nwStart && s === first) s = tangentZ(x0, -3.1);
        if (nwEnd && s === last) s = tangentZ(x0, 3.1);
        return [axis + t, h, s];
      };
      const band = (l, r, u, v, h, col, matTag = -25) => {
        if (r <= l) return;
        if ((u > v) === cross) [u, v] = [v, u];
        cutFullMb.addQuad(point(l, u, h), point(l, v, h), point(r, v, h), point(r, u, h), col, 0.05, matTag);
      };

      const y = cross ? 0.126 : 0.124;
      const approach = atAvenue ? 2.4 : nwEnd ? 1.2 : 0;
      const lo = first + (nwStart ? 1.2 : 0);
      const hi = last - approach;
      const ramp = (from, to, h0, h1) => {
        const w = cross ? LANE_HALF : -LANE_HALF;
        cutFullMb.addQuad(point(from, -w, h0), point(from, w, h0), point(to, w, h1), point(to, -w, h1), asphalt, 0.05, -25);
      };
      if (nwStart) ramp(first, lo, 0.019, y);
      band(lo, hi, -LANE_HALF, LANE_HALF, y, asphalt, -25);
      if (approach) ramp(hi, last, y, 0.019);

      for (const side of [-1, 1]) {
        let start = first;
        const walk = (end) => {
          if (end <= start) return;
          if (pocket && side < 0) return;
          band(start, end, side * LANE_HALF, side * WALK_HALF, 0.134, pavement, -14);
          band(start, end, side * LANE_HALF, side * (LANE_HALF + 0.14), 0.140, curbTopCol, -14);
          for (let t = Math.ceil(start); t < end - 0.02; t += 1.5) {
            band(t, t + 0.02, side * LANE_HALF, side * (LANE_HALF + 0.14), 0.1415, curbJointCol, -14);
          }
        };
        for (const [t, min, max] of cuts) {
          if (side < 0 ? min === axis : max === axis) continue;
          const cutHalf = (!cross || t !== 18) ? LANE_HALF : 2.00;
          walk(t - cutHalf);
          start = Math.max(start, t + cutHalf);
        }
        walk(last);
      }
      // Narrow 2.24 m single-lane service drives stay clean dark asphalt (zero cramped dirty-yellow broken dashes!)
    }

    // 3) Courtyard tree belts in this spatial sector
    for (let i = 0; i < belts.length; i++) {
      const [ax, az, dx, dz] = belts[i];
      const n = Math.ceil((dx + dz) / 2.25);
      for (let j = 0; j < n; j++) {
        const t = (j + outUnit(i, j, 593) * 0.63) / n;
        const x = ax + dx * t + 1.15 * (outUnit(i, j, 595) - 0.5);
        const z = az + dz * t + 1.15 * (outUnit(i, j, 597) - 0.5);
        if (regionOf(x, z) !== reg || nearDiagNwRoad(x, z) || obstructsCourt(x, z)) continue;
        standTree(x, z, 2.8 + 2.0 * outUnit(i, j, 601), 0.92 + 0.52 * outUnit(i, j, 603), 500 + i * 59 + j);
      }
    }

    // 4) Horizon forest ring trees in this spatial sector
    for (let row = 0; row < 9; row++) {
      const radius = 50 + row * 7.2;
      const n = Math.round((2 * Math.PI * radius) / 3.25);
      for (let i = 0; i < n; i++) {
        const a = (2 * Math.PI * (i + 0.84 * outUnit(i, row, 1271))) / n;
        const r = radius + 2.4 * Math.sin(7 * a + row * 0.42) + 4 * (outUnit(i, row, 1273) - 0.5);
        const x = 18 + Math.cos(a) * r;
        const z = 14 + Math.sin(a) * r;
        if (
          regionOf(x, z) !== reg ||
          roadClearance(x, z) < TREE_SHOULDER + TREE_BASE_RADIUS ||
          (z > -7 && z < 20 && x > 35 && x < 69) ||
          allHorizonLots.some(([u, v, w, d]) => Math.abs(x - u) < w * 0.5 + 1.65 && Math.abs(z - v) < d * 0.5 + 1.65)
        ) {
          continue;
        }
        const y = z > 28 ? 0.126 : sampleSoilHeight(x, z);
        const h = 3.4 + row * 0.22 + outUnit(i, row, 1277) * 3.8;
        const w = 1.52 + outUnit(i, row, 1279) * 1.08;
        const col = shadeCol([0.108, 0.144, 0.110], 0.77 + 0.36 * outUnit(i, row, 1281));
        cutFullMb.addCylinder(x, y + (h * 0.4 - 0.38) * 0.5, z, 0.078, 0.154, h * 0.4 + 0.38, 'y', 3, [0.075, 0.068, 0.062], {
          noCaps: true,
          heat: -19
        });
        recordGroundedTree(x, z, y, y - 0.38);
        ringSectors[Math.floor((a * 12) / Math.PI)]++;
        for (let tier = 0; tier < 2; tier++) {
          const color = shadeCol(col, 0.8 + tier * 0.2);
          const rim = (k) => {
            const phase = a * 13 + k * Math.PI * 0.4 + tier;
            const rr = w * (1 - tier * 0.32) * (0.85 + 0.25 * outUnit(i, k % 5, 1283));
            return [x + rr * Math.cos(phase), y + h * (0.12 + 0.29 * tier + 0.1 * outUnit(i, k % 5, 1289)), z + rr * Math.sin(phase)];
          };
          const tip = [x + 0.25 * Math.cos(a * 17), y + h * (0.78 + 0.22 * tier), z + 0.25 * Math.sin(a * 17)];
          for (let k = 0; k < 5; k++) cutFullMb.addTri(rim(k + 1), rim(k), tip, color, 0.02, -19);
        }
      }
    }

    // 5) SW & West conifer grove + NE pine screen in their matching spatial sectors
    swWestGrove.forEach(([x, z], i) => {
      if (regionOf(x, z) !== reg || nearDiagNwRoad(x, z, 4.85) || obstructsCourt(x, z)) return;
      const y = z >= -0.25 ? 0.118 : sampleSoilHeight(x, z);
      const h = 3.55 + 1.65 * outUnit(i, 3, 821);
      const r = 1.08 + 0.46 * outUnit(i, 5, 823);
      const needles = shadeCol([0.106, 0.128, 0.099], 0.92 + 0.16 * outUnit(i, 9, 827));
      const gBot = y - 0.34;
      const gTop = y + h * 0.50;
      cutFullMb.addCylinder(x, (gBot + gTop) * 0.5, z, 0.065, 0.130, gTop - gBot, 'y', 5, [0.076, 0.066, 0.054], {
        heat: -19,
        noCaps: true
      });
      recordGroundedTree(x, z, y, gBot);
      cutFullMb.addCylinder(x, y + h * 0.555, z, 0.21 * r, r, h * 0.53, 'y', 5, shadeCol(needles, 0.88), {
        heat: -19,
        noCaps: true
      });
      cutFullMb.addCylinder(x, y + h * 0.77, z, 0.045, 0.79 * r, h * 0.46, 'y', 5, needles, {
        heat: -19,
        noCaps: true
      });
    });

    if (reg === 3) {
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < 8; i++) {
          const x = 24.8 + 2.65 * i + 0.65 * outUnit(i, row, 852);
          const z = (x < 35.7 ? -8.45 : -10.35) - row * 2.45 - 0.75 * outUnit(i, row, 853);
          if (!obstructsCourt(x, z)) {
            standTree(x, z, 2.15 + 0.75 * outUnit(i, row, 856), 1.16 + 0.30 * outUnit(i, row, 859), i + row * 11);
          }
        }
      }
      standTree(34.04, -2.62, 2.08, 0.84, 201);
      standTree(35.46, -2.88, 2.38, 0.88, 202);
    }
  };

  for (const [x, z] of [[50.3, 30.6], [52.2, 30.25]]) {
    shrubsBySector[0].push({ x, z, h: 0.87, seed: outHash(x * 10, 7, 411) });
  }

  emitSoil();
  emitSkyDomeToSoil();

  const sectorRecords = [];
  for (let s = 0; s < sectorDefs.length; s++) {
    const def = sectorDefs[s];
    const vboStartVert = Math.floor(cutFullMb.data.length / 11);
    const plinthStartVert = Math.floor(cutPlinthMb.data.length / 11);

    const tufts = tuftsBySector[s].filter((t) => roadClearance(t.x, t.z) > 0.4);
    const shrubs = shrubsBySector[s].filter((sh) => roadClearance(sh.x, sh.z) > sh.h);
    for (const t of tufts) emitGrassTuft(t);
    for (const sh of shrubs) {
      const start = cutFullMb.data.length;
      emitUnderbrushShrub(sh);
      if (roadClearance(sh.x, sh.z) < 0.86 * sh.h) bushesOnSidewalksCount++;
      for (let k = start; k < cutFullMb.data.length; k += 11) {
        if (roadClearance(cutFullMb.data[k], cutFullMb.data[k + 2]) < 0) {
          bushesOnAsphaltCount++;
          break;
        }
      }
    }
    const trees = treesBySector[s].filter((tr) => !obstructsCourt(tr.x, tr.z) && !nearDiagNwRoad(tr.x, tr.z, 4.5));
    for (const tr of trees) emitTallPineOrSpruce(tr);

    const vboVertCount = Math.floor(cutFullMb.data.length / 11) - vboStartVert;
    const plinthVertCount = Math.floor(cutPlinthMb.data.length / 11) - plinthStartVert;
    if (vboVertCount > 0) {
      sectorRecords.push({
        cx: def.cx,
        cz: def.cz,
        w: def.w,
        d: def.d,
        h: 31,
        vboStartVert,
        vboVertCount,
        plinthStartVert,
        plinthVertCount,
        maxCutY: 0.10,
        treeCount: trees.length,
        tuftCount: tufts.length,
        shrubCount: shrubs.length
      });
    }
  }

  // Emit spatial regional sectors so SquadCam frustum-culls out-of-cone districts at 60 FPS!
  for (let reg = 0; reg < REGION_NAMES.length; reg++) {
    const regStart = Math.floor(cutFullMb.data.length / 11);
    const regPlinthStart = Math.floor(cutPlinthMb.data.length / 11);
    emitDistrictRegion(reg);
    const regCount = Math.floor(cutFullMb.data.length / 11) - regStart;
    const regPlinthCount = Math.floor(cutPlinthMb.data.length / 11) - regPlinthStart;
    if (regCount > 0) {
      sectorRecords.push({
        name: REGION_NAMES[reg],
        cx: 0,
        cz: 0,
        w: 40,
        d: 40,
        h: 18,
        vboStartVert: regStart,
        vboVertCount: regCount,
        plinthStartVert: regPlinthStart,
        plinthVertCount: regPlinthCount,
        maxCutY: 0.10,
        treeCount: 0,
        tuftCount: 0,
        shrubCount: 0
      });
    }
  }

  // Parked wrecks inside the eastern 5-bay parking pocket
  const courtStart = cutFullMb.vertexCount;
  for (const [x, yaw] of [[46.74, 1.47], [52.62, -1.63]]) {
    emitBurntSovietWreck3D(cutFullMb, x, 0.132, 3.73, yaw, 'parked_wreck', 1.22, 4541 + Math.floor(x));
  }
  sectorRecords.push({
    name: 'east_court',
    cx: 50.6,
    cz: 4.5,
    w: 12,
    d: 8,
    h: 2.5,
    vboStartVert: courtStart,
    vboVertCount: cutFullMb.vertexCount - courtStart,
    plinthStartVert: cutPlinthMb.vertexCount,
    plinthVertCount: 0,
    maxCutY: 0,
    treeCount: 0,
    tuftCount: 0,
    shrubCount: 0,
    totalOutskirtsTreesCount,
    floatingTreesCount,
    cityBlocks: allOuterFiveStoryLots.length,
    detailedOuterFiveStoryCount,
    southForestEdgeInfillTrees,
    maxSouthForestCrownZ: +maxSouthForestCrownZ.toFixed(3),
    roadAudit: {
      treesOnOutskirtsRoadsCount,
      minTreeClearance,
      bushesOnAsphaltCount,
      bushesOnSidewalksCount,
      ringSectors
    }
  });
  return sectorRecords;
}

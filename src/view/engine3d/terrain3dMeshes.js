// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Stage 2: Continuous Smooth Heightmap Terrain,
// Alpha-Cutout Crossed Branch-Card Trees & Textured Soviet Frontline Cities
// ZERO Minecraft stepped tile cliffs, ZERO green cone trees, ZERO pool-blue!
// ═══════════════════════════════════════════════════════════════════════════

import { TILE_WORLD_SIZE, ELEV_WORLD_STEP } from './math3d.js';
import { MeshBuilder3D, makeRng3D, shadeCol } from './meshBuilder.js';

function getBiomePalette(weather = 'clear') {
  if (weather === 'winter_frost') {
    return {
      grass: [0.56, 0.59, 0.63],
      dirt: [0.27, 0.25, 0.23],
      mudBank: [0.22, 0.21, 0.20],
      road: [0.19, 0.20, 0.22],
      water: [0.09, 0.13, 0.15],
      foliageTint: [1.26, 1.30, 1.36],
      snowCap: true
    };
  }
  if (weather === 'mud_thaw') {
    return {
      grass: [0.19, 0.20, 0.13],
      dirt: [0.17, 0.14, 0.10],
      mudBank: [0.14, 0.12, 0.09],
      road: [0.16, 0.17, 0.19],
      water: [0.06, 0.09, 0.08],
      foliageTint: [1.05, 1.02, 0.96],
      snowCap: false
    };
  }
  if (weather === 'fog_wind') {
    return {
      grass: [0.20, 0.22, 0.16],
      dirt: [0.20, 0.17, 0.13],
      mudBank: [0.16, 0.14, 0.11],
      road: [0.18, 0.19, 0.21],
      water: [0.07, 0.10, 0.09],
      foliageTint: [1.08, 1.10, 1.04],
      snowCap: false
    };
  }
  // Stage 5.17 Calm Overcast Frontline Palette: medium-dark slate asphalt, muted silver-ash soil/grass & leaden river
  return {
    grass: [0.25, 0.27, 0.24],
    dirt: [0.24, 0.22, 0.19],
    mudBank: [0.20, 0.19, 0.17],
    road: [0.192, 0.204, 0.224],
    water: [0.085, 0.112, 0.118],
    foliageTint: [1.08, 1.08, 1.02],
    snowCap: false
  };
}

// ── Crossed Alpha-Cutout Card Helper (writes (u, v) into aMat for FOLIAGE_FRAG!) ──

function addFoliageCard(foliage, cx, baseY, cz, width, height, yaw, tilt, u0, v0, u1, v1, tint) {
  const hw = width * 0.5;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const dx = c * hw;
  const dz = -s * hw;
  const tx = s * height * tilt;
  const tz = c * height * tilt;

  // Slightly upward-biased normal so crossed cards catch overcast sky softly from every angle
  const nx = s * 0.65;
  const ny = 0.76;
  const nz = c * 0.65;

  const bl = [cx - dx, baseY, cz - dz];
  const br = [cx + dx, baseY, cz + dz];
  const tr = [cx + dx + tx, baseY + height, cz + dz + tz];
  const tl = [cx - dx + tx, baseY + height, cz - dz + tz];

  // Triangle 1: bl -> br -> tr
  foliage.pushVertex(bl[0], bl[1], bl[2], nx, ny, nz, tint, u0, v1);
  foliage.pushVertex(br[0], br[1], br[2], nx, ny, nz, tint, u1, v1);
  foliage.pushVertex(tr[0], tr[1], tr[2], nx, ny, nz, tint, u1, v0);
  // Triangle 2: bl -> tr -> tl
  foliage.pushVertex(bl[0], bl[1], bl[2], nx, ny, nz, tint, u0, v1);
  foliage.pushVertex(tr[0], tr[1], tr[2], nx, ny, nz, tint, u1, v0);
  foliage.pushVertex(tl[0], tl[1], tl[2], nx, ny, nz, tint, u0, v0);
}

// ── Abandoned Burnt Civilian Car & Military APC Wrecks (Roadsides & Bridges) ──

function addBurntCar3D(mb, cx, baseY, cz, yaw = 0.25) {
  // Honest civilian sedan proportions relative to ~0.76u (1.78m) soldiers: length ~1.04u (~2.4m visual compact), roof ~0.55u (~1.3m)
  const rust = [0.22, 0.15, 0.12];
  const soot = [0.10, 0.095, 0.095];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx, ly, lz) => [cx + lx * c + lz * s, baseY + ly, cz - lx * s + lz * c];

  mb.addBeveledBox(cx, baseY + 0.24, cz, 1.02, 0.25, 0.46, rust, 0.03, { rotY: yaw, spec: 0.18, heat: 0.35 });
  const [cabX, cabY, cabZ] = pt(-0.06, 0.44, 0);
  mb.addBox(cabX, cabY, cabZ, 0.52, 0.22, 0.40, soot, { rotY: yaw, taperTopX: 0.80, taperTopZ: 0.84, spec: 0.16 });
  const [wX, wY, wZ] = pt(-0.06, 0.44, 0);
  mb.addBox(wX, wY, wZ, 0.53, 0.14, 0.41, [0.03, 0.035, 0.04], { rotY: yaw, spec: 0.05 });
  for (const [wx, wz] of [[0.32, 0.23], [0.32, -0.23], [-0.32, 0.23], [-0.32, -0.23]]) {
    const [px, py, pz] = pt(wx, 0.11, wz);
    mb.addCylinder(px, py, pz, 0.105, 0.105, 0.08, 'z', 12, [0.07, 0.07, 0.08], { rotY: yaw, spec: 0.08 });
  }
}

function addBurntMilitaryWreck3D(mb, cx, baseY, cz, yaw = 0.4, fireAnchors = null) {
  // Honest APC wreck proportions relative to ~0.76u soldiers (hull top ~0.52u, slumped turret ~0.70u)
  const rustHull = [0.23, 0.14, 0.10];
  const charred = [0.085, 0.08, 0.08];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx, ly, lz) => [cx + lx * c + lz * s, baseY + ly, cz - lx * s + lz * c];

  // Charred armored hull slightly canted on blown wheel hubs
  mb.addBeveledBox(cx, baseY + 0.26, cz, 1.18, 0.30, 0.56, rustHull, 0.04, { rotY: yaw, rotZ: 0.07, spec: 0.18, heat: 0.42 });
  // Blown-open scorched engine deck & crew hatch void
  const [hX, hY, hZ] = pt(-0.08, 0.42, 0);
  mb.addBox(hX, hY, hZ, 0.36, 0.05, 0.30, [0.03, 0.03, 0.035], { rotY: yaw, spec: 0.05 });
  // Askew blown-off turret slumped beside hull
  const [tX, tY, tZ] = pt(0.22, 0.46, 0.06);
  mb.addCylinder(tX, tY, tZ, 0.16, 0.20, 0.16, 'y', 8, charred, { rotZ: -0.24, spec: 0.16 });
  const [bX, bY, bZ] = pt(0.44, 0.49, 0.10);
  mb.addCylinder(bX, bY, bZ, 0.024, 0.028, 0.48, 'x', 6, charred, { rotY: yaw + 0.18, rotZ: -0.18, spec: 0.16 });
  // 3x2 burnt wheel rims
  for (const wx of [-0.38, 0.0, 0.38]) {
    for (const wz of [-0.28, 0.28]) {
      const [px, py, pz] = pt(wx, 0.125, wz);
      mb.addCylinder(px, py, pz, 0.12, 0.12, 0.085, 'z', 12, [0.07, 0.065, 0.065], { rotY: yaw, spec: 0.08 });
    }
  }
  if (fireAnchors) {
    fireAnchors.push({ x: cx, y: baseY + 0.54, z: cz, intensity: 0.55, smoke: true });
  }
}

// ── Concrete FBS Checkpoint Block (ФБС-24 with Steel Rebar Lifting Loops) ──

function addFbsBlock3D(mb, cx, baseY, cz, yaw = 0) {
  const conc = [0.40, 0.41, 0.40];
  const iron = [0.22, 0.18, 0.16];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx, ly, lz) => [cx + lx * c + lz * s, baseY + ly, cz - lx * s + lz * c];

  mb.addBeveledBox(cx, baseY + 0.12, cz, 0.50, 0.22, 0.20, conc, 0.018, { rotY: yaw, spec: 0.16 });
  // Twin steel rebar lifting hooks on top
  for (const lx of [-0.15, 0.15]) {
    const [hx, hy, hz] = pt(lx, 0.25, 0);
    mb.addBox(hx, hy, hz, 0.05, 0.04, 0.02, iron, { rotY: yaw, spec: 0.20 });
  }
}

// ── W-Beam Metal Highway Guardrail Conforming to Terrain ──────────────────

function addRoadGuardrail3D(mb, x0, z0, x1, z1, getY) {
  const steel = [0.36, 0.38, 0.40];
  const postCol = [0.24, 0.25, 0.27];
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return;
  const yaw = Math.atan2(-dz, dx);
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  const my = (getY(x0, z0) + getY(x1, z1)) * 0.5;
  const slope = Math.atan2(getY(x1, z1) - getY(x0, z0), len);

  // Horizontal galvanized W-beam rail
  mb.addBox(mx, my + 0.21, mz, len, 0.085, 0.036, steel, { rotY: yaw, rotZ: slope, spec: 0.34 });
  // 3 vertical steel posts grounded into shoulder
  for (const t of [0.12, 0.5, 0.88]) {
    const px = x0 + dx * t;
    const pz = z0 + dz * t;
    const py = getY(px, pz);
    mb.addBox(px, py + 0.12, pz, 0.034, 0.26, 0.034, postCol, { rotY: yaw, spec: 0.22 });
  }
}

// ── Frontline Road Sign (Warning Triangle / Priority Diamond / Blue Route) ─

function addRoadSign3D(mb, x, baseY, z, yaw = 0, kind = 0, tilt = 0.06) {
  const pole = [0.34, 0.36, 0.38];
  mb.addCylinder(x, baseY + 0.54, z, 0.016, 0.020, 1.08, 'y', 5, pole, { rotZ: tilt, spec: 0.26 });
  const topX = x - Math.sin(tilt) * 0.98;
  const topY = baseY + 0.98;
  if (kind === 0) {
    // Red-bordered warning triangle (frontline hazard / crossing)
    mb.addBox(topX, topY, z, 0.22, 0.20, 0.02, [0.76, 0.20, 0.16], { rotY: yaw, rotZ: tilt, taperTopX: 0.10, spec: 0.24 });
    mb.addBox(topX, topY - 0.01, z + 0.008 * Math.cos(yaw), 0.14, 0.13, 0.018, [0.82, 0.82, 0.78], { rotY: yaw, rotZ: tilt, taperTopX: 0.12, spec: 0.22 });
  } else if (kind === 1) {
    // Yellow priority road diamond
    mb.addBox(topX, topY, z, 0.17, 0.17, 0.02, [0.80, 0.64, 0.18], { rotY: yaw, rotZ: Math.PI * 0.25 + tilt, spec: 0.24 });
  } else {
    // Blue rectangular highway route/crossing plate
    mb.addBox(topX, topY, z, 0.24, 0.16, 0.022, [0.16, 0.34, 0.56], { rotY: yaw, rotZ: tilt, spec: 0.24 });
    mb.addBox(topX, topY, z + 0.012, 0.18, 0.04, 0.012, [0.80, 0.82, 0.84], { rotY: yaw, rotZ: tilt, spec: 0.22 });
  }
}

// ── Baked Paired Armored Track Ruts & Heavy Tire Grooves (Zero Z-Fighting) ─
function addArmorTrackPair3D(mb, x0, z0, x1, z1, sampleY, offY, gauge = 0.34, width = 0.088, isTracked = true, onAsphalt = false) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.08) return;
  const ux = dx / len;
  const uz = dz / len;
  const px = -uz;
  const pz = ux;
  const col = onAsphalt ? [0.088, 0.092, 0.098] : [0.085, 0.075, 0.064];
  const cleatCol = onAsphalt ? [0.064, 0.068, 0.074] : [0.060, 0.052, 0.044];
  const specVal = onAsphalt ? 0.22 : 0.14;
  const hw = width * 0.5;

  for (const side of [-1, 1]) {
    const ox = px * (gauge * side);
    const oz = pz * (gauge * side);
    const sx0 = x0 + ox, sz0 = z0 + oz;
    const sx1 = x1 + ox, sz1 = z1 + oz;
    const y0 = sampleY(sx0, sz0) + offY;
    const y1 = sampleY(sx1, sz1) + offY;
    mb.addQuad(
      [sx0 - px * hw, y0, sz0 - pz * hw],
      [sx1 - px * hw, y1, sz1 - pz * hw],
      [sx1 + px * hw, y1, sz1 + pz * hw],
      [sx0 + px * hw, y0, sz0 + pz * hw],
      col,
      specVal,
      0.04
    );
    // Subtle cross-cleat grouser marks for heavy tracked armor (tanks / IFVs)
    if (isTracked) {
      const steps = Math.max(2, Math.min(7, Math.floor(len / 0.24)));
      const cw = hw * 0.92;
      const cl = 0.022;
      for (let si = 1; si < steps; si++) {
        const u = si / steps;
        const cx = sx0 + dx * u;
        const cz = sz0 + dz * u;
        const cy = sampleY(cx, cz) + offY + 0.002;
        mb.addQuad(
          [cx - px * cw - ux * cl, cy, cz - pz * cw - uz * cl],
          [cx - px * cw + ux * cl, cy, cz - pz * cw + uz * cl],
          [cx + px * cw + ux * cl, cy, cz + pz * cw + uz * cl],
          [cx + px * cw - ux * cl, cy, cz + pz * cw - uz * cl],
          cleatCol,
          0.12,
          0.03
        );
      }
    }
  }
}

// ── Asphalt Mortar Shell Scar & Spalled Gravel Pit on Roadways ────────────

function addAsphaltShellScar3D(mb, cx, baseY, cz, rng) {
  // Charred blast ring + crushed grey gravel core + scattered asphalt chunks
  mb.addCylinder(cx, baseY + 0.032, cz, 0.30, 0.34, 0.014, 'y', 10, [0.06, 0.058, 0.056], { spec: 0.08 });
  mb.addCylinder(cx, baseY + 0.036, cz, 0.16, 0.20, 0.016, 'y', 8, [0.19, 0.18, 0.16], { spec: 0.10 });
  for (let i = 0; i < 4; i++) {
    const a = rng() * Math.PI * 2;
    const r = 0.22 + rng() * 0.16;
    mb.addBox(cx + Math.cos(a) * r, baseY + 0.042, cz + Math.sin(a) * r, 0.07, 0.026, 0.06, [0.15, 0.16, 0.17], { rotY: rng() * 3.1, spec: 0.24 });
  }
}

// ── Fresh Deep Artillery Shell Crater on Contested Urban Corridors ─────────

function addDeepAsphaltCrater3D(mb, cx, baseY, cz, rng) {
  // Scorched outer blast apron + crushed concrete/gravel sub-base + rainwater-filled crater pit + upturned asphalt slabs
  mb.addCylinder(cx, baseY + 0.026, cz, 0.50, 0.56, 0.014, 'y', 10, [0.055, 0.052, 0.052], { spec: 0.08 });
  mb.addCylinder(cx, baseY + 0.032, cz, 0.34, 0.40, 0.018, 'y', 9, [0.22, 0.21, 0.19], { spec: 0.10 });
  mb.addCylinder(cx, baseY + 0.038, cz, 0.20, 0.23, 0.014, 'y', 8, [0.08, 0.10, 0.13], { spec: 0.90, heat: 0.06 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + (rng() - 0.5) * 0.35;
    const r = 0.34 + rng() * 0.18;
    const slabW = 0.14 + rng() * 0.09;
    const slabH = 0.045 + rng() * 0.032;
    const col = i % 2 === 0 ? [0.13, 0.14, 0.15] : [0.26, 0.25, 0.23];
    mb.addBox(cx + Math.cos(a) * r, baseY + 0.050, cz + Math.sin(a) * r, slabW, slabH, 0.10, col, {
      rotY: a + 0.4, rotZ: 0.22 + rng() * 0.20, spec: 0.18
    });
  }
}

// ── Recessed Steel Soviet Tramway Rails Embedded in Urban Asphalt ──────────

function addTramwayRails3D(mb, cx, cz, hs, alongX, sampleGroundY, baseOffY) {
  const troughCol = [0.12, 0.125, 0.132];
  const railSteel = [0.36, 0.38, 0.41];
  const tieCol = [0.18, 0.175, 0.17];
  const gauge = 0.24;
  if (alongX) {
    // Embedded dark cobblestone/concrete track bed + twin gleaming weathered steel rails
    addConformingRoadQuad(mb, cx - hs, cz, cx + hs, cz, 0.32, sampleGroundY, baseOffY + 0.034, troughCol, 0.18);
    addConformingRoadQuad(mb, cx - hs * 0.99, cz - gauge, cx + hs * 0.99, cz - gauge, 0.022, sampleGroundY, baseOffY + 0.045, railSteel, 0.72);
    addConformingRoadQuad(mb, cx - hs * 0.99, cz + gauge, cx + hs * 0.99, cz + gauge, 0.022, sampleGroundY, baseOffY + 0.045, railSteel, 0.72);
    for (const tx of [-0.62, 0.0, 0.62]) {
      mb.addBox(cx + tx, sampleGroundY(cx + tx, cz) + baseOffY + 0.038, cz, 0.07, 0.012, 0.56, tieCol, { spec: 0.12 });
    }
  } else {
    addConformingRoadQuad(mb, cx, cz - hs, cx, cz + hs, 0.32, sampleGroundY, baseOffY + 0.034, troughCol, 0.18);
    addConformingRoadQuad(mb, cx - gauge, cz - hs * 0.99, cx - gauge, cz + hs * 0.99, 0.022, sampleGroundY, baseOffY + 0.045, railSteel, 0.72);
    addConformingRoadQuad(mb, cx + gauge, cz - hs * 0.99, cx + gauge, cz + hs * 0.99, 0.022, sampleGroundY, baseOffY + 0.045, railSteel, 0.72);
    for (const tz of [-0.62, 0.0, 0.62]) {
      mb.addBox(cx, sampleGroundY(cx, cz + tz) + baseOffY + 0.038, cz + tz, 0.56, 0.012, 0.07, tieCol, { spec: 0.12 });
    }
  }
}

// ── Memorable Non-Blocking Curbside Checkpoint, Barricade & Quarter Landmarks ─

function addCheckpointLandmark3D(mb, cx, cz, alongX, style, sampleGroundY, rng, vehicleObstacles = null, gx = -1, gy = -1) {
  if (style === 0) {
    // Style 0: Military Roadblock — FBS concrete blocks + fractured concrete barrier + angled broken red-white boom-gate post (0 street sandbags!)
    const fx1 = cx - 0.78, fz1 = cz - 0.72;
    const fx2 = cx + 0.78, fz2 = cz + 0.74;
    addFbsBlock3D(mb, fx1, sampleGroundY(fx1, fz1), fz1, 0.28);
    addFbsBlock3D(mb, fx2, sampleGroundY(fx2, fz2), fz2, -0.35);
    addFbsBlock3D(mb, cx - 0.76, sampleGroundY(cx - 0.76, cz + 0.76), cz + 0.76, 0.74);
    mb.addConcertinaWire3D(cx - 0.88, cz - 0.90, cx - 0.46, cz - 0.86, sampleGroundY, 4);
    mb.addSpentAmmoPos3D(cx - 0.80, cz + 0.68, sampleGroundY, 0.42, Math.floor(cx * 31 + cz * 17));
    mb.addOldMortarPit3D(cx + 0.34, cz - 0.38, sampleGroundY, Math.floor(cx * 29 + cz * 41) ^ 0x51, true);
    // Upright boom-gate steel stanchion on right curb with broken barrier bar grounded diagonally onto curb (0 floating bar!)
    const gx0 = cx + 0.80, gz0 = cz - 0.78;
    const gy0 = sampleGroundY(gx0, gz0);
    mb.addBox(gx0, gy0 + 0.24, gz0, 0.10, 0.48, 0.10, [0.24, 0.26, 0.28], { spec: 0.24 });
    mb.addCylinder(gx0 - 0.22, gy0 + 0.18, gz0, 0.020, 0.022, 0.76, 'x', 6, [0.76, 0.20, 0.16], { rotZ: -0.26, rotY: alongX ? 0 : Math.PI * 0.5, spec: 0.24 });
    addRoadSign3D(mb, cx + 0.84, sampleGroundY(cx + 0.84, cz - 0.42), cz - 0.42, alongX ? Math.PI * 0.5 : 0, 0, 0.08);
  } else if (style === 1) {
    // Style 1: Wrecked Evacuation Curb — burnt sedan tucked flush & parallel on outer shoulder (zero lane clipping!)
    const wx = cx + (alongX ? 0.12 : 0.88);
    const wz = cz + (alongX ? 0.88 : 0.12);
    const carYaw = alongX ? 0.06 : Math.PI * 0.5 + 0.06;
    addBurntCar3D(mb, wx, sampleGroundY(wx, wz), wz, carYaw);
    if (Array.isArray(vehicleObstacles)) {
      vehicleObstacles.push({ gx, gy, wx, wz, radius: 0.58, halfL: 0.54, halfW: 0.26, yaw: carYaw });
    }
    const bx = cx - 0.80, bz = cz - 0.76;
    const by = sampleGroundY(bx, bz);
    mb.addBox(bx, by + 0.11, bz, 0.28, 0.22, 0.22, [0.28, 0.22, 0.15], { rotY: 0.38, spec: 0.10 });
    mb.addBox(bx + 0.20, by + 0.08, bz + 0.16, 0.22, 0.16, 0.18, [0.24, 0.27, 0.20], { rotY: -0.52, spec: 0.10 });
    addRoadSign3D(mb, cx - 0.82, sampleGroundY(cx - 0.82, cz + 0.76), cz + 0.76, alongX ? Math.PI * 0.5 : 0, 1, -0.14);
    mb.addOldMortarPit3D(cx - 0.26, cz + 0.36, sampleGroundY, Math.floor(cx * 37 + cz * 19) ^ 0x67, true);
  } else if (style === 2) {
    // Style 2: Anti-Armor Hedgehog Choke — twin welded hedgehogs + dragon's teeth + concertina wire + FBS block
    addCzechHedgehog(mb, cx + 0.76, sampleGroundY(cx + 0.76, cz - 0.56), cz - 0.56);
    addCzechHedgehog(mb, cx - 0.76, sampleGroundY(cx - 0.76, cz + 0.56), cz + 0.56);
    mb.addDragonToothRow3D(cx + 0.74, cz + 0.34, cx + 0.86, cz + 0.84, sampleGroundY, 3);
    mb.addConcertinaWire3D(cx - 0.88, cz - 0.76, cx - 0.50, cz - 0.84, sampleGroundY, 4);
    const sx = cx + 0.78, sz = cz + 0.68;
    addFbsBlock3D(mb, sx, sampleGroundY(sx, sz), sz, -0.45);
    mb.addBox(cx - 0.76, sampleGroundY(cx - 0.76, cz - 0.62) + 0.18, cz - 0.62, 0.54, 0.34, 0.14, [0.33, 0.33, 0.31], { rotY: 0.42, spec: 0.14 });
    addRoadSign3D(mb, cx + 0.84, sampleGroundY(cx + 0.84, cz - 0.84), cz - 0.84, alongX ? Math.PI * 0.5 : 0, 2, 0.06);
    mb.addSpentAmmoPos3D(cx + 0.80, cz + 0.72, sampleGroundY, -0.55, Math.floor(cx * 19 + cz * 23));
    mb.addOldMortarPit3D(cx - 0.32, cz - 0.26, sampleGroundY, Math.floor(cx * 43 + cz * 29) ^ 0x83, true);
  } else {
    // Style 3: Grounded Roadside Concrete FBS Curb Checkpoint (0 street sandbags, 0 floating canopy roof over intersections!)
    const px = alongX ? cx : cx + 0.80;
    const pz = alongX ? cz + 0.80 : cz;
    const py = sampleGroundY(px, pz);
    addFbsBlock3D(mb, px, py, pz, alongX ? 0.04 : Math.PI * 0.5 + 0.04);
    const px2 = alongX ? px - 0.36 : px - 0.06;
    const pz2 = alongX ? pz - 0.06 : pz - 0.36;
    mb.addBeveledBox(px2, sampleGroundY(px2, pz2) + 0.08, pz2, 0.34, 0.16, 0.18, [0.34, 0.35, 0.34], 0.014, {
      rotY: alongX ? 0.12 : Math.PI * 0.5 + 0.12,
      spec: 0.14
    });
    addRoadSign3D(mb, alongX ? px + 0.52 : px, sampleGroundY(alongX ? px + 0.52 : px, alongX ? pz : pz + 0.52), alongX ? pz : pz + 0.52, alongX ? Math.PI * 0.5 : 0, 1, 0.06);
    addFbsBlock3D(mb, cx - 0.78, sampleGroundY(cx - 0.78, cz - 0.74), cz - 0.74, 0.22 + (rng() - 0.5) * 0.2);
  }
}

// ── Concrete Utility Powerline Pole + 3-Segment Sagging Catenary Wires ────

function addPowerlinePole3D(mb, px, py, pz, alongX, connectPrev, getY, lampOpts = null) {
  const conc = [0.30, 0.30, 0.31];
  const steel = [0.22, 0.23, 0.25];
  const wireCol = [0.07, 0.08, 0.09];
  const rotY = alongX ? 0 : Math.PI * 0.5;
  const poleH = 2.74;

  mb.addCylinder(px, py + poleH * 0.5, pz, 0.032, 0.054, poleH, 'y', 6, conc, { spec: 0.12 });
  // Crossarm + ceramic insulator pins at honest Soviet utility height above doorways
  mb.addBox(px, py + 2.54, pz, alongX ? 0.055 : 0.54, 0.055, alongX ? 0.54 : 0.055, steel, { spec: 0.18 });
  for (const off of [-0.22, 0.0, 0.22]) {
    const ix = alongX ? px : px + off;
    const iz = alongX ? pz + off : pz;
    mb.addCylinder(ix, py + 2.60, iz, 0.017, 0.021, 0.065, 'y', 5, [0.46, 0.48, 0.50], { spec: 0.34 });
  }

  // Dark Zone urban gooseneck streetlamp arm + glowing sodium / emergency fixture (0 extra shaders!)
  if (lampOpts && lampOpts.enabled) {
    const armDx = alongX ? 0.0 : 0.42;
    const armDz = alongX ? 0.42 : 0.0;
    const armY = py + 2.66;
    const lx = px + armDx;
    const lz = pz + armDz;
    mb.addCylinder(px + armDx * 0.5, armY, pz + armDz * 0.5, 0.016, 0.018, 0.42, alongX ? 'z' : 'x', 5, steel, {
      rotZ: alongX ? 0 : 0.22, rotX: alongX ? -0.22 : 0, spec: 0.26
    });
    // Angled cobra-head luminaire hood
    mb.addBeveledBox(lx, armY + 0.04, lz, alongX ? 0.12 : 0.22, 0.055, alongX ? 0.22 : 0.12, [0.16, 0.17, 0.19], 0.012, { spec: 0.28 });
    // Stage 3: Bake physical lens as matte dark glass (heat=0.06 -> ZERO distant baked "star" dots piercing corridor mist!);
    // dynamic distance-culled bulb halo & downward amber cone are rendered in renderer3d for non-broken lamps only!
    mb.addSmoothEllipsoid(lx, armY - 0.01, lz, 0.068, 0.042, 0.068, [0.24, 0.23, 0.22], { rings: 4, segs: 6, spec: 0.32, heat: 0.06 });
    if (lampOpts.lit && Array.isArray(lampOpts.streetLamps)) {
      lampOpts.streetLamps.push({
        id: lampOpts.streetLamps.length,
        gx: Number.isFinite(lampOpts.gx) ? lampOpts.gx : Math.floor(px / TILE_WORLD_SIZE),
        gy: Number.isFinite(lampOpts.gy) ? lampOpts.gy : Math.floor(pz / TILE_WORLD_SIZE),
        x: lx,
        y: armY - 0.06,
        bulbY: armY - 0.015,
        z: lz,
        poleX: px,
        poleZ: pz,
        kind: 'sodium',
        flicker: Boolean(lampOpts.flicker),
        designatedFlicker: false,
        broken: false
      });
    }
  }

  // Stage 5 Node 1B: Pole-to-pole sagging catenary wires are now built in a dedicated static VBO (`prop:streetWires`)
  // strictly between verified standing pole insulators (0 dangling/floating endpoints, 0 GC in render()!).
  return rotY;
}

// ── Fallen Broken Concrete Powerline Pole with Tangled Sagging Wires ─────

function addFallenPowerPole3D(mb, px, py, pz, yaw, rng) {
  const conc = [0.30, 0.29, 0.28];
  const steel = [0.22, 0.22, 0.24];
  const wireCol = [0.07, 0.08, 0.09];
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);

  // Shattered base stump still sticking up with jagged bent rebar
  mb.addCylinder(px, py + 0.16, pz, 0.036, 0.044, 0.34, 'y', 6, conc, { rotZ: 0.12, spec: 0.15 });
  for (let r = 0; r < 3; r++) {
    mb.addCylinder(px + (r - 1) * 0.02, py + 0.36, pz + (r % 2 ? 0.02 : -0.02), 0.008, 0.008, 0.18, 'y', 4, [0.30, 0.19, 0.13], {
      rotZ: (rng() - 0.5) * 0.7, rotX: (rng() - 0.5) * 0.6, spec: 0.16
    });
  }
  // Toppled upper shaft resting diagonally toward roadside curb
  const shaftLen = 1.24;
  const mx = px + c * 0.58;
  const mz = pz - s * 0.58;
  mb.addCylinder(mx, py + 0.21, mz, 0.025, 0.038, shaftLen, 'x', 6, conc, { rotY: yaw, rotZ: -0.22, spec: 0.15 });
  // Bent steel crossarm at tip + ceramic insulators
  const tx = px + c * 1.12;
  const tz = pz - s * 1.12;
  mb.addBox(tx, py + 0.12, tz, 0.05, 0.05, 0.44, steel, { rotY: yaw + 0.18, rotX: 0.35, spec: 0.18 });
  // Two trailing slack black cables sagging across the curb & asphalt edge
  for (const side of [-0.16, 0.16]) {
    const wx0 = tx - s * side;
    const wz0 = tz - c * side;
    const wx1 = wx0 + c * 0.42 + (rng() - 0.5) * 0.20;
    const wz1 = wz0 - s * 0.42 + (rng() - 0.5) * 0.20;
    const len = Math.hypot(wx1 - wx0, wz1 - wz0);
    const wyaw = Math.atan2(-(wz1 - wz0), wx1 - wx0);
    mb.addCylinder((wx0 + wx1) * 0.5, py + 0.055, (wz0 + wz1) * 0.5, 0.007, 0.007, len, 'x', 4, wireCol, { rotY: wyaw, rotZ: -0.14, spec: 0.14 });
  }
}

// ── Shoreline Reeds, Cattails, Driftwood Logs & River Stones ──────────────

function addShoreDriftwood3D(mb, x, baseY, z, yaw, rng) {
  const wetWood = [0.16, 0.13, 0.095];
  const stone = [0.26, 0.27, 0.25];
  const len = 0.62 + rng() * 0.36;
  mb.addCylinder(x, baseY + 0.03, z, 0.028, 0.052, len, 'x', 6, wetWood, { rotY: yaw, rotZ: 0.07, spec: 0.09 });
  // Broken branch snag sticking out of muddy shore
  const c = Math.cos(yaw), s = Math.sin(yaw);
  mb.addCylinder(x + c * 0.12, baseY + 0.09, z - s * 0.12, 0.012, 0.024, 0.28, 'x', 5, wetWood, { rotY: yaw + 0.55, rotZ: 0.42, spec: 0.08 });
  // Pair of wet river cobbles tucked by log
  mb.addSmoothEllipsoid(x - c * 0.22, baseY + 0.03, z + s * 0.24, 0.11, 0.055, 0.09, stone, { rings: 5, segs: 6, spec: 0.14 });
  mb.addSmoothEllipsoid(x - c * 0.08, baseY + 0.02, z + s * 0.30, 0.07, 0.04, 0.065, shadeCol(stone, 0.85), { rings: 4, segs: 5, spec: 0.14 });
}

function addShoreReedsCards3D(foliage, solid, x0, z0, x1, z1, getY, count, tint, rng) {
  for (let i = 0; i < count; i++) {
    const u = (i + 0.18 + rng() * 0.64) / count;
    const rx = x0 + (x1 - x0) * u + (rng() - 0.5) * 0.24;
    const rz = z0 + (z1 - z0) * u + (rng() - 0.5) * 0.24;
    const ry = Math.max(-0.24, getY(rx, rz) - 0.04);
    const w = 0.54 + rng() * 0.28;
    const h = 0.46 + rng() * 0.28;
    const yaw = rng() * Math.PI;
    const col = shadeCol(tint, 0.84 + rng() * 0.28);
    // Two crossed reed/brushwood cards from Q3 (0.51..0.99, 0.51..0.99)
    addFoliageCard(foliage, rx, ry, rz, w, h, yaw, 0.06, 0.51, 0.51, 0.99, 0.99, col);
    addFoliageCard(foliage, rx, ry, rz, w * 0.9, h * 0.92, yaw + 1.15, -0.05, 0.51, 0.51, 0.99, 0.99, shadeCol(col, 0.92));
    // Sculpted dark-brown cattail heads poking out of the reed cluster
    if (solid && i % 2 === 0) {
      const ch = h * 0.72;
      solid.addCylinder(rx + 0.04, ry + ch * 0.5, rz - 0.03, 0.008, 0.010, ch, 'y', 4, [0.24, 0.26, 0.14], { rotZ: 0.08, spec: 0.07 });
      solid.addCylinder(rx + 0.07, ry + ch * 0.92, rz - 0.03, 0.020, 0.022, 0.11, 'y', 5, [0.22, 0.12, 0.07], { rotZ: 0.08, spec: 0.06 });
    }
  }
}

// ── Stage 5.17 Node 3: Architectural Multi-Story Buildings in Static VBO ──
// (Stepped contact plinths, relieved window niches with cold silver-specular glass,
//  inter-floor cornices & panel seams, 4-wall roof parapets + vents inside cutaway bounds,
//  and 4 restrained architectural tones across neighboring houses — 0 extra draw calls!)

const ARCH_BUILDING_TONES = Object.freeze([
  Object.freeze({ id: 0, name: 'cool_light_concrete', wall: [0.54, 0.56, 0.59], trim: [0.46, 0.48, 0.51], plinth: [0.31, 0.33, 0.36] }),
  Object.freeze({ id: 1, name: 'silvery_ash_panel',   wall: [0.47, 0.50, 0.54], trim: [0.40, 0.43, 0.47], plinth: [0.28, 0.30, 0.34] }),
  Object.freeze({ id: 2, name: 'faded_warm_plaster',  wall: [0.55, 0.52, 0.47], trim: [0.46, 0.44, 0.40], plinth: [0.32, 0.31, 0.29] }),
  Object.freeze({ id: 3, name: 'muted_smoky_brick',   wall: [0.45, 0.39, 0.38], trim: [0.48, 0.46, 0.44], plinth: [0.29, 0.28, 0.29] })
]);

function getArchBuildingTone(toneSeed = 0) {
  const idx = ((toneSeed | 0) % 4 + 4) % 4;
  return ARCH_BUILDING_TONES[idx];
}

function addBuildingVariant(mb, cx, baseY, cz, variant, weather, isDamaged, rng, fireAnchors, winGlowMb = null, quarterSeed = 0, warmWindowCtx = null, toneSeed = 0) {
  const snow = weather === 'winter_frost';
  const deepDarkRoom = [0.055, 0.065, 0.080];
  // Cold dark architectural window glass catching crisp silver specular highlights (spec = 0.74 -> isArchGlassMetal!)
  const coldGlass = [0.10, 0.135, 0.175];
  const archTone = getArchBuildingTone(toneSeed);
  const qStyle = ((quarterSeed || 0) % 4 + 4) % 4;
  const microVar = 0.97 + ((quarterSeed & 3) * 0.018);
  const wallBase = [
    Math.min(0.68, archTone.wall[0] * microVar),
    Math.min(0.68, archTone.wall[1] * microVar),
    Math.min(0.70, archTone.wall[2] * microVar)
  ];
  const trimCol = archTone.trim;
  const plinthCol = archTone.plinth;
  const plinthContactCol = shadeCol(plinthCol, 0.72);
  const enemyGlowAmber = [0.86, 0.20, 0.14];
  const enemyGlowRed = [0.72, 0.13, 0.10];
  const roofCol = snow ? [0.64, 0.67, 0.71] : [0.35, 0.37, 0.40];
  const roofDeckDark = snow ? [0.58, 0.61, 0.65] : [0.30, 0.32, 0.35];
  const frameCol = shadeCol(trimCol, 0.92);
  const lintelCol = shadeCol(wallBase, 1.05);
  const revealShadowCol = shadeCol(plinthCol, 0.68);
  const metalCopingCol = [0.42, 0.45, 0.49];
  const metalVentCol = [0.38, 0.41, 0.45];
  let spawnedFire = false;
  let recessedWindowCount = 0;
  let corniceCount = 0;

  // Helper: Stepped ground plinth/socle belt with dark sidewalk contact AO & upper water-table drip ledge
  // Protrusion kept <= +0.022m per side (+0.044m total width/depth) so it stays strictly inside ov:ambushHex (pad = 0.044m -> 0 z-fighting!)
  const emitArchitecturalPlinth = (px, pz, pw, pd, plinthH = 0.34) => {
    // Sunken anti-slope foundation root (-0.24..+0.05) + dark sidewalk contact AO band
    mb.addBox(px, baseY - 0.095, pz, pw + 0.036, 0.29, pd + 0.036, plinthContactCol, { spec: 0.11 });
    mb.addBox(px, baseY + 0.032, pz, pw + 0.042, 0.064, pd + 0.042, plinthContactCol, { spec: 0.11 });
    // Main granite/concrete socle belt (y = 0.064 .. plinthH)
    const bodyH = Math.max(0.16, plinthH - 0.064);
    mb.addBox(px, baseY + 0.064 + bodyH * 0.5, pz, pw + 0.038, bodyH, pd + 0.038, plinthCol, { spec: 0.13 });
    // Beveled water-table / drip cap + subtle under-cap baked AO line
    mb.addBox(px, baseY + plinthH - 0.010, pz, pw + 0.041, 0.016, pd + 0.041, plinthContactCol, { spec: 0.10 });
    mb.addBeveledBox(px, baseY + plinthH + 0.016, pz, pw + 0.044, 0.032, pd + 0.044, trimCol, 0.008, { topCol: lintelCol, spec: 0.15 });
  };

  // Helper: Inter-floor horizontal belt cornices / precast slab seams with baked under-cornice contact AO
  const emitInterFloorCornices = (px, yStart, pz, pw, winSpanH, pd, flCount, withVerticalSeams = false, colCount = 4) => {
    const stepY = winSpanH / Math.max(1, flCount);
    for (let fl = 1; fl < flCount; fl++) {
      const cy = yStart + stepY * fl + 0.02;
      // Baked under-cornice AO shadow strip
      mb.addBox(px, cy - 0.020, pz, pw + 0.020, 0.018, pd + 0.020, shadeCol(wallBase, 0.58), { spec: 0.10 });
      // Crisp horizontal concrete belt cornice
      mb.addBeveledBox(px, cy + 0.006, pz, pw + 0.034, 0.032, pd + 0.034, lintelCol, 0.007, { topCol: shadeCol(lintelCol, 1.04), spec: 0.14 });
      corniceCount++;
    }
    if (withVerticalSeams && colCount >= 2) {
      const stepX = (pw * 0.80) / colCount;
      const seamCol = shadeCol(wallBase, 0.72);
      const seamH = Math.max(0.4, winSpanH - 0.06);
      const seamY = yStart + winSpanH * 0.5;
      for (let c = 1; c < colCount; c++) {
        const sx = px - pw * 0.40 + stepX * c;
        for (const side of [1, -1]) {
          mb.addBox(sx, seamY, pz + side * (pd * 0.5 + 0.007), 0.016, seamH, 0.014, seamCol, { spec: 0.10 });
        }
      }
    }
  };

  // Helper: 4-wall projecting perimeter roof parapet with galvanized metal coping & inner roof deck AO
  const emitRoofPerimeterParapet = (px, deckTopY, pz, pw, pd, parapetH = 0.105, wallT = 0.064) => {
    const outW = pw + 0.044;
    const outD = pd + 0.044;
    const parCol = shadeCol(wallBase, 0.86);
    const parAoCol = shadeCol(plinthCol, 0.74);
    // Under-eave exterior frieze AO line
    mb.addBox(px, deckTopY - 0.022, pz, pw + 0.024, 0.020, pd + 0.024, parAoCol, { spec: 0.10 });
    const py = deckTopY + parapetH * 0.5;
    const capY = deckTopY + parapetH + 0.011;
    // North & South parapet walls + galvanized sheet-metal coping (spec = 0.58 catches silver sky specular!)
    for (const s of [-1, 1]) {
      const wz = pz + s * (outD * 0.5 - wallT * 0.5);
      mb.addBox(px, py, wz, outW, parapetH, wallT, parCol, { topCol: roofCol, spec: 0.14 });
      mb.addBox(px, capY, wz, outW + 0.010, 0.022, wallT + 0.014, metalCopingCol, { spec: 0.58 });
    }
    // West & East parapet walls + galvanized coping
    const sideSpanD = Math.max(0.12, outD - wallT * 2.0);
    for (const s of [-1, 1]) {
      const wx = px + s * (outW * 0.5 - wallT * 0.5);
      mb.addBox(wx, py, pz, wallT, parapetH, sideSpanD, parCol, { topCol: roofCol, spec: 0.14 });
      mb.addBox(wx, capY, pz, wallT + 0.014, 0.022, sideSpanD + 0.010, metalCopingCol, { spec: 0.58 });
    }
  };

  // Deep relieved window niche helper: recessed dark reveal pocket + cold silver-specular glass + beveled lintel/sill/jambs + casement bars
  // Strictly ZERO flat acid-yellow lit windows on empty static buildings!
  const addWindowRows = (x, yStart, z, w, h, d, floors, cols, fireSeed) => {
    const stepY = h / Math.max(1, floors);
    const stepX = (w * 0.80) / Math.max(1, cols);
    for (let fl = 0; fl < floors; fl++) {
      const wy = yStart + stepY * (fl + 0.52);
      for (let c = 0; c < cols; c++) {
        const ox = -w * 0.40 + stepX * (c + 0.5);
        const hash = fl * 7 + c * 13 + fireSeed;
        const isBroken = isDamaged ? (hash % 3 === 0) : (hash % 6 === 0);
        // Stage 3: 2–3 dim muted warm-amber upper-floor apartment windows (no bright neon, heat=0.36 below bloom threshold!)
        const wantDimWarmWin = Boolean(
          warmWindowCtx &&
          !isBroken &&
          fl >= 2 &&
          warmWindowCtx.list.length < warmWindowCtx.max &&
          !warmWindowCtx.usedOnThisBldg &&
          ((warmWindowCtx.gx * 5 + warmWindowCtx.gy * 11 + fl * 3 + c) % 7 === 0)
        );
        const wCol = wantDimWarmWin ? [0.46, 0.33, 0.18] : (isBroken ? deepDarkRoom : coldGlass);
        const heat = wantDimWarmWin ? 0.36 : 0.06;
        const winSpec = wantDimWarmWin ? 0.48 : (isBroken ? 0.06 : 0.74);
        const ww = stepX * 0.58;
        const wh = stepY * 0.50;
        const isEnemyGlowBay = Boolean(winGlowMb && fl <= 2 && ((fl * 3 + c + fireSeed) % 3 !== 2));
        if (wantDimWarmWin) {
          warmWindowCtx.usedOnThisBldg = true;
          warmWindowCtx.list.push({
            gx: warmWindowCtx.gx,
            gy: warmWindowCtx.gy,
            x: warmWindowCtx.worldCx + ox,
            y: warmWindowCtx.worldBaseY + wy,
            z: warmWindowCtx.worldCz + (d * 0.5 + 0.036),
            floor: fl
          });
        }

        for (const side of [1, -1]) {
          // Dark recessed reveal collar (>= 0.022m clear of base wall) + recessed cold specular glass pane
          const fzReveal = z + side * (d * 0.5 + 0.022);
          const fzGlass = z + side * (d * 0.5 + 0.033);
          mb.addBox(x + ox, wy, fzReveal, ww + 0.024, wh + 0.022, 0.016, revealShadowCol, { spec: 0.08 });
          mb.addBox(x + ox, wy, fzGlass, ww, wh, 0.014, wCol, { spec: winSpec, heat });
          recessedWindowCount++;
          if (isEnemyGlowBay) {
            const gCol = ((fl + c) % 2 === 0) ? enemyGlowAmber : enemyGlowRed;
            winGlowMb.addBox(x + ox, wy, fzGlass + side * 0.012, ww * 0.90, wh * 0.88, 0.008, gCol, { spec: 0.08, heat: 0.78 });
          }
          // Sculpted upper lintel + under-lintel soffit shadow + projecting sloped window sill
          mb.addBeveledBox(x + ox, wy + wh * 0.55, fzGlass + side * 0.026, ww + 0.072, 0.040, 0.056, lintelCol, 0.010, { spec: 0.14 });
          mb.addBeveledBox(x + ox, wy - wh * 0.55, fzGlass + side * 0.031, ww + 0.082, 0.038, 0.066, lintelCol, 0.010, { sideBotCol: revealShadowCol, spec: 0.18 });
          // Deep side jambs + metallic-painted casement mullion & upper transom bar
          mb.addBox(x + ox - ww * 0.52, wy, fzGlass + side * 0.022, 0.036, wh + 0.02, 0.048, frameCol, { spec: 0.14 });
          mb.addBox(x + ox + ww * 0.52, wy, fzGlass + side * 0.022, 0.036, wh + 0.02, 0.048, frameCol, { spec: 0.14 });
          if (!isBroken) {
            mb.addBox(x + ox, wy, fzGlass + side * 0.016, 0.016, wh * 0.96, 0.014, [0.30, 0.33, 0.36], { spec: 0.56 });
            mb.addBox(x + ox, wy + wh * 0.18, fzGlass + side * 0.016, ww * 0.96, 0.014, 0.014, [0.30, 0.33, 0.36], { spec: 0.56 });
          }
        }
        if (isBroken && !spawnedFire && fl >= 1 && (hash % 11 === 0) && fireAnchors) {
          spawnedFire = true;
          fireAnchors.push({
            x: x + ox,
            y: wy + 0.08,
            z: z + d * 0.5 + 0.16,
            intensity: 0.16,
            smoke: true,
            isWindowSmolder: true,
            isEmergencyWindow: (hash % 22 === 0)
          });
        }
      }
      // Side facade windows with full 3D reveal, cold silver-specular glass & casement frames
      const sideCols = Math.max(2, Math.floor(cols * 0.65));
      const stepZ = (d * 0.74) / sideCols;
      for (let c = 0; c < sideCols; c++) {
        const oz = -d * 0.37 + stepZ * (c + 0.5);
        const sWh = stepY * 0.48;
        const sWw = stepZ * 0.54;
        const sBroken = isDamaged && ((fl + c + fireSeed) % 3 === 0);
        for (const xSide of [1, -1]) {
          const fxReveal = x + xSide * (w * 0.5 + 0.022);
          const fxGlass = x + xSide * (w * 0.5 + 0.033);
          mb.addBox(fxReveal, wy, z + oz, 0.016, sWh + 0.022, sWw + 0.024, revealShadowCol, { spec: 0.08 });
          mb.addBox(fxGlass, wy, z + oz, 0.014, sWh, sWw, sBroken ? deepDarkRoom : coldGlass, { spec: sBroken ? 0.06 : 0.74, heat: 0.06 });
          recessedWindowCount++;
          if (winGlowMb && fl <= 2 && ((fl + c) % 2 === 0)) {
            const gCol = (fl % 2 === 0) ? enemyGlowAmber : enemyGlowRed;
            winGlowMb.addBox(fxGlass + xSide * 0.012, wy, z + oz, 0.008, sWh * 0.88, sWw * 0.88, gCol, { spec: 0.08, heat: 0.92 });
          }
          mb.addBeveledBox(fxGlass + xSide * 0.028, wy - sWh * 0.54, z + oz, 0.060, 0.036, sWw + 0.064, lintelCol, 0.009, { sideBotCol: revealShadowCol, spec: 0.18 });
          mb.addBeveledBox(fxGlass + xSide * 0.024, wy + sWh * 0.54, z + oz, 0.054, 0.036, sWw + 0.060, lintelCol, 0.009, { spec: 0.14 });
          mb.addBox(fxGlass + xSide * 0.020, wy, z + oz - sWw * 0.52, 0.046, sWh + 0.02, 0.032, frameCol, { spec: 0.14 });
          mb.addBox(fxGlass + xSide * 0.020, wy, z + oz + sWw * 0.52, 0.046, sWh + 0.02, 0.032, frameCol, { spec: 0.14 });
          if (!sBroken) {
            mb.addBox(fxGlass + xSide * 0.015, wy, z + oz, 0.014, sWh * 0.96, 0.016, [0.30, 0.33, 0.36], { spec: 0.56 });
          }
        }
      }
    }
  };

  if (variant === 0) {
    // ── Variant 0: 5-Story Precast Architectural Panel Residential Block ──
    const w = 1.60, d = 1.30, h = isDamaged ? 4.95 : 6.10;
    const panel = wallBase;
    const balcCol = shadeCol(trimCol, 0.96);
    emitArchitecturalPlinth(cx, cz, w, d, 0.34);
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, panel, { topCol: roofDeckDark, spec: 0.12, heat: 0.08 });
    // Corner pilasters framing the facade planes
    const pilCol = shadeCol(panel, 0.90);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        mb.addBeveledBox(cx + sx * (w * 0.5 - 0.010), baseY + h * 0.5, cz + sz * (d * 0.5 - 0.010), 0.088, h + 0.01, 0.088, pilCol, 0.016, { spec: 0.13 });
      }
    }
    const floors = isDamaged ? 4 : 5;
    emitInterFloorCornices(cx, baseY + 0.34, cz, w, h - 0.52, d, floors, true, 4);
    // Sculpted 3D Concrete Balconies (slab, recessed shadow niche, parapet & painted steel rail)
    for (let fl = 1; fl < floors; fl++) {
      const by = baseY + (h / floors) * (fl + 0.18);
      for (const ox of [-0.40, 0.40]) {
        for (const side of [1, -1]) {
          const bz = cz + side * (d * 0.5 + 0.105);
          mb.addBox(cx + ox, by - 0.08, bz, 0.45, 0.058, 0.21, shadeCol(balcCol, 0.80), { spec: 0.13 });
          mb.addBox(cx + ox, by + 0.08, cz + side * (d * 0.5 + 0.055), 0.39, 0.27, 0.09, revealShadowCol, { spec: 0.08 });
          mb.addBox(cx + ox, by + 0.07, cz + side * (d * 0.5 + 0.195), 0.45, 0.25, 0.040, balcCol, { spec: 0.13 });
          mb.addBox(cx + ox, by + 0.205, cz + side * (d * 0.5 + 0.195), 0.47, 0.026, 0.050, metalCopingCol, { spec: 0.56 });
        }
      }
    }
    addWindowRows(cx, baseY + 0.34, cz, w, h - 0.52, d, floors, 4, 3);
    // Flat roof slab top strictly at y = h + 0.125 (preserves garrison anchor (+0.22, -0.22) & crow perches!)
    mb.addBox(cx, baseY + h + 0.0625, cz, w + 0.024, 0.125, d + 0.024, shadeCol(panel, 0.82), { topCol: roofDeckDark, spec: 0.13 });
    emitRoofPerimeterParapet(cx, baseY + h + 0.125, cz, w, d, 0.095, 0.060);
    // Neat rooftop elevator penthouse + galvanized sheet-metal ventilation shafts strictly inside cutaway bounds (|x| <= 0.56, |z| <= 0.44)!
    mb.addBox(cx - 0.30, baseY + h + 0.31, cz - 0.10, 0.44, 0.37, 0.40, shadeCol(panel, 0.88), { topCol: roofCol, spec: 0.13 });
    mb.addBox(cx - 0.30, baseY + h + 0.505, cz - 0.10, 0.47, 0.024, 0.43, metalCopingCol, { spec: 0.58 });
    mb.addBox(cx - 0.075, baseY + h + 0.25, cz - 0.10, 0.018, 0.23, 0.16, metalVentCol, { spec: 0.54 });
    mb.addBox(cx + 0.30, baseY + h + 0.215, cz + 0.24, 0.26, 0.18, 0.24, metalVentCol, { topCol: metalCopingCol, spec: 0.58 });
    mb.addCylinder(cx - 0.38, baseY + h + 0.34, cz + 0.26, 0.055, 0.055, 0.24, 'y', 8, metalVentCol, { spec: 0.58 });
  } else if (variant === 1) {
    // ── Variant 1: 3-Story Classical Residential Block with Cornice Frieze, Parapet & Mansard Deck ──
    const w = 1.60, d = 1.32, h = isDamaged ? 3.55 : 4.10;
    const masonry = wallBase;
    emitArchitecturalPlinth(cx, cz, w, d, 0.35);
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, masonry, { topCol: roofDeckDark, spec: 0.12, heat: 0.09 });
    // Corner quoins/pilasters
    const quoinCol = shadeCol(trimCol, 1.04);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        mb.addBeveledBox(cx + sx * (w * 0.5 - 0.010), baseY + h * 0.5, cz + sz * (d * 0.5 - 0.010), 0.086, h + 0.01, 0.086, quoinCol, 0.015, { spec: 0.13 });
      }
    }
    emitInterFloorCornices(cx, baseY + 0.36, cz, w, h - 0.54, d, 3, false, 4);
    addWindowRows(cx, baseY + 0.36, cz, w, h - 0.54, d, 3, 4, 7);
    // Projecting perimeter eave parapet around roof base + recessed mansard roof (top flat deck strictly at y = h + 0.35!)
    emitRoofPerimeterParapet(cx, baseY + h, cz, w, d, 0.090, 0.058);
    mb.addBox(cx, baseY + h + 0.175, cz, w * 0.90, 0.35, d * 0.88, snow ? [0.64, 0.67, 0.71] : shadeCol(roofDeckDark, 0.96), {
      taperTopX: 0.72, taperTopZ: 0.62, topCol: roofCol, spec: 0.14
    });
    // Masonry vent stack + galvanized hood strictly inside cutaway bounds (|x| <= 0.50, |z| <= 0.38, clear of (-0.10, 0.02) garrison!)
    mb.addBox(cx + 0.34, baseY + h + 0.44, cz - 0.16, 0.18, 0.32, 0.18, shadeCol(masonry, 0.84), { topCol: trimCol, spec: 0.13 });
    mb.addBox(cx + 0.34, baseY + h + 0.615, cz - 0.16, 0.21, 0.026, 0.21, metalCopingCol, { spec: 0.58 });
    mb.addBox(cx - 0.34, baseY + h + 0.41, cz + 0.18, 0.16, 0.14, 0.16, metalVentCol, { topCol: metalCopingCol, spec: 0.58 });
  } else if (variant === 2) {
    // ── Variant 2: Administrative / Civic-Industrial Hall with Recessed Clerestory Glazing & Roof Parapet ──
    const w = 1.68, d = 1.40, h = 3.25;
    const wall = wallBase;
    emitArchitecturalPlinth(cx, cz, w, d, 0.34);
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, wall, { topCol: roofDeckDark, spec: 0.13 });
    // Structural pilasters & horizontal mezzanine cornice belt
    for (const ox of [-0.79, -0.04, 0.79]) {
      for (const side of [1, -1]) {
        mb.addBeveledBox(cx + ox, baseY + h * 0.5, cz + side * (d * 0.5 + 0.012), 0.082, h - 0.04, 0.032, shadeCol(wall, 0.88), 0.010, { spec: 0.13 });
      }
    }
    emitInterFloorCornices(cx, baseY + 0.36, cz, w, h - 0.52, d, 2, false, 3);
    // Projecting perimeter roof parapet + twin clerestory skylights flanking solid center roof deck (top strictly at y = h + 0.20!)
    emitRoofPerimeterParapet(cx, baseY + h, cz, w, d, 0.10, 0.060);
    for (const ox of [-0.46, 0.46]) {
      mb.addBox(cx + ox, baseY + h + 0.15, cz, 0.34, 0.26, d * 0.84, shadeCol(wall, 0.86), {
        taperTopX: 0.32, shiftTopX: -0.06, topCol: metalCopingCol, spec: 0.24
      });
    }
    mb.addBox(cx, baseY + h + 0.10, cz, 0.64, 0.20, 0.96, shadeCol(wall, 0.90), { topCol: roofCol, spec: 0.14 });
    // Relieved ground & upper clerestory window bays on front, rear & side facades with cold silver-specular glass
    const emitCivicBay = (bx, by, bz, bw, bh, isSide, dirSign, isDarkGate = false) => {
      recessedWindowCount++;
      if (!isSide) {
        mb.addBox(bx, by, bz + dirSign * 0.022, bw + 0.028, bh + 0.024, 0.016, revealShadowCol, { spec: 0.08 });
        mb.addBox(bx, by, bz + dirSign * 0.033, bw, bh, 0.014, isDarkGate ? [0.16, 0.18, 0.21] : coldGlass, { spec: isDarkGate ? 0.38 : 0.74 });
        mb.addBeveledBox(bx, by + bh * 0.54, bz + dirSign * 0.056, bw + 0.072, 0.040, 0.052, lintelCol, 0.009, { spec: 0.14 });
        if (!isDarkGate) {
          mb.addBeveledBox(bx, by - bh * 0.54, bz + dirSign * 0.060, bw + 0.080, 0.036, 0.060, lintelCol, 0.009, { sideBotCol: revealShadowCol, spec: 0.18 });
          mb.addBox(bx - bw * 0.18, by, bz + dirSign * 0.048, 0.016, bh * 0.96, 0.014, [0.30, 0.33, 0.36], { spec: 0.56 });
          mb.addBox(bx + bw * 0.18, by, bz + dirSign * 0.048, 0.016, bh * 0.96, 0.014, [0.30, 0.33, 0.36], { spec: 0.56 });
        }
        mb.addBox(bx - bw * 0.52, by, bz + dirSign * 0.050, 0.036, bh + 0.02, 0.044, frameCol, { spec: 0.14 });
        mb.addBox(bx + bw * 0.52, by, bz + dirSign * 0.050, 0.036, bh + 0.02, 0.044, frameCol, { spec: 0.14 });
      } else {
        mb.addBox(bx + dirSign * 0.022, by, bz, 0.016, bh + 0.024, bw + 0.028, revealShadowCol, { spec: 0.08 });
        mb.addBox(bx + dirSign * 0.033, by, bz, 0.014, bh, bw, coldGlass, { spec: 0.74 });
        mb.addBeveledBox(bx + dirSign * 0.056, by + bh * 0.54, bz, 0.052, 0.040, bw + 0.072, lintelCol, 0.009, { spec: 0.14 });
        mb.addBeveledBox(bx + dirSign * 0.060, by - bh * 0.54, bz, 0.060, 0.036, bw + 0.080, lintelCol, 0.009, { sideBotCol: revealShadowCol, spec: 0.18 });
        mb.addBox(bx + dirSign * 0.050, by, bz - bw * 0.52, 0.044, bh + 0.02, 0.036, frameCol, { spec: 0.14 });
        mb.addBox(bx + dirSign * 0.050, by, bz + bw * 0.52, 0.044, bh + 0.02, 0.036, frameCol, { spec: 0.14 });
        mb.addBox(bx + dirSign * 0.048, by, bz, 0.014, bh * 0.96, 0.016, [0.30, 0.33, 0.36], { spec: 0.56 });
      }
    };
    emitCivicBay(cx - 0.34, baseY + 0.88, cz + d * 0.5, 0.56, 1.06, false, 1, true);
    emitCivicBay(cx + 0.38, baseY + 2.22, cz + d * 0.5, 0.54, 0.52, false, 1, false);
    emitCivicBay(cx - 0.34, baseY + 2.22, cz + d * 0.5, 0.54, 0.52, false, 1, false);
    emitCivicBay(cx - 0.34, baseY + 2.22, cz - d * 0.5, 0.54, 0.52, false, -1, false);
    emitCivicBay(cx + 0.38, baseY + 2.22, cz - d * 0.5, 0.54, 0.52, false, -1, false);
    emitCivicBay(cx - 0.34, baseY + 1.04, cz - d * 0.5, 0.54, 0.52, false, -1, false);
    emitCivicBay(cx + 0.38, baseY + 1.04, cz - d * 0.5, 0.54, 0.52, false, -1, false);
    for (const xSide of [1, -1]) {
      emitCivicBay(cx + xSide * (w * 0.5), baseY + 2.22, cz - 0.30, 0.46, 0.50, true, xSide, false);
      emitCivicBay(cx + xSide * (w * 0.5), baseY + 2.22, cz + 0.30, 0.46, 0.50, true, xSide, false);
      emitCivicBay(cx + xSide * (w * 0.5), baseY + 1.04, cz, 0.52, 0.50, true, xSide, false);
    }
    if (winGlowMb) {
      winGlowMb.addBox(cx + 0.38, baseY + 2.22, cz + d * 0.5 + 0.056, 0.50, 0.44, 0.010, enemyGlowAmber, { spec: 0.08, heat: 0.92 });
      winGlowMb.addBox(cx - 0.34, baseY + 2.22, cz + d * 0.5 + 0.056, 0.50, 0.44, 0.010, enemyGlowRed, { spec: 0.08, heat: 0.90 });
      winGlowMb.addBox(cx - 0.34, baseY + 0.96, cz + d * 0.5 + 0.056, 0.52, 0.58, 0.010, enemyGlowRed, { spec: 0.08, heat: 0.90 });
      winGlowMb.addBox(cx + 0.12, baseY + 2.22, cz - d * 0.5 - 0.052, 0.64, 0.46, 0.010, enemyGlowAmber, { spec: 0.08, heat: 0.92 });
      for (const xSide of [1, -1]) {
        winGlowMb.addBox(cx + xSide * (w * 0.5 + 0.050), baseY + 2.22, cz, 0.010, 0.46, 0.58, enemyGlowRed, { spec: 0.08, heat: 0.90 });
      }
    }
    // Compact steel exhaust flue & sheet-metal HVAC unit seated strictly inside cutaway footprint (|x| <= 0.56, |z| <= 0.46)!
    mb.addCylinder(cx + 0.44, baseY + h + 0.62, cz - 0.36, 0.085, 0.115, 1.05, 'y', 9, metalVentCol, { spec: 0.52, heat: 0.24 });
    mb.addCylinder(cx + 0.44, baseY + h + 1.06, cz - 0.36, 0.096, 0.100, 0.16, 'y', 9, metalCopingCol, { spec: 0.58 });
    mb.addBox(cx - 0.22, baseY + h + 0.27, cz - 0.34, 0.24, 0.14, 0.22, metalVentCol, { topCol: metalCopingCol, spec: 0.58 });
  } else {
    // ── Variant 3: 4-Story L-Shaped Corner Architectural Block + Stepped Plinth, Cornices & Parapets ──
    const h = isDamaged ? 4.10 : 4.95;
    const conc = wallBase;
    const wingH = h * 0.88;
    // Stepped plinths on both L-wings (strictly <= +0.022m per side -> inside L-shaped ov:ambushHex pad = 0.044m!)
    emitArchitecturalPlinth(cx - 0.12, cz - 0.22, 1.42, 0.80, 0.34);
    emitArchitecturalPlinth(cx - 0.36, cz + 0.28, 0.88, 0.78, 0.34);
    mb.addBox(cx - 0.12, baseY + h * 0.5, cz - 0.22, 1.42, h, 0.80, conc, { topCol: roofDeckDark, spec: 0.12 });
    // Flat roof deck top strictly at y = h + 0.08 (preserves garrison anchor (-0.12, -0.22) & crow perches!)
    mb.addBox(cx - 0.12, baseY + h + 0.04, cz - 0.22, 1.44, 0.08, 0.82, shadeCol(conc, 0.84), { topCol: roofDeckDark, spec: 0.13 });
    emitRoofPerimeterParapet(cx - 0.12, baseY + h + 0.08, cz - 0.22, 1.42, 0.80, 0.085, 0.054);
    mb.addBox(cx - 0.36, baseY + wingH * 0.5, cz + 0.28, 0.88, wingH, 0.78, shadeCol(conc, 0.95), { topCol: roofDeckDark, spec: 0.12 });
    emitRoofPerimeterParapet(cx - 0.36, baseY + wingH, cz + 0.28, 0.88, 0.78, 0.080, 0.052);
    emitInterFloorCornices(cx - 0.12, baseY + 0.34, cz - 0.22, 1.42, h - 0.52, 0.80, 4, true, 3);
    emitInterFloorCornices(cx - 0.36, baseY + 0.34, cz + 0.28, 0.88, wingH - 0.50, 0.78, 3, false, 2);
    addWindowRows(cx - 0.12, baseY + 0.34, cz - 0.22, 1.42, h - 0.52, 0.80, 4, 3, 11);
    addWindowRows(cx - 0.36, baseY + 0.34, cz + 0.28, 0.88, wingH - 0.50, 0.78, 3, 2, 17);
    // Compact rooftop vent shaft on wing2 & main wing corner (strictly inside cutaway footprint, clear of (-0.12, -0.22) garrison!)
    mb.addBox(cx - 0.44, baseY + wingH + 0.10, cz + 0.26, 0.22, 0.18, 0.20, metalVentCol, { topCol: metalCopingCol, spec: 0.58 });
    mb.addBox(cx + 0.32, baseY + h + 0.16, cz - 0.26, 0.20, 0.16, 0.18, metalVentCol, { topCol: metalCopingCol, spec: 0.58 });
    mb.addBeveledBox(cx + 0.38, baseY + 0.09, cz + 0.42, 0.44, 0.18, 0.18, shadeCol(trimCol, 0.92), 0.014, { rotY: -0.52, spec: 0.13 });
  }

  // Honest full-height ground-floor doorway entrance (~1.04u = ~2.4m tall) harmonized with building plinth & trim
  const doorZ = variant === 2 ? cz + 0.70 : variant === 1 ? cz + 0.66 : variant === 3 ? cz + 0.67 : cz + 0.65;
  const doorX = variant === 3 ? cx - 0.36 : variant === 2 ? cx + 0.38 : cx;
  const doorFrameCol = shadeCol(trimCol, 0.94);
  const doorAccentCol = shadeCol(plinthCol, 0.96);
  mb.addBox(doorX, baseY + 0.52, doorZ + 0.040, 0.54, 1.04, 0.032, [0.045, 0.052, 0.062], { spec: 0.06 });
  mb.addBeveledBox(doorX, baseY + 1.07, doorZ + 0.066, 0.70, 0.088, 0.098, lintelCol, 0.015, { spec: 0.14 });
  mb.addBeveledBox(doorX - 0.30, baseY + 0.52, doorZ + 0.060, 0.084, 1.04, 0.088, doorFrameCol, 0.014, { spec: 0.14 });
  mb.addBeveledBox(doorX + 0.30, baseY + 0.52, doorZ + 0.060, 0.084, 1.04, 0.088, doorFrameCol, 0.014, { spec: 0.14 });
  mb.addBeveledBox(doorX, baseY + 0.035, doorZ + 0.090, 0.64, 0.062, 0.140, plinthCol, 0.012, { topCol: doorAccentCol, spec: 0.14 });
  mb.addBeveledBox(doorX, baseY + 1.12, doorZ + 0.086, 0.58, 0.030, 0.050, metalCopingCol, 0.006, { topCol: metalCopingCol, spec: 0.54 });

  if (qStyle === 0 || qStyle === 2) {
    mb.addBeveledBox(doorX, baseY + 1.19, doorZ + 0.17, 0.80, 0.054, 0.28, shadeCol(trimCol, 0.90), 0.01, { topCol: metalCopingCol, spec: 0.24 });
  }

  if (isDamaged) {
    for (let i = 0; i < 6; i++) {
      const rx = cx + (rng() - 0.5) * 1.45;
      const rz = cz + (rng() - 0.5) * 1.25;
      mb.addBox(rx, baseY + 0.07, rz, 0.26, 0.14, 0.22, i % 2 === 0 ? shadeCol(wallBase, 0.76) : plinthCol, { rotY: rng() * 3, spec: 0.13 });
    }
  }

  return {
    toneId: archTone.id,
    toneName: archTone.name,
    wallCol: wallBase,
    hasPlinth: true,
    recessedWindowCount,
    corniceCount,
    hasParapet: true,
    roofEquipInsideCutaway: true
  };
}

/**
 * Step 6.1: Low 1-2 story rural farmsteads, cottages & fortified village outposts
 * used strictly for `scenarioId === 'free_battle'` (Open Sector steppe, ZERO extra samplers!).
 * Bakhmut urban multi-story apartment blocks remain untouched.
 */
function addSteppeBuildingVariant(mb, cx, baseY, cz, variant, weather, isDamaged, rng, fireAnchors, winGlowMb = null) {
  const snow = weather === 'winter_frost';
  const deepDarkRoom = [0.03, 0.035, 0.04];
  const coldGlass = [0.09, 0.12, 0.14];
  const enemyGlowAmber = [0.86, 0.20, 0.14];
  const enemyGlowRed = [0.72, 0.13, 0.10];
  const slateRoof = snow ? [0.66, 0.69, 0.72] : [0.27, 0.25, 0.23];
  const tileRoof = snow ? [0.66, 0.69, 0.72] : [0.38, 0.24, 0.18];
  const plaster = [0.56, 0.54, 0.47];
  const brick = [0.42, 0.26, 0.20];
  const wood = [0.28, 0.21, 0.14];
  const plinth = [0.25, 0.24, 0.22];
  const sandbagCol = [0.40, 0.36, 0.27];
  let floors = 1;

  const addRuralWindows = (x, yStart, z, w, h, d, flCount, cols) => {
    const stepY = h / Math.max(1, flCount);
    const stepX = (w * 0.74) / Math.max(1, cols);
    for (let fl = 0; fl < flCount; fl++) {
      const wy = yStart + stepY * (fl + 0.50);
      for (let c = 0; c < cols; c++) {
        const ox = -w * 0.37 + stepX * (c + 0.5);
        const ww = Math.min(0.22, stepX * 0.52);
        const wh = Math.min(0.22, stepY * 0.48);
        const broken = isDamaged && (fl + c) % 2 === 0;
        for (const side of [1, -1]) {
          const fz = z + side * (d * 0.5 + 0.036);
          mb.addBox(x + ox, wy, fz, ww, wh, 0.016, broken ? deepDarkRoom : coldGlass, { spec: broken ? 0.04 : 0.44 });
          if (winGlowMb) {
            const gCol = ((fl + c) % 2 === 0) ? enemyGlowAmber : enemyGlowRed;
            winGlowMb.addBox(x + ox, wy, fz + side * 0.012, ww * 0.90, wh * 0.88, 0.008, gCol, { spec: 0.08, heat: 0.92 });
          }
          // Wooden shutters & sill
          mb.addBox(x + ox, wy - wh * 0.56, fz + side * 0.024, ww + 0.05, 0.028, 0.045, wood, { spec: 0.10 });
          mb.addBox(x + ox - ww * 0.58, wy, fz + side * 0.020, 0.036, wh, 0.028, shadeCol(wood, 0.90), { spec: 0.10 });
          mb.addBox(x + ox + ww * 0.58, wy, fz + side * 0.020, 0.036, wh, 0.028, shadeCol(wood, 0.90), { spec: 0.10 });
        }
      }
    }
  };

  if (variant === 0) {
    // 1-story whitewashed Ukrainian steppe cottage (honest height > 0.76u soldier)
    floors = 1;
    const w = 1.34, d = 1.04, h = isDamaged ? 1.14 : 1.30;
    mb.addBox(cx, baseY - 0.08, cz, w + 0.08, 0.24, d + 0.08, plinth, { spec: 0.12 });
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, plaster, { topCol: slateRoof, spec: 0.10, heat: 0.08 });
    // Pitched slate/tile roof with flat center ridge & brick chimney
    mb.addBox(cx, baseY + h + 0.18, cz, w + 0.16, 0.34, d + 0.16, tileRoof, {
      taperTopX: 0.88, taperTopZ: 0.24, topCol: slateRoof, spec: 0.12
    });
    mb.addBox(cx + 0.28, baseY + h + 0.36, cz - 0.12, 0.16, 0.28, 0.16, brick, { spec: 0.12 });
    addRuralWindows(cx, baseY + 0.30, cz, w, h - 0.36, d, 1, 2);
  } else if (variant === 1) {
    // 2-story rural brick homestead / village council strongpoint
    floors = 2;
    const w = 1.44, d = 1.12, h = isDamaged ? 2.05 : 2.38;
    mb.addBox(cx, baseY - 0.08, cz, w + 0.08, 0.26, d + 0.08, plinth, { spec: 0.12 });
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, brick, { topCol: slateRoof, spec: 0.12, heat: 0.09 });
    mb.addBox(cx, baseY + h + 0.18, cz, w + 0.14, 0.32, d + 0.14, slateRoof, {
      taperTopX: 0.72, taperTopZ: 0.38, topCol: slateRoof, spec: 0.12
    });
    mb.addBox(cx - 0.32, baseY + h + 0.38, cz - 0.10, 0.17, 0.28, 0.17, shadeCol(brick, 0.84), { spec: 0.12 });
    addRuralWindows(cx, baseY + 0.32, cz, w, h - 0.44, d, 2, 3);
  } else if (variant === 2) {
    // 1-story rural collective barn / brick depot strongpoint
    floors = 1;
    const w = 1.52, d = 1.10, h = isDamaged ? 1.30 : 1.48;
    const barnWall = [0.36, 0.31, 0.26];
    mb.addBox(cx, baseY - 0.08, cz, w + 0.08, 0.24, d + 0.08, plinth, { spec: 0.12 });
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, barnWall, { topCol: slateRoof, spec: 0.12 });
    mb.addBox(cx, baseY + h + 0.17, cz, w + 0.16, 0.30, d + 0.16, snow ? [0.65, 0.68, 0.71] : [0.31, 0.24, 0.20], {
      taperTopX: 0.90, taperTopZ: 0.34, topCol: slateRoof, spec: 0.13
    });
    // Timber barn gate & side storage logs
    mb.addBox(cx + 0.32, baseY + 0.48, cz + d * 0.5 + 0.038, 0.52, 0.94, 0.028, wood, { spec: 0.10 });
    if (winGlowMb) {
      winGlowMb.addBox(cx - 0.32, baseY + 0.94, cz + d * 0.5 + 0.046, 0.38, 0.26, 0.008, enemyGlowAmber, { spec: 0.08, heat: 0.92 });
      winGlowMb.addBox(cx - 0.10, baseY + 0.94, cz - d * 0.5 - 0.046, 0.42, 0.26, 0.008, enemyGlowRed, { spec: 0.08, heat: 0.90 });
    }
  } else {
    // 1-story L-shaped fortified farmstead with shed & wooden yard fence
    floors = 1;
    const h = isDamaged ? 1.20 : 1.36;
    mb.addBox(cx - 0.14, baseY - 0.08, cz - 0.16, 1.28, 0.24, 0.80, plinth, { spec: 0.12 });
    mb.addBox(cx - 0.14, baseY + h * 0.5, cz - 0.16, 1.22, h, 0.74, plaster, { topCol: slateRoof, spec: 0.10 });
    mb.addBox(cx - 0.14, baseY + h + 0.16, cz - 0.16, 1.32, 0.28, 0.84, tileRoof, {
      taperTopX: 0.86, taperTopZ: 0.28, topCol: slateRoof, spec: 0.12
    });
    // Low brick/wood shed wing
    mb.addBox(cx - 0.38, baseY + 0.50, cz + 0.34, 0.70, 1.00, 0.54, brick, { topCol: slateRoof, spec: 0.11 });
    mb.addBox(cx - 0.38, baseY + 1.06, cz + 0.34, 0.76, 0.14, 0.60, slateRoof, { taperTopZ: 0.55, spec: 0.12 });
    addRuralWindows(cx - 0.14, baseY + 0.30, cz - 0.16, 1.22, h - 0.36, 0.74, 1, 2);
    // Low timber yard fence
    mb.addBox(cx + 0.42, baseY + 0.24, cz + 0.36, 0.05, 0.48, 0.54, wood, { spec: 0.08 });
  }

  // Honest full-height rural doorway (> 0.76u standing soldier) with crisp turquoise tactical cover threshold
  const doorZ = variant === 1 ? cz + 0.56 : variant === 2 ? cz + 0.55 : variant === 3 ? cz + 0.61 : cz + 0.52;
  const doorX = variant === 3 ? cx - 0.38 : variant === 2 ? cx - 0.22 : cx;
  const doorAccentCol = [0.25, 0.27, 0.28];
  mb.addBox(doorX, baseY + 0.43, doorZ + 0.038, 0.44, 0.86, 0.030, deepDarkRoom, { spec: 0.04 });
  mb.addBox(doorX, baseY + 0.89, doorZ + 0.056, 0.56, 0.068, 0.080, wood, { spec: 0.12 });
  mb.addBox(doorX, baseY + 0.03, doorZ + 0.084, 0.52, 0.055, 0.13, [0.22, 0.27, 0.26], { topCol: doorAccentCol, spec: 0.14 });
  mb.addBox(doorX, baseY + 0.94, doorZ + 0.076, 0.48, 0.028, 0.048, doorAccentCol, { topCol: doorAccentCol, spec: 0.20 });

  if (isDamaged) {
    for (let i = 0; i < 4; i++) {
      const rx = cx + (rng() - 0.5) * 1.30;
      const rz = cz + (rng() - 0.5) * 1.10;
      mb.addBox(rx, baseY + 0.05, rz, 0.22, 0.11, 0.18, i % 2 === 0 ? brick : plinth, { rotY: rng() * 3, spec: 0.12 });
    }
  }
  return { floors };
}

/**
 * Impassable blind industrial warehouse / rubble-choked concrete compound (`urban_block`).
 * Visually unmistakable from enterable `building` WITHOUT clicking:
 *   - Darker corrugated/monolith concrete walls with buttress columns, NO open windows, NO doorway
 *   - Sealed brick/concrete rubble barricade across front yard + heavy flat tar roof with vents
 *   - ZERO turquoise/green cover accents
 */
function addUrbanBlockVariant(mb, cx, baseY, cz, variant, weather, rng) {
  const snow = weather === 'winter_frost';
  const blindWall = variant % 2 === 0 ? [0.34, 0.36, 0.40] : [0.37, 0.36, 0.37];
  const darkRib = [0.24, 0.26, 0.29];
  const roofTar = snow ? [0.56, 0.60, 0.64] : [0.28, 0.30, 0.33];
  const brickRubble = [0.38, 0.30, 0.28];
  const concreteSlab = [0.39, 0.41, 0.43];

  const w = variant === 2 ? 1.68 : 1.60;
  const d = variant === 2 ? 1.38 : 1.32;
  const h = variant === 0 ? 3.35 : variant === 1 ? 2.95 : variant === 2 ? 3.18 : 3.60;

  // Heavy sunken concrete plinth (zero floating corners)
  mb.addBox(cx, baseY - 0.10, cz, w + 0.05, 0.34, d + 0.05, [0.23, 0.25, 0.28], { spec: 0.13 });
  mb.addBox(cx, baseY + 0.17, cz, w + 0.04, 0.34, d + 0.04, [0.26, 0.28, 0.31], { spec: 0.13 });
  // Monolithic sealed blind industrial body (NO windows, NO doorway!)
  mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, blindWall, { topCol: roofTar, spec: 0.13, heat: 0.05 });

  // Vertical concrete industrial buttress pilasters along front, back & side walls
  for (let i = -2; i <= 2; i++) {
    const px = cx + i * (w * 0.22);
    mb.addBox(px, baseY + h * 0.5, cz + d * 0.5 + 0.025, 0.10, h * 0.96, 0.05, darkRib, { spec: 0.14 });
    mb.addBox(px, baseY + h * 0.5, cz - d * 0.5 - 0.025, 0.10, h * 0.96, 0.05, darkRib, { spec: 0.14 });
  }
  for (const oz of [-d * 0.26, d * 0.26]) {
    mb.addBox(cx - w * 0.5 - 0.025, baseY + h * 0.5, cz + oz, 0.05, h * 0.96, 0.10, darkRib, { spec: 0.14 });
    mb.addBox(cx + w * 0.5 + 0.025, baseY + h * 0.5, cz + oz, 0.05, h * 0.96, 0.10, darkRib, { spec: 0.14 });
  }

  // Stage 5 Node 1A: Removed flat bricked-up patch squares from blind industrial walls (clean corrugated buttresses only).

  // Interactive locked industrial steel double-gate on ground floor (visually readable RPG breach target, rooted strictly at baseY!)
  const gateFrameCol = [0.16, 0.17, 0.20];
  const gateLeafCol = [0.22, 0.25, 0.29];
  const gateBarCol = [0.36, 0.34, 0.26];
  const gateZ = cz + d * 0.5 + 0.038;
  // Steel gate header & side jambs grounded into baseY
  mb.addBox(cx, baseY + 1.16, gateZ, 0.96, 0.10, 0.06, gateFrameCol, { spec: 0.22 });
  mb.addBox(cx - 0.45, baseY + 0.56, gateZ, 0.08, 1.14, 0.06, gateFrameCol, { spec: 0.22 });
  mb.addBox(cx + 0.45, baseY + 0.56, gateZ, 0.08, 1.14, 0.06, gateFrameCol, { spec: 0.22 });
  // Twin ribbed steel gate leaves + heavy horizontal locking crossbar
  mb.addBox(cx - 0.20, baseY + 0.55, gateZ - 0.008, 0.38, 1.08, 0.034, gateLeafCol, { spec: 0.28 });
  mb.addBox(cx + 0.20, baseY + 0.55, gateZ - 0.008, 0.38, 1.08, 0.034, shadeCol(gateLeafCol, 0.94), { spec: 0.28 });
  mb.addBox(cx, baseY + 0.58, gateZ + 0.018, 0.72, 0.065, 0.032, gateBarCol, { spec: 0.32 });
  // Muted weathered ochre-charcoal base hazard strip along gate sill (strictly grounded)
  mb.addBox(cx, baseY + 0.08, gateZ + 0.014, 0.76, 0.12, 0.024, [0.42, 0.32, 0.12], { spec: 0.18 });

  // Sealed front barricade: heavy concrete barrier + piled brick & rubble choking the front apron
  mb.addBox(cx, baseY + 0.16, cz + d * 0.5 + 0.08, 0.88, 0.30, 0.14, concreteSlab, { taperTopZ: 0.52, spec: 0.14 });
  for (let r = 0; r < 5; r++) {
    const rx = cx + (r - 2) * 0.24 + (rng() - 0.5) * 0.08;
    const rz = cz + d * 0.5 + 0.10 + (rng() - 0.5) * 0.08;
    mb.addBox(rx, baseY + 0.08 + (r % 2) * 0.05, rz, 0.24, 0.14, 0.18, r % 2 === 0 ? brickRubble : concreteSlab, {
      rotY: rng() * 2.8, rotZ: (rng() - 0.5) * 0.35, spec: 0.13
    });
  }

  // Heavy industrial flat parapet + steel roof vents / concrete pipe blocks (no rooftop garrison deck)
  mb.addBox(cx, baseY + h + 0.05, cz, w + 0.08, 0.10, d + 0.08, darkRib, { topCol: roofTar, spec: 0.14 });
  mb.addBox(cx - 0.34, baseY + h + 0.18, cz - 0.16, 0.42, 0.18, 0.36, [0.20, 0.21, 0.23], { spec: 0.16 });
  mb.addBox(cx + 0.32, baseY + h + 0.16, cz + 0.18, 0.34, 0.14, 0.28, [0.26, 0.19, 0.15], { spec: 0.16 });
  mb.addBox(cx + 0.02, baseY + h + 0.12, cz - 0.02, 0.72, 0.08, 0.12, [0.22, 0.23, 0.25], { rotY: 0.42, spec: 0.15 });
  return h + 0.22;
}

function addRuinsCluster(mb, cx, baseY, cz, weather, rng, fireAnchors) {
  const conc = [0.32, 0.32, 0.31];
  const dark = [0.16, 0.155, 0.155];
  // Grounded L-shaped shattered concrete corner walls extending slightly below baseY (ZERO floating slabs!)
  mb.addBox(cx - 0.44, baseY + 0.58, cz - 0.42, 0.78, 1.24, 0.17, conc, { rotY: 0.06, spec: 0.15 });
  mb.addBox(cx - 0.74, baseY + 0.46, cz - 0.06, 0.17, 1.00, 0.68, shadeCol(conc, 0.90), { spec: 0.15 });
  // Low grounded collapsed wall heel & broken mortar mound seated flush on terrain (ZERO glowing orange slab!)
  mb.addBox(cx - 0.14, baseY + 0.055, cz + 0.34, 0.56, 0.11, 0.38, dark, { rotY: 0.18, spec: 0.12 });
  if (fireAnchors) {
    // Subtle dark smoldering ruin smoke wisp (zero artificial bright floor block!)
    fireAnchors.push({
      x: cx - 0.20,
      y: baseY + 0.32,
      z: cz - 0.12,
      intensity: 0.0,
      smoke: true,
      isAmbientRuinWisp: true,
      isWindowSmolder: true
    });
  }
  // 3 strictly grounded rubble chunks seated flush at baseY + rh * 0.36 (zero mid-air floating blocks!)
  for (let i = 0; i < 3; i++) {
    const rx = cx + (i === 0 ? -0.22 : i === 1 ? 0.34 : -0.48) + (rng() - 0.5) * 0.16;
    const rz = cz + (i === 0 ? -0.18 : i === 1 ? 0.24 : 0.42) + (rng() - 0.5) * 0.16;
    const rh = 0.08 + rng() * 0.06;
    mb.addBox(rx, baseY + rh * 0.36, rz, 0.20 + rng() * 0.14, rh, 0.18 + rng() * 0.12, shadeCol(conc, 0.72 + rng() * 0.22), {
      rotY: rng() * 3.1, spec: 0.13
    });
  }
  // 4 bent rebar stubs rooted firmly inside the standing wall top
  for (let r = 0; r < 4; r++) {
    mb.addCylinder(cx - 0.66 + r * 0.20, baseY + 1.18, cz - 0.42, 0.011, 0.011, 0.34, 'y', 4, [0.28, 0.17, 0.12], {
      rotZ: (rng() - 0.5) * 0.38, spec: 0.16
    });
  }
  if (weather === 'winter_frost') {
    mb.addBox(cx - 0.14, baseY + 0.115, cz + 0.34, 0.48, 0.03, 0.32, [0.66, 0.69, 0.72], { rotY: 0.18, spec: 0.10 });
  }
}

/**
 * Step 4: RPG-Breached Wall / Blown-Open Compound Gate Opening (`ruins` with `tile.breachedWall = true`).
 * Opens a clear central passable breach corridor flanked by two jagged blown-out concrete wall piers,
 * twisted fallen steel gate leaf resting on groundY, protruding bent rebar, and strictly grounded rubble heap (0 floating!).
 */
function addBreachedOpening3D(mb, cx, baseY, cz, weather, rng, fireAnchors) {
  const conc = [0.30, 0.30, 0.29];
  const scorchedConc = [0.16, 0.155, 0.15];
  const brickCol = [0.36, 0.20, 0.15];
  const gateSteel = [0.20, 0.23, 0.26];

  // Left & right jagged blown-out concrete wall piers framing a clear ~1.10m central breach corridor!
  mb.addBox(cx - 0.72, baseY + 0.72, cz, 0.34, 1.56, 0.62, conc, { rotY: 0.05, spec: 0.14 });
  mb.addBox(cx - 0.62, baseY + 0.42, cz + 0.14, 0.28, 0.96, 0.44, scorchedConc, { rotY: -0.08, spec: 0.12 });
  mb.addBox(cx + 0.72, baseY + 0.64, cz, 0.34, 1.40, 0.58, shadeCol(conc, 0.92), { rotY: -0.06, spec: 0.14 });
  mb.addBox(cx + 0.60, baseY + 0.34, cz - 0.12, 0.28, 0.80, 0.40, scorchedConc, { rotY: 0.09, spec: 0.12 });

  // Soot-blackened breach threshold apron seated flush at groundY
  mb.addBox(cx, baseY + 0.03, cz, 1.16, 0.06, 0.84, scorchedConc, { spec: 0.10 });

  // Blown-off twisted steel gate leaf resting flat/slightly tilted on the ground beside the breach (0 floating!)
  mb.addBox(cx + 0.26, baseY + 0.055, cz + 0.44, 0.54, 0.055, 0.72, gateSteel, { rotY: 0.46, rotZ: 0.06, spec: 0.26 });

  // Grounded low concrete & brick rubble heap across the threshold & pier bases (all y = baseY + rh * 0.36, 0 floating!)
  const rubbleSpots = [
    [-0.44, 0.28, 0.24, 0.11, 0.20],
    [-0.18, -0.32, 0.22, 0.09, 0.18],
    [0.06, 0.18, 0.20, 0.08, 0.17],
    [0.42, -0.26, 0.26, 0.12, 0.22],
    [-0.36, -0.36, 0.20, 0.10, 0.18],
    [0.34, 0.32, 0.21, 0.09, 0.16]
  ];
  for (let i = 0; i < rubbleSpots.length; i++) {
    const [ox, oz, rw, rh, rd] = rubbleSpots[i];
    const col = (i % 3 === 0) ? brickCol : shadeCol(conc, 0.72 + (i % 2) * 0.16);
    mb.addBox(cx + ox, baseY + rh * 0.36, cz + oz, rw, rh, rd, col, {
      rotY: rng() * 3.14, spec: 0.13
    });
  }

  // Exposed bent rebar stubs rooted firmly inside the jagged inner pier edges
  for (let r = 0; r < 3; r++) {
    mb.addCylinder(cx - 0.50, baseY + 0.54 + r * 0.26, cz + (r - 1) * 0.14, 0.011, 0.011, 0.32, 'x', 4, [0.28, 0.17, 0.12], {
      rotZ: (rng() - 0.5) * 0.36, spec: 0.18
    });
    mb.addCylinder(cx + 0.50, baseY + 0.48 + r * 0.24, cz + (1 - r) * 0.14, 0.011, 0.011, 0.30, 'x', 4, [0.28, 0.17, 0.12], {
      rotZ: (rng() - 0.5) * 0.36, spec: 0.18
    });
  }

  if (fireAnchors) {
    fireAnchors.push({
      x: cx,
      y: baseY + 0.26,
      z: cz,
      intensity: 0.0,
      smoke: true,
      isAmbientRuinWisp: true,
      isWindowSmolder: true
    });
  }
  if (weather === 'winter_frost') {
    mb.addBox(cx, baseY + 0.068, cz, 0.88, 0.025, 0.56, [0.64, 0.68, 0.72], { spec: 0.10 });
  }
}

// ── Realistic Alpha-Cutout Crossed Branch-Card Forest Cluster (ZERO Green Cones!) ──

function addForestCluster(solid, foliage, cx, getY, cz, weather, scorched, rng, felled = false) {
  const trunkCol = scorched || felled ? [0.13, 0.11, 0.09] : [0.21, 0.16, 0.12];
  const pal = getBiomePalette(weather);
  const count = felled ? 3 : 4;

  // Blasted/felled trees: snapped splintered stumps + fallen horizontal trunks across the soil!
  if (felled) {
    for (let f = 0; f < 3; f++) {
      const fa = f * 2.1 + rng() * 0.7;
      const sx = cx + Math.cos(fa) * (0.25 + rng() * 0.45);
      const sz = cz + Math.sin(fa) * (0.25 + rng() * 0.45);
      const sy = getY(sx, sz);
      // Splintered stump
      solid.addCylinder(sx, sy + 0.14, sz, 0.042, 0.068, 0.34, 'y', 6, trunkCol, { spec: 0.07 });
      // Fallen trunk lying across soil
      const fx = sx + Math.cos(fa + 0.4) * 0.48;
      const fz = sz + Math.sin(fa + 0.4) * 0.48;
      solid.addCylinder(fx, getY(fx, fz) + 0.06, fz, 0.032, 0.056, 0.96, 'x', 6, shadeCol(trunkCol, 0.88), {
        rotY: fa + 0.4, rotZ: 0.06, spec: 0.07
      });
    }
  }

  for (let i = 0; i < count; i++) {
    if (felled && i >= 1) break; // Only 1 battered surviving snag left standing when forest is felled!
    const a = (i / count) * Math.PI * 2 + rng() * 0.75;
    const dist = 0.28 + rng() * 0.48;
    const tx = cx + Math.cos(a) * dist;
    const tz = cz + Math.sin(a) * dist;
    const ty = getY(tx, tz);
    const h = 1.05 + rng() * 0.62;
    const cardW = h * (0.78 + rng() * 0.22);

    // Split crooked woody trunk seated solidly into the sloped ground
    const leanZ = (rng() - 0.5) * 0.16;
    const leanX = (rng() - 0.5) * 0.14;
    solid.addCylinder(tx, ty + h * 0.22 - 0.06, tz, 0.036, 0.064, h * 0.52, 'y', 6, trunkCol, {
      rotZ: leanZ, rotX: leanX, spec: 0.08, heat: 0.06
    });
    if (scorched) {
      // Jagged artillery-snapped limbs
      solid.addCylinder(tx + 0.06, ty + h * 0.48, tz, 0.015, 0.025, 0.34, 'y', 4, trunkCol, { rotZ: 0.65, spec: 0.07 });
      solid.addCylinder(tx - 0.06, ty + h * 0.40, tz + 0.04, 0.014, 0.022, 0.28, 'y', 4, trunkCol, { rotZ: -0.62, spec: 0.07 });
    }

    // Pick realistic branch-card atlas quadrant:
    //   Q0 (0,0): battered deciduous autumn canopy
    //   Q1 (1,0): weathered dark steppe pine boughs
    //   Q2 (0,1): artillery-splintered burnt snag
    const useSnag = scorched || rng() < 0.18;
    const usePine = !useSnag && rng() < 0.46;
    const u0 = usePine ? 0.508 : 0.008;
    const v0 = useSnag ? 0.508 : 0.008;
    const u1 = u0 + 0.484;
    const v1 = v0 + 0.484;

    const baseYaw = rng() * Math.PI;
    const tint = shadeCol(pal.foliageTint, 0.85 + rng() * 0.28);
    // 3 intersecting alpha-cutout branch planes at 0°, 60°, 120° -> lush 3D volume from EVERY camera angle!
    for (let p = 0; p < 3; p++) {
      const pyaw = baseYaw + (p * Math.PI) / 3;
      const pTilt = (p === 1 ? 0.05 : p === 2 ? -0.05 : 0.02);
      const pTint = shadeCol(tint, 0.90 + p * 0.06);
      addFoliageCard(foliage, tx, ty + 0.04, tz, cardW, h, pyaw, pTilt, u0, v0, u1, v1, pTint);
    }
  }

  // Fallen splintered/burnt tree trunk lying across forest floor
  if (rng() < 0.60) {
    const fx = cx + (rng() - 0.5) * 0.45;
    const fz = cz + (rng() - 0.5) * 0.45;
    solid.addCylinder(fx, getY(fx, fz) + 0.05, fz, 0.042, 0.058, 0.96, 'x', 6, [0.16, 0.13, 0.10], {
      rotY: rng() * 3.1, spec: 0.07
    });
  }
}

function addTrench3D(mb, cx, baseY, cz, pal) {
  const berm = shadeCol(pal.dirt, 0.86);
  const darkPit = [0.07, 0.06, 0.05];
  const log = [0.29, 0.21, 0.13];
  const duckboard = [0.35, 0.27, 0.17];
  mb.addBox(cx - 0.26, baseY + 0.02, cz - 0.10, 0.88, 0.04, 0.52, darkPit, { rotY: 0.36, spec: 0.05 });
  mb.addBox(cx + 0.32, baseY + 0.02, cz + 0.14, 0.82, 0.04, 0.52, darkPit, { rotY: -0.28, spec: 0.05 });
  for (let i = -0.52; i <= 0.52; i += 0.16) {
    mb.addBox(cx + i, baseY + 0.045, cz + i * 0.15, 0.09, 0.02, 0.36, duckboard, { rotY: 0.24, spec: 0.07 });
  }
  mb.addBox(cx, baseY + 0.12, cz - 0.34, 1.44, 0.22, 0.08, log, { rotY: 0.26, spec: 0.08 });
  mb.addBox(cx, baseY + 0.12, cz + 0.34, 1.44, 0.22, 0.08, log, { rotY: 0.26, spec: 0.08 });
  for (let i = -0.56; i <= 0.56; i += 0.28) {
    mb.addCylinder(cx + i, baseY + 0.16, cz - 0.34, 0.022, 0.025, 0.28, 'y', 5, shadeCol(log, 0.82), { spec: 0.08 });
  }
  mb.addBox(cx, baseY + 0.12, cz - 0.52, 1.56, 0.26, 0.32, berm, { taperTopZ: 0.46, rotY: 0.26, spec: 0.06 });
  mb.addBox(cx, baseY + 0.12, cz + 0.52, 1.56, 0.26, 0.32, berm, { taperTopZ: 0.46, rotY: 0.26, spec: 0.06 });
  mb.addSandbagRow(cx - 0.64, baseY + 0.16, cz - 0.46, cx + 0.64, cz - 0.16, 6, 2, [0.49, 0.43, 0.32], 0.042);
  // Grounded dugout roof canopy anchored by 4 solid timber support posts into trench floor (zero floating slab!)
  mb.addBox(cx - 0.42, baseY + 0.36, cz + 0.18, 0.56, 0.03, 0.52, [0.22, 0.27, 0.17], { rotZ: -0.10, spec: 0.06 });
  for (const px of [-0.66, -0.18]) {
    for (const pz of [-0.04, 0.40]) {
      const postH = px < -0.40 ? 0.44 : 0.39;
      mb.addCylinder(cx + px, baseY + postH * 0.5 - 0.04, cz + pz, 0.024, 0.028, postH, 'y', 5, shadeCol(log, 0.85), { spec: 0.08 });
    }
  }
}

function addCrater3D(mb, cx, baseY, cz, pal, fireAnchors) {
  // Organic blast crater seated inside the smoothly depressed heightmap:
  // ZERO hard dark rectangular pit slabs — soft radial soot decal is handled by VFX alpha gradient,
  // while 3D geometry adds only natural jagged earthen rim clods & scattered rubble.
  const clodCol = shadeCol(pal?.dirt || pal?.grass || [0.24, 0.23, 0.19], 0.72);
  const rubbleCol = [0.28, 0.27, 0.25];
  const h = Math.abs(Math.sin(cx * 12.9898 + cz * 78.233)) * 43758.5453;
  const seed = h - Math.floor(h);
  // Ragged earth/rubble rim clods around uneven blast radius
  const rimCount = 9;
  for (let i = 0; i < rimCount; i++) {
    const frac = (i + 0.35 * Math.sin(i * 3.1 + seed * 9.0)) / rimCount;
    const ang = frac * Math.PI * 2.0 + seed * 1.9;
    const r = 0.42 + 0.15 * Math.abs(Math.sin(i * 4.7 + seed * 11.3));
    const rw = 0.17 + 0.11 * Math.abs(Math.cos(i * 2.9 + seed * 7.1));
    const rh = 0.065 + 0.055 * Math.abs(Math.sin(i * 5.3 + seed * 5.7));
    const rd = 0.13 + 0.08 * Math.abs(Math.sin(i * 6.1 + seed * 3.3));
    const col = i % 3 === 0 ? rubbleCol : shadeCol(clodCol, 0.82 + (i % 3) * 0.12);
    mb.addBox(
      cx + Math.cos(ang) * r,
      baseY + rh * 0.38,
      cz + Math.sin(ang) * r,
      rw,
      rh,
      rd,
      col,
      {
        rotY: ang + 0.45,
        rotX: 0.16 * Math.sin(i * 2.3),
        rotZ: 0.18 * Math.cos(i * 1.7),
        spec: 0.06,
        heat: 0.10
      }
    );
  }
  if (fireAnchors) {
    fireAnchors.push({ x: cx, y: baseY + 0.20, z: cz, intensity: 0.42, smoke: true });
  }
}

function addCzechHedgehog(mb, x, y, z, yaw = 0) {
  mb.addAntiTankHedgehog3D(x, y, z, yaw, 1.0);
}

function addPontoonBridge3D(mb, cx, baseY, cz, alongX, rng) {
  const olive = [0.25, 0.29, 0.21];
  const deckTimber = [0.30, 0.24, 0.17];
  const steelDark = [0.18, 0.20, 0.21];
  const hazardYellow = [0.68, 0.56, 0.22];
  const waterY = -0.15;
  const rotY = alongX ? 0 : Math.PI * 0.5;

  // 3 floating ribbed military steel pontoon floats sitting right on the waterline
  for (const off of [-0.62, 0.0, 0.62]) {
    const px = alongX ? cx + off : cx;
    const pz = alongX ? cz : cz + off;
    mb.addBox(px, waterY + 0.03, pz, alongX ? 0.46 : 1.72, 0.22, alongX ? 1.72 : 0.46, olive, { spec: 0.24 });
    // Tapered prow tips slicing into the river current
    const bowA = alongX ? [px, waterY + 0.05, pz - 0.92] : [px - 0.92, waterY + 0.05, pz];
    const bowB = alongX ? [px, waterY + 0.05, pz + 0.92] : [px + 0.92, waterY + 0.05, pz];
    mb.addBox(bowA[0], bowA[1], bowA[2], alongX ? 0.34 : 0.22, 0.16, alongX ? 0.22 : 0.34, shadeCol(olive, 0.85), { spec: 0.24 });
    mb.addBox(bowB[0], bowB[1], bowB[2], alongX ? 0.34 : 0.22, 0.16, alongX ? 0.22 : 0.34, shadeCol(olive, 0.85), { spec: 0.24 });
  }
  // Timber & steel wheel treadway planks spanning the pontoon deck
  mb.addBox(cx, waterY + 0.17, cz, TILE_WORLD_SIZE + 0.06, 0.08, 1.44, deckTimber, { rotY, spec: 0.14 });
  for (const wheelTrack of [-0.34, 0.34]) {
    const tx = alongX ? cx : cx + wheelTrack;
    const tz = alongX ? cz + wheelTrack : cz;
    mb.addBox(tx, waterY + 0.215, tz, alongX ? TILE_WORLD_SIZE : 0.30, 0.025, alongX ? 0.30 : TILE_WORLD_SIZE, steelDark, { spec: 0.36 });
  }
  // Low safety curbs + mooring bollards + diagonal upstream anchor cables
  for (const side of [-0.70, 0.70]) {
    const gx = alongX ? cx : cx + side;
    const gz = alongX ? cz + side : cz;
    mb.addBox(gx, waterY + 0.24, gz, alongX ? TILE_WORLD_SIZE : 0.08, 0.08, alongX ? 0.08 : TILE_WORLD_SIZE, hazardYellow, { spec: 0.22 });
    mb.addCylinder(gx, waterY + 0.34, gz, 0.032, 0.036, 0.18, 'y', 6, steelDark, { spec: 0.35 });
  }
  // Diagonal anchor wire upstream into river
  const cableDir = alongX ? [0, 0, -0.58] : [-0.58, 0, 0];
  mb.addCylinder(cx + cableDir[0], waterY + 0.06, cz + cableDir[2], 0.012, 0.012, 0.92, alongX ? 'z' : 'x', 4, steelDark, { rotX: alongX ? 0.24 : 0, rotZ: alongX ? 0 : -0.24, spec: 0.32 });
}

function addAntiDroneNetFrame3D(mb, cx, sampleGroundY, cz, vert) {
  const steel = [0.34, 0.36, 0.38];
  const meshCol = [0.24, 0.27, 0.22];
  const span = 0.86;
  const height = 1.42;
  for (const along of [-0.66, 0.66]) {
    const p1x = vert ? cx - span : cx + along;
    const p1z = vert ? cz + along : cz - span;
    const p2x = vert ? cx + span : cx + along;
    const p2z = vert ? cz + along : cz + span;
    const y1 = sampleGroundY(p1x, p1z);
    const y2 = sampleGroundY(p2x, p2z);
    const topY = Math.max(y1, y2) + height;
    // Left & right portal steel posts
    mb.addCylinder(p1x, y1 + height * 0.5, p1z, 0.026, 0.032, height, 'y', 5, steel, { spec: 0.42 });
    mb.addCylinder(p2x, y2 + height * 0.5, p2z, 0.026, 0.032, height, 'y', 5, steel, { spec: 0.42 });
    // Overhead cross arch beam
    mb.addBox(vert ? cx : cx + along, topY, vert ? cz + along : cz, vert ? span * 2.04 : 0.045, 0.045, vert ? 0.045 : span * 2.04, steel, { spec: 0.40 });
    // Diagonal side bracing struts
    mb.addCylinder(
      (p1x + (vert ? cx - span * 0.72 : p1x)) * 0.5, topY - 0.18, (p1z + (vert ? p1z : cz - span * 0.72)) * 0.5,
      0.015, 0.015, 0.38, 'y', 4, steel, { rotZ: vert ? -0.68 : 0, rotX: vert ? 0 : 0.68, spec: 0.35 }
    );
  }
  // Overhead anti-drone wire mesh lattice strips (criss-cross cables & camo netting ribs!)
  const midY = sampleGroundY(cx, cz) + height + 0.02;
  for (let s = -0.68; s <= 0.69; s += 0.34) {
    mb.addBox(
      vert ? cx + s : cx, midY, vert ? cz : cz + s,
      vert ? 0.024 : 1.74, 0.014, vert ? 1.74 : 0.024,
      meshCol, { spec: 0.12 }
    );
  }
  for (let d = -0.52; d <= 0.53; d += 0.52) {
    mb.addBox(cx, midY + 0.01, cz + d * 0.2, 1.56, 0.012, 0.020, shadeCol(meshCol, 1.15), { rotY: 0.62, spec: 0.12 });
    mb.addBox(cx, midY + 0.01, cz - d * 0.2, 1.56, 0.012, 0.020, shadeCol(meshCol, 1.15), { rotY: -0.62, spec: 0.12 });
  }
}

function addBridge3D(mb, cx, baseY, cz, alongX, rng, hasCar = false) {
  const conc = [0.37, 0.38, 0.39];
  const deck = [0.18, 0.19, 0.21];
  const rustSteel = [0.30, 0.21, 0.16];
  const rotY = alongX ? 0 : Math.PI * 0.5;
  // Twin heavy weathered concrete piers with dark wet water-line collars!
  for (const off of [-0.62, 0.62]) {
    const px = alongX ? cx + off : cx;
    const pz = alongX ? cz : cz + off;
    mb.addBox(px, baseY - 0.38, pz, alongX ? 0.34 : 1.54, 0.86, alongX ? 1.54 : 0.34, shadeCol(conc, 0.84), { spec: 0.16 });
    mb.addBox(px, -0.14, pz, alongX ? 0.38 : 1.58, 0.14, alongX ? 1.58 : 0.38, [0.13, 0.15, 0.14], { spec: 0.15 });
  }
  // Roadway slab (spec: 0.30 -> Wet Frontline Asphalt PBR!)
  mb.addBox(cx, baseY + 0.05, cz, TILE_WORLD_SIZE + 0.14, 0.16, 1.62, deck, { rotY, topCol: deck, spec: 0.30 });
  mb.addCylinder(cx + (rng() - 0.5) * 0.8, baseY + 0.135, cz + (rng() - 0.5) * 0.5, 0.18, 0.22, 0.025, 'y', 8, [0.09, 0.09, 0.10], { spec: 0.28 });
  // Concrete curbs + rusted steel bridge railing posts & crash beams
  for (const side of [-0.76, 0.76]) {
    const gx = alongX ? cx : cx + side;
    const gz = alongX ? cz + side : cz;
    mb.addBox(gx, baseY + 0.18, gz, alongX ? TILE_WORLD_SIZE + 0.08 : 0.12, 0.14, alongX ? 0.12 : TILE_WORLD_SIZE + 0.08, conc, { spec: 0.16 });
    mb.addBox(gx, baseY + 0.36, gz, alongX ? TILE_WORLD_SIZE + 0.08 : 0.05, 0.05, alongX ? 0.05 : TILE_WORLD_SIZE + 0.08, rustSteel, { spec: 0.18 });
    for (const pOff of [-0.75, 0.0, 0.75]) {
      const rx = alongX ? cx + pOff : gx;
      const rz = alongX ? gz : cz + pOff;
      mb.addBox(rx, baseY + 0.28, rz, 0.06, 0.22, 0.06, rustSteel, { spec: 0.18 });
    }
  }
  // Weathered muted yellow centerline
  mb.addBox(cx, baseY + 0.138, cz, alongX ? 0.82 : 0.075, 0.016, alongX ? 0.075 : 0.82, [0.58, 0.52, 0.30], { spec: 0.26 });
  if (hasCar) {
    const carOffX = alongX ? 0.22 : -0.40;
    const carOffZ = alongX ? -0.40 : 0.22;
    addBurntCar3D(mb, cx + carOffX, baseY + 0.14, cz + carOffZ, alongX ? 0.28 : 1.78);
  }
}

function addFieldBunker3D(mb, cx, baseY, cz) {
  const dirt = [0.22, 0.19, 0.14];
  const log = [0.28, 0.21, 0.13];
  mb.addBox(cx, baseY + 0.24, cz, 1.46, 0.62, 1.24, dirt, { taperTopX: 0.84, taperTopZ: 0.82, spec: 0.06 });
  for (let i = -0.46; i <= 0.46; i += 0.15) {
    mb.addCylinder(cx, baseY + 0.56, cz + i, 0.065, 0.065, 1.32, 'x', 6, log, { spec: 0.08 });
  }
  mb.addBox(cx, baseY + 0.34, cz + 0.62, 0.62, 0.15, 0.08, [0.03, 0.035, 0.04], { spec: 0.04 });
  mb.addSandbagRow(cx - 0.64, baseY, cz + 0.66, cx + 0.64, cz + 0.66, 6, 3, [0.49, 0.43, 0.32], 0.044);
}

// ── Road Segment Conforming Smoothly to Continuous Heightmap Surface ────────

function addConformingRoadQuad(solid, x0, z0, x1, z1, halfW, getY, yBias, col, spec) {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz) || 1;
  const px = (-dz / len) * halfW;
  const pz = (dx / len) * halfW;

  const p0 = [x0 - px, getY(x0 - px, z0 - pz) + yBias, z0 - pz];
  const p1 = [x0 + px, getY(x0 + px, z0 + pz) + yBias, z0 + pz];
  const p2 = [x1 + px, getY(x1 + px, z1 + pz) + yBias, z1 + pz];
  const p3 = [x1 - px, getY(x1 - px, z1 - pz) + yBias, z1 - pz];
  solid.addQuad(p0, p1, p2, p3, col, spec, 0.08);
}

/**
 * Build Stage-2 realistic ULTRA 3D continuous smooth heightmap terrain,
 * crossed alpha-cutout branch-card trees & reeds, murky river, war-torn bridges,
 * conforming roads with mud ruts & puddles, textured concrete cities & fire anchors.
 */
export function buildBattlefieldTerrain3D(state, destroyedBridgeSet = null) {
  const solid = new MeshBuilder3D();
  const streetWiresMb = new MeshBuilder3D();
  const standingPoles = [];
  const water = new MeshBuilder3D();
  const foliage = new MeshBuilder3D();
  const steppeGrid = new MeshBuilder3D();
  const buildings = [];
  const canopyObstacles = [];
  const fireAnchors = [];
  if (!state || !state.grid) {
    return {
      solid: solid.build(),
      water: water.build(),
      foliage: foliage.build(),
      steppeGrid: steppeGrid.build(),
      sampleGroundY: null,
      buildings,
      canopyObstacles,
      fireAnchors
    };
  }

  const W = state.width;
  const H = state.height;
  const weather = state.weather || 'clear';
  const isOpenSector = state.scenarioId === 'free_battle';
  const pal = getBiomePalette(weather);
  const S = TILE_WORLD_SIZE;
  const rngBase = ((state.rngSeed || 1337) & 0xffff) + W * 31 + H * 97;
  let maxBuildingFloorsObserved = 0;
  let decorativeFlagsCount = 0;

  const getTileSafe = (gx, gy) => {
    const cx = Math.max(0, Math.min(W - 1, gx));
    const cy = Math.max(0, Math.min(H - 1, gy));
    return state.grid[cy]?.[cx] || { type: 'grass', elevation: 0 };
  };
  const getElevSafe = (gx, gy) => {
    const cx = Math.max(0, Math.min(W - 1, gx));
    const cy = Math.max(0, Math.min(H - 1, gy));
    return state.elevation?.[cy]?.[cx] ?? state.grid[cy]?.[cx]?.elevation ?? 0;
  };
  const isType = (gx, gy, types) => {
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
    return types.includes(state.grid[gy]?.[gx]?.type);
  };

  // ═════════════════════════════════════════════════════════════════════════
  // 1. CONTINUOUS SUBDIVIDED SMOOTH HEIGHTFIELD MESH (SUB = 3, VERTEX BLENDING!)
  //    SUB = 3 subdivisions per tile -> seamless gravel/mud/grass/urban transitions
  // ═════════════════════════════════════════════════════════════════════════
  const SUB = 3;
  const NX = W * SUB + 1;
  const NZ = H * SUB + 1;
  const step = S / SUB;

  const gridY = new Float32Array(NX * NZ);
  const gridCol = new Float32Array(NX * NZ * 3);
  const gridSpec = new Float32Array(NX * NZ);
  const gridWetMask = new Uint8Array(NX * NZ);
  const gridNorm = new Float32Array(NX * NZ * 3);

  const tileBaseColor = (tType, gx, gy) => {
    const vHash = 0.90 + (((gx * 73 + gy * 151 + rngBase) & 255) / 255) * 0.20;
    if (tType === 'water' || tType === 'bridge' || tType === 'pontoon') return pal.mudBank;
    if (tType === 'road') return isOpenSector ? shadeCol(pal.dirt, 1.08) : pal.road;
    if (tType === 'crater') return shadeCol(pal.dirt, 0.84);
    if (tType === 'trench' || tType === 'minefield' || tType === 'bunker') return shadeCol(pal.dirt, vHash * 0.92);
    if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') {
      return isOpenSector ? shadeCol(pal.dirt, 0.98) : [0.33, 0.35, 0.37];
    }
    if (tType === 'forest') return shadeCol(pal.grass, vHash * 0.88);
    return shadeCol(pal.grass, vHash);
  };

  const tileMatSpec = (tType) => {
    if (tType === 'road') return isOpenSector ? 0.08 : 0.33;
    if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') return isOpenSector ? 0.09 : 0.15;
    return 0.06; // Raw Donbas soil / mud / autumn steppe grass
  };

  for (let iz = 0; iz < NZ; iz++) {
    const fz = iz / SUB;
    for (let ix = 0; ix < NX; ix++) {
      const fx = ix / SUB;
      const vi = iz * NX + ix;

      const isEdgeX = (ix % SUB) === 0;
      const isEdgeZ = (iz % SUB) === 0;
      const gxList = isEdgeX
        ? [Math.max(0, Math.floor(fx) - 1), Math.min(W - 1, Math.floor(fx))]
        : [Math.min(W - 1, Math.floor(fx))];
      const gyList = isEdgeZ
        ? [Math.max(0, Math.floor(fz) - 1), Math.min(H - 1, Math.floor(fz))]
        : [Math.min(H - 1, Math.floor(fz))];

      let sumH = 0;
      let sumR = 0, sumG = 0, sumB = 0;
      let sumSpec = 0;
      let cnt = 0;
      let wetCnt = 0;
      let landCnt = 0;
      let hasFlatStruct = false;
      let hasCrater = false;
      let hasTrench = false;

      for (let yi = 0; yi < gyList.length; yi++) {
        for (let xi = 0; xi < gxList.length; xi++) {
          const tx = gxList[xi];
          const ty = gyList[yi];
          const tl = getTileSafe(tx, ty);
          const tt = tl.type || 'grass';
          const isWet = tt === 'water' || tt === 'bridge' || tt === 'pontoon';
          const rawH = isWet ? -0.58 : getElevSafe(tx, ty) * ELEV_WORLD_STEP;

          sumH += rawH;
          if (isWet) wetCnt++;
          else landCnt++;
          if (tt === 'building' || tt === 'urban_block' || tt === 'road' || tt === 'bridge' || tt === 'pontoon') hasFlatStruct = true;
          if (tt === 'crater') hasCrater = true;
          if (tt === 'trench') hasTrench = true;

          const tc = tileBaseColor(tt, tx, ty);
          sumR += tc[0];
          sumG += tc[1];
          sumB += tc[2];
          sumSpec += tileMatSpec(tt);
          cnt++;
        }
      }

      let h = sumH / cnt;
      let cr = sumR / cnt;
      let cg = sumG / cnt;
      let cb = sumB / cnt;
      let sp = sumSpec / cnt;

      // Smooth gently-sloped muddy riverbanks where water meets land (NEVER steep Minecraft cliffs!)
      if (wetCnt > 0 && landCnt > 0) {
        const wetRatio = wetCnt / cnt;
        h = h * 0.72 - 0.14 * wetRatio;
        cr = cr * 0.45 + pal.mudBank[0] * 0.55;
        cg = cg * 0.45 + pal.mudBank[1] * 0.55;
        cb = cb * 0.45 + pal.mudBank[2] * 0.55;
        sp = 0.06;
      } else if (wetCnt === cnt) {
        gridWetMask[vi] = 1;
        h = -0.60 + Math.sin(fx * 1.7 + fz * 1.3) * 0.05;
        cr = 0.10; cg = 0.11; cb = 0.10;
        sp = 0.06;
      } else {
        if (hasCrater) {
          const localU = fx - Math.floor(fx);
          const localV = fz - Math.floor(fz);
          const dc = Math.hypot(localU - 0.5, localV - 0.5);
          const fall = Math.max(0, Math.min(1, 1 - dc / 0.48));
          const sm = fall * fall * (3 - 2 * fall);
          if (sm > 0.01) {
            h -= 0.18 * sm;
            const darken = 1.0 - 0.28 * sm;
            cr *= darken; cg *= darken; cb *= darken;
          } else {
            const rimFall = Math.max(0, Math.min(1, 1 - Math.abs(dc - 0.52) / 0.18));
            h += 0.045 * rimFall;
            const blend = 0.22 * rimFall;
            cr = cr * (1 - blend) + pal.dirt[0] * blend;
            cg = cg * (1 - blend) + pal.dirt[1] * blend;
            cb = cb * (1 - blend) + pal.dirt[2] * blend;
          }
        }
        if (hasTrench && !isEdgeX && !isEdgeZ) {
          h -= 0.07;
        }
        if (!hasFlatStruct) {
          const micro =
            Math.sin(fx * 1.45 + fz * 0.92 + rngBase * 0.01) * 0.036 +
            Math.cos(fx * 2.75 - fz * 2.15) * 0.022;
          h += micro;
        }
      }

      gridY[vi] = h;
      gridCol[vi * 3]     = cr;
      gridCol[vi * 3 + 1] = cg;
      gridCol[vi * 3 + 2] = cb;
      gridSpec[vi] = sp;
    }
  }

  // Single-pass organic vertex-color & material-weight smoothing across land vertices
  // so road shoulders, urban courtyards, forest floors, and riverbanks feather organically!
  const tmpCol = new Float32Array(gridCol);
  const tmpSpec = new Float32Array(gridSpec);
  for (let iz = 1; iz < NZ - 1; iz++) {
    for (let ix = 1; ix < NX - 1; ix++) {
      const vi = iz * NX + ix;
      if (gridWetMask[vi]) continue;
      let r = tmpCol[vi * 3] * 4.0;
      let g = tmpCol[vi * 3 + 1] * 4.0;
      let b = tmpCol[vi * 3 + 2] * 4.0;
      let sp = tmpSpec[vi] * 4.0;
      let w = 4.0;
      const nIdx = [vi - 1, vi + 1, vi - NX, vi + NX];
      for (let k = 0; k < 4; k++) {
        const ni = nIdx[k];
        if (gridWetMask[ni]) continue;
        r += tmpCol[ni * 3];
        g += tmpCol[ni * 3 + 1];
        b += tmpCol[ni * 3 + 2];
        sp += tmpSpec[ni];
        w += 1.0;
      }
      // Subtle organic dirt/gravel modulation breaking up grid regularity
      const patch = Math.sin(ix * 0.93 + iz * 0.71 + rngBase * 0.03) * 0.018;
      gridCol[vi * 3]     = Math.max(0.04, r / w + patch);
      gridCol[vi * 3 + 1] = Math.max(0.04, g / w + patch * 0.85);
      gridCol[vi * 3 + 2] = Math.max(0.04, b / w + patch * 0.60);
      gridSpec[vi] = sp / w;
    }
  }

  // Exact area-weighted smooth vertex normals across all continuous heightfield triangles
  const accumTriNorm = (i0, i1, i2) => {
    const x0 = (i0 % NX) * step, y0 = gridY[i0], z0 = Math.floor(i0 / NX) * step;
    const x1 = (i1 % NX) * step, y1 = gridY[i1], z1 = Math.floor(i1 / NX) * step;
    const x2 = (i2 % NX) * step, y2 = gridY[i2], z2 = Math.floor(i2 / NX) * step;
    const ux = x1 - x0, uy = y1 - y0, uz = z1 - z0;
    const vx = x2 - x0, vy = y2 - y0, vz = z2 - z0;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    gridNorm[i0 * 3] += nx; gridNorm[i0 * 3 + 1] += ny; gridNorm[i0 * 3 + 2] += nz;
    gridNorm[i1 * 3] += nx; gridNorm[i1 * 3 + 1] += ny; gridNorm[i1 * 3 + 2] += nz;
    gridNorm[i2 * 3] += nx; gridNorm[i2 * 3 + 1] += ny; gridNorm[i2 * 3 + 2] += nz;
  };

  for (let iz = 0; iz < NZ - 1; iz++) {
    for (let ix = 0; ix < NX - 1; ix++) {
      const i00 = iz * NX + ix;
      const i10 = iz * NX + (ix + 1);
      const i01 = (iz + 1) * NX + ix;
      const i11 = (iz + 1) * NX + (ix + 1);
      // Alternating diagonal orientation avoids anisotropic shading ridges on hills!
      if ((ix + iz) % 2 === 0) {
        accumTriNorm(i00, i01, i11);
        accumTriNorm(i00, i11, i10);
      } else {
        accumTriNorm(i00, i01, i10);
        accumTriNorm(i10, i01, i11);
      }
    }
  }

  for (let i = 0; i < NX * NZ; i++) {
    const nx = gridNorm[i * 3];
    const ny = gridNorm[i * 3 + 1];
    const nz = gridNorm[i * 3 + 2];
    const len = Math.hypot(nx, ny, nz) || 1;
    gridNorm[i * 3]     = nx / len;
    gridNorm[i * 3 + 1] = ny / len;
    gridNorm[i * 3 + 2] = nz / len;
  }

  const pushGridVert = (vi) => {
    const ix = vi % NX;
    const iz = Math.floor(vi / NX);
    solid.pushVertex(
      ix * step,
      gridY[vi],
      iz * step,
      gridNorm[vi * 3],
      gridNorm[vi * 3 + 1],
      gridNorm[vi * 3 + 2],
      [gridCol[vi * 3], gridCol[vi * 3 + 1], gridCol[vi * 3 + 2]],
      gridSpec[vi],
      0.08
    );
  };

  // Emit continuous heightfield triangles into `solid`
  for (let iz = 0; iz < NZ - 1; iz++) {
    for (let ix = 0; ix < NX - 1; ix++) {
      const i00 = iz * NX + ix;
      const i10 = iz * NX + (ix + 1);
      const i01 = (iz + 1) * NX + ix;
      const i11 = (iz + 1) * NX + (ix + 1);
      if ((ix + iz) % 2 === 0) {
        pushGridVert(i00); pushGridVert(i01); pushGridVert(i11);
        pushGridVert(i00); pushGridVert(i11); pushGridVert(i10);
      } else {
        pushGridVert(i00); pushGridVert(i01); pushGridVert(i10);
        pushGridVert(i10); pushGridVert(i01); pushGridVert(i11);
      }
    }
  }

  // Bilinear continuous ground sampler so roads, trees, craters, buildings & reeds sit 100% flush!
  const sampleGroundY = (wx, wz) => {
    const u = Math.max(0, Math.min(NX - 1.0001, wx / step));
    const v = Math.max(0, Math.min(NZ - 1.0001, wz / step));
    const ix = Math.floor(u);
    const iz = Math.floor(v);
    const fx = u - ix;
    const fz = v - iz;
    const y00 = gridY[iz * NX + ix];
    const y10 = gridY[iz * NX + ix + 1];
    const y01 = gridY[(iz + 1) * NX + ix];
    const y11 = gridY[(iz + 1) * NX + ix + 1];
    return (y00 * (1 - fx) + y10 * fx) * (1 - fz) + (y01 * (1 - fx) + y11 * fx) * fz;
  };

  // Seamless wide horizon skirt extending to the far skyline + distant procedural city/steppe backdrop
  // Step 7.1: Upward-normal (+Y) 3-step haze-matched skirt for BOTH Open Sector AND Bakhmut/Urban maps!
  // Covers full zoom 46..90 & 4-corner pan with ZERO black void drop-off (0 extra draw calls / 0 new samplers).
  const mapW = W * S;
  const mapH = H * S;
  const isBakhmutLike =
    state.scenarioId === 'bakhmut' ||
    state.scenarioId === 'bakhmut_polygon' ||
    state.scenarioId === 'avdiivka' ||
    state.scenarioId === 'mariupol';
  const nearPad = isOpenSector ? 32 : 30;
  const midPad = isOpenSector ? 140 : 130;
  const pad = isOpenSector ? 540 : 520;
  const hCol = isOpenSector
    ? shadeCol(pal.grass, 0.95)
    : isBakhmutLike
      ? [0.33, 0.35, 0.38]
      : shadeCol(pal.grass, 0.90);
  const midCol = isOpenSector
    ? shadeCol(pal.grass, 0.92)
    : isBakhmutLike
      ? [0.37, 0.39, 0.42]
      : [pal.grass[0] * 0.80 + 0.09, pal.grass[1] * 0.82 + 0.09, pal.grass[2] * 0.86 + 0.10];
  const farCol = isOpenSector
    ? [pal.grass[0] * 0.92 + 0.06, pal.grass[1] * 0.94 + 0.06, pal.grass[2] * 0.96 + 0.07]
    : [0.41, 0.435, 0.468]; // Matches pearl-silver urban aerial perspective seamlessly!
  const nearY = isOpenSector ? 0.02 : -0.02;
  const skirtY = isOpenSector ? -0.10 : -0.14;
  // Helper guaranteeing upward (+Y) face normal so sunlight illuminates horizon skirt & outskirts seamlessly!
  const addUpwardQuad = (p0, p1, p2, p3, col, spec, heat) => {
    const ux = p1[0] - p0[0], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vz = p2[2] - p0[2];
    const ny = uz * vx - ux * vz;
    if (ny >= 0) {
      solid.addQuad(p0, p1, p2, p3, col, spec, heat);
    } else {
      solid.addQuad(p0, p3, p2, p1, col, spec, heat);
    }
  };
  const emitTwoStepSkirt = (x0, y0, z0, x1, y1, z1, nx0, nz0, nx1, nz1, ox0, oz0, ox1, oz1) => {
    const ny0 = y0 * 0.58 + nearY * 0.42;
    const ny1 = y1 * 0.58 + nearY * 0.42;
    const mx0 = nx0 + (ox0 - nx0) * 0.28;
    const mz0 = nz0 + (oz0 - nz0) * 0.28;
    const mx1 = nx1 + (ox1 - nx1) * 0.28;
    const mz1 = nz1 + (oz1 - nz1) * 0.28;
    const my0 = ny0 * 0.35 + skirtY * 0.65;
    const my1 = ny1 * 0.35 + skirtY * 0.65;
    addUpwardQuad([x0, y0, z0], [x1, y1, z1], [nx1, ny1, nz1], [nx0, ny0, nz0], hCol, 0.06, 0.08);
    addUpwardQuad([nx0, ny0, nz0], [nx1, ny1, nz1], [mx1, my1, mz1], [mx0, my0, mz0], midCol, 0.06, 0.08);
    addUpwardQuad([mx0, my0, mz0], [mx1, my1, mz1], [ox1, skirtY, oz1], [ox0, skirtY, oz0], farCol, 0.05, 0.08);
  };
  for (let ix = 0; ix < NX - 1; ix++) {
    const x0 = ix * step, x1 = (ix + 1) * step;
    emitTwoStepSkirt(x1, gridY[ix + 1], 0, x0, gridY[ix], 0, x1, -nearPad, x0, -nearPad, x1, -pad, x0, -pad);
    const b0 = (NZ - 1) * NX + ix;
    emitTwoStepSkirt(x0, gridY[b0], mapH, x1, gridY[b0 + 1], mapH, x0, mapH + nearPad, x1, mapH + nearPad, x0, mapH + pad, x1, mapH + pad);
  }
  for (let iz = 0; iz < NZ - 1; iz++) {
    const z0 = iz * step, z1 = (iz + 1) * step;
    emitTwoStepSkirt(0, gridY[iz * NX], z0, 0, gridY[(iz + 1) * NX], z1, -nearPad, z0, -nearPad, z1, -pad, z0, -pad, z1);
    const r0 = iz * NX + (NX - 1);
    const r1 = (iz + 1) * NX + (NX - 1);
    emitTwoStepSkirt(mapW, gridY[r1], z1, mapW, gridY[r0], z0, mapW + nearPad, z1, mapW + nearPad, z0, mapW + pad, z1, mapW + pad, z0);
  }
  // 4 outer corner apron quads (smooth upward-normal near+far transition on ALL maps so corners have ZERO black seam!)
  const c00 = gridY[0], c10 = gridY[NX - 1], c01 = gridY[(NZ - 1) * NX], c11 = gridY[NZ * NX - 1];
  {
    const nc00 = c00 * 0.58 + nearY * 0.42;
    const nc10 = c10 * 0.58 + nearY * 0.42;
    const nc01 = c01 * 0.58 + nearY * 0.42;
    const nc11 = c11 * 0.58 + nearY * 0.42;
    // Near smooth corner aprons matching exact edge heights (upward +Y normal!)
    addUpwardQuad([-nearPad, nc00, -nearPad], [0, nc00, -nearPad], [0, c00, 0], [-nearPad, nc00, 0], hCol, 0.06, 0.08);
    addUpwardQuad([mapW, nc10, -nearPad], [mapW + nearPad, nc10, -nearPad], [mapW + nearPad, nc10, 0], [mapW, c10, 0], hCol, 0.06, 0.08);
    addUpwardQuad([-nearPad, nc01, mapH], [0, c01, mapH], [0, nc01, mapH + nearPad], [-nearPad, nc01, mapH + nearPad], hCol, 0.06, 0.08);
    addUpwardQuad([mapW, c11, mapH], [mapW + nearPad, nc11, mapH], [mapW + nearPad, nc11, mapH + nearPad], [mapW, nc11, mapH + nearPad], hCol, 0.06, 0.08);
    // Outer wide horizon corners extending cleanly into atmospheric haze
    addUpwardQuad([-pad, skirtY, -pad], [0, skirtY, -pad], [0, nc00, -nearPad], [-pad, skirtY, -nearPad], farCol, 0.05, 0.08);
    addUpwardQuad([-pad, skirtY, -nearPad], [-nearPad, nc00, -nearPad], [-nearPad, nc00, 0], [-pad, skirtY, 0], farCol, 0.05, 0.08);
    addUpwardQuad([mapW, skirtY, -pad], [mapW + pad, skirtY, -pad], [mapW + pad, skirtY, -nearPad], [mapW, nc10, -nearPad], farCol, 0.05, 0.08);
    addUpwardQuad([mapW + nearPad, nc10, -nearPad], [mapW + pad, skirtY, -nearPad], [mapW + pad, skirtY, 0], [mapW + nearPad, nc10, 0], farCol, 0.05, 0.08);
    addUpwardQuad([-pad, skirtY, mapH], [-nearPad, nc01, mapH], [-nearPad, nc01, mapH + nearPad], [-pad, skirtY, mapH + nearPad], farCol, 0.05, 0.08);
    addUpwardQuad([-pad, skirtY, mapH + nearPad], [0, nc01, mapH + nearPad], [0, skirtY, mapH + pad], [-pad, skirtY, mapH + pad], farCol, 0.05, 0.08);
    addUpwardQuad([mapW + nearPad, nc11, mapH], [mapW + pad, skirtY, mapH], [mapW + pad, skirtY, mapH + nearPad], [mapW + nearPad, nc11, mapH + nearPad], farCol, 0.05, 0.08);
    addUpwardQuad([mapW, nc11, mapH + nearPad], [mapW + pad, skirtY, mapH + nearPad], [mapW + pad, skirtY, mapH + pad], [mapW, skirtY, mapH + pad], farCol, 0.05, 0.08);
  }
  void midPad;

  // Count urban tiles to style the outer horizon ring (dense distant quarters vs rural hills/hangars)
  let urbanTileCount = 0;
  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      const tt = state.grid[gy]?.[gx]?.type;
      if (tt === 'building' || tt === 'ruins' || tt === 'urban_block') urbanTileCount++;
    }
  }
  const isUrbanHorizon =
    urbanTileCount >= 7 ||
    state.scenarioId === 'bakhmut' ||
    state.scenarioId === 'bakhmut_polygon' ||
    state.scenarioId === 'avdiivka' ||
    state.scenarioId === 'mariupol';

  // Step 1/2: 360° Perimeter Twilight Backdrop & Fog-Shrouded Skyline Ring (0 new draw calls, 0 new shaders, 0 GC!)
  // Conceals bare map edges when orbiting 360° in ANY direction (including looking south behind starting squads).
  const horizonRng = makeRng3D(rngBase + 9187);
  if (isUrbanHorizon) {
    const wallSilA = [0.38, 0.405, 0.438];
    const wallSilB = [0.42, 0.445, 0.478];
    const bermSil = [0.35, 0.375, 0.405];
    const baseSilY = -0.24;
    // Continuous low perimeter earthen/concrete haze berm wrapping all 4 edges (~3.8m outside playable map)
    const bermOff = 3.8;
    solid.addBox(mapW * 0.5, baseSilY + 0.44, -bermOff, mapW + bermOff * 2.4, 0.92, 2.2, bermSil, { taperTopZ: 0.42, spec: 0.06 });
    solid.addBox(mapW * 0.5, baseSilY + 0.44, mapH + bermOff, mapW + bermOff * 2.4, 0.92, 2.2, bermSil, { taperTopZ: 0.42, spec: 0.06 });
    solid.addBox(-bermOff, baseSilY + 0.44, mapH * 0.5, 2.2, 0.92, mapH + bermOff * 2.4, bermSil, { taperTopX: 0.42, spec: 0.06 });
    solid.addBox(mapW + bermOff, baseSilY + 0.44, mapH * 0.5, 2.2, 0.92, mapH + bermOff * 2.4, bermSil, { taperTopX: 0.42, spec: 0.06 });
    // Staggered distant Soviet block silhouettes around all 4 sides (fades softly into twilight fog;
    // south side kept lower & farther so the overview camera NEVER clips foreground roofs!)
    const emitSideSilhouettes = (count, isHoriz, fixedCoord, spanLen, dirOut) => {
      const isSouth = isHoriz && dirOut > 0;
      for (let i = 0; i < count; i++) {
        const frac = (i + 0.5) / count;
        const along = -8.0 + frac * (spanLen + 16.0) + (horizonRng() - 0.5) * 1.8;
        const depthOut = isSouth
          ? (16.0 + (i % 3) * 3.0 + horizonRng() * 2.2)
          : (14.5 + (i % 3) * 3.4 + horizonRng() * 2.6);
        const bw = 1.85 + horizonRng() * 1.15;
        const bd = 1.55 + horizonRng() * 0.95;
        const bh = isSouth
          ? (1.8 + (i % 3) * 0.55 + horizonRng() * 0.55)
          : (2.6 + (i % 4) * 0.85 + horizonRng() * 0.95);
        const bx = isHoriz ? along : fixedCoord + dirOut * depthOut;
        const bz = isHoriz ? fixedCoord + dirOut * depthOut : along;
        const col = (i % 2 === 0) ? wallSilA : wallSilB;
        solid.addBox(bx, baseSilY + bh * 0.5, bz, isHoriz ? bw : bd, bh, isHoriz ? bd : bw, col, { spec: 0.07, heat: 0.05 });
        solid.addBox(bx, baseSilY + bh + 0.06, bz, (isHoriz ? bw : bd) + 0.08, 0.12, (isHoriz ? bd : bw) + 0.08, shadeCol(col, 0.88), { spec: 0.08, heat: 0.04 });
      }
    };
    const countX = Math.max(8, Math.round(W * 0.72));
    const countZ = Math.max(7, Math.round(H * 0.72));
    emitSideSilhouettes(countX, true, 0, mapW, -1);
    emitSideSilhouettes(countX, true, mapH, mapW, 1);
    emitSideSilhouettes(countZ, false, 0, mapH, -1);
    emitSideSilhouettes(countZ, false, mapW, mapH, 1);
  }

  // Open-steppe agricultural patchwork for MAX_TACTICAL_DIST=90.0 full-horizon richness (flat quads only, 0 dark boxes!)
  if (!isUrbanHorizon) {
    const fieldCols = isOpenSector
      ? [
          shadeCol(pal.grass, 0.94),
          shadeCol(pal.dirt, 0.96),
          shadeCol(pal.grass, 0.86),
          [pal.grass[0] * 0.96, pal.grass[1] * 0.94, pal.grass[2] * 0.82]
        ]
      : [
          shadeCol(pal.grass, 0.72),
          shadeCol(pal.dirt, 0.76),
          shadeCol(pal.grass, 0.58),
          shadeCol(pal.mudBank, 0.82)
        ];
    const patchSize = 36;
    const minP = isOpenSector ? -216 : -144;
    const maxPX = mapW + (isOpenSector ? 216 : 144);
    const maxPZ = mapH + (isOpenSector ? 216 : 144);
    for (let pz = minP; pz < maxPZ; pz += patchSize) {
      for (let px = minP; px < maxPX; px += patchSize) {
        const cxP = px + patchSize * 0.5;
        const czP = pz + patchSize * 0.5;
        // Skip inner playable map & immediate near border
        if (cxP > -10 && cxP < mapW + 10 && czP > -10 && czP < mapH + 10) continue;
        const pCol = fieldCols[Math.floor(horizonRng() * fieldCols.length)];
        const yPatch = skirtY + 0.04;
        addUpwardQuad(
          [px + 0.8, yPatch, pz + 0.8],
          [px + patchSize - 0.8, yPatch, pz + 0.8],
          [px + patchSize - 0.8, yPatch, pz + patchSize - 0.8],
          [px + 0.8, yPatch, pz + patchSize - 0.8],
          pCol,
          0.05,
          0.08
        );
      }
    }
  }

  // ═════════════════════════════════════════════════════════════════════════
  // 2. WATER SURFACE, REEDS, BRIDGES, CONFORMING ROADS, CITIES & FOREST CARDS
  // ═════════════════════════════════════════════════════════════════════════
  const pushWaterQuad = (x0, x1, z0, z1, wy, col, f00, f10, f11, f01) => {
    water.pushVertex(x0, wy, z1, 0, 1, 0, col, f01, 1.0);
    water.pushVertex(x1, wy, z1, 0, 1, 0, col, f11, 1.0);
    water.pushVertex(x1, wy, z0, 0, 1, 0, col, f10, 1.0);
    water.pushVertex(x0, wy, z1, 0, 1, 0, col, f01, 1.0);
    water.pushVertex(x1, wy, z0, 0, 1, 0, col, f10, 1.0);
    water.pushVertex(x0, wy, z0, 0, 1, 0, col, f00, 1.0);
  };

  let bridgeCarCount = 0;
  let tramRailTiles = 0;
  let deepCraterTiles = 0;
  let checkpointLandmarks = 0;
  const streetLamps = [];
  const streetPoles = [];
  const danglingCables = [];
  const vehicleObstacles = [];
  const snowRim = new MeshBuilder3D();
  const warmUpperWindows = [];
  const stage3RoadCandidates = [];
  let stage3BurningCar = null;
  const occupiedSpawnKeys = new Set(
    (Array.isArray(state.units) ? state.units : [])
      .filter((u) => u && u.alive)
      .map((u) => `${u.x},${u.y}`)
  );

  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      const tile = state.grid[gy]?.[gx];
      if (!tile) continue;
      const elev = getElevSafe(gx, gy);
      const rng = makeRng3D(rngBase + gx * 733 + gy * 1999);
      const cx = (gx + 0.5) * S;
      const cz = (gy + 0.5) * S;
      const groundY = sampleGroundY(cx, cz);
      const topY = elev * ELEV_WORLD_STEP;
      const tType = tile.type || 'grass';

      if (tType === 'water') {
        const isWet = (x, y) => isType(x, y, ['water', 'bridge']);
        const nearL = !isWet(gx - 1, gy);
        const nearR = !isWet(gx + 1, gy);
        const nearU = !isWet(gx, gy - 1);
        const nearD = !isWet(gx, gy + 1);
        const nearLU = !isWet(gx - 1, gy - 1);
        const nearRU = !isWet(gx + 1, gy - 1);
        const nearLD = !isWet(gx - 1, gy + 1);
        const nearRD = !isWet(gx + 1, gy + 1);
        const foamAt = (u, v) => {
          let f = 0.0;
          if (nearL && u === 0) f = Math.max(f, 0.85);
          if (nearR && u === 1) f = Math.max(f, 0.85);
          if (nearU && v === 0) f = Math.max(f, 0.85);
          if (nearD && v === 1) f = Math.max(f, 0.85);
          if (nearLU && u === 0 && v === 0) f = Math.max(f, 0.72);
          if (nearRU && u === 1 && v === 0) f = Math.max(f, 0.72);
          if (nearLD && u === 0 && v === 1) f = Math.max(f, 0.72);
          if (nearRD && u === 1 && v === 1) f = Math.max(f, 0.72);
          return f;
        };
        const wy = -0.17;
        // Extend slightly (0.14) into the sloped muddy clay bank so the shoreline meets smoothly with zero gap!
        const xMin = cx - S * 0.5 - (nearL ? 0.14 : 0);
        const xMax = cx + S * 0.5 + (nearR ? 0.14 : 0);
        const zMin = cz - S * 0.5 - (nearU ? 0.14 : 0);
        const zMax = cz + S * 0.5 + (nearD ? 0.14 : 0);
        const xMid = (xMin + xMax) * 0.5;
        const zMid = (zMin + zMax) * 0.5;
        const xs = [xMin, xMid, xMax];
        const zs = [zMin, zMid, zMax];
        const steps = [0, 0.5, 1.0];
        for (let iz = 0; iz < 2; iz++) {
          for (let ix = 0; ix < 2; ix++) {
            pushWaterQuad(
              xs[ix], xs[ix + 1], zs[iz], zs[iz + 1], wy, pal.water,
              foamAt(steps[ix], steps[iz]),
              foamAt(steps[ix + 1], steps[iz]),
              foamAt(steps[ix + 1], steps[iz + 1]),
              foamAt(steps[ix], steps[iz + 1])
            );
          }
        }

        // Alpha-cutout riverbank reeds, cattails, driftwood logs & river stones along muddy banks!
        const hs = S * 0.5;
        if (nearL && !isType(gx - 1, gy, ['bridge'])) {
          addShoreReedsCards3D(foliage, solid, cx - hs - 0.04, cz - 0.78, cx - hs - 0.04, cz + 0.78, sampleGroundY, 4, pal.foliageTint, rng);
          if ((gx + gy) % 3 === 0) addShoreDriftwood3D(solid, cx - hs + 0.02, Math.max(-0.22, sampleGroundY(cx - hs, cz)), cz + (rng() - 0.5) * 0.6, 1.35 + (rng() - 0.5) * 0.5, rng);
        }
        if (nearR && !isType(gx + 1, gy, ['bridge'])) {
          addShoreReedsCards3D(foliage, solid, cx + hs + 0.04, cz - 0.78, cx + hs + 0.04, cz + 0.78, sampleGroundY, 4, pal.foliageTint, rng);
          if ((gx + gy) % 3 === 1) addShoreDriftwood3D(solid, cx + hs - 0.02, Math.max(-0.22, sampleGroundY(cx + hs, cz)), cz + (rng() - 0.5) * 0.6, 1.65 + (rng() - 0.5) * 0.5, rng);
        }
        if (nearU && !isType(gx, gy - 1, ['bridge'])) {
          addShoreReedsCards3D(foliage, solid, cx - 0.78, cz - hs - 0.04, cx + 0.78, cz - hs - 0.04, sampleGroundY, 4, pal.foliageTint, rng);
          if ((gx * 3 + gy) % 3 === 0) addShoreDriftwood3D(solid, cx + (rng() - 0.5) * 0.6, Math.max(-0.22, sampleGroundY(cx, cz - hs)), cz - hs + 0.02, 0.22 + (rng() - 0.5) * 0.5, rng);
        }
        if (nearD && !isType(gx, gy + 1, ['bridge'])) {
          addShoreReedsCards3D(foliage, solid, cx - 0.78, cz + hs + 0.04, cx + 0.78, cz + hs + 0.04, sampleGroundY, 4, pal.foliageTint, rng);
          if ((gx * 3 + gy) % 3 === 1) addShoreDriftwood3D(solid, cx + (rng() - 0.5) * 0.6, Math.max(-0.22, sampleGroundY(cx, cz + hs)), cz + hs - 0.02, -0.18 + (rng() - 0.5) * 0.5, rng);
        }

        if ((destroyedBridgeSet && destroyedBridgeSet.has(`${gx},${gy}`)) || tile.destroyedBridge) {
          solid.addBox(cx - 0.35, -0.16, cz, 0.95, 0.16, 1.32, [0.30, 0.31, 0.32], { rotZ: -0.34, spec: 0.16 });
          solid.addBox(cx + 0.45, -0.22, cz + 0.1, 0.82, 0.16, 1.24, [0.27, 0.28, 0.29], { rotZ: 0.42, rotY: 0.14, spec: 0.16 });
          // Twisted protruding concrete rebar rods from collapsed span
          solid.addCylinder(cx - 0.12, -0.02, cz - 0.22, 0.016, 0.016, 0.56, 'x', 4, [0.36, 0.20, 0.14], { rotZ: 0.32, spec: 0.28 });
          solid.addCylinder(cx + 0.16, -0.06, cz + 0.24, 0.016, 0.016, 0.48, 'x', 4, [0.36, 0.20, 0.14], { rotZ: -0.28, spec: 0.28 });
        }
        continue;
      }

      if (tType === 'pontoon') {
        const wy = -0.17;
        const hs = S * 0.5;
        const pFoam = (u, v) => (Math.abs(u - 0.5) < 0.25 || Math.abs(v - 0.5) < 0.25 ? 0.66 : 0.22);
        const steps = [0, 0.5, 1.0];
        for (let iz = 0; iz < 2; iz++) {
          for (let ix = 0; ix < 2; ix++) {
            const u0 = steps[ix], u1 = steps[ix + 1];
            const v0 = steps[iz], v1 = steps[iz + 1];
            pushWaterQuad(
              cx - hs + u0 * S, cx - hs + u1 * S, cz - hs + v0 * S, cz - hs + v1 * S, wy, pal.water,
              pFoam(u0, v0), pFoam(u1, v0), pFoam(u1, v1), pFoam(u0, v1)
            );
          }
        }
        const alongX =
          isType(gx - 1, gy, ['road', 'bridge', 'pontoon']) || isType(gx + 1, gy, ['road', 'bridge', 'pontoon']);
        addPontoonBridge3D(solid, cx, Math.max(0.02, topY), cz, alongX && !isType(gx, gy - 1, ['road', 'pontoon']) && !isType(gx, gy + 1, ['road', 'pontoon']), rng);
        continue;
      }

      if (tType === 'bridge') {
        const wy = -0.17;
        const hs = S * 0.5;
        const bFoam = (u, v) => (u === 0.5 && v === 0.5 ? 0.50 : 0.0);
        const steps = [0, 0.5, 1.0];
        for (let iz = 0; iz < 2; iz++) {
          for (let ix = 0; ix < 2; ix++) {
            const u0 = steps[ix], u1 = steps[ix + 1];
            const v0 = steps[iz], v1 = steps[iz + 1];
            pushWaterQuad(
              cx - hs + u0 * S, cx - hs + u1 * S, cz - hs + v0 * S, cz - hs + v1 * S, wy, pal.water,
              bFoam(u0, v0), bFoam(u1, v0), bFoam(u1, v1), bFoam(u0, v1)
            );
          }
        }
        const alongX =
          isType(gx - 1, gy, ['road', 'bridge']) || isType(gx + 1, gy, ['road', 'bridge']) ||
          (!isType(gx, gy - 1, ['road', 'bridge']) && !isType(gx, gy + 1, ['road', 'bridge']));
        const placeCar = bridgeCarCount < 2 && ((gx + gy) % 2 === 0);
        if (placeCar) bridgeCarCount++;
        addBridge3D(solid, cx, Math.max(0.05, topY), cz, alongX, rng, placeCar);
        continue;
      }

      if (tType === 'road') {
        const horiz = isType(gx - 1, gy, ['road', 'bridge']) || isType(gx + 1, gy, ['road', 'bridge']);
        const vert = isType(gx, gy - 1, ['road', 'bridge']) || isType(gx, gy + 1, ['road', 'bridge']);
        const isIntersection = horiz && vert;
        const hs = S * 0.5;

        if (isOpenSector) {
          // Step 6.1: Pure steppe dirt tracks / country trails for `free_battle` (ZERO urban road markings, curbs, guardrails or zebra crossings!)
          const vergeCol = weather === 'winter_frost' ? [0.42, 0.44, 0.46] : [0.24, 0.21, 0.14];
          const dirtRoadCol = weather === 'winter_frost' ? [0.34, 0.33, 0.31] : [0.28, 0.23, 0.16];
          const rutCol = weather === 'winter_frost' ? [0.22, 0.21, 0.20] : [0.16, 0.13, 0.095];
          const centerGrassCol = shadeCol(pal.grass, 0.88);

          if (horiz || !vert) {
            addConformingRoadQuad(solid, cx - hs, cz, cx + hs, cz, 0.88, sampleGroundY, 0.012, vergeCol, 0.06);
            addConformingRoadQuad(solid, cx - hs, cz, cx, cz, 0.62, sampleGroundY, 0.036, dirtRoadCol, 0.08);
            addConformingRoadQuad(solid, cx, cz, cx + hs, cz, 0.62, sampleGroundY, 0.036, dirtRoadCol, 0.08);
            // Twin worn armor/truck wheel ruts + subtle grass crown down the middle
            addConformingRoadQuad(solid, cx - hs * 0.96, cz - 0.28, cx + hs * 0.96, cz - 0.28, 0.115, sampleGroundY, 0.056, rutCol, 0.12);
            addConformingRoadQuad(solid, cx - hs * 0.96, cz + 0.28, cx + hs * 0.96, cz + 0.28, 0.115, sampleGroundY, 0.056, rutCol, 0.12);
            if (!isIntersection) {
              addConformingRoadQuad(solid, cx - hs * 0.88, cz, cx + hs * 0.88, cz, 0.095, sampleGroundY, 0.054, centerGrassCol, 0.05);
            }
          }
          if (vert) {
            const vY = isIntersection ? 0.042 : 0.036;
            addConformingRoadQuad(solid, cx, cz - hs, cx, cz + hs, 0.88, sampleGroundY, 0.015, vergeCol, 0.06);
            addConformingRoadQuad(solid, cx, cz - hs, cx, cz, 0.62, sampleGroundY, vY, dirtRoadCol, 0.08);
            addConformingRoadQuad(solid, cx, cz, cx, cz + hs, 0.62, sampleGroundY, vY, dirtRoadCol, 0.08);
            addConformingRoadQuad(solid, cx - 0.28, cz - hs * 0.96, cx - 0.28, cz + hs * 0.96, 0.115, sampleGroundY, vY + 0.020, rutCol, 0.12);
            addConformingRoadQuad(solid, cx + 0.28, cz - hs * 0.96, cx + 0.28, cz + hs * 0.96, 0.115, sampleGroundY, vY + 0.020, rutCol, 0.12);
            if (!isIntersection) {
              addConformingRoadQuad(solid, cx, cz - hs * 0.88, cx, cz + hs * 0.88, 0.095, sampleGroundY, vY + 0.018, centerGrassCol, 0.05);
            }
          }
          // Subtle field dirt-road puddle, flanking armor track ruts, or wooden trail marker post (zero urban asphalt props)
          if ((gx * 7 + gy * 11) % 3 === 0) {
            if (horiz || !vert) {
              addArmorTrackPair3D(solid, cx - hs * 0.88, cz + 0.44, cx + hs * 0.88, cz + 0.36, sampleGroundY, 0.048, 0.30, 0.082, true, false);
            } else {
              addArmorTrackPair3D(solid, cx + 0.42, cz - hs * 0.88, cx + 0.34, cz + hs * 0.88, sampleGroundY, 0.048, 0.30, 0.082, true, false);
            }
          }
          if ((gx * 5 + gy * 7) % 6 === 0) {
            const px = cx + (rng() - 0.5) * 0.36;
            const pz = cz + (rng() - 0.5) * 0.36;
            solid.addCylinder(px, sampleGroundY(px, pz) + 0.062, pz, 0.20 + rng() * 0.10, 0.22 + rng() * 0.10, 0.010, 'y', 8, [0.14, 0.15, 0.14], { spec: 0.45, heat: 0.04 });
          } else if ((gx * 11 + gy * 3) % 7 === 0) {
            const wx = cx + 0.78;
            const wz = cz - 0.74;
            solid.addCylinder(wx, sampleGroundY(wx, wz) + 0.18, wz, 0.026, 0.032, 0.40, 'y', 5, [0.27, 0.20, 0.14], { rotZ: (rng() - 0.5) * 0.14, spec: 0.08 });
          }
          continue;
        }

        const nearBridge =
          isType(gx - 1, gy, ['bridge']) || isType(gx + 1, gy, ['bridge']) ||
          isType(gx, gy - 1, ['bridge']) || isType(gx, gy + 1, ['bridge']);
        const nearUrban =
          isType(gx - 1, gy, ['building', 'urban_block', 'ruins']) ||
          isType(gx + 1, gy, ['building', 'urban_block', 'ruins']) ||
          isType(gx, gy - 1, ['building', 'urban_block', 'ruins']) ||
          isType(gx, gy + 1, ['building', 'urban_block', 'ruins']);
        const shoulderCol = weather === 'winter_frost' ? [0.40, 0.42, 0.44] : [0.34, 0.35, 0.37];
        // Stage 5.17 Node 2.1 & 2.2: Calm medium-dark damp slate asphalt (matId = 0.33 -> wAsph = 1.0 for grazing silver Fresnel sheen!)
        // paired with clean lighter concrete curbs & subtle track variation (clearly darker than facades, never black tar!)
        const roadTileVar = 0.97 + (((gx * 17 + gy * 29) % 5) * 0.015);
        const calmAsphaltCol = [pal.road[0] * roadTileVar, pal.road[1] * roadTileVar, pal.road[2] * roadTileVar];
        const rutDarkCol = [pal.road[0] * 0.84, pal.road[1] * 0.85, pal.road[2] * 0.87];
        const rutSheenCol = [pal.road[0] * 0.92, pal.road[1] * 0.95, pal.road[2] * 0.99];
        const edgeMarkCol = [0.42, 0.44, 0.46];
        const frostRimCol = [0.54, 0.57, 0.61];
        const frostJitter = (((gx * 19 + gy * 31) % 5) - 2) * 0.012;
        const frostHalfW = 0.072 + ((gx * 7 + gy * 13) % 3) * 0.012;

        if (horiz || !vert) {
          addConformingRoadQuad(solid, cx - hs, cz, cx + hs, cz, 0.94, sampleGroundY, 0.008, shoulderCol, 0.14);
          addConformingRoadQuad(solid, cx - hs, cz, cx, cz, 0.68, sampleGroundY, 0.018, calmAsphaltCol, 0.33);
          addConformingRoadQuad(solid, cx, cz, cx + hs, cz, 0.68, sampleGroundY, 0.018, calmAsphaltCol, 0.33);
          addConformingRoadQuad(solid, cx - hs * 0.96, cz - 0.56, cx + hs * 0.96, cz - 0.56, 0.028, sampleGroundY, 0.033, edgeMarkCol, 0.14);
          addConformingRoadQuad(solid, cx - hs * 0.96, cz + 0.56, cx + hs * 0.96, cz + 0.56, 0.028, sampleGroundY, 0.033, edgeMarkCol, 0.14);
          addConformingRoadQuad(solid, cx - hs * 0.94, cz - 0.30, cx + hs * 0.94, cz - 0.30, 0.098, sampleGroundY, 0.034, rutDarkCol, 0.34);
          addConformingRoadQuad(solid, cx - hs * 0.94, cz + 0.30, cx + hs * 0.94, cz + 0.30, 0.098, sampleGroundY, 0.034, rutDarkCol, 0.34);
          addConformingRoadQuad(solid, cx - hs * 0.88, cz - 0.30, cx + hs * 0.88, cz - 0.30, 0.038, sampleGroundY, 0.036, rutSheenCol, 0.38);
          addConformingRoadQuad(solid, cx - hs * 0.88, cz + 0.30, cx + hs * 0.88, cz + 0.30, 0.038, sampleGroundY, 0.036, rutSheenCol, 0.38);
          if (!isIntersection) {
            addConformingRoadQuad(solid, cx - 0.36, cz, cx + 0.36, cz, 0.032, sampleGroundY, 0.035, [0.40, 0.41, 0.39], 0.15);
            // Matte snow/frost rim along outer sidewalks/curbs ONLY
            if (!isType(gx, gy - 1, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx - hs * 0.95, cz - (0.91 + frostJitter), cx + hs * 0.95, cz - (0.91 - frostJitter), frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.08);
            }
            if (!isType(gx, gy + 1, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx - hs * 0.95, cz + (0.91 - frostJitter), cx + hs * 0.95, cz + (0.91 + frostJitter), frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.08);
            }
          }
          if (!isIntersection && (nearBridge || (!nearUrban && (gx + gy) % 2 === 0))) {
            addRoadGuardrail3D(solid, cx - 0.86, cz - 0.78, cx + 0.86, cz - 0.78, sampleGroundY);
            if (nearBridge) {
              addRoadGuardrail3D(solid, cx - 0.86, cz + 0.78, cx + 0.86, cz + 0.78, sampleGroundY);
            }
          }
        }
        if (vert) {
          const vertAsphY = isIntersection ? 0.021 : 0.018;
          addConformingRoadQuad(solid, cx, cz - hs, cx, cz + hs, 0.94, sampleGroundY, 0.010, shoulderCol, 0.14);
          addConformingRoadQuad(solid, cx, cz - hs, cx, cz, 0.68, sampleGroundY, vertAsphY, calmAsphaltCol, 0.33);
          addConformingRoadQuad(solid, cx, cz, cx, cz + hs, 0.68, sampleGroundY, vertAsphY, calmAsphaltCol, 0.33);
          addConformingRoadQuad(solid, cx - 0.56, cz - hs * 0.96, cx - 0.56, cz + hs * 0.96, 0.028, sampleGroundY, vertAsphY + 0.015, edgeMarkCol, 0.14);
          addConformingRoadQuad(solid, cx + 0.56, cz - hs * 0.96, cx + 0.56, cz + hs * 0.96, 0.028, sampleGroundY, vertAsphY + 0.015, edgeMarkCol, 0.14);
          addConformingRoadQuad(solid, cx - 0.30, cz - hs * 0.94, cx - 0.30, cz + hs * 0.94, 0.098, sampleGroundY, vertAsphY + 0.016, rutDarkCol, 0.34);
          addConformingRoadQuad(solid, cx + 0.30, cz - hs * 0.94, cx + 0.30, cz + hs * 0.94, 0.098, sampleGroundY, vertAsphY + 0.016, rutDarkCol, 0.34);
          addConformingRoadQuad(solid, cx - 0.30, cz - hs * 0.88, cx - 0.30, cz + hs * 0.88, 0.038, sampleGroundY, vertAsphY + 0.018, rutSheenCol, 0.38);
          addConformingRoadQuad(solid, cx + 0.30, cz - hs * 0.88, cx + 0.30, cz + hs * 0.88, 0.038, sampleGroundY, vertAsphY + 0.018, rutSheenCol, 0.38);
          if (!isIntersection) {
            addConformingRoadQuad(solid, cx, cz - 0.36, cx, cz + 0.36, 0.032, sampleGroundY, vertAsphY + 0.017, [0.40, 0.41, 0.39], 0.15);
            if (!isType(gx - 1, gy, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx - (0.91 + frostJitter), cz - hs * 0.95, cx - (0.91 - frostJitter), cz + hs * 0.95, frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.08);
            }
            if (!isType(gx + 1, gy, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx + (0.91 - frostJitter), cz - hs * 0.95, cx + (0.91 + frostJitter), cz + hs * 0.95, frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.08);
            }
          }
          if (!isIntersection && (nearBridge || (!nearUrban && (gx + gy) % 2 === 1))) {
            addRoadGuardrail3D(solid, cx + 0.78, cz - 0.86, cx + 0.78, cz + 0.86, sampleGroundY);
            if (nearBridge) {
              addRoadGuardrail3D(solid, cx - 0.78, cz - 0.86, cx - 0.78, cz + 0.86, sampleGroundY);
            }
          }
        }

        // Deterministic street identity: Tramway Avenues vs Artillery-Shelled Corridors vs Standard Urban Streets!
        const isTramVert = vert && !horiz && (gx % 6 === 2);
        const isTramHoriz = horiz && !vert && (gy % 6 === 4);
        const isShelledLane = !isTramVert && !isTramHoriz && ((vert && (gx % 6 === 5)) || (horiz && (gy % 6 === 2)));

        if (isTramVert) {
          addTramwayRails3D(solid, cx, cz, hs, false, sampleGroundY, 0.022);
          tramRailTiles++;
        } else if (isTramHoriz) {
          addTramwayRails3D(solid, cx, cz, hs, true, sampleGroundY, 0.022);
          tramRailTiles++;
        }

        // Muted weathered urban crosswalk zebra stripes (subdued contrast so green move tiles & dark soldier silhouettes read cleanly!)
        if (nearUrban && (isIntersection || (gx + gy) % 4 === 0)) {
          for (let s = -0.36; s <= 0.37; s += 0.18) {
            if (vert) {
              addConformingRoadQuad(solid, cx + s, cz - 0.84, cx + s, cz - 0.58, 0.042, sampleGroundY, 0.037, [0.30, 0.31, 0.32], 0.14);
            } else {
              addConformingRoadQuad(solid, cx - 0.84, cz + s, cx - 0.58, cz + s, 0.042, sampleGroundY, 0.037, [0.30, 0.31, 0.32], 0.14);
            }
          }
        }

        // Deep fresh shell craters on shelled artillery corridors vs lighter mortar scars on other contested roads
        const craterHash = (gx * 7 + gy * 11 + rngBase) >>> 0;
        let hasRoadCrater = false;
        if (isShelledLane && !isIntersection && (craterHash % 3 === 0)) {
          hasRoadCrater = true;
          const sx = cx + (rng() - 0.5) * 0.32;
          const sz = cz + (rng() - 0.5) * 0.32;
          const syCr = sampleGroundY(sx, sz) + 0.044;
          addDeepAsphaltCrater3D(solid, sx, syCr, sz, rng);
          deepCraterTiles++;
          if ((craterHash % 2) === 0) {
            fireAnchors.push({ x: sx, y: syCr + 0.08, z: sz, intensity: 0, smoke: true, isAmbientRuinWisp: true, isCraterCarWisp: true });
          }
        } else if (craterHash % 5 === 0) {
          hasRoadCrater = true;
          const sx = cx + (rng() - 0.5) * 0.48;
          const sz = cz + (rng() - 0.5) * 0.48;
          addAsphaltShellScar3D(solid, sx, sampleGroundY(sx, sz) + 0.042, sz, rng);
        }

        // Strict monotonic road decal Y-stack (0 Z-fighting, strictly below live craters +0.118!):
        // asphalt 0.050/0.056 < cracks 0.064/0.068 < oldMortarPit 0.071 < armorTracks 0.076 < puddles 0.082(top 0.085) < markings/ruts 0.086..0.096
        const crackHash = (gx * 19 + gy * 31 + rngBase) >>> 0;
        if (crackHash % 3 !== 0) {
          solid.addGroundCracks3D(cx, cz, sampleGroundY, isIntersection ? 0.026 : 0.024, crackHash, 0.72, false);
        }

        // Baked tank & heavy BTR turning tracks across intersections & off-road shoulder turnouts (0 Z-fighting!)
        if (isIntersection) {
          const turnDir = (crackHash & 1) === 0 ? 1 : -1;
          addArmorTrackPair3D(
            solid,
            cx - hs * 0.78, cz + turnDir * 0.14,
            cx + turnDir * 0.14, cz + turnDir * hs * 0.78,
            sampleGroundY, 0.028, 0.32, 0.084, true, true
          );
          if ((crackHash % 3) === 0) {
            addArmorTrackPair3D(
              solid,
              cx + hs * 0.74, cz - turnDir * 0.16,
              cx - turnDir * 0.16, cz - turnDir * hs * 0.74,
              sampleGroundY, 0.028, 0.27, 0.072, false, true
            );
          }
        } else {
          // Off-asphalt shoulder & courtyard turnout tracks where road meets open ground/ruins
          if (horiz && !vert) {
            if (isType(gx, gy - 1, ['grass', 'ruins', 'trench']) && (crackHash % 3 === 0)) {
              addArmorTrackPair3D(solid, cx - 0.56, cz - 0.22, cx + 0.32, cz - hs * 0.96, sampleGroundY, 0.028, 0.31, 0.084, true, false);
            } else if (isType(gx, gy + 1, ['grass', 'ruins', 'trench']) && (crackHash % 3 === 1)) {
              addArmorTrackPair3D(solid, cx - 0.42, cz + 0.22, cx + 0.44, cz + hs * 0.96, sampleGroundY, 0.028, 0.28, 0.076, false, false);
            }
          } else if (vert && !horiz) {
            if (isType(gx - 1, gy, ['grass', 'ruins', 'trench']) && (crackHash % 3 === 0)) {
              addArmorTrackPair3D(solid, cx - 0.22, cz - 0.54, cx - hs * 0.96, cz + 0.34, sampleGroundY, 0.028, 0.31, 0.084, true, false);
            } else if (isType(gx + 1, gy, ['grass', 'ruins', 'trench']) && (crackHash % 3 === 1)) {
              addArmorTrackPair3D(solid, cx + 0.22, cz - 0.44, cx + hs * 0.96, cz + 0.44, sampleGroundY, 0.028, 0.28, 0.076, false, false);
            } else if (crackHash % 4 === 2) {
              addArmorTrackPair3D(solid, cx + 0.04, cz - hs * 0.88, cx - 0.04, cz + hs * 0.88, sampleGroundY, 0.028, 0.32, 0.084, true, true);
            }
          }
          if (horiz && !vert && crackHash % 4 === 2) {
            addArmorTrackPair3D(solid, cx - hs * 0.88, cz + 0.04, cx + hs * 0.88, cz - 0.04, sampleGroundY, 0.028, 0.32, 0.084, true, true);
          }
        }

        // Curbside spilled soil aprons + crushed gravel, chipped concrete & broken brick scatter along walls, curbs & ruins
        if (nearUrban) {
          const spillY = isIntersection ? 0.025 : 0.023;
          if (isType(gx - 1, gy, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crackHash ^ 0x11, 5, -1, 0, 0.76, 0.42);
            if ((crackHash & 3) === 0) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crackHash ^ 0x15, -1, 0);
          }
          if (isType(gx + 1, gy, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crackHash ^ 0x23, 5, 1, 0, 0.76, 0.42);
            if ((crackHash & 3) === 1) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crackHash ^ 0x27, 1, 0);
          }
          if (isType(gx, gy - 1, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crackHash ^ 0x37, 5, 0, -1, 0.76, 0.42);
            if ((crackHash & 3) === 2) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crackHash ^ 0x3b, 0, -1);
          }
          if (isType(gx, gy + 1, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crackHash ^ 0x4b, 5, 0, 1, 0.76, 0.42);
            if ((crackHash & 3) === 3) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crackHash ^ 0x4f, 0, 1);
          }
        }

        // Rare dark reflective rainwater puddles on wet asphalt (lowered to +0.030 inside compressed road stack!)
        const dressHash = (gx * 13 + gy * 17 + rngBase) % 19;
        if ((gx * 3 + gy * 5) % 4 === 0 && !hasRoadCrater && dressHash !== 11) {
          const px = cx + (rng() - 0.5) * 0.52;
          const pz = cz + (rng() - 0.5) * 0.44;
          const pyP = sampleGroundY(px, pz) + 0.030;
          const rMain = 0.24 + rng() * 0.14;
          const puddleDark = [0.068, 0.082, 0.100];
          solid.addCylinder(px, pyP, pz, rMain, rMain + 0.02, 0.004, 'y', 10, puddleDark, { spec: 0.78, heat: 0.04 });
          const lAng = rng() * Math.PI * 2;
          const lx = px + Math.cos(lAng) * (rMain * 0.62);
          const lz = pz + Math.sin(lAng) * (rMain * 0.62);
          const rSub = rMain * (0.58 + rng() * 0.20);
          solid.addCylinder(lx, sampleGroundY(lx, lz) + 0.0295, lz, rSub, rSub + 0.015, 0.004, 'y', 8, puddleDark, { spec: 0.78, heat: 0.04 });
        }

        if (!isOpenSector && !nearBridge && !occupiedSpawnKeys.has(`${gx},${gy}`)) {
          stage3RoadCandidates.push({
            gx, gy, cx, cz, horiz: Boolean(horiz && !vert), vert: Boolean(vert && !horiz), isIntersection, nearUrban
          });
        }

        // Unique Frontline Checkpoints & Quarter Landmarks at intersections, bridgeheads & urban street entrances
        if (nearBridge || isIntersection || (nearUrban && !isTramVert && !isTramHoriz && ((gx * 5 + gy * 3) % 7 === 0))) {
          const cpStyle = nearBridge ? 0 : (((gx * 13 + gy * 17 + rngBase) >>> 0) % 4);
          addCheckpointLandmark3D(solid, cx, cz, horiz && !vert, cpStyle, sampleGroundY, rng, vehicleObstacles, gx, gy);
          checkpointLandmarks++;
        }

        // Continuous Concrete Utility Powerline Poles & 3-Segment Sagging Catenary Wires
        // (with artillery-shattered fallen poles + trailing wires on contested urban Bakhmut blocks!)
        if ((horiz && !vert && gx % 2 === 0) || (vert && gy % 2 === 0)) {
          const px = horiz && !vert ? cx : cx - 0.86;
          const pz = horiz && !vert ? cz - 0.86 : cz;
          const isFallenUrban = nearUrban && ((gx * 5 + gy * 7 + rngBase) % 5 === 0);
          if (isFallenUrban) {
            const fallYaw = (horiz && !vert ? -0.45 : 1.15) + (rng() - 0.5) * 0.35;
            const pyFall = sampleGroundY(px, pz);
            addFallenPowerPole3D(solid, px, pyFall, pz, fallYaw, rng);
            streetPoles.push({ gx, gy, px, pz, py: pyFall, radius: 0.056, kind: 'fallen_stump' });
          } else {
            const hasPrev = horiz && !vert
              ? isType(gx - 2, gy, ['road', 'bridge'])
              : isType(gx, gy - 2, ['road', 'bridge']);
            const lampHash = (gx * 11 + gy * 17 + rngBase) >>> 0;
            const urbanLamp = !isOpenSector && (nearUrban || state.scenarioId === 'bakhmut_polygon')
              ? {
                enabled: true,
                gx,
                gy,
                lit: (lampHash % 3 !== 2),
                emergency: false,
                flicker: (lampHash % 4 === 0),
                streetLamps
              }
              : null;
            const pyPole = sampleGroundY(px, pz);
            addPowerlinePole3D(solid, px, pyPole, pz, horiz && !vert, hasPrev, sampleGroundY, urbanLamp);
            streetPoles.push({ gx, gy, px, pz, py: pyPole, radius: 0.056, kind: 'standing_pole' });
            standingPoles.push({
              gx,
              gy,
              px,
              py: pyPole,
              pz,
              alongX: Boolean(horiz && !vert),
              insulatorY: pyPole + 2.60
            });
          }
        }

        // Overhead Anti-Drone Net Frames (каркасы антидроновых сеток над шоссе!)
        if (tile.antiDroneNet) {
          addAntiDroneNetFrame3D(solid, cx, sampleGroundY, cz, vert || !horiz);
        }

        // Roadside Frontline Dressing: Road Signs, FBS Blocks, Czech Hedgehogs, Dragon's Teeth, Concertina Wire & Curb Barricades!
        // Strictly positioned along safe non-building outer curbs (|off| >= 0.78m) so doorways, squad poses & SquadCam stay 100% clear!
        if (!nearBridge && !isIntersection) {
          const safeCurbSide = horiz && !vert
            ? (!isType(gx, gy + 1, ['building']) ? 1 : !isType(gx, gy - 1, ['building']) ? -1 : 0)
            : (!isType(gx - 1, gy, ['building']) ? -1 : !isType(gx + 1, gy, ['building']) ? 1 : 0);
          const safeAltSide = horiz && !vert
            ? (!isType(gx, gy - 1, ['building']) ? -1 : !isType(gx, gy + 1, ['building']) ? 1 : 0)
            : (!isType(gx + 1, gy, ['building']) ? 1 : !isType(gx - 1, gy, ['building']) ? -1 : 0);
          if (dressHash === 1 || dressHash === 9) {
            const sx = cx + 0.84, sz = cz + 0.78;
            addRoadSign3D(solid, sx, sampleGroundY(sx, sz), sz, vert ? 0 : Math.PI * 0.5, dressHash === 1 ? 2 : 0, (rng() - 0.5) * 0.16);
          } else if ((dressHash === 3 || dressHash === 12) && safeCurbSide !== 0) {
            const bx = horiz && !vert ? cx - 0.76 : cx + safeCurbSide * 0.82;
            const bz = horiz && !vert ? cz + safeCurbSide * 0.80 : cz + 0.76;
            addFbsBlock3D(solid, bx, sampleGroundY(bx, bz), bz, (rng() - 0.5) * 0.4);
            const hx = horiz && !vert ? cx - 0.36 : cx + safeCurbSide * 0.80;
            const hz = horiz && !vert ? cz + safeCurbSide * 0.80 : cz + 0.36;
            addCzechHedgehog(solid, hx, sampleGroundY(hx, hz), hz, (rng() - 0.5) * 0.6);
          } else if ((dressHash === 4 || dressHash === 13 || dressHash === 14) && safeAltSide !== 0) {
            // Row of 3 concrete dragon's teeth pyramids flanking non-building tank-approach curb edge
            if (horiz && !vert) {
              solid.addDragonToothRow3D(cx - 0.56, cz + safeAltSide * 0.84, cx + 0.56, cz + safeAltSide * 0.84, sampleGroundY, 3);
            } else {
              solid.addDragonToothRow3D(cx + safeAltSide * 0.84, cz - 0.56, cx + safeAltSide * 0.84, cz + 0.56, sampleGroundY, 3);
            }
          } else if ((dressHash === 5 || dressHash === 7 || dressHash === 16) && safeCurbSide !== 0) {
            // Sagging concertina barbed wire on steel stakes (+ flanking rusted hedgehog on dressHash 7) along non-building curb
            if (horiz && !vert) {
              solid.addConcertinaWire3D(cx - 0.52, cz + safeCurbSide * 0.84, cx + 0.52, cz + safeCurbSide * 0.84, sampleGroundY, 5);
              if (dressHash === 7) addCzechHedgehog(solid, cx + 0.72, sampleGroundY(cx + 0.72, cz + safeCurbSide * 0.80), cz + safeCurbSide * 0.80, 0.35);
            } else {
              solid.addConcertinaWire3D(cx + safeCurbSide * 0.84, cz - 0.52, cx + safeCurbSide * 0.84, cz + 0.52, sampleGroundY, 5);
              if (dressHash === 7) addCzechHedgehog(solid, cx + safeCurbSide * 0.80, sampleGroundY(cx + safeCurbSide * 0.80, cz + 0.72), cz + 0.72, -0.35);
            }
          } else if ((dressHash === 8 || dressHash === 17) && safeAltSide !== 0) {
            // Compact reinforced sandbag + FBS concrete curb barricade + spent ammo crate + crushed rubble apron tucked strictly on outer curb
            const cYaw = (horiz && !vert ? 0 : Math.PI * 0.5) + (rng() - 0.5) * 0.20;
            const bcx = horiz && !vert ? cx + 0.54 : cx + safeAltSide * 0.82;
            const bcz = horiz && !vert ? cz + safeAltSide * 0.82 : cz + 0.54;
            solid.addReinforcedBarricade3D(bcx, bcz, sampleGroundY, cYaw);
            const ax = horiz && !vert ? cx + 0.08 : cx + safeAltSide * 0.82;
            const az = horiz && !vert ? cz + safeAltSide * 0.82 : cz + 0.08;
            solid.addSpentAmmoPos3D(ax, az, sampleGroundY, cYaw, crackHash ^ 0x71);
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crackHash ^ 0x7d, 4, horiz && !vert ? 0 : safeAltSide, horiz && !vert ? safeAltSide : 0, 0.68, 0.36);
          } else if (dressHash === 11) {
            // Old mortar blast pit near road shoulder + bent-rebar fractured slab at non-building curb edge + lazy smoke wisp
            const mpx = cx + (horiz && !vert ? 0.18 : 0.42);
            const mpz = cz + (horiz && !vert ? 0.42 : -0.18);
            solid.addOldMortarPit3D(mpx, mpz, sampleGroundY, crackHash ^ 0x63, true);
            fireAnchors.push({ x: mpx, y: sampleGroundY(mpx, mpz) + 0.10, z: mpz, intensity: 0, smoke: true, isAmbientRuinWisp: true, isCraterCarWisp: true });
            if (nearUrban && safeAltSide !== 0) {
              const rx = horiz && !vert ? cx - 0.72 : cx + safeAltSide * 0.80;
              const rz = horiz && !vert ? cz + safeAltSide * 0.80 : cz - 0.72;
              solid.addBentRebarSlab3D(rx, rz, sampleGroundY, (rng() - 0.5) * 1.4, crackHash ^ 0x91);
            }
          } else if (dressHash === 6 && safeCurbSide !== 0) {
            // Burnt sedan strictly tucked flush & parallel along outer non-building curb (NEVER protruding across road lane!)
            const carYaw = (horiz && !vert ? 0.06 : Math.PI * 0.5 + 0.06);
            const wx = horiz && !vert ? cx + 0.10 : cx + safeCurbSide * 0.88;
            const wz = horiz && !vert ? cz + safeCurbSide * 0.88 : cz + 0.10;
            const wyCar = sampleGroundY(wx, wz);
            addBurntCar3D(solid, wx, wyCar, wz, carYaw);
            vehicleObstacles.push({ gx, gy, wx, wz, radius: 0.56, halfL: 0.52, halfW: 0.25, yaw: carYaw });
            fireAnchors.push({ x: wx, y: wyCar + 0.34, z: wz, intensity: 0, smoke: true, isAmbientRuinWisp: true, isCraterCarWisp: true });
            if (!stage3BurningCar) {
              stage3BurningCar = { gx, gy, x: wx, y: wyCar, z: wz, yaw: carYaw };
            }
          } else if (dressHash === 15 && safeCurbSide !== 0) {
            // Burnt APC wreck tucked parallel along outer non-building shoulder (ZERO lane blocking or squad clipping!)
            const apcYaw = (horiz && !vert ? -0.08 : Math.PI * 0.5 - 0.08);
            const mx = horiz && !vert ? cx - 0.08 : cx + safeCurbSide * 0.90;
            const mz = horiz && !vert ? cz + safeCurbSide * 0.90 : cz - 0.08;
            addBurntMilitaryWreck3D(solid, mx, sampleGroundY(mx, mz), mz, apcYaw, null);
            vehicleObstacles.push({ gx, gy, wx: mx, wz: mz, radius: 0.64, halfL: 0.60, halfW: 0.30, yaw: apcYaw });
          }
        }
      } else if (tType === 'building' || tType === 'urban_block') {
        const variant = (gx * 7 + gy * 13 + (tile.variant || 0)) % 4;
        const isDamaged = Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
        const isEnterable = tType === 'building';
        const bMb = new MeshBuilder3D();
        const winGlowMb = isEnterable ? new MeshBuilder3D() : null;
        const bFires = [];
        let blockFullH = 2.95;
        let archSpec = null;
        const toneSeed = (gx * 3 + gy * 5 + variant * 2 + (tile.variant || 0)) >>> 0;
        if (isEnterable) {
          if (isOpenSector) {
            const stInfo = addSteppeBuildingVariant(bMb, 0, 0, 0, variant, weather, isDamaged, rng, bFires, winGlowMb);
            if ((stInfo?.floors || 1) > maxBuildingFloorsObserved) {
              maxBuildingFloorsObserved = stInfo.floors || 1;
            }
            archSpec = {
              toneId: variant % 4,
              toneName: variant % 2 === 0 ? 'faded_warm_plaster' : 'muted_smoky_brick',
              hasPlinth: true,
              recessedWindowCount: 4,
              corniceCount: 1,
              hasParapet: true,
              roofEquipInsideCutaway: true
            };
          } else {
            const quarterSeed = ((gx >> 1) * 7 + (gy >> 1) * 13 + rngBase) >>> 0;
            const warmWindowCtx = {
              list: warmUpperWindows,
              max: 3,
              gx,
              gy,
              worldCx: cx,
              worldBaseY: topY,
              worldCz: cz,
              usedOnThisBldg: false
            };
            archSpec = addBuildingVariant(bMb, 0, 0, 0, variant, weather, isDamaged, rng, bFires, winGlowMb, quarterSeed, warmWindowCtx, toneSeed);
            const urbFloors = variant === 0 ? (isDamaged ? 4 : 5) : variant === 1 ? 3 : variant === 2 ? 2 : 4;
            if (urbFloors > maxBuildingFloorsObserved) maxBuildingFloorsObserved = urbFloors;
          }
        } else {
          blockFullH = addUrbanBlockVariant(bMb, 0, 0, 0, variant, weather, rng) || 2.95;
        }
        for (let fi = 0; fi < bFires.length; fi++) {
          const bf = bFires[fi];
          fireAnchors.push({
            ...bf,
            x: bf.x + cx,
            y: bf.y + topY,
            z: bf.z + cz,
            gx,
            gy,
            baseY: topY,
            origY: bf.y + topY,
            origIntensity: bf.intensity ?? 1.0,
            isBuildingFire: true
          });
        }
        const anchor = getBuildingGarrisonAnchor3D(tile, gx, gy, state.scenarioId);
        const fullHeight = isEnterable
          ? (isOpenSector ? Math.max(1.35, (anchor?.y || 1.48) + 0.18) : Math.max(2.65, (anchor?.y || 3.8) + 0.35))
          : blockFullH;
        const cutawayData = buildBuildingCutawayPlanMesh(variant, isEnterable, archSpec?.wallCol || null);
        // Stage 3: Matte grey-white frost/snow rim along building foundation curbs & low street ledges (strictly below cutaway plane -> 0 floating!)
        if (!isOpenSector) {
          const plinthRimY = topY + 0.034;
          const ledgeRimY = topY + 0.62;
          const rimCol = [0.54, 0.58, 0.63];
          snowRim.addBox(cx, plinthRimY, cz - 0.72, 1.66, 0.026, 0.12, rimCol, { spec: 0.08, heat: 0.02 });
          snowRim.addBox(cx, plinthRimY, cz + 0.72, 1.66, 0.026, 0.12, rimCol, { spec: 0.08, heat: 0.02 });
          snowRim.addBox(cx - 0.84, plinthRimY, cz, 0.12, 0.026, 1.34, rimCol, { spec: 0.08, heat: 0.02 });
          snowRim.addBox(cx + 0.84, plinthRimY, cz, 0.12, 0.026, 1.34, rimCol, { spec: 0.08, heat: 0.02 });
          snowRim.addBox(cx, ledgeRimY, cz - 0.68, 1.54, 0.022, 0.065, rimCol, { spec: 0.08, heat: 0.02 });
          snowRim.addBox(cx, ledgeRimY, cz + 0.68, 1.54, 0.022, 0.065, rimCol, { spec: 0.08, heat: 0.02 });
        }
        // Stage 3.6 + 5.1: Exact static facade & roof bounds matching addBuildingVariant (0 runtime GC!)
        const facadeSpec = !isEnterable
          ? {
              cxOff: 0, czOff: 0, w: 1.66, d: 1.46, h: Math.max(2.2, blockFullH || 2.95), yStart: 0.40, winH: 1.90, floors: 2, cols: 3,
              roofSpec: { cxOff: 0, czOff: 0, w: 1.62, d: 1.42, yOff: Math.max(2.2, blockFullH || 2.95) + 0.030 }
            }
          : variant === 0
            ? {
                cxOff: 0, czOff: 0, w: 1.60, d: 1.30, h: isDamaged ? 4.95 : 6.10, yStart: 0.34, winH: (isDamaged ? 4.95 : 6.10) - 0.52, floors: isDamaged ? 4 : 5, cols: 4,
                roofSpec: { cxOff: 0, czOff: 0, w: 1.60, d: 1.30, yOff: (isDamaged ? 4.95 : 6.10) + 0.146 }
              }
            : variant === 1
              ? {
                  cxOff: 0, czOff: 0, w: 1.60, d: 1.32, h: isDamaged ? 3.55 : 4.10, yStart: 0.36, winH: (isDamaged ? 3.55 : 4.10) - 0.54, floors: 3, cols: 4,
                  roofSpec: { cxOff: 0, czOff: 0, w: 1.00, d: 0.68, yOff: (isDamaged ? 3.55 : 4.10) + 0.368, rimW: 1.66, rimD: 1.38, rimYOff: (isDamaged ? 3.55 : 4.10) + 0.036 }
                }
              : variant === 2
                ? {
                    cxOff: 0, czOff: 0, w: 1.68, d: 1.40, h: 3.25, yStart: 1.65, winH: 1.05, floors: 1, cols: 2,
                    roofSpec: { cxOff: 0, czOff: 0, w: 0.62, d: 0.94, yOff: 3.25 + 0.220, rimW: 1.62, rimD: 1.34, rimYOff: 3.25 + 0.348 }
                  }
                : {
                    cxOff: -0.12, czOff: -0.22, w: 1.42, d: 0.80, h: isDamaged ? 4.10 : 4.95, yStart: 0.34, winH: (isDamaged ? 4.10 : 4.95) - 0.52, floors: 4, cols: 3,
                    roofSpec: {
                      cxOff: -0.12, czOff: -0.22, w: 1.42, d: 0.80, yOff: (isDamaged ? 4.10 : 4.95) + 0.098,
                      wing2: { cxOff: -0.36, czOff: 0.28, w: 0.84, d: 0.74, yOff: (isDamaged ? 4.10 : 4.95) * 0.88 + 0.024 }
                    }
                  };
        if (archSpec) {
          facadeSpec.archSpec = archSpec;
        }
        buildings.push({
          key: `bldg:${gx},${gy}`,
          cutKey: `bldg_cut:${gx},${gy}`,
          winGlowKey: winGlowMb ? `bldg_glow:${gx},${gy}` : null,
          tileType: tType,
          gx,
          gy,
          wx: cx,
          wy: topY,
          wz: cz,
          fullHeight,
          variant,
          isDamaged,
          facadeSpec,
          archSpec,
          isEnterable,
          hasDoorway: isEnterable,
          hasInteriorPartitions: isEnterable,
          isBlockedCourtyard: !isEnterable,
          data: bMb.build(),
          cutawayData,
          winGlowData: winGlowMb ? winGlowMb.build() : null
        });
      } else if (tType === 'ruins') {
        if (tile.breachedWall) {
          // Step 4: RPG-breached wall/gate opening with clear passable center & grounded rubble apron (0 floating!)
          addBreachedOpening3D(solid, cx, groundY, cz, weather, rng, fireAnchors);
        } else {
          // Stage 5.15 Node 2.2: Clean urban ruins — fractured L-wall masonry cluster + bent-rebar slab + rubble scatter (0 street sandbags!)
          addRuinsCluster(solid, cx, groundY, cz, weather, rng, fireAnchors);
          const ruinSeed = (gx * 29 + gy * 43 + rngBase) >>> 0;
          solid.addBentRebarSlab3D(cx - 0.18, cz - 0.64, sampleGroundY, 0.14, ruinSeed ^ 0x55);
          solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, ruinSeed, 3, 1, 0, 0.72, 0.48);
          if ((ruinSeed % 4) === 0) {
            solid.addConcertinaWire3D(cx - 0.74, cz + 0.78, cx + 0.16, cz + 0.82, sampleGroundY, 4);
          }
        }
      } else if (tType === 'barricade') {
        // Stage 5.15 Node 2.2: Clean urban traversable heavy obstacle — waist-high weathered FBS concrete blocks + rebar slabs + outer hedgehogs (0 street sandbags!)
        const barSeed = (gx * 17 + gy * 29 + rngBase) >>> 0;
        addFbsBlock3D(solid, cx - 0.34, sampleGroundY(cx - 0.34, cz - 0.62), cz - 0.62, 0.06);
        addFbsBlock3D(solid, cx + 0.34, sampleGroundY(cx + 0.34, cz - 0.62), cz - 0.62, -0.08);
        solid.addBentRebarSlab3D(cx, cz - 0.44, sampleGroundY, 0.12, barSeed ^ 0x3d);
        addFbsBlock3D(solid, cx - 0.66, sampleGroundY(cx - 0.66, cz + 0.62), cz + 0.62, 0.24);
        addFbsBlock3D(solid, cx + 0.66, sampleGroundY(cx + 0.66, cz + 0.62), cz + 0.62, -0.24);
        addCzechHedgehog(solid, cx - 0.74, sampleGroundY(cx - 0.74, cz - 0.22), cz - 0.22, 0.35);
        addCzechHedgehog(solid, cx + 0.74, sampleGroundY(cx + 0.74, cz - 0.22), cz - 0.22, -0.40);
        solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, barSeed, 3, 0, -1, 0.74, 0.36);
        if ((barSeed % 2) === 0) {
          solid.addSpentAmmoPos3D(cx - 0.52, cz - 0.52, sampleGroundY, 0.35, barSeed ^ 0x77);
        }
      } else if (tType === 'forest') {
        const scorched = Boolean(tile.scorched || tile.damaged);
        addForestCluster(solid, foliage, cx, sampleGroundY, cz, weather, scorched, rng, Boolean(tile.felledTrees));
        if (isOpenSector && !tile.felledTrees) {
          // RC4.1 Steppe Windbreak Embankment: unmistakable shelterbelt earth berm + fallen timber barrier for armor!
          const bermCol = shadeCol(pal.dirt, 0.78);
          const logCol = [0.22, 0.16, 0.11];
          const rockCol = [0.31, 0.31, 0.29];
          solid.addBox(cx, groundY + 0.12, cz, 1.62, 0.24, 0.56, bermCol, { taperTopX: 0.78, taperTopZ: 0.48, rotY: (gx + gy) % 2 === 0 ? 0.12 : -0.14, spec: 0.06 });
          solid.addCylinder(cx - 0.18, groundY + 0.22, cz + 0.28, 0.055, 0.072, 1.38, 'x', 6, logCol, { rotY: 0.22, rotZ: 0.05, spec: 0.08 });
          solid.addCylinder(cx + 0.14, groundY + 0.20, cz - 0.26, 0.048, 0.064, 1.24, 'x', 6, shadeCol(logCol, 0.88), { rotY: -0.28, spec: 0.08 });
          solid.addSmoothEllipsoid(cx + 0.54, groundY + 0.12, cz + 0.38, 0.22, 0.14, 0.18, rockCol, { rings: 4, segs: 6, spec: 0.12 });
          solid.addSmoothEllipsoid(cx - 0.56, groundY + 0.11, cz - 0.34, 0.20, 0.13, 0.16, shadeCol(rockCol, 0.88), { rings: 4, segs: 6, spec: 0.12 });
        }
        if (!tile.felledTrees) {
          canopyObstacles.push({ gx, gy, wx: cx, wy: groundY, wz: cz, fullHeight: 1.85, tileType: 'forest' });
        }
      } else if (tType === 'trench') {
        addTrench3D(solid, cx, groundY, cz, pal);
        // RC4.5 Anti-Tank Trench & Berm (all maps incl. Bakhmut): raised earthwork parapet + steel Czech hedgehogs blocking vehicles
        solid.addBox(cx, groundY + 0.18, cz + 0.58, 1.68, 0.32, 0.34, shadeCol(pal.dirt, 0.76), { taperTopZ: 0.42, rotY: 0.18, spec: 0.06 });
        addCzechHedgehog(solid, cx - 0.62, sampleGroundY(cx - 0.62, cz + 0.54), cz + 0.54);
        addCzechHedgehog(solid, cx + 0.62, sampleGroundY(cx + 0.62, cz - 0.54), cz - 0.54);
        solid.addSpentAmmoPos3D(cx - 0.44, cz - 0.38, sampleGroundY, 0.25, (gx * 31 + gy * 19 + rngBase) >>> 0);
      } else if (tType === 'crater') {
        addCrater3D(solid, cx, groundY, cz, pal, null);
      } else if (tType === 'bunker') {
        addFieldBunker3D(solid, cx, groundY, cz);
        if (isOpenSector) {
          // RC4.1 Steppe Fortified Strongpoint: concrete dragon's teeth + frontal anti-tank hedgehogs
          const toothCol = [0.46, 0.46, 0.44];
          for (const txOff of [-0.66, -0.22, 0.22, 0.66]) {
            const tx = cx + txOff;
            const tz = cz + 0.78;
            const ty = sampleGroundY(tx, tz);
            solid.addBox(tx, ty + 0.18, tz, 0.26, 0.36, 0.26, toothCol, { taperTopX: 0.16, taperTopZ: 0.16, spec: 0.18 });
          }
          addCzechHedgehog(solid, cx - 0.76, sampleGroundY(cx - 0.76, cz - 0.64), cz - 0.64);
          addCzechHedgehog(solid, cx + 0.76, sampleGroundY(cx + 0.76, cz - 0.64), cz - 0.64);
        }
        canopyObstacles.push({ gx, gy, wx: cx, wy: groundY, wz: cz, fullHeight: 0.95, tileType: 'bunker' });
      } else if (tType === 'minefield') {
        // RC4.10: On Steppe Breakthrough (`free_battle`), never emit cluttering yellow/red decorative hazard flags!
        const mineVisible = !isOpenSector || tile.mineOwner === 'player' || (Array.isArray(tile.mineDetectedBy) && tile.mineDetectedBy.includes('player'));
        if (mineVisible) {
          // High-visibility 3D anti-tank mine cluster (5 TM-62 discs + crimson/amber fuse caps)
          const mineOffsets = [
            [-0.46, -0.34], [0.44, -0.28], [0.0, 0.04], [-0.38, 0.42], [0.48, 0.38]
          ];
          for (let m = 0; m < mineOffsets.length; m++) {
            const mx = cx + mineOffsets[m][0];
            const mz = cz + mineOffsets[m][1];
            const my = sampleGroundY(mx, mz);
            // Outer heavy steel/olive mine body
            solid.addCylinder(mx, my + 0.06, mz, 0.22, 0.24, 0.11, 'y', 8, [0.24, 0.28, 0.18], { spec: 0.20, heat: 0.35 });
            // Bright crimson-yellow fuse pressure plate so mines pop unmistakably on roads & grass!
            solid.addCylinder(mx, my + 0.13, mz, 0.11, 0.12, 0.05, 'y', 8, [0.96, 0.26, 0.16], { spec: 0.30, heat: 0.92 });
            solid.addCylinder(mx, my + 0.16, mz, 0.05, 0.05, 0.03, 'y', 6, [0.98, 0.84, 0.18], { spec: 0.40, heat: 0.96 });
          }
          if (!isOpenSector) {
            // Twin diagonal yellow-red hazard stakes with triangular warning flags (non-steppe maps only)
            for (const [sx, sz] of [[-0.78, -0.72], [0.78, 0.72]]) {
              const sy = sampleGroundY(cx + sx, cz + sz);
              solid.addCylinder(cx + sx, sy + 0.34, cz + sz, 0.032, 0.036, 0.68, 'y', 6, [0.94, 0.78, 0.14], { spec: 0.22, heat: 0.82 });
              solid.addBox(cx + sx + 0.14, sy + 0.58, cz + sz, 0.28, 0.18, 0.03, [0.95, 0.18, 0.14], { spec: 0.24, heat: 0.95 });
              decorativeFlagsCount++;
            }
          }
        }
      } else if (tType === 'grass') {
        if (!isOpenSector) {
          const adjWallL = isType(gx - 1, gy, ['building', 'urban_block', 'ruins']);
          const adjWallR = isType(gx + 1, gy, ['building', 'urban_block', 'ruins']);
          const adjWallU = isType(gx, gy - 1, ['building', 'urban_block', 'ruins']);
          const adjWallD = isType(gx, gy + 1, ['building', 'urban_block', 'ruins']);
          const isUrbanYard = adjWallL || adjWallR || adjWallU || adjWallD;
          const yardSeed = (gx * 23 + gy * 37 + rngBase) >>> 0;
          // Muddy armor/BTR turnout ruts extending from adjacent roadways onto dirt shoulders & courtyards
          if ((yardSeed % 2) === 0) {
            if (isType(gx - 1, gy, ['road'])) {
              addArmorTrackPair3D(solid, cx - S * 0.48, cz - 0.14, cx + 0.38, cz + 0.22, sampleGroundY, 0.025, 0.32, 0.086, true, false);
            } else if (isType(gx + 1, gy, ['road'])) {
              addArmorTrackPair3D(solid, cx + S * 0.48, cz + 0.12, cx - 0.36, cz - 0.20, sampleGroundY, 0.025, 0.32, 0.086, true, false);
            } else if (isType(gx, gy - 1, ['road'])) {
              addArmorTrackPair3D(solid, cx - 0.12, cz - S * 0.48, cx + 0.22, cz + 0.36, sampleGroundY, 0.025, 0.29, 0.078, false, false);
            } else if (isType(gx, gy + 1, ['road'])) {
              addArmorTrackPair3D(solid, cx + 0.14, cz + S * 0.48, cx - 0.20, cz - 0.36, sampleGroundY, 0.025, 0.29, 0.078, false, false);
            }
          }
          if (isUrbanYard) {
            // Cracked Soviet courtyard concrete slab seams + wall-edge rubble/brick grit
            solid.addGroundCracks3D(cx, cz, sampleGroundY, 0.022, yardSeed, 0.76, true);
            if (adjWallL) solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, yardSeed ^ 0x13, 5, -1, 0, 0.74, 0.46);
            if (adjWallR) solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, yardSeed ^ 0x29, 5, 1, 0, 0.74, 0.46);
            if (adjWallU) solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, yardSeed ^ 0x3b, 5, 0, -1, 0.74, 0.46);
            if (adjWallD) solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, yardSeed ^ 0x4f, 5, 0, 1, 0.74, 0.46);
            if ((yardSeed % 7) === 0) {
              const px = cx + (rng() - 0.5) * 0.48;
              const pz = cz + (rng() - 0.5) * 0.48;
              const rYard = 0.20 + rng() * 0.11;
              solid.addCylinder(px, sampleGroundY(px, pz) + 0.024, pz, rYard, rYard + 0.02, 0.006, 'y', 8, [0.062, 0.076, 0.092], { spec: 0.91, heat: 0.04 });
            } else if ((yardSeed % 5) === 0) {
              // Old weathered mortar impact pit in shelled urban courtyard
              solid.addOldMortarPit3D(cx + (rng() - 0.5) * 0.46, cz + (rng() - 0.5) * 0.46, sampleGroundY, yardSeed ^ 0x41, false);
            }
            if ((yardSeed % 6) === 1) {
              solid.addBentRebarSlab3D(cx + 0.68, cz - 0.68, sampleGroundY, (rng() - 0.5) * 2.0, yardSeed ^ 0x89);
            }
          }
        }
        if (isOpenSector && elev >= 2 && (gx + gy) % 2 === 0) {
          // Subtle limestone ridge outcrop on elevated steppe crests so elevation folds read cleanly
          const rx = cx + (rng() - 0.5) * 0.70;
          const rz = cz + (rng() - 0.5) * 0.70;
          const ry = sampleGroundY(rx, rz);
          solid.addSmoothEllipsoid(rx, ry + 0.09, rz, 0.28, 0.14, 0.22, [0.36, 0.36, 0.33], { rings: 4, segs: 6, spec: 0.14 });
        }
        if (weather === 'mud_thaw' && rng() < 0.22) {
          const px = cx + (rng() - 0.5) * 0.85;
          const pz = cz + (rng() - 0.5) * 0.85;
          solid.addCylinder(px, sampleGroundY(px, pz) + 0.018, pz, 0.24, 0.26, 0.01, 'y', 8, [0.12, 0.15, 0.18], { spec: 0.96, heat: 0.05 });
        } else if (rng() < 0.22) {
          // Sparse dry frontline scrub bush card on open steppe (adds organic depth!)
          const bx = cx + (rng() - 0.5) * 1.05;
          const bz = cz + (rng() - 0.5) * 1.05;
          const by = sampleGroundY(bx, bz);
          const col = shadeCol(pal.foliageTint, 0.78 + rng() * 0.22);
          const yaw = rng() * Math.PI;
          addFoliageCard(foliage, bx, by - 0.02, bz, 0.42, 0.28, yaw, 0.05, 0.51, 0.51, 0.99, 0.99, col);
          addFoliageCard(foliage, bx, by - 0.02, bz, 0.38, 0.26, yaw + 1.3, -0.04, 0.51, 0.51, 0.99, 0.99, shadeCol(col, 0.92));
        }
      }

      // Stage 5.15 Node 2.2: Field-Engineered Cover (`tile.hasSandbags`) — grounded U-shaped FBS concrete barrier blocks (0 street sandbags!)
      if (tile.hasSandbags) {
        const sbYaw = Number.isFinite(tile.sandbagYaw) ? tile.sandbagYaw : Math.PI * 0.5;
        const cY = Math.cos(sbYaw);
        const sY = Math.sin(sbYaw);
        const toW = (lx, lz) => [cx + lx * cY + lz * sY, cz - lx * sY + lz * cY];
        const [fCx, fCz] = toW(0.56, 0.0);
        addFbsBlock3D(solid, fCx, sampleGroundY(fCx, fCz), fCz, sbYaw + Math.PI * 0.5);
        const [wLx, wLz] = toW(0.32, -0.52);
        const [wRx, wRz] = toW(0.32,  0.52);
        addFbsBlock3D(solid, wLx, sampleGroundY(wLx, wLz), wLz, sbYaw + 0.25);
        addFbsBlock3D(solid, wRx, sampleGroundY(wRx, wRz), wRz, sbYaw - 0.25);
      }

      // Step 5: Friendly Anti-Personnel Field Mine (`tile.apMineOwner === 'player'` ONLY — strictly hidden from enemy!)
      if (tile.apMineOwner === 'player') {
        const mY = sampleGroundY(cx, cz);
        solid.addCylinder(cx, mY + 0.032, cz, 0.14, 0.16, 0.055, 'y', 8, [0.22, 0.29, 0.19], { spec: 0.22 });
        solid.addCylinder(cx, mY + 0.068, cz, 0.042, 0.048, 0.024, 'y', 6, [0.22, 0.92, 0.54], { spec: 0.35, heat: 0.85 });
        solid.addCylinder(cx + 0.20, mY + 0.10, cz - 0.16, 0.014, 0.016, 0.22, 'y', 5, [0.24, 0.88, 0.56], { spec: 0.30, heat: 0.78 });
      }
    }
  }

  // RC4.1 Continuous Terrain-Conforming Tactical Cell Grid for Steppe Breakthrough (`free_battle`):
  // Subdivided at every SUB=3 heightmap step so lines ride cleanly over rolling hills & dirt tracks with ZERO breaks!
  if (isOpenSector) {
    const gridColLine = [0.76, 0.86, 0.78];
    const gridAlpha = 0.28;
    const hw = 0.022;
    const gridYAt = (wx, wz) => {
      const gx0 = Math.max(0, Math.min(W - 1, Math.floor(wx / S)));
      const gy0 = Math.max(0, Math.min(H - 1, Math.floor(wz / S)));
      const t = state.grid[gy0]?.[gx0]?.type;
      const roadBoost = t === 'road' ? 0.068 : 0.022;
      return sampleGroundY(wx, wz) + roadBoost + 0.045;
    };
    // Vertical grid lines (along Z) at each tile boundary gx = 0..W
    for (let gx = 0; gx <= W; gx++) {
      const x = gx * S;
      for (let iz = 0; iz < NZ - 1; iz++) {
        const z0 = iz * step;
        const z1 = (iz + 1) * step;
        const y0 = gridYAt(x, z0);
        const y1 = gridYAt(x, z1);
        steppeGrid.addQuad(
          [x - hw, y0, z0],
          [x + hw, y0, z0],
          [x + hw, y1, z1],
          [x - hw, y1, z1],
          gridColLine,
          0,
          gridAlpha
        );
      }
    }
    // Horizontal grid lines (along X) at each tile boundary gy = 0..H
    for (let gy = 0; gy <= H; gy++) {
      const z = gy * S;
      for (let ix = 0; ix < NX - 1; ix++) {
        const x0 = ix * step;
        const x1 = (ix + 1) * step;
        const y0 = gridYAt(x0, z);
        const y1 = gridYAt(x1, z);
        steppeGrid.addQuad(
          [x0, y0, z + hw],
          [x1, y1, z + hw],
          [x1, y1, z - hw],
          [x0, y0, z - hw],
          gridColLine,
          0,
          gridAlpha
        );
      }
    }
  }

  // Static overhead sagging dark cables/guy-wires between neighboring urban facades at 2nd-3rd floor height
  // (baked directly into `solid` terrain batch: 0 new shaders, 0 extra draw calls, 0 GC in render()!)
  let overheadWireCount = 0;
  const wirePerchAnchors = [];
  if (!isOpenSector && buildings.length > 0) {
    const bldgByCoord = new Map();
    for (let bi = 0; bi < buildings.length; bi++) {
      const b = buildings[bi];
      bldgByCoord.set(`${b.gx},${b.gy}`, b);
    }
    const wireColDark = [0.042, 0.046, 0.054];
    const wireColSoot = [0.058, 0.060, 0.068];
    const addFacadeCatenary = (ax, ay, az, bx, by, bz, sag, rad, col) => {
      const segs = 5;
      for (let si = 0; si < segs; si++) {
        const t0 = si / segs;
        const t1 = (si + 1) / segs;
        const s0 = Math.sin(t0 * Math.PI) * sag;
        const s1 = Math.sin(t1 * Math.PI) * sag;
        const x0 = ax + (bx - ax) * t0;
        const y0 = ay + (by - ay) * t0 - s0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const y1 = ay + (by - ay) * t1 - s1;
        const z1 = az + (bz - az) * t1;
        const mx = (x0 + x1) * 0.5;
        const my = (y0 + y1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const segLen = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
        if (segLen < 0.04) continue;
        const pitch = Math.atan2(y1 - y0, Math.hypot(x1 - x0, z1 - z0));
        const wYaw = Math.atan2(-(z1 - z0), x1 - x0);
        solid.addCylinder(mx, my, mz, rad, rad, segLen + 0.015, 'x', 4, col, { rotY: wYaw, rotZ: pitch, spec: 0.14 });
      }
      if (wirePerchAnchors.length < 18 && Math.min(ay, by) - sag >= 1.95) {
        wirePerchAnchors.push({
          x: (ax + bx) * 0.5,
          y: (ay + by) * 0.5 - sag + 0.04,
          z: (az + bz) * 0.5,
          yaw: Math.atan2(-(bz - az), bx - ax) + Math.PI * 0.5
        });
      }
      overheadWireCount++;
    };
    const isStreetClear = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const t = state.grid[gy]?.[gx]?.type;
      return t === 'road' || t === 'grass' || t === 'ruins' || t === 'barricade' || t === 'crater';
    };
    const getBldgWallFaceXZ = (b, dirX, dirZ) => {
      const fs = b.facadeSpec || { cxOff: 0, czOff: 0, w: 1.60, d: 1.32 };
      const cx0 = b.wx + (fs.cxOff || 0);
      const cz0 = b.wz + (fs.czOff || 0);
      const hx = (fs.w || 1.60) * 0.5;
      const hz = (fs.d || 1.32) * 0.5;
      if (dirX !== 0) {
        return [cx0 + dirX * (hx - 0.01), cz0];
      }
      return [cx0, cz0 + dirZ * (hz - 0.01)];
    };
    const addAlleyWallSconce = (b, dirX, dirZ, isEmerg, isFlick) => {
      const mountY = b.wy + 2.42;
      // Seat wall bracket strictly flush into the building's exact facade wall (handles Variant 3 L-shape offsets -> 0 floating gap!)
      const [wallX, wallZ] = getBldgWallFaceXZ(b, dirX, dirZ);
      const lampX = wallX + dirX * 0.22;
      const lampZ = wallZ + dirZ * 0.22;
      solid.addBox(wallX, mountY, wallZ, 0.09, 0.14, 0.09, [0.18, 0.19, 0.21], { spec: 0.24 });
      solid.addCylinder((wallX + lampX) * 0.5, mountY + 0.02, (wallZ + lampZ) * 0.5, 0.015, 0.015, 0.24, dirX !== 0 ? 'x' : 'z', 5, [0.20, 0.21, 0.23], { spec: 0.26 });
      solid.addBeveledBox(lampX, mountY + 0.04, lampZ, 0.15, 0.05, 0.15, [0.15, 0.16, 0.18], 0.01, { spec: 0.28 });
      // Bake matte dark glass bulb globe so distant street corridors have 0 baked floating "star" dots;
      // active glow & downward cone are rendered dynamically within strict distance cutoff for intact lamps only!
      solid.addSmoothEllipsoid(lampX, mountY - 0.01, lampZ, 0.068, 0.044, 0.068, [0.24, 0.23, 0.22], { rings: 4, segs: 8, spec: 0.32, heat: 0.06 });
      if (streetLamps.length < 32) {
        streetLamps.push({
          id: streetLamps.length,
          x: lampX,
          y: mountY - 0.06,
          bulbY: mountY - 0.01,
          z: lampZ,
          wallX,
          wallZ,
          hostGx: b.gx,
          hostGy: b.gy,
          kind: isEmerg ? 'emergency' : 'sodium',
          flicker: isFlick,
          designatedFlicker: false,
          broken: false
        });
      }
    };
    const addBurningBarrel3D = (bx, by, bz) => {
      const drumCol = [0.16, 0.14, 0.13];
      const rustCol = [0.28, 0.16, 0.11];
      // Grounded 200L oil drum seated firmly into ground (bottom at by - 0.02 -> 0 floating!)
      solid.addCylinder(bx, by + 0.21, bz, 0.145, 0.150, 0.44, 'y', 8, drumCol, { spec: 0.24, heat: 0.52 });
      solid.addCylinder(bx, by + 0.14, bz, 0.154, 0.154, 0.024, 'y', 8, rustCol, { spec: 0.20 });
      solid.addCylinder(bx, by + 0.29, bz, 0.154, 0.154, 0.024, 'y', 8, rustCol, { spec: 0.20 });
      // Glowing incandescent coals inside barrel rim (auto-blooms via PBR_FRAG isHotFire!)
      solid.addCylinder(bx, by + 0.415, bz, 0.125, 0.115, 0.04, 'y', 7, [0.96, 0.42, 0.10], { spec: 0.18, heat: 0.94 });
      fireAnchors.push({ x: bx, y: by + 0.48, z: bz, intensity: 0.46, smoke: true, isBurnBarrel: true, isCraterCarWisp: true });
    };
    const addChemLight3D = (cxL, cyL, czL, yawL, isAmber = false) => {
      const col = isAmber ? [0.92, 0.54, 0.16] : [0.22, 0.88, 0.52];
      // Tiny grounded tactical glowstick (ХИС) resting flush on asphalt/curb (self-emissive via lampGlow, 0 extra lights!)
      solid.addCylinder(cxL, cyL + 0.011, czL, 0.009, 0.009, 0.095, 'x', 5, col, { rotY: yawL, spec: 0.93, heat: 0.992 });
    };
    let burnBarrelsPlaced = 0;
    let chemLightsPlaced = 0;
    let roofSmoldersPlaced = 0;
    for (let gy = 0; gy < H; gy++) {
      for (let gx = 0; gx < W; gx++) {
        if (!isStreetClear(gx, gy)) continue;
        const leftB = bldgByCoord.get(`${gx - 1},${gy}`);
        const rightB = bldgByCoord.get(`${gx + 1},${gy}`);
        const northB = bldgByCoord.get(`${gx},${gy - 1}`);
        const southB = bldgByCoord.get(`${gx},${gy + 1}`);
        const hash = (gx * 19 + gy * 31 + rngBase) >>> 0;
        // Compact wall-mounted sodium streetlamps & emergency sconces along dark urban facades & alleys
        if ((gx + gy) % 2 === 1 && streetLamps.length < 28) {
          const isEmerg = (hash % 6 === 0);
          const isFlick = (hash % 2 === 0);
          if (leftB) addAlleyWallSconce(leftB, 1, 0, isEmerg, isFlick);
          else if (rightB) addAlleyWallSconce(rightB, -1, 0, isEmerg, isFlick);
          else if (northB) addAlleyWallSconce(northB, 0, 1, isEmerg, isFlick);
          else if (southB) addAlleyWallSconce(southB, 0, -1, isEmerg, isFlick);
        }
        // 2-3 grounded burning oil drums tucked into side courtyards / alley curbs (0 unit overlap!)
        const tileCur = state.grid[gy]?.[gx];
        if (burnBarrelsPlaced < 3 && (leftB || rightB || northB || southB) && (tileCur?.type === 'ruins' || tileCur?.type === 'grass' || (tileCur?.type === 'road' && (hash % 13 === 2)))) {
          const bx = (gx + 0.5) * TILE_WORLD_SIZE + (leftB ? -0.78 : rightB ? 0.78 : 0.76);
          const bz = (gy + 0.5) * TILE_WORLD_SIZE + (northB ? -0.76 : southB ? 0.76 : -0.74);
          addBurningBarrel3D(bx, sampleGroundY(bx, bz), bz);
          burnBarrelsPlaced++;
        }
        // Rare muted tactical chem-lights (ХИС) marking key alley entrances & side passages
        if (chemLightsPlaced < 6 && (leftB || rightB) && (hash % 11 === 3)) {
          const kx = (gx + 0.5) * TILE_WORLD_SIZE + (leftB ? -0.72 : 0.72);
          const kz = (gy + 0.5) * TILE_WORLD_SIZE + ((hash % 3) - 1) * 0.22;
          addChemLight3D(kx, sampleGroundY(kx, kz) + (tileCur?.type === 'road' ? 0.068 : 0.008), kz, (hash % 7) * 0.45, (chemLightsPlaced % 3) === 2);
          chemLightsPlaced++;
        }
        // Across-alley East-West facade span (2nd-3rd floor anchor height synced to exact facade planes)
        if (leftB && rightB && (hash % 3 !== 0)) {
          const maxH = Math.min(leftB.fullHeight || 3.6, rightB.fullHeight || 3.6);
          const baseAnchorY = Math.max(2.85, Math.min(4.40, maxH * 0.64));
          const [x0, zLBase] = getBldgWallFaceXZ(leftB, 1, 0);
          const [x1, zRBase] = getBldgWallFaceXZ(rightB, -1, 0);
          const strands = (hash % 2 === 0) ? 2 : 3;
          for (let st = 0; st < strands; st++) {
            const zOff = (st - (strands - 1) * 0.5) * 0.28 + ((hash % 7) - 3) * 0.03;
            const y0 = leftB.wy + baseAnchorY - st * 0.14;
            const y1 = rightB.wy + baseAnchorY - (strands - 1 - st) * 0.12;
            const sag = 0.28 + st * 0.08 + ((hash + st) % 3) * 0.04;
            addFacadeCatenary(x0, y0, zLBase + zOff, x1, y1, zRBase - zOff * 0.45, sag, st === 0 ? 0.012 : 0.009, st === 0 ? wireColDark : wireColSoot);
          }
        }
        // Across-alley North-South facade span (2nd-3rd floor anchor height synced to exact facade planes)
        if (northB && southB && (hash % 3 !== 1)) {
          const maxH = Math.min(northB.fullHeight || 3.6, southB.fullHeight || 3.6);
          const baseAnchorY = Math.max(2.85, Math.min(4.35, maxH * 0.63));
          const [xNBase, z0] = getBldgWallFaceXZ(northB, 0, 1);
          const [xSBase, z1] = getBldgWallFaceXZ(southB, 0, -1);
          const strands = (hash % 2 === 1) ? 2 : 3;
          for (let st = 0; st < strands; st++) {
            const xOff = (st - (strands - 1) * 0.5) * 0.28 + ((hash % 5) - 2) * 0.04;
            const y0 = northB.wy + baseAnchorY - st * 0.13;
            const y1 = southB.wy + baseAnchorY - (strands - 1 - st) * 0.11;
            const sag = 0.28 + st * 0.075 + ((hash + st) % 3) * 0.04;
            addFacadeCatenary(xNBase + xOff, y0, z0, xSBase - xOff * 0.45, y1, z1, sag, st === 0 ? 0.012 : 0.009, st === 0 ? wireColDark : wireColSoot);
          }
        }
        // Occasional diagonal corner-to-corner overhead guy-wire across open intersections
        if (!leftB && !rightB && (hash % 4 === 0)) {
          const nwB = bldgByCoord.get(`${gx - 1},${gy - 1}`);
          const seB = bldgByCoord.get(`${gx + 1},${gy + 1}`);
          if (nwB && seB) {
            const maxH = Math.min(nwB.fullHeight || 3.2, seB.fullHeight || 3.2);
            const hAnchor = Math.max(2.50, Math.min(3.75, maxH * 0.68));
            addFacadeCatenary(nwB.wx + 0.66, nwB.wy + hAnchor, nwB.wz + 0.62, seB.wx - 0.66, seB.wy + hAnchor - 0.10, seB.wz - 0.62, 0.42, 0.011, wireColDark);
          }
        }
      }
    }
    // Keep rooftops free of high-altitude ember dots so distant building silhouettes stay clean against the night sky
  }

  // Charred leafless dead tree trunks on map outskirts (strictly rooted below groundY, zero foliage cards!)
  let charredTreesPlaced = 0;
  const charCol = [0.11, 0.10, 0.095];
  for (let gy = 0; gy < H && charredTreesPlaced < 8; gy++) {
    for (let gx = 0; gx < W && charredTreesPlaced < 8; gx++) {
      if (gx > 1 && gx < W - 2 && gy > 1 && gy < H - 2) continue;
      const tCur = state.grid[gy]?.[gx]?.type;
      if (tCur !== 'grass' && tCur !== 'ruins' && tCur !== 'crater') continue;
      const th = (gx * 23 + gy * 37 + rngBase) >>> 0;
      if ((th % 4) !== 0) continue;
      const tx = (gx + 0.5) * TILE_WORLD_SIZE + ((th % 5) - 2) * 0.22;
      const tz = (gy + 0.5) * TILE_WORLD_SIZE + (((th >> 3) % 5) - 2) * 0.22;
      const ty = sampleGroundY(tx, tz);
      const hT = 1.45 + (th % 5) * 0.18;
      // Grounded gnarled burnt trunk rooted -0.08 below groundY
      solid.addCylinder(tx, ty + hT * 0.48 - 0.08, tz, 0.032, 0.072, hT, 'y', 6, charCol, { rotZ: ((th % 3) - 1) * 0.09, spec: 0.06 });
      // 2-3 snapped skeletal bare branches (zero leaves!)
      solid.addCylinder(tx + 0.14, ty + hT * 0.62, tz + 0.04, 0.012, 0.026, 0.52, 'y', 5, charCol, { rotZ: -0.78, rotY: 0.4, spec: 0.06 });
      solid.addCylinder(tx - 0.13, ty + hT * 0.74, tz - 0.05, 0.010, 0.022, 0.44, 'y', 5, charCol, { rotZ: 0.84, rotY: -0.6, spec: 0.06 });
      solid.addCylinder(tx + 0.03, ty + hT * 0.86, tz - 0.11, 0.008, 0.018, 0.34, 'y', 4, charCol, { rotX: -0.72, spec: 0.06 });
      charredTreesPlaced++;
    }
  }

  // Keep burn barrels (up to 3) + broken-window/roof smolders (up to 7) + crater/burnt-car wisps (up to 5) + glow anchors (up to 8)
  const burnBarrelWisps = fireAnchors.filter((f) => f && f.isBurnBarrel).slice(0, 3);
  const ambientWisps = fireAnchors.filter((f) => f && f.isWindowSmolder).slice(0, 7);
  const ambientGroundWisps = fireAnchors.filter((f) => f && f.isCraterCarWisp && !f.isBurnBarrel).slice(0, 4);
  const ambientGlows = fireAnchors.filter((f) => f && !f.smoke && (f.isEmergencyWindow || !f.isWindowSmolder)).slice(0, 8);
    // Stage 3: Deterministically ensure 1 curb-tucked burning car, 1 roadside red flare, and 3 static artillery craters with grounded rim debris!
    let stage3RedFlare = null;
    const stage3StaticCraters = [];
    if (!isOpenSector && stage3RoadCandidates.length > 0) {
      const centerX = W * 0.5;
      const centerY = H * 0.5;
      stage3RoadCandidates.sort((a, b) =>
        Math.hypot(a.gx - centerX, a.gy - centerY) - Math.hypot(b.gx - centerX, b.gy - centerY)
      );
      if (!stage3BurningCar) {
        const bcCand = stage3RoadCandidates.find((c) => !c.isIntersection) || stage3RoadCandidates[0];
        const carYaw = bcCand.horiz ? 0.06 : Math.PI * 0.5 + 0.06;
        const wx = bcCand.horiz ? bcCand.cx + 0.08 : bcCand.cx + 0.84;
        const wz = bcCand.horiz ? bcCand.cz + 0.84 : bcCand.cz + 0.08;
        const wy = sampleGroundY(wx, wz);
        addBurntCar3D(solid, wx, wy, wz, carYaw);
        vehicleObstacles.push({ gx: bcCand.gx, gy: bcCand.gy, wx, wz, radius: 0.56, halfL: 0.52, halfW: 0.25, yaw: carYaw });
        stage3BurningCar = { gx: bcCand.gx, gy: bcCand.gy, x: wx, y: wy, z: wz, yaw: carYaw };
      }
      const flareCand = stage3RoadCandidates.find(
        (c) => Math.hypot(c.gx - stage3BurningCar.gx, c.gy - stage3BurningCar.gy) >= 3.2
      ) || stage3RoadCandidates[Math.min(2, stage3RoadCandidates.length - 1)];
      if (flareCand) {
        const fx = flareCand.horiz ? flareCand.cx - 0.16 : flareCand.cx - 0.78;
        const fz = flareCand.horiz ? flareCand.cz - 0.78 : flareCand.cz - 0.16;
        const fy = sampleGroundY(fx, fz);
        // Small metallic signal flare tube resting angled on the roadside curb (0 floating!)
        solid.addCylinder(fx, fy + 0.032, fz, 0.022, 0.022, 0.16, 'x', 6, [0.58, 0.16, 0.14], { rotZ: 0.18, rotY: 0.42, spec: 0.35, heat: 0.45 });
        stage3RedFlare = { gx: flareCand.gx, gy: flareCand.gy, x: fx, y: fy, z: fz };
      }
      for (let ci = 0; ci < stage3RoadCandidates.length && stage3StaticCraters.length < 3; ci++) {
        const cc = stage3RoadCandidates[ci];
        if (stage3BurningCar && cc.gx === stage3BurningCar.gx && cc.gy === stage3BurningCar.gy) continue;
        if (stage3RedFlare && cc.gx === stage3RedFlare.gx && cc.gy === stage3RedFlare.gy) continue;
        if (stage3StaticCraters.some((prev) => Math.hypot(prev.gx - cc.gx, prev.gy - cc.gy) < 2.8)) continue;
        const ox = cc.horiz ? 0.12 : -0.26;
        const oz = cc.horiz ? -0.26 : 0.12;
        const sx = cc.cx + ox;
        const sz = cc.cz + oz;
        const sy = sampleGroundY(sx, sz);
        // 3 small grounded angular concrete/asphalt chunks resting flush around the static crater rim (floatingObjectsCount = 0!)
        for (let di = 0; di < 3; di++) {
          const ang = di * 2.094 + ((cc.gx * 7 + cc.gy * 11) % 5) * 0.31;
          const rr = 0.44 + (di % 2) * 0.10;
          const dx = sx + Math.cos(ang) * rr;
          const dz = sz + Math.sin(ang) * rr;
          const dy = sampleGroundY(dx, dz);
          solid.addBox(dx, dy + 0.034, dz, 0.11, 0.048, 0.085, [0.26, 0.26, 0.25], {
            taperTopX: 0.65, taperTopZ: 0.58, rotY: ang * 0.7, spec: 0.12
          });
        }
        stage3StaticCraters.push({ gx: cc.gx, gy: cc.gy, x: sx, y: sy, z: sz, onRoad: true });
      }
    }

  // Stage 5 Node 1B: Dedicated single static cached VBO (`prop:streetWires`) for thin sagging overhead wires
  // between neighboring standing streetlamp poles (6-segment catenary, strictly anchored to pole insulators -> 0 floating ends, 0 GC!).
  let wireSpansCount = 0;
  let floatingWiresCount = 0;
  if (standingPoles.length >= 2) {
    const wireColA = [0.056, 0.064, 0.074];
    const wireColB = [0.068, 0.075, 0.086];
    const isSpanBlocked = (ax, ay, bx, by) => {
      const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
      for (let s = 1; s < steps; s++) {
        const mx = Math.round(ax + ((bx - ax) * s) / steps);
        const my = Math.round(ay + ((by - ay) * s) / steps);
        if (isType(mx, my, ['building', 'urban_block'])) return true;
      }
      return false;
    };
    const emitPoleCatenarySpan = (pA, pB, isHoriz) => {
      const dist = Math.hypot(pB.px - pA.px, pB.pz - pA.pz);
      if (dist < 1.2 || dist > TILE_WORLD_SIZE * 4.5) return;
      // Gentle natural catenary sag (0.24..0.30m) keeping lowest wire point >= 2.26m (strictly above SquadCam eye height <= 1.88m!)
      const sag = Math.min(0.32, Math.max(0.20, dist * 0.062));
      const segs = 6;
      const offs = [-0.18, 0.18];
      for (let oi = 0; oi < offs.length; oi++) {
        const off = offs[oi];
        const oxA = pA.alongX ? 0 : off;
        const ozA = pA.alongX ? off : 0;
        const oxB = pB.alongX ? 0 : off;
        const ozB = pB.alongX ? off : 0;
        const xStart = pA.px + oxA;
        const yStart = pA.insulatorY;
        const zStart = pA.pz + ozA;
        const xEnd = pB.px + oxB;
        const yEnd = pB.insulatorY;
        const zEnd = pB.pz + ozB;
        // Strict endpoint-to-pole insulator verification (floatingWiresCount must remain 0!)
        const startAnchorErr = Math.abs(yStart - (pA.py + 2.60)) + Math.hypot(xStart - (pA.px + oxA), zStart - (pA.pz + ozA));
        const endAnchorErr = Math.abs(yEnd - (pB.py + 2.60)) + Math.hypot(xEnd - (pB.px + oxB), zEnd - (pB.pz + ozB));
        if (startAnchorErr > 0.01 || endAnchorErr > 0.01) floatingWiresCount++;
        const col = oi === 0 ? wireColA : wireColB;
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const sag0 = Math.sin(t0 * Math.PI) * sag;
          const sag1 = Math.sin(t1 * Math.PI) * sag;
          const ax = xStart + (xEnd - xStart) * t0;
          const ay = yStart + (yEnd - yStart) * t0 - sag0;
          const az = zStart + (zEnd - zStart) * t0;
          const bx = xStart + (xEnd - xStart) * t1;
          const by = yStart + (yEnd - yStart) * t1 - sag1;
          const bz = zStart + (zEnd - zStart) * t1;
          const mx = (ax + bx) * 0.5;
          const my = (ay + by) * 0.5;
          const mz = (az + bz) * 0.5;
          const segLen = Math.hypot(bx - ax, by - ay, bz - az);
          if (segLen < 0.02) continue;
          const pitch = Math.atan2(by - ay, Math.hypot(bx - ax, bz - az));
          const wYaw = Math.atan2(-(bz - az), bx - ax);
          streetWiresMb.addCylinder(mx, my, mz, 0.0085, 0.0085, segLen + 0.012, 'x', 4, col, { rotY: wYaw, rotZ: pitch, spec: 0.16 });
        }
      }
      wireSpansCount++;
    };

    for (let i = 0; i < standingPoles.length; i++) {
      const pA = standingPoles[i];
      // Connect to nearest standing neighbor along +X (same street row, <= 4 tiles)
      let bestX = null;
      let bestDx = 999;
      // Connect to nearest standing neighbor along +Z (same street col, <= 4 tiles)
      let bestZ = null;
      let bestDz = 999;
      for (let j = 0; j < standingPoles.length; j++) {
        if (i === j) continue;
        const pB = standingPoles[j];
        if (pB.gy === pA.gy && pB.gx > pA.gx && pB.gx - pA.gx <= 4 && pB.gx - pA.gx < bestDx) {
          if (!isSpanBlocked(pA.gx, pA.gy, pB.gx, pB.gy)) {
            bestDx = pB.gx - pA.gx;
            bestX = pB;
          }
        }
        if (pB.gx === pA.gx && pB.gy > pA.gy && pB.gy - pA.gy <= 4 && pB.gy - pA.gy < bestDz) {
          if (!isSpanBlocked(pA.gx, pA.gy, pB.gx, pB.gy)) {
            bestDz = pB.gy - pA.gy;
            bestZ = pB;
          }
        }
      }
      if (bestX) emitPoleCatenarySpan(pA, bestX, true);
      if (bestZ) emitPoleCatenarySpan(pA, bestZ, false);
    }
  }

    return {
    solid: solid.build(),
    streetWires: streetWiresMb.build(),
    snowRim: snowRim.build(),
    water: water.build(),
    foliage: foliage.build(),
    steppeGrid: steppeGrid.build(),
    sampleGroundY,
    buildings,
    canopyObstacles,
    vehicleObstacles,
    wirePerchAnchors,
    streetLamps,
    streetPoles,
    danglingCables,
    stage3Anchors: {
      burningCar: stage3BurningCar,
      redFlare: stage3RedFlare,
      staticCraters: stage3StaticCraters,
      warmUpperWindows
    },
    fireAnchors: [...burnBarrelWisps, ...ambientWisps, ...ambientGroundWisps, ...ambientGlows],
    terrainVisualMeta: {
      scenarioId: state.scenarioId || '',
      isOpenSector,
      urbanRoadMarkings: !isOpenSector,
      roadStyle: isOpenSector ? 'steppe_dirt' : 'urban_asphalt',
      buildingStyle: isOpenSector ? 'steppe_rural' : 'urban_city',
      maxBuildingFloors: maxBuildingFloorsObserved,
      hasContinuousSteppeGrid: isOpenSector,
      decorativeFlagsCount,
      overheadWireCount,
      wireSpansCount,
      floatingWiresCount,
      facadeArtifactPatchesCount: 0,
      streetLampCount: streetLamps.length,
      streetPoleCount: streetPoles.length,
      streetSandbagPropCount: 0,
      tramRailTiles,
      deepCraterTiles,
      checkpointLandmarks,
      windowSmolderCount: ambientWisps.length
    }
  };
}

/**
 * Exact rooftop anchor for garrison sandbags/camo net strictly matching addBuildingVariant()
 * flat roof decks & footprints across all 4 variants (intact & damaged) + ruins.
 * Guaranteed 100% seated flush on the solid roof slab — ZERO floating blocks!
 */
export function getBuildingGarrisonAnchor3D(tile, gx = 0, gy = 0, scenarioId = '') {
  if (!tile || tile.type === 'ruins') {
    return { y: 0.12, ox: -0.14, oz: -0.06, scale: 0.72 };
  }
  const variant = ((gx * 7 + gy * 13 + (tile.variant || 0)) % 4 + 4) % 4;
  const isDamaged = Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
  if (scenarioId === 'free_battle') {
    if (variant === 0) return { y: (isDamaged ? 1.14 : 1.30) + 0.34, ox: -0.12, oz: 0.0, scale: 0.62 };
    if (variant === 1) return { y: (isDamaged ? 2.05 : 2.38) + 0.32, ox: 0.10, oz: 0.0, scale: 0.64 };
    if (variant === 2) return { y: (isDamaged ? 1.30 : 1.48) + 0.30, ox: 0.0, oz: 0.0, scale: 0.64 };
    return { y: (isDamaged ? 1.20 : 1.36) + 0.28, ox: -0.14, oz: -0.16, scale: 0.62 };
  }
  if (variant === 0) {
    // 5-story panel block: roof parapet slab top = h + 0.125, clear flat deck on right-rear (+0.22, -0.22)
    const h = isDamaged ? 4.95 : 6.10;
    return { y: h + 0.125, ox: 0.22, oz: -0.22, scale: 0.74 };
  }
  if (variant === 1) {
    // 3-story brick block: broad flat-topped mansard deck at y = h + 0.35
    const h = isDamaged ? 3.55 : 4.10;
    return { y: h + 0.35, ox: -0.10, oz: 0.02, scale: 0.70 };
  }
  if (variant === 2) {
    // Industrial workshop: solid flat concrete center roof platform at y = h + 0.20
    const h = 3.25;
    return { y: h + 0.20, ox: 0.0, oz: 0.02, scale: 0.70 };
  }
  // Variant 3 4-story L-shaped quarter: main wing parapet top = h + 0.08 centered at (-0.12, -0.22)
  const h = isDamaged ? 4.10 : 4.95;
  return { y: h + 0.08, ox: -0.12, oz: -0.22, scale: 0.72 };
}

/**
 * Compact parapet-scale 3D Garrison Emplacement seated flush on rooftop slab (local y = 0 = roof!):
 * Muted grey-olive sandbags matching window proportions, sagging dark-olive camo net, twin LMGs,
 * and compact faction pennant kept strictly inside the roof footprint (x in [-0.22..+0.22], z in [-0.15..+0.19]).
 */
export function buildGarrison3DMesh(isPlayer = true, isRuins = false) {
  const mb = new MeshBuilder3D();
  const netCol = [0.17, 0.22, 0.14];
  const concCol = [0.32, 0.33, 0.33];
  const concDark = [0.24, 0.25, 0.25];
  // Low-profile weathered concrete L-parapet only (0 sandbags, 0 glowing neon rooftop rectangle pads/rims!)
  mb.addBeveledBox(0.0, 0.042, 0.25, 0.48, 0.084, 0.065, concCol, 0.010, { sideBotCol: concDark, spec: 0.12 });
  mb.addBeveledBox(-0.22, 0.038, 0.02, 0.062, 0.076, 0.34, concCol, 0.010, { sideBotCol: concDark, spec: 0.12 });
  const canopyH = isRuins ? 0.14 : 0.15;
  for (const [px, pz] of [[-0.17, -0.11], [0.17, -0.11], [-0.17, 0.11], [0.17, 0.11]]) {
    mb.addCylinder(px, canopyH * 0.5, pz, 0.008, 0.008, canopyH, 'y', 5, [0.18, 0.17, 0.15]);
  }
  // Naturally sagging two-plane dark-olive camouflage net over firing slit
  mb.addBox(-0.08, canopyH, 0.0, 0.21, 0.018, 0.26, netCol, { rotZ: -0.09, spec: 0.06, heat: 0.10 });
  mb.addBox( 0.08, canopyH, 0.0, 0.21, 0.018, 0.26, shadeCol(netCol, 0.92), { rotZ: 0.09, spec: 0.06, heat: 0.10 });
  return mb.build();
}

export function buildTileOverlayQuad(cx, topY, cz, size, col, patternMode = 0, fillAlpha = 0.24, borderAlpha = 0.85, sampleYFn = null, borderWidth = 0.085, flatExactY = false) {
  const mb = new MeshBuilder3D();
  const h = flatExactY ? Math.min(0.96, size * 0.5) : (size * 0.47);
  const yAt = sampleYFn
    ? (wx, wz, extra = 0) => sampleYFn(wx, wz) + extra
    : flatExactY
      ? (_wx, _wz, extra = 0) => topY + extra
      : (_wx, _wz, extra = 0) => topY + 0.052 + extra;
  if (fillAlpha > 0.01) {
    if (sampleYFn && !flatExactY) {
      // 2x2 terrain-conforming sub-quads so sloped steppe hills NEVER poke through tile overlays!
      const xs = [cx - h, cx, cx + h];
      const zs = [cz - h, cz, cz + h];
      for (let iz = 0; iz < 2; iz++) {
        for (let ix = 0; ix < 2; ix++) {
          const x0 = xs[ix], x1 = xs[ix + 1];
          const z0 = zs[iz], z1 = zs[iz + 1];
          mb.addQuad(
            [x0, yAt(x0, z1, 0.0), z1],
            [x1, yAt(x1, z1, 0.0), z1],
            [x1, yAt(x1, z0, 0.0), z0],
            [x0, yAt(x0, z0, 0.0), z0],
            col,
            patternMode,
            fillAlpha
          );
        }
      }
    } else {
      const y = flatExactY ? topY : (topY + 0.052);
      mb.addQuad(
        [cx - h, y, cz + h], [cx + h, y, cz + h], [cx + h, y, cz - h], [cx - h, y, cz - h],
        col,
        patternMode,
        fillAlpha
      );
    }
  }
  if (borderAlpha > 0.01) {
    const bw = borderWidth || 0.085;
    const h2 = flatExactY ? h : Math.min(0.96, h + 0.02);
    const addEdge = (x0, z0, x1, z1) => {
      if (sampleYFn && !flatExactY) {
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const horiz = Math.abs(x1 - x0) > Math.abs(z1 - z0);
        if (horiz) {
          mb.addQuad(
            [x0, yAt(x0, z1, 0.014), z1], [mx, yAt(mx, z1, 0.014), z1],
            [mx, yAt(mx, z0, 0.014), z0], [x0, yAt(x0, z0, 0.014), z0],
            col, patternMode === 1 ? 1 : 0, borderAlpha
          );
          mb.addQuad(
            [mx, yAt(mx, z1, 0.014), z1], [x1, yAt(x1, z1, 0.014), z1],
            [x1, yAt(x1, z0, 0.014), z0], [mx, yAt(mx, z0, 0.014), z0],
            col, patternMode === 1 ? 1 : 0, borderAlpha
          );
        } else {
          mb.addQuad(
            [x0, yAt(x0, mz, 0.014), mz], [x1, yAt(x1, mz, 0.014), mz],
            [x1, yAt(x1, z0, 0.014), z0], [x0, yAt(x0, z0, 0.014), z0],
            col, patternMode === 1 ? 1 : 0, borderAlpha
          );
          mb.addQuad(
            [x0, yAt(x0, z1, 0.014), z1], [x1, yAt(x1, z1, 0.014), z1],
            [x1, yAt(x1, mz, 0.014), mz], [x0, yAt(x0, mz, 0.014), mz],
            col, patternMode === 1 ? 1 : 0, borderAlpha
          );
        }
      } else {
        const yb = flatExactY ? (topY + 0.002) : (topY + 0.064);
        mb.addQuad([x0, yb, z1], [x1, yb, z1], [x1, yb, z0], [x0, yb, z0], col, patternMode === 1 ? 1 : 0, borderAlpha);
      }
    };
    // Clean non-overlapping mitered contour corners strictly inside [-h2, +h2]
    addEdge(cx - h2, cz - h2, cx + h2, cz - h2 + bw);
    addEdge(cx - h2, cz + h2 - bw, cx + h2, cz + h2);
    addEdge(cx - h2, cz - h2 + bw, cx - h2 + bw, cz + h2 - bw);
    addEdge(cx + h2 - bw, cz - h2 + bw, cx + h2, cz + h2 - bw);
  }
  return mb;
}

/**
 * Stage 5.3 Node 1A (Variant D): Flat tactical ground cell highlight for live enemies in valid weapon range & LOS.
 * Renders strictly flat geometric quads (patternMode=0, ZERO fire/smoke/glow, ZERO new shaders, ZERO GC in render()):
 *  - muted-red diagonal 45-degree hatch stripes clipped cleanly inside the square cell;
 *  - thin crisp red cell perimeter;
 *  - 4 compact amber L-corners at the cell corners.
 */
export function buildTargetHatchTileQuad(cx, topY, cz, size, sampleYFn = null) {
  const mb = new MeshBuilder3D();
  const h = size * 0.47;
  const yAt = sampleYFn
    ? (wx, wz, extra = 0) => sampleYFn(wx, wz) + extra
    : (_wx, _wz, extra = 0) => topY + 0.052 + extra;

  const washCol = [0.74, 0.14, 0.13];
  const hatchCol = [0.88, 0.19, 0.16];
  const borderCol = [0.92, 0.20, 0.17];
  // Stage 5.7 Node 1.3: Unified matte crimson-red enemy ground language (zero yellow/amber contours!)
  const cornerCol = [0.94, 0.19, 0.17];

  // 1. Subtle flat muted-red base tint inside square cell
  mb.addQuad(
    [cx - h, yAt(cx - h, cz + h, 0.0), cz + h],
    [cx + h, yAt(cx + h, cz + h, 0.0), cz + h],
    [cx + h, yAt(cx + h, cz - h, 0.0), cz - h],
    [cx - h, yAt(cx - h, cz - h, 0.0), cz - h],
    washCol,
    0,
    0.16
  );

  // 2. Crisp flat 45-degree diagonal muted-red hatch stripes clipped inside the cell
  const hIn = h - 0.036;
  const step = Math.max(0.32, hIn * 0.44);
  const halfW = 0.046 * 0.70710678;
  for (let c = -hIn * 1.65; c <= hIn * 1.65 + 1e-4; c += step) {
    const uMin = Math.max(-hIn, c - hIn);
    const uMax = Math.min(hIn, c + hIn);
    if (uMax - uMin < 0.09) continue;
    const v0 = c - uMin;
    const v1 = c - uMax;
    const cl = (v) => (v < -hIn ? -hIn : (v > hIn ? hIn : v));
    const ax = cx + cl(uMin - halfW), az = cz + cl(v0 - halfW);
    const bx = cx + cl(uMin + halfW), bz = cz + cl(v0 + halfW);
    const cxp = cx + cl(uMax + halfW), czp = cz + cl(v1 + halfW);
    const dx = cx + cl(uMax - halfW), dz = cz + cl(v1 - halfW);
    mb.addQuad(
      [ax, yAt(ax, az, 0.005), az],
      [bx, yAt(bx, bz, 0.005), bz],
      [cxp, yAt(cxp, czp, 0.005), czp],
      [dx, yAt(dx, dz, 0.005), dz],
      hatchCol,
      0,
      0.56
    );
  }

  // 3. Thin crisp red cell perimeter (non-overlapping mitered edges)
  const bw = 0.062;
  const h2 = h + 0.018;
  const addRect = (x0, z0, x1, z1, col, alpha, extraY) => {
    mb.addQuad(
      [x0, yAt(x0, z1, extraY), z1],
      [x1, yAt(x1, z1, extraY), z1],
      [x1, yAt(x1, z0, extraY), z0],
      [x0, yAt(x0, z0, extraY), z0],
      col,
      0,
      alpha
    );
  };
  addRect(cx - h2, cz - h2, cx + h2, cz - h2 + bw, borderCol, 0.94, 0.010);
  addRect(cx - h2, cz + h2 - bw, cx + h2, cz + h2, borderCol, 0.94, 0.010);
  addRect(cx - h2, cz - h2 + bw, cx - h2 + bw, cz + h2 - bw, borderCol, 0.94, 0.010);
  addRect(cx + h2 - bw, cz - h2 + bw, cx + h2, cz + h2 - bw, borderCol, 0.94, 0.010);

  // 4. 4 compact crisp amber L-brackets at the cell corners
  const armLen = Math.min(0.38, h2 * 0.42);
  const armW = 0.095;
  const cOut = h2 + 0.016;
  // Top-left (-X, -Z)
  addRect(cx - cOut, cz - cOut, cx - cOut + armLen, cz - cOut + armW, cornerCol, 0.98, 0.014);
  addRect(cx - cOut, cz - cOut + armW, cx - cOut + armW, cz - cOut + armLen, cornerCol, 0.98, 0.014);
  // Top-right (+X, -Z)
  addRect(cx + cOut - armLen, cz - cOut, cx + cOut, cz - cOut + armW, cornerCol, 0.98, 0.014);
  addRect(cx + cOut - armW, cz - cOut + armW, cx + cOut, cz - cOut + armLen, cornerCol, 0.98, 0.014);
  // Bottom-left (-X, +Z)
  addRect(cx - cOut, cz + cOut - armW, cx - cOut + armLen, cz + cOut, cornerCol, 0.98, 0.014);
  addRect(cx - cOut, cz + cOut - armLen, cx - cOut + armW, cz + cOut - armW, cornerCol, 0.98, 0.014);
  // Bottom-right (+X, +Z)
  addRect(cx + cOut - armLen, cz + cOut - armW, cx + cOut, cz + cOut, cornerCol, 0.98, 0.014);
  addRect(cx + cOut - armW, cz + cOut - armLen, cx + cOut, cz + cOut - armW, cornerCol, 0.98, 0.014);

  return mb;
}

/**
 * Stage 5.5 Node 2C: Flat Variant D approach ground hatch strip flush on the street asphalt edge
 * directly in front of an in-range ambush building's street facade (faceDx, faceDz).
 * Diagonal muted-red hatch + crisp red perimeter + 4 amber corner L-brackets (reuses ov:attackTargets, 0 new shaders!).
 */
export function buildAmbushApproachHatchStrip(cx, topY, cz, faceDx, faceDz, spanLen = 1.76, stripDepth = 0.58, sampleYFn = null) {
  const mb = new MeshBuilder3D();
  const isZFace = Math.abs(faceDz) > Math.abs(faceDx);
  const hx = (isZFace ? spanLen : stripDepth) * 0.5;
  const hz = (isZFace ? stripDepth : spanLen) * 0.5;
  const yAt = sampleYFn
    ? (wx, wz, extra = 0) => sampleYFn(wx, wz) + extra
    : (_wx, _wz, extra = 0) => topY + 0.052 + extra;

  const washCol = [0.76, 0.14, 0.13];
  const hatchCol = [0.90, 0.19, 0.16];
  const borderCol = [0.94, 0.21, 0.17];
  // Stage 5.7 Node 1.3: Unified matte crimson-red enemy ground language (zero yellow/amber contours!)
  const cornerCol = [0.94, 0.19, 0.17];

  // 1. Subtle flat muted-red approach wash
  mb.addQuad(
    [cx - hx, yAt(cx - hx, cz + hz, 0.0), cz + hz],
    [cx + hx, yAt(cx + hx, cz + hz, 0.0), cz + hz],
    [cx + hx, yAt(cx + hx, cz - hz, 0.0), cz - hz],
    [cx - hx, yAt(cx - hx, cz - hz, 0.0), cz - hz],
    washCol,
    0,
    0.20
  );

  // 2. Crisp flat 45-degree diagonal red hatch stripes clipped strictly inside the rectangular strip
  const hxIn = Math.max(0.06, hx - 0.030);
  const hzIn = Math.max(0.06, hz - 0.030);
  const step = 0.28;
  const halfW = 0.042 * 0.70710678;
  const cSpan = hxIn + hzIn;
  for (let c = -cSpan; c <= cSpan + 1e-4; c += step) {
    // Line u + v = c clipped to u in [-hxIn, hxIn], v in [-hzIn, hzIn]
    const uMin = Math.max(-hxIn, c - hzIn);
    const uMax = Math.min(hxIn, c + hzIn);
    if (uMax - uMin < 0.07) continue;
    const v0 = c - uMin;
    const v1 = c - uMax;
    const clX = (v) => (v < -hxIn ? -hxIn : (v > hxIn ? hxIn : v));
    const clZ = (v) => (v < -hzIn ? -hzIn : (v > hzIn ? hzIn : v));
    const ax = cx + clX(uMin - halfW), az = cz + clZ(v0 - halfW);
    const bx = cx + clX(uMin + halfW), bz = cz + clZ(v0 + halfW);
    const cxp = cx + clX(uMax + halfW), czp = cz + clZ(v1 + halfW);
    const dx = cx + clX(uMax - halfW), dz = cz + clZ(v1 - halfW);
    mb.addQuad(
      [ax, yAt(ax, az, 0.005), az],
      [bx, yAt(bx, bz, 0.005), bz],
      [cxp, yAt(cxp, czp, 0.005), czp],
      [dx, yAt(dx, dz, 0.005), dz],
      hatchCol,
      0,
      0.64
    );
  }

  // 3. Crisp red strip perimeter
  const bw = 0.048;
  const hx2 = hx + 0.012;
  const hz2 = hz + 0.012;
  const addRect = (x0, z0, x1, z1, col, alpha, extraY) => {
    mb.addQuad(
      [x0, yAt(x0, z1, extraY), z1],
      [x1, yAt(x1, z1, extraY), z1],
      [x1, yAt(x1, z0, extraY), z0],
      [x0, yAt(x0, z0, extraY), z0],
      col,
      0,
      alpha
    );
  };
  addRect(cx - hx2, cz - hz2, cx + hx2, cz - hz2 + bw, borderCol, 0.94, 0.010);
  addRect(cx - hx2, cz + hz2 - bw, cx + hx2, cz + hz2, borderCol, 0.94, 0.010);
  addRect(cx - hx2, cz - hz2 + bw, cx - hx2 + bw, cz + hz2 - bw, borderCol, 0.94, 0.010);
  addRect(cx + hx2 - bw, cz - hz2 + bw, cx + hx2, cz + hz2 - bw, borderCol, 0.94, 0.010);

  // 4. 4 crisp amber L-brackets at strip corners
  const armX = Math.min(0.28, hx2 * 0.56);
  const armZ = Math.min(0.28, hz2 * 0.56);
  const armW = 0.072;
  const cX = hx2 + 0.014;
  const cZ = hz2 + 0.014;
  addRect(cx - cX, cz - cZ, cx - cX + armX, cz - cZ + armW, cornerCol, 0.98, 0.014);
  addRect(cx - cX, cz - cZ + armW, cx - cX + armW, cz - cZ + armZ, cornerCol, 0.98, 0.014);
  addRect(cx + cX - armX, cz - cZ, cx + cX, cz - cZ + armW, cornerCol, 0.98, 0.014);
  addRect(cx + cX - armW, cz - cZ + armW, cx + cX, cz - cZ + armZ, cornerCol, 0.98, 0.014);
  addRect(cx - cX, cz + cZ - armW, cx - cX + armX, cz + cZ, cornerCol, 0.98, 0.014);
  addRect(cx - cX, cz + cZ - armZ, cx - cX + armW, cz + cZ - armW, cornerCol, 0.98, 0.014);
  addRect(cx + cX - armX, cz + cZ - armW, cx + cX, cz + cZ, cornerCol, 0.98, 0.014);
  addRect(cx + cX - armW, cz + cZ - armZ, cx + cX, cz + cZ - armW, cornerCol, 0.98, 0.014);

  return mb;
}

/**
 * Readable 3D Architectural Cutaway Floorplan ("стена + комнаты" for `building` vs
 * sealed brick-rubble concrete compound for impassable `urban_block`!):
 *   - Enterable `building` (isEnterable=true): 0.45m outer perimeter with wide open doorway &
 *     turquoise-green threshold, 4 distinct interior rooms via cross partitions, turquoise corner L-bracket.
 *   - Impassable `urban_block` (isEnterable=false): completely sealed 4-wall dark industrial perimeter
 *     (ZERO doorway, ZERO rooms, ZERO green cover accent) filled with brick rubble & concrete blocks.
 */
export function buildBuildingCutawayPlanMesh(variant = 0, isEnterable = true, customOuterCol = null) {
  const mb = new MeshBuilder3D();
  const wallH = 0.45;
  const floorTopY = 0.10; // Exact walkable interior concrete slab top (matches showInteriorSquad & doorway step!)
  const partH = 0.36;
  const wallT = isEnterable ? 0.13 : 0.18;
  const partT = 0.075;

  const w = variant === 2 ? 1.62 : variant === 1 ? 1.48 : 1.54;
  const d = variant === 2 ? 1.34 : variant === 1 ? 1.24 : 1.30;
  const hw = w * 0.5;
  const hd = d * 0.5;

  // Weathered cut-concrete wall top cap harmonized with Stage 5.17 silver-slate palette
  const slabTopCol = isEnterable ? [0.27, 0.29, 0.32] : [0.23, 0.25, 0.28];
  // Dusty concrete interior floor vs rubble courtyard floor (triplanar uTex0 adds concrete grain!)
  const floorCol = isEnterable ? [0.24, 0.25, 0.27] : [0.24, 0.24, 0.23];
  const floorPatchDark = [0.19, 0.20, 0.22];
  const floorPatchDust = [0.31, 0.30, 0.29];
  // Outer wall facade matching building's 4-tone architectural palette vs blind industrial slate
  const outerCol = !isEnterable
    ? [0.32, 0.34, 0.37]
    : Array.isArray(customOuterCol)
      ? customOuterCol
      : variant === 1
        ? [0.45, 0.39, 0.38]
        : variant === 2
          ? [0.47, 0.50, 0.54]
          : [0.54, 0.56, 0.59];
  const innerWallCol = [0.245, 0.250, 0.258];
  const columnCol = [0.215, 0.222, 0.232];
  const sandbagCol = [0.37, 0.33, 0.25];
  const crateCol = [0.19, 0.24, 0.16];
  const crateStrap = [0.10, 0.11, 0.12];
  const plasterCol = [0.33, 0.315, 0.285];
  const brickRubble = [0.36, 0.21, 0.16];

  // 1. Thick textured interior concrete floor slab (top strictly at y = floorTopY = 0.10m -> zero floating boots!)
  mb.addBox(0, floorTopY * 0.5, 0, w - wallT * 1.2, floorTopY, d - wallT * 1.2, floorCol, { topCol: floorCol, spec: 0.10 });

  // 2. Outer perimeter cutaway walls (0.45m) with recessed window sill embrasures on N/W/E walls
  // North wall with recessed firing window embrasure in the middle
  const winW = 0.48;
  const nSeg = Math.max(0.24, (w - winW) * 0.5);
  mb.addBox(-hw + nSeg * 0.5, wallH * 0.5, -hd + wallT * 0.5, nSeg, wallH, wallT, outerCol, { topCol: slabTopCol, spec: 0.14 });
  mb.addBox( hw - nSeg * 0.5, wallH * 0.5, -hd + wallT * 0.5, nSeg, wallH, wallT, outerCol, { topCol: slabTopCol, spec: 0.14 });
  mb.addBox(0, 0.165, -hd + wallT * 0.5, winW + 0.02, 0.33, wallT, outerCol, { topCol: [0.23, 0.24, 0.25], spec: 0.14 });
  // West & East walls with low recessed window sills
  const sideSpan = d - wallT * 2;
  const sWin = 0.36;
  const sSeg = Math.max(0.18, (sideSpan - sWin) * 0.5);
  for (const sideX of [-hw + wallT * 0.5, hw - wallT * 0.5]) {
    mb.addBox(sideX, wallH * 0.5, -sideSpan * 0.5 + sSeg * 0.5, wallT, wallH, sSeg, outerCol, { topCol: slabTopCol, spec: 0.14 });
    mb.addBox(sideX, wallH * 0.5,  sideSpan * 0.5 - sSeg * 0.5, wallT, wallH, sSeg, outerCol, { topCol: slabTopCol, spec: 0.14 });
    mb.addBox(sideX, 0.17, 0, wallT, 0.34, sWin + 0.02, outerCol, { topCol: [0.23, 0.24, 0.25], spec: 0.14 });
  }

  if (isEnterable) {
    // South wall: wide open doorway entrance with weathered concrete jambs & stepped concrete threshold (no neon stripes!)
    const doorW = 0.48;
    const segW = Math.max(0.20, (w - doorW) * 0.5);
    mb.addBox(-hw + segW * 0.5, wallH * 0.5, hd - wallT * 0.5, segW, wallH, wallT, outerCol, { topCol: slabTopCol, spec: 0.14 });
    mb.addBox( hw - segW * 0.5, wallH * 0.5, hd - wallT * 0.5, segW, wallH, wallT, outerCol, { topCol: slabTopCol, spec: 0.14 });
    mb.addBox(-doorW * 0.5, wallH * 0.5, hd - wallT * 0.5, 0.048, wallH + 0.01, wallT + 0.024, [0.25, 0.26, 0.28], { topCol: slabTopCol, spec: 0.16 });
    mb.addBox( doorW * 0.5, wallH * 0.5, hd - wallT * 0.5, 0.048, wallH + 0.01, wallT + 0.024, [0.25, 0.26, 0.28], { topCol: slabTopCol, spec: 0.16 });
    mb.addBox(0, floorTopY * 0.52, hd - wallT * 0.42, doorW, floorTopY * 0.96, wallT * 1.25, [0.21, 0.22, 0.23], { topCol: [0.24, 0.26, 0.27], spec: 0.12 });

    // 3. Multi-tone textured interior concrete floor tiles, soot patch & plaster dust carpet (strictly flush on floorTopY!)
    mb.addBox(-0.24, floorTopY + 0.004, -0.14, 0.54, 0.008, 0.44, floorPatchDark, { spec: 0.08 });
    mb.addBox( 0.26, floorTopY + 0.004,  0.16, 0.46, 0.008, 0.36, floorPatchDust, { spec: 0.07 });
    mb.addBox(-0.18, floorTopY + 0.004,  0.22, 0.34, 0.007, 0.28, [0.14, 0.145, 0.155], { rotY: 0.18, spec: 0.08 });

    // 4. Four corner reinforced-concrete load-bearing columns + perimeter partition stubs with wide central archway
    //    (frames the room architecturally while keeping central 0.88x0.74m squad space 100% clear of clipping!)
    const colX = hw - wallT - 0.065;
    const colZ = hd - wallT - 0.065;
    for (const cx of [-colX, colX]) {
      for (const cz of [-colZ, colZ]) {
        mb.addBox(cx, floorTopY + (wallH - floorTopY) * 0.5, cz, 0.11, wallH - floorTopY + 0.01, 0.11, columnCol, { topCol: slabTopCol, spec: 0.14 });
      }
    }
    // Load-bearing interior stub partitions protruding from West/East walls with wide pass-through gap (variant-offset)
    const stubZ = variant === 1 ? -0.06 : variant === 2 ? 0.05 : -0.02;
    const stubLen = 0.24;
    mb.addBox(-hw + wallT + stubLen * 0.5, floorTopY + (partH - floorTopY) * 0.5, stubZ, stubLen, partH - floorTopY, partT, innerWallCol, { topCol: slabTopCol, spec: 0.12 });
    mb.addBox( hw - wallT - stubLen * 0.5, floorTopY + (partH - floorTopY) * 0.5, -stubZ, stubLen, partH - floorTopY, partT, innerWallCol, { topCol: slabTopCol, spec: 0.12 });
    // Doorway partition jamb timber/steel end caps
    mb.addBox(-hw + wallT + stubLen, floorTopY + (partH - floorTopY) * 0.5, stubZ, 0.024, partH - floorTopY + 0.008, partT + 0.018, [0.22, 0.17, 0.12], { spec: 0.10 });
    mb.addBox( hw - wallT - stubLen, floorTopY + (partH - floorTopY) * 0.5, -stubZ, 0.024, partH - floorTopY + 0.008, partT + 0.018, [0.22, 0.17, 0.12], { spec: 0.10 });

    // 5. Concrete sill reinforcement blocks & military ammo crates tucked snugly under window sills (perimeter-only, 0 soldier overlap, 0 sandbags!)
    const sillConc = [0.30, 0.305, 0.31];
    const nBagZ = -hd + wallT + 0.075;
    mb.addBeveledBox(0.0, floorTopY + 0.065, nBagZ, 0.42, 0.13, 0.095, sillConc, 0.014, { spec: 0.10 });

    // Wooden/steel military ammo crate tucked in NE or NW wall bay beside window embrasure
    const crateSide = variant === 1 ? -1 : 1;
    const crateX = crateSide * (hw - wallT - 0.15);
    const crateZ = -hd + wallT + 0.16;
    mb.addBeveledBox(crateX, floorTopY + 0.068, crateZ, 0.22, 0.135, 0.15, crateCol, 0.012, { rotY: crateSide * 0.16, spec: 0.12 });
    mb.addBox(crateX, floorTopY + 0.138, crateZ, 0.23, 0.016, 0.16, shadeCol(crateCol, 0.80), { rotY: crateSide * 0.16, spec: 0.14 });
    mb.addBox(crateX, floorTopY + 0.072, crateZ, 0.026, 0.14, 0.162, crateStrap, { rotY: crateSide * 0.16, spec: 0.36 });

    // Secondary flank concrete sill block under West or East window sill
    const flkX = -crateSide * (hw - wallT - 0.072);
    mb.addBeveledBox(flkX, floorTopY + 0.065, 0.0, 0.095, 0.13, 0.32, shadeCol(sillConc, 0.94), 0.014, { spec: 0.10 });

    // 6. Fallen plaster, broken brick & concrete rubble chunks clustered near perimeter walls/columns
    const debris = [
      [-hw + wallT + 0.14, -hd + wallT + 0.16, 0.14, 0.055, 0.11, 0.35, plasterCol],
      [ hw - wallT - 0.16,  hd - wallT - 0.15, 0.16, 0.065, 0.12, -0.42, brickRubble],
      [-hw + wallT + 0.16,  hd - wallT - 0.16, 0.13, 0.048, 0.10, 0.28, plasterCol],
      [ hw - wallT - 0.15,  0.14,              0.11, 0.044, 0.09, 0.62, plasterCol],
      [-0.30,              -hd + wallT + 0.18, 0.10, 0.038, 0.08, -0.25, brickRubble]
    ];
    for (let di = 0; di < debris.length; di++) {
      const [dx, dz, dw, dh, dd, rotY, col] = debris[di];
      mb.addBox(dx, floorTopY + dh * 0.5, dz, dw, dh, dd, col, { rotY, taperTopX: 0.72, taperTopZ: 0.72, spec: 0.08 });
    }
  } else {
    // Impassable `urban_block`: COMPLETELY SEALED solid South wall (ZERO doorway!),
    // NO interior habitable rooms, interior choked with piled brick rubble & fallen concrete slabs!
    mb.addBox(0, wallH * 0.5, hd - wallT * 0.5, w, wallH, wallT, outerCol, { topCol: slabTopCol, spec: 0.14 });
    const brickCol = [0.36, 0.21, 0.17];
    const rubbleDark = [0.25, 0.25, 0.26];
    const beamCol = [0.22, 0.23, 0.24];
    // Diagonal collapsed concrete cross-beams sealing the blind courtyard
    mb.addBox(0, 0.17, 0, w - wallT * 2.4, 0.16, 0.18, beamCol, { rotY: 0.58, topCol: slabTopCol, spec: 0.13 });
    mb.addBox(0, 0.16, 0, w - wallT * 2.5, 0.14, 0.16, rubbleDark, { rotY: -0.58, topCol: slabTopCol, spec: 0.13 });
    // Piled brick & broken concrete rubble mounds choking all 4 quadrants of the yard
    const piles = [
      [-0.28, -0.20, 0.38, 0.22, 0.30, 0.25, brickCol],
      [ 0.28, -0.18, 0.36, 0.24, 0.28, -0.35, rubbleDark],
      [-0.24,  0.22, 0.34, 0.20, 0.26, -0.22, rubbleDark],
      [ 0.26,  0.20, 0.38, 0.22, 0.30, 0.30, brickCol],
      [ 0.00,  0.00, 0.34, 0.28, 0.30, 0.18, brickCol]
    ];
    for (let i = 0; i < piles.length; i++) {
      const [px, pz, pw, ph, pd, rotY, col] = piles[i];
      mb.addBox(px, 0.06 + ph * 0.5, pz, pw, ph, pd, col, { rotY, taperTopX: 0.72, taperTopZ: 0.72, spec: 0.12 });
    }
  }

  return mb.build();
}

export function buildEwDome3DMesh(radiusTiles = 3, opts = null) {
  // Stage 5.12 Node 1.2: Strictly flat grid-aligned outer cell perimeter of Manhattan EW zone (|dx|+|dy| <= R) at y = 0.032!
  // Every segment lies along real tile boundaries (x = (dx ± 0.5)*S or z = (dy ± 0.5)*S) — ZERO circular half-tile cuts, ZERO domes/bloom!
  const mb = new MeshBuilder3D();
  const R = Math.max(1, Math.round(radiusTiles || 3));
  const S = TILE_WORLD_SIZE;
  const half = S * 0.492;
  const thick = 0.058;
  const yRim = 0.032;
  const rimCol = [0.74, 0.16, 0.18];
  const minDx = Number.isFinite(opts?.minDx) ? opts.minDx : -R;
  const maxDx = Number.isFinite(opts?.maxDx) ? opts.maxDx : R;
  const minDy = Number.isFinite(opts?.minDy) ? opts.minDy : -R;
  const maxDy = Number.isFinite(opts?.maxDy) ? opts.maxDy : R;
  const inZone = (dx, dy) => (
    dx >= minDx && dx <= maxDx &&
    dy >= minDy && dy <= maxDy &&
    (Math.abs(dx) + Math.abs(dy)) <= R
  );
  const addDashedEdge = (cx, cz, isHoriz) => {
    const span = S * 0.96;
    const dLen = span * 0.34;
    const hw = thick * 0.5;
    for (const offFrac of [-0.24, 0.24]) {
      const off = span * offFrac;
      if (isHoriz) {
        const x0 = cx + off - dLen * 0.5;
        const x1 = cx + off + dLen * 0.5;
        mb.addQuad(
          [x0, yRim, cz - hw],
          [x1, yRim, cz - hw],
          [x1, yRim, cz + hw],
          [x0, yRim, cz + hw],
          rimCol,
          0.0,
          0.84
        );
      } else {
        const z0 = cz + off - dLen * 0.5;
        const z1 = cz + off + dLen * 0.5;
        mb.addQuad(
          [cx - hw, yRim, z0],
          [cx + hw, yRim, z0],
          [cx + hw, yRim, z1],
          [cx - hw, yRim, z1],
          rimCol,
          0.0,
          0.84
        );
      }
    }
  };
  for (let dy = Math.max(-R, minDy); dy <= Math.min(R, maxDy); dy++) {
    for (let dx = Math.max(-R, minDx); dx <= Math.min(R, maxDx); dx++) {
      if (!inZone(dx, dy)) continue;
      const wx = dx * S;
      const wz = dy * S;
      if (!inZone(dx, dy - 1)) addDashedEdge(wx, wz - half, true);
      if (!inZone(dx, dy + 1)) addDashedEdge(wx, wz + half, true);
      if (!inZone(dx - 1, dy)) addDashedEdge(wx - half, wz, false);
      if (!inZone(dx + 1, dy)) addDashedEdge(wx + half, wz, false);
    }
  }
  return mb.build();
}

/**
 * Volumetric 3D semicircular sandbag parapet wall placed around any entrenched squad (`u.entrenched === true`).
 * Zero extra textures — pure vertex-colored geometry batched through the existing solid shader!
 */
export function buildEntrenchedParapet3D() {
  const mb = new MeshBuilder3D();
  const bagCol1 = [0.76, 0.67, 0.48];
  const bagCol2 = [0.68, 0.59, 0.42];
  const earthCol = [0.36, 0.30, 0.22];
  const stakeCol = [0.32, 0.22, 0.14];

  // Semicircular earth berm base (11 segments sweeping 215 degrees around front & flanks)
  const segs = 11;
  const r = 0.86;
  const startAng = -Math.PI * 0.60;
  const endAng = Math.PI * 0.60;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const ang = startAng + (endAng - startAng) * t;
    const cx = Math.cos(ang) * r;
    const cz = Math.sin(ang) * r;
    const rotY = -ang;
    // Lower earthen parapet rim
    mb.addBox(cx, 0.09, cz, 0.24, 0.18, 0.34, earthCol, { rotY, taperTopX: 0.78, spec: 0.06 });
    // Course 1 sandbag
    mb.addBox(cx, 0.24, cz, 0.19, 0.13, 0.31, i % 2 === 0 ? bagCol1 : bagCol2, { rotY, taperTopX: 0.88, spec: 0.10 });
    // Course 2 upper sandbag (staggered)
    if (i > 0 && i < segs - 1) {
      mb.addBox(cx * 0.98, 0.36, cz * 0.98, 0.17, 0.12, 0.27, i % 2 === 0 ? bagCol2 : bagCol1, { rotY, taperTopX: 0.86, spec: 0.10 });
    }
    // Timber revetment stakes on inner rim
    if (i % 2 === 0) {
      mb.addCylinder(cx * 0.84, 0.22, cz * 0.84, 0.024, 0.026, 0.44, 'y', 5, stakeCol, { spec: 0.08 });
    }
  }
  return mb.build();
}

/**
 * Pure 3D visual stronghold occupancy indicator (ZERO 2D text signboards!):
 * Glowing perimeter strip seated flush around building/stronghold foundation + corner brackets.
 *   side = 'ally'    -> cyan-emerald ([0.12, 0.90, 0.72])
 *   side = 'enemy'   -> scarlet-crimson ([0.96, 0.20, 0.24])
 *   side = 'neutral' -> muted amber ([0.72, 0.48, 0.16])
 */
export function buildStrongholdFoundationPerimeter3D(side = 'neutral') {
  const mb = new MeshBuilder3D();
  // Muted tactical foundation perimeter (reduced thickness & saturation so building architecture stays clean)
  const col = side === 'ally'
    ? [0.16, 0.68, 0.68]
    : side === 'enemy'
      ? [0.78, 0.24, 0.24]
      : [0.48, 0.38, 0.20];
  const isOccupied = side === 'ally' || side === 'enemy';
  const span = isOccupied ? 1.72 : 1.64;
  const half = span * 0.5;
  const thick = isOccupied ? 0.056 : 0.022;
  const h = isOccupied ? 0.030 : 0.014;
  const y = h * 0.5 + 0.010;
  const heat = isOccupied ? 0.42 : 0.16;

  if (side === 'ally') {
    const dark = [0.04, 0.06, 0.09];
    const dSpan = span + 0.04;
    const dHalf = dSpan * 0.5;
    const dThick = thick + 0.028;
    const dY = 0.014;
    mb.addBox(0, dY, -dHalf, dSpan + dThick, 0.020, dThick, dark, { spec: 0.12, heat: 0.0 });
    mb.addBox(0, dY,  dHalf, dSpan + dThick, 0.020, dThick, dark, { spec: 0.12, heat: 0.0 });
    mb.addBox(-dHalf, dY, 0, dThick, 0.020, dSpan - dThick, dark, { spec: 0.12, heat: 0.0 });
    mb.addBox( dHalf, dY, 0, dThick, 0.020, dSpan - dThick, dark, { spec: 0.12, heat: 0.0 });
  }

  mb.addBox(0, y, -half, span + thick, h, thick, col, { spec: 0.35, heat });
  mb.addBox(0, y,  half, span + thick, h, thick, col, { spec: 0.35, heat });
  mb.addBox(-half, y, 0, thick, h, span - thick, col, { spec: 0.35, heat });
  mb.addBox( half, y, 0, thick, h, span - thick, col, { spec: 0.35, heat });

  if (isOccupied) {
    // Slim low-profile corner markers
    const ch = 0.052;
    const cw = 0.066;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      mb.addBox(sx * half, ch * 0.5 + 0.010, sz * half, cw, ch, cw, col, { spec: 0.40, heat: 0.46 });
    }
  }
  return mb.build();
}

/**
 * Compact 3D tactical faction beacon seated on building/bunker roof slab:
 *   side = 'ally'    -> cyan-emerald ([0.14, 0.92, 0.74])
 *   side = 'enemy'   -> scarlet-crimson ([0.98, 0.22, 0.24])
 *   side = 'neutral' -> dim amber ([0.72, 0.48, 0.16])
 */
export function buildStrongholdRoofBeacon3D(side = 'neutral') {
  const mb = new MeshBuilder3D();
  const col = side === 'ally'
    ? [0.10, 0.98, 0.92]
    : side === 'enemy'
      ? [0.98, 0.22, 0.24]
      : [0.68, 0.46, 0.16];
  const isOccupied = side === 'ally' || side === 'enemy';
  const baseCol = [0.20, 0.22, 0.25];
  const mastH = isOccupied ? 0.28 : 0.16;
  mb.addCylinder(0, 0.025, 0, 0.085, 0.105, 0.05, 'y', 6, baseCol, { spec: 0.35 });
  mb.addCylinder(0, 0.05 + mastH * 0.5, 0, 0.014, 0.018, mastH, 'y', 5, baseCol, { spec: 0.40 });
  const topY = 0.05 + mastH;
  const rTop = isOccupied ? 0.058 : 0.036;
  mb.addCylinder(0, topY + 0.04, 0, rTop * 0.85, rTop, isOccupied ? 0.085 : 0.055, 'y', 6, col, {
    spec: 0.72,
    heat: isOccupied ? 0.98 : 0.45
  });
  return mb.build();
}

/**
 * Subtle thin dashed EM wave contour for active EW stations (0 extra textures, zero visual clutter!).
 */
export function buildEwPulseRings3DMesh(radiusTiles = 4) {
  // Stage 5.12 Node 1.2: Strictly grid-aligned outer cell perimeter (0 circular half-tile cuts!)
  return buildEwDome3DMesh(radiusTiles);
}

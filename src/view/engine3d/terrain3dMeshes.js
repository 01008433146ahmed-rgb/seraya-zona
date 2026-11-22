// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Stage 1: ULTRA 3D Showcase Battlefield Terrain
// High-detail riverbanks with reeds & cattails, war-torn bridges with rusted
// guardrails & burnt cars, dug-in zigzag trenches with wooden duckboards &
// camo nets, rutted roads with sky-reflecting puddles & sagging powerlines,
// multi-story apartments with protruding balconies & glowing interior fires,
// fallen burnt trees & scorched craters.
// ═══════════════════════════════════════════════════════════════════════════

import { TILE_WORLD_SIZE, ELEV_WORLD_STEP } from './math3d.js';
import { MeshBuilder3D, makeRng3D, shadeCol } from './meshBuilder.js';

function getBiomePalette(weather = 'clear') {
  if (weather === 'winter_frost') {
    return {
      grass: [0.64, 0.70, 0.75],
      dirt: [0.34, 0.32, 0.30],
      cliff: [0.28, 0.30, 0.33],
      road: [0.22, 0.24, 0.27],
      water: [0.14, 0.28, 0.42],
      foliage: [0.22, 0.32, 0.28],
      snowCap: true
    };
  }
  if (weather === 'mud_thaw') {
    return {
      grass: [0.24, 0.26, 0.16],
      dirt: [0.21, 0.16, 0.11],
      cliff: [0.19, 0.15, 0.11],
      road: [0.18, 0.19, 0.21],
      water: [0.10, 0.22, 0.31],
      foliage: [0.19, 0.24, 0.14],
      snowCap: false
    };
  }
  if (weather === 'fog_wind') {
    return {
      grass: [0.24, 0.29, 0.20],
      dirt: [0.24, 0.21, 0.16],
      cliff: [0.21, 0.19, 0.17],
      road: [0.20, 0.21, 0.24],
      water: [0.11, 0.25, 0.35],
      foliage: [0.18, 0.26, 0.17],
      snowCap: false
    };
  }
  return {
    grass: [0.27, 0.33, 0.20],
    dirt: [0.28, 0.23, 0.16],
    cliff: [0.24, 0.20, 0.16],
    road: [0.20, 0.21, 0.24],
    water: [0.09, 0.26, 0.39],
    foliage: [0.17, 0.28, 0.15],
    snowCap: false
  };
}

// ── Abandoned Burnt Civilian Car Husk (for Bridges & Urban Streets) ───────

function addBurntCar3D(mb, cx, baseY, cz, yaw = 0.25) {
  const rust = [0.26, 0.18, 0.14];
  const soot = [0.12, 0.11, 0.11];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx, ly, lz) => [cx + lx * c + lz * s, baseY + ly, cz - lx * s + lz * c];

  mb.addBeveledBox(cx, baseY + 0.15, cz, 0.62, 0.16, 0.30, rust, 0.02, { rotY: yaw, spec: 0.28, heat: 0.35 });
  const [cabX, cabY, cabZ] = pt(-0.04, 0.28, 0);
  mb.addBox(cabX, cabY, cabZ, 0.32, 0.14, 0.26, soot, { rotY: yaw, taperTopX: 0.80, taperTopZ: 0.84, spec: 0.22 });
  // Blown-out hollow dark window recesses
  const [wX, wY, wZ] = pt(-0.04, 0.28, 0);
  mb.addBox(wX, wY, wZ, 0.33, 0.09, 0.27, [0.05, 0.05, 0.06], { rotY: yaw });
  // Wheels (one crooked / flat!)
  for (const [wx, wz] of [[0.19, 0.15], [0.19, -0.15], [-0.19, 0.15], [-0.19, -0.15]]) {
    const [px, py, pz] = pt(wx, 0.07, wz);
    mb.addCylinder(px, py, pz, 0.068, 0.068, 0.05, 'z', 7, [0.08, 0.08, 0.09], { rotY: yaw });
  }
}

// ── Shoreline Reeds & Cattails ────────────────────────────────────────────

function addShoreReeds3D(mb, x0, baseY, z0, x1, z1, count, rng) {
  const stalk = [0.30, 0.38, 0.18];
  const tip = [0.34, 0.20, 0.12];
  for (let i = 0; i < count; i++) {
    const u = (i + 0.3 + rng() * 0.4) / count;
    const rx = x0 + (x1 - x0) * u + (rng() - 0.5) * 0.16;
    const rz = z0 + (z1 - z0) * u + (rng() - 0.5) * 0.16;
    const h = 0.26 + rng() * 0.22;
    mb.addCylinder(rx, baseY + h * 0.5, rz, 0.012, 0.018, h, 'y', 4, shadeCol(stalk, 0.85 + rng() * 0.3), {
      rotZ: (rng() - 0.5) * 0.24, rotX: (rng() - 0.5) * 0.24
    });
    if (i % 2 === 0) {
      mb.addCylinder(rx, baseY + h * 0.88, rz, 0.022, 0.022, 0.08, 'y', 5, tip);
    }
  }
}

// ── Detailed Multi-Story Buildings (Balconies, Shattered Frames & Interior Fires) ──

function addBuildingVariant(mb, cx, baseY, cz, variant, weather, isDamaged, rng, fireAnchors) {
  const snow = weather === 'winter_frost';
  const darkWin = [0.05, 0.07, 0.10];
  const warmFire = [1.0, 0.54, 0.14];
  const warmRoom = [0.88, 0.52, 0.18];
  const roofCol = snow ? [0.74, 0.78, 0.82] : [0.24, 0.26, 0.29];
  const frameCol = [0.28, 0.29, 0.31];
  let spawnedFire = false;

  const addWindowRows = (x, yStart, z, w, h, d, floors, cols, fireSeed) => {
    const stepY = h / Math.max(1, floors);
    const stepX = (w * 0.78) / Math.max(1, cols);
    for (let fl = 0; fl < floors; fl++) {
      const wy = yStart + stepY * (fl + 0.52);
      for (let c = 0; c < cols; c++) {
        const ox = -w * 0.39 + stepX * (c + 0.5);
        const hash = fl * 7 + c * 13 + fireSeed;
        const isFireRoom = (isDamaged && hash % 7 === 0) || (!isDamaged && hash % 19 === 0);
        const isBroken = isDamaged && hash % 3 === 0;
        const wCol = isFireRoom ? (isDamaged ? warmFire : warmRoom) : darkWin;
        const heat = isFireRoom ? 0.96 : 0.12;
        const ww = stepX * 0.56;
        const wh = stepY * 0.48;
        // Front & back window glass + recessed outer sill/frame
        for (const side of [1, -1]) {
          const fz = z + side * (d * 0.5 + 0.015);
          mb.addBox(x + ox, wy, fz, ww, wh, 0.03, wCol, { spec: isFireRoom ? 0.2 : 0.72, heat });
          // Concrete window sill ledge
          mb.addBox(x + ox, wy - wh * 0.54, fz + side * 0.02, ww + 0.05, 0.032, 0.06, frameCol);
          if (isBroken) {
            // Soot scorch streak rising above shattered window!
            mb.addBox(x + ox, wy + wh * 0.62, fz + side * 0.008, ww * 0.82, wh * 0.45, 0.016, [0.09, 0.08, 0.08]);
          }
        }
        if (isFireRoom && !spawnedFire && fireAnchors) {
          spawnedFire = true;
          fireAnchors.push({ x: x + ox, y: wy + 0.25, z: z + d * 0.5 + 0.32, intensity: isDamaged ? 1.15 : 0.72, smoke: isDamaged });
        }
      }
      // Side windows
      const sideCols = Math.max(2, Math.floor(cols * 0.65));
      const stepZ = (d * 0.74) / sideCols;
      for (let c = 0; c < sideCols; c++) {
        const oz = -d * 0.37 + stepZ * (c + 0.5);
        mb.addBox(x + w * 0.5 + 0.015, wy, z + oz, 0.03, stepY * 0.46, stepZ * 0.54, darkWin, { spec: 0.65, heat: 0.14 });
        mb.addBox(x - w * 0.5 - 0.015, wy, z + oz, 0.03, stepY * 0.46, stepZ * 0.54, darkWin, { spec: 0.65, heat: 0.14 });
      }
    }
  };

  if (variant === 0) {
    // ── Variant 0: 9-story Soviet Panel High-Rise with Protruding 3D Balconies & Railings ──
    const w = 1.48, d = 1.18, h = isDamaged ? 1.95 : 2.48;
    const panel = [0.47, 0.49, 0.52];
    const balcCol = [0.39, 0.41, 0.44];
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, panel, { topCol: roofCol, spec: 0.14, heat: 0.10 });
    // Sculpted 3D Concrete Balconies (bottom floor slab, dark shadow niche, front parapet & top rail!)
    const floors = isDamaged ? 4 : 5;
    for (let fl = 1; fl < floors; fl++) {
      const by = baseY + (h / floors) * (fl + 0.22);
      for (const ox of [-0.38, 0.38]) {
        for (const side of [1, -1]) {
          const bz = cz + side * (d * 0.5 + 0.09);
          // Balcony floor slab
          mb.addBox(cx + ox, by - 0.06, bz, 0.44, 0.045, 0.18, shadeCol(balcCol, 0.84));
          // Dark recessed interior shadow
          mb.addBox(cx + ox, by + 0.04, cz + side * (d * 0.5 + 0.05), 0.38, 0.16, 0.09, [0.09, 0.10, 0.12]);
          // Front concrete railing parapet
          mb.addBox(cx + ox, by + 0.03, cz + side * (d * 0.5 + 0.17), 0.44, 0.14, 0.036, balcCol, { spec: 0.15 });
          // Top metal handrail bar
          mb.addBox(cx + ox, by + 0.115, cz + side * (d * 0.5 + 0.17), 0.45, 0.022, 0.045, [0.22, 0.24, 0.26], { spec: 0.5 });
        }
      }
    }
    addWindowRows(cx, baseY + 0.16, cz, w, h - 0.28, d, floors, 4, 3);
    // Rooftop concrete parapet, elevator penthouse, HVAC ducts & aerials
    mb.addBox(cx, baseY + h + 0.05, cz, w + 0.06, 0.11, d + 0.06, shadeCol(panel, 0.76), { topCol: roofCol });
    mb.addBox(cx - 0.24, baseY + h + 0.24, cz - 0.12, 0.50, 0.30, 0.46, shadeCol(panel, 0.84), { topCol: roofCol });
    mb.addBox(cx + 0.34, baseY + h + 0.15, cz + 0.18, 0.28, 0.14, 0.26, [0.34, 0.36, 0.38], { spec: 0.4 });
    mb.addCylinder(cx + 0.40, baseY + h + 0.44, cz - 0.24, 0.015, 0.015, 0.65, 'y', 5, [0.38, 0.40, 0.44]);
  } else if (variant === 1) {
    // ── Variant 1: 5-story Weathered Brick Residential Block with Balconies & Chimneys ──
    const w = 1.48, d = 1.24, h = isDamaged ? 1.38 : 1.68;
    const brick = [0.49, 0.31, 0.24];
    const trim = [0.56, 0.52, 0.45];
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, brick, { topCol: roofCol, spec: 0.12, heat: 0.11 });
    mb.addBox(cx, baseY + 0.10, cz, w + 0.07, 0.21, d + 0.07, [0.34, 0.35, 0.37]);
    mb.addBox(cx, baseY + h - 0.04, cz, w + 0.09, 0.10, d + 0.09, trim, { topCol: roofCol });
    // Small Juliette balconies on middle floor
    for (const ox of [-0.36, 0.36]) {
      mb.addBox(cx + ox, baseY + h * 0.52, cz + d * 0.5 + 0.08, 0.38, 0.13, 0.14, trim, { spec: 0.14 });
    }
    addWindowRows(cx, baseY + 0.22, cz, w, h - 0.32, d, 3, 4, 7);
    mb.addBox(cx, baseY + h + 0.17, cz, w * 0.96, 0.28, d * 0.94, snow ? [0.76, 0.80, 0.84] : [0.27, 0.24, 0.23], {
      taperTopX: 0.58, taperTopZ: 0.32
    });
    mb.addBox(cx + 0.34, baseY + h + 0.34, cz - 0.12, 0.19, 0.32, 0.19, shadeCol(brick, 0.82));
  } else if (variant === 2) {
    // ── Variant 2: Industrial Steel Factory Workshop with Sawtooth Roof & Smokestack ──
    const w = 1.64, d = 1.36, h = 1.28;
    const wall = [0.36, 0.39, 0.43];
    const rust = [0.40, 0.26, 0.19];
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, wall, { topCol: roofCol, spec: 0.32 });
    for (const ox of [-0.44, 0.0, 0.44]) {
      mb.addBox(cx + ox, baseY + h + 0.16, cz, 0.40, 0.26, d * 0.96, shadeCol(wall, 0.82), {
        taperTopX: 0.25, shiftTopX: -0.10, topCol: roofCol
      });
    }
    mb.addBox(cx - 0.22, baseY + 0.36, cz + d * 0.5 + 0.018, 0.54, 0.68, 0.05, darkWin);
    mb.addBox(cx + 0.38, baseY + 0.74, cz + d * 0.5 + 0.018, 0.48, 0.26, 0.05, [0.18, 0.26, 0.34], { spec: 0.6 });
    mb.addCylinder(cx + 0.58, baseY + h + 0.78, cz - 0.42, 0.11, 0.18, 1.68, 'y', 9, rust, { heat: 0.42 });
    mb.addCylinder(cx + 0.58, baseY + h + 1.38, cz - 0.42, 0.122, 0.128, 0.22, 'y', 9, [0.80, 0.24, 0.18]);
    if (fireAnchors) {
      fireAnchors.push({ x: cx + 0.58, y: baseY + h + 1.62, z: cz - 0.42, intensity: 0.25, smoke: true });
    }
  } else {
    // ── Variant 3: L-Shaped Corner Concrete Quarter + Courtyard Barricade ──
    const h = isDamaged ? 1.54 : 1.96;
    const conc = [0.43, 0.44, 0.42];
    mb.addBox(cx - 0.12, baseY + h * 0.5, cz - 0.22, 1.38, h, 0.78, conc, { topCol: roofCol });
    mb.addBox(cx - 0.36, baseY + h * 0.45, cz + 0.28, 0.86, h * 0.9, 0.76, shadeCol(conc, 0.94), { topCol: roofCol });
    addWindowRows(cx - 0.12, baseY + 0.18, cz - 0.22, 1.38, h - 0.3, 0.78, 4, 3, 11);
    mb.addSandbagRow(cx + 0.12, baseY, cz + 0.26, cx + 0.64, cz + 0.56, 4, 2);
  }

  if (isDamaged) {
    for (let i = 0; i < 5; i++) {
      const rx = cx + (rng() - 0.5) * 1.55;
      const rz = cz + (rng() - 0.5) * 1.35;
      mb.addBox(rx, baseY + 0.08, rz, 0.28, 0.16, 0.24, i % 2 === 0 ? [0.42, 0.26, 0.20] : [0.34, 0.33, 0.32], { rotY: rng() * 3 });
    }
  }
}

function addRuinsCluster(mb, cx, baseY, cz, weather, rng, fireAnchors) {
  const conc = [0.39, 0.39, 0.38];
  const dark = [0.16, 0.15, 0.15];
  // Jagged broken standing corner walls
  mb.addBox(cx - 0.42, baseY + 0.46, cz - 0.36, 0.74, 0.92, 0.16, conc, { rotY: 0.08 });
  mb.addBox(cx - 0.72, baseY + 0.36, cz - 0.04, 0.16, 0.72, 0.68, shadeCol(conc, 0.92));
  // Collapsed angled concrete ceiling slab + sticking steel rebar
  mb.addBox(cx + 0.16, baseY + 0.24, cz + 0.14, 0.90, 0.12, 0.74, shadeCol(conc, 0.84), { rotZ: -0.32, rotY: 0.25 });
  mb.addBox(cx - 0.10, baseY + 0.12, cz + 0.36, 0.66, 0.14, 0.52, dark, { rotX: 0.22 });
  // Glowing smoldering coals bed inside the ruin core!
  mb.addBox(cx - 0.12, baseY + 0.09, cz - 0.06, 0.46, 0.08, 0.42, [1.0, 0.48, 0.10], { spec: 0.1, heat: 0.98 });
  if (fireAnchors) {
    fireAnchors.push({ x: cx - 0.12, y: baseY + 0.45, z: cz - 0.06, intensity: 1.25, smoke: true });
  }
  for (let i = 0; i < 6; i++) {
    const rx = cx + (rng() - 0.5) * 1.3;
    const rz = cz + (rng() - 0.5) * 1.2;
    mb.addBox(rx, baseY + 0.08 + rng() * 0.12, rz, 0.24 + rng() * 0.2, 0.14 + rng() * 0.14, 0.22 + rng() * 0.18, shadeCol(conc, 0.7 + rng() * 0.28), {
      rotY: rng() * 3.1, rotZ: (rng() - 0.5) * 0.4
    });
  }
  for (let r = 0; r < 5; r++) {
    mb.addCylinder(cx - 0.36 + r * 0.20, baseY + 0.66, cz - 0.34, 0.012, 0.012, 0.46, 'y', 4, [0.34, 0.22, 0.15], {
      rotZ: (rng() - 0.5) * 0.5
    });
  }
  if (weather === 'winter_frost') {
    mb.addBox(cx + 0.16, baseY + 0.32, cz + 0.14, 0.52, 0.05, 0.48, [0.76, 0.80, 0.84], { rotZ: -0.32, rotY: 0.25 });
  }
}

function addForestCluster(mb, cx, baseY, cz, weather, scorched, rng) {
  const trunkCol = scorched ? [0.14, 0.12, 0.11] : [0.27, 0.20, 0.14];
  const pal = getBiomePalette(weather);
  const count = 4;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng() * 0.7;
    const dist = 0.26 + rng() * 0.44;
    const tx = cx + Math.cos(a) * dist;
    const tz = cz + Math.sin(a) * dist;
    const h = 0.78 + rng() * 0.58;
    mb.addCylinder(tx, baseY + h * 0.38, tz, 0.045, 0.075, h * 0.78, 'y', 6, trunkCol, {
      rotZ: scorched ? (rng() - 0.5) * 0.28 : 0
    });
    if (scorched) {
      mb.addCylinder(tx + 0.08, baseY + h * 0.62, tz, 0.016, 0.025, 0.30, 'y', 4, trunkCol, { rotZ: 0.7 });
      mb.addCylinder(tx - 0.08, baseY + h * 0.50, tz + 0.05, 0.015, 0.024, 0.26, 'y', 4, trunkCol, { rotZ: -0.65 });
    } else {
      const fCol = shadeCol(pal.foliage, 0.86 + rng() * 0.28);
      mb.addCylinder(tx, baseY + h * 0.58, tz, 0.02, 0.36, 0.48, 'y', 7, fCol, { spec: 0.06, heat: 0.06 });
      mb.addCylinder(tx, baseY + h * 0.84, tz, 0.01, 0.28, 0.44, 'y', 7, shadeCol(fCol, 1.12), { spec: 0.06, heat: 0.06 });
      mb.addCylinder(tx, baseY + h * 1.02, tz, 0.005, 0.18, 0.28, 'y', 7, shadeCol(fCol, 1.22), { spec: 0.06, heat: 0.06 });
      if (pal.snowCap) {
        mb.addCylinder(tx, baseY + h * 1.06, tz, 0.01, 0.18, 0.16, 'y', 7, [0.80, 0.84, 0.88], { spec: 0.12, heat: 0.04 });
      }
    }
  }
  // Fallen splintered/burnt tree trunk lying across forest floor for war-torn realism!
  if (rng() < 0.55) {
    mb.addCylinder(cx + (rng() - 0.5) * 0.4, baseY + 0.06, cz + (rng() - 0.5) * 0.4, 0.045, 0.06, 0.92, 'x', 6, [0.19, 0.15, 0.12], {
      rotY: rng() * 3.1
    });
  }
}

function addTrench3D(mb, cx, baseY, cz, pal) {
  const berm = shadeCol(pal.dirt, 0.90);
  const darkPit = [0.09, 0.075, 0.065];
  const log = [0.35, 0.25, 0.15];
  const duckboard = [0.42, 0.32, 0.20];
  // Angled zigzag trench channel
  mb.addBox(cx - 0.26, baseY + 0.016, cz - 0.10, 0.88, 0.032, 0.52, darkPit, { rotY: 0.36 });
  mb.addBox(cx + 0.32, baseY + 0.016, cz + 0.14, 0.82, 0.032, 0.52, darkPit, { rotY: -0.28 });
  // Wooden trench floor duckboard slats!
  for (let i = -0.52; i <= 0.52; i += 0.16) {
    mb.addBox(cx + i, baseY + 0.042, cz + i * 0.15, 0.09, 0.02, 0.36, duckboard, { rotY: 0.24 });
  }
  // Timber log revetment walls & shoring stakes
  mb.addBox(cx, baseY + 0.12, cz - 0.34, 1.44, 0.20, 0.08, log, { rotY: 0.26 });
  mb.addBox(cx, baseY + 0.12, cz + 0.34, 1.44, 0.20, 0.08, log, { rotY: 0.26 });
  for (let i = -0.56; i <= 0.56; i += 0.28) {
    mb.addCylinder(cx + i, baseY + 0.16, cz - 0.34, 0.022, 0.025, 0.28, 'y', 5, shadeCol(log, 0.82));
  }
  // Outer sloped dirt berms + sandbag firing lip
  mb.addBox(cx, baseY + 0.13, cz - 0.52, 1.56, 0.24, 0.30, berm, { taperTopZ: 0.48, rotY: 0.26 });
  mb.addBox(cx, baseY + 0.13, cz + 0.52, 1.56, 0.24, 0.30, berm, { taperTopZ: 0.48, rotY: 0.26 });
  mb.addSandbagRow(cx - 0.64, baseY + 0.18, cz - 0.42, cx + 0.64, cz - 0.12, 5, 2);
  // Corner stretched camouflage net over trench dugout niche!
  mb.addBox(cx - 0.42, baseY + 0.42, cz + 0.18, 0.56, 0.03, 0.52, [0.24, 0.33, 0.20], { rotZ: -0.14, spec: 0.06 });
}

function addCrater3D(mb, cx, baseY, cz, pal, fireAnchors) {
  const rim = shadeCol(pal.dirt, 0.74);
  const pit = [0.07, 0.065, 0.06];
  mb.addCylinder(cx, baseY + 0.08, cz, 0.78, 0.94, 0.16, 'y', 12, rim, { spec: 0.08, heat: 0.16 });
  mb.addCylinder(cx, baseY + 0.10, cz, 0.54, 0.44, 0.16, 'y', 12, pit, { spec: 0.05, heat: 0.32 });
  // Molten scorched soil embers glowing faintly at crater center
  mb.addCylinder(cx, baseY + 0.11, cz, 0.22, 0.18, 0.05, 'y', 8, [0.92, 0.38, 0.08], { spec: 0.12, heat: 0.94 });
  if (fireAnchors) {
    fireAnchors.push({ x: cx, y: baseY + 0.25, z: cz, intensity: 0.45, smoke: true });
  }
}

function addCzechHedgehog(mb, x, y, z) {
  const steel = [0.28, 0.23, 0.20];
  mb.addBox(x, y + 0.18, z, 0.44, 0.055, 0.055, steel, { rotZ: 0.72, rotY: 0.2, spec: 0.55 });
  mb.addBox(x, y + 0.18, z, 0.44, 0.055, 0.055, steel, { rotZ: -0.72, rotY: 1.25, spec: 0.55 });
  mb.addBox(x, y + 0.18, z, 0.44, 0.055, 0.055, steel, { rotZ: 0.72, rotY: 2.3, spec: 0.55 });
}

function addBridge3D(mb, cx, baseY, cz, alongX, rng, hasCar = false) {
  const conc = [0.46, 0.47, 0.49];
  const deck = [0.22, 0.23, 0.25];
  const rustSteel = [0.36, 0.25, 0.19];
  const rotY = alongX ? 0 : Math.PI * 0.5;
  // Twin heavy weathered concrete piers with dark wet water-line collars!
  for (const off of [-0.62, 0.62]) {
    const px = alongX ? cx + off : cx;
    const pz = alongX ? cz : cz + off;
    mb.addBox(px, baseY - 0.38, pz, alongX ? 0.34 : 1.54, 0.78, alongX ? 1.54 : 0.34, shadeCol(conc, 0.84));
    mb.addBox(px, -0.14, pz, alongX ? 0.38 : 1.58, 0.14, alongX ? 1.58 : 0.38, [0.18, 0.20, 0.19]);
  }
  // Roadway slab
  mb.addBox(cx, baseY + 0.05, cz, TILE_WORLD_SIZE + 0.08, 0.16, 1.62, deck, { rotY, topCol: deck, spec: 0.26 });
  // Blast potholes / asphalt damage patches on bridge deck
  mb.addCylinder(cx + (rng() - 0.5) * 0.8, baseY + 0.135, cz + (rng() - 0.5) * 0.5, 0.18, 0.22, 0.025, 'y', 8, [0.11, 0.11, 0.12]);
  // Concrete curbs + rusted steel bridge railing posts & crash beams!
  for (const side of [-0.76, 0.76]) {
    const gx = alongX ? cx : cx + side;
    const gz = alongX ? cz + side : cz;
    mb.addBox(gx, baseY + 0.18, gz, alongX ? TILE_WORLD_SIZE : 0.12, 0.14, alongX ? 0.12 : TILE_WORLD_SIZE, conc);
    // Rusted steel upper rail bar
    mb.addBox(gx, baseY + 0.36, gz, alongX ? TILE_WORLD_SIZE : 0.05, 0.05, alongX ? 0.05 : TILE_WORLD_SIZE, rustSteel, { spec: 0.5 });
    for (const pOff of [-0.75, 0.0, 0.75]) {
      const rx = alongX ? cx + pOff : gx;
      const rz = alongX ? gz : cz + pOff;
      mb.addBox(rx, baseY + 0.28, rz, 0.06, 0.22, 0.06, rustSteel, { spec: 0.5 });
    }
  }
  // Dashed yellow centerline
  mb.addBox(cx, baseY + 0.14, cz, alongX ? 0.85 : 0.08, 0.02, alongX ? 0.08 : 0.85, [0.78, 0.70, 0.40]);
  // Abandoned burnt civilian car on bridge shoulder!
  if (hasCar) {
    const carOffX = alongX ? 0.22 : -0.40;
    const carOffZ = alongX ? -0.40 : 0.22;
    addBurntCar3D(mb, cx + carOffX, baseY + 0.14, cz + carOffZ, alongX ? 0.28 : 1.78);
  }
}

function addFieldBunker3D(mb, cx, baseY, cz) {
  const dirt = [0.28, 0.24, 0.18];
  const log = [0.36, 0.26, 0.16];
  mb.addBox(cx, baseY + 0.28, cz, 1.46, 0.56, 1.24, dirt, { taperTopX: 0.86, taperTopZ: 0.84 });
  for (let i = -0.46; i <= 0.46; i += 0.15) {
    mb.addCylinder(cx, baseY + 0.58, cz + i, 0.065, 0.065, 1.32, 'x', 6, log);
  }
  mb.addBox(cx, baseY + 0.34, cz + 0.62, 0.62, 0.15, 0.08, [0.05, 0.06, 0.07]);
  mb.addSandbagRow(cx - 0.64, baseY, cz + 0.66, cx + 0.64, cz + 0.66, 5, 2);
}

/**
 * Build high-detail ULTRA 3D static terrain, riverbanks, reeds, bridges, rutted roads,
 * puddles, powerlines, buildings, ruins, trenches & live fire/smoke anchor coordinates.
 */
export function buildBattlefieldTerrain3D(state, destroyedBridgeSet = null) {
  const solid = new MeshBuilder3D();
  const water = new MeshBuilder3D();
  const fireAnchors = [];
  if (!state || !state.grid) return { solid: solid.build(), water: water.build(), fireAnchors };

  const W = state.width;
  const H = state.height;
  const weather = state.weather || 'clear';
  const pal = getBiomePalette(weather);
  const S = TILE_WORLD_SIZE;
  const rngBase = ((state.rngSeed || 1337) & 0xffff) + W * 31 + H * 97;

  const isType = (gx, gy, types) => {
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
    return types.includes(state.grid[gy]?.[gx]?.type);
  };

  let bridgeCarCount = 0;

  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      const tile = state.grid[gy]?.[gx];
      if (!tile) continue;
      const elev = state.elevation?.[gy]?.[gx] ?? tile.elevation ?? 0;
      const rng = makeRng3D(rngBase + gx * 733 + gy * 1999);
      const cx = (gx + 0.5) * S;
      const cz = (gy + 0.5) * S;
      const topY = elev * ELEV_WORLD_STEP;
      const tType = tile.type || 'grass';

      // ── 1. Extruded River Channel, Sloped Shallows & Reeds (Zero-Seam Per-Vertex Shore Foam!) ──
      const pushWaterQuad = (x0, x1, z0, z1, wy, col, f00, f10, f11, f01) => {
        // Counter-clockwise upward-facing normal (0, 1, 0) with per-vertex interpolated shoreFoam
        water.pushVertex(x0, wy, z1, 0, 1, 0, col, f01, 1.0);
        water.pushVertex(x1, wy, z1, 0, 1, 0, col, f11, 1.0);
        water.pushVertex(x1, wy, z0, 0, 1, 0, col, f10, 1.0);
        water.pushVertex(x0, wy, z1, 0, 1, 0, col, f01, 1.0);
        water.pushVertex(x1, wy, z0, 0, 1, 0, col, f10, 1.0);
        water.pushVertex(x0, wy, z0, 0, 1, 0, col, f00, 1.0);
      };

      if (tType === 'water') {
        solid.addBox(cx, -0.58, cz, S, 0.42, S, [0.11, 0.14, 0.15], {
          topCol: [0.13, 0.16, 0.17],
          noBottom: true
        });
        const isWet = (x, y) => isType(x, y, ['water', 'bridge']);
        const nearL = !isWet(gx - 1, gy);
        const nearR = !isWet(gx + 1, gy);
        const nearU = !isWet(gx, gy - 1);
        const nearD = !isWet(gx, gy + 1);
        const nearLU = !isWet(gx - 1, gy - 1);
        const nearRU = !isWet(gx + 1, gy - 1);
        const nearLD = !isWet(gx - 1, gy + 1);
        const nearRD = !isWet(gx + 1, gy + 1);
        // Smooth per-vertex foam factor: 0.84 ONLY right along the shoreline, smoothly fading to 0.0 inside river!
        const foamAt = (u, v) => {
          let f = 0.0;
          if (nearL && u === 0) f = Math.max(f, 0.84);
          if (nearR && u === 1) f = Math.max(f, 0.84);
          if (nearU && v === 0) f = Math.max(f, 0.84);
          if (nearD && v === 1) f = Math.max(f, 0.84);
          if (nearLU && u === 0 && v === 0) f = Math.max(f, 0.72);
          if (nearRU && u === 1 && v === 0) f = Math.max(f, 0.72);
          if (nearLD && u === 0 && v === 1) f = Math.max(f, 0.72);
          if (nearRD && u === 1 && v === 1) f = Math.max(f, 0.72);
          return f;
        };
        const wy = -0.18;
        const hs = S * 0.5;
        // 2x2 sub-quads so foam smoothly fades from bank edge (0.84) to center (0.0) with ZERO blocky tile seams!
        const steps = [0, 0.5, 1.0];
        for (let iz = 0; iz < 2; iz++) {
          for (let ix = 0; ix < 2; ix++) {
            const u0 = steps[ix], u1 = steps[ix + 1];
            const v0 = steps[iz], v1 = steps[iz + 1];
            const x0 = cx - hs + u0 * S, x1 = cx - hs + u1 * S;
            const z0 = cz - hs + v0 * S, z1 = cz - hs + v1 * S;
            pushWaterQuad(
              x0, x1, z0, z1, wy, pal.water,
              foamAt(u0, v0), foamAt(u1, v0), foamAt(u1, v1), foamAt(u0, v1)
            );
          }
        }
        // Sculpted muddy shoreline shelves + 3D reeds & cattails where water meets land!
        if (nearL && !isType(gx - 1, gy, ['bridge'])) {
          solid.addBox(cx - hs + 0.14, -0.22, cz, 0.28, 0.34, S, pal.dirt, { taperTopX: 0.45 });
          addShoreReeds3D(solid, cx - hs + 0.18, -0.18, cz - 0.72, cx - hs + 0.18, cz + 0.72, 4, rng);
        }
        if (nearR && !isType(gx + 1, gy, ['bridge'])) {
          solid.addBox(cx + hs - 0.14, -0.22, cz, 0.28, 0.34, S, pal.dirt, { taperTopX: 0.45 });
          addShoreReeds3D(solid, cx + hs - 0.18, -0.18, cz - 0.72, cx + hs - 0.18, cz + 0.72, 4, rng);
        }
        if (nearU && !isType(gx, gy - 1, ['bridge'])) {
          solid.addBox(cx, -0.22, cz - hs + 0.14, S, 0.34, 0.28, pal.dirt, { taperTopZ: 0.45 });
          addShoreReeds3D(solid, cx - 0.72, -0.18, cz - hs + 0.18, cx + 0.72, cz - hs + 0.18, 4, rng);
        }
        if (nearD && !isType(gx, gy + 1, ['bridge'])) {
          solid.addBox(cx, -0.22, cz + hs - 0.14, S, 0.34, 0.28, pal.dirt, { taperTopZ: 0.45 });
          addShoreReeds3D(solid, cx - 0.72, -0.18, cz + hs - 0.18, cx + 0.72, cz + hs - 0.18, 4, rng);
        }

        if (destroyedBridgeSet && destroyedBridgeSet.has(`${gx},${gy}`)) {
          solid.addBox(cx - 0.35, -0.16, cz, 0.95, 0.16, 1.32, [0.34, 0.35, 0.37], { rotZ: -0.34 });
          solid.addBox(cx + 0.45, -0.22, cz + 0.1, 0.82, 0.16, 1.24, [0.30, 0.31, 0.33], { rotZ: 0.42, rotY: 0.14 });
        }
        continue;
      }

      if (tType === 'bridge') {
        solid.addBox(cx, -0.58, cz, S, 0.42, S, [0.12, 0.14, 0.15], { noBottom: true });
        const wy = -0.18;
        const hs = S * 0.5;
        // Seamless water under bridge: subtle foam ONLY right around the center piers (0.0 on tile borders!)
        const bFoam = (u, v) => (u === 0.5 && v === 0.5 ? 0.52 : 0.0);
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

      // Solid land prism down to tabletop base y = -0.68
      const baseBot = -0.68;
      const slabH = topY - baseBot;
      const variation = 0.92 + rng() * 0.16;
      let topCol = shadeCol(pal.grass, variation);
      if (tType === 'road') topCol = pal.road;
      else if (tType === 'crater' || tType === 'trench' || tType === 'minefield') topCol = shadeCol(pal.dirt, variation);
      else if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') topCol = [0.27, 0.28, 0.30];

      solid.addBox(cx, baseBot + slabH * 0.5, cz, S, slabH, S, pal.cliff, {
        topCol,
        sideCol: shadeCol(pal.cliff, 0.86),
        spec: tType === 'road' ? 0.24 : 0.08,
        heat: 0.08,
        noBottom: true
      });

      // ── 2. Tile-Specific ULTRA 3D Architecture & Frontline Micro-Details ──
      if (tType === 'road') {
        const horiz = isType(gx - 1, gy, ['road', 'bridge']) || isType(gx + 1, gy, ['road', 'bridge']);
        const vert = isType(gx, gy - 1, ['road', 'bridge']) || isType(gx, gy + 1, ['road', 'bridge']);
        if (horiz || !vert) {
          solid.addBox(cx, topY + 0.02, cz, S, 0.04, 1.40, pal.road, { topCol: shadeCol(pal.road, 1.06), spec: 0.28 });
          // Recessed muddy tank/truck wheel ruts along road!
          solid.addBox(cx, topY + 0.041, cz - 0.34, S * 0.94, 0.010, 0.18, [0.15, 0.13, 0.11], { spec: 0.38 });
          solid.addBox(cx, topY + 0.041, cz + 0.34, S * 0.94, 0.010, 0.18, [0.15, 0.13, 0.11], { spec: 0.38 });
          solid.addBox(cx, topY + 0.046, cz, 0.72, 0.014, 0.08, [0.70, 0.64, 0.38]);
          // Side curbs
          solid.addBox(cx, topY + 0.04, cz - 0.74, S, 0.07, 0.10, [0.42, 0.43, 0.45]);
          solid.addBox(cx, topY + 0.04, cz + 0.74, S, 0.07, 0.10, [0.42, 0.43, 0.45]);
        }
        if (vert) {
          solid.addBox(cx, topY + 0.02, cz, 1.40, 0.04, S, pal.road, { topCol: shadeCol(pal.road, 1.06), spec: 0.28 });
          solid.addBox(cx - 0.34, topY + 0.041, cz, 0.18, 0.010, S * 0.94, [0.15, 0.13, 0.11], { spec: 0.38 });
          solid.addBox(cx + 0.34, topY + 0.041, cz, 0.18, 0.010, S * 0.94, [0.15, 0.13, 0.11], { spec: 0.38 });
          solid.addBox(cx, topY + 0.046, cz, 0.08, 0.014, 0.72, [0.70, 0.64, 0.38]);
        }

        // Reflective rainwater puddle on wet roads (`spec: 0.96` triggers sky-reflection in PBR_FRAG!)
        if ((gx * 3 + gy * 5) % 4 === 0) {
          solid.addCylinder(
            cx + (rng() - 0.5) * 0.65,
            topY + 0.044,
            cz + (rng() - 0.5) * 0.45,
            0.26 + rng() * 0.16,
            0.28 + rng() * 0.16,
            0.012,
            'y',
            10,
            [0.14, 0.21, 0.29],
            { spec: 0.96, heat: 0.05 }
          );
        }

        // 3D Powerline Utility Poles with Crossarms & Sagging Catenary Wires along roads!
        if ((gx + gy) % 3 === 0) {
          const px = cx + 0.80, pz = cz - 0.80;
          solid.addCylinder(px, topY + 0.68, pz, 0.026, 0.040, 1.36, 'y', 6, [0.36, 0.34, 0.32]);
          solid.addBox(px, topY + 1.24, pz, 0.05, 0.05, 0.46, [0.28, 0.28, 0.30]);
          // Sagging 3D power wires extending toward next pole along road direction
          if (horiz) {
            solid.addCylinder(px - 0.95, topY + 1.18, pz - 0.18, 0.008, 0.008, 1.95, 'x', 4, [0.14, 0.15, 0.16], { rotZ: -0.06 });
            solid.addCylinder(px - 0.95, topY + 1.18, pz + 0.18, 0.008, 0.008, 1.95, 'x', 4, [0.14, 0.15, 0.16], { rotZ: -0.06 });
          } else if (vert) {
            solid.addCylinder(px, topY + 1.18, pz + 0.95, 0.008, 0.008, 1.95, 'z', 4, [0.14, 0.15, 0.16], { rotX: 0.06 });
          }
        } else if ((gx * 5 + gy * 7) % 11 === 0) {
          addCzechHedgehog(solid, cx - 0.76, topY, cz + 0.76);
        } else if ((gx * 11 + gy * 3) % 17 === 0) {
          addBurntCar3D(solid, cx - 0.56, topY + 0.04, cz + 0.52, 0.45);
        }
      } else if (tType === 'building' || tType === 'urban_block') {
        const variant = (gx * 7 + gy * 13 + (tile.variant || 0)) % 4;
        const isDamaged = Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
        addBuildingVariant(solid, cx, topY, cz, variant, weather, isDamaged, rng, fireAnchors);
      } else if (tType === 'ruins') {
        addRuinsCluster(solid, cx, topY, cz, weather, rng, fireAnchors);
      } else if (tType === 'forest') {
        const scorched = Boolean(tile.scorched || tile.damaged);
        addForestCluster(solid, cx, topY, cz, weather, scorched, rng);
      } else if (tType === 'trench') {
        addTrench3D(solid, cx, topY, cz, pal);
      } else if (tType === 'crater') {
        addCrater3D(solid, cx, topY, cz, pal, fireAnchors);
      } else if (tType === 'bunker') {
        addFieldBunker3D(solid, cx, topY, cz);
      } else if (tType === 'minefield') {
        for (let m = 0; m < 4; m++) {
          const mx = cx + (rng() - 0.5) * 1.25;
          const mz = cz + (rng() - 0.5) * 1.25;
          solid.addCylinder(mx, topY + 0.025, mz, 0.11, 0.12, 0.05, 'y', 7, [0.28, 0.31, 0.22]);
        }
        solid.addCylinder(cx - 0.65, topY + 0.16, cz - 0.65, 0.015, 0.015, 0.32, 'y', 4, [0.76, 0.22, 0.18]);
      } else if (tType === 'grass') {
        // Muddy rainwater puddle on mud_thaw steppe OR field stones/grass tufts
        if (weather === 'mud_thaw' && rng() < 0.22) {
          solid.addCylinder(cx + (rng() - 0.5) * 0.9, topY + 0.015, cz + (rng() - 0.5) * 0.9, 0.24, 0.26, 0.01, 'y', 8, [0.14, 0.20, 0.26], { spec: 0.96, heat: 0.05 });
        } else if (rng() < 0.28) {
          solid.addBox(cx + (rng() - 0.5) * 1.1, topY + 0.06, cz + (rng() - 0.5) * 1.1, 0.18, 0.12, 0.15, shadeCol(pal.cliff, 1.15), {
            rotY: rng() * 3
          });
        }
      }
    }
  }

  // Seamless distant countryside horizon apron around map border (eliminates floating board void!)
  const mapW = W * S;
  const mapH = H * S;
  const pad = 28;
  const hCol = shadeCol(pal.grass, 0.78);
  const aY = -0.14;
  solid.addBox(-pad * 0.5, aY, mapH * 0.5, pad, 0.12, mapH + pad * 2, hCol, { topCol: hCol, spec: 0.04, noBottom: true });
  solid.addBox(mapW + pad * 0.5, aY, mapH * 0.5, pad, 0.12, mapH + pad * 2, hCol, { topCol: hCol, spec: 0.04, noBottom: true });
  solid.addBox(mapW * 0.5, aY, -pad * 0.5, mapW, 0.12, pad, hCol, { topCol: hCol, spec: 0.04, noBottom: true });
  solid.addBox(mapW * 0.5, aY, mapH + pad * 0.5, mapW, 0.12, pad, hCol, { topCol: hCol, spec: 0.04, noBottom: true });

  return {
    solid: solid.build(),
    water: water.build(),
    fireAnchors: fireAnchors.slice(0, 16)
  };
}

/**
 * Exact rooftop anchor for garrison sandbags/camo net matching addBuildingVariant() heights & footprint
 * so rooftop fortifications NEVER float in mid-air above shorter roofs or past building walls!
 */
export function getBuildingGarrisonAnchor3D(tile, gx = 0, gy = 0) {
  if (!tile || tile.type === 'ruins') {
    return { y: 0.44, ox: -0.06, oz: 0.04, scale: 0.88 };
  }
  const variant = ((gx * 7 + gy * 13 + (tile.variant || 0)) % 4 + 4) % 4;
  const isDamaged = Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
  if (variant === 0) {
    // 9-story Soviet panel high-rise (flat roof parapet at h + 0.10, elevator penthouse at x=-0.24)
    const h = isDamaged ? 1.95 : 2.48;
    return { y: h + 0.10, ox: 0.14, oz: 0.06, scale: 0.90 };
  }
  if (variant === 1) {
    // 5-story brick residential block with pitched roof
    const h = isDamaged ? 1.38 : 1.68;
    return { y: h + 0.22, ox: -0.08, oz: 0.04, scale: 0.80 };
  }
  if (variant === 2) {
    // Industrial factory workshop with sawtooth roof
    const h = 1.28;
    return { y: h + 0.22, ox: -0.08, oz: 0.06, scale: 0.85 };
  }
  // Variant 3: L-shaped corner concrete quarter (main wing centered at cx - 0.12, cz - 0.22)
  const h = isDamaged ? 1.54 : 1.96;
  return { y: h + 0.01, ox: -0.12, oz: -0.22, scale: 0.82 };
}

/**
 * 3D Garrison Fortification Overlay placed strictly on the rooftop parapet (local y = 0 = roof slab!):
 * Compact parapet-scale sandbags, low camo tarp, twin LMG barrels & faction pennant.
 */
export function buildGarrison3DMesh(isPlayer = true, isRuins = false) {
  const mb = new MeshBuilder3D();
  const iff = isPlayer ? [0.18, 0.68, 0.98] : [0.92, 0.26, 0.24];
  const netCol = [0.25, 0.33, 0.21];
  const bagCol = [0.46, 0.42, 0.33]; // Grounded weathered khaki sandbags (never loud beige!)
  // Compact parapet-scale sandbag nest flush against rooftop edge (height ~0.10, well below 1 floor!)
  mb.addSandbagRow(-0.28, 0.0, 0.20, 0.28, 0.20, 5, 2, bagCol, 0.032);
  mb.addSandbagRow(-0.28, 0.0, -0.18, -0.28, 0.18, 4, 1, bagCol, 0.030);
  // Low taut rooftop camo net canopy seated directly on the roof slab
  const canopyH = isRuins ? 0.19 : 0.22;
  for (const [px, pz] of [[-0.24, -0.16], [0.24, -0.16], [-0.24, 0.16], [0.24, 0.16]]) {
    mb.addCylinder(px, canopyH * 0.5, pz, 0.011, 0.011, canopyH, 'y', 5, [0.22, 0.20, 0.18]);
  }
  mb.addBox(0, canopyH, 0, 0.54, 0.028, 0.38, netCol, { spec: 0.08, heat: 0.14 });
  // Twin LMG barrels resting neatly on top of the sandbag parapet
  mb.addCylinder(-0.14, 0.11, 0.28, 0.012, 0.014, 0.24, 'z', 6, [0.18, 0.20, 0.22], { spec: 0.65, heat: 0.75 });
  mb.addCylinder( 0.14, 0.11, 0.28, 0.012, 0.014, 0.24, 'z', 6, [0.18, 0.20, 0.22], { spec: 0.65, heat: 0.75 });
  // Compact tactical faction flagstaff anchored on roof corner
  mb.addCylinder(0.24, 0.34, -0.16, 0.012, 0.015, 0.68, 'y', 6, [0.66, 0.70, 0.74]);
  mb.addBox(0.39, 0.58, -0.16, 0.28, 0.16, 0.024, iff, { spec: 0.25, heat: 0.35 });
  return mb.build();
}

export function buildTileOverlayQuad(cx, topY, cz, size, col, patternMode = 0, fillAlpha = 0.24, borderAlpha = 0.85) {
  const mb = new MeshBuilder3D();
  const h = size * 0.47;
  const y = topY + 0.048;
  if (fillAlpha > 0.01) {
    mb.addQuad(
      [cx - h, y, cz + h], [cx + h, y, cz + h], [cx + h, y, cz - h], [cx - h, y, cz - h],
      col,
      patternMode,
      fillAlpha
    );
  }
  if (borderAlpha > 0.01) {
    const bw = 0.085;
    const yb = y + 0.012;
    const h2 = h + 0.02;
    const addEdge = (x0, z0, x1, z1) => {
      mb.addQuad([x0, yb, z1], [x1, yb, z1], [x1, yb, z0], [x0, yb, z0], col, patternMode === 1 ? 1 : 0, borderAlpha);
    };
    addEdge(cx - h2, cz - h2, cx + h2, cz - h2 + bw);
    addEdge(cx - h2, cz + h2 - bw, cx + h2, cz + h2);
    addEdge(cx - h2, cz - h2, cx - h2 + bw, cz + h2);
    addEdge(cx + h2 - bw, cz - h2, cx + h2, cz + h2);
  }
  return mb;
}

export function buildEwDome3DMesh(radiusTiles = 3) {
  const mb = new MeshBuilder3D();
  const r = Math.max(1.2, radiusTiles * TILE_WORLD_SIZE);
  mb.addHemisphere(0, 0, 0, r, 8, 24, [0.64, 0.28, 0.96], 3.0, 1.0, false);
  return mb;
}

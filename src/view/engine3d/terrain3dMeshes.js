// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — 3D Battlefield Terrain, Bridges, Trenches,
// Multi-Variant Urban Buildings, Industrial Complexes, Forests & Garrisons.
// Static terrain batching keeps draw calls ultra-low (< 6ms @ 1920x1080).
// ═══════════════════════════════════════════════════════════════════════════

import { TILE_WORLD_SIZE, ELEV_WORLD_STEP } from './math3d.js';
import { MeshBuilder3D, makeRng3D, shadeCol, mixCol } from './meshBuilder.js';

function getBiomePalette(weather = 'clear') {
  if (weather === 'winter_frost') {
    return {
      grass: [0.64, 0.69, 0.72],
      dirt: [0.36, 0.34, 0.32],
      cliff: [0.30, 0.31, 0.33],
      road: [0.22, 0.24, 0.27],
      water: [0.16, 0.30, 0.42],
      foliage: [0.24, 0.33, 0.28],
      snowCap: true
    };
  }
  if (weather === 'mud_thaw') {
    return {
      grass: [0.24, 0.25, 0.16],
      dirt: [0.22, 0.17, 0.12],
      cliff: [0.20, 0.16, 0.12],
      road: [0.19, 0.20, 0.22],
      water: [0.11, 0.22, 0.30],
      foliage: [0.20, 0.24, 0.14],
      snowCap: false
    };
  }
  if (weather === 'fog_wind') {
    return {
      grass: [0.23, 0.28, 0.20],
      dirt: [0.25, 0.22, 0.17],
      cliff: [0.22, 0.20, 0.18],
      road: [0.21, 0.22, 0.25],
      water: [0.12, 0.25, 0.34],
      foliage: [0.18, 0.25, 0.17],
      snowCap: false
    };
  }
  return {
    grass: [0.26, 0.32, 0.20],
    dirt: [0.29, 0.24, 0.17],
    cliff: [0.25, 0.21, 0.17],
    road: [0.21, 0.22, 0.24],
    water: [0.10, 0.26, 0.38],
    foliage: [0.17, 0.27, 0.15],
    snowCap: false
  };
}

function addBuildingVariant(mb, cx, baseY, cz, variant, weather, isDamaged, rng) {
  const snow = weather === 'winter_frost';
  const darkWin = [0.06, 0.08, 0.11];
  const warmWin = [0.68, 0.44, 0.16];
  const roofCol = snow ? [0.72, 0.76, 0.80] : [0.26, 0.28, 0.31];

  const addWindowRows = (x, yStart, z, w, h, d, floors, cols, fireSeed) => {
    const stepY = h / Math.max(1, floors);
    const stepX = (w * 0.78) / Math.max(1, cols);
    for (let fl = 0; fl < floors; fl++) {
      const wy = yStart + stepY * (fl + 0.52);
      for (let c = 0; c < cols; c++) {
        const ox = -w * 0.39 + stepX * (c + 0.5);
        const lit = isDamaged && ((fl * 7 + c * 13 + fireSeed) % 11 === 0);
        const wCol = lit ? warmWin : darkWin;
        const heat = lit ? 0.92 : 0.14;
        // Front & back window recesses
        mb.addBox(x + ox, wy, z + d * 0.5 + 0.012, stepX * 0.56, stepY * 0.46, 0.03, wCol, { spec: 0.6, heat });
        mb.addBox(x + ox, wy, z - d * 0.5 - 0.012, stepX * 0.56, stepY * 0.46, 0.03, wCol, { spec: 0.6, heat });
      }
      // Side windows
      const sideCols = Math.max(2, Math.floor(cols * 0.65));
      const stepZ = (d * 0.74) / sideCols;
      for (let c = 0; c < sideCols; c++) {
        const oz = -d * 0.37 + stepZ * (c + 0.5);
        mb.addBox(x + w * 0.5 + 0.012, wy, z + oz, 0.03, stepY * 0.46, stepZ * 0.54, darkWin, { spec: 0.6, heat: 0.14 });
        mb.addBox(x - w * 0.5 - 0.012, wy, z + oz, 0.03, stepY * 0.46, stepZ * 0.54, darkWin, { spec: 0.6, heat: 0.14 });
      }
    }
  };

  if (variant === 0) {
    // ── Variant 0: 9-story Soviet Panel High-Rise (Панелька с лоджиями и лифтовой будкой) ──
    const w = 1.46, d = 1.18, h = isDamaged ? 1.85 : 2.35;
    const panel = [0.46, 0.48, 0.50];
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, panel, { topCol: roofCol, spec: 0.12, heat: 0.10 });
    // Protruding concrete balcony loggias on front & back
    const floors = isDamaged ? 4 : 5;
    for (let fl = 1; fl < floors; fl++) {
      const by = baseY + (h / floors) * (fl + 0.34);
      for (const ox of [-0.36, 0.36]) {
        mb.addBox(cx + ox, by, cz + d * 0.5 + 0.06, 0.40, 0.15, 0.12, shadeCol(panel, 0.88), { spec: 0.1 });
        mb.addBox(cx + ox, by, cz - d * 0.5 - 0.06, 0.40, 0.15, 0.12, shadeCol(panel, 0.88), { spec: 0.1 });
      }
    }
    addWindowRows(cx, baseY + 0.14, cz, w, h - 0.24, d, floors, 4, 3);
    // Rooftop concrete parapet & elevator penthouse
    mb.addBox(cx, baseY + h + 0.05, cz, w + 0.05, 0.10, d + 0.05, shadeCol(panel, 0.78), { topCol: roofCol });
    mb.addBox(cx - 0.22, baseY + h + 0.22, cz - 0.1, 0.48, 0.28, 0.44, shadeCol(panel, 0.84), { topCol: roofCol });
    // Rooftop TV/comms aerial
    mb.addCylinder(cx + 0.38, baseY + h + 0.38, cz + 0.2, 0.014, 0.014, 0.55, 'y', 5, [0.35, 0.38, 0.42]);
  } else if (variant === 1) {
    // ── Variant 1: 5-story Weathered Brick Residential Block (Кирпичная пятиэтажка) ──
    const w = 1.48, d = 1.24, h = isDamaged ? 1.32 : 1.62;
    const brick = [0.47, 0.31, 0.25];
    const trim = [0.54, 0.50, 0.44];
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, brick, { topCol: roofCol, spec: 0.1, heat: 0.11 });
    // Concrete plinth & cornice strip
    mb.addBox(cx, baseY + 0.10, cz, w + 0.06, 0.20, d + 0.06, [0.34, 0.35, 0.37]);
    mb.addBox(cx, baseY + h - 0.04, cz, w + 0.08, 0.09, d + 0.08, trim, { topCol: roofCol });
    addWindowRows(cx, baseY + 0.22, cz, w, h - 0.32, d, 3, 4, 7);
    // Sloped slate hip roof + brick chimneys
    mb.addBox(cx, baseY + h + 0.16, cz, w * 0.96, 0.26, d * 0.94, snow ? [0.75, 0.79, 0.83] : [0.28, 0.25, 0.24], {
      taperTopX: 0.58, taperTopZ: 0.32
    });
    mb.addBox(cx + 0.32, baseY + h + 0.32, cz - 0.12, 0.18, 0.28, 0.18, shadeCol(brick, 0.85));
  } else if (variant === 2) {
    // ── Variant 2: Industrial Factory Workshop / Steel Hangar (Заводской цех с трубой) ──
    const w = 1.62, d = 1.36, h = 1.24;
    const wall = [0.36, 0.39, 0.42];
    const rust = [0.38, 0.26, 0.20];
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, wall, { topCol: roofCol, spec: 0.28 });
    // Sawtooth steel roof trusses
    for (const ox of [-0.42, 0.0, 0.42]) {
      mb.addBox(cx + ox, baseY + h + 0.14, cz, 0.38, 0.24, d * 0.96, shadeCol(wall, 0.82), {
        taperTopX: 0.25, shiftTopX: -0.10, topCol: roofCol
      });
    }
    // Wide dark industrial loading bay + ribbon skylight windows
    mb.addBox(cx - 0.22, baseY + 0.34, cz + d * 0.5 + 0.015, 0.52, 0.64, 0.04, darkWin);
    mb.addBox(cx + 0.36, baseY + 0.72, cz + d * 0.5 + 0.015, 0.46, 0.24, 0.04, [0.16, 0.22, 0.28], { spec: 0.5 });
    // Tall industrial smokestack chimney with red/white band
    mb.addCylinder(cx + 0.56, baseY + h + 0.72, cz - 0.42, 0.11, 0.17, 1.55, 'y', 8, rust, { heat: 0.35 });
    mb.addCylinder(cx + 0.56, baseY + h + 1.28, cz - 0.42, 0.118, 0.124, 0.20, 'y', 8, [0.76, 0.24, 0.20]);
  } else {
    // ── Variant 3: L-Shaped Corner Concrete Block (Угловой жилой квартал) ──
    const h = isDamaged ? 1.48 : 1.88;
    const conc = [0.42, 0.43, 0.41];
    mb.addBox(cx - 0.12, baseY + h * 0.5, cz - 0.22, 1.38, h, 0.78, conc, { topCol: roofCol });
    mb.addBox(cx - 0.36, baseY + h * 0.45, cz + 0.28, 0.86, h * 0.9, 0.76, shadeCol(conc, 0.95), { topCol: roofCol });
    addWindowRows(cx - 0.12, baseY + 0.18, cz - 0.22, 1.38, h - 0.3, 0.78, 4, 3, 11);
    // Courtyard sandbag barricade
    mb.addSandbagRow(cx + 0.12, baseY, cz + 0.25, cx + 0.62, cz + 0.55, 4, 2);
  }

  // Optional scorch rubble piles at damaged building base
  if (isDamaged) {
    for (let i = 0; i < 4; i++) {
      const rx = cx + (rng() - 0.5) * 1.55;
      const rz = cz + (rng() - 0.5) * 1.35;
      mb.addBox(rx, baseY + 0.08, rz, 0.26, 0.16, 0.22, [0.34, 0.33, 0.32], { rotY: rng() * 3 });
    }
  }
}

function addRuinsCluster(mb, cx, baseY, cz, weather, rng) {
  const conc = [0.38, 0.39, 0.39];
  const dark = [0.18, 0.17, 0.16];
  // Broken corner standing walls
  mb.addBox(cx - 0.42, baseY + 0.42, cz - 0.36, 0.72, 0.84, 0.16, conc, { rotY: 0.08 });
  mb.addBox(cx - 0.72, baseY + 0.34, cz - 0.04, 0.16, 0.68, 0.68, shadeCol(conc, 0.92));
  // Collapsed angled concrete floor slabs + sticking steel rebar
  mb.addBox(cx + 0.16, baseY + 0.22, cz + 0.14, 0.88, 0.12, 0.74, shadeCol(conc, 0.84), { rotZ: -0.32, rotY: 0.25 });
  mb.addBox(cx - 0.10, baseY + 0.12, cz + 0.36, 0.66, 0.14, 0.52, dark, { rotX: 0.22 });
  for (let i = 0; i < 6; i++) {
    const rx = cx + (rng() - 0.5) * 1.3;
    const rz = cz + (rng() - 0.5) * 1.2;
    mb.addBox(rx, baseY + 0.08 + rng() * 0.12, rz, 0.24 + rng() * 0.2, 0.14 + rng() * 0.14, 0.22 + rng() * 0.18, shadeCol(conc, 0.7 + rng() * 0.28), {
      rotY: rng() * 3.1, rotZ: (rng() - 0.5) * 0.4
    });
  }
  // Exposed rebar spikes
  for (let r = 0; r < 4; r++) {
    mb.addCylinder(cx - 0.35 + r * 0.24, baseY + 0.62, cz - 0.34, 0.012, 0.012, 0.42, 'y', 4, [0.32, 0.22, 0.16], {
      rotZ: (rng() - 0.5) * 0.5
    });
  }
  if (weather === 'winter_frost') {
    mb.addBox(cx + 0.16, baseY + 0.30, cz + 0.14, 0.52, 0.05, 0.48, [0.76, 0.80, 0.84], { rotZ: -0.32, rotY: 0.25 });
  }
}

function addForestCluster(mb, cx, baseY, cz, weather, scorched, rng) {
  const trunkCol = scorched ? [0.14, 0.12, 0.11] : [0.27, 0.20, 0.14];
  const pal = getBiomePalette(weather);
  const count = 4;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rng() * 0.7;
    const dist = 0.26 + rng() * 0.42;
    const tx = cx + Math.cos(a) * dist;
    const tz = cz + Math.sin(a) * dist;
    const h = 0.75 + rng() * 0.55;
    mb.addCylinder(tx, baseY + h * 0.38, tz, 0.045, 0.075, h * 0.78, 'y', 6, trunkCol, {
      rotZ: scorched ? (rng() - 0.5) * 0.25 : 0
    });
    if (scorched) {
      // Splintered charred branches
      mb.addCylinder(tx + 0.08, baseY + h * 0.62, tz, 0.016, 0.025, 0.28, 'y', 4, trunkCol, { rotZ: 0.7 });
      mb.addCylinder(tx - 0.08, baseY + h * 0.50, tz + 0.05, 0.015, 0.024, 0.24, 'y', 4, trunkCol, { rotZ: -0.65 });
    } else {
      // Multi-tier conifer / deciduous crown
      const fCol = shadeCol(pal.foliage, 0.86 + rng() * 0.28);
      mb.addCylinder(tx, baseY + h * 0.62, tz, 0.02, 0.34, 0.46, 'y', 7, fCol, { spec: 0.06, heat: 0.06 });
      mb.addCylinder(tx, baseY + h * 0.88, tz, 0.01, 0.26, 0.42, 'y', 7, shadeCol(fCol, 1.12), { spec: 0.06, heat: 0.06 });
      if (pal.snowCap) {
        mb.addCylinder(tx, baseY + h * 1.02, tz, 0.01, 0.18, 0.16, 'y', 7, [0.80, 0.84, 0.88], { spec: 0.12, heat: 0.04 });
      }
    }
  }
}

function addTrench3D(mb, cx, baseY, cz, pal) {
  // Earthen parapet rims forming a recessed zigzag fighting trench with timber lining & sandbags
  const berm = shadeCol(pal.dirt, 0.92);
  const darkPit = [0.10, 0.085, 0.07];
  const log = [0.34, 0.24, 0.15];
  mb.addBox(cx, baseY + 0.015, cz, 1.38, 0.03, 0.62, darkPit, { rotY: 0.26 });
  // Timber log walls inside trench
  mb.addBox(cx, baseY + 0.11, cz - 0.34, 1.36, 0.18, 0.08, log, { rotY: 0.26 });
  mb.addBox(cx, baseY + 0.11, cz + 0.34, 1.36, 0.18, 0.08, log, { rotY: 0.26 });
  // Outer earth berms
  mb.addBox(cx, baseY + 0.12, cz - 0.50, 1.52, 0.22, 0.28, berm, { taperTopZ: 0.5, rotY: 0.26 });
  mb.addBox(cx, baseY + 0.12, cz + 0.50, 1.52, 0.22, 0.28, berm, { taperTopZ: 0.5, rotY: 0.26 });
  // Sandbag firing lip
  mb.addSandbagRow(cx - 0.62, baseY + 0.16, cz - 0.42, cx + 0.62, cz - 0.14, 5, 2);
}

function addCrater3D(mb, cx, baseY, cz, pal) {
  const rim = shadeCol(pal.dirt, 0.78);
  const pit = [0.08, 0.07, 0.065];
  mb.addCylinder(cx, baseY + 0.07, cz, 0.74, 0.88, 0.14, 'y', 10, rim, { spec: 0.08, heat: 0.16 });
  mb.addCylinder(cx, baseY + 0.09, cz, 0.52, 0.44, 0.15, 'y', 10, pit, { spec: 0.05, heat: 0.26 });
}

function addCzechHedgehog(mb, x, y, z) {
  const steel = [0.24, 0.22, 0.20];
  mb.addBox(x, y + 0.18, z, 0.42, 0.055, 0.055, steel, { rotZ: 0.72, rotY: 0.2, spec: 0.5 });
  mb.addBox(x, y + 0.18, z, 0.42, 0.055, 0.055, steel, { rotZ: -0.72, rotY: 1.25, spec: 0.5 });
  mb.addBox(x, y + 0.18, z, 0.42, 0.055, 0.055, steel, { rotZ: 0.72, rotY: 2.3, spec: 0.5 });
}

function addBridge3D(mb, cx, baseY, cz, alongX) {
  const conc = [0.46, 0.47, 0.49];
  const deck = [0.22, 0.23, 0.25];
  const rotY = alongX ? 0 : Math.PI * 0.5;
  // Twin heavy concrete piers descending deep into riverbed
  for (const off of [-0.62, 0.62]) {
    const px = alongX ? cx + off : cx;
    const pz = alongX ? cz : cz + off;
    mb.addBox(px, baseY - 0.36, pz, alongX ? 0.30 : 1.48, 0.74, alongX ? 1.48 : 0.30, shadeCol(conc, 0.85));
  }
  // Roadway slab
  mb.addBox(cx, baseY + 0.05, cz, TILE_WORLD_SIZE + 0.08, 0.16, 1.56, deck, { rotY, topCol: deck });
  // Concrete side guardrails + bridge lamp posts
  for (const side of [-0.74, 0.74]) {
    const gx = alongX ? cx : cx + side;
    const gz = alongX ? cz + side : cz;
    mb.addBox(gx, baseY + 0.22, gz, alongX ? TILE_WORLD_SIZE : 0.12, 0.22, alongX ? 0.12 : TILE_WORLD_SIZE, conc);
  }
  // Dashed road centerline
  mb.addBox(cx, baseY + 0.14, cz, alongX ? 0.85 : 0.08, 0.02, alongX ? 0.08 : 0.85, [0.76, 0.70, 0.42]);
}

function addFieldBunker3D(mb, cx, baseY, cz) {
  const dirt = [0.28, 0.24, 0.18];
  const log = [0.36, 0.26, 0.16];
  mb.addBox(cx, baseY + 0.28, cz, 1.46, 0.56, 1.24, dirt, { taperTopX: 0.86, taperTopZ: 0.84 });
  for (let i = -0.46; i <= 0.46; i += 0.15) {
    mb.addCylinder(cx, baseY + 0.58, cz + i, 0.065, 0.065, 1.32, 'x', 6, log);
  }
  // Firing embrasure + sandbags
  mb.addBox(cx, baseY + 0.34, cz + 0.62, 0.62, 0.15, 0.08, [0.05, 0.06, 0.07]);
  mb.addSandbagRow(cx - 0.64, baseY, cz + 0.66, cx + 0.64, cz + 0.66, 5, 2);
}

/**
 * Build static batched 3D terrain + buildings + roads + bridges + trenches + trees
 * AND animated river water mesh for the entire map.
 */
export function buildBattlefieldTerrain3D(state, destroyedBridgeSet = null) {
  const solid = new MeshBuilder3D();
  const water = new MeshBuilder3D();
  if (!state || !state.grid) return { solid: solid.build(), water: water.build() };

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

      // ── 1. Extruded Tile Base Block (recessed riverbed for water) ──
      if (tType === 'water') {
        // Dark submerged riverbed slab
        solid.addBox(cx, -0.58, cz, S, 0.42, S, [0.12, 0.14, 0.15], {
          topCol: [0.14, 0.16, 0.17],
          noBottom: true
        });
        // Check adjacent land tiles to add bank shore foam weight
        const nearBank =
          !isType(gx - 1, gy, ['water']) || !isType(gx + 1, gy, ['water']) ||
          !isType(gx, gy - 1, ['water']) || !isType(gx, gy + 1, ['water']) ||
          isType(gx - 1, gy, ['bridge']) || isType(gx + 1, gy, ['bridge']) ||
          isType(gx, gy - 1, ['bridge']) || isType(gx, gy + 1, ['bridge']);
        const foam = nearBank ? 0.85 : 0.12;
        const wy = -0.18;
        const hs = S * 0.5;
        // 4 sub-quads for smooth animated vertex wave motion!
        const sub = [[-hs, -hs], [0, -hs], [-hs, 0], [0, 0]];
        for (const [ox, oz] of sub) {
          const x0 = cx + ox, x1 = cx + ox + hs;
          const z0 = cz + oz, z1 = cz + oz + hs;
          water.addQuad(
            [x0, wy, z1], [x1, wy, z1], [x1, wy, z0], [x0, wy, z0],
            pal.water,
            foam,
            1.0
          );
        }

        // If a bridge was demolished here, render collapsed sunken concrete span in the water!
        if (destroyedBridgeSet && destroyedBridgeSet.has(`${gx},${gy}`)) {
          solid.addBox(cx - 0.35, -0.16, cz, 0.95, 0.16, 1.32, [0.34, 0.35, 0.37], { rotZ: -0.34 });
          solid.addBox(cx + 0.45, -0.22, cz + 0.1, 0.82, 0.16, 1.24, [0.30, 0.31, 0.33], { rotZ: 0.42, rotY: 0.14 });
        }
        continue;
      }

      if (tType === 'bridge') {
        // Riverbed + live flowing water UNDER the 3D bridge!
        solid.addBox(cx, -0.58, cz, S, 0.42, S, [0.12, 0.14, 0.15], { noBottom: true });
        const wy = -0.18;
        const hs = S * 0.5;
        water.addQuad([cx - hs, wy, cz + hs], [cx + hs, wy, cz + hs], [cx + hs, wy, cz - hs], [cx - hs, wy, cz - hs], pal.water, 0.92, 1.2);
        const alongX =
          isType(gx - 1, gy, ['road', 'bridge']) || isType(gx + 1, gy, ['road', 'bridge']) ||
          (!isType(gx, gy - 1, ['road', 'bridge']) && !isType(gx, gy + 1, ['road', 'bridge']));
        addBridge3D(solid, cx, Math.max(0.05, topY), cz, alongX);
        continue;
      }

      // Solid land prism down to tabletop base y = -0.68
      const baseBot = -0.68;
      const slabH = topY - baseBot;
      const variation = 0.92 + rng() * 0.15;
      let topCol = shadeCol(pal.grass, variation);
      if (tType === 'road') topCol = pal.road;
      else if (tType === 'crater' || tType === 'trench' || tType === 'minefield') topCol = shadeCol(pal.dirt, variation);
      else if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') topCol = [0.27, 0.28, 0.29];

      solid.addBox(cx, baseBot + slabH * 0.5, cz, S, slabH, S, pal.cliff, {
        topCol,
        sideCol: shadeCol(pal.cliff, 0.86),
        spec: tType === 'road' ? 0.22 : 0.08,
        heat: 0.08,
        noBottom: true
      });

      // ── 2. Tile-Specific 3D Props & Architecture ──
      if (tType === 'road') {
        const horiz = isType(gx - 1, gy, ['road', 'bridge']) || isType(gx + 1, gy, ['road', 'bridge']);
        const vert = isType(gx, gy - 1, ['road', 'bridge']) || isType(gx, gy + 1, ['road', 'bridge']);
        if (horiz || !vert) {
          solid.addBox(cx, topY + 0.02, cz, S, 0.04, 1.38, pal.road, { topCol: shadeCol(pal.road, 1.06) });
          solid.addBox(cx, topY + 0.045, cz, 0.72, 0.015, 0.08, [0.68, 0.62, 0.38]);
          // Side curbs
          solid.addBox(cx, topY + 0.04, cz - 0.73, S, 0.07, 0.10, [0.42, 0.43, 0.45]);
          solid.addBox(cx, topY + 0.04, cz + 0.73, S, 0.07, 0.10, [0.42, 0.43, 0.45]);
        }
        if (vert) {
          solid.addBox(cx, topY + 0.02, cz, 1.38, 0.04, S, pal.road, { topCol: shadeCol(pal.road, 1.06) });
          solid.addBox(cx, topY + 0.045, cz, 0.08, 0.015, 0.72, [0.68, 0.62, 0.38]);
        }
        // Occasional street lamppost or Czech anti-tank hedgehog along road shoulder
        if ((gx + gy) % 3 === 0) {
          solid.addCylinder(cx + 0.78, topY + 0.45, cz - 0.78, 0.025, 0.035, 0.90, 'y', 5, [0.34, 0.36, 0.40]);
          solid.addBox(cx + 0.68, topY + 0.89, cz - 0.78, 0.22, 0.04, 0.06, [0.78, 0.72, 0.50], { heat: 0.35 });
        } else if ((gx * 5 + gy * 7) % 11 === 0) {
          addCzechHedgehog(solid, cx - 0.74, topY, cz + 0.74);
        }
      } else if (tType === 'building' || tType === 'urban_block') {
        const variant = (gx * 7 + gy * 13 + (tile.variant || 0)) % 4;
        const isDamaged = Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
        addBuildingVariant(solid, cx, topY, cz, variant, weather, isDamaged, rng);
      } else if (tType === 'ruins') {
        addRuinsCluster(solid, cx, topY, cz, weather, rng);
      } else if (tType === 'forest') {
        const scorched = Boolean(tile.scorched || tile.damaged);
        addForestCluster(solid, cx, topY, cz, weather, scorched, rng);
      } else if (tType === 'trench') {
        addTrench3D(solid, cx, topY, cz, pal);
      } else if (tType === 'crater') {
        addCrater3D(solid, cx, topY, cz, pal);
      } else if (tType === 'bunker') {
        addFieldBunker3D(solid, cx, topY, cz);
      } else if (tType === 'minefield') {
        // Subtle hazard stakes & buried AT mine discs
        for (let m = 0; m < 4; m++) {
          const mx = cx + (rng() - 0.5) * 1.25;
          const mz = cz + (rng() - 0.5) * 1.25;
          solid.addCylinder(mx, topY + 0.025, mz, 0.11, 0.12, 0.05, 'y', 7, [0.28, 0.31, 0.22]);
        }
        solid.addCylinder(cx - 0.65, topY + 0.16, cz - 0.65, 0.015, 0.015, 0.32, 'y', 4, [0.76, 0.22, 0.18]);
      } else if (tType === 'grass' && rng() < 0.24) {
        // Subtle field grass tuft / low boulder / fence post for rich depth
        solid.addBox(cx + (rng() - 0.5) * 1.1, topY + 0.06, cz + (rng() - 0.5) * 1.1, 0.18, 0.12, 0.15, shadeCol(pal.cliff, 1.15), {
          rotY: rng() * 3
        });
      }
    }
  }

  return {
    solid: solid.build(),
    water: water.build()
  };
}

/**
 * 3D Garrison Fortification Overlay placed on any occupied building/ruins tile:
 * Window sandbags, rooftop camo net on poles, radio/ATGM mast & faction pennant!
 */
export function buildGarrison3DMesh(isPlayer = true, isRuins = false) {
  const mb = new MeshBuilder3D();
  const iff = isPlayer ? [0.18, 0.68, 0.98] : [0.92, 0.26, 0.24];
  const roofY = isRuins ? 0.82 : 2.38;
  // Rooftop camo net canopy on 4 corner poles
  const netCol = [0.26, 0.34, 0.22];
  for (const [px, pz] of [[-0.42, -0.34], [0.42, -0.34], [-0.42, 0.34], [0.42, 0.34]]) {
    mb.addCylinder(px, roofY + 0.18, pz, 0.016, 0.016, 0.36, 'y', 5, [0.22, 0.20, 0.18]);
  }
  mb.addBox(0, roofY + 0.36, 0, 0.94, 0.045, 0.76, netCol, { spec: 0.08, heat: 0.14 });
  // Sandbags stacked along roof parapet & front windows
  mb.addSandbagRow(-0.56, roofY, 0.46, 0.56, 0.46, 4, 2);
  if (!isRuins) {
    mb.addSandbagRow(-0.56, 0.96, 0.62, 0.56, 0.62, 4, 1);
  }
  // Comms mast + bright faction garrison crest flag
  mb.addCylinder(0.48, roofY + 0.48, -0.38, 0.018, 0.022, 0.96, 'y', 6, [0.68, 0.72, 0.76]);
  mb.addBox(0.68, roofY + 0.84, -0.38, 0.38, 0.22, 0.03, iff, { spec: 0.25, heat: 0.35 });
  return mb.build();
}

/**
 * 3D Tile Contour Frame & Fill Mesh (used for Green move, Amber attack, Dashed depth & Hatched LOS).
 */
export function buildTileOverlayQuad(cx, topY, cz, size, col, patternMode = 0, fillAlpha = 0.24, borderAlpha = 0.85) {
  const mb = new MeshBuilder3D();
  const h = size * 0.47;
  const y = topY + 0.045;
  // Subtle interior fill
  if (fillAlpha > 0.01) {
    mb.addQuad(
      [cx - h, y, cz + h], [cx + h, y, cz + h], [cx + h, y, cz - h], [cx - h, y, cz - h],
      col,
      patternMode,
      fillAlpha
    );
  }
  // Crisp outer perimeter border ribbon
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

/**
 * 3D Volumetric Violet EW Jammer Hemisphere Dome (radius in grid tiles).
 */
export function buildEwDome3DMesh(radiusTiles = 3) {
  const mb = new MeshBuilder3D();
  const r = Math.max(1.2, radiusTiles * TILE_WORLD_SIZE);
  // patternMode = 3.0 triggers animated interference waves + Fresnel rim in overlay shader!
  mb.addHemisphere(0, 0, 0, r, 8, 24, [0.64, 0.28, 0.96], 3.0, 1.0, false);
  return mb.build();
}

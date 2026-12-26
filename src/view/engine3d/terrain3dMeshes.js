// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Stage 2: Continuous Smooth Heightmap Terrain,
// Alpha-Cutout Crossed Branch-Card Trees & Textured Soviet Frontline Cities
// ZERO Minecraft stepped tile cliffs, ZERO green cone trees, ZERO pool-blue!
// ═══════════════════════════════════════════════════════════════════════════

import { TILE_WORLD_SIZE, ELEV_WORLD_STEP } from './math3d.js';
import { MeshBuilder3D, makeRng3D, shadeCol, mixCol } from './meshBuilder.js';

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
  // Grim Eastern-Front Overcast Autumn Steppe (muted khaki-olive grass, raw dark chernozem, murky river!)
  return {
    grass: [0.22, 0.24, 0.16],
    dirt: [0.21, 0.17, 0.12],
    mudBank: [0.16, 0.14, 0.10],
    road: [0.17, 0.18, 0.20],
    water: [0.065, 0.092, 0.084],
    foliageTint: [1.14, 1.12, 1.02],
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

/**
 * Step 4.5: Lightweight procedural low-poly (~205..245 triangles, 0 new draw calls, 0 new sampler2D)
 * burnt & rusted Soviet civilian sedan (VAZ-2106 / Moskvich) & cab-over loaf van (UAZ-452 «Буханка»):
 *   - Deformed slumped hull with thin blown-out window pillars
 *   - Hollowed sunken wheel-well arches + bare fire-blackened steel rims (1 wheel canted)
 *   - Warped ajar hood exposing charred engine bay
 *   - Matte soot-black char blended with warm flaking orange-brown rust scale (`R > G > B`) + ash ground stain
 *   - Optional `clampBox` strictly confines every vertex within off-walkable bounds (`maxOverhangIntoWalkableM = 0`).
 */
export function emitBurntSovietWreck3D(mb, cx, baseY, cz, yaw = 0.25, kind = 'sedan', scale = 1.0, seed = 1, clampBox = null) {
  const isVan = kind === 'uaz_van';
  const startVerts = mb.vertexCount || Math.floor((mb.data?.length || 0) / 11);

  // Linear-calibrated matte soot char + muted dusty-olive / rusty-sand scorched hull (renders post-gamma at `#4c4233 .. #5e503d`, 0 orange!)
  const ashStain        = [0.014, 0.013, 0.014];
  const sootDeep        = [0.016, 0.016, 0.018];
  const sootBody        = [0.038, 0.036, 0.034];
  const westVan = isVan && cx < 0;
  const rustScaleBright = westVan ? [0.24, 0.19, 0.10] : [0.178, 0.142, 0.096]; // post-gamma #5e503d
  const rustScaleMid    = westVan ? [0.19, 0.15, 0.08] : [0.132, 0.108, 0.074]; // post-gamma #4c4233
  const rustScaleDark   = [0.088, 0.074, 0.052];
  const scorchedPaint   = westVan ? [0.26, 0.20, 0.11] : isVan
    ? ((seed & 1) ? [0.122, 0.102, 0.068] : [0.144, 0.116, 0.078])
    : ((seed & 1) ? [0.152, 0.124, 0.084] : [0.128, 0.106, 0.073]);
  const rimChar      = [0.030, 0.029, 0.031];
  const rimRustHub   = [0.108, 0.088, 0.062];

  const c = Math.cos(yaw), s = Math.sin(yaw);
  const slumpRoll = ((seed & 1) ? 1 : -1) * 0.072;
  const pt = (lx, ly, lz) => [
    cx + (lx * c + lz * s) * scale,
    baseY + ly * scale,
    cz + (-lx * s + lz * c) * scale
  ];

  const L = isVan ? 1.82 : 1.72;
  const W = isVan ? 0.76 : 0.72;

  // 1) Irregular ash & soot burn stain under chassis (y = baseY + 0.005m, 2 tris)
  {
    const hl = L * 0.58 * scale;
    const hw = W * 0.66 * scale;
    const py = baseY + 0.005;
    mb.addQuad(
      [cx - hl * c - hw * s, py, cz + hl * s - hw * c],
      [cx + hl * c - hw * s, py, cz - hl * s - hw * c],
      [cx + hl * c + hw * s, py, cz - hl * s + hw * c],
      [cx - hl * c + hw * s, py, cz + hl * s + hw * c],
      ashStain, 0.03, 0.0
    );
  }

  // 2) Sunken lower chassis pan + crumpled rusted front/rear bumpers (30 tris)
  const [panX, panY, panZ] = pt(0, 0.10, 0);
  mb.addBox(panX, panY, panZ, L * 0.92 * scale, 0.08 * scale, W * 0.86 * scale, sootDeep, {
    rotY: yaw, rotZ: slumpRoll, noBottom: true, spec: 0.05, heat: 0.02
  });
  for (const endS of [-1, 1]) {
    const [bx, by, bz] = pt(endS * (L * 0.49), 0.125 + (endS > 0 ? -0.012 : 0.010), 0);
    mb.addBox(bx, by, bz, 0.055 * scale, 0.062 * scale, W * 0.94 * scale, endS > 0 ? rustScaleMid : sootBody, {
      rotY: yaw + endS * 0.05, rotZ: endS * 0.06, topCol: rustScaleBright, noBottom: true, spec: 0.14, heat: 0.04
    });
  }

  // 3) 4 Hollowed dark wheel-well arches + 4 slumped bare burnt steel wheel rims (strictly ~214..234 total tris per hull!)
  const wbX = isVan ? 0.52 : 0.51;
  const trZ = W * 0.46;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const canted = (sx > 0 && sz > 0);
      const [ax, ay, az] = pt(sx * wbX, 0.165, sz * (W * 0.39));
      mb.addBox(ax, ay, az, 0.27 * scale, 0.15 * scale, 0.12 * scale, sootDeep, {
        rotY: yaw, noBottom: true, spec: 0.03, heat: 0.0
      });
      const [wx, wy, wz] = pt(sx * wbX, canted ? 0.086 : 0.102, sz * trZ);
      mb.addCylinder(wx, wy, wz, 0.104 * scale, 0.104 * scale, 0.070 * scale, 'z', 5, canted ? rimRustHub : rimChar, {
        rotY: yaw + (canted ? 0.16 : -0.03),
        rotX: canted ? (sz * 0.22) : (sz * 0.05),
        spec: 0.10,
        heat: 0.03
      });
    }
  }

  // Slim 2-quad L-section window pillar emitter (4 tris vs 10 tris -> keeps full hull strictly inside 180..260 tris!)
  const emitSlimPillar = (lx, yMid, lz, hP, tiltZ, colP) => {
    const hw = 0.022, hy = hP * 0.5;
    const dxT = Math.sin(tiltZ) * hy;
    const pB0 = pt(lx - dxT - hw, yMid - hy, lz);
    const pB1 = pt(lx - dxT + hw, yMid - hy, lz);
    const pT1 = pt(lx + dxT + hw, yMid + hy, lz);
    const pT0 = pt(lx + dxT - hw, yMid + hy, lz);
    mb.addQuad(pB0, pB1, pT1, pT0, colP, 0.10, 0.04);
    mb.addQuad(pT0, pT1, pB1, pB0, colP, 0.10, 0.04);
  };

  if (!isVan) {
    // ── ARCHETYPE A: Crumpled Burnt & Muted Dusty-Olive / Rusty-Sand Sedan (`#4c4233 .. #5e503d`, dark hollow windows, 0 emissive) ──
    const [midX, midY, midZ] = pt(-0.04, 0.21, 0);
    mb.addBox(midX, midY, midZ, 0.82 * scale, 0.185 * scale, W * scale, scorchedPaint, {
      rotY: yaw, rotZ: slumpRoll, topCol: sootDeep, sideCol: rustScaleMid, noBottom: true, spec: 0.07, heat: 0.0
    });
    const [fendX, fendY, fendZ] = pt(0.55, 0.195, 0.01);
    mb.addBox(fendX, fendY, fendZ, 0.47 * scale, 0.165 * scale, W * 0.94 * scale, rustScaleMid, {
      rotY: yaw - 0.04, rotZ: slumpRoll * 1.25, topCol: sootDeep, sideCol: rustScaleBright, noBottom: true, spec: 0.07, heat: 0.0, taperTopX: 0.88
    });
    const [engX, engY, engZ] = pt(0.54, 0.25, 0);
    mb.addBox(engX, engY, engZ, 0.28 * scale, 0.09 * scale, W * 0.52 * scale, sootBody, {
      rotY: yaw + 0.06, topCol: sootDeep, noBottom: true, spec: 0.05, heat: 0.0
    });
    // Buckled crumpled hood in matte rusty-sand / dusty-olive (`heat: 0.0`)
    const [hdX, hdY, hdZ] = pt(0.52, 0.325, 0.015);
    mb.addBox(hdX, hdY, hdZ, 0.45 * scale, 0.025 * scale, W * 0.86 * scale, rustScaleMid, {
      rotY: yaw + 0.05, rotZ: -0.21, rotX: 0.09, topCol: rustScaleBright, sideCol: rustScaleDark, noBottom: true, spec: 0.08, heat: 0.0, taperTopZ: 0.86
    });
    const [trkX, trkY, trkZ] = pt(-0.61, 0.215, -0.01);
    mb.addBox(trkX, trkY, trkZ, 0.40 * scale, 0.18 * scale, W * 0.93 * scale, rustScaleDark, {
      rotY: yaw + 0.03, rotZ: slumpRoll, topCol: rustScaleMid, sideCol: scorchedPaint, noBottom: true, spec: 0.07, heat: 0.0, taperTopX: 0.86
    });
    // Deep pitch-dark empty window & cabin interior void
    const [cabVoidX, cabVoidY, cabVoidZ] = pt(-0.06, 0.295, 0);
    mb.addBox(cabVoidX, cabVoidY, cabVoidZ, 0.70 * scale, 0.15 * scale, W * 0.80 * scale, sootDeep, {
      rotY: yaw, noBottom: true, spec: 0.02, heat: 0.0
    });
    const [rfX, rfY, rfZ] = pt(-0.09, 0.465, 0);
    mb.addBox(rfX, rfY, rfZ, 0.59 * scale, 0.028 * scale, W * 0.75 * scale, rustScaleDark, {
      rotY: yaw, rotZ: slumpRoll * 1.6, rotX: 0.05, topCol: rustScaleMid, sideCol: sootBody, noBottom: true, spec: 0.07, heat: 0.0
    });
    // Charred cabin roof burn-through patch breaking up roof plane (2 tris)
    mb.addQuad(
      pt(-0.24, 0.504, -W * 0.24),
      pt( 0.08, 0.504, -W * 0.26),
      pt( 0.10, 0.504,  W * 0.22),
      pt(-0.22, 0.504,  W * 0.26),
      sootDeep, 0.03, 0.0
    );
    const pillars = [
      { lx: 0.24, tilt: -0.44, h: 0.20 },
      { lx: -0.06, tilt: 0.0, h: 0.18 },
      { lx: -0.37, tilt: 0.42, h: 0.20 }
    ];
    for (const side of [-1, 1]) {
      for (let pi = 0; pi < pillars.length; pi++) {
        const pl = pillars[pi];
        emitSlimPillar(pl.lx, 0.39, side * W * 0.40, pl.h, pl.tilt, pi === 0 ? rustScaleMid : sootBody);
      }
    }
    const [grX, grY, grZ] = pt(0.81, 0.21, 0);
    mb.addBox(grX, grY, grZ, 0.03 * scale, 0.10 * scale, W * 0.82 * scale, sootDeep, {
      rotY: yaw, noBottom: true, spec: 0.04, heat: 0.0
    });
  } else {
    // ── ARCHETYPE B: Burnt & Rusted Soviet UAZ-452 «Буханка» Cab-Over Loaf Van (~234 tris) ──
    const [lowX, lowY, lowZ] = pt(0.0, 0.25, 0);
    mb.addBox(lowX, lowY, lowZ, L * 0.96 * scale, 0.27 * scale, W * scale, scorchedPaint, {
      rotY: yaw, rotZ: slumpRoll, topCol: sootDeep, sideCol: rustScaleMid, noBottom: true, spec: 0.12, heat: 0.06
    });
    const [noseX, noseY, noseZ] = pt(0.62, 0.27, 0);
    mb.addBox(noseX, noseY, noseZ, 0.50 * scale, 0.26 * scale, W * 0.98 * scale, rustScaleBright, {
      rotY: yaw, rotZ: slumpRoll, topCol: rustScaleMid, sideCol: rustScaleBright, noBottom: true, spec: 0.14, heat: 0.07
    });
    const [drX, drY, drZ] = pt(0.14, 0.28, W * 0.52);
    mb.addBox(drX, drY, drZ, 0.42 * scale, 0.24 * scale, 0.026 * scale, rustScaleMid, {
      rotY: yaw - 0.18, rotX: 0.08, topCol: rustScaleBright, noBottom: true, spec: 0.13, heat: 0.06
    });
    const [inX, inY, inZ] = pt(-0.04, 0.46, 0);
    mb.addBox(inX, inY, inZ, L * 0.80 * scale, 0.24 * scale, W * 0.78 * scale, sootDeep, {
      rotY: yaw, noBottom: true, spec: 0.03, heat: 0.0
    });
    const [rfX, rfY, rfZ] = pt(-0.02, 0.64, 0);
    mb.addBox(rfX, rfY, rfZ, L * 0.88 * scale, 0.055 * scale, W * 0.88 * scale, scorchedPaint, {
      rotY: yaw, rotZ: slumpRoll * 1.25, taperTopX: 0.92, taperTopZ: 0.90, topCol: westVan ? scorchedPaint : rustScaleMid, sideCol: sootBody, noBottom: true, spec: 0.11, heat: 0.05
    });
    // Charred center-rear roof burn-through patch on UAZ-452 loaf roof so it reads as scorched steel + rust rather than a flat block (2 tris)
    mb.addQuad(
      pt(-0.56, 0.672, -W * 0.30),
      pt( 0.18, 0.672, -W * 0.26),
      pt( 0.22, 0.672,  W * 0.28),
      pt(-0.52, 0.672,  W * 0.31),
      sootDeep, 0.03, 0.0
    );
    const vanPillars = [0.78, 0.36, -0.14, -0.76];
    for (const side of [-1, 1]) {
      for (let pi = 0; pi < vanPillars.length; pi++) {
        emitSlimPillar(vanPillars[pi], 0.50, side * W * 0.44, 0.25, pi === 0 ? -0.16 : (pi === 3 ? 0.10 : 0.0), pi <= 1 ? rustScaleMid : sootBody);
      }
    }
    emitSlimPillar(0.84, 0.50, 0, 0.24, -0.16, rustScaleBright);
    for (const side of [-1, 1]) {
      const [hlX, hlY, hlZ] = pt(0.89, 0.27, side * W * 0.31);
      mb.addBox(hlX, hlY, hlZ, 0.03 * scale, 0.09 * scale, 0.09 * scale, sootDeep, {
        rotY: yaw, noBottom: true, spec: 0.03, heat: 0.0
      });
    }
  }

  // Strict vertex AABB clamp when placed adjacent to or inside non-walkable margins (`maxOverhangIntoWalkableM = 0`!)
  if (clampBox && Array.isArray(mb.data)) {
    const startIdx = startVerts * 11;
    for (let i = startIdx; i + 2 < mb.data.length; i += 11) {
      if (clampBox.minX != null && mb.data[i] < clampBox.minX) mb.data[i] = clampBox.minX;
      if (clampBox.maxX != null && mb.data[i] > clampBox.maxX) mb.data[i] = clampBox.maxX;
      if (clampBox.minZ != null && mb.data[i + 2] < clampBox.minZ) mb.data[i + 2] = clampBox.minZ;
      if (clampBox.maxZ != null && mb.data[i + 2] > clampBox.maxZ) mb.data[i + 2] = clampBox.maxZ;
    }
  }
}

/**
 * Step 4.5: Uneven earthy-ochre clay dust patches, crushed brick-concrete grit, and sparse low tufts
 * of dry withered autumn grass (`оливково-бурый тон`) strictly inside plinth setbacks (`[0.85..0.97u]`) or off-grid shoulders!
 */
export function emitOchrePlinthWeathering3D(mb, x0, x1, z0, z1, baseY, seed = 1, withGrass = true) {
  const minX = Math.min(x0, x1), maxX = Math.max(x0, x1);
  const minZ = Math.min(z0, z1), maxZ = Math.max(z0, z1);
  const spanX = maxX - minX, spanZ = maxZ - minZ;
  if (spanX < 0.03 || spanZ < 0.03) return;

  const ochreClayA = [0.36, 0.26, 0.15];
  const ochreClayB = [0.30, 0.22, 0.13];
  const brickGrit  = [0.42, 0.23, 0.14];
  const concGrit   = [0.31, 0.29, 0.26];
  const dryGrassA  = [0.29, 0.26, 0.14];
  const dryGrassB  = [0.36, 0.29, 0.15];

  const alongX = spanX >= spanZ;
  const len = alongX ? spanX : spanZ;
  const nPatches = Math.max(1, Math.min(4, Math.round(len / 0.48)));

  for (let pi = 0; pi < nPatches; pi++) {
    const h = hashBldg255(seed + pi * 19, pi * 37 + 11, 9413);
    const t = (pi + 0.22 + ((h & 31) / 64)) / nPatches;
    const cx = alongX ? (minX + spanX * t) : ((minX + maxX) * 0.5);
    const cz = alongX ? ((minZ + maxZ) * 0.5) : (minZ + spanZ * t);
    const pw = alongX ? Math.min(spanX * 0.48, 0.30 + ((h & 7) / 7) * 0.22) : (spanX * 0.94);
    const pd = alongX ? (spanZ * 0.94) : Math.min(spanZ * 0.48, 0.30 + ((h & 7) / 7) * 0.22);
    const hx = pw * 0.5, hz = pd * 0.5;
    const ax0 = Math.max(minX, cx - hx), ax1 = Math.min(maxX, cx + hx);
    const az0 = Math.max(minZ, cz - hz), az1 = Math.min(maxZ, cz + hz);
    if (ax1 - ax0 > 0.02 && az1 - az0 > 0.02) {
      const py = baseY + 0.018 + (pi & 1) * 0.003;
      const col = (h & 2) ? ochreClayA : ochreClayB;
      mb.addQuad([ax0, py, az1], [ax1, py, az1], [ax1, py, az0], [ax0, py, az0], col, 0.06, 0.02);
      // 1-2 fine brick-ochre / concrete crumbs on the clay patch (y <= 0.065m)
      const gx = (ax0 + ax1) * 0.5 + ((((h >>> 5) & 7) / 7) - 0.5) * (ax1 - ax0) * 0.4;
      const gz = (az0 + az1) * 0.5 + ((((h >>> 8) & 7) / 7) - 0.5) * (az1 - az0) * 0.4;
      const gSz = Math.min(0.060, Math.min(ax1 - ax0, az1 - az0) * 0.46);
      if (gSz >= 0.018) {
        mb.addBox(gx, py + 0.014, gz, gSz * 1.25, 0.028, gSz * 0.95, (h & 4) ? brickGrit : concGrit, {
          rotY: (h & 15) * 0.35, noBottom: true, spec: 0.08, heat: 0.02
        });
      }
    }

    // Sparse low tuft of dry withered olive-brown autumn grass (`h = 0.14..0.23m <= 0.45m`)
    if (withGrass && ((h >>> 11) % 2 === 0)) {
      const tx = Math.max(minX + 0.030, Math.min(maxX - 0.030, cx));
      const tz = Math.max(minZ + 0.030, Math.min(maxZ - 0.030, cz));
      for (let bi = 0; bi < 3; bi++) {
        const bAng = ((h >>> (13 + bi * 2)) & 7) * 0.78 + bi * 1.05;
        const bh = 0.14 + ((bi + (h & 3)) % 3) * 0.038;
        const lean = 0.24 + bi * 0.09;
        mb.addBox(
          tx + Math.cos(bAng) * 0.014,
          baseY + 0.016 + bh * 0.46,
          tz + Math.sin(bAng) * 0.014,
          0.022,
          bh,
          0.010,
          (bi & 1) ? dryGrassA : dryGrassB,
          { rotY: bAng, rotZ: lean, taperTopX: 0.22, noBottom: true, spec: 0.06, heat: 0.01 }
        );
      }
    }
  }
}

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
  const conc = [0.180, 0.192, 0.210];
  const iron = [0.138, 0.148, 0.164];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const pt = (lx, ly, lz) => [cx + lx * c + lz * s, baseY + ly, cz - lx * s + lz * c];

  mb.addBeveledBox(cx, baseY + 0.12, cz, 0.50, 0.22, 0.20, conc, 0.018, { rotY: yaw, spec: 0.14 });
  // Twin steel rebar lifting hooks on top
  for (const lx of [-0.15, 0.15]) {
    const [hx, hy, hz] = pt(lx, 0.25, 0);
    mb.addBox(hx, hy, hz, 0.05, 0.04, 0.02, iron, { rotY: yaw, spec: 0.18 });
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
  const wireCol = [0.11, 0.115, 0.125];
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
    mb.addCylinder((wx0 + wx1) * 0.5, py + 0.055, (wz0 + wz1) * 0.5, 0.0025, 0.0025, len, 'x', 4, wireCol, { rotY: wyaw, rotZ: -0.14, spec: 0.14 });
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

// ── Stage 2.3 + Stage 2.55 (?v=255a): Deterministic Urban Block Stitcher, Assault Damage & Russian HVAC ──

let _cachedBakhmutAnchors = null;

function hashBldg255(a, b, salt = 0) {
  let n = Math.imul((a | 0) + 104729, 374761393) + Math.imul((b | 0) + 130003, 668265263) + Math.imul((salt | 0) + 7919, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return (n ^ (n >>> 16)) >>> 0;
}

function addWallShrapnelSpallCluster3D(mb, isZFace, sign, facePlane, uCenter, yCenter, spanU, spanY, hSeed) {
  // Stage 2.59 (?v=259a): Suppress speckled wall pockmark blotches for clean cold dark-slate concrete facades
  void mb; void isZFace; void sign; void facePlane; void uCenter; void yCenter; void spanU; void spanY; void hSeed;
  return 0;
}

function addRussianSplitAcUnit3D(mb, isZFace, sign, facePlane, uAc, yAc, isWeathered, hSeed) {
  // Compact Russian apartment split-system external block (~0.80 x 0.55 x 0.30 aspect -> 0.304 x 0.209 x 0.114 u)
  // Stage 2.62 (?v=262a): Dark matte slate-metal housing (`screenHvacLuma = 28..42`, zero white/silver facade glare!)
  const acW = 0.304;
  const acH = 0.209;
  const acD = 0.114;
  const bracketCol = [0.172, 0.176, 0.182];
  const bodyCol = isWeathered
    ? [0.244, 0.248, 0.255]
    : ((hSeed & 1) === 0 ? [0.266, 0.271, 0.279] : [0.254, 0.259, 0.267]);
  const lidCol = [0.234, 0.238, 0.245];
  const seamCol = [0.186, 0.190, 0.196];
  const fanVoidCol = [0.118, 0.121, 0.126];
  const fanHubCol = [0.194, 0.198, 0.204];
  const pipeCol = [0.232, 0.236, 0.243];
  const tilt = isWeathered && ((hSeed % 4) === 0) ? (((hSeed & 2) ? 1 : -1) * 0.075) : 0.0;
  const outCenter = facePlane + sign * (0.014 + acD * 0.5);
  const frontFace = facePlane + sign * (0.014 + acD);

  if (isZFace) {
    for (const bSide of [-1, 1]) {
      const bx = uAc + bSide * (acW * 0.36);
      mb.addBox(bx, yAc - 0.015, facePlane + sign * 0.010, 0.020, acH * 0.96, 0.018, bracketCol, { spec: 0.10, noBottom: true });
      mb.addBox(bx, yAc - acH * 0.5 - 0.010, outCenter, 0.020, 0.018, acD + 0.022, bracketCol, { spec: 0.10 });
    }
    mb.addBox(uAc, yAc, outCenter, acW, acH, acD, bodyCol, { topCol: lidCol, rotZ: tilt, spec: 0.11, heat: 0.03 });
    mb.addBox(uAc + acW * 0.20, yAc, frontFace + sign * 0.003, 0.010, acH * 0.90, 0.006, seamCol, { rotZ: tilt, spec: 0.09 });
    const fanX = uAc - acW * 0.13;
    mb.addCylinder(fanX, yAc, frontFace + sign * 0.005, 0.074, 0.074, 0.009, 'z', 10, fanVoidCol, { spec: 0.05, heat: 0.01 });
    mb.addBox(fanX, yAc, frontFace + sign * 0.010, 0.138, 0.010, 0.005, seamCol, { spec: 0.10 });
    mb.addBox(fanX, yAc, frontFace + sign * 0.010, 0.010, 0.138, 0.005, seamCol, { spec: 0.10 });
    mb.addCylinder(fanX, yAc, frontFace + sign * 0.011, 0.021, 0.021, 0.007, 'z', 6, fanHubCol, { spec: 0.11 });
    mb.addBox(uAc + acW * 0.48, yAc + acH * 0.34, facePlane + sign * 0.034, 0.020, 0.11, 0.024, pipeCol, { rotZ: -0.28, spec: 0.10 });
  } else {
    for (const bSide of [-1, 1]) {
      const bz = uAc + bSide * (acW * 0.36);
      mb.addBox(facePlane + sign * 0.010, yAc - 0.015, bz, 0.018, acH * 0.96, 0.020, bracketCol, { spec: 0.10, noBottom: true });
      mb.addBox(outCenter, yAc - acH * 0.5 - 0.010, bz, acD + 0.022, 0.018, 0.020, bracketCol, { spec: 0.10 });
    }
    mb.addBox(outCenter, yAc, uAc, acD, acH, acW, bodyCol, { topCol: lidCol, rotX: tilt, spec: 0.11, heat: 0.03 });
    mb.addBox(frontFace + sign * 0.003, yAc, uAc + acW * 0.20, 0.006, acH * 0.90, 0.010, seamCol, { rotX: tilt, spec: 0.09 });
    const fanZ = uAc - acW * 0.13;
    mb.addCylinder(frontFace + sign * 0.005, yAc, fanZ, 0.074, 0.074, 0.009, 'x', 10, fanVoidCol, { spec: 0.05, heat: 0.01 });
    mb.addBox(frontFace + sign * 0.010, yAc, fanZ, 0.005, 0.010, 0.138, seamCol, { spec: 0.10 });
    mb.addBox(frontFace + sign * 0.010, yAc, fanZ, 0.005, 0.138, 0.010, seamCol, { spec: 0.10 });
    mb.addCylinder(frontFace + sign * 0.011, yAc, fanZ, 0.021, 0.021, 0.007, 'x', 6, fanHubCol, { spec: 0.11 });
    mb.addBox(facePlane + sign * 0.034, yAc + acH * 0.34, uAc + acW * 0.48, 0.024, 0.11, 0.020, pipeCol, { rotX: -0.28, spec: 0.10 });
  }
}

function addFlatRoofRussianHvac3D(mb, cx, h, cz, w, d, rHash, cornerSkipFn = null) {
  // Stage 2.62 (?v=262a): Dark matte industrial metal rooftop HVAC (`screenHvacLuma = 28..42`, zero silver/white rooftop boxes!)
  const skidDark   = [0.196, 0.200, 0.206];
  const shaftSlate = [0.248, 0.252, 0.260];
  const ahuSteel   = [0.262, 0.266, 0.274];
  const ductGalv   = [0.270, 0.274, 0.282];
  const capGalv    = [0.240, 0.244, 0.252];
  const louverDark = [0.144, 0.148, 0.154];
  let maxTopY = h + 0.16;
  let exhaustAdded = 0, shaftsAdded = 0, ductsAdded = 0, cylFansAdded = 0;

  const isSafeRoofSpot = (rx, rz, pad = 0.22) => {
    if (Math.abs(rx - cx) > w * 0.5 - pad || Math.abs(rz - cz) > d * 0.5 - pad) return false;
    if (cornerSkipFn && (cornerSkipFn(rx - pad, h + 0.05, rz - pad) || cornerSkipFn(rx + pad, h + 0.05, rz + pad))) return false;
    return true;
  };

  // 1. Rectangular ventilation riser shaft (`прямоугольная вентшахта`) with sheet-metal drip umbrella cap
  const shX = cx + ((rHash & 1) ? -0.32 : 0.30);
  const shZ = cz + ((rHash & 2) ? -0.24 : 0.22);
  if (isSafeRoofSpot(shX, shZ, 0.21)) {
    const shH = 0.25 + ((rHash % 3) * 0.03);
    mb.addBox(shX, h + shH * 0.5, shZ, 0.34, shH, 0.20, shaftSlate, { topCol: skidDark, spec: 0.10, noBottom: true });
    mb.addBox(shX, h + shH + 0.022, shZ, 0.030, 0.045, 0.16, skidDark, { spec: 0.09 });
    mb.addBox(shX, h + shH + 0.052, shZ, 0.40, 0.026, 0.26, ductGalv, { topCol: capGalv, spec: 0.11 });
    shaftsAdded++;
    maxTopY = Math.max(maxTopY, h + shH + 0.08);
  }

  // 2. Industrial metal exhaust ventilation AHU block + short horizontal flanged galvanized duct (`воздуховод`)
  const ahuX = cx - (shX - cx) * 0.92;
  const ahuZ = cz + ((rHash & 4) ? 0.18 : -0.18);
  if (isSafeRoofSpot(ahuX, ahuZ, 0.23)) {
    const ahuH = 0.22;
    mb.addBox(ahuX, h + 0.018, ahuZ, 0.40, 0.036, 0.28, skidDark, { spec: 0.10, noBottom: true });
    mb.addBox(ahuX, h + 0.036 + ahuH * 0.5, ahuZ, 0.38, ahuH, 0.26, ahuSteel, { topCol: capGalv, spec: 0.11, noBottom: true });
    mb.addBox(ahuX, h + 0.036 + ahuH * 0.52, ahuZ + 0.134, 0.26, ahuH * 0.64, 0.010, louverDark, { spec: 0.06 });
    mb.addCylinder(ahuX + 0.12, h + 0.036 + ahuH + 0.035, ahuZ, 0.058, 0.062, 0.07, 'y', 8, capGalv, { spec: 0.11 });
    exhaustAdded++;
    maxTopY = Math.max(maxTopY, h + ahuH + 0.14);

    // Short horizontal galvanized air duct connecting toward shaft / central riser
    const ductAlongX = Math.abs(shX - ahuX) >= Math.abs(shZ - ahuZ);
    const dLen = 0.46;
    const dxMid = ductAlongX ? (ahuX + (ahuX < cx ? 0.30 : -0.30)) : ahuX;
    const dzMid = ductAlongX ? ahuZ : (ahuZ + (ahuZ < cz ? 0.28 : -0.28));
    if (isSafeRoofSpot(dxMid, dzMid, 0.18)) {
      const dw = ductAlongX ? dLen : 0.125;
      const dd = ductAlongX ? 0.125 : dLen;
      mb.addBox(dxMid, h + 0.115, dzMid, dw, 0.115, dd, ductGalv, { topCol: capGalv, spec: 0.11 });
      for (const fOff of [-0.14, 0.14]) {
        const fx = ductAlongX ? dxMid + fOff : dxMid;
        const fz = ductAlongX ? dzMid : dzMid + fOff;
        mb.addBox(fx, h + 0.030, fz, 0.024, 0.060, 0.024, skidDark, { spec: 0.10, noBottom: true });
        mb.addBox(fx, h + 0.115, fz, ductAlongX ? 0.018 : 0.145, 0.135, ductAlongX ? 0.145 : 0.018, capGalv, { spec: 0.11 });
      }
      ductsAdded++;
    }
  }

  // 3. Cylindrical roof exhaust fans / TsAGI wind deflectors (`цилиндрические крышные вентиляторы / дефлекторы`)
  const nCyl = 1 + ((rHash >>> 3) & 1);
  for (let fi = 0; fi < nCyl; fi++) {
    const fx = cx + (fi === 0 ? (((rHash & 8) ? 0.34 : -0.34)) : (((rHash & 8) ? -0.10 : 0.10)));
    const fz = cz + (fi === 0 ? (((rHash & 16) ? -0.28 : 0.28)) : (((rHash & 16) ? 0.30 : -0.30)));
    if (!isSafeRoofSpot(fx, fz, 0.16)) continue;
    if (shaftsAdded > 0 && Math.hypot(fx - shX, fz - shZ) < 0.32) continue;
    if (exhaustAdded > 0 && Math.hypot(fx - ahuX, fz - ahuZ) < 0.34) continue;
    mb.addBox(fx, h + 0.022, fz, 0.16, 0.044, 0.16, skidDark, { spec: 0.10, noBottom: true });
    mb.addCylinder(fx, h + 0.11, fz, 0.048, 0.052, 0.15, 'y', 8, shaftSlate, { spec: 0.11 });
    mb.addCylinder(fx, h + 0.215, fz, 0.094, 0.090, 0.115, 'y', 10, ahuSteel, { spec: 0.11 });
    mb.addCylinder(fx, h + 0.292, fz, 0.016, 0.106, 0.042, 'y', 10, capGalv, { spec: 0.11 });
    cylFansAdded++;
    maxTopY = Math.max(maxTopY, h + 0.34);
  }

  return { maxTopY, exhaustAdded, shaftsAdded, ductsAdded, cylFansAdded };
}

// ── Step 2.2 (feat/v1.2-panel-city): Bent Rebar & Batched Instanced Rubble Prototypes ──

function addBentRebarRod3D(mb, x0, y0, z0, dx, dy, dz, len1 = 0.16, bendY = -0.09, len2 = 0.11, col = [0.146, 0.158, 0.176], clampHalf = 0.788) {
  const clampC = (v) => Math.max(-clampHalf, Math.min(clampHalf, v));
  const dl = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / dl, uy = dy / dl, uz = dz / dl;
  const p0 = [clampC(x0), y0, clampC(z0)];
  const p1 = [clampC(x0 + ux * len1), y0 + uy * len1, clampC(z0 + uz * len1)];
  const dx2 = ux * 0.72, dy2 = uy * 0.45 + bendY * 4.0, dz2 = uz * 0.72;
  const dl2 = Math.hypot(dx2, dy2, dz2) || 1;
  const p2 = [
    clampC(p1[0] + (dx2 / dl2) * len2),
    p1[1] + (dy2 / dl2) * len2,
    clampC(p1[2] + (dz2 / dl2) * len2)
  ];
  const emitRodSeg = (a, b, r) => {
    const sx = b[0] - a[0], sy = b[1] - a[1], sz = b[2] - a[2];
    const sl = Math.hypot(sx, sy, sz);
    if (sl < 0.012) return;
    const fx = sx / sl, fy = sy / sl, fz = sz / sl;
    let rx = -fz, ry = 0, rz = fx;
    let rl = Math.hypot(rx, ry, rz);
    if (rl < 1e-3) { rx = 1; ry = 0; rz = 0; rl = 1; }
    rx = (rx / rl) * r; ry = (ry / rl) * r; rz = (rz / rl) * r;
    const qx = (fy * rz - fz * ry) / r * r;
    const qy = (fz * rx - fx * rz) / r * r;
    const qz = (fx * ry - fy * rx) / r * r;
    const a0 = [a[0] + rx, a[1] + ry, a[2] + rz];
    const a1 = [a[0] + qx, a[1] + qy, a[2] + qz];
    const a2 = [a[0] - rx, a[1] - ry, a[2] - rz];
    const a3 = [a[0] - qx, a[1] - qy, a[2] - qz];
    const b0 = [b[0] + rx, b[1] + ry, b[2] + rz];
    const b1 = [b[0] + qx, b[1] + qy, b[2] + qz];
    const b2 = [b[0] - rx, b[1] - ry, b[2] - rz];
    const b3 = [b[0] - qx, b[1] - qy, b[2] - qz];
    mb.addQuad(a0, b0, b1, a1, col, 0.28, 0.02);
    mb.addQuad(a1, b1, b2, a2, shadeCol(col, 0.88), 0.26, 0.02);
    mb.addQuad(a2, b2, b3, a3, shadeCol(col, 0.78), 0.24, 0.02);
    mb.addQuad(a3, b3, b0, a0, shadeCol(col, 0.94), 0.28, 0.02);
  };
  emitRodSeg(p0, p1, 0.0095);
  emitRodSeg(p1, p2, 0.0082);
}

function getBakhmutCellHalfSpan(cellInfo) {
  const cl = cellInfo?.cluster;
  if (!cl) return 0.85;
  if (cl.isGraffitiUpperBlind) return 0.90;
  if (cl.isSingle1x1Tp) return 0.74;
  if (cellInfo?.isSpur || cl.isCollapsed1x1Shell || cl.isStepped1x2Wing) return 0.80;
  return 0.85;
}

function getBakhmutCellLocalBounds(cellInfo) {
  const hs = getBakhmutCellHalfSpan(cellInfo);
  const sh = cellInfo?.shell || cellInfo;
  const joinW = Boolean(sh?.connW);
  const joinE = Boolean(sh?.connE);
  const joinN = Boolean(sh?.connN);
  const joinS = Boolean(sh?.connS);
  // Projecting trim reaches another 0.057 m on each side of the 0.48 m joint.
  const seamEdge = 1 - 0.24 - 0.057;
  const westCorner = cellInfo?.cluster?.buildingId === 'front_left_6x2' && !joinW && !joinS;
  const edgeW = cellInfo?.abutSetbackW ? -seamEdge : (westCorner ? -0.77 : -hs);
  const edgeE = cellInfo?.seamEastToOutskirts ? 1.000 : (cellInfo?.abutSetbackE ? seamEdge : hs);
  // Reserve the cantilever inside the occupied tile, including the slab nose.
  const panel = cellInfo?.cluster?.floors === 5 && !cellInfo.cluster.isEastBackGutted;
  const edgeN = panel ? -0.52 : -hs;
  const edgeS = Number.isFinite(cellInfo?.customSouthZMax) ? cellInfo.customSouthZMax : (panel ? 0.52 : hs);
  const xMin = joinW ? -1.000 : edgeW;
  const xMax = joinE ?  1.000 : edgeE;
  const zMin = joinN ? -1.000 : edgeN;
  const zMax = joinS ?  1.000 : edgeS;
  return { hs, joinW, joinE, joinN, joinS, edgeW, edgeE, edgeN, edgeS, xMin, xMax, zMin, zMax };
}

let _cachedRubbleProtos = null;
function getRubblePrototypes3D() {
  if (_cachedRubbleProtos) return _cachedRubbleProtos;
  const weatheredConc = [0.236, 0.242, 0.250];
  const fractureLight = [0.266, 0.272, 0.281];
  const slabDeckDust  = [0.210, 0.216, 0.224];
  const screeMid      = [0.202, 0.208, 0.216];
  const screeDark     = [0.172, 0.177, 0.185];
  const soffitDark    = [0.152, 0.157, 0.165];
  const rebarSteel    = [0.152, 0.155, 0.160];

  const p0 = new MeshBuilder3D();
  p0.addBox(-0.10, 0.0, 0.0, 0.76, 0.16, 0.88, weatheredConc, {
    topCol: weatheredConc, sideCol: fractureLight, botCol: soffitDark, taperTopX: 0.86, taperTopZ: 0.90, noBottom: true, spec: 0.13, heat: 0.01
  });
  p0.addBox(0.32, -0.01, -0.18, 0.34, 0.15, 0.48, fractureLight, {
    topCol: weatheredConc, sideCol: fractureLight, botCol: soffitDark, taperTopX: 0.72, noBottom: true, spec: 0.14, heat: 0.01
  });

  const p1 = new MeshBuilder3D();
  p1.addBox(0.0, 0.0, 0.0, 0.96, 0.15, 0.72, fractureLight, {
    topCol: slabDeckDust, sideCol: fractureLight, botCol: soffitDark, taperTopX: 0.78, taperTopZ: 0.66, shiftTopX: -0.08, noBottom: true, spec: 0.13, heat: 0.01
  });

  const p2 = new MeshBuilder3D();
  p2.addBox(0.0, -0.04, 0.0, 0.94, 0.28, 0.88, screeMid, {
    topCol: weatheredConc, sideCol: screeMid, botCol: screeDark, taperTopX: 0.36, taperTopZ: 0.42, shiftTopX: 0.08, shiftTopZ: -0.06, noBottom: true, spec: 0.12, heat: 0.01
  });
  p2.addBox(-0.18, -0.08, 0.16, 0.56, 0.20, 0.52, screeDark, {
    topCol: screeMid, taperTopX: 0.44, taperTopZ: 0.46, rotY: 0.48, noBottom: true, spec: 0.12, heat: 0.01
  });

  const p3 = new MeshBuilder3D();
  p3.addBox(-0.08, 0.0, 0.0, 0.74, 0.22, 0.66, weatheredConc, {
    topCol: slabDeckDust, sideCol: fractureLight, botCol: soffitDark, taperTopX: 0.68, taperTopZ: 0.74, noBottom: true, spec: 0.14, heat: 0.01
  });
  addBentRebarRod3D(p3, 0.26, 0.03, -0.12, 1.0, 0.20, -0.10, 0.32, -0.11, 0.20, rebarSteel, 2.0);
  addBentRebarRod3D(p3, 0.24, -0.03, 0.14, 1.0, -0.10, 0.25, 0.28, -0.09, 0.16, rebarSteel, 2.0);

  _cachedRubbleProtos = [p0.build(), p1.build(), p2.build(), p3.build()];
  return _cachedRubbleProtos;
}

export function createInstancedRubbleBatcher3D(cutawayY = 0.435) {
  const protos = getRubblePrototypes3D();
  const lowFloats = [];
  const highFloats = [];
  let instanceCount = 0;
  let lowInstanceCount = 0;
  let highInstanceCount = 0;

  const transformAndEmit = (targetArrOrMb, protoId, wx, wy, wz, rx, ry, rz, sx, sy, sz, shade = 1.0, clampBox = null) => {
    const src = protos[(protoId >>> 0) % protos.length];
    if (!src || src.length === 0) return { instMaxY: wy };
    const cxr = Math.cos(rx), sxr = Math.sin(rx);
    const cyr = Math.cos(ry), syr = Math.sin(ry);
    const czr = Math.cos(rz), szr = Math.sin(rz);
    const tmpVerts = new Float32Array(src.length);
    let instMaxY = -Infinity;

    for (let vi = 0; vi + 10 < src.length; vi += 11) {
      const lx = src[vi] * sx;
      const ly = src[vi + 1] * sy;
      const lz = src[vi + 2] * sz;
      const y1 = ly * cxr - lz * sxr;
      const z1 = ly * sxr + lz * cxr;
      const x2 = lx * cyr + z1 * syr;
      const z2 = -lx * syr + z1 * cyr;
      const x3 = x2 * czr - y1 * szr;
      const y3 = x2 * szr + y1 * czr;
      let px = wx + x3;
      let py = wy + y3;
      let pz = wz + z2;
      if (clampBox) {
        if (px < clampBox.minX) px = clampBox.minX;
        else if (px > clampBox.maxX) px = clampBox.maxX;
        if (pz < clampBox.minZ) pz = clampBox.minZ;
        else if (pz > clampBox.maxZ) pz = clampBox.maxZ;
        if (clampBox.minY != null && py < clampBox.minY) py = clampBox.minY;
      }
      if (py > instMaxY) instMaxY = py;

      const inx = src[vi + 3] / Math.max(0.05, sx);
      const iny = src[vi + 4] / Math.max(0.05, sy);
      const inz = src[vi + 5] / Math.max(0.05, sz);
      const ny1 = iny * cxr - inz * sxr;
      const nz1 = iny * sxr + inz * cxr;
      const nx2 = inx * cyr + nz1 * syr;
      const nz2 = -inx * syr + nz1 * cyr;
      let nx3 = nx2 * czr - ny1 * szr;
      let ny3 = nx2 * szr + ny1 * czr;
      let nz3 = nz2;
      const nl = Math.hypot(nx3, ny3, nz3) || 1;
      nx3 /= nl; ny3 /= nl; nz3 /= nl;

      const cr = Math.min(0.62, Math.max(0.04, src[vi + 6] * shade));
      const cg = Math.min(0.66, Math.max(cr, src[vi + 7] * shade));
      const cb = Math.min(0.72, Math.max(cg, src[vi + 8] * shade));

      tmpVerts[vi] = px;
      tmpVerts[vi + 1] = py;
      tmpVerts[vi + 2] = pz;
      tmpVerts[vi + 3] = nx3;
      tmpVerts[vi + 4] = ny3;
      tmpVerts[vi + 5] = nz3;
      tmpVerts[vi + 6] = cr;
      tmpVerts[vi + 7] = cg;
      tmpVerts[vi + 8] = cb;
      tmpVerts[vi + 9] = src[vi + 9];
      tmpVerts[vi + 10] = src[vi + 10];
    }

    if (Array.isArray(targetArrOrMb)) {
      for (let i = 0; i < tmpVerts.length; i++) targetArrOrMb.push(tmpVerts[i]);
    } else if (targetArrOrMb && Array.isArray(targetArrOrMb.data)) {
      const dst = targetArrOrMb.data;
      for (let i = 0; i < tmpVerts.length; i++) dst.push(tmpVerts[i]);
    }
    return { instMaxY, tmpVerts };
  };

  return {
    get highVertCount() { return highFloats.length / 11; },
    addInstance(protoId, wx, wy, wz, rx, ry, rz, sx, sy, sz, shade = 1.0, clampBox = null) {
      const { tmpVerts, instMaxY } = transformAndEmit(null, protoId, wx, wy, wz, rx, ry, rz, sx, sy, sz, shade, clampBox);
      if (!tmpVerts) return;
      instanceCount++;
      const dst = instMaxY <= cutawayY ? lowFloats : highFloats;
      if (instMaxY <= cutawayY) lowInstanceCount++;
      else highInstanceCount++;
      for (let i = 0; i < tmpVerts.length; i++) dst.push(tmpVerts[i]);
    },
    stampIntoMb(targetMb, protoId, wx, wy, wz, rx, ry, rz, sx, sy, sz, shade = 1.0, clampBox = null) {
      transformAndEmit(targetMb, protoId, wx, wy, wz, rx, ry, rz, sx, sy, sz, shade, clampBox);
      instanceCount++;
    },
    appendLowMb(srcMb) {
      if (!srcMb || !Array.isArray(srcMb.data)) return;
      const d = srcMb.data;
      for (let i = 0; i < d.length; i++) lowFloats.push(d[i]);
    },
    build() {
      const totalFloats = lowFloats.length + highFloats.length;
      const data = totalFloats > 0 ? new Float32Array(totalFloats) : null;
      if (data) {
        if (lowFloats.length > 0) data.set(lowFloats, 0);
        if (highFloats.length > 0) data.set(highFloats, lowFloats.length);
      }
      return {
        data,
        lowVertCount: Math.floor(lowFloats.length / 11),
        totalVertCount: Math.floor(totalFloats / 11),
        instanceCount,
        lowInstanceCount,
        highInstanceCount
      };
    }
  };
}

function collectBuildingComponents(state) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const grid = state?.grid || [];
  const isUrban = (gx, gy) => {
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
    const tt = grid[gy]?.[gx]?.type;
    return tt === 'building' || tt === 'urban_block';
  };
  const getBldgId = (gx, gy) => {
    const tl = grid[gy]?.[gx];
    return tl?.buildingId || tl?.urbanBlockId || null;
  };

  // 1. Collect 4-connected urban block footprints grouped strictly by explicit tile.buildingId when present
  const visited = new Uint8Array(W * H);
  const components = [];
  for (let gy = 0; gy < H; gy++) {
    for (let gx = 0; gx < W; gx++) {
      if (!isUrban(gx, gy) || visited[gy * W + gx]) continue;
      const rootBldgId = getBldgId(gx, gy);
      const comp = [];
      const q = [[gx, gy]];
      visited[gy * W + gx] = 1;
      for (let qi = 0; qi < q.length; qi++) {
        const [cx, cy] = q[qi];
        comp.push({ gx: cx, gy: cy, compId: components.length });
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = cx + dx, ny = cy + dy;
          if (isUrban(nx, ny) && !visited[ny * W + nx] && getBldgId(nx, ny) === rootBldgId) {
            visited[ny * W + nx] = 1;
            q.push([nx, ny]);
          }
        }
      }
      comp.sort((a, b) => (a.gy - b.gy) || (a.gx - b.gx));
      components.push(comp);
    }
  }
  return components;
}

// For each pair of rows, intersect their occupied columns and keep the
// longest uninterrupted run. Prefer a wider street face on equal areas.
function findMainBarRect(cells, minX, minZ, width, depth) {
  const filled = new Uint8Array(width * depth);
  for (const { gx, gy } of cells) filled[(gy - minZ) * width + gx - minX] = 1;
  const live = new Uint8Array(width);
  let best = null;
  for (let top = 0; top < depth; top++) {
    live.fill(1);
    for (let bottom = top; bottom < depth; bottom++) {
      let span = 0;
      for (let x = 0; x < width; x++) {
        live[x] &= filled[bottom * width + x];
        if (!live[x]) { span = 0; continue; }
        const area = ++span * (bottom - top + 1);
        if (best && (area < best.area || (area === best.area && span <= best.width))) continue;
        best = { minGx: minX + x - span + 1, maxGx: minX + x,
          minGy: minZ + top, maxGy: minZ + bottom, width: span, depth: bottom - top + 1, area };
      }
    }
  }
  return best;
}

const inMainBar = (rect, x, z) => x >= rect.minGx && x <= rect.maxGx && z >= rect.minGy && z <= rect.maxGy;
export const PANEL_ATTIC_H = 0.39;
export const PANEL_WALL_H = 0.34 + 5 * 0.84 + PANEL_ATTIC_H;

function buildBakhmutStitchedClusterMap(state, components, rngBase = 0) {
  const { width: W, height: H, grid } = state;
  const clusters = [];
  const cellToCluster = new Map();
  const roofTypeCounts = { pitched: 0, flat_bitumen: 0, tech_shed: 0 };
  let multiCellClusterCount = 0;
  let lShapedClusterCount = 0;
  let tpSubstation1x1Count = 0;
  let collapsedShell1x1Count = 0;
  let steppedWing1x2Count = 0;

  for (let ci = 0; ci < components.length; ci++) {
    const comp = components[ci];
    const cid = clusters.length;
    let minGx = 999, maxGx = -999, minGy = 999, maxGy = -999;
    let anyEnterable = false;
    let anyDamaged = false;
    let compBuildingId = null;
    let compArchetype = null;
    let compCollapse = null;
    let compDamageProfile = null;
    let damageSeedXor = 0;
    for (let i = 0; i < comp.length; i++) {
      const c = comp[i];
      if (c.gx < minGx) minGx = c.gx;
      if (c.gx > maxGx) maxGx = c.gx;
      if (c.gy < minGy) minGy = c.gy;
      if (c.gy > maxGy) maxGy = c.gy;
      const t = grid[c.gy]?.[c.gx];
      if (t?.type === 'building') anyEnterable = true;
      if (t?.damaged || (t?.hp != null && t.hp < (t.maxHp || 100))) anyDamaged = true;
      if ((t?.buildingId || t?.urbanBlockId) && !compBuildingId) compBuildingId = t.buildingId || t.urbanBlockId;
      if ((t?.bldgArchetype || t?.urbanArchetype) && !compArchetype) compArchetype = t.bldgArchetype || t.urbanArchetype;
      if (t?.urbanCollapse && !compCollapse) compCollapse = t.urbanCollapse;
      if (t?.urbanDamageProfile && !compDamageProfile) compDamageProfile = t.urbanDamageProfile;
      if (t?.damageSeed) damageSeedXor = ((damageSeedXor * 33) ^ (t.damageSeed >>> 0)) >>> 0;
      cellToCluster.set(`${c.gx},${c.gy}`, cid);
    }
    const spanW = maxGx - minGx + 1;
    const spanD = maxGy - minGy + 1;
    const nCells = comp.length;
    const isSingle1x1Cell = (nCells === 1 && spanW === 1 && spanD === 1);
    const isSingle1x1Tp = compArchetype === 'tp_substation';
    const isLowRuinShell = !isSingle1x1Tp && compArchetype === 'low_ruin_shell';
    const isSteppedRuinBlock = !isSingle1x1Tp && !isLowRuinShell && compArchetype === 'stepped_ruin';
    const hasRightAlleyDiagonalCollapse = !isSingle1x1Tp && !isLowRuinShell && !isSteppedRuinBlock && compCollapse === 'right_alley_diagonal';
    const isGraffitiUpperBlind = compDamageProfile === 'graffiti_upper_blind' || compBuildingId === 'back_left_graffiti_2x3';
    const isIntactMinorChip = compDamageProfile === 'intact_minor_chip' || compBuildingId === 'front_right_intact_3x2';
    const isCompact5FA = compDamageProfile === 'compact_5f_a' || compBuildingId === 'back_left_5f_3x2';
    const isCompact5FB = compDamageProfile === 'compact_5f_b_roof_crater' || compBuildingId === 'back_center_5f_3x2';
    const isCompact5FC = compDamageProfile === 'compact_5f_c_corner_scar' || compBuildingId === 'back_right_5f_3x2';
    const isEastFrontCascade = compDamageProfile === 'east_front_cascade' || compBuildingId === 'east_front_ruin_3x2';
    const isEastBackGutted = compDamageProfile === 'gutted_5f_south' || compBuildingId === 'east_back_gutted_3x2';
    const isCollapsed1x1Shell = isSingle1x1Cell && !isSingle1x1Tp && !isLowRuinShell;
    const isStepped1x2Wing = !isSingle1x1Cell && !isLowRuinShell && !isSteppedRuinBlock && nCells === 2;
    const isLinear = !isSingle1x1Cell && (spanW === 1 || spanD === 1) && nCells === Math.max(spanW, spanD);
    const shape = isSingle1x1Tp
      ? 'single_tp'
      : isLowRuinShell
        ? 'low_ruin_shell'
        : isSteppedRuinBlock
          ? 'stepped_ruin'
          : isCollapsed1x1Shell
            ? 'collapsed_1x1_shell'
            : isStepped1x2Wing
              ? 'stepped_1x2_wing'
              : (isLinear ? 'linear' : 'l_shape');
    const cHash = ((minGx * 37 + minGy * 53 + nCells * 19 + cid * 11 + (rngBase & 0xffff) + (damageSeedXor & 0x7fff)) >>> 0);

    const isFrontRight4FEndCollapse = false;
    const isRearRight3FSkeleton = false;

    let floors = 5;
    let wallH = PANEL_WALL_H;
    if (isSingle1x1Tp) {
      floors = 1;
      wallH = 1.14;
    } else if (isLowRuinShell) {
      floors = 1;
      wallH = 1.42;
    } else if (isGraffitiUpperBlind) {
      floors = 4; // Three occupied storeys plus a blind service band.
      wallH = 3.78;
    } else if (isEastBackGutted) {
      wallH = 0.34 + floors * 0.84 + 0.06;
    } else if (isEastFrontCascade || isSteppedRuinBlock) {
      floors = 4;
      wallH = +(0.34 + 4 * 0.84 + 0.06).toFixed(3);
    } else if (isCollapsed1x1Shell) {
      floors = 1;
      wallH = 1.56;
    } else if (isStepped1x2Wing) {
      floors = 4;
      wallH = 3.76;
    }

    if (isSingle1x1Tp) tpSubstation1x1Count++;
    else if (isCollapsed1x1Shell || isLowRuinShell) collapsedShell1x1Count++;
    else if (isStepped1x2Wing || isSteppedRuinBlock) steppedWing1x2Count++;
    else multiCellClusterCount++;
    if (shape === 'l_shape') lShapedClusterCount++;
    if (!isCollapsed1x1Shell && !isStepped1x2Wing && !isLowRuinShell && !isSteppedRuinBlock) roofTypeCounts.flat_bitumen++;
    else roofTypeCounts.tech_shed++;

    const wantMainBar = floors >= 4 || isLowRuinShell || isSteppedRuinBlock;
    clusters.push({
      id: cid,
      compId: ci,
      buildingId: compBuildingId,
      damageProfile: compDamageProfile,
      mainBarRect: wantMainBar ? findMainBarRect(comp, minGx, minGy, spanW, spanD) : null,
      shape,
      archetype: isSingle1x1Tp
        ? 'tp_substation_1x1'
        : isLowRuinShell
          ? 'low_ruin_shell'
          : isSteppedRuinBlock
            ? 'stepped_ruin'
            : isCollapsed1x1Shell
              ? 'collapsed_panel_1x1'
              : isStepped1x2Wing
                ? 'collapsed_wing_1x2'
                : 'khrushchevka_5f',
      isSingle1x1Tp,
      isLowRuinShell,
      isSteppedRuinBlock,
      isFrontRight4FEndCollapse,
      isRearRight3FSkeleton,
      hasRightAlleyDiagonalCollapse,
      isGraffitiUpperBlind,
      isIntactMinorChip,
      isCompact5FA,
      isCompact5FB,
      isCompact5FC,
      isEastFrontCascade,
      isEastBackGutted,
      isCollapsed1x1Shell,
      isStepped1x2Wing,
      isEndSection1x1: false,
      cells: comp.map((c) => ({ gx: c.gx, gy: c.gy })),
      minGx,
      maxGx,
      minGy,
      maxGy,
      spanW,
      spanD,
      anyEnterable,
      anyDamaged,
      roofType: (isCollapsed1x1Shell || isStepped1x2Wing || isLowRuinShell || (isSteppedRuinBlock && !isEastBackGutted)) ? 'collapsed_open' : 'flat_bitumen',
      roofMat: 'bitumen',
      endStyle: 'flat',
      floors,
      wallH,
      paletteKind: (cHash & 1) === 0 ? 'panel_slate' : 'panel_grey',
      hasBattleBreach: false,
      penthouseCellIdx: -1,
      breachCellIdx: -1,
      cHash
    });
  }

  const cellMap = new Map();
  const anchorMap = new Map();

  for (let cid = 0; cid < clusters.length; cid++) {
    const cl = clusters[cid];
    const rect = cl.mainBarRect;
    for (let idx = 0; idx < cl.cells.length; idx++) {
      const { gx, gy } = cl.cells[idx];
      const nW = cellToCluster.get(`${gx - 1},${gy}`);
      const nE = cellToCluster.get(`${gx + 1},${gy}`);
      const nN = cellToCluster.get(`${gx},${gy - 1}`);
      const nS = cellToCluster.get(`${gx},${gy + 1}`);
      const connW = nW === cid;
      const connE = nE === cid;
      const connN = nN === cid;
      const connS = nS === cid;
      const abutW = nW != null && nW !== cid;
      const abutE = nE != null && nE !== cid;
      const abutN = nN != null && nN !== cid;
      const abutS = nS != null && nS !== cid;
      const joinNW = cellToCluster.get(`${gx - 1},${gy - 1}`) === cid;
      const joinNE = cellToCluster.get(`${gx + 1},${gy - 1}`) === cid;
      const joinSW = cellToCluster.get(`${gx - 1},${gy + 1}`) === cid;
      const joinSE = cellToCluster.get(`${gx + 1},${gy + 1}`) === cid;

      const highFirst = (cl.cHash & 1) === 0;
      const isSpur = Boolean(rect && !inMainBar(rect, gx, gy));
      const shell = rect && !isSpur ? {
        connW: gx > rect.minGx, connE: gx < rect.maxGx,
        connN: gy > rect.minGy, connS: gy < rect.maxGy,
        joinNW: gx > rect.minGx && gy > rect.minGy,
        joinNE: gx < rect.maxGx && gy > rect.minGy,
        joinSW: gx > rect.minGx && gy < rect.maxGy,
        joinSE: gx < rect.maxGx && gy < rect.maxGy
      } : null;

      // Keep a joint between adjacent independent blocks.
      const abutSetbackW = Boolean(abutW && !connW);
      const abutSetbackE = Boolean(abutE && !connE);
      let customSouthZMax = null;
      let seamEastToOutskirts = false;
      let hasSandbagTarpPost = false;
      let hasSouthDumpster = false;
      let minorParapetChip = null;
      let upperRightRoofScar = false;

      let collapseMode = 'none';
      let cellFloors = cl.floors;
      let cellWallH = cl.wallH;
      if (isSpur) {
        cellFloors = 1;
        cellWallH = +(0.98 + (((gx * 5 + gy * 3) % 5) * 0.095)).toFixed(3);
      } else if (cl.isLowRuinShell) {
        collapseMode = 'low_ruin_shell';
        cellFloors = 1;
        cellWallH = +(1.34 + (((gx * 7 + gy * 11 + (cl.cHash & 7)) % 5) * 0.044)).toFixed(3);
        if (rect && gx === rect.maxGx && gy === rect.maxGy) {
          customSouthZMax = 0.540;
          hasSandbagTarpPost = true;
        }
      } else if (cl.isEastFrontCascade && rect) {
        collapseMode = 'corner_fall';
        cellFloors = gy === rect.minGy ? 3 : 1;
        seamEastToOutskirts = gx === W - 1;
      } else if (cl.isEastBackGutted && rect) {
        collapseMode = 'bowl';
        cellFloors = 4;
        if (gy === rect.maxGy) {
          customSouthZMax = 0.640;
        }
      } else if (cl.isSteppedRuinBlock && rect) {
        collapseMode = 'stepped_cascade';
        const relX = gx - rect.minGx;
        const isNorthRow = gy === rect.minGy;
        cellFloors = relX === 0 ? (isNorthRow ? 4 : 3) : relX === 1 ? (isNorthRow ? 3 : 2) : (isNorthRow ? 2 : 1);
        cellWallH = cellFloors === 1 ? 1.38 : +(0.34 + cellFloors * 0.84 + 0.06).toFixed(3);
      } else if (cl.hasRightAlleyDiagonalCollapse && rect) {
        if (gx >= rect.maxGx - 1) {
          collapseMode = 'upper_impact';
          cellFloors = gx === rect.maxGx
            ? (gy === rect.maxGy ? 1 : 3)
            : (gy === rect.maxGy ? 3 : 5);
        }
      } else if (cl.isIntactMinorChip && rect && gx === rect.maxGx && gy === rect.maxGy) {
        minorParapetChip = 'SE';
      } else if (cl.isCompact5FC && rect && gx === rect.maxGx && gy === rect.maxGy) {
        upperRightRoofScar = true;
      } else if (cl.isStepped1x2Wing) {
        cellFloors = (idx === 0 ? highFirst : !highFirst) ? 4 : 2;
        cellWallH = +(0.34 + cellFloors * 0.84 + 0.06).toFixed(3);
      }
      const isLowOrOpenTop = isSpur || cl.isCollapsed1x1Shell || cl.isLowRuinShell || collapseMode !== 'none' || (cl.isStepped1x2Wing && cellFloors <= 2);
      const roofAnchorY = isLowOrOpenTop ? 0.14 : (cellWallH + 0.015);

      const info = {
        gx,
        gy,
        cluster: cl,
        cellIdx: idx,
        cellFloors,
        cellWallH: ['upper_impact', 'corner_fall', 'bowl'].includes(collapseMode) ? 0.51 + cellFloors * PANEL_STEP + 0.06 : cellWallH,
        collapseMode,
        isSpur, shell,
        connW, connE, connN, connS,
        abutW, abutE, abutN, abutS,
        abutSetbackW, abutSetbackE,
        customSouthZMax,
        seamEastToOutskirts,
        hasSandbagTarpPost,
        hasSouthDumpster,
        minorParapetChip,
        upperRightRoofScar,
        joinNW, joinNE, joinSW, joinSE,
        faceRunN: isSpur || (shell?.connN ?? connN) ? 0 : rect?.width ?? cl.spanW,
        faceRunS: isSpur || (shell?.connS ?? connS) ? 0 : rect?.width ?? cl.spanW,
        faceRunW: isSpur || (shell?.connW ?? connW) ? 0 : rect?.depth ?? cl.spanD,
        faceRunE: isSpur || (shell?.connE ?? connE) ? 0 : rect?.depth ?? cl.spanD,
        abutH_W: abutW ? clusters[nW].wallH : 0,
        abutH_E: abutE ? clusters[nE].wallH : 0,
        abutH_N: abutN ? clusters[nN].wallH : 0,
        abutH_S: abutS ? clusters[nS].wallH : 0,
        ridgeH: 0,
        roofAnchorY,
        hasAssaultBreach: false,
        breachKind: 'none',
        breachCorner: null,
        midFacadeScar: false,
        leftParapetBreach: false,
        hasRoofCrater: false,
        graffitiRole: null,
        assignedDoorSide: null,
        breachSides: []
      };
      cellMap.set(`${gx},${gy}`, info);
      anchorMap.set((gy << 6) | gx, {
        y: +roofAnchorY.toFixed(3),
        ox: 0.0,
        oz: 0.0,
        scale: cl.isSingle1x1Tp ? 0.64 : 0.72
      });
    }
  }

  for (const inf of cellMap.values()) {
    const sh = inf.shell || inf;
    for (const [k, dx, dy] of [['W', -1, 0], ['E', 1, 0], ['N', 0, -1], ['S', 0, 1]]) {
      const nb = sh['conn' + k] ? cellMap.get(`${inf.gx + dx},${inf.gy + dy}`) : null;
      inf['nbFloors' + k] = nb ? nb.cellFloors : 0;
      inf['nbWallH' + k] = nb ? nb.cellWallH : 0;
    }
  }

  const fiveStoryClusters = clusters.filter((c) => !c.isSingle1x1Tp && !c.isLowRuinShell && !c.isCollapsed1x1Shell && !c.isStepped1x2Wing && (c.floors === 5 || c.isEastBackGutted || c.isGraffitiUpperBlind));

  let graffitiAnchor = null;
  {
    const grafCluster = clusters.find((c) => c.isGraffitiUpperBlind && c.mainBarRect && c.mainBarRect.width >= 2);
    if (grafCluster) {
      const rG = grafCluster.mainBarRect;
      const gxL = rG.minGx;
      const gyS = rG.maxGy;
      for (let x = gxL; x <= rG.maxGx; x++) {
        const cell = cellMap.get(`${x},${gyS}`);
        cell.graffitiRole = x === gxL ? 'upper_left' : x === rG.maxGx ? 'upper_right' : 'upper_center';
      }
      graffitiAnchor = {
        leftGx: gxL, rightGx: rG.maxGx, gy: gyS,
        wx: (gxL + rG.width / 2) * TILE_WORLD_SIZE,
        wy: 3.78, wz: (gyS + 0.5) * TILE_WORLD_SIZE + 0.85
      };
    }
  }

  let cornerBreach5FCount = 0;
  let roofCrater5FCount = 0;
  const applyCornerBreach = (inf, corner) => {
    if (!inf || inf.breachCorner) return false;
    inf.hasAssaultBreach = true;
    inf.breachKind = 'corner_slab';
    inf.breachCorner = corner;
    inf.breachSides = corner === 'SE' ? ['S', 'E'] : ['S', 'W'];
    inf.cluster.hasBattleBreach = true;
    cornerBreach5FCount++;
    return true;
  };

  for (let ci = 0; ci < clusters.length; ci++) {
    const clD = clusters[ci];
    const rD = clD.mainBarRect;
    if (!rD) continue;
    if (clD.hasRightAlleyDiagonalCollapse && rD.width >= 4) {
      const transitionInf = cellMap.get(`${rD.maxGx - 2},${rD.maxGy}`);
      if (transitionInf && transitionInf.cellFloors === 5) {
        applyCornerBreach(transitionInf, 'SE');
      }
    } else if (clD.isCompact5FB) {
      const craterGx = rD.maxGx;
      const craterInf = cellMap.get(`${craterGx},${rD.minGy}`);
      if (craterInf && craterInf.cellFloors === 5) {
        craterInf.hasRoofCrater = true;
        craterInf.roofCraterOffset = [-0.20, 0.32];
        roofCrater5FCount++;
      }
    }
  }

  for (let ci = 0; ci < fiveStoryClusters.length; ci++) {
    const clE = fiveStoryClusters[ci];
    if (clE.isEastBackGutted || clE.isGraffitiUpperBlind) {
      if (clE.isGraffitiUpperBlind && clE.mainBarRect) {
        const northInf = cellMap.get(`${clE.mainBarRect.minGx},${clE.mainBarRect.minGy}`);
        if (northInf) northInf.assignedDoorSide = 'N';
      }
      continue;
    }
    const rectE = clE.mainBarRect;
    if (rectE && rectE.width >= 3) {
      const southRow = [];
      for (let gx = rectE.minGx; gx <= rectE.maxGx; gx++) {
        const inf = cellMap.get(`${gx},${rectE.maxGy}`);
        const allowDiagTransitionDoor = Boolean(clE.hasRightAlleyDiagonalCollapse && gx === rectE.maxGx - 2);
        if (inf && !inf.isSpur && inf.cellFloors === 5 && (!inf.collapseMode || inf.collapseMode === 'none') && (!inf.breachCorner || allowDiagTransitionDoor)) {
          southRow.push(inf);
        }
      }
      if (southRow.length >= 4) {
        southRow[1].assignedDoorSide = 'S';
        southRow[3].assignedDoorSide = 'S';
        continue;
      } else if (southRow.length >= 2) {
        southRow[Math.floor(southRow.length / 2)].assignedDoorSide = 'S';
        continue;
      }
    }
    for (let k = 0; k < clE.cells.length; k++) {
      const { gx, gy } = clE.cells[k];
      if (grid[gy]?.[gx]?.type !== 'building') continue;
      const inf = cellMap.get(`${gx},${gy}`);
      if (!inf || inf.isSpur || inf.cellFloors < 5 || (inf.collapseMode && inf.collapseMode !== 'none')) continue;
      if (inf.faceRunS >= 1 && !inf.connS) inf.assignedDoorSide = 'S';
      else if (inf.faceRunN >= 1 && !inf.connN) inf.assignedDoorSide = 'N';
      else if (inf.faceRunE >= 2 && !inf.connE) inf.assignedDoorSide = 'E';
      else if (inf.faceRunW >= 2 && !inf.connW) inf.assignedDoorSide = 'W';
    }
  }

  for (const cl of fiveStoryClusters) {
    if (cl.isEastBackGutted) continue;
    const clear = cl.cells.map(({ gx, gy }) => cellMap.get(`${gx},${gy}`))
      .filter((info) => info && !info.isSpur && (info.cellFloors === 5 || cl.isGraffitiUpperBlind) && (!info.collapseMode || info.collapseMode === 'none') && !info.breachCorner && !info.hasRoofCrater);
    if (!clear.length) continue;
    const rect = cl.mainBarRect;
    const alongX = rect.width >= rect.depth;
    const axis = alongX ? 'gx' : 'gy';
    const cross = alongX ? 'gy' : 'gx';
    clear.sort((a, b) => a[cross] - b[cross] || a[axis] - b[axis]);
    const rows = new Map();
    for (const info of clear) {
      if (!rows.has(info[cross])) rows.set(info[cross], []);
      rows.get(info[cross]).push(info);
    }
    const row = [...rows.values()].sort((a, b) => b.length - a.length)[0];
    if (row.length >= 3) {
      row[0].roofVents = 1;
      row[Math.floor(row.length / 2)].roofVents = 1;
      row[row.length - 1].roofVents = 1;
    } else if (row.length === 2) {
      row[0].roofVents = 1;
      row[1].roofVents = 1;
    } else if (row.length === 1) {
      row[0].roofVents = 2;
    }
    if (!cl.isGraffitiUpperBlind) {
      clear[Math.floor(clear.length / 2)].roofAccess = true;
      clear[0].mastLeft = true;
      if (clear.length >= 2) clear[clear.length - 1].mastRight = true;
    }
  }

  _cachedBakhmutAnchors = anchorMap;

  return {
    clusters,
    cellMap,
    summary: {
      totalCells: cellMap.size,
      stitchedClusterCount: clusters.length,
      multiCellClusterCount,
      lShapedClusterCount,
      tpSubstation1x1Count,
      collapsedShell1x1Count,
      steppedWing1x2Count,
      cornerBreach5FCount,
      roofCrater5FCount,
      graffitiAnchor,
      roofTypeCounts,
      damagedRoofCount: collapsedShell1x1Count + steppedWing1x2Count + cornerBreach5FCount + roofCrater5FCount,
      identicalCenterBoxCount: 0
    }
  };
}

// Static rooftop details share the wall VBO: rolled ruberoid strips + light-ash dusty weathering patches,
// leaving a darker damp bitumen border exposed right inside the concrete parapet (Overview roof luma = 28..38).
export function addPanelBalcony(mb, isZ, sign, plane, mid, base, width, seed, charred) {
  const steel = [0.106, 0.113, 0.116];
  const kind = (seed >>> 3) % 5;
  const paint = [[0.34,0.35,0.36], [0.431,0.337,0.243], [0.333,0.361,0.322], [0.48,0.46,0.43], steel][kind];
  const screen = charred ? shadeCol(paint, 0.48) : paint;
  const box = (u, y, d, w, h, depth, col, tilt = 0) => {
    const axis = plane + sign * d;
    mb.addBox(isZ ? mid + u : axis, base + y, isZ ? axis : mid + u,
      isZ ? w : depth, h, isZ ? depth : w, col,
      { noBottom: true, spec: 0.13, rotZ: isZ ? tilt : 0, rotX: isZ ? 0 : tilt });
  };
  box(0, 0.06, 0.225, width, 0.12, 0.45, charred ? steel : [0.37,0.36,0.35]);
  const tilt = charred ? -0.064 : (seed % 7 === 0 ? 0.037 : 0);
  for (const side of [-1, 1]) {
    const u = side * (width / 2 - 0.028);
    box(u, 0.275, 0.21, 0.03, 0.31, 0.40, screen);
    box(u, 0.446, 0.21, 0.03, 0.032, 0.42, steel);
  }
  if (kind !== 4) box(0, 0.27, 0.42, width - 0.03, 0.27, 0.032, screen, tilt);
  if (kind === 4 || kind === 0) {
    for (let i = -3; i <= 3; i++) {
      box(i * width / 8, 0.275, 0.439, 0.018, kind === 4 ? 0.34 : 0.24, 0.017,
        kind === 4 ? steel : shadeCol(screen, 0.74));
    }
  }
  box(0, 0.446, 0.42, width, 0.034, 0.034, steel, tilt);
}

// Same factory palette on both sides of the map boundary. Batch-to-batch
// variation is independent of the soot and rain layers in the wall material.
export function panelConcrete1464(seed) {
  const tone = 1 + ((seed >>> 8) % 19 - 9) * 0.01;
  const olive = (seed & 8) ? 0.009 : 0;
  return [(0.324+olive)*tone, 0.346*tone, (0.352-olive)*tone];
}

export function addPanelRoofRolls(mb, x0, x1, z0, z1, y, color, alongZ, far = false) {
  if (x1 - x0 < 0.25 || z1 - z0 < 0.25) return;
  const vertex = (u, v, shade) => {
    const x = x0 + (x1 - x0) * (alongZ ? 1 - v : u);
    const z = z0 + (z1 - z0) * (alongZ ? u : v);
    mb.pushVertex(x, y + 0.006, z, 0, 1, 0, shadeCol(color, shade), 0.09, 0.02);
  };
  const strips = far ? [[0.09, 0.46], [0.54, 0.91]] : [[0.08, 0.34], [0.38, 0.64], [0.68, 0.92]];
  for (let si = 0; si < strips.length; si++) {
    const [start, end] = strips[si];
    const halves = far ? 1 : 2;
    for (let i = 0; i < halves; i++) {
      const a = i / halves, b = (i + 1) / halves;
      const dust = si === 1 ? 1.16 : (si === 0 ? 1.07 : 1.01);
      const left = i === 0 ? 0.84 : dust;
      const right = i === halves - 1 ? (far ? dust : 0.82) : dust;
      vertex(a, end, left); vertex(b, end, right); vertex(b, start, right * 0.91);
      vertex(a, end, left); vertex(b, start, right * 0.91); vertex(a, start, left * 0.91);
    }
  }
  if (!far) {
    // Soft mineral darkening at the edge, fading back into the roll colour.
    const puddle = (u,v,shade) => mb.pushVertex(x0+(x1-x0)*u,y+0.009,z0+(z1-z0)*v,
      0,1,0,shadeCol(color,shade),0.09,0.02);
    const seed = hashBldg255(x0*100,z0*100,y*100);
    const flip = seed & 1;
    // Heat-welded repairs with an exposed asphalt seam and a dusted edge.
    if (seed % 3 === 0) {
      const x = x0+(x1-x0)*(0.28+0.1*((seed>>>4)%4));
      const z = z0+(z1-z0)*0.52;
      const patch = (dx,dz,k) => mb.pushVertex(x+dx,y+0.012,z+dz,0,1,0,shadeCol(color,k),0.09,0.02);
      patch(-0.115,0.068,0.53); patch(0.118,0.071,0.61); patch(0.10,-0.08,1.14);
      patch(-0.115,0.068,0.53); patch(0.10,-0.08,1.14); patch(-0.103,-0.09,0.51);
    }
    const edge = (i) => {
      const angle = Math.PI*i/20;
      const radius = 0.23+((seed >>> i)%17)/100;
      const u = radius*Math.cos(angle), v = radius*Math.sin(angle)*0.72;
      puddle(flip?1-u:u, flip?1-v:v, 1.0);
    };
    for (let i=0;i<10;i++) {
      puddle(flip,flip,0.48);
      edge(i+1);
      edge(i);
    }
  }
}

export function addPanelRoofMast(mb, x, y, z, height, far = false) {
  const steel = [0.184, 0.192, 0.203];
  const top = y + height;
  // Three faces around the pole and a flat horizontal TV aerial.
  const points = [[-0.014, 0.010], [0.014, 0.010], [0, -0.015]];
  for (let i = 0; i < (far ? 1 : 3); i++) {
    const [a, b] = points[i], [c, d] = points[(i + 1) % 3];
    mb.addQuad([x+a,y,z+b], [x+c,y,z+d], [x+c,top,z+d], [x+a,top,z+b], steel, 0.2);
  }
  mb.addQuad([x-0.16,top,z+0.02], [x+0.16,top,z+0.02],
    [x+0.16,top,z-0.02], [x-0.16,top,z-0.02], steel, 0.18);
  if (!far) for (const offset of [-0.13, 0, 0.13]) {
    mb.addBox(x+offset, top, z, 0.018, 0.018, 0.29, steel, { noBottom: true });
  }
}

export function addPanelRoofBox(mb, x, y, z, w, d, h, access, far = false) {
  const concrete = access ? [0.295, 0.301, 0.306] : [0.251, 0.256, 0.262];
  const lid = access ? [0.130, 0.136, 0.144] : [0.252, 0.260, 0.270];
  const edge = z + d / 2, top = y + h;
  if (far && !access) {
    mb.addQuad([x-w/2,y,edge], [x+w/2,y,edge], [x+w/2,top,edge], [x-w/2,top,edge], concrete, 0.14);
  } else {
    mb.addBox(x, y + h / 2, z, w, h, d, concrete, { topCol: lid, noBottom: true, spec: 0.14 });
  }
  if (far && access) return;
  if (access) {
    const face = edge + 0.006;
    mb.addQuad([x-0.09,y,face], [x+0.09,y,face], [x+0.09,top-0.05,face], [x-0.09,top-0.05,face],
      [0.095, 0.101, 0.11], 0.15);
  }
  mb.addBox(x, top+0.021, z, w+0.08, 0.042, d+0.08, lid, { noBottom: true, spec: 0.14 });
}

const PANEL_STEP = (PANEL_WALL_H - 0.51 - PANEL_ATTIC_H) / 5;

function clampPointXZ(p, clampBox, pad = 0.015) {
  if (!clampBox) return p;
  if (Number.isFinite(clampBox.minX)) p[0] = Math.max(clampBox.minX + pad, p[0]);
  if (Number.isFinite(clampBox.maxX)) p[0] = Math.min(clampBox.maxX - pad, p[0]);
  if (Number.isFinite(clampBox.minZ)) p[2] = Math.max(clampBox.minZ + pad, p[2]);
  if (Number.isFinite(clampBox.maxZ)) p[2] = Math.min(clampBox.maxZ - pad, p[2]);
  return p;
}

// ═══════════════════════════════════════════════════════════════════════════
// Step 5.1f-r: 4-Layer Architectural Ruin System for 1-464 Precast Panel Blocks
//   1) Stepped outer concrete panel breaks (`0.24..0.28m` `#707578` spall cross-sections, half-windows & `#17181a` soot plumes)
//   2) Strictly orthogonal (`X/Z` ONLY) interior apartment bays (`#5f4232..#7c563f` brick-ochre, `#6c665d` peeling plaster,
//      `#181716` corner soot, rectangular doorway openings & `0.45..0.90m` horizontal floor shelves; `outerLitWindowsCount = 0`)
//   3) Large readable hollow-core precast floor slabs (`2.4..4.2m x 1.2..1.7m x 0.22m`, top light-ash `#686d70..#7c8184` luma 55..74,
//      subtle trapezoidal broken end with round hollow-core bores & 2-3 short `#2a2c2e` rebar rods)
//   4) Continuous displaced 3D light-ash rubble talus slope (`noBottom: true`, `#6a6f72..#828689` crests & `#34383b` hollows + 5-8 chunks)
// ═══════════════════════════════════════════════════════════════════════════

function clampBoxForRotBox(cx, cy, cz, w, d, yaw, clampBox, pad = 0.024) {
  if (!clampBox) return [cx, cy, cz];
  const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
  const hx = c * w * 0.5 + s * d * 0.5 + pad;
  const hz = s * w * 0.5 + c * d * 0.5 + pad;
  let rx = cx, rz = cz;
  if (Number.isFinite(clampBox.minX) && Number.isFinite(clampBox.maxX) && clampBox.maxX - clampBox.minX < hx * 2) return null;
  if (Number.isFinite(clampBox.minZ) && Number.isFinite(clampBox.maxZ) && clampBox.maxZ - clampBox.minZ < hz * 2) return null;
  if (Number.isFinite(clampBox.minX)) rx = Math.max(clampBox.minX + hx, rx);
  if (Number.isFinite(clampBox.maxX)) rx = Math.min(clampBox.maxX - hx, rx);
  if (Number.isFinite(clampBox.minZ)) rz = Math.max(clampBox.minZ + hz, rz);
  if (Number.isFinite(clampBox.maxZ)) rz = Math.min(clampBox.maxZ - hz, rz);
  return [rx, cy, rz];
}

// Layer 4: Continuous low-poly displaced 3D light-ash concrete rubble talus slope (`displacement slope mesh`, `noBottom: true`, `spec = 0.16` -> crisp concrete grain!)
export function addContinuousRubbleTalus3D(mb, opts = {}) {
  const {
    x0 = -1.0, x1 = 1.0,
    z0 = -0.5, z1 = 0.5,
    baseY = 0.014,
    peakH = 0.68,
    wallSide = 'N', // 'N' | 'S' | 'W' | 'E' | 'NW' | 'NE' | 'BOWL'
    tone = 'light_ash', // 'light_ash' (ground talus #6a6f72..#828689) | 'dark_bowl' (smoky upper room rubble floor luma 18..32)
    nx = 10,
    nz = 6,
    chunks = 8,
    seed = 1,
    clampBox = null
  } = opts;
  if (x1 - x0 < 0.16 || z1 - z0 < 0.14) return;

  const isDarkBowl = tone === 'dark_bowl';
  // Step 5.1f-r2: High-contrast dry ash-concrete talus (`#787d81..#969b9f`) & readable concrete-brick core rubble (ZERO black pits!)
  const ashBright  = isDarkBowl ? [0.388, 0.402, 0.414] : [0.456, 0.476, 0.490]; // #969b9f dry light-ash crest
  const ashMid     = isDarkBowl ? [0.278, 0.286, 0.294] : [0.354, 0.370, 0.382]; // #787d81 crushed concrete slope
  const ashHollow  = isDarkBowl ? [0.148, 0.146, 0.144] : [0.156, 0.166, 0.176]; // #34383b inter-block crevice (never pitch-black!)
  const brickDust  = isDarkBowl ? [0.445, 0.282, 0.188] : [0.385, 0.252, 0.176]; // #9c6444 warm crushed terracotta-brick grit
  const panelChunk = isDarkBowl ? [0.365, 0.380, 0.392] : [0.392, 0.408, 0.422];
  const spallTop   = isDarkBowl ? [0.435, 0.452, 0.466] : [0.472, 0.492, 0.506];
  const brickBlock = [0.475, 0.302, 0.198]; // #a66c49 shattered brick masonry block

  const rnd = (a, b) => (hashBldg255(seed + a * 37, b * 53 + 11, 1871) & 1023) / 1023;

  // Ground ALL outer non-wall boundaries cleanly to zero height so talus NEVER has a vertical "draped cloth" cutoff edge!
  const slopeEnvelope = (u, v) => {
    const latX = Math.sin(Math.PI * u);
    const latZ = Math.sin(Math.PI * v);
    if (wallSide === 'N') return Math.pow(Math.max(0, 1.0 - v), 1.35) * Math.pow(latX, 0.55);
    if (wallSide === 'S') return Math.pow(v, 1.35) * Math.pow(latX, 0.55);
    if (wallSide === 'W') return Math.pow(Math.max(0, 1.0 - u), 1.35) * Math.pow(latZ, 0.55);
    if (wallSide === 'E') return Math.pow(u, 1.35) * Math.pow(latZ, 0.55);
    if (wallSide === 'NW') {
      // Taper smoothly along x = x0 outer lower half (`v > 0.35`) too so left edge grounds organically!
      const leftTaper = u < 0.14 ? (0.35 + 0.65 * (u / 0.14)) * Math.max(0, 1.0 - v * 0.92) : 1.0;
      const d = Math.min(1.0, Math.hypot(u * 0.88, v * 0.98));
      return Math.pow(Math.max(0, 1.0 - d), 1.30) * Math.min(1.0, leftTaper + (1.0 - v) * 0.5);
    }
    if (wallSide === 'NE') {
      const d = Math.min(1.0, Math.hypot((1.0 - u) * 0.88, v * 0.98));
      return Math.pow(Math.max(0, 1.0 - d), 1.30);
    }
    // 'BOWL': raised around rear/side walls & undulating rubble mounds across an interior breach floor
    const rimBoost = 0.34 * (1.0 - v) + 0.20 * u + 0.46 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
    return Math.max(0.12, Math.min(1.0, rimBoost));
  };

  const grid = [];
  for (let j = 0; j <= nz; j++) {
    const v = j / nz;
    const row = [];
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      let px = x0 + (x1 - x0) * u;
      let pz = z0 + (z1 - z0) * v;

      // Irregular multi-lobe scalloped outer toe + lateral jitter so talus reads as granular crushed concrete piles, never a flat sheet!
      const lobe = 0.66 + 0.22 * Math.sin(u * 13.7 + (seed % 11)) + 0.12 * Math.cos(u * 23.1 - v * 11.3);
      if (wallSide === 'N' && j >= nz - 1) {
        const kToe = j === nz ? 1.0 : 0.45;
        const fan = Math.sin(Math.PI * Math.min(0.96, Math.max(0.04, u)));
        pz = z0 + (z1 - z0) * (v * (1.0 - kToe) + kToe * (0.48 + 0.52 * lobe * Math.pow(fan, 0.45)));
      } else if (wallSide === 'S' && j <= 1) {
        const kToe = j === 0 ? 1.0 : 0.45;
        const fan = Math.sin(Math.PI * Math.min(0.96, Math.max(0.04, u)));
        pz = z1 - (z1 - z0) * ((1 - v) * (1.0 - kToe) + kToe * (0.48 + 0.52 * lobe * Math.pow(fan, 0.45)));
      } else if (wallSide === 'W' && i >= nx - 1) {
        const kToe = i === nx ? 1.0 : 0.45;
        const fan = Math.sin(Math.PI * Math.min(0.96, Math.max(0.04, v)));
        px = x0 + (x1 - x0) * (u * (1.0 - kToe) + kToe * (0.48 + 0.52 * lobe * Math.pow(fan, 0.45)));
      } else if (wallSide === 'NW') {
        if (j === nz || i === nx) {
          px = x0 + (px - x0) * (0.62 + 0.38 * lobe);
          pz = z0 + (pz - z0) * (0.62 + 0.38 * lobe);
        }
      } else if (wallSide !== 'BOWL' && i > 0 && i < nx && j > 0 && j < nz) {
        px += (rnd(i, j + 17) - 0.5) * ((x1 - x0) / nx) * 0.42;
        pz += (rnd(i + 19, j) - 0.5) * ((z1 - z0) / nz) * 0.42;
      }

      const env = slopeEnvelope(u, v);
      const isGroundedEdge = wallSide !== 'BOWL' && (
        (wallSide === 'N' && (j === nz || i === 0 || i === nx)) ||
        (wallSide === 'S' && (j === 0 || i === 0 || i === nx)) ||
        (wallSide === 'W' && (i === nx || j === 0 || j === nz)) ||
        (wallSide === 'E' && (i === 0 || j === 0 || j === nz)) ||
        (wallSide === 'NW' && (j === nz || i === nx || (i === 0 && j >= 2))) ||
        (wallSide === 'NE' && (j === nz || i === 0 || (i === nx && j >= 2)))
      );
      const ridge = 0.50 + 0.34 * Math.sin(u * 15.3 + (seed % 7) * 1.3) * Math.cos(v * 12.1 - (seed % 5) * 1.1) + (rnd(i, j) - 0.5) * 0.52;
      const clampedRidge = Math.max(0.02, Math.min(1.0, ridge));
      const hDisp = isGroundedEdge
        ? 0.003
        : peakH * env * (0.48 + 0.64 * clampedRidge);
      const pt = clampPointXZ([px, baseY + hDisp, pz], clampBox, 0.016);
      row.push({ p: pt, ridge: isGroundedEdge ? 0.30 : clampedRidge, env });
    }
    grid.push(row);
  }

  const vColAt = (cell, i, j) => {
    const r = cell.ridge;
    let c;
    if (r < 0.40) {
      const k = r / 0.40;
      c = [
        ashHollow[0] + (ashMid[0] - ashHollow[0]) * k,
        ashHollow[1] + (ashMid[1] - ashHollow[1]) * k,
        ashHollow[2] + (ashMid[2] - ashHollow[2]) * k
      ];
    } else {
      const k = (r - 0.40) / 0.60;
      c = [
        ashMid[0] + (ashBright[0] - ashMid[0]) * k,
        ashMid[1] + (ashBright[1] - ashMid[1]) * k,
        ashMid[2] + (ashBright[2] - ashMid[2]) * k
      ];
    }
    if (cell.env > 0.44 && ((i * 3 + j * 5 + seed) % 6 === 0)) {
      c = [c[0] * 0.72 + brickDust[0] * 0.28, c[1] * 0.72 + brickDust[1] * 0.28, c[2] * 0.72 + brickDust[2] * 0.28];
    }
    return c;
  };

  // Emit crisp faceted triangles (each triangle uses its own true geometric normal so ridges & gullies read as rocky concrete rubble, NEVER smooth cloth!)
  const emitTriFaceted = (ia, ja, ib, jb, ic, jc) => {
    const ca = grid[ja][ia], cb = grid[jb][ib], cc = grid[jc][ic];
    const a = ca.p, b = cb.p, c = cc.p;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let fnx = uy * vz - uz * vy;
    let fny = uz * vx - ux * vz;
    let fnz = ux * vy - uy * vx;
    let pA = a, pB = b, pC = c;
    let colA = vColAt(ca, ia, ja), colB = vColAt(cb, ib, jb), colC = vColAt(cc, ic, jc);
    if (fny < 0) {
      fnx = -fnx; fny = -fny; fnz = -fnz;
      pB = c; pC = b;
      const tmp = colB; colB = colC; colC = tmp;
    }
    const fl = Math.hypot(fnx, fny, fnz);
    if (fl < 1e-6) return;
    fnx /= fl; fny /= fl; fnz /= fl;
    const sp = isDarkBowl ? 0.12 : 0.16;
    mb.pushVertex(pA[0], pA[1], pA[2], fnx, fny, fnz, colA, sp, 0.01);
    mb.pushVertex(pB[0], pB[1], pB[2], fnx, fny, fnz, colB, sp, 0.01);
    mb.pushVertex(pC[0], pC[1], pC[2], fnx, fny, fnz, colC, sp, 0.01);
  };

  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if ((i + j) & 1) {
        emitTriFaceted(i, j, i + 1, j, i + 1, j + 1);
        emitTriFaceted(i, j, i + 1, j + 1, i, j + 1);
      } else {
        emitTriFaceted(i, j, i + 1, j, i, j + 1);
        emitTriFaceted(i + 1, j, i + 1, j + 1, i, j + 1);
      }
    }
  }

  // Embed angular broken concrete wall-panel chunks, slab fragments & brick-masonry blocks across both upper slope and lower toe
  for (let ci = 0; ci < chunks; ci++) {
    const ru = 0.08 + ((ci + 0.30 + rnd(ci, 91) * 0.55) / Math.max(1, chunks)) * 0.84;
    const rv = wallSide === 'BOWL'
      ? (0.14 + rnd(ci, 97) * 0.72)
      : (0.10 + rnd(ci, 97) * 0.76);
    const gi = Math.min(nx, Math.max(0, Math.round(ru * nx)));
    const gj = Math.min(nz, Math.max(0, Math.round((wallSide === 'S' ? (1 - rv) : rv) * nz)));
    const baseCell = grid[gj][gi];
    const scaleK = wallSide === 'BOWL' ? 0.82 : (1.12 - rv * 0.42);
    const cw = Math.min((x1 - x0) * 0.38, (0.26 + rnd(ci, 103) * 0.42) * scaleK);
    const cd = Math.min((z1 - z0) * 0.46, (0.18 + rnd(ci, 107) * 0.28) * scaleK);
    if (cw < 0.13 || cd < 0.11) continue;
    const ch = (0.09 + rnd(ci, 113) * 0.13) * scaleK;
    const yaw = (rnd(ci, 127) - 0.5) * 1.65;
    const safePt = clampBoxForRotBox(baseCell.p[0], baseCell.p[1] + ch * 0.26, baseCell.p[2], cw, cd, yaw, clampBox, 0.022);
    if (!safePt) continue;
    const isBrick = (ci % 5 === 2);
    const isDarkStone = (ci % 5 === 4);
    const bCol = isBrick ? brickBlock : (isDarkStone ? ashHollow : panelChunk);
    mb.addBox(safePt[0], safePt[1], safePt[2], cw, ch, cd, bCol, {
      rotY: yaw,
      rotX: (wallSide === 'N' ? 0.24 : wallSide === 'S' ? -0.24 : 0.10) * (1.0 - rv * 0.5),
      rotZ: (rnd(ci, 131) - 0.5) * 0.30,
      taperTopX: 0.66 + (ci % 3) * 0.12,
      taperTopZ: 0.72 + (ci % 2) * 0.12,
      noBottom: true,
      topCol: isBrick ? brickBlock : (isDarkStone ? ashMid : spallTop),
      spec: 0.15,
      heat: 0.01
    });
  }
}

// Layer 3: Large readable precast hollow-core floor slab (`1-2` slabs per breach, `len = 2.4..4.2m, wid = 1.2..1.7m, thick = 0.22m`),
// physically resting from `topAnchor` (`u = 0` intact bearing shelf) down at natural `18°..36°` onto `botTarget` (`u = 1` broken end),
// with light-ash top face (`#686d70..#7c8184`, `luma = 55..74`), circular hollow-core bores on the bright fracture face & 2-3 short dark rebar rods!
export function addLargeHollowCoreSlab3D(mb, opts = {}) {
  const {
    topAnchor = [0, 2.6, -0.8],
    botTarget = [0, 1.4,  1.2],
    width = 1.44,
    thick = 0.22,
    roll = 0.07,
    seed = 1,
    clampBox = null
  } = opts;

  let dx = botTarget[0] - topAnchor[0];
  let dy = botTarget[1] - topAnchor[1];
  let dz = botTarget[2] - topAnchor[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.45) return;
  const lx = dx / len, ly = dy / len, lz = dz / len;

  // Orthonormal right vector `R0` in XZ plane + upward surface normal `N0` (`N0.y > 0`)
  let r0x = -lz, r0z = lx;
  const r0Len = Math.hypot(r0x, r0z);
  if (r0Len < 1e-4) { r0x = 1; r0z = 0; } else { r0x /= r0Len; r0z /= r0Len; }
  // N0 = cross(L, R0) or cross(R0, L) chosen so N0.y > 0
  let n0x = -r0z * ly, n0y = r0z * lx - r0x * lz, n0z = r0x * ly;
  if (n0y < 0) {
    r0x = -r0x; r0z = -r0z;
    n0x = -n0x; n0y = -n0y; n0z = -n0z;
  }
  const n0Len = Math.hypot(n0x, n0y, n0z) || 1;
  n0x /= n0Len; n0y /= n0Len; n0z /= n0Len;

  const cr = Math.cos(roll), sr = Math.sin(roll);
  const wx = r0x * cr + n0x * sr, wy = n0y * sr, wz = r0z * cr + n0z * sr;
  const nx = -r0x * sr + n0x * cr, ny = n0y * cr, nz = -r0z * sr + n0z * cr;

  // Step 5.1f-r2: High-contrast dry ash-concrete slab albedo calibrated to post-gamma `#808589 .. #9ba0a4` (screen `luma = 68..92`) + `#222528` dark inter-slab crevices!
  const slabHingeAsh  = [0.278, 0.292, 0.304]; // #7c8185 dust-darkened upper hinge
  const slabBodyAsh   = [0.344, 0.360, 0.374]; // #8b9094 dry ash-concrete slab body
  const slabLipBright = [0.398, 0.416, 0.430]; // #989da1 sunlit snapped concrete edge
  const fractureFaceC = [0.418, 0.436, 0.450];
  const precastSideC  = [0.252, 0.266, 0.278];
  const soffitDarkC   = [0.056, 0.062, 0.068]; // #222528 dark inter-slab shadow gap
  const crackGrooveC  = [0.218, 0.228, 0.238]; // subtle dusty concrete crack (ZERO black racing stripes!)
  const coreBoreVoid  = [0.032, 0.035, 0.040];
  const rebarDarkC    = [0.072, 0.076, 0.082]; // #2a2c2e

  const pt = (u, v, lift = 0, pad = 0.015) => clampPointXZ([
    topAnchor[0] + lx * (len * u) + wx * (width * v) + nx * lift,
    topAnchor[1] + ly * (len * u) + wy * (width * v) + ny * lift,
    topAnchor[2] + lz * (len * u) + wz * (width * v) + nz * lift
  ], clampBox, pad);

  // Chipped broken precast slab silhouette (non-surfboard, jagged side spall notches + trapezoidal broken lower nose `u = 0.76..1.00`)
  const uLeftSnap  = 0.79 + ((seed % 4) * 0.035);
  const uRightSnap = 0.76 + (((seed >>> 2) % 4) * 0.038);
  const vChipR     =  0.41 + ((seed % 3) * 0.025);
  const vChipL     = -0.40 - (((seed >>> 3) % 3) * 0.025);
  const vStepA     = -0.16 + (((seed >>> 4) % 5) - 2) * 0.03;
  const vStepB     =  0.18 + (((seed >>> 6) % 5) - 2) * 0.03;
  const rimUV = [
    [0.02,      -0.46], // 0: chipped upper-left bearing corner
    [0.00,       0.47], // 1: upper-right bearing corner
    [0.44,       vChipR], // 2: mid-right spall notch
    [uRightSnap, 0.49], // 3: lower-right edge before snap
    [0.99,       vStepB], // 4: trapezoidal snapped concrete nose
    [0.92,       vStepA], // 5: stepped snapped concrete notch
    [uLeftSnap, -0.48], // 6: lower-left edge before snap
    [0.48,       vChipL]  // 7: mid-left spall notch
  ];

  if (opts.shatteredEdge) {
    // Preserve the three bearing faces for hollow cores and rebar.
    rimUV[5][0] = 0.72;
    rimUV.splice(7, 1, [0.63,-0.46], [0.56,-0.26], [0.42,-0.29], [0.39,-0.48], [0.19,-0.37]);
    rimUV.splice(2, 1, [0.27,0.48], [0.36,0.28], [0.49,0.27], [0.54,0.46], [0.67,0.39]);
  }
  const snap = opts.shatteredEdge ? 7 : 3;
  const topPts = rimUV.map(([u, v]) => pt(u, v, 0));
  const botPts = rimUV.map(([u, v]) => pt(u, v, -thick));
  const cTop   = pt(0.46, 0.0, 0);
  const cBot   = pt(0.46, 0.0, -thick);

  const colForU = (u) => (u < 0.16 ? slabHingeAsh : u > 0.76 ? slabLipBright : slabBodyAsh);
  const pushTop = (p, c) => mb.pushVertex(p[0], p[1], p[2], nx, ny, nz, c, 0.14, 0.01);
  const pushBot = (p) => mb.pushVertex(p[0], p[1], p[2], -nx, -ny, -nz, soffitDarkC, 0.07, 0.0);

  for (let i = 0; i < rimUV.length; i++) {
    const j = (i + 1) % rimUV.length;
    const cI = colForU(rimUV[i][0]);
    const cJ = colForU(rimUV[j][0]);
    const ux = topPts[i][0] - cTop[0], uy = topPts[i][1] - cTop[1], uz = topPts[i][2] - cTop[2];
    const vx = topPts[j][0] - cTop[0], vy = topPts[j][1] - cTop[1], vz = topPts[j][2] - cTop[2];
    const dotN = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
    const isSnapFace = i >= snap && i <= snap + 2;
    if (dotN >= 0) {
      pushTop(cTop, slabBodyAsh); pushTop(topPts[i], cI); pushTop(topPts[j], cJ);
      pushBot(cBot); pushBot(botPts[j]); pushBot(botPts[i]);
      mb.addQuad(topPts[i], botPts[i], botPts[j], topPts[j], isSnapFace ? fractureFaceC : precastSideC, 0.13, 0.01);
    } else {
      pushTop(cTop, slabBodyAsh); pushTop(topPts[j], cJ); pushTop(topPts[i], cI);
      pushBot(cBot); pushBot(botPts[i]); pushBot(botPts[j]);
      mb.addQuad(topPts[j], botPts[j], botPts[i], topPts[i], isSnapFace ? fractureFaceC : precastSideC, 0.13, 0.01);
    }
  }

  // 1 subtle diagonal stress fracture crack + 2 small fallen rubble chunks resting on the upper hinge (zero black racing stripes!)
  {
    const c0 = pt(0.46, -0.38, 0.004), c1 = pt(0.58, 0.34, 0.004);
    const c2 = pt(0.594, 0.34, 0.004), c3 = pt(0.474, -0.38, 0.004);
    const ux = c1[0] - c0[0], uy = c1[1] - c0[1], uz = c1[2] - c0[2];
    const vx = c2[0] - c0[0], vy = c2[1] - c0[1], vz = c2[2] - c0[2];
    if ((uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz >= 0) {
      mb.addQuad(c0, c1, c2, c3, crackGrooveC, 0.08, 0.0);
    } else {
      mb.addQuad(c3, c2, c1, c0, crackGrooveC, 0.08, 0.0);
    }
    for (let ck = 0; ck < 2; ck++) {
      const pCk = pt(0.14 + ck * 0.22, ck === 0 ? -0.18 : 0.16, 0.045);
      const cw = 0.26 - ck * 0.05, cd = 0.20, ch = 0.10;
      const safeCk = clampBoxForRotBox(pCk[0], pCk[1], pCk[2], cw, cd, seed * 0.4 + ck, clampBox, 0.02);
      if (safeCk) {
        mb.addBox(safeCk[0], safeCk[1], safeCk[2], cw, ch, cd, ck === 0 ? precastSideC : [0.342, 0.206, 0.136], {
          rotY: seed * 0.4 + ck, topCol: ck === 0 ? slabLipBright : [0.392, 0.238, 0.156], noBottom: true, spec: 0.13, heat: 0.0
        });
      }
    }
  }

  // Round hollow-core bores (`5` circular core voids) + `2-3` minimal thin dark-steel rebar rods strictly on the bright snapped fracture face!
  const snapSegs = [[snap, snap+1, 2], [snap+1, snap+2, 2], [snap+2, snap+3, 1]];
  let rebarEmitted = 0;
  for (const [ia, ib, nBores] of snapSegs) {
    const aT = topPts[ia], bT = topPts[ib];
    const ex = bT[0] - aT[0], ey = bT[1] - aT[1], ez = bT[2] - aT[2];
    const eLen = Math.hypot(ex, ey, ez);
    if (eLen < 0.16) continue;
    const tx = ex / eLen, ty = ey / eLen, tz = ez / eLen;
    let fnx = ey * nz - ez * ny, fny = ez * nx - ex * nz, fnz = ex * ny - ey * nx;
    if (fnx * lx + fny * ly + fnz * lz < 0) { fnx = -fnx; fny = -fny; fnz = -fnz; }
    const fl = Math.hypot(fnx, fny, fnz) || 1;
    fnx /= fl; fny /= fl; fnz /= fl;

    for (let bi = 0; bi < nBores; bi++) {
      const t = (bi + 0.5) / nBores;
      const uMid = rimUV[ia][0] + (rimUV[ib][0] - rimUV[ia][0]) * t;
      const vMid = rimUV[ia][1] + (rimUV[ib][1] - rimUV[ia][1]) * t;
      const cB = pt(uMid, vMid, -thick * 0.52);
      const bx = cB[0] + fnx * 0.006, by = cB[1] + fny * 0.006, bz = cB[2] + fnz * 0.006;
      const rB = Math.min(0.052, thick * 0.25);
      const hex = [];
      for (let k = 0; k < 6; k++) {
        const ang = (k * Math.PI) / 3;
        const ca = Math.cos(ang) * rB, sa = Math.sin(ang) * rB;
        hex.push(clampPointXZ([bx + tx * ca + nx * sa, by + ty * ca + ny * sa, bz + tz * ca + nz * sa], clampBox, 0.012));
      }
      const hux = hex[1][0] - hex[0][0], huy = hex[1][1] - hex[0][1], huz = hex[1][2] - hex[0][2];
      const hvx = hex[2][0] - hex[0][0], hvy = hex[2][1] - hex[0][1], hvz = hex[2][2] - hex[0][2];
      if ((huy * hvz - huz * hvy) * fnx + (huz * hvx - hux * hvz) * fny + (hux * hvy - huy * hvx) * fnz >= 0) {
        mb.addQuad(hex[0], hex[1], hex[2], hex[3], coreBoreVoid, 0.04, 0.0);
        mb.addQuad(hex[0], hex[3], hex[4], hex[5], coreBoreVoid, 0.04, 0.0);
      } else {
        mb.addQuad(hex[3], hex[2], hex[1], hex[0], coreBoreVoid, 0.04, 0.0);
        mb.addQuad(hex[5], hex[4], hex[3], hex[0], coreBoreVoid, 0.04, 0.0);
      }

      if (rebarEmitted < 3 && (bi === 0)) {
        const rLen = 0.22;
        const rxMid = bx + fnx * (rLen * 0.45);
        const ryMid = by + (fny - 0.28) * (rLen * 0.45);
        const rzMid = bz + fnz * (rLen * 0.45);
        const safeRb = clampBoxForRotBox(rxMid, ryMid, rzMid, rLen, 0.02, Math.atan2(-fnz, fnx), clampBox, 0.02);
        if (safeRb) {
          mb.addBox(safeRb[0], safeRb[1], safeRb[2], rLen, 0.017, 0.017, rebarDarkC, {
            rotY: Math.atan2(-fnz, fnx),
            rotZ: Math.atan2(fny - 0.28, Math.hypot(fnx, fnz)),
            noBottom: true,
            spec: 0.20,
            heat: 0.0
          });
          rebarEmitted++;
        }
      }
    }
  }
}

// Layer 2: Strictly orthogonal (`X` and `Z` axes ONLY) interior apartment room bays (`rotX = rotY = rotZ = 0`!)
// with subdued matte ochre-brick & peeling dusty-beige plaster partitions (`#5f4232..#7c563f`, `#6c665d`),
// deep corner/ceiling soot (`#181716`), rectangular doorway openings, and horizontal inter-floor shelves (`0.45..0.90m`).
export function addOrthogonalApartmentBay3D(mb, opts = {}) {
  const {
    x0 = -1.2, x1 = 1.2,
    z0 = -1.2, z1 = 0.8,
    baseY = 1.3,
    stories = 2,
    storyH = PANEL_STEP,
    backWall = true,
    leftWall = false,
    rightWall = false,
    midSplitX = null,
    midSplitZ = null,
    shelves = true,
    stepDownDir = 1, // +1: steps down toward +X/+Z; -1: steps down toward -X/+Z
    seed = 1,
    clampBox = null
  } = opts;
  if (x1 - x0 < 0.35 || z1 - z0 < 0.35 || stories < 1) return;

  const tWall        = 0.165; // 0.15..0.18m partition thickness
  const tSlab        = 0.145;
  // Step 5.1f-r2: Gritty post-gamma calibrated dusty-terracotta / light-ochre brick (`#9c6444..#b87b56`) & light lime plaster (`#8f8679..#a69d8f`)
  // with `spec = 0.09 < 0.10, heat = 0.0` (`outerLitWindowsCount = 0`), charred mortar wall crests (ZERO bright white scale-model tray rims!),
  // and crisp `#8e9397` ribbed inter-floor concrete shelves!
  const brickOchreA  = [0.352, 0.204, 0.132]; // post-gamma #9c6444 dusty-terracotta brick
  const brickOchreB  = [0.432, 0.258, 0.166]; // post-gamma #b87b56 sunlit light-ochre clay brick
  const plasterBeige = [0.402, 0.374, 0.334]; // post-gamma #a69d8f light lime interior plaster
  const plasterMid   = [0.332, 0.306, 0.270]; // post-gamma #8f8679 aged lime-sand plaster
  const sootDeep     = [0.032, 0.034, 0.038]; // #161719 narrow black gunpowder soot tongues on blast edges & scorched crests
  const wallCrestAsh = [0.195, 0.192, 0.188]; // dusty charred mortar top on broken partition walls (never bright white tray rim!)
  const shelfTopDust = [0.252, 0.260, 0.268]; // readable ash-dusted concrete floor deck (zero black holes!)
  const concSnapEdge = [0.398, 0.414, 0.428]; // #8b9094 dry ribbed inter-floor concrete shelf fascia

  const orthoBox = (cx, cy, cz, sx, sy, sz, col, topC = wallCrestAsh, botC = null) => {
    if (sx < 0.015 || sy < 0.015 || sz < 0.015) return;
    let bx0 = cx - sx * 0.5, bx1 = cx + sx * 0.5;
    let bz0 = cz - sz * 0.5, bz1 = cz + sz * 0.5;
    if (clampBox) {
      const pad = 0.014;
      if (Number.isFinite(clampBox.minX)) bx0 = Math.max(clampBox.minX + pad, bx0);
      if (Number.isFinite(clampBox.maxX)) bx1 = Math.min(clampBox.maxX - pad, bx1);
      if (Number.isFinite(clampBox.minZ)) bz0 = Math.max(clampBox.minZ + pad, bz0);
      if (Number.isFinite(clampBox.maxZ)) bz1 = Math.min(clampBox.maxZ - pad, bz1);
    }
    if (bx1 - bx0 < 0.015 || bz1 - bz0 < 0.015) return;
    mb.addBox((bx0 + bx1) * 0.5, cy, (bz0 + bz1) * 0.5, bx1 - bx0, sy, bz1 - bz0, col, {
      topCol: topC,
      botCol: botC || [0.115, 0.112, 0.110],
      noBottom: !botC,
      spec: 0.09,
      heat: 0.0
    });
  };

  // Axis-aligned wall segment along X (`alongX = true`, fixed `zCoord`) or along Z (`alongX = false`, fixed `xCoord`)
  const emitOrthoWall = (alongX, fixedC, a0, a1, yBot, hFull, wantDoor, stepEnd, salt) => {
    const span = a1 - a0;
    if (span < 0.28 || hFull < 0.18) return;
    const hVal = hashBldg255(seed + salt * 19, Math.round(yBot * 31), 2411);
    const primaryCol = (hVal % 4 === 0) ? plasterBeige : ((hVal & 1) ? brickOchreB : brickOchreA);
    const secondCol  = (hVal % 4 === 0) ? brickOchreB : ((hVal & 2) ? plasterBeige : plasterMid);

    if (wantDoor && span >= 1.04 && hFull >= 0.56) {
      const doorW = Math.min(0.46, span * 0.32);
      const doorH = Math.min(0.58, hFull - 0.14);
      const dMid = a0 + span * ((hVal & 2) ? 0.44 : 0.56);
      const d0 = dMid - doorW * 0.5;
      const d1 = dMid + doorW * 0.5;
      const hLeft  = stepEnd < 0 ? hFull * 0.76 : hFull;
      const hRight = stepEnd > 0 ? hFull * 0.74 : hFull;
      const hLint  = Math.max(0.10, Math.min(hLeft, hRight) - doorH);

      if (alongX) {
        orthoBox((a0 + d0) * 0.5, yBot + hLeft * 0.5, fixedC, d0 - a0, hLeft, tWall, primaryCol);
        orthoBox((d1 + a1) * 0.5, yBot + hRight * 0.5, fixedC, a1 - d1, hRight, tWall, secondCol);
        if (doorH + hLint <= hFull + 0.02) {
          orthoBox(dMid, yBot + doorH + hLint * 0.5, fixedC, doorW + 0.04, hLint, tWall, brickOchreB);
        }
        // Shadowed hallway recess (`#222528` dark grey-brown, not huge black void) + narrow `#161719` soot tongue above doorway lintel!
        orthoBox(dMid, yBot + doorH * 0.5, fixedC - 0.042, doorW, doorH, 0.04, [0.068, 0.062, 0.058], [0.068, 0.062, 0.058]);
        orthoBox(dMid, yBot + doorH + Math.min(0.11, hLint) * 0.5, fixedC + tWall * 0.5 + 0.008, doorW * 0.92, Math.min(0.11, hLint), 0.015, sootDeep, sootDeep);
      } else {
        orthoBox(fixedC, yBot + hLeft * 0.5, (a0 + d0) * 0.5, tWall, hLeft, d0 - a0, primaryCol);
        orthoBox(fixedC, yBot + hRight * 0.5, (d1 + a1) * 0.5, tWall, hRight, a1 - d1, secondCol);
        if (doorH + hLint <= hFull + 0.02) {
          orthoBox(fixedC, yBot + doorH + hLint * 0.5, dMid, tWall, hLint, doorW + 0.04, brickOchreB);
        }
        orthoBox(fixedC - 0.042 * stepDownDir, yBot + doorH * 0.5, dMid, 0.04, doorH, doorW, [0.068, 0.062, 0.058], [0.068, 0.062, 0.058]);
        orthoBox(fixedC + (tWall * 0.5 + 0.008) * stepDownDir, yBot + doorH + Math.min(0.11, hLint) * 0.5, dMid, 0.015, Math.min(0.11, hLint), doorW * 0.92, sootDeep, sootDeep);
      }
    } else {
      // Stepped orthogonal 3-tier broken masonry crest (zero ruler-flat horizontal tray rims, zero sharp triangles!)
      const sA = a0 + span * 0.38;
      const sB = a0 + span * 0.72;
      const hHi  = hFull;
      const hMid = hFull * (stepEnd === 0 ? 0.86 : 0.70);
      const hLow = hFull * (stepEnd === 0 ? 0.94 : 0.44);
      const [h1, h2, h3] = stepEnd >= 0 ? [hHi, hMid, hLow] : [hLow, hMid, hHi];
      const crestDark = [0.115, 0.112, 0.110];
      if (alongX) {
        orthoBox((a0 + sA) * 0.5, yBot + h1 * 0.5, fixedC, sA - a0, h1, tWall, primaryCol, wallCrestAsh);
        orthoBox((sA + sB) * 0.5, yBot + h2 * 0.5, fixedC, sB - sA, h2, tWall, secondCol, crestDark);
        orthoBox((sB + a1) * 0.5, yBot + h3 * 0.5, fixedC, a1 - sB, h3, tWall, primaryCol, sootDeep);
      } else {
        orthoBox(fixedC, yBot + h1 * 0.5, (a0 + sA) * 0.5, tWall, h1, sA - a0, primaryCol, wallCrestAsh);
        orthoBox(fixedC, yBot + h2 * 0.5, (sA + sB) * 0.5, tWall, h2, sB - sA, secondCol, crestDark);
        orthoBox(fixedC, yBot + h3 * 0.5, (sB + a1) * 0.5, tWall, h3, a1 - sB, primaryCol, sootDeep);
      }
    }

    // Contrasting torn lime-plaster / ochre-brick masonry patch + narrow `#161719` blast-edge soot tongue (`0.14m` wide)
    const blastEdgeC = stepEnd >= 0 ? (a1 - 0.09) : (a0 + 0.09);
    if (alongX) {
      orthoBox((a0 + a1) * 0.5, yBot + hFull * 0.48, fixedC + tWall * 0.5 + 0.006, Math.min(0.68, span * 0.42), hFull * 0.52, 0.014, primaryCol === plasterBeige ? brickOchreB : plasterBeige);
      if (stepEnd !== 0) orthoBox(blastEdgeC, yBot + hFull * 0.36, fixedC + tWall * 0.5 + 0.007, 0.14, hFull * 0.62, 0.014, sootDeep, sootDeep);
    } else {
      orthoBox(fixedC + (tWall * 0.5 + 0.006) * stepDownDir, yBot + hFull * 0.48, (a0 + a1) * 0.5, 0.014, hFull * 0.52, Math.min(0.68, span * 0.42), primaryCol === plasterBeige ? brickOchreB : plasterBeige);
      if (stepEnd !== 0) orthoBox(fixedC + (tWall * 0.5 + 0.007) * stepDownDir, yBot + hFull * 0.36, blastEdgeC, 0.014, hFull * 0.62, 0.14, sootDeep, sootDeep);
    }
  };

  // Base concrete-dust room floor slab at `baseY` (readable ash-concrete, NEVER pitch-black!)
  orthoBox((x0 + x1) * 0.5, baseY + 0.03, (z0 + z1) * 0.5, (x1 - x0) * 0.96, 0.06, (z1 - z0) * 0.96, concSnapEdge, shelfTopDust);

  for (let st = 0; st < stories; st++) {
    const yFl = baseY + st * storyH;
    const isTopSt = st === stories - 1;
    const hW = storyH - (st > 0 ? tSlab * 0.35 : 0) - (isTopSt ? 0.08 : 0.0);
    // Retract upper stories slightly toward the intact corner so the multi-story breach forms a natural stepped bowl
    const ret = st * 0.18;
    const sx0 = stepDownDir > 0 ? x0 : Math.min(x1 - 0.4, x0 + ret);
    const sx1 = stepDownDir > 0 ? Math.max(x0 + 0.4, x1 - ret) : x1;
    const sz1 = Math.max(z0 + 0.45, z1 - ret * 0.85);

    if (backWall) {
      emitOrthoWall(true, z0 + tWall * 0.5, sx0, sx1, yFl, hW, (st + seed) % 2 === 0, isTopSt ? stepDownDir : 0, st * 7 + 1);
    }
    if (leftWall) {
      emitOrthoWall(false, x0 + tWall * 0.5, z0 + tWall, sz1, yFl, hW, st === 0, 1, st * 7 + 2);
    }
    if (rightWall) {
      emitOrthoWall(false, x1 - tWall * 0.5, z0 + tWall, sz1, yFl, hW, st === 0, 1, st * 7 + 3);
    }
    if (midSplitX != null && midSplitX > sx0 + 0.38 && midSplitX < sx1 - 0.38) {
      emitOrthoWall(false, midSplitX, z0 + tWall * 0.8, Math.min(sz1, z0 + (z1 - z0) * 0.88), yFl, hW * (isTopSt ? 0.78 : 0.96), true, 1, st * 7 + 4);
    }
    if (midSplitZ != null && midSplitZ > z0 + 0.38 && midSplitZ < sz1 - 0.32) {
      emitOrthoWall(true, midSplitZ, sx0 + 0.05, sx1 - 0.08, yFl, hW * (isTopSt ? 0.74 : 0.94), true, stepDownDir, st * 7 + 5);
    }

    // Horizontal inter-floor landing shelves (`полки этажей`, `width 0.45..0.90m`) so 2F/3F/4F/5F story rhythm reads clearly!
    if (shelves && st > 0) {
      const shelfD = Math.min(0.86, Math.max(0.46, (z1 - z0) * (0.56 - st * 0.10)));
      if (backWall && sz1 - z0 > shelfD + 0.05) {
        orthoBox((sx0 + sx1) * 0.5, yFl - tSlab * 0.5, z0 + shelfD * 0.5, sx1 - sx0, tSlab, shelfD, concSnapEdge, shelfTopDust, sootDeep);
      }
      const sideShelfW = Math.min(0.76, Math.max(0.45, (x1 - x0) * (0.38 - st * 0.06)));
      if (leftWall && sx1 - x0 > sideShelfW + 0.1) {
        orthoBox(x0 + sideShelfW * 0.5, yFl - tSlab * 0.5, (z0 + sz1) * 0.5, sideShelfW, tSlab, sz1 - z0, concSnapEdge, shelfTopDust, sootDeep);
      }
      if (rightWall && x1 - sx0 > sideShelfW + 0.1) {
        orthoBox(x1 - sideShelfW * 0.5, yFl - tSlab * 0.5, (z0 + sz1) * 0.5, sideShelfW, tSlab, sz1 - z0, concSnapEdge, shelfTopDust, sootDeep);
      }
      if (midSplitX != null && midSplitX > sx0 + 0.35 && midSplitX < sx1 - 0.35) {
        orthoBox(midSplitX, yFl - tSlab * 0.5, z0 + Math.min(shelfD * 1.25, (sz1 - z0) * 0.72) * 0.5, 0.56, tSlab, Math.min(shelfD * 1.25, (sz1 - z0) * 0.72), concSnapEdge, shelfTopDust, sootDeep);
      }
    }
  }
}

// Layer 1: Stepped break of outer 1-464 concrete wall panel (`0.24..0.28m` thickness) with `#707578` exposed concrete cross-section,
// surviving half-window opening with blown wooden frame stub, and `#17181a` vertical soot plume!
export function addSteppedPanelBreakLip3D(mb, opts = {}) {
  const {
    alongX = true,
    plane = 0.0,
    outSign = 1, // +1 if outer facade faces +Z/+X, -1 if -Z/-X
    u0 = -0.8, u1 = 0.8,
    y0 = 0.5,
    storyH = PANEL_STEP,
    keepStart = true, // true: intact at u0 stepping down toward u1; false: intact at u1 stepping down toward u0
    clampBox = null
  } = opts;
  const span = u1 - u0;
  if (span < 0.32 || storyH < 0.35) return;

  const thick     = 0.25; // 0.24..0.28m outer precast concrete wall panel
  const panelSkin = [0.305, 0.320, 0.330];
  const spallGrey = [0.435, 0.452, 0.466]; // #8e9397 crisp dry exposed concrete fracture cross-section
  const sootPlume = [0.032, 0.034, 0.038]; // #161719 narrow gunpowder soot tongue
  const frameStub = [0.405, 0.412, 0.420]; // splintered Soviet window frame remnant

  const centerP = plane - outSign * (thick * 0.5);
  const putSeg = (sa, sb, ya, yb, col, topC = spallGrey) => {
    if (sb - sa < 0.02 || yb - ya < 0.02) return;
    const mid = (sa + sb) * 0.5;
    const sx = alongX ? (sb - sa) : thick;
    const sz = alongX ? thick : (sb - sa);
    let cx = alongX ? mid : centerP;
    let cz = alongX ? centerP : mid;
    if (clampBox) {
      const safe = clampBoxForRotBox(cx, (ya + yb) * 0.5, cz, sx, sz, 0, clampBox, 0.014);
      if (!safe) return;
      cx = safe[0]; cz = safe[2];
    }
    mb.addBox(cx, (ya + yb) * 0.5, cz, sx, yb - ya, sz, col, {
      topCol: topC,
      sideCol: spallGrey,
      noBottom: true,
      spec: 0.14,
      heat: 0.0
    });
  };

  // Build 3 stepped orthogonal segments forming a broken half-window opening + spalled concrete step!
  const s1 = span * 0.34;
  const s2 = span * 0.36;
  const s3 = span * 0.24;
  const winBot = y0 + storyH * 0.24;
  const winTop = y0 + storyH * 0.80;
  if (keepStart) {
    // Full-height jamb pier [u0 .. u0+s1], half-window sill [u0+s1 .. u0+s1+s2, y0 .. winBot], low concrete step [.. +s3]
    putSeg(u0, u0 + s1, y0, y0 + storyH * 0.94, panelSkin);
    putSeg(u0 + s1, u0 + s1 + s2, y0, winBot, panelSkin);
    putSeg(u0 + s1 + s2, Math.min(u1, u0 + s1 + s2 + s3), y0, y0 + storyH * 0.14, spallGrey);
    // Blown window sill & vertical frame jamb stub inside the half-window notch + soot plume rising on pier
    putSeg(u0 + s1 + 0.01, u0 + s1 + 0.045, winBot, winTop * 0.92, frameStub, frameStub);
    const sootP = plane + outSign * 0.008;
    const sootMid = u0 + s1 * 0.55;
    if (alongX) mb.addBox(sootMid, y0 + storyH * 0.56, sootP, s1 * 0.78, storyH * 0.76, 0.014, sootPlume, { noBottom: true, spec: 0.05, heat: 0.0 });
    else mb.addBox(sootP, y0 + storyH * 0.56, sootMid, 0.014, storyH * 0.76, s1 * 0.78, sootPlume, { noBottom: true, spec: 0.05, heat: 0.0 });
  } else {
    putSeg(u1 - s1, u1, y0, y0 + storyH * 0.94, panelSkin);
    putSeg(u1 - s1 - s2, u1 - s1, y0, winBot, panelSkin);
    putSeg(Math.max(u0, u1 - s1 - s2 - s3), u1 - s1 - s2, y0, y0 + storyH * 0.14, spallGrey);
    putSeg(u1 - s1 - 0.045, u1 - s1 - 0.01, winBot, winTop * 0.92, frameStub, frameStub);
    const sootP = plane + outSign * 0.008;
    const sootMid = u1 - s1 * 0.55;
    if (alongX) mb.addBox(sootMid, y0 + storyH * 0.56, sootP, s1 * 0.78, storyH * 0.76, 0.014, sootPlume, { noBottom: true, spec: 0.05, heat: 0.0 });
    else mb.addBox(sootP, y0 + storyH * 0.56, sootMid, 0.014, storyH * 0.76, s1 * 0.78, sootPlume, { noBottom: true, spec: 0.05, heat: 0.0 });
  }
}

// Step 5.1f-r2: Fallen / canted 1-464 exterior wall-panel fragment WITH a real U-shaped half-window opening,
// exposed `#8e9397` dry concrete fracture edge, splintered window-frame jamb & narrow `#161719` blast soot tongue!
export function addBrokenWindowPanelChunk3D(mb, opts = {}) {
  const {
    cx = 0, cy = 1.0, cz = 0,
    w = 1.48, d = 1.08, thick = 0.20,
    yaw = 0.2, pitch = -0.34, roll = 0.12,
    clampBox = null
  } = opts;
  const panelTop  = [0.398, 0.414, 0.428]; // #8b9094 dry outer precast concrete
  const spallEdge = [0.468, 0.488, 0.502]; // #9ba0a4 bright broken concrete thickness
  const darkCrev  = [0.056, 0.062, 0.068]; // #222528 under-panel shadow crevice
  const frameRem  = [0.435, 0.440, 0.446];
  const sootMark  = [0.032, 0.034, 0.038]; // #161719

  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const placePart = (lu, lv, lw, ld, lh, col, topC = panelTop) => {
    const px = cx + (lu * cp) * cyaw - lv * syaw;
    const py = cy + lu * sp;
    const pz = cz + (lu * cp) * syaw + lv * cyaw;
    const safe = clampBoxForRotBox(px, py, pz, lw, ld, yaw, clampBox, 0.022);
    if (!safe) return;
    mb.addBox(safe[0], safe[1], safe[2], lw, lh, ld, col, {
      rotY: yaw,
      rotZ: pitch,
      rotX: roll,
      topCol: topC,
      botCol: darkCrev,
      noBottom: true,
      spec: 0.14,
      heat: 0.01
    });
  };
  // U-shaped half-window wall panel: bottom sill bar + left pier + right shorter broken pier + window frame jamb!
  placePart(-w * 0.22, 0.0,       w * 0.48, d,        thick, spallEdge, panelTop);
  placePart( w * 0.20, -d * 0.33, w * 0.46, d * 0.32, thick, spallEdge, panelTop);
  placePart( w * 0.13,  d * 0.34, w * 0.32, d * 0.30, thick, spallEdge, spallEdge);
  placePart( w * 0.04, -d * 0.15, w * 0.36, 0.038,    thick * 0.55, frameRem, frameRem);
  placePart(-w * 0.02, -d * 0.28, 0.18,     0.26,     thick + 0.018, sootMark, sootMark);
}


// Emit a continuous vertex-stitched 3-sided tube along `pts` (`[[x,y,z], ...]`) with radial outward normals
function emitCableTube3D(mb, pts, rad, col, spec = 0.14, heat = 0.02) {
  if (!pts || pts.length < 2) return;
  const rings = [];
  const ANGS = [0.0, 2.0943951, 4.1887902]; // 0°, 120°, 240°
  for (let k = 0; k < pts.length; k++) {
    const pPrev = pts[Math.max(0, k - 1)];
    const pNext = pts[Math.min(pts.length - 1, k + 1)];
    let tx = pNext[0] - pPrev[0];
    let ty = pNext[1] - pPrev[1];
    let tz = pNext[2] - pPrev[2];
    const tLen = Math.hypot(tx, ty, tz) || 1.0;
    tx /= tLen; ty /= tLen; tz /= tLen;
    // Stable orthonormal frame (U, V) perpendicular to tangent T
    let ux = -tz, uy = 0.0, uz = tx;
    let uLen = Math.hypot(ux, uy, uz);
    if (uLen < 1e-3) { ux = 1.0; uy = 0.0; uz = 0.0; uLen = 1.0; }
    ux /= uLen; uy /= uLen; uz /= uLen;
    const vx = ty * uz - tz * uy;
    const vy = tz * ux - tx * uz;
    const vz = tx * uy - ty * ux;
    const ring = [];
    for (let si = 0; si < 3; si++) {
      const ca = Math.cos(ANGS[si]);
      const sa = Math.sin(ANGS[si]);
      const nx = ux * ca + vx * sa;
      const ny = uy * ca + vy * sa;
      const nz = uz * ca + vz * sa;
      ring.push({
        p: [pts[k][0] + nx * rad, pts[k][1] + ny * rad, pts[k][2] + nz * rad],
        n: [nx, ny, nz]
      });
    }
    rings.push(ring);
  }
  const skyNormal = [0,1,0];
  const pushCableVert = v => {
    mb.data.push(...v.p,...(heat===-16 ? skyNormal : v.n),...col,spec,heat);
  };
  for (let k = 0; k < rings.length - 1; k++) {
    const r0 = rings[k];
    const r1 = rings[k + 1];
    for (let si = 0; si < 3; si++) {
      const sj = (si + 1) % 3;
      const a = r0[si], b = r1[si], c = r1[sj], d = r0[sj];
      pushCableVert(a); pushCableVert(b); pushCableVert(c);
      pushCableVert(a); pushCableVert(c); pushCableVert(d);
    }
  }
}

// Every point is seated on an intact roofing bay. A span carries both
// endpoint coordinates in the unused material channels of this batch.
const ROOF_SITES = [
  [-2.72,17.6], [.58,17.72], [8.36,16.64], [14.48,16.64,PANEL_WALL_H+.16],
  [19.46,17.28], [22.54,17.32], [27.44,16.66], [38.94,16.72,4.66],
  [-3.7,2.6], [1.02,8.55,3.78], [6.63,10.59,PANEL_WALL_H+.16], [11.44,11.18],
  [14.54,11.22], [19.48,13.38,PANEL_WALL_H+.16], [22.52,13.32], [27.38,10.66],
  [40.12,7.67,3.75], [23.18,-3.15], [40.66,-5.46]
];
const ROOF_SPANS = [[0,1],[2,3],[4,5],[6,7],[8,9],[9,10],[11,12],[13,14],
  [15,16],[3,12],[4,13],[5,14],[6,15],[15,17],[18,16]];
export function emitRoofNetwork3D(mb) {
  const start = mb.vertexCount;
  const steel = [.141,.157,.176], ceramic = [.37,.38,.39];
  const line = [.46,.49,.525];
  const pin = (i,k) => {
    const [x,z,y=PANEL_WALL_H] = ROOF_SITES[i];
    return [x+k*.125,y+1.21+.07*(i%3),z+k*.17];
  };
  const owner = i => {
    const [x,z] = ROOF_SITES[i];
    return Math.round((x+16)*8)*512+Math.round((z+16)*8);
  };
  const tag = (offset,a,b=a) => {
    for (let j=offset;j<mb.data.length;j+=11) {
      mb.data[j+9]=owner(a);
      mb.data[j+10]=-100-owner(b);
    }
  };
  ROOF_SITES.forEach(([x,z,y=PANEL_WALL_H],i) => {
    const offset = mb.data.length;
    const h = pin(i,0)[1]-y;
    mb.addCylinder(x,y+h/2-.045,z,.025,.025,h+.07,'y',5,steel,{noCaps:true});
    mb.addBox(x,y+h-.08,z,.55,.036,.037,steel,{rotY:-.937});
    for (const k of [-1,1]) {
      const [px,py,pz]=pin(i,k);
      mb.addBox(px,py-.034,pz,.058,.09,.058,ceramic,{taperTopX:.7,taperTopZ:.7,noBottom:true});
    }
    tag(offset,i);
  });
  const spansStart = mb.vertexCount;
  for (const [a,b] of ROOF_SPANS) {
    const offset = mb.data.length;
    for (const k of [-1,1]) {
      const p=pin(a,k), q=pin(b,k);
      const sag=.31+.04*((a+b)%4)+.012*k;
      const points=Array.from({length:8},(_,j)=>{
        const t=j/7;
        return [p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t-4*sag*t*(1-t),p[2]+(q[2]-p[2])*t];
      });
      emitCableTube3D(mb,points,.011,line);
    }
    tag(offset,a,b);
  }
  const dropsStart=mb.vertexCount;
  for (const [i,dir] of [[2,1],[7,-1]]) {
    const offset=mb.data.length;
    const [x,y,z]=pin(i,dir);
    emitCableTube3D(mb,Array.from({length:9},(_,j)=>{
      const t=j/8;
      return [x+dir*1.21*(1-Math.exp(-5*t)),y-3.18*t*t,z+.73*t];
    }),.011,line);
    tag(offset,i);
  }
  return {start,spansStart,dropsStart,end:mb.vertexCount};
}

// Bakhmut, metres in world space. All ribbons are open underneath.
export function emitSouthStreetscape3D(mb, grid, noise) {
  const stone = [0.35,0.366,0.38], paving = [0.228,0.235,0.245];
  const shade = (col,k) => col.map(v => v*k);
  const patch = (x,z,w,d,h,col) => mb.addQuad([x,h,z],[x,h,z+d],[x+w,h,z+d],[x+w,h,z],col,0.09,-14);
  // BR-100 profile swept along the outer edge. The last 24 mm darken into each joint.
  function curb(length, sample) {
    let prev;
    const section = (s,k) => {
      const [x,z,nx,nz] = sample(s);
      const p = (r,h) => [x + nx*r,h,z + nz*r];
      const row = [p(0,0.012),p(0,0.115),p(0.025,0.14),p(0.15,0.14)];
      if (prev) {
        for (let j=0;j<3;j++) {
          const a=prev[j], b=row[j], c=row[j+1], d=prev[j+1];
          const normal = j===0 ? [-nx,0,-nz] : j===1 ? [-nx*0.707,0.707,-nz*0.707] : [0,1,0];
          const col = shade(stone,k * [0.51,0.96,0.86][j]);
          const forward = (b[2]-a[2])*nx > (b[0]-a[0])*nz;
          for (const v of forward ? [a,b,c,a,c,d] : [a,d,c,a,c,b]) mb.pushVertex(...v,...normal,col,0.1,-14);
        }
      }
      prev=row;
    };
    section(0,1);
    for (let i=0;i<length;i++) {
      const end=Math.min(i+1,length);
      // Subdivide only bends to follow the arc of the paving.
      const a=sample(i), b=sample(end);
      if (a[2]!==b[2] || a[3]!==b[3]) {
        for(let n=1;n<6;n++) section(i+(end-i)*n/6,0.93);
      }
      section(Math.max(i,end-0.024),0.86+0.14*noise(i,Math.floor(length*31)));
      section(end,0.46);
    }
  }
  function frontage(x,end,z,doors) {
    const w=end-x;
    patch(x,z-0.42,w,0.41,0.126,paving);
    patch(x,z-0.31,w,0.15,0.129,[.111,.113,.082]);
    for (const door of doors) patch(door-0.39,z-0.42,0.78,0.30,0.132,paving);
    curb(w,s=>[x+s,z,0,-1]);
  }
  for (const row of [2,6,9]) {
    for (const [a,b] of [[0,6],[7,10],[11,14]]) {
      let start=a;
      const solid = x => ['building','urban_block'].includes(grid[row]?.[x]?.type);
      while (start<b) {
        if (!solid(start)) { start++; continue; }
        let end=start+1;
        while (end<b && solid(end)) end++;
        frontage(start*2+0.02,end*2-0.02,row*2+1.98,
          (start===0 && row===9 ? [2.47,6.47] : [start*2+3.48,start*2+9.48]).filter(x=>x<end*2-0.4));
        start=end;
      }
    }
  }
  frontage(-6.15,-2.15,21.79,[-4.2]);
  frontage(38.95,53.65,10.78,[41.85,48.65]);
  // A pair of low bushes in the sealed building setback, clear of doors.
  for (const cx of [1.32,5.38]) {
    if (!['building','urban_block'].includes(grid[9]?.[Math.floor(cx/2)]?.type)) continue;
    for(let k=0;k<9;k++) {
      const dx=Math.cos(k*2.4), dz=Math.sin(k*2.4);
      const p=[cx+.22*dx,.14,19.77+dz*.123];
      const q=[cx+.19*dz,.14,19.77-dx*.108];
      const tip=[cx+.135*dx,.29+noise(k,701)*.136,19.77+dz*.115];
      mb.pushVertex(...p,0,1,0,[.07,.075,.056],.02,-14);
      mb.pushVertex(...q,0,1,0,[.081,.09,.062],.02,-14);
      mb.pushVertex(...tip,0,1,0,[.14,.158,.093],.02,-14);
    }
  }
  // Opposing corners. Inward normals follow quarter circles at the side streets.
  function corner(x,z,sign,len,depth,r) {
    const straight=len-r, arc=r*Math.PI/2;
    const sample = s => {
      if (s<straight) return [x+sign*(len-s),z,0,1];
      const t=Math.min(Math.PI/2,(s-straight)/r);
      const u=Math.sin(t), v=Math.cos(t);
      return [x+sign*r*(1-u),z+r*(1-v)+Math.max(0,s-straight-arc),sign*u,v];
    };
    curb(straight+arc+depth-r,sample);
    const left=Math.min(x,x+sign*len);
    patch(left,z+r,len,depth-r,0.134,paving);
    patch(sign>0?x+r:left,z,straight,r,0.134,paving);
    for(let i=0;i<6;i++) {
      const pt = k => {
        const [px,pz]=sample(straight+arc*k/6);
        return [px,0.133,pz];
      };
      const mid=[x+sign*r,0.133,z+r];
      mb.addQuad(mid,pt(sign>0?i:i+1),pt(sign>0?i+1:i),mid,paving,0.1,-14);
    }
    for(let i=1;i<len;i++) patch(x+sign*i,z+0.16,0.018,depth-0.16,0.136,shade(paving,0.56));
    for(let i=1;i<depth;i++) patch(left+0.16,z+i,len-0.32,0.018,0.137,shade(paving,0.6));
  }
  corner(-0.07,25.87,-1,13.93,2.37,0.78);
  corner(36.07,25.87,1,36.0,2.37,0.76);
  // West side road between the projecting shop window and the first entrance.
  patch(-1.74,18.15,1.67,1.81,0.018,[0.117,0.116,0.111]);
  curb(1.81,s=>[-1.61,18.15+s,-1,0]);
  curb(1.81,s=>[0.02,18.15+s,1,0]);
  for(let i=0;i<3;i++) {
    const x=-1.59+i*0.61;
    patch(x,18.34,0.29,1.52,0.021,[0.264,0.277,0.302]);
    patch(x+0.035,18.43+0.35*i,0.075,0.08,0.022,[0.146,0.15,0.161]);
  }
  patch(-2.16,19.96,2.09,0.68,0.13,paving);
  curb(2.09,s=>[-2.16+s,20.64,0,-1]);
  patch(36.07,19.87,36.0,0.77,0.132,paving);
  for(const [x,w] of [[36.08,0.53],[36.77,0.65],[37.62,34.38]]) curb(w,s=>[x+s,20.64,0,-1]);
  curb(3.90,s=>[30.02,16.07+s,1,0]);
  curb(5.94,s=>[30.02+s,19.98,0,-1]);
  for(let i=0;i<16;i++) {
    const x=36.31+noise(i,313)*0.96, z=21.22+noise(i,314)*0.86;
    const h=0.08+noise(i,315)*0.18;
    mb.addBox(x,0.014+h/2,z,0.27,h,0.22,shade(stone,0.6+noise(i,316)*0.62),
      {noBottom:true,rotY:i*1.6,taperTopX:0.57,spec:0.09});
  }
  curb(1.85,s=>[27.98,18.12+s,-1,0]);
  curb(36.12,s=>[-0.06+s,28.07,0,1]);

  // Sparse height samples for the outfield. Vary the patch colour per
  // fragment so these triangles need only describe the relief.
  const field = (x0,x1,z0,z1,nx,nz) => {
    const point = (i,j) => {
      const x=x0+(x1-x0)*i/nx, z=z0+(z1-z0)*j/nz;
      const h=.095+.044*Math.sin(x*.82)*Math.cos(z*1.18)+.035*noise(i,j,913);
      return [x,h,z];
    };
    for(let i=0;i<nx;i++) for(let j=0;j<nz;j++){
      const a=point(i,j),b=point(i,j+1),c=point(i+1,j+1),d=point(i+1,j);
      mb.addQuad(a,b,c,d,[.177,.204,.129],.04,-18);
    }
  };
  field(-50,78,28.06,68,44,12);
  field(-50,-.03,-.28,19.7,17,8);

  // Step 1b: Dense dark-graphite urban asphalt courtyard & concrete driveways across wx = 36.02..76.0, wz = -10.5..+20.0
  // under the minimap (screen luma 16..26, meanG - meanB <= 0, ZERO green grass on the right flank!).
  const yardAsph  = [0.098, 0.106, 0.122]; // post-shader RGB ~(17, 18.4, 21.2), luma ~18.4
  const yardDrive = [0.122, 0.130, 0.146]; // concrete courtyard driveway lanes, luma ~22.6
  const yardApron = [0.138, 0.146, 0.162]; // weathered precast apron slabs, luma ~25.5
  const yardJoint = [0.064, 0.070, 0.082]; // dark tar expansion seams
  const yardCurb  = [0.195, 0.204, 0.220];
  mb.addQuad([36.02, 0.118, -10.6], [36.02, 0.118, 19.92], [76.0, 0.112, 19.92], [76.0, 0.112, -10.6], yardAsph, 0.03, -14);
  // East-west courtyard driveway between east_front_ruin & NE-3 (`wz = 11.15..15.65`) + northern service lane (`wz = -3.1..+0.05`)
  patch(36.04, 11.15, 38.5, 4.50, 0.124, yardDrive);
  patch(36.04, -3.10, 38.5, 3.15, 0.123, yardDrive);
  // North-south courtyard connector lanes (`wx = 36.15..38.95` and `wx = 53.75..58.25`)
  patch(36.15, -0.10, 2.80, 15.80, 0.125, yardDrive);
  patch(53.75, -2.90, 4.40, 18.55, 0.125, yardDrive);
  // Concrete service pad behind NE-3 & subtle precast slab expansion joints
  patch(58.35, 1.20, 15.5, 9.60, 0.122, yardApron);
  for (let jx = 39.5; jx <= 71.5; jx += 3.2) {
    patch(jx, 11.18, 0.045, 4.44, 0.127, yardJoint);
    if (jx >= 58.0) patch(jx, 1.24, 0.045, 9.52, 0.125, yardJoint);
  }
  curb(37.5, (s) => [36.20 + s, 11.12, 0, 1]);
  curb(37.5, (s) => [36.20 + s, 15.68, 0, -1]);
}

// Upper parts share the west corner shop's cuttable span. The concrete pad stays in СРЕЗ.
export function emitBusShelter3D(mb) {
  const steel=[0.145,0.161,0.173], ash=[0.38,0.374,0.35], wood=[0.30,0.228,0.169];
  const box=(x,y,z,w,h,d,col,rotZ=0)=>mb.addBox(-3.74+x,0.134+y,27.02+z,w,h,d,col,
    {noBottom:true,spec:0.11,heat:-14,rotZ});
  for(const x of [-1.68,1.68]) {
    for(const z of [-0.68,0.68]) box(x,1.09,z,0.082,2.18,0.082,steel);
    box(x,0.87,-0.04,0.062,1.37,1.22,ash);
    box(x,1.59,0,0.09,0.067,1.37,steel);
    box(x,0.18,0,0.09,0.085,1.37,steel);
  }
  for(const x of [-1.11,0,1.11]) {
    box(x,1.03,-0.68,1.085,1.72,0.065,ash);
    box(x,0.25,-0.636,1.08,0.16,0.025,[0.245,0.24,0.223]);
  }
  for(const x of [-0.555,0.555]) box(x,1.1,-0.68,0.052,2.2,0.098,steel);
  box(0,1.89,-0.68,3.42,0.068,0.085,steel);
  box(0,2.2,0,3.72,0.106,1.79,steel);
  for(let i=-2;i<=2;i++) box(i*0.724,2.264,0,0.707,0.028,1.74,[0.21,0.214,0.22]);
  for(const x of [-1,1]) {
    box(x,0.24,-0.21,0.074,0.48,0.42,steel);
    box(x,0.64,-0.42,0.058,0.54,0.055,steel);
  }
  for(let i=0;i<3;i++) {
    box(0,0.495,-0.36+i*0.154,2.8,0.059,0.132,wood);
    box(0,0.69+i*0.12,-0.38,2.8,0.096,0.042,wood);
  }
  // Sun-bleached notices, torn corners and spall marks.
  for(let i=0;i<6;i++) {
    const x=i<4 ? -1.39+i*0.164 : 0.97+(i-4)*0.22;
    const y=1.38+0.14*Math.sin(i*4);
    box(x,y,-0.637,0.19,0.258,0.008,i%2?[0.55,0.49,0.36]:[0.63,0.61,0.54],0.21*Math.sin(i));
    box(x,y+0.058,-0.628,0.146,0.028,0.008,steel);
  }
  for(let i=0;i<19;i++) box(1.46*Math.sin(i*7),1.22+0.42*Math.cos(i*3.6),-0.64,0.046,0.03,0.009,steel,i);
  // Round precast litter bin, recessed black mouth.
  const ring=(i,r,y)=>[-6.02+r*Math.cos(i*Math.PI/6),y,27.43+r*Math.sin(i*Math.PI/6)];
  for(let i=0;i<12;i++) {
    const a=ring(i,0.26,0.79), b=ring(i+1,0.26,0.79);
    mb.addQuad(ring(i,0.21,0.134),a,b,ring(i+1,0.21,0.134),ash,0.09,-14);
    mb.addQuad(a,ring(i,0.19,0.79),ring(i+1,0.19,0.79),b,ash,0.09,-14);
    mb.addQuad(ring(i,0.19,0.79),ring(0,0,0.69),ring(0,0,0.69),ring(i+1,0.19,0.79),[0.06,0.06,0.06],0.04,-14);
  }
  box(2.22,1.25,-0.45,0.067,2.5,0.067,steel);
  box(2.22,2.24,-0.42,0.49,0.64,0.048,[0.14,0.24,0.374]);
  box(2.22,2.29,-0.39,0.395,0.44,0.018,[0.78,0.77,0.7]);
  box(2.22,2.29,-0.374,0.314,0.16,0.018,steel);
  for(const x of [2.12,2.22,2.32]) box(x,2.315,-0.362,0.072,0.062,0.01,ash);
  for(const x of [2.13,2.31]) box(x,2.2,-0.365,0.055,0.064,0.012,steel);
}

// Step 5.1f-r2: Flat ragged street-level concrete dust, fine gravel & flat-splinter scree apron (`0.4..1.2m` onto adjacent asphalt/apron,
// strictly at `wy = 0.015..0.025m` <= 0.012m above `Y_ROAD_BASE = 0.0135m` and `< 0.032m` so `walkableViolations === 0`!)
export function addFlatStreetScreeApron3D(mb, opts = {}) {
  const {
    cx = 0, cz = 0,
    baseY = 0.0155, // flat asphalt coating height (`<= 0.015m` above road plane, `< 0.032m`!)
    rx = 1.4, rz = 0.9,
    dirYaw = 0.0,
    halfFan = true, // true: spills outward along `+Z` of `dirYaw`; false: full 360° corner fan
    seed = 1,
    splinters = 14,
    clampBox = null
  } = opts;
  const gritInner = [0.395, 0.412, 0.426]; // #8c9195 pale crushed concrete grit at curb/talus toe
  const dustMid   = [0.19, 0.185, 0.175];
  const dustOuter = [0.096, 0.090, 0.084];
  const brickChip = [0.435, 0.278, 0.186]; // flat terracotta brick flake

  const cy = Math.cos(dirYaw), sy = Math.sin(dirYaw);
  const rnd = (i) => (hashBldg255(seed + i * 29, 71, 3191) & 1023) / 1023;
  const SEGS = halfFan ? 11 : 16;
  const angStart = halfFan ? -Math.PI * 0.48 : -Math.PI;
  const angSpan  = halfFan ?  Math.PI * 0.96 :  Math.PI * 2.0;

  const toPt = (lx, lz, yOff) => clampPointXZ([
    cx + lx * cy - lz * sy,
    Math.min(0.022, baseY + yOff),
    cz + lx * sy + lz * cy
  ], clampBox, 0.01);

  const root = toPt(0, 0, 0.004);
  const midRing = [];
  const outRing = [];
  for (let i = 0; i <= SEGS; i++) {
    const t = i / SEGS;
    const ang = angStart + angSpan * t;
    const endTaper = halfFan ? Math.pow(Math.sin(Math.PI * Math.min(0.97, Math.max(0.03, t))), 0.38) : 1.0;
    const jag = (0.65 + 0.13 * Math.sin(i * 2.7 + (seed % 13)) + 0.20 * rnd(i)) * endTaper;
    const lx = Math.sin(ang) * rx * jag;
    const lz = Math.cos(ang) * rz * jag;
    midRing.push(toPt(lx * 0.38, lz * 0.38, 0.0025));
    outRing.push(toPt(lx, lz, -0.0015));
  }

  const pushFlatTri = (a, ca, b, cb, c, cc) => {
    const ux = b[0] - a[0], uz = b[2] - a[2];
    const vx = c[0] - a[0], vz = c[2] - a[2];
    if (uz * vx - ux * vz >= 0) {
      mb.pushVertex(a[0], a[1], a[2], 0, 1, 0, ca, 0.16, 0.01);
      mb.pushVertex(b[0], b[1], b[2], 0, 1, 0, cb, 0.16, 0.01);
      mb.pushVertex(c[0], c[1], c[2], 0, 1, 0, cc, 0.16, 0.01);
    } else {
      mb.pushVertex(a[0], a[1], a[2], 0, 1, 0, ca, 0.16, 0.01);
      mb.pushVertex(c[0], c[1], c[2], 0, 1, 0, cc, 0.16, 0.01);
      mb.pushVertex(b[0], b[1], b[2], 0, 1, 0, cb, 0.16, 0.01);
    }
  };

  for (let i = 0; i < SEGS; i++) {
    const j = halfFan ? i + 1 : (i + 1) % SEGS;
    pushFlatTri(root, gritInner, midRing[i], dustMid, midRing[j], dustMid);
    pushFlatTri(midRing[i], dustMid, outRing[i], dustOuter, outRing[j], dustOuter);
    pushFlatTri(midRing[i], dustMid, outRing[j], dustOuter, midRing[j], dustMid);
  }

  // Flat angular concrete & brick splinters (`top wy <= 0.026m < 0.032m` -> `0` walkable obstacle, vivid street debris!)
  for (let s = 0; s < splinters; s++) {
    const t = (s + 0.35) / Math.max(1, splinters);
    const ang = angStart + angSpan * (0.08 + 0.84 * rnd(40 + s));
    const radK = 0.25 + 0.68 * rnd(70 + s);
    const lx = Math.sin(ang) * rx * radK * 0.86;
    const lz = Math.cos(ang) * rz * radK * 0.86;
    const p = toPt(lx, lz, 0.004);
    const sw = 0.09 + (1.0 - radK * 0.45) * 0.16;
    const sd = 0.07 + rnd(95 + s) * 0.11;
    const sh = 0.004;
    const isBrk = (s % 5 === 2);
    const cSp = isBrk ? brickChip : (t < 0.5 ? gritInner : dustMid);
    const safe = clampBoxForRotBox(p[0], Math.min(0.020, p[1]), p[2], sw, sd, s * 1.1, clampBox, 0.02);
    if (!safe) continue;
    mb.addBox(safe[0], safe[1], safe[2], sw, sh, sd, cSp, {
      rotY: s * 1.13 + (seed % 7) * 0.3,
      taperTopX: 0.72,
      noBottom: true,
      topCol: cSp,
      spec: 0.16,
      heat: 0.01
    });
  }
}

// ── Step 5.1f-r4 Sculptural Fracture & Dual-Contour Rubble Architecture ──
//   - 75..80% light/mid-ash precast concrete (#6e7378..#91969b), dusty plaster (#756e65) & deep gunpowder soot (#0e1012..#1c1e21)
//   - 20..25% fine-grained (0.18..0.34m step pitch) recessed warm brick courses & charred joists (heat=0.0, spec=0.03; ZERO flat orange boards!)
//   - Non-parallel polygonal cracked hollow-core slabs with circular core voids, bent rebar & deep #0e1012 under-slab shadow pockets
//   - Torn polygonal sagging bitumen roof edges (ZERO white parapet across breaches, ZERO 90° rectangular roof cutouts)
//   - Dual-Contour Street Rubble: Contour 1 high 3D boulder & broken window-panel cones inside indented non-walkable building corners
//     + Contour 2 multi-faceted trompe-l'oeil sidewalk/asphalt debris scatter (wy <= 0.0273m < 0.028m -> walkableViolations = 0)

function clampPtToBox3D(x, z, clampBox) {
  if (!clampBox) return [x, z];
  return [
    Math.max(clampBox.minX, Math.min(clampBox.maxX, x)),
    Math.max(clampBox.minZ, Math.min(clampBox.maxZ, z))
  ];
}

export function clampMbRangeXZ(mb, startFloatIdx, clampBox, minYForClamp = 0.0275) {
  if (!mb || !clampBox || !Array.isArray(mb.data)) return;
  const d = mb.data;
  for (let i = startFloatIdx; i + 2 < d.length; i += 11) {
    if (d[i + 1] <= minYForClamp) continue;
    if (d[i] < clampBox.minX) d[i] = clampBox.minX;
    else if (d[i] > clampBox.maxX) d[i] = clampBox.maxX;
    if (d[i + 2] < clampBox.minZ) d[i + 2] = clampBox.minZ;
    else if (d[i + 2] > clampBox.maxZ) d[i + 2] = clampBox.maxZ;
  }
}

export function addFracturedHollowSlab3D(mb, opts = {}) {
  const {
    cx = 0, cy = 1.5, cz = 0,
    w = 1.05, d = 0.78, thick = 0.15,
    slopeX = 0.22, slopeZ = 0.30, yaw = 0.14,
    seed = 11, sootHinge = 0.52, withShadowPocket = true,
    clampBox = null
  } = opts;
  const startIdx = mb.data.length;
  const cYaw = Math.cos(yaw), sYaw = Math.sin(yaw);
  const ashTopBright = [0.288, 0.300, 0.314]; // #7a7f84 weathered ash precast PK slab deck (never bright white shield!)
  const ashTopMid    = [0.228, 0.238, 0.250]; // #6a6f74 dusty concrete slab top
  const ashEdge      = [0.318, 0.330, 0.344]; // crisp spalled concrete fracture lip
  const sootBack     = [0.026, 0.029, 0.034]; // #121418 gunpowder soot at hinge
  const shadowVoid   = [0.014, 0.016, 0.019]; // #0e1012 deep under-slab shadow void
  const rebarCol     = [0.132, 0.138, 0.146];
  const nse = (k) => 0.5 + 0.5 * Math.sin(seed * 2.17 + k * 5.73);

  // Narrow elongated cracked Soviet PK hollow-core plank trapezoid (avoids giant grey pentagon shields!)
  const polyUV = [
    [-0.48, -0.49],
    [ 0.47, -0.47],
    [ 0.50,  0.06],
    [ 0.41,  0.45],
    [ 0.04,  0.51],
    [-0.36,  0.44],
    [-0.49,  0.08]
  ];
  const toWorld = (u, v, yOff = 0) => {
    const jx = u * w * (0.90 + 0.13 * nse(u * 7 + v * 3));
    const jz = v * d * (0.88 + 0.15 * nse(v * 9 - u * 5));
    const rx = jx * cYaw - jz * sYaw;
    const rz = jx * sYaw + jz * cYaw;
    const py = cy + jx * slopeX - jz * slopeZ + yOff;
    const [wx, wz] = clampPtToBox3D(cx + rx, cz + rz, clampBox);
    return [wx, py, wz];
  };

  const nLen = Math.hypot(slopeX, 1.0, slopeZ) || 1;
  const topNorm = [(-slopeX * cYaw - slopeZ * sYaw) / nLen, 1.0 / nLen, (-slopeX * sYaw + slopeZ * cYaw) / nLen];
  const centerTop = toWorld(0.0, -0.02, 0.0);
  const centerCol = mixCol(ashTopMid, sootBack, sootHinge * 0.44);
  const ringTop = polyUV.map(([u, v]) => toWorld(u, v, 0.0));
  const ringBot = polyUV.map(([u, v]) => toWorld(u, v, -thick));

  for (let i = 0; i < ringTop.length; i++) {
    const j = (i + 1) % ringTop.length;
    const vA = polyUV[i][1], vB = polyUV[j][1];
    const hingeA = Math.max(0, Math.min(1, (-vA + 0.22) * sootHinge));
    const hingeB = Math.max(0, Math.min(1, (-vB + 0.22) * sootHinge));
    const baseC = (i % 2 === 0) ? ashTopBright : ashTopMid;
    const cA = mixCol(baseC, sootBack, hingeA);
    const cB = mixCol(baseC, sootBack, hingeB);
    mb.pushVertex(centerTop[0], centerTop[1], centerTop[2], topNorm[0], topNorm[1], topNorm[2], centerCol, 0.05, 0.0);
    mb.pushVertex(ringTop[i][0], ringTop[i][1], ringTop[i][2], topNorm[0], topNorm[1], topNorm[2], cA, 0.05, 0.0);
    mb.pushVertex(ringTop[j][0], ringTop[j][1], ringTop[j][2], topNorm[0], topNorm[1], topNorm[2], cB, 0.05, 0.0);

    if (vA < -0.40 && vB < -0.40) continue;
    mb.addGradQuad(ringBot[i], ringBot[j], ringTop[j], ringTop[i], shadowVoid, (i >= 2 && i <= 5) ? ashEdge : ashTopMid, 0.05, 0.0);
  }

  // Twin longitudinal precast hollow-core slab rust seams (`русты плиты ПК`)
  for (const uSeam of [-0.17, 0.16]) {
    const ribA = toWorld(uSeam, -0.40, 0.007);
    const ribB = toWorld(uSeam + 0.02, 0.40, 0.007);
    const ribLen = Math.hypot(ribB[0] - ribA[0], ribB[2] - ribA[2]);
    if (ribLen > 0.22) {
      mb.addBox((ribA[0] + ribB[0]) * 0.5, (ribA[1] + ribB[1]) * 0.5, (ribA[2] + ribB[2]) * 0.5,
        0.028, 0.010, ribLen * 0.90, sootBack, { rotY: -yaw, rotX: slopeZ * 0.8, noBottom: true, spec: 0.03, heat: 0.0 });
    }
  }

  // Stepped spalled concrete teeth + circular/octagonal hollow-core voids (`пустоты плиты`) + bent rebar on front nose
  const noseCount = Math.max(2, Math.min(4, Math.round(w / 0.36)));
  for (let k = 0; k < noseCount; k++) {
    const uN = -0.30 + (k / Math.max(1, noseCount - 1)) * 0.60;
    const pVoid = toWorld(uN, 0.45, -thick * 0.54);
    mb.addBox(pVoid[0], pVoid[1], pVoid[2], 0.072, 0.058, 0.068, shadowVoid, {
      rotY: -yaw + 0.12 * (k - 1), noBottom: true, spec: 0.02, heat: 0.0
    });
    if (k % 2 === 0) {
      const pTooth = toWorld(uN + 0.07, 0.49, -thick * 0.28);
      mb.addBox(pTooth[0], pTooth[1], pTooth[2], 0.13 + 0.05 * nse(k), thick * 0.68, 0.11, ashEdge, {
        topCol: ashTopBright, sideCol: ashEdge, botCol: shadowVoid,
        rotY: -yaw + 0.24 * (k - 0.5), taperTopX: 0.70, noBottom: true, spec: 0.06, heat: 0.0
      });
      addBentRebarRod3D(mb, pVoid[0], pVoid[1] + 0.01, pVoid[2],
        sYaw * 0.7 + (k ? 0.35 : -0.28), -0.38 - 0.12 * k, cYaw * 0.85,
        0.18 + 0.04 * nse(k + 3), -0.08, 0.10, rebarCol, 1e6);
    }
  }

  if (withShadowPocket) {
    const pUnder = toWorld(0.02, 0.12, -thick - 0.16);
    const pocketH = Math.min(0.36, Math.max(0.16, pUnder[1] - 0.06));
    if (pUnder[1] > 0.22) {
      mb.addBox(pUnder[0], pUnder[1], pUnder[2], w * 0.62, pocketH, d * 0.52, shadowVoid, {
        rotY: -yaw, taperTopX: 0.86, noBottom: true, spec: 0.01, heat: 0.0
      });
    }
  }
  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

export function addSteppedBrickRoomDepth3D(mb, opts = {}) {
  const {
    cx = 0, baseY = 0.5, cz = 0,
    spanW = 1.25, wallH = 1.45,
    alongZ = false, hasDoorway = true,
    stepDir = 1, seed = 17, clampBox = null
  } = opts;
  // Soft vertex-color gradient from black soot #161311 -> burnt umber #592c1b -> dusty frontline terracotta-ochre (#8e583b..#b67149)
  // Strictly fine-grained stepped courses (0.18..0.34m pitch), heat=0.0, spec=0.03, ZERO saturated neon orange or flat boards!
  const startIdx = mb.data.length;
  const sootBlack  = [0.024, 0.020, 0.018]; // #161311
  const burntUmber = [0.128, 0.060, 0.034]; // #592c1b
  const brickWarmA = [0.308, 0.138, 0.070]; // #945d3f dusty terracotta brick
  const brickWarmB = [0.388, 0.184, 0.095]; // #aa6d49 warm ochre-sienna brick
  const mortarDust = [0.256, 0.234, 0.206]; // #756e65 dusty grey-beige plaster
  const timberChar = [0.052, 0.039, 0.030]; // charred wooden beam
  const wallT = 0.15;
  const nse = (k) => 0.5 + 0.5 * Math.sin(seed * 3.11 + k * 6.37);

  const cols = Math.max(4, Math.min(8, Math.round(spanW / 0.23)));
  const colW = spanW / cols;
  const doorCol0 = hasDoorway ? Math.floor(cols * 0.34) : -9;
  const doorCol1 = hasDoorway ? Math.min(cols - 2, doorCol0 + 1) : -9;

  for (let c = 0; c < cols; c++) {
    const tSigned = stepDir >= 0 ? (c / Math.max(1, cols - 1)) : (1 - c / Math.max(1, cols - 1));
    // Stair-stepped broken brick profile (`0.18..0.34m` course steps!)
    const maxColH = wallH * Math.max(0.28, 0.96 - 0.54 * tSigned + 0.16 * (nse(c) - 0.5));
    const nCourses = Math.max(2, Math.round(maxColH / 0.24));
    const cH = maxColH / nCourses;
    const uOff = -spanW * 0.5 + (c + 0.5) * colW;
    const isDoorBay = (c === doorCol0 || c === doorCol1);

    for (let r = 0; r < nCourses; r++) {
      const y0 = baseY + r * cH;
      const y1 = y0 + cH * 0.94;
      if (isDoorBay && r < Math.min(3, nCourses - 1)) {
        if (r === 0) {
          const dH = Math.min(maxColH * 0.68, cH * 2.6);
          const [dx, dz] = clampPtToBox3D(
            cx + (alongZ ? 0 : uOff),
            cz + (alongZ ? uOff : 0),
            clampBox
          );
          mb.addBox(dx, baseY + dH * 0.5, dz, alongZ ? wallT * 0.65 : colW * 0.96, dH, alongZ ? colW * 0.96 : wallT * 0.65,
            sootBlack, { noBottom: true, spec: 0.02, heat: 0.0 });
        }
        continue;
      }
      const jitterU = (nse(c * 7 + r * 3) - 0.5) * 0.035;
      const bw = colW * (r === nCourses - 1 ? (0.68 + 0.26 * nse(c + r)) : 0.95);
      const [bx, bz] = clampPtToBox3D(
        cx + (alongZ ? 0 : uOff + jitterU),
        cz + (alongZ ? uOff + jitterU : 0),
        clampBox
      );
      const edgeScorch = (c === 0 || c === cols - 1) ? 0.42 : 0.10;
      const plasterPatch = ((c + r + seed) % 7 === 0);
      const coreBrick = ((c + r) & 1) ? brickWarmA : brickWarmB;
      const faceCol = plasterPatch
        ? mixCol(mortarDust, burntUmber, 0.22)
        : mixCol(coreBrick, burntUmber, edgeScorch + 0.18 * nse(r * 5 + c));
      // Keep stepped top brick facets warm terracotta-umber so the 42° Overview camera reads fine 0.22m brick steps (never dark flat blocks!)
      const topBrickC = (r === nCourses - 1) ? mixCol(coreBrick, burntUmber, 0.22) : mixCol(faceCol, burntUmber, 0.30);
      const botBrickC = (r === 0) ? mixCol(burntUmber, sootBlack, 0.45) : mixCol(faceCol, sootBlack, 0.28);
      mb.addBox(bx, (y0 + y1) * 0.5, bz,
        alongZ ? wallT : bw,
        y1 - y0,
        alongZ ? bw : wallT,
        faceCol,
        { topCol: topBrickC, sideCol: faceCol, sideBotCol: botBrickC, noBottom: true, spec: 0.03, heat: 0.0 }
      );
    }
  }

  // Fine crushed brick & mortar masonry rubble pocket (`0.18..0.32m` clasts, NOT smooth ramps!) at the foot of the partition
  for (let p = 0; p < 5; p++) {
    const pu = (p / 4 - 0.5) * spanW * 0.82;
    const pOut = (0.14 + 0.20 * nse(p * 3 + 2)) * (p % 2 ? 1 : 0.65);
    const [px, pz] = clampPtToBox3D(
      cx + (alongZ ? pOut : pu),
      cz + (alongZ ? pu : pOut),
      clampBox
    );
    const clastC = (p % 3 === 0) ? brickWarmB : (p % 2 ? brickWarmA : burntUmber);
    mb.addBox(px, baseY + 0.07 + 0.04 * (2 - Math.abs(p - 2)), pz,
      0.22 + 0.10 * nse(p), 0.13 + 0.07 * nse(p + 4), 0.19 + 0.09 * nse(p + 8),
      burntUmber,
      {
        topCol: clastC, sideCol: mixCol(clastC, sootBlack, 0.35),
        taperTopX: 0.56, taperTopZ: 0.60,
        rotY: p * 1.15 + seed * 0.2, rotX: 0.22, rotZ: (p % 2 ? -0.18 : 0.18),
        noBottom: true, spec: 0.03, heat: 0.0
      }
    );
  }

  // Charred broken wooden ceiling/door beams (`обгорелые деревянные балки`) protruding from the brick partition
  for (let b = 0; b < 2; b++) {
    const bu = (b === 0 ? -0.22 : 0.24) * spanW;
    const by = baseY + wallH * (b === 0 ? 0.66 : 0.42);
    const [jx, jz] = clampPtToBox3D(
      cx + (alongZ ? (b ? 0.16 : -0.14) : bu),
      cz + (alongZ ? bu : (b ? 0.18 : -0.14)),
      clampBox
    );
    mb.addBox(jx, by, jz,
      alongZ ? 0.48 : 0.075,
      0.082,
      alongZ ? 0.075 : 0.48,
      timberChar,
      { topCol: burntUmber, rotZ: (b ? -0.16 : 0.14), rotX: (b ? 0.12 : -0.11), noBottom: true, spec: 0.03, heat: 0.0 }
    );
  }
  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

export function addTornBitumenRoofEdge3D(mb, opts = {}) {
  const {
    pts = [], // array of [x, z] points tracing the jagged polygonal roof tear (clockwise/CCW along breach rim)
    roofY = 4.78,
    inwardDir = [0, 1], // direction pointing INTO the open breach crater (where flaps sag down 0.25..0.60m!)
    seed = 23,
    clampBox = null
  } = opts;
  if (!Array.isArray(pts) || pts.length < 2) return;
  const startIdx = mb.data.length;
  const tarDark   = [0.032, 0.036, 0.041]; // scorched bitumen ruberoid
  const tarSoot   = [0.018, 0.020, 0.023]; // #101214 gunpowder soot wash on roof
  const concTooth = [0.318, 0.332, 0.346]; // #82878c jagged RC roof-slab teeth
  const rebarCol  = [0.130, 0.136, 0.144];
  const dLen = Math.hypot(inwardDir[0], inwardDir[1]) || 1;
  const ix = inwardDir[0] / dLen, iz = inwardDir[1] / dLen;
  const nse = (k) => 0.5 + 0.5 * Math.sin(seed * 1.91 + k * 4.83);

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const sagA = 0.25 + 0.33 * nse(i * 3 + 1);     // 0.25..0.58m downward roof corner sag!
    const sagB = 0.26 + 0.34 * nse((i + 1) * 3 + 1);
    const reachA = 0.34 + 0.26 * nse(i * 5 + 2);
    const reachB = 0.34 + 0.26 * nse((i + 1) * 5 + 2);

    const [ax0, az0] = clampPtToBox3D(a[0], a[1], clampBox);
    const [bx0, bz0] = clampPtToBox3D(b[0], b[1], clampBox);
    const [ax1, az1] = clampPtToBox3D(a[0] + ix * reachA, a[1] + iz * reachA, clampBox);
    const [bx1, bz1] = clampPtToBox3D(b[0] + ix * reachB, b[1] + iz * reachB, clampBox);
    const [axBack, azBack] = clampPtToBox3D(a[0] - ix * 0.44, a[1] - iz * 0.44, clampBox);
    const [bxBack, bzBack] = clampPtToBox3D(b[0] - ix * 0.44, b[1] - iz * 0.44, clampBox);

    // Soot scorch skirt creeping back onto surviving bitumen roof
    mb.addGradQuad(
      [ax0, roofY + 0.006, az0], [bx0, roofY + 0.006, bz0],
      [bxBack, roofY + 0.005, bzBack], [axBack, roofY + 0.005, azBack],
      tarSoot, tarDark, 0.04, 0.0
    );

    // Sagging folded dark ruberoid & roof deck polygon (`0.25..0.60m` drop, ZERO 90° cuts, ZERO white parapet!)
    const p0 = [ax0, roofY + 0.004, az0];
    const p1 = [bx0, roofY + 0.004, bz0];
    const p2 = [bx1, roofY - sagB, bz1];
    const p3 = [ax1, roofY - sagA, az1];
    mb.addGradQuad(p3, p2, p1, p0, tarSoot, tarDark, 0.05, 0.0);
    // Thickness lip on sagging roof flap
    mb.addGradQuad(
      [ax1, roofY - sagA - 0.11, az1], [bx1, roofY - sagB - 0.11, bz1],
      p2, p3, tarSoot, concTooth, 0.05, 0.0
    );

    // Protruding jagged grey RC slab tooth & bent rebar rod
    const midX = (ax1 + bx1) * 0.5 + ix * 0.08;
    const midZ = (az1 + bz1) * 0.5 + iz * 0.08;
    const [tx, tz] = clampPtToBox3D(midX, midZ, clampBox);
    const ty = roofY - (sagA + sagB) * 0.5 - 0.04;
    mb.addBox(tx, ty, tz, 0.24 + 0.12 * nse(i), 0.11, 0.22 + 0.10 * nse(i + 2), concTooth, {
      topCol: concTooth, botCol: tarSoot, rotY: 0.42 * (i - 1), rotX: iz * 0.34, rotZ: -ix * 0.34,
      taperTopX: 0.68, noBottom: true, spec: 0.06, heat: 0.0
    });
    if (i % 2 === 0) {
      addBentRebarRod3D(mb, tx, ty - 0.02, tz, ix * 0.85 + 0.22, -0.42, iz * 0.85 - 0.18, 0.22, -0.10, 0.13, rebarCol, 1e6);
    }
  }
  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

export function addCoarse3DRubbleCone3D(fullMb, plinthMb, opts = {}) {
  const {
    cx = 0, baseY = 0.0, cz = 0,
    rx = 1.25, rz = 1.15, peakH = 1.85,
    dirX = 0.6, dirZ = 0.8, // direction away from standing interior stump toward street corner
    boulders = 24, panelChunks = 3,
    seed = 31, clampBox = null,
    cutSplitY = 0.445
  } = opts;
  const ashBright  = [0.385, 0.400, 0.416]; // #90959a bright light-ash concrete block top
  const ashMid     = [0.305, 0.318, 0.332]; // #7e8388 weathered concrete
  const ashSide    = [0.208, 0.218, 0.230]; // #61666b concrete side
  const creviceBlk = [0.024, 0.027, 0.032]; // #131518 deep boulder crevice shadow
  const brickChip  = [0.295, 0.136, 0.070]; // muted dusty terracotta brick clast
  const jambDark   = [0.045, 0.048, 0.054]; // broken window reveal notch
  const rebarCol   = [0.132, 0.138, 0.146];
  const nse = (k) => 0.5 + 0.5 * Math.sin(seed * 2.71 + k * 7.13);
  const dLen = Math.hypot(dirX, dirZ) || 1;
  const ux = dirX / dLen, uz = dirZ / dLen;
  const vx = -uz, vz = ux;

  const fullStartIdx = fullMb.data.length;
  const plinthStartIdx = plinthMb ? plinthMb.data.length : 0;
  const emitRoutedBox = (bx, by, bz, bw, bh, bd, col, boxOpts) => {
    const [sx, sz] = clampPtToBox3D(bx, bz, clampBox);
    const maxW = clampBox ? Math.max(0.10, Math.min(bw, (clampBox.maxX - clampBox.minX) * 0.86)) : bw;
    const maxD = clampBox ? Math.max(0.10, Math.min(bd, (clampBox.maxZ - clampBox.minZ) * 0.86)) : bd;
    let cxSafe = sx, czSafe = sz;
    if (clampBox) {
      const ext = Math.max(maxW, maxD) * 0.54;
      cxSafe = Math.max(clampBox.minX + ext, Math.min(clampBox.maxX - ext, sx));
      czSafe = Math.max(clampBox.minZ + ext, Math.min(clampBox.maxZ - ext, sz));
    }
    const topEst = by + bh * 0.62 + Math.max(maxW, maxD) * 0.18;
    fullMb.addBox(cxSafe, by, czSafe, maxW, bh, maxD, col, boxOpts);
    if (plinthMb && topEst <= cutSplitY) {
      plinthMb.addBox(cxSafe, by, czSafe, maxW, bh, maxD, col, boxOpts);
    }
  };

  // 1) Base conical talus bed (`noBottom: true`) anchored behind the indented 1F wall
  const bedH = Math.min(0.40, peakH * 0.28);
  emitRoutedBox(cx - ux * rx * 0.12, baseY + bedH * 0.5 + 0.02, cz - uz * rz * 0.12,
    rx * 1.42, bedH, rz * 1.38, ashSide, {
      topCol: ashMid, sideCol: creviceBlk, taperTopX: 0.48, taperTopZ: 0.50,
      rotY: 0.28, noBottom: true, spec: 0.05, heat: 0.0
    });
  if (peakH > 0.65) {
    const upperConeH = peakH * 0.62;
    emitRoutedBox(cx - ux * rx * 0.26, baseY + upperConeH * 0.5 + 0.06, cz - uz * rz * 0.26,
      rx * 0.98, upperConeH, rz * 0.94, ashSide, {
        topCol: ashMid, sideCol: creviceBlk, taperTopX: 0.36, taperTopZ: 0.38,
        shiftTopX: -ux * 0.18, shiftTopZ: -uz * 0.18, noBottom: true, spec: 0.05, heat: 0.0
      });
  }

  // 2) Recognizable shattered 1-464 window-panel L-corner fragments tumbling down the cone!
  for (let p = 0; p < panelChunks; p++) {
    const t = (p + 0.3) / Math.max(1, panelChunks);
    const along = (-0.28 + 0.62 * t) * Math.min(rx, rz);
    const across = ((p % 2 === 0 ? -1 : 1) * (0.18 + 0.24 * nse(p * 5))) * Math.max(rx, rz);
    const px = cx + ux * along + vx * across;
    const pz = cz + uz * along + vz * across;
    const py = baseY + Math.max(0.24, peakH * (0.72 - 0.48 * t));
    const yaw = Math.atan2(ux, uz) + (nse(p * 9) - 0.5) * 1.25;
    const tiltX = 0.28 + 0.24 * nse(p * 3 + 1);
    const tiltZ = (p % 2 ? -1 : 1) * (0.22 + 0.20 * nse(p * 7));
    // L-shaped broken precast window panel piece (spandrel + pier + dark window jamb groove)
    emitRoutedBox(px, py, pz, 0.72, 0.17, 0.52, ashMid, {
      topCol: ashBright, sideCol: ashSide, botCol: creviceBlk,
      rotY: yaw, rotX: tiltX, rotZ: tiltZ, taperTopX: 0.84, noBottom: true, spec: 0.06, heat: 0.0
    });
    emitRoutedBox(px + 0.14 * Math.cos(yaw), py + 0.11, pz - 0.14 * Math.sin(yaw), 0.26, 0.18, 0.36, ashBright, {
      topCol: ashBright, sideCol: jambDark,
      rotY: yaw + 0.08, rotX: tiltX, rotZ: tiltZ, noBottom: true, spec: 0.06, heat: 0.0
    });
  }

  // 3) Coarse angular concrete boulders & crushed brick pockets (`wy = 0.04 .. peakH`)
  for (let i = 0; i < boulders; i++) {
    const uFrac = i / Math.max(1, boulders - 1);
    const rad = Math.pow(uFrac, 0.62); // denser near apex, spreading smoothly to cell edge
    const ang = -1.35 + 2.70 * nse(i * 11 + 3);
    const localF = (-0.32 + 1.04 * rad * Math.cos(ang * 0.55)) * rx;
    const localS = (Math.sin(ang) * (0.25 + 0.68 * rad)) * rz;
    const bx = cx + ux * localF + vx * localS;
    const bz = cz + uz * localF + vz * localS;
    const hProfile = Math.max(0.0, 1.0 - Math.max(0, (localF + rx * 0.28) / (rx * 1.15)));
    const bw = 0.22 + 0.32 * (1.0 - 0.45 * uFrac) * (0.65 + 0.5 * nse(i * 3));
    const bd = 0.19 + 0.28 * (1.0 - 0.45 * uFrac) * (0.65 + 0.5 * nse(i * 5 + 2));
    const bh = 0.14 + 0.24 * (0.55 + 0.6 * nse(i * 7 + 4));
    const by = baseY + 0.03 + peakH * 0.74 * Math.pow(hProfile, 1.25) + bh * 0.32;
    const isBrick = (i % 7 === 4);
    const topC = isBrick ? brickChip : (i % 3 === 0 ? ashBright : ashMid);
    const sideC = isBrick ? [0.16, 0.06, 0.034] : (i % 2 === 0 ? ashSide : creviceBlk);
    emitRoutedBox(bx, by, bz, bw, bh, bd, sideC, {
      topCol: topC, sideCol: sideC, botCol: creviceBlk,
      taperTopX: 0.46 + 0.34 * nse(i), taperTopZ: 0.48 + 0.34 * nse(i + 9),
      shiftTopX: (nse(i + 4) - 0.5) * 0.08,
      rotY: i * 1.37 + seed * 0.2,
      rotX: (nse(i * 2) - 0.5) * 0.45,
      rotZ: (nse(i * 2 + 1) - 0.5) * 0.45,
      noBottom: true, spec: isBrick ? 0.03 : 0.06, heat: 0.0
    });
    if (i < 4) {
      const [rxSafe, rzSafe] = clampPtToBox3D(bx, bz, clampBox);
      if (!plinthMb || by + 0.22 > cutSplitY) {
        addBentRebarRod3D(fullMb, rxSafe, by + bh * 0.35, rzSafe,
          ux * 0.7 + (i % 2 ? 0.35 : -0.35), 0.28, uz * 0.7, 0.22, -0.09, 0.13, rebarCol, 1e6);
      }
    }
  }
  if (clampBox) {
    clampMbRangeXZ(fullMb, fullStartIdx, clampBox);
    if (plinthMb) clampMbRangeXZ(plinthMb, plinthStartIdx, clampBox);
  }
}

// Hand-drawn two-pass aerosol strokes in facade space. Each cell owns one word.
export function paintPanelStencil3D(f,h,graffitiRole,emitOrientedQuad) {
  const letters = [
    [[9,8,7,10,2,9,0,3,2,0,8,1]], [[9,10,1,9,0,0,9,1],[1,5,7,6]],
    [[0,0,1,9,7,10,9,8,7,5,1,4]], [[0,0,6,10,9,0],[2,3,8,4]],
    [[8,0,9,10,2,9,0,6,2,4,8,4],[6,4,0,0]],
    [[0,9,6,10,9,8,4,5,9,4,7,1,0,0]], [[2,0,0,3,2,9,7,10,9,7,8,2,2,0]],
    [[0,0,1,10],[8,0,9,10],[0,4,9,6]], [[0,0,5,10,9,0],[2,3,8,4]]
  ];
  const left = graffitiRole === 'upper_left';
  const coal = [0.047,0.042,0.039], chalk = [0.73,0.72,0.67];
  const stroke = (x,y,u,v,r,d,col) => {
    const len = Math.hypot(u-x,v-y);
    const a = r*(u-x)/len, b = r*(v-y)/len;
    emitOrientedQuad(f.pt(x-a-b,y-b+a,d),f.pt(u+a-b,v+b+a,d),
      f.pt(u+a+b,v+b-a,d),f.pt(x-a+b,y-b-a,d),0,0,1,col,0.1,0.78);
  };
  for (const outline of [true,false]) letters.forEach((paths,i) => {
    if ((i<5)!==left) return;
    const x = left ? -0.76+i*0.35 : -0.88+(i-5)*0.419;
    const y = h-.52+.009*(i%3);
    const X = (u,v) => x+u*(left?0.026:0.032)+v*0.005;
    if (outline) stroke(x+0.06,y+0.06,x+0.057,y-0.06-(i%4)*0.034,0.009,-0.014,coal);
    for (const path of paths) for (let k=2;k<path.length;k+=2) {
      const [a,b,c,d] = path.slice(k-2,k+2);
      stroke(X(a,b),y+b*0.042,X(c,d),y+d*0.042,outline?0.056:0.031,
        outline?-0.019:-0.026,outline?coal:chalk);
    }
  });
}

// Shared lattice along the torn edge. Every tread shares its lower lip
// with the next row, including at the recessed centre of the room.
export function addRuinBowl3D(mb, x0, x1, back, front, base, crown, seed, cold = false, reverse = false) {
  const cols = 12, rows = 10;
  const noise = (i,j) => Math.sin(seed + i*71.7 + j*13.3);
  const palette = cold
    ? [[.046,.05,.057],[.082,.09,.104],[.128,.137,.15],[.10,.11,.125]]
    : [[.083,.082,.09],[.34,.229,.168],[.544,.376,.271],[.62,.406,.277]];
  function point(i,j) {
    const u = i/cols, v = j/rows, n = noise(i,j);
    const rim = Math.pow(Math.abs(2*u-1), 3);
    // Broken masonry between two small ember pockets. Leave a scorched rim
    // between the outer panels and the first heated course.
    const cx = reverse ? .41 : .55;
    const core = Math.hypot((u-cx)*3.2,(v-.52)*3.7);
    const satellite = Math.hypot((u-cx+.22)*5.8,(v-.68)*6);
    const depth = Math.max(0,1-Math.min(core,satellite)+.145*n);
    const t = Math.min(3,depth*2.91 + (cold ? 0 : .23*(1+n)));
    const k = Math.min(2, Math.floor(t));
    const color = mixCol(palette[k],palette[k+1],t-k);
    // Restrict hot material to deep cracks between courses.
    const heat = cold || depth < .55 ? 0 : Math.min(.26,.14+.3*(depth-.55));
    const tread = .64*v + .36*Math.floor(v*4+.3)/4;
    const y = crown - (crown-base)*tread*(1-.35*rim) + .165*n*Math.sin(v*Math.PI);
    return [x0+(x1-x0)*u, y, back+(front-back)*v, -.26+.15*n, .83, .49, color, cold ? .02 : 0, heat];
  }
  let prev = Array.from({length:cols+1},(_,i)=>point(i,0));
  for(let j=1;j<=rows;j++) {
    const row = prev.map((_,i)=>point(i,j));
    for(let i=0;i<cols;i++) {
      for(const p of [prev[i],row[i],prev[i+1],prev[i+1],row[i],row[i+1]]) mb.pushVertex(...p);
    }
    prev = row;
  }

  // Fractured floor edges cross the slope at different levels. Smaller
  // skewed pieces sit on the same lattice, including over the burnt rooms.
  const width=x1-x0;
  for(let i=0;i<39;i++) {
    const col=1+(i*7%11),row=1+(i*3+Math.floor(i/7))%9;
    const [x,y,z]=point(col,row);
    const large=i%7===0;
    const w=width*(large ? .28 : .048+.032*(1+noise(i,4)));
    const h=large ? .112 : .055+.025*noise(i,6);
    const v=i%4===0 ? .084 : .255+.073*noise(i,5);
    mb.addBox(x,y+(cold ? .065 : .062),z,w,h,large ? .42 : w*.79,[v*.96,v,v*1.05],{
      topCol:[v*1.26,v*1.3,v*1.36],spec:.02,heat:-14,noBottom:true,
      rotZ:.32*noise(i,7),rotX:.35+.34*noise(i,1),rotY:.63*noise(i,2)
    });
  }
}

// Cap fresh fracture highlights without affecting windows or the plan material.
export function weatherRuin3D(mb, start, cold=false) {
  const a = mb.data;
  for(let i=start;i<a.length;i+=11) {
    if(a[i+10]<0 || (a[i+9]===0 && !cold)) continue;
    if (a[i+10]>0) a[i+10]=0;
    const g=a[i+7];
    if(cold || g>.21) {
      const ash=Math.min(.248,g*.88);
      // The exposed concrete catches skylight, recessed faces remain sooty.
      a[i+6]=ash*.96;
      a[i+7]=ash;
      a[i+8]=ash*1.05;
      a[i+9]=.02;
      a[i+10]=g>.21 ? -17 : 0;
    }
  }
}

// A single connected apron, feathered into the street. Clasts sit inside
// the dust layer with a narrow dark contact face. Peak height is 24 mm.
export function addStreetDustBed3D(mb, opts) {
  const {cx,cz,rx,rz,dirX,dirZ,angSpan,seed,clampBox}=opts;
  const noise=i=>.5+.5*Math.sin(seed*2.39+i*6.91);
  const point=(u,r,y,shade,dx=0,dz=0)=>{
    const a=Math.atan2(dirX,dirZ)+(u-.5)*angSpan;
    const [x,z]=clampPtToBox3D(cx+rx*r*Math.sin(a)+dx,cz+rz*r*Math.cos(a)+dz,clampBox);
    return [x,y,z,0,1,0,[shade*.95,shade,shade*1.06],.02,-14];
  };
  const tri=(a,b,c)=>{
    const flip=(b[2]-a[2])*(c[0]-a[0]) < (b[0]-a[0])*(c[2]-a[2]);
    for(const p of flip?[a,c,b]:[a,b,c]) mb.pushVertex(...p);
  };
  const root=point(.5,0,.023,.195);
  let m,e;
  for(let i=0;i<=16;i++){
    const mid=point(i/16,.34+.25*noise(i),.0229,.162+.048*noise(i+4));
    const edge=point(i/16,.77+.23*noise(i+9),.0226,.156);
    if(i) { tri(root,m,mid); tri(m,e,edge); tri(m,edge,mid); }
    m=mid; e=edge;
  }
  for(let i=0;i<39;i++){
    const u=(i*.618034)%1, r=.16+.68*noise(i*7);
    const w=.105+.12*noise(i+3), d=w*(.55+.46*noise(i+14));
    const p=(x,z,h,c)=>point(u,r,h,c,x*w,z*d);
    const a=p(-1,.3,.0235,.226), b=p(.32,.86,.0236,.224), c=p(.87,-.24,.0238,.247);
    const d0=p(-.4,-.94,.0238,.224), chip=p(.18,-.18,.024,.259);
    tri(a,b,chip); tri(chip,b,c); tri(chip,c,d0); tri(chip,d0,a);
    const lip=p(.28,1.29,.0231,.072), edge=p(-1.17,.58,.0231,.075);
    tri(a,b,lip); tri(lip,a,edge);
  }
}

// A torn floor is built in the same coordinates as its parent shell. All
// faces share its static buffer, including the inside of the exposed rooms.
export function addPanelBreach3D(mb, x0, x1, front, base, crown, seed, options = {}) {
  const { reverse = false, roof = false, debris = true, layers = 3, ground = 0, clampBox = null } = options;
  const startIdx = mb.data.length;
  const width = Math.max(0.6, x1 - x0);
  const x = (u) => (reverse ? x1 - width * u : x0 + width * u);
  const dirSgn = reverse ? -1 : 1;

  // Calibrated 75..80% broken ash-concrete + gunpowder soot vs 20..25% recessed fine stepped brick/charred depth
  const voidBlack   = [0.016, 0.018, 0.021]; // #0e1012 deep cavity void
  const sootDeep    = [0.028, 0.031, 0.036]; // #131519 heavy gunpowder soot tongues
  const sootChar    = [0.056, 0.059, 0.066]; // #1c1e22 scorched interior concrete
  const plasterDust = [0.246, 0.228, 0.204]; // #756e65 dusty grey-beige apartment plaster
  const concMid     = [0.272, 0.284, 0.298]; // #74797e precast panel concrete
  const concBright  = [0.346, 0.360, 0.376]; // #888d92 dry spalled fracture concrete
  const rebarCol    = [0.132, 0.138, 0.146];

  const noise = (n) => 0.5 + 0.5 * Math.sin(seed * 1.73 + n * 7.85 + width * 12.47);
  const box = (u, y, z, w, h, d, col, opts = {}) => {
    const [bx, bz] = clampPtToBox3D(x(u), front + z, clampBox);
    mb.addBox(bx, y, bz, w, h, d, col, { spec: 0.04, heat: 0.0, noBottom: true, ...opts });
  };

  const rise = Math.max(0.75, crown - base);
  const backZ = roof ? -1.48 : -1.58;
  addRuinBowl3D(mb,x0,x1,front-2.28,front+.24,base,crown,seed,options.cold,reverse);
  const bays = Math.max(2, Math.round(width / 1.28));

  // 1) Orthogonal gutted 1-464 apartment room cells (back walls in soot/dusty plaster, transverse concrete partitions with open dark doorways, floor shelves)
  for (let i = 0; i < bays; i++) {
    const u = (i + 0.5) / bays;
    const bayW = width / bays;
    const h = rise * (roof ? (0.58 + 0.24 * Math.abs(2 * u - 1)) : (0.98 - 0.28 * u));
    // Deep soot-darkened rear structural backing + dusty grey-beige room plaster panel with soot scorch gradient
    box(u, base + h * 0.5, backZ, bayW + 0.02, h, 0.18, sootDeep);
    const roomCol = (i % 3 === 1) ? plasterDust : mixCol(concMid, sootChar, 0.48);
    box(u, base + h * 0.44, backZ + 0.11, bayW * 0.86, h * 0.78, 0.08, roomCol, {
      topCol: sootDeep, sideBotCol: sootDeep
    });
    // Vertical gunpowder soot tongue licking up the upper room back & ceiling corner
    box(u + (noise(i) - 0.5) * 0.08, base + h * 0.78, backZ + 0.15, bayW * 0.52, h * 0.38, 0.04, voidBlack);

    // Fine-grained stepped brick masonry interior partition (20..25% warm depth, 0.18..0.32m steps clearly visible inside exposed rooms!)
    const brickZ = front + backZ + 0.56 + (i % 2) * 0.28;
    addSteppedBrickRoomDepth3D(mb, {
      cx: x(u + (i % 2 ? 0.05 : -0.04)),
      baseY: base + 0.08 + (roof ? rise * 0.12 : (i % 2) * 0.42),
      cz: brickZ,
      spanW: Math.min(1.26, bayW * 0.86),
      wallH: Math.min(1.75, h * 0.78),
      alongZ: false,
      hasDoorway: (i % 2 === 0),
      stepDir: (i % 2 === 0) ? dirSgn : -dirSgn,
      seed: seed + i * 13,
      clampBox
    });

    // Transverse precast concrete party wall (`межквартирная ЖБ перегородка 0.16m`) with dark blown doorway & jagged spalled front edge
    const pierU = (i + 0.08) / bays;
    const pierH = h * (0.54 + 0.38 * noise(i + 2));
    box(pierU, base + pierH * 0.5, -0.82, 0.16, pierH, 1.18, mixCol(concMid, sootChar, 0.36), {
      topCol: concBright, rotZ: 0.035 * (i % 2 ? 1 : -1)
    });
    // Spalled bright ash fracture edge on party wall + dark doorway cutout
    box(pierU, base + pierH * 0.46, -0.21, 0.17, pierH * 0.88, 0.09, concBright, {
      sideBotCol: sootChar, rotZ: 0.035 * (i % 2 ? 1 : -1)
    });
    if (pierH > 0.95) {
      box(pierU, base + 0.46, -0.76, 0.19, 0.74, 0.34, voidBlack);
    }

    // Surviving horizontal apartment floor ledges (`перекрытия этажей`) with ragged front concrete noses
    const floorStep = 0.84;
    for (let fY = floorStep; fY < pierH - 0.18; fY += floorStep) {
      const shelfD = 0.78 + 0.44 * noise(i * 5 + fY);
      box(u, base + fY, backZ + 0.12 + shelfD * 0.5, bayW * 0.94, 0.14, shelfD, concMid, {
        topCol: mixCol(plasterDust, sootChar, 0.40), sideCol: concBright, botCol: voidBlack
      });
    }
  }

  // 2) Transverse stepped brick cross-partition visible in 3/4 perspective (recessed inside shell, ZERO protruding flat orange ramps!)
  if (width >= 1.55) {
    addSteppedBrickRoomDepth3D(mb, {
      cx: x(0.36 + 0.14 * noise(9)),
      baseY: base + rise * 0.16,
      cz: front - 0.78,
      spanW: 0.96,
      wallH: Math.min(1.55, rise * 0.62),
      alongZ: true,
      hasDoorway: true,
      stepDir: 1,
      seed: seed + 41,
      clampBox
    });
  }

  // 3) Narrow elongated cracked Soviet PK hollow-core planks (`0.72..1.18m` wide, NEVER giant grey pentagon shields!)
  const slabCount = Math.max(2, Math.min(3, layers));
  const slabProfiles = [
    { u: 0.24, yFrac: 0.76, zOff: -0.52, wFrac: 0.32, d: 0.76, sx:  0.31 * dirSgn, sz: 0.25, yaw:  0.22 * dirSgn },
    { u: 0.74, yFrac: 0.46, zOff: -0.34, wFrac: 0.30, d: 0.72, sx: -0.35 * dirSgn, sz: 0.32, yaw: -0.29 * dirSgn },
    { u: 0.48, yFrac: 0.20, zOff: -0.18, wFrac: 0.28, d: 0.68, sx:  0.21 * dirSgn, sz: 0.36, yaw:  0.35 * dirSgn }
  ];
  for (let s = 0; s < slabCount; s++) {
    const pr = slabProfiles[s];
    const uJit = Math.max(0.16, Math.min(0.86, pr.u + (noise(s * 3 + 1) - 0.5) * 0.12));
    const sy = base + rise * (roof ? (0.30 + 0.22 * s) : pr.yFrac);
    const sw = Math.max(0.64, Math.min(1.22, width * pr.wFrac));
    addFracturedHollowSlab3D(mb, {
      cx: x(uJit),
      cy: sy,
      cz: front + pr.zOff + (roof ? -0.24 : 0.0),
      w: sw,
      d: pr.d,
      thick: 0.14 + 0.02 * (s % 2),
      slopeX: pr.sx * (0.82 + 0.36 * noise(s + 6)),
      slopeZ: pr.sz * (0.85 + 0.30 * noise(s + 8)),
      yaw: pr.yaw + (noise(s + 11) - 0.5) * 0.18,
      seed: seed + s * 29,
      sootHinge: 0.56,
      withShadowPocket: true,
      clampBox
    });
  }

  // 4) Skewed broken precast facade window-panel fragments (`косо треснувшие по окнам куски фасадных панелей`)
  const sillY = base + rise * 0.20;
  box(0.26, sillY + 0.12, -0.04, Math.min(0.86, width * 0.32), 0.22, 0.20, concMid, {
    topCol: concBright, rotZ: 0.16 * dirSgn, rotY: 0.08 * dirSgn
  });
  box(0.26 - Math.min(0.18, 0.34 / width), sillY + 0.44, -0.05, 0.22, 0.58, 0.20, concBright, {
    sideCol: concMid, rotZ: -0.14 * dirSgn
  });
  box(0.76, sillY + rise * 0.26, -0.08, Math.min(0.74, width * 0.28), 0.20, 0.19, mixCol(concMid, sootChar, 0.38), {
    topCol: concBright, rotZ: -0.24 * dirSgn, rotX: 0.14
  });
  addBentRebarRod3D(mb, x(0.28), sillY + 0.52, front - 0.02, 0.42 * dirSgn, -0.28, 0.65, 0.21, -0.09, 0.12, rebarCol, 1e6);

  // 5) Coarse 3D concrete boulder & slab debris at the foot of the breach (`noBottom: true`)
  if (debris) {
    addCoarse3DRubbleCone3D(mb, null, {
      cx: x(0.50),
      baseY: ground,
      cz: front + 0.12,
      rx: Math.min(1.65, width * 0.46),
      rz: 0.72,
      peakH: Math.min(1.35, 0.68 + rise * 0.22),
      dirX: 0.18 * dirSgn,
      dirZ: 0.96,
      boulders: layers === 2 ? 14 : 20,
      panelChunks: 2,
      seed: seed + 71,
      clampBox
    });
  }
  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

// ── Step 1b: Procedural Organic Fracture & Scalloped Rubble Primitives ──
// Zero >0.35 m rectangular boxes inside breaches or rubble mounds:
//   1) addJaggedWallCrown3D      — jagged toothed wall/parapet/tar-roof fracture crown with oblique bevels & #111316 soot AO
//   2) addIrregularSlabShard3D   — 5..8-gon wedge concrete/panel shards with 0.08..0.24 m jagged edges, bevelled break faces, shadow niches & #222529 rebar
//   3) addScallopedRubbleMound3D — subdivided multi-lobed scalloped rubble mound/landslide (non-rectangular in Overview & СРЕЗ <= 0.445 m)
const soot = [.018, .020, .025]; // #111316 deep gunpowder soot AO
const char = [.062, .068, .078];
const ash = [.326, .338, .354];
const spallAsh = [.384, .398, .416];
const rebarDark = [.075, .082, .092]; // #222529 bent steel reinforcement
const brickTerraA = [.308, .176, .118]; // #6d4534..#7d4e39 matte dusty broken brick (spec=0, heat=0)
const brickTerraB = [.418, .244, .162]; // #915b41..#a16649 lighter dusty terracotta hollow (spec=0, heat=0)
const wear = (i) => (hashBldg255(i, 17, 6011) & 1023) / 1023;

function ruinTriWound(mb, a, b, c, ca, cb, cc, spec = 0.015, heat = 0.0, wantDir = null) {
  let p1 = b, p2 = c, c1 = cb, c2 = cc;
  let ux = p1[0] - a[0], uy = p1[1] - a[1], uz = p1[2] - a[2];
  let vx = p2[0] - a[0], vy = p2[1] - a[1], vz = p2[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (wantDir && (nx * wantDir[0] + ny * wantDir[1] + nz * wantDir[2]) < 0) {
    p1 = c; p2 = b; c1 = cc; c2 = cb;
    nx = -nx; ny = -ny; nz = -nz;
  }
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-7) return;
  const inv = 1 / len;
  nx *= inv; ny *= inv; nz *= inv;
  mb.pushVertex(a[0], a[1], a[2], nx, ny, nz, ca, spec, heat);
  mb.pushVertex(p1[0], p1[1], p1[2], nx, ny, nz, c1, spec, heat);
  mb.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, c2, spec, heat);
}

function ruinQuadWound(mb, a, b, c, d, ca, cb, cc, cd, spec = 0.015, heat = 0.0, wantDir = null) {
  ruinTriWound(mb, a, b, c, ca, cb, cc, spec, heat, wantDir);
  ruinTriWound(mb, a, c, d, ca, cc, cd, spec, heat, wantDir);
}

export function addJaggedWallCrown3D(mb, opts = {}) {
  const {
    mode = 'wall',
    x0 = 0, z0 = 0, x1 = 1, z1 = 0,
    pts = null,
    baseY = 0.02,
    crownY = 2.4,
    roofY = 4.93,
    thick = 0.20,
    stepPitch = 0.36,
    toothAmp = 0.52,
    dropMin = 0.24,
    dropMax = 0.76,
    inwardDir = null,
    outerCol = ash,
    innerCol = char,
    breakCol = spallAsh,
    sootRim = 0.42,
    brickWeight = 0.0,
    openings = null,
    rebarEvery = 2,
    seed = 101,
    clampBox = null
  } = opts;
  const startIdx = mb.data.length;

  if (mode === 'roof_tear' && Array.isArray(pts) && pts.length >= 2) {
    const tarTop = [0.040, 0.045, 0.052];
    const tarFlap = [0.026, 0.029, 0.035];
    const dLen = inwardDir ? (Math.hypot(inwardDir[0], inwardDir[1]) || 1) : 1;
    const ix = inwardDir ? inwardDir[0] / dLen : 0.707;
    const iz = inwardDir ? inwardDir[1] / dLen : 0.707;

    // Subdivide polyline into 0.26..0.52 m uneven jagged teeth
    const stations = [];
    let accIdx = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const pa = pts[s], pb = pts[s + 1];
      const segLen = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
      if (segLen < 0.04) continue;
      let t = 0;
      while (t < 0.999) {
        const n0 = wear(seed + accIdx * 13 + 3);
        const stepM = Math.max(0.25, Math.min(0.54, stepPitch * (0.72 + 0.58 * n0)));
        const nextT = Math.min(1.0, t + stepM / segLen);
        if (stations.length === 0) stations.push([pa[0], pa[1], accIdx++]);
        const midX = pa[0] + (pb[0] - pa[0]) * nextT;
        const midZ = pa[1] + (pb[1] - pa[1]) * nextT;
        const endPin = (s === 0 && nextT <= 0.01) || (s === pts.length - 2 && nextT >= 0.999);
        const bite = endPin ? 0 : ((wear(seed + accIdx * 19 + 7) - 0.45) * 0.28);
        stations.push([midX + ix * bite, midZ + iz * bite, accIdx++]);
        t = nextT;
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      const a = stations[i], b = stations[i + 1];
      const na = wear(seed + a[2] * 23 + 11), nb = wear(seed + b[2] * 23 + 11);
      const dropA = dropMin + (dropMax - dropMin) * (0.25 + 0.75 * ((a[2] & 1) ? na : na * 0.42));
      const dropB = dropMin + (dropMax - dropMin) * (0.25 + 0.75 * ((b[2] & 1) ? nb : nb * 0.42));
      const reachA = 0.22 + 0.34 * wear(seed + a[2] * 29 + 5);
      const reachB = 0.22 + 0.34 * wear(seed + b[2] * 29 + 5);
      const backA = 0.34 + 0.24 * na;
      const backB = 0.34 + 0.24 * nb;

      const rA = [a[0], roofY + 0.004, a[1]];
      const rB = [b[0], roofY + 0.004, b[1]];
      const bA = [a[0] - ix * backA, roofY + 0.003, a[1] - iz * backA];
      const bB = [b[0] - ix * backB, roofY + 0.003, b[1] - iz * backB];
      const fA = [a[0] + ix * reachA, roofY - dropA, a[1] + iz * reachA];
      const fB = [b[0] + ix * reachB, roofY - dropB, b[1] + iz * reachB];
      const uA = [fA[0] - ix * 0.07, fA[1] - (0.10 + 0.07 * na), fA[2] - iz * 0.07];
      const uB = [fB[0] - ix * 0.07, fB[1] - (0.10 + 0.07 * nb), fB[2] - iz * 0.07];

      // Charred #111316 soot scorch collar creeping onto surviving tar roof
      ruinQuadWound(mb, rA, rB, bB, bA, soot, soot, tarTop, tarTop, 0.02, 0.0, [0, 1, 0]);
      // Folded sagging burnt bitumen & broken RC slab tongue
      ruinQuadWound(mb, fA, fB, rB, rA, soot, tarFlap, soot, soot, 0.02, 0.0, [ix * 0.4, 0.85, iz * 0.4]);
      // Oblique spalled concrete break thickness & dark soot underside
      const cA = (a[2] % 3 === 0) ? soot : shadeCol(breakCol, 0.72 + 0.28 * na);
      const cB = (b[2] % 3 === 0) ? soot : shadeCol(breakCol, 0.72 + 0.28 * nb);
      ruinQuadWound(mb, uA, uB, fB, fA, soot, soot, cB, cA, 0.02, 0.0, [ix, 0.15, iz]);
      ruinQuadWound(mb, [a[0], roofY - 0.13, a[1]], [b[0], roofY - 0.13, b[1]], uB, uA, soot, soot, soot, soot, 0.01, 0.0, [0, -1, 0]);

      if (rebarEvery > 0 && (i % rebarEvery === 0)) {
        const mx = (fA[0] + uB[0]) * 0.5, my = (fA[1] + uB[1]) * 0.5, mz = (fA[2] + uB[2]) * 0.5;
        addBentRebarRod3D(mb, mx, my, mz, ix * 0.82 + (na - 0.5) * 0.35, -0.34 - 0.25 * nb, iz * 0.82 + (nb - 0.5) * 0.35, 0.21, -0.11, 0.13, rebarDark, 1e6);
      }
    }
    if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
    return;
  }

  // Mode 'wall': Triangulated broken structural/interior wall or parapet with jagged 0.25..0.55 m crown teeth & oblique concrete spalls
  const dx = x1 - x0, dz = z1 - z0;
  const spanLen = Math.hypot(dx, dz);
  if (spanLen < 0.08) return;
  const tx = dx / spanLen, tz = dz / spanLen;
  // Outward normal (+Z when running +X, or custom inwardDir negated)
  let nx = -tz, nz = tx;
  if (inwardDir && (nx * inwardDir[0] + nz * inwardDir[1]) > 0) {
    nx = -nx; nz = -nz;
  }
  const halfT = thick * 0.5;
  const evalBase = typeof baseY === 'function' ? baseY : () => baseY;
  const evalCrown = typeof crownY === 'function' ? crownY : () => crownY;

  const uList = [0];
  let curU = 0, stepIdx = 0;
  while (curU < 0.999) {
    const stepM = Math.max(0.25, Math.min(0.55, stepPitch * (0.70 + 0.60 * wear(seed + stepIdx * 17 + 5))));
    curU = Math.min(1.0, curU + stepM / spanLen);
    if (1.0 - curU < 0.14 / spanLen) curU = 1.0;
    uList.push(curU);
    stepIdx++;
  }

  const prof = uList.map((u, i) => {
    const n1 = wear(seed + i * 29 + 3);
    const n2 = wear(seed + i * 43 + 9);
    const n3 = wear(seed + i * 61 + 19);
    const endDamp = (i === 0 || i === uList.length - 1) ? 0.32 : 1.0;
    // Multi-scale stepped precast concrete fracture ledges + irregular spall notches (ZERO regular shark-tooth saw zigzags!)
    const shelfGrp = Math.floor((i + (seed % 3)) * 0.46);
    const shelfVal = (Math.floor(wear(seed + shelfGrp * 37 + 13) * 3.6) / 2.6 - 0.5) * 0.74;
    const spallNotch = (i % 5 === ((seed >> 2) % 5)) ? (-0.36 * (0.45 + 0.55 * n2)) : ((n1 - 0.48) * 0.32);
    const rawTooth = (shelfVal + spallNotch) * toothAmp * endDamp;
    const bY = evalBase(u);
    const cY = Math.max(bY + 0.10, evalCrown(u) + rawTooth);
    const bevelDiff = (n2 - 0.46) * Math.min(0.20, thick * 0.88);
    const yOut = Math.max(bY + 0.08, cY + bevelDiff * 0.5);
    const yIn = Math.max(bY + 0.08, cY - bevelDiff * 0.5);
    const skewU = (i === 0 || i === uList.length - 1) ? 0 : ((n3 - 0.5) * Math.min(0.09, stepPitch * 0.24)) / spanLen;
    const uu = Math.max(0, Math.min(1, u + skewU));
    const px = x0 + dx * uu, pz = z0 + dz * uu;
    return {
      u: uu, bY, cY, yOut, yIn, n1, n2,
      pOutBot: [px + nx * halfT, bY, pz + nz * halfT],
      pInBot:  [px - nx * halfT, bY, pz - nz * halfT],
      pOutTop: [px + nx * halfT, yOut, pz + nz * halfT],
      pInTop:  [px - nx * halfT, yIn, pz - nz * halfT]
    };
  });

  const hasOpenings = Array.isArray(openings) && openings.length > 0;
  for (let i = 0; i < prof.length - 1; i++) {
    const A = prof[i], B = prof[i + 1];
    const uMid = (A.u + B.u) * 0.5 * spanLen;
    const segMinY = Math.min(A.bY, B.bY);
    const segMaxOut = Math.max(A.yOut, B.yOut);
    if (segMaxOut - segMinY < 0.05) continue;

    // Check if an opening overlaps this horizontal slice
    let op = null;
    if (hasOpenings) {
      for (let oi = 0; oi < openings.length; oi++) {
        const cand = openings[oi];
        if (uMid >= cand.u0 && uMid <= cand.u1) { op = cand; break; }
      }
    }

    const isBrickPatch = brickWeight > 0 && wear(seed + i * 37 + 81) < brickWeight;
    const baseOutC = isBrickPatch ? mixCol(brickTerraA, brickTerraB, A.n1) : shadeCol(outerCol, 0.86 + 0.22 * A.n1);
    const baseInC  = isBrickPatch ? mixCol(brickTerraA, brickTerraB, B.n2) : shadeCol(innerCol, 0.84 + 0.24 * A.n2);
    const faceSpec = isBrickPatch ? 0.0 : 0.02;

    const emitSliceBand = (yBotA, yBotB, yTopOutA, yTopOutB, yTopInA, yTopInB, topIsCrown) => {
      if (Math.max(yTopOutA - yBotA, yTopOutB - yBotB) < 0.03) return;
      const oA0 = [A.pOutBot[0], yBotA, A.pOutBot[2]];
      const oB0 = [B.pOutBot[0], yBotB, B.pOutBot[2]];
      const iA0 = [A.pInBot[0], yBotA, A.pInBot[2]];
      const iB0 = [B.pInBot[0], yBotB, B.pInBot[2]];

      if (topIsCrown) {
        // Split upper soot-AO collar along the jagged fracture edge (#111316 vertex AO!)
        const mOutA = Math.max(yBotA, yTopOutA - sootRim * (0.65 + 0.55 * A.n2));
        const mOutB = Math.max(yBotB, yTopOutB - sootRim * (0.65 + 0.55 * B.n2));
        const mInA  = Math.max(yBotA, yTopInA - sootRim * (0.75 + 0.50 * A.n1));
        const mInB  = Math.max(yBotB, yTopInB - sootRim * (0.75 + 0.50 * B.n1));
        if (Math.max(mOutA - yBotA, mOutB - yBotB) > 0.03) {
          const omA = [oA0[0], mOutA, oA0[2]], omB = [oB0[0], mOutB, oB0[2]];
          const imA = [iA0[0], mInA, iA0[2]],   imB = [iB0[0], mInB, iB0[2]];
          const botAoOut = yBotA <= 0.12 ? mixCol(baseOutC, soot, 0.55) : baseOutC;
          const botAoIn  = yBotA <= 0.12 ? mixCol(baseInC, soot, 0.65) : baseInC;
          ruinQuadWound(mb, oA0, oB0, omB, omA, botAoOut, botAoOut, baseOutC, baseOutC, faceSpec, 0.0, [nx, 0, nz]);
          ruinQuadWound(mb, iB0, iA0, imA, imB, botAoIn, botAoIn, baseInC, baseInC, faceSpec, 0.0, [-nx, 0, -nz]);
          const oT_A = [oA0[0], yTopOutA, oA0[2]], oT_B = [oB0[0], yTopOutB, oB0[2]];
          const iT_A = [iA0[0], yTopInA, iA0[2]],   iT_B = [iB0[0], yTopInB, iB0[2]];
          const crownOutA = (i & 1) ? soot : mixCol(baseOutC, soot, 0.76);
          const crownOutB = (i & 1) ? mixCol(baseOutC, soot, 0.72) : soot;
          ruinQuadWound(mb, omA, omB, oT_B, oT_A, baseOutC, baseOutC, crownOutB, crownOutA, 0.015, 0.0, [nx, 0, nz]);
          ruinQuadWound(mb, imB, imA, iT_A, iT_B, baseInC, baseInC, soot, soot, 0.015, 0.0, [-nx, 0, -nz]);
          // Oblique bevelled concrete spall fracture plane across top thickness
          const spA = shadeCol(breakCol, 0.70 + 0.34 * A.n1);
          const spB = shadeCol(breakCol, 0.66 + 0.36 * B.n1);
          ruinQuadWound(mb, iT_A, oT_A, oT_B, iT_B, soot, spA, spB, mixCol(spB, soot, 0.55), 0.02, 0.0, [0, 1, 0]);
        } else {
          const oT_A = [oA0[0], yTopOutA, oA0[2]], oT_B = [oB0[0], yTopOutB, oB0[2]];
          const iT_A = [iA0[0], yTopInA, iA0[2]],   iT_B = [iB0[0], yTopInB, iB0[2]];
          ruinQuadWound(mb, oA0, oB0, oT_B, oT_A, mixCol(baseOutC, soot, 0.45), mixCol(baseOutC, soot, 0.45), soot, soot, 0.015, 0.0, [nx, 0, nz]);
          ruinQuadWound(mb, iB0, iA0, iT_A, iT_B, soot, soot, soot, soot, 0.015, 0.0, [-nx, 0, -nz]);
          const spA = shadeCol(breakCol, 0.72 + 0.28 * A.n1);
          ruinQuadWound(mb, iT_A, oT_A, oT_B, iT_B, soot, spA, spA, soot, 0.02, 0.0, [0, 1, 0]);
        }
      } else {
        const oT_A = [oA0[0], yTopOutA, oA0[2]], oT_B = [oB0[0], yTopOutB, oB0[2]];
        const iT_A = [iA0[0], yTopInA, iA0[2]],   iT_B = [iB0[0], yTopInB, iB0[2]];
        ruinQuadWound(mb, oA0, oB0, oT_B, oT_A, baseOutC, baseOutC, mixCol(baseOutC, soot, 0.45), mixCol(baseOutC, soot, 0.45), faceSpec, 0.0, [nx, 0, nz]);
        ruinQuadWound(mb, iB0, iA0, iT_A, iT_B, baseInC, baseInC, soot, soot, faceSpec, 0.0, [-nx, 0, -nz]);
        // Sill cap on lower window/doorway cutout
        ruinQuadWound(mb, iT_A, oT_A, oT_B, iT_B, soot, shadeCol(breakCol, 0.80), shadeCol(breakCol, 0.80), soot, 0.02, 0.0, [0, 1, 0]);
      }
    };

    if (!op) {
      emitSliceBand(A.bY, B.bY, A.yOut, B.yOut, A.yIn, B.yIn, true);
    } else {
      if (op.y0 > Math.max(A.bY, B.bY) + 0.04) {
        emitSliceBand(A.bY, B.bY, Math.min(A.yOut, op.y0), Math.min(B.yOut, op.y0), Math.min(A.yIn, op.y0), Math.min(B.yIn, op.y0), A.yOut <= op.y0 + 0.05);
      }
      if (Math.min(A.yOut, B.yOut) > op.y1 + 0.08) {
        // Soffit of blown lintel + jagged crown above lintel
        const lOutA = [A.pOutBot[0], op.y1, A.pOutBot[2]], lOutB = [B.pOutBot[0], op.y1, B.pOutBot[2]];
        const lInA  = [A.pInBot[0], op.y1, A.pInBot[2]],   lInB  = [B.pInBot[0], op.y1, B.pInBot[2]];
        ruinQuadWound(mb, lOutA, lInA, lInB, lOutB, soot, soot, soot, soot, 0.01, 0.0, [0, -1, 0]);
        emitSliceBand(op.y1, op.y1, A.yOut, B.yOut, A.yIn, B.yIn, true);
      }
    }

    // End-cap spalled concrete faces + opening jambs
    if (i === 0) {
      ruinQuadWound(mb, A.pInBot, A.pOutBot, A.pOutTop, A.pInTop, soot, shadeCol(breakCol, 0.78), shadeCol(breakCol, 0.92), soot, 0.02, 0.0, [-tx, 0, -tz]);
    }
    if (i === prof.length - 2) {
      ruinQuadWound(mb, B.pOutBot, B.pInBot, B.pInTop, B.pOutTop, shadeCol(breakCol, 0.78), soot, soot, shadeCol(breakCol, 0.92), 0.02, 0.0, [tx, 0, tz]);
    }
    // Jamb reveals at opening boundaries
    if (hasOpenings && i < prof.length - 2) {
      const nextMid = (prof[i + 1].u + prof[i + 2].u) * 0.5 * spanLen;
      for (let oi = 0; oi < openings.length; oi++) {
        const cand = openings[oi];
        const curIn = uMid >= cand.u0 && uMid <= cand.u1;
        const nxtIn = nextMid >= cand.u0 && nextMid <= cand.u1;
        if (curIn !== nxtIn) {
          const jTop = Math.min(B.yOut, cand.y1);
          const jBot = Math.max(B.bY, cand.y0);
          if (jTop > jBot + 0.04) {
            const jOut0 = [B.pOutBot[0], jBot, B.pOutBot[2]], jIn0 = [B.pInBot[0], jBot, B.pInBot[2]];
            const jOut1 = [B.pOutBot[0], jTop, B.pOutBot[2]], jIn1 = [B.pInBot[0], jTop, B.pInBot[2]];
            const jDir = curIn ? [-tx, 0, -tz] : [tx, 0, tz];
            ruinQuadWound(mb, jOut0, jIn0, jIn1, jOut1, soot, soot, soot, shadeCol(breakCol, 0.72), 0.015, 0.0, jDir);
          }
        }
      }
    }

    if (rebarEvery > 0 && (i % rebarEvery === 1) && A.yOut > A.bY + 0.28) {
      const rx = (A.pOutTop[0] + A.pInTop[0]) * 0.5;
      const ry = (A.yOut + A.yIn) * 0.5 - 0.03;
      const rz = (A.pOutTop[2] + A.pInTop[2]) * 0.5;
      addBentRebarRod3D(mb, rx, ry, rz, tx * (A.n1 - 0.5) + nx * 0.35, 0.55 + 0.35 * A.n2, tz * (A.n1 - 0.5) + nz * 0.35, 0.19, -0.09, 0.12, rebarDark, 1e6);
    }
  }

  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

export function addIrregularSlabShard3D(mb, opts = {}) {
  const {
    from = null,
    to = null,
    cx = 0, cy = 1, cz = 0,
    width = 1.15,
    depth = 0.95,
    thick = 0.15,
    yaw = 0.0,
    pitch = 0.0,
    roll = 0.0,
    crossSlope = 0.0,
    sides = 0,
    kind = 'slab', // 'slab' | 'tar' | 'panel_jamb'
    topCol = null,
    edgeCol = spallAsh,
    shadowDrop = 0.18,
    rebars = 2,
    seed = 211,
    clampBox = null
  } = opts;
  const startIdx = mb.data.length;
  const nSides = sides >= 5 ? Math.min(8, sides) : (5 + (Math.abs(seed) % 4)); // 5..8-gon
  const isTar = kind === 'tar';
  const hasJambNotch = kind === 'panel_jamb';
  const wSpan = Math.max(0.42, Math.min(1.88, width));
  const dSpan = (from && to)
    ? Math.max(0.42, Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]))
    : Math.max(0.40, Math.min(1.85, depth));

  // Build local orthonormal basis (U across width, V along slope/depth, N upward slab normal)
  let center, ux, uy, uz, vx, vy, vz, nx, ny, nz;
  if (from && to) {
    center = [(from[0] + to[0]) * 0.5, (from[1] + to[1]) * 0.5, (from[2] + to[2]) * 0.5];
    vx = to[0] - from[0]; vy = to[1] - from[1]; vz = to[2] - from[2];
    const vLen = Math.hypot(vx, vy, vz) || 1;
    vx /= vLen; vy /= vLen; vz /= vLen;
    // Horizontal cross vector tilted by crossSlope
    let hx = -vz, hz = vx;
    const hLen = Math.hypot(hx, hz);
    if (hLen < 1e-4) { hx = 1; hz = 0; } else { hx /= hLen; hz /= hLen; }
    ux = hx; uy = crossSlope; uz = hz;
    const uLen = Math.hypot(ux, uy, uz) || 1;
    ux /= uLen; uy /= uLen; uz /= uLen;
    nx = uy * vz - uz * vy;
    ny = uz * vx - ux * vz;
    nz = ux * vy - uy * vx;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; ux = -ux; uy = -uy; uz = -uz; }
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;
  } else {
    center = [cx, cy, cz];
    const cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const xformVec = (lx, ly, lz) => {
      const y1 = ly * cp - lz * sp, z1 = ly * sp + lz * cp;
      const x2 = lx * cr - y1 * sr, y2 = lx * sr + y1 * cr;
      return [x2 * cyw + z1 * syw, y2, -x2 * syw + z1 * cyw];
    };
    [ux, uy, uz] = xformVec(1, 0, 0);
    [nx, ny, nz] = xformVec(0, 1, 0);
    [vx, vy, vz] = xformVec(0, 0, 1);
  }

  const atLocal = (lu, lv, ln) => [
    center[0] + ux * lu + vx * lv + nx * ln,
    center[1] + uy * lu + vy * lv + ny * ln,
    center[2] + uz * lu + vz * lv + nz * ln
  ];

  const baseFace = topCol || (isTar ? [0.044, 0.048, 0.056] : shadeCol(ash, 0.78 + 0.24 * wear(seed)));
  const hw = wSpan * 0.5, hd = dSpan * 0.5;

  // Build 5..8-gon jagged perimeter with 0.08..0.24 m vertex displacement + wedge thickness taper
  const poly = [];
  for (let i = 0; i < nSides; i++) {
    const baseAng = (i / nSides) * Math.PI * 2 + 0.28 * (wear(seed + 5) - 0.5);
    const ang = baseAng + (wear(seed + i * 19 + 3) - 0.5) * (0.42 / nSides) * Math.PI * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    // Jagged displacement 0.08..0.24 m
    const jagM = (0.08 + 0.16 * wear(seed + i * 31 + 11)) * ((i & 1) ? 1 : -0.78);
    let lu = ca * hw * (0.86 + 0.16 * wear(seed + i * 7)) + ca * jagM;
    let lv = sa * hd * (0.86 + 0.16 * wear(seed + i * 13)) + sa * jagM;
    if (hasJambNotch && i === 1) {
      // Single chipped window-jamb corner step (L-shaped reveal bite, NEVER a perforated grille!)
      const pA = [hw * 0.74, -hd * 0.12];
      const pNotch1 = [hw * 0.16, -hd * 0.08];
      const pNotch2 = [hw * 0.12, hd * 0.58];
      poly.push({ u: pA[0], v: pA[1], isJamb: false, idx: poly.length });
      poly.push({ u: pNotch1[0], v: pNotch1[1], isJamb: true, idx: poly.length });
      poly.push({ u: pNotch2[0], v: pNotch2[1], isJamb: true, idx: poly.length });
      continue;
    }
    poly.push({ u: lu, v: lv, isJamb: false, idx: poly.length });
  }

  const mLen = poly.length;
  const hubTop = atLocal(0.03 * hw, -0.04 * hd, 0.006);
  const hubBot = atLocal(0.02 * hw, -0.04 * hd, -thick * 0.88);
  const topRing = [];
  const botRing = [];
  for (let i = 0; i < mLen; i++) {
    const p = poly[i];
    const nW = wear(seed + i * 23 + 41);
    // Wedge thickness taper (thicker near anchored rear v < 0, thinner wedge toward fractured nose v > 0)
    const wedgeK = Math.max(0.54, Math.min(1.08, 0.86 - 0.24 * (p.v / Math.max(0.2, hd)) + (nW - 0.5) * 0.18));
    const localT = thick * wedgeK;
    // Oblique bevel slant (0.045..0.115 m) so the light-ash concrete break face catches top skylight!
    const bev = p.isJamb ? 0.012 : (0.045 + 0.070 * wear(seed + i * 37 + 17));
    const rad = Math.hypot(p.u, p.v) || 1;
    const bu = p.u - (p.u / rad) * bev * (i % 3 === 0 ? -0.45 : 1.0);
    const bv = p.v - (p.v / rad) * bev * (i % 3 === 0 ? -0.45 : 1.0);
    const hingeSoot = (from && to && p.v < -hd * 0.25) ? 0.58 : 0.0;
    const vTone = p.isJamb
      ? mixCol(baseFace, soot, 0.65)
      : mixCol(shadeCol(baseFace, 0.72 + 0.36 * nW), soot, hingeSoot + (i % 4 === 0 ? 0.28 : 0.0));
    topRing.push({ pt: atLocal(p.u, p.v, 0), col: vTone, isJamb: p.isJamb, u: p.u, v: p.v });
    botRing.push({ pt: atLocal(bu, bv, -localT), col: soot });
  }

  const hubCol = mixCol(baseFace, soot, isTar ? 0.35 : 0.14);
  for (let i = 0; i < mLen; i++) {
    const j = (i + 1) % mLen;
    const tA = topRing[i], tB = topRing[j];
    const bA = botRing[i], bB = botRing[j];
    // Top irregular polygon fan + dark underside
    ruinTriWound(mb, hubTop, tA.pt, tB.pt, hubCol, tA.col, tB.col, 0.02, 0.0, [nx, ny, nz]);
    ruinTriWound(mb, hubBot, bB.pt, bA.pt, soot, soot, soot, 0.01, 0.0, [-nx, -ny, -nz]);

    // Oblique bevelled light-ash concrete break face (or dark soot-charred chipped window jamb reveal!)
    const outDir = [
      ux * ((tA.u + tB.u) * 0.5) + vx * ((tA.v + tB.v) * 0.5) + nx * 0.22,
      uy * ((tA.u + tB.u) * 0.5) + vy * ((tA.v + tB.v) * 0.5) + ny * 0.22,
      uz * ((tA.u + tB.u) * 0.5) + vz * ((tA.v + tB.v) * 0.5) + nz * 0.22
    ];
    if (tA.isJamb && tB.isJamb) {
      ruinQuadWound(mb, bA.pt, bB.pt, tB.pt, tA.pt, soot, soot, mixCol(edgeCol, soot, 0.72), soot, 0.015, 0.0, outDir);
      // Tiny splintered grey window frame/sill remnant along the single chipped jamb
      const f0 = atLocal(tA.u + 0.02, tA.v + 0.04, -thick * 0.28);
      const f1 = atLocal(tA.u + (tB.u - tA.u) * 0.55, tA.v + (tB.v - tA.v) * 0.55, -thick * 0.28);
      const f2 = atLocal(tA.u + (tB.u - tA.u) * 0.52, tA.v + (tB.v - tA.v) * 0.52, -thick * 0.48);
      ruinTriWound(mb, f0, f1, f2, spallAsh, shadeCol(spallAsh, 0.75), soot, 0.02, 0.0, outDir);
    } else {
      const eColA = isTar ? mixCol(edgeCol, soot, 0.42) : shadeCol(edgeCol, 0.76 + 0.30 * wear(seed + i * 11));
      const eColB = isTar ? soot : mixCol(eColA, soot, 0.52);
      ruinQuadWound(mb, bA.pt, bB.pt, tB.pt, tA.pt, eColB, soot, eColA, eColA, 0.02, 0.0, outDir);
    }

    // Deep dark #111316 shadow pocket niche underneath forward/cantilevered broken nose edges
    if (shadowDrop > 0.01 && (tA.v > -hd * 0.15 || tB.v > -hd * 0.15)) {
      const sA = [bA.pt[0] - ux * tA.u * 0.16 - vx * tA.v * 0.16, bA.pt[1] - shadowDrop, bA.pt[2] - uz * tA.u * 0.16 - vz * tA.v * 0.16];
      const sB = [bB.pt[0] - ux * tB.u * 0.16 - vx * tB.v * 0.16, bB.pt[1] - shadowDrop, bB.pt[2] - uz * tB.u * 0.16 - vz * tB.v * 0.16];
      ruinQuadWound(mb, sA, sB, bB.pt, bA.pt, soot, soot, soot, soot, 0.01, 0.0, outDir);
    }
  }

  // Hairline irregular fracture fissure across top slab face (2 thin tapered triangles, 0 boxes!)
  if (!isTar) {
    const c0 = atLocal(-hw * 0.18, hd * 0.52, 0.004);
    const c1 = atLocal(hw * 0.06, hd * 0.05, 0.004);
    const c2 = atLocal(hw * 0.28, -hd * 0.36, 0.004);
    const cw = atLocal(hw * 0.09, hd * 0.07, 0.004);
    ruinTriWound(mb, c0, c1, cw, soot, soot, char, 0.01, 0.0, [nx, ny, nz]);
    ruinTriWound(mb, cw, c1, c2, char, soot, soot, 0.01, 0.0, [nx, ny, nz]);
  }

  // Thin bent steel rebar rods #222529 protruding from fractured edges
  const nReb = Math.max(0, Math.min(3, rebars));
  for (let r = 0; r < nReb; r++) {
    const idx = (r * 2 + 1) % mLen;
    const tp = topRing[idx], bp = botRing[idx];
    const rx = (tp.pt[0] + bp.pt[0]) * 0.5;
    const ry = (tp.pt[1] + bp.pt[1]) * 0.5;
    const rz = (tp.pt[2] + bp.pt[2]) * 0.5;
    const outLen = Math.hypot(tp.u, tp.v) || 1;
    const rdx = (ux * tp.u + vx * tp.v) / outLen;
    const rdy = (uy * tp.u + vy * tp.v) / outLen - 0.18;
    const rdz = (uz * tp.u + vz * tp.v) / outLen;
    addBentRebarRod3D(mb, rx, ry, rz, rdx, rdy, rdz, 0.19 + 0.08 * wear(seed + r * 17), -0.11 - 0.08 * wear(seed + r * 29), 0.14, rebarDark, 1e6);
  }

  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

export function addScallopedRubbleMound3D(fullMb, plinthMb, opts = {}) {
  const {
    cx = 0, cz = 0,
    baseY = 0.010,
    rx = 2.0, rz = 1.6,
    peakH = 1.55,
    peakOffX = 0.0,
    peakOffZ = 0.0,
    angStart = 0.0,
    angSpan = Math.PI * 2,
    rings = 7,
    sectors = 18,
    scallopAmp = 0.24,
    warmBrickWeight = 0.0,
    ashScale = 1.0,
    clasts = 32,
    cutMaxY = 0.440,
    maxYFn = null,
    heightBiasFn = null,
    seed = 501,
    clampBox = null
  } = opts;

  const fullStartIdx = fullMb.data.length;
  const plinthStartIdx = plinthMb ? plinthMb.data.length : 0;
  const isClosed = angSpan >= Math.PI * 1.98;
  const nSec = Math.max(8, sectors);
  const nRings = Math.max(4, rings);
  const ph1 = wear(seed + 3) * 6.283, ph2 = wear(seed + 11) * 6.283, ph3 = wear(seed + 23) * 6.283;

  const radialScallop = (ang, si) => {
    const endTap = (!isClosed && (si === 0 || si === nSec)) ? 0.82 : 1.0;
    const wave = 1.0
      + scallopAmp * 0.56 * Math.sin(ang * 5.0 + ph1)
      + scallopAmp * 0.34 * Math.cos(ang * 8.0 - ph2)
      + scallopAmp * 0.22 * Math.sin(ang * 13.0 + ph3)
      + (wear(seed + si * 17 + 7) - 0.5) * scallopAmp * 0.45;
    return Math.max(0.56, Math.min(1.26, wave)) * endTap;
  };

  const evalPoint = (ri, si, forPlinth = false) => {
    const tRing = ri / nRings; // 0 at apex -> 1 at scalloped outer toe
    const uSec = si / nSec;
    const ang = angStart + angSpan * uSec;
    const sc = radialScallop(ang, isClosed ? (si % nSec) : si);
    const curR = Math.pow(tRing, 0.92);
    const px = cx + peakOffX * (1 - curR) + Math.cos(ang) * rx * sc * curR;
    const pz = cz + peakOffZ * (1 - curR) + Math.sin(ang) * rz * sc * curR;
    const n1 = wear(seed + ri * 37 + (isClosed ? (si % nSec) : si) * 19);
    const n2 = wear(seed + ri * 53 + (isClosed ? (si % nSec) : si) * 29 + 7);

    // Stepped multi-tiered lumpy profile fading smoothly to baseY (0.008..0.022 m) at scalloped toe
    const dome = Math.pow(Math.max(0, 1.0 - tRing * tRing), 1.28);
    const stepTread = 0.72 * dome + 0.28 * (Math.floor(dome * 4.2 + 0.25) / 4.2);
    const lump = (1.0 - tRing) * tRing * ((n1 - 0.46) * 0.52 + 0.22 * Math.sin(ang * 4.0 + ri * 1.4));
    const extraBias = heightBiasFn ? heightBiasFn(px, pz, tRing, ang) : 0.0;
    let wy = baseY + (tRing >= 0.999 ? (0.003 + 0.009 * n1) : Math.max(0.005, peakH * stepTread + peakH * lump + extraBias));
    if (maxYFn) wy = Math.min(wy, maxYFn(px, pz));
    if (forPlinth) wy = Math.min(cutMaxY, baseY + (wy - baseY) * Math.min(1.0, (cutMaxY - baseY) / Math.max(0.25, peakH * 0.85)));

    // Baked vertex AO + optional matte dusty-terracotta broken brick in recessed stepped hollows (spec=0, heat=0)
    const isHollow = (n1 < 0.34 || ((ri + si) % 3 === 0 && tRing < 0.80)) && tRing > 0.08 && tRing < 0.86;
    const useBrick = warmBrickWeight > 0 && isHollow && n2 < warmBrickWeight;
    let col, spec = 0.02;
    if (useBrick) {
      col = mixCol(brickTerraA, brickTerraB, Math.min(1.0, n1 * 2.1));
      spec = 0.0; // Triggers procedural kiln-brick course & mortar grain in PBR_FRAG (heat=0.0)!
    } else {
      const crestK = Math.max(0.08, Math.min(0.98, (0.34 + 0.58 * n1 - (isHollow ? 0.24 : 0.0) - tRing * 0.08) * ashScale));
      const hollowConc = [0.082 * ashScale, 0.088 * ashScale, 0.096 * ashScale];
      const ridgeConc  = [0.352, 0.365, 0.382];
      col = mixCol(hollowConc, ridgeConc, crestK);
    }
    return { p: [px, wy, pz], c: col, spec };
  };

  const emitGrid = (targetMb, forPlinth) => {
    const grid = Array.from({ length: nRings + 1 }, (_, ri) =>
      Array.from({ length: nSec + 1 }, (__, si) => evalPoint(ri, isClosed ? (si % nSec) : si, forPlinth))
    );
    for (let ri = 0; ri < nRings; ri++) {
      for (let si = 0; si < nSec; si++) {
        const a = grid[ri][si], b = grid[ri + 1][si], c = grid[ri + 1][si + 1], d = grid[ri][si + 1];
        const sp1 = (a.spec === 0 || b.spec === 0 || c.spec === 0) ? 0.0 : 0.02;
        if (ri === 0) {
          ruinTriWound(targetMb, a.p, b.p, c.p, a.c, b.c, c.c, sp1, 0.0, [0, 1, 0]);
        } else {
          const sp2 = (a.spec === 0 || c.spec === 0 || d.spec === 0) ? 0.0 : 0.02;
          ruinTriWound(targetMb, a.p, b.p, c.p, a.c, b.c, c.c, sp1, 0.0, [0, 1, 0]);
          ruinTriWound(targetMb, a.p, c.p, d.p, a.c, c.c, d.c, sp2, 0.0, [0, 1, 0]);
        }
      }
    }
    // If open sector fan (angSpan < 2*PI), close the two radial cut edges down to baseY so zero side gaps exist
    if (!isClosed) {
      for (const sideSi of [0, nSec]) {
        const dirSign = sideSi === 0 ? -1 : 1;
        const sideAng = angStart + (sideSi === 0 ? 0 : angSpan);
        const outN = [Math.sin(sideAng) * dirSign, 0.25, -Math.cos(sideAng) * dirSign];
        for (let ri = 0; ri < nRings; ri++) {
          const u0 = grid[ri][sideSi], u1 = grid[ri + 1][sideSi];
          const b0 = [u0.p[0], baseY, u0.p[2]], b1 = [u1.p[0], baseY, u1.p[2]];
          ruinQuadWound(targetMb, b0, b1, u1.p, u0.p, soot, soot, u1.c, u0.c, 0.015, 0.0, outN);
        }
      }
    }
    return grid;
  };

  const fullGrid = emitGrid(fullMb, false);
  const plinthGrid = plinthMb ? emitGrid(plinthMb, true) : null;

  // Accurate height sampler on the polar scalloped mound so slabs & clasts never float!
  const sampleHeightAt = (x, z, gridRef = fullGrid) => {
    const dx = x - (cx + peakOffX * 0.5), dz = z - (cz + peakOffZ * 0.5);
    let ang = Math.atan2(dz, dx);
    let relA = ang - angStart;
    while (relA < -Math.PI) relA += Math.PI * 2;
    while (relA > Math.PI * 2) relA -= Math.PI * 2;
    if (!isClosed && (relA < -0.08 || relA > angSpan + 0.08)) return baseY;
    const uSec = Math.max(0, Math.min(0.9999, relA / angSpan));
    const si = Math.min(nSec - 1, Math.floor(uSec * nSec));
    const sc = radialScallop(angStart + angSpan * uSec, si);
    const normR = Math.hypot((x - cx - peakOffX * 0.35) / Math.max(0.15, rx * sc), (z - cz - peakOffZ * 0.35) / Math.max(0.15, rz * sc));
    if (normR >= 1.02) return baseY;
    const tRing = Math.pow(Math.max(0, Math.min(1, normR)), 1 / 0.92);
    const ri = Math.min(nRings - 1, Math.floor(tRing * nRings));
    const fr = tRing * nRings - ri;
    const fs = uSec * nSec - si;
    const y00 = gridRef[ri][si].p[1], y10 = gridRef[ri + 1][si].p[1];
    const y01 = gridRef[ri][si + 1].p[1], y11 = gridRef[ri + 1][si + 1].p[1];
    return (y00 * (1 - fr) + y10 * fr) * (1 - fs) + (y01 * (1 - fr) + y11 * fr) * fs;
  };

  // Scatter irregular 5..7-sided faceted polyhedral concrete clasts & angular rubble chunks (ZERO addBox!)
  for (let k = 0; k < clasts; k++) {
    const n = (o) => wear(seed + k * 19 + o);
    const uSec = 0.03 + 0.94 * n(1);
    const ang = angStart + angSpan * uSec;
    const si = Math.min(nSec, Math.round(uSec * nSec));
    const sc = radialScallop(ang, isClosed ? (si % nSec) : si);
    const radF = 0.10 + 0.84 * Math.pow(n(2), k % 3 === 0 ? 0.65 : 1.05);
    const px = cx + peakOffX * (1 - radF) + Math.cos(ang) * rx * sc * radF;
    const pz = cz + peakOffZ * (1 - radF) + Math.sin(ang) * rz * sc * radF;
    const surfY = sampleHeightAt(px, pz, fullGrid);
    const limitY = maxYFn ? maxYFn(px, pz) : 999;
    if (limitY <= 0.030) {
      // On walkable toe (< 0.028 m): crisp flat multi-faceted concrete splinter (wy <= 0.025 m, walkableViolations = 0!)
      const rFlat = 0.08 + 0.15 * n(3);
      const topY = Math.min(0.025, Math.max(0.014, surfY + 0.005));
      const botY = Math.max(0.007, topY - 0.007);
      const colTop = shadeCol(ash, (0.58 + 0.52 * n(4)) * ashScale);
      const hub = [px, topY, pz];
      const sidesC = 5 + (k % 2);
      const ptsC = [];
      for (let s = 0; s < sidesC; s++) {
        const th = n(5) * 6.28 + (s / sidesC) * Math.PI * 2;
        const rr = rFlat * (0.62 + 0.48 * n(6 + s));
        const vx = px + Math.cos(th) * rr, vz = pz + Math.sin(th) * rr;
        const vLim = maxYFn ? maxYFn(vx, vz) : 999;
        ptsC.push([vx, Math.min(vLim - 0.002, botY), vz]);
      }
      for (let s = 0; s < sidesC; s++) {
        const q = (s + 1) % sidesC;
        ruinTriWound(fullMb, hub, ptsC[s], ptsC[q], colTop, shadeCol(colTop, 0.78), soot, 0.02, 0.0, [0, 1, 0]);
        if (plinthMb) ruinTriWound(plinthMb, hub, ptsC[s], ptsC[q], colTop, shadeCol(colTop, 0.78), soot, 0.02, 0.0, [0, 1, 0]);
      }
      continue;
    }

    const rClast = 0.13 + 0.26 * Math.pow(n(0), 1.35);
    const hClast = Math.min(limitY - surfY - 0.01, rClast * (0.24 + 0.24 * n(4)));
    if (hClast < 0.024) continue;
    const isWarm = warmBrickWeight > 0 && (k % 8 === 3) && radF < 0.68;
    const rockCol = isWarm ? mixCol(brickTerraA, brickTerraB, n(5)) : shadeCol(ash, Math.min(1.18, (0.76 + 0.38 * n(5)) * ashScale));
    const rockSpec = isWarm ? 0.0 : 0.02;
    const sidesP = 5 + (k % 2); // 5..6-sided flat-topped chunky angular concrete block (ZERO pointy pyramid spikes!)
    const emitClastTo = (tMb, baseSurfY, maxCap) => {
      const effH = Math.min(hClast, maxCap - baseSurfY - 0.004);
      if (effH < 0.018) return;
      const foot = [], topPoly = [];
      for (let s = 0; s < sidesP; s++) {
        const th = n(1) * 6.283 + (s / sidesP) * Math.PI * 2;
        const rr = rClast * (0.66 + 0.40 * wear(seed + k * 23 + s * 7));
        const fx = px + Math.cos(th) * rr, fz = pz + Math.sin(th) * rr;
        const fLim = maxYFn ? maxYFn(fx, fz) : 999;
        if (fLim <= 0.032) return; // keep 3D boulder strictly clear of walkable boundary!
        const fBase = sampleHeightAt(fx, fz, tMb === plinthMb ? plinthGrid : fullGrid);
        foot.push([fx, Math.min(maxCap - 0.005, fBase - 0.035), fz]);
        // Chunky flat/beveled concrete block top following local slope (not a sharp spike!)
        const topShrink = 0.72 + 0.14 * wear(seed + k * 29 + s);
        topPoly.push([
          px + (fx - px) * topShrink,
          Math.min(maxCap - 0.002, fBase * 0.55 + baseSurfY * 0.45 + effH * (0.78 + 0.22 * wear(seed + k * 31 + s))),
          pz + (fz - pz) * topShrink
        ]);
      }
      const hubTop = [px, Math.min(maxCap - 0.002, baseSurfY + effH * 0.94), pz];
      const topC = shadeCol(rockCol, 1.06);
      for (let s = 0; s < sidesP; s++) {
        const q = (s + 1) % sidesP;
        const facetC = shadeCol(rockCol, 0.74 + 0.26 * wear(seed + k * 13 + s * 5));
        const outDir = [foot[s][0] - px, 0.35, foot[s][2] - pz];
        ruinTriWound(tMb, hubTop, topPoly[s], topPoly[q], topC, rockCol, facetC, rockSpec, 0.0, [0, 1, 0]);
        ruinQuadWound(tMb, foot[s], foot[q], topPoly[q], topPoly[s], char, char, facetC, facetC, rockSpec, 0.0, outDir);
      }
    };
    emitClastTo(fullMb, surfY, limitY);
    if (plinthMb && plinthGrid) {
      const pSurfY = sampleHeightAt(px, pz, plinthGrid);
      emitClastTo(plinthMb, pSurfY, Math.min(cutMaxY, limitY));
    }
  }

  if (clampBox) {
    clampMbRangeXZ(fullMb, fullStartIdx, clampBox);
    if (plinthMb) clampMbRangeXZ(plinthMb, plinthStartIdx, clampBox);
  }
  return (x, z) => sampleHeightAt(x, z, fullGrid);
}

// Backwards-compatible export for irregular broken slab/panel shards (zero grille cutouts, zero boxes!)
export function brokenPanel(mb, from, to, width, seed, kind = 'floor', crossSlope = 0) {
  addIrregularSlabShard3D(mb, {
    from,
    to,
    width: kind === 'beam' ? Math.max(0.45, width) : width,
    crossSlope,
    kind: kind === 'tar' ? 'tar' : (kind === 'window' || kind === 'half' ? 'panel_jamb' : 'slab'),
    rebars: kind === 'tar' ? 1 : 2,
    seed
  });
}

function addApartmentBreach(mb) {
  // Local coordinates of anchor cell (5, 9) centered at (wx = 11.0, wz = 19.0):
  //   (4, 8): lx in [-3..-1], lz in [-3..-1] | (5, 8): lx in [-1..+1], lz in [-3..-1]
  //   (4, 9): lx in [-3..-1], lz in [-1..+1] | (5, 9): lx in [-1..+1], lz in [-1..+1]
  const flMaxY = (lx, lz) => (lx <= 0.982 && lz <= 0.982 && lz >= -2.982 && lx >= -3.96) ? 999 : 0.024;
  const tarTop = [0.044, 0.049, 0.056];
  const panelLt = [0.312, 0.320, 0.330];
  const panelMid = [0.268, 0.278, 0.290];

  // 1) Multi-vertex diagonal jagged tar-roof breach from wx ~ 7.3 m (front) to wx ~ 11.32 m (rear north edge)
  //    Preserves intact NW tar roof under wire mast Site 2 [wx=8.36, wz=16.64] -> [lx=-2.64, lz=-2.36] at wy = 4.93 m!
  const rNW = [-3.00, PANEL_WALL_H, -2.86];
  const rP0 = [-3.00, PANEL_WALL_H, -1.00];
  const rP1 = [-2.06, PANEL_WALL_H, -1.56];
  const rP2 = [-0.98, PANEL_WALL_H, -2.14];
  const rP3 = [ 0.32, PANEL_WALL_H, -2.86];
  ruinTriWound(mb, rNW, rP0, rP1, tarTop, tarTop, soot, 0.03, 0.0, [0, 1, 0]);
  ruinTriWound(mb, rNW, rP1, rP2, tarTop, soot, soot, 0.03, 0.0, [0, 1, 0]);
  ruinTriWound(mb, rNW, rP2, rP3, tarTop, soot, soot, 0.03, 0.0, [0, 1, 0]);
  // Surviving rear north concrete parapet up to wx ~ 11.24 m + jagged broken end + rooftop vent box
  addJaggedWallCrown3D(mb, {
    x0: -3.00, z0: -2.84, x1: 0.28, z1: -2.84,
    baseY: PANEL_WALL_H - 0.05,
    crownY: (u) => (u < 0.78 ? PANEL_WALL_H + 0.14 : PANEL_WALL_H + 0.14 - (u - 0.78) * 0.62),
    thick: 0.16, stepPitch: 0.38, toothAmp: 0.08,
    outerCol: panelLt, innerCol: char, sootRim: 0.12, rebarEvery: 4, seed: 1103
  });
  addPanelRoofBox(mb, -1.04, PANEL_WALL_H, -2.48, 0.56, 0.42, 0.32, false, false);
  addJaggedWallCrown3D(mb, {
    mode: 'roof_tear',
    pts: [[-3.00, -1.00], [-2.06, -1.56], [-0.98, -2.14], [0.32, -2.85]],
    roofY: PANEL_WALL_H,
    inwardDir: [0.54, 0.84],
    stepPitch: 0.32, dropMin: 0.24, dropMax: 0.84,
    seed: 1117,
    clampBox: { minX: -3.02, maxX: 0.96, minZ: -2.92, maxZ: 0.96 }
  });

  // 2) Right East gable wall (wx = 11.86, lx = +0.86): ONLY preserved at rear NE corner (wz = 16.14..17.55, lz = -2.86..-1.45),
  //    stepping jaggedly down from 4F (3.82 m) at rear to 1.5F (1.46 m) forward, then collapsed to 0.45..1.25 m on SE corner!
  addJaggedWallCrown3D(mb, {
    x0: 0.85, z0: -2.85, x1: 0.85, z1: -1.42,
    baseY: -0.025,
    crownY: (u) => 3.82 - 2.36 * Math.pow(u, 0.88),
    thick: 0.22, stepPitch: 0.34, toothAmp: 0.34,
    inwardDir: [-1, 0],
    outerCol: panelLt, innerCol: char, sootRim: 0.48, rebarEvery: 2, seed: 1129
  });
  // Rear North corner step on (5, 8) connecting diagonal roof tear at lx = +0.32 down to 4F NE gable corner at lx = +0.86
  addJaggedWallCrown3D(mb, {
    x0: -0.98, z0: -2.85, x1: 0.86, z1: -2.85,
    baseY: 2.95,
    crownY: (u) => (u < 0.65 ? 4.88 - 0.35 * u : 4.65 - 2.35 * (u - 0.65)),
    thick: 0.20, stepPitch: 0.34, toothAmp: 0.28,
    inwardDir: [0, 1],
    outerCol: panelMid, innerCol: char, sootRim: 0.46, rebarEvery: 3, seed: 1139
  });
  // Low shattered SE corner plinth & 1F panel teeth (wy = 0.45..1.28 m across wx = 9.6..12.0, wz = 17.6..20.0; baseY = -0.025 keeps bldgPlinths = 0!)
  addJaggedWallCrown3D(mb, {
    x0: 0.85, z0: -1.42, x1: 0.85, z1: 0.68,
    baseY: -0.025,
    crownY: (u) => 1.24 - 0.74 * Math.pow(u, 0.78),
    thick: 0.21, stepPitch: 0.34, toothAmp: 0.22,
    inwardDir: [-1, 0],
    outerCol: panelMid, innerCol: soot, sootRim: 0.42, rebarEvery: 3, seed: 1151
  });
  // Front South broken facade crown plunging diagonally from 3.12 m on (4, 9) left down to 0.48 m at wx = 9.65 (lx = -1.35)
  addJaggedWallCrown3D(mb, {
    x0: -2.98, z0: 0.84, x1: -0.25, z1: 0.84,
    baseY: (u) => (u < 0.36 ? 2.05 : -0.025),
    crownY: (u) => (u < 0.36 ? 3.12 - 1.12 * (u / 0.36) : Math.max(0.46, 1.88 - 2.15 * (u - 0.36))),
    thick: 0.21, stepPitch: 0.32, toothAmp: 0.26,
    inwardDir: [0, -1],
    outerCol: panelLt, innerCol: char, sootRim: 0.44,
    openings: [{ u0: 1.05, u1: 1.52, y0: 0.52, y1: 1.08 }],
    rebarEvery: 3, seed: 1163
  });

  // 3) Organic diagonal interior collapse slope (with recessed matte dusty-terracotta broken masonry hollows)
  //    + broad volumetric SE corner light-ash concrete boulder cone spilling onto adjacent sidewalk apron!
  const upperSlope = addScallopedRubbleMound3D(mb, null, {
    cx: -1.55, cz: -1.24,
    baseY: 0.16, rx: 1.94, rz: 1.64,
    peakH: 2.38, peakOffX: -0.68, peakOffZ: -0.52,
    rings: 6, sectors: 16, scallopAmp: 0.22,
    warmBrickWeight: 0.58, ashScale: 1.04, clasts: 18,
    maxYFn: flMaxY, seed: 1181
  });
  const cornerCone = addScallopedRubbleMound3D(mb, null, {
    cx: -0.14, cz: 0.28,
    baseY: 0.010, rx: 2.36, rz: 2.02,
    peakH: 1.54, peakOffX: -0.48, peakOffZ: -0.42,
    rings: 6, sectors: 18, scallopAmp: 0.28,
    warmBrickWeight: 0.14, ashScale: 1.18, clasts: 28,
    maxYFn: flMaxY, seed: 1193
  });
  const surfH = (x, z) => Math.max(upperSlope(x, z), cornerCone(x, z));

  // 4) Jagged broken interior apartment partitions with open blown doorways & warm dusty terracotta masonry (ZERO shelf-boxes!)
  addJaggedWallCrown3D(mb, {
    x0: -2.92, z0: -2.72, x1: -2.74, z1: 0.46,
    baseY: (u) => 0.35 + (1 - u) * 0.45,
    crownY: (u) => 4.68 - 2.24 * Math.pow(u, 0.92),
    thick: 0.18, stepPitch: 0.35, toothAmp: 0.32,
    inwardDir: [1, 0],
    outerCol: panelMid, innerCol: char, brickWeight: 0.64, sootRim: 0.42,
    openings: [{ u0: 0.72, u1: 1.38, y0: 1.95, y1: 3.22 }],
    rebarEvery: 3, seed: 1213
  });
  addJaggedWallCrown3D(mb, {
    x0: -2.84, z0: -1.68, x1: 0.56, z1: -1.52,
    baseY: (u) => 0.32 + (1 - u) * 0.38,
    crownY: (u) => 4.22 - 2.44 * Math.pow(u, 0.86),
    thick: 0.17, stepPitch: 0.34, toothAmp: 0.34,
    inwardDir: [0, 1],
    outerCol: panelMid, innerCol: panelLt, brickWeight: 0.68, sootRim: 0.40,
    openings: [
      { u0: 0.48, u1: 1.08, y0: 1.82, y1: 3.04 },
      { u0: 1.86, u1: 2.44, y0: 1.12, y1: 2.16 }
    ],
    rebarEvery: 3, seed: 1229
  });
  addJaggedWallCrown3D(mb, {
    x0: -1.36, z0: -2.58, x1: -0.92, z1: -0.36,
    baseY: 0.38,
    crownY: (u) => 2.98 - 1.52 * u,
    thick: 0.17, stepPitch: 0.34, toothAmp: 0.26,
    inwardDir: [1, 0.2],
    outerCol: panelMid, innerCol: char, brickWeight: 0.62, sootRim: 0.40,
    openings: [{ u0: 0.58, u1: 1.22, y0: 1.24, y1: 2.18 }],
    rebarEvery: 3, seed: 1249
  });

  // 5) Pale-ash 5..8-gon irregular concrete floor & broken window-panel shards resting on the collapse slope (framing warm brick pockets!)
  const flSlabTop = [0.312, 0.324, 0.338];
  const flSlabAlt = [0.272, 0.284, 0.298];
  const flSlabEdg = [0.386, 0.400, 0.416];
  const shards = [
    { from: [-2.52, 3.78, -2.38], to: [-1.96, 2.74, -1.16], w: 1.18, cs: -0.14, kind: 'slab', s: 1301 },
    { from: [-0.96, 3.24, -2.42], to: [-0.36, 2.12, -1.18], w: 1.22, cs:  0.16, kind: 'slab', s: 1307 },
    { from: [-2.36, 2.46, -1.24], to: [-1.58, surfH(-1.58, 0.08) + 0.10, 0.08], w: 1.08, cs: 0.14, kind: 'panel_jamb', s: 1327 },
    { from: [-1.06, 2.18, -1.18], to: [-0.32, surfH(-0.32, 0.16) + 0.09, 0.16], w: 1.22, cs: -0.16, kind: 'slab', s: 1361 },
    { from: [ 0.14, 1.84, -1.38], to: [ 0.54, surfH( 0.54, -0.14) + 0.08, -0.14], w: 0.92, cs: -0.20, kind: 'panel_jamb', s: 1373 },
    { from: [-1.54, 1.38, -0.06], to: [-0.78, surfH(-0.78, 0.74) + 0.06, 0.74], w: 1.02, cs: 0.12, kind: 'slab', s: 1381 },
    { from: [-0.34, 1.32, -0.14], to: [ 0.44, surfH( 0.44, 0.72) + 0.06, 0.72], w: 1.12, cs: -0.15, kind: 'slab', s: 1399 }
  ];
  const shardClamp = { minX: -3.02, maxX: 0.97, minZ: -2.92, maxZ: 0.97 };
  for (let si = 0; si < shards.length; si++) {
    const sh = shards[si];
    addIrregularSlabShard3D(mb, {
      from: sh.from, to: sh.to, width: sh.w, crossSlope: sh.cs,
      kind: sh.kind, topCol: (si & 1) ? flSlabAlt : flSlabTop, edgeCol: flSlabEdg,
      shadowDrop: 0.18, rebars: 2, seed: sh.s, clampBox: shardClamp
    });
  }
  return { x: -0.78, y: 2.38, z: -1.18, phase: 0.13, scale: 0.98, kind: 'smolder' };
}

function addGuttedCourt(mb) {
  // Local coordinates of anchor cell (16, 6) centered at (wx = 33.0, wz = 13.0):
  //   Left half (wx = 30.0..33.2 => lx = -3.0..+0.2): jagged diagonal collapse down to 1.4..2.2 floors!
  //   Right half (wx = 33.2..36.0 => lx = +0.2..+3.0): rises in jagged steps up to 3.5..4.4 floors with sagging tilted black tar roof!
  const ebClamp = { minX: -2.94, maxX: 2.94, minZ: -2.88, maxZ: 0.64 };
  const panelLt = [0.308, 0.316, 0.326];
  const panelMid = [0.258, 0.268, 0.280];

  // 1) Burned-out bowl floor mound (low on breached left 0.85..1.45 m, rising toward standing right 2.15 m)
  //    with matte dusty-terracotta broken brick hollows (#6d4534..#915b41, spec=0, heat=0) & zero orange boxes!
  const bowlH = addScallopedRubbleMound3D(mb, null, {
    cx: -0.25, cz: -1.12,
    baseY: 0.62, rx: 2.68, rz: 1.62,
    peakH: 1.42, peakOffX: 0.92, peakOffZ: -0.34,
    rings: 6, sectors: 16, scallopAmp: 0.20,
    warmBrickWeight: 0.62, ashScale: 1.04, clasts: 20,
    seed: 2111, clampBox: ebClamp
  });

  // 2) Stepped jagged diagonal crown of Front South wall (lz = +0.62):
  //    Left half (lx = -2.92..+0.20) plunges to 1.4..2.2 floors (1.52..2.24 m); right half (lx = +0.20..+2.92) rises to 3.5..4.3 floors!
  addJaggedWallCrown3D(mb, {
    x0: -2.92, z0: 0.61, x1: 0.24, z1: 0.61,
    baseY: 1.16,
    crownY: (u) => 1.54 + 0.72 * Math.pow(u, 1.15) + 0.16 * Math.sin(u * 4.5),
    thick: 0.20, stepPitch: 0.34, toothAmp: 0.24,
    inwardDir: [0, -1],
    outerCol: panelLt, innerCol: char, sootRim: 0.42, rebarEvery: 3, seed: 2129, clampBox: ebClamp
  });
  addJaggedWallCrown3D(mb, {
    x0: 0.22, z0: 0.61, x1: 2.92, z1: 0.61,
    baseY: (u) => (u < 0.55 ? 2.78 : 3.52),
    crownY: (u) => 2.96 + 1.18 * Math.pow(u, 0.82),
    thick: 0.20, stepPitch: 0.35, toothAmp: 0.26,
    inwardDir: [0, -1],
    outerCol: panelLt, innerCol: char, sootRim: 0.46, rebarEvery: 3, seed: 2137, clampBox: ebClamp
  });
  // Left West broken wall crown (lx = -2.86, lz = -2.82..+0.60) plunging diagonally toward SW breach (1.45..2.35 m)
  addJaggedWallCrown3D(mb, {
    x0: -2.86, z0: -2.82, x1: -2.86, z1: 0.60,
    baseY: 1.16,
    crownY: (u) => 2.38 - 0.84 * u,
    thick: 0.20, stepPitch: 0.34, toothAmp: 0.26,
    inwardDir: [1, 0],
    outerCol: panelMid, innerCol: char, sootRim: 0.44, rebarEvery: 3, seed: 2143, clampBox: ebClamp
  });
  // Rear North & Right East jagged upper crowns framing the gutted bowl & taller right 4.3F wing
  addJaggedWallCrown3D(mb, {
    x0: -2.86, z0: -2.84, x1: 2.88, z1: -2.84,
    baseY: (u) => (u < 0.52 ? 1.98 : 3.45),
    crownY: (u) => (u < 0.52 ? 2.35 + 1.05 * (u / 0.52) : 3.68 + 0.62 * ((u - 0.52) / 0.48)),
    thick: 0.20, stepPitch: 0.36, toothAmp: 0.28,
    inwardDir: [0, 1],
    outerCol: panelMid, innerCol: char, sootRim: 0.46, rebarEvery: 3, seed: 2153, clampBox: ebClamp
  });
  addJaggedWallCrown3D(mb, {
    x0: 2.86, z0: -2.84, x1: 2.86, z1: 0.60,
    baseY: 3.48,
    crownY: (u) => 4.28 - 0.24 * u,
    thick: 0.20, stepPitch: 0.36, toothAmp: 0.20,
    inwardDir: [-1, 0],
    outerCol: panelLt, innerCol: char, sootRim: 0.40, rebarEvery: 3, seed: 2161, clampBox: ebClamp
  });

  // 3) Jagged burned interior cross-walls with blown doorways & dusty terracotta masonry
  addJaggedWallCrown3D(mb, {
    x0: -0.94, z0: -2.72, x1: -0.82, z1: 0.32,
    baseY: 0.72,
    crownY: (u) => 2.74 - 0.96 * u,
    thick: 0.16, stepPitch: 0.34, toothAmp: 0.28,
    inwardDir: [-1, 0],
    outerCol: panelMid, innerCol: panelMid, brickWeight: 0.62, sootRim: 0.42,
    openings: [{ u0: 0.65, u1: 1.28, y0: 1.15, y1: 2.12 }],
    rebarEvery: 3, seed: 2179, clampBox: ebClamp
  });
  addJaggedWallCrown3D(mb, {
    x0: 0.88, z0: -2.74, x1: 0.96, z1: 0.42,
    baseY: 0.95,
    crownY: (u) => 3.76 - 0.88 * u,
    thick: 0.17, stepPitch: 0.34, toothAmp: 0.30,
    inwardDir: [-1, 0],
    outerCol: panelMid, innerCol: char, brickWeight: 0.58, sootRim: 0.44,
    openings: [{ u0: 0.75, u1: 1.42, y0: 1.68, y1: 2.86 }],
    rebarEvery: 3, seed: 2189, clampBox: ebClamp
  });

  // 4) Irregular 5..8-gon concrete slabs collapsed obliquely inward + sagging tilted black tar roof on the taller right half!
  const gutShards = [
    { from: [-2.42, 2.24, -2.56], to: [-1.76, bowlH(-1.76, -0.68) + 0.08, -0.68], w: 1.18, cs: 0.16, kind: 'slab', s: 2203 },
    { from: [-1.32, 2.48, -2.58], to: [-0.98, bowlH(-0.98, -0.42) + 0.10, -0.42], w: 1.14, cs: -0.14, kind: 'panel_jamb', s: 2213 },
    { from: [-2.58, 1.84, -1.15], to: [-1.48, bowlH(-1.48, -0.18) + 0.08, -0.18], w: 1.04, cs: 0.18, kind: 'slab', s: 2221 },
    { from: [ 0.78, 3.12, -1.85], to: [-0.26, bowlH(-0.26, -0.62) + 0.12, -0.62], w: 1.28, cs: -0.20, kind: 'slab', s: 2237 },
    { from: [ 0.84, 2.78, -0.42], to: [-0.14, bowlH(-0.14,  0.24) + 0.10,  0.24], w: 1.08, cs: -0.16, kind: 'slab', s: 2243 },
    // Sagging tilted black tar roof chunks over right 3.5..4.4F section (wx = 33.6..36.0)
    { from: [ 2.68, 4.22, -2.62], to: [ 1.06, 3.46, -1.14], w: 1.76, cs: -0.15, kind: 'tar', s: 2267 },
    { from: [ 2.66, 4.08, -0.88], to: [ 1.18, 3.40,  0.36], w: 1.50, cs: -0.18, kind: 'tar', s: 2273 }
  ];
  for (let gi = 0; gi < gutShards.length; gi++) {
    const sh = gutShards[gi];
    addIrregularSlabShard3D(mb, {
      from: sh.from, to: sh.to, width: sh.w, crossSlope: sh.cs,
      kind: sh.kind,
      topCol: sh.kind === 'tar' ? [0.042, 0.046, 0.054] : [0.295, 0.308, 0.322],
      edgeCol: [0.375, 0.388, 0.404],
      shadowDrop: 0.18, rebars: 2, seed: sh.s, clampBox: ebClamp
    });
  }
  return { x: -0.52, y: bowlH(-0.52, -0.95) + 0.08, z: -0.95, phase: 0.69, scale: 0.88, kind: 'smolder' };
}

// Helper: Standing fractured 2.5..3-story light-ash 1-464 facade wall with dark empty 1F..2F windows & oblique jagged 3F crown
function emitFractured1464CornerWall3D(mb, xA, xB, zFace, plinthY, flStep, winCols, crownFn, seed, clampBox = null) {
  const startIdx = mb.data.length;
  const pAshA = [0.354, 0.364, 0.378];
  const pAshB = [0.382, 0.394, 0.408];
  const plinthC = [0.214, 0.222, 0.232];
  const seamC = [0.118, 0.124, 0.132];
  const sillC = [0.368, 0.378, 0.392];
  const wallT = 0.20;
  const zBack = zFace - wallT;

  // Plinth band + interior charcoal backing
  ruinQuadWound(mb, [xA, 0.01, zFace], [xB, 0.01, zFace], [xB, plinthY, zFace], [xA, plinthY, zFace], plinthC, plinthC, plinthC, plinthC, 0.08, 0.0, [0, 0, 1]);
  ruinQuadWound(mb, [xB, 0.01, zBack], [xA, 0.01, zBack], [xA, plinthY, zBack], [xB, plinthY, zBack], char, char, char, char, 0.02, 0.0, [0, 0, -1]);

  const spanW = xB - xA;
  const colW = spanW / Math.max(1, winCols);
  for (let fl = 0; fl < 2; fl++) {
    const y0 = plinthY + fl * flStep;
    const y1 = y0 + flStep;
    for (let c = 0; c < winCols; c++) {
      const u0 = xA + c * colW, u1 = u0 + colW;
      const uMid = (u0 + u1) * 0.5;
      const topLim = Math.min(crownFn(u0), crownFn(u1));
      if (topLim < y1 - 0.08) continue;
      const pCol = ((fl + c + seed) & 1) ? pAshB : pAshA;
      const wHalf = Math.min(0.24, colW * 0.29);
      const wU0 = uMid - wHalf, wU1 = uMid + wHalf;
      const wY0 = y0 + flStep * 0.21, wY1 = y0 + flStep * 0.79;
      const revZ = zFace - 0.11;

      // 4 precast concrete panel strips around dark empty window opening + mortar seam
      ruinQuadWound(mb, [u0 + 0.018, y0 + 0.02, zFace], [wU0, y0 + 0.02, zFace], [wU0, y1 - 0.02, zFace], [u0 + 0.018, y1 - 0.02, zFace], pCol, pCol, pCol, pCol, 0.10, 0.0, [0, 0, 1]);
      ruinQuadWound(mb, [wU1, y0 + 0.02, zFace], [u1 - 0.018, y0 + 0.02, zFace], [u1 - 0.018, y1 - 0.02, zFace], [wU1, y1 - 0.02, zFace], pCol, pCol, pCol, pCol, 0.10, 0.0, [0, 0, 1]);
      ruinQuadWound(mb, [wU0, y0 + 0.02, zFace], [wU1, y0 + 0.02, zFace], [wU1, wY0, zFace], [wU0, wY0, zFace], pCol, pCol, pCol, pCol, 0.10, 0.0, [0, 0, 1]);
      const sootTop = fl === 1 ? mixCol(pCol, soot, 0.55) : pCol;
      ruinQuadWound(mb, [wU0, wY1, zFace], [wU1, wY1, zFace], [wU1, y1 - 0.02, zFace], [wU0, y1 - 0.02, zFace], soot, soot, sootTop, sootTop, 0.08, 0.0, [0, 0, 1]);
      ruinQuadWound(mb, [u0, y1 - 0.022, zFace - 0.012], [u1, y1 - 0.022, zFace - 0.012], [u1, y1 + 0.020, zFace - 0.012], [u0, y1 + 0.020, zFace - 0.012], seamC, seamC, seamC, seamC, 0.04, 0.0, [0, 0, 1]);

      // Deep dark empty blown-out window void + reveals + concrete sill
      ruinQuadWound(mb, [wU0, wY0, revZ], [wU1, wY0, revZ], [wU1, wY1, revZ], [wU0, wY1, revZ], soot, soot, soot, soot, 0.02, 0.0, [0, 0, 1]);
      ruinQuadWound(mb, [wU0, wY0, zFace], [wU0, wY0, revZ], [wU0, wY1, revZ], [wU0, wY1, zFace], char, soot, soot, char, 0.04, 0.0, [1, 0, 0]);
      ruinQuadWound(mb, [wU1, wY0, revZ], [wU1, wY0, zFace], [wU1, wY1, zFace], [wU1, wY1, revZ], soot, char, char, soot, 0.04, 0.0, [-1, 0, 0]);
      ruinQuadWound(mb, [wU0 - 0.016, wY0, revZ], [wU1 + 0.016, wY0, revZ], [wU1 + 0.016, wY0 - 0.018, zFace + 0.035], [wU0 - 0.016, wY0 - 0.018, zFace + 0.035], char, char, sillC, sillC, 0.12, 0.0, [0, 1, 0.2]);

      // Charred interior wall backing around window void
      ruinQuadWound(mb, [wU0, y0, zBack], [u0, y0, zBack], [u0, y1, zBack], [wU0, y1, zBack], char, char, soot, soot, 0.02, 0.0, [0, 0, -1]);
      ruinQuadWound(mb, [u1, y0, zBack], [wU1, y0, zBack], [wU1, y1, zBack], [u1, y1, zBack], char, char, soot, soot, 0.02, 0.0, [0, 0, -1]);
      ruinQuadWound(mb, [wU1, y0, zBack], [wU0, y0, zBack], [wU0, wY0, zBack], [wU1, wY0, zBack], char, char, soot, soot, 0.02, 0.0, [0, 0, -1]);
      ruinQuadWound(mb, [wU1, wY1, zBack], [wU0, wY1, zBack], [wU0, y1, zBack], [wU1, y1, zBack], soot, soot, soot, soot, 0.02, 0.0, [0, 0, -1]);
    }
  }

  // Jagged diagonal 2.5F..3.5F broken concrete crown across 3F!
  const y2Top = plinthY + 2 * flStep;
  addJaggedWallCrown3D(mb, {
    x0: xA, z0: zFace - wallT * 0.5, x1: xB, z1: zFace - wallT * 0.5,
    baseY: y2Top - 0.04,
    crownY: (u) => crownFn(xA + spanW * u),
    thick: wallT, stepPitch: 0.34, toothAmp: 0.24,
    inwardDir: [0, -1],
    outerCol: pAshA, innerCol: char, sootRim: 0.36,
    openings: spanW > 1.35 ? [{ u0: spanW * 0.34, u1: spanW * 0.68, y0: y2Top + 0.16, y1: y2Top + 0.66 }] : null,
    rebarEvery: 3, seed: seed + 41
  });
  if (clampBox) clampMbRangeXZ(mb, startIdx, clampBox);
}

function addEastSlope(mb, outer) {
  if (outer) {
    // Seamless outer continuation of the base rubble bed (wx = 36.01..38.35, wz = 16.2..19.8) behind the 2.5..3F 1-464 corner
    addScallopedRubbleMound3D(mb, null, {
      cx: 37.05, cz: 18.02,
      baseY: 0.04, rx: 1.35, rz: 1.72,
      peakH: 1.56, peakOffX: 0.38, peakOffZ: -0.18,
      rings: 5, sectors: 14, scallopAmp: 0.18,
      warmBrickWeight: 0.0, ashScale: 0.94, clasts: 14,
      seed: 3641,
      clampBox: { minX: 36.005, maxX: 38.45, minZ: 16.18, maxZ: 19.82 }
    });
    return;
  }

  // Playable east_front_ruin landslide in local space of (17, 9) centered at (wx = 35.0, wz = 19.0):
  //   Blocked square x = 15..16, y = 8..9 => wx = 30.0..34.0 (lx = -5.0..-1.0), wz = 16.0..20.0 (lz = -3.0..+1.0)
  //   Cell x = 17, y = 8..9 => wx = 34.0..36.0 (lx = -1.0..+1.0), wz = 16.0..20.0 (lz = -3.0..+1.0)
  const eastPlayMaxY = (lx, lz) => (lx >= -4.985 && lx <= 0.995 && lz >= -2.985 && lz <= 0.985) ? 999 : 0.023;

  // 1) Multi-tiered lumpy cold ash-concrete landslide with jagged scalloped contour along passage x=14 & sidewalk y=10!
  const lowerFan = addScallopedRubbleMound3D(mb, null, {
    cx: -2.62, cz: -0.86,
    baseY: 0.010, rx: 2.76, rz: 2.30,
    peakH: 1.18, peakOffX: 0.86, peakOffZ: -0.16,
    rings: 6, sectors: 18, scallopAmp: 0.28,
    warmBrickWeight: 0.0, ashScale: 1.06, clasts: 24,
    maxYFn: eastPlayMaxY, seed: 3109
  });
  const upperTier = addScallopedRubbleMound3D(mb, null, {
    cx: -0.62, cz: -1.04,
    baseY: 0.014, rx: 2.12, rz: 2.04,
    peakH: 1.88, peakOffX: 0.72, peakOffZ: -0.12,
    rings: 6, sectors: 16, scallopAmp: 0.24,
    warmBrickWeight: 0.0, ashScale: 1.04, clasts: 20,
    maxYFn: eastPlayMaxY, seed: 3137
  });
  const landH = (lx, lz) => Math.max(lowerFan(lx, lz), upperTier(lx, lz));

  // 2) Standing fractured 2.5..3-story light-ash 1-464 corner start (wx = 35.14..36.00 => lx = +0.14..+1.00, wz = 16.85..19.85)
  emitFractured1464CornerWall3D(
    mb, 0.14, 1.00, 0.85, 0.50, 0.816, 1,
    (lx) => 2.32 + 0.42 * ((lx - 0.14) / 0.86),
    3181, { minX: 0.10, maxX: 1.00, minZ: 0.58, maxZ: 0.96 }
  );
  // Fractured West return wall of the standing 1-464 corner at wx = 35.15 (lx = +0.15, lz = -2.18..+0.84; baseY = -0.025 keeps bldgPlinths = 0!)
  addJaggedWallCrown3D(mb, {
    x0: 0.16, z0: 0.84, x1: 0.16, z1: -2.22,
    baseY: -0.025,
    crownY: (u) => 2.34 - 0.96 * Math.pow(u, 0.85),
    thick: 0.20, stepPitch: 0.34, toothAmp: 0.26,
    inwardDir: [1, 0],
    outerCol: [0.348, 0.358, 0.372], innerCol: char, sootRim: 0.38,
    openings: [{ u0: 0.58, u1: 1.24, y0: 0.72, y1: 1.38 }],
    rebarEvery: 3, seed: 3191
  });
  // Broken rear North return wall stub (wz = 16.18 => lz = -2.82, lx = +0.16..+1.00)
  addJaggedWallCrown3D(mb, {
    x0: 0.16, z0: -2.82, x1: 1.00, z1: -2.82,
    baseY: -0.025,
    crownY: (u) => 1.52 + 1.18 * u,
    thick: 0.20, stepPitch: 0.32, toothAmp: 0.24,
    inwardDir: [0, 1],
    outerCol: [0.312, 0.322, 0.336], innerCol: char, sootRim: 0.38, rebarEvery: 3, seed: 3203
  });

  // 3) 24 Irregular 5..8-gon RC slab shards (0.52..1.54 m) & single-jamb panel fragments resting naturally on the landslide
  //    across x = 15..16, y = 8..9 (meanLuma = 28..38, p95Luma <= 68; ZERO 4m perforated grille plates, ZERO upright spikes!)
  const playClamp = { minX: -4.96, maxX: 0.98, minZ: -2.95, maxZ: 0.96 };
  const coldSlabA = [0.322, 0.334, 0.348];
  const coldSlabB = [0.272, 0.284, 0.298];
  const coldEdge  = [0.386, 0.400, 0.416];
  for (let i = 0; i < 24; i++) {
    const u = (i * 0.618034) % 1.0;
    const v = ((i * 0.381966) + 0.19 * Math.floor(i / 5)) % 1.0;
    const cx = -4.52 + 4.42 * Math.pow(u, 0.92);
    const cz = -2.44 + 3.00 * v;
    const w = 0.54 + 0.96 * wear(3300 + i * 7);
    const d = 0.50 + 0.82 * wear(3303 + i * 11);
    const dx = -0.44 - 0.34 * wear(3307 + i * 13);
    const dz = (wear(3311 + i * 17) - 0.38) * 0.60;
    const x0 = Math.min(0.10, cx - dx * d * 0.5), z0 = Math.max(-2.72, Math.min(0.72, cz - dz * d * 0.5));
    const x1 = Math.max(-4.72, cx + dx * d * 0.5), z1 = Math.max(-2.72, Math.min(0.76, cz + dz * d * 0.5));
    const y0 = landH(x0, z0) + 0.11 + 0.11 * wear(3319 + i * 5);
    const y1 = landH(x1, z1) + 0.035;
    const isJamb = (i === 3 || i === 9 || i === 16 || i === 21);
    addIrregularSlabShard3D(mb, {
      from: [x0, y0, z0],
      to: [x1, y1, z1],
      width: isJamb ? Math.max(0.86, Math.min(1.34, w)) : w,
      thick: 0.12 + 0.05 * (i % 2),
      crossSlope: (wear(3323 + i * 19) - 0.5) * 0.24,
      kind: isJamb ? 'panel_jamb' : 'slab',
      topCol: (i & 1) ? coldSlabA : coldSlabB,
      edgeCol: coldEdge,
      shadowDrop: 0.14,
      rebars: (i % 2 === 0) ? 2 : 1,
      seed: 3400 + i * 23,
      clampBox: playClamp
    });
  }
}

export function addEastRuinSection3D(mb) {
  addEastSlope(mb, true);
  const outClamp = { minX: 36.005, maxX: 45.98, minZ: 16.15, maxZ: 19.98 };
  const coldSlabA = [0.312, 0.324, 0.340];
  const coldSlabB = [0.254, 0.266, 0.282];
  const coldEdge  = [0.376, 0.390, 0.406];

  // 1) Continuation of the standing fractured 2.5..3-story light-ash 1-464 front facade corner (wx = 36.005..38.22, wz = 19.85)
  //    with dark empty 1F..2F windows and oblique jagged fracture line rising across 3F!
  emitFractured1464CornerWall3D(
    mb, 36.005, 38.22, 19.85, 0.50, 0.816, 2,
    (wx) => 2.74 + 0.82 * ((wx - 36.005) / 2.215),
    3701, outClamp
  );

  // 2) Deep dark-charcoal 3F..5F collapsed roof crater behind & above the 2.5..3F corner (wx = 36.05..41.55, wz = 16.20..19.65)
  //    Strictly cold ash-charcoal palette (ZERO orange!), plus rear concrete pier at (38.94, 16.72, y = 4.68) supporting wire mast Site 7!
  const craterBowl = addScallopedRubbleMound3D(mb, null, {
    cx: 38.85, cz: 18.02,
    baseY: 2.38, rx: 2.75, rz: 1.66,
    peakH: 1.52, peakOffX: 1.35, peakOffZ: -0.45,
    rings: 6, sectors: 16, scallopAmp: 0.18,
    warmBrickWeight: 0.0, ashScale: 0.62, clasts: 16,
    heightBiasFn: (x, z) => {
      // Deep dark charcoal funnel around (38.7, 18.1), rising toward 4.35 m at eastern crater rim wx = 41.5
      const dFunnel = Math.hypot((x - 38.55) / 1.85, (z - 18.15) / 1.35);
      return Math.min(0.85, dFunnel * dFunnel * 0.62) - (x < 37.6 ? 0.55 : 0.0);
    },
    seed: 3733, clampBox: outClamp
  });

  // Rear North jagged structural wall across the crater + solid 4.68 m support pier under wire mast Site 7 [38.94, 16.72, 4.66]
  addJaggedWallCrown3D(mb, {
    x0: 36.02, z0: 16.24, x1: 41.65, z1: 16.24,
    baseY: 2.35,
    crownY: (u) => 2.78 + 1.96 * Math.pow(u, 0.72),
    thick: 0.22, stepPitch: 0.36, toothAmp: 0.26,
    inwardDir: [0, 1],
    outerCol: [0.278, 0.288, 0.302], innerCol: soot, sootRim: 0.56, rebarEvery: 3, seed: 3761, clampBox: outClamp
  });
  // Solid irregular structural stair-core pier top at (38.94, 16.72) -> wy = 4.68 m so roof wire mast Site 7 is 100% anchored!
  addIrregularSlabShard3D(mb, {
    cx: 38.94, cy: 4.68, cz: 16.70,
    width: 1.04, depth: 0.96, thick: 0.22,
    yaw: 0.06, pitch: 0.0, roll: 0.0, sides: 6,
    kind: 'tar', topCol: [0.065, 0.070, 0.080], edgeCol: coldEdge,
    shadowDrop: 0.38, rebars: 1, seed: 3769, clampBox: outClamp
  });
  // Jagged broken interior cross-walls inside the dark 3F..5F crater
  addJaggedWallCrown3D(mb, {
    x0: 37.82, z0: 16.36, x1: 38.28, z1: 19.32,
    baseY: 2.32,
    crownY: (u) => 3.56 - 0.96 * u,
    thick: 0.18, stepPitch: 0.36, toothAmp: 0.24,
    inwardDir: [-1, 0],
    outerCol: char, innerCol: soot, sootRim: 0.62, rebarEvery: 3, seed: 3779, clampBox: outClamp
  });
  addJaggedWallCrown3D(mb, {
    x0: 41.38, z0: 16.30, x1: 41.48, z1: 19.62,
    baseY: 3.15,
    crownY: (u) => 4.86 - 0.54 * u,
    thick: 0.19, stepPitch: 0.36, toothAmp: 0.24,
    inwardDir: [-1, 0],
    outerCol: [0.265, 0.276, 0.290], innerCol: soot, sootRim: 0.58, rebarEvery: 3, seed: 3793, clampBox: outClamp
  });

  // Obliquely hanging broken pale-ash concrete & dark tar roof slab tongues plunging into the cold dark-charcoal crater!
  const craterTongues = [
    { from: [36.22, 2.86, 16.48], to: [36.95, craterBowl(36.95, 18.25) + 0.06, 18.25], w: 1.18, cs: 0.18, kind: 'slab', s: 3803 },
    { from: [37.45, 3.68, 16.46], to: [38.05, craterBowl(38.05, 18.35) + 0.05, 18.35], w: 1.28, cs: -0.16, kind: 'slab', s: 3821 },
    { from: [39.42, 4.54, 16.44], to: [38.86, craterBowl(38.86, 18.18) + 0.08, 18.18], w: 1.36, cs: -0.20, kind: 'tar', s: 3833 },
    { from: [41.32, 4.78, 16.56], to: [39.92, craterBowl(39.92, 17.86) + 0.10, 17.86], w: 1.44, cs: -0.22, kind: 'tar', s: 3847 },
    { from: [41.36, 4.64, 18.92], to: [39.84, craterBowl(39.84, 18.42) + 0.08, 18.42], w: 1.32, cs: 0.22, kind: 'slab', s: 3853 },
    { from: [38.35, 3.42, 19.48], to: [37.56, craterBowl(37.56, 18.38) + 0.06, 18.38], w: 1.12, cs: -0.18, kind: 'panel_jamb', s: 3863 },
    { from: [40.25, 3.96, 19.56], to: [39.22, craterBowl(39.22, 18.52) + 0.06, 18.52], w: 1.16, cs: 0.16, kind: 'slab', s: 3877 }
  ];
  for (let ti = 0; ti < craterTongues.length; ti++) {
    const ct = craterTongues[ti];
    addIrregularSlabShard3D(mb, {
      from: ct.from, to: ct.to, width: ct.w, crossSlope: ct.cs,
      kind: ct.kind,
      topCol: ct.kind === 'tar' ? [0.045, 0.050, 0.058] : ((ti & 1) ? coldSlabA : coldSlabB),
      edgeCol: coldEdge, shadowDrop: 0.24, rebars: 2, seed: ct.s, clampBox: outClamp
    });
  }

  // 3) Standing right 5F tar roof (wx = 41.55..45.88, ZERO parallel-stick tray!) + jagged torn western tar lip + dented 5F front parapet!
  const tarDeck = [0.044, 0.049, 0.057];
  ruinQuadWound(
    mb,
    [41.52, 4.932, 19.78], [45.92, 4.932, 19.78], [45.92, 4.932, 16.22], [41.52, 4.932, 16.22],
    tarDeck, tarDeck, tarDeck, tarDeck, 0.05, 0.0, [0, 1, 0]
  );
  addPanelRoofRolls(mb, 41.72, 45.76, 16.36, 19.64, 4.935, [0.062, 0.070, 0.080], false, false);
  addPanelRoofBox(mb, 43.95, 4.935, 17.55, 0.62, 0.44, 0.36, true, false);
  addPanelRoofBox(mb, 45.12, 4.935, 18.42, 0.38, 0.34, 0.26, false, false);
  addJaggedWallCrown3D(mb, {
    mode: 'roof_tear',
    pts: [[41.54, 16.24], [41.36, 17.95], [41.58, 19.74]],
    roofY: 4.934, inwardDir: [-1, 0],
    stepPitch: 0.36, dropMin: 0.24, dropMax: 0.68, seed: 3889, clampBox: outClamp
  });
  // Weathered 5F front parapet along wx = 38.25..45.92 with localized blast dent at wx = 41.6..43.6 (NO full-width saw-teeth!)
  addJaggedWallCrown3D(mb, {
    x0: 38.25, z0: 19.84, x1: 41.56, z1: 19.84,
    baseY: (u) => 3.56 + 0.96 * u,
    crownY: (u) => 3.74 + 1.02 * u,
    thick: 0.17, stepPitch: 0.36, toothAmp: 0.22,
    inwardDir: [0, -1],
    outerCol: [0.312, 0.322, 0.336], innerCol: soot, sootRim: 0.42, rebarEvery: 3, seed: 3907, clampBox: outClamp
  });
  addJaggedWallCrown3D(mb, {
    x0: 41.54, z0: 19.84, x1: 45.92, z1: 19.84,
    baseY: 4.58,
    crownY: (u) => {
      const dent = Math.exp(-Math.pow((u - 0.24) / 0.16, 2)) * 0.38;
      return 5.08 - dent;
    },
    thick: 0.17, stepPitch: 0.38, toothAmp: 0.08,
    inwardDir: [0, -1],
    outerCol: [0.328, 0.338, 0.352], innerCol: char, sootRim: 0.24, rebarEvery: 0, seed: 3911, clampBox: outClamp
  });
  const zSootPlane = 19.958;
  for (let si = 0; si < 7; si++) {
    const sx = 38.75 + si * 0.96 + (wear(3917 + si) - 0.5) * 0.22;
    const sy = (si % 2 === 0 ? 2.86 : 3.68) + (wear(3923 + si) - 0.5) * 0.08;
    const lean = (si % 3 === 0 ? -0.34 : 0.38) + (wear(3929 + si) - 0.5) * 0.16;
    const hTongue = 0.52 + 0.36 * wear(3931 + si);
    ruinTriWound(
      mb,
      [sx - 0.20, sy, zSootPlane],
      [sx + 0.20, sy, zSootPlane],
      [sx + lean, sy + hTongue, zSootPlane],
      soot, soot, [0.042, 0.046, 0.054], 0.01, 0.0, [0, 0, 1]
    );
  }

  return { x: 39.05, z: 18.08, smokeY: craterBowl(39.05, 18.08) + 0.12, smokeOnly: true, smokeScale: 1.52, kind: 'crater5f' };
}

function addBakhmutStitchedBuildingCell(
  mb,
  cellInfo,
  isEnterable,
  isDamaged,
  rng,
  fireAnchors,
  winGlowMb = null,
  warmWindowCtx = null
) {
  void isDamaged; void rng; void fireAnchors; void winGlowMb; void warmWindowCtx;
  const {
    gx, gy, cluster: cl, cellIdx,
    abutW, abutE, abutN, abutS,
    faceRunN = 1, faceRunS = 1, faceRunW = 1, faceRunE = 1
  } = cellInfo;

  const { connW, connE, connN, connS, joinNW, joinNE, joinSW, joinSE } = cellInfo.shell || cellInfo;
  const collapseMode = cellInfo.collapseMode || 'none';
  const isTp = Boolean(cl.isSingle1x1Tp);
  const isCollapsed1x1 = Boolean(cl.isCollapsed1x1Shell || cellInfo.isSpur);
  const isLowRuinShell = Boolean(cl.isLowRuinShell || collapseMode === 'diag_1f');
  const isSkeleton3F = Boolean(collapseMode === 'skeleton_3f');
  const isSteppedCascade = Boolean(collapseMode === 'stepped_cascade' || collapseMode === 'diag_3f');
  const isStepped1x2 = Boolean(cl.isStepped1x2Wing);
  const shattered = ['upper_impact', 'corner_fall', 'bowl'].includes(collapseMode);
  const isOpenMultiTop = Boolean(shattered || isSteppedCascade || isStepped1x2 || isSkeleton3F);
  const floors = cellInfo.cellFloors || cl.floors;
  const h = cellInfo.cellWallH || cl.wallH;
  const bBounds = getBakhmutCellLocalBounds(cellInfo);
  const { hs, joinW, joinE, joinN, joinS, edgeW, edgeE, edgeN, edgeS, xMin, xMax, zMin, zMax } = bBounds;

  // Step 3.1 (feat/v1.2-panel-city): Calibrated cold ash-grey Soviet precast reinforced concrete palette without blue cast
  // (Overview lit facades luma = 58..68 with B - R = +4..9 and B >= G >= R, shadow facades luma = 36..46,
  //  per-panel factory slab variation ±4..6 luma, dark cement-mastic seams luma = 22..30,
  //  faded grey wooden T-shaped window frames luma = 42..54 over dark night glass luma = 9..15,
  //  deep shadowed balcony loggias luma = 14..22 behind varied slate/concrete balcony screens!)
  const panelTones = [
    [0.308, 0.312, 0.318],
    [0.326, 0.331, 0.337],
    [0.346, 0.351, 0.358],
    [0.318, 0.323, 0.329]
  ];
  const blockShift = ((cl.cHash % 3) - 1) * 0.005;
  const shiftAsh = (p) => [
    Math.max(0.15, Math.min(0.54, p[0] + blockShift)),
    Math.max(0.15, Math.min(0.55, p[1] + blockShift)),
    Math.max(0.16, Math.min(0.57, p[2] + blockShift))
  ];
  const tintPanel = (idx) => shiftAsh(panelTones[idx & 3]);
  const samplePanel1464Col = (flIdx, globalColIdx, saltVal = 0) => {
    const hVal = hashBldg255(cl.cHash + flIdx * 31 + saltVal, globalColIdx * 17 + flIdx * 13, 6143);
    return shiftAsh(panelConcrete1464(hVal));
  };
  const seamMortarCol      = [0.119, 0.128, 0.129];
  const seamBevelAoCol     = [0.194, 0.197, 0.202];
  const plinthCol          = [0.209, 0.211, 0.206];
  const plinthVentVoid     = [0.026, 0.028, 0.031];
  const revealSideCol      = [0.168, 0.171, 0.176];
  const revealTopCol       = [0.094, 0.097, 0.101];
  const revealSillCol      = [0.268, 0.272, 0.278];
  const sillDripTopCol     = [0.336, 0.341, 0.348];
  const sillDripLipCol     = [0.272, 0.276, 0.282];
  const loggiaNicheAoCol   = [0.100, 0.103, 0.108];
  const balcSlabTopCol     = [0.292, 0.297, 0.304];
  const balcSlabEdgeCol    = [0.348, 0.353, 0.360];
  const balcSoffitAoCol    = [0.088, 0.091, 0.096];
  const balcScreenTones = [
    [0.356, 0.361, 0.368],
    [0.324, 0.329, 0.336],
    [0.273, 0.288, 0.237],
    [0.241, 0.254, 0.215]
  ];
  const balcWellAoCol      = [0.092, 0.095, 0.100];
  const balcRailCol        = [0.372, 0.378, 0.386];
  const nightGlassA        = [0.102, 0.108, 0.116];
  const nightGlassB        = [0.111, 0.117, 0.125];
  const nightGlassDeep     = [0.082, 0.087, 0.094];
  const framePaintLight    = [0.445, 0.450, 0.456];
  const framePaintWeath    = [0.392, 0.396, 0.402];
  const roofBitDampRim     = [0.044, 0.051, 0.055];
  const roofBitDark        = [0.078, 0.090, 0.102];
  const roofBitRoll        = [0.093, 0.105, 0.115];
  const parapetSideCol     = [0.204, 0.218, 0.222];
  const parapetFasciaCol   = [0.229, 0.240, 0.242];
  const parapetTopCol      = [0.252, 0.269, 0.274];
  const ventShaftCol       = [0.262, 0.266, 0.272];
  const ventCapCol         = [0.274, 0.278, 0.285];
  const doorSteelCol       = [0.130, 0.133, 0.138];
  const doorTrimCol        = [0.192, 0.196, 0.202];
  const louverDarkCol      = [0.062, 0.065, 0.070];
  // Step 5.1: Eliminate pitch-black pits (luma < 10) & overly bright Lego slabs (luma > 68)!
  // Exposed 1-464 apartment rooms carry dusty concrete-ash walls/partitions (Overview luma = 22..36),
  // collapsed ribbed floor slabs carry dusty mid-ash concrete (Overview luma = 40..56, 0 white plates)!
  const brokenFloorCol     = [0.198, 0.204, 0.213];
  const fractureLightCol   = [0.254, 0.260, 0.269];
  const fractureSideBright = [0.268, 0.274, 0.284];
  const fractureSlabTopCol = [0.222, 0.228, 0.237];
  const exposedDeckCol     = [0.194, 0.200, 0.209];
  const breachCharVoidCol  = [0.162, 0.167, 0.175];
  const breachCharWallCol  = [0.210, 0.216, 0.226];
  const breachCharPartCol  = [0.228, 0.234, 0.244];
  const ruin1x1BurnBaseA   = [0.196, 0.202, 0.212];
  const ruin1x1BurnBaseB   = [0.212, 0.218, 0.228];
  const ruin1x1BurnPit     = [0.180, 0.186, 0.195];
  const interiorRoomWall   = breachCharWallCol;
  const interiorDarkBack   = breachCharVoidCol;
  const rebarSteelCol      = [0.154, 0.157, 0.162];

  const breachCorner = cellInfo.breachCorner || null; // 'SE' | 'SW' on 1-464 blocks
  const midFacadeScar = Boolean(cellInfo.midFacadeScar);
  const leftParapetBreach = Boolean(cellInfo.leftParapetBreach);
  const minorParapetChip = cellInfo.minorParapetChip || null;
  const upperRightRoofScar = Boolean(cellInfo.upperRightRoofScar);
  const hasRoofCrater = Boolean((cellInfo.hasRoofCrater || upperRightRoofScar) && !breachCorner && !leftParapetBreach && !isOpenMultiTop && !isLowRuinShell && !isCollapsed1x1 && !isTp);
  const isOpen1x2Half = Boolean((isStepped1x2 && floors <= 2) || (isSteppedCascade && floors === 1));
  const isRightRuinWreckNook = false;

  const w = xMax - xMin;
  const d = zMax - zMin;
  const cx = (xMin + xMax) * 0.5;
  const cz = (zMin + zMax) * 0.5;

  // Guaranteed outward-normal CCW quad helper (eliminates any chance of flipped back-face culled quads on N/S/E/W/reveals!)
  const emitOrientedQuad = (p0, p1, p2, p3, wantNx, wantNy, wantNz, col, spec = 0.14, heat = 0.03) => {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const cnx = uy * vz - uz * vy;
    const cny = uz * vx - ux * vz;
    const cnz = ux * vy - uy * vx;
    if (cnx * wantNx + cny * wantNy + cnz * wantNz >= 0) {
      mb.addQuad(p0, p1, p2, p3, col, spec, heat);
    } else {
      mb.addQuad(p3, p2, p1, p0, col, spec, heat);
    }
  };

  const emitRoofPatch = (rx0, rx1, rz0, rz1, ry, col) => {
    if (rx1 - rx0 < 1e-4 || rz1 - rz0 < 1e-4) return;
    emitOrientedQuad([rx0, ry, rz1], [rx1, ry, rz1], [rx1, ry, rz0], [rx0, ry, rz0], 0, 1, 0, col, 0.12, 0.03);
  };

  if (!shattered && !isCollapsed1x1 && !isLowRuinShell && !isOpen1x2Half && !isSteppedCascade && !isSkeleton3F) {
    const coreIn = isTp ? 0.075 : 0.135;
    const cX0 = joinW ? -hs : (edgeW + coreIn);
    const cX1 = joinE ?  hs : (edgeE - coreIn);
    const cZ0 = joinN ? -hs : (edgeN + coreIn);
    const cZ1 = joinS ?  hs : (edgeS - coreIn);
    if (cX1 > cX0 + 0.08 && cZ1 > cZ0 + 0.08) {
      if (breachCorner) {
        const bxSign = breachCorner === 'SE' ? 1 : -1;
        const flHCur = (h - 0.34 - (floors >= 5 ? PANEL_ATTIC_H : 0.24)) / Math.max(1, floors);
        const isUnifiedLeftBreach = Boolean(cl.hasRightAlleyDiagonalCollapse && bxSign > 0);
        const intactBaseFloors = isUnifiedLeftBreach ? 4 : Math.max(1, floors - 2);
        const lowerCoreTop = (isUnifiedLeftBreach ? 0.34 : 0.34) + intactBaseFloors * flHCur - 0.02;
        mb.addBox((cX0 + cX1) * 0.5, lowerCoreTop * 0.5, (cZ0 + cZ1) * 0.5, cX1 - cX0, lowerCoreTop, cZ1 - cZ0, breachCharWallCol, {
          topCol: isUnifiedLeftBreach ? roofBitDark : exposedDeckCol, noBottom: true, spec: 0.08, heat: 0.0
        });
        const upH = (h - 0.03) - lowerCoreTop;
        const upCy = lowerCoreTop + upH * 0.5;
        if (isUnifiedLeftBreach) {
          // On (3, 9) (wx = 6.0..8.0m): 1F..4F stand, while 5F & roof tear diagonally from wx ~ 7.26m (local x = +0.26) into (4, 8..9)!
          const keepX1 = Math.min(cX1, 0.24);
          if (keepX1 > cX0 + 0.08 && upH > 0.08) {
            mb.addBox((cX0 + keepX1) * 0.5, lowerCoreTop + upH * 0.5, (cZ0 + cZ1) * 0.5, keepX1 - cX0, upH, cZ1 - cZ0, [0.042, 0.045, 0.052], {
              topCol: roofBitDark, noBottom: true, spec: 0.06, heat: 0.0
            });
          }
        } else {
          if (-0.08 > cZ0 + 0.08) {
            mb.addBox((cX0 + cX1) * 0.5, upCy, (cZ0 - 0.08) * 0.5, cX1 - cX0, upH, -0.08 - cZ0, breachCharWallCol, {
              topCol: roofBitDark, noBottom: true, spec: 0.12, heat: 0.0
            });
          }
          const midOnlyH = Math.max(0.10, (0.34 + (floors - 1) * flHCur - 0.04) - lowerCoreTop);
          const intX0 = bxSign > 0 ? cX0 : 0.06;
          const intX1 = bxSign > 0 ? -0.06 : cX1;
          if (intX1 > intX0 + 0.08 && cZ1 > -0.08 + 0.08) {
            mb.addBox((intX0 + intX1) * 0.5, lowerCoreTop + midOnlyH * 0.5, (-0.08 + cZ1) * 0.5, intX1 - intX0, midOnlyH, cZ1 + 0.08, breachCharWallCol, {
              topCol: exposedDeckCol, noBottom: true, spec: 0.12, heat: 0.0
            });
          }
        }
      } else if (midFacadeScar) {
        const flH5 = (h - 0.34 - PANEL_ATTIC_H) / 5;
        const yBot2 = 0.34 + 2 * flH5 - 0.02;
        const yTop4 = 0.34 + 4 * flH5 + 0.02;
        mb.addBox((cX0 + cX1) * 0.5, yBot2 * 0.5, (cZ0 + cZ1) * 0.5, cX1 - cX0, yBot2, cZ1 - cZ0, breachCharWallCol, {
          topCol: exposedDeckCol, noBottom: true, spec: 0.12, heat: 0.0
        });
        const top5H = (h - 0.03) - yTop4;
        if (top5H > 0.08) {
          mb.addBox((cX0 + cX1) * 0.5, yTop4 + top5H * 0.5, (cZ0 + cZ1) * 0.5, cX1 - cX0, top5H, cZ1 - cZ0, breachCharWallCol, {
            topCol: roofBitDark, botCol: breachCharWallCol, noBottom: false, spec: 0.12, heat: 0.0
          });
        }
        if (-0.06 > cZ0 + 0.08) {
          mb.addBox((cX0 + cX1) * 0.5, (yBot2 + yTop4) * 0.5, (cZ0 - 0.06) * 0.5, cX1 - cX0, yTop4 - yBot2, -0.06 - cZ0, breachCharWallCol, {
            topCol: exposedDeckCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12, heat: 0.0
          });
        }
        const yFl3 = 0.34 + 3 * flH5;
        mb.addBox(0.0, (yBot2 + yTop4) * 0.5, 0.32, 0.085, yTop4 - yBot2, 0.72, breachCharPartCol, {
          topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
        });
        mb.addBox(-0.26, yFl3 - 0.04, 0.34, 0.62, 0.085, 0.68, fractureLightCol, {
          topCol: fractureSlabTopCol, sideCol: fractureSideBright, noBottom: true, spec: 0.13
        });
        mb.addBox(0.32, yBot2 + 0.36, 0.32, 0.62, 0.085, 0.60, fractureLightCol, {
          topCol: fractureSlabTopCol, sideCol: fractureSideBright, rotZ: -0.42, noBottom: true, spec: 0.13
        });
      } else if (leftParapetBreach) {
        const flH5 = (h - 0.34 - PANEL_ATTIC_H) / 5;
        const yBot4 = 0.34 + 4 * flH5 - 0.02;
        mb.addBox((cX0 + cX1) * 0.5, yBot4 * 0.5, (cZ0 + cZ1) * 0.5, cX1 - cX0, yBot4, cZ1 - cZ0, breachCharWallCol, {
          topCol: exposedDeckCol, noBottom: true, spec: 0.12, heat: 0.0
        });
        if (-0.12 > cZ0 + 0.08) {
          const up5H = (h - 0.03) - yBot4;
          mb.addBox((cX0 + cX1) * 0.5, yBot4 + up5H * 0.5, (cZ0 - 0.12) * 0.5, cX1 - cX0, up5H, -0.12 - cZ0, breachCharWallCol, {
            topCol: roofBitDark, sideCol: breachCharWallCol, noBottom: true, spec: 0.12, heat: 0.0
          });
        }
        const up5H = (h - 0.08) - yBot4;
        mb.addBox(-0.18, yBot4 + up5H * 0.45, 0.24, 0.085, up5H * 0.90, 0.72, breachCharPartCol, {
          topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
        });
        mb.addBox(0.24, yBot4 + up5H * 0.38, 0.28, 0.88, 0.092, 0.68, fractureLightCol, {
          topCol: fractureSlabTopCol, sideCol: fractureSideBright, rotX: 0.32, rotZ: -0.34, noBottom: true, spec: 0.14
        });
        addBentRebarRod3D(mb, -0.16, h - 0.08, 0.64, 0.65, -0.32, 0.55, 0.18, -0.09, 0.10, rebarSteelCol);
      } else if (isStepped1x2 && floors === 4) {
        const lowerTop = 0.34 + 3 * 0.84 - 0.02;
        mb.addBox((cX0 + cX1) * 0.5, lowerTop * 0.5, (cZ0 + cZ1) * 0.5, cX1 - cX0, lowerTop, cZ1 - cZ0, breachCharWallCol, {
          topCol: exposedDeckCol, noBottom: true, spec: 0.12, heat: 0.0
        });
        const upH = (h - 0.03) - lowerTop;
        const zBack0 = connS ? cZ0 : (connN ? 0.02 : cZ0);
        const zBack1 = connS ? -0.02 : (connN ? cZ1 : cZ1);
        const xBack0 = connE ? cX0 : (connW ? 0.02 : cX0);
        const xBack1 = connE ? -0.02 : (connW ? cX1 : cX1);
        if (xBack1 > xBack0 + 0.08 && zBack1 > zBack0 + 0.08) {
          mb.addBox((xBack0 + xBack1) * 0.5, lowerTop + upH * 0.5, (zBack0 + zBack1) * 0.5, xBack1 - xBack0, upH, zBack1 - zBack0, breachCharWallCol, {
            topCol: exposedDeckCol, noBottom: true, spec: 0.12, heat: 0.0
          });
        }
      } else {
        const coreTopH = hasRoofCrater ? (h - 0.32) : (h - 0.03);
        mb.addBox((cX0 + cX1) * 0.5, coreTopH * 0.5, (cZ0 + cZ1) * 0.5, cX1 - cX0, coreTopH, cZ1 - cZ0, nightGlassDeep, {
          topCol: (isStepped1x2 || hasRoofCrater) ? brokenFloorCol : roofBitDark,
          noBottom: true,
          spec: 0.08,
          heat: 0.01
        });
      }
    }

    const topDeckCol = isStepped1x2 ? brokenFloorCol : roofBitDark;
    if (leftParapetBreach) {
      emitRoofPatch(xMin, xMax, zMin, -0.10, h, topDeckCol);
    } else if (breachCorner) {
      const bxSign = breachCorner === 'SE' ? 1 : -1;
      if (cl.hasRightAlleyDiagonalCollapse && bxSign > 0) {
        // Multi-vertex diagonal jagged bitumen roof tear starting at wx ~ 7.28m (local x = +0.28 at south edge -> xMax at north seam), ZERO 90° notch!
        emitRoofPatch(xMin, 0.28, zMin, zMax, h, topDeckCol);
        emitOrientedQuad([0.28, h, zMax], [0.64, h, -0.02], [xMax, h, zMin], [0.28, h, zMin], 0, 1, 0, [0.036, 0.040, 0.048], 0.04, 0.0);
        addJaggedWallCrown3D(mb, {
          mode: 'roof_tear',
          pts: [[0.28, zMax - 0.03], [0.64, -0.02], [xMax - 0.02, zMin + 0.03]],
          roofY: h,
          inwardDir: [0.76, 0.65],
          stepPitch: 0.32,
          dropMin: 0.22,
          dropMax: 0.74,
          seed: 132 + gx * 13,
          clampBox: { minX: xMin + 0.04, maxX: xMax - 0.01, minZ: zMin + 0.02, maxZ: zMax - 0.02 }
        });
      } else {
        emitRoofPatch(xMin, xMax, zMin, -0.06, h, topDeckCol);
        if (bxSign > 0) {
          emitRoofPatch(xMin, -0.08, -0.06, zMax, h, topDeckCol);
          mb.addBox(0.10, h - 0.042, -0.02, 0.36, 0.088, 0.24, fractureLightCol, { topCol: topDeckCol, botCol: breachCharWallCol, noBottom: false, spec: 0.14 });
          mb.addBox(-0.04, h - 0.042, 0.16, 0.24, 0.088, 0.34, fractureLightCol, { topCol: topDeckCol, botCol: breachCharWallCol, noBottom: false, spec: 0.14 });
        } else {
          emitRoofPatch(0.08, xMax, -0.06, zMax, h, topDeckCol);
          mb.addBox(-0.10, h - 0.042, -0.02, 0.36, 0.088, 0.24, fractureLightCol, { topCol: topDeckCol, botCol: breachCharWallCol, noBottom: false, spec: 0.14 });
          mb.addBox(0.04, h - 0.042, 0.16, 0.24, 0.088, 0.34, fractureLightCol, { topCol: topDeckCol, botCol: breachCharWallCol, noBottom: false, spec: 0.14 });
        }
      }
    } else if (hasRoofCrater) {
      // A square outer ring tiles the deck exactly. Broken lips curl down into the void.
      const cx = upperRightRoofScar ? xMax - 0.59 : -0.09;
      const cz = upperRightRoofScar ? zMax - 0.57 : 0.24;
      const rx = upperRightRoofScar ? 0.59 : 0.81, rz = upperRightRoofScar ? 0.57 : 0.62;
      emitRoofPatch(xMin, xMax, zMin, cz-rz, h, topDeckCol);
      emitRoofPatch(xMin, xMax, cz+rz, zMax, h, topDeckCol);
      emitRoofPatch(xMin, cx-rx, cz-rz, cz+rz, h, topDeckCol);
      emitRoofPatch(cx+rx, xMax, cz-rz, cz+rz, h, topDeckCol);
      emitRoofPatch(cx-rx, cx+rx, cz-rz, cz+rz, h-0.29, breachCharVoidCol);
      const rim = Array.from({ length: 24 }, (_, i) => {
        const a = Math.PI*i/12, u = Math.cos(a), v = Math.sin(a);
        const chip = (hashBldg255(gx,gy,i) % 100) / 100;
        const point = (k, dy) => [cx+rx*u*k, h+dy, cz+rz*v*k];
        return [point(1/Math.max(Math.abs(u),Math.abs(v)),0), point(0.69+chip*0.30,0),
          point(0.50+chip*0.29,0.012), point(0.39+chip*0.29,chip*0.095),
          point(0.29+chip*0.28,-0.08-chip*0.19)];
      });
      rim.forEach((a,i) => {
        const b = rim[(i+1)%rim.length];
        const soot = [0.037,0.035,0.032];
        const chip = i%5 === 1 || i%7 === 2;
        const colors = [topDeckCol, soot, chip ? fractureSlabTopCol : shadeCol(brokenFloorCol,0.38),
          chip ? brokenFloorCol : breachCharVoidCol];
        if (i%3 !== 0) {
          const tip = a[0].map((v,k) => v+(a[1][k]-v)*(i%4)*0.15);
          tip[1] += 0.008;
          const foot = a[1].map((v,k) => v+(b[1][k]-v)*0.43);
          foot[1] += 0.005;
          emitOrientedQuad(a[2],tip,foot,b[2],0,1,0,soot);
        }
        colors.forEach((color,k) => emitOrientedQuad(a[k],b[k],b[k+1],a[k+1],0,1,0,color));
      });
    } else if (isStepped1x2 && floors === 4) {
      const rz0 = connN ? 0.02 : zMin;
      const rz1 = connS ? -0.02 : zMax;
      const rx0 = connW ? 0.02 : xMin;
      const rx1 = connE ? -0.02 : xMax;
      emitRoofPatch(rx0, rx1, rz0, rz1, h, topDeckCol);
    } else {
      emitRoofPatch(xMin, xMax, zMin, zMax, h, topDeckCol);
    }
  }

  // Helper to build a face-local coordinate system for sideKey in {'S','N','E','W'} respecting custom edge setbacks
  const makeFaceEmitter = (sideKey, customSpanMin = null, customSpanMax = null, customFaceCoord = null) => {
    const isZ = sideKey === 'N' || sideKey === 'S';
    const sign = (sideKey === 'S' || sideKey === 'E') ? 1 : -1;
    const defaultFaceOuter = sideKey === 'S' ? edgeS : sideKey === 'N' ? edgeN : sideKey === 'E' ? edgeE : edgeW;
    const faceOuter = customFaceCoord != null ? customFaceCoord : defaultFaceOuter;
    let defMin = isZ ? edgeW : edgeN;
    let defMax = isZ ? edgeE : edgeS;
    if (isZ) {
      if (joinW && (sideKey === 'N' ? !joinN || joinNW : !joinS || joinSW)) defMin = -1.000;
      if (joinE && (sideKey === 'N' ? !joinN || joinNE : !joinS || joinSE)) defMax = 1.000;
    } else {
      if (joinN && (sideKey === 'W' ? !joinW || joinNW : !joinE || joinNE)) defMin = -1.000;
      if (joinS && (sideKey === 'W' ? !joinW || joinSW : !joinE || joinSE)) defMax = 1.000;
    }
    const spanMin = customSpanMin != null ? customSpanMin : defMin;
    const spanMax = customSpanMax != null ? customSpanMax : defMax;
    const outNx = isZ ? 0 : sign;
    const outNz = isZ ? sign : 0;
    const pt = (u, y, depthIn = 0) => (
      isZ
        ? [u, y, faceOuter - sign * depthIn]
        : [faceOuter - sign * depthIn, y, u]
    );
    const quadFace = (u0, u1, y0, y1, depthIn, col, spec = 0.14, heat = 0.03) => {
      if (u1 - u0 < 1e-4 || y1 - y0 < 1e-4) return;
      emitOrientedQuad(
        pt(u0, y0, depthIn),
        pt(u1, y0, depthIn),
        pt(u1, y1, depthIn),
        pt(u0, y1, depthIn),
        outNx, 0, outNz,
        col, spec, heat
      );
    };
    const revealInward = (u0, u1, y0, y1, d0, d1, topC, botC, sideC, spec = 0.12) => {
      if (d1 - d0 < 1e-4 || u1 - u0 < 1e-4 || y1 - y0 < 1e-4) return;
      // Top soffit (normal -Y)
      if (topC) {
        emitOrientedQuad(pt(u0, y1, d0), pt(u1, y1, d0), pt(u1, y1, d1), pt(u0, y1, d1), 0, -1, 0, topC, spec, 0.02);
      }
      // Bottom sill (normal +Y)
      if (botC) {
        emitOrientedQuad(pt(u0, y0, d1), pt(u1, y0, d1), pt(u1, y0, d0), pt(u0, y0, d0), 0, 1, 0, botC, spec, 0.02);
      }
      // Left jamb at u0 (normal +U)
      const uNxPos = isZ ? 1 : 0;
      const uNzPos = isZ ? 0 : 1;
      if (sideC) {
        emitOrientedQuad(pt(u0, y0, d0), pt(u0, y0, d1), pt(u0, y1, d1), pt(u0, y1, d0), uNxPos, 0, uNzPos, sideC, spec, 0.02);
        emitOrientedQuad(pt(u1, y0, d1), pt(u1, y0, d0), pt(u1, y1, d0), pt(u1, y1, d1), -uNxPos, 0, -uNzPos, sideC, spec, 0.02);
      }
    };
    // Use the existing slab triangles. Negative aMat.y encodes the wear type
    // and local height, aMat.x spans the panel width. See PBR_FRAG.
    const weatheredFace = (u0, u1, y0, y1, col, soot, runoff, depth = 0, pane = 0) => {
      // 7/9/11 select dusty, missing and partly shattered glazing in PBR_FRAG.
      const tag = pane || (soot ? (runoff ? 5 : 3) : 1);
      const vertex = (u, v) => {
        const pos = pt(u ? u1 : u0, v ? y1 : y0, depth);
        mb.pushVertex(pos[0], pos[1], pos[2], outNx, 0, outNz, col, u, -tag - v);
      };
      const forward = isZ ? sign > 0 : sign < 0;
      const left = forward ? 0 : 1, right = 1 - left;
      vertex(left, 0); vertex(right, 0); vertex(right, 1);
      vertex(left, 0); vertex(right, 1); vertex(left, 1);
    };
    const panelWithOpening = (pU0, pU1, pY0, pY1, cU0, cU1, cY0, cY1, pD, col, spec = 0.14, wear = null) => {
      const oU0 = Math.max(pU0, Math.min(pU1, cU0));
      const oU1 = Math.max(pU0, Math.min(pU1, cU1));
      const oY0 = Math.max(pY0, Math.min(pY1, cY0));
      const oY1 = Math.max(pY0, Math.min(pY1, cY1));
      if (oY0 > pY0 + 1e-4) {
        if (wear && !wear.balcony) weatheredFace(pU0, pU1, pY0, oY0, col, false, true, pD);
        else quadFace(pU0, pU1, pY0, oY0, pD, col, spec);
      }
      if (pY1 > oY1 + 1e-4) {
        if (wear?.soot || wear?.slabAbove) weatheredFace(pU0, pU1, oY1, pY1, col, wear.soot, wear.slabAbove, pD);
        else quadFace(pU0, pU1, oY1, pY1, pD, col, spec);
      }
      if (oU0 > pU0 + 1e-4 && oY1 > oY0 + 1e-4) quadFace(pU0, oU0, oY0, oY1, pD, col, spec);
      if (pU1 > oU1 + 1e-4 && oY1 > oY0 + 1e-4) quadFace(oU1, pU1, oY0, oY1, pD, col, spec);
    };
    return { isZ, sign, outNx, outNz, faceOuter, spanMin, spanMax, span: spanMax - spanMin, pt, quadFace, revealInward, panelWithOpening, weatheredFace };
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // ARCHETYPE A: 1x1 Single-Cell Soviet Concrete Transformer Substation (ТП)
  // ═══════════════════════════════════════════════════════════════════════════
  if (isTp) {
    const plinthTop = 0.18;
    const seamW = 0.020;
    const seamD = 0.015;
    const gateSide = 'S';
    const emitTpFace = (sideKey) => {
      const f = makeFaceEmitter(sideKey);
      const uMid = (f.spanMin + f.spanMax) * 0.5;
      // 1. Dark-grey concrete foundation plinth [-0.03 .. plinthTop] recessed 0.008 inside panel drip line + 2 small cable vents
      const vOff = f.span * 0.27;
      const vHw = 0.075;
      const vY0 = 0.055, vY1 = 0.115;
      f.quadFace(f.spanMin, f.spanMax, -0.03, vY0, 0.008, plinthCol, 0.11);
      f.quadFace(f.spanMin, f.spanMax, vY1, plinthTop, 0.008, plinthCol, 0.11);
      f.quadFace(f.spanMin, uMid - vOff - vHw, vY0, vY1, 0.008, plinthCol, 0.11);
      f.quadFace(uMid - vOff + vHw, uMid + vOff - vHw, vY0, vY1, 0.008, plinthCol, 0.11);
      f.quadFace(uMid + vOff + vHw, f.spanMax, vY0, vY1, 0.008, plinthCol, 0.11);
      for (const sgn of [-1, 1]) {
        const vu0 = uMid + sgn * vOff - vHw;
        const vu1 = uMid + sgn * vOff + vHw;
        f.revealInward(vu0, vu1, vY0, vY1, 0.008, 0.038, revealTopCol, plinthCol, revealSideCol, 0.10);
        f.quadFace(vu0, vu1, vY0, vY1, 0.038, plinthVentVoid, 0.04);
      }
      // Drip soffit connecting panel bottom (d=0) to plinth top (d=0.008)
      f.revealInward(f.spanMin, f.spanMax, plinthTop - 0.001, plinthTop, 0.0, 0.008, revealTopCol, null, null, 0.10);

      // 2. Cold steel-grey precast wall panels [plinthTop .. h] with vertical corner pilaster seams & horizontal frieze seam
      const friezeY = h - 0.14;
      const pilW = 0.17;
      const uL0 = f.spanMin, uL1 = f.spanMin + pilW;
      const uC0 = uL1 + seamW, uC1 = f.spanMax - pilW - seamW;
      const uR0 = f.spanMax - pilW, uR1 = f.spanMax;
      const pColMain = tintPanel(gx + gy + sideKey.charCodeAt(0));
      const pColSide = tintPanel(gx + gy + 1);

      // Vertical & horizontal recessed mortar joints
      f.quadFace(uL1, uC0, plinthTop, h, seamD, seamMortarCol, 0.09);
      f.quadFace(uC1, uR0, plinthTop, h, seamD, seamMortarCol, 0.09);
      f.quadFace(uL0, uL1, friezeY - seamW, friezeY, seamD, seamMortarCol, 0.09);
      f.quadFace(uC0, uC1, friezeY - seamW, friezeY, seamD, seamMortarCol, 0.09);
      f.quadFace(uR0, uR1, friezeY - seamW, friezeY, seamD, seamMortarCol, 0.09);

      // Left & right narrow precast corner panels + upper frieze band
      f.quadFace(uL0, uL1, plinthTop, friezeY - seamW, 0.0, pColSide, 0.14);
      f.quadFace(uR0, uR1, plinthTop, friezeY - seamW, 0.0, pColSide, 0.14);
      f.quadFace(uL0, uL1, friezeY, h, 0.0, pColSide, 0.14);
      f.quadFace(uC0, uC1, friezeY, h, 0.0, pColMain, 0.14);
      f.quadFace(uR0, uR1, friezeY, h, 0.0, pColSide, 0.14);

      if (sideKey === gateSide || sideKey === 'N') {
        // Recessed technical metal double-door & top louver grille niche (0 bright colors, 0 outward overhang!)
        const gU0 = uMid - 0.32, gU1 = uMid + 0.32;
        const gY0 = plinthTop + 0.02, gY1 = friezeY - seamW - 0.07;
        const gDepth = 0.048;
        f.panelWithOpening(uC0, uC1, plinthTop, friezeY - seamW, gU0, gU1, gY0, gY1, 0.0, pColMain, 0.14);
        f.revealInward(gU0, gU1, gY0, gY1, 0.0, gDepth, revealTopCol, revealSillCol, revealSideCol, 0.12);
        // Double dark-slate painted steel transformer doors + central vertical meeting strip + upper louver slats
        const louverSplitY = gY1 - 0.16;
        f.quadFace(gU0, uMid - 0.008, gY0, louverSplitY, gDepth, doorSteelCol, 0.18);
        f.quadFace(uMid + 0.008, gU1, gY0, louverSplitY, gDepth, doorSteelCol, 0.18);
        f.quadFace(uMid - 0.008, uMid + 0.008, gY0, louverSplitY, gDepth - 0.006, plinthVentVoid, 0.08);
        f.quadFace(gU0, gU1, louverSplitY, gY1, gDepth, louverDarkCol, 0.10);
        for (let sl = 0; sl < 3; sl++) {
          const sy = louverSplitY + 0.028 + sl * 0.046;
          f.quadFace(gU0 + 0.02, gU1 - 0.02, sy, sy + 0.018, gDepth - 0.008, doorTrimCol, 0.15);
        }
      } else {
        // Side wall: recessed technical cooling ventilation louver grille in upper panel half
        const lvU0 = uMid - 0.25, lvU1 = uMid + 0.25;
        const lvY0 = plinthTop + 0.34, lvY1 = friezeY - seamW - 0.10;
        const lvD = 0.042;
        f.panelWithOpening(uC0, uC1, plinthTop, friezeY - seamW, lvU0, lvU1, lvY0, lvY1, 0.0, pColMain, 0.14);
        f.revealInward(lvU0, lvU1, lvY0, lvY1, 0.0, lvD, revealTopCol, revealSillCol, revealSideCol, 0.12);
        f.quadFace(lvU0, lvU1, lvY0, lvY1, lvD, louverDarkCol, 0.08);
        for (let sl = 0; sl < 4; sl++) {
          const sy = lvY0 + 0.032 + sl * ((lvY1 - lvY0 - 0.05) / 4);
          f.quadFace(lvU0 + 0.02, lvU1 - 0.02, sy, sy + 0.018, lvD - 0.008, doorTrimCol, 0.14);
        }
      }
    };

    emitTpFace('S');
    emitTpFace('N');
    emitTpFace('W');
    emitTpFace('E');

    // Flat dark bitumen roll strips + low concrete perimeter parapet with crisp lighter cold-grey coping & outer bevel (flush inside [-hs..+hs])
    mb.addBox(cx - 0.26, h + 0.004, cz, 0.34, 0.008, d * 0.84, roofBitRoll, { noBottom: true, spec: 0.12, heat: 0.03 });
    mb.addBox(cx + 0.24, h + 0.004, cz, 0.34, 0.008, d * 0.84, roofBitRoll, { noBottom: true, spec: 0.12, heat: 0.03 });
    const parH = 0.092;
    const parT = 0.084;
    const copH = 0.026;
    mb.addBox(cx, h + (parH - copH) * 0.5, zMin + parT * 0.5, w, parH - copH, parT, parapetSideCol, { noBottom: true, spec: 0.15 });
    mb.addBox(cx, h + parH - copH * 0.5, zMin + parT * 0.5, w, copH, parT, parapetFasciaCol, { topCol: parapetTopCol, noBottom: true, spec: 0.17 });
    mb.addBox(cx, h + (parH - copH) * 0.5, zMax - parT * 0.5, w, parH - copH, parT, parapetSideCol, { noBottom: true, spec: 0.15 });
    mb.addBox(cx, h + parH - copH * 0.5, zMax - parT * 0.5, w, copH, parT, parapetFasciaCol, { topCol: parapetTopCol, noBottom: true, spec: 0.17 });
    mb.addBox(xMin + parT * 0.5, h + (parH - copH) * 0.5, cz, parT, parH - copH, Math.max(0.2, d - parT * 2), parapetSideCol, { noBottom: true, spec: 0.15 });
    mb.addBox(xMin + parT * 0.5, h + parH - copH * 0.5, cz, parT, copH, Math.max(0.2, d - parT * 2), parapetFasciaCol, { topCol: parapetTopCol, noBottom: true, spec: 0.17 });
    mb.addBox(xMax - parT * 0.5, h + (parH - copH) * 0.5, cz, parT, parH - copH, Math.max(0.2, d - parT * 2), parapetSideCol, { noBottom: true, spec: 0.15 });
    mb.addBox(xMax - parT * 0.5, h + parH - copH * 0.5, cz, parT, copH, Math.max(0.2, d - parT * 2), parapetFasciaCol, { topCol: parapetTopCol, noBottom: true, spec: 0.17 });
    // Compact transformer roof exhaust hood with cold-grey coping rim
    mb.addBox(cx + 0.18, h + 0.055, cz - 0.14, 0.34, 0.11, 0.22, ventShaftCol, { topCol: roofBitDark, noBottom: true, spec: 0.13 });
    mb.addBox(cx + 0.18, h + 0.118, cz - 0.14, 0.39, 0.022, 0.27, parapetFasciaCol, { topCol: ventCapCol, noBottom: true, spec: 0.16 });

    const topFullHeight = h + 0.16;
    return {
      fullHeight: topFullHeight,
      floors: 1,
      damage255: {
        hasAssaultBreach: false,
        breachKind: 'none',
        breachSides: [],
        doorSide: gateSide,
        upperMidWindows: 0,
        sootPlumes: 0,
        shrapnelPockmarks: 0,
        facadeAcUnits: 0,
        roofExhaustUnits: 1,
        roofVentShafts: 1,
        roofHorizontalDucts: 0,
        roofCylFans: 0
      },
      facadeSpec: {
        cxOff: +cx.toFixed(4),
        czOff: +cz.toFixed(4),
        w: +w.toFixed(4),
        d: +d.toFixed(4),
        xMin: +xMin.toFixed(4),
        xMax: +xMax.toFixed(4),
        zMin: +zMin.toFixed(4),
        zMax: +zMax.toFixed(4),
        extW: !joinW,
        extE: !joinE,
        extN: !joinN,
        extS: !joinS,
        isSingle1x1Tp: true,
        hasEntranceSouth: false,
        h: +h.toFixed(3),
        yStart: 0.34,
        winH: 0.60,
        floors: 1,
        cols: 2,
        roofType: 'flat_bitumen',
        clusterId: cl.id,
        roofSpec: {
          cxOff: +cx.toFixed(4),
          czOff: +cz.toFixed(4),
          w: +w.toFixed(4),
          d: +d.toFixed(4),
          yOff: +(h + parH).toFixed(3)
        }
      }
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ARCHETYPE A2 (Step 3.2): Asymmetric Ragged Collapsed 1x1 Panel Section Ruin
  //   - ZERO closed 4-sided equal-height "sandbox" perimeter!
  //   - Standing jagged precast L-corner (1.30..1.65u) with torn partial window jamb/reveal & bent rebar
  //   - Opposite corner collapsed down to broken plinth (0.38..0.60u) with wide open breach inward
  //   - Deep charcoal-burned interior base (luma = 10..18) + 2 large diagonally tilted cracked floor slabs (luma = 60..74 edges)
  // ═══════════════════════════════════════════════════════════════════════════
  if (isCollapsed1x1) {
    const wallT = 0.136;
    const floorTop = 0.105;
    const plinthTop = 0.28;
    const sHash = hashBldg255(gx * 29 + 7, gy * 37 + 13, 8101);
    const doorSide = isEnterable ? 'S' : null;
    // Step 4.3: When this cell is a 1F spur attached to a 5F mainBarRect, press its higher standing corner right against the main bar wall!
    let cX = (((gx >> 1) + gy) & 1) === 0 ? -1 : 1;
    let cZ = (gy < 7 && ((gx + gy) % 3 === 0)) ? 1 : -1;
    if (cellInfo.isSpur) {
      if (cellInfo.connN && !cellInfo.connS) cZ = -1;
      else if (cellInfo.connS && !cellInfo.connN) cZ = 1;
      if (cellInfo.connW && !cellInfo.connE) cX = -1;
      else if (cellInfo.connE && !cellInfo.connW) cX = 1;
    }
    const peakH = cellInfo.isSpur ? h : +(1.34 + (((gx * 7 + gy * 13 + (sHash & 15)) % 8) * 0.04)).toFixed(3);
    const wingSideH = +(peakH - (0.09 + ((sHash >>> 3) & 3) * 0.035)).toFixed(3);
    const lowStumpA = +(0.39 + (((gx * 5 + (sHash >>> 5)) % 5) * 0.042)).toFixed(3); // 0.39..0.56u (strictly in 0.38..0.60u!)
    const lowStumpB = +(0.38 + (((gy * 3 + (sHash >>> 8)) % 5) * 0.038)).toFixed(3); // 0.38..0.53u
    const extPanelA = samplePanel1464Col(0, gx * 2, 17);
    const extPanelB = samplePanel1464Col(1, gx * 2 + 1, 31);

    // 1. Irregular notched dark burned foundation base (luma = 10..18, notched open at breached corner (-cX, -cZ) -> ZERO neat square pad!)
    const mainBaseW = hs * 1.62;
    const mainBaseD = hs * 1.62;
    mb.addBox(cX * (hs - mainBaseW * 0.5 - 0.02), floorTop * 0.5, cZ * (hs - mainBaseD * 0.5 - 0.02), mainBaseW, floorTop, mainBaseD, plinthCol, {
      topCol: ruin1x1BurnBaseA,
      noBottom: true,
      spec: 0.06,
      heat: 0.0
    });
    mb.addBox(-cX * 0.14, (floorTop - 0.012) * 0.5, cZ * 0.18, hs * 1.36, floorTop - 0.012, hs * 1.12, plinthCol, {
      topCol: ruin1x1BurnBaseB,
      noBottom: true,
      spec: 0.07,
      heat: 0.0
    });
    mb.addBox(cX * 0.18, (floorTop - 0.014) * 0.5, -cZ * 0.14, hs * 1.12, floorTop - 0.014, hs * 1.36, plinthCol, {
      topCol: ruin1x1BurnBaseA,
      noBottom: true,
      spec: 0.06,
      heat: 0.0
    });
    // Deep scorched ash hollow in the center of the collapsed apartment section
    mb.addBox(cX * 0.05, floorTop + 0.005, cZ * 0.04, 0.86, 0.012, 0.82, ruin1x1BurnPit, {
      topCol: ruin1x1BurnPit,
      noBottom: true,
      spec: 0.04,
      heat: 0.0
    });

    // Helper: emit a dual-faced structural wall block (ash-grey exterior, charcoal-burned interior, cold bright fractured top/break!)
    const emitRuinWallSeg = (cxW, y0W, y1W, czW, lenU, isAlongX, outSign, extCol, fracEndCol = fractureLightCol) => {
      const segH = y1W - y0W;
      if (segH < 0.03 || lenU < 0.04) return;
      const halfT = wallT * 0.5;
      const extT = wallT * 0.62;
      const intT = wallT * 0.38;
      const midY = (y0W + y1W) * 0.5;
      if (isAlongX) {
        const zExt = czW + outSign * (halfT - extT * 0.5);
        const zInt = czW - outSign * (halfT - intT * 0.5);
        mb.addBox(cxW, midY, zExt, lenU, segH, extT, extCol, {
          topCol: fractureLightCol, sideCol: fracEndCol, noBottom: true, spec: 0.14
        });
        mb.addBox(cxW, midY, zInt, lenU, segH - 0.004, intT, breachCharWallCol, {
          topCol: fractureLightCol, sideCol: fracEndCol, noBottom: true, spec: 0.06
        });
      } else {
        const xExt = cxW + outSign * (halfT - extT * 0.5);
        const xInt = cxW - outSign * (halfT - intT * 0.5);
        mb.addBox(xExt, midY, czW, extT, segH, lenU, extCol, {
          topCol: fractureLightCol, sideCol: fractureSideBright, noBottom: true, spec: 0.14
        });
        mb.addBox(xInt, midY, czW, intT, segH - 0.004, lenU, breachCharWallCol, {
          topCol: fractureLightCol, sideCol: fractureSideBright, noBottom: true, spec: 0.06
        });
      }
    };

    // 2. Tall Jagged Standing Precast Panel L-Corner at (cX * hs, cZ * hs) — height 1.38..1.62u with torn partial window jamb & rebar!
    const zCornerWall = cZ * (hs - wallT * 0.5);
    const xCornerWall = cX * (hs - wallT * 0.5);
    // 2A. Primary Z-normal standing panel remnant (spans 1.18u from corner cX*hs toward -cX, leaving 0.42u blown open!)
    const pierW = 0.40;
    const pierCx = cX * (hs - pierW * 0.5);
    emitRuinWallSeg(pierCx, 0.0, plinthTop, zCornerWall, pierW, true, cZ, plinthCol, plinthCol);
    emitRuinWallSeg(pierCx, plinthTop, 1.06, zCornerWall, pierW, true, cZ, extPanelA, fractureLightCol);
    // Horizontal inter-panel mortar seam & spalled upper corner peak [1.10 .. peakH]
    mb.addBox(pierCx, 1.08, zCornerWall + cZ * 0.004, pierW - 0.01, 0.042, wallT, seamMortarCol, { topCol: seamMortarCol, noBottom: true, spec: 0.07 });
    emitRuinWallSeg(cX * (hs - 0.16), 1.10, peakH, zCornerWall, 0.32, true, cZ, extPanelB, fractureLightCol);
    emitRuinWallSeg(cX * (hs - 0.34), 1.10, peakH - 0.19, zCornerWall, 0.12, true, cZ, extPanelB, fractureLightCol);

    // Torn partial window opening & jamb reveal (`кусок оконного откоса`) right beside the corner pier!
    const winBayW = 0.46;
    const winBayCx = cX * (hs - pierW - winBayW * 0.5);
    const sillY = 0.64;
    emitRuinWallSeg(winBayCx, 0.0, plinthTop, zCornerWall, winBayW, true, cZ, plinthCol, plinthCol);
    emitRuinWallSeg(winBayCx, plinthTop, sillY, zCornerWall, winBayW, true, cZ, extPanelA, fractureLightCol);
    // Narrow broken concrete window sill (`подоконный отлив`) + soot-darkened window jamb reveal + torn grey wooden T-frame stub!
    const jambX = cX * (hs - pierW - 0.024);
    mb.addBox(winBayCx + cX * 0.04, sillY + 0.014, zCornerWall + cZ * 0.016, winBayW * 0.84, 0.028, wallT + 0.028, sillDripLipCol, {
      topCol: fractureSlabTopCol, sideCol: fractureLightCol, noBottom: true, spec: 0.16
    });
    mb.addBox(jambX, sillY + 0.31, zCornerWall, 0.048, 0.60, wallT + 0.008, breachCharVoidCol, {
      topCol: fractureLightCol, sideCol: breachCharVoidCol, noBottom: true, spec: 0.06
    });
    // Surviving wooden casement jamb bar & snapped horizontal transom stub inside the half-blown window reveal
    mb.addBox(jambX - cX * 0.026, sillY + 0.29, zCornerWall + cZ * 0.012, 0.028, 0.56, 0.032, shadeCol(framePaintWeath, 0.78), {
      topCol: fractureLightCol, noBottom: true, spec: 0.11
    });
    mb.addBox(jambX - cX * 0.11, sillY + 0.42, zCornerWall + cZ * 0.012, 0.17, 0.026, 0.030, shadeCol(framePaintWeath, 0.72), {
      noBottom: true, spec: 0.11
    });
    // Jagged stepped spandrel tooth dropping past the blown half-window toward the breached side
    const tailW = 0.30;
    const tailCx = cX * (hs - pierW - winBayW - tailW * 0.5);
    emitRuinWallSeg(tailCx, 0.0, plinthTop, zCornerWall, tailW, true, cZ, plinthCol, fractureLightCol);
    emitRuinWallSeg(tailCx + cX * 0.06, plinthTop, 0.52, zCornerWall, tailW * 0.76, true, cZ, extPanelA, fractureLightCol);

    // 2B. Secondary perpendicular X-normal standing corner wing (steps down: wingSideH -> 0.94u -> 0.54u, then open!)
    const sideSeg1Len = 0.36;
    const sideSeg1Cz = cZ * (hs - wallT - sideSeg1Len * 0.5);
    emitRuinWallSeg(xCornerWall, 0.0, plinthTop, sideSeg1Cz, sideSeg1Len, false, cX, plinthCol, plinthCol);
    emitRuinWallSeg(xCornerWall, plinthTop, 1.06, sideSeg1Cz, sideSeg1Len, false, cX, extPanelA, fractureSideBright);
    mb.addBox(xCornerWall + cX * 0.004, 1.08, sideSeg1Cz, wallT, 0.042, sideSeg1Len - 0.01, seamMortarCol, { topCol: seamMortarCol, noBottom: true, spec: 0.07 });
    emitRuinWallSeg(xCornerWall, 1.10, wingSideH, sideSeg1Cz + cZ * 0.04, sideSeg1Len * 0.78, false, cX, extPanelB, fractureSideBright);

    const sideSeg2Len = 0.34;
    const sideSeg2Cz = cZ * (hs - wallT - sideSeg1Len - sideSeg2Len * 0.5);
    emitRuinWallSeg(xCornerWall, 0.0, plinthTop, sideSeg2Cz, sideSeg2Len, false, cX, plinthCol, plinthCol);
    emitRuinWallSeg(xCornerWall, plinthTop, 0.94, sideSeg2Cz, sideSeg2Len, false, cX, extPanelA, fractureSideBright);
    // Basement plinth vent (`продух`) on the surviving side wing
    mb.addBox(xCornerWall + cX * (wallT * 0.32), 0.15, sideSeg2Cz, 0.048, 0.075, 0.16, breachCharVoidCol, { noBottom: true, spec: 0.04 });

    const sideSeg3Len = 0.24;
    const sideSeg3Cz = cZ * (hs - wallT - sideSeg1Len - sideSeg2Len - sideSeg3Len * 0.5);
    emitRuinWallSeg(xCornerWall, 0.0, 0.54, sideSeg3Cz, sideSeg3Len, false, cX, plinthCol, fractureSideBright);

    // 3. Opposite Collapsed Edge (-cX, -cZ): crumbled down to plinth (0.38..0.60u) with wide open breach inward!
    const zOppWall = -cZ * (hs - wallT * 0.5);
    const xOppWall = -cX * (hs - wallT * 0.5);
    // Short jagged low plinth/panel stump near (cX, -cZ), leaving the entire (-cX, -cZ) corner wide open (`пролом вовнутрь`)!
    emitRuinWallSeg(cX * (hs - 0.32), 0.0, lowStumpA, zOppWall, 0.44, true, -cZ, plinthCol, fractureLightCol);
    emitRuinWallSeg(cX * (hs - 0.24), lowStumpA, Math.min(0.59, lowStumpA + 0.11), zOppWall, 0.22, true, -cZ, extPanelA, fractureLightCol);
    // Short low plinth stump near (-cX, cZ) on the opposite side edge (0.38..0.54u)
    emitRuinWallSeg(xOppWall, 0.0, lowStumpB, cZ * (hs - 0.28), 0.42, false, -cX, plinthCol, fractureSideBright);
    // Low shattered concrete threshold spall块 at the open breach mouth (0.14u high -> wide open entry view!)
    mb.addBox(-cX * 0.34, 0.075, -cZ * 0.52, 0.36, 0.15, 0.22, plinthCol, {
      topCol: fractureSlabTopCol, sideCol: fractureLightCol, rotY: 0.28 * cX, noBottom: true, spec: 0.14
    });

    // Sheared low internal charred load-bearing partition stub inside the burned section
    const partH = 0.54 + ((sHash & 3) * 0.05);
    mb.addBox(cX * 0.16, floorTop + (partH - floorTop) * 0.5, cZ * 0.14, 0.62, partH - floorTop, 0.092, breachCharPartCol, {
      topCol: fractureLightCol, sideCol: fractureLightCol, rotY: cX * 0.04, noBottom: true, spec: 0.08
    });

    // 4. Two Large Diagonally Tilted Cracked Floor Slabs (`2 крупные наклонные расколотые плиты перекрытия`) across the dark burned base!
    //    Strictly contained inside [-0.66..+0.66u] < [-0.80..+0.80u] (0.0000m overhang!) with cold bright fractured edges (luma = 60..74)!
    const diagYaw1 = -cX * cZ * 0.52;
    mb.addBox(cX * 0.08, 0.52, cZ * 0.05, 0.94, 0.094, 0.58, fractureLightCol, {
      topCol: fractureSlabTopCol,
      sideCol: fractureSideBright,
      botCol: breachCharVoidCol,
      rotX: -cZ * 0.36,
      rotZ: cX * 0.28,
      rotY: diagYaw1,
      spec: 0.15
    });
    // Dark fracture crack line splitting Slab 1
    mb.addBox(cX * 0.09, 0.555, cZ * 0.05, 0.036, 0.024, 0.56, breachCharVoidCol, {
      rotX: -cZ * 0.36,
      rotZ: cX * 0.28,
      rotY: diagYaw1 + 0.14,
      noBottom: true,
      spec: 0.05
    });

    const diagYaw2 = cX * cZ * 0.40;
    mb.addBox(-cX * 0.15, 0.32, -cZ * 0.13, 0.82, 0.088, 0.50, fractureLightCol, {
      topCol: shadeCol(fractureSlabTopCol, 0.92),
      sideCol: fractureSideBright,
      botCol: breachCharVoidCol,
      rotX: -cZ * 0.22,
      rotZ: -cX * 0.30,
      rotY: diagYaw2,
      spec: 0.15
    });

    // 5. Protruding bent steel rebar rods on the 1.38..1.62u jagged corner crest, torn window spandrel, low stump & tilted floor slabs!
    addBentRebarRod3D(mb, cX * (hs - 0.18), peakH - 0.03, zCornerWall, -cX * 0.55, 0.72, -cZ * 0.22, 0.20, -0.10, 0.12, rebarSteelCol, 0.782);
    addBentRebarRod3D(mb, cX * (hs - 0.34), peakH - 0.21, zCornerWall, -cX * 0.88, 0.36, -cZ * 0.18, 0.19, -0.09, 0.11, rebarSteelCol, 0.782);
    addBentRebarRod3D(mb, xCornerWall, wingSideH - 0.04, sideSeg1Cz - cZ * 0.12, -cX * 0.22, 0.58, -cZ * 0.78, 0.19, -0.10, 0.11, rebarSteelCol, 0.782);
    addBentRebarRod3D(mb, winBayCx - cX * 0.16, sillY - 0.04, zCornerWall, -cX * 0.92, 0.20, -cZ * 0.15, 0.17, -0.08, 0.10, rebarSteelCol, 0.782);
    addBentRebarRod3D(mb, cX * 0.34, 0.66, cZ * 0.22, -cX * 0.75, 0.28, -cZ * 0.55, 0.19, -0.09, 0.11, rebarSteelCol, 0.782);
    addBentRebarRod3D(mb, -cX * 0.38, 0.38, -cZ * 0.28, -cX * 0.80, 0.18, -cZ * 0.60, 0.17, -0.08, 0.10, rebarSteelCol, 0.782);
    addBentRebarRod3D(mb, cX * (hs - 0.48), lowStumpA - 0.03, zOppWall, -cX * 0.88, 0.28, cZ * 0.20, 0.15, -0.07, 0.09, rebarSteelCol, 0.782);

    const breachSideA = cZ < 0 ? 'S' : 'N';
    const breachSideB = cX < 0 ? 'E' : 'W';
    return {
      fullHeight: +(peakH + 0.08).toFixed(3),
      floors: 1,
      damage255: {
        hasAssaultBreach: true,
        breachKind: 'corner_slab',
        breachSides: [breachSideA, breachSideB],
        doorSide,
        standingCornerX: cX,
        standingCornerZ: cZ,
        peakWallH: peakH,
        lowWallH: lowStumpB,
        upperMidWindows: 0,
        sootPlumes: 0,
        shrapnelPockmarks: 0,
        facadeAcUnits: 0,
        roofExhaustUnits: 0,
        roofVentShafts: 0,
        roofHorizontalDucts: 0,
        roofCylFans: 0
      },
      facadeSpec: {
        hs: +hs.toFixed(4),
        cxOff: 0,
        czOff: 0,
        w: +(hs * 2).toFixed(4),
        d: +(hs * 2).toFixed(4),
        xMin: -hs,
        xMax: hs,
        zMin: -hs,
        zMax: hs,
        extW: true,
        extE: true,
        extN: true,
        extS: true,
        isSingle1x1Tp: false,
        isCollapsed1x1Shell: true,
        standingCornerX: cX,
        standingCornerZ: cZ,
        peakWallH: peakH,
        lowWallH: lowStumpB,
        hasEntranceSouth: doorSide === 'S',
        southDoorLocalX: +(-cX * 0.32).toFixed(3),
        h: peakH,
        yStart: 0.28,
        winH: 0.64,
        floors: 1,
        cols: 2,
        roofType: 'collapsed_open',
        clusterId: cl.id,
        roofSpec: { cxOff: 0, czOff: 0, w: +(hs * 2).toFixed(4), d: +(hs * 2).toFixed(4), yOff: +(peakH + 0.02).toFixed(3) }
      }
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ARCHETYPE A3 (Step 4.3b + Step 4.4):
  //   1) Organic Varied-Height Shattered 1..1.5-Storey Ruin Shell (`low_ruin_shell`, 3x2: `h = 0.76..1.62u <= 1.68m < 1.75m` -> 0 false auto-cutaway!)
  //      - Collapsed window pier (`обваленный простенок`) merging two blown street windows into a V-breach notch (`0.76..0.85u`)
  //      - Heavy charcoal soot fans above splintered overhanging concrete lintels + protruding bent rebar
  //      - Multi-layered mountain of angled 14°..36° cracked ribbed RC floor slabs inside the shell!
  //   2) Front-Left Right-Alley Diagonal Collapse Tip (`diag_1f` at `(8, 9)`):
  //      - Jagged diagonal fracture plunging toward SE alley corner + dense cascading talus cone of angled slabs & panel chunks!
  // ═══════════════════════════════════════════════════════════════════════════
  if (isLowRuinShell) {
    const isDiagTip = collapseMode === 'diag_1f';
    const wallT = 0.132;
    const floorTop = 0.092;
    const plinthTopL = 0.28;
    const lintelYL = 1.02;
    const sHash = hashBldg255(gx * 31 + 11, gy * 43 + 17, 8293);
    const relGxL = cl.mainBarRect ? (gx - cl.mainBarRect.minGx) : 0;
    const relGyL = cl.mainBarRect ? (gy - cl.mainBarRect.minGy) : 0;

    // 1. Continuous stitched dusty ash-grey concrete apartment floor base (Overview luma = 24..34, ZERO pitch-black pits < 10!)
    mb.addBox(cx, floorTop * 0.5, cz, w - 0.02, floorTop, d - 0.02, plinthCol, {
      topCol: ruin1x1BurnBaseA,
      noBottom: true,
      spec: 0.12,
      heat: 0.0
    });
    mb.addBox(cx * 0.4, floorTop + 0.004, cz * 0.4, Math.max(0.6, w * 0.72), 0.010, Math.max(0.6, d * 0.72), ruin1x1BurnBaseB, {
      topCol: ruin1x1BurnBaseB,
      noBottom: true,
      spec: 0.12,
      heat: 0.0
    });

    let maxShellCrestY = 1.24;
    let lowShellWinCount = 0;

    const emitLowWallSlice = (f, u0, u1, y0, y1, col, heavySoot = true) => {
      if (u1 - u0 < 0.025 || y1 - y0 < 0.025) return;
      const uNx = f.isZ ? 1 : 0;
      const uNz = f.isZ ? 0 : 1;
      if (heavySoot) f.weatheredFace(u0, u1, y0, y1, col, true, false);
      else f.quadFace(u0, u1, y0, y1, 0.0, col, 0.14);
      emitOrientedQuad(f.pt(u1, y0, wallT), f.pt(u0, y0, wallT), f.pt(u0, y1, wallT), f.pt(u1, y1, wallT), -f.outNx, 0, -f.outNz, breachCharWallCol, 0.06, 0.0);
      emitOrientedQuad(f.pt(u0, y1, wallT), f.pt(u1, y1, wallT), f.pt(u1, y1, 0.0), f.pt(u0, y1, 0.0), 0, 1, 0, fractureLightCol, 0.16, 0.02);
      emitOrientedQuad(f.pt(u0, y0, 0.0), f.pt(u0, y0, wallT), f.pt(u0, y1, wallT), f.pt(u0, y1, 0.0), -uNx, 0, -uNz, fractureLightCol, 0.15, 0.02);
      emitOrientedQuad(f.pt(u1, y0, wallT), f.pt(u1, y0, 0.0), f.pt(u1, y1, 0.0), f.pt(u1, y1, wallT), uNx, 0, uNz, fractureLightCol, 0.15, 0.02);
    };

    const emitLowShellFace = (sideKey) => {
      const f = makeFaceEmitter(sideKey);
      const colsL = 2;
      const bayStepL = f.span / colsL;
      const sideSaltL = sideKey.charCodeAt(0) * 29;

      for (let c = 0; c < colsL; c++) {
        const bU0 = f.spanMin + c * bayStepL;
        const bU1 = bU0 + bayStepL;
        const pU0 = bU0 + 0.016;
        const pU1 = bU1 - 0.016;
        const pMid = (pU0 + pU1) * 0.5;
        const pW = pU1 - pU0;
        const bHash = hashBldg255(gx * 17 + gy * 29, c * 13 + sideSaltL, 7307);
        const pCol = samplePanel1464Col(0, ((f.isZ ? gx : gy) * 2) + c, sideSaltL);
        const topCol = samplePanel1464Col(1, ((f.isZ ? gx : gy) * 2) + c, sideSaltL);

        // Case A: Diagonal alley collapse tip `(8, 9)` plunges jaggedly toward SE alley corner (`1.56u -> 0.88u -> 0.48u`)!
        if (isDiagTip && ((sideKey === 'S' && c === 1) || (sideKey === 'E' && c === 1))) {
          const midU = pU0 + pW * 0.48;
          const stepH1 = 0.86 + ((bHash & 3) * 0.03);
          const stepH2 = 0.48 + (((bHash >>> 2) & 3) * 0.03);
          f.quadFace(pU0, pU1, -0.03, plinthTopL, 0.008, plinthCol, 0.11);
          emitLowWallSlice(f, pU0, midU, plinthTopL, stepH1, pCol, true);
          emitLowWallSlice(f, midU, pU1, plinthTopL, stepH2, pCol, true);
          const rbP = f.pt(midU - 0.04, stepH1 - 0.02, wallT * 0.5);
          addBentRebarRod3D(mb, rbP[0], rbP[1], rbP[2], f.isZ ? 0.65 : -0.25, 0.48, f.isZ ? -0.25 : 0.65, 0.18, -0.08, 0.10, rebarSteelCol, 0.78);
          continue;
        }

        // Case B (Step 4.4): Collapsed pier (`обваленный простенок между двумя выбитыми окнами`) on front street facade
        //   - Spanning right bay of middle cell (`relGxL === 1, c === 1`) AND left bay of east cell (`relGxL === 2, c === 0`),
        //     PLUS rear courtyard blast notch on North wall (`sideKey === 'N' && relGxL === 1 && c === 1`) -> drops to h = 0.76..0.86u!
        const isFrontPierCollapseRightHalf = !isDiagTip && sideKey === 'S' && relGxL === 1 && c === 1;
        const isFrontPierCollapseLeftHalf  = !isDiagTip && sideKey === 'S' && relGxL === 2 && c === 0;
        const isRearCourtyardNotch         = !isDiagTip && sideKey === 'N' && ((relGxL === 1 && c === 1) || (relGxL === 2 && c === 1));

        if (isFrontPierCollapseRightHalf || isFrontPierCollapseLeftHalf || isRearCourtyardNotch) {
          const sillCavedY = 0.42;
          const lowNotchY = 0.76 + ((bHash & 3) * 0.026); // strictly 0.76..0.84u!
          const highShoulderY = 1.24 + (((bHash >>> 3) & 3) * 0.05); // 1.24..1.39u splintered shoulder
          maxShellCrestY = Math.max(maxShellCrestY, highShoulderY);
          const collapseOnRight = isFrontPierCollapseRightHalf || isRearCourtyardNotch;
          const keepA0 = collapseOnRight ? pU0 : (pU1 - pW * 0.34);
          const keepA1 = collapseOnRight ? (pU0 + pW * 0.34) : pU1;
          const notch0 = collapseOnRight ? keepA1 : pU0;
          const notch1 = collapseOnRight ? pU1 : keepA0;

          // Foundation plinth + blown window sill under the caved-in pier
          f.quadFace(bU0, bU1, -0.03, plinthTopL, 0.008, plinthCol, 0.11);
          emitLowWallSlice(f, pU0, pU1, plinthTopL, sillCavedY, pCol, false);
          // Caved-in pier stump at `0.76..0.84u` on the collapsed pier side, leaving window opening & pier breached open!
          const pierStub0 = collapseOnRight ? (pU1 - pW * 0.24) : pU0;
          const pierStub1 = collapseOnRight ? pU1 : (pU0 + pW * 0.24);
          emitLowWallSlice(f, pierStub0, pierStub1, sillCavedY, lowNotchY, pCol, true);
          // Surviving outer window jamb + splintered overhanging lintel stub (`расщеплённая перемычка`) with heavy soot & rebar!
          emitLowWallSlice(f, keepA0, keepA1, sillCavedY, highShoulderY, pCol, true);
          const lintelStub0 = collapseOnRight ? keepA1 : (keepA0 - pW * 0.22);
          const lintelStub1 = collapseOnRight ? (keepA1 + pW * 0.22) : keepA0;
          emitLowWallSlice(f, Math.max(pU0, lintelStub0), Math.min(pU1, lintelStub1), 0.90, 1.14, topCol, true);
          // Chipped half-sill under the blown window half
          emitOrientedQuad(
            f.pt(notch0 + 0.03, sillCavedY + 0.005, 0.05),
            f.pt(notch1 - 0.03, sillCavedY + 0.005, 0.05),
            f.pt(notch1 - 0.03, sillCavedY - 0.010, -0.012),
            f.pt(notch0 + 0.03, sillCavedY - 0.010, -0.012),
            f.outNx * 0.25, 0.968, f.outNz * 0.25,
            fractureLightCol, 0.15, 0.01
          );
          const rbL = f.pt(collapseOnRight ? (keepA1 + 0.14) : (keepA0 - 0.14), 1.02, wallT * 0.45);
          addBentRebarRod3D(mb, rbL[0], rbL[1], rbL[2], collapseOnRight ? 0.85 : -0.85, -0.18, f.outNz * 0.25, 0.20, -0.09, 0.11, rebarSteelCol, 0.78);
          const rbP2 = f.pt((pierStub0 + pierStub1) * 0.5, lowNotchY - 0.02, wallT * 0.5);
          addBentRebarRod3D(mb, rbP2[0], rbP2[1], rbP2[2], collapseOnRight ? -0.45 : 0.45, 0.72, -f.outNz * 0.25, 0.17, -0.08, 0.10, rebarSteelCol, 0.78);
          lowShellWinCount++;
          continue;
        }

        // Case C: Blown-out dark stairwell doorway on middle street bay (`relGxL === 1, c === 0`)
        const isBlownDoor = !isDiagTip && sideKey === 'S' && relGxL === 1 && c === 0;
        if (isBlownDoor) {
          const dU0 = pMid - Math.min(0.23, pW * 0.29);
          const dU1 = pMid + Math.min(0.23, pW * 0.29);
          const dY1 = 0.94;
          f.quadFace(bU0, dU0, -0.03, plinthTopL, 0.008, plinthCol, 0.11);
          f.quadFace(dU1, bU1, -0.03, plinthTopL, 0.008, plinthCol, 0.11);
          f.quadFace(pU0, dU0, plinthTopL, lintelYL, 0.0, pCol, 0.14);
          f.quadFace(dU1, pU1, plinthTopL, lintelYL, 0.0, pCol, 0.14);
          f.weatheredFace(dU0, dU1, dY1, lintelYL, pCol, true, false);
          f.revealInward(dU0, dU1, 0.05, dY1, 0.0, wallT, null, revealSillCol, breachCharVoidCol, 0.06);
          f.quadFace(dU0, dU1, 0.05, dY1, wallT - 0.01, breachCharVoidCol, 0.04, 0.0);
        } else {
          // Plinth + basement vent + pitch-dark blown rectangular 1st-floor window with heavy soot above splintered lintel
          const vU0 = pMid - 0.085, vU1 = pMid + 0.085;
          f.panelWithOpening(bU0, bU1, -0.03, plinthTopL, vU0, vU1, 0.11, 0.18, 0.008, plinthCol, 0.11);
          f.quadFace(vU0, vU1, 0.11, 0.18, 0.034, plinthVentVoid, 0.04);

          const wHalf = Math.min(0.212, pW * 0.275);
          const wU0 = pMid - wHalf, wU1 = pMid + wHalf;
          const wY0 = 0.42, wY1 = 0.89;
          const wD = 0.052;
          f.panelWithOpening(pU0, pU1, plinthTopL, lintelYL, wU0, wU1, wY0, wY1, 0.0, pCol, 0.14, { balcony: false, soot: true, slabAbove: false });
          f.revealInward(wU0, wU1, wY0, wY1, 0.0, wD, fractureLightCol, fractureLightCol, breachCharVoidCol, 0.08);
          f.quadFace(wU0, wU1, wY0, wY1, wD, breachCharVoidCol, 0.04, 0.0);
          // Splintered concrete lintel spall notch + heavy upward soot fan above blown window
          f.weatheredFace(wU0 - 0.05, wU1 + 0.05, wY1, lintelYL, shadeCol(pCol, 0.82), true, false);
          const stubCol = shadeCol(framePaintWeath, 0.46);
          f.quadFace(wU0, wU0 + 0.024, wY0, wY1, wD - 0.012, stubCol, 0.09);
          if ((bHash & 1) === 0) f.quadFace(wU1 - 0.024, wU1, wY0, wY0 + (wY1 - wY0) * 0.58, wD - 0.012, stubCol, 0.09);
          emitOrientedQuad(
            f.pt(wU0 - 0.012, wY0 + 0.004, wD),
            f.pt(wU1 + 0.012, wY0 + 0.004, wD),
            f.pt(wU1 + 0.012, wY0 - 0.010, -0.014),
            f.pt(wU0 - 0.012, wY0 - 0.010, -0.014),
            f.outNx * 0.25, 0.968, f.outNz * 0.25,
            shadeCol(sillDripTopCol, 0.78), 0.15, 0.01
          );
          lowShellWinCount++;
        }

        emitOrientedQuad(f.pt(pU1, floorTop, wallT), f.pt(pU0, floorTop, wallT), f.pt(pU0, lintelYL, wallT), f.pt(pU1, lintelYL, wallT), -f.outNx, 0, -f.outNz, breachCharWallCol, 0.06, 0.0);
        f.quadFace(bU0, bU1, lintelYL, lintelYL + 0.034, 0.016, seamMortarCol, 0.07);

        // Wide organic height profile across [0.84 .. 1.61u] (strictly <= 1.62u!) — tall corner peaks on West alley end & SE corner, deep dips between!
        let crestA, crestB;
        if (isDiagTip) {
          crestA = c === 0 ? 1.56 : 1.16;
          crestB = c === 0 ? 1.28 : 0.88;
        } else if (relGxL === 0 && (sideKey === 'W' || (sideKey === 'S' && c === 0) || (sideKey === 'N' && c === 0))) {
          // West alley corner remnant peaking at 1.52..1.61u (`<= 1.62u`)!
          crestA = +(1.54 + ((bHash & 3) * 0.022)).toFixed(3);
          crestB = +(1.30 + (((bHash >>> 2) & 3) * 0.045)).toFixed(3);
        } else if (relGxL === 2 && ((sideKey === 'S' && c === 1) || (sideKey === 'E' && relGyL === 1))) {
          // South-East street corner tooth `1.38..1.52u` dropping toward North-East `0.86..1.12u`
          crestA = +(1.14 + ((bHash & 3) * 0.05)).toFixed(3);
          crestB = +(1.40 + (((bHash >>> 3) & 3) * 0.04)).toFixed(3);
        } else {
          // Jagged broken mid-wall silhouette oscillating sharply between `0.86u` and `1.44u` (0 flat level lines!)
          const wave = ((gx * 3 + gy * 5 + c * 7 + sideSaltL) % 4);
          crestA = wave === 0 ? 1.42 : wave === 1 ? 0.92 : wave === 2 ? 1.28 : 1.06;
          crestB = wave === 0 ? 0.96 : wave === 1 ? 1.36 : wave === 2 ? 0.88 : 1.32;
        }
        maxShellCrestY = Math.max(maxShellCrestY, crestA, crestB);

        const splitU = pU0 + pW * (0.38 + ((bHash & 3) * 0.07));
        const ty0 = lintelYL + 0.034;
        if (crestA > ty0 + 0.03) emitLowWallSlice(f, pU0, splitU - 0.025, ty0, crestA, topCol, true);
        if (crestB > ty0 + 0.03) emitLowWallSlice(f, splitU + 0.025, pU1, ty0, crestB, topCol, true);

        const highToothY = Math.max(crestA, crestB);
        const highToothU = crestA >= crestB ? (pU0 + splitU) * 0.5 : (splitU + pU1) * 0.5;
        const rbPt = f.pt(highToothU, highToothY - 0.02, wallT * 0.5);
        addBentRebarRod3D(mb, rbPt[0], rbPt[1], rbPt[2], -f.outNx * 0.32 + (((bHash >>> 4) & 1) ? 0.32 : -0.32), 0.78, -f.outNz * 0.32, 0.19, -0.09, 0.11, rebarSteelCol, 0.78);
      }

      for (let c = 0; c <= colsL; c++) {
        const jC = f.spanMin + c * bayStepL;
        const j0 = Math.max(f.spanMin, jC - 0.018);
        const j1 = Math.min(f.spanMax, jC + 0.018);
        if (j1 - j0 > 0.004) f.quadFace(j0, j1, plinthTopL, lintelYL * 0.82, 0.016, seamMortarCol, 0.07);
      }
    };

    if (!joinS) emitLowShellFace('S');
    if (!joinN) emitLowShellFace('N');
    if (!joinW) emitLowShellFace('W');
    if (!joinE) emitLowShellFace('E');

    // 2. Step 5.1: Thin 1-464 cellular apartment room partitions (t = 0.088u, dusty-ash luma = 22..36 with open interior doorways)
    //    + physically supported thin ribbed ceiling slabs leaning at one end on wall/partition ledges & at the other on floor/talus!
    const partT = 0.088;
    const limX0 = joinW ? -0.96 : (edgeW + 0.13);
    const limX1 = joinE ?  0.96 : (edgeE - 0.13);
    const limZ0 = joinN ? -0.96 : (edgeN + 0.13);
    const limZ1 = joinS ?  0.96 : (edgeS - 0.13);
    const emitSupportedLowSlab = (wantX, sy, wantZ, sw, sd, rX, rZ, rY, shadeK = 1.0) => {
      const extR = Math.min(0.54, sw * 0.40 + sd * 0.22);
      const sx = Math.max(limX0 + extR, Math.min(limX1 - extR, wantX));
      const sz = Math.max(limZ0 + extR, Math.min(limZ1 - extR, wantZ));
      const safeW = Math.min(sw, Math.max(0.48, (limX1 - limX0) - 0.20));
      const safeD = Math.min(sd, Math.max(0.38, (limZ1 - limZ0) - 0.20));
      const topC = shadeCol(fractureSlabTopCol, shadeK);
      mb.addBox(sx, sy, sz, safeW, 0.092, safeD, fractureLightCol, {
        topCol: topC, sideCol: fractureSideBright, noBottom: true,
        rotX: rX, rotZ: rZ, rotY: rY, spec: 0.13
      });
      for (const ribOff of [-0.14, 0.14]) {
        mb.addBox(sx, sy + 0.048, sz + ribOff * safeD * 0.8, safeW * 0.90, 0.008, 0.026, brokenFloorCol, {
          rotX: rX, rotZ: rZ, rotY: rY, noBottom: true, spec: 0.12
        });
      }
    };

    const tSign = ((gx + gy) & 1) === 0 ? 1 : -1;
    if (isDiagTip) {
      mb.addBox(xMin + 0.54, floorTop + 0.44, cz - 0.12, 0.84, 0.88, partT, breachCharPartCol, {
        topCol: fractureLightCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12
      });
      mb.addBox(cx - 0.24, floorTop + 0.38, zMin + 0.54, partT, 0.76, 0.82, breachCharWallCol, {
        topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
      });
      mb.addBox(cx + 0.10, 0.24, cz + 0.08, 1.18, 0.40, 1.14, breachCharWallCol, {
        topCol: shadeCol(fractureSlabTopCol, 0.82), sideCol: breachCharPartCol, noBottom: true,
        taperTopX: 0.44, taperTopZ: 0.46, rotY: 0.20, spec: 0.12
      });
      emitSupportedLowSlab(cx - 0.16, 0.62, cz - 0.14, 1.08, 0.62,  0.30, -0.38,  0.14, 0.96);
      emitSupportedLowSlab(cx + 0.14, 0.32, cz + 0.10, 0.94, 0.56,  0.20, -0.26, -0.18, 0.90);
      addBentRebarRod3D(mb, cx + 0.18, 0.64, cz + 0.10, 0.76, -0.26, 0.46, 0.18, -0.09, 0.10, rebarSteelCol, 0.78);
    } else {
      const pH_ew = 0.88 + ((sHash & 3) * 0.07);
      const pH_ns = 0.76 + (((sHash >>> 2) & 3) * 0.08);
      const ewSpanL = Math.max(0.32, w * 0.36);
      const ewSpanR = Math.max(0.30, w * 0.30);
      mb.addBox(xMin + 0.12 + ewSpanL * 0.5, floorTop + (pH_ew - floorTop) * 0.5, cz - 0.04, ewSpanL, pH_ew - floorTop, partT, breachCharPartCol, {
        topCol: fractureLightCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12
      });
      mb.addBox(xMax - 0.12 - ewSpanR * 0.5, floorTop + (pH_ew * 0.86 - floorTop) * 0.5, cz - 0.04, ewSpanR, pH_ew * 0.86 - floorTop, partT, breachCharPartCol, {
        topCol: fractureLightCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12
      });
      const nsDoorSplit = Math.min(0.46, d * 0.28);
      mb.addBox(cx - 0.06, floorTop + (pH_ns - floorTop) * 0.5, zMin + 0.14 + nsDoorSplit * 0.5, partT, pH_ns - floorTop, nsDoorSplit, breachCharWallCol, {
        topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
      });
      mb.addBox(cx - 0.06, floorTop + (pH_ns * 0.88 - floorTop) * 0.5, zMax - 0.14 - nsDoorSplit * 0.5, partT, pH_ns * 0.88 - floorTop, nsDoorSplit, breachCharWallCol, {
        topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
      });

      if (relGxL >= 2) {
        mb.addBox(cx + 0.12, floorTop + 0.20, cz + 0.06, 0.96, 0.36, 0.88, ruin1x1BurnBaseB, {
          topCol: shadeCol(fractureSlabTopCol, 0.82), sideCol: breachCharWallCol, noBottom: true,
          taperTopX: 0.44, taperTopZ: 0.46, rotY: 0.18, spec: 0.12
        });
        emitSupportedLowSlab(cx - 0.10, floorTop + 0.54, cz - 0.04, 1.04, 0.62, 0.22, -0.34,  0.14, 0.96);
        emitSupportedLowSlab(cx + 0.18, floorTop + 0.30, cz + 0.08, 0.86, 0.52, 0.16, -0.24, -0.20, 0.90);
      } else if (relGxL === 1 && relGyL === 0) {
        emitSupportedLowSlab(cx + 0.14, floorTop + 0.44, cz - 0.10, 0.92, 0.54, 0.26, -0.22, 0.12, 0.93);
      }
      addBentRebarRod3D(mb, cx + 0.18 * tSign, pH_ew - 0.04, cz - 0.04, 0.74 * tSign, 0.24, 0.38, 0.17, -0.08, 0.10, rebarSteelCol, 0.78);

      if (cellInfo.hasSandbagTarpPost) {
        const sbColA = [0.43, 0.37, 0.26];
        const sbColB = [0.37, 0.32, 0.22];
        const tarpTop = [0.25, 0.28, 0.17];
        const tarpSide = [0.20, 0.23, 0.14];
        const postWood = [0.23, 0.18, 0.12];
        const zFront = 0.910;
        const zBack = edgeS + 0.035;
        const postX0 = -0.66, postX1 = 0.60;
        mb.addSandbagRow(postX0, 0.030, zFront, postX1, zFront, 5, 4, sbColA, 0.044);
        mb.addSandbagRow(postX0 - 0.03, 0.030, zBack + 0.04, postX0 - 0.03, zFront - 0.03, 2, 3, sbColB, 0.040);
        mb.addSandbagRow(postX1 + 0.03, 0.030, zBack + 0.04, postX1 + 0.03, zFront - 0.03, 2, 3, sbColB, 0.040);
        for (const px of [postX0 + 0.03, postX1 - 0.03]) {
          mb.addBox(px, 0.50, zBack + 0.03, 0.044, 0.96, 0.044, postWood, { noBottom: true, spec: 0.08 });
          mb.addBox(px, 0.45, zFront - 0.03, 0.044, 0.86, 0.044, postWood, { noBottom: true, spec: 0.08 });
        }
        const tarpCz = (zBack + zFront) * 0.5;
        const tarpD = Math.max(0.24, (zFront - zBack) + 0.06);
        mb.addBox((postX0 + postX1) * 0.5, 0.95, tarpCz, (postX1 - postX0) + 0.12, 0.038, tarpD, tarpSide, {
          topCol: tarpTop, rotX: 0.16, noBottom: true, spec: 0.08, heat: 0.01
        });
      }
    }

    // Strictly <= 1.66m (<= 1.68m < 1.75m auto-cutaway lock!)
    const safeFullH = Math.min(1.65, +(maxShellCrestY + 0.04).toFixed(3));
    return {
      fullHeight: safeFullH,
      floors: 1,
      damage255: {
        hasAssaultBreach: true,
        breachKind: 'corner_slab',
        breachSides: ['S', 'N', 'E', 'W'],
        doorSide: (!joinS && gx === cl.minGx + 1) ? 'S' : null,
        upperMidWindows: 0,
        balconies1464Count: 0,
        blindEndWallFacesCount: 0,
        windowFrames1464Count: lowShellWinCount,
        sootPlumes: lowShellWinCount,
        hasGraffitiStencil: false,
        shrapnelPockmarks: 0,
        facadeAcUnits: 0,
        roofExhaustUnits: 0,
        roofVentShafts: 0,
        roofHorizontalDucts: 0,
        roofCylFans: 0
      },
      facadeSpec: {
        hs: +hs.toFixed(4),
        cxOff: +cx.toFixed(4),
        czOff: +cz.toFixed(4),
        w: +w.toFixed(4),
        d: +d.toFixed(4),
        xMin: +xMin.toFixed(4),
        xMax: +xMax.toFixed(4),
        zMin: +zMin.toFixed(4),
        zMax: +zMax.toFixed(4),
        extW: !joinW,
        extE: !joinE,
        extN: !joinN,
        extS: !joinS,
        isSingle1x1Tp: false,
        isLowRuinShell: true,
        graffitiRole: null,
        hasEntranceSouth: !joinS && gx === cl.minGx + 1,
        h: +maxShellCrestY.toFixed(3),
        yStart: plinthTopL,
        winH: 0.62,
        floors: 1,
        cols: 2,
        roofType: 'collapsed_open',
        clusterId: cl.id,
        roofSpec: { cxOff: +cx.toFixed(4), czOff: +cz.toFixed(4), w: +w.toFixed(4), d: +d.toFixed(4), yOff: safeFullH }
      }
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ARCHETYPE B: Unified 5-Story Light-Grey Soviet Panel Apartment Block (серия 1-464)
  //   + Stepped 4F->3F Collapsed Wing for isolated 1x2 strips (no roof parapet!)
  //   - Seamless 0.0u stitching across all shared internal cell edges & concave L-corners
  //   - Projecting 1-464 concrete balconies (<= 0.12u <= 0.13u) on floors 2..5 along walls >= 2 cells
  //   - Deep vertex AO under balcony slabs, in window reveals, and in inter-panel mortar seams
  // ═══════════════════════════════════════════════════════════════════════════
  const plinthTop = floors === 5 || shattered ? 0.51 : 0.34;
  const friezeH = isOpenMultiTop ? 0.06 : PANEL_ATTIC_H;
  const storiesSpanH = h - plinthTop - friezeH;
  const floorH = storiesSpanH / Math.max(1, floors);
  const seamW = 0.038;
  const seamH = 0.044;
  const seamD = 0.020;
  const winDepth = 0.106;

  const doorSide = isStepped1x2
    ? ((isEnterable || (cellIdx % 2 === 0)) ? (faceRunS >= 2 ? 'S' : faceRunN >= 2 ? 'N' : faceRunE >= 2 ? 'E' : faceRunW >= 2 ? 'W' : null) : null)
    : (cellInfo.assignedDoorSide || null);

  let cellUpperMidWindows = 0;
  let cellRoofVentShafts = 0;
  let cellBalconiesCount = 0;
  let cellBlindEndWallsCount = 0;
  let cellWindowFramesCount = 0;
  let cellSootPlumesCount = 0;
  const graffitiRole = cellInfo.graffitiRole;

  // Subtle upward-tilted top-edge chamfer highlight on the lower precast slab right under each horizontal floor seam!
  const emitPanelTopChamferHighlight = (f, u0, u1, yTop, pCol) => {
    if (u1 - u0 < 0.02) return;
    const chamH = 0.030;
    const y0 = yTop - chamH;
    const hiCol = [
      Math.min(0.46, pCol[0] * 1.11),
      Math.min(0.47, pCol[1] * 1.11),
      Math.min(0.48, pCol[2] * 1.11)
    ];
    const bNx = f.outNx * 0.82;
    const bNy = 0.57;
    const bNz = f.outNz * 0.82;
    const q0 = f.pt(u0, y0, 0.0);
    const q1 = f.pt(u1, y0, 0.0);
    const q2 = f.pt(u1, yTop, 0.008);
    const q3 = f.pt(u0, yTop, 0.008);
    const ux = q1[0] - q0[0], uy = q1[1] - q0[1], uz = q1[2] - q0[2];
    const vx = q2[0] - q0[0], vy = q2[1] - q0[1], vz = q2[2] - q0[2];
    const cnx = uy * vz - uz * vy, cny = uz * vx - ux * vz, cnz = ux * vy - uy * vx;
    if (cnx * f.outNx + cny * 0.2 + cnz * f.outNz >= 0) {
      mb.pushVertex(q0[0], q0[1], q0[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q1[0], q1[1], q1[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q2[0], q2[1], q2[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q0[0], q0[1], q0[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q2[0], q2[1], q2[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q3[0], q3[1], q3[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
    } else {
      mb.pushVertex(q0[0], q0[1], q0[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q2[0], q2[1], q2[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q1[0], q1[1], q1[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q0[0], q0[1], q0[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q3[0], q3[1], q3[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
      mb.pushVertex(q2[0], q2[1], q2[2], bNx, bNy, bNz, hiCol, 0.16, 0.03);
    }
  };

  // Step 4.3b: Ultra-light flat face T-frame + thin bottom sill (`noBack: true, noBottom: true` -> 30-36 verts vs 60, 0 hidden faces!)
  const emitSovietWindowFrameAndSill = (f, wU0, wU1, wY0, wY1, wDepth, isStairwellWin, pHash, isBurnedOut = false) => {
    const baseFrame = ((pHash >>> 2) & 1) === 0 ? framePaintLight : framePaintWeath;
    const fCol = isBurnedOut ? shadeCol(baseFrame, 0.50) : baseFrame;
    const mulD = wDepth - 0.012;
    const borderT = 0.032;
    const barHalf = 0.018;
    const wMidU = (wU0 + wU1) * 0.5;
    const innerU0 = wU0 + borderT;
    const innerU1 = wU1 - borderT;
    const innerY0 = wY0 + 0.014;
    const innerY1 = wY1 - borderT;

    // 3 outer visible perimeter strips (Left, Right, Top — bottom sits behind the drip sill!)
    f.quadFace(wU0, innerU0, wY0, wY1, mulD, fCol, 0.13);
    f.quadFace(innerU1, wU1, wY0, wY1, mulD, fCol, 0.13);
    f.quadFace(innerU0, innerU1, innerY1, wY1, mulD, fCol, 0.13);

    if (!isBurnedOut && innerU1 - innerU0 > 0.05 && innerY1 - innerY0 > 0.05) {
      const transomY = wY0 + (wY1 - wY0) * (isStairwellWin ? 0.62 : 0.75);
      const tY0 = Math.max(innerY0 + 0.02, transomY - barHalf);
      const tY1 = Math.min(innerY1 - 0.02, transomY + barHalf);
      f.quadFace(innerU0, innerU1, tY0, tY1, mulD - 0.002, fCol, 0.14);
      f.quadFace(wMidU - barHalf, wMidU + barHalf, innerY0, tY0, mulD - 0.002, fCol, 0.14);
    }

    const sU0 = wU0 - 0.012;
    const sU1 = wU1 + 0.012;
    emitOrientedQuad(
      f.pt(sU0, wY0 + 0.005, wDepth),
      f.pt(sU1, wY0 + 0.005, wDepth),
      f.pt(sU1, wY0 - 0.014, -0.061),
      f.pt(sU0, wY0 - 0.014, -0.061),
      f.outNx * 0.35, 0.936, f.outNz * 0.35,
      isBurnedOut ? shadeCol(sillDripTopCol, 0.74) : sillDripTopCol,
      0.18,
      0.02
    );
    f.quadFace(sU0,sU1,wY0-0.047,wY0-0.014,-0.061,[0.48,0.47,0.445],0.14);
    cellWindowFramesCount++;
  };


  const emitConcaveCornerPier = (sideKey, u0, u1) => {
    if (u1 - u0 < 0.02) return;
    const f = makeFaceEmitter(sideKey, u0, u1);
    f.quadFace(u0, u1, -0.04, plinthTop, 0.010, plinthCol, 0.11);
    for (let fl = 0; fl < floors; fl++) {
      const pY0 = plinthTop + fl * floorH + seamH * 0.5;
      const pY1 = plinthTop + (fl + 1) * floorH - seamH * 0.5;
      const pCol = samplePanel1464Col(fl, gx + gy, sideKey.charCodeAt(0));
      f.quadFace(u0, u1, pY0, pY1, 0.0, pCol, 0.14);
      emitPanelTopChamferHighlight(f, u0, u1, pY1, pCol);
    }
    const frY0 = plinthTop + floors * floorH + seamH * 0.5;
    if (h > frY0 + 0.005) {
      f.quadFace(u0, u1, frY0, h, 0.0, samplePanel1464Col(floors, gx + gy, sideKey.charCodeAt(0)), 0.14);
    }
    for (let fl = 0; fl <= floors; fl++) {
      const sCenter = plinthTop + fl * floorH;
      const sY0 = Math.max(plinthTop, sCenter - seamH * 0.5);
      const sY1 = Math.min(h, sCenter + seamH * 0.5);
      f.quadFace(u0, u1, sY0, sY1, seamD * 0.5, seamMortarCol, 0.07);
    }
  };

  const emitKhrushchevkaFace = (sideKey) => {
    const f = makeFaceEmitter(sideKey);
    const compact = f.isZ && floors === 5 && cl.spanW === 3;
    const cols = compact && gx !== cl.minGx + 1 ? 1 : 2;
    const bayStep = f.span / cols;
    const sideSalt = sideKey.charCodeAt(0) * 31;
    const faceRun = sideKey === 'S' ? faceRunS : sideKey === 'N' ? faceRunN : sideKey === 'W' ? faceRunW : faceRunE;
    const isBlindEndWall1464 = !f.isZ && faceRun === 1;
    if (isBlindEndWall1464) cellBlindEndWallsCount++;
    const hasDoorOnFace = !isBlindEndWall1464 && (doorSide === sideKey);
    const doorCol = (gx + gy) % cols;
    const has1464BalconiesOnFace = f.isZ && floors === 5 && !isOpenMultiTop && !cl.isEastBackGutted;

    // 1. Low dark-grey concrete foundation plinth [-0.04 .. plinthTop] at depth 0.010 with small rectangular basement vents (продухи)
    const plinthD = 0.010;
    const ventY0 = 0.125, ventY1 = 0.195;
    const entBayU0 = f.spanMin + doorCol * bayStep;
    const entBayMid = entBayU0 + bayStep * 0.5;
    const entU0 = entBayMid - Math.min(0.24, bayStep * 0.30);
    const entU1 = entBayMid + Math.min(0.24, bayStep * 0.30);

    const isCavedPlinthBay = (colIdx) => {
      if (cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact' && !joinS && gx === cl.maxGx - 1 && sideKey === 'S' && colIdx === 1) return true;
      if (cl.isEastFrontCascade && !joinS && sideKey === 'W' && colIdx === 1) return true;
      return false;
    };

    for (let c = 0; c < cols; c++) {
      if (isCavedPlinthBay(c)) continue;
      const bU0 = f.spanMin + c * bayStep;
      const bU1 = bU0 + bayStep;
      if (isRightRuinWreckNook && (sideKey === 'S' || (sideKey === 'W' && c === 1))) {
        f.quadFace(bU0, bU1, -0.04, 0.075, plinthD, plinthCol, 0.11);
        f.revealInward(bU0, bU1, 0.074, 0.075, 0.0, plinthD, fractureLightCol, null, null, 0.12);
      } else if (hasDoorOnFace && c === doorCol) {
        f.quadFace(bU0, entU0, -0.04, plinthTop, plinthD, plinthCol, 0.11);
        f.quadFace(entU1, bU1, -0.04, plinthTop, plinthD, plinthCol, 0.11);
        f.quadFace(entU0, entU1, -0.04, 0.055, plinthD, plinthCol, 0.11);
      } else {
        const vMid = (bU0 + bU1) * 0.5;
        const vU0 = vMid - 0.095, vU1 = vMid + 0.095;
        f.panelWithOpening(bU0, bU1, -0.04, plinthTop, vU0, vU1, ventY0, ventY1, plinthD, plinthCol, 0.11);
        f.revealInward(vU0, vU1, ventY0, ventY1, plinthD, 0.048, revealTopCol, plinthCol, revealSideCol, 0.09);
        f.quadFace(vU0, vU1, ventY0, ventY1, 0.048, plinthVentVoid, 0.04);
      }
    }
    const plSpanMin = isCavedPlinthBay(0) ? (f.spanMin + bayStep) : f.spanMin;
    const plSpanMax = isCavedPlinthBay(cols - 1) ? (f.spanMax - bayStep) : f.spanMax;
    if (plSpanMax > plSpanMin + 0.05) {
      if (!hasDoorOnFace) {
        f.revealInward(plSpanMin, plSpanMax, plinthTop - 0.001, plinthTop, 0.0, plinthD, revealTopCol, null, null, 0.10);
      } else {
        if (entU0 > plSpanMin + 0.02) f.revealInward(plSpanMin, Math.min(plSpanMax, entU0), plinthTop - 0.001, plinthTop, 0.0, plinthD, revealTopCol, null, null, 0.10);
        if (plSpanMax > entU1 + 0.02) f.revealInward(Math.max(plSpanMin, entU1), plSpanMax, plinthTop - 0.001, plinthTop, 0.0, plinthD, revealTopCol, null, null, 0.10);
      }
    }

    // 2. Crisp horizontal & vertical inter-panel mortar seam grooves at depth = seamD (0.018)
    //    (Clipped cleanly out of carved 4-5F corner breaches & open 1x2 wing tops so 0 dark floating mortar lines hang in thin air!)
    const isBreachedFace = Boolean(
      (breachCorner === 'SE' && (sideKey === 'S' || sideKey === 'E')) ||
      (breachCorner === 'SW' && (sideKey === 'S' || sideKey === 'W')) ||
      (midFacadeScar && sideKey === 'S') ||
      (leftParapetBreach && sideKey === 'S') ||
      isOpen1x2Half ||
      isOpenMultiTop
    );
    const isBayBlownAt = (flIdx, colIdx) => {
      if (isRightRuinWreckNook && flIdx === 0 && (sideKey === 'S' || (sideKey === 'W' && colIdx === 1))) return true;
      if (midFacadeScar && sideKey === 'S' && (flIdx === 2 || flIdx === 3)) return true;
      if (leftParapetBreach && sideKey === 'S' && flIdx === 4) return true;
      if (isSkeleton3F) {
        // Corpus 6 (Rear-Right 3x2): Preserve standing 3-storey +Z street wall with blown windows; shear upper 3F rear/side edges jaggedly!
        if (sideKey === 'N' && flIdx >= 2) return true;
        if ((sideKey === 'E' || sideKey === 'W') && flIdx >= 2 && colIdx === 0) return true;
        return false;
      }
      if (isOpen1x2Half && flIdx >= 1) return true;
      if (cl.isEastFrontCascade) {
        // Indented SW corner `(17, 9)` (`!joinS`) + ragged 3F->1F broken West/North profile on `(17, 8)` (`joinS`)
        if (!joinS) return sideKey === 'S' || (sideKey === 'W' && colIdx === 1);
        if (sideKey === 'W') return flIdx >= 2 || (flIdx === 1 && colIdx === 1);
        if (sideKey === 'N') return flIdx >= 2 && colIdx === 0;
        return false;
      }
      if (cl.isEastBackGutted) {
        // Left half (wx = 30.0..33.2) collapses diagonally down to 1.4..2.2F; right half (wx = 33.2..36.0) rises in jagged steps to 3.5..4.4F!
        const relGx = gx - cl.minGx;
        if (!joinS) {
          if (sideKey === 'S') {
            if (relGx === 0) return flIdx >= 1;
            if (relGx === 1) return colIdx === 0 ? flIdx >= 1 : flIdx >= 3;
            return colIdx === 0 ? flIdx >= 3 : flIdx >= 4;
          }
          if (sideKey === 'W') return flIdx >= 1;
          if (sideKey === 'E') return flIdx >= 4;
        } else {
          if (sideKey === 'W') return flIdx >= 1;
          if (sideKey === 'N') {
            if (relGx === 0) return flIdx >= 2;
            if (relGx === 1) return colIdx === 0 ? flIdx >= 2 : flIdx >= 3;
            return flIdx >= 4;
          }
          if (sideKey === 'E') return flIdx >= 4;
        }
        return false;
      }
      if (cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact') {
        if (gx < cl.maxGx) {
          // (4, 8) north row: intact 5F north wall under surviving NW diagonal roof; (4, 9) south row: caved-in right bay (col=1) + diagonal 2F..3F left bay!
          if (joinS) return false;
          return (colIdx === 1) || (colIdx === 0 && flIdx >= 2);
        }
        // (5, 9) SE corner is fully collapsed; (5, 8) NE rear wall keeps 1F..3F (and 4F on left bay) while E gable is sculpted by addJaggedWallCrown3D!
        if (!joinS) return true;
        if (sideKey === 'N') return flIdx >= 3;
        return true;
      }
      if (isSteppedCascade) {
        if (cl.isEastBackGutted && sideKey === 'S') return flIdx >= 2;
        if (flIdx === floors - 1) return true;
        if (floors >= 3 && flIdx === floors - 2 && colIdx === 1 && (sideKey === 'S' || sideKey === 'E' || sideKey === 'N')) return true;
      }
      if (isStepped1x2 && floors === 4 && flIdx >= 3) {
        if ((connS && (sideKey === 'E' || sideKey === 'W') && colIdx === 1) ||
            (connN && (sideKey === 'E' || sideKey === 'W') && colIdx === 0) ||
            (connE && (sideKey === 'S' || sideKey === 'N') && colIdx === 1) ||
            (connW && (sideKey === 'S' || sideKey === 'N') && colIdx === 0)) {
          return true;
        }
      }
      if (cl.hasRightAlleyDiagonalCollapse && breachCorner === 'SE') {
        // On `(3, 9)` (`wx = 6.0..8.0m`): `1F..3F` stand intact, while `4F..5F` right bay (`wx ~ 7.26..8.0m`) tears diagonally into the crater!
        if (sideKey === 'S') return flIdx >= 3 && colIdx === 1;
        return false;
      }
      if (!breachCorner || flIdx < 3) return false;
      if (breachCorner === 'SE') {
        if (sideKey === 'S') return colIdx === 1 || (flIdx === 4 && colIdx === 0);
        if (sideKey === 'E') return colIdx === 1 || (flIdx === 4 && colIdx === 0);
      } else if (breachCorner === 'SW') {
        if (sideKey === 'S') return colIdx === 0 || (flIdx === 4 && colIdx === 1);
        if (sideKey === 'W') return colIdx === 1 || (flIdx === 4 && colIdx === 0);
      }
      return false;
    };

    // Per-bay mortar-seam clipping: NEVER draw vertical or horizontal black mortar seams across blown `isBayBlownAt(fl, c)` bays!
    for (let c = 0; c <= cols; c++) {
      const jCenter = f.spanMin + c * bayStep;
      const isCentralDeformJoint = isBlindEndWall1464 && c === 1;
      const vHalfW = isCentralDeformJoint ? 0.030 : (seamW * 0.5);
      const vDepth = isCentralDeformJoint ? (seamD + 0.008) : seamD;
      const jU0 = Math.max(f.spanMin, jCenter - vHalfW);
      const jU1 = Math.min(f.spanMax, jCenter + vHalfW);
      if (jU1 - jU0 <= 0.004) continue;
      for (let fl = 0; fl < floors; fl++) {
        const leftIntact  = (c > 0)    ? !isBayBlownAt(fl, c - 1) : true;
        const rightIntact = (c < cols) ? !isBayBlownAt(fl, c)     : true;
        const anyAdj = (c > 0 && !isBayBlownAt(fl, c - 1)) || (c < cols && !isBayBlownAt(fl, c));
        if (!leftIntact || !rightIntact || !anyAdj) continue;
        const segY0 = plinthTop + fl * floorH;
        const segY1 = Math.min(h, plinthTop + (fl + 1) * floorH);
        f.quadFace(jU0, jU1, segY0, segY1, vDepth, seamMortarCol, 0.07);
      }
    }
    for (let fl = 0; fl <= floors; fl++) {
      const sCenter = plinthTop + fl * floorH;
      const sY0 = Math.max(plinthTop, sCenter - seamH * 0.5);
      const sY1 = Math.min(h, sCenter + seamH * 0.5);
      for (let c = 0; c < cols; c++) {
        const belowOk = (fl === 0)      ? true : !isBayBlownAt(fl - 1, c);
        const aboveOk = (fl === floors) ? true : !isBayBlownAt(fl, c);
        if (!belowOk || !aboveOk) continue;
        const segU0 = f.spanMin + c * bayStep;
        const segU1 = segU0 + bayStep;
        if (hasDoorOnFace && fl === 0) {
          if (entU0 > segU0 + 0.005) f.quadFace(segU0, Math.min(segU1, entU0), sY0, sY1, seamD, seamMortarCol, 0.07);
          if (segU1 > entU1 + 0.005) f.quadFace(Math.max(segU0, entU1), segU1, sY0, sY1, seamD, seamMortarCol, 0.07);
        } else {
          f.quadFace(segU0, segU1, sY0, sY1, seamD, seamMortarCol, 0.07);
        }
      }
    }

    // 3. Precast concrete wall panels across all stories (fl = 0..floors-1, c = 0..1)
    const cellCoordAlongFace = (sideKey === 'S' || sideKey === 'N') ? gx : gy;
    for (let fl = 0; fl < floors; fl++) {
      const pY0 = plinthTop + fl * floorH + seamH * 0.5;
      const pY1 = plinthTop + (fl + 1) * floorH - seamH * 0.5;
      const pH = pY1 - pY0;

      for (let c = 0; c < cols; c++) {
        const rawU0 = f.spanMin + c * bayStep;
        const rawU1 = rawU0 + bayStep;
        const leftSeamHalf = (isBlindEndWall1464 && c === 1) ? 0.030 : (seamW * 0.5);
        const rightSeamHalf = (isBlindEndWall1464 && c === 0) ? 0.030 : (seamW * 0.5);
        const pU0 = rawU0 + leftSeamHalf;
        const pU1 = rawU1 - rightSeamHalf;
        const pMidU = (pU0 + pU1) * 0.5;
        const globalPanelCol = cellCoordAlongFace * 2 + c;
        const pHash = hashBldg255(gx * 19 + gy * 23, fl * 11 + c * 7 + sideSalt, 6101);
        const isUnderBreachBay = Boolean(
          breachCorner && fl === 2 &&
          ((breachCorner === 'SE' && (sideKey === 'S' || sideKey === 'E') && c === 1) ||
           (breachCorner === 'SW' && ((sideKey === 'S' && c === 0) || (sideKey === 'W' && c === 1))))
        );
        const pCol = samplePanel1464Col(fl, globalPanelCol, sideSalt);

        // Step 5.1f-r: Realistic stepped concrete panel fractures (`0.22m` `#707578` cross-section, half-window reveal & `#17181a` soot plumes; ZERO triangle needles!)
        if (isBayBlownAt(fl, c)) {
          if (isCavedPlinthBay(c) && fl === 0) continue;
          if ((cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact') || cl.isEastBackGutted) continue;
          if (cl.hasRightAlleyDiagonalCollapse && !collapseMode && fl >= 4 && c === 1 && false) continue;
          const isOuterCornerBay = Boolean(
            isOpen1x2Half ||
            (isStepped1x2 && floors === 4) ||
            (isSteppedCascade && c === 1) ||
            (breachCorner === 'SE' && c === 1) ||
            (breachCorner === 'SW' && ((sideKey === 'S' && c === 0) || (sideKey === 'W' && c === 1)))
          );
          const panelThick = 0.23; // chunky 0.23..0.26m precast concrete panel fracture cross-section!
          const spallBrightC = [0.398, 0.414, 0.428]; // #8b9094 dry exposed concrete fracture
          const sootStreakC  = [0.032, 0.034, 0.038]; // #161719 narrow gunpowder soot tongue
          const isScarOrLeftBreach = Boolean((midFacadeScar || leftParapetBreach) && sideKey === 'S');
          let keepOnLeft = isScarOrLeftBreach ? (c === 0) : !(breachCorner === 'SW' && sideKey === 'S');
          if (cl.isEastFrontCascade && sideKey === 'S') keepOnLeft = false; // higher toward wx=36.0m (+X), stepping down toward SW corner!
          if (cl.isEastBackGutted && sideKey === 'S' && gx >= cl.minGx + 1) keepOnLeft = false; // V-notch rises toward east pier (+X)!
          const toothFrac = isScarOrLeftBreach
            ? 0.28
            : (cl.hasRightAlleyDiagonalCollapse
              ? (breachCorner === 'SE'
                ? (fl === 2 ? (c === 0 ? 0.84 : 0.32) : (fl === 3 ? 0.56 : 0.32))
                : (fl === 0 ? 0.68 : (c === 0 ? 0.54 : 0.24)))
              : (cl.isEastBackGutted
                ? (fl === 0 ? 0.66 : (c === 0 && gx === cl.minGx ? 0.64 : 0.36))
                : (cl.isEastFrontCascade
                  ? 0.72
                  : (isSteppedCascade
                    ? (c === 0 ? 0.78 : (fl === floors - 1 && floors >= 3 && isBayBlownAt(fl - 1, c) ? 0.28 : 0.54))
                    : (isOuterCornerBay ? (fl === 3 ? 0.42 : (isOpen1x2Half ? 0.44 : 0.24)) : 0.58)))));
          if (toothFrac > 0.05) {
            const fullSpanP = pU1 - pU0;
            const tSpan = fullSpanP * toothFrac;
            const seg1W = tSpan * 0.42;
            const seg2W = tSpan * 0.38;
            const seg3W = tSpan * 0.20;
            const hStepA = pH * 0.88;
            const hStepB = pH * 0.28; // half-window sill level!
            const hStepC = pH * 0.14;
            const sootPanelC = shadeCol(pCol, 0.82);
            const emitWallTooth = (u0, u1, y0, y1) => {
              if (u1 - u0 < 0.025 || y1 - y0 < 0.025) return;
              f.weatheredFace(u0, u1, y0, y1, sootPanelC, true, false);
              f.revealInward(u0, u1, y0, y1, 0.0, panelThick, null, spallBrightC, spallBrightC, 0.15);
              emitOrientedQuad(f.pt(u0, y1, panelThick), f.pt(u1, y1, panelThick), f.pt(u1, y1, 0.0), f.pt(u0, y1, 0.0), 0, 1, 0, spallBrightC, 0.15, 0.01);
              emitOrientedQuad(f.pt(u1, y0, panelThick), f.pt(u0, y0, panelThick), f.pt(u0, y1, panelThick), f.pt(u1, y1, panelThick), -f.outNx, 0, -f.outNz, [0.305, 0.278, 0.246], 0.09, 0.0);
            };
            if (keepOnLeft) {
              emitWallTooth(pU0, pU0 + seg1W, pY0, pY0 + hStepA);
              emitWallTooth(pU0 + seg1W, pU0 + seg1W + seg2W, pY0, pY0 + hStepB);
              emitWallTooth(pU0 + seg1W + seg2W, Math.min(pU1, pU0 + seg1W + seg2W + seg3W), pY0, pY0 + hStepC);
              // Splintered half-window wooden frame jamb & vertical soot streak
              if (seg2W > 0.12) {
                f.quadFace(pU0 + seg1W + 0.008, pU0 + seg1W + 0.036, pY0 + hStepB, pY0 + hStepA * 0.88, 0.06, shadeCol(framePaintWeath, 0.72), 0.12);
              }
              f.quadFace(pU0 + 0.02, pU0 + seg1W * 0.85, pY0 + hStepB, pY0 + hStepA, -0.005, sootStreakC, 0.05, 0.0);
            } else {
              emitWallTooth(pU1 - seg1W, pU1, pY0, pY0 + hStepA);
              emitWallTooth(pU1 - seg1W - seg2W, pU1 - seg1W, pY0, pY0 + hStepB);
              emitWallTooth(Math.max(pU0, pU1 - seg1W - seg2W - seg3W), pU1 - seg1W - seg2W, pY0, pY0 + hStepC);
              if (seg2W > 0.12) {
                f.quadFace(pU1 - seg1W - 0.036, pU1 - seg1W - 0.008, pY0 + hStepB, pY0 + hStepA * 0.88, 0.06, shadeCol(framePaintWeath, 0.72), 0.12);
              }
              f.quadFace(pU1 - seg1W * 0.85, pU1 - 0.02, pY0 + hStepB, pY0 + hStepA, -0.005, sootStreakC, 0.05, 0.0);
            }
          }
          continue;
        }

        const isBlindUpperGraffitiBand = Boolean(cl.isGraffitiUpperBlind && sideKey === 'S' && fl >= 3);
        if (isBlindEndWall1464 || isBlindUpperGraffitiBand) {
          if (isBlindEndWall1464) {
            f.revealInward(pU0, pU1, pY0, pY1, 0.0, seamD + 0.006, null, seamBevelAoCol, seamBevelAoCol, 0.08);
          }
          emitPanelTopChamferHighlight(f, pU0, pU1, pY1, pCol);
          f.quadFace(pU0, pU1, pY0, pY1, 0.0, pCol, 0.14);
          continue;
        }
        emitPanelTopChamferHighlight(f, pU0, pU1, pY1, pCol);

        // Case 3A: Ground-floor compact recessed stairwell entrance niche (strictly inside AABB!)
        if (fl === 0 && hasDoorOnFace && c === doorCol) {
          const nU0 = Math.max(pU0 + 0.04, entU0);
          const nU1 = Math.min(pU1 - 0.04, entU1);
          const nY0 = 0.055;
          const nY1 = pY1 - 0.085;
          const nDepth = 0.115;
          f.quadFace(pU0, nU0, pY0, pY1, 0.0, pCol, 0.14);
          f.quadFace(nU1, pU1, pY0, pY1, 0.0, pCol, 0.14);
          f.quadFace(nU0, nU1, nY1, pY1, 0.0, pCol, 0.14);
          f.revealInward(nU0, nU1, nY0, nY1, 0.0, nDepth, null, revealSillCol, revealSideCol, 0.12);
          const trY = nY1 - 0.13;
          f.quadFace(nU0, nU1, nY0, trY, nDepth, doorSteelCol, 0.16);
          f.quadFace(pMidU + 0.05, nU1 - 0.02, nY0, trY, nDepth - 0.005, plinthVentVoid, 0.08);
          f.quadFace(nU0 + 0.02, nU1 - 0.02, trY + 0.015, nY1 - 0.01, nDepth, nightGlassDeep, 0.14);
          f.quadFace(nU0, nU1, trY, trY + 0.018, nDepth - 0.008, framePaintWeath, 0.14);
          // Only the recessed entrance has a canopy, inside the balcony line.
          const reach = has1464BalconiesOnFace ? 0.39 : 0.10;
          const [ax, ay, az] = f.pt(pMidU, nY1 + 0.042, -reach/2);
          const canopyW = nU1 - nU0 + 0.13;
          mb.addBox(ax, ay, az, f.isZ ? canopyW : reach, 0.078, f.isZ ? reach : canopyW,
            balcSlabEdgeCol, { topCol: roofBitDark, noBottom: true, spec: 0.14 });
          for (const u of [nU0,nU1]) {
            mb.addBox(...f.pt(u,ay-0.115,-reach/3),f.isZ?0.07:reach*0.66,0.15,f.isZ?reach*0.66:0.07,
              revealSideCol,{noBottom:true});
          }
          continue;
        }

        if (fl >= 1) cellUpperMidWindows++;
        const stairBay = cl.isGraffitiUpperBlind && sideKey === 'E' && c === 0;
        const isStairwellCol = fl >= 1 && (stairBay || (hasDoorOnFace && c === doorCol));
        const pW = pU1 - pU0;
        const axis = (gx - cl.minGx)*2 + c;
        const balconyAxisMatch = compact ? cols === 1 : [0,1,4,5,7].includes(axis);
        const balconyBay = has1464BalconiesOnFace && !isStairwellCol && !(hasDoorOnFace && c === doorCol) && balconyAxisMatch;
        const wantProjectingBalcony = balconyBay && fl >= 1 && !isSkeleton3F && !(isSteppedCascade && fl === floors-1);
        const signedTop = graffitiRole && sideKey === 'S' && fl >= floors - 2;
        const adjBlownAbove = (fl + 1 < floors && isBayBlownAt(fl + 1, c));
        const adjBlownBelow = (fl > 0 && isBayBlownAt(fl - 1, c));
        const isUpperRightScarBay = Boolean(upperRightRoofScar && sideKey === 'S' && fl === floors - 1 && c === cols - 1);
        const burnThresh = cl.isIntactMinorChip ? 7 : cl.isEastBackGutted ? 58 : (isSteppedCascade ? 64 : 16);
        const underImpact = cl.hasRightAlleyDiagonalCollapse && gx >= cl.maxGx - 1 && fl >= 1 && fl <= 2;
        const burned = !isStairwellCol && !signedTop && (underImpact || (shattered && (fl > 0 || (cl.isEastBackGutted && (pHash % 3) !== 0))) || isUpperRightScarBay || adjBlownAbove || adjBlownBelow || isUnderBreachBay || ((fl >= 1 || isSteppedCascade) && (pHash % 100) < burnThresh));
        const slabAbove = balconyBay && fl + 1 < floors && !isBayBlownAt(fl + 1, c);
        if (burned) cellSootPlumesCount++;

        if (wantProjectingBalcony) {
          // Cantilevered balcony in front of a recessed door and window.
          const isAdjBreachBalc = Boolean(
            isSteppedCascade ||
            isUnderBreachBay ||
            (midFacadeScar && sideKey === 'S') ||
            (leftParapetBreach && sideKey === 'S' && fl >= 3) ||
            (breachCorner === 'SE' && (sideKey === 'S' || sideKey === 'E') && c === 0 && (fl === 2 || fl === 3)) ||
            (breachCorner === 'SW' && ((sideKey === 'S' && c === 1) || (sideKey === 'W' && c === 0)) && (fl === 2 || fl === 3))
          );
          const isBurnedBalcony = isAdjBreachBalc || burned;
          const bHalfW = Math.min(0.57, pW * 0.45);
          const slabBotY = pY0 - 0.006;
          addPanelBalcony(mb, f.isZ, f.sign, f.faceOuter, pMidU, slabBotY, 2*bHalfW, pHash, isBurnedBalcony);
          cellBalconiesCount++;

          const logU0 = pMidU - Math.min(0.46, bHalfW * 0.90);
          const logU1 = pMidU + Math.min(0.46, bHalfW * 0.90);
          const logY0 = pY0 + 0.042;
          const logY1 = pY0 + pH * 0.78;
          const logDepth = 0.111;
          const bwU0 = pMidU - Math.min(0.404, pW * 0.341);
          const bwU1 = pMidU + Math.min(0.404, pW * 0.341);
          const doorHalfLeft = ((pHash >>> 4) & 1) === 0;
          const dSplitU = doorHalfLeft ? (bwU0 + (bwU1 - bwU0) * 0.40) : (bwU0 + (bwU1 - bwU0) * 0.60);
          const winBotY = pY0 + pH * 0.30;
          const topOpenY = pY0 + pH * 0.74;
          const glassCol = isBurnedBalcony
            ? breachCharVoidCol
            : (((pHash >>> 5) % 3 === 0) ? nightGlassDeep : ((pHash & 1) ? nightGlassA : nightGlassB));
          const logFrameCol = shadeCol(((pHash >>> 2) & 1) ? framePaintLight : framePaintWeath, isBurnedBalcony ? 0.50 : 0.84);
          const nicheBackCol = isBurnedBalcony ? breachCharWallCol : loggiaNicheAoCol;
          const nicheSideCol = isBurnedBalcony ? breachCharVoidCol : balcWellAoCol;

          f.panelWithOpening(pU0, pU1, pY0, pY1, logU0, logU1, logY0, logY1, 0.0, pCol, 0.14,
            { balcony: true, soot: burned, slabAbove });
          f.revealInward(logU0, logU1, logY0, logY1, 0.0, logDepth, null, nicheSideCol, nicheSideCol, 0.06);
          f.quadFace(logU0, logU1, logY0, logY1, logDepth, nicheBackCol, 0.06, 0.0);

          const gDepth = logDepth - 0.004;
          const fDepth = logDepth - 0.012;
          const transomY = winBotY + (topOpenY - winBotY) * 0.66;
          if (doorHalfLeft) {
            f.quadFace(bwU0, dSplitU, logY0 + 0.01, topOpenY, gDepth, glassCol, 0.10, 0.0);
            f.quadFace(dSplitU, bwU1, winBotY, topOpenY, gDepth, glassCol, 0.10, 0.0);
          } else {
            f.quadFace(bwU0, dSplitU, winBotY, topOpenY, gDepth, glassCol, 0.10, 0.0);
            f.quadFace(dSplitU, bwU1, logY0 + 0.01, topOpenY, gDepth, glassCol, 0.10, 0.0);
          }
          f.quadFace(bwU0, bwU0 + 0.018, winBotY, topOpenY, fDepth, logFrameCol, 0.11);
          f.quadFace(bwU1 - 0.018, bwU1, winBotY, topOpenY, fDepth, logFrameCol, 0.11);
          f.quadFace(bwU0, bwU1, topOpenY - 0.018, topOpenY, fDepth, logFrameCol, 0.11);
          f.quadFace(dSplitU - 0.013, dSplitU + 0.013, logY0 + 0.015, topOpenY, fDepth - 0.002, logFrameCol, 0.12);
          if (!isBurnedBalcony || (pHash & 2) === 0) {
            f.quadFace(bwU0 + 0.014, bwU1 - 0.014, transomY - 0.012, transomY + 0.012, fDepth - 0.002, logFrameCol, 0.12);
          }
          cellWindowFramesCount++;
          continue;
        }

        // Case 3C: Dense compact 1-464 window axis (2 crisp windows per cell -> 10 per floor on 5x2!) with ultra-light flat T-frame & sill!
        const wHalfW = isStairwellCol ? Math.min(0.203,pW*0.24) : Math.min(0.305,pW*0.31);
        const wY0 = pY0 + pH * 0.21;
        const wY1 = pY0 + pH * (isStairwellCol ? 0.74 : 0.82);
        const wU0 = pMidU - wHalfW;
        const wU1 = pMidU + wHalfW;
        f.panelWithOpening(pU0, pU1, pY0, pY1, wU0, wU1, wY0, wY1, 0.0, pCol, 0.14,
          { balcony: false, soot: burned, slabAbove });
        f.revealInward(wU0, wU1, wY0, wY1, 0.0, winDepth, null, revealSillCol, revealSideCol, 0.11);
        const glassCol = burned
          ? breachCharVoidCol
          : (((pHash >>> 5) % 3 === 0) ? nightGlassDeep : ((pHash & 1) ? nightGlassA : nightGlassB));
        if (underImpact) {
          const start = wU1-0.025;
          for (const [u,v,du,dv] of [[0,0,0.104,0.059],[0.104,0.059,0.016,0.045],[0.12,0.104,0.069,0.056]]) {
            const a = start+u, b = wY1+v;
            emitOrientedQuad(f.pt(a,b,-0.008),f.pt(a+0.018,b,-0.008),
              f.pt(a+du+0.009,b+dv,-0.008),f.pt(a+du,b+dv,-0.008),f.outNx,0,f.outNz,breachCharVoidCol);
          }
        }
        const looseSash = !burned && (pHash >>> 8) % 6 === 0;
        f.weatheredFace(wU0,wU1,wY0,wY1,glassCol,false,false,winDepth,burned ? 9 : looseSash ? 11 : 7);

        if (looseSash) {
          const pullRight = (pHash & 4) !== 0;
          const edge = pullRight ? wU1 : wU0;
          const fold = edge + (pullRight ? -1 : 1) * (wU1 - wU0) * 0.34;
          const lean = (pullRight ? -1 : 1) * 0.049;
          emitOrientedQuad(f.pt(fold,wY0+0.018,0.018),f.pt(fold+0.031,wY0+0.018,0.018),
            f.pt(fold+0.031+lean,wY1-0.044,0.054),f.pt(fold+lean,wY1-0.044,0.054),
            f.outNx,0,f.outNz,framePaintWeath);
        }
        if (!isOpenMultiTop || (isSkeleton3F && sideKey === 'S')) {
          // On Corpus 6 (isSkeleton3F), omit glass/frames on 2-3F blown windows so dusty cellular rooms & transverse partitions read through!
          if (isSkeleton3F && fl >= 1) {
            f.quadFace(wU0, wU1, wY0, wY1, winDepth, breachCharWallCol, 0.06, 0.0);
          } else {
            emitSovietWindowFrameAndSill(f, wU0, wU1, wY0, wY1, winDepth, isStairwellCol, pHash, burned);
          }
        } else {
          emitSovietWindowFrameAndSill(f, wU0, wU1, wY0, wY1, winDepth, isStairwellCol, pHash, burned);
        }
      }
    }

    // 4. Top attic technical frieze panels [h - friezeH .. h] (omitted on open stepped/diagonal ruins!)
    const frY0 = plinthTop + floors * floorH + seamH * 0.5;
    const frY1 = h;
    if (isOpenMultiTop) {
      if (!shattered && !isOpen1x2Half && !isSteppedCascade) {
        for (let c = 0; c < cols; c++) {
          if (isBayBlownAt(floors - 1, c)) continue;
          const pU0 = f.spanMin + c * bayStep + seamW * 0.5;
          const pU1 = f.spanMin + (c + 1) * bayStep - seamW * 0.5;
          const frCol = samplePanel1464Col(floors, cellCoordAlongFace * 2 + c, sideSalt);
          if (frY1 > frY0 + 0.005) f.quadFace(pU0, pU1, frY0, frY1, 0.0, frCol, 0.14);
        }
      }
    } else {
      for (let c = 0; c < cols; c++) {
        if (isBayBlownAt(floors - 1, c)) continue;
        const leftHalf = (isBlindEndWall1464 && c === 1) ? 0.030 : (seamW * 0.5);
        const rightHalf = (isBlindEndWall1464 && c === 0) ? 0.030 : (seamW * 0.5);
        const pU0 = f.spanMin + c * bayStep + leftHalf;
        const pU1 = f.spanMin + (c + 1) * bayStep - rightHalf;
        const pMidU = (pU0 + pU1) * 0.5;
        const frCol = samplePanel1464Col(floors, cellCoordAlongFace * 2 + c, sideSalt);
        const avU0 = pMidU - 0.058, avU1 = pMidU + 0.058;
        const avY0 = frY0 + 0.135, avY1 = avY0 + 0.074;
        f.quadFace(pU0, pU1, h - 0.038, h, -0.012, parapetFasciaCol, 0.15);
        if (avY1 > avY0 + 0.015 && !(graffitiRole && sideKey === 'S')) {
          f.panelWithOpening(pU0, pU1, frY0, frY1, avU0, avU1, avY0, avY1, 0.0, frCol, 0.14);
          f.revealInward(avU0, avU1, avY0, avY1, 0.0, 0.042, revealTopCol, revealSideCol, revealSideCol, 0.10);
          f.quadFace(avU0, avU1, avY0, avY1, 0.042, plinthVentVoid, 0.04);
        } else {
          f.quadFace(pU0, pU1, frY0, frY1, 0.0, frCol, 0.14);
        }
      }
    }

    if (graffitiRole && sideKey === 'S') {
      paintPanelStencil3D(f,h,graffitiRole,emitOrientedQuad);
    } else if (!isOpenMultiTop && floors >= 4) {
      const lip = f.isZ && floors === 5 ? 0.12 : 0.09;
      let cMin = f.spanMin, cMax = f.spanMax;
      if (breachCorner === 'SE' && (sideKey === 'S' || sideKey === 'E')) {
        cMax = sideKey === 'S' ? (cl.hasRightAlleyDiagonalCollapse ? 0.26 : -0.10) : -0.08;
      } else if (breachCorner === 'SW' && (sideKey === 'S' || sideKey === 'W')) {
        if (sideKey === 'S') cMin = 0.10; else cMax = -0.08;
      }
      if (cMax - cMin > 0.06) {
        const cSpan = cMax - cMin;
        mb.addBox(...f.pt((cMin + cMax) * 0.5, h - 0.027, -lip / 2),
          f.isZ ? cSpan : lip, 0.064, f.isZ ? lip : cSpan, parapetFasciaCol, { noBottom: true });
        f.quadFace(cMin, cMax, h - 0.102, h - 0.06, -0.008, revealSideCol);
      }
    }
  };

  const isExtendedEastCascade = Boolean(cl.isEastFrontCascade && cl.mainBarRect?.minGx === 15);
  const skipCavedCornerS = Boolean(
    (cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact' && !joinS && gx === cl.maxGx) ||
    (cl.isEastFrontCascade && !joinS) ||
    isExtendedEastCascade
  );
  const skipCavedCornerE = Boolean(
    (cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact' && gx === cl.maxGx) ||
    isExtendedEastCascade
  );
  if (!joinS && !isRightRuinWreckNook && !skipCavedCornerS) emitKhrushchevkaFace('S');
  if (!joinN && !isExtendedEastCascade) emitKhrushchevkaFace('N');
  if (!joinW && !isRightRuinWreckNook && !isExtendedEastCascade) emitKhrushchevkaFace('W');
  if (!joinE && !cellInfo.seamEastToOutskirts && !skipCavedCornerE) emitKhrushchevkaFace('E');

  // Step 4.3b + Step 4.4: Jagged diagonally stepped charcoal-burned cross-section closures between adjacent cells of different heights!
  //   - Eliminates vertical rectangular step shields: steps top crest diagonally downward toward +Z/+X,
  //     with bright fractured floor-slab cross-sections (luma = 64..76), dark blown doorways (luma = 9..15), and bent rebar!
  const emitStepDropClosure = (sideKey, nbFl, nbH) => {
    if (shattered || cl.hasRightAlleyDiagonalCollapse || cl.isEastBackGutted || cl.isEastFrontCascade || !nbFl || nbFl >= floors) return;
    const yLow = Math.max(0.28, (nbH || 1.2) - 0.16);
    const yHigh = h - 0.10;
    if (yHigh - yLow < 0.08) return;
    const isZ = sideKey === 'S' || sideKey === 'N';
    const sgn = (sideKey === 'S' || sideKey === 'E') ? 1 : -1;
    const plane = sgn * 0.94;
    const spanA = (isZ ? xMin : zMin) + 0.03;
    const spanB = (isZ ? xMax : zMax) - 0.03;
    const spanLen = Math.max(0.42, spanB - spanA);
    // 1) 3 jagged diagonal vertical slices of the charcoal-burned interior apartment partition (higher at rear -Z/-X, dropping steeply toward +Z/+X!)
    const dropSpan = yHigh - yLow;
    const sliceHeights = [
      yLow + dropSpan * 0.92,
      yLow + dropSpan * 0.62,
      yLow + dropSpan * 0.34
    ];
    const segW = spanLen / 3;
    for (let si = 0; si < 3; si++) {
      const s0 = spanA + si * segW;
      const sMid = s0 + segW * 0.5;
      const topY = Math.max(yLow + 0.10, sliceHeights[si]);
      const shH = topY - yLow;
      mb.addBox(
        isZ ? sMid : plane,
        yLow + shH * 0.5,
        isZ ? plane : sMid,
        isZ ? (segW + 0.01) : 0.090,
        shH,
        isZ ? 0.090 : (segW + 0.01),
        breachCharWallCol,
        { topCol: fractureLightCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.05, heat: 0.0 }
      );
    }
    // 2) Jagged spalled front shear lip (only up to the low front slice height!)
    const frontTopY = Math.max(yLow + 0.12, sliceHeights[2]);
    if (!joinS && !isZ) {
      mb.addBox(plane, (yLow + frontTopY) * 0.5, hs - 0.024, 0.096, frontTopY - yLow, 0.046, fractureLightCol, {
        topCol: fractureLightCol, sideCol: fractureSideBright, noBottom: true, spec: 0.16
      });
    }
    // 3) Cantilevered fractured concrete floor-slab cross-sections + pitch-dark blown doorways + protruding rebar!
    for (let fl = Math.max(1, nbFl); fl < floors; fl++) {
      const ySlab = plinthTop + fl * floorH;
      if (ySlab > yLow + 0.05 && ySlab < yHigh - 0.04) {
        // Upper slabs are shorter/chipped back toward the rear so they form a diagonal cascade, never a full-span rectangular shelf!
        const fracKeep = Math.max(0.36, 0.86 - (fl - nbFl) * 0.22);
        const keepLen = spanLen * fracKeep;
        const keepMid = spanA + keepLen * 0.5;
        const ledgeOut = plane + sgn * 0.065;
        mb.addBox(
          isZ ? keepMid : ledgeOut,
          ySlab - 0.046,
          isZ ? ledgeOut : keepMid,
          isZ ? keepLen : 0.22,
          0.092,
          isZ ? 0.22 : keepLen,
          fractureLightCol,
          { topCol: fractureSlabTopCol, sideCol: fractureSideBright, botCol: breachCharVoidCol, noBottom: false, spec: 0.16 }
        );
        addBentRebarRod3D(
          mb,
          isZ ? (spanA + keepLen) : (ledgeOut + sgn * 0.10),
          ySlab - 0.03,
          isZ ? (ledgeOut + sgn * 0.10) : (spanA + keepLen),
          isZ ? 0.55 : (sgn * 0.82),
          -0.26,
          isZ ? (sgn * 0.82) : 0.55,
          0.18, -0.09, 0.10, rebarSteelCol
        );
      }
      const doorBaseY = Math.max(yLow + 0.04, ySlab + 0.04);
      const doorTopY = Math.min(sliceHeights[0] - 0.08, ySlab + floorH * 0.70);
      if (doorTopY - doorBaseY > 0.22) {
        const dOut = plane + sgn * 0.048;
        const dMid = spanA + spanLen * 0.30;
        mb.addBox(
          isZ ? dMid : dOut,
          (doorBaseY + doorTopY) * 0.5,
          isZ ? dOut : dMid,
          isZ ? 0.28 : 0.016,
          doorTopY - doorBaseY,
          isZ ? 0.016 : 0.28,
          breachCharVoidCol,
          { topCol: breachCharVoidCol, sideCol: breachCharVoidCol, noBottom: true, spec: 0.03, heat: 0.0 }
        );
      }
    }
  };
  if (connW) emitStepDropClosure('W', cellInfo.nbFloorsW, cellInfo.nbWallHW);
  if (connE) emitStepDropClosure('E', cellInfo.nbFloorsE, cellInfo.nbWallHE);
  if (connN) emitStepDropClosure('N', cellInfo.nbFloorsN, cellInfo.nbWallHN);
  if (connS) emitStepDropClosure('S', cellInfo.nbFloorsS, cellInfo.nbWallHS);

  // Watertight concave L-corner return piers (when 2 cardinal neighbors join, while their shared diagonal cell is empty!)
  if (joinW && joinS && !joinSW) {
    emitConcaveCornerPier('S', -1.000, -hs);
    emitConcaveCornerPier('W', hs, 1.000);
  }
  if (joinE && joinS && !joinSE) {
    emitConcaveCornerPier('S', hs, 1.000);
    emitConcaveCornerPier('E', hs, 1.000);
  }
  if (joinW && joinN && !joinNW) {
    emitConcaveCornerPier('N', -1.000, -hs);
    emitConcaveCornerPier('W', -1.000, -hs);
  }
  if (joinE && joinN && !joinNE) {
    emitConcaveCornerPier('N', hs, 1.000);
    emitConcaveCornerPier('E', -1.000, -hs);
  }

  // Step 5.1f-r: Architectural 4-layer 1-464 breach interiors (ZERO per-cell triangle hedgehogs or diagonal orange sticks!)
  //   - For `front_left_6x2` (`cl.hasRightAlleyDiagonalCollapse`), `(4,9)` delegates its interior to anchor `(5,9)` so `(4,9)+(5,9)+(5,8)`
  //     form ONE single undivided diagonal 3F-5F crater across `x = 4..5`!
  if (breachCorner && !cl.hasRightAlleyDiagonalCollapse) {
    const bxS = breachCorner === 'SE' ? 1 : -1;
    const yFl3 = plinthTop + 3 * floorH;
    const bcClamp = {
      minX: joinW ? -0.985 : Math.max(-0.955, xMin - 0.02),
      maxX: joinE ? 0.985 : Math.min(0.955, xMax + 0.02),
      minZ: joinN ? -0.985 : Math.max(-0.955, zMin - 0.02),
      maxZ: 0.965
    };
    addOrthogonalApartmentBay3D(mb, {
      x0: bxS > 0 ? -0.22 : xMin + 0.12,
      x1: bxS > 0 ? xMax - 0.12 : 0.22,
      z0: -0.14,
      z1: edgeS - 0.06,
      baseY: yFl3,
      stories: 2,
      storyH: floorH,
      backWall: true,
      leftWall: bxS > 0,
      rightWall: bxS < 0,
      shelves: true,
      stepDownDir: bxS,
      seed: gx * 37 + gy * 19,
      clampBox: bcClamp
    });
    addLargeHollowCoreSlab3D(mb, {
      topAnchor: [bxS > 0 ? -0.08 : 0.08, yFl3 + floorH * 1.65, -0.04],
      botTarget: [bxS * 0.68, yFl3 + 0.12, edgeS - 0.12],
      width: 0.92,
      thick: 0.18,
      roll: -bxS * 0.09,
      seed: gx * 23 + gy,
      clampBox: bcClamp
    });
    if (!joinS && edgeS <= 0.62) {
      addContinuousRubbleTalus3D(mb, {
        x0: bxS > 0 ? -0.25 : xMin,
        x1: bxS > 0 ? xMax : 0.25,
        z0: edgeS + 0.01,
        z1: 0.95,
        baseY: 0.014,
        peakH: 0.42,
        wallSide: 'N',
        nx: 7,
        nz: 5,
        chunks: 4,
        seed: gx * 53 + 11,
        clampBox: { minX: bcClamp.minX, maxX: bcClamp.maxX, minZ: edgeS + 0.01, maxZ: 0.965 }
      });
    }
  }

  let parH = 0.0;
  let topFullHeight = h + 0.08;

  if (shattered) {
    cellInfo.multiCellRuinAnchor = true;
    // Small buried anchor at y = -0.025 m guarantees bMinY <= -0.01 on every shattered cell (keeps terrain:bldgPlinths = 0 & 64 draws)!
    ruinTriWound(mb, [-0.18, -0.025, -0.18], [0.18, -0.025, -0.18], [0.0, 0.04, 0.18], soot, soot, char, 0.01, 0.0, [0, 1, 0]);
    if (cl.isEastFrontCascade) {
      const extended = cl.mainBarRect?.minGx === 15;
      if (!joinS) {
        if (extended) addEastSlope(mb, false);
        else addRuinBowl3D(mb, -0.94, 0.998, -2.68, 0.55, 0.72, 3.45, 331, true);
      }
      topFullHeight = extended ? 3.35 : 3.12;
    } else if (collapseMode === 'upper_impact') {
      if (!joinS && gx === cl.maxGx) cellInfo.smokeSource = addApartmentBreach(mb);
      topFullHeight = PANEL_WALL_H;
    } else {
      if (gx === cl.minGx + 1 && !joinS) cellInfo.smokeSource = addGuttedCourt(mb);
      topFullHeight = 4.35;
    }
  } else if (isOpenMultiTop) {
    // Step 5.1: Authentic thin-walled 1-464 cellular apartment room cross-sections (dusty-ash luma = 24..36, ZERO pitch-black pits!),
    // physically supported thin (0.10u = 0.20m) leaning floor slabs (luma = 42..52), and smooth granular talus mounds (noBottom: true)!
    const yDeckOpen = plinthTop + Math.max(1, floors - 1) * floorH;
    const yCoreTop = Math.max(0.38, yDeckOpen - (floors >= 2 ? floorH * 0.88 : 0.04));
    const partT = 0.088;

    // 1) Dusty-ash concrete floor base sealing lower intact stories (luma = 24..32, NEVER black < 10!)
    mb.addBox(cx, yCoreTop * 0.5, cz, Math.max(0.5, w - 0.20), yCoreTop, Math.max(0.5, d - 0.20), breachCharWallCol, {
      topCol: brokenFloorCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12, heat: 0.0
    });

    // Footprint-clamped physically supported thin slab emitter (`noBottom: true` -> saves GPU verts!)
    const limSX0 = joinW ? -0.95 : (xMin + 0.14);
    const limSX1 = joinE ?  0.95 : (xMax - 0.14);
    const limSZ0 = joinN ? -0.95 : (zMin + 0.14);
    const limSZ1 = joinS ?  0.95 : (zMax - 0.14);
    const emitCascadeThinSlab = (wantX, sy, wantZ, sw, sd, rX, rZ, rY, shadeK = 1.0) => {
      const extR = Math.min(0.58, sw * 0.42 + sd * 0.24);
      const sx = Math.max(limSX0 + extR, Math.min(limSX1 - extR, wantX));
      const sz = Math.max(limSZ0 + extR, Math.min(limSZ1 - extR, wantZ));
      const safeW = Math.min(sw, Math.max(0.52, (limSX1 - limSX0) - 0.22));
      const safeD = Math.min(sd, Math.max(0.42, (limSZ1 - limSZ0) - 0.22));
      const topC = shadeCol(fractureSlabTopCol, shadeK);
      mb.addBox(sx, sy, sz, safeW, 0.094, safeD, fractureLightCol, {
        topCol: topC, sideCol: fractureSideBright, noBottom: true,
        rotX: rX, rotZ: rZ, rotY: rY, spec: 0.13
      });
      // Longitudinal hollow-core slab joint rust (`руст пустотной плиты`)
      mb.addBox(sx, sy + 0.048, sz, safeW * 0.92, 0.008, 0.032, brokenFloorCol, {
        rotX: rX, rotZ: rZ, rotY: rY, noBottom: true, spec: 0.11
      });
    };

    if (isSkeleton3F) {
      // Step 5.1 Corpus 6 (Rear-Right 3x2): Burned-out 3-storey panel skeleton!
      // Thin dusty-ash transverse room partitions (`luma 24..36`) visible right behind the standing 3F +Z street wall,
      // plus 3rd-floor concrete slabs slumped inward toward the north (-Z), physically supported on the 2F floor & partitions!
      const pH3 = (yDeckOpen + floorH * 0.72) - yCoreTop;
      mb.addBox(cx - 0.34, yCoreTop + pH3 * 0.5, cz, partT, pH3, Math.min(1.48, d * 0.84), breachCharPartCol, {
        topCol: fractureLightCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12
      });
      mb.addBox(cx + 0.36, yCoreTop + pH3 * 0.42, cz + 0.08, partT, pH3 * 0.84, Math.min(1.32, d * 0.74), breachCharWallCol, {
        topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
      });
      // Cross spine partition with central open doorway between front & rear rooms
      mb.addBox(cx - 0.34, yCoreTop + pH3 * 0.45, cz - 0.04, 0.64, pH3 * 0.90, partT, breachCharWallCol, {
        topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12
      });
      // Thin 3rd-floor slab physically slumped inward toward -Z (resting on intact south wall ledge -> dipping down onto north floor deck!)
      const sV = ((gx * 5 + gy * 7) & 3);
      emitCascadeThinSlab(cx, yDeckOpen + 0.10, cz - 0.08, 1.18, 0.86, -(0.28 + sV * 0.04), (sV & 1) ? 0.08 : -0.08, 0.06, 0.96);
      addBentRebarRod3D(mb, cx - 0.32, yDeckOpen + 0.52, cz + 0.32, 0.35, 0.25, -0.78, 0.18, -0.08, 0.10, rebarSteelCol);
      topFullHeight = h + 0.12;
    } else {
      // 2) Surviving horizontal 1-464 apartment floor slab ledge on the higher-neighbor NW quadrant
      const ledgeW = Math.max(0.50, w * 0.48);
      const ledgeD = Math.max(0.50, d * 0.52);
      const ledgeX = xMin + 0.10 + ledgeW * 0.5;
      const ledgeZ = zMin + 0.10 + ledgeD * 0.5;
      mb.addBox(ledgeX, yDeckOpen - 0.045, ledgeZ, ledgeW, 0.090, ledgeD, fractureLightCol, {
        topCol: fractureSlabTopCol, sideCol: fractureSideBright, noBottom: true, spec: 0.13
      });
      if (ledgeW > 0.26 && ledgeD > 0.26) {
        mb.addBox(ledgeX - 0.04, yDeckOpen + 0.004, ledgeZ - 0.04, ledgeW - 0.14, 0.008, ledgeD - 0.14, exposedDeckCol, {
          topCol: exposedDeckCol, noBottom: true, spec: 0.06, heat: 0.0
        });
      }

      // 3) Thin cellular 1-464 interior apartment partitions (`t = 0.088u = 0.176m`, dusty-ash luma = 24..36) + shadowed doorway opening!
      const partBaseY = yCoreTop;
      const partH1 = Math.max(0.46, (yDeckOpen + 0.44) - partBaseY);
      const partH2 = Math.max(0.38, (yDeckOpen + 0.26) - partBaseY);
      mb.addBox(cx - 0.14, partBaseY + partH1 * 0.5, cz - 0.08, Math.min(1.16, w * 0.64), partH1, partT, breachCharWallCol, {
        topCol: fractureLightCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12, heat: 0.0
      });
      // Doorway shadow recess on interior partition (luma ~16..20, NEVER pitch-black)
      mb.addBox(cx - 0.22, partBaseY + partH1 * 0.34, cz - 0.08 + partT * 0.52, 0.28, partH1 * 0.64, 0.016, breachCharVoidCol, {
        noBottom: true, spec: 0.10, heat: 0.0
      });
      mb.addBox(cx - 0.02, partBaseY + partH2 * 0.5, cz + 0.14, partT, partH2, Math.min(1.04, d * 0.58), breachCharPartCol, {
        topCol: fractureLightCol, sideCol: breachCharPartCol, noBottom: true, spec: 0.12, heat: 0.0
      });

      const sVar = ((gx * 7 + gy * 13) & 3);
      if (isRightRuinWreckNook) {
        // Step 4.5 + 5.1: Half-buried burnt & rusted Soviet sedan in blown SW corner of east_front_ruin_1x2 `(17, 9)` (`hs <= 0.86u`, clean СРЕЗ <= 0.450m!)
        emitBurntSovietWreck3D(mb, -0.14, 0.052, 0.24, 0.42, 'sedan', 0.82, gx * 31 + gy * 17, {
          minX: xMin + 0.03, maxX: xMax - 0.03, minZ: zMin + 0.03, maxZ: zMax - 0.03
        });
        // Single physically-supported thin concrete floor slab leaning from NE partition across the rear trunk of the sedan!
        emitCascadeThinSlab(0.28, 0.54, -0.24, 0.90, 0.54, 0.30, 0.36, -0.22, 0.96);
      } else {
        // Physically supported leaning thin concrete slab resting from the intact NW floor ledge down onto the lower room deck / talus!
        const leanRollZ = -(0.34 + sVar * 0.04);
        const leanPitchX = 0.22 + (sVar & 1) * 0.08;
        emitCascadeThinSlab(cx + 0.06, yDeckOpen - 0.08, cz + 0.08, 1.12, 0.68, leanPitchX, leanRollZ, 0.14, 0.96);
        if (floors <= 2) {
          // Smooth low granular dusty talus slope tapering to plinth strictly inside cell footprint (`walkableViolations = 0`)
          const coneY = Math.max(0.30, yCoreTop + 0.22);
          mb.addBox(cx + 0.06, coneY * 0.5 + 0.04, cz + 0.06, Math.min(1.26, w * 0.74), coneY, Math.min(1.22, d * 0.72), ruin1x1BurnBaseB, {
            topCol: shadeCol(fractureSlabTopCol, 0.78), sideCol: breachCharWallCol, noBottom: true,
            taperTopX: 0.46, taperTopZ: 0.48, rotY: 0.24, spec: 0.08
          });
        }
      }

      addBentRebarRod3D(mb, cx + 0.30, yDeckOpen + 0.18, cz + 0.16, 0.80, -0.26, 0.40, 0.19, -0.09, 0.11, rebarSteelCol);
      addBentRebarRod3D(mb, cx - 0.24, yDeckOpen + 0.34, cz - 0.08, 0.70, -0.32, 0.34, 0.18, -0.08, 0.10, rebarSteelCol);
      topFullHeight = h + 0.24;
    }
  } else {
    // 5. Continuous flat dark bitumen roof with dark damp inner parapet rim + ruberoid roll seams + light-grey concrete parapet
    if (!breachCorner && !hasRoofCrater) {
      const dampW = 0.27;
      if (!joinN) emitRoofPatch(xMin, xMax, edgeN, edgeN + dampW, h + 0.002, roofBitDampRim);
      if (!joinS) emitRoofPatch(xMin, xMax, edgeS - dampW, edgeS, h + 0.002, roofBitDampRim);
      if (!joinW) emitRoofPatch(edgeW, edgeW + dampW, zMin, zMax, h + 0.002, roofBitDampRim);
      if (!joinE) emitRoofPatch(edgeE - dampW, edgeE, zMin, zMax, h + 0.002, roofBitDampRim);
      addPanelRoofRolls(mb, xMin + (joinW ? 0 : 0.265), xMax - (joinE ? 0 : 0.265),
        zMin + (joinN ? 0 : 0.265), zMax - (joinS ? 0 : 0.265), h, roofBitRoll,
        cl.mainBarRect.depth > cl.mainBarRect.width);
    }

    parH = floors >= 4 ? 0.16 : 0.132;
    const parT = 0.16;
    const copH = 0.034;
    const emitParapetZ = (zEdgeInwardSign, u0, u1, zFace, fracturedEndCol = null) => {
      if (u1 - u0 < 0.02) return;
      const pLen = u1 - u0;
      const pMid = (u0 + u1) * 0.5;
      const pZ = zFace + zEdgeInwardSign * (parT * 0.5);
      mb.addBox(pMid, h + (parH - copH) * 0.5, pZ, pLen, parH - copH, parT, parapetSideCol, {
        sideCol: fracturedEndCol || parapetSideCol, noBottom: true, spec: 0.15
      });
      mb.addBox(pMid, h + parH - copH * 0.5, pZ, pLen, copH, parT, parapetFasciaCol, {
        topCol: parapetTopCol, sideCol: fracturedEndCol || parapetFasciaCol, noBottom: true, spec: 0.17
      });
    };
    const emitParapetX = (xEdgeInwardSign, v0, v1, xFace, fracturedEndCol = null) => {
      if (v1 - v0 < 0.02) return;
      const pLen = v1 - v0;
      const pMid = (v0 + v1) * 0.5;
      const pX = xFace + xEdgeInwardSign * (parT * 0.5);
      mb.addBox(pX, h + (parH - copH) * 0.5, pMid, parT, parH - copH, pLen, parapetSideCol, {
        sideCol: fracturedEndCol || parapetSideCol, noBottom: true, spec: 0.15
      });
      mb.addBox(pX, h + parH - copH * 0.5, pMid, parT, copH, pLen, parapetFasciaCol, {
        topCol: parapetTopCol, sideCol: fracturedEndCol || parapetFasciaCol, noBottom: true, spec: 0.17
      });
    };

    if (!joinN) emitParapetZ(1, xMin, xMax, edgeN);
    if (!joinS && !cl.isGraffitiUpperBlind) {
      if (leftParapetBreach) {
        emitParapetZ(-1, xMin, -0.58, edgeS, fractureLightCol);
        emitParapetZ(-1, 0.62, xMax, edgeS, fractureLightCol);
      } else if (breachCorner === 'SE') {
        const stopU = cl.hasRightAlleyDiagonalCollapse ? 0.24 : -0.10;
        emitParapetZ(-1, xMin, stopU, edgeS, fractureLightCol);
        // Jagged spalled concrete parapet fracture stub & bent rebar at roof break (ZERO clean 90° box end!)
        mb.addBox(stopU + 0.11, h + 0.048, edgeS - parT * 0.5, 0.20, 0.088, parT * 0.92, fractureLightCol, {
          topCol: fractureSlabTopCol, sideCol: [0.036, 0.039, 0.045], taperTopX: 0.58, rotZ: -0.22, noBottom: true, spec: 0.08
        });
        addBentRebarRod3D(mb, stopU + 0.18, h + 0.05, edgeS - parT * 0.5, 0.85, -0.28, 0.35, 0.16, -0.07, 0.09, rebarSteelCol);
      } else if (breachCorner === 'SW') {
        emitParapetZ(-1, 0.10, xMax, edgeS, fractureLightCol);
      } else if (minorParapetChip === 'SE') {
        emitParapetZ(-1, xMin, edgeE - 0.34, edgeS, fractureLightCol);
        mb.addBox(edgeE - 0.19, h + 0.036, edgeS - parT * 0.5, 0.24, 0.072, parT, fractureLightCol, {
          topCol: fractureSlabTopCol, noBottom: true, spec: 0.14
        });
      } else if (upperRightRoofScar) {
        emitParapetZ(-1, xMin, edgeE - 0.56, edgeS, fractureLightCol);
        mb.addBox(edgeE - 0.30, h - 0.14, edgeS - 0.18, 0.48, 0.34, 0.32, breachCharWallCol, {
          topCol: exposedDeckCol, sideCol: breachCharWallCol, noBottom: true, spec: 0.12
        });
        mb.addBox(edgeE - 0.32, h - 0.03, edgeS - 0.16, 0.44, 0.076, 0.30, fractureLightCol, {
          topCol: fractureSlabTopCol, rotX: 0.22, rotZ: -0.26, noBottom: true, spec: 0.13
        });
        addBentRebarRod3D(mb, edgeE - 0.14, h - 0.04, edgeS - 0.08, 0.65, -0.24, 0.55, 0.16, -0.07, 0.09, rebarSteelCol);
      } else {
        emitParapetZ(-1, xMin, xMax, edgeS);
      }
    }
    if (!joinW) {
      if (breachCorner === 'SW') {
        emitParapetX(1, joinN ? -1.000 : (edgeN + parT), -0.08, edgeW, fractureLightCol);
      } else {
        emitParapetX(1, joinN ? -1.000 : (edgeN + parT), joinS ? 1.000 : (edgeS - parT), edgeW);
      }
    }
    if (!joinE) {
      if (breachCorner === 'SE') {
        emitParapetX(-1, joinN ? -1.000 : (edgeN + parT), -0.08, edgeE, fractureLightCol);
      } else if (minorParapetChip === 'SE') {
        emitParapetX(-1, joinN ? -1.000 : (edgeN + parT), edgeS - 0.28, edgeE, fractureLightCol);
      } else if (upperRightRoofScar) {
        emitParapetX(-1, joinN ? -1.000 : (edgeN + parT), edgeS - 0.44, edgeE, fractureLightCol);
      } else {
        emitParapetX(-1, joinN ? -1.000 : (edgeN + parT), joinS ? 1.000 : (edgeS - parT), edgeE);
      }
    }

    // Concave L-corner outer parapet closures (joins the two incoming wing parapets cleanly at (-hs/+hs, -hs/+hs)!)
    if (joinW && joinS && !joinSW) {
      emitParapetZ(-1, -1.000, -hs + parT, hs);
      emitParapetX(1, hs, 1.000, -hs);
    }
    if (joinE && joinS && !joinSE) {
      emitParapetZ(-1, hs - parT, 1.000, hs);
      emitParapetX(-1, hs, 1.000, hs);
    }
    if (joinW && joinN && !joinNW) {
      emitParapetZ(1, -1.000, -hs + parT, -hs);
      emitParapetX(1, -1.000, -hs, -hs);
    }
    if (joinE && joinN && !joinNE) {
      emitParapetZ(1, hs - parT, 1.000, -hs);
      emitParapetX(-1, -1.000, -hs, hs);
    }

    const alongX = cl.mainBarRect.width >= cl.mainBarRect.depth;
    topFullHeight = h + parH + 0.04;
    if (cellInfo.roofAccess) {
      addPanelRoofBox(mb, alongX ? -0.08 : -0.40, h, alongX ? -0.40 : -0.08, 0.54, 0.38, 0.37, true);
      topFullHeight = h + 0.38;
    }
    for (let i = 0; i < (cellInfo.roofVents || 0); i++) {
      const off = cellInfo.roofVents === 2 ? (i ? 0.33 : -0.33) : 0;
      addPanelRoofBox(mb, alongX ? off : 0.34, h, alongX ? 0.34 : off,
        alongX ? 0.37 : 0.21, alongX ? 0.21 : 0.37, 0.23, false);
      cellRoofVentShafts++;
      topFullHeight = Math.max(topFullHeight, h + 0.24);
    }
    if (cellInfo.mastLeft) addPanelRoofMast(mb, -0.55, h, -0.55, 0.72);
    if (cellInfo.mastRight) addPanelRoofMast(mb, 0.54, h, -0.10, 0.58);
    if (cellInfo.mastLeft || cellInfo.mastRight) topFullHeight = h + (cellInfo.mastLeft ? 0.72 : 0.58);
  }

  if (cellInfo.hasSouthDumpster) {
    const dmpBodyA = [0.105, 0.185, 0.132];
    const dmpBodyB = [0.088, 0.158, 0.112];
    const dmpRim   = [0.138, 0.218, 0.156];
    const dmpVoid  = [0.078, 0.095, 0.084];
    const dmpZ = 0.815;
    const isLeftCell = (gx === cl.minGx);
    const dmpX = isLeftCell ? 0.34 : -0.32;
    const dmpYaw = isLeftCell ? 0.04 : -0.07;
    mb.addBox(dmpX, 0.23, dmpZ, 0.56, 0.42, 0.25, dmpBodyA, {
      topCol: dmpVoid, sideCol: dmpBodyB, taperTopX: 1.06, taperTopZ: 1.06, rotY: dmpYaw, noBottom: true, spec: 0.18, heat: 0.01
    });
    mb.addBox(dmpX, 0.45, dmpZ - 0.01, 0.59, 0.032, 0.27, dmpRim, {
      topCol: dmpRim, rotY: dmpYaw, rotX: isLeftCell ? -0.18 : 0.04, noBottom: true, spec: 0.20, heat: 0.01
    });
  }

  const sMin = xMin;
  const sMax = xMax;
  const southDoorCol = ((gx + gy) & 1) === 0 ? 0 : 1;
  const southDoorLocalX = +(sMin + (southDoorCol + 0.5) * ((sMax - sMin) / 2)).toFixed(4);

  return {
    fullHeight: topFullHeight,
    floors,
    damage255: {
      hasAssaultBreach: Boolean(breachCorner || isStepped1x2 || hasRoofCrater),
      breachKind: breachCorner ? 'corner_slab' : (isStepped1x2 || hasRoofCrater ? 'parapet_notch' : 'none'),
      breachCorner,
      hasRoofCrater,
      breachSides: breachCorner === 'SE' ? ['S', 'E'] : (breachCorner === 'SW' ? ['S', 'W'] : []),
      doorSide,
      upperMidWindows: cellUpperMidWindows,
      balconies1464Count: cellBalconiesCount,
      blindEndWallFacesCount: cellBlindEndWallsCount,
      windowFrames1464Count: cellWindowFramesCount,
      sootPlumes: cellSootPlumesCount,
      hasGraffitiStencil: Boolean(graffitiRole),
      shrapnelPockmarks: 0,
      facadeAcUnits: 0,
      roofExhaustUnits: 0,
      roofVentShafts: cellRoofVentShafts,
      roofHorizontalDucts: 0,
      roofCylFans: 0
    },
    facadeSpec: {
      hs: +hs.toFixed(4),
      cxOff: +cx.toFixed(4),
      czOff: +cz.toFixed(4),
      w: +w.toFixed(4),
      d: +d.toFixed(4),
      xMin: +xMin.toFixed(4),
      xMax: +xMax.toFixed(4),
      zMin: +zMin.toFixed(4),
      zMax: +zMax.toFixed(4),
      extW: !joinW,
      extE: !joinE,
      extN: !joinN,
      extS: !joinS,
      faceRunN,
      faceRunS,
      faceRunW,
      faceRunE,
      isSingle1x1Tp: false,
      graffitiRole: graffitiRole || null,
      breachCorner,
      hasRoofCrater,
      balconies1464Count: cellBalconiesCount,
      blindEndWallFacesCount: cellBlindEndWallsCount,
      windowFrames1464Count: cellWindowFramesCount,
      hasEntranceSouth: doorSide === 'S',
      southDoorLocalX,
      h: +h.toFixed(3),
      yStart: plinthTop,
      winH: +storiesSpanH.toFixed(3),
      floors,
      cols: 2,
      roofAccess: Boolean(cellInfo.roofAccess),
      roofMasts: Number(!!cellInfo.mastLeft) + Number(!!cellInfo.mastRight),
      roofVentShafts: cellRoofVentShafts,
      roofType: isOpen1x2Half ? 'collapsed_open' : 'flat_bitumen',
      clusterId: cl.id,
      roofSpec: {
        cxOff: +cx.toFixed(4),
        czOff: +cz.toFixed(4),
        w: +w.toFixed(4),
        d: +d.toFixed(4),
        yOff: +(h + parH).toFixed(3)
      }
    }
  };
}

// ── Detailed Soviet/Frontline Multi-Story Buildings (Deep Recessed Windows, Concrete Panels & Soot) ──

function addBuildingVariant(mb, cx, baseY, cz, variant, weather, isDamaged, rng, fireAnchors, winGlowMb = null, quarterSeed = 0, warmWindowCtx = null, isBakhmutDark = false) {
  const snow = weather === 'winter_frost' && !isBakhmutDark;
  const deepDarkRoom = [0.025, 0.030, 0.038];
  const coldGlass = [0.06, 0.085, 0.11];
  const qStyle = ((quarterSeed || 0) % 4 + 4) % 4;
  // Subtle quarter-specific architectural palette shift (ochre / cool-slate / weathered-brick / industrial-ash)
  const qTint = qStyle === 0
    ? [1.04, 1.00, 0.92]
    : qStyle === 1
      ? [0.92, 0.97, 1.05]
      : qStyle === 2
        ? [1.05, 0.94, 0.90]
        : [0.94, 0.95, 0.96];
  const wallDarkScale = isBakhmutDark ? 0.68 : 1.0;
  const tintQ = (c) => [
    Math.min(1, c[0] * qTint[0] * wallDarkScale),
    Math.min(1, c[1] * qTint[1] * wallDarkScale),
    Math.min(1, c[2] * qTint[2] * wallDarkScale)
  ];
  const enemyGlowAmber = [0.86, 0.20, 0.14];
  const enemyGlowRed = [0.72, 0.13, 0.10];
  const roofCol = snow ? [0.64, 0.67, 0.71] : (isBakhmutDark ? [0.116, 0.122, 0.136] : [0.20, 0.21, 0.23]);
  const frameCol = isBakhmutDark ? [0.19, 0.20, 0.22] : [0.24, 0.25, 0.26];
  const lintelCol = isBakhmutDark ? [0.24, 0.25, 0.27] : [0.30, 0.31, 0.32];
  let spawnedFire = false;

  // Deep recessed window niche helper: concrete lintel + sill + side jambs + dark room cavity + soot
  // Strictly ZERO flat acid-yellow lit windows on empty static buildings!
  const addWindowRows = (x, yStart, z, w, h, d, floors, cols, fireSeed) => {
    const stepY = h / Math.max(1, floors);
    const stepX = (w * 0.80) / Math.max(1, cols);
    for (let fl = 0; fl < floors; fl++) {
      const wy = yStart + stepY * (fl + 0.52);
      for (let c = 0; c < cols; c++) {
        const ox = -w * 0.40 + stepX * (c + 0.5);
        const hash = hashBldg255((quarterSeed || 0) + fl * 11, c * 17 + fireSeed, 6101);
        const isBurnedSoot = fl >= 1 && ((fl * 5 + c * 9 + fireSeed) % 20) < 8;
        const isBroken = isBurnedSoot || (isDamaged ? (hash % 3 === 0) : (hash % 5 === 0));
        // Stage 2.55 (?v=255a): ZERO lit yellow peacetime windows inside combat zone (`combatZoneLitYellowWindows === 0`)!
        const wCol = isBurnedSoot ? [0.012, 0.014, 0.018] : (isBroken ? deepDarkRoom : coldGlass);
        const heat = 0.02;
        const ww = stepX * 0.58;
        const wh = stepY * 0.50;
        const isEnemyGlowBay = Boolean(winGlowMb && fl <= 2 && ((fl * 3 + c + fireSeed) % 3 !== 2));

        for (const side of [1, -1]) {
          // Strict >= 0.036 m Z-separation from base wall plane to eliminate facade Z-fighting at all camera distances!
          const fz = z + side * (d * 0.5 + 0.036);
          // Deep dark interior void / cold dusk glass (0.016 thick -> back face stays >= 0.028 m clear of wall)
          mb.addBox(x + ox, wy, fz, ww, wh, 0.016, wCol, { spec: isBroken ? 0.03 : 0.30, heat });
          if (isEnemyGlowBay) {
            const gCol = ((fl + c) % 2 === 0) ? enemyGlowAmber : enemyGlowRed;
            winGlowMb.addBox(x + ox, wy, fz + side * 0.012, ww * 0.90, wh * 0.88, 0.008, gCol, { spec: 0.08, heat: 0.78 });
          }
          // Protruding beveled concrete lintel & bottom sill casting clean soft depth around the opening!
          mb.addBeveledBox(x + ox, wy + wh * 0.54, fz + side * 0.030, ww + 0.065, 0.038, 0.058, isBurnedSoot ? [0.068, 0.074, 0.084] : lintelCol, 0.010, { spec: 0.14 });
          mb.addBeveledBox(x + ox, wy - wh * 0.54, fz + side * 0.034, ww + 0.075, 0.038, 0.066, frameCol, 0.010, { spec: 0.14 });
          // Left & right protruding masonry jambs + center mullion bar (unless blown out)
          mb.addBox(x + ox - ww * 0.51, wy, fz + side * 0.026, 0.034, wh, 0.048, frameCol, { spec: 0.14 });
          mb.addBox(x + ox + ww * 0.51, wy, fz + side * 0.026, 0.034, wh, 0.048, frameCol, { spec: 0.14 });
          if (!isBroken) {
            mb.addBox(x + ox, wy, fz + side * 0.024, 0.018, wh * 0.96, 0.016, [0.22, 0.23, 0.24], { spec: 0.14 });
          }
          if (floors >= 3 && fl >= 1 && (hash % 11) < 3 && Math.abs(ox) < w * 0.36) {
            const yAc = wy - wh * 0.54 - 0.14;
            if (yAc > yStart + 0.18) {
              addRussianSplitAcUnit3D(mb, true, side, z + side * (d * 0.5), x + ox, yAc, isBurnedSoot || isDamaged, hash);
            }
          }
        }
        if (isBroken && !spawnedFire && fl >= 1 && (hash % 11 === 0) && fireAnchors) {
          spawnedFire = true;
          // Thin curling dark window smoke wisp from shattered upper-floor openings (zero acid-yellow glow!)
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
      // Side facade windows with concrete frames (strict >= 0.036 m separation from side walls!)
      const sideCols = Math.max(2, Math.floor(cols * 0.65));
      const stepZ = (d * 0.74) / sideCols;
      for (let c = 0; c < sideCols; c++) {
        const oz = -d * 0.37 + stepZ * (c + 0.5);
        const sWh = stepY * 0.48;
        const sWw = stepZ * 0.54;
        for (const xSide of [1, -1]) {
          const fx = x + xSide * (w * 0.5 + 0.036);
          mb.addBox(fx, wy, z + oz, 0.016, sWh, sWw, deepDarkRoom, { spec: 0.06, heat: 0.10 });
          if (winGlowMb && fl <= 2 && ((fl + c) % 2 === 0)) {
            const gCol = (fl % 2 === 0) ? enemyGlowAmber : enemyGlowRed;
            winGlowMb.addBox(fx + xSide * 0.012, wy, z + oz, 0.008, sWh * 0.88, sWw * 0.88, gCol, { spec: 0.08, heat: 0.92 });
          }
          // Complete 4-sided beveled window surround on side facades so street-corner SquadCam angles never show floating openings!
          mb.addBeveledBox(fx + xSide * 0.028, wy - sWh * 0.53, z + oz, 0.056, 0.036, sWw + 0.056, frameCol, 0.009, { spec: 0.14 });
          mb.addBeveledBox(fx + xSide * 0.026, wy + sWh * 0.53, z + oz, 0.052, 0.036, sWw + 0.056, lintelCol, 0.009, { spec: 0.14 });
          mb.addBox(fx + xSide * 0.024, wy, z + oz - sWw * 0.51, 0.044, sWh, 0.030, frameCol, { spec: 0.14 });
          mb.addBox(fx + xSide * 0.024, wy, z + oz + sWw * 0.51, 0.044, sWh, 0.030, frameCol, { spec: 0.14 });
        }
      }
    }
  };

  if (variant === 0) {
    // ── Variant 0: Massive 5-Story Soviet Concrete Panel High-Rise (honest ~1.22u/floor vs 0.76u ~1.75m fighters!) ──
    const w = 1.60, d = 1.30, h = isDamaged ? 4.95 : 6.10;
    const panel = tintQ([0.39, 0.40, 0.41]);
    const balcCol = [0.33, 0.34, 0.36];
    // Ground foundation skirt extending -0.26 below baseY so sloped terrain NEVER leaves floating corners!
    mb.addBox(cx, baseY - 0.10, cz, w + 0.06, 0.34, d + 0.06, [0.22, 0.23, 0.24], { spec: 0.16 });
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, panel, { topCol: roofCol, spec: 0.16, heat: 0.09 });
    // Soft beveled corner pilasters to break raw 90-degree facade seams at eye level
    const pilCol = shadeCol(panel, 0.90);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        mb.addBeveledBox(cx + sx * (w * 0.5 - 0.012), baseY + h * 0.5, cz + sz * (d * 0.5 - 0.012), 0.092, h + 0.02, 0.092, pilCol, 0.018, { spec: 0.14 });
      }
    }
    // Sculpted 3D Concrete Balconies (slab, dark shadow recess, weathered parapet & rusted steel rail)
    const floors = isDamaged ? 4 : 5;
    for (let fl = 1; fl < floors; fl++) {
      const by = baseY + (h / floors) * (fl + 0.18);
      for (const ox of [-0.40, 0.40]) {
        for (const side of [1, -1]) {
          const bz = cz + side * (d * 0.5 + 0.11);
          mb.addBox(cx + ox, by - 0.08, bz, 0.46, 0.06, 0.22, shadeCol(balcCol, 0.84), { spec: 0.16 });
          mb.addBox(cx + ox, by + 0.08, cz + side * (d * 0.5 + 0.06), 0.40, 0.28, 0.10, [0.05, 0.055, 0.065], { spec: 0.05 });
          mb.addBox(cx + ox, by + 0.07, cz + side * (d * 0.5 + 0.20), 0.46, 0.26, 0.042, balcCol, { spec: 0.16 });
          mb.addBox(cx + ox, by + 0.21, cz + side * (d * 0.5 + 0.20), 0.48, 0.028, 0.054, [0.19, 0.20, 0.22], { spec: 0.18 });
        }
      }
    }
    addWindowRows(cx, baseY + 0.34, cz, w, h - 0.52, d, floors, 4, 3);
    // Rooftop concrete parapet, elevator penthouse, HVAC ducts & aerials
    // Right-rear rooftop zone (+0.04..+0.64, -0.46..+0.02) stays flat & clear for garrison emplacement!
    mb.addBox(cx, baseY + h + 0.06, cz, w + 0.08, 0.13, d + 0.08, shadeCol(panel, 0.78), { topCol: roofCol, spec: 0.16 });
    mb.addBox(cx - 0.32, baseY + h + 0.32, cz - 0.10, 0.50, 0.42, 0.46, shadeCol(panel, 0.84), { topCol: roofCol, spec: 0.16 });
    mb.addBox(cx + 0.32, baseY + h + 0.18, cz + 0.26, 0.28, 0.18, 0.26, [0.27, 0.28, 0.30], { spec: 0.18 });
    mb.addCylinder(cx - 0.44, baseY + h + 0.62, cz - 0.22, 0.018, 0.018, 0.95, 'y', 5, [0.30, 0.31, 0.33], { spec: 0.18 });
  } else if (variant === 1) {
    // ── Variant 1: 3-Story Weathered Brick Residential Block with Balconies, Flat Ridge Deck & Chimney ──
    const w = 1.60, d = 1.32, h = isDamaged ? 3.55 : 4.10;
    const brick = tintQ([0.38, 0.24, 0.19]);
    const trim = [0.42, 0.40, 0.36];
    mb.addBox(cx, baseY - 0.10, cz, w + 0.07, 0.34, d + 0.07, [0.24, 0.24, 0.25], { spec: 0.16 });
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, brick, { topCol: roofCol, spec: 0.15, heat: 0.10 });
    mb.addBox(cx, baseY + 0.14, cz, w + 0.08, 0.28, d + 0.08, [0.27, 0.28, 0.29], { spec: 0.16 });
    mb.addBox(cx, baseY + h - 0.05, cz, w + 0.11, 0.13, d + 0.11, trim, { topCol: roofCol, spec: 0.16 });
    // Stage 5 Node 1A: Removed flat featureless uniform trim blocks over brick windows so masonry & ambush hexes stay clean!
    addWindowRows(cx, baseY + 0.36, cz, w, h - 0.54, d, 3, 4, 7);
    // Broad flat-topped mansard/slate roof (top flat deck at y = h + 0.35) so rooftop garrison sits 100% solid!
    mb.addBox(cx, baseY + h + 0.19, cz, w * 0.96, 0.32, d * 0.94, snow ? [0.66, 0.69, 0.72] : (isBakhmutDark ? [0.142, 0.126, 0.122] : [0.23, 0.20, 0.19]), {
      taperTopX: 0.68, taperTopZ: 0.58, topCol: roofCol, spec: 0.16
    });
    mb.addBox(cx + 0.38, baseY + h + 0.42, cz - 0.14, 0.20, 0.38, 0.20, shadeCol(brick, 0.82), { spec: 0.16 });
  } else if (variant === 2) {
    // ── Variant 2: Tall Industrial Steel/Concrete Factory Workshop with Sawtooth Wings & Smokestack ──
    const w = 1.68, d = 1.40, h = 3.25;
    const wall = [0.30, 0.32, 0.34];
    const rust = [0.32, 0.21, 0.16];
    mb.addBox(cx, baseY - 0.10, cz, w + 0.06, 0.32, d + 0.06, [0.20, 0.21, 0.22], { spec: 0.16 });
    mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, wall, { topCol: roofCol, spec: 0.18 });
    // Twin sawtooth skylights flanking a solid flat concrete center roof platform (top at y = h + 0.20)
    for (const ox of [-0.50, 0.50]) {
      mb.addBox(cx + ox, baseY + h + 0.18, cz, 0.38, 0.30, d * 0.94, shadeCol(wall, 0.82), {
        taperTopX: 0.28, shiftTopX: -0.08, topCol: roofCol, spec: 0.17
      });
    }
    mb.addBox(cx, baseY + h + 0.10, cz, 0.64, 0.20, 0.96, shadeCol(wall, 0.88), { topCol: roofCol, spec: 0.17 });
    // Tall industrial bay gate + high clerestory glazing matching new 3.25u factory elevation
    mb.addBox(cx - 0.26, baseY + 0.68, cz + d * 0.5 + 0.042, 0.66, 1.36, 0.032, deepDarkRoom, { spec: 0.06 });
    mb.addBox(cx + 0.38, baseY + 2.18, cz + d * 0.5 + 0.042, 0.56, 0.50, 0.032, coldGlass, { spec: 0.52 });
    mb.addBox(cx - 0.26, baseY + 2.18, cz + d * 0.5 + 0.042, 0.56, 0.50, 0.032, coldGlass, { spec: 0.52 });
    if (winGlowMb) {
      winGlowMb.addBox(cx + 0.38, baseY + 2.18, cz + d * 0.5 + 0.062, 0.52, 0.44, 0.010, enemyGlowAmber, { spec: 0.08, heat: 0.92 });
      winGlowMb.addBox(cx - 0.26, baseY + 2.18, cz + d * 0.5 + 0.062, 0.52, 0.44, 0.010, enemyGlowRed, { spec: 0.08, heat: 0.90 });
      winGlowMb.addBox(cx - 0.26, baseY + 0.96, cz + d * 0.5 + 0.062, 0.56, 0.58, 0.010, enemyGlowRed, { spec: 0.08, heat: 0.90 });
      winGlowMb.addBox(cx + 0.12, baseY + 2.18, cz - d * 0.5 - 0.048, 0.68, 0.46, 0.010, enemyGlowAmber, { spec: 0.08, heat: 0.92 });
      for (const xSide of [1, -1]) {
        winGlowMb.addBox(cx + xSide * (w * 0.5 + 0.046), baseY + 2.18, cz, 0.010, 0.46, 0.62, enemyGlowRed, { spec: 0.08, heat: 0.90 });
      }
    }
    mb.addCylinder(cx + 0.58, baseY + h + 1.05, cz - 0.42, 0.12, 0.20, 2.25, 'y', 9, rust, { spec: 0.17, heat: 0.42 });
    mb.addCylinder(cx + 0.58, baseY + h + 1.85, cz - 0.42, 0.132, 0.138, 0.26, 'y', 9, [0.58, 0.20, 0.16], { spec: 0.16 });
    // No ambient smokestack black column on intact factories at match start
  } else {
    // ── Variant 3: 4-Story L-Shaped Corner Concrete Quarter + Rooftop Parapet & Courtyard Barricade ──
    const h = isDamaged ? 4.10 : 4.95;
    const conc = tintQ([0.36, 0.37, 0.35]);
    mb.addBox(cx - 0.12, baseY - 0.10, cz - 0.22, 1.48, 0.32, 0.86, [0.22, 0.23, 0.24], { spec: 0.16 });
    mb.addBox(cx - 0.12, baseY + h * 0.5, cz - 0.22, 1.42, h, 0.80, conc, { topCol: roofCol, spec: 0.16 });
    mb.addBox(cx - 0.12, baseY + h + 0.04, cz - 0.22, 1.46, 0.08, 0.84, shadeCol(conc, 0.80), { topCol: roofCol, spec: 0.16 });
    mb.addBox(cx - 0.36, baseY + h * 0.44, cz + 0.28, 0.88, h * 0.88, 0.78, shadeCol(conc, 0.94), { topCol: roofCol, spec: 0.16 });
    addWindowRows(cx - 0.12, baseY + 0.34, cz - 0.22, 1.42, h - 0.52, 0.80, 4, 3, 11);
    mb.addBeveledBox(cx + 0.38, baseY + 0.09, cz + 0.42, 0.46, 0.18, 0.18, shadeCol(conc, 0.88), 0.014, { rotY: -0.52, spec: 0.14 });
  }

  // Honest full-height ground-floor doorway entrance (~1.04u = ~2.4m tall, clearly towering over ~0.76u / ~1.75m fighters!)
  const doorZ = variant === 2 ? cz + 0.70 : variant === 1 ? cz + 0.66 : variant === 3 ? cz + 0.67 : cz + 0.65;
  const doorX = variant === 3 ? cx - 0.36 : variant === 2 ? cx + 0.38 : cx;
  const doorFrameCol = [0.28, 0.31, 0.33];
  const doorAccentCol = [0.25, 0.27, 0.28]; // Weathered concrete doorway threshold & lintel trim (no neon turquoise)
  // Deep dark open doorway void (>= 0.038 m clear of facade wall!)
  mb.addBox(doorX, baseY + 0.52, doorZ + 0.042, 0.54, 1.04, 0.034, [0.02, 0.025, 0.03], { spec: 0.04 });
  // Protruding beveled concrete doorway surround (lintel + side jambs + smooth threshold step)
  mb.addBeveledBox(doorX, baseY + 1.07, doorZ + 0.068, 0.70, 0.088, 0.102, doorFrameCol, 0.015, { spec: 0.15 });
  mb.addBeveledBox(doorX - 0.30, baseY + 0.52, doorZ + 0.062, 0.084, 1.04, 0.090, doorFrameCol, 0.014, { spec: 0.15 });
  mb.addBeveledBox(doorX + 0.30, baseY + 0.52, doorZ + 0.062, 0.084, 1.04, 0.090, doorFrameCol, 0.014, { spec: 0.15 });
  // Low concrete threshold step + restrained turquoise-green tactical cover doorway strip
  mb.addBeveledBox(doorX, baseY + 0.035, doorZ + 0.094, 0.64, 0.062, 0.145, [0.22, 0.27, 0.26], 0.012, { topCol: doorAccentCol, spec: 0.15 });
  mb.addBeveledBox(doorX, baseY + 1.12, doorZ + 0.090, 0.58, 0.030, 0.052, doorAccentCol, 0.006, { topCol: doorAccentCol, spec: 0.20 });

  // Quarter-specific street-level entrance canopies (Stage 5 Node 1A: removed parasitic flat shopfront sign slabs & flat breach wall squares!)
  if (qStyle === 0 || qStyle === 2) {
    // Concrete Soviet entryway visor canopy jutting out over the doorway
    mb.addBeveledBox(doorX, baseY + 1.19, doorZ + 0.18, 0.82, 0.058, 0.30, [0.26, 0.28, 0.30], 0.01, { spec: 0.16 });
  }
  if (variant === 0 && (quarterSeed % 5 === 0)) {
    // Iconic Soviet rooftop steel billboard frame on select corner high-rises (memorable skyline silhouette!)
    const roofTop = baseY + (isDamaged ? 4.95 : 6.10) + 0.12;
    mb.addBox(cx + 0.08, roofTop + 0.58, cz + 0.48, 1.12, 0.42, 0.04, [0.24, 0.26, 0.30], { spec: 0.20 });
    mb.addCylinder(cx - 0.34, roofTop + 0.26, cz + 0.48, 0.02, 0.022, 0.54, 'y', 4, [0.20, 0.21, 0.23], { spec: 0.24 });
    mb.addCylinder(cx + 0.50, roofTop + 0.26, cz + 0.48, 0.02, 0.022, 0.54, 'y', 4, [0.20, 0.21, 0.23], { spec: 0.24 });
  }

  if (isDamaged) {
    // Strictly grounded street-level cold fractured concrete rubble chunks (zero warm brown/yellow!)
    for (let i = 0; i < 5; i++) {
      const rx = cx + (rng() - 0.5) * 1.48;
      const rz = cz + (rng() - 0.5) * 1.28;
      mb.addBox(rx, baseY + 0.06, rz, 0.24, 0.13, 0.21, i % 2 === 0 ? [0.155, 0.164, 0.178] : [0.185, 0.194, 0.210], { rotY: rng() * 3, spec: 0.14 });
    }
  }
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
function addUrbanBlockVariant(mb, cx, baseY, cz, variant, weather, rng, isBakhmutDark = false) {
  const snow = weather === 'winter_frost' && !isBakhmutDark;
  const blindWall = isBakhmutDark
    ? (variant % 2 === 0 ? [0.175, 0.192, 0.218] : [0.200, 0.192, 0.202])
    : (variant % 2 === 0 ? [0.21, 0.23, 0.26] : [0.24, 0.23, 0.24]);
  const darkRib = isBakhmutDark ? [0.11, 0.12, 0.145] : [0.14, 0.15, 0.18];
  const roofTar = snow ? [0.56, 0.60, 0.64] : (isBakhmutDark ? [0.096, 0.104, 0.118] : [0.15, 0.16, 0.18]);
  const brickRubble = isBakhmutDark ? [0.27, 0.16, 0.13] : [0.34, 0.20, 0.16];
  const concreteSlab = isBakhmutDark ? [0.20, 0.21, 0.22] : [0.28, 0.29, 0.30];

  const w = variant === 2 ? 1.68 : 1.60;
  const d = variant === 2 ? 1.38 : 1.32;
  const h = variant === 0 ? 3.35 : variant === 1 ? 2.95 : variant === 2 ? 3.18 : 3.60;

  // Heavy sunken concrete plinth (zero floating corners)
  mb.addBox(cx, baseY - 0.10, cz, w + 0.08, 0.34, d + 0.08, [0.15, 0.16, 0.18], { spec: 0.14 });
  // Monolithic sealed blind industrial body (NO windows, NO doorway!)
  mb.addBox(cx, baseY + h * 0.5, cz, w, h, d, blindWall, { topCol: roofTar, spec: 0.14, heat: 0.05 });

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
  const gateBarCol = [0.17, 0.18, 0.21];
  const gateZ = cz + d * 0.5 + 0.038;
  // Steel gate header & side jambs grounded into baseY
  mb.addBox(cx, baseY + 1.16, gateZ, 0.96, 0.10, 0.06, gateFrameCol, { spec: 0.22 });
  mb.addBox(cx - 0.45, baseY + 0.56, gateZ, 0.08, 1.14, 0.06, gateFrameCol, { spec: 0.22 });
  mb.addBox(cx + 0.45, baseY + 0.56, gateZ, 0.08, 1.14, 0.06, gateFrameCol, { spec: 0.22 });
  // Twin ribbed steel gate leaves + heavy horizontal locking crossbar
  mb.addBox(cx - 0.20, baseY + 0.55, gateZ - 0.008, 0.38, 1.08, 0.034, gateLeafCol, { spec: 0.28 });
  mb.addBox(cx + 0.20, baseY + 0.55, gateZ - 0.008, 0.38, 1.08, 0.034, shadeCol(gateLeafCol, 0.94), { spec: 0.28 });
  mb.addBox(cx, baseY + 0.58, gateZ + 0.018, 0.72, 0.065, 0.032, gateBarCol, { spec: 0.24 });
  // Cold dark slate base strip along gate sill (strictly grounded, zero yellow hazard paint)
  mb.addBox(cx, baseY + 0.08, gateZ + 0.014, 0.76, 0.12, 0.024, [0.13, 0.14, 0.16], { spec: 0.16 });

  // Sealed front barricade: heavy concrete barrier + piled grey concrete rubble choking the front apron
  mb.addBox(cx, baseY + 0.16, cz + d * 0.5 + 0.08, 0.88, 0.30, 0.14, concreteSlab, { taperTopZ: 0.52, spec: 0.14 });
  for (let r = 0; r < 5; r++) {
    const rx = cx + (r - 2) * 0.24 + (rng() - 0.5) * 0.08;
    const rz = cz + d * 0.5 + 0.10 + (rng() - 0.5) * 0.08;
    mb.addBox(rx, baseY + 0.08 + (r % 2) * 0.05, rz, 0.24, 0.14, 0.18, concreteSlab, {
      rotY: rng() * 2.8, rotZ: (rng() - 0.5) * 0.35, spec: 0.13
    });
  }

  // Heavy industrial flat parapet + cold slate-grey HVAC exhaust unit, horizontal duct & TsAGI roof deflector
  mb.addBox(cx, baseY + h + 0.05, cz, w + 0.08, 0.10, d + 0.08, darkRib, { topCol: roofTar, spec: 0.14 });
  const hvacUrb = addFlatRoofRussianHvac3D(mb, cx, baseY + h, cz, w, d, (variant * 31 + 17) >>> 0, null);
  return Math.max(h + 0.26, hvacUrb.maxTopY - baseY + 0.05);
}

function addRuinsCluster(mb, cx, baseY, cz, weather, rng, fireAnchors) {
  // Stage 2.63 (?v=263a): Low horizontal dark cold-slate collapsed concrete slabs (height <= 0.34m <= 0.50m, screenLuma 30..38, ZERO vertical light-grey gravestones!)
  const conc = [0.174, 0.186, 0.206];
  const dark = [0.132, 0.142, 0.158];
  const rebarDark = [0.136, 0.146, 0.162];
  mb.addBox(cx - 0.38, baseY + 0.13, cz - 0.36, 0.78, 0.24, 0.46, conc, { rotY: 0.14, rotZ: 0.06, spec: 0.13 });
  mb.addBox(cx - 0.62, baseY + 0.10, cz + 0.06, 0.42, 0.19, 0.64, shadeCol(conc, 0.90), { rotY: -0.08, spec: 0.13 });
  mb.addBox(cx - 0.12, baseY + 0.055, cz + 0.34, 0.56, 0.11, 0.38, dark, { rotY: 0.18, spec: 0.11 });
  if (fireAnchors) {
    fireAnchors.push({
      x: cx - 0.20,
      y: baseY + 0.24,
      z: cz - 0.12,
      intensity: 0.0,
      smoke: true,
      isAmbientRuinWisp: true,
      isWindowSmolder: true
    });
  }
  for (let i = 0; i < 3; i++) {
    const rx = cx + (i === 0 ? -0.22 : i === 1 ? 0.34 : -0.48) + (rng() - 0.5) * 0.16;
    const rz = cz + (i === 0 ? -0.18 : i === 1 ? 0.24 : 0.42) + (rng() - 0.5) * 0.16;
    const rh = 0.07 + rng() * 0.05;
    mb.addBox(rx, baseY + rh * 0.36, rz, 0.20 + rng() * 0.14, rh, 0.18 + rng() * 0.12, shadeCol(conc, 0.76 + rng() * 0.18), {
      rotY: rng() * 3.1, spec: 0.12
    });
  }
  for (let r = 0; r < 3; r++) {
    mb.addCylinder(cx - 0.56 + r * 0.22, baseY + 0.22, cz - 0.36, 0.010, 0.010, 0.20, 'x', 4, rebarDark, {
      rotZ: (rng() - 0.5) * 0.24, spec: 0.15
    });
  }
  if (weather === 'winter_frost') {
    mb.addBox(cx - 0.14, baseY + 0.115, cz + 0.34, 0.48, 0.03, 0.32, [0.60, 0.65, 0.72], { rotY: 0.18, spec: 0.10 });
  }
}

/**
 * Step 4: RPG-Breached Wall / Blown-Open Compound Gate Opening (`ruins` with `tile.breachedWall = true`).
 * Stage 2.63 (?v=263a): Low grounded cold dark-slate concrete piers (height <= 0.40m <= 0.50m, screenLuma 30..38, ZERO tall light-grey slabs!).
 */
function addBreachedOpening3D(mb, cx, baseY, cz, weather, rng, fireAnchors) {
  const conc = [0.174, 0.186, 0.206];
  const scorchedConc = [0.132, 0.142, 0.158];
  const brickCol = [0.154, 0.165, 0.182];
  const gateSteel = [0.158, 0.176, 0.202];
  const rebarDark = [0.136, 0.146, 0.162];

  // Low shattered concrete threshold piers framing a clear ~1.10m central breach corridor (height <= 0.38m!)
  mb.addBox(cx - 0.70, baseY + 0.18, cz, 0.36, 0.36, 0.60, conc, { rotY: 0.06, spec: 0.13 });
  mb.addBox(cx - 0.58, baseY + 0.12, cz + 0.14, 0.30, 0.24, 0.44, scorchedConc, { rotY: -0.08, spec: 0.11 });
  mb.addBox(cx + 0.70, baseY + 0.17, cz, 0.36, 0.34, 0.58, shadeCol(conc, 0.92), { rotY: -0.06, spec: 0.13 });
  mb.addBox(cx + 0.58, baseY + 0.11, cz - 0.12, 0.30, 0.22, 0.40, scorchedConc, { rotY: 0.09, spec: 0.11 });

  // Soot-blackened breach threshold apron seated flush at groundY
  mb.addBox(cx, baseY + 0.025, cz, 1.16, 0.05, 0.84, scorchedConc, { spec: 0.10 });

  // Blown-off twisted steel gate leaf resting flat/slightly tilted on the ground beside the breach (0 floating!)
  mb.addBox(cx + 0.26, baseY + 0.052, cz + 0.44, 0.54, 0.052, 0.72, gateSteel, { rotY: 0.46, rotZ: 0.05, spec: 0.22 });

  // Grounded low concrete rubble heap across the threshold & pier bases
  const rubbleSpots = [
    [-0.44, 0.28, 0.24, 0.10, 0.20],
    [-0.18, -0.32, 0.22, 0.08, 0.18],
    [0.06, 0.18, 0.20, 0.07, 0.17],
    [0.42, -0.26, 0.26, 0.11, 0.22],
    [-0.36, -0.36, 0.20, 0.09, 0.18],
    [0.34, 0.32, 0.21, 0.08, 0.16]
  ];
  for (let i = 0; i < rubbleSpots.length; i++) {
    const [ox, oz, rw, rh, rd] = rubbleSpots[i];
    const col = (i % 3 === 0) ? brickCol : shadeCol(conc, 0.76 + (i % 2) * 0.14);
    mb.addBox(cx + ox, baseY + rh * 0.36, cz + oz, rw, rh, rd, col, {
      rotY: rng() * 3.14, spec: 0.12
    });
  }

  for (let r = 0; r < 2; r++) {
    mb.addCylinder(cx - 0.50, baseY + 0.18 + r * 0.10, cz + (r - 0.5) * 0.16, 0.010, 0.010, 0.24, 'x', 4, rebarDark, {
      rotZ: (rng() - 0.5) * 0.24, spec: 0.16
    });
    mb.addCylinder(cx + 0.50, baseY + 0.16 + r * 0.10, cz + (0.5 - r) * 0.16, 0.010, 0.010, 0.24, 'x', 4, rebarDark, {
      rotZ: (rng() - 0.5) * 0.24, spec: 0.16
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

  const isBakhmutMainGround = state.scenarioId === 'bakhmut';
  const tileBaseColor = (tType, gx, gy) => {
    const vHash = 0.90 + (((gx * 73 + gy * 151 + rngBase) & 255) / 255) * 0.20;
    if (isBakhmutMainGround) {
      // Stage 2.1e: Darkened wet graphite asphalt, concrete foundation pads & damp soot-darkened Donbas earth (~30-38% darker)
      if (tType === 'water' || tType === 'bridge' || tType === 'pontoon') return [0.095, 0.088, 0.078];
      if (tType === 'road') return shadeCol([0.086, 0.092, 0.104], vHash);
      if (tType === 'crater') return shadeCol([0.072, 0.068, 0.064], vHash);
      if (tType === 'trench' || tType === 'minefield' || tType === 'bunker') return shadeCol([0.084, 0.078, 0.072], vHash);
      if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') return shadeCol([0.112, 0.118, 0.126], vHash);
      if (tType === 'forest') return shadeCol([0.064, 0.070, 0.065], vHash);
      return shadeCol([0.076, 0.080, 0.077], vHash);
    }
    if (tType === 'water' || tType === 'bridge' || tType === 'pontoon') return pal.mudBank;
    if (tType === 'road') return isOpenSector ? shadeCol(pal.dirt, 1.08) : pal.road;
    if (tType === 'crater') return shadeCol(pal.dirt, 0.84);
    if (tType === 'trench' || tType === 'minefield' || tType === 'bunker') return shadeCol(pal.dirt, vHash * 0.92);
    if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') {
      return isOpenSector ? shadeCol(pal.dirt, 0.98) : [0.22, 0.23, 0.24];
    }
    if (tType === 'forest') return shadeCol(pal.grass, vHash * 0.84);
    return shadeCol(pal.grass, vHash);
  };

  const tileMatSpec = (tType) => {
    if (isBakhmutMainGround) {
      // Keep roads/pads >= 0.33 (pure wet asphalt/concrete in PBR_FRAG above shoulderBand) and soil <= 0.04 (below shoulderBand!)
      if (tType === 'road') return 0.36;
      if (tType === 'building' || tType === 'urban_block' || tType === 'ruins') return 0.33;
      return 0.04;
    }
    if (tType === 'road') return isOpenSector ? 0.08 : 0.30;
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

  const skipLegacyUrbanGroundEmit = state.scenarioId === 'bakhmut' || state.scenarioId === 'bakhmut_polygon';
  if (!skipLegacyUrbanGroundEmit) {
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

  if (!skipLegacyUrbanGroundEmit) {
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

  // Stage 2.66 (?v=266a): On bakhmut/bakhmut_polygon, renderer3d.js strips 100% of legacy SUB=3 ground & horizon skirt
  // triangles (replacing them with terrain:cleanStreets + terrain:outskirts76m), so skip emitting them here!
  if (!skipLegacyUrbanGroundEmit) {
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
  const isBakhmutMain = state.scenarioId === 'bakhmut';
  const isBakhmutLike =
    isBakhmutMain ||
    state.scenarioId === 'bakhmut_polygon' ||
    state.scenarioId === 'avdiivka' ||
    state.scenarioId === 'mariupol';
  const nearPad = isOpenSector ? 32 : 30;
  const midPad = isOpenSector ? 140 : 130;
  const pad = isOpenSector ? 540 : 520;
  const hCol = isOpenSector
    ? shadeCol(pal.grass, 0.95)
    : isBakhmutMain
      ? [0.044, 0.050, 0.066]
      : isBakhmutLike
        ? [0.150, 0.166, 0.186]
        : shadeCol(pal.grass, 0.84);
  const midCol = isOpenSector
    ? shadeCol(pal.grass, 0.88)
    : isBakhmutMain
      ? [0.038, 0.045, 0.062]
      : isBakhmutLike
        ? [0.138, 0.156, 0.180]
        : [pal.grass[0] * 0.56 + 0.072, pal.grass[1] * 0.58 + 0.082, pal.grass[2] * 0.62 + 0.094];
  const farCol = isOpenSector
    ? [pal.grass[0] * 0.88 + 0.03, pal.grass[1] * 0.90 + 0.03, pal.grass[2] * 0.94 + 0.04]
    : isBakhmutMain
      ? [0.035, 0.043, 0.063]
      : [0.132, 0.154, 0.182]; // Matches dark twilight urban atmospheric fogCol seamlessly!
  const nearY = isOpenSector ? 0.02 : (isBakhmutMain ? 0.0 : -0.02);
  const skirtY = isOpenSector ? -0.10 : (isBakhmutMain ? -0.04 : -0.14);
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
  if (!skipLegacyUrbanGroundEmit) {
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
    const c00 = gridY[0], c10 = gridY[NX - 1], c01 = gridY[(NZ - 1) * NX], c11 = gridY[NZ * NX - 1];
    {
      const nc00 = c00 * 0.58 + nearY * 0.42;
      const nc10 = c10 * 0.58 + nearY * 0.42;
      const nc01 = c01 * 0.58 + nearY * 0.42;
      const nc11 = c11 * 0.58 + nearY * 0.42;
      addUpwardQuad([-nearPad, nc00, -nearPad], [0, nc00, -nearPad], [0, c00, 0], [-nearPad, nc00, 0], hCol, 0.06, 0.08);
      addUpwardQuad([mapW, nc10, -nearPad], [mapW + nearPad, nc10, -nearPad], [mapW + nearPad, nc10, 0], [mapW, c10, 0], hCol, 0.06, 0.08);
      addUpwardQuad([-nearPad, nc01, mapH], [0, c01, mapH], [0, nc01, mapH + nearPad], [-nearPad, nc01, mapH + nearPad], hCol, 0.06, 0.08);
      addUpwardQuad([mapW, c11, mapH], [mapW + nearPad, nc11, mapH], [mapW + nearPad, nc11, mapH + nearPad], [mapW, nc11, mapH + nearPad], hCol, 0.06, 0.08);
      addUpwardQuad([-pad, skirtY, -pad], [0, skirtY, -pad], [0, nc00, -nearPad], [-pad, skirtY, -nearPad], farCol, 0.05, 0.08);
      addUpwardQuad([-pad, skirtY, -nearPad], [-nearPad, nc00, -nearPad], [-nearPad, nc00, 0], [-pad, skirtY, 0], farCol, 0.05, 0.08);
      addUpwardQuad([mapW, skirtY, -pad], [mapW + pad, skirtY, -pad], [mapW + pad, skirtY, -nearPad], [mapW, nc10, -nearPad], farCol, 0.05, 0.08);
      addUpwardQuad([mapW + nearPad, nc10, -nearPad], [mapW + pad, skirtY, -nearPad], [mapW + pad, skirtY, 0], [mapW + nearPad, nc10, 0], farCol, 0.05, 0.08);
      addUpwardQuad([-pad, skirtY, mapH], [-nearPad, nc01, mapH], [-nearPad, nc01, mapH + nearPad], [-pad, skirtY, mapH + nearPad], farCol, 0.05, 0.08);
      addUpwardQuad([-pad, skirtY, mapH + nearPad], [0, nc01, mapH + nearPad], [0, skirtY, mapH + pad], [-pad, skirtY, mapH + pad], farCol, 0.05, 0.08);
      addUpwardQuad([mapW + nearPad, nc11, mapH], [mapW + pad, skirtY, mapH], [mapW + pad, skirtY, mapH + nearPad], [mapW + nearPad, nc11, mapH + nearPad], farCol, 0.05, 0.08);
      addUpwardQuad([mapW, nc11, mapH + nearPad], [mapW + pad, skirtY, mapH + nearPad], [mapW + pad, skirtY, mapH + pad], [mapW, skirtY, mapH + pad], farCol, 0.05, 0.08);
    }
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
  let outerTexturedBuildingsCount = 0;
  let outerBuildingMaxWidthM = 0;
  let outerBuildingMinFloors = 99;
  let outerBuildingMaxFloors = 0;
  let southOuterMaxHeightM = 0;
  let southOuterLowBuildingsCount = 0;
  const outerBuildingsSides = { north: 0, south: 0, west: 0, east: 0 };
  let outerPitchedCount = 0;
  let outerFlatCount = 0;
  let outerMonoCount = 0;
  let outerLShapedCount = 0;
  let perimeterFenceTriangles = 0;
  const horizonRng = makeRng3D(rngBase + 9187);
  if (isUrbanHorizon && isBakhmutMain) {
    // Stage 2.1e:
    // 1) Real looped 5-9 story Soviet panel apartment blocks on ALL 4 sides (North, West, East & South rear behind fence)
    //    in strict native 1-tile scale (1.60 x 1.30m corpus sections, individual apartment windows, balconies, entrance canopies,
    //    parapets & elevator penthouses) using the native triplanar Soviet concrete panel PBR atlas (spec=0.16, 0 giant blocks, 0 stripes!).
    // 2) Dark graphite outer asphalt street & courtyard microdistrict grid continuing radial & ring avenues on all 4 sides.
    // 3) Slimmed physical PO-2 concrete plinth + angled steel Y-posts + barbed wire / Егоза coils (~1800-2400 triangles).
    const fogTwilight = [0.035, 0.043, 0.063];
    const outerYardCol = [0.050, 0.054, 0.062];
    const outerCurbCol = [0.084, 0.089, 0.100];
    const outerAsphCol = [0.062, 0.068, 0.080];
    const outerExtent = 16.0;

    // 4-side dark courtyard microdistrict ground pads around [0..mapW] x [0..mapH]
    addUpwardQuad([-outerExtent, 0.004, -outerExtent], [mapW + outerExtent, 0.004, -outerExtent], [mapW + outerExtent, 0.004, -0.04], [-outerExtent, 0.004, -0.04], outerYardCol, 0.04, 0.02);
    addUpwardQuad([-outerExtent, 0.004, mapH + 0.04], [mapW + outerExtent, 0.004, mapH + 0.04], [mapW + outerExtent, 0.004, mapH + outerExtent], [-outerExtent, 0.004, mapH + outerExtent], outerYardCol, 0.04, 0.02);
    addUpwardQuad([-outerExtent, 0.004, -0.04], [-0.04, 0.004, -0.04], [-0.04, 0.004, mapH + 0.04], [-outerExtent, 0.004, mapH + 0.04], outerYardCol, 0.04, 0.02);
    addUpwardQuad([mapW + 0.04, 0.004, -0.04], [mapW + outerExtent, 0.004, -0.04], [mapW + outerExtent, 0.004, mapH + 0.04], [mapW + 0.04, 0.004, mapH + 0.04], outerYardCol, 0.04, 0.02);

    const emitOuterRoadStrip = (x0, z0, x1, z1, isHoriz, yBase = 0.010) => {
      if (isHoriz) {
        addUpwardQuad([x0, yBase, z0 - 0.88], [x1, yBase, z0 - 0.88], [x1, yBase, z0 + 0.88], [x0, yBase, z0 + 0.88], outerCurbCol, 0.33, 0.03);
        addUpwardQuad([x0, yBase + 0.004, z0 - 0.64], [x1, yBase + 0.004, z0 - 0.64], [x1, yBase + 0.004, z0 + 0.64], [x0, yBase + 0.004, z0 + 0.64], outerAsphCol, 0.36, 0.03);
      } else {
        addUpwardQuad([x0 - 0.88, yBase, z0], [x0 + 0.88, yBase, z0], [x0 + 0.88, yBase, z1], [x0 - 0.88, yBase, z1], outerCurbCol, 0.33, 0.03);
        addUpwardQuad([x0 - 0.64, yBase + 0.004, z0], [x0 + 0.64, yBase + 0.004, z0], [x0 + 0.64, yBase + 0.004, z1], [x0 - 0.64, yBase + 0.004, z1], outerAsphCol, 0.36, 0.03);
      }
    };

    // Continue every internal perimeter road outward across the outer city blocks (all 4 sides)
    const roadColsN = new Set();
    const roadColsS = new Set();
    const roadRowsW = new Set();
    const roadRowsE = new Set();
    for (let gx = 0; gx < W; gx++) {
      const wx = (gx + 0.5) * S;
      if (state.grid[0]?.[gx]?.type === 'road') {
        roadColsN.add(gx);
        emitOuterRoadStrip(wx, -outerExtent, wx, -0.02, false, 0.011);
      }
      if (state.grid[H - 1]?.[gx]?.type === 'road') {
        roadColsS.add(gx);
        emitOuterRoadStrip(wx, mapH + 0.02, wx, mapH + outerExtent, false, 0.011);
      }
    }
    for (let gy = 0; gy < H; gy++) {
      const wz = (gy + 0.5) * S;
      if (state.grid[gy]?.[0]?.type === 'road') {
        roadRowsW.add(gy);
        emitOuterRoadStrip(-outerExtent, wz, -0.02, wz, true, 0.011);
      }
      if (state.grid[gy]?.[W - 1]?.type === 'road') {
        roadRowsE.add(gy);
        emitOuterRoadStrip(mapW + 0.02, wz, mapW + outerExtent, wz, true, 0.011);
      }
    }
    if (!skipLegacyUrbanGroundEmit) {
    // Looped microdistrict ring streets between Ring 0 and Ring 1 on all 4 sides (incl. South low-rise garage/depot service lanes!)
    emitOuterRoadStrip(-outerExtent, -5.0, mapW + outerExtent, -5.0, true, 0.009);
    emitOuterRoadStrip(-outerExtent, -10.2, mapW + outerExtent, -10.2, true, 0.009);
    emitOuterRoadStrip(-outerExtent, mapH + 1.55, mapW + outerExtent, mapH + 1.55, true, 0.009);
    emitOuterRoadStrip(-outerExtent, mapH + 5.35, mapW + outerExtent, mapH + 5.35, true, 0.009);
    emitOuterRoadStrip(-5.0, -outerExtent, -5.0, mapH + outerExtent, false, 0.009);
    emitOuterRoadStrip(-10.2, -outerExtent, -10.2, mapH + outerExtent, false, 0.009);
    emitOuterRoadStrip(mapW + 5.0, -outerExtent, mapW + 5.0, mapH + outerExtent, false, 0.009);
    emitOuterRoadStrip(mapW + 10.2, -outerExtent, mapW + 10.2, mapH + outerExtent, false, 0.009);

    // Quarter facade palettes matching internal addBuildingVariant()
    const outerPanelPalettes = [
      [0.39, 0.40, 0.42], // Soviet concrete panel
      [0.36, 0.38, 0.41], // Cold slate panel
      [0.37, 0.25, 0.20], // Weathered Soviet brick/panel
      [0.38, 0.37, 0.34]  // Ochre concrete quarter
    ];
    const mixToFog = (col, fogK) => [
      col[0] * (1 - fogK) + fogTwilight[0] * fogK,
      col[1] * (1 - fogK) + fogTwilight[1] * fogK,
      col[2] * (1 - fogK) + fogTwilight[2] * fogK
    ];
    const pushWallWinQuad = (x0, y0, z0, x1, y1, z1, nx, ny, nz, col, spec, heat) => {
      // Two triangles with explicit outward face normal
      if (Math.abs(nz) > 0.5) {
        if (nz > 0) {
          solid.pushVertex(x0, y0, z0, 0, 0, 1, col, spec, heat);
          solid.pushVertex(x1, y0, z0, 0, 0, 1, col, spec, heat);
          solid.pushVertex(x1, y1, z0, 0, 0, 1, col, spec, heat);
          solid.pushVertex(x0, y0, z0, 0, 0, 1, col, spec, heat);
          solid.pushVertex(x1, y1, z0, 0, 0, 1, col, spec, heat);
          solid.pushVertex(x0, y1, z0, 0, 0, 1, col, spec, heat);
        } else {
          solid.pushVertex(x1, y0, z0, 0, 0, -1, col, spec, heat);
          solid.pushVertex(x0, y0, z0, 0, 0, -1, col, spec, heat);
          solid.pushVertex(x0, y1, z0, 0, 0, -1, col, spec, heat);
          solid.pushVertex(x1, y0, z0, 0, 0, -1, col, spec, heat);
          solid.pushVertex(x0, y1, z0, 0, 0, -1, col, spec, heat);
          solid.pushVertex(x1, y1, z0, 0, 0, -1, col, spec, heat);
        }
      } else if (nx > 0) {
        solid.pushVertex(x0, y0, z1, 1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y0, z0, 1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y1, z0, 1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y0, z1, 1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y1, z0, 1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y1, z1, 1, 0, 0, col, spec, heat);
      } else {
        solid.pushVertex(x0, y0, z0, -1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y0, z1, -1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y1, z1, -1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y0, z0, -1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y1, z1, -1, 0, 0, col, spec, heat);
        solid.pushVertex(x0, y1, z0, -1, 0, 0, col, spec, heat);
      }
    };

    // Stage 2.3 Node 2: Elongated multi-entrance & L-shaped outer residential blocks (West, North, East)
    // with varied 3-9 story heights, native facade panel atlas (spec=0.16), individual recessed twilight windows,
    // loggia columns, and varied pitched slate/rusted-iron & flat bitumen roofs (merged into static `solid` VBO!).
    const emitOuterMultiSectionBlock = (bx, bz, spanAlongZ, lenM, depthM, floorsRaw, ringIdx, seedIdx, sideKey, roofStyle = 'auto', lWingSign = 0) => {
      const floors = Math.max(3, Math.min(9, Math.round(floorsRaw)));
      const w = spanAlongZ ? depthM : lenM;
      const d = spanAlongZ ? lenM : depthM;
      const h = 0.36 + floors * 0.94;
      const dim = ringIdx === 0
        ? (0.47 + (seedIdx % 3) * 0.04)
        : (0.41 + (seedIdx % 2) * 0.03);
      const fogBlend = ringIdx === 0 ? 0.05 : 0.24;
      const basePal = outerPanelPalettes[seedIdx % outerPanelPalettes.length];
      const wallCol = mixToFog(shadeCol(basePal, dim), fogBlend);
      const plinthCol = mixToFog(shadeCol(basePal, dim * 0.56), fogBlend);
      const parapetCol = mixToFog(shadeCol(basePal, dim * 0.78), fogBlend);
      const balcCol = mixToFog(shadeCol([0.33, 0.34, 0.36], dim * 0.88), fogBlend);
      const roofBitumen = mixToFog([0.080, 0.086, 0.100], fogBlend);
      const winVoid = mixToFog([0.016, 0.020, 0.028], fogBlend * 0.5);
      const winGlass = mixToFog([0.032, 0.046, 0.064], fogBlend * 0.5);
      const baseY = -0.04;

      const usePitched = roofStyle === 'pitched' ||
        (roofStyle === 'auto' && floors <= 5 && ((seedIdx % 5) < 2));
      const useMonoTech = !usePitched && (roofStyle === 'mono' ||
        (roofStyle === 'auto' && floors <= 3));

      solid.addBox(bx, baseY - 0.08, bz, w + 0.06, 0.28, d + 0.06, plinthCol, { spec: 0.15, heat: 0.03 });
      solid.addBox(bx, baseY + h * 0.5, bz, w, h, d, wallCol, { topCol: roofBitumen, spec: 0.16, heat: 0.05 });

      if (lWingSign !== 0 && lenM >= 3.2) {
        outerLShapedCount++;
        const wingFloors = Math.max(3, floors - ((seedIdx & 1) ? 1 : 0));
        const wingH = 0.36 + wingFloors * 0.94;
        const wingExt = 1.65;
        if (!spanAlongZ) {
          const wxWing = bx + (lWingSign > 0 ? (w * 0.5 - 0.70) : (-w * 0.5 + 0.70));
          const wzWing = bz + (sideKey === 'north' ? -1 : 1) * (d * 0.5 + wingExt * 0.5 - 0.02);
          solid.addBox(wxWing, baseY - 0.08, wzWing, 1.44, 0.28, wingExt + 0.06, plinthCol, { spec: 0.15, heat: 0.03 });
          solid.addBox(wxWing, baseY + wingH * 0.5, wzWing, 1.40, wingH, wingExt, shadeCol(wallCol, 0.95), { topCol: roofBitumen, spec: 0.16, heat: 0.05 });
          solid.addBox(wxWing, baseY + wingH + 0.05, wzWing, 1.44, 0.10, wingExt + 0.04, parapetCol, { topCol: roofBitumen, spec: 0.16 });
        } else {
          const wxWing = bx + (sideKey === 'west' ? -1 : 1) * (w * 0.5 + wingExt * 0.5 - 0.02);
          const wzWing = bz + (lWingSign > 0 ? (d * 0.5 - 0.70) : (-d * 0.5 + 0.70));
          solid.addBox(wxWing, baseY - 0.08, wzWing, wingExt + 0.06, 0.28, 1.44, plinthCol, { spec: 0.15, heat: 0.03 });
          solid.addBox(wxWing, baseY + wingH * 0.5, wzWing, wingExt, wingH, 1.40, shadeCol(wallCol, 0.95), { topCol: roofBitumen, spec: 0.16, heat: 0.05 });
          solid.addBox(wxWing, baseY + wingH + 0.05, wzWing, wingExt + 0.04, 0.10, 1.44, parapetCol, { topCol: roofBitumen, spec: 0.16 });
        }
      }

      if (usePitched) {
        outerPitchedCount++;
        const isIron = (seedIdx % 3) === 0;
        const pCol = mixToFog(isIron ? [0.162, 0.110, 0.090] : [0.122, 0.128, 0.142], fogBlend);
        const pTop = mixToFog(isIron ? [0.188, 0.130, 0.106] : [0.156, 0.164, 0.178], fogBlend);
        const rH = 0.44 + (seedIdx % 3) * 0.05;
        const hipTaper = (seedIdx & 1) === 0 ? Math.max(0.72, (lenM - 1.1) / Math.max(1.6, lenM)) : 0.98;
        solid.addBox(bx, baseY + h + rH * 0.5, bz, w + 0.08, rH, d + 0.08, pCol, {
          taperTopX: spanAlongZ ? 0.07 : hipTaper,
          taperTopZ: spanAlongZ ? hipTaper : 0.07,
          topCol: pTop,
          spec: isIron ? 0.20 : 0.14,
          heat: 0.04
        });
        const chimCnt = lenM >= 4.6 ? 2 : 1;
        for (let ci = 0; ci < chimCnt; ci++) {
          const offL = (ci === 0 ? -0.24 : 0.28) * lenM;
          const cxC = spanAlongZ ? (bx + 0.16) : (bx + offL);
          const czC = spanAlongZ ? (bz + offL) : (bz - 0.16);
          solid.addBox(cxC, baseY + h + rH * 0.85, czC, 0.20, 0.34, 0.20, parapetCol, { spec: 0.14 });
        }
      } else if (useMonoTech) {
        outerMonoCount++;
        solid.addBox(bx, baseY + h + 0.09, bz, w + 0.06, 0.18, d + 0.06, parapetCol, {
          taperTopX: 0.98, taperTopZ: 0.98, topCol: roofBitumen, spec: 0.16
        });
        solid.addBox(bx + (spanAlongZ ? 0 : 0.35), baseY + h + 0.25, bz + (spanAlongZ ? 0.35 : 0), 0.42, 0.18, 0.32, balcCol, { spec: 0.22 });
      } else {
        outerFlatCount++;
        const pH = 0.12;
        const pT = 0.08;
        solid.addBox(bx, baseY + h + pH * 0.5, bz - d * 0.5 + pT * 0.5, w, pH, pT, parapetCol, { topCol: roofBitumen, spec: 0.16 });
        solid.addBox(bx, baseY + h + pH * 0.5, bz + d * 0.5 - pT * 0.5, w, pH, pT, parapetCol, { topCol: roofBitumen, spec: 0.16 });
        solid.addBox(bx - w * 0.5 + pT * 0.5, baseY + h + pH * 0.5, bz, pT, pH, d - pT * 2, parapetCol, { topCol: roofBitumen, spec: 0.16 });
        solid.addBox(bx + w * 0.5 - pT * 0.5, baseY + h + pH * 0.5, bz, pT, pH, d - pT * 2, parapetCol, { topCol: roofBitumen, spec: 0.16 });

        const bhOff = (((seedIdx % 3) - 1) * 0.26 + 0.11) * lenM;
        const bhX = spanAlongZ ? (bx - 0.14) : (bx + bhOff);
        const bhZ = spanAlongZ ? (bz + bhOff) : (bz - 0.14);
        solid.addBox(bhX, baseY + h + 0.22, bhZ, 0.52, 0.38, 0.42, parapetCol, { topCol: roofBitumen, spec: 0.15, heat: 0.04 });
        if (lenM >= 4.8) {
          const vX = spanAlongZ ? (bx + 0.18) : (bx - bhOff * 0.75);
          const vZ = spanAlongZ ? (bz - bhOff * 0.75) : (bz + 0.18);
          solid.addBox(vX, baseY + h + 0.12, vZ, 0.38, 0.20, 0.22, balcCol, { spec: 0.16 });
        }
      }

      const entrances = Math.max(1, Math.min(3, Math.round(lenM / 2.2)));
      const loggiaH = Math.max(1.2, h - 1.26);
      const loggiaCy = baseY + 0.96 + loggiaH * 0.5;
      if (!spanAlongZ) {
        const faceSign = sideKey === 'north' ? 1 : -1;
        const dz = bz + faceSign * (d * 0.5 + 0.032);
        for (let ei = 0; ei < entrances; ei++) {
          const ex = bx - lenM * 0.36 + (entrances > 1 ? (ei / (entrances - 1)) * (lenM * 0.72) : 0);
          pushWallWinQuad(ex - 0.22, baseY + 0.04, dz, ex + 0.22, baseY + 0.88, dz, 0, 0, faceSign, winVoid, 0.06, 0.02);
          solid.addBox(ex, baseY + 0.94, bz + faceSign * (d * 0.5 + 0.11), 0.62, 0.052, 0.20, parapetCol, { spec: 0.15 });
          if (floors >= 4) {
            const lx = ex + (ei % 2 === 0 ? 0.52 : -0.52);
            if (Math.abs(lx - bx) < w * 0.5 - 0.26) {
              solid.addBox(lx, loggiaCy, bz + faceSign * (d * 0.5 + 0.08), 0.38, loggiaH, 0.14, balcCol, { topCol: roofBitumen, spec: 0.16, heat: 0.04 });
            }
          }
        }
      } else {
        const dxSign = sideKey === 'east' ? -1 : 1;
        const dx = bx + dxSign * (w * 0.5 + 0.032);
        for (let ei = 0; ei < entrances; ei++) {
          const ez = bz - lenM * 0.36 + (entrances > 1 ? (ei / (entrances - 1)) * (lenM * 0.72) : 0);
          pushWallWinQuad(dx, baseY + 0.04, ez - 0.22, dx, baseY + 0.88, ez + 0.22, dxSign, 0, 0, winVoid, 0.06, 0.02);
          solid.addBox(bx + dxSign * (w * 0.5 + 0.11), baseY + 0.94, ez, 0.20, 0.052, 0.62, parapetCol, { spec: 0.15 });
          if (floors >= 4) {
            const lz = ez + (ei % 2 === 0 ? 0.52 : -0.52);
            if (Math.abs(lz - bz) < d * 0.5 - 0.26) {
              solid.addBox(bx + dxSign * (w * 0.5 + 0.08), loggiaCy, lz, 0.14, loggiaH, 0.38, balcCol, { topCol: roofBitumen, spec: 0.16, heat: 0.04 });
            }
          }
        }
      }

      const colsLong = Math.max(4, Math.min(14, Math.round(lenM * 2.1)));
      const colsShort = 2;
      const winSpanY = h - 0.48;
      const stepY = winSpanY / floors;
      const wh = Math.min(0.44, stepY * 0.48);
      const stepLong = (lenM * 0.88) / colsLong;
      const wwLong = Math.min(0.28, stepLong * 0.52);
      const stepShort = (depthM * 0.74) / colsShort;
      const wwShort = Math.min(0.26, stepShort * 0.52);

      for (let fl = 0; fl < floors; fl++) {
        const wy0 = baseY + 0.30 + stepY * (fl + 0.26);
        const wy1 = wy0 + wh;
        for (let ci = 0; ci < colsLong; ci++) {
          const oL = -lenM * 0.44 + stepLong * (ci + 0.5);
          const whash = (fl * 7 + ci * 13 + seedIdx * 5) % 11;
          const colW = whash % 3 === 0 ? winVoid : winGlass;
          const spW = whash % 3 === 0 ? 0.06 : 0.42;
          if (!spanAlongZ) {
            pushWallWinQuad(bx + oL - wwLong * 0.5, wy0, bz + (d * 0.5 + 0.032), bx + oL + wwLong * 0.5, wy1, bz + (d * 0.5 + 0.032), 0, 0, 1, colW, spW, 0.04);
            pushWallWinQuad(bx + oL - wwLong * 0.5, wy0, bz - (d * 0.5 + 0.032), bx + oL + wwLong * 0.5, wy1, bz - (d * 0.5 + 0.032), 0, 0, -1, colW, spW, 0.04);
          } else {
            pushWallWinQuad(bx + (w * 0.5 + 0.032), wy0, bz + oL - wwLong * 0.5, bx + (w * 0.5 + 0.032), wy1, bz + oL + wwLong * 0.5, 1, 0, 0, colW, spW, 0.04);
            pushWallWinQuad(bx - (w * 0.5 + 0.032), wy0, bz + oL - wwLong * 0.5, bx - (w * 0.5 + 0.032), wy1, bz + oL + wwLong * 0.5, -1, 0, 0, colW, spW, 0.04);
          }
        }
        for (let ci = 0; ci < colsShort; ci++) {
          const oS = -depthM * 0.37 + stepShort * (ci + 0.5);
          const colW = ((fl + ci + seedIdx) & 1) === 0 ? winVoid : winGlass;
          if (!spanAlongZ) {
            pushWallWinQuad(bx + (w * 0.5 + 0.032), wy0, bz + oS - wwShort * 0.5, bx + (w * 0.5 + 0.032), wy1, bz + oS + wwShort * 0.5, 1, 0, 0, colW, 0.18, 0.04);
            pushWallWinQuad(bx - (w * 0.5 + 0.032), wy0, bz + oS - wwShort * 0.5, bx - (w * 0.5 + 0.032), wy1, bz + oS + wwShort * 0.5, -1, 0, 0, colW, 0.18, 0.04);
          } else {
            pushWallWinQuad(bx + oS - wwShort * 0.5, wy0, bz + (d * 0.5 + 0.032), bx + oS + wwShort * 0.5, wy1, bz + (d * 0.5 + 0.032), 0, 0, 1, colW, 0.18, 0.04);
            pushWallWinQuad(bx + oS - wwShort * 0.5, wy0, bz - (d * 0.5 + 0.032), bx + oS + wwShort * 0.5, wy1, bz - (d * 0.5 + 0.032), 0, 0, -1, colW, 0.18, 0.04);
          }
        }
      }

      outerTexturedBuildingsCount++;
      if (sideKey && outerBuildingsSides[sideKey] != null) outerBuildingsSides[sideKey]++;
      const maxDim = Math.max(w, d);
      if (maxDim > outerBuildingMaxWidthM) outerBuildingMaxWidthM = maxDim;
      if (floors < outerBuildingMinFloors) outerBuildingMinFloors = floors;
      if (floors > outerBuildingMaxFloors) outerBuildingMaxFloors = floors;
    };

    const emitGroupedOuterBlocks = (startIdx, endIdx, isRoadFn, ringIdx, sideKey, spanAlongZ, fixedCoordBase, seedSalt) => {
      let cur = startIdx;
      let blockSeq = 0;
      while (cur <= endIdx) {
        if (isRoadFn(cur)) {
          cur++;
          continue;
        }
        let avail = 0;
        while (cur + avail <= endIdx && !isRoadFn(cur + avail)) avail++;
        const bSeed = (((cur + 31) * 17 + ringIdx * 43 + seedSalt * 13 + blockSeq * 7) >>> 0);
        const wantSpan = avail >= 4
          ? ([3, 4, 2, 3][bSeed % 4])
          : avail === 3
            ? ((bSeed % 3 === 0) ? 2 : 3)
            : avail;
        const spanTiles = Math.max(1, Math.min(avail, wantSpan));
        const midCoord = ((cur + (spanTiles - 1) * 0.5) + 0.5) * S;
        const lenM = spanTiles === 1 ? 1.66 : (spanTiles * S - 0.52);
        const depthM = 1.42 + (bSeed % 3) * 0.08;
        const jitter = ((bSeed % 3) - 1) * 0.24;

        const nearSouthEnd = spanAlongZ && (cur + spanTiles - 1 >= H - 2);
        let floors = spanTiles === 1
          ? (ringIdx === 1 ? 8 : 7)
          : [4, 5, 6, 4, 8, 5, 3, 7, 5][(bSeed + ringIdx * 2) % 9];
        if (ringIdx === 1 && floors < 5 && !nearSouthEnd) floors += 2;
        if (nearSouthEnd) floors = Math.min(4, floors);

        const roofStyle = floors <= 3
          ? 'mono'
          : (floors <= 5 && ((bSeed + blockSeq) % 2 === 0))
            ? 'pitched'
            : 'flat';
        const lWingSign = (spanTiles >= 2 && (bSeed % 3 === 1) && !nearSouthEnd)
          ? ((bSeed & 1) ? 1 : -1)
          : 0;

        if (!spanAlongZ) {
          emitOuterMultiSectionBlock(midCoord, fixedCoordBase + jitter, false, lenM, depthM, floors, ringIdx, bSeed, sideKey, roofStyle, lWingSign);
        } else {
          emitOuterMultiSectionBlock(fixedCoordBase + jitter, midCoord, true, lenM, depthM, floors, ringIdx, bSeed, sideKey, roofStyle, lWingSign);
        }

        blockSeq++;
        const gapTiles = (avail - spanTiles >= 3 && (bSeed % 2 === 0)) ? 1 : 0;
        cur += spanTiles + gapTiles;
      }
    };

    // North side (2 rings of elongated 3-9 story blocks & L-wings across gx = -3..W+2, skipping continued roads)
    emitGroupedOuterBlocks(-3, W + 2, (gx) => roadColsN.has(gx), 0, 'north', false, -2.55, 11);
    emitGroupedOuterBlocks(-3, W + 2, (gx) => roadColsN.has(gx), 1, 'north', false, -7.65, 29);

    // Stage 2.1zh Node 2: Low 1-story Soviet outer rear structures along South edge (garages ГСК, low warehouses/depots,
    // utility substations — strictly <= 2.4m top world Y so zero southern player squads are ever occluded in Overview!).
    const emitOuterSouthLowBuilding = (bx, bz, kind, ringIdx, seedIdx) => {
      const dim = ringIdx === 0
        ? (0.47 + (seedIdx % 3) * 0.04) // 0.47..0.55
        : (0.42 + (seedIdx % 2) * 0.03); // 0.42..0.45
      const fogBlend = ringIdx === 0 ? 0.04 : 0.22;
      const basePal = outerPanelPalettes[(seedIdx + kind) % outerPanelPalettes.length];
      const wallCol = mixToFog(shadeCol(basePal, dim), fogBlend);
      const plinthCol = mixToFog(shadeCol(basePal, dim * 0.56), fogBlend);
      const trimCol = mixToFog(shadeCol(basePal, dim * 0.76), fogBlend);
      const roofCol = mixToFog([0.078, 0.084, 0.098], fogBlend);
      const gateCol = mixToFog([0.045, 0.052, 0.064], fogBlend * 0.6);
      const winVoid = mixToFog([0.018, 0.024, 0.034], fogBlend * 0.5);
      const baseY = -0.04;

      let w = 1.60;
      let d = 1.24;
      let wallH = 1.68;
      let maxTopY = 0;

      if (kind === 0) {
        // Paired 1-story Soviet brick/concrete garage cooperative bays (ГСК, maxTopY = 1.73m <= 2.40m)
        w = 1.60;
        d = 1.24;
        wallH = 1.68;
        solid.addBox(bx, baseY - 0.06, bz, w + 0.06, 0.22, d + 0.06, plinthCol, { spec: 0.15, heat: 0.03 });
        solid.addBox(bx, baseY + wallH * 0.5, bz, w, wallH, d, wallCol, { topCol: roofCol, spec: 0.16, heat: 0.04 });
        solid.addBox(bx, baseY + wallH + 0.045, bz - 0.02, w + 0.06, 0.09, d + 0.08, trimCol, { topCol: roofCol, spec: 0.16, heat: 0.03 });
        maxTopY = baseY + wallH + 0.09; // 1.73m
        const fz = bz - (d * 0.5 + 0.028);
        pushWallWinQuad(bx - 0.64, baseY + 0.04, fz, bx - 0.10, baseY + 1.32, fz, 0, 0, -1, gateCol, 0.28, 0.03);
        pushWallWinQuad(bx + 0.10, baseY + 0.04, fz, bx + 0.64, baseY + 1.32, fz, 0, 0, -1, gateCol, 0.28, 0.03);
      } else if (kind === 1) {
        // Low 1-story Soviet concrete/brick warehouse / depot shed (Склад/Хозблок, maxTopY = 2.24m <= 2.40m)
        w = 1.60;
        d = 1.34;
        wallH = 2.04;
        solid.addBox(bx, baseY - 0.06, bz, w + 0.06, 0.24, d + 0.06, plinthCol, { spec: 0.15, heat: 0.03 });
        solid.addBox(bx, baseY + wallH * 0.5, bz, w, wallH, d, wallCol, { topCol: roofCol, spec: 0.16, heat: 0.04 });
        solid.addBox(bx, baseY + wallH + 0.05, bz, w + 0.06, 0.10, d + 0.06, trimCol, { topCol: roofCol, spec: 0.16, heat: 0.03 });
        solid.addBox(bx + 0.26, baseY + wallH + 0.17, bz + 0.08, 0.36, 0.14, 0.32, trimCol, { topCol: roofCol, spec: 0.15, heat: 0.03 });
        maxTopY = baseY + wallH + 0.24; // 2.24m
        const fz = bz - (d * 0.5 + 0.028);
        const bzBack = bz + (d * 0.5 + 0.028);
        pushWallWinQuad(bx - 0.44, baseY + 0.04, fz, bx + 0.18, baseY + 1.44, fz, 0, 0, -1, gateCol, 0.26, 0.03);
        for (let wi = 0; wi < 3; wi++) {
          const wx0 = bx - 0.58 + wi * 0.44;
          pushWallWinQuad(wx0, baseY + 1.56, fz, wx0 + 0.28, baseY + 1.82, fz, 0, 0, -1, winVoid, 0.36, 0.04);
          pushWallWinQuad(wx0, baseY + 1.56, bzBack, wx0 + 0.28, baseY + 1.82, bzBack, 0, 0, 1, winVoid, 0.36, 0.04);
        }
      } else {
        // 1-story Soviet courtyard transformer substation / utility workshop (ТП, maxTopY = 1.94m <= 2.40m)
        w = 1.38;
        d = 1.16;
        wallH = 1.88;
        solid.addBox(bx, baseY - 0.06, bz, w + 0.06, 0.22, d + 0.06, plinthCol, { spec: 0.15, heat: 0.03 });
        solid.addBox(bx, baseY + wallH * 0.5, bz, w, wallH, d, wallCol, { topCol: roofCol, spec: 0.16, heat: 0.04 });
        solid.addBox(bx, baseY + wallH + 0.05, bz, w + 0.08, 0.10, d + 0.08, trimCol, { topCol: roofCol, spec: 0.16, heat: 0.03 });
        maxTopY = baseY + wallH + 0.10; // 1.94m
        const fz = bz - (d * 0.5 + 0.028);
        pushWallWinQuad(bx - 0.24, baseY + 0.04, fz, bx + 0.24, baseY + 1.42, fz, 0, 0, -1, gateCol, 0.28, 0.03);
        pushWallWinQuad(bx - 0.52, baseY + 1.18, fz, bx - 0.32, baseY + 1.56, fz, 0, 0, -1, winVoid, 0.12, 0.02);
        pushWallWinQuad(bx + 0.32, baseY + 1.18, fz, bx + 0.52, baseY + 1.56, fz, 0, 0, -1, winVoid, 0.12, 0.02);
      }

      outerTexturedBuildingsCount++;
      southOuterLowBuildingsCount++;
      outerBuildingsSides.south++;
      const maxDim = Math.max(w, d);
      if (maxDim > outerBuildingMaxWidthM) outerBuildingMaxWidthM = maxDim;
      if (maxTopY > southOuterMaxHeightM) southOuterMaxHeightM = maxTopY;
    };

    // South rear side: strictly 1-story low urban structures (garages, warehouses, utility sheds <= 2.24m <= 2.40m!)
    // along two service-lane rows behind the PO-2 south fence so 100% of southern player squads stay crystal-clear!
    for (let gx = -3; gx <= W + 2; gx++) {
      if (roadColsS.has(gx)) continue;
      const wx = (gx + 0.5) * S;
      const sSeed = ((gx + 19) * 13 + 9) >>> 0;
      if (sSeed % 5 !== 4) {
        const kind0 = (sSeed % 4 === 0) ? 1 : (sSeed % 4 === 3 ? 2 : 0);
        const zS0 = mapH + 3.45 + ((sSeed % 3) - 1) * 0.14;
        emitOuterSouthLowBuilding(wx, zS0, kind0, 0, sSeed + 13);
      }
      const sSeed2 = ((gx + 23) * 9 + 4) >>> 0;
      if (sSeed2 % 4 !== 3) {
        const kind1 = (sSeed2 % 3 === 0) ? 1 : (sSeed2 % 3 === 1 ? 0 : 2);
        const zS1 = mapH + 7.25 + ((sSeed2 % 3) - 1) * 0.18;
        emitOuterSouthLowBuilding(wx, zS1, kind1, 1, sSeed2 + 21);
      }
    }

    // West & East flanks: 2 rings each of elongated multi-entrance & L-shaped 3-9 story blocks strictly within gy = -1..H-1 (keeping z < mapH clear & south rear <= 2.4m untouched!)
    emitGroupedOuterBlocks(-1, H - 1, (gy) => roadRowsW.has(gy), 0, 'west', true, -2.55, 47);
    emitGroupedOuterBlocks(-1, H - 1, (gy) => roadRowsW.has(gy), 1, 'west', true, -7.65, 61);
    emitGroupedOuterBlocks(-1, H - 1, (gy) => roadRowsE.has(gy), 0, 'east', true, mapW + 2.55, 73);
    emitGroupedOuterBlocks(-1, H - 1, (gy) => roadRowsE.has(gy), 1, 'east', true, mapW + 7.65, 89);
    }

    // ── Optimized Physical PO-2 Concrete Plinth + Angled Steel Y-Posts + Barbed Wire / Егоза (~1800-2400 tris!) ──
    const preFenceVerts = (solid.data?.length || 0) / 11;
    const concreteCol = [0.165, 0.180, 0.198];
    const concreteTop = [0.195, 0.212, 0.232];
    const postCol = [0.135, 0.160, 0.188];
    const wireColA = [0.39, 0.46, 0.52]; // #647684 muted cold steel
    const wireColB = [0.48, 0.55, 0.61]; // #7A8D9C cold steel highlight
    const fOff = 0.14;
    const plinthH = 0.94;
    const postH = 1.62;

    const emitFenceEdgeRun = (countTiles, fixedCoord, isHoriz, outSign, isGateFn) => {
      let runStart = -1;
      const flushSpan = (sIdx, eIdx) => {
        if (sIdx < 0 || eIdx <= sIdx) return;
        const c0 = sIdx * S;
        const c1 = eIdx * S;
        const mid = (c0 + c1) * 0.5;
        const spanLen = c1 - c0;
        const cx = isHoriz ? mid : fixedCoord;
        const cz = isHoriz ? fixedCoord : mid;
        // Merged continuous PO-2 concrete plinth (with concreteTop coping) + 2 taut cold-steel barbed-wire strands + post-to-post Егоза coils
        solid.addBox(cx, plinthH * 0.5, cz, isHoriz ? spanLen : 0.15, plinthH, isHoriz ? 0.15 : spanLen, concreteCol, { topCol: concreteTop, spec: 0.14 });
        const wireShift = outSign * 0.06;
        for (let si = 0; si < 2; si++) {
          const wy = 1.16 + si * 0.42;
          const wOff = wireShift * (si * 0.65);
          const wCol = si === 1 ? wireColB : wireColA;
          solid.addBox(
            isHoriz ? cx : cx + wOff,
            wy,
            isHoriz ? cz + wOff : cz,
            isHoriz ? spanLen : 0.030,
            0.028,
            isHoriz ? 0.030 : spanLen,
            wCol,
            { spec: 0.36, heat: 0.03 }
          );
        }
        // Low-poly diamond-tilted concertina (Егоза) coils spanning cleanly between 2-tile steel Y-posts (~2100 total fence tris!)
        const spanTiles = eIdx - sIdx;
        const coilCount = Math.max(1, Math.ceil(spanTiles * 0.5));
        const coilStep = spanLen / coilCount;
        const coilLen = Math.min(1.74, coilStep * 0.86);
        for (let ci = 0; ci < coilCount; ci++) {
          const mc = c0 + (ci + 0.5) * coilStep;
          if (isHoriz) {
            solid.addBox(mc, 1.38, cz + wireShift * 0.45, coilLen, 0.21, 0.21, (ci & 1) === 0 ? wireColB : wireColA, { rotX: 0.785, spec: 0.38 });
          } else {
            solid.addBox(cx + wireShift * 0.45, 1.38, mc, 0.21, 0.21, coilLen, (ci & 1) === 0 ? wireColB : wireColA, { rotZ: 0.785, spec: 0.38 });
          }
        }
      };

      for (let ti = 0; ti < countTiles; ti++) {
        if (isGateFn(ti)) {
          flushSpan(runStart, ti);
          runStart = -1;
          const g0 = ti * S;
          const g1 = (ti + 1) * S;
          if (isHoriz) {
            solid.addBox(g0 + 0.32, 0.28, fixedCoord, 0.56, 0.56, 0.30, concreteCol, { topCol: concreteTop, spec: 0.14 });
            solid.addBox(g1 - 0.32, 0.28, fixedCoord, 0.56, 0.56, 0.30, concreteCol, { topCol: concreteTop, spec: 0.14 });
          } else {
            solid.addBox(fixedCoord, 0.28, g0 + 0.32, 0.30, 0.56, 0.56, concreteCol, { topCol: concreteTop, spec: 0.14 });
            solid.addBox(fixedCoord, 0.28, g1 - 0.32, 0.30, 0.56, 0.56, concreteCol, { topCol: concreteTop, spec: 0.14 });
          }
        } else if (runStart < 0) {
          runStart = ti;
        }
      }
      flushSpan(runStart, countTiles);
    };

    const emitSteelYPost = (px, pz, isHoriz, outSign, isCorner) => {
      const pw = isCorner ? 0.15 : 0.10;
      solid.addBox(px, postH * 0.5, pz, pw, postH, pw, postCol, { spec: 0.28 });
      // Angled top Y-arm bracket supporting barbed wire
      const armShift = outSign * 0.08;
      if (isHoriz) {
        solid.addBox(px, postH + 0.10, pz + armShift, 0.08, 0.28, 0.08, postCol, { rotX: outSign * 0.52, spec: 0.28 });
      } else {
        solid.addBox(px + armShift, postH + 0.10, pz, 0.08, 0.28, 0.08, postCol, { rotZ: -outSign * 0.52, spec: 0.28 });
      }
    };

    // Stage 2.61 (?v=261a): Detect Southern Avenue northern row boundary (`aveTopGy`) so West/East N-S fences
    // NEVER turn 90-deg across the open roadway & sidewalks of Southern Avenue!
    let aveTopGy = H;
    for (let gy = H - 1; gy >= Math.max(2, H - 6); gy--) {
      let bCnt = 0;
      for (let gx = 0; gx < W; gx++) {
        if (isType(gx, gy, ['building', 'urban_block'])) bCnt++;
      }
      if (bCnt <= 1) aveTopGy = gy;
      else break;
    }

    emitFenceEdgeRun(W, -fOff, true, -1, (gx) => roadColsN.has(gx));
    emitFenceEdgeRun(W, mapH + fOff, true, 1, (gx) => roadColsS.has(gx));
    if (aveTopGy > 0) {
      emitFenceEdgeRun(aveTopGy, -fOff, false, -1, (gy) => roadRowsW.has(gy));
      emitFenceEdgeRun(aveTopGy, mapW + fOff, false, 1, (gy) => roadRowsE.has(gy));
    }

    for (let gx = 0; gx <= W; gx += 2) {
      const isCorner = gx === 0 || gx === W;
      emitSteelYPost(gx * S, -fOff, true, -1, isCorner);
      emitSteelYPost(gx * S, mapH + fOff, true, 1, isCorner);
    }
    for (let gy = 2; gy <= Math.min(H - 1, aveTopGy); gy += 2) {
      emitSteelYPost(-fOff, gy * S, false, -1, false);
      emitSteelYPost(mapW + fOff, gy * S, false, 1, false);
    }
    perimeterFenceTriangles = Math.round((((solid.data?.length || 0) / 11) - preFenceVerts) / 3);

    // Keep restrained neutral cold-steel ground contour (#5A7382) flush outside the concrete plinth (open on Southern Avenue ends!)
    const aveTopWz = aveTopGy * S;
    const lineCol = [0.155, 0.195, 0.222];
    const brkCol = [0.215, 0.270, 0.308];
    const py = 0.045;
    const lw = 0.09;
    const off = 0.08;
    addUpwardQuad([-off, py, -off], [mapW + off, py, -off], [mapW + off, py, -off + lw], [-off, py, -off + lw], lineCol, 0.08, 0.04);
    addUpwardQuad([-off, py, mapH + off - lw], [mapW + off, py, mapH + off - lw], [mapW + off, py, mapH + off], [-off, py, mapH + off], lineCol, 0.08, 0.04);
    if (aveTopWz > 0.5) {
      addUpwardQuad([-off, py, -off], [-off + lw, py, -off], [-off + lw, py, aveTopWz], [-off, py, aveTopWz], lineCol, 0.08, 0.04);
      addUpwardQuad([mapW + off - lw, py, -off], [mapW + off, py, -off], [mapW + off, py, aveTopWz], [mapW + off - lw, py, aveTopWz], lineCol, 0.08, 0.04);
    }
    // Top-left & top-right corner brackets only (bottom avenue flanks stay open!)
    const bl = 1.9;
    const bwT = 0.15;
    const pyB = 0.052;
    const corners = [
      [-off, -off, 1, 1],
      [mapW + off, -off, -1, 1]
    ];
    for (let ci = 0; ci < corners.length; ci++) {
      const [cx, cz, sx, sz] = corners[ci];
      const hx0 = Math.min(cx, cx + sx * bl), hx1 = Math.max(cx, cx + sx * bl);
      const hz0 = Math.min(cz, cz + sz * bwT), hz1 = Math.max(cz, cz + sz * bwT);
      addUpwardQuad([hx0, pyB, hz0], [hx1, pyB, hz0], [hx1, pyB, hz1], [hx0, pyB, hz1], brkCol, 0.10, 0.05);
      const vx0 = Math.min(cx, cx + sx * bwT), vx1 = Math.max(cx, cx + sx * bwT);
      const vz0 = Math.min(cz, cz + sz * bl), vz1 = Math.max(cz, cz + sz * bl);
      addUpwardQuad([vx0, pyB, vz0], [vx1, pyB, vz0], [vx1, pyB, vz1], [vx0, pyB, vz1], brkCol, 0.10, 0.05);
    }
    // Micro-tick marks every 2 tiles along N/S and upper W/E perimeter
    const tickLen = 0.36;
    const tickW = 0.06;
    for (let tx = 2; tx < W; tx += 2) {
      const wxT = tx * S;
      addUpwardQuad([wxT - tickW * 0.5, pyB, -off - tickLen], [wxT + tickW * 0.5, pyB, -off - tickLen], [wxT + tickW * 0.5, pyB, -off], [wxT - tickW * 0.5, pyB, -off], brkCol, 0.08, 0.04);
      addUpwardQuad([wxT - tickW * 0.5, pyB, mapH + off], [wxT + tickW * 0.5, pyB, mapH + off], [wxT + tickW * 0.5, pyB, mapH + off + tickLen], [wxT - tickW * 0.5, pyB, mapH + off + tickLen], brkCol, 0.08, 0.04);
    }
    for (let tz = 2; tz < Math.min(H, aveTopGy); tz += 2) {
      const wzT = tz * S;
      addUpwardQuad([-off - tickLen, pyB, wzT - tickW * 0.5], [-off, pyB, wzT - tickW * 0.5], [-off, pyB, wzT + tickW * 0.5], [-off - tickLen, pyB, wzT + tickW * 0.5], brkCol, 0.08, 0.04);
      addUpwardQuad([mapW + off, pyB, wzT - tickW * 0.5], [mapW + off + tickLen, pyB, wzT - tickW * 0.5], [mapW + off + tickLen, pyB, wzT + tickW * 0.5], [mapW + off, pyB, wzT + tickW * 0.5], brkCol, 0.08, 0.04);
    }
  } else if (isUrbanHorizon) {
    const wallSilA = [0.135, 0.150, 0.174];
    const wallSilB = [0.155, 0.168, 0.190];
    const bermSil = [0.145, 0.158, 0.176];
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
        const along = -6.0 + frac * (spanLen + 12.0) + (horizonRng() - 0.5) * 1.6;
        const depthOut = isSouth
          ? (11.5 + (i % 3) * 2.4 + horizonRng() * 1.8)
          : (8.4 + (i % 3) * 3.1 + horizonRng() * 2.2);
        const bw = 3.2 + horizonRng() * 2.8;
        const bd = 2.6 + horizonRng() * 2.0;
        const bh = isSouth
          ? (1.9 + (i % 3) * 0.65 + horizonRng() * 0.65)
          : (3.4 + (i % 4) * 1.45 + horizonRng() * 1.6);
        const bx = isHoriz ? along : fixedCoord + dirOut * depthOut;
        const bz = isHoriz ? fixedCoord + dirOut * depthOut : along;
        const col = (i % 2 === 0) ? wallSilA : wallSilB;
        solid.addBox(bx, baseSilY + bh * 0.5, bz, isHoriz ? bw : bd, bh, isHoriz ? bd : bw, col, { spec: 0.07, heat: 0.05 });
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
  const roofUtilities = skipLegacyUrbanGroundEmit && W === 18 && H === 14;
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
  // Use the same four-neighbour footprint for mesh stitching and all cutaway passes.
  const components = collectBuildingComponents(state);
  const componentIds = new Int32Array(W * H);
  for (const cells of components) {
    for (const cell of cells) componentIds[cell.gy * W + cell.gx] = cell.compId;
  }
  const bakhmutUrbanPlan = (!isOpenSector && (isBakhmutMain || state.scenarioId === 'bakhmut_polygon'))
    ? buildBakhmutStitchedClusterMap(state, components, rngBase)
    : null;
  const rubbleBatcher = createInstancedRubbleBatcher3D(0.435);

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
        const shoulderCol = isBakhmutMain
          ? [0.106, 0.112, 0.122]
          : (weather === 'winter_frost' ? [0.34, 0.35, 0.36] : [0.21, 0.20, 0.17]);
        const shoulderSpec = isBakhmutMain ? 0.33 : 0.08;
        if (!skipLegacyUrbanGroundEmit) {
        // Stage 3 + Stage 2.1e: Darkened wet graphite asphalt & weathered road markings on bakhmut (~30-35% darker)
        // so green movement cells & dark soldier silhouettes read cleanly and scorches at yOffset <= 0.048m never float!
        const calmAsphaltCol = isBakhmutMain
          ? [0.076, 0.082, 0.094]
          : [pal.road[0] * 0.90, pal.road[1] * 0.92, pal.road[2] * 0.94];
        const calmAsphaltSpec = isBakhmutMain ? 0.36 : 0.22;
        const edgeMarkCol = isBakhmutMain ? [0.175, 0.185, 0.196] : [0.31, 0.33, 0.34];
        const edgeMarkSpec = isBakhmutMain ? 0.33 : 0.14;
        const rutDarkCol = isBakhmutMain ? [0.054, 0.058, 0.066] : [0.13, 0.13, 0.14];
        const rutDarkSpec = isBakhmutMain ? 0.38 : 0.24;
        const rutWetCol = isBakhmutMain ? [0.060, 0.074, 0.090] : [0.12, 0.15, 0.18];
        const centerLineCol = isBakhmutMain ? [0.205, 0.195, 0.140] : [0.34, 0.32, 0.22];
        const centerLineSpec = isBakhmutMain ? 0.33 : 0.15;
        const zebraStripeCol = isBakhmutMain ? [0.175, 0.182, 0.192] : [0.30, 0.31, 0.32];
        const frostRimCol = [0.51, 0.55, 0.60];
        const frostJitter = (((gx * 19 + gy * 31) % 5) - 2) * 0.012;
        const frostHalfW = 0.072 + ((gx * 7 + gy * 13) % 3) * 0.012;

        if (horiz || !vert) {
          addConformingRoadQuad(solid, cx - hs, cz, cx + hs, cz, 0.94, sampleGroundY, 0.008, shoulderCol, shoulderSpec);
          addConformingRoadQuad(solid, cx - hs, cz, cx, cz, 0.68, sampleGroundY, 0.018, calmAsphaltCol, calmAsphaltSpec);
          addConformingRoadQuad(solid, cx, cz, cx + hs, cz, 0.68, sampleGroundY, 0.018, calmAsphaltCol, calmAsphaltSpec);
          addConformingRoadQuad(solid, cx - hs * 0.96, cz - 0.56, cx + hs * 0.96, cz - 0.56, 0.024, sampleGroundY, 0.033, edgeMarkCol, edgeMarkSpec);
          addConformingRoadQuad(solid, cx - hs * 0.96, cz + 0.56, cx + hs * 0.96, cz + 0.56, 0.024, sampleGroundY, 0.033, edgeMarkCol, edgeMarkSpec);
          addConformingRoadQuad(solid, cx - hs * 0.94, cz - 0.30, cx + hs * 0.94, cz - 0.30, 0.098, sampleGroundY, 0.034, rutDarkCol, rutDarkSpec);
          addConformingRoadQuad(solid, cx - hs * 0.94, cz + 0.30, cx + hs * 0.94, cz + 0.30, 0.098, sampleGroundY, 0.034, rutDarkCol, rutDarkSpec);
          addConformingRoadQuad(solid, cx - hs * 0.88, cz - 0.30, cx + hs * 0.88, cz - 0.30, 0.038, sampleGroundY, 0.036, rutWetCol, 0.36);
          addConformingRoadQuad(solid, cx - hs * 0.88, cz + 0.30, cx + hs * 0.88, cz + 0.30, 0.038, sampleGroundY, 0.036, rutWetCol, 0.36);
          if (!isIntersection) {
            addConformingRoadQuad(solid, cx - 0.36, cz, cx + 0.36, cz, 0.032, sampleGroundY, 0.035, centerLineCol, centerLineSpec);
            // Matte snow/frost rim along outer sidewalks/curbs ONLY (omitted on dark damp Bakhmut!)
            if (!isBakhmutMain && !isType(gx, gy - 1, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx - hs * 0.95, cz - (0.91 + frostJitter), cx + hs * 0.95, cz - (0.91 - frostJitter), frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.06);
            }
            if (!isBakhmutMain && !isType(gx, gy + 1, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx - hs * 0.95, cz + (0.91 - frostJitter), cx + hs * 0.95, cz + (0.91 + frostJitter), frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.06);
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
          addConformingRoadQuad(solid, cx, cz - hs, cx, cz + hs, 0.94, sampleGroundY, 0.010, shoulderCol, shoulderSpec);
          addConformingRoadQuad(solid, cx, cz - hs, cx, cz, 0.68, sampleGroundY, vertAsphY, calmAsphaltCol, calmAsphaltSpec);
          addConformingRoadQuad(solid, cx, cz, cx, cz + hs, 0.68, sampleGroundY, vertAsphY, calmAsphaltCol, calmAsphaltSpec);
          addConformingRoadQuad(solid, cx - 0.56, cz - hs * 0.96, cx - 0.56, cz + hs * 0.96, 0.024, sampleGroundY, vertAsphY + 0.015, edgeMarkCol, edgeMarkSpec);
          addConformingRoadQuad(solid, cx + 0.56, cz - hs * 0.96, cx + 0.56, cz + hs * 0.96, 0.024, sampleGroundY, vertAsphY + 0.015, edgeMarkCol, edgeMarkSpec);
          addConformingRoadQuad(solid, cx - 0.30, cz - hs * 0.94, cx - 0.30, cz + hs * 0.94, 0.098, sampleGroundY, vertAsphY + 0.016, rutDarkCol, rutDarkSpec);
          addConformingRoadQuad(solid, cx + 0.30, cz - hs * 0.94, cx + 0.30, cz + hs * 0.94, 0.098, sampleGroundY, vertAsphY + 0.016, rutDarkCol, rutDarkSpec);
          addConformingRoadQuad(solid, cx - 0.30, cz - hs * 0.88, cx - 0.30, cz + hs * 0.88, 0.038, sampleGroundY, vertAsphY + 0.018, rutWetCol, 0.36);
          addConformingRoadQuad(solid, cx + 0.30, cz - hs * 0.88, cx + 0.30, cz + hs * 0.88, 0.038, sampleGroundY, vertAsphY + 0.018, rutWetCol, 0.36);
          if (!isIntersection) {
            addConformingRoadQuad(solid, cx, cz - 0.36, cx, cz + 0.36, 0.032, sampleGroundY, vertAsphY + 0.017, centerLineCol, centerLineSpec);
            if (!isBakhmutMain && !isType(gx - 1, gy, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx - (0.91 + frostJitter), cz - hs * 0.95, cx - (0.91 - frostJitter), cz + hs * 0.95, frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.06);
            }
            if (!isBakhmutMain && !isType(gx + 1, gy, ['road', 'bridge'])) {
              addConformingRoadQuad(snowRim, cx + (0.91 - frostJitter), cz - hs * 0.95, cx + (0.91 + frostJitter), cz + hs * 0.95, frostHalfW, sampleGroundY, 0.025, frostRimCol, 0.06);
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
              addConformingRoadQuad(solid, cx + s, cz - 0.84, cx + s, cz - 0.58, 0.042, sampleGroundY, 0.037, zebraStripeCol, edgeMarkSpec);
            } else {
              addConformingRoadQuad(solid, cx - 0.84, cz + s, cx - 0.58, cz + s, 0.042, sampleGroundY, 0.037, zebraStripeCol, edgeMarkSpec);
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

        if (!isOpenSector && !skipLegacyUrbanGroundEmit && !nearBridge && !occupiedSpawnKeys.has(`${gx},${gy}`)) {
          stage3RoadCandidates.push({
            gx, gy, cx, cz, horiz: Boolean(horiz && !vert), vert: Boolean(vert && !horiz), isIntersection, nearUrban
          });
        }

        // Unique Frontline Checkpoints & Quarter Landmarks at intersections, bridgeheads & urban street entrances
        if (!skipLegacyUrbanGroundEmit && (nearBridge || isIntersection || (nearUrban && !isTramVert && !isTramHoriz && ((gx * 5 + gy * 3) % 7 === 0)))) {
          const cpStyle = nearBridge ? 0 : (((gx * 13 + gy * 17 + rngBase) >>> 0) % 4);
          addCheckpointLandmark3D(solid, cx, cz, horiz && !vert, cpStyle, sampleGroundY, rng, vehicleObstacles, gx, gy);
          checkpointLandmarks++;
        }
        }

        // Continuous Concrete Utility Powerline Poles & 3-Segment Sagging Catenary Wires
        // Keep poles off the west wing, the courtyard lane and the eastern passage.
        const bakhmutHorizPole = isBakhmutMain && ((gy === 10 && gx % 3 === 0 && gx !== 15) || (gy === 4 && gx >= 2 && gx % 3 === 1));
        const bakhmutVertPole  = isBakhmutMain && ((gx === 6 || gx === 10 || gx === 14) && (gy === 6 || gy === 8));
        const wantRoadPole = isBakhmutMain
          ? (bakhmutHorizPole || bakhmutVertPole)
          : ((horiz && !vert && gx % 2 === 0) || (vert && gy % 2 === 0));
        if (!roofUtilities && wantRoadPole) {
          const poleHoriz = isBakhmutMain ? bakhmutHorizPole : (horiz && !vert);
          const px = poleHoriz ? cx : cx - 0.86;
          const pz = poleHoriz ? cz - 0.86 : cz;
          const isFallenUrban = !isBakhmutMain && nearUrban && ((gx * 5 + gy * 7 + rngBase) % 5 === 0);
          if (isFallenUrban) {
            const fallYaw = (poleHoriz ? -0.45 : 1.15) + (rng() - 0.5) * 0.35;
            const pyFall = sampleGroundY(px, pz);
            addFallenPowerPole3D(solid, px, pyFall, pz, fallYaw, rng);
            streetPoles.push({ gx, gy, px, pz, py: pyFall, radius: 0.056, kind: 'fallen_stump' });
          } else {
            const hasPrev = poleHoriz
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
            addPowerlinePole3D(solid, px, pyPole, pz, poleHoriz, hasPrev, sampleGroundY, urbanLamp);
            streetPoles.push({ gx, gy, px, pz, py: pyPole, radius: 0.056, kind: 'standing_pole' });
            standingPoles.push({
              gx,
              gy,
              px,
              py: pyPole,
              pz,
              alongX: Boolean(poleHoriz),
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
        if (!skipLegacyUrbanGroundEmit && !nearBridge && !isIntersection) {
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
        // Step 1.1 (feat/v1.2-panel-city): On flat urban Bakhmut streets (`Y_STREET_FLAT = 0.076m`), ground all playable buildings
        // flush to street grade `bldgBaseY = 0.0m` so stitched blocks have 100% level roofs/seams and `СРЕЗ` cuts EVERY cell
        // (5F blocks, 2–3F 1x1 sections, and the left 1x1 ТП) synchronously to ~0.45m from street grade without 1.00m podium cubes!
        const isFlatUrbanStreetPlane = Boolean(!isOpenSector && (isBakhmutMain || state.scenarioId === 'bakhmut_polygon'));
        const bldgBaseY = isFlatUrbanStreetPlane ? 0.0 : topY;
        const variant = (gx * 7 + gy * 13 + (tile.variant || 0)) % 4;
        const isDamaged = Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
        // One row mesh per original anchor. The four sealed cells share the
        // full and cut buffers of x=17, including their stencil floor plans.
        if (tile.sealedRubble) continue;
        const isEnterable = tType === 'building';
        const bMb = new MeshBuilder3D();
        const winGlowMb = isEnterable ? new MeshBuilder3D() : null;
        const bFires = [];
        let blockFullH = 2.95;
        const rubbleStart = rubbleBatcher.highVertCount;
        const bakhmutCellInfo = bakhmutUrbanPlan ? (bakhmutUrbanPlan.cellMap.get(`${gx},${gy}`) || null) : null;
        let stitchedBuilt = null;
        if (bakhmutCellInfo) {
          const warmWindowCtx = isEnterable
            ? {
                list: warmUpperWindows,
                max: 3,
                gx,
                gy,
                worldCx: cx,
                worldBaseY: bldgBaseY,
                worldCz: cz,
                usedOnThisBldg: false
              }
            : null;
          stitchedBuilt = addBakhmutStitchedBuildingCell(
            bMb,
            bakhmutCellInfo,
            isEnterable,
            isDamaged,
            rng,
            bFires,
            winGlowMb,
            warmWindowCtx
          );
          if (bakhmutCellInfo.cluster.mainBarRect) {
            const info = bakhmutCellInfo;
            const bLoc = getBakhmutCellLocalBounds(info);
            const fs = stitchedBuilt.facadeSpec;
            fs.mainBarRect = info.cluster.mainBarRect;
            fs.isSpur = info.isSpur;
            fs.graffitiRole = info.graffitiRole;
            fs.seamEastToOutskirts = Boolean(info.seamEastToOutskirts);
            fs.multiCellRuinAnchor = Boolean(info.multiCellRuinAnchor);
            if (info.smokeSource) fs.smokeSource = info.smokeSource;
            fs.plinthBounds = {
              xMin: bLoc.xMin, xMax: bLoc.xMax,
              zMin: bLoc.zMin, zMax: bLoc.zMax,
              extW: !bLoc.joinW, extE: !bLoc.joinE, extN: !bLoc.joinN, extS: !bLoc.joinS
            };
            // Short broken returns & 1F spur abutment collars join spur seamlessly against the closed 5F mainBarRect wall.
            for (const [side, dx, dz] of [['W', -1, 0], ['E', 1, 0], ['N', 0, -1], ['S', 0, 1]]) {
              if (!info['conn' + side] || info.shell?.['conn' + side]) continue;
              const seam = 0.5 * (1 + fs.hs);
              const width = 1 - fs.hs;
              const collarH = info.isSpur ? Math.min(1.06, Math.max(0.74, (info.cellWallH || 1.15) * 0.78)) : 0.24;
              bMb.addBox(dx * seam, collarH * 0.5, dz * seam, dx ? width + 0.02 : 1.48, collarH, dz ? width + 0.02 : 1.48,
                info.isSpur ? [0.278, 0.283, 0.290] : [0.206, 0.210, 0.216],
                { topCol: [0.346, 0.352, 0.360], noBottom: true, spec: 0.12 });
            }
          }
          if ((stitchedBuilt.floors || 1) > maxBuildingFloorsObserved) {
            maxBuildingFloorsObserved = stitchedBuilt.floors || 1;
          }
          blockFullH = stitchedBuilt.fullHeight;

          const clB = bakhmutCellInfo.cluster;
          const bLocR = getBakhmutCellLocalBounds(bakhmutCellInfo);
          const rubOuter = 0.985;
          const extWB = !bLocR.joinW;
          const extEB = !bLocR.joinE && !bakhmutCellInfo.seamEastToOutskirts;
          const extNB = !bLocR.joinN;
          const extSB = !bLocR.joinS;
          const cellClampBox = {
            minX: Math.max(cx - rubOuter, cx + (extWB ? Math.min(bLocR.edgeW - 0.12, -rubOuter) : -0.998)),
            maxX: Math.min(cx + rubOuter, cx + (extEB ? Math.max(bLocR.edgeE + 0.12,  rubOuter) :  0.998)),
            minZ: cz + (extNB ? -rubOuter : -0.998),
            maxZ: cz + (extSB ?  rubOuter :  0.998),
            minY: bldgBaseY + 0.014
          };
          const makeSideBandClamp = (sideKey) => {
            if (sideKey === 'S') {
              return { minX: cx + bLocR.xMin, maxX: cx + bLocR.xMax, minZ: cz + bLocR.edgeS + 0.004, maxZ: cz + rubOuter, minY: cellClampBox.minY };
            }
            if (sideKey === 'N') {
              return { minX: cx + bLocR.xMin, maxX: cx + bLocR.xMax, minZ: cz - rubOuter, maxZ: cz + bLocR.edgeN - 0.004, minY: cellClampBox.minY };
            }
            if (sideKey === 'E') {
              return { minX: cx + bLocR.edgeE + 0.004, maxX: cx + Math.min(rubOuter, bLocR.edgeE + 0.16), minZ: cz + bLocR.zMin, maxZ: cz + bLocR.zMax, minY: cellClampBox.minY };
            }
            return { minX: cx + Math.max(-rubOuter, bLocR.edgeW - 0.16), maxX: cx + bLocR.edgeW - 0.004, minZ: cz + bLocR.zMin, maxZ: cz + bLocR.zMax, minY: cellClampBox.minY };
          };
          const rBaseY = bldgBaseY + 0.020;
          const rbSeed = hashBldg255(gx * 41 + 11, gy * 59 + 17, 9203);

          const plinthInS = Math.max(0.52, bLocR.edgeS - 0.010);
          const plinthInN = Math.max(0.74, -bLocR.edgeN - 0.010);
          const plinthOut = clB?.isGraffitiUpperBlind ? 0.954 : 0.985;
          const plinthPadY = 0.032;
          const doorSidePl = stitchedBuilt?.damage255?.doorSide || null;
          if (extSB && !bakhmutCellInfo.hasSandbagTarpPost && !bakhmutCellInfo.hasSouthDumpster) {
            if (doorSidePl === 'S') {
              emitOchrePlinthWeathering3D(bMb, bLocR.xMin + 0.02, -0.38, plinthInS, plinthOut, plinthPadY, rbSeed + 13, true);
              emitOchrePlinthWeathering3D(bMb, 0.38, bLocR.xMax - 0.02, plinthInS, plinthOut, plinthPadY, rbSeed + 29, true);
            } else {
              emitOchrePlinthWeathering3D(bMb, bLocR.xMin + 0.02, bLocR.xMax - 0.02, plinthInS, plinthOut, plinthPadY, rbSeed + 17, true);
            }
          }
          if (extNB && doorSidePl !== 'N') {
            emitOchrePlinthWeathering3D(bMb, bLocR.xMin + 0.03, bLocR.xMax - 0.03, -plinthOut, -plinthInN, plinthPadY, rbSeed + 43, true);
          }
          if (extEB && doorSidePl !== 'E' && !bakhmutCellInfo.abutSetbackE) {
            emitOchrePlinthWeathering3D(bMb, bLocR.edgeE - 0.01, plinthOut, bLocR.zMin + 0.03, bLocR.zMax - 0.03, plinthPadY, rbSeed + 61, true);
          }
          if (extWB && doorSidePl !== 'W' && !bakhmutCellInfo.abutSetbackW) {
            emitOchrePlinthWeathering3D(bMb, -plinthOut, bLocR.edgeW + 0.01, bLocR.zMin + 0.03, bLocR.zMax - 0.03, plinthPadY, rbSeed + 79, true);
          }

          const stampPlinthBandRubble = (sideKey, uStart, uEnd, countPieces, saltOff) => {
            if (sideKey === 'S' && (bakhmutCellInfo.hasSandbagTarpPost || bakhmutCellInfo.hasSouthDumpster)) return;
            const isZ = sideKey === 'S' || sideKey === 'N';
            const sgn = (sideKey === 'S' || sideKey === 'E') ? 1 : -1;
            const skipDoor = stitchedBuilt?.damage255?.doorSide === sideKey;
            const bandClamp = makeSideBandClamp(sideKey);
            const innerEdge = sideKey === 'S' ? bLocR.edgeS : sideKey === 'N' ? -bLocR.edgeN : sideKey === 'E' ? bLocR.edgeE : -bLocR.edgeW;
            const outerLim = (sideKey === 'E' && bakhmutCellInfo.abutSetbackE) || (sideKey === 'W' && bakhmutCellInfo.abutSetbackW)
              ? Math.min(rubOuter, innerEdge + 0.14)
              : rubOuter;
            const bandWidth = Math.max(0.04, outerLim - (innerEdge + 0.004));
            for (let ri = 0; ri < countPieces; ri++) {
              const rh = hashBldg255(rbSeed, ri * 23 + saltOff, 9221);
              const t = (ri + 0.25 + ((rh & 31) / 64)) / Math.max(1, countPieces);
              const uOff = uStart + (uEnd - uStart) * t;
              if (skipDoor && Math.abs(uOff) < 0.36) continue;
              const outDist = innerEdge + 0.004 + bandWidth * (0.28 + (((rh >>> 5) & 15) / 15) * 0.44);
              const proto = ri % 4;
              const sx = 0.12 + (((rh >>> 9) & 7) / 7) * 0.09;
              const sy = 0.07 + (((rh >>> 12) & 7) / 7) * 0.08;
              const sz = 0.07 + (((rh >>> 15) & 7) / 7) * 0.04;
              const yaw = (isZ ? 0.0 : Math.PI * 0.5) + ((((rh >>> 18) & 31) / 31) - 0.5) * 0.48;
              const tiltX = ((((rh >>> 23) & 7) / 7) - 0.5) * 0.24;
              const tiltZ = ((((rh >>> 26) & 7) / 7) - 0.5) * 0.24;
              const shade = 0.80 + ((rh & 7) / 7) * 0.14;
              const px = cx + (isZ ? uOff : sgn * outDist);
              const pz = cz + (isZ ? sgn * outDist : uOff);
              rubbleBatcher.addInstance(proto, px, rBaseY + sy * 0.28, pz, tiltX, yaw, tiltZ, sx, sy, sz, shade, bandClamp);
            }
          };

          if (clB?.isCollapsed1x1Shell || bakhmutCellInfo.isSpur) {
            const innerRuinClamp = {
              minX: cx - 0.94, maxX: cx + 0.94, minZ: cz - 0.94, maxZ: cz + 0.94, minY: bldgBaseY + 0.016
            };
            for (let ri = 0; ri < 9; ri++) {
              const rh = hashBldg255(rbSeed, ri * 31 + 7, 9239);
              const ox = ((((rh & 63) / 63) - 0.5) * 1.24);
              const oz = (((((rh >>> 6) & 63) / 63) - 0.5) * 1.24);
              const sx = 0.16 + (((rh >>> 12) & 7) / 7) * 0.12;
              const sy = 0.07 + (((rh >>> 15) & 7) / 7) * 0.07;
              const sz = 0.14 + (((rh >>> 18) & 7) / 7) * 0.10;
              rubbleBatcher.addInstance(ri % 4, cx + ox, bldgBaseY + 0.04 + sy * 0.25, cz + oz, 0.16, (rh & 31) * 0.2, -0.14, sx, sy, sz, 0.82, innerRuinClamp);
            }
            if (extSB) stampPlinthBandRubble('S', -0.72, 0.72, 4, 11);
            if (extEB) stampPlinthBandRubble('E', -0.70, 0.70, 4, 29);
            if (extWB) stampPlinthBandRubble('W', -0.70, 0.70, 4, 47);
          } else if (bakhmutCellInfo.breachCorner === 'SE') {
            if (extSB) stampPlinthBandRubble('S', -0.10, bLocR.xMax - 0.04, 6, 61);
            if (extEB) stampPlinthBandRubble('E', -0.10, bLocR.zMax - 0.04, 6, 83);
          } else if (bakhmutCellInfo.breachCorner === 'SW') {
            if (extSB) stampPlinthBandRubble('S', bLocR.xMin + 0.04, 0.10, 6, 101);
            if (extWB) stampPlinthBandRubble('W', -0.10, bLocR.zMax - 0.04, 6, 127);
          } else if (clB?.isLowRuinShell || bakhmutCellInfo.collapseMode === 'diag_1f') {
            const isDiagCone = bakhmutCellInfo.collapseMode === 'diag_1f';
            const innerShellClamp = {
              minX: cx + bLocR.xMin + 0.06,
              maxX: cx + bLocR.xMax - 0.06,
              minZ: cz + bLocR.zMin + 0.06,
              maxZ: cz + bLocR.zMax - 0.06,
              minY: bldgBaseY + 0.016
            };
            const chunkCount = isDiagCone ? 10 : 6;
            for (let ri = 0; ri < chunkCount; ri++) {
              const rh = hashBldg255(rbSeed, ri * 29 + 11, 9311);
              const ox = ((((rh & 63) / 63) - 0.5) * 1.12);
              const oz = (((((rh >>> 6) & 63) / 63) - 0.5) * 0.96);
              const sx = 0.15 + (((rh >>> 12) & 7) / 7) * 0.11;
              const sy = 0.06 + (((rh >>> 15) & 7) / 7) * 0.06;
              const sz = 0.13 + (((rh >>> 18) & 7) / 7) * 0.09;
              rubbleBatcher.addInstance(2, cx + ox, bldgBaseY + 0.04 + sy * 0.25, cz + oz, 0.14, (rh & 31) * 0.2, -0.12, sx, sy, sz, 0.80, innerShellClamp);
            }
            if (extSB) stampPlinthBandRubble('S', bLocR.xMin + 0.06, bLocR.xMax - 0.06, isDiagCone ? 6 : 4, 37);
            if (extEB) stampPlinthBandRubble('E', bLocR.zMin + 0.06, bLocR.zMax - 0.06, isDiagCone ? 6 : 4, 53);
            if (extWB) stampPlinthBandRubble('W', bLocR.zMin + 0.06, bLocR.zMax - 0.06, 4, 71);
          } else if (clB?.isStepped1x2Wing || clB?.isSteppedRuinBlock || bakhmutCellInfo.collapseMode === 'diag_3f') {
            if (bakhmutCellInfo.cellFloors <= 2) {
              const coneClamp = {
                minX: cx + bLocR.xMin + 0.06,
                maxX: cx + bLocR.xMax - 0.06,
                minZ: cz + bLocR.zMin + 0.06,
                maxZ: cz + bLocR.zMax - 0.06,
                minY: bldgBaseY + 0.016
              };
              for (let ri = 0; ri < 9; ri++) {
                const rh = hashBldg255(rbSeed, ri * 19 + 3, 9257);
                const ox = ((((rh & 63) / 63) - 0.5) * 1.12);
                const oz = (((((rh >>> 6) & 63) / 63) - 0.5) * 0.96);
                const sx = 0.16 + (((rh >>> 12) & 7) / 7) * 0.11;
                const sy = 0.07 + (((rh >>> 15) & 7) / 7) * 0.07;
                const sz = 0.14 + (((rh >>> 18) & 7) / 7) * 0.10;
                rubbleBatcher.addInstance(2, cx + ox, bldgBaseY + 0.04 + sy * 0.25, cz + oz, 0.15, (rh & 31) * 0.2, -0.14, sx, sy, sz, 0.82, coneClamp);
              }
            }
            if (extSB) stampPlinthBandRubble('S', bLocR.xMin + 0.06, bLocR.xMax - 0.06, 5, 149);
            if (extEB) stampPlinthBandRubble('E', bLocR.zMin + 0.06, bLocR.zMax - 0.06, 5, 167);
            if (extWB) stampPlinthBandRubble('W', bLocR.zMin + 0.06, bLocR.zMax - 0.06, 4, 181);
          }

          // Scalloped multi-faceted street debris fans (wy <= 0.024 m on walkable tiles, <= 0.440 m inside collapsed corners -> 0 rectangular borders!)
          if (bakhmutCellInfo.multiCellRuinAnchor) {
            const streetDebrisMb = new MeshBuilder3D();
            if (clB?.hasRightAlleyDiagonalCollapse && gx === clB.maxGx && !bLocR.joinS) {
              // Building #1 (`front_left_6x2` SE collapsed corner around wx = 9.2..13.2, wz = 17.6..21.5 -> pale-ash scalloped rubble apron!)
              addScallopedRubbleMound3D(streetDebrisMb, null, {
                cx: 10.92, cz: 19.42,
                baseY: 0.009, rx: 2.52, rz: 2.18,
                peakH: 0.40, peakOffX: -0.45, peakOffZ: -0.38,
                rings: 5, sectors: 16, scallopAmp: 0.28,
                warmBrickWeight: 0.0, ashScale: 1.18, clasts: 22,
                maxYFn: (wx, wz) => (wx >= 0.02 && wx <= 11.98 && wz >= 16.02 && wz <= 19.98) ? 0.432 : 0.024,
                seed: 5107,
                clampBox: { minX: 8.05, maxX: 13.45, minZ: 17.15, maxZ: 21.48 }
              });
            } else if (clB?.isEastBackGutted && gx === clB.minGx + 1 && !bLocR.joinS) {
              // Building #2 (`east_back_gutted_3x2` SW diagonal breach wx = 28.6..35.2, wz = 10.2..15.2 -> scalloped street dust & gravel!)
              addScallopedRubbleMound3D(streetDebrisMb, null, {
                cx: 31.35, cz: 13.55,
                baseY: 0.009, rx: 2.45, rz: 1.78,
                peakH: 0.34, peakOffX: 0.35, peakOffZ: -0.42,
                rings: 5, sectors: 15, scallopAmp: 0.26,
                warmBrickWeight: 0.0, ashScale: 1.04, clasts: 16,
                maxYFn: (wx, wz) => (wx >= 30.04 && wx <= 35.96 && wz >= 10.04 && wz <= 13.62) ? 0.420 : 0.023,
                seed: 5209,
                clampBox: { minX: 28.65, maxX: 35.25, minZ: 11.20, maxZ: 15.26 }
              });
            } else if (clB?.isEastFrontCascade && !bLocR.joinS) {
              // Building #3 (`east_front_ruin` x = 15..16, y = 8..9 -> scalloped toe toward passage x=14 & sidewalk y=10!)
              addScallopedRubbleMound3D(streetDebrisMb, null, {
                cx: 32.55, cz: 19.35,
                baseY: 0.009, rx: 2.86, rz: 2.05,
                peakH: 0.38, peakOffX: 0.75, peakOffZ: -0.45,
                rings: 5, sectors: 16, scallopAmp: 0.28,
                warmBrickWeight: 0.0, ashScale: 1.06, clasts: 20,
                maxYFn: (wx, wz) => (wx >= 30.04 && wx <= 35.98 && wz >= 16.04 && wz <= 19.96) ? 0.432 : 0.023,
                seed: 5309,
                clampBox: { minX: 29.35, maxX: 35.995, minZ: 16.65, maxZ: 21.38 }
              });
            }
            if (streetDebrisMb.data.length > 0) {
              rubbleBatcher.appendLowMb(streetDebrisMb);
            }
          }
        } else if (isEnterable) {
          if (isOpenSector) {
            const stInfo = addSteppeBuildingVariant(bMb, 0, 0, 0, variant, weather, isDamaged, rng, bFires, winGlowMb);
            if ((stInfo?.floors || 1) > maxBuildingFloorsObserved) {
              maxBuildingFloorsObserved = stInfo.floors || 1;
            }
          } else {
            const quarterSeed = ((gx >> 1) * 7 + (gy >> 1) * 13 + rngBase) >>> 0;
            const warmWindowCtx = {
              list: warmUpperWindows,
              max: 3,
              gx,
              gy,
              worldCx: cx,
              worldBaseY: bldgBaseY,
              worldCz: cz,
              usedOnThisBldg: false
            };
            addBuildingVariant(bMb, 0, 0, 0, variant, weather, isDamaged, rng, bFires, winGlowMb, quarterSeed, warmWindowCtx, isBakhmutMain);
            const urbFloors = variant === 0 ? (isDamaged ? 4 : 5) : variant === 1 ? 3 : variant === 2 ? 2 : 4;
            if (urbFloors > maxBuildingFloorsObserved) maxBuildingFloorsObserved = urbFloors;
          }
        } else {
          blockFullH = addUrbanBlockVariant(bMb, 0, 0, 0, variant, weather, rng, isBakhmutMain) || 2.95;
        }
        for (let fi = 0; fi < bFires.length; fi++) {
          const bf = bFires[fi];
          fireAnchors.push({
            ...bf,
            x: bf.x + cx,
            y: bf.y + bldgBaseY,
            z: bf.z + cz,
            gx,
            gy,
            baseY: bldgBaseY,
            origY: bf.y + bldgBaseY,
            origIntensity: bf.intensity ?? 1.0,
            isBuildingFire: true
          });
        }
        const anchor = getBuildingGarrisonAnchor3D(tile, gx, gy, state.scenarioId);
        const fullHeight = stitchedBuilt
          ? stitchedBuilt.fullHeight
          : isEnterable
            ? (isOpenSector ? Math.max(1.35, (anchor?.y || 1.48) + 0.18) : Math.max(2.65, (anchor?.y || 3.8) + 0.35))
            : blockFullH;
        const cutawayData = buildBuildingCutawayPlanMesh(variant, isEnterable, bakhmutCellInfo);
        // Stage 3 + 5.16f: Matte grey-white frost/snow rim strictly at grounded plinth level (<= 0.034m, 0 floating above 0.45m cutaway!)
        const facadeSpec = stitchedBuilt
          ? stitchedBuilt.facadeSpec
          : !isEnterable
          ? {
              cxOff: 0, czOff: 0, w: variant === 2 ? 1.68 : 1.60, d: variant === 2 ? 1.38 : 1.32,
              h: Math.max(2.2, blockFullH || 2.95), yStart: 0.40, winH: 1.90, floors: 2, cols: 3,
              roofSpec: { cxOff: 0, czOff: 0, w: variant === 2 ? 1.68 : 1.60, d: variant === 2 ? 1.38 : 1.32, yOff: Math.max(2.2, blockFullH || 2.95) + 0.030 }
            }
          : isOpenSector
            ? (variant === 0
                ? {
                    cxOff: 0, czOff: 0, w: 1.34, d: 1.04, h: isDamaged ? 1.14 : 1.30, yStart: 0.30, winH: (isDamaged ? 1.14 : 1.30) - 0.36, floors: 1, cols: 2,
                    roofSpec: { cxOff: 0, czOff: 0, w: 1.34, d: 1.04, yOff: (isDamaged ? 1.14 : 1.30) + 0.35 }
                  }
                : variant === 1
                  ? {
                      cxOff: 0, czOff: 0, w: 1.44, d: 1.12, h: isDamaged ? 2.05 : 2.38, yStart: 0.32, winH: (isDamaged ? 2.05 : 2.38) - 0.44, floors: 2, cols: 3,
                      roofSpec: { cxOff: 0, czOff: 0, w: 1.44, d: 1.12, yOff: (isDamaged ? 2.05 : 2.38) + 0.34 }
                    }
                  : variant === 2
                    ? {
                        cxOff: 0, czOff: 0, w: 1.52, d: 1.10, h: isDamaged ? 1.30 : 1.48, yStart: 0.48, winH: 0.72, floors: 1, cols: 2,
                        roofSpec: { cxOff: 0, czOff: 0, w: 1.52, d: 1.10, yOff: (isDamaged ? 1.30 : 1.48) + 0.32 }
                      }
                    : {
                        cxOff: -0.14, czOff: -0.16, w: 1.22, d: 0.74, h: isDamaged ? 1.20 : 1.36, yStart: 0.30, winH: (isDamaged ? 1.20 : 1.36) - 0.36, floors: 1, cols: 2,
                        roofSpec: {
                          cxOff: -0.14, czOff: -0.16, w: 1.22, d: 0.74, yOff: (isDamaged ? 1.20 : 1.36) + 0.30,
                          wing2: { cxOff: -0.38, czOff: 0.34, w: 0.70, d: 0.54, yOff: 1.13 }
                        }
                      })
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
                        wing2: { cxOff: -0.36, czOff: 0.28, w: 0.88, d: 0.78, yOff: (isDamaged ? 4.10 : 4.95) * 0.88 + 0.024 }
                      }
                    };
        if (!isOpenSector && !isBakhmutMain) {
          const plinthRimY = bldgBaseY + 0.030;
          const rimCol = [0.54, 0.58, 0.63];
          if (isEnterable && variant === 3) {
            snowRim.addBox(cx - 0.12, plinthRimY, cz - 0.63, 1.44, 0.024, 0.08, rimCol, { spec: 0.08, heat: 0.02 });
            snowRim.addBox(cx - 0.36, plinthRimY, cz + 0.68, 0.90, 0.024, 0.08, rimCol, { spec: 0.08, heat: 0.02 });
            snowRim.addBox(cx - 0.83, plinthRimY, cz + 0.02, 0.08, 0.024, 1.30, rimCol, { spec: 0.08, heat: 0.02 });
            snowRim.addBox(cx + 0.60, plinthRimY, cz - 0.22, 0.08, 0.024, 0.82, rimCol, { spec: 0.08, heat: 0.02 });
          } else {
            const rW = facadeSpec.w || 1.60;
            const rD = facadeSpec.d || 1.32;
            snowRim.addBox(cx, plinthRimY, cz - rD * 0.5 - 0.02, rW + 0.04, 0.024, 0.09, rimCol, { spec: 0.08, heat: 0.02 });
            snowRim.addBox(cx, plinthRimY, cz + rD * 0.5 + 0.02, rW + 0.04, 0.024, 0.09, rimCol, { spec: 0.08, heat: 0.02 });
            snowRim.addBox(cx - rW * 0.5 - 0.02, plinthRimY, cz, 0.09, 0.024, rD, rimCol, { spec: 0.08, heat: 0.02 });
            snowRim.addBox(cx + rW * 0.5 + 0.02, plinthRimY, cz, 0.09, 0.024, rD, rimCol, { spec: 0.08, heat: 0.02 });
          }
        }
        buildings.push({
          key: `bldg:${gx},${gy}`,
          cutKey: `bldg_cut:${gx},${gy}`,
          winGlowKey: winGlowMb ? `bldg_glow:${gx},${gy}` : null,
          tileType: tType,
          componentId: componentIds[gy * W + gx],
          rubbleStart,
          rubbleCount: rubbleBatcher.highVertCount - rubbleStart,
          gx,
          gy,
          wx: cx,
          wy: bldgBaseY,
          wz: cz,
          fullHeight,
          variant,
          isDamaged,
          damage255: stitchedBuilt?.damage255 || null,
          facadeSpec,
          isEnterable,
          hasDoorway: isEnterable,
          hasInteriorPartitions: isEnterable,
          isBlockedCourtyard: !isEnterable,
          _bMb: bMb,
          data: null,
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
      } else if (tType === 'grass' && !isBakhmutMain) {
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
      const bWallH = b.facadeSpec?.h || b.fullHeight || 2.4;
      if (b.facadeSpec?.isSingle1x1Tp || bWallH < 1.85) return;
      const mountY = b.wy + Math.min(2.42, Math.max(1.38, bWallH - 0.36));
      // Keep compact wall bulkhead strictly within <= 0.045m of facade face (<= 0.880m cell inset limit -> 0 accidental AABB squashing!)
      const [wallX, wallZ] = getBldgWallFaceXZ(b, dirX, dirZ);
      const lampX = wallX + dirX * 0.042;
      const lampZ = wallZ + dirZ * 0.042;
      const hostMb = b._bMb || solid;
      const ox = b._bMb ? b.wx : 0;
      const oy = b._bMb ? b.wy : 0;
      const oz = b._bMb ? b.wz : 0;
      hostMb.addBox(wallX - ox, mountY - oy, wallZ - oz, 0.055, 0.11, 0.055, [0.17, 0.18, 0.20], { spec: 0.22 });
      hostMb.addBeveledBox(lampX - ox, mountY + 0.02 - oy, lampZ - oz, 0.072, 0.042, 0.072, [0.15, 0.16, 0.18], 0.008, { spec: 0.24 });
      hostMb.addSmoothEllipsoid(lampX - ox, mountY - 0.015 - oy, lampZ - oz, 0.032, 0.024, 0.032, [0.22, 0.23, 0.24], { rings: 4, segs: 6, spec: 0.28, heat: 0.04 });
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
        // Stage 5.16f Node 3: Keep overhead cables strictly on grounded street utility poles (`prop:streetWires`),
        // omitting un-cuttable 2nd/3rd-floor facade-to-facade spans in `solid` that hung in mid-air when buildings cut away.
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

  // Stage 5 Node 1B + Step 2.3: Dedicated single static cached VBO (`prop:streetWires`) for thin dark sagging powerlines
  // vertex-stitched as seamless 3-sided prism tubes (ZERO Euler sawtooth tilts, ZERO wasted endcaps, ZERO floating ends, 0 GC!).
  let wireSpansCount = roofUtilities ? ROOF_SPANS.length : 0;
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
      void isHoriz;
      const dist = Math.hypot(pB.px - pA.px, pB.pz - pA.pz);
      if (dist < 1.2 || dist > TILE_WORLD_SIZE * 6.5) return;
      // Natural catenary/parabolic sag (0.24..0.40m) keeping lowest wire point >= 2.20m (strictly above tanks & SquadCam eye height!)
      const sag = Math.min(0.40, Math.max(0.24, dist * 0.058));
      const segs = 8;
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
        const startAnchorErr = Math.abs(yStart - (pA.py + 2.60)) + Math.hypot(xStart - (pA.px + oxA), zStart - (pA.pz + ozA));
        const endAnchorErr = Math.abs(yEnd - (pB.py + 2.60)) + Math.hypot(xEnd - (pB.px + oxB), zEnd - (pB.pz + ozB));
        if (startAnchorErr > 0.01 || endAnchorErr > 0.01) floatingWiresCount++;
        const col = oi === 0 ? wireColA : wireColB;
        const pts = [];
        for (let s = 0; s <= segs; s++) {
          const t = s / segs;
          const sagY = 4.0 * t * (1.0 - t) * sag;
          pts.push([
            xStart + (xEnd - xStart) * t,
            yStart + (yEnd - yStart) * t - sagY,
            zStart + (zEnd - zStart) * t
          ]);
        }
        emitCableTube3D(streetWiresMb, pts, 0.0050, col, 0.14);
      }
      wireSpansCount++;
    };

    for (let i = 0; i < standingPoles.length; i++) {
      const pA = standingPoles[i];
      // Connect to nearest standing neighbor along +X (same street row, <= 6 tiles)
      let bestX = null;
      let bestDx = 999;
      // Connect to nearest standing neighbor along +Z (same street col, <= 6 tiles)
      let bestZ = null;
      let bestDz = 999;
      for (let j = 0; j < standingPoles.length; j++) {
        if (i === j) continue;
        const pB = standingPoles[j];
        if (pB.gy === pA.gy && pB.gx > pA.gx && pB.gx - pA.gx <= 6 && pB.gx - pA.gx < bestDx) {
          if (!isSpanBlocked(pA.gx, pA.gy, pB.gx, pB.gy)) {
            bestDx = pB.gx - pA.gx;
            bestX = pB;
          }
        }
        if (pB.gx === pA.gx && pB.gy > pA.gy && pB.gy - pA.gy <= 6 && pB.gy - pA.gy < bestDz) {
          if (!isSpanBlocked(pA.gx, pA.gy, pB.gx, pB.gy)) {
            bestDz = pB.gy - pA.gy;
            bestZ = pB;
          }
        }
      }
      if (bestX) emitPoleCatenarySpan(pA, bestX, true);
      if (bestZ) emitPoleCatenarySpan(pA, bestZ, false);

      // Orthogonal-only T-junction tie (`|dx| <= 1` tile) from cross-street pole line into main-avenue pole line (0 diagonal criss-cross!)
      if (!pA.alongX && !bestZ) {
        let bestJunction = null;
        let bestJDist = 999;
        for (let j = 0; j < standingPoles.length; j++) {
          if (i === j) continue;
          const pB = standingPoles[j];
          if (!pB.alongX || Math.abs(pB.gx - pA.gx) > 1) continue;
          const dJ = Math.hypot(pB.px - pA.px, pB.pz - pA.pz);
          if (dJ >= 1.5 && dJ <= TILE_WORLD_SIZE * 2.6 && dJ < bestJDist && !isSpanBlocked(pA.gx, pA.gy, pB.gx, pB.gy)) {
            bestJDist = dJ;
            bestJunction = pB;
          }
        }
        if (bestJunction) emitPoleCatenarySpan(pA, bestJunction, false);
      }
    }

    // Step 2.3 (feat/v1.2-panel-city): 3 snapped freely-dangling cable ends at pole insulators near the right ruined sector & breaches!
    //   - Packed into `prop:streetWires` (stencilMask 0x00 -> ZERO mouse raycast interception!)
    //   - Lowest tip strictly >= 1.52m above street level (ZERO drooping onto ground or vehicle/squad movement lanes!)
    const breachOrRuinAnchors = [
      { tx: (W - 1.5) * TILE_WORLD_SIZE, tz: (H - 4.5) * TILE_WORLD_SIZE }, // Right ruined sector & front-right breach
      { tx: (W - 2.5) * TILE_WORLD_SIZE, tz: (H * 0.45) * TILE_WORLD_SIZE }, // Mid-right ruined corridor
      { tx: (W * 0.42) * TILE_WORLD_SIZE, tz: (H - 4.5) * TILE_WORLD_SIZE }  // Central/left front breach
    ];
    const usedSnapPoles = new Set();
    for (let bi = 0; bi < breachOrRuinAnchors.length && danglingCables.length < 3; bi++) {
      const anc = breachOrRuinAnchors[bi];
      let bestP = null;
      let bestD = 999;
      for (let pi = 0; pi < standingPoles.length; pi++) {
        if (usedSnapPoles.has(pi)) continue;
        const p = standingPoles[pi];
        const d = Math.hypot(p.px - anc.tx, p.pz - anc.tz);
        if (d < bestD) {
          bestD = d;
          bestP = { p, idx: pi };
        }
      }
      if (!bestP) continue;
      usedSnapPoles.add(bestP.idx);
      const p = bestP.p;
      const dropLen = 0.94 + (bi % 2) * 0.08; // Ends at y ~ 1.58..1.66m above ground (strictly >= 1.55m, clear of armor & infantry!)
      const swaySign = (bi & 1) ? 1 : -1;
      for (const off of [-0.18, 0.18]) {
        const ox = p.alongX ? 0 : off;
        const oz = p.alongX ? off : 0;
        const x0 = p.px + ox;
        const y0 = p.insulatorY;
        const z0 = p.pz + oz;
        const dirX = p.alongX ? swaySign * 0.32 : off * 0.42;
        const dirZ = p.alongX ? off * 0.42 : swaySign * 0.32;
        const whipSegs = 6;
        const pts = [[x0, y0, z0]];
        for (let ws = 1; ws <= whipSegs; ws++) {
          const u = ws / whipSegs;
          const outK = Math.sin(u * Math.PI * 0.58);
          const downK = Math.pow(u, 1.15);
          pts.push([
            x0 + dirX * outK,
            y0 - dropLen * downK,
            z0 + dirZ * outK
          ]);
        }
        emitCableTube3D(streetWiresMb, pts, 0.0048, wireColA, 0.14);
      }
      danglingCables.push({
        gx: p.gx,
        gy: p.gy,
        px: +p.px.toFixed(3),
        pz: +p.pz.toFixed(3),
        insulatorY: +p.insulatorY.toFixed(3),
        endY: +(p.insulatorY - dropLen).toFixed(3)
      });
    }
  }

  for (let bi = 0; bi < buildings.length; bi++) {
    const b = buildings[bi];
    if (b && b._bMb) {
      b.data = b._bMb.build();
      delete b._bMb;
    }
  }

    return {
    solid: solid.build(),
    streetWires: streetWiresMb.build(),
    snowRim: snowRim.build(),
    water: water.build(),
    foliage: foliage.build(),
    steppeGrid: steppeGrid.build(),
    instancedRubble: rubbleBatcher.build(),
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
      outerTexturedBuildingsCount,
      outerBuildingsSides,
      outerBuildingMaxWidthM: +outerBuildingMaxWidthM.toFixed(2),
      outerBuildingMinFloors: outerBuildingMinFloors <= 20 ? outerBuildingMinFloors : 0,
      outerBuildingMaxFloors,
      southOuterLowBuildingsCount,
      southOuterMaxHeightM: +southOuterMaxHeightM.toFixed(2),
      perimeterFenceTriangles,
      bakhmutUrbanClusters: bakhmutUrbanPlan ? bakhmutUrbanPlan.summary : null,
      bakhmutOuterRoofSummary: isBakhmutMain
        ? { pitched: outerPitchedCount, flat_bitumen: outerFlatCount, tech_mono: outerMonoCount, lShapedWings: outerLShapedCount }
        : null,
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
  if (scenarioId === 'bakhmut' && _cachedBakhmutAnchors) {
    const cached = _cachedBakhmutAnchors.get((gy << 6) | gx);
    if (cached) return cached;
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

// The cap interpolates distances to exterior edges in the existing RGB/spec
// channels. Joined edges have no bearing wall. Heat encodes the entrance.
export function addFloorPlanCap3D(mb, x0, x1, z0, z1, joins = {}, door = null) {
  const tag = -30 - ({ S: 1, N: 2, W: 3, E: 4 }[door] || 0);
  const corner = (x, z) => {
    const edges = [joins.joinW ? 8 : 1+x-x0, joins.joinE ? 8 : 1+x1-x, joins.joinN ? 8 : 1+z-z0];
    mb.pushVertex(x, 0.45, z, 0, 1, 0, edges, joins.joinS ? 8 : 1+z1-z, tag);
  };
  corner(x0, z0); corner(x0, z1); corner(x1, z1);
  corner(x0, z0); corner(x1, z1); corner(x1, z0);
}

/**
 * Readable 3D Architectural Cutaway Floorplan ("стена + комнаты" for `building` vs
 * sealed brick-rubble concrete compound for impassable `urban_block`!):
 *   - Enterable `building` (isEnterable=true): 0.45m outer perimeter with wide open doorway &
 *     turquoise-green threshold, 4 distinct interior rooms via cross partitions, turquoise corner L-bracket.
 *   - Impassable `urban_block` (isEnterable=false): completely sealed 4-wall dark industrial perimeter
 *     (ZERO doorway, ZERO rooms, ZERO green cover accent) filled with brick rubble & concrete blocks.
 */
export function buildBuildingCutawayPlanMesh(variant = 0, isEnterable = true, stitchInfo = null) {
  const mb = new MeshBuilder3D();
  const wallH = 0.45;
  const capTopY = 0.412; // Clean solid dark-graphite horizontal cutaway cap (< 0.42m stencil partition threshold -> 0 hollow wells!)
  const isTp = Boolean(stitchInfo?.cluster?.isSingle1x1Tp);
  const isCollapsed1x1Cut = Boolean(stitchInfo?.cluster?.isCollapsed1x1Shell);
  const wallT = isTp ? 0.095 : (isEnterable ? 0.115 : 0.125);
  const hs = stitchInfo ? getBakhmutCellHalfSpan(stitchInfo) : ((variant === 2 ? 1.62 : variant === 1 ? 1.48 : 1.54) * 0.5);

  if (stitchInfo && !isCollapsed1x1Cut) {
    const bounds = getBakhmutCellLocalBounds(stitchInfo);
    if (stitchInfo.cluster.isEastFrontCascade && stitchInfo.gx === 17 && stitchInfo.cluster.mainBarRect?.minGx === 15) {
      // Scalloped low rubble contour (<= 0.442 m) across x = 15..16, y = 8..9 instead of a rectangular parking-lot plinth!
      if (!bounds.joinS) {
        addScallopedRubbleMound3D(mb, null, {
          cx: -2.35, cz: -0.95,
          baseY: 0.014, rx: 2.52, rz: 1.92,
          peakH: 0.435, peakOffX: 0.85, peakOffZ: -0.15,
          rings: 5, sectors: 14, scallopAmp: 0.26,
          warmBrickWeight: 0.0, ashScale: 1.02, clasts: 12,
          maxYFn: (lx, lz) => (lx >= -4.96 && lx <= 0.98 && lz >= -2.96 && lz <= 0.96) ? 0.442 : 0.022,
          seed: 7311
        });
      }
      // Architectural floor-plan cap ONLY on the standing eastern building section (wx = 35.14..36.00 => lx = 0.14..1.00)!
      const xStand0 = 0.14, xStand1 = bounds.xMax;
      mb.addBox((xStand0 + xStand1) * 0.5, 0.22, (bounds.zMin + bounds.zMax) * 0.5, xStand1 - xStand0, 0.44, bounds.zMax - bounds.zMin,
        [0.19, 0.20, 0.21], { noBottom: true });
      addFloorPlanCap3D(mb, xStand0, xStand1, bounds.zMin, bounds.zMax, { ...bounds, joinW: false, joinE: true });
      return mb.build();
    }
    if (stitchInfo.cluster.hasRightAlleyDiagonalCollapse && stitchInfo.gx === stitchInfo.cluster.maxGx && !bounds.joinS) {
      // Collapsed SE corner (5, 9) of front_left_6x2: scalloped low rubble mound (<= 0.440 m) instead of a 90° box corner!
      addScallopedRubbleMound3D(mb, null, {
        cx: -0.22, cz: -0.18,
        baseY: 0.014, rx: 1.16, rz: 1.12,
        peakH: 0.436, peakOffX: -0.36, peakOffZ: -0.34,
        rings: 4, sectors: 12, scallopAmp: 0.24,
        warmBrickWeight: 0.0, ashScale: 1.08, clasts: 9,
        maxYFn: (lx, lz) => (lx >= -0.99 && lx <= 0.98 && lz >= -0.99 && lz <= 0.98) ? 0.442 : 0.022,
        seed: 7103
      });
      return mb.build();
    }
    const { xMin, xMax, zMin, zMax, joinS, joinN, joinE, joinW } = bounds;
    const door = isEnterable && !isTp
      ? stitchInfo.assignedDoorSide || (!joinS ? 'S' : !joinN ? 'N' : !joinE ? 'E' : !joinW ? 'W' : null)
      : null;
    mb.addBox((xMin+xMax)/2, 0.22, (zMin+zMax)/2, xMax-xMin, 0.44, zMax-zMin,
      [0.19, 0.20, 0.21], { noBottom: true });
    addFloorPlanCap3D(mb, xMin, xMax, zMin, zMax, bounds, door);
    return mb.build();
  }

  if (isCollapsed1x1Cut) {
    // Step 3.2: Asymmetric <= 0.45m cutaway plan for 1x1 collapsed ruins (0.41m dark burned cap covers low interior rubble; standing L-corner cut at 0.44m!)
    const gxC = stitchInfo?.gx || 0;
    const gyC = stitchInfo?.gy || 0;
    const cXC = (((gxC >> 1) + gyC) & 1) === 0 ? -1 : 1;
    const cZC = (gyC < 7 && ((gxC + gyC) % 3 === 0)) ? 1 : -1;
    const burnCap = [0.068, 0.071, 0.076];
    const outerRuinC = [0.214, 0.218, 0.225];
    const spallTopC = [0.312, 0.318, 0.326];
    mb.addBox(cXC * 0.08, 0.205, cZC * 0.08, hs * 1.68, 0.410, hs * 1.68, outerRuinC, {
      topCol: burnCap, noBottom: true, spec: 0.06, heat: 0.0
    });
    mb.addBox(-cXC * 0.10, 0.195, -cZC * 0.10, hs * 1.44, 0.390, hs * 1.44, outerRuinC, {
      topCol: burnCap, noBottom: true, spec: 0.06, heat: 0.0
    });
    // Standing L-corner walls cleanly sliced at 0.445m <= 0.45m
    mb.addBox(cXC * (hs - 0.58), 0.222, cZC * (hs - wallT * 0.5), 1.16, 0.444, wallT, outerRuinC, {
      topCol: spallTopC, noBottom: true, spec: 0.13
    });
    mb.addBox(cXC * (hs - wallT * 0.5), 0.222, cZC * (hs - wallT - 0.47), wallT, 0.444, 0.94, outerRuinC, {
      topCol: spallTopC, noBottom: true, spec: 0.13
    });
    // Opposite low stumps (0.40..0.42m <= 0.45m) flanking the open breach corner (-cXC, -cZC)
    mb.addBox(cXC * (hs - 0.32), 0.206, -cZC * (hs - wallT * 0.5), 0.44, 0.412, wallT, outerRuinC, {
      topCol: spallTopC, noBottom: true, spec: 0.12
    });
    mb.addBox(-cXC * (hs - wallT * 0.5), 0.204, cZC * (hs - 0.28), wallT, 0.408, 0.42, outerRuinC, {
      topCol: spallTopC, noBottom: true, spec: 0.12
    });
    return mb.build();
  }

  const bCutBounds = stitchInfo ? getBakhmutCellLocalBounds(stitchInfo) : null;
  const joinW = bCutBounds ? bCutBounds.joinW : false;
  const joinE = bCutBounds ? bCutBounds.joinE : false;
  const joinN = bCutBounds ? bCutBounds.joinN : false;
  const joinS = bCutBounds ? bCutBounds.joinS : false;
  const edgeW = bCutBounds ? bCutBounds.edgeW : -hs;
  const edgeE = bCutBounds ? bCutBounds.edgeE : hs;
  const edgeN = bCutBounds ? bCutBounds.edgeN : -hs;
  const edgeS = bCutBounds ? bCutBounds.edgeS : hs;
  const xMinC = bCutBounds ? bCutBounds.xMin : -hs;
  const xMaxC = bCutBounds ? bCutBounds.xMax : hs;
  const zMinC = bCutBounds ? bCutBounds.zMin : -hs;
  const zMaxC = bCutBounds ? bCutBounds.zMax : hs;

  // Step 5.1: Seamless stitched 0.45m cutaway plan synced to exact per-buildingId bounds (including setbacks and south pockets!)
  const outerCol = isTp ? [0.188, 0.192, 0.198] : (isEnterable ? [0.220, 0.224, 0.231] : [0.204, 0.208, 0.214]);
  const slabTopCol = isTp ? [0.204, 0.208, 0.214] : (isEnterable ? [0.238, 0.242, 0.249] : [0.218, 0.222, 0.229]);
  const capCol = isTp ? [0.078, 0.080, 0.084] : (isEnterable ? [0.095, 0.098, 0.103] : [0.085, 0.088, 0.093]);
  const capSeamCol = [0.072, 0.074, 0.079];
  const partRimCol = [0.172, 0.175, 0.181];

  const cIn = wallT * 0.5;
  const capX0 = joinW ? -1.000 : (edgeW + cIn);
  const capX1 = joinE ?  1.000 : (edgeE - cIn);
  const capZ0 = joinN ? -1.000 : (edgeN + cIn);
  const capZ1 = joinS ?  1.000 : (edgeS - cIn);
  if (capX1 - capX0 >= 0.02 && capZ1 - capZ0 >= 0.02) {
    mb.addBox((capX0 + capX1) * 0.5, capTopY * 0.5, (capZ0 + capZ1) * 0.5, capX1 - capX0, capTopY, capZ1 - capZ0, outerCol, {
      topCol: capCol,
      noBottom: true,
      spec: 0.08,
      heat: 0.01
    });
  }

  if (!isTp) {
    const cxC = (xMinC + xMaxC) * 0.5;
    const czC = (zMinC + zMaxC) * 0.5;
    mb.addBox(cxC, capTopY + 0.002, czC, Math.max(0.2, (xMaxC - xMinC) - wallT * 2.2), 0.004, 0.032, capSeamCol, { topCol: capSeamCol, noBottom: true, spec: 0.06, heat: 0.0 });
    mb.addBox(cxC, capTopY + 0.002, czC, 0.032, 0.004, Math.max(0.2, (zMaxC - zMinC) - wallT * 2.2), capSeamCol, { topCol: capSeamCol, noBottom: true, spec: 0.06, heat: 0.0 });
  }

  const doorSide = (isEnterable && !isTp)
    ? (stitchInfo?.assignedDoorSide || (!joinS ? 'S' : !joinN ? 'N' : !joinE ? 'E' : !joinW ? 'W' : null))
    : null;
  const emitRimZ = (inwardSign, u0, u1, zFace, hasDoorNotch) => {
    const spanLen = u1 - u0;
    if (spanLen < 0.02) return;
    const midU = (u0 + u1) * 0.5;
    const coord = zFace + inwardSign * (wallT * 0.5);
    if (!hasDoorNotch || spanLen < 0.90) {
      mb.addBox(midU, wallH * 0.5, coord, spanLen, wallH, wallT, outerCol, { topCol: slabTopCol, noBottom: true, spec: 0.13 });
      return;
    }
    const doorW = 0.44;
    const segLen = Math.max(0.18, (spanLen - doorW) * 0.5);
    mb.addBox(u0 + segLen * 0.5, wallH * 0.5, coord, segLen, wallH, wallT, outerCol, { topCol: slabTopCol, noBottom: true, spec: 0.13 });
    mb.addBox(u1 - segLen * 0.5, wallH * 0.5, coord, segLen, wallH, wallT, outerCol, { topCol: slabTopCol, noBottom: true, spec: 0.13 });
    mb.addBox(midU, 0.205, coord, doorW + 0.02, 0.410, wallT, outerCol, { topCol: partRimCol, noBottom: true, spec: 0.11 });
  };
  const emitRimX = (inwardSign, v0, v1, xFace, hasDoorNotch) => {
    const spanLen = v1 - v0;
    if (spanLen < 0.02) return;
    const midV = (v0 + v1) * 0.5;
    const coord = xFace + inwardSign * (wallT * 0.5);
    if (!hasDoorNotch || spanLen < 0.90) {
      mb.addBox(coord, wallH * 0.5, midV, wallT, wallH, spanLen, outerCol, { topCol: slabTopCol, noBottom: true, spec: 0.13 });
      return;
    }
    const doorW = 0.44;
    const segLen = Math.max(0.18, (spanLen - doorW) * 0.5);
    mb.addBox(coord, wallH * 0.5, v0 + segLen * 0.5, wallT, wallH, segLen, outerCol, { topCol: slabTopCol, noBottom: true, spec: 0.13 });
    mb.addBox(coord, wallH * 0.5, v1 - segLen * 0.5, wallT, wallH, segLen, outerCol, { topCol: slabTopCol, noBottom: true, spec: 0.13 });
    mb.addBox(coord, 0.205, midV, wallT, 0.410, doorW + 0.02, outerCol, { topCol: partRimCol, noBottom: true, spec: 0.11 });
  };

  if (!joinN) emitRimZ(1, xMinC, xMaxC, edgeN, doorSide === 'N');
  if (!joinS) emitRimZ(-1, xMinC, xMaxC, edgeS, doorSide === 'S');
  if (!joinW) emitRimX(1, joinN ? -1.000 : (edgeN + wallT), joinS ? 1.000 : (edgeS - wallT), edgeW, doorSide === 'W');
  if (!joinE) emitRimX(-1, joinN ? -1.000 : (edgeN + wallT), joinS ? 1.000 : (edgeS - wallT), edgeE, doorSide === 'E');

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

// ═══════════════════════════════════════════════════════════════════════════
// Step 5.1f-forest: Wide Dark Northern Frontline Soil, Deep Forest Floor Shadow,
// 320 Crossed 3D Dry Olive-Straw Grass Tufts, 32 Underbrush Shrubs &
// Multi-tier Scots pines and old spruces with crown-only distant rows (`outskirtsCuttable` СРЕЗ <= 0.450m)
// ═══════════════════════════════════════════════════════════════════════════
export function emitNorthernFrontlineForest3D({ soilMb, cutFullMb, cutPlinthMb, outUnit, outHash }) {
  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const clampRange = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // Winding-safe triangle emitter (`heat = -14` bypasses blue street tinting in PBR_FRAG for true organic earth/foliage tones)
  const pushTri = (mb, a, ca, b, cb, c, cc, wx, wy, wz) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    if (nx * wx + ny * wy + nz * wz >= 0) {
      mb.pushVertex(a[0], a[1], a[2], nx / nl, ny / nl, nz / nl, ca, 0.04, -14);
      mb.pushVertex(b[0], b[1], b[2], nx / nl, ny / nl, nz / nl, cb, 0.04, -14);
      mb.pushVertex(c[0], c[1], c[2], nx / nl, ny / nl, nz / nl, cc, 0.04, -14);
    } else {
      mb.pushVertex(a[0], a[1], a[2], -nx / nl, -ny / nl, -nz / nl, ca, 0.04, -14);
      mb.pushVertex(c[0], c[1], c[2], -nx / nl, -ny / nl, -nz / nl, cc, 0.04, -14);
      mb.pushVertex(b[0], b[1], b[2], -nx / nl, -ny / nl, -nz / nl, cb, 0.04, -14);
    }
  };

  // Winding dirt vehicle track from the central PO-2 concrete fence gate (`wx = 18.0m`, `wz = -0.6m`) into the dark woods
  const trackCenterX = (wz) => 18.0 + Math.sin(wz * 0.135) * 1.55 + Math.sin(wz * 0.052) * 0.85;

  const hitsNorthBuilding = (x,z,pad=1.15) =>
    (x>-7.05-pad && x<-3.15+pad && z>-9.05-pad) ||
    (x>22.5-pad && x<31.8+pad && z>-8.55-pad) ||
    (x>33.2-pad && x<42.5+pad && z>-7.13-pad) ||
    (x>39.0-pad && x<54.5+pad && z>-2.2-pad);

  // ── 1. Wide Northern Landscape Substrate (`wx = -46 .. +74m, wz = -50 .. -0.28m`, 0 side cutoffs in Overview or СРЕЗ!) ──
  //   - Clearing (`wz = -0.3 .. -10.2m`): muted dark soil & dry olive-ochre grass (`#1a1f16 .. #2a3020`, `luma = 14..24`, calm `12..20` in СРЕЗ)
  //   - Damp dark-brown vehicle track (`#141311`) from central PO-2 gate (`wx = 18.0m`)
  //   - Deep forest floor (`wz < -9.2m`): near-black coniferous shadow (`#080c09 .. #101510`, `luma = 6..11`) so zero bright floor leaks through trunks!
  const COLS_N = 48, ROWS_N = 21;
  const mapUtoX = (u) => {
    // Concentrate horizontal resolution across `wx = -16 .. +44m` while spanning full frustum `-46 .. +74m`
    const s = u * 2.0 - 1.0; // -1..+1
    const curved = s * (0.72 + 0.28 * s * s);
    return 14.0 + curved * 60.0; // -46.0 .. +74.0m
  };
  const sampleSoilHeight = (x, z) => {
    if (z >= -0.34) return 0.024;
    const h1 = Math.sin(x * 0.31 + 0.8) * Math.cos(z * 0.37 - 0.5);
    const h2 = Math.sin((x - z) * 0.68 + 1.7) * 0.5;
    const bank = Math.max(0, 1.0 - Math.abs(z + 5.8) / 4.8);
    const dTr = Math.abs(x - trackCenterX(z));
    const rut = (z > -22.0) ? Math.exp(-Math.pow((dTr - 0.56) / 0.34, 2)) * Math.max(0, 1.0 - (-z) / 22.0) : 0.0;
    const edgeFlat = (1.0 - clamp01((-28.0 - x) / 14.0)) * (1.0 - clamp01((x - 52.0) / 16.0));
    const rise = clamp01((-z-14)/40);
    const ridge = rise*rise*(3-2*rise)*(8.4+Math.sin(x*.31))*
      clamp01((x+17)/6)*clamp01((32-x)/8);
    return ridge + Math.max(0.016, 0.032 + (0.022 * h1 + 0.014 * h2 + bank * 0.095 - rut * 0.026) * edgeFlat);
  };

  // Uneven natural forest-edge Z curve (`treelineZ(x)`):
  //   - Closer to PO-2 fence on the left (`wx = -2.5..+15.2m`, `wz ~ -2.6..-4.4m` with organic bays)
  //   - Shallow natural clearing pocket opposite the central PO-2 gate (`wx = 15.6..20.4m`, `wz ~ -5.1m`) so tall pines still close across the center behind it!
  //   - Closer again right of center (`wx = 20.4..28.6m`, `wz ~ -2.8..-4.6m`) right up to `northBreach`
  const treelineZ = (x) => {
    const gatePocket = 2.05 * Math.exp(-Math.pow((x - 18.0) / 2.45, 2));
    const leftMicroBay = 1.05 * Math.exp(-Math.pow((x - 6.2) / 1.9, 2));
    const wave = 0.65 * Math.sin(x * 0.38 + 0.9) + 0.38 * Math.cos(x * 0.76 - 0.4);
    return -2.85 - gatePocket - leftMicroBay + wave;
  };

  const soilPoint = (i, j) => {
    const u = i / (COLS_N - 1);
    const v = j / (ROWS_N - 1);
    const x = mapUtoX(u);
    const z = -0.28 - Math.pow(v, 1.44) * 54;
    const n1 = outUnit(i, j, 216);
    const n2 = outUnit(i * 2 + 7, j * 2 + 3, 523);
    const patch = 0.5 + 0.5 * Math.sin(x * 0.42 + n1 * 2.3) * Math.cos(z * 0.46 - n2 * 2.0);
    const mossBand = 0.5 + 0.5 * Math.sin(x * 0.17 - z * 0.23 + n2 * 1.6);
    const y = j === 0 ? 0.024 : sampleSoilHeight(x, z) + (n1 - 0.5) * 0.012;

    // Base clearing palette: muted dark frontline soil + dry olive-ochre grass & moss (`#1a1f16 .. #2a3020`, `luma = 14..23`, ZERO swampy neon!)
    let r = 0.072 + patch * 0.044 + mossBand * 0.016 + (n2 - 0.5) * 0.012;
    let g = 0.085 + patch * 0.048 + mossBand * 0.018 + (n1 - 0.5) * 0.012;
    let b = 0.058 + patch * 0.028 + mossBand * 0.010 + (n2 - 0.5) * 0.008;

    // Damp dark-brown soil hollows & twin dirt vehicle ruts (`#141311`) from central PO-2 gate
    const dTrack = Math.abs(x - trackCenterX(z));
    const rutMask = (z > -24.0)
      ? Math.exp(-Math.pow((dTrack - 0.56) / 0.38, 2)) * Math.max(0, 1.0 - (-z) / 24.0)
      : 0.0;
    const centerPath = (z > -22.0)
      ? Math.exp(-Math.pow(dTrack / 1.30, 2)) * 0.62 * Math.max(0, 1.0 - (-z) / 22.0)
      : 0.0;
    const mudK = Math.min(0.94, Math.max(0, (0.36 - patch) * 1.35) + rutMask * 0.90 + centerPath * 0.52);
    r = r * (1.0 - mudK) + 0.056 * mudK;
    g = g * (1.0 - mudK) + 0.051 * mudK;
    b = b * (1.0 - mudK) + 0.045 * mudK;

    // Deep near-black coniferous shadow (`#080c09 .. #101510`, `luma = 6..11`) under the dense pine forest (`z < treelineZ(x) - 1.2`)
    const tlZ = treelineZ(x);
    const inForestK = clamp01((tlZ - 0.6 - z) / 5.6) * (1.0 - 0.45 * centerPath);
    const deepWoodsR = 0.024 + patch * 0.015;
    const deepWoodsG = 0.035 + patch * 0.020;
    const deepWoodsB = 0.026 + patch * 0.014;
    r = r * (1.0 - inForestK) + deepWoodsR * inForestK;
    g = g * (1.0 - inForestK) + deepWoodsG * inForestK;
    b = b * (1.0 - inForestK) + deepWoodsB * inForestK;

    // Smooth lateral & far-horizon blend into nocturnal cold-anthracite perimeter (`0` sharp side edges in Overview or СРЕЗ!)
    // On the eastern urban sector (`x >= 35.5, z > -12.0`), transition immediately to cold dark-graphite urban ground (`0` green olive clearing under minimap!)
    const eastUrbanW = clamp01((x - 35.2) / 3.2) * clamp01((z + 13.5) / 3.5);
    const flankW = Math.max(
      clamp01((-26.0 - x) / 18.0),
      clamp01((x - 48.0) / 22.0),
      clamp01((-z - 36.0) / 13.0),
      eastUrbanW
    );
    r = r * (1.0 - flankW) + 0.056 * flankW;
    g = g * (1.0 - flankW) + 0.062 * flankW;
    b = b * (1.0 - flankW) + 0.074 * flankW;

    const sun=(1-flankW)*(1-inForestK);
    return {x,y,z,color:[r*1.18+.069*sun,g*1.23+.081*sun,b*1.18+.046*sun]};
  };

  // The raised portion is emitted with the removable canopy. A flat
  // underlay closes the surface in the global section.
  const emitSoil = () => {
    let prevRow = Array.from({length:COLS_N},(_,i)=>soilPoint(i,0));
    for(let j=1;j<ROWS_N;j++){
      const row=Array.from({length:COLS_N},(_,i)=>soilPoint(i,j));
      for(let i=0;i<COLS_N-1;i++) {
        const points=[prevRow[i],prevRow[i+1],row[i+1],prevRow[i],row[i+1],row[i]];
        for (const p of points) {
          if(row[i].z < -13) cutFullMb.pushVertex(p.x,p.y,p.z,0,1,0,p.color,p.z,-19);
          else soilMb.pushVertex(p.x,p.y,p.z,0,1,0,p.color,.04,-14);
        }
      }
      prevRow=row;
    }
  };

  // Cuttable vegetation uses contiguous ranges by sector.
  const sectorDefs = [
    { minX: -40.0, maxX: -8.0,  cx: -21.0, cz: -20.0, w: 30.0, d: 38.0 },
    { minX:  -8.0, maxX:  8.0,  cx:   0.0, cz: -20.0, w: 16.0, d: 38.0 },
    { minX:   8.0, maxX: 22.0,  cx:  15.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX:  22.0, maxX: 36.0,  cx:  29.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX:  36.0, maxX: 58.0,  cx:  45.0, cz: -20.0, w: 20.0, d: 38.0 }
  ];
  const tuftsBySector = [[], [], [], [], []];
  const shrubsBySector = [[], [], [], [], []];
  const treesBySector = [[], [], [], [], []];
  const pickSector = (x) => {
    for (let s = 0; s < sectorDefs.length - 1; s++) {
      if (x < sectorDefs[s].maxX) return s;
    }
    return sectorDefs.length - 1;
  };

  for (let i=0;i<225;i++) {
    const x=-11+outUnit(i,11,701)*39, z=-.94-outUnit(i,23,709)*5.7;
    if (hitsNorthBuilding(x,z,.36) || Math.abs(x-trackCenterX(z))<.79) continue;
    tuftsBySector[pickSector(x)].push({x,z,h:.13+.26*outUnit(i,37,719),seed:outHash(i,91,727)});
  }

  // Near clumps with short open bays. Leave the distant flanks free for the
  // city. All rear bands use only the upper canopy.
  for (let row=0;row<14;row++) {
    const far = row>=4;
    const left = far ? -10 : row===0 ? -9 : -11;
    const right = far ? 26 : 25;
    const count = far ? 12 : 14;
    for (let i=0;i<count;i++) {
      const x=left+(i+.16+.71*outUnit(i,row,919))*(right-left)/count;
      const z=far ? -16.2-(row-4)*4-2.62*outUnit(i,row,929)
        : Math.min(treelineZ(x)-.82,-3.45-row*3)-2.36*outUnit(i,row,929);
      if (hitsNorthBuilding(x,z,1.82) || (z>-8.4 && Math.abs(x-trackCenterX(z))<2.25)) continue;
      if (row===0 && outUnit(i,row,876)<.24) continue;
      const h=(far?14:9.5)+(far?7.5:9.6)*outUnit(i,row,937);
      const radius=1.7+1.5*outUnit(i,row,723);
      const sector=pickSector(x);
      treesBySector[sector].push({x,z,h,radius,seed:outHash(i,row,911)});
      if (row<2) {
        for(let j=0;j<2;j++) shrubsBySector[sector].push({
          x:x+1.5*outUnit(i,j,113)-.75,z:z+.6+.88*j,h:.69+outUnit(i,j,829)*.73,seed:outHash(i,j,839)
        });
      }
    }
  }

  // Isolated clumps around the two ends of the skyline.
  for(let i=0;i<14;i++) {
    const x=i<7?-13.5-(i%4)*2.38:50+(i%4)*2.8;
    const z=-5.8-(i%7>3?5:0)-outUnit(i,11,172)*2;
    treesBySector[pickSector(x)].push({x,z,radius:1.8+outUnit(i,8,492),
      h:10+4*outUnit(i,1,803),seed:outHash(i,5,235)});
  }

  const emitGrassTuft = (t) => {
    const gy = t.z>28 ? .056 : sampleSoilHeight(t.x,t.z);
    const rootC = [.091,.104,.062];
    const strawVar = ((t.seed & 7) / 7);
    // Crisp tactile dusty-straw & withered dark-olive blade tips (`#2e3322 .. #3f3e2a`) contrasting organically against dark damp soil!
    const tipC = [
      0.269 + strawVar * 0.062,
      0.286 + strawVar * 0.048,
      0.162 + strawVar * 0.030
    ];
    const BLADES = 5;
    const baseYaw = (t.seed % 31) * 0.203;
    for (let k = 0; k < BLADES; k++) {
      const ang = baseYaw + (k * Math.PI * 2) / BLADES;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const px = -sa, pz = ca;
      const bHalf = 0.068 + ((k & 1) * 0.022);
      const splay = 0.19 + (((t.seed >>> (k + 1)) & 3) * 0.052);
      const bh = t.h * (0.78 + (((t.seed >>> (k + 2)) & 3) * 0.11));
      const pL = [t.x + ca * 0.025 + px * bHalf, gy - 0.005, t.z + sa * 0.025 + pz * bHalf];
      const pR = [t.x + ca * 0.025 - px * bHalf, gy - 0.005, t.z + sa * 0.025 - pz * bHalf];
      const pT = [t.x + ca * splay, gy + bh, t.z + sa * splay];
      pushTri(cutFullMb, pL, rootC, pR, rootC, pT, tipC, -ca * 0.25, 0.92, -sa * 0.25);
    }
  };

  const emitUnderbrushShrub = (s) => {
    const gy = s.z>28 ? .085 : sampleSoilHeight(s.x, s.z);
    const coreDark = [.087,.114,.072]; // #0e160f
    const leafMid  = [.125,.164,.113]; // #162217
    const leafTip  = [0.108, 0.148, 0.098]; // #212e1f
    // 3 overlapping 3-chevron dark foliage tiers = 9 chevrons * 6v = 54 verts (`noBottom: true`)
    for (let layer = 0; layer < 3; layer++) {
      const ly = gy + s.h * (0.28 + layer * 0.28);
      const rad = s.h * (0.72 - layer * 0.14);
      const droop = s.h * (0.22 - layer * 0.03);
      const lift = s.h * 0.16;
      const yaw0 = layer * 2.1 + (s.seed % 19) * 0.33;
      for (let k = 0; k < 3; k++) {
        const ang = yaw0 + (k * Math.PI * 2) / 3;
        const dx = Math.cos(ang), dz = Math.sin(ang);
        const px = -dz, pz = dx;
        const L = rad * (0.82 + (((s.seed >>> (layer * 3 + k)) & 3) * 0.12));
        const W = L * 0.52;
        const hub = [s.x, ly + lift, s.z];
        const fL  = [s.x + dx * (L * 0.52) + px * W, ly + lift * 0.22 - droop * 0.30, s.z + dz * (L * 0.52) + pz * W];
        const fR  = [s.x + dx * (L * 0.52) - px * W, ly + lift * 0.22 - droop * 0.30, s.z + dz * (L * 0.52) - pz * W];
        const tip = [s.x + dx * L, Math.max(gy + 0.04, ly - droop), s.z + dz * L];
        const cOut = layer === 2 ? leafTip : leafMid;
        pushTri(cutFullMb, hub, coreDark, fL, leafMid, tip, cOut, dx * 0.25, 0.92, dz * 0.25);
        pushTri(cutFullMb, hub, coreDark, tip, cOut, fR, coreDark, dx * 0.25, 0.92, dz * 0.25);
      }
    }
  };

  const emitTallPineOrSpruce = ({x,z,h,radius,seed}) => {
    const start=cutFullMb.data.length, y=sampleSoilHeight(x,z);
    const near=z>=-16;
    const dark=[.045,.067,.046], mid=[.104,.135,.087];
    const top=[.191,.247,.151], bark=[.071,.061,.049];
    if(near) cutFullMb.addCylinder(x,y+h*.32,z,.077,.19,h*.66,'y',5,bark,{noCaps:true});
    // Irregular lobes with dark undersides, lit shoulders and forked ends.
    // Beyond 16 m each crown uses three six-sided fans (54 vertices).
    const lobes=near ? (z < -9 ? 4 : 5) : 3;
    for(let j=0;j<lobes;j++) {
      const phase=seed%23+j*2.39;
      const t=j/(lobes-1), reach=radius*(.42-.36*t);
      const cx=x+reach*Math.cos(phase), cz=z+reach*Math.sin(phase);
      const r=radius*(near ? .87-.55*t : 1-.43*t);
      const cy=y+h*(near ? .3+.55*t : .62+.22*t);
      const apex=[cx+.13*r,cy+h*(.18-.03*t),cz-.16*r];
      const hub=[cx,cy-h*.084,cz];
      const step=Math.PI/3;
      const rim=k=>{
        const a=phase+step*k;
        const len=r*(.54+.61*outUnit(seed+k,j,439));
        return [cx+len*Math.cos(a),cy+h*(.084*outUnit(seed+k,j,322)-.05),cz+len*Math.sin(a)];
      };
      let a=rim(0);
      for(let k=0;k<6;k++) {
        const b=rim((k+1)%6);
        const dx=a[0]+b[0]-2*cx, dz=a[2]+b[2]-2*cz;
        const shade=shadeCol(mid,.59+.65*outUnit(seed+k,j,613));
        const tip=shadeCol(top,.63+.41*t);
        pushTri(cutFullMb,apex,tip,a,dark,b,shade,dx,1,dz);
        if (near) {
          if (j===0 || z>-7.5) pushTri(cutFullMb,hub,dark,a,dark,b,shade,dx,-1,dz);
          const fork=[cx+dx*.62,cy-h*(.02+.06*outUnit(seed,k,874)),cz+dz*.62];
          pushTri(cutFullMb,a,shade,b,mid,fork,dark,dx,1,dz);
          // Flattened sprays break up the polygon rim. A shorter secondary
          // shoot catches skylight well above each drooping branch tip.
          if (z < -10 && (j+k)%2) continue;
          const needle=[cx+dx*.49-dz*.18,cy+.045*h,cz+dz*.49+dx*.18];
          const shoot=[cx+dx*.37,cy+.115*h,cz+dz*.37];
          pushTri(cutFullMb,a,dark,needle,shade,shoot,tip,dx,1,dz);
          pushTri(cutFullMb,needle,shade,b,dark,shoot,tip,dx,1,dz);
        }
        a=b;
      }
    }
    if (near) {
      // Scattered leaders, rising from the central trunk and two side forks.
      for (let j=0;j<(z < -10 ? 1 : 3);j++) {
        const a=seed+j*2.09, d=j ? radius*.48 : .09;
        const tx=x+d*Math.cos(a), tz=z+d*Math.sin(a), ty=y+h*(j ? .69+.14*outUnit(seed,j,26) : 1);
        for(let k=0;k<9;k++) {
          const u=a+k*2.4, q=radius*(.09+.021*k), dx=Math.cos(u)*q, dz=Math.sin(u)*q;
          const by=ty-h*(.018+.033*k);
          pushTri(cutFullMb,[tx,by+h*.06,tz],top,[tx+dx,by-h*.07,tz+dz],mid,
            [tx-dz*.52,by-h*.12,tz+dx*.52],dark,dx,.52,dz);
        }
      }
    }
    for(let i=start;i<cutFullMb.data.length;i+=11) {
      cutFullMb.data[i+9]=z;
      cutFullMb.data[i+10]=-19;
    }
  };

  const emitSkyline = () => {
    const slate=[.183,.208,.235], haze=[.222,.253,.28];
    const ring=i=>[18+76*Math.cos(i*Math.PI/24),14+76*Math.sin(i*Math.PI/24)];
    for(let i=0;i<48;i++) {
      const a=ring(i), b=ring(i+1);
      const wall=(lo,hi,c0,c1) => {
        const p=[b[0],lo,b[1]],q=[a[0],lo,a[1]],r=[a[0],hi,a[1]],s=[b[0],hi,b[1]];
        pushTri(cutFullMb,p,c0,q,c0,r,c1,18-a[0],0,14-a[1]);
        pushTri(cutFullMb,p,c0,r,c1,s,c1,18-a[0],0,14-a[1]);
      };
      const h=a[1]>-13 ? 1.5+4*outUnit(i,6,481) : -1;
      wall(h,60,haze,slate);
      if (h>0) wall(-1,h,[.076,.094,.11],[.139,.157,.186]);
    }
    // North sky behind both rows of real buildings, even at high elevation.
    cutFullMb.addQuad([-84,-8,-64],[108,-8,-64],[108,63,-64],[-84,63,-64],slate,.05,-22);
    const block=(x,z,w,d,floors,angle,seed)=>{
      const c=Math.cos(angle),s=Math.sin(angle), h=floors*.94;
      // Store the block centre in the material fraction for uniform
      // perspective compression of all its faces and rooftop structures.
      const facadeMat=-20+z/160, roofMat=-21+z/160;
      const p=(u,y,v)=>[x+c*u+s*v,y,z+c*v-s*u];
      const face=(a,b,nx,nz,col)=>{
        const normal=[nx*c+nz*s,0,nz*c-nx*s];
        const v=(q,y)=>cutFullMb.pushVertex(...p(q[0],y,q[1]),...normal,col,y/.94,facadeMat);
        v(a,0);v(b,0);v(b,h);v(a,0);v(b,h);v(a,h);
      };
      const wall=shadeCol([.139,.158,.183],.9+.22*outUnit(seed,2,213));
      const end=[.079,.091,.111],roof=[.072,.085,.105];
      const a=[-w/2,d/2], b=[w/2,d/2], e=[w/2,-d/2], f=[-w/2,-d/2];
      face(a,b,0,1,wall);face(b,e,1,0,end);face(e,f,0,-1,wall);face(f,a,-1,0,end);
      cutFullMb.addBox(x,h,z,w,.16,d,roof,{rotY:angle,heat:roofMat,noBottom:true});
      cutFullMb.addBox(...p(.12*w,h+.36,0),w*.49,.64,d*.63,wall,{rotY:angle,heat:roofMat,noBottom:true});
      cutFullMb.addBox(...p(.25*w,h+.87,0),w*.14,.39,d*.36,end,{rotY:angle,heat:roofMat,noBottom:true});
    };
    const west=[[-43,-20,9,5,7],[-31,-21,10,4,6],[-19,-18,9,4,7],
      [-42,-34,9,6,10],[-28,-36,12,5,9],[-17,-46,7,5,8]];
    const east=[[27,-28,8,5,7],[39,-26,9,5,8],[52,-25,9,6,7],[65,-29,13,6,10],[77,-28,6,7,9],
      [29,-45,9,5,11],[42,-53,8,6,9],[55,-43,11,6,14],[69,-49,10,7,11],[78,-57,6,5,8]];
    west.forEach((v,i)=>block(...v,0,i));
    east.forEach((v,i)=>block(...v,34*Math.PI/180,i+6));
    const stack=[.118,.135,.152];
    cutFullMb.addCylinder(43.4,10,-36,.19,.51,20,'y',9,stack,{heat:-21-36/160});
    cutFullMb.addCylinder(43.4,20.03,-36,.236,.236,.17,'y',9,[.075,.09,.115],{heat:-21-36/160});
  };

  // ── 4. Emit Contiguous `cutFullMb` & `cutPlinthMb` Spans Per Northern Forest Sector (`uncutOutskirts = 0`, `maxCutY <= 0.450m`) ──
  const sectorRecords = [];
  for (let s = 0; s < sectorDefs.length; s++) {
    const def = sectorDefs[s];
    const vboStartVert = Math.floor(cutFullMb.data.length / 11);
    const plinthStartVert = Math.floor(cutPlinthMb.data.length / 11);

    if (s===0) {
      emitSoil();
      emitSkyline();
      for(let i=0;i<14;i++) {
        emitUnderbrushShrub({x:1+35*outUnit(i,12,733),z:29+3*outUnit(i,21,777),
          h:.34+outUnit(i,32,589)*.42,seed:outHash(i,65,957)});
      }
      for (let i=0;i<116;i++) {
        const x=-2+40*(i+outUnit(i,5,128))/116;
        emitGrassTuft({x,z:28.67+Math.pow(outUnit(i,8,623),2)*4.5,
          h:.12+outUnit(i,43,897)*(i%11===0?.62:.29),seed:outHash(i,12,445)});
      }
    }
    for (const t of tuftsBySector[s]) emitGrassTuft(t);
    for (const sh of shrubsBySector[s]) emitUnderbrushShrub(sh);
    for (const tr of treesBySector[s]) emitTallPineOrSpruce(tr);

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
        treeCount: treesBySector[s].length,
        tuftCount: tuftsBySector[s].length,
        shrubCount: shrubsBySector[s].length
      });
    }
  }

  return sectorRecords;
}

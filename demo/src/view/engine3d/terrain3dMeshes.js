// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Stage 2: Continuous Smooth Heightmap Terrain,
// Alpha-Cutout Crossed Branch-Card Trees & Textured Soviet Frontline Cities
// ZERO Minecraft stepped tile cliffs, ZERO green cone trees, ZERO pool-blue!
// ═══════════════════════════════════════════════════════════════════════════

import { canTraverseCellEdge, getCellPortal } from '../../core/map.js?v=ee37263543a9';
import { TILE_WORLD_SIZE, ELEV_WORLD_STEP } from './math3d.js?v=ee37263543a9';
import { MeshBuilder3D, makeRng3D, shadeCol, mixCol } from './meshBuilder.js?v=ee37263543a9';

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
  const parkedDusty = kind === 'parked_sedan' || kind === 'parked_van' || kind === 'parked_hatch';
  const damagedSandSedan = kind === 'damaged_sand_sedan';
  const isVan = kind === 'uaz_van' || kind === 'parked_van';
  const startVerts = mb.vertexCount || Math.floor((mb.data?.length || 0) / 11);

  if (damagedSandSedan) {
    // Realistic 3-volume (`трёхобъёмный`) battered sandy-ochre sedan silhouette for the right avenue margin:
    //   - Volume 1: tapered crumpled & soot-blackened hood (`мятый закопчённый капот`) + bent front bumper
    //   - Volume 2: cabin with raked A/B/C roof pillars (`скошенные стойки крыши`), dented roof & blown-out open window apertures
    //   - Volume 3: distinct stepped rear trunk deck (`багажник`) + slumped canted flat tires (`просевшие колёса`)
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const pitch = 0.042, roll = -0.055;
    const cp = Math.cos(pitch), sp0 = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const pt = (lx, ly, lz) => {
      const y1 = ly * cr - lz * sr;
      const z1 = ly * sr + lz * cr;
      const x2 = lx * cp + y1 * sp0;
      const y2 = -lx * sp0 + y1 * cp;
      return [
        cx + (x2 * c + z1 * s) * scale,
        baseY + Math.max(0.004, y2 * scale),
        cz + (-x2 * s + z1 * c) * scale
      ];
    };
    const sandBright = [0.281, 0.257, 0.213];
    const sandMid    = [0.247, 0.223, 0.189];
    const sandShadow = [0.173, 0.162, 0.143];
    const hoodChar   = [0.106, 0.104, 0.098];
    const hoodSoot   = [0.158, 0.144, 0.124];
    const cabinVoid  = [0.020, 0.022, 0.026];
    const glassShard = [0.150, 0.172, 0.188];
    const tireChar   = [0.024, 0.025, 0.028];
    const rimSteel   = [0.115, 0.104, 0.088];
    const stainDark  = [0.015, 0.015, 0.017];

    const qS = (p0, p1, p2, p3, col, sp = 0.06) => {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const n = [nx / nl, ny / nl, nz / nl];
      for (const p of [p0, p1, p2, p0, p2, p3]) {
        mb.pushVertex(p[0], p[1], p[2], n[0], n[1], n[2], col, sp, -14);
      }
    };

    // A flat, feathered contact patch follows the road, not the body's roll.
    const shadow = (i, r) => {
      const angle = i * Math.PI / 8;
      const x = 1.35 * scale * r * Math.cos(angle), z = 0.61 * scale * r * Math.sin(angle);
      return [cx + x*c + z*s, baseY + 0.004, cz - x*s + z*c];
    };
    const asphalt = [0.112,0.118,0.132];
    for (let i = 0; i < 16; i++) {
      ruinTriWound(mb, shadow(i,0), shadow(i,0.7), shadow(i+1,0.7), stainDark, stainDark, stainDark, 0.02, -14, [0,1,0]);
      ruinQuadWound(mb, shadow(i,0.7), shadow(i,1), shadow(i+1,1), shadow(i+1,0.7),
        stainDark, asphalt, asphalt, stainDark, 0.02, -14, [0,1,0]);
    }

    const hw = 0.43, hwH = 0.39, hwT = 0.32;
    const xNose = 1.04, xMidH = 0.68, xCowl = 0.34, xRfF = 0.06, xRfR = -0.44, xBaseC = -0.66, xTail = -1.04;
    const ySill = 0.095, yNose = 0.215, yBuckle = 0.335, yCowl = 0.345, yRoof = 0.555, yTrunk = 0.360, yTail = 0.275;

    // 1) Volume 1 — Crumpled V-buckled soot-charred hood & exposed dark engine gap + bent front bumper
    const creaseL = pt(xMidH, yBuckle - 0.018, -hwH * 0.94);
    const creaseR = pt(xMidH, yBuckle + 0.028, hwH * 0.94);
    ruinQuadWound(mb, creaseL, creaseR, pt(xNose, yNose - 0.02, hwH * 0.86), pt(xNose, yNose + 0.01, -hwH * 0.86),
      sandShadow, hoodSoot, hoodChar, hoodSoot, 0.03, -14, [0,1,0]);
    ruinQuadWound(mb, pt(xCowl, yCowl, -hwH), pt(xCowl, yCowl, hwH), creaseR, creaseL,
      sandBright, sandMid, hoodSoot, sandShadow, 0.04, -14, [0,1,0]);
    qS(pt(xNose, ySill + 0.015, -hwH * 0.86), pt(xNose, yNose, -hwH * 0.86), pt(xNose, yNose - 0.02, hwH * 0.86), pt(xNose, ySill + 0.015, hwH * 0.86), hoodChar, 0.03);
    mb.addBox(...pt(xNose + 0.03, 0.13, 0.01), 0.07 * scale, 0.075 * scale, 0.78 * scale, hoodChar, { rotY: yaw, rotX: 0.09, noBottom: true, spec: 0.04, heat: -14 });

    // 2) Volume 2 — Dark gutted cabin tub, blast-dented roof skin & raked front/rear glass openings with jagged glass shards
    mb.addBox(...pt(-0.18, 0.25, 0), 1.02 * scale, 0.24 * scale, 0.72 * scale, cabinVoid, { rotY: yaw, noBottom: true, spec: 0.02, heat: -14 });
    qS(pt(xRfF, yRoof - 0.01, -hwT), pt(xRfF, yRoof, hwT), pt(xCowl, yCowl, hwH * 0.90), pt(xCowl, yCowl, -hwH * 0.90), cabinVoid, 0.03);
    // Jagged broken windshield corner glass shard
    qS(pt(xCowl - 0.05, yCowl + 0.04, -hwH * 0.84), pt(xCowl, yCowl, -hwH * 0.30), pt(xCowl, yCowl, -hwH * 0.86), pt(xRfF + 0.04, yRoof - 0.07, -hwT * 0.88), glassShard, 0.16);
    // Dented 2-panel sandy roof
    qS(pt(-0.19, yRoof - 0.024, -hwT), pt(-0.19, yRoof - 0.012, hwT), pt(xRfF, yRoof, hwT), pt(xRfF, yRoof - 0.01, -hwT), sandMid, 0.07);
    qS(pt(xRfR, yRoof, -hwT), pt(xRfR, yRoof - 0.008, hwT), pt(-0.19, yRoof - 0.012, hwT), pt(-0.19, yRoof - 0.024, -hwT), sandBright, 0.08);
    // Raked rear backlight void
    qS(pt(xBaseC, yTrunk, -hwH * 0.90), pt(xBaseC, yTrunk, hwH * 0.90), pt(xRfR, yRoof - 0.008, hwT), pt(xRfR, yRoof, -hwT), cabinVoid, 0.03);

    // 3) Volume 3 — Distinct stepped 3-box sedan trunk deck (`багажник`), rear fascia & bumper
    qS(pt(xTail, yTail + 0.055, -hwH * 0.88), pt(xTail, yTail + 0.055, hwH * 0.88), pt(xBaseC, yTrunk, hwH * 0.94), pt(xBaseC, yTrunk, -hwH * 0.94), sandBright, 0.08);
    qS(pt(xTail, ySill + 0.03, hwH * 0.88), pt(xTail, yTail + 0.055, hwH * 0.88), pt(xTail, yTail + 0.055, -hwH * 0.88), pt(xTail, ySill + 0.03, -hwH * 0.88), sandShadow, 0.05);
    mb.addBox(...pt(xTail - 0.03, 0.14, 0), 0.07 * scale, 0.078 * scale, 0.78 * scale, hoodChar, { rotY: yaw, rotX: -0.05, noBottom: true, spec: 0.04, heat: -14 });

    // Sculpted left & right body flanks + raked A-pillar, slim B-pillar, wide raked C-pillar + slumped wheels
    for (const sgn of [-1, 1]) {
      const zB = sgn * hw, zH = sgn * hwH, zT = sgn * hwT;
      const wind = (a, b, d2, d3, col, sp = 0.07) => (sgn > 0 ? qS(a, b, d2, d3, col, sp) : qS(d3, d2, b, a, col, sp));
      // Front soot-scorched fender, doors, and rear quarter panel
      wind(pt(xMidH, ySill, zB * 0.96), pt(xNose, ySill + 0.015, zH * 0.86), pt(xNose, yNose, zH * 0.86), pt(xMidH, yBuckle, zH * 0.94), hoodSoot, 0.05);
      wind(pt(xCowl, ySill, zB), pt(xMidH, ySill, zB * 0.96), pt(xMidH, yBuckle, zH * 0.94), pt(xCowl, yCowl, zH), sandShadow, 0.06);
      wind(pt(xBaseC, ySill, zB), pt(xCowl, ySill, zB), pt(xCowl, yCowl, zH), pt(xBaseC, yTrunk, zH * 0.95), sandMid, 0.07);
      wind(pt(xTail, ySill + 0.03, zH * 0.88), pt(xBaseC, ySill, zB), pt(xBaseC, yTrunk, zH * 0.95), pt(xTail, yTail + 0.055, zH * 0.88), sandBright, 0.07);
      // Dark open side window aperture
      wind(pt(xBaseC + 0.07, yTrunk - 0.01, zH * 0.87), pt(xCowl - 0.04, yCowl - 0.01, zH * 0.87), pt(xRfF - 0.02, yRoof - 0.02, zT * 0.93), pt(xRfR + 0.02, yRoof - 0.02, zT * 0.93), cabinVoid, 0.03);
      // Raked A-pillar (`~38°`), B-pillar, and wide raked C-pillar (`~34°`)
      wind(pt(xCowl - 0.055, yCowl, zH * 0.93), pt(xCowl + 0.015, yCowl, zH * 0.93), pt(xRfF + 0.025, yRoof, zT), pt(xRfF - 0.045, yRoof, zT), sandBright, 0.08);
      wind(pt(-0.19, yCowl + 0.005, zH * 0.91), pt(-0.135, yCowl + 0.005, zH * 0.91), pt(-0.145, yRoof - 0.015, zT * 0.97), pt(-0.20, yRoof - 0.015, zT * 0.97), sandMid, 0.07);
      wind(pt(xBaseC - 0.02, yTrunk, zH * 0.94), pt(xBaseC + 0.11, yTrunk, zH * 0.94), pt(xRfR + 0.075, yRoof, zT), pt(xRfR - 0.035, yRoof, zT), sandBright, 0.08);

      // Dark wheel-arch cavities + slumped canted deflated tires (`просевшие колёса`)
      for (const [wxL, cant, sink] of [[0.64, 0.14 * sgn, 0.098], [-0.62, -0.08 * sgn, 0.112]]) {
        mb.addBox(...pt(wxL, 0.145, sgn * (hw - 0.06)), 0.34 * scale, 0.17 * scale, 0.13 * scale, cabinVoid, { rotY: yaw, noBottom: true, spec: 0.02, heat: -14 });
        mb.addCylinder(...pt(wxL, sink, sgn * (hw - 0.015)), 0.148 * scale, 0.148 * scale, 0.105 * scale, 'z', 10, tireChar, { rotY: yaw, rotX: cant, spec: 0.03, heat: -14 });
        mb.addCylinder(...pt(wxL, sink, sgn * (hw + 0.038)), 0.084 * scale, 0.084 * scale, 0.020 * scale, 'z', 8, rimSteel, { rotY: yaw, rotX: cant, spec: 0.08, heat: -14 });
      }
    }
    if (clampBox) clampMbRangeXZ(mb, startVerts * 11, clampBox);
    return;
  }

  if (parkedDusty) {
    // Realistic sloped 3D sedan / 5-door hatchback silhouette (tapered wedge hood, raked 38° windshield & A/B/C pillars,
    // recessed dark cabin glass, sloped fastback hatch or stepped trunk deck, wheel arches & 10-sided dark tires — ZERO boxy blocks!)
    const isHatch = kind === 'parked_van' || kind === 'parked_hatch';
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const pt = (lx, ly, lz) => [
      cx + (lx * c + lz * s) * scale,
      baseY + ly * scale,
      cz + (-lx * s + lz * c) * scale
    ];
    const palettes = [
      [[0.072, 0.080, 0.092], [0.096, 0.105, 0.118]], // dusty dark graphite-slate
      [[0.082, 0.080, 0.076], [0.106, 0.104, 0.098]], // dusty dark ash-taupe
      [[0.064, 0.074, 0.072], [0.088, 0.098, 0.095]]  // dusty dark pine-charcoal
    ];
    const [bodyLo, bodyDust] = palettes[Math.abs(seed) % palettes.length];
    const bodyMid = mixCol(bodyLo, bodyDust, 0.52);
    const glassDark = [0.022, 0.026, 0.032];
    const glassDust = [0.044, 0.050, 0.058];
    const tireDark  = [0.018, 0.019, 0.022];
    const hubSteel  = [0.070, 0.074, 0.082];
    const bumperDark = [0.032, 0.035, 0.040];
    const shadowCol = [0.014, 0.015, 0.018];

    const qCar = (p0, p1, p2, p3, col, sp = 0.08) => {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const n = [nx / nl, ny / nl, nz / nl];
      for (const p of [p0, p1, p2, p0, p2, p3]) {
        mb.pushVertex(p[0], p[1], p[2], n[0], n[1], n[2], col, sp, -14);
      }
    };

    const hw = 0.39, hwTop = 0.31, hwHood = 0.35;
    // Contact shadow pad
    qCar(pt(-0.96, 0.005, -0.44), pt(-0.96, 0.005, 0.44), pt(0.96, 0.005, 0.44), pt(0.96, 0.005, -0.44), shadowCol, 0.02);

    // Sculpted longitudinal profile stations: [x, yBot, yBelt, wHalf]
    // Front nose (+0.90) -> hood cowl (+0.34) -> cabin belt (-0.42) -> rear tail (-0.88)
    const xNose = 0.90, xCowl = 0.32, xRoofF = 0.08, xRoofR = isHatch ? -0.56 : -0.38, xDeck = isHatch ? -0.84 : -0.56, xTail = -0.88;
    const ySill = 0.085, yNose = 0.215, yCowl = 0.315, yRoof = isHatch ? 0.515 : 0.495, yDeck = isHatch ? 0.335 : 0.325, yTail = 0.235;

    // Sloped wedge hood + front fascia + grille + bumpers
    qCar(pt(xCowl, yCowl, -hwHood), pt(xCowl, yCowl, hwHood), pt(xNose, yNose, hwHood * 0.90), pt(xNose, yNose, -hwHood * 0.90), bodyDust, 0.11);
    qCar(pt(xNose, ySill + 0.02, -hwHood * 0.90), pt(xNose, yNose, -hwHood * 0.90), pt(xNose, yNose, hwHood * 0.90), pt(xNose, ySill + 0.02, hwHood * 0.90), bumperDark, 0.05);
    mb.addBox(...pt(xNose + 0.025, 0.135, 0), 0.065 * scale, 0.072 * scale, 0.72 * scale, bumperDark, { rotY: yaw, noBottom: true, spec: 0.05, heat: -14 });
    mb.addBox(...pt(xTail - 0.025, 0.145, 0), 0.068 * scale, 0.078 * scale, 0.73 * scale, bumperDark, { rotY: yaw, noBottom: true, spec: 0.05, heat: -14 });

    // Raked 38° front windshield + dust-coated roof + sloped rear hatch / stepped trunk glass & deck
    qCar(pt(xRoofF, yRoof, -hwTop), pt(xRoofF, yRoof, hwTop), pt(xCowl, yCowl, hwHood * 0.92), pt(xCowl, yCowl, -hwHood * 0.92), glassDust, 0.18);
    qCar(pt(xRoofR, yRoof, -hwTop), pt(xRoofR, yRoof, hwTop), pt(xRoofF, yRoof, hwTop), pt(xRoofF, yRoof, -hwTop), bodyDust, 0.10);
    qCar(pt(xDeck, yDeck, -hwHood * 0.92), pt(xDeck, yDeck, hwHood * 0.92), pt(xRoofR, yRoof, hwTop), pt(xRoofR, yRoof, -hwTop), glassDark, 0.16);
    if (!isHatch) {
      qCar(pt(xTail, yTail + 0.055, -hwHood * 0.90), pt(xTail, yTail + 0.055, hwHood * 0.90), pt(xDeck, yDeck, hwHood * 0.92), pt(xDeck, yDeck, -hwHood * 0.92), bodyDust, 0.10);
    }
    qCar(pt(xTail, ySill + 0.03, hwHood * 0.90), pt(xTail, yTail + 0.055, hwHood * 0.90), pt(xTail, yTail + 0.055, -hwHood * 0.90), pt(xTail, ySill + 0.03, -hwHood * 0.90), bodyLo, 0.06);

    // Left & Right sculpted body flanks, side glass greenhouse & angled A/B/C pillars
    for (const sgn of [-1, 1]) {
      const zB = sgn * hw, zH = sgn * hwHood, zT = sgn * hwTop;
      const wind = (a, b, d2, d3, col, sp = 0.08) => sgn > 0 ? qCar(a, b, d2, d3, col, sp) : qCar(d3, d2, b, a, col, sp);
      // Lower fenders & doors (3 longitudinal quads following beltline slope)
      wind(pt(xCowl, ySill, zB), pt(xNose, ySill + 0.02, zH * 0.90), pt(xNose, yNose, zH * 0.90), pt(xCowl, yCowl, zH), bodyMid, 0.09);
      wind(pt(xDeck, ySill, zB), pt(xCowl, ySill, zB), pt(xCowl, yCowl, zH), pt(xDeck, yDeck, zH * 0.94), bodyLo, 0.08);
      wind(pt(xTail, ySill + 0.03, zH * 0.90), pt(xDeck, ySill, zB), pt(xDeck, yDeck, zH * 0.94), pt(xTail, yTail + 0.055, zH * 0.90), bodyMid, 0.08);
      // Recessed dark side window band
      wind(pt(xDeck + 0.05, yDeck - 0.01, zH * 0.88), pt(xCowl - 0.04, yCowl - 0.005, zH * 0.88), pt(xRoofF - 0.02, yRoof - 0.012, zT * 0.94), pt(xRoofR + 0.02, yRoof - 0.012, zT * 0.94), glassDark, 0.16);
      // Raked A-pillar, slim B-pillar, wide angled C-pillar
      wind(pt(xCowl - 0.05, yCowl, zH * 0.93), pt(xCowl + 0.02, yCowl, zH * 0.93), pt(xRoofF + 0.03, yRoof, zT), pt(xRoofF - 0.04, yRoof, zT), bodyDust, 0.10);
      wind(pt(-0.16, yCowl + 0.005, zH * 0.91), pt(-0.11, yCowl + 0.005, zH * 0.91), pt(-0.12, yRoof - 0.005, zT * 0.97), pt(-0.17, yRoof - 0.005, zT * 0.97), bodyMid, 0.09);
      wind(pt(xDeck - 0.02, yDeck, zH * 0.93), pt(xDeck + 0.10, yDeck, zH * 0.93), pt(xRoofR + 0.07, yRoof, zT), pt(xRoofR - 0.03, yRoof, zT), bodyDust, 0.10);

      // 2 wheel-well cutouts + 10-sided tires & dusty steel hubs per side
      for (const wxL of [0.54, -0.52]) {
        mb.addBox(...pt(wxL, 0.145, sgn * (hw - 0.05)), 0.28 * scale, 0.15 * scale, 0.11 * scale, tireDark, { rotY: yaw, noBottom: true, spec: 0.02, heat: -14 });
        mb.addCylinder(...pt(wxL, 0.118, sgn * (hw - 0.015)), 0.118 * scale, 0.118 * scale, 0.082 * scale, 'z', 10, tireDark, { rotY: yaw, spec: 0.04, heat: -14 });
        mb.addCylinder(...pt(wxL, 0.118, sgn * (hw + 0.024)), 0.068 * scale, 0.068 * scale, 0.016 * scale, 'z', 8, hubSteel, { rotY: yaw, spec: 0.10, heat: -14 });
      }
    }
    return;
  }

  // Linear-calibrated matte soot char + muted dusty-olive / rusty-sand scorched hull (or dark dusty-slate for parked abandoned cars)
  const ashStain        = [0.014, 0.013, 0.014];
  const sootDeep        = [0.016, 0.016, 0.018];
  const sootBody        = [0.034, 0.035, 0.038];
  const westVan = isVan && cx < 0;
  const wreck = kind === 'parked_wreck';
  const rustScaleBright = wreck ? [.198,.204,.219] : (westVan ? [0.24, 0.19, 0.10] : [0.178, 0.142, 0.096]);
  const rustScaleMid    = wreck ? [.147,.152,.163] : (westVan ? [0.19, 0.15, 0.08] : [0.132, 0.108, 0.074]);
  const rustScaleDark   = wreck ? [.095,.102,.115] : [0.088, 0.074, 0.052];
  const scorchedPaint   = wreck
    ? ((seed & 1) ? [0.086, 0.094, 0.106] : [0.074, 0.082, 0.088])
    : westVan ? [0.26, 0.20, 0.11] : isVan
      ? ((seed & 1) ? [0.122, 0.102, 0.068] : [0.144, 0.116, 0.078])
      : ((seed & 1) ? [0.152, 0.124, 0.084] : [0.128, 0.106, 0.073]);
  const rimChar      = [0.030, 0.029, 0.031];
  const rimRustHub   = wreck ? [0.062, 0.066, 0.072] : [0.108, 0.088, 0.062];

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
  void seed;

  // Clean flush dark-concrete blind-area apron (`отмостка`) + muted tactical grass verge (ZERO brown clay rectangles, ZERO vertical brown sticks!)
  const blindApron = [0.138, 0.144, 0.152];
  const tacticalLawn = [0.092, 0.134, 0.070];
  const py = baseY + 0.010;
  const alongX = spanX >= spanZ;
  const bandW = alongX ? spanZ : spanX;
  if (!withGrass || bandW <= .36) {
    mb.addQuad([minX, py, maxZ], [maxX, py, maxZ], [maxX, py, minZ], [minX, py, minZ], blindApron, 0.05, -14);
    return;
  }
  if (alongX) {
    const innerIsMin = Math.abs(minZ) < Math.abs(maxZ);
    const midZ = innerIsMin ? minZ+.36 : maxZ-.36;
    if (innerIsMin) {
      mb.addQuad([minX, py + 0.001, midZ], [maxX, py + 0.001, midZ], [maxX, py + 0.001, minZ], [minX, py + 0.001, minZ], blindApron, 0.05, -14);
      mb.addQuad([minX, py, maxZ], [maxX, py, maxZ], [maxX, py, midZ], [minX, py, midZ], tacticalLawn, 0.02, -18);
    } else {
      mb.addQuad([minX, py + 0.001, maxZ], [maxX, py + 0.001, maxZ], [maxX, py + 0.001, midZ], [minX, py + 0.001, midZ], blindApron, 0.05, -14);
      mb.addQuad([minX, py, midZ], [maxX, py, midZ], [maxX, py, minZ], [minX, py, minZ], tacticalLawn, 0.02, -18);
    }
  } else {
    const innerIsMin = Math.abs(minX) < Math.abs(maxX);
    const midX = innerIsMin ? minX+.36 : maxX-.36;
    if (innerIsMin) {
      mb.addQuad([minX, py + 0.001, maxZ], [midX, py + 0.001, maxZ], [midX, py + 0.001, minZ], [minX, py + 0.001, minZ], blindApron, 0.05, -14);
      mb.addQuad([midX, py, maxZ], [maxX, py, maxZ], [maxX, py, minZ], [midX, py, minZ], tacticalLawn, 0.02, -18);
    } else {
      mb.addQuad([midX, py + 0.001, maxZ], [maxX, py + 0.001, maxZ], [maxX, py + 0.001, minZ], [midX, py + 0.001, minZ], blindApron, 0.05, -14);
      mb.addQuad([minX, py, maxZ], [midX, py, maxZ], [midX, py, minZ], [minX, py, minZ], tacticalLawn, 0.02, -18);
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

// A thin rod shares one triangular section at the bend. The torn end
// tapers to a point, with no internal caps or overlapping prisms.
function emitSplitBar(mb, a, bend, tip, radius, col) {
  const dx = bend[0]-a[0], dy = bend[1]-a[1], dz = bend[2]-a[2];
  const len = Math.hypot(dx,dy,dz);
  if (len < .012) return;
  const side = Math.hypot(dx,dz);
  const rx = side ? -dz/side : 1, rz = side ? dx/side : 0;
  const ring = p => [[1,0],[-.5,.866],[-.5,-.866]].map(([u,v]) => [
    p[0]+radius*(rx*u+dy*rz/len*v),
    p[1]+radius*(dz*rx-dx*rz)/len*v,
    p[2]+radius*(rz*u-dy*rx/len*v)
  ]);
  const root = ring(a), joint = ring(bend);
  for (let i=0; i<3; i++) {
    const j=(i+1)%3, c=shadeCol(col,1-.09*i);
    mb.addQuad(root[i],root[j],joint[j],joint[i],c,.20,0);
    mb.addTri(joint[i],joint[j],tip,c,.20,0);
  }
}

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
  emitSplitBar(mb, p0, p1, p2, 0.010, col);
}

function getBakhmutCellHalfSpan(cellInfo) {
  const cl = cellInfo?.cluster;
  if (!cl) return 0.85;
  if (cl.isGraffitiUpperBlind) return 0.72;
  if (cl.isSingle1x1Tp) return 0.74;
  if (cellInfo?.isSpur || cl.isCollapsed1x1Shell || cl.isStepped1x2Wing) return 0.80;
  return 0.85;
}

function getBakhmutCellLocalBounds(cellInfo) {
  const cl = cellInfo?.cluster;
  const hs = getBakhmutCellHalfSpan(cellInfo);
  const sh = cellInfo?.shell || cellInfo;
  const joinW = Boolean(sh?.connW);
  const joinE = Boolean(sh?.connE);
  const joinN = Boolean(sh?.connN);
  const joinS = Boolean(sh?.connS);
  // Projecting trim reaches another 0.057 m on each side of the 0.48 m joint.
  const seamEdge = 1 - 0.24 - 0.057;
  const westCorner = cl?.buildingId === 'front_left_6x2' && !joinW && !joinS;
  const backRowSideBalc = Boolean(cl?.isCompact5FA || cl?.isCompact5FB || cl?.isCompact5FC);
  const sideHs = backRowSideBalc ? 0.74 : hs;
  const edgeW = cellInfo?.abutSetbackW ? -seamEdge : (westCorner ? -0.77 : -sideHs);
  const edgeE = cellInfo?.seamEastToOutskirts ? 1.000 : (cellInfo?.abutSetbackE ? seamEdge : sideHs);
  // Reserve the cantilever inside the occupied tile, including the slab nose.
  const panel = cl?.panelFootprint;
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
  _cachedRubbleProtos = Array.from({length:4},(_,i)=>{
    const mb = new MeshBuilder3D();
    addIrregularSlabShard3D(mb,{
      cy:.09, width:.93, depth:.56+i*.08, thick:.19, shadowDrop:0,
      sides:6+i%3, seed:71+i*17, rebars:i===3 ? 2 : 0,
      kind:i===1 ? 'panel_jamb' : 'slab',topCol:[.248,.243,.231],edgeCol:[.204,.202,.197]
    });
    return mb.build();
  });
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

// maxHp=0 is the normal value for an intact, non-enterable urban block.
export function isBakhmutBattleShell(tile) {
  return Boolean(tile?.buildingId && bakhmutDamageStage(tile));
}

export function bakhmutDamageStage(tile) {
  if (tile.type==='ruins' || tile.destroyed) return 2;
  return tile.damaged || tile.breachedWall || (tile.maxHp>0 && tile.hp<tile.maxHp) ? 1 : 0;
}

function collectBuildingComponents(state) {
  const W = state?.width || 18;
  const H = state?.height || 14;
  const grid = state?.grid || [];
  const isUrban = (gx, gy) => {
    if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
    const tt = grid[gy]?.[gx]?.type;
    return tt === 'building' || tt === 'urban_block' ||
      (state.scenarioId==='bakhmut' && tt==='ruins' && !!grid[gy][gx].buildingId);
  };
  const getBldgId = (gx, gy) => {
    const tl = grid[gy]?.[gx];
    // Damage changes a bay's full mesh, never the room and cut topology.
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
      if (isBakhmutBattleShell(t)) anyDamaged = true;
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
    // The authored fractures span multiple tiles in their anchor's local space.
    // Once breached, draw the surviving cells separately so a missing bay stays open.
    const hasRightAlleyDiagonalCollapse = compCollapse === 'right_alley_diagonal' &&
      nCells === spanW * spanD && spanW >= 3 && spanD === 2 && maxGx === 5 && maxGy === 9;
    const isGraffitiUpperBlind = compDamageProfile === 'graffiti_upper_blind' || compBuildingId === 'back_left_graffiti_2x3';
    const isIntactMinorChip = compDamageProfile === 'intact_minor_chip' || compBuildingId === 'front_right_intact_3x2';
    const isCompact5FA = compDamageProfile === 'compact_5f_a' || compBuildingId === 'back_left_5f_3x2';
    const isCompact5FB = compDamageProfile === 'compact_5f_b_roof_crater' || compBuildingId === 'back_center_5f_3x2';
    const isCompact5FC = compDamageProfile === 'compact_5f_c_corner_scar' || compBuildingId === 'back_right_5f_3x2';
    const isEastFrontCascade = (compDamageProfile === 'east_front_cascade' || compBuildingId === 'east_front_ruin_3x2') &&
      nCells === 6 && spanW === 3 && spanD === 2;
    const isEastBackGutted = (compDamageProfile === 'gutted_5f_south' || compBuildingId === 'east_back_gutted_3x2') &&
      nCells === 6 && spanW === 3 && spanD === 2;
    const isCollapsed1x1Shell = isSingle1x1Cell && !isSingle1x1Tp && !isLowRuinShell;
    const isStepped1x2Wing = !isSingle1x1Cell && !isLowRuinShell && !isSteppedRuinBlock && nCells === 2;
    // Use the surviving footprint, including fragments left after a breach.
    const utility = Math.min(spanW, spanD) === 1;
    const shape = utility ? 'utility' : isSingle1x1Tp
      ? 'single_tp'
      : isLowRuinShell
        ? 'low_ruin_shell'
        : isSteppedRuinBlock
          ? 'stepped_ruin'
          : isCollapsed1x1Shell
            ? 'collapsed_1x1_shell'
            : isStepped1x2Wing
              ? 'stepped_1x2_wing'
              : 'l_shape';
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
      floors = 4;
      wallH = +(0.51 + 4 * PANEL_STEP + 0.06).toFixed(3);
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

    // Keep the original setbacks for the room and portal coordinates.
    const panelFootprint = floors === 5 && !isEastBackGutted;
    if (utility) {
      floors = 1;
      wallH = 3.04 + (cHash % 4) * .05;
    }
    if (isSingle1x1Tp) tpSubstation1x1Count++;
    else if (isCollapsed1x1Shell || isLowRuinShell) collapsedShell1x1Count++;
    else if (isStepped1x2Wing || isSteppedRuinBlock) steppedWing1x2Count++;
    else multiCellClusterCount++;
    if (shape === 'l_shape') lShapedClusterCount++;
    if (utility || (!isCollapsed1x1Shell && !isStepped1x2Wing && !isLowRuinShell && !isSteppedRuinBlock)) roofTypeCounts.flat_bitumen++;
    else roofTypeCounts.tech_shed++;

    const wantMainBar = utility || floors >= 4 || isLowRuinShell || isSteppedRuinBlock;
    clusters.push({
      id: cid,
      compId: ci,
      buildingId: compBuildingId,
      damageProfile: compDamageProfile,
      mainBarRect: wantMainBar ? findMainBarRect(comp, minGx, minGy, spanW, spanD) : null,
      shape,
      utility, panelFootprint,
      archetype: utility ? 'utility_1f' : isSingle1x1Tp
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
      roofType: !utility && (isCollapsed1x1Shell || isStepped1x2Wing || isLowRuinShell || (isSteppedRuinBlock && !isEastBackGutted)) ? 'collapsed_open' : 'flat_bitumen',
      roofMat: 'bitumen',
      endStyle: 'flat',
      floors,
      wallH,
      paletteKind: 'panel_ochre',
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
    // After a hit the surviving floor can be L-shaped. The largest rectangle
    // would classify undamaged rooms outside it as detached 1x1 ruins and
    // build extra plinths. Follow the actual neighbours on those floors.
    const fragmented = state.scenarioId==='bakhmut' && cl.cells.length!==cl.spanW*cl.spanD;
    const rect = fragmented ? null : cl.mainBarRect;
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
      if (cl.utility) {
        if (cl.isLowRuinShell && gx === cl.maxGx && gy === cl.maxGy) customSouthZMax = .540;
        else if (cl.isEastBackGutted && gy === cl.maxGy) customSouthZMax = .640;
      } else if (isSpur) {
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
            ? (gy === rect.maxGy ? 2 : 4)
            : (gy === rect.maxGy ? 4 : 5);
        }
      } else if (cl.isIntactMinorChip && rect && gx === rect.maxGx && gy === rect.maxGy) {
        minorParapetChip = 'SE';
      } else if (cl.isCompact5FC && rect && gx === rect.maxGx && gy === rect.maxGy) {
        upperRightRoofScar = true;
      }
      const isLowOrOpenTop = !cl.utility && (isSpur || cl.isLowRuinShell || collapseMode !== 'none');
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

  const fiveStoryClusters = clusters.filter(c => !c.utility && !c.isSingle1x1Tp && !c.isLowRuinShell && (c.floors === 5 || c.isEastBackGutted || c.isGraffitiUpperBlind));

  // Step 3/3: `СЕРАЯ ЗОНА` roof/parapet stencil completely removed (`0` letters in geometry & textures!).
  const graffitiAnchor = null;

  const cornerBreach5FCount = 0;
  const roofCrater5FCount = 0;
  for (let ci = 0; ci < fiveStoryClusters.length; ci++) {
    const clE = fiveStoryClusters[ci];
    if (clE.isEastBackGutted || clE.isGraffitiUpperBlind) {
      if (clE.isGraffitiUpperBlind && clE.mainBarRect) {
        const court = clE.cells.map(({gx,gy}) => cellMap.get(`${gx},${gy}`))
          .filter(inf => !inf.connW && inf.faceRunW>=2);
        if (court.length) court[Math.floor(court.length/2)].assignedDoorSide = 'W';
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
      if (clE.hasRightAlleyDiagonalCollapse) {
        for (const bay of southRow) {
          if (grid[bay.gy][bay.gx].type === 'building') bay.assignedDoorSide = 'S';
        }
        continue;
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
      if (clE.spanW >= clE.spanD) {
        if (inf.faceRunS>=2 && !inf.connS) inf.assignedDoorSide='S';
        else if (inf.faceRunN>=2 && !inf.connN) inf.assignedDoorSide='N';
      } else if (inf.faceRunE>=2 && !inf.connE) inf.assignedDoorSide='E';
      else if (inf.faceRunW>=2 && !inf.connW) inf.assignedDoorSide='W';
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
    clear[Math.floor(clear.length / 2)].roofAccess = true;
    clear[0].mastLeft = true;
    if (clear.length >= 2) clear[clear.length - 1].mastRight = true;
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

// Slate, ochre, dark green, concrete, open steel, burgundy and blue-grey.
const BALCONY_SCREENS = [
  [.339,.351,.349], [.44,.316,.185], [.175,.268,.209], [.424,.398,.343],
  [.106,.113,.116], [.327,.178,.156], [.229,.29,.342]
];

export function addPanelBalcony(mb, isZ, sign, plane, mid, base, width, seed, charred, depth = 0.45, heat = 0) {
  const steel = [0.106, 0.113, 0.116];
  const kind = (seed >>> 3) % BALCONY_SCREENS.length;
  const paint = BALCONY_SCREENS[kind];
  // The outer concrete material gets a fixed sky fill even below a slab.
  const outside = heat === -17;
  const screen = charred ? shadeCol(paint,.48) : outside ? shadeCol(paint,.86) : paint;
  const box = (u, y, d, w, h, bDepth, col, tilt = 0) => {
    const axis = plane + sign * d;
    mb.addBox(isZ ? mid + u : axis, base + y, isZ ? axis : mid + u,
      isZ ? w : bDepth, h, isZ ? bDepth : w, outside ? shadeCol(col,.74) : col, {
        spec: .13, heat, rotZ: isZ ? tilt : 0, rotX: isZ ? 0 : tilt,
        botCol: shadeCol(col,.45), ...(outside && {topCol: shadeCol(col,.66)})
      });
  };
  const pt = (u, y, d) => {
    const axis = plane + sign * d;
    return isZ ? [mid + u, base + y, axis] : [axis, base + y, mid + u];
  };
  const frontOff = depth-.030;
  const picketOff = depth-.007;
  box(0, 0.06, depth * 0.5, width, 0.12, depth, charred ? steel : [0.37,0.36,0.35]);
  const tilt = charred ? -0.052 : (seed % 7 === 0 ? 0.032 : 0);
  for (const side of [-1, 1]) {
    // Solid returns and handrails avoid coincident front/back sheets in SquadCam.
    const u = side*(width/2-.023);
    box(u,.27,(depth-.05)/2,.024,.30,depth-.05,screen);
    box(u,.446,(depth-.047)/2,.032,.034,depth-.047,steel);
  }
  if (kind !== 4) box(0, 0.27, frontOff, width - 0.03, 0.27, 0.032, screen, tilt);
  if (kind !== 1 && kind !== 3) {
    const barCol = kind === 4 ? steel : shadeCol(screen, outside ? .53 : .71);
    const barH = kind === 4 ? .34 : .24;
    const yA = 0.275 - barH * 0.5, yB = 0.275 + barH * 0.5;
    for (let i = -2; i <= 2; i++) {
      const bu = i * width / 6;
      const p0 = pt(bu - 0.010, yA, picketOff), p1 = pt(bu + 0.010, yA, picketOff);
      const p2 = pt(bu + 0.010, yB, picketOff), p3 = pt(bu - 0.010, yB, picketOff);
      mb.addQuad(p0, p1, p2, p3, barCol, 0.14, heat);
    }
  }
  box(0, 0.446, frontOff, width, 0.034, 0.034, steel, tilt);
}

// Same factory palette on both sides of the map boundary. Batch-to-batch
// variation is independent of the soot and rain layers in the wall material.
export function panelConcrete1464(seed) {
  const tone = 1 + ((seed >>> 8) % 21 - 10) * .009;
  const ochre = seed & 8 ? .014 : 0;
  return [(.534+ochre)*tone, .45*tone, (.344-ochre)*tone];
}

// Bake the same mineral finish into playable, perimeter and debris buffers.
// Preserve the value gradient of cast shadows, soot, joints and window recesses.
// The shader uses negative spec for fire and packed distances for floor plans.
export function finishBakhmutMasonry(data, start = 0, eastRoofY = null) {
  for (let i=start; i<data.length; i+=11) {
    const tag = data[i+10];
    if (tag <= -30 || data[i+9] === archFireMat || tag === -25) continue;
    const g = Math.max(.012, data[i+7]);
    const r = data[i+6], b = data[i+8];
    if (eastRoofY != null) {
      const dy = data[i+1]-eastRoofY;
      // Preserve the offsets between the tar deck, its rolls and the coping.
      // Do not lift the recessed windows or the charred edges of open rooms.
      if (data[i+4]>.94 && dy>-.055 && dy<.035 && g<.21) {
        const dust = Math.min(1,Math.max(0,(g-.04)*10 + dy*16));
        data[i+6]=(38+12*dust)/255;
        data[i+7]=(35+10*dust)/255;
        data[i+8]=(32+8*dust)/255;
        continue;
      }
      // Damp streaks follow the same joint across floors. Interpolate soot
      // into the existing masonry vertices, preserving the recessed sashes.
      const glazing = tag===-17 && r<g && g<b && g<.15;
      if (!glazing && (dy>-.055 || g>.10)) {
        const u = Math.abs(data[i+3])>.7 ? data[i+2] : data[i];
        const wash = .5+.5*Math.sin(16.7*u+Math.sin(u*5.1));
        const drain = Math.max(0,1+dy*.64)*wash;
        const soot = Math.max(0,1-data[i+1]*.52)*(.4+.6*wash);
        const tint = .92-.20*drain-.21*soot-.07*wash;
        const value = Math.min(.325, g*tint + .062);
        data[i+6]=value*1.225;
        data[i+7]=value;
        data[i+8]=value*.724;
        continue;
      }
    }
    if (r >= g*1.17 && b <= g*.79) continue;
    const value = Math.min(.51, g * (g > .16 && g < .38 ? 1.15 : 1));
    data[i+6] = Math.max(r, value*1.22);
    data[i+7] = value;
    data[i+8] = Math.min(b, value*.74);
  }
}

export function addPanelRoofRolls(mb, x0, x1, z0, z1, y, color, alongZ, far = false) {
  if (x1 - x0 < 0.25 || z1 - z0 < 0.25) return;
  const coldTar = (k) => {
    const r = Math.min(0.149, Math.max(0.032, color[0] * k));
    const g = Math.min(0.169, Math.max(r + 0.004, color[1] * k));
    const b = Math.min(0.196, Math.max(g + 0.006, color[2] * k));
    return [r, g, b];
  };
  const vertex = (u, v, shade) => {
    const x = x0 + (x1 - x0) * (alongZ ? 1 - v : u);
    const z = z0 + (z1 - z0) * (alongZ ? u : v);
    mb.pushVertex(x, y + 0.006, z, 0, 1, 0, coldTar(shade), 0.08, 0.0);
  };
  const strips = far ? [[0.09, 0.46], [0.54, 0.91]] : [[0.08, 0.34], [0.38, 0.64], [0.68, 0.92]];
  for (let si = 0; si < strips.length; si++) {
    const [start, end] = strips[si];
    const halves = far ? 1 : 2;
    for (let i = 0; i < halves; i++) {
      const a = i / halves, b = (i + 1) / halves;
      const dust = si === 1 ? 1.08 : (si === 0 ? 1.03 : 0.99);
      const left = i === 0 ? 0.84 : dust;
      const right = i === halves - 1 ? (far ? dust : 0.82) : dust;
      vertex(a, end, left); vertex(b, end, right); vertex(b, start, right * 0.91);
      vertex(a, end, left); vertex(b, start, right * 0.91); vertex(a, start, left * 0.91);
    }
  }
  if (!far) {
    // Soft mineral darkening at the edge, fading back into the roll colour.
    const puddle = (u,v,shade) => mb.pushVertex(x0+(x1-x0)*u,y+0.009,z0+(z1-z0)*v,
      0,1,0,coldTar(shade),0.08,0.0);
    const seed = hashBldg255(x0*100,z0*100,y*100);
    const flip = seed & 1;
    // Heat-welded cold bitumen repairs with an exposed tar seam (strictly cold #181c21..#262b32, zero warm tint).
    if (seed % 3 === 0) {
      const x = x0+(x1-x0)*(0.28+0.1*((seed>>>4)%4));
      const z = z0+(z1-z0)*0.52;
      const patch = (dx,dz,k) => mb.pushVertex(x+dx,y+0.012,z+dz,0,1,0,coldTar(k),0.08,0.0);
      patch(-0.115,0.068,0.56); patch(0.118,0.071,0.64); patch(0.10,-0.08,1.03);
      patch(-0.115,0.068,0.56); patch(0.10,-0.08,1.03); patch(-0.103,-0.09,0.54);
    }
    const edge = (i) => {
      const angle = Math.PI*i/20;
      const radius = 0.23+((seed >>> i)%17)/100;
      const u = radius*Math.cos(angle), v = radius*Math.sin(angle)*0.72;
      puddle(flip?1-u:u, flip?1-v:v, 0.98);
    };
    for (let i=0;i<10;i++) {
      puddle(flip,flip,0.50);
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
  const bw = access ? Math.max(w, 0.68) : Math.max(w, w >= d ? 0.58 : 0.34);
  const bd = access ? Math.max(d, 0.52) : Math.max(d, d > w ? 0.58 : 0.34);
  const bh = access ? Math.max(h, 0.58) : Math.max(h, 0.44);
  const concrete = access ? [0.296, 0.304, 0.314] : [0.262, 0.270, 0.280];
  const lidSide  = access ? [0.228, 0.236, 0.246] : [0.278, 0.286, 0.298];
  const lidTop   = access ? [0.096, 0.106, 0.118] : [0.232, 0.242, 0.254];
  const louverVoid = [0.048, 0.054, 0.062];
  const edgeS = z + bd / 2;
  const edgeN = z - bd / 2;
  const top = y + bh;
  if (far && !access) {
    mb.addQuad([x - bw / 2, y, edgeS], [x + bw / 2, y, edgeS], [x + bw / 2, top, edgeS], [x - bw / 2, top, edgeS], concrete, 0.14);
    return;
  }
  if (access) {
    mb.addBox(x, y + bh / 2, z, bw, bh, bd, concrete, { topCol: lidTop, noBottom: true, spec: 0.14 });
    if (far) return;
    const doorW = Math.min(0.24, bw * 0.34);
    const doorH = bh - 0.08;
    const doorC = [0.082, 0.088, 0.098];
    mb.addQuad([x - doorW / 2, y + 0.02, edgeS + 0.006], [x + doorW / 2, y + 0.02, edgeS + 0.006],
      [x + doorW / 2, y + doorH, edgeS + 0.006], [x - doorW / 2, y + doorH, edgeS + 0.006], doorC, 0.15);
    mb.addQuad([x + doorW / 2, y + 0.02, edgeN - 0.006], [x - doorW / 2, y + 0.02, edgeN - 0.006],
      [x - doorW / 2, y + doorH, edgeN - 0.006], [x + doorW / 2, y + doorH, edgeN - 0.006], doorC, 0.15);
    mb.addBox(x, top + 0.028, z, bw + 0.12, 0.056, bd + 0.12, lidSide, { topCol: lidTop, noBottom: true, spec: 0.14 });
    return;
  }
  // Volumetric concrete ventilation shaft with recessed dark exhaust slot band & overhanging concrete umbrella (`вентшахта с зонтом`)!
  const trunkH = bh * 0.74;
  const neckH = bh - trunkH;
  mb.addBox(x, y + trunkH / 2, z, bw, trunkH, bd, concrete, { topCol: louverVoid, noBottom: true, spec: 0.14 });
  mb.addBox(x, y + trunkH + neckH / 2, z, bw * 0.80, neckH, bd * 0.80, louverVoid, { noBottom: true, spec: 0.06 });
  mb.addBox(x, top + 0.026, z, bw + 0.14, 0.052, bd + 0.14, lidSide, { topCol: lidTop, botCol: louverVoid, noBottom: false, spec: 0.15 });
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
    addIrregularSlabShard3D(mb,{
      cx:safePt[0],cy:safePt[1],cz:safePt[2],width:cw,depth:cd,thick:.18,
      yaw,pitch:(wallSide==='N' ? .31 : -.31)*(1-rv*.5),roll:(rnd(ci,131)-.5)*.56,
      seed:ci+397,rebars:ci%6===0 ? 1 : 0,shadowDrop:0,clampBox,
      topCol:ci%3===0 ? panelChunk : ashMid,edgeCol:ashHollow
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

// Bakhmut compresses each 2.8 m residential storey to 0.84 scene units.
// Street dimensions below are in metres, pavement positions in world space.
// Closed continuous multi-loop SV-95 power/lighting network (0 orphan poles, 0 dead-end spans, 0 roof/ground contacts).
const SV95_METRE = .84 / 2.8;
const SV95_POLE_SPECS = [
  // At the perimeter run the bracket parallel to the narrow sidewalk,
  // between the PO-2 footing cups and the playable lane.
  ['N0',  -1.45,  0.64, .134, 'z',  1],
  ['N1',   5.80, -0.14, .132, 'z',  1],
  ['N2',  12.60, -0.14, .132, 'z',  1],
  ['N3',  21.80, -0.14, .132, 'z',  1],
  ['N4',  29.00, -0.14, .132, 'z',  1],
  ['N5',  35.40, -0.14, .132, 'z',  1],
  // 2) East side street & open courtyard passage down to Main Avenue
  ['E0',  39.48, -0.20, .132, 'z', -1],
  ['E1',  39.88, 10.35, .132, 'z', -1],
  ['E2',  45.78, 10.35, .132, 'z', -1],
  // 3) East Main Avenue closed loop (north & south sidewalks)
  ['EA1', 46.08, 20.34, .132, 'x',  1],
  ['EA0', 38.28, 20.44, .132, 'x',  1],
  // Centre on blind bays between the projecting 1-464 balconies.
  ['EA2', 57.40, 20.42, .132, 'x',  1],
  ['EA3', 64.46, 20.42, .132, 'x',  1],
  ['ES3', 64.40, 26.25, .134, 'x', -1],
  ['ES2', 55.20, 26.25, .134, 'x', -1],
  ['ES1', 46.80, 26.25, .134, 'x', -1],
  // 4) Paved strip in front of the south rail.
  ['S5',  38.35, 27.52, .134, 'x', -1],
  ['S4',  30.80, 28.13, .134, 'z',  1],
  ['S3',  21.50, 28.13, .134, 'z',  1],
  ['S2',  12.20, 28.13, .134, 'z',  1],
  ['S1',   3.20, 28.13, .134, 'z',  1],
  ['S0',  -3.55, 27.95, .134, 'x', -1],
  // 5) West side street closing back into N0
  ['WA0', -3.55, 20.28, .134, 'x',  1],
  ['W3',  -0.54, 19.45, .134, 'z',  1],
  ['W2',  -0.54, 11.20, .134, 'z',  1],
  ['W1',  -0.54,  4.85, .134, 'z',  1],
  // 6) West Main Avenue closed loop (clear of south bus stop `wx = -10.2..-5.4`)
  ['WA1', -15.80, 20.32, .134, 'x',  1],
  ['WA2', -25.40, 20.32, .134, 'x',  1],
  ['WA3', -35.00, 20.32, .134, 'x',  1],
  ['WS3', -35.00, 26.25, .134, 'x', -1],
  ['WS2', -25.40, 26.25, .134, 'x', -1],
  ['WS1', -15.80, 26.25, .134, 'x', -1]
];
const SV95_SPAN_PAIRS = [
  ['N0','N1'], ['N1','N2'], ['N2','N3'], ['N3','N4'], ['N4','N5'],
  ['N5','E0'], ['E0','E1'], ['E1','E2'], ['E2','EA1'],
  ['EA1','EA0'], ['EA0','S5'],
  ['S5','S4'], ['S4','S3'], ['S3','S2'], ['S2','S1'], ['S1','S0'],
  ['S0','WA0'], ['WA0','W3'], ['W3','W2'], ['W2','W1'], ['W1','N0'],
  ['EA1','EA2'], ['EA2','EA3'], ['EA3','ES3'], ['ES3','ES2'], ['ES2','ES1'], ['ES1','S5'],
  ['WA0','WA1'], ['WA1','WA2'], ['WA2','WA3'], ['WA3','WS3'], ['WS3','WS2'], ['WS2','WS1'], ['WS1','WA1']
];
const SV95_SPAN_COUNT = SV95_SPAN_PAIRS.length;

export function emitStreetNetwork3D(mb, plinthMb) {
  const start = mb.vertexCount;
  const steel = [.158,.174,.19], concrete = [.34,.35,.36], foot = [.21,.224,.24];
  const poles = [], spans = [];
  const idxById = new Map();
  const metre = SV95_METRE, height = 7.95*metre;
  for (const [tag, x, z, base, axis, side] of SV95_POLE_SPECS) {
    const alongX = axis === 'x';
    const cross = (offset,y) => alongX ? [x,y,z+side*offset] : [x+side*offset,y,z];
    const top = base+height;
    const poleStart = mb.vertexCount;
    const pole = (y,h,rTop,rBottom,col) =>
      mb.addCylinder(x,y+h/2,z,rTop,rBottom,h,'y',8,col,{heat:-16});
    pole(base-.05,height+.05,.028,.057,concrete);
    pole(base-.02,.31,.062,.077,foot);
    plinthMb.addCylinder(x,base+.135,z,.062,.077,.27,'y',8,foot,{heat:-16});
    const bar = (offset,y,len,h,w,col,opts={}) =>
      mb.addBox(...cross(offset,y),alongX?w:len,h,alongX?len:w,col,{heat:-16,...opts});
    bar(.052,top-.095,.30,.028,.031,steel);
    emitCableTube3D(mb,[cross(0,top-.215),cross(.17,top-.095)],.011,steel,.1,-16);
    const pin = cross(.165,top-.035);
    mb.addCylinder(pin[0],pin[1]-.024,pin[2],.022,.026,.068,'y',6,[.394,.397,.38],{heat:-16});
    // Short upward-swept arm, unlit lens and tapered aluminium hood.
    emitCableTube3D(mb,[cross(0,top-.53),cross(.18,top-.38),cross(.33,top-.35)],.014,steel,.1,-16);
    bar(.345,top-.357,.192,.054,.096,[.245,.259,.268],{
      botCol:[.39,.4,.405],taperTopX:.76,taperTopZ:.76
    });
    const id = poles.length;
    idxById.set(tag, id);
    poles.push({tag,x,z,base,pin,start:poleStart,end:mb.vertexCount});
  }
  for (const [tagA, tagB] of SV95_SPAN_PAIRS) {
    const a = idxById.get(tagA), b = idxById.get(tagB);
    if (a != null && b != null) spans.push([a, b]);
  }
  const spansStart = mb.vertexCount;
  for (const [a,b] of spans) {
    const p = poles[a].pin, q = poles[b].pin;
    const sag = Math.min(.62*metre,.016*Math.hypot(q[0]-p[0],q[2]-p[2]));
    const path = Array.from({length:8},(_,j)=>{
      const t=j/7;
      return [p[0]+(q[0]-p[0])*t,p[1]+(q[1]-p[1])*t-4*sag*t*(1-t),p[2]+(q[2]-p[2])*t];
    });
    emitCableTube3D(mb,path,.010*metre,[.265,.282,.304],.1,-16);
  }
  return {start,spansStart,dropsStart:mb.vertexCount,end:mb.vertexCount,metre,poles,spans};
}

// Keep both wall LODs and the first tangent of the SE curb beyond column 17 (`wx >= 36.0 m`),
// with `EAST_AVE_PO2_X = 37.76 m` creating a clear combat-side buffer (`36.45..37.15 m`) for anti-tank hedgehogs in front of PO-2.
export const EAST_PO2_X = 36.34;
export const EAST_AVE_PO2_X = 37.76;
const SE_TURN_X = 38.88;
const SE_BRANCH_WIDTH = 6.74;
const SOUTH_CURB_Z = 26.04, EAST_CURB_Z = 25.87;
export const SOUTH_RAIL_SPANS = [[-92, -10.22], [-5.38, 27.98], [30.02, EAST_AVE_PO2_X], [SE_TURN_X + SE_BRANCH_WIDTH + 1.65, 88]];

// Shared surface height evaluator for Bakhmut southern troop sidewalk (`y = 13`, `wy = 0.134m`) & northern PO-2 sidewalk (`y = 0`, `wy = 0.132m`)
// so soldier boots, mortars, UAV/EW tripods, HQ tent & sandbags sit 100% flush on top of concrete without sinking!
export function evalBakhmutSidewalkSurfaceY3D(wx, wz, mapW = 36, mapH = 28) {
  const s01 = (a, b, v) => {
    const t = v <= a ? 0 : (v >= b ? 1 : (v - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  // The main island starts beyond the last road cell. The outer sidewalks start at 25.87 m.
  //    - left crosswalk (`wx = -2.18 .. -0.14 m`),
  //    - right crosswalk (`x = 14`, `wx = 27.96 .. 30.04 m`),
  //    - bottom-right exit behind the east wall.
  if (wz >= 25.83 && wz <= mapH + 0.55) {
    const front = wx >= -0.18 && wx <= 28.00 ? SOUTH_CURB_Z : EAST_CURB_Z;
    const zK = s01(front - 0.04, front + 0.04, wz);
    let xK = 0;
    if (wx <= -2.14) {
      xK = 1 - s01(-2.22, -2.14, wx);
    } else if (wx >= -0.18 && wx <= 28.00) {
      xK = Math.min(s01(-0.18, -0.10, wx), 1 - s01(27.92, 28.00, wx));
    } else if (wx >= 30.00 && wx <= SE_TURN_X + 0.04) {
      xK = Math.min(s01(30.00, 30.08, wx), 1 - s01(SE_TURN_X - 0.04, SE_TURN_X + 0.04, wx));
    }
    if (zK * xK > 0.001) return 0.020 + 0.114 * (zK * xK);
  }
  // 2) Continuous northern PO-2 sidewalk (`wz = -0.56 .. +0.52 m`), broken cleanly at central forest gate (`wx = 15.84..20.16 m`) & side junctions.
  if (wz >= -0.60 && wz <= 0.56) {
    const zK = 1 - s01(0.48, 0.56, wz);
    let xK = 0;
    if (wx >= 0.12 && wx <= 15.88) {
      xK = Math.min(s01(0.12, 0.20, wx), 1 - s01(15.80, 15.88, wx));
    } else if (wx >= 20.12 && wx <= mapW + 0.38) {
      xK = Math.min(s01(20.12, 20.20, wx), 1 - s01(mapW + 0.30, mapW + 0.38, wx));
    }
    if (zK * xK > 0.001) return 0.020 + 0.112 * (zK * xK);
  }
  return 0.020;
}

// Emits playable-grid (`terrain:cleanStreets`, `walkableViolations === 0`) continuous BR-100 curbed concrete sidewalks:
//   1) Southern troop sidewalk (`y = 13`, `wz = 25.87..28.26m`, `wy = 0.134m`) with radiused BR-100 corners at crosswalks;
//   2) Northern PO-2 fence sidewalk (`y = 0`, `wz = -0.26..+0.52m`, `wy = 0.132m`) with radiused BR-100 corners at the central forest gate & flanks.
export function emitPlayableAvenueAndPo2Curbs3D(mb, noise) {
  const stone = [0.35, 0.366, 0.38], paving = [0.228, 0.235, 0.245];
  const shade = (col, k) => col.map((v) => v * k);
  const jointCol = shade(paving, 0.57);
  const patch = (x, z, w, d, h, col) => mb.addQuad([x, h, z], [x, h, z + d], [x + w, h, z + d], [x + w, h, z], col, 0.09, -14);

  const sweepCurb = (length, sample, topH = 0.140, lowFlush = false) => {
    let prev;
    const h1 = lowFlush ? 0.030 : topH - (topH < .08 ? .014 : .025);
    const h2 = lowFlush ? 0.042 : topH;
    const section = (s, k) => {
      const [x, z, nx, nz] = sample(s);
      const p = (r, h) => [x + nx * r, h, z + nz * r];
      const row = [p(0, 0.012), p(0, h1), p(0.025, h2), p(0.15, h2)];
      if (prev) {
        for (let j = 0; j < 3; j++) {
          const a = prev[j], b = row[j], c = row[j + 1], d = prev[j + 1];
          const normal = j === 0 ? [-nx, 0, -nz] : j === 1 ? [-nx * 0.707, 0.707, -nz * 0.707] : [0, 1, 0];
          const col = shade(stone, k * [0.51, 0.96, 0.86][j]);
          const forward = (b[2] - a[2]) * nx > (b[0] - a[0]) * nz;
          for (const v of forward ? [a, b, c, a, c, d] : [a, d, c, a, c, b]) mb.pushVertex(...v, ...normal, col, 0.1, -14);
        }
      }
      prev = row;
    };
    section(0, 1);
    const nSteps = Math.max(1, Math.ceil(length));
    for (let i = 0; i < nSteps; i++) {
      const s0 = (length * i) / nSteps;
      const end = (length * (i + 1)) / nSteps;
      const a = sample(s0), b = sample(end);
      if (Math.abs(a[2] - b[2]) > 1e-4 || Math.abs(a[3] - b[3]) > 1e-4) {
        for (let n = 1; n < 6; n++) section(s0 + (end - s0) * n / 6, 0.93);
      }
      section(Math.max(s0, end - 0.024), 0.86 + 0.14 * noise(i, Math.floor(length * 31), 419));
      section(end, 0.48);
    }
  };

  // Helper: straight-topped southern sidewalk island `[x0 .. x1] x [zFront .. zBack]` with smooth 12-segment circular BR-100 corners
  const emitSouthIsland = (x0, x1, zFront, zBack, rL, rR, seTangentSlope = 0) => {
    const h = 0.134;
    const ARC_SEGS = 12;
    const slp = seTangentSlope;
    const nLen = slp > 0 ? Math.hypot(1, slp) : 1;
    const thetaR = slp > 0 ? (Math.PI * 0.5 - Math.atan(slp)) : (Math.PI * 0.5);
    const czR = zFront + rR;
    const zEndR = slp > 0 ? (czR - rR * Math.cos(thetaR)) : (zFront + rR);
    const xEndR = slp > 0 ? (x1 - (zBack - zEndR) * slp) : x1;
    const cxR = slp > 0 ? (xEndR - rR * Math.sin(thetaR)) : (x1 - rR);

    const midX0 = x0 + rL;
    const midX1 = rR > 0 ? cxR : x1;
    if (midX1 > midX0) patch(midX0, zFront, midX1 - midX0, zBack - zFront, h, paving);
    if (rL > 0) {
      patch(x0, zFront + rL, rL, zBack - (zFront + rL), h, paving);
      const cx = x0 + rL, cz = zFront + rL;
      for (let k = 0; k < ARC_SEGS; k++) {
        const a0 = (k / ARC_SEGS) * (Math.PI * 0.5), a1 = ((k + 1) / ARC_SEGS) * (Math.PI * 0.5);
        const p0 = [cx - rL * Math.cos(a0), h - 0.0005, cz - rL * Math.sin(a0)];
        const p1 = [cx - rL * Math.cos(a1), h - 0.0005, cz - rL * Math.sin(a1)];
        mb.addTri([cx, h - 0.0005, cz], p1, p0, paving, 0.1, -14);
      }
      const sideD = zBack - (zFront + rL), arc = rL * Math.PI * 0.5;
      sweepCurb(sideD + arc, (s) => {
        if (s < sideD) return [x0, zBack - s, 1, 0];
        const t = Math.min(Math.PI * 0.5, (s - sideD) / rL);
        return [cx - rL * Math.cos(t), cz - rL * Math.sin(t), Math.cos(t), Math.sin(t)];
      }, 0.140);
    }
    if (midX1 > midX0) {
      sweepCurb(midX1 - midX0, (s) => [midX0 + s, zFront, 0, 1], 0.140);
    }
    if (rR > 0) {
      if (slp > 0) {
        // Tangent-matched 12-segment circular arc turning smoothly from Main Avenue (`+X`) directly into SE exit slope `(slp, 1)` (0° kink!)
        const fanOrigin = [cxR, h - 0.0005, zBack];
        for (let k = 0; k < ARC_SEGS; k++) {
          const a0 = (k / ARC_SEGS) * thetaR, a1 = ((k + 1) / ARC_SEGS) * thetaR;
          const p0 = [cxR + rR * Math.sin(a0), h - 0.0005, czR - rR * Math.cos(a0)];
          const p1 = [cxR + rR * Math.sin(a1), h - 0.0005, czR - rR * Math.cos(a1)];
          mb.addTri(fanOrigin, p1, p0, paving, 0.1, -14);
        }
        mb.addTri(fanOrigin, [x1, h - 0.0005, zBack], [xEndR, h - 0.0005, zEndR], paving, 0.1, -14);
        const arc = rR * thetaR;
        const diagLen = (zBack - zEndR) * nLen;
        sweepCurb(arc + diagLen, (s) => {
          if (s < arc) {
            const t = Math.min(thetaR, s / rR);
            return [cxR + rR * Math.sin(t), czR - rR * Math.cos(t), -Math.sin(t), Math.cos(t)];
          }
          const dz = (s - arc) / nLen;
          return [xEndR + dz * slp, zEndR + dz, -1 / nLen, slp / nLen];
        }, 0.140);
      } else {
        patch(x1 - rR, zFront + rR, rR, zBack - (zFront + rR), h, paving);
        const cx = x1 - rR, cz = zFront + rR;
        for (let k = 0; k < ARC_SEGS; k++) {
          const a0 = (k / ARC_SEGS) * (Math.PI * 0.5), a1 = ((k + 1) / ARC_SEGS) * (Math.PI * 0.5);
          const p0 = [cx + rR * Math.sin(a0), h - 0.0005, cz - rR * Math.cos(a0)];
          const p1 = [cx + rR * Math.sin(a1), h - 0.0005, cz - rR * Math.cos(a1)];
          mb.addTri([cx, h - 0.0005, cz], p1, p0, paving, 0.1, -14);
        }
        const arc = rR * Math.PI * 0.5, sideD = zBack - (zFront + rR);
        sweepCurb(arc + sideD, (s) => {
          if (s < arc) {
            const t = Math.min(Math.PI * 0.5, s / rR);
            return [cx + rR * Math.sin(t), cz - rR * Math.cos(t), -Math.sin(t), Math.cos(t)];
          }
          return [x1, zFront + rR + (s - arc), -1, 0];
        }, 0.140);
      }
    }
    for (let jx = Math.ceil(x0 + 0.6); jx < midX1 - 0.15; jx += 1.0) {
      patch(jx, zFront + 0.16, 0.018, zBack - zFront - 0.20, h + 0.0018, jointCol);
    }
    patch(x0 + 0.22, zFront + 1.15, Math.max(0.4, midX1 - x0 - 0.24), 0.018, h + 0.002, jointCol);
  };

  // 1) Southern Troop Sidewalk (`y = 13`):
  //    - Continuous main troop sidewalk (`wx = -0.14 .. 27.96 m, wz = 26.04 .. 28.04 m`) between left & right crosswalks
  //    - Right island spans the entire playable sidewalk before turning SE.
  //    - Low dropped flush BR-100 threshold sill at the bottom of the right crosswalk gate (`wx = 27.96 .. 30.04 m, wz = 28.04 m`)
  emitSouthIsland(-0.14, 27.96, SOUTH_CURB_Z, 28.04, 0.56, 0.56, 0);
  emitSouthIsland(30.04, SE_TURN_X, EAST_CURB_Z, 28.02, 0.52, 0.52, 0.42);
  sweepCurb(2.08, (s) => [27.96 + s, 28.04, 0, 1], 0.042, true);
  patch(-.14,28.04,28.10,.21,.134,paving);
  patch(30.04,28.02,8.84,.23,.134,paving);

  // 2) Northern PO-2 Sidewalk (`y = 0`, `wz = -0.26 .. +0.52 m`, `wy = 0.132 m`):
  //    - Left wing (`wx = 0.16 .. 15.84 m`) & Right wing up to the east wall, with radiused BR-100 corners
  //      framing the central 4.3 m entrance into the pine forest (`wx = 15.84 .. 20.16 m`) and the W/E side street junctions!
  const emitNorthPo2Wing = (x0, x1, rL, rR) => {
    const zBack = -0.26, zFront = 0.52, h = 0.132;
    const midX0 = x0 + rL, midX1 = x1 - rR;
    if (midX1 > midX0) patch(midX0, zBack, midX1 - midX0, zFront - zBack, h, paving);
    if (rL > 0) {
      patch(x0, zBack, rL, (zFront - rL) - zBack, h, paving);
      const cx = x0 + rL, cz = zFront - rL;
      for (let k = 0; k < 6; k++) {
        const a0 = (k / 6) * (Math.PI * 0.5), a1 = ((k + 1) / 6) * (Math.PI * 0.5);
        const p0 = [cx - rL * Math.cos(a0), h - 0.0005, cz + rL * Math.sin(a0)];
        const p1 = [cx - rL * Math.cos(a1), h - 0.0005, cz + rL * Math.sin(a1)];
        const cPt = [cx, h - 0.0005, cz];
        mb.addTri(cPt, p0, p1, paving, 0.1, -14);
      }
      const sideD = (zFront - rL) - zBack, arc = rL * Math.PI * 0.5;
      sweepCurb(sideD + arc, (s) => {
        if (s < sideD) return [x0, zBack + s, 1, 0];
        const t = Math.min(Math.PI * 0.5, (s - sideD) / rL);
        return [cx - rL * Math.cos(t), cz + rL * Math.sin(t), Math.cos(t), -Math.sin(t)];
      }, 0.138);
    }
    if (midX1 > midX0) {
      sweepCurb(midX1 - midX0, (s) => [midX0 + s, zFront, 0, -1], 0.138);
    }
    if (rR > 0) {
      patch(x1 - rR, zBack, rR, (zFront - rR) - zBack, h, paving);
      const cx = x1 - rR, cz = zFront - rR;
      for (let k = 0; k < 6; k++) {
        const a0 = (k / 6) * (Math.PI * 0.5), a1 = ((k + 1) / 6) * (Math.PI * 0.5);
        const p0 = [cx + rR * Math.sin(a0), h - 0.0005, cz + rR * Math.cos(a0)];
        const p1 = [cx + rR * Math.sin(a1), h - 0.0005, cz + rR * Math.cos(a1)];
        const cPt = [cx, h - 0.0005, cz];
        mb.addTri(cPt, p0, p1, paving, 0.1, -14);
      }
      const arc = rR * Math.PI * 0.5, sideD = (zFront - rR) - zBack;
      sweepCurb(arc + sideD, (s) => {
        if (s < arc) {
          const t = Math.min(Math.PI * 0.5, s / rR);
          return [cx + rR * Math.sin(t), cz + rR * Math.cos(t), -Math.sin(t), -Math.cos(t)];
        }
        return [x1, cz - (s - arc), -1, 0];
      }, 0.138);
    }
    for (let jx = Math.ceil(x0 + 0.5); jx < x1 - 0.35; jx += 1.0) {
      patch(jx, zBack + 0.04, 0.018, zFront - zBack - 0.18, h + 0.0018, jointCol);
    }
  };

  emitNorthPo2Wing(0.16, 15.84, 0.44, 0.48);
  emitNorthPo2Wing(20.16, EAST_PO2_X, 0.48, 0.44);
  // Dropped flush forest-gate entrance curb sill (`wx = 15.84 .. 20.16 m, wz = -0.18 m`)
  sweepCurb(4.32, (s) => [15.84 + s, -0.18, 0, -1], 0.038, true);

  // 3) Continuous Playable Residential Block BR-100 Sidewalk Collars (`wy = 0.044..0.056 m < 0.062 m` -> 0 move-plate Z-fighting, 0 blue-cyan strips!):
  //    Continuously guides sidewalks along Main Avenue & intra-quarter streets and closes smoothly around 10-segment circular corners
  //    strictly at intra-quarter asphalt driveways (`x = 0, 2, 6, 10, 14` and `y = 7`) without broken stubs or grey holes!
  const emitBlockSidewalkCollar = (bx0, bx1, bz0, bz1, wW, wE, wN, wS, openEast = false, doors = null) => {
    const hSw = 0.044, hCb = 0.056, rC = 0.38, SEGS_C = 10;
    const xOutW = bx0 - wW, xOutE = bx1 + wE;
    const zOutN = bz0 - wN, zOutS = bz1 + wS;
    // Flare only the last metre of the alley. Keep the roadway and
    // the paving on the same polyline through the BR-100 return.
    const flare = BAKHMUT_ROADS.alleyFlare;
    const west = bz1 === 20 && bx0 >= 14 ? xOutW-flare : xOutW;
    const east = bz1 === 20 && bx1 <= 28 ? xOutE+flare+(bx1===12 ? .08 : 0) : xOutE;
    const rNW = (wW > 0 && wN > 0) ? rC : 0;
    const rNE = (!openEast && wE > 0 && wN > 0) ? rC : 0;
    const rSE = (!openEast && wE > 0 && wS > 0) ? rC : 0;
    const rSW = (wW > 0 && wS > 0) ? rC : 0;

    // Divide the flush sidewalk surface itself. No overlapping lawn decals
    // or raised geometry on the adjacent movement cells.
    const garden = doors ? (wS>.5 ? .255 : .093) : -.04;
    if (doors) {
      emitPanelVerge(mb,'S',bz1-.48,xOutW+rSW,xOutE-rSE,hSw,doors,.48+garden);
      emitPanelVerge(mb,'N',bz0+.48,xOutW+rNW,xOutE-rNE,hSw,[],.573);
    }
    const rear = doors ? .093 : -.04;
    if (wS > 0) patch(west+rSW,bz1+garden,east-rSE-west-rSW,wS-garden,hSw,paving);
    if (wN > 0) patch(xOutW+rNW,zOutN,xOutE-rNE-xOutW-rNW,wN-rear,hSw,paving);
    if (wW > 0) patch(xOutW, zOutN + rNW, wW + 0.04, (zOutS - rSW) - (zOutN + rNW), hSw, paving);
    if (!openEast && wE > 0) patch(bx1 - 0.04, zOutN + rNE, wE + 0.04, (zOutS - rSE) - (zOutN + rNE), hSw, paving);

    // 10-segment circular sidewalk corner fans (SW, SE, NE, NW)
    const emitCornerFan = (cx, cz, sx, sz) => {
      // Fill only the gap between the arc and the straight paving strips.
      const innerX = sx<0 ? bx0 + .04 : bx1 - .04;
      const innerZ = sz<0 ? bz0 + rear : bz1 + garden;
      if ((innerX-cx)*sx<0 && (innerZ-cz)*sz<0) {
        patch(Math.min(cx,innerX),Math.min(cz,innerZ),Math.abs(cx-innerX),Math.abs(cz-innerZ),hSw,paving);
      }
      for (let k = 0; k < SEGS_C; k++) {
        const a0 = (k / SEGS_C) * (Math.PI * 0.5), a1 = ((k + 1) / SEGS_C) * (Math.PI * 0.5);
        const p0 = [cx + sx * rC * Math.cos(a0), hSw - 0.0003, cz + sz * rC * Math.sin(a0)];
        const p1 = [cx + sx * rC * Math.cos(a1), hSw - 0.0003, cz + sz * rC * Math.sin(a1)];
        if (sx * sz > 0) mb.addTri([cx, hSw - 0.0003, cz], p1, p0, paving, 0.09, -14);
        else mb.addTri([cx, hSw - 0.0003, cz], p0, p1, paving, 0.09, -14);
      }
    };
    if (rSW > 0) emitCornerFan(west + rSW, zOutS - rSW, -1,  1);
    if (rSE > 0) emitCornerFan(east - rSE, zOutS - rSE,  1,  1);
    if (rNE > 0) emitCornerFan(xOutE - rNE, zOutN + rNE,  1, -1);
    if (rNW > 0) emitCornerFan(xOutW + rNW, zOutN + rNW, -1, -1);

    // Transverse concrete slab joints every 1.2m
    if (wS > 0) {
      for (let jx=xOutW+.9; jx<xOutE-.5; jx+=1.2) patch(jx,bz1+garden,.016,wS-.12-garden,hSw+.0012,jointCol);
    }
    if (wN > 0) {
      for (let jx=xOutW+.9; jx<xOutE-.5; jx+=1.2) patch(jx,zOutN+.12,.016,wN-.12-rear,hSw+.0012,jointCol);
    }

    // Continuous swept low-profile BR-100 curb (`hCb = 0.056 m`) with 10-segment circular corner arcs
    // Use the same bevel and width across straight and curved stones.
    const sweepArc = (cx, cz, aStart, aDelta) => {
      const length = rC*Math.abs(aDelta);
      sweepCurb(length, s => {
        const a=aStart+aDelta*s/length, nx=Math.cos(a), nz=Math.sin(a);
        return [cx+rC*nx,cz+rC*nz,-nx,-nz];
      },hCb);
    };

    if (wS > 0 && (xOutE - rSE) > (xOutW + rSW)) {
      sweepCurb((east - rSE) - (west + rSW), (s) => [west + rSW + s, zOutS, 0, -1], hCb);
    }
    if (wN > 0 && (xOutE - rNE) > (xOutW + rNW)) {
      sweepCurb((xOutE - rNE) - (xOutW + rNW), (s) => [xOutE - rNE - s, zOutN, 0, 1], hCb);
    }
    const sideCurb = (x, corner, start, end, sign) => {
      if (end <= start) return;
      const straight = corner === x ? end : BAKHMUT_ROADS.alleyStripeEnd;
      sweepCurb(straight-start, s => [x,start+s,sign,0], hCb);
      if (corner === x) return;
      const turn = straight+.82;
      const a=[x,hSw,straight], b=[corner,hSw,turn], c=[x,hSw,turn];
      mb.addTri(a,sign>0 ? b : c,sign>0 ? c : b,paving,.09,-14);
      patch(Math.min(x,corner),turn,Math.abs(x-corner),end-turn,hSw,paving);
      sweepCurb(turn-straight, s => [x+(corner-x)*s/(turn-straight),straight+s,sign,0],hCb);
      sweepCurb(end-turn,s => [corner,turn+s,sign,0],hCb);
    };
    if (wW > 0) sideCurb(xOutW,west,zOutN+rNW,zOutS-rSW,1);
    if (!openEast && wE > 0) sideCurb(xOutE,east,zOutN+rNE,zOutS-rSE,-1);
    if (rSW > 0) sweepArc(west + rSW, zOutS - rSW, Math.PI, -Math.PI * 0.5);
    if (rSE > 0) sweepArc(east - rSE, zOutS - rSE, Math.PI * 0.5, -Math.PI * 0.5);
    if (rNE > 0) sweepArc(xOutE - rNE, zOutN + rNE, 0, -Math.PI * 0.5);
    if (rNW > 0) sweepArc(xOutW + rNW, zOutN + rNW, -Math.PI * 0.5, -Math.PI * 0.5);
  };

  // Row 1 (`gy = 8..9`): Main Avenue front (`wS = 0.64 m`), intra-quarter driveways (`wW/wE = 0.34 m`), rear lane (`wN = 0.34 m`)
  emitBlockSidewalkCollar(2,12,16,20,.34,.34,.34,.64,false,[2.5,6.5]);
  emitBlockSidewalkCollar(14,20,16,20,.34,.34,.34,.64,false,[17.5]);
  emitBlockSidewalkCollar(22,28,16,20,.34,.34,.34,.64,false,[25.5]);
  emitBlockSidewalkCollar(30.00, 36.06, 16.00, 20.00, 0.34, 0.00, 0.34, 0.65, true);  // east_front_ruin (`gx = 15..17`, joins eastern curb at 36.06!)

  // Row 2 (`gy = 4..6`): Intra-quarter street front (`wS = 0.34 m`), side passages (`0.34 m`), northern perimeter (`0.34 m`)
  emitBlockSidewalkCollar( 2.00,  4.00,  8.00, 14.00, 0.34, 0.30, 0.34, 0.34, false); // left 1x1 TP + spur (`gx = 1, gy = 4..6`)
  // Align the north kerb with the transformer block at z=7.66.
  emitBlockSidewalkCollar(6,12,10,14,.30,.34,2.34,.34,false,[8.5]);
  emitBlockSidewalkCollar(14,20,10,14,.34,.34,2.34,.34,false,[16.5]);
  emitBlockSidewalkCollar(22,28,10,14,.34,.34,2.34,.34,false,[24.5]);
  emitBlockSidewalkCollar(30,36.02,10,14,.34,0,2.34,.34,true);
}

// One circular bend, followed by its exact tangent. The road, kerbs, paint
// and forest clearance all sample the same centreline and eastward normal.
const NW_RADIUS = 24.6, NW_START_Z = 18.5, NW_GRADE = 1.84;
const NW_TURN = Math.atan(NW_GRADE);
const NW_END_Z = NW_START_Z - NW_RADIUS*Math.sin(NW_TURN);
const NW_END_X = -10.15 - NW_RADIUS*(1-Math.cos(NW_TURN));
function nwFrameAtZ(z) {
  if (z>=NW_START_Z) return [-10.15,z,1,0];
  if (z<=NW_END_Z) return [NW_END_X+NW_GRADE*(z-NW_END_Z),z,Math.cos(NW_TURN),-Math.sin(NW_TURN)];
  const nz=(z-NW_START_Z)/NW_RADIUS, nx=Math.sqrt(1-nz*nz);
  return [-10.15-NW_RADIUS*(1-nx),z,nx,nz];
}
function nwCenterXAtZ(z) { return nwFrameAtZ(z)[0]; }

function nwStations(fromZ) {
  const start = Math.asin(Math.max(0,(NW_START_Z-fromZ)/NW_RADIUS));
  const n = Math.ceil((NW_TURN-start)*32);
  const frames = [nwFrameAtZ(fromZ)];
  if (fromZ>NW_START_Z) frames.push(nwFrameAtZ(NW_START_Z));
  for (let i=1;i<n;i++) frames.push(nwFrameAtZ(NW_START_Z-NW_RADIUS*Math.sin(start+(NW_TURN-start)*i/n)));
  frames.push(nwFrameAtZ(NW_END_Z),nwFrameAtZ(tangentZ(WEST_LIMIT)));
  return frames;
}

// District roads are in world metres. Every short link terminates on
// another centreline, the NW tangent, or a through road at the fog boundary.
const WEST_LIMIT=-130, EAST_LIMIT=152, NORTH_LIMIT=-120, SOUTH_LIMIT=144;
const LANE_HALF=1.12, WALK_HALF=1.58;
const TREE_BASE_RADIUS=.175, TREE_SHOULDER=1.5;
const NW_WEST_LINKS=[-74,-63,-46,-38], NW_EAST_LINKS=[-55,-29.4];
const tangentZ = (x,offset=0) =>
  NW_END_Z+(x-NW_END_X-offset*Math.hypot(1,NW_GRADE))/NW_GRADE;
const avenueLinks=[70.5,86,97];
const districtDrives = [
  [18,NORTH_LIMIT,18,-.18],[-11,-50,-11,-12.6],[47,-50,47,-12.6],
  [-29.4,-12.6,85,-12.6], [18,-24.5,97,-24.5],
  [-55,-39,97,-39],[-55,-50,97,-50],
  [70.5,-50,70.5,20.65],[97,NORTH_LIMIT,97,20.65],
  [81.5,-39,81.5,-24.5],[85,-24.5,85,-12.6],
  [70.5,4.5,97,4.5],[86,4.5,86,20.65],
  [45.1,7.05,70.5,7.05],
  [-55,-25.6,-29.4,-25.6],
  [-33,-50,-33,-25.6],
  ...NW_EAST_LINKS.map(x=>[x,x===-55 ? -50 : -25.6,x,tangentZ(x,3.1)]),
  ...NW_WEST_LINKS.map(x=>[x,tangentZ(x,-3.1),x,15]),
  [-74,15,-38,15],[-74,0,-46,0]
];

// Distance from the nearest paved edge, including the side of each
// junction and the entire curved section (sampled like the render mesh).
const roadSegments = [
  ...districtDrives.map(d=>[...d,WALK_HALF]),
  [WEST_LIMIT,23.26,EAST_LIMIT,23.26,5.16],
  [-12.6,7.79,0,7.79,2.37],[0,4.09,40,4.09,3.57],
  [18,-3,18,0,2.62],[SE_TURN_X+SE_BRANCH_WIDTH/2,28.02,SE_TURN_X+SE_BRANCH_WIDTH/2+(SOUTH_LIMIT-28.02)*.42,SOUTH_LIMIT,4.86]
];
const nwRoadFrames=nwStations(20);
for(let i=1;i<nwRoadFrames.length;i++){
  const [x,z]=nwRoadFrames[i-1], [u,v]=nwRoadFrames[i];
  roadSegments.push([x,z,u,v,3.1+1.75]);
}
function roadClearance(x,z) {
  let min=Infinity;
  for (const [a,b,c,d,w] of roadSegments) {
    const dx=c-a,dz=d-b;
    const f=Math.max(0,Math.min(1,((x-a)*dx+(z-b)*dz)/(dx*dx+dz*dz)));
    min=Math.min(min,Math.hypot(x-a-f*dx,z-b-f*dz)-w);
  }
  return min;
}

// These surfaces share the avenue's actual material pass, atlas and normals.
// The existing nine-cell extensions end at x=-18 / 54 and z=28.26.
export const BAKHMUT_ROADS = {
  // Also opens the median and lane dashes around the painted bars.
  crossings:[-.92,13.18,21.08,34.70],
  northCrossings:[3,33],
  northAxis:(.52+7.66)/2,
  alleyCrossings:[13,21,29],
  alleyStripeEnd:18.80,
  alleyFlare:.275,
  alleyPostOffset:.68,
  alleyPostZ:19.98,
  sidewalkSurfaceY:.044,
  halfCrossing:.86,
  parkingLines:Array.from({length:6},(_,i)=>45.80+1.98*i),
  footpaths:[[-1.2,1.36,-1.2,4.54,.134], [58,5.4,66.9,5.4,.134], [51,27.13,61,27.13,.134]],
  nwFrameAtZ, nwEndZ: NW_END_Z, nwGrade: NW_GRADE,
  seX: SE_TURN_X+SE_BRANCH_WIDTH/2, seGrade:.42, seWidth:SE_BRANCH_WIDTH
};

// World-space kerb faces. The west row leads to the dropped sill between
// the two islands. The SE branch width is measured along X, not its normal.
export function bakhmutCrosswalks() {
  const {crossings, northCrossings, halfCrossing,
    seX, seGrade, seWidth} = BAKHMUT_ROADS;
  const seZ = 30.85;
  const across = (x,lo,hi,count) => ({x,z:(lo+hi)/2,angle:Math.PI/2,span:hi-lo,count});
  return [
    // Cross the carriageway only, stopping before the dropped western sill.
    ...crossings.map(x=>({
      ...across(x,20.65,x>30 ? EAST_CURB_Z : SOUTH_CURB_Z,8),
      // Match the narrower eastern crossing, centring the same eight bars.
      paintSpan:EAST_CURB_Z-20.65,
      length:x<0 ? 1.46 : 2*halfCrossing // clear the west hedgehogs
    })),
    ...northCrossings.map(x=>across(x,.52,7.66,11)),
    {x:-10.15,z:19.05,angle:0,span:6.2,count:10},
    {x:seX+(seZ-28.02)*seGrade,z:seZ,angle:-Math.atan(seGrade),
      span:seWidth/Math.hypot(1,seGrade),count:10}
  ].map(row=>{
    const length=row.length ?? halfCrossing*2;
    const thickness=.30, inset=.40;
    const span=row.paintSpan ?? row.span;
    const pitch=(span-2*inset-thickness)/(row.count-1);
    return {...row,length,thickness,pitch,start:inset-span/2};
  });
}

// Bake directly into the road albedo so the markings follow its depth,
// wear and mip levels without extra geometry or a decal pass.
export function paintBakhmutJunctions(ctx, noise) {
  const {northAxis,nwFrameAtZ,nwEndZ} = BAKHMUT_ROADS;
  const rows = bakhmutCrosswalks();
  const stripe = (x,z,w,h,i) => {
    ctx.fillStyle=['#979186','#8D887E','#9E988D','#928D82'][i%4];
    ctx.fillRect(x,z,w,h);
    ctx.fillStyle='rgba(58,56,53,.44)';
    for (let j=0;j<8;j++)
      ctx.fillRect(x+(w-.055)*noise(i,j,377),z+(h-.052)*noise(i,j,33),.055,.052);
  };
  for (const {x,z,angle,count,length,thickness,pitch,start} of rows) {
    ctx.save();
    ctx.translate(x,z);
    ctx.rotate(angle);
    for(let i=0;i<count;i++)
      stripe(start+i*pitch,-length/2,thickness,length,i);
    ctx.restore();
  }
  // One straight frontage. End each divider at the local kerb face,
  // shortening the eastern run without changing its angle or pitch.
  const frontZ=24.86, pitch=1.09, slope=.48;
  ctx.save();
  ctx.strokeStyle='rgba(158,152,141,.88)';
  ctx.lineWidth=.088;
  ctx.lineCap='butt';
  ctx.setLineDash([]);
  ctx.beginPath();
  for (const [left,bays,kerbZ] of [[5.65,5,SOUTH_CURB_Z],[14.74,4,SOUTH_CURB_Z],[30.65,2,EAST_CURB_Z]]) {
    ctx.moveTo(left,frontZ);
    ctx.lineTo(left+bays*pitch,frontZ);
    for (let i=0;i<=bays;i++) {
      const x=left+i*pitch;
      ctx.moveTo(x,frontZ);
      ctx.lineTo(x+slope*(kerbZ-frontZ),kerbZ);
    }
  }
  ctx.stroke();
  ctx.restore();
  // Leave the centre lines open through the crossings and the forest gate.
  const dashes=[5.7,8.8,11.9,15,21,24.1,27.2,30.3,36.5];
  for (const [i,x] of dashes.entries()) stripe(x-.725,northAxis-.0525,1.45,.105,60+i);
  const stroke = (points,w,dashes) => {
    ctx.strokeStyle='rgba(130,127,120,.87)';
    ctx.lineCap='butt';
    ctx.lineWidth=w;
    ctx.setLineDash(dashes);
    ctx.beginPath();
    for (const [x,z] of points) ctx.lineTo(x,z);
    ctx.stroke();
  };
  const se=rows[rows.length-1];
  ctx.save();
  ctx.translate(se.x,se.z);
  ctx.rotate(se.angle);
  stroke([[0,1.2],[0,34]],.098,[1.45,1.65]);
  ctx.restore();
  const curve=[];
  for (let i=0;i<=48;i++) curve.push(nwFrameAtZ(17.85+(nwEndZ-17.85)*i/48));
  curve.push(nwFrameAtZ(-20));
  stroke(curve,.098,[1.45,1.65]);
  stroke([[-8.2,7.78],[-.25,7.78]],.096,[1.15,1.35]);
  return {northMarkingCount:dashes.length,sideStreetMouthZebraCount:rows.length};
}

// Low broken slabs in two or three clusters at the lip. Fine aggregate is
// part of the inner polar mesh, so no chips scatter onto the open roadway.
export function emitRoadDetails3D(mb, craters, manholes, radiusAt, noise, recordRim) {
  const metal = [.122,.120,.116], oxide = [.070,.068,.065], iron = [.214,.212,.206];
  let fragments = 0;
  const clampChunkXZ = (cr, px, pz) => {
    let x = px, z = pz;
    if (cr.cz >= 20.0) {
      z = Math.max(20.80, Math.min(25.68, z));
    } else if (cr.cz >= 8.0) {
      const halfRoad = (cr.gy === 7 && cr.gx === 10) ? 0.56 : 0.54;
      x = Math.max(cr.cx - halfRoad, Math.min(cr.cx + halfRoad, x));
      z = Math.max(8.15, Math.min(19.55, z));
    } else {
      z = Math.max(0.82, Math.min(7.38, z));
    }
    return [x, z];
  };

  for (const [i, cr] of craters.entries()) {
    const surfYAt = typeof cr.evalY === 'function' ? cr.evalY : () => 0.0135;
    const nSectors = 2 + (i % 2); // 2..3 directional ejecta sectors (never uniform 360 deg!)
    const baseBlastDir = Number.isFinite(cr.blastDir) ? cr.blastDir : (Math.PI * 2 * noise(i, 3, 601));
    const sectorDirs = [
      baseBlastDir,
      baseBlastDir + 1.95 + (noise(i, 7, 607) - 0.5) * 0.55,
      baseBlastDir - 1.82 + (noise(i, 11, 613) - 0.5) * 0.52
    ];
    // Stagger neighboring fragments along the broken contour. Each slab has a
    // weathered top and a narrow fresh face on the side exposed by the blast.
    const count = 7 + (i % 5);
    for (let w = 0; w < count; w++) {
      const rand = (s) => noise(i * 97 + w, s, 877);
      const cluster = w % nSectors;
      const index = Math.floor(w / nSectors);
      const groupSize = Math.ceil((count - cluster) / nSectors);
      const spacing = Math.min(0.40, 0.22 / cr.rad);
      const a = sectorDirs[cluster] + (index - (groupSize - 1) * 0.5 + 0.28 * (rand(1) - 0.5)) * spacing;
      const r = radiusAt(cr, a) * (1.01 + rand(2) * 0.10);
      const length = 0.18 + 0.18 * rand(3) * Math.min(1, cr.rad);
      const width = length * (0.42 + 0.21 * rand(4));
      const lift = 0.028 + 0.024 * rand(5);
      const ca = Math.cos(a), sa = Math.sin(a);
      const makePoint = (along, across, rise) => {
        const d = r + across * width, t = along * length;
        const [x, z] = clampChunkXZ(cr, cr.cx + ca * d - sa * t, cr.cz + sa * d + ca * t);
        const edge = Math.min(Math.abs(x - 2 * Math.round(x / 2)), Math.abs(z - 2 * Math.round(z / 2)));
        const y = surfYAt(x, z);
        const height = Math.min(lift * rise, edge < 0.25 ? 0.024 : lift);
        const top = [x, Math.min(0.0635, y + height), z];
        recordRim?.(top);
        return top;
      };
      const a0 = makePoint(-0.50, -0.28, 0.71);
      const a1 = makePoint(0.36 + 0.14 * rand(6), -0.44, 1);
      const a2 = makePoint(0.50, 0.32, 0.52);
      const a3 = makePoint(-0.24 - 0.23 * rand(7), 0.56, 0.28);
      const top = shadeCol([0.122, 0.108, 0.096], 0.88 + 0.20 * rand(8));
      const face = shadeCol([0.244, 0.216, 0.186], 0.92 + 0.14 * rand(9));
      mb.addTri(a0, a1, a2, top, 0.07, -17);
      mb.addTri(a0, a2, a3, shadeCol(top, 0.91), 0.07, -17);
      const corners = [a0, a1, a2, a3];
      for (let s = 0; s < 4; s++) {
        const p = corners[s], q = corners[(s + 1) % 4];
        const bp = [p[0], surfYAt(p[0], p[2]) - 0.018, p[2]];
        const bq = [q[0], surfYAt(q[0], q[2]) - 0.018, q[2]];
        const color = s === 0 ? face : shadeCol(face, 0.76);
        mb.addTri(p, bp, q, color, 0.04, -17);
        mb.addTri(bp, bq, q, color, 0.04, -17);
      }
      fragments++;
    }
  }
  for (const {cx,cz} of manholes) {
    // 660 mm cover with a recessed joint and raised concentric casting.
    const at=(r,h,k)=>[cx+r*Math.cos(k*Math.PI/16),.015+h,cz+r*Math.sin(k*Math.PI/16)];
    const bands=[[.33,0,oxide],[.324,.004,iron],[.29,.004,metal],[.28,.002,oxide],
                 [.269,.005,iron],[.245,.005,metal],[.238,.003,oxide],[.106,.003,metal],
                 [.097,.006,iron],[.081,.006,metal],[.074,.003,oxide]];
    for(let k=0;k<32;k++) {
      for(let j=1;j<bands.length;j++) {
        const [r,h]=bands[j-1], [s,y,col]=bands[j];
        mb.addQuad(at(r,h,k),at(s,y,k),at(s,y,k+1),at(r,h,k+1),col,.35,-17);
      }
      mb.addTri(at(0,.003,k),at(.074,.003,k+1),at(.074,.003,k),metal,.21,-17);
      if (!(k%2)) mb.addQuad(at(.229,.006,k),at(.119,.006,k),at(.119,.006,k+.45),at(.229,.006,k+.25),iron,.31,-17);
    }
  }
  // Cast gutter grates, just clear of the foot of the BR-100.
  for (const [x,z] of [[2.83,20.91],[11.68,20.91],[22.38,20.91],[31.28,20.91],
                        [5.4,25.8],[26.8,25.8],[4.45,.74],[31.55,.74],[8.2,7.44],[27,7.44]]) {
    const box=(dx,dz,w,d,y,col)=>mb.addBox(x+dx,y,z+dz,w,.006,d,col,{noBottom:true,spec:.22,heat:-17});
    box(0,0,.54,.29,.018,oxide);
    for (const side of [-1,1]) box(0,side*.132,.54,.026,.024,metal);
    for (let k=-5;k<=5;k++) box(k*.051,0,.022,.236,.024,k%2 ? metal : iron);
  }
  return fragments;
}

export function emitAvenueApproaches3D(mb) {
  const road = [.5,.5,.5];
  const slab = (a,b,c,d) => mb.addQuad(a,b,c,d,road,.22,.08);
  const flat = (l,r,t,b,y) => slab([l,y,t],[l,y,b],[r,y,b],[r,y,t]);
  flat(WEST_LIMIT,-18,20.65,25.87,.015);
  flat(54,EAST_LIMIT,20.65,25.87,.015);
  flat(36.26,39.65,.52,7.66,.015);
  // Side street into x=0. Weld flush at y=0.015 on the boundary of the playable mesh.
  slab([-12.6,.018,5.42],[-12.6,.018,10.16],[-.26,.015,10.16],[-.26,.015,5.42]);
  const stations = nwRoadFrames;
  const at = ([x,z,nx,nz],u) => [x+nx*u,z>=20 ? .015 : .0185,z+nz*u];
  for (let i=1; i<stations.length; i++) {
    const a=stations[i-1], b=stations[i];
    // Only the mouth flares into the rounded BR-100 kerbs.
    const r=i===1 ? 4.02 : 3.12;
    slab(at(a,-r),at(a,r),at(b,3.12),at(b,-3.12));
  }
  const se = (z,u) => [SE_TURN_X+(z-28.02)*BAKHMUT_ROADS.seGrade+u,z<=28.65 ? .015 : .018,z];
  slab(se(28.26,-.04),se(29.2,-.04),se(29.2,SE_BRANCH_WIDTH+.04),se(28.26,SE_BRANCH_WIDTH+.04));
  slab(se(29.2,-.04),se(SOUTH_LIMIT,-.04),se(SOUTH_LIMIT,SE_BRANCH_WIDTH+.04),se(29.2,SE_BRANCH_WIDTH+.04));
  // Fill behind the fillet until its circular edge meets the straight kerb.
  slab(se(28.26,SE_BRANCH_WIDTH),se(28.62,SE_BRANCH_WIDTH),se(28.62,SE_BRANCH_WIDTH+2),se(28.26,SE_BRANCH_WIDTH+2));
}

// Bakhmut, metres in world space. All ribbons are open underneath.
export function emitSouthStreetscape3D(mb, grid, noise) {
  const stone = [.323,.318,.305], paving = [.210,.206,.197];
  const shade = (col,k) => col.map(v => v*k);
  const patch = (x,z,w,d,h,col) => mb.addQuad([x,h,z],[x,h,z+d],[x+w,h,z+d],[x+w,h,z],col,0.09,-14);
  // BR-100 profile swept along the outer edge. The last 24 mm darken into each joint.
  function curb(length, sample, buriedFace = false) {
    let prev;
    const section = (s,k) => {
      const [x,z,nx,nz] = sample(s);
      const p = (r,h) => [x + nx*r,h,z + nz*r];
      const row = [p(0,0.012),p(0,0.115),p(0.025,0.14),p(0.15,0.14)];
      if (prev) {
        for (let j=buriedFace ? 1 : 0;j<3;j++) {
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
  const tacticalLawnCol = [.092,.134,.07];

  // Continuous south sidewalk below the left crossing (`wx = -130 .. -2.18 m, wz = 25.87 .. 28.42 m`, `2.55 m` wide with smooth 10-seg BR-100 crosswalk corner!).
  {
    const rSwL = 0.46, cxSwL = -2.18 - rSwL, czSwL = 25.87 + rSwL;
    patch(WEST_LIMIT, 25.87, cxSwL - (WEST_LIMIT), 2.55, 0.134, paving);
    patch(cxSwL, czSwL, rSwL, 28.42 - czSwL, 0.134, paving);
    for (let k = 0; k < 10; k++) {
      const a0 = (k / 10) * (Math.PI * 0.5), a1 = ((k + 1) / 10) * (Math.PI * 0.5);
      const p0 = [cxSwL + rSwL * Math.sin(a0), 0.1338, czSwL - rSwL * Math.cos(a0)];
      const p1 = [cxSwL + rSwL * Math.sin(a1), 0.1338, czSwL - rSwL * Math.cos(a1)];
      mb.addTri([cxSwL, 0.1338, czSwL], p1, p0, paving, 0.09, -14);
    }
    const strLen = cxSwL - (WEST_LIMIT), arcLen = rSwL * Math.PI * 0.5, sideLen = 28.38 - czSwL;
    curb(strLen + arcLen + sideLen, (s) => {
      if (s < strLen) return [WEST_LIMIT + s, 25.87, 0, 1];
      if (s < strLen + arcLen) {
        const t = Math.min(Math.PI * 0.5, (s - strLen) / rSwL);
        return [cxSwL + rSwL * Math.sin(t), czSwL - rSwL * Math.cos(t), -Math.sin(t), Math.cos(t)];
      }
      return [-2.18, czSwL + (s - strLen - arcLen), -1, 0];
    });
    // Low dropped flush BR-100 threshold sill at the bottom of the left crosswalk (`wx = -2.18 .. -0.14 m, wz = 28.04 m`)
    patch(-2.18, 28.02, 2.04, 0.40, 0.036, paving);
    for (let x = -92; x < -2.6; x += 1.5) patch(x, 26.03, 0.018, 2.35, 0.136, shade(paving, 0.56));
    patch(WEST_LIMIT, 27.05, -WEST_LIMIT-2.6, 0.018, 0.137, shade(paving, 0.6));
    // Grounded concrete sidewalk bay pocket (`wx = -10.24 .. -5.36 m, wz = 28.40 .. 29.08 m`) for the southern bus shelter
    mb.addBox(-7.80, 0.062, 28.74, 4.88, 0.144, 0.70, paving, {
      topCol: paving, sideCol: shade(stone, 0.68), noBottom: true, spec: 0.09, heat: -14
    });
  }
  // Rear apron tie-ins (`wz >= 28.02 m` south fence & `wz < -0.25 m` PO-2 fence, strictly outside `0..36 x 0..27.8` so 0 walkableViolations!)
  patch(-0.14, 28.02, 28.10, 0.44, 0.134, paving);
  patch(30.04, 28.02, EAST_AVE_PO2_X - 30.04, 0.44, 0.134, paving);
  patch(0.16, -0.58, 15.68, 0.34, 0.132, paving);
  patch(20.16, -0.58, 15.68, 0.34, 0.132, paving);
  // The through road now meets the dropped sill at the central gate.

  // The carriageways and all thermoplastic lines are baked in cleanStreets.
  const swJointL = shade(paving, 0.57);
  const nwHalfW = 3.10;
  // Split the straight tangent at driveway mouths on both sides. Offset
  // both ends in Z so the kerb and the joining pavement share vertices.
  for (const side of [-1,1]) {
    const inner=side*nwHalfW, outer=inner+side*(side<0 ? 1.75 : 1.32);
    const nx=Math.cos(NW_TURN), nz=-Math.sin(NW_TURN);
    const links=side<0 ? NW_WEST_LINKS : NW_EAST_LINKS;
    let left=WEST_LIMIT;
    const strip=(right,last)=>{
      const p=(x,u)=>[last && x===right ? NW_END_X+nx*u : x,.1335,
        last && x===right ? NW_END_Z+nz*u : tangentZ(x,u)];
      const a=p(left,inner), b=p(right,inner), c=p(right,outer), d=p(left,outer);
      if(side<0) mb.addQuad(a,d,c,b,shade(paving,.9),.09,-14);
      else mb.addQuad(a,b,c,d,shade(paving,.88),.09,-14);
      curb((right-left)/(-nz),s=>[left-s*nz,tangentZ(left-s*nz,inner),side*nx,side*nz]);
    };
    for (const x of links) {
      strip(x-LANE_HALF,false);
      left=x+LANE_HALF;
    }
    strip(NW_END_X+nx*inner,true);
  }

  // Western T-junction corner (`rW = 2.15 m`, 12 circular arc segments!) + ONE continuous smooth outer sidewalk & BR-100 curb along the NW curve!
  {
    const rW = 2.15, ARC_W = 12;
    const xCurbW0 = nwCenterXAtZ(20.65 - rW) - nwHalfW; // ~ -13.258 m at z = 18.50 m
    const cxW = xCurbW0 - rW, czW = 20.65 - rW;         // (-15.408, 18.50)
    const westSwCol = shade(paving, 0.90);
    // Western avenue northern sidewalk (`wx = WEST_LIMIT .. cxW, wz = 18.65 .. 20.65 m`)
    patch(WEST_LIMIT, 18.65, cxW - (WEST_LIMIT), 2.00, 0.134, westSwCol);
    // Fill behind the 12-segment circular corner fan (`[cxW - 0.05 .. cxW] x [czW .. 18.65]`)
    if (18.65 > czW) patch(WEST_LIMIT, czW, cxW - (WEST_LIMIT), 18.65 - czW, 0.134, westSwCol);
    for (let k = 0; k < ARC_W; k++) {
      const a0 = (k / ARC_W) * (Math.PI * 0.5), a1 = ((k + 1) / ARC_W) * (Math.PI * 0.5);
      const p0 = [cxW + rW * Math.sin(a0), 0.1338, czW + rW * Math.cos(a0)];
      const p1 = [cxW + rW * Math.sin(a1), 0.1338, czW + rW * Math.cos(a1)];
      mb.addTri([cxW, 0.1338, czW], p0, p1, westSwCol, 0.09, -14);
    }
    // Smoothly curved 1.75 m outer sidewalk ribbon along the NW diagonal street (starts at `z = czW = 18.50 m`, keeping `wx >= -15.05` at `wz = 9 m`!)
    const nwSwPts = nwStations(czW).slice(0,-1);
    const nwSwNorms = nwSwPts.map(([, ,nx,nz]) => [nx,nz]);
    for (let k = 0; k < nwSwPts.length - 1; k++) {
      const [x0, z0] = nwSwPts[k], [x1, z1] = nwSwPts[k + 1];
      const [nx0, nz0] = nwSwNorms[k], [nx1, nz1] = nwSwNorms[k + 1];
      const i0 = -nwHalfW, o0 = -nwHalfW - 1.75;
      mb.addQuad(
        [x0 + nx0 * o0, 0.1335, z0 + nz0 * o0],
        [x0 + nx0 * i0, 0.1335, z0 + nz0 * i0],
        [x1 + nx1 * i0, 0.1335, z1 + nz1 * i0],
        [x1 + nx1 * o0, 0.1335, z1 + nz1 * o0],
        westSwCol, 0.09, -14
      );
      // Gravel shoulder covers the apron beyond the bend, below the sidewalk.
      const verge = (x,z,nx,nz,d) => [x+nx*d,.020,z+nz*d];
      mb.addQuad(verge(x0,z0,nx0,nz0,o0-.8), verge(x0,z0,nx0,nz0,o0),
        verge(x1,z1,nx1,nz1,o0), verge(x1,z1,nx1,nz1,o0-.8), [.092,.083,.068], .03,-14);
    }
    // Single unbroken BR-100 curb sweeping from `WEST_LIMIT` around the 12-segment circular corner and up the smooth NW curve!
    const swCurveCum = [0];
    for (let k = 0; k < nwSwPts.length - 1; k++) {
      const [x0, z0] = nwSwPts[k], [x1, z1] = nwSwPts[k + 1];
      const [nx0, nz0] = nwSwNorms[k], [nx1, nz1] = nwSwNorms[k + 1];
      const ax = x0 - nx0 * nwHalfW, az = z0 - nz0 * nwHalfW;
      const bx = x1 - nx1 * nwHalfW, bz = z1 - nz1 * nwHalfW;
      swCurveCum.push(swCurveCum[k] + Math.hypot(bx - ax, bz - az));
    }
    const straightW = cxW - (WEST_LIMIT), arcW = rW * Math.PI * 0.5, totalNwCurb = swCurveCum[swCurveCum.length - 1];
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
      const [x0, z0] = nwSwPts[seg], [x1, z1] = nwSwPts[seg + 1];
      const [nx0, nz0] = nwSwNorms[seg], [nx1, nz1] = nwSwNorms[seg + 1];
      const nx = nx0 + (nx1 - nx0) * f, nz = nz0 + (nz1 - nz0) * f;
      const nl = Math.hypot(nx, nz) || 1;
      const unx = nx / nl, unz = nz / nl;
      const cx = x0 + (x1 - x0) * f - unx * nwHalfW;
      const cz = z0 + (z1 - z0) * f - unz * nwHalfW;
      return [cx, cz, -unx, -unz];
    });
    for (let x = -92; x <= -16; x += 2.0) patch(x, 18.72, 0.018, 1.84, 0.1355, swJointL);
  }

  // Closed 4-Corner Lower-Left Bus-Stop Island (`z = 10.16 .. 20.65 m`, `x = xE(z) .. -0.04 m`) &
  // Tangent-Continuous Upper-Left `СЗ-дом` Island (`z = -18.0 .. 5.42 m`) flanking the open Side-Street Connector (`z = 5.42 .. 10.16 m`)!
  // Every eastern edge follows the true curved `nwCenterXAtZ(z) + nx*nwHalfW` profile with 10..12-segment circular tangent BR-100 arcs (ZERO wedges, ZERO blocked street mouths!).
  {
    // Exact C1-tangent circular fillets onto the curved eastern edge of the NW street (`zCurveTop = 11.40`, `zCurveBot = 19.00`):
    const [, , nxt, nzt] = nwFrameAtZ(11.40);
    const xEt = nwCenterXAtZ(11.40) + nxt * nwHalfW, zEt = 11.40 + nzt * nwHalfW;
    const rSS = (zEt - 10.16) / Math.max(0.2, 1.0 - nzt);
    const cxSS = xEt + rSS * nxt, czSS = 10.16 + rSS;
    const angSS = Math.atan2(nxt, nzt); // sweeps t = 0 (`[cxSS, 10.16]`, normal `[0, +1]`) -> angSS (`[xEt, zEt]`, normal `[nxt, nzt]`)

    const [, , nxb, nzb] = nwFrameAtZ(19.00);
    const xEb = nwCenterXAtZ(19.00) + nxb * nwHalfW, zEb = 19.00 + nzb * nwHalfW;
    const rE = (20.65 - zEb) / Math.max(0.2, 1.0 + nzb);
    const cxE = xEb + rE * nxb, czE = 20.65 - rE;
    const angE = Math.atan2(nxb, -nzb); // sweeps u = angE (`[xEb, zEb]`, normal `[nxb, nzb]`) -> 0 (`[cxE, 20.65]`, normal `[0, -1]`)

    const rB = 0.48, cxB = -0.04 - rB, czB = 20.65 - rB;
    const rNEb = 0.44, cxNEb = -0.04 - rNEb, czNEb = 10.16 + rNEb;

    // Sample curved eastern curb points between `zParam = 11.40` and `19.00`
    const N_EC = 10;
    const eCurbPts = [];
    for (let i = 0; i <= N_EC; i++) {
      const zp = 11.40 + (7.60 * i) / N_EC;
      const [xc, , nx, nz] = nwFrameAtZ(zp);
      eCurbPts.push([xc + nx * nwHalfW, zp + nz * nwHalfW, nx, nz]);
    }

    // Continuous concrete sidewalk fill across the entire closed lower-left bus-stop island (curved west ribbon + central/east body + 4 circular fans)
    for (let i = 0; i < N_EC; i++) {
      const [xa, za] = eCurbPts[i], [xb, zb] = eCurbPts[i + 1];
      mb.addQuad([xa, 0.1338, za], [xb, 0.1338, zb], [-2.18, 0.1338, zb], [-2.18, 0.1338, za], paving, 0.09, -14);
    }
    patch(cxSS, 10.16, cxNEb - cxSS, czSS - 10.16 + 0.35, 0.1338, paving);
    mb.addTri([cxSS, 0.1338, czSS], [xEt, 0.1338, zEt], [-2.18, 0.1338, zEt], paving, 0.09, -14);
    mb.addTri([cxSS, 0.1338, czSS], [-2.18, 0.1338, zEt], [-2.18, 0.1338, czSS], paving, 0.09, -14);
    patch(cxE, czE - 0.15, cxB - cxE, 20.65 - (czE - 0.15), 0.134, paving);
    mb.addTri([cxE, 0.1338, czE], [xEb, 0.1338, zEb], [cxE, 0.1338, zEb], paving, 0.09, -14);
    patch(-2.22, czNEb, 2.18, czB - czNEb, 0.1336, paving);

    for (let k = 0; k < 12; k++) {
      const f0 = k / 12, f1 = (k + 1) / 12;
      // SW T-junction circular fan (`cxE, czE`)
      const u0 = angE * (1 - f0), u1 = angE * (1 - f1);
      mb.addTri([cxE, 0.1339, czE],
        [cxE - rE * Math.sin(u0), 0.1339, czE + rE * Math.cos(u0)],
        [cxE - rE * Math.sin(u1), 0.1339, czE + rE * Math.cos(u1)], paving, 0.09, -14);
      // NW side-street mouth circular fan (`cxSS, czSS`)
      const t0 = angSS * f0, t1 = angSS * f1;
      mb.addTri([cxSS, 0.1339, czSS],
        [cxSS - rSS * Math.sin(t0), 0.1339, czSS - rSS * Math.cos(t0)],
        [cxSS - rSS * Math.sin(t1), 0.1339, czSS - rSS * Math.cos(t1)], paving, 0.09, -14);
      // SE bus-stop / crosswalk circular fan (`cxB, czB`)
      const a0 = f0 * (Math.PI * 0.5), a1 = f1 * (Math.PI * 0.5);
      mb.addTri([cxB, 0.1339, czB],
        [cxB + rB * Math.sin(a0), 0.1339, czB + rB * Math.cos(a0)],
        [cxB + rB * Math.sin(a1), 0.1339, czB + rB * Math.cos(a1)], paving, 0.09, -14);
      // NE side-street mouth circular fan (`cxNEb, czNEb`)
      mb.addTri([cxNEb, 0.1339, czNEb],
        [cxNEb + rNEb * Math.cos(a0), 0.1339, czNEb - rNEb * Math.sin(a0)],
        [cxNEb + rNEb * Math.cos(a1), 0.1339, czNEb - rNEb * Math.sin(a1)], paving, 0.09, -14);
    }

    // Closed 360-degree unbroken BR-100 curb loop around the entire lower-left bus-stop island!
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
    const s1 = lenTop, s2 = s1 + lenArcSS, s3 = s2 + lenWestCurve, s4 = s3 + lenArcE;
    const s5 = s4 + lenBot, s6 = s5 + lenArcB, s7 = s6 + lenEast, s8 = s7 + lenArcNEb;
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
        const A = eCurbPts[seg], B = eCurbPts[seg + 1];
        const nx = A[2] + (B[2] - A[2]) * f, nz = A[3] + (B[3] - A[3]) * f;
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

    for (let pz = 11.2; pz <= 19.8; pz += 1.15) patch(-2.16, pz, 2.04, 0.018, 0.1355, swJointL);
    for (let jx = -12.0; jx <= -2.4; jx += 1.45) patch(jx, 19.72, 0.018, 0.80, 0.1355, swJointL);
    patch(-1.14, 10.45, 0.018, 9.95, 0.1355, swJointL);
  }

  // Upper-Left `СЗ-дом` Island (`z = -18.0 .. 5.42 m`) & Unified Open Side-Street Connector (`z = 5.42 .. 10.16 m`)
  {
    const rTop = 0.44, cxT = -0.04 - rTop, czT = 0.52 + rTop;
    const rSEu = 0.48, cxSEu = -0.04 - rSEu, czSEu = 5.42 - rSEu;
    const [, , nxu, nzu] = nwFrameAtZ(5.85);
    const xEu = nwCenterXAtZ(5.85) + nxu * nwHalfW, zEu = 5.85 + nzu * nwHalfW;
    const rSWu = (5.42 - zEu) / Math.max(0.2, 1.0 + nzu);
    const cxSWu = xEu + rSWu * nxu, czSWu = 5.42 - rSWu;
    const angSWu = Math.atan2(nxu, -nzu);

    const uCurbPts = nwStations(5.85).slice(0,-1).map(([x,z,nx,nz]) =>
      [x + nx*nwHalfW, z + nz*nwHalfW, nx, nz]);
    const N_UNW = uCurbPts.length-1;
    const uSwCol = shade(paving, 0.88);
    // Keep curved eastern sidewalk along NW street to a crisp `1.32 m` strip (`0` grey concrete flood under the NW pine pocket!)
    for (let i = 0; i < N_UNW; i++) {
      const [xa, za, nxa, nza] = uCurbPts[i], [xb, zb, nxb, nzb] = uCurbPts[i + 1];
      const wSw = 1.32;
      mb.addQuad(
        [xa, 0.1336, za],
        [xa + nxa * wSw, 0.1336, za + nza * wSw],
        [xb + nxb * wSw, 0.1336, zb + nzb * wSw],
        [xb, 0.1336, zb],
        uSwCol, 0.09, -14
      );
    }
    patch(-7.75, -9.45, 0.78, 14.10, 0.1335, uSwCol);
    patch(-7.75,-9.65,5.43,.65,.134,uSwCol);
    // The two lawn strips end at x=-2.38 and z=5.02. Split the return
    // along both boundaries so the two materials have no shared area.
    // Join the inner edge of the curved ribbon to the house walk.
    const innerX=xEu+nxu*1.32, innerZ=zEu+nzu*1.32;
    mb.addQuad([innerX,.1337,innerZ],[xEu,.1337,zEu],[cxSWu,.1337,zEu],
      [cxSWu,.1337,czSWu-.15],uSwCol,.09,-14);
    patch(cxSWu,czSWu-.15,-7.75-cxSWu,5.57-czSWu,.1338,uSwCol);
    patch(-7.75,4.65,.75,.37,.134,uSwCol);
    patch(-3.2,4.6,.82,.42,.134,uSwCol);
    patch(-7.75,5.02,cxSEu+7.75,.4,.134,uSwCol);
    patch(-2.38,4.94,cxSEu+2.38,.08,.134,paving);
    mb.addTri([cxSWu, 0.1338, czSWu], [xEu, 0.1338, zEu], [cxSWu, 0.1338, zEu], uSwCol, 0.09, -14);
    patch(-2.38, 0.52, (-0.04) - (-2.38) - rTop, 5.42 - 0.52 - rSEu, 0.1336, paving);
    patch(-2.38, czT, 2.34, czSEu - czT, 0.1336, paving);
    patch(-2.38,-9.58,.06,10.15,.1345,paving);

    for (let k = 0; k < 10; k++) {
      const f0 = k / 10, f1 = (k + 1) / 10;
      const a0 = f0 * (Math.PI * 0.5), a1 = f1 * (Math.PI * 0.5);
      // NE PO-2 corner (`cxT, czT`)
      mb.addTri([cxT, 0.1338, czT],
        [cxT + rTop * Math.cos(a0), 0.1338, czT - rTop * Math.sin(a0)],
        [cxT + rTop * Math.cos(a1), 0.1338, czT - rTop * Math.sin(a1)], paving, 0.09, -14);
      // SE side-street mouth corner (`cxSEu, czSEu`)
      mb.addTri([cxSEu, 0.1338, czSEu],
        [cxSEu + rSEu * Math.cos(a1), 0.1338, czSEu + rSEu * Math.sin(a1)],
        [cxSEu + rSEu * Math.cos(a0), 0.1338, czSEu + rSEu * Math.sin(a0)], paving, 0.09, -14);
      // SW side-street / NW-road tangent corner (`cxSWu, czSWu`)
      const u0 = angSWu * f0, u1 = angSWu * f1;
      mb.addTri([cxSWu, 0.1338, czSWu],
        [cxSWu - rSWu * Math.sin(u1), 0.1338, czSWu + rSWu * Math.cos(u1)],
        [cxSWu - rSWu * Math.sin(u0), 0.1338, czSWu + rSWu * Math.cos(u0)], uSwCol, 0.09, -14);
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
    const q1 = uArcT, q2 = q1 + uDownE, q3 = q2 + uArcSE, q4 = q3 + uBotS, q5 = q4 + uArcSW, q6 = q5 + uUpNW;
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
      const A = uCurbPts[seg], B = uCurbPts[seg + 1];
      const nx = A[2] + (B[2] - A[2]) * f, nz = A[3] + (B[3] - A[3]) * f;
      const nl = Math.hypot(nx, nz) || 1;
      return [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f, nx / nl, nz / nl];
    });
    for (let pz = 1.2; pz <= 4.8; pz += 1.15) patch(-2.28, pz, 2.16, 0.018, 0.1355, swJointL);
  }

  // 3) Unified Eastern Main Avenue (`cleanStreets` uncovered across `36.0..53.2 m` -> matched extension `53.2..128.0 m`) +
  //    Smooth 12-Segment Circular BR-100 SE Exit Road (`slp = 0.42`, smooth rear sidewalk joint, ZERO cut-off curb at `east_front_ruin`!):
  patch(36.04, 19.87, 9.56, 0.78, 0.132, paving);
  let left=45.60;
  for (const right of [...avenueLinks.map(x=>x-LANE_HALF), EAST_LIMIT]) {
    patch(left,18.65,right-left,2,.132,shade(paving,.88));
    const start=left===45.6 ? 36.04 : left;
    curb(right-start,s=>[start+s,20.65,0,-1]);
    for(let x=Math.ceil(left);x<right-.02;x+=2) patch(x,18.70,.018,1.84,.134,swJointL);
    left=right+2*LANE_HALF;
  }

  {
    const eastSwC = shade(paving, 0.88);
    const slp = BAKHMUT_ROADS.seGrade;
    const nLen = Math.hypot(1, slp);
    // Match the playable pavement, both outside curbs and the lawn edges.
    const xTurnW = SE_TURN_X, zTurnW = 28.02;
    const branchW = SE_BRANCH_WIDTH;
    const xTurnE = xTurnW + branchW;

    // Radiused 12-segment eastern BR-100 corner (`r = 1.95 m`) turning from continued Southern Avenue Sidewalk (`wz = 25.87`) into east curb of SE branch!
    const r = 1.95, ARC_SE = 12;
    const angle = Math.PI * 0.5 + Math.atan(slp);
    const cz = 25.87 + r;
    const cx = xTurnE + (cz - r * Math.cos(angle) - zTurnW) * slp + r * Math.sin(angle);
    const xEnd = cx - r * Math.sin(angle), zEnd = cz - r * Math.cos(angle);

    for (let seg = 0; seg < 12; seg++) {
      const zA = zTurnW + seg * 2.0, zB = zA + 2.0;
      const xWA = xTurnW + (zA - zTurnW) * slp, xWB = xTurnW + (zB - zTurnW) * slp;
      const xEA = xTurnE + (zA - zTurnW) * slp, xEB = xTurnE + (zB - zTurnW) * slp;
      const swW = 1.45;
      mb.addQuad([xWA - swW, 0.1335, zA], [xWB - swW, 0.1335, zB], [xWB, 0.1335, zB], [xWA, 0.1335, zA], paving, 0.09, -14);
      mb.addQuad([xWA - swW + 0.10, 0.1355, zA], [xWA - swW + 0.10, 0.1355, zA + 0.02], [xWA - 0.10, 0.1355, zA + 0.02], [xWA - 0.10, 0.1355, zA], swJointL, 0.08, -14);
      const zAe = Math.max(zA, zEnd);
      if (zB > zAe + 0.02) {
        const xEAe = xTurnE + (zAe - zTurnW) * slp;
        mb.addQuad([xEAe, 0.1335, zAe], [xEB, 0.1335, zB], [xEB + swW, 0.1335, zB], [xEAe + swW, 0.1335, zAe], eastSwC, 0.09, -14);
      }
    }
    curb((SOUTH_LIMIT-zTurnW)*nLen, (s) => {
      const dz = s / nLen;
      return [xTurnW + dz * slp, zTurnW + dz, -1 / nLen, slp / nLen];
    });

    const straight = EAST_LIMIT - cx, arc = r * angle;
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
    patch(cx, 25.87, straight, Math.max(2.55, zEnd - 25.87), 0.134, eastSwC);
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
    };
    runOut(-1.45, 1.45, 0.131, paving);
    runOut(branchW, 1.45, 0.131, eastSwC);
  }

  // Extend the dark service apron on both sides of the diagonal exit road.
  const bed = (x0, z0, x1, z1, y) => mb.addQuad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], tacticalLawnCol, 0.02, -18);
  {
    const slp = 0.42, zS0 = 28.38, zS1 = SOUTH_LIMIT;
    const xWestLawn0 = SE_TURN_X - 1.42 + (zS0 - 28.02) * slp;
    const xWestLawn1 = SE_TURN_X - 1.42 + (zS1 - 28.02) * slp;
    const xEastLawn0 = SE_TURN_X + SE_BRANCH_WIDTH + 1.42 + (zS0 - 28.02) * slp;
    const xEastLawn1 = SE_TURN_X + SE_BRANCH_WIDTH + 1.42 + (zS1 - 28.02) * slp;
    const apron=[.079,.072,.062];
    mb.addQuad([-140.0, 0.016, zS0], [-140.0, 0.016, zS1], [xWestLawn1, 0.016, zS1], [xWestLawn0, 0.016, zS0], apron, 0.02, -25);
    mb.addQuad([xEastLawn0, 0.016, zS0], [xEastLawn1, 0.016, zS1], [EAST_LIMIT, 0.016, zS1], [EAST_LIMIT, 0.016, zS0], apron, 0.02, -25);
  }
  bed(WEST_LIMIT,-6,-7.75,20.64,.008);
  bed(-7.75,10.16,-.04,20.64,.008);
  bed(-2.32,-9.45,-.04,.50,.014);
  bed(33.29, -8.85, 36.43, -0.69, 0.128);

  // Unified Eastern Courtyard & Residential Parking Pocket (`wx = 36.02..68.80, wz = -8.72..19.92`):
  //   - Single uniform asphalt surface (`unifiedRoadAsph`) with ZERO grey tone bands or seam gaps;
  //   - Complete 4-side BR-100 sidewalk collar with circular radiused corners around the right-edge 5F block (`46.80..68.00 x 9.60..19.80`);
  //   - Unbroken 3-side BR-100 curb & walkway collar with circular corners around the 5-bay parking pocket (`45.35..56.35 x 2.00..8.20`)!
  const yardAsph = [.106,.104,.098];
  const parkLineC = [0.225, 0.224, 0.222];
  const parkOilC  = [0.068, 0.072, 0.078];
  const mutePaving = shade(paving, 0.86);

  patch(24.75, -8.80, 20.60, 8.22, 0.116, yardAsph);
  patch(36.26,-.6,3.39,1.12,.118,yardAsph);
  patch(36.26,7.66,3.39,12.26,.118,yardAsph);
  patch(36.70,-.55,3.16,.83,.132,mutePaving);
  patch(39.54,9.99,6.82,.72,.132,mutePaving);
  patch(39.65,-.60,29.15,20.52,.118,yardAsph);
  // Continuous outer eastern tactical lawn verge (`wx = 68.8 .. 152 m, wz = -5.85 .. 20.64 m`) & north/east parking lawn surround!
  bed(68.8, -5.85, EAST_LIMIT, 20.64, 0.014);
  bed(45.35, -5.85, 68.80, 2.00, 0.122);
  bed(56.81,2,68.8,4.9,.122);
  patch(56.81,4.9,11.99,1.03,.134,mutePaving);
  curb(11.99,s=>[56.81+s,5.93,0,-1],true);
  patch(45.1,8.63,23.7,.41,.132,mutePaving);

  // Complete 4-side BR-100 concrete sidewalk collar around the right-edge 5-story 1-464 building (`wx = 46.80..68.00, wz = 9.60..19.80`)
  {
    const bx0 = 46.36, bx1 = 68.44, bz0 = 9.04, bz1 = 20.20, rP = 0.38;
    patch(bx0 + rP, bz0, (bx1 - rP) - (bx0 + rP), 0.62, 0.132, mutePaving);
    patch(bx0 + rP, 19.76, (bx1 - rP) - (bx0 + rP), bz1 - 19.76, 0.132, mutePaving);
    patch(bx0, bz0 + rP, 0.48, (bz1 - rP) - (bz0 + rP), 0.132, mutePaving);
    patch(67.96, bz0 + rP, bx1 - 67.96, (bz1 - rP) - (bz0 + rP), 0.132, mutePaving);
    for (let k = 0; k < 8; k++) {
      const a0 = (k / 8) * (Math.PI * 0.5), a1 = ((k + 1) / 8) * (Math.PI * 0.5);
      mb.addTri([bx0 + rP, 0.132, bz0 + rP], [bx0 + rP - rP * Math.cos(a1), 0.132, bz0 + rP - rP * Math.sin(a1)], [bx0 + rP - rP * Math.cos(a0), 0.132, bz0 + rP - rP * Math.sin(a0)], mutePaving, 0.08, -14);
      mb.addTri([bx1 - rP, 0.132, bz0 + rP], [bx1 - rP + rP * Math.sin(a1), 0.132, bz0 + rP - rP * Math.cos(a1)], [bx1 - rP + rP * Math.sin(a0), 0.132, bz0 + rP - rP * Math.cos(a0)], mutePaving, 0.08, -14);
      mb.addTri([bx0 + rP, 0.132, bz1 - rP], [bx0 + rP - rP * Math.sin(a1), 0.132, bz1 - rP + rP * Math.cos(a1)], [bx0 + rP - rP * Math.sin(a0), 0.132, bz1 - rP + rP * Math.cos(a0)], mutePaving, 0.08, -14);
      mb.addTri([bx1 - rP, 0.132, bz1 - rP], [bx1 - rP + rP * Math.cos(a1), 0.132, bz1 - rP + rP * Math.sin(a1)], [bx1 - rP + rP * Math.cos(a0), 0.132, bz1 - rP + rP * Math.sin(a0)], mutePaving, 0.08, -14);
    }
    const wSpan = (bx1 - rP) - (bx0 + rP), dSpan = (bz1 - rP) - (bz0 + rP), arcP = rP * Math.PI * 0.5;
    const p1 = wSpan, p2 = p1 + arcP, p3 = p2 + dSpan, p4 = p3 + arcP, p5 = p4 + wSpan, p6 = p5 + arcP, p7 = p6 + dSpan, p8 = p7 + arcP;
    curb(p8, (s) => {
      if (s < p1) return [bx1 - rP - s, bz0, 0, 1];
      if (s < p2) { const t = (s - p1) / rP; return [bx0 + rP - rP * Math.sin(t), bz0 + rP - rP * Math.cos(t), Math.sin(t), Math.cos(t)]; }
      if (s < p3) return [bx0, bz0 + rP + (s - p2), 1, 0];
      if (s < p4) { const t = (s - p3) / rP; return [bx0 + rP - rP * Math.cos(t), bz1 - rP + rP * Math.sin(t), Math.cos(t), -Math.sin(t)]; }
      if (s < p5) return [bx0 + rP + (s - p4), bz1, 0, -1];
      if (s < p6) { const t = (s - p5) / rP; return [bx1 - rP + rP * Math.sin(t), bz1 - rP + rP * Math.cos(t), -Math.sin(t), -Math.cos(t)]; }
      if (s < p7) return [bx1, bz1 - rP - (s - p6), -1, 0];
      const t = Math.min(Math.PI * 0.5, (s - p7) / rP);
      return [bx1 - rP + rP * Math.cos(t), bz0 + rP - rP * Math.sin(t), -Math.cos(t), Math.sin(t)];
    }, true);
  }

  // The south side of the five parking bays opens onto the courtyard drive.
  {
    const px0=45.35, px1=56.35, pz0=2, pz1=5.93, rK=.36, wWalk=.46;
    patch(px0, pz0, px1 - px0, pz1 - pz0, 0.121, yardAsph);
    // Outer concrete curb walkway bordering the lawn along West, North, and East of the parking pocket
    patch(px0 - wWalk, pz0 - wWalk, (px1 + wWalk) - (px0 - wWalk), wWalk + 0.04, 0.131, mutePaving);
    patch(px0 - wWalk, pz0, wWalk + 0.04, pz1 - pz0, 0.131, mutePaving);
    patch(px1 - 0.04, pz0, wWalk + 0.04, pz1 - pz0, 0.131, mutePaving);
    const leftL = (pz1 - (pz0 + rK)), arcK = rK * Math.PI * 0.5, topL = (px1 - rK) - (px0 + rK), rightL = pz1 - (pz0 + rK);
    const k1 = leftL, k2 = k1 + arcK, k3 = k2 + topL, k4 = k3 + arcK, k5 = k4 + rightL;
    curb(k5, (s) => {
      if (s < k1) return [px0, pz1 - s, -1, 0];
      if (s < k2) { const t = (s - k1) / rK; return [px0 + rK - rK * Math.cos(t), pz0 + rK - rK * Math.sin(t), -Math.cos(t), -Math.sin(t)]; }
      if (s < k3) return [px0 + rK + (s - k2), pz0, 0, -1];
      if (s < k4) { const t = (s - k3) / rK; return [px1 - rK + rK * Math.sin(t), pz0 + rK - rK * Math.cos(t), Math.sin(t), -Math.cos(t)]; }
      return [px1, pz0 + rK + (s - k4), 1, 0];
    }, true);
    for (const x of BAKHMUT_ROADS.parkingLines) patch(x,2.38,.062,2.72,.1235,parkLineC);
    for (const x of [46.74, 52.62]) patch(x - 0.61, 2.64, 1.22, 2.12, 0.1225, parkOilC);
  }


}

// Queue 6/6: Detailed Procedural Unpowered City Traffic Light (`emitTrafficLightPost3D`):
//   - Dark-steel tubular post `Ø 0.10 m` (`height ~3.58..3.74 m`) with bolted base flange (`цокольный фланец`);
//   - Lower weatherproof cable junction box (`кабельный щиток`) with mounting straps;
//   - 3-section vehicular signal head (`трёхсекционный транспортный корпус`) with curved sun visors (`солнцезащитные козырьки`)
//     and dark matte unpowered lenses (`тёмные матовые линзы обесточенного города`);
//   - Small 2-section pedestrian signal unit (`малый двухсекционный пешеходный блок`).
export function emitTrafficLightPost3D(fullMb, plinthMb, opts = {}) {
  const {
    wx = 0, wz = 0, baseY = 0.045,
    height = 3.64,
    vehYaw = 0,
    pedYaw = 0,
    clampBox = null
  } = opts;
  const fullStart = fullMb.data.length;
  const plinthStart = plinthMb ? plinthMb.data.length : 0;

  const postSteel  = [0.152, 0.149, 0.144];
  const flangeCol  = [0.180, 0.177, 0.170];
  const boxBody    = [0.074, 0.073, 0.071];
  const borderCol  = [0.276, 0.272, 0.264]; // classic Soviet GOST light-grey backing border rim around dark signal head
  const visorCol   = [0.058, 0.057, 0.055];
  const cabBoxCol  = [0.168, 0.165, 0.159];
  // Strictly unpowered dark matte glass lenses (subtle dead-glass tint, ZERO emissive glow!)
  const deadRed    = [0.086, 0.036, 0.038];
  const deadAmber  = [0.082, 0.060, 0.032];
  const deadGreen  = [0.034, 0.072, 0.060];

  // 1) Base flange (`цокольный фланец`) + grounded `<= 0.435 m` stub in `plinthMb` (`maxCutY <= 0.450 m`!)
  const stubTop = Math.min(0.435, baseY + 0.34);
  for (const target of [fullMb, plinthMb]) {
    if (!target) continue;
    target.addCylinder(wx, baseY + 0.016, wz, 0.098, 0.106, 0.032, 'y', 6, flangeCol, { spec: 0.14, heat: -14 });
    if (target === plinthMb && stubTop > baseY + 0.04) {
      const sh = stubTop - baseY;
      target.addCylinder(wx, baseY + sh * 0.5, wz, 0.050, 0.054, sh, 'y', 6, postSteel, { noCaps: false, spec: 0.14, heat: -14 });
    }
  }

  // 2) Tubular steel shaft (`Ø 0.10 m` -> `r = 0.050 m`, `height = 3.58..3.74 m`) + base stiffener sleeve + top cap
  fullMb.addCylinder(wx, baseY + 0.11, wz, 0.058, 0.066, 0.16, 'y', 6, flangeCol, { noCaps: true, spec: 0.12, heat: -14 });
  fullMb.addCylinder(wx, baseY + height * 0.5, wz, 0.050, 0.050, height, 'y', 6, postSteel, { noCaps: true, spec: 0.16, heat: -14 });
  fullMb.addCylinder(wx, baseY + height + 0.016, wz, 0.056, 0.058, 0.032, 'y', 6, flangeCol, { spec: 0.14, heat: -14 });

  // 3) Lower weatherproof cable junction box (`кабельный щиток`, `wy = baseY + 0.96 .. 1.30 m`) on rear of shaft
  {
    const cbYaw = vehYaw + Math.PI;
    const fx = Math.sin(cbYaw), fz = Math.cos(cbYaw);
    const cbx = wx + fx * 0.066, cbz = wz + fz * 0.066, cby = baseY + 1.12;
    fullMb.addBox(cbx, cby, cbz, 0.125, 0.32, 0.074, cabBoxCol, { rotY: cbYaw, noBottom: true, spec: 0.12, heat: -14 });
    fullMb.addBox(cbx + fx * 0.039, cby, cbz + fz * 0.039, 0.098, 0.26, 0.010, postSteel, { rotY: cbYaw, noBottom: true, spec: 0.10, heat: -14 });
    for (const dy of [-0.13, 0.13]) {
      fullMb.addCylinder(wx, cby + dy, wz, 0.055, 0.055, 0.022, 'y', 6, borderCol, { noCaps: true, spec: 0.14, heat: -14 });
    }
  }

  // Helper to emit a rotated signal head (3-lens vehicular or 2-lens pedestrian) with brackets, matte dead lenses & curved hood visors
  const emitSignalHead = (yaw, centerY, boxW, boxH, boxD, armReach, lenses, visorReach) => {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const at = (uRight, uUp, uFwd) => [
      wx + rx * uRight + fx * uFwd,
      centerY + uUp,
      wz + rz * uRight + fz * uFwd
    ];
    // Upper & lower steel mounting brackets (`кронштейны`) + post clamp rings
    for (const by of [-boxH * 0.36, boxH * 0.36]) {
      const [bx, byW, bz] = at(0, by, armReach * 0.5);
      fullMb.addBox(bx, byW, bz, 0.036, 0.032, armReach, postSteel, { rotY: yaw, noBottom: true, spec: 0.14, heat: -14 });
      fullMb.addCylinder(wx, centerY + by, wz, 0.055, 0.055, 0.026, 'y', 6, flangeCol, { noCaps: true, spec: 0.14, heat: -14 });
    }
    // Contrast backing border plate + main dark weatherproof housing
    const [hx, hy, hz] = at(0, 0, armReach);
    fullMb.addBox(hx - fx * 0.012, hy, hz - fz * 0.012, boxW + 0.036, boxH + 0.036, 0.018, borderCol, {
      rotY: yaw, noBottom: false, spec: 0.10, heat: -14
    });
    fullMb.addBox(hx, hy, hz, boxW, boxH, boxD, boxBody, {
      rotY: yaw, noBottom: false, spec: 0.10, heat: -14
    });

    // Dark matte red/green glass lenses + live ~1 Hz blinking amber middle lens + 3-faceted arched sun visors (`солнцезащитные козырьки`)
    const faceFwd = armReach + boxD * 0.5;
    for (const [ly, lensR, lensCol, isLiveAmber] of lenses) {
      // Recessed bezel ring + matte dark glass backing
      const [lx, lyW, lz] = at(0, ly, faceFwd + 0.008);
      fullMb.addBox(lx, lyW, lz, lensR * 1.92, lensR * 1.92, 0.016, visorCol, {
        rotY: yaw, noBottom: false, spec: 0.08, heat: -14
      });
      if (isLiveAmber) {
        // Front-only convex emergency blinking amber Fresnel lens (`RGB [1.0, 0.74, 0.14]`, `heat = -24.0`, zero back-face bleed!)
        const amberRgb = [1.0, 0.74, 0.14];
        const rOut = lensR * 0.88, rCore = lensR * 0.46;
        const zRim = faceFwd + 0.019, zApex = faceFwd + 0.030;
        const SEGS_L = 8;
        const cApex = at(0, ly, zApex);
        for (let k = 0; k < SEGS_L; k++) {
          const a0 = (k / SEGS_L) * Math.PI * 2, a1 = ((k + 1) / SEGS_L) * Math.PI * 2;
          const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
          const pIn0 = at(c0 * rCore, ly + s0 * rCore, zApex - 0.003);
          const pIn1 = at(c1 * rCore, ly + s1 * rCore, zApex - 0.003);
          const pOut0 = at(c0 * rOut, ly + s0 * rOut, zRim);
          const pOut1 = at(c1 * rOut, ly + s1 * rOut, zRim);
          for (const [v, sp] of [[cApex, 1.0], [pIn0, 0.85], [pIn1, 0.85]]) {
            fullMb.pushVertex(v[0], v[1], v[2], fx, 0, fz, amberRgb, sp, -24.0);
          }
          for (const [v, sp] of [[pIn0, 0.85], [pOut0, 0.35], [pOut1, 0.35], [pIn0, 0.85], [pOut1, 0.35], [pIn1, 0.85]]) {
            fullMb.pushVertex(v[0], v[1], v[2], fx, 0, fz, amberRgb, sp, -24.0);
          }
        }
      } else {
        const [gx, gyW, gz] = at(0, ly, faceFwd + 0.015);
        fullMb.addBox(gx, gyW, gz, lensR * 1.56, lensR * 1.56, 0.014, lensCol, {
          rotY: yaw, noBottom: false, spec: 0.24, heat: -14
        });
      }
      // Sun visor hood arching over top & left/right upper cheeks of each lens
      const effVisor = isLiveAmber ? visorReach * 0.72 : visorReach;
      const [vx, vyW, vz] = at(0, ly + lensR * 0.94, faceFwd + effVisor * 0.5);
      fullMb.addBox(vx, vyW, vz, lensR * 1.96, 0.016, effVisor, visorCol, {
        rotY: yaw, noBottom: false, spec: 0.08, heat: -14
      });
      for (const sgn of [-1, 1]) {
        const [cxV, cyV, czV] = at(sgn * lensR * 0.94, ly + lensR * 0.42, faceFwd + effVisor * 0.42);
        fullMb.addBox(cxV, cyV, czV, 0.015, lensR * 1.02, effVisor * 0.84, visorCol, {
          rotY: yaw, noBottom: false, spec: 0.08, heat: -14
        });
      }
    }
  };

  // 4) 3-section vehicular signal head (`wy ~ baseY + 3.06 m`, dead Red / live ~1 Hz blinking Amber / dead Green)
  emitSignalHead(
    vehYaw,
    baseY + height - 0.56,
    0.23, 0.80, 0.13,
    0.082,
    [
      [ 0.25, 0.082, deadRed,   false],
      [ 0.00, 0.086, deadAmber, true],
      [-0.25, 0.082, deadGreen, false]
    ],
    0.068
  );

  // 5) Small 2-section pedestrian signal unit (`wy ~ baseY + 2.12 m`, Standing Red / Walking Green dead matte lenses)
  emitSignalHead(
    pedYaw,
    baseY + height - 1.50,
    0.17, 0.42, 0.105,
    0.072,
    [
      [ 0.10, 0.062, deadRed],
      [-0.10, 0.062, deadGreen]
    ],
    0.052
  );

  if (clampBox) {
    clampMbRangeXZ(fullMb, fullStart, clampBox);
    if (plinthMb) clampMbRangeXZ(plinthMb, plinthStart, clampBox);
  }
}

// Explicit world coordinates only. Crosswalks never spawn signals.
export const BAKHMUT_TRAFFIC_LIGHT_SPECS = [];

export function buildBakhmutTrafficLight3D({x, z, yaw}) {
  const mb = new MeshBuilder3D();
  emitTrafficLightPost3D(mb, null, {
    wx:x, wz:z, baseY:evalBakhmutSidewalkSurfaceY3D(x,z),
    vehYaw:yaw, pedYaw:yaw+Math.PI/2
  });
  return mb.build();
}

// Southern sidewalk bus shelter (`wx ~ -10.10..-5.40 m, wz ~ 27.34..28.92 m`), open front & passenger bench facing NORTH (`-Z`) toward Main Avenue!
export function emitBusShelter3D(mb, plinthMb = null) {
  const cx = -7.80, baseY = 0.134, cz = 28.12;
  const depth = 0.84;
  const steel     = [0.106, 0.116, 0.130];
  const steelLit  = [0.156, 0.168, 0.186];
  const kickCol   = [0.126, 0.136, 0.150];
  const roofDark  = [38/255, 43/255, 49/255];
  const roofTrim  = [0.182, 0.196, 0.214];
  const wood      = [0.236, 0.184, 0.140];
  const woodDark  = [0.168, 0.128, 0.098];

  // `+z` is SOUTH (rear wall at `cz + depth * 0.68 ~ 28.69 m`); `-z` is NORTH (open front & bench facing `-Z` toward the avenue roadway!)
  const box = (x, y, z, w, h, d, col, rotZ = 0, sp = 0.12) =>
    mb.addBox(cx + x, baseY + y, cz + depth * z, w, h, depth * d, col, { noBottom: true, spec: sp, heat: -14, rotZ });

  if (plinthMb) {
    plinthMb.addBox(cx, baseY + 0.012, cz, 3.64, 0.024, 1.34, [0.16, 0.17, 0.18], { noBottom: true, spec: 0.06, heat: -14 });
  }

  // 1) Slim 54mm tubular steel corner & rear mullion posts (`zBack = +0.68` south rear wall, `zFront = -0.64` open north front facing avenue)
  const zBack = 0.68, zFront = -0.64;
  for (const x of [-1.72, 1.72]) {
    box(x, 1.07, zBack,  0.054, 2.14, 0.054, steel);
    box(x, 1.09, zFront, 0.054, 2.18, 0.054, steelLit);
    // Side wall framing rails (`wy = 0.16, 0.52, 1.96`) + lower painted sheet-metal kick panels
    box(x, 0.16, 0.02, 0.058, 0.048, 1.30, steel);
    box(x, 0.52, 0.02, 0.058, 0.044, 1.30, steel);
    box(x, 1.96, 0.02, 0.058, 0.048, 1.30, steel);
    box(x, 0.34, 0.02, 0.028, 0.32,  1.26, kickCol, 0, 0.08);
  }
  for (const x of [-0.57, 0.57]) {
    box(x, 1.07, zBack, 0.048, 2.14, 0.052, steel);
  }
  // Rear horizontal rails & lower sheet-metal kick panels (`3` bays across `3.44 m`)
  box(0, 0.16, zBack, 3.48, 0.048, 0.056, steel);
  box(0, 0.52, zBack, 3.48, 0.044, 0.056, steel);
  box(0, 1.28, zBack, 3.48, 0.036, 0.048, steel);
  box(0, 1.96, zBack, 3.48, 0.052, 0.058, steel);
  for (const bx of [-1.145, 0.0, 1.145]) {
    box(bx, 0.34, zBack, 1.09, 0.32, 0.028, kickCol, 0, 0.08);
  }

  // 2) Frosted safety-glass remnants & glazing panels on rear (`+Z`) and side (`+/-X`) walls (`B > 0.31`)
  const cornerShard = (p0, p1, p2, col) => {
    const a = [cx + p0[0], baseY + p0[1], cz + depth * p0[2]];
    const b = [cx + p1[0], baseY + p1[1], cz + depth * p1[2]];
    const c = [cx + p2[0], baseY + p2[1], cz + depth * p2[2]];
    mb.addTri(a, b, c, col, 0.16, -14);
    mb.addTri(a, c, b, col, 0.16, -14);
  };
  const shardMat  = [0.225, 0.255, 0.318];
  const shardEdge = [0.258, 0.290, 0.342];
  for (const [x0, x1, bayIdx] of [[-1.68, -0.60, 0], [-0.54, 0.54, 1], [0.60, 1.68, 2]]) {
    const zG = zBack;
    cornerShard([x0, 1.94, zG], [x0 + 0.24, 1.94, zG], [x0, 1.72, zG], shardMat);
    cornerShard([x1, 0.54, zG], [x1 - 0.22, 0.54, zG], [x1, 0.76, zG], shardEdge);
    if (bayIdx !== 1) {
      box((x0 + x1) * 0.5, 0.90, zG, (x1 - x0) * 0.96, 0.70, 0.018, shardMat, 0, 0.18);
    } else {
      cornerShard([x1, 1.94, zG], [x1 - 0.20, 1.94, zG], [x1, 1.76, zG], shardMat);
    }
    cornerShard([x0, 1.26, zG], [x0 + 0.16, 1.26, zG], [x0, 1.12, zG], shardMat);
  }
  // Translucent/frosted side wind-screen panels & corner remnants (`x = -1.72` and `+1.72`)
  box(-1.72, 0.90, 0.02, 0.018, 0.70, 1.22, shardMat, 0, 0.18);
  box( 1.72, 0.90, 0.02, 0.018, 0.70, 1.22, shardMat, 0, 0.18);
  cornerShard([-1.72, 1.94, 0.64], [-1.72, 1.94, 0.42], [-1.72, 1.74, 0.64], shardMat);
  cornerShard([ 1.72, 1.94, 0.64], [ 1.72, 1.94, 0.42], [ 1.72, 1.74, 0.64], shardEdge);

  // Fine scattered glass splinters on the concrete shelter floor
  for (let s = 0; s < 6; s++) {
    const gx = -1.25 + s * 0.48 + Math.sin(s * 3.1) * 0.09;
    const gz = 0.18 + Math.cos(s * 2.3) * 0.26;
    box(gx, 0.007, gz, 0.06 + (s % 2) * 0.02, 0.006, 0.045, shardEdge, s * 0.55, 0.16);
  }

  // 3) Passenger bench (`скамейка`) mounted along the south rear wall, seat slats at `z = +0.16..+0.44` north of backrest `+0.54`, facing NORTH (`-Z`) toward the avenue!
  for (const lx of [-1.10, 0.0, 1.10]) {
    box(lx, 0.23, 0.34, 0.052, 0.46, 0.40, steel);
    box(lx, 0.62, 0.55, 0.046, 0.42, 0.046, steel);
  }
  for (let i = 0; i < 3; i++) {
    box(0, 0.47, 0.16 + i * 0.14, 2.98, 0.044, 0.115, i === 1 ? woodDark : wood, 0, 0.07);
  }
  for (let i = 0; i < 2; i++) {
    box(0, 0.68 + i * 0.13, 0.53, 2.98, 0.088, 0.036, wood, 0, 0.07);
  }

  // 4) Flat dark overhanging canopy roof (`плоский тёмный козырёк`, `3.68 x 1.36 m`, canted slightly forward toward `-Z` north curb)
  for (const rx of [-1.72, -0.57, 0.57, 1.72]) {
    box(rx, 2.13, -0.02, 0.048, 0.056, 1.54, steel);
  }
  mb.addBox(cx, baseY + 2.19, cz - 0.02, 3.68, 0.074, 1.36, roofDark, {
    topCol: roofDark, sideCol: roofTrim, noBottom: false, rotX: 0.025, spec: 0.08, heat: -14
  });
  for (let r = -2; r <= 2; r++) {
    mb.addBox(cx + r * 0.75, baseY + 2.232, cz - 0.02, 0.036, 0.018, 1.30, steel, {
      noBottom: true, rotX: 0.025, spec: 0.10, heat: -14
    });
  }

  // 5) Cylindrical metal street trash bin (`урна`) on west side + dedicated GOST 5.16 Bus Stop Sign (`знак автобусной остановки`) on east side
  const binX = cx - 2.08, binZ = cz - 0.44;
  mb.addCylinder(binX, baseY + 0.33, binZ, 0.18, 0.16, 0.64, 'y', 10, kickCol, { spec: 0.10, heat: -14 });
  mb.addCylinder(binX, baseY + 0.655, binZ, 0.14, 0.14, 0.02, 'y', 10, [0.025, 0.028, 0.032], { spec: 0.03, heat: -14 });
  if (plinthMb) {
    plinthMb.addCylinder(binX, baseY + 0.15, binZ, 0.17, 0.16, 0.30, 'y', 8, kickCol, { spec: 0.08, heat: -14 });
  }

  // Route timetable plaque on front-east shelter post (`zFront`) facing north (`-Z`)
  box(1.72, 1.66, zFront - 0.03, 0.28, 0.36, 0.032, [0.168, 0.182, 0.204], 0, 0.08);
  box(1.72, 1.78, zFront - 0.05, 0.24, 0.09, 0.014, [0.118, 0.164, 0.228], 0, 0.08);
  box(1.72, 1.58, zFront - 0.05, 0.24, 0.18, 0.014, [0.225, 0.232, 0.240], 0, 0.06);

  // Standalone GOST 5.16 Bus Stop Sign post (`wx = -5.62, wz = 27.50`, blue/white bus emblem visible from both north & east/west)
  const signX = cx + 2.18, signZ = cz - 0.62, postH = 2.42;
  mb.addCylinder(signX, baseY + 0.02, signZ, 0.075, 0.085, 0.04, 'y', 6, steelLit, { spec: 0.12, heat: -14 });
  mb.addCylinder(signX, baseY + postH * 0.5, signZ, 0.028, 0.032, postH, 'y', 6, steelLit, { spec: 0.14, heat: -14 });
  if (plinthMb) {
    plinthMb.addCylinder(signX, baseY + 0.15, signZ, 0.032, 0.036, 0.30, 'y', 6, steelLit, { spec: 0.12, heat: -14 });
  }
  const sy = baseY + postH - 0.24;
  mb.addBox(signX, sy, signZ, 0.44, 0.54, 0.026, [0.102, 0.186, 0.312], { noBottom: false, spec: 0.10, heat: -14 });
  mb.addBox(signX, sy + 0.03, signZ, 0.34, 0.32, 0.032, [0.278, 0.292, 0.308], { noBottom: false, spec: 0.08, heat: -14 });
  // Stylized miniature bus silhouette inside the white GOST square on both N/S sign faces
  mb.addBox(signX, sy + 0.04, signZ, 0.24, 0.13, 0.038, [0.095, 0.145, 0.235], { noBottom: false, spec: 0.08, heat: -14 });
  mb.addBox(signX, sy + 0.06, signZ, 0.20, 0.055, 0.042, [0.265, 0.282, 0.298], { noBottom: false, spec: 0.08, heat: -14 });
  mb.addBox(signX, sy - 0.18, signZ, 0.34, 0.075, 0.032, [0.245, 0.258, 0.272], { noBottom: false, spec: 0.08, heat: -14 });
}

// Heavy trapezoidal precast reinforced-concrete GOST `ФО-2` foundation socket cup (`опорный железобетонный стакан / башмак ФО-2`),
// protruding boldly wider than the `ПО-2` slab (`0.46..0.54 m` vs `0.10..0.14 m`) and embedded down to `<= -0.08 m` in asphalt/soil (`floatingPo2PanelsCount === 0`).
export function emitFo2SocketCup3D(fullMb, plinthMb, px, pz, surfY, alongX, cupPerp = 0.52, cupAlong = 0.38, shoeCol = [0.150, 0.158, 0.166], rimCol = [0.196, 0.204, 0.214], heatVal = -14) {
  const yEmbed = Math.min(-0.085, surfY - 0.09);
  const yBodyTop = surfY + 0.235;
  const yNeckTop = Math.min(0.442, surfY + 0.285);
  const hBody = yBodyTop - yEmbed;
  const sx = alongX ? cupAlong : cupPerp;
  const sz = alongX ? cupPerp : cupAlong;
  const neckPerp = cupPerp * 0.54;
  const neckAlong = cupAlong * 0.64;
  const nsx = alongX ? neckAlong : neckPerp;
  const nsz = alongX ? neckPerp : neckAlong;
  const pocketCol = [0.068, 0.072, 0.078];
  const bodyOpts = {
    topCol: rimCol,
    taperTopX: alongX ? 0.72 : 0.64,
    taperTopZ: alongX ? 0.64 : 0.72,
    noBottom: true,
    spec: 0.06,
    heat: heatVal
  };
  for (const target of [fullMb, plinthMb]) {
    if (!target) continue;
    target.addBox(px, (yEmbed + yBodyTop) * 0.5, pz, sx, hBody, sz, shoeCol, bodyOpts);
    if (yNeckTop > yBodyTop + 0.01) {
      target.addBox(px, (yBodyTop + yNeckTop) * 0.5, pz, nsx, yNeckTop - yBodyTop, nsz, rimCol, {
        topCol: pocketCol, noBottom: true, spec: 0.05, heat: heatVal
      });
    }
  }
}

// Emits the Northern Perimeter `ПО-2` diamond-relief wall (`wz = -0.62`, `wx = 0..16` & `20..36`) and all 3 side returns
// (`-3.20..0 @ -0.62`, `33.30..36.42 @ -1.97`, `33.30..36.42 @ -8.30`) with full trapezoidal `ФО-2` footing cups embedded to `<= -0.08 m`.
export function emitNorthernPo2Perimeter3D(cutFullMb, cutPlinthMb) {
  const concrete = [0.214, 0.224, 0.218], edge = [0.268, 0.276, 0.266];
  const shoeBody = [0.215, 0.224, 0.226], shoeRim = [0.286, 0.296, 0.294];
  const box = (x, y, z, w, h, d, c) => cutFullMb.addBox(x, y, z, w, h, d, c, { noBottom: true, spec: 0.07 });

  for (let bay = 0; bay <= 18; bay++) {
    if (bay === 9) continue;
    const x = bay * 2;
    const surfY = x >= 24.6 ? 0.118 : 0.068;
    // Trapezoidal GOST FO-2 foundation socket cup (`0.58 m` transverse depth in Z -> `[-0.91 .. -0.33] < 0.0 m`) embedded to `-0.085 m`
    emitFo2SocketCup3D(cutFullMb, cutPlinthMb, x, -0.62, surfY, true, 0.58, 0.44, shoeBody, shoeRim, 0);
    // Vertical PO-2 frame leg rooted down to `-0.085 m` inside the FO-2 socket
    const postTop = 1.47, postBot = -0.085;
    box(x, (postBot + postTop) * 0.5, -0.62, 0.16, postTop - postBot, 0.22, edge);
    if (bay === 8 || bay === 10) {
      box(x, 0.30, -0.56, 0.50, 0.77, 0.56, concrete);
    }
    if (bay === 8 || bay === 18) continue;
    // Panel spans cleanly between its left & right FO-2 socket cups (`panBot = surfY + 0.13`, leaving individual FO-2 feet distinct!)
    const panBot = surfY + 0.13, panTop = 1.385;
    box(x + 1, (panBot + panTop) * 0.5, -0.62, 1.88, panTop - panBot, 0.13, concrete);
    box(x + 1, surfY + 0.17, -0.62, 1.90, 0.09, 0.165, edge);
    box(x + 1, 1.41, -0.62, 1.94, 0.075, 0.21, edge);
    for (const faceSign of [-1, 1]) {
      const zBase = -0.62 + faceSign * 0.066;
      const zPeak = -0.62 + faceSign * 0.122;
      for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 2; row++) {
          const u = x + 0.31 + col * 0.46, y = 0.52 + row * 0.52;
          const peak = [u, y, zPeak];
          const rim = [[u - 0.222, y, zBase], [u, y - 0.245, zBase], [u + 0.222, y, zBase], [u, y + 0.245, zBase]];
          for (let k = 0; k < 4; k++) {
            const a = rim[k], b = rim[(k + 1) % 4];
            if (faceSign > 0) cutFullMb.addTri(a, b, peak, k < 2 ? concrete : edge, 0.07);
            else cutFullMb.addTri(b, a, peak, k < 2 ? concrete : edge, 0.07);
          }
        }
      }
    }
  }
  cutPlinthMb.addBox(8, 0.15, -0.62, 16, 0.47, 0.17, concrete, { noBottom: true });
  cutPlinthMb.addBox(28, 0.15, -0.62, 16, 0.47, 0.17, concrete, { noBottom: true });

  const fenceReturn = (x0, x1, z, surfY) => {
    const nSegs = 2;
    const width = (x1 - x0) / nSegs;
    for (let i = 0; i <= nSegs; i++) {
      const x = x0 + i * width;
      emitFo2SocketCup3D(cutFullMb, cutPlinthMb, x, z, surfY, true, 0.54, 0.42, shoeBody, shoeRim, 0);
      box(x, (-0.085 + 1.45) * 0.5, z, 0.145, 1.535, 0.21, edge);
      if (i === nSegs) continue;
      const panBot = surfY + 0.13, panTop = 1.37;
      box(x + width * 0.5, (panBot + panTop) * 0.5, z, width - 0.08, panTop - panBot, 0.13, concrete);
      box(x + width * 0.5, surfY + 0.17, z, width - 0.06, 0.09, 0.165, edge);
      box(x + width * 0.5, 1.40, z, width - 0.02, 0.075, 0.21, edge);
      for (const faceSign of [-1, 1]) {
        const zBase = z + faceSign * 0.066, zPeak = z + faceSign * 0.120;
        for (let col = 0; col < 3; col++) {
          for (let row = 0; row < 2; row++) {
            const u = x + width * (col + 0.5) / 3, y = 0.52 + row * 0.52, r = width * 0.145;
            const peak = [u, y, zPeak];
            const rim = [[u - r, y, zBase], [u, y - 0.245, zBase], [u + r, y, zBase], [u, y + 0.245, zBase]];
            for (let k = 0; k < 4; k++) {
              const a = rim[k], b = rim[(k + 1) % 4];
              if (faceSign > 0) cutFullMb.addTri(a, b, peak, k < 2 ? concrete : edge, 0.07);
              else cutFullMb.addTri(b, a, peak, k < 2 ? concrete : edge, 0.07);
            }
          }
        }
      }
    }
    cutPlinthMb.addBox((x0 + x1) * 0.5, 0.15, z, x1 - x0, 0.47, 0.17, concrete, { noBottom: true });
  };
  fenceReturn(-3.20, 0.00, -0.62, 0.068);
  fenceReturn(33.30, 36.42, -1.97, 0.120);
  fenceReturn(33.30, 36.42, -8.30, 0.120);
}

// Solid precast reinforced-concrete `ПО-2` diamond-relief roadblock walls on trapezoidal `ФО-2` socket shoes (`на башмаках`),
// with welded steel Czech anti-tank hedgehogs (`противотанковые ежи`) deployed on the INNER (combat) side directly in front of PO-2.
export function emitAvenueBarrierNet3D(fullMb, plinthMb, wx = -3.04) {
  const isWest = wx < 0;
  const shoeCol   = [0.186, 0.195, 0.206];
  const shoeRim   = [0.244, 0.254, 0.265];
  const postCol   = [0.156, 0.162, 0.170];
  const slabCol   = [0.170, 0.177, 0.184];
  const copingCol = [0.166, 0.173, 0.180];
  const diamLit   = [0.194, 0.202, 0.210];
  const diamMid   = [0.164, 0.171, 0.178];
  const diamShade = [0.128, 0.134, 0.141];
  const fbsCol    = [0.144, 0.150, 0.158];
  const fbsTop    = [0.154, 0.160, 0.168];
  const hedgeCol  = [0.142, 0.150, 0.160];
  const hedgeRust = [0.168, 0.138, 0.118];

  const evalPo2PostSurfY = (wallX, jz, fallbackY) => {
    void fallbackY;
    if (wallX < 0) {
      if (jz < 10.0) return 0.141; // NW house east verge / sidewalk
      if (jz <= 20.68 || jz >= 25.84) return 0.134; // Avenue N/S concrete sidewalks
      return 0.020; // Avenue asphalt carriageway
    }
    if (jz < 18.0) return jz >= -0.60 && jz <= 0.54 ? 0.132 : 0.118; // Eastern yard / north curb
    if (jz <= 20.68) return 0.132;
    if (jz >= 25.84) return 0.134;
    return 0.020;
  };

  const emitPo2WallSpan = (wallX, z0, z1, baseY = 0.020, cupWidth = 0.58) => {
    const totalLen = z1 - z0;
    const nBays = Math.max(1, Math.round(totalLen / 2.08));
    const bayLen = totalLen / nBays;
    if (plinthMb) {
      plinthMb.addBox(wallX, 0.14, (z0 + z1) * 0.5, 0.12, 0.45, totalLen - 0.04, slabCol, {
        topCol: copingCol, noBottom: true, spec: 0.05, heat: -14
      });
    }
    for (let b = 0; b <= nBays; b++) {
      const jz = z0 + b * bayLen;
      const surfY = evalPo2PostSurfY(wallX, jz, baseY);
      // Prominent individual trapezoidal GOST `ФО-2` concrete footing cup embedded down to `-0.085 m`!
      emitFo2SocketCup3D(fullMb, plinthMb, wallX, jz, surfY, false, cupWidth, 0.44, shoeCol, shoeRim, -14);
      // Vertical `ПО-2` frame leg rooted down to `-0.085 m` inside the `ФО-2` cup
      const yPostTop = Math.max(baseY, surfY * 0.5) + 1.60;
      fullMb.addBox(wallX, (-0.085 + yPostTop) * 0.5, jz, 0.15, yPostTop + 0.085, 0.16, postCol, {
        topCol: copingCol, noBottom: true, spec: 0.05, heat: -14
      });
      if (b === nBays) continue;
      const cz = jz + bayLen * 0.5;
      const panLen = bayLen - 0.11;
      const surfMid = Math.max(evalPo2PostSurfY(wallX, jz, baseY), evalPo2PostSurfY(wallX, jz + bayLen, baseY));
      const yPanTop = Math.max(baseY, surfMid * 0.5) + 1.56;
      const yPanBot = surfMid + 0.13;
      // Precast `ПО-2` panel spanning cleanly between left & right `ФО-2` socket cups (distinct individual FO-2 legs!)
      fullMb.addBox(wallX, (yPanBot + yPanTop) * 0.5, cz, 0.105, yPanTop - yPanBot, panLen, slabCol, {
        topCol: copingCol, noBottom: true, spec: 0.05, heat: -14
      });
      fullMb.addBox(wallX, surfMid + 0.17, cz, 0.138, 0.09, panLen + 0.01, postCol, {
        topCol: slabCol, noBottom: true, spec: 0.05, heat: -14
      });
      fullMb.addBox(wallX, yPanTop + 0.025, cz, 0.16, 0.068, bayLen - 0.02, copingCol, {
        topCol: copingCol, noBottom: true, spec: 0.04, heat: -14
      });
      // 4x2 3D diamond relief facets (`ромбический рельеф ПО-2`) on BOTH faces (`-1` and `+1`)
      const nCols = Math.max(3, Math.round(bayLen / 0.50));
      const colStep = (panLen - 0.08) / nCols;
      const halfW = colStep * 0.47;
      for (const faceSign of [-1, 1]) {
        const xBase = wallX + faceSign * 0.053;
        const xPeak = wallX + faceSign * 0.096;
        for (let col = 0; col < nCols; col++) {
          const uz = jz + 0.095 + (col + 0.5) * colStep;
          for (let row = 0; row < 2; row++) {
            const uy = surfMid * 0.5 + 0.60 + row * 0.53;
            const peak = [xPeak, uy, uz];
            const pN = [xBase, uy, uz - halfW];
            const pB = [xBase, uy - 0.245, uz];
            const pS = [xBase, uy, uz + halfW];
            const pT = [xBase, uy + 0.245, uz];
            if (faceSign > 0) {
              fullMb.addTri(pT, pS, peak, diamLit,   0.05, -14);
              fullMb.addTri(pN, pT, peak, diamLit,   0.05, -14);
              fullMb.addTri(pS, pB, peak, diamMid,   0.05, -14);
              fullMb.addTri(pB, pN, peak, diamShade, 0.05, -14);
            } else {
              fullMb.addTri(pS, pT, peak, diamLit,   0.05, -14);
              fullMb.addTri(pT, pN, peak, diamLit,   0.05, -14);
              fullMb.addTri(pB, pS, peak, diamMid,   0.05, -14);
              fullMb.addTri(pN, pB, peak, diamShade, 0.05, -14);
            }
          }
        }
      }
    }
  };

  const emitFbsBlock = (bx, bz, rotY = 0, baseY = 0.020, heatVal = -14) => {
    const scale = heatVal === 0 ? 0.68 : 1.0;
    const cBody = fbsCol.map((v) => v * scale);
    const cTop  = fbsTop.map((v) => v * scale);
    const cLoop = hedgeRust.map((v) => v * scale);
    if (plinthMb) {
      const cutHeight = Math.min(0.36, 0.45 - baseY);
      plinthMb.addBox(bx, baseY + cutHeight * 0.5, bz, 0.38, cutHeight, 1.16, cBody, {
        topCol: cTop, rotY, noBottom: true, spec: 0.05, heat: heatVal
      });
    }
    fullMb.addBox(bx, baseY + 0.27, bz, 0.40, 0.54, 1.18, cBody, {
      topCol: cTop, rotY, noBottom: true, spec: 0.05, heat: heatVal
    });
    const cs = Math.cos(rotY), sn = Math.sin(rotY);
    for (const dz of [-0.38, 0.38]) {
      fullMb.addBox(bx + sn * dz, baseY + 0.565, bz + cs * dz, 0.05, 0.05, 0.09, cLoop, {
        rotY, noBottom: true, spec: 0.08, heat: heatVal
      });
    }
  };

  const emitCzechHedgehog = (hx, hz, yaw = 0.25, baseY = 0.020) => {
    // 3 intersecting rolled steel I-beam / angle struts + central welded gusset plate (`wy <= 0.86 m`, crisp PBR metallic sheen)
    fullMb.addBox(hx, baseY + 0.41, hz, 0.082, 0.96, 0.082, hedgeCol, {
      rotX: 0.62, rotZ: 0.42, rotY: yaw, noBottom: false, spec: 0.28, heat: 0.04
    });
    fullMb.addBox(hx, baseY + 0.41, hz, 0.082, 0.96, 0.082, hedgeCol, {
      rotX: -0.58, rotZ: 0.48, rotY: yaw, noBottom: false, spec: 0.28, heat: 0.04
    });
    fullMb.addBox(hx, baseY + 0.41, hz, 0.082, 0.96, 0.082, hedgeRust, {
      rotX: 0.14, rotZ: -0.74, rotY: yaw, noBottom: false, spec: 0.24, heat: 0.04
    });
    fullMb.addBox(hx, baseY + 0.41, hz, 0.16, 0.14, 0.16, hedgeRust, {
      rotY: yaw, noBottom: true, spec: 0.20, heat: 0.04
    });
    if (plinthMb) {
      plinthMb.addBox(hx, baseY + 0.14, hz, 0.42, 0.28, 0.42, hedgeRust, {
        rotY: yaw, noBottom: true, spec: 0.18, heat: 0.04
      });
    }
  };

  if (isWest) {
    // 1) Left Main Avenue solid `ПО-2` physical roadblock (`wx = -3.04 m`, `wz = 20.65 .. 28.36 m`),
    //    with 3 combat-side Czech anti-tank hedgehogs IN FRONT of the PO-2 wall (`wx = -2.35 .. -2.28 m`, clear of zebra stripes)!
    emitPo2WallSpan(wx, 20.65, 28.36, 0.020, 0.58);
    emitFbsBlock(wx - 0.62, 21.38,  0.07, 0.020, 0);
    emitFbsBlock(wx - 0.62, 25.02, -0.06, 0.020, 0);
    emitCzechHedgehog(-2.35, 21.72, 0.28, 0.020);
    emitCzechHedgehog(-2.28, 23.26, 1.12, 0.020);
    emitCzechHedgehog(-2.35, 24.82, 0.54, 0.020);
    // West north wing with full `ФО-2` footing cups above the `0.141 m` verge/sidewalk
    emitPo2WallSpan(-2.78, -0.58, 4.62, 0.141, 0.56);
  } else {
    // 1) Right Main Avenue solid `ПО-2` physical roadblock shifted to `EAST_AVE_PO2_X = 37.76 m` (`37.65..37.85 m`),
    //    with 3 combat-side Czech anti-tank hedgehogs IN FRONT of the PO-2 wall (`wx = 36.74 .. 36.88 m`, inside `36.45..37.15 m`, strictly `> 36.0 m`)!
    const aveWallX = EAST_AVE_PO2_X;
    emitPo2WallSpan(aveWallX, 19.96, 28.39, 0.020, 0.58);
    emitFbsBlock(aveWallX + 0.64, 21.68, -0.08, 0.020);
    emitFbsBlock(aveWallX + 0.64, 24.88,  0.07, 0.020);
    emitCzechHedgehog(36.86, 21.74, 0.36, 0.020);
    emitCzechHedgehog(36.74, 23.28, 1.18, 0.020);
    emitCzechHedgehog(36.88, 24.84, 0.62, 0.020);
    // East northern & alley PO-2 wings (`wx = 36.34 m`, `cupWidth = 0.46 m` -> `minX = 36.11 m > 36.00 m` -> `walkableViolations === 0`!)
    emitPo2WallSpan(wx, -1.96,  0.32, 0.124, 0.46);
    emitPo2WallSpan(wx,  7.86, 10.04, 0.118, 0.46);
    emitPo2WallSpan(wx, 13.96, 16.08, 0.118, 0.46);
  }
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
  const fullStartIdx=fullMb.data.length, plinthStartIdx=plinthMb?.data.length || 0;
  const yaw=Math.atan2(dirX,dirZ);
  const at=(u,v,h)=>[cx+u*Math.cos(yaw)+v*Math.sin(yaw),baseY+h,cz-u*Math.sin(yaw)+v*Math.cos(yaw)];
  for (let i=0;i<panelChunks+2;i++) {
    const y=Math.min(peakH*.82,.17+i*.185);
    const reach=Math.min(peakH*.24,.13+i*.064);
    const off=(i%2 ? -.22 : .22)*rx;
    addIrregularSlabShard3D(fullMb,{
      from:at(off,-rz*.51,y+reach),to:at(-off,rz*(.8-i*.1),Math.max(.14,y-reach)),
      width:rx*1.05,thick:.20,seed:seed+i*7,crossSlope:i%2 ? .17 : -.14,
      kind:i%3===1 ? 'panel_jamb' : 'slab',shadowDrop:0,clampBox
    });
  }
  emitCollapseDebris(fullMb,cx,baseY,cz,seed);
  if(plinthMb && baseY<cutSplitY-.09) scatterChips(plinthMb,cx,baseY,cz,boulders,seed);
  if (clampBox) {
    clampMbRangeXZ(fullMb, fullStartIdx, clampBox);
    if (plinthMb) clampMbRangeXZ(plinthMb, plinthStartIdx, clampBox);
  }
}

// Step 3/3: Graffiti stencil completely retired (0 letters in geometry & textures).
export function paintPanelStencil3D() {
  return;
}

// Shared lattice along the torn edge. Every tread shares its lower lip
// with the next row, including at the recessed centre of the room.
// Strictly cold soot-grey concrete palette and ZERO scattered random boxes.
export function addRuinBowl3D(mb, x0, x1, back, front, base, crown, seed, cold = true, reverse = false) {
  void cold;
  const cols = 10, rows = 8;
  const noise = (i,j) => Math.sin(seed + i*71.7 + j*13.3);
  const palette = [[.038,.042,.048],[.076,.083,.094],[.122,.130,.142],[.148,.156,.168]];
  function point(i,j) {
    const u = i/cols, v = j/rows, n = noise(i,j);
    const rim = Math.pow(Math.abs(2*u-1), 3);
    const cx = reverse ? .41 : .55;
    const core = Math.hypot((u-cx)*3.2,(v-.52)*3.7);
    const satellite = Math.hypot((u-cx+.22)*5.8,(v-.68)*6);
    const depth = Math.max(0,1-Math.min(core,satellite)+.12*n);
    const t = Math.min(3,depth*2.85);
    const k = Math.min(2, Math.floor(t));
    const color = mixCol(palette[k],palette[k+1],t-k);
    const tread = .64*v + .36*Math.floor(v*4+.3)/4;
    const y = crown - (crown-base)*tread*(1-.35*rim) + .095*n*Math.sin(v*Math.PI);
    return [x0+(x1-x0)*u, y, back+(front-back)*v, -.24+.12*n, .85, .47, color, .03, 0];
  }
  let prev = Array.from({length:cols+1},(_,i)=>point(i,0));
  for(let j=1;j<=rows;j++) {
    const row = prev.map((_,i)=>point(i,j));
    for(let i=0;i<cols;i++) {
      for(const p of [prev[i],row[i],prev[i+1],prev[i+1],row[i],row[i+1]]) mb.pushVertex(...p);
    }
    prev = row;
  }
}

// Cap fresh fracture highlights without affecting windows or the plan material.
export function weatherRuin3D(mb, start, cold=false) {
  const a = mb.data;
  for(let i=start;i<a.length;i+=11) {
    // Preserve explicitly authored hearths only in warm ruins.
    if (a[i+10] < 0 || (!cold && (a[i+9] === 0 || a[i+9] === archFireMat))) continue;
    if (a[i+10]>0) a[i+10]=0;
    const g=a[i+7];
    if(cold || g>.21) {
      const ash=Math.min(.34,g*.94);
      a[i+6]=ash*1.21;
      a[i+7]=ash;
      a[i+8]=ash*.76;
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
    const localT = thick >= .16 ? Math.max(.16,Math.min(.22,thick*wedgeK)) : thick*wedgeK;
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
  // Architectural Pass 1: Flowing scalloped rubble mounds & street debris fans disabled
  // in favor of strict rectangular plinth framing, clean streets, and floor-by-floor structural decks.
  void fullMb; void plinthMb;
  const baseY = opts.baseY ?? 0.01;
  return () => baseY;
}

// ── Architectural Pass 1c: Detailed 1-464 Structural Breach, Hollow-Core PK Slab, Interior Rubble & Deep Ember Builders ──
//   - Zero razor-sharp 90° exterior cuts: stepped L/U panel teeth with half-blown windows, 0.24 m spalled concrete faces & bent #1d2024 rebar
//   - U-shaped jagged punch-throughs in 0.22 m hollow-core PK floor decks + interior crushed concrete/brick/charred timber debris (0 street rocks!)
//   - Compound-tilted (pitch 12°..26° + roll 3°..9°) ribbed PK slabs with soot undersides & rebar + chipped stepped room partitions
//   - Deep multi-layered ember crevices behind charred rafters & wide oblique gunpowder soot fans (ZERO flat orange rectangles!)

const archFloorAsh   = [.324,.285,.232];
const archFloorEdge  = [.383,.335,.277];
const archFloorAo    = [.074,.064,.053];
const archSoffitDark = [.096,.082,.066];
const archConcWall   = [.296,.252,.204];
const archConcMid    = [.363,.314,.258];
const archBrickMatte = [0.212, 0.124, 0.090]; // #5c3c2e .. #774d3b dusty fractured clay brick
const archBeamChar   = [0.024, 0.019, 0.015]; // #191512 charred dark-brown/black timber rafter/beam
const archRebarDark  = [.095,.073,.052];
const archSootDeep   = [.116,.101,.087];
const archSootMid    = [.158,.135,.110];
const archFlameBase = [1, 196 / 255, 92 / 255];
const archFlameEdge = [1, 145 / 255, 35 / 255];
const archFlameTip  = [1, 123 / 255, 28 / 255];
const archBounce    = [158 / 255, 71 / 255, 24 / 255];
export const archFireMat = -1; // PBR spec channel reserved for breach fire and its local bounce
const archAmberRefl  = [0.340, 0.145, 0.054]; // soft dark-amber inner fracture bounce (heat = 0.08..0.16)

function breachHash01(a, b, s = 17) {
  let h = (Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(s | 0, 2147483647)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// Unclamped bent 2-segment #1d2024 steel rebar rod (`0.25..0.65 m`, works in any local or world coordinate space!)
export function emitBreachRebarRod3D(mb, x0, y0, z0, dx, dy, dz, len1 = 0.24, bendY = -0.14, len2 = 0.20, col = archRebarDark) {
  const dl = Math.hypot(dx, dy, dz) || 1;
  const ux = dx / dl, uy = dy / dl, uz = dz / dl;
  const p0 = [x0, y0, z0];
  const p1 = [x0 + ux * len1, y0 + uy * len1, z0 + uz * len1];
  const dx2 = ux * 0.72, dy2 = uy * 0.48 + bendY * 2.8, dz2 = uz * 0.72;
  const dl2 = Math.hypot(dx2, dy2, dz2) || 1;
  const p2 = [p1[0] + (dx2 / dl2) * len2, p1[1] + (dy2 / dl2) * len2, p1[2] + (dz2 / dl2) * len2];
  emitSplitBar(mb, p0, p1, p2, 0.012, col);
}

// Softly feathered oblique gunpowder soot fan (`#0b0d10` core blending into dark charcoal soot, ONLY for solid exterior wall panels!)
export function emitSootPlumeFan3D(mb, face, planeCoord, uCenter, yBase, halfW = 0.42, height = 0.85, leanU = 0.18, seed = 1) {
  const isZ = face === 'S' || face === 'N';
  const sgn = (face === 'S' || face === 'E') ? 1 : -1;
  const outN = isZ ? [0, 0, sgn] : [sgn, 0, 0];
  const p = planeCoord + sgn * 0.011;
  const pt = (u, y) => isZ ? [u, y, p] : [p, y, u];
  const featherTip = [0.068, 0.074, 0.084];
  for (let t = 0; t <= 1; t++) {
    const off = (t === 0 ? -0.22 : 0.22) * halfW;
    const j = breachHash01(seed, t + 5, 91);
    const u0 = uCenter + off - halfW * 0.48;
    const u1 = uCenter + off + halfW * 0.48;
    const tipU = uCenter + leanU * (0.75 + 0.40 * j) + off * 0.55;
    const tipY = yBase + height * (t === 0 ? 1.02 : (0.78 + 0.20 * j));
    const midY = yBase + (tipY - yBase) * 0.46;
    ruinQuadWound(mb, pt(u0, yBase), pt(u1, yBase), pt((u1 + tipU) * 0.5, midY), pt((u0 + tipU) * 0.5, midY), archSootDeep, archSootDeep, archSootMid, archSootMid, 0.01, 0.0, outN);
    ruinTriWound(mb, pt((u0 + tipU) * 0.5, midY), pt((u1 + tipU) * 0.5, midY), pt(tipU, tipY), archSootMid, archSootMid, featherTip, 0.02, 0.0, outN);
  }
}

// Flush/recessed dark soot-charred concrete inter-slab fracture fissure (`0` raised mounds, `0` brown coal cones, `0` timber piles!).
// Living translucent flame tongues erupt directly out of the narrow dark soot-blackened concrete crack.
export function emitDeepEmberCrevice3D(mb, cx, yFloor, cz, rx, rz, height, seed, east = false) {
  const up = [0, 1, 0];
  const sootRim = [0.014, 0.016, 0.020];
  const sootInner = [0.024, 0.027, 0.032];
  const hotAmberLip = [0.64, 0.25, 0.07];
  const activeHot = height > 0;
  if (east) {
    // Recessed dark soot sill floor + narrow glowing floor-wall joint crack inside 3D window pocket (0 boxes, 0 brown lumps!)
    const xA = cx - rx * 0.85, xB = cx + rx * 0.75;
    const zA = cz - rz * 0.88, zB = cz + rz * 0.88;
    const yS = yFloor + 0.003;
    ruinQuadWound(mb, [xA, yS, zA], [xA, yS, zB], [xB, yS, zB], [xB, yS, zA], sootRim, sootRim, sootInner, sootInner, 0.02, 0.0, up);
    if (activeHot) {
      const sx0 = cx - rx * 0.34, sx1 = cx + rx * 0.24;
      const sz0 = cz - rz * 0.68, sz1 = cz + rz * 0.68;
      const yG = yFloor + 0.0045;
      ruinQuadWound(mb, [sx0, yG, sz0], [sx0, yG, sz1], [sx1, yG, sz1], [sx1, yG, sz0],
        hotAmberLip, archFlameEdge, archFlameBase, hotAmberLip, archFireMat, 0.74, up);
    }
    return;
  }

  // Flat octagonal dark gunpowder-soot scorch collar flush on the grey concrete slab (`yFloor + 0.0025`, ZERO 3D dome!)
  const SECT = 8;
  const outerPts = [], innerPts = [];
  for (let i = 0; i < SECT; i++) {
    const a = (i * Math.PI * 2) / SECT + (breachHash01(seed, i, 17) - 0.5) * 0.22;
    const rOut = 0.72 + 0.22 * breachHash01(seed, i, 31);
    const ca = Math.cos(a), sa = Math.sin(a);
    outerPts.push([cx + rx * rOut * ca, yFloor + 0.0022, cz + rz * rOut * sa]);
    innerPts.push([cx + rx * rOut * 0.38 * ca, yFloor + 0.0028, cz + rz * rOut * 0.38 * sa]);
  }
  const cHub = [cx, yFloor + 0.0030, cz];
  for (let i = 0; i < SECT; i++) {
    const j = (i + 1) % SECT;
    ruinQuadWound(mb, outerPts[i], outerPts[j], innerPts[j], innerPts[i], sootInner, sootInner, sootRim, sootRim, 0.02, 0.0, up);
    ruinTriWound(mb, innerPts[i], innerPts[j], cHub, sootRim, sootRim, sootRim, 0.01, 0.0, up);
  }
  if (!activeHot) return;

  // Narrow jagged concrete slab-joint fracture crack (`щель в плите перекрытия`, flush at yFloor + 0.004 m, 0 raised hump!)
  const yaw = (breachHash01(seed, 3, 71) - 0.5) * 1.15;
  const tx = Math.cos(yaw), tz = Math.sin(yaw);
  const nx = -tz, nz = tx;
  const halfLen = Math.max(0.22, Math.min(0.62, Math.max(rx, rz) * 0.76));
  const halfW = Math.max(0.036, Math.min(0.072, Math.min(rx, rz) * 0.22));
  const lipW = halfW * 1.85;
  const K = 4;
  const ptCrack = (sFrac, lat, dy) => {
    const u = (sFrac - 0.5) * 2 * halfLen;
    const kink = (sFrac > 0.05 && sFrac < 0.95) ? (breachHash01(seed, Math.round(sFrac * 10), 97) - 0.5) * 0.07 : 0;
    return [cx + tx * u + nx * (lat + kink), yFloor + dy, cz + tz * u + nz * (lat + kink)];
  };
  for (let k = 0; k < K; k++) {
    const s0 = k / K, s1 = (k + 1) / K;
    const w0 = (k === 0 ? 0.35 : 1.0), w1 = (k === K - 1 ? 0.35 : 1.0);
    const oL0 = ptCrack(s0, -lipW * w0, 0.0034), oL1 = ptCrack(s1, -lipW * w1, 0.0034);
    const iL0 = ptCrack(s0, -halfW * w0, 0.0038), iL1 = ptCrack(s1, -halfW * w1, 0.0038);
    const iR0 = ptCrack(s0,  halfW * w0, 0.0038), iR1 = ptCrack(s1,  halfW * w1, 0.0038);
    const oR0 = ptCrack(s0,  lipW * w0, 0.0034), oR1 = ptCrack(s1,  lipW * w1, 0.0034);
    ruinQuadWound(mb, oL0, oL1, iL1, iL0, sootRim, sootRim, hotAmberLip, hotAmberLip, archFireMat, 0.28, up);
    ruinQuadWound(mb, iR0, iR1, oR1, oR0, hotAmberLip, hotAmberLip, sootRim, sootRim, archFireMat, 0.28, up);
    ruinQuadWound(mb, iL0, iL1, iR1, iR0, archFlameEdge, archFlameBase, archFlameBase, archFlameEdge, archFireMat, 0.82, up);
  }
}

// Soft localized warm firelight bounce on nearby grey concrete & soot (tight radius, ZERO muddy brown wash across floors!).
function bakeBreachBounce(mb, start, fires) {
  const data = mb.data;
  const warmGlow = [0.68, 0.30, 0.09];
  for (let tri = start; tri < data.length; tri += 33) {
    if (data[tri + 9] === archFireMat || data[tri + 10] < 0) continue;
    let lit = false;
    for (let i = tri; i < tri + 33; i += 11) {
      let light = 0;
      for (const [x, y, z] of fires) {
        const dx = data[i] - x, dy = (data[i + 1] - y) * 1.45, dz = data[i + 2] - z;
        light = Math.max(light, 1 - (dx * dx + dy * dy + dz * dz) / 0.56);
      }
      if (light <= 0) continue;
      const kBlend = light * light * 0.34;
      for (let k = 0; k < 3; k++) {
        data[i + 6 + k] += (warmGlow[k] - data[i + 6 + k]) * kBlend;
      }
      lit = true;
      data[i + 10] = 0.10 + light * 0.14;
    }
    if (lit) data[tri + 9] = data[tri + 20] = data[tri + 31] = archFireMat;
  }
}

// Low-profile flat grey concrete spall & fallen plaster chips resting strictly on solid surviving floor slabs
// (`0` umbrella cones, `0` floating pyramids, `0` brown brick mounds, `0` stacked timber boxes!).
export function emitInteriorFloorDebris3D(mb, x0, x1, z0, z1, yFloor, seed = 1, opts = {}) {
  const { density = 1.0 } = opts;
  const spanX = x1 - x0, spanZ = z1 - z0;
  if (spanX < 0.36 || spanZ < 0.36) return;
  const chipCount = Math.max(1, Math.min(3, Math.round(((spanX * spanZ) / 2.6) * density)));
  const up = [0, 1, 0];

  for (let m = 0; m < chipCount; m++) {
    const u = 0.20 + 0.60 * breachHash01(seed, m * 7 + 1, 211);
    const v = 0.18 + 0.56 * breachHash01(seed, m * 7 + 2, 223);
    const mx = x0 + spanX * u;
    const mz = z0 + spanZ * v;
    const rw = Math.min(spanX * 0.26, 0.20 + 0.18 * breachHash01(seed, m, 239));
    const rd = Math.min(spanZ * 0.26, 0.18 + 0.16 * breachHash01(seed, m, 251));
    const th = 0.032 + 0.026 * breachHash01(seed, m, 263);
    const yaw = breachHash01(seed, m, 271) * Math.PI * 2;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const topC = shadeCol(mixCol(archFloorAsh, archConcMid, 0.42), 0.84 + 0.22 * breachHash01(seed, m, 277));
    const edgeC = shadeCol(archFloorEdge, 0.78 + 0.18 * breachHash01(seed, m, 283));
    const aoC = mixCol(topC, archSootDeep, 0.62);

    const N = 5;
    const topPts = [], botPts = [];
    for (let s = 0; s < N; s++) {
      const ang = (s / N) * Math.PI * 2 + 0.22 * breachHash01(seed + m * 11, s, 293);
      const radK = 0.76 + 0.30 * breachHash01(seed + m * 13, s, 307);
      const lx = Math.cos(ang) * rw * radK;
      const lz = Math.sin(ang) * rd * radK;
      const px = Math.max(x0 + 0.04, Math.min(x1 - 0.04, mx + lx * cy - lz * sy));
      const pz = Math.max(z0 + 0.04, Math.min(z1 - 0.04, mz + lx * sy + lz * cy));
      botPts.push([px, yFloor + 0.002, pz]);
      topPts.push([px, yFloor + th * (0.78 + 0.26 * ((s + m) & 1)), pz]);
    }
    for (let s = 1; s < N - 1; s++) {
      ruinTriWound(mb, topPts[0], topPts[s], topPts[s + 1], topC, shadeCol(topC, 0.94), topC, 0.06, 0.0, up);
    }
    for (let s = 0; s < N; s++) {
      const s1 = (s + 1) % N;
      const nOut = [topPts[s][0] + topPts[s1][0] - 2 * mx, 0.25, topPts[s][2] + topPts[s1][2] - 2 * mz];
      ruinQuadWound(mb, botPts[s], botPts[s1], topPts[s1], topPts[s], aoC, aoC, edgeC, edgeC, 0.07, 0.0, nOut);
    }
  }
}

// Helper: emit 0.22 m thick stepped/toothed concrete PK slab fracture fascia with round/oval PK hollow-core channels & bent #1d2024 rebar!
function emitPkSlabFractureEdge3D(mb, alongX, fixedCoord, u0, u1, yTop, thick, outSign, fCol, seed = 1, withCores = true, withRebar = true) {
  const span = u1 - u0;
  if (span < 0.08) return;
  const yBot = yTop - thick;
  const segs = Math.max(2, Math.min(8, Math.round(span / 0.26)));
  const du = span / segs;
  const outN = alongX ? [0, 0, outSign] : [outSign, 0, 0];
  const pt = (u, y, off = 0) => alongX ? [u, y, fixedCoord + outSign * off] : [fixedCoord + outSign * off, y, u];
  const coreVoidC = [0.006, 0.008, 0.011];
  const coreRimC  = mixCol(fCol, archSootDeep, 0.62);

  for (let s = 0; s < segs; s++) {
    const a0 = u0 + s * du, a1 = a0 + du;
    const jag0 = (s === 0 ? 0 : (breachHash01(seed, s, 401) - 0.35) * 0.065);
    const jag1 = (s === segs - 1 ? 0 : (breachHash01(seed, s + 1, 401) - 0.35) * 0.065);
    const cTop = shadeCol(fCol, 0.88 + 0.20 * breachHash01(seed, s, 409));
    const cBot = mixCol(cTop, archSootDeep, 0.42);
    const pBL = pt(a0, yBot, jag0), pBR = pt(a1, yBot, jag1);
    const pTR = pt(a1, yTop, jag1 * 0.7), pTL = pt(a0, yTop, jag0 * 0.7);
    ruinQuadWound(mb, pBL, pBR, pTR, pTL, cBot, cBot, cTop, cTop, 0.09, 0.0, outN);

    // Authentic round/oval 6-gon hollow-core PK concrete duct channel (`круглый/овальный канал пустотной плиты ПК`)
    if (withCores && du >= 0.16 && thick >= 0.16) {
      const um = (a0 + a1) * 0.5;
      const jm = (jag0 + jag1) * 0.46 + 0.007;
      const rxC = Math.min(0.066, du * 0.29);
      const ryC = Math.min(0.058, thick * 0.27);
      const ym = (yBot + yTop) * 0.5;
      const o0 = pt(um - rxC, ym, jm);
      const o1 = pt(um - rxC * 0.52, ym - ryC, jm);
      const o2 = pt(um + rxC * 0.52, ym - ryC, jm);
      const o3 = pt(um + rxC, ym, jm);
      const o4 = pt(um + rxC * 0.52, ym + ryC, jm);
      const o5 = pt(um - rxC * 0.52, ym + ryC, jm);
      ruinQuadWound(mb, o0, o1, o2, o3, coreRimC, coreVoidC, coreVoidC, coreRimC, 0.01, 0.0, outN);
      ruinQuadWound(mb, o0, o3, o4, o5, coreRimC, coreRimC, coreVoidC, coreVoidC, 0.01, 0.0, outN);
    }
    if (withRebar && ((s + seed) % 3 === 0)) {
      const ur = a0 + du * (0.35 + 0.30 * breachHash01(seed, s, 419));
      const lenA = 0.12 + 0.10 * breachHash01(seed, s, 421);
      const lenB = 0.09 + 0.09 * breachHash01(seed, s, 431);
      const rp = pt(ur, yBot + thick * 0.44, (jag0 + jag1) * 0.38);
      emitBreachRebarRod3D(mb, rp[0], rp[1], rp[2], outN[0] + (alongX ? 0.16 * ((s & 1) ? 1 : -1) : 0), -0.22, outN[2] + (!alongX ? 0.16 * ((s & 1) ? 1 : -1) : 0), lenA, -0.12, lenB);
    }
  }
}

function emitArchFloorDeck3D(mb, x0, x1, z0, z1, yTop, opts = {}) {
  const {
    thick = 0.22, // authentic 0.22 m reinforced hollow-core PK floor slab!
    aoN = true, aoS = false, aoW = true, aoE = false,
    fasciaS = true, fasciaE = false, fasciaW = false, fasciaN = false,
    uCutout = null, // 'front' | 'center' | 'right' | 'left' | null — ragged U-shaped punch-through looking 1-2 floors deeper!
    amberBox = null, // soft indirect amber bounce (NO flat orange rectangles!)
    tarTop = false,
    seed = 101
  } = opts;
  const spanX = x1 - x0, spanZ = z1 - z0;
  if (spanX < 0.12 || spanZ < 0.12) return;

  const baseC = tarTop ? [0.044, 0.049, 0.057] : archFloorAsh;
  const fCol = tarTop ? [0.165, 0.175, 0.188] : archFloorEdge;
  if (!tarTop && yTop<=.58 && !uCutout) {
    emitGroundDeck(mb,x0,x1,z0,z1,yTop,(x0+x1)/2);
    return;
  }
  const yBot = yTop - thick;

  // Subdivided 4x3 cellular grid so U-shaped floor breaches can drop out front/central cells while preserving rich corner AO!
  const NX = spanX >= 0.85 ? 4 : 2;
  const NZ = spanZ >= 0.85 ? 3 : 2;
  const xs = Array.from({ length: NX + 1 }, (_, i) => x0 + (spanX * i) / NX);
  const zs = Array.from({ length: NZ + 1 }, (_, j) => z0 + (spanZ * j) / NZ);

  const cellHole = (i, j) => {
    if (!uCutout || NX < 4 || NZ < 3) return false;
    if (uCutout === 'front') return (j === NZ - 1 && (i === 1 || i === 2)) || (j === NZ - 2 && i === 2 && ((seed & 1) === 0));
    if (uCutout === 'right') return (i >= NX - 2 && j >= 1) && !(i === NX - 2 && j === 1 && (seed & 1));
    if (uCutout === 'left')  return (i <= 1 && j >= 1) && !(i === 1 && j === 1 && (seed & 1));
    if (uCutout === 'center') return (j === 1 && (i === 1 || i === 2));
    return false;
  };

  const nearHoleVert = (ix, iz) => {
    if (!uCutout) return false;
    for (let dj = -1; dj <= 0; dj++) {
      for (let di = -1; di <= 0; di++) {
        const ci = ix + di, cj = iz + dj;
        if (ci >= 0 && ci < NX && cj >= 0 && cj < NZ && cellHole(ci, cj)) return true;
      }
    }
    return false;
  };

  const vAt = (ix, iz) => {
    const px = xs[ix], pz = zs[iz];
    const nearWall = (ix === 0 && aoW) || (ix === NX && aoE) || (iz === 0 && aoN) || (iz === NZ && aoS);
    const isCorner = ((ix === 0 && aoW) || (ix === NX && aoE)) && ((iz === 0 && aoN) || (iz === NZ && aoS));
    const atBreach = nearHoleVert(ix, iz);
    const aoK = isCorner ? 0.94 : (nearWall ? 0.69 : (atBreach ? 0.48 : 0.16 + 0.14 * breachHash01(seed, ix * 7 + iz, 443)));
    let col = mixCol(baseC, archFloorAo, aoK);
    let ht = 0.0;
    if (amberBox && px >= amberBox.x0 && px <= amberBox.x1 && pz >= amberBox.z0 && pz <= amberBox.z1) {
      col = mixCol(col, archAmberRefl, 0.18);
      ht = (amberBox.heat || 0.08) * 0.65;
    }
    return { p: [px, yTop, pz], b: [px, yBot, pz], c: col, ht };
  };

  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      if (cellHole(i, j)) continue;
      const a = vAt(i, j), b = vAt(i, j + 1), c = vAt(i + 1, j + 1), d = vAt(i + 1, j);
      const ht = Math.max(a.ht, b.ht, c.ht, d.ht);
      ruinQuadWound(mb, a.p, b.p, c.p, d.p, a.c, b.c, c.c, d.c, 0.05, ht, [0, 1, 0]);
      ruinQuadWound(mb, a.b, d.b, c.b, b.b, archSoffitDark, archSoffitDark, archSoffitDark, archSoffitDark, 0.02, 0.0, [0, -1, 0]);
      // Longitudinal PK slab seam groove on top of intact concrete bays
      if (!tarTop && (i === 1 || i === 2)) {
        const sx = xs[i];
        ruinQuadWound(mb, [sx - 0.018, yTop + 0.002, zs[j]], [sx - 0.018, yTop + 0.002, zs[j + 1]], [sx + 0.018, yTop + 0.002, zs[j + 1]], [sx + 0.018, yTop + 0.002, zs[j]], archFloorAo, archFloorAo, archFloorAo, archFloorAo, 0.02, 0.0, [0, 1, 0]);
      }
      // Internal U-cutout 0.22 m thick jagged PK fracture edges + hollow cores + rebar!
      if (j + 1 < NZ && cellHole(i, j + 1)) emitPkSlabFractureEdge3D(mb, true, zs[j + 1], xs[i], xs[i + 1], yTop, thick, 1, fCol, seed + i * 13 + j, !tarTop, true);
      if (j > 0 && cellHole(i, j - 1))      emitPkSlabFractureEdge3D(mb, true, zs[j], xs[i], xs[i + 1], yTop, thick, -1, fCol, seed + i * 17 + j, !tarTop, true);
      if (i + 1 < NX && cellHole(i + 1, j)) emitPkSlabFractureEdge3D(mb, false, xs[i + 1], zs[j], zs[j + 1], yTop, thick, 1, fCol, seed + i * 19 + j, !tarTop, true);
      if (i > 0 && cellHole(i - 1, j))      emitPkSlabFractureEdge3D(mb, false, xs[i], zs[j], zs[j + 1], yTop, thick, -1, fCol, seed + i * 23 + j, !tarTop, true);
    }
  }

  // Outer perimeter slab fracture fascias (always exposing 0.22 m PK hollow-core channels on broken concrete edges!)
  if (fasciaS) {
    for (let i = 0; i < NX; i++) {
      if (!cellHole(i, NZ - 1)) emitPkSlabFractureEdge3D(mb, true, z1, xs[i], xs[i + 1], yTop, thick, 1, fCol, seed + 50 + i, !tarTop, !tarTop);
    }
  }
  if (fasciaN) {
    for (let i = 0; i < NX; i++) {
      if (!cellHole(i, 0)) emitPkSlabFractureEdge3D(mb, true, z0, xs[i], xs[i + 1], yTop, thick, -1, fCol, seed + 60 + i, false, false);
    }
  }
  if (fasciaE) {
    for (let j = 0; j < NZ; j++) {
      if (!cellHole(NX - 1, j)) emitPkSlabFractureEdge3D(mb, false, x1, zs[j], zs[j + 1], yTop, thick, 1, fCol, seed + 70 + j, !tarTop, !tarTop);
    }
  }
  if (fasciaW) {
    for (let j = 0; j < NZ; j++) {
      if (!cellHole(0, j)) emitPkSlabFractureEdge3D(mb, false, x0, zs[j], zs[j + 1], yTop, thick, -1, fCol, seed + 80 + j, !tarTop, !tarTop);
    }
  }
}

// Physically grounded thin bent steel I-beam (`двутавр`) or cracked reinforced-concrete girder (`ЖБ балка`),
// seated into a bearing wall/column at `p0` and resting directly on a floor slab at `p1` (`0` stacked boxes!).
function emitBentStructuralBeam3D(mb, p0, p1, opts = {}) {
  const {
    kind = 'ibeam', // 'ibeam' | 'rc_girder'
    bendSag = 0.08,
    bendLat = 0.05,
    seed = 51
  } = opts;
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
  const L = Math.hypot(dx, dy, dz);
  if (L < 0.22) return;
  let hx = -dz, hz = dx;
  const hl = Math.hypot(hx, hz) || 1;
  hx /= hl; hz /= hl;
  const sgn = (seed & 1) ? 1 : -1;
  const tKink = 0.44 + 0.12 * breachHash01(seed, 1, 73);
  const pM = [
    p0[0] + dx * tKink + hx * bendLat * sgn,
    p0[1] + dy * tKink - bendSag,
    p0[2] + dz * tKink + hz * bendLat * sgn
  ];

  const emitSeg = (a, b, isRC) => {
    const sx = b[0] - a[0], sy = b[1] - a[1], sz = b[2] - a[2];
    const sl = Math.hypot(sx, sy, sz);
    if (sl < 0.05) return;
    const tx = sx / sl, ty = sy / sl, tz = sz / sl;
    let rx = -tz, rz = tx;
    const rl = Math.hypot(rx, rz);
    if (rl < 1e-4) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
    let ux = ty * rz, uy = tz * rx - tx * rz, uz = -ty * rx;
    if (uy < 0) { ux = -ux; uy = -uy; uz = -uz; rx = -rx; rz = -rz; }
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const at = (t, rOff, uOff) => [
      a[0] + sx * t + rx * rOff + ux * uOff,
      a[1] + sy * t + uy * uOff,
      a[2] + sz * t + rz * rOff + uz * uOff
    ];

    if (isRC) {
      const hw = 0.062, hh = 0.068;
      const cTop = archFloorEdge, cSide = archConcMid, cBot = archSootMid;
      ruinQuadWound(mb, at(0, -hw, hh), at(0, hw, hh), at(1, hw, hh), at(1, -hw, hh), cTop, cTop, cTop, cTop, 0.07, 0.0, [ux, uy, uz]);
      ruinQuadWound(mb, at(0, -hw, -hh), at(1, -hw, -hh), at(1, hw, -hh), at(0, hw, -hh), cBot, cBot, cBot, cBot, 0.02, 0.0, [-ux, -uy, -uz]);
      ruinQuadWound(mb, at(0, hw, -hh), at(1, hw, -hh), at(1, hw, hh), at(0, hw, hh), cBot, cBot, cSide, cSide, 0.06, 0.0, [rx, 0, rz]);
      ruinQuadWound(mb, at(1, -hw, -hh), at(0, -hw, -hh), at(0, -hw, hh), at(1, -hw, hh), cBot, cBot, cSide, cSide, 0.06, 0.0, [-rx, 0, -rz]);
    } else {
      const fw = 0.044, hh = 0.054, wt = 0.011;
      const flTop = [0.112, 0.120, 0.132];
      const flBot = [0.052, 0.056, 0.064];
      const webC  = [0.036, 0.040, 0.046];
      ruinQuadWound(mb, at(0, -fw, hh), at(0, fw, hh), at(1, fw, hh), at(1, -fw, hh), flTop, flTop, flTop, flTop, 0.18, 0.0, [ux, uy, uz]);
      ruinQuadWound(mb, at(0, -fw, hh - 0.012), at(1, -fw, hh - 0.012), at(1, fw, hh - 0.012), at(0, fw, hh - 0.012), flBot, flBot, flBot, flBot, 0.12, 0.0, [-ux, -uy, -uz]);
      ruinQuadWound(mb, at(0, -fw, -hh), at(0, fw, -hh), at(1, fw, -hh), at(1, -fw, -hh), flBot, flBot, flBot, flBot, 0.12, 0.0, [ux, uy, uz]);
      ruinQuadWound(mb, at(0, -fw, -hh - 0.010), at(1, -fw, -hh - 0.010), at(1, fw, -hh - 0.010), at(0, fw, -hh - 0.010), webC, webC, webC, webC, 0.08, 0.0, [-ux, -uy, -uz]);
      ruinQuadWound(mb, at(0, wt, -hh), at(1, wt, -hh), at(1, wt, hh), at(0, wt, hh), webC, webC, flBot, flBot, 0.12, 0.0, [rx, 0, rz]);
      ruinQuadWound(mb, at(1, -wt, -hh), at(0, -wt, -hh), at(0, -wt, hh), at(1, -wt, hh), webC, webC, flBot, flBot, 0.12, 0.0, [-rx, 0, -rz]);
    }
  };

  const isRC = kind === 'rc_girder';
  emitSeg(p0, pM, isRC);
  emitSeg(pM, p1, isRC);
  if (isRC) {
    emitBreachRebarRod3D(mb, pM[0], pM[1], pM[2], dx / L + hx * 0.25, -0.22, dz / L + hz * 0.25, 0.16, -0.10, 0.12);
  }
}

function emitArchPartitionWall3D(mb, alongX, fixedC, u0, u1, yBot, yTop, opts = {}) {
  const {
    thick = 0.16,
    material = 'concrete', // 'concrete' | 'plaster' | 'brick' | 'char' — muted soot-stained apartment plaster/concrete tones!
    doorU = null,
    doorW = 0.52,
    doorH = 0.58,
    fireHeat = 0.0,
    fractured = false,
    stump = false,
    stepRightH = null,
    stepLeftH = null,
    chipped = true,
    seed = 71
  } = opts;
  const span = u1 - u0, hFull = yTop - yBot;
  if (span < 0.16 || hFull < 0.14) return;
  const baseCol = material === 'char' ? archSootMid :
    material === 'concrete' ? archConcWall : archConcMid;
  const faceSpec = 0.05;
  const topCapC = [.232,.205,.171];
  void fireHeat;

  const normal = alongX ? [0, 0, 1] : [1, 0, 0];
  const end = alongX ? [1, 0, 0] : [0, 0, 1];
  const back = normal.map(n => -n), start = end.map(n => -n);
  const pt = (u, y, side) => {
    const v = fixedC + side * thick * 0.5;
    return alongX ? [u, y, v] : [v, y, u];
  };
  const emitSegRaw = (a0, a1, yb, yt, aoLeft, aoRight, rightTop = yt) => {
    if (a1 - a0 < 0.03 || Math.min(yt, rightTop) - yb < 0.03) return;
    const a = pt(a0, yb, 1), b = pt(a1, yb, 1), c = pt(a1, rightTop, 1), d = pt(a0, yt, 1);
    const e = pt(a0, yb, -1), f = pt(a1, yb, -1), g = pt(a1, rightTop, -1), h = pt(a0, yt, -1);
    const base = mixCol(baseCol, archSootDeep, 0.52);
    const crest = mixCol(baseCol, archSootDeep, 0.22);
    const bl = mixCol(base, archFloorAo, aoLeft), br = mixCol(base, archFloorAo, aoRight);
    const tl = mixCol(crest, archFloorAo, aoLeft * 0.65), tr = mixCol(crest, archFloorAo, aoRight * 0.65);
    ruinQuadWound(mb, a,b,c,d, bl,br,tr,tl, faceSpec, 0, normal);
    ruinQuadWound(mb, f,e,h,g, br,bl,tl,tr, faceSpec, 0, back);
    ruinQuadWound(mb, b,f,g,c, br,br,topCapC,topCapC, faceSpec, 0, end);
    ruinQuadWound(mb, e,a,d,h, bl,bl,topCapC,topCapC, faceSpec, 0, start);
    ruinQuadWound(mb, d,c,g,h, topCapC,topCapC,topCapC,topCapC, 0.05, 0, [0, 1, 0]);
    ruinQuadWound(mb, a,e,f,b, base,base,base,base, faceSpec, 0, [0,-1,0]);
  };

  const emitRun = (a0, a1, yb, ytStart, ytEnd, chipOuter = false) => {
    const len = a1 - a0;
    if (len < 0.04) return;
    if (!chipOuter || len < 0.32 || Math.abs(ytEnd - ytStart) < 0.05) {
      emitSegRaw(a0, a1, yb, ytStart, 0.42, 0.36);
      return;
    }
    const nSteps = Math.max(2, Math.min(4, Math.round(len / 0.38)));
    const du = len / nSteps;
    for (let s = 0; s < nSteps; s++) {
      const s0 = a0 + s * du, s1 = s0 + du;
      const t0 = s / nSteps, t1 = (s + 1) / nSteps;
      const chip0 = s === 0 ? 0 : (breachHash01(seed + Math.round(fixedC * 10), s, 509) - 0.5) * 0.09;
      const chip1 = s === nSteps - 1 ? 0 : (breachHash01(seed + Math.round(fixedC * 10), s + 1, 509) - 0.5) * 0.09;
      const yL = Math.max(yb + 0.14, Math.min(yTop, ytStart + (ytEnd - ytStart) * t0 + chip0));
      const yR = Math.max(yb + 0.14, Math.min(yTop, ytStart + (ytEnd - ytStart) * t1 + chip1));
      emitSegRaw(s0, s1, yb, (yL+yR)/2, s === 0 ? 0.48 : 0.18, s === nSteps - 1 ? 0.38 : 0.18);
    }
  };

  const lTopStart = stepLeftH != null ? Math.max(yBot + 0.22, yBot + stepLeftH) : yTop;
  const rTopEnd = stepRightH != null
    ? Math.max(yBot + 0.22, yBot + stepRightH)
    : (stump ? Math.max(yBot + 0.26, yBot + hFull * 0.46)
      : (fractured ? Math.max(yBot + 0.30, yBot + hFull * 0.58)
        : yTop));

  if (doorU != null && span >= doorW + 0.30 && hFull >= 0.46) {
    const d0 = Math.max(u0 + 0.15, Math.min(u1 - 0.15 - doorW, doorU - doorW * 0.5));
    const d1 = d0 + doorW;
    const dTop = Math.min(yTop - 0.10, yBot + Math.min(doorH, hFull * 0.78));
    emitRun(u0, d0, yBot, lTopStart, yTop, stepLeftH != null);
    const outerStartTop = Math.max(dTop + 0.11, Math.min(yTop, rTopEnd + (yTop - rTopEnd) * 0.55));
    emitRun(d1, u1, yBot, outerStartTop, rTopEnd, fractured || stump || stepRightH != null);
    const lintelTop = Math.min(yTop, outerStartTop);
    if (lintelTop - dTop >= 0.065) {
      emitSegRaw(d0, d1, dTop, lintelTop, 0.55, 0.55);
    }
    const jambDark = [0.028, 0.031, 0.036];
    const jThick = thick + 0.012;
    const jH = dTop - yBot;
    for (const ju of [d0 + 0.014, d1 - 0.014]) {
      mb.addBox(alongX ? ju : fixedC, yBot + jH * 0.5, alongX ? fixedC : ju,
        alongX ? 0.026 : jThick, jH, alongX ? jThick : 0.026, jambDark, { noBottom: true, spec: 0.03, heat: 0.0 });
    }
  } else {
    emitRun(u0, u1, yBot, lTopStart, rTopEnd, fractured || stump || stepRightH != null || stepLeftH != null);
  }

  if (fractured || stump || stepRightH != null) {
    const rp = pt(u1 - 0.02, Math.max(yBot + 0.16, rTopEnd - 0.06), 0);
    emitBreachRebarRod3D(mb, rp[0], rp[1], rp[2], end[0], -0.18, end[2], 0.15, -0.10, 0.11);
  }
}

// Procedural stepped L/U-shaped 1-464 exterior panel fracture edge with half-blown window jambs, 0.24 m concrete teeth & bent rebar!
export function emitStepped1464BreachEdge3D(mb, face, fixedCoord, baseU, dirU, plinthY, flStep, floorReachArr, seed = 801) {
  const isZ = face === 'S' || face === 'N';
  const sgn = (face === 'S' || face === 'E') ? 1 : -1;
  const outN = isZ ? [0, 0, sgn] : [sgn, 0, 0];
  const inN  = isZ ? [0, 0, -sgn] : [-sgn, 0, 0];
  const edgeN = isZ ? [dirU, 0, 0] : [0, 0, dirU];
  const wallT = 0.26;
  const backCoord = fixedCoord - sgn * wallT;
  const pt = (u, y, plane) => isZ ? [u, y, plane] : [plane, y, u];
  const panelC = panelConcrete1464(seed);
  const spallC = archFloorEdge;
  const frameC = [0.245, 0.240, 0.228];

  for (let fl = 0; fl < floorReachArr.length; fl++) {
    const reach = floorReachArr[fl];
    if (reach <= 0.08) continue;
    const y0 = plinthY + fl * flStep;
    const y1 = y0 + flStep;
    const uA = baseU;
    const uSillEnd = baseU + dirU * reach;
    const uPierEnd = baseU + dirU * Math.max(0.18, reach * 0.46);
    const wy0 = y0 + flStep * 0.24;
    const wy1 = y0 + flStep * 0.78;
    const cOut = mixCol(panelC, archSootDeep, 0.24 + 0.10 * (fl & 1));
    const cTop = mixCol(cOut, archSootDeep, 0.46);

    const emitBlock = (ua, ub, yb, yt) => {
      const lo = Math.min(ua, ub), hi = Math.max(ua, ub);
      if (hi - lo < 0.03 || yt - yb < 0.03) return;
      ruinQuadWound(mb, pt(lo, yb, fixedCoord), pt(hi, yb, fixedCoord), pt(hi, yt, fixedCoord), pt(lo, yt, fixedCoord), cOut, cOut, cTop, cTop, 0.10, 0.0, outN);
      ruinQuadWound(mb, pt(hi, yb, backCoord), pt(lo, yb, backCoord), pt(lo, yt, backCoord), pt(hi, yt, backCoord), archConcWall, archConcWall, archSootMid, archSootMid, 0.04, 0.0, inN);
      ruinQuadWound(mb, pt(dirU > 0 ? hi : lo, yb, fixedCoord), pt(dirU > 0 ? hi : lo, yb, backCoord), pt(dirU > 0 ? hi : lo, yt, backCoord), pt(dirU > 0 ? hi : lo, yt, fixedCoord), mixCol(spallC, archSootDeep, 0.35), mixCol(spallC, archSootDeep, 0.35), spallC, spallC, 0.12, 0.0, edgeN);
      ruinQuadWound(mb, pt(lo, yt, fixedCoord), pt(hi, yt, fixedCoord), pt(hi, yt, backCoord), pt(lo, yt, backCoord), spallC, spallC, mixCol(spallC, archSootDeep, 0.40), mixCol(spallC, archSootDeep, 0.40), 0.10, 0.0, [0, 1, 0]);
      const heel = dirU > 0 ? lo : hi;
      ruinQuadWound(mb, pt(heel,yb,fixedCoord),pt(heel,yt,fixedCoord),pt(heel,yt,backCoord),pt(heel,yb,backCoord),spallC,spallC,spallC,spallC,.08,0,edgeN.map(n=>-n));
      ruinQuadWound(mb, pt(lo,yb,fixedCoord),pt(lo,yb,backCoord),pt(hi,yb,backCoord),pt(hi,yb,fixedCoord),archSoffitDark,archSoffitDark,archSoffitDark,archSoffitDark,.04,0,[0,-1,0]);
    };

    // Toothed 0.26 m precast outer panel framing: spandrel sill + window pier + overhanging window lintel stub!
    emitBlock(uA, uSillEnd, y0, wy0);
    emitBlock(uA, uPierEnd, wy0, y1);
    if ((fl + seed) % 2 === 0 && reach >= 0.42) {
      emitBlock(uPierEnd, baseU + dirU * (reach * 0.78), wy1, y1 - 0.02);
    }
    const fPlane = fixedCoord - sgn * 0.055;
    ruinQuadWound(mb, pt(uPierEnd, wy0, fPlane), pt(uPierEnd + dirU * 0.032, wy0, fPlane), pt(uPierEnd + dirU * 0.024, wy1 * 0.99, fPlane), pt(uPierEnd, wy1 * 0.99, fPlane), frameC, frameC, mixCol(frameC, archSootDeep, 0.5), mixCol(frameC, archSootDeep, 0.5), 0.08, 0.0, outN);
    const rp1 = pt(uSillEnd, y0 + 0.15, (fixedCoord + backCoord) * 0.5);
    const rp2 = pt(uPierEnd, wy0 + 0.24, (fixedCoord + backCoord) * 0.5);
    emitBreachRebarRod3D(mb, rp1[0], rp1[1], rp1[2], edgeN[0], -0.16, edgeN[2], 0.16, -0.10, 0.12);
    emitBreachRebarRod3D(mb, rp2[0], rp2[1], rp2[2], edgeN[0], 0.10, edgeN[2], 0.18, -0.12, 0.12);
  }
}

// Honest 5-story 1-464 breached apartment frame for NE-1, NE-2 & eastern background blocks:
//   - Toothed 0.26 m outer panel framing
//   - 0.22 m horizontal PK hollow-core floor slabs on every tier with oval hollow-core ducts
//   - Full-height muted soot-stained plaster/concrete room partition walls with rectangular doorways & lintels
//   - 2 physically grounded inclined PK slab ramps + 2 bent steel I-beams, ZERO floating triangles, ZERO brown mounds!
export function emitOutskirtsArchitecturalBreach3D(mb, opts = {}) {
  const {
    x0 = 0, x1 = 2.4, z0 = 0, z1 = 3.6,
    baseY = 0.0,
    plinthTop = 0.50,
    floorStep = 0.816,
    minOpenFloor = 1,
    floors = 5,
    withFire = true,
    sagDir = 'E',
    seed = 901
  } = opts;
  const spanX = x1 - x0, spanZ = z1 - z0;
  const xm = x0 + spanX * 0.52;
  const zm = z0 + spanZ * 0.46;

  // Toothed 0.26 m outer precast panel shell framing the breach perimeter
  if (sagDir === 'E') {
    emitStepped1464BreachEdge3D(mb, 'S', z1 + 0.03, x0 - 0.04, 1, baseY + plinthTop + minOpenFloor * floorStep, floorStep,
      [0.88, 0.62, 0.46, 0.54, 0.34].slice(minOpenFloor), seed + 11);
    if (minOpenFloor === 0) {
      emitStepped1464BreachEdge3D(mb, 'S', z1 + 0.03, x1 + 0.04, -1, baseY + plinthTop, floorStep, [0.76, 0.48], seed + 17);
      emitStepped1464BreachEdge3D(mb, 'E', x1 + 0.03, z1 + 0.02, -1, baseY + plinthTop, floorStep, [1.15, 0.68, 0.38], seed + 19);
    }
  } else {
    emitStepped1464BreachEdge3D(mb, 'S', z1 + 0.03, x1 + 0.04, -1, baseY + plinthTop, floorStep, [0.0, 0.82, 0.54, 0.62, 0.36], seed + 23);
    emitStepped1464BreachEdge3D(mb, 'W', x0 - 0.03, z0 - 0.04, 1, baseY + plinthTop, floorStep, [0.0, 0.78, 0.52, 0.42, 0.28], seed + 37);
  }

  const yOpenBot = baseY + plinthTop + minOpenFloor * floorStep;
  const yRoof = baseY + plinthTop + floors * floorStep;
  const yRearCharTop = (sagDir === 'E' && minOpenFloor === 0)
    ? Math.min(yRoof - 0.04, baseY + plinthTop + 3.0 * floorStep)
    : (yRoof - 0.04);
  emitArchPartitionWall3D(mb, true, z0 + 0.10, x0 + 0.06, x1 - 0.06, yOpenBot, yRearCharTop, {
    thick: 0.16, material: 'char', chipped: false, seed: seed + 5
  });
  if (sagDir === 'E') {
    emitArchPartitionWall3D(mb, false, x0 + 0.08, z0 + 0.08, z1 - 0.10, yOpenBot, yRoof - 0.04, {
      thick: 0.16, material: 'concrete', doorU: (z0 + zm) * 0.5, chipped: false, seed: seed + 7
    });
  } else {
    emitArchPartitionWall3D(mb, false, x1 - 0.08, z0 + 0.08, z1 - 0.10, yOpenBot, yRoof - 0.04, {
      thick: 0.16, material: 'concrete', doorU: (zm + z1) * 0.5, chipped: false, seed: seed + 9
    });
  }

  const interiorStart = mb.data.length;
  const fires = [];
  const fireHearths = [];
  for (let fl = minOpenFloor; fl < floors; fl++) {
    const yFl = baseY + plinthTop + fl * floorStep;
    const isFireFl = withFire && (sagDir === 'E' ? (fl >= 1 && fl <= 3) : (fl === 1 || fl === 2));
    const uMode = fl >= 3 ? (sagDir === 'W' ? 'left' : (fl === 3 ? 'right' : 'front')) : null;
    emitArchFloorDeck3D(mb, x0 + 0.06, x1 - 0.06, z0 + 0.06, z1 - 0.06, yFl, {
      thick: 0.22,
      fasciaS: true,
      fasciaN: sagDir === 'E' && minOpenFloor === 0 && fl >= 3,
      fasciaE: sagDir === 'E',
      fasciaW: sagDir === 'W',
      uCutout: uMode,
      amberBox: isFireFl ? { x0: x0 + 0.14, x1: x1 - 0.14, z0: z0 + 0.14, z1: z1 - 0.16, heat: 0.10 } : null,
      seed: seed + fl * 29
    });
    if (fl>0 && fl <= floors - 2) {
      emitInteriorFloorDebris3D(mb, x0 + 0.22, x1 - 0.22, z0 + 0.22, zm - 0.08, yFl, seed + fl * 41, { density: 0.9 });
    }
    if (isFireFl) {
      const west = sagDir === 'W';
      const fx = west ? (fl === 1 ? x0 + spanX * 0.34 : x1 - spanX * 0.34)
        : (fl === 1 ? xm - 0.22 : fl === 2 ? xm + 0.28 : x0 + 0.56);
      const fz = z1 - (fl === 1 ? 0.44 : 0.38);
      const radius = [0.36, 0.48, 0.42, 0.40][fl] || 0.40;
      const height = [0.62, 0.88, 0.78, 0.68][fl] || 0.72;
      fires.push([fx, yFl + 0.18, fz]);
      emitDeepEmberCrevice3D(mb, fx, yFl, fz, radius, 0.28, floorStep * height, seed + fl * 53);
      fireHearths.push({
        x: fx,
        y: yFl + 0.02,
        z: fz,
        rx: radius * 0.94,
        rz: 0.28,
        height: floorStep * height * (west ? 1.34 : 1.24),
        leanX: west ? -0.12 : 0.14,
        leanZ: 0.12,
        tongues: 6,
        intensity: west ? 1.20 : 1.16,
        smokeTransition: fl >= (west ? 1 : 2),
        seed: seed + fl * 53
      });
      if (west && fl === 1) {
        const fx2 = x1 - 0.54, fz2 = zm + 0.18;
        fires.push([fx2, yFl + 0.16, fz2]);
        emitDeepEmberCrevice3D(mb, fx2, yFl, fz2, 0.32, 0.24, floorStep * 0.72, seed + 197);
        fireHearths.push({
          x: fx2,
          y: yFl + 0.02,
          z: fz2,
          rx: 0.30,
          rz: 0.24,
          height: floorStep * 0.92,
          leanX: -0.10,
          leanZ: 0.14,
          tongues: 5,
          intensity: 1.16,
          smokeTransition: true,
          seed: seed + 197
        });
      }
    }

    if (fl===floors-1) {
      // Leave the remaining roof attached to the return wall. The fallen
      // strip bears on the rear deck, away from the fire in the open bays.
      const left=sagDir==='E';
      const a=left ? x0+.05 : xm-.24, b=left ? xm+.28 : x1-.05;
      emitSlabFragment(mb,a,b,z0+.04,zm+.38,yRoof-.01,yRoof-.16,seed,true,.18);
      emitSlabFragment(mb,a+.06,b-.08,zm-.42,z1-.16,yFl+.48,yFl+.10,seed+37);
      emitArchPartitionWall3D(mb,true,zm-.35,a,b,yFl,yFl+.42,{
        material:'char',stepRightH:.19,seed:seed+391
      });
      continue;
    }
    const hCeil = floorStep - .22;
    emitArchPartitionWall3D(mb, true, zm, x0 + 0.08, x1 - 0.08, yFl, yFl + hCeil, {
      material: (fl & 1) ? 'plaster' : 'concrete',
      doorU: xm + ((fl & 1) ? -0.28 : 0.24),
      stepRightH: (sagDir === 'E' && fl >= 3) ? hCeil * 0.52 : null,
      stepLeftH: (sagDir === 'W' && fl >= 3) ? hCeil * 0.52 : null,
      seed: seed + fl * 71
    });
    emitArchPartitionWall3D(mb, false, xm, z0 + 0.10, z1 - 0.12, yFl, yFl + hCeil, {
      material: (fl & 1) ? 'concrete' : 'char',
      doorU: (zm + z1 - 0.12) * 0.5,
      stepRightH: fl >= 2 ? hCeil * 0.56 : hCeil * 0.84,
      seed: seed + fl * 83
    });
  }

  if (fires.length) bakeBreachBounce(mb, interiorStart, fires);
  return fireHearths;
}

// Backwards-compatible export for irregular broken slab/panel shards (zero grille cutouts, zero boxes!)
export function brokenPanel(mb, from, to, width, seed, kind = 'floor', crossSlope = 0) {
  addIrregularSlabShard3D(mb, {
    from,
    to,
    width: kind === 'beam' ? Math.max(0.45, width) : width,
    crossSlope,
    kind: kind === 'tar' ? 'tar' : (kind === 'window' || kind === 'half' ? 'panel_jamb' : 'slab'),
    thick:.20, rebars: kind === 'tar' ? 1 : 2,
    seed
  });
}

// Keep the opening, hearth and smoke anchored to the same roof bay.
export const NW_BURN = Object.freeze({ x: -5.05, z: -4.65, rx: 1.16, rz: 1.43, depth: 1.16 });

export function emitRoofBurn3D(mb, roof) {
  const { x, z, rx, rz, depth } = NW_BURN;
  const floor = roof - depth;
  const x0 = x - rx, x1 = x + rx;
  const z0 = z - rz, z1 = z + rz;
  const craterStart = mb.data.length;

  // 1) Exposed 5th-floor grey soot-stained concrete apartment perimeter walls & flat 5F concrete floor slab (`0` circular tub, `0` brown mounds!)
  emitArchFloorDeck3D(mb, x0 - 0.04, x1 + 0.04, z0 - 0.04, z1 + 0.04, floor + 0.02, {
    thick: 0.18, fasciaS: false, seed: 881
  });
  emitArchPartitionWall3D(mb, true, z0 + 0.06, x0, x1, floor + 0.02, roof - 0.21, {
    thick: 0.14, material: 'char', chipped: false, seed: 882
  });
  emitArchPartitionWall3D(mb, true, z1 - 0.06, x0, x1, floor + 0.02, roof - 0.21, {
    thick: 0.14, material: 'concrete', chipped: false, seed: 883
  });
  emitArchPartitionWall3D(mb, false, x0 + 0.06, z0, z1, floor + 0.02, roof - 0.21, {
    thick: 0.14, material: 'plaster', chipped: false, seed: 884
  });
  emitArchPartitionWall3D(mb, false, x1 - 0.06, z0, z1, floor + 0.02, roof - 0.21, {
    thick: 0.14, material: 'char', doorU: z + 0.12, chipped: false, seed: 885
  });
  // Interior 5F apartment room partition wall with rectangular doorway & concrete lintel crossing the breached bay!
  emitArchPartitionWall3D(mb, true, z - 0.28, x0 + 0.10, x1 - 0.10, floor + 0.02, roof - 0.24, {
    thick: 0.16, material: 'plaster', doorU: x + 0.22, stepRightH: depth * 0.56, seed: 886
  });

  // 2) Stepped orthogonal/jagged 0.22 m precast PK roof slab remnants around the 2-bay roof punch-through (oval hollow-core ducts + rebar!)
  const emitRoofStub = (sx0, sx1, sz0, sz1, fS, fN, fE, fW, sd) => {
    emitArchFloorDeck3D(mb, sx0, sx1, sz0, sz1, roof + 0.001, {
      thick: 0.22, tarTop: true, aoN: false, aoS: false, aoW: false, aoE: false,
      fasciaS: false, fasciaN: false, fasciaE: false, fasciaW: false, seed: sd
    });
    if (fS) emitPkSlabFractureEdge3D(mb, true, sz1, sx0, sx1, roof + 0.001, 0.22, 1, archFloorEdge, sd + 3, true, true);
    if (fN) emitPkSlabFractureEdge3D(mb, true, sz0, sx0, sx1, roof + 0.001, 0.22, -1, archFloorEdge, sd + 5, true, true);
    if (fE) emitPkSlabFractureEdge3D(mb, false, sx1, sz0, sz1, roof + 0.001, 0.22, 1, archFloorEdge, sd + 7, true, true);
    if (fW) emitPkSlabFractureEdge3D(mb, false, sx0, sz0, sz1, roof + 0.001, 0.22, -1, archFloorEdge, sd + 9, true, true);
  };
  // Asymmetric stepped PK slab stubs framing the irregular structural breach (left bay torn deeper than right bay!)
  emitRoofStub(x0 - 0.02, x - 0.04, z0 - 0.02, z0 + 0.34, true, false, true, false, 811);
  emitRoofStub(x - 0.04, x1 + 0.02, z0 - 0.02, z0 + 0.64, true, false, false, true, 821);
  emitRoofStub(x0 - 0.02, x + 0.14, z1 - 0.56, z1 + 0.02, false, true, true, false, 831);
  emitRoofStub(x + 0.14, x1 + 0.02, z1 - 0.28, z1 + 0.02, false, true, false, false, 841);
  emitRoofStub(x0 - 0.02, x0 + 0.38, z0 + 0.34, z1 - 0.56, false, false, true, false, 851);
  emitRoofStub(x1 - 0.30, x1 + 0.02, z0 + 0.64, z1 - 0.28, false, false, false, true, 861);


  // 4) Flush dark soot-charred concrete slab-joint cracks from which living VFX flames erupt cleanly (ZERO brown mounds!)
  emitDeepEmberCrevice3D(mb, x + 0.12, floor + 0.022, z + 0.10, 0.56, 0.62, 1.88, 887);
  emitDeepEmberCrevice3D(mb, x - 0.20, floor + 0.022, z - 0.42, 0.42, 0.42, 1.42, 888);
  bakeBreachBounce(mb, craterStart, [[x + 0.12, floor + 0.24, z + 0.10], [x - 0.20, floor + 0.22, z - 0.42]]);
}

function emitChippedVent(mb, x, y, z, damaged=false) {
  const wall = [.235,.245,.259], cap = [.157,.167,.179], soot = [.066,.070,.078];
  // Clipped front corner exposes aggregate through the soot on the casing.
  const ring = (dy,pad,chip) => {
    const w=.36+pad, d=.235+pad;
    return [[-w,-d],[-w,d],[w-chip,d],[w,d-chip],[w,-d]].map(([u,v])=>[x+u,y+dy,z+v]);
  };
  const body=ring(0,0,.036), crown=ring(.49,0,damaged ? .24 : .125);
  const lip=ring(.49,.042,.16), lid=ring(.55,.042,damaged ? .25 : .16);
  for(let i=0;i<5;i++) {
    const j=(i+1)%5, tone=i===2 ? archFloorEdge : wall;
    ruinQuadWound(mb,body[i],body[j],crown[j],crown[i],cap,tone,tone,soot,.08,0);
    mb.addQuad(lip[i],lip[j],lid[j],lid[i],cap,.08,0);
    mb.addTri(lid[i],lid[j],[x,y+.55,z],soot,.05,0);
  }
  const face=z+.24;
  mb.addQuad([x-.268,y+.08,face],[x+.113,y+.08,face],[x+.113,y+.42,face],[x-.268,y+.42,face],archSootDeep,.02,0);
  for(let i=0;i<5;i++) {
    const h=y+.112+i*.06;
    if(damaged && i===3) continue;
    mb.addQuad([x-.25,h,face+.035],[x+.1,h,face+.035],[x+.1,h+.026,face+.008],[x-.25,h+.026,face+.008],wall,.1,0);
  }
  if(damaged) emitBreachRebarRod3D(mb,x+.21,y+.48,z+.11,.55,.78,.3,.18,-.24,.15);
}

// The torn PK bays run out at different depths. Shade the rear of each
// slab into the niche, leaving the concrete web between its cores exposed.
function emitBrokenBay(mb, x, y, z, ends) {
  const shadow=[.078,.082,.09], edge=[.29,.30,.31];
  for(let i=0;i<ends.length;i++) {
    const l=x+i*.325, r=l+.325;
    const depth=ends[i], h=y-.031*(i%3)-.048*depth;
    const tear=.115*(breachHash01(1321,i,ends.length)-.5);
    const a=[l,y,z], b=[r,y,z], c=[r,h-.023,z+depth+tear], d=[l,h,z+depth];
    const low=p=>[p[0],p[1]-.192,p[2]];
    ruinQuadWound(mb,a,d,c,b,shadow,archFloorAsh,archConcMid,shadow,.08,0,[0,1,0]);
    ruinQuadWound(mb,low(d),low(c),c,d,archConcMid,archConcWall,edge,edge,.08,0,[0,0,1]);
    ruinQuadWound(mb,low(b),b,c,low(c),shadow,shadow,edge,archConcWall,.06,0,[1,0,0]);
    ruinQuadWound(mb,low(a),low(d),d,a,shadow,archConcWall,archConcMid,shadow,.06,0,[-1,0,0]);
    ruinQuadWound(mb,low(a),low(b),low(c),low(d),shadow,shadow,archConcWall,archConcMid,.04,0,[0,-1,0]);
    const chip=[l+.059,h-.035,z+depth+.024];
    ruinTriWound(mb,d,[l+.139,h-.01,z+depth+.428*tear],chip,edge,archConcMid,archConcWall,.07,0,[0,0,1]);
    for (const u of [.082,.236]) {
      const p=(dx,dy)=>[l+u+dx,h-.106+dy,z+depth+tear*(u+dx)/.325+.004];
      mb.addQuad(p(-.054,-.038),p(.054,-.038),p(.046,.039),p(-.047,.039),archSootDeep,.02,0);
    }
    if(i%2===0) emitBreachRebarRod3D(mb,l+.15,h-.15,z+depth+tear*.46,.21*i,-.18,1,.13,-.16,.10);
  }
}

// All first-floor zones are disjoint regions of one level deck. Partition
// openings get a narrow stone threshold at exactly the same elevation.
function emitGroundDeck(mb,x0,x1,z0,z1,y,entry) {
  const l=Math.max(x0,entry-.37), r=Math.min(x1,entry+.37);
  const strip=(a,b,c,d,col)=>{
    // Indoor diffuse fill (-25) is independent of sun and wet exterior panels.
    if(b>a && d>c) mb.addQuad([a,y,c],[a,y,d],[b,y,d],[b,y,c],col,0,-25);
  };
  const room=[.164,.141,.117], hall=[.143,.126,.106], sill=[.175,.153,.125];
  strip(x0,l,z0,z1,room);
  strip(r,x1,z0,z1,room);
  strip(l,r,z0,z1-.11,hall);
  strip(l,r,z1-.11,z1,sill);
  mb.addQuad([x0,y-.18,z1],[x1,y-.18,z1],[x1,y,z1],[x0,y,z1],archConcWall,.04,-17);
}

function scatterChips(mb,x,y,z,count,seed) {
  for(let i=0;i<count;i++) {
    const pick=k=>breachHash01(seed,i,k);
    const u=x+1.47*(pick(3)-.5), v=z+.94*(pick(7)-.5), a=pick(13)*6.28;
    const r=.026+.065*pick(11);
    const tip=[u+.21*r,y+r*.69,v];
    for (let j=0;j<4;j++) {
      const point=k=>[u+Math.cos(a+k*Math.PI/2)*r,y-.008,v+Math.sin(a+k*Math.PI/2)*r*.67];
      mb.addTri(point(j+1),point(j),tip,shadeCol(archFloorAsh,.67+.55*pick(17+j)),.06,-17);
    }
  }
}

function emitCollapseDebris(mb,x,y,z,seed) {
  scatterChips(mb,x,y,z,24,seed);
}

function addApartmentBreach(mb) {
  // Honest 5-story 1-464 breached apartment cross-section for `front_left_6x2` (`x = 1..5, y = 8..9`, anchor `(5, 9)` at `wx = 11.0, wz = 19.0`):
  //   - Toothed 0.26 m outer precast panel shell framing the diagonal breach
  //   - Crisp 0.22 m horizontal PK hollow-core floor slabs on all 5 tiers (with oval hollow-core channels on broken fascias)
  //   - Full-height floor-to-ceiling muted soot-stained plaster/concrete room partitions with rectangular doorways & lintels
  const pTop = 0.51;
  const fStep = PANEL_STEP; // 0.816 m
  const zN = -2.52, zS = 0.52;
  const xE = 0.85;
  const xMid = -0.48;
  const zMid = -1.04;

  // Surviving NW tar roof bay on (4, 8).
  //    Finished with crisp 0.20 m hollow-core PK concrete slab fracture edges (ZERO hanging black origami triangles!)
  const roof = PANEL_WALL_H;
  emitArchFloorDeck3D(mb, -3.00, -1.92, zN, -1.12, roof, {
    thick: 0.20, tarTop: true, aoN: false, aoW: false, fasciaE: false, fasciaS: false, seed: 1201
  });
  emitPkSlabFractureEdge3D(mb, true, -1.12, -3.00, -1.92, roof, 0.20, 1, archFloorEdge, 1203, true, true);
  emitPkSlabFractureEdge3D(mb, false, -1.92, zN, -1.12, roof, 0.20, 1, archFloorEdge, 1205, true, true);
  emitArchPartitionWall3D(mb, true, zN + 0.08, -3.00, -1.45, roof, roof + 0.15, {
    thick: 0.16, material: 'concrete', chipped: true, seed: 1207
  });
  emitChippedVent(mb, -2.51, roof, -1.96);

  // Outer toothed 0.26 m precast panel framing along South breach face & rear/east interior bearing wall linings
  emitStepped1464BreachEdge3D(mb, 'S', zS - 0.02, -3.00, 1, pTop + fStep, fStep, [1.52, 0.86, 0.44], 1223);
  emitArchPartitionWall3D(mb, true, zN + 0.12, -2.96, xE - 0.08, pTop, pTop + 3 * fStep - 0.04, {
    thick: 0.24, material: 'plaster', chipped: false, seed: 1225
  });
  emitArchPartitionWall3D(mb, true, zN + 0.12, -2.96, -0.35, pTop + 3 * fStep, roof - 0.20, {
    thick: 0.24, material: 'concrete', stepRightH: fStep * 0.72, seed: 1226
  });
  emitArchPartitionWall3D(mb, false, xE - 0.10, zN + 0.12, zS - 0.14, pTop, pTop + 2 * fStep - 0.04, {
    thick: 0.24, material: 'concrete', doorU: -1.78, stepRightH: fStep * 0.72, seed: 1227
  });
  emitArchPartitionWall3D(mb, false, xE - 0.10, zN + 0.12, zMid + 0.12, pTop + 2 * fStep, pTop + 3 * fStep + 0.44, {
    thick: 0.24, material: 'plaster', stepRightH: fStep * 0.48, seed: 1229
  });

  // 2) Terraced 0.22 m hollow-core PK floor slabs across all 5 tiers (1F..5F) — stepped back upward like city_approved_ref.jpeg
  //    so ALL 5 apartment levels, room partitions & doorways are clearly visible without upper floor lids hiding lower stories!
  emitGroundDeck(mb,-2.98,xE-.06,zN+.10,zS-.08,pTop,-1.12);
  emitCollapseDebris(mb,-.56,pTop+fStep,-1.82,1241);

  const interiorStart = mb.data.length;
  // 2F PK floor deck (`y = 1.326 m`)
  emitArchFloorDeck3D(mb, -2.30, xE - 0.07, zN + 0.10, zS - 0.08, pTop + 1 * fStep, {
    thick: 0.22, fasciaS: true, fasciaE: true, uCutout: 'right',
    amberBox: { x0: -2.05, x1: xMid + 0.20, z0: zN + 0.14, z1: zS - 0.14, heat: 0.10 },
    seed: 1249
  });
  emitInteriorFloorDebris3D(mb, -2.10, xMid - 0.12, zN + 0.24, zMid - 0.12, pTop + 1 * fStep, 1259, { density: 0.85 });
  const hearth2 = [-1.22, pTop + fStep, -0.06];
  emitDeepEmberCrevice3D(mb, ...hearth2, 0.42, 0.32, 0.62, 1273);
  const hearth2b = [-1.74, pTop + fStep, -0.42];
  emitDeepEmberCrevice3D(mb, ...hearth2b, 0.30, 0.26, 0.48, 1275);

  // 3F PK floor deck (`y = 2.142 m`) — U-punched front bay exposing 2F fire & 3F apartment rooms
  emitArchFloorDeck3D(mb, -2.62, xE - 0.08, zN + 0.10, zS - 0.08, pTop + 2 * fStep, {
    thick: 0.22, fasciaS: true, fasciaE: true, uCutout: 'front',
    amberBox: { x0: -2.20, x1: xMid + 0.22, z0: zN + 0.14, z1: -0.30, heat: 0.10 },
    seed: 1277
  });
  emitInteriorFloorDebris3D(mb, -2.35, xE - 0.30, zN + 0.24, zMid - 0.12, pTop + 2 * fStep, 1283, { density: 0.85 });
  const hearth3 = [-0.94, pTop + 2 * fStep, -1.38];
  emitDeepEmberCrevice3D(mb, ...hearth3, 0.48, 0.28, 0.66, 1289);

  // 4F PK floor deck (`y = 2.958 m`) — terraced back (`z <= -0.32` on west, `z <= zMid` on east) so 3F & 4F rooms/doorways read cleanly!
  emitArchFloorDeck3D(mb, -2.96, -1.56, zN + 0.10, zS - 0.18, pTop + 3 * fStep, {
    thick: 0.22, fasciaS: true, fasciaE: true, uCutout: 'right', seed: 1291
  });
  emitArchFloorDeck3D(mb, -1.56, xE - 0.08, zN + 0.10, zMid + 0.02, pTop + 3 * fStep, {
    thick: 0.22, fasciaS: true, fasciaE: false, seed: 1297
  });
  emitInteriorFloorDebris3D(mb, -2.75, -0.62, zN + 0.24, zMid - 0.14, pTop + 3 * fStep, 1301, { density: 0.80 });

  // 5F PK floor deck (`y = 3.774 m`) — compact rear-west apartment bay (`lx = -2.98..-1.56, lz = zN + 0.10..-0.86`) under the NW roof!
  emitArchFloorDeck3D(mb, -2.98, -1.56, zN + 0.10, -0.86, pTop + 4 * fStep, {
    thick: 0.22, fasciaS: true, fasciaE: true, uCutout: null, seed: 1303
  });

  // 3) Full-height floor-to-ceiling muted plaster/concrete apartment partition walls with rectangular doorways & lintels across 1F..5F!
  for (let fl = 1; fl <= 5; fl++) {
    const y0 = pTop + (fl - 1) * fStep;
    const hCeil = fl === 5 ? (roof - y0 - 0.20) : (fStep - 0.22);
    const xWestWall = fl === 5 ? -2.94 : (-1.42 - (fl - 1) * 0.42);
    emitArchPartitionWall3D(mb, false, xWestWall, zN + 0.12, fl === 5 ? -0.90 : (fl === 4 ? -0.22 : (zS - 0.14)), y0, y0 + hCeil, {
      material: (fl & 1) ? 'plaster' : 'concrete',
      doorU: fl <= 4 ? -1.78 : -1.82,
      stepRightH: fl >= 3 ? hCeil * 0.62 : null,
      seed: 1319 + fl * 7
    });

    // Longitudinal apartment corridor spine partition (`lz = -1.04`) with clear rectangular room doorways!
    const xSpEnd = fl === 5 ? -1.58 : (fl === 4 ? -0.42 : (xE - 0.12));
    if (xSpEnd > xWestWall + 0.44) {
      emitArchPartitionWall3D(mb, true, zMid, xWestWall + 0.08, xSpEnd, y0, y0 + hCeil, {
        material: (fl % 2 === 0) ? 'plaster' : 'concrete',
        doorU: fl === 5 ? -2.28 : (fl === 4 ? -1.68 : (fl % 2 === 0 ? -1.18 : 0.06)),
        stepRightH: fl >= 4 ? hCeil * 0.64 : null,
        seed: 1361 + fl * 11
      });
    }

    // Transverse inter-room partitions (`lx = -0.48` on 1F..4F, plus `lx = -1.58` on 3F..5F) with doorways!
    if (fl <= 4) {
      const zEndT = fl === 4 ? (zMid + 0.04) : (fl === 3 ? (zS - 0.34) : (zS - 0.16));
      emitArchPartitionWall3D(mb, false, xMid, zN + 0.12, zEndT, y0, y0 + hCeil, {
        material: (fl === 2) ? 'char' : 'plaster',
        doorU: -1.76,
        stepRightH: fl >= 3 ? hCeil * 0.58 : hCeil * 0.84,
        seed: 1399 + fl * 13
      });
    }
    if (fl >= 3) {
      emitArchPartitionWall3D(mb, false, -1.58, zN + 0.12, fl === 5 ? -1.02 : (fl === 4 ? -0.35 : -0.15), y0, y0 + hCeil, {
        material: 'concrete',
        doorU: -1.80,
        stepRightH: fl === 5 ? hCeil * 0.62 : hCeil * 0.76,
        seed: 1411 + fl * 5
      });
    }
  }

  bakeBreachBounce(mb, interiorStart, [
    [hearth2[0], hearth2[1] + 0.18, hearth2[2]],
    [hearth2b[0], hearth2b[1] + 0.16, hearth2b[2]],
    [hearth3[0], hearth3[1] + 0.18, hearth3[2]]
  ]);

  return {
    x: -1.04,
    y: pTop + 2.46 * fStep,
    z: -0.68,
    phase: 0.13,
    scale: 1.06,
    kind: 'smolder',
    hearths: [
      { x: hearth2[0],  y: hearth2[1] + 0.02,  z: hearth2[2],  rx: 0.40, rz: 0.34, height: 0.88, leanX: 0.08,  leanZ: 0.12, tongues: 7, intensity: 1.20, smokeTransition: true,  seed: 1273 },
      { x: hearth2b[0], y: hearth2b[1] + 0.02, z: hearth2b[2], rx: 0.28, rz: 0.25, height: 0.62, leanX: 0.12,  leanZ: 0.10, tongues: 5, intensity: 1.08, smokeTransition: false, seed: 1275 },
      { x: hearth3[0],  y: hearth3[1] + 0.02,  z: hearth3[2],  rx: 0.48, rz: 0.28, height: 0.92, leanX: 0.10,  leanZ: 0.14, tongues: 7, intensity: 1.22, smokeTransition: true,  seed: 1289 }
    ]
  };
}

// A solid section of a precast deck. The two end heights are measured at
// the bearing edges. Each facet of the snapped nose has its own exposed core.
function emitSlabFragment(mb,x0,x1,z0,z1,y0,y1,seed,tar=false,thick=.13) {
  const k=breachHash01(seed,9,51);
  const outline=[[0,0],[1,0],[1,.57+.39*k],[.72,.68+.3*k],
    [.48+.13*k,.52+.29*k],[.18+.19*k,1],[0,.91-.39*k]];
  // A north-facing cantilever reverses the winding of the outline in XZ.
  if (z1<z0) outline.reverse();
  const at=(u,v,dy=0)=>[x0+(x1-x0)*u,y0+(y1-y0)*v+dy,z0+(z1-z0)*v];
  const top=tar ? [.119,.107,.092] : [.328,.28,.229];
  const core=[.247,.211,.17], ash=[.122,.108,.092];
  const above=at(.5,.43), below=at(.5,.43,-thick);
  const rim=outline.map(([u,v])=>at(u,v));
  const base=outline.map(([u,v])=>at(u,v,-thick));
  for(let i=0;i<rim.length;i++){
    const j=(i+1)%rim.length, a=rim[i], b=rim[j];
    const outward=[b[2]-a[2],0,a[0]-b[0]];
    const edge=shadeCol(core,.76+.54*breachHash01(seed,i,92));
    const scar=shadeCol(top,.72+.32*breachHash01(seed,i,57));
    ruinTriWound(mb,above,a,b,top,scar,top,.045,0,[0,1,0]);
    ruinTriWound(mb,below,base[i],base[j],ash,ash,ash,.035,0,[0,-1,0]);
    ruinQuadWound(mb,a,b,base[j],base[i],edge,edge,ash,core,.05,0,outward);
  }
}

function addGuttedCourt(mb) {
  // Clean 1-464 gutted apartment bowl for `east_back_gutted_3x2` (`x = 15..17, y = 5..6`):
  const pTop = 0.51;
  const fStep = PANEL_STEP;
  const xL = -2.76, xR = 2.76;
  const zB = -2.76, zF = 0.56;
  emitGroundDeck(mb,xL+.06,xR-.06,zB+.06,zF-.06,pTop,0);
  emitCollapseDebris(mb,1.88,pTop+2*fStep,-1.88,2233);

  emitArchFloorDeck3D(mb, xL + 0.06, xR - 0.06, zB + 0.06, zF - 0.06, pTop + 1 * fStep, {
    aoN: true, aoS: true, aoW: true, aoE: true, fasciaS: false, seed: 2101
  });
  emitDeepEmberCrevice3D(mb, -0.14, pTop + fStep, -0.42, 0.54, 0.46, 0, 2111);
  emitInteriorFloorDebris3D(mb, xL + 0.24, xR - 0.24, zB + 0.24, -1.25, pTop + 1 * fStep, 2113, { density: 0.9 });

  emitArchFloorDeck3D(mb, xL + 0.06, -0.68, zB + 0.06, zF - 0.06, pTop + 2 * fStep, {
    aoN: true, aoW: true, fasciaE: true, fasciaS: true, uCutout: 'right', seed: 2129
  });
  emitArchFloorDeck3D(mb, 0.64, xR - 0.06, zB + 0.06, zF - 0.06, pTop + 2 * fStep, {
    aoN: true, aoE: true, fasciaW: true, fasciaS: true, uCutout: 'left', seed: 2131
  });
  emitArchFloorDeck3D(mb, -0.72, 0.68, zB + 0.06, -1.48, pTop + 2 * fStep, {
    aoN: true, fasciaS: true, seed: 2137
  });
  emitInteriorFloorDebris3D(mb, xL + 0.26, -1.55, zB + 0.24, -1.20, pTop + 2 * fStep, 2141, { density: 0.85 });
  emitInteriorFloorDebris3D(mb, 1.45, xR - 0.26, zB + 0.24, -1.20, pTop + 2 * fStep, 2143, { density: 0.85 });

  emitArchFloorDeck3D(mb, xL + 0.06, -1.32, zB + 0.06, -1.18, pTop + 3 * fStep, {
    aoN: true, aoW: true, fasciaE: true, fasciaS: true, seed: 2153
  });
  emitArchFloorDeck3D(mb, 0.92, xR - 0.06, zB + 0.06, zF - 0.06, pTop + 3 * fStep, {
    aoN: true, aoE: true, fasciaW: true, uCutout: 'left', seed: 2161
  });

  const yRoof4 = pTop + 4 * fStep + 0.06;
  emitArchFloorDeck3D(mb, 1.08, xR + 0.04, zB - 0.04, -0.68, yRoof4, {
    thick: 0.16, tarTop: true, aoN: false, aoE: false, fasciaW: true, fasciaS: true, seed: 2183
  });
  emitArchPartitionWall3D(mb, true, zB - 0.02, 1.06, xR + 0.06, yRoof4, yRoof4 + 0.15, { thick: 0.15, material: 'concrete', seed: 2189 });
  emitArchPartitionWall3D(mb, false, xR + 0.02, zB - 0.04, -0.66, yRoof4, yRoof4 + 0.15, { thick: 0.15, material: 'concrete', seed: 2197 });

  // The spine survives below the second-floor deck. Above it, the
  // staggered wall stumps carry torn roofing and two inclined PK panels.
  const y2=pTop+fStep, y3=y2+fStep, y4=y3+fStep;
  emitArchPartitionWall3D(mb,true,-1.12,xL+.12,xR-.12,y2,y3-.22,{
    material:'concrete',doorU:-.06,seed:2223
  });
  emitArchPartitionWall3D(mb,false,-.84,zB+.10,-1.38,y2,y4-.22,{
    material:'char',stepRightH:.47,seed:2205
  });
  emitArchPartitionWall3D(mb,false,.87,zB+.10,-.77,y2,y4-.19,{
    material:'concrete',doorU:-1.64,stepRightH:.72,seed:2215
  });
  emitArchPartitionWall3D(mb,true,-1.92,1.02,xR-.1,y4,yRoof4-.13,{
    material:'char',stepLeftH:.32,seed:2237
  });
  emitSlabFragment(mb,xL+.05,-1.22,zB+.07,-.63,y4+.15,y4-.09,2211,true);
  emitSlabFragment(mb,-1.83,-.32,-1.57,-.19,y4+.08,y2+.10,2217);
  emitSlabFragment(mb,.12,1.47,-2.12,-.41,y3+.10,y2+.11,2226);
  emitSlabFragment(mb,1.04,xR-.03,-.95,.48,yRoof4-.02,y4+.09,2242,true);
  emitSlabFragment(mb,-2.62,-1.98,-.61,.28,y3+.22,y3+.08,2251);
  return { x: -0.14, y: pTop + 1.85 * fStep, z: -1.08, phase: 0.69, scale: 0.96, kind: 'smolder' };
}

// Standing 1-464 precast panel exterior facade with jagged L/U half-window breach crowns, 0.24 m toothed concrete cross-sections, soot & bent rebar!
function emitClean1464ShellFace3D(mb, face, fixedCoord, u0, u1, plinthY, flStep, nCols, maxFloorsFn, seed, jaggedCrown = true, loggias = []) {
  const isZ = face === 'S' || face === 'N';
  const sgn = (face === 'S' || face === 'E') ? 1 : -1;
  const outN = isZ ? [0, 0, sgn] : [sgn, 0, 0];
  const inN  = isZ ? [0, 0, -sgn] : [-sgn, 0, 0];
  const wallT = 0.24;
  const backCoord = fixedCoord - sgn * wallT;
  const pAshA = panelConcrete1464(seed);
  const plinthC = [.205,.167,.126];
  const seamC = [.128,.103,.079];
  const sillC = [.426,.356,.268];
  const spallC = archFloorEdge;
  const frameWeath = [0.275, 0.272, 0.264];
  const ptAt = (u, y, plane) => isZ ? [u, y, plane] : [plane, y, u];

  // Continuous rectangular dark-grey concrete plinth (`y = -0.025..plinthY`) + interior backing
  if (!loggias.some(([, ,kind])=>kind==='entry')) {
    ruinQuadWound(mb, ptAt(u0,-.025,fixedCoord), ptAt(u1,-.025,fixedCoord), ptAt(u1,plinthY,fixedCoord), ptAt(u0,plinthY,fixedCoord),plinthC,plinthC,plinthC,plinthC,.09,0,outN);
  }
  ruinQuadWound(mb, ptAt(u1, -0.025, backCoord), ptAt(u0, -0.025, backCoord), ptAt(u0, plinthY, backCoord), ptAt(u1, plinthY, backCoord), archConcWall, archConcWall, archConcWall, archConcWall, 0.04, 0.0, inN);

  const faceStart=mb.data.length;
  const colW = (u1 - u0) / Math.max(1, nCols);
  const isBlindEnd = !isZ && nCols === 2 && (u1 - u0) < 4.2;

  const emitToothBlock = (ua, ub, yb, yt, colOut) => {
    if (ub - ua < 0.025 || yt - yb < 0.025) return;
    const cTop = mixCol(colOut, archSootDeep, 0.38);
    ruinQuadWound(mb, ptAt(ua, yb, fixedCoord), ptAt(ub, yb, fixedCoord), ptAt(ub, yt, fixedCoord), ptAt(ua, yt, fixedCoord), colOut, colOut, cTop, cTop, 0.10, 0.0, outN);
    ruinQuadWound(mb, ptAt(ub, yb, backCoord), ptAt(ua, yb, backCoord), ptAt(ua, yt, backCoord), ptAt(ub, yt, backCoord), archConcWall, archConcWall, archSootMid, archSootMid, 0.04, 0.0, inN);
    ruinQuadWound(mb, ptAt(ua, yt, fixedCoord), ptAt(ub, yt, fixedCoord), ptAt(ub, yt, backCoord), ptAt(ua, yt, backCoord), spallC, spallC, mixCol(spallC, archSootDeep, 0.42), mixCol(spallC, archSootDeep, 0.42), 0.10, 0.0, [0, 1, 0]);
    const nPos = isZ ? [1, 0, 0] : [0, 0, 1];
    const nNeg = isZ ? [-1, 0, 0] : [0, 0, -1];
    ruinQuadWound(mb, ptAt(ub, yb, fixedCoord), ptAt(ub, yb, backCoord), ptAt(ub, yt, backCoord), ptAt(ub, yt, fixedCoord), mixCol(spallC, archSootDeep, 0.35), mixCol(spallC, archSootDeep, 0.35), spallC, spallC, 0.11, 0.0, nPos);
    ruinQuadWound(mb, ptAt(ua, yb, backCoord), ptAt(ua, yb, fixedCoord), ptAt(ua, yt, fixedCoord), ptAt(ua, yt, backCoord), mixCol(spallC, archSootDeep, 0.35), mixCol(spallC, archSootDeep, 0.35), spallC, spallC, 0.11, 0.0, nNeg);
    ruinQuadWound(mb, ptAt(ua,yb,fixedCoord),ptAt(ua,yb,backCoord),ptAt(ub,yb,backCoord),ptAt(ub,yb,fixedCoord),archSoffitDark,archSoffitDark,archSoffitDark,archSoffitDark,.05,0,[0,-1,0]);
  };

  for (let c = 0; c < nCols; c++) {
    const c0 = u0 + c * colW, c1 = c0 + colW;
    const cMid = (c0 + c1) * 0.5;
    const maxFl = maxFloorsFn(c, cMid);
    const nFull = Math.floor(maxFl);
    const fracTop = maxFl - nFull;
    if ((c & 1) === 0) {
      ruinQuadWound(mb, ptAt(cMid - 0.10, 0.12, fixedCoord + sgn * 0.004), ptAt(cMid + 0.10, 0.12, fixedCoord + sgn * 0.004), ptAt(cMid + 0.10, 0.20, fixedCoord + sgn * 0.004), ptAt(cMid - 0.10, 0.20, fixedCoord + sgn * 0.004), archSootDeep, archSootDeep, archSootDeep, archSootDeep, 0.02, 0.0, outN);
    }
    for (let fl = 0; fl < nFull; fl++) {
      const y0 = plinthY + fl * flStep;
      const y1 = y0 + flStep;
      const pCol = panelConcrete1464(seed + c*613 + fl*401);
      const nearCrown = fl === nFull - 1 && maxFl < 4.85;
      const topTone = nearCrown ? mixCol(pCol, archSootDeep, 0.36) : pCol;

      const bay = loggias.find(([u,f,kind]) => u>=c0 && u<c1 && f===fl && kind!=='broken');
      if (bay) {
        const [u,,kind]=bay, door=kind==='entry';
        const half=door ? .34 : Math.min(.368,u-c0-.04,c1-u-.04);
        const l=u-half,r=u+half,b=y0+.018,t=y1-.018,head=door ? 1.08 : y0+flStep*.85;
        const {rect,jamb,ledge}=panelJoinery(mb,face,fixedCoord);
        rect(c0+.018,l,b,t,0,pCol);
        rect(r,c1-.018,b,t,0,pCol);
        rect(l,r,head,t,0,pCol);
        if (door) {
          entry1464(mb,face,fixedCoord,l,r,.036,head,.33,seed);
        } else {
          jamb(l,b,head,-.088,0,archConcMid);
          jamb(r,b,head,0,-.088,archConcMid);
          ledge(l,r,head,0,-.088,archConcMid);
          balconyBlock1464(mb,face,fixedCoord,l,r,b,head,pCol,seed+c,true);
        }
      } else if (isBlindEnd) {
        ruinQuadWound(mb, ptAt(c0 + 0.018, y0 + 0.018, fixedCoord), ptAt(c1 - 0.018, y0 + 0.018, fixedCoord), ptAt(c1 - 0.018, y1 - 0.018, fixedCoord), ptAt(c0 + 0.018, y1 - 0.018, fixedCoord), pCol, pCol, topTone, topTone, 0.12, 0.0, outN);
      } else {
        const wHalf = Math.min(0.26, colW * 0.29);
        const w0 = cMid - wHalf, w1 = cMid + wHalf;
        const wy0 = y0 + flStep * 0.21, wy1 = y0 + flStep * 0.80;
        const revP = fixedCoord - sgn * 0.11;
        ruinQuadWound(mb, ptAt(c0 + 0.018, y0 + 0.018, fixedCoord), ptAt(w0, y0 + 0.018, fixedCoord), ptAt(w0, y1 - 0.018, fixedCoord), ptAt(c0 + 0.018, y1 - 0.018, fixedCoord), pCol, pCol, topTone, topTone, 0.12, 0.0, outN);
        ruinQuadWound(mb, ptAt(w1, y0 + 0.018, fixedCoord), ptAt(c1 - 0.018, y0 + 0.018, fixedCoord), ptAt(c1 - 0.018, y1 - 0.018, fixedCoord), ptAt(w1, y1 - 0.018, fixedCoord), pCol, pCol, topTone, topTone, 0.12, 0.0, outN);
        ruinQuadWound(mb, ptAt(w0, y0 + 0.018, fixedCoord), ptAt(w1, y0 + 0.018, fixedCoord), ptAt(w1, wy0, fixedCoord), ptAt(w0, wy0, fixedCoord), pCol, pCol, pCol, pCol, 0.12, 0.0, outN);
        ruinQuadWound(mb, ptAt(w0, wy1, fixedCoord), ptAt(w1, wy1, fixedCoord), ptAt(w1, y1 - 0.018, fixedCoord), ptAt(w0, y1 - 0.018, fixedCoord), mixCol(pCol, archSootDeep, 0.44), mixCol(pCol, archSootDeep, 0.44), topTone, topTone, 0.10, 0.0, outN);
        ruinQuadWound(mb, ptAt(w0, wy0, revP), ptAt(w1, wy0, revP), ptAt(w1, wy1, revP), ptAt(w0, wy1, revP), archSootDeep, archSootDeep, archSootDeep, archSootDeep, 0.02, 0.0, outN);
        ruinQuadWound(mb, ptAt(w0 - 0.015, wy0, revP), ptAt(w1 + 0.015, wy0, revP), ptAt(w1 + 0.015, wy0 - 0.018, fixedCoord + sgn * 0.034), ptAt(w0 - 0.015, wy0 - 0.018, fixedCoord + sgn * 0.034), archConcWall, archConcWall, sillC, sillC, 0.14, 0.0, [0, 1, 0]);
      }
      ruinQuadWound(mb, ptAt(c0, y1 - 0.018, fixedCoord - sgn * 0.008), ptAt(c1, y1 - 0.018, fixedCoord - sgn * 0.008), ptAt(c1, y1 + 0.018, fixedCoord - sgn * 0.008), ptAt(c0, y1 + 0.018, fixedCoord - sgn * 0.008), seamC, seamC, seamC, seamC, 0.05, 0.0, outN);
      ruinQuadWound(mb, ptAt(c1, y0, backCoord), ptAt(c0, y0, backCoord), ptAt(c0, y1, backCoord), ptAt(c1, y1, backCoord), archConcWall, archConcWall, mixCol(archConcMid, archSootDeep, 0.48), mixCol(archConcMid, archSootDeep, 0.48), 0.04, 0.0, inN);
    }

    const joint=panelJoinery(mb,face,fixedCoord,.05,-17);
    joint.rect(c0-.018,c0+.018,plinthY,plinthY+nFull*flStep,-.009,seamC);
    if (c===nCols-1) joint.rect(c1-.018,c1+.018,plinthY,plinthY+nFull*flStep,-.009,seamC);

    // Solid ends at changes of storey count and exposed sides of the bay.
    const returnFace = (u,sign,adjacent) => {
      const bottom = adjacent < 0 || adjacent >= nCols ? -.025 :
        plinthY + Math.floor(maxFloorsFn(adjacent,cMid+sign*colW))*flStep;
      const top = plinthY+nFull*flStep;
      if (top<=bottom) return;
      ruinQuadWound(mb,ptAt(u,bottom,fixedCoord),ptAt(u,bottom,backCoord),
        ptAt(u,top,backCoord),ptAt(u,top,fixedCoord),archConcWall,archConcWall,spallC,spallC,
        .09,0,isZ?[sign,0,0]:[0,0,sign]);
    };
    returnFace(c0,-1,c-1);
    returnFace(c1,1,c+1);
    const yBase = plinthY + nFull * flStep;
    if (jaggedCrown && maxFl < 4.88) {
      const nextFl = c + 1 < nCols ? maxFloorsFn(c + 1, cMid + colW) : maxFl;
      const prevFl = c > 0 ? maxFloorsFn(c - 1, cMid - colW) : maxFl;
      const riseRight = nextFl >= prevFl;
      const crownCol = mixCol(pAshA, archSootDeep, 0.26);
      const hSill = flStep * Math.max(0.22, Math.min(0.32, fracTop * 0.65 + 0.14));
      const hPierHi = flStep * Math.max(0.36, Math.min(0.88, fracTop + 0.22));
      const hPierLo = flStep * Math.max(0.18, Math.min(0.58, fracTop * 0.72 + 0.08));
      const wHalf = Math.min(0.25, colW * 0.28);
      const w0 = cMid - wHalf, w1 = cMid + wHalf;

      if (!isBlindEnd) {
        // Broken spandrel sill across bay + asymmetric L/U half-window cheek piers on left & right!
        emitToothBlock(c0 + 0.018, w0, yBase, yBase + (riseRight ? hPierLo : hPierHi), crownCol);
        emitToothBlock(w0, w1, yBase, yBase + hSill, crownCol);
        emitToothBlock(w1, c1 - 0.018, yBase, yBase + (riseRight ? hPierHi : hPierLo), crownCol);
        // Splintered half-window wooden jamb & sill drip on the broken window opening!
        const jU = riseRight ? (w1 - 0.028) : (w0 + 0.004);
        const jH = (riseRight ? hPierHi : hPierLo) * 0.88;
        ruinQuadWound(mb, ptAt(jU, yBase + hSill, fixedCoord - sgn * 0.05), ptAt(jU + 0.026, yBase + hSill, fixedCoord - sgn * 0.05), ptAt(jU + 0.022, yBase + jH, fixedCoord - sgn * 0.05), ptAt(jU, yBase + jH, fixedCoord - sgn * 0.05), frameWeath, frameWeath, archSootMid, archSootMid, 0.08, 0.0, outN);
      } else {
        // Stepped 3-tooth fracture crown on blind end wall
        const tW = (c1 - c0 - 0.036) / 3;
        for (let t = 0; t < 3; t++) {
          const th = flStep * (0.18 + 0.54 * breachHash01(seed + c * 7, t, 701));
          emitToothBlock(c0 + 0.018 + t * tW, c0 + 0.018 + (t + 1) * tW, yBase, yBase + th, crownCol);
        }
      }
      // 2 bent #1d2024 rebar rods protruding from the broken concrete crown!
      const midPlane = (fixedCoord + backCoord) * 0.5;
      const r1 = ptAt(c0 + colW * 0.24, yBase + hPierLo * 0.85, midPlane);
      const r2 = ptAt(c0 + colW * 0.76, yBase + hPierHi * 0.85, midPlane);
      emitBreachRebarRod3D(mb, r1[0], r1[1], r1[2], (riseRight ? -0.35 : 0.35) * (isZ ? 1 : 0) + outN[0] * 0.2, 0.42, (riseRight ? -0.35 : 0.35) * (isZ ? 0 : 1) + outN[2] * 0.2, 0.22, -0.14, 0.16);
      emitBreachRebarRod3D(mb, r2[0], r2[1], r2[2], (riseRight ? 0.28 : -0.28) * (isZ ? 1 : 0) - outN[0] * 0.2, 0.36, (riseRight ? 0.28 : -0.28) * (isZ ? 0 : 1) - outN[2] * 0.2, 0.24, -0.16, 0.18);
    } else {
      ruinQuadWound(mb, ptAt(c0, yBase, fixedCoord), ptAt(c1, yBase, fixedCoord), ptAt(c1, yBase, backCoord), ptAt(c0, yBase, backCoord), spallC, spallC, mixCol(spallC, archSootDeep, 0.45), mixCol(spallC, archSootDeep, 0.45), 0.08, 0.0, [0, 1, 0]);
    }
  }
  // Continuous soot on the actual face, including the fracture teeth.
  // Identical coordinates at storey joints receive identical attenuation.
  for(let i=faceStart;i<mb.data.length;i+=11) {
    const a=mb.data, u=a[i+(isZ?0:2)], y=a[i+1];
    if(Math.abs(a[i+(isZ?2:0)]-fixedCoord)>.02 || a[i+10]!==0) continue;
    const d=(u-u0)/colW;
    const stream=Math.pow(.5+.5*Math.cos(6.283*(d+.016*y)),4);
    const k=1-(.08+.39*stream)*Math.min(1,Math.max(0,(y-plinthY)/1.64));
    for(let j=i+6;j<=i+8;j++) a[j]*=k;
  }
}

// Local depth is positive towards the street. Reverse winding on N/E faces,
// including the reveals, so the same joinery fits all four elevations.
function panelJoinery(mb, face, plane, spec=.09, heat=-17) {
  const isZ = face === 'S' || face === 'N';
  const sign = face === 'S' || face === 'E' ? 1 : -1;
  const pt = (u,y,d) => isZ ? [u,y,plane+sign*d] : [plane+sign*d,y,u];
  const quad = (a,b,c,d,col) => {
    if (isZ === (sign>0)) mb.addQuad(a,b,c,d,col,spec,heat);
    else mb.addQuad(b,a,d,c,col,spec,heat);
  };
  const rect = (l,r,b,t,d,col) => quad(pt(l,b,d),pt(r,b,d),pt(r,t,d),pt(l,t,d),col);
  const ledge = (l,r,y,d0,d1,col) => quad(pt(l,y,d1),pt(r,y,d1),pt(r,y,d0),pt(l,y,d0),col);
  const jamb = (u,b,t,d0,d1,col) => quad(pt(u,b,d1),pt(u,b,d0),pt(u,t,d0),pt(u,t,d1),col);
  const box = (u,y,d,w,h,depth,col,topCol=col) =>
    mb.addBox(...pt(u,y,d),isZ?w:depth,h,isZ?depth:w,col,{heat,topCol,spec:.12});
  return {rect,ledge,jamb,box,isZ,sign};
}

function balconyBlock1464(mb, face, plane, l, r, b, t, wall, seed, charred) {
  const {rect,ledge,jamb} = panelJoinery(mb,face,plane);
  const w = r-l, inset = -.088, front = -.061;
  const reverse = Math.round((l+r)*4) % 2 !== 0;
  const at = k => reverse ? r-w*k : l+w*k;
  const span = (a,e,...args) => rect(...(reverse ? [at(e),at(a)] : [at(a),at(e)]),...args);
  const sill = b+(t-b)*.345, rail = t-(t-sill)*.265;
  const trim = shadeCol(seed & 4 ? [.351,.323,.284] : [.312,.314,.292],charred ? .57 : 1);
  const dark = charred ? [.033,.036,.039] : [.083,.113,.138];
  const reveal = shadeCol(wall,.64);
  const split = at(.35), wl = Math.min(split,at(1)), wr = Math.max(split,at(1));
  // A solid spandrel only under the window. The door runs down to the slab.
  rect(wl,wr,b,sill,0,wall);
  jamb(split,b,sill,reverse ? inset : 0,reverse ? 0 : inset,reveal);
  span(0,.35,b,t,inset,dark);
  span(.35,.67,sill,t,inset,shadeCol(dark,1.24));
  span(.67,1,sill,t,inset,shadeCol(dark,.95));
  span(.038,.31,b+.017,sill-.026,front,shadeCol(trim,.67));
  span(0,.038,b,t,front,trim);
  span(.31,.38,b,t,front,trim);
  span(.654,.693,sill,t,front,trim);
  span(.962,1,sill,t,front,trim);
  rect(l,r,t-.026,t,front+.004,trim);
  span(.38,.962,rail-.012,rail+.012,front+.004,trim);
  span(0,.35,sill-.026,sill+.012,front+.004,trim);
  span(.25,.284,sill+.059,sill+.13,front+.009,trim);
  ledge(wl,wr,sill+.01,inset,.035,trim);
  rect(wl,wr,sill-.017,sill+.01,.035,shadeCol(trim,.8));
}

function entry1464(mb,face,plane,l,r,ground,top,reach,seed,heat=-17) {
  const {rect,ledge,jamb,box} = panelJoinery(mb,face,plane,.09,heat);
  const mid=(l+r)/2, w=r-l, b=ground+.105, tr=top-.216;
  const steel=[.148,.158,.149], edge=[.315,.302,.255], concrete=[.325,.309,.273];
  const leaf=seed&1 ? [.192,.249,.225] : [.184,.219,.25];
  const lining=shadeCol(concrete,.69);
  jamb(l,b,top,-.11,0,lining);
  jamb(r,b,top,0,-.11,lining);
  ledge(l,r,top,0,-.11,steel);
  // Welded casing, two pressed panels, kick plate and a projecting pull.
  rect(l,r,b,top,-.11,steel);
  rect(l+.035,r-.035,b+.015,tr,-.095,leaf);
  for (const u of [l,r]) box(u,(b+top)/2,-.045,.042,top-b,.108,edge);
  for (const y of [tr,top-.018]) box(mid,y,-.054,w,.036,.082,edge);
  for (const [lo,hi] of [[b+.105,b+.34],[b+.39,tr-.066]]) {
    rect(l+.082,r-.082,lo,hi,-.086,shadeCol(leaf,.76));
    rect(l+.095,r-.095,lo+.015,hi-.015,-.078,leaf);
  }
  rect(l+.036,r-.036,b+.01,b+.082,-.08,steel);
  box(r-.064,b+.39,-.064,.021,.135,.063,[.48,.452,.35]);
  rect(l+.024,r-.024,tr+.017,top-.035,-.093,[.085,.118,.137]);
  rect(l+.024,r-.024,tr+.028,tr+.048,-.085,[.176,.204,.205]);
  for (const s of [-1,1]) rect(mid+s*w*.155-.01,mid+s*w*.155+.01,tr,top-.022,-.065,edge);
  box(mid,ground+.0525,(reach-.12)/2,w+.16,.105,reach+.12,lining,concrete);
  box(mid,top+.04,reach/2,w+.24,.08,reach,concrete,steel);
  for (const u of [l,r]) box(u,top-.058,reach*.29,.05,.116,reach*.58,steel);
}

// Keep the planting bed and approach in the existing static ground batch.
export function emitPanelVerge(mb, face, plane, start, end, ground, doors, depth) {
  const isZ=face==='N'||face==='S', sign=face==='S'||face==='E' ? 1 : -1;
  const pt=(u,d)=>isZ ? [u,ground,plane+sign*d] : [plane+sign*d,ground,u];
  const strip=(l,r,d0,d1,col,mat)=>{
    if (r<=l || d1<=d0) return;
    if (isZ !== (sign>0)) [l,r]=[r,l];
    mb.addQuad(pt(l,d1),pt(r,d1),pt(r,d0),pt(l,d0),col,.06,mat);
  };
  const bed=(l,r)=>{
    strip(l,r,0,Math.min(.35,depth),[.153,.15,.143],-14);
    strip(l,r,.35,depth,[.136,.211,.097],-18);
  };
  let left=start;
  for (const u of doors) {
    bed(left,u-.405);
    strip(u-.405,u+.405,0,depth,[.135,.14,.146],-14);
    left=u+.405;
  }
  bed(left,end);
}

// The same open panel and balcony fit both complete courts and surviving bays.
export function emitPanelBay1464(mb, face, plane, l, r, b, t, seed, {
  stair=false, entrance=false, balcony=false, charred=false, ground=b-.491, plinth=false, joint=false
} = {}) {
  const {rect:panel,ledge,jamb,isZ,sign}=panelJoinery(mb,face,plane,.10);
  const mid = (l+r)/2, h = t-b;
  const concrete = panelConcrete1464(seed);
  const wall = shadeCol(concrete, charred ? .49 : .84);
  const steel = [0.105,0.116,0.123];
  const frame = shadeCol([.34,.317,.279],charred ? .38 : (seed & 4) ? .79 : .92);
  const base = [.135,.143,.141];
  panel(l,r,t,t+.032,-.018,shadeCol(wall,.39));
  if (joint) panel(r,r+.032,b,t,-.018,shadeCol(wall,.42));
  if (entrance) {
    const a = mid-.256, e = mid+.256;
    panel(l,a,b,t,0,wall);
    panel(e,r,b,t,0,wall);
    panel(a,e,t-.09,t,0,wall);
    panel(l,a,ground-.15,b,-.008,base);
    panel(e,r,ground-.15,b,-.008,base);
    entry1464(mb,face,plane,a,e,ground,t-.09,.38,seed);
    return;
  }
  if (plinth) panel(l,r,ground-.15,b,-.008,base);
  const half = Math.min((r-l)*.37, stair ? .184 : balcony ? .376 : .263);
  const a = mid-half, e = mid+half;
  const y0 = balcony ? b+.108 : b+(stair ? .11 : .21)*h, y1 = b + (stair ? .72 : .83)*h;
  const inset = balcony ? -.088 : -.10;
  panel(l,a,b,t,0,wall);
  panel(e,r,b,t,0,wall);
  panel(a,e,b,y0,0,wall);
  panel(a,e,y1,t,0,wall);
  const reveal = shadeCol(wall,.61);
  jamb(a,y0,y1,inset,0,reveal);
  jamb(e,y0,y1,0,inset,reveal);
  ledge(a,e,y0,inset,balcony ? 0 : .038,shadeCol(frame,.82));
  ledge(a,e,y1,0,inset,steel);
  if (balcony) {
    balconyBlock1464(mb,face,plane,a,e,y0,y1,wall,seed,charred);
    addPanelBalcony(mb,isZ,sign,plane,mid,b-.012,Math.min(.94,(r-l)*.93),seed,charred,.45,-17);
    return;
  }
  panel(a,e,y0,y1,inset, charred || seed%4 === 0 ? [.029,.035,.044] : [.061,.073,.089]);
  const transom = y0 + (y1-y0)*.68;
  panel(a,e,transom-.016,transom+.016,inset+.018,frame);
  panel(mid-.017,mid+.017,y0,transom-.016,inset+.018,frame);
  panel(a-.026,e+.026,y0-.032,y0,.038,frame);
}

export function emitCourtFacades3D(mb, x0, x1, z0, z1, base, step, top, seed = 464) {
  const ground = base-.50;
  const eastCourt = x0>46 && z0>9;
  const pavingY = eastCourt ? .14 : ground+.036;
  mb.addBox((x0+x1)/2,base-.44,(z0+z1)/2,x1-x0-.26,.88,z1-z0-.26,
    [.108,.106,.104],{heat:-17,noBottom:true});
  // Continuous backing below the panel seams, inset past all window panes.
  mb.addBox((x0+x1)/2,(base+top)/2,(z0+z1)/2,x1-x0-.26,top-base,z1-z0-.26,
    [.152,.165,.175],{heat:-17,noBottom:true});
  const attic = base+5*step;
  mb.addBox((x0+x1)/2,(attic+top)/2,(z0+z1)/2,x1-x0,top-attic,z1-z0,
    shadeCol(panelConcrete1464(seed),.84),{heat:-17,noBottom:true});
  for (const [face,plane,start,end] of [
    ['S',z1,x0,x1], ['N',z0,x0,x1], ['W',x0,z0,z1], ['E',x1,z0,z1]
  ]) {
    const count = Math.max(3,Math.round((end-start)/1.17));
    const pitch = (end-start)/count;
    const court = x1-x0>=z1-z0 ? face===(eastCourt ? 'N' : 'S') : face==='E';
    const sections = Math.max(1,Math.round(count/6));
    const doors = [];
    for (let c=0; c<count; c++) {
      const section = Math.floor(c*sections/count);
      const stair = court && c === Math.floor((section+.5)*count/sections);
      if (stair) doors.push(start+(c+.5)*pitch);
      const l = start+c*pitch, r = l+pitch;
      for (let fl=0; fl<5; fl++) {
        const k = Math.imul(seed+face.charCodeAt(0)*47+c*277+fl*31, 2654435761) >>> 0;
        emitPanelBay1464(mb,face,plane,l+(c ? .016 : 0),r-(c+1<count ? .016 : 0),
          base+fl*step+.016, base+(fl+1)*step-.016, k, {
            stair, entrance: stair && fl===0, plinth: fl===0, ground:pavingY, joint:c+1<count,
            balcony: fl>0 && !stair && c%3===1
          });
      }
    }
    emitPanelVerge(mb,face,plane,start,end,pavingY,doors,eastCourt ? (face==='N' ? .52 : .39) : .92);
  }
}

function addRuinPlinth(mb, left, right, plane, entrance) {
  for (const [a,b] of [[left,entrance-.34],[entrance+.34,right]]) {
    mb.addBox((a+b)/2,.23,plane+.14,b-a,.48,.30,archConcMid,{noBottom:true,heat:0});
  }
  emitPanelVerge(mb,'S',plane,left,right,.036,[entrance],.42);
}

// Reserve 0.29 m of the plinth for the projecting slabs and screens.
function addRuinLoggias(mb, face, plane, bays) {
  const south = face==='S', sign = face==='W' ? -1 : 1;
  const p=(u,y,d)=>south ? [u,y,plane+d] : [plane+sign*d,y,u];
  const n=south ? [0,0,1] : [sign,0,0];
  const ash=archFloorEdge, steel=archSootMid, dark=archSootDeep;
  for (const [u,f,kind] of bays) {
    if (kind==='entry') continue;
    const broken=kind==='broken', y=.50+.816*f, half=.457;
    // A broken loggia loses the last section. The surviving cantilever is
    // horizontal, with a sealed soffit and returns on both short edges.
    const x0=u-half, edge=broken ? u+.20 : u+half;
    const shade=[.303,.257,.202];
    mb.addBox(...p((x0+edge)/2,y-.041,.1265),south ? edge-x0 : .283,.082,
      south ? .283 : edge-x0,shade,{topCol:ash,botCol:dark,heat:-17,spec:.06});
    const strip=(l,r,h,k,depth,col,tilt=0)=>{
      const at=(s,t)=>p(s,t+tilt*(s-u),depth);
      ruinQuadWound(mb,at(l,h),at(r,h),at(r,k),at(l,k),col,col,col,col,.09,0,n);
    };
    const tilt=broken ? -.095 : 0;
    const top=y+(broken ? .24 : .38)+tilt*half;
    if(kind==='panel') strip(x0,edge,y,top-.063,.245,shade,tilt);
    const bars=kind==='panel' ? 2 : broken ? 4 : 7;
    for(let j=0;j<bars;j++) {
      const x=x0+.015+(edge-x0-.03)*j/(bars-1);
      strip(x-.014,x+.014,y+tilt*half,top,.248,steel,tilt);
    }
    strip(x0,edge,top-.028,top,.255,steel,tilt);
    for (const x of [x0,edge]) {
      const h=top+tilt*(x-u);
      const e=broken ? .11 : 0;
      ruinQuadWound(mb,p(x,h-.028,e),p(x,h-.028,.253),p(x,h,.253),p(x,h,e),steel,steel,steel,steel,.08,0,[0,1,0]);
    }
    if(broken) emitBreachRebarRod3D(mb,...p(edge,y-.05,.21),.58,-.65,.04,.12,-.1,.086);
  }
  return bays;
}

function addEastSlope(mb, outer) {
  const pTop = 0.50;
  const fStep = 0.816;
  if (outer) {
    // Seamless diagonal-stepped climb across wx = 36.00..36.56 seam into `avenueCorner` (`3.35F -> 3.65F`, ZERO vertical step!)
    emitClean1464ShellFace3D(mb, 'S', 19.56, 36.00, 36.56, pTop, fStep, 1, () => 3.45, 3611, true);
    emitClean1464ShellFace3D(mb, 'N', 16.15, 36.00, 36.56, pTop, fStep, 1, () => 3.72, 3617, true);
    emitArchFloorDeck3D(mb, 35.98, 36.56, 16.36, 19.64, pTop + 2 * fStep, { fasciaS: false, seed: 3623 });
    emitArchFloorDeck3D(mb, 35.98, 36.56, 16.36, 19.64, pTop + 3 * fStep, { fasciaS: true, fasciaW: true, seed: 3631 });
    return;
  }

  // Architectural Pass 1c — Unified 5-story 1-464 panel building `east_front_ruin` (`x = 15..17, y = 8..9`, `wx = 30.25..36.00 m`):
  // Local space of anchor (17, 9) centered at (wx = 35.00, wz = 19.00) => lx = -4.75..+1.00 (wx = 30.25..36.00), lz = -2.85..+0.85 (wz = 16.15..19.85).
  // Smooth diagonal-stepped rise of surviving outer panels from left to right (`2.05F` at wx=30.25 -> `3.35F` at wx=36.00),
  // U-punched 0.22 m PK floor decks, chipped grey concrete partitions, interior concrete rubble piles & compound-tilted ribbed PK slabs in cold ash-charcoal (0 orange!).
  const xW = -4.46, xE = 1.00;
  const zN = -2.85, zS = 0.56;
  mb.addBox(-4.61,.23,-1,.28,.48,3.7,archConcMid,{noBottom:true,heat:0});
  addRuinPlinth(mb,-4.47,1,zS,-2.87);
  emitGroundDeck(mb,xW+.16,xE,zN+.12,zS-.12,pTop,-2.87);
  emitCollapseDebris(mb,-3.53,pTop+2*fStep,-1.92,3213);
  const frontBays=addRuinLoggias(mb,'S',zS,[
    [-3.97,1,'rail'],[-3.97,2,'broken'],[-2.87,0,'entry'],
    [-1.76,1,'panel'],[-1.76,2,'broken'],[.44,1,'rail'],[.44,2,'panel'],[.44,3,'broken']
  ]);
  const westBays=addRuinLoggias(mb,'W',xW,[[-1.99,1,'panel'],[-1.99,2,'broken'],[-.31,1,'rail']]);
  const apronC = [0.214, 0.222, 0.232];

  // 1) Crisp rectangular concrete perimeter apron (`отмостка`, `wy = 0.016 m`, walkableViolations = 0!)
  ruinQuadWound(mb, [-4.94,.016,zN-.10],[-4.94,.016,.95],[xE,.016,.95],[xE,.016,zN-.10], apronC, apronC, apronC, apronC, 0.10, 0.0, [0, 1, 0]);

  // 2) Diagonal-stepped outer grey 1-464 panel walls climbing left -> right (`2.08F -> 2.34F -> 2.68F -> 3.04F -> 3.32F`) with L/U half-windows & rebar!
  const southStep = [2.08, 2.34, 2.68, 3.04, 3.32];
  const northStep = [2.42, 2.68, 2.94, 3.28, 3.58];
  emitClean1464ShellFace3D(mb, 'S', zS, xW, xE, pTop, fStep, 5, (c) => southStep[c] || 3.2, 3101, true, frontBays);
  emitClean1464ShellFace3D(mb, 'W', xW, zN, zS, pTop, fStep, 2, (c) => (c === 0 ? 2.48 : 2.10), 3119, true, westBays);
  emitClean1464ShellFace3D(mb, 'N', zN, xW, xE, pTop, fStep, 5, (c) => northStep[c] || 3.5, 3137, true);

  // 3) Crisp 0.22 m horizontal PK hollow-core floor slabs on 2F, 3F, 4F with oval hollow-core channels (`heat = 0.0` strictly cold!)
  const y2F = pTop + 1 * fStep; // 1.316 m
  const y3F = pTop + 2 * fStep; // 2.132 m
  const y4F = pTop + 3 * fStep; // 2.948 m
  const zSpine = -1.05;
  emitArchFloorDeck3D(mb, xW + 0.20, xE, zN + 0.20, zS - 0.20, y2F, {
    thick: 0.22, aoN: true, aoS: true, aoW: true, fasciaE: false, seed: 3163
  });
  emitInteriorFloorDebris3D(mb, xW + 0.34, -0.40, zN + 0.32, zSpine - 0.12, y2F, 3167, { density: 0.90 });

  // 3F floor deck split into 2 readable apartment bays with exposed 0.22 m PK hollow-core fascias
  emitArchFloorDeck3D(mb, xW + 0.20, -1.82, zN + 0.20, zS - 0.20, y3F, {
    thick: 0.22, aoN: true, aoW: true, fasciaS: true, fasciaE: true, uCutout: 'front', seed: 3181
  });
  emitArchFloorDeck3D(mb, -1.82, xE, zN + 0.20, zS - 0.20, y3F, {
    thick: 0.22, aoN: true, aoS: true, fasciaW: true, fasciaS: true, uCutout: null, seed: 3187
  });
  emitInteriorFloorDebris3D(mb, xW + 0.36, -2.02, zN + 0.32, zSpine - 0.14, y3F, 3191, { density: 0.85 });
  emitInteriorFloorDebris3D(mb, -1.66, xE - 0.16, zN + 0.32, zSpine - 0.14, y3F, 3203, { density: 0.85 });

  // 4F stepped floor deck rising on the middle-right (`lx = -1.84..+1.00`) supported by the 3F transverse wall at -1.82!
  emitArchFloorDeck3D(mb, -1.84, xE, zN + 0.20, zS - 0.20, y4F, {
    thick: 0.22, aoN: true, aoW: true, fasciaW: true, fasciaS: true, uCutout: 'left', seed: 3209
  });
  emitInteriorFloorDebris3D(mb, -0.20, xE - 0.18, zN + 0.32, zSpine - 0.12, y4F, 3217, { density: 0.80 });

  // 4) Full-height floor-to-ceiling muted grey plaster-concrete apartment partitions (`heat = 0.0`) with rectangular doorways & lintels!
  const hCeil = fStep - 0.22;
  // 2F -> 3F partitions supporting 3F deck
  emitArchPartitionWall3D(mb, true, zSpine, xW + 0.22, xE - 0.04, y2F, y2F + hCeil, {
    material: 'char', doorU: -2.65, chipped: false, seed: 3221
  });
  emitArchPartitionWall3D(mb, false, -3.18, zN + 0.22, zS - 0.22, y2F, y2F + hCeil, {
    material: 'concrete', doorU: -1.92, chipped: false, seed: 3225
  });
  // 3F -> 4F partitions with rectangular apartment doorways
  emitArchPartitionWall3D(mb, true, zSpine, xW + 0.22, xE - 0.04, y3F, y3F + hCeil, {
    material: 'plaster', doorU: -1.05, stepLeftH: hCeil * 0.62, seed: 3229
  });
  for (const [px, doorPos, mat, stepR, sd] of [
    [-3.18, -1.86, 'plaster', hCeil * 0.54, 3251],
    [-1.82, -1.84, 'concrete', hCeil * 0.72, 3253],
    [-0.28, -0.26, 'char', hCeil * 0.86, 3257]
  ]) {
    emitArchPartitionWall3D(mb, false, px, zN + 0.22, zS - 0.22, y3F, y3F + hCeil, {
      material: mat, doorU: doorPos, stepRightH: stepR, seed: sd
    });
  }
  // One stepped support and a fallen floor replace the exposed cross.
  emitArchPartitionWall3D(mb,true,zSpine,-1.62,-.12,y4F,y4F+.36,{
    material:'char',stepLeftH:.18,seed:3681
  });
  emitSlabFragment(mb,-1.67,-.10,zSpine-.18,zS-.23,y4F+.44,y3F+.10,3686);
}

export function addEastRuinSection3D(mb) {
  const start=mb.data.length;
  addEastSlope(mb, true);
  // Honest 5-story 1-464 upper apartment frame & V-breach for right wing of `east_front_ruin` (`wx = 36.56..45.60 m`, strictly cold `heat = 0.0`!):
  const pTop = 0.50;
  const fStep = 0.816;
  const y4F = pTop + 3 * fStep; // 2.948 m
  const y5F = pTop + 4 * fStep; // 3.764 m
  const zN = 16.15, zS = 19.56;
  addRuinPlinth(mb,36,40.40,zS,38.48);
  emitGroundDeck(mb,36,45.15,zN+.12,zS-.12,pTop,38.48);
  const frontBays=addRuinLoggias(mb,'S',zS,[
    [37.2,1,'panel'],[37.2,2,'rail'],[37.2,3,'broken'],[38.48,0,'entry'],
    [39.76,1,'rail'],[39.76,2,'panel'],[39.76,3,'broken']
  ]);
  const eastBays=addRuinLoggias(mb,'E',45.30,[[18,1,'panel'],[18,2,'rail'],[18,3,'broken']]);
  emitClean1464ShellFace3D(mb,'E',45.30,zN,19.85,pTop,fStep,3,()=>5,3733,false,eastBays);
  emitClean1464ShellFace3D(mb, 'S', zS, 36.56, 40.40, pTop, fStep, 3, (c) => (c === 0 ? 3.72 : c === 1 ? 3.46 : 4.36), 3701, true, frontBays);
  emitClean1464ShellFace3D(mb, 'N', zN, 36.56, 39.36, pTop, fStep, 2, (c) => (c === 0 ? 4.18 : 4.92), 3719, true);
  emitStepped1464BreachEdge3D(mb, 'S', zS - 0.02, 40.42, -1, y5F, fStep, [0.76], 3727);

  // Horizontal 0.22 m PK hollow-core floor slabs on 4F & 5F (debris strictly on solid rear bays, ZERO floating cones over uCutout!)
  emitArchFloorDeck3D(mb, 36.54, 40.38, zN + 0.18, zS - 0.18, y4F, {
    thick: 0.22, aoN: true, fasciaW: true, fasciaS: true, uCutout: null, seed: 3733
  });
  emitInteriorFloorDebris3D(mb, 36.80, 40.10, zN + 0.30, 17.80, y4F, 3739, { density: 0.85 });

  emitArchFloorDeck3D(mb, 36.72, 40.38, zN + 0.18, zS - 0.18, y5F, {
    thick: 0.22, aoN: true, aoE: true, fasciaW: true, fasciaS: true, uCutout: 'front', seed: 3761
  });
  emitInteriorFloorDebris3D(mb, 36.95, 40.10, zN + 0.30, 17.80, y5F, 3767, { density: 0.80 });

  // Full-height floor-to-ceiling muted grey plaster-concrete apartment partitions inside 4F & 5F with doorways!
  const hCeil = fStep - 0.22;
  emitArchPartitionWall3D(mb, true, 17.95, 36.68, 40.34, y4F, y4F + hCeil, {
    material: 'char', doorU: 38.45, chipped: false, seed: 3768
  });
  emitArchPartitionWall3D(mb, false, 36.74, zN + 0.22, zS - 0.24, y4F, y4F + hCeil, {
    material: 'concrete', doorU: 17.10, stepRightH: hCeil * 0.72, seed: 3769
  });
  emitArchPartitionWall3D(mb, false, 38.55, zN + 0.22, zS - 0.24, y4F, y4F + hCeil, {
    material: 'plaster', doorU: 18.65, chipped: false, seed: 3773
  });
  emitArchPartitionWall3D(mb,false,38.55,zN+.22,17.58,y5F,y5F+.51,{
    material:'char',stepRightH:.24,seed:3793
  });
  emitSlabFragment(mb,38.48,39.64,16.26,17.99,4.93,4.18,3797,true);
  emitSlabFragment(mb,36.95,38.33,17.32,19.08,y5F+.11,y4F+.09,3799);
  // Standing right 5F dark tar roof (`wx = 40.36..45.54` full width + rear anchor bay `wx = 39.28..40.38, wz = 16.22..17.75` under Site 7 [39.62, 16.72]!)
  // Finished with crisp 0.20 m hollow-core PK concrete slab fracture edges (ZERO hanging black origami roof_tear triangles!)
  const tarDeck = [0.044, 0.049, 0.057];
  ruinQuadWound(mb, [40.36, 4.932, 19.78], [45.54, 4.932, 19.78], [45.54, 4.932, 16.22], [40.36, 4.932, 16.22], tarDeck, tarDeck, tarDeck, tarDeck, 0.05, 0.0, [0, 1, 0]);
  ruinQuadWound(mb, [39.28, 4.932, 17.78], [40.38, 4.932, 17.78], [40.38, 4.932, 16.22], [39.28, 4.932, 16.22], tarDeck, tarDeck, tarDeck, tarDeck, 0.05, 0.0, [0, 1, 0]);
  emitPkSlabFractureEdge3D(mb, false, 39.28, 16.22, 17.78, 4.932, 0.20, -1, archFloorEdge, 3819, true, true);
  emitPkSlabFractureEdge3D(mb, true, 17.78, 39.28, 40.36, 4.932, 0.20, 1, archFloorEdge, 3821, true, true);
  emitPkSlabFractureEdge3D(mb, false, 40.36, 17.78, 19.78, 4.932, 0.20, -1, archFloorEdge, 3822, true, true);
  addPanelRoofRolls(mb, 40.52, 45.38, 16.36, 19.64, 4.935, [0.062, 0.070, 0.080], false, false);
  emitChippedVent(mb,42.35,4.935,17.55,true);
  addPanelRoofBox(mb, 44.35, 4.935, 18.42, 0.38, 0.34, 0.26, false, false);
  // Concrete 5F perimeter parapet chipped back around the V-gouge (`wx = 40.42..45.54` on S, `39.30..45.54` on N)
  emitArchPartitionWall3D(mb, true, 19.77, 40.42, 45.54, 4.92, 5.08, { thick: 0.16, material: 'concrete', chipped: true, seed: 3823 });
  emitArchPartitionWall3D(mb, true, 16.23, 39.30, 45.54, 4.92, 5.08, { thick: 0.16, material: 'concrete', chipped: false, seed: 3833 });
  emitArchPartitionWall3D(mb, false, 45.48, 16.23, 19.77, 4.92, 5.08, { thick: 0.16, material: 'concrete', chipped: false, seed: 3847 });

  // Generic roof accessories carry a small positive heat by default.
  // The entire avenue wing is cold. Preserve negative material selectors.
  for (let i=start+10;i<mb.data.length;i+=11) {
    if (mb.data[i]>0) mb.data[i]=0;
  }
  return { x: 38.65, z: 18.35, smokeY: y5F + 0.24, smokeOnly: true, smokeScale: 1.48, kind: 'crater5f' };
}

// The parking-lot shop shares its floor and doorway positions with the cut plan.
function emitUtilityBay(mb, info, bounds) {
  const {gx,gy,cluster:cl,cellIdx} = info;
  const {xMin,xMax,zMin,zMax,joinW,joinE,joinN,joinS,hs} = bounds;
  const w=xMax-xMin, d=zMax-zMin, cx=(xMin+xMax)/2, cz=(zMin+zMax)/2, h=cl.wallH;
  const cast=[.458,.384,.29], joint=[.126,.105,.082], tar=[37/255,34/255,31/255];
  const steel=[.22,.199,.16], frame=[.375,.338,.264], plinth=[.196,.163,.126];
  const box=(x,y,z,sx,sy,sz,col)=>mb.addBox(x,y,z,sx,sy,sz,col,{heat:-17});
  box(cx,.15,cz,w,.34,d,plinth);
  box(cx,h+.04,cz,w,.08,d,cast);
  box(cx,h+.09,cz,w,.02,d,tar);
  for(let i=1;i<3;i++) box(xMin+w*i/3,h+.102,cz,.021,.006,d,[.108,.098,.084]);
  const room=info.planRooms?.[0];
  let doorSide=null;
  for (const [side,dx,dz] of roomSides) {
    if (info['conn'+side]) continue;
    const plane=dx ? (dx<0 ? xMin:xMax) : (dz<0 ? zMin:zMax);
    const lo=dx?zMin:xMin, hi=dx?zMax:xMax, mid=(lo+hi)/2, span=hi-lo;
    const {rect,box:bar,ledge}=panelJoinery(mb,side,plane,.055,0);
    const wall=room?.walls.find(s=>s.exterior && s.side===side);
    const gap=wall?.gaps.find(g=>g.width>.1);
    const offset=((dx?gy:gx)+.5)*TILE_WORLD_SIZE;
    const center=gap ? (dx?gap.wz:gap.wx)-offset : mid;
    const half=gap ? gap.width/2 : span*.36;
    const a=Math.max(lo,center-half), b=Math.min(hi,center+half);
    const seed=gy*17+side.charCodeAt(0);
    const panel=shadeCol(cast,.96+.045*(seed%4));
    const pier=(l,r,bottom,top,col)=>{
      if (r-l>.001) bar((l+r)/2,(bottom+top)/2,-.122,r-l,top-bottom,.244,col);
    };
    const seam=(l,r,y)=>rect(l,r,y,y+.031,.005,joint);
    // Rusticated skirt and two courses of panels, wrapping the window returns.
    const skirt=(l,r)=>{
      if (r-l<.001) return;
      bar((l+r)/2,.19,.007,r-l,.38,.045,plinth);
      seam(l,r,.38);
      rect(l,r,.18,.204,.031,joint);
      for(let u=l+.4;u<r;u+=.44) rect(u-.016,u,.03,.38,.032,joint);
    };
    const bottom=.82, head=2.38;
    pier(lo,a,.32,h,panel);
    if(a-lo>.68) {
      const u=(lo+a)/2;
      rect(u-.012,u+.012,.38,h,.006,joint);
      rect(lo+.061,a-.061,.548,.58,.006,steel);
      rect(lo+.061,a-.061,2.23,2.26,.006,steel);
    }
    pier(b,hi,.32,h,shadeCol(panel,.94));
    pier(a,b,head,h,panel);
    if (gap) {
      doorSide=side;
      skirt(lo,a); skirt(b,hi);
      // Clip the shared canopy to each bay to avoid pulling the roof
      // away from the seam when the renderer fits its local bounds.
      const l=Math.max(lo,center-half-.115), r=Math.min(hi,center+half+.115);
      bar((l+r)/2,head+.108,.106,r-l,.13,.31,plinth,cast);
      bar((l+r)/2,head+.163,.109,r-l,.045,.34,frame);
      for(const u of [center-half-.045,center+half+.045])
        if(u>=lo && u<=hi) bar(u,head-.058,.053,.065,.196,.13,steel);
      const hinge=hi-b>a-lo ? b+.018 : a-.018;
      if (center>=lo && center<hi) {
        bar(hinge,1.34,-.43,.035,2.04,.84,steel);
        bar(hinge,1.38,-.76,.085,.07,.07,cast);
      }
    } else {
      skirt(lo,hi);
      pier(a,b,.32,bottom,panel);
      // Dark oxidised glass sits behind the concrete jambs and metal drip.
      bar(mid,(head+bottom)/2,-.174,b-a,head-bottom,.042,[.077,.068,.058]);
      for(const u of [a+.026,mid+(seed%3-1)*.124,b-.026])
        bar(u,(head+bottom)/2,-.104,.049,head-bottom,.086,frame);
      for(const y of [bottom+.028,1.94,head-.025])
        bar(mid,y,-.104,b-a,.052,.086,frame);
      ledge(a-.05,b+.05,bottom+.004,-.15,.092,frame);
      bar(mid,bottom-.031,.066,b-a+.1,.067,.062,steel);
      seam(lo,hi,.61);
    }
    for (const [l,r] of [[lo,a],[b,hi]]) {
      if(r-l<.01) continue;
      seam(l,r,1.54);
      rect(l,l+.021,.38,h,.008,joint);
    }
    seam(lo,hi,2.71);
    rect(mid-.015,mid+.015,2.74,h,.008,joint);
    // Tapered rain wash on the spandrels, deepest under the coping.
    for(let j=0;j<4;j++){
      const u=lo+span*(.10+j*.263), v=breachHash01(seed,gy,j);
      const tip=h-.22-v*.43;
      const pt=(x,y)=>dx?[plane+dx*.003,y,x]:[x,y,plane+dz*.003];
      ruinTriWound(mb,pt(u-.06,h),pt(u+.047,h),pt(u+.03,tip),steel,plinth,panel,.03,-17,[dx,0,dz]);
    }
    bar(mid,h-.04,.018,span,.084,.057,joint);
    bar(mid,h+.153,-.06,span,.162,.13,plinth);
    bar(mid,h+.251,-.054,span,.065,.19,cast);
  }
  const vent=cellIdx===1;
  if (vent) {
    box(cx,h+.274,cz,.41,.35,.44,cast);
    box(cx,h+.469,cz,.52,.06,.54,steel);
    for(const sign of [-1,1]) for(const dy of [.27,.325,.38])
      box(cx+sign*.207,h+dy,cz,.014,.029,.36,joint);
  }
  const fullHeight=h+(vent ? .499 : .284);
  return {fullHeight,floors:1,damage255:{doorSide,balconies1464Count:0,breachSides:[]},
    facadeSpec:{xMin,xMax,zMin,zMax,hs,cxOff:cx,czOff:cz,w,d,h,yStart:.32,winH:1.56,
      floors:1,cols:1,clusterId:cl.id,utility:true,isSingle1x1Tp:cl.isSingle1x1Tp,
      extW:!joinW,extE:!joinE,extN:!joinN,extS:!joinS,hasEntranceSouth:doorSide==='S',
      balconies1464Count:0,roofType:'flat_bitumen',roofVentShafts:Number(vent),
      roofSpec:{cxOff:cx,czOff:cz,w,d,yOff:h+.10}}};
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
  if (cl.utility) return emitUtilityBay(mb, cellInfo, bBounds);
  const { hs, joinW, joinE, joinN, joinS, edgeW, edgeE, edgeN, edgeS, xMin, xMax, zMin, zMax } = bBounds;

  // Local variation in the precast concrete and repair patches.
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
  const balcSlabTopCol     = [0.292, 0.297, 0.304];
  const balcSoffitAoCol    = [0.088, 0.091, 0.096];
  const balcScreenTones = [
    [0.356, 0.361, 0.368],
    [0.324, 0.329, 0.336],
    [0.273, 0.288, 0.237],
    [0.241, 0.254, 0.215]
  ];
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
    // A hit may expose any party wall without re-uploading the adjoining
    // room. Bring the backing to that joint and line it with smoke-stained
    // panels and the ends of the surviving floor plates.
    const lining = !isTp && floors===5 && !breachCorner && !hasRoofCrater;
    if (lining) {
      for(const [side,dx,dz] of roomSides) {
        if (!cellInfo['conn'+side]) continue;
        const {rect}=panelJoinery(mb,side,(dx+dz)*.995,.08,0);
        const a=dx ? zMin:xMin, b=dx ? zMax:xMax;
        rect(a,b,.32,h,0,[.216,.184,.14]);
        for(let f=1;f<5;f++){
          const top=.51+PANEL_STEP*f;
          rect(a,b,top-.117,top,.003,[.322,.276,.217]);
        }
      }
    }
    const back=lining ? .99:hs;
    const cX0 = joinW ? -back : (edgeW + coreIn);
    const cX1 = joinE ? back : (edgeE - coreIn);
    const cZ0 = joinN ? -back : (edgeN + coreIn);
    const cZ1 = joinS ? back : (edgeS - coreIn);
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
      const cx = upperRightRoofScar ? xMax - 0.59 : Math.min(-0.09, xMax - 0.98);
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

      // Zero makeshift vertical brown wooden stakes (`hasSandbagTarpPost` removed so frontyards/courtyards stay free of wooden pegs).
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
    const isBackRowSideBalcFace = !f.isZ && floors === 5 && !isOpenMultiTop && Boolean(cl.isCompact5FA || cl.isCompact5FB || cl.isCompact5FC);
    const isGraffiti360BalcFace = Boolean(cl.isGraffitiUpperBlind && !isBlindEndWall1464);
    const isEastBackIntactSouthBalc = Boolean(cl.isEastBackGutted && sideKey === 'S' && !joinS && (gx === cl.minGx || gx === cl.maxGx));
    const has1464BalconiesOnFace = (f.isZ && floors === 5 && !isOpenMultiTop && !cl.isEastBackGutted) ||
      isBackRowSideBalcFace || isGraffiti360BalcFace || isEastBackIntactSouthBalc;
    const faceClearanceM = Math.max(0.10, 1.0 - Math.abs(f.faceOuter));
    const faceBalconyDepth = (isBackRowSideBalcFace || isGraffiti360BalcFace || isEastBackIntactSouthBalc)
      ? Math.min(0.25, Math.max(0.22, faceClearanceM - 0.035))
      : Math.min(0.45, Math.max(0.24, faceClearanceM - 0.030));

    // 1. Low dark-grey concrete foundation plinth [-0.04 .. plinthTop] at depth 0.010 with small rectangular basement vents (продухи)
    const plinthD = 0.010;
    const ventY0 = 0.125, ventY1 = 0.195;
    const entBayU0 = f.spanMin + doorCol * bayStep;
    const entBayMid = entBayU0 + bayStep * 0.5;
    const entU0 = entBayMid - Math.min(0.24, bayStep * 0.30);
    const entU1 = entBayMid + Math.min(0.24, bayStep * 0.30);

    const isCavedPlinthBay = (colIdx) => {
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
        // Architectural Pass 1c: Ragged V/U-shaped collapse of the upper middle of South (front) & West (left) walls (`3F..4F` & parapet)
        // down to `2.2..2.7` floors, while preserving outer corners at `3.7..4.2` floors & rear-right tar roof corner!
        const relGx = gx - cl.minGx;
        if (flIdx <= 1) return false; // 1F..2F stand around the perimeter box
        if (flIdx === 2) {
          // 3F (`flIdx = 2`): gouge out the central V/U breach on South (`!joinS`) and West (`sideKey === 'W'`)!
          if (sideKey === 'S' && !joinS) {
            return relGx === 1 || (relGx === 0 && colIdx === 1) || (relGx === 2 && colIdx === 0);
          }
          if (sideKey === 'W') {
            return (joinS && colIdx === 1) || (!joinS && colIdx === 0);
          }
          return false;
        }
        if (flIdx === 3) {
          // 4F (`flIdx = 3`): keep outer corner piers (`relGx=0,col=0`, `relGx=2,col=1` & rear-right roof corner `(17,5)`), blow V/U middle!
          if (sideKey === 'E') return !joinS && colIdx === 1;
          if (sideKey === 'W') return true; // outer corners get 0.68..0.76 tall 3.8F L-shaped teeth!
          if (relGx === 1) return true;
          if (relGx === 0) return colIdx === 1;
          return !joinS && colIdx === 0;
        }
        return true;
      }
      if (cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact') {
        if (gx < cl.maxGx) {
          // (4, 8) north row: intact 1F..4F north wall, 5F east bay steps down; (4, 9) south row (`wx = 8.0..10.0 m`):
          // diagonal-stepped transition: col=0 stands 1F..2F + jagged L/U half-windows on 3F..4F; col=1 stands 1F + jagged half-window on 2F!
          if (joinS) return flIdx >= 4 && colIdx === 1;
          return colIdx === 0 ? (flIdx >= 2) : (flIdx >= 1);
        }
        // (5, 9) front-right (`!joinS`): broken soot-charred 1F spandrel/pier belt (`flIdx = 0..1` teeth, `wy = 0.45..1.90 m`);
        // (5, 8) rear-right (`joinS`): stepped 4F -> 2.5F -> 1.5F right gable wall remnant (`sideKey === 'E'`) + 4F rear N wall!
        if (!joinS) return true; // flIdx 0 & 1 emit jagged broken 1F..1.5F spandrel/pier belt!
        if (sideKey === 'N') return flIdx >= 3 && colIdx === 1;
        if (sideKey === 'E') return colIdx === 0 ? (flIdx >= 3) : (flIdx >= 2);
        return flIdx >= 1;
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

        // Step 5.1f-r + Pass 1c: Stepped L/U-shaped 1-464 concrete panel fractures (`0.24 m` spalled cross-section, half-window reveal, soot & bent #1d2024 rebar!)
        if (isBayBlownAt(fl, c)) {
          if (isCavedPlinthBay(c) && fl === 0) continue;
          // Skip completely vanished upper empty bays more than 1 floor above the diagonal fracture line
          if (cl.hasRightAlleyDiagonalCollapse && collapseMode === 'upper_impact') {
            if (gx < cl.maxGx && !joinS && (c === 0 ? fl >= 4 : fl >= 2)) continue;
            if (gx === cl.maxGx && !joinS && (fl >= 2 || (fl === 1 && c === 1))) continue;
            if (gx === cl.maxGx && joinS && sideKey === 'E' && c === 1 && fl >= 3) continue;
          }
          if (cl.isEastBackGutted) {
            const rGx = gx - cl.minGx;
            if (sideKey === 'S' && !joinS && fl >= 3 && (rGx === 1 || (rGx === 0 && c === 1) || (rGx === 2 && c === 0))) continue;
            if (sideKey === 'W' && fl >= 3 && ((joinS && c === 1) || (!joinS && c === 0))) continue;
          }
          const isOuterCornerBay = Boolean(
            isOpen1x2Half ||
            (isStepped1x2 && floors === 4) ||
            (isSteppedCascade && c === 1) ||
            (breachCorner === 'SE' && c === 1) ||
            (breachCorner === 'SW' && ((sideKey === 'S' && c === 0) || (sideKey === 'W' && c === 1)))
          );
          const panelThick = 0.24; // chunky 0.24 m precast concrete panel fracture cross-section!
          const spallBrightC = [0.272, 0.282, 0.296];
          const sootStreakC  = [0.026, 0.029, 0.035];
          const isScarOrLeftBreach = Boolean((midFacadeScar || leftParapetBreach) && sideKey === 'S');
          let keepOnLeft = isScarOrLeftBreach ? (c === 0) : !(breachCorner === 'SW' && sideKey === 'S');
          if (cl.isEastFrontCascade && sideKey === 'S') keepOnLeft = false;
          if (cl.isEastBackGutted && sideKey === 'S') {
            const rGx = gx - cl.minGx;
            keepOnLeft = rGx === 0 ? true : rGx === 2 ? false : (c === 0);
          }
          if (cl.isEastBackGutted && sideKey === 'W') {
            keepOnLeft = joinS ? true : false; // outer NW & SW corners keep tall cheek piers, dipping into V-notch at middle seam!
          }
          if (cl.hasRightAlleyDiagonalCollapse && sideKey === 'E') {
            keepOnLeft = true; // rear NE corner (-Z) stays taller (4F -> 2.5F -> 1.5F forward toward +Z)!
          }
          const toothFrac = isScarOrLeftBreach
            ? 0.28
            : (cl.hasRightAlleyDiagonalCollapse
              ? (breachCorner === 'SE'
                ? (fl === 3 ? 0.64 : 0.34)
                : (gx < cl.maxGx
                  ? (c === 0 ? (fl === 2 ? 0.78 : 0.36) : 0.62)
                  : (!joinS
                    ? (fl === 0 ? (c === 0 ? 0.88 : 0.74) : 0.34)
                    : (c === 0 ? 0.64 : 0.54))))
              : (cl.isEastBackGutted
                ? (fl === 2
                  ? ((gx === cl.minGx + 1) ? 0.42 : 0.72)
                  : 0.68)
                : (cl.isEastFrontCascade
                  ? 0.72
                  : (isSteppedCascade
                    ? (c === 0 ? 0.78 : (fl === floors - 1 && floors >= 3 && isBayBlownAt(fl - 1, c) ? 0.28 : 0.54))
                    : (isOuterCornerBay ? (fl === 3 ? 0.42 : (isOpen1x2Half ? 0.44 : 0.24)) : 0.58)))));
          if (toothFrac > 0.05) {
            const fullSpanP = pU1 - pU0;
            const tSpan = fullSpanP * toothFrac;
            const isLowSpandrelBelt = Boolean(cl.hasRightAlleyDiagonalCollapse && gx === cl.maxGx && !joinS && fl === 0);
            const seg1W = tSpan * 0.40;
            const seg2W = tSpan * 0.38;
            const seg3W = tSpan * 0.22;
            const hStepA = pH * (isLowSpandrelBelt ? 0.92 : 0.90);
            const hStepB = pH * (isLowSpandrelBelt ? 0.44 : 0.30); // half-window sill level!
            const hStepC = pH * (isLowSpandrelBelt ? 0.66 : 0.16); // U-shaped return cheek!
            const sootPanelC = shadeCol(pCol, isLowSpandrelBelt ? 0.64 : 0.78);
            const emitWallTooth = (u0, u1, y0, y1) => {
              if (u1 - u0 < 0.025 || y1 - y0 < 0.025) return;
              f.weatheredFace(u0, u1, y0, y1, sootPanelC, true, false);
              f.revealInward(u0, u1, y0, y1, 0.0, panelThick, null, spallBrightC, spallBrightC, 0.14);
              emitOrientedQuad(f.pt(u0, y1, panelThick), f.pt(u1, y1, panelThick), f.pt(u1, y1, 0.0), f.pt(u0, y1, 0.0), 0, 1, 0, spallBrightC, 0.14, 0.01);
              emitOrientedQuad(f.pt(u1, y0, panelThick), f.pt(u0, y0, panelThick), f.pt(u0, y1, panelThick), f.pt(u1, y1, panelThick), -f.outNx, 0, -f.outNz, [0.225, 0.218, 0.208], 0.07, 0.0);
            };
            if (keepOnLeft) {
              emitWallTooth(pU0, pU0 + seg1W, pY0, pY0 + hStepA);
              emitWallTooth(pU0 + seg1W, pU0 + seg1W + seg2W, pY0, pY0 + hStepB);
              emitWallTooth(pU0 + seg1W + seg2W, Math.min(pU1, pU0 + seg1W + seg2W + seg3W), pY0, pY0 + hStepC);
              if (seg2W > 0.12) {
                f.quadFace(pU0 + seg1W + 0.008, pU0 + seg1W + 0.036, pY0 + hStepB, pY0 + hStepA * 0.88, 0.06, shadeCol(framePaintWeath, 0.68), 0.10);
              }
              f.quadFace(pU0 + 0.02, pU0 + seg1W * 0.90, pY0 + hStepB * 0.7, pY0 + hStepA, -0.006, sootStreakC, 0.03, 0.0);
              const rbA = f.pt(pU0 + seg1W, pY0 + hStepA * 0.76, panelThick * 0.5);
              const rbB = f.pt(pU0 + seg1W + seg2W, pY0 + hStepB * 0.85, panelThick * 0.5);
              emitBreachRebarRod3D(mb, rbA[0], rbA[1], rbA[2], f.isZ ? 1 : 0, -0.18, f.isZ ? 0 : 1, 0.22, -0.14, 0.16);
              emitBreachRebarRod3D(mb, rbB[0], rbB[1], rbB[2], f.isZ ? 0.8 : f.outNx * 0.3, 0.24, f.isZ ? f.outNz * 0.3 : 0.8, 0.20, -0.12, 0.16);
            } else {
              emitWallTooth(pU1 - seg1W, pU1, pY0, pY0 + hStepA);
              emitWallTooth(pU1 - seg1W - seg2W, pU1 - seg1W, pY0, pY0 + hStepB);
              emitWallTooth(Math.max(pU0, pU1 - seg1W - seg2W - seg3W), pU1 - seg1W - seg2W, pY0, pY0 + hStepC);
              if (seg2W > 0.12) {
                f.quadFace(pU1 - seg1W - 0.036, pU1 - seg1W - 0.008, pY0 + hStepB, pY0 + hStepA * 0.88, 0.06, shadeCol(framePaintWeath, 0.68), 0.10);
              }
              f.quadFace(pU1 - seg1W * 0.90, pU1 - 0.02, pY0 + hStepB * 0.7, pY0 + hStepA, -0.006, sootStreakC, 0.03, 0.0);
              const rbA = f.pt(pU1 - seg1W, pY0 + hStepA * 0.76, panelThick * 0.5);
              const rbB = f.pt(pU1 - seg1W - seg2W, pY0 + hStepB * 0.85, panelThick * 0.5);
              emitBreachRebarRod3D(mb, rbA[0], rbA[1], rbA[2], f.isZ ? -1 : 0, -0.18, f.isZ ? 0 : -1, 0.22, -0.14, 0.16);
              emitBreachRebarRod3D(mb, rbB[0], rbB[1], rbB[2], f.isZ ? -0.8 : f.outNx * 0.3, 0.24, f.isZ ? f.outNz * 0.3 : -0.8, 0.20, -0.12, 0.16);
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

        if (fl === 0 && hasDoorOnFace && c === doorCol) {
          const head = pY1-.085;
          f.quadFace(pU0,entU0,pY0,pY1,0,pCol);
          f.quadFace(entU1,pU1,pY0,pY1,0,pCol);
          f.quadFace(entU0,entU1,head,pY1,0,pCol);
          entry1464(mb,sideKey,f.faceOuter,entU0,entU1,.049,head,Math.min(.39,faceClearanceM-.01),pHash);
          continue;
        }

        if (fl >= 1) cellUpperMidWindows++;
        const stairBay = cl.isGraffitiUpperBlind && sideKey === 'E' && c === 0;
        const isStairwellCol = fl >= 1 && (stairBay || (hasDoorOnFace && c === doorCol));
        const pW = pU1 - pU0;
        const axis = (gx - cl.minGx)*2 + c;
        const sideAxis = (gy - cl.minGy)*2 + c;
        let balconyAxisMatch = compact ? cols === 1 : [0,1,4,5,7].includes(axis);
        if (isGraffiti360BalcFace) {
          balconyAxisMatch = f.isZ ? ((gx === cl.minGx && c === 0) || (gx === cl.maxGx && c === 1)) : (sideAxis === 1 || sideAxis === 4);
        } else if (isBackRowSideBalcFace) {
          balconyAxisMatch = sideKey === 'W' ? (gy === cl.minGy && c === 0) : (gy === cl.maxGy && c === 1);
        } else if (isEastBackIntactSouthBalc) {
          balconyAxisMatch = (gx === cl.minGx && c === 0) || (gx === cl.maxGx && c === 1);
        } else if (compact && gy <= 6 && gx === cl.minGx + 1 && sideKey === 'N') {
          balconyAxisMatch = c === 1;
        }
        const balconyBay = has1464BalconiesOnFace && !(cl.hasRightAlleyDiagonalCollapse && gx >= cl.maxGx - 1) && !isStairwellCol && !(hasDoorOnFace && c === doorCol) && balconyAxisMatch;
        const wantProjectingBalcony = balconyBay && fl >= 1 && !isSkeleton3F && !(isSteppedCascade && fl === floors-1);
        const signedTop = graffitiRole && sideKey === 'S' && fl >= floors - 2;
        const adjBlownAbove = (fl + 1 < floors && isBayBlownAt(fl + 1, c));
        const adjBlownBelow = (fl > 0 && isBayBlownAt(fl - 1, c));
        const isUpperRightScarBay = Boolean(upperRightRoofScar && sideKey === 'S' && fl === floors - 1 && c === cols - 1);
        const burnThresh = cl.isIntactMinorChip ? 7 : cl.isEastBackGutted ? 58 : (isSteppedCascade ? 64 : 16);
        const underImpact = cl.hasRightAlleyDiagonalCollapse && ((gx >= cl.maxGx - 1) || (gx === cl.maxGx - 2 && c === 1 && fl >= 2));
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
          addPanelBalcony(mb, f.isZ, f.sign, f.faceOuter, pMidU, slabBotY, 2*bHalfW, pHash, isBurnedBalcony, faceBalconyDepth);
          cellBalconiesCount++;

          const logU0 = pMidU - Math.min(0.46, bHalfW * 0.90);
          const logU1 = pMidU + Math.min(0.46, bHalfW * 0.90);
          const logY0 = slabBotY+.12, logY1 = pY0+pH*.85;
          const reveal = isBurnedBalcony ? breachCharVoidCol : shadeCol(pCol,.63);
          f.panelWithOpening(pU0,pU1,pY0,pY1,logU0,logU1,logY0,logY1,0,pCol,.14,
            { balcony:true, soot:burned, slabAbove });
          f.revealInward(logU0,logU1,logY0,logY1,0,.088,reveal,reveal,reveal,.06);
          balconyBlock1464(mb,sideKey,f.faceOuter,logU0,logU1,logY0,logY1,pCol,pHash,isBurnedBalcony);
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
    (cl.isEastFrontCascade && !joinS) ||
    isExtendedEastCascade
  );
  const skipCavedCornerE = Boolean(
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
    if (!joinS) {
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
      addPanelRoofBox(mb, alongX ? -0.06 : -0.30, h, alongX ? -0.30 : -0.06, 0.72, 0.54, 0.60, true);
      topFullHeight = Math.max(topFullHeight, h + 0.66);
    }
    for (let i = 0; i < (cellInfo.roofVents || 0); i++) {
      const off = cellInfo.roofVents === 2 ? (i ? 0.34 : -0.34) : 0;
      addPanelRoofBox(mb, alongX ? off : 0.28, h, alongX ? 0.28 : off,
        alongX ? 0.60 : 0.36, alongX ? 0.36 : 0.60, 0.46, false);
      cellRoofVentShafts++;
      topFullHeight = Math.max(topFullHeight, h + 0.52);
    }
    if (cellInfo.mastLeft) addPanelRoofMast(mb, alongX ? -0.52 : -0.36, h, alongX ? -0.44 : -0.52, 0.72);
    if (cellInfo.mastRight) addPanelRoofMast(mb, alongX ? 0.50 : 0.36, h, alongX ? -0.08 : 0.48, 0.58);
    if (cellInfo.mastLeft || cellInfo.mastRight) topFullHeight = Math.max(topFullHeight, h + (cellInfo.mastLeft ? 0.72 : 0.58));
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
const dressHash = (x, z, seed) => (x * 13 + z * 17 + seed) % 19;
const crackHash = (x, z, seed) => (x * 19 + z * 31 + seed) >>> 0;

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

  const isBakhmutUrbanEarly = state.scenarioId === 'bakhmut' || state.scenarioId === 'bakhmut_polygon';
  const mapWEarly = W * S, mapHEarly = H * S;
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
    const rawY = (y00 * (1 - fx) + y10 * fx) * (1 - fz) + (y01 * (1 - fx) + y11 * fx) * fz;
    if (isBakhmutUrbanEarly && (wz >= 25.83 || wz <= 0.56)) {
      return Math.max(rawY, evalBakhmutSidewalkSurfaceY3D(wx, wz, mapWEarly, mapHEarly));
    }
    return rawY;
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
  if (bakhmutUrbanPlan) registerRoomPlans(state, bakhmutUrbanPlan);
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
        const dress = dressHash(gx, gy, rngBase);
        const crack = crackHash(gx, gy, rngBase);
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
        if (crack % 3 !== 0) {
          solid.addGroundCracks3D(cx, cz, sampleGroundY, isIntersection ? 0.026 : 0.024, crack, 0.72, false);
        }

        // Baked tank & heavy BTR turning tracks across intersections & off-road shoulder turnouts (0 Z-fighting!)
        if (isIntersection) {
          const turnDir = (crack & 1) === 0 ? 1 : -1;
          addArmorTrackPair3D(
            solid,
            cx - hs * 0.78, cz + turnDir * 0.14,
            cx + turnDir * 0.14, cz + turnDir * hs * 0.78,
            sampleGroundY, 0.028, 0.32, 0.084, true, true
          );
          if ((crack % 3) === 0) {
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
            if (isType(gx, gy - 1, ['grass', 'ruins', 'trench']) && (crack % 3 === 0)) {
              addArmorTrackPair3D(solid, cx - 0.56, cz - 0.22, cx + 0.32, cz - hs * 0.96, sampleGroundY, 0.028, 0.31, 0.084, true, false);
            } else if (isType(gx, gy + 1, ['grass', 'ruins', 'trench']) && (crack % 3 === 1)) {
              addArmorTrackPair3D(solid, cx - 0.42, cz + 0.22, cx + 0.44, cz + hs * 0.96, sampleGroundY, 0.028, 0.28, 0.076, false, false);
            }
          } else if (vert && !horiz) {
            if (isType(gx - 1, gy, ['grass', 'ruins', 'trench']) && (crack % 3 === 0)) {
              addArmorTrackPair3D(solid, cx - 0.22, cz - 0.54, cx - hs * 0.96, cz + 0.34, sampleGroundY, 0.028, 0.31, 0.084, true, false);
            } else if (isType(gx + 1, gy, ['grass', 'ruins', 'trench']) && (crack % 3 === 1)) {
              addArmorTrackPair3D(solid, cx + 0.22, cz - 0.44, cx + hs * 0.96, cz + 0.44, sampleGroundY, 0.028, 0.28, 0.076, false, false);
            } else if (crack % 4 === 2) {
              addArmorTrackPair3D(solid, cx + 0.04, cz - hs * 0.88, cx - 0.04, cz + hs * 0.88, sampleGroundY, 0.028, 0.32, 0.084, true, true);
            }
          }
          if (horiz && !vert && crack % 4 === 2) {
            addArmorTrackPair3D(solid, cx - hs * 0.88, cz + 0.04, cx + hs * 0.88, cz - 0.04, sampleGroundY, 0.028, 0.32, 0.084, true, true);
          }
        }

        // Curbside spilled soil aprons + crushed gravel, chipped concrete & broken brick scatter along walls, curbs & ruins
        if (nearUrban) {
          const spillY = isIntersection ? 0.025 : 0.023;
          if (isType(gx - 1, gy, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crack ^ 0x11, 5, -1, 0, 0.76, 0.42);
            if ((crack & 3) === 0) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crack ^ 0x15, -1, 0);
          }
          if (isType(gx + 1, gy, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crack ^ 0x23, 5, 1, 0, 0.76, 0.42);
            if ((crack & 3) === 1) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crack ^ 0x27, 1, 0);
          }
          if (isType(gx, gy - 1, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crack ^ 0x37, 5, 0, -1, 0.76, 0.42);
            if ((crack & 3) === 2) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crack ^ 0x3b, 0, -1);
          }
          if (isType(gx, gy + 1, ['building', 'urban_block', 'ruins'])) {
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crack ^ 0x4b, 5, 0, 1, 0.76, 0.42);
            if ((crack & 3) === 3) solid.addCurbDirtSpill3D(cx, cz, sampleGroundY, spillY, crack ^ 0x4f, 0, 1);
          }
        }

        // Rare dark reflective rainwater puddles on wet asphalt (lowered to +0.030 inside compressed road stack!)
        if ((gx * 3 + gy * 5) % 4 === 0 && !hasRoadCrater && dress !== 11) {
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
          if (dress === 1 || dress === 9) {
            const sx = cx + 0.84, sz = cz + 0.78;
            addRoadSign3D(solid, sx, sampleGroundY(sx, sz), sz, vert ? 0 : Math.PI * 0.5, dress === 1 ? 2 : 0, (rng() - 0.5) * 0.16);
          } else if ((dress === 3 || dress === 12) && safeCurbSide !== 0) {
            const bx = horiz && !vert ? cx - 0.76 : cx + safeCurbSide * 0.82;
            const bz = horiz && !vert ? cz + safeCurbSide * 0.80 : cz + 0.76;
            addFbsBlock3D(solid, bx, sampleGroundY(bx, bz), bz, (rng() - 0.5) * 0.4);
            const hx = horiz && !vert ? cx - 0.36 : cx + safeCurbSide * 0.80;
            const hz = horiz && !vert ? cz + safeCurbSide * 0.80 : cz + 0.36;
            addCzechHedgehog(solid, hx, sampleGroundY(hx, hz), hz, (rng() - 0.5) * 0.6);
          } else if ((dress === 4 || dress === 13 || dress === 14) && safeAltSide !== 0) {
            // Row of 3 concrete dragon's teeth pyramids flanking non-building tank-approach curb edge
            if (horiz && !vert) {
              solid.addDragonToothRow3D(cx - 0.56, cz + safeAltSide * 0.84, cx + 0.56, cz + safeAltSide * 0.84, sampleGroundY, 3);
            } else {
              solid.addDragonToothRow3D(cx + safeAltSide * 0.84, cz - 0.56, cx + safeAltSide * 0.84, cz + 0.56, sampleGroundY, 3);
            }
          } else if ((dress === 5 || dress === 7 || dress === 16) && safeCurbSide !== 0) {
            // Sagging concertina barbed wire on steel stakes (+ flanking rusted hedgehog on dress 7) along non-building curb
            if (horiz && !vert) {
              solid.addConcertinaWire3D(cx - 0.52, cz + safeCurbSide * 0.84, cx + 0.52, cz + safeCurbSide * 0.84, sampleGroundY, 5);
              if (dress === 7) addCzechHedgehog(solid, cx + 0.72, sampleGroundY(cx + 0.72, cz + safeCurbSide * 0.80), cz + safeCurbSide * 0.80, 0.35);
            } else {
              solid.addConcertinaWire3D(cx + safeCurbSide * 0.84, cz - 0.52, cx + safeCurbSide * 0.84, cz + 0.52, sampleGroundY, 5);
              if (dress === 7) addCzechHedgehog(solid, cx + safeCurbSide * 0.80, sampleGroundY(cx + safeCurbSide * 0.80, cz + 0.72), cz + 0.72, -0.35);
            }
          } else if ((dress === 8 || dress === 17) && safeAltSide !== 0) {
            // Compact reinforced sandbag + FBS concrete curb barricade + spent ammo crate + crushed rubble apron tucked strictly on outer curb
            const cYaw = (horiz && !vert ? 0 : Math.PI * 0.5) + (rng() - 0.5) * 0.20;
            const bcx = horiz && !vert ? cx + 0.54 : cx + safeAltSide * 0.82;
            const bcz = horiz && !vert ? cz + safeAltSide * 0.82 : cz + 0.54;
            solid.addReinforcedBarricade3D(bcx, bcz, sampleGroundY, cYaw);
            const ax = horiz && !vert ? cx + 0.08 : cx + safeAltSide * 0.82;
            const az = horiz && !vert ? cz + safeAltSide * 0.82 : cz + 0.08;
            solid.addSpentAmmoPos3D(ax, az, sampleGroundY, cYaw, crack ^ 0x71);
            solid.addEdgeRubbleScatter3D(cx, cz, sampleGroundY, crack ^ 0x7d, 4, horiz && !vert ? 0 : safeAltSide, horiz && !vert ? safeAltSide : 0, 0.68, 0.36);
          } else if (dress === 11) {
            // Old mortar blast pit near road shoulder + bent-rebar fractured slab at non-building curb edge + lazy smoke wisp
            const mpx = cx + (horiz && !vert ? 0.18 : 0.42);
            const mpz = cz + (horiz && !vert ? 0.42 : -0.18);
            solid.addOldMortarPit3D(mpx, mpz, sampleGroundY, crack ^ 0x63, true);
            fireAnchors.push({ x: mpx, y: sampleGroundY(mpx, mpz) + 0.10, z: mpz, intensity: 0, smoke: true, isAmbientRuinWisp: true, isCraterCarWisp: true });
            if (nearUrban && safeAltSide !== 0) {
              const rx = horiz && !vert ? cx - 0.72 : cx + safeAltSide * 0.80;
              const rz = horiz && !vert ? cz + safeAltSide * 0.80 : cz - 0.72;
              solid.addBentRebarSlab3D(rx, rz, sampleGroundY, (rng() - 0.5) * 1.4, crack ^ 0x91);
            }
          } else if (dress === 6 && safeCurbSide !== 0) {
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
          } else if (dress === 15 && safeCurbSide !== 0) {
            // Burnt APC wreck tucked parallel along outer non-building shoulder (ZERO lane blocking or squad clipping!)
            const apcYaw = (horiz && !vert ? -0.08 : Math.PI * 0.5 - 0.08);
            const mx = horiz && !vert ? cx - 0.08 : cx + safeCurbSide * 0.90;
            const mz = horiz && !vert ? cz + safeCurbSide * 0.90 : cz - 0.08;
            addBurntMilitaryWreck3D(solid, mx, sampleGroundY(mx, mz), mz, apcYaw, null);
            vehicleObstacles.push({ gx, gy, wx: mx, wz: mz, radius: 0.64, halfL: 0.60, halfW: 0.30, yaw: apcYaw });
          }
        }
      } else if (tType === 'building' || tType === 'urban_block' ||
                 (isBakhmutMain && tType==='ruins' && tile.buildingId)) {
        // Step 1.1 (feat/v1.2-panel-city): On flat urban Bakhmut streets (`Y_STREET_FLAT = 0.076m`), ground all playable buildings
        // flush to street grade `bldgBaseY = 0.0m` so stitched blocks have 100% level roofs/seams and `СРЕЗ` cuts EVERY cell
        // (5F blocks, 2–3F 1x1 sections, and the left 1x1 ТП) synchronously to ~0.45m from street grade without 1.00m podium cubes!
        const isFlatUrbanStreetPlane = Boolean(!isOpenSector && (isBakhmutMain || state.scenarioId === 'bakhmut_polygon'));
        const bldgBaseY = isFlatUrbanStreetPlane ? 0.0 : topY;
        const variant = (gx * 7 + gy * 13 + (tile.variant || 0)) % 4;
        const isDamaged = isBakhmutMain ? isBakhmutBattleShell(tile) : Boolean(tile.damaged || tile.hp < (tile.maxHp || 100));
        // One row mesh per original anchor. The four sealed cells share the
        // full and cut buffers of x=17, including their stencil floor plans.
        const bakhmutCellInfo = bakhmutUrbanPlan ? (bakhmutUrbanPlan.cellMap.get(`${gx},${gy}`) || null) : null;
        const eastWing = bakhmutCellInfo?.cluster.isEastFrontCascade;
        if (tile.sealedRubble && eastWing) continue;
        const battlePlan = isBakhmutMain && bakhmutCellInfo?.planRooms ? bakhmutCellInfo : null;
        const damageStage = battlePlan ? Math.max(...battlePlan.planRooms.map(
          r=>bakhmutDamageStage(state.grid[r.gy][r.gx]))) : 0;
        const isEnterable = tType === 'building' || tType === 'ruins';
        const bMb = new MeshBuilder3D();
        const winGlowMb = isEnterable ? new MeshBuilder3D() : null;
        const bFires = [];
        let blockFullH = 2.95;
        const rubbleStart = rubbleBatcher.highVertCount;
        let stitchedBuilt = null;
        if (damageStage) {
          stitchedBuilt = emitBattleShell(bMb,battlePlan,damageStage);
        } else if (bakhmutCellInfo) {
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

          const plinthInS = Math.max(0.51, bLocR.edgeS - 0.010);
          const plinthInN = Math.max(0.51, -bLocR.edgeN - 0.010);
          const plinthOut = clB?.isGraffitiUpperBlind ? 0.954 : 0.985;
          const plinthPadY = 0.032;
          const weatheringStart = bMb.data.length;
          const doorSidePl = stitchedBuilt?.damage255?.doorSide || null;
          const hasCleanFrontyardSouth = (gy === 6 || gy === 9) && !clB?.isEastFrontCascade;
          if (extSB && !hasCleanFrontyardSouth && !bakhmutCellInfo.hasSandbagTarpPost && !bakhmutCellInfo.hasSouthDumpster) {
            if (doorSidePl === 'S') {
              emitOchrePlinthWeathering3D(bMb, bLocR.xMin + 0.02, -0.38, plinthInS, plinthOut, plinthPadY, rbSeed + 13, true);
              emitOchrePlinthWeathering3D(bMb, 0.38, bLocR.xMax - 0.02, plinthInS, plinthOut, plinthPadY, rbSeed + 29, true);
            } else {
              emitOchrePlinthWeathering3D(bMb, bLocR.xMin + 0.02, bLocR.xMax - 0.02, plinthInS, plinthOut, plinthPadY, rbSeed + 17, true);
            }
          }
          const hasRearGarden = gx<14 && ((gy===5 && gx>=3) || (gy===8 && gx>=1));
          if (extNB && !hasRearGarden && doorSidePl !== 'N') {
            emitOchrePlinthWeathering3D(bMb, bLocR.xMin + 0.03, bLocR.xMax - 0.03, -plinthOut, -plinthInN, plinthPadY, rbSeed + 43, true);
          }
          if (extEB && doorSidePl !== 'E' && !bakhmutCellInfo.abutSetbackE) {
            emitOchrePlinthWeathering3D(bMb, bLocR.edgeE - 0.01, plinthOut, bLocR.zMin + 0.03, bLocR.zMax - 0.03, plinthPadY, rbSeed + 61, true);
          }
          if (extWB && doorSidePl !== 'W' && !bakhmutCellInfo.abutSetbackW) {
            emitOchrePlinthWeathering3D(bMb, -plinthOut, bLocR.edgeW + 0.01, bLocR.zMin + 0.03, bLocR.zMax - 0.03, plinthPadY, rbSeed + 79, true);
          }

          if (clB.isEastFrontCascade || clB.utility) {
            for (let i=weatheringStart; i<bMb.data.length; i+=11) bMb.data[i+10]=-14;
          }

          const stampPlinthBandRubble = () => {
            // Architectural Pass 1: Zero debris/rubble polygons scattered outside building walls onto sidewalks or roads!
          };
          void rBaseY; void makeSideBandClamp;
          if (clB?.hasRightAlleyDiagonalCollapse && gx === clB.maxGx && !bLocR.joinS) {
            // Broken panels caught on the second floor, above the entrance.
            const top=bldgBaseY+.51+PANEL_STEP;
            for (const [i,x,z,dy,tilt] of [[0,-.4,-.6,.15,.24],[1,-.7,-.68,.29,-.31],[3,-.52,-.87,.44,.36]]) {
              rubbleBatcher.addInstance(i,cx+x,top+dy,cz+z,tilt,.4+i*.77,-.19,.81,1,.72,.94);
            }
          }

          if (clB.utility) {
            // No collapsed panel debris across the service entrance.
          } else if (clB?.isCollapsed1x1Shell || bakhmutCellInfo.isSpur) {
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
          battlePlan, damageStage,
          interiorData: !damageStage && bakhmutCellInfo?.planRooms ? buildFirstFloor(bakhmutCellInfo) : null,
          cutawayData,
          winGlowData: winGlowMb ? winGlowMb.build() : null
        });
      } else if (tType === 'ruins') {
        const ruinStart = solid.data.length;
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
        if (isBakhmutMain) finishBakhmutMasonry(solid.data,ruinStart);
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
        if (!skipLegacyUrbanGroundEmit) {
          addTrench3D(solid, cx, groundY, cz, pal);
          // RC4.5 Anti-Tank Trench & Berm (non-Bakhmut maps): raised earthwork parapet + steel Czech hedgehogs blocking vehicles
          solid.addBox(cx, groundY + 0.18, cz + 0.58, 1.68, 0.32, 0.34, shadeCol(pal.dirt, 0.76), { taperTopZ: 0.42, rotY: 0.18, spec: 0.06 });
          addCzechHedgehog(solid, cx - 0.62, sampleGroundY(cx - 0.62, cz + 0.54), cz + 0.54);
          addCzechHedgehog(solid, cx + 0.62, sampleGroundY(cx + 0.62, cz - 0.54), cz - 0.54);
          solid.addSpentAmmoPos3D(cx - 0.44, cz - 0.38, sampleGroundY, 0.25, (gx * 31 + gy * 19 + rngBase) >>> 0);
        }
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
      if (b.facadeSpec?.utility || b.facadeSpec?.isSingle1x1Tp || bWallH < 1.85) return;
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
        // 2-3 grounded burning oil drums tucked into side courtyards / alley curbs (non-Bakhmut maps only; Bakhmut courtyards use clean lawn & shrubs!)
        const tileCur = state.grid[gy]?.[gx];
        if (!skipLegacyUrbanGroundEmit && burnBarrelsPlaced < 3 && (leftB || rightB || northB || southB) && (tileCur?.type === 'ruins' || tileCur?.type === 'grass' || (tileCur?.type === 'road' && (hash % 13 === 2)))) {
          const bx = (gx + 0.5) * TILE_WORLD_SIZE + (leftB ? -0.78 : rightB ? 0.78 : 0.76);
          const bz = (gy + 0.5) * TILE_WORLD_SIZE + (northB ? -0.76 : southB ? 0.76 : -0.74);
          addBurningBarrel3D(bx, sampleGroundY(bx, bz), bz);
          burnBarrelsPlaced++;
        }
        // Rare muted tactical chem-lights (ХИС) marking key alley entrances & side passages
        if (!skipLegacyUrbanGroundEmit && chemLightsPlaced < 6 && (leftB || rightB) && (hash % 11 === 3)) {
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

  // Charred leafless dead tree trunks on map outskirts (non-Bakhmut maps only; ZERO bare crownless trunks in Bakhmut courtyards!)
  let charredTreesPlaced = 0;
  const charCol = [0.11, 0.10, 0.095];
  for (let gy = 0; !skipLegacyUrbanGroundEmit && gy < H && charredTreesPlaced < 8; gy++) {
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
  let wireSpansCount = roofUtilities ? SV95_SPAN_COUNT : 0;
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
      const offs = [0.0]; // Single clean thin wire per span (`0` tangled double bundles!)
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
      for (const off of [0.0]) {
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
      if (isBakhmutMain && !b.facadeSpec?.utility && !b.facadeSpec?.battleShell) finishBakhmutMasonry(b.data);
      delete b._bMb;
    }
  }

  const instancedRubble = rubbleBatcher.build();
  if (isBakhmutMain && instancedRubble.data) finishBakhmutMasonry(instancedRubble.data);
  return {
    solid: solid.build(),
    streetWires: streetWiresMb.build(),
    snowRim: snowRim.build(),
    water: water.build(),
    foliage: foliage.build(),
    steppeGrid: steppeGrid.build(),
    instancedRubble,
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

// One view-only plan per grid. Rebuild it with the stitched shells after damage.
// All coordinates are world metres, including the shared east-ruin row meshes.
const roomPlans = new WeakMap();
const OUTER_WALL = .25, HALF_PARTITION = .08;
export const ROOM_FLOOR_Y = .32;
const roomSides = [['W',-1,0], ['E',1,0], ['N',0,-1], ['S',0,1]];

function registerRoomPlans(state, plan) {
  const rows = state.grid.map(() => []);
  const entries = [];
  for (const info of plan.cellMap.values()) {
    const { gx, gy, cluster } = info;
    if (!state.grid[gy][gx].buildingId) continue;
    const bounds = getBakhmutCellLocalBounds(info);
    const cx = (gx+.5)*TILE_WORLD_SIZE, cz = (gy+.5)*TILE_WORLD_SIZE;
    // The collapsed eastern wing has one VBO per row, but three grid picks.
    const east = cluster.isEastFrontCascade;
    const westPorch = cluster.buildingId === 'front_left_6x2' && !info.connW && !info.connS;
    const x0 = info.connW ? cx-1 : east ? 30.25 : westPorch ? 2.10 : cx+bounds.edgeW;
    const x1 = info.connE ? cx+1 : cx+bounds.edgeE;
    const z0 = info.connN ? cz-1 : cz+bounds.edgeN;
    const z1 = info.connS ? cz+1 : east ? cz+.56 : cz+bounds.edgeS;
    const room = {
      gx, gy, x0, x1, z0, z1, floorY:ROOM_FLOOR_Y,
      destroyed:state.grid[gy][gx].type==='ruins' || !!state.grid[gy][gx].destroyed,
      minX:x0+(info.connW ? HALF_PARTITION : OUTER_WALL),
      maxX:x1-(info.connE ? HALF_PARTITION : OUTER_WALL),
      minZ:z0+(info.connN ? HALF_PARTITION : OUTER_WALL),
      maxZ:z1-(info.connS ? HALF_PARTITION : OUTER_WALL),
      doors:{}, walls:[]
    };
    room.cx = (room.minX+room.maxX)/2;
    room.cz = (room.minZ+room.maxZ)/2;
    room.slots = Array.from({length:5}, (_,i) => roomSoldierSlot3D(room,i));
    rows[gy][gx] = room;
    for (const [side, dx, dz] of roomSides) {
      const p = getCellPortal(state,gx,gy,gx+dx,gy+dz);
      if (!p) continue;
      const breach = east || cluster.isEastBackGutted || state.grid[gy+dz]?.[gx+dx]?.type === 'ruins';
      const opening = { side, wx:cx+p.ox, wz:cz+p.oz, width:breach ? 1.44 : 1.08, exterior:true };
      room.doors[side] = opening;
      entries.push({cluster, opening});
    }
  }
  for (const info of plan.cellMap.values()) {
    const {gx, gy, cluster} = info;
    const r = rows[gy][gx];
    if (!r) continue;
    info.planRooms = cluster.isEastFrontCascade ? rows[gy].slice(15,18) : [r];
    for (const [side, dx, dz] of roomSides) {
      const joined = info['conn'+side];
      if (joined && (dx<0 || dz<0)) continue; // Emit each shared partition once.
      const other = joined && rows[gy+dz][gx+dx];
      const alongX = dx === 0;
      const face = alongX ? (dz<0 ? r.z0 : r.z1) : (dx<0 ? r.x0 : r.x1);
      const depth = joined ? 2*HALF_PARTITION : OUTER_WALL;
      const axis = joined ? face : face-(dx+dz)*depth/2;
      let lo = alongX ? r.x0 : r.z0, hi = alongX ? r.x1 : r.z1;
      const gaps = [];
      if (other) {
        lo = alongX ? Math.max(r.minX,other.minX) : Math.max(r.minZ,other.minZ);
        hi = alongX ? Math.min(r.maxX,other.maxX) : Math.min(r.maxZ,other.maxZ);
        // Continue through the intersection of two perpendicular partitions.
        if (alongX && info.connW) lo = r.x0;
        if (alongX && info.connE) hi = r.x1;
        if (canTraverseCellEdge(state,gx,gy,gx+dx,gy+dz)) {
          // Alternate the corridor ends against the transverse walls. Keeping
          // a continuous jamb on one side avoids isolated four-way stubs.
          const span=hi-lo, width=Math.min(.64,span*.47);
          const atStart=alongX ? (gy+gx)%2===0 : gx%2===0;
          const inset=alongX && span>1.12 ? .28 : 0;
          const u=atStart ? lo+width/2+inset : hi-width/2-inset;
          const door = {wx:alongX ? u : face, wz:alongX ? face : u, width, exterior:false};
          r.doors[side] = other.doors[dx ? 'W' : 'N'] = door;
          gaps.push(door);
        }
      } else {
        if (!alongX) {
          if (!info.connN) lo = r.minZ;
          if (!info.connS) hi = r.maxZ;
        }
        // Off-centre entrances can straddle a seam. Cut both neighbouring
        // wall segments, without adding a second door or a cap across the gap.
        for (const {cluster:owner, opening} of entries) {
          if (owner !== cluster || opening.side !== side) continue;
          const u = alongX ? opening.wx : opening.wz;
          if (u+opening.width/2 > lo && u-opening.width/2 < hi) gaps.push(opening);
        }
      }
      // Accessible breaches must keep a walk-through opening even after
      // the simulation retires the original portal on a ruins tile.
      if (!gaps.length && r.destroyed && (joined || (side==='S' && !info.connS))) {
        const u=(lo+hi)/2;
        const width=Math.min(.65,(hi-lo)*.46);
        const opening={wx:alongX ? (joined ? lo+width/2 : u) : axis,
          wz:alongX ? axis : (joined ? lo+width/2 : u),width,exterior:!joined};
        gaps.push(opening);
        r.doors[side]=opening;
      }
      if (gaps.length>1) gaps.sort((a,b)=>alongX ? a.wx-b.wx : a.wz-b.wz);
      r.walls.push({side, alongX, axis, depth, lo, hi, gaps, exterior:!joined});
    }
  }
  roomPlans.set(state.grid, rows);
}

export function getRoomInteriorBounds3D(state, gx, gy) {
  const grid = state?.grid;
  if (!grid?.[gy]?.[gx]?.buildingId || !['bakhmut','bakhmut_polygon'].includes(state.scenarioId)) return null;
  if (!roomPlans.has(grid)) {
    registerRoomPlans(state, buildBakhmutStitchedClusterMap(state, collectBuildingComponents(state)));
  }
  return roomPlans.get(grid)[gy]?.[gx] || null;
}

// Leave room for the longest rifle even when a torso turns independently.
function roomSoldierSlot3D(r, index) {
  const dx = [.23,-.23,.23,-.23,0][index] || 0;
  const dz = [-.17,-.20,.20,.17,0][index] || 0;
  return {
    wx:Math.max(r.minX+.25,Math.min(r.maxX-.25,r.cx+dx)),
    wz:Math.max(r.minZ+.25,Math.min(r.maxZ-.25,r.cz+dz+.045))
  };
}

// Alternative range of the building VBO for a lens inside this component.
// Walls are owned once, including partitions shared by two adjacent rooms.
function buildFirstFloor(info) {
  const mb=new MeshBuilder3D();
  const ox=(info.gx+.5)*TILE_WORLD_SIZE, oz=(info.gy+.5)*TILE_WORLD_SIZE;
  const y=ROOM_FLOOR_Y, top=y+2.48;
  const plaster=[.38,.348,.301], concrete=[.322,.294,.257];
  const reveal=[.269,.247,.214], head=[.135,.126,.112];
  for (const r of info.planRooms) {
    const l=r.x0-ox, h=r.x1-ox, n=r.z0-oz, s=r.z1-oz;
    mb.addQuad([l,y,n],[l,y,s],[h,y,s],[h,y,n],FLOOR_TONE,0,-25);
    for (const {alongX,axis,depth,lo,hi,gaps,exterior} of r.walls) {
      if (hi<=lo) continue;
      const p=(u,v,w)=>alongX ? [u-ox,v,axis+w-oz] : [axis-w-ox,v,u-oz];
      const d=depth/2;
      // The existing mineral finish uses world-space rain streaks and grain.
      const quad=(a,b,c,e,col)=>{
        const mineral=col===plaster || col===concrete;
        mb.addQuad(a,b,c,e,col,mineral ? .10 : 0,mineral ? -17 : -25);
      };
      const horizontal=(a,b,v,col,up)=>{
        const e=up?d:-d;
        quad(p(a,v,-e),p(a,v,e),p(b,v,e),p(b,v,-e),col);
      };
      const faces=(a,b,bottom,end,col)=>{
        if (b-a<.001) return;
        quad(p(a,bottom,d),p(b,bottom,d),p(b,end,d),p(a,end,d),col);
        quad(p(b,bottom,-d),p(a,bottom,-d),p(a,end,-d),p(b,end,-d),col);
      };
      const pier=(a,b)=>{
        if (exterior) {
          faces(a,b,y,y+.92,concrete);
          faces(a,b,y+.92,top,plaster);
        } else faces(a,b,y,top,concrete);
      };
      horizontal(lo,hi,top,CUT_CAP,true);
      // Short ends of a run must remain visible from the adjacent room.
      const capEnd=(u,edge)=>{
        const opening=gaps.find(g=>Math.abs((alongX?g.wx:g.wz)-u)<g.width/2);
        const bottom=opening ? y+2.06 : y;
        quad(p(u,bottom,edge),p(u,bottom,-edge),p(u,top,-edge),p(u,top,edge),reveal);
      };
      capEnd(lo,-d);
      capEnd(hi,d);
      let start=lo;
      const opening=(a,b,bottom,end)=>{
        a=Math.max(start,a);
        b=Math.min(hi,b);
        if (b-a<.001) return;
        pier(start,a);
        if (bottom>y) faces(a,b,y,bottom,concrete);
        faces(a,b,end,top,concrete);
        horizontal(a,b,bottom>y ? bottom : y+.005,reveal,true);
        horizontal(a,b,end,head,false);
        // Only the true ends of a doorway get returns. A portal may span two bays.
        if (a>lo+.001) quad(p(a,bottom,d),p(a,bottom,-d),p(a,end,-d),p(a,end,d),reveal);
        if (b<hi-.001) quad(p(b,bottom,-d),p(b,bottom,d),p(b,end,d),p(b,end,-d),reveal);
        start=b;
      };
      for (const door of gaps) {
        const u=alongX?door.wx:door.wz;
        opening(u-door.width/2,u+door.width/2,y,y+2.06);
      }
      if (exterior && !gaps.length && hi-lo>.65) {
        const hw=Math.min(.46,(hi-lo)*.295), u=(lo+hi)/2;
        opening(u-hw,u+hw,y+.92,y+1.95);
      }
      pier(start,hi);
    }
  }
  return mb.build();
}

// The deck and closed wall solids share exactly the same boundaries in both
// LODs. Adjacent rooms own one partition, even across a shared row buffer.
const FLOOR_TONE = [.16,.141,.12];
const CUT_CAP = [.233,.205,.173];
function wallRuns(w, emit) {
  let start = w.lo;
  for (const opening of w.gaps) {
    const c = w.alongX ? opening.wx : opening.wz;
    const a = Math.max(start,c-opening.width/2), b = Math.min(w.hi,c+opening.width/2);
    if (b<=a) continue;
    if (a>start+.001) emit(start,a);
    start = b;
  }
  if (w.hi>start+.001) emit(start,w.hi);
}

function addWallSolid(mb, alongX, axis, a, b, depth, bottom, top, color, cap=CUT_CAP) {
  const u=(a+b)/2;
  const first=mb.data.length;
  mb.addBox(alongX ? u : axis, (bottom+top)/2, alongX ? axis : u,
    alongX ? b-a : depth, top-bottom, alongX ? depth : b-a, color,
    {topCol:cap, heat:top<=.45 ? -25 : 0, spec:.04});
  // Bake a dark contact strip by interpolating from the bottom corners.
  // Leave the top cap uniform across both of its triangles.
  for(let i=first;i<mb.data.length;i+=11) {
    if (mb.data[i+1]>bottom+.001) continue;
    for(let c=6;c<=8;c++) mb.data[i+c]*=top<=.45 ? .36 : .51;
  }
}

const CUT_EXT_PAD = .002;
const CUT_EXT_PARAPET_T = .052;
const CUT_EXT_PARAPET_TOP_Y = .44;
const CUT_INT_SEAM_T = .11;
const CUT_INT_SEAM_TOP_Y = .328;
const CUT_INT_SEAM_BODY = [.062,.057,.051];
const CUT_INT_SEAM_CAP = [.072,.067,.060];

function emitSpanRuns(lo, hi, gaps, alongX, onSolid, onGap = null) {
  let cur = lo;
  for (const opening of gaps) {
    const c = alongX ? opening.wx : opening.wz;
    const a = Math.max(cur, c - opening.width * .5);
    const b = Math.min(hi, c + opening.width * .5);
    if (b <= a) continue;
    if (a > cur + .001) onSolid(cur, a);
    if (onGap && b > a + .001) onGap(a, b);
    cur = b;
  }
  if (hi > cur + .001) onSolid(cur, hi);
}

function emitRoomCutaway(mb, info) {
  const ox = (info.gx + .5) * TILE_WORLD_SIZE, oz = (info.gy + .5) * TILE_WORLD_SIZE;
  const y = ROOM_FLOOR_Y;
  for (const r of info.planRooms) {
    let extN = false, extS = false, extW = false, extE = false;
    for (const w of r.walls) {
      if (!w.exterior) continue;
      if (w.side === 'N') extN = true;
      else if (w.side === 'S') extS = true;
      else if (w.side === 'W') extW = true;
      else if (w.side === 'E') extE = true;
    }
    const wx0 = r.gx * TILE_WORLD_SIZE + (extW ? CUT_EXT_PAD : 0);
    const wx1 = (r.gx + 1) * TILE_WORLD_SIZE - (extE ? CUT_EXT_PAD : 0);
    const wz0 = r.gy * TILE_WORLD_SIZE + (extN ? CUT_EXT_PAD : 0);
    const wz1 = (r.gy + 1) * TILE_WORLD_SIZE - (extS ? CUT_EXT_PAD : 0);
    const l = wx0 - ox, h = wx1 - ox, n = wz0 - oz, s = wz1 - oz;
    mb.addQuad([l, y, n], [l, y, s], [h, y, s], [h, y, n], FLOOR_TONE, 0, -25);
    for (const w of r.walls) {
      const origin = w.alongX ? ox : oz;
      if (w.exterior) {
        const axisW = w.side === 'N' ? wz0 + CUT_EXT_PARAPET_T * .5
          : w.side === 'S' ? wz1 - CUT_EXT_PARAPET_T * .5
          : w.side === 'W' ? wx0 + CUT_EXT_PARAPET_T * .5
          : wx1 - CUT_EXT_PARAPET_T * .5;
        const axis = axisW - (w.alongX ? oz : ox);
        const spanLo = w.alongX ? wx0 : (extN ? wz0 + CUT_EXT_PARAPET_T : wz0);
        const spanHi = w.alongX ? wx1 : (extS ? wz1 - CUT_EXT_PARAPET_T : wz1);
        emitSpanRuns(
          spanLo,
          spanHi,
          w.gaps,
          w.alongX,
          (a, b) => addWallSolid(mb, w.alongX, axis, a - origin, b - origin, CUT_EXT_PARAPET_T, -.02, CUT_EXT_PARAPET_TOP_Y, archSootMid),
          (a, b) => addWallSolid(mb, w.alongX, axis, a - origin, b - origin, CUT_EXT_PARAPET_T, -.02, y - .002, archSootMid, FLOOR_TONE)
        );
      } else {
        const axisW = w.alongX ? wz1 : wx1;
        const axis = axisW - (w.alongX ? oz : ox);
        const spanLo = w.alongX
          ? (extW ? wx0 + CUT_EXT_PARAPET_T : wx0)
          : (extN ? wz0 + CUT_EXT_PARAPET_T : wz0 + CUT_INT_SEAM_T * .5);
        const spanHi = w.alongX
          ? (extE ? wx1 - CUT_EXT_PARAPET_T : wx1)
          : (extS ? wz1 - CUT_EXT_PARAPET_T : wz1 - CUT_INT_SEAM_T * .5);
        emitSpanRuns(
          spanLo,
          spanHi,
          w.gaps,
          w.alongX,
          (a, b) => addWallSolid(mb, w.alongX, axis, a - origin, b - origin, CUT_INT_SEAM_T, y - .004, CUT_INT_SEAM_TOP_Y, CUT_INT_SEAM_BODY, CUT_INT_SEAM_CAP)
        );
      }
    }
  }
  return mb.build();
}

// Keep the assembled floor plan (including openings that cross a bay seam)
// for both the loading path and in-place combat updates.
export function buildBakhmutBattleShell3D(info,stage) {
  const mb=new MeshBuilder3D();
  const built=emitBattleShell(mb,info,stage);
  return {...built,data:mb.build()};
}

function emitBattleShell(mb,info,stage) {
  const ox=(info.gx+.5)*TILE_WORLD_SIZE, oz=(info.gy+.5)*TILE_WORLD_SIZE;
  const y=ROOM_FLOOR_Y, destroyed=stage===2, shop=info.cluster.utility;
  const soot=[30/255,27/255,24/255], burn=[58/255,51/255,43/255];
  const joint=[.108,.094,.078], chip=[.326,.285,.221];
  let fullHeight=y, floors=1, balconies=0;
  for (const r of info.planRooms) {
    const seed=r.gx*79+r.gy*137;
    const l=r.x0-ox, h=r.x1-ox, n=r.z0-oz, s=r.z1-oz;
    mb.addBox((l+h)/2,(y-.025)/2,(n+s)/2,h-l,y+.025,s-n,archSootMid,
      {topCol:FLOOR_TONE,heat:-25});
    for (const w of r.walls) {
      const {alongX,depth,exterior,side}=w;
      const origin=alongX ? ox : oz, axis=w.axis-(alongX ? oz : ox);
      const sign=side==='N' || side==='W' ? -1 : 1;
      const salt=seed+side.charCodeAt(0);
      const plane=axis+sign*depth/2;
      const {rect,box}=panelJoinery(mb,side,plane,.05,0);
      if (!exterior) {
        wallRuns(w,(lo,hi)=>{
          const k=breachHash01(salt,7,Math.round(lo*100));
          addWallSolid(mb,alongX,axis,lo-origin,hi-origin,depth,y-.012,
            y+.22+k*(destroyed ? .27 : .56),burn,chip);
        });
        continue;
      }
      // Each surviving pier, lintel and sill is a closed solid. The recess
      // ends on a charred inner reveal so it also reads from inside the bay.
      const solid=(a,b,bottom,top,col,cap=chip)=>{
        if (b-a<.001 || top<=bottom) return;
        addWallSolid(mb,alongX,axis,a,b,depth,bottom,top,col,cap);
        fullHeight=Math.max(fullHeight,top);
      };
      const bay=(a,b,j,base,levels)=>{
        const width=b-a, mid=(a+b)/2;
        const step=shop ? (destroyed ? 1.1 : 1.85) : PANEL_STEP;
        const k=breachHash01(salt,j,8);
        floors=Math.max(floors,levels);
        for(let f=0;f<levels;f++){
          const low=base+f*step, top=low+step;
          const outer=shadeCol(panelConcrete1464(salt*79+f*373+j*73),.92+.08*k);
          const wall=f===levels-1 ? mixCol(outer,burn,.30+.32*k) : outer;
          const u=a+width*.205, v=b-width*.205;
          const sill=low+step*.21, head=top-step*.19;
          solid(a,u,low,top,wall);
          solid(v,b,low,top,wall);
          solid(u,v,low,sill,wall,burn);
          solid(u,v,head,top,f===levels-1 ? burn:wall,soot);
          if(f===levels-1 || k>.49)
            emitSootPlumeFan3D(mb,side,plane,mid,head,width*.30,.22+.09*k,.07,salt+f);
          box(mid,(sill+head)/2,-depth+.034,v-u,head-sill,.068,[.041,.034,.027]);
          rect(a,b,low,low+.032,.004,joint);
          rect(a,a+.027,low,top,.005,joint);
          rect(mid-.014,mid+.014,sill,sill+(head-sill)*(.21+.58*k),-depth+.07,chip);
          rect(u-.03,v+.03,sill-.036,sill,.004,burn);
          // A torn balcony roots in the wall and stays within its setback.
          if (f===0 && alongX && !shop && j===0 && !w.gaps.length) {
            const reach=Math.min(.39,.95-Math.abs(plane));
            if (reach>.11) {
              emitSlabFragment(mb,a+.02,b-.02,plane-sign*.13,plane+sign*reach,
                top+.038,top-.07,salt,false,.096);
              balconies++;
            }
          }
        }
        // Broken crown with two shoulders and a soot gradient into the joint.
        const start=base+levels*step;
        for(let i=0;i<3;i++){
          const u=a+width*i/3, v=a+width*(i+1)/3;
          const rise=.045+.11*breachHash01(salt,j,i)+.105*(k>.5 ? i:2-i);
          const first=mb.data.length;
          solid(u,v,start,start+rise,i===1 ? soot:burn,shadeCol(chip,.64+.46*k));
          // Shear the closed cap together with both returns. Keep the two
          // cuts on each long edge aligned even at a chipped corner.
          for(let p=first;p<mb.data.length;p+=11){
            if(mb.data[p+1]<start+.001)continue;
            const t=(mb.data[p+(alongX?0:2)]-u)/(v-u);
            mb.data[p+1]-=rise*.53*(i===1 ? t : 1-t);
          }
          if(i===0 && k>.29) {
            const m=(u+v)*.5;
            emitBreachRebarRod3D(mb,alongX?m:axis,start+rise*.52,alongX?axis:m,
              alongX ? .42 : 0,1,alongX ? 0 : .42,.14,-.025,.09);
          }
        }
      };
      const base=shop ? .42 : .51;
      let jambs=0;
      wallRuns(w,(lo,hi)=>{
        const a=lo-origin,b=hi-origin;
        solid(a,b,y-.02,base,burn,soot);
        if(w.gaps.length){
          if(b-a>.62) {
            const u=a+.24*(b-a),v=b-.24*(b-a);
            const wall=shadeCol(panelConcrete1464(salt),.83);
            solid(a,u,base,base+PANEL_STEP,wall);
            solid(v,b,base,base+PANEL_STEP,wall);
            solid(u,v,base,base+.19,wall);
            solid(u,v,base+.64,base+PANEL_STEP,burn);
            box((u+v)/2,base+.415,-depth+.03,v-u,.45,.06,[.041,.034,.027]);
          } else solid(a,b,base,base+PANEL_STEP,shadeCol(panelConcrete1464(salt),.67));
          rect(a,a+.025,base,base+PANEL_STEP,.006,joint);
          jambs++;
          return;
        }
        const count=b-a>1.46 && !shop ? 2:1;
        for(let j=0;j<count;j++){
          const high=count===1 || j===(salt&1);
          const levels=shop ? 1 : (destroyed ? 1:2)+Number(high && (count>1 || salt%3!==0));
          bay(a+(b-a)*j/count,a+(b-a)*(j+1)/count,j,base,levels);
        }
      });
      if(jambs) {
        // Preserve the full clearance of the portal, including shared doors.
        const a=w.lo-origin, b=w.hi-origin;
        const lintel=base+PANEL_STEP;
        solid(a,b,lintel,lintel+.095,burn);
        if(shop || destroyed) {
          bay(a,b,0,lintel+.095,1);
        } else {
          const mid=(a+b)/2;
          bay(a,mid,0,lintel+.095,1);
          bay(mid,b,1,lintel+.095,2);
        }
        floors=Math.max(floors,shop ? 1:destroyed ? 2:3);
      }
    }
    // Keep the central boot positions clear. The low edge of each fallen
    // slab beds in the floor, the high edge rests against a wall stump.
    const left=(seed&1)===0, edge=left ? l+.025 : h-.025;
    const reach=Math.min(.37,(h-l)*.23);
    const a=left ? edge : edge-reach, b=a+reach;
    const front=info.connN && !info.connS;
    const back=front?s-.09:n+.09, end=front?n+.26:s-.26;
    const rise=destroyed ? .68 : 1.04;
    emitSlabFragment(mb,a,b,back,end,y+rise,y+.09,seed);
    // The transverse return supports the fractured floor stack even if the
    // opposite room collapses later. Leave the central walk-through clear.
    if(!shop && (info.connN || info.connS)){
      const levels=destroyed ? 1:2;
      const z=front ? n+.09:s-.09;
      const toward=front ? 1:-1;
      const x=left ? l+.24:h-.24;
      const top=.51+PANEL_STEP*(levels+.56+.31*breachHash01(seed,12,11));
      const portal=r.doors[front?'N':'S'];
      if (portal) {
        const u=portal.wx-ox, a=u-portal.width/2, b=u+portal.width/2;
        if(a>l+.04) addWallSolid(mb,true,z,l+.035,a,.146,y,top,burn,chip);
        if(b<h-.04) addWallSolid(mb,true,z,b,h-.035,.146,y,top,burn,chip);
        addWallSolid(mb,true,z,a,b,.146,y+.80,top,soot,chip);
      } else addWallSolid(mb,true,z,l+.035,h-.035,.146,y,top,burn,chip);
      addWallSolid(mb,false,x,Math.min(z,z+toward*.47),Math.max(z,z+toward*.47),.105,y,top-.17,burn,chip);
      for(let f=1;f<=levels;f++){
        const sy=.51+f*PANEL_STEP;
        const len=.56+.42*breachHash01(seed,f,82);
        emitSlabFragment(mb,l+.058,h-.058,z,z+toward*len,sy,sy-.12*f,seed+f);
      }
      const highZ=z+toward*.035;
      const sag=breachHash01(seed,9,72);
      emitSlabFragment(mb,l+.06,h-.11,highZ,z+toward*(.64+.54*sag),
        top-.035,top-.44-.34*sag,seed+15,sag<.36);
      const edgeY=.51+PANEL_STEP*levels;
      for(let i=0;i<3;i++){
        const u=l+(h-l)*(.21+.27*i);
        emitBreachRebarRod3D(mb,u,top-.06,z,.22,1,toward*.45,.12+.12*sag,-.075,.13);
      }
      emitInteriorFloorDebris3D(mb,l+.15,h-.14,Math.min(z,z+toward*.5),Math.max(z,z+toward*.5),edgeY-.025,seed);
      fullHeight=Math.max(fullHeight,top);
    }
    emitSlabFragment(mb,l+.13,h-.16,back,back+(front?-.31:.31),y+.21,y+.083,seed+17,false,.10);
    // Small crushed concrete fans stay on the non-walkable apron.
    if(front && !shop && s<.65){
      const side=left ? h-.38 : l+.38;
      for(let i=0;i<9;i++){
        const k=breachHash01(seed,i,63), dx=breachHash01(seed,i,78)-.5;
        mb.addBox(side+.66*dx,.067+.07*k,s+.068+k*.093,.13+.12*k,.14+.09*k,.121,
          shadeCol(chip,.58+.42*k),{rotX:.46*dx,rotY:4*k,rotZ:dx,heat:0});
      }
    }
  }
  const r=info.planRooms[0], last=info.planRooms.at(-1);
  return {fullHeight,floors,facadeSpec:{
    battleShell:true, clusterId:info.cluster.id, h:fullHeight, floors, balconies1464Count:balconies,
    w:last.x1-r.x0,d:r.z1-r.z0,cxOff:(r.x0+last.x1)/2-ox,czOff:(r.z0+r.z1)/2-oz,
    extW:!info.connW,extE:!info.connE,extN:!info.connN,extS:!info.connS,
    multiCellRuinAnchor:info.planRooms.length>1,mainBarRect:info.cluster.mainBarRect
  }};
}

// Non-playable perimeter buildings have no grid portals. Their cut LOD has a
// continuous corridor, transverse party walls and opposed doorways.
export function addOutskirtsRooms3D(mb,x0,x1,z0,z1,joins={}) {
  const y=ROOM_FLOOR_Y, d=OUTER_WALL, w=x1-x0, h=z1-z0;
  mb.addBox((x0+x1)/2,(y-.42)/2,(z0+z1)/2,w,y+.42,h,archSootMid,
    {topCol:FLOOR_TONE,heat:-25,noBottom:true});
  const run=(alongX,axis,a,b,depth=d)=>{
    if (b-a>.001) addWallSolid(mb,alongX,axis,a,b,depth,y-.01,.45,archSootMid);
  };
  run(true,z0+d/2,x0,x1);
  run(true,z1-d/2,x0,x1);
  if (!joins.joinW) run(false,x0+d/2,z0+d,z1-d);
  if (!joins.joinE) run(false,x1-d/2,z0+d,z1-d);
  if (Math.min(w,h)<2) return;
  const alongX=w>=h, mid=alongX ? (z0+z1)/2 : (x0+x1)/2;
  const a=(alongX ? x0 : z0)+d, b=(alongX ? x1 : z1)-d;
  const count=Math.max(1,Math.round((b-a)/2.25)), span=(b-a)/count;
  for(let i=0;i<count;i++) {
    const start=a+i*span, end=start+span, door=(start+end)/2;
    run(alongX,mid,start,door-.4,.16);
    run(alongX,mid,door+.4,end,.16);
    if (i===0) continue;
    run(!alongX,start,(alongX ? z0 : x0)+d,mid-.08,.16);
    run(!alongX,start,mid+.08,(alongX ? z1 : x1)-d,.16);
  }
}

// The cap interpolates distances to exterior edges in the existing RGB/spec
// channels. Joined edges have no bearing wall. Heat encodes the entrance.
export function addFloorPlanCap3D(mb, x0, x1, z0, z1, joins = {}, door = null) {
  const tag = -30 - ({ S: 1, N: 2, W: 3, E: 4 }[door] || 0);
  const corner = (x, z) => {
    const joined = 33; // Beyond the widest footprint. Never mistaken for an exterior edge.
    const edges = [joins.joinW ? joined : 1+x-x0, joins.joinE ? joined : 1+x1-x, joins.joinN ? joined : 1+z-z0];
    mb.pushVertex(x, 0.45, z, 0, 1, 0, edges, joins.joinS ? joined : 1+z1-z, tag);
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
  if (stitchInfo?.planRooms) return emitRoomCutaway(mb, stitchInfo);
  const wallH = 0.45;
  const capTopY = 0.412; // Clean solid dark-graphite horizontal cutaway cap (< 0.42m stencil partition threshold -> 0 hollow wells!)
  const isTp = Boolean(stitchInfo?.cluster?.isSingle1x1Tp);
  const isCollapsed1x1Cut = Boolean(stitchInfo?.cluster?.isCollapsed1x1Shell);
  const wallT = isTp ? 0.095 : (isEnterable ? 0.115 : 0.125);
  const hs = stitchInfo ? getBakhmutCellHalfSpan(stitchInfo) : ((variant === 2 ? 1.62 : variant === 1 ? 1.48 : 1.54) * 0.5);

  if (stitchInfo && !isCollapsed1x1Cut) {
    const bounds = getBakhmutCellLocalBounds(stitchInfo);
    if (stitchInfo.cluster.isEastFrontCascade && stitchInfo.gx === 17 && stitchInfo.cluster.mainBarRect?.minGx === 15) {
      // Architectural Pass 1: Clean room-by-room floor-plan blueprint across the ENTIRE unified `east_front_ruin` footprint
      // (`wx = 30.25..36.00` => `lx = -4.75..+1.00`, `wz = 16.15..19.85`) in global `СРЕЗ <= 0.450 m`!
      const xPlan0 = -4.75, xPlan1 = 1.00;
      const zPlan0 = bounds.joinN ? -1.00 : -0.85;
      const zPlan1 = bounds.joinS ?  1.00 :  0.85;
      mb.addBox((xPlan0 + xPlan1) * 0.5, 0.22, (zPlan0 + zPlan1) * 0.5, xPlan1 - xPlan0, 0.44, zPlan1 - zPlan0,
        [0.15, 0.145, 0.135], { noBottom: true, spec: 0 });
      addFloorPlanCap3D(mb, xPlan0, xPlan1, zPlan0, zPlan1, {
        joinW: false, joinE: true, joinN: Boolean(bounds.joinN), joinS: Boolean(bounds.joinS)
      });
      return mb.build();
    }
    const { xMin, xMax, zMin, zMax, joinS, joinN, joinE, joinW } = bounds;
    const door = isEnterable && !isTp
      ? stitchInfo.assignedDoorSide || (!joinS ? 'S' : !joinN ? 'N' : !joinE ? 'E' : !joinW ? 'W' : null)
      : null;
    mb.addBox((xMin+xMax)/2, 0.22, (zMin+zMax)/2, xMax-xMin, 0.44, zMax-zMin,
      [0.15, 0.145, 0.135], { noBottom: true, spec: 0 });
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
// The near edge of every tall block is behind the two overview eyes.
// Use the same distance haze and storey coordinates as the northern skyline.
export function emitSouthernDistrict3D(mb) {
  const slate=[.163,.149,.129], brick=[.237,.188,.149], ash=[.107,.097,.084];
  const box=(x,z,w,d,h,c)=>mb.addBox(x,h/2,z,w,h,d,c,{noBottom:true,heat:-21});
  const front=(x,z,y,w,h,c)=>mb.addQuad([x+w/2,y,z],[x-w/2,y,z],
    [x-w/2,y+h,z],[x+w/2,y+h,z],c,0,-21);
  // Stagger garage doors, broken ends and tree crowns along the access lane.
  for (const [x,z,w,h] of [[-48,47,9,2],[-33,49,12,2.4],[-18,45,8,1.8],[-9,46,7,2.3],
    [3,49,6,1.5],[14,46,9,2.1],[29,48,13,2.4],[40,45,6,1.8],[61,47,9,2.1],[76,48,12,2.3]]) {
    box(x,z,w,3,h,brick);
    front(x,z-1.51,h-.17,w,.17,slate);
    const bays=Math.floor(w/2.75);
    for (let i=0;i<bays;i++) front(x+w*((i+.5)/bays-.5),z-1.52,0,2.25,h-.34,ash);
  }
  for (const [x,z,h] of [[-39,53,4],[-23,51,5],[-14,50,3.6],[-4,53,4.8],
    [7,52,4],[9,51,5.4],[22,52,4.3],[38,54,5],[57,52,4.6],[69,54,5.4]]) {
    mb.addCylinder(x,h*.24,z,.066,.13,h*.48,'y',3,ash,{noCaps:true,heat:-19});
    for (const [dx,k,r] of [[-.46,.82,1.42],[.42,1,1.14]]) {
      const rim=i=>[x+dx+r*Math.cos(i*Math.PI*.4),h*(k-.43)+.13*(i%5%2),z+r*Math.sin(i*Math.PI*.4)];
      for (let i=0;i<5;i++) mb.addTri(rim(i+1),rim(i),[x+dx*.64,h*k,z],[.114,.108,.085],0,-19);
    }
  }
  // Offsets leave a sightline between the rows to the factory chimneys.
  const block=(x,z,w,floors,seed)=>{
    const h=floors*1.17, d=4.2, a=x-w/2, b=x+w/2;
    // Amber earth haze, with the base a little darker than the cornice.
    const dust=Math.min(1,(z-53)/24);
    const roof=mixCol([.25,.224,.19],[77/255,68/255,57/255],.28+.52*dust+.17*(seed%2));
    const foot=mixCol([59/255,53/255,45/255],roof,.14+.12*dust);
    const face=(x0,z0,x1,z1,nx,nz)=>{
      const v=(u,y,t)=>mb.pushVertex(u,y,t,nx,0,nz,y ? roof : foot,y/1.17,-20);
      v(x0,0,z0); v(x1,0,z1); v(x1,h,z1);
      v(x0,0,z0); v(x1,h,z1); v(x0,h,z0);
    };
    face(b,z,a,z,0,-1); face(a,z,a,z+d,-1,0);
    face(a,z+d,b,z+d,0,1); face(b,z+d,b,z,1,0);
    mb.addQuad([a,h,z],[a,h,z+d],[b,h,z+d],[b,h,z],ash,0,-21);
    if (seed%3!==1) {
      const cap=seed%2 ? w*.28:w*.67;
      mb.addBox(a+cap*.5,h+.48,z+1.95,cap,.96,3.9,mixCol(slate,roof,.62),{noBottom:true,heat:-21});
      front(a+cap+.4,z-.02,h-.92,.77,.92,ash);
    }
    if (seed%3===0) front(x-.58,z-.04,1.17*(floors-2)+.28,.42,.54,[.81,.472,.19]);
  };
  const lots=[[-92,70,16,7],[-75,73,14,8],[-57,63,12,6],[-44,72,15,7],[-30,68,10,9],
    [-21,74,7,8],[-12,66,9,6],[-2,76,12,7],[12,71,14,9],[23,75,7,6],[35,63,11,7],
    [47,70,10,8],[74,72,11,7],[89,62,14,6],[107,71,18,8],
    [-63,56,12,5],[-38,58,11,5],[-22,55,9,5],[-6,58,8,5],[17,55,10,6],
    [27,57,7,5],[43,54,8,5],[68,56,11,5],[82,55,9,6]];
  lots.forEach(([x,z,w,f],i)=>block(x,z,w,f,i));
  box(4,59,11,6,3.25,slate);
  for (const [x,z,h] of [[.7,63,10.7],[2.8,64,8.6],[52,65,12.3],[-51,59,9.4]]) {
    mb.addCylinder(x,h/2,z,.32,.64,h,'y',6,brick,{heat:-21,noCaps:true});
    front(x,z-.39,h-.76,.74,.28,slate);
  }
}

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

  const nearDiagNwRoad = (x, z, halfClear = 4.35) => {
    if (x > -8.2 || z > 12.0 || z < -49.0) return false;
    const slope = (nwCenterXAtZ(z+.1)-nwCenterXAtZ(z-.1))/.2;
    return Math.abs(x-nwCenterXAtZ(z)) < halfClear*Math.hypot(1,slope);
  };

  const hitsNorthBuilding = (x,z,pad=1.15) =>
    // NW intact 5F building (`wx = -7.0..-3.2, wz = -9.0..+4.6`), side-street connector (`wz = 4.5..11.2`) & diagonal NW asphalt street
    (x>-7.45-pad && x<-2.95+pad && z>-9.15-pad && z<5.15+pad) ||
    (x>-11.20-pad && x<-0.02+pad && z>4.45-pad && z<11.40+pad) ||
    nearDiagNwRoad(x, z, 3.65 + pad * 0.75) ||
    // NE-1 (`wx = 24.90..33.30, wz = -6.45..-2.65`), NE-2 (`wx = 36.42..41.38, wz = -8.55..-1.15`), NE-3 (`wx = 41.55..44.85, wz = -3.45..+9.35`)
    (x>24.85-pad && x<33.35+pad && z>-6.50-pad) ||
    (x>36.35-pad && x<41.45+pad && z>-8.60-pad) ||
    (x>41.50-pad && x<44.90+pad && z>-3.55-pad) ||
    // Compact asphalt parking lot (`wx = 44.35..68.80, wz = -5.40..+8.20`) & right-edge 5F block (`wz >= 9.0` -> ZERO trees inside!)
    (x>43.80-pad && x<76.50 && z>-6.15-pad);

  // The outermost ring extends beyond the fully fogged radius.
  const COLS_N = 52, ROWS_N = 25;
  const mapUtoX = (u) => {
    const s = u * 2.0 - 1.0; // -1..+1
    const curved = s * (0.64 + 0.36 * s * s);
    return 6.0 + curved * 102.0; // -96.0 .. +108.0m
  };
  const sampleSoilHeight = (x, z) => {
    // Keep the subgrade below the entire tangent and the gate ramp.
    if (x < -8 || (x>13 && x<23 && z>-6)) return .009;
    if (z >= -0.30) return 0.018;
    // Keep 100% of near & mid northern district (`z >= -26.5 m`, covering pine forest, NW houses & roads) on a flat urban plane (`0.014..0.036 m`)!
    if ((x >= -8.0 && x <= -2.3 && z >= -9.6) || (x < -8 && z >= -26.5)) {
      return 0.016;
    }
    const h1 = Math.sin(x * 0.31 + 0.8) * Math.cos(z * 0.37 - 0.5);
    const h2 = Math.sin((x - z) * 0.68 + 1.7) * 0.5;
    const bank = Math.max(0, 1.0 - Math.abs(z + 5.8) / 4.8);
    const dTr = Math.abs(x - trackCenterX(z));
    const rut = (z > -22.0) ? Math.exp(-Math.pow((dTr - 0.56) / 0.34, 2)) * Math.max(0, 1.0 - (-z) / 22.0) : 0.0;
    const edgeFlat = (1.0 - clamp01((-56.0 - x) / 18.0)) * (1.0 - clamp01((x - 70.0) / 18.0));
    const nearMicro = Math.max(0.014, 0.028 + (0.014 * h1 + 0.010 * h2 + bank * 0.035 - rut * 0.020) * edgeFlat);
    // Unified level horizontal urban plain (`0` sunken pit/lowland drop) — distant city quarters & factories sit on the same plane as our district!
    return nearMicro;
  };

  // Uneven natural forest-edge Z curve (`treelineZ(x)`):
  const treelineZ = (x) => {
    if (x >= 44.0) return -6.15 + 0.25 * Math.sin(x * 0.45);
    if (x >= 24.5) return -4.20 + 0.35 * Math.sin(x * 0.52);
    if (x <= -7.2) return 3.60 + 0.25 * Math.cos(x * 0.40);
    if (x <= -2.8) return -9.25 + 0.25 * Math.sin(x * 0.48);
    const gatePocket = 2.05 * Math.exp(-Math.pow((x - 18.0) / 2.45, 2));
    const leftMicroBay = 1.05 * Math.exp(-Math.pow((x - 6.2) / 1.9, 2));
    const wave = 0.65 * Math.sin(x * 0.38 + 0.9) + 0.38 * Math.cos(x * 0.76 - 0.4);
    return -2.85 - gatePocket - leftMicroBay + wave;
  };

  const soilPoint = (i, j) => {
    const u = i / (COLS_N - 1);
    const v = j / (ROWS_N - 1);
    const x = i === 0 ? -180 : i === COLS_N - 1 ? 200 : mapUtoX(u);
    const z = j === ROWS_N - 1 ? -170 : -0.28 - Math.pow(v, 1.82) * 121.5;
    const n1 = outUnit(i, j, 216);
    const n2 = outUnit(i * 2 + 7, j * 2 + 3, 523);
    const patch = 0.5 + 0.5 * Math.sin(x * 0.42 + n1 * 2.3) * Math.cos(z * 0.46 - n2 * 2.0);
    const mossBand = 0.5 + 0.5 * Math.sin(x * 0.17 - z * 0.23 + n2 * 1.6);
    const y = x < -8 || (x>13 && x<23 && z>-6) ? .009
      : j===0 ? .024 : sampleSoilHeight(x,z)+(z>-28 ? (n1-.5)*.010 : 0);

    // Base clearing palette: muted dark frontline soil + dry olive-ochre grass & moss (`#1a1f16 .. #2a3020`)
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

    // Deep dark coniferous forest-litter shadow (`luma 13..18`, ZERO lime-green grass behind or left of `СЗ-дом`!)
    const tlZ = treelineZ(x);
    const nwLitterBoost = clamp01((-2.8 - x) / 3.5);
    const inForestK = Math.max(nwLitterBoost * 0.88, clamp01((tlZ + 0.4 - z) / 4.2) * (1.0 - 0.45 * centerPath));
    const deepWoodsR = 0.032 + patch * 0.016;
    const deepWoodsG = 0.043 + patch * 0.020;
    const deepWoodsB = 0.033 + patch * 0.014;
    r = r * (1.0 - inForestK) + deepWoodsR * inForestK;
    g = g * (1.0 - inForestK) + deepWoodsG * inForestK;
    b = b * (1.0 - inForestK) + deepWoodsB * inForestK;

    // Keep dark-graphite urban blend around NE-1..3 & behind them (`x > 24.5m`) so open horizon mist behind NE-1..2 has zero green grass strip!
    const eastUrbanW = clamp01((x - 24.6) / 3.2) * (1.0 - clamp01((x - 43.5) / 2.5) * clamp01((-5.8 - z) / 2.0));
    const flankW = Math.max(
      clamp01((-64.0 - x) / 18.0),
      clamp01((x - 68.0) / 18.0),
      eastUrbanW
    );
    r = r * (1.0 - flankW) + 0.056 * flankW;
    g = g * (1.0 - flankW) + 0.064 * flankW;
    b = b * (1.0 - flankW) + 0.076 * flankW;

    // Match the flat litter bed across the diagonal road and at the NE treeline.
    if (x < -9 || (x > 25 && z < -6.5)) {
      const k = .093 + .018*patch;
      return {x, y, z, color:[k,k+.005,k-.006]};
    }
    const sun = (1 - flankW) * (1 - inForestK);
    return { x, y, z, color: [r*1.18 + .069*sun, g*1.23 + .081*sun, b*1.18 + .046*sun] };
  };

  // Near flat soil (`z >= -6.0m`) stays in `soilMb`; northern forest & valley basin (`z < -6.0m`) goes into `cutFullMb`,
  // while `cutPlinthMb` gets 1 flat dark blueprint quad (`wy = 0.012m <= 0.450m`) to seal global СРЕЗ cleanly!
  const emitSoil = () => {
    const bpCol = [0.052, 0.062, 0.078];
    cutPlinthMb.addQuad([-180, 0.012, -170], [-180, 0.012, -5.85], [200, 0.012, -5.85], [200, 0.012, -170], bpCol, 0.03, -14);
    let prevRow = Array.from({length:COLS_N},(_,i)=>soilPoint(i,0));
    for(let j=1;j<ROWS_N;j++){
      const row=Array.from({length:COLS_N},(_,i)=>soilPoint(i,j));
      for(let i=0;i<COLS_N-1;i++) {
        const points=[prevRow[i],prevRow[i+1],row[i+1],prevRow[i],row[i+1],row[i]];
        const intoCut = row[i].z < -5.85;
        for (const p of points) {
          if (intoCut) cutFullMb.pushVertex(p.x,p.y,p.z,0,1,0,p.color,.04,-18);
          else soilMb.pushVertex(p.x,p.y,p.z,0,1,0,p.color,.04,-14);
        }
      }
      prevRow=row;
    }
  };

  // Cuttable vegetation uses contiguous ranges by sector across the full `-72 .. +76m` forest span.
  const sectorDefs = [
    { minX: -72.0, maxX: -20.0, cx: -42.0, cz: -20.0, w: 52.0, d: 38.0 },
    { minX: -20.0, maxX:  -6.0, cx: -13.0, cz: -20.0, w: 16.0, d: 38.0 },
    { minX:  -6.0, maxX:   8.0, cx:   1.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX:   8.0, maxX:  22.0, cx:  15.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX:  22.0, maxX:  36.0, cx:  29.0, cz: -20.0, w: 14.0, d: 38.0 },
    { minX:  36.0, maxX:  52.0, cx:  44.0, cz: -20.0, w: 16.0, d: 38.0 },
    { minX:  52.0, maxX:  76.0, cx:  63.0, cz: -20.0, w: 24.0, d: 38.0 }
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

  for (let i=0;i<40;i++) {
    const x=-10.5+outUnit(i,11,701)*35.0, z=-.94-outUnit(i,23,709)*5.7;
    if (hitsNorthBuilding(x,z,.42) || Math.abs(x-trackCenterX(z))<.79) continue;
    tuftsBySector[pickSector(x)].push({x,z,h:.13+.26*outUnit(i,37,719),seed:outHash(i,91,727)});
  }

  // 1) Central Pine & Spruce Forest (`wx = -3.0 .. +24.5 m, wz = -24.5 .. -3.4 m`): spire silhouette behind PO-2 fence,
  //    tapering smoothly toward the rear rows so the pale horizon sky & stepped Distant City silhouettes read clearly in Overview (matching `city_approved_ref.jpeg`)!
  for (let row = 0; row < 8; row++) {
    const far = row >= 4;
    const left = -2.6;
    const right = far ? 23.2 : 24.6;
    const count = far ? 9 : 11;
    for (let i = 0; i < count; i++) {
      const x = left + (i + 0.16 + 0.70 * outUnit(i, row, 919)) * (right - left) / count;
      const z = far
        ? -13.2 - (row - 4) * 2.35 - 1.25 * outUnit(i, row, 929)
        : Math.min(treelineZ(x) - 0.78, -3.40 - row * 2.35) - 1.35 * outUnit(i, row, 929);
      if (hitsNorthBuilding(x, z, 1.35) || (z > -8.4 && Math.abs(x - trackCenterX(z)) < 2.15)) continue;
      if (row === 0 && outUnit(i, row, 876) < 0.22) continue;
      const centerTaper = Math.exp(-Math.pow((x - 11.0) / 13.8, 2));
      const neEdgeTaper = x > 21.2 ? Math.max(0.54, 1.0 - (x - 21.2) * 0.13) : 1.0;
      const rearHorizonTaper = clampRange(1.0 - Math.max(0, -z - 9.5) * 0.030, 0.50, 1.0);
      const h = ((5.3 + 2.3 * centerTaper) + (1.8 + 1.4 * centerTaper) * outUnit(i, row, 937)) * neEdgeTaper * rearHorizonTaper;
      const radius = 1.45 + 1.05 * outUnit(i, row, 723);
      const sector = pickSector(x);
      treesBySector[sector].push({ x, z, h, radius, seed: outHash(i, row, 911) });
      if (row < 2) {
        for (let j = 0; j < 2; j++) {
          const sx = x + 1.4 * outUnit(i, j, 113) - 0.70;
          const sz = z + 0.55 + 0.82 * j;
          if (!hitsNorthBuilding(sx, sz, 0.55)) {
            shrubsBySector[sector].push({ x: sx, z: sz, h: 0.65 + outUnit(i, j, 829) * 0.68, seed: outHash(i, j, 839) });
          }
        }
      }
    }
  }

  // Flank pine height envelope: keeps NW (`wx < -3m`) pine treetops cleanly below the Left Distant City skyline (`wz = -58..-105m`).
  const capNwFlankTreeH = (x, z, rawH, jitter) => {
    const gy = sampleSoilHeight(x, z);
    const maxTopWy = 6.85 + 0.435 * Math.min(0, z) + 0.58 * jitter;
    return clampRange(Math.min(rawH, maxTopWy - gy), 2.35, rawH);
  };

  // 2) Step 4a (Section 2) — Controlled Right (NE) Conifer Groups (ZERO giant forest wall above NE-1 & NE-2 roofs! Saves ~14,500 static verts!):
  //    - 4F..5F & dark roofs of NE-1 (`wx = 24.9..33.3`) and NE-2 (`wx = 36.4..41.4`) stay 100% open against pale horizon mist & Right Distant City!
  //    - Narrow LOW screen (`wy_top <= 2.45 m`, strictly below 3F level `~2.9 m`!) in the NE-1 / NE-2 gap (`wx = 33.9..35.8 m`):
  const neLowGapScreen = [
    [34.35, -3.95, 2.22, 1.08, 301],
    [35.28, -5.05, 2.32, 1.12, 302],
    [34.48, -6.25, 2.18, 1.10, 303],
    [35.32, -7.35, 2.12, 1.06, 304]
  ];
  for (const [gx, gz, gh, gr, gs] of neLowGapScreen) {
    const sec = pickSector(gx);
    treesBySector[sec].push({ x: gx, z: gz, h: gh, radius: gr, seed: outHash(gs, 7, 503), darkTone: 0.84 });
    shrubsBySector[sec].push({ x: gx - 0.22, z: gz + 0.42, h: 0.62, seed: outHash(gs, 9, 509) });
  }
  //    - Compact group of dark crowns along the northern edge of the parking pocket right of NE-2 (`wx = 44.8..64.5 m, wz = -6.35..-12.6 m`, 13 crowns):
  const neParkingNorthEdge = [
    [45.40, -6.45, 3.05, 1.28, 311], [47.85, -6.70, 3.25, 1.34, 312], [50.45, -6.40, 2.95, 1.26, 313],
    [53.20, -6.80, 3.30, 1.36, 314], [56.10, -6.50, 3.10, 1.30, 315], [59.15, -6.75, 2.90, 1.26, 316],
    [62.20, -6.55, 2.75, 1.22, 317],
    [46.55, -9.55, 3.35, 1.38, 318], [49.40, -10.10, 3.45, 1.42, 319], [52.45, -9.75, 3.25, 1.36, 320],
    [55.65, -10.30, 3.30, 1.38, 321], [58.85, -9.85, 3.05, 1.32, 322], [61.95, -10.40, 2.85, 1.28, 323]
  ];
  for (const [px, pz, ph, pr, ps] of neParkingNorthEdge) {
    const sec = pickSector(px);
    treesBySector[sec].push({ x: px, z: pz, h: ph, radius: pr, seed: outHash(ps, 11, 661), darkTone: 0.86 });
    if (pz > -7.5) {
      shrubsBySector[sec].push({ x: px + 0.45, z: -6.05, h: 0.64, seed: outHash(ps, 13, 691) });
    }
  }

  // 3) Step 4a (Section 1) — Dense Dark-Conifer Pine Edge (`meanLuma 12..19`) Over Dark Forest Litter Hugging Rear & Left Walls of `СЗ-дом` (`42` crowns):
  //    3a) Tight multi-row pine thicket hugging the rear north wall of `СЗ-дом` (`wx = -9.4..-2.5 m, wz = -9.85..-22.5 m`, 16 crowns merging with central forest!)
  for (let row = 0; row < 4; row++) {
    const count = 4;
    for (let i = 0; i < count; i++) {
      const x = -9.35 + (i + 0.14 + 0.72 * outUnit(i, row, 401)) * (6.85 / count);
      const z = -9.95 - row * 3.35 - 1.15 * outUnit(i, row, 409);
      if (hitsNorthBuilding(x, z, 0.35)) continue;
      const jit = outUnit(i, row, 419);
      const centralBlend = clamp01((x + 5.8) / 3.4);
      const rawH = 4.65 + 1.35 * jit;
      const h = capNwFlankTreeH(x, z, rawH, jit) * (1.0 - centralBlend) + rawH * centralBlend;
      const radius = 1.46 + 0.72 * outUnit(i, row, 421);
      const sec = pickSector(x);
      treesBySector[sec].push({ x, z, h, radius, seed: outHash(i + 80, row, 431), darkTone: 0.84 });
      if (row <= 1) {
        shrubsBySector[sec].push({ x: x + 0.22, z: z + 0.62, h: 0.72, seed: outHash(i, row + 4, 439) });
      }
    }
  }
  //    3b) Dense pine pocket right up against the left/west wall of `СЗ-дом` (`wx = -13.8..-8.05 m, wz = -9.4..+3.3 m`, north-east of the diagonal street, 11 crowns!)
  const nwWestWallSpecs = [
    [-8.25,  2.85, 4.15, 1.32, 441], [-8.35,  0.45, 4.45, 1.38, 442], [-8.30, -2.10, 4.60, 1.42, 443],
    [-8.35, -4.65, 4.55, 1.40, 444], [-8.30, -7.25, 4.65, 1.44, 445],
    [-10.45, -1.55, 4.35, 1.36, 446], [-10.75, -4.25, 4.50, 1.40, 447], [-11.05, -6.95, 4.55, 1.44, 448],
    [-11.35, -9.55, 4.45, 1.42, 449], [-13.20, -6.15, 4.25, 1.36, 450], [-13.65, -8.95, 4.35, 1.38, 451]
  ];
  for (const [wxT, wzT, whT, wrT, wsT] of nwWestWallSpecs) {
    if (hitsNorthBuilding(wxT, wzT, 0.22)) continue;
    const jit = outUnit(wsT, 3, 457);
    const h = capNwFlankTreeH(wxT, wzT, whT, jit);
    const sec = pickSector(wxT);
    treesBySector[sec].push({ x: wxT, z: wzT, h, radius: wrT, seed: outHash(wsT, 5, 463), darkTone: 0.82 });
    shrubsBySector[sec].push({ x: wxT + 0.32, z: wzT + 0.48, h: 0.68, seed: outHash(wsT, 7, 479) });
  }
  //    3c) Cohesive outer NW pine woods beyond the diagonal asphalt street (`wx = -56.0..-15.5 m, wz = -25.0..-4.0 m`, 16 crowns framing the upper-left corner)
  for (let i = 0; i < 16; i++) {
    const row = i >> 3;
    const colIdx = i & 7;
    const x = -54.5 + (colIdx + 0.16 + 0.68 * outUnit(colIdx, row, 487)) * (39.0 / 8);
    const zRoad = (x + 14.35) / 1.81 + 0.8;
    const z = row === 0
      ? Math.max(-24.0, Math.min(-4.5, zRoad - 4.95 - 1.6 * outUnit(colIdx, 1, 491)))
      : Math.max(-25.5, zRoad + 5.20 + 2.4 * outUnit(colIdx, 2, 493));
    if (z > 6.5 || hitsNorthBuilding(x, z, 0.35)) continue;
    const jit = outUnit(i, 4, 499);
    const h = capNwFlankTreeH(x, z, 4.15 + 1.05 * jit, jit);
    const sec = pickSector(x);
    treesBySector[sec].push({
      x, z, h,
      radius: 1.45 + 0.72 * outUnit(i, 6, 503),
      seed: outHash(i + 150, 8, 521),
      darkTone: 0.82
    });
  }

  const emitGrassTuft = (t) => {
    const gy = sampleSoilHeight(t.x,t.z);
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
    const gy = sampleSoilHeight(s.x, s.z);
    if (s.z>28) cutFullMb.addCylinder(s.x,gy-.01,s.z,.31,.33,.032,'y',10,[.121,.093,.067],{heat:-18});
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

  let totalOutskirtsTreesCount = 0;
  let floatingTreesCount = 0, bushesOnSidewalksCount = 0;
  let treesOnOutskirtsRoadsCount=0, minTreeClearance=Infinity, bushesOnAsphaltCount=0;
  const recordGroundedTree = (x,z,groundY,trunkBotY) => {
    // Use the largest trunk base radius, including the near spruce tier.
    const clearance=roadClearance(x,z)-TREE_BASE_RADIUS;
    if (clearance<TREE_SHOULDER) treesOnOutskirtsRoadsCount++;
    minTreeClearance=Math.min(minTreeClearance,clearance);
    totalOutskirtsTreesCount++;
    if (trunkBotY > groundY - 0.18) floatingTreesCount++;
  };

  const emitTallPineOrSpruce = ({x,z,h,radius,seed,darkTone=1.0}) => {
    const start=cutFullMb.data.length, y=sampleSoilHeight(x,z);
    const near = z >= -9.6 && z <= 12.0;
    const midTier = !near && z >= -18.5;
    const dark=shadeCol([.042,.063,.044], darkTone), mid=shadeCol([.096,.126,.081], darkTone);
    const top=shadeCol([.172,.222,.136], darkTone), bark=[.071,.061,.049];
    // Root EVERY pine & spruce trunk `-0.32 m` deep into ground across all tiers (`near`, `midTier`, AND `far` -> `floatingTreesCount === 0`!)
    const trunkBot = y - 0.32;
    const trunkTop = y + h * 0.56;
    cutFullMb.addCylinder(x, (trunkBot + trunkTop) * 0.5, z, 0.068, 0.175, trunkTop - trunkBot, 'y', near ? 4 : 3, bark, { noCaps: true });
    recordGroundedTree(x,z,y,trunkBot);
    // Optimized 3-tier conifer canopy (`near >= -9.6m`, `mid -18.5..-9.6m`, `far < -18.5m`) staying well within <= 415k vertex budget.
    const lobes = near ? 4 : (midTier ? 4 : 3);
    for(let j=0;j<lobes;j++) {
      const phase=seed%23+j*2.39;
      const t=j/(lobes-1), reach=radius*(.38-.32*t);
      const cx=x+reach*Math.cos(phase), cz=z+reach*Math.sin(phase);
      const r=radius*(near ? .88-.52*t : (midTier ? .94-.50*t : 1-.43*t));
      const cy=y+h*(near ? .24+.60*t : (midTier ? .24+.58*t : .32+.50*t));
      const apex=[cx+.12*r,cy+h*(.18-.03*t),cz-.15*r];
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
        const shade=shadeCol(mid,.58+.62*outUnit(seed+k,j,613));
        const tip=shadeCol(top,.62+.38*t);
        pushTri(cutFullMb,apex,tip,a,dark,b,shade,dx,1,dz);
        if (near) {
          if (j===0) pushTri(cutFullMb,hub,dark,a,dark,b,shade,dx,-1,dz);
          const fork=[cx+dx*.62,cy-h*(.02+.06*outUnit(seed,k,874)),cz+dz*.62];
          pushTri(cutFullMb,a,shade,b,mid,fork,dark,dx,1,dz);
          if (j >= 2 && (j+k)%2 === 0) {
            const needle=[cx+dx*.49-dz*.18,cy+.045*h,cz+dz*.49+dx*.18];
            const shoot=[cx+dx*.37,cy+.115*h,cz+dz*.37];
            pushTri(cutFullMb,a,dark,needle,shade,shoot,tip,dx,1,dz);
            pushTri(cutFullMb,needle,shade,b,dark,shoot,tip,dx,1,dz);
          }
        }
        a=b;
      }
    }
    if (near || midTier) {
      const nSprays = near ? 7 : 4;
      const a = seed;
      const tx = x + 0.08 * Math.cos(a), tz = z + 0.08 * Math.sin(a), ty = y + h;
      for (let k = 0; k < nSprays; k++) {
        const u = a + k * 2.4, q = radius * (0.09 + 0.024 * k), dx = Math.cos(u) * q, dz = Math.sin(u) * q;
        const by = ty - h * (0.018 + 0.036 * k);
        pushTri(cutFullMb, [tx, by + h * 0.06, tz], top, [tx + dx, by - h * 0.07, tz + dz], mid,
          [tx - dz * 0.52, by - h * 0.12, tz + dx * 0.52], dark, dx, 0.52, dz);
      }
    }
    for(let i=start;i<cutFullMb.data.length;i+=11) {
      cutFullMb.data[i+9]=z;
      cutFullMb.data[i+10]=-19;
    }
  };

  // Level Urban Horizon Skyline (`wz = -40 .. -74 m` + West/East avenue flanks, ZERO random `-2.2*outUnit` pit sink!):
  // Middle distance. Align the balcony stacks with the existing window
  // material's 0.78 bays/m. Each has a slab, two returns, a screen and rail.
  const emitStreetDetails = (x,z,w,d,floors,base,step,seed,entry,street) => {
    const rim = [.255,.252,.235], steel = [.065,.072,.080];
    const top = base+floors*step;
    for (const [alongX,sign] of [[true,1],[true,-1],[false,1],[false,-1]]) {
      const center = alongX ? x : z, span = alongX ? w : d;
      const plane = alongX ? z+sign*d/2 : x+sign*w/2;
      const pt = (u,y,off) => alongX ? [u,y,plane+sign*off] : [plane+sign*off,y,u];
      const quad = (a,b,c,e,col) => {
        if (alongX === (sign>0)) cutFullMb.addQuad(a,b,c,e,col,.08,-21);
        else cutFullMb.addQuad(b,a,e,c,col,.08,-21);
      };
      const lo = center-span/2, hi = center+span/2;
      quad(pt(lo,top,0),pt(hi,top,0),pt(hi,top+.14,0),pt(lo,top+.14,0),rim);
      quad(pt(lo,top+.14,0),pt(hi,top+.14,0),pt(hi,top+.14,-.14),pt(lo,top+.14,-.14),rim);
      const plinth=(l,r)=>quad(pt(l,base-.45,.01),pt(r,base-.45,.01),pt(r,base,.01),pt(l,base,.01),[.168,.162,.15]);
      if (entry && sign===1 && alongX===entry.alongX) {
        const {u,head}=entry, ground=base-.33;
        const face=alongX ? 'S' : 'E';
        plinth(lo,u-.26);
        plinth(u+.26,hi);
        entry1464(cutFullMb,face,plane,u-.26,u+.26,ground,head,.36,seed,-21);
        emitPanelVerge(cutFullMb,face,plane,lo,hi,ground,[u],.86);
      } else plinth(lo,hi);
      // Sills and deep jambs on the visible elevations use the same world
      // pitch as the recessed panes in the distant-wall material.
      const facing = sign*(alongX ? 14-z : 18-x)>0;
      if (street && facing) {
        for (let bay=Math.ceil((lo+.37)*.78-.5); (bay+.5)/.78<hi-.37; bay++) {
          const u=(bay+.5)/.78, l=u-.321, r=u+.321;
          for (let f=0;f<5;f++) {
            if (f===0 && entry && Math.abs(u-entry.u)<.4) continue;
            const b=base+step*(f+.26), t=base+step*(f+.78);
            const trim=[.229,.222,.202];
            quad(pt(l,b,.076),pt(r,b,.076),pt(r,b,0),pt(l,b,0),trim);
            quad(pt(l,b,0),pt(l,b,.064),pt(l,t,.064),pt(l,t,0),steel);
            quad(pt(r,b,.064),pt(r,b,0),pt(r,t,0),pt(r,t,.064),trim);
          }
        }
      }
      if (!street && (!facing || span<6)) continue;
      const first = Math.ceil((lo+.65)*.78-.5);
      for (let c=first; (c+.5)/.78 < hi-.65; c+=street ? 3 : 5) {
        const u=(c+.5)/.78, l=u-.49, r=u+.49;
        for (let fl=1; fl<floors; fl++) {
          const y=base+fl*step+.025, t=y+.41;
          const paint=shadeCol([.232,.212,.183],.76+.24*outUnit(seed+c,1,794));
          quad(pt(l,y,.39),pt(r,y,.39),pt(r,y,0),pt(l,y,0),steel);
          quad(pt(l,y,0),pt(l,y,.39),pt(l,t,.39),pt(l,t,0),paint);
          quad(pt(r,y,.39),pt(r,y,0),pt(r,t,0),pt(r,t,.39),paint);
          quad(pt(l,y,.39),pt(r,y,.39),pt(r,t,.39),pt(l,t,.39),paint);
          quad(pt(l,t-.04,.396),pt(r,t-.04,.396),pt(r,t,.396),pt(l,t,.396),steel);
        }
      }
    }
    const axisX = w>d;
    for (const k of [-.37,.37]) {
      cutFullMb.addBox(x+(axisX?w*k:0),top+.22,z+(axisX?0:d*k),.55,.44,.52,
        rim,{heat:-21,topCol:steel,noBottom:true});
    }
  };

  const skylineLots = [];
  const emitHorizonBlock = (x,z,w,d,seed,street=false) => {
    const shellStart = cutFullMb.data.length;
    // Keep panel joints vertical and in phase with balcony stacks, including
    // on the third row. Haze is distance based in the existing city material.
    const floors=5, floorH=PANEL_STEP, h=5*floorH;
    const y0=sampleSoilHeight(x,z)+.48, yBot=y0-.84;
    skylineLots.push([x,z,w,d]);
    // Align the recessed entry with one full bay of the distant wall material.
    const alongX=w>=d, center=alongX ? x : z;
    const entry=street
      ? {alongX,u:(Math.floor(center*.78)+.5)/.78,head:y0+.63} : null;
    emitStreetDetails(x,z,w,d,floors,y0,floorH,seed,entry,street);
    const yTop = y0 + h;
    const p = (u,y,v) => [x+u,y,z+v];
    const face = (a, b, nx, nz, col) => {
      const v = (q, y, fl) => cutFullMb.pushVertex(...p(q[0], y, q[1]), nx, 0, nz, col, fl, -20);
      const fBot = (yBot-y0)/floorH, fTop=floors;
      const section=(l,r,bottom,fl)=>{
        v(l,bottom,fl); v(r,bottom,fl); v(r,yTop,fTop);
        v(l,bottom,fl); v(r,yTop,fTop); v(l,yTop,fTop);
      };
      if (entry && (alongX ? nz : nx)===1) {
        const offset=entry.u-center;
        const at=k=>alongX ? [offset+k,d/2] : [w/2,offset-k];
        section(a,at(-.26),yBot,fBot);
        section(at(-.26),at(.26),entry.head,(entry.head-y0)/floorH);
        section(at(.26),b,yBot,fBot);
      } else section(a,b,yBot,fBot);
    };
    const tone = .97 + .06 * outUnit(seed, 2, 213);
    const wall = shadeCol([.287,.253,.211],tone*(street ? 1.03 : .97));
    const end  = shadeCol(wall,.86);
    const roof = shadeCol([.061,.069,.077],tone);
    finishBakhmutMasonry(cutFullMb.data,shellStart);
    const a = [-w / 2, d / 2], b = [w / 2, d / 2], e = [w / 2, -d / 2], f = [-w / 2, -d / 2];
    face(a, b, 0, 1, wall);
    face(b, e, 1, 0, end);
    face(e, f, 0, -1, end);
    face(f, a, -1, 0, end);
    const r0 = p(-w / 2, yTop, d / 2), r1 = p(w / 2, yTop, d / 2), r2 = p(w / 2, yTop, -d / 2), r3 = p(-w / 2, yTop, -d / 2);
    cutFullMb.pushVertex(...r0, 0, 1, 0, roof, 1.0, -21.0);
    cutFullMb.pushVertex(...r1, 0, 1, 0, roof, 1.0, -21.0);
    cutFullMb.pushVertex(...r2, 0, 1, 0, roof, 1.0, -21.0);
    cutFullMb.pushVertex(...r0, 0, 1, 0, roof, 1.0, -21.0);
    cutFullMb.pushVertex(...r2, 0, 1, 0, roof, 1.0, -21.0);
    cutFullMb.pushVertex(...r3, 0, 1, 0, roof, 1.0, -21.0);
  };

  // Intact five-storey courts facing the NW street and the east parking lot.
  const emitOutskirtsCourt1464 = (cx, cz, w, d, seed) => {
    const shellStart = cutFullMb.data.length;
    const gy = sampleSoilHeight(cx, cz);
    const x0 = cx - w * 0.5, x1 = cx + w * 0.5, z0 = cz - d * 0.5, z1 = cz + d * 0.5;
    const plTop = 0.50, bodyH = PANEL_WALL_H, parH = 0.16;
    const yRoof = gy + bodyH, yPar = yRoof + parH;
    const step = (bodyH - plTop - PANEL_ATTIC_H) / 5;
    const plinthC=[.168,.162,.15], tarBase=[.062,.070,.082], tarRoll=[.080,.088,.100];
    const parSide = [0.194, 0.206, 0.218], parTop = [0.238, 0.250, 0.262], ventDark = [0.102, 0.110, 0.120];
    addOutskirtsRooms3D(cutPlinthMb,x0,x1,z0,z1);
    emitCourtFacades3D(cutFullMb, x0, x1, z0, z1, gy+plTop, step, yRoof, seed);
    // 4-side roof parapet, dark tar ruberoid deck, roll seams & concrete vent blocks
    cutFullMb.addQuad([x0 + 0.05, yRoof + 0.002, z1 - 0.05], [x1 - 0.05, yRoof + 0.002, z1 - 0.05], [x1 - 0.05, yRoof + 0.002, z0 + 0.05], [x0 + 0.05, yRoof + 0.002, z0 + 0.05], tarBase, 0.04, -14);
    cutFullMb.addQuad([x0 + 0.22, yRoof + 0.006, cz - 0.35], [x1 - 0.22, yRoof + 0.006, cz - 0.35], [x1 - 0.22, yRoof + 0.006, z0 + 0.25], [x0 + 0.22, yRoof + 0.006, z0 + 0.25], tarRoll, 0.04, -14);
    cutFullMb.addQuad([x0 + 0.22, yRoof + 0.006, z1 - 0.25], [x1 - 0.22, yRoof + 0.006, z1 - 0.25], [x1 - 0.22, yRoof + 0.006, cz + 0.35], [x0 + 0.22, yRoof + 0.006, cz + 0.35], tarRoll, 0.04, -14);
    const rim = 0.15;
    cutFullMb.addBox(cx, yRoof + parH * 0.5, z0 + rim * 0.5, w, parH, rim, parSide, { topCol: parTop, noBottom: true, heat: -14 });
    cutFullMb.addBox(cx, yRoof + parH * 0.5, z1 - rim * 0.5, w, parH, rim, parSide, { topCol: parTop, noBottom: true, heat: -14 });
    cutFullMb.addBox(x0 + rim * 0.5, yRoof + parH * 0.5, cz, rim, parH, d - rim * 2, parSide, { topCol: parTop, noBottom: true, heat: -14 });
    cutFullMb.addBox(x1 - rim * 0.5, yRoof + parH * 0.5, cz, rim, parH, d - rim * 2, parSide, { topCol: parTop, noBottom: true, heat: -14 });
    cutFullMb.addBox(cx - w * 0.18, yRoof + 0.26, cz, 0.66, 0.52, 0.52, parSide, { topCol: ventDark, noBottom: true, heat: -14 });
    cutFullMb.addBox(cx + w * 0.22, yRoof + 0.22, cz + 0.25, 0.44, 0.44, 0.38, parSide, { topCol: ventDark, noBottom: true, heat: -14 });
    finishBakhmutMasonry(cutFullMb.data,shellStart,cx>36 ? yRoof : null);
  };

  const emitSkyline = () => {
    // A single far-depth triangle in the permanent terrain batch covers
    // every heading and pitch, even when the forest is cut away.
    for (const [x, y] of [[-1,-1], [3,-1], [-1,3]]) {
      soilMb.pushVertex(x, -2, -y, 0, 1, 0, [0,0,0], 0, -22);
    }

    const emitBoilerStack = (x, z, h) => {
      const y0 = sampleSoilHeight(x, z) - 0.6;
      const stackCol = [0.046, 0.054, 0.066];
      const capCol   = [0.034, 0.040, 0.050];
      cutFullMb.addCylinder(x, y0 + (h + 0.6) * 0.5, z, 0.36, 0.78, h + 0.6, 'y', 8, stackCol, { heat: -21.0, noCaps: true });
      cutFullMb.addCylinder(x, y0 + h + 0.6, z, 0.43, 0.43, 0.24, 'y', 8, capCol, { heat: -21.0 });
    };

    const emitWaterTower = (x, z, h) => {
      const y0 = sampleSoilHeight(x, z) - 0.6;
      const shaftH = h * 0.70 + 0.6;
      const tankH  = h * 0.30;
      const colShaft = [0.044, 0.052, 0.064];
      const colTank  = [0.050, 0.060, 0.072];
      cutFullMb.addCylinder(x, y0 + shaftH * 0.5, z, 0.52, 0.82, shaftH, 'y', 8, colShaft, { heat: -21.0, noCaps: true });
      cutFullMb.addCylinder(x, y0 + shaftH + tankH * 0.5, z, 1.32, 1.18, tankH, 'y', 8, colTank, { heat: -21.0 });
      cutFullMb.addCylinder(x, y0 + shaftH + tankH + 0.22, z, 0.15, 1.36, 0.44, 'y', 8, colShaft, { heat: -21.0, noCaps: true });
    };

    // 1) Left & West Flank Distant City (`wx = -96 .. +14 m, wz = -55 .. -78 m`): organic overlapping stepped Soviet clusters & low open center horizon (matching `city_approved_ref.jpeg`!)
    const leftHorizonBlocks = [
      [-92.0,   2.0,  5.0, 12.8],
      [-94.0, -18.0,  5.0, 12.2],
      [-83.0, -47.0, 12.0,  4.8],
      [-74.0, -56.5, 14.5,  5.0],
      [-58.5, -55.0, 17.5,  6.2],
      [-45.0, -57.5,  9.4,  4.8],
      [-35.5, -55.5, 12.8,  4.6],
      [-23.5, -58.0, 13.6,  4.6],
      [-9.5,  -61.5, 15.5,  5.0],
      [8.5,   -63.0, 14.8,  4.8],
      [-80.0, -72.0, 15.0,  5.2],
      [-63.0, -70.5, 11.2,  5.0],
      [-50.5, -73.0, 16.0,  5.2],
      [-31.0, -71.5, 10.5,  5.0],
      [-17.5, -74.0, 14.2,  5.0]
    ];
    leftHorizonBlocks.forEach(([bx,bz,bw,bd],i)=>emitHorizonBlock(bx,bz,bw,bd,100+i));
    emitBoilerStack(-53.5, -60.5, 13.5);
    emitWaterTower(-28.5, -60.0, 9.8);

    // 2) Right & East Flank Distant City (`wx = +25 .. +104 m, wz = -55 .. -76 m`): stepped industrial & residential cluster behind NE-1 & NE-2!
    const rightHorizonBlocks = [
      [26.5, -60.0, 14.2,  5.0],
      [39.0, -56.0, 10.4,  5.0],
      [48.5, -57.5, 13.2,  4.8],
      [63.5, -55.5, 17.6,  6.6],
      [78.5, -57.0, 11.4,  5.0],
      [91.5, -59.5, 14.0,  5.0],
      [32.0, -72.5, 15.0,  5.2],
      [45.5, -70.5, 10.6,  5.2],
      [57.5, -73.5, 15.4,  5.4],
      [71.5, -71.5, 11.2,  5.2],
      [85.5, -74.0, 14.6,  5.2],
      [100.0, -28.0, 5.0, 12.8],
      [102.0,  -6.0, 5.0, 13.2]
    ];
    rightHorizonBlocks.forEach(([bx,bz,bw,bd],i)=>emitHorizonBlock(bx,bz,bw,bd,200+i));
    emitBoilerStack(58.8, -60.5, 14.6);
    emitWaterTower(70.8, -59.5, 10.8);
  };

  // ── 4. Emit Contiguous `cutFullMb` & `cutPlinthMb` Spans Per Northern Forest Sector (`uncutOutskirts = 0`, `maxCutY <= 0.450m`) ──
  // Low-detail perimeter stands. Every trunk is rooted >= 0.30 m deep into terrain (`floatingTreesCount === 0`!).
  const standTree = (x,z,h,r,seed,park=false) => {
    if (roadClearance(x,z)<TREE_SHOULDER+TREE_BASE_RADIUS) return;
    const y = park ? .06 : sampleSoilHeight(x,z);
    const tint = .85 + .15*outUnit(seed,7,53);
    const color = shadeCol(park ? [.129,.145,.128] : [.109,.127,.105], tint);
    const stem = [.077,.069,.062];
    const tier = (u,v,top,base,col,n=5) => cutFullMb.addCylinder(x,y+h*(u+v)/2,z,
      top,base,h*(v-u),'y',n,col,{heat:-19,noCaps:true});
    const trunkBot = y - 0.32;
    const trunkTop = y + h * (park ? 0.67 : 0.48);
    cutFullMb.addCylinder(x, (trunkBot + trunkTop) * 0.5, z, 0.07, 0.12, trunkTop - trunkBot, 'y', 4, stem, { heat: -19, noCaps: true });
    recordGroundedTree(x,z,y,trunkBot);
    if (park) {
      // Three asymmetric lobes share a dark centre, with irregular ridges and
      // warmer highlights on the upper facets. No open cylinder ends.
      for (let j=0; j<3; j++) {
        const phase=seed*1.91+j*2.094;
        const cx=x+.41*r*Math.cos(phase), cz=z+.41*r*Math.sin(phase);
        const cy=y+h*(.54+.09*j+.06*outUnit(seed,j,823));
        const peak=[cx+.18*r,cy+h*.245,cz-.09*r];
        const base=[cx,cy-.23*h,cz];
        const mid=shadeCol(color,.80+.09*j), dark=shadeCol(color,.58);
        const ring = upper => Array.from({length:5},(_,k)=>{
          const a=phase+k*Math.PI*.4+(upper ? .46 : 0);
          const radius=r*(.53+.35*outUnit(seed,k+j,upper?821:827));
          const lift = (upper ? .127 : -.092)*h+.54*(outUnit(seed,k+j,upper?829:831)-.5);
          return [cx+radius*Math.cos(a),cy+lift,cz+radius*Math.sin(a)];
        });
        const low=ring(false), high=ring(true);
        const first=cutFullMb.data.length;
        for(let k=0;k<5;k++){
          const a=low[k], b=low[(k+1)%5], c=high[k], d=high[(k+1)%5];
          const dx=c[0]-cx, dz=c[2]-cz;
          pushTri(cutFullMb,c,mid,d,mid,peak,color,0,1,0);
          pushTri(cutFullMb,a,dark,c,mid,b,mid,dx,0,dz);
          pushTri(cutFullMb,b,mid,c,mid,d,color,dx,0,dz);
          pushTri(cutFullMb,b,mid,a,dark,base,dark,0,-1,0);
        }
        for(let k=first+10;k<cutFullMb.data.length;k+=11) cutFullMb.data[k]=-19;
      }
    } else {
      tier(.15,.72,.17*r,r,shadeCol(color,.87));
      tier(.45,1,.02,.77*r,color);
    }
  };

  // Follow the two street grids out past the forest. Coordinates are centre,
  // footprint and number of storeys. The last row overlaps the hazy skyline
  // in projection without occupying a factory or the NW diagonal carriageway.
  const eastCourts = [
    [32,-18.7,12.6,4.4], [42,-19,4.5,6.5], [56,-17,13,4.8],
    [65,-18,4.5,6.6], [55,-4,12.6,4.3], [65,.6,4.4,8],
    [32,-31,13.4,4.6], [42,-32,4.5,9.6], [52,-32,4.6,10],
    [62,-34,11.6,4.4], [30,-44.5,4.6,6.8], [39,-46,11.6,4.6],
    [59,-45,15,4.5], [78,-44,9,4], [90,-45,10,5],
    [76,-31.5,4.8,9.6], [89,-31,10.5,4.6], [78,-17,10,4.8],
    [91,-14,4.5,13.6], [77,-3,4.8,9.4], [88,0,12,4.6],
    [78,14,10,4.5], [91,12,4.8,11.6]
  ];
  const westCourts = [
    [-15,-22,4.3,10.6], [-24,-30.5,11,4.6], [-37,-32,4.4,9],
    [-47,-31,10,4.5], [-17,-44,8,4.7], [-27,-45,8,4.5],
    [-43,-45,13,4.7], [-61,-43,8,4.5],
    [-30,6.5,10.5,4.5], [-42,2,4.4,13], [-54,-9,10,4.8],
    [-55,7,12.5,4.7], [-68,7,4.4,10], [-68,-12,4.7,14],
    [-81,9,10,4.6], [-81,-5,10,4.5], [-81,-19,4.5,12]
  ];
  const courts = [...eastCourts,...westCourts];
  const obstructsCourt = (x,z) =>
    courts.some(([cx,cz,w,d]) => Math.abs(x-cx)<w/2+1.16 && Math.abs(z-cz)<d/2+1.16) ||
    roadClearance(x,z)<TREE_SHOULDER+TREE_BASE_RADIUS;
  const emitDistricts = () => {
    courts.forEach(([x,z,w,d],i) => {
      if (x>46 && x<70 && z>=-4) emitOutskirtsCourt1464(x,z,w,d,310+i);
      else emitHorizonBlock(x,z,w,d,310+i,true);
    });
    // Beyond the roofs the silhouettes dissolve into the same mist as the soil.
    for (let i=0; i<5; i++) {
      for (const side of [-1,1]) {
        const x = side*(21+i*15)+(side>0 ? 9 : 0);
        emitHorizonBlock(x,-84+2*(i%2),11,5,401+i);
        emitHorizonBlock(side<0 ? -119 : 111,12-i*14,5,10,410+i);
      }
    }
    const pavement=[.183,.185,.183], asphalt=[.099,.104,.108];
    for (const [x0,z0,x1,z1] of districtDrives) {
      const cross=z0===z1;
      const a=cross ? x0 : z0, b=cross ? x1 : z1, axis=cross ? z0 : x0;
      const nwStart=!cross && NW_WEST_LINKS.includes(x0);
      const nwEnd=!cross && NW_EAST_LINKS.includes(x0);
      const atAvenue=z1===20.65, atGate=x0===18 && !cross;
      const pocket=cross && z0===7.05;
      const first=nwStart || pocket ? a : a-LANE_HALF;
      const last=nwEnd || atAvenue || atGate ? b : b+LANE_HALF;
      const point=(s,t,h)=>{
        if (cross) return [s,h,axis+t];
        const x=axis+t;
        if (nwStart && s===first) s=tangentZ(x,-3.1);
        if (nwEnd && s===last) s=tangentZ(x,3.1);
        if (atGate && s>last-2.4) t+=(s-last+2.4)/2.4*Math.sign(t)*(2.16-LANE_HALF);
        return [axis+t,h,s];
      };
      const band=(l,r,u,v,h,col)=>{
        if (r<=l) return;
        if ((u>v)===cross) [u,v]=[v,u];
        cutFullMb.addQuad(point(l,u,h),point(l,v,h),point(r,v,h),point(r,u,h),col,.04,-18);
      };
      const cuts=districtDrives
        .filter(([x,z,u,v])=>cross ? x===u && z<=axis && v>=axis : z===v && x<=axis && u>=axis)
        .map(([x,z,u,v])=>cross ? [x,z,v] : [z,x,u])
        .filter(([t])=>t>=a && t<=b).sort(([t],[s])=>t-s);
      // The last metres of each exit meet the flush through carriageway.
      const y=cross ? .126 : .124;
      const approach=atAvenue || atGate ? 2.4 : nwEnd ? 1.2 : 0;
      const lo=first+(nwStart ? 1.2 : 0), hi=last-approach;
      const ramp=(from,to,h0,h1)=>{
        const w=cross ? LANE_HALF : -LANE_HALF;
        cutFullMb.addQuad(point(from,-w,h0),point(from,w,h0),point(to,w,h1),point(to,-w,h1),asphalt,.04,-18);
      };
      if (nwStart) ramp(first,lo,.019,y);
      band(lo,hi,-LANE_HALF,LANE_HALF,y,asphalt);
      if (approach) ramp(hi,last,y,.019);
      // A BR-100 cap and paving on each exposed edge. A terminating
      // T branch opens only the side of the street that it approaches.
      for (const side of [-1,1]) {
        let start=first;
        const walk=end=>{
          if(end<=start) return;
          // The parking pocket opens to the entire drive aisle.
          if (pocket && side<0) return;
          band(start,end,side*LANE_HALF,side*WALK_HALF,.134,pavement);
          band(start,end,side*LANE_HALF,side*(LANE_HALF+.14),.14,[.295,.298,.294]);
          for(let t=Math.ceil(start);t<end-.02;t++)
            band(t,t+.02,side*LANE_HALF,side*(LANE_HALF+.14),.142,[.14,.143,.14]);
        };
        for(const [t,min,max] of cuts){
          if (side<0 ? min===axis : max===axis) continue;
          walk(t-LANE_HALF);
          start=t+LANE_HALF;
        }
        if (atGate) {
          walk(hi);
          start=hi;
        }
        walk(last);
      }
      if (b-a>14) for(let t=a+2;t<b-1.5;t+=3.10) {
        if (t+1.2>hi || cuts.some(([k])=>Math.abs(k-t-.6)<1.95)) continue;
        band(t,t+1.2,-.045,.045,y+.003,[.273,.27,.25]);
      }
    }
    // Broken belts along the inside of the courts. Reject a root before
    // baking if it would pierce a wall, a driveway or the curving road.
    const belts = [
      [25,-14,19,0],[24,-21.5,44,0],[23,-36.5,45,0],[26,-42,39,0],
      [49,-11.7,13,0],[49,-7,11,0],[60,3,0,5],[68.5,-20,0,27],
      [73,-23,0,39],[81,-35,0,35],[89,-21,0,13],[88,7,0,11],
      [-12,-36,0,21],[-18,-34,0,19],[-52,-36,39,0],[-50,-41.5,36,0],
      [-53,-24,19,0],[-35,-11,0,22],[-40,-5,0,17],[-59,-5,11,0],
      [-61,2,0,11],[-72,-24,0,35],[-84,-27,0,39],
      [-84,-52,68,0],[23,-52,71,0],[-80,-65,60,0],[28,-65,69,0],
      [4,-29,0,10],[9,-34,0,12],[-5,-32,0,14],[-7,-34,20,0]
    ];
    for (let i=0; i<belts.length; i++) {
      const [ax,az,dx,dz] = belts[i], n = Math.ceil((dx+dz)/2.07);
      for (let j=0; j<n; j++) {
        const t=(j+outUnit(i,j,593)*.63)/n;
        const x=ax+dx*t+1.25*(outUnit(i,j,595)-.5);
        const z=az+dz*t+1.25*(outUnit(i,j,597)-.5);
        if (nearDiagNwRoad(x,z) || obstructsCourt(x,z)) continue;
        standTree(x,z,2.7+2.12*outUnit(i,j,601),.92+.55*outUnit(i,j,603),500+i*59+j);
      }
    }
  };

  // Irregular concentric stands. Two overlapping crowns and a triangular
  // trunk cost 48 vertices per tree and share the original forest draw.
  const ringSectors=Array(24).fill(0);
  const emitHorizonForest = () => {
    const lots=[...courts,...skylineLots,[-23.5,-17.5,8.2,3.8],[-33,-19.5,3.9,8.6]];
    for (let row=0;row<10;row++) {
      const radius=48+row*6.9, n=Math.round(2*Math.PI*radius/2.98);
      for (let i=0;i<n;i++) {
        const a=2*Math.PI*(i+.84*outUnit(i,row,1271))/n;
        const r=radius+2.4*Math.sin(7*a+row*.42)+4*(outUnit(i,row,1273)-.5);
        const x=18+Math.cos(a)*r, z=14+Math.sin(a)*r;
        if (roadClearance(x,z)<TREE_SHOULDER+TREE_BASE_RADIUS ||
            (z>-7 && z<20 && x>35 && x<69) ||
            lots.some(([u,v,w,d])=>Math.abs(x-u)<w/2+1.55 && Math.abs(z-v)<d/2+1.55)) continue;
        const y=sampleSoilHeight(x,z), h=3.4+row*.22+outUnit(i,row,1277)*3.9;
        const w=1.55+outUnit(i,row,1279)*1.13;
        const col=shadeCol([.11,.146,.113],.77+.39*outUnit(i,row,1281));
        cutFullMb.addCylinder(x,y+(h*.4-.38)/2,z,.078,.154,h*.4+.38,'y',3,[.075,.068,.062],{noCaps:true,heat:-19});
        recordGroundedTree(x,z,y,y-.38);
        ringSectors[Math.floor(a*12/Math.PI)]++;
        for(let tier=0;tier<2;tier++) {
          const color=shadeCol(col,.8+tier*.2);
          const rim=k=>{
            const phase=a*13+k*Math.PI*.4+tier;
            const rr=w*(1-tier*.32)*(.85+.25*outUnit(i,k%5,1283));
            return [x+rr*Math.cos(phase),y+h*(.12+.29*tier+.1*outUnit(i,k%5,1289)),z+rr*Math.sin(phase)];
          };
          const tip=[x+.25*Math.cos(a*17),y+h*(.78+.22*tier),z+.25*Math.sin(a*17)];
          for(let k=0;k<5;k++) cutFullMb.addTri(rim(k+1),rim(k),tip,color,.02,-19);
        }
      }
    }
  };

  // Plant the two small verge shrubs behind the eastern footway and rail.
  for (const [x,z] of [[50.3,30.6],[52.2,30.25]]) {
    shrubsBySector[0].push({x,z,h:.87,seed:outHash(x*10,7,411)});
  }
  const sectorRecords = [];
  for (let s = 0; s < sectorDefs.length; s++) {
    const def = sectorDefs[s];
    const vboStartVert = Math.floor(cutFullMb.data.length / 11);
    const plinthStartVert = Math.floor(cutPlinthMb.data.length / 11);

    if (s===0) {
      emitSoil();
      emitSkyline();
      emitDistricts();
      emitHorizonForest();
      // Two staggered stands and the distant gable share the forest cut span.
      const grove = [
        [-15.8,9],[-18.2,7.4],[-18.95,10.2],[-16.5,12],[-15.8,14.6],[-18,15.7],
        [-20.8,14.2],[-23.4,15.8],[-26.2,14.8],[-29.5,15.6],[-33.2,15.2],[-22.0,11.2],[-25.4,9.6],
        [-16,5],[-17,3],[-18,5],[-19,2],[-21,1],[-23,0],[-25,-2],
        [-15,-5],[-17,-7],[-19,-9],[-21,-11],[-23,-13],
        [-16,-10],[-18,-12],[-20,-14],[-14,-13]
      ];
      grove.forEach(([x,z],i) => {
        if (nearDiagNwRoad(x,z,4.85) || obstructsCourt(x,z)) return;
        const y = z >= -0.30 ? 0.008 : sampleSoilHeight(x,z);
        const h = 3.55 + 1.65*outUnit(i,3,821), r = 1.08 + .46*outUnit(i,5,823);
        const needles = shadeCol([.106,.126,.099], .92 + .16*outUnit(i,9,827));
        const tier = (u,v,top,base,col) => cutFullMb.addCylinder(x,y+h*(u+v)/2,z,
          top,base,h*(v-u),'y',5,col,{heat:-19,noCaps:true});
        // Solid 360-degree 5-sided bark trunk rooted -0.32 m deep into ground (`floatingTreesCount === 0`!)
        const gBot = y - 0.32, gTop = y + h * 0.50;
        cutFullMb.addCylinder(x, (gBot + gTop) * 0.5, z, 0.065, 0.130, gTop - gBot, 'y', 5, [.076,.066,.054], { heat: -19, noCaps: true });
        recordGroundedTree(x,z,y,gBot);
        tier(.29,.82,.21*r,r,shadeCol(needles,.88));
        tier(.54,1,.045,.79*r,needles);
      });
      // Keep the low pine screen behind NE-1..2 strictly below the third storey on the flat northern plane so NE-1..2 roofs open cleanly onto the Right Distant City!
      for (let row=0; row<2; row++) {
        for (let i=0; i<8; i++) {
          const x=24.8+2.65*i+.65*outUnit(i,row,852);
          const z=(x<35.7 ? -8.25 : -10.15)-row*2.45-.75*outUnit(i,row,853);
          standTree(x,z,2.15+0.75*outUnit(i,row,856),1.18+.32*outUnit(i,row,859),i+row*11);
        }
      }
      standTree(34.04,-2.62,2.08,.84,201);
      standTree(35.46,-2.88,2.38,.88,202);
      for (let i=0;i<5;i++) standTree(-1.43,-2.05-i*1.67,2.1+.58*outUnit(i,2,867),.88,220+i);
      for (const [x,z] of [[-26.8,-14.4],[-27.1,-21.6],[-32,-13.9],[-34.5,-13.7],[-36.6,-17],[-36.2,-20],[-32,-24.8],[-24,-22]]) {
        if (!obstructsCourt(x,z)) standTree(x,z,4.1+outUnit(x,z,871),1.62,-x);
      }
      // Two 360-degree 5-story `1-464` panel houses set back across the NW diagonal street (`0` smooth grey boxes!)
      emitOutskirtsCourt1464(-23.5, -17.5, 8.2, 3.8, 880);
      emitOutskirtsCourt1464(-33.0, -19.5, 3.9, 8.6, 881);
    }
    const tufts=tuftsBySector[s].filter(t=>roadClearance(t.x,t.z)>.4);
    const shrubs=shrubsBySector[s].filter(t=>roadClearance(t.x,t.z)>t.h);
    for (const t of tufts) emitGrassTuft(t);
    for (const sh of shrubs) {
      const start=cutFullMb.data.length;
      emitUnderbrushShrub(sh);
      if (roadClearance(sh.x,sh.z)<.86*sh.h) bushesOnSidewalksCount++;
      for(let k=start;k<cutFullMb.data.length;k+=11) {
        if(roadClearance(cutFullMb.data[k],cutFullMb.data[k+2])<0) {
          bushesOnAsphaltCount++;
          break;
        }
      }
    }
    const trees = treesBySector[s].filter(tr => !obstructsCourt(tr.x,tr.z) && !nearDiagNwRoad(tr.x,tr.z,4.5));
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
        tuftCount:tufts.length, shrubCount:shrubs.length
      });
    }
  }

  // Parked wrecks inside the eastern parking pocket, ahead of the drive aisle.
  // ZERO extra southern background boxes (`south_park`), lateral lawn boxes (`west_avenue`/`east_avenue`), or floating verge trees!
  const courtStart = cutFullMb.vertexCount;
  for (const [x, yaw] of [[46.74, 1.47], [52.62, -1.63]]) {
    emitBurntSovietWreck3D(cutFullMb, x, .132, 3.73, yaw, 'parked_wreck', 1.22, 4541 + Math.floor(x));
  }
  sectorRecords.push({
    name: 'east_court', cx: 50.6, cz: 4.5, w: 12, d: 8, h: 2.5,
    vboStartVert: courtStart, vboVertCount: cutFullMb.vertexCount - courtStart,
    plinthStartVert: cutPlinthMb.vertexCount, plinthVertCount: 0, maxCutY: 0,
    treeCount: 0, tuftCount: 0, shrubCount: 0,
    totalOutskirtsTreesCount, floatingTreesCount, cityBlocks: courts.length,
    roadAudit:{treesOnOutskirtsRoadsCount,minTreeClearance,bushesOnAsphaltCount,bushesOnSidewalksCount,ringSectors}
  });
  return sectorRecords;
}

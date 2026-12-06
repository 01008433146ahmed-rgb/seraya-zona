// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 3: High-Detail Articulated 3D Armor,
// Artillery & Mobile Logistics Meshes (Tank, BTR-82, MLRS, Ural Truck,
// Anti-Drone AA Buggy, Ballistic TEL).
// Every model features articulated turret/barrel joints, 4-sector Battleships
// removable armor nodes, realistic FLIR thermal heat maps & faction IFF trim.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.13, 0.14, 0.16];
const GUN_STEEL = [0.21, 0.23, 0.25];
const RUBBER = [0.09, 0.095, 0.105];
const GLASS = [0.12, 0.22, 0.30];

// Subtle soft dark ground AO contact patch strictly underneath hull/tracks (ZERO square plinth!)
function addGroundShadowAo(mb, rx, rz) {
  const aoCol = [0.045, 0.046, 0.042];
  const segs = 8;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    mb.pushVertex(0, 0.008, 0, 0, 1, 0, aoCol, 0.02, 0.05);
    mb.pushVertex(Math.cos(a1) * rx, 0.008, Math.sin(a1) * rz, 0, 1, 0, aoCol, 0.02, 0.05);
    mb.pushVertex(Math.cos(a0) * rx, 0.008, Math.sin(a0) * rz, 0, 1, 0, aoCol, 0.02, 0.05);
  }
}

// ── 1. Main Battle Tank (ОБТ Т-72Б3 / Т-90М: тёмная антрацитовая броня,
//       терракотово-оливковые клинья ДЗ «Реликт», длинная 125-мм пушка 2А46М) ──

function buildTankRig(pal) {
  const hull = new MeshBuilder3D();
  const mudRim = [0.18, 0.15, 0.11];
  // Signature dark anthracite armor + contrasting terracotta-olive Relikt ERA wedges for instant top-down readability!
  const tankSteel = [
    pal.hull[0] * 0.56 + 0.02,
    pal.hull[1] * 0.56 + 0.025,
    pal.hull[2] * 0.62 + 0.03
  ];
  const tankSteelLight = [
    tankSteel[0] + 0.055,
    tankSteel[1] + 0.058,
    tankSteel[2] + 0.062
  ];
  const eraTerracotta = [0.36, 0.26, 0.17];
  addGroundShadowAo(hull, 0.82, 0.58);
  // Wide, low-slung armored track runs + 6 large rubber-rimmed road wheels + idler + drive sprocket + sagging upper track
  for (const side of [-1, 1]) {
    const z = side * 0.47;
    // Lower track belt + muddy track shoes
    hull.addBox(0, 0.035, z, 1.54, 0.042, 0.22, [0.11, 0.10, 0.09], { spec: 0.14, heat: 0.40 });
    // Upper sagging track run + slanted front/rear track slopes
    hull.addBox(0, 0.235, z, 1.56, 0.036, 0.22, [0.12, 0.11, 0.10], { spec: 0.18, heat: 0.42 });
    hull.addBox( 0.77, 0.14, z, 0.18, 0.036, 0.22, [0.11, 0.10, 0.09], { rotZ: -0.78 });
    hull.addBox(-0.77, 0.14, z, 0.18, 0.036, 0.22, [0.11, 0.10, 0.09], { rotZ:  0.78 });
    // Low flat track fenders + front rubber mudflaps
    hull.addBox(0.02, 0.275, z, 1.66, 0.032, 0.26, tankSteel, { spec: 0.28, heat: 0.18 });
    hull.addBox(0.87, 0.21, z, 0.06, 0.14, 0.24, RUBBER, { rotZ: -0.28, spec: 0.14 });
    // 6 muddy road wheels (iconic T-72/T-90 6-wheel spacing)
    for (let i = 0; i < 6; i++) {
      const wx = -0.60 + i * 0.24;
      hull.addWheel(wx, 0.115, z, 0.108, 0.20, mudRim, { segs: 12, heat: 0.46 });
    }
    // Raised front idler & rear toothed drive sprocket
    hull.addWheel( 0.78, 0.185, z, 0.088, 0.19, DARK_METAL, { segs: 12, heat: 0.52 });
    hull.addWheel(-0.78, 0.185, z, 0.094, 0.19, DARK_METAL, { segs: 12, heat: 0.64 });
  }

  // Predator-low, wide, elongated anthracite MBT hull (+X = front glacis, -X = rear engine deck)
  hull.addBeveledBox(-0.02, 0.23, 0, 1.58, 0.19, 0.84, tankSteel, 0.024, {
    topCol: tankSteelLight,
    spec: 0.36,
    heat: 0.32
  });
  // Sharp low-angle sloped upper & lower glacis beak (+X)
  hull.addBox(0.80, 0.21, 0, 0.36, 0.12, 0.80, tankSteelLight, { rotZ: -0.52, spec: 0.38, heat: 0.24 });
  hull.addBox(0.84, 0.10, 0, 0.24, 0.09, 0.78, shadeCol(tankSteel, 0.76), { rotZ: 0.46, spec: 0.26, heat: 0.22 });
  // Tow hooks + recessed driver periscope + smoked armored blackout headlights (zero bright white boxes!)
  hull.addBox(0.58, 0.34, 0, 0.13, 0.045, 0.18, DARK_METAL, { spec: 0.34, heat: 0.28 });
  hull.addBox(0.88, 0.26,  0.37, 0.05, 0.045, 0.055, [0.28, 0.31, 0.27], { spec: 0.32, heat: 0.42 });
  hull.addBox(0.88, 0.26, -0.37, 0.05, 0.045, 0.055, [0.28, 0.31, 0.27], { spec: 0.32, heat: 0.42 });

  // Hot rear engine deck radiator louvres & side exhaust port (-X, blazing white in FLIR!)
  hull.addBox(-0.54, 0.335, 0, 0.48, 0.032, 0.64, DARK_METAL, { spec: 0.46, heat: 0.96 });
  hull.addRivetLine(-0.74, 0.355, -0.26, -0.34, 0.355, -0.26, 5, GUN_STEEL, 0.010);
  hull.addRivetLine(-0.74, 0.355,  0.26, -0.34, 0.355,  0.26, 5, GUN_STEEL, 0.010);
  hull.addBox(-0.52, 0.25, -0.50, 0.28, 0.07, 0.07, DARK_METAL, { spec: 0.48, heat: 0.98 });

  // Sector 0 (Front VLD Relikt/Kontakt-5 Terracotta-Olive ERA Wedges — blow off on frontal hit!)
  const eraFront = new MeshBuilder3D();
  eraFront.addEraGrid(0.76, 0.28, 0, 2, 5, 0.13, 0.052, 0.135, 0.020, eraTerracotta, { rotZ: -0.52, heat: 0.22 });
  eraFront.addBox(0.92, 0.19,  0.47, 0.12, 0.065, 0.24, eraTerracotta, { rotZ: -0.24 });
  eraFront.addBox(0.92, 0.19, -0.47, 0.12, 0.065, 0.24, eraTerracotta, { rotZ: -0.24 });

  // Sector 1 (Heavy Side Rubber-Fabric Skirts + Relikt Terracotta-Olive Side ERA + Rear Engine Slat Cages!)
  const skirts = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    const sz = side * 0.60;
    skirts.addBox(0.02, 0.19, sz, 1.56, 0.15, 0.034, RUBBER, { spec: 0.16, heat: 0.20 });
    // Angled side Relikt ERA blocks covering forward 2/3 of flank
    skirts.addEraGrid(0.24, 0.21, side * 0.625, 5, 1, 0.18, 0.115, 0.042, 0.022, eraTerracotta, { heat: 0.18 });
    // Rear engine slat-armor bars protecting exhaust/engine flank
    for (let s = 0; s < 3; s++) {
      skirts.addBox(-0.56, 0.15 + s * 0.048, side * 0.63, 0.44, 0.014, 0.018, GUN_STEEL, { spec: 0.45 });
    }
    // Subtle weathered tactical IFF stripe
    skirts.addBox(-0.46, 0.21, side * 0.622, 0.20, 0.055, 0.016, pal.iff, { spec: 0.22, heat: 0.25 });
  }

  // Sector 3 (Twin External Rear Fuel Drums + Unditching Log + Rear Slat Cage)
  const rearDrums = new MeshBuilder3D();
  rearDrums.addCylinder(-0.88, 0.28, -0.24, 0.080, 0.080, 0.30, 'z', 8, eraTerracotta, { heat: 0.45 });
  rearDrums.addCylinder(-0.88, 0.28,  0.24, 0.080, 0.080, 0.30, 'z', 8, eraTerracotta, { heat: 0.45 });
  rearDrums.addCylinder(-0.86, 0.16, 0, 0.042, 0.042, 0.78, 'z', 6, [0.30, 0.22, 0.14], { heat: 0.12 });

  // Articulated Low Flat Predatory Anthracite Wedge Turret (T-90M / T-72B3 silhouette!)
  const turret = new MeshBuilder3D();
  turret.addBox(0.02, 0.105, 0, 0.84, 0.19, 0.76, tankSteel, {
    taperTopX: 0.72,
    taperTopZ: 0.72,
    topCol: tankSteelLight,
    spec: 0.40,
    heat: 0.36
  });
  // Angled turret cheek armor wedges integrated into base turret
  turret.addBox(0.32, 0.10,  0.22, 0.30, 0.16, 0.26, tankSteel, { rotY:  0.46, taperTopZ: 0.72, spec: 0.40 });
  turret.addBox(0.32, 0.10, -0.22, 0.30, 0.16, 0.26, tankSteel, { rotY: -0.46, taperTopZ: 0.72, spec: 0.40 });
  // Rear turret bustle ammo stowage box
  turret.addBeveledBox(-0.48, 0.11, 0, 0.24, 0.145, 0.54, shadeCol(tankSteel, 0.88), 0.02, { spec: 0.34, heat: 0.28 });
  // Low commander cupola + 12.7mm Kord heavy MG + matte olive-armored Sosna-U thermal gunner housing
  turret.addCylinder(-0.08, 0.225, -0.18, 0.115, 0.125, 0.065, 'y', 8, DARK_METAL, { spec: 0.32, heat: 0.38 });
  turret.addBox(-0.08, 0.28, -0.18, 0.05, 0.055, 0.05, GUN_STEEL, { spec: 0.28 });
  turret.addCylinder(0.08, 0.31, -0.18, 0.012, 0.014, 0.38, 'x', 6, DARK_METAL, { heat: 0.55 });
  turret.addBox(0.22, 0.225, 0.17, 0.12, 0.072, 0.11, shadeCol(tankSteel, 0.82), { spec: 0.24, heat: 0.44 });
  // Twin banks of 81mm Tucha smoke grenade launchers
  for (const side of [-1, 1]) {
    turret.addCylinder(0.28, 0.12, side * 0.40, 0.019, 0.019, 0.14, 'x', 5, GUN_STEEL, { rotZ: 0.48, rotY: side * 0.34 });
    turret.addCylinder(0.21, 0.12, side * 0.42, 0.019, 0.019, 0.14, 'x', 5, GUN_STEEL, { rotZ: 0.48, rotY: side * 0.34 });
    turret.addBox(-0.30, 0.12, side * 0.38, 0.16, 0.042, 0.016, shadeCol(pal.iff, 0.78), { spec: 0.16, heat: 0.22 });
  }
  // Elastic whip radio antenna mounted as articulated child node on turret (sways on stop & turret slew!)
  const whipAntenna = new MeshBuilder3D();
  whipAntenna.addCylinder(0, 0.34, 0, 0.0055, 0.009, 0.68, 'y', 5, [0.46, 0.48, 0.50], { spec: 0.44 });
  whipAntenna.addBox(0, 0.02, 0, 0.032, 0.04, 0.032, DARK_METAL, { spec: 0.38 });

  // Sector 2 (Contrasting Terracotta-Olive Arrowhead Relikt ERA Cheeks + Lightweight Slatted Cope Cage!)
  const turretEra = new MeshBuilder3D();
  turretEra.addBeveledBox(0.43, 0.105,  0.24, 0.25, 0.14, 0.16, eraTerracotta, 0.016, { rotY:  0.48, heat: 0.22 });
  turretEra.addBeveledBox(0.43, 0.105, -0.24, 0.25, 0.14, 0.16, eraTerracotta, 0.016, { rotY: -0.48, heat: 0.22 });
  // Slender open steel slat canopy ("мангал") — thin corner posts + cross slats, NOT a chunky solid roof!
  for (const [cx, cz] of [[-0.30, -0.28], [0.24, -0.28], [-0.30, 0.28], [0.24, 0.28]]) {
    turretEra.addCylinder(cx, 0.30, cz, 0.009, 0.009, 0.26, 'y', 4, DARK_METAL);
  }
  // Outer steel frame + 4 slender slat ribs
  turretEra.addBox(-0.03, 0.43, -0.28, 0.58, 0.014, 0.014, DARK_METAL);
  turretEra.addBox(-0.03, 0.43,  0.28, 0.58, 0.014, 0.014, DARK_METAL);
  for (const sx of [-0.30, -0.12, 0.06, 0.24]) {
    turretEra.addBox(sx, 0.43, 0, 0.014, 0.014, 0.58, DARK_METAL);
  }

  // Articulated Extra-Long Slim 125mm 2A46M Smoothbore Cannon (unmistakable forward gun silhouette!)
  const barrel = new MeshBuilder3D();
  barrel.addBox(0.06, 0, 0, 0.16, 0.10, 0.18, tankSteel, { spec: 0.42, heat: 0.45 });
  barrel.addCylinder(0.80, 0, 0, 0.025, 0.034, 1.54, 'x', 10, [0.30, 0.32, 0.35], { spec: 0.62, heat: 0.84 });
  // Thermal shroud sleeve collar + bore evacuator + crisp muzzle tip
  barrel.addCylinder(0.32, 0, 0, 0.040, 0.044, 0.38, 'x', 10, eraTerracotta, { spec: 0.42, heat: 0.76 });
  barrel.addCylinder(0.76, 0, 0, 0.046, 0.046, 0.26, 'x', 10, DARK_METAL, { spec: 0.54, heat: 0.88 });
  barrel.addBox(1.56, 0.036, 0, 0.040, 0.026, 0.018, DARK_METAL);

  return new UnitRig3D(
    'tnk',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('era_front', eraFront, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
      new RigNode3D('skirts_flank', skirts, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
      new RigNode3D('rear_drums', rearDrums, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true }),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [0.04, 0.33, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('turret_era', turretEra, { parent: 'turret', sectorIdx: 2, hideWhenDestroyed: true }),
      new RigNode3D('whip_antenna', whipAntenna, { parent: 'turret', pivot: [-0.38, 0.14, 0.22], animRole: 'whip_antenna' }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.38, 0.105, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.78, 0.26, 0],
        [0.0, 0.20, 0.58],
        [0.04, 0.54, 0],
        [-0.72, 0.30, 0]
      ],
      boundsRadius: 1.32,
      camDist: 3.9,
      camHeight: 1.40
    }
  );
}

// ── 2. BTR-82A 8x8 Armored Personnel Carrier (длинный низкий гранёный корпус,
//       8 крупных внедорожных колёс, узкий модуль БППУ с длинной 30-мм 2А72) ──

function buildApcRig(pal) {
  const hull = new MeshBuilder3D();
  const mudHub = [0.20, 0.17, 0.13];
  // Distinct narrow grey-green amphibious scout/BTR hull paint contrasting with anthracite tank!
  const apcHull = [0.23, 0.31, 0.27];
  const apcTop = [0.30, 0.39, 0.34];
  addGroundShadowAo(hull, 0.84, 0.44);
  // 8 large deep-tread off-road armored wheels (4 widely spaced axles x 2 sides)
  for (const wx of [-0.62, -0.21, 0.21, 0.62]) {
    hull.addCylinder(wx, 0.14, 0, 0.032, 0.032, 0.78, 'z', 8, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.16, side * 0.40, 0.158, 0.135, mudHub, { segs: 16, heat: 0.44 });
    }
  }
  // Long, slim, narrow faceted boat-shaped amphibious BTR-82A hull!
  hull.addBox(-0.02, 0.28, 0, 1.66, 0.14, 0.72, shadeCol(apcHull, 0.88), {
    taperBotZ: 0.80,
    spec: 0.30,
    heat: 0.34
  });
  hull.addBox(-0.02, 0.41, 0, 1.62, 0.14, 0.72, apcHull, {
    taperTopX: 0.84,
    taperTopZ: 0.70,
    topCol: apcTop,
    spec: 0.34,
    heat: 0.36
  });
  // Pointed sharp nose glacis + wave-deflector trim vane (+X)
  hull.addBox(0.84, 0.31, 0, 0.28, 0.16, 0.66, apcTop, { rotZ: -0.52, spec: 0.32 });
  hull.addBox(0.93, 0.35, 0, 0.035, 0.13, 0.58, DARK_METAL, { rotZ: 0.30 });
  // Armored driver/commander vision shutters + firing ports along troop hull
  hull.addBox(0.68, 0.44,  0.16, 0.09, 0.055, 0.16, GLASS, { spec: 0.72 });
  hull.addBox(0.68, 0.44, -0.16, 0.09, 0.055, 0.16, GLASS, { spec: 0.72 });
  // Rear engine compartment deck, waterjet shroud & twin side exhaust pipes (hot in FLIR!)
  hull.addBox(-0.56, 0.485, 0, 0.48, 0.03, 0.56, DARK_METAL, { heat: 0.94 });
  hull.addCylinder(-0.84, 0.25, 0, 0.065, 0.075, 0.14, 'x', 8, DARK_METAL, { heat: 0.60 });
  for (const side of [-1, 1]) {
    hull.addCylinder(-0.48, 0.40, side * 0.41, 0.022, 0.022, 0.48, 'x', 6, DARK_METAL, { heat: 0.95 });
    hull.addBox(0.0, 0.35, side * 0.40, 0.24, 0.15, 0.025, shadeCol(pal.hull, 0.82));
    hull.addBox(-0.36, 0.40, side * 0.40, 0.20, 0.055, 0.02, pal.iff);
  }

  // Sector 1 removable flank slat/applique panels
  const flank = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    flank.addBox(0.02, 0.36, side * 0.44, 1.04, 0.10, 0.022, pal.era, { heat: 0.16 });
  }

  // Compact low-profile unmanned BPPU 30mm turret module
  const turret = new MeshBuilder3D();
  turret.addBox(0, 0.09, 0, 0.40, 0.17, 0.36, pal.turret, {
    taperTopX: 0.68,
    taperTopZ: 0.68,
    topCol: pal.hullLight,
    spec: 0.38,
    heat: 0.40
  });
  turret.addBox(0.09, 0.185, 0.10, 0.095, 0.065, 0.085, DARK_METAL, { spec: 0.65, heat: 0.50 });
  const apcWhipAntenna = new MeshBuilder3D();
  apcWhipAntenna.addCylinder(0, 0.29, 0, 0.0055, 0.008, 0.58, 'y', 5, [0.48, 0.50, 0.52], { spec: 0.44 });
  apcWhipAntenna.addBox(0, 0.018, 0, 0.028, 0.035, 0.028, DARK_METAL, { spec: 0.38 });

  // Long slim 30mm 2A72 Autocannon + muzzle brake + coaxial PKTM barrel
  const barrel = new MeshBuilder3D();
  barrel.addCylinder(0.46, 0.02, 0, 0.015, 0.020, 0.90, 'x', 8, GUN_STEEL, { spec: 0.62, heat: 0.85 });
  barrel.addCylinder(0.91, 0.02, 0, 0.023, 0.023, 0.065, 'x', 6, DARK_METAL, { heat: 0.90 });
  barrel.addCylinder(0.26, -0.015, 0.048, 0.009, 0.009, 0.36, 'x', 6, DARK_METAL, { heat: 0.70 });

  return new UnitRig3D(
    'apc',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('flank_armor', flank, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [0.20, 0.48, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('whip_antenna', apcWhipAntenna, { parent: 'turret', pivot: [-0.14, 0.11, -0.10], animRole: 'whip_antenna' }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.18, 0.09, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.80, 0.31, 0],
        [0.0, 0.26, 0.46],
        [0.20, 0.62, 0],
        [-0.62, 0.40, 0]
      ],
      boundsRadius: 1.28,
      camDist: 3.9,
      camHeight: 1.38
    }
  );
}

// ── 3. MLRS Rocket Artillery (РСЗО БМ-21: 6x6 шасси, кабина, поворотный пакет 12 труб) ──

function buildMlrsRig(pal) {
  const hull = new MeshBuilder3D();
  for (const wx of [-0.56, -0.20, 0.50]) {
    hull.addCylinder(wx, 0.17, 0, 0.036, 0.036, 0.82, 'z', 8, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.18, side * 0.40, 0.175, 0.14, pal.hull, { segs: 14, heat: 0.42 });
    }
  }
  // Heavy chassis rails & articulated rear hydraulic stabilizer jacks (`animRole: 'stabilizer_jacks'`)
  hull.addBox(0, 0.28, 0, 1.56, 0.11, 0.62, DARK_METAL, { spec: 0.35 });
  const jacks = new MeshBuilder3D();
  jacks.addBox(0, 0.0,  0.34, 0.08, 0.24, 0.08, GUN_STEEL);
  jacks.addBox(0, -0.11,  0.34, 0.14, 0.03, 0.14, DARK_METAL);
  jacks.addBox(0, 0.0, -0.34, 0.08, 0.24, 0.08, GUN_STEEL);
  jacks.addBox(0, -0.11, -0.34, 0.14, 0.03, 0.14, DARK_METAL);

  // Iconic long Ural engine hood + armored cab (+X)
  hull.addBeveledBox(0.60, 0.46, 0, 0.42, 0.28, 0.58, pal.hull, 0.025, { spec: 0.28, heat: 0.90 });
  hull.addBox(0.81, 0.45, 0, 0.03, 0.20, 0.46, DARK_METAL, { heat: 0.95 }); // Hot radiator grille
  hull.addBeveledBox(0.24, 0.56, 0, 0.36, 0.42, 0.68, pal.hull, 0.025, { topCol: pal.hullLight, heat: 0.44 });
  hull.addBox(0.42, 0.62, 0, 0.03, 0.18, 0.56, GLASS, { spec: 0.8 });
  hull.addBox(0.24, 0.54,  0.35, 0.20, 0.08, 0.02, pal.iff);
  hull.addBox(0.24, 0.54, -0.35, 0.20, 0.08, 0.02, pal.iff);

  // Rotating MLRS launcher pedestal & elevated 4x3 rocket tube pod!
  const pod = new MeshBuilder3D();
  pod.addCylinder(0, 0.08, 0, 0.20, 0.24, 0.16, 'y', 8, DARK_METAL);
  // Steel cradle frame angled up at 26°
  pod.addBox(-0.04, 0.34, 0, 0.88, 0.30, 0.58, pal.turret, { rotZ: 0.40, spec: 0.32, heat: 0.52 });
  // 12 Individual 122mm tubular launch barrels (4 cols x 3 rows)
  for (let r = -1; r <= 1; r++) {
    for (let c = -1.5; c <= 1.5; c += 1.0) {
      const ly = 0.34 + r * 0.085;
      const lz = c * 0.125;
      pod.addCylinder(-0.04, ly, lz, 0.038, 0.038, 0.96, 'x', 6, GUN_STEEL, { rotZ: 0.40, spec: 0.55, heat: 0.78 });
    }
  }

  return new UnitRig3D(
    'mrl',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('stabilizer_jacks', jacks, { parent: 'hull', pivot: [-0.74, 0.16, 0], animRole: 'stabilizer_jacks' }),
      new RigNode3D('launcher_pod', pod, { parent: 'hull', pivot: [-0.36, 0.34, 0], animRole: 'turret', sectorIdx: 2 })
    ],
    {
      sectorCenters: [
        [0.62, 0.46, 0],
        [0.0, 0.24, 0.42],
        [-0.36, 0.72, 0],
        [-0.64, 0.34, 0]
      ],
      boundsRadius: 1.25,
      camDist: 4.1,
      camHeight: 1.55
    }
  );
}

// ── 4. Ural Supply & Medevac Truck (Грузовик снабжения: кабина, тент, ящики БК) ──

function buildSupplyTruckRig(pal) {
  const hull = new MeshBuilder3D();
  addGroundShadowAo(hull, 0.80, 0.44);
  for (const wx of [-0.54, -0.18, 0.52]) {
    hull.addCylinder(wx, 0.17, 0, 0.035, 0.035, 0.82, 'z', 8, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.18, side * 0.40, 0.17, 0.14, pal.hull, { segs: 16, heat: 0.40 });
    }
  }
  hull.addBox(0, 0.28, 0, 1.54, 0.11, 0.64, DARK_METAL);
  // Fuel tanks under frame + spare tire behind cab
  hull.addBox(0.14, 0.22,  0.34, 0.26, 0.12, 0.14, shadeCol(pal.hull, 0.72));
  hull.addBox(0.14, 0.22, -0.34, 0.26, 0.12, 0.14, shadeCol(pal.hull, 0.72));
  hull.addWheel(0.02, 0.44, -0.30, 0.13, 0.09, pal.hull, { segs: 14, heat: 0.14 });

  // Streamlined Ural/KamAZ sloped engine hood + rounded cab + windshield + headlights
  hull.addBeveledBox(0.60, 0.44, 0, 0.42, 0.25, 0.54, pal.hull, 0.032, { taperTopX: 0.84, heat: 0.88 });
  hull.addBox(0.81, 0.43, 0, 0.03, 0.18, 0.42, DARK_METAL, { heat: 0.92 });
  hull.addBeveledBox(0.24, 0.55, 0, 0.36, 0.40, 0.66, pal.hull, 0.035, { taperTopX: 0.88, topCol: pal.hullLight, heat: 0.46 });
  hull.addBox(0.42, 0.61, 0, 0.03, 0.17, 0.54, GLASS, { rotZ: 0.16, spec: 0.8 });
  hull.addBox(0.80, 0.34,  0.24, 0.05, 0.05, 0.06, [0.95, 0.92, 0.72], { heat: 0.6 });
  hull.addBox(0.80, 0.34, -0.24, 0.05, 0.05, 0.06, [0.95, 0.92, 0.72], { heat: 0.6 });

  // Open rear flatbed with muted olive-sand stacked ammo crates + articulated drop-down tailgate (`supply_tailgate`)
  hull.addBox(-0.36, 0.38, 0, 0.98, 0.15, 0.74, shadeCol(pal.hull, 0.86));
  hull.addBox(-0.74, 0.53, -0.16, 0.24, 0.16, 0.22, [0.46, 0.42, 0.28], { spec: 0.14, heat: 0.22 });
  hull.addBox(-0.74, 0.53,  0.16, 0.24, 0.16, 0.22, [0.50, 0.45, 0.30], { spec: 0.14, heat: 0.22 });
  hull.addBox(-0.72, 0.67,  0.00, 0.22, 0.13, 0.26, [0.52, 0.47, 0.32], { spec: 0.14, heat: 0.22 });
  const tailgate = new MeshBuilder3D();
  tailgate.addBox(-0.02, 0.08, 0, 0.04, 0.18, 0.70, shadeCol(pal.hull, 0.76), { spec: 0.24 });
  tailgate.addBox(-0.14, 0.02, 0.0, 0.18, 0.12, 0.26, [0.48, 0.43, 0.29], { spec: 0.16 });

  // Subdued olive-khaki canvas canopy with muted tactical logistics stencil (ZERO unpainted white blocks!)
  const canopy = new MeshBuilder3D();
  const canvasCol = [0.36, 0.38, 0.29];
  const canvasTop = [0.41, 0.43, 0.33];
  const stencilCol = [0.54, 0.53, 0.44];
  canopy.addBox(-0.24, 0.65, 0, 0.78, 0.42, 0.72, canvasCol, {
    taperTopZ: 0.78,
    topCol: canvasTop,
    spec: 0.08,
    heat: 0.22
  });
  canopy.addBox(-0.24, 0.868, 0, 0.30, 0.014, 0.30, stencilCol, { rotY: Math.PI * 0.25, spec: 0.12, heat: 0.24 });
  canopy.addBox(-0.24, 0.874, 0, 0.15, 0.014, 0.15, shadeCol(pal.iff, 0.82), { rotY: Math.PI * 0.25, spec: 0.16, heat: 0.24 });
  // Canvas support ribs + subdued faction side markings
  for (const rx of [-0.56, -0.34, -0.12, 0.08]) {
    canopy.addBox(rx, 0.66, 0, 0.028, 0.44, 0.74, shadeCol(canvasCol, 0.80), { taperTopZ: 0.78 });
  }
  for (const side of [-1, 1]) {
    canopy.addBox(-0.24, 0.62, side * 0.37, 0.20, 0.15, 0.016, stencilCol, { spec: 0.12 });
    canopy.addBox(-0.24, 0.62, side * 0.38, 0.13, 0.042, 0.016, shadeCol(pal.iff, 0.82));
    canopy.addBox(-0.24, 0.62, side * 0.38, 0.042, 0.13, 0.016, shadeCol(pal.iff, 0.82));
  }

  return new UnitRig3D(
    'supply_truck',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('supply_tailgate', tailgate, { parent: 'hull', pivot: [-0.85, 0.38, 0], animRole: 'supply_tailgate' }),
      new RigNode3D('cargo_canopy', canopy, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true })
    ],
    {
      sectorCenters: [
        [0.60, 0.45, 0],
        [0.0, 0.24, 0.42],
        [-0.30, 0.70, 0],
        [-0.72, 0.48, 0]
      ],
      boundsRadius: 1.2,
      camDist: 3.9,
      camHeight: 1.45
    }
  );
}

// ── 5. Anti-Drone AA Buggy (Багги с ЗПУ: трубчатый каркас, 4x4 колёса, спаренная ЗПУ) ──

function buildBuggyRig(pal) {
  const hull = new MeshBuilder3D();
  const buggyCol = [0.24, 0.32, 0.27];
  const buggyTop = [0.31, 0.40, 0.34];
  addGroundShadowAo(hull, 0.62, 0.38);
  for (const wx of [-0.42, 0.44]) {
    hull.addCylinder(wx, 0.16, 0, 0.028, 0.028, 0.74, 'z', 8, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.17, side * 0.36, 0.162, 0.135, buggyCol, { segs: 14, heat: 0.44 });
    }
  }
  // Narrow agile grey-green off-road tub + sloped nose hood + front bull-bar
  hull.addBeveledBox(0, 0.28, 0, 1.18, 0.18, 0.56, buggyCol, 0.02, { topCol: buggyTop, heat: 0.46 });
  hull.addBox(0.46, 0.38, 0, 0.34, 0.14, 0.50, buggyTop, { rotZ: -0.18, heat: 0.88 });
  hull.addBox(0.66, 0.30, 0, 0.06, 0.16, 0.58, DARK_METAL); // Bull-bar
  // Tubular steel roll-cage frame!
  for (const side of [-0.28, 0.28]) {
    hull.addCylinder(0.24, 0.50, side, 0.018, 0.018, 0.36, 'y', 5, DARK_METAL, { rotZ: 0.30 });
    hull.addCylinder(-0.18, 0.52, side, 0.018, 0.018, 0.38, 'y', 5, DARK_METAL);
    hull.addCylinder(0.02, 0.68, side, 0.018, 0.018, 0.44, 'x', 5, DARK_METAL);
    hull.addBox(0.06, 0.31, side * 1.16, 0.24, 0.07, 0.025, pal.iff);
  }
  hull.addCylinder(0.02, 0.68, 0, 0.018, 0.018, 0.58, 'z', 5, DARK_METAL);
  // Driver inside cockpit
  hull.addSoldier3D(0.08, 0.16, 0.12, 0, pal, { scale: 0.72, pose: 'kneel', weapon: 'none' });

  // Rotating rear twin-barrel ZPU anti-drone turret + gunner
  const turret = new MeshBuilder3D();
  turret.addCylinder(0, 0.12, 0, 0.06, 0.08, 0.24, 'y', 6, DARK_METAL);
  turret.addBox(0.06, 0.28, 0, 0.04, 0.22, 0.32, pal.turret, { rotZ: -0.2 }); // Gun shield
  turret.addBox(-0.02, 0.26,  0.14, 0.12, 0.10, 0.08, pal.era); // Ammo drum L
  turret.addBox(-0.02, 0.26, -0.14, 0.12, 0.10, 0.08, pal.era); // Ammo drum R

  const barrel = new MeshBuilder3D();
  barrel.addCylinder(0.32, 0.06,  0.05, 0.015, 0.020, 0.68, 'x', 6, GUN_STEEL, { rotZ: 0.24, spec: 0.65, heat: 0.86 });
  barrel.addCylinder(0.32, 0.06, -0.05, 0.015, 0.020, 0.68, 'x', 6, GUN_STEEL, { rotZ: 0.24, spec: 0.65, heat: 0.86 });

  return new UnitRig3D(
    'tec',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [-0.28, 0.34, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.06, 0.28, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.48, 0.36, 0],
        [0.0, 0.20, 0.38],
        [-0.28, 0.64, 0],
        [-0.50, 0.34, 0]
      ],
      boundsRadius: 1.05,
      camDist: 3.6,
      camHeight: 1.35
    }
  );
}

// ── 6. Ballistic Missile TEL Launcher (ОТРК / Искандер: 8x8 тягач + ракета) ──

function buildBallisticRig(pal) {
  const hull = new MeshBuilder3D();
  for (const wx of [-0.62, -0.22, 0.20, 0.62]) {
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.18, side * 0.44, 0.175, 0.15, pal.hull, { segs: 14, heat: 0.42 });
    }
  }
  hull.addBeveledBox(0, 0.38, 0, 1.66, 0.28, 0.82, pal.hull, 0.03, { topCol: pal.hullLight, heat: 0.56 });
  // Forward wide TEL cockpit
  hull.addBeveledBox(0.58, 0.54, 0, 0.46, 0.34, 0.80, pal.hull, 0.03, { heat: 0.44 });
  hull.addBox(0.81, 0.58, 0, 0.03, 0.16, 0.66, GLASS, { spec: 0.85 });
  // Open armored missile bay sidewalls
  for (const side of [-1, 1]) {
    hull.addBox(-0.22, 0.62, side * 0.38, 1.12, 0.26, 0.06, shadeCol(pal.hull, 0.88));
    hull.addBox(-0.22, 0.42, side * 0.43, 0.28, 0.08, 0.025, pal.iff);
  }
  // Elevated Ballistic Missile (white/olive body + red/amber warhead band + conical nose)
  const missile = new MeshBuilder3D();
  missile.addCylinder(0, 0.38, 0, 0.11, 0.13, 1.18, 'x', 10, [0.78, 0.80, 0.76], { rotZ: 0.52, spec: 0.45, heat: 0.72 });
  missile.addCylinder(0.54, 0.69, 0, 0.01, 0.11, 0.32, 'x', 10, [0.22, 0.24, 0.26], { rotZ: 0.52, spec: 0.55, heat: 0.85 });
  missile.addCylinder(0.32, 0.56, 0, 0.115, 0.115, 0.10, 'x', 10, pal.iff, { rotZ: 0.52 });

  return new UnitRig3D(
    'bal',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('missile_erector', missile, { parent: 'hull', pivot: [-0.26, 0.48, 0], animRole: 'turret', sectorIdx: 2 })
    ],
    {
      sectorCenters: [
        [0.62, 0.52, 0],
        [0.0, 0.24, 0.44],
        [-0.20, 0.78, 0],
        [-0.70, 0.42, 0]
      ],
      boundsRadius: 1.32,
      camDist: 4.3,
      camHeight: 1.65
    }
  );
}

export function registerArmorMeshes3D() {
  registerUnitRigBuilder('tnk', buildTankRig);
  registerUnitRigBuilder('apc', buildApcRig);
  registerUnitRigBuilder('mrl', buildMlrsRig);
  registerUnitRigBuilder('supply_truck', buildSupplyTruckRig);
  registerUnitRigBuilder('tec', buildBuggyRig);
  registerUnitRigBuilder('bal', buildBallisticRig);
}

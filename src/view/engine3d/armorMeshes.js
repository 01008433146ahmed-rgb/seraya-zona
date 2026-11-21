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

// ── 1. Main Battle Tank (ОБТ: 12 катков, ВЛД с ДЗ, клиновидная башня, 125мм, турель, бочки) ──

function buildTankRig(pal) {
  const hull = new MeshBuilder3D();
  // Armored track runs + 6 road wheels + front idler + rear drive sprocket per side
  for (const side of [-1, 1]) {
    const z = side * 0.44;
    hull.addBox(0, 0.14, z, 1.48, 0.22, 0.20, RUBBER, { spec: 0.16, heat: 0.42 });
    // Top track return lip + fenders
    hull.addBox(0, 0.28, z, 1.54, 0.05, 0.25, pal.hull, { spec: 0.25, heat: 0.18 });
    for (let i = 0; i < 6; i++) {
      const wx = -0.56 + i * 0.224;
      hull.addWheel(wx, 0.12, z, 0.105, 0.22, pal.hull, { segs: 10, heat: 0.46 });
    }
    // Front idler & rear sprocket
    hull.addWheel(0.71, 0.18, z, 0.085, 0.21, DARK_METAL, { segs: 8, heat: 0.52 });
    hull.addWheel(-0.71, 0.18, z, 0.092, 0.21, DARK_METAL, { segs: 8, heat: 0.62 });
  }

  // Main low-profile sloped MBT hull (+X = front, -X = rear engine)
  hull.addBeveledBox(0, 0.29, 0, 1.44, 0.22, 0.78, pal.hull, 0.03, {
    topCol: pal.hullLight,
    spec: 0.32,
    heat: 0.32
  });
  // Sloped upper & lower glacis nose (+X)
  hull.addBox(0.72, 0.26, 0, 0.30, 0.17, 0.74, pal.hullLight, { rotZ: -0.44, spec: 0.34, heat: 0.24 });
  hull.addBox(0.74, 0.13, 0, 0.22, 0.12, 0.72, shadeCol(pal.hull, 0.8), { rotZ: 0.42, spec: 0.28, heat: 0.22 });
  // Driver's armored periscope housing + twin headlights
  hull.addBox(0.54, 0.41, 0, 0.12, 0.06, 0.18, DARK_METAL, { spec: 0.6, heat: 0.28 });
  hull.addBox(0.78, 0.31,  0.34, 0.06, 0.05, 0.06, [0.90, 0.88, 0.65], { spec: 0.7, heat: 0.55 });
  hull.addBox(0.78, 0.31, -0.34, 0.06, 0.05, 0.06, [0.90, 0.88, 0.65], { spec: 0.7, heat: 0.55 });

  // Hot rear engine deck radiator louvres & exhaust manifold (-X, glowing white-hot in FLIR!)
  hull.addBox(-0.50, 0.41, 0, 0.42, 0.04, 0.58, DARK_METAL, { spec: 0.48, heat: 0.96 });
  hull.addRivetLine(-0.68, 0.435, -0.24, -0.32, 0.435, -0.24, 5, GUN_STEEL, 0.012);
  hull.addRivetLine(-0.68, 0.435,  0.24, -0.32, 0.435,  0.24, 5, GUN_STEEL, 0.012);
  hull.addBox(-0.48, 0.29, -0.46, 0.26, 0.08, 0.08, DARK_METAL, { spec: 0.5, heat: 0.98 });

  // Sector 0 (Front VLD ERA Bricks — physically vanish when front sector destroyed!)
  const eraFront = new MeshBuilder3D();
  eraFront.addEraGrid(0.70, 0.34, 0, 2, 4, 0.12, 0.055, 0.14, 0.025, pal.era, { rotZ: -0.44, heat: 0.22 });
  eraFront.addBox(0.84, 0.24,  0.44, 0.14, 0.08, 0.22, pal.era, { rotZ: -0.2 });
  eraFront.addBox(0.84, 0.24, -0.44, 0.14, 0.08, 0.22, pal.era, { rotZ: -0.2 });

  // Sector 1 (Side Armor Skirts + Side ERA Bricks — blow off on flank breach!)
  const skirts = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    skirts.addBox(0, 0.23, side * 0.56, 1.42, 0.15, 0.04, pal.hull, { spec: 0.28, heat: 0.20 });
    skirts.addEraGrid(0.18, 0.24, side * 0.585, 5, 1, 0.16, 0.11, 0.035, 0.025, pal.era, { heat: 0.18 });
    // Faction IFF stripe on flank skirt
    skirts.addBox(-0.42, 0.24, side * 0.59, 0.24, 0.07, 0.02, pal.iff, { spec: 0.25, heat: 0.25 });
  }

  // Sector 3 (Twin External Rear Fuel Drums + Unditching Log — blow off on engine hit!)
  const rearDrums = new MeshBuilder3D();
  rearDrums.addCylinder(-0.80, 0.34, -0.22, 0.085, 0.085, 0.28, 'z', 8, pal.era, { heat: 0.45 });
  rearDrums.addCylinder(-0.80, 0.34,  0.22, 0.085, 0.085, 0.28, 'z', 8, pal.era, { heat: 0.45 });
  rearDrums.addCylinder(-0.78, 0.21, 0, 0.045, 0.045, 0.72, 'z', 6, [0.36, 0.26, 0.17], { heat: 0.12 });

  // Articulated Wedge Turret (rotates toward target!)
  const turret = new MeshBuilder3D();
  turret.addBox(0, 0.14, 0, 0.78, 0.24, 0.68, pal.turret, {
    taperTopX: 0.74,
    taperTopZ: 0.76,
    topCol: pal.hullLight,
    spec: 0.36,
    heat: 0.36
  });
  // Rear turret bustle ammo stowage box
  turret.addBeveledBox(-0.46, 0.14, 0, 0.22, 0.17, 0.50, shadeCol(pal.turret, 0.9), 0.02, { spec: 0.3, heat: 0.28 });
  // Commander cupola + pintle 12.7mm heavy MG + gunner thermal optic pod
  turret.addCylinder(-0.08, 0.29, -0.16, 0.12, 0.13, 0.08, 'y', 8, DARK_METAL, { spec: 0.45, heat: 0.38 });
  turret.addBox(-0.08, 0.36, -0.16, 0.06, 0.07, 0.06, GUN_STEEL);
  turret.addCylinder(0.08, 0.39, -0.16, 0.014, 0.016, 0.36, 'x', 6, DARK_METAL, { heat: 0.55 });
  turret.addBox(0.20, 0.28, 0.15, 0.12, 0.08, 0.11, DARK_METAL, { spec: 0.65, heat: 0.44 });
  // Twin banks of 81mm smoke grenade launchers
  for (const side of [-1, 1]) {
    turret.addCylinder(0.24, 0.16, side * 0.36, 0.022, 0.022, 0.14, 'x', 5, GUN_STEEL, { rotZ: 0.45, rotY: side * 0.28 });
    turret.addCylinder(0.18, 0.16, side * 0.38, 0.022, 0.022, 0.14, 'x', 5, GUN_STEEL, { rotZ: 0.45, rotY: side * 0.28 });
    turret.addBox(-0.28, 0.16, side * 0.34, 0.20, 0.06, 0.025, pal.iff, { spec: 0.25, heat: 0.25 });
  }
  // Whip radio antenna
  turret.addCylinder(-0.34, 0.52, 0.20, 0.008, 0.012, 0.58, 'y', 5, [0.55, 0.58, 0.62]);

  // Sector 2 (Turret Cheek ERA Wedges + Anti-Drone Roof Cope Cage — vanish on top breach!)
  const turretEra = new MeshBuilder3D();
  turretEra.addBeveledBox(0.38, 0.13,  0.22, 0.18, 0.16, 0.16, pal.era, 0.02, { rotY: 0.38, heat: 0.22 });
  turretEra.addBeveledBox(0.38, 0.13, -0.22, 0.18, 0.16, 0.16, pal.era, 0.02, { rotY: -0.38, heat: 0.22 });
  // Lightweight anti-drone cage frame atop turret
  for (const [cx, cz] of [[-0.24, -0.24], [0.22, -0.24], [-0.24, 0.24], [0.22, 0.24]]) {
    turretEra.addCylinder(cx, 0.35, cz, 0.012, 0.012, 0.22, 'y', 4, DARK_METAL);
  }
  turretEra.addBox(-0.01, 0.46, 0, 0.52, 0.02, 0.52, [0.24, 0.27, 0.24], { spec: 0.3, heat: 0.16 });

  // Articulated 125mm Smoothbore Main Cannon (recoils on fire!)
  const barrel = new MeshBuilder3D();
  barrel.addBox(0.06, 0, 0, 0.16, 0.12, 0.18, pal.turret, { spec: 0.4, heat: 0.45 }); // Mantlet
  barrel.addCylinder(0.62, 0, 0, 0.036, 0.044, 1.18, 'x', 10, GUN_STEEL, { spec: 0.62, heat: 0.84 });
  barrel.addCylinder(0.56, 0, 0, 0.056, 0.056, 0.24, 'x', 10, DARK_METAL, { spec: 0.55, heat: 0.88 }); // Bore evacuator
  barrel.addBox(1.19, 0.045, 0, 0.04, 0.03, 0.02, DARK_METAL); // Muzzle reference sensor

  return new UnitRig3D(
    'tnk',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('era_front', eraFront, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
      new RigNode3D('skirts_flank', skirts, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
      new RigNode3D('rear_drums', rearDrums, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true }),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [0.04, 0.39, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('turret_era', turretEra, { parent: 'turret', sectorIdx: 2, hideWhenDestroyed: true }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.34, 0.14, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.72, 0.30, 0],
        [0.0, 0.22, 0.54],
        [0.04, 0.62, 0],
        [-0.66, 0.36, 0]
      ],
      boundsRadius: 1.25,
      camDist: 3.9,
      camHeight: 1.45
    }
  );
}

// ── 2. BTR-82A 8x8 Armored Personnel Carrier (8 колёс, волноотражатель, 30мм модуль) ──

function buildApcRig(pal) {
  const hull = new MeshBuilder3D();
  // 8 deep-profile off-road armored wheels (4 axles x 2 sides) + axle beams
  for (const wx of [-0.54, -0.18, 0.18, 0.54]) {
    hull.addCylinder(wx, 0.15, 0, 0.035, 0.035, 0.88, 'z', 6, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.16, side * 0.44, 0.155, 0.14, pal.hull, { segs: 10, heat: 0.44 });
    }
  }
  // Boat-shaped sloped amphibious hull
  hull.addBox(0, 0.38, 0, 1.48, 0.30, 0.78, pal.hull, {
    taperTopX: 0.84,
    taperTopZ: 0.82,
    topCol: pal.hullLight,
    spec: 0.32,
    heat: 0.36
  });
  // Pointed wave-deflector bow & trim vane (+X)
  hull.addBox(0.76, 0.34, 0, 0.24, 0.20, 0.72, pal.hullLight, { rotZ: -0.48, spec: 0.3 });
  hull.addBox(0.84, 0.40, 0, 0.04, 0.14, 0.66, DARK_METAL, { rotZ: 0.28 }); // Trim vane
  // Armored driver/commander vision shutters
  hull.addBox(0.64, 0.48,  0.17, 0.08, 0.07, 0.18, GLASS, { spec: 0.75 });
  hull.addBox(0.64, 0.48, -0.17, 0.08, 0.07, 0.18, GLASS, { spec: 0.75 });
  // Rear engine compartment deck & twin side exhaust pipes (hot in FLIR!)
  hull.addBox(-0.48, 0.54, 0, 0.44, 0.04, 0.56, DARK_METAL, { heat: 0.94 });
  for (const side of [-1, 1]) {
    hull.addCylinder(-0.42, 0.44, side * 0.41, 0.026, 0.026, 0.44, 'x', 6, DARK_METAL, { heat: 0.95 });
    hull.addBox(0.02, 0.38, side * 0.40, 0.26, 0.18, 0.03, shadeCol(pal.hull, 0.82)); // Troop door
    hull.addBox(-0.34, 0.44, side * 0.40, 0.22, 0.07, 0.025, pal.iff);
  }

  // Sector 1 removable flank slat/applique panels
  const flank = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    flank.addBox(0.0, 0.40, side * 0.43, 0.95, 0.12, 0.025, pal.era, { heat: 0.16 });
  }

  // Unmanned BPPU 30mm turret module
  const turret = new MeshBuilder3D();
  turret.addBox(0, 0.11, 0, 0.42, 0.20, 0.38, pal.turret, {
    taperTopX: 0.72,
    taperTopZ: 0.72,
    topCol: pal.hullLight,
    spec: 0.38,
    heat: 0.40
  });
  turret.addBox(0.10, 0.22, 0.11, 0.10, 0.07, 0.09, DARK_METAL, { spec: 0.65, heat: 0.5 }); // Thermal sight
  turret.addCylinder(-0.14, 0.42, -0.10, 0.008, 0.01, 0.54, 'y', 5, [0.58, 0.60, 0.64]); // Comms whip

  // 30mm 2A72 Autocannon + coaxial barrel
  const barrel = new MeshBuilder3D();
  barrel.addCylinder(0.38, 0.02, 0, 0.020, 0.026, 0.72, 'x', 8, GUN_STEEL, { spec: 0.62, heat: 0.85 });
  barrel.addCylinder(0.73, 0.02, 0, 0.028, 0.028, 0.06, 'x', 6, DARK_METAL, { heat: 0.9 }); // Muzzle brake
  barrel.addCylinder(0.24, -0.02, 0.055, 0.011, 0.011, 0.34, 'x', 6, DARK_METAL, { heat: 0.7 });

  return new UnitRig3D(
    'apc',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('flank_armor', flank, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [0.16, 0.53, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.18, 0.11, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.72, 0.34, 0],
        [0.0, 0.28, 0.45],
        [0.16, 0.68, 0],
        [-0.56, 0.44, 0]
      ],
      boundsRadius: 1.2,
      camDist: 3.8,
      camHeight: 1.4
    }
  );
}

// ── 3. MLRS Rocket Artillery (РСЗО БМ-21: 6x6 шасси, кабина, поворотный пакет 12 труб) ──

function buildMlrsRig(pal) {
  const hull = new MeshBuilder3D();
  for (const wx of [-0.56, -0.20, 0.50]) {
    hull.addCylinder(wx, 0.17, 0, 0.036, 0.036, 0.82, 'z', 6, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.18, side * 0.40, 0.175, 0.14, pal.hull, { segs: 10, heat: 0.42 });
    }
  }
  // Heavy chassis rails & rear hydraulic stabilizer legs
  hull.addBox(0, 0.28, 0, 1.56, 0.11, 0.62, DARK_METAL, { spec: 0.35 });
  hull.addBox(-0.74, 0.16,  0.34, 0.08, 0.24, 0.08, GUN_STEEL);
  hull.addBox(-0.74, 0.16, -0.34, 0.08, 0.24, 0.08, GUN_STEEL);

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
  for (const wx of [-0.54, -0.18, 0.52]) {
    hull.addCylinder(wx, 0.17, 0, 0.035, 0.035, 0.82, 'z', 6, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.18, side * 0.40, 0.17, 0.14, pal.hull, { segs: 10, heat: 0.40 });
    }
  }
  hull.addBox(0, 0.28, 0, 1.54, 0.11, 0.64, DARK_METAL);
  // Fuel tanks under frame + spare tire behind cab
  hull.addBox(0.14, 0.22,  0.34, 0.26, 0.12, 0.14, shadeCol(pal.hull, 0.72));
  hull.addBox(0.14, 0.22, -0.34, 0.26, 0.12, 0.14, shadeCol(pal.hull, 0.72));
  hull.addWheel(0.02, 0.44, -0.30, 0.13, 0.09, pal.hull, { segs: 8, heat: 0.14 });

  // Ural engine hood + cab + windshield + headlights
  hull.addBeveledBox(0.60, 0.45, 0, 0.40, 0.27, 0.56, pal.hull, 0.025, { heat: 0.88 });
  hull.addBox(0.80, 0.44, 0, 0.03, 0.19, 0.44, DARK_METAL, { heat: 0.92 });
  hull.addBeveledBox(0.24, 0.55, 0, 0.36, 0.42, 0.68, pal.hull, 0.025, { topCol: pal.hullLight, heat: 0.46 });
  hull.addBox(0.42, 0.61, 0, 0.03, 0.18, 0.56, GLASS, { spec: 0.8 });
  hull.addBox(0.80, 0.34,  0.24, 0.05, 0.05, 0.06, [0.95, 0.92, 0.72], { heat: 0.6 });
  hull.addBox(0.80, 0.34, -0.24, 0.05, 0.05, 0.06, [0.95, 0.92, 0.72], { heat: 0.6 });

  // Cargo flatbed + stacked wooden ammo crates visible at rear!
  hull.addBox(-0.34, 0.38, 0, 0.94, 0.16, 0.74, shadeCol(pal.hull, 0.86));
  hull.addBox(-0.66, 0.52, -0.14, 0.22, 0.14, 0.20, [0.46, 0.38, 0.22], { heat: 0.18 });
  hull.addBox(-0.66, 0.52,  0.14, 0.22, 0.14, 0.20, [0.34, 0.42, 0.24], { heat: 0.18 });
  hull.addBox(-0.66, 0.65,  0.00, 0.20, 0.12, 0.22, [0.54, 0.44, 0.24], { heat: 0.18 });

  // Ribbed olive arched canvas canopy (Sector 2 — tears open when damaged!)
  const canopy = new MeshBuilder3D();
  const canvasCol = [0.29, 0.35, 0.24];
  canopy.addBox(-0.30, 0.64, 0, 0.82, 0.42, 0.72, canvasCol, {
    taperTopZ: 0.76,
    topCol: shadeCol(canvasCol, 1.08),
    spec: 0.08,
    heat: 0.22
  });
  // Canvas support ribs + bright faction/supply stripe
  for (const rx of [-0.62, -0.38, -0.14, 0.06]) {
    canopy.addBox(rx, 0.65, 0, 0.03, 0.44, 0.74, shadeCol(canvasCol, 0.78), { taperTopZ: 0.76 });
  }
  for (const side of [-1, 1]) {
    canopy.addBox(-0.30, 0.62, side * 0.37, 0.22, 0.18, 0.02, [0.88, 0.92, 0.88]);
    canopy.addBox(-0.30, 0.62, side * 0.38, 0.14, 0.045, 0.02, pal.iff);
    canopy.addBox(-0.30, 0.62, side * 0.38, 0.045, 0.14, 0.02, pal.iff);
  }

  return new UnitRig3D(
    'supply_truck',
    [
      new RigNode3D('hull', hull),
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
  for (const wx of [-0.42, 0.44]) {
    hull.addCylinder(wx, 0.16, 0, 0.028, 0.028, 0.80, 'z', 6, DARK_METAL);
    for (const side of [-1, 1]) {
      hull.addWheel(wx, 0.17, side * 0.39, 0.165, 0.15, pal.hull, { segs: 10, heat: 0.44 });
    }
  }
  // Low armored off-road tub + sloped nose hood + front bull-bar
  hull.addBeveledBox(0, 0.28, 0, 1.18, 0.18, 0.64, pal.hull, 0.02, { heat: 0.46 });
  hull.addBox(0.46, 0.38, 0, 0.34, 0.14, 0.56, pal.hullLight, { rotZ: -0.18, heat: 0.88 });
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
      hull.addWheel(wx, 0.18, side * 0.44, 0.175, 0.15, pal.hull, { segs: 10, heat: 0.42 });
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

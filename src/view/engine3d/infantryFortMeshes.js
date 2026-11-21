// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Infantry Squads,
// Weapon Crews & Fortifications (inf, ass, par, eng, atg, mor, hq_bunker, for).
// Every squad is a sculpted miniature diorama with volumetric soldiers,
// sandbags, Hesco gabions, weapon rigs, ammo crates & 4-sector destruction.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.13, 0.14, 0.16];
const GUN_STEEL = [0.22, 0.24, 0.27];
const SANDBAG = [0.58, 0.52, 0.39];
const HESCO = [0.50, 0.45, 0.34];
const EARTH_DARK = [0.25, 0.21, 0.16];
const LOG_WOOD = [0.36, 0.26, 0.16];
const CONCRETE = [0.54, 0.54, 0.52];
const CONCRETE_DARK = [0.36, 0.36, 0.35];
const CRATE_GREEN = [0.24, 0.31, 0.20];
const CAMO_NET = [0.24, 0.33, 0.21];

function addHescoGabion(b, cx, cy, cz, w, h, d, rotY = 0) {
  b.addBeveledBox(cx, cy + h * 0.5, cz, w, h, d, HESCO, 0.02, { rotY, spec: 0.08, heat: 0.08 });
  // Steel wire mesh frame edges
  b.addBox(cx, cy + h * 0.5, cz, w + 0.02, 0.02, d + 0.02, [0.38, 0.40, 0.42], { rotY, spec: 0.55 });
  b.addBox(cx, cy + h * 0.92, cz, w + 0.02, 0.02, d + 0.02, [0.38, 0.40, 0.42], { rotY, spec: 0.55 });
  // Dirt fill crown on top
  b.addBox(cx, cy + h + 0.015, cz, w * 0.86, 0.03, d * 0.86, EARTH_DARK, { rotY, spec: 0.05 });
}

function addAmmoCrate(b, cx, cy, cz, rotY = 0, col = CRATE_GREEN) {
  b.addBeveledBox(cx, cy + 0.075, cz, 0.28, 0.15, 0.18, col, 0.015, { rotY, spec: 0.14, heat: 0.14 });
  b.addBox(cx, cy + 0.155, cz, 0.30, 0.022, 0.195, shadeCol(col, 0.82), { rotY, spec: 0.18 });
  b.addBox(cx, cy + 0.08, cz, 0.03, 0.155, 0.195, DARK_METAL, { rotY, spec: 0.45 });
}

// ── 1. Motorized / Line Infantry Squad (`inf`) ────────────────────────────

function buildInfantryRig(pal) {
  const hull = new MeshBuilder3D();
  // Shallow firing pit earth berm base
  hull.addCylinder(0, 0.03, 0, 0.72, 0.78, 0.06, 'y', 10, EARTH_DARK, { spec: 0.06, heat: 0.08 });

  // 4 distinct volumetric soldiers (leader, 2 kneeling riflemen, 1 LMG gunner)
  hull.addSoldier3D(0.16, 0.04, -0.26, -0.10, pal, { scale: 0.98, pose: 'kneel', weapon: 'lmg' });
  hull.addSoldier3D(0.18, 0.04,  0.22,  0.14, pal, { scale: 0.96, pose: 'kneel', weapon: 'rifle' });
  hull.addSoldier3D(-0.22, 0.04, -0.06, 0.05, pal, { scale: 1.02, pose: 'stand', weapon: 'rifle' });
  hull.addSoldier3D(-0.24, 0.04,  0.34, -0.24, pal, { scale: 0.94, pose: 'kneel', weapon: 'rifle' });

  // Faction tactical marker stake
  hull.addCylinder(-0.52, 0.26, -0.44, 0.012, 0.012, 0.50, 'y', 5, LOG_WOOD);
  hull.addBox(-0.44, 0.44, -0.44, 0.16, 0.10, 0.025, pal.iff, { heat: 0.22 });

  // Sector 0: Curved front sandbag parapet wall
  const frontBags = new MeshBuilder3D();
  frontBags.addSandbagRow(0.56, 0.02, -0.52, 0.62, 0.0, 4, 3, SANDBAG, 0.062);
  frontBags.addSandbagRow(0.62, 0.02,  0.0, 0.52, 0.54, 4, 3, SANDBAG, 0.062);

  // Sector 1: Flank Hesco gabion & stacked ammo crates
  const flankCover = new MeshBuilder3D();
  addHescoGabion(flankCover, 0.04, 0.02, -0.60, 0.44, 0.34, 0.28, 0.12);
  addAmmoCrate(flankCover, 0.22, 0.04, -0.02, 0.35);

  // Sector 2: Overhead field camo tarp + squad tactical radio mast
  const overhead = new MeshBuilder3D();
  overhead.addCylinder(-0.56, 0.42, 0.44, 0.014, 0.014, 0.80, 'y', 5, LOG_WOOD);
  overhead.addCylinder(-0.08, 0.40, 0.56, 0.014, 0.014, 0.76, 'y', 5, LOG_WOOD);
  overhead.addBox(-0.32, 0.78, 0.48, 0.62, 0.03, 0.44, CAMO_NET, { rotZ: -0.10, spec: 0.08 });
  overhead.addCylinder(-0.30, 0.68, -0.10, 0.008, 0.010, 0.66, 'y', 5, [0.58, 0.60, 0.62]);

  // Sector 3: Rear supplies, spare rucksacks & water jerrycans
  const rearGear = new MeshBuilder3D();
  addAmmoCrate(rearGear, -0.52, 0.04, 0.06, -0.22);
  rearGear.addBeveledBox(-0.50, 0.16, -0.22, 0.14, 0.22, 0.10, [0.22, 0.36, 0.44], 0.015);
  rearGear.addBeveledBox(-0.36, 0.12, -0.42, 0.18, 0.16, 0.16, shadeCol(pal.uniform, 0.78), 0.02);

  return new UnitRig3D('inf', [
    new RigNode3D('hull', hull),
    new RigNode3D('front_sandbags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('flank_hesco', flankCover, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_comms', overhead, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_supply', rearGear, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.58, 0.22, 0.0], [0.05, 0.22, -0.58], [-0.30, 0.74, 0.44], [-0.50, 0.18, -0.05]],
    boundsRadius: 1.05,
    camDist: 3.4,
    camHeight: 1.5
  });
}

// ── 2. Storm / Assault Infantry Squad (`ass`) ─────────────────────────────

function buildAssaultRig(pal) {
  const hull = new MeshBuilder3D();
  const darkPal = {
    ...pal,
    uniform: shadeCol(pal.uniform, 0.74),
    helmet: shadeCol(pal.helmet, 0.72)
  };
  // Urban concrete rubble slab base
  hull.addBox(0, 0.03, 0, 1.32, 0.06, 1.24, [0.30, 0.30, 0.31], { spec: 0.10 });
  // Red-brick rubble scatter chunks
  for (const [bx, bz, s] of [[-0.44, 0.42, 0.12], [0.48, -0.44, 0.14], [0.12, 0.50, 0.10], [-0.52, -0.36, 0.13]]) {
    hull.addBox(bx, 0.08, bz, s, 0.06, s * 0.8, [0.46, 0.24, 0.19], { rotY: bx * 3.1 });
  }

  // 4 aggressive stormtroopers in heavy dark assault kit
  hull.addSoldier3D(0.26, 0.05,  0.04, 0.0,   darkPal, { scale: 1.04, pose: 'stand', weapon: 'rifle' });
  hull.addSoldier3D(0.06, 0.05, -0.30, -0.14, darkPal, { scale: 1.0,  pose: 'kneel', weapon: 'lmg' });
  hull.addSoldier3D(-0.08, 0.05, 0.30,  0.18, darkPal, { scale: 0.98, pose: 'kneel', weapon: 'rifle' });
  hull.addSoldier3D(-0.34, 0.05, -0.04, 0.05, darkPal, { scale: 1.0,  pose: 'stand', weapon: 'rifle' });

  // Sector 0: Concrete Jersey road barrier with warning hazard stripes
  const barrier = new MeshBuilder3D();
  barrier.addBox(0.58, 0.26, -0.12, 0.24, 0.42, 0.92, CONCRETE, { taperTopX: 0.44, spec: 0.12 });
  barrier.addBox(0.58, 0.08, -0.12, 0.32, 0.10, 0.94, CONCRETE_DARK, { spec: 0.10 });
  for (let i = -0.32; i <= 0.32; i += 0.22) {
    barrier.addBox(0.66, 0.34, -0.12 + i, 0.02, 0.12, 0.08, [0.88, 0.66, 0.12], { rotZ: -0.22 });
  }
  barrier.addBox(0.65, 0.24, 0.28, 0.03, 0.12, 0.20, pal.iff, { heat: 0.25 });

  // Sector 1: Heavy matte-black Ballistic Assault Shield held by point-man!
  const shield = new MeshBuilder3D();
  shield.addBeveledBox(0.42, 0.40, 0.08, 0.05, 0.56, 0.34, [0.11, 0.12, 0.14], 0.015, { spec: 0.48, heat: 0.22 });
  // Armored glass visor slit + tactical LED strobe
  shield.addBox(0.45, 0.53, 0.08, 0.02, 0.07, 0.18, [0.22, 0.48, 0.62], { spec: 0.85, heat: 0.30 });
  shield.addBox(0.45, 0.44, 0.08, 0.025, 0.05, 0.10, pal.accent, { spec: 0.7, heat: 0.55 });

  // Sector 2: Heavy assault demo-satchel, sledgehammer & spare grenade cases
  const breachKit = new MeshBuilder3D();
  addAmmoCrate(breachKit, -0.16, 0.06, -0.46, 0.4, [0.20, 0.22, 0.20]);
  breachKit.addBox(0.08, 0.14, 0.46, 0.22, 0.14, 0.16, [0.74, 0.22, 0.18], { spec: 0.25, heat: 0.35 });
  // Smoke canisters
  for (const oz of [0.36, 0.44]) {
    breachKit.addCylinder(-0.34, 0.13, oz, 0.032, 0.032, 0.14, 'y', 7, [0.78, 0.80, 0.82], { spec: 0.45 });
  }

  // Sector 3: Flank rubble barricade & RPG-7 disposable tubes
  const rearKit = new MeshBuilder3D();
  rearKit.addSandbagRow(-0.56, 0.05, -0.42, -0.52, 0.42, 4, 2, [0.46, 0.43, 0.37], 0.06);
  rearKit.addCylinder(-0.46, 0.24, 0.10, 0.032, 0.032, 0.58, 'x', 7, [0.26, 0.34, 0.20], { rotY: 0.6, rotZ: 0.35 });

  return new UnitRig3D('ass', [
    new RigNode3D('hull', hull),
    new RigNode3D('jersey_barrier', barrier, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('ballistic_shield', shield, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('breach_kit', breachKit, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_barricade', rearKit, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.58, 0.28, -0.10], [0.42, 0.42, 0.08], [-0.08, 0.18, -0.42], [-0.52, 0.20, 0.0]],
    boundsRadius: 1.06,
    camDist: 3.4,
    camHeight: 1.5
  });
}

// ── 3. Airborne Paratroopers (`par`) ──────────────────────────────────────

function buildParatrooperRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addCylinder(0, 0.025, 0, 0.72, 0.76, 0.05, 'y', 10, [0.28, 0.30, 0.22], { spec: 0.05 });

  // 4 alert paratroopers forming 360° perimeter around drop pallet
  hull.addSoldier3D(0.28, 0.04, -0.22, -0.28, pal, { scale: 0.98, pose: 'kneel', weapon: 'rifle' });
  hull.addSoldier3D(0.26, 0.04,  0.26,  0.32, pal, { scale: 0.98, pose: 'kneel', weapon: 'lmg' });
  hull.addSoldier3D(-0.18, 0.04,  0.34, 0.95, pal, { scale: 0.96, pose: 'stand', weapon: 'rifle' });
  hull.addSoldier3D(-0.14, 0.04, -0.34, -0.85, pal, { scale: 0.96, pose: 'stand', weapon: 'rifle' });

  // Sector 0: Hasty front drop-zone cover (ammo boxes + low sandbags)
  const frontCover = new MeshBuilder3D();
  frontCover.addSandbagRow(0.54, 0.02, -0.40, 0.56, 0.40, 4, 2, SANDBAG, 0.058);

  // Sector 1: Aluminum Airdrop Supply Pallet with orange recovery straps & IR beacon!
  const dropPallet = new MeshBuilder3D();
  dropPallet.addBox(-0.08, 0.07, 0.0, 0.48, 0.05, 0.44, [0.64, 0.66, 0.68], { spec: 0.55 });
  dropPallet.addBeveledBox(-0.08, 0.22, 0.0, 0.40, 0.26, 0.36, [0.30, 0.38, 0.26], 0.02);
  // Bright orange recovery rigging straps + blinking marker strobe
  dropPallet.addBox(-0.08, 0.23, 0.0, 0.42, 0.27, 0.05, [0.92, 0.46, 0.12], { spec: 0.2 });
  dropPallet.addBox(-0.08, 0.23, 0.0, 0.05, 0.27, 0.38, [0.92, 0.46, 0.12], { spec: 0.2 });
  dropPallet.addCylinder(-0.08, 0.38, 0.0, 0.04, 0.045, 0.06, 'y', 8, pal.iff, { spec: 0.8, heat: 0.72 });

  // Sector 2: Collapsed billowing olive/cream silk parachute canopy draped behind pallet!
  const chute = new MeshBuilder3D();
  chute.addHemisphere(-0.52, 0.04, -0.06, 0.34, 5, 10, [0.76, 0.74, 0.66], 0.08, 0.10);
  chute.addHemisphere(-0.44, 0.03,  0.22, 0.24, 4, 9, [0.68, 0.66, 0.58], 0.08, 0.10);
  // Parachute shroud lines stretching to drop pallet
  for (const lz of [-0.14, 0.0, 0.14]) {
    chute.addCylinder(-0.30, 0.20, lz, 0.006, 0.006, 0.46, 'x', 4, [0.82, 0.82, 0.78], { rotZ: -0.18 });
  }

  // Sector 3: Disposable AT tubes & portable satcom radio case
  const rearKit = new MeshBuilder3D();
  rearKit.addCylinder(-0.42, 0.14, -0.36, 0.036, 0.036, 0.54, 'x', 7, [0.34, 0.40, 0.24], { rotY: 0.4 });
  rearKit.addBeveledBox(-0.36, 0.10, 0.44, 0.22, 0.14, 0.18, DARK_METAL, 0.015, { heat: 0.48 });

  return new UnitRig3D('par', [
    new RigNode3D('hull', hull),
    new RigNode3D('front_bags', frontCover, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('airdrop_pallet', dropPallet, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('parachute_canopy', chute, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('airborne_at', rearKit, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.55, 0.18, 0.0], [-0.08, 0.26, 0.0], [-0.50, 0.24, 0.04], [-0.40, 0.16, -0.35]],
    boundsRadius: 1.08,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 4. Combat Engineers / Sappers (`eng`) ─────────────────────────────────

function buildEngineerRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addCylinder(0, 0.025, 0, 0.74, 0.78, 0.05, 'y', 10, EARTH_DARK, { spec: 0.06 });

  // 3 Combat Sappers: lead sapper sweeping with mine-detector, 2nd kneeling demoman, 3rd guard
  hull.addSoldier3D(0.18, 0.04,  0.04, 0.08,  pal, { scale: 1.0,  pose: 'stand', weapon: 'detector' });
  hull.addSoldier3D(-0.14, 0.04, 0.28, -0.35, pal, { scale: 0.96, pose: 'kneel', weapon: 'none' });
  hull.addSoldier3D(-0.28, 0.04, -0.24, 0.18, pal, { scale: 0.98, pose: 'kneel', weapon: 'rifle' });

  // Faction warning pennant
  hull.addCylinder(-0.56, 0.26, 0.42, 0.012, 0.012, 0.48, 'y', 5, LOG_WOOD);
  hull.addBox(-0.48, 0.44, 0.42, 0.16, 0.10, 0.025, pal.iff, { heat: 0.22 });

  // Sector 0: Metallic Concertina Barbed-Wire Coils along the front edge!
  const wire = new MeshBuilder3D();
  for (let i = -0.44; i <= 0.44; i += 0.18) {
    wire.addCylinder(0.60, 0.18, i, 0.14, 0.14, 0.04, 'z', 10, [0.56, 0.58, 0.60], { spec: 0.72, noCaps: true });
  }
  // Wooden stake posts anchoring the concertina wire
  for (const wz of [-0.48, 0.0, 0.48]) {
    wire.addCylinder(0.60, 0.18, wz, 0.018, 0.020, 0.36, 'y', 5, LOG_WOOD);
  }

  // Sector 1: Stacked round TM-62 Anti-Tank Mines + red/white MINE WARNING triangle sign!
  const mines = new MeshBuilder3D();
  for (const [mx, my, mz] of [[0.14, 0.07, 0.44], [0.14, 0.13, 0.44], [0.34, 0.07, 0.40], [0.02, 0.07, -0.46]]) {
    mines.addCylinder(mx, my, mz, 0.10, 0.105, 0.055, 'y', 10, [0.24, 0.32, 0.22], { spec: 0.32 });
    mines.addCylinder(mx, my + 0.032, mz, 0.036, 0.036, 0.016, 'y', 8, [0.76, 0.22, 0.18], { spec: 0.45 });
  }
  // Mine-hazard triangle post
  mines.addCylinder(0.46, 0.22, -0.44, 0.012, 0.012, 0.42, 'y', 5, DARK_METAL);
  mines.addBox(0.46, 0.40, -0.44, 0.03, 0.16, 0.16, [0.92, 0.22, 0.18], { rotX: 0.785, spec: 0.3 });

  // Sector 2: Dual Hesco Earth-Filled Gabions & engineer shovels
  const gabions = new MeshBuilder3D();
  addHescoGabion(gabions, -0.46, 0.02, -0.36, 0.38, 0.38, 0.36, 0.18);
  addHescoGabion(gabions, -0.52, 0.02,  0.04, 0.38, 0.38, 0.36, -0.05);

  // Sector 3: Yellow Detonation Cable Spool Drum + Explosives Crate
  const spool = new MeshBuilder3D();
  addAmmoCrate(spool, -0.22, 0.04, 0.54, -0.15, [0.46, 0.36, 0.18]);
  spool.addCylinder(-0.46, 0.18, 0.36, 0.11, 0.11, 0.16, 'x', 10, [0.90, 0.72, 0.14], { spec: 0.45 });
  spool.addBox(-0.46, 0.08, 0.36, 0.22, 0.08, 0.18, DARK_METAL);

  return new UnitRig3D('eng', [
    new RigNode3D('hull', hull),
    new RigNode3D('barbed_wire', wire, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('at_mines', mines, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('hesco_wall', gabions, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('demo_spool', spool, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.60, 0.18, 0.0], [0.22, 0.14, 0.42], [-0.48, 0.24, -0.16], [-0.42, 0.18, 0.40]],
    boundsRadius: 1.08,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 5. Anti-Tank Guided Missile Crew (`atg`) ──────────────────────────────

function buildAtgmRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addCylinder(0, 0.03, 0, 0.72, 0.78, 0.06, 'y', 10, EARTH_DARK, { spec: 0.06 });

  // 2-man ATGM crew: gunner kneeling behind sight + assistant loader with spare canisters
  hull.addSoldier3D(-0.22, 0.04, 0.20, -0.18, pal, { scale: 0.98, pose: 'kneel', weapon: 'none' });
  hull.addSoldier3D(-0.18, 0.04, -0.28, 0.25, pal, { scale: 0.95, pose: 'kneel', weapon: 'rifle' });
  hull.addBox(-0.54, 0.18, 0.36, 0.04, 0.12, 0.22, pal.iff, { heat: 0.22 });

  // Rotating ATGM Tripod + Launch Tube + Thermal CLU Sight (`turret` animRole!)
  const launcher = new MeshBuilder3D();
  // 3 splayed steel tripod legs
  for (const [lx, lz, rx, rz] of [[0.14, 0.0, 0, 0.42], [-0.10, 0.14, -0.38, -0.22], [-0.10, -0.14, 0.38, -0.22]]) {
    launcher.addCylinder(lx, -0.22, lz, 0.016, 0.018, 0.48, 'y', 6, DARK_METAL, { rotX: rx, rotZ: rz, spec: 0.55 });
  }
  // Elevation traverse pedestal
  launcher.addCylinder(0, -0.02, 0, 0.055, 0.065, 0.14, 'y', 8, GUN_STEEL, { spec: 0.5 });
  // Long ATGM Missile Container Tube (Kornet / Stugna / TOW silhouette)
  launcher.addCylinder(0.06, 0.10, 0, 0.068, 0.068, 0.98, 'x', 10, [0.28, 0.38, 0.24], { spec: 0.36, heat: 0.42 });
  // Flared front & rear protective end-caps
  launcher.addCylinder(0.55, 0.10, 0, 0.082, 0.072, 0.08, 'x', 10, [0.16, 0.18, 0.16], { heat: 0.65 });
  launcher.addCylinder(-0.44, 0.10, 0, 0.078, 0.085, 0.09, 'x', 10, [0.22, 0.20, 0.18], { heat: 0.55 });
  // Boxy Thermal CLU Optical Guidance Unit mounted on side of tube
  launcher.addBeveledBox(0.08, 0.12, 0.12, 0.24, 0.14, 0.12, [0.18, 0.20, 0.22], 0.015, { spec: 0.48, heat: 0.58 });
  launcher.addCylinder(0.21, 0.12, 0.12, 0.036, 0.036, 0.04, 'x', 8, [0.18, 0.68, 0.88], { spec: 0.92, heat: 0.52 });

  // Sector 0: Curved low sandbag ambush parapet
  const frontBags = new MeshBuilder3D();
  frontBags.addSandbagRow(0.46, 0.02, -0.48, 0.58, 0.0, 4, 2, SANDBAG, 0.062);
  frontBags.addSandbagRow(0.58, 0.02,  0.0, 0.46, 0.48, 4, 2, SANDBAG, 0.062);

  // Sector 1: Rack of 3 Spare ATGM Missile Canisters ready for reload!
  const spares = new MeshBuilder3D();
  spares.addBox(-0.42, 0.08, -0.34, 0.72, 0.06, 0.32, LOG_WOOD);
  for (let i = 0; i < 3; i++) {
    spares.addCylinder(-0.42, 0.16, -0.44 + i * 0.10, 0.048, 0.048, 0.74, 'x', 8, [0.26, 0.36, 0.22], { rotY: 0.15, spec: 0.35 });
    spares.addCylinder(-0.04, 0.16, -0.44 + i * 0.10, 0.052, 0.052, 0.05, 'x', 8, [0.86, 0.64, 0.16], { rotY: 0.15 });
  }

  // Sector 2: Overhead camouflage scrim net & foliage brush
  const camo = new MeshBuilder3D();
  camo.addCylinder(-0.48, 0.36, -0.44, 0.014, 0.014, 0.68, 'y', 5, LOG_WOOD);
  camo.addCylinder(-0.48, 0.36,  0.42, 0.014, 0.014, 0.68, 'y', 5, LOG_WOOD);
  camo.addBox(-0.32, 0.68, -0.02, 0.56, 0.03, 0.92, CAMO_NET, { rotZ: 0.12, spec: 0.06 });

  // Sector 3: Remote Stugna-style Control Console Briefcase + Battery Pack
  const consoleBox = new MeshBuilder3D();
  consoleBox.addBeveledBox(-0.48, 0.11, 0.20, 0.24, 0.14, 0.28, DARK_METAL, 0.015, { heat: 0.62 });
  consoleBox.addBox(-0.36, 0.22, 0.20, 0.02, 0.14, 0.22, [0.14, 0.66, 0.78], { rotZ: 0.22, spec: 0.85, heat: 0.72 });

  return new UnitRig3D('atg', [
    new RigNode3D('hull', hull),
    new RigNode3D('atgm_launcher', launcher, { parent: 'hull', pivot: [0.14, 0.42, 0], animRole: 'turret' }),
    new RigNode3D('front_bags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('spare_missiles', spares, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_net', camo, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('remote_console', consoleBox, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.54, 0.16, 0.0], [-0.40, 0.18, -0.34], [-0.30, 0.68, 0.0], [-0.46, 0.18, 0.20]],
    boundsRadius: 1.08,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 6. 82mm / 120mm Mortar Pit (`mor`) ────────────────────────────────────

function buildMortarRig(pal) {
  const hull = new MeshBuilder3D();
  // Circular sunken mortar pit berm
  hull.addCylinder(0, 0.05, 0, 0.76, 0.84, 0.10, 'y', 12, EARTH_DARK, { spec: 0.06, heat: 0.08 });
  // Heavy circular stamped-steel mortar baseplate in center
  hull.addCylinder(0.02, 0.12, 0, 0.24, 0.26, 0.05, 'y', 10, GUN_STEEL, { spec: 0.45, heat: 0.25 });

  // 2-man mortar crew: standing loader dropping shell + kneeling elevation gunner
  hull.addSoldier3D(-0.18, 0.08,  0.30, -0.55, pal, { scale: 0.98, pose: 'stand', weapon: 'none' });
  hull.addSoldier3D(-0.28, 0.08, -0.24,  0.42, pal, { scale: 0.96, pose: 'kneel', weapon: 'none' });
  hull.addBox(-0.56, 0.24, -0.32, 0.04, 0.12, 0.22, pal.iff, { heat: 0.22 });

  // Turret node: bipod & sight cradle
  const bipod = new MeshBuilder3D();
  bipod.addCylinder(0.18, 0.24,  0.14, 0.018, 0.020, 0.56, 'y', 6, DARK_METAL, { rotX: -0.24, rotZ: -0.22, spec: 0.55 });
  bipod.addCylinder(0.18, 0.24, -0.14, 0.018, 0.020, 0.56, 'y', 6, DARK_METAL, { rotX:  0.24, rotZ: -0.22, spec: 0.55 });
  bipod.addBox(0.24, 0.46, 0.0, 0.10, 0.08, 0.26, GUN_STEEL, { spec: 0.5 });

  // Barrel node: High-angle 82mm mortar tube with muzzle ring (recoils on fire!)
  const tube = new MeshBuilder3D();
  tube.addCylinder(0.38, 0.0, 0, 0.052, 0.060, 0.94, 'x', 10, [0.22, 0.25, 0.24], { spec: 0.58, heat: 0.86 });
  tube.addCylinder(0.84, 0.0, 0, 0.068, 0.064, 0.08, 'x', 10, DARK_METAL, { spec: 0.65, heat: 0.94 });
  tube.addCylinder(-0.06, 0.0, 0, 0.072, 0.058, 0.12, 'x', 10, GUN_STEEL, { heat: 0.72 });

  // Sector 0: Circular protective sandbag revetment wall
  const revetment = new MeshBuilder3D();
  revetment.addSandbagRow(0.56, 0.06, -0.50, 0.64, 0.0, 4, 3, SANDBAG, 0.062);
  revetment.addSandbagRow(0.64, 0.06,  0.0, 0.56, 0.50, 4, 3, SANDBAG, 0.062);

  // Sector 1: Timber pit lining & aiming stakes
  const stakes = new MeshBuilder3D();
  for (const [sx, sz] of [[0.46, -0.58], [0.46, 0.58]]) {
    stakes.addCylinder(sx, 0.36, sz, 0.012, 0.012, 0.66, 'y', 5, [0.90, 0.24, 0.18]);
    stakes.addCylinder(sx, 0.46, sz, 0.014, 0.014, 0.16, 'y', 5, [0.94, 0.94, 0.94]);
  }
  stakes.addSandbagRow(-0.56, 0.06, -0.48, 0.42, -0.58, 5, 2, SANDBAG, 0.058);

  // Sector 2: Open mortar-shell wooden trays with finned bombs visible!
  const shells = new MeshBuilder3D();
  addAmmoCrate(shells, -0.44, 0.08, 0.40, 0.25);
  addAmmoCrate(shells, -0.50, 0.08, 0.06, -0.10);
  // 4 upright grey 82mm mortar shells standing beside crate
  for (let i = 0; i < 4; i++) {
    const oz = -0.06 + i * 0.07;
    shells.addCylinder(-0.34, 0.22, oz, 0.022, 0.032, 0.24, 'y', 7, [0.36, 0.40, 0.36], { spec: 0.45 });
    shells.addCylinder(-0.34, 0.35, oz, 0.008, 0.022, 0.06, 'y', 6, [0.85, 0.68, 0.22], { spec: 0.65 });
  }

  // Sector 3: Rear sandbag blast wall & rangefinder tripod
  const rearWall = new MeshBuilder3D();
  rearWall.addSandbagRow(-0.62, 0.06, -0.42, -0.60, 0.44, 5, 2, SANDBAG, 0.06);

  return new UnitRig3D('mor', [
    new RigNode3D('hull', hull),
    new RigNode3D('mortar_bipod', bipod, { parent: 'hull', pivot: [0.02, 0.14, 0], animRole: 'turret' }),
    new RigNode3D('mortar_tube', tube, { parent: 'mortar_bipod', pivot: [0, 0.04, 0], baseRot: [0, 0, 0.96], animRole: 'barrel' }),
    new RigNode3D('front_revetment', revetment, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('aiming_stakes', stakes, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('mortar_shells', shells, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_revetment', rearWall, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.58, 0.24, 0.0], [0.46, 0.38, -0.54], [-0.42, 0.22, 0.24], [-0.60, 0.20, 0.0]],
    boundsRadius: 1.12,
    camDist: 3.6,
    camHeight: 1.7
  });
}

// ── 7. Command HQ Bunker (`hq_bunker`) ────────────────────────────────────

function buildHqBunkerRig(pal) {
  const hull = new MeshBuilder3D();
  // Massive earth-bermed bunker foundation
  hull.addBox(0, 0.20, 0, 1.56, 0.40, 1.46, EARTH_DARK, { taperTopX: 0.88, taperTopZ: 0.88, spec: 0.06, heat: 0.14 });
  // Reinforced concrete central command core
  hull.addBeveledBox(0, 0.48, 0, 1.24, 0.56, 1.14, CONCRETE, 0.05, { spec: 0.14, heat: 0.28 });
  // Heavy overlapping pine-log blast-proofing layer across roof
  for (let i = -0.46; i <= 0.46; i += 0.115) {
    hull.addCylinder(0, 0.80, i, 0.054, 0.054, 1.28, 'x', 7, LOG_WOOD, { spec: 0.08, heat: 0.14 });
  }
  // Armored blast door + glowing tactical ops-room observation slit!
  hull.addBox(0.63, 0.38, 0.0, 0.06, 0.40, 0.30, DARK_METAL, { spec: 0.48, heat: 0.35 });
  hull.addBox(0.63, 0.62, -0.34, 0.05, 0.10, 0.26, [0.96, 0.74, 0.24], { spec: 0.8, heat: 0.82 });
  hull.addBox(0.63, 0.62,  0.34, 0.05, 0.10, 0.26, [0.96, 0.74, 0.24], { spec: 0.8, heat: 0.82 });
  // Faction HQ banner panels on sides
  hull.addBox(0.0, 0.56,  0.59, 0.52, 0.16, 0.03, pal.iff, { heat: 0.32 });
  hull.addBox(0.0, 0.56, -0.59, 0.52, 0.16, 0.03, pal.iff, { heat: 0.32 });

  // Two HQ sentries guarding the entrance
  hull.addSoldier3D(0.76, 0.02, -0.34, -0.15, pal, { scale: 0.94, pose: 'stand', weapon: 'rifle' });
  hull.addSoldier3D(0.76, 0.02,  0.34,  0.15, pal, { scale: 0.94, pose: 'stand', weapon: 'rifle' });

  // Animated waving Faction Command Flag on HQ roof (`animRole: 'flag'`)!
  const flag = new MeshBuilder3D();
  flag.addCylinder(0, 0.44, 0, 0.018, 0.022, 0.90, 'y', 6, [0.70, 0.72, 0.75], { spec: 0.65 });
  flag.addBox(0.22, 0.74, 0, 0.44, 0.24, 0.024, pal.iff, { spec: 0.2, heat: 0.35 });
  flag.addBox(0.22, 0.74, 0, 0.14, 0.10, 0.030, [0.96, 0.86, 0.32], { spec: 0.4 });

  // Sector 0: Double-tier roof & front sandbag blast parapets
  const parapets = new MeshBuilder3D();
  parapets.addSandbagRow(0.54, 0.83, -0.50, 0.54, 0.50, 5, 2, SANDBAG, 0.062);
  parapets.addSandbagRow(-0.54, 0.83, -0.50, -0.54, 0.50, 5, 2, SANDBAG, 0.062);

  // Sector 1: Tactical Communications Mast + Tilted White SATCOM Dish!
  const satcom = new MeshBuilder3D();
  satcom.addCylinder(-0.36, 1.28, -0.36, 0.020, 0.028, 0.92, 'y', 6, [0.62, 0.65, 0.68], { spec: 0.55 });
  satcom.addBox(-0.36, 1.56, -0.36, 0.34, 0.025, 0.025, [0.72, 0.74, 0.76]);
  satcom.addBox(-0.36, 1.40, -0.36, 0.025, 0.025, 0.34, [0.72, 0.74, 0.76]);
  // Parabolic satcom dish (realistic matte military grey so it never over-blooms)
  satcom.addCylinder(0.28, 0.96, -0.34, 0.03, 0.04, 0.24, 'y', 6, DARK_METAL);
  satcom.addCylinder(0.32, 1.12, -0.34, 0.21, 0.05, 0.10, 'x', 12, [0.64, 0.68, 0.72], { rotZ: 0.52, spec: 0.26, heat: 0.38 });

  // Sector 2: Heavy armored Hesco blast wall shield on left flank
  const hescoWall = new MeshBuilder3D();
  addHescoGabion(hescoWall, -0.30, 0.02, 0.74, 0.44, 0.42, 0.26);
  addHescoGabion(hescoWall,  0.22, 0.02, 0.74, 0.44, 0.42, 0.26);

  // Sector 3: Hot Rear Field Diesel Generator (bright FLIR signature!) + cable spools
  const gen = new MeshBuilder3D();
  gen.addBeveledBox(-0.76, 0.22, 0.0, 0.34, 0.36, 0.48, [0.24, 0.32, 0.22], 0.02, { spec: 0.32, heat: 0.96 });
  gen.addBox(-0.94, 0.24, 0.0, 0.03, 0.22, 0.34, DARK_METAL, { heat: 1.0 });
  gen.addCylinder(-0.76, 0.48, -0.14, 0.026, 0.028, 0.22, 'y', 6, GUN_STEEL, { heat: 0.98 });

  return new UnitRig3D('hq_bunker', [
    new RigNode3D('hull', hull),
    new RigNode3D('hq_flag', flag, { parent: 'hull', pivot: [0.06, 0.84, 0.24], animRole: 'flag' }),
    new RigNode3D('roof_parapets', parapets, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('satcom_array', satcom, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('hesco_apron', hescoWall, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('diesel_gen', gen, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.54, 0.92, 0.0], [0.24, 1.16, -0.34], [0.0, 0.28, 0.74], [-0.76, 0.28, 0.0]],
    boundsRadius: 1.42,
    camDist: 4.5,
    camHeight: 2.0
  });
}

// ── 8. Reinforced Concrete Pillbox / DOT (`for`) ──────────────────────────

function buildFortificationRig(pal) {
  const hull = new MeshBuilder3D();
  // Sloped earth & gravel blast apron base
  hull.addCylinder(0, 0.14, 0, 0.78, 0.94, 0.28, 'y', 8, EARTH_DARK, { spec: 0.06, heat: 0.08 });
  // Monolithic octagonal poured-concrete DOT pillbox body
  hull.addCylinder(0, 0.44, 0, 0.64, 0.70, 0.48, 'y', 8, CONCRETE, { spec: 0.14, heat: 0.16 });
  // Thick overhanging sloped blast-deflecting reinforced concrete roof slab
  hull.addCylinder(0, 0.72, 0, 0.56, 0.72, 0.14, 'y', 8, shadeCol(CONCRETE, 1.05), { spec: 0.16, heat: 0.14 });
  // Armored cupola observation dome on roof + armored optic periscope + tactical searchlight
  hull.addCylinder(0, 0.82, 0, 0.24, 0.28, 0.12, 'y', 8, CONCRETE_DARK, { spec: 0.35, heat: 0.22 });
  hull.addBox(0.16, 0.88, 0, 0.10, 0.08, 0.14, DARK_METAL, { spec: 0.65 });
  hull.addBox(0.22, 0.88, 0, 0.02, 0.05, 0.10, [0.18, 0.68, 0.86], { spec: 0.92, heat: 0.42 });
  // Stepped concrete roof parapet rim
  hull.addCylinder(0, 0.78, 0, 0.60, 0.64, 0.06, 'y', 8, shadeCol(CONCRETE, 0.94), { spec: 0.14 });

  // 3 recessed dark firing embrasure slits around forward 180° arc
  for (const ang of [0, 0.78, -0.78]) {
    const cx = Math.cos(ang) * 0.63;
    const cz = Math.sin(ang) * 0.63;
    hull.addBox(cx, 0.52, cz, 0.10, 0.12, 0.26, [0.06, 0.065, 0.07], { rotY: -ang, spec: 0.1, heat: 0.45 });
  }
  // Faction IFF stencil stripe on concrete flank
  hull.addBox(-0.46, 0.46, 0.46, 0.04, 0.14, 0.26, pal.iff, { rotY: 0.785, heat: 0.22 });

  // Twin heavy machine-gun barrels protruding from main embrasure (`barrel` animRole!)
  const mg = new MeshBuilder3D();
  mg.addCylinder(0.24, 0.0,  0.04, 0.018, 0.022, 0.46, 'x', 7, GUN_STEEL, { spec: 0.65, heat: 0.85 });
  mg.addCylinder(0.24, 0.0, -0.04, 0.018, 0.022, 0.46, 'x', 7, GUN_STEEL, { spec: 0.65, heat: 0.85 });
  mg.addBox(0.06, 0.0, 0.0, 0.16, 0.10, 0.18, DARK_METAL, { spec: 0.5 });

  // Sector 0: Czech Hedgehog steel anti-tank obstacles in front!
  const hedgehogs = new MeshBuilder3D();
  for (const [hx, hz] of [[0.78, -0.34], [0.78, 0.34]]) {
    hedgehogs.addBox(hx, 0.22, hz, 0.36, 0.045, 0.045, [0.34, 0.26, 0.22], { rotZ: 0.78, rotY: 0.5, spec: 0.52 });
    hedgehogs.addBox(hx, 0.22, hz, 0.36, 0.045, 0.045, [0.34, 0.26, 0.22], { rotZ: -0.78, rotY: -0.5, spec: 0.52 });
    hedgehogs.addBox(hx, 0.22, hz, 0.045, 0.045, 0.36, [0.34, 0.26, 0.22], { rotX: 0.78, spec: 0.52 });
  }

  // Sector 1: Perimeter coiled barbed wire apron
  const wire = new MeshBuilder3D();
  for (const [wx, wz] of [[0.52, -0.68], [0.16, -0.78], [0.52, 0.68], [0.16, 0.78]]) {
    wire.addCylinder(wx, 0.16, wz, 0.12, 0.12, 0.04, 'x', 8, [0.54, 0.56, 0.58], { spec: 0.7, noCaps: true });
  }

  // Sector 2: Roof camouflage net & stacked roof sandbags
  const roofCamo = new MeshBuilder3D();
  roofCamo.addBox(0, 0.80, 0, 1.06, 0.04, 1.02, CAMO_NET, { spec: 0.06, heat: 0.10 });
  roofCamo.addSandbagRow(0.32, 0.78, -0.36, 0.32, 0.36, 4, 1, SANDBAG, 0.058);

  // Sector 3: Rear armored blast hatch & stacked ammo crates
  const rearEntry = new MeshBuilder3D();
  rearEntry.addBox(-0.68, 0.36, 0.0, 0.10, 0.38, 0.32, DARK_METAL, { spec: 0.52 });
  addAmmoCrate(rearEntry, -0.80, 0.06, -0.24, 0.2);
  addAmmoCrate(rearEntry, -0.80, 0.06,  0.24, -0.2);

  return new UnitRig3D('for', [
    new RigNode3D('hull', hull),
    new RigNode3D('dot_mg', mg, { parent: 'hull', pivot: [0.58, 0.52, 0], animRole: 'barrel' }),
    new RigNode3D('czech_hedgehogs', hedgehogs, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('wire_apron', wire, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('roof_camo', roofCamo, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_entry', rearEntry, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.78, 0.22, 0.0], [0.34, 0.18, -0.72], [0.0, 0.82, 0.0], [-0.74, 0.28, 0.0]],
    boundsRadius: 1.32,
    camDist: 4.1,
    camHeight: 1.8
  });
}

export function registerInfantryFortMeshes3D() {
  registerUnitRigBuilder('inf', buildInfantryRig);
  registerUnitRigBuilder('ass', buildAssaultRig);
  registerUnitRigBuilder('par', buildParatrooperRig);
  registerUnitRigBuilder('eng', buildEngineerRig);
  registerUnitRigBuilder('atg', buildAtgmRig);
  registerUnitRigBuilder('mor', buildMortarRig);
  registerUnitRigBuilder('hq_bunker', buildHqBunkerRig);
  registerUnitRigBuilder('for', buildFortificationRig);
}

// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Infantry Squads,
// Weapon Crews & Fortifications (inf, ass, par, eng, atg, mor, hq_bunker, for).
// Every squad is a sculpted miniature diorama with volumetric soldiers,
// sandbags, Hesco gabions, weapon rigs, ammo crates & 4-sector destruction.
// ═══════════════════════════════════════════════════════════════════════════

import { COMPACT_SOLDIER_METRICS, MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.12, 0.13, 0.15];
const GUN_STEEL = [0.20, 0.22, 0.24];
const SANDBAG = [0.40, 0.36, 0.28];
const HESCO = [0.38, 0.34, 0.27];
const EARTH_DARK = [0.21, 0.17, 0.12];
const LOG_WOOD = [0.29, 0.21, 0.13];
const CONCRETE = [0.42, 0.42, 0.41];
const CONCRETE_DARK = [0.28, 0.28, 0.28];
const CRATE_GREEN = [0.21, 0.26, 0.18];
const CAMO_NET = [0.21, 0.26, 0.17];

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

/**
 * Build a complete 8-node compact low-poly articulated soldier hierarchy:
 *   pelvis (root at y=0) -> torso+plate+helmet -> arm_r (+tucked weapon) / arm_l (+optional compact shield)
 *   pelvis -> leg_l (thigh) -> shin_l (kneepad+shin+boot at y=0)
 *   pelvis -> leg_r (thigh) -> shin_r (kneepad+shin+boot at y=0)
 */
function appendArticulatedSoldierNodes(nodesOut, name, pal, spec, idx) {
  const s = spec.scale ?? 1.0;
  const hipY = COMPACT_SOLDIER_METRICS.hipY * s;
  const shRelY = COMPACT_SOLDIER_METRICS.shRelY * s;
  const thighLen = COMPACT_SOLDIER_METRICS.thighLen * s;
  const shZ = COMPACT_SOLDIER_METRICS.shoulderHalfZ * s;
  const hipZ = 0.038 * s;

  const pelvisMb = new MeshBuilder3D();
  pelvisMb.addSoldierPelvis3D(pal, { scale: s });

  const torsoMb = new MeshBuilder3D();
  torsoMb.addSoldierTorso3D(pal, { scale: s, assaultBackpack: Boolean(spec.assaultBackpack) });

  const armRMb = new MeshBuilder3D();
  armRMb.addSoldierArm3D('right', pal, { scale: s, weapon: spec.w || 'rifle' });

  const armLMb = new MeshBuilder3D();
  armLMb.addSoldierArm3D('left', pal, { scale: s, weapon: spec.w || 'rifle', ballisticShield: Boolean(spec.ballisticShield) });

  const thighLMb = new MeshBuilder3D();
  thighLMb.addSoldierThigh3D(pal, { scale: s });
  const shinLMb = new MeshBuilder3D();
  shinLMb.addSoldierShinBoot3D(pal, { scale: s });

  const thighRMb = new MeshBuilder3D();
  thighRMb.addSoldierThigh3D(pal, { scale: s });
  const shinRMb = new MeshBuilder3D();
  shinRMb.addSoldierShinBoot3D(pal, { scale: s });

  const common = { minHpRatio: spec.hp ?? -1, soldierIdx: idx, basePose: spec.pose || 'stand' };
  nodesOut.push(new RigNode3D(name, pelvisMb, {
    parent: 'hull',
    pivot: [spec.x, 0.0, spec.z],
    baseRot: [0, spec.rot || 0, 0],
    animRole: spec.isShield ? 'shield_wedge' : 'squad_soldier',
    colShift: spec.col || null,
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_torso`, torsoMb, {
    parent: name,
    pivot: [0, hipY, 0],
    animRole: 'soldier_torso',
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_arm_r`, armRMb, {
    parent: `${name}_torso`,
    pivot: [-0.008 * s, shRelY - 0.006 * s, shZ],
    animRole: 'soldier_arm_r',
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_arm_l`, armLMb, {
    parent: `${name}_torso`,
    pivot: [0.008 * s, shRelY - 0.006 * s, -shZ],
    animRole: 'soldier_arm_l',
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_leg_l`, thighLMb, {
    parent: name,
    pivot: [0, hipY, -hipZ],
    animRole: 'soldier_leg_l',
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_shin_l`, shinLMb, {
    parent: `${name}_leg_l`,
    pivot: [0.010 * s, -thighLen, 0],
    animRole: 'soldier_shin_l',
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_leg_r`, thighRMb, {
    parent: name,
    pivot: [0, hipY, hipZ],
    animRole: 'soldier_leg_r',
    ...common
  }));
  nodesOut.push(new RigNode3D(`${name}_shin_r`, shinRMb, {
    parent: `${name}_leg_r`,
    pivot: [0.010 * s, -thighLen, 0],
    animRole: 'soldier_shin_r',
    ...common
  }));
}

// ── 1. Motorized / Line Infantry Squad (`inf`) ────────────────────────────
// Compact 5-soldier low-poly articulated squad inside cell cylinder (radius <= 0.28u).

function buildInfantryRig(pal) {
  const hull = new MeshBuilder3D();
  const lightBag = [0.44, 0.40, 0.31];
  // Compact low tactical stake marker tucked inside cell
  hull.addCylinder(-0.38, 0.14, -0.28, 0.009, 0.009, 0.28, 'y', 5, LOG_WOOD);
  hull.addBox(-0.33, 0.24, -0.28, 0.10, 0.06, 0.016, pal.iff, { heat: 0.20 });

  const specs = [
    { name: 'soldier_1', x:  0.24, z: -0.08, rot:  0.04, pose: 'stand',          w: 'rifle', hp: 0.00, col: [ 0.20,  0.08] },
    { name: 'soldier_2', x:  0.16, z:  0.20, rot: -0.06, pose: 'crouch_flank_r', w: 'lmg',   hp: 0.20, col: [ 0.06, -0.20] },
    { name: 'soldier_3', x: -0.04, z: -0.22, rot:  0.05, pose: 'crouch_flank_l', w: 'rifle', hp: 0.40, col: [ 0.00,  0.22], assaultBackpack: true },
    { name: 'soldier_4', x: -0.22, z:  0.18, rot: -0.08, pose: 'kneel',          w: 'lmg',   hp: 0.60, col: [-0.12, -0.18] },
    { name: 'soldier_5', x: -0.26, z: -0.10, rot:  0.06, pose: 'rpg_shoulder',   w: 'rpg',   hp: 0.80, col: [-0.18,  0.10] }
  ];
  const soldierNodes = [];
  specs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(soldierNodes, sp.name, pal, sp, idx);
  });

  // Sector 0: Compact semicircular low sandbag arc tucked cleanly inside cell (radius <= 0.46u)
  const frontBags = new MeshBuilder3D();
  frontBags.addSandbagRow(0.28, 0.0, -0.42, 0.44, -0.14, 3, 2, lightBag, 0.044);
  frontBags.addSandbagRow(0.44, 0.0, -0.14, 0.44,  0.14, 3, 2, lightBag, 0.044);
  frontBags.addSandbagRow(0.44, 0.0,  0.14, 0.28,  0.42, 3, 2, lightBag, 0.044);

  // Sector 1: Compact stacked ammo crates inside cell
  const flankCover = new MeshBuilder3D();
  addAmmoCrate(flankCover, -0.14, 0.0, -0.34, 0.22);
  addAmmoCrate(flankCover, -0.18, 0.0,  0.30, -0.26);

  // Sector 2: Compact field comms post
  const overhead = new MeshBuilder3D();
  overhead.addCylinder(-0.24, 0.24, -0.06, 0.006, 0.007, 0.44, 'y', 5, [0.36, 0.38, 0.40]);

  // Sector 3: Compact rear water jerrycan
  const rearGear = new MeshBuilder3D();
  rearGear.addBeveledBox(-0.34, 0.08, -0.08, 0.11, 0.16, 0.08, [0.18, 0.24, 0.28], 0.012);

  return new UnitRig3D('inf', [
    new RigNode3D('hull', hull),
    ...soldierNodes,
    new RigNode3D('front_sandbags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('flank_hesco', flankCover, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_comms', overhead, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_supply', rearGear, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.42, 0.14, 0.0], [-0.16, 0.12, -0.32], [-0.24, 0.32, -0.06], [-0.34, 0.12, 0.0]],
    boundsRadius: 0.72,
    camDist: 3.4,
    camHeight: 1.5
  });
}

// ── 2. Storm / Assault Infantry Squad (`ass`) ─────────────────────────────
// Stage 4A: 4-soldier staggered wedge strictly inside its tile (2 kneeling front + 2 semi-crouched standing rear).

function buildAssaultRig(pal) {
  const hull = new MeshBuilder3D();
  // Dark graphite / matte tactical olive assault palette (isMatteGear = 1.0, unitYellowTintCount = 0!)
  const darkPal = {
    ...pal,
    uniform: [0.125, 0.138, 0.142],
    helmet: [0.084, 0.092, 0.098]
  };

  // Stage 5.4: Staggered 4-soldier assault wedge strictly inside [-0.95, +0.95] tile bounds with 4 distinct baked combat stances:
  //   0) Point vanguard: low one-knee firing stance (AK-12 rifle)
  //   1) Right flanker: low combat half-crouch, wide-set legs, forward lean (LMG shouldered)
  //   2) Left flanker: low combat half-crouch, wide-set legs, forward lean (AK rifle + assault backpack)
  //   3) Anti-armor rear: braced RPG-7 shoulder launcher stance (PG-7V warhead + flared venturi)
  const stormSpecs = [
    { name: 'assault_wedge', x:  0.30, z: -0.18, rot:  0.00, pose: 'kneel',          w: 'rifle', scale: 1.02, hp: -1,   col: [ 0.24,  0.04], role: 'vanguard_ak' },
    { name: 'storm_2',       x:  0.16, z:  0.28, rot:  0.00, pose: 'crouch_flank_r', w: 'lmg',   scale: 1.01, hp: 0.25, col: [ 0.08, -0.18], role: 'mg_gunner' },
    { name: 'storm_3',       x: -0.20, z: -0.32, rot:  0.00, pose: 'crouch_flank_l', w: 'rifle', scale: 1.00, hp: 0.50, col: [-0.08,  0.18], role: 'rifleman_pack', assaultBackpack: true },
    { name: 'storm_4',       x: -0.28, z:  0.12, rot:  0.00, pose: 'rpg_shoulder',   w: 'rpg',   scale: 1.00, hp: 0.75, col: [-0.24, -0.06], role: 'rpg_grenadier' }
  ];
  const stormNodes = [];
  stormSpecs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(stormNodes, sp.name, darkPal, sp, idx);
  });

  // Compact low tactical pouch tucked cleanly inside center-rear of cell (flush at y = 0.0, 0 floating!)
  const breachKit = new MeshBuilder3D();
  breachKit.addBox(-0.02, 0.038, 0.02, 0.12, 0.076, 0.10, [0.18, 0.17, 0.14], { spec: 0.06, heat: 0.16 });

  return new UnitRig3D('ass', [
    new RigNode3D('hull', hull),
    ...stormNodes,
    new RigNode3D('breach_kit', breachKit, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.30, 0.24, -0.18], [0.18, 0.24, 0.28], [-0.18, 0.28, -0.34], [-0.28, 0.28, 0.10]],
    boundsRadius: 0.68,
    camDist: 3.3,
    camHeight: 1.45,
    squadFormation: stormSpecs.map((sp) => ({
      name: sp.name,
      role: sp.role,
      x: sp.x,
      z: sp.z,
      pose: sp.pose,
      weapon: sp.w,
      assaultBackpack: Boolean(sp.assaultBackpack)
    })),
    distinctSquadStancesCount: new Set(stormSpecs.map((sp) => sp.pose)).size,
    squadHasRpgCarrier: stormSpecs.some((sp) => sp.w === 'rpg')
  });
}

// ── 3. Airborne Paratroopers (`par`) ──────────────────────────────────────

function buildParatrooperRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addSlopedEarthBerm(0.0, 0.0, 0.0, 0.34, 0.56, 0.08, -Math.PI * 0.45, Math.PI * 0.45, 10, EARTH_DARK);

  const parSpecs = [
    { name: 'par_1', x:  0.22, z: -0.16, rot:  0.06, pose: 'kneel', w: 'rifle', scale: 0.99, hp: 0.00 },
    { name: 'par_2', x:  0.18, z:  0.18, rot: -0.06, pose: 'kneel', w: 'lmg',   scale: 0.99, hp: 0.25 },
    { name: 'par_3', x: -0.20, z:  0.18, rot: -0.08, pose: 'stand', w: 'rifle', scale: 0.98, hp: 0.50 },
    { name: 'par_4', x: -0.22, z: -0.16, rot:  0.08, pose: 'kneel', w: 'rifle', scale: 0.98, hp: 0.75 }
  ];
  const parNodes = [];
  parSpecs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(parNodes, sp.name, pal, sp, idx);
  });

  // Sector 0: Compact front sandbag cover
  const frontCover = new MeshBuilder3D();
  frontCover.addSandbagRow(0.40, 0.0, -0.32, 0.42, 0.32, 4, 2, SANDBAG, 0.044);

  // Sector 1: Compact Airdrop Supply Crate
  const dropPallet = new MeshBuilder3D();
  dropPallet.addBox(-0.04, 0.025, 0.0, 0.34, 0.04, 0.32, [0.46, 0.48, 0.50], { spec: 0.44 });
  dropPallet.addBeveledBox(-0.04, 0.14, 0.0, 0.28, 0.18, 0.26, [0.22, 0.27, 0.19], 0.015);
  dropPallet.addCylinder(-0.04, 0.25, 0.0, 0.026, 0.030, 0.04, 'y', 6, pal.iff, { spec: 0.5, heat: 0.64 });

  // Sector 2: Collapsed parachute silk
  const chute = new MeshBuilder3D();
  chute.addDrapedCloth(-0.36, 0.12, 0.02, 0.42, 0.48, 5, 5, -0.10, 0.06, [0.56, 0.54, 0.48]);

  // Sector 3: Compact AT tube & satcom case
  const rearKit = new MeshBuilder3D();
  rearKit.addCylinder(-0.32, 0.07, -0.26, 0.024, 0.024, 0.38, 'x', 6, [0.24, 0.28, 0.19], { rotY: 0.35 });
  rearKit.addBeveledBox(-0.28, 0.05, 0.30, 0.16, 0.10, 0.14, DARK_METAL, 0.012, { heat: 0.44 });

  return new UnitRig3D('par', [
    new RigNode3D('hull', hull),
    ...parNodes,
    new RigNode3D('front_bags', frontCover, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('airdrop_pallet', dropPallet, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('parachute_canopy', chute, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('airborne_at', rearKit, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.42, 0.14, 0.0], [-0.04, 0.18, 0.0], [-0.36, 0.14, 0.02], [-0.30, 0.10, -0.24]],
    boundsRadius: 0.74,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 4. Combat Engineers / Sappers (`eng`) ─────────────────────────────────

function buildEngineerRig(pal) {
  const hull = new MeshBuilder3D();
  hull.addSlopedEarthBerm(-0.16, 0.0, -0.08, 0.28, 0.52, 0.08, Math.PI * 0.65, Math.PI * 1.45, 8, EARTH_DARK);

  const engSpecs = [
    { name: 'eng_1', x:  0.20, z:  0.00, rot:  0.04, pose: 'stand', w: 'detector', scale: 1.00, hp: 0.00 },
    { name: 'eng_2', x: -0.16, z:  0.20, rot: -0.08, pose: 'kneel', w: 'none',     scale: 0.98, hp: 0.35 },
    { name: 'eng_3', x: -0.20, z: -0.18, rot:  0.08, pose: 'kneel', w: 'rifle',    scale: 0.98, hp: 0.65 }
  ];
  const engNodes = [];
  engSpecs.forEach((sp, idx) => {
    appendArticulatedSoldierNodes(engNodes, sp.name, pal, sp, idx);
  });

  // Low faction warning pennant
  hull.addCylinder(-0.38, 0.16, 0.30, 0.009, 0.009, 0.32, 'y', 5, LOG_WOOD);
  hull.addBox(-0.33, 0.28, 0.30, 0.10, 0.07, 0.016, pal.iff, { heat: 0.20 });

  // Sector 0: Concertina Barbed-Wire Coils tucked cleanly inside cell
  const wire = new MeshBuilder3D();
  for (let i = -0.32; i <= 0.32; i += 0.16) {
    wire.addCylinder(0.44, 0.12, i, 0.11, 0.11, 0.030, 'z', 8, [0.44, 0.46, 0.48], { spec: 0.58, noCaps: true });
  }
  for (const wz of [-0.34, 0.0, 0.34]) {
    wire.addCylinder(0.44, 0.13, wz, 0.013, 0.015, 0.26, 'y', 5, LOG_WOOD);
  }

  // Sector 1: Stacked round TM-62 Anti-Tank Mines
  const mines = new MeshBuilder3D();
  for (const [mx, my, mz] of [[0.10, 0.025, 0.32], [0.10, 0.075, 0.32], [0.24, 0.025, 0.30], [0.02, 0.025, -0.34]]) {
    mines.addCylinder(mx, my, mz, 0.075, 0.080, 0.04, 'y', 8, [0.20, 0.25, 0.18], { spec: 0.28 });
    mines.addCylinder(mx, my + 0.024, mz, 0.026, 0.026, 0.012, 'y', 6, [0.60, 0.19, 0.16], { spec: 0.36 });
  }

  // Sector 2: Dual compact Hesco Gabions
  const gabions = new MeshBuilder3D();
  addHescoGabion(gabions, -0.34, 0.0, -0.26, 0.26, 0.26, 0.26, 0.16);
  addHescoGabion(gabions, -0.38, 0.0,  0.04, 0.26, 0.26, 0.26, -0.05);

  // Sector 3: Detonation Cable Spool Drum + Explosives Crate
  const spool = new MeshBuilder3D();
  addAmmoCrate(spool, -0.18, 0.0, 0.36, -0.15, [0.34, 0.27, 0.15]);
  spool.addCylinder(-0.34, 0.11, 0.26, 0.082, 0.082, 0.12, 'x', 8, [0.70, 0.56, 0.18], { spec: 0.36 });

  return new UnitRig3D('eng', [
    new RigNode3D('hull', hull),
    ...engNodes,
    new RigNode3D('barbed_wire', wire, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('at_mines', mines, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('hesco_wall', gabions, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('demo_spool', spool, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.44, 0.14, 0.0], [0.16, 0.10, 0.32], [-0.36, 0.18, -0.12], [-0.32, 0.12, 0.28]],
    boundsRadius: 0.74,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 5. Anti-Tank Guided Missile Crew (`atg`) ──────────────────────────────

function buildAtgmRig(pal) {
  const hull = new MeshBuilder3D();
  // Sloped earthen ambush berm feathered naturally into soil (ZERO flat plinth!)
  hull.addSlopedEarthBerm(0.08, 0.0, 0.0, 0.44, 0.86, 0.16, -Math.PI * 0.58, Math.PI * 0.58, 12, EARTH_DARK);

  // 2-man ATGM crew: kneeling operator at launch sight + shoulder-aiming assistant spotter!
  hull.addSoldier3D(-0.22, 0.0,  0.22, -0.18, pal, { scale: 0.98, pose: 'kneel', weapon: 'none' });
  hull.addSoldier3D(-0.18, 0.0, -0.28,  0.14, pal, { scale: 0.96, pose: 'atgm',  weapon: 'atgm' });
  hull.addBox(-0.54, 0.15, 0.36, 0.036, 0.10, 0.20, pal.iff, { heat: 0.22 });

  // Rotating ATGM Tripod + Launch Tube + Thermal CLU Sight (`turret` animRole!)
  const launcher = new MeshBuilder3D();
  for (const [lx, lz, rx, rz] of [[0.14, 0.0, 0, 0.42], [-0.10, 0.14, -0.38, -0.22], [-0.10, -0.14, 0.38, -0.22]]) {
    launcher.addCylinder(lx, -0.22, lz, 0.015, 0.017, 0.48, 'y', 6, DARK_METAL, { rotX: rx, rotZ: rz, spec: 0.55 });
  }
  launcher.addCylinder(0, -0.02, 0, 0.052, 0.062, 0.14, 'y', 8, GUN_STEEL, { spec: 0.5 });
  launcher.addCylinder(0.06, 0.10, 0, 0.064, 0.064, 0.98, 'x', 10, [0.23, 0.30, 0.20], { spec: 0.34, heat: 0.42 });
  launcher.addCylinder(0.55, 0.10, 0, 0.078, 0.068, 0.08, 'x', 10, [0.15, 0.17, 0.15], { heat: 0.65 });
  launcher.addCylinder(-0.44, 0.10, 0, 0.074, 0.080, 0.09, 'x', 10, [0.20, 0.18, 0.16], { heat: 0.55 });
  launcher.addBeveledBox(0.08, 0.12, 0.12, 0.23, 0.13, 0.11, [0.16, 0.18, 0.20], 0.014, { spec: 0.48, heat: 0.58 });
  launcher.addCylinder(0.20, 0.12, 0.12, 0.034, 0.034, 0.04, 'x', 8, [0.16, 0.58, 0.76], { spec: 0.90, heat: 0.52 });

  // Sector 0: Curved low rounded sandbag ambush parapet
  const frontBags = new MeshBuilder3D();
  frontBags.addSandbagRow(0.46, 0.0, -0.46, 0.58, 0.0, 4, 2, SANDBAG, 0.056);
  frontBags.addSandbagRow(0.58, 0.0,  0.0, 0.46, 0.46, 4, 2, SANDBAG, 0.056);

  // Sector 1: Rack of 3 Spare ATGM Missile Canisters
  const spares = new MeshBuilder3D();
  spares.addBox(-0.42, 0.04, -0.34, 0.72, 0.05, 0.32, LOG_WOOD);
  for (let i = 0; i < 3; i++) {
    spares.addCylinder(-0.42, 0.12, -0.44 + i * 0.10, 0.044, 0.044, 0.74, 'x', 8, [0.22, 0.29, 0.19], { rotY: 0.15, spec: 0.34 });
    spares.addCylinder(-0.04, 0.12, -0.44 + i * 0.10, 0.048, 0.048, 0.05, 'x', 8, [0.72, 0.54, 0.16], { rotY: 0.15 });
  }

  // Sector 2: Draped sagging camouflage scrim net with ragged edges!
  const camo = new MeshBuilder3D();
  camo.addCylinder(-0.48, 0.33, -0.44, 0.013, 0.013, 0.66, 'y', 5, LOG_WOOD);
  camo.addCylinder(-0.48, 0.33,  0.42, 0.013, 0.013, 0.66, 'y', 5, LOG_WOOD);
  camo.addDrapedCloth(-0.32, 0.64, -0.02, 0.64, 0.96, 5, 6, 0.085, 0.065, CAMO_NET, { tiltZ: 0.10 });

  // Sector 3: Remote Stugna-style Control Console Briefcase
  const consoleBox = new MeshBuilder3D();
  consoleBox.addBeveledBox(-0.48, 0.07, 0.20, 0.24, 0.13, 0.26, DARK_METAL, 0.014, { heat: 0.62 });
  consoleBox.addBox(-0.36, 0.18, 0.20, 0.02, 0.13, 0.20, [0.14, 0.56, 0.68], { rotZ: 0.22, spec: 0.80, heat: 0.72 });

  return new UnitRig3D('atg', [
    new RigNode3D('hull', hull),
    new RigNode3D('atgm_launcher', launcher, { parent: 'hull', pivot: [0.14, 0.39, 0], animRole: 'turret' }),
    new RigNode3D('front_bags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('spare_missiles', spares, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_net', camo, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('remote_console', consoleBox, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.54, 0.14, 0.0], [-0.40, 0.14, -0.34], [-0.30, 0.64, 0.0], [-0.46, 0.14, 0.20]],
    boundsRadius: 1.08,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 6. 82mm / 120mm Mortar Pit (`mor`) ────────────────────────────────────
// Stage 4A: Grounded low-poly enemy mortar crew — forward sandbag semicircle,
// 65° elevated mortar tube on baseplate + bipod, wooden/olive mortar shell crate & 2 working crewmen.

function buildMortarRig(pal) {
  const hull = new MeshBuilder3D();
  // Low feathered earthen firing depression grounded flush at y = 0.0 (0 floating!)
  hull.addSlopedEarthBerm(0.0, 0.0, 0.0, 0.44, 0.76, 0.11, -Math.PI * 0.55, Math.PI * 0.55, 10, EARTH_DARK);

  // Articulated stamped-steel mortar baseplate seated strictly flush at y = 0.0 (bottom = 0.000!)
  const baseplateMb = new MeshBuilder3D();
  baseplateMb.addCylinder(0.0, 0.0, 0, 0.21, 0.24, 0.044, 'y', 8, GUN_STEEL, { spec: 0.34, heat: 0.24 });
  baseplateMb.addBox(0.0, 0.026, 0.0, 0.12, 0.024, 0.12, DARK_METAL, { spec: 0.38 });

  // Stage 5.4: 2-man mortar crew BOTH in low combat crouch / kneel beside baseplate & mortar tube (no standing post!)
  const mortarCrewPal = {
    ...pal,
    uniform: [0.162, 0.154, 0.148],
    helmet: [0.092, 0.098, 0.096]
  };
  const gloveCol = [0.064, 0.066, 0.066];
  const loaderMb = new MeshBuilder3D();
  loaderMb.addSoldier3D(0.0, 0.0, 0.0, 0.0, mortarCrewPal, { scale: 0.98, pose: 'crouch_low', weapon: 'none', skipArms: true });
  const loaderArmsMb = new MeshBuilder3D();
  loaderArmsMb.addEllipticalFrustum(0.14, 0.07, -0.036, 0.015, 0.015, 0.0, 0.0, -0.072, 0.020, 0.019, 0, 4, mortarCrewPal.uniform, { noCaps: true, spec: 0.04, heat: 0.72 });
  loaderArmsMb.addEllipticalFrustum(0.14, 0.07,  0.036, 0.015, 0.015, 0.0, 0.0,  0.072, 0.020, 0.019, 0, 4, mortarCrewPal.uniform, { noCaps: true, spec: 0.04, heat: 0.72 });
  loaderArmsMb.addBox(0.15, 0.074, -0.034, 0.024, 0.022, 0.022, gloveCol, { noTop: true, noBottom: true, spec: 0.06 });
  loaderArmsMb.addBox(0.15, 0.074,  0.034, 0.024, 0.022, 0.022, gloveCol, { noTop: true, noBottom: true, spec: 0.06 });

  const handShellMb = new MeshBuilder3D();
  const handShellProf = [
    [-0.12, 0.013], [-0.07, 0.016], [-0.01, 0.032], [0.06, 0.030], [0.10, 0.014], [0.13, 0.005, [0.68, 0.56, 0.20]]
  ];
  handShellMb.addLathe(0.0, 0.0, 0.0, handShellProf, 'y', 7, [0.24, 0.28, 0.22], { spec: 0.36, heat: 0.45 });
  for (let f = 0; f < 4; f++) {
    const fa = (f / 4) * Math.PI * 2;
    handShellMb.addBox(Math.cos(fa) * 0.020, -0.10, Math.sin(fa) * 0.020, 0.024, 0.042, 0.006, DARK_METAL, { rotY: -fa });
  }

  // Kneeling gunner (наводчик) beside the sight/bipod, flush at y = 0.0
  hull.addSoldier3D(-0.24, 0.0, -0.28, 0.52, mortarCrewPal, { scale: 0.96, pose: 'kneel', weapon: 'none' });
  hull.addBox(-0.48, 0.14, -0.34, 0.032, 0.08, 0.16, pal.iff, { heat: 0.20 });

  // Turret node: grounded steel bipod legs planted strictly at y = 0.0 meeting the 65° tube cradle!
  const bipod = new MeshBuilder3D();
  // Tube elevated at 65° (1.1345 rad): at L=0.52 from [0, 0.03, 0] -> (x=0.22, y=0.50)
  bipod.addSmoothCapsule([0.34, 0.0,  0.19], [0.22, 0.50,  0.03], 0.015, 0.013, 5, DARK_METAL, { spec: 0.44 });
  bipod.addSmoothCapsule([0.34, 0.0, -0.19], [0.22, 0.50, -0.03], 0.015, 0.013, 5, DARK_METAL, { spec: 0.44 });
  // Bipod ground spades seated strictly at y = 0.0
  bipod.addBox(0.34, 0.012,  0.19, 0.06, 0.024, 0.06, GUN_STEEL, { spec: 0.38 });
  bipod.addBox(0.34, 0.012, -0.19, 0.06, 0.024, 0.06, GUN_STEEL, { spec: 0.38 });
  // Cross-brace, elevating screw & optical collimator sight
  bipod.addSmoothCapsule([0.31, 0.16, -0.14], [0.31, 0.16, 0.14], 0.009, 0.009, 4, GUN_STEEL, { spec: 0.44 });
  bipod.addBox(0.22, 0.50, 0.0, 0.085, 0.075, 0.16, GUN_STEEL, { spec: 0.44 });
  bipod.addBox(0.20, 0.54, -0.10, 0.055, 0.055, 0.055, DARK_METAL, { spec: 0.48 });

  // Barrel node: High-angle 82mm mortar tube elevated at ~65° (1.1345 rad) with muzzle collar & breech ball!
  const MORTAR_ELEV_RAD = 1.1345; // 65.0 degrees
  const tube = new MeshBuilder3D();
  tube.addCylinder(0.42, 0.0, 0, 0.048, 0.056, 0.92, 'x', 8, [0.18, 0.21, 0.19], { spec: 0.44, heat: 0.84 });
  tube.addCylinder(0.88, 0.0, 0, 0.064, 0.060, 0.075, 'x', 8, DARK_METAL, { spec: 0.52, heat: 0.92 });
  tube.addCylinder(-0.04, 0.0, 0, 0.066, 0.054, 0.10, 'x', 8, GUN_STEEL, { heat: 0.72 });

  // Sector 0: Forward semicircle sandbag revetment seated strictly flush at y = 0.0 (0 floating!)
  const revetment = new MeshBuilder3D();
  revetment.addSandbagRow(0.18, 0.0, -0.60, 0.54, -0.34, 3, 2, SANDBAG, 0.056);
  revetment.addSandbagRow(0.54, 0.0, -0.34, 0.62,  0.00, 3, 2, SANDBAG, 0.056);
  revetment.addSandbagRow(0.62, 0.0,  0.00, 0.54,  0.34, 3, 2, SANDBAG, 0.056);
  revetment.addSandbagRow(0.54, 0.0,  0.34, 0.18,  0.60, 3, 2, SANDBAG, 0.056);

  // Sector 1: Aiming stakes seated strictly at y = 0.0
  const stakes = new MeshBuilder3D();
  for (const [sx, sz] of [[0.42, -0.56], [0.42, 0.56]]) {
    stakes.addCylinder(sx, 0.28, sz, 0.011, 0.011, 0.56, 'y', 5, [0.70, 0.22, 0.18]);
    stakes.addCylinder(sx, 0.38, sz, 0.013, 0.013, 0.13, 'y', 5, [0.78, 0.78, 0.76]);
  }

  // Sector 2: Wooden/olive mortar-ammo crate flush on ground (y = 0.0) + finned 82mm mortar rounds!
  const shells = new MeshBuilder3D();
  addAmmoCrate(shells, -0.36, 0.0, 0.42, 0.24, [0.27, 0.24, 0.15]);
  addAmmoCrate(shells, -0.46, 0.0, 0.10, -0.14, CRATE_GREEN);
  const mortarShellProf = [
    [-0.10, 0.013], [-0.06, 0.015], [-0.01, 0.030], [0.05, 0.028], [0.09, 0.013], [0.115, 0.004, [0.70, 0.58, 0.20]]
  ];
  for (let i = 0; i < 3; i++) {
    shells.addLathe(-0.34, 0.15, 0.02 + i * 0.075, mortarShellProf, 'y', 7, [0.26, 0.30, 0.24], { spec: 0.38 });
  }

  // Sector 3: Low rear sandbag flank flush at y = 0.0
  const rearWall = new MeshBuilder3D();
  rearWall.addSandbagRow(-0.56, 0.0, -0.34, -0.56, 0.32, 4, 1, SANDBAG, 0.052);

  return new UnitRig3D('mor', [
    new RigNode3D('hull', hull),
    new RigNode3D('mortar_baseplate', baseplateMb, { parent: 'hull', pivot: [0.02, 0.022, 0], animRole: 'mortar_baseplate' }),
    new RigNode3D('mortar_loader', loaderMb, { parent: 'hull', pivot: [-0.14, 0.0, 0.26], baseRot: [0, -0.52, 0], animRole: 'mortar_loader' }),
    new RigNode3D('mortar_arms', loaderArmsMb, { parent: 'mortar_loader', pivot: [0.03, 0.30, 0.0], animRole: 'mortar_arms' }),
    new RigNode3D('mortar_bomb_hand', handShellMb, { parent: 'mortar_loader', pivot: [0.16, 0.37, 0.0], baseRot: [0, 0, -0.45], animRole: 'mortar_bomb_hand' }),
    new RigNode3D('mortar_bipod', bipod, { parent: 'hull', pivot: [0.02, 0.0, 0], animRole: 'turret' }),
    new RigNode3D('mortar_tube', tube, { parent: 'mortar_bipod', pivot: [0, 0.04, 0], baseRot: [0, 0, MORTAR_ELEV_RAD], animRole: 'barrel' }),
    new RigNode3D('front_revetment', revetment, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('aiming_stakes', stakes, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('mortar_shells', shells, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_revetment', rearWall, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.56, 0.16, 0.0], [0.42, 0.28, -0.54], [-0.38, 0.14, 0.28], [-0.56, 0.10, 0.0]],
    boundsRadius: 0.92,
    camDist: 3.5,
    camHeight: 1.6,
    mortarMeshReady: true,
    mortarTubeAngleDeg: 65.0,
    mortarCrewCrouching: true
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

  // Sector 2: Draped sagging roof camouflage net with ragged edges & stacked rounded roof sandbags
  const roofCamo = new MeshBuilder3D();
  roofCamo.addDrapedCloth(0, 0.80, 0, 1.18, 1.12, 5, 5, 0.04, 0.07, CAMO_NET);
  roofCamo.addSandbagRow(0.32, 0.78, -0.36, 0.32, 0.36, 4, 1, SANDBAG, 0.054);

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

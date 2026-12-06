// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Infantry Squads,
// Weapon Crews & Fortifications (inf, ass, par, eng, atg, mor, hq_bunker, for).
// Every squad is a sculpted miniature diorama with volumetric soldiers,
// sandbags, Hesco gabions, weapon rigs, ammo crates & 4-sector destruction.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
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

// ── 1. Motorized / Line Infantry Squad (`inf`) ────────────────────────────
// Wide semicircular defensive arc behind light sandbags; splits soldiers into
// two animated overwatch pairs (`squad_pair_a`, `squad_pair_b`) for crouched bounding!

function buildInfantryRig(pal) {
  const hull = new MeshBuilder3D();
  const lightBag = [0.54, 0.48, 0.36];
  // Low tactical stake marker on rear flank (ZERO heavy square plinth!)
  hull.addCylinder(-0.52, 0.18, -0.38, 0.011, 0.011, 0.38, 'y', 5, LOG_WOOD);
  hull.addBox(-0.45, 0.32, -0.38, 0.14, 0.08, 0.020, pal.iff, { heat: 0.22 });

  // Helper: articulated running leg mesh rooted at hip [0,0,0] so legs swing in anti-phase during sprint!
  const buildRunningLeg = (palIn, scaleIn = 0.99) => {
    const legMb = new MeshBuilder3D();
    const uni = palIn.uniform || palIn.hull;
    const pants = shadeCol([uni[0] * 0.92, Math.min(1, uni[1] * 0.96), uni[2] * 0.88], 0.80);
    const kneeCol = [0.10, 0.105, 0.095];
    const bootCol = [0.075, 0.070, 0.065];
    legMb.addSmoothCapsule([0.0, 0.0, 0.0], [0.03 * scaleIn, -0.14 * scaleIn, 0.0], 0.044 * scaleIn, 0.035 * scaleIn, 6, pants, { spec: 0.03, heat: 0.66 });
    legMb.addSmoothEllipsoid(0.035 * scaleIn, -0.14 * scaleIn, 0.0, 0.032 * scaleIn, 0.032 * scaleIn, 0.032 * scaleIn, kneeCol, { rings: 4, segs: 6, spec: 0.07 });
    legMb.addSmoothCapsule([0.03 * scaleIn, -0.14 * scaleIn, 0.0], [-0.01 * scaleIn, -0.275 * scaleIn, 0.0], 0.034 * scaleIn, 0.026 * scaleIn, 6, pants, { spec: 0.03, heat: 0.62 });
    legMb.addSmoothEllipsoid(0.022 * scaleIn, -0.285 * scaleIn, 0.0, 0.052 * scaleIn, 0.026 * scaleIn, 0.030 * scaleIn, bootCol, { rings: 4, segs: 6, spec: 0.08 });
    return legMb;
  };

  // 5 distinct volumetric equipped soldiers by role:
  // #1 slung MANPADS tube on back, #2 heavy LMG w/ ammo box & brass belt, #3 rifleman w/ belt grenades & pouches,
  // #4 heavy LMG gunner, #5 grenadier w/ slung RPG-7V2 tube & belt grenades!
  const specs = [
    { name: 'soldier_1', x:  0.34, z: -0.44, rot:  0.10, pose: 'stand', w: 'rifle', hp: 0.00, col: [ 0.34,  0.44], slungManpads: true, beltGrenades: true },
    { name: 'soldier_2', x:  0.36, z:  0.34, rot: -0.09, pose: 'stand', w: 'lmg',   hp: 0.20, col: [ 0.10, -0.34], beltGrenades: false },
    { name: 'soldier_3', x: -0.08, z: -0.02, rot:  0.00, pose: 'stand', w: 'rifle', hp: 0.40, col: [ 0.00,  0.02], beltGrenades: true },
    { name: 'soldier_4', x: -0.44, z:  0.48, rot: -0.14, pose: 'stand', w: 'lmg',   hp: 0.60, col: [-0.22, -0.48], beltGrenades: false },
    { name: 'soldier_5', x: -0.48, z: -0.44, rot:  0.13, pose: 'stand', w: 'rifle', hp: 0.80, col: [-0.26,  0.44], slungRpg: true, beltGrenades: true }
  ];
  const soldierNodes = [];
  specs.forEach((sp, idx) => {
    const mb = new MeshBuilder3D();
    mb.addSoldier3D(0.0, 0.0, 0.0, 0.0, pal, {
      scale: 0.99,
      pose: sp.pose,
      weapon: sp.w,
      skipLegs: true,
      slungRpg: Boolean(sp.slungRpg),
      slungManpads: Boolean(sp.slungManpads),
      beltGrenades: Boolean(sp.beltGrenades)
    });
    soldierNodes.push(new RigNode3D(sp.name, mb, {
      parent: 'hull',
      pivot: [sp.x, 0.0, sp.z],
      baseRot: [0, sp.rot, 0],
      animRole: 'squad_soldier',
      minHpRatio: sp.hp,
      soldierIdx: idx,
      colShift: sp.col
    }));
    soldierNodes.push(new RigNode3D(`${sp.name}_leg_l`, buildRunningLeg(pal, 0.99), {
      parent: sp.name,
      pivot: [0.0, 0.30, -0.056],
      animRole: 'soldier_leg_l',
      minHpRatio: sp.hp,
      soldierIdx: idx
    }));
    soldierNodes.push(new RigNode3D(`${sp.name}_leg_r`, buildRunningLeg(pal, 0.99), {
      parent: sp.name,
      pivot: [0.0, 0.30, 0.056],
      animRole: 'soldier_leg_r',
      minHpRatio: sp.hp,
      soldierIdx: idx
    }));
  });

  // Sector 0: Wide unmistakable semicircular light-sandbag arc curving across the entire front!
  const frontBags = new MeshBuilder3D();
  frontBags.addSandbagRow(0.32, 0.0, -0.64, 0.58, -0.22, 4, 2, lightBag, 0.056);
  frontBags.addSandbagRow(0.58, 0.0, -0.22, 0.58,  0.22, 4, 2, lightBag, 0.056);
  frontBags.addSandbagRow(0.58, 0.0,  0.22, 0.32,  0.64, 4, 2, lightBag, 0.056);

  // Sector 1: Compact stacked ammo crates tucked behind arc
  const flankCover = new MeshBuilder3D();
  addAmmoCrate(flankCover, -0.16, 0.0, -0.44, 0.25);
  addAmmoCrate(flankCover, -0.24, 0.0,  0.34, -0.30);

  // Sector 2: Compact radio whip & field pack
  const overhead = new MeshBuilder3D();
  overhead.addCylinder(-0.28, 0.54, -0.10, 0.007, 0.009, 0.58, 'y', 5, [0.48, 0.50, 0.52]);

  // Sector 3: Rear spare rucksacks & water jerrycans
  const rearGear = new MeshBuilder3D();
  rearGear.addBeveledBox(-0.44, 0.11, -0.14, 0.14, 0.20, 0.10, [0.20, 0.30, 0.36], 0.015);
  rearGear.addSmoothEllipsoid(-0.36, 0.09, 0.16, 0.11, 0.08, 0.09, shadeCol(pal.uniform, 0.78), { rings: 5, segs: 8, foldAmp: 0.06 });

  return new UnitRig3D('inf', [
    new RigNode3D('hull', hull),
    ...soldierNodes,
    new RigNode3D('front_sandbags', frontBags, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('flank_hesco', flankCover, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('camo_comms', overhead, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_supply', rearGear, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.56, 0.18, 0.0], [-0.18, 0.14, -0.40], [-0.28, 0.54, -0.10], [-0.42, 0.14, 0.0]],
    boundsRadius: 1.05,
    camDist: 3.4,
    camHeight: 1.5
  });
}

// ── 2. Storm / Assault Infantry Squad (`ass`) ─────────────────────────────
// 5 individual volumetric stormtroopers behind ballistic assault shield!

function buildAssaultRig(pal) {
  const hull = new MeshBuilder3D();
  // Muted tactical dark-slate / dusty-olive assault uniform & matte composite helmet (contrasts cleanly with coyote-drab Cordura rig!)
  const darkPal = {
    ...pal,
    uniform: [0.135, 0.148, 0.142],
    helmet: [0.095, 0.102, 0.105]
  };
  const buildStormLeg = (scaleIn = 1.0) => {
    const legMb = new MeshBuilder3D();
    const pants = shadeCol([darkPal.uniform[0] * 0.92, darkPal.uniform[1] * 0.96, darkPal.uniform[2] * 0.88], 0.80);
    const kneeCol = [0.085, 0.09, 0.085];
    const bootCol = [0.068, 0.065, 0.062];
    legMb.addSmoothCapsule([0.0, 0.0, 0.0], [0.03 * scaleIn, -0.14 * scaleIn, 0.0], 0.045 * scaleIn, 0.036 * scaleIn, 6, pants, { spec: 0.03, heat: 0.66 });
    legMb.addSmoothEllipsoid(0.036 * scaleIn, -0.14 * scaleIn, 0.0, 0.033 * scaleIn, 0.032 * scaleIn, 0.032 * scaleIn, kneeCol, { rings: 4, segs: 6, spec: 0.07 });
    legMb.addSmoothCapsule([0.03 * scaleIn, -0.14 * scaleIn, 0.0], [-0.01 * scaleIn, -0.275 * scaleIn, 0.0], 0.035 * scaleIn, 0.027 * scaleIn, 6, pants, { spec: 0.03, heat: 0.62 });
    legMb.addSmoothEllipsoid(0.024 * scaleIn, -0.285 * scaleIn, 0.0, 0.053 * scaleIn, 0.026 * scaleIn, 0.031 * scaleIn, bootCol, { rings: 4, segs: 6, spec: 0.08 });
    return legMb;
  };

  // Cohesive matte dark-armor assault pointman #0 WITH authentic Vant-VM / Fort-style ballistic assault shield!
  // Physically indivisible from the stormtrooper torso, with articulated running legs underneath (0 floating / 0 sliding!)
  const wedge = new MeshBuilder3D();
  wedge.addSoldier3D(0.0, 0.0, 0.0, 0.0, darkPal, { scale: 1.04, pose: 'stand', weapon: 'rifle', skipLegs: true, beltGrenades: true });
  const shieldSteel = [0.075, 0.082, 0.090];
  const shieldFrame = [0.115, 0.122, 0.132];
  const shieldChip = [0.24, 0.25, 0.27];
  const shieldGlass = [0.045, 0.095, 0.115];
  // Rear forearm harness & tubular steel grip bar connecting left arm to shield backplate
  wedge.addBeveledBox(0.088, 0.38, -0.055, 0.10, 0.055, 0.068, [0.10, 0.105, 0.10], 0.008, { spec: 0.06 });
  wedge.addCylinder(0.128, 0.38, -0.03, 0.010, 0.010, 0.18, 'y', 6, shieldFrame, { spec: 0.44 });
  // Main ballistic shield core plate (tapered upper shoulder profile + heavy matte armor steel)
  wedge.addBeveledBox(0.155, 0.37, 0.0, 0.042, 0.56, 0.36, shieldSteel, 0.010, { spec: 0.34, heat: 0.22 });
  // Angled reinforced side wing flanges (wrap-around ballistic protection!)
  wedge.addBeveledBox(0.140, 0.36, -0.188, 0.030, 0.50, 0.052, shieldSteel, 0.006, { rotY: 0.42, spec: 0.36 });
  wedge.addBeveledBox(0.140, 0.36,  0.188, 0.030, 0.50, 0.052, shieldSteel, 0.006, { rotY: -0.42, spec: 0.36 });
  // Hinged lower ballistic groin apron plate
  wedge.addBeveledBox(0.160, 0.075, 0.0, 0.024, 0.11, 0.29, [0.085, 0.088, 0.090], 0.005, { rotZ: -0.08, spec: 0.16 });
  // Recessed armored viewport bezel + dark laminated ballistic glass slit + right-edge weapon notch guard (ZERO toy cyan stripe!)
  wedge.addBeveledBox(0.178, 0.515, 0.0, 0.022, 0.096, 0.215, shieldFrame, 0.004, { spec: 0.44 });
  wedge.addBox(0.186, 0.515, 0.0, 0.010, 0.056, 0.165, shieldGlass, { spec: 0.78, heat: 0.28 });
  wedge.addBox(0.176, 0.365, 0.172, 0.024, 0.11, 0.022, shieldFrame, { spec: 0.44 });
  // Twin tactical LED strobe pods flanking viewport + welded structural reinforcement ribs
  for (const sz of [-0.138, 0.138]) {
    wedge.addBeveledBox(0.178, 0.515, sz, 0.024, 0.032, 0.030, shieldFrame, 0.004, { spec: 0.48 });
    wedge.addBox(0.191, 0.515, sz, 0.006, 0.018, 0.016, [0.58, 0.62, 0.66], { spec: 0.80, heat: 0.55 });
  }
  wedge.addBox(0.179, 0.425, 0.0, 0.012, 0.022, 0.33, shieldFrame, { spec: 0.42 });
  wedge.addBox(0.179, 0.235, 0.0, 0.012, 0.022, 0.33, shieldFrame, { spec: 0.42 });
  // Muted low-visibility faction stencil bar (weathered matte, never neon!)
  wedge.addBox(0.178, 0.340, 0.0, 0.008, 0.030, 0.21, shadeCol(pal.accent, 0.52), { spec: 0.14 });
  // Heavy armor bolt heads + realistic scuffed bare-steel impact chips along upper/lower edges
  for (const [ry, rz] of [[0.605, -0.145], [0.605, 0.145], [0.145, -0.145], [0.145, 0.145]]) {
    wedge.addCylinder(0.178, ry, rz, 0.009, 0.009, 0.010, 'x', 6, shieldChip, { spec: 0.54 });
  }
  wedge.addBox(0.177, 0.638, -0.06, 0.012, 0.012, 0.075, shieldChip, { spec: 0.52 });
  wedge.addBox(0.177, 0.312,  0.11, 0.010, 0.016, 0.044, shieldChip, { spec: 0.52 });
  wedge.addBox(0.177, 0.165, -0.09, 0.010, 0.014, 0.056, shieldChip, { spec: 0.52 });

  // Staggered tactical assault wedge/echelon with distinct individual silhouettes:
  // #0 shieldman w/ belt grenades, #1 heavy LMG breacher w/ box & brass belt, #2 slung MANPADS tube,
  // #3 rifleman w/ visible belt grenades & pouches, #4 slung RPG-7V2 tube!
  const stormSpecs = [
    { name: 'storm_2', x:  0.24, z:  0.44, rot: -0.10, pose: 'stand', w: 'lmg',   hp: 0.20, col: [ 0.12, -0.44], slungRpg: false, slungManpads: false, beltGrenades: false },
    { name: 'storm_3', x: -0.14, z: -0.52, rot:  0.12, pose: 'kneel', w: 'rifle', hp: 0.40, col: [-0.04,  0.52], slungRpg: false, slungManpads: true,  beltGrenades: true },
    { name: 'storm_4', x: -0.28, z:  0.46, rot: -0.11, pose: 'kneel', w: 'rifle', hp: 0.60, col: [-0.18, -0.46], slungRpg: false, slungManpads: false, beltGrenades: true },
    { name: 'storm_5', x: -0.58, z: -0.10, rot:  0.08, pose: 'kneel', w: 'rifle', hp: 0.80, col: [-0.30,  0.10], slungRpg: true,  slungManpads: false, beltGrenades: true }
  ];
  const stormNodes = [];
  // Articulated legs for pointman #0 (`assault_wedge`)
  stormNodes.push(new RigNode3D('assault_wedge_leg_l', buildStormLeg(1.04), {
    parent: 'assault_wedge',
    pivot: [0.0, 0.31, -0.058],
    animRole: 'soldier_leg_l',
    soldierIdx: 0,
    basePose: 'stand'
  }));
  stormNodes.push(new RigNode3D('assault_wedge_leg_r', buildStormLeg(1.04), {
    parent: 'assault_wedge',
    pivot: [0.0, 0.31, 0.058],
    animRole: 'soldier_leg_r',
    soldierIdx: 0,
    basePose: 'stand'
  }));
  stormSpecs.forEach((sp, idx) => {
    const sIdx = idx + 1;
    const legHipY = sp.pose === 'kneel' ? 0.23 : 0.30;
    const mb = new MeshBuilder3D();
    mb.addSoldier3D(0.0, 0.0, 0.0, 0.0, darkPal, {
      scale: 1.00,
      pose: sp.pose,
      weapon: sp.w,
      skipLegs: true,
      slungRpg: Boolean(sp.slungRpg),
      slungManpads: Boolean(sp.slungManpads),
      beltGrenades: Boolean(sp.beltGrenades)
    });
    stormNodes.push(new RigNode3D(sp.name, mb, {
      parent: 'hull',
      pivot: [sp.x, 0.0, sp.z],
      baseRot: [0, sp.rot, 0],
      animRole: 'squad_soldier',
      minHpRatio: sp.hp,
      soldierIdx: sIdx,
      colShift: sp.col
    }));
    stormNodes.push(new RigNode3D(`${sp.name}_leg_l`, buildStormLeg(1.00), {
      parent: sp.name,
      pivot: [0.0, legHipY, -0.056],
      animRole: 'soldier_leg_l',
      minHpRatio: sp.hp,
      soldierIdx: sIdx,
      basePose: sp.pose
    }));
    stormNodes.push(new RigNode3D(`${sp.name}_leg_r`, buildStormLeg(1.00), {
      parent: sp.name,
      pivot: [0.0, legHipY, 0.056],
      animRole: 'soldier_leg_r',
      minHpRatio: sp.hp,
      soldierIdx: sIdx,
      basePose: sp.pose
    }));
  });

  const breachKit = new MeshBuilder3D();
  breachKit.addBox(-0.16, 0.06, -0.08, 0.18, 0.12, 0.14, [0.22, 0.21, 0.15], { spec: 0.09, heat: 0.22 });
  for (const oz of [0.08, 0.15]) {
    breachKit.addCylinder(-0.20, 0.07, oz, 0.028, 0.028, 0.14, 'y', 7, [0.48, 0.50, 0.52], { spec: 0.36 });
  }

  // Detailed ground spare RPG-7V2 tube (flared venturi + wood heat shield + conical warhead, flush on ground y = 0.032!)
  const rearKit = new MeshBuilder3D();
  rearKit.addCylinder(-0.40, 0.032, 0.18, 0.024, 0.024, 0.44, 'x', 7, DARK_METAL, { rotY: 0.35, spec: 0.44 });
  rearKit.addCylinder(-0.59, 0.036, 0.25, 0.038, 0.024, 0.10, 'x', 7, GUN_STEEL, { rotY: 0.35, spec: 0.48 });
  rearKit.addCylinder(-0.38, 0.034, 0.17, 0.030, 0.030, 0.16, 'x', 7, LOG_WOOD, { rotY: 0.35, spec: 0.14 });
  rearKit.addCylinder(-0.17, 0.034, 0.10, 0.012, 0.038, 0.14, 'x', 7, [0.18, 0.23, 0.14], { rotY: 0.35, spec: 0.24 });

  return new UnitRig3D('ass', [
    new RigNode3D('hull', hull),
    new RigNode3D('assault_wedge', wedge, { parent: 'hull', pivot: [0.42, 0.0, -0.12], baseRot: [0, 0.04, 0], animRole: 'shield_wedge', soldierIdx: 0 }),
    ...stormNodes,
    new RigNode3D('breach_kit', breachKit, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_rpg', rearKit, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.48, 0.38, 0.0], [0.0, 0.28, -0.25], [-0.16, 0.12, 0.0], [-0.40, 0.16, 0.14]],
    boundsRadius: 1.04,
    camDist: 3.3,
    camHeight: 1.45
  });
}

// ── 3. Airborne Paratroopers (`par`) ──────────────────────────────────────

function buildParatrooperRig(pal) {
  const hull = new MeshBuilder3D();
  // Low hasty foxhole earth ring (ZERO flat cylinder disc!)
  hull.addSlopedEarthBerm(0.0, 0.0, 0.0, 0.48, 0.84, 0.10, -Math.PI * 0.45, Math.PI * 0.45, 10, EARTH_DARK);

  // 4 alert paratroopers as individual articulated squad_soldier nodes (>= 0.56m apart) so ALL turn & crouch synchronously!
  const parSpecs = [
    { name: 'par_1', x:  0.36, z: -0.34, rot:  0.10, pose: 'kneel', w: 'rifle', scale: 0.98, hp: 0.00 },
    { name: 'par_2', x:  0.32, z:  0.38, rot: -0.10, pose: 'prone', w: 'lmg',   scale: 0.98, hp: 0.25 },
    { name: 'par_3', x: -0.34, z:  0.44, rot: -0.14, pose: 'stand', w: 'rifle', scale: 0.96, hp: 0.50 },
    { name: 'par_4', x: -0.32, z: -0.44, rot:  0.14, pose: 'kneel', w: 'rifle', scale: 0.96, hp: 0.75 }
  ];
  const parNodes = parSpecs.map((sp, idx) => {
    const mb = new MeshBuilder3D();
    mb.addSoldier3D(0.0, 0.0, 0.0, 0.0, pal, { scale: sp.scale, pose: sp.pose, weapon: sp.w });
    return new RigNode3D(sp.name, mb, {
      parent: 'hull',
      pivot: [sp.x, 0.0, sp.z],
      baseRot: [0, sp.rot, 0],
      animRole: 'squad_soldier',
      minHpRatio: sp.hp,
      soldierIdx: idx
    });
  });

  // Sector 0: Hasty front rounded sandbag cover
  const frontCover = new MeshBuilder3D();
  frontCover.addSandbagRow(0.54, 0.0, -0.40, 0.56, 0.40, 4, 2, SANDBAG, 0.054);

  // Sector 1: Aluminum Airdrop Supply Pallet with muted recovery straps
  const dropPallet = new MeshBuilder3D();
  dropPallet.addBox(-0.08, 0.03, 0.0, 0.48, 0.05, 0.44, [0.50, 0.52, 0.54], { spec: 0.48 });
  dropPallet.addBeveledBox(-0.08, 0.18, 0.0, 0.40, 0.25, 0.36, [0.24, 0.30, 0.21], 0.02);
  dropPallet.addBox(-0.08, 0.19, 0.0, 0.42, 0.26, 0.045, [0.76, 0.40, 0.14], { spec: 0.2 });
  dropPallet.addBox(-0.08, 0.19, 0.0, 0.045, 0.26, 0.38, [0.76, 0.40, 0.14], { spec: 0.2 });
  dropPallet.addCylinder(-0.08, 0.34, 0.0, 0.036, 0.040, 0.05, 'y', 8, pal.iff, { spec: 0.6, heat: 0.72 });

  // Sector 2: Naturally draped collapsed silk parachute canopy cloth (ZERO stiff hemispheres!)
  const chute = new MeshBuilder3D();
  chute.addDrapedCloth(-0.52, 0.18, 0.02, 0.62, 0.72, 6, 6, -0.14, 0.08, [0.62, 0.60, 0.53]);
  for (const lz of [-0.14, 0.0, 0.14]) {
    chute.addCylinder(-0.30, 0.16, lz, 0.005, 0.005, 0.44, 'x', 4, [0.68, 0.68, 0.64], { rotZ: -0.18 });
  }

  // Sector 3: Disposable AT tube & portable satcom radio case
  const rearKit = new MeshBuilder3D();
  rearKit.addCylinder(-0.42, 0.10, -0.36, 0.034, 0.034, 0.54, 'x', 7, [0.26, 0.31, 0.20], { rotY: 0.4 });
  rearKit.addBeveledBox(-0.36, 0.07, 0.44, 0.22, 0.14, 0.18, DARK_METAL, 0.015, { heat: 0.48 });

  return new UnitRig3D('par', [
    new RigNode3D('hull', hull),
    ...parNodes,
    new RigNode3D('front_bags', frontCover, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('airdrop_pallet', dropPallet, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('parachute_canopy', chute, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('airborne_at', rearKit, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.55, 0.16, 0.0], [-0.08, 0.22, 0.0], [-0.50, 0.20, 0.04], [-0.40, 0.12, -0.35]],
    boundsRadius: 1.08,
    camDist: 3.5,
    camHeight: 1.5
  });
}

// ── 4. Combat Engineers / Sappers (`eng`) ─────────────────────────────────

function buildEngineerRig(pal) {
  const hull = new MeshBuilder3D();
  // Subtle dug earth mound on flank (ZERO flat round podium!)
  hull.addSlopedEarthBerm(-0.22, 0.0, -0.12, 0.36, 0.72, 0.11, Math.PI * 0.65, Math.PI * 1.45, 9, EARTH_DARK);

  // 3 Combat Sappers as individual articulated squad_soldier nodes (>= 0.54m apart) so ALL turn & crouch synchronously!
  const engSpecs = [
    { name: 'eng_1', x:  0.28, z:  0.02, rot:  0.04, pose: 'stand', w: 'detector', scale: 1.00, hp: 0.00 },
    { name: 'eng_2', x: -0.22, z:  0.36, rot: -0.12, pose: 'kneel', w: 'none',     scale: 0.96, hp: 0.35 },
    { name: 'eng_3', x: -0.34, z: -0.32, rot:  0.12, pose: 'kneel', w: 'rifle',    scale: 0.98, hp: 0.65 }
  ];
  const engNodes = engSpecs.map((sp, idx) => {
    const mb = new MeshBuilder3D();
    mb.addSoldier3D(0.0, 0.0, 0.0, 0.0, pal, { scale: sp.scale, pose: sp.pose, weapon: sp.w });
    return new RigNode3D(sp.name, mb, {
      parent: 'hull',
      pivot: [sp.x, 0.0, sp.z],
      baseRot: [0, sp.rot, 0],
      animRole: 'squad_soldier',
      minHpRatio: sp.hp,
      soldierIdx: idx
    });
  });

  // Low faction warning pennant
  hull.addCylinder(-0.56, 0.22, 0.42, 0.011, 0.011, 0.44, 'y', 5, LOG_WOOD);
  hull.addBox(-0.49, 0.38, 0.42, 0.14, 0.09, 0.020, pal.iff, { heat: 0.22 });

  // Sector 0: Metallic Concertina Barbed-Wire Coils along the front edge
  const wire = new MeshBuilder3D();
  for (let i = -0.44; i <= 0.44; i += 0.18) {
    wire.addCylinder(0.60, 0.15, i, 0.14, 0.14, 0.036, 'z', 10, [0.46, 0.48, 0.50], { spec: 0.62, noCaps: true });
  }
  for (const wz of [-0.48, 0.0, 0.48]) {
    wire.addCylinder(0.60, 0.16, wz, 0.016, 0.018, 0.34, 'y', 5, LOG_WOOD);
  }

  // Sector 1: Stacked round TM-62 Anti-Tank Mines + MINE WARNING sign
  const mines = new MeshBuilder3D();
  for (const [mx, my, mz] of [[0.14, 0.03, 0.44], [0.14, 0.09, 0.44], [0.34, 0.03, 0.40], [0.02, 0.03, -0.46]]) {
    mines.addCylinder(mx, my, mz, 0.095, 0.10, 0.05, 'y', 10, [0.22, 0.27, 0.19], { spec: 0.30 });
    mines.addCylinder(mx, my + 0.030, mz, 0.034, 0.034, 0.014, 'y', 8, [0.64, 0.20, 0.17], { spec: 0.40 });
  }
  mines.addCylinder(0.46, 0.20, -0.44, 0.011, 0.011, 0.40, 'y', 5, DARK_METAL);
  mines.addBox(0.46, 0.37, -0.44, 0.026, 0.15, 0.15, [0.78, 0.20, 0.17], { rotX: 0.785, spec: 0.26 });

  // Sector 2: Dual Hesco Earth-Filled Gabions
  const gabions = new MeshBuilder3D();
  addHescoGabion(gabions, -0.46, 0.0, -0.36, 0.36, 0.34, 0.34, 0.18);
  addHescoGabion(gabions, -0.52, 0.0,  0.04, 0.36, 0.34, 0.34, -0.05);

  // Sector 3: Detonation Cable Spool Drum + Explosives Crate
  const spool = new MeshBuilder3D();
  addAmmoCrate(spool, -0.22, 0.0, 0.54, -0.15, [0.38, 0.30, 0.16]);
  spool.addCylinder(-0.46, 0.15, 0.36, 0.105, 0.105, 0.15, 'x', 10, [0.76, 0.62, 0.18], { spec: 0.40 });
  spool.addBox(-0.46, 0.05, 0.36, 0.20, 0.07, 0.17, DARK_METAL);

  return new UnitRig3D('eng', [
    new RigNode3D('hull', hull),
    ...engNodes,
    new RigNode3D('barbed_wire', wire, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('at_mines', mines, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('hesco_wall', gabions, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('demo_spool', spool, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.60, 0.16, 0.0], [0.22, 0.12, 0.42], [-0.48, 0.22, -0.16], [-0.42, 0.16, 0.40]],
    boundsRadius: 1.08,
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

function buildMortarRig(pal) {
  const hull = new MeshBuilder3D();
  // Natural sloped circular earthen mortar pit berm feathered cleanly into soil!
  hull.addSlopedEarthBerm(0.0, 0.0, 0.0, 0.50, 0.90, 0.19, 0, Math.PI * 2, 16, EARTH_DARK);

  // Articulated stamped-steel mortar baseplate (`animRole: 'mortar_baseplate'` slams into mud on firing!)
  const baseplateMb = new MeshBuilder3D();
  baseplateMb.addCylinder(0.0, 0.0, 0, 0.24, 0.26, 0.05, 'y', 10, GUN_STEEL, { spec: 0.45, heat: 0.25 });

  // 2-man mortar crew in authentic matte tactical olive camouflage & helmets (ZERO grey mannequins!)
  const mortarCrewPal = {
    ...pal,
    uniform: [0.22, 0.29, 0.17],
    helmet: [0.16, 0.21, 0.13]
  };
  const gloveCol = [0.12, 0.12, 0.11];
  const loaderMb = new MeshBuilder3D();
  loaderMb.addSoldier3D(0.0, 0.0, 0.0, 0.0, mortarCrewPal, { scale: 0.98, pose: 'stand', weapon: 'none' });
  const loaderArmsMb = new MeshBuilder3D();
  loaderArmsMb.addSmoothCapsule([0.0, 0.0, -0.11], [0.18, 0.11, -0.055], 0.032, 0.025, 6, mortarCrewPal.uniform, { spec: 0.05, heat: 0.72 });
  loaderArmsMb.addSmoothCapsule([0.0, 0.0,  0.11], [0.18, 0.11,  0.055], 0.032, 0.025, 6, mortarCrewPal.uniform, { spec: 0.05, heat: 0.72 });
  loaderArmsMb.addSmoothEllipsoid(0.20, 0.12, -0.05, 0.024, 0.022, 0.022, gloveCol, { rings: 4, segs: 6, spec: 0.08 });
  loaderArmsMb.addSmoothEllipsoid(0.20, 0.12,  0.05, 0.024, 0.022, 0.022, gloveCol, { rings: 4, segs: 6, spec: 0.08 });

  const handShellMb = new MeshBuilder3D();
  const handShellProf = [
    [-0.13, 0.014], [-0.08, 0.017], [-0.02, 0.034], [0.06, 0.032], [0.11, 0.015], [0.14, 0.005, [0.78, 0.64, 0.22]]
  ];
  handShellMb.addLathe(0.0, 0.0, 0.0, handShellProf, 'y', 8, [0.28, 0.32, 0.28], { spec: 0.48, heat: 0.55 });
  // 4 tail stabilizer fins on mortar bomb!
  for (let f = 0; f < 4; f++) {
    const fa = (f / 4) * Math.PI * 2;
    handShellMb.addBox(Math.cos(fa) * 0.022, -0.11, Math.sin(fa) * 0.022, 0.026, 0.045, 0.006, DARK_METAL, { rotY: -fa });
  }

  hull.addSoldier3D(-0.28, 0.0, -0.24,  0.42, mortarCrewPal, { scale: 0.96, pose: 'kneel', weapon: 'none' });
  hull.addBox(-0.56, 0.20, -0.32, 0.036, 0.10, 0.20, pal.iff, { heat: 0.22 });

  // Turret node: bipod & sight cradle
  const bipod = new MeshBuilder3D();
  bipod.addCylinder(0.18, 0.24,  0.14, 0.017, 0.019, 0.56, 'y', 6, DARK_METAL, { rotX: -0.24, rotZ: -0.22, spec: 0.55 });
  bipod.addCylinder(0.18, 0.24, -0.14, 0.017, 0.019, 0.56, 'y', 6, DARK_METAL, { rotX:  0.24, rotZ: -0.22, spec: 0.55 });
  bipod.addBox(0.24, 0.46, 0.0, 0.10, 0.08, 0.26, GUN_STEEL, { spec: 0.5 });

  // Barrel node: High-angle 82mm mortar tube with muzzle ring
  const tube = new MeshBuilder3D();
  tube.addCylinder(0.38, 0.0, 0, 0.050, 0.058, 0.94, 'x', 10, [0.20, 0.23, 0.22], { spec: 0.58, heat: 0.86 });
  tube.addCylinder(0.84, 0.0, 0, 0.066, 0.062, 0.08, 'x', 10, DARK_METAL, { spec: 0.65, heat: 0.94 });
  tube.addCylinder(-0.06, 0.0, 0, 0.070, 0.056, 0.12, 'x', 10, GUN_STEEL, { heat: 0.72 });

  // Sector 0: Circular protective rounded sandbag revetment wall
  const revetment = new MeshBuilder3D();
  revetment.addSandbagRow(0.56, 0.06, -0.48, 0.64, 0.0, 4, 2, SANDBAG, 0.056);
  revetment.addSandbagRow(0.64, 0.06,  0.0, 0.56, 0.48, 4, 2, SANDBAG, 0.056);

  // Sector 1: Aiming stakes + flank bags
  const stakes = new MeshBuilder3D();
  for (const [sx, sz] of [[0.46, -0.58], [0.46, 0.58]]) {
    stakes.addCylinder(sx, 0.34, sz, 0.011, 0.011, 0.64, 'y', 5, [0.76, 0.22, 0.18]);
    stakes.addCylinder(sx, 0.44, sz, 0.013, 0.013, 0.15, 'y', 5, [0.84, 0.84, 0.82]);
  }
  stakes.addSandbagRow(-0.56, 0.06, -0.48, 0.42, -0.58, 5, 2, SANDBAG, 0.054);

  // Sector 2: Open mortar-shell trays with smooth Lathe 82mm finned bombs!
  const shells = new MeshBuilder3D();
  addAmmoCrate(shells, -0.44, 0.02, 0.40, 0.25);
  addAmmoCrate(shells, -0.50, 0.02, 0.06, -0.10);
  const mortarShellProf = [
    [-0.12, 0.014], [-0.07, 0.016], [-0.02, 0.032], [0.05, 0.030], [0.10, 0.014], [0.125, 0.004, [0.76, 0.62, 0.22]]
  ];
  for (let i = 0; i < 4; i++) {
    shells.addLathe(-0.34, 0.16, -0.06 + i * 0.07, mortarShellProf, 'y', 8, [0.30, 0.33, 0.30], { spec: 0.44 });
  }

  // Sector 3: Rear sandbag blast wall
  const rearWall = new MeshBuilder3D();
  rearWall.addSandbagRow(-0.62, 0.06, -0.42, -0.60, 0.44, 5, 2, SANDBAG, 0.056);

  return new UnitRig3D('mor', [
    new RigNode3D('hull', hull),
    new RigNode3D('mortar_baseplate', baseplateMb, { parent: 'hull', pivot: [0.02, 0.03, 0], animRole: 'mortar_baseplate' }),
    new RigNode3D('mortar_loader', loaderMb, { parent: 'hull', pivot: [-0.18, 0.0, 0.30], baseRot: [0, -0.55, 0], animRole: 'mortar_loader' }),
    new RigNode3D('mortar_arms', loaderArmsMb, { parent: 'mortar_loader', pivot: [0.04, 0.42, 0.0], animRole: 'mortar_arms' }),
    new RigNode3D('mortar_bomb_hand', handShellMb, { parent: 'mortar_loader', pivot: [0.22, 0.56, 0.0], baseRot: [0, 0, -0.45], animRole: 'mortar_bomb_hand' }),
    new RigNode3D('mortar_bipod', bipod, { parent: 'hull', pivot: [0.02, 0.06, 0], animRole: 'turret' }),
    new RigNode3D('mortar_tube', tube, { parent: 'mortar_bipod', pivot: [0, 0.04, 0], baseRot: [0, 0, 0.96], animRole: 'barrel' }),
    new RigNode3D('front_revetment', revetment, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('aiming_stakes', stakes, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('mortar_shells', shells, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_revetment', rearWall, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.58, 0.22, 0.0], [0.46, 0.36, -0.54], [-0.42, 0.18, 0.24], [-0.60, 0.18, 0.0]],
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

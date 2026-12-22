// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 4: High-Detail 3D UAV Crew Dioramas,
// Operators in FPV Goggles, Hovering 4/6-Rotor Drones, Loitering Munitions,
// Cruise Missiles, Recon Satellites, Attack Helicopters & Heavy Bombers.
// ═══════════════════════════════════════════════════════════════════════════

import { COMPACT_SOLDIER_METRICS, MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js?v=231b';
import { registerUnitRigBuilder } from './unitCatalog3d.js?v=231b';

const DARK_METAL = [0.12, 0.13, 0.15];
const GUN_STEEL = [0.19, 0.21, 0.23];
const LOG_WOOD = [0.29, 0.21, 0.13];
const SANDBAG = [0.40, 0.36, 0.28];
const CAMO_NET = [0.21, 0.26, 0.17];
const CARBON = [0.08, 0.09, 0.10];
const ROTOR_BLUR = [0.26, 0.28, 0.31];
const GLASS = [0.10, 0.20, 0.28];

/**
 * Shared 3D Battlefield UAV Launch Position Diorama (ZERO boxy dugout plinths!):
 * Natural sloped earthen foxhole berm feathered into terrain, rounded sandbags,
 * 2 smoothly sculpted operators leaning over RC/tablet, sagging ragged camo net,
 * directional patch-antenna mast / fiber spool, AND tilted launch catapult for Recon UAV!
 */
function buildUavCrewBaseNodes(pal, kind = 'fpv') {
  const base = new MeshBuilder3D();
  // Natural crescent earthen foxhole berm blending smoothly into battlefield soil
  base.addSlopedEarthBerm(-0.08, 0.0, -0.04, 0.42, 0.84, 0.16, Math.PI * 0.45, Math.PI * 1.65, 12, [0.21, 0.17, 0.12]);
  // Clean low concrete curb blocks protecting operators (0 street sandbags!)
  const concCurb = [0.34, 0.35, 0.34];
  const concBase = [0.25, 0.26, 0.26];
  base.addBeveledBox(-0.04, 0.085, 0.44, 0.88, 0.17, 0.15, concCurb, 0.014, { sideBotCol: concBase, spec: 0.12 });
  base.addBeveledBox(0.52, 0.085, 0.10, 0.15, 0.17, 0.52, concCurb, 0.014, { sideBotCol: concBase, spec: 0.12 });

  // Two sculpted modern UAV operators leaning forward over RC transmitter / rugged tablet
  base.addSoldier3D(0.18, 0.0, 0.14, -0.35, pal, { scale: 0.96, pose: 'fpv_op' });
  base.addSoldier3D(-0.22, 0.0, 0.22, 0.28, pal, { scale: 0.92, pose: 'fpv_op' });

  // For fixed-wing Recon UAV ('rec'): prominent bright aluminum tilted launch catapult clearly visible from top-down!
  if (kind === 'rec') {
    const railCol = [0.64, 0.68, 0.72];
    // Twin A-frame tripod legs supporting angled launch rail
    base.addSmoothCapsule([0.32, 0.0, -0.36], [0.46, 0.48, -0.22], 0.016, 0.014, 6, DARK_METAL, { spec: 0.48 });
    base.addSmoothCapsule([0.62, 0.0, -0.36], [0.46, 0.48, -0.22], 0.016, 0.014, 6, DARK_METAL, { spec: 0.48 });
    base.addSmoothCapsule([-0.32, 0.0, -0.32], [-0.18, 0.20, -0.22], 0.016, 0.014, 6, DARK_METAL, { spec: 0.48 });
    // Long tilted 24° dual-rail aluminum launch track + high-visibility amber bungee launch sled
    base.addSmoothCapsule([-0.32, 0.16, -0.28], [0.68, 0.56, -0.28], 0.018, 0.018, 6, railCol, { spec: 0.60 });
    base.addSmoothCapsule([-0.32, 0.16, -0.16], [0.68, 0.56, -0.16], 0.018, 0.018, 6, railCol, { spec: 0.60 });
    base.addBox(0.18, 0.37, -0.22, 0.20, 0.036, 0.15, [0.82, 0.62, 0.18], { rotZ: 0.39, spec: 0.42 });
  } else if (kind === 'fpv' || kind === 'fpv_fiber') {
    // Compact tilted tactical FPV launch stand / catapult rail right in front of foxhole!
    const fRailCol = [0.46, 0.50, 0.54];
    base.addSmoothCapsule([0.08, 0.0, -0.34], [0.24, 0.32, -0.26], 0.013, 0.012, 5, DARK_METAL, { spec: 0.45 });
    base.addSmoothCapsule([0.36, 0.0, -0.34], [0.24, 0.32, -0.26], 0.013, 0.012, 5, DARK_METAL, { spec: 0.45 });
    base.addSmoothCapsule([-0.06, 0.14, -0.26], [0.54, 0.44, -0.26], 0.015, 0.015, 6, fRailCol, { spec: 0.62 });
    base.addBox(0.24, 0.29, -0.26, 0.18, 0.025, 0.12, [0.86, 0.58, 0.14], { rotZ: 0.46, spec: 0.48 });
  }

  // Subtle low faction tactical marker
  base.addBox(-0.54, 0.22, 0.20, 0.032, 0.11, 0.20, pal.iff, { heat: 0.25 });

  // Sector 0: Draped sagging camouflage net canopy (for Recon UAV, keep compact over rear operators so catapult stays exposed!)
  const canopy = new MeshBuilder3D();
  if (kind === 'rec') {
    for (const [px, pz] of [[-0.56, 0.02], [-0.04, 0.02], [-0.56, 0.44], [-0.04, 0.44]]) {
      canopy.addSmoothCapsule([px, 0.0, pz], [px, 0.56, pz], 0.014, 0.011, 5, LOG_WOOD);
    }
    canopy.addDrapedCloth(-0.30, 0.56, 0.23, 0.58, 0.48, 4, 4, 0.06, 0.05, CAMO_NET);
  } else {
    for (const [px, pz] of [[-0.56, -0.44], [0.22, -0.44], [-0.56, 0.24], [0.22, 0.24]]) {
      canopy.addSmoothCapsule([px, 0.0, pz], [px, 0.62, pz], 0.015, 0.012, 5, LOG_WOOD);
    }
    canopy.addDrapedCloth(-0.17, 0.62, -0.10, 0.90, 0.80, 5, 5, 0.08, 0.065, CAMO_NET);
  }

  // Sector 1: Collapsible Directional Patch-Antenna Tripod Mast OR Smooth Fiber-Optic Spool Drum
  const mast = new MeshBuilder3D();
  if (kind === 'fpv_fiber') {
    mast.addBox(0.46, 0.08, -0.18, 0.24, 0.12, 0.24, [0.16, 0.19, 0.22]);
    const spoolProf = [
      [-0.11, 0.14, [0.54, 0.46, 0.22]],
      [-0.09, 0.11, [0.18, 0.58, 0.72]],
      [ 0.09, 0.11, [0.18, 0.58, 0.72]],
      [ 0.11, 0.14, [0.54, 0.46, 0.22]]
    ];
    mast.addLathe(0.46, 0.22, -0.18, spoolProf, 'x', 12, [0.18, 0.58, 0.72], { spec: 0.55, heat: 0.35 });
    mast.addSmoothCapsule([0.44, 0.28, -0.18], [0.10, 1.04, 0.0], 0.005, 0.004, 4, [0.46, 0.82, 0.92], { spec: 0.85, heat: 0.40 });
  } else {
    for (const [lx, lz] of [[0.40, -0.36], [0.60, -0.22], [0.38, -0.14]]) {
      mast.addSmoothCapsule([lx, 0.0, lz], [0.47, 0.36, -0.24], 0.011, 0.009, 5, DARK_METAL);
    }
    mast.addSmoothCapsule([0.47, 0.22, -0.24], [0.47, 1.12, -0.24], 0.016, 0.011, 6, [0.48, 0.50, 0.54]);
    // Directional patch antenna panel + small helical feed
    mast.addBeveledBox(0.50, 1.08, -0.24, 0.045, 0.18, 0.20, kind === 'rec' ? [0.22, 0.52, 0.64] : [0.58, 0.46, 0.20], 0.008, { spec: 0.45 });
  }

  // Sector 3: Stacked LiPo battery cases & rugged field laptop
  const crates = new MeshBuilder3D();
  crates.addBeveledBox(-0.48, 0.08, -0.44, 0.26, 0.15, 0.19, [0.18, 0.21, 0.18], 0.015, { heat: 0.52 });
  crates.addBeveledBox(-0.18, 0.07, -0.48, 0.24, 0.13, 0.17, [0.36, 0.29, 0.16], 0.015, { heat: 0.45 });
  crates.addBox(-0.18, 0.15, -0.46, 0.16, 0.018, 0.12, DARK_METAL, { heat: 0.68 });
  crates.addBox(-0.18, 0.21, -0.52, 0.16, 0.105, 0.016, [0.16, 0.56, 0.68], { rotX: -0.25, spec: 0.78, heat: 0.75 });

  return [
    new RigNode3D('hull', base),
    new RigNode3D('camo_canopy', canopy, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('relay_mast', mast, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('battery_crates', crates, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ];
}

// ── 1 & 2. Realistic 7"-10" Frontline FPV Quadcopter & Stage 5.7 Variant 3 Fiber-Optic FPV Crew ──
// Compact low concrete-block & sandbag cover with sloped matte dark-olive-grey canopy on 4 slender dark corner posts
// (completely open on all 4 sides for 360° visibility!), strictly 2 crouched operators (pilot in FPV goggles + loader at spool rack),
// separate `fiber_crew_legs` sub-mesh for matte crimson X-ray strictly on hidden legs behind blocks/sandbags,
// front launch crate-pedestal with hovering dark FPV drone (~0.40m above crate, spinning dark rotor discs + gentle sinusoidal bob),
// and natural 5-segment matte-grey fiber thread connecting drone to spool rack (0 glow, 0 neon, 0 GC).

function addFiberCrouchedOperator(upperMb, legsMb, cx, cz, yaw, pal, opts = {}) {
  const s = opts.scale ?? 0.94;
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const toL = (lx, ly, lz) => [cx + lx * c + lz * sn, ly, cz - lx * sn + lz * c];

  const uni = pal.uniform || [0.18, 0.20, 0.15];
  const uniDark = shadeCol(uni, 0.78);
  const vest = shadeCol(uni, 0.70);
  const helm = pal.helmet || [0.11, 0.13, 0.10];
  const boot = [0.055, 0.058, 0.062];
  const skin = [0.58, 0.47, 0.39];

  // Legs strictly grounded at y = 0.0 -> minY = 0.000
  const legOffZ = 0.060 * s;
  const kneeY = 0.152 * s;
  const hipY = 0.248 * s;
  for (const side of [-1, 1]) {
    const lz = side * legOffZ;
    const isRear = side === 1;
    const footX = isRear ? -0.10 * s : 0.06 * s;
    const kneeX = isRear ? 0.01 * s : 0.105 * s;
    const [bx, by, bz] = toL(footX, 0.027 * s, lz);
    legsMb.addBox(bx, by, bz, 0.102 * s, 0.054 * s, 0.046 * s, boot, { rotY: yaw, spec: 0.06 });
    legsMb.addSmoothCapsule(toL(footX, 0.050 * s, lz), toL(kneeX, kneeY, lz), 0.029 * s, 0.033 * s, 5, uniDark, { spec: 0.04, heat: 0.62 });
    legsMb.addSmoothCapsule(toL(kneeX, kneeY, lz), toL(-0.02 * s, hipY, lz * 0.80), 0.034 * s, 0.038 * s, 5, uni, { spec: 0.04, heat: 0.68 });
  }
  const [px, py, pz] = toL(-0.02 * s, hipY, 0);
  legsMb.addBox(px, py, pz, 0.090 * s, 0.064 * s, 0.142 * s, uniDark, { rotY: yaw, spec: 0.04, heat: 0.68 });

  // Upper athletic V-taper torso + ~1:7.5 helmet + FPV goggles + lean arms
  const torsoY = 0.376 * s;
  const [tx, ty, tz] = toL(0.02 * s, torsoY, 0);
  upperMb.addBeveledBox(tx, ty, tz, 0.114 * s, 0.218 * s, 0.168 * s, vest, 0.015 * s, {
    rotY: yaw,
    rotZ: -0.20,
    taperBotZ: 0.72,
    topCol: shadeCol(vest, 1.08),
    sideCol: vest,
    spec: 0.05,
    heat: 0.78
  });
  const [hx, hy, hz] = toL(0.054 * s, 0.472 * s, 0);
  upperMb.addSmoothSoldierHead3D(hx, hy, hz, yaw, s * 1.12, {
    balaclava: [0.082, 0.086, 0.090],
    helmet: helm,
    goggle: [0.052, 0.064, 0.076],
    headset: [0.088, 0.094, 0.096]
  }, { skipGoggles: Boolean(opts.fpvGoggles) });
  if (opts.fpvGoggles) {
    const [gx, gy, gz] = toL(0.104 * s, 0.514 * s, 0);
    upperMb.addBox(gx, gy, gz, 0.038 * s, 0.032 * s, 0.068 * s, [0.09, 0.10, 0.12], { rotY: yaw, spec: 0.26, heat: 0.44 });
    const [a1x, a1y, a1z] = toL(0.110 * s, 0.546 * s, -0.021 * s);
    const [a2x, a2y, a2z] = toL(0.110 * s, 0.546 * s,  0.021 * s);
    upperMb.addCylinder(a1x, a1y, a1z, 0.004, 0.004, 0.040, 'y', 4, [0.44, 0.46, 0.48]);
    upperMb.addCylinder(a2x, a2y, a2z, 0.004, 0.004, 0.040, 'y', 4, [0.44, 0.46, 0.48]);
  }
  const reachX = opts.armReachX ?? 0.20;
  const reachY = opts.armReachY ?? 0.35;
  for (const side of [-1, 1]) {
    upperMb.addSmoothCapsule(
      toL(0.03 * s, 0.448 * s, side * 0.090 * s),
      toL(reachX * s, reachY * s, side * 0.048 * s),
      0.022 * s,
      0.017 * s,
      5,
      uni,
      { spec: 0.04, heat: 0.72 }
    );
  }
  if (opts.holdController) {
    const [rx, ry, rz] = toL((reachX + 0.025) * s, (reachY - 0.008) * s, 0);
    upperMb.addBeveledBox(rx, ry, rz, 0.072 * s, 0.032 * s, 0.112 * s, [0.12, 0.13, 0.15], 0.006, { rotY: yaw, rotZ: 0.26, spec: 0.22 });
  }
}

function buildFiberFpvCrewRig(pal) {
  const hull = new MeshBuilder3D();
  const concCol = [0.35, 0.36, 0.35];
  const concDark = [0.25, 0.26, 0.26];
  const bagCol = [0.40, 0.36, 0.28];
  const canopyCol = [0.18, 0.20, 0.18]; // Matte dark olive-grey canopy (zero neon!)
  const postCol = [0.09, 0.10, 0.11];
  const crateCol = [0.20, 0.24, 0.17];
  const crewPal = {
    ...pal,
    uniform: [0.18, 0.21, 0.15],
    helmet: [0.11, 0.13, 0.10]
  };

  // 1. Compact low perimeter cover of concrete blocks & sandbags (flush at y = 0.0, low ~0.24m so canopy stays 100% open on all 4 sides!)
  // Rear-left & flank concrete blocks (front opening at +X kept wide open for launch crate & 360° visibility!)
  hull.addBeveledBox(-0.56, 0.11, -0.18, 0.18, 0.22, 0.46, concCol, 0.014, { topCol: shadeCol(concCol, 1.06), sideBotCol: concDark, spec: 0.10 });
  hull.addBeveledBox(-0.56, 0.11,  0.26, 0.18, 0.22, 0.36, concDark, 0.014, { topCol: concCol, spec: 0.10 });
  hull.addBeveledBox(-0.18, 0.10, -0.48, 0.56, 0.20, 0.16, concCol, 0.014, { topCol: shadeCol(concCol, 1.05), sideBotCol: concDark, spec: 0.10 });
  hull.addBeveledBox(-0.18, 0.10,  0.48, 0.56, 0.20, 0.16, concCol, 0.014, { topCol: shadeCol(concCol, 1.05), sideBotCol: concDark, spec: 0.10 });
  // Stepped low concrete curb caps along flank/rear corners + front-corner concrete blocks (leaving central front launch opening clean, 0 street sandbags!)
  hull.addBeveledBox(-0.56, 0.245, 0.0, 0.14, 0.07, 0.68, shadeCol(concCol, 0.94), 0.010, { spec: 0.10 });
  hull.addBeveledBox(-0.14, 0.225, -0.48, 0.50, 0.06, 0.13, shadeCol(concCol, 0.94), 0.010, { spec: 0.10 });
  hull.addBeveledBox(-0.14, 0.225,  0.48, 0.50, 0.06, 0.13, shadeCol(concCol, 0.94), 0.010, { spec: 0.10 });
  hull.addBeveledBox( 0.28, 0.075, -0.36, 0.16, 0.15, 0.22, concDark, 0.012, { rotY: -0.45, topCol: concCol, spec: 0.10 });
  hull.addBeveledBox( 0.28, 0.075,  0.36, 0.16, 0.15, 0.22, concDark, 0.012, { rotY:  0.45, topCol: concCol, spec: 0.10 });

  // 2. Front launch crate-pedestal ("ящик-подставка") seated flush at y = 0.0 at front opening [0.48, 0.0, 0.0] (top = 0.16m)
  hull.addBeveledBox(0.48, 0.075, 0.0, 0.34, 0.15, 0.30, crateCol, 0.014, { topCol: shadeCol(crateCol, 1.12), spec: 0.14, heat: 0.24 });
  hull.addBox(0.48, 0.154, 0.0, 0.36, 0.014, 0.32, shadeCol(crateCol, 0.80), { spec: 0.16 });
  hull.addBox(0.48, 0.080, 0.0, 0.032, 0.156, 0.315, DARK_METAL, { spec: 0.38 });

  // 3. Sloped matte dark-olive-grey open canopy ("навес") on 4 slender dark corner posts (100% open on all 4 sides!)
  const canopy = new MeshBuilder3D();
  const postCoords = [
    [-0.50, -0.42, 0.78],
    [-0.50,  0.42, 0.78],
    [ 0.24, -0.42, 0.90],
    [ 0.24,  0.42, 0.90]
  ];
  for (const [px, pz, ph] of postCoords) {
    canopy.addCylinder(px, ph * 0.5, pz, 0.015, 0.017, ph, 'y', 5, postCol, { spec: 0.28 });
  }
  // Thin perimeter eaves frame + sloped matte roof sheet (front +X higher at 0.90m, rear -X lower at 0.78m -> rotZ = +0.16 rad!)
  canopy.addBeveledBox(-0.13, 0.85, 0.0, 0.86, 0.028, 0.94, canopyCol, 0.008, {
    rotZ: 0.16,
    topCol: shadeCol(canopyCol, 1.14),
    sideCol: shadeCol(canopyCol, 0.82),
    spec: 0.08,
    heat: 0.12
  });
  // Subtle dark cross-purlins under canopy edge for crisp structural read on 360° orbit
  canopy.addBox(-0.13, 0.83, -0.42, 0.76, 0.020, 0.022, postCol, { rotZ: 0.16, spec: 0.26 });
  canopy.addBox(-0.13, 0.83,  0.42, 0.76, 0.020, 0.022, postCol, { rotZ: 0.16, spec: 0.26 });

  // 4. Strictly 2 crouched operators inside under the open canopy (NO extra soldiers at front wall!):
  //    - Operator 1: Pilot in FPV goggles holding RC controller at [-0.16, 0, 0.18]
  //    - Operator 2: Loader crouched beside cylindrical fiber-optic spool rack at [-0.14, 0, -0.18]
  //    Legs separated in `fiber_crew_legs` (`xrayEnemyLegs: true`) for matte crimson X-ray strictly on hidden legs!
  const crewUpper = new MeshBuilder3D();
  const crewLegs = new MeshBuilder3D();
  addFiberCrouchedOperator(crewUpper, crewLegs, -0.18, 0.19, -0.22, crewPal, {
    scale: 0.95,
    fpvGoggles: true,
    holdController: true,
    armReachX: 0.20,
    armReachY: 0.35
  });
  addFiberCrouchedOperator(crewUpper, crewLegs, -0.14, -0.19, 0.42, crewPal, {
    scale: 0.93,
    fpvGoggles: false,
    holdController: false,
    armReachX: 0.18,
    armReachY: 0.31
  });

  // 5. Cylindrical fiber-optic spool rack ("стойка с катушками оптоволокна") flush at y = 0.0 at [0.06, 0.0, -0.24]
  const spool = new MeshBuilder3D();
  // Dark steel rack base & twin side uprights flush at y = 0.0
  spool.addBox(0.06, 0.022, -0.24, 0.26, 0.044, 0.24, postCol, { spec: 0.24 });
  spool.addBox(0.06, 0.19, -0.35, 0.032, 0.34, 0.026, DARK_METAL, { spec: 0.34 });
  spool.addBox(0.06, 0.19, -0.13, 0.032, 0.34, 0.026, DARK_METAL, { spec: 0.34 });
  // Two stacked matte-grey cylindrical fiber-optic spool drums (lower + upper payout drum, ZERO neon cyan!)
  const spoolProf = [
    [-0.092, 0.088, [0.22, 0.23, 0.24]],
    [-0.075, 0.072, [0.46, 0.48, 0.50]],
    [ 0.075, 0.072, [0.46, 0.48, 0.50]],
    [ 0.092, 0.088, [0.22, 0.23, 0.24]]
  ];
  spool.addLathe(0.06, 0.135, -0.24, spoolProf, 'x', 10, [0.46, 0.48, 0.50], { rotY: Math.PI * 0.5, spec: 0.28, heat: 0.24 });
  spool.addLathe(0.06, 0.285, -0.24, spoolProf, 'x', 10, [0.50, 0.52, 0.54], { rotY: Math.PI * 0.5, spec: 0.28, heat: 0.24 });

  // 6. Dark low-poly FPV quadcopter raised in launch/ready hover (~0.40m above the front crate top: y = 0.16 + 0.40 = 0.56m!)
  const drone = new MeshBuilder3D();
  const armTips = [[0.185, 0.185], [-0.185, 0.185], [0.185, -0.185], [-0.185, -0.185]];
  for (const [mx, mz] of armTips) {
    drone.addSmoothCapsule([mx * 0.20, 0.0, mz * 0.20], [mx, 0.008, mz], 0.013, 0.009, 5, CARBON, { spec: 0.32, heat: 0.46 });
    drone.addCylinder(mx, 0.022, mz, 0.021, 0.023, 0.030, 'y', 8, DARK_METAL, { spec: 0.44, heat: 0.90 });
  }
  drone.addBeveledBox(0, 0.010, 0, 0.20, 0.012, 0.088, CARBON, 0.004, { spec: 0.30 });
  drone.addBeveledBox(-0.01, 0.042, 0, 0.17, 0.010, 0.078, CARBON, 0.004, { spec: 0.30 });
  // Top LiPo battery + nose FPV camera
  drone.addBox(-0.02, 0.068, 0, 0.13, 0.038, 0.062, [0.12, 0.13, 0.14], { spec: 0.22, heat: 0.78 });
  drone.addBox(0.105, 0.030, 0, 0.036, 0.032, 0.034, DARK_METAL, { spec: 0.48, heat: 0.60 });
  // Aft matte-dark cylindrical fiber-optic payout canister (matte grey-slate, no neon!)
  drone.addCylinder(-0.13, 0.030, 0, 0.028, 0.030, 0.13, 'x', 8, [0.22, 0.24, 0.26], { spec: 0.30, heat: 0.36 });
  // Underslung PG-7V warhead
  const pg7Prof = [
    [-0.15, 0.011, [0.18, 0.20, 0.16]],
    [-0.07, 0.014, [0.20, 0.24, 0.16]],
    [-0.01, 0.034, [0.22, 0.25, 0.17]],
    [ 0.05, 0.034, [0.22, 0.25, 0.17]],
    [ 0.13, 0.013, [0.42, 0.28, 0.16]],
    [ 0.17, 0.004, [0.48, 0.32, 0.18]]
  ];
  drone.addLathe(0.01, -0.044, 0, pg7Prof, 'x', 8, [0.21, 0.24, 0.17], { spec: 0.32, heat: 0.50 });

  // Dark matte spinning rotor discs + crisp dark blades (`animRole: 'rotor'`)
  const rotors = new MeshBuilder3D();
  const darkRotorDisc = [0.13, 0.14, 0.16];
  const darkRotorBlade = [0.20, 0.22, 0.24];
  for (const [mx, mz] of armTips) {
    rotors.addCylinder(mx, 0, mz, 0.115, 0.115, 0.003, 'y', 12, darkRotorDisc, { spec: 0.28 });
    rotors.addBox(mx, 0.003, mz, 0.215, 0.003, 0.016, darkRotorBlade, { spec: 0.32 });
    rotors.addBox(mx, 0.003, mz, 0.016, 0.003, 0.215, darkRotorBlade, { spec: 0.32 });
  }

  return new UnitRig3D('fpv_fiber', [
    new RigNode3D('hull', hull),
    new RigNode3D('fiber_canopy', canopy, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('fiber_crew_upper', crewUpper, { parent: 'hull' }),
    new RigNode3D('fiber_crew_legs', crewLegs, { parent: 'hull', xrayEnemyLegs: true }),
    new RigNode3D('fiber_spool', spool, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('drone_body', drone, { parent: 'hull', pivot: [0.48, 0.56, 0.0], animRole: 'hover', hoverAmp: 0.035, sectorIdx: 2 }),
    new RigNode3D('drone_rotors', rotors, { parent: 'drone_body', pivot: [0, 0.040, 0], animRole: 'rotor' })
  ], {
    sectorCenters: [[-0.13, 0.85, 0.0], [0.06, 0.22, -0.24], [0.48, 0.56, 0.0], [-0.56, 0.12, 0.0]],
    boundsRadius: 0.94,
    camDist: 3.4,
    camHeight: 1.5,
    fpvCrewReady: true,
    fiberVariant3Active: true,
    fiberCrewCount: 2,
    fiberCanopyOpen4Sides: true,
    fiberThreadSegments: 5,
    fiberDroneCrateTopY: 0.16,
    fiberDroneHoverBaseY: 0.56,
    spoolFeedLocal: [0.06, 0.31, -0.24],
    droneFiberAnchorLocal: [-0.14, 0.025, 0.0]
  });
}

/**
 * Stage 2.2 Node 1: Mobile 2-man foot UAV / Fiber-UAV team on standard articulated infantry
 * march/turn kinematics (ZERO stationary canopies, nets, crates, sandbags, berms, or ground props!).
 *   - Soldier 1: UAV operator with rugged tablet/controller & compact backpack whip antenna
 *   - Soldier 2: Security cover rifleman with assault rifle
 *   - Compact hovering quadcopter (~0.40m wingspan) smoothly following the team
 *   - Fiber-UAV (`isFiber`): compact aft spool canister + thin matte-grey optical tether descending from drone
 */
function buildMobileUavCrewRig(pal, isFiber = false) {
  const s = 1.0;
  const hipY = COMPACT_SOLDIER_METRICS.hipY * s;
  const hipZ = 0.042 * s;
  const nodes = [new RigNode3D('hull', new Float32Array(0))];

  const crewSpecs = [
    { name: 'soldier_1', x: -0.20, z: -0.22, rot:  0.14, isOperator: true,  w: 'rifle', hp: -1,   col: [-0.14, -0.14] },
    { name: 'soldier_2', x:  0.22, z:  0.22, rot: -0.20, isOperator: false, w: 'rifle', hp: 0.45, col: [ 0.14,  0.14] }
  ];

  for (let idx = 0; idx < crewSpecs.length; idx++) {
    const sp = crewSpecs[idx];
    const torsoMb = new MeshBuilder3D();
    torsoMb.addSoldierUpperBody3D(pal, {
      scale: s,
      weapon: sp.isOperator ? 'none' : sp.w,
      roleIdx: idx,
      assaultBackpack: sp.isOperator
    });
    if (sp.isOperator) {
      // Rugged tablet/RC controller held forward + slim backpack whip antenna
      torsoMb.addBeveledBox(0.145 * s, 0.155 * s, 0.0, 0.068 * s, 0.022 * s, 0.112 * s, [0.12, 0.14, 0.16], 0.005, {
        rotZ: 0.34,
        spec: 0.28,
        heat: 0.42
      });
      torsoMb.addBox(0.148 * s, 0.167 * s, 0.0, 0.048 * s, 0.006 * s, 0.088 * s, [0.20, 0.34, 0.42], {
        rotZ: 0.34,
        spec: 0.55,
        heat: 0.55
      });
      // Compact vertical radio whip antenna rising from operator backpack
      torsoMb.addCylinder(-0.115 * s, 0.365 * s, -0.055 * s, 0.004, 0.0025, 0.28 * s, 'y', 5, [0.36, 0.38, 0.42], { spec: 0.40 });
      if (isFiber) {
        // Compact hip/pack matte-grey fiber-optic spool drum on operator's pack
        torsoMb.addCylinder(-0.118 * s, 0.145 * s, 0.052 * s, 0.036 * s, 0.036 * s, 0.064 * s, 'z', 8, [0.46, 0.48, 0.52], { spec: 0.32 });
      }
    }

    const legLMb = new MeshBuilder3D();
    legLMb.addSoldierFullLeg3D(pal, { scale: s, combatCrouch: false });
    const legRMb = new MeshBuilder3D();
    legRMb.addSoldierFullLeg3D(pal, { scale: s, combatCrouch: false });

    const common = { minHpRatio: sp.hp, soldierIdx: idx, basePose: 'stand', flankSide: 0, hipY, combatCrouch: false, weaponKind: sp.w };
    nodes.push(new RigNode3D(sp.name, new Float32Array(0), {
      parent: 'hull',
      pivot: [sp.x, 0.0, sp.z],
      baseRot: [0, sp.rot, 0],
      animRole: 'squad_soldier',
      colShift: sp.col,
      ...common
    }));
    nodes.push(new RigNode3D(`${sp.name}_torso`, torsoMb, {
      parent: sp.name,
      pivot: [0, hipY, 0],
      animRole: 'soldier_torso',
      submeshPart: 'torso',
      ...common
    }));
    nodes.push(new RigNode3D(`${sp.name}_leg_l`, legLMb, {
      parent: sp.name,
      pivot: [0, hipY, -hipZ],
      animRole: 'soldier_leg_l',
      submeshPart: 'legL',
      ...common
    }));
    nodes.push(new RigNode3D(`${sp.name}_leg_r`, legRMb, {
      parent: sp.name,
      pivot: [0, hipY, hipZ],
      animRole: 'soldier_leg_r',
      submeshPart: 'legR',
      ...common
    }));
  }

  // Compact realistic ~0.40m quadcopter hovering cleanly above the 2-man operator team
  const drone = new MeshBuilder3D();
  const armTips = [[0.115, 0.115], [-0.115, 0.115], [0.115, -0.115], [-0.115, -0.115]];
  for (const [mx, mz] of armTips) {
    drone.addSmoothCapsule([mx * 0.22, 0.0, mz * 0.22], [mx, 0.005, mz], 0.0085, 0.006, 5, CARBON, { spec: 0.36, heat: 0.44 });
    drone.addCylinder(mx, 0.014, mz, 0.014, 0.015, 0.020, 'y', 8, DARK_METAL, { spec: 0.48, heat: 0.88 });
  }
  drone.addBeveledBox(0, 0.006, 0, 0.125, 0.008, 0.056, CARBON, 0.003, { spec: 0.34 });
  drone.addBeveledBox(-0.006, 0.028, 0, 0.108, 0.007, 0.050, CARBON, 0.003, { spec: 0.34 });
  // Compact top LiPo battery + nose FPV camera
  drone.addBox(-0.012, 0.044, 0, 0.082, 0.024, 0.040, [0.13, 0.14, 0.16], { spec: 0.24, heat: 0.78 });
  drone.addBox(0.066, 0.020, 0, 0.022, 0.020, 0.022, DARK_METAL, { spec: 0.50, heat: 0.58 });
  if (isFiber) {
    // Compact aft cylindrical fiber-optic payout canister + thin subtle optical fiber filament descending toward operator
    drone.addCylinder(-0.082, 0.018, 0, 0.019, 0.021, 0.086, 'x', 8, [0.36, 0.40, 0.44], { spec: 0.38, heat: 0.34 });
    drone.addSmoothCapsule([-0.085, 0.004, 0.0], [-0.145, -0.22, -0.06], 0.0028, 0.0025, 4, [0.58, 0.62, 0.68], { spec: 0.50 });
    drone.addSmoothCapsule([-0.145, -0.22, -0.06], [-0.195, -0.44, -0.14], 0.0025, 0.0022, 4, [0.52, 0.56, 0.62], { spec: 0.45 });
  } else {
    // Compact VTX rear antenna mast
    drone.addSmoothCapsule([-0.060, 0.024, 0], [-0.105, 0.072, 0], 0.003, 0.0025, 4, DARK_METAL);
  }
  // Compact underslung PG-7V warhead scaled to 0.40m airframe
  drone.addCylinder(0.005, -0.026, 0, 0.014, 0.020, 0.16, 'x', 8, [0.22, 0.25, 0.17], { spec: 0.36, heat: 0.46 });

  const rotors = new MeshBuilder3D();
  for (const [mx, mz] of armTips) {
    rotors.addCylinder(mx, 0, mz, 0.072, 0.072, 0.0025, 'y', 10, ROTOR_BLUR, { spec: 0.42 });
    rotors.addBox(mx, 0.002, mz, 0.132, 0.002, 0.010, [0.34, 0.36, 0.40], { spec: 0.48 });
  }

  nodes.push(
    new RigNode3D('drone_body', drone, { parent: 'hull', pivot: [0.02, 0.96, 0.0], animRole: 'hover', hoverAmp: 0.032, sectorIdx: 2 }),
    new RigNode3D('drone_rotors', rotors, { parent: 'drone_body', pivot: [0, 0.026, 0], animRole: 'rotor' })
  );

  return new UnitRig3D(isFiber ? 'fpv_fiber' : 'fpv', nodes, {
    sectorCenters: [[-0.20, 0.35, -0.22], [0.22, 0.35, 0.22], [0.02, 0.96, 0.0], [0.0, 0.20, 0.0]],
    boundsRadius: 0.68,
    camDist: 3.3,
    camHeight: 1.45,
    fpvCrewReady: true,
    mobileUavFootTeam: true,
    droneWingspanM: 0.37,
    hasStationaryCanopy: false,
    soldierSubmeshCount: 3,
    soldierSubmeshParts: ['torso', 'legL', 'legR']
  });
}

function buildFpvRig(pal, isFiber = false) {
  return buildMobileUavCrewRig(pal, isFiber);
}

// ── 3. Autonomous AI Loitering Munition ("Ланцет" — Smooth Lathe Fuselage + Airfoil Double X-Wings!) ──

function buildAiDroneRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'fpv');
  const lancet = new MeshBuilder3D();
  const bodyCol = [0.44, 0.47, 0.50];
  const fusProf = [
    [-0.42, 0.018], [-0.30, 0.046], [-0.08, 0.062], [0.22, 0.060], [0.34, 0.042], [0.40, 0.014, [0.12, 0.16, 0.22]]
  ];
  lancet.addLathe(0, 0, 0, fusProf, 'x', 12, bodyCol, { spec: 0.44, heat: 0.62 });
  // Smooth optical target seeker dome at nose
  lancet.addSmoothEllipsoid(0.39, 0, 0, 0.036, 0.034, 0.034, [0.11, 0.15, 0.20], { rings: 5, segs: 10, spec: 0.88, heat: 0.72 });
  // Signature double cruciform swept X-wings (front & rear!)
  for (const [wx, span, ch] of [[0.06, 0.78, 0.14], [-0.24, 0.50, 0.11]]) {
    lancet.addBox(wx, 0, 0, ch, 0.016, span, [0.50, 0.53, 0.56], { rotX:  0.785, taperTopZ: 0.72, spec: 0.42 });
    lancet.addBox(wx, 0, 0, ch, 0.016, span, [0.50, 0.53, 0.56], { rotX: -0.785, taperTopZ: 0.72, spec: 0.42 });
  }
  // Pusher propeller blur disc at tail
  lancet.addCylinder(-0.44, 0, 0, 0.12, 0.12, 0.005, 'x', 12, ROTOR_BLUR, { spec: 0.46 });
  lancet.addBox(0.10, 0.062, 0, 0.13, 0.014, 0.07, pal.iff);
  nodes.push(new RigNode3D('lancet', lancet, { parent: 'hull', pivot: [0.06, 1.12, 0.02], animRole: 'hover', sectorIdx: 2 }));
  return new UnitRig3D('aid', nodes, { boundsRadius: 1.2, camDist: 3.7, camHeight: 1.65 });
}

// ── 4. Fixed-Wing Recon UAV ("Орлан-10" / ZALA Aero — Smooth Lathe Fuselage,
//       Cambered Airfoil Wing with Winglets, V-Tail, EO/FLIR Gimbal & Nose Prop!) ──

function buildReconUavRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'rec');
  const uav = new MeshBuilder3D();
  // Crisp bright sky-white/light-grey fixed-wing airframe unmistakable from top-down WARNO zoom!
  const airframe = [0.80, 0.84, 0.88];
  const airframeDark = [0.58, 0.62, 0.66];

  // Sleek spindle-shaped aerodynamic Orlan-10 fuselage via Lathe (smooth Phong normals!)
  const fusProf = [
    [-0.56, 0.014, airframeDark],
    [-0.36, 0.024, airframe],
    [-0.14, 0.044, airframe],
    [ 0.06, 0.068, airframe],
    [ 0.24, 0.066, airframe],
    [ 0.38, 0.046, airframeDark],
    [ 0.45, 0.016, DARK_METAL]
  ];
  uav.addLathe(0, 0, 0, fusProf, 'x', 14, airframe, { spec: 0.44, heat: 0.56 });

  // Spinning puller propeller motion-blur disc + spinner cone on nose (+X)
  uav.addCylinder(0.47, 0, 0, 0.125, 0.125, 0.004, 'x', 14, ROTOR_BLUR, { spec: 0.52 });
  uav.addBox(0.472, 0, 0, 0.004, 0.23, 0.016, [0.32, 0.34, 0.38]);

  // Extra-wide bright cambered airfoil main wing with upturned winglets!
  uav.addAirfoilWing(0.10, 0.048, 0, 0.24, 0.14, 0.78, 0.032, -0.06, 0.04, [0.84, 0.88, 0.91], {
    winglets: true,
    spec: 0.40,
    heat: 0.30
  });
  // Crisp wingtip tactical recognition bands
  uav.addBox(0.06, 0.092,  0.62, 0.14, 0.014, 0.12, pal.iff);
  uav.addBox(0.06, 0.092, -0.62, 0.14, 0.014, 0.12, pal.iff);

  // Aerodynamic V-Tail / classic stabilizer empennage at rear (-X)
  uav.addAirfoilWing(-0.48, 0.02, 0, 0.12, 0.07, 0.25, 0.016, -0.05, 0.13, airframeDark, { spec: 0.36 });
  // Vertical tail fin
  uav.addBox(-0.49, 0.10, 0, 0.13, 0.16, 0.014, airframeDark, { rotZ: -0.24, taperTopX: 0.58, spec: 0.38 });

  // Gyro-stabilized EO/FLIR optical turret ball smoothly sculpted under belly!
  uav.addSmoothEllipsoid(0.16, -0.072, 0, 0.058, 0.054, 0.054, [0.15, 0.17, 0.19], { rings: 6, segs: 12, spec: 0.72, heat: 0.85 });
  uav.addSmoothEllipsoid(0.21, -0.078, 0, 0.020, 0.024, 0.024, [0.14, 0.62, 0.56], { rings: 5, segs: 8, spec: 0.96, heat: 0.90 });

  nodes.push(new RigNode3D('recon_uav', uav, { parent: 'hull', pivot: [0.05, 1.18, 0.0], animRole: 'hover', sectorIdx: 2 }));
  return new UnitRig3D('rec', nodes, { boundsRadius: 1.28, camDist: 3.9, camHeight: 1.7 });
}

// ── 5. Heavy 6-Rotor Bomber Hexacopter ("Баба-Яга" — Smooth Sculpted Cowling,
//       Thermal Gimbal, Landing Skids, 2 Finned 82mm Lathe Bombs & 6 Blur Discs!) ──

function buildBomberRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'bmb');
  const hex = new MeshBuilder3D();
  // Streamlined molded central carbon shell + twin battery pod
  hex.addSmoothEllipsoid(0, 0.055, 0, 0.22, 0.068, 0.20, CARBON, { rings: 6, segs: 12, spec: 0.42, heat: 0.82 });
  hex.addSmoothEllipsoid(0, 0.11, 0, 0.14, 0.042, 0.12, [0.14, 0.15, 0.17], { rings: 5, segs: 10, spec: 0.34, heat: 0.78 });
  // Forward gyro-stabilized thermal camera gimbal ball
  hex.addSmoothEllipsoid(0.20, -0.01, 0, 0.044, 0.042, 0.042, DARK_METAL, { rings: 5, segs: 10, spec: 0.75, heat: 0.84 });
  hex.addSmoothEllipsoid(0.24, -0.012, 0, 0.015, 0.018, 0.018, [0.14, 0.52, 0.64], { rings: 4, segs: 8, spec: 0.94 });

  // 6 tapered carbon tubular arms + cross braces + brushless motors
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    hex.addSmoothCapsule([ca * 0.14, 0.045, sa * 0.14], [ca * 0.43, 0.052, sa * 0.43], 0.015, 0.011, 6, CARBON, { spec: 0.40 });
    hex.addCylinder(ca * 0.43, 0.066, sa * 0.43, 0.026, 0.028, 0.038, 'y', 10, DARK_METAL, { spec: 0.55, heat: 0.94 });
  }
  // Wide tubular landing skids with diagonal struts
  for (const side of [-0.18, 0.18]) {
    hex.addSmoothCapsule([-0.24, -0.15, side], [0.24, -0.15, side], 0.011, 0.011, 6, DARK_METAL);
    hex.addSmoothCapsule([-0.10, -0.15, side], [-0.08, 0.02, side * 0.55], 0.009, 0.009, 5, DARK_METAL);
    hex.addSmoothCapsule([ 0.10, -0.15, side], [ 0.08, 0.02, side * 0.55], 0.009, 0.009, 5, DARK_METAL);
  }
  // Revolver bomb-drop drum + TWO sculpted Lathe finned 82mm mortar bombs!
  hex.addCylinder(0, -0.025, 0, 0.08, 0.08, 0.18, 'x', 8, DARK_METAL, { spec: 0.45 });
  const bombProf = [
    [-0.15, 0.014], [-0.08, 0.016], [-0.01, 0.038], [0.06, 0.036], [0.12, 0.016], [0.15, 0.005, [0.68, 0.54, 0.20]]
  ];
  for (const side of [-0.085, 0.085]) {
    hex.addLathe(0.01, -0.072, side, bombProf, 'x', 10, [0.22, 0.27, 0.18], { spec: 0.36, heat: 0.45 });
    hex.addBox(-0.14, -0.072, side, 0.055, 0.075, 0.007, [0.30, 0.28, 0.24]);
    hex.addBox(-0.14, -0.072, side, 0.055, 0.007, 0.075, [0.30, 0.28, 0.24]);
  }
  // 6 soft motion-blur rotor discs
  const rotors = new MeshBuilder3D();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const rx = Math.cos(a) * 0.43, rz = Math.sin(a) * 0.43;
    rotors.addCylinder(rx, 0, rz, 0.152, 0.152, 0.004, 'y', 16, ROTOR_BLUR, { spec: 0.46 });
    rotors.addBox(rx, 0.003, rz, 0.28, 0.003, 0.016, [0.36, 0.39, 0.42], { spec: 0.52 });
  }
  nodes.push(
    new RigNode3D('bomber_hex', hex, { parent: 'hull', pivot: [0.05, 1.15, 0.02], animRole: 'hover', sectorIdx: 2 }),
    new RigNode3D('bomber_rotors', rotors, { parent: 'bomber_hex', pivot: [0, 0.090, 0], animRole: 'rotor' })
  );
  return new UnitRig3D('bmb', nodes, { boundsRadius: 1.25, camDist: 3.9, camHeight: 1.7 });
}

// ── 6. Cruise Missile (Крылатая ракета: стелс-фюзеляж, раскрытые крылья, сопло) ─

function buildCruiseMissileRig(pal) {
  const body = new MeshBuilder3D();
  // Stealth faceted fuselage body + ventral air intake
  body.addBeveledBox(0.0, 0.0, 0, 1.44, 0.20, 0.22, [0.64, 0.68, 0.72], 0.04, { spec: 0.56, heat: 0.65 });
  body.addCylinder(0.54, 0, 0, 0.115, 0.115, 0.14, 'x', 10, pal.iff, { heat: 0.35 });
  body.addBox(-0.16, -0.13, 0, 0.44, 0.09, 0.12, DARK_METAL, { spec: 0.45 });

  // Sector 0: Stealth Terrain-Matching Optical/Radar Seeker Nose Cone
  const nose = new MeshBuilder3D();
  nose.addCylinder(0.88, 0, 0, 0.015, 0.11, 0.36, 'x', 10, [0.22, 0.24, 0.28], { spec: 0.72, heat: 0.84 });
  nose.addBox(0.76, -0.07, 0, 0.12, 0.04, 0.09, [0.16, 0.68, 0.88], { spec: 0.92, heat: 0.65 });

  // Sector 1: Swept Foldable Long-Range Cruise Wings
  const wings = new MeshBuilder3D();
  wings.addBox(0.02, 0.01,  0.46, 0.26, 0.032, 0.84, [0.58, 0.62, 0.66], { rotY: -0.24, spec: 0.52 });
  wings.addBox(0.02, 0.01, -0.46, 0.26, 0.032, 0.84, [0.58, 0.62, 0.66], { rotY:  0.24, spec: 0.52 });
  wings.addBox(-0.08, 0.03,  0.76, 0.16, 0.018, 0.12, pal.iff);
  wings.addBox(-0.08, 0.03, -0.76, 0.16, 0.018, 0.12, pal.iff);

  // Sector 2: Cruciform Swept Tail Stabilizers + GPS/GLONASS Spine Antenna
  const tail = new MeshBuilder3D();
  tail.addBox(-0.62, 0, 0, 0.20, 0.028, 0.58, [0.52, 0.56, 0.60], { spec: 0.48 });
  tail.addBox(-0.62, 0.16, 0, 0.22, 0.30, 0.028, [0.52, 0.56, 0.60], { rotZ: -0.22 });
  tail.addBox(0.18, 0.12, 0, 0.24, 0.03, 0.08, [0.85, 0.88, 0.92], { spec: 0.6 });

  // Sector 3: Turbojet Nozzle + Blazing Afterburner Exhaust Cone
  const exhaust = new MeshBuilder3D();
  exhaust.addCylinder(-0.76, 0, 0, 0.085, 0.10, 0.16, 'x', 10, GUN_STEEL, { spec: 0.7, heat: 0.98 });
  exhaust.addCylinder(-0.98, 0, 0, 0.082, 0.01, 0.34, 'x', 8, [1.0, 0.56, 0.12], { spec: 0.2, heat: 1.0 });

  return new UnitRig3D('crm', [
    new RigNode3D('hull', body, { pivot: [0, 0.68, 0], animRole: 'hover' }),
    new RigNode3D('crm_nose', nose, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('crm_wings', wings, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('crm_tail', tail, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('crm_exhaust', exhaust, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.84, 0.68, 0], [0.02, 0.70, 0.52], [-0.58, 0.84, 0], [-0.88, 0.68, 0]],
    boundsRadius: 1.28,
    camDist: 3.9,
    camHeight: 1.45
  });
}

// ── 7. Orbital Recon Satellite (Спутник: золотая фольга, солнечные крылья, РЛС) ──

function buildSatelliteRig(pal) {
  const bus = new MeshBuilder3D();
  // Vivid bright-gold (#FFD700) Kapton MLI thermal-foil octagonal spacecraft bus + star-trackers
  bus.addCylinder(0, 0, 0, 0.32, 0.32, 0.66, 'x', 8, [1.0, 0.843, 0.04], { spec: 0.96, heat: 0.92 });
  bus.addCylinder(0.34, 0, 0, 0.24, 0.30, 0.10, 'x', 8, [0.98, 0.78, 0.14], { spec: 0.90, heat: 0.82 });
  bus.addBox(-0.14, 0.31, 0, 0.22, 0.06, 0.30, [1.0, 0.92, 0.36], { heat: 0.96 });
  // Attitude reaction thrusters on bus corners
  for (const [tx, tz] of [[-0.28, 0.24], [-0.28, -0.24]]) {
    bus.addCylinder(tx, 0, tz, 0.035, 0.045, 0.12, 'x', 6, GUN_STEEL, { heat: 0.88 });
  }

  // Sector 0: Nadir Optical Spy Telescope Barrel & Bright Golden Aperture Ring
  const optics = new MeshBuilder3D();
  optics.addCylinder(0.18, -0.28, 0, 0.15, 0.17, 0.38, 'y', 10, DARK_METAL, { spec: 0.72, heat: 0.56 });
  optics.addCylinder(0.18, -0.48, 0, 0.14, 0.14, 0.05, 'y', 10, [1.0, 0.88, 0.18], { spec: 0.98, heat: 0.98 });
  optics.addCylinder(0.18, -0.14, 0, 0.19, 0.19, 0.09, 'y', 10, [1.0, 0.843, 0.0], { spec: 0.94, heat: 0.88 });

  // Sector 1: Sprawling Twin Deep-Blue Photovoltaic Solar Array Wings with Silver Truss!
  const solar = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    solar.addCylinder(0, 0, side * 0.44, 0.024, 0.024, 0.42, 'z', 6, [0.74, 0.77, 0.82], { spec: 0.7 });
    solar.addBox(0, 0, side * 1.02, 0.48, 0.028, 1.02, [0.10, 0.26, 0.58], { rotX: side * 0.16, spec: 0.88, heat: 0.45 });
    for (const gx of [-0.14, 0.0, 0.14]) {
      solar.addBox(gx, 0.02, side * 1.02, 0.018, 0.014, 1.02, [0.78, 0.84, 0.92], { rotX: side * 0.16 });
    }
    for (const gz of [0.68, 1.02, 1.36]) {
      solar.addBox(0, 0.02, side * gz, 0.48, 0.014, 0.022, [0.78, 0.84, 0.92], { rotX: side * 0.16 });
    }
  }

  // Sector 2: Rotating High-Gain SAR Telemetry Parabolic Dish (`animRole: 'radar'`)!
  const dish = new MeshBuilder3D();
  dish.addCylinder(0, 0.12, 0, 0.03, 0.04, 0.24, 'y', 6, GUN_STEEL);
  dish.addCylinder(0.06, 0.28, 0, 0.24, 0.04, 0.10, 'x', 12, [0.90, 0.92, 0.96], { rotZ: 0.42, spec: 0.72, heat: 0.55 });
  dish.addCylinder(0.22, 0.34, 0, 0.02, 0.02, 0.16, 'x', 6, [0.92, 0.68, 0.20], { rotZ: 0.42 });

  // Sector 3: Rear Orbital Maneuvering Engine Bell + Radiators
  const engine = new MeshBuilder3D();
  engine.addCylinder(-0.42, 0, 0, 0.08, 0.16, 0.24, 'x', 10, GUN_STEEL, { spec: 0.7, heat: 0.92 });
  engine.addBox(-0.34, 0.22, 0, 0.24, 0.18, 0.03, [0.82, 0.85, 0.88], { heat: 0.76 });

  return new UnitRig3D('sat', [
    new RigNode3D('hull', bus, { pivot: [0, 0.82, 0], animRole: 'hover' }),
    new RigNode3D('sat_optics', optics, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('sat_solar', solar, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('sat_dish', dish, { parent: 'hull', pivot: [-0.08, 0.28, 0], animRole: 'radar', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('sat_engine', engine, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.18, 0.48, 0], [0.0, 0.82, 0.96], [-0.06, 1.16, 0], [-0.42, 0.82, 0]],
    boundsRadius: 1.56,
    camDist: 4.7,
    camHeight: 1.75
  });
}

// ── 8. Attack Helicopter (Ударный вертолёт Ка-52 / Apache с винтами, пушкой и ПТУР) ──

function buildHeliRig(pal) {
  const hull = new MeshBuilder3D();
  // Armored sleek fuselage + stepped glass tandem cockpit
  hull.addBeveledBox(0.06, 0.16, 0, 1.12, 0.32, 0.38, pal.hull, 0.04, { topCol: pal.hullLight, spec: 0.40, heat: 0.65 });
  hull.addBox(0.58, 0.20, 0, 0.38, 0.22, 0.30, GLASS, { rotZ: -0.32, spec: 0.88, heat: 0.50 });
  // Armored Tricycle Landing Gear Skids/Wheels
  for (const [gx, gz] of [[0.46, 0.0], [-0.14, 0.24], [-0.14, -0.24]]) {
    hull.addCylinder(gx, -0.06, gz, 0.018, 0.022, 0.18, 'y', 5, DARK_METAL);
    hull.addWheel(gx, -0.15, gz, 0.068, 0.055, GUN_STEEL, { segs: 12 });
  }
  // Tail boom + swept vertical stabilizer + horizontal tailplane + IFF stripes
  hull.addCylinder(-0.80, 0.20, 0, 0.058, 0.115, 0.96, 'x', 8, pal.hull, { heat: 0.42 });
  hull.addBox(-1.22, 0.35, 0, 0.24, 0.38, 0.045, pal.turret, { rotZ: -0.26 });
  hull.addBox(-1.08, 0.24, 0, 0.16, 0.03, 0.56, pal.turret);
  hull.addBox(-0.82, 0.22,  0.09, 0.24, 0.08, 0.025, pal.iff);
  hull.addBox(-0.82, 0.22, -0.09, 0.24, 0.08, 0.025, pal.iff);
  // Mast hub + top mast-mounted Longbow/Arbalet radar sphere
  hull.addCylinder(0.04, 0.46, 0, 0.042, 0.054, 0.32, 'y', 8, DARK_METAL);
  hull.addCylinder(0.04, 0.72, 0, 0.14, 0.16, 0.10, 'y', 10, [0.26, 0.30, 0.28], { spec: 0.55, heat: 0.48 });

  // Sector 0: Nose FLIR/Radar Targeting Ball + Articulated 30mm Chin Autocannon (`turret`)!
  const chinGun = new MeshBuilder3D();
  chinGun.addHemisphere(0.04, 0.08, 0, 0.095, 5, 10, DARK_METAL, 0.75, 0.74, true);
  chinGun.addCylinder(0.14, 0.08, 0, 0.036, 0.036, 0.04, 'x', 8, [0.16, 0.68, 0.88], { spec: 0.95 });
  chinGun.addCylinder(0.18, -0.04, 0, 0.020, 0.024, 0.48, 'x', 7, GUN_STEEL, { spec: 0.65, heat: 0.88 });

  // Sector 1: Stub Weapon Wings with 20-Shot S-8 Rocket Pods & 4 Vikhr/Hellfire ATGMs!
  const weapons = new MeshBuilder3D();
  weapons.addBox(0.02, 0.14, 0, 0.34, 0.048, 1.18, pal.turret, { spec: 0.38 });
  for (const side of [-1, 1]) {
    weapons.addCylinder(0.06, 0.06, side * 0.36, 0.068, 0.068, 0.38, 'x', 8, DARK_METAL, { heat: 0.58 });
    weapons.addCylinder(0.04, 0.07, side * 0.52, 0.024, 0.024, 0.44, 'x', 6, [0.80, 0.82, 0.84]);
    weapons.addCylinder(0.04, 0.02, side * 0.52, 0.024, 0.024, 0.44, 'x', 6, [0.80, 0.82, 0.84]);
  }

  // Sector 2: Coaxial Counter-Rotating 3D Rotor Blades!
  const rotor = new MeshBuilder3D();
  rotor.addBox(0, 0, 0, 1.84, 0.018, 0.075, DARK_METAL, { spec: 0.45 });
  rotor.addBox(0, 0, 0, 0.075, 0.018, 1.84, DARK_METAL, { spec: 0.45 });
  rotor.addBox(0, 0.12, 0, 1.66, 0.016, 0.068, [0.22, 0.24, 0.28], { rotY: 0.5 });
  rotor.addBox(0, 0.12, 0, 0.068, 0.016, 1.66, [0.22, 0.24, 0.28], { rotY: 0.5 });

  // Sector 3: Twin Turboshaft Engine Nacelles & IR Suppressor Exhausts (blazing white in FLIR!)
  const engines = new MeshBuilder3D();
  for (const side of [-0.24, 0.24]) {
    engines.addCylinder(-0.10, 0.28, side, 0.092, 0.105, 0.54, 'x', 8, shadeCol(pal.hull, 0.80), { heat: 0.98 });
    engines.addBox(-0.38, 0.28, side, 0.10, 0.12, 0.12, DARK_METAL, { heat: 1.0 });
  }

  return new UnitRig3D('hel', [
    new RigNode3D('hull', hull, { pivot: [0, 0.48, 0], animRole: 'hover' }),
    new RigNode3D('chin_gun', chinGun, { parent: 'hull', pivot: [0.72, 0.04, 0], animRole: 'turret', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('weapon_wings', weapons, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('main_rotor', rotor, { parent: 'hull', pivot: [0.04, 0.54, 0], animRole: 'rotor', sectorIdx: 2 }),
    new RigNode3D('turboshafts', engines, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.76, 0.56, 0], [0.04, 0.58, 0.50], [0.04, 1.10, 0], [-0.28, 0.76, 0]],
    boundsRadius: 1.50,
    camDist: 4.5,
    camHeight: 1.75
  });
}

// ── 9. Strategic Heavy Bomber (Стратегический бомбардировщик Ту-160 / B-1B) ─

function buildBomberJetRig(pal) {
  const jet = new MeshBuilder3D();
  // Blended supersonic fuselage spine + chined forward body
  jet.addCylinder(0, 0, 0, 0.13, 0.15, 1.78, 'x', 10, [0.76, 0.79, 0.82], { spec: 0.54, heat: 0.65 });
  jet.addBeveledBox(0.12, -0.02, 0, 1.05, 0.16, 0.46, [0.72, 0.75, 0.79], 0.04, { spec: 0.50 });
  jet.addBox(0.70, 0.11, 0, 0.30, 0.09, 0.18, GLASS, { rotZ: -0.18, spec: 0.90, heat: 0.48 });

  // Sector 0: Sharp Supersonic Radome Nose Cone + In-Flight Refueling Probe
  const nose = new MeshBuilder3D();
  nose.addCylinder(1.06, 0, 0, 0.012, 0.13, 0.42, 'x', 10, [0.36, 0.40, 0.45], { spec: 0.62, heat: 0.72 });
  nose.addCylinder(0.92, 0.11, 0, 0.012, 0.014, 0.22, 'x', 6, GUN_STEEL);

  // Sector 1: Variable-Sweep Supersonic Wings + Under-Belly Cruise Missiles!
  const wings = new MeshBuilder3D();
  wings.addBox(-0.08, -0.01,  0.62, 0.48, 0.045, 1.18, [0.72, 0.75, 0.79], { rotY: -0.38, spec: 0.52 });
  wings.addBox(-0.08, -0.01, -0.62, 0.48, 0.045, 1.18, [0.72, 0.75, 0.79], { rotY:  0.38, spec: 0.52 });
  wings.addBox(-0.30, 0.02,  1.06, 0.24, 0.022, 0.16, pal.iff);
  wings.addBox(-0.30, 0.02, -1.06, 0.24, 0.022, 0.16, pal.iff);
  // Twin rotary-bay stealth cruise missiles slung beneath fuselage
  for (const side of [-0.14, 0.14]) {
    wings.addCylinder(0.10, -0.14, side, 0.042, 0.042, 0.68, 'x', 8, [0.42, 0.46, 0.50], { heat: 0.55 });
  }

  // Sector 2: Tall Swept Cruciform T-Tail Stabilizer
  const tail = new MeshBuilder3D();
  tail.addBox(-0.74, 0.26, 0, 0.36, 0.46, 0.048, [0.70, 0.73, 0.77], { rotZ: -0.30, spec: 0.50 });
  tail.addBox(-0.78, 0.26, 0, 0.24, 0.036, 0.74, [0.68, 0.71, 0.75], { spec: 0.48 });

  // Sector 3: Quad Underwing Engine Nacelles + Blazing Orange Afterburners!
  const engines = new MeshBuilder3D();
  for (const side of [-0.30, 0.30, -0.50, 0.50]) {
    engines.addCylinder(-0.24, -0.11, side, 0.068, 0.078, 0.52, 'x', 8, DARK_METAL, { spec: 0.6, heat: 0.98 });
    engines.addCylinder(-0.56, -0.11, side, 0.056, 0.015, 0.22, 'x', 7, [1.0, 0.56, 0.14], { heat: 1.0 });
  }

  return new UnitRig3D('sbm', [
    new RigNode3D('hull', jet, { pivot: [0, 0.74, 0], animRole: 'hover' }),
    new RigNode3D('sbm_nose', nose, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('sbm_wings', wings, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('sbm_tail', tail, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('sbm_engines', engines, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.96, 0.74, 0], [-0.08, 0.74, 0.72], [-0.74, 1.04, 0], [-0.46, 0.64, 0]],
    boundsRadius: 1.62,
    camDist: 4.8,
    camHeight: 1.80
  });
}

export function registerUavMeshes3D() {
  registerUnitRigBuilder('fpv', (pal) => buildFpvRig(pal, false));
  registerUnitRigBuilder('fpv_fiber', (pal) => buildFpvRig(pal, true));
  registerUnitRigBuilder('aid', buildAiDroneRig);
  registerUnitRigBuilder('rec', buildReconUavRig);
  registerUnitRigBuilder('bmb', buildBomberRig);
  registerUnitRigBuilder('crm', buildCruiseMissileRig);
  registerUnitRigBuilder('sat', buildSatelliteRig);
  registerUnitRigBuilder('hel', buildHeliRig);
  registerUnitRigBuilder('sbm', buildBomberJetRig);
}

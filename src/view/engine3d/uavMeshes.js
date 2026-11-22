// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 4: High-Detail 3D UAV Crew Dioramas,
// Operators in FPV Goggles, Hovering 4/6-Rotor Drones, Loitering Munitions,
// Cruise Missiles, Recon Satellites, Attack Helicopters & Heavy Bombers.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.12, 0.13, 0.15];
const GUN_STEEL = [0.19, 0.21, 0.23];
const LOG_WOOD = [0.29, 0.21, 0.13];
const SANDBAG = [0.40, 0.36, 0.28];
const CAMO_NET = [0.21, 0.26, 0.17];
const CARBON = [0.08, 0.09, 0.10];
const ROTOR_BLUR = [0.26, 0.28, 0.31];
const GLASS = [0.10, 0.20, 0.28];

/**
 * Shared 3D Battlefield UAV Launch Position Diorama:
 * Half-sunken timber dugout, curved sandbags, 2 operators in helmets & FPV goggles,
 * camo canopy on poles, relay antenna tripod / fiber spool, and battery cases.
 */
function buildUavCrewBaseNodes(pal, kind = 'fpv') {
  const base = new MeshBuilder3D();
  // Dugout timber bunker & earthen berm
  base.addBox(-0.18, 0.16, -0.14, 0.86, 0.32, 0.72, [0.26, 0.22, 0.17], { taperTopX: 0.9, taperTopZ: 0.9, heat: 0.12 });
  for (let i = -0.26; i <= 0.26; i += 0.13) {
    base.addCylinder(-0.18, 0.34, -0.14 + i, 0.052, 0.052, 0.80, 'x', 6, LOG_WOOD, { heat: 0.10 });
  }
  // Curved protective sandbag wall in front
  base.addSandbagRow(-0.62, 0.0, 0.44, 0.56, 0.44, 5, 2, SANDBAG, 0.06);
  base.addSandbagRow(0.56, 0.0, 0.44, 0.62, -0.24, 3, 2, SANDBAG, 0.06);

  // Two volumetric 3D UAV operators wearing helmets, chunky black FPV goggles & RC controllers!
  base.addSoldier3D(0.18, 0.0, 0.14, -0.35, pal, { scale: 0.96, pose: 'fpv_op' });
  base.addSoldier3D(-0.22, 0.0, 0.22, 0.28, pal, { scale: 0.92, pose: 'fpv_op' });

  // Faction IFF pennant on dugout
  base.addBox(-0.56, 0.26, 0.20, 0.04, 0.14, 0.24, pal.iff, { heat: 0.25 });

  // Sector 0: Stretched volumetric camouflage net canopy over 4 corner poles
  const canopy = new MeshBuilder3D();
  for (const [px, pz] of [[-0.58, -0.46], [0.22, -0.46], [-0.58, 0.24], [0.22, 0.24]]) {
    canopy.addCylinder(px, 0.32, pz, 0.015, 0.015, 0.64, 'y', 5, LOG_WOOD);
  }
  canopy.addBox(-0.18, 0.63, -0.11, 0.88, 0.035, 0.78, CAMO_NET, { spec: 0.08, heat: 0.12 });

  // Sector 1: Tall Relay Antenna Tripod Mast OR Glowing Optical-Fiber Spool Drum
  const mast = new MeshBuilder3D();
  if (kind === 'fpv_fiber') {
    // Oversized tactical fiber-optic cable drum + angled unspooling filament up to drone!
    mast.addBox(0.46, 0.14, -0.18, 0.28, 0.16, 0.28, [0.16, 0.20, 0.24]);
    mast.addCylinder(0.46, 0.28, -0.18, 0.13, 0.13, 0.22, 'x', 10, [0.18, 0.76, 0.98], { spec: 0.65, heat: 0.35 });
    mast.addCylinder(0.46, 0.28, -0.18, 0.16, 0.16, 0.03, 'x', 10, [0.85, 0.68, 0.22]);
    // Thin gleaming 3D fiber cable running from spool up to hovering quadcopter
    mast.addCylinder(0.28, 0.68, -0.09, 0.008, 0.008, 0.88, 'y', 5, [0.55, 0.92, 1.0], { rotZ: 0.42, spec: 0.9, heat: 0.45 });
  } else {
    // Collapsible tripod legs + tall relay mast + patch directional antenna panel
    for (const [lx, lz, rz] of [[0.44, -0.34, 0.25], [0.58, -0.22, -0.25], [0.40, -0.16, 0.12]]) {
      mast.addCylinder(lx, 0.18, lz, 0.012, 0.012, 0.40, 'y', 4, DARK_METAL, { rotZ: rz });
    }
    mast.addCylinder(0.47, 0.66, -0.24, 0.016, 0.020, 1.02, 'y', 6, [0.62, 0.66, 0.70]);
    mast.addBox(0.50, 1.12, -0.24, 0.06, 0.20, 0.22, kind === 'rec' ? [0.22, 0.74, 0.96] : [0.88, 0.66, 0.22], { spec: 0.5 });
  }

  // Sector 3: Stacked LiPo battery cases, Pelican cases & ground laptop
  const crates = new MeshBuilder3D();
  crates.addBeveledBox(-0.48, 0.09, -0.44, 0.28, 0.16, 0.20, [0.20, 0.24, 0.20], 0.015, { heat: 0.52 });
  crates.addBeveledBox(-0.18, 0.08, -0.48, 0.26, 0.14, 0.18, [0.46, 0.36, 0.18], 0.015, { heat: 0.45 });
  // Rugged field tablet/laptop glowing screen on crate
  crates.addBox(-0.18, 0.17, -0.46, 0.16, 0.02, 0.12, DARK_METAL, { heat: 0.68 });
  crates.addBox(-0.18, 0.23, -0.52, 0.16, 0.11, 0.02, [0.18, 0.72, 0.88], { rotX: -0.25, spec: 0.8, heat: 0.75 });

  return [
    new RigNode3D('hull', base),
    new RigNode3D('camo_canopy', canopy, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('relay_mast', mast, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('battery_crates', crates, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ];
}

// ── 1 & 2. Realistic 7"-10" Frontline FPV Quadcopter (Matte Carbon X-Frame,
//           LiPo Battery Pack, Slung PG-7V Warhead & Motion-Blur Rotor Discs!) ──

function buildFpvRig(pal, isFiber = false) {
  const nodes = buildUavCrewBaseNodes(pal, isFiber ? 'fpv_fiber' : 'fpv');

  const drone = new MeshBuilder3D();
  // Razor-slim matte-black carbon fiber X-frame arms + dual top/bottom standoff plates (ZERO cartoon thick crosses!)
  drone.addBox(0, 0, 0, 0.54, 0.011, 0.020, CARBON, { rotY:  0.785, spec: 0.38, heat: 0.45 });
  drone.addBox(0, 0, 0, 0.54, 0.011, 0.020, CARBON, { rotY: -0.785, spec: 0.38, heat: 0.45 });
  drone.addBox(0, 0.012, 0, 0.19, 0.010, 0.095, CARBON, { spec: 0.36 });
  drone.addBox(0, 0.044, 0, 0.17, 0.010, 0.085, CARBON, { spec: 0.36 });
  // Top-mounted 6S LiPo battery brick wrapped in matte tape + black zip-tie straps!
  drone.addBeveledBox(-0.02, 0.072, 0, 0.14, 0.048, 0.068, [0.14, 0.15, 0.17], 0.008, { spec: 0.30, heat: 0.82 });
  drone.addBox(0.01, 0.073, 0, 0.016, 0.052, 0.072, [0.06, 0.06, 0.07]);
  drone.addBox(-0.05, 0.073, 0, 0.016, 0.052, 0.072, [0.06, 0.06, 0.07]);
  // Tiny front FPV wide-angle lens camera + rear VTX dipole/clover antenna OR fiber-optic micro-spool!
  drone.addCylinder(0.10, 0.032, 0, 0.018, 0.020, 0.034, 'x', 8, DARK_METAL, { spec: 0.85, heat: 0.65 });
  if (isFiber) {
    // Sleek compact fiber-optic bobbin spool mounted at tail
    drone.addCylinder(-0.14, 0.032, 0, 0.034, 0.034, 0.085, 'x', 10, [0.18, 0.46, 0.58], { spec: 0.55, heat: 0.42 });
  } else {
    drone.addCylinder(-0.13, 0.072, 0, 0.004, 0.004, 0.11, 'y', 5, DARK_METAL, { rotZ: -0.45 });
  }
  // Authentic slung PG-7V HEAT warhead cone underneath (muted olive casing, copper cone tip & contact whiskers!)
  drone.addCylinder(-0.01, -0.046, 0, 0.030, 0.020, 0.22, 'x', 9, [0.22, 0.26, 0.17], { spec: 0.32, heat: 0.52 });
  drone.addCylinder(0.135, -0.046, 0, 0.006, 0.030, 0.09, 'x', 9, [0.58, 0.34, 0.16], { spec: 0.56, heat: 0.58 });
  // Twin contact detonator wire whiskers at nose
  drone.addCylinder(0.20, -0.042,  0.014, 0.0025, 0.0025, 0.06, 'x', 4, [0.65, 0.66, 0.68]);
  drone.addCylinder(0.20, -0.042, -0.014, 0.0025, 0.0025, 0.06, 'x', 4, [0.65, 0.66, 0.68]);
  // 4 compact brushless motors at carbon tips
  for (const [mx, mz] of [[0.185, 0.185], [-0.185, 0.185], [0.185, -0.185], [-0.185, -0.185]]) {
    drone.addCylinder(mx, 0.018, mz, 0.022, 0.022, 0.034, 'y', 8, DARK_METAL, { heat: 0.94 });
  }

  // Translucent-look ultra-thin motion-blur rotor discs + subtle blade glint (ZERO chunky white cross sticks!)
  const rotors = new MeshBuilder3D();
  for (const [mx, mz] of [[0.185, 0.185], [-0.185, 0.185], [0.185, -0.185], [-0.185, -0.185]]) {
    rotors.addCylinder(mx, 0, mz, 0.118, 0.118, 0.004, 'y', 14, ROTOR_BLUR, { spec: 0.48 });
    rotors.addBox(mx, 0.003, mz, 0.22, 0.003, 0.014, [0.38, 0.40, 0.44], { spec: 0.55 });
  }

  nodes.push(
    new RigNode3D('drone_body', drone, { parent: 'hull', pivot: [0.08, 1.08, 0.02], animRole: 'hover', sectorIdx: 2 }),
    new RigNode3D('drone_rotors', rotors, { parent: 'drone_body', pivot: [0, 0.040, 0], animRole: 'rotor' })
  );

  return new UnitRig3D(isFiber ? 'fpv_fiber' : 'fpv', nodes, {
    sectorCenters: [[-0.18, 0.62, -0.1], [0.46, 0.56, -0.2], [0.08, 1.08, 0.02], [-0.36, 0.16, -0.45]],
    boundsRadius: 1.18,
    camDist: 3.7,
    camHeight: 1.6
  });
}

// ── 3. Autonomous AI Loitering Munition ("Ланцет" Double X-Wing) ──────────

function buildAiDroneRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'fpv');
  const lancet = new MeshBuilder3D();
  // Sleek cylindrical grey fuselage + optical targeting seeker dome
  lancet.addCylinder(0, 0, 0, 0.055, 0.065, 0.72, 'x', 8, [0.58, 0.62, 0.66], { spec: 0.45, heat: 0.62 });
  lancet.addHemisphere(0.36, 0, 0, 0.055, 4, 8, [0.12, 0.16, 0.22], 0.85, 0.72, true);
  // Signature double cruciform X-wings (front & rear!)
  for (const wx of [0.06, -0.22]) {
    const span = wx > 0 ? 0.74 : 0.48;
    lancet.addBox(wx, 0, 0, 0.14, 0.02, span, [0.66, 0.70, 0.74], { rotX: 0.785, spec: 0.4 });
    lancet.addBox(wx, 0, 0, 0.14, 0.02, span, [0.66, 0.70, 0.74], { rotX: -0.785, spec: 0.4 });
  }
  lancet.addBox(0.10, 0.065, 0, 0.14, 0.02, 0.08, pal.iff);
  nodes.push(new RigNode3D('lancet', lancet, { parent: 'hull', pivot: [0.06, 1.12, 0.02], animRole: 'hover', sectorIdx: 2 }));
  return new UnitRig3D('aid', nodes, { boundsRadius: 1.2, camDist: 3.7, camHeight: 1.65 });
}

// ── 4. Fixed-Wing Recon UAV (Орлан / Лелека: длинное крыло + оптика) ──────

function buildReconUavRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'rec');
  const uav = new MeshBuilder3D();
  // Slender white/grey fuselage + twin tail booms + long high-aspect recon wing
  uav.addCylinder(0.04, 0, 0, 0.055, 0.065, 0.64, 'x', 8, [0.76, 0.80, 0.84], { spec: 0.42, heat: 0.56 });
  uav.addBox(0.06, 0.03, 0, 0.22, 0.024, 1.18, [0.80, 0.84, 0.88], { spec: 0.35, heat: 0.32 });
  // Twin tail booms + H-tail stabilizer
  uav.addCylinder(-0.22, 0.02,  0.18, 0.015, 0.015, 0.46, 'x', 6, DARK_METAL);
  uav.addCylinder(-0.22, 0.02, -0.18, 0.015, 0.015, 0.46, 'x', 6, DARK_METAL);
  uav.addBox(-0.44, 0.05, 0, 0.10, 0.02, 0.42, [0.74, 0.78, 0.82]);
  // Gimbaled EO/FLIR surveillance turret sphere under belly
  uav.addHemisphere(0.14, -0.075, 0, 0.065, 4, 8, [0.16, 0.78, 0.52], 0.8, 0.85, true);
  // Wingtip faction stripes
  uav.addBox(0.06, 0.046,  0.48, 0.16, 0.015, 0.12, pal.iff);
  uav.addBox(0.06, 0.046, -0.48, 0.16, 0.015, 0.12, pal.iff);

  nodes.push(new RigNode3D('recon_uav', uav, { parent: 'hull', pivot: [0.05, 1.18, 0.0], animRole: 'hover', sectorIdx: 2 }));
  return new UnitRig3D('rec', nodes, { boundsRadius: 1.25, camDist: 3.9, camHeight: 1.7 });
}

// ── 5. Heavy 6-Rotor Bomber Hexacopter ("Баба Яга" с 2 минами 82мм и дисками винтов) ──

function buildBomberRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'bmb');
  const hex = new MeshBuilder3D();
  // Slim matte carbon hexagonal hub + 6 slender tubular arms + landing skids
  hex.addCylinder(0, 0.04, 0, 0.18, 0.20, 0.065, 'y', 6, CARBON, { spec: 0.42, heat: 0.82 });
  hex.addBox(0, 0.095, 0, 0.22, 0.065, 0.18, [0.14, 0.15, 0.17], { heat: 0.78 }); // Dual battery pack
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    hex.addBox(Math.cos(a) * 0.22, 0.04, Math.sin(a) * 0.22, 0.40, 0.016, 0.018, CARBON, { rotY: -a });
    hex.addCylinder(Math.cos(a) * 0.41, 0.056, Math.sin(a) * 0.41, 0.026, 0.026, 0.042, 'y', 8, DARK_METAL, { heat: 0.94 });
  }
  // Landing skids + TWO visibly slung finned 82mm mortar bombs under drop rack!
  for (const side of [-0.15, 0.15]) {
    hex.addCylinder(0, -0.13, side, 0.012, 0.012, 0.42, 'x', 5, DARK_METAL);
    hex.addCylinder(0, -0.065, side * 0.55, 0.036, 0.024, 0.28, 'x', 8, [0.22, 0.27, 0.18], { heat: 0.45 });
    hex.addBox(-0.14, -0.065, side * 0.55, 0.055, 0.08, 0.08, [0.34, 0.32, 0.28]);
  }
  const rotors = new MeshBuilder3D();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const rx = Math.cos(a) * 0.41, rz = Math.sin(a) * 0.41;
    rotors.addCylinder(rx, 0, rz, 0.145, 0.145, 0.004, 'y', 14, ROTOR_BLUR, { spec: 0.46 });
    rotors.addBox(rx, 0.003, rz, 0.27, 0.003, 0.016, [0.36, 0.39, 0.42], { spec: 0.52 });
  }
  nodes.push(
    new RigNode3D('bomber_hex', hex, { parent: 'hull', pivot: [0.05, 1.15, 0.02], animRole: 'hover', sectorIdx: 2 }),
    new RigNode3D('bomber_rotors', rotors, { parent: 'bomber_hex', pivot: [0, 0.080, 0], animRole: 'rotor' })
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
  // Gold Kapton MLI thermal-foil octagonal spacecraft bus + star-trackers
  bus.addCylinder(0, 0, 0, 0.30, 0.30, 0.62, 'x', 8, [0.88, 0.68, 0.20], { spec: 0.84, heat: 0.58 });
  bus.addCylinder(0.32, 0, 0, 0.22, 0.28, 0.10, 'x', 8, DARK_METAL, { spec: 0.65 });
  bus.addBox(-0.14, 0.29, 0, 0.20, 0.06, 0.28, pal.iff, { heat: 0.32 });
  // Attitude reaction thrusters on bus corners
  for (const [tx, tz] of [[-0.28, 0.24], [-0.28, -0.24]]) {
    bus.addCylinder(tx, 0, tz, 0.035, 0.045, 0.12, 'x', 6, GUN_STEEL, { heat: 0.82 });
  }

  // Sector 0: Nadir Optical Spy Telescope Barrel & Giant Blue Aperture Lens
  const optics = new MeshBuilder3D();
  optics.addCylinder(0.18, -0.28, 0, 0.15, 0.17, 0.38, 'y', 10, DARK_METAL, { spec: 0.72, heat: 0.48 });
  optics.addCylinder(0.18, -0.48, 0, 0.13, 0.13, 0.04, 'y', 10, [0.16, 0.74, 0.98], { spec: 0.96, heat: 0.64 });
  optics.addCylinder(0.18, -0.14, 0, 0.18, 0.18, 0.08, 'y', 10, [0.84, 0.66, 0.22]);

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
    hull.addWheel(gx, -0.15, gz, 0.068, 0.055, GUN_STEEL, { segs: 8 });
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

// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 4: High-Detail 3D UAV Crew Dioramas,
// Operators in FPV Goggles, Hovering 4/6-Rotor Drones, Loitering Munitions,
// Cruise Missiles, Recon Satellites, Attack Helicopters & Heavy Bombers.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.13, 0.14, 0.16];
const GUN_STEEL = [0.21, 0.23, 0.25];
const LOG_WOOD = [0.35, 0.25, 0.16];
const SANDBAG = [0.58, 0.52, 0.39];
const CAMO_NET = [0.24, 0.33, 0.21];
const CARBON = [0.11, 0.12, 0.14];
const GLASS = [0.14, 0.28, 0.38];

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

// ── 1 & 2. FPV Quadcopter (Radio & Fiber-Optic) ───────────────────────────

function buildFpvRig(pal, isFiber = false) {
  const nodes = buildUavCrewBaseNodes(pal, isFiber ? 'fpv_fiber' : 'fpv');

  const drone = new MeshBuilder3D();
  // Carbon X-frame arms & central avionics deck
  drone.addBox(0, 0, 0, 0.62, 0.035, 0.06, CARBON, { rotY: 0.785, spec: 0.4, heat: 0.52 });
  drone.addBox(0, 0, 0, 0.62, 0.035, 0.06, CARBON, { rotY: -0.785, spec: 0.4, heat: 0.52 });
  drone.addBeveledBox(0, 0.035, 0, 0.26, 0.085, 0.16, isFiber ? [0.14, 0.68, 0.96] : pal.turret, 0.015, { spec: 0.45, heat: 0.78 });
  // Front FPV lens camera + rear VTX antenna
  drone.addCylinder(0.14, 0.04, 0, 0.032, 0.032, 0.05, 'x', 8, DARK_METAL, { spec: 0.85, heat: 0.65 });
  // Slung PG-7 cumulative RPG warhead under belly + contact whiskers!
  drone.addCylinder(0.02, -0.075, 0, 0.042, 0.034, 0.34, 'x', 8, isFiber ? [0.88, 0.58, 0.16] : [0.76, 0.24, 0.18], { heat: 0.58 });
  drone.addCylinder(0.22, -0.075, 0, 0.008, 0.038, 0.09, 'x', 6, [0.78, 0.80, 0.84]);
  // 4 brushless motor bells
  for (const [mx, mz] of [[0.21, 0.21], [-0.21, 0.21], [0.21, -0.21], [-0.21, -0.21]]) {
    drone.addCylinder(mx, 0.04, mz, 0.035, 0.035, 0.055, 'y', 8, DARK_METAL, { heat: 0.94 });
  }

  // Spinning rotor blur discs (animated!)
  const rotors = new MeshBuilder3D();
  for (const [mx, mz] of [[0.21, 0.21], [-0.21, 0.21], [0.21, -0.21], [-0.21, -0.21]]) {
    rotors.addBox(mx, 0, mz, 0.24, 0.012, 0.03, isFiber ? [0.68, 0.92, 1.0] : [0.85, 0.88, 0.92], { spec: 0.6 });
    rotors.addBox(mx, 0, mz, 0.03, 0.012, 0.24, isFiber ? [0.68, 0.92, 1.0] : [0.85, 0.88, 0.92], { spec: 0.6 });
  }

  nodes.push(
    new RigNode3D('drone_body', drone, { parent: 'hull', pivot: [0.08, 1.08, 0.02], animRole: 'hover', sectorIdx: 2 }),
    new RigNode3D('drone_rotors', rotors, { parent: 'drone_body', pivot: [0, 0.075, 0], animRole: 'rotor' })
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

// ── 5. Heavy 6-Rotor Bomber Hexacopter ("Баба Яга" с 2 минами 82мм) ───────

function buildBomberRig(pal) {
  const nodes = buildUavCrewBaseNodes(pal, 'bmb');
  const hex = new MeshBuilder3D();
  // Heavy hexagonal carbon hub + 6 radial arms + landing skids
  hex.addCylinder(0, 0.04, 0, 0.22, 0.24, 0.10, 'y', 6, CARBON, { spec: 0.42, heat: 0.82 });
  hex.addBox(0, 0.11, 0, 0.26, 0.08, 0.22, pal.turret, { heat: 0.76 }); // Battery pack
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    hex.addBox(Math.cos(a) * 0.24, 0.04, Math.sin(a) * 0.24, 0.42, 0.032, 0.038, CARBON, { rotY: -a });
    hex.addCylinder(Math.cos(a) * 0.44, 0.065, Math.sin(a) * 0.44, 0.036, 0.036, 0.06, 'y', 8, DARK_METAL, { heat: 0.94 });
  }
  // Landing skids + TWO visibly slung finned 82mm mortar bombs under drop rack!
  for (const side of [-0.15, 0.15]) {
    hex.addCylinder(0, -0.14, side, 0.015, 0.015, 0.44, 'x', 5, DARK_METAL);
    hex.addCylinder(0, -0.07, side * 0.55, 0.042, 0.030, 0.30, 'x', 8, [0.32, 0.40, 0.24], { heat: 0.45 });
    hex.addBox(-0.15, -0.07, side * 0.55, 0.06, 0.09, 0.09, [0.85, 0.52, 0.16]); // Mortar tail fins
  }
  const rotors = new MeshBuilder3D();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const rx = Math.cos(a) * 0.44, rz = Math.sin(a) * 0.44;
    rotors.addBox(rx, 0, rz, 0.26, 0.012, 0.032, [0.84, 0.88, 0.92], { spec: 0.55 });
  }
  nodes.push(
    new RigNode3D('bomber_hex', hex, { parent: 'hull', pivot: [0.05, 1.15, 0.02], animRole: 'hover', sectorIdx: 2 }),
    new RigNode3D('bomber_rotors', rotors, { parent: 'bomber_hex', pivot: [0, 0.10, 0], animRole: 'rotor' })
  );
  return new UnitRig3D('bmb', nodes, { boundsRadius: 1.25, camDist: 3.9, camHeight: 1.7 });
}

// ── 6. Cruise Missile (Крылатая ракета: фюзеляж, раскрытые крылья, сопло) ─

function buildCruiseMissileRig(pal) {
  const body = new MeshBuilder3D();
  body.addCylinder(0, 0, 0, 0.10, 0.11, 1.48, 'x', 12, [0.68, 0.72, 0.76], { spec: 0.55, heat: 0.65 });
  body.addCylinder(0.86, 0, 0, 0.01, 0.10, 0.30, 'x', 10, [0.22, 0.24, 0.28], { spec: 0.65, heat: 0.82 }); // Nose cone
  body.addCylinder(0.56, 0, 0, 0.105, 0.105, 0.14, 'x', 10, pal.iff);
  // Swept mid-body cruise wings + cruciform tail fins
  body.addBox(0.04, 0, 0, 0.28, 0.03, 1.38, [0.60, 0.64, 0.68], { spec: 0.5 });
  body.addBox(-0.62, 0, 0, 0.18, 0.025, 0.54, [0.54, 0.58, 0.62]);
  body.addBox(-0.62, 0.14, 0, 0.18, 0.26, 0.025, [0.54, 0.58, 0.62]);
  // Ventral turbojet intake + glowing orange exhaust flame cone!
  body.addBox(-0.18, -0.11, 0, 0.36, 0.08, 0.10, DARK_METAL);
  body.addCylinder(-0.88, 0, 0, 0.09, 0.01, 0.36, 'x', 8, [1.0, 0.56, 0.12], { spec: 0.2, heat: 1.0 });
  return new UnitRig3D('crm', [new RigNode3D('hull', body, { animRole: 'hover' })], {
    boundsRadius: 1.2,
    camDist: 3.6,
    camHeight: 1.2
  });
}

// ── 7. Orbital Recon Satellite (Спутник: золотая изоляция, солнечные панели, оптика) ──

function buildSatelliteRig(pal) {
  const sat = new MeshBuilder3D();
  // Gold MLI thermal-foil octagonal spacecraft bus
  sat.addCylinder(0, 0, 0, 0.28, 0.28, 0.56, 'x', 8, [0.88, 0.68, 0.22], { spec: 0.82, heat: 0.55 });
  // Nadir optical spy telescope barrel pointing downward
  sat.addCylinder(0.18, -0.24, 0, 0.14, 0.16, 0.34, 'y', 10, DARK_METAL, { spec: 0.72, heat: 0.45 });
  sat.addCylinder(0.18, -0.42, 0, 0.12, 0.12, 0.03, 'y', 10, [0.16, 0.68, 0.96], { spec: 0.95, heat: 0.6 });
  // Twin sprawling deep-blue photovoltaic solar panel wings
  for (const side of [-1, 1]) {
    sat.addCylinder(0, 0, side * 0.42, 0.022, 0.022, 0.38, 'z', 6, [0.72, 0.74, 0.78]);
    sat.addBox(0, 0, side * 0.92, 0.44, 0.026, 0.86, [0.10, 0.24, 0.54], { spec: 0.85, heat: 0.42 });
    // Grid frame on solar panels
    sat.addBox(0, 0.016, side * 0.92, 0.46, 0.012, 0.03, [0.76, 0.80, 0.86]);
    sat.addBox(0, 0.016, side * 0.66, 0.025, 0.012, 0.86, [0.76, 0.80, 0.86]);
    sat.addBox(0, 0.016, side * 1.18, 0.025, 0.012, 0.86, [0.76, 0.80, 0.86]);
  }
  // High-gain telemetry dish
  sat.addCylinder(-0.28, 0.20, 0, 0.14, 0.04, 0.08, 'y', 10, [0.85, 0.88, 0.92], { spec: 0.7 });
  sat.addBox(-0.18, 0.28, 0, 0.14, 0.06, 0.22, pal.iff);
  return new UnitRig3D('sat', [new RigNode3D('hull', sat, { animRole: 'hover' })], {
    boundsRadius: 1.4,
    camDist: 4.2,
    camHeight: 1.5
  });
}

// ── 8. Attack Helicopter (Ударный вертолёт Ка-52 / Apache с винтами и ПТУР) ──

function buildHeliRig(pal) {
  const hull = new MeshBuilder3D();
  // Armored sleek fuselage + stepped glass tandem cockpit
  hull.addBeveledBox(0.06, 0.16, 0, 1.06, 0.30, 0.36, pal.hull, 0.04, { topCol: pal.hullLight, spec: 0.38, heat: 0.65 });
  hull.addBox(0.56, 0.18, 0, 0.34, 0.22, 0.28, GLASS, { rotZ: -0.32, spec: 0.85, heat: 0.5 });
  // Nose FLIR/radar targeting ball + chin 30mm cannon
  hull.addHemisphere(0.76, 0.10, 0, 0.085, 4, 8, DARK_METAL, 0.7, 0.72, true);
  hull.addCylinder(0.68, -0.02, 0, 0.018, 0.022, 0.42, 'x', 6, GUN_STEEL, { heat: 0.85 });
  // Twin turboshaft engine nacelles (white-hot in FLIR!)
  for (const side of [-0.22, 0.22]) {
    hull.addCylinder(-0.08, 0.28, side, 0.085, 0.095, 0.48, 'x', 8, shadeCol(pal.hull, 0.82), { heat: 0.98 });
  }
  // Stub weapon wings with rocket pods & ATGM rails
  hull.addBox(0.02, 0.14, 0, 0.32, 0.045, 1.06, pal.turret, { spec: 0.35 });
  for (const side of [-0.42, 0.42]) {
    hull.addCylinder(0.06, 0.07, side, 0.06, 0.06, 0.34, 'x', 8, DARK_METAL, { heat: 0.55 });
    hull.addCylinder(0.04, 0.08, side * 1.18, 0.025, 0.025, 0.36, 'x', 6, [0.76, 0.78, 0.80]);
  }
  // Tail boom + swept vertical stabilizer + faction strip
  hull.addCylinder(-0.78, 0.20, 0, 0.055, 0.11, 0.92, 'x', 8, pal.hull, { heat: 0.42 });
  hull.addBox(-1.18, 0.34, 0, 0.22, 0.34, 0.04, pal.turret, { rotZ: -0.25 });
  hull.addBox(-0.82, 0.22, 0.08, 0.22, 0.08, 0.02, pal.iff);
  hull.addBox(-0.82, 0.22, -0.08, 0.22, 0.08, 0.02, pal.iff);
  // Rotor mast
  hull.addCylinder(0.04, 0.42, 0, 0.04, 0.05, 0.26, 'y', 8, DARK_METAL);

  // Coaxial spinning 3D rotor blades!
  const rotor = new MeshBuilder3D();
  rotor.addBox(0, 0, 0, 1.72, 0.018, 0.07, DARK_METAL, { spec: 0.45 });
  rotor.addBox(0, 0, 0, 0.07, 0.018, 1.72, DARK_METAL, { spec: 0.45 });
  rotor.addBox(0, 0.10, 0, 1.56, 0.016, 0.065, [0.22, 0.24, 0.28], { rotY: 0.5 });
  rotor.addBox(0, 0.10, 0, 0.065, 0.016, 1.56, [0.22, 0.24, 0.28], { rotY: 0.5 });

  return new UnitRig3D(
    'hel',
    [
      new RigNode3D('hull', hull, { animRole: 'hover' }),
      new RigNode3D('main_rotor', rotor, { parent: 'hull', pivot: [0.04, 0.52, 0], animRole: 'rotor', sectorIdx: 2 })
    ],
    {
      sectorCenters: [[0.65, 0.18, 0], [0.02, 0.12, 0.46], [0.04, 0.52, 0], [-0.90, 0.24, 0]],
      boundsRadius: 1.4,
      camDist: 4.3,
      camHeight: 1.6
    }
  );
}

// ── 9. Strategic Heavy Bomber (Стратегический бомбардировщик) ─────────────

function buildBomberJetRig(pal) {
  const jet = new MeshBuilder3D();
  jet.addCylinder(0, 0, 0, 0.12, 0.14, 1.66, 'x', 10, [0.58, 0.62, 0.66], { spec: 0.5, heat: 0.65 });
  jet.addCylinder(0.96, 0, 0, 0.01, 0.12, 0.34, 'x', 10, [0.46, 0.50, 0.54]);
  jet.addBox(0.68, 0.09, 0, 0.26, 0.08, 0.14, GLASS, { spec: 0.85 });
  // Swept heavy delta wings
  jet.addBox(-0.08, -0.02,  0.56, 0.46, 0.04, 1.05, [0.54, 0.58, 0.62], { rotY: -0.34, spec: 0.48 });
  jet.addBox(-0.08, -0.02, -0.56, 0.46, 0.04, 1.05, [0.54, 0.58, 0.62], { rotY:  0.34, spec: 0.48 });
  // Quad underwing jet engine nacelles (white-hot exhaust in FLIR!)
  for (const side of [-0.36, 0.36, -0.68, 0.68]) {
    jet.addCylinder(-0.18, -0.10, side, 0.065, 0.075, 0.42, 'x', 8, DARK_METAL, { heat: 0.98 });
  }
  // Tall swept tail fin + wingtip IFF
  jet.addBox(-0.68, 0.24, 0, 0.34, 0.42, 0.045, [0.52, 0.56, 0.60], { rotZ: -0.28 });
  jet.addBox(-0.26, 0.02,  0.96, 0.22, 0.02, 0.14, pal.iff);
  jet.addBox(-0.26, 0.02, -0.96, 0.22, 0.02, 0.14, pal.iff);
  return new UnitRig3D('sbm', [new RigNode3D('hull', jet, { animRole: 'hover' })], {
    boundsRadius: 1.5,
    camDist: 4.5,
    camHeight: 1.7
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

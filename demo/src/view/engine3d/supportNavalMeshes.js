// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Electronic Warfare,
// SIGINT/RER Direction-Finding Station & Naval USV Attack Boat (ew, rer_station, usv).
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerUnitRigBuilder } from './unitCatalog3d.js';

const DARK_METAL = [0.13, 0.14, 0.16];
const GUN_STEEL = [0.22, 0.24, 0.27];
const GLASS = [0.12, 0.24, 0.34];
const VIOLET_EW = [0.68, 0.34, 0.98];
const VIOLET_GLOW = [0.84, 0.56, 1.0];
const CYAN_SIG = [0.18, 0.80, 0.98];
const WHITE_SAT = [0.92, 0.94, 0.96];

// ── 1. Heavy 6x6 Electronic Warfare Jammer Vehicle (`ew`) ─────────────────

function buildEwStationRig(pal) {
  const hull = new MeshBuilder3D();
  // Heavy 6x6 military truck frame chassis
  hull.addBox(-0.04, 0.28, 0, 1.54, 0.12, 0.56, DARK_METAL, { spec: 0.42, heat: 0.38 });
  // 6 heavy off-road wheels (3 axles)
  const wheelXs = [0.52, -0.18, -0.56];
  for (const wx of wheelXs) {
    hull.addWheel(wx, 0.21,  0.37, 0.21, 0.13, pal.hull, { segs: 14, heat: 0.42 });
    hull.addWheel(wx, 0.21, -0.37, 0.21, 0.13, pal.hull, { segs: 14, heat: 0.42 });
  }
  // Armored forward truck cab (Ural / KamAZ armored silhouette)
  hull.addBeveledBox(0.56, 0.50, 0, 0.38, 0.34, 0.72, pal.hull, 0.03, { spec: 0.28, heat: 0.90 }); // Hot engine hood!
  hull.addBeveledBox(0.32, 0.68, 0, 0.40, 0.44, 0.76, pal.hullLight, 0.03, { spec: 0.30, heat: 0.46 });
  // Armored split windshield & headlights
  hull.addBox(0.53, 0.72, -0.16, 0.04, 0.16, 0.26, GLASS, { spec: 0.88, heat: 0.28 });
  hull.addBox(0.53, 0.72,  0.16, 0.04, 0.16, 0.26, GLASS, { spec: 0.88, heat: 0.28 });
  hull.addBox(0.76, 0.44, -0.24, 0.04, 0.08, 0.10, [0.96, 0.90, 0.68], { heat: 0.75 });
  hull.addBox(0.76, 0.44,  0.24, 0.04, 0.08, 0.10, [0.96, 0.90, 0.68], { heat: 0.75 });
  // Rear armored KUNG electronic warfare command van body
  hull.addBeveledBox(-0.34, 0.72, 0, 0.88, 0.62, 0.80, pal.turret, 0.04, { spec: 0.32, heat: 0.76 });
  // Side cooling louvers & high-voltage EW hazard chevron + IFF panels
  for (const side of [-1, 1]) {
    hull.addBox(-0.34, 0.70, side * 0.41, 0.48, 0.22, 0.03, DARK_METAL, { heat: 0.84 });
    hull.addBox(-0.34, 0.90, side * 0.41, 0.44, 0.09, 0.03, pal.iff, { heat: 0.30 });
    hull.addBox(-0.62, 0.70, side * 0.41, 0.14, 0.16, 0.03, VIOLET_EW, { spec: 0.55, heat: 0.58 });
  }
  // 4 corner roof whip antennas
  for (const [ax, az] of [[0.04, 0.34], [0.04, -0.34], [-0.72, 0.34], [-0.72, -0.34]]) {
    hull.addCylinder(ax, 1.24, az, 0.008, 0.011, 0.46, 'y', 5, [0.64, 0.66, 0.70]);
  }

  // Rotating EW Jamming Lattice Tower + 3 Directional Violet Jammer Arrays (`animRole: 'radar'`)!
  const jammerMast = new MeshBuilder3D();
  // Hydraulic telescoping tower shaft
  jammerMast.addCylinder(0, 0.36, 0, 0.048, 0.068, 0.74, 'y', 8, GUN_STEEL, { spec: 0.52, heat: 0.55 });
  // Crossbar truss arms holding 3 directional high-power jamming panels
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    jammerMast.addBox(ca * 0.16, 0.62, sa * 0.16, 0.30, 0.04, 0.04, DARK_METAL, { rotY: -a });
    // Angled faceted EW phased-array panel with glowing violet emitter core
    jammerMast.addBeveledBox(ca * 0.30, 0.66, sa * 0.30, 0.08, 0.32, 0.24, [0.22, 0.20, 0.28], 0.015, {
      rotY: -a, spec: 0.55, heat: 0.88
    });
    jammerMast.addBox(ca * 0.35, 0.66, sa * 0.30, 0.03, 0.24, 0.16, VIOLET_GLOW, {
      rotY: -a, spec: 0.85, heat: 0.96
    });
  }
  // Top glowing violet omnidirectional dome emitter
  jammerMast.addHemisphere(0, 0.74, 0, 0.16, 5, 10, VIOLET_EW, 0.72, 0.94);

  // Sector 0: Heavy armored front bullbar + winch bumper
  const bumper = new MeshBuilder3D();
  bumper.addBeveledBox(0.79, 0.34, 0, 0.12, 0.18, 0.78, DARK_METAL, 0.02, { spec: 0.5 });
  bumper.addBox(0.84, 0.48, 0, 0.04, 0.16, 0.56, GUN_STEEL, { spec: 0.55 });

  // Sector 1: Side armored stowage pods & field coaxial cable drums
  const sidePods = new MeshBuilder3D();
  sidePods.addBeveledBox(0.06, 0.38,  0.40, 0.36, 0.22, 0.16, shadeCol(pal.hull, 0.85), 0.015);
  sidePods.addBeveledBox(0.06, 0.38, -0.40, 0.36, 0.22, 0.16, shadeCol(pal.hull, 0.85), 0.015);
  sidePods.addCylinder(-0.36, 1.08, 0.24, 0.10, 0.10, 0.14, 'z', 8, VIOLET_EW, { spec: 0.5 });

  // Sector 3: Hot Rear Auxiliary Diesel Power Generator (blazing white in FLIR!)
  const auxGen = new MeshBuilder3D();
  auxGen.addBeveledBox(-0.88, 0.48, 0, 0.26, 0.40, 0.62, [0.22, 0.26, 0.22], 0.02, { spec: 0.35, heat: 0.98 });
  auxGen.addBox(-1.02, 0.48, 0, 0.03, 0.26, 0.46, DARK_METAL, { heat: 1.0 });
  auxGen.addCylinder(-0.88, 0.78, -0.20, 0.026, 0.028, 0.28, 'y', 6, GUN_STEEL, { heat: 0.98 });

  return new UnitRig3D('ew', [
    new RigNode3D('hull', hull),
    new RigNode3D('ew_mast', jammerMast, { parent: 'hull', pivot: [-0.34, 1.02, 0], animRole: 'radar', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('front_bumper', bumper, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('side_pods', sidePods, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('rear_generator', auxGen, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.78, 0.38, 0.0], [0.06, 0.42, 0.42], [-0.34, 1.62, 0.0], [-0.88, 0.48, 0.0]],
    boundsRadius: 1.52,
    camDist: 5.3,
    camHeight: 2.35
  });
}

// ── 2. 4x4 SIGINT / Radio-Recon Station (`rer_station`) ───────────────────

function buildRerStationRig(pal) {
  const hull = new MeshBuilder3D();
  // Agile 4x4 Armored Recon SUV/Van (Tigr / Kozak silhouette)
  hull.addBox(0, 0.26, 0, 1.26, 0.12, 0.56, DARK_METAL, { spec: 0.4, heat: 0.36 });
  for (const wx of [0.42, -0.40]) {
    hull.addWheel(wx, 0.21,  0.36, 0.21, 0.13, pal.hull, { segs: 14, heat: 0.38 });
    hull.addWheel(wx, 0.21, -0.36, 0.21, 0.13, pal.hull, { segs: 14, heat: 0.38 });
  }
  // Sloped armored hood + beveled recon van cabin
  hull.addBeveledBox(0.42, 0.46, 0, 0.42, 0.28, 0.68, pal.hull, 0.03, { taperTopX: 0.88, spec: 0.30, heat: 0.86 });
  hull.addBeveledBox(-0.16, 0.62, 0, 0.86, 0.46, 0.72, pal.hullLight, 0.04, { taperTopX: 0.90, taperTopZ: 0.92, spec: 0.32, heat: 0.52 });
  // Sloped armored windshield & side operator windows
  hull.addBox(0.28, 0.66, 0, 0.05, 0.18, 0.56, GLASS, { rotZ: 0.24, spec: 0.90, heat: 0.32 });
  for (const side of [-1, 1]) {
    hull.addBox(0.08, 0.68, side * 0.36, 0.22, 0.14, 0.03, GLASS, { spec: 0.85 });
    hull.addBox(-0.30, 0.66, side * 0.36, 0.42, 0.10, 0.03, pal.iff, { heat: 0.28 });
    hull.addBox(-0.30, 0.54, side * 0.36, 0.34, 0.07, 0.03, CYAN_SIG, { spec: 0.6, heat: 0.45 });
  }
  // Roof equipment rail rack
  hull.addBox(-0.16, 0.87,  0.30, 0.78, 0.04, 0.04, DARK_METAL);
  hull.addBox(-0.16, 0.87, -0.30, 0.78, 0.04, 0.04, DARK_METAL);

  // Rotating 8-Element Circular Adcock Direction-Finding Dipole Ring (`animRole: 'radar'`)!
  const adcock = new MeshBuilder3D();
  // Telescopic pneumatic carbon mast
  adcock.addCylinder(0, 0.46, 0, 0.032, 0.045, 0.92, 'y', 8, [0.76, 0.78, 0.82], { spec: 0.62, heat: 0.35 });
  // Central cyan-trimmed SIGINT receiver hub + white fiberglass UHF radome cone
  adcock.addCylinder(0, 0.88, 0, 0.09, 0.10, 0.14, 'y', 10, DARK_METAL, { spec: 0.55, heat: 0.62 });
  adcock.addCylinder(0, 1.04, 0, 0.02, 0.085, 0.20, 'y', 10, WHITE_SAT, { spec: 0.45, heat: 0.30 });
  // 8 radially spaced vertical Adcock dipole rods on spoked crossarms (unmistakable SIGINT silhouette!)
  const ringR = 0.28;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const dx = Math.cos(a) * ringR;
    const dz = Math.sin(a) * ringR;
    // Spoke arm
    adcock.addBox(dx * 0.5, 0.88, dz * 0.5, ringR, 0.022, 0.022, GUN_STEEL, { rotY: -a, spec: 0.5 });
    // Vertical dipole element + cyan tip insulator
    adcock.addCylinder(dx, 0.88, dz, 0.014, 0.014, 0.42, 'y', 6, [0.84, 0.87, 0.90], { spec: 0.78, heat: 0.40 });
    adcock.addBox(dx, 1.10, dz, 0.032, 0.036, 0.032, CYAN_SIG, { spec: 0.8, heat: 0.55 });
  }

  // Sector 0: Front off-road bumper + brush guard grille
  const frontGuard = new MeshBuilder3D();
  frontGuard.addBeveledBox(0.66, 0.34, 0, 0.10, 0.14, 0.70, DARK_METAL, 0.015, { spec: 0.52 });
  frontGuard.addBox(0.68, 0.48, 0, 0.04, 0.18, 0.54, GUN_STEEL, { spec: 0.5 });

  // Sector 1: Roof-mounted steerable side Parabolic Dish & signal analyzer case
  const sideDish = new MeshBuilder3D();
  sideDish.addCylinder(0.08, 0.96, -0.22, 0.025, 0.03, 0.18, 'y', 6, DARK_METAL);
  sideDish.addCylinder(0.14, 1.08, -0.22, 0.18, 0.04, 0.08, 'x', 10, WHITE_SAT, { rotZ: 0.42, spec: 0.6, heat: 0.42 });
  sideDish.addBeveledBox(-0.46, 0.94, 0.18, 0.28, 0.12, 0.22, [0.18, 0.22, 0.26], 0.015, { heat: 0.68 });

  // Sector 3: Rear-mounted Spare Tire + compact silent field battery pack
  const rearSpare = new MeshBuilder3D();
  rearSpare.addCylinder(-0.66, 0.52, 0.12, 0.20, 0.20, 0.12, 'x', 14, [0.10, 0.105, 0.115], { spec: 0.15 });
  rearSpare.addCylinder(-0.67, 0.52, 0.12, 0.10, 0.10, 0.13, 'x', 12, pal.hull, { spec: 0.4 });
  rearSpare.addBeveledBox(-0.66, 0.46, -0.20, 0.16, 0.24, 0.22, DARK_METAL, 0.015, { heat: 0.74 });

  return new UnitRig3D('rer_station', [
    new RigNode3D('hull', hull),
    new RigNode3D('adcock_mast', adcock, { parent: 'hull', pivot: [-0.18, 0.85, 0], animRole: 'radar', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('front_guard', frontGuard, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('side_dish', sideDish, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('rear_spare', rearSpare, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.66, 0.40, 0.0], [0.10, 1.06, -0.22], [-0.18, 1.66, 0.0], [-0.66, 0.52, 0.0]],
    boundsRadius: 1.48,
    camDist: 5.1,
    camHeight: 2.25
  });
}

// ── 3. Unmanned Surface Attack Boat / Naval Drone (`usv`) ─────────────────

function buildUsvRig(pal) {
  // Floating stealth hull node (gently bobs on waves via `animRole: 'hover'`!)
  const boat = new MeshBuilder3D();
  const stealthGrey = [0.24, 0.27, 0.30];
  const stealthDark = [0.15, 0.17, 0.20];

  // Sleek low-profile faceted Magura-V5 / Sea-Baby hydroplane hull
  boat.addBeveledBox(-0.08, 0.15, 0, 1.18, 0.20, 0.48, stealthGrey, 0.04, {
    taperTopX: 0.86, taperTopZ: 0.74, spec: 0.48, heat: 0.42
  });
  // Sharp angular wave-piercing stealth bow wedge
  boat.addBox(0.68, 0.16, 0, 0.42, 0.18, 0.42, stealthGrey, {
    taperTopX: 0.32, taperTopZ: 0.18, taperBotZ: 0.26, shiftTopX: -0.06, spec: 0.52, heat: 0.38
  });
  // Flush recessed dark carbon equipment deck + bow faction IFF chevron stripe
  boat.addBox(-0.04, 0.26, 0, 0.92, 0.035, 0.30, stealthDark, { spec: 0.55, heat: 0.48 });
  boat.addBox(0.44, 0.265, 0, 0.16, 0.025, 0.28, pal.iff, { spec: 0.35, heat: 0.30 });
  // Port & Starboard rub-rail chines
  boat.addBox(-0.06, 0.14,  0.25, 1.12, 0.04, 0.04, DARK_METAL, { spec: 0.4 });
  boat.addBox(-0.06, 0.14, -0.25, 1.12, 0.04, 0.04, DARK_METAL, { spec: 0.4 });

  // Dynamic 3D White Foaming V-Wake trailing behind stern!
  const foam = [0.88, 0.94, 0.98];
  const wakeSurf = [0.64, 0.84, 0.95];
  boat.addBox(-0.88, 0.04,  0.22, 0.62, 0.03, 0.11, foam, { rotY:  0.28, spec: 0.35, heat: 0.05 });
  boat.addBox(-0.88, 0.04, -0.22, 0.62, 0.03, 0.11, foam, { rotY: -0.28, spec: 0.35, heat: 0.05 });
  boat.addBox(-0.96, 0.03,  0.0,  0.54, 0.025, 0.22, wakeSurf, { spec: 0.45, heat: 0.08 });

  // Sector 0: Twin Front Warhead Contact Impact Detonators sticking from bow nose!
  const fuses = new MeshBuilder3D();
  fuses.addCylinder(0.92, 0.17,  0.07, 0.016, 0.022, 0.18, 'x', 6, [0.86, 0.64, 0.16], { spec: 0.72, heat: 0.35 });
  fuses.addCylinder(0.92, 0.17, -0.07, 0.016, 0.022, 0.18, 'x', 6, [0.86, 0.64, 0.16], { spec: 0.72, heat: 0.35 });
  fuses.addBox(0.56, 0.24, 0, 0.24, 0.05, 0.22, [0.76, 0.24, 0.18], { spec: 0.35 });

  // Sector 1: Bow Electro-Optical FLIR / Navigation Camera Mast!
  const optMast = new MeshBuilder3D();
  optMast.addCylinder(0.24, 0.36, 0, 0.022, 0.028, 0.24, 'y', 7, DARK_METAL, { spec: 0.55 });
  optMast.addHemisphere(0.24, 0.48, 0, 0.085, 5, 10, WHITE_SAT, 0.55, 0.64, true);
  optMast.addCylinder(0.32, 0.48, 0, 0.038, 0.038, 0.04, 'x', 8, [0.10, 0.18, 0.26], { spec: 0.95, heat: 0.72 });

  // Sector 2: Iconic Flat White Rectangular Starlink-Style SATCOM Terminal!
  const starlink = new MeshBuilder3D();
  starlink.addBox(-0.22, 0.31, 0, 0.38, 0.04, 0.26, WHITE_SAT, { rotZ: -0.08, spec: 0.42, heat: 0.68 });
  starlink.addBox(-0.22, 0.285, 0, 0.34, 0.03, 0.22, DARK_METAL);
  // Secondary backup mesh radio whip antenna
  starlink.addCylinder(-0.50, 0.44, -0.14, 0.008, 0.010, 0.36, 'y', 5, [0.74, 0.78, 0.82]);

  // Sector 3: Hot Rear Hydro-Jet Thruster Nozzle & Steering Bucket (glowing in FLIR!)
  const jet = new MeshBuilder3D();
  jet.addCylinder(-0.72, 0.14, 0, 0.068, 0.082, 0.18, 'x', 10, GUN_STEEL, { spec: 0.62, heat: 0.96 });
  jet.addBox(-0.56, 0.26, 0, 0.18, 0.06, 0.26, DARK_METAL, { heat: 0.94 }); // Hot engine exhaust grille

  return new UnitRig3D('usv', [
    new RigNode3D('hull', boat, { pivot: [0, 0.06, 0], animRole: 'hover' }),
    new RigNode3D('bow_fuses', fuses, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('optical_mast', optMast, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('starlink_dish', starlink, { parent: 'hull', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('hydro_jet', jet, { parent: 'hull', sectorIdx: 3, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[0.84, 0.22, 0.0], [0.24, 0.52, 0.0], [-0.22, 0.36, 0.0], [-0.70, 0.20, 0.0]],
    boundsRadius: 1.28,
    camDist: 3.7,
    camHeight: 1.35
  });
}

export function registerSupportNavalMeshes3D() {
  registerUnitRigBuilder('ew', buildEwStationRig);
  registerUnitRigBuilder('rer_station', buildRerStationRig);
  registerUnitRigBuilder('usv', buildUsvRig);
}

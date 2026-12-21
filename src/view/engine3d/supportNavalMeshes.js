// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Electronic Warfare,
// SIGINT/RER Direction-Finding Station & Naval USV Attack Boat (ew, rer_station, usv).
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js?v=223u';
import { registerUnitRigBuilder } from './unitCatalog3d.js?v=223u';

const DARK_METAL = [0.13, 0.14, 0.16];
const GUN_STEEL = [0.22, 0.24, 0.27];
const GLASS = [0.12, 0.24, 0.34];
const VIOLET_EW = [0.68, 0.34, 0.98];
const VIOLET_GLOW = [0.84, 0.56, 1.0];
const CYAN_SIG = [0.18, 0.80, 0.98];
const WHITE_SAT = [0.92, 0.94, 0.96];

// ── 1. Tactical Field Electronic Warfare Station (`ew`, Stage 5.10 360° Tripod Kit) ──
// Pure vertex-colored procedural rig (0 new textures/shaders, minY = 0.000):
//   - Heavy tripod stand + telescoping mast on asphalt + ground power/RF cables
//   - Smoothly rotating parabolic dish + sector jammer antenna head (`animRole: 'radar'`)
//   - Low field diesel generator + 3 rugged military power/battery cases beside tripod

function buildEwStationRig(pal, faction = 'red') {
  const isAllied = faction === 'blue';
  const OLIVE_DARK = isAllied ? (pal?.era || [0.18, 0.23, 0.19]) : [0.16, 0.19, 0.14];
  const OLIVE_MID = isAllied ? (pal?.hull || [0.23, 0.28, 0.24]) : [0.22, 0.26, 0.19];
  const OLIVE_CASE = isAllied ? (pal?.hullLight || [0.29, 0.35, 0.30]) : [0.26, 0.29, 0.22];
  const CASE_BAND = isAllied ? (pal?.iff || [0.16, 0.56, 0.84]) : OLIVE_DARK;
  const STEEL_DARK = [0.14, 0.15, 0.17];
  const STEEL_MID = isAllied ? [0.31, 0.34, 0.38] : [0.28, 0.30, 0.33];
  const STEEL_LIGHT = isAllied ? [0.43, 0.47, 0.52] : [0.38, 0.41, 0.45];
  const RUBBER_FOOT = [0.07, 0.075, 0.08];
  const CABLE_DARK = [0.09, 0.095, 0.10];
  const DISH_FACE = isAllied ? [0.45, 0.50, 0.55] : [0.34, 0.37, 0.39];

  const hull = new MeshBuilder3D();

  // 1. Sturdy 3-legged heavy military tripod seated strictly flush at y = 0.000 (minY = 0.000!)
  const legAngles = [0.32, 2.41, 4.50];
  for (let i = 0; i < 3; i++) {
    const a = legAngles[i];
    const ca = Math.cos(a), sa = Math.sin(a);
    const footR = 0.36;
    const fx = ca * footR, fz = sa * footR;
    // Rubberized leveling footpad strictly on asphalt (bottom y = 0.000)
    hull.addBox(fx, 0.014, fz, 0.085, 0.028, 0.085, RUBBER_FOOT, { rotY: -a, spec: 0.10 });
    // Splayed tubular steel tripod leg from footpad (y = 0.022) up to collar hub (y = 0.56)
    hull.addEllipticalFrustum(
      fx * 0.96, 0.022, fz * 0.96, 0.022, 0.022,
      ca * 0.055, 0.54, sa * 0.055, 0.024, 0.024,
      0, 5, STEEL_DARK, { spec: 0.36 }
    );
    // Mid-height spreader strut locking tripod rigid
    hull.addEllipticalFrustum(
      fx * 0.54, 0.26, fz * 0.54, 0.011, 0.011,
      0, 0.26, 0, 0.011, 0.011,
      0, 4, STEEL_MID, { spec: 0.34 }
    );
  }
  // Central heavy tripod hub collar + lower mast tube + azimuth drive housing
  hull.addCylinder(0, 0.54, 0, 0.078, 0.086, 0.10, 'y', 8, OLIVE_DARK, { spec: 0.28, heat: 0.42 });
  hull.addCylinder(0, 0.26, 0, 0.036, 0.038, 0.05, 'y', 8, STEEL_DARK, { spec: 0.35 });
  hull.addCylinder(0, 0.74, 0, 0.044, 0.052, 0.38, 'y', 8, STEEL_MID, { spec: 0.40, heat: 0.48 });
  // Compact RF junction box clamped to mast collar
  hull.addBox(0.085, 0.56, 0.0, 0.09, 0.14, 0.11, OLIVE_MID, { spec: 0.24, heat: 0.62 });
  // Ground RF/power umbilical cable snaking on asphalt from tripod to generator (bottom y = 0.002)
  hull.addBox(-0.18, 0.012, 0.14, 0.42, 0.020, 0.028, CABLE_DARK, { rotY: 0.68, spec: 0.08 });
  hull.addBox(0.14, 0.012, -0.14, 0.34, 0.020, 0.024, CABLE_DARK, { rotY: 0.78, spec: 0.08 });

  // 2. Smoothly rotating parabolic dish + flanking sector jamming panel (`ew_mast`, `animRole: 'radar'`, pivot y = 0.94)
  const jammerMast = new MeshBuilder3D();
  // Azimuth rotator head + tilt yoke
  jammerMast.addCylinder(0, 0.04, 0, 0.068, 0.074, 0.09, 'y', 8, STEEL_DARK, { spec: 0.42, heat: 0.64 });
  jammerMast.addBox(0, 0.16, 0, 0.08, 0.18, 0.10, OLIVE_DARK, { spec: 0.30, heat: 0.58 });
  // Sculpted concave parabolic dish (multi-faceted steel-grey reflector facing +X, pitched +14 deg)
  jammerMast.addBox(-0.04, 0.26, 0, 0.045, 0.24, 0.28, OLIVE_MID, { rotZ: -0.22, spec: 0.32, heat: 0.60 });
  jammerMast.addBox(0.02, 0.27, 0, 0.032, 0.34, 0.42, DISH_FACE, { rotZ: -0.22, taperTopZ: 0.86, taperBotZ: 0.86, spec: 0.46, heat: 0.70 });
  // Winged outer dish facets creating crisp concave parabolic silhouette
  jammerMast.addBox(0.055, 0.27, -0.22, 0.026, 0.30, 0.12, STEEL_LIGHT, { rotY: 0.38, rotZ: -0.22, spec: 0.48 });
  jammerMast.addBox(0.055, 0.27,  0.22, 0.026, 0.30, 0.12, STEEL_LIGHT, { rotY: -0.38, rotZ: -0.22, spec: 0.48 });
  // Feed horn boom + central transceiver emitter cone in front of dish
  jammerMast.addCylinder(0.14, 0.29, 0, 0.012, 0.014, 0.22, 'x', 5, STEEL_DARK, { spec: 0.44 });
  jammerMast.addCylinder(0.24, 0.30, 0, 0.028, 0.018, 0.06, 'x', 6, STEEL_LIGHT, { spec: 0.52, heat: 0.82 });
  // Flanking vertical directional sector-jamming panel on rear/left of rotator + omni whip
  jammerMast.addBox(-0.16, 0.25, -0.14, 0.06, 0.34, 0.15, OLIVE_CASE, { rotY: 0.42, spec: 0.30, heat: 0.74 });
  jammerMast.addBox(-0.14, 0.25, -0.14, 0.025, 0.28, 0.11, STEEL_MID, { rotY: 0.42, spec: 0.42 });
  jammerMast.addCylinder(-0.12, 0.50, 0.12, 0.008, 0.010, 0.36, 'y', 5, STEEL_LIGHT, { spec: 0.50 });

  // 3. Sector 0: Low field military diesel generator on tubular skid frame (seated flush at y = 0.000!)
  const auxGen = new MeshBuilder3D();
  // Skid base strictly at y = 0.000
  auxGen.addBox(-0.42, 0.02, 0.34, 0.42, 0.04, 0.28, STEEL_DARK, { rotY: 0.24, spec: 0.34 });
  // Main olive-drab generator casing + cooling louvre vents
  auxGen.addBeveledBox(-0.42, 0.16, 0.34, 0.36, 0.24, 0.23, OLIVE_MID, 0.018, { rotY: 0.24, spec: 0.26, heat: 0.94 });
  auxGen.addBox(-0.42, 0.16, 0.46, 0.22, 0.14, 0.02, STEEL_DARK, { rotY: 0.24, spec: 0.36, heat: 0.98 });
  // Protective tubular top frame bars + small muffler stack
  auxGen.addBox(-0.42, 0.295, 0.34, 0.38, 0.022, 0.25, STEEL_MID, { rotY: 0.24, spec: 0.40 });
  auxGen.addCylinder(-0.54, 0.31, 0.28, 0.018, 0.020, 0.14, 'y', 6, STEEL_DARK, { heat: 0.98 });

  // 4. Sector 1: 3 rugged military power/battery/transceiver cases neatly arranged beside tripod (all flush at y = 0.000!)
  const powerCases = new MeshBuilder3D();
  // Case #1: large olive power-pack trunk
  powerCases.addBeveledBox(0.38, 0.10, -0.26, 0.30, 0.20, 0.20, OLIVE_CASE, 0.014, { rotY: -0.35, spec: 0.24, heat: 0.42 });
  powerCases.addBox(0.38, 0.18, -0.26, 0.31, 0.022, 0.21, CASE_BAND, { rotY: -0.35, spec: 0.28 });
  powerCases.addBox(0.38, 0.12, -0.155, 0.08, 0.04, 0.018, STEEL_LIGHT, { rotY: -0.35, spec: 0.46 });
  // Case #2: compact dark-steel battery case stacked beside Case #1
  powerCases.addBeveledBox(0.14, 0.075, -0.44, 0.24, 0.15, 0.17, OLIVE_DARK, 0.012, { rotY: 0.18, spec: 0.26, heat: 0.46 });
  powerCases.addBox(0.14, 0.155, -0.44, 0.12, 0.018, 0.03, STEEL_MID, { rotY: 0.18, spec: 0.42 });
  // Case #3: low rugged field transit case on rear-left
  powerCases.addBeveledBox(-0.34, 0.085, -0.32, 0.26, 0.17, 0.18, OLIVE_MID, 0.012, { rotY: 0.52, spec: 0.24, heat: 0.36 });
  powerCases.addBox(-0.34, 0.15, -0.32, 0.27, 0.02, 0.19, STEEL_DARK, { rotY: 0.52, spec: 0.32 });

  return new UnitRig3D('ew', [
    new RigNode3D('hull', hull),
    new RigNode3D('ew_mast', jammerMast, { parent: 'hull', pivot: [0.0, 0.92, 0.0], animRole: 'radar', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('rear_generator', auxGen, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
    new RigNode3D('power_cases', powerCases, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true })
  ], {
    sectorCenters: [[-0.42, 0.18, 0.34], [0.28, 0.12, -0.32], [0.0, 1.18, 0.0], [0.0, 0.42, 0.0]],
    boundsRadius: 0.88,
    camDist: 4.2,
    camHeight: 1.85,
    ewRigActive: true,
    ewTripodPresent: true,
    ewGeneratorAndCasesCount: 4,
    ewAntennaRotating: true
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

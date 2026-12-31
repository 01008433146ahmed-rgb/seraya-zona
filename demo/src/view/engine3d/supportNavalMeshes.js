// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 5: High-Detail 3D Electronic Warfare,
// SIGINT/RER Direction-Finding Station & Naval USV Attack Boat (ew, rer_station, usv).
// ═══════════════════════════════════════════════════════════════════════════

import { COMPACT_SOLDIER_METRICS, UNIFIED_SOLDIER_SCALE, MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js?v=7cae110824f7';
import { registerUnitRigBuilder } from './unitCatalog3d.js?v=7cae110824f7';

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
  // Stage 2.62 (?v=262a): Restrained dark matte military slate-olive finish (ZERO white/light-grey tilted cubes around РЭБ!)
  const OLIVE_DARK = isAllied ? [0.115, 0.132, 0.124] : [0.110, 0.124, 0.106];
  const OLIVE_MID = isAllied ? [0.142, 0.162, 0.152] : [0.138, 0.154, 0.132];
  const OLIVE_CASE = [0.098, 0.110, 0.108];
  const COFFER_LID = [0.110, 0.122, 0.120];
  const COFFER_TRIM = [0.074, 0.080, 0.084];
  const STEEL_DARK = [0.095, 0.102, 0.110];
  const STEEL_MID = [0.140, 0.148, 0.158];
  const STEEL_LIGHT = [0.166, 0.175, 0.186];
  const RUBBER_FOOT = [0.062, 0.066, 0.072];
  const CABLE_DARK = [0.072, 0.076, 0.082];
  const DISH_FACE = isAllied ? [0.172, 0.182, 0.194] : [0.160, 0.168, 0.178];

  const hull = new MeshBuilder3D();

  // 1. Sturdy 3-legged heavy military tripod seated strictly flush at y = 0.0000 (proportional to unified ~0.59m human scale!)
  const legAngles = [0.32, 2.41, 4.50];
  for (let i = 0; i < 3; i++) {
    const a = legAngles[i];
    const ca = Math.cos(a), sa = Math.sin(a);
    const footR = 0.25;
    const fx = ca * footR, fz = sa * footR;
    // Rubberized leveling footpad strictly on sidewalk/asphalt (bottom y = 0.0000, noBottom: true)
    hull.addBox(fx, 0.010, fz, 0.062, 0.020, 0.062, RUBBER_FOOT, { rotY: -a, noBottom: true, spec: 0.06 });
    // Splayed tubular steel tripod leg from footpad (y = 0.018) up to collar hub (y = 0.36)
    hull.addEllipticalFrustum(
      fx * 0.96, 0.018, fz * 0.96, 0.016, 0.016,
      ca * 0.042, 0.36, sa * 0.042, 0.018, 0.018,
      0, 5, STEEL_DARK, { spec: 0.14 }
    );
    // Mid-height spreader strut locking tripod rigid
    hull.addEllipticalFrustum(
      fx * 0.54, 0.175, fz * 0.54, 0.0085, 0.0085,
      0, 0.175, 0, 0.0085, 0.0085,
      0, 4, STEEL_MID, { spec: 0.14 }
    );
  }
  // Central heavy tripod hub collar + lower mast tube + azimuth drive housing
  hull.addCylinder(0, 0.36, 0, 0.056, 0.062, 0.072, 'y', 8, OLIVE_DARK, { spec: 0.12, heat: 0.42 });
  hull.addCylinder(0, 0.175, 0, 0.026, 0.028, 0.036, 'y', 8, STEEL_DARK, { spec: 0.14 });
  hull.addCylinder(0, 0.49, 0, 0.032, 0.038, 0.25, 'y', 8, STEEL_MID, { spec: 0.16, heat: 0.48 });
  // Compact RF junction box clamped to mast collar
  hull.addBox(0.062, 0.37, 0.0, 0.064, 0.098, 0.078, OLIVE_MID, { spec: 0.10, heat: 0.62 });
  // Short ground RF/power umbilical cable from tripod to hardware coffer (bottom y = 0.000, noBottom: true)
  hull.addBox(-0.10, 0.007, 0.07, 0.20, 0.014, 0.018, CABLE_DARK, { rotY: 0.42, noBottom: true, spec: 0.05 });

  // 2. Smoothly rotating parabolic dish + flanking sector jamming panel (`ew_mast`, `animRole: 'radar'`, pivot y = 0.60, top ~0.94m)
  const jammerMast = new MeshBuilder3D();
  // Azimuth rotator head + tilt yoke
  jammerMast.addCylinder(0, 0.028, 0, 0.048, 0.052, 0.062, 'y', 8, STEEL_DARK, { spec: 0.16, heat: 0.64 });
  jammerMast.addBox(0, 0.11, 0, 0.056, 0.125, 0.070, OLIVE_DARK, { spec: 0.12, heat: 0.58 });
  // Sculpted concave parabolic dish (matte dark-steel reflector facing +X, pitched +14 deg)
  jammerMast.addBox(-0.028, 0.18, 0, 0.032, 0.165, 0.195, OLIVE_MID, { rotZ: -0.22, spec: 0.12, heat: 0.60 });
  jammerMast.addBox(0.014, 0.188, 0, 0.022, 0.235, 0.29, DISH_FACE, { rotZ: -0.22, taperTopZ: 0.86, taperBotZ: 0.86, spec: 0.16, heat: 0.70 });
  // Winged outer dish facets creating crisp concave parabolic silhouette
  jammerMast.addBox(0.038, 0.188, -0.15, 0.018, 0.205, 0.084, STEEL_LIGHT, { rotY: 0.38, rotZ: -0.22, spec: 0.16 });
  jammerMast.addBox(0.038, 0.188,  0.15, 0.018, 0.205, 0.084, STEEL_LIGHT, { rotY: -0.38, rotZ: -0.22, spec: 0.16 });
  // Feed horn boom + central transceiver emitter cone in front of dish
  jammerMast.addCylinder(0.098, 0.20, 0, 0.0085, 0.010, 0.15, 'x', 5, STEEL_DARK, { spec: 0.16 });
  jammerMast.addCylinder(0.168, 0.208, 0, 0.020, 0.013, 0.042, 'x', 6, STEEL_MID, { spec: 0.18, heat: 0.82 });
  // Flanking vertical directional sector-jamming panel on rear/left of rotator + omni whip
  jammerMast.addBox(-0.11, 0.175, -0.098, 0.042, 0.235, 0.105, OLIVE_MID, { rotY: 0.42, spec: 0.12, heat: 0.74 });
  jammerMast.addBox(-0.096, 0.175, -0.098, 0.018, 0.195, 0.078, STEEL_DARK, { rotY: 0.42, spec: 0.14 });
  jammerMast.addCylinder(-0.084, 0.34, 0.084, 0.006, 0.007, 0.24, 'y', 5, STEEL_MID, { spec: 0.16 });

  // 3. Single neat axis-aligned (`rotY = 0`) dark matte military hardware/power coffer seated flush on ground (`minY = 0.0000`)
  const powerCoffer = new MeshBuilder3D();
  powerCoffer.addBox(-0.18, 0.048, 0.16, 0.20, 0.096, 0.14, OLIVE_CASE, { topCol: COFFER_LID, rotY: 0.0, noBottom: true, spec: 0.05, heat: 0.36 });
  powerCoffer.addBox(-0.18, 0.084, 0.16, 0.206, 0.014, 0.146, COFFER_TRIM, { rotY: 0.0, spec: 0.05 });

  // 4. Astra 3: Volumetric 6B47 / 6B45 / VKPO kneeling EW specialist (`ew_operator` + `ew_operator_torso`) operating the EW console!
  const ewCrewHipY = COMPACT_SOLDIER_METRICS.kneelCrewHipY * UNIFIED_SOLDIER_SCALE;
  const opLegs = new MeshBuilder3D();
  opLegs.addKneelingCrewLegs3D(pal, { leadSide: 1 });
  const opTorso = new MeshBuilder3D();
  opTorso.addKneelingCrewTorso3D(pal, {
    gogglesOnBrow: true,
    slungCarbine: true,
    leftHand: [0.150, 0.055, -0.042],
    rightHand: [0.142, 0.068, 0.044]
  });

  return new UnitRig3D('ew', [
    new RigNode3D('hull', hull),
    new RigNode3D('ew_mast', jammerMast, { parent: 'hull', pivot: [0.0, 0.60, 0.0], animRole: 'radar', sectorIdx: 2, hideWhenDestroyed: true }),
    new RigNode3D('power_cases', powerCoffer, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
    new RigNode3D('ew_operator', opLegs, { parent: 'hull', pivot: [-0.28, 0.0, -0.16], baseRot: [0, 0.56, 0], sectorIdx: 0 }),
    new RigNode3D('ew_operator_torso', opTorso, { parent: 'ew_operator', pivot: [0.0, ewCrewHipY, 0.0], sectorIdx: 0 })
  ], {
    sectorCenters: [[-0.28, 0.22, -0.16], [-0.18, 0.08, 0.16], [0.0, 0.80, 0.0], [0.0, 0.30, 0.0]],
    boundsRadius: 0.66,
    camDist: 3.6,
    camHeight: 1.55,
    ewRigActive: true,
    ewTripodPresent: true,
    ewGeneratorAndCasesCount: 3,
    ewOperatorCount: 1,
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

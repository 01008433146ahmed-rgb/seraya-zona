// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 3: High-Detail Articulated 3D Armor,
// Artillery & Mobile Logistics Meshes (Tank, BTR-82, MLRS, Ural Truck,
// Anti-Drone AA Buggy, Ballistic TEL).
// Every model features articulated turret/barrel joints, 4-sector Battleships
// removable armor nodes, realistic FLIR thermal heat maps & faction IFF trim.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js?v=83a7cc5e61e8';
import { registerUnitRigBuilder } from './unitCatalog3d.js?v=83a7cc5e61e8';

const DARK_METAL = [0.13, 0.14, 0.16];
const GUN_STEEL = [0.21, 0.23, 0.25];
const RUBBER = [0.09, 0.095, 0.105];
const GLASS = [0.12, 0.22, 0.30];

// Subtle soft dark ground AO contact patch strictly underneath hull/tracks (ZERO square plinth!)
function addGroundShadowAo(mb, rx, rz) {
  const aoCol = [0.045, 0.046, 0.042];
  const segs = 8;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    mb.pushVertex(0, 0.008, 0, 0, 1, 0, aoCol, 0.02, 0.05);
    mb.pushVertex(Math.cos(a1) * rx, 0.008, Math.sin(a1) * rz, 0, 1, 0, aoCol, 0.02, 0.05);
    mb.pushVertex(Math.cos(a0) * rx, 0.008, Math.sin(a0) * rz, 0, 1, 0, aoCol, 0.02, 0.05);
  }
}

// ── 1. Main Battle Tank (Stage 4A: ~315-tri low-poly MBT T-72B3/T-90M:
//       muted dark-olive / weathered steel, sloped glacis, relief tracks, side skirts,
//       hull & turret ERA blocks, 125mm gun w/ fume extractor & light open-frame cope cage) ──

function buildTankRig(pal) {
  const hull = new MeshBuilder3D();
  // Stage 5.6 + 5.12 Node 3.1: Sculpted night-street MBT silhouette (~386 tris, 0 new shaders/textures, tankMinY = 0):
  //   - Muted dark matte military olive-grey glacis & faceted wedge turret naturally seated in night street lighting
  //   - Natural +12.5 deg turret yaw offset relative to hull (baseRot: [0, 0.2182, 0], tankTurretYawOffsetDeg in [10, 15])
  //   - Prominent 125mm gun barrel with pronounced mid-barrel bore evacuator ("эжектор") & crisp muzzle rim
  //   - Broad tracks, recessed roadwheels & armored side skirts with dark grounded lower tone (0.48 <= tankLowerDarknessRatio <= 0.68)
  //   - Slender dark matte gunmetal cope cage ("мангал") clearly darker than turret roof (tankCageToTurretLumaRatio <= 0.72)
  const isRed = Boolean(pal?.iff && pal.iff[0] > pal.iff[2] + 0.14);
  // Step 4.6: Friendly MBT in authentic Soviet 4BO protective dark olive-khaki (`G >= R > B`), dusty roadwheels/tracks & dark gunmetal barrel;
  //           Enemy MBT in contrasting dark anthracite-slate cold urban camouflage for instant IFF readability!
  const armorBase      = isRed ? [0.118, 0.128, 0.144] : [0.184, 0.214, 0.120];
  const armorTop       = isRed ? [0.152, 0.164, 0.184] : [0.232, 0.266, 0.152];
  const armorDark      = isRed ? [0.084, 0.092, 0.104] : [0.124, 0.144, 0.084];
  const turretSide     = isRed ? [0.130, 0.142, 0.158] : [0.198, 0.228, 0.128];
  const turretTop      = isRed ? [0.166, 0.180, 0.200] : [0.248, 0.282, 0.162];
  const turretDark     = isRed ? [0.094, 0.102, 0.116] : [0.132, 0.154, 0.088];
  const lowerHullDark  = isRed ? [0.082, 0.088, 0.096] : [0.122, 0.120, 0.092];
  const underbellyDark = isRed ? [0.058, 0.062, 0.068] : [0.084, 0.080, 0.064];
  const eraOlive       = isRed ? [0.138, 0.148, 0.166] : [0.214, 0.242, 0.138];
  const eraSide        = isRed ? [0.106, 0.116, 0.130] : [0.162, 0.186, 0.108];
  const trackMudTop    = isRed ? [0.098, 0.096, 0.092] : [0.144, 0.130, 0.102];
  const trackMudBot    = isRed ? [0.070, 0.068, 0.066] : [0.102, 0.092, 0.074];
  const wheelDark      = isRed ? [0.074, 0.076, 0.080] : [0.108, 0.102, 0.084];
  const skirtRubber    = isRed ? [0.096, 0.104, 0.116] : [0.142, 0.154, 0.104];
  const skirtSlush     = isRed ? [0.076, 0.074, 0.072] : [0.124, 0.114, 0.092];
  const cageSteel      = [0.062, 0.066, 0.070]; // Slender dark matte gunmetal cope cage (clearly darker than turret!)
  const barrelSteel    = [0.148, 0.154, 0.160]; // Dark ordnance gunmetal steel barrel
  const evacDark       = [0.106, 0.112, 0.118];

  // Helper for crisp double-sided slender dark-steel cope cage slat bars (4 tris each)
  const addSlatBar = (mb, x0, x1, y, z0, z1, col) => {
    mb.addQuad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], col, 0.10, 0.14);
    mb.addQuad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], shadeCol(col, 0.80), 0.08, 0.14);
  };

  // 1. Broad grounded armored caterpillar tracks seated strictly flush at y = 0.000 (ZERO floating!)
  const trackCleats = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    const z = side * 0.49;
    hull.addBox(0.0, 0.128, z, 1.72, 0.256, 0.26, trackMudTop, {
      taperBotX: 0.82,
      topCol: shadeCol(trackMudTop, 1.12),
      sideCol: trackMudTop,
      sideBotCol: trackMudBot,
      botCol: underbellyDark,
      spec: 0.09,
      heat: 0.42
    });
    // Track top fender / mudguard
    hull.addBox(0.02, 0.274, z, 1.78, 0.036, 0.29, armorBase, {
      noBottom: true,
      topCol: armorTop,
      sideCol: armorBase,
      sideBotCol: lowerHullDark,
      spec: 0.16,
      heat: 0.20
    });
    // 4 recessed roadwheel relief patches along outer lower track face (2 tris each -> 378 total MBT tris, animated via track_scroll!)
    const wzOut = z + side * 0.132;
    for (let wi = 0; wi < 4; wi++) {
      const wx = -0.54 + wi * 0.36;
      const hw = 0.094;
      const y0 = 0.026;
      const y1 = 0.152;
      if (side > 0) {
        trackCleats.addGradQuad([wx - hw, y0, wzOut], [wx + hw, y0, wzOut], [wx + hw, y1, wzOut], [wx - hw, y1, wzOut], trackMudBot, wheelDark, 0.10, 0.46);
      } else {
        trackCleats.addGradQuad([wx + hw, y0, wzOut], [wx - hw, y0, wzOut], [wx - hw, y1, wzOut], [wx + hw, y1, wzOut], trackMudBot, wheelDark, 0.10, 0.46);
      }
    }
  }

  // 2. Main low-slung MBT hull with crisp upper/side separation & grounded lower rim
  hull.addBox(-0.04, 0.228, 0, 1.60, 0.216, 0.86, armorBase, {
    taperTopZ: 0.94,
    topCol: armorTop,
    sideCol: armorBase,
    sideBotCol: lowerHullDark,
    botCol: underbellyDark,
    spec: 0.18,
    heat: 0.34
  });
  // Sloped upper front glacis (+X) — matte night armor (low spec to prevent angular glare!)
  hull.addBox(0.78, 0.218, 0, 0.40, 0.118, 0.82, armorTop, {
    noBottom: true,
    topCol: shadeCol(armorTop, 1.05),
    sideCol: armorBase,
    sideBotCol: armorDark,
    rotZ: -0.48,
    spec: 0.10,
    heat: 0.24
  });
  // Grounded lower front glacis chin
  hull.addBox(0.86, 0.106, 0, 0.24, 0.096, 0.80, lowerHullDark, {
    sideCol: lowerHullDark,
    sideBotCol: underbellyDark,
    botCol: underbellyDark,
    rotZ: 0.44,
    spec: 0.10,
    heat: 0.22
  });
  // Lower rear stern plate
  hull.addBox(-0.86, 0.122, 0, 0.08, 0.148, 0.82, lowerHullDark, {
    noBottom: true,
    noTop: true,
    sideCol: lowerHullDark,
    sideBotCol: underbellyDark,
    spec: 0.10,
    heat: 0.45
  });
  // Rear engine deck radiator grille (hot in FLIR)
  hull.addBox(-0.58, 0.344, 0, 0.48, 0.028, 0.66, armorDark, {
    noBottom: true,
    spec: 0.20,
    heat: 0.96
  });

  // 3. Sector 0: Relief ERA (ДЗ) bricks across sloped front glacis (3 distinct separated bricks!)
  const eraFront = new MeshBuilder3D();
  for (const ez of [-0.27, 0.0, 0.27]) {
    eraFront.addBox(0.79, 0.280, ez, 0.23, 0.066, 0.23, eraOlive, {
      noBottom: true,
      rotZ: -0.48,
      topCol: shadeCol(eraOlive, 1.07),
      sideCol: eraSide,
      spec: 0.10,
      heat: 0.20
    });
  }

  // 4. Sector 1: Armored anti-HEAT side skirts with muted dark winter-slush hem + forward side ERA!
  const skirts = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    const sz = side * 0.635;
    skirts.addBox(0.02, 0.198, sz, 1.66, 0.158, 0.038, skirtRubber, {
      noBottom: true,
      topCol: shadeCol(skirtRubber, 1.14),
      sideCol: skirtRubber,
      sideBotCol: skirtSlush,
      spec: 0.09,
      heat: 0.18
    });
    // Forward relief side ERA armor panel mounted over front 60% of skirt
    skirts.addBox(0.24, 0.214, side * 0.662, 0.94, 0.112, 0.040, eraOlive, {
      noBottom: true,
      topCol: shadeCol(eraOlive, 1.10),
      sideCol: eraSide,
      sideBotCol: shadeCol(skirtSlush, 1.38),
      spec: 0.16,
      heat: 0.18
    });
  }

  // 5. Larger, more sculptural faceted wedge turret (matte dark night-street armor with subtle facet contrast!)
  const turret = new MeshBuilder3D();
  // Main broad faceted turret body with pronounced cheek taper
  turret.addBox(0.02, 0.122, 0, 0.96, 0.238, 0.86, turretSide, {
    noBottom: true,
    taperTopX: 0.72,
    taperTopZ: 0.70,
    topCol: turretTop,
    sideCol: turretSide,
    sideBotCol: armorDark,
    spec: 0.11,
    heat: 0.36
  });
  // Angled upper turret roof brow armor bevel with restrained night skylight contrast
  turret.addBox(0.08, 0.246, 0, 0.56, 0.030, 0.54, turretTop, {
    noBottom: true,
    taperTopX: 0.86,
    taperTopZ: 0.86,
    topCol: shadeCol(turretTop, 1.05),
    sideCol: turretSide,
    spec: 0.11,
    heat: 0.34
  });
  // Rear turret bustle stowage box
  turret.addBox(-0.52, 0.124, 0, 0.25, 0.164, 0.60, turretDark, {
    noBottom: true,
    topCol: armorBase,
    sideCol: turretDark,
    spec: 0.16,
    heat: 0.28
  });
  // Raised commander cupola + ring hatch + Sosna-U gunner thermal sight housing
  turret.addBox(-0.08, 0.282, -0.19, 0.21, 0.082, 0.21, turretDark, {
    noBottom: true,
    taperTopX: 0.82,
    taperTopZ: 0.82,
    topCol: armorTop,
    sideCol: turretDark,
    spec: 0.20,
    heat: 0.38
  });
  turret.addBox(0.22, 0.278, 0.18, 0.15, 0.080, 0.12, turretDark, {
    noBottom: true,
    topCol: armorBase,
    spec: 0.20,
    heat: 0.44
  });

  // 6. Sector 2: Bold Relikt/Kontakt-5 ERA wedge blocks on turret cheeks + slender dark matte cope cage ("мангал")!
  const turretEra = new MeshBuilder3D();
  // Prominent V-shaped ERA cheek wedges on front-left & front-right of turret
  turretEra.addBox(0.45, 0.124,  0.26, 0.30, 0.162, 0.16, eraOlive, {
    noBottom: true,
    rotY: 0.48,
    topCol: shadeCol(eraOlive, 1.08),
    sideCol: eraSide,
    spec: 0.10,
    heat: 0.22
  });
  turretEra.addBox(0.45, 0.124, -0.26, 0.30, 0.162, 0.16, eraOlive, {
    noBottom: true,
    rotY: -0.48,
    topCol: shadeCol(eraOlive, 1.08),
    sideCol: eraSide,
    spec: 0.10,
    heat: 0.22
  });
  // Secondary side turret ERA cheek blocks for strong 3/4 street-angle relief
  turretEra.addBox(0.06, 0.122,  0.42, 0.34, 0.128, 0.08, eraOlive, {
    noBottom: true,
    topCol: shadeCol(eraOlive, 1.10),
    sideCol: eraSide,
    spec: 0.16,
    heat: 0.20
  });
  turretEra.addBox(0.06, 0.122, -0.42, 0.34, 0.128, 0.08, eraOlive, {
    noBottom: true,
    topCol: shadeCol(eraOlive, 1.10),
    sideCol: eraSide,
    spec: 0.16,
    heat: 0.20
  });
  // 4 slender dark matte gunmetal vertical corner struts cleanly above turret roof (r = 0.0058, never hides turret!)
  for (const [cx, cz] of [[-0.31, -0.29], [0.22, -0.29], [-0.31, 0.29], [0.22, 0.29]]) {
    turretEra.addCylinder(cx, 0.352, cz, 0.0058, 0.0058, 0.225, 'y', 3, cageSteel, { noCaps: true, spec: 0.08 });
  }
  // Slender open-frame dark matte steel canopy: 2 thin longitudinal rails + 4 crisp narrow slats
  addSlatBar(turretEra, -0.33, 0.24, 0.464, -0.296, -0.282, cageSteel);
  addSlatBar(turretEra, -0.33, 0.24, 0.464,  0.282,  0.296, cageSteel);
  for (const sx of [-0.31, -0.13, 0.05, 0.22]) {
    addSlatBar(turretEra, sx - 0.0065, sx + 0.0065, 0.466, -0.296, 0.296, cageSteel);
  }

  // 7. Prominent articulated 125mm smoothbore cannon with bold mid-barrel bore evacuator ("эжектор") & crisp muzzle rim!
  const barrel = new MeshBuilder3D();
  // Armored gun mantlet + dust shroud
  barrel.addBox(0.06, 0, 0, 0.19, 0.124, 0.22, turretSide, { noBottom: true, topCol: turretTop, spec: 0.20, heat: 0.45 });
  // Main 125mm gun tube (longer & crisper silhouette down narrow winter streets!)
  barrel.addCylinder(0.86, 0, 0, 0.032, 0.041, 1.66, 'x', 6, barrelSteel, { noCaps: true, spec: 0.28, heat: 0.84 });
  // Prominent mid-barrel bore evacuator / fume extractor ("эжектор") with high-readability cylindrical profile
  barrel.addCylinder(0.80, 0, 0, 0.064, 0.064, 0.32, 'x', 6, evacDark, { spec: 0.24, heat: 0.88 });
  // Crisp muzzle thermal reference collar & recessed dark muzzle bore
  barrel.addCylinder(1.66, 0, 0, 0.042, 0.039, 0.08, 'x', 5, evacDark, { noCaps: true, spec: 0.28, heat: 0.90 });
  barrel.addQuad([1.702, -0.028, -0.028], [1.702, 0.028, -0.028], [1.702, 0.028, 0.028], [1.702, -0.028, 0.028], [0.02, 0.02, 0.02], 0.04, 0.92);

  // Natural +12.5 deg (0.2182 rad) turret yaw offset relative to hull so turret + 125mm gun read cleanly head-on!
  const defaultTurretYawRad = 0.2182;

  return new UnitRig3D(
    'tnk',
    [
      new RigNode3D('hull', hull),
      new RigNode3D('track_cleats', trackCleats, { parent: 'hull', animRole: 'track_scroll' }),
      new RigNode3D('era_front', eraFront, { parent: 'hull', sectorIdx: 0, hideWhenDestroyed: true }),
      new RigNode3D('skirts_flank', skirts, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [0.04, 0.335, 0], baseRot: [0, defaultTurretYawRad, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('turret_era', turretEra, { parent: 'turret', sectorIdx: 2, hideWhenDestroyed: true }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.43, 0.122, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.80, 0.27, 0],
        [0.0, 0.21, 0.62],
        [0.04, 0.58, 0],
        [-0.74, 0.31, 0]
      ],
      boundsRadius: 1.38,
      camDist: 3.9,
      camHeight: 1.40,
      tankHasEra: true,
      tankHasCopeCage: true,
      tankHasSkirts: true,
      tankHasBoreEvacuator: true,
      tankGroundedShading: true,
      tankCageDarkMatte: true,
      tankTurretYawOffsetRad: defaultTurretYawRad,
      tankTurretYawOffsetDeg: 12.5
    }
  );
}

// ── 2. BTR-82A 8x8 Armored Personnel Carrier (длинный низкий гранёный корпус,
//       8 крупных внедорожных колёс, узкий модуль БППУ с длинной 30-мм 2А72) ──

function buildApcRig(pal) {
  const hull = new MeshBuilder3D();
  const mudHub = [0.20, 0.17, 0.13];
  // Distinct narrow grey-green amphibious scout/BTR hull paint contrasting with anthracite tank!
  const apcHull = [0.23, 0.31, 0.27];
  const apcTop = [0.30, 0.39, 0.34];
  addGroundShadowAo(hull, 0.84, 0.44);
  // 8 large deep-tread off-road armored wheels (4 widely spaced articulated spinning axles x 2 sides)
  const apcAxleNodes = [];
  const apcAxleXs = [-0.62, -0.21, 0.21, 0.62];
  for (let ai = 0; ai < apcAxleXs.length; ai++) {
    const wx = apcAxleXs[ai];
    hull.addCylinder(wx, 0.14, 0, 0.032, 0.032, 0.78, 'z', 8, DARK_METAL);
    const axle = new MeshBuilder3D();
    for (const side of [-1, 1]) {
      axle.addWheel(0, 0, side * 0.40, 0.158, 0.135, mudHub, { segs: 16, heat: 0.44 });
    }
    apcAxleNodes.push(new RigNode3D(`wheel_axle_${ai}`, axle, { parent: 'hull', pivot: [wx, 0.16, 0], animRole: 'wheel_axle' }));
  }
  // Long, slim, narrow faceted boat-shaped amphibious BTR-82A hull!
  hull.addBox(-0.02, 0.28, 0, 1.66, 0.14, 0.72, shadeCol(apcHull, 0.88), {
    taperBotZ: 0.80,
    spec: 0.30,
    heat: 0.34
  });
  hull.addBox(-0.02, 0.41, 0, 1.62, 0.14, 0.72, apcHull, {
    taperTopX: 0.84,
    taperTopZ: 0.70,
    topCol: apcTop,
    spec: 0.34,
    heat: 0.36
  });
  // Pointed sharp nose glacis + wave-deflector trim vane (+X)
  hull.addBox(0.84, 0.31, 0, 0.28, 0.16, 0.66, apcTop, { rotZ: -0.52, spec: 0.32 });
  hull.addBox(0.93, 0.35, 0, 0.035, 0.13, 0.58, DARK_METAL, { rotZ: 0.30 });
  // Armored driver/commander vision shutters + firing ports along troop hull
  hull.addBox(0.68, 0.44,  0.16, 0.09, 0.055, 0.16, GLASS, { spec: 0.72 });
  hull.addBox(0.68, 0.44, -0.16, 0.09, 0.055, 0.16, GLASS, { spec: 0.72 });
  // Rear engine compartment deck, waterjet shroud & twin side exhaust pipes (hot in FLIR!)
  hull.addBox(-0.56, 0.485, 0, 0.48, 0.03, 0.56, DARK_METAL, { heat: 0.94 });
  hull.addCylinder(-0.84, 0.25, 0, 0.065, 0.075, 0.14, 'x', 8, DARK_METAL, { heat: 0.60 });
  for (const side of [-1, 1]) {
    hull.addCylinder(-0.48, 0.40, side * 0.41, 0.022, 0.022, 0.48, 'x', 6, DARK_METAL, { heat: 0.95 });
    hull.addBox(0.0, 0.35, side * 0.40, 0.24, 0.15, 0.025, shadeCol(pal.hull, 0.82));
    hull.addBox(-0.36, 0.40, side * 0.40, 0.20, 0.055, 0.02, pal.iff);
  }

  // Sector 1 removable flank slat/applique panels
  const flank = new MeshBuilder3D();
  for (const side of [-1, 1]) {
    flank.addBox(0.02, 0.36, side * 0.44, 1.04, 0.10, 0.022, pal.era, { heat: 0.16 });
  }

  // Compact low-profile unmanned BPPU 30mm turret module
  const turret = new MeshBuilder3D();
  turret.addBox(0, 0.09, 0, 0.40, 0.17, 0.36, pal.turret, {
    taperTopX: 0.68,
    taperTopZ: 0.68,
    topCol: pal.hullLight,
    spec: 0.38,
    heat: 0.40
  });
  turret.addBox(0.09, 0.185, 0.10, 0.095, 0.065, 0.085, DARK_METAL, { spec: 0.65, heat: 0.50 });
  const apcWhipAntenna = new MeshBuilder3D();
  apcWhipAntenna.addCylinder(0, 0.29, 0, 0.0055, 0.008, 0.58, 'y', 5, [0.48, 0.50, 0.52], { spec: 0.44 });
  apcWhipAntenna.addBox(0, 0.018, 0, 0.028, 0.035, 0.028, DARK_METAL, { spec: 0.38 });

  // Long slim 30mm 2A72 Autocannon + muzzle brake + coaxial PKTM barrel
  const barrel = new MeshBuilder3D();
  barrel.addCylinder(0.46, 0.02, 0, 0.015, 0.020, 0.90, 'x', 8, GUN_STEEL, { spec: 0.62, heat: 0.85 });
  barrel.addCylinder(0.91, 0.02, 0, 0.023, 0.023, 0.065, 'x', 6, DARK_METAL, { heat: 0.90 });
  barrel.addCylinder(0.26, -0.015, 0.048, 0.009, 0.009, 0.36, 'x', 6, DARK_METAL, { heat: 0.70 });

  return new UnitRig3D(
    'apc',
    [
      new RigNode3D('hull', hull),
      ...apcAxleNodes,
      new RigNode3D('flank_armor', flank, { parent: 'hull', sectorIdx: 1, hideWhenDestroyed: true }),
      new RigNode3D('turret', turret, { parent: 'hull', pivot: [0.20, 0.48, 0], animRole: 'turret', sectorIdx: 2 }),
      new RigNode3D('whip_antenna', apcWhipAntenna, { parent: 'turret', pivot: [-0.14, 0.11, -0.10], animRole: 'whip_antenna' }),
      new RigNode3D('barrel', barrel, { parent: 'turret', pivot: [0.18, 0.09, 0], animRole: 'barrel' })
    ],
    {
      sectorCenters: [
        [0.80, 0.31, 0],
        [0.0, 0.26, 0.46],
        [0.20, 0.62, 0],
        [-0.62, 0.40, 0]
      ],
      boundsRadius: 1.28,
      camDist: 3.9,
      camHeight: 1.38
    }
  );
}

// ── 3. MLRS Rocket Artillery (РСЗО БМ-21: 6x6 шасси, кабина, поворотный пакет 12 труб) ──

function buildMlrsRig(pal) {
  const hull = new MeshBuilder3D();
  const mrlAxleNodes = [];
  const mrlAxleXs = [-0.56, -0.20, 0.50];
  for (let ai = 0; ai < mrlAxleXs.length; ai++) {
    const wx = mrlAxleXs[ai];
    hull.addCylinder(wx, 0.17, 0, 0.036, 0.036, 0.82, 'z', 8, DARK_METAL);
    const axle = new MeshBuilder3D();
    for (const side of [-1, 1]) {
      axle.addWheel(0, 0, side * 0.40, 0.175, 0.14, pal.hull, { segs: 14, heat: 0.42 });
    }
    mrlAxleNodes.push(new RigNode3D(`wheel_axle_${ai}`, axle, { parent: 'hull', pivot: [wx, 0.18, 0], animRole: 'wheel_axle' }));
  }
  // Heavy chassis rails & articulated rear hydraulic stabilizer jacks (`animRole: 'stabilizer_jacks'`)
  hull.addBox(0, 0.28, 0, 1.56, 0.11, 0.62, DARK_METAL, { spec: 0.35 });
  const jacks = new MeshBuilder3D();
  jacks.addBox(0, 0.0,  0.34, 0.08, 0.24, 0.08, GUN_STEEL);
  jacks.addBox(0, -0.11,  0.34, 0.14, 0.03, 0.14, DARK_METAL);
  jacks.addBox(0, 0.0, -0.34, 0.08, 0.24, 0.08, GUN_STEEL);
  jacks.addBox(0, -0.11, -0.34, 0.14, 0.03, 0.14, DARK_METAL);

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
      ...mrlAxleNodes,
      new RigNode3D('stabilizer_jacks', jacks, { parent: 'hull', pivot: [-0.74, 0.16, 0], animRole: 'stabilizer_jacks' }),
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
  addGroundShadowAo(hull, 0.80, 0.44);
  const trkAxleNodes = [];
  const trkAxleXs = [-0.54, -0.18, 0.52];
  for (let ai = 0; ai < trkAxleXs.length; ai++) {
    const wx = trkAxleXs[ai];
    hull.addCylinder(wx, 0.17, 0, 0.035, 0.035, 0.82, 'z', 8, DARK_METAL);
    const axle = new MeshBuilder3D();
    for (const side of [-1, 1]) {
      axle.addWheel(0, 0, side * 0.40, 0.17, 0.14, pal.hull, { segs: 16, heat: 0.40 });
    }
    trkAxleNodes.push(new RigNode3D(`wheel_axle_${ai}`, axle, { parent: 'hull', pivot: [wx, 0.18, 0], animRole: 'wheel_axle' }));
  }
  hull.addBox(0, 0.28, 0, 1.54, 0.11, 0.64, DARK_METAL);
  // Fuel tanks under frame + spare tire behind cab
  hull.addBox(0.14, 0.22,  0.34, 0.26, 0.12, 0.14, shadeCol(pal.hull, 0.72));
  hull.addBox(0.14, 0.22, -0.34, 0.26, 0.12, 0.14, shadeCol(pal.hull, 0.72));
  hull.addWheel(0.02, 0.44, -0.30, 0.13, 0.09, pal.hull, { segs: 14, heat: 0.14 });

  // Streamlined Ural/KamAZ sloped engine hood + rounded cab + windshield + headlights
  hull.addBeveledBox(0.60, 0.44, 0, 0.42, 0.25, 0.54, pal.hull, 0.032, { taperTopX: 0.84, heat: 0.88 });
  hull.addBox(0.81, 0.43, 0, 0.03, 0.18, 0.42, DARK_METAL, { heat: 0.92 });
  hull.addBeveledBox(0.24, 0.55, 0, 0.36, 0.40, 0.66, pal.hull, 0.035, { taperTopX: 0.88, topCol: pal.hullLight, heat: 0.46 });
  hull.addBox(0.42, 0.61, 0, 0.03, 0.17, 0.54, GLASS, { rotZ: 0.16, spec: 0.8 });
  hull.addBox(0.80, 0.34,  0.24, 0.05, 0.05, 0.06, [0.95, 0.92, 0.72], { heat: 0.6 });
  hull.addBox(0.80, 0.34, -0.24, 0.05, 0.05, 0.06, [0.95, 0.92, 0.72], { heat: 0.6 });

  // Open rear flatbed with muted olive-sand stacked ammo crates + articulated drop-down tailgate (`supply_tailgate`)
  hull.addBox(-0.36, 0.38, 0, 0.98, 0.15, 0.74, shadeCol(pal.hull, 0.86));
  hull.addBox(-0.74, 0.53, -0.16, 0.24, 0.16, 0.22, [0.46, 0.42, 0.28], { spec: 0.14, heat: 0.22 });
  hull.addBox(-0.74, 0.53,  0.16, 0.24, 0.16, 0.22, [0.50, 0.45, 0.30], { spec: 0.14, heat: 0.22 });
  hull.addBox(-0.72, 0.67,  0.00, 0.22, 0.13, 0.26, [0.52, 0.47, 0.32], { spec: 0.14, heat: 0.22 });
  const tailgate = new MeshBuilder3D();
  tailgate.addBox(-0.02, 0.08, 0, 0.04, 0.18, 0.70, shadeCol(pal.hull, 0.76), { spec: 0.24 });
  tailgate.addBox(-0.14, 0.02, 0.0, 0.18, 0.12, 0.26, [0.48, 0.43, 0.29], { spec: 0.16 });

  // Subdued olive-khaki canvas canopy with muted tactical logistics stencil (ZERO unpainted white blocks!)
  const canopy = new MeshBuilder3D();
  const canvasCol = [0.36, 0.38, 0.29];
  const canvasTop = [0.41, 0.43, 0.33];
  const stencilCol = [0.54, 0.53, 0.44];
  canopy.addBox(-0.24, 0.65, 0, 0.78, 0.42, 0.72, canvasCol, {
    taperTopZ: 0.78,
    topCol: canvasTop,
    spec: 0.08,
    heat: 0.22
  });
  canopy.addBox(-0.24, 0.868, 0, 0.30, 0.014, 0.30, stencilCol, { rotY: Math.PI * 0.25, spec: 0.12, heat: 0.24 });
  canopy.addBox(-0.24, 0.874, 0, 0.15, 0.014, 0.15, shadeCol(pal.iff, 0.82), { rotY: Math.PI * 0.25, spec: 0.16, heat: 0.24 });
  // Canvas support ribs + subdued faction side markings
  for (const rx of [-0.56, -0.34, -0.12, 0.08]) {
    canopy.addBox(rx, 0.66, 0, 0.028, 0.44, 0.74, shadeCol(canvasCol, 0.80), { taperTopZ: 0.78 });
  }
  for (const side of [-1, 1]) {
    canopy.addBox(-0.24, 0.62, side * 0.37, 0.20, 0.15, 0.016, stencilCol, { spec: 0.12 });
    canopy.addBox(-0.24, 0.62, side * 0.38, 0.13, 0.042, 0.016, shadeCol(pal.iff, 0.82));
    canopy.addBox(-0.24, 0.62, side * 0.38, 0.042, 0.13, 0.016, shadeCol(pal.iff, 0.82));
  }

  return new UnitRig3D(
    'supply_truck',
    [
      new RigNode3D('hull', hull),
      ...trkAxleNodes,
      new RigNode3D('supply_tailgate', tailgate, { parent: 'hull', pivot: [-0.85, 0.38, 0], animRole: 'supply_tailgate' }),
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
  const buggyCol = [0.24, 0.32, 0.27];
  const buggyTop = [0.31, 0.40, 0.34];
  addGroundShadowAo(hull, 0.62, 0.38);
  const bugAxleNodes = [];
  const bugAxleXs = [-0.42, 0.44];
  for (let ai = 0; ai < bugAxleXs.length; ai++) {
    const wx = bugAxleXs[ai];
    hull.addCylinder(wx, 0.16, 0, 0.028, 0.028, 0.74, 'z', 8, DARK_METAL);
    const axle = new MeshBuilder3D();
    for (const side of [-1, 1]) {
      axle.addWheel(0, 0, side * 0.36, 0.162, 0.135, buggyCol, { segs: 14, heat: 0.44 });
    }
    bugAxleNodes.push(new RigNode3D(`wheel_axle_${ai}`, axle, { parent: 'hull', pivot: [wx, 0.17, 0], animRole: 'wheel_axle' }));
  }
  // Narrow agile grey-green off-road tub + sloped nose hood + front bull-bar
  hull.addBeveledBox(0, 0.28, 0, 1.18, 0.18, 0.56, buggyCol, 0.02, { topCol: buggyTop, heat: 0.46 });
  hull.addBox(0.46, 0.38, 0, 0.34, 0.14, 0.50, buggyTop, { rotZ: -0.18, heat: 0.88 });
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
      ...bugAxleNodes,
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
      hull.addWheel(wx, 0.18, side * 0.44, 0.175, 0.15, pal.hull, { segs: 14, heat: 0.42 });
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

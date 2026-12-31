// ═══════════════════════════════════════════════════════════════════════
// UNIT 07: atg — Расчёт ПТРК 9М133 «Корнет» — Deep Realism Overhaul
// - Detailed 9P163-1 folding steel tripod with spade feet, clamping collars,
//   traversing cradle, elevation/azimuth handwheels & pistol grip trigger
// - Ribbed 9M133 fiberglass launch tube with rubber end shock bumpers,
//   yellow warhead band, canvas carry sling & spare canister in open wood crate
// - Sculpted 1PN79-1 thermal unit with sunshade hood, coated germanium lens,
//   top laser guidance module, knurled dials & rubber eyecup
// - Heroic 3/4 operator-flank framing showing full Kornet tripod, 1PN79,
//   violent simultaneous rear backblast + corkscrew spiral smoke trail!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7cae110824f7';
import { registerUnit } from './registry.js?v=7cae110824f7';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  makeOpticalLensAssembly,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=7cae110824f7';

export function createAtgmUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_atg_Kornet';

  // ── 1. Heavy 9P163-1 Folding Steel Tripod + Clamps & Ground Spades ──
  const tripodHub = new THREE.Vector3(0, 0.72, -0.35);
  const hubBody = makeLathe(
    [
      [0.068, 0],
      [0.080, 0.08],
      [0.058, 0.16]
    ],
    18,
    materials.armorDark
  );
  hubBody.position.copy(tripodHub);
  group.add(hubBody);

  const footCoords = [
    [0, 0.02, -1.02],
    [-0.58, 0.02, 0.22],
    [0.58, 0.02, 0.22]
  ];
  const collarGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.070, 12);
  const spadeProto = makeBeveledPolygon(
    [
      [-0.058, 0],
      [0.058, 0],
      [0.042, 0.065],
      [-0.042, 0.065]
    ],
    0.105,
    0.01,
    materials.armorDark
  );
  const bolts = [];

  footCoords.forEach(([fx, fy, fz]) => {
    const start = tripodHub.clone();
    const end = new THREE.Vector3(fx, fy, fz);
    group.add(makeTube([start, end], 0.023, 8, 8, materials.militaryArmor));

    const mid = start.clone().lerp(end, 0.45);
    const lockCollar = new THREE.Mesh(collarGeo, materials.gunmetal);
    lockCollar.position.copy(mid);
    lockCollar.lookAt(end);
    lockCollar.rotateX(Math.PI * 0.5);
    group.add(lockCollar);

    const spade = new THREE.Mesh(spadeProto.geometry, materials.armorDark);
    spade.position.set(fx, 0.01, fz);
    spade.castShadow = true;
    group.add(spade);
    bolts.push({ pos: [fx, 0.075, fz], scale: 0.95 });
  });

  // ── 2. Traversing Launcher Cradle + Handwheels + 9M133 Tube + 1PN79 Thermal ──
  const launcherGroup = new THREE.Group();
  launcherGroup.position.set(0, 0.90, -0.35);
  group.add(launcherGroup);

  const cradle = makeBeveledPlate(0.30, 0.14, 0.36, 0.018, materials.armorDark);
  launcherGroup.add(cradle);

  const wheelGeo = new THREE.TorusGeometry(0.048, 0.0085, 8, 16);
  for (const [hx, hy, hz] of [[-0.18, -0.02, 0.14], [0.18, -0.02, 0.02]]) {
    const wheel = new THREE.Mesh(wheelGeo, materials.gunmetal);
    wheel.rotation.y = Math.PI * 0.5;
    wheel.position.set(hx, hy, hz);
    launcherGroup.add(wheel);
  }

  const triggerGrip = makeBeveledPlate(0.036, 0.115, 0.050, 0.006, materials.polymerBlack);
  triggerGrip.position.set(-0.16, -0.09, 0.12);
  triggerGrip.rotation.x = 0.22;
  launcherGroup.add(triggerGrip);

  // 9M133 152mm Cylindrical Launch Container + End Shock Caps + Yellow Band + Sling
  const tube = makeLathe(
    [
      [0.078, -0.62],
      [0.104, -0.59],
      [0.104, -0.49],
      [0.084, -0.46],
      [0.084, 0.46],
      [0.104, 0.49],
      [0.104, 0.60],
      [0.078, 0.63],
      [0.072, 0.46]
    ],
    24,
    materials.warheadOlive
  );
  tube.rotation.x = -Math.PI * 0.5;
  tube.position.set(0.06, 0.15, -0.08);
  launcherGroup.add(tube);

  const warheadBand = new THREE.Mesh(new THREE.CylinderGeometry(0.086, 0.086, 0.048, 20), materials.hazardYellow);
  warheadBand.rotation.x = Math.PI * 0.5;
  warheadBand.position.set(0.06, 0.15, -0.43);
  launcherGroup.add(warheadBand);

  // Rubberized rear blast bumper ring & carrying sling
  const clampGeo = new THREE.TorusGeometry(0.089, 0.012, 8, 20);
  for (const bz of [-0.24, 0.10]) {
    const band = new THREE.Mesh(clampGeo, materials.gunmetal);
    band.position.set(0.06, 0.15, bz);
    launcherGroup.add(band);
    bolts.push({ pos: [0.06, 0.86, -0.35 + bz], scale: 0.95 });
  }
  launcherGroup.add(
    makeTube(
      [
        [0.148, 0.15, -0.48],
        [0.192, 0.065, -0.08],
        [0.148, 0.15, 0.34]
      ],
      0.012,
      12,
      6,
      materials.tacticalFabric
    )
  );
  group.add(makeInstancedBolts(bolts, 0.012, 0.012, materials.gunmetal));

  // Sculpted 1PN79-1 Thermal Sight + 1P45 Laser Guidance Optical Module + Sunshade Hood
  const sightHousing = makeBeveledPlate(0.19, 0.20, 0.35, 0.022, materials.militaryArmor);
  sightHousing.position.set(-0.19, 0.13, -0.06);
  launcherGroup.add(sightHousing);

  const sightTopPlate = makeBeveledPlate(0.16, 0.026, 0.28, 0.007, materials.gunmetal);
  sightTopPlate.position.set(-0.19, 0.232, -0.04);
  launcherGroup.add(sightTopPlate);

  // Side focus knob + glowing status LED on rear panel of 1PN79
  const sightKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.028, 12), materials.gunmetal);
  sightKnob.rotation.z = Math.PI * 0.5;
  sightKnob.position.set(-0.29, 0.15, 0.01);
  launcherGroup.add(sightKnob);

  const sightLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.008), materials.ledGreen);
  sightLed.position.set(-0.22, 0.17, 0.12);
  launcherGroup.add(sightLed);

  const thermalLens = makeOpticalLensAssembly(0.058, 0.14, materials.gunmetal, materials.opticsGlass);
  thermalLens.position.set(-0.19, 0.135, -0.21);
  thermalLens.rotation.y = Math.PI;
  launcherGroup.add(thermalLens);

  const laserPort = makeOpticalLensAssembly(0.028, 0.08, materials.polymerBlack, materials.opticsGlass);
  laserPort.position.set(-0.19, 0.235, -0.19);
  laserPort.rotation.y = Math.PI;
  launcherGroup.add(laserPort);

  const eyepiece = makeLathe(
    [
      [0.024, 0],
      [0.034, 0.065],
      [0.038, 0.095],
      [0.028, 0.10]
    ],
    14,
    materials.polymerBlack
  );
  eyepiece.rotation.x = Math.PI * 0.5;
  eyepiece.position.set(-0.19, 0.13, 0.115);
  launcherGroup.add(eyepiece);

  // Open Wooden ATGM Transport Crate + Spare 9M133 Reload Canister resting cleanly beside tripod
  const spareCrate = makeBeveledPlate(0.46, 0.18, 1.24, 0.014, materials.woodCrate);
  spareCrate.position.set(0.86, 0.09, -0.12);
  spareCrate.rotation.y = 0.26;
  group.add(spareCrate);

  const spareTube = new THREE.Mesh(tube.geometry, materials.warheadOlive);
  spareTube.rotation.set(-Math.PI * 0.5, 0.26, 0);
  spareTube.position.set(0.84, 0.24, -0.12);
  spareTube.castShadow = true;
  group.add(spareTube);

  // 9M133 Kornet Guided Missile with glowing rear laser-rider beacon
  const missile = new THREE.Group();
  const mBody = makeLathe([[0.002, 0.98], [0.068, 0.78], [0.070, 0.0]], 14, materials.warheadOlive);
  mBody.rotation.x = -Math.PI * 0.5;
  missile.add(mBody);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 10), materials.flashCore);
  beacon.position.z = 0.09;
  missile.add(beacon);
  missile.visible = false;
  group.add(missile);

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3(0.06, 1.05, -1.04);
  const _backblastPos = new THREE.Vector3(0.06, 1.05, 0.34);
  const _fireDir = new THREE.Vector3(0, 0, -1);
  const _backDir = new THREE.Vector3(0, 0.14, 1).normalize();
  const _p = new THREE.Vector3();
  const _lookP = new THREE.Vector3();
  const _dustCenter = new THREE.Vector3(0, 0.06, -0.22);
  const _impDust = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    launcherGroup.rotation.set(0, 0, 0);
    missile.visible = false;

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(-0.78, 1.28, 0.96);
      camera.lookAt(0.06, 0.96, -12);
      return;
    }

    // ── Deep Realism Kornet ATGM Sequence (3.5s) ──
    // 0.00 - 0.36: Heroic 3/4 operator-flank framing showing tripod, 1PN79 thermal sight,
    //              handwheels, ribbed 9M133 tube & spare reload canister!
    // 0.36 - 0.68: Violent simultaneous front ignition + fiery REAR BACKBLAST jet + dust ring
    //              + spiraling Kornet missile weaving downrange with thick corkscrew rocket smoke!
    // 0.68 - 1.00: Telephoto push downrange onto tandem-HEAT detonation fireball!
    const slewT = smooth01(0.0, 0.32, tNorm);
    launcherGroup.rotation.y = lerp(0.14, 0.0, slewT);

    const launchT = 0.36;
    if (tNorm >= launchT && tNorm < 0.74) {
      const flyF = clamp01((tNorm - launchT) / 0.38);
      _p.lerpVectors(_muzzlePos, targetPos, flyF);
      const spiralAmp = Math.sin(flyF * Math.PI) * 0.42;
      _p.x += Math.cos(flyF * Math.PI * 10) * spiralAmp;
      _p.y += Math.sin(flyF * Math.PI * 10) * spiralAmp + Math.sin(flyF * Math.PI) * 0.62;
      missile.visible = true;
      missile.position.copy(_p);
      _lookP.set(_p.x, _p.y, _p.z + 1);
      missile.lookAt(_lookP);
      fx.showTracer(_muzzlePos, _p, 0.97, 1.75);
      fx.emitSpiralSmokeTrail?.(_muzzlePos, targetPos, flyF, 18);
    }

    if (tNorm >= launchT && tNorm < launchT + 0.19) {
      const fAge = (tNorm - launchT) / 0.19;
      const fInt = Math.pow(1 - fAge, 1.32);
      fx.showMuzzleFlash(_muzzlePos, _fireDir, fInt, 1.42, false);
      fx.showBackblastFlash?.(_backblastPos, _backDir, fInt * 1.35, 1.65);
      fx.emitSparks(_muzzlePos, _fireDir, fAge, 16, 13, 0.42);
      fx.emitSparks(_backblastPos, _backDir, fAge, 18, 11, 0.58);
      launcherGroup.rotation.x = Math.sin(fAge * Math.PI * 2.5) * Math.exp(-fAge * 3.5) * 0.032;
    }
    if (tNorm >= launchT && tNorm < 0.85) {
      const sAge = clamp01((tNorm - launchT) / 0.49);
      fx.emitSmokeBurst(_backblastPos, _backDir, sAge, 12, 1.9, 2.25, 0x45474a);
      fx.showGroundDustRing(_dustCenter, sAge, 5.6, 1.05);
    }
    if (tNorm >= 0.73) {
      const impAge = clamp01((tNorm - 0.73) / 0.27);
      fx.showImpactExplosion(targetPos, impAge, 2.18);
      _impDust.set(targetPos.x, 0.06, targetPos.z);
      fx.showGroundDustRing(_impDust, impAge, 5.8, 0.94);
    }

    const breathX = Math.sin(tSec * 1.9) * 0.005;
    const breathY = Math.cos(tSec * 2.7) * 0.004;

    if (tNorm < 0.68) {
      // Heroic operator-flank 3/4 view showing entire tripod, 1PN79 thermal sight, ribbed 9M133 tube,
      // spare canister crate, violent rear backblast & spiraling rocket smoke down the avenue!
      const dollyT = smooth01(0.0, 0.35, tNorm);
      const lAge = Math.max(0, tNorm - launchT);
      const kick = tNorm >= launchT ? Math.sin(clamp01(lAge * 26) * Math.PI) * Math.exp(-lAge * 15) * 0.072 : 0;
      const sh = tNorm >= launchT ? Math.exp(-lAge * 11) * 0.062 : 0;
      camera.fov = lerp(47, 52, smooth01(launchT, launchT + 0.08, tNorm)) - smooth01(launchT + 0.12, 0.66, tNorm) * 4;
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-1.08, -0.88, dollyT) + breathX + Math.sin(tNorm * 230) * sh,
        lerp(1.26, 1.20, dollyT) + breathY + Math.cos(tNorm * 195) * sh + kick * 0.4,
        lerp(1.38, 1.14, dollyT) + kick
      );
      camera.lookAt(lerp(0.18, 0.10, dollyT), lerp(0.88, 0.96, dollyT), lerp(-5.5, -18, dollyT));
    } else {
      const zT = smooth01(0.68, 0.76, tNorm);
      const impSh = tNorm >= 0.73 ? Math.exp(-(tNorm - 0.73) * 14) * 0.075 : 0;
      camera.fov = lerp(48, 25, zT);
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-0.74, -0.42, zT) + Math.sin(tNorm * 190) * impSh,
        lerp(1.24, 1.85, zT) + Math.cos(tNorm * 215) * impSh,
        lerp(0.88, -5.8, zT)
      );
      camera.lookAt(targetPos.x, targetPos.y + 1.5, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.5,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.14, 0.78, -0.32),
    orbitCamPos: new THREE.Vector3(1.58, 1.32, 0.96),
    fpsCamRest: {
      pos: new THREE.Vector3(-0.78, 1.28, 0.96),
      lookAt: new THREE.Vector3(0.06, 0.96, -12),
      fov: 48
    },
    update
  };
}

registerUnit('atg', createAtgmUnit);

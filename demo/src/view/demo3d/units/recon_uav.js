// ═══════════════════════════════════════════════════════════════════════
// RECON UAV (`recon_uav`) — Fixed-Wing Tactical Recon Drone — Deep Realism
// - Sculpted Lathe composite fuselage, beveled swept high wings with dark
//   upturned winglets, V-tail stabilizers, nose tractor prop with spinning
//   getRotorBlurTexture blur disc, & under-belly gyro-stabilized EO/IR turret!
// - Phase 1 (0..0.36): Flies heroically right down the ruined Bakhmut urban
//   canyon (eliminating the barren empty ground!) banking past shattered
//   apartment blocks & smoke plumes.
// - Phase 2 (0.36..1.00): Live gyro-stabilized onboard EO/TV gimbal scan
//   with smooth optical zoom & real enemy target acquisition brackets!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=49d87ed6eef8';
import { registerUnit } from './registry.js?v=49d87ed6eef8';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeOpticalLensAssembly,
  clamp01,
  lerp,
  smooth01
} from '../scene/geomUtils.js?v=49d87ed6eef8';
import { getRotorBlurTexture } from '../scene/smokeSystem.js?v=49d87ed6eef8';

function createReconUavUnit(materials) {
  const group = new THREE.Group();
  group.name = 'Unit_ReconUAV';

  const airframe = new THREE.Group();
  group.add(airframe);

  const hullMat = materials.crackedConcrete || materials.militaryArmor;
  const trimMat = materials.militaryArmor || materials.armorDark;
  const darkMat = materials.polymerBlack || materials.gunmetal;
  const glassMat = materials.opticsGlass || darkMat;

  // 1. Sculpted Aerodynamic Composite Fuselage (LatheGeometry, zero bare cylinders!)
  const fuselage = makeLathe(
    [
      [0.015, 0.92],
      [0.072, 0.78],
      [0.118, 0.56],
      [0.122, -0.25],
      [0.088, -0.55],
      [0.044, -1.25],
      [0.036, -1.42]
    ],
    18,
    hullMat
  );
  fuselage.rotation.x = -Math.PI * 0.5;
  airframe.add(fuselage);

  // Dorsal satellite datalink fairing hump + air-data pitot tube
  const datalink = makeBeveledPlate(0.11, 0.055, 0.38, 0.014, trimMat);
  datalink.position.set(0, 0.13, -0.18);
  airframe.add(datalink);

  // 2. High-Mounted Swept Tapered Composite Wings + Upturned Winglets (2.8m span)
  const wingProto = makeBeveledPolygon(
    [
      [0.0, -0.19],
      [1.42, -0.05],
      [1.42, 0.14],
      [0.0, 0.18]
    ],
    0.032,
    0.008,
    hullMat
  );
  const wingletProto = makeBeveledPolygon(
    [
      [0.0, -0.10],
      [0.24, 0.02],
      [0.24, 0.14],
      [0.0, 0.12]
    ],
    0.018,
    0.004,
    darkMat
  );
  const vtailProto = makeBeveledPolygon(
    [
      [0.0, -0.10],
      [0.52, 0.04],
      [0.52, 0.18],
      [0.0, 0.12]
    ],
    0.020,
    0.004,
    trimMat
  );

  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingProto.geometry, hullMat);
    wing.rotation.x = Math.PI * 0.5;
    if (side < 0) wing.scale.x = -1;
    wing.position.set(0, 0.115, -0.08);
    wing.castShadow = true;
    airframe.add(wing);

    const winglet = new THREE.Mesh(wingletProto.geometry, darkMat);
    winglet.rotation.y = Math.PI * 0.5;
    winglet.rotation.z = side * 0.24;
    winglet.position.set(side * 1.40, 0.12, 0.02);
    airframe.add(winglet);

    const stab = new THREE.Mesh(vtailProto.geometry, trimMat);
    stab.rotation.x = Math.PI * 0.5;
    if (side < 0) stab.scale.x = -1;
    stab.position.set(0, 0.05, 1.24);
    stab.rotation.z = side * 0.56;
    airframe.add(stab);
  }

  // 3. Nose Tractor Propeller Spinner + Spinning Blades + Translucent Motion-Blur Disc
  const propHub = new THREE.Group();
  propHub.position.set(0, 0, -0.94);
  airframe.add(propHub);

  const spinner = makeLathe([[0.003, 0.11], [0.048, 0.02], [0.050, 0.0]], 12, darkMat);
  spinner.rotation.x = -Math.PI * 0.5;
  propHub.add(spinner);

  const propDiscMat = new THREE.MeshBasicMaterial({
    map: getRotorBlurTexture(256),
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const propDisc = new THREE.Mesh(new THREE.CircleGeometry(0.26, 20), propDiscMat);
  propDisc.renderOrder = 8;
  propHub.add(propDisc);

  // 4. Under-Nose Gyro-Stabilized EO/IR Dual-Lens Optical Gimbal Turret
  const gimbalMount = new THREE.Group();
  gimbalMount.position.set(0, -0.125, -0.44);
  airframe.add(gimbalMount);

  const turretNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.068, 0.075, 12), darkMat);
  gimbalMount.add(turretNeck);

  const turretBall = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), darkMat);
  turretBall.position.y = -0.068;
  gimbalMount.add(turretBall);

  const mainLens = makeOpticalLensAssembly(0.042, 0.075, materials.gunmetal || darkMat, glassMat);
  mainLens.position.set(-0.022, -0.088, -0.078);
  mainLens.rotation.y = Math.PI;
  mainLens.rotation.x = 0.32;
  gimbalMount.add(mainLens);

  const irLens = makeOpticalLensAssembly(0.026, 0.06, materials.gunmetal || darkMat, glassMat);
  irLens.position.set(0.045, -0.082, -0.076);
  irLens.rotation.y = Math.PI;
  irLens.rotation.x = 0.32;
  gimbalMount.add(irLens);

  const _uavPos = new THREE.Vector3();
  const _lookTarget = new THREE.Vector3(0, 1.2, -36);
  const _osdState = {
    altM: 380,
    speedKmh: 116,
    zoomX: 3.5,
    scanProgress: 0,
    locked: false,
    gridX: 9,
    gridY: 5,
    timerSec: 0,
    detectedTargets: []
  };

  function update(tNorm, elapsed, modeObj, camera, _fx, optic) {
    const u = clamp01(tNorm);

    // Bank smoothly RIGHT OVER the ruined urban Bakhmut canyon (never over empty outer terrain!)
    const flightX = lerp(-2.4, 2.2, u) + Math.sin(u * Math.PI) * 1.4;
    const flightY = lerp(12.8, 11.4, u) + Math.sin(u * Math.PI * 2) * 0.25;
    const flightZ = lerp(-4.5, -24.0, u);
    _uavPos.set(flightX, flightY, flightZ);

    airframe.position.copy(_uavPos);
    airframe.rotation.set(
      -0.06 + Math.sin(u * Math.PI) * 0.03,
      -0.18 + u * 0.24,
      -0.24 + Math.sin(u * Math.PI) * 0.14,
      'YXZ'
    );
    propHub.rotation.z = elapsed * 64;
    gimbalMount.rotation.y = Math.sin(u * 4.2) * 0.28;

    // Phase 1 (0.00 - 0.36): Heroic chase flyover looking down the destroyed urban avenue past the UAV!
    if (u < 0.36) {
      airframe.visible = true;
      const p1 = smooth01(0.0, 0.36, u);
      camera.fov = lerp(46, 42, p1);
      camera.updateProjectionMatrix();
      camera.position.set(
        flightX + lerp(2.15, 1.75, p1),
        flightY + lerp(0.78, 0.55, p1),
        flightZ + lerp(2.55, 2.05, p1)
      );
      camera.lookAt(flightX * 0.92, flightY - 0.18, flightZ - 2.4);
      optic.clear();
      return;
    }

    // Phase 2 (0.36 - 1.00): Onboard gyro-stabilized EO/TV gimbal scanning & locking target quarter
    airframe.visible = false;
    const p2 = clamp01((u - 0.36) / 0.64);
    const zoomEase = smooth01(0.0, 0.78, p2);
    const locked = u >= 0.78;

    camera.fov = lerp(46, 20, zoomEase);
    camera.updateProjectionMatrix();

    const camDriftX = lerp(-3.6, 1.0, p2);
    const camY = lerp(17.5, 14.2, p2);
    const camZ = lerp(-12.5, -22.0, p2);
    camera.position.set(camDriftX, camY, camZ);

    // Realistic gyro-stabilized micro-jitter settling cleanly on sector lock
    const gyroDrift = locked ? 0.05 : 0.62;
    _lookTarget.set(
      Math.sin(p2 * 3.1) * gyroDrift + Math.cos(elapsed * 8.2) * 0.04,
      1.1 + Math.sin(elapsed * 5.8) * 0.025,
      lerp(-35.0, -50.0, zoomEase)
    );
    camera.lookAt(_lookTarget);

    _osdState.altM = lerp(392, 368, p2);
    _osdState.speedKmh = 114 + Math.sin(elapsed * 2.5) * 3;
    _osdState.zoomX = lerp(2.0, 12.0, zoomEase);
    _osdState.scanProgress = p2;
    _osdState.locked = locked;
    _osdState.gridX = modeObj?.gridX ?? 9;
    _osdState.gridY = modeObj?.gridY ?? 5;
    _osdState.timerSec = elapsed;
    _osdState.detectedTargets = Array.isArray(modeObj?.detectedTargets) ? modeObj.detectedTargets : [];
    optic.render('recon_uav', _osdState);
  }

  return {
    group,
    duration: 2.55,
    isRecon: true,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 12.5, -12),
    orbitCamPos: new THREE.Vector3(2.8, 13.4, -10.0),
    fpsCamRest: {
      pos: new THREE.Vector3(-0.45, 13.6, -2.25),
      lookAt: new THREE.Vector3(-2.0, 12.1, -16.0),
      fov: 46
    },
    update
  };
}

registerUnit('recon_uav', createReconUavUnit);

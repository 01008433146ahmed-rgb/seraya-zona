// ═══════════════════════════════════════════════════════════════════════
// UNIT 11: fpv — FPV-дроны (Радио) 7" Carbon FPV — Deep Realism Overhaul
// - 7" deadcat carbon frame, 4 brushless motors with copper stators,
//   spinning 3-blade props + translucent motion-blur discs, 6S LiPo with
//   yellow velcro straps, rear 5.8GHz Pagoda VTX antenna, zip-tied OG-7V
//   warhead + copper contact detonator whiskers (усики замыкателя)
// - Phase 1 (0..0.35s): Macro-exterior spin-up on launch crate showing full
//   carbon frame, spinning blur rotors, LiPo, Pagoda antenna & copper whiskers!
// - Phase 2-4: Authentic wide-angle 5.8GHz FPV goggles feed showing prop
//   tips + warhead whiskers at frame bottom & realistic RF static ramp!
// - Shared geometries across arms/motors/blades for lean geometry memory.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=6377f736fbba';
import { registerUnit } from './registry.js?v=6377f736fbba';
import {
  makeBeveledPlate,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  makeOpticalLensAssembly,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=6377f736fbba';
import {
  getRotorBlurTexture,
  getContactShadowTexture
} from '../scene/smokeSystem.js?v=6377f736fbba';

export function createFpvRadioUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_fpv_Radio7';

  const pad = makeBeveledPlate(0.56, 0.20, 0.46, 0.012, materials.woodCrate);
  pad.position.set(0, 0.10, 0);
  group.add(pad);

  const drone = new THREE.Group();
  const restY = 0.33;
  drone.position.set(0, restY, 0);
  group.add(drone);

  // Dual-deck carbon-fiber deadcat chassis + arming LED
  const body = makeBeveledPlate(0.115, 0.036, 0.245, 0.005, materials.carbonFiber);
  drone.add(body);

  const armLed = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.008), materials.ledRed);
  armLed.position.set(-0.058, 0.01, 0.05);
  drone.add(armLed);

  const rotors = [];
  const blurDiscs = [];
  const bladeMat = materials.polymerBlack.clone();
  bladeMat.transparent = true;
  bladeMat.opacity = 1.0;

  const rotorBlurTex = getRotorBlurTexture(256);
  const blurMat = new THREE.MeshStandardMaterial({
    map: rotorBlurTex,
    color: 0xd0d4d8,
    roughness: 0.42,
    metalness: 0.25,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const blurGeo = new THREE.CircleGeometry(0.104, 22);
  const motorProto = makeLathe([[0.012, 0], [0.020, 0.006], [0.020, 0.024], [0.006, 0.034]], 14, materials.gunmetal);
  const statorGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.010, 12);
  const bladeProto = makeBeveledPlate(0.098, 0.0028, 0.017, 0.0006, bladeMat);

  const bolts = [];
  const arms = [
    [-0.175, -0.145],
    [0.175, -0.145],
    [-0.155, 0.165],
    [0.155, 0.165]
  ];
  arms.forEach(([mx, mz]) => {
    drone.add(makeTube([[0, 0, mz * 0.3], [mx, 0, mz]], 0.009, 6, 6, materials.carbonFiber));
    drone.add(makeTube([[0, 0.009, mz * 0.35], [mx * 0.9, 0.009, mz * 0.9]], 0.003, 6, 6, materials.polymerBlack));

    const motor = new THREE.Mesh(motorProto.geometry, materials.gunmetal);
    motor.position.set(mx, 0.002, mz);
    motor.castShadow = true;
    drone.add(motor);

    const stator = new THREE.Mesh(statorGeo, materials.copperSpool);
    stator.position.set(mx, 0.013, mz);
    drone.add(stator);

    bolts.push({ pos: [mx * 0.85, 0.01, mz * 0.85], scale: 0.55 });
    bolts.push({ pos: [mx * 0.25, 0.021, mz * 0.5], scale: 0.6 });

    const hub = new THREE.Group();
    hub.position.set(mx, 0.032, mz);
    for (let b = 0; b < 3; b++) {
      const bl = new THREE.Mesh(bladeProto.geometry, bladeMat);
      bl.position.x = 0.049;
      const w = new THREE.Group();
      w.rotation.y = (b / 3) * Math.PI * 2;
      w.add(bl);
      hub.add(w);
    }
    drone.add(hub);
    rotors.push(hub);

    const blurDisc = new THREE.Mesh(blurGeo, blurMat);
    blurDisc.rotation.x = -Math.PI * 0.5;
    blurDisc.position.set(mx, 0.034, mz);
    blurDisc.renderOrder = 8;
    blurDisc.visible = false;
    drone.add(blurDisc);
    blurDiscs.push(blurDisc);
  });
  drone.add(makeInstancedBolts(bolts, 0.005, 0.004, materials.brassShell));

  // 6S LiPo pack + Yellow Velcro Straps + XT60 Lead
  const batt = makeBeveledPlate(0.058, 0.044, 0.128, 0.006, materials.polymerBlack);
  batt.position.set(0, 0.042, 0.02);
  drone.add(batt);

  const strapProto = makeBeveledPlate(0.064, 0.050, 0.018, 0.002, materials.hazardYellow);
  for (const bz of [-0.015, 0.052]) {
    const strap = new THREE.Mesh(strapProto.geometry, materials.hazardYellow);
    strap.position.set(0, 0.042, bz);
    drone.add(strap);
  }

  // Iconic rear 5.8GHz Pagoda VTX mushroom antenna + Crossfire T-antenna
  drone.add(makeTube([[0, 0.02, 0.11], [0, 0.095, 0.165], [0, 0.145, 0.185]], 0.0038, 8, 6, materials.gunmetal));
  const vtxCap = makeLathe([[0.004, 0], [0.020, 0.01], [0.020, 0.025], [0.003, 0.034]], 12, materials.polymerBlack);
  vtxCap.position.set(0, 0.14, 0.185);
  drone.add(vtxCap);
  drone.add(makeTube([[-0.078, 0.02, 0.138], [0.078, 0.02, 0.138]], 0.003, 6, 6, materials.gunmetal));

  // Forward FPV Camera + Underslung OG-7V Warhead + Zip Ties + Copper Contact Whiskers
  const cam = makeOpticalLensAssembly(0.014, 0.038, materials.polymerBlack, materials.opticsGlass);
  cam.position.set(0, 0.014, -0.118);
  cam.rotation.y = Math.PI;
  drone.add(cam);

  const warhead = makeLathe(
    [
      [0.002, 0.25],
      [0.025, 0.195],
      [0.026, 0.02],
      [0.014, -0.02]
    ],
    16,
    materials.warheadOlive
  );
  warhead.rotation.x = -Math.PI * 0.5;
  warhead.position.set(0, -0.042, -0.055);
  drone.add(warhead);

  const tieGeo = new THREE.TorusGeometry(0.029, 0.0035, 6, 14);
  for (const wz of [-0.075, -0.145]) {
    const tie = new THREE.Mesh(tieGeo, materials.polymerBlack);
    tie.position.set(0, -0.040, wz);
    drone.add(tie);
  }

  const whiskersGroup = new THREE.Group();
  drone.add(whiskersGroup);
  for (const sx of [-1, 1]) {
    whiskersGroup.add(
      makeTube(
        [
          [sx * 0.012, -0.042, -0.23],
          [sx * 0.048, -0.012, -0.30],
          [sx * 0.072, 0.016, -0.355]
        ],
        0.0022,
        10,
        6,
        materials.copperSpool
      )
    );
  }

  for (const sx of [-0.115, 0.115]) {
    drone.add(
      makeTube(
        [
          [sx, 0, -0.10],
          [sx, -0.125, -0.09],
          [sx, -0.125, 0.10],
          [sx, 0, 0.11]
        ],
        0.0055,
        10,
        6,
        materials.polymerBlack
      )
    );
  }

  const contactShadowTex = getContactShadowTexture(128);
  const crateShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.70,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });
  const crateShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.40), crateShadowMat);
  crateShadow.rotation.x = -Math.PI * 0.5;
  crateShadow.position.set(0, 0.204, 0);
  crateShadow.renderOrder = 4;
  group.add(crateShadow);

  const groundShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });
  const groundShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.92, 0.86), groundShadowMat);
  groundShadow.rotation.x = -Math.PI * 0.5;
  groundShadow.position.set(0, 0.012, 0);
  groundShadow.renderOrder = 3;
  group.add(groundShadow);

  const targetPos = ctx.targetPos.clone();
  const liftoffApexY = restY + 2.25;
  const cruiseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, liftoffApexY, -0.40),
    new THREE.Vector3(-0.22, liftoffApexY + 0.65, -4.6),
    new THREE.Vector3(-2.0, 4.2, -16.0),
    new THREE.Vector3(1.9, 4.8, -30.0),
    new THREE.Vector3(-0.30, 3.5, -42.5),
    new THREE.Vector3(0.0, 1.25, -51.6)
  ]);

  const _pos = new THREE.Vector3();
  const _lookPos = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _camW = new THREE.Vector3();
  const _ahead = new THREE.Vector3();
  const _tangentLook = new THREE.Vector3();
  const _dustCenter = new THREE.Vector3(0, 0.06, 0);
  const _osdState = {
    voltage: 23.2,
    timerSec: 0,
    pitchDeg: 5,
    rollDeg: 0,
    altM: 0.3,
    speedKmh: 0,
    distM: 52,
    staticLevel: 0.14,
    armed: true,
    seed: 7
  };

  function setRotorVisuals(rpmFactor, spinAngle) {
    bladeMat.opacity = lerp(1.0, 0.16, rpmFactor);
    blurMat.opacity = lerp(0.0, 0.84, rpmFactor);
    const showBlur = rpmFactor > 0.04;
    for (let i = 0; i < rotors.length; i++) {
      const dir = i % 2 ? 1 : -1;
      rotors[i].rotation.y = spinAngle * dir;
      blurDiscs[i].visible = showBlur;
      blurDiscs[i].rotation.z = spinAngle * 0.44 * dir + i * 1.1;
    }
  }

  function updateContactShadows(dx, dy, dz) {
    const h = Math.max(0, dy - restY);
    const crateFade = clamp01(1.0 - Math.hypot(dx, dz) / 0.42);
    crateShadow.position.set(dx * 0.4, 0.204, dz * 0.4);
    crateShadow.scale.setScalar(1.0 + h * 0.65);
    crateShadowMat.opacity = (0.70 / (1.0 + h * 2.5)) * crateFade;
    crateShadow.visible = crateShadowMat.opacity > 0.01;

    groundShadow.position.set(dx, 0.012, dz);
    groundShadow.scale.setScalar(1.0 + h * 0.78);
    groundShadowMat.opacity = 0.48 / (1.0 + h * 0.92);
    groundShadow.visible = groundShadowMat.opacity > 0.015;
  }

  function update(tNorm, tSec, info, camera, fx, optic) {
    drone.visible = true;

    if (info.mode === 'orbit') {
      drone.position.set(0, restY, 0);
      drone.rotation.set(0, 0, 0);
      setRotorVisuals(0.0, tSec * 12);
      updateContactShadows(0, restY, 0);
      optic.clear();
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      drone.position.set(0, restY, 0);
      drone.rotation.set(0, 0, 0);
      setRotorVisuals(info.mode === 'fps_idle' ? 0.35 : 0.15, tSec * 42);
      updateContactShadows(0, restY, 0);
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(0.46, 0.56, 0.54);
      camera.lookAt(0, restY + 0.02, -0.06);
      optic.clear();
      return;
    }

    // ── Deep Realism 7" Radio FPV Sequence (3.6s) ──
    const rpmFactor = smooth01(0.0, 0.32, tSec);
    setRotorVisuals(rpmFactor, tSec * (24 + rpmFactor * 215));
    whiskersGroup.rotation.set(0, 0, 0);

    if (tSec <= 0.36) {
      // Phase 1: Dramatic macro-exterior spin-up on wooden launch crate showcasing carbon frame,
      // yellow-strapped LiPo, spinning blurred props, 5.8GHz Pagoda antenna & copper whiskers!
      const vib = smooth01(0.02, 0.30, tSec);
      const jx = Math.sin(tSec * 170) * 0.0022 * vib;
      const jy = Math.abs(Math.sin(tSec * 145)) * 0.0020 * vib;
      const jz = Math.cos(tSec * 188) * 0.0020 * vib;
      whiskersGroup.rotation.set(Math.sin(tSec * 225) * 0.02 * vib, Math.cos(tSec * 205) * 0.014 * vib, 0);
      drone.position.set(jx, restY + jy, jz);
      drone.rotation.set(Math.sin(tSec * 135) * 0.007 * vib, 0, Math.cos(tSec * 155) * 0.008 * vib, 'YXZ');
      drone.updateMatrixWorld(true);
      updateContactShadows(jx, restY + jy, jz);

      const pT = smooth01(0.0, 0.36, tSec);
      camera.fov = lerp(45, 48, pT);
      camera.updateProjectionMatrix();
      // Sunlit front-right 3/4 macro angle: highlights carbon weave, yellow LiPo straps, blur props & copper whiskers!
      camera.position.set(lerp(0.46, 0.40, pT), lerp(0.54, 0.50, pT), lerp(-0.50, -0.44, pT));
      camera.lookAt(0, restY - 0.01, -0.02);
      optic.clear();
      if (tSec > 0.12) {
        fx.showGroundDustRing(_dustCenter, clamp01((tSec - 0.12) / 1.10), 1.95, 0.95);
      }
    } else if (tSec <= 0.95) {
      // Phase 2: Onboard FPV wide-angle goggles feed during vertical liftoff!
      // Camera positioned cleanly behind front prop arc so spinning blur discs + whiskers frame bottom corners!
      const u = clamp01((tSec - 0.36) / 0.59);
      const lift = u * u * (3.0 - 2.0 * u);
      const dx = 0;
      const dy = restY + lift * 2.25;
      const dz = -smooth01(0.45, 1.0, u) * 0.40;
      const roll = Math.sin(u * Math.PI) * 0.022;
      const pitch = -smooth01(0.55, 1.0, u) * 0.14;

      drone.position.set(dx, dy, dz);
      drone.rotation.set(pitch, 0, roll, 'YXZ');
      drone.updateMatrixWorld(true);
      updateContactShadows(dx, dy, dz);

      const microHum = Math.sin(u * Math.PI) * 0.003;
      _camW.set(0, 0.036, -0.102).applyMatrix4(drone.matrixWorld);
      _camW.x += Math.sin(tSec * 48) * microHum;
      _camW.y += Math.cos(tSec * 56) * microHum;
      _ahead.set(0, lerp(restY + 1.15, liftoffApexY + 0.35, lift), -24);
      camera.fov = lerp(84, 88, lift);
      camera.updateProjectionMatrix();
      camera.position.copy(_camW);
      camera.up.set(Math.sin(roll), Math.cos(roll), 0).normalize();
      camera.lookAt(_ahead);
      camera.up.set(0, 1, 0);

      _osdState.voltage = 22.9 - u * 0.25;
      _osdState.timerSec = tSec;
      _osdState.pitchDeg = lerp(3, -8, lift);
      _osdState.rollDeg = -roll * 57.3;
      _osdState.altM = dy;
      _osdState.speedKmh = lerp(4, 32, lift);
      _osdState.distM = 52 + dz;
      _osdState.staticLevel = 0.16;
      _osdState.armed = true;
      _osdState.seed = tSec * 320;
      optic.render('fpv_radio', _osdState);
      fx.showGroundDustRing(_dustCenter, clamp01((tSec - 0.12) / 1.10), 1.95, 0.95);
    } else if (tSec <= 3.12) {
      // Phase 3: Agile high-speed urban slalom & terminal dive with rising 5.8GHz analog RF interference!
      const flyU = clamp01((tSec - 0.95) / 2.17);
      const curveU = Math.pow(flyU, 1.24);
      cruiseCurve.getPoint(curveU, _pos);
      cruiseCurve.getPoint(Math.min(1.0, curveU + 0.04), _lookPos);
      _fwd.copy(_lookPos).sub(_pos).normalize();

      const cruiseBlend = smooth01(0.95, 1.40, tSec);
      const diveBlend = smooth01(2.2, 3.0, tSec);
      const yawAngle = Math.atan2(-_fwd.x, -_fwd.z);
      const pathPitch = Math.asin(Math.max(-0.95, Math.min(0.95, _fwd.y)));
      const pitch = lerp(lerp(-0.14, -0.36, cruiseBlend), pathPitch - 0.12, diveBlend);
      const bank = Math.cos(flyU * Math.PI * 2.2) * 0.22 * cruiseBlend * (1.0 - diveBlend);

      drone.position.copy(_pos);
      drone.rotation.set(pitch, yawAngle, bank, 'YXZ');
      drone.updateMatrixWorld(true);
      updateContactShadows(_pos.x, _pos.y, _pos.z);

      _camW.set(0, 0.042, -0.108).applyMatrix4(drone.matrixWorld);
      _tangentLook.copy(_pos).addScaledVector(_fwd, 24.0);
      _tangentLook.lerp(targetPos, diveBlend * 0.65);
      _ahead.set(0, liftoffApexY + 0.35, -24).lerp(_tangentLook, cruiseBlend);
      camera.fov = lerp(86, 92, smooth01(0.95, 2.5, tSec));
      camera.updateProjectionMatrix();
      camera.position.copy(_camW);
      camera.up.set(Math.sin(bank), Math.cos(bank), 0).normalize();
      camera.lookAt(_ahead);
      camera.up.set(0, 1, 0);

      // Authentic 5.8GHz analog Fresnel RF static ramp near ground (gradual high-frequency snow + scanline jitter up to impact!)
      const terminalStatic = smooth01(2.70, 3.12, tSec) * 0.56;
      _osdState.voltage = 22.65 - flyU * 1.1;
      _osdState.timerSec = tSec;
      _osdState.pitchDeg = pitch * 57.3;
      _osdState.rollDeg = -bank * 57.3;
      _osdState.altM = _pos.y;
      _osdState.speedKmh = lerp(32, 156, Math.pow(flyU, 0.85));
      _osdState.distM = _pos.distanceTo(targetPos);
      _osdState.staticLevel = 0.06 + flyU * 0.10 + terminalStatic;
      _osdState.armed = true;
      _osdState.seed = tSec * 700;
      optic.render('fpv_radio', _osdState);
    } else {
      const impAge = clamp01((tSec - 3.12) / 0.48);
      drone.visible = false;
      crateShadow.visible = false;
      groundShadow.visible = false;
      camera.fov = 82;
      camera.updateProjectionMatrix();
      camera.position.set(0, 1.8, -49.5);
      camera.lookAt(targetPos);
      fx.showImpactExplosion(targetPos, impAge, 1.68);

      _osdState.voltage = 0;
      _osdState.timerSec = tSec;
      _osdState.pitchDeg = -34;
      _osdState.rollDeg = 18;
      _osdState.altM = 1.1;
      _osdState.speedKmh = 156;
      _osdState.distM = 0;
      _osdState.staticLevel = 0.86 + impAge * 0.12;
      _osdState.armed = false;
      _osdState.seed = tSec * 1200;
      optic.render('fpv_radio', _osdState);
    }
  }

  return {
    group,
    duration: 3.6,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0, 0.34, 0),
    orbitCamPos: new THREE.Vector3(0.52, 0.56, -0.54),
    fpsCamRest: {
      pos: new THREE.Vector3(0.46, 0.56, 0.54),
      lookAt: new THREE.Vector3(0, restY + 0.02, -0.06),
      fov: 48
    },
    update
  };
}

registerUnit('fpv', createFpvRadioUnit);

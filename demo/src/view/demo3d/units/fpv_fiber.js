// ═══════════════════════════════════════════════════════════════════════
// UNIT 02: fpv_fiber — 10" FPV на оптоволокне + ПГ-7ВЛ — Deep Realism Overhaul
// - 10" dual-plate carbon frame, 4 shared 3115 motors + copper stators +
//   spinning 10" prop blur discs, blue-strapped 6S LiPo + yellow XT60 plug,
//   rear wound fiber-optic bobbin spool canister + ground fiber terminal box,
//   underslung PG-7VL warhead with zip-ties & gleaming copper contact whiskers
// - Phase 1 (0..0.35s): Macro-exterior spin-up showcasing carbon frame,
//   fiber-optic spool canister, spinning blur props & PG-7VL warhead!
// - Phase 2-3 (0.35..3.30s): Crystal-clear ZERO-STATIC fiber-optic feed
//   with front prop blur corners + copper whiskers visible to exact contact!
// - Shared geometries across arms/posts/motors/blades for lean VRAM!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=49d87ed6eef8';
import { registerUnit } from './registry.js?v=49d87ed6eef8';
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
} from '../scene/geomUtils.js?v=49d87ed6eef8';
import {
  getRotorBlurTexture,
  getContactShadowTexture
} from '../scene/smokeSystem.js?v=49d87ed6eef8';

export function createFpvFiberUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_fpv_fiber';

  // Launch pad wooden ammo crate + Fiber-optic ground terminal box + coiled optical cable
  const launchCrate = makeBeveledPlate(0.66, 0.24, 0.56, 0.012, materials.woodCrate);
  launchCrate.position.set(0, 0.12, 0);
  group.add(launchCrate);

  const groundSpoolBox = makeBeveledPlate(0.17, 0.08, 0.15, 0.008, materials.polymerBlack);
  groundSpoolBox.position.set(0.22, 0.28, 0.18);
  group.add(groundSpoolBox);

  group.add(
    makeTube(
      [
        [0.18, 0.28, 0.18],
        [0.08, 0.26, 0.23],
        [0.0, 0.34, 0.29]
      ],
      0.0028,
      12,
      6,
      materials.copperSpool
    )
  );

  // ── Drone Assembly ──
  const drone = new THREE.Group();
  const restY = 0.385;
  drone.position.set(0, restY, 0);
  group.add(drone);

  const deckPts = [
    [-0.08, -0.155],
    [0.08, -0.155],
    [0.102, -0.07],
    [0.102, 0.09],
    [0.075, 0.165],
    [-0.075, 0.165],
    [-0.102, 0.09],
    [-0.102, -0.07]
  ];
  const bottomPlate = makeBeveledPolygon(deckPts, 0.008, 0.002, materials.carbonFiber);
  bottomPlate.rotation.x = Math.PI * 0.5;
  drone.add(bottomPlate);

  const topPlate = new THREE.Mesh(bottomPlate.geometry, materials.carbonFiber);
  topPlate.rotation.x = Math.PI * 0.5;
  topPlate.position.y = 0.044;
  drone.add(topPlate);

  // Shared CNC Standoffs + Instanced M3 Hex Bolts
  const postProto = makeLathe(
    [
      [0.0045, 0],
      [0.006, 0.006],
      [0.0048, 0.022],
      [0.006, 0.038],
      [0.0045, 0.044]
    ],
    8,
    materials.gunmetal
  );
  const boltSpots = [];
  const postSpots = [
    [-0.068, -0.125],
    [0.068, -0.125],
    [-0.078, 0.0],
    [0.078, 0.0],
    [-0.062, 0.132],
    [0.062, 0.132]
  ];
  for (const [sx, sz] of postSpots) {
    const post = new THREE.Mesh(postProto.geometry, materials.gunmetal);
    post.position.set(sx, 0, sz);
    drone.add(post);
    boltSpots.push({ pos: [sx, 0.049, sz], scale: 0.7 });
  }

  const fcStack = makeBeveledPlate(0.088, 0.026, 0.094, 0.004, materials.armorDark);
  fcStack.position.set(0, 0.022, 0.01);
  drone.add(fcStack);

  const armLed = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.008, 0.008), materials.ledGreen);
  armLed.position.set(0.044, 0.028, -0.04);
  drone.add(armLed);

  // 4 Swept Carbon Arms + Shared Motors, Stators, 3-Blade 10" Props & Motion-Blur Discs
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
  const blurGeo = new THREE.CircleGeometry(0.142, 24);
  const armLen = 0.268;
  const armProto = makeBeveledPlate(0.028, 0.009, armLen, 0.0025, materials.carbonFiber);
  const tapeProto = makeBeveledPlate(0.032, 0.014, 0.022, 0.002, materials.tapeBlue);
  const motorProto = makeLathe(
    [
      [0.014, 0],
      [0.024, 0.005],
      [0.025, 0.026],
      [0.020, 0.032],
      [0.007, 0.035],
      [0.006, 0.054]
    ],
    16,
    materials.gunmetal
  );
  const statorGeo = new THREE.CylinderGeometry(0.021, 0.021, 0.011, 14);
  const bladePts = [
    [0.0, -0.008],
    [0.06, -0.013],
    [0.12, -0.010],
    [0.138, 0.0],
    [0.120, 0.011],
    [0.045, 0.011],
    [0.0, 0.007]
  ];
  const bladeProto = makeBeveledPolygon(bladePts, 0.003, 0.0008, bladeMat);

  const armAngles = [Math.PI * 0.25, Math.PI * 0.75, -Math.PI * 0.25, -Math.PI * 0.75];
  armAngles.forEach((ang, idx) => {
    const arm = new THREE.Mesh(armProto.geometry, materials.carbonFiber);
    arm.position.set(Math.cos(ang) * armLen * 0.5, -0.002, Math.sin(ang) * armLen * 0.5);
    arm.rotation.y = -ang + Math.PI * 0.5;
    arm.castShadow = true;
    drone.add(arm);

    const mx = Math.cos(ang) * armLen;
    const mz = Math.sin(ang) * armLen;

    drone.add(
      makeTube(
        [
          [Math.cos(ang) * 0.08, 0.012, Math.sin(ang) * 0.08],
          [Math.cos(ang) * 0.16, 0.007, Math.sin(ang) * 0.16],
          [mx * 0.92, 0.007, mz * 0.92]
        ],
        0.0032,
        8,
        6,
        materials.polymerBlack
      )
    );

    const wireTape = new THREE.Mesh(tapeProto.geometry, materials.tapeBlue);
    wireTape.position.set(Math.cos(ang) * 0.165, 0.001, Math.sin(ang) * 0.165);
    wireTape.rotation.y = -ang + Math.PI * 0.5;
    drone.add(wireTape);

    const motorBell = new THREE.Mesh(motorProto.geometry, materials.gunmetal);
    motorBell.position.set(mx, 0.003, mz);
    motorBell.castShadow = true;
    drone.add(motorBell);

    const stator = new THREE.Mesh(statorGeo, materials.copperSpool);
    stator.position.set(mx, 0.014, mz);
    drone.add(stator);

    boltSpots.push({ pos: [mx * 0.88, -0.009, mz * 0.88], scale: 0.6 });
    boltSpots.push({ pos: [mx * 1.06, -0.009, mz * 1.06], scale: 0.6 });

    const rotorHub = new THREE.Group();
    rotorHub.position.set(mx, 0.044, mz);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(bladeProto.geometry, bladeMat);
      blade.rotation.x = Math.PI * 0.5 + 0.18 * (idx % 2 ? 1 : -1);
      const wrap = new THREE.Group();
      wrap.rotation.y = (b / 3) * Math.PI * 2;
      wrap.add(blade);
      rotorHub.add(wrap);
    }
    drone.add(rotorHub);
    rotors.push(rotorHub);

    const blurDisc = new THREE.Mesh(blurGeo, blurMat);
    blurDisc.rotation.x = -Math.PI * 0.5;
    blurDisc.position.set(mx, 0.046, mz);
    blurDisc.renderOrder = 8;
    blurDisc.visible = false;
    drone.add(blurDisc);
    blurDiscs.push(blurDisc);
  });
  drone.add(makeInstancedBolts(boltSpots, 0.0055, 0.005, materials.brassShell));

  // Top-mounted 6S LiPo Battery Pack + Blue Straps + XT60 Plug
  const lipo = makeBeveledPlate(0.074, 0.052, 0.158, 0.007, materials.polymerBlack);
  lipo.position.set(0, 0.074, 0.022);
  drone.add(lipo);

  const strapProto = makeBeveledPlate(0.080, 0.058, 0.022, 0.003, materials.tapeBlue);
  for (const bz of [-0.022, 0.068]) {
    const strap = new THREE.Mesh(strapProto.geometry, materials.tapeBlue);
    strap.position.set(0, 0.073, bz);
    drone.add(strap);
  }

  const xt60 = makeBeveledPlate(0.018, 0.016, 0.022, 0.003, materials.hazardYellow);
  xt60.position.set(0.048, 0.062, 0.095);
  drone.add(xt60);

  drone.add(
    makeTube(
      [
        [0.02, 0.072, 0.096],
        [0.055, 0.072, 0.11],
        [0.052, 0.032, 0.088],
        [0.028, 0.024, 0.042]
      ],
      0.0045,
      10,
      6,
      materials.polymerBlack
    )
  );

  // Forward-tilted FPV Camera Cage + Coated Lens
  const camCageL = makeBeveledPlate(0.006, 0.046, 0.048, 0.002, materials.gunmetal);
  camCageL.position.set(-0.028, 0.024, -0.148);
  drone.add(camCageL);
  const camCageR = new THREE.Mesh(camCageL.geometry, materials.gunmetal);
  camCageR.position.set(0.028, 0.024, -0.148);
  drone.add(camCageR);

  const fpvCam = makeOpticalLensAssembly(0.016, 0.044, materials.polymerBlack, materials.opticsGlass);
  fpvCam.position.set(0, 0.026, -0.132);
  fpvCam.rotation.y = Math.PI;
  fpvCam.rotation.x = -0.24;
  drone.add(fpvCam);

  // ── Rear Fiber-Optic Bobbin Spool Canister + Wound Optical Coil + Yellow Transceiver Cable ──
  const spoolGroup = new THREE.Group();
  spoolGroup.position.set(0, -0.046, 0.075);
  const spoolCanister = makeLathe(
    [
      [0.012, 0.0],
      [0.056, 0.012],
      [0.058, 0.168],
      [0.054, 0.178],
      [0.024, 0.215],
      [0.012, 0.232]
    ],
    20,
    materials.armorDark
  );
  spoolCanister.rotation.x = Math.PI * 0.5;
  spoolGroup.add(spoolCanister);

  const coilRing = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.053, 0.11, 20), materials.copperSpool);
  coilRing.rotation.x = Math.PI * 0.5;
  coilRing.position.z = 0.090;
  spoolGroup.add(coilRing);

  spoolGroup.add(
    makeTube(
      [
        [-0.045, 0.02, 0.02],
        [-0.074, 0.045, 0.015],
        [-0.045, 0.068, 0.01]
      ],
      0.0034,
      8,
      6,
      materials.hazardYellow
    )
  );
  drone.add(spoolGroup);

  // ── Underslung PG-7VL Warhead + Zip Ties + Iconic Copper Contact Whiskers! ──
  const warhead = makeLathe(
    [
      [0.003, 0.295],
      [0.011, 0.258],
      [0.013, 0.195],
      [0.046, 0.125],
      [0.047, 0.075],
      [0.030, 0.02],
      [0.016, -0.04]
    ],
    20,
    materials.warheadOlive
  );
  warhead.rotation.x = -Math.PI * 0.5;
  warhead.position.set(0, -0.052, -0.055);
  drone.add(warhead);

  const tieGeo = new THREE.TorusGeometry(0.048, 0.0038, 6, 18);
  for (const wz of [-0.085, -0.145]) {
    const tie = new THREE.Mesh(tieGeo, materials.polymerBlack);
    tie.position.set(0, -0.048, wz);
    drone.add(tie);
  }

  const whiskersGroup = new THREE.Group();
  drone.add(whiskersGroup);
  for (const sx of [-1, 1]) {
    whiskersGroup.add(
      makeTube(
        [
          [sx * 0.012, -0.052, -0.255],
          [sx * 0.058, -0.025, -0.328],
          [sx * 0.084, 0.012, -0.382],
          [sx * 0.044, 0.022, -0.412]
        ],
        0.0020,
        12,
        6,
        materials.copperSpool
      )
    );
  }

  for (const sx of [-0.15, 0.15]) {
    drone.add(
      makeTube(
        [
          [sx, -0.004, -0.145],
          [sx, -0.14, -0.125],
          [sx, -0.14, 0.135],
          [sx, -0.004, 0.155]
        ],
        0.0068,
        12,
        6,
        materials.polymerBlack
      )
    );
  }

  const contactShadowTex = getContactShadowTexture(128);
  const crateShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });
  const crateShadow = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.50), crateShadowMat);
  crateShadow.rotation.x = -Math.PI * 0.5;
  crateShadow.position.set(0, 0.244, 0);
  crateShadow.renderOrder = 4;
  group.add(crateShadow);

  const groundShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1
  });
  const groundShadow = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 0.98), groundShadowMat);
  groundShadow.rotation.x = -Math.PI * 0.5;
  groundShadow.position.set(0, 0.012, 0);
  groundShadow.renderOrder = 3;
  group.add(groundShadow);

  const targetPos = ctx.targetPos.clone();
  const liftoffApexY = restY + 2.30;

  const cruiseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.0, liftoffApexY, -0.40),
    new THREE.Vector3(0.06, liftoffApexY + 0.75, -4.5),
    new THREE.Vector3(0.45, 5.4, -14.0),
    new THREE.Vector3(-0.65, 7.2, -27.5),
    new THREE.Vector3(0.16, 5.4, -40.5),
    new THREE.Vector3(0.0, 1.35, -51.6)
  ]);

  const _pos = new THREE.Vector3();
  const _lookPos = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _camWorld = new THREE.Vector3();
  const _lookAhead = new THREE.Vector3();
  const _tangentLook = new THREE.Vector3();
  const _dustCenter = new THREE.Vector3(0, 0.04, 0);
  const _osdState = {
    voltage: 23.8,
    timerSec: 0,
    pitchDeg: 6,
    rollDeg: 0,
    altM: 0.4,
    speedKmh: 0,
    distM: 52,
    staticLevel: 0.0,
    armed: true,
    seed: 1
  };

  function setRotorVisuals(rpmFactor, spinAngle) {
    bladeMat.opacity = lerp(1.0, 0.16, rpmFactor);
    blurMat.opacity = lerp(0.0, 0.85, rpmFactor);
    const showBlur = rpmFactor > 0.04;
    for (let i = 0; i < rotors.length; i++) {
      const dir = i % 2 ? 1 : -1;
      rotors[i].rotation.y = spinAngle * dir;
      blurDiscs[i].visible = showBlur;
      blurDiscs[i].rotation.z = spinAngle * 0.42 * dir + i * 1.05;
    }
  }

  function updateContactShadows(dx, dy, dz) {
    const h = Math.max(0, dy - restY);
    const radialDist = Math.hypot(dx, dz);
    const crateFade = clamp01(1.0 - radialDist / 0.45);
    crateShadow.position.set(dx * 0.4, 0.244, dz * 0.4);
    crateShadow.scale.setScalar(1.0 + h * 0.65);
    crateShadowMat.opacity = (0.72 / (1.0 + h * 2.5)) * crateFade;
    crateShadow.visible = crateShadowMat.opacity > 0.01;

    groundShadow.position.set(dx, 0.012, dz);
    groundShadow.scale.setScalar(1.0 + h * 0.78);
    groundShadowMat.opacity = 0.52 / (1.0 + h * 0.92);
    groundShadow.visible = groundShadowMat.opacity > 0.015;
  }

  function update(tNorm, tSec, info, camera, fx, optic) {
    const isChase = info.camView === 'chase';
    drone.visible = true;

    if (info.mode === 'orbit') {
      drone.position.set(0, restY, 0);
      drone.rotation.set(0, 0, 0);
      setRotorVisuals(0.0, tSec * 10);
      updateContactShadows(0, restY, 0);
      optic.clear();
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      drone.position.set(0, restY, 0);
      drone.rotation.set(0, 0, 0);
      setRotorVisuals(info.mode === 'fps_idle' ? 0.30 : 0.15, tSec * 38);
      updateContactShadows(0, restY, 0);
      camera.fov = 46;
      camera.updateProjectionMatrix();
      camera.position.set(0.56, 0.62, 0.62);
      camera.lookAt(0, restY, 0.0);
      optic.clear();
      return;
    }

    const rpmFactor = smooth01(0.0, 0.34, tSec);
    const spinAngle = tSec * (22 + rpmFactor * 205);
    setRotorVisuals(rpmFactor, spinAngle);
    whiskersGroup.rotation.set(0, 0, 0);
    whiskersGroup.position.set(0, 0, 0);

    if (tSec <= 0.35) {
      // Phase 1: Macro-exterior launch-crate spin-up showcasing 10" carbon frame, spinning blur rotors,
      // rear wound fiber-optic spool canister, ground terminal box & PG-7VL warhead + copper whiskers!
      const vib = smooth01(0.02, 0.30, tSec);
      const jx = Math.sin(tSec * 170) * 0.0022 * vib;
      const jy = Math.abs(Math.sin(tSec * 145)) * 0.0018 * vib;
      const jz = Math.cos(tSec * 190) * 0.0020 * vib;
      whiskersGroup.rotation.set(Math.sin(tSec * 225) * 0.018 * vib, Math.cos(tSec * 205) * 0.012 * vib, 0);

      drone.position.set(jx, restY + jy, jz);
      drone.rotation.set(Math.sin(tSec * 135) * 0.006 * vib, 0, Math.cos(tSec * 155) * 0.008 * vib, 'YXZ');
      drone.updateMatrixWorld(true);
      updateContactShadows(jx, restY + jy, jz);

      const pT = smooth01(0.0, 0.35, tSec);
      camera.fov = lerp(45, 48, pT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(0.60, 0.52, pT), lerp(0.66, 0.60, pT), lerp(0.66, 0.56, pT));
      camera.lookAt(0, restY - 0.01, 0.02);
      optic.clear();
      if (tSec > 0.12) {
        fx.showGroundDustRing(_dustCenter, clamp01((tSec - 0.12) / 1.15), 1.95, 0.95);
      }
    } else if (tSec <= 0.95) {
      // Phase 2: Crystal-clear 0%-static fiber-optic FPV feed during clean vertical liftoff!
      const u = clamp01((tSec - 0.35) / 0.60);
      const lift = u * u * (3.0 - 2.0 * u);
      const dx = 0;
      const dy = restY + lift * 2.30;
      const dz = -smooth01(0.45, 1.0, u) * 0.40;
      const roll = Math.sin(u * Math.PI) * 0.020;
      const pitch = -smooth01(0.55, 1.0, u) * 0.14;

      whiskersGroup.rotation.set(Math.sin(tSec * 180) * 0.008 * Math.sin(u * Math.PI), 0, 0);
      drone.position.set(dx, dy, dz);
      drone.rotation.set(pitch, 0, roll, 'YXZ');
      drone.updateMatrixWorld(true);
      updateContactShadows(dx, dy, dz);

      const microHum = Math.sin(u * Math.PI) * 0.003;
      if (isChase) {
        camera.fov = 50;
        camera.updateProjectionMatrix();
        camera.position.set(lerp(1.02, 2.05, lift), lerp(0.86, 1.95, lift), lerp(1.18, 2.35, lift));
        camera.lookAt(dx - 0.08, lerp(0.35, 1.65, lift), dz - 0.12);
        optic.clear();
      } else {
        // Slightly aft camera mount so front 10" spinning prop blur arcs + copper whiskers frame corners!
        camera.fov = lerp(84, 88, lift);
        camera.updateProjectionMatrix();
        _camWorld.set(0, 0.044, -0.118).applyMatrix4(drone.matrixWorld);
        _camWorld.x += Math.sin(tSec * 48) * microHum;
        _camWorld.y += Math.cos(tSec * 56) * microHum;
        _lookAhead.set(0, lerp(restY + 1.18, liftoffApexY + 0.40, lift), -24.0);
        camera.position.copy(_camWorld);
        camera.up.set(Math.sin(roll), Math.cos(roll), 0).normalize();
        camera.lookAt(_lookAhead);
        camera.up.set(0, 1, 0);

        _osdState.voltage = 23.5 - u * 0.25;
        _osdState.timerSec = tSec;
        _osdState.pitchDeg = lerp(3, -8, lift);
        _osdState.rollDeg = -roll * 57.3;
        _osdState.altM = dy;
        _osdState.speedKmh = lerp(4, 28, lift);
        _osdState.distM = 52 + dz;
        _osdState.staticLevel = 0.0;
        _osdState.armed = true;
        _osdState.seed = tSec * 200;
        optic.render('fpv_fiber', _osdState);
      }
      fx.showGroundDustRing(_dustCenter, clamp01((tSec - 0.12) / 1.15), 1.95, 0.95);
    } else if (tSec <= 3.30) {
      // Phase 3: Razor-sharp ZERO-STATIC fiber-optic optical dive straight into target wreck!
      const flyU = clamp01((tSec - 0.95) / 2.35);
      const curveU = Math.pow(flyU, 1.26);
      cruiseCurve.getPoint(curveU, _pos);
      cruiseCurve.getPoint(Math.min(1.0, curveU + 0.035), _lookPos);
      _fwd.copy(_lookPos).sub(_pos).normalize();

      const cruiseBlend = smooth01(0.95, 1.40, tSec);
      const diveBlend = smooth01(2.25, 3.15, tSec);
      const yawAngle = Math.atan2(-_fwd.x, -_fwd.z);
      const pathPitch = Math.asin(Math.max(-0.95, Math.min(0.95, _fwd.y)));
      const pitch = lerp(lerp(-0.14, -0.36, cruiseBlend), pathPitch - 0.12, diveBlend);
      const bankRoll = Math.sin(flyU * Math.PI * 1.8) * 0.18 * cruiseBlend * (1.0 - diveBlend);

      drone.position.copy(_pos);
      drone.rotation.set(pitch, yawAngle, bankRoll, 'YXZ');
      drone.updateMatrixWorld(true);
      updateContactShadows(_pos.x, _pos.y, _pos.z);

      camera.fov = lerp(86, 72, diveBlend);
      camera.updateProjectionMatrix();
      _camWorld.set(0, 0.048, -0.124).applyMatrix4(drone.matrixWorld);
      _tangentLook.copy(_pos).addScaledVector(_fwd, 24.0);
      _tangentLook.lerp(targetPos, diveBlend * 0.82);
      _lookAhead.set(0, liftoffApexY + 0.40, -24.0).lerp(_tangentLook, cruiseBlend);
      camera.position.copy(_camWorld);
      camera.up.set(Math.sin(bankRoll), Math.cos(bankRoll), 0).normalize();
      camera.lookAt(_lookAhead);
      camera.up.set(0, 1, 0);

      _osdState.voltage = 23.25 - flyU * 1.05;
      _osdState.timerSec = tSec;
      _osdState.pitchDeg = pitch * 57.3;
      _osdState.rollDeg = -bankRoll * 57.3;
      _osdState.altM = _pos.y;
      _osdState.speedKmh = lerp(28, 148, Math.pow(flyU, 0.85));
      _osdState.distM = _pos.distanceTo(targetPos);
      _osdState.staticLevel = 0.0;
      _osdState.armed = true;
      _osdState.seed = tSec * 400;
      optic.render('fpv_fiber', _osdState);
      if (tSec < 1.29) {
        fx.showGroundDustRing(_dustCenter, clamp01((tSec - 0.12) / 1.15), 1.95, 1.0);
      }
    } else {
      // Phase 4: Exact Contact Detonation & Fiber Cut!
      const impAge = clamp01((tSec - 3.30) / 0.50);
      drone.visible = false;
      crateShadow.visible = false;
      groundShadow.visible = false;
      camera.fov = 82;
      camera.updateProjectionMatrix();
      camera.position.set(0, 1.85, -49.2);
      camera.lookAt(targetPos);
      fx.showImpactExplosion(targetPos, impAge, 1.78);

      _osdState.voltage = 0.0;
      _osdState.timerSec = tSec;
      _osdState.pitchDeg = -38;
      _osdState.rollDeg = 14;
      _osdState.altM = 1.1;
      _osdState.speedKmh = 148;
      _osdState.distM = 0;
      _osdState.staticLevel = 0.86 + impAge * 0.14;
      _osdState.armed = false;
      _osdState.seed = tSec * 1000;
      optic.render('fpv_fiber', _osdState);
    }
  }

  return {
    group,
    duration: 3.8,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0, 0.38, -0.04),
    orbitCamPos: new THREE.Vector3(0.58, 0.62, -0.66),
    fpsCamRest: {
      pos: new THREE.Vector3(0.56, 0.62, 0.62),
      lookAt: new THREE.Vector3(0, restY, 0.0),
      fov: 46
    },
    update
  };
}

registerUnit('fpv_fiber', createFpvFiberUnit);

// ═══════════════════════════════════════════════════════════════════════
// UNIT 05: apc — БТР-82А / БМП (8×8 + 30-мм 2А72) — Deep Realism Overhaul
// - Faceted amphibious 8x8 armored hull, flared mudguard arches, bow trim
//   vane + hydraulic struts, armored driver/commander visors, tow cable &
//   shackles, 6 ball-mount firing ports, side crew hatch, exhaust mufflers
// - BPPU 30mm turret with 2x3 Tucha smoke tubes, TKN-4GA optic pod, twin
//   roof hatches, 2A72 barrel + slotted muzzle brake + coaxial PKTM
// - Heroic 3/4 exterior flank framing showing full 8x8 suspension rock,
//   muzzle flash lighting on hull, flying 30mm brass casings & ground dust!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=6fe11027e5cb';
import { registerUnit } from './registry.js?v=6fe11027e5cb';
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
} from '../scene/geomUtils.js?v=6fe11027e5cb';

export function createApcUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_apc_BTR82A';

  const chassis = new THREE.Group();
  group.add(chassis);
  const dummy = new THREE.Object3D();

  // ── 1. Boat-Shaped Amphibious 8x8 Armored Hull ──
  const hullPts = [
    [-3.58, 0.92],
    [-2.45, 1.48],
    [-1.42, 1.74],
    [2.68, 1.74],
    [3.55, 1.38],
    [3.42, 0.72],
    [2.55, 0.56],
    [-2.55, 0.56],
    [-3.32, 0.72]
  ];
  const hull = makeBeveledPolygon(hullPts, 2.26, 0.06, materials.militaryArmor);
  hull.rotation.y = -Math.PI * 0.5;
  chassis.add(hull);

  // Front armored visors, wiper bars, twin armored headlights, bow trim vane & tow cable
  const visorProto = makeBeveledPlate(0.56, 0.24, 0.07, 0.012, materials.armorDark);
  const glassGeo = new THREE.PlaneGeometry(0.42, 0.14);
  for (const sx of [-0.48, 0.48]) {
    const visor = new THREE.Mesh(visorProto.geometry, materials.armorDark);
    visor.position.set(sx, 1.55, -2.02);
    visor.rotation.x = -0.36;
    visor.castShadow = true;
    chassis.add(visor);

    const glass = new THREE.Mesh(glassGeo, materials.opticsGlass);
    glass.position.set(sx, 1.55, -2.065);
    glass.rotation.x = -0.36;
    glass.rotation.y = Math.PI;
    chassis.add(glass);

    const lamp = makeOpticalLensAssembly(0.068, 0.13, materials.armorDark, materials.opticsGlass);
    lamp.position.set(sx * 1.96, 1.29, -2.92);
    lamp.rotation.y = Math.PI;
    chassis.add(lamp);
  }

  const trimVane = makeBeveledPlate(1.94, 0.38, 0.055, 0.012, materials.armorDark);
  trimVane.position.set(0, 1.18, -3.14);
  trimVane.rotation.x = 0.52;
  chassis.add(trimVane);

  const bowCable = makeTube(
    [
      [-0.88, 0.98, -3.46],
      [0, 1.03, -3.55],
      [0.88, 0.98, -3.46]
    ],
    0.025,
    14,
    8,
    materials.gunmetal
  );
  chassis.add(bowCable);

  // Rear engine deck louvers (instanced)
  const louverProto = makeBeveledPlate(1.62, 0.04, 0.14, 0.008, materials.armorDark);
  const louversInst = new THREE.InstancedMesh(louverProto.geometry, materials.armorDark, 5);
  for (let i = 0; i < 5; i++) {
    dummy.position.set(0, 1.76, 1.25 + i * 0.24);
    dummy.rotation.set(-0.18, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    louversInst.setMatrixAt(i, dummy.matrix);
  }
  louversInst.instanceMatrix.needsUpdate = true;
  chassis.add(louversInst);

  // Side Sloped Armor, Ball-Mount Firing Ports, Crew Hatch, Exhausts, Mudguards & 8 Muddy Tires (Instanced!)
  const hullBolts = [];
  const upperSideProto = makeBeveledPlate(0.18, 0.64, 5.45, 0.025, materials.militaryArmor);
  const portProto = makeLathe([[0.088, 0], [0.094, 0.035], [0.046, 0.06]], 14, materials.gunmetal);
  const portInst = new THREE.InstancedMesh(portProto.geometry, materials.gunmetal, 6);
  const doorProto = makeBeveledPlate(0.07, 0.58, 0.80, 0.014, materials.armorDark);
  const fenderProto = makeBeveledPlate(0.32, 0.07, 5.55, 0.014, materials.armorDark);
  const mufflerProto = makeLathe([[0.078, -0.56], [0.088, -0.50], [0.088, 0.50], [0.078, 0.56]], 14, materials.charredSteel);

  const tireProto = makeLathe(
    [
      [0.14, -0.22],
      [0.52, -0.20],
      [0.55, -0.11],
      [0.55, 0.11],
      [0.52, 0.20],
      [0.14, 0.22]
    ],
    20,
    materials.tireRubber
  );
  const tireInst = new THREE.InstancedMesh(tireProto.geometry, materials.tireRubber, 8);
  tireInst.castShadow = true;
  tireInst.receiveShadow = true;

  const rimGeo = new THREE.CylinderGeometry(0.27, 0.29, 0.46, 14);
  const rimInst = new THREE.InstancedMesh(rimGeo, materials.armorDark, 8);
  rimInst.castShadow = true;

  let pIdx = 0;
  let tIdx = 0;
  const wheelZs = [-2.18, -0.78, 0.78, 2.18];

  for (const side of [-1, 1]) {
    const upperSide = new THREE.Mesh(upperSideProto.geometry, materials.militaryArmor);
    upperSide.position.set(side * 1.18, 1.45, 0.08);
    upperSide.rotation.z = side * 0.32;
    upperSide.castShadow = true;
    upperSide.receiveShadow = true;
    chassis.add(upperSide);

    // Side armored fender shelf & hand-rail grab bar
    const fender = new THREE.Mesh(fenderProto.geometry, materials.armorDark);
    fender.position.set(side * 1.32, 1.15, 0.02);
    fender.castShadow = true;
    chassis.add(fender);

    chassis.add(
      makeTube(
        [
          [side * 1.16, 1.66, -1.65],
          [side * 1.24, 1.66, -1.55],
          [side * 1.24, 1.66, 1.45],
          [side * 1.16, 1.66, 1.55]
        ],
        0.015,
        12,
        6,
        materials.gunmetal
      )
    );

    for (const pz of [-1.25, -0.15, 0.95]) {
      dummy.position.set(side * 1.27, 1.44, pz);
      dummy.rotation.set(0, 0, -side * Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      portInst.setMatrixAt(pIdx++, dummy.matrix);
      hullBolts.push({ pos: [side * 1.28, 1.56, pz], rot: [0, 0, Math.PI * 0.5], scale: 0.95 });
    }

    const door = new THREE.Mesh(doorProto.geometry, materials.armorDark);
    door.position.set(side * 1.19, 1.02, 0.0);
    chassis.add(door);

    const muffler = new THREE.Mesh(mufflerProto.geometry, materials.charredSteel);
    muffler.rotation.x = Math.PI * 0.5;
    muffler.position.set(side * 1.10, 1.54, 2.58);
    muffler.castShadow = true;
    chassis.add(muffler);

    wheelZs.forEach((wz) => {
      dummy.position.set(side * 1.24, 0.55, wz);
      dummy.rotation.set(0, 0, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireInst.setMatrixAt(tIdx, dummy.matrix);
      rimInst.setMatrixAt(tIdx, dummy.matrix);
      tIdx++;

      for (let b = 0; b < 3; b++) {
        const a = (b / 3) * Math.PI * 2;
        hullBolts.push({
          pos: [side * 1.475, 0.55 + Math.cos(a) * 0.16, wz + Math.sin(a) * 0.16],
          rot: [0, 0, Math.PI * 0.5],
          scale: 0.95
        });
      }
    });
  }
  portInst.instanceMatrix.needsUpdate = true;
  tireInst.instanceMatrix.needsUpdate = true;
  rimInst.instanceMatrix.needsUpdate = true;
  chassis.add(portInst, tireInst, rimInst);
  chassis.add(makeInstancedBolts(hullBolts, 0.016, 0.015, materials.gunmetal));

  // Rear whip antenna
  chassis.add(
    makeTube(
      [
        [-0.86, 1.74, 1.65],
        [-0.88, 2.68, 1.74],
        [-0.96, 3.68, 1.94]
      ],
      0.011,
      10,
      6,
      materials.gunmetal
    )
  );

  // ── 2. BPPU 30mm Turret Module + 2x3 Tucha Smoke Launchers + TKN-4GA Optic ──
  const turret = new THREE.Group();
  turret.position.set(0, 1.75, -0.72);
  chassis.add(turret);

  const turretBase = makeLathe(
    [
      [0.88, 0.0],
      [0.84, 0.12],
      [0.66, 0.48],
      [0.54, 0.56],
      [0.01, 0.58]
    ],
    10,
    materials.militaryArmor
  );
  turret.add(turretBase);

  // Roof commander hatch + periscope block
  const hatch = makeLathe([[0.28, 0], [0.29, 0.06], [0.01, 0.08]], 14, materials.armorDark);
  hatch.position.set(0.18, 0.56, 0.18);
  turret.add(hatch);

  const smokeProto = makeLathe([[0.040, 0], [0.044, 0.25], [0.034, 0.26]], 12, materials.gunmetal);
  const smokeInst = new THREE.InstancedMesh(smokeProto.geometry, materials.gunmetal, 6);
  smokeInst.castShadow = true;
  let smIdx = 0;
  for (const side of [-1, 1]) {
    for (let s = 0; s < 3; s++) {
      dummy.position.set(side * (0.70 + s * 0.035), 0.36 + (s % 2) * 0.06, -0.20 + s * 0.12);
      dummy.rotation.set(-Math.PI * 0.25, 0, -side * (0.12 + s * 0.09));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      smokeInst.setMatrixAt(smIdx++, dummy.matrix);
    }
  }
  smokeInst.instanceMatrix.needsUpdate = true;
  turret.add(smokeInst);

  const opticBox = makeBeveledPlate(0.26, 0.26, 0.34, 0.02, materials.armorDark);
  opticBox.position.set(-0.48, 0.45, -0.34);
  turret.add(opticBox);

  const opticLens = makeOpticalLensAssembly(0.068, 0.15, materials.gunmetal, materials.opticsGlass);
  opticLens.position.set(-0.48, 0.45, -0.45);
  opticLens.rotation.y = Math.PI;
  turret.add(opticLens);

  // ── 3. Elevating 30mm 2A72 Autocannon + Guide Frame + Slotted Muzzle Brake + PKTM ──
  const gunPivot = new THREE.Group();
  gunPivot.position.set(0.05, 0.37, -0.70);
  turret.add(gunPivot);

  const mantlet = makeBeveledPlate(0.48, 0.32, 0.36, 0.028, materials.armorDark);
  gunPivot.add(mantlet);

  const barrelRecoil = new THREE.Group();
  gunPivot.add(barrelRecoil);

  const barrel30 = makeLathe(
    [
      [0.058, 0.0],
      [0.046, 0.55],
      [0.038, 0.62],
      [0.034, 2.38],
      [0.054, 2.43],
      [0.054, 2.70],
      [0.026, 2.72]
    ],
    18,
    materials.gunmetal
  );
  barrel30.rotation.x = -Math.PI * 0.5;
  barrelRecoil.add(barrel30);

  const guideTube = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 1.62, 10), materials.armorDark);
  guideTube.rotation.x = Math.PI * 0.5;
  guideTube.position.set(0, 0.082, -0.85);
  gunPivot.add(guideTube);

  const pktm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 0.78, 10), materials.gunmetal);
  pktm.rotation.x = Math.PI * 0.5;
  pktm.position.set(0.17, -0.02, -0.44);
  gunPivot.add(pktm);

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3();
  const _fireDir = new THREE.Vector3(0, -0.015, -1).normalize();
  const _shellOrigin = new THREE.Vector3(0.36, 2.16, -1.35);
  const _shellDir = new THREE.Vector3(0.85, 0.52, 0.2).normalize();
  const _dustPos = new THREE.Vector3(0, 0.05, -2.4);

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    barrelRecoil.position.z = 0;
    chassis.rotation.x = 0;
    chassis.rotation.z = 0;
    chassis.position.y = 0;

    if (info.mode === 'orbit') {
      turret.rotation.y = 0.25;
      gunPivot.rotation.x = 0.02;
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      turret.rotation.y = 0;
      gunPivot.rotation.x = 0.02;
      camera.fov = 46;
      camera.updateProjectionMatrix();
      camera.position.set(-2.95, 2.45, 1.45);
      camera.lookAt(0.1, 1.62, -12.0);
      return;
    }

    // ── Deep Realism BTR-82A 30mm 2A72 5-Round Burst (3.2s) ──
    const slewT = smooth01(0.0, 0.24, tNorm);
    turret.rotation.y = lerp(0.18, 0.0, slewT);
    gunPivot.rotation.x = lerp(0.06, 0.012, slewT);

    const shotTimes = [0.27, 0.325, 0.41, 0.495, 0.58];
    let peakFlash = 0;
    let recoilMax = 0;
    let rockAccum = 0;

    shotTimes.forEach((st, idx) => {
      if (tNorm >= st) {
        const age = (tNorm - st) / 0.11;
        if (age < 1.0) {
          const r = Math.sin(clamp01(age * 3.4) * Math.PI) * Math.exp(-age * 3.2);
          recoilMax = Math.max(recoilMax, r);
          rockAccum += Math.sin(age * Math.PI * 2.2) * Math.exp(-age * 3.0) * 0.026;
          if (age < 0.55) {
            peakFlash = Math.max(peakFlash, Math.pow(1 - age / 0.55, 1.35));
          }
        }
        const trF = clamp01((tNorm - st) / 0.22);
        if (trF > 0 && trF < 1) {
          _muzzlePos.set(0.05, 2.12 + chassis.position.y, -4.12 + barrelRecoil.position.z);
          fx.showTracer(_muzzlePos, targetPos, trF, 1.35);
        }
        const shAge = (tNorm - st) / 0.34;
        if (shAge > 0 && shAge < 1) {
          fx.emitShellCasing(_shellOrigin, _shellDir, shAge);
        }
      }
    });

    barrelRecoil.position.z = recoilMax * 0.26;
    // Noticeable 8x8 suspension pitch & tire squat on 30mm autocannon recoil
    chassis.rotation.x = rockAccum;
    chassis.rotation.z = recoilMax * 0.012;
    chassis.position.y = -recoilMax * 0.032;

    _muzzlePos.set(0.05, 2.12 + chassis.position.y, -4.12 + barrelRecoil.position.z);

    if (peakFlash > 0.02) {
      fx.showMuzzleFlash(_muzzlePos, _fireDir, peakFlash, 1.38, true);
      fx.emitSparks(_muzzlePos, _fireDir, 1 - peakFlash, 18, 14, 0.40);
    }
    if (tNorm >= 0.27 && tNorm < 0.85) {
      const sAge = clamp01((tNorm - 0.27) / 0.58);
      fx.emitSmokeBurst(_muzzlePos, _fireDir, sAge, 12, 1.65, 2.3, 0x45474b);
      fx.showGroundDustRing(_dustPos, sAge, 5.2, 0.72);
    }
    if (tNorm >= 0.70) {
      const impAge = clamp01((tNorm - 0.70) / 0.30);
      fx.showImpactExplosion(targetPos, impAge, 1.65);
    }

    if (tNorm < 0.66) {
      // Heroic 3/4 exterior flank framing: full 8x8 BTR-82A hull, muddy tires, BPPU turret, Tucha & 30mm cannon!
      const dollyT = smooth01(0.0, 0.28, tNorm);
      const sh = recoilMax * 0.042;
      camera.fov = lerp(46, 50, smooth01(0.26, 0.36, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-3.65, -3.35, dollyT) + Math.sin(tNorm * 230) * sh,
        lerp(2.42, 2.30, dollyT) + Math.cos(tNorm * 190) * sh,
        lerp(3.05, 2.35, dollyT) + recoilMax * 0.08
      );
      camera.lookAt(lerp(0.22, 0.12, dollyT), 1.56, lerp(-5.5, -8.8, dollyT));
    } else {
      const zT = smooth01(0.66, 0.76, tNorm);
      camera.fov = lerp(49, 25, zT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(-3.35, -0.65, zT), lerp(2.30, 2.55, zT), lerp(2.35, -7.8, zT));
      camera.lookAt(targetPos.x, targetPos.y + 1.4, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.2,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 1.25, -0.2),
    orbitCamPos: new THREE.Vector3(5.6, 2.85, -5.2),
    fpsCamRest: {
      pos: new THREE.Vector3(-2.95, 2.45, 1.45),
      lookAt: new THREE.Vector3(0.1, 1.62, -12.0),
      fov: 46
    },
    update
  };
}

registerUnit('apc', createApcUnit);

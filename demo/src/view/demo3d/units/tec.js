// ═══════════════════════════════════════════════════════════════════════
// UNIT 10: tec — Багги с ЗПУ (12.7-мм «Корд» на турели) — Deep Realism Overhaul
// - Eliminates giant black shield monoliths! Replaced with angled low-profile
//   armored shield with stiffening ribs, open aiming embrasure & bolts.
// - Full exposed tubular roll-cage, bullbar + winch, coilover shock struts,
//   spare wheel + jerrycan rack, 12.7mm Kord with fluted barrel, dual-baffle
//   muzzle brake, open brass cartridge feed belt, spade grips & reflex ring.
// - Dynamic over-the-gunner's-shoulder 3/4 framing showing full buggy + HMG,
//   suspension rock, flying 12.7mm brass casings, blast dust & fiery tracers!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7e041e77d854';
import { registerUnit } from './registry.js?v=7e041e77d854';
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
} from '../scene/geomUtils.js?v=7e041e77d854';

export function createBuggyUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_tec_BuggyZPU';

  const body = new THREE.Group();
  group.add(body);
  const dummy = new THREE.Object3D();

  // ── 1. Armored Low-Slung Off-Road Buggy Chassis + Hood Louvers + Bullbar ──
  const tub = makeBeveledPlate(1.56, 0.44, 3.72, 0.04, materials.militaryArmor);
  tub.position.set(0, 0.66, 0);
  body.add(tub);

  const hood = makeBeveledPlate(1.38, 0.40, 1.24, 0.042, materials.militaryArmor);
  hood.position.set(0, 1.02, -1.26);
  hood.rotation.x = 0.09;
  body.add(hood);

  // Hood cooling vents (instanced)
  const ventProto = makeBeveledPlate(0.82, 0.03, 0.08, 0.006, materials.armorDark);
  const ventsInst = new THREE.InstancedMesh(ventProto.geometry, materials.armorDark, 4);
  for (let i = 0; i < 4; i++) {
    dummy.position.set(0, 1.22 - i * 0.015, -0.92 - i * 0.16);
    dummy.rotation.set(0.09, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ventsInst.setMatrixAt(i, dummy.matrix);
  }
  ventsInst.instanceMatrix.needsUpdate = true;
  body.add(ventsInst);

  // Front tubular bumper / brush guard + front recovery winch drum
  body.add(
    makeTube(
      [
        [-0.82, 0.66, -1.90],
        [-0.72, 1.14, -2.00],
        [0.72, 1.14, -2.00],
        [0.82, 0.66, -1.90]
      ],
      0.034,
      14,
      8,
      materials.armorDark
    )
  );
  const winch = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.46, 14), materials.gunmetal);
  winch.rotation.z = Math.PI * 0.5;
  winch.position.set(0, 0.78, -1.94);
  body.add(winch);

  const seatProto = makeBeveledPlate(0.46, 0.62, 0.10, 0.016, materials.polymerBlack);
  const mudguardProto = makeBeveledPlate(0.38, 0.06, 0.92, 0.012, materials.armorDark);

  for (const sx of [-1, 1]) {
    const lamp = makeOpticalLensAssembly(0.072, 0.11, materials.armorDark, materials.opticsGlass);
    lamp.position.set(sx * 0.54, 0.98, -1.88);
    lamp.rotation.y = Math.PI;
    body.add(lamp);

    const seatBack = new THREE.Mesh(seatProto.geometry, materials.polymerBlack);
    seatBack.position.set(sx * 0.38, 1.18, 0.08);
    seatBack.rotation.x = -0.18;
    body.add(seatBack);

    // Flared off-road wheel mudguards
    for (const wz of [-1.32, 1.28]) {
      const mg = new THREE.Mesh(mudguardProto.geometry, materials.armorDark);
      mg.position.set(sx * 0.94, 0.95, wz);
      body.add(mg);
    }
  }

  // Steering wheel & dash bar
  const steer = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.018, 8, 16), materials.polymerBlack);
  steer.position.set(-0.38, 1.22, -0.58);
  steer.rotation.x = 0.45;
  body.add(steer);

  // Rear spare tire + tactical fuel jerrycan + whip antenna
  const tireProto = makeLathe(
    [
      [0.12, -0.17],
      [0.45, -0.16],
      [0.46, 0.0],
      [0.45, 0.16],
      [0.12, 0.17]
    ],
    20,
    materials.tireRubber
  );
  const spare = new THREE.Mesh(tireProto.geometry, materials.tireRubber);
  spare.rotation.x = Math.PI * 0.4;
  spare.position.set(-0.22, 1.14, 1.68);
  spare.castShadow = true;
  body.add(spare);

  const jerrycan = makeBeveledPlate(0.22, 0.44, 0.34, 0.018, materials.militaryArmor);
  jerrycan.position.set(0.46, 1.10, 1.54);
  body.add(jerrycan);

  body.add(
    makeTube(
      [
        [-0.70, 1.0, 1.54],
        [-0.74, 2.25, 1.66],
        [-0.84, 3.30, 1.88]
      ],
      0.010,
      10,
      6,
      materials.gunmetal
    )
  );

  // Tubular Steel Roll Cage + Diagonal Braces
  const cageArcs = [
    [[-0.70, 0.88, -0.82], [-0.66, 1.74, -0.32], [-0.66, 1.78, 1.18], [-0.70, 0.88, 1.58]],
    [[0.70, 0.88, -0.82], [0.66, 1.74, -0.32], [0.66, 1.78, 1.18], [0.70, 0.88, 1.58]],
    [[-0.66, 1.74, -0.32], [0.66, 1.74, -0.32]],
    [[-0.66, 1.78, 1.18], [0.66, 1.78, 1.18]],
    [[-0.66, 1.78, 1.18], [0.66, 1.12, 1.55]]
  ];
  cageArcs.forEach((pts) => body.add(makeTube(pts, 0.032, 12, 8, materials.armorDark)));

  // 4 Wide Off-Road Tires + Exposed Suspension Coilover Struts + Lug Bolts (Instanced!)
  const tireInst = new THREE.InstancedMesh(tireProto.geometry, materials.tireRubber, 4);
  tireInst.castShadow = true;
  tireInst.receiveShadow = true;
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.36, 12);
  const rimInst = new THREE.InstancedMesh(rimGeo, materials.armorDark, 4);
  const strutGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.56, 8);
  const strutInst = new THREE.InstancedMesh(strutGeo, materials.gunmetal, 4);

  const bolts = [];
  let ti = 0;
  for (const sx of [-1, 1]) {
    for (const wz of [-1.32, 1.28]) {
      dummy.position.set(sx * 0.96, 0.45, wz);
      dummy.rotation.set(0, 0, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireInst.setMatrixAt(ti, dummy.matrix);
      rimInst.setMatrixAt(ti, dummy.matrix);

      dummy.position.set(sx * 0.78, 0.66, wz);
      dummy.rotation.set(0, 0, sx * 0.34);
      dummy.updateMatrix();
      strutInst.setMatrixAt(ti, dummy.matrix);
      ti++;

      for (let b = 0; b < 4; b++) {
        const a = (b / 4) * Math.PI * 2;
        bolts.push({
          pos: [sx * 1.145, 0.45 + Math.cos(a) * 0.12, wz + Math.sin(a) * 0.12],
          rot: [0, 0, Math.PI * 0.5],
          scale: 0.85
        });
      }
    }
  }
  tireInst.instanceMatrix.needsUpdate = true;
  rimInst.instanceMatrix.needsUpdate = true;
  strutInst.instanceMatrix.needsUpdate = true;
  body.add(tireInst, rimInst, strutInst);
  body.add(makeInstancedBolts(bolts, 0.014, 0.012, materials.gunmetal));

  // ── 2. 360° Ring Turret + 12.7mm «Kord» HMG + Low-Profile Angled Shield + Brass Belt ──
  const turretRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.034, 10, 24), materials.gunmetal);
  turretRing.rotation.x = Math.PI * 0.5;
  turretRing.position.set(0, 1.79, 0.38);
  body.add(turretRing);

  const pintle = makeLathe([[0.055, 0], [0.045, 0.24]], 12, materials.gunmetal);
  pintle.position.set(0, 1.79, 0.14);
  body.add(pintle);

  const gunGroup = new THREE.Group();
  gunGroup.position.set(0, 2.04, 0.12);
  body.add(gunGroup);

  const receiver = makeBeveledPlate(0.15, 0.17, 0.68, 0.018, materials.gunmetal);
  gunGroup.add(receiver);

  // Top feed-tray cover with ribs
  const feedCover = makeBeveledPlate(0.14, 0.045, 0.42, 0.01, materials.armorDark);
  feedCover.position.set(0, 0.10, -0.02);
  gunGroup.add(feedCover);

  // Low-profile beveled sloped ballistic shield wings in militaryArmor (NOT giant black walls!)
  const shieldPts = [
    [-0.14, -0.14],
    [0.14, -0.14],
    [0.11, 0.16],
    [-0.11, 0.16]
  ];
  const shieldWingProto = makeBeveledPolygon(shieldPts, 0.028, 0.008, materials.militaryArmor);
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(shieldWingProto.geometry, materials.militaryArmor);
    wing.position.set(sx * 0.24, 0.04, -0.32);
    wing.rotation.y = -sx * 0.26;
    wing.rotation.x = -0.18;
    wing.castShadow = true;
    wing.receiveShadow = true;
    gunGroup.add(wing);

    // Rear spade trigger grips
    gunGroup.add(
      makeTube(
        [
          [sx * 0.08, -0.02, 0.32],
          [sx * 0.13, 0.05, 0.42],
          [sx * 0.13, -0.06, 0.42],
          [sx * 0.08, -0.08, 0.32]
        ],
        0.013,
        10,
        6,
        materials.polymerBlack
      )
    );
  }

  // Open AA/Reflex Ring Sight + Glowing Dot
  const reflexRing = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.006, 8, 22), materials.gunmetal);
  reflexRing.position.set(0, 0.18, -0.14);
  gunGroup.add(reflexRing);
  const reflexGlass = new THREE.Mesh(new THREE.CircleGeometry(0.048, 18), materials.collimatorGlass);
  reflexGlass.position.set(0, 0.18, -0.14);
  gunGroup.add(reflexGlass);
  const reflexDot = new THREE.Mesh(new THREE.CircleGeometry(0.005, 8), materials.ledRed);
  reflexDot.position.set(0, 0.18, -0.138);
  gunGroup.add(reflexDot);

  // Heavy 12.7mm Kord Barrel + Gas Tube + Dual-Baffle Muzzle Brake
  const kordBarrel = makeLathe(
    [
      [0.032, 0.0],
      [0.026, 1.18],
      [0.044, 1.22],
      [0.042, 1.38],
      [0.016, 1.40]
    ],
    18,
    materials.gunmetal
  );
  kordBarrel.rotation.x = -Math.PI * 0.5;
  kordBarrel.position.set(0, 0.02, -0.34);
  gunGroup.add(kordBarrel);

  const gasTube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.72, 10), materials.armorDark);
  gasTube.rotation.x = Math.PI * 0.5;
  gasTube.position.set(0, -0.035, -0.66);
  gunGroup.add(gasTube);

  // 12.7mm Steel Ammo Box + Gleaming Brass Cartridge Belt Feeding Into Receiver!
  const ammoBox = makeBeveledPlate(0.19, 0.23, 0.34, 0.012, materials.militaryArmor);
  ammoBox.position.set(0.23, -0.04, -0.02);
  gunGroup.add(ammoBox);

  const roundGeo = new THREE.CylinderGeometry(0.009, 0.011, 0.11, 8);
  const beltInst = new THREE.InstancedMesh(roundGeo, materials.brassShell, 8);
  for (let i = 0; i < 8; i++) {
    const f = i / 7;
    dummy.position.set(lerp(0.19, 0.08, f), lerp(0.06, 0.04, f) + Math.sin(f * Math.PI) * 0.04, -0.08 + (i % 2) * 0.004);
    dummy.rotation.set(Math.PI * 0.5, 0, lerp(-0.55, 0.15, f));
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    beltInst.setMatrixAt(i, dummy.matrix);
  }
  beltInst.instanceMatrix.needsUpdate = true;
  gunGroup.add(beltInst);

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3();
  const _fireDir = new THREE.Vector3(0, -0.015, -1).normalize();
  const _shellOrigin = new THREE.Vector3(-0.14, 2.04, 0.08);
  const _shellDir = new THREE.Vector3(-0.88, 0.45, 0.15).normalize();
  const _dustCenter = new THREE.Vector3(0, 0.05, -0.8);

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    gunGroup.position.set(0, 2.04, 0.12);
    gunGroup.rotation.set(0, 0, 0);
    body.rotation.x = 0;
    body.rotation.z = 0;
    body.position.y = 0;

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(-1.62, 2.38, 1.55);
      camera.lookAt(0.06, 1.88, -11.5);
      return;
    }

    // ── Deep Realism 12.7mm Kord HMG Heavy Burst (3.1s) ──
    const shots = [0.25, 0.34, 0.43, 0.52, 0.61];
    let peakFlash = 0;
    let kick = 0;
    let bodyRock = 0;

    shots.forEach((st) => {
      if (tNorm >= st) {
        const age = (tNorm - st) / 0.11;
        if (age < 1.0) {
          const r = Math.sin(clamp01(age * 3.5) * Math.PI) * Math.exp(-age * 3.2);
          kick = Math.max(kick, r);
          bodyRock += Math.sin(age * Math.PI * 2.4) * Math.exp(-age * 3.0) * 0.028;
          if (age < 0.52) peakFlash = Math.max(peakFlash, Math.pow(1 - age / 0.52, 1.38));
        }
        const trF = clamp01((tNorm - st) / 0.22);
        if (trF > 0 && trF < 1) {
          _muzzlePos.set(0, 2.06 + body.position.y, -1.62 + kick * 0.08);
          fx.showTracer(_muzzlePos, targetPos, trF, 1.32);
        }
        const shAge = (tNorm - st) / 0.30;
        if (shAge > 0 && shAge < 1) {
          fx.emitShellCasing(_shellOrigin, _shellDir, shAge);
        }
      }
    });

    gunGroup.position.z = 0.12 + kick * 0.085;
    gunGroup.rotation.x = kick * 0.042;
    // Soft off-road buggy suspension rocking on 12.7mm recoil
    body.rotation.x = bodyRock;
    body.rotation.z = Math.sin(tNorm * 95) * kick * 0.015;
    body.position.y = -kick * 0.036;

    _muzzlePos.set(0, 2.06 + body.position.y, -1.62 + kick * 0.08);

    if (peakFlash > 0.02) {
      fx.showMuzzleFlash(_muzzlePos, _fireDir, peakFlash, 1.24, true);
      fx.emitSparks(_muzzlePos, _fireDir, 1 - peakFlash, 18, 14, 0.44);
    }
    if (tNorm >= 0.25 && tNorm < 0.84) {
      const sAge = clamp01((tNorm - 0.25) / 0.59);
      fx.emitSmokeBurst(_muzzlePos, _fireDir, sAge, 11, 1.5, 2.2, 0x45464a);
      fx.showGroundDustRing(_dustCenter, sAge, 4.4, 0.62);
    }
    if (tNorm >= 0.70) {
      fx.showImpactExplosion(targetPos, clamp01((tNorm - 0.70) / 0.30), 1.52);
    }

    if (tNorm < 0.68) {
      // Dynamic 3/4 exterior gunner-flank camera: full buggy roll-cage, Kord HMG, brass belt & angled shield!
      const dollyT = smooth01(0.0, 0.28, tNorm);
      const sh = kick * 0.036;
      camera.fov = lerp(47, 51, smooth01(0.24, 0.36, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-2.45, -2.15, dollyT) + Math.sin(tNorm * 240) * sh,
        lerp(2.28, 2.18, dollyT) + Math.cos(tNorm * 210) * sh,
        lerp(2.75, 2.15, dollyT) + kick * 0.06
      );
      camera.lookAt(lerp(0.16, 0.08, dollyT), 1.56, lerp(-4.5, -7.5, dollyT));
    } else {
      const zT = smooth01(0.68, 0.76, tNorm);
      camera.fov = lerp(50, 25, zT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(-2.15, -0.45, zT), lerp(2.18, 2.42, zT), lerp(2.15, -6.5, zT));
      camera.lookAt(targetPos.x, targetPos.y + 1.3, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.1,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 1.18, 0.0),
    orbitCamPos: new THREE.Vector3(3.8, 2.3, -3.4),
    fpsCamRest: {
      pos: new THREE.Vector3(-1.62, 2.38, 1.55),
      lookAt: new THREE.Vector3(0.06, 1.88, -11.5),
      fov: 48
    },
    update
  };
}

registerUnit('tec', createBuggyUnit);

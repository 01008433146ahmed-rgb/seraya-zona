// ═══════════════════════════════════════════════════════════════════════
// UNIT 09: inf — Пехота (ПКП «Печенег» на сошках) — Deep Realism Overhaul
// - Keeps group.name === 'Unit_inf_PKP' (verified by verify_demo3d_pip.mjs!)
// - Stamped ribbed steel receiver + Picatinny/hinged feed cover + luminous
//   tritium rear sight ears + fluted forced-air cooling barrel + flash hider
// - Canted carry handle with bakelite grip, folding bipod on sandbags,
//   100-round olive ammo box + linked 7.62x54R brass belt + steel links +
//   spare open ammo box beside firing position
// - Slightly elevated right-shoulder combat framing showing full PKP craft,
//   sharp recoil climb, spinning brass casings, flash-hider star & smoke wisp!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=49d87ed6eef8';
import { registerUnit } from './registry.js?v=49d87ed6eef8';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=49d87ed6eef8';

export function createInfantryUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_inf_PKP';
  const dummy = new THREE.Object3D();

  const mgPivot = new THREE.Group();
  mgPivot.position.set(0.06, 1.15, -0.50);
  group.add(mgPivot);

  const mg = new THREE.Group();
  mgPivot.add(mg);

  // ── 1. Stamped Steel PKP Receiver + Hinged Feed Cover + Ribs + Tritium Sights ──
  const rec = makeBeveledPlate(0.064, 0.086, 0.35, 0.008, materials.gunmetal);
  mg.add(rec);

  // Side dust-cover ejection slot & machined rail plate
  const ejectPort = makeBeveledPlate(0.008, 0.032, 0.095, 0.002, materials.polymerBlack);
  ejectPort.position.set(-0.032, 0.014, -0.045);
  mg.add(ejectPort);

  const feedCover = makeBeveledPlate(0.058, 0.024, 0.26, 0.005, materials.militaryArmor);
  feedCover.position.set(0, 0.050, -0.02);
  mg.add(feedCover);

  // Stamped strengthening ribs across top cover (instanced!)
  const ribProto = makeBeveledPlate(0.060, 0.007, 0.015, 0.0018, materials.gunmetal);
  const ribsInst = new THREE.InstancedMesh(ribProto.geometry, materials.gunmetal, 4);
  [-0.10, -0.045, 0.01, 0.065].forEach((rz, i) => {
    dummy.position.set(0, 0.063, rz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ribsInst.setMatrixAt(i, dummy.matrix);
  });
  ribsInst.instanceMatrix.needsUpdate = true;
  mg.add(ribsInst);

  const coverLatch = makeBeveledPlate(0.020, 0.014, 0.022, 0.003, materials.gunmetal);
  coverLatch.position.set(0, 0.052, 0.13);
  mg.add(coverLatch);

  // Rear tangent iron sight leaf + milled protective ears + glowing tritium aim dots
  const rearSightBase = makeBeveledPlate(0.038, 0.016, 0.044, 0.003, materials.gunmetal);
  rearSightBase.position.set(0, 0.064, 0.088);
  mg.add(rearSightBase);

  const earProto = makeBeveledPlate(0.008, 0.024, 0.026, 0.002, materials.gunmetal);
  const dotGeo = new THREE.BoxGeometry(0.0036, 0.0036, 0.0025);
  for (const sx of [-0.014, 0.014]) {
    const ear = new THREE.Mesh(earProto.geometry, materials.gunmetal);
    ear.position.set(sx, 0.074, 0.090);
    mg.add(ear);
    const dot = new THREE.Mesh(dotGeo, materials.ledGreen);
    dot.position.set(sx * 0.72, 0.078, 0.104);
    mg.add(dot);
  }

  // Front sight hood & gas block tower
  const frontPost = makeBeveledPlate(0.010, 0.048, 0.018, 0.0025, materials.gunmetal);
  frontPost.position.set(0, 0.042, -0.68);
  mg.add(frontPost);

  // Charging handle on right side (animated bolt reciprocation node!)
  const boltHandle = makeTube(
    [
      [0.032, 0.005, -0.02],
      [0.068, 0.010, -0.02]
    ],
    0.0065,
    6,
    6,
    materials.gunmetal
  );
  mg.add(boltHandle);

  const rivets = [];
  for (const sx of [-0.033, 0.033]) {
    for (const rz of [-0.13, -0.05, 0.03, 0.11]) {
      rivets.push({ pos: [sx, -0.015, rz], rot: [0, 0, Math.PI * 0.5], scale: 0.7 });
    }
  }
  mg.add(makeInstancedBolts(rivets, 0.0045, 0.004, materials.gunmetal));

  // ── 2. Forced-Air Cooling Barrel Shroud + Gas Tube + Slotted Flash Hider ──
  const barrel = makeLathe(
    [
      [0.024, 0.0],
      [0.026, 0.44],
      [0.016, 0.46],
      [0.014, 0.56],
      [0.020, 0.59],
      [0.021, 0.68],
      [0.009, 0.685]
    ],
    20,
    materials.gunmetal
  );
  barrel.rotation.x = -Math.PI * 0.5;
  barrel.position.set(0, 0.015, -0.17);
  mg.add(barrel);

  // Underslung gas piston cylinder tube
  const gasTube = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.44, 10), materials.armorDark);
  gasTube.rotation.x = Math.PI * 0.5;
  gasTube.position.set(0, -0.018, -0.39);
  mg.add(gasTube);

  // Cooling shroud ventilation collars (instanced rings!)
  const ventRingGeo = new THREE.TorusGeometry(0.0265, 0.0032, 6, 16);
  const ventRings = new THREE.InstancedMesh(ventRingGeo, materials.armorDark, 5);
  for (let i = 0; i < 5; i++) {
    dummy.position.set(0, 0.015, -0.24 - i * 0.085);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ventRings.setMatrixAt(i, dummy.matrix);
  }
  ventRings.instanceMatrix.needsUpdate = true;
  mg.add(ventRings);

  // Authentic PKP carry handle canted 38 deg to the right + bakelite sleeve
  mg.add(
    makeTube(
      [
        [0.018, 0.028, -0.22],
        [0.064, 0.064, -0.25],
        [0.064, 0.064, -0.44],
        [0.018, 0.028, -0.48]
      ],
      0.0075,
      12,
      8,
      materials.gunmetal
    )
  );
  const handleSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.14, 10), materials.woodCrate);
  handleSleeve.rotation.x = Math.PI * 0.5;
  handleSleeve.position.set(0.064, 0.064, -0.345);
  mg.add(handleSleeve);

  // ── 3. Underslung 100-Round Ribbed Steel Ammo Box + Cleanly Draped 7.62x54R Brass Belt + Links ──
  const ammoBox = makeBeveledPlate(0.095, 0.165, 0.148, 0.008, materials.militaryArmor);
  ammoBox.position.set(0.018, -0.126, -0.075);
  mg.add(ammoBox);

  // Brass 7.62x54R cartridges curving naturally from right ammo box lip into feed tray!
  const beltGeo = new THREE.CylinderGeometry(0.0046, 0.0056, 0.066, 8);
  beltGeo.rotateX(Math.PI * 0.5);
  const beltInst = new THREE.InstancedMesh(beltGeo, materials.brassShell, 11);

  const linkGeo = new THREE.BoxGeometry(0.011, 0.008, 0.026);
  const linkInst = new THREE.InstancedMesh(linkGeo, materials.gunmetal, 11);

  for (let i = 0; i < 11; i++) {
    const f = i / 10;
    const x = lerp(0.062, 0.032, f) + Math.sin(f * Math.PI) * 0.024;
    const y = lerp(-0.052, 0.028, f);
    const z = -0.068;
    const rz = lerp(0.35, -0.18, f);
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, 0, rz);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    beltInst.setMatrixAt(i, dummy.matrix);
    linkInst.setMatrixAt(i, dummy.matrix);
  }
  beltInst.instanceMatrix.needsUpdate = true;
  linkInst.instanceMatrix.needsUpdate = true;
  mg.add(beltInst, linkInst);

  // Pistol grip & polymer PKP skeleton stock
  const grip = makeBeveledPlate(0.032, 0.115, 0.044, 0.005, materials.polymerBlack);
  grip.position.set(0, -0.082, 0.11);
  grip.rotation.x = -0.22;
  mg.add(grip);

  const stock = makeBeveledPolygon(
    [
      [0, -0.025],
      [0.24, -0.085],
      [0.25, 0.035],
      [0, 0.032]
    ],
    0.040,
    0.006,
    materials.polymerBlack
  );
  stock.rotation.y = Math.PI * 0.5;
  stock.position.set(0, 0.0, 0.17);
  mg.add(stock);

  // Folding steel bipod legs planted firmly onto parapet/ground
  for (const sx of [-1, 1]) {
    mg.add(
      makeTube(
        [
          [sx * 0.018, -0.01, -0.58],
          [sx * 0.15, -0.21, -0.62]
        ],
        0.009,
        6,
        8,
        materials.gunmetal
      )
    );
  }

  // Spare 100-round olive PKP ammo can resting beside firing position
  const spareCan = makeBeveledPlate(0.11, 0.17, 0.18, 0.009, materials.militaryArmor);
  spareCan.position.set(-0.32, 0.92, -0.82);
  spareCan.rotation.y = 0.42;
  group.add(spareCan);

  // Camouflaged Machine-Gunner Sleeves & Gloved Hands
  mg.add(
    makeTube(
      [
        [-0.26, -0.20, 0.18],
        [-0.14, -0.09, 0.16],
        [-0.03, -0.04, 0.24]
      ],
      0.042,
      10,
      8,
      materials.tacticalFabric
    )
  );
  mg.add(
    makeTube(
      [
        [0.26, -0.20, 0.22],
        [0.13, -0.12, 0.14],
        [0.024, -0.068, 0.11]
      ],
      0.042,
      10,
      8,
      materials.tacticalFabric
    )
  );

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3(0.06, 1.165, -1.36);
  const _ejectPos = new THREE.Vector3(0.01, 1.16, -0.55);
  const _fireDir = new THREE.Vector3(0, -0.005, -1).normalize();
  const _ejectDir = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    mg.position.set(0, 0, 0);
    mg.rotation.set(0, 0, 0);
    boltHandle.position.z = 0;

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(0.24, 1.30, -0.04);
      camera.lookAt(0.02, 1.16, -18);
      return;
    }

    // ── Deep Realism PKP Pecheneg 7-Round Heavy Suppressing Burst (3.0s) ──
    const shots = [0.23, 0.295, 0.36, 0.43, 0.50, 0.57, 0.64];
    let peakFlash = 0;
    let kick = 0;
    let boltSlide = 0;

    shots.forEach((st, idx) => {
      if (tNorm >= st) {
        const age = (tNorm - st) / 0.085;
        if (age < 1.0) {
          kick = Math.max(kick, Math.sin(clamp01(age * 3.5) * Math.PI) * Math.exp(-age * 3.4));
          boltSlide = Math.max(boltSlide, Math.sin(clamp01(age * 2.8) * Math.PI));
          if (age < 0.62) peakFlash = Math.max(peakFlash, Math.pow(1 - age / 0.62, 1.3));
        }
        const trF = clamp01((tNorm - st) / 0.22);
        if (trF > 0 && trF < 1.0) fx.showTracer(_muzzlePos, targetPos, trF, 0.96);
        const shAge = (tNorm - st) / 0.26;
        if (shAge > 0 && shAge < 1.0) {
          _ejectDir.set(-0.84 - (idx % 2) * 0.14, 0.48, 0.22).normalize();
          fx.emitShellCasing(_ejectPos, _ejectDir, shAge);
        }
      }
    });

    mg.position.z = kick * 0.038;
    mg.rotation.x = kick * 0.042;
    boltHandle.position.z = boltSlide * 0.072;

    if (peakFlash > 0.02) {
      fx.showMuzzleFlash(_muzzlePos, _fireDir, peakFlash, 0.68, false);
      fx.emitSparks(_muzzlePos, _fireDir, 1 - peakFlash, 12, 12, 0.32);
    }
    if (tNorm >= 0.23 && tNorm < 0.92) {
      fx.emitSmokeBurst(_muzzlePos, _fireDir, clamp01((tNorm - 0.23) / 0.64), 8, 0.78, 1.15, 0x4a4e54);
      fx.emitThinBarrelWisp?.(_muzzlePos, clamp01((tNorm - 0.23) / 0.76));
    }
    if (tNorm >= 0.72) {
      fx.showImpactExplosion(targetPos, clamp01((tNorm - 0.72) / 0.28), 1.15);
    }

    const breathX = Math.sin(tSec * 2.3) * 0.0035;
    const breathY = Math.cos(tSec * 3.1) * 0.0028;
    if (tNorm < 0.70) {
      // High-craft slightly right-canted over-receiver shoulder camera: shows glowing tritium sights,
      // ribbed top cover, canted carry handle, linked brass 7.62x54R belt, cooling shroud & muzzle flash!
      const sh = kick * 0.022;
      camera.fov = 48 - kick * 1.4;
      camera.updateProjectionMatrix();
      camera.position.set(
        0.21 + breathX + Math.sin(tNorm * 310) * sh,
        1.295 + breathY + Math.cos(tNorm * 260) * sh + kick * 0.012,
        -0.06 + kick * 0.028
      );
      camera.lookAt(0.02 + breathX * 1.5, 1.155 + kick * 0.28, -18);
    } else {
      const zT = smooth01(0.70, 0.78, tNorm);
      camera.fov = lerp(48, 28, zT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(0.21, 0.06, zT), lerp(1.295, 1.55, zT), lerp(-0.06, -3.5, zT));
      camera.lookAt(targetPos.x, targetPos.y + 0.9, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.0,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.06, 1.12, -0.62),
    orbitCamPos: new THREE.Vector3(0.86, 1.38, -0.16),
    fpsCamRest: {
      pos: new THREE.Vector3(0.21, 1.295, -0.06),
      lookAt: new THREE.Vector3(0.02, 1.155, -18),
      fov: 48
    },
    update
  };
}

registerUnit('inf', createInfantryUnit);

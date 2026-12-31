// ═══════════════════════════════════════════════════════════════════════
// UNIT 04: ass — Штурмовая группа (АК-12 + 1П87 + ГП-25) — Deep Realism Overhaul
// - Slim stamped steel AK-12 receiver, animated bolt carrier + charging
//   handle, full Picatinny rail, ventilated M-LOK handguard, PEQ-15 laser,
//   multi-port AK-12 DTK muzzle brake, 40mm GP-25 underbarrel launcher,
//   blue-taped curved 5.45mm mag, 1P87 holo sight with battery turret &
//   crystal-clear glass + crisp red reticle ring
// - Slightly canted tactical cheek-weld framing showing full rifle profile,
//   cycling bolt, spinning 5.45mm brass casings, bright brake side-jets!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=6377f736fbba';
import { registerUnit } from './registry.js?v=6377f736fbba';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=6377f736fbba';

export function createAssaultUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_ass_AK12';

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0.08, 1.16, -0.52);
  group.add(weaponPivot);

  const rifle = new THREE.Group();
  weaponPivot.add(rifle);
  const dummy = new THREE.Object3D();

  // ── 1. Slim Stamped Steel AK-12 Receiver + Animated Bolt Carrier + Rivets ──
  const recPts = [
    [-0.145, -0.036],
    [0.135, -0.036],
    [0.135, 0.026],
    [0.105, 0.048],
    [-0.125, 0.048],
    [-0.145, 0.030]
  ];
  const receiver = makeBeveledPolygon(recPts, 0.036, 0.004, materials.gunmetal);
  receiver.rotation.y = Math.PI * 0.5;
  rifle.add(receiver);

  const boltCarrier = new THREE.Group();
  const carrierPlate = makeBeveledPlate(0.009, 0.023, 0.088, 0.002, materials.gunmetal);
  carrierPlate.position.set(0.019, 0.016, -0.045);
  boltCarrier.add(carrierPlate);
  boltCarrier.add(
    makeTube(
      [
        [0.018, 0.016, -0.075],
        [0.046, 0.021, -0.072],
        [0.050, 0.025, -0.068]
      ],
      0.0058,
      8,
      6,
      materials.gunmetal
    )
  );
  rifle.add(boltCarrier);

  const selector = makeBeveledPlate(0.005, 0.012, 0.076, 0.001, materials.gunmetal);
  selector.position.set(0.021, -0.006, 0.025);
  selector.rotation.x = 0.08;
  rifle.add(selector);

  const rivets = [];
  for (const sx of [-0.019, 0.019]) {
    for (const rz of [-0.11, -0.06, 0.0, 0.06, 0.10]) {
      rivets.push({ pos: [sx, -0.016, rz], rot: [0, 0, Math.PI * 0.5], scale: 0.55 });
    }
    rivets.push({ pos: [sx, 0.012, -0.105], rot: [0, 0, Math.PI * 0.5], scale: 0.55 });
    rivets.push({ pos: [sx, 0.012, 0.105], rot: [0, 0, Math.PI * 0.5], scale: 0.55 });
  }
  rifle.add(makeInstancedBolts(rivets, 0.004, 0.004, materials.gunmetal));

  // Full-length Picatinny rail teeth (InstancedMesh)
  const toothGeo = new THREE.BoxGeometry(0.021, 0.0058, 0.0085);
  const railTeeth = new THREE.InstancedMesh(toothGeo, materials.polymerBlack, 24);
  for (let i = 0; i < 24; i++) {
    dummy.position.set(0, 0.053, 0.105 - i * 0.017);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    railTeeth.setMatrixAt(i, dummy.matrix);
  }
  railTeeth.instanceMatrix.needsUpdate = true;
  rifle.add(railTeeth);

  // Sleek Ventilated AK-12 Free-Float Handguard + Side PEQ-15 Tactical Laser Module
  const handguard = makeBeveledPlate(0.038, 0.056, 0.258, 0.007, materials.polymerBlack);
  handguard.position.set(0, 0.014, -0.265);
  rifle.add(handguard);

  const peqLaser = makeBeveledPlate(0.038, 0.028, 0.092, 0.0045, materials.armorDesert);
  peqLaser.position.set(0.033, 0.023, -0.325);
  rifle.add(peqLaser);

  const peqLens = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.014, 10), materials.opticsGlass);
  peqLens.rotation.x = Math.PI * 0.5;
  peqLens.position.set(0.035, 0.023, -0.372);
  rifle.add(peqLens);

  // ── 2. Fluted 5.45mm Barrel + Gas Block Tower + Multi-Port AK-12 Muzzle Brake ──
  const barrel = makeLathe(
    [
      [0.0115, 0.0],
      [0.0098, 0.36],
      [0.014, 0.375],
      [0.015, 0.445],
      [0.013, 0.468],
      [0.015, 0.485],
      [0.006, 0.488]
    ],
    18,
    materials.gunmetal
  );
  barrel.rotation.x = -Math.PI * 0.5;
  barrel.position.set(0, 0.013, -0.145);
  rifle.add(barrel);

  const gasBlock = makeBeveledPolygon(
    [
      [-0.018, 0],
      [0.024, 0],
      [0.012, 0.048],
      [-0.012, 0.048]
    ],
    0.018,
    0.003,
    materials.gunmetal
  );
  gasBlock.rotation.y = Math.PI * 0.5;
  gasBlock.position.set(0, 0.015, -0.425);
  rifle.add(gasBlock);

  // ── 3. Curved 30-Round 5.45x39 Ribbed Polymer Magazine + Tactical Blue Tape ──
  const magPts = [
    [-0.030, 0.0],
    [0.030, 0.0],
    [0.017, -0.11],
    [-0.016, -0.215],
    [-0.072, -0.205],
    [-0.044, -0.105]
  ];
  const magazine = makeBeveledPolygon(magPts, 0.026, 0.004, materials.polymerBlack);
  magazine.rotation.y = Math.PI * 0.5;
  magazine.position.set(0, -0.030, -0.088);
  rifle.add(magazine);

  const magTape = makeBeveledPlate(0.031, 0.036, 0.062, 0.003, materials.tapeBlue);
  magTape.position.set(0, -0.145, -0.095);
  magTape.rotation.x = -0.22;
  rifle.add(magTape);

  // ── 4. Pistol Grip & AK-12 EVO Skeletal Buttstock + 2-Point Sling ──
  const grip = makeBeveledPolygon(
    [
      [-0.020, 0],
      [0.018, 0],
      [0.044, -0.105],
      [0.006, -0.11]
    ],
    0.030,
    0.005,
    materials.polymerBlack
  );
  grip.rotation.y = Math.PI * 0.5;
  grip.position.set(0, -0.030, 0.085);
  rifle.add(grip);

  const stockTube = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.21, 14), materials.gunmetal);
  stockTube.rotation.x = Math.PI * 0.5;
  stockTube.position.set(0, 0.012, 0.235);
  rifle.add(stockTube);

  const stockCheek = makeBeveledPlate(0.034, 0.028, 0.145, 0.006, materials.polymerBlack);
  stockCheek.position.set(0, 0.024, 0.275);
  rifle.add(stockCheek);

  const stockButt = makeBeveledPlate(0.034, 0.112, 0.026, 0.005, materials.polymerBlack);
  stockButt.position.set(0, -0.022, 0.342);
  rifle.add(stockButt);

  rifle.add(
    makeTube(
      [
        [0, -0.068, 0.335],
        [0, -0.032, 0.22],
        [0, 0.008, 0.16]
      ],
      0.009,
      10,
      8,
      materials.polymerBlack
    )
  );

  rifle.add(
    makeTube(
      [
        [-0.022, 0.005, 0.26],
        [-0.065, -0.11, 0.06],
        [-0.052, -0.095, -0.18],
        [-0.024, 0.006, -0.34]
      ],
      0.009,
      16,
      6,
      materials.tacticalFabric
    )
  );

  // ── 5. 1P87 Collimator Holographic Sight (Machined Housing + Battery Cap + Clear Glass) ──
  const opticGroup = new THREE.Group();
  opticGroup.position.set(0, 0.084, 0.015);

  const opticBase = makeBeveledPlate(0.038, 0.020, 0.094, 0.003, materials.gunmetal);
  opticBase.position.y = -0.014;
  opticGroup.add(opticBase);

  const wallProto = makeBeveledPlate(0.0055, 0.040, 0.064, 0.0018, materials.armorDark);
  for (const sx of [-0.019, 0.019]) {
    const wall = new THREE.Mesh(wallProto.geometry, materials.armorDark);
    wall.position.set(sx, 0.014, -0.006);
    opticGroup.add(wall);
  }
  const hoodTop = makeBeveledPlate(0.044, 0.0055, 0.064, 0.0018, materials.armorDark);
  hoodTop.position.set(0, 0.035, -0.006);
  opticGroup.add(hoodTop);

  // Side battery compartment & brightness dial on 1P87
  const battDial = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.016, 12), materials.gunmetal);
  battDial.rotation.z = Math.PI * 0.5;
  battDial.position.set(0.025, 0.002, 0.012);
  opticGroup.add(battDial);

  const sightGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.033, 0.033), materials.collimatorGlass);
  sightGlass.position.set(0, 0.014, -0.006);
  opticGroup.add(sightGlass);

  const redDot = new THREE.Mesh(new THREE.CircleGeometry(0.0016, 10), materials.ledRed);
  redDot.position.set(0, 0.014, -0.005);
  opticGroup.add(redDot);

  const holoRing = new THREE.Mesh(new THREE.RingGeometry(0.0065, 0.0076, 20), materials.ledRed);
  holoRing.position.set(0, 0.014, -0.005);
  opticGroup.add(holoRing);
  rifle.add(opticGroup);

  // ── 6. Underbarrel 40mm GP-25 «Kostyor» Grenade Launcher ──
  const gp25 = makeLathe(
    [
      [0.022, 0.0],
      [0.023, 0.21],
      [0.019, 0.215],
      [0.018, 0.16]
    ],
    18,
    materials.gunmetal
  );
  gp25.rotation.x = -Math.PI * 0.5;
  gp25.position.set(0, -0.040, -0.22);
  rifle.add(gp25);

  const gpGrip = makeBeveledPlate(0.024, 0.078, 0.032, 0.005, materials.polymerBlack);
  gpGrip.position.set(0, -0.092, -0.19);
  gpGrip.rotation.x = -0.24;
  rifle.add(gpGrip);

  // ── 7. Tactical Gloved Forearms Holding Rifle ──
  rifle.add(
    makeTube(
      [
        [-0.24, -0.22, 0.06],
        [-0.14, -0.095, -0.12],
        [-0.032, -0.028, -0.27]
      ],
      0.042,
      12,
      8,
      materials.tacticalFabric
    )
  );
  const leftGlove = makeBeveledPlate(0.054, 0.048, 0.072, 0.012, materials.polymerBlack);
  leftGlove.position.set(-0.016, -0.010, -0.29);
  rifle.add(leftGlove);

  rifle.add(
    makeTube(
      [
        [0.24, -0.22, 0.24],
        [0.12, -0.12, 0.14],
        [0.025, -0.062, 0.088]
      ],
      0.042,
      12,
      8,
      materials.tacticalFabric
    )
  );
  const rightGlove = makeBeveledPlate(0.050, 0.060, 0.060, 0.012, materials.polymerBlack);
  rightGlove.position.set(0.005, -0.065, 0.085);
  rifle.add(rightGlove);

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3(0.08, 1.175, -1.16);
  const _ejectPos = new THREE.Vector3(0.118, 1.18, -0.56);
  const _fireDir = new THREE.Vector3(0, -0.005, -1).normalize();
  const _ejectDir = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    rifle.position.set(0, 0, 0);
    rifle.rotation.set(0, 0, 0);
    boltCarrier.position.z = 0;

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      const swayX = Math.sin(tSec * 1.4) * 0.003;
      const swayY = Math.cos(tSec * 2.1) * 0.0025;
      rifle.position.set(swayX, swayY, 0);
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(0.22, 1.28, -0.16);
      camera.lookAt(0.05, 1.18, -18);
      return;
    }

    // ── Deep Realism AK-12 5-Round Controlled Burst + GP-25 Follow-Up (3.1s) ──
    const shotTimes = [0.27, 0.335, 0.41, 0.49, 0.57];
    let totalKick = 0;
    let totalClimb = 0;
    let peakFlash = 0;
    let boltSlide = 0;

    shotTimes.forEach((st, idx) => {
      if (tNorm >= st) {
        const age = (tNorm - st) / 0.10;
        if (age < 1.0) {
          const kick = Math.sin(clamp01(age * 3.5) * Math.PI) * Math.exp(-age * 3.8);
          totalKick = Math.max(totalKick, kick);
          boltSlide = Math.max(boltSlide, Math.sin(clamp01(age * 2.6) * Math.PI));
          if (age < 0.52) {
            peakFlash = Math.max(peakFlash, Math.pow(1 - age / 0.52, 1.35));
          }
          if (age < 0.85) {
            fx.showTracer(_muzzlePos, targetPos, clamp01(age * 1.15), 0.82);
          }
        }
        const shellAge = (tNorm - st) / 0.28;
        if (shellAge > 0 && shellAge < 1.0) {
          _ejectDir.set(0.84 + (idx % 2) * 0.15, 0.54, 0.24).normalize();
          fx.emitShellCasing(_ejectPos, _ejectDir, shellAge);
        }
        if (tNorm < 0.72) {
          totalClimb += smooth01(st, st + 0.04, tNorm) * 0.008 * (1 - smooth01(0.62, 0.74, tNorm));
        }
      }
    });

    rifle.position.z = totalKick * 0.044;
    rifle.rotation.x = totalKick * 0.052 + totalClimb;
    boltCarrier.position.z = boltSlide * 0.072;

    if (peakFlash > 0.02) {
      fx.showMuzzleFlash(_muzzlePos, _fireDir, peakFlash, 0.72, true);
      fx.emitSparks(_muzzlePos, _fireDir, 1 - peakFlash, 12, 9.5, 0.38);
    }

    if (tNorm >= 0.27 && tNorm < 0.85) {
      const sAge = clamp01((tNorm - 0.27) / 0.58);
      fx.emitSmokeBurst(_muzzlePos, _fireDir, sAge, 8, 0.85, 1.3, 0x4b4e52);
      fx.emitThinBarrelWisp?.(_muzzlePos, clamp01((tNorm - 0.27) / 0.72));
    }

    if (tNorm >= 0.72) {
      fx.showImpactExplosion(targetPos, clamp01((tNorm - 0.72) / 0.28), 1.32);
    }

    if (tNorm < 0.70) {
      // Tactical slightly right-offset cheek-weld angle: displays full AK-12 silhouette, 1P87 holo,
      // cycling bolt handle, PEQ-15 laser, handguard, brake muzzle flash & flying brass casings!
      const shake = totalKick * 0.016;
      camera.fov = lerp(49, 45, smooth01(0.0, 0.20, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(
        0.21 + Math.sin(tNorm * 240) * shake,
        1.278 + Math.cos(tNorm * 210) * shake + totalKick * 0.012,
        -0.16 + totalKick * 0.024
      );
      camera.lookAt(0.05, 1.18 + totalClimb * 6.5, -18);
    } else {
      const zT = smooth01(0.70, 0.79, tNorm);
      camera.fov = lerp(45, 28, zT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(0.21, 0.08, zT), lerp(1.278, 1.48, zT), lerp(-0.16, -2.6, zT));
      camera.lookAt(targetPos.x, targetPos.y + 0.9, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.1,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.08, 1.15, -0.58),
    orbitCamPos: new THREE.Vector3(0.72, 1.36, -0.20),
    fpsCamRest: {
      pos: new THREE.Vector3(0.21, 1.278, -0.16),
      lookAt: new THREE.Vector3(0.05, 1.18, -18),
      fov: 49
    },
    update
  };
}

registerUnit('ass', createAssaultUnit);

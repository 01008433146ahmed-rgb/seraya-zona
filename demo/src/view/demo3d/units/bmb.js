// ═══════════════════════════════════════════════════════════════════════
// UNIT 12: bmb — Тяжёлый гексакоптер-бомбер «Баба-Яга» — Deep Realism Overhaul
// - Full 6-arm carbon hexacopter with shared motors, spinning rotor blur
//   discs, twin 12S battery bricks, GNSS dome mast, carbon landing skids,
//   and underslung rotary drum magazine carrying 4 finned 82mm mortar bombs!
// - Phase 1 (0..0.34): Exterior low-angle takeoff & climb chase showcasing
//   the massive 6-rotor bomber drone & rotary bomb rack + downwash dust!
// - Phase 2-3 (0.34..1.00): Downward EO/IR bomber gimbal watching the finned
//   82mm mortar bomb separate & plunge straight onto the target wreck!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7cae110824f7';
import { registerUnit } from './registry.js?v=7cae110824f7';
import {
  makeBeveledPlate,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  makeOpticalLensAssembly,
  makeMortarShell,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=7cae110824f7';
import { getRotorBlurTexture } from '../scene/smokeSystem.js?v=7cae110824f7';

export function createBomberDroneUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_bmb_Hexacopter';

  const drone = new THREE.Group();
  const restY = 0.56;
  drone.position.set(0, restY, 0);
  group.add(drone);

  const hub = makeLathe(
    [
      [0.25, -0.04],
      [0.27, 0.0],
      [0.27, 0.075],
      [0.23, 0.095],
      [0.01, 0.10]
    ],
    6,
    materials.carbonFiber
  );
  drone.add(hub);

  // Twin Top-Mounted Heavy 12S Battery Bricks + Blue Straps + GNSS Dome Mast
  const battProto = makeBeveledPlate(0.145, 0.115, 0.29, 0.01, materials.polymerBlack);
  const strapProto = makeBeveledPlate(0.152, 0.122, 0.030, 0.003, materials.tapeBlue);
  for (const sx of [-0.115, 0.115]) {
    const batt = new THREE.Mesh(battProto.geometry, materials.polymerBlack);
    batt.position.set(sx, 0.15, 0);
    batt.castShadow = true;
    drone.add(batt);

    const strap = new THREE.Mesh(strapProto.geometry, materials.tapeBlue);
    strap.position.set(sx, 0.15, 0);
    drone.add(strap);

    drone.add(
      makeTube(
        [
          [sx, 0.15, 0.14],
          [sx * 1.25, 0.10, 0.19],
          [sx * 0.85, 0.05, 0.15]
        ],
        0.008,
        6,
        6,
        materials.polymerBlack
      )
    );
  }

  drone.add(makeTube([[0, 0.09, 0.16], [0, 0.30, 0.18]], 0.0085, 6, 6, materials.carbonFiber));
  const gnss = makeLathe([[0.008, 0], [0.048, 0.012], [0.046, 0.028], [0.004, 0.038]], 14, materials.armorDark);
  gnss.position.set(0, 0.295, 0.18);
  drone.add(gnss);

  // 6 Carbon Arms + Shared Motors, Spinning Props & Translucent Motion-Blur Discs!
  const rotors = [];
  const blurDiscs = [];
  const bolts = [];
  const motorProto = makeLathe([[0.024, 0], [0.044, 0.01], [0.044, 0.044], [0.012, 0.058]], 14, materials.gunmetal);
  const ledGeo = new THREE.SphereGeometry(0.014, 8, 8);
  const propProto = makeBeveledPlate(0.58, 0.006, 0.042, 0.001, materials.polymerBlack);
  const blurGeo = new THREE.CircleGeometry(0.31, 22);
  const blurMat = new THREE.MeshBasicMaterial({
    map: getRotorBlurTexture(256),
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const len = 0.76;
    const mx = Math.cos(ang) * len;
    const mz = Math.sin(ang) * len;

    drone.add(makeTube([[Math.cos(ang) * 0.22, 0.03, Math.sin(ang) * 0.22], [mx, 0.04, mz]], 0.019, 6, 6, materials.carbonFiber));
    bolts.push({ pos: [Math.cos(ang) * 0.21, 0.095, Math.sin(ang) * 0.21], scale: 0.9 });

    const motor = new THREE.Mesh(motorProto.geometry, materials.gunmetal);
    motor.position.set(mx, 0.04, mz);
    motor.castShadow = true;
    drone.add(motor);

    const navLed = new THREE.Mesh(ledGeo, i < 3 ? materials.ledRed : materials.ledGreen);
    navLed.position.set(mx, 0.022, mz);
    drone.add(navLed);

    const rHub = new THREE.Group();
    rHub.position.set(mx, 0.098, mz);
    rHub.add(new THREE.Mesh(propProto.geometry, materials.polymerBlack));
    drone.add(rHub);
    rotors.push(rHub);

    const bDisc = new THREE.Mesh(blurGeo, blurMat);
    bDisc.rotation.x = -Math.PI * 0.5;
    bDisc.position.set(mx, 0.102, mz);
    bDisc.renderOrder = 8;
    drone.add(bDisc);
    blurDiscs.push(bDisc);
  }
  drone.add(makeInstancedBolts(bolts, 0.0085, 0.007, materials.brassShell));

  // Underslung Rotary Drop Bay holding 4 Shared 82mm Mortar Bombs!
  const bayRack = makeLathe([[0.17, 0], [0.18, -0.05], [0.16, -0.19], [0.12, -0.21]], 16, materials.armorDark);
  bayRack.position.y = -0.04;
  drone.add(bayRack);

  // Build ONE mortar shell template and clone it (reuses BufferGeometries!)
  const fallingBomb = makeMortarShell(materials, 1.25);
  fallingBomb.rotation.x = Math.PI;
  fallingBomb.visible = false;
  group.add(fallingBomb);

  const attachedBombs = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const bomb = fallingBomb.clone(true);
    bomb.scale.setScalar(0.86);
    bomb.visible = true;
    bomb.rotation.set(Math.PI, 0, 0);
    bomb.position.set(Math.cos(a) * 0.098, -0.06, Math.sin(a) * 0.098);
    drone.add(bomb);
    attachedBombs.push(bomb);
  }

  // Forward Downward-Tilted Thermal Gimbal Camera
  const gimbal = makeOpticalLensAssembly(0.045, 0.10, materials.polymerBlack, materials.opticsGlass);
  gimbal.position.set(0, -0.05, -0.27);
  gimbal.rotation.y = Math.PI;
  gimbal.rotation.x = 0.55;
  drone.add(gimbal);

  for (const sx of [-0.36, 0.36]) {
    drone.add(
      makeTube(
        [
          [sx * 0.65, -0.02, -0.22],
          [sx, -0.54, -0.26],
          [sx, -0.54, 0.26],
          [sx * 0.65, -0.02, 0.22]
        ],
        0.016,
        12,
        6,
        materials.carbonFiber
      )
    );
  }

  const targetPos = ctx.targetPos.clone();
  const _dustCenter = new THREE.Vector3(0, 0.05, 0);

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    fallingBomb.visible = false;
    attachedBombs.forEach((b) => (b.visible = true));

    if (info.mode === 'orbit') {
      drone.position.set(0, restY, 0);
      drone.rotation.set(0, 0, 0);
      rotors.forEach((r, i) => (r.rotation.y = tSec * (i % 2 ? 12 : -12)));
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      drone.position.set(0, restY, 0);
      drone.rotation.set(0, 0, 0);
      rotors.forEach((r, i) => (r.rotation.y = tSec * (i % 2 ? 22 : -22)));
      camera.fov = 50;
      camera.updateProjectionMatrix();
      camera.position.set(-1.65, restY + 0.72, 1.85);
      camera.lookAt(0, restY - 0.08, 0);
      return;
    }

    // ── Deep Realism Baba-Yaga Hexacopter Sequence (3.6s) ──
    rotors.forEach((r, i) => {
      const dir = i % 2 ? 1 : -1;
      r.rotation.y = (tSec + 0.5) * 95 * dir;
      blurDiscs[i].rotation.z = (tSec + 0.5) * 32 * dir;
    });

    if (tNorm < 0.38) {
      // Phase 1: Dramatic exterior takeoff & climb chase showing massive 6-rotor hexacopter,
      // spinning blur rotors, twin 12S batteries, and 4x 82mm rotary bomb rack + ground downwash dust!
      const climbT = smooth01(0.0, 0.38, tNorm);
      const dy = lerp(restY, 9.8, climbT);
      const dz = lerp(0, -14.5, climbT);
      drone.position.set(0, dy, dz);
      drone.rotation.set(-0.20 * climbT, 0, Math.sin(tNorm * 14) * 0.04);
      if (climbT < 0.55) fx.showGroundDustRing(_dustCenter, climbT * 1.8, 4.6, 0.92);

      camera.fov = lerp(48, 52, climbT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(-1.85, -2.25, climbT), dy + lerp(0.55, 0.85, climbT), dz + lerp(2.15, 2.65, climbT));
      camera.lookAt(0, dy - 0.12, dz - 1.2);
    } else {
      // Phase 2 & 3: Hovering directly over target wreck, downward gimbal watching 82mm bomb plunge & detonate!
      const overT = smooth01(0.38, 0.48, tNorm);
      drone.position.set(0, 15.8, lerp(-46, -51.8, overT));
      drone.rotation.set(0, 0, 0);

      const dropT = 0.42;
      const hitT = 0.74;
      if (tNorm >= dropT) {
        attachedBombs[0].visible = false;
        if (tNorm < hitT) {
          const f = clamp01((tNorm - dropT) / (hitT - dropT));
          fallingBomb.visible = true;
          fallingBomb.position.set(0, lerp(14.8, targetPos.y + 0.2, f * f), targetPos.z);
          fallingBomb.rotation.set(Math.PI, f * 5.0, 0);
        }
      }
      if (tNorm >= hitT) {
        fx.showImpactExplosion(targetPos, clamp01((tNorm - hitT) / 0.26), 2.05);
      }

      camera.fov = lerp(42, 32, smooth01(0.42, 0.75, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(0.18, 15.2, targetPos.z + 1.8);
      camera.lookAt(targetPos.x, targetPos.y, targetPos.z);
      optic.render('atgm_thermal', { alpha: 0.92, laserOn: tNorm >= dropT, distM: 16, seed: tSec * 90 });
    }
  }

  return {
    group,
    duration: 3.6,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 0.52, 0),
    orbitCamPos: new THREE.Vector3(1.65, 1.25, -1.55),
    fpsCamRest: {
      pos: new THREE.Vector3(-1.65, restY + 0.72, 1.85),
      lookAt: new THREE.Vector3(0, restY - 0.08, 0),
      fov: 50
    },
    update
  };
}

registerUnit('bmb', createBomberDroneUnit);

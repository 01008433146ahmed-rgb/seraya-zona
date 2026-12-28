// ═══════════════════════════════════════════════════════════════════════
// UNIT 14: eng — Сапёрная группа (РПГ-7В2 + ПГ-7ВР + ПГО-7В) — Deep Realism Overhaul
// - Stepped venturi RPG-7V2 launcher tube, ribbed wooden heatshield with
//   4 steel clamping bands, PGO-7V optical sight with lens & eyecup, twin
//   pistol grips, flip-up iron sights & tactical sling
// - Tandem dual-stage PG-7VR rocket (precursor charge + main shaped warhead
//   with yellow hazard band + sustainer plume), plus sapper ammo crate with
//   TM-62 anti-tank mines & spare PG-7VR rocket visible on the flank
// - Pulled-back flanking operator angle revealing full RPG-7V2, tandem
//   warhead, violent simultaneous rear backblast & booster streak!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7e041e77d854';
import { registerUnit } from './registry.js?v=7e041e77d854';
import {
  makeBeveledPlate,
  makeLathe,
  makeTube,
  makeOpticalLensAssembly,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=7e041e77d854';

export function createEngineerUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_eng_RPG7';

  // ── 1. Sapper TM-62 Anti-Tank Mines + Open Demolition Crate + Satchel ──
  const mineProto = makeLathe(
    [
      [0.01, 0],
      [0.165, 0],
      [0.165, 0.082],
      [0.142, 0.108],
      [0.056, 0.112],
      [0.052, 0.132],
      [0.01, 0.134]
    ],
    20,
    materials.warheadOlive
  );
  const mine1 = new THREE.Mesh(mineProto.geometry, materials.warheadOlive);
  mine1.position.set(-0.56, 0.01, -0.58);
  mine1.castShadow = true;
  group.add(mine1);

  const mine2 = new THREE.Mesh(mineProto.geometry, materials.warheadOlive);
  mine2.position.set(-0.62, 0.135, -0.60);
  mine2.rotation.z = 0.06;
  mine2.castShadow = true;
  group.add(mine2);

  const satchel = makeBeveledPlate(0.34, 0.18, 0.26, 0.022, materials.tacticalFabric);
  satchel.position.set(-0.84, 0.09, -0.22);
  satchel.rotation.y = 0.45;
  group.add(satchel);

  // ── 2. RPG-7V2 Launcher Shoulder Rig ──
  const rpgPivot = new THREE.Group();
  rpgPivot.position.set(0.14, 1.24, -0.32);
  group.add(rpgPivot);

  const rpg = new THREE.Group();
  rpgPivot.add(rpg);

  const tube = makeLathe(
    [
      [0.048, -0.54],
      [0.026, -0.38],
      [0.024, -0.22],
      [0.033, -0.18],
      [0.033, 0.18],
      [0.024, 0.22],
      [0.023, 0.44],
      [0.027, 0.46]
    ],
    22,
    materials.gunmetal
  );
  tube.rotation.x = -Math.PI * 0.5;
  rpg.add(tube);

  // Ribbed Wooden Heatshield Sleeve + 4 Shared Steel Clamping Rings
  const woodWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0345, 0.0345, 0.35, 16), materials.woodCrate);
  woodWrap.rotation.x = Math.PI * 0.5;
  rpg.add(woodWrap);

  const ringGeo = new THREE.TorusGeometry(0.0358, 0.0034, 6, 16);
  for (const bz of [-0.15, -0.05, 0.05, 0.15]) {
    const ring = new THREE.Mesh(ringGeo, materials.gunmetal);
    ring.position.z = bz;
    rpg.add(ring);
  }

  const sightProto = makeBeveledPlate(0.009, 0.050, 0.015, 0.002, materials.gunmetal);
  for (const sz of [-0.40, -0.16]) {
    const sight = new THREE.Mesh(sightProto.geometry, materials.gunmetal);
    sight.position.set(0, 0.049, sz);
    rpg.add(sight);
  }

  const gripProto = makeBeveledPlate(0.029, 0.118, 0.044, 0.005, materials.polymerBlack);
  for (const gz of [-0.26, 0.06]) {
    const grip = new THREE.Mesh(gripProto.geometry, materials.polymerBlack);
    grip.position.set(0, -0.074, gz);
    grip.rotation.x = -0.18;
    rpg.add(grip);
  }

  rpg.add(
    makeTube(
      [
        [0, -0.025, -0.38],
        [-0.04, -0.14, -0.08],
        [0, -0.028, 0.34]
      ],
      0.009,
      12,
      6,
      materials.tacticalFabric
    )
  );

  // PGO-7V Optical Sight with bracket & coated lens
  rpg.add(makeTube([[-0.024, 0, -0.06], [-0.072, 0.048, -0.06]], 0.009, 6, 6, materials.armorDark));
  const pgo = makeOpticalLensAssembly(0.021, 0.17, materials.militaryArmor, materials.opticsGlass);
  pgo.position.set(-0.072, 0.048, -0.04);
  pgo.rotation.y = Math.PI;
  rpg.add(pgo);

  // Gloved Sapper Arms Holding Both RPG Grips
  rpg.add(
    makeTube(
      [
        [-0.22, -0.22, 0.10],
        [-0.10, -0.14, 0.07],
        [-0.015, -0.08, 0.06]
      ],
      0.040,
      10,
      8,
      materials.tacticalFabric
    )
  );
  rpg.add(
    makeTube(
      [
        [0.24, -0.22, -0.04],
        [0.12, -0.12, -0.18],
        [0.015, -0.08, -0.26]
      ],
      0.040,
      10,
      8,
      materials.tacticalFabric
    )
  );

  // Tandem PG-7VR Dual-Stage Rocket (separable animated projectile node!)
  const rocket = new THREE.Group();
  const warhead = makeLathe(
    [
      [0.003, 0.64],
      [0.035, 0.57],
      [0.035, 0.46],
      [0.022, 0.42],
      [0.055, 0.31],
      [0.055, 0.20],
      [0.022, 0.05],
      [0.019, 0.0]
    ],
    20,
    materials.warheadOlive
  );
  warhead.rotation.x = -Math.PI * 0.5;
  rocket.add(warhead);

  const whBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0558, 0.0558, 0.028, 18, 1, true),
    materials.hazardYellow
  );
  whBand.rotation.x = Math.PI * 0.5;
  whBand.position.z = -0.255;
  rocket.add(whBand);
  rocket.position.set(0, 0, -0.44);
  rpg.add(rocket);

  // Spare PG-7VR rocket leaning on ground near TM-62 mines
  const spareRocket = rocket.clone();
  spareRocket.position.set(-0.48, 0.08, -0.18);
  spareRocket.rotation.set(0, 0.65, 0);
  group.add(spareRocket);

  const rocketFlame = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.82, 10), materials.flashCore);
  rocketFlame.rotation.x = Math.PI * 0.5;
  rocketFlame.position.z = 0.40;
  rocketFlame.visible = false;
  rocket.add(rocketFlame);

  const targetPos = ctx.targetPos.clone();
  const _muzzleWorld = new THREE.Vector3(0.14, 1.24, -0.80);
  const _backblastWorld = new THREE.Vector3(0.14, 1.24, 0.28);
  const _fireDir = new THREE.Vector3(0, 0, -1);
  const _backDir = new THREE.Vector3(0, 0.15, 1).normalize();
  const _worldP = new THREE.Vector3();
  const _smokeP = new THREE.Vector3();
  const _dustCenter = new THREE.Vector3(0.14, 0.06, 0.35);

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    rpg.position.set(0, 0, 0);
    rpg.rotation.set(0, 0, 0);
    rocket.visible = true;
    rocketFlame.visible = false;
    rocket.position.set(0, 0, -0.44);

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 50;
      camera.updateProjectionMatrix();
      camera.position.set(-0.34, 1.38, 0.52);
      camera.lookAt(0.06, 1.18, -16);
      return;
    }

    // ── Deep Realism RPG-7V2 Tandem PG-7VR Launch + Violent Backblast (3.2s) ──
    const fireT = 0.39;
    let kick = 0;
    if (tNorm >= fireT) {
      const rAge = clamp01((tNorm - fireT) / 0.25);
      kick = Math.sin(clamp01(rAge * 3.5) * Math.PI) * Math.exp(-rAge * 4.2);
      rpg.position.z = kick * 0.06;
      rpg.rotation.x = kick * 0.05;

      const flyF = clamp01((tNorm - fireT) / 0.34);
      if (flyF < 1.0) {
        rocket.visible = true;
        rocketFlame.visible = true;
        _worldP.lerpVectors(_muzzleWorld, targetPos, flyF);
        _worldP.y += Math.sin(flyF * Math.PI) * 0.55;
        rocket.position.copy(_worldP).sub(rpgPivot.position);
        fx.showTracer(_muzzleWorld, _worldP, 0.94, 1.25);
        _smokeP.set(_worldP.x, _worldP.y, _worldP.z + 0.85);
        fx.addSmokePuff(_smokeP, 0.85 + flyF * 1.45, (1 - flyF) * 0.52, 0x9b968e);
      } else {
        rocket.visible = false;
      }

      const fAge = (tNorm - fireT) / 0.16;
      if (fAge < 1.0) {
        const fInt = Math.pow(1 - fAge, 1.4);
        fx.showMuzzleFlash(_muzzleWorld, _fireDir, fInt, 1.22, false);
        fx.showBackblastFlash?.(_backblastWorld, _backDir, fInt * 1.35, 1.55);
        fx.emitSparks(_muzzleWorld, _fireDir, fAge, 18, 14, 0.45);
        fx.emitSparks(_backblastWorld, _backDir, fAge, 16, 11, 0.55);
      }
      const sAge = clamp01((tNorm - fireT) / 0.50);
      fx.emitSmokeBurst(_backblastWorld, _backDir, sAge, 12, 1.85, 2.3, 0x4b4946);
      fx.showGroundDustRing(_dustCenter, sAge, 4.6, 1.0);
    }

    if (tNorm >= 0.72) {
      fx.showImpactExplosion(targetPos, clamp01((tNorm - 0.72) / 0.28), 1.95);
    }

    if (tNorm < 0.68) {
      // Pulled-back flanking operator angle revealing wood heatshield, PGO-7V optic,
      // tandem PG-7VR warhead, TM-62 mines, and fiery front/rear backblast!
      const dollyT = smooth01(0.0, 0.35, tNorm);
      const sh = kick * 0.042;
      camera.fov = lerp(49, 53, smooth01(fireT, fireT + 0.08, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-0.52, -0.42, dollyT) + Math.sin(tNorm * 220) * sh,
        lerp(1.42, 1.36, dollyT) + Math.cos(tNorm * 190) * sh,
        lerp(0.82, 0.66, dollyT) + kick * 0.05
      );
      camera.lookAt(0.08, 1.14, -10);
    } else {
      const zT = smooth01(0.68, 0.76, tNorm);
      camera.fov = lerp(50, 26, zT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(-0.32, 0, zT), lerp(1.34, 1.85, zT), lerp(0.46, -5.5, zT));
      camera.lookAt(targetPos.x, targetPos.y + 1.4, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.2,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.06, 1.18, -0.48),
    orbitCamPos: new THREE.Vector3(0.98, 1.48, -0.04),
    fpsCamRest: {
      pos: new THREE.Vector3(-0.34, 1.38, 0.52),
      lookAt: new THREE.Vector3(0.06, 1.18, -16),
      fov: 50
    },
    update
  };
}

registerUnit('eng', createEngineerUnit);

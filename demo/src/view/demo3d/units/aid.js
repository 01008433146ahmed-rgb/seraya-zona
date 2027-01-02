// ═══════════════════════════════════════════════════════════════════════
// UNIT 13: aid — Барражирующий боеприпас «Ланцет» (X-крыло + ИИ) — Deep Realism
// - Iconic twin X-wing Lancet airframe with matte composite fuselage,
//   optical nose seeker dome, yellow KZ-6 band, spinning rear pusher prop +
//   motion-blur disc, pneumatic catapult launch rail & rugged GCS tablet case!
// - Phase 1 & 2 (0..0.44): Dramatic exterior catapult launch & urban bank
//   showcasing the full X-wing Lancet snapping off the rail into the sky!
// - Phase 3 (0.44..1.00): Seamless cut to onboard AI optical seeker dive
//   locking tight green neural target box onto the armored target wreck!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=ee37263543a9';
import { registerUnit } from './registry.js?v=ee37263543a9';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=ee37263543a9';
import { getRotorBlurTexture } from '../scene/smokeSystem.js?v=ee37263543a9';

export function createAiDroneUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_aid_LancetAI';

  // Folding Pneumatic Catapult Launch Rail + Tension Cylinder + Tripod Spades
  const railPivot = new THREE.Group();
  railPivot.position.set(0, 0.85, 0.15);
  railPivot.rotation.x = 0.34;
  group.add(railPivot);

  railPivot.add(makeBeveledPlate(0.15, 0.085, 2.30, 0.012, materials.armorDark));

  const piston = makeLathe([[0.024, -1.0], [0.026, 0.98]], 12, materials.gunmetal);
  piston.rotation.x = Math.PI * 0.5;
  piston.position.set(0.10, -0.02, 0);
  railPivot.add(piston);

  const shuttle = makeBeveledPlate(0.19, 0.065, 0.26, 0.008, materials.gunmetal);
  shuttle.position.set(0, 0.052, 0.25);
  railPivot.add(shuttle);

  const spadeProto = makeBeveledPlate(0.12, 0.042, 0.12, 0.008, materials.armorDark);
  const bolts = [];
  for (const [fx, fz] of [[-0.54, -0.68], [0.54, -0.68], [0, 0.80]]) {
    group.add(makeTube([[0, 0.82, 0.15], [fx, 0.02, fz]], 0.024, 6, 8, materials.militaryArmor));
    const sp = new THREE.Mesh(spadeProto.geometry, materials.armorDark);
    sp.position.set(fx, 0.02, fz);
    group.add(sp);
    bolts.push({ pos: [fx, 0.048, fz], scale: 0.95 });
  }
  group.add(makeInstancedBolts(bolts, 0.011, 0.01, materials.gunmetal));

  // Rugged Ground Control Tablet Case beside tripod
  const gcsCase = makeBeveledPlate(0.44, 0.12, 0.34, 0.012, materials.polymerBlack);
  gcsCase.position.set(0.74, 0.06, 0.32);
  gcsCase.rotation.y = -0.4;
  group.add(gcsCase);

  // ── Twin X-Wing Lancet Loitering Munition Airframe ──
  const munition = new THREE.Group();
  munition.position.set(0, 1.06, 0.10);
  munition.rotation.x = 0.34;
  group.add(munition);

  const fuselage = makeLathe(
    [
      [0.002, 0.88],
      [0.058, 0.78],
      [0.078, 0.62],
      [0.080, -0.46],
      [0.054, -0.78],
      [0.026, -0.88]
    ],
    20,
    materials.crackedConcrete
  );
  fuselage.rotation.x = -Math.PI * 0.5;
  munition.add(fuselage);

  const whBand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0805, 0.0805, 0.048, 20, 1, true),
    materials.hazardYellow
  );
  whBand.rotation.x = Math.PI * 0.5;
  whBand.position.set(0, 0, -0.32);
  munition.add(whBand);

  const dorsalFin = makeBeveledPlate(0.010, 0.10, 0.07, 0.002, materials.polymerBlack);
  dorsalFin.position.set(0, 0.105, 0.25);
  munition.add(dorsalFin);

  const seeker = new THREE.Mesh(new THREE.SphereGeometry(0.062, 16, 12), materials.opticsGlass);
  seeker.position.set(0, 0, -0.85);
  munition.add(seeker);

  // Shared geometry for 4 front X-wings and 4 rear X-tail wings!
  const mainWingProto = makeBeveledPolygon([[0.0, -0.12], [0.58, -0.04], [0.60, 0.07], [0.0, 0.13]], 0.014, 0.003, materials.militaryArmor);
  const tailWingProto = makeBeveledPolygon([[0.0, -0.075], [0.36, -0.02], [0.38, 0.055], [0.0, 0.085]], 0.010, 0.002, materials.militaryArmor);

  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    const fw = new THREE.Mesh(mainWingProto.geometry, materials.militaryArmor);
    fw.rotation.x = Math.PI * 0.5;
    fw.castShadow = true;
    const fWrap = new THREE.Group();
    fWrap.position.set(0, 0, -0.14);
    fWrap.rotation.z = ang;
    fWrap.add(fw);
    munition.add(fWrap);

    const tw = new THREE.Mesh(tailWingProto.geometry, materials.militaryArmor);
    tw.rotation.x = Math.PI * 0.5;
    tw.castShadow = true;
    const tWrap = new THREE.Group();
    tWrap.position.set(0, 0, 0.58);
    tWrap.rotation.z = ang;
    tWrap.add(tw);
    munition.add(tWrap);
  }

  // Spinning rear electric pusher prop + translucent motion-blur disc
  const pusher = new THREE.Group();
  pusher.position.set(0, 0, 0.90);
  pusher.add(makeBeveledPlate(0.36, 0.028, 0.007, 0.001, materials.polymerBlack));
  const propBlur = new THREE.Mesh(
    new THREE.CircleGeometry(0.19, 18),
    new THREE.MeshBasicMaterial({
      map: getRotorBlurTexture(256),
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false
    })
  );
  pusher.add(propBlur);
  munition.add(pusher);

  const targetPos = ctx.targetPos.clone();
  const flightCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.06, 0.10),
    new THREE.Vector3(0, 5.4, -9.5),
    new THREE.Vector3(1.8, 11.8, -24.0),
    new THREE.Vector3(0.4, 9.0, -39.5),
    new THREE.Vector3(0.0, 1.35, -51.6)
  ]);

  const _pos = new THREE.Vector3();
  const _next = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _lookP = new THREE.Vector3();
  const _launchOrig = new THREE.Vector3(0, 0.85, 0.15);
  const _launchDir = new THREE.Vector3(0, 0.35, -1).normalize();

  function update(tNorm, tSec, info, camera, fx, optic) {
    pusher.rotation.z = (tSec + 0.3) * 95;
    munition.visible = true;

    if (info.mode === 'orbit') {
      munition.position.set(0, 1.06, 0.10);
      munition.rotation.set(0.34, 0, 0);
      optic.clear();
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      munition.position.set(0, 1.06, 0.10);
      munition.rotation.set(0.34, 0, 0);
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(-1.55, 1.52, 1.58);
      camera.lookAt(0.05, 1.12, -0.35);
      optic.clear();
      return;
    }

    // ── Deep Realism Lancet AI Catapult Launch -> Exterior Chase -> AI Seeker Dive (3.7s) ──
    if (tNorm < 0.42) {
      // Phase 1 & 2: Exterior catapult rail launch & banking climb showcasing iconic X-wing Lancet!
      const lT = smooth01(0.14, 0.42, tNorm);
      const u = lT * 0.34;
      flightCurve.getPoint(u, _pos);
      flightCurve.getPoint(Math.min(1, u + 0.03), _next);
      _fwd.copy(_next).sub(_pos).normalize();

      munition.position.copy(_pos);
      if (lT > 0.02) {
        _lookP.copy(_pos).sub(_fwd);
        munition.lookAt(_lookP);
      } else {
        munition.rotation.set(0.34, 0, 0);
      }

      if (tNorm >= 0.16 && tNorm < 0.42) {
        const sAge = clamp01((tNorm - 0.16) / 0.26);
        fx.emitSmokeBurst(_launchOrig, _launchDir, sAge, 8, 0.9, 1.45, 0x8f9296);
        fx.showGroundDustRing(new THREE.Vector3(0, 0.05, 0.15), sAge, 2.8, 0.72);
      }

      camera.fov = lerp(48, 52, lT);
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-1.55, _pos.x - 1.45, lT),
        lerp(1.48, _pos.y + 0.65, lT),
        lerp(1.62, _pos.z + 2.15, lT)
      );
      camera.lookAt(_pos.x, _pos.y + 0.08, _pos.z - 1.2);
      optic.clear();
    } else if (tNorm < 0.87) {
      // Phase 3: Onboard AI EO Seeker diving sharply onto armored target wreck!
      const flyU = clamp01((tNorm - 0.42) / 0.45);
      const u = 0.34 + Math.pow(flyU, 1.08) * 0.66;
      flightCurve.getPoint(u, _pos);
      flightCurve.getPoint(Math.min(1, u + 0.04), _next);
      _fwd.copy(_next).sub(_pos).normalize();
      munition.position.copy(_pos);
      _lookP.copy(_pos).sub(_fwd);
      munition.lookAt(_lookP);

      camera.fov = lerp(52, 36, flyU);
      camera.updateProjectionMatrix();
      camera.position.copy(_pos).addScaledVector(_fwd, 0.95);
      camera.lookAt(targetPos.x, targetPos.y + 0.25, targetPos.z);

      optic.render('ai_drone', {
        alpha: 1.0,
        lockProgress: 0.68 + flyU * 0.32,
        distM: _pos.distanceTo(targetPos),
        staticLevel: smooth01(0.92, 1.0, flyU) * 0.3,
        seed: tNorm * 400
      });
    } else {
      const impAge = clamp01((tNorm - 0.87) / 0.13);
      munition.visible = false;
      camera.fov = 62;
      camera.updateProjectionMatrix();
      camera.position.set(0, 2.1, -48.5);
      camera.lookAt(targetPos);
      fx.showImpactExplosion(targetPos, impAge, 1.92);
      optic.render('ai_drone', { alpha: 1.0, lockProgress: 1.0, distM: 0, staticLevel: 0.88, seed: tNorm * 900 });
    }
  }

  return {
    group,
    duration: 3.7,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.1, 0.95, 0.1),
    orbitCamPos: new THREE.Vector3(1.72, 1.52, -1.32),
    fpsCamRest: {
      pos: new THREE.Vector3(-1.55, 1.52, 1.58),
      lookAt: new THREE.Vector3(0.05, 1.12, -0.35),
      fov: 48
    },
    update
  };
}

registerUnit('aid', createAiDroneUnit);

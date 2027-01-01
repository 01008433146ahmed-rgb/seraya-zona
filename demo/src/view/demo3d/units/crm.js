// ═══════════════════════════════════════════════════════════════════════
// UNIT 16: crm — Крылатая ракета (КР с ТРДД) — Deep Realism Overhaul
// - Satin tactical-grey fuselage with dielectric nose radome, yellow/dark
//   stencil rings, ventral folding turbofan intake scoop, DSMAC window,
//   beveled swept folding wings, cruciform tail control fins, glowing
//   multi-layer turbofan afterburner flame + dynamic exhaust light!
// - Tight heroic starboard chase angle banking through the ruined canyon ->
//   massive terminal direct-hit detonation!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=6fe11027e5cb';
import { registerUnit } from './registry.js?v=6fe11027e5cb';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeInstancedBolts,
  clamp01,
  lerp
} from '../scene/geomUtils.js?v=6fe11027e5cb';

export function createCruiseMissileUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_crm_CruiseMissile';

  const missile = new THREE.Group();
  const baseY = 6.2;
  missile.position.set(0, baseY, -4.0);
  group.add(missile);

  const body = makeLathe(
    [
      [0.004, 2.95],
      [0.145, 2.60],
      [0.25, 2.08],
      [0.27, 1.45],
      [0.27, -2.18],
      [0.20, -2.68],
      [0.155, -2.85]
    ],
    24,
    materials.crackedConcrete
  );
  body.rotation.x = -Math.PI * 0.5;
  missile.add(body);

  const noseCap = makeLathe([[0.004, 2.96], [0.15, 2.60], [0.144, 2.58]], 18, materials.armorDark);
  noseCap.rotation.x = -Math.PI * 0.5;
  missile.add(noseCap);

  const bandY = new THREE.Mesh(
    new THREE.CylinderGeometry(0.274, 0.274, 0.09, 22, 1, true),
    materials.hazardYellow
  );
  bandY.rotation.x = Math.PI * 0.5;
  bandY.position.z = -1.25;
  missile.add(bandY);

  const bandR = new THREE.Mesh(
    new THREE.CylinderGeometry(0.274, 0.274, 0.07, 22, 1, true),
    materials.armorDark
  );
  bandR.rotation.x = Math.PI * 0.5;
  bandR.position.z = 1.45;
  missile.add(bandR);

  const fairing = makeBeveledPlate(0.34, 0.15, 0.98, 0.03, materials.militaryArmor);
  fairing.position.set(0, 0.23, -0.05);
  missile.add(fairing);

  const dsmac = new THREE.Mesh(new THREE.CircleGeometry(0.085, 14), materials.opticsGlass);
  dsmac.rotation.x = Math.PI * 0.5;
  dsmac.position.set(0, -0.272, -1.55);
  missile.add(dsmac);

  const rivets = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    rivets.push({ pos: [Math.cos(a) * 0.27, Math.sin(a) * 0.27, -0.8], scale: 0.8 });
    rivets.push({ pos: [Math.cos(a) * 0.27, Math.sin(a) * 0.27, 0.9], scale: 0.8 });
  }
  missile.add(makeInstancedBolts(rivets, 0.012, 0.01, materials.gunmetal));

  // Ventral deployable turbojet air intake scoop + exhaust nozzle
  const intake = makeBeveledPlate(0.26, 0.18, 0.78, 0.025, materials.gunmetal);
  intake.position.set(0, -0.30, 1.45);
  missile.add(intake);

  const nozzle = makeLathe([[0.155, 0], [0.17, 0.26], [0.13, 0.29]], 18, materials.charredSteel);
  nozzle.rotation.x = Math.PI * 0.5;
  nozzle.position.set(0, 0, 2.82);
  missile.add(nozzle);

  // Shared Swept Folding Wings & Cruciform Tail Control Fins
  const wingProto = makeBeveledPolygon([[0.0, -0.36], [1.56, 0.22], [1.56, 0.54], [0.0, 0.28]], 0.04, 0.009, materials.crackedConcrete);
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(wingProto.geometry, materials.crackedConcrete);
    wing.rotation.x = Math.PI * 0.5;
    if (sx < 0) wing.scale.x = -1;
    wing.position.set(0, 0.02, -0.15);
    wing.castShadow = true;
    missile.add(wing);
  }

  const finProto = makeBeveledPolygon([[0.0, -0.22], [0.58, 0.10], [0.58, 0.36], [0.0, 0.25]], 0.024, 0.005, materials.militaryArmor);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(finProto.geometry, materials.militaryArmor);
    fin.rotation.x = Math.PI * 0.5;
    fin.castShadow = true;
    const wrap = new THREE.Group();
    wrap.position.set(0, 0, 2.26);
    wrap.rotation.z = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    wrap.add(fin);
    missile.add(wrap);
  }

  // Twin-layer glowing turbofan flame + shock diamond core
  const jetFlame = new THREE.Mesh(new THREE.ConeGeometry(0.16, 2.15, 12), materials.flashCore);
  jetFlame.rotation.x = Math.PI * 0.5;
  jetFlame.position.set(0, 0, 4.0);
  missile.add(jetFlame);

  const targetPos = ctx.targetPos.clone();
  const cruiseCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 8.8, 10.0),
    new THREE.Vector3(0.4, 7.2, -6.0),
    new THREE.Vector3(-0.3, 6.2, -24.0),
    new THREE.Vector3(0.1, 4.8, -39.0),
    new THREE.Vector3(0.0, 1.35, -51.8)
  ]);

  const _pos = new THREE.Vector3();
  const _next = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _negFwd = new THREE.Vector3();
  const _tailPos = new THREE.Vector3();
  const _wakePos = new THREE.Vector3();
  const _camPos = new THREE.Vector3();
  const _lookP = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    missile.visible = true;

    if (info.mode === 'orbit') {
      missile.position.set(0, baseY, -4.0);
      missile.rotation.set(0, 0, 0);
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      missile.position.set(0, baseY, -4.0);
      missile.rotation.set(0, 0, 0);
      camera.fov = 52;
      camera.updateProjectionMatrix();
      camera.position.set(1.65, baseY + 0.72, -0.4);
      camera.lookAt(0, baseY - 0.3, -14);
      return;
    }

    // ── Deep Realism Low-Altitude Cruise Missile Chase & Terminal Strike (3.5s) ──
    const hitT = 0.72;
    if (tNorm < hitT) {
      const u = clamp01(tNorm / hitT);
      cruiseCurve.getPoint(u, _pos);
      cruiseCurve.getPoint(Math.min(1, u + 0.04), _next);
      _fwd.copy(_next).sub(_pos).normalize();
      _negFwd.copy(_fwd).negate();

      missile.position.copy(_pos);
      _lookP.copy(_pos).sub(_fwd);
      missile.lookAt(_lookP);
      missile.rotateZ(Math.sin(u * Math.PI * 1.5) * 0.14);

      const flicker = 0.90 + Math.sin(tSec * 60) * 0.15;
      jetFlame.scale.set(flicker, 0.95 + Math.sin(tSec * 72) * 0.18, flicker);

      // Fiery turbojet glow + dense turbulent exhaust contrail
      _tailPos.copy(_pos).addScaledVector(_fwd, -3.1);
      fx.showMuzzleFlash(_tailPos, _negFwd, 0.72, 0.85, false);
      fx.addSmokePuff(_tailPos, 1.25, 0.48, 0x9b9892);
      _wakePos.copy(_pos).addScaledVector(_fwd, -5.6);
      fx.addSmokePuff(_wakePos, 1.9, 0.34, 0x86837e);
      fx.emitSparks(_tailPos, _negFwd, (tNorm * 8) % 1, 10, 10, 0.25);

      // Tight cinematic starboard chase framing missile wings, tail fins & glowing turbojet!
      _camPos.copy(_pos).addScaledVector(_fwd, -3.9);
      _camPos.x += 1.65;
      _camPos.y += 0.82;
      camera.fov = lerp(52, 62, u);
      camera.updateProjectionMatrix();
      camera.position.copy(_camPos);
      _lookP.copy(_pos).addScaledVector(_fwd, 6.5);
      camera.lookAt(_lookP);
    } else {
      const impAge = clamp01((tNorm - hitT) / (1 - hitT));
      missile.visible = false;
      camera.fov = 46;
      camera.updateProjectionMatrix();
      camera.position.set(3.2, 4.4, -36.5);
      camera.lookAt(targetPos.x, targetPos.y + 1.8, targetPos.z);
      fx.showImpactExplosion(targetPos, impAge, 2.55);
    }
  }

  return {
    group,
    duration: 3.5,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, baseY, -4.0),
    orbitCamPos: new THREE.Vector3(3.8, baseY + 1.5, -8.2),
    fpsCamRest: {
      pos: new THREE.Vector3(1.65, baseY + 0.72, -0.4),
      lookAt: new THREE.Vector3(0, baseY - 0.3, -14),
      fov: 52
    },
    update
  };
}

registerUnit('crm', createCruiseMissileUnit);

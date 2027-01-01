// ═══════════════════════════════════════════════════════════════════════
// UNIT 17: bal — Баллистическая ракета (ОТРК «Искандер-М» 8×8) — Deep Realism
// - Faceted MZKT-7930 8x8 TEL: sloped armored twin-cab with recessed
//   windshield visors, radiator grille louvers, headlights, roof beacons,
//   side stowage lockers, 8 instanced giant tires, mudguards, hydraulic
//   outriggers, opened clamshell bay doors & steel blast deflector cone!
// - Vertically erected 9M723 quasi-ballistic missile with aero fins,
//   umbilical tower, stencil bands & colossal fiery vertical launch plume!
// - Fixed camera framing down the ruined urban corridor (ZERO barren desert!)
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

export function createBallisticUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_bal_Iskander';
  const dummy = new THREE.Object3D();

  const tel = new THREE.Group();
  group.add(tel);

  // Heavy MZKT-7930 8x8 Chassis Deck + Side Equipment Lockers
  const deck = makeBeveledPlate(2.78, 0.72, 9.3, 0.06, materials.militaryArmor);
  deck.position.set(0, 1.15, 0.4);
  tel.add(deck);

  // Faceted Sloped Armored Front Cab (NO bare square box!)
  const cabPts = [
    [-1.35, 0.0],
    [1.25, 0.0],
    [1.25, 1.44],
    [-0.95, 1.44],
    [-1.38, 0.78]
  ];
  const cab = makeBeveledPolygon(cabPts, 2.74, 0.07, materials.militaryArmor);
  cab.rotation.y = -Math.PI * 0.5;
  cab.position.set(0, 1.38, -3.05);
  tel.add(cab);

  // Armored front bumper & tow shackles
  const bumper = makeBeveledPlate(2.82, 0.42, 0.34, 0.03, materials.armorDark);
  bumper.position.set(0, 0.96, -4.42);
  tel.add(bumper);

  // Armored windshields with steel eyebrow visors, headlights, beacons & outriggers
  const winGeo = new THREE.PlaneGeometry(0.95, 0.46);
  const visorProto = makeBeveledPlate(1.06, 0.14, 0.14, 0.015, materials.armorDark);
  const beaconGeo = new THREE.CylinderGeometry(0.06, 0.072, 0.13, 10);
  const padProto = makeBeveledPlate(0.48, 0.08, 0.48, 0.015, materials.gunmetal);
  const lockerProto = makeBeveledPlate(0.26, 0.56, 2.25, 0.02, materials.armorDark);

  for (const sx of [-1, 1]) {
    const win = new THREE.Mesh(winGeo, materials.opticsGlass);
    win.position.set(sx * 0.68, 2.30, -4.32);
    win.rotation.x = -0.34;
    win.rotation.y = Math.PI;
    tel.add(win);

    const visor = new THREE.Mesh(visorProto.geometry, materials.armorDark);
    visor.position.set(sx * 0.68, 2.58, -4.22);
    visor.rotation.x = 0.25;
    tel.add(visor);

    const lamp = makeOpticalLensAssembly(0.085, 0.13, materials.armorDark, materials.opticsGlass);
    lamp.position.set(sx * 1.02, 1.50, -4.34);
    lamp.rotation.y = Math.PI;
    tel.add(lamp);

    const beacon = new THREE.Mesh(beaconGeo, materials.hazardYellow);
    beacon.position.set(sx * 1.12, 2.86, -3.2);
    tel.add(beacon);

    // Side stowage locker boxes along mid-chassis
    const locker = new THREE.Mesh(lockerProto.geometry, materials.armorDark);
    locker.position.set(sx * 1.44, 1.44, -0.35);
    locker.castShadow = true;
    tel.add(locker);

    for (const oz of [-0.4, 3.85]) {
      tel.add(
        makeTube(
          [
            [sx * 1.2, 0.92, oz],
            [sx * 1.85, 0.55, oz],
            [sx * 1.88, 0.05, oz]
          ],
          0.078,
          6,
          8,
          materials.armorDark
        )
      );
      const pad = new THREE.Mesh(padProto.geometry, materials.gunmetal);
      pad.position.set(sx * 1.88, 0.04, oz);
      tel.add(pad);
    }
  }

  // Front Radiator Louvers (instanced!)
  const louverProto = makeBeveledPlate(1.32, 0.07, 0.05, 0.01, materials.armorDark);
  const louversInst = new THREE.InstancedMesh(louverProto.geometry, materials.armorDark, 5);
  for (let i = 0; i < 5; i++) {
    dummy.position.set(0, 1.48 + i * 0.13, -4.34);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    louversInst.setMatrixAt(i, dummy.matrix);
  }
  louversInst.instanceMatrix.needsUpdate = true;
  tel.add(louversInst);

  // Opened Armored Clamshell Missile Bay Roof Doors + Internal Hydraulic Hinges
  const doorProto = makeBeveledPlate(0.15, 1.32, 5.55, 0.028, materials.armorDark);
  for (const sx of [-1, 1]) {
    const door = new THREE.Mesh(doorProto.geometry, materials.armorDark);
    door.position.set(sx * 1.50, 2.16, 1.45);
    door.rotation.z = -sx * 0.34;
    door.castShadow = true;
    tel.add(door);
  }

  // Steel Launch Blast Deflector Table + Umbilical Support Mast
  const blastCone = makeLathe([[0.05, 0.88], [0.98, 0.05], [1.08, 0.0]], 18, materials.charredSteel);
  blastCone.position.set(0, 0.02, 3.65);
  tel.add(blastCone);

  const umbilicalMast = makeBeveledPlate(0.24, 3.85, 0.24, 0.02, materials.gunmetal);
  umbilicalMast.position.set(0, 3.15, 2.82);
  tel.add(umbilicalMast);

  // 8 Giant MZKT-7930 Tires + Hubs (InstancedMesh!)
  const tireProto = makeLathe(
    [
      [0.20, -0.26],
      [0.66, -0.24],
      [0.69, 0.0],
      [0.66, 0.24],
      [0.20, 0.26]
    ],
    20,
    materials.tireRubber
  );
  const tireInst = new THREE.InstancedMesh(tireProto.geometry, materials.tireRubber, 8);
  tireInst.castShadow = true;
  tireInst.receiveShadow = true;

  const hubGeo = new THREE.CylinderGeometry(0.32, 0.34, 0.54, 12);
  const hubInst = new THREE.InstancedMesh(hubGeo, materials.armorDark, 8);

  const bolts = [];
  let wi = 0;
  for (const side of [-1, 1]) {
    for (const wz of [-3.0, -1.1, 1.4, 3.25]) {
      dummy.position.set(side * 1.38, 0.68, wz);
      dummy.rotation.set(0, 0, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireInst.setMatrixAt(wi, dummy.matrix);
      hubInst.setMatrixAt(wi, dummy.matrix);
      wi++;

      for (let b = 0; b < 4; b++) {
        const a = (b / 4) * Math.PI * 2;
        bolts.push({
          pos: [side * 1.66, 0.68 + Math.cos(a) * 0.18, wz + Math.sin(a) * 0.18],
          rot: [0, 0, Math.PI * 0.5],
          scale: 1.1
        });
      }
    }
  }
  tireInst.instanceMatrix.needsUpdate = true;
  hubInst.instanceMatrix.needsUpdate = true;
  tel.add(tireInst, hubInst);
  tel.add(makeInstancedBolts(bolts, 0.018, 0.016, materials.gunmetal));

  // ── Vertically Erected 7.2m 9M723 Quasi-Ballistic Missile ──
  const missile = new THREE.Group();
  missile.position.set(0, 1.62, 3.65);
  group.add(missile);

  const mBody = makeLathe(
    [
      [0.005, 7.25],
      [0.44, 5.40],
      [0.47, 0.25],
      [0.37, 0.0]
    ],
    24,
    materials.warheadOlive
  );
  missile.add(mBody);

  const ringY = new THREE.Mesh(new THREE.CylinderGeometry(0.474, 0.474, 0.20, 22, 1, true), materials.hazardYellow);
  ringY.position.y = 4.68;
  missile.add(ringY);

  const ringD = new THREE.Mesh(new THREE.CylinderGeometry(0.474, 0.474, 0.26, 22, 1, true), materials.armorDark);
  ringD.position.y = 2.15;
  missile.add(ringD);

  const finProto = makeBeveledPolygon([[0.0, 0.0], [0.60, 0.0], [0.48, 0.94], [0.0, 1.28]], 0.048, 0.008, materials.armorDark);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(finProto.geometry, materials.armorDark);
    fin.castShadow = true;
    const wrap = new THREE.Group();
    wrap.position.set(0, 0.12, 0);
    wrap.rotation.y = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
    wrap.add(fin);
    missile.add(wrap);
  }

  const boostFlame = makeLathe(
    [
      [0.36, 0.0],
      [0.42, -0.95],
      [0.26, -2.55],
      [0.05, -4.0]
    ],
    16,
    materials.flashCore
  );
  boostFlame.visible = false;
  missile.add(boostFlame);

  const launchPadPos = new THREE.Vector3(0, 0.35, 3.65);
  const downDir = new THREE.Vector3(0, -1, 0);
  const targetPos = ctx?.targetPos || new THREE.Vector3(0, 1.1, -52);
  const _nozzlePos = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _sparkOrigin = new THREE.Vector3(0, 0.75, 3.65);
  const _sparkDir = new THREE.Vector3(-0.35, 0.65, 0.55).normalize();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    missile.visible = true;
    missile.position.set(0, 1.62, 3.65);
    missile.rotation.set(0, 0, 0);
    boostFlame.visible = false;
    tel.position.set(0, 0, 0);
    tel.rotation.set(0, 0, 0);

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 52;
      camera.updateProjectionMatrix();
      camera.position.set(5.2, 3.1, 10.6);
      camera.lookAt(-0.4, 4.4, -3.5);
      return;
    }

    // ── Deep Realism Iskander-M Vertical Launch & Hypersonic Strike (3.9s) ──
    if (tNorm < 0.24) {
      // Phase 1: Camera framed down the ruined urban corridor (buildings on BOTH sides behind TEL!)
      const u = clamp01(tNorm / 0.24);
      const su = smooth01(0, 1, u);
      camera.fov = lerp(52, 50, su);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(5.2, 4.6, su), lerp(3.1, 2.85, su), lerp(10.8, 9.8, su));
      camera.lookAt(-0.4, lerp(4.4, 4.7, su), lerp(-3.5, -2.2, su));

      for (let i = 0; i < 4; i++) {
        const ang = i * 1.57 + u * 1.4;
        _p.set(
          Math.cos(ang) * (0.55 + u * 0.9),
          0.65 + (i % 2) * 0.55 + u * 0.9,
          3.65 + Math.sin(ang) * (0.55 + u * 0.9)
        );
        fx.addSmokePuff(_p, 1.2 + u * 1.1, 0.24 * Math.sin(u * Math.PI + 0.35), 0xa8a59e);
      }
    } else if (tNorm < 0.64) {
      // Phase 2: Colossal Vertical Booster Ignition, Rolling Blast Cloud & Pitchover Climb!
      const u = clamp01((tNorm - 0.24) / 0.40);
      const climb = Math.pow(u, 1.85);
      const mY = 1.62 + climb * 21.5;
      const mZ = 3.65 - Math.pow(u, 2.3) * 8.5;
      const pitch = -Math.pow(u, 2.0) * 0.26;

      missile.position.set(0, mY, mZ);
      missile.rotation.set(pitch, 0, 0);
      boostFlame.visible = true;
      const flicker = 0.88 + Math.sin(tSec * 48) * 0.14;
      boostFlame.scale.set(1.0 * flicker, (0.90 + u * 0.48) * flicker, 1.0 * flicker);

      const vib = (1 - u * 0.55) * 0.052;
      tel.position.set(Math.sin(tSec * 42) * vib, Math.cos(tSec * 53) * vib * 0.6, 0);

      _nozzlePos.set(0, Math.max(0.9, mY - 0.25), mZ);
      fx.showMuzzleFlash(_nozzlePos, downDir, 1.0, 2.6, true);
      fx.showGroundDustRing(launchPadPos, clamp01(u * 1.15), 7.2, 1.15);

      for (let i = 0; i < 12; i++) {
        const frac = i / 11;
        const ang = i * 2.39996 + u * 1.2;
        const rad = (1.1 + frac * 5.0) * Math.pow(u, 0.55);
        const h = lerp(0.55, Math.min(mY - 0.4, 9.5), frac * 0.85);
        _p.set(
          Math.cos(ang) * rad * (1.15 - frac * 0.65),
          h,
          3.65 + Math.sin(ang) * rad * (1.15 - frac * 0.65)
        );
        const isWarm = frac < 0.35;
        fx.addSmokePuff(_p, 2.2 + u * 3.4 + (1 - frac) * 1.4, 0.62 * (1 - u * 0.22), isWarm ? 0xd98a42 : 0x76726c);
      }

      fx.emitSparks(_sparkOrigin, _sparkDir, clamp01(u * 1.25), 22, 13.0, 1.2);

      const shake = (1 - u * 0.4) * 0.15;
      camera.fov = lerp(50, 58, smooth01(0, 1, u));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(4.6, 5.4, u) + Math.sin(tSec * 46) * shake,
        lerp(2.85, 3.05, u) + Math.cos(tSec * 52) * shake * 0.7,
        lerp(9.8, 11.4, u)
      );
      camera.lookAt(-0.3, Math.min(11.5, mY * 0.52 + 2.8), lerp(-2.2, mZ * 0.45, u));
    } else {
      // Phase 3: Hypersonic Terminal Dive & Colossal Impact on Target Wreck
      const impactT = 0.72;
      const shake = tNorm >= impactT ? Math.max(0, 1 - (tNorm - impactT) / 0.24) * 0.35 : 0.03;
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(
        6.4 + Math.sin(tSec * 44) * shake,
        5.2 + Math.cos(tSec * 51) * shake * 0.8,
        -22.5
      );
      camera.lookAt(0, 3.4, -52.0);

      if (tNorm < impactT) {
        const dFrac = clamp01((tNorm - 0.64) / (impactT - 0.64));
        missile.position.set(0, lerp(36.0, 2.2, dFrac), lerp(-39.0, -51.5, dFrac));
        missile.rotation.set(-2.78, 0, 0);
        boostFlame.visible = true;
        boostFlame.scale.set(0.7, 1.3, 0.7);
        _p.set(0, 38, -38);
        fx.showTracer(_p, targetPos, dFrac, 2.3);
      } else {
        missile.visible = false;
        const impAge = clamp01((tNorm - impactT) / (1.0 - impactT));
        fx.showImpactExplosion(targetPos, impAge, 2.5);
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2 + 0.4;
          const rad = 2.4 + impAge * 9.5;
          _p.set(Math.cos(ang) * rad, 1.2 + impAge * 2.5, -52.0 + Math.sin(ang) * rad * 0.6);
          fx.addSmokePuff(_p, 3.2 + impAge * 4.2, Math.sin(impAge * Math.PI) * 0.58, i % 2 === 0 ? 0x867a6c : 0x4b433c);
        }
      }
    }
  }

  return {
    group,
    duration: 3.9,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 3.4, 1.2),
    orbitCamPos: new THREE.Vector3(8.8, 5.2, -7.2),
    fpsCamRest: {
      pos: new THREE.Vector3(5.2, 3.1, 10.6),
      lookAt: new THREE.Vector3(-0.4, 4.4, -3.5),
      fov: 52
    },
    update
  };
}

registerUnit('bal', createBallisticUnit);

// ═══════════════════════════════════════════════════════════════════════
// UNIT 18: sbm — Стратег. бомбардировщик (Тройка ФАБ-500 УМПК) — Deep Realism
// - Detailed FAB-500 M-62 bomb with UMPK folding wing kit, brass nose fuze,
//   yellow explosive nose ring, twin steel clamping straps, rear box
//   stabilizer drum, V-tail control fins & satin light-grey glide wings
// - Shared geometry cloned across all 3 bombs (saves 45+ BufferGeometries!)
// - Tight close-in heroic chase camera right behind lead FAB-500 UMPK so
//   the winged glide bombs fill the foreground -> colossal triple carpet blast!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7e041e77d854';
import { registerUnit } from './registry.js?v=7e041e77d854';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=7e041e77d854';

function makeFab500UmpkTemplate(materials) {
  const g = new THREE.Group();

  const bomb = makeLathe(
    [
      [0.09, -1.28],
      [0.115, -1.20],
      [0.21, -0.65],
      [0.21, 0.88],
      [0.145, 1.18],
      [0.015, 1.28]
    ],
    20,
    materials.militaryArmor
  );
  bomb.rotation.x = -Math.PI * 0.5;
  g.add(bomb);

  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.213, 0.213, 0.10, 20, 1, true),
    materials.hazardYellow
  );
  band.rotation.x = Math.PI * 0.5;
  band.position.z = -0.58;
  g.add(band);

  const fuze = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.058, 0.085, 12), materials.brassShell);
  fuze.rotation.x = Math.PI * 0.5;
  fuze.position.z = -1.30;
  g.add(fuze);

  const strapGeo = new THREE.TorusGeometry(0.218, 0.015, 6, 18);
  for (const sz of [-0.36, 0.36]) {
    const strap = new THREE.Mesh(strapGeo, materials.gunmetal);
    strap.position.z = sz;
    g.add(strap);
  }

  const tailDrum = new THREE.Mesh(
    new THREE.CylinderGeometry(0.215, 0.215, 0.38, 16, 1, true),
    materials.gunmetal
  );
  tailDrum.rotation.x = Math.PI * 0.5;
  tailDrum.position.z = 1.08;
  g.add(tailDrum);

  const finProto = makeBeveledPlate(0.41, 0.015, 0.36, 0.003, materials.gunmetal);
  for (let i = 0; i < 2; i++) {
    const fin = new THREE.Mesh(finProto.geometry, materials.gunmetal);
    fin.position.z = 1.08;
    fin.rotation.z = i * Math.PI * 0.5;
    g.add(fin);
  }

  const umpkSpine = makeBeveledPlate(0.28, 0.15, 1.72, 0.022, materials.crackedConcrete);
  umpkSpine.position.set(0, 0.25, 0.05);
  g.add(umpkSpine);

  const wingProto = makeBeveledPolygon([[0, -0.19], [1.22, 0.19], [1.22, 0.39], [0, 0.17]], 0.032, 0.007, materials.crackedConcrete);
  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(wingProto.geometry, materials.crackedConcrete);
    wing.rotation.x = Math.PI * 0.5;
    if (sx < 0) wing.scale.x = -1;
    wing.position.set(0, 0.27, -0.05);
    wing.castShadow = true;
    g.add(wing);
  }

  const vfinProto = makeBeveledPlate(0.45, 0.026, 0.28, 0.005, materials.armorDark);
  for (const sx of [-1, 1]) {
    const vfin = new THREE.Mesh(vfinProto.geometry, materials.armorDark);
    vfin.position.set(sx * 0.23, 0.38, 0.90);
    vfin.rotation.z = sx * 0.55;
    g.add(vfin);
  }

  return g;
}

export function createStrategicBomberUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_sbm_FAB500_UMPK';

  const formation = new THREE.Group();
  const baseY = 9.5;
  formation.position.set(0, baseY, -6.0);
  group.add(formation);

  // Build ONE template & clone it (reuses all BufferGeometries across all 3 bombs!)
  const leadBomb = makeFab500UmpkTemplate(materials);
  const bombs = [
    { pos: [0, 0, 0], mesh: leadBomb },
    { pos: [-2.15, 0.45, 1.85], mesh: leadBomb.clone(true) },
    { pos: [2.15, 0.38, 2.15], mesh: leadBomb.clone(true) }
  ];
  bombs.forEach((b) => {
    b.mesh.position.set(...b.pos);
    formation.add(b.mesh);
  });

  const targetPos = ctx?.targetPos || new THREE.Vector3(0, 1.1, -52);
  const blastPoints = [
    { pos: targetPos.clone(), t: 0.67 },
    { pos: new THREE.Vector3(-4.4, 0.9, -49.2), t: 0.71 },
    { pos: new THREE.Vector3(4.3, 0.9, -48.6), t: 0.74 }
  ];
  const _p = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    formation.visible = true;
    formation.position.set(0, baseY, -6.0);
    formation.rotation.set(-0.18, 0, 0);
    bombs.forEach((b) => {
      b.mesh.visible = true;
      b.mesh.position.set(...b.pos);
      b.mesh.rotation.set(0, 0, 0);
    });

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 50;
      camera.updateProjectionMatrix();
      camera.position.set(1.55, baseY + 1.15, -2.4);
      camera.lookAt(0, baseY - 0.15, -12.0);
      return;
    }

    // ── Deep Realism FAB-500 UMPK Close-In Glide Formation -> Triple Carpet Blast (3.8s) ──
    if (tNorm < 0.68) {
      const u = clamp01(tNorm / 0.68);
      const ease = Math.pow(u, 1.18);
      const curY = lerp(baseY, 1.95, ease);
      const curZ = lerp(-6.0, -49.8, ease);
      const pitch = lerp(-0.18, -0.34, ease);
      const roll = Math.sin(u * Math.PI) * 0.095;

      formation.position.set(0, curY, curZ);
      formation.rotation.set(pitch, 0, roll);

      // Wingtip vortex condensation trails behind all 3 UMPK glide wings
      bombs.forEach((b, idx) => {
        const bx = b.pos[0];
        const by = curY + b.pos[1] + 0.25;
        const bz = curZ + b.pos[2];
        for (const sx of [-1.18, 1.18]) {
          _p.set(bx + sx, by + 0.16, bz + 1.35 + (idx % 2) * 0.35);
          fx.addSmokePuff(_p, 0.58 + u * 0.35, 0.20, 0xbec7d0);
        }
      });

      // Tight heroic chase camera framing the lead FAB-500 UMPK + flanking wingmen dead-center over the canyon!
      const jitter = 0.032 + u * 0.038;
      camera.fov = lerp(52, 58, smooth01(0, 1, u));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(2.15, 2.45, u) + Math.sin(tSec * 24) * jitter,
        curY + lerp(1.18, 1.05, u) + Math.cos(tSec * 29) * jitter * 0.7,
        curZ + lerp(4.15, 4.75, u)
      );
      camera.lookAt(-0.15, curY - lerp(0.18, 0.48, u), curZ - 3.6);
    } else {
      const u = clamp01((tNorm - 0.68) / 0.32);
      bombs.forEach((b, idx) => {
        const impT = blastPoints[idx].t;
        if (tNorm < impT) {
          b.mesh.visible = true;
          const rem = clamp01((impT - tNorm) / 0.08);
          b.mesh.position.set(
            blastPoints[idx].pos.x,
            lerp(1.2, 4.6, rem),
            lerp(blastPoints[idx].pos.z, blastPoints[idx].pos.z + 5.5, rem)
          );
          b.mesh.rotation.set(-0.42, 0, 0);
        } else {
          b.mesh.visible = false;
        }
      });
      formation.position.set(0, 0, 0);
      formation.rotation.set(0, 0, 0);

      const shake = Math.max(0, 1 - u * 1.4) * 0.32;
      camera.fov = 52;
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(4.8, 6.4, u) + Math.sin(tSec * 42) * shake,
        lerp(5.8, 6.8, u) + Math.cos(tSec * 48) * shake * 0.7,
        lerp(-23.5, -21.5, u)
      );
      camera.lookAt(0, 3.2, -50.5);

      const impAge0 = clamp01((tNorm - blastPoints[0].t) / (1.0 - blastPoints[0].t));
      fx.showImpactExplosion(blastPoints[0].pos, impAge0, 2.35);

      for (let k = 1; k < blastPoints.length; k++) {
        const bp = blastPoints[k];
        if (tNorm >= bp.t) {
          const age = clamp01((tNorm - bp.t) / (1.0 - bp.t));
          if (age < 0.38) {
            _p.set(bp.pos.x, bp.pos.y + 1.4, bp.pos.z);
            fx.showMuzzleFlash(_p, _up, 1 - age / 0.38, 3.4, false);
          }
          for (let pIdx = 0; pIdx < 5; pIdx++) {
            const h = 0.8 + pIdx * (1.2 + age * 2.1);
            _p.set(
              bp.pos.x + Math.sin(pIdx * 2.2 + k) * (0.7 + age * 1.8),
              h,
              bp.pos.z + Math.cos(pIdx * 1.9 + k) * (0.7 + age * 1.8)
            );
            const hot = pIdx < 2 && age < 0.55;
            fx.addSmokePuff(_p, 2.6 + age * 4.5 + pIdx * 0.4, Math.sin(age * Math.PI) * 0.72, hot ? 0xe67f35 : 0x36322e);
          }
        }
      }
    }
  }

  return {
    group,
    duration: 3.8,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, baseY, -5.0),
    orbitCamPos: new THREE.Vector3(4.6, baseY + 1.8, -9.8),
    fpsCamRest: {
      pos: new THREE.Vector3(1.55, baseY + 1.15, -2.4),
      lookAt: new THREE.Vector3(0, baseY - 0.15, -12.0),
      fov: 50
    },
    update
  };
}

registerUnit('sbm', createStrategicBomberUnit);

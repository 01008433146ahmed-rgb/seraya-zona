// ═══════════════════════════════════════════════════════════════════════
// UNIT 01: mor — 82-мм Миномёт 2Б14 «Поднос» — Deep Realism Overhaul
// - Stamped circular baseplate with 6 reinforcing ribs, bolts, carrying
//   handle & weighting sandbags firmly grounded on asphalt
// - 82mm smoothbore barrel with cooling fins, muzzle double-loading guard,
//   yellow aiming stripe, A-frame bipod with twin hydraulic recoil buffers,
//   traversing/elevating cranks & MPM-44M panoramic sight + spirit bubble
// - Open wooden mortar crate with 5 finned 82mm bombs (shared geometries!)
//   placed prominently in foreground beside position
// - Gunner/loader 3/4 flanking angle (eliminates black pit/wall clip!),
//   dense upward propellant plume + heavy baseplate dust shockwave ring!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7cae110824f7';
import { registerUnit } from './registry.js?v=7cae110824f7';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeTube,
  makeInstancedBolts,
  makeOpticalLensAssembly,
  makeMortarShell,
  createSandbagGeometry,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=7cae110824f7';

export function createMortarUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_mor_2B14';
  const dummy = new THREE.Object3D();

  // ── 1. Stamped Circular Baseplate (Опорная плита) + Ribs + Weighting Sandbags ──
  const baseplateGroup = new THREE.Group();
  baseplateGroup.position.set(0, 0.01, 0.44);

  const plateDish = makeLathe(
    [
      [0.01, 0.0],
      [0.36, 0.0],
      [0.37, 0.032],
      [0.32, 0.056],
      [0.14, 0.072],
      [0.104, 0.118],
      [0.074, 0.122],
      [0.068, 0.064],
      [0.01, 0.052]
    ],
    26,
    materials.militaryArmor
  );
  baseplateGroup.add(plateDish);

  const ribProto = makeBeveledPlate(0.22, 0.048, 0.022, 0.005, materials.armorDark);
  const ribsInst = new THREE.InstancedMesh(ribProto.geometry, materials.armorDark, 6);
  const boltPlacements = [];
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    dummy.position.set(Math.cos(ang) * 0.215, 0.049, Math.sin(ang) * 0.215);
    dummy.rotation.set(0, -ang, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    ribsInst.setMatrixAt(i, dummy.matrix);

    boltPlacements.push({ pos: [Math.cos(ang) * 0.30, 0.062, Math.sin(ang) * 0.30], scale: 1.0 });
    boltPlacements.push({ pos: [Math.cos(ang + 0.52) * 0.12, 0.105, Math.sin(ang + 0.52) * 0.12], scale: 0.85 });
  }
  ribsInst.instanceMatrix.needsUpdate = true;
  baseplateGroup.add(ribsInst);
  baseplateGroup.add(makeInstancedBolts(boltPlacements, 0.011, 0.014, materials.gunmetal));

  baseplateGroup.add(
    makeTube(
      [
        [-0.085, 0.052, 0.31],
        [-0.075, 0.088, 0.38],
        [0.075, 0.088, 0.38],
        [0.085, 0.052, 0.31]
      ],
      0.011,
      12,
      6,
      materials.gunmetal
    )
  );

  const bagGeo = createSandbagGeometry();
  for (const [bx, bz, ry] of [[-0.31, 0.22, 0.55], [0.31, 0.22, -0.58]]) {
    const bag = new THREE.Mesh(bagGeo, materials.sandbagBurlap);
    bag.scale.set(0.76, 0.78, 0.78);
    bag.position.set(bx, 0.085, bz);
    bag.rotation.set(0.08, ry, 0);
    bag.castShadow = true;
    bag.receiveShadow = true;
    baseplateGroup.add(bag);
  }
  group.add(baseplateGroup);

  // ── 2. Elevating Barrel Pivot + 82mm Smoothbore Tube + Muzzle Safety Claw ──
  const barrelPivot = new THREE.Group();
  barrelPivot.position.set(0, 0.09, 0.44);
  const baseElevRad = -0.56;
  barrelPivot.rotation.x = baseElevRad;
  group.add(barrelPivot);

  const recoilGroup = new THREE.Group();
  barrelPivot.add(recoilGroup);

  const barrelTube = makeLathe(
    [
      [0.004, 0.0],
      [0.049, 0.025],
      [0.058, 0.065],
      [0.058, 0.145],
      [0.052, 0.165],
      [0.050, 0.22],
      [0.056, 0.23],
      [0.050, 0.245],
      [0.056, 0.26],
      [0.049, 0.275],
      [0.048, 0.46],
      [0.045, 0.50],
      [0.045, 1.17],
      [0.055, 1.19],
      [0.055, 1.27],
      [0.041, 1.275],
      [0.040, 1.05]
    ],
    26,
    materials.gunmetal
  );
  recoilGroup.add(barrelTube);

  const muzzleCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.058, 0.034, 20), materials.armorDark);
  muzzleCollar.position.y = 1.225;
  recoilGroup.add(muzzleCollar);

  const muzzleLatch = makeBeveledPlate(0.038, 0.088, 0.044, 0.006, materials.armorDark);
  muzzleLatch.position.set(0, 1.245, -0.062);
  recoilGroup.add(muzzleLatch);

  const aimStripe = makeBeveledPlate(0.009, 0.52, 0.004, 0.001, materials.hazardYellow);
  aimStripe.position.set(0, 0.90, 0.047);
  recoilGroup.add(aimStripe);

  recoilGroup.add(
    makeTube(
      [
        [0.055, 0.18, 0.01],
        [0.105, 0.46, 0.04],
        [0.085, 0.74, 0.02],
        [0.052, 0.84, 0.0]
      ],
      0.011,
      14,
      6,
      materials.tacticalFabric
    )
  );

  // ── 3. High-Knee A-Frame Bipod + Hydraulic Buffers + Traversing Screw + MPM-44M Sight ──
  const bipodGroup = new THREE.Group();
  group.add(bipodGroup);

  const clampDist = 0.82;
  const clampY = 0.09 + Math.cos(-baseElevRad) * clampDist;
  const clampZ = 0.44 + Math.sin(baseElevRad) * clampDist;

  const yokeGroup = new THREE.Group();
  yokeGroup.position.set(0, clampY, clampZ);
  bipodGroup.add(yokeGroup);

  const clampRing = new THREE.Mesh(new THREE.TorusGeometry(0.054, 0.016, 10, 22), materials.militaryArmor);
  clampRing.rotation.x = Math.PI * 0.5 + baseElevRad;
  yokeGroup.add(clampRing);

  const clampEars = makeBeveledPlate(0.145, 0.042, 0.036, 0.006, materials.militaryArmor);
  clampEars.position.set(0, -0.045, -0.025);
  yokeGroup.add(clampEars);

  yokeGroup.add(
    makeInstancedBolts(
      [
        { pos: [-0.062, -0.045, -0.005], rot: [Math.PI * 0.5, 0, 0], scale: 0.9 },
        { pos: [0.062, -0.045, -0.005], rot: [Math.PI * 0.5, 0, 0], scale: 0.9 },
        { pos: [-0.062, -0.045, -0.045], rot: [Math.PI * 0.5, 0, 0], scale: 0.9 },
        { pos: [0.062, -0.045, -0.045], rot: [Math.PI * 0.5, 0, 0], scale: 0.9 }
      ],
      0.009,
      0.016,
      materials.gunmetal
    )
  );

  const shockProto = makeLathe([[0.021, -0.10], [0.024, -0.085], [0.024, 0.085], [0.021, 0.10]], 14, materials.gunmetal);
  for (const sx of [-0.058, 0.058]) {
    const shock = new THREE.Mesh(shockProto.geometry, materials.gunmetal);
    shock.rotation.x = Math.PI * 0.5 + baseElevRad;
    shock.position.set(sx, -0.075, -0.032);
    yokeGroup.add(shock);
  }

  const traverseTube = makeLathe([[0.022, -0.16], [0.027, -0.135], [0.027, 0.135], [0.022, 0.16]], 14, materials.militaryArmor);
  traverseTube.rotation.z = Math.PI * 0.5;
  traverseTube.position.set(0, -0.135, -0.055);
  yokeGroup.add(traverseTube);

  const travWheel = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.0085, 8, 16), materials.gunmetal);
  travWheel.rotation.y = Math.PI * 0.5;
  travWheel.position.set(0.185, -0.135, -0.055);
  yokeGroup.add(travWheel);

  const elevCol = makeLathe(
    [
      [0.028, 0.0],
      [0.034, 0.035],
      [0.034, 0.09],
      [0.026, 0.11],
      [0.026, 0.25],
      [0.032, 0.27]
    ],
    14,
    materials.militaryArmor
  );
  elevCol.position.set(0, -0.37, -0.08);
  elevCol.rotation.x = -0.08;
  yokeGroup.add(elevCol);

  const kneeHub = makeBeveledPlate(0.11, 0.075, 0.085, 0.012, materials.armorDark);
  kneeHub.position.set(0, -0.34, -0.085);
  yokeGroup.add(kneeHub);

  yokeGroup.add(
    makeTube(
      [
        [0.04, -0.22, -0.075],
        [0.11, -0.22, -0.075],
        [0.11, -0.16, -0.075],
        [0.17, -0.16, -0.075]
      ],
      0.008,
      10,
      6,
      materials.gunmetal
    )
  );

  // Tightly-mounted MPM-44M Optical Sight with brass micrometer drum & green spirit bubble
  yokeGroup.add(
    makeTube(
      [
        [-0.07, -0.11, -0.045],
        [-0.145, -0.11, -0.045],
        [-0.145, -0.045, -0.045]
      ],
      0.012,
      8,
      6,
      materials.armorDark
    )
  );
  const sightBody = makeBeveledPlate(0.055, 0.068, 0.055, 0.008, materials.armorDark);
  sightBody.position.set(-0.145, -0.045, -0.045);
  yokeGroup.add(sightBody);

  const mpmSight = makeOpticalLensAssembly(0.021, 0.11, materials.gunmetal, materials.opticsGlass);
  mpmSight.position.set(-0.145, -0.005, -0.015);
  mpmSight.rotation.y = Math.PI;
  yokeGroup.add(mpmSight);

  const sightDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.028, 14), materials.brassShell);
  sightDrum.rotation.z = Math.PI * 0.5;
  sightDrum.position.set(-0.18, -0.045, -0.045);
  yokeGroup.add(sightDrum);

  const spiritLevel = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.036, 8), materials.ledGreen);
  spiritLevel.rotation.z = Math.PI * 0.5;
  spiritLevel.position.set(-0.145, -0.078, -0.022);
  yokeGroup.add(spiritLevel);

  // Steep A-frame Bipod Legs + Spiked Ground Spades + Tension Chain
  const kneeWorld = new THREE.Vector3(0, clampY - 0.34, clampZ - 0.085);
  const collarGeo = new THREE.CylinderGeometry(0.029, 0.029, 0.075, 14);
  const spadeProto = makeBeveledPolygon(
    [
      [-0.06, 0],
      [0.06, 0],
      [0.042, 0.068],
      [-0.042, 0.068]
    ],
    0.115,
    0.01,
    materials.armorDark
  );

  for (const sx of [-1, 1]) {
    const legStart = kneeWorld.clone().add(new THREE.Vector3(sx * 0.04, -0.01, 0));
    const footPos = new THREE.Vector3(sx * 0.44, 0.025, -0.26);
    bipodGroup.add(makeTube([legStart, footPos], 0.021, 8, 10, materials.militaryArmor));

    const mid = legStart.clone().lerp(footPos, 0.45);
    const collar = new THREE.Mesh(collarGeo, materials.gunmetal);
    collar.position.copy(mid);
    collar.lookAt(footPos);
    collar.rotateX(Math.PI * 0.5);
    bipodGroup.add(collar);

    const spade = new THREE.Mesh(spadeProto.geometry, materials.armorDark);
    spade.position.set(footPos.x, 0.01, footPos.z);
    spade.castShadow = true;
    bipodGroup.add(spade);
  }

  bipodGroup.add(
    makeTube(
      [
        [-0.26, 0.21, -0.18],
        [0.0, 0.16, -0.20],
        [0.26, 0.21, -0.18]
      ],
      0.007,
      12,
      6,
      materials.gunmetal
    )
  );

  // ── 4. Open Wooden Mortar Ammo Crate with 5 Finned 82mm Bombs (Placed Visibly Left-Foreground!) ──
  const ammoCrateGroup = new THREE.Group();
  ammoCrateGroup.position.set(-0.76, 0, 0.22);
  ammoCrateGroup.rotation.y = 0.44;

  const crateBase = makeBeveledPlate(0.66, 0.035, 0.44, 0.006, materials.woodCrate);
  crateBase.position.y = 0.018;
  ammoCrateGroup.add(crateBase);

  const sideProto = makeBeveledPlate(0.66, 0.22, 0.03, 0.005, materials.woodCrate);
  for (const sz of [-0.205, 0.205]) {
    const side = new THREE.Mesh(sideProto.geometry, materials.woodCrate);
    side.position.set(0, 0.125, sz);
    side.castShadow = true;
    ammoCrateGroup.add(side);
  }
  const endProto = makeBeveledPlate(0.03, 0.22, 0.44, 0.005, materials.woodCrate);
  for (const sx of [-0.315, 0.315]) {
    const end = new THREE.Mesh(endProto.geometry, materials.woodCrate);
    end.position.set(sx, 0.125, 0);
    end.castShadow = true;
    ammoCrateGroup.add(end);
  }

  const openLid = makeBeveledPlate(0.68, 0.032, 0.45, 0.006, materials.woodCrate);
  openLid.position.set(0, 0.34, -0.34);
  openLid.rotation.x = -1.12;
  ammoCrateGroup.add(openLid);

  // Share a single prototype shell's geometries across the 6 spare shells (saves 60+ BufferGeometries!)
  const activeShell = makeMortarShell(materials, 1.02);
  group.add(activeShell);

  for (let i = 0; i < 5; i++) {
    const sh = activeShell.clone(true);
    sh.scale.setScalar(0.94);
    sh.rotation.set(0, Math.PI * 0.5, Math.PI * 0.5);
    sh.position.set(-0.22 + i * 0.11, 0.11, -0.17);
    ammoCrateGroup.add(sh);
  }
  const readyShell = activeShell.clone(true);
  readyShell.scale.setScalar(0.98);
  readyShell.position.set(0.42, 0.01, 0.12);
  readyShell.rotation.z = -0.10;
  ammoCrateGroup.add(readyShell);
  group.add(ammoCrateGroup);

  const _upY = new THREE.Vector3(0, 1, 0);
  const _tubeDir = new THREE.Vector3();
  const _muzzleWorld = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _pNext = new THREE.Vector3();
  const _velDir = new THREE.Vector3();
  const _lookP = new THREE.Vector3();
  const _impDust = new THREE.Vector3();

  function placeShellAlongBarrel(distAlongTube) {
    _tubeDir.set(0, 1, 0).applyEuler(barrelPivot.rotation).normalize();
    activeShell.position.copy(barrelPivot.position).addScaledVector(_tubeDir, distAlongTube);
    activeShell.quaternion.setFromUnitVectors(_upY, _tubeDir);
  }

  const targetPos = ctx.targetPos.clone();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    baseplateGroup.position.y = 0.01;
    recoilGroup.position.set(0, 0, 0);

    if (info.mode === 'orbit') {
      barrelPivot.rotation.x = baseElevRad;
      activeShell.visible = false;
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      const idleBreath = Math.sin(tSec * 2.1) * 0.008;
      barrelPivot.rotation.x = baseElevRad;
      activeShell.visible = true;
      placeShellAlongBarrel(1.31 + idleBreath);
      camera.fov = 48;
      camera.updateProjectionMatrix();
      camera.position.set(0.92, 1.08 + idleBreath * 0.5, 1.38);
      camera.lookAt(-0.08, 0.68, -0.45);
      return;
    }

    // ── Deep Realism 82mm 2B14 Mortar Firing Sequence (3.6s) ──
    const dialT = smooth01(0.0, 0.16, tNorm);
    const elev = lerp(-0.62, baseElevRad, dialT);
    barrelPivot.rotation.x = elev;

    _tubeDir.set(0, 1, 0).applyEuler(barrelPivot.rotation).normalize();
    _muzzleWorld.copy(barrelPivot.position).addScaledVector(_tubeDir, 1.28);

    // Baseplate slam recoil + shock absorption (t = 0.39..0.65)
    let shake = 0;
    if (tNorm >= 0.39 && tNorm < 0.65) {
      const rAge = (tNorm - 0.39) / 0.26;
      const recoil = Math.sin(clamp01(rAge * 3.5) * Math.PI) * Math.exp(-rAge * 4.2);
      recoilGroup.position.y = -recoil * 0.16;
      baseplateGroup.position.y = 0.01 - recoil * 0.042;
      shake = Math.exp(-rAge * 5.8) * 0.055;
    }

    // 82mm Shell Drop & High-Arc Ballistic Flight
    if (tNorm < 0.18) {
      activeShell.visible = true;
      placeShellAlongBarrel(1.33 - smooth01(0.08, 0.18, tNorm) * 0.05);
    } else if (tNorm < 0.38) {
      const dropF = clamp01((tNorm - 0.18) / 0.20);
      const dist = lerp(1.28, 0.18, dropF * dropF);
      activeShell.visible = dist > 0.35;
      placeShellAlongBarrel(dist);
    } else if (tNorm < 0.77) {
      const flyF = clamp01((tNorm - 0.39) / 0.38);
      _p.lerpVectors(_muzzleWorld, targetPos, flyF);
      _p.y += Math.sin(flyF * Math.PI) * 19.5;
      const nextF = Math.min(1, flyF + 0.02);
      _pNext.lerpVectors(_muzzleWorld, targetPos, nextF);
      _pNext.y += Math.sin(nextF * Math.PI) * 19.5;
      _velDir.copy(_pNext).sub(_p).normalize();

      activeShell.visible = true;
      activeShell.position.copy(_p);
      activeShell.quaternion.setFromUnitVectors(_upY, _velDir);

      if (flyF < 0.45) {
        fx.showTracer(_muzzleWorld, _p, 0.94, 0.90);
      }
    } else {
      activeShell.visible = false;
    }

    // Explosive Upward Propellant Plume + Dense Cordite Exhaust + Heavy Baseplate Dust Ring!
    if (tNorm >= 0.39 && tNorm < 0.54) {
      const fAge = (tNorm - 0.39) / 0.15;
      const flashInt = Math.pow(1 - fAge, 1.55);
      fx.showMuzzleFlash(_muzzleWorld, _tubeDir, flashInt, 1.15, false);
      fx.emitSparks(_muzzleWorld, _tubeDir, fAge, 20, 11, 0.55);
    }
    if (tNorm >= 0.39 && tNorm < 0.78) {
      const sAge = (tNorm - 0.39) / 0.39;
      fx.emitSmokeBurst(_muzzleWorld, _tubeDir, sAge, 14, 1.25, 1.75, 0x484b50);
      fx.showGroundDustRing(baseplateGroup.position, sAge, 4.4, 1.12);
    }

    if (tNorm >= 0.76) {
      const impAge = clamp01((tNorm - 0.76) / 0.24);
      fx.showImpactExplosion(targetPos, impAge, 1.92);
      _impDust.set(targetPos.x, 0.06, targetPos.z);
      fx.showGroundDustRing(_impDust, impAge, 6.6, 1.0);
    }

    const breathX = Math.sin(tSec * 2.1) * 0.005;
    const breathY = Math.cos(tSec * 2.8) * 0.004;
    const blastKick = tNorm >= 0.39 && tNorm < 0.60
      ? Math.sin(clamp01((tNorm - 0.39) * 24) * Math.PI) * Math.exp(-(tNorm - 0.39) * 16) * 0.085
      : 0;
    const sx = Math.sin(tNorm * 145) * shake + breathX;
    const sy = Math.cos(tNorm * 172) * shake + breathY;

    if (tNorm < 0.54) {
      // Heroic crew-loader 3/4 flanking camera: clearly showcases 2B14 tube, poised 82mm bomb,
      // A-frame bipod, MPM-44M sight, weighted baseplate, open crate of 82mm shells & ground dust ring!
      const recoilPull = smooth01(0.39, 0.48, tNorm) * 0.16 + blastKick;
      camera.fov = lerp(48, 53, smooth01(0.39, 0.47, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(0.92 + sx, 1.08 + sy + blastKick * 0.35, 1.44 + recoilPull);
      camera.lookAt(-0.10 + sx * 0.8, 0.72 + smooth01(0.39, 0.54, tNorm) * 0.65 + blastKick * 0.9, -0.55);
    } else if (tNorm < 0.72) {
      const panT = smooth01(0.54, 0.72, tNorm);
      camera.fov = lerp(52, 42, panT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(0.92, 0.18, panT), lerp(1.08, 1.65, panT), lerp(1.60, 0.45, panT));
      if (activeShell.visible) _lookP.copy(activeShell.position);
      else _lookP.set(0, 6, -32);
      _lookP.y = Math.max(2.0, _lookP.y * 0.75);
      camera.lookAt(_lookP);
    } else {
      const zT = smooth01(0.72, 0.82, tNorm);
      const impShake = tNorm >= 0.76 ? Math.exp(-(tNorm - 0.76) * 14) * 0.08 : 0;
      camera.fov = lerp(42, 26, zT);
      camera.updateProjectionMatrix();
      camera.position.set(
        0.18 + Math.sin(tNorm * 180) * impShake,
        lerp(1.65, 2.25, zT) + Math.cos(tNorm * 210) * impShake,
        lerp(0.45, -4.5, zT)
      );
      camera.lookAt(targetPos.x, targetPos.y + 1.8, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.6,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.22, 0.52, 0.12),
    orbitCamPos: new THREE.Vector3(1.82, 1.15, 1.58),
    fpsCamRest: {
      pos: new THREE.Vector3(0.92, 1.08, 1.44),
      lookAt: new THREE.Vector3(-0.10, 0.72, -0.55),
      fov: 48
    },
    update
  };
}

registerUnit('mor', createMortarUnit);

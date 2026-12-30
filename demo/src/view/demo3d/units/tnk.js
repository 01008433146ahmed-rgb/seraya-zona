// ═══════════════════════════════════════════════════════════════════════
// UNIT 03: tnk — Основной боевой танк (Т-90М / Т-72Б3) — Deep Realism Overhaul
// - Spaced Relikt / Kontakt-5 ERA modules with recessed dark shadow gaps
// - Twin 4-tube 81mm «Tucha» smoke grenade dischargers + armored brackets
// - Sosna-U thermal gunner sight, commander cupola + 12.7mm Kord RWS,
//   crosswind sensor mast, rear stowage bustle, braided glacis tow cables,
//   front mudguards, headlights with brush cages, engine deck louvers
// - 125mm 2A46M-5 cannon with thermal shroud clamps, bore evacuator, MRS post
// - Heroic 3/4 exterior flank framing -> violent barrel recoil + 46-ton
//   torsion-bar hull squat/rock + ground blast dust wave + dynamic flash light!
// - Shared geometries & InstancedMesh for low VRAM / geometry count.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=49d87ed6eef8';
import { registerUnit } from './registry.js?v=49d87ed6eef8';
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
} from '../scene/geomUtils.js?v=49d87ed6eef8';

export function createTankUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_tnk_MBT';

  const chassisGroup = new THREE.Group();
  group.add(chassisGroup);

  const dummy = new THREE.Object3D();

  // ── 1. Armored Sloped Hull + Lower Glacis + Front Mudguards + Tow Cables ──
  const hullPts = [
    [-3.22, 0.58],
    [-2.14, 1.18],
    [2.68, 1.22],
    [3.28, 0.94],
    [3.06, 0.42],
    [-2.88, 0.38]
  ];
  const hullBody = makeBeveledPolygon(hullPts, 2.38, 0.055, materials.militaryArmor);
  hullBody.rotation.y = -Math.PI * 0.5;
  chassisGroup.add(hullBody);

  // Upper glacis Relikt ERA bricks (instanced with recessed gaps + shadow backing plate)
  const glacisBacking = makeBeveledPlate(2.26, 0.08, 0.96, 0.012, materials.polymerBlack);
  glacisBacking.position.set(0, 0.91, -2.56);
  glacisBacking.rotation.x = 0.48;
  chassisGroup.add(glacisBacking);

  const glacisEraBase = makeBeveledPlate(0.28, 0.11, 0.42, 0.014, materials.armorDark);
  const glacisEraInst = new THREE.InstancedMesh(glacisEraBase.geometry, materials.armorDark, 14);
  glacisEraInst.castShadow = true;
  glacisEraInst.receiveShadow = true;
  let gIdx = 0;
  for (let row = 0; row < 2; row++) {
    for (let i = -3; i <= 3; i++) {
      dummy.position.set(i * 0.315, 0.99 - row * 0.16, -2.42 - row * 0.34);
      dummy.rotation.set(0.48, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      glacisEraInst.setMatrixAt(gIdx++, dummy.matrix);
    }
  }
  glacisEraInst.instanceMatrix.needsUpdate = true;
  chassisGroup.add(glacisEraInst);

  // Heavy V-shaped wave-breaker splash guard + front rubber mudflaps
  const splashGuard = makeBeveledPlate(2.34, 0.06, 0.12, 0.008, materials.armorDark);
  splashGuard.position.set(0, 1.09, -2.22);
  splashGuard.rotation.x = 0.45;
  chassisGroup.add(splashGuard);

  for (const sx of [-1, 1]) {
    const fender = makeBeveledPlate(0.62, 0.07, 0.68, 0.012, materials.armorDark);
    fender.position.set(sx * 1.40, 0.94, -2.92);
    fender.rotation.x = 0.24;
    chassisGroup.add(fender);

    const mudflap = makeBeveledPlate(0.58, 0.32, 0.045, 0.008, materials.tireRubber);
    mudflap.position.set(sx * 1.40, 0.72, -3.22);
    mudflap.rotation.x = -0.14;
    chassisGroup.add(mudflap);

    // Armored headlight + protective steel brush cage
    const lamp = makeOpticalLensAssembly(0.068, 0.13, materials.armorDark, materials.opticsGlass);
    lamp.position.set(sx * 1.24, 1.07, -2.84);
    lamp.rotation.y = Math.PI;
    chassisGroup.add(lamp);

    // Tow shackle clevis on lower glacis
    const shackle = makeBeveledPlate(0.11, 0.14, 0.18, 0.012, materials.gunmetal);
    shackle.position.set(sx * 0.96, 0.68, -3.14);
    chassisGroup.add(shackle);
  }

  // Twin steel braided tow cables looped across front glacis hooks
  const towCable = makeTube(
    [
      [-0.96, 0.69, -3.14],
      [-0.54, 0.76, -3.08],
      [0.0, 0.78, -3.05],
      [0.54, 0.76, -3.08],
      [0.96, 0.69, -3.14]
    ],
    0.028,
    18,
    8,
    materials.gunmetal
  );
  chassisGroup.add(towCable);

  // Rear engine deck radiator louvers & armored exhaust grille (shared geometry!)
  const louverProto = makeBeveledPlate(1.78, 0.04, 0.14, 0.007, materials.armorDark);
  const louversInst = new THREE.InstancedMesh(louverProto.geometry, materials.armorDark, 7);
  louversInst.castShadow = true;
  louversInst.receiveShadow = true;
  for (let r = 0; r < 7; r++) {
    dummy.position.set(0, 1.25, 1.28 + r * 0.21);
    dummy.rotation.set(-0.20, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    louversInst.setMatrixAt(r, dummy.matrix);
  }
  louversInst.instanceMatrix.needsUpdate = true;
  chassisGroup.add(louversInst);

  // Left-side armored diesel exhaust grille & heat-stained outlet
  const exhaustBox = makeBeveledPlate(0.16, 0.24, 0.88, 0.018, materials.charredSteel);
  exhaustBox.position.set(-1.32, 1.12, 1.95);
  chassisGroup.add(exhaustBox);

  // Side Skirts, Spaced Relikt ERA Modules (with visible gaps), Road Wheels & Tracks (Instanced!)
  const hullBolts = [];
  const sideEraProto = makeBeveledPlate(0.15, 0.42, 0.58, 0.018, materials.militaryArmor);
  const sideEraInst = new THREE.InstancedMesh(sideEraProto.geometry, materials.militaryArmor, 14);
  sideEraInst.castShadow = true;
  sideEraInst.receiveShadow = true;
  let seIdx = 0;

  const wheelProto = makeLathe(
    [
      [0.08, -0.26],
      [0.37, -0.24],
      [0.37, -0.10],
      [0.24, -0.06],
      [0.24, 0.06],
      [0.37, 0.10],
      [0.37, 0.24],
      [0.08, 0.26]
    ],
    18,
    materials.rubberTrack
  );
  const wheelInst = new THREE.InstancedMesh(wheelProto.geometry, materials.rubberTrack, 12);
  wheelInst.castShadow = true;
  wheelInst.receiveShadow = true;

  const hubGeo = new THREE.CylinderGeometry(0.17, 0.19, 0.56, 12);
  const hubInst = new THREE.InstancedMesh(hubGeo, materials.militaryArmor, 12);
  hubInst.castShadow = true;
  hubInst.receiveShadow = true;

  const sprocketGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.52, 14);
  const sprocketInst = new THREE.InstancedMesh(sprocketGeo, materials.gunmetal, 4);
  sprocketInst.castShadow = true;

  let wIdx = 0;
  let spIdx = 0;
  const skirtProto = makeBeveledPlate(0.11, 0.56, 6.08, 0.02, materials.armorDark);
  const rubberFlapProto = makeBeveledPlate(0.06, 0.26, 5.85, 0.01, materials.tireRubber);
  const trackTopProto = makeBeveledPlate(0.56, 0.10, 5.75, 0.016, materials.rubberTrack);
  const trackBotProto = makeBeveledPlate(0.56, 0.09, 5.15, 0.015, materials.rubberTrack);
  const drumProto = makeLathe(
    [
      [0.01, -0.44],
      [0.22, -0.43],
      [0.23, -0.15],
      [0.24, -0.13],
      [0.23, 0.13],
      [0.24, 0.15],
      [0.22, 0.43],
      [0.01, 0.44]
    ],
    16,
    materials.militaryArmor
  );

  for (const side of [-1, 1]) {
    const skirt = new THREE.Mesh(skirtProto.geometry, materials.armorDark);
    skirt.position.set(side * 1.60, 0.80, 0.02);
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    chassisGroup.add(skirt);

    // Flexible dark rubber lower dust skirt hanging beneath ERA modules
    const rubberFlap = new THREE.Mesh(rubberFlapProto.geometry, materials.tireRubber);
    rubberFlap.position.set(side * 1.65, 0.46, 0.04);
    rubberFlap.castShadow = true;
    chassisGroup.add(rubberFlap);

    for (let e = 0; e < 7; e++) {
      const ez = -2.18 + e * 0.68;
      dummy.position.set(side * 1.70, 0.89, ez);
      dummy.rotation.set(0, 0, side * 0.04);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      sideEraInst.setMatrixAt(seIdx++, dummy.matrix);

      hullBolts.push({ pos: [side * 1.78, 1.01, ez - 0.19], rot: [0, 0, Math.PI * 0.5], scale: 1.15 });
      hullBolts.push({ pos: [side * 1.78, 1.01, ez + 0.19], rot: [0, 0, Math.PI * 0.5], scale: 1.15 });
      hullBolts.push({ pos: [side * 1.78, 0.76, ez], rot: [0, 0, Math.PI * 0.5], scale: 1.15 });
    }

    const trackTop = new THREE.Mesh(trackTopProto.geometry, materials.rubberTrack);
    trackTop.position.set(side * 1.38, 0.88, 0.0);
    chassisGroup.add(trackTop);

    const trackBot = new THREE.Mesh(trackBotProto.geometry, materials.rubberTrack);
    trackBot.position.set(side * 1.38, 0.05, 0.05);
    chassisGroup.add(trackBot);

    for (let w = 0; w < 6; w++) {
      dummy.position.set(side * 1.36, 0.40, -2.18 + w * 0.88);
      dummy.rotation.set(0, 0, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      wheelInst.setMatrixAt(wIdx, dummy.matrix);
      hubInst.setMatrixAt(wIdx, dummy.matrix);
      wIdx++;
    }

    for (const [wz, wy] of [[-2.82, 0.64], [2.86, 0.66]]) {
      dummy.position.set(side * 1.36, wy, wz);
      dummy.rotation.set(0, 0, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      sprocketInst.setMatrixAt(spIdx++, dummy.matrix);
    }

    const drum = new THREE.Mesh(drumProto.geometry, materials.militaryArmor);
    drum.rotation.z = Math.PI * 0.5;
    drum.position.set(side * 0.68, 1.14, 3.26);
    drum.castShadow = true;
    chassisGroup.add(drum);
  }

  sideEraInst.instanceMatrix.needsUpdate = true;
  wheelInst.instanceMatrix.needsUpdate = true;
  hubInst.instanceMatrix.needsUpdate = true;
  sprocketInst.instanceMatrix.needsUpdate = true;
  chassisGroup.add(sideEraInst, wheelInst, hubInst, sprocketInst);
  chassisGroup.add(makeInstancedBolts(hullBolts, 0.017, 0.016, materials.gunmetal));

  // ── 2. Welded Angular Turret + Arrowhead Relikt ERA + Tucha Smoke Launchers + RWS ──
  const turretGroup = new THREE.Group();
  turretGroup.position.set(0, 1.24, -0.15);
  chassisGroup.add(turretGroup);

  const turretPts = [
    [-0.72, -1.26],
    [0.72, -1.26],
    [1.38, -0.34],
    [1.24, 0.94],
    [0.74, 1.50],
    [-0.74, 1.50],
    [-1.24, 0.94],
    [-1.38, -0.34]
  ];
  const turretHull = makeBeveledPolygon(turretPts, 0.70, 0.068, materials.militaryArmor);
  turretHull.rotation.x = Math.PI * 0.5;
  turretHull.position.y = 0.35;
  turretGroup.add(turretHull);

  // V-wedge Relikt ERA arrowhead cheek blocks (distinct gaps + steel backing ribs!)
  const cheekEraProto = makeBeveledPlate(0.45, 0.50, 0.24, 0.022, materials.armorDark);
  const cheekEraInst = new THREE.InstancedMesh(cheekEraProto.geometry, materials.armorDark, 6);
  cheekEraInst.castShadow = true;
  cheekEraInst.receiveShadow = true;

  // Roof Kontakt-5 ERA bricks protecting turret top
  const roofEraProto = makeBeveledPlate(0.32, 0.09, 0.44, 0.012, materials.armorDark);
  const roofEraInst = new THREE.InstancedMesh(roofEraProto.geometry, materials.armorDark, 6);
  roofEraInst.castShadow = true;

  // 81mm «Tucha» smoke grenade discharger tubes (4 per cheek = 8 total, instanced!)
  const tuchaProto = makeLathe(
    [
      [0.044, 0],
      [0.048, 0.28],
      [0.054, 0.30],
      [0.038, 0.31]
    ],
    12,
    materials.gunmetal
  );
  const tuchaInst = new THREE.InstancedMesh(tuchaProto.geometry, materials.gunmetal, 8);
  tuchaInst.castShadow = true;

  const turretBolts = [];
  let cIdx = 0;
  let rIdx = 0;
  let tIdx = 0;
  for (const side of [-1, 1]) {
    // Side turret cheek ERA stowage slats
    const cheekRail = makeBeveledPlate(0.14, 0.34, 1.18, 0.015, materials.armorDark);
    cheekRail.position.set(side * 1.38, 0.36, 0.36);
    cheekRail.rotation.y = -side * 0.08;
    turretGroup.add(cheekRail);

    for (let k = 0; k < 3; k++) {
      const cx = side * (0.58 + k * 0.37);
      const cz = -1.32 + k * 0.34;
      dummy.position.set(cx, 0.36, cz);
      dummy.rotation.set(-0.22, side * (0.54 + k * 0.14), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      cheekEraInst.setMatrixAt(cIdx++, dummy.matrix);

      // Roof ERA row behind front cheeks
      dummy.position.set(side * (0.30 + k * 0.34), 0.72, -0.78 + k * 0.20);
      dummy.rotation.set(0.05, side * 0.16, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      roofEraInst.setMatrixAt(rIdx++, dummy.matrix);

      turretBolts.push({ pos: [cx, 0.62, cz], scale: 1.1 });
    }

    // Armored bracket for Tucha smoke bank
    const tuchaBracket = makeBeveledPlate(0.18, 0.16, 0.48, 0.014, materials.armorDark);
    tuchaBracket.position.set(side * 1.36, 0.44, -0.22);
    turretGroup.add(tuchaBracket);

    for (let s = 0; s < 4; s++) {
      dummy.position.set(side * (1.36 + s * 0.035), 0.52 + (s % 2) * 0.09, -0.40 + s * 0.125);
      dummy.rotation.set(-Math.PI * 0.26, 0, -side * (0.14 + s * 0.08));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tuchaInst.setMatrixAt(tIdx++, dummy.matrix);
    }
  }
  cheekEraInst.instanceMatrix.needsUpdate = true;
  roofEraInst.instanceMatrix.needsUpdate = true;
  tuchaInst.instanceMatrix.needsUpdate = true;
  turretGroup.add(cheekEraInst, roofEraInst, tuchaInst);
  turretGroup.add(makeInstancedBolts(turretBolts, 0.016, 0.014, materials.gunmetal));

  // Rear Turret Bustle Stowage Box + Tubular Cage Rail
  const bustleBox = makeBeveledPlate(1.48, 0.46, 0.56, 0.025, materials.armorDark);
  bustleBox.position.set(0, 0.45, 1.72);
  turretGroup.add(bustleBox);

  const bustleRail = makeTube(
    [
      [-0.78, 0.72, 1.48],
      [-0.78, 0.72, 2.02],
      [0.78, 0.72, 2.02],
      [0.78, 0.72, 1.48]
    ],
    0.016,
    12,
    6,
    materials.gunmetal
  );
  turretGroup.add(bustleRail);

  // Twin flexible whip radio antennas + Crosswind meteorological sensor mast
  for (const [ax, az, h] of [[-0.88, 1.28, 2.25], [0.88, 1.28, 1.90]]) {
    turretGroup.add(
      makeTube(
        [
          [ax, 0.70, az],
          [ax - 0.05, 0.70 + h * 0.55, az + 0.09],
          [ax - 0.14, 0.70 + h, az + 0.28]
        ],
        0.011,
        10,
        6,
        materials.gunmetal
      )
    );
  }
  const metMast = makeLathe([[0.028, 0], [0.022, 0.56], [0.045, 0.60], [0.036, 0.68]], 12, materials.gunmetal);
  metMast.position.set(-0.22, 0.70, 1.32);
  turretGroup.add(metMast);

  // Commander Cupola + Panoramic PKP Sight + Roof-Mounted 12.7mm Kord RWS
  const cmdCupola = makeLathe([[0.36, 0], [0.38, 0.09], [0.34, 0.18], [0.01, 0.20]], 18, materials.militaryArmor);
  cmdCupola.position.set(0.56, 0.69, 0.24);
  turretGroup.add(cmdCupola);

  const rwsMount = makeBeveledPlate(0.28, 0.24, 0.34, 0.018, materials.armorDark);
  rwsMount.position.set(0.56, 0.96, 0.14);
  turretGroup.add(rwsMount);

  const rwsAmmoBox = makeBeveledPlate(0.14, 0.18, 0.28, 0.012, materials.militaryArmor);
  rwsAmmoBox.position.set(0.76, 0.96, 0.12);
  turretGroup.add(rwsAmmoBox);

  const kordBarrel = makeLathe(
    [
      [0.026, 0],
      [0.021, 0.88],
      [0.034, 0.92],
      [0.030, 1.04]
    ],
    12,
    materials.gunmetal
  );
  kordBarrel.rotation.x = -Math.PI * 0.5;
  kordBarrel.position.set(0.56, 1.00, -0.04);
  turretGroup.add(kordBarrel);

  // Gunner Hatch + Grab Bar + Sosna-U Thermal Gunner Sight with Armored Hood
  const gunnerHatch = makeLathe([[0.33, 0], [0.35, 0.08], [0.01, 0.10]], 18, materials.militaryArmor);
  gunnerHatch.position.set(-0.54, 0.69, 0.20);
  turretGroup.add(gunnerHatch);

  const sosnaBox = makeBeveledPlate(0.36, 0.30, 0.42, 0.022, materials.armorDark);
  sosnaBox.position.set(-0.56, 0.82, -0.58);
  turretGroup.add(sosnaBox);

  const sosnaLens = makeOpticalLensAssembly(0.085, 0.17, materials.gunmetal, materials.opticsGlass);
  sosnaLens.position.set(-0.56, 0.82, -0.70);
  sosnaLens.rotation.y = Math.PI;
  turretGroup.add(sosnaLens);

  // ── 3. Elevating Mantlet & Recoiling 125mm 2A46M-5 Cannon + Bore Evacuator + MRS ──
  const gunPivot = new THREE.Group();
  gunPivot.position.set(0, 0.37, -1.26);
  turretGroup.add(gunPivot);

  const mantlet = makeBeveledPlate(0.72, 0.46, 0.48, 0.045, materials.armorDark);
  gunPivot.add(mantlet);

  const barrelRecoil = new THREE.Group();
  gunPivot.add(barrelRecoil);

  const barrel125 = makeLathe(
    [
      [0.150, 0.0],
      [0.140, 0.95],
      [0.122, 1.02],
      [0.120, 2.22],
      [0.184, 2.38],
      [0.184, 3.16],
      [0.110, 3.30],
      [0.100, 5.18],
      [0.118, 5.24],
      [0.118, 5.44],
      [0.070, 5.46],
      [0.066, 4.92]
    ],
    24,
    materials.gunmetal
  );
  barrel125.rotation.x = -Math.PI * 0.5;
  barrelRecoil.add(barrel125);

  // Soot-darkened muzzle tip collar
  const muzzleSoot = new THREE.Mesh(new THREE.CylinderGeometry(0.120, 0.119, 0.28, 18), materials.charredSteel);
  muzzleSoot.rotation.x = Math.PI * 0.5;
  muzzleSoot.position.z = -5.32;
  barrelRecoil.add(muzzleSoot);

  // Shared torus thermal-shroud clamp rings + Muzzle Reference Sensor (MRS) post
  const clampGeo = new THREE.TorusGeometry(0.124, 0.014, 8, 18);
  const clampInst = new THREE.InstancedMesh(clampGeo, materials.armorDark, 4);
  [-0.98, -2.26, -3.22, -4.48].forEach((cz, idx) => {
    dummy.position.set(0, 0, cz);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    clampInst.setMatrixAt(idx, dummy.matrix);
  });
  clampInst.instanceMatrix.needsUpdate = true;
  barrelRecoil.add(clampInst);

  const mrsPost = makeBeveledPlate(0.036, 0.11, 0.048, 0.007, materials.gunmetal);
  mrsPost.position.set(0, 0.158, -5.28);
  barrelRecoil.add(mrsPost);

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3();
  const _fireDir = new THREE.Vector3(0, -0.01, -1).normalize();
  const _dustCenter = new THREE.Vector3();
  const _impactDust = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    barrelRecoil.position.z = 0;
    chassisGroup.rotation.x = 0;
    chassisGroup.rotation.z = 0;
    chassisGroup.position.y = 0;

    if (info.mode === 'orbit') {
      turretGroup.rotation.y = 0.24;
      gunPivot.rotation.x = 0.02;
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      turretGroup.rotation.y = 0;
      gunPivot.rotation.x = 0.015;
      camera.fov = 46;
      camera.updateProjectionMatrix();
      camera.position.set(-3.25, 2.38, 1.85);
      camera.lookAt(0.15, 1.48, -11.5);
      return;
    }

    // ── Deep Realism MBT Sequence (3.5s) ──
    // 0.00 - 0.41: Heroic 3/4 exterior flank angle showing full T-90M Relikt ERA,
    //              Tucha smoke tubes, Sosna-U sight, Kord RWS, tow cables & 125mm cannon slewing onto target!
    // 0.41 - 0.68: 125mm BLAST! Violent 0.48m recoil, heavy 46-ton hull squat/rock on torsion bars,
    //              asphalt shockwave dust wave around tracks, warm blast light across turret ERA & facades!
    // 0.68 - 1.00: Telephoto zoom downrange onto kinetic penetration fireball & debris plume!
    const slewT = smooth01(0.0, 0.34, tNorm);
    const slewOvershoot = Math.sin(slewT * Math.PI) * 0.010;
    turretGroup.rotation.y = lerp(0.18, 0.0, slewT) - slewOvershoot;
    gunPivot.rotation.x = lerp(0.055, 0.008, slewT);

    const fireT = 0.41;
    let camShake = 0;
    let recoilKickZ = 0;
    let recoilLiftY = 0;
    if (tNorm >= fireT) {
      const rAge = clamp01((tNorm - fireT) / 0.42);
      // Violent 125mm hydro-pneumatic barrel recoil (0.48m snap back + damped recovery)
      const recoil = Math.sin(clamp01(rAge * 5.2) * Math.PI) * Math.exp(-rAge * 4.0);
      barrelRecoil.position.z = recoil * 0.48;

      // 46-ton armored hull pitching back & visibly dipping/rocking on torsion-bar suspension!
      const pitchRock = Math.sin(rAge * Math.PI * 2.6) * Math.exp(-rAge * 3.4);
      const squat = Math.sin(clamp01(rAge * 3.8) * Math.PI) * Math.exp(-rAge * 4.0);
      chassisGroup.rotation.x = pitchRock * 0.068;
      chassisGroup.rotation.z = Math.sin(rAge * Math.PI * 4.0) * Math.exp(-rAge * 4.5) * 0.014;
      chassisGroup.position.y = -squat * 0.065 + Math.max(0, pitchRock) * 0.032;

      recoilKickZ = Math.sin(clamp01(rAge * 6.5) * Math.PI) * Math.exp(-rAge * 5.4) * 0.16;
      recoilLiftY = Math.sin(clamp01(rAge * 5.0) * Math.PI) * Math.exp(-rAge * 5.0) * 0.055;
      camShake = Math.exp(-rAge * 6.2) * 0.085;
    }

    _muzzlePos.set(0, 1.62 + chassisGroup.position.y, -6.82 + barrelRecoil.position.z);

    // 3-Phase 125mm Muzzle Flash + High-Velocity Sparks + Overpressure Asphalt Dust Shockwave
    if (tNorm >= fireT && tNorm < fireT + 0.18) {
      const fAge = (tNorm - fireT) / 0.18;
      const flashInt = Math.pow(1 - fAge, 1.28);
      fx.showMuzzleFlash(_muzzlePos, _fireDir, flashInt, 2.05, true);
      fx.emitSparks(_muzzlePos, _fireDir, fAge, 30, 18, 0.48);
    }
    if (tNorm >= fireT && tNorm < 0.88) {
      const sAge = clamp01((tNorm - fireT) / 0.47);
      fx.emitSmokeBurst(_muzzlePos, _fireDir, sAge, 14, 1.95, 2.35, 0x383a3e);
      // Expanding shockwave dust wave across asphalt beneath muzzle AND around hull tracks
      _dustCenter.set(0, 0.06, -5.2);
      fx.showGroundDustRing(_dustCenter, sAge, 9.2, 1.20);
      _dustCenter.set(0, 0.05, -0.6);
      fx.showGroundDustRing(_dustCenter, clamp01(sAge * 1.15), 5.6, 0.85);
    }
    if (tNorm >= fireT && tNorm < 0.68) {
      const trF = clamp01((tNorm - fireT) / 0.25);
      fx.showTracer(_muzzlePos, targetPos, trF, 1.75);
    }

    // Target Kinetic Penetration & Cook-Off Fireball (t = 0.72..1.00)
    if (tNorm >= 0.72) {
      const impAge = clamp01((tNorm - 0.72) / 0.28);
      fx.showImpactExplosion(targetPos, impAge, 2.15);
      _impactDust.set(targetPos.x, 0.06, targetPos.z);
      fx.showGroundDustRing(_impactDust, impAge, 6.6, 0.98);
    }

    if (tNorm < 0.66) {
      // Heroic 3/4 exterior combat camera along left flank: full ERA silhouette, Tucha, Sosna-U, Kord RWS & 125mm barrel!
      const idleHum = Math.sin(tSec * 26) * 0.0025;
      const dollyT = smooth01(0.0, 0.40, tNorm);
      const sx = Math.sin(tNorm * 210) * camShake;
      const sy = Math.cos(tNorm * 245) * camShake + recoilLiftY + idleHum;
      camera.fov = lerp(46, 51, smooth01(fireT, fireT + 0.08, tNorm)) - smooth01(fireT + 0.08, 0.65, tNorm) * 2.5;
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-3.85, -3.55, dollyT) + sx,
        lerp(2.42, 2.24, dollyT) + sy,
        lerp(3.25, 2.45, dollyT) + recoilKickZ
      );
      camera.lookAt(
        lerp(0.28, 0.12, dollyT) + sx * 1.4,
        lerp(1.38, 1.36, dollyT) + sy * 1.6,
        lerp(-5.6, -9.2, dollyT)
      );
    } else {
      // Phase 3: Snappy telephoto push downrange onto target explosion!
      const zT = smooth01(0.66, 0.76, tNorm);
      const impShake = tNorm >= 0.72 ? Math.exp(-(tNorm - 0.72) * 12) * 0.085 : 0;
      camera.fov = lerp(48, 24, zT);
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-3.55, -0.75, zT) + Math.sin(tNorm * 180) * impShake,
        lerp(2.24, 2.48, zT) + Math.cos(tNorm * 210) * impShake,
        lerp(2.45, -8.5, zT)
      );
      camera.lookAt(targetPos.x, targetPos.y + 1.55, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.5,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 1.15, -0.35),
    orbitCamPos: new THREE.Vector3(5.8, 2.95, -5.5),
    fpsCamRest: {
      pos: new THREE.Vector3(-3.25, 2.38, 1.85),
      lookAt: new THREE.Vector3(0.15, 1.48, -11.5),
      fov: 46
    },
    update
  };
}

registerUnit('tnk', createTankUnit);

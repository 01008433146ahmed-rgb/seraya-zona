// ═══════════════════════════════════════════════════════════════════════
// UNIT 06: mrl — РСЗО БМ-21 «Град» (6×6 Урал-4320) — Deep Realism Overhaul
// - Detailed Ural-4320 6x6 chassis: armored windshield shutters + wipers,
//   radiator grille slats, tow hooks, side fuel tanks, mudguards, spare
//   tire carrier, cab blast shield, hydraulic rams & rear stabilizer jacks
// - 40-tube 122mm honeycomb launcher pack (InstancedMesh) with open tube
//   rings, structural truss bands & panoramic sight
// - Heroic 3/4 exterior battery angle showing full truck + launcher pack,
//   massive rocket backblast + forward flame + heavy leaf-spring chassis
//   squat/sway + asphalt dust shockwave around the 6x6 wheels!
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

export function createMlrsUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_mrl_BM21';

  const truck = new THREE.Group();
  group.add(truck);
  const dummy = new THREE.Object3D();

  // ── 1. Heavy 6x6 Ural-4320 Steel Ladder Frame + Bumper + Tow Hooks + Outriggers ──
  const frame = makeBeveledPlate(1.06, 0.30, 6.95, 0.025, materials.armorDark);
  frame.position.set(0, 0.72, 0.05);
  truck.add(frame);

  const bumper = makeBeveledPlate(2.42, 0.36, 0.24, 0.022, materials.armorDark);
  bumper.position.set(0, 0.78, -3.48);
  truck.add(bumper);

  // Ural-4320 Long Nose Hood + Radiator Louvers (instanced) + Armored Headlights
  const hood = makeBeveledPlate(1.48, 0.94, 1.78, 0.055, materials.militaryArmor);
  hood.position.set(0, 1.48, -2.42);
  truck.add(hood);

  const slatProto = makeBeveledPlate(1.08, 0.055, 0.05, 0.008, materials.armorDark);
  const slatsInst = new THREE.InstancedMesh(slatProto.geometry, materials.armorDark, 6);
  for (let i = 0; i < 6; i++) {
    dummy.position.set(0, 1.18 + i * 0.11, -3.32);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    slatsInst.setMatrixAt(i, dummy.matrix);
  }
  slatsInst.instanceMatrix.needsUpdate = true;
  truck.add(slatsInst);

  const fenderProto = makeBeveledPlate(0.48, 0.14, 1.56, 0.022, materials.militaryArmor);
  const mirrorProto = makeBeveledPlate(0.05, 0.30, 0.17, 0.008, materials.armorDark);
  const jackFootProto = makeBeveledPlate(0.30, 0.065, 0.30, 0.012, materials.gunmetal);
  const fuelTankProto = makeBeveledPlate(0.44, 0.44, 1.05, 0.025, materials.armorDark);
  const mudFlapProto = makeBeveledPlate(0.54, 0.38, 0.04, 0.008, materials.tireRubber);

  for (const sx of [-1, 1]) {
    const fender = new THREE.Mesh(fenderProto.geometry, materials.militaryArmor);
    fender.position.set(sx * 0.98, 1.38, -2.35);
    fender.castShadow = true;
    truck.add(fender);

    // Side diesel tank / battery box beneath cab
    const fuelTank = new THREE.Mesh(fuelTankProto.geometry, materials.armorDark);
    fuelTank.position.set(sx * 0.86, 0.78, -0.35);
    fuelTank.castShadow = true;
    truck.add(fuelTank);

    // Rear mudflaps behind bogie axles
    const mudflap = new THREE.Mesh(mudFlapProto.geometry, materials.tireRubber);
    mudflap.position.set(sx * 1.08, 0.56, 3.26);
    truck.add(mudflap);

    const lamp = makeOpticalLensAssembly(0.075, 0.13, materials.armorDark, materials.opticsGlass);
    lamp.position.set(sx * 0.92, 1.24, -3.16);
    lamp.rotation.y = Math.PI;
    truck.add(lamp);

    truck.add(
      makeTube(
        [
          [sx * 1.10, 2.08, -1.25],
          [sx * 1.38, 2.08, -1.32],
          [sx * 1.38, 1.72, -1.32],
          [sx * 1.10, 1.72, -1.25]
        ],
        0.013,
        10,
        6,
        materials.gunmetal
      )
    );

    const mirror = new THREE.Mesh(mirrorProto.geometry, materials.armorDark);
    mirror.position.set(sx * 1.40, 1.90, -1.32);
    truck.add(mirror);

    // Heavy rear stabilizer outrigger jack planted firmly into asphalt
    truck.add(
      makeTube(
        [
          [sx * 0.65, 0.74, 3.24],
          [sx * 1.08, 0.46, 3.38],
          [sx * 1.12, 0.04, 3.40]
        ],
        0.048,
        8,
        8,
        materials.armorDark
      )
    );

    const jackFoot = new THREE.Mesh(jackFootProto.geometry, materials.gunmetal);
    jackFoot.position.set(sx * 1.12, 0.032, 3.40);
    truck.add(jackFoot);
  }

  // Sloped Ural Armored Cab + Folded Windshield Blast Shield + Roof Hatch + Whip Antenna
  const cabPts = [
    [-0.95, 0.0],
    [0.86, 0.0],
    [0.86, 1.50],
    [-0.58, 1.50],
    [-0.95, 0.78]
  ];
  const cab = makeBeveledPolygon(cabPts, 2.20, 0.055, materials.militaryArmor);
  cab.rotation.y = -Math.PI * 0.5;
  cab.position.set(0, 0.96, -0.78);
  truck.add(cab);

  // Exhaust stack rising vertically behind cab
  truck.add(
    makeTube(
      [
        [-0.96, 0.92, 0.14],
        [-1.08, 1.65, 0.18],
        [-1.08, 2.68, 0.18],
        [-1.18, 2.78, 0.22]
      ],
      0.045,
      10,
      8,
      materials.charredSteel
    )
  );

  const paneGeo = new THREE.PlaneGeometry(0.76, 0.48);
  for (const sx of [-0.46, 0.46]) {
    const pane = new THREE.Mesh(paneGeo, materials.opticsGlass);
    pane.position.set(sx, 2.02, -1.62);
    pane.rotation.x = -0.44;
    pane.rotation.y = Math.PI;
    truck.add(pane);
  }

  // Armored rocket-blast baffle shield behind cab roof
  const blastShield = makeBeveledPlate(2.14, 0.42, 0.06, 0.012, materials.armorDark);
  blastShield.position.set(0, 2.58, 0.05);
  blastShield.rotation.x = 0.22;
  truck.add(blastShield);

  truck.add(
    makeTube(
      [
        [-0.86, 2.46, -0.45],
        [-0.90, 3.45, -0.35],
        [-0.98, 4.45, -0.15]
      ],
      0.011,
      10,
      6,
      materials.gunmetal
    )
  );

  // 6 Large Ural Off-Road Tires + Spare Tire (Shared Lathe Geometry!)
  const tireProto = makeLathe(
    [
      [0.16, -0.22],
      [0.58, -0.20],
      [0.61, -0.10],
      [0.61, 0.10],
      [0.58, 0.20],
      [0.16, 0.22]
    ],
    20,
    materials.tireRubber
  );
  const tireInst = new THREE.InstancedMesh(tireProto.geometry, materials.tireRubber, 7);
  tireInst.castShadow = true;
  tireInst.receiveShadow = true;

  const hubGeo = new THREE.CylinderGeometry(0.28, 0.30, 0.46, 14);
  const hubInst = new THREE.InstancedMesh(hubGeo, materials.armorDark, 6);

  const wheelBolts = [];
  const wheelZs = [-2.28, 1.25, 2.65];
  let wi = 0;
  for (const side of [-1, 1]) {
    wheelZs.forEach((wz) => {
      dummy.position.set(side * 1.08, 0.60, wz);
      dummy.rotation.set(0, 0, Math.PI * 0.5);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tireInst.setMatrixAt(wi, dummy.matrix);
      hubInst.setMatrixAt(wi, dummy.matrix);
      wi++;

      for (let b = 0; b < 4; b++) {
        const a = (b / 4) * Math.PI * 2;
        wheelBolts.push({
          pos: [side * 1.32, 0.60 + Math.cos(a) * 0.16, wz + Math.sin(a) * 0.16],
          rot: [0, 0, Math.PI * 0.5],
          scale: 1.0
        });
      }
    });
  }
  // 7th instance = Spare tire behind cab
  dummy.position.set(-0.44, 1.56, 0.38);
  dummy.rotation.set(Math.PI * 0.5, 0, 0);
  dummy.scale.set(0.92, 0.92, 0.92);
  dummy.updateMatrix();
  tireInst.setMatrixAt(6, dummy.matrix);
  tireInst.instanceMatrix.needsUpdate = true;
  hubInst.instanceMatrix.needsUpdate = true;
  truck.add(tireInst, hubInst);
  truck.add(makeInstancedBolts(wheelBolts, 0.016, 0.015, materials.gunmetal));

  // Rear Turntable Pedestal + Twin Hydraulic Elevation Cylinders
  const pedestal = makeLathe([[0.74, 0], [0.70, 0.44], [0.60, 0.58]], 16, materials.armorDark);
  pedestal.position.set(0, 0.86, 1.88);
  truck.add(pedestal);

  // ── 2. Elevating 40-Tube 122mm Rocket Launcher Pod (4 Rows x 10 Tubes) ──
  const launcherYaw = new THREE.Group();
  launcherYaw.position.set(0, 1.52, 1.88);
  truck.add(launcherYaw);

  for (const sx of [-0.52, 0.52]) {
    launcherYaw.add(
      makeTube(
        [
          [sx, -0.05, -0.42],
          [sx, 0.78, -0.82]
        ],
        0.044,
        6,
        10,
        materials.gunmetal
      )
    );
  }

  const launcherPitch = new THREE.Group();
  launcherPitch.position.set(0, 0.48, 0);
  launcherPitch.rotation.x = 0.42;
  launcherYaw.add(launcherPitch);

  const bandProto = makeBeveledPlate(1.86, 0.84, 0.18, 0.022, materials.armorDark);
  for (const cz of [-1.25, -0.25, 0.78]) {
    const band = new THREE.Mesh(bandProto.geometry, materials.armorDark);
    band.position.set(0, 0.28, cz);
    band.castShadow = true;
    launcherPitch.add(band);
  }

  // Left-side artillery panoramic sight & elevating crank wheel
  const mrlSight = makeOpticalLensAssembly(0.036, 0.20, materials.gunmetal, materials.opticsGlass);
  mrlSight.position.set(-1.05, 0.18, -0.35);
  mrlSight.rotation.y = Math.PI;
  launcherPitch.add(mrlSight);

  const crankWheel = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.018, 8, 16), materials.gunmetal);
  crankWheel.rotation.y = Math.PI * 0.5;
  crankWheel.position.set(-1.06, -0.06, -0.02);
  launcherPitch.add(crankWheel);

  // 40 Individual 122mm Launch Tubes + 40 Rocket Noses (InstancedMesh)
  const tubeGeo = new THREE.CylinderGeometry(0.068, 0.068, 3.12, 12);
  tubeGeo.rotateX(Math.PI * 0.5);
  const tubesInst = new THREE.InstancedMesh(tubeGeo, materials.gunmetal, 40);
  tubesInst.castShadow = true;
  tubesInst.receiveShadow = true;

  const noseGeo = new THREE.ConeGeometry(0.056, 0.25, 10);
  noseGeo.rotateX(-Math.PI * 0.5);
  const nosesInst = new THREE.InstancedMesh(noseGeo, materials.warheadOlive, 40);

  let idx = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 10; c++) {
      const tx = -0.74 + c * 0.164;
      const ty = 0.02 + r * 0.168;
      dummy.position.set(tx, ty, -0.25);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      tubesInst.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(tx, ty, -1.86);
      dummy.updateMatrix();
      nosesInst.setMatrixAt(idx, dummy.matrix);
      idx++;
    }
  }
  tubesInst.instanceMatrix.needsUpdate = true;
  nosesInst.instanceMatrix.needsUpdate = true;
  launcherPitch.add(tubesInst, nosesInst);

  // Active flying 122mm 9M22U rockets (4 simultaneous salvo rockets sharing geometry!)
  const rocketBodyProto = makeLathe(
    [
      [0.002, 1.50],
      [0.058, 1.24],
      [0.060, 0.0],
      [0.044, -0.06]
    ],
    12,
    materials.warheadOlive
  );
  const plumeGeo = new THREE.ConeGeometry(0.13, 1.85, 10);
  const flyingRockets = [];
  for (let i = 0; i < 4; i++) {
    const rGroup = new THREE.Group();
    const rBody = new THREE.Mesh(rocketBodyProto.geometry, materials.warheadOlive);
    rBody.rotation.x = -Math.PI * 0.5;
    rGroup.add(rBody);
    const plume = new THREE.Mesh(plumeGeo, materials.flashCore);
    plume.rotation.x = Math.PI * 0.5;
    plume.position.z = 0.92;
    rGroup.add(plume);
    rGroup.visible = false;
    group.add(rGroup);
    flyingRockets.push(rGroup);
  }

  const targetPos = ctx.targetPos.clone();
  const _launchDir = new THREE.Vector3(0, Math.sin(0.44), -Math.cos(0.44)).normalize();
  const _rearDir = new THREE.Vector3(0, -Math.sin(0.44), Math.cos(0.44)).normalize();
  const _activeMuzzle = new THREE.Vector3();
  const _activeRear = new THREE.Vector3();
  const _startPos = new THREE.Vector3();
  const _endPos = new THREE.Vector3();
  const _pos = new THREE.Vector3();
  const _nextPos = new THREE.Vector3();
  const _smokePos = new THREE.Vector3();
  const _dustCenter = new THREE.Vector3(0, 0.06, 2.4);

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    truck.position.y = 0;
    truck.rotation.x = 0;
    truck.rotation.z = 0;
    flyingRockets.forEach((r) => (r.visible = false));

    if (info.mode === 'orbit') {
      launcherPitch.rotation.x = 0.42;
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      launcherPitch.rotation.x = 0.42;
      camera.fov = 50;
      camera.updateProjectionMatrix();
      camera.position.set(-4.35, 2.75, 4.35);
      camera.lookAt(0.25, 2.25, -8.5);
      return;
    }

    // ── Deep Realism BM-21 Grad Rippling 122mm Rocket Salvo (3.8s) ──
    const elevT = smooth01(0.0, 0.22, tNorm);
    launcherPitch.rotation.x = lerp(0.26, 0.44, elevT);

    const launchTimes = [0.25, 0.34, 0.43, 0.52];
    const tubeCols = [-0.62, 0.14, -0.24, 0.50];
    let peakBlast = 0;
    let rockForce = 0;
    _activeMuzzle.set(0, 2.75, 0.35);
    _activeRear.set(0, 1.55, 3.35);

    launchTimes.forEach((lt, idx) => {
      if (tNorm >= lt) {
        const flyF = clamp01((tNorm - lt) / 0.38);
        _startPos.set(tubeCols[idx], 2.78 + (idx % 2) * 0.24, 0.35);
        _endPos.set(targetPos.x + (idx - 1.5) * 2.6, targetPos.y, targetPos.z + (idx % 2) * 2.4);
        if (flyF < 1.0) {
          _pos.lerpVectors(_startPos, _endPos, flyF);
          _pos.y += Math.sin(flyF * Math.PI) * 14.5;
          const nextF = Math.min(1, flyF + 0.03);
          _nextPos.lerpVectors(_startPos, _endPos, nextF);
          _nextPos.y += Math.sin(nextF * Math.PI) * 14.5;
          const r = flyingRockets[idx];
          r.visible = true;
          r.position.copy(_pos);
          _smokePos.copy(_pos).sub(_nextPos).add(_pos);
          r.lookAt(_smokePos);

          // Multi-puff dense rocket contrail behind flying 122mm rocket
          _smokePos.set(_pos.x, _pos.y - 0.18, _pos.z + 1.35);
          fx.addSmokePuff(_smokePos, 1.35 + flyF * 2.1, (1 - flyF) * 0.58, 0x9b968e);
        }
        const bAge = (tNorm - lt) / 0.15;
        if (bAge < 1.0) {
          const bInt = Math.pow(1 - bAge, 1.4);
          rockForce += Math.sin(bAge * Math.PI * 2.4) * Math.exp(-bAge * 2.8) * 0.032;
          if (bInt > peakBlast) {
            peakBlast = bInt;
            _activeMuzzle.copy(_startPos);
            _activeRear.set(tubeCols[idx], 1.58, 3.32);
          }
        }
      }
    });

    // Dramatic leaf-spring cab & chassis suspension sway during salvo
    truck.rotation.x = rockForce;
    truck.rotation.z = Math.sin(tNorm * 85) * peakBlast * 0.018;
    truck.position.y = -peakBlast * 0.048;

    if (peakBlast > 0.02) {
      fx.showMuzzleFlash(_activeMuzzle, _launchDir, peakBlast, 1.75, false);
      fx.showBackblastFlash(_activeRear, _rearDir, peakBlast * 0.95, 1.65);
      fx.emitSparks(_activeMuzzle, _launchDir, 1 - peakBlast, 22, 16, 0.52);
    }

    if (tNorm >= 0.25 && tNorm < 0.88) {
      const sAge = clamp01((tNorm - 0.25) / 0.63);
      _smokePos.set(0, 1.75, 3.45);
      fx.emitSmokeBurst(_smokePos, _rearDir, sAge, 14, 2.4, 2.35, 0x4b4946);
      fx.showGroundDustRing(_dustCenter, sAge, 8.4, 1.12);
    }

    // Cascading area-of-effect salvo explosions at target (0.66..1.00)
    if (tNorm >= 0.66) {
      const impAge = clamp01((tNorm - 0.66) / 0.34);
      fx.showImpactExplosion(targetPos, impAge, 2.25);
    }

    if (tNorm < 0.64) {
      // Heroic 3/4 exterior battery angle framing the ENTIRE Ural-4320 6x6 + elevated 40-tube rocket pack!
      const dollyT = smooth01(0.0, 0.35, tNorm);
      const sh = peakBlast * 0.052;
      camera.fov = lerp(49, 54, smooth01(0.25, 0.45, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-4.95, -4.55, dollyT) + Math.sin(tNorm * 210) * sh,
        lerp(2.65, 2.48, dollyT) + Math.cos(tNorm * 190) * sh,
        lerp(5.25, 4.45, dollyT)
      );
      camera.lookAt(0.22, 2.15 + smooth01(0.25, 0.60, tNorm) * 1.9, -5.2);
    } else {
      const zT = smooth01(0.64, 0.76, tNorm);
      camera.fov = lerp(52, 27, zT);
      camera.updateProjectionMatrix();
      camera.position.set(lerp(-4.05, -0.8, zT), lerp(2.55, 3.5, zT), lerp(3.85, -7.2, zT));
      camera.lookAt(targetPos.x, targetPos.y + 2.0, targetPos.z);
    }
  }

  return {
    group,
    duration: 3.8,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 1.65, 0.2),
    orbitCamPos: new THREE.Vector3(6.4, 3.4, -5.8),
    fpsCamRest: {
      pos: new THREE.Vector3(-4.35, 2.75, 4.35),
      lookAt: new THREE.Vector3(0.25, 2.25, -8.5),
      fov: 50
    },
    update
  };
}

registerUnit('mrl', createMlrsUnit);

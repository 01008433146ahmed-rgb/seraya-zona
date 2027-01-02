// ═══════════════════════════════════════════════════════════════════════
// UNIT 19: usv — Безэкипажный катер (БЭК Magura / Sea Baby) — Deep Realism Overhaul
// - Faceted stealth wave-piercing hull with spray chines, carbon deck hatch,
//   flat white Starlink SATCOM terminal, mesh-radio dome, EO/IR mast turret,
//   prominent twin brass contact-detonator impact horns & stern waterjet!
// - Phase 1 (0.00..0.28): Low water-skimming exterior quarter chase showing
//   the full stealth USV blasting foam & rooster-tail wake down the canal!
// - Phase 2 (0.28..0.85): Onboard EO/IR mast cam over pitching bow & gleaming
//   brass horns racing at 84 km/h into the target -> 300kg detonation + cut!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=ee37263543a9';
import { registerUnit } from './registry.js?v=ee37263543a9';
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
} from '../scene/geomUtils.js?v=ee37263543a9';

export function createUsvUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_usv_Magura';

  const boat = new THREE.Group();
  boat.position.set(0, 0.14, 0.0);
  group.add(boat);

  const hullPlan = [
    [0.0, -2.85],
    [0.62, -1.35],
    [0.78, 0.35],
    [0.70, 2.58],
    [-0.70, 2.58],
    [-0.78, 0.35],
    [-0.62, -1.35]
  ];
  const mainHull = makeBeveledPolygon(hullPlan, 0.46, 0.06, materials.militaryArmor);
  mainHull.rotation.x = Math.PI * 0.5;
  mainHull.position.y = 0.22;
  boat.add(mainHull);

  // Raised stealth composite superstructure deck & armored access hatch
  const deck = makeBeveledPlate(0.98, 0.26, 2.90, 0.05, materials.carbonFiber);
  deck.position.set(0, 0.50, 0.15);
  boat.add(deck);

  const warheadHatch = makeBeveledPlate(0.68, 0.06, 0.96, 0.015, materials.armorDark);
  warheadHatch.position.set(0, 0.64, -0.78);
  boat.add(warheadHatch);

  // Tubular deck recovery rails + bolts
  const bolts = [];
  for (const sx of [-0.54, 0.54]) {
    boat.add(
      makeTube(
        [
          [sx, 0.44, -1.15],
          [sx, 0.60, -1.02],
          [sx, 0.60, 1.42],
          [sx, 0.44, 1.54]
        ],
        0.017,
        12,
        6,
        materials.gunmetal
      )
    );
    for (const bz of [-0.95, -0.35, 0.30, 0.95]) {
      bolts.push({ pos: [sx * 0.88, 0.645, bz], scale: 0.9 });
    }
  }
  boat.add(makeInstancedBolts(bolts, 0.015, 0.012, materials.gunmetal));

  // Flat Starlink SATCOM radome + Secondary Mesh-Radio Dome + Dual Antenna Whips + Nav LED
  const satDish = makeBeveledPlate(0.58, 0.055, 0.44, 0.014, materials.crackedConcrete);
  satDish.position.set(0, 0.69, 1.08);
  satDish.rotation.x = 0.08;
  boat.add(satDish);

  const backupDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
    materials.polymerBlack
  );
  backupDome.position.set(0, 0.63, 0.42);
  boat.add(backupDome);

  const navLed = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 10), materials.ledGreen);
  navLed.position.set(0, 1.04, -0.58);
  boat.add(navLed);

  // Forward Stabilized EO/IR Camera Mast + Dual Coated Lenses
  const mast = makeBeveledPlate(0.18, 0.40, 0.18, 0.022, materials.armorDark);
  mast.position.set(0, 0.80, -0.58);
  boat.add(mast);

  const eoCam = makeOpticalLensAssembly(0.070, 0.17, materials.gunmetal, materials.opticsGlass);
  eoCam.position.set(0, 0.92, -0.65);
  eoCam.rotation.y = Math.PI;
  boat.add(eoCam);

  // Prominent Twin Brass Contact-Detonator Impact Horns + Copper Trigger Wiring on Bow
  const hornProto = makeLathe([[0.028, 0], [0.022, 0.30], [0.038, 0.36], [0.010, 0.42]], 12, materials.brassShell);
  for (const sx of [-0.16, 0.16]) {
    const horn = new THREE.Mesh(hornProto.geometry, materials.brassShell);
    horn.rotation.x = -Math.PI * 0.5;
    horn.position.set(sx, 0.34, -2.42);
    horn.castShadow = true;
    boat.add(horn);
  }
  boat.add(
    makeTube(
      [
        [-0.16, 0.38, -2.35],
        [-0.08, 0.48, -1.95],
        [0.08, 0.48, -1.95],
        [0.16, 0.38, -2.35]
      ],
      0.010,
      10,
      6,
      materials.copperSpool
    )
  );

  // Stern Waterjet Propulsion Nozzle + Steering Deflector Bucket
  const waterjet = makeLathe([[0.16, 0], [0.14, 0.48], [0.095, 0.55]], 16, materials.gunmetal);
  waterjet.rotation.x = Math.PI * 0.5;
  waterjet.position.set(0, 0.16, 2.54);
  boat.add(waterjet);

  const targetPos = ctx?.targetPos || new THREE.Vector3(0, 1.1, -52);
  const _sprayPos = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    boat.visible = true;
    boat.position.set(0, 0.14, 0.0);
    boat.rotation.set(0, 0, 0);

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      const bob = info.mode === 'fps_idle' ? Math.sin(tSec * 2.4) * 0.024 : 0;
      boat.position.set(0, 0.14 + bob, 0.0);
      camera.fov = 52;
      camera.updateProjectionMatrix();
      camera.position.set(-2.35, 1.48 + bob, 2.15);
      camera.lookAt(0, 0.48, -8.5);
      return;
    }

    // ── Deep Realism USV High-Speed Canal Sprint (3.5s) ──
    const impactT = 0.85;
    const cutT = 0.89;

    if (tNorm < impactT) {
      const sprintU = clamp01((tNorm - 0.12) / (impactT - 0.12));
      const travel = Math.pow(sprintU, 1.32);
      const boatZ = lerp(0.0, -49.2, travel);
      const speedKmh = lerp(18, 86, smooth01(0, 1, clamp01(sprintU * 1.35)));
      const bowLift = lerp(0.012, 0.058, smooth01(0, 1, sprintU));
      const chop = Math.sin(tSec * 12.5) * (0.014 + sprintU * 0.028);
      const rollRad = Math.sin(tSec * 7.5) * (0.018 + sprintU * 0.032);
      const boatY = 0.14 + bowLift * 1.2 + chop;

      boat.position.set(0, boatY, boatZ);
      boat.rotation.set(bowLift + chop * 0.5, 0, rollRad);

      // Dense foaming bow V-wake spray & roaring stern waterjet rooster-tail
      const wakeIntensity = 0.28 + sprintU * 0.64;
      for (let i = 0; i < 6; i++) {
        const lag = 0.25 + i * 1.15;
        const spread = 0.72 + i * 0.30 * (0.5 + sprintU);
        for (const sx of [-1, 1]) {
          _sprayPos.set(sx * spread, 0.24 + (i % 2) * 0.14 + sprintU * 0.22, boatZ - 1.35 + lag);
          fx.addSmokePuff(_sprayPos, 0.78 + i * 0.32 * (0.6 + sprintU), wakeIntensity * (1 - i * 0.13) * 0.62, 0xb8cdd8);
        }
      }
      _sprayPos.set(0, 0.42 + sprintU * 0.40, boatZ + 3.05);
      fx.addSmokePuff(_sprayPos, 1.15 + sprintU * 1.45, wakeIntensity * 0.68, 0xc6d8e2);

      const distM = Math.max(1.5, Math.abs(-52.0 - (boatZ - 2.6)));

      if (tNorm < 0.28) {
        // Phase 1: Dramatic low exterior water-skimming chase angle showing full stealth USV, Starlink & bow horns!
        const pT = smooth01(0.0, 0.28, tNorm);
        camera.fov = 50;
        camera.updateProjectionMatrix();
        camera.position.set(lerp(-2.55, -2.10, pT), 1.32 + chop * 0.3, boatZ + lerp(3.45, 2.65, pT));
        camera.lookAt(0.10, 0.45, boatZ - 2.6);
      } else {
        // Phase 2: Onboard stabilized EO/IR mast cam cleanly AHEAD of lens bezel, skimming over bow & brass horns!
        camera.fov = lerp(64, 72, smooth01(0.28, 1.0, sprintU));
        camera.updateProjectionMatrix();
        camera.position.set(
          Math.sin(tSec * 19) * sprintU * 0.022,
          boatY + 0.94 + chop * 0.4,
          boatZ - 0.92
        );
        camera.lookAt(0, lerp(0.72, 1.02, sprintU), -52.0);

        const sprayStatic = tNorm > 0.72 ? lerp(0.04, 0.16, (tNorm - 0.72) / 0.13) : 0.03 + sprintU * 0.03;
        optic.render('fpv_fiber', {
          voltage: 24.4 - tNorm * 0.7,
          timerSec: tSec,
          pitchDeg: (bowLift + chop * 0.5) * 57.3,
          rollDeg: rollRad * 57.3,
          altM: 1.1 + bowLift,
          speedKmh,
          distM,
          staticLevel: sprayStatic,
          armed: true,
          seed: Math.floor(tNorm * 1000) + 19,
          batLabel: `PWR ${(24.4 - tNorm * 0.7).toFixed(1)}V [LI-ION]`,
          armLabel: sprintU > 0.05 ? 'WATERJET // FULL THRUST' : 'WATERJET // ENGAGING',
          linkLabel: 'SATCOM: 99% [STARLINK]',
          warheadLabel: 'WH: 300KG HE [ARMED]'
        });
      }
    } else {
      // Phase 3: Bow Contact Horn Detonation & Instant SATCOM Video Loss Static Cut!
      boat.visible = false;
      const impAge = clamp01((tNorm - impactT) / (1.0 - impactT));
      camera.fov = 74;
      camera.updateProjectionMatrix();
      camera.position.set(0, 1.25, -49.5);
      camera.lookAt(0, 1.2, -52.0);
      fx.showImpactExplosion(targetPos, impAge, 2.5);

      const staticLvl = tNorm >= cutT ? 0.96 : lerp(0.35, 0.92, (tNorm - impactT) / (cutT - impactT));
      optic.render('fpv_fiber', {
        voltage: 23.6,
        timerSec: tSec,
        pitchDeg: 4,
        rollDeg: 0,
        altM: 0.0,
        speedKmh: 86,
        distM: 0,
        staticLevel: staticLvl,
        armed: true,
        seed: Math.floor(tNorm * 1000) + 77,
        batLabel: 'PWR 23.6V [LI-ION]',
        armLabel: 'IMPACT // DETONATION',
        linkLabel: 'SATCOM: 0% [LINK LOST]',
        warheadLabel: 'WH: 300KG HE [DETONATED]'
      });
    }
  }

  return {
    group,
    duration: 3.5,
    positionPreset: 'naval',
    orbitTarget: new THREE.Vector3(0, 0.48, 0.0),
    orbitCamPos: new THREE.Vector3(3.6, 1.95, -4.4),
    fpsCamRest: {
      pos: new THREE.Vector3(-2.35, 1.48, 2.15),
      lookAt: new THREE.Vector3(0, 0.48, -8.5),
      fov: 52
    },
    update
  };
}

registerUnit('usv', createUsvUnit);

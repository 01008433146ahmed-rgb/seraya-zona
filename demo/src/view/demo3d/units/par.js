// ═══════════════════════════════════════════════════════════════════════
// UNIT 08: par — Десант (Снайпер СВД-С + ПСО-1М2 + ПБС) — Deep Realism Overhaul
// - Milled SVD-S receiver, animated bolt handle, 10-round mag + spare mag
//   on sandbags, tubular folding stock + cheek pad, PSO-1M2 4x24 scope with
//   dovetail mount, windage/elevation turrets, sunshade hood & rubber eyecup
// - Fluted 7.62mm barrel + ribbed PBS suppressor with tactical fabric wrap
// - Phase 1 & 2: Dramatic sniper over-scope/receiver framing showing full
//   SVD-S craftsmanship, suppressor flash, cycling bolt & flying brass!
// - Phase 3: Iconic PSO-1M2 4x24 illuminated chevron scope confirming hit!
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

export function createSniperUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_par_SVDS';

  const riflePivot = new THREE.Group();
  riflePivot.position.set(0.06, 1.15, -0.52);
  group.add(riflePivot);

  const rifle = new THREE.Group();
  riflePivot.add(rifle);

  // ── 1. Long Milled SVD-S Receiver + Animated Bolt Handle + Rivets ──
  const recPts = [
    [-0.17, -0.032],
    [0.16, -0.032],
    [0.16, 0.028],
    [0.12, 0.044],
    [-0.15, 0.044],
    [-0.17, 0.028]
  ];
  const receiver = makeBeveledPolygon(recPts, 0.034, 0.004, materials.gunmetal);
  receiver.rotation.y = Math.PI * 0.5;
  rifle.add(receiver);

  const boltCarrier = new THREE.Group();
  boltCarrier.add(
    makeTube(
      [
        [0.016, 0.012, -0.04],
        [0.044, 0.017, -0.038],
        [0.048, 0.023, -0.034]
      ],
      0.0058,
      8,
      6,
      materials.gunmetal
    )
  );
  rifle.add(boltCarrier);

  const rivets = [];
  for (const sx of [-0.018, 0.018]) {
    for (const rz of [-0.12, -0.04, 0.04, 0.11]) {
      rivets.push({ pos: [sx, -0.012, rz], rot: [0, 0, Math.PI * 0.5], scale: 0.55 });
    }
  }
  rifle.add(makeInstancedBolts(rivets, 0.004, 0.004, materials.gunmetal));

  // Ventilated Polymer Handguard + Gas Regulator
  const handguard = makeBeveledPlate(0.036, 0.052, 0.30, 0.007, materials.polymerBlack);
  handguard.position.set(0, 0.012, -0.32);
  rifle.add(handguard);

  // Fluted Precision 7.62mm Barrel + Ribbed Tactical Suppressor (PBS) with Heat Wrap
  const barrel = makeLathe(
    [
      [0.0115, 0.0],
      [0.0098, 0.52],
      [0.023, 0.535],
      [0.024, 0.78],
      [0.020, 0.79],
      [0.006, 0.796]
    ],
    20,
    materials.gunmetal
  );
  barrel.rotation.x = -Math.PI * 0.5;
  barrel.position.set(0, 0.014, -0.17);
  rifle.add(barrel);

  // Camo fabric mirage/heat-shield wrap around PBS suppressor + retaining straps
  const pbsWrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0255, 0.0255, 0.19, 14), materials.tacticalFabric);
  pbsWrap.rotation.x = Math.PI * 0.5;
  pbsWrap.position.set(0, 0.014, -0.82);
  rifle.add(pbsWrap);

  const strapGeo = new THREE.TorusGeometry(0.0265, 0.0028, 6, 14);
  for (const sz of [-0.75, -0.82, -0.89]) {
    const st = new THREE.Mesh(strapGeo, materials.polymerBlack);
    st.position.set(0, 0.014, sz);
    rifle.add(st);
  }

  // 10-round 7.62x54R steel box magazine + spare mag on parapet
  const mag = makeBeveledPlate(0.026, 0.118, 0.088, 0.004, materials.gunmetal);
  mag.position.set(0, -0.085, -0.085);
  mag.rotation.x = -0.12;
  rifle.add(mag);

  const spareMag = new THREE.Mesh(mag.geometry, materials.gunmetal);
  spareMag.position.set(-0.26, 0.90, -0.84);
  spareMag.rotation.set(Math.PI * 0.5, 0.45, 0);
  group.add(spareMag);

  // Pistol Grip & Iconic SVD-S Tubular Folding Stock + Cheek Pad + Sling
  const grip = makeBeveledPolygon(
    [
      [-0.018, 0],
      [0.018, 0],
      [0.042, -0.105],
      [0.006, -0.11]
    ],
    0.028,
    0.005,
    materials.polymerBlack
  );
  grip.rotation.y = Math.PI * 0.5;
  grip.position.set(0, -0.028, 0.105);
  rifle.add(grip);

  rifle.add(
    makeTube(
      [
        [0, 0.022, 0.16],
        [0, 0.022, 0.42],
        [0, -0.075, 0.42],
        [0, -0.022, 0.16]
      ],
      0.0085,
      16,
      8,
      materials.gunmetal
    )
  );

  const cheekPad = makeBeveledPlate(0.036, 0.034, 0.135, 0.008, materials.polymerBlack);
  cheekPad.position.set(0, 0.042, 0.295);
  rifle.add(cheekPad);

  rifle.add(
    makeTube(
      [
        [-0.018, -0.02, 0.36],
        [-0.068, -0.12, 0.05],
        [-0.045, -0.09, -0.25],
        [-0.018, 0.005, -0.44]
      ],
      0.0085,
      14,
      6,
      materials.tacticalFabric
    )
  );

  // ── 2. Authentic PSO-1M2 4x24 Scope (Dovetail Mount + Turrets + Eyecup + Coated Glass) ──
  rifle.add(
    makeTube(
      [
        [-0.019, 0.002, 0.02],
        [-0.034, 0.032, 0.02],
        [-0.018, 0.058, 0.02],
        [0.0, 0.064, 0.02]
      ],
      0.0075,
      12,
      8,
      materials.militaryArmor
    )
  );

  const psoScope = makeOpticalLensAssembly(0.022, 0.33, materials.militaryArmor, materials.opticsGlass);
  psoScope.position.set(0, 0.088, 0.14);
  psoScope.rotation.y = Math.PI;
  rifle.add(psoScope);

  const turretGeo = new THREE.CylinderGeometry(0.011, 0.012, 0.024, 12);
  const elevTurret = new THREE.Mesh(turretGeo, materials.gunmetal);
  elevTurret.position.set(0, 0.115, -0.01);
  rifle.add(elevTurret);

  const windTurret = new THREE.Mesh(turretGeo, materials.gunmetal);
  windTurret.rotation.z = Math.PI * 0.5;
  windTurret.position.set(0.027, 0.088, -0.01);
  rifle.add(windTurret);

  const eyecup = makeLathe(
    [
      [0.016, 0],
      [0.021, 0.045],
      [0.025, 0.072],
      [0.018, 0.075]
    ],
    14,
    materials.polymerBlack
  );
  eyecup.rotation.x = Math.PI * 0.5;
  eyecup.position.set(0, 0.088, 0.14);
  rifle.add(eyecup);

  // Folding bipod legs resting cleanly onto sandbags
  for (const sx of [-1, 1]) {
    rifle.add(
      makeTube(
        [
          [sx * 0.016, -0.015, -0.44],
          [sx * 0.11, -0.18, -0.48]
        ],
        0.0075,
        6,
        8,
        materials.gunmetal
      )
    );
  }

  // Camouflaged Sniper Sleeves & Gloved Hands
  rifle.add(
    makeTube(
      [
        [-0.24, -0.22, 0.06],
        [-0.12, -0.09, -0.14],
        [-0.028, -0.022, -0.30]
      ],
      0.040,
      10,
      8,
      materials.tacticalFabric
    )
  );
  rifle.add(
    makeTube(
      [
        [0.24, -0.22, 0.26],
        [0.11, -0.11, 0.16],
        [0.024, -0.058, 0.105]
      ],
      0.040,
      10,
      8,
      materials.tacticalFabric
    )
  );

  const targetPos = ctx.targetPos.clone();
  const _muzzlePos = new THREE.Vector3(0.06, 1.164, -1.50);
  const _ejectPos = new THREE.Vector3(0.095, 1.175, -0.56);
  const _fireDir = new THREE.Vector3(0, 0, -1);
  const _ejectDir = new THREE.Vector3(0.85, 0.54, 0.18).normalize();

  function update(tNorm, tSec, info, camera, fx, optic) {
    optic.clear();
    rifle.position.set(0, 0, 0);
    rifle.rotation.set(0, 0, 0);
    boltCarrier.position.z = 0;

    if (info.mode === 'orbit') return;

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      camera.fov = 44;
      camera.updateProjectionMatrix();
      camera.position.set(0.32, 1.31, -0.10);
      camera.lookAt(0.04, 1.18, -16);
      return;
    }

    // ── Deep Realism SVD-S Suppressed Sniper Shot (3.2s) ──
    // Phase 1 (0.00..0.36): Over-scope sniper cheek-weld showing PSO-1M2, turrets, PBS suppressor & bipod!
    // Phase 2 (0.36..0.64): Precision shot at t=0.365 -> suppressed flash, bolt cycle, spinning 7.62x54R brass, recoil kick!
    // Phase 3 (0.64..1.00): Cut into PSO-1M2 4x24 illuminated chevron reticle confirming downrange hit!
    const fireT = 0.365;
    let kick = 0;
    if (tNorm >= fireT) {
      const rAge = clamp01((tNorm - fireT) / 0.25);
      kick = Math.sin(clamp01(rAge * 3.8) * Math.PI) * Math.exp(-rAge * 4.2);
      rifle.position.z = kick * 0.052;
      rifle.rotation.x = kick * 0.062;
      boltCarrier.position.z = Math.sin(clamp01(rAge * 3.0) * Math.PI) * 0.080;

      const fAge = (tNorm - fireT) / 0.13;
      if (fAge < 1.0) {
        fx.showMuzzleFlash(_muzzlePos, _fireDir, Math.pow(1 - fAge, 1.55), 0.58, false);
        fx.emitSparks(_muzzlePos, _fireDir, fAge, 10, 11, 0.24);
      }
      const sAge = clamp01((tNorm - fireT) / 0.42);
      fx.emitSmokeBurst(_muzzlePos, _fireDir, sAge, 7, 0.72, 1.15, 0x54585e);
      fx.emitThinBarrelWisp?.(_muzzlePos, clamp01((tNorm - fireT) / 0.55));

      const trF = clamp01((tNorm - fireT) / 0.26);
      if (trF > 0 && trF < 1.0) fx.showTracer(_muzzlePos, targetPos, trF, 0.92);

      const shAge = (tNorm - fireT) / 0.32;
      if (shAge > 0 && shAge < 1.0) {
        fx.emitShellCasing(_ejectPos, _ejectDir, shAge);
      }
    }

    if (tNorm >= 0.66) {
      const impAge = clamp01((tNorm - 0.66) / 0.34);
      fx.showImpactExplosion(targetPos, impAge, 1.25);
    }

    if (tNorm < 0.64) {
      // Dramatic sniper cheek-weld / over-scope view showing PSO-1M2, turrets, PBS wrapped suppressor, bolt & brass!
      const settle = 1 - smooth01(0.0, 0.34, tNorm);
      const swayX = Math.sin(tNorm * 14) * 0.008 * settle;
      const swayY = Math.cos(tNorm * 11) * 0.006 * settle;
      const dollyT = smooth01(0.0, 0.35, tNorm);
      camera.fov = lerp(45, 42, dollyT);
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(0.34, 0.28, dollyT) + swayX + kick * 0.015,
        lerp(1.32, 1.30, dollyT) + swayY + kick * 0.025,
        lerp(-0.08, -0.16, dollyT) + kick * 0.038
      );
      camera.lookAt(0.04 + swayX * 2, 1.17 + kick * 0.25, -18);
    } else {
      // Phase 3: Iconic PSO-1M2 4x24 illuminated chevron scope confirming target hit!
      camera.fov = 18;
      camera.updateProjectionMatrix();
      camera.position.set(0.06, 1.24, -0.74);
      camera.lookAt(targetPos.x, targetPos.y + 0.5, targetPos.z);
      optic.render('sniper_pso', { alpha: 1.0, recoilKick: kick * 0.4 });
    }
  }

  return {
    group,
    duration: 3.2,
    positionPreset: 'infantry',
    orbitTarget: new THREE.Vector3(0.06, 1.15, -0.62),
    orbitCamPos: new THREE.Vector3(0.84, 1.40, -0.18),
    fpsCamRest: {
      pos: new THREE.Vector3(0.32, 1.31, -0.10),
      lookAt: new THREE.Vector3(0.04, 1.18, -16),
      fov: 44
    },
    update
  };
}

registerUnit('par', createSniperUnit);

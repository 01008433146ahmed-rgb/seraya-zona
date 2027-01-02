// ═══════════════════════════════════════════════════════════════════════
// UNIT 15: hel — Ударный вертолёт (Ка-52 «Аллигатор») — Deep Realism Overhaul
// - Full visible Ka-52 airframe in combat! Wingman attack-run chase framing
//   in prep & launch -> cuts to GOES-451 pilot HUD on missile tracking!
// - Dual coaxial spinning rotor motion-blur discs (getRotorBlurTexture),
//   armored twin-seat canopy with mullions, chin GOES-451 turret, twin
//   turboshaft nacelles + IR suppressors, stub wings with B8V20A S-8 pods,
//   12x instanced Vikhr ATGM tubes & 30mm 2A42 cannon + rotor downwash dust!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=ee37263543a9';
import { registerUnit } from './registry.js?v=ee37263543a9';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeLathe,
  makeTube,
  makeOpticalLensAssembly,
  clamp01,
  smooth01,
  lerp
} from '../scene/geomUtils.js?v=ee37263543a9';
import { getRotorBlurTexture } from '../scene/smokeSystem.js?v=ee37263543a9';

export function createHeliUnit(materials, ctx) {
  const group = new THREE.Group();
  group.name = 'Unit_hel_Ka52';

  const heli = new THREE.Group();
  const hoverY = 5.2;
  heli.position.set(0, hoverY, 1.5);
  group.add(heli);
  const dummy = new THREE.Object3D();

  // ── 1. Faceted Armored Ka-52 Alligator Fuselage + Radome Nose ──
  const fusePts = [
    [-4.3, -0.14],
    [-2.8, 0.56],
    [-1.2, 0.94],
    [1.6, 0.98],
    [3.8, 0.44],
    [6.6, 0.34],
    [6.6, -0.06],
    [2.4, -0.54],
    [-2.4, -0.58],
    [-4.1, -0.32]
  ];
  const fuselage = makeBeveledPolygon(fusePts, 1.58, 0.14, materials.militaryArmor);
  fuselage.rotation.y = -Math.PI * 0.5;
  heli.add(fuselage);

  // Armored Tinted Side-by-Side Canopy + Structural Frame Mullions
  const canopy = makeBeveledPlate(1.40, 0.58, 1.98, 0.08, materials.opticsGlass);
  canopy.position.set(0, 0.48, -2.05);
  canopy.rotation.x = 0.24;
  heli.add(canopy);

  const mullionProto = makeBeveledPlate(0.058, 0.64, 0.065, 0.01, materials.polymerBlack);
  for (const sx of [-0.66, 0, 0.66]) {
    const mullion = new THREE.Mesh(mullionProto.geometry, materials.polymerBlack);
    mullion.position.set(sx, 0.56, -2.65);
    mullion.rotation.x = -0.72;
    heli.add(mullion);
  }

  // Twin Turboshaft Nacelles, IR Exhaust Suppressors, Pitots & Landing Gear (shared geos!)
  const nacelleProto = makeLathe([[0.18, -1.2], [0.29, -0.95], [0.29, 0.95], [0.21, 1.15]], 14, materials.armorDark);
  const exhaustProto = makeLathe([[0.16, 0], [0.19, 0.44], [0.14, 0.46]], 12, materials.charredSteel);
  const wheelGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.16, 12);

  for (const sx of [-1, 1]) {
    const nacelle = new THREE.Mesh(nacelleProto.geometry, materials.armorDark);
    nacelle.rotation.x = Math.PI * 0.5;
    nacelle.position.set(sx * 0.96, 0.58, 0.42);
    nacelle.castShadow = true;
    heli.add(nacelle);

    const exhaust = new THREE.Mesh(exhaustProto.geometry, materials.charredSteel);
    exhaust.rotation.z = -sx * Math.PI * 0.35;
    exhaust.position.set(sx * 1.16, 0.56, 1.35);
    heli.add(exhaust);

    heli.add(makeTube([[sx * 0.48, -0.08, -3.9], [sx * 0.58, -0.05, -4.60]], 0.016, 6, 6, materials.gunmetal));

    const wheel = new THREE.Mesh(wheelGeo, materials.tireRubber);
    wheel.rotation.z = Math.PI * 0.5;
    wheel.position.set(sx * 0.78, -0.78, -0.65);
    heli.add(wheel);
  }

  // Chin GOES-451 Optical/Thermal Turret Ball + Vitebsk IRCM jammer spheres
  const chinBall = new THREE.Mesh(new THREE.SphereGeometry(0.29, 16, 12), materials.armorDark);
  chinBall.position.set(0, -0.48, -3.58);
  heli.add(chinBall);

  const chinLens = makeOpticalLensAssembly(0.115, 0.17, materials.gunmetal, materials.opticsGlass);
  chinLens.position.set(0, -0.48, -3.76);
  chinLens.rotation.y = Math.PI;
  heli.add(chinLens);

  // Swept Vertical Tail Fin + Horizontal Stabilizer + Twin Endplates
  const tailFin = makeBeveledPolygon([[0, 0], [1.18, 0], [1.78, 1.98], [0.84, 1.98]], 0.14, 0.03, materials.militaryArmor);
  tailFin.rotation.y = -Math.PI * 0.5;
  tailFin.position.set(0, 0.15, 5.4);
  heli.add(tailFin);

  const hStab = makeBeveledPlate(2.90, 0.11, 0.74, 0.02, materials.armorDark);
  hStab.position.set(0, 0.28, 5.6);
  heli.add(hStab);

  // Coaxial Rotor Mast + Swashplates + Counter-Rotating 3-Blade Rotors + Spinning Motion-Blur Discs!
  const mast = makeLathe([[0.18, 0], [0.14, 1.48], [0.11, 1.58]], 14, materials.gunmetal);
  mast.position.set(0, 0.92, -0.35);
  heli.add(mast);

  const swashGeo = new THREE.TorusGeometry(0.26, 0.04, 8, 16);
  for (const sy of [1.45, 2.20]) {
    const swash = new THREE.Mesh(swashGeo, materials.gunmetal);
    swash.rotation.x = Math.PI * 0.5;
    swash.position.set(0, sy, -0.35);
    heli.add(swash);
  }

  const rotorBlurTex = getRotorBlurTexture(256);
  const rotorDiscMat = new THREE.MeshBasicMaterial({
    map: rotorBlurTex,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const rotorDiscGeo = new THREE.CircleGeometry(4.85, 28);
  rotorDiscGeo.rotateX(-Math.PI * 0.5);

  const bladeProto = makeBeveledPlate(4.65, 0.038, 0.34, 0.008, materials.carbonFiber);
  const rotorLower = new THREE.Group();
  rotorLower.position.set(0, 1.58, -0.35);
  const rotorUpper = new THREE.Group();
  rotorUpper.position.set(0, 2.32, -0.35);

  [rotorLower, rotorUpper].forEach((rGrp) => {
    const blurDisc = new THREE.Mesh(rotorDiscGeo, rotorDiscMat);
    blurDisc.renderOrder = 8;
    rGrp.add(blurDisc);

    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(bladeProto.geometry, materials.carbonFiber);
      blade.position.x = 2.45;
      const wrap = new THREE.Group();
      wrap.rotation.y = (b / 3) * Math.PI * 2;
      wrap.add(blade);
      rGrp.add(wrap);
    }
    heli.add(rGrp);
  });

  // Stub Wings + B8V20A S-8 Rocket Pods + 12x Instanced Vikhr ATGM Tubes + 30mm 2A42 Cannon
  const wingProto = makeBeveledPlate(2.50, 0.16, 1.18, 0.03, materials.militaryArmor);
  const podProto = makeLathe([[0.06, -0.96], [0.25, -0.78], [0.26, 0.72], [0.18, 0.86]], 16, materials.gunmetal);
  const vikhrGeo = new THREE.CylinderGeometry(0.056, 0.056, 1.88, 10);
  vikhrGeo.rotateX(Math.PI * 0.5);
  const vikhrInst = new THREE.InstancedMesh(vikhrGeo, materials.warheadOlive, 12);
  let vIdx = 0;

  for (const sx of [-1, 1]) {
    const wing = new THREE.Mesh(wingProto.geometry, materials.militaryArmor);
    wing.position.set(sx * 1.90, -0.04, -0.25);
    wing.rotation.z = -sx * 0.08;
    wing.castShadow = true;
    heli.add(wing);

    const pod = new THREE.Mesh(podProto.geometry, materials.gunmetal);
    pod.rotation.x = Math.PI * 0.5;
    pod.position.set(sx * 1.66, -0.35, -0.32);
    pod.castShadow = true;
    heli.add(pod);

    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        dummy.position.set(sx * (2.40 + c * 0.13), -0.29 - r * 0.13, -0.32);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        vikhrInst.setMatrixAt(vIdx++, dummy.matrix);
      }
    }
  }
  vikhrInst.instanceMatrix.needsUpdate = true;
  heli.add(vikhrInst);

  const cannon = makeLathe([[0.052, 0], [0.036, 2.40], [0.058, 2.54]], 14, materials.gunmetal);
  cannon.rotation.x = -Math.PI * 0.5;
  cannon.position.set(0.94, -0.28, -0.98);
  heli.add(cannon);

  // 2 Flying Vikhr / S-8 Salvo Missiles (shared geometry!)
  const missileBodyProto = makeLathe([[0.002, 1.32], [0.058, 1.08], [0.060, 0]], 12, materials.warheadOlive);
  const missilePlumeGeo = new THREE.ConeGeometry(0.11, 1.35, 10);
  const salvoMissiles = [];
  for (let i = 0; i < 2; i++) {
    const sm = new THREE.Group();
    const sb = new THREE.Mesh(missileBodyProto.geometry, materials.warheadOlive);
    sb.rotation.x = -Math.PI * 0.5;
    sm.add(sb);
    const sf = new THREE.Mesh(missilePlumeGeo, materials.flashCore);
    sf.rotation.x = Math.PI * 0.5;
    sf.position.z = 0.72;
    sm.add(sf);
    sm.visible = false;
    group.add(sm);
    salvoMissiles.push(sm);
  }

  const targetPos = ctx.targetPos.clone();
  const _fireDir = new THREE.Vector3();
  const _startP = new THREE.Vector3();
  const _p = new THREE.Vector3();
  const _lookP = new THREE.Vector3();
  const _flashOrigin = new THREE.Vector3();
  const _downwashPos = new THREE.Vector3();

  function update(tNorm, tSec, info, camera, fx, optic) {
    rotorLower.rotation.y = (tSec + 0.4) * 34;
    rotorUpper.rotation.y = -(tSec + 0.4) * 34;
    salvoMissiles.forEach((m) => (m.visible = false));
    optic.clear();

    if (info.mode === 'orbit') {
      heli.position.set(0, hoverY, 1.5);
      heli.rotation.set(0, 0, 0);
      return;
    }

    if (info.mode === 'fps' || info.mode === 'fps_idle') {
      heli.position.set(0, hoverY + Math.sin(tSec * 2.2) * 0.12, 1.5);
      heli.rotation.set(-0.08, 0, 0);
      camera.fov = 50;
      camera.updateProjectionMatrix();
      camera.position.set(-4.2, hoverY + 1.15, 7.6);
      camera.lookAt(0, hoverY - 0.6, -14);
      return;
    }

    // ── Deep Realism Ka-52 Urban Canyon Attack Run (3.6s) ──
    // Phase 1 & 2 (0.00..0.52): Dramatic exterior wingman chase camera framing the ENTIRE Ka-52
    //   banking low between the ruined apartment blocks, spinning coaxial rotors, firing twin
    //   Vikhr/S-8 missiles from under the stub wings + 30mm 2A42 tracers + rotor downwash dust!
    // Phase 3 (0.52..1.00): Cut to GOES-451 pilot HUD tracking missiles straight into the target!
    const pitchRun = -0.10 - smooth01(0.0, 0.35, tNorm) * 0.07;
    const zAdv = lerp(2.2, -10.5, smooth01(0.0, 0.88, tNorm));
    const yBob = hoverY + Math.sin(tNorm * 14) * 0.14 - smooth01(0.0, 0.65, tNorm) * 0.85;
    const rollBank = Math.sin(tNorm * Math.PI * 1.4) * 0.085;
    heli.position.set(0, yBob, zAdv);
    heli.rotation.set(pitchRun, 0, rollBank);

    // Ground rotor downwash dust billowing down the avenue underneath the Ka-52
    _downwashPos.set(0, 0.06, zAdv - 1.5);
    fx.showGroundDustRing(_downwashPos, (tNorm * 1.35) % 0.99, 6.2, 0.72);

    const launchTimes = [0.28, 0.39];
    let peakFlash = 0;
    _flashOrigin.set(1.66, yBob - 0.35, zAdv - 1.2);
    _fireDir.copy(targetPos).sub(heli.position).normalize();

    launchTimes.forEach((lt, idx) => {
      if (tNorm >= lt) {
        const sx = idx === 0 ? -1.66 : 1.66;
        _startP.set(sx, yBob - 0.35, zAdv - 1.2);
        const flyF = clamp01((tNorm - lt) / 0.38);
        if (flyF < 1.0) {
          _p.lerpVectors(_startP, targetPos, flyF);
          const sm = salvoMissiles[idx];
          sm.visible = true;
          sm.position.copy(_p);
          _lookP.copy(_p).sub(_fireDir);
          sm.lookAt(_lookP);
          fx.showTracer(_startP, _p, 0.94, 1.35);
          _lookP.set(_p.x, _p.y + 0.1, _p.z + 1.3);
          fx.addSmokePuff(_lookP, 1.15 + flyF * 1.85, (1 - flyF) * 0.52, 0x9c968e);
        }
        const fAge = (tNorm - lt) / 0.15;
        if (fAge < 1.0) {
          const fi = Math.pow(1 - fAge, 1.35);
          if (fi > peakFlash) {
            peakFlash = fi;
            _flashOrigin.copy(_startP);
          }
        }
      }
    });

    if (peakFlash > 0.02) {
      fx.showMuzzleFlash(_flashOrigin, _fireDir, peakFlash, 1.48, false);
      fx.emitSparks(_flashOrigin, _fireDir, 1 - peakFlash, 20, 17, 0.42);
    }

    if (tNorm >= 0.68) {
      fx.showImpactExplosion(targetPos, clamp01((tNorm - 0.68) / 0.32), 2.15);
    }

    if (tNorm < 0.54) {
      // Dramatic exterior chase angle off port-aft quarter so full Ka-52 silhouette, coaxial rotors & wing salvo shine!
      const dollyT = smooth01(0.0, 0.50, tNorm);
      const sh = peakFlash * 0.048;
      camera.fov = lerp(48, 52, smooth01(0.28, 0.42, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(
        lerp(-5.85, -5.15, dollyT) + Math.sin(tNorm * 220) * sh,
        yBob + lerp(1.55, 1.15, dollyT) + Math.cos(tNorm * 190) * sh,
        zAdv + lerp(8.75, 7.25, dollyT)
      );
      camera.lookAt(0.10, yBob - 0.35, zAdv - 5.2);
    } else {
      // Phase 3: Pilot GOES-451 HUD view tracking streaking Vikhr missiles into target wreck!
      camera.fov = lerp(48, 34, smooth01(0.54, 0.78, tNorm));
      camera.updateProjectionMatrix();
      camera.position.set(0, yBob + 0.35, zAdv - 3.2);
      camera.lookAt(targetPos.x, targetPos.y + 0.9, targetPos.z);
      optic.render('heli_hud', { alpha: 1.0, pitchDeg: pitchRun * 57.3, firing: true });
    }
  }

  return {
    group,
    duration: 3.6,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, hoverY + 0.2, 1.5),
    orbitCamPos: new THREE.Vector3(7.6, hoverY + 2.4, -4.8),
    fpsCamRest: {
      pos: new THREE.Vector3(-4.2, hoverY + 1.15, 7.6),
      lookAt: new THREE.Vector3(0, hoverY - 0.6, -14),
      fov: 50
    },
    update
  };
}

registerUnit('hel', createHeliUnit);

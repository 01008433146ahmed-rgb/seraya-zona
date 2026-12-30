// ═══════════════════════════════════════════════════════════════════════
// SATELLITE RECON (`sat_recon`) — Orbital High-Altitude SAR+EO Vertical Scan
// Tighter orbital altitude framed cleanly over the dense ruined urban grid
// with dual SAR ground sector rings, sweeping synthetic aperture beam &
// crisp orbital telemetry overlay!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=83a7cc5e61e8';
import { registerUnit } from './registry.js?v=83a7cc5e61e8';
import { clamp01, lerp, smooth01 } from '../scene/geomUtils.js?v=83a7cc5e61e8';

function createSatReconUnit() {
  const group = new THREE.Group();
  group.name = 'Unit_SatRecon';

  const scanRingMat = new THREE.MeshBasicMaterial({
    color: 0xffd700,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const scanRing = new THREE.Mesh(new THREE.RingGeometry(5.05, 5.34, 48), scanRingMat);
  scanRing.rotation.x = -Math.PI * 0.5;
  scanRing.position.set(0, 0.30, -34);
  group.add(scanRing);

  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0xffe45c,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(10.55, 10.82, 48), outerRingMat);
  outerRing.rotation.x = -Math.PI * 0.5;
  outerRing.position.set(0, 0.28, -34);
  group.add(outerRing);

  const sweepMat = new THREE.MeshBasicMaterial({
    color: 0xffd700,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const sweepStrip = new THREE.Mesh(new THREE.PlaneGeometry(34, 1.65), sweepMat);
  sweepStrip.rotation.x = -Math.PI * 0.5;
  sweepStrip.position.set(0, 0.36, -34);
  group.add(sweepStrip);

  const _osdState = {
    altKm: 482,
    resM: 0.30,
    sweepNorm: 0,
    locked: false,
    gridX: 9,
    gridY: 5,
    timerSec: 0,
    detectedTargets: []
  };

  function update(tNorm, elapsed, modeObj, camera, _fx, optic) {
    const u = clamp01(tNorm);
    const zoomEase = smooth01(0.0, 0.72, u);
    const locked = u >= 0.68;

    // Tight high-resolution orbital zoom directly over dense destroyed city quarter (0 empty margins!)
    const camY = lerp(56.0, 26.5, zoomEase);
    const camZ = lerp(-30.5, -33.5, zoomEase);
    const camX = lerp(-1.8, 0.0, zoomEase);

    camera.fov = lerp(42, 18, zoomEase);
    camera.updateProjectionMatrix();
    camera.position.set(camX, camY, camZ + 2.2);
    camera.lookAt(0, 0.5, -34.0);

    const ringScale = locked ? 0.86 + Math.sin(elapsed * 12) * 0.02 : lerp(1.48, 0.88, zoomEase);
    scanRing.scale.set(ringScale, ringScale, 1);
    scanRingMat.opacity = locked ? 0.28 : 0.16;
    outerRing.scale.set(lerp(1.25, 0.92, zoomEase), lerp(1.25, 0.92, zoomEase), 1);
    sweepStrip.position.z = lerp(-14, -56, u);
    sweepMat.opacity = locked ? 0.08 : 0.30;

    _osdState.altKm = lerp(486, 479, u);
    _osdState.resM = lerp(0.85, 0.25, zoomEase);
    _osdState.sweepNorm = u;
    _osdState.locked = locked;
    _osdState.gridX = modeObj?.gridX ?? 9;
    _osdState.gridY = modeObj?.gridY ?? 5;
    _osdState.timerSec = elapsed;
    _osdState.detectedTargets = Array.isArray(modeObj?.detectedTargets) ? modeObj.detectedTargets : [];
    optic.render('sat_recon', _osdState);
  }

  return {
    group,
    duration: 2.0,
    isRecon: true,
    positionPreset: 'vehicle',
    orbitTarget: new THREE.Vector3(0, 0.5, -34),
    orbitCamPos: new THREE.Vector3(0, 48, -32),
    fpsCamRest: {
      pos: new THREE.Vector3(-1.8, 56, -28.3),
      lookAt: new THREE.Vector3(0, 0.5, -34),
      fov: 42
    },
    update
  };
}

registerUnit('sat_recon', createSatReconUnit);

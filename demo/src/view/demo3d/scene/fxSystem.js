// ═══════════════════════════════════════════════════════════════════════
// COMBAT FX SYSTEM — Zero-Allocation Pooled 3D Photorealistic VFX
// Muzzle flash (selective Bloom), dynamic PointLight illumination,
// procedural fBM volumetric smoke/ground-dust pool bound to key-light tint,
// glowing tracers, brass shells, and target impact fireball + debris plume.
// ZERO heap allocations inside requestAnimationFrame!
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=6fe11027e5cb';
import { clamp01 } from './geomUtils.js?v=6fe11027e5cb';
import { getProceduralSmokeTexture, computeLitSmokeColor } from './smokeSystem.js?v=6fe11027e5cb';

function createFlashStarTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Compact hot orange-yellow ignition core (fast radial falloff, zero full-screen whiteout!)
  const g = ctx.createRadialGradient(128, 128, 2, 128, 128, 92);
  g.addColorStop(0.0, 'rgba(255, 240, 155, 0.96)');
  g.addColorStop(0.18, 'rgba(255, 168, 48, 0.86)');
  g.addColorStop(0.45, 'rgba(235, 86, 14, 0.42)');
  g.addColorStop(0.78, 'rgba(170, 34, 4, 0.0)');
  g.addColorStop(1.0, 'rgba(170, 34, 4, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  // Short sharp amber spikes strictly inside radius 78
  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 6);
    const lg = ctx.createLinearGradient(-74, 0, 74, 0);
    lg.addColorStop(0, 'rgba(255,115,20,0)');
    lg.addColorStop(0.5, 'rgba(255,212,115,0.58)');
    lg.addColorStop(1, 'rgba(255,115,20,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(-74, -2.5, 148, 5);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFlamePlumeTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Ragged multi-tongue combustion jet (organic muzzle brake flame, NOT a smooth yellow oval!)
  const tongues = [
    { ox: 128, oy: 132, sx: 0.44, sy: 1.0, r: 112, a: 0.94 },
    { ox: 108, oy: 146, sx: 0.28, sy: 0.78, r: 96, a: 0.78 },
    { ox: 148, oy: 144, sx: 0.28, sy: 0.76, r: 94, a: 0.78 },
    { ox: 122, oy: 96, sx: 0.20, sy: 0.56, r: 82, a: 0.65 },
    { ox: 138, oy: 106, sx: 0.18, sy: 0.50, r: 76, a: 0.60 }
  ];
  for (const tg of tongues) {
    ctx.save();
    ctx.translate(tg.ox, tg.oy);
    ctx.scale(tg.sx, tg.sy);
    const g = ctx.createRadialGradient(0, 28, 3, 0, 0, tg.r);
    g.addColorStop(0.0, `rgba(255, 252, 224, ${tg.a})`);
    g.addColorStop(0.24, `rgba(255, 174, 48, ${tg.a * 0.88})`);
    g.addColorStop(0.56, `rgba(232, 76, 12, ${tg.a * 0.42})`);
    g.addColorStop(1.0, 'rgba(155, 22, 2, 0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, tg.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createFXSystem(scene, materials) {
  const root = new THREE.Group();
  root.name = 'CombatFX';
  scene.add(root);

  const smokeTex = getProceduralSmokeTexture(256);
  const flashTex = createFlashStarTexture();
  const flameTex = createFlamePlumeTexture();

  // Pre-allocated lighting colors (bound via syncLighting to unified daytime DirectionalLight + HemisphereLight)
  const keyLightColor = new THREE.Color(0xfff4e6);
  const hemiSkyColor = new THREE.Color(0xb8c2cc);
  const hemiGroundColor = new THREE.Color(0x3a3835);

  // Pre-allocated scratch vectors & camera ref (STRICTLY 0 heap allocations in render loop!)
  const _v0 = new THREE.Vector3();
  const _v1 = new THREE.Vector3();
  const _v2 = new THREE.Vector3();
  const _v3 = new THREE.Vector3();
  const _up = new THREE.Vector3(0, 1, 0);
  const _right = new THREE.Vector3();
  const _orthoUp = new THREE.Vector3();
  let activeCamera = null;

  // ── 1. Dynamic Muzzle Flash PointLight & Impact PointLight (illuminates street, facades & armor!) ──
  const muzzleLight = new THREE.PointLight(0xff8c2b, 0, 34, 1.55);
  muzzleLight.castShadow = false;
  root.add(muzzleLight);

  const impactLight = new THREE.PointLight(0xff6b1a, 0, 58, 1.45);
  impactLight.castShadow = false;
  root.add(impactLight);

  // ── 2. 3-Phase Muzzle Flash Assembly (1-frame white-hot core -> jagged amber brake tongues -> sparks) ──
  const muzzleGroup = new THREE.Group();
  const hotCoreSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: flashTex,
      color: new THREE.Color(2.75, 2.45, 1.92),
      toneMapped: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  hotCoreSprite.renderOrder = 15;
  muzzleGroup.add(hotCoreSprite);

  const flashSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: flashTex,
      color: new THREE.Color(1.98, 0.92, 0.24),
      toneMapped: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  flashSprite.renderOrder = 14;
  muzzleGroup.add(flashSprite);

  const plumeMat = new THREE.MeshBasicMaterial({
    map: flameTex,
    color: new THREE.Color(2.05, 0.92, 0.22),
    toneMapped: false,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });

  const flashCone = new THREE.Group();
  const plumeGeo = new THREE.PlaneGeometry(0.62, 1.42);
  plumeGeo.translate(0, 0.65, 0);
  plumeGeo.rotateX(-Math.PI * 0.5);
  const p1 = new THREE.Mesh(plumeGeo, plumeMat);
  const p2 = new THREE.Mesh(plumeGeo, plumeMat);
  p2.rotation.z = Math.PI * 0.5;
  p1.renderOrder = 14;
  p2.renderOrder = 14;
  flashCone.add(p1, p2);
  muzzleGroup.add(flashCone);

  const sideJetGeo = new THREE.PlaneGeometry(0.42, 0.92);
  sideJetGeo.translate(0, 0.42, 0);
  const jetL = new THREE.Mesh(sideJetGeo, plumeMat);
  jetL.rotation.z = Math.PI * 0.55;
  jetL.rotation.y = 0.28;
  jetL.renderOrder = 14;
  muzzleGroup.add(jetL);

  const jetR = new THREE.Mesh(sideJetGeo, plumeMat);
  jetR.rotation.z = -Math.PI * 0.55;
  jetR.rotation.y = -0.28;
  jetR.renderOrder = 14;
  muzzleGroup.add(jetR);

  muzzleGroup.visible = false;
  root.add(muzzleGroup);

  // Secondary Backblast Jet Assembly (for ATGM Kornet / RPG rear exhaust simultaneously with launch!)
  const backblastGroup = new THREE.Group();
  const backblastMat = new THREE.MeshBasicMaterial({
    map: flameTex,
    color: new THREE.Color(2.2, 1.05, 0.28),
    toneMapped: false,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const bb1 = new THREE.Mesh(plumeGeo, backblastMat);
  const bb2 = new THREE.Mesh(plumeGeo, backblastMat);
  bb2.rotation.z = Math.PI * 0.5;
  bb1.renderOrder = 14;
  bb2.renderOrder = 14;
  backblastGroup.add(bb1, bb2);
  backblastGroup.visible = false;
  root.add(backblastGroup);

  // ── 3. Pooled Volumetric Smoke & Ground Dust Billboards (64 reusable sprites, 0 per-frame allocs!) ──
  const SMOKE_POOL = 64;
  const smokePool = [];
  for (let i = 0; i < SMOKE_POOL; i++) {
    const sp = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: smokeTex,
        color: 0xc2b8aa,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        rotation: 0
      })
    );
    sp.visible = false;
    sp.renderOrder = 12;
    root.add(sp);
    smokePool.push(sp);
  }
  let smokeCursor = 0;

  // ── 4. Razor-Sharp Incandescent Sparks & Propellant Embers Pool ──
  const SPARK_POOL = 32;
  const sparkGeo = new THREE.BoxGeometry(0.011, 0.011, 0.12);
  const sparkPool = [];
  for (let i = 0; i < SPARK_POOL; i++) {
    const m = new THREE.Mesh(
      sparkGeo,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(5.8, 2.25, 0.34),
        toneMapped: false,
        transparent: true,
        opacity: 1
      })
    );
    m.visible = false;
    root.add(m);
    sparkPool.push(m);
  }
  let sparkCursor = 0;

  // ── 5. Ejected Brass Shell Casings Pool ──
  const SHELL_POOL = 16;
  const shellGeo = new THREE.CylinderGeometry(0.007, 0.0075, 0.052, 8);
  const shellPool = [];
  for (let i = 0; i < SHELL_POOL; i++) {
    const m = new THREE.Mesh(shellGeo, materials.brassShell);
    m.visible = false;
    root.add(m);
    shellPool.push(m);
  }
  let shellCursor = 0;

  // ── 6. Target Impact Explosion Assembly (controlled fireball core + towering volumetric smoke column) ──
  const impactGroup = new THREE.Group();
  const fireballCore = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: flashTex,
      color: new THREE.Color(2.1, 1.06, 0.34),
      toneMapped: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  fireballCore.renderOrder = 15;
  impactGroup.add(fireballCore);
  impactGroup.visible = false;
  root.add(impactGroup);

  // ── 7. Primary Glowing Tracer / Projectile Streak ──
  const tracerGeo = new THREE.CylinderGeometry(0.032, 0.014, 2.2, 8);
  tracerGeo.rotateX(Math.PI * 0.5);
  const tracerMesh = new THREE.Mesh(tracerGeo, materials.tracerHot);
  tracerMesh.visible = false;
  root.add(tracerMesh);

  function syncLighting(keyColor, _keyIntensity, skyColor, groundColor) {
    keyLightColor.copy(keyColor);
    hemiSkyColor.copy(skyColor);
    hemiGroundColor.copy(groundColor);
  }

  function setCamera(cam) {
    activeCamera = cam;
  }

  function beginFrame(cam = null) {
    if (cam) activeCamera = cam;
    smokeCursor = 0;
    sparkCursor = 0;
    shellCursor = 0;

    muzzleLight.intensity = 0;
    impactLight.intensity = 0;
    muzzleGroup.visible = false;
    backblastGroup.visible = false;
    impactGroup.visible = false;
    tracerMesh.visible = false;

    for (let i = 0; i < SMOKE_POOL; i++) smokePool[i].visible = false;
    for (let i = 0; i < SPARK_POOL; i++) sparkPool[i].visible = false;
    for (let i = 0; i < SHELL_POOL; i++) shellPool[i].visible = false;
  }

  function showMuzzleFlash(pos, dir, intensity = 1.0, scale = 1.0, hasSideJets = true) {
    if (intensity <= 0.01) return;
    muzzleGroup.visible = true;
    muzzleGroup.position.copy(pos);
    _v0.copy(pos).add(dir);
    muzzleGroup.lookAt(_v0);
    muzzleGroup.rotateY(Math.PI);

    // Phase 1: brief blinding white-hot ignition core on first 1-2 frames (intensity > 0.55)
    const corePhase = clamp01((intensity - 0.52) / 0.48);
    hotCoreSprite.visible = corePhase > 0.01;
    const coreScale = scale * (0.48 + corePhase * 0.56);
    hotCoreSprite.scale.set(coreScale, coreScale, 1);
    hotCoreSprite.material.opacity = clamp01(corePhase * 0.96);

    // Phase 2: ragged orange-amber flame jets erupting from muzzle + side brake vents
    const s = scale * (0.64 + intensity * 0.46);
    flashSprite.scale.set(s * 1.12, s * 1.12, 1);
    flashSprite.material.opacity = clamp01(intensity * 0.90);
    flashCone.scale.set(s * 0.84, s * 0.84, s * 1.28);
    plumeMat.opacity = clamp01(intensity * 0.92);
    jetL.visible = hasSideJets;
    jetR.visible = hasSideJets;
    jetL.scale.setScalar(s * 0.92);
    jetR.scale.setScalar(s * 0.92);

    // Strong dynamic muzzle PointLight splashing warm blast light onto nearby brick walls, asphalt & armor
    muzzleLight.position.copy(pos).addScaledVector(dir, 0.55);
    muzzleLight.intensity = intensity * scale * (14.5 + corePhase * 11.5);
  }

  function showBackblastFlash(pos, dir, intensity = 1.0, scale = 1.0) {
    if (intensity <= 0.01) return;
    backblastGroup.visible = true;
    backblastGroup.position.copy(pos);
    _v0.copy(pos).add(dir);
    backblastGroup.lookAt(_v0);
    backblastGroup.rotateY(Math.PI);
    const s = scale * (0.78 + intensity * 0.62);
    backblastGroup.scale.set(s * 0.96, s * 0.96, s * 1.65);
    backblastMat.opacity = clamp01(intensity * 0.94);
  }

  /**
   * Continuous spiraling corkscrew rocket-motor smoke trail behind guided ATGM missiles.
   */
  function emitSpiralSmokeTrail(origin, targetPos, flyF, count = 16) {
    if (flyF <= 0.01 || flyF >= 1.0) return;
    for (let i = 0; i < count; i++) {
      const trailF = flyF - (i / count) * Math.min(flyF, 0.58);
      if (trailF <= 0.005) continue;
      const ageFrac = i / count;
      _v0.lerpVectors(origin, targetPos, trailF);
      const amp = Math.sin(trailF * Math.PI) * 0.42;
      _v0.x += Math.cos(trailF * Math.PI * 10) * amp + ageFrac * 0.55;
      _v0.y += Math.sin(trailF * Math.PI * 10) * amp + Math.sin(trailF * Math.PI) * 0.6 + ageFrac * 0.42;
      const sz = 0.52 + ageFrac * 1.65;
      const op = (1.0 - ageFrac * 0.85) * 0.58 * (1.0 - flyF * 0.18);
      const col = i < 2 ? 0xd97a2b : 0x62666b;
      addSmokePuff(_v0, sz, op, col, i * 0.85 + flyF * 3.0, 12, i < 2 ? 0.72 : 0.42, 0.90, 1.75);
    }
  }

  /**
   * Delicate bluish-grey cordite barrel smoke wisp drifting off hot MG/rifle barrels during & after burst.
   */
  function emitThinBarrelWisp(muzzlePos, age) {
    if (age <= 0 || age >= 1) return;
    const env = Math.sin(clamp01(age) * Math.PI);
    for (let i = 0; i < 4; i++) {
      const f = clamp01(age * 0.85 + i * 0.14);
      _v0.set(
        muzzlePos.x + Math.sin(f * 5.0 + i) * 0.08 + f * 0.22,
        muzzlePos.y + 0.06 + f * 0.52,
        muzzlePos.z - f * 0.12
      );
      addSmokePuff(_v0, 0.16 + f * 0.46, env * (0.28 - i * 0.045), 0x6f7c88, i * 1.3 + age * 2.2, 12, 0.44, 0.45, 0.95);
    }
  }

  function addSmokePuff(pos, size, opacity, colorHex = 0x48494c, rotation = 0, renderOrder = 12, sunExp = 0.40, nearFadeStart = 0.75, nearFadeEnd = 1.75) {
    if (smokeCursor >= SMOKE_POOL || opacity <= 0.006) return;
    let finalOp = opacity;
    // Near-plane camera proximity fade-out: prevents white/grey veil blinding camera lens!
    if (activeCamera && nearFadeEnd > 0) {
      const dist = activeCamera.position.distanceTo(pos);
      if (dist <= nearFadeStart) return;
      if (dist < nearFadeEnd) {
        const t = (dist - nearFadeStart) / (nearFadeEnd - nearFadeStart);
        finalOp *= t * t * (3.0 - 2.0 * t);
      }
    }
    if (finalOp <= 0.006) return;

    const sp = smokePool[smokeCursor++];
    sp.visible = true;
    sp.renderOrder = renderOrder;
    sp.position.copy(pos);
    sp.scale.set(size, size, 1);
    computeLitSmokeColor(sp.material.color, colorHex, keyLightColor, hemiSkyColor, hemiGroundColor, sunExp);
    sp.material.opacity = clamp01(finalOp);
    sp.material.rotation = rotation;
  }

  /**
   * Deterministic dense dark-grey cordite/gunpowder smoke burst expanding cleanly over age (0..1).
   * Clamps bright tints into charcoal-grey cordite range and applies generous camera near-fade
   * so mortar/tank muzzle smoke never creates a white veil across the PiP lens.
   */
  function emitSmokeBurst(origin, dir, age, count = 8, spread = 1.1, maxScale = 2.1, colorHex = 0x424448) {
    if (age <= 0 || age >= 1) return;
    const fadeIn = age < 0.14 ? (age / 0.14) : 1.0;
    const fadeOut = 1.0 - age;
    const fade = fadeIn * fadeOut * fadeOut * 1.15;

    // Ground overly pale unit smoke hexes into dense dark-grey cordite propellant smoke
    const r0 = (colorHex >> 16) & 0xff;
    const g0 = (colorHex >> 8) & 0xff;
    const b0 = colorHex & 0xff;
    const lum = r0 * 0.299 + g0 * 0.587 + b0 * 0.114;
    const darkHex = lum > 118
      ? ((Math.round(r0 * 0.34) << 16) | (Math.round(g0 * 0.34) << 8) | Math.round(b0 * 0.36))
      : colorHex;
    const safeMaxScale = Math.min(maxScale, 2.35);

    _right.crossVectors(dir, _up);
    if (_right.lengthSq() < 0.001) _right.set(1, 0, 0);
    else _right.normalize();
    _orthoUp.crossVectors(_right, dir).normalize();

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + 0.35;
      const rad = spread * Math.pow(age, 0.65) * (0.58 + (i % 3) * 0.22);
      const fwd = (0.42 + (i % 4) * 0.42) * Math.pow(age, 0.55) * spread;
      _v0
        .copy(origin)
        .addScaledVector(dir, fwd)
        .addScaledVector(_right, Math.cos(ang) * rad)
        .addScaledVector(_orthoUp, Math.sin(ang) * rad);
      // Upward thermal rise + light crosswind drift (+X)
      _v0.x += age * 0.52;
      _v0.y += age * 1.18;
      const sz = (0.42 + age * safeMaxScale) * (0.78 + (i % 3) * 0.16);
      const rot = i * 1.15 + age * (i % 2 === 0 ? 0.85 : -0.75);
      // Brief hot orange ember tint on inner core puffs right at ignition, then dense dark-grey powder smoke
      const puffHex = (age < 0.14 && i < 2) ? 0xb5551a : darkHex;
      addSmokePuff(_v0, sz, fade * 0.62, puffHex, rot, 12, 0.36, 1.15, 2.35);
    }
  }

  /**
   * Deterministic spark shower flying outward from origin along dir over age (0..1).
   */
  function emitSparks(origin, dir, age, count = 12, speed = 7.0, spread = 0.45) {
    if (age <= 0 || age >= 1) return;
    const fade = 1 - age;
    _right.crossVectors(dir, _up);
    if (_right.lengthSq() < 0.001) _right.set(1, 0, 0);
    else _right.normalize();
    _orthoUp.crossVectors(_right, dir).normalize();

    for (let i = 0; i < count && sparkCursor < SPARK_POOL; i++) {
      const sp = sparkPool[sparkCursor++];
      const a = i * 2.39996;
      const rSpread = spread * (0.25 + ((i * 37) % 100) / 130);
      _v1
        .copy(dir)
        .addScaledVector(_right, Math.cos(a) * rSpread)
        .addScaledVector(_orthoUp, Math.sin(a) * rSpread)
        .normalize();
      const dist = speed * age * (0.55 + (i % 5) * 0.16);
      _v0.copy(origin).addScaledVector(_v1, dist);
      _v0.y -= 4.9 * age * age * 0.35;
      _v2.copy(_v0).add(_v1);
      sp.visible = true;
      sp.position.copy(_v0);
      sp.lookAt(_v2);
      sp.scale.set(1, 1, 0.45 + fade * 0.80);
      sp.material.opacity = fade;
    }
  }

  /**
   * Pure volumetric radial ground-dust ring (behavior A: takeoff downwash / blast).
   * Strictly spawned low (y <= 0.25m) and outward from frame/camera axis (r >= 0.42m),
   * muted dusty-grey/sandy tone with max opacity capped at 0.22-0.32 + near-plane fade-out!
   */
  function showGroundDustRing(center, age, maxRadius = 2.6, density = 1.0) {
    if (age <= 0 || age >= 1) return;

    // Fast punchy fade-in (0..0.14), smooth natural dissipation over 0.8-1.4s lifetime
    const fadeIn = age < 0.14 ? (age / 0.14) * (age / 0.14) * (3 - 2 * (age / 0.14)) : 1.0;
    const rem = 1.0 - age;
    const fadeOut = Math.pow(rem, 1.3);
    const env = fadeIn * fadeOut * density;

    // Start strictly >= 0.45m outward from axis so dust never spawns inside FPV camera lens!
    const rOuter = 0.48 + Math.pow(age, 0.58) * maxRadius;
    const outerCount = 16;

    for (let i = 0; i < outerCount; i++) {
      const ang = (i / outerCount) * Math.PI * 2 + (i % 2) * 0.12 + age * 0.28;
      const radialJitter = 0.90 + ((i * 29) % 10) * 0.024;
      const r = rOuter * radialJitter;
      const puffScale = (0.38 + Math.pow(age, 0.62) * maxRadius * 0.42) * (0.86 + (i % 3) * 0.12);
      // Strictly clamped <= 0.25m above ground (zero z-fighting via depthWrite: false & renderOrder: 10)
      const yPos = Math.min(0.24, Math.max(0.11, center.y + 0.06 + age * 0.12));

      _v0.set(center.x + Math.cos(ang) * r, yPos, center.z + Math.sin(ang) * r);
      const rot = ang + age * (i % 2 === 0 ? 1.4 : -1.25);
      // Gritty dark-ash / dry concrete dust tone (never bright white!)
      const colHex = i % 3 === 0 ? 0x58534c : 0x6a645a;
      addSmokePuff(_v0, puffScale, Math.min(0.42, env * 0.42), colHex, rot, 10, 0.40, 0.72, 1.55);
    }

    // Secondary low outward eddy puffs (also >= 0.42m from axis, y <= 0.24m)
    const innerCount = 6;
    const rInner = 0.42 + Math.pow(age, 0.72) * maxRadius * 0.55;
    for (let i = 0; i < innerCount; i++) {
      const ang = (i / innerCount) * Math.PI * 2 + 0.55 - age * 0.42;
      const puffScale = (0.34 + age * maxRadius * 0.32) * (0.9 + (i % 2) * 0.14);
      const yPos = Math.min(0.24, Math.max(0.10, center.y + 0.05 + age * 0.12));
      _v0.set(center.x + Math.cos(ang) * rInner, yPos, center.z + Math.sin(ang) * rInner);
      addSmokePuff(_v0, puffScale, Math.min(0.32, env * 0.32), 0x4b4741, -ang + age * 1.1, 10, 0.38, 0.75, 1.55);
    }
  }

  function showTracer(fromPos, toPos, frac, scale = 1.0) {
    if (frac <= 0 || frac >= 1) return;
    tracerMesh.visible = true;
    tracerMesh.position.lerpVectors(fromPos, toPos, frac);
    tracerMesh.lookAt(toPos);
    tracerMesh.scale.set(scale, scale, scale * 1.35);
  }

  function emitShellCasing(origin, ejectDir, age) {
    if (age <= 0 || age >= 1 || shellCursor >= SHELL_POOL) return;
    const sh = shellPool[shellCursor++];
    sh.visible = true;
    _v0.copy(origin).addScaledVector(ejectDir, age * 1.35);
    _v0.y += age * 0.9 - 3.6 * age * age;
    _v0.y = Math.max(0.02, _v0.y);
    sh.position.copy(_v0);
    sh.rotation.set(age * 16, age * 11, age * 9);
  }

  /**
   * Target impact explosion (fireball + towering volumetric smoke column) over age (0..1).
   */
  function showImpactExplosion(pos, age, scale = 1.0) {
    if (age <= 0 || age >= 1) return;
    impactGroup.visible = true;
    impactGroup.position.copy(pos);

    const flashPhase = clamp01(1.0 - age * 3.1);
    fireballCore.visible = flashPhase > 0.01;
    const fbSize = (1.8 + Math.pow(age, 0.35) * 5.8) * scale;
    fireballCore.scale.set(fbSize, fbSize, 1);
    fireballCore.material.opacity = flashPhase * 0.82;

    impactLight.position.set(pos.x, pos.y + 1.8, pos.z);
    impactLight.intensity = flashPhase * 34.0 * scale;

    // Towering volumetric smoke & debris column (zero hard geometric rings!)
    for (let i = 0; i < 12; i++) {
      const h = (i / 11) * (3.5 + age * 11.5) * scale;
      const spread = (0.45 + (i / 11) * 2.4 * age) * scale;
      const ang = i * 2.1;
      _v0.set(
        pos.x + Math.cos(ang) * spread + age * 1.4,
        pos.y + 0.55 + h,
        pos.z + Math.sin(ang) * spread
      );
      const isHotBase = i < 3 && age < 0.42;
      const sz = (1.8 + age * 4.8 + i * 0.35) * scale;
      const rot = i * 0.9 + age * (i % 2 === 0 ? 0.9 : -0.8);
      addSmokePuff(_v0, sz, Math.sin(clamp01(age) * Math.PI) * 0.72, isHotBase ? 0xe07834 : 0x45413d, rot, 12, isHotBase ? 0.85 : 0.45);
    }

    if (age < 0.5) {
      _v3.set(pos.x, pos.y + 0.8, pos.z);
      emitSparks(_v3, _up, age * 2, 12, 11 * scale, 1.3);
    }
  }

  return {
    beginFrame,
    setCamera,
    syncLighting,
    showMuzzleFlash,
    showBackblastFlash,
    emitSpiralSmokeTrail,
    emitThinBarrelWisp,
    addSmokePuff,
    emitSmokeBurst,
    emitSparks,
    showGroundDustRing,
    showTracer,
    emitShellCasing,
    showImpactExplosion
  };
}

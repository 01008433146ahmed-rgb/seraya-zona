// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 8 Deterministic three.quarks Batched VFX Engine
// Pure View Layer (STRICTLY outside src/core/):
//   - Wraps three.quarks BatchedRenderer for minimal draw calls
//   - 5 tactical combat emitters:
//       1. Muzzle flashes (bright directional cone burst)
//       2. Armor-breach sparks (high-velocity incandescent arc shower)
//       3. Thick black engine smoke (attached to units with engine bit set in aDamageMask)
//       4. Track/chassis dust trails
//       5. Explosion shockwave rings
//   - 100% deterministic under fixed step(dt) via scoped Mulberry32 PRNG
//   - Strict dispose() lifecycle (zero leaked geometries/textures across reloads)
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../vendor/three/three.module.min.js?v=ee37263543a9';
import {
  BatchedRenderer,
  ParticleSystem,
  ConstantValue,
  IntervalValue,
  ConstantColor,
  ColorRange,
  ColorOverLife,
  SizeOverLife,
  ForceOverLife,
  PointEmitter,
  ConeEmitter,
  SphereEmitter,
  CircleEmitter,
  PiecewiseBezier,
  Bezier,
  Gradient,
  RenderMode,
  Vector3 as QVec3,
  Vector4 as QVec4
} from '../../vendor/three-quarks/three.quarks.bundle.mjs?v=ee37263543a9';

function makeMulberry32(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeSoftParticleTexture(mode = 'soft') {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const half = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  if (mode === 'ring') {
    ctx.strokeStyle = 'rgba(255, 224, 160, 0.95)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 130, 40, 0.55)';
    ctx.lineWidth = 8.0;
    ctx.beginPath();
    ctx.arc(half, half, half * 0.72, 0, Math.PI * 2);
    ctx.stroke();
  } else if (mode === 'spark') {
    const g = ctx.createRadialGradient(half, half, 1, half, half, half * 0.9);
    g.addColorStop(0.0, 'rgba(255, 255, 240, 1.0)');
    g.addColorStop(0.35, 'rgba(255, 195, 70, 0.95)');
    g.addColorStop(0.75, 'rgba(255, 90, 20, 0.4)');
    g.addColorStop(1.0, 'rgba(255, 40, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else {
    // Soft smoke / dust puff
    const g = ctx.createRadialGradient(half, half, 2, half, half, half);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.95)');
    g.addColorStop(0.45, 'rgba(220, 220, 220, 0.55)');
    g.addColorStop(0.8, 'rgba(180, 180, 180, 0.16)');
    g.addColorStop(1.0, 'rgba(120, 120, 120, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export class QuarksVfxManager {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.seed = options.seed ?? 20261121;
    this._rng = makeMulberry32(this.seed);

    this.batchedRenderer = new BatchedRenderer();
    this.batchedRenderer.renderOrder = 5;
    this.scene.add(this.batchedRenderer);

    // 3 shared procedural textures + materials (so BatchedRenderer merges emitters into <= 3 batched draw calls!)
    this._textures = {
      smoke: makeSoftParticleTexture('soft'),
      spark: makeSoftParticleTexture('spark'),
      ring: makeSoftParticleTexture('ring')
    };

    this._materials = {
      smoke: new THREE.MeshBasicMaterial({
        map: this._textures.smoke,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.NormalBlending
      }),
      additive: new THREE.MeshBasicMaterial({
        map: this._textures.spark,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending
      }),
      ring: new THREE.MeshBasicMaterial({
        map: this._textures.ring,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending
      })
    };

    this._systems = new Set();
    this._engineSmokeByUid = new Map();
    this._transientSystems = [];
    this.activeFlashLights = []; // Dynamic lights fed to Three25DRenderer unit shader!
  }

  resetSeed(seed = this.seed) {
    this.seed = seed;
    this._rng = makeMulberry32(seed);
  }

  _withDeterministicRng(fn) {
    const prev = Math.random;
    Math.random = this._rng;
    try {
      return fn();
    } finally {
      Math.random = prev;
    }
  }

  _registerSystem(ps, position, lifetimeSec = null) {
    ps.emitter.position.set(position.x, position.y, position.z);
    this.scene.add(ps.emitter);
    this.batchedRenderer.addSystem(ps);
    this._systems.add(ps);
    if (lifetimeSec !== null) {
      this._transientSystems.push({ ps, remaining: lifetimeSec });
    }
    return ps;
  }

  _removeSystem(ps) {
    if (!this._systems.has(ps)) return;
    this._systems.delete(ps);
    try {
      this.batchedRenderer.deleteSystem(ps);
    } catch {
      // Ignore if already detached
    }
    if (ps.emitter?.parent) ps.emitter.parent.remove(ps.emitter);
    if (typeof ps.dispose === 'function') {
      try {
        ps.dispose();
      } catch {
        // Ignore internal disposal edge cases
      }
    }
  }

  /**
   * 1. Muzzle flash burst + registers a dynamic point flash light for sprite rim illumination.
   */
  spawnMuzzleFlash(worldX, worldY, dirX = 1, dirY = 0) {
    this.activeFlashLights.push({
      x: worldX,
      y: worldY,
      radius: 145,
      intensity: 1.35,
      remaining: 0.28,
      duration: 0.28
    });

    return this._withDeterministicRng(() => {
      const ps = new ParticleSystem({
        duration: 0.22,
        looping: false,
        startLife: new IntervalValue(0.08, 0.20),
        startSpeed: new IntervalValue(40, 120),
        startSize: new IntervalValue(10, 22),
        startColor: new ColorRange(new QVec4(1.0, 0.92, 0.65, 1.0), new QVec4(1.0, 0.52, 0.12, 0.95)),
        worldSpace: true,
        maxParticle: 14,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [{ time: 0, count: new ConstantValue(10), cycle: 1, interval: 0.01, probability: 1 }],
        shape: new ConeEmitter({ radius: 2, angle: 0.45 }),
        material: this._materials.additive,
        renderMode: RenderMode.BillBoard,
        behaviors: [
          new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.7, 0.3, 0.0), 0]])),
          new ColorOverLife(
            new Gradient(
              [
                [new QVec3(1.0, 0.95, 0.7), 0],
                [new QVec3(1.0, 0.45, 0.08), 0.55],
                [new QVec3(0.4, 0.1, 0.02), 1]
              ],
              [[1.0, 0], [0.0, 1]]
            )
          )
        ]
      });
      ps.emitter.rotation.z = Math.atan2(-dirY, dirX);
      return this._registerSystem(ps, { x: worldX, y: -worldY, z: 42 }, 0.35);
    });
  }

  /**
   * 2. Armor-breach incandescent sparks shower + shockwave flash.
   */
  spawnArmorSparks(worldX, worldY, severe = false) {
    this.activeFlashLights.push({
      x: worldX,
      y: worldY,
      radius: severe ? 190 : 130,
      intensity: severe ? 1.75 : 1.15,
      remaining: 0.45,
      duration: 0.45
    });

    return this._withDeterministicRng(() => {
      const ps = new ParticleSystem({
        duration: 0.6,
        looping: false,
        startLife: new IntervalValue(0.25, 0.58),
        startSpeed: new IntervalValue(55, severe ? 185 : 125),
        startSize: new IntervalValue(4, severe ? 9 : 6.5),
        startColor: new ColorRange(new QVec4(1.0, 0.95, 0.65, 1.0), new QVec4(1.0, 0.42, 0.06, 1.0)),
        worldSpace: true,
        maxParticle: 36,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [{ time: 0, count: new ConstantValue(severe ? 26 : 16), cycle: 1, interval: 0.01, probability: 1 }],
        shape: new SphereEmitter({ radius: 4, thickness: 1 }),
        material: this._materials.additive,
        renderMode: RenderMode.BillBoard,
        behaviors: [
          new ForceOverLife(new ConstantValue(0), new ConstantValue(-180), new ConstantValue(0)),
          new SizeOverLife(new PiecewiseBezier([[new Bezier(1.0, 0.8, 0.4, 0.05), 0]])),
          new ColorOverLife(
            new Gradient(
              [
                [new QVec3(1.0, 0.96, 0.78), 0],
                [new QVec3(1.0, 0.42, 0.05), 0.5],
                [new QVec3(0.45, 0.08, 0.02), 1]
              ],
              [[1.0, 0], [0.8, 0.6], [0.0, 1]]
            )
          )
        ]
      });
      return this._registerSystem(ps, { x: worldX, y: -worldY, z: 48 }, 0.75);
    });
  }

  /**
   * 3. Explosion shockwave ring (expanding additive blast ring).
   */
  spawnShockwaveRing(worldX, worldY, radiusScale = 1.0) {
    return this._withDeterministicRng(() => {
      const ps = new ParticleSystem({
        duration: 0.5,
        looping: false,
        startLife: new ConstantValue(0.42),
        startSpeed: new ConstantValue(0),
        startSize: new ConstantValue(64 * radiusScale),
        startColor: new ConstantColor(new QVec4(1.0, 0.72, 0.28, 0.92)),
        worldSpace: true,
        maxParticle: 2,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [{ time: 0, count: new ConstantValue(1), cycle: 1, interval: 0.01, probability: 1 }],
        shape: new PointEmitter(),
        material: this._materials.ring,
        renderMode: RenderMode.BillBoard,
        behaviors: [
          new SizeOverLife(new PiecewiseBezier([[new Bezier(0.18, 0.65, 1.15, 1.55), 0]])),
          new ColorOverLife(
            new Gradient(
              [
                [new QVec3(1.0, 0.88, 0.55), 0],
                [new QVec3(1.0, 0.42, 0.12), 0.6],
                [new QVec3(0.4, 0.12, 0.05), 1]
              ],
              [[0.95, 0], [0.45, 0.55], [0.0, 1]]
            )
          )
        ]
      });
      return this._registerSystem(ps, { x: worldX, y: -worldY, z: 45 }, 0.55);
    });
  }

  /**
   * 4. Track / wheel dust wake emitted behind moving ground units.
   */
  spawnTrackDust(worldX, worldY) {
    return this._withDeterministicRng(() => {
      const ps = new ParticleSystem({
        duration: 0.45,
        looping: false,
        startLife: new IntervalValue(0.35, 0.65),
        startSpeed: new IntervalValue(6, 18),
        startSize: new IntervalValue(10, 18),
        startColor: new ConstantColor(new QVec4(0.55, 0.48, 0.38, 0.42)),
        worldSpace: true,
        maxParticle: 10,
        emissionOverTime: new ConstantValue(0),
        emissionBursts: [{ time: 0, count: new ConstantValue(6), cycle: 1, interval: 0.01, probability: 1 }],
        shape: new CircleEmitter({ radius: 8, arc: Math.PI * 2 }),
        material: this._materials.smoke,
        renderMode: RenderMode.BillBoard,
        behaviors: [
          new ForceOverLife(new ConstantValue(8), new ConstantValue(12), new ConstantValue(0)),
          new SizeOverLife(new PiecewiseBezier([[new Bezier(0.6, 1.1, 1.4, 1.8), 0]])),
          new ColorOverLife(
            new Gradient(
              [[new QVec3(0.52, 0.46, 0.37), 0], [new QVec3(0.38, 0.34, 0.28), 1]],
              [[0.42, 0], [0.0, 1]]
            )
          )
        ]
      });
      return this._registerSystem(ps, { x: worldX, y: -worldY, z: 32 }, 0.78);
    });
  }

  /**
   * 5. Persistent thick black smoke plume attached to units whose engine bit in aDamageMask > 0.
   */
  syncEngineSmokeEmitters(damagedEngineUnits) {
    const activeUids = new Set();
    for (const item of damagedEngineUnits) {
      activeUids.add(item.uid);
      let ps = this._engineSmokeByUid.get(item.uid);
      if (!ps) {
        ps = this._withDeterministicRng(() => {
          const isSevere = item.engineState >= 2;
          return new ParticleSystem({
            duration: 2.0,
            looping: true,
            startLife: new IntervalValue(0.9, 1.5),
            startSpeed: new IntervalValue(14, 28),
            startSize: new IntervalValue(isSevere ? 12 : 9, isSevere ? 24 : 17),
            startColor: new ConstantColor(new QVec4(0.10, 0.09, 0.09, isSevere ? 0.78 : 0.56)),
            worldSpace: true,
            maxParticle: 24,
            emissionOverTime: new ConstantValue(isSevere ? 11 : 6),
            shape: new CircleEmitter({ radius: 4, arc: Math.PI * 2 }),
            material: this._materials.smoke,
            renderMode: RenderMode.BillBoard,
            behaviors: [
              new ForceOverLife(new ConstantValue(10), new ConstantValue(26), new ConstantValue(0)),
              new SizeOverLife(new PiecewiseBezier([[new Bezier(0.5, 1.0, 1.6, 2.2), 0]])),
              new ColorOverLife(
                new Gradient(
                  [
                    [new QVec3(isSevere ? 0.32 : 0.14, isSevere ? 0.14 : 0.12, 0.08), 0],
                    [new QVec3(0.08, 0.08, 0.09), 0.32],
                    [new QVec3(0.05, 0.05, 0.06), 1]
                  ],
                  [[0.75, 0], [0.55, 0.5], [0.0, 1]]
                )
              )
            ]
          });
        });
        this._registerSystem(ps, { x: item.x + 6, y: -(item.y - 10), z: 50 }, null);
        this._engineSmokeByUid.set(item.uid, ps);
      } else {
        ps.emitter.position.set(item.x + 6, -(item.y - 10), 50);
      }
    }

    for (const [uid, ps] of this._engineSmokeByUid.entries()) {
      if (!activeUids.has(uid)) {
        this._removeSystem(ps);
        this._engineSmokeByUid.delete(uid);
      }
    }
  }

  /**
   * Advance all batched particle emitters & flash light decay by exact fixed `dt` seconds.
   */
  step(dt = 1 / 60) {
    // Advance dynamic flash lights
    for (let i = this.activeFlashLights.length - 1; i >= 0; i--) {
      const fl = this.activeFlashLights[i];
      fl.remaining -= dt;
      if (fl.remaining <= 0) this.activeFlashLights.splice(i, 1);
    }

    // Expire finished one-shot emitters so particle pool never leaks
    for (let i = this._transientSystems.length - 1; i >= 0; i--) {
      const t = this._transientSystems[i];
      t.remaining -= dt;
      if (t.remaining <= 0) {
        this._removeSystem(t.ps);
        this._transientSystems.splice(i, 1);
      }
    }

    this._withDeterministicRng(() => {
      this.batchedRenderer.update(dt);
    });
  }

  getActiveSystemCount() {
    return this._systems.size;
  }

  dispose() {
    for (const ps of [...this._systems]) {
      this._removeSystem(ps);
    }
    this._engineSmokeByUid.clear();
    this._transientSystems.length = 0;
    this.activeFlashLights.length = 0;

    if (this.batchedRenderer.parent) {
      this.batchedRenderer.parent.remove(this.batchedRenderer);
    }
    if (this.batchedRenderer.batches) {
      for (const batch of [...this.batchedRenderer.batches]) {
        if (batch.geometry) batch.geometry.dispose();
        if (batch.material && !Object.values(this._materials).includes(batch.material)) {
          batch.material.dispose();
        }
      }
    }
    for (const mat of Object.values(this._materials)) mat.dispose();
    for (const tex of Object.values(this._textures)) tex.dispose();
  }
}

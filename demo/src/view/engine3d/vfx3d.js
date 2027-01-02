// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Stage 3: GPU Billboard & Ribbon Particle Engine
// Renders ALL combat fireballs, ragged oily black smoke, star muzzle flashes,
// velocity-stretched incandescent tracer ribbons, ricochet spark fans, rocket
// contrails, scorch decals, ambient ruin smoke & rain/ash via 2 GPU batches:
//   1) Alpha-Blended Dark Pass  (smoke, dirt clods, dust, ground scorch, contrails)
//   2) Additive Hot Pass        (flashes, flames, tracers, sparks, embers, EW arcs)
// ZERO 3D spheres, ZERO yellow projectile cones, ZERO blocky cube smoke!
// ═══════════════════════════════════════════════════════════════════════════

const FLOATS_PER_VERT = 9; // aPos(3), aUv(2), aCol(4)
const STRIDE_BYTES = FLOATS_PER_VERT * 4;
const MAX_QUADS_PER_PASS = 2048;
const MAX_PARTICLES = 760;
const MAX_SMOKE_PARTICLES = 96; // Cap billowing opaque smoke puffs so dense street firefights stay crisp & legible!
const MAX_LOWPOLY_SPARKS = 192;
const MAX_LOWPOLY_PUFFS = 64;
const MAX_LOWPOLY_RIBBONS = 96;
const MAX_FRAME_RIBBON_SLOTS = 256;

// Solid white texel at center of Q2 (x=128, y=384 in 512x512 vfxAtlas -> rgba=(255,255,255,255))
// Enables flat-shaded 3D faceted low-poly puffs & ragged angular ribbons with 0 new shaders & 0 new samplers!
const SOLID_UV_U = 0.25;
const SOLID_UV_V = 0.75;

// 8 faces of a unit low-poly octahedron (CCW indices into 6-vertex array: 0:+Y, 1:-Y, 2:+X, 3:-X, 4:+Z, 5:-Z)
const OCTA_FACES = Object.freeze([
  0, 4, 2,  0, 2, 5,  0, 5, 3,  0, 3, 4,
  1, 2, 4,  1, 5, 2,  1, 3, 5,  1, 4, 3
]);

// 2x2 Quadrant UVs inside 512x512 vfxAtlas:
//   Q0 (0,0): Billowing ragged oily smoke puff
//   Q1 (1,0): Ragged incandescent explosion fireball
//   Q2 (0,1): Sharp star-cross muzzle flash & shock glare
//   Q3 (1,1): Stretched glowing tracer / spark ribbon
const QUAD_UV = [
  [0.01, 0.01, 0.49, 0.49], // 0: smoke
  [0.51, 0.01, 0.99, 0.49], // 1: fireball
  [0.01, 0.51, 0.49, 0.99], // 2: muzzle star
  [0.51, 0.51, 0.99, 0.99]  // 3: stretched spark/tracer ribbon
];
const SOLID_QUAD_UV = Object.freeze([SOLID_UV_U, SOLID_UV_V, SOLID_UV_U, SOLID_UV_V]);

// Stage 3: Low flush ground scorch offsets above compressed road stack (max road detail = +0.037)
// Eliminates levitation on shallow SquadCam horizon while polygonOffset(-1.5, -1.5) prevents any Z-fighting!
export const CRATER_Y_OFFSET_GROUND = 0.040;
export const CRATER_Y_OFFSET_ROAD = 0.046;

// Frozen pre-allocated crater/scorch layer descriptors (ZERO per-frame object allocations)
// Warm gunpowder-soot & scorched-earth transition on dark wet asphalt (strictly R >= G >= B, zero light-grey washbasin ring!).
const SCORCH_LAYERS_CRATER = Object.freeze([
  Object.freeze({ scale: 1.98, rotOff: 0, yOff: 0, r: 0.092, g: 0.085, b: 0.076, aMul: 0.32 }),
  Object.freeze({ scale: 1.22, rotOff: 0.60, yOff: 0.0015, r: 0.060, g: 0.055, b: 0.050, aMul: 0.26 })
]);
const SCORCH_LAYERS_CRATER_EARTH = Object.freeze([
  Object.freeze({ scale: 1.88, rotOff: 0, yOff: 0, r: 0.036, g: 0.026, b: 0.015, aMul: 0.48 }),
  Object.freeze({ scale: 1.24, rotOff: 0.62, yOff: 0.0015, r: 0.020, g: 0.014, b: 0.008, aMul: 0.56 })
]);
const SCORCH_LAYERS_SOFT = Object.freeze([
  Object.freeze({ scale: 1.56, rotOff: 0.0,  yOff: 0.0000, r: 0.12,  g: 0.11,  b: 0.10,  aMul: 0.44 }),
  Object.freeze({ scale: 1.02, rotOff: 0.85, yOff: 0.0015, r: 0.07,  g: 0.065, b: 0.06,  aMul: 0.64 }),
  Object.freeze({ scale: 0.56, rotOff: 1.72, yOff: 0.0030, r: 0.035, g: 0.032, b: 0.030, aMul: 0.80 })
]);
const DEFAULT_EYE_POS = Object.freeze([0, 12, 12]);

export class VfxSystem3D {
  constructor(gl) {
    this.gl = gl;
    this._alphaData = new Float32Array(MAX_QUADS_PER_PASS * 6 * FLOATS_PER_VERT);
    this._addData = new Float32Array(MAX_QUADS_PER_PASS * 6 * FLOATS_PER_VERT);
    // Dedicated 4-slot GPU VBO ring so per-frame bufferSubData never contends with an in-flight D3D11 VBO (ZERO VRAM reallocation!)
    this._vboRingCursor = 0;
    this._vboAlphaRing = [];
    this._vboAddRing = [];
    if (gl) {
      for (let ri = 0; ri < 4; ri++) {
        const ba = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, ba);
        gl.bufferData(gl.ARRAY_BUFFER, this._alphaData.byteLength, gl.DYNAMIC_DRAW);
        this._vboAlphaRing.push(ba);
        const bd = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, bd);
        gl.bufferData(gl.ARRAY_BUFFER, this._addData.byteLength, gl.DYNAMIC_DRAW);
        this._vboAddRing.push(bd);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    this._vboAlpha = this._vboAlphaRing[0] || null;
    this._vboAdd = this._vboAddRing[0] || null;
    this._vbo = this._vboAlpha;
    this._alphaCount = 0;
    this._addCount = 0;
    this._alphaRef = { val: 0 };
    this._addRef = { val: 0 };

    this._particles = [];
    this._scorchRevision = 0;
    this._scorchMarks = []; // Persistent dark ground char marks under craters/explosions
    this._frameRibbons = []; // Instant per-frame velocity ribbons (tracers, fiber wire, flares)
    // Shared pre-allocated zero-GC frame-ribbon/billboard scratch pool (0 object allocs in render()!)
    this._frameRibbonPool = Array.from({ length: MAX_FRAME_RIBBON_SLOTS }, () => ({
      billboard: false,
      x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0, width: 0.05,
      x: 0, y: 0, z: 0, size: 0.2, quadIdx: 2, rot: 0,
      r: 1, g: 1, b: 1, a: 1, additive: true, nearFadeShaft: false, _nearFaded: false
    }));
    this._frameRibbonPoolCursor = 0;

    // ── Shared Zero-GC Low-Poly Weapon VFX Pools (sparks, faceted 3D smoke puffs, ragged smoke ribbons) ──
    this._lpSparks = Array.from({ length: MAX_LOWPOLY_SPARKS }, () => ({
      active: false,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      drag: 2.0, grav: 6.5, floorY: 0.02,
      age: 0, life: 0.14,
      w0: 0.032, w1: 0.010, lenSec: 0.042,
      r0: 1.0, g0: 0.92, b0: 0.62,
      r1: 1.0, g1: 0.36, b1: 0.05,
      a0: 1.0, tag: 0
    }));
    this._lpSparkCursor = 0;
    this._lpSparkActiveCount = 0;

    this._lpSmokePuffs = Array.from({ length: MAX_LOWPOLY_PUFFS }, () => ({
      active: false,
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      drag: 2.4, grav: -0.10, floorY: 0.04,
      age: 0, life: 0.50,
      size0: 0.08, size1: 0.24,
      yaw: 0, pitch: 0, roll: 0, vyaw: 1.2, vpitch: 0.7,
      sx: 1.0, sy: 0.88, sz: 1.08,
      r0: 0.30, g0: 0.31, b0: 0.33,
      r1: 0.20, g1: 0.21, b1: 0.23,
      a0: 0.46, tag: 0
    }));
    this._lpSmokeCursor = 0;
    this._lpSmokeActiveCount = 0;

    this._lpRibbons = Array.from({ length: MAX_LOWPOLY_RIBBONS }, () => ({
      active: false,
      x0: 0, y0: 0, z0: 0, x1: 0, y1: 0, z1: 0,
      vx: 0, vy: 0.12, vz: 0,
      age: 0, life: 0.38,
      w0: 0.04, w1: 0.10,
      jag0: 0, jag1: 0,
      r0: 0.76, g0: 0.78, b0: 0.80,
      r1: 0.48, g1: 0.50, b1: 0.52,
      a0: 0.58, tag: 0
    }));
    this._lpRibbonCursor = 0;
    this._lpRibbonActiveCount = 0;

    // Pre-allocated scratch buffers for faceted low-poly octahedron rendering (0 GC in render()!)
    this._octVerts = new Float32Array(18);
    this._lpLifetimeSpawns = { sparks: 0, puffs: 0, ribbons: 0 };

    this._poiBeacons = Array.from({ length: 24 }, () => ({
      x: 0, y: 0, z: 0, height: 2.6, r: 1, g: 0.72, b: 0.18, alpha: 0.6, phase: 0, radius: 0.50
    }));
    this._poiBeaconCount = 0;
    this._lastPoiBeaconCount = 0;
    // Pre-allocated 128-slot ring pool for live armored vehicle track & heavy tire trail decals (0 GC in render()!)
    this._trackDecals = Array.from({ length: 128 }, () => ({
      active: false, x: 0, y: 0, z: 0, cosY: 1, sinY: 0, halfLen: 0.28, gauge: 0.34, halfW: 0.085,
      r: 0.10, g: 0.09, b: 0.08, alpha: 0.58, ageSec: 0, maxAgeSec: 120
    }));
    this._trackDecalCursor = 0;
    this._activeTrackDecalCount = 0;
    // Step 5/8: Pre-allocated 24-slot pool for wind-swaying snapped street cables (0 GC in render()!)
    this._swayCables = Array.from({ length: 24 }, () => ({
      x: 0, y: 0, z: 0, len: 1.2, phase: 0, sx: 1, sz: 0, spark: false
    }));
    this._swayCableCount = 0;
    this._lastScorchQuads = 0;
    // Stage 2 + 5.4a: Pre-allocated zero-GC flat ground dust shockwave rings (0.35–0.56s) & ballistic concrete/earth clods
    this._groundDustRings = Array.from({ length: 24 }, () => ({
      active: false, x: 0, y: 0, z: 0, age: 0, life: 0.44, r0: 0.24, r1: 1.95, w0: 0.22, w1: 0.52, rot: 0, seed: 1
    }));
    this._heImpactSeq = 0;
    this._groundDustRingCursor = 0;
    this._activeDustRingsCount = 0;
    this._totalDustRingsSpawned = 0;
    this._concreteChips = Array.from({ length: 64 }, () => ({
      active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, floorY: 0,
      yaw: 0, pitch: 0, vyaw: 0, vpitch: 0,
      radius: 0.10, sx: 1.2, sy: 0.72, sz: 0.9,
      r: 0.54, g: 0.52, b: 0.48, age: 0, life: 1.35, bounces: 0, landed: false
    }));
    this._concreteChipCursor = 0;
    this._activeConcreteChipsCount = 0;
    this._totalConcreteChipsSpawned = 0;
    this._landedConcreteChipsCount = 0;
    this._airborneConcreteChipsCount = 0;
    this._floatingConcreteChipsCount = 0;
    this._whiteFlatDebrisCount = 0;
    this._stage2TelemetryOut = {
      activeDustRings: 0,
      totalDustRingsSpawned: 0,
      activeConcreteChips: 0,
      totalConcreteChipsSpawned: 0,
      landedConcreteChips: 0,
      airborneConcreteChips: 0,
      floatingConcreteChips: 0,
      whiteFlatDebrisCount: 0,
      scorchCount: 0,
      scorchCap: 28,
      lastScorchQuads: 0
    };
    // Stage 3: Pre-allocated 16-slot per-frame flat tumbling wind leaf / paper scrap pool (0 GC, 0 smoke-cap cost!)
    this._frameLeafPool = Array.from({ length: 16 }, () => ({
      x: 0, y: 0, z: 0, halfL: 0.028, halfW: 0.018, yaw: 0, pitch: 0, r: 0.42, g: 0.34, b: 0.22, a: 0.85
    }));
    this._frameLeafCount = 0;
    this._lastRenderedLeavesCount = 0;
    this._lampSparkBurstsCount = 0;
    this._mortarMuzzleBurstsCount = 0;
    this._mbtHitYellowGreenBlotchCount = 0;
    this._mbtHitSparkSmokeTriggered = false;
    this._moveDustParticlesSpawned = 0;
    this._seed = 13371;

    // Queue 11: Pre-allocated zero-GC organic 3D multi-segment curved flame hearth pool & spine scratch buffers
    this._organicHearths = Array.from({ length: 32 }, () => ({
      x: 0, y: 0, z: 0,
      rx: 0.4, rz: 0.4, height: 0.8,
      leanX: 0, leanZ: 0,
      tongues: 6, intensity: 1.0,
      smokeTransition: false, isWindowPocket: false,
      seed: 1, alpha: 1.0
    }));
    this._organicHearthCount = 0;
    this._lastOrganicHearthCount = 0;
    this._flameSpineL = new Float32Array(15); // 5 rows * 3 coords
    this._flameSpineR = new Float32Array(15);
  }

  _rnd() {
    this._seed = (Math.imul(this._seed, 1664525) + 1013904223) >>> 0;
    return this._seed / 4294967296;
  }

  reset() {
    this._particles.length = 0;
    this._scorchRevision++;
    this._scorchMarks.length = 0;
    this._frameRibbons.length = 0;
    this._frameRibbonPoolCursor = 0;
    this._organicHearthCount = 0;
    for (let i = 0; i < this._lpSparks.length; i++) this._lpSparks[i].active = false;
    for (let i = 0; i < this._lpSmokePuffs.length; i++) this._lpSmokePuffs[i].active = false;
    for (let i = 0; i < this._lpRibbons.length; i++) this._lpRibbons[i].active = false;
    this._lpSparkCursor = 0;
    this._lpSparkActiveCount = 0;
    this._lpSmokeCursor = 0;
    this._lpSmokeActiveCount = 0;
    this._lpRibbonCursor = 0;
    this._lpRibbonActiveCount = 0;
    this._lpLifetimeSpawns.sparks = 0;
    this._lpLifetimeSpawns.puffs = 0;
    this._lpLifetimeSpawns.ribbons = 0;
    this._poiBeaconCount = 0;
    this._lastPoiBeaconCount = 0;
    for (let i = 0; i < this._trackDecals.length; i++) {
      this._trackDecals[i].active = false;
    }
    this._trackDecalCursor = 0;
    this._activeTrackDecalCount = 0;
    this._swayCableCount = 0;
    this._lastScorchQuads = 0;
    this._totalGroundScorchesRecorded = 0;
    for (let i = 0; i < this._groundDustRings.length; i++) this._groundDustRings[i].active = false;
    this._groundDustRingCursor = 0;
    this._activeDustRingsCount = 0;
    this._totalDustRingsSpawned = 0;
    this._heImpactSeq = 0;
    for (let i = 0; i < this._concreteChips.length; i++) this._concreteChips[i].active = false;
    this._concreteChipCursor = 0;
    this._activeConcreteChipsCount = 0;
    this._totalConcreteChipsSpawned = 0;
    this._landedConcreteChipsCount = 0;
    this._airborneConcreteChipsCount = 0;
    this._floatingConcreteChipsCount = 0;
    this._whiteFlatDebrisCount = 0;
    this._frameLeafCount = 0;
    this._lastRenderedLeavesCount = 0;
    this._lampSparkBurstsCount = 0;
    this._mortarMuzzleBurstsCount = 0;
    this._mbtHitYellowGreenBlotchCount = 0;
    this._mbtHitSparkSmokeTriggered = false;
    this._moveDustParticlesSpawned = 0;
  }

  dispose() {
    if (this.gl) {
      if (Array.isArray(this._vboAlphaRing)) {
        for (let i = 0; i < this._vboAlphaRing.length; i++) {
          if (this._vboAlphaRing[i]) this.gl.deleteBuffer(this._vboAlphaRing[i]);
        }
        this._vboAlphaRing.length = 0;
      } else if (this._vboAlpha) {
        this.gl.deleteBuffer(this._vboAlpha);
      }
      if (Array.isArray(this._vboAddRing)) {
        for (let i = 0; i < this._vboAddRing.length; i++) {
          if (this._vboAddRing[i]) this.gl.deleteBuffer(this._vboAddRing[i]);
        }
        this._vboAddRing.length = 0;
      } else if (this._vboAdd) {
        this.gl.deleteBuffer(this._vboAdd);
      }
      this._vboAlpha = null;
      this._vboAdd = null;
      this._vbo = null;
    }
    this.reset();
  }

  _countAllSmokePuffs() {
    let smokeN = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const ep = this._particles[i];
      if (ep && ep.quad === 0 && !ep.additive) smokeN++;
    }
    for (let i = 0; i < this._lpSmokePuffs.length; i++) {
      if (this._lpSmokePuffs[i].active) smokeN++;
    }
    return smokeN;
  }

  _pushParticle(p) {
    // Cap opaque smoke clouds independently so back-to-back grenades/RPGs never turn street corridors into grey soup
    if (p && p.quad === 0 && !p.additive) {
      let smokeN = 0;
      let oldestSmokeIdx = -1;
      for (let i = 0; i < this._particles.length; i++) {
        const ep = this._particles[i];
        if (ep && ep.quad === 0 && !ep.additive) {
          smokeN++;
          if (oldestSmokeIdx === -1) oldestSmokeIdx = i;
        }
      }
      for (let i = 0; i < this._lpSmokePuffs.length; i++) {
        if (this._lpSmokePuffs[i].active) smokeN++;
      }
      if (smokeN >= MAX_SMOKE_PARTICLES && oldestSmokeIdx >= 0) {
        this._particles.splice(oldestSmokeIdx, 1);
      }
    }
    if (this._particles.length >= MAX_PARTICLES) {
      // Evict oldest particle cleanly (ring-style)
      this._particles.shift();
    }
    this._particles.push(p);
  }

  getDenseCombatStats() {
    let smokeCount = 0;
    let hotCount = 0;
    let smokeMaxY = 0;
    let smokeMinSize = Infinity;
    let smokeMaxSize = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const p = this._particles[i];
      if (!p) continue;
      if (p.quad === 0 && !p.additive) {
        smokeCount++;
        if (p.y > smokeMaxY) smokeMaxY = p.y;
        const t = p.life > 0 ? Math.min(1, p.age / p.life) : 0;
        const sz = p.size0 + (p.size1 - p.size0) * t;
        if (sz < smokeMinSize) smokeMinSize = sz;
        if (sz > smokeMaxSize) smokeMaxSize = sz;
      } else if (p.additive) {
        hotCount++;
      }
    }
    for (let i = 0; i < this._lpSmokePuffs.length; i++) {
      const lp = this._lpSmokePuffs[i];
      if (!lp.active) continue;
      smokeCount++;
      if (lp.y > smokeMaxY) smokeMaxY = lp.y;
      const t = lp.life > 0 ? Math.min(1, lp.age / lp.life) : 0;
      const sz = lp.size0 + (lp.size1 - lp.size0) * t;
      if (sz < smokeMinSize) smokeMinSize = sz;
      if (sz > smokeMaxSize) smokeMaxSize = sz;
    }
    for (let i = 0; i < this._lpSparks.length; i++) {
      if (this._lpSparks[i].active) hotCount++;
    }
    return {
      particleCount: this._particles.length + this._lpSparkActiveCount + this._lpSmokeActiveCount + this._lpRibbonActiveCount,
      smokeCount,
      hotCount,
      scorchCount: this._scorchMarks.length,
      maxParticles: MAX_PARTICLES,
      maxSmoke: MAX_SMOKE_PARTICLES,
      smokeMaxY: +smokeMaxY.toFixed(2),
      smokeMinSize: smokeMinSize < Infinity ? +smokeMinSize.toFixed(2) : 0,
      smokeMaxSize: +smokeMaxSize.toFixed(2),
      lastCanisterMeta: this._lastSmokeCanisterMeta || null,
      lowPolySparksActive: this._lpSparkActiveCount,
      lowPolyPuffsActive: this._lpSmokeActiveCount,
      lowPolyRibbonsActive: this._lpRibbonActiveCount,
      whiteFlatDebrisCount: this._whiteFlatDebrisCount || 0
    };
  }

  getLowPolyPoolTelemetry() {
    let activeSparks = 0;
    let activePuffs = 0;
    let activeRibbons = 0;
    for (let i = 0; i < this._lpSparks.length; i++) {
      if (this._lpSparks[i].active && this._lpSparks[i].tag !== 3) activeSparks++;
    }
    for (let i = 0; i < this._lpSmokePuffs.length; i++) {
      if (this._lpSmokePuffs[i].active) activePuffs++;
    }
    for (let i = 0; i < this._lpRibbons.length; i++) {
      if (this._lpRibbons[i].active) activeRibbons++;
    }
    return {
      vboSubDataReady: Boolean(this._vboAlpha && this._vboAdd),
      maxSparks: MAX_LOWPOLY_SPARKS,
      maxPuffs: MAX_LOWPOLY_PUFFS,
      maxRibbons: MAX_LOWPOLY_RIBBONS,
      maxSmoke: MAX_SMOKE_PARTICLES,
      activeSparks,
      activePuffs,
      activeRibbons,
      activeLegacyParticles: this._particles.length,
      totalSmokeCount: this._countAllSmokePuffs(),
      lifetimeSpawns: { ...this._lpLifetimeSpawns }
    };
  }

  // Static depressions already carry their own soot. Keep fresh embers,
  // but never bridge an existing hollow with a flat scorch sprite.
  overlapsBakedBowl(x, z) {
    const bowls = this.bakedRoadCraters;
    if (!bowls) return false;
    for (let i = 0; i < bowls.length; i++) {
      const cr = bowls[i];
      if (Math.hypot(x - cr.cx, z - cr.cz) < .75) return true;
    }
    return false;
  }

  addGroundScorch(x, y, z, radius = 1.1, opts = null) {
    this._scorchRevision++;
    const isHeavy = Boolean(opts?.heavy || (!opts?.soft && radius >= 1.35));
    const isCrater = Boolean(opts?.crater === false ? false : (opts?.crater || isHeavy || radius >= 0.95));
    const onRoad = Boolean(opts?.onRoad);
    const resolvedSurface = opts?.surfaceKind ||
      (typeof this.classifySurfaceAt === 'function' ? this.classifySurfaceAt(x, z) : (onRoad ? 'asphalt' : null));
    const yOffset = Number.isFinite(opts?.yOffset)
      ? opts.yOffset
      : ((onRoad || resolvedSurface === 'asphalt') ? CRATER_Y_OFFSET_ROAD : CRATER_Y_OFFSET_GROUND);
    const targetRad = isHeavy
      ? Math.min(1.42, Math.max(0.86, radius * 0.78))
      : isCrater
        ? Math.min(1.18, Math.max(0.68, radius * 0.70))
        : Math.min(0.86, Math.max(0.46, radius * 0.60));
    const baseAlpha = isHeavy ? 0.88 : isCrater ? 0.78 : 0.48;
    const maxAlpha = isHeavy ? 0.94 : isCrater ? 0.88 : 0.58;
    // Deduplicate overlapping scorch/crater marks on the same blast tile so repeated hits never stack into a hard black blotch
    for (let i = 0; i < this._scorchMarks.length; i++) {
      const sc = this._scorchMarks[i];
      if (Math.hypot(sc.x - x, sc.z - z) < (isCrater && sc.crater ? .75 : .55)) {
        sc.revision=this._scorchRevision;
        sc.radius = Math.min(1.62, Math.max(sc.radius, targetRad * 1.06));
        sc.alpha = Math.min(maxAlpha, Math.max(sc.alpha + 0.06, baseAlpha));
        sc.crater = Boolean(sc.crater || isCrater);
        sc.heavy = Boolean(sc.heavy || isHeavy);
        sc.onRoad = Boolean(sc.onRoad || onRoad);
        if (resolvedSurface) sc.surfaceKind = resolvedSurface;
        sc.yOffset = Math.max(sc.yOffset || 0, yOffset);
        sc.baseY = y;
        sc.y = Math.max(sc.y, y + sc.yOffset);
        return;
      }
    }
    const isStaticPreBattle = Boolean(opts?.staticPreBattle);
    this._scorchMarks.push({
      x,
      revision: this._scorchRevision,
      y: y + yOffset,
      baseY: y,
      yOffset,
      z,
      radius: targetRad,
      rot: this._rnd() * Math.PI * 2,
      alpha: baseAlpha,
      crater: isCrater,
      heavy: isHeavy,
      onRoad,
      surfaceKind: resolvedSurface,
      staticPreBattle: isStaticPreBattle,
      emberLifeSec: isStaticPreBattle ? 0 : (isCrater ? (isHeavy ? 15.0 : 12.0) : 0),
      emberAccum: 0.45 + this._rnd() * 0.65
    });
    this._totalGroundScorchesRecorded = (this._totalGroundScorchesRecorded || 0) + 1;
    // Ring cap <= 28 ground craters/scorches (persists across turns until match reset!)
    if (this._scorchMarks.length > 28) {
      this._scorchMarks.shift();
    }
  }

  decayCraterEmbersOnTurn() {
    for (let i = 0; i < this._scorchMarks.length; i++) {
      const sc = this._scorchMarks[i];
      if (sc && sc.emberLifeSec > 0) {
        sc.emberLifeSec = Math.max(0, sc.emberLifeSec - 7.5);
      }
    }
  }

  getStats() {
    let craterCount = 0;
    let heavyCraterCount = 0;
    let minCraterYOffset = Infinity;
    let maxCraterYOffset = 0;
    for (let i = 0; i < this._scorchMarks.length; i++) {
      const sc = this._scorchMarks[i];
      if (!sc) continue;
      if (sc.crater) craterCount++;
      if (sc.heavy) heavyCraterCount++;
      const yo = Number.isFinite(sc.yOffset) ? sc.yOffset : 0;
      if (yo < minCraterYOffset) minCraterYOffset = yo;
      if (yo > maxCraterYOffset) maxCraterYOffset = yo;
    }
    const last = this._scorchMarks.length > 0 ? this._scorchMarks[this._scorchMarks.length - 1] : null;
    return {
      scorchCount: this._scorchMarks.length,
      craterCount,
      heavyCraterCount,
      minCraterYOffset: this._scorchMarks.length > 0 ? minCraterYOffset : 0,
      maxCraterYOffset,
      lastScorchQuads: this._lastScorchQuads || 0,
      lastCrater: last ? {
        x: last.x,
        y: last.y,
        baseY: last.baseY,
        yOffset: last.yOffset,
        z: last.z,
        radius: last.radius,
        alpha: last.alpha,
        crater: last.crater,
        heavy: last.heavy,
        onRoad: last.onRoad
      } : null,
      particleCount: this._particles.length,
      frameRibbonCount: this._frameRibbons.length
    };
  }

  /**
   * Stage 2 + 5.4a: Low flat expanding asphalt/surface dust shockwave ring (0.38–0.58s, 0 GC, 0 new shaders, 0 smoke-cap cost).
   */
  spawnGroundDustRing(x, y, z, scale = 1.0) {
    const s = Math.max(0.65, Math.min(2.25, Number(scale) || 1.0));
    const slot = this._groundDustRings[this._groundDustRingCursor++ % this._groundDustRings.length];
    const seq = this._totalDustRingsSpawned + 1;
    const detSeed = ((Math.imul(Math.round(x * 73), 73856093) ^ Math.imul(Math.round(z * 73), 19349663) ^ Math.imul(seq, 83492791)) >>> 0) || 1;
    slot.active = true;
    slot.x = x;
    slot.y = y + 0.044;
    slot.z = z;
    slot.age = 0;
    slot.life = Math.min(0.62, 0.44 + Math.max(0, s - 1.0) * 0.12);
    slot.r0 = 0.18 * s;
    slot.r1 = 1.38 * s;
    slot.w0 = 0.24 * s;
    slot.w1 = 0.62 * s;
    slot.rot = ((detSeed & 1023) / 1024) * Math.PI * 2;
    slot.seed = detSeed;
    this._totalDustRingsSpawned = seq;
  }

  /**
   * Deterministic multi-layered asymmetric HE explosion dust/smoke cloud (mortar, RGD frag, VOG drop):
   * - Dense central dust/gunpowder core rising +0.15..0.95 m (zero hollow hole in center)
   * - Ragged ground-hugging puffs across varied radii (0.20x..1.15x), jittered angles (±0.28 rad),
   *   varied puff scales (0.55x..1.75x), and varied alpha fade rates (zero 10-12 sphere daisy ring!).
   */
  _spawnAsymmetricHeDustCloud(x, floorY, z, opts = null) {
    const baseR = Number(opts?.baseRadiusM) || 0.76;
    const baseSize = Number(opts?.baseSizeM) || 0.34;
    const wVx = Number(opts?.windVx) || 0;
    const wVz = Number(opts?.windVz) || 0;
    const bnx = Number(opts?.bnx) || 0;
    const bnz = Number(opts?.bnz) || 0;
    const isHeavy = Boolean(opts?.isMortar);
    const seq = ++this._heImpactSeq;
    let h = ((Math.imul(Math.round(x * 97), 73856093) ^ Math.imul(Math.round(z * 97), 19349663) ^ Math.imul(seq, 2654435761)) >>> 0) || 1337;
    const nextDet = () => {
      h = (Math.imul(h ^ (h >>> 15), 2246822519) + 3266489917) >>> 0;
      return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
    };
    const baseYaw = nextDet() * Math.PI * 2;

    // Layer A: Dense central rising dust & gunpowder smoke core (+0.15..0.95 m vertical rise, fills center)
    const coreCnt = isHeavy ? 4 : 3;
    for (let c = 0; c < coreCnt; c++) {
      const cf = c / Math.max(1, coreCnt - 1);
      const ang = baseYaw + c * 2.24 + (nextDet() - 0.5) * 0.56;
      const rad = (0.02 + 0.13 * nextDet()) * baseR;
      const scaleMul = 0.78 + 0.88 * (1 - cf * 0.35) * (0.65 + 0.55 * nextDet());
      const yLift = 0.15 + cf * 0.42 + nextDet() * 0.14;
      const vy = (isHeavy ? 0.95 : 0.72) + cf * 1.05 + nextDet() * 0.35;
      const shade = isHeavy ? (0.17 + cf * 0.10 + nextDet() * 0.04) : (0.28 + cf * 0.10 + nextDet() * 0.05);
      this._pushParticle({
        x: x + Math.cos(ang) * rad + bnx * 0.03,
        y: floorY + yLift,
        z: z + Math.sin(ang) * rad + bnz * 0.03,
        vx: Math.cos(ang) * (0.16 + 0.22 * nextDet()) + bnx * 0.20 + wVx * (0.45 + 0.35 * cf),
        vy,
        vz: Math.sin(ang) * (0.16 + 0.22 * nextDet()) + bnz * 0.20 + wVz * (0.45 + 0.35 * cf),
        drag: 1.75 + 0.45 * nextDet(),
        grav: -0.14,
        floorY: floorY + 0.04,
        age: 0,
        life: (isHeavy ? 0.86 : 0.72) + cf * 0.34 + nextDet() * 0.24,
        size0: baseSize * 0.76 * scaleMul,
        size1: baseSize * (isHeavy ? 2.45 : 2.10) * scaleMul,
        rot: nextDet() * 6.283,
        vrot: (nextDet() - 0.5) * 1.15,
        quad: 0,
        additive: false,
        ribbon: false,
        isHeDustCloud: true,
        r0: shade * 1.10, g0: shade * 1.03, b0: shade * 0.94,
        r1: shade * 0.82, g1: shade * 0.80, b1: shade * 0.78,
        a0: 0.80 - cf * 0.12,
        a1: 0.0
      });
    }

    // Layer B: Ragged asymmetric ground-hugging blast lobes across varied radii (0.20x..1.15x) & scales (0.55x..1.75x)
    const lobeCnt = isHeavy ? 9 : 8;
    for (let k = 0; k < lobeCnt; k++) {
      // Permuted radial band index so neighboring angles sit at starkly different radii (breaks all ring symmetry!)
      const bandIdx = (k * 3 + (seq & 1 ? 1 : 2)) % lobeCnt;
      const radFrac = 0.20 + 0.95 * ((bandIdx + 0.18 + 0.64 * nextDet()) / Math.max(1, lobeCnt - 0.2));
      const rad = Math.min(1.15, Math.max(0.20, radFrac)) * baseR;
      const jitter = (nextDet() - 0.5) * 0.56; // ±0.28 rad angular jitter
      const ang = baseYaw + (k / lobeCnt) * Math.PI * 2 + jitter;
      const scaleMul = 0.55 + 1.20 * ((0.55 * (1.18 - Math.min(1, radFrac * 0.75))) + 0.45 * nextDet());
      const clampedScale = Math.min(1.75, Math.max(0.55, scaleMul));
      const outSpd = (isHeavy ? 0.85 : 0.58) * (0.45 + 0.85 * radFrac) + nextDet() * 0.48;
      const vy = 0.14 + (1.18 - Math.min(1.0, radFrac)) * 0.48 + nextDet() * 0.22;
      const fastFade = 0.42 + 0.58 * (1.15 - Math.min(1.0, radFrac * 0.82)) * (0.65 + 0.55 * nextDet());
      const warm = (k + seq) & 1;
      const tone = (isHeavy ? 0.30 : 0.36) + 0.09 * nextDet();
      this._pushParticle({
        x: x + Math.cos(ang) * rad + bnx * 0.04,
        y: floorY + 0.06 + (1.15 - Math.min(1.0, radFrac)) * 0.16 + nextDet() * 0.07,
        z: z + Math.sin(ang) * rad + bnz * 0.04,
        vx: Math.cos(ang) * outSpd + bnx * 0.22 + wVx * 0.35,
        vy,
        vz: Math.sin(ang) * outSpd + bnz * 0.22 + wVz * 0.35,
        drag: 2.35 + 0.65 * nextDet(),
        grav: 0.26,
        floorY: floorY + 0.035,
        age: 0,
        life: (isHeavy ? 0.42 : 0.36) + 0.54 * fastFade,
        size0: baseSize * 0.62 * clampedScale,
        size1: baseSize * (isHeavy ? 1.88 : 1.68) * clampedScale,
        rot: nextDet() * 6.283,
        vrot: (nextDet() - 0.5) * 1.35,
        quad: 0,
        additive: false,
        ribbon: false,
        isHeDustCloud: true,
        isGrenadeDust: !isHeavy,
        r0: tone * (warm ? 1.12 : 1.02), g0: tone * (warm ? 1.02 : 0.98), b0: tone * (warm ? 0.88 : 0.92),
        r1: tone * 0.72, g1: tone * 0.70, b1: tone * 0.67,
        a0: Math.min(0.84, 0.48 + 0.32 * (1.1 - Math.min(0.95, radFrac * 0.7))),
        a1: 0.0
      });
    }
  }

  /**
   * Stage 2 + 5.1 + 5.4a: Dark charred asphalt/concrete/soil fragments & clods arcing ballistically and landing cleanly
   * (ZERO pale white flat angular sheets/diamonds flying across camera, 0 floating objects, 0 GC).
   */
  spawnConcreteDebrisChips(x, y, z, scale = 1.0, count = 3, realGroundY = NaN) {
    const s = Math.max(0.65, Math.min(1.65, Number(scale) || 1.0));
    const n = Math.max(2, Math.min(14, Math.round(count) || 3));
    const baseAng = this._rnd() * Math.PI * 2;
    const isHeavyFan = n >= 6;
    const trueGroundY = Number.isFinite(realGroundY) ? realGroundY : Math.min(Number.isFinite(y) ? y : 0.02, 0.22);
    const isEarthChip = typeof this.classifySurfaceAt === 'function' && this.classifySurfaceAt(x, z) === 'earth';
    for (let i = 0; i < n; i++) {
      const slot = this._concreteChips[this._concreteChipCursor++ % this._concreteChips.length];
      const ang = baseAng + (i / n) * Math.PI * 2 + (this._rnd() - 0.5) * 0.62;
      const spd = ((isHeavyFan ? 1.25 : 0.95) + this._rnd() * (isHeavyFan ? 1.55 : 0.85)) * s;
      const rad = Math.min(0.056, (0.025 + this._rnd() * (isHeavyFan ? 0.020 : 0.010)) * Math.min(1.25, s));
      const tone = 0.13 + this._rnd() * 0.08; // Dark concrete/soil clod (strictly luma < 0.24, never pale/white!)
      slot.active = true;
      slot.x = x + Math.cos(ang) * 0.14 * Math.min(1.3, s);
      slot.y = Math.max(trueGroundY + 0.06, (Number.isFinite(y) ? y : trueGroundY) + 0.06);
      slot.z = z + Math.sin(ang) * 0.14 * Math.min(1.3, s);
      slot.vx = Math.cos(ang) * spd;
      slot.vy = ((isHeavyFan ? 1.65 : 1.10) + this._rnd() * (isHeavyFan ? 1.45 : 0.55)) * s;
      slot.vz = Math.sin(ang) * spd;
      slot.floorY = trueGroundY + rad * 0.50;
      slot.yaw = this._rnd() * 6.283;
      slot.pitch = this._rnd() * 6.283;
      slot.vyaw = (this._rnd() - 0.5) * 11.0;
      slot.vpitch = (this._rnd() - 0.5) * 13.0;
      slot.radius = rad;
      slot.sx = 0.94 + this._rnd() * 0.16;
      slot.sy = 0.82 + this._rnd() * 0.16;
      slot.sz = 0.88 + this._rnd() * 0.16;
      if (isEarthChip) {
        const isTurf = (i % 3) === 0;
        slot.r = tone * (isTurf ? 1.10 : 1.20);
        slot.g = tone * (isTurf ? 1.00 : 0.92);
        slot.b = tone * (isTurf ? 0.62 : 0.58);
      } else {
        slot.r = tone * 1.04;
        slot.g = tone * 1.00;
        slot.b = tone * 0.94;
      }
      slot.age = 0;
      slot.life = (isHeavyFan ? 0.96 : 0.82) + this._rnd() * 0.24;
      slot.bounces = 0;
      slot.landed = false;
      this._totalConcreteChipsSpawned++;
    }
  }

  getStage2ImpactTelemetry() {
    const out = this._stage2TelemetryOut;
    out.activeDustRings = this._activeDustRingsCount || 0;
    out.totalDustRingsSpawned = this._totalDustRingsSpawned || 0;
    out.activeConcreteChips = this._activeConcreteChipsCount || 0;
    out.totalConcreteChipsSpawned = this._totalConcreteChipsSpawned || 0;
    out.landedConcreteChips = this._landedConcreteChipsCount || 0;
    out.airborneConcreteChips = this._airborneConcreteChipsCount || 0;
    out.floatingConcreteChips = this._floatingConcreteChipsCount || 0;
    out.whiteFlatDebrisCount = this._whiteFlatDebrisCount || 0;
    out.scorchCount = this._scorchMarks.length;
    out.scorchCap = 28;
    out.lastScorchQuads = this._lastScorchQuads || 0;
    return out;
  }

  /**
   * Stage 3: Short irregular ballast sputter sparks from the designated flickering streetlamp (pooled _lpSparks, 0 smoke cost, 0 GC!).
   */
  spawnLampFlickerSparks(x, y, z, groundY = 0) {
    const n = 2 + (this._rnd() > 0.5 ? 1 : 0);
    for (let i = 0; i < n; i++) {
      const sp = this._lpSparks[this._lpSparkCursor++ % this._lpSparks.length];
      const ang = this._rnd() * Math.PI * 2;
      const spd = 0.65 + this._rnd() * 0.95;
      sp.active = true;
      sp.x = x + (this._rnd() - 0.5) * 0.06;
      sp.y = y - 0.02;
      sp.z = z + (this._rnd() - 0.5) * 0.06;
      sp.vx = Math.cos(ang) * spd;
      sp.vy = -0.35 - this._rnd() * 0.85;
      sp.vz = Math.sin(ang) * spd;
      sp.drag = 1.6;
      sp.grav = 7.4;
      sp.floorY = groundY + 0.03;
      sp.age = 0;
      sp.life = 0.16 + this._rnd() * 0.12;
      sp.w0 = 0.026;
      sp.w1 = 0.008;
      sp.lenSec = 0.036;
      sp.r0 = 1.0; sp.g0 = 0.92; sp.b0 = 0.58;
      sp.r1 = 1.0; sp.g1 = 0.48; sp.b1 = 0.10;
      sp.a0 = 0.95;
      sp.tag = 3;
    }
    this._lampSparkBurstsCount++;
  }

  /**
   * Stage 3: Crisp electrical/glass spark shower when a streetlamp is knocked out by a nearby grenade or RPG blast (0 smoke cost, 0 GC!).
   */
  spawnLampKnockoutSparks(x, y, z, groundY = 0) {
    for (let i = 0; i < 11; i++) {
      const sp = this._lpSparks[this._lpSparkCursor++ % this._lpSparks.length];
      const ang = (i / 11) * Math.PI * 2 + (this._rnd() - 0.5) * 0.4;
      const spd = 1.15 + this._rnd() * 2.15;
      sp.active = true;
      sp.x = x + (this._rnd() - 0.5) * 0.08;
      sp.y = y - 0.02;
      sp.z = z + (this._rnd() - 0.5) * 0.08;
      sp.vx = Math.cos(ang) * spd;
      sp.vy = 0.45 + this._rnd() * 1.35;
      sp.vz = Math.sin(ang) * spd;
      sp.drag = 1.4;
      sp.grav = 8.8;
      sp.floorY = groundY + 0.03;
      sp.age = 0;
      sp.life = 0.24 + this._rnd() * 0.18;
      sp.w0 = 0.034;
      sp.w1 = 0.010;
      sp.lenSec = 0.048;
      sp.r0 = 1.0; sp.g0 = 0.96; sp.b0 = 0.72;
      sp.r1 = 1.0; sp.g1 = 0.42; sp.b1 = 0.08;
      sp.a0 = 1.0;
      sp.tag = 4;
    }
    this._lampSparkBurstsCount++;
  }

  /**
   * Stage 3: Queue a small flat wind-blown dry leaf / paper scrap for this frame (0 GC, 0 smoke-cap cost!).
   */
  queueFlatWindLeaf(x, y, z, halfL, halfW, yaw, pitch, r, g, b, a) {
    if (this._frameLeafCount >= this._frameLeafPool.length) return;
    const lf = this._frameLeafPool[this._frameLeafCount++];
    lf.x = x; lf.y = y; lf.z = z;
    lf.halfL = halfL; lf.halfW = halfW;
    lf.yaw = yaw; lf.pitch = pitch;
    lf.r = r; lf.g = g; lf.b = b; lf.a = a;
  }

  /**
   * Stage 3: Throttled wind-driven smoke/flame puff for burning car & roadside red flare,
   * strictly respecting MAX_SMOKE_PARTICLES = 96 cap (0 GC!).
   */
  spawnWindAnchorPuff(x, y, z, vx, vy, vz, size0, size1, life, r0, g0, b0, r1, g1, b1, a0, additive = false, quad = 0) {
    if (!additive && quad === 0) {
      let curSmoke = 0;
      for (let i = 0; i < this._particles.length; i++) {
        const ep = this._particles[i];
        if (ep && ep.quad === 0 && !ep.additive) curSmoke++;
      }
      if (curSmoke >= MAX_SMOKE_PARTICLES - 18) return false;
    }
    this._pushParticle({
      x, y, z,
      vx, vy, vz,
      drag: additive ? 1.8 : 0.65,
      grav: additive ? -0.8 : -0.15,
      age: 0,
      life,
      size0,
      size1,
      rot: this._rnd() * 6.283,
      vrot: (this._rnd() - 0.5) * 1.2,
      quad,
      additive,
      ribbon: false,
      r0, g0, b0,
      r1, g1, b1,
      a0,
      a1: 0.0
    });
    return true;
  }

  /**
   * Calm, thin persistent smoldering smoke wisp rising from a destroyed vehicle / EW / OP husk
   * (zero new shaders/buffers, strictly gated well inside MAX_SMOKE_PARTICLES <= 96).
   */
  spawnWreckSmolderPuff(x, y, z, phaseOffset = 0) {
    if (this._countAllSmokePuffs() > MAX_SMOKE_PARTICLES - 14) return;
    const drift = 0.09 + (this._rnd() - 0.5) * 0.06;
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.12,
      y: y + 0.32 + (this._rnd() * 0.10),
      z: z + (this._rnd() - 0.5) * 0.12,
      vx: drift + Math.sin(phaseOffset) * 0.04,
      vy: 0.56 + this._rnd() * 0.22,
      vz: 0.04 + (this._rnd() - 0.5) * 0.06,
      drag: 0.52, grav: -0.05,
      age: 0, life: 1.85 + this._rnd() * 0.45,
      size0: 0.13, size1: 0.42,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 0.65,
      quad: 0, additive: false, ribbon: false,
      r0: 0.135, g0: 0.124, b0: 0.108,
      r1: 0.24, g1: 0.23, b1: 0.21,
      a0: 0.62, a1: 0.0
    });
    if (Math.sin(phaseOffset*4)>0.22) this._pushParticle({
      x, y:y+.55, z, vx:drift, vy:.64, vz:-.065, drag:.6, grav:.1,
      age:0, life:.55, size0:.045, size1:.009, rot:0, vrot:0,
      quad:0, additive:true, ribbon:false, r0:1, g0:.38, b0:.08,
      r1:.52, g1:.14, b1:.01, a0:.85, a1:0
    });
  }

  /**
   * Fine contrail / vapor puff for FPV drones, ATGMs, and cruise missiles on flight trajectories.
   */
  spawnContrailPuff(x, y, z, dense = false) {
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.04,
      y: y + (this._rnd() - 0.5) * 0.04,
      z: z + (this._rnd() - 0.5) * 0.04,
      vx: (this._rnd() - 0.5) * 0.12 + 0.10,
      vy: 0.06 + this._rnd() * 0.08,
      vz: (this._rnd() - 0.5) * 0.12,
      drag: 1.4, grav: -0.04,
      age: 0, life: dense ? (0.68 + this._rnd() * 0.28) : (0.42 + this._rnd() * 0.18),
      size0: dense ? 0.15 : 0.09,
      size1: dense ? 0.62 : 0.34,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.4,
      quad: 0, additive: false, ribbon: false,
      r0: dense ? 0.80 : 0.88, g0: dense ? 0.77 : 0.85, b0: dense ? 0.72 : 0.80,
      r1: 0.49, g1: 0.46, b1: 0.43,
      a0: dense ? 0.48 : 0.28, a1: 0.0
    });
  }

  clearScorchMarks() {
    this._scorchRevision++;
    this._scorchMarks.length = 0;
    this._lastScorchQuads = 0;
  }

  /**
   * Emit short mortar-tube powder gas puffs, <=2 separated micro-puffs behind flying grenade,
   * and compact 3D6 / RDG-2 ground burst without ANY continuous parabolic ribbon lines (0 GC!).
   */
  emitSmokeArc(p, age, t, landed) {
    p.segments = 0;
    p.puffsEmitted = 0;
    // 1. Short powder gas pop right at 902B «Туча» mortar tube mouths (t = 0..0.22 s, drift 0.25..0.40 m)
    if (!p.hand && age >= 0 && age < .22) {
      const k = age / .22;
      const ease = 1 - (1 - k) * (1 - k);
      const fade = 1 - k;
      const d0 = .04 + .24 * ease;
      const r0 = .09 + .045 * ease;
      this.emitFrameBillboard(
        p.ax + p.dirX * d0, p.ay + .035 * ease, p.az + p.dirZ * d0,
        r0 * 2, 0, .76, .74, .69, .30 * fade, age * 4.5, false
      );
      const d1 = .10 + .28 * ease;
      const r1 = .105 + .062 * ease;
      this.emitFrameBillboard(
        p.ax + p.dirX * d1, p.ay + .065 * ease, p.az + p.dirZ * d1,
        r1 * 2, 0, .74, .72, .67, .25 * fade, age * 6.2 + 1.3, false
      );
      p.puffsEmitted += 2;
    }

    // 2. In-flight base pyrotechnic dot + max 2 separated micro-puffs (<= 0.28 m behind base, 0 after impact)
    if (p.flying && p.drawn) {
      const vx = p.bx - p.ax;
      const vy = (p.by - p.ay) + 4 * p.apex * (1 - 2 * t);
      const vz = p.bz - p.az;
      const vLen = Math.hypot(vx, vy, vz) || 1;
      const tx = vx / vLen, ty = vy / vLen, tz = vz / vLen;

      const baseOff = p.size * .55;
      this.emitFrameBillboard(
        p.x - tx * baseOff, p.y - ty * baseOff, p.z - tz * baseOff,
        p.hand ? .028 : .036, 2, .86, .52, .16, p.hand ? .38 : .50, age * 10, true
      );

      if (age > .025) {
        if (!p.hand) {
          const b1 = Math.min(.11, age * 1.35);
          this.emitFrameBillboard(
            p.x - tx * b1, p.y - ty * b1, p.z - tz * b1,
            .065 * 2, 0, .76, .74, .70, .12, age * 5 + .7, false
          );
          p.puffsEmitted++;
          const b2 = Math.min(.24, age * 2.4);
          if (b2 >= .16) {
            this.emitFrameBillboard(
              p.x - tx * b2, p.y - ty * b2, p.z - tz * b2,
              .088 * 2, 0, .74, .72, .68, .08, age * 4 + 2.1, false
            );
            p.puffsEmitted++;
          }
        } else {
          const bFuse = Math.min(.15, age * 1.1);
          this.emitFrameBillboard(
            p.x - tx * bFuse, p.y - ty * bFuse, p.z - tz * bFuse,
            .055 * 2, 0, .78, .76, .72, .10, age * 4.5, false
          );
          p.puffsEmitted++;
        }
      }
      return;
    }

    // 3. Compact 3D6 pyrotechnic burst (0.16 s, radius 0.22 -> 0.45 m at height 0.05..0.18 m, R >= B)
    if (!p.hand && landed >= 0 && landed <= .16) {
      const k = landed / .16;
      const ease = 1 - (1 - k) * (1 - k);
      const rad = .22 + .23 * ease;
      const fade = 1 - k * .78;
      this.emitFrameBillboard(
        p.bx, p.by + .09 + .06 * ease, p.bz,
        rad * 2, 0, .77, .74, .69, .54 * fade, landed * 8 + 1.1, false
      );
      this.emitFrameBillboard(
        p.bx + p.dirX * .08 * ease, p.by + .11 + .05 * ease, p.bz + p.dirZ * .08 * ease,
        rad * 1.65, 0, .74, .71, .66, .42 * fade, landed * 6 + 2.7, false
      );
      p.puffsEmitted += 2;
    } else if (p.hand && landed >= 0 && landed < .46) {
      // RDG-2 dense ground smoke stream transitioning into main smoke zone
      const fade = 1 - landed / .46;
      for (let i = 0; i < 3; i++) {
        const s = (landed * 2.8 + i * .33) % 1;
        const rad = .11 + s * .15;
        this.emitFrameBillboard(
          p.x + .045 * Math.sin(i + age * 5), p.y + .05 + s * .18, p.z + .045 * Math.cos(i),
          rad * 2, 0, .78, .75, .70, .44 * (1 - s * .55) * fade, i + age * 3.5, false
        );
        p.puffsEmitted++;
      }
    }
  }

  emitFrameRibbon(x0, y0, z0, x1, y1, z1, width, r, g, b, a, additive = true) {
    if (this._frameRibbonPoolCursor >= MAX_FRAME_RIBBON_SLOTS) return;
    const slot = this._frameRibbonPool[this._frameRibbonPoolCursor++];
    slot.billboard = false;
    slot.x0 = x0; slot.y0 = y0; slot.z0 = z0;
    slot.x1 = x1; slot.y1 = y1; slot.z1 = z1;
    slot.width = width;
    slot.quadIdx = 3;
    slot.r = r; slot.g = g; slot.b = b; slot.a = a;
    slot.additive = additive;
    slot.nearFadeShaft = false;
    this._frameRibbons.push(slot);
  }

  /**
   * Queue a single immediate camera-facing sprite billboard for the current frame (zero-GC pooled slot!).
   */
  emitFrameBillboard(x, y, z, size, quadIdx, r, g, b, a, rot = 0, additive = true) {
    if (this._frameRibbonPoolCursor >= MAX_FRAME_RIBBON_SLOTS) return;
    const slot = this._frameRibbonPool[this._frameRibbonPoolCursor++];
    slot.billboard = true;
    slot.x = x; slot.y = y; slot.z = z;
    slot.size = size;
    slot.quadIdx = quadIdx;
    slot.r = r; slot.g = g; slot.b = b; slot.a = a;
    slot.rot = rot;
    slot.additive = additive;
    slot.nearFadeShaft = false;
    this._frameRibbons.push(slot);
  }

  /**
   * Zero-allocation per-frame billboard submission for pre-allocated atmospheric particle slots
   * (Silent Hill ash, embers & low-lying street smoke).
   */
  pushPooledBillboard(slot) {
    if (slot) this._frameRibbons.push(slot);
  }

  /**
   * Zero-allocation per-frame ribbon submission for pre-allocated atmospheric light shafts.
   */
  pushPooledRibbon(slot) {
    if (slot) this._frameRibbons.push(slot);
  }

  /**
   * Zero-allocation live vehicle track/tire trail decal stamp (96-slot ring buffer, batched in _alphaData).
   */
  stampVehicleTrackDecal(x, y, z, yaw, isTracked = true, onRoad = false) {
    const pool = this._trackDecals;
    if (!pool || !pool.length) return;
    const slot = pool[this._trackDecalCursor];
    this._trackDecalCursor = (this._trackDecalCursor + 1) % pool.length;
    slot.active = true;
    slot.x = x;
    slot.y = y + (onRoad ? 0.099 : 0.038);
    slot.z = z;
    slot.cosY = Math.cos(yaw || 0);
    slot.sinY = Math.sin(yaw || 0);
    slot.halfLen = isTracked ? 0.30 : 0.26;
    slot.gauge = isTracked ? 0.34 : 0.28;
    slot.halfW = isTracked ? 0.095 : 0.068;
    slot.r = onRoad ? 0.075 : 0.088;
    slot.g = onRoad ? 0.078 : 0.076;
    slot.b = onRoad ? 0.084 : 0.064;
    slot.alpha = onRoad ? 0.50 : 0.68;
    slot.ageSec = 0;
    slot.maxAgeSec = 120;
  }

  /**
   * Zero-allocation wind-swaying snapped overhead street cable submission (batched into existing VFX draw calls!).
   */
  pushSwayingCable(x, y, z, len, phase, sx, sz, spark = false) {
    if (this._swayCableCount >= this._swayCables.length) return;
    const slot = this._swayCables[this._swayCableCount++];
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.len = len;
    slot.phase = phase;
    slot.sx = sx;
    slot.sz = sz;
    slot.spark = Boolean(spark);
  }

  /**
   * Zero-allocation Division-style diegetic POI marker: animated ground ring + slim vertical light beam
   * (batched into existing additive VFX draw call: 0 new shaders, 0 extra draw calls, 0 GC!).
   */
  pushPoiBeacon(x, y, z, height, r, g, b, alpha, phase = 0, radius = 0.50) {
    if (this._poiBeaconCount >= this._poiBeacons.length) return;
    const slot = this._poiBeacons[this._poiBeaconCount++];
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.height = height;
    slot.r = r;
    slot.g = g;
    slot.b = b;
    slot.alpha = alpha;
    slot.phase = phase;
    slot.radius = radius;
  }

  // ── High-Impact Frontline Combat Emitters ────────────────────────────────

  /**
   * High-contrast enemy muzzle flash optimized for dark SquadCam visibility:
   * blazing white-gold star core + directional orange-crimson jet + incandescent spark fan (0 GC, 0 new shaders!).
   */
  spawnEnemyMuzzleFlash(x, y, z, dirX, dirY, dirZ, heavy = false) {
    const sc = heavy ? 1.38 : 1.08;
    const len = Math.hypot(dirX, dirY, dirZ) || 1;
    const nx = dirX / len;
    const ny = dirY / len;
    const nz = dirZ / len;
    // 1. Blazing white-gold star core immediately readable across a dark street/window (compact, zero alley overflow!)
    this._pushParticle({
      x, y, z,
      vx: nx * 0.55, vy: ny * 0.25 + 0.08, vz: nz * 0.55,
      drag: 3.6, grav: 0,
      age: 0, life: heavy ? 0.16 : 0.13,
      size0: 0.24 * sc, size1: 0.62 * sc,
      rot: this._rnd() * 6.28, vrot: 3.6,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.97, b0: 0.78,
      r1: 1.0, g1: 0.46, b1: 0.08,
      a0: 0.96, a1: 0.0
    });
    // 2. Hot directional orange-crimson muzzle blast cone localized at window/barrel
    this._pushParticle({
      x: x + nx * 0.16, y: y + ny * 0.08, z: z + nz * 0.16,
      vx: nx * 1.9, vy: ny * 0.5 + 0.10, vz: nz * 1.9,
      drag: 4.2, grav: 0,
      age: 0, life: heavy ? 0.14 : 0.115,
      size0: 0.28 * sc, size1: 0.68 * sc,
      rot: this._rnd() * 6.28, vrot: -4.2,
      quad: 1, additive: true, ribbon: false,
      r0: 1.0, g0: 0.62, b0: 0.14,
      r1: 0.96, g1: 0.20, b1: 0.04,
      a0: 0.90, a1: 0.0
    });
    // 3. Sharp forward incandescent spark streaks from enemy muzzle brake
    const sparkN = heavy ? 13 : 9;
    for (let i = 0; i < sparkN; i++) {
      const sp = (4.2 + this._rnd() * 4.8) * sc;
      const spreadX = (this._rnd() - 0.5) * 2.1;
      const spreadY = (this._rnd() - 0.3) * 1.4;
      const spreadZ = (this._rnd() - 0.5) * 2.1;
      this._pushParticle({
        x: x + nx * 0.14, y, z: z + nz * 0.14,
        vx: nx * sp + spreadX, vy: ny * sp + spreadY, vz: nz * sp + spreadZ,
        drag: 2.2, grav: 4.5,
        age: 0, life: 0.18 + this._rnd() * 0.14,
        size0: 0.048 * sc, size1: 0.020 * sc,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.045,
        r0: 1.0, g0: 0.88, b0: 0.42,
        r1: 1.0, g1: 0.30, b1: 0.05,
        a0: 0.98, a1: 0.0
      });
    }
    // 4. Compact powder-gas puff backlit by flash (zero smoke-cap bloat)
    this._pushParticle({
      x: x + nx * 0.26, y: y + 0.04, z: z + nz * 0.26,
      vx: nx * 0.95 + (this._rnd() - 0.5) * 0.35, vy: 0.24, vz: nz * 0.95 + (this._rnd() - 0.5) * 0.35,
      drag: 2.5, grav: -0.05,
      age: 0, life: 0.52,
      size0: 0.28 * sc, size1: 0.88 * sc,
      rot: this._rnd() * 6.28, vrot: 0.8,
      quad: 0, additive: false, ribbon: false,
      r0: 0.44, g0: 0.42, b0: 0.40,
      r1: 0.22, g1: 0.23, b1: 0.25,
      a0: 0.36, a1: 0.0
    });
    this.spawnGunsmokeWisp(x, y, z, nx, ny, nz, false);
  }

  /**
   * Short, dense light-colored cordite/gunpowder smoke cloud right at muzzle:
   * warm flash-illuminated in first 150-250ms then rapidly dissipates into pale grey.
   * Strictly uses pre-allocated particle pool respecting MAX_SMOKE_PARTICLES = 96 (0 GC!).
   */
  spawnGunsmokeWisp(x, y, z, dirX, dirY, dirZ, isRpg = false) {
    const len = Math.hypot(dirX, dirY, dirZ) || 1;
    const nx = dirX / len;
    const ny = dirY / len;
    const nz = dirZ / len;
    // Count current opaque smoke puffs so muzzle powder cloud NEVER breaches MAX_SMOKE_PARTICLES (96)
    let curSmoke = 0;
    for (let k = 0; k < this._particles.length; k++) {
      const pt = this._particles[k];
      if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) curSmoke++;
    }
    const maxAllowed = Math.max(0, MAX_SMOKE_PARTICLES - 6 - curSmoke);
    const count = Math.min(isRpg ? 4 : 3, maxAllowed);
    // Warm flash-illuminated powder bloom right at barrel muzzle (180-240ms additive, does not consume smoke cap!)
    this._pushParticle({
      x: x + nx * 0.10,
      y: y + ny * 0.10 + 0.02,
      z: z + nz * 0.10,
      vx: nx * 0.36,
      vy: 0.16,
      vz: nz * 0.36,
      drag: 3.8,
      grav: -0.05,
      age: 0,
      life: isRpg ? 0.24 : 0.19,
      size0: isRpg ? 0.22 : 0.16,
      size1: isRpg ? 0.56 : 0.40,
      rot: this._rnd() * 6.28,
      vrot: (this._rnd() - 0.5) * 1.4,
      quad: 1,
      additive: true,
      ribbon: false,
      r0: 0.98, g0: 0.78, b0: 0.48,
      r1: 0.45, g1: 0.38, b1: 0.32,
      a0: isRpg ? 0.38 : 0.30,
      a1: 0.0
    });
    for (let i = 0; i < count; i++) {
      const lead = (isRpg ? 0.12 : 0.07) + i * (isRpg ? 0.11 : 0.065);
      this._pushParticle({
        x: x + nx * lead + (this._rnd() - 0.5) * 0.045,
        y: y + ny * lead + 0.02 + i * 0.018,
        z: z + nz * lead + (this._rnd() - 0.5) * 0.045,
        vx: nx * (isRpg ? 0.62 : 0.48) + (this._rnd() - 0.5) * 0.16,
        vy: (isRpg ? 0.32 : 0.26) + this._rnd() * 0.14,
        vz: nz * (isRpg ? 0.62 : 0.48) + (this._rnd() - 0.5) * 0.16,
        drag: 3.1,
        grav: -0.15,
        age: 0,
        life: (isRpg ? 0.58 : 0.42) + this._rnd() * (isRpg ? 0.26 : 0.18),
        size0: isRpg ? 0.15 : 0.105,
        size1: isRpg ? 0.56 : 0.38,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.9,
        quad: 0,
        additive: false,
        ribbon: false,
        // Bright flash-lit light powder grey-ivory at birth -> cools rapidly to pale cordite mist
        r0: 0.88,
        g0: 0.84,
        b0: 0.76,
        r1: 0.44,
        g1: 0.47,
        b1: 0.52,
        a0: isRpg ? 0.50 : 0.44,
        a1: 0.0
      });
    }
  }

  /**
   * Thin rising colored tactical signal smoke column (crimson / amber) for key mission objectives/drops.
   * Strictly respects MAX_SMOKE_PARTICLES = 96 cap (0 GC allocations!).
   */
  spawnSignalSmokePuff(x, y, z, r = 0.92, g = 0.22, b = 0.18) {
    let curSmoke = 0;
    for (let k = 0; k < this._particles.length; k++) {
      const pt = this._particles[k];
      if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) curSmoke++;
    }
    if (curSmoke >= MAX_SMOKE_PARTICLES - 12) return false;
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.08,
      y: y + 0.14,
      z: z + (this._rnd() - 0.5) * 0.08,
      vx: 0.12 + (this._rnd() - 0.5) * 0.08,
      vy: 1.18 + this._rnd() * 0.26,
      vz: 0.06 + (this._rnd() - 0.5) * 0.08,
      drag: 0.42,
      grav: -0.06,
      age: 0,
      life: 2.35 + this._rnd() * 0.65,
      size0: 0.16,
      size1: 0.62,
      rot: this._rnd() * 6.28,
      vrot: (this._rnd() - 0.5) * 1.1,
      quad: 0,
      additive: false,
      ribbon: false,
      r0: r,
      g0: g,
      b0: b,
      r1: r * 0.62 + 0.14,
      g1: g * 0.62 + 0.14,
      b1: b * 0.62 + 0.16,
      a0: 0.52,
      a1: 0.0
    });
    return true;
  }

  spawnMuzzleFlash(x, y, z, dirX, dirY, dirZ, heavy = true, hullX = NaN, hullY = NaN, hullZ = NaN) {
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(x, z, heavy ? 16.0 : 12.0, heavy ? 1.0 : 0.78);
    }
    const sc = heavy ? 1.24 : 0.72;
    // 1. Sharp blinding cross-star flash readable from overview camera height (0.115s)
    this._pushParticle({
      x, y, z,
      vx: dirX * 0.45, vy: dirY * 0.2, vz: dirZ * 0.45,
      drag: 3.8, grav: 0,
      age: 0, life: heavy ? 0.125 : 0.095,
      size0: 0.76 * sc, size1: 1.48 * sc,
      rot: this._rnd() * Math.PI * 2, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.97, b0: 0.82,
      r1: 1.0, g1: 0.52, b1: 0.12,
      a0: 1.0, a1: 0.0
    });
    // 2. Directional propellant flame tongue + muzzle-brake blast lobe
    this._pushParticle({
      x: x + dirX * 0.28 * sc, y: y + dirY * 0.12, z: z + dirZ * 0.28 * sc,
      vx: dirX * 2.8 * sc, vy: dirY * 0.55, vz: dirZ * 2.8 * sc,
      drag: 5.2, grav: 0,
      age: 0, life: heavy ? 0.16 : 0.12,
      size0: 0.54 * sc, size1: 1.02 * sc,
      rot: this._rnd() * 6.28, vrot: 3.2,
      quad: 1, additive: true, ribbon: false,
      r0: 1.0, g0: 0.78, b0: 0.30,
      r1: 0.92, g1: 0.28, b1: 0.04,
      a0: 0.96, a1: 0.0
    });
    // 3. Expanding powder-gas smoke plume fanning forward & sideways from muzzle brake
    const puffs = heavy ? 6 : 3;
    for (let i = 0; i < puffs; i++) {
      const sideSign = i % 2 === 0 ? 1 : -1;
      const spread = (heavy && i >= 2) ? sideSign * (1.1 + this._rnd() * 0.9) : (this._rnd() - 0.5) * 0.9;
      this._pushParticle({
        x: x + dirX * (0.16 + i * 0.10),
        y: y + (this._rnd() - 0.35) * 0.12,
        z: z + dirZ * (0.16 + i * 0.10),
        vx: dirX * (1.7 + this._rnd() * 1.4) * sc - dirZ * spread,
        vy: 0.28 + this._rnd() * 0.42,
        vz: dirZ * (1.7 + this._rnd() * 1.4) * sc + dirX * spread,
        drag: 2.9, grav: -0.22,
        age: 0, life: (heavy ? 0.65 : 0.48) + this._rnd() * 0.32,
        size0: 0.30 * sc, size1: 1.12 * sc,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.4,
        quad: 0, additive: false, ribbon: false,
        r0: 0.54, g0: 0.51, b0: 0.46,
        r1: 0.25, g1: 0.25, b1: 0.26,
        a0: heavy ? 0.64 : 0.50, a1: 0.0
      });
    }
    this.spawnGunsmokeWisp(x, y, z, dirX, dirY, dirZ, false);
    // 4. Hot gunpowder sparks shooting forward
    for (let i = 0; i < (heavy ? 8 : 3); i++) {
      const sp = 4.2 + this._rnd() * 4.8;
      this._pushParticle({
        x, y, z,
        vx: dirX * sp + (this._rnd() - 0.5) * 2.4,
        vy: dirY * sp + (this._rnd() - 0.3) * 1.8,
        vz: dirZ * sp + (this._rnd() - 0.5) * 2.4,
        drag: 1.8, grav: 7.5, floorY: y - 0.55,
        age: 0, life: 0.24 + this._rnd() * 0.18,
        size0: 0.052, size1: 0.025,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.065,
        r0: 1.0, g0: 0.92, b0: 0.56,
        r1: 1.0, g1: 0.42, b1: 0.08,
        a0: 0.96, a1: 0.0
      });
    }
    // 5. Heavy cannon ground & track dust shockwave cloud kicked up under barrel & chassis
    if (heavy && Number.isFinite(hullX) && Number.isFinite(hullY) && Number.isFinite(hullZ)) {
      const dustCount = 6;
      for (let i = 0; i < dustCount; i++) {
        const ang = (i / dustCount) * Math.PI * 2 + (this._rnd() - 0.5) * 0.35;
        const radial = 1.65 + this._rnd() * 0.95;
        this._pushParticle({
          x: hullX + Math.cos(ang) * 0.42 + dirX * 0.35,
          y: hullY + 0.12,
          z: hullZ + Math.sin(ang) * 0.42 + dirZ * 0.35,
          vx: Math.cos(ang) * radial + dirX * 0.85,
          vy: 0.28 + this._rnd() * 0.34,
          vz: Math.sin(ang) * radial + dirZ * 0.85,
          drag: 3.1, grav: 0.12,
          age: 0, life: 0.48 + this._rnd() * 0.22,
          size0: 0.36, size1: 1.08,
          rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.9,
          quad: 0, additive: false, ribbon: false,
          r0: 0.64, g0: 0.58, b0: 0.48,
          r1: 0.36, g1: 0.33, b1: 0.29,
          a0: 0.52, a1: 0.0
        });
      }
    }
  }

  /**
   * Subtle wrist-release fuse spark + air-whip snap right at the grenadier's raised hand tip (0 GC, 0 new shaders).
   */
  spawnThrowReleaseSnap(x, y, z, dirX = 0, dirZ = -1, isSmoke = false) {
    this._pushParticle({
      x, y, z,
      vx: dirX * 1.1, vy: 0.45, vz: dirZ * 1.1,
      drag: 3.4, grav: 0.2,
      age: 0, life: 0.14,
      size0: 0.12, size1: 0.34,
      rot: this._rnd() * 6.28, vrot: 3.2,
      quad: 0, additive: false, ribbon: false,
      r0: isSmoke ? 0.84 : 0.78, g0: isSmoke ? 0.88 : 0.74, b0: isSmoke ? 0.92 : 0.64,
      r1: 0.36, g1: 0.38, b1: 0.40,
      a0: 0.48, a1: 0.0
    });
    for (let i = 0; i < 2; i++) {
      const ang = (i === 0 ? 0.45 : -0.45);
      const sx = dirX * Math.cos(ang) - dirZ * Math.sin(ang);
      const sz = dirX * Math.sin(ang) + dirZ * Math.cos(ang);
      this._pushParticle({
        x, y, z,
        vx: sx * (1.8 + this._rnd() * 1.1),
        vy: 0.65 + this._rnd() * 0.55,
        vz: sz * (1.8 + this._rnd() * 1.1),
        drag: 2.8, grav: 4.5,
        age: 0, life: 0.13 + this._rnd() * 0.06,
        size0: 0.042, size1: 0.014,
        rot: 0, vrot: 0,
        quad: 2, additive: true, ribbon: false,
        r0: isSmoke ? 0.88 : 1.0, g0: isSmoke ? 0.94 : 0.88, b0: isSmoke ? 0.98 : 0.46,
        r1: isSmoke ? 0.55 : 0.96, g1: isSmoke ? 0.62 : 0.38, b1: isSmoke ? 0.70 : 0.08,
        a0: 0.92, a1: 0.0
      });
    }
  }

  /**
   * Crisp zero-allocation hit impact feedback (reuses existing particle pool -> ZERO GPU leaks):
   *  - High-contrast incandescent impact flash readable from overview camera height (0.14s)
   *  - Velocity-stretched spark spray fan
   *  - Expanding compact ground/hull shockwave dust & glare ring
   */
  spawnHitImpact(x, y, z, scale = 1.0, heavy = false) {
    const s = Math.max(0.65, Math.min(1.55, Number(scale) || 1.0));
    // Stage 5.12 Node 3.3: Short directional warm orange-white impact flash (85ms in 60..110ms) + crisp spark fan + dark-grey smoke!
    // ZERO oversized flat yellow-green center blotches!
    this._pushParticle({
      x, y: y + 0.10, z,
      vx: 0, vy: 0.12, vz: 0,
      drag: 4.5, grav: 0,
      age: 0, life: heavy ? 0.095 : 0.080,
      size0: 0.22 * s, size1: 0.44 * s,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.72, b0: 0.44,
      r1: 0.92, g1: 0.34, b1: 0.08,
      a0: 0.92, a1: 0.0
    });

    // 2. Crisp fan of small rebounding sparks (zero-GC low-poly spark pool!)
    const sparkCount = heavy ? 16 : 10;
    const floorY = Math.max(0.02, y - 0.32);
    for (let i = 0; i < sparkCount; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (3.4 + this._rnd() * 4.6) * s;
      this.spawnLowPolySpark(
        x + Math.cos(ang) * 0.06,
        y + 0.06 + (this._rnd() - 0.5) * 0.08,
        z + Math.sin(ang) * 0.06,
        Math.cos(ang) * spd,
        (1.2 + this._rnd() * 2.8) * s,
        Math.sin(ang) * spd,
        0.18 + this._rnd() * 0.16,
        0.036, 0.010, 0.085,
        1.0, 0.78, 0.46,
        0.95, 0.36, 0.06,
        0.96, 1.9, 6.8, floorY, 4
      );
    }

    // 3. Compact puff of dark-grey impact smoke strictly within MAX_SMOKE_PARTICLES <= 96
    const smokeCount = heavy ? 4 : 3;
    for (let i = 0; i < smokeCount; i++) {
      const ang = (i / smokeCount) * Math.PI * 2 + this._rnd() * 0.4;
      const spd = (0.45 + this._rnd() * 0.65) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.12,
        y: y + 0.08 + i * 0.05,
        z: z + Math.sin(ang) * 0.12,
        vx: Math.cos(ang) * spd,
        vy: 0.65 + this._rnd() * 0.45,
        vz: Math.sin(ang) * spd,
        drag: 2.0, grav: -0.18,
        age: 0, life: 0.68 + this._rnd() * 0.24,
        size0: 0.22 * s, size1: 0.72 * s,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.4,
        quad: 0, additive: false, ribbon: false,
        r0: 0.15, g0: 0.16, b0: 0.17,
        r1: 0.20, g1: 0.21, b1: 0.23,
        a0: 0.68, a1: 0.0
      });
    }
    this._mbtHitSparkSmokeTriggered = true;
  }

  /**
   * Eject gleaming brass spent shell casings out to the right-rear of a firing MG/rifle receiver (0 GC, 0 new shaders).
   */
  spawnEjectedCasing(x, y, z, rightX = 1, rightZ = 0, dirX = 0, dirZ = -1, count = 2) {
    const rLen = Math.hypot(rightX, rightZ) || 1;
    const rx = rightX / rLen;
    const rz = rightZ / rLen;
    for (let i = 0; i < count; i++) {
      const sideSpd = 1.25 + this._rnd() * 0.95;
      const backSpd = 0.22 + this._rnd() * 0.42;
      this._pushParticle({
        x: x + rx * 0.08,
        y: y + 0.02,
        z: z + rz * 0.08,
        vx: rx * sideSpd - dirX * backSpd,
        vy: 1.45 + this._rnd() * 0.75,
        vz: rz * sideSpd - dirZ * backSpd,
        drag: 0.45,
        grav: 9.8,
        floorY: Math.max(0.02, y - 0.56),
        age: 0,
        life: 0.48 + this._rnd() * 0.22,
        size0: 0.044,
        size1: 0.036,
        rot: this._rnd() * 6.28,
        vrot: (i % 2 === 0 ? 1 : -1) * (11.0 + this._rnd() * 6.0),
        quad: 3,
        additive: false,
        ribbon: false,
        r0: 0.96, g0: 0.80, b0: 0.32,
        r1: 0.68, g1: 0.54, b1: 0.22,
        a0: 0.95, a1: 0.0
      });
    }
  }

  /**
   * Multi-layer ballistic impact debris splash strictly from the pre-allocated particle pool (0 GC, 0 new shaders):
   *  - Parabolic dark mud/soil & asphalt gravel clods arcing under gravity (`quad: 1`)
   *  - Slow-settling concrete/earth dust cloud strictly respecting MAX_SMOKE_PARTICLES cap (`quad: 0`)
   *  - High-velocity glowing shrapnel slivers & sharp sparks across the blast zone (`quad: 3`, additive)
   */
  spawnImpactDebrisSplash(x, y, z, scale = 1.0, heavy = false) {
    const s = Math.max(0.65, Math.min(1.85, Number(scale) || 1.0));
    // 1. Parabolic dark mud/soil & asphalt gravel clods (non-smoke quad=1 -> 0 impact on smoke cap!)
    const clodCount = heavy ? 11 : 6;
    for (let i = 0; i < clodCount; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (1.4 + this._rnd() * (heavy ? 3.4 : 2.1)) * s;
      const isGravel = (i % 3) === 0;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.14 * s,
        y: y + 0.08,
        z: z + Math.sin(ang) * 0.14 * s,
        vx: Math.cos(ang) * spd,
        vy: (2.6 + this._rnd() * (heavy ? 3.4 : 2.2)) * s,
        vz: Math.sin(ang) * spd,
        drag: 0.62,
        grav: 11.2,
        floorY: y + 0.02,
        age: 0,
        life: 0.52 + this._rnd() * 0.38,
        size0: (isGravel ? 0.085 : 0.115) * s,
        size1: (isGravel ? 0.065 : 0.095) * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 12.0,
        quad: 1,
        additive: false,
        ribbon: false,
        r0: isGravel ? 0.25 : 0.16,
        g0: isGravel ? 0.24 : 0.13,
        b0: isGravel ? 0.23 : 0.10,
        r1: isGravel ? 0.18 : 0.11,
        g1: isGravel ? 0.17 : 0.09,
        b1: isGravel ? 0.16 : 0.07,
        a0: 0.94,
        a1: 0.0
      });
    }

    // 2. Dense slow-settling concrete/earth dust cloud (strictly capped below MAX_SMOKE_PARTICLES!)
    let curSmoke = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const ep = this._particles[i];
      if (ep && ep.quad === 0 && !ep.additive) curSmoke++;
    }
    const dustSlots = Math.min(heavy ? 4 : 2, Math.max(0, MAX_SMOKE_PARTICLES - 12 - curSmoke));
    for (let i = 0; i < dustSlots; i++) {
      const ang = (i / Math.max(1, dustSlots)) * Math.PI * 2 + this._rnd() * 0.6;
      const spd = (0.7 + this._rnd() * 1.1) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.20 * s,
        y: y + 0.14,
        z: z + Math.sin(ang) * 0.20 * s,
        vx: Math.cos(ang) * spd,
        vy: (0.75 + this._rnd() * 0.65) * s,
        vz: Math.sin(ang) * spd,
        drag: 2.2,
        grav: 0.34, // gently settles downward onto the street/soil
        floorY: y + 0.06,
        age: 0,
        life: 0.85 + this._rnd() * 0.45,
        size0: 0.34 * s,
        size1: (heavy ? 1.24 : 0.86) * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.1,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.58, g0: 0.54, b0: 0.48,
        r1: 0.32, g1: 0.30, b1: 0.28,
        a0: heavy ? 0.56 : 0.44,
        a1: 0.0
      });
    }

    // 3. Bright sharp flying shrapnel & short blast sparks
    const shrapCount = heavy ? 12 : 5;
    for (let i = 0; i < shrapCount; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (4.4 + this._rnd() * (heavy ? 4.2 : 2.6)) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.10 * s,
        y: y + 0.16 + this._rnd() * 0.22 * s,
        z: z + Math.sin(ang) * 0.10 * s,
        vx: Math.cos(ang) * spd,
        vy: (1.5 + this._rnd() * 2.8) * s,
        vz: Math.sin(ang) * spd,
        drag: 1.55,
        grav: 9.2,
        floorY: y + 0.02,
        age: 0,
        life: 0.18 + this._rnd() * 0.16,
        size0: (0.095 + this._rnd() * 0.055) * s,
        size1: 0.026 * s,
        rot: 0,
        vrot: 0,
        quad: 3,
        additive: true,
        ribbon: true,
        ribbonLen: 0.075,
        r0: 1.0, g0: 0.95, b0: 0.68,
        r1: 1.0, g1: 0.40, b1: 0.06,
        a0: 0.98,
        a1: 0.0
      });
    }
  }

  /**
   * Step 4: Crisp bullet penetration VFX at intermediate/cover vehicle wreck or barricade:
   *  - Metal (`wreck`/`vehicle`): hot white-orange ricochet sparks + 2 deflected streak ribbons (0 smoke, 0 GC!)
   *  - Light cover (`barricade`): flying wood/concrete splinters + tiny dust puff strictly inside MAX_SMOKE_PARTICLES = 96!
   */
  spawnPenetrationSparks(x, y, z, dirX = 0, dirZ = 1, isMetal = true) {
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / dLen;
    const nz = dirZ / dLen;
    const px = -nz;
    const pz = nx;
    const hitY = y + (isMetal ? 0.52 : 0.44);

    if (isMetal) {
      // 7 crisp hot steel penetration/ricochet sparks spraying off hull + 2 deflected streaks
      for (let i = 0; i < 7; i++) {
        const backBias = i < 4 ? -1 : 0.75;
        const spread = (this._rnd() - 0.5) * 1.45;
        const spd = 3.2 + this._rnd() * 3.8;
        this._pushParticle({
          x: x + (this._rnd() - 0.5) * 0.14,
          y: hitY + (this._rnd() - 0.5) * 0.14,
          z: z + (this._rnd() - 0.5) * 0.14,
          vx: (nx * backBias + px * spread) * spd,
          vy: 1.2 + this._rnd() * 2.4,
          vz: (nz * backBias + pz * spread) * spd,
          drag: 1.4,
          grav: 9.8,
          floorY: y + 0.02,
          age: 0,
          life: 0.16 + this._rnd() * 0.14,
          size0: 0.065 + this._rnd() * 0.035,
          size1: 0.018,
          rot: 0,
          vrot: 0,
          quad: 3,
          additive: true,
          ribbon: true,
          ribbonLen: 0.085,
          r0: 1.0, g0: 0.96, b0: 0.72,
          r1: 1.0, g1: 0.46, b1: 0.08,
          a0: 0.96,
          a1: 0.0
        });
      }
      // 2 long high-velocity glancing ricochet tracers bouncing upward off sheet metal
      for (let r = 0; r < 2; r++) {
        const side = r === 0 ? 1 : -1;
        this._pushParticle({
          x,
          y: hitY + 0.05,
          z,
          vx: (nx * 0.45 + px * side * (0.65 + this._rnd() * 0.4)) * 7.8,
          vy: 2.8 + this._rnd() * 1.9,
          vz: (nz * 0.45 + pz * side * (0.65 + this._rnd() * 0.4)) * 7.8,
          drag: 0.85,
          grav: 7.4,
          floorY: y + 0.02,
          age: 0,
          life: 0.15 + this._rnd() * 0.07,
          size0: 0.048,
          size1: 0.016,
          rot: 0,
          vrot: 0,
          quad: 3,
          additive: true,
          ribbon: true,
          ribbonLen: 0.13,
          r0: 1.0, g0: 0.92, b0: 0.56,
          r1: 1.0, g1: 0.38, b1: 0.04,
          a0: 0.94,
          a1: 0.0
        });
      }
      return;
    }

    // Light barricade / sandbag / timber splinters & chips
    for (let i = 0; i < 6; i++) {
      const side = (this._rnd() - 0.5) * 1.5;
      const fwd = i < 3 ? 0.8 : -0.65;
      const spd = 2.0 + this._rnd() * 2.6;
      const isWood = (i % 2) === 0;
      this._pushParticle({
        x: x + (this._rnd() - 0.5) * 0.16,
        y: hitY + (this._rnd() - 0.5) * 0.12,
        z: z + (this._rnd() - 0.5) * 0.16,
        vx: (nx * fwd + px * side) * spd,
        vy: 1.1 + this._rnd() * 2.0,
        vz: (nz * fwd + pz * side) * spd,
        drag: 1.2,
        grav: 11.4,
        floorY: y + 0.02,
        age: 0,
        life: 0.34 + this._rnd() * 0.22,
        size0: 0.068 + this._rnd() * 0.042,
        size1: 0.048,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 11.0,
        quad: 2,
        additive: false,
        ribbon: false,
        r0: isWood ? 0.54 : 0.44, g0: isWood ? 0.40 : 0.42, b0: isWood ? 0.26 : 0.38,
        r1: isWood ? 0.34 : 0.28, g1: isWood ? 0.24 : 0.27, b1: isWood ? 0.16 : 0.24,
        a0: 0.92,
        a1: 0.0
      });
    }
    for (let s = 0; s < 3; s++) {
      const spread = (this._rnd() - 0.5) * 1.3;
      this._pushParticle({
        x,
        y: hitY,
        z,
        vx: (nx * 0.55 + px * spread) * 4.4,
        vy: 1.1 + this._rnd() * 1.5,
        vz: (nz * 0.55 + pz * spread) * 4.4,
        drag: 1.6,
        grav: 9.0,
        floorY: y + 0.02,
        age: 0,
        life: 0.13 + this._rnd() * 0.08,
        size0: 0.048,
        size1: 0.014,
        rot: 0,
        vrot: 0,
        quad: 3,
        additive: true,
        ribbon: true,
        ribbonLen: 0.07,
        r0: 1.0, g0: 0.86, b0: 0.52,
        r1: 1.0, g1: 0.44, b1: 0.08,
        a0: 0.88,
        a1: 0.0
      });
    }
    let curSmoke = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const pt = this._particles[i];
      if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) curSmoke++;
    }
    if (curSmoke < MAX_SMOKE_PARTICLES - 12) {
      this._pushParticle({
        x,
        y: hitY,
        z,
        vx: nx * 0.65,
        vy: 0.55,
        vz: nz * 0.65,
        drag: 2.5,
        grav: 0.18,
        floorY: y + 0.05,
        age: 0,
        life: 0.48,
        size0: 0.22,
        size1: 0.58,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.2,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.58, g0: 0.54, b0: 0.47,
        r1: 0.34, g1: 0.32, b1: 0.29,
        a0: 0.42,
        a1: 0.0
      });
    }
  }

  /**
   * Step 4: Dense RPG Wall / Locked Gate Breach blast — concrete/brick chunks flying cleanly along
   * the blast axis + bright shaped-charge sparks + capped concrete dust plume (<= MAX_SMOKE_PARTICLES = 96, 0 GC).
   */
  spawnWallBreachBurst(x, y, z, dirX = 0, dirZ = 1) {
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const nx = dirX / dLen;
    const nz = dirZ / dLen;
    const px = -nz;
    const pz = nx;

    // 1. Concrete, brick & blown-gate debris chunks settling cleanly to groundY
    for (let i = 0; i < 14; i++) {
      const forwardPush = i < 9 ? (0.45 + this._rnd() * 0.95) : (-0.35 - this._rnd() * 0.55);
      const lat = (this._rnd() - 0.5) * 1.35;
      const spd = 2.6 + this._rnd() * 3.8;
      const isBrick = (i % 3) === 0;
      const isSteel = (i % 5) === 0;
      this._pushParticle({
        x: x + px * (this._rnd() - 0.5) * 0.62,
        y: y + 0.26 + this._rnd() * 0.72,
        z: z + pz * (this._rnd() - 0.5) * 0.62,
        vx: (nx * forwardPush + px * lat) * spd,
        vy: 1.6 + this._rnd() * 3.4,
        vz: (nz * forwardPush + pz * lat) * spd,
        drag: 0.95,
        grav: 12.6,
        floorY: y + 0.03,
        age: 0,
        life: 0.68 + this._rnd() * 0.48,
        size0: 0.12 + this._rnd() * 0.11,
        size1: 0.09 + this._rnd() * 0.07,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 10.5,
        quad: 2,
        additive: false,
        ribbon: false,
        r0: isSteel ? 0.22 : (isBrick ? 0.46 : 0.40),
        g0: isSteel ? 0.24 : (isBrick ? 0.24 : 0.39),
        b0: isSteel ? 0.27 : (isBrick ? 0.18 : 0.36),
        r1: isSteel ? 0.14 : (isBrick ? 0.30 : 0.26),
        g1: isSteel ? 0.15 : (isBrick ? 0.17 : 0.25),
        b1: isSteel ? 0.17 : (isBrick ? 0.14 : 0.24),
        a0: 0.98,
        a1: 0.0
      });
    }

    // 2. Compact pinpoint hot spall flecks (ZERO radial stick starbursts!)
    for (let i = 0; i < 6; i++) {
      const spread = (this._rnd() - 0.5) * 0.95;
      const spd = 2.4 + this._rnd() * 2.6;
      const sx = nx * Math.cos(spread) + px * Math.sin(spread);
      const sz = nz * Math.cos(spread) + pz * Math.sin(spread);
      this._pushParticle({
        x: x + px * (this._rnd() - 0.5) * 0.16,
        y: y + 0.34 + this._rnd() * 0.28,
        z: z + pz * (this._rnd() - 0.5) * 0.16,
        vx: sx * spd,
        vy: 1.2 + this._rnd() * 2.0,
        vz: sz * spd,
        drag: 1.8,
        grav: 12.8,
        floorY: y + 0.02,
        age: 0,
        life: 0.14 + this._rnd() * 0.10,
        size0: 0.048,
        size1: 0.018,
        rot: this._rnd() * 6.28,
        vrot: 0,
        quad: 1,
        additive: true,
        ribbon: false,
        r0: 1.0, g0: 0.88, b0: 0.54,
        r1: 0.94, g1: 0.42, b1: 0.08,
        a0: 0.90,
        a1: 0.0
      });
    }

    // 3. Dense grey-tan concrete breach dust plume strictly capped inside MAX_SMOKE_PARTICLES = 96
    let curSmoke = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const pt = this._particles[i];
      if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) curSmoke++;
    }
    const dustCount = Math.min(5, Math.max(0, MAX_SMOKE_PARTICLES - 10 - curSmoke));
    for (let i = 0; i < dustCount; i++) {
      const side = (i - (dustCount - 1) * 0.5) * 0.38;
      const fwd = (i % 2 === 0 ? 1 : -0.45) * (0.9 + this._rnd() * 0.8);
      this._pushParticle({
        x: x + px * side,
        y: y + 0.32 + this._rnd() * 0.30,
        z: z + pz * side,
        vx: nx * fwd + px * side * 0.85,
        vy: 0.85 + this._rnd() * 0.75,
        vz: nz * fwd + pz * side * 0.85,
        drag: 1.9,
        grav: 0.22,
        floorY: y + 0.06,
        age: 0,
        life: 1.10 + this._rnd() * 0.55,
        size0: 0.42,
        size1: 1.48,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.1,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.62, g0: 0.58, b0: 0.52,
        r1: 0.34, g1: 0.32, b1: 0.30,
        a0: 0.62,
        a1: 0.0
      });
    }
  }

  /**
   * Eject outward concrete dust cloud & falling brick/mortar crumbs from a freshly breached building facade!
   * Strictly respects MAX_SMOKE_PARTICLES cap (0 GC allocations).
   */
  spawnFacadeRubbleBurst(wx, wy, wz, nx = 0, nz = 1, scale = 1.0) {
    const s = Math.max(0.75, Math.min(1.45, scale || 1.0));
    const nLen = Math.hypot(nx, nz) || 1;
    const dx = nx / nLen;
    const dz = nz / nLen;
    const px = -dz;
    const pz = dx;

    // Count active smoke puffs so rubble dust NEVER breaches MAX_SMOKE_PARTICLES (96)
    let curSmoke = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const ep = this._particles[i];
      if (ep && ep.quad === 0 && !ep.additive) curSmoke++;
    }
    const dustCount = Math.min(3, Math.max(0, MAX_SMOKE_PARTICLES - 10 - curSmoke));
    for (let i = 0; i < dustCount; i++) {
      const lat = (this._rnd() - 0.5) * 0.52;
      const outSpd = (0.75 + this._rnd() * 0.85) * s;
      this._pushParticle({
        x: wx + dx * 0.08 + px * lat,
        y: wy + (this._rnd() - 0.5) * 0.34,
        z: wz + dz * 0.08 + pz * lat,
        vx: dx * outSpd + px * (this._rnd() - 0.5) * 0.55,
        vy: 0.25 + this._rnd() * 0.45,
        vz: dz * outSpd + pz * (this._rnd() - 0.5) * 0.55,
        drag: 2.4,
        grav: 0.38,
        age: 0,
        life: 0.85 + this._rnd() * 0.45,
        size0: 0.26 * s,
        size1: 0.96 * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.4,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.62, g0: 0.58, b0: 0.53,
        r1: 0.32, g1: 0.30, b1: 0.29,
        a0: 0.52, a1: 0.0
      });
    }

    // 9 falling brick & concrete rubble crumbs cascading down the wall under gravity (non-smoke quad=1)
    const rubbleFloorY = Math.max(0.02, Math.min(0.18, wy - 0.85));
    for (let i = 0; i < 9; i++) {
      const lat = (this._rnd() - 0.5) * 0.48;
      const outSpd = (0.95 + this._rnd() * 1.65) * s;
      const isBrick = i % 2 === 0;
      this._pushParticle({
        x: wx + dx * 0.06 + px * lat,
        y: wy + (this._rnd() - 0.5) * 0.36,
        z: wz + dz * 0.06 + pz * lat,
        vx: dx * outSpd + px * (this._rnd() - 0.5) * 1.35,
        vy: (0.65 + this._rnd() * 1.75) * s,
        vz: dz * outSpd + pz * (this._rnd() - 0.5) * 1.35,
        drag: 0.45,
        grav: 8.6,
        floorY: rubbleFloorY,
        age: 0,
        life: 0.58 + this._rnd() * 0.34,
        size0: (0.065 + this._rnd() * 0.045) * s,
        size1: 0.042 * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 8.5,
        quad: 1,
        additive: false,
        ribbon: false,
        r0: isBrick ? 0.42 : 0.38,
        g0: isBrick ? 0.24 : 0.37,
        b0: isBrick ? 0.18 : 0.35,
        r1: 0.18, g1: 0.16, b1: 0.15,
        a0: 0.94, a1: 0.0
      });
    }
  }

  spawnExplosion(x, y, z, scale = 1.0, turretCookoff = false, opts = null) {
    const s = Math.max(0.6, scale) * (turretCookoff ? 1.25 : 1.0);
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(x, z, 18.0 + s * 4.0, Math.min(1.5, 0.95 * s));
    }
    if (!opts?.skipScorch) {
      this.addGroundScorch(x, y, z, opts?.isWallBreach ? 0.82 : (1.18 * s), {
        crater: opts?.isWallBreach ? false : Boolean(opts?.crater || turretCookoff || s >= 0.65),
        heavy: opts?.isWallBreach ? false : Boolean(opts?.heavy || turretCookoff || s >= 1.22),
        soft: Boolean(opts?.isWallBreach),
        onRoad: Boolean(opts?.onRoad),
        yOffset: opts?.yOffset
      });
    }
    // Stage 2: Flat expanding asphalt dust ring (0.44s) + 3 dark charred gravel pebbles with ballistic landing!
    this.spawnGroundDustRing(x, y, z, s);
    this.spawnConcreteDebrisChips(x, y, z, s, 3);

    const compact = Boolean(opts?.compactBlast && !turretCookoff);
    const isArmorHit = Boolean(opts?.isArmorHit && !turretCookoff);
    const wVx = Number(opts?.windVx) || 0;
    const wVz = Number(opts?.windVz) || 0;

    // 1. Crisp 0.08..0.10s warm impact core flash at detonation point (skip giant center blotch on armor hits!)
    if (!isArmorHit) {
      this._pushParticle({
        x, y: y + (compact ? 0.30 : 0.42) * s, z,
        vx: 0, vy: 0.32, vz: 0,
        drag: 2.2, grav: 0,
        age: 0, life: compact ? 0.095 : 0.11,
        size0: (compact ? 0.64 : 1.05) * s, size1: (compact ? 1.18 : 2.05) * s,
        rot: this._rnd() * 6.28, vrot: 0,
        quad: 2, additive: true, ribbon: false,
        r0: 1.0, g0: 0.68, b0: 0.32,
        r1: 0.96, g1: 0.22, b1: 0.06,
        a0: compact ? 0.88 : 0.96, a1: 0.0
      });
    }

    // 2. Ragged fiery red-orange flame tongues (skip on armor contact hits where spawnRpgImpactFan provides sharp directional flash + sparks!)
    const fireCount = turretCookoff ? 8 : (isArmorHit ? 0 : (compact ? 3 : 5));
    for (let i = 0; i < fireCount; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (0.5 + this._rnd() * 1.15) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.18 * s,
        y: y + 0.20 + this._rnd() * 0.24 * s,
        z: z + Math.sin(ang) * 0.18 * s,
        vx: Math.cos(ang) * spd,
        vy: (1.2 + this._rnd() * 1.8) * s,
        vz: Math.sin(ang) * spd,
        drag: 2.6, grav: -0.5,
        age: 0, life: (compact ? 0.20 : 0.28) + this._rnd() * 0.18,
        size0: (compact ? 0.36 : 0.48) * s,
        size1: (compact ? 0.88 : 1.28) * s,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.2,
        quad: 1, additive: true, ribbon: false,
        r0: 1.0, g0: 0.42, b0: 0.10,
        r1: 0.82, g1: 0.12, b1: 0.03,
        a0: compact ? 0.86 : 0.94, a1: 0.0
      });
    }

    // 3. Dry low-overdraw grey-brown dust & soot smoke puffs with wind drift (strictly <= MAX_SMOKE_PARTICLES = 96!)
    const smokeCount = turretCookoff ? 10 : (compact ? 4 : 7);
    for (let i = 0; i < smokeCount; i++) {
      const ang = (i / Math.max(1, smokeCount)) * Math.PI * 2 + this._rnd() * 0.45;
      const spd = (0.38 + this._rnd() * 1.15) * s;
      const shade = compact ? (0.20 + this._rnd() * 0.12) : (0.09 + this._rnd() * 0.10);
      this._pushParticle({
        x: x + Math.cos(ang) * 0.22 * s,
        y: y + 0.18 + this._rnd() * 0.22,
        z: z + Math.sin(ang) * 0.22 * s,
        vx: Math.cos(ang) * spd + wVx * 0.65 + 0.22,
        vy: (0.85 + this._rnd() * 1.45) * s,
        vz: Math.sin(ang) * spd + wVz * 0.65 + 0.10,
        drag: 1.55, grav: -0.28,
        age: 0, life: (compact ? 0.75 : 1.00) + this._rnd() * 0.50,
        size0: (compact ? 0.32 : 0.40) * s,
        size1: (compact ? 1.05 : 1.42) * s,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.3,
        quad: 0, additive: false, ribbon: false,
        r0: shade * 1.24, g0: shade * 1.14, b0: shade * 1.02,
        r1: shade * 0.82, g1: shade * 0.82, b1: shade * 0.84,
        a0: compact ? 0.60 : 0.72, a1: 0.0
      });
    }

    // 4. Compact blasts skip duplicate heavy debris splashes & giant dirt clods (grenade/RPG fans already emit crisp shrapnel!)
    if (!compact) {
      this.spawnImpactDebrisSplash(x, y, z, s, true);
      const dirtCount = turretCookoff ? 8 : 5;
      for (let i = 0; i < dirtCount; i++) {
        const ang = this._rnd() * Math.PI * 2;
        const spd = (1.0 + this._rnd() * 2.0) * s;
        this._pushParticle({
          x: x + Math.cos(ang) * 0.20,
          y: y + 0.12,
          z: z + Math.sin(ang) * 0.20,
          vx: Math.cos(ang) * spd,
          vy: (2.6 + this._rnd() * 2.8) * s,
          vz: Math.sin(ang) * spd,
          drag: 0.78, grav: 9.8, floorY: y + 0.03,
          age: 0, life: 0.62 + this._rnd() * 0.38,
          size0: (0.18 + this._rnd() * 0.12) * s,
          size1: (0.38 + this._rnd() * 0.18) * s,
          rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 3.6,
          quad: 0, additive: false, ribbon: false,
          r0: 0.18, g0: 0.15, b0: 0.11,
          r1: 0.13, g1: 0.11, b1: 0.08,
          a0: 0.86, a1: 0.0
        });
      }
    }

    // 5. Crisp thin incandescent shrapnel spark streaks (velocity-stretched glowing ribbons)
    const sparkCount = turretCookoff ? 18 : (compact ? 8 : 12);
    for (let i = 0; i < sparkCount; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (2.8 + this._rnd() * 4.8) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.14,
        y: y + 0.26,
        z: z + Math.sin(ang) * 0.14,
        vx: Math.cos(ang) * spd,
        vy: (2.0 + this._rnd() * 3.6) * s,
        vz: Math.sin(ang) * spd,
        drag: 0.72, grav: 9.6, floorY: y + 0.04, bounce: 0.35,
        age: 0, life: (compact ? 0.32 : 0.44) + this._rnd() * 0.34,
        size0: (compact ? 0.038 : 0.050) * s, size1: 0.018 * s,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.062,
        r0: 1.0, g0: 0.56, b0: 0.16,
        r1: 0.94, g1: 0.18, b1: 0.04,
        a0: 0.98, a1: 0.0
      });
    }
  }

  spawnCollapse(x, y, z, isBridge = false, opts = null) {
    this.addGroundScorch(x, y, z, 1.42, {
      crater: true,
      heavy: true,
      onRoad: Boolean(opts?.onRoad || isBridge),
      yOffset: opts?.yOffset
    });
    const dustCol = isBridge ? [0.34, 0.36, 0.35] : [0.38, 0.36, 0.33];
    for (let i = 0; i < 18; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 0.8 + this._rnd() * 2.2;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.45,
        y: y + 0.3 + this._rnd() * 0.6,
        z: z + Math.sin(ang) * 0.45,
        vx: Math.cos(ang) * spd + 0.25,
        vy: 0.8 + this._rnd() * 1.8,
        vz: Math.sin(ang) * spd,
        drag: 1.6, grav: 0.35,
        age: 0, life: 1.4 + this._rnd() * 1.0,
        size0: 0.65 + this._rnd() * 0.35,
        size1: 2.35 + this._rnd() * 0.85,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.2,
        quad: 0, additive: false, ribbon: false,
        r0: dustCol[0], g0: dustCol[1], b0: dustCol[2],
        r1: dustCol[0] * 0.65, g1: dustCol[1] * 0.65, b1: dustCol[2] * 0.65,
        a0: 0.82, a1: 0.0
      });
    }
  }

  spawnRocketTrailPuff(x, y, z, hot = true) {
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.06,
      y: y + (this._rnd() - 0.5) * 0.06,
      z: z + (this._rnd() - 0.5) * 0.06,
      vx: (this._rnd() - 0.5) * 0.25 + 0.22,
      vy: 0.14 + this._rnd() * 0.16,
      vz: (this._rnd() - 0.5) * 0.25,
      drag: 1.8, grav: -0.08,
      age: 0, life: 0.52 + this._rnd() * 0.28,
      size0: 0.16, size1: 0.68,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.8,
      quad: 0, additive: false, ribbon: false,
      r0: 0.66, g0: 0.65, b0: 0.62,
      r1: 0.36, g1: 0.35, b1: 0.32,
      a0: 0.52, a1: 0.0
    });
    if (hot) {
      this._pushParticle({
        x, y, z,
        vx: (this._rnd() - 0.5) * 0.3,
        vy: (this._rnd() - 0.5) * 0.3,
        vz: (this._rnd() - 0.5) * 0.3,
        drag: 3.5, grav: 0,
        age: 0, life: 0.10,
        size0: 0.26, size1: 0.12,
        rot: this._rnd() * 6.28, vrot: 0,
        quad: 1, additive: true, ribbon: false,
        r0: 1.0, g0: 0.78, b0: 0.32,
        r1: 0.95, g1: 0.32, b1: 0.05,
        a0: 0.95, a1: 0.0
      });
    }
  }

  spawnFootstepDust(x, y, z, dirX = 0, dirZ = 0, ownerUid = null) {
    // Stage 2.36 (?v=236a): Localized low-alpha tactical boot dust right under running soldier heels
    // (rapidly dissipates in 0.34..0.44 s so trail span stays <= 0.8..1.2 m, zero 3-cell grey tube!).
    if (this._countAllSmokePuffs() >= MAX_SMOKE_PARTICLES - 10) return;
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.14,
      y: y + 0.045,
      z: z + (this._rnd() - 0.5) * 0.14,
      vx: -dirX * 0.16 + (this._rnd() - 0.5) * 0.14,
      vy: 0.18 + this._rnd() * 0.16,
      vz: -dirZ * 0.16 + (this._rnd() - 0.5) * 0.14,
      drag: 2.9, grav: 0.45,
      age: 0, life: 0.34 + this._rnd() * 0.10,
      size0: 0.09, size1: 0.24,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.4,
      quad: 0, additive: false, ribbon: false,
      r0: 0.32, g0: 0.33, b0: 0.35,
      r1: 0.22, g1: 0.23, b1: 0.25,
      a0: 0.24, a1: 0.0,
      isMoveDust: true,
      ownerUid
    });
    this._moveDustParticlesSpawned = (this._moveDustParticlesSpawned || 0) + 1;
  }

  spawnDieselExhaust(x, y, z, dirX, dirZ, ownerUid = null) {
    // Compact blue-grey diesel haze localized near exhaust manifold (dissipates within <= 1.2m behind hull!)
    this._pushParticle({
      x, y, z,
      vx: -dirX * 0.26 + (this._rnd() - 0.5) * 0.16,
      vy: 0.32 + this._rnd() * 0.18,
      vz: -dirZ * 0.26 + (this._rnd() - 0.5) * 0.16,
      drag: 2.6, grav: -0.14,
      age: 0, life: 0.42 + this._rnd() * 0.14,
      size0: 0.14, size1: 0.42,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.5,
      quad: 0, additive: false, ribbon: false,
      r0: 0.24, g0: 0.26, b0: 0.30,
      r1: 0.18, g1: 0.20, b1: 0.22,
      a0: 0.36, a1: 0.0,
      isMoveDust: true,
      ownerUid
    });
    this._moveDustParticlesSpawned = (this._moveDustParticlesSpawned || 0) + 1;
    // Kicked-up dark grit/mud clod right behind treads/wheels
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.30,
      y: Math.max(0.05, y - 0.22),
      z: z + (this._rnd() - 0.5) * 0.30,
      vx: -dirX * (0.42 + this._rnd() * 0.38) + (this._rnd() - 0.5) * 0.28,
      vy: 0.72 + this._rnd() * 0.55,
      vz: -dirZ * (0.42 + this._rnd() * 0.38) + (this._rnd() - 0.5) * 0.28,
      drag: 2.0, grav: 7.4, floorY: y - 0.34,
      age: 0, life: 0.32 + this._rnd() * 0.12,
      size0: 0.11, size1: 0.18,
      rot: this._rnd() * 6.28, vrot: 2.8,
      quad: 0, additive: false, ribbon: false,
      r0: 0.18, g0: 0.14, b0: 0.10,
      r1: 0.14, g1: 0.11, b1: 0.08,
      a0: 0.62, a1: 0.0,
      isMoveDust: true,
      ownerUid
    });
    this._moveDustParticlesSpawned = (this._moveDustParticlesSpawned || 0) + 1;
  }

  /**
   * Stage 5.7 Node 3.2: Rare muted dark-grey warmed diesel exhaust puff from stationary MBT engine deck (MTO).
   * Strictly obeys MAX_SMOKE_PARTICLES <= 96, zero fire, zero bright smoke, zero mud droplets, zero GC.
   */
  spawnIdleDieselPuff(x, y, z, dirX, dirZ) {
    let curSmoke = 0;
    const pool = this._particles;
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (p.alive && p.quad === 0 && !p.additive) curSmoke++;
    }
    if (curSmoke >= MAX_SMOKE_PARTICLES - 12) return false;
    this._pushParticle({
      x, y, z,
      vx: -dirX * 0.36 + (this._rnd() - 0.5) * 0.14,
      vy: 0.36 + this._rnd() * 0.18,
      vz: -dirZ * 0.36 + (this._rnd() - 0.5) * 0.14,
      drag: 2.1, grav: -0.16,
      age: 0, life: 0.68 + this._rnd() * 0.22,
      size0: 0.14, size1: 0.44,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.1,
      quad: 0, additive: false, ribbon: false,
      r0: 0.21, g0: 0.22, b0: 0.24,
      r1: 0.16, g1: 0.17, b1: 0.19,
      a0: 0.28, a1: 0.0
    });
    return true;
  }

  spawnEwSparks(x, y, z) {
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + this._rnd() * 0.3;
      const spd = 2.4 + this._rnd() * 3.0;
      this._pushParticle({
        x, y, z,
        vx: Math.cos(a) * spd,
        vy: (this._rnd() - 0.35) * 3.2,
        vz: Math.sin(a) * spd,
        drag: 2.2, grav: 1.5,
        age: 0, life: 0.36 + this._rnd() * 0.24,
        size0: 0.055, size1: 0.025,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.08,
        r0: 0.92, g0: 0.62, b0: 1.0,
        r1: 0.56, g1: 0.18, b1: 0.95,
        a0: 1.0, a1: 0.0
      });
    }
  }

  /**
   * Subtle doorway breach dust & grey smoke puff (NO yellow-orange tank flash under infantry boots!)
   */
  spawnBreachFlashSmoke(x, y, z, nx = 1, nz = 0) {
    for (let i = 0; i < 6; i++) {
      const sp = 0.65 + this._rnd() * 0.95;
      const spread = (this._rnd() - 0.5) * 0.7;
      this._pushParticle({
        x, y: y + 0.22 + this._rnd() * 0.2, z,
        vx: nx * sp - nz * spread,
        vy: 0.40 + this._rnd() * 0.55,
        vz: nz * sp + nx * spread,
        drag: 2.3, grav: -0.18,
        age: 0, life: 0.68 + this._rnd() * 0.34,
        size0: 0.24, size1: 0.88,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.0,
        quad: 0, additive: false, ribbon: false,
        r0: 0.58, g0: 0.57, b0: 0.54,
        r1: 0.30, g1: 0.30, b1: 0.32,
        a0: 0.58, a1: 0.0
      });
    }
  }

  /**
   * Dust & soil puff when infantry squad leaps down into a frontline trench!
   */
  spawnTrenchJumpDust(x, y, z) {
    // Stage 5.8 Node 2.1: Crisp cool grey-concrete boot dust (no muddy yellow-brown halo around soldiers!)
    for (let i = 0; i < 4; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 0.45 + this._rnd() * 0.75;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.18,
        y: y + 0.06,
        z: z + Math.sin(ang) * 0.18,
        vx: Math.cos(ang) * spd,
        vy: 0.32 + this._rnd() * 0.42,
        vz: Math.sin(ang) * spd,
        drag: 2.6, grav: 1.0,
        age: 0, life: 0.30 + this._rnd() * 0.14,
        size0: 0.16, size1: 0.40,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.8,
        quad: 0, additive: false, ribbon: false,
        r0: 0.34, g0: 0.35, b0: 0.37,
        r1: 0.24, g1: 0.25, b1: 0.27,
        a0: 0.28, a1: 0.0
      });
    }
  }

  /**
   * Compact dark diesel soot burst belched by heavy tank/APC on throttle start (localized <= 1.2m behind stern)!
   */
  spawnBlackDieselPlume(x, y, z, dirX, dirZ, ownerUid = null) {
    for (let i = 0; i < 2; i++) {
      this._pushParticle({
        x: x + (this._rnd() - 0.5) * 0.14,
        y: y + this._rnd() * 0.08,
        z: z + (this._rnd() - 0.5) * 0.14,
        vx: -dirX * (0.34 + this._rnd() * 0.24) + (this._rnd() - 0.5) * 0.20,
        vy: 0.38 + this._rnd() * 0.28,
        vz: -dirZ * (0.34 + this._rnd() * 0.24) + (this._rnd() - 0.5) * 0.20,
        drag: 2.5, grav: -0.16,
        age: 0, life: 0.46 + this._rnd() * 0.14,
        size0: 0.18, size1: 0.56,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.6,
        quad: 0, additive: false, ribbon: false,
        r0: 0.08, g0: 0.08, b0: 0.09,
        r1: 0.15, g1: 0.16, b1: 0.17,
        a0: 0.58, a1: 0.0,
        isMoveDust: true,
        ownerUid
      });
      this._moveDustParticlesSpawned = (this._moveDustParticlesSpawned || 0) + 1;
    }
  }

  /**
   * Concrete, brick & fence splinters crushed beneath tank treads!
   */
  spawnTrackDebrisCrush(x, y, z, ownerUid = null) {
    for (let i = 0; i < 3; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 0.55 + this._rnd() * 0.75;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.24,
        y: y + 0.06,
        z: z + Math.sin(ang) * 0.24,
        vx: Math.cos(ang) * spd,
        vy: 0.85 + this._rnd() * 0.75,
        vz: Math.sin(ang) * spd,
        drag: 1.8, grav: 8.8, floorY: y + 0.02, bounce: 0.20,
        age: 0, life: 0.34 + this._rnd() * 0.12,
        size0: 0.09, size1: 0.15,
        rot: this._rnd() * 6.28, vrot: 3.8,
        quad: 0, additive: false, ribbon: false,
        r0: 0.36, g0: 0.31, b0: 0.25,
        r1: 0.24, g1: 0.21, b1: 0.17,
        a0: 0.70, a1: 0.0,
        isMoveDust: true,
        ownerUid
      });
      this._moveDustParticlesSpawned = (this._moveDustParticlesSpawned || 0) + 1;
    }
  }

  /**
   * Short lingering post-detonation dust/smoke plume for Grenade & RPG impacts in SquadCam (pooled, 0 GC).
   */
  spawnBlastDustPlume(x, y, z, scale = 1.0, heavy = false) {
    const s = Math.max(0.7, Math.min(1.8, Number(scale) || 1.0));
    const puffCount = heavy ? 5 : 4;
    for (let i = 0; i < puffCount; i++) {
      const ang = (i / puffCount) * Math.PI * 2 + this._rnd() * 0.55;
      const rad = (0.16 + this._rnd() * 0.38) * s;
      const spd = (0.32 + this._rnd() * 0.58) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * rad,
        y: y + 0.14 + this._rnd() * 0.24,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * spd,
        vy: (heavy ? 0.82 : 0.58) + this._rnd() * 0.50,
        vz: Math.sin(ang) * spd,
        drag: 1.72,
        grav: -0.18,
        age: 0,
        life: (heavy ? 1.05 : 0.82) + this._rnd() * 0.32,
        size0: (heavy ? 0.48 : 0.36) * s,
        size1: (heavy ? 1.55 : 1.18) * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.1,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: heavy ? 0.34 : 0.44,
        g0: heavy ? 0.31 : 0.41,
        b0: heavy ? 0.28 : 0.37,
        r1: 0.26,
        g1: 0.27,
        b1: 0.29,
        a0: heavy ? 0.46 : 0.36,
        a1: 0.0
      });
    }
    const cinderCount = heavy ? 5 : 4;
    for (let c = 0; c < cinderCount; c++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (1.6 + this._rnd() * 2.4) * s;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.16,
        y: y + 0.22,
        z: z + Math.sin(ang) * 0.16,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + this._rnd() * 2.4,
        vz: Math.sin(ang) * spd,
        drag: 1.15,
        grav: 6.4,
        floorY: y + 0.02,
        bounce: 0.32,
        age: 0,
        life: 0.48 + this._rnd() * 0.28,
        size0: 0.055 * s,
        size1: 0.018,
        rot: 0,
        vrot: 0,
        quad: 3,
        additive: true,
        ribbon: true,
        ribbonLen: 0.075,
        r0: 1.0,
        g0: 0.78,
        b0: 0.34,
        r1: 0.95,
        g1: 0.24,
        b1: 0.04,
        a0: 0.95,
        a1: 0.0
      });
    }
  }

  /**
   * Crisp close-quarters electric arc & carbon-shard burst when cutting down an enemy FPV fiber drone.
   */
  spawnDroneCutSparks(x, y, z) {
    // Central electric discharge flash
    this._pushParticle({
      x,
      y: y + 0.48,
      z,
      vx: 0,
      vy: 0.12,
      vz: 0,
      drag: 2.0,
      grav: 0,
      age: 0,
      life: 0.14,
      size0: 0.42,
      size1: 0.85,
      rot: this._rnd() * 6.28,
      vrot: 3.5,
      quad: 2,
      additive: true,
      ribbon: false,
      r0: 0.72,
      g0: 0.96,
      b0: 1.0,
      r1: 0.28,
      g1: 0.74,
      b1: 1.0,
      a0: 0.96,
      a1: 0.0
    });
    // Electric cyan-white & amber short-circuit sparks
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2 + this._rnd() * 0.4;
      const spd = 2.0 + this._rnd() * 2.8;
      const isElectric = i % 2 === 0;
      this._pushParticle({
        x,
        y: y + 0.48,
        z,
        vx: Math.cos(ang) * spd,
        vy: 1.2 + this._rnd() * 2.1,
        vz: Math.sin(ang) * spd,
        drag: 1.35,
        grav: 7.8,
        floorY: y + 0.02,
        bounce: 0.38,
        age: 0,
        life: 0.26 + this._rnd() * 0.18,
        size0: 0.048,
        size1: 0.016,
        rot: 0,
        vrot: 0,
        quad: 3,
        additive: true,
        ribbon: true,
        ribbonLen: 0.065,
        r0: isElectric ? 0.70 : 1.0,
        g0: isElectric ? 0.95 : 0.86,
        b0: isElectric ? 1.0 : 0.42,
        r1: isElectric ? 0.22 : 0.96,
        g1: isElectric ? 0.65 : 0.34,
        b1: isElectric ? 0.98 : 0.08,
        a0: 1.0,
        a1: 0.0
      });
    }
    // Small dark carbon-frame puff as rotor dies
    for (let p = 0; p < 3; p++) {
      const ang = this._rnd() * Math.PI * 2;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.12,
        y: y + 0.42,
        z: z + Math.sin(ang) * 0.12,
        vx: Math.cos(ang) * 0.55,
        vy: 0.45 + this._rnd() * 0.4,
        vz: Math.sin(ang) * 0.55,
        drag: 2.1,
        grav: 0.4,
        age: 0,
        life: 0.48 + this._rnd() * 0.18,
        size0: 0.18,
        size1: 0.56,
        rot: this._rnd() * 6.28,
        vrot: 1.8,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.24,
        g0: 0.26,
        b0: 0.30,
        r1: 0.18,
        g1: 0.20,
        b1: 0.22,
        a0: 0.58,
        a1: 0.0
      });
    }
  }

  /**
   * Dense, asymmetric multi-layered volumetric military smoke screen for Smoke Grenade canister landing.
   * Layered from asphalt (y+0.06m) up to ~2.7-3.0m with varied dark-ash/charcoal radii & slow drift so it
   * visually walls off the street corridor. Strictly pooled & capped by MAX_SMOKE_PARTICLES (96), 0 new shaders!
   */
  spawnSmokeCanisterCloud(x, y, z, scale = 1.0, opacity = 1) {
    this._smokeCanisterSpawns = (this._smokeCanisterSpawns || 0) + 1;
    const s = Math.max(0.85, Math.min(1.6, Number(scale) || 1.0));
    // Brief bright white-amber ignition hiss at canister nozzle
    this._pushParticle({
      x,
      y: y + 0.14,
      z,
      vx: 0,
      vy: 0.42,
      vz: 0,
      drag: 2.2,
      grav: 0,
      age: 0,
      life: 0.19,
      size0: 0.36 * s,
      size1: 0.96 * s,
      rot: this._rnd() * 6.28,
      vrot: 2.2,
      quad: 2,
      additive: true,
      ribbon: false,
      r0: 0.96,
      g0: 0.94,
      b0: 0.88,
      r1: 0.76,
      g1: 0.72,
      b1: 0.64,
      a0: 0.78,
      a1: 0.0
    });

    // The short-lived burst overlaps both the second burst and the persistent
    // tile volumes. Match their warm ash palette and directional ruin-smoke relief.
    let minSz = Infinity;
    let maxSz = 0;
    let peakHeightM = 0;
    const baseWindX = 0.16;
    const baseWindZ = 0.07;

    // Tier 0: Ground-hugging dark-ash shadow underbelly (y+0.06..0.42m, luma ~ 24..38)
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + (this._rnd() - 0.5) * 0.62;
      const asym = (i % 2 === 0 ? 1.24 : 0.78);
      const rad = (0.14 + this._rnd() * 0.68) * s * asym;
      const spd = (0.38 + this._rnd() * 0.56) * s;
      const shade = 0.075 + this._rnd() * 0.045;
      const sz0 = (0.58 + this._rnd() * 0.34) * s;
      const sz1 = (1.62 + this._rnd() * 0.72) * s;
      if (sz0 < minSz) minSz = sz0;
      if (sz1 > maxSz) maxSz = sz1;
      const oy = 0.06 + (i % 4) * 0.10 + this._rnd() * 0.08;
      this._pushParticle({
        x: x + Math.cos(ang) * rad,
        y: y + oy,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * spd + baseWindX * 0.5,
        vy: 0.16 + this._rnd() * 0.22,
        vz: Math.sin(ang) * spd + baseWindZ * 0.5,
        drag: 1.85,
        grav: 0.03,
        floorY: y + 0.06,
        age: 0,
        life: 3.25 + this._rnd() * 1.25,
        size0: sz0,
        size1: sz1,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 0.44,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: shade * 1.06,
        g0: shade * 0.98,
        b0: shade * 0.89,
        r1: shade * 1.18,
        g1: shade * 1.10,
        b1: shade * 1.00,
        a0: (.48 + this._rnd() * .11) * opacity,
        a1: 0.0
      });
    }

    // Tier 1: Mid slate-ash billowing core with alternating dark crevices (y+0.68..1.52m, luma ~ 50..70)
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + 0.38 + (this._rnd() - 0.5) * 0.58;
      const rad = (0.18 + this._rnd() * 0.76) * s;
      const spd = (0.28 + this._rnd() * 0.44) * s;
      const isShadowFold = (i % 3) === 0;
      const shade = isShadowFold ? (0.095 + this._rnd() * 0.035) : (0.175 + this._rnd() * 0.055);
      const sz0 = (0.66 + this._rnd() * 0.44) * s;
      const sz1 = (1.84 + this._rnd() * 0.84) * s;
      if (sz0 < minSz) minSz = sz0;
      if (sz1 > maxSz) maxSz = sz1;
      const oy = 0.68 + (i % 4) * 0.24 + this._rnd() * 0.16;
      const estTop = oy + 0.55 + sz1 * 0.42;
      if (estTop > peakHeightM) peakHeightM = estTop;
      this._pushParticle({
        x: x + Math.cos(ang) * rad,
        y: y + oy,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * spd + baseWindX,
        vy: 0.30 + this._rnd() * 0.28,
        vz: Math.sin(ang) * spd + baseWindZ,
        drag: 1.55,
        grav: -0.02,
        floorY: y + 0.35,
        age: 0,
        life: 3.55 + this._rnd() * 1.35,
        size0: sz0,
        size1: sz1,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 0.36,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: shade * 1.07,
        g0: shade * 0.99,
        b0: shade * 0.90,
        r1: shade * 1.15,
        g1: shade * 1.07,
        b1: shade * 0.98,
        a0: (.38 + this._rnd() * .10) * opacity,
        a1: 0.0
      });
    }

    // Tier 2: Skylit billowing upper caps drifting up to ~2.7-3.1m above asphalt (luma ~ 80..104)
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.22 + (this._rnd() - 0.5) * 0.65;
      const rad = (0.14 + this._rnd() * 0.64) * s;
      const spd = (0.20 + this._rnd() * 0.34) * s;
      const shade = (i % 3 === 1) ? (0.165 + this._rnd() * 0.035) : (0.265 + this._rnd() * 0.045);
      const sz0 = (0.76 + this._rnd() * 0.46) * s;
      const sz1 = (2.06 + this._rnd() * 0.88) * s;
      if (sz0 < minSz) minSz = sz0;
      if (sz1 > maxSz) maxSz = sz1;
      const oy = 1.55 + (i % 3) * 0.36 + this._rnd() * 0.22;
      const estTop = oy + 0.72 + sz1 * 0.40;
      if (estTop > peakHeightM) peakHeightM = estTop;
      this._pushParticle({
        x: x + Math.cos(ang) * rad,
        y: y + oy,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * spd + baseWindX * 1.45,
        vy: 0.36 + this._rnd() * 0.26,
        vz: Math.sin(ang) * spd + baseWindZ * 1.35,
        drag: 1.32,
        grav: -0.04,
        floorY: y + 0.95,
        age: 0,
        life: 3.85 + this._rnd() * 1.35,
        size0: sz0,
        size1: sz1,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 0.28,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: shade * 1.07,
        g0: shade * 0.99,
        b0: shade * 0.91,
        r1: shade * 1.04,
        g1: shade * 0.98,
        b1: shade * 0.91,
        a0: (.28 + this._rnd() * .08) * opacity,
        a1: 0.0
      });
    }

    if (!this._lastSmokeCanisterMeta) {
      this._lastSmokeCanisterMeta = { puffCount: 22, tiers: 3, minSizeM: 0, maxSizeM: 0, peakHeightM: 0 };
    }
    this._lastSmokeCanisterMeta.puffCount = 22;
    this._lastSmokeCanisterMeta.tiers = 3;
    this._lastSmokeCanisterMeta.minSizeM = +minSz.toFixed(2);
    this._lastSmokeCanisterMeta.maxSizeM = +maxSz.toFixed(2);
    this._lastSmokeCanisterMeta.peakHeightM = +peakHeightM.toFixed(2);
  }

  /**
   * Pronounced RPG / MANPADS rear shoulder backblast flash + directional smoke/dust exhaust cone.
   */
  spawnBackblastCone(x, y, z, backNx, backNz, scale = 1.0) {
    const s = Math.max(0.75, Math.min(1.5, Number(scale) || 1.0));
    const blen = Math.hypot(backNx, backNz) || 1;
    const bnx = backNx / blen;
    const bnz = backNz / blen;
    const rx = -bnz;
    const rz = bnx;
    // Hot orange-white backblast flash jet behind launcher venturi
    for (let f = 0; f < 2; f++) {
      const side = (f === 0 ? -0.08 : 0.08);
      this._pushParticle({
        x: x + bnx * (0.14 + f * 0.18) + rx * side,
        y: y + (f === 0 ? 0.02 : -0.03),
        z: z + bnz * (0.14 + f * 0.18) + rz * side,
        vx: bnx * (2.6 + f * 1.1) + rx * side * 2.2,
        vy: 0.18 + this._rnd() * 0.22,
        vz: bnz * (2.6 + f * 1.1) + rz * side * 2.2,
        drag: 3.4,
        grav: 0,
        age: 0,
        life: 0.14 + f * 0.05,
        size0: 0.24 * s,
        size1: 0.54 * s,
        rot: this._rnd() * 6.28,
        vrot: 3.2,
        quad: 2,
        additive: true,
        ribbon: false,
        r0: 1.0,
        g0: 0.82,
        b0: 0.36,
        r1: 0.94,
        g1: 0.36,
        b1: 0.08,
        a0: 0.94,
        a1: 0.0
      });
    }
    // Directional grey-tan backblast exhaust & street-dust cone streaming backward
    for (let i = 0; i < 5; i++) {
      const spread = (this._rnd() - 0.5) * 0.72;
      const spd = (1.5 + this._rnd() * 1.9) * s;
      this._pushParticle({
        x: x + bnx * (0.18 + i * 0.10),
        y: y - 0.04 + (this._rnd() - 0.5) * 0.14,
        z: z + bnz * (0.18 + i * 0.10),
        vx: (bnx + rx * spread) * spd,
        vy: 0.24 + this._rnd() * 0.42,
        vz: (bnz + rz * spread) * spd,
        drag: 2.35,
        grav: -0.10,
        age: 0,
        life: 0.52 + this._rnd() * 0.28,
        size0: 0.24 * s,
        size1: 0.96 * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.6,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.68,
        g0: 0.66,
        b0: 0.62,
        r1: 0.52,
        g1: 0.52,
        b1: 0.50,
        a0: 0.50,
        a1: 0.0
      });
    }
    // Incandescent high-velocity rear backblast sparks & kicked-up gravel behind the launcher tube (0 smoke-cap hit!)
    for (let k = 0; k < 10; k++) {
      const coneSpread = (this._rnd() - 0.5) * 0.56;
      const spd = (4.2 + this._rnd() * 3.6) * s;
      this._pushParticle({
        x: x + bnx * (0.12 + this._rnd() * 0.14),
        y: y + (this._rnd() - 0.5) * 0.10,
        z: z + bnz * (0.12 + this._rnd() * 0.14),
        vx: (bnx + rx * coneSpread) * spd,
        vy: (this._rnd() - 0.35) * 1.6,
        vz: (bnz + rz * coneSpread) * spd,
        drag: 1.9,
        grav: 6.5,
        floorY: Math.max(0.02, y - 0.72),
        age: 0,
        life: 0.18 + this._rnd() * 0.16,
        size0: 0.085 * s,
        size1: 0.024 * s,
        rot: 0,
        vrot: 0,
        quad: 3,
        additive: true,
        ribbon: true,
        ribbonLen: 0.08,
        r0: 1.0, g0: 0.92, b0: 0.56,
        r1: 1.0, g1: 0.36, b1: 0.05,
        a0: 0.98,
        a1: 0.0
      });
    }
    for (let d = 0; d < 4; d++) {
      const spread = (this._rnd() - 0.5) * 0.85;
      const spd = (1.6 + this._rnd() * 2.0) * s;
      this._pushParticle({
        x: x + bnx * 0.28,
        y: Math.max(0.05, y - 0.42),
        z: z + bnz * 0.28,
        vx: (bnx + rx * spread) * spd,
        vy: 1.4 + this._rnd() * 1.4,
        vz: (bnz + rz * spread) * spd,
        drag: 0.85,
        grav: 10.5,
        floorY: Math.max(0.02, y - 0.72),
        age: 0,
        life: 0.38 + this._rnd() * 0.24,
        size0: 0.075 * s,
        size1: 0.055 * s,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 10.0,
        quad: 1,
        additive: false,
        ribbon: false,
        r0: 0.22, g0: 0.20, b0: 0.18,
        r1: 0.15, g1: 0.14, b1: 0.13,
        a0: 0.88,
        a1: 0.0
      });
    }
  }

  /**
   * Concrete/brick spall chips, fine stone dust & ricochet sparks bursting off cover/wall under incoming fire!
   * Runs strictly on the existing pre-allocated particle ring buffer (0 new shaders, 0 GC!).
   */
  spawnCoverConcreteSpall(x, y, z, dirX = 0, dirZ = 0, heavy = false) {
    const dLen = Math.hypot(dirX, dirZ);
    const nx = dLen > 0.01 ? (dirX / dLen) : 0;
    const nz = dLen > 0.01 ? (dirZ / dLen) : 0;
    const chipCount = heavy ? 9 : 6;
    for (let i = 0; i < chipCount; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = (1.4 + this._rnd() * 2.4) * (heavy ? 1.2 : 1.0);
      this._pushParticle({
        x: x + (this._rnd() - 0.5) * 0.22,
        y: y + 0.06 + this._rnd() * 0.28,
        z: z + (this._rnd() - 0.5) * 0.22,
        vx: nx * (1.2 + this._rnd() * 1.4) + Math.cos(ang) * spd * 0.65,
        vy: 1.4 + this._rnd() * 2.2,
        vz: nz * (1.2 + this._rnd() * 1.4) + Math.sin(ang) * spd * 0.65,
        drag: 0.9, grav: 9.8, floorY: Math.max(0.02, y - 0.35), bounce: 0.36,
        age: 0, life: 0.38 + this._rnd() * 0.26,
        size0: 0.065 + this._rnd() * 0.045, size1: 0.045,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 14.0,
        quad: 0, additive: false, ribbon: false,
        r0: 0.44, g0: 0.42, b0: 0.39,
        r1: 0.28, g1: 0.27, b1: 0.26,
        a0: 0.92, a1: 0.0
      });
    }
    const dustCount = heavy ? 5 : 4;
    for (let d = 0; d < dustCount; d++) {
      const ang = this._rnd() * Math.PI * 2;
      // Stage 5.9 Node 2.3: Crisp grey-beige concrete dust fountains erupting off front block face (MAX_SMOKE_PARTICLES <= 96!)
      this._pushParticle({
        x: x + nx * (0.04 + d * 0.03) + (this._rnd() - 0.5) * 0.16,
        y: y + 0.08 + this._rnd() * 0.14,
        z: z + nz * (0.04 + d * 0.03) + (this._rnd() - 0.5) * 0.16,
        vx: nx * (0.78 + this._rnd() * 0.65) + Math.cos(ang) * 0.42,
        vy: 0.72 + this._rnd() * 0.88,
        vz: nz * (0.78 + this._rnd() * 0.65) + Math.sin(ang) * 0.42,
        drag: 2.2, grav: 1.05,
        age: 0, life: 0.52 + this._rnd() * 0.28,
        size0: 0.14, size1: 0.52,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.4,
        quad: 0, additive: false, ribbon: false,
        r0: 0.66, g0: 0.62, b0: 0.55,
        r1: 0.44, g1: 0.42, b1: 0.39,
        a0: 0.68, a1: 0.0
      });
    }
    const sparkCount = heavy ? 7 : 5;
    for (let s = 0; s < sparkCount; s++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 2.4 + this._rnd() * 3.4;
      this._pushParticle({
        x, y: y + 0.12 + this._rnd() * 0.20, z,
        vx: nx * 1.4 + Math.cos(ang) * spd * 0.72,
        vy: 1.5 + this._rnd() * 2.4,
        vz: nz * 1.4 + Math.sin(ang) * spd * 0.72,
        drag: 1.3, grav: 9.4, floorY: Math.max(0.02, y - 0.35), bounce: 0.42,
        age: 0, life: 0.26 + this._rnd() * 0.18,
        size0: 0.038, size1: 0.015,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.055,
        r0: 1.0, g0: 0.90, b0: 0.52,
        r1: 1.0, g1: 0.38, b1: 0.10,
        a0: 0.96, a1: 0.0
      });
    }
  }

  /**
   * Brick dust & hot ricochet sparks when an atmospheric stray bullet hits behind a sprinting soldier's heel!
   */
  spawnStreetRicochetDust(x, y, z) {
    for (let i = 0; i < 4; i++) {
      const ang = this._rnd() * Math.PI * 2;
      this._pushParticle({
        x, y: y + 0.08, z,
        vx: Math.cos(ang) * (0.7 + this._rnd() * 0.9),
        vy: 0.85 + this._rnd() * 0.9,
        vz: Math.sin(ang) * (0.7 + this._rnd() * 0.9),
        drag: 2.0, grav: 1.8,
        age: 0, life: 0.52 + this._rnd() * 0.25,
        size0: 0.18, size1: 0.65,
        rot: this._rnd() * 6.28, vrot: 2.0,
        quad: 0, additive: false, ribbon: false,
        r0: 0.56, g0: 0.42, b0: 0.34,
        r1: 0.38, g1: 0.34, b1: 0.30,
        a0: 0.72, a1: 0.0
      });
    }
    for (let s = 0; s < 6; s++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 2.6 + this._rnd() * 3.8;
      this._pushParticle({
        x, y: y + 0.10, z,
        vx: Math.cos(ang) * spd,
        vy: 1.8 + this._rnd() * 2.8,
        vz: Math.sin(ang) * spd,
        drag: 1.2, grav: 9.2, floorY: y + 0.02, bounce: 0.42,
        age: 0, life: 0.34 + this._rnd() * 0.20,
        size0: 0.042, size1: 0.018,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.06,
        r0: 1.0, g0: 0.92, b0: 0.54,
        r1: 1.0, g1: 0.38, b1: 0.08,
        a0: 1.0, a1: 0.0
      });
    }
  }

  /**
   * Stage 4A + 5.4a: Zero-GC 2B14 82mm mortar muzzle flash (<= 58ms crisp core) + wind-drifted propellant jet
   * aligned strictly to the 2B14 tube mouth (+0.414m forward, +1.15m up), respecting MAX_SMOKE_PARTICLES <= 96.
   */
  spawnMortarMuzzleBurst(x, y, z, dirX = 0.7, dirZ = -0.7, windVx = 0, windVz = 0) {
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const dx = dirX / dLen;
    const dz = dirZ / dLen;
    // Exact 2B14 82mm tube muzzle mouth coordinates
    const mx = x, my = y + .85, mz = z;

    // 0. Short crisp muzzle flash core at barrel mouth (<= 56ms, compact, zero viewport flood!)
    this._pushParticle({
      x: mx + dx * 0.04, y: my + 0.08, z: mz + dz * 0.04,
      vx: dx * 0.45, vy: 1.35, vz: dz * 0.45,
      drag: 3.4, grav: 0,
      age: 0, life: 0.054,
      size0: 0.24, size1: 0.52,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.88, b0: 0.48,
      r1: 1.0, g1: 0.38, b1: 0.08,
      a0: 0.94, a1: 0.0
    });

    // 1. Crisp short additive muzzle flash sparks (~0.11–0.16s, pooled _lpSparks, 0 GC!)
    for (let i = 0; i < 6; i++) {
      const sp = this._lpSparks[this._lpSparkCursor++ % this._lpSparks.length];
      const spr = (this._rnd() - 0.5) * 0.85;
      const spd = 2.2 + this._rnd() * 2.4;
      sp.active = true;
      sp.x = mx + (this._rnd() - 0.5) * 0.05;
      sp.y = my + (this._rnd() - 0.5) * 0.04;
      sp.z = mz + (this._rnd() - 0.5) * 0.05;
      sp.vx = dx * spd * 0.36 + (this._rnd() - 0.5) * 0.55 + windVx * 0.15;
      sp.vy = spd * 1.18 + 1.1 + spr * 0.35;
      sp.vz = dz * spd * 0.36 + (this._rnd() - 0.5) * 0.55 + windVz * 0.15;
      sp.drag = 3.0;
      sp.grav = 3.4;
      sp.floorY = y + 0.04;
      sp.age = 0;
      sp.life = 0.11 + this._rnd() * 0.06;
      sp.w0 = 0.068;
      sp.w1 = 0.016;
      sp.lenSec = 0.044;
      sp.r0 = 1.0; sp.g0 = 0.92; sp.b0 = 0.52;
      sp.r1 = 1.0; sp.g1 = 0.36; sp.b1 = 0.06;
      sp.a0 = 0.96;
      sp.tag = 5;
      this._lpLifetimeSpawns.sparks++;
    }

    // 2. Wind-drifted propellant smoke stream erupting steeply from mortar muzzle (pooled _lpSmokePuffs, strictly <= MAX_SMOKE_PARTICLES!)
    const curSmoke = this._countAllSmokePuffs();
    const budget = Math.max(0, Math.min(6, MAX_SMOKE_PARTICLES - curSmoke));
    for (let p = 0; p < budget; p++) {
      const pf = this._lpSmokePuffs[this._lpSmokeCursor++ % this._lpSmokePuffs.length];
      const frac = p / Math.max(1, budget);
      pf.active = true;
      pf.x = mx + dx * (0.03 + frac * 0.10) + (this._rnd() - 0.5) * 0.07;
      pf.y = my + frac * 0.24;
      pf.z = mz + dz * (0.03 + frac * 0.10) + (this._rnd() - 0.5) * 0.07;
      pf.vx = dx * (0.48 + frac * 0.42) + windVx * (0.85 + frac * 0.55) + (this._rnd() - 0.5) * 0.22;
      pf.vy = 1.75 + (1 - frac) * 1.35 + this._rnd() * 0.35;
      pf.vz = dz * (0.48 + frac * 0.42) + windVz * (0.85 + frac * 0.55) + (this._rnd() - 0.5) * 0.22;
      pf.drag = 1.25;
      pf.grav = -0.18;
      pf.floorY = y + 0.06;
      pf.age = 0;
      pf.life = 0.65 + this._rnd() * 0.32;
      pf.size0 = 0.065 + frac * 0.025;
      pf.size1 = 0.22 + frac * 0.09;
      pf.yaw = this._rnd() * 6.283;
      pf.pitch = this._rnd() * 6.283;
      pf.roll = this._rnd() * 6.283;
      pf.vyaw = (this._rnd() - 0.5) * 2.4;
      pf.vpitch = (this._rnd() - 0.5) * 2.0;
      pf.sx = 1.12;
      pf.sy = 0.88;
      pf.sz = 1.04;
      pf.r0 = 0.62; pf.g0 = 0.63; pf.b0 = 0.62;
      pf.r1 = 0.30; pf.g1 = 0.32; pf.b1 = 0.34;
      pf.a0 = 0.44;
      pf.tag = 5;
      this._lpLifetimeSpawns.puffs++;
    }
    this._mortarMuzzleBurstsCount++;
  }

  /**
   * Block 4 / Stage 4A + 5.4a: Dense low grey-brown dust ring around 2B14 baseplate on concrete sidewalk (0 GC!).
   */
  spawnMortarBaseplateBlast(x, y, z, dirX = 0.7, dirZ = -0.7, windVx = 0, windVz = 0, opts = null) {
    if (!opts?.skipMuzzle) {
      this.spawnMortarMuzzleBurst(x, y, z, dirX, dirZ, windVx, windVz);
    }
    // Dense surface-hugging sidewalk dust ring centered on baseplate
    this.spawnGroundDustRing(x, y, z, 0.96);
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2 + (this._rnd() - 0.5) * 0.28;
      const spd = 1.15 + this._rnd() * 0.95;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.18,
        y: y + 0.065,
        z: z + Math.sin(ang) * 0.18,
        vx: Math.cos(ang) * spd + windVx * 0.35,
        vy: 0.14 + this._rnd() * 0.20,
        vz: Math.sin(ang) * spd + windVz * 0.35,
        drag: 2.65, grav: 0.35, floorY: y + 0.03,
        age: 0, life: 0.44 + this._rnd() * 0.20,
        size0: 0.16, size1: 0.46,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.4,
        quad: 0, additive: false, ribbon: false,
        r0: 0.40, g0: 0.37, b0: 0.32,
        r1: 0.25, g1: 0.24, b1: 0.22,
        a0: 0.58, a1: 0.0
      });
    }
    // Low baseplate dust/clod kick using pre-allocated _lpSmokePuffs respecting MAX_SMOKE_PARTICLES
    const curSmoke = this._countAllSmokePuffs();
    const dustBudget = Math.max(0, Math.min(4, MAX_SMOKE_PARTICLES - curSmoke));
    for (let i = 0; i < dustBudget; i++) {
      const pf = this._lpSmokePuffs[this._lpSmokeCursor++ % this._lpSmokePuffs.length];
      const ang = (i / Math.max(1, dustBudget)) * Math.PI * 2 + this._rnd() * 0.4;
      const spd = 1.05 + this._rnd() * 1.05;
      pf.active = true;
      pf.x = x + Math.cos(ang) * 0.22;
      pf.y = y + 0.07;
      pf.z = z + Math.sin(ang) * 0.22;
      pf.vx = Math.cos(ang) * spd + windVx * 0.40;
      pf.vy = 0.35 + this._rnd() * 0.35;
      pf.vz = Math.sin(ang) * spd + windVz * 0.40;
      pf.drag = 2.2;
      pf.grav = 1.25;
      pf.floorY = y + 0.04;
      pf.age = 0;
      pf.life = 0.46 + this._rnd() * 0.22;
      pf.size0 = 0.11;
      pf.size1 = 0.26;
      pf.yaw = this._rnd() * 6.283;
      pf.pitch = this._rnd() * 6.283;
      pf.roll = 0;
      pf.vyaw = 1.6;
      pf.vpitch = 1.2;
      pf.sx = 1.15; pf.sy = 0.68; pf.sz = 1.15;
      pf.r0 = 0.34; pf.g0 = 0.31; pf.b0 = 0.27;
      pf.r1 = 0.23; pf.g1 = 0.21; pf.b1 = 0.19;
      pf.a0 = 0.50;
      pf.tag = 5;
      this._lpLifetimeSpawns.puffs++;
    }
  }

  /**
   * Stage 5.4a: Thin semi-transparent grey smoke puff along 82mm mortar climb & whistling dive (0 new samplers).
   */
  spawnMortarFlightSmokePuff(x, y, z, vx = 0, vy = 0, vz = 0) {
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.04,
      y: y + (this._rnd() - 0.5) * 0.04,
      z: z + (this._rnd() - 0.5) * 0.04,
      vx: -vx * 0.03 + (this._rnd() - 0.5) * 0.22,
      vy: -vy * 0.02 + 0.10 + this._rnd() * 0.15,
      vz: -vz * 0.03 + (this._rnd() - 0.5) * 0.22,
      drag: 1.85, grav: -0.06,
      age: 0, life: 0.58 + this._rnd() * 0.22,
      size0: 0.105, size1: 0.34,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.2,
      quad: 0, additive: false, ribbon: false,
      r0: 0.73, g0: 0.70, b0: 0.66,
      r1: 0.50, g1: 0.46, b1: 0.42,
      a0: 0.36, a1: 0.0
    });
  }

  /**
   * Stage 5.4a: Exact t=1.0 multi-layer 82mm mortar contact detonation:
   *  (1) Short hot core flash (<= 60 ms, compact radius -> 0 fullscreen orange washout!)
   *  (2) Surface-hugging shockwave dust ring
   *  (3) Ballistic fan of dark concrete/soil fragments + decaying column of dark-ash gunpowder smoke
   */
  spawnMortarImpactBlast(x, y, z, opts = null) {
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(x, z, 21.0, 1.12);
    }
    if (!opts?.skipScorch) {
      this.addGroundScorch(x, y, z, 1.16, {
        crater: true,
        heavy: false,
        onRoad: Boolean(opts?.onRoad),
        yOffset: opts?.yOffset
      });
    }
    const wVx = Number(opts?.windVx) || 0;
    const wVz = Number(opts?.windVz) || 0;

    // 1. Short hot core flash in epicenter (life = 55ms <= 60ms!)
    this._pushParticle({
      x, y: y + 0.26, z,
      vx: 0, vy: 0.35, vz: 0,
      drag: 2.8, grav: 0,
      age: 0, life: 0.055,
      size0: 0.48, size1: 1.02,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.80, b0: 0.38,
      r1: 0.96, g1: 0.28, b1: 0.06,
      a0: 0.92, a1: 0.0
    });
    for (let f = 0; f < 2; f++) {
      const ang = this._rnd() * Math.PI * 2;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.12, y: y + 0.18, z: z + Math.sin(ang) * 0.12,
        vx: Math.cos(ang) * 0.75, vy: 1.35 + this._rnd() * 0.85, vz: Math.sin(ang) * 0.75,
        drag: 3.2, grav: -0.3,
        age: 0, life: 0.058,
        size0: 0.32, size1: 0.74,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.0,
        quad: 1, additive: true, ribbon: false,
        r0: 1.0, g0: 0.52, b0: 0.14,
        r1: 0.86, g1: 0.16, b1: 0.03,
        a0: 0.88, a1: 0.0
      });
    }

    // 2. Asymmetric multi-layered ground shockwave dust & rising smoke core (zero uniform 10-sphere ring!)
    this.spawnGroundDustRing(x, y, z, 1.14);
    this._spawnAsymmetricHeDustCloud(x, y, z, {
      isMortar: true,
      baseRadiusM: 0.86,
      baseSizeM: 0.36,
      windVx: wVx,
      windVz: wVz
    });

    // 3. Ballistic fan of dark concrete/soil fragments & hot shrapnel sparks
    this.spawnConcreteDebrisChips(x, y, z, 1.24, 9);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + (this._rnd() - 0.5) * 0.72;
      const spd = 1.35 + this._rnd() * 2.25;
      this._pushParticle({
        x: x + Math.cos(ang) * (0.06 + 0.14 * this._rnd()),
        y: y + 0.12,
        z: z + Math.sin(ang) * (0.06 + 0.14 * this._rnd()),
        vx: Math.cos(ang) * spd,
        vy: 2.85 + this._rnd() * 2.65,
        vz: Math.sin(ang) * spd,
        drag: 0.72, grav: 9.8, floorY: y + 0.03, bounce: 0.22,
        age: 0, life: 0.68 + this._rnd() * 0.36,
        size0: 0.12 + this._rnd() * 0.08,
        size1: 0.20 + this._rnd() * 0.11,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 4.2,
        quad: 0, additive: false, ribbon: false,
        r0: 0.16, g0: 0.14, b0: 0.12,
        r1: 0.11, g1: 0.10, b1: 0.09,
        a0: 0.88, a1: 0.0
      });
    }
    for (let i = 0; i < 10; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 3.2 + this._rnd() * 4.4;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.12,
        y: y + 0.20,
        z: z + Math.sin(ang) * 0.12,
        vx: Math.cos(ang) * spd,
        vy: 2.2 + this._rnd() * 3.4,
        vz: Math.sin(ang) * spd,
        drag: 0.82, grav: 9.6, floorY: y + 0.04, bounce: 0.28,
        age: 0, life: 0.26 + this._rnd() * 0.20,
        size0: 0.034, size1: 0.014,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.048,
        r0: 1.0, g0: 0.62, b0: 0.20,
        r1: 0.90, g1: 0.20, b1: 0.04,
        a0: 0.94, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.4a: Heavy 152mm HQ Artillery (`АРТА`) shell detonation:
   *  - Compact fierce core flash (<= 58ms, 0 fullscreen orange washout!)
   *  - Powerful ground shockwave ring
   *  - Heavy ejection of large dark concrete/earth clods
   *  - Dense billowing column of dark smoke
   */
  spawnHqArta152ImpactBlast(x, y, z, scale = 1.42, opts = null) {
    const s = Math.max(1.05, Math.min(1.65, Number(scale) || 1.42));
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(x, z, 26.0, 1.45);
    }
    if (!opts?.skipScorch) {
      this.addGroundScorch(x, y, z, 1.44 * Math.min(1.3, s), {
        crater: true,
        heavy: true,
        onRoad: Boolean(opts?.onRoad),
        yOffset: opts?.yOffset
      });
    }
    const wVx = Number(opts?.windVx) || 0;
    const wVz = Number(opts?.windVz) || 0;

    // 1. Compact hot detonation flash (58ms -> crisp impact punch, globalMeanLuma < 58!)
    this._pushParticle({
      x, y: y + 0.34, z,
      vx: 0, vy: 0.48, vz: 0,
      drag: 2.6, grav: 0,
      age: 0, life: 0.058,
      size0: 0.68, size1: 1.42,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.82, b0: 0.40,
      r1: 0.96, g1: 0.26, b1: 0.05,
      a0: 0.94, a1: 0.0
    });
    for (let f = 0; f < 3; f++) {
      const ang = (f / 3) * Math.PI * 2 + this._rnd() * 0.6;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.18, y: y + 0.22, z: z + Math.sin(ang) * 0.18,
        vx: Math.cos(ang) * 1.15, vy: 1.85 + this._rnd() * 1.25, vz: Math.sin(ang) * 1.15,
        drag: 3.0, grav: -0.35,
        age: 0, life: 0.14 + this._rnd() * 0.06,
        size0: 0.42, size1: 0.96,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.2,
        quad: 1, additive: true, ribbon: false,
        r0: 1.0, g0: 0.46, b0: 0.12,
        r1: 0.82, g1: 0.14, b1: 0.03,
        a0: 0.88, a1: 0.0
      });
    }

    // 2. Powerful ground shockwave dust ring + fast radial blast wave
    this.spawnGroundDustRing(x, y, z, 1.78);
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2 + (this._rnd() - 0.5) * 0.18;
      const spd = 3.1 + this._rnd() * 1.9;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.28,
        y: y + 0.09,
        z: z + Math.sin(ang) * 0.28,
        vx: Math.cos(ang) * spd + wVx * 0.35,
        vy: 0.20 + this._rnd() * 0.28,
        vz: Math.sin(ang) * spd + wVz * 0.35,
        drag: 2.35, grav: 0.40, floorY: y + 0.03,
        age: 0, life: 0.56 + this._rnd() * 0.24,
        size0: 0.28, size1: 0.88,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.5,
        quad: 0, additive: false, ribbon: false,
        r0: 0.32, g0: 0.30, b0: 0.27,
        r1: 0.20, g1: 0.20, b1: 0.19,
        a0: 0.70, a1: 0.0
      });
    }

    // 3. Heavy breakup of large dark concrete/earth clods + shrapnel streaks
    this.spawnConcreteDebrisChips(x, y, z, 1.52, 12);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + (this._rnd() - 0.5) * 0.45;
      const spd = 1.85 + this._rnd() * 2.75;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.20,
        y: y + 0.14,
        z: z + Math.sin(ang) * 0.20,
        vx: Math.cos(ang) * spd,
        vy: 3.6 + this._rnd() * 3.4,
        vz: Math.sin(ang) * spd,
        drag: 0.68, grav: 9.8, floorY: y + 0.03, bounce: 0.24,
        age: 0, life: 0.82 + this._rnd() * 0.42,
        size0: 0.18 + this._rnd() * 0.09,
        size1: 0.30 + this._rnd() * 0.12,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 4.5,
        quad: 0, additive: false, ribbon: false,
        r0: 0.15, g0: 0.13, b0: 0.10,
        r1: 0.10, g1: 0.09, b1: 0.08,
        a0: 0.92, a1: 0.0
      });
    }
    for (let i = 0; i < 12; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 4.0 + this._rnd() * 5.2;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.16,
        y: y + 0.24,
        z: z + Math.sin(ang) * 0.16,
        vx: Math.cos(ang) * spd,
        vy: 2.8 + this._rnd() * 4.2,
        vz: Math.sin(ang) * spd,
        drag: 0.78, grav: 9.6, floorY: y + 0.04, bounce: 0.30,
        age: 0, life: 0.30 + this._rnd() * 0.24,
        size0: 0.042, size1: 0.016,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.054,
        r0: 1.0, g0: 0.58, b0: 0.18,
        r1: 0.88, g1: 0.18, b1: 0.04,
        a0: 0.96, a1: 0.0
      });
    }

    // 4. Dense tall column of dark smoke
    for (let p = 0; p < 10; p++) {
      const frac = p / 9;
      const ang = p * 1.95 + this._rnd() * 0.4;
      const rad = 0.14 + (1 - frac) * 0.32;
      const shade = 0.09 + frac * 0.06 + this._rnd() * 0.025;
      this._pushParticle({
        x: x + Math.cos(ang) * rad,
        y: y + 0.20 + frac * 0.78,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * (0.35 + (1 - frac) * 0.62) + wVx * (0.60 + frac * 0.40),
        vy: 1.65 + frac * 2.45 + this._rnd() * 0.55,
        vz: Math.sin(ang) * (0.35 + (1 - frac) * 0.62) + wVz * (0.60 + frac * 0.40),
        drag: 1.22, grav: -0.26,
        age: 0, life: 1.35 + frac * 0.58 + this._rnd() * 0.30,
        size0: 0.36 + frac * 0.18,
        size1: 1.25 + frac * 0.62,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.1,
        quad: 0, additive: false, ribbon: false,
        r0: shade * 1.05, g0: shade * 1.03, b0: shade * 1.00,
        r1: shade * 0.88, g1: shade * 0.90, b1: shade * 0.94,
        a0: 0.82 - frac * 0.10, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.4b: Directed 125-mm 2A46M tank muzzle flame & propellant gas cone + wide asphalt-hugging
   * shockwave dust ring beneath the barrel mouth (0 new samplers, 0 GC, globalMeanLuma < 58!).
   */
  spawnTank125MuzzleBlast(mx, my, mz, dirX, dirY, dirZ, groundY = 0) {
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(mx, mz, 22.0, 1.25);
    }
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const dx = dirX / dLen;
    const dz = dirZ / dLen;
    const px = -dz;
    const pz = dx;

    // 1. Crisp 58ms incandescent muzzle core + forward axial propellant flame cone
    this._pushParticle({
      x: mx, y: my, z: mz,
      vx: 0, vy: 0, vz: 0,
      drag: 4.2, grav: 0,
      age: 0, life: 0.058,
      size0: 0.42, size1: 0.76,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.94, b0: 0.64,
      r1: 1.0, g1: 0.44, b1: 0.08,
      a0: 0.96, a1: 0.0
    });
    for (let k = 0; k < 3; k++) {
      const distF = 0.28 + k * 0.34;
      this._pushParticle({
        x: mx + dx * distF, y: my + dirY * distF, z: mz + dz * distF,
        vx: dx * (4.6 - k * 0.8), vy: dirY * 1.8 + (this._rnd() - 0.5) * 0.35, vz: dz * (4.6 - k * 0.8),
        drag: 4.8, grav: 0,
        age: 0, life: 0.082 + k * 0.018,
        size0: 0.42 - k * 0.06, size1: 0.92 - k * 0.10,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 3.0,
        quad: 1, additive: true, ribbon: false,
        r0: 1.0, g0: 0.72, b0: 0.24,
        r1: 0.90, g1: 0.22, b1: 0.03,
        a0: 0.92 - k * 0.12, a1: 0.0
      });
    }

    // An expanding annulus normal to the bore. Use the existing smoke atlas.
    for (let i=0;i<9;i++) {
      const t=i*Math.PI*2/9, c=Math.cos(t), s=Math.sin(t);
      const rx=px*c-dx*dirY*s, ry=dLen*s, rz=pz*c-dz*dirY*s;
      this._pushParticle({
        x:mx+rx*.045,y:my+ry*.045,z:mz+rz*.045,
        vx:dirX*.9+rx*2.8,vy:dirY*.9+ry*2.8,vz:dirZ*.9+rz*2.8,
        drag:5,grav:0,age:0,life:.28,size0:.12,size1:.43,
        rot:t,vrot:1,quad:0,additive:false,ribbon:false,
        r0:.88,g0:.80,b0:.67,r1:.46,g1:.45,b1:.42,a0:.46,a1:0
      });
    }
    // 2. Forward & V-cone powder-gas plume + forward powder sparks
    for (let i = 0; i < 8; i++) {
      const side = (i % 2 === 0 ? 1 : -1) * (0.45 + (i >> 1) * 0.36);
      const fwdSpd = 3.2 + this._rnd() * 2.4;
      this._pushParticle({
        x: mx + dx * (0.18 + (i >> 1) * 0.22) + px * side * 0.16,
        y: my + dirY * 0.2 + (this._rnd() - 0.4) * 0.12,
        z: mz + dz * (0.18 + (i >> 1) * 0.22) + pz * side * 0.16,
        vx: dx * fwdSpd + px * side * 1.45,
        vy: 0.24 + this._rnd() * 0.36,
        vz: dz * fwdSpd + pz * side * 1.45,
        drag: 3.1, grav: -0.18,
        age: 0, life: 0.62 + this._rnd() * 0.32,
        size0: 0.32, size1: 1.18,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.0,
        quad: 0, additive: false, ribbon: false,
        r0: 0.54, g0: 0.52, b0: 0.48,
        r1: 0.26, g1: 0.26, b1: 0.28,
        a0: 0.62, a1: 0.0
      });
    }
    for (let s = 0; s < 10; s++) {
      const sp = 5.4 + this._rnd() * 5.2;
      const lat = (this._rnd() - 0.5) * 2.2;
      this._pushParticle({
        x: mx, y: my, z: mz,
        vx: dx * sp + px * lat,
        vy: dirY * sp + (this._rnd() - 0.25) * 1.6,
        vz: dz * sp + pz * lat,
        drag: 1.9, grav: 7.6, floorY: groundY + 0.04,
        age: 0, life: 0.18 + this._rnd() * 0.16,
        size0: 0.046, size1: 0.018,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.062,
        r0: 1.0, g0: 0.90, b0: 0.52,
        r1: 1.0, g1: 0.38, b1: 0.06,
        a0: 0.96, a1: 0.0
      });
    }

    // 3. Wide asphalt-hugging blast shockwave dust directly beneath the 125-mm muzzle mouth
    const dustCx = mx + dx * 0.42;
    const dustCz = mz + dz * 0.42;
    this.spawnGroundDustRing(dustCx, groundY, dustCz, 1.72);
    for (let d = 0; d < 12; d++) {
      const ang = (d / 12) * Math.PI * 2 + (this._rnd() - 0.5) * 0.22;
      const radSpd = 2.65 + this._rnd() * 1.85;
      this._pushParticle({
        x: dustCx + Math.cos(ang) * 0.34,
        y: groundY + 0.075,
        z: dustCz + Math.sin(ang) * 0.34,
        vx: Math.cos(ang) * radSpd + dx * 1.35,
        vy: 0.14 + this._rnd() * 0.20,
        vz: Math.sin(ang) * radSpd + dz * 1.35,
        drag: 2.75, grav: 0.32, floorY: groundY + 0.03,
        age: 0, life: 0.52 + this._rnd() * 0.24,
        size0: 0.30, size1: 0.98,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.5,
        quad: 0, additive: false, ribbon: false,
        r0: 0.44, g0: 0.41, b0: 0.36,
        r1: 0.25, g1: 0.24, b1: 0.23,
        a0: 0.64, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.4b: Directed 125-mm HE-FRAG (`ОФС`) impact on a 5-story panel facade / window / cover:
   *  - Fiery detonation core seated inside the window/breach aperture (<= 65ms, globalMeanLuma < 58!)
   *  - Directed outward spray of crushed grey concrete falling ballistically to street/sidewalk
   *  - High-velocity rebar/steel sparks
   *  - Billowing cement-grey dust rolling laterally along the facade wall
   */
  spawnTank125FacadeImpact(ix, iy, iz, outNx = 0, outNz = 1, groundY = 0, opts = null) {
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(ix, iz, 23.0, 1.30);
    }
    const nLen = Math.hypot(outNx, outNz) || 1;
    const nx = outNx / nLen;
    const nz = outNz / nLen;
    const tx = -nz;
    const tz = nx;
    const floorY = groundY + 0.03;

    if (!opts?.isHighFacade) {
      this.addGroundScorch(ix + nx * 0.12, groundY, iz + nz * 0.12, 1.24, {
        crater: true,
        heavy: false,
        onRoad: Boolean(opts?.onRoad)
      });
    }
    this.spawnGroundDustRing(ix + nx * 0.32, groundY, iz + nz * 0.32, 1.18);

    // 1. Fiery blast core seated inside the window/breach opening (compact, fierce, <= 65ms core!)
    this._pushParticle({
      x: ix + nx * 0.06, y: iy, z: iz + nz * 0.06,
      vx: nx * 0.55, vy: 0.28, vz: nz * 0.55,
      drag: 3.4, grav: 0,
      age: 0, life: 0.062,
      size0: 0.52, size1: 1.12,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.84, b0: 0.42,
      r1: 0.96, g1: 0.28, b1: 0.05,
      a0: 0.95, a1: 0.0
    });
    for (let f = 0; f < 3; f++) {
      const lat = (f - 1) * 0.22;
      this._pushParticle({
        x: ix + tx * lat + nx * 0.05,
        y: iy - 0.08 + f * 0.10,
        z: iz + tz * lat + nz * 0.05,
        vx: nx * (1.2 + this._rnd() * 0.9) + tx * lat * 1.4,
        vy: 0.85 + this._rnd() * 0.95,
        vz: nz * (1.2 + this._rnd() * 0.9) + tz * lat * 1.4,
        drag: 3.6, grav: -0.35,
        age: 0, life: 0.14 + this._rnd() * 0.06,
        size0: 0.36, size1: 0.82,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.4,
        quad: 1, additive: true, ribbon: false,
        r0: 1.0, g0: 0.46, b0: 0.10,
        r1: 0.78, g1: 0.12, b1: 0.02,
        a0: 0.90, a1: 0.0
      });
    }

    // 2. Directed outward spray of crushed grey concrete chunks arcing ballistically to sidewalk/street
    this.spawnConcreteDebrisChips(ix + nx * 0.28, groundY, iz + nz * 0.28, 1.36, 10);
    for (let c = 0; c < 14; c++) {
      const lat = (this._rnd() - 0.5) * 1.45;
      const outSpd = 2.4 + this._rnd() * 3.8;
      const grey = 0.22 + this._rnd() * 0.13;
      this._pushParticle({
        x: ix + nx * 0.10 + tx * (this._rnd() - 0.5) * 0.48,
        y: iy + (this._rnd() - 0.5) * 0.42,
        z: iz + nz * 0.10 + tz * (this._rnd() - 0.5) * 0.48,
        vx: nx * outSpd + tx * lat * 1.85,
        vy: 1.35 + this._rnd() * 2.85,
        vz: nz * outSpd + tz * lat * 1.85,
        drag: 0.85, grav: 12.2, floorY, bounce: 0.26,
        age: 0, life: 0.74 + this._rnd() * 0.44,
        size0: 0.11 + this._rnd() * 0.09,
        size1: 0.08 + this._rnd() * 0.06,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 11.5,
        quad: 2, additive: false, ribbon: false,
        r0: grey * 1.04, g0: grey * 1.03, b0: grey * 1.00,
        r1: grey * 0.72, g1: grey * 0.72, b1: grey * 0.74,
        a0: 0.96, a1: 0.0
      });
    }

    // 3. Rebar & steel spall sparks snapping outward from the shattered concrete panel
    for (let s = 0; s < 16; s++) {
      const spread = (this._rnd() - 0.5) * 1.45;
      const spd = 4.2 + this._rnd() * 5.6;
      const sx = nx * Math.cos(spread) + tx * Math.sin(spread);
      const sz = nz * Math.cos(spread) + tz * Math.sin(spread);
      this.spawnLowPolySpark(
        ix + nx * 0.08 + tx * (this._rnd() - 0.5) * 0.24,
        iy + (this._rnd() - 0.5) * 0.26,
        iz + nz * 0.08 + tz * (this._rnd() - 0.5) * 0.24,
        sx * spd,
        1.1 + this._rnd() * 3.4,
        sz * spd,
        0.22 + this._rnd() * 0.20,
        0.038, 0.011, 0.088,
        1.0, 0.86, 0.48,
        0.96, 0.32, 0.05,
        0.98, 1.65, 9.4, floorY, 4
      );
    }

    // 4. Billowing cement-grey dust rolling laterally along the facade wall & down over the sidewalk
    for (let d = 0; d < 10; d++) {
      const side = ((d % 5) - 2) * 0.38 + (this._rnd() - 0.5) * 0.22;
      const outPush = 1.15 + this._rnd() * 1.45;
      const shade = 0.34 + this._rnd() * 0.12;
      this._pushParticle({
        x: ix + nx * 0.16 + tx * side * 0.65,
        y: iy + (d < 5 ? -0.18 : 0.22) + (this._rnd() - 0.5) * 0.24,
        z: iz + nz * 0.16 + tz * side * 0.65,
        vx: nx * outPush + tx * side * 1.55,
        vy: (d < 5 ? -0.25 : 0.75) + this._rnd() * 0.65,
        vz: nz * outPush + tz * side * 1.55,
        drag: 1.85, grav: 0.14, floorY: groundY + 0.08,
        age: 0, life: 1.15 + this._rnd() * 0.55,
        size0: 0.36, size1: 1.38,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.2,
        quad: 0, additive: false, ribbon: false,
        r0: shade * 1.04, g0: shade * 1.03, b0: shade * 1.00,
        r1: shade * 0.74, g1: shade * 0.75, b1: shade * 0.77,
        a0: 0.72, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.4b: Snappy 30-mm 2A72 autocannon (`БТР-82А`) muzzle flash + gleaming brass 30x165mm casing
   * ejected right-and-upward from the turret receiver chute (0 GC, 0 new samplers).
   */
  spawnAutocannon30mmMuzzleAndCasing(mx, my, mz, breechX, breechY, breechZ, dirX, dirY, dirZ, rightX, rightZ, groundY = 0) {
    this._pushParticle({
      x: mx, y: my, z: mz,
      vx: 0, vy: 0, vz: 0,
      drag: 4.6, grav: 0,
      age: 0, life: 0.048,
      size0: 0.28, size1: 0.58,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.90, b0: 0.52,
      r1: 1.0, g1: 0.42, b1: 0.08,
      a0: 0.95, a1: 0.0
    });
    this._pushParticle({
      x: mx + dirX * 0.14, y: my, z: mz + dirZ * 0.14,
      vx: dirX * 2.4 + (this._rnd() - 0.5) * 0.5,
      vy: 0.26 + this._rnd() * 0.22,
      vz: dirZ * 2.4 + (this._rnd() - 0.5) * 0.5,
      drag: 3.2, grav: -0.15,
      age: 0, life: 0.36 + this._rnd() * 0.16,
      size0: 0.16, size1: 0.52,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.0,
      quad: 0, additive: false, ribbon: false,
      r0: 0.52, g0: 0.50, b0: 0.48,
      r1: 0.28, g1: 0.28, b1: 0.30,
      a0: 0.44, a1: 0.0
    });
    // Eject 30x165mm brass casing sharply to the right-and-upward
    const rLen = Math.hypot(rightX, rightZ) || 1;
    const rx = rightX / rLen;
    const rz = rightZ / rLen;
    const sideSpd = 1.75 + this._rnd() * 0.85;
    const backSpd = 0.20 + this._rnd() * 0.35;
    this._pushParticle({
      x: breechX + rx * 0.25,
      y: breechY + 0.06,
      z: breechZ + rz * 0.25,
      vx: rx * sideSpd - dirX * backSpd,
      vy: .75 + this._rnd() * .4,
      vz: rz * sideSpd - dirZ * backSpd,
      drag: 0.42, grav: 9.8, floorY: groundY + 0.03, bounce: 0.32,
      age: 0, life: 0.62 + this._rnd() * 0.22,
      size0: 0.064, size1: 0.054,
      rot: this._rnd() * 6.28, vrot: 15.0 + this._rnd() * 7.0,
      quad: 3, additive: false, ribbon: false,
      r0: 0.98, g0: 0.82, b0: 0.34,
      r1: 0.72, g1: 0.56, b1: 0.22,
      a0: 0.98, a1: 0.0
    });
  }

  /**
   * Stage 5.4b: Staccato 30-mm HEI/AP-T round impact cascade on concrete facade or vehicle armor.
   */
  spawnAutocannon30mmImpact(ix, iy, iz, outNx = 0, outNz = 1, groundY = 0, isArmor = false) {
    const nLen = Math.hypot(outNx, outNz) || 1;
    const nx = outNx / nLen;
    const nz = outNz / nLen;
    const tx = -nz;
    const tz = nx;
    const floorY = groundY + 0.03;

    this._pushParticle({
      x: ix + nx * 0.04, y: iy, z: iz + nz * 0.04,
      vx: nx * 0.35, vy: 0.15, vz: nz * 0.35,
      drag: 4.5, grav: 0,
      age: 0, life: 0.046,
      size0: 0.22, size1: 0.48,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.86, b0: 0.46,
      r1: 0.96, g1: 0.34, b1: 0.06,
      a0: 0.92, a1: 0.0
    });
    if (!isArmor) {
      this.spawnConcreteDebrisChips(ix + nx * 0.18, groundY, iz + nz * 0.18, 0.92, 4);
      for (let c = 0; c < 5; c++) {
        const lat = (this._rnd() - 0.5) * 0.95;
        const spd = 1.8 + this._rnd() * 2.6;
        const grey = 0.26 + this._rnd() * 0.12;
        this._pushParticle({
          x: ix + nx * 0.05, y: iy, z: iz + nz * 0.05,
          vx: nx * spd + tx * lat * 1.3,
          vy: 0.95 + this._rnd() * 1.9,
          vz: nz * spd + tz * lat * 1.3,
          drag: 0.9, grav: 11.8, floorY, bounce: 0.24,
          age: 0, life: 0.52 + this._rnd() * 0.28,
          size0: 0.072, size1: 0.052,
          rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 12.0,
          quad: 2, additive: false, ribbon: false,
          r0: grey, g0: grey, b0: grey * 0.98,
          r1: grey * 0.75, g1: grey * 0.75, b1: grey * 0.77,
          a0: 0.92, a1: 0.0
        });
      }
    }
    for (let s = 0; s < 10; s++) {
      const spread = (this._rnd() - 0.5) * 1.35;
      const spd = 3.6 + this._rnd() * 4.8;
      const sx = nx * Math.cos(spread) + tx * Math.sin(spread);
      const sz = nz * Math.cos(spread) + tz * Math.sin(spread);
      this.spawnLowPolySpark(
        ix + nx * 0.04, iy, iz + nz * 0.04,
        sx * spd, 0.9 + this._rnd() * 2.8, sz * spd,
        0.16 + this._rnd() * 0.16,
        0.032, 0.009, 0.078,
        1.0, 0.88, 0.52,
        0.96, 0.36, 0.06,
        0.96, 1.8, 9.2, floorY, 4
      );
    }
    for (let d = 0; d < 3; d++) {
      const lat = (d - 1) * 0.24;
      const sh = isArmor ? 0.20 : 0.38;
      this._pushParticle({
        x: ix + nx * 0.08 + tx * lat, y: iy, z: iz + nz * 0.08 + tz * lat,
        vx: nx * (0.85 + this._rnd() * 0.75) + tx * lat * 1.2,
        vy: 0.35 + this._rnd() * 0.45,
        vz: nz * (0.85 + this._rnd() * 0.75) + tz * lat * 1.2,
        drag: 2.1, grav: 0.10, floorY: groundY + 0.06,
        age: 0, life: 0.68 + this._rnd() * 0.32,
        size0: 0.22, size1: 0.78,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.4,
        quad: 0, additive: false, ribbon: false,
        r0: sh * 1.04, g0: sh * 1.03, b0: sh * 1.00,
        r1: sh * 0.76, g1: sh * 0.77, b1: sh * 0.80,
        a0: 0.58, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.4b: Blue-grey (`сизый дым`) turbofan exhaust puff trailing the low-altitude HQ Cruise Missile (`РАКЕТА`).
   */
  spawnCruiseMissileTrailPuff(x, y, z, vx = 0, vy = 0, vz = 0) {
    this._pushParticle({
      x: x + (this._rnd() - 0.5) * 0.08,
      y: y + (this._rnd() - 0.5) * 0.08,
      z: z + (this._rnd() - 0.5) * 0.08,
      vx: -vx * 0.65 + (this._rnd() - 0.5) * 0.45,
      vy: -vy * 0.45 + 0.18 + this._rnd() * 0.24,
      vz: -vz * 0.65 + (this._rnd() - 0.5) * 0.45,
      drag: 1.65, grav: -0.10,
      age: 0, life: 0.78 + this._rnd() * 0.34,
      size0: 0.18, size1: 0.72,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.3,
      quad: 0, additive: false, ribbon: false,
      r0: 0.56, g0: 0.61, b0: 0.69,
      r1: 0.36, g1: 0.40, b1: 0.46,
      a0: 0.40, a1: 0.0
    });
  }

  /**
   * Stage 5.4b: Exact t=1.0 volumetric HQ Cruise Missile (`РАКЕТА`) warhead detonation:
   *  - Fiery-black warhead core strictly contained inside the building/tile footprint (0 fullscreen orange washout!)
   *  - Powerful ground shockwave ring
   *  - Heavy concrete panel/slab breakup & earth clods
   *  - Towering dense black-ash smoke column
   */
  spawnCruiseMissileDetonation(ix, iy, iz, groundY = 0, opts = null) {
    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(ix, iz, 32.0, 1.50);
    }
    const wVx = Number(opts?.windVx) || 0;
    const wVz = Number(opts?.windVz) || 0;
    if (!opts?.skipScorch) {
      this.addGroundScorch(ix, groundY, iz, 1.92, {
        crater: true,
        heavy: true,
        onRoad: Boolean(opts?.onRoad)
      });
    }

    // 1. Contained fiery-black warhead core strictly within building/tile footprint (radius <= 1.65m, globalMeanLuma < 58!)
    this._pushParticle({
      x: ix, y: iy + 0.38, z: iz,
      vx: 0, vy: 0.65, vz: 0,
      drag: 2.6, grav: 0,
      age: 0, life: 0.072,
      size0: 0.82, size1: 1.62,
      rot: this._rnd() * 6.28, vrot: 0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.78, b0: 0.34,
      r1: 0.92, g1: 0.22, b1: 0.04,
      a0: 0.94, a1: 0.0
    });
    for (let f = 0; f < 5; f++) {
      const ang = (f / 5) * Math.PI * 2 + this._rnd() * 0.45;
      const rOff = 0.20 + this._rnd() * 0.26;
      this._pushParticle({
        x: ix + Math.cos(ang) * rOff, y: iy + 0.24 + (f % 2) * 0.24, z: iz + Math.sin(ang) * rOff,
        vx: Math.cos(ang) * 1.1, vy: 1.75 + this._rnd() * 1.45, vz: Math.sin(ang) * 1.1,
        drag: 3.1, grav: -0.45,
        age: 0, life: 0.16 + this._rnd() * 0.08,
        size0: 0.48, size1: 1.12,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 2.4,
        quad: 1, additive: true, ribbon: false,
        r0: 0.98, g0: 0.42, b0: 0.10,
        r1: 0.64, g1: 0.10, b1: 0.02,
        a0: 0.88, a1: 0.0
      });
    }
    // Swirling oily-black outer core wrapping the inner ember heart ("огненно-чёрное ядро")
    for (let b = 0; b < 8; b++) {
      const ang = (b / 8) * Math.PI * 2 + 0.2;
      this._pushParticle({
        x: ix + Math.cos(ang) * 0.34, y: iy + 0.28 + (b % 3) * 0.22, z: iz + Math.sin(ang) * 0.34,
        vx: Math.cos(ang) * 1.35, vy: 1.45 + this._rnd() * 1.15, vz: Math.sin(ang) * 1.35,
        drag: 2.2, grav: -0.25,
        age: 0, life: 0.65 + this._rnd() * 0.35,
        size0: 0.48, size1: 1.28,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.8,
        quad: 0, additive: false, ribbon: false,
        r0: 0.115, g0: 0.115, b0: 0.125,
        r1: 0.155, g1: 0.155, b1: 0.170,
        a0: 0.80, a1: 0.0
      });
    }

    // 2. Powerful radial ground shockwave ring
    this.spawnGroundDustRing(ix, groundY, iz, 2.20);
    for (let k = 0; k < 14; k++) {
      const ang = (k / 14) * Math.PI * 2 + (this._rnd() - 0.5) * 0.16;
      const spd = 3.6 + this._rnd() * 2.2;
      this._pushParticle({
        x: ix + Math.cos(ang) * 0.36,
        y: groundY + 0.09,
        z: iz + Math.sin(ang) * 0.36,
        vx: Math.cos(ang) * spd + wVx * 0.35,
        vy: 0.22 + this._rnd() * 0.32,
        vz: Math.sin(ang) * spd + wVz * 0.35,
        drag: 2.2, grav: 0.38, floorY: groundY + 0.03,
        age: 0, life: 0.64 + this._rnd() * 0.28,
        size0: 0.34, size1: 1.08,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.5,
        quad: 0, additive: false, ribbon: false,
        r0: 0.30, g0: 0.28, b0: 0.26,
        r1: 0.18, g1: 0.18, b1: 0.19,
        a0: 0.72, a1: 0.0
      });
    }

    // 3. Heavy concrete slab/panel breakup (urban) OR thrown soil/turf clods (natural earth) & shrapnel streaks
    const isEarthBlast = typeof this.classifySurfaceAt === 'function' && this.classifySurfaceAt(ix, iz) === 'earth';
    this.spawnConcreteDebrisChips(ix, groundY, iz, 1.62, 14);
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + (this._rnd() - 0.5) * 0.4;
      const spd = 2.4 + this._rnd() * 3.6;
      const sh = 0.15 + (i % 3) * 0.05;
      this._pushParticle({
        x: ix + Math.cos(ang) * 0.26,
        y: iy + 0.22,
        z: iz + Math.sin(ang) * 0.26,
        vx: Math.cos(ang) * spd,
        vy: 4.2 + this._rnd() * 4.4,
        vz: Math.sin(ang) * spd,
        drag: 0.65, grav: 10.4, floorY: groundY + 0.03, bounce: 0.24,
        age: 0, life: 0.95 + this._rnd() * 0.48,
        size0: 0.20 + this._rnd() * 0.11,
        size1: 0.26 + this._rnd() * 0.12,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 6.5,
        quad: 2, additive: false, ribbon: false,
        r0: isEarthBlast ? sh * 1.18 : sh * 1.02,
        g0: isEarthBlast ? sh * 0.92 : sh * 0.99,
        b0: isEarthBlast ? sh * 0.58 : sh * 0.94,
        r1: isEarthBlast ? sh * 0.88 : sh * 0.78,
        g1: isEarthBlast ? sh * 0.70 : sh * 0.76,
        b1: isEarthBlast ? sh * 0.44 : sh * 0.73,
        a0: 0.94, a1: 0.0
      });
    }
    for (let i = 0; i < 16; i++) {
      const ang = this._rnd() * Math.PI * 2;
      const spd = 4.6 + this._rnd() * 6.2;
      this._pushParticle({
        x: ix + Math.cos(ang) * 0.20,
        y: iy + 0.30,
        z: iz + Math.sin(ang) * 0.20,
        vx: Math.cos(ang) * spd,
        vy: 3.4 + this._rnd() * 4.8,
        vz: Math.sin(ang) * spd,
        drag: 0.76, grav: 9.8, floorY: groundY + 0.04, bounce: 0.30,
        age: 0, life: 0.34 + this._rnd() * 0.26,
        size0: 0.046, size1: 0.018,
        rot: 0, vrot: 0,
        quad: 3, additive: true, ribbon: true, ribbonLen: 0.058,
        r0: 1.0, g0: 0.60, b0: 0.18,
        r1: 0.90, g1: 0.18, b1: 0.04,
        a0: 0.96, a1: 0.0
      });
    }

    // 4. Tall column of dense black-ash smoke rising high above the block
    for (let p = 0; p < 18; p++) {
      const frac = p / 17;
      const ang = p * 2.15 + this._rnd() * 0.35;
      const rad = 0.18 + (1 - Math.abs(frac - 0.55)) * 0.44;
      const shade = 0.112 + frac * 0.082 + this._rnd() * 0.02;
      this._pushParticle({
        x: ix + Math.cos(ang) * rad,
        y: iy + 0.28 + frac * 3.85,
        z: iz + Math.sin(ang) * rad,
        vx: Math.cos(ang) * (0.36 + frac * 0.52) + wVx * (0.55 + frac * 0.45),
        vy: 2.65 + frac * 3.85 + this._rnd() * 0.65,
        vz: Math.sin(ang) * (0.36 + frac * 0.52) + wVz * (0.55 + frac * 0.45),
        drag: 1.05, grav: -0.30,
        age: 0, life: 1.85 + frac * 0.90 + this._rnd() * 0.35,
        size0: 0.64 + frac * 0.42,
        size1: 1.85 + frac * 1.05,
        rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 0.95,
        quad: 0, additive: false, ribbon: false,
        r0: shade * 1.04, g0: shade * 1.04, b0: shade * 1.05,
        r1: shade * 0.92, g1: shade * 0.94, b1: shade * 0.98,
        a0: 0.82 - frac * 0.10, a1: 0.0
      });
    }
  }

  /**
   * Block 4: Billowing white-grey MLRS rocket backblast & orange exhaust behind stabilizer jacks!
   */
  spawnMlrsBackblast(x, y, z, dirX = 1, dirZ = 0) {
    const bx = x - dirX * 0.75;
    const bz = z - dirZ * 0.75;
    for (let i = 0; i < 8; i++) {
      this._pushParticle({
        x: bx + (this._rnd() - 0.5) * 0.35,
        y: y + 0.38 + this._rnd() * 0.18,
        z: bz + (this._rnd() - 0.5) * 0.35,
        vx: -dirX * (2.6 + this._rnd() * 2.4) + (this._rnd() - 0.5) * 1.1,
        vy: 0.65 + this._rnd() * 0.95,
        vz: -dirZ * (2.6 + this._rnd() * 2.4) + (this._rnd() - 0.5) * 1.1,
        drag: 2.1, grav: -0.35,
        age: 0, life: 0.78 + this._rnd() * 0.38,
        size0: 0.36, size1: 1.55,
        rot: this._rnd() * 6.28, vrot: 1.8,
        quad: 0, additive: false, ribbon: false,
        r0: 0.78, g0: 0.76, b0: 0.72,
        r1: 0.42, g1: 0.42, b1: 0.44,
        a0: 0.84, a1: 0.0
      });
    }
    this._pushParticle({
      x: bx, y: y + 0.45, z: bz,
      vx: -dirX * 2.2, vy: 0.3, vz: -dirZ * 2.2,
      drag: 3.5, grav: 0,
      age: 0, life: 0.18,
      size0: 0.55, size1: 1.05,
      rot: this._rnd() * 6.28, vrot: 4.0,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.78, b0: 0.32,
      r1: 1.0, g1: 0.32, b1: 0.06,
      a0: 0.94, a1: 0.0
    });
  }

  /**
   * Block 4: Hot curling cordite smoke trailing an ejected tank brass stub casing!
   */
  spawnBreechCasingSmoke(x, y, z) {
    for (let i = 0; i < 3; i++) {
      this._pushParticle({
        x: x + (this._rnd() - 0.5) * 0.08,
        y: y + (this._rnd() - 0.5) * 0.06,
        z: z + (this._rnd() - 0.5) * 0.08,
        vx: (this._rnd() - 0.5) * 0.35,
        vy: 0.55 + this._rnd() * 0.45,
        vz: (this._rnd() - 0.5) * 0.35,
        drag: 1.8, grav: -0.25,
        age: 0, life: 0.62 + this._rnd() * 0.25,
        size0: 0.12, size1: 0.44,
        rot: this._rnd() * 6.28, vrot: 1.5,
        quad: 0, additive: false, ribbon: false,
        r0: 0.76, g0: 0.74, b0: 0.68,
        r1: 0.44, g1: 0.44, b1: 0.46,
        a0: 0.62, a1: 0.0
      });
    }
  }

  // ── Shared Zero-GC Low-Poly First-Second Weapon VFX Pool (Slots 1–3) ──────

  spawnLowPolySpark(x, y, z, vx, vy, vz, life, w0, w1, lenSec, r0, g0, b0, r1, g1, b1, a0 = 0.98, drag = 1.9, grav = 6.2, floorY = 0.02, tag = 0) {
    const pool = this._lpSparks;
    const len = pool.length;
    let slot = null;
    for (let k = 0; k < len; k++) {
      const idx = (this._lpSparkCursor + k) % len;
      if (!pool[idx].active) {
        slot = pool[idx];
        this._lpSparkCursor = (idx + 1) % len;
        break;
      }
    }
    if (!slot) {
      slot = pool[this._lpSparkCursor];
      this._lpSparkCursor = (this._lpSparkCursor + 1) % len;
    }
    slot.active = true;
    slot.x = x; slot.y = y; slot.z = z;
    slot.vx = vx; slot.vy = vy; slot.vz = vz;
    slot.drag = drag; slot.grav = grav; slot.floorY = floorY;
    slot.age = 0; slot.life = life;
    slot.w0 = w0; slot.w1 = w1; slot.lenSec = lenSec;
    slot.r0 = r0; slot.g0 = g0; slot.b0 = b0;
    slot.r1 = r1; slot.g1 = g1; slot.b1 = b1;
    slot.a0 = a0; slot.tag = tag;
    this._lpLifetimeSpawns.sparks++;
    return slot;
  }

  spawnLowPolySmokePuff(x, y, z, vx, vy, vz, life, size0, size1, r0, g0, b0, r1, g1, b1, a0 = 0.46, drag = 2.4, grav = -0.10, floorY = 0.04, tag = 0) {
    // Strictly respect global MAX_SMOKE_PARTICLES = 96 cap (evict oldest low-poly puff if full, never exceed 96!)
    const pool = this._lpSmokePuffs;
    const len = pool.length;
    const totalSmoke = this._countAllSmokePuffs();
    let slot = null;
    if (totalSmoke >= MAX_SMOKE_PARTICLES) {
      let oldestAge = -1;
      for (let i = 0; i < len; i++) {
        if (pool[i].active && pool[i].age > oldestAge) {
          oldestAge = pool[i].age;
          slot = pool[i];
        }
      }
      if (!slot) return null;
    } else {
      for (let k = 0; k < len; k++) {
        const idx = (this._lpSmokeCursor + k) % len;
        if (!pool[idx].active) {
          slot = pool[idx];
          this._lpSmokeCursor = (idx + 1) % len;
          break;
        }
      }
      if (!slot) {
        slot = pool[this._lpSmokeCursor];
        this._lpSmokeCursor = (this._lpSmokeCursor + 1) % len;
      }
    }
    slot.active = true;
    slot.x = x; slot.y = y; slot.z = z;
    slot.vx = vx; slot.vy = vy; slot.vz = vz;
    slot.drag = drag; slot.grav = grav; slot.floorY = floorY;
    slot.age = 0; slot.life = life;
    slot.size0 = size0; slot.size1 = size1;
    slot.yaw = this._rnd() * 6.283;
    slot.pitch = this._rnd() * 6.283;
    slot.roll = this._rnd() * 6.283;
    slot.vyaw = (this._rnd() - 0.5) * 2.2;
    slot.vpitch = (this._rnd() - 0.5) * 1.8;
    slot.sx = 0.88 + this._rnd() * 0.34;
    slot.sy = 0.74 + this._rnd() * 0.28;
    slot.sz = 0.88 + this._rnd() * 0.34;
    slot.r0 = r0; slot.g0 = g0; slot.b0 = b0;
    slot.r1 = r1; slot.g1 = g1; slot.b1 = b1;
    slot.a0 = a0; slot.tag = tag;
    this._lpLifetimeSpawns.puffs++;
    return slot;
  }

  spawnLowPolyRibbonSeg(x0, y0, z0, x1, y1, z1, life, w0, w1, r0, g0, b0, r1, g1, b1, a0 = 0.56, tag = 0) {
    const pool = this._lpRibbons;
    const len = pool.length;
    let slot = null;
    for (let k = 0; k < len; k++) {
      const idx = (this._lpRibbonCursor + k) % len;
      if (!pool[idx].active) {
        slot = pool[idx];
        this._lpRibbonCursor = (idx + 1) % len;
        break;
      }
    }
    if (!slot) {
      slot = pool[this._lpRibbonCursor];
      this._lpRibbonCursor = (this._lpRibbonCursor + 1) % len;
    }
    slot.active = true;
    slot.x0 = x0; slot.y0 = y0; slot.z0 = z0;
    slot.x1 = x1; slot.y1 = y1; slot.z1 = z1;
    slot.vx = (this._rnd() - 0.5) * 0.14;
    slot.vy = 0.08 + this._rnd() * 0.10;
    slot.vz = (this._rnd() - 0.5) * 0.14;
    slot.age = 0; slot.life = life;
    slot.w0 = w0; slot.w1 = w1;
    slot.jag0 = (this._rnd() - 0.5) * 0.55;
    slot.jag1 = (this._rnd() - 0.5) * 0.55;
    slot.r0 = r0; slot.g0 = g0; slot.b0 = b0;
    slot.r1 = r1; slot.g1 = g1; slot.b1 = b1;
    slot.a0 = a0; slot.tag = tag;
    this._lpLifetimeSpawns.ribbons++;
    return slot;
  }

  /**
   * Slot 1 — Автомат (Эталон А3): one crisp impulse of a 3-round short burst (0 GC!).
   * - Dense forward cone of 14 sharp additive orange-white muzzle-brake sparks (ZERO laser beam!)
   * - 2 small semi-transparent dark-gray faceted low-poly smoke puffs (ZERO big white blob!)
   */
  spawnRifleImpulseLowPoly(x, y, z, dirX, dirY, dirZ, groundY = 0) {
    const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
    const nx = dirX / dLen;
    const ny = dirY / dLen;
    const nz = dirZ / dLen;
    const rx = -nz;
    const rz = nx;
    const floor = Number.isFinite(groundY) ? (groundY + 0.02) : 0.02;

    // 1. Tight forward cone of 14 sharp additive orange-white sparks from the muzzle brake
    for (let i = 0; i < 14; i++) {
      const coneAng = (this._rnd() - 0.5) * 0.52;
      const pitchOff = (this._rnd() - 0.42) * 0.34;
      const isCore = i < 6;
      const spd = isCore ? (4.6 + this._rnd() * 2.8) : (2.8 + this._rnd() * 3.2);
      const sx = nx * Math.cos(coneAng) + rx * Math.sin(coneAng);
      const sz = nz * Math.cos(coneAng) + rz * Math.sin(coneAng);
      const sy = ny + pitchOff;
      this.spawnLowPolySpark(
        x + nx * (0.04 + this._rnd() * 0.05),
        y + (this._rnd() - 0.5) * 0.025,
        z + nz * (0.04 + this._rnd() * 0.05),
        sx * spd, sy * spd + 0.18, sz * spd,
        isCore ? (0.125 + this._rnd() * 0.055) : (0.145 + this._rnd() * 0.065),
        isCore ? 0.050 : 0.036,
        0.012,
        isCore ? 0.074 : 0.058,
        1.0, isCore ? 0.96 : 0.86, isCore ? 0.78 : 0.44,
        1.0, 0.40, 0.06,
        1.0, 2.5, isCore ? 2.4 : 5.4, floor, 1
      );
    }

    // 2. Subtle soft alpha gunsmoke wisp (ZERO faceted octahedra, ZERO big white blobs!)
    const side = (this._rnd() - 0.5) * 0.16;
    const fwd = 0.46 + this._rnd() * 0.26;
    this._pushParticle({
      x: x + nx * 0.10 + rx * side * 0.15,
      y: Math.max(floor + 0.14, y + 0.02),
      z: z + nz * 0.10 + rz * side * 0.15,
      vx: nx * fwd + rx * side,
      vy: 0.18 + this._rnd() * 0.12,
      vz: nz * fwd + rz * side,
      drag: 2.6, grav: -0.05,
      age: 0, life: 0.32 + this._rnd() * 0.08,
      size0: 0.07, size1: 0.20,
      rot: this._rnd() * 6.28, vrot: (this._rnd() - 0.5) * 1.1,
      quad: 0, additive: false, ribbon: false,
      isBackblast: true,
      r0: 0.38, g0: 0.39, b0: 0.40,
      r1: 0.26, g1: 0.27, b1: 0.28,
      a0: 0.28, a1: 0.0
    });
  }

  /**
   * Slot 2 — Граната (Эталон Г3): crisp orange-yellow fuse sparks flaking immediately behind flying low-poly grenade (0 GC!).
   */
  spawnGrenadeFuseSparksLowPoly(x, y, z, vx, vy, vz, count = 2, groundY = 0) {
    const vLen = Math.hypot(vx, vy, vz) || 1;
    const bnx = -vx / vLen;
    const bny = -vy / vLen;
    const bnz = -vz / vLen;
    const rx = -bnz;
    const rz = bnx;
    const floor = Number.isFinite(groundY) ? (groundY + 0.02) : 0.02;
    for (let i = 0; i < count; i++) {
      const sp = 1.65 + this._rnd() * 1.45;
      const lat = (this._rnd() - 0.5) * 0.90;
      const up = (this._rnd() - 0.35) * 0.85;
      this.spawnLowPolySpark(
        x + bnx * 0.04 + (this._rnd() - 0.5) * 0.02,
        y + bny * 0.04 + (this._rnd() - 0.5) * 0.02,
        z + bnz * 0.04 + (this._rnd() - 0.5) * 0.02,
        bnx * sp + rx * lat,
        bny * sp + up,
        bnz * sp + rz * lat,
        0.155 + this._rnd() * 0.055,
        0.046, 0.014, 0.105,
        1.0, 0.95, 0.44,
        1.0, 0.44, 0.05,
        1.0, 2.0, 3.8, floor, 2
      );
    }
  }

  /**
   * Stage 5.16b Node 3.2 — RPG-7 Launch Plume:
   * Compact muzzle & rear venturi ignition flash + soft conical grey-white backblast smoke jet behind venturi bell.
   * ZERO flat white low-poly triangles on asphalt (`rpgFlatWhiteTriangleDefectCount = 0`) and ZERO radial stick fans!
   */
  spawnRpgLaunchLowPoly(frontX, frontY, frontZ, backX, backY, backZ, dirX, dirY, dirZ, groundY = 0) {
    const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
    const nx = dirX / dLen;
    const ny = dirY / dLen;
    const nz = dirZ / dLen;
    const bnx = -nx;
    const bnz = -nz;
    const rx = -nz;
    const rz = nx;
    const floor = Number.isFinite(groundY) ? (groundY + 0.03) : 0.03;

    // 1. Short compact propellant exit flash at front muzzle (85ms, soft fireball quad=1, 0 star spikes)
    this._pushParticle({
      x: frontX + nx * 0.04,
      y: frontY,
      z: frontZ + nz * 0.04,
      vx: nx * 0.48,
      vy: ny * 0.25 + 0.04,
      vz: nz * 0.48,
      drag: 6.2,
      grav: 0,
      age: 0,
      life: 0.088,
      size0: 0.15,
      size1: 0.30,
      rot: this._rnd() * 6.28,
      vrot: 1.6,
      quad: 1,
      additive: true,
      ribbon: false,
      r0: 1.0, g0: 0.84, b0: 0.48,
      r1: 0.94, g1: 0.42, b1: 0.10,
      a0: 0.88, a1: 0.0
    });

    // 2. Short compact nozzle flash directly behind rear venturi bell (95ms, elevated well off asphalt)
    const ventY = Math.max(floor + 0.28, backY);
    this._pushParticle({
      x: backX + bnx * 0.05,
      y: ventY,
      z: backZ + bnz * 0.05,
      vx: bnx * 0.72,
      vy: 0.04,
      vz: bnz * 0.72,
      drag: 6.0,
      grav: 0,
      age: 0,
      life: 0.095,
      size0: 0.17,
      size1: 0.34,
      rot: this._rnd() * 6.28,
      vrot: -1.8,
      quad: 1,
      additive: true,
      ribbon: false,
      r0: 1.0, g0: 0.86, b0: 0.50,
      r1: 0.92, g1: 0.44, b1: 0.12,
      a0: 0.92, a1: 0.0
    });

    // 3. Soft expanding conical grey-white backblast smoke jet behind venturi using soft QUAD_UV[0] billboards ONLY
    //    (strictly ZERO faceted octahedron triangles on asphalt, capped within MAX_SMOKE_PARTICLES <= 96!)
    let curSmoke = 0;
    for (let si = 0; si < this._particles.length; si++) {
      const pt = this._particles[si];
      if (pt && pt.quad === 0 && !pt.additive && !pt.ribbon) curSmoke++;
    }
    const maxJetPuffs = Math.min(5, Math.max(2, MAX_SMOKE_PARTICLES - 6 - curSmoke));
    for (let p = 0; p < maxJetPuffs; p++) {
      const frac = maxJetPuffs > 1 ? (p / (maxJetPuffs - 1)) : 0;
      const coneDist = 0.09 + frac * 0.64; // smooth 0.09..0.73m expanding cone behind venturi bell
      const spread = (p % 2 === 0 ? 1 : -1) * (0.02 + frac * 0.11) + (this._rnd() - 0.5) * 0.03;
      const spd = 1.15 - frac * 0.38;
      this._pushParticle({
        x: backX + bnx * coneDist + rx * spread,
        y: Math.max(floor + 0.25, ventY + 0.015 * frac + (this._rnd() - 0.5) * 0.025),
        z: backZ + bnz * coneDist + rz * spread,
        vx: (bnx + rx * spread * 1.05) * spd,
        vy: 0.12 + frac * 0.14 + this._rnd() * 0.06,
        vz: (bnz + rz * spread * 1.05) * spd,
        drag: 2.6,
        grav: -0.03,
        floorY: floor + 0.18,
        age: 0,
        life: 0.44 + frac * 0.22 + this._rnd() * 0.08,
        size0: 0.11 + frac * 0.06,
        size1: 0.28 + frac * 0.22,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.0,
        quad: 0,
        additive: false,
        ribbon: false,
        isBackblast: true,
        r0: 0.68, g0: 0.69, b0: 0.70,
        r1: 0.46, g1: 0.47, b1: 0.49,
        a0: 0.48 - frac * 0.08, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.16b Node 3.2 — PG-7V Sustainer Trail Step:
   * Thin grey-white smoke wisp + tiny motor pinpoint ember (ZERO jagged solid-white triangles, ZERO radial sticks!).
   */
  spawnRpgSmokeRibbonStep(x0, y0, z0, x1, y1, z1, groundY = 0) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const dLen = Math.hypot(dx, dy, dz) || 1;
    const floor = Number.isFinite(groundY) ? (groundY + 0.04) : 0.04;
    let curSmoke = 0;
    for (let si = 0; si < this._particles.length; si++) {
      const pt = this._particles[si];
      if (pt && pt.quad === 0 && !pt.additive && !pt.ribbon) curSmoke++;
    }
    if (curSmoke < MAX_SMOKE_PARTICLES - 4) {
      this._pushParticle({
        x: (x0 + x1) * 0.5,
        y: Math.max(floor + 0.08, (y0 + y1) * 0.5),
        z: (z0 + z1) * 0.5,
        vx: (this._rnd() - 0.5) * 0.14,
        vy: 0.10 + this._rnd() * 0.08,
        vz: (this._rnd() - 0.5) * 0.14,
        drag: 2.4,
        grav: -0.03,
        age: 0,
        life: 0.36 + this._rnd() * 0.08,
        size0: 0.115,
        size1: 0.28,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 0.9,
        quad: 0,
        additive: false,
        ribbon: false,
        isBackblast: true,
        r0: 0.70, g0: 0.71, b0: 0.72,
        r1: 0.48, g1: 0.49, b1: 0.50,
        a0: 0.36, a1: 0.0
      });
    }
    this._pushParticle({
      x: x1 - (dx / dLen) * 0.04,
      y: Math.max(floor + 0.06, y1 - (dy / dLen) * 0.04),
      z: z1 - (dz / dLen) * 0.04,
      vx: -(dx / dLen) * 0.9,
      vy: -(dy / dLen) * 0.9 + 0.05,
      vz: -(dz / dLen) * 0.9,
      drag: 4.5,
      grav: 0,
      age: 0,
      life: 0.065,
      size0: 0.065,
      size1: 0.024,
      rot: this._rnd() * 6.28,
      vrot: 0,
      quad: 1,
      additive: true,
      ribbon: false,
      r0: 1.0, g0: 0.88, b0: 0.52,
      r1: 0.94, g1: 0.42, b1: 0.08,
      a0: 0.88, a1: 0.0
    });
  }

  /**
   * Stage 5.16 Node 2.3: Grounded heavy thud dust contact puff when a thrown grenade lands solidly without rubber bounce.
   */
  spawnGrenadeBounceDust(x, y, z) {
    const floor = Number.isFinite(y) ? y + 0.02 : 0.02;
    for (let i = 0; i < 2; i++) {
      const ang = (i * Math.PI) + this._rnd() * 0.9;
      const spd = 0.36 + this._rnd() * 0.24;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.04,
        y: floor + 0.03,
        z: z + Math.sin(ang) * 0.04,
        vx: Math.cos(ang) * spd,
        vy: 0.14 + this._rnd() * 0.10,
        vz: Math.sin(ang) * spd,
        drag: 3.6,
        grav: 1.6,
        floorY: floor,
        age: 0,
        life: 0.22 + this._rnd() * 0.08,
        size0: 0.08,
        size1: 0.22,
        rot: this._rnd() * 6.28,
        vrot: 1.1,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.54, g0: 0.50, b0: 0.44,
        r1: 0.38, g1: 0.36, b1: 0.34,
        a0: 0.38, a1: 0.0
      });
    }
  }

  /**
   * Stage 5.16b Node 2.3: Compact grounded tactical grenade detonation at impact point:
   * - Brief 105ms (in 80-140ms) bright detonation core WITHOUT flat yellow ground star (`quad: 2`) or yellow spike rays (`grenadeSpikyRaysCount = 0`)!
   * - Dense volumetric grey-brown concrete/earth dust cloud billowing upward + small dark upward shrapnel chunks (`grenadeCompactDustBlastOk = true`).
   */
  spawnGrenadeFragFan(x, y, z, windVx = 0, windVz = 0, outNx = 0, outNz = 0, groundY = NaN) {
    const floor = Number.isFinite(groundY) ? Math.max(0.02, groundY + 0.02) : (Number.isFinite(y) ? Math.max(0.02, y - 0.04) : 0.02);
    const blastY = Math.max(floor + 0.08, Number.isFinite(y) ? y : (floor + 0.08));
    const nLen = Math.hypot(outNx, outNz);
    const bnx = nLen > 0.05 ? (outNx / nLen) : 0;
    const bnz = nLen > 0.05 ? (outNz / nLen) : 0;

    this.addGroundScorch(x, floor, z, 0.78, { soft: true });
    this.spawnGroundDustRing(x, floor, z, 0.68);
    this.spawnConcreteDebrisChips(x, floor, z, 0.88, 3, floor);

    // 1. Short 112ms (80-140ms) bright detonation core at impact point (compact fireball quad=1, ZERO quad=2 yellow ground star!)
    this._pushParticle({
      x: x + bnx * 0.03,
      y: blastY + 0.09,
      z: z + bnz * 0.03,
      vx: bnx * 0.18,
      vy: 0.24,
      vz: bnz * 0.18,
      drag: 4.6,
      grav: 0,
      age: 0,
      life: 0.112,
      size0: 0.30,
      size1: 0.64,
      rot: this._rnd() * 6.28,
      vrot: 1.4,
      quad: 1,
      additive: true,
      ribbon: false,
      r0: 1.0, g0: 0.90, b0: 0.60,
      r1: 0.86, g1: 0.44, b1: 0.14,
      a0: 0.94, a1: 0.0
    });

    // 2. Small dark upward metal/asphalt shrapnel fragments (ZERO yellow stick rays / spike rays!)
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + (this._rnd() - 0.5) * 0.42;
      const hSpd = 1.05 + this._rnd() * 1.85;
      const vy = 2.30 + this._rnd() * 2.35;
      const dark = 0.17 + (i % 3) * 0.045;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.05 + bnx * 0.03,
        y: blastY + 0.06,
        z: z + Math.sin(ang) * 0.05 + bnz * 0.03,
        vx: Math.cos(ang) * hSpd + bnx * 0.35,
        vy,
        vz: Math.sin(ang) * hSpd + bnz * 0.35,
        drag: 1.35,
        grav: 12.6,
        floorY: floor,
        age: 0,
        life: 0.36 + this._rnd() * 0.18,
        size0: 0.052 + (i % 2) * 0.016,
        size1: 0.034,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 11.0,
        quad: 1,
        additive: false,
        ribbon: false,
        r0: dark + 0.03, g0: dark + 0.02, b0: dark,
        r1: dark * 0.78, g1: dark * 0.76, b1: dark * 0.74,
        a0: 0.95, a1: 0.0
      });
    }

    // 3. Asymmetric multi-layered grey-brown dust & smoke cloud (central rising core + ragged varied-radius ground lobes)
    this._spawnAsymmetricHeDustCloud(x, floor, z, {
      isMortar: false,
      baseRadiusM: 0.68,
      baseSizeM: 0.30,
      windVx,
      windVz,
      bnx,
      bnz
    });
  }

  /**
   * Stage 5.16b Node 3.3: Directed RPG-7 shaped-charge detonation at real target surface (armor hull or building facade):
   * - Short 98ms contact flash + directed concrete/dark-grey dust jet + pinpoint ballistic spall flecks & falling crumbs.
   * - Strictly ZERO radial orange stick-ball "dandelions" (`rpgDandelionStarburstCount = 0`) and ZERO floating black blobs (`rpgFloatingBlackBlobCount = 0`)!
   */
  spawnRpgImpactFan(x, y, z, dirX = 1, dirZ = 0, isArmor = false, windVx = 0, windVz = 0, groundY = NaN) {
    if (isArmor) this._mbtHitSparkSmokeTriggered = true;
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const bnx = -dirX / dLen;
    const bnz = -dirZ / dLen;
    const rx = -bnz;
    const rz = bnx;
    const floor = Number.isFinite(groundY) ? Math.max(0.02, groundY + 0.02) : Math.max(0.02, y - 0.28);
    const contactX = x + bnx * (isArmor ? 0.14 : 0.08);
    const contactY = Math.max(floor + 0.14, y);
    const contactZ = z + bnz * (isArmor ? 0.14 : 0.08);

    // 1. Short bright shaped-charge contact flash right on the struck armor/facade (compact quad=1, ZERO quad=2 star!)
    this._pushParticle({
      x: contactX,
      y: contactY,
      z: contactZ,
      vx: bnx * 0.42,
      vy: 0.14,
      vz: bnz * 0.42,
      drag: 5.2,
      grav: 0,
      age: 0,
      life: 0.098,
      size0: isArmor ? 0.24 : 0.28,
      size1: isArmor ? 0.56 : 0.66,
      rot: this._rnd() * 6.28,
      vrot: -1.6,
      quad: 1,
      additive: true,
      ribbon: false,
      r0: 1.0, g0: 0.86, b0: 0.52,
      r1: 0.92, g1: 0.40, b1: 0.10,
      a0: 0.95, a1: 0.0
    });
    this.spawnGroundDustRing(contactX, floor, contactZ, isArmor ? 0.72 : 0.80);

    // 2. Pinpoint incandescent spall flecks in a tight forward rebound cone (non-ribbon quad=1 dots -> ZERO dandelion stick-balls!)
    const fleckCount = isArmor ? 7 : 6;
    for (let i = 0; i < fleckCount; i++) {
      const coneAng = (this._rnd() - 0.5) * 0.92;
      const sx = bnx * Math.cos(coneAng) + rx * Math.sin(coneAng);
      const sz = bnz * Math.cos(coneAng) + rz * Math.sin(coneAng);
      const spd = (isArmor ? 2.6 : 2.2) + this._rnd() * 2.4;
      const vy = 0.85 + this._rnd() * 1.95;
      this._pushParticle({
        x: contactX + rx * (this._rnd() - 0.5) * 0.08,
        y: contactY + (this._rnd() - 0.5) * 0.08,
        z: contactZ + rz * (this._rnd() - 0.5) * 0.08,
        vx: sx * spd,
        vy,
        vz: sz * spd,
        drag: 1.9,
        grav: 13.4,
        floorY: floor,
        age: 0,
        life: 0.14 + this._rnd() * 0.10,
        size0: 0.044,
        size1: 0.016,
        rot: this._rnd() * 6.28,
        vrot: 0,
        quad: 1,
        additive: true,
        ribbon: false,
        r0: 1.0, g0: 0.88, b0: 0.54,
        r1: 0.94, g1: 0.40, b1: 0.08,
        a0: 0.92, a1: 0.0
      });
    }

    // 3. Ballistic falling concrete / dark armor debris fragments
    for (let c = 0; c < 6; c++) {
      const lat = (this._rnd() - 0.5) * 0.85;
      const outSpd = 1.05 + this._rnd() * 1.65;
      const cCol = isArmor ? 0.24 : (c % 2 === 0 ? 0.39 : 0.34);
      this._pushParticle({
        x: contactX + rx * lat * 0.14,
        y: contactY + (this._rnd() - 0.5) * 0.14,
        z: contactZ + rz * lat * 0.14,
        vx: (bnx * outSpd + rx * lat * 0.85),
        vy: 1.15 + this._rnd() * 1.85,
        vz: (bnz * outSpd + rz * lat * 0.85),
        drag: 1.1,
        grav: 12.2,
        floorY: floor,
        age: 0,
        life: 0.36 + this._rnd() * 0.22,
        size0: 0.052 + (c % 2) * 0.018,
        size1: 0.036,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 10.0,
        quad: 1,
        additive: false,
        ribbon: false,
        r0: cCol + 0.03, g0: cCol, b0: cCol - 0.02,
        r1: cCol * 0.72, g1: cCol * 0.70, b1: cCol * 0.68,
        a0: 0.94, a1: 0.0
      });
    }

    // 4. Directed concrete / dark-grey dust blast jet streaming outward from struck wall/hull (ZERO floating black ink blob!)
    let curSmoke = 0;
    for (let si = 0; si < this._particles.length; si++) {
      const pt = this._particles[si];
      if (pt && pt.quad === 0 && !pt.additive && !pt.ribbon) curSmoke++;
    }
    const dustPuffs = Math.min(7, Math.max(3, MAX_SMOKE_PARTICLES - 4 - curSmoke));
    for (let p = 0; p < dustPuffs; p++) {
      const frac = dustPuffs > 1 ? (p / (dustPuffs - 1)) : 0;
      const spread = (p % 2 === 0 ? 1 : -1) * (0.06 + frac * 0.22) + (this._rnd() - 0.5) * 0.08;
      const jetSpd = 0.85 + (1.0 - frac * 0.45) * 1.05;
      const baseR = isArmor ? 0.42 : 0.54;
      const baseG = isArmor ? 0.40 : 0.50;
      const baseB = isArmor ? 0.38 : 0.45;
      this._pushParticle({
        x: contactX + bnx * (0.08 + frac * 0.24) + rx * spread,
        y: Math.max(floor + 0.12, contactY + (frac - 0.35) * 0.22),
        z: contactZ + bnz * (0.08 + frac * 0.24) + rz * spread,
        vx: (bnx * jetSpd + rx * spread * 1.15) + windVx * 0.45,
        vy: 0.32 + this._rnd() * 0.46,
        vz: (bnz * jetSpd + rz * spread * 1.15) + windVz * 0.45,
        drag: 2.15,
        grav: 0.22,
        floorY: floor + 0.06,
        age: 0,
        life: 0.72 + this._rnd() * 0.26,
        size0: 0.22 + frac * 0.06,
        size1: 0.78 + frac * 0.24,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.2,
        quad: 0,
        additive: false,
        ribbon: false,
        isRpgImpactDust: true,
        r0: baseR, g0: baseG, b0: baseB,
        r1: baseR * 0.70, g1: baseG * 0.70, b1: baseB * 0.70,
        a0: 0.62, a1: 0.0
      });
    }
    this._mbtHitSparkSmokeTriggered = true;
    this.spawnConcreteDebrisChips(contactX, floor, contactZ, isArmor ? 0.88 : 0.92, 3);
  }

  /**
   * Stage 4B Node 2 + Queue 14: Sharp directional shaped-charge HEAT-Frag contact detonation for `fpv` & `fpv_fiber`:
   *  - Directional copper-orange cumulative plasma jet & pinpoint flash strictly <= 55 ms (`0.048..0.052 s`)
   *  - Flat expanding shockwave dust ring hugging the contact surface
   *  - Ballistic fan of dark carbon-frame splinters + concrete/armor-scale spall (`0` pale white triangles, `0` radial stick lines)
   *  - Dense rising black-grey powder/fuel smoke cloud strictly inside MAX_SMOKE_PARTICLES = 96 (`globalMeanLuma < 58`)
   */
  spawnFpvShapedChargeBlast(x, y, z, dirX = 0, dirY = -0.82, dirZ = 1, opts = null) {
    const dLen = Math.hypot(dirX, dirY, dirZ) || 1;
    const nx = dirX / dLen;
    const ny = dirY / dLen;
    const nz = dirZ / dLen;
    const hLen = Math.hypot(dirX, dirZ) || 1;
    const hnx = dirX / hLen;
    const hnz = dirZ / hLen;
    const windVx = Number(opts?.windVx) || 0;
    const windVz = Number(opts?.windVz) || 0;
    const floor = Number.isFinite(opts?.groundY) ? (opts.groundY + 0.02) : Math.max(0.02, y - 0.24);
    const isArmorTarget = Boolean(opts?.isArmorTarget);

    if (typeof this.onLoudEvent === 'function') {
      this.onLoudEvent(x, z, 15.0, 0.94);
    }

    // 1. Directional copper-orange shaped-charge cumulative jet & pinpoint flash (strictly <= 55 ms: 48..52 ms!)
    for (let j = 0; j < 2; j++) {
      const step = 0.14 + j * 0.24;
      this._pushParticle({
        x: x + nx * step,
        y: Math.max(floor + 0.04, y + ny * step * 0.55 + 0.06),
        z: z + nz * step,
        vx: nx * (3.6 + j * 1.8),
        vy: Math.max(-1.6, ny * 2.2) + 0.35,
        vz: nz * (3.6 + j * 1.8),
        drag: 5.8,
        grav: 0,
        age: 0,
        life: 0.048,
        size0: j === 0 ? 0.32 : 0.24,
        size1: j === 0 ? 0.68 : 0.52,
        rot: Math.atan2(hnz, hnx),
        vrot: 0,
        quad: 1,
        additive: true,
        ribbon: false,
        r0: 1.0, g0: 0.80, b0: 0.38,
        r1: 0.96, g1: 0.36, b1: 0.06,
        a0: 0.95, a1: 0.0
      });
    }
    this._pushParticle({
      x, y: y + 0.08, z,
      vx: hnx * 0.25, vy: 0.22, vz: hnz * 0.25,
      drag: 4.2, grav: 0, age: 0,
      life: 0.052,
      size0: 0.34, size1: 0.78,
      rot: this._rnd() * 6.28, vrot: 1.8,
      quad: 2, additive: true, ribbon: false,
      r0: 1.0, g0: 0.86, b0: 0.48,
      r1: 0.95, g1: 0.34, b1: 0.05,
      a0: 0.92, a1: 0.0
    });

    // 2. Count active smoke puffs so shockwave dust ring + dense black-grey smoke stay strictly <= MAX_SMOKE_PARTICLES (96)
    let curSmoke = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const pt = this._particles[i];
      if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) curSmoke++;
    }
    const smokeAvail = Math.max(0, MAX_SMOKE_PARTICLES - 6 - curSmoke);
    const ringCount = Math.min(10, Math.floor(smokeAvail * 0.55));
    const plumeCount = Math.min(8, Math.max(0, smokeAvail - ringCount));

    // 2a. Sharp horizontal shockwave dust ring hugging the contact surface
    const ringY = Math.max(floor + 0.04, y - 0.02);
    for (let r = 0; r < ringCount; r++) {
      const ang = (r / Math.max(1, ringCount)) * Math.PI * 2 + this._rnd() * 0.18;
      const rSpd = 3.6 + this._rnd() * 1.35;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.18,
        y: ringY,
        z: z + Math.sin(ang) * 0.18,
        vx: Math.cos(ang) * rSpd + windVx * 0.25,
        vy: 0.08 + this._rnd() * 0.12,
        vz: Math.sin(ang) * rSpd + windVz * 0.25,
        drag: 3.9,
        grav: 0.15,
        floorY: floor,
        age: 0,
        life: 0.38 + this._rnd() * 0.16,
        size0: 0.19,
        size1: 0.66,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.6,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.42, g0: 0.39, b0: 0.35,
        r1: 0.26, g1: 0.25, b1: 0.23,
        a0: 0.56, a1: 0.0
      });
    }

    // 3. Ballistic fan of shattered matte-carbon X-frame shards & dark concrete / oxidized armor-scale chunks (0 white triangles!)
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + (this._rnd() - 0.5) * 0.32;
      const spd = 2.2 + this._rnd() * 3.6;
      const isCarbon = (i % 3) === 0;
      const isArmorScale = isArmorTarget && (i % 3 === 1);
      const cr = isCarbon ? 0.09 : (isArmorScale ? 0.20 : 0.28);
      const cg = isCarbon ? 0.10 : (isArmorScale ? 0.17 : 0.27);
      const cb = isCarbon ? 0.11 : (isArmorScale ? 0.15 : 0.25);
      this._pushParticle({
        x: x + Math.cos(ang) * 0.10,
        y: y + 0.10 + this._rnd() * 0.14,
        z: z + Math.sin(ang) * 0.10,
        vx: Math.cos(ang) * spd + hnx * 0.65,
        vy: 1.9 + this._rnd() * 2.9,
        vz: Math.sin(ang) * spd + hnz * 0.65,
        drag: 0.85,
        grav: 13.0,
        floorY: floor,
        age: 0,
        life: 0.54 + this._rnd() * 0.34,
        size0: isCarbon ? 0.078 : 0.088,
        size1: isCarbon ? 0.056 : 0.064,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 14.0,
        quad: 2,
        additive: false,
        ribbon: false,
        r0: cr, g0: cg, b0: cb,
        r1: cr * 0.75, g1: cg * 0.75, b1: cb * 0.75,
        a0: 0.96, a1: 0.0
      });
    }

    // Compact hot copper/armor-scale pinpoint spall flecks (short compact granules, ZERO radial stick lines!)
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + this._rnd() * 0.35;
      const spd = 2.6 + this._rnd() * 2.8;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.06,
        y: y + 0.08,
        z: z + Math.sin(ang) * 0.06,
        vx: Math.cos(ang) * spd + hnx * 0.85,
        vy: 1.3 + this._rnd() * 2.1,
        vz: Math.sin(ang) * spd + hnz * 0.85,
        drag: 2.1,
        grav: 9.6,
        floorY: floor,
        age: 0,
        life: 0.19 + this._rnd() * 0.11,
        size0: 0.040,
        size1: 0.022,
        rot: this._rnd() * 6.28,
        vrot: 6.0,
        quad: 3,
        additive: true,
        ribbon: false,
        r0: 1.0, g0: 0.78, b0: 0.34,
        r1: 0.94, g1: 0.34, b1: 0.06,
        a0: 0.94, a1: 0.0
      });
    }

    // 4. Dense billowing black-grey smoke cloud rising from the shaped-charge blast
    for (let p = 0; p < plumeCount; p++) {
      const ang = (p / Math.max(1, plumeCount)) * Math.PI * 2 + this._rnd() * 0.45;
      const isCharcoal = (p % 2) === 0;
      const rad = 0.10 + (p / Math.max(1, plumeCount)) * 0.18;
      this._pushParticle({
        x: x + Math.cos(ang) * rad,
        y: y + 0.12 + p * 0.07,
        z: z + Math.sin(ang) * rad,
        vx: Math.cos(ang) * 0.58 + windVx * 0.72,
        vy: 0.82 + this._rnd() * 0.74,
        vz: Math.sin(ang) * 0.58 + windVz * 0.72,
        drag: 1.55,
        grav: -0.18,
        floorY: floor,
        age: 0,
        life: 1.35 + this._rnd() * 0.72,
        size0: 0.28 + (p % 3) * 0.05,
        size1: 1.18 + (p % 3) * 0.16,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.25,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: isCharcoal ? 0.11 : 0.23,
        g0: isCharcoal ? 0.11 : 0.23,
        b0: isCharcoal ? 0.13 : 0.25,
        r1: isCharcoal ? 0.08 : 0.17,
        g1: isCharcoal ? 0.08 : 0.17,
        b1: isCharcoal ? 0.10 : 0.19,
        a0: isCharcoal ? 0.80 : 0.68,
        a1: 0.0
      });
    }
  }

  spawnFpvContactDetonation(x, y, z, dirX = 1, dirZ = 0, windVx = 0, windVz = 0) {
    this.spawnFpvShapedChargeBlast(x, y, z, dirX, -0.82, dirZ, { windVx, windVz });
  }

  /**
   * Queue 14: Electronic short-circuit sparks & thin acrid smoke wisp when a radio `fpv` loses link inside an enemy EW (`РЭБ`) dome.
   */
  spawnFpvEwJamSparks(x, y, z, vx = 0, vy = 0, vz = 0) {
    const floor = Math.max(0.02, y - 4.0);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + this._rnd() * 0.5;
      const isBlueArc = (i % 2) === 0;
      const spd = 1.2 + this._rnd() * 1.8;
      this._pushParticle({
        x, y, z,
        vx: vx * 0.25 + Math.cos(ang) * spd,
        vy: vy * 0.25 + (this._rnd() - 0.2) * 1.5,
        vz: vz * 0.25 + Math.sin(ang) * spd,
        drag: 2.8,
        grav: 6.4,
        floorY: floor,
        age: 0,
        life: 0.13 + this._rnd() * 0.09,
        size0: 0.044,
        size1: 0.020,
        rot: this._rnd() * 6.28,
        vrot: 8.0,
        quad: 2,
        additive: true,
        ribbon: false,
        r0: isBlueArc ? 0.68 : 1.0,
        g0: isBlueArc ? 0.92 : 0.80,
        b0: isBlueArc ? 1.0 : 0.32,
        r1: isBlueArc ? 0.24 : 0.92,
        g1: isBlueArc ? 0.66 : 0.42,
        b1: isBlueArc ? 1.0 : 0.08,
        a0: 0.95,
        a1: 0.0
      });
    }
    let curSmoke = 0;
    for (let i = 0; i < this._particles.length; i++) {
      const pt = this._particles[i];
      if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) curSmoke++;
    }
    if (curSmoke < MAX_SMOKE_PARTICLES - 4) {
      this._pushParticle({
        x, y, z,
        vx: vx * 0.15,
        vy: 0.35 + this._rnd() * 0.25,
        vz: vz * 0.15,
        drag: 2.2,
        grav: -0.08,
        age: 0,
        life: 0.55 + this._rnd() * 0.22,
        size0: 0.12,
        size1: 0.42,
        rot: this._rnd() * 6.28,
        vrot: (this._rnd() - 0.5) * 1.6,
        quad: 0,
        additive: false,
        ribbon: false,
        r0: 0.30, g0: 0.31, b0: 0.33,
        r1: 0.18, g1: 0.19, b1: 0.21,
        a0: 0.46,
        a1: 0.0
      });
    }
  }

  /**
   * Stage 4B Node 3: Crisp cold metallic steel glint + optical-fiber sever spark burst at blade contact.
   */
  spawnKnifeFiberCutSparks(x, y, z) {
    const floor = Math.max(0.02, y - 0.45);
    this._pushParticle({
      x, y, z,
      vx: 0, vy: 0.06, vz: 0,
      drag: 2.4, grav: 0, age: 0, life: 0.11,
      size0: 0.28, size1: 0.58,
      rot: this._rnd() * 6.28, vrot: 4.0,
      quad: 2, additive: true, ribbon: false,
      r0: 0.86, g0: 0.96, b0: 1.0,
      r1: 0.42, g1: 0.82, b1: 1.0,
      a0: 0.98, a1: 0.0
    });
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + this._rnd() * 0.4;
      const spd = 1.6 + this._rnd() * 2.1;
      this.spawnLowPolySpark(
        x, y, z,
        Math.cos(ang) * spd, 0.7 + this._rnd() * 1.4, Math.sin(ang) * spd,
        0.16 + this._rnd() * 0.10,
        0.032, 0.010, 0.065,
        0.88, 0.97, 1.0,
        0.38, 0.78, 1.0,
        0.96, 2.2, 5.8, floor, 4
      );
    }
  }

  /**
   * Stage 4B Node 3: Small ground-impact dust puff & battery/frame spark when severed FPV drone crashes (NO combat blast!).
   */
  spawnDroneCrashThud(x, y, z) {
    const floor = Number.isFinite(y) ? y + 0.02 : 0.02;
    for (let p = 0; p < 3; p++) {
      const ang = (p / 3) * Math.PI * 2 + this._rnd() * 0.6;
      this._pushParticle({
        x: x + Math.cos(ang) * 0.08,
        y: floor + 0.05,
        z: z + Math.sin(ang) * 0.08,
        vx: Math.cos(ang) * 0.65,
        vy: 0.38 + this._rnd() * 0.26,
        vz: Math.sin(ang) * 0.65,
        drag: 2.5, grav: 0.6, age: 0,
        life: 0.42 + this._rnd() * 0.16,
        size0: 0.14, size1: 0.42,
        rot: this._rnd() * 6.28, vrot: 1.6,
        quad: 0, additive: false, ribbon: false,
        r0: 0.44, g0: 0.42, b0: 0.38,
        r1: 0.28, g1: 0.27, b1: 0.26,
        a0: 0.50, a1: 0.0
      });
    }
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + this._rnd() * 0.5;
      const spd = 1.4 + this._rnd() * 1.6;
      this.spawnLowPolySpark(
        x, floor + 0.05, z,
        Math.cos(ang) * spd, 0.9 + this._rnd() * 1.1, Math.sin(ang) * spd,
        0.16 + this._rnd() * 0.10,
        0.030, 0.010, 0.056,
        0.92, 0.96, 1.0,
        1.0, 0.58, 0.16,
        0.92, 2.2, 6.2, floor, 4
      );
    }
  }

  // ── Quad Writing Helpers ──────────────────────────────────────────────────

  _writeFacetedOctahedron(buf, countRef, x, y, z, radius, yaw, pitch, sx, sy, sz, cr, cg, cb, alpha) {
    // 8 triangular faces = 24 vertices = 4 quad slots (0 new shaders, 0 GC!)
    if (countRef.val + 4 > MAX_QUADS_PER_PASS) return;
    const cy = Math.cos(yaw), syaw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const rx = radius * sx;
    const ry = radius * sy;
    const rz = radius * sz;
    const v = this._octVerts;
    // Transform 6 cardinal vertices: +Y, -Y, +X, -X, +Z, -Z (Rx(pitch) then Ry(yaw))
    // Vertex 0 (+Y: 0, +ry, 0) & 1 (-Y: 0, -ry, 0)
    const y0y = ry * cp;
    const y0z = ry * sp;
    v[0] = x + y0z * syaw;  v[1] = y + y0y;  v[2] = z + y0z * cy;
    v[3] = x - y0z * syaw;  v[4] = y - y0y;  v[5] = z - y0z * cy;
    // Vertex 2 (+X: +rx, 0, 0) & 3 (-X: -rx, 0, 0)
    v[6] = x + rx * cy;     v[7] = y;        v[8] = z - rx * syaw;
    v[9] = x - rx * cy;     v[10] = y;       v[11] = z + rx * syaw;
    // Vertex 4 (+Z: 0, 0, +rz) & 5 (-Z: 0, 0, -rz)
    const z4y = -rz * sp;
    const z4z = rz * cp;
    v[12] = x + z4z * syaw; v[13] = y + z4y; v[14] = z + z4z * cy;
    v[15] = x - z4z * syaw; v[16] = y - z4y; v[17] = z - z4z * cy;

    let o = countRef.val * 6 * FLOATS_PER_VERT;
    const faces = OCTA_FACES;
    // Key light direction (normalized top-front-right) for crisp flat low-poly facet shading
    const lx = 0.44, ly = 0.80, lz = 0.40;
    for (let f = 0; f < 24; f += 3) {
      const i0 = faces[f] * 3;
      const i1 = faces[f + 1] * 3;
      const i2 = faces[f + 2] * 3;
      const ax = v[i0], ay = v[i0 + 1], az = v[i0 + 2];
      const bx = v[i1], by = v[i1 + 1], bz = v[i1 + 2];
      const cx = v[i2], cy2 = v[i2 + 1], cz = v[i2 + 2];
      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy2 - ay, e2z = cz - az;
      let fnx = e1y * e2z - e1z * e2y;
      let fny = e1z * e2x - e1x * e2z;
      let fnz = e1x * e2y - e1y * e2x;
      const nLen = Math.hypot(fnx, fny, fnz) || 1;
      const ndl = (fnx * lx + fny * ly + fnz * lz) / nLen;
      const shade = 0.62 + 0.38 * (ndl > 0 ? ndl : ndl * 0.25);
      const fr = cr * shade;
      const fg = cg * shade;
      const fb = cb * shade;
      buf[o++] = ax;  buf[o++] = ay;  buf[o++] = az;  buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = fr; buf[o++] = fg; buf[o++] = fb; buf[o++] = alpha;
      buf[o++] = bx;  buf[o++] = by;  buf[o++] = bz;  buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = fr; buf[o++] = fg; buf[o++] = fb; buf[o++] = alpha;
      buf[o++] = cx;  buf[o++] = cy2; buf[o++] = cz;  buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = fr; buf[o++] = fg; buf[o++] = fb; buf[o++] = alpha;
    }
    countRef.val += 4;
  }

  _writeRaggedRibbon(buf, countRef, x0, y0, z0, x1, y1, z1, w0, w1, jag0, jag1, eye, r, g, b, a) {
    if (countRef.val >= MAX_QUADS_PER_PASS) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    if (dx * dx + dy * dy + dz * dz < 1e-6) return;
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const vx = eye[0] - mx;
    const vy = eye[1] - my;
    const vz = eye[2] - mz;
    let sx = dy * vz - dz * vy;
    let sy = dz * vx - dx * vz;
    let sz = dx * vy - dy * vx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx /= sl; sy /= sl; sz /= sl;
    const hw0L = w0 * (0.5 + jag0 * 0.32);
    const hw0R = w0 * (0.5 - jag0 * 0.28);
    const hw1L = w1 * (0.5 + jag1 * 0.32);
    const hw1R = w1 * (0.5 - jag1 * 0.28);
    let o = countRef.val * 6 * FLOATS_PER_VERT;
    const p0x = x0 - sx * hw0L, p0y = y0 - sy * hw0L, p0z = z0 - sz * hw0L;
    const p1x = x1 - sx * hw1L, p1y = y1 - sy * hw1L, p1z = z1 - sz * hw1L;
    const p2x = x1 + sx * hw1R, p2y = y1 + sy * hw1R, p2z = z1 + sz * hw1R;
    const p3x = x0 + sx * hw0R, p3y = y0 + sy * hw0R, p3z = z0 + sz * hw0R;
    const rLit = r * 1.06, gLit = g * 1.06, bLit = b * 1.06;
    const rShd = r * 0.84, gShd = g * 0.84, bShd = b * 0.84;
    // Tri 1 (upper sunlit facet)
    buf[o++] = p0x; buf[o++] = p0y; buf[o++] = p0z; buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = rLit; buf[o++] = gLit; buf[o++] = bLit; buf[o++] = a;
    buf[o++] = p1x; buf[o++] = p1y; buf[o++] = p1z; buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = rLit; buf[o++] = gLit; buf[o++] = bLit; buf[o++] = a;
    buf[o++] = p2x; buf[o++] = p2y; buf[o++] = p2z; buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = rShd; buf[o++] = gShd; buf[o++] = bShd; buf[o++] = a;
    // Tri 2 (lower shaded facet)
    buf[o++] = p0x; buf[o++] = p0y; buf[o++] = p0z; buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = rLit; buf[o++] = gLit; buf[o++] = bLit; buf[o++] = a;
    buf[o++] = p2x; buf[o++] = p2y; buf[o++] = p2z; buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = rShd; buf[o++] = gShd; buf[o++] = bShd; buf[o++] = a;
    buf[o++] = p3x; buf[o++] = p3y; buf[o++] = p3z; buf[o++] = SOLID_UV_U; buf[o++] = SOLID_UV_V; buf[o++] = rShd; buf[o++] = gShd; buf[o++] = bShd; buf[o++] = a;
    countRef.val++;
  }

  _writeQuadUv4(buf, countRef, x0, y0, z0, u0, v0, x1, y1, z1, u1, v1, x2, y2, z2, u2, v2, x3, y3, z3, u3, v3, r, g, b, a) {
    if (countRef.val >= MAX_QUADS_PER_PASS) return;
    let o = countRef.val * 6 * FLOATS_PER_VERT;
    // Tri 1: p0, p1, p2
    buf[o++] = x0; buf[o++] = y0; buf[o++] = z0; buf[o++] = u0; buf[o++] = v0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x1; buf[o++] = y1; buf[o++] = z1; buf[o++] = u1; buf[o++] = v1; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x2; buf[o++] = y2; buf[o++] = z2; buf[o++] = u2; buf[o++] = v2; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    // Tri 2: p0, p2, p3
    buf[o++] = x0; buf[o++] = y0; buf[o++] = z0; buf[o++] = u0; buf[o++] = v0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x2; buf[o++] = y2; buf[o++] = z2; buf[o++] = u2; buf[o++] = v2; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x3; buf[o++] = y3; buf[o++] = z3; buf[o++] = u3; buf[o++] = v3; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    countRef.val++;
  }

  pushOrganicFireHearth(desc, alpha = 1.0) {
    if (!desc || alpha <= 0.01 || this._organicHearthCount >= this._organicHearths.length) return;
    const dst = this._organicHearths[this._organicHearthCount++];
    dst.x = desc.x;
    dst.y = desc.y;
    dst.z = desc.z;
    dst.rx = desc.rx || 0.36;
    dst.rz = desc.rz || 0.32;
    dst.height = desc.height || 0.78;
    dst.leanX = desc.leanX || 0;
    dst.leanZ = desc.leanZ || 0;
    dst.tongues = desc.tongues || 6;
    dst.intensity = desc.intensity || 1.08;
    dst.smokeTransition = Boolean(desc.smokeTransition);
    dst.isWindowPocket = Boolean(desc.isWindowPocket);
    dst.seed = desc.seed || 1;
    dst.alpha = alpha;
  }

  _renderOrganicFireHearths(timeSec, eye, rx, ry, rz, ux, uy, uz, alphaRef, addRef) {
    const nH = this._organicHearthCount;
    this._lastOrganicHearthCount = nH;
    if (nH <= 0) return;
    this._organicHearthCount = 0;

    let camHx = rx, camHz = rz;
    const camHLen = Math.hypot(camHx, camHz);
    if (camHLen > 1e-4) {
      camHx /= camHLen;
      camHz /= camHLen;
    } else {
      camHx = 1;
      camHz = 0;
    }

    const spL = this._flameSpineL;
    const spR = this._flameSpineR;

    for (let hi = 0; hi < nH; hi++) {
      const fh = this._organicHearths[hi];
      const dCam = Math.hypot(fh.x - eye[0], (fh.y + fh.height * 0.42) - eye[1], fh.z - eye[2]);
      if (dCam <= 0.95) continue;
      const nearFade = dCam < 2.25 ? Math.pow((dCam - 0.95) / 1.30, 2) : 1.0;
      const masterA = fh.alpha * nearFade;
      if (masterA <= 0.01) continue;
      const SEGS = dCam > 28.0 ? 3 : 4;

      const tongues = fh.tongues;
      const inten = fh.intensity;
      const seedBase = (fh.seed & 1023);
      const minR = Math.min(fh.rx, fh.rz);
      const maxR = Math.max(fh.rx, fh.rz);

      // 1) Multi-segment curved & twisted 3D crossed flame petals rising from separated pockets across the glowing coal/rafter bed
      const addScale = tongues > 5 ? (5.2 / tongues) : 1.0;
      for (let ti = 0; ti < tongues; ti++) {
        const h1 = (((seedBase * 37 + ti * 73) >>> 0) % 97) / 97;
        const h2 = (((seedBase * 53 + ti * 41 + 19) >>> 0) % 89) / 89;
        const az0 = ti * 2.39996 + h1 * 6.28318;
        const radFrac = ti === 0 ? 0.14 : (0.28 + 0.44 * h2);
        const ox = Math.cos(az0) * fh.rx * radFrac;
        const oz = Math.sin(az0) * fh.rz * radFrac;

        const breath = 0.90 + 0.12 * Math.sin(timeSec * (4.2 + h1 * 1.5) + ti * 1.9 + seedBase * 0.17);
        const tH = fh.height * (ti === 0 ? 1.02 : (0.62 + 0.38 * h1)) * breath;
        const baseHW = fh.isWindowPocket
          ? Math.max(0.11, maxR * 0.58)
          : Math.min(0.35, Math.max(0.15, minR * (ti === 0 ? 0.46 : 0.38) + maxR * 0.10));
        const swayAmp = (fh.isWindowPocket ? 0.038 : (0.072 + 0.105 * Math.min(1.25, fh.height))) * (0.8 + 0.4 * h2);
        const phase = h1 * 6.283 + ti * 1.47;
        const seedSlot = 1 + ((seedBase + ti * 7) % 59);
        const uL = seedSlot + 0.02;
        const uR = seedSlot + 0.98;

        for (let s = 0; s <= SEGS; s++) {
          const h = s / SEGS;
          // Buoyant inward necking above coal bed + organic curling flame tip
          const conv = 1.0 - 0.28 * h + 0.12 * h * h;
          const waveX = Math.sin(h * 4.7 - timeSec * 5.4 + phase) * swayAmp * h;
          const waveZ = Math.cos(h * 3.9 - timeSec * 4.7 + phase * 1.31) * swayAmp * h;
          const px = fh.x + ox * conv + fh.leanX * h * h + waveX;
          const py = fh.y + h * tH;
          const pz = fh.z + oz * conv + fh.leanZ * h * h + waveZ;

          // Helically twisting petal cross-axis blended 52% toward camera horizontal right so petals curve softly without X-creases
          const azTwist = az0 + 0.55 + h * 0.56 * (ti & 1 ? 1 : -1);
          let wx = Math.cos(azTwist);
          let wz = Math.sin(azTwist);
          const signCam = (wx * camHx + wz * camHz) >= 0 ? 1 : -1;
          wx = wx * 0.48 + camHx * signCam * 0.52;
          wz = wz * 0.48 + camHz * signCam * 0.52;
          const wLen = Math.hypot(wx, wz) || 1;
          wx /= wLen;
          wz /= wLen;

          const hw = baseHW * (0.90 + 0.20 * Math.sin(h * 2.55) - 0.34 * h * h);
          const idx = s * 3;
          spL[idx]     = px - wx * hw;
          spL[idx + 1] = py;
          spL[idx + 2] = pz - wz * hw;
          spR[idx]     = px + wx * hw;
          spR[idx + 1] = py;
          spR[idx + 2] = pz + wz * hw;
        }

        const aAlpha = (ti === 0 ? 0.68 : 0.58) * masterA;
        const aAdd   = (ti === 0 ? 0.62 : 0.50) * addScale * masterA;
        for (let s = 0; s < SEGS; s++) {
          const i0 = s * 3;
          const i1 = (s + 1) * 3;
          const v0 = -0.02 - (s / SEGS) * 0.98;
          const v1 = -0.02 - ((s + 1) / SEGS) * 0.98;
          // Pass 1 (_alphaData): translucent warm body dissolving into rolling dark soot hood at upper tips
          this._writeQuadUv4(
            this._alphaData, alphaRef,
            spL[i0], spL[i0 + 1], spL[i0 + 2], uL, v0,
            spR[i0], spR[i0 + 1], spR[i0 + 2], uR, v0,
            spR[i1], spR[i1 + 1], spR[i1 + 2], uR, v1,
            spL[i1], spL[i1 + 1], spL[i1 + 2], uL, v1,
            inten, 1.0, 0.0, aAlpha
          );
          // Pass 2 (_addData): incandescent white-yellow core at coals -> saturated orange -> soft crimson fade
          this._writeQuadUv4(
            this._addData, addRef,
            spL[i0], spL[i0 + 1], spL[i0 + 2], uL, v0,
            spR[i0], spR[i0 + 1], spR[i0 + 2], uR, v0,
            spR[i1], spR[i1 + 1], spR[i1 + 2], uR, v1,
            spL[i1], spL[i1 + 1], spL[i1 + 2], uL, v1,
            inten, 1.0, 1.0, aAdd
          );
        }
      }

      // 2) Compact low ember-root flame lick right over the hottest coal pocket (leaves outer coals & charred rafters exposed!)
      {
        const cSeed = 1 + ((seedBase + 29) % 59);
        const cuL = cSeed + 0.02, cuR = cSeed + 0.98;
        const cPulse = 0.88 + 0.12 * Math.sin(timeSec * 6.2 + seedBase);
        const hwC = fh.isWindowPocket ? maxR * 0.56 : Math.min(0.32, Math.max(0.18, minR * 0.44));
        const hhC = fh.height * 0.28 * cPulse;
        const cx = fh.x;
        const cy = fh.y + hhC * 0.84;
        const cz = fh.z;
        const ax = rx * hwC, ay = ry * hwC, az = rz * hwC;
        const bx = ux * hhC, by = uy * hhC, bz = uz * hhC;
        this._writeQuadUv4(
          this._addData, addRef,
          cx - ax - bx, cy - ay - by, cz - az - bz, cuL, -0.02,
          cx + ax - bx, cy + ay - by, cz + az - bz, cuR, -0.02,
          cx + ax + bx, cy + ay + by, cz + az + bz, cuR, -1.00,
          cx - ax + bx, cy - ay + by, cz - az + bz, cuL, -1.00,
          inten, 1.0, 1.0, 0.44 * masterA
        );
      }

      // 3) Layer 3: Seamless upper flame-tip -> rolling dark-soot smoke transition + subtle micro-embers
      if (fh.smokeTransition && dCam > 1.35) {
        const sNear = dCam < 3.15 ? Math.pow((dCam - 1.35) / 1.80, 2) : 1.0;
        const TRANS_PUFFS = 4;
        const flicker = 0.78 + 0.22 * Math.sin(timeSec * 7.4 + seedBase);
        for (let pi = 0; pi < TRANS_PUFFS; pi++) {
          const u = ((timeSec * 0.34 + (seedBase % 17) * 0.059 + pi / TRANS_PUFFS) % 1.0 + 1.0) % 1.0;
          const env = (u < 0.20 ? u / 0.20 : 1.0) * (1.0 - (u > 0.55 ? (u - 0.55) / 0.45 : 0.0));
          if (env <= 0.02) continue;
          const swirl = pi * 2.39996 + u * 2.4 + seedBase;
          const rad = (0.08 + 0.26 * u) * Math.max(0.25, maxR);
          const sx = fh.x + fh.leanX * (0.65 + 1.55 * u) + Math.cos(swirl) * rad;
          const sy = fh.y + fh.height * (0.56 + 0.88 * u);
          const sz = fh.z + fh.leanZ * (0.65 + 1.55 * u) + Math.sin(swirl) * rad;
          const pSize = Math.max(0.42, (minR + maxR) * 0.82) * (0.88 + 1.15 * u);
          // Lowest puff directly kissing the flame tips catches warm amber under-glow, rapidly cooling to dark soot-ash
          const warmUnder = Math.max(0, 1.0 - u * 3.2) * flicker;
          const ash = 0.095 + 0.145 * u;
          const pr = ash + 0.17 * warmUnder;
          const pg = ash * 0.99 + 0.058 * warmUnder;
          const pb = ash * 1.04 + 0.014 * warmUnder;
          this._writeBillboard(
            this._alphaData, alphaRef,
            sx, sy, sz, pSize,
            seedBase * 0.4 + pi * 1.3 + u * 0.85,
            rx, ry, rz, ux, uy, uz,
            QUAD_UV[0], pr, pg, pb, 0.46 * env * masterA * sNear
          );
        }
        // 2 subtle rising micro-ember sparks curling inside the flame-to-smoke hood (bounded inside hearth height!)
        for (let sp = 0; sp < 2; sp++) {
          const ep = ((timeSec * 0.78 + sp * 0.5 + (seedBase % 13) * 0.077) % 1.0 + 1.0) % 1.0;
          const ey = fh.y + 0.08 + ep * fh.height * 1.08;
          const ang = ep * 4.8 + sp * 3.1 + seedBase;
          const er = (0.14 + 0.24 * ep) * minR;
          const ex = fh.x + fh.leanX * ep + Math.cos(ang) * er;
          const ez = fh.z + fh.leanZ * ep + Math.sin(ang) * er;
          const ea = Math.sin(ep * Math.PI) * 0.72 * masterA;
          if (ea > 0.02) {
            this._writeRibbon(
              this._addData, addRef,
              ex - 0.012, ey - 0.036, ez - 0.008,
              ex + 0.010, ey + 0.018, ez + 0.008,
              0.018, eye, QUAD_UV[3],
              1.0, 0.64 - ep * 0.34, 0.14, ea
            );
          }
        }
      }
    }
  }

  _writeQuadFlat(buf, countRef, x0, y0, z0, x1, y1, z1, x2, y2, z2, x3, y3, z3, uv, r, g, b, a) {
    if (countRef.val >= MAX_QUADS_PER_PASS) return;
    let o = countRef.val * 6 * FLOATS_PER_VERT;
    const u0 = uv[0], v0 = uv[1], u1 = uv[2], v1 = uv[3];
    // Tri 1: p0, p1, p2
    buf[o++] = x0; buf[o++] = y0; buf[o++] = z0; buf[o++] = u0; buf[o++] = v1; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x1; buf[o++] = y1; buf[o++] = z1; buf[o++] = u1; buf[o++] = v1; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x2; buf[o++] = y2; buf[o++] = z2; buf[o++] = u1; buf[o++] = v0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    // Tri 2: p0, p2, p3
    buf[o++] = x0; buf[o++] = y0; buf[o++] = z0; buf[o++] = u0; buf[o++] = v1; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x2; buf[o++] = y2; buf[o++] = z2; buf[o++] = u1; buf[o++] = v0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    buf[o++] = x3; buf[o++] = y3; buf[o++] = z3; buf[o++] = u0; buf[o++] = v0; buf[o++] = r; buf[o++] = g; buf[o++] = b; buf[o++] = a;
    countRef.val++;
  }

  _writeBillboard(buf, countRef, x, y, z, size, rot, rx, ry, rz, ux, uy, uz, uv, r, g, b, a) {
    const hs = size * 0.5;
    const c = Math.cos(rot) * hs;
    const s = Math.sin(rot) * hs;
    const ax = rx * c + ux * s;
    const ay = ry * c + uy * s;
    const az = rz * c + uz * s;
    const bx = -rx * s + ux * c;
    const by = -ry * s + uy * c;
    const bz = -rz * s + uz * c;

    this._writeQuadFlat(
      buf, countRef,
      x - ax - bx, y - ay - by, z - az - bz,
      x + ax - bx, y + ay - by, z + az - bz,
      x + ax + bx, y + ay + by, z + az + bz,
      x - ax + bx, y - ay + by, z - az + bz,
      uv, r, g, b, a
    );
  }

  _writeRibbon(buf, countRef, x0, y0, z0, x1, y1, z1, width, eye, uv, r, g, b, a, width1 = width) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.0005) return;
    const mx = (x0 + x1) * 0.5;
    const my = (y0 + y1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const vx = eye[0] - mx;
    const vy = eye[1] - my;
    const vz = eye[2] - mz;
    // Cross(dir, toEye) gives screen-perpendicular ribbon width vector
    let sx = dy * vz - dz * vy;
    let sy = dz * vx - dx * vz;
    let sz = dx * vy - dy * vx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    const hw0 = (width * 0.5) / sl;
    const hw1 = (width1 * 0.5) / sl;
    const sx0 = sx * hw0, sy0 = sy * hw0, sz0 = sz * hw0;
    const sx1 = sx * hw1, sy1 = sy * hw1, sz1 = sz * hw1;

    this._writeQuadFlat(
      buf, countRef,
      x0 - sx0, y0 - sy0, z0 - sz0,
      x1 - sx1, y1 - sy1, z1 - sz1,
      x1 + sx1, y1 + sy1, z1 + sz1,
      x0 + sx0, y0 + sy0, z0 + sz0,
      uv, r, g, b, a
    );
  }

  // ── Per-Frame Update, Ambient Smoke/Weather & Dual-Pass GPU Render ───────

  updateAndRender(dtSec, timeSec, camera, shaders, textures, state, fireAnchors, isFlir) {
    const gl = this.gl;
    if (!gl || !this._vboAlpha || !this._vboAdd || !shaders?.vfx || !textures?.vfxAtlas) return;

    const eye = camera.eyePos || DEFAULT_EYE_POS;
    const vm = camera.viewMat;
    let rx = 1, ry = 0, rz = 0, ux = 0, uy = 1, uz = 0;
    if (vm && vm.length >= 16) {
      rx = vm[0]; ry = vm[4]; rz = vm[8];
      ux = vm[1]; uy = vm[5]; uz = vm[9];
    }

    const alphaRef = this._alphaRef;
    const addRef = this._addRef;
    alphaRef.val = 0;
    addRef.val = 0;

    // 1. Ground Scorch & Crater Decals (zero-alloc frozen layer descriptors + rare fresh-crater smoldering embers!)
    const scorchQuadStart = alphaRef.val;
    let curSmokeCount = 0;
    for (let pi = 0; pi < this._particles.length; pi++) {
      const ep = this._particles[pi];
      if (ep && ep.quad === 0 && !ep.additive) curSmokeCount++;
    }
    for (let i = 0; i < this._scorchMarks.length; i++) {
      const sc = this._scorchMarks[i];
      if (sc.emberLifeSec > 0) {
        sc.emberLifeSec = Math.max(0, sc.emberLifeSec - dtSec);
        sc.emberAccum = (sc.emberAccum || 0) - dtSec;
        if (sc.emberAccum <= 0) {
          sc.emberAccum = 1.15 + this._rnd() * 0.95;
          const ang = this._rnd() * 6.283;
          const rr = this._rnd() * sc.radius * 0.36;
          this._pushParticle({
            x: sc.x + Math.cos(ang) * rr,
            y: sc.y + 0.05,
            z: sc.z + Math.sin(ang) * rr,
            vx: (this._rnd() - 0.5) * 0.28,
            vy: 0.72 + this._rnd() * 0.58,
            vz: (this._rnd() - 0.5) * 0.28,
            drag: 0.9,
            grav: 0.35,
            age: 0,
            life: 0.55 + this._rnd() * 0.35,
            size0: 0.055,
            size1: 0.016,
            rot: 0,
            vrot: 0,
            quad: 2,
            additive: true,
            ribbon: false,
            r0: 1.0,
            g0: 0.62,
            b0: 0.16,
            r1: 0.92,
            g1: 0.24,
            b1: 0.04,
            a0: 0.85,
            a1: 0.0
          });
          if (curSmokeCount < MAX_SMOKE_PARTICLES - 12 && this._rnd() < 0.72) {
            curSmokeCount++;
            this._pushParticle({
              x: sc.x + Math.cos(ang) * rr * 0.6,
              y: sc.y + 0.08,
              z: sc.z + Math.sin(ang) * rr * 0.6,
              vx: 0.08 + (this._rnd() - 0.5) * 0.12,
              vy: 0.36 + this._rnd() * 0.22,
              vz: (this._rnd() - 0.5) * 0.12,
              drag: 0.55,
              grav: -0.04,
              age: 0,
              life: 1.45 + this._rnd() * 0.55,
              size0: 0.22,
              size1: 0.72,
              rot: this._rnd() * 6.28,
              vrot: (this._rnd() - 0.5) * 0.4,
              quad: 0,
              additive: false,
              ribbon: false,
              r0: 0.32,
              g0: 0.31,
              b0: 0.29,
              r1: 0.26,
              g1: 0.25,
              b1: 0.23,
              a0: 0.22,
              a1: 0.0
            });
          }
        }
      }
      const layers = sc.crater
        ? (sc.surfaceKind === 'earth' ? SCORCH_LAYERS_CRATER_EARTH : SCORCH_LAYERS_CRATER)
        : SCORCH_LAYERS_SOFT;
      for (let li = 0; li < layers.length; li++) {
        const L = layers[li];
        const rad = sc.radius * L.scale;
        // The smoke atlas fades to transparent at the perimeter. Follow
        // the original road datum, never the top of a preceding impact.
        const c = Math.cos(sc.rot + L.rotOff) * rad;
        const s = Math.sin(sc.rot + L.rotOff) * rad;
        const ly = sc.crater && sc.roadY!=null ? sc.roadY+.006+L.yOff : sc.y+L.yOff;
        this._writeQuadFlat(
          this._alphaData, alphaRef,
          sc.x - c + s, ly, sc.z - s - c,
          sc.x + c + s, ly, sc.z + s - c,
          sc.x + c - s, ly, sc.z + s + c,
          sc.x - c - s, ly, sc.z - s + c,
          QUAD_UV[0], L.r, L.g, L.b, Math.min(0.98, sc.alpha * L.aMul * (sc.crater && this.hasGroundInk ? .16 : 1))
        );
      }
    }
    this._lastScorchQuads = alphaRef.val - scorchQuadStart;

    // 1a-bis. Stage 2: Flat expanding asphalt dust shockwave rings (0.35–0.50s, batched in _alphaData, 0 GC!)
    let activeDustRings = 0;
    const dustRings = this._groundDustRings;
    for (let ri = 0; ri < dustRings.length; ri++) {
      const dr = dustRings[ri];
      if (!dr.active) continue;
      dr.age += dtSec;
      if (dr.age >= dr.life) {
        dr.active = false;
        continue;
      }
      activeDustRings++;
      const t = dr.age / Math.max(0.05, dr.life);
      const easeOut = 1 - Math.pow(1 - t, 2.2);
      const spanR = dr.r0 + (dr.r1 - dr.r0) * easeOut;
      const baseHalf = dr.w0 + (dr.w1 - dr.w0) * easeOut;
      const cr = 0.42 + (0.28 - 0.42) * t;
      const cg = 0.39 + (0.26 - 0.39) * t;
      const cb = 0.35 + (0.24 - 0.35) * t;
      const ry = dr.y;
      let h = (dr.seed || 1337) >>> 0;
      for (let si = 0; si < 5; si++) {
        h = (Math.imul(h ^ (h >>> 15), 2246822519) + 3266489917) >>> 0;
        const r1 = (h & 1023) / 1023;
        const r2 = ((h >>> 10) & 1023) / 1023;
        const r3 = ((h >>> 20) & 1023) / 1023;
        const lifeCut = 0.58 + 0.42 * r3;
        if (t >= lifeCut) continue;
        const lt = t / lifeCut;
        const alpha = (1 - lt) * (1 - lt * 0.45) * (si === 0 ? 0.52 : 0.40);
        const ang = dr.rot + si * 1.37 + (r1 - 0.5) * 0.56;
        const dist = si === 0 ? spanR * 0.08 * r2 : spanR * (0.22 + 0.78 * ((si - 1 + r2 * 0.75) / 4));
        const cx = dr.x + Math.cos(ang) * dist;
        const cz = dr.z + Math.sin(ang) * dist;
        const hx = baseHalf * (0.65 + 0.95 * r1);
        const hz = baseHalf * (0.58 + 0.92 * r3);
        const qr = ang + r2 * 1.4;
        const cq = Math.cos(qr), sq = Math.sin(qr);
        const ux = cq * hx, uz = sq * hx;
        const vx = -sq * hz, vz = cq * hz;
        this._writeQuadFlat(
          this._alphaData, alphaRef,
          cx - ux - vx, ry, cz - uz - vz,
          cx + ux - vx, ry, cz + uz - vz,
          cx + ux + vx, ry, cz + uz + vz,
          cx - ux + vx, ry, cz - uz + vz,
          QUAD_UV[0], cr, cg, cb, alpha
        );
      }
    }
    this._activeDustRingsCount = activeDustRings;

    // 1a-ter. Stage 2: Ballistic angular concrete debris chips (2–3 per blast, strictly grounded on landing, 0 GC!)
    let activeChips = 0;
    let landedChips = 0;
    let airborneChips = 0;
    let floatingChips = 0;
    let whiteFlatChips = 0;
    const chips = this._concreteChips;
    for (let ci = 0; ci < chips.length; ci++) {
      const ch = chips[ci];
      if (!ch.active) continue;
      ch.age += dtSec;
      if (ch.age >= ch.life) {
        ch.active = false;
        continue;
      }
      if (!ch.landed) {
        ch.vy -= 11.8 * dtSec;
        const dragMul = Math.max(0.4, 1 - 0.55 * dtSec);
        ch.vx *= dragMul;
        ch.vz *= dragMul;
        ch.x += ch.vx * dtSec;
        ch.y += ch.vy * dtSec;
        ch.z += ch.vz * dtSec;
        ch.yaw += ch.vyaw * dtSec;
        ch.pitch += ch.vpitch * dtSec;
        if (ch.y <= ch.floorY) {
          ch.y = ch.floorY;
          if (ch.bounces < 1 && Math.abs(ch.vy) > 1.2) {
            ch.vy = Math.abs(ch.vy) * 0.22;
            ch.vx *= 0.42;
            ch.vz *= 0.42;
            ch.vyaw *= 0.35;
            ch.vpitch *= 0.35;
            ch.bounces++;
          } else {
            ch.vx = 0;
            ch.vy = 0;
            ch.vz = 0;
            ch.vyaw = 0;
            ch.vpitch = 0;
            ch.landed = true;
          }
        }
      } else {
        ch.y = ch.floorY;
      }
      activeChips++;
      const luma = 0.299 * ch.r + 0.587 * ch.g + 0.114 * ch.b;
      if (luma > 0.36 || ch.radius > 0.065) whiteFlatChips++;
      if (ch.landed) {
        landedChips++;
        if (ch.y > ch.floorY + 0.02) floatingChips++;
      } else {
        airborneChips++;
      }
      const fade = ch.age > ch.life * 0.72
        ? Math.max(0, 1 - (ch.age - ch.life * 0.72) / (ch.life * 0.28))
        : 1.0;
      const chipCamDistSq = eye
        ? ((ch.x - eye[0]) * (ch.x - eye[0]) + (ch.y - eye[1]) * (ch.y - eye[1]) + (ch.z - eye[2]) * (ch.z - eye[2]))
        : 999;
      if (chipCamDistSq < 2.1025) { // Strict < 1.45 m near-camera guard (extinguish near SquadCam lens!)
        if (camera?.isSquadCam) {
          ch.active = false;
          activeChips = Math.max(0, activeChips - 1);
        }
        continue;
      }
      this._writeFacetedOctahedron(
        this._alphaData, alphaRef,
        ch.x, ch.y, ch.z,
        ch.radius, ch.yaw, ch.pitch,
        ch.sx, ch.sy, ch.sz,
        ch.r, ch.g, ch.b,
        0.95 * fade
      );
    }
    this._activeConcreteChipsCount = activeChips;
    this._landedConcreteChipsCount = landedChips;
    this._airborneConcreteChipsCount = airborneChips;
    this._floatingConcreteChipsCount = floatingChips;
    this._whiteFlatDebrisCount = whiteFlatChips;

    // 1a-quater. Stage 3: Small flat wind-blown dry leaves / paper scraps skittering along asphalt (0 GC, 0 smoke-cap cost!)
    const nLeaves = this._frameLeafCount;
    this._lastRenderedLeavesCount = nLeaves;
    if (nLeaves > 0) {
      const solidUv = [SOLID_UV_U, SOLID_UV_V, SOLID_UV_U, SOLID_UV_V];
      for (let li = 0; li < nLeaves; li++) {
        const lf = this._frameLeafPool[li];
        const cy = Math.cos(lf.yaw), sy = Math.sin(lf.yaw);
        const cp = Math.cos(lf.pitch), sp = Math.sin(lf.pitch);
        const fx = cy * lf.halfL, fz = -sy * lf.halfL, fy = sp * lf.halfL * 0.65;
        const rxL = sy * lf.halfW * cp, rzL = cy * lf.halfW * cp, ryL = sp * lf.halfW * 0.45;
        this._writeQuadFlat(
          this._alphaData, alphaRef,
          lf.x - fx - rxL, lf.y - fy - ryL, lf.z - fz - rzL,
          lf.x + fx - rxL, lf.y + fy - ryL, lf.z + fz - rzL,
          lf.x + fx + rxL, lf.y + fy + ryL, lf.z + fz + rzL,
          lf.x - fx + rxL, lf.y - fy + ryL, lf.z - fz + rzL,
          solidUv, lf.r, lf.g, lf.b, lf.a
        );
      }
      this._frameLeafCount = 0;
    }

    // 1b. Step 2/8: Live Pooled Armored Vehicle Track & Heavy Tire Decals (96-slot ring, distance-culled, batched in _alphaData, 0 GC!)
    let activeTracks = 0;
    const tDecals = this._trackDecals;
    const uvTrack = QUAD_UV[3];
    const eyeT = camera?.eyePos;
    for (let ti = 0; ti < tDecals.length; ti++) {
      const td = tDecals[ti];
      if (!td.active) continue;
      td.ageSec += dtSec;
      if (td.ageSec >= td.maxAgeSec) {
        td.active = false;
        continue;
      }
      if (eyeT) {
        const dxT = td.x - eyeT[0];
        const dzT = td.z - eyeT[2];
        if (dxT * dxT + dzT * dzT > 900) continue; // cull live track decals > 30m from eye
      }
      const fade = td.ageSec > td.maxAgeSec * 0.72
        ? Math.max(0, 1.0 - (td.ageSec - td.maxAgeSec * 0.72) / (td.maxAgeSec * 0.28))
        : 1.0;
      const a = td.alpha * fade;
      if (a <= 0.02) continue;
      activeTracks++;
      // Forward vector along yaw = (cosY, -sinY); right perpendicular = (sinY, cosY)
      const fx = td.cosY * td.halfLen;
      const fz = -td.sinY * td.halfLen;
      const rxT = td.sinY;
      const rzT = td.cosY;
      const wx = rxT * td.halfW;
      const wz = rzT * td.halfW;
      for (let side = -1; side <= 1; side += 2) {
        const cx = td.x + rxT * (td.gauge * side);
        const cz = td.z + rzT * (td.gauge * side);
        this._writeQuadFlat(
          this._alphaData, alphaRef,
          cx - fx - wx, td.y, cz - fz - wz,
          cx + fx - wx, td.y, cz + fz - wz,
          cx + fx + wx, td.y, cz + fz + wz,
          cx - fx + wx, td.y, cz - fz + wz,
          uvTrack, td.r, td.g, td.b, a
        );
      }
    }
    this._activeTrackDecalCount = activeTracks;

    // 2. Step & Emit All Live Physics Particles (in-place compaction — ZERO per-frame array alloc!)
    let writeIdx = 0;
    const pArr = this._particles;
    for (let i = 0; i < pArr.length; i++) {
      const p = pArr[i];
      p.age += dtSec;
      if (p.age >= p.life) continue;
      pArr[writeIdx++] = p;

      const t = p.age / p.life;
      const damp = Math.max(0, 1 - p.drag * dtSec);
      p.vx *= damp;
      p.vy = (p.vy - p.grav * dtSec) * (p.grav > 0 ? Math.max(0, 1 - p.drag * 0.35 * dtSec) : damp);
      p.vz *= damp;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.z += p.vz * dtSec;
      p.rot += p.vrot * dtSec;

      if (p.floorY != null && p.y < p.floorY) {
        p.y = p.floorY;
        if (p.bounce) {
          p.vy = Math.abs(p.vy) * p.bounce;
          p.vx *= 0.65;
          p.vz *= 0.65;
        } else {
          p.vy = 0;
          p.vx *= 0.5;
          p.vz *= 0.5;
        }
      }

      const sz = p.size0 + (p.size1 - p.size0) * t;
      const fadeIn = t < 0.12 ? t / 0.12 : 1.0;
      const fadeOut = 1.0 - t;
      let a = (p.a0 * fadeOut + p.a1 * t) * fadeIn;
      // Camera near-plane guard (< 1.42 m) for ALL non-additive smoke, shrapnel & rubble fragments so zero fragment blocks SquadCam lens!
      if (!p.additive) {
        const dCam = Math.hypot(p.x - eye[0], p.y - eye[1], p.z - eye[2]);
        if (p.quad === 0) {
          const minCut = p.isBackblast ? 1.40 : 1.45;
          const fullDist = p.isBackblast ? 2.15 : 3.25;
          if (dCam <= minCut) continue;
          if (dCam < fullDist) {
            const nf = (dCam - minCut) / (fullDist - minCut);
            a *= nf * nf;
          }
        } else if (dCam < 1.45) {
          continue;
        }
      }
      if (a <= 0.01) continue;
      const r = p.r0 + (p.r1 - p.r0) * t;
      const g = p.g0 + (p.g1 - p.g0) * t;
      const b = p.b0 + (p.b1 - p.b0) * t;

      const targetBuf = p.additive ? this._addData : this._alphaData;
      const targetRef = p.additive ? addRef : alphaRef;

      if (p.ribbon) {
        const dtTail = p.ribbonLen || 0.06;
        this._writeRibbon(
          targetBuf, targetRef,
          p.x - p.vx * dtTail, p.y - p.vy * dtTail, p.z - p.vz * dtTail,
          p.x + p.vx * (dtTail * 0.25), p.y + p.vy * (dtTail * 0.25), p.z + p.vz * (dtTail * 0.25),
          sz, eye, QUAD_UV[p.quad], r, g, b, a
        );
      } else {
        this._writeBillboard(
          targetBuf, targetRef,
          p.x, p.y, p.z, sz, p.rot,
          rx, ry, rz, ux, uy, uz,
          QUAD_UV[p.quad], r, g, b, a
        );
      }
    }
    pArr.length = writeIdx;

    // 3. Emit Immediate Per-Frame Ribbons & Billboards (Live Tracers, Shells, Optical Fiber Wire)
    for (let i = 0; i < this._frameRibbons.length; i++) {
      const fr = this._frameRibbons[i];
      const targetBuf = fr.additive ? this._addData : this._alphaData;
      const targetRef = fr.additive ? addRef : alphaRef;
      if (fr.billboard) {
        let frAlpha = fr.a;
        const qIdx = fr.quadIdx ?? 2;
        if (!fr.additive && qIdx === 0) {
          const dCam = Math.hypot(fr.x - eye[0], fr.y - eye[1], fr.z - eye[2]);
          if (dCam <= 1.15) continue;
          if (dCam < 3.25) {
            const nf = (dCam - 1.15) / 2.10;
            frAlpha *= nf * nf;
          }
        }
        if (frAlpha <= 0.01) continue;
        this._writeBillboard(
          targetBuf, targetRef,
          fr.x, fr.y, fr.z, fr.size, fr.rot || 0,
          rx, ry, rz, ux, uy, uz,
          QUAD_UV[qIdx], fr.r, fr.g, fr.b, frAlpha
        );
      } else {
        let frAlpha = fr.a;
        if (fr.nearFadeShaft) {
          const sx = fr.x1 - fr.x0;
          const sy = fr.y1 - fr.y0;
          const sz = fr.z1 - fr.z0;
          const sLenSq = sx * sx + sy * sy + sz * sz || 1;
          const proj = Math.max(
            0,
            Math.min(1, ((eye[0] - fr.x0) * sx + (eye[1] - fr.y0) * sy + (eye[2] - fr.z0) * sz) / sLenSq)
          );
          const cx = fr.x0 + sx * proj;
          const cy = fr.y0 + sy * proj;
          const cz = fr.z0 + sz * proj;
          const dCam = Math.hypot(cx - eye[0], cy - eye[1], cz - eye[2]);
          if (dCam <= 2.25) {
            fr._nearFaded = true;
            continue;
          }
          if (dCam < 5.15) {
            const nf = (dCam - 2.25) / 2.90;
            frAlpha *= nf * nf;
            fr._nearFaded = true;
          } else {
            fr._nearFaded = false;
          }
        }
        if (frAlpha <= 0.004) continue;
        const ribUv = fr.solidRibbon ? SOLID_QUAD_UV : QUAD_UV[fr.quadIdx ?? 3];
        if (fr.flatGround) {
          const gdx = fr.x1 - fr.x0;
          const gdz = fr.z1 - fr.z0;
          const gLen = Math.hypot(gdx, gdz) || 1;
          const hw0 = (fr.width || 0.03) * 0.5;
          const hw1 = (Number.isFinite(fr.width1) ? fr.width1 : (fr.width || 0.03)) * 0.5;
          const px = -gdz / gLen;
          const pz = gdx / gLen;
          this._writeQuadFlat(
            targetBuf, targetRef,
            fr.x0 - px * hw0, fr.y0, fr.z0 - pz * hw0,
            fr.x0 + px * hw0, fr.y0, fr.z0 + pz * hw0,
            fr.x1 + px * hw1, fr.y1, fr.z1 + pz * hw1,
            fr.x1 - px * hw1, fr.y1, fr.z1 - pz * hw1,
            ribUv, fr.r, fr.g, fr.b, frAlpha
          );
        } else {
          this._writeRibbon(
            targetBuf, targetRef,
            fr.x0, fr.y0, fr.z0, fr.x1, fr.y1, fr.z1,
            fr.width, eye, ribUv, fr.r, fr.g, fr.b, frAlpha,
            Number.isFinite(fr.width1) ? fr.width1 : fr.width
          );
        }
      }
    }
    this._frameRibbons.length = 0;
    this._frameRibbonPoolCursor = 0;

    // 3-org. Queue 11: Multi-layered 3D curved flame petals, inner hot core & flame-tip-to-soot transition puffs
    this._renderOrganicFireHearths(timeSec, eye, rx, ry, rz, ux, uy, uz, alphaRef, addRef);

    // 3a. Step & Render Shared Zero-GC Low-Poly Weapon VFX Pools (sparks, faceted 3D smoke puffs, ragged smoke ribbons!)
    let activeLpSparks = 0;
    const spPool = this._lpSparks;
    for (let i = 0; i < spPool.length; i++) {
      const sp = spPool[i];
      if (!sp.active) continue;
      sp.age += dtSec;
      if (sp.age >= sp.life) {
        sp.active = false;
        continue;
      }
      activeLpSparks++;
      const t = sp.age / sp.life;
      const damp = Math.max(0, 1 - sp.drag * dtSec);
      sp.vx *= damp;
      sp.vy = (sp.vy - sp.grav * dtSec) * Math.max(0, 1 - sp.drag * 0.35 * dtSec);
      sp.vz *= damp;
      sp.x += sp.vx * dtSec;
      sp.y += sp.vy * dtSec;
      sp.z += sp.vz * dtSec;
      if (sp.y < sp.floorY) {
        sp.y = sp.floorY;
        sp.vy = Math.abs(sp.vy) * 0.34;
        sp.vx *= 0.65;
        sp.vz *= 0.65;
      }
      const w = sp.w0 + (sp.w1 - sp.w0) * t;
      const fade = (1.0 - t) * (1.0 - t * 0.45);
      const a = sp.a0 * fade;
      if (a <= 0.015) continue;
      const r = sp.r0 + (sp.r1 - sp.r0) * t;
      const g = sp.g0 + (sp.g1 - sp.g0) * t;
      const b = sp.b0 + (sp.b1 - sp.b0) * t;
      const dtTail = sp.lenSec * (1.0 - t * 0.35);
      this._writeRibbon(
        this._addData, addRef,
        sp.x - sp.vx * dtTail, sp.y - sp.vy * dtTail, sp.z - sp.vz * dtTail,
        sp.x + sp.vx * (dtTail * 0.22), sp.y + sp.vy * (dtTail * 0.22), sp.z + sp.vz * (dtTail * 0.22),
        w, eye, QUAD_UV[3], r, g, b, a
      );
    }
    this._lpSparkActiveCount = activeLpSparks;

    let activeLpPuffs = 0;
    const pfPool = this._lpSmokePuffs;
    for (let i = 0; i < pfPool.length; i++) {
      const pf = pfPool[i];
      if (!pf.active) continue;
      pf.age += dtSec;
      if (pf.age >= pf.life) {
        pf.active = false;
        continue;
      }
      activeLpPuffs++;
      const t = pf.age / pf.life;
      const damp = Math.max(0, 1 - pf.drag * dtSec);
      pf.vx *= damp;
      pf.vy = (pf.vy - pf.grav * dtSec) * damp;
      pf.vz *= damp;
      pf.x += pf.vx * dtSec;
      pf.y += pf.vy * dtSec;
      pf.z += pf.vz * dtSec;
      if (pf.y < pf.floorY) pf.y = pf.floorY;
      pf.yaw += pf.vyaw * dtSec;
      pf.pitch += pf.vpitch * dtSec;
      const dCam = Math.hypot(pf.x - eye[0], pf.y - eye[1], pf.z - eye[2]);
      if (dCam <= 1.48) continue;
      const nearFade = dCam < 2.50 ? Math.pow((dCam - 1.48) / 1.02, 2) : 1.0;
      const fadeIn = t < 0.14 ? (t / 0.14) : 1.0;
      const fadeOut = Math.pow(1.0 - t, 1.35);
      const a = pf.a0 * fadeIn * fadeOut * nearFade;
      if (a <= 0.012) continue;
      const sz = pf.size0 + (pf.size1 - pf.size0) * (1.0 - (1.0 - t) * (1.0 - t));
      const r = pf.r0 + (pf.r1 - pf.r0) * t;
      const g = pf.g0 + (pf.g1 - pf.g0) * t;
      const b = pf.b0 + (pf.b1 - pf.b0) * t;
      this._writeFacetedOctahedron(
        this._alphaData, alphaRef,
        pf.x, pf.y, pf.z, sz,
        pf.yaw, pf.pitch,
        pf.sx, pf.sy, pf.sz,
        r, g, b, a
      );
    }
    this._lpSmokeActiveCount = activeLpPuffs;

    let activeLpRibbons = 0;
    const rbPool = this._lpRibbons;
    for (let i = 0; i < rbPool.length; i++) {
      const rb = rbPool[i];
      if (!rb.active) continue;
      rb.age += dtSec;
      if (rb.age >= rb.life) {
        rb.active = false;
        continue;
      }
      activeLpRibbons++;
      const t = rb.age / rb.life;
      rb.x0 += rb.vx * dtSec; rb.y0 += rb.vy * dtSec; rb.z0 += rb.vz * dtSec;
      rb.x1 += rb.vx * dtSec; rb.y1 += rb.vy * dtSec; rb.z1 += rb.vz * dtSec;
      const fadeOut = Math.pow(1.0 - t, 1.3);
      const a = rb.a0 * fadeOut;
      if (a <= 0.012) continue;
      const wA = rb.w0 + (rb.w1 - rb.w0) * t;
      const wB = wA * 1.18;
      const r = rb.r0 + (rb.r1 - rb.r0) * t;
      const g = rb.g0 + (rb.g1 - rb.g0) * t;
      const b = rb.b0 + (rb.b1 - rb.b0) * t;
      this._writeRaggedRibbon(
        this._alphaData, alphaRef,
        rb.x0, rb.y0, rb.z0, rb.x1, rb.y1, rb.z1,
        wA, wB, rb.jag0, rb.jag1, eye, r, g, b, a
      );
    }
    this._lpRibbonActiveCount = activeLpRibbons;

    // 3b. Division-style Diegetic POI Markers (animated luminous ground ring + slim vertical light beam, 0 GC!)
    const poiCount = this._poiBeaconCount;
    this._lastPoiBeaconCount = poiCount;
    if (poiCount > 0) {
      const RING_SEGS = 12;
      const TWO_PI = Math.PI * 2;
      const uvLine = QUAD_UV[3];
      const uvSpark = QUAD_UV[2];
      for (let bi = 0; bi < poiCount; bi++) {
        const bc = this._poiBeacons[bi];
        const aBase = bc.alpha;
        if (aBase <= 0.01) continue;
        const bx = bc.x;
        const by = bc.y;
        const bz = bc.z;
        const bh = bc.height;
        const br = bc.r;
        const bg = bc.g;
        const bb = bc.b;
        const ph = bc.phase;
        const pulse = 0.78 + 0.22 * Math.sin(timeSec * 2.8 + ph);

        // 1) Animated ground base ring (12 crisp thin segments at y + 0.055) + expanding subtle radar ripple
        // Stage 5.16d Node 2: Never draw pulsing red ground rings under hostile/objective markers
        const isRedHostileRing = br > 0.72 && bg < 0.48;
        const rBase = bc.radius * (0.92 + 0.08 * Math.sin(timeSec * 2.4 + ph));
        const rIn = Math.max(0.08, rBase - 0.048);
        const rOut = rBase + 0.048;
        const ryGnd = by + 0.055;
        const ringAlpha = isRedHostileRing ? 0 : (aBase * 0.68 * pulse);
        const rippleU = (timeSec * 0.55 + ph * 0.37) % 1.0;
        const ripR = bc.radius * (0.35 + rippleU * 0.92);
        const ripIn = Math.max(0.05, ripR - 0.028);
        const ripOut = ripR + 0.028;
        const ripAlpha = isRedHostileRing ? 0 : (aBase * 0.42 * (1.0 - rippleU) * (1.0 - rippleU));

        for (let s = 0; !isRedHostileRing && s < RING_SEGS; s++) {
          const a0 = (s / RING_SEGS) * TWO_PI + timeSec * 0.32;
          const a1 = ((s + 1) / RING_SEGS) * TWO_PI + timeSec * 0.32;
          const c0 = Math.cos(a0), s0 = Math.sin(a0);
          const c1 = Math.cos(a1), s1 = Math.sin(a1);
          this._writeQuadFlat(
            this._addData, addRef,
            bx + c0 * rIn,  ryGnd, bz + s0 * rIn,
            bx + c0 * rOut, ryGnd, bz + s0 * rOut,
            bx + c1 * rOut, ryGnd, bz + s1 * rOut,
            bx + c1 * rIn,  ryGnd, bz + s1 * rIn,
            uvLine, br, bg, bb, ringAlpha
          );
          if (ripAlpha > 0.025) {
            this._writeQuadFlat(
              this._addData, addRef,
              bx + c0 * ripIn,  ryGnd + 0.012, bz + s0 * ripIn,
              bx + c0 * ripOut, ryGnd + 0.012, bz + s0 * ripOut,
              bx + c1 * ripOut, ryGnd + 0.012, bz + s1 * ripOut,
              bx + c1 * ripIn,  ryGnd + 0.012, bz + s1 * ripIn,
              uvLine, br, bg, bb, ripAlpha
            );
          }
        }

        // 2) Slim vertical Division beam (bright lower core + tapering upper shaft + soft outer halo)
        const midY = by + bh * 0.58;
        const topY = by + bh;
        this._writeRibbon(
          this._addData, addRef,
          bx, by + 0.06, bz, bx, midY, bz,
          0.044, eye, uvLine, br, bg, bb, aBase * 0.86 * pulse
        );
        this._writeRibbon(
          this._addData, addRef,
          bx, midY, bz, bx, topY, bz,
          0.028, eye, uvLine, br, bg, bb, aBase * 0.42 * pulse
        );
        this._writeRibbon(
          this._addData, addRef,
          bx, by + 0.08, bz, bx, topY * 0.94 + by * 0.06, bz,
          0.135, eye, uvLine, br, bg, bb, aBase * 0.22 * pulse
        );

        // 3) Subtle glowing base anchor flare, crown anchor & rising light bead gliding up the vertical shaft
        this._writeBillboard(
          this._addData, addRef,
          bx, by + 0.14, bz, 0.28, 0,
          rx, ry, rz, ux, uy, uz,
          uvSpark, br, bg, bb, aBase * 0.52 * pulse
        );
        this._writeBillboard(
          this._addData, addRef,
          bx, topY - 0.05, bz, 0.22, 0,
          rx, ry, rz, ux, uy, uz,
          uvSpark, Math.min(1, br + 0.18), Math.min(1, bg + 0.18), Math.min(1, bb + 0.18), aBase * 0.44 * pulse
        );
        const beadU = (timeSec * 0.62 + ph * 0.53) % 1.0;
        const beadY = by + 0.16 + beadU * (bh - 0.30);
        const beadA = aBase * 0.78 * Math.sin(beadU * Math.PI);
        if (beadA > 0.03) {
          this._writeBillboard(
            this._addData, addRef,
            bx, beadY, bz, 0.16, 0,
            rx, ry, rz, ux, uy, uz,
            uvSpark, Math.min(1, br + 0.22), Math.min(1, bg + 0.22), Math.min(1, bb + 0.22), beadA
          );
        }
      }
      this._poiBeaconCount = 0;
    }

    // 3c. Step 5/8: Wind-Swaying Snapped Street Cables & Rare Tip Short-Circuit Sparks (0 GC, 0 extra draw calls!)
    if (this._swayCableCount > 0) {
      const uvLine = QUAD_UV[3];
      const uvSpark = QUAD_UV[2];
      const SEGS = 4;
      for (let ci = 0; ci < this._swayCableCount; ci++) {
        const cb = this._swayCables[ci];
        const gust = Math.sin(timeSec * 1.85 + cb.phase) * 0.22 + Math.sin(timeSec * 3.65 + cb.phase * 1.7) * 0.08;
        const drift = Math.cos(timeSec * 1.15 + cb.phase * 0.9) * 0.07;
        let px0 = cb.x;
        let py0 = cb.y;
        let pz0 = cb.z;
        for (let s = 1; s <= SEGS; s++) {
          const u = s / SEGS;
          const bend = u * u;
          const px1 = cb.x + (cb.sx * gust - cb.sz * drift) * bend;
          const py1 = cb.y - cb.len * u + Math.abs(gust) * 0.06 * bend;
          const pz1 = cb.z + (cb.sz * gust + cb.sx * drift) * bend;
          this._writeRibbon(
            this._alphaData, alphaRef,
            px0, py0, pz0, px1, py1, pz1,
            0.017, eye, uvLine, 0.065, 0.072, 0.082, 0.88
          );
          px0 = px1; py0 = py1; pz0 = pz1;
        }
        // Occasional subtle electrical short-circuit spark flick at dangling pole-wire tip
        if (cb.spark) {
          const spCycle = (timeSec * 0.34 + cb.phase * 0.41) % 1.0;
          if (spCycle < 0.045) {
            const flash = Math.sin((spCycle / 0.045) * Math.PI);
            this._writeBillboard(
              this._addData, addRef,
              px0, py0, pz0, 0.15 * flash + 0.05, timeSec * 7.0,
              rx, ry, rz, ux, uy, uz,
              uvSpark, 0.72, 0.88, 1.0, 0.78 * flash
            );
          }
        }
      }
      this._swayCableCount = 0;
    }

    // In the panel district the renderer owns the persistent plumes and
    // their cutaway visibility. Keep transient combat effects independent.
    const panelCity = state?.scenarioId === 'bakhmut' || state?.scenarioId === 'bakhmut_polygon';
    // 4. Thin Dark Broken-Window/Ruin/Crater/Burnt-Car Smoldering Wisps + Rare Embers + Combat Smoke Columns (0 GC!)
    if (Array.isArray(fireAnchors) && fireAnchors.length > 0) {
      const maxCols = Math.min(fireAnchors.length, 18);
      for (let i = 0; i < maxCols; i++) {
        const fa = fireAnchors[i];
        if (!fa || !fa.smoke || (panelCity && (fa.isWindowSmolder || fa.isAmbientRuinWisp))) continue;
        if (fa.isCraterCarWisp) {
          // Thin lazy dark smoke tendrils rising gently from old craters & burnt civilian car wrecks
          for (let k = 0; k < 2; k++) {
            const ph = (timeSec * 0.11 + k * 0.5 + i * 0.27) % 1.0;
            const sy = fa.y + ph * 1.45;
            const wx = fa.x + ph * 0.52 + Math.sin(timeSec * 0.72 + k * 2.1 + i) * 0.10;
            const wz = fa.z + ph * 0.24 + Math.cos(timeSec * 0.60 + k * 1.5 + i) * 0.09;
            const dCam = Math.hypot(wx - eye[0], sy - eye[1], wz - eye[2]);
            if (dCam <= 1.30) continue;
            const nearFade = dCam < 3.20 ? Math.pow((dCam - 1.30) / 1.90, 2) : 1.0;
            const sz = 0.20 + ph * 0.44;
            const a = (ph < 0.20 ? ph / 0.20 : (1.0 - ph)) * 0.21 * nearFade;
            const shade = 0.11 + ph * 0.07;
            this._writeBillboard(
              this._alphaData, alphaRef,
              wx, sy, wz,
              sz, ph * 1.15 + k * 1.4 + i,
              rx, ry, rz, ux, uy, uz,
              QUAD_UV[0], shade, shade * 1.02, shade * 1.05, a
            );
          }
          continue;
        }
        if (fa.isWindowSmolder || fa.isAmbientRuinWisp) {
          // Thin curling dark-ash smoke wisps & occasional dying embers drifting out of shattered windows/ruins
          for (let k = 0; k < 3; k++) {
            const ph = (timeSec * 0.15 + k * 0.333 + i * 0.23) % 1.0;
            const sy = fa.y + ph * 1.85;
            const wx = fa.x + ph * 0.72 + Math.sin(timeSec * 0.85 + k * 1.7 + i) * 0.12;
            const wz = fa.z + ph * 0.32 + Math.cos(timeSec * 0.68 + k * 1.3 + i) * 0.11;
            const dCam = Math.hypot(wx - eye[0], sy - eye[1], wz - eye[2]);
            if (dCam <= 1.25) continue;
            const nearFade = dCam < 3.15 ? Math.pow((dCam - 1.25) / 1.90, 2) : 1.0;
            const sz = 0.20 + ph * 0.54;
            const a = (ph < 0.18 ? ph / 0.18 : (1.0 - ph)) * 0.25 * nearFade;
            const shade = 0.12 + ph * 0.09;
            this._writeBillboard(
              this._alphaData, alphaRef,
              wx, sy, wz,
              sz, ph * 1.45 + k * 1.1 + i,
              rx, ry, rz, ux, uy, uz,
              QUAD_UV[0], shade, shade * 1.02, shade * 1.06, a
            );
          }
          // Rare lazy smoldering sparks/embers drifting out of the broken window (pulsed, zero fireworks!)
          for (let sp = 0; sp < 2; sp++) {
            const ep = (timeSec * 0.28 + sp * 0.47 + i * 0.31) % 1.0;
            if (ep > 0.62) continue;
            const u = ep / 0.62;
            const ey = fa.y + 0.06 + u * 1.55;
            const swirl = u * 3.4 + sp * 2.1 + i * 1.3;
            const ex = fa.x + u * 0.62 + Math.cos(swirl) * 0.14;
            const ez = fa.z + u * 0.26 + Math.sin(swirl) * 0.14;
            const ea = Math.sin(u * Math.PI) * 0.66;
            this._writeRibbon(
              this._addData, addRef,
              ex - 0.024, ey - 0.065, ez - 0.015,
              ex + 0.018, ey + 0.032, ez + 0.012,
              0.022, eye, QUAD_UV[3],
              1.0, 0.56 - u * 0.30, 0.10, ea
            );
          }
          continue;
        }
        // Combat destruction smoke column (thick dark soot + embers)
        for (let k = 0; k < 8; k++) {
          const ph = (timeSec * 0.24 + k * 0.125 + i * 0.19) % 1.0;
          const sy = fa.y + ph * 4.4;
          const windX = ph * 1.85 + Math.sin(timeSec * 1.15 + k * 1.7 + i) * 0.24;
          const windZ = ph * 0.72 + Math.cos(timeSec * 0.85 + k * 1.3) * 0.18;
          const sz = 0.52 + ph * 1.62;
          const a = (ph < 0.12 ? ph / 0.12 : (1.0 - ph)) * 0.78;
          const shade = 0.05 + ph * 0.095;
          this._writeBillboard(
            this._alphaData, alphaRef,
            fa.x + windX, sy, fa.z + windZ,
            sz, ph * 2.6 + k * 1.1 + i,
            rx, ry, rz, ux, uy, uz,
            QUAD_UV[0], shade, shade * 0.97, shade * 0.95, a
          );
        }
        // Flickering orange flame base + rising incandescent ember sparks swirling up inside the smoke pillar!
        if (fa.intensity >= 0.40) {
          for (let f = 0; f < 2; f++) {
            const fp = (timeSec * 1.6 + f * 0.5 + i * 0.37) % 1.0;
            const fy = fa.y + 0.08 + fp * 0.68;
            const fsz = (0.50 + (1 - fp) * 0.30) * Math.min(1.25, fa.intensity);
            this._writeBillboard(
              this._addData, addRef,
              fa.x + Math.sin(timeSec * 5 + f + i) * 0.10, fy, fa.z + Math.cos(timeSec * 4 + f) * 0.10,
              fsz, timeSec * 1.8 + f * 3.1,
              rx, ry, rz, ux, uy, uz,
              QUAD_UV[1], 1.0, 0.56 - fp * 0.28, 0.12, (1 - fp) * 0.88
            );
          }
          for (let sp = 0; sp < 4; sp++) {
            const ep = (timeSec * 0.62 + sp * 0.25 + i * 0.17) % 1.0;
            const ey = fa.y + 0.22 + ep * 3.8;
            const swirl = ep * 5.2 + sp * 1.7 + i;
            const ex = fa.x + ep * 1.45 + Math.cos(swirl) * (0.24 + ep * 0.42);
            const ez = fa.z + ep * 0.55 + Math.sin(swirl) * (0.24 + ep * 0.42);
            const ea = (ep < 0.15 ? ep / 0.15 : (1.0 - ep)) * 0.95;
            this._writeRibbon(
              this._addData, addRef,
              ex - 0.04, ey - 0.11, ez - 0.02,
              ex + 0.03, ey + 0.05, ez + 0.02,
              0.034, eye, QUAD_UV[3],
              1.0, 0.72 - ep * 0.38, 0.16, ea
            );
          }
        }
      }
    }

    // 5. Atmospheric Rain Streaks, Snowflakes & Drifting Frontline Ash/Embers (thin crisp GPU ribbons!)
    if (!isFlir && state) {
      const cx = camera.targetX ?? 14;
      const cz = camera.targetZ ?? 14;
      const w = state.weather || 'clear';
      if (w === 'fog_wind' || w === 'mud_thaw' || w === 'winter_frost') {
        const isSnow = w === 'winter_frost';
        const count = isSnow ? 52 : 56;
        for (let i = 0; i < count; i++) {
          const hx = ((i * 73.13) % 24) - 12;
          const hz = ((i * 41.77) % 24) - 12;
          const speed = isSnow ? 1.45 : 11.5;
          const hCycle = 11.5;
          const py = hCycle - ((timeSec * speed + i * 1.37) % hCycle);
          const driftX = isSnow ? Math.sin(timeSec * 1.4 + i) * 0.7 : -py * 0.15;
          const px = cx + hx + driftX;
          const pz = cz + hz + (isSnow ? Math.cos(timeSec * 1.1 + i) * 0.5 : 0);
          if (Math.hypot(px - eye[0], py - eye[1], pz - eye[2]) < 4.5) continue;
          if (isSnow) {
            this._writeBillboard(
              this._alphaData, alphaRef,
              px, py, pz, 0.085, timeSec + i,
              rx, ry, rz, ux, uy, uz,
              QUAD_UV[0], 0.86, 0.90, 0.94, 0.55
            );
          } else {
            this._writeRibbon(
              this._alphaData, alphaRef,
              px, py, pz, px - 0.07, py - 0.46, pz - 0.02,
              0.022, eye, QUAD_UV[3], 0.62, 0.70, 0.78, 0.34
            );
          }
        }
      }
      // Subtle floating glowing embers & ash flecks
      for (let i = 0; i < 34; i++) {
        const isEmber = i % 3 === 0;
        // City fires have their own breach anchors. Free-floating hot flecks
        // would survive the global cut and sparkle against the daytime sky.
        if (isEmber && panelCity) continue;
        const hx = ((i * 59.3) % 26) - 13;
        const hz = ((i * 37.9) % 26) - 13;
        const py = 0.25 + ((timeSec * (isEmber ? 0.72 : 0.35) + i * 0.83) % 5.4);
        const px = cx + hx + Math.sin(timeSec * 0.85 + i * 1.7) * 0.9;
        const pz = cz + hz + Math.cos(timeSec * 0.65 + i * 1.3) * 0.7;
        if (isEmber) {
          this._writeBillboard(
            this._addData, addRef,
            px, py, pz, 0.095, 0,
            rx, ry, rz, ux, uy, uz,
            QUAD_UV[2], 1.0, 0.55, 0.12, 0.82
          );
        } else {
          this._writeBillboard(
            this._alphaData, alphaRef,
            px, py, pz, 0.09, timeSec + i,
            rx, ry, rz, ux, uy, uz,
            QUAD_UV[0], 0.22, 0.21, 0.20, 0.42
          );
        }
      }
      // Subtle unobtrusive atmospheric battlefield dust & low drifting haze (never obscures grid/units)
      const isNight = state.timeOfDay === 'night';
      const dustShade = isNight ? 0.28 : 0.68;
      const hazeCount = panelCity ? 0 : 18;
      for (let i = 0; i < hazeCount; i++) {
        const span = 28;
        const baseDx = ((i * 83.7 + timeSec * (0.42 + (i % 4) * 0.12)) % span) - span * 0.5;
        const baseDz = ((i * 47.3 + timeSec * 0.16) % span) - span * 0.5;
        const px = cx + baseDx;
        const pz = cz + baseDz;
        const py = 1.05 + (i % 5) * 0.52 + Math.sin(timeSec * 0.45 + i * 1.9) * 0.22;
        if (Math.hypot(px - eye[0], py - eye[1], pz - eye[2]) < 5.5) continue;
        const sz = 1.55 + (i % 3) * 0.58;
        const a = isNight ? 0.045 : 0.068;
        this._writeBillboard(
          this._alphaData, alphaRef,
          px, py, pz, sz, timeSec * 0.08 + i * 1.1,
          rx, ry, rz, ux, uy, uz,
          QUAD_UV[0], dustShade, dustShade * 0.96, dustShade * 0.90, a
        );
      }
    }

    if (alphaRef.val === 0 && addRef.val === 0) return;

    if (this._vboAlphaRing && this._vboAlphaRing.length === 4) {
      const rIdx = ((this._vboRingCursor || 0) + 1) & 3;
      this._vboRingCursor = rIdx;
      this._vboAlpha = this._vboAlphaRing[rIdx];
      this._vboAdd = this._vboAddRing[rIdx];
      this._vbo = this._vboAlpha;
    }

    // ── Execute 2 Batched GPU Draw Calls (Alpha Smoke/Dirt -> Additive Fire/Tracers) ──
    const Vp = shaders.vfx;
    gl.useProgram(Vp.prog);
    gl.uniformMatrix4fv(Vp.u.uVp, false, camera.vpMat);
    gl.uniform1f(Vp.u.uFlir, typeof isFlir === 'number' ? isFlir : (isFlir ? 1.0 : 0.0));
    if (Vp.u.uTime != null) gl.uniform1f(Vp.u.uTime, timeSec || 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, textures.vfxAtlas);
    gl.uniform1i(Vp.u.uVfxTex, 0);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);

    const aPos = Vp.a.aPos;
    const aUv = Vp.a.aUv;
    const aCol = Vp.a.aCol;
    for (let ai = 0; ai < 4; ai++) {
      if (ai !== aPos && ai !== aUv && ai !== aCol) gl.disableVertexAttribArray(ai);
    }

    // Pass 1: Alpha-Blended Dark Smoke, Dirt Clods, Dust & Ground Scorch/Crater Marks (zero-realloc bufferSubData)
    if (alphaRef.val > 0) {
      const verts = alphaRef.val * 6;
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._vboAlpha);
      if (aPos >= 0) {
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
      }
      if (aUv >= 0) {
        gl.enableVertexAttribArray(aUv);
        gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, STRIDE_BYTES, 12);
      }
      if (aCol >= 0) {
        gl.enableVertexAttribArray(aCol);
        gl.vertexAttribPointer(aCol, 4, gl.FLOAT, false, STRIDE_BYTES, 20);
      }
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1.5, -1.5);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._alphaData.subarray(0, verts * FLOATS_PER_VERT));
      gl.drawArrays(gl.TRIANGLES, 0, verts);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // Pass 2: Additive Incandescent Flashes, Flames, Tracer Ribbons & Sparks (zero-realloc bufferSubData)
    if (addRef.val > 0) {
      const verts = addRef.val * 6;
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
      gl.bindBuffer(gl.ARRAY_BUFFER, this._vboAdd);
      if (aPos >= 0) {
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, STRIDE_BYTES, 0);
      }
      if (aUv >= 0) {
        gl.enableVertexAttribArray(aUv);
        gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, STRIDE_BYTES, 12);
      }
      if (aCol >= 0) {
        gl.enableVertexAttribArray(aCol);
        gl.vertexAttribPointer(aCol, 4, gl.FLOAT, false, STRIDE_BYTES, 20);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._addData.subarray(0, verts * FLOATS_PER_VERT));
      gl.drawArrays(gl.TRIANGLES, 0, verts);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  /**
   * Silent cold-start GPU & V8 pre-warm for heavy combat VFX (RPG-7 launch/backblast,
   * 82-mm mortar muzzle/impact shrapnel blast, smoke puffs, and tracer ribbons):
   * Uploads bufferSubData & executes invisible draw calls across all 4 VBO ring pairs
   * with colorMask(false) + depthMask(false), then restores pristine initial pool state.
   */
  preWarmHeavyVfxBuffers(shaders, textures, camera) {
    const gl = this.gl;
    if (!gl || !shaders?.vfx || !textures?.vfxAtlas || !camera?.vpMat) return false;
    const savedSeed = this._seed;
    const savedHeSeq = this._heImpactSeq;
    const savedMuzBursts = this._mortarMuzzleBurstsCount;
    const savedDustTotal = this._totalDustRingsSpawned;
    const savedSpawns = { ...this._lpLifetimeSpawns };
    const savedOnLoud = this.onLoudEvent;
    const savedScorches = this._scorchMarks;
    const revision = this._scorchRevision, recorded = this._totalGroundScorchesRecorded;
    this._scorchMarks = [];
    this.onLoudEvent = null;
    try {
      this.spawnMortarMuzzleBurst(0, -999, 0, 0.7, -0.7, 0, 0);
      this.spawnMortarBaseplateBlast(0, -999, 0, 0.7, -0.7, 0, 0, { skipMuzzle: true });
      this.spawnMortarFlightSmokePuff(0, -999, 0, 0, 4, -2);
      this.spawnMortarImpactBlast(0, -999, 0, { skipScorch: true });
      this.spawnRpgLaunchLowPoly?.(0, -999, 0, 0, -999, 0.4, 0, 0, -1, -999);
      this.spawnRpgSmokeRibbonStep(0, -999, 0, 0, -999, -.7, -999);
      this.spawnRpgImpactFan(0, -999, 0, 1, 0, false, 0, 0, -999);
      this.spawnGrenadeFragFan(0, -999, 0, 0, 0, 0, 0, -999);
      this.spawnPenetrationSparks?.(0, -999, 0, 0, -1, true);
      this.emitFrameRibbon(0, -999, 0, 0, -998, -1, 0.08, 0.9, 0.85, 0.75, 0.5, false);
      this.emitFrameRibbon(0, -999, 0, 0, -998, -1, 0.06, 1.0, 0.8, 0.3, 0.8, true);
      this.emitFrameBillboard(0, -999, 0, 0.3, 2, 1.0, 0.9, 0.5, 0.8, 0, true);

      gl.colorMask(false, false, false, false);
      gl.depthMask(false);
      // Cycle all 4 VBO ring slots so D3D11 dynamic staging buffers & both blend passes are 100% warm
      for (let ri = 0; ri < 4; ri++) {
        this.updateAndRender(0.001, 0.01, camera, shaders, textures, null, null, 0);
        if (ri < 3) {
          this.emitFrameRibbon(0, -999, 0, 0, -998, -1, 0.06, 0.9, 0.85, 0.75, 0.5, false);
          this.emitFrameBillboard(0, -999, 0, 0.25, 1, 1.0, 0.85, 0.45, 0.8, 0, true);
        }
      }
    } finally {
      gl.colorMask(true, true, true, true);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      this._scorchMarks = savedScorches;
      this._scorchRevision = revision;
      this._totalGroundScorchesRecorded = recorded;
      this.onLoudEvent = savedOnLoud;
      this._particles.length = 0;
      this._frameRibbons.length = 0;
      this._frameRibbonPoolCursor = 0;
      for (let i = 0; i < this._lpSparks.length; i++) this._lpSparks[i].active = false;
      for (let i = 0; i < this._lpSmokePuffs.length; i++) this._lpSmokePuffs[i].active = false;
      for (let i = 0; i < this._lpRibbons.length; i++) this._lpRibbons[i].active = false;
      for (let i = 0; i < this._groundDustRings.length; i++) this._groundDustRings[i].active = false;
      for (let i = 0; i < this._concreteChips.length; i++) this._concreteChips[i].active = false;
      this._lpSparkCursor = 0;
      this._lpSparkActiveCount = 0;
      this._lpSmokeCursor = 0;
      this._lpSmokeActiveCount = 0;
      this._lpRibbonCursor = 0;
      this._lpRibbonActiveCount = 0;
      this._groundDustRingCursor = 0;
      this._activeDustRingsCount = 0;
      this._concreteChipCursor = 0;
      this._seed = savedSeed;
      this._heImpactSeq = savedHeSeq;
      this._mortarMuzzleBurstsCount = savedMuzBursts;
      this._totalDustRingsSpawned = savedDustTotal;
      this._lpLifetimeSpawns.sparks = savedSpawns.sparks;
      this._lpLifetimeSpawns.puffs = savedSpawns.puffs;
      this._lpLifetimeSpawns.ribbons = savedSpawns.ribbons;
    }
    return true;
  }
}

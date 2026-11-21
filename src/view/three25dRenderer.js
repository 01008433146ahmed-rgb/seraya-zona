// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Three.js Instanced 2.5D HD Sprite & aDamageMask Renderer
// Pure View Layer (STRICTLY outside src/core/):
//   - Inspired by spearwolf/twopoint5d (pooled InstancedBufferGeometry,
//     packed atlas UV rects, zero hot-path GC allocations) and
//     iamlukethedev/The-Ninth-Vigil (100% deterministic stepping, <16
//     fragment texture samplers strictly enforced).
//   - Renders ALL isometric terrain tiles + props in 1 instanced draw call
//     and ALL 2.5D HD battlefield units in 1 instanced draw call.
//   - Encodes 5 per-unit damage subsystems in a single vertex attribute
//     `aDamageMask` (2 bits per subsystem: 0=intact, 1=damaged, 2=KO):
//       bits 0..1: hull     (корпус)
//       bits 2..3: turret   (башня)
//       bits 4..5: engine   (двигатель)
//       bits 6..7: optics   (оптика)
//       bits 8..9: tracks   (ходовая)
//   - Fragment shader uses ONLY 2 sampler2D units (uAtlas + uWearTex),
//     strictly below the 16-sampler WebGL limit.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../vendor/three/three.module.min.js';
import { UNIT_TYPES, UNIT_LIST } from '../core/config.js';
import { getElevation } from '../core/state.js';
import { isoToScreen } from '../core/map.js';
import { hdAtlas } from './hdAssets.js';
import { damageTracker, NODE_INTACT, NODE_DAMAGED, NODE_DESTROYED } from './damageModel.js';

export const DAMAGE_BIT = Object.freeze({
  HULL: 0,    // bits 0..1 (корпус)
  TURRET: 2,  // bits 2..3 (башня)
  ENGINE: 4,  // bits 4..5 (двигатель)
  OPTICS: 6,  // bits 6..7 (оптика)
  TRACKS: 8   // bits 8..9 (ходовая)
});

/**
 * Pack 5 subsystem damage states (each 0=intact, 1=damaged, 2=destroyed) into a 10-bit integer.
 */
export function encodeDamageMask({
  hull = 0,
  turret = 0,
  engine = 0,
  optics = 0,
  tracks = 0
} = {}) {
  const clamp2 = (v) => Math.max(0, Math.min(2, v | 0));
  return (
    (clamp2(hull) << DAMAGE_BIT.HULL) |
    (clamp2(turret) << DAMAGE_BIT.TURRET) |
    (clamp2(engine) << DAMAGE_BIT.ENGINE) |
    (clamp2(optics) << DAMAGE_BIT.OPTICS) |
    (clamp2(tracks) << DAMAGE_BIT.TRACKS)
  );
}

/**
 * Decode a 10-bit aDamageMask back into named subsystem states (for UI/diagnostics).
 */
export function decodeDamageMask(mask) {
  const m = mask | 0;
  return {
    hull: (m >> DAMAGE_BIT.HULL) & 3,
    turret: (m >> DAMAGE_BIT.TURRET) & 3,
    engine: (m >> DAMAGE_BIT.ENGINE) & 3,
    optics: (m >> DAMAGE_BIT.OPTICS) & 3,
    tracks: (m >> DAMAGE_BIT.TRACKS) & 3
  };
}

/**
 * Deterministically derive the 5-subsystem `aDamageMask` from pure unit state
 * and the view-layer Battleships `damageTracker` (zero state mutation!).
 */
export function computeUnitDamageMask(unit, tracker = damageTracker) {
  if (!unit) return 0;
  if (unit.hp <= 0) {
    return encodeDamageMask({ hull: 2, turret: 2, engine: 2, optics: 2, tracks: 2 });
  }
  const rec = tracker ? tracker.getRecord(unit) : null;
  const s = rec?.sectors || [NODE_INTACT, NODE_INTACT, NODE_INTACT, NODE_INTACT];
  const hpRatio = unit.hp / Math.max(1, unit.maxHp || 1);

  // Map 4 Battleships sectors [front, flank, turret, rear] + status flags -> 5 hardware nodes
  const hull = Math.max(s[0] || 0, hpRatio < 0.45 ? NODE_DAMAGED : NODE_INTACT);
  const tracks = Math.max(
    s[1] || 0,
    unit.status === 'immobilized' ? NODE_DESTROYED : hpRatio < 0.55 ? NODE_DAMAGED : NODE_INTACT
  );
  const turret = s[2] || 0;
  const engine = Math.max(s[3] || 0, unit.status === 'out_of_supply' ? NODE_DAMAGED : NODE_INTACT);
  const optics = Math.max(
    unit.status === 'suppressed' || unit.status === 'concussed' ? NODE_DAMAGED : NODE_INTACT,
    s[2] >= NODE_DESTROYED ? NODE_DESTROYED : (s[2] >= NODE_DAMAGED && hpRatio < 0.65 ? NODE_DAMAGED : NODE_INTACT)
  );

  return encodeDamageMask({ hull, turret, engine, optics, tracks });
}

// ── Deterministic Procedural Wear / Scorch Noise Texture (128x128) ───────

function makeDeterministicRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildWearNoiseTexture(size = 128) {
  const rng = makeDeterministicRng(0x5a2026);
  const data = new Uint8Array(size * size * 4);
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  // Simple deterministic box-smoothed cellular scorch noise
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = (x + dx + size) % size;
          const ny = (y + dy + size) % size;
          sum += grid[ny * size + nx];
        }
      }
      const n1 = sum / 9;
      const n2 = grid[y * size + x];
      const idx = (y * size + x) * 4;
      data[idx] = Math.floor(n1 * 255);      // R: low-freq scorch soot mask
      data[idx + 1] = Math.floor(n2 * 255);  // G: high-freq spark / grain
      data[idx + 2] = Math.floor(Math.min(1, n1 * 0.6 + n2 * 0.4) * 255); // B: breach rim noise
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ── Single-Texture Shelf Packer for hdAssets.js Sprites ──────────────────

class PackedHdGpuAtlas {
  constructor(size = 2048) {
    this.size = size;
    this.canvas = document.createElement('canvas');
    this.canvas.width = size;
    this.canvas.height = size;
    this.ctx = this.canvas.getContext('2d', { alpha: true });
    this.ctx.clearRect(0, 0, size, size);

    this.cursorX = 2;
    this.cursorY = 2;
    this.shelfH = 0;
    this.entries = new Map();

    this.texture = new THREE.CanvasTexture(this.canvas);
    // hdAssets.js paints directly in sRGB and custom ShaderMaterial outputs sRGB directly
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.flipY = true;
  }

  pack(key, sprite) {
    if (!sprite || !sprite.canvas) return null;
    if (this.entries.has(key)) return this.entries.get(key);

    const pw = sprite.canvas.width;
    const ph = sprite.canvas.height;
    const pad = 2;

    if (this.cursorX + pw + pad > this.size) {
      this.cursorX = 2;
      this.cursorY += this.shelfH + pad;
      this.shelfH = 0;
    }
    if (this.cursorY + ph + pad > this.size) {
      return null; // Atlas full
    }

    const x = this.cursorX;
    const y = this.cursorY;
    this.ctx.drawImage(sprite.canvas, x, y);

    // WebGL CanvasTexture with flipY=true has v=1 at canvas top (y=0), v=0 at bottom (y=size)
    const u0 = x / this.size;
    const uW = pw / this.size;
    const v0 = 1 - (y + ph) / this.size;
    const vH = ph / this.size;

    const entry = {
      key,
      u0,
      v0,
      uW,
      vH,
      w: sprite.w,
      h: sprite.h,
      ax: sprite.ax,
      ay: sprite.ay
    };
    this.entries.set(key, entry);

    this.cursorX += pw + pad;
    if (ph > this.shelfH) this.shelfH = ph;
    this.texture.needsUpdate = true;
    return entry;
  }

  get(key) {
    return this.entries.get(key) || null;
  }

  dispose() {
    this.texture.dispose();
  }
}

// ── Instanced Shaders (STRICTLY <= 2 fragment texture samplers!) ─────────

const TERRAIN_VERT = /* glsl */ `
  attribute vec3 aWorldPos;
  attribute vec4 aSizeAnchor;
  attribute vec4 aUvRect;
  attribute vec2 aTileMeta; // x=elevationTint, y=fogAlpha

  varying vec2 vAtlasUv;
  varying vec2 vTileMeta;

  void main() {
    // Base quad position is in [0..1] x [0..1]
    float lx = position.x * aSizeAnchor.x - aSizeAnchor.z;
    // Screen Y grows downward in isoToScreen; orthographic camera maps +Y upward so negate screen Y
    float ly = (1.0 - position.y) * aSizeAnchor.y - aSizeAnchor.w;

    vec3 world = vec3(aWorldPos.x + lx, -(aWorldPos.y + ly), aWorldPos.z);
    vAtlasUv = vec2(
      aUvRect.x + position.x * aUvRect.z,
      aUvRect.y + position.y * aUvRect.w
    );
    vTileMeta = aTileMeta;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const TERRAIN_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uAtlas; // Sampler 1/15
  uniform float uFlir;

  varying vec2 vAtlasUv;
  varying vec2 vTileMeta;

  void main() {
    vec4 col = texture2D(uAtlas, vAtlasUv);
    if (col.a < 0.04) discard;

    // Subtle elevation ambient grading + Fog-of-War dimming
    float elevBoost = 0.92 + vTileMeta.x * 0.06;
    col.rgb *= elevBoost * vTileMeta.y;

    if (uFlir > 0.5) {
      float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
      col.rgb = mix(vec3(0.05, 0.08, 0.11), vec3(0.45, 0.52, 0.58), lum);
    }

    gl_FragColor = col;
  }
`;

const UNIT_VERT = /* glsl */ `
  attribute vec3 aWorldPos;
  attribute vec4 aSizeAnchor;
  attribute vec4 aUvRect;
  attribute float aDamageMask; // 10-bit modular damage bitmask (5 nodes x 2 bits)
  attribute vec4 aUnitMeta;    // x=teamSign, y=hpRatio, z=selected, w=seed

  varying vec2 vLocalUv;
  varying vec2 vAtlasUv;
  varying float vDamageMask;
  varying vec4 vUnitMeta;

  void main() {
    float lx = position.x * aSizeAnchor.x - aSizeAnchor.z;
    float ly = (1.0 - position.y) * aSizeAnchor.y - aSizeAnchor.w;

    vec3 world = vec3(aWorldPos.x + lx, -(aWorldPos.y + ly), aWorldPos.z);
    vLocalUv = position.xy; // (0,0)=bottom-left .. (1,1)=top-right
    vAtlasUv = vec2(
      aUvRect.x + position.x * aUvRect.z,
      aUvRect.y + position.y * aUvRect.w
    );
    vDamageMask = aDamageMask;
    vUnitMeta = aUnitMeta;

    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const UNIT_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uAtlas;   // Sampler 1/15
  uniform sampler2D uWearTex; // Sampler 2/15 (strictly < 16 total!)
  uniform float uTime;
  uniform float uFlir;
  uniform vec2 uTexelSize;

  varying vec2 vLocalUv;
  varying vec2 vAtlasUv;
  varying float vDamageMask;
  varying vec4 vUnitMeta;

  float decodeNode(float mask, float shiftPow2) {
    return mod(floor((mask + 0.5) / shiftPow2), 4.0);
  }

  // Elliptical zone mask in sprite local UV space
  float zoneBlob(vec2 uv, vec2 center, vec2 radii) {
    vec2 d = (uv - center) / radii;
    float r2 = dot(d, d);
    return smoothstep(1.0, 0.25, r2);
  }

  void main() {
    vec4 base = texture2D(uAtlas, vAtlasUv);
    if (base.a < 0.05) discard;

    // Decode all 5 hardware subsystems from single aDamageMask vertex attribute:
    float sHull   = decodeNode(vDamageMask, 1.0);   // bits 0..1: корпус
    float sTurret = decodeNode(vDamageMask, 4.0);   // bits 2..3: башня
    float sEngine = decodeNode(vDamageMask, 16.0);  // bits 4..5: двигатель
    float sOptics = decodeNode(vDamageMask, 64.0);  // bits 6..7: оптика
    float sTracks = decodeNode(vDamageMask, 256.0); // bits 8..9: ходовая

    vec3 wear = texture2D(uWearTex, vLocalUv * 2.4 + vec2(vUnitMeta.w * 0.17, vUnitMeta.w * 0.31)).rgb;
    vec3 col = base.rgb;

    // Flip horizontal sector zones cleanly by team facing
    float fx = vUnitMeta.x >= 0.0 ? vLocalUv.x : (1.0 - vLocalUv.x);
    vec2 fuv = vec2(fx, vLocalUv.y);

    // 1. Hull / Корпус (center-front lower armor glacis)
    if (sHull > 0.5) {
      float z = zoneBlob(fuv, vec2(0.46, 0.44), vec2(0.24, 0.18));
      float sev = clamp(sHull * 0.5, 0.0, 1.0);
      float scorch = z * smoothstep(0.22, 0.78, wear.r + sev * 0.35);
      col = mix(col, vec3(0.08, 0.06, 0.05), scorch * 0.75);
      if (sHull > 1.5) {
        float rim = smoothstep(0.32, 0.52, z * wear.b) * (1.0 - smoothstep(0.55, 0.85, z));
        col += vec3(1.0, 0.38, 0.08) * rim * (0.7 + 0.3 * sin(uTime * 5.0 + vUnitMeta.w));
      }
    }

    // 2. Turret / Башня (upper central ring)
    if (sTurret > 0.5) {
      float z = zoneBlob(fuv, vec2(0.50, 0.62), vec2(0.20, 0.16));
      float sev = clamp(sTurret * 0.5, 0.0, 1.0);
      col = mix(col, vec3(0.11, 0.07, 0.06), z * wear.r * 0.72 * sev);
      float ember = smoothstep(0.45, 0.82, wear.g * z) * (sTurret > 1.5 ? 1.15 : 0.45);
      col += vec3(1.0, 0.46, 0.10) * ember * (0.65 + 0.35 * sin(uTime * 7.5 + vUnitMeta.w * 2.0));
    }

    // 3. Engine / Двигатель (rear deck — intense soot + FLIR white-hot signature)
    if (sEngine > 0.5) {
      float z = zoneBlob(fuv, vec2(0.68, 0.52), vec2(0.19, 0.16));
      float sev = clamp(sEngine * 0.5, 0.0, 1.0);
      if (uFlir > 0.5) {
        // White-hot thermal plume in FLIR mode
        col = mix(col, vec3(1.0, 0.99, 0.96), z * (0.6 + 0.4 * wear.b) * sev);
      } else {
        col = mix(col, vec3(0.05, 0.05, 0.06), z * 0.78 * sev);
        float fire = smoothstep(0.42, 0.85, wear.b * z) * sev;
        col += vec3(1.0, 0.30, 0.04) * fire * (0.75 + 0.25 * cos(uTime * 9.0 + vUnitMeta.w));
      }
    }

    // 4. Optics / Оптика (forward turret sight / sensor cluster)
    if (sOptics > 0.5) {
      float z = zoneBlob(fuv, vec2(0.38, 0.66), vec2(0.12, 0.10));
      vec3 faultCol = sOptics > 1.5 ? vec3(0.95, 0.15, 0.25) : vec3(0.98, 0.75, 0.15);
      col = mix(col, faultCol, z * 0.65 * (0.6 + 0.4 * wear.g));
    }

    // 5. Tracks / Ходовая (lower running gear silhouette)
    if (sTracks > 0.5) {
      float z = zoneBlob(fuv, vec2(0.50, 0.27), vec2(0.32, 0.13));
      float sev = clamp(sTracks * 0.5, 0.0, 1.0);
      col = mix(col, vec3(0.16, 0.11, 0.08), z * (0.55 + 0.35 * wear.r) * sev);
      if (sTracks > 1.5) {
        col += vec3(0.85, 0.42, 0.12) * z * smoothstep(0.65, 0.9, wear.g) * 0.55;
      }
    }

    // Total damage perimeter contour highlight (single-pass alpha silhouette edge, 0 extra draw calls)
    float totalNodes = sHull + sTurret + sEngine + sOptics + sTracks;
    if (totalNodes > 0.5 || vUnitMeta.z > 0.5) {
      float aL = texture2D(uAtlas, vAtlasUv + vec2(-uTexelSize.x, 0.0)).a;
      float aR = texture2D(uAtlas, vAtlasUv + vec2( uTexelSize.x, 0.0)).a;
      float aD = texture2D(uAtlas, vAtlasUv + vec2(0.0, -uTexelSize.y)).a;
      float aU = texture2D(uAtlas, vAtlasUv + vec2(0.0,  uTexelSize.y)).a;
      float edge = clamp(base.a - min(min(aL, aR), min(aD, aU)), 0.0, 1.0);
      if (edge > 0.2) {
        vec3 rimColor = vUnitMeta.z > 0.5
          ? vec3(0.22, 0.84, 1.0)
          : (totalNodes >= 6.0 ? vec3(1.0, 0.22, 0.16) : vec3(0.98, 0.68, 0.14));
        col = mix(col, rimColor, edge * 0.82);
      }
    }

    // Wreck charcoal desaturation when hpRatio <= 0
    if (vUnitMeta.y <= 0.001) {
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l * 0.38), col * 0.45, 0.35);
    }

    gl_FragColor = vec4(col, base.a);
  }
`;

function createUnitQuadBaseGeometry() {
  const geo = new THREE.InstancedBufferGeometry();
  const positions = new Float32Array([
    0, 0, 0,
    1, 0, 0,
    1, 1, 0,
    0, 1, 0
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

// ── Main Three25DRenderer Class ──────────────────────────────────────────

export class Three25DRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.width = options.width || canvas.width || 1280;
    this.height = options.height || canvas.height || 720;
    this.maxTerrainInstances = options.maxTerrainInstances || 1024;
    this.maxUnitInstances = options.maxUnitInstances || 256;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false, // Deterministic pixel-exact rasterization across runs
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.setClearColor(0x090e14, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();

    // Isometric orthographic camera centered on battlefield
    this.camera = new THREE.OrthographicCamera(
      -this.width * 0.5,
      this.width * 0.5,
      this.height * 0.5,
      -this.height * 0.5,
      -2000,
      2000
    );
    this.camera.position.set(0, -180, 500);
    this.camera.zoom = options.zoom ?? 1.25;
    this.camera.updateProjectionMatrix();

    this.atlas = new PackedHdGpuAtlas(2048);
    this.wearTex = buildWearNoiseTexture(128);
    this.flirMode = false;
    this.simTime = 0;

    this._packCoreAssets('clear');
    this._buildTerrainBatch();
    this._buildUnitBatch();

    this._lastUnbatchedBaseline = 0;
    this._lastTerrainCount = 0;
    this._lastUnitCount = 0;
  }

  _packCoreAssets(weather = 'clear') {
    hdAtlas.ensureReady(weather);
    hdAtlas.ensureReady('flir');

    const pack = hdAtlas.getWeatherPack(weather);
    if (pack) {
      this.atlas.pack('g:grass:0', pack.grass[0]);
      this.atlas.pack('g:grass:1', pack.grass[1]);
      this.atlas.pack('g:road:0', pack.road[5] || pack.road[0]);
      this.atlas.pack('g:water:0', pack.water[0]);
      this.atlas.pack('g:bridge:0', pack.bridgeX);
      this.atlas.pack('g:crater:0', pack.crater[0]);
      this.atlas.pack('g:trench:0', pack.trench[0]);
      this.atlas.pack('g:ruins:0', pack.ruins[0]);
      this.atlas.pack('g:forestBase:0', pack.forestBase[0]);
      this.atlas.pack('g:urbanBase:0', pack.urbanBase[0]);
      this.atlas.pack('g:mine:0', pack.mineVisible[0]);
      this.atlas.pack('p:building:0', pack.buildingIntact[0]);
      this.atlas.pack('p:buildingDmg:0', pack.buildingDamaged[0]);
      this.atlas.pack('p:forest:0', pack.forest[0]);
      this.atlas.pack('p:bunker:0', pack.bunker);
    }

    // Pack all 26 unit types (blue & red, optic mode) into the SAME 2048x2048 atlas
    for (const def of UNIT_LIST) {
      const spType = def.spriteType || def.id;
      for (const fac of ['blue', 'red']) {
        const key = `u:${spType}:${fac}`;
        if (!this.atlas.get(key)) {
          const sp = hdAtlas.getUnitSprite(spType, fac, false, false);
          this.atlas.pack(key, sp);
        }
      }
    }
  }

  _buildTerrainBatch() {
    const cap = this.maxTerrainInstances;
    const geo = createUnitQuadBaseGeometry();
    this._tWorldPos = new Float32Array(cap * 3);
    this._tSizeAnchor = new Float32Array(cap * 4);
    this._tUvRect = new Float32Array(cap * 4);
    this._tMeta = new Float32Array(cap * 2);

    geo.setAttribute('aWorldPos', new THREE.InstancedBufferAttribute(this._tWorldPos, 3));
    geo.setAttribute('aSizeAnchor', new THREE.InstancedBufferAttribute(this._tSizeAnchor, 4));
    geo.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(this._tUvRect, 4));
    geo.setAttribute('aTileMeta', new THREE.InstancedBufferAttribute(this._tMeta, 2));
    geo.instanceCount = 0;

    this.terrainMaterial = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERT,
      fragmentShader: TERRAIN_FRAG,
      uniforms: {
        uAtlas: { value: this.atlas.texture },
        uFlir: { value: 0.0 }
      },
      transparent: true,
      depthTest: false,
      depthWrite: false
    });

    this.terrainMesh = new THREE.Mesh(geo, this.terrainMaterial);
    this.terrainMesh.frustumCulled = false;
    this.terrainMesh.renderOrder = 1;
    this.scene.add(this.terrainMesh);
  }

  _buildUnitBatch() {
    const cap = this.maxUnitInstances;
    const geo = createUnitQuadBaseGeometry();
    this._uWorldPos = new Float32Array(cap * 3);
    this._uSizeAnchor = new Float32Array(cap * 4);
    this._uUvRect = new Float32Array(cap * 4);
    this._uDamageMask = new Float32Array(cap);
    this._uMeta = new Float32Array(cap * 4);

    geo.setAttribute('aWorldPos', new THREE.InstancedBufferAttribute(this._uWorldPos, 3));
    geo.setAttribute('aSizeAnchor', new THREE.InstancedBufferAttribute(this._uSizeAnchor, 4));
    geo.setAttribute('aUvRect', new THREE.InstancedBufferAttribute(this._uUvRect, 4));
    geo.setAttribute('aDamageMask', new THREE.InstancedBufferAttribute(this._uDamageMask, 1));
    geo.setAttribute('aUnitMeta', new THREE.InstancedBufferAttribute(this._uMeta, 4));
    geo.instanceCount = 0;

    this.unitMaterial = new THREE.ShaderMaterial({
      vertexShader: UNIT_VERT,
      fragmentShader: UNIT_FRAG,
      uniforms: {
        uAtlas: { value: this.atlas.texture },
        uWearTex: { value: this.wearTex },
        uTime: { value: 0.0 },
        uFlir: { value: 0.0 },
        uTexelSize: { value: new THREE.Vector2(1.5 / this.atlas.size, 1.5 / this.atlas.size) }
      },
      transparent: true,
      depthTest: false,
      depthWrite: false
    });

    this.unitMesh = new THREE.Mesh(geo, this.unitMaterial);
    this.unitMesh.frustumCulled = false;
    this.unitMesh.renderOrder = 2;
    this.scene.add(this.unitMesh);
  }

  setFlir(enabled) {
    this.flirMode = Boolean(enabled);
    this.terrainMaterial.uniforms.uFlir.value = this.flirMode ? 1.0 : 0.0;
    this.unitMaterial.uniforms.uFlir.value = this.flirMode ? 1.0 : 0.0;
  }

  centerOnState(state) {
    const mid = isoToScreen((state.width - 1) * 0.5, (state.height - 1) * 0.5, 1);
    this.camera.position.set(mid.x, -mid.y, 500);
    this.camera.updateProjectionMatrix();
  }

  _groundKeyForTile(tile) {
    switch (tile.type) {
      case 'road': return 'g:road:0';
      case 'water': return 'g:water:0';
      case 'bridge': return 'g:bridge:0';
      case 'crater': return 'g:crater:0';
      case 'trench': return 'g:trench:0';
      case 'ruins': return 'g:ruins:0';
      case 'forest': return 'g:forestBase:0';
      case 'building':
      case 'urban_block': return 'g:urbanBase:0';
      case 'minefield': return 'g:mine:0';
      default: return ((tile.x + tile.y) & 1) ? 'g:grass:1' : 'g:grass:0';
    }
  }

  _propKeyForTile(tile) {
    if (tile.type === 'building') return 'p:building:0';
    if (tile.type === 'forest') return 'p:forest:0';
    if (tile.type === 'bunker') return 'p:bunker:0';
    return null;
  }

  /**
   * Synchronize pure `src/core` game state into GPU instanced buffers
   * (zero allocations on hot path, back-to-front isometric sorting).
   */
  syncFromState(state, { damageOverrides = null } = {}) {
    const w = state.width || 16;
    const h = state.height || 12;

    // 1. Pack terrain ground + props into single instanced batch
    let tIdx = 0;
    const pushTerrain = (entry, sx, sy, zOrder, elev, fogAlpha) => {
      if (!entry || tIdx >= this.maxTerrainInstances) return;
      const i3 = tIdx * 3;
      const i4 = tIdx * 4;
      const i2 = tIdx * 2;
      this._tWorldPos[i3] = sx;
      this._tWorldPos[i3 + 1] = sy;
      this._tWorldPos[i3 + 2] = zOrder;
      this._tSizeAnchor[i4] = entry.w;
      this._tSizeAnchor[i4 + 1] = entry.h;
      this._tSizeAnchor[i4 + 2] = entry.ax;
      this._tSizeAnchor[i4 + 3] = entry.ay;
      this._tUvRect[i4] = entry.u0;
      this._tUvRect[i4 + 1] = entry.v0;
      this._tUvRect[i4 + 2] = entry.uW;
      this._tUvRect[i4 + 3] = entry.vH;
      this._tMeta[i2] = elev;
      this._tMeta[i2 + 1] = fogAlpha;
      tIdx++;
    };

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tile = state.grid?.[y]?.[x];
        if (!tile) continue;
        const elev = getElevation(state, x, y);
        const pos = isoToScreen(x, y, elev);
        const depth = (x + y) * 2 - 400;
        const gEntry = this.atlas.get(this._groundKeyForTile(tile)) || this.atlas.get('g:grass:0');
        pushTerrain(gEntry, pos.x, pos.y, depth, elev, 1.0);

        const propKey = this._propKeyForTile(tile);
        if (propKey) {
          const pEntry = this.atlas.get(propKey);
          pushTerrain(pEntry, pos.x, pos.y, depth + 0.5, elev, 1.0);
        }
      }
    }

    const tGeo = this.terrainMesh.geometry;
    tGeo.instanceCount = tIdx;
    tGeo.attributes.aWorldPos.needsUpdate = true;
    tGeo.attributes.aSizeAnchor.needsUpdate = true;
    tGeo.attributes.aUvRect.needsUpdate = true;
    tGeo.attributes.aTileMeta.needsUpdate = true;
    this._lastTerrainCount = tIdx;

    // 2. Pack ALL units (alive + wrecks) into a SINGLE instanced draw call with aDamageMask!
    const sortedUnits = [...(state.units || [])].sort((a, b) => {
      const da = (a.x + a.y) * 100 + a.x;
      const db = (b.x + b.y) * 100 + b.x;
      if (da !== db) return da - db;
      return (a.uid ?? 0) - (b.uid ?? 0);
    });

    let uIdx = 0;
    let totalScarLayersUnbatched = 0;
    for (const unit of sortedUnits) {
      if (uIdx >= this.maxUnitInstances) break;
      const def = UNIT_TYPES[unit.typeId];
      const spType = def?.spriteType || unit.typeId;
      const fac = unit.faction === 'red' ? 'red' : 'blue';
      let entry = this.atlas.get(`u:${spType}:${fac}`);
      if (!entry) {
        const sp = hdAtlas.getUnitSprite(spType, fac, false, false);
        entry = this.atlas.pack(`u:${spType}:${fac}`, sp) || this.atlas.get('u:inf:blue');
      }
      if (!entry) continue;

      const elev = getElevation(state, unit.x, unit.y);
      const pos = isoToScreen(unit.x, unit.y, elev);
      const zOrder = (unit.x + unit.y) * 2 + 1.0 - 300;
      const dmgMask = damageOverrides && damageOverrides.has(unit.uid)
        ? damageOverrides.get(unit.uid)
        : computeUnitDamageMask(unit, damageTracker);

      // Count how many unbatched draw calls a naive renderer would issue for this unit + damaged nodes
      const d = decodeDamageMask(dmgMask);
      const damagedNodes = (d.hull > 0) + (d.turret > 0) + (d.engine > 0) + (d.optics > 0) + (d.tracks > 0);
      totalScarLayersUnbatched += 1 + damagedNodes;

      const i3 = uIdx * 3;
      const i4 = uIdx * 4;
      this._uWorldPos[i3] = pos.x;
      this._uWorldPos[i3 + 1] = pos.y;
      this._uWorldPos[i3 + 2] = zOrder;

      this._uSizeAnchor[i4] = entry.w;
      this._uSizeAnchor[i4 + 1] = entry.h;
      this._uSizeAnchor[i4 + 2] = entry.ax;
      this._uSizeAnchor[i4 + 3] = entry.ay;

      this._uUvRect[i4] = entry.u0;
      this._uUvRect[i4 + 1] = entry.v0;
      this._uUvRect[i4 + 2] = entry.uW;
      this._uUvRect[i4 + 3] = entry.vH;

      this._uDamageMask[uIdx] = dmgMask;

      this._uMeta[i4] = unit.team === 'player' ? 1.0 : -1.0;
      this._uMeta[i4 + 1] = Math.max(0, unit.hp / Math.max(1, unit.maxHp || 1));
      this._uMeta[i4 + 2] = state.selectedUnitId === unit.uid ? 1.0 : 0.0;
      this._uMeta[i4 + 3] = (unit.uid || 1) * 1.37;

      uIdx++;
    }

    const uGeo = this.unitMesh.geometry;
    uGeo.instanceCount = uIdx;
    uGeo.attributes.aWorldPos.needsUpdate = true;
    uGeo.attributes.aSizeAnchor.needsUpdate = true;
    uGeo.attributes.aUvRect.needsUpdate = true;
    uGeo.attributes.aDamageMask.needsUpdate = true;
    uGeo.attributes.aUnitMeta.needsUpdate = true;
    this._lastUnitCount = uIdx;
    this._lastUnbatchedBaseline = tIdx + totalScarLayersUnbatched;
  }

  render(fixedTimeSec = null) {
    if (fixedTimeSec !== null) {
      this.simTime = fixedTimeSec;
    }
    this.unitMaterial.uniforms.uTime.value = this.simTime;
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Inspect live WebGL shader programs to report exact active fragment sampler count
   * (guaranteed strictly < 16 on every GPU / driver).
   */
  inspectActiveTextureSamplers() {
    const gl = this.renderer.getContext();
    const maxUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
    const programs = this.renderer.info.programs || [];
    const perProgram = [];
    let maxProgramSamplers = 0;

    for (const p of programs) {
      const prog = p.program;
      if (!prog) continue;
      const activeUniforms = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
      let samplers = 0;
      for (let i = 0; i < activeUniforms; i++) {
        const info = gl.getActiveUniform(prog, i);
        if (!info) continue;
        if (
          info.type === gl.SAMPLER_2D ||
          info.type === gl.SAMPLER_CUBE ||
          info.type === gl.SAMPLER_3D ||
          info.type === gl.SAMPLER_2D_ARRAY
        ) {
          samplers += info.size || 1;
        }
      }
      perProgram.push({ name: p.name || p.id, samplers });
      if (samplers > maxProgramSamplers) maxProgramSamplers = samplers;
    }

    return {
      maxProgramSamplers,
      hardwareMaxFragmentSamplers: maxUnits,
      contractLimit: 16,
      withinBudget: maxProgramSamplers < 16,
      programs: perProgram
    };
  }

  getDiagnostics() {
    const samplers = this.inspectActiveTextureSamplers();
    const drawCalls = this.renderer.info.render.calls;
    const baseline = Math.max(1, this._lastUnbatchedBaseline);
    return {
      drawCalls,
      unbatchedBaselineCalls: baseline,
      batchReductionFactor: Number((baseline / Math.max(1, drawCalls)).toFixed(1)),
      terrainInstances: this._lastTerrainCount,
      unitInstances: this._lastUnitCount,
      triangles: this.renderer.info.render.triangles,
      programsCount: (this.renderer.info.programs || []).length,
      activeFragmentSamplers: samplers.maxProgramSamplers,
      samplerContractLimit: 16,
      samplerBudgetOk: samplers.withinBudget,
      hardwareMaxTextureUnits: samplers.hardwareMaxFragmentSamplers,
      atlasEntries: this.atlas.entries.size
    };
  }

  dispose() {
    this.terrainMesh.geometry.dispose();
    this.terrainMaterial.dispose();
    this.unitMesh.geometry.dispose();
    this.unitMaterial.dispose();
    this.atlas.dispose();
    this.wearTex.dispose();
    this.renderer.dispose();
  }
}

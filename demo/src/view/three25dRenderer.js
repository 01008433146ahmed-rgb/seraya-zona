// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 4 + Phase 8 Three.js Instanced 2.5D HD Renderer
// Pure View Layer (STRICTLY outside src/core/):
//   - Single-atlas packed 2.5D HD terrain & 26 unit types (2048x2048 CanvasTexture)
//   - 1 instanced draw call for ALL terrain/props + 1 instanced draw call for ALL units
//   - Per-instance 10-bit `aDamageMask` vertex attribute (5 hardware subsystems x 2 bits:
//     hull, turret, engine, optics, tracks)
//   - Phase 8 upgrades:
//       * Directional pseudo-3D NW rim-light from silhouette alpha gradient
//       * Dynamic point-flash illumination (`uFlashLights[4]`) from nearby muzzle/impact bursts
//       * Sector-accurate procedural soot darkening + pulsing smolder embers
//       * Integrated deterministic `three.quarks` BatchedRenderer VFX (QuarksVfxManager)
//       * Integrated GPU Fog-of-War bilinear shader (GpuFogOfWarLayer) + hidden enemy masking
//   - STRICTLY < 16 fragment texture samplers per shader program (max 2/15!)
//   - Zero-leak dispose() verified across 10 full reload cycles (Phase 10 soak test)
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../vendor/three/three.module.min.js?v=49d87ed6eef8';
import { UNIT_TYPES, UNIT_LIST } from '../core/config.js?v=49d87ed6eef8';
import { getElevation } from '../core/state.js?v=49d87ed6eef8';
import { isoToScreen } from '../core/map.js?v=49d87ed6eef8';
import { hdAtlas } from './hdAssets.js?v=49d87ed6eef8';
import { damageTracker, NODE_INTACT, NODE_DAMAGED, NODE_DESTROYED } from './damageModel.js?v=49d87ed6eef8';
import { QuarksVfxManager } from './quarksVfx.js?v=49d87ed6eef8';
import { GpuFogOfWarLayer } from './fogOfWarGpu.js?v=49d87ed6eef8';

export const DAMAGE_BIT = Object.freeze({
  HULL: 0,    // bits 0..1 (корпус)
  TURRET: 2,  // bits 2..3 (башня)
  ENGINE: 4,  // bits 4..5 (двигатель)
  OPTICS: 6,  // bits 6..7 (оптика)
  TRACKS: 8   // bits 8..9 (ходовая)
});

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

export function computeUnitDamageMask(unit, tracker = damageTracker) {
  if (!unit) return 0;
  if (unit.hp <= 0) {
    return encodeDamageMask({ hull: 2, turret: 2, engine: 2, optics: 2, tracks: 2 });
  }
  const rec = tracker ? tracker.getRecord(unit) : null;
  const s = rec?.sectors || [NODE_INTACT, NODE_INTACT, NODE_INTACT, NODE_INTACT];
  const hpRatio = unit.hp / Math.max(1, unit.maxHp || 1);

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

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += grid[((y + dy + size) % size) * size + ((x + dx + size) % size)];
        }
      }
      const n1 = sum / 9;
      const n2 = grid[y * size + x];
      const idx = (y * size + x) * 4;
      data[idx] = Math.floor(n1 * 255);
      data[idx + 1] = Math.floor(n2 * 255);
      data[idx + 2] = Math.floor(Math.min(1, n1 * 0.6 + n2 * 0.4) * 255);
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
    if (this.cursorY + ph + pad > this.size) return null;

    const x = this.cursorX;
    const y = this.cursorY;
    this.ctx.drawImage(sprite.canvas, x, y);

    const entry = {
      key,
      u0: x / this.size,
      v0: 1 - (y + ph) / this.size,
      uW: pw / this.size,
      vH: ph / this.size,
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
    this.entries.clear();
  }
}

// ── Shaders (STRICTLY <= 2 fragment samplers per program!) ───────────────

const TERRAIN_VERT = /* glsl */ `
  attribute vec3 aWorldPos;
  attribute vec4 aSizeAnchor;
  attribute vec4 aUvRect;
  attribute vec2 aTileMeta;

  varying vec2 vAtlasUv;
  varying vec2 vTileMeta;
  varying vec2 vWorldXY;

  void main() {
    float lx = position.x * aSizeAnchor.x - aSizeAnchor.z;
    float ly = (1.0 - position.y) * aSizeAnchor.y - aSizeAnchor.w;
    vec3 world = vec3(aWorldPos.x + lx, -(aWorldPos.y + ly), aWorldPos.z);

    vAtlasUv = vec2(aUvRect.x + position.x * aUvRect.z, aUvRect.y + position.y * aUvRect.w);
    vTileMeta = aTileMeta;
    vWorldXY = vec2(aWorldPos.x + lx, aWorldPos.y + ly);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const TERRAIN_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uAtlas; // Sampler 1/15
  uniform float uFlir;
  uniform float uNightFactor;
  uniform vec4 uFlashLights[4]; // xy = screen-iso pos, z = radius, w = intensity

  varying vec2 vAtlasUv;
  varying vec2 vTileMeta;
  varying vec2 vWorldXY;

  void main() {
    vec4 col = texture2D(uAtlas, vAtlasUv);
    if (col.a < 0.04) discard;

    float elevBoost = 0.92 + vTileMeta.x * 0.06;
    col.rgb *= elevBoost * vTileMeta.y;

    // Night atmospheric blue-steel grade
    if (uNightFactor > 0.01 && uFlir < 0.5) {
      vec3 nightTint = col.rgb * vec3(0.46, 0.56, 0.78);
      col.rgb = mix(col.rgb, nightTint, uNightFactor);
    }

    // Dynamic ground splash lighting from nearby muzzle flashes & armor impacts
    vec3 flashAdd = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      float inten = uFlashLights[i].w;
      if (inten > 0.001) {
        float dist = length(vWorldXY - uFlashLights[i].xy);
        float att = clamp(1.0 - dist / max(1.0, uFlashLights[i].z), 0.0, 1.0);
        flashAdd += vec3(1.0, 0.56, 0.20) * (att * att * inten * 0.42);
      }
    }
    col.rgb += flashAdd;

    if (uFlir > 0.5) {
      float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
      col.rgb = mix(vec3(0.05, 0.08, 0.11), vec3(0.46, 0.54, 0.60), lum);
    }

    gl_FragColor = col;
  }
`;

const UNIT_VERT = /* glsl */ `
  attribute vec3 aWorldPos;
  attribute vec4 aSizeAnchor;
  attribute vec4 aUvRect;
  attribute float aDamageMask;
  attribute vec4 aUnitMeta;

  varying vec2 vLocalUv;
  varying vec2 vAtlasUv;
  varying float vDamageMask;
  varying vec4 vUnitMeta;
  varying vec2 vWorldXY;

  void main() {
    float lx = position.x * aSizeAnchor.x - aSizeAnchor.z;
    float ly = (1.0 - position.y) * aSizeAnchor.y - aSizeAnchor.w;
    vec3 world = vec3(aWorldPos.x + lx, -(aWorldPos.y + ly), aWorldPos.z);

    vLocalUv = position.xy;
    vAtlasUv = vec2(aUvRect.x + position.x * aUvRect.z, aUvRect.y + position.y * aUvRect.w);
    vDamageMask = aDamageMask;
    vUnitMeta = aUnitMeta;
    vWorldXY = vec2(aWorldPos.x + lx, aWorldPos.y + ly);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
  }
`;

const UNIT_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uAtlas;   // Sampler 1/15
  uniform sampler2D uWearTex; // Sampler 2/15 (strictly < 16 total!)
  uniform float uTime;
  uniform float uFlir;
  uniform float uNightFactor;
  uniform vec2 uTexelSize;
  uniform vec4 uFlashLights[4];

  varying vec2 vLocalUv;
  varying vec2 vAtlasUv;
  varying float vDamageMask;
  varying vec4 vUnitMeta;
  varying vec2 vWorldXY;

  float decodeNode(float mask, float shiftPow2) {
    return mod(floor((mask + 0.5) / shiftPow2), 4.0);
  }

  float zoneBlob(vec2 uv, vec2 center, vec2 radii) {
    vec2 d = (uv - center) / radii;
    return smoothstep(1.0, 0.25, dot(d, d));
  }

  void main() {
    vec4 base = texture2D(uAtlas, vAtlasUv);
    if (base.a < 0.05) discard;

    float sHull   = decodeNode(vDamageMask, 1.0);
    float sTurret = decodeNode(vDamageMask, 4.0);
    float sEngine = decodeNode(vDamageMask, 16.0);
    float sOptics = decodeNode(vDamageMask, 64.0);
    float sTracks = decodeNode(vDamageMask, 256.0);

    vec3 wear = texture2D(uWearTex, vLocalUv * 2.4 + vec2(vUnitMeta.w * 0.17, vUnitMeta.w * 0.31)).rgb;
    vec3 col = base.rgb;

    // Sample alpha neighborhood once for BOTH directional rim-light normal & damage contour
    float aL = texture2D(uAtlas, vAtlasUv + vec2(-uTexelSize.x, 0.0)).a;
    float aR = texture2D(uAtlas, vAtlasUv + vec2( uTexelSize.x, 0.0)).a;
    float aD = texture2D(uAtlas, vAtlasUv + vec2(0.0, -uTexelSize.y)).a;
    float aU = texture2D(uAtlas, vAtlasUv + vec2(0.0,  uTexelSize.y)).a;
    float silEdge = clamp(base.a - min(min(aL, aR), min(aD, aU)), 0.0, 1.0);

    // 1. Directional pseudo-3D NW silhouette rim-light (gives crisp volume to 2.5D sprites)
    vec2 grad = vec2(aL - aR, aD - aU);
    float gLen = length(grad);
    vec2 silNormal = gLen > 0.001 ? (grad / gLen) : vec2(0.0, 1.0);
    float nwRim = clamp(dot(silNormal, normalize(vec2(-0.72, 0.69))), 0.0, 1.0) * silEdge;
    vec3 keyRimColor = uNightFactor > 0.25 ? vec3(0.45, 0.72, 1.0) : vec3(0.95, 0.90, 0.78);
    if (uFlir < 0.5) {
      if (uNightFactor > 0.01) {
        col = mix(col, col * vec3(0.54, 0.64, 0.84), uNightFactor * 0.85);
      }
      col += keyRimColor * nwRim * (0.28 + uNightFactor * 0.24);
    }

    // 2. Dynamic point-light illumination from nearby muzzle flashes & armor hits
    for (int i = 0; i < 4; i++) {
      float inten = uFlashLights[i].w;
      if (inten > 0.001) {
        vec2 toLight = uFlashLights[i].xy - vWorldXY;
        float dist = length(toLight);
        float att = clamp(1.0 - dist / max(1.0, uFlashLights[i].z), 0.0, 1.0);
        float facing = gLen > 0.001 ? (0.45 + 0.55 * clamp(dot(silNormal, normalize(vec2(toLight.x, -toLight.y))), 0.0, 1.0)) : 0.6;
        col += vec3(1.0, 0.62, 0.22) * (att * att * inten * facing * 0.68);
      }
    }

    // 3. Sector-accurate procedural soot + pulsing smolder embers driven by aDamageMask
    float fx = vUnitMeta.x >= 0.0 ? vLocalUv.x : (1.0 - vLocalUv.x);
    vec2 fuv = vec2(fx, vLocalUv.y);
    float pulse = 0.65 + 0.35 * sin(uTime * 6.8 + vUnitMeta.w * 2.1);

    if (sHull > 0.5) {
      float z = zoneBlob(fuv, vec2(0.46, 0.44), vec2(0.24, 0.18));
      float sev = clamp(sHull * 0.5, 0.0, 1.0);
      col = mix(col, vec3(0.06, 0.05, 0.05), z * smoothstep(0.20, 0.76, wear.r + sev * 0.35) * 0.78);
      if (sHull > 1.5) {
        float rim = smoothstep(0.30, 0.54, z * wear.b) * (1.0 - smoothstep(0.56, 0.86, z));
        col += vec3(1.0, 0.38, 0.08) * rim * pulse * 1.15;
      }
    }

    if (sTurret > 0.5) {
      float z = zoneBlob(fuv, vec2(0.50, 0.62), vec2(0.20, 0.16));
      float sev = clamp(sTurret * 0.5, 0.0, 1.0);
      col = mix(col, vec3(0.08, 0.06, 0.05), z * wear.r * 0.76 * sev);
      float ember = smoothstep(0.42, 0.82, wear.g * z) * (sTurret > 1.5 ? 1.25 : 0.50);
      col += vec3(1.0, 0.45, 0.10) * ember * pulse;
    }

    if (sEngine > 0.5) {
      float z = zoneBlob(fuv, vec2(0.68, 0.52), vec2(0.19, 0.16));
      float sev = clamp(sEngine * 0.5, 0.0, 1.0);
      if (uFlir > 0.5) {
        col = mix(col, vec3(1.0, 0.99, 0.96), z * (0.62 + 0.38 * wear.b) * sev);
      } else {
        col = mix(col, vec3(0.04, 0.04, 0.05), z * 0.82 * sev);
        float fire = smoothstep(0.40, 0.84, wear.b * z) * sev;
        col += vec3(1.0, 0.30, 0.04) * fire * (0.72 + 0.28 * cos(uTime * 9.0 + vUnitMeta.w));
      }
    }

    if (sOptics > 0.5) {
      float z = zoneBlob(fuv, vec2(0.38, 0.66), vec2(0.12, 0.10));
      vec3 faultCol = sOptics > 1.5 ? vec3(0.96, 0.14, 0.24) : vec3(0.98, 0.76, 0.16);
      col = mix(col, faultCol, z * 0.68 * (0.6 + 0.4 * wear.g));
    }

    if (sTracks > 0.5) {
      float z = zoneBlob(fuv, vec2(0.50, 0.27), vec2(0.32, 0.13));
      float sev = clamp(sTracks * 0.5, 0.0, 1.0);
      col = mix(col, vec3(0.15, 0.10, 0.07), z * (0.55 + 0.35 * wear.r) * sev);
      if (sTracks > 1.5) {
        col += vec3(0.88, 0.42, 0.12) * z * smoothstep(0.62, 0.90, wear.g) * 0.60;
      }
    }

    // 4. Selection / critical damage perimeter rim highlight
    float totalNodes = sHull + sTurret + sEngine + sOptics + sTracks;
    if ((totalNodes > 0.5 || vUnitMeta.z > 0.5) && silEdge > 0.2) {
      vec3 rimColor = vUnitMeta.z > 0.5
        ? vec3(0.22, 0.84, 1.0)
        : (totalNodes >= 6.0 ? vec3(1.0, 0.22, 0.16) : vec3(0.98, 0.68, 0.14));
      col = mix(col, rimColor, silEdge * 0.82);
    }

    if (vUnitMeta.y <= 0.001) {
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l * 0.38), col * 0.45, 0.35);
    }

    gl_FragColor = vec4(col, base.a);
  }
`;

function createUnitQuadBaseGeometry() {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

export class Three25DRenderer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.width = options.width || canvas.width || 1280;
    this.height = options.height || canvas.height || 720;
    this.maxTerrainInstances = options.maxTerrainInstances || 1024;
    this.maxUnitInstances = options.maxUnitInstances || 384;
    this.enableVfx = options.enableVfx ?? false;
    this.enableFog = options.enableFog ?? false;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(this.width, this.height, false);
    this.renderer.setClearColor(0x090e14, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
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
    this.nightFactor = 0.0;
    this.simTime = 0;
    this._flashUniformArray = [
      new THREE.Vector4(0, 0, 1, 0),
      new THREE.Vector4(0, 0, 1, 0),
      new THREE.Vector4(0, 0, 1, 0),
      new THREE.Vector4(0, 0, 1, 0)
    ];

    this._packCoreAssets('clear');
    this._buildTerrainBatch();
    this._buildUnitBatch();

    this.fogLayer = this.enableFog ? new GpuFogOfWarLayer(this.scene, 16, 12) : null;
    this.vfx = this.enableVfx ? new QuarksVfxManager(this.scene, { seed: options.seed ?? 20261121 }) : null;

    this._lastUnbatchedBaseline = 0;
    this._lastTerrainCount = 0;
    this._lastUnitCount = 0;
    this._lastHiddenEnemies = 0;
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

    for (const def of UNIT_LIST) {
      const spType = def.spriteType || def.id;
      for (const fac of ['blue', 'red']) {
        const key = `u:${spType}:${fac}`;
        if (!this.atlas.get(key)) {
          this.atlas.pack(key, hdAtlas.getUnitSprite(spType, fac, false, false));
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
        uFlir: { value: 0.0 },
        uNightFactor: { value: 0.0 },
        uFlashLights: { value: this._flashUniformArray }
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
        uNightFactor: { value: 0.0 },
        uTexelSize: { value: new THREE.Vector2(1.5 / this.atlas.size, 1.5 / this.atlas.size) },
        uFlashLights: { value: this._flashUniformArray }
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
    if (this.fogLayer) this.fogLayer.setFlir(this.flirMode);
  }

  setNightFactor(factor) {
    this.nightFactor = Math.max(0, Math.min(1, Number(factor) || 0));
    this.terrainMaterial.uniforms.uNightFactor.value = this.nightFactor;
    this.unitMaterial.uniforms.uNightFactor.value = this.nightFactor;
  }

  setFogEnabled(on) {
    if (on && !this.fogLayer) {
      this.fogLayer = new GpuFogOfWarLayer(this.scene, 16, 12);
    }
    this.enableFog = Boolean(on);
    if (this.fogLayer) this.fogLayer.setEnabled(this.enableFog);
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

  syncFromState(state, { damageOverrides = null, maskHiddenEnemies = false } = {}) {
    const w = state.width || 16;
    const h = state.height || 12;

    if (this.fogLayer) {
      this.fogLayer.syncFromState(state);
    }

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

    const sortedUnits = [...(state.units || [])].sort((a, b) => {
      const da = (a.x + a.y) * 100 + a.x;
      const db = (b.x + b.y) * 100 + b.x;
      if (da !== db) return da - db;
      return (a.uid ?? 0) - (b.uid ?? 0);
    });

    let uIdx = 0;
    let totalScarLayersUnbatched = 0;
    let hiddenEnemies = 0;
    const engineSmokeUnits = [];

    for (const unit of sortedUnits) {
      if (uIdx >= this.maxUnitInstances) break;

      // Full masking of hidden enemy units outside active Fog-of-War LOS (`state.fog.player[y][x] !== 0`)
      if (maskHiddenEnemies && this.enableFog && unit.team !== 'player' && unit.hp > 0) {
        const fogGrid = state.fog?.player;
        const isShrouded = fogGrid ? (fogGrid[unit.y]?.[unit.x] !== 0) : false;
        if (isShrouded) {
          hiddenEnemies++;
          continue;
        }
      }

      const def = UNIT_TYPES[unit.typeId];
      const spType = def?.spriteType || unit.typeId;
      const fac = unit.faction === 'red' ? 'red' : 'blue';
      let entry = this.atlas.get(`u:${spType}:${fac}`);
      if (!entry) {
        entry = this.atlas.pack(`u:${spType}:${fac}`, hdAtlas.getUnitSprite(spType, fac, false, false)) || this.atlas.get('u:inf:blue');
      }
      if (!entry) continue;

      const elev = getElevation(state, unit.x, unit.y);
      const pos = isoToScreen(unit.x, unit.y, elev);
      const zOrder = (unit.x + unit.y) * 2 + 1.0 - 300;
      const dmgMask = damageOverrides && damageOverrides.has(unit.uid)
        ? damageOverrides.get(unit.uid)
        : computeUnitDamageMask(unit, damageTracker);

      const d = decodeDamageMask(dmgMask);
      const damagedNodes = (d.hull > 0) + (d.turret > 0) + (d.engine > 0) + (d.optics > 0) + (d.tracks > 0);
      totalScarLayersUnbatched += 1 + damagedNodes;

      if (d.engine > 0 && unit.hp > 0) {
        engineSmokeUnits.push({ uid: unit.uid, x: pos.x, y: pos.y, engineState: d.engine });
      }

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

    if (this.vfx) {
      this.vfx.syncEngineSmokeEmitters(engineSmokeUnits);
    }

    const uGeo = this.unitMesh.geometry;
    uGeo.instanceCount = uIdx;
    uGeo.attributes.aWorldPos.needsUpdate = true;
    uGeo.attributes.aSizeAnchor.needsUpdate = true;
    uGeo.attributes.aUvRect.needsUpdate = true;
    uGeo.attributes.aDamageMask.needsUpdate = true;
    uGeo.attributes.aUnitMeta.needsUpdate = true;
    this._lastUnitCount = uIdx;
    this._lastHiddenEnemies = hiddenEnemies;
    this._lastUnbatchedBaseline = tIdx + totalScarLayersUnbatched;
  }

  stepVfx(dt = 1 / 60) {
    if (!this.vfx) return;
    this.vfx.step(dt);
    // Sync top 4 active muzzle/impact flash lights into GPU shaders
    for (let i = 0; i < 4; i++) {
      const fl = this.vfx.activeFlashLights[i];
      if (fl) {
        const decay = Math.max(0, fl.remaining / Math.max(0.001, fl.duration));
        this._flashUniformArray[i].set(fl.x, fl.y, fl.radius, fl.intensity * decay);
      } else {
        this._flashUniformArray[i].set(0, 0, 1, 0);
      }
    }
  }

  render(fixedTimeSec = null) {
    if (fixedTimeSec !== null) this.simTime = fixedTimeSec;
    this.unitMaterial.uniforms.uTime.value = this.simTime;
    this.renderer.render(this.scene, this.camera);
  }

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
      hiddenEnemiesMasked: this._lastHiddenEnemies,
      activeVfxSystems: this.vfx ? this.vfx.getActiveSystemCount() : 0,
      triangles: this.renderer.info.render.triangles,
      programsCount: (this.renderer.info.programs || []).length,
      gpuGeometries: this.renderer.info.memory.geometries,
      gpuTextures: this.renderer.info.memory.textures,
      activeFragmentSamplers: samplers.maxProgramSamplers,
      samplerContractLimit: 16,
      samplerBudgetOk: samplers.withinBudget,
      hardwareMaxTextureUnits: samplers.hardwareMaxFragmentSamplers,
      atlasEntries: this.atlas.entries.size
    };
  }

  dispose() {
    if (this.vfx) {
      this.vfx.dispose();
      this.vfx = null;
    }
    if (this.fogLayer) {
      this.fogLayer.dispose();
      this.fogLayer = null;
    }
    if (this.terrainMesh.parent) this.terrainMesh.parent.remove(this.terrainMesh);
    if (this.unitMesh.parent) this.unitMesh.parent.remove(this.unitMesh);
    this.terrainMesh.geometry.dispose();
    this.terrainMaterial.dispose();
    this.unitMesh.geometry.dispose();
    this.unitMaterial.dispose();
    this.atlas.dispose();
    this.wearTex.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }
}

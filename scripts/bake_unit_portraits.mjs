#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Offline Deterministic 3D Studio Portrait Baker
// Renders 9 static 160x160 PNG portraits (4x supersampled 640x640 WebGL2 -> 160x160)
// directly from the real in-game 3D unit rigs (`src/view/engine3d/*`) under a
// Company of Heroes style 3-point studio lighting setup (key + cool fill + hard cold
// rim + warm ground bounce) over a dark-steel vignetted tactical backdrop.
//
// Usage:
//   node scripts/bake_unit_portraits.mjs [--contact-out <path>]
// ═══════════════════════════════════════════════════════════════════════════

import http from 'node:http';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');
const OUT_DIR = resolve(ROOT, 'assets/ui/portraits');

const require = createRequire(resolve(ROOT, 'package.json'));
const { chromium } = require('playwright');

const PORTRAIT_CLASSES = [
  'ass',
  'inf',
  'tnk',
  'apc',
  'mor',
  'fpv',
  'fpv_fiber',
  'ew',
  'supply_truck'
];

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary'
};

const STUDIO_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>GZ 3D Portrait Studio Baker</title></head>
<body style="margin:0;background:#0a0d11;overflow:hidden">
<canvas id="glcv" width="640" height="640"></canvas>
<script type="module">
import { getUnitRig3D, getUnitPalette3D } from './src/view/engine3d/unitCatalog3d.js';
import { MeshBuilder3D, VERTEX_FLOATS, shadeCol } from './src/view/engine3d/meshBuilder.js';
import { mat4Identity, mat4Perspective, mat4LookAt, mat4Mul, mat4TRS } from './src/view/engine3d/math3d.js';

const SS_SIZE = 640;   // 4x supersampled render resolution
const OUT_SIZE = 160;  // final 160x160 PNG portrait

const glCanvas = document.getElementById('glcv');
const gl = glCanvas.getContext('webgl2', {
  alpha: true,
  antialias: true,
  depth: true,
  premultipliedAlpha: false,
  preserveDrawingBuffer: true
});
if (!gl) throw new Error('WebGL2 context unavailable in headless studio baker');

const VS_SRC = \`#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec3 aCol;
layout(location = 3) in float aSpec;
layout(location = 4) in float aHeat;

uniform mat4 uViewProj;
out vec3 vWorldPos;
out vec3 vNorm;
out vec3 vCol;
out float vSpec;

void main() {
  vWorldPos = aPos;
  vNorm = normalize(aNorm);
  vCol = aCol;
  vSpec = aSpec;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
\`;

const FS_SRC = \`#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNorm;
in vec3 vCol;
in float vSpec;

uniform vec3 uEyePos;
uniform vec3 uKeyDir;
uniform vec3 uFillDir;
uniform vec3 uRimDir;
uniform float uAlbedoGain;
uniform float uRimStrength;
uniform float uExposure;

out vec4 fragColor;

vec3 acesFilm(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vNorm);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(uEyePos - vWorldPos);

  // Realistic dark-to-mid military olive/graphite/gunmetal albedo (preserving true hue & material separation!)
  vec3 baseLin = pow(max(vCol, vec3(0.004)), vec3(1.18)) * uAlbedoGain;

  // 1. Key light (front-upper warm-neutral directional studio key)
  vec3 Lkey = normalize(uKeyDir);
  float wrapKey = max((dot(N, Lkey) + 0.14) / 1.14, 0.0);
  vec3 Hkey = normalize(Lkey + V);
  float shininess = mix(18.0, 72.0, clamp(vSpec, 0.0, 1.0));
  float specKey = pow(max(dot(N, Hkey), 0.0), shininess) * (0.14 + 0.78 * vSpec);

  // 2. Cool slate fill light from opposite side (keeps shadow planes readable without washing out)
  vec3 Lfill = normalize(uFillDir);
  float ndlFill = max((dot(N, Lfill) + 0.20) / 1.20, 0.0);

  // 3. Hard cold steel-ice rim / backlight carving silhouette out of dark backdrop
  vec3 Lrim = normalize(uRimDir);
  float backRim = max(dot(N, Lrim), 0.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
  float topEdge = clamp(0.28 + 0.72 * max(N.y, 0.0), 0.0, 1.0);
  float rimTerm = (fresnel * (0.30 + 1.05 * backRim) + pow(backRim, 2.8) * 0.34) * uRimStrength * topEdge;
  vec3 Hrim = normalize(Lrim + V);
  float specRim = pow(max(dot(N, Hrim), 0.0), 32.0) * (0.20 + 0.65 * vSpec) * uRimStrength;

  // 4. Controlled dark studio ambient + subtle warm ground bounce (deep CoH shadows!)
  float hemi = N.y * 0.5 + 0.5;
  vec3 amb = mix(vec3(0.11, 0.09, 0.07), vec3(0.13, 0.17, 0.23), hemi);
  float groundBounce = max(-N.y, 0.0) * 0.24 + max(1.0 - clamp(vWorldPos.y * 1.5, 0.0, 1.0), 0.0) * max(0.25 - N.y, 0.0) * 0.20;

  float vertAo = mix(0.78, 1.05, clamp(vWorldPos.y * 1.4 + 0.12, 0.0, 1.0));

  vec3 keyCol = vec3(1.08, 1.01, 0.90) * 1.68;
  vec3 fillCol = vec3(0.46, 0.60, 0.80) * 0.42;
  vec3 rimCol = vec3(0.64, 0.84, 1.08);
  vec3 bounceCol = vec3(0.86, 0.56, 0.28);

  vec3 lit = baseLin * vertAo * (amb + wrapKey * keyCol + ndlFill * fillCol + groundBounce * bounceCol)
           + keyCol * specKey * 0.36
           + rimCol * (rimTerm * (vec3(0.24) + baseLin * 0.85) + specRim * 0.38);

  vec3 mapped = acesFilm(lit * uExposure);
  // Subtle S-curve contrast punch so armor facets, ERA blocks, wheels & helmets pop cleanly
  vec3 srgb = pow(mapped, vec3(1.0 / 2.15));
  srgb = clamp((srgb - 0.5) * 1.08 + 0.5, 0.0, 1.0);
  fragColor = vec4(srgb, 1.0);
}
\`;

function compileShader(type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error('Shader compile error: ' + gl.getShaderInfoLog(sh));
  }
  return sh;
}

const prog = gl.createProgram();
gl.attachShader(prog, compileShader(gl.VERTEX_SHADER, VS_SRC));
gl.attachShader(prog, compileShader(gl.FRAGMENT_SHADER, FS_SRC));
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
  throw new Error('Program link error: ' + gl.getProgramInfoLog(prog));
}

const uLoc = {
  uViewProj: gl.getUniformLocation(prog, 'uViewProj'),
  uEyePos: gl.getUniformLocation(prog, 'uEyePos'),
  uKeyDir: gl.getUniformLocation(prog, 'uKeyDir'),
  uFillDir: gl.getUniformLocation(prog, 'uFillDir'),
  uRimDir: gl.getUniformLocation(prog, 'uRimDir'),
  uAlbedoGain: gl.getUniformLocation(prog, 'uAlbedoGain'),
  uRimStrength: gl.getUniformLocation(prog, 'uRimStrength'),
  uExposure: gl.getUniformLocation(prog, 'uExposure')
};

const vao = gl.createVertexArray();
const vbo = gl.createBuffer();
gl.bindVertexArray(vao);
gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
const STRIDE = VERTEX_FLOATS * 4;
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0);
gl.enableVertexAttribArray(1);
gl.vertexAttribPointer(1, 3, gl.FLOAT, false, STRIDE, 12);
gl.enableVertexAttribArray(2);
gl.vertexAttribPointer(2, 3, gl.FLOAT, false, STRIDE, 24);
gl.enableVertexAttribArray(3);
gl.vertexAttribPointer(3, 1, gl.FLOAT, false, STRIDE, 36);
gl.enableVertexAttribArray(4);
gl.vertexAttribPointer(4, 1, gl.FLOAT, false, STRIDE, 40);

function transformVertexBuffer(outArr, verts, m, filterFn = null) {
  const m00 = m[0], m01 = m[1], m02 = m[2];
  const m10 = m[4], m11 = m[5], m12 = m[6];
  const m20 = m[8], m21 = m[9], m22 = m[10];
  const tx = m[12], ty = m[13], tz = m[14];

  for (let i = 0; i < verts.length; i += VERTEX_FLOATS * 3) {
    // Check triangle filter on all 3 vertices
    const triWorld = [];
    let skipTri = false;
    for (let v = 0; v < 3; v++) {
      const base = i + v * VERTEX_FLOATS;
      const lx = verts[base], ly = verts[base + 1], lz = verts[base + 2];
      const wx = m00 * lx + m10 * ly + m20 * lz + tx;
      const wy = m01 * lx + m11 * ly + m21 * lz + ty;
      const wz = m02 * lx + m12 * ly + m22 * lz + tz;
      const nx0 = verts[base + 3], ny0 = verts[base + 4], nz0 = verts[base + 5];
      let wnx = m00 * nx0 + m10 * ny0 + m20 * nz0;
      let wny = m01 * nx0 + m11 * ny0 + m21 * nz0;
      let wnz = m02 * nx0 + m12 * ny0 + m22 * nz0;
      const nl = Math.hypot(wnx, wny, wnz) || 1;
      wnx /= nl; wny /= nl; wnz /= nl;
      const r = verts[base + 6], g = verts[base + 7], b = verts[base + 8];
      const spec = verts[base + 9], heat = verts[base + 10];
      if (filterFn && !filterFn(wx, wy, wz, r, g, b, lx, ly, lz)) {
        skipTri = true;
      }
      triWorld.push(wx, wy, wz, wnx, wny, wnz, r, g, b, spec, heat);
    }
    if (!skipTri) {
      for (let k = 0; k < triWorld.length; k++) outArr.push(triWorld[k]);
    }
  }
}

function collectRigWorldVertices(rig, anim = {}, opts = {}) {
  const rootMat = mat4Identity(new Float32Array(16));
  const nodeMats = rig.computeNodeMatrices(rootMat, anim);
  const out = [];
  for (const node of rig.nodes) {
    if (!node.vertices || node.vertices.length === 0) continue;
    if (opts.includeNodes && !opts.includeNodes.has(node.name)) continue;
    if (opts.excludeNodes && opts.excludeNodes.has(node.name)) continue;
    let m = nodeMats.get(node.name);
    if (opts.nodeExtraTransforms && opts.nodeExtraTransforms[node.name]) {
      m = mat4Mul(m, opts.nodeExtraTransforms[node.name], new Float32Array(16));
    }
    const filterFn = opts.nodeFilter?.[node.name] || opts.globalFilter || null;
    transformVertexBuffer(out, node.vertices, m, filterFn);
  }
  return new Float32Array(out);
}

// Assemble world-space 3D geometry for each of the 9 allied classes strictly from engine3d builders/rigs
function buildStudioSubjectVertices(typeId) {
  const pal = getUnitPalette3D('blue');
  const dropGroundPatch = (wx, wy) => wy > 0.0095;

  if (typeId === 'ass') {
    // Close-up 3/4 stormtrooper in dark-graphite/slate tactical armor, Ops-Core olive helmet, SAPI plate carrier & readied assault rifle.
    // Full legs kept so thighs exit cleanly through the bottom frame edge (zero floating amputated torso!), while camera frames upper bust (y >= 0.21)!
    const darkPal = {
      ...pal,
      uniform: [0.16, 0.18, 0.19],
      helmet: [0.27, 0.31, 0.25]
    };
    const torsoMb = new MeshBuilder3D();
    torsoMb.addSoldierUpperBody3D(darkPal, {
      scale: 1.0,
      weapon: 'rifle',
      roleIdx: 0,
      assaultBackpack: true
    });
    const legLMb = new MeshBuilder3D();
    legLMb.addSoldierFullLeg3D(darkPal, { scale: 1.0, combatCrouch: true });
    const legRMb = new MeshBuilder3D();
    legRMb.addSoldierFullLeg3D(darkPal, { scale: 1.0, combatCrouch: true });

    const hipY = 0.212;
    const out = [];
    const mTorso = mat4TRS(0, hipY, 0, 0, -0.05, -0.18, 1, 1, 1);
    const mLegL = mat4TRS(-0.02, hipY, -0.048, 0, 0, 0.22, 1, 1, 1);
    const mLegR = mat4TRS(0.035, hipY, 0.048, 0, 0, -0.18, 1, 1, 1);
    transformVertexBuffer(out, torsoMb.build(), mTorso);
    transformVertexBuffer(out, legLMb.build(), mLegL);
    transformVertexBuffer(out, legRMb.build(), mLegR);
    return { verts: new Float32Array(out), fitFilter: (x, y) => y >= 0.268 };
  }

  if (typeId === 'inf') {
    // Opposite front-right 3/4 angle (-44 deg -> rifle/LMG points LEFT!), upright open patrol posture, warm olive-khaki field uniform!
    const infPal = {
      ...pal,
      uniform: [0.25, 0.32, 0.18],
      helmet: [0.21, 0.28, 0.16]
    };
    const torsoMb = new MeshBuilder3D();
    torsoMb.addSoldierUpperBody3D(infPal, {
      scale: 1.0,
      weapon: 'lmg',
      roleIdx: 2,
      assaultBackpack: false
    });
    const legLMb = new MeshBuilder3D();
    legLMb.addSoldierFullLeg3D(infPal, { scale: 1.0, combatCrouch: false });
    const legRMb = new MeshBuilder3D();
    legRMb.addSoldierFullLeg3D(infPal, { scale: 1.0, combatCrouch: false });

    const hipY = 0.278;
    const out = [];
    const mTorso = mat4TRS(0, hipY, 0, 0, 0.08, -0.03, 1, 1, 1);
    const mLegL = mat4TRS(-0.018, hipY, -0.044, 0, 0, 0.10, 1, 1, 1);
    const mLegR = mat4TRS(0.022, hipY, 0.044, 0, 0, -0.09, 1, 1, 1);
    transformVertexBuffer(out, torsoMb.build(), mTorso);
    transformVertexBuffer(out, legLMb.build(), mLegL);
    transformVertexBuffer(out, legRMb.build(), mLegR);
    return { verts: new Float32Array(out), fitFilter: (x, y) => y >= 0.305 };
  }

  if (typeId === 'tnk') {
    const rig = getUnitRig3D('tnk', 'blue');
    // Low heroic 3/4 front-left: sloped ERA front glacis + tracks fill width, long 125mm barrel points unmistakably RIGHT-UPWARD!
    const verts = collectRigWorldVertices(rig, {
      turretYaw: -0.04,
      barrelPitch: 0.26
    }, {
      globalFilter: dropGroundPatch
    });
    return { verts };
  }

  if (typeId === 'apc') {
    const rig = getUnitRig3D('apc', 'blue');
    // Camera at +44 deg (3/4 front-left): sharp boat nose + wave deflector on right, 8 wheels clearly visible, 30mm BPPU turret on top!
    const verts = collectRigWorldVertices(rig, {
      turretYaw: 0.10,
      barrelPitch: 0.09
    }, {
      excludeNodes: new Set(['whip_antenna']),
      globalFilter: dropGroundPatch
    });
    return { verts };
  }

  if (typeId === 'mor') {
    const rig = getUnitRig3D('mor', 'blue');
    // Strip ALL earthen foxhole berm triangles from 'hull' (keep kneeling gunner!) so 82mm tube, bipod, baseplate & 2-man crew sit cleanly on studio floor!
    const dropOuterBerm = (wx, wy, wz, r, g, b) => {
      const isEarthBerm = wy < 0.185 && r > 0.19 && g > 0.15 && b < 0.145 && (r - b) > 0.07;
      const isOuterIffStake = wx < -0.42 && wz < -0.28;
      return !isEarthBerm && !isOuterIffStake;
    };
    const verts = collectRigWorldVertices(rig, {}, {
      excludeNodes: new Set(['front_revetment', 'rear_revetment', 'aiming_stakes']),
      nodeFilter: { hull: dropOuterBerm }
    });
    return { verts };
  }

  if (typeId === 'fpv') {
    // High-detail FPV strike quadcopter from uavMeshes ('fpv_fiber' high-detail airframe minus aft fiber canister, with crisp cross-blade props!)
    const rig = getUnitRig3D('fpv', 'blue');
    const rawBody = collectRigWorldVertices(rig, { time: 0.0 }, {
      includeNodes: new Set(['drone_body'])
    });
    for (let i = 0; i < rawBody.length; i += VERTEX_FLOATS) {
      rawBody[i] -= 0.02;
      rawBody[i + 1] -= 0.96;
    }
    // Add crisp twin-blade propellers + subtle dark-steel hub rings at the 4 motor mounts (instead of opaque white dinner-plate discs!)
    const propsMb = new MeshBuilder3D();
    const armTips = [[0.115, 0.115], [-0.115, 0.115], [0.115, -0.115], [-0.115, -0.115]];
    const bladeAngles = [0.35, -0.45, -0.30, 0.52];
    for (let ai = 0; ai < armTips.length; ai++) {
      const [mx, mz] = armTips[ai];
      const ba = bladeAngles[ai];
      propsMb.addBox(mx, 0.027, mz, 0.142, 0.0028, 0.013, [0.30, 0.33, 0.38], { rotY: ba, spec: 0.65 });
      propsMb.addBox(mx, 0.027, mz, 0.013, 0.0028, 0.142, [0.24, 0.27, 0.31], { rotY: ba, spec: 0.55 });
      // Thin outer rotor sweep ring
      for (let s = 0; s < 12; s++) {
        const a0 = (s / 12) * Math.PI * 2;
        const a1 = ((s + 1) / 12) * Math.PI * 2;
        const p0 = [mx + Math.cos(a0) * 0.070, 0.026, mz + Math.sin(a0) * 0.070];
        const p1 = [mx + Math.cos(a1) * 0.070, 0.026, mz + Math.sin(a1) * 0.070];
        propsMb.addSmoothCapsule(p0, p1, 0.0018, 0.0018, 4, [0.26, 0.30, 0.36], { spec: 0.55 });
      }
      propsMb.addCylinder(mx, 0.029, mz, 0.008, 0.009, 0.010, 'y', 8, [0.46, 0.50, 0.56], { spec: 0.72 });
    }
    // Highlight copper warhead cone tip on underslung PG-7V
    propsMb.addCylinder(0.085, -0.026, 0, 0.004, 0.014, 0.045, 'x', 8, [0.56, 0.36, 0.20], { spec: 0.58 });

    const out = [];
    const mBank = mat4TRS(0, 0.20, 0, 0.20, 0.0, -0.22, 1, 1, 1);
    transformVertexBuffer(out, rawBody, mBank);
    transformVertexBuffer(out, propsMb.build(), mBank);
    return { verts: new Float32Array(out) };
  }

  if (typeId === 'fpv_fiber') {
    // Distinct opposite 3/4 angle showing Fiber-Optic quadcopter + prominent wound fiber-optic spool drum + bright optical filament glint!
    const rig = getUnitRig3D('fpv_fiber', 'blue');
    const rawBody = collectRigWorldVertices(rig, { time: 0.0 }, {
      includeNodes: new Set(['drone_body'])
    });
    const cleanBody = [];
    for (let i = 0; i < rawBody.length; i += VERTEX_FLOATS * 3) {
      // Remove the long downward map tether capsules (below local y - 0.96 < -0.06) so we render the framed spool-to-canister thread
      let drop = false;
      for (let v = 0; v < 3; v++) {
        const idx = i + v * VERTEX_FLOATS;
        rawBody[idx] -= 0.02;
        rawBody[idx + 1] -= 0.96;
        if (rawBody[idx + 1] < -0.06) drop = true;
      }
      if (!drop) {
        for (let k = 0; k < VERTEX_FLOATS * 3; k++) cleanBody.push(rawBody[i + k]);
      }
    }
    const propsMb = new MeshBuilder3D();
    const armTips = [[0.115, 0.115], [-0.115, 0.115], [0.115, -0.115], [-0.115, -0.115]];
    const bladeAngles = [0.22, -0.55, 0.48, -0.18];
    for (let ai = 0; ai < armTips.length; ai++) {
      const [mx, mz] = armTips[ai];
      const ba = bladeAngles[ai];
      propsMb.addBox(mx, 0.027, mz, 0.138, 0.0028, 0.012, [0.30, 0.33, 0.38], { rotY: ba, spec: 0.65 });
      propsMb.addBox(mx, 0.027, mz, 0.012, 0.0028, 0.138, [0.24, 0.27, 0.31], { rotY: ba, spec: 0.55 });
      for (let s = 0; s < 12; s++) {
        const a0 = (s / 12) * Math.PI * 2;
        const a1 = ((s + 1) / 12) * Math.PI * 2;
        propsMb.addSmoothCapsule(
          [mx + Math.cos(a0) * 0.068, 0.026, mz + Math.sin(a0) * 0.068],
          [mx + Math.cos(a1) * 0.068, 0.026, mz + Math.sin(a1) * 0.068],
          0.0018, 0.0018, 4, [0.26, 0.30, 0.36], { spec: 0.55 }
        );
      }
      propsMb.addCylinder(mx, 0.029, mz, 0.008, 0.009, 0.010, 'y', 8, [0.46, 0.50, 0.56], { spec: 0.72 });
    }

    const out = [];
    const mDrone = mat4TRS(0.04, 0.27, -0.02, -0.14, 0.0, -0.12, 1, 1, 1);
    transformVertexBuffer(out, new Float32Array(cleanBody), mDrone);
    transformVertexBuffer(out, propsMb.build(), mDrone);

    // Prominent 3D cylindrical fiber-optic spool rack in foreground + sweeping bright specular optical thread curving into aft canister
    const spoolMb = new MeshBuilder3D();
    spoolMb.addBox(-0.15, 0.055, 0.11, 0.12, 0.018, 0.12, [0.14, 0.16, 0.19], { spec: 0.42 });
    spoolMb.addBox(-0.15, 0.118, 0.052, 0.018, 0.12, 0.016, [0.24, 0.27, 0.31], { spec: 0.52 });
    spoolMb.addBox(-0.15, 0.118, 0.168, 0.018, 0.12, 0.016, [0.24, 0.27, 0.31], { spec: 0.52 });
    const spoolProf = [
      [-0.048, 0.060, [0.22, 0.25, 0.29]],
      [-0.040, 0.050, [0.64, 0.74, 0.86]],
      [ 0.040, 0.050, [0.70, 0.80, 0.92]],
      [ 0.048, 0.060, [0.22, 0.25, 0.29]]
    ];
    spoolMb.addLathe(-0.15, 0.126, 0.11, spoolProf, 'x', 16, [0.68, 0.78, 0.90], { rotY: Math.PI * 0.5, spec: 0.88 });
    // Sleek metallic aft payout canister on drone tail + sweeping bright glinting optical filament arc!
    spoolMb.addCylinder(-0.048, 0.280, -0.02, 0.024, 0.026, 0.096, 'x', 10, [0.42, 0.49, 0.56], { rotZ: -0.12, spec: 0.72 });
    const pts = [
      [-0.145, 0.172, 0.112],
      [-0.175, 0.205, 0.135],
      [-0.162, 0.242, 0.095],
      [-0.122, 0.268, 0.035],
      [-0.092, 0.278, -0.020]
    ];
    for (let s = 0; s < pts.length - 1; s++) {
      spoolMb.addSmoothCapsule(pts[s], pts[s + 1], 0.0046, 0.0042, 6, [0.94, 0.98, 1.0], { spec: 0.98 });
    }
    transformVertexBuffer(out, spoolMb.build(), mat4Identity(new Float32Array(16)));
    return { verts: new Float32Array(out) };
  }

  if (typeId === 'ew') {
    const rig = getUnitRig3D('ew', 'blue');
    const verts = collectRigWorldVertices(rig, { radarAngle: 0.36 });
    return { verts };
  }

  if (typeId === 'supply_truck') {
    const rig = getUnitRig3D('supply_truck', 'blue');
    const stripCrossStencil = (wx, wy, wz, r, g, b) => {
      if (wy < 0.0095) return false;
      const isBlueCross = b > 0.45 && b > r * 1.65;
      const isWhiteCrossBacker = r > 0.48 && g > 0.48 && b > 0.38 && (Math.abs(wz) > 0.365 || wy > 0.86);
      return !isBlueCross && !isWhiteCrossBacker;
    };
    const verts = collectRigWorldVertices(rig, {}, { globalFilter: stripCrossStencil });
    return { verts };
  }

  throw new Error('Unknown portrait class: ' + typeId);
}

// Per-unit studio camera & 3-point lighting presets (remember +X is FRONT nose/face: az in (-90, +90) views FRONT!)
const STUDIO_PRESETS = {
  ass: {
    azDeg: 35,
    elDeg: 7,
    fovDeg: 25,
    fill: 0.88,
    yBias: -0.04,
    albedoGain: 1.30,
    rimStrength: 1.48,
    exposure: 1.07,
    keyOffsetDeg: -42,
    bgAccent: [44, 58, 74]
  },
  inf: {
    // Front-right 3/4 (-44 deg -> faces & points weapon LEFT!), upright open patrol stance, rich field olive-green!
    azDeg: -44,
    elDeg: 10,
    fovDeg: 25,
    fill: 0.88,
    yBias: -0.03,
    albedoGain: 1.18,
    rimStrength: 1.40,
    exposure: 1.06,
    keyOffsetDeg: 44,
    bgAccent: [42, 58, 46]
  },
  tnk: {
    // Low heroic 3/4 front-left (+42 deg, el 7 deg): sloped ERA glacis + tracks fill width, long 125mm barrel points RIGHT-UPWARD!
    azDeg: 42,
    elDeg: 7,
    fovDeg: 25,
    fill: 0.90,
    yBias: -0.02,
    albedoGain: 1.72,
    rimStrength: 1.54,
    exposure: 1.10,
    keyOffsetDeg: -42,
    bgAccent: [44, 56, 70]
  },
  apc: {
    // 3/4 front-left (+45 deg): sharp pointed boat-nose glacis, 8 deep-tread wheels & 30mm BPPU turret!
    azDeg: 45,
    elDeg: 17,
    fovDeg: 26,
    fill: 0.89,
    yBias: -0.01,
    albedoGain: 1.05,
    rimStrength: 1.35,
    exposure: 1.05,
    keyOffsetDeg: -42,
    bgAccent: [40, 56, 66]
  },
  mor: {
    // Tight 3/4 on 65-deg 82mm mortar barrel, A-frame steel bipod, heavy baseplate & crouching crew!
    azDeg: 42,
    elDeg: 20,
    fovDeg: 26,
    fill: 0.87,
    yBias: 0.0,
    albedoGain: 1.18,
    rimStrength: 1.38,
    exposure: 1.06,
    keyOffsetDeg: -42,
    bgAccent: [46, 54, 66]
  },
  fpv: {
    // Elevated 3/4 front-left (+38 deg) on banked strike quadcopter: 4 propellers, carbon X-frame & underslung PG-7V warhead!
    azDeg: 38,
    elDeg: 28,
    fovDeg: 26,
    fill: 0.86,
    yBias: 0.0,
    albedoGain: 1.48,
    rimStrength: 1.55,
    exposure: 1.08,
    keyOffsetDeg: -44,
    bgAccent: [42, 58, 74]
  },
  fpv_fiber: {
    // Distinct opposite 3/4 (-48 deg) clearly showcasing cylindrical fiber-optic spool drum + gleaming filament thread!
    azDeg: -48,
    elDeg: 23,
    fovDeg: 26,
    fill: 0.87,
    yBias: 0.0,
    albedoGain: 1.32,
    rimStrength: 1.48,
    exposure: 1.06,
    keyOffsetDeg: 42,
    bgAccent: [40, 62, 78]
  },
  ew: {
    // 3/4 view of EW tripod mast, illuminated concave parabolic dish + feed horn, sector antenna & field generator/cases!
    azDeg: 38,
    elDeg: 18,
    fovDeg: 26,
    fill: 0.87,
    yBias: 0.0,
    albedoGain: 1.04,
    rimStrength: 1.40,
    exposure: 1.04,
    keyOffsetDeg: -40,
    bgAccent: [46, 52, 72]
  },
  supply_truck: {
    // 3/4 front-left (+42 deg) of 6x6 Ural military cargo truck: cab, windshield, headlights, 6 wheels & ribbed olive canvas canopy!
    azDeg: 42,
    elDeg: 18,
    fovDeg: 26,
    fill: 0.89,
    yBias: -0.01,
    albedoGain: 0.98,
    rimStrength: 1.32,
    exposure: 1.04,
    keyOffsetDeg: -42,
    bgAccent: [46, 56, 60]
  }
};

// Analytically fit camera target & distance so subject fills exact target fraction of square frame!
function fitStudioCamera(verts, azDeg, elDeg, fovDeg, targetFill, yBias = 0, fitFilter = null) {
  const az = (azDeg * Math.PI) / 180;
  const el = (elDeg * Math.PI) / 180;
  // Unit vector from target toward camera eye
  const dirX = Math.cos(el) * Math.cos(az);
  const dirY = Math.sin(el);
  const dirZ = Math.cos(el) * Math.sin(az);

  // Orthonormal camera basis (right, up, forward=-dir)
  let rx = -dirZ, ry = 0, rz = dirX;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; rz /= rl;
  const ux = dirY * rz - dirZ * ry;
  const uy = dirZ * rx - dirX * rz;
  const uz = dirX * ry - dirY * rx;

  // Initial centroid / orthographic bounds in camera plane
  let minU = Infinity, maxU = -Infinity;
  let minV = Infinity, maxV = -Infinity;
  let minW = Infinity, maxW = -Infinity;
  let minYWorld = Infinity;
  for (let i = 0; i < verts.length; i += VERTEX_FLOATS) {
    const px = verts[i], py = verts[i + 1], pz = verts[i + 2];
    if (fitFilter && !fitFilter(px, py, pz)) continue;
    if (py < minYWorld) minYWorld = py;
    const u = px * rx + py * ry + pz * rz;
    const v = px * ux + py * uy + pz * uz;
    const w = px * dirX + py * dirY + pz * dirZ;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    if (w < minW) minW = w;
    if (w > maxW) maxW = w;
  }

  const cU = 0.5 * (minU + maxU);
  const cV = 0.5 * (minV + maxV) + yBias;
  const cW = 0.5 * (minW + maxW);

  let targetX = cU * rx + cV * ux + cW * dirX;
  let targetY = cU * ry + cV * uy + cW * dirY;
  let targetZ = cU * rz + cV * uz + cW * dirZ;

  const tanHalf = Math.tan((fovDeg * 0.5 * Math.PI) / 180);
  // Solve exact perspective distance so every vertex fits inside [-targetFill, +targetFill] NDC
  let reqDist = 0.4;
  for (let i = 0; i < verts.length; i += VERTEX_FLOATS) {
    if (fitFilter && !fitFilter(verts[i], verts[i + 1], verts[i + 2])) continue;
    const dx = verts[i] - targetX;
    const dy = verts[i + 1] - targetY;
    const dz = verts[i + 2] - targetZ;
    const u = Math.abs(dx * rx + dy * ry + dz * rz);
    const v = Math.abs(dx * ux + dy * uy + dz * uz);
    const w = dx * dirX + dy * dirY + dz * dirZ;
    const dNeed = w + Math.max(u, v) / (tanHalf * targetFill);
    if (dNeed > reqDist) reqDist = dNeed;
  }

  // Refine horizontal/vertical screen centering under true perspective projection (2 iterations)
  for (let iter = 0; iter < 2; iter++) {
    const eyeX = targetX + dirX * reqDist;
    const eyeY = targetY + dirY * reqDist;
    const eyeZ = targetZ + dirZ * reqDist;
    let ndcMinX = Infinity, ndcMaxX = -Infinity;
    let ndcMinY = Infinity, ndcMaxY = -Infinity;
    for (let i = 0; i < verts.length; i += VERTEX_FLOATS) {
      if (fitFilter && !fitFilter(verts[i], verts[i + 1], verts[i + 2])) continue;
      const dx = verts[i] - eyeX;
      const dy = verts[i + 1] - eyeY;
      const dz = verts[i + 2] - eyeZ;
      const zCam = -(dx * dirX + dy * dirY + dz * dirZ);
      if (zCam <= 0.02) continue;
      const nx = (dx * rx + dy * ry + dz * rz) / (zCam * tanHalf);
      const ny = (dx * ux + dy * uy + dz * uz) / (zCam * tanHalf);
      if (nx < ndcMinX) ndcMinX = nx;
      if (nx > ndcMaxX) ndcMaxX = nx;
      if (ny < ndcMinY) ndcMinY = ny;
      if (ny > ndcMaxY) ndcMaxY = ny;
    }
    const midX = 0.5 * (ndcMinX + ndcMaxX);
    const midY = 0.5 * (ndcMinY + ndcMaxY);
    const shiftU = midX * reqDist * tanHalf;
    const shiftV = (midY - yBias * 0.4) * reqDist * tanHalf;
    targetX += shiftU * rx + shiftV * ux;
    targetY += shiftU * ry + shiftV * uy;
    targetZ += shiftU * rz + shiftV * uz;
    const span = Math.max(ndcMaxX - ndcMinX, ndcMaxY - ndcMinY) * 0.5;
    if (span > 1e-4) {
      reqDist *= (span / targetFill);
    }
  }

  return {
    eye: [targetX + dirX * reqDist, targetY + dirY * reqDist, targetZ + dirZ * reqDist],
    target: [targetX, targetY, targetZ],
    dist: reqDist,
    minYWorld
  };
}

// Downsample 640x640 RGBA -> 160x160 onto CoH dark-steel vignetted studio backdrop + crisp unsharp mask
function compositePortrait160(glPixels, preset) {
  // 1. Paint 160x160 CoH dark-steel gradient + vignette + grounded lower studio deck reflection
  const bgCv = document.createElement('canvas');
  bgCv.width = OUT_SIZE;
  bgCv.height = OUT_SIZE;
  const ctx = bgCv.getContext('2d');

  // Base vertical dark gunmetal-slate studio gradient
  const vGrad = ctx.createLinearGradient(0, 0, 0, OUT_SIZE);
  vGrad.addColorStop(0.00, '#12171e');
  vGrad.addColorStop(0.56, '#1b232d');
  vGrad.addColorStop(0.76, '#202832');
  vGrad.addColorStop(0.84, '#151a21');
  vGrad.addColorStop(1.00, '#0c0f14');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, OUT_SIZE, OUT_SIZE);

  // Subtle volumetric studio spotlight halo behind unit silhouette
  const [ar, ag, ab] = preset.bgAccent || [46, 58, 72];
  const halo = ctx.createRadialGradient(OUT_SIZE * 0.50, OUT_SIZE * 0.46, 6, OUT_SIZE * 0.50, OUT_SIZE * 0.48, OUT_SIZE * 0.62);
  halo.addColorStop(0.0, \`rgba(\${ar + 16}, \${ag + 18}, \${ab + 22}, 0.52)\`);
  halo.addColorStop(0.55, \`rgba(\${ar}, \${ag}, \${ab}, 0.22)\`);
  halo.addColorStop(1.0, 'rgba(10, 13, 17, 0.0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, OUT_SIZE, OUT_SIZE);

  // Soft studio ground horizon line & contact shadow pad at bottom 22%
  const floorShadow = ctx.createRadialGradient(OUT_SIZE * 0.50, OUT_SIZE * 0.83, 4, OUT_SIZE * 0.50, OUT_SIZE * 0.83, OUT_SIZE * 0.46);
  floorShadow.addColorStop(0.0, 'rgba(4, 6, 8, 0.62)');
  floorShadow.addColorStop(0.65, 'rgba(6, 8, 11, 0.28)');
  floorShadow.addColorStop(1.0, 'rgba(6, 8, 11, 0.0)');
  ctx.fillStyle = floorShadow;
  ctx.fillRect(0, OUT_SIZE * 0.58, OUT_SIZE, OUT_SIZE * 0.42);

  const bgImg = ctx.getImageData(0, 0, OUT_SIZE, OUT_SIZE);
  const bg = bgImg.data;

  // 2. Box-filter 4x4 supersampled WebGL2 buffer (flipping WebGL Y) + composite with premultiplied edge AA
  const fgR = new Float32Array(OUT_SIZE * OUT_SIZE);
  const fgG = new Float32Array(OUT_SIZE * OUT_SIZE);
  const fgB = new Float32Array(OUT_SIZE * OUT_SIZE);
  const fgA = new Float32Array(OUT_SIZE * OUT_SIZE);

  let nonEmptyPixels = 0;
  let minPxX = OUT_SIZE, maxPxX = 0, minPxY = OUT_SIZE, maxPxY = 0;

  for (let y = 0; y < OUT_SIZE; y++) {
    for (let x = 0; x < OUT_SIZE; x++) {
      let sr = 0, sg = 0, sb = 0, sa = 0;
      for (let dy = 0; dy < 4; dy++) {
        const srcY = SS_SIZE - 1 - (y * 4 + dy);
        for (let dx = 0; dx < 4; dx++) {
          const srcX = x * 4 + dx;
          const idx = (srcY * SS_SIZE + srcX) * 4;
          const a = glPixels[idx + 3] / 255;
          sr += glPixels[idx] * a;
          sg += glPixels[idx + 1] * a;
          sb += glPixels[idx + 2] * a;
          sa += a;
        }
      }
      const alpha = sa / 16;
      const oIdx = y * OUT_SIZE + x;
      fgA[oIdx] = alpha;
      if (sa > 1e-4) {
        fgR[oIdx] = sr / sa;
        fgG[oIdx] = sg / sa;
        fgB[oIdx] = sb / sa;
      }
      if (alpha > 0.15) {
        nonEmptyPixels++;
        if (x < minPxX) minPxX = x;
        if (x > maxPxX) maxPxX = x;
        if (y < minPxY) minPxY = y;
        if (y > maxPxY) maxPxY = y;
      }
    }
  }

  // Soft drop/contact shadow directly behind & slightly below silhouette for crisp CoH depth separation
  const compR = new Float32Array(OUT_SIZE * OUT_SIZE);
  const compG = new Float32Array(OUT_SIZE * OUT_SIZE);
  const compB = new Float32Array(OUT_SIZE * OUT_SIZE);

  for (let y = 0; y < OUT_SIZE; y++) {
    for (let x = 0; x < OUT_SIZE; x++) {
      const idx = y * OUT_SIZE + x;
      let sh = 0;
      let shCnt = 0;
      for (let sy = -3; sy <= 1; sy += 2) {
        for (let sx = -2; sx <= 2; sx += 2) {
          const ny = Math.min(OUT_SIZE - 1, Math.max(0, y + sy));
          const nx = Math.min(OUT_SIZE - 1, Math.max(0, x + sx));
          sh += fgA[ny * OUT_SIZE + nx];
          shCnt++;
        }
      }
      const shadowMul = 1.0 - 0.36 * (sh / shCnt);
      const bIdx = idx * 4;
      const br = bg[bIdx] * shadowMul;
      const bgc = bg[bIdx + 1] * shadowMul;
      const bb = bg[bIdx + 2] * shadowMul;

      const a = fgA[idx];
      compR[idx] = br * (1 - a) + fgR[idx] * a;
      compG[idx] = bgc * (1 - a) + fgG[idx] * a;
      compB[idx] = bb * (1 - a) + fgB[idx] * a;
    }
  }

  // 3. Subtle crisp unsharp mask (amount = 0.34) + corner vignette so 48-62px HUD thumbnails stay razor-sharp
  const outImg = ctx.createImageData(OUT_SIZE, OUT_SIZE);
  const out = outImg.data;
  let lumaSum = 0;
  let lumaSqSum = 0;
  let fgLumaSum = 0;
  let fgCount = 0;

  for (let y = 0; y < OUT_SIZE; y++) {
    const vy = (y / (OUT_SIZE - 1)) * 2 - 1;
    for (let x = 0; x < OUT_SIZE; x++) {
      const vx = (x / (OUT_SIZE - 1)) * 2 - 1;
      const idx = y * OUT_SIZE + x;

      const xm = Math.max(0, x - 1), xp = Math.min(OUT_SIZE - 1, x + 1);
      const ym = Math.max(0, y - 1), yp = Math.min(OUT_SIZE - 1, y + 1);
      const blurR = (compR[y * OUT_SIZE + xm] + compR[y * OUT_SIZE + xp] + compR[ym * OUT_SIZE + x] + compR[yp * OUT_SIZE + x]) * 0.25;
      const blurG = (compG[y * OUT_SIZE + xm] + compG[y * OUT_SIZE + xp] + compG[ym * OUT_SIZE + x] + compG[yp * OUT_SIZE + x]) * 0.25;
      const blurB = (compB[y * OUT_SIZE + xm] + compB[y * OUT_SIZE + xp] + compB[ym * OUT_SIZE + x] + compB[yp * OUT_SIZE + x]) * 0.25;

      const sharpAmt = 0.36 * fgA[idx];
      let r = compR[idx] + (compR[idx] - blurR) * sharpAmt;
      let g = compG[idx] + (compG[idx] - blurG) * sharpAmt;
      let b = compB[idx] + (compB[idx] - blurB) * sharpAmt;

      // Corner dark vignette (attenuated on foreground subject so barrel tips stay bright!)
      const r2 = vx * vx + vy * vy;
      const vig = 1.0 - (0.30 * (1.0 - 0.65 * fgA[idx])) * Math.pow(Math.min(1.4, r2 * 0.62), 1.45);
      r = Math.max(0, Math.min(255, Math.round(r * vig)));
      g = Math.max(0, Math.min(255, Math.round(g * vig)));
      b = Math.max(0, Math.min(255, Math.round(b * vig)));

      const o4 = idx * 4;
      out[o4] = r;
      out[o4 + 1] = g;
      out[o4 + 2] = b;
      out[o4 + 3] = 255;

      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lumaSum += lum;
      lumaSqSum += lum * lum;
      if (fgA[idx] > 0.5) {
        fgLumaSum += lum;
        fgCount++;
      }
    }
  }

  ctx.putImageData(outImg, 0, 0);
  const nTot = OUT_SIZE * OUT_SIZE;
  const meanLuma = lumaSum / nTot;
  const stdLuma = Math.sqrt(Math.max(0, lumaSqSum / nTot - meanLuma * meanLuma));
  const fgMeanLuma = fgCount > 0 ? fgLumaSum / fgCount : 0;
  const bboxW = maxPxX >= minPxX ? (maxPxX - minPxX + 1) : 0;
  const bboxH = maxPxY >= minPxY ? (maxPxY - minPxY + 1) : 0;

  return {
    canvas: bgCv,
    dataUrl: bgCv.toDataURL('image/png'),
    stats: {
      width: OUT_SIZE,
      height: OUT_SIZE,
      fgCoveragePct: +((nonEmptyPixels / nTot) * 100).toFixed(1),
      fillWidthPct: +((bboxW / OUT_SIZE) * 100).toFixed(1),
      fillHeightPct: +((bboxH / OUT_SIZE) * 100).toFixed(1),
      meanLuma: +meanLuma.toFixed(1),
      fgMeanLuma: +fgMeanLuma.toFixed(1),
      stdLuma: +stdLuma.toFixed(1)
    }
  };
}

window.__bakeAllPortraits = async (classList) => {
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.CULL_FACE);

  const proj = mat4Perspective((27 * Math.PI) / 180, 1.0, 0.05, 40.0);
  const view = new Float32Array(16);
  const vp = new Float32Array(16);
  const glPixels = new Uint8Array(SS_SIZE * SS_SIZE * 4);

  const results = [];
  const canvases = [];

  for (const typeId of classList) {
    const preset = STUDIO_PRESETS[typeId];
    const subj = buildStudioSubjectVertices(typeId);
    const verts = subj.verts;
    const fitFilter = subj.fitFilter || null;
    const triCount = Math.round(verts.length / (VERTEX_FLOATS * 3));
    if (triCount < 20) {
      throw new Error(\`Rig \${typeId} produced too few triangles: \${triCount}\`);
    }

    const cam = fitStudioCamera(verts, preset.azDeg, preset.elDeg, preset.fovDeg, preset.fill, preset.yBias || 0, fitFilter);
    mat4Perspective((preset.fovDeg * Math.PI) / 180, 1.0, 0.04, 40.0, proj);
    mat4LookAt(cam.eye, cam.target, [0, 1, 0], view);
    mat4Mul(proj, view, vp);

    // Compute camera-relative 3-point light directions so key, fill & rim always hit the 3/4 angles cleanly!
    const azRad = (preset.azDeg * Math.PI) / 180;
    const keyAz = azRad + ((preset.keyOffsetDeg ?? -38) * Math.PI) / 180;
    const fillAz = azRad - ((preset.keyOffsetDeg ?? -38) * 1.35 * Math.PI) / 180;
    const rimAz = azRad + Math.PI + ((preset.keyOffsetDeg ?? -38) * 0.35 * Math.PI) / 180;

    const keyDir = [Math.cos(0.68) * Math.cos(keyAz), Math.sin(0.68), Math.cos(0.68) * Math.sin(keyAz)];
    const fillDir = [Math.cos(0.32) * Math.cos(fillAz), Math.sin(0.32), Math.cos(0.32) * Math.sin(fillAz)];
    const rimDir = [Math.cos(0.52) * Math.cos(rimAz), Math.sin(0.52), Math.cos(0.52) * Math.sin(rimAz)];

    gl.viewport(0, 0, SS_SIZE, SS_SIZE);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(prog);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);

    gl.uniformMatrix4fv(uLoc.uViewProj, false, vp);
    gl.uniform3fv(uLoc.uEyePos, cam.eye);
    gl.uniform3fv(uLoc.uKeyDir, keyDir);
    gl.uniform3fv(uLoc.uFillDir, fillDir);
    gl.uniform3fv(uLoc.uRimDir, rimDir);
    gl.uniform1f(uLoc.uAlbedoGain, preset.albedoGain);
    gl.uniform1f(uLoc.uRimStrength, preset.rimStrength);
    gl.uniform1f(uLoc.uExposure, preset.exposure);

    gl.drawArrays(gl.TRIANGLES, 0, verts.length / VERTEX_FLOATS);
    gl.finish();
    gl.readPixels(0, 0, SS_SIZE, SS_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, glPixels);

    const comp = compositePortrait160(glPixels, preset);
    canvases.push({ typeId, canvas: comp.canvas, stats: comp.stats });
    results.push({
      typeId,
      triCount,
      dataUrl: comp.dataUrl,
      stats: comp.stats
    });
  }

  // Build contact sheet: Row 1 = 9 x 160x160 full portraits, Row 2 = 1080p (58x62) & 720p (48x52) actual HUD scale check!
  const pad = 12;
  const colW = OUT_SIZE + pad;
  const sheetW = pad + canvases.length * colW;
  const sheetH = 330;
  const sheetCv = document.createElement('canvas');
  sheetCv.width = sheetW;
  sheetCv.height = sheetH;
  const sctx = sheetCv.getContext('2d');
  sctx.fillStyle = '#0b0e13';
  sctx.fillRect(0, 0, sheetW, sheetH);

  sctx.font = 'bold 12px Segoe UI, sans-serif';
  sctx.textAlign = 'center';

  for (let i = 0; i < canvases.length; i++) {
    const { typeId, canvas, stats } = canvases[i];
    const x0 = pad + i * colW;
    const y0 = 28;
    sctx.fillStyle = '#e5b85c';
    sctx.fillText(typeId.toUpperCase(), x0 + OUT_SIZE * 0.5, 19);

    sctx.drawImage(canvas, x0, y0, OUT_SIZE, OUT_SIZE);
    sctx.strokeStyle = i === 0 ? '#F0B43C' : 'rgba(154,166,182,0.42)';
    sctx.lineWidth = i === 0 ? 2 : 1;
    sctx.strokeRect(x0 + 0.5, y0 + 0.5, OUT_SIZE - 1, OUT_SIZE - 1);

    sctx.fillStyle = '#9aa7b8';
    sctx.font = '10px Consolas, monospace';
    sctx.fillText(\`fill:\${Math.max(stats.fillWidthPct, stats.fillHeightPct)}% lum:\${stats.fgMeanLuma}\`, x0 + OUT_SIZE * 0.5, y0 + OUT_SIZE + 15);

    // 1080p (58x62) + 720p (48x52) HUD scale side-by-side preview
    const x1080 = x0 + 18;
    const yThumb = y0 + OUT_SIZE + 28;
    sctx.drawImage(canvas, x1080, yThumb, 58, 62);
    sctx.strokeStyle = i === 0 ? '#F0B43C' : 'rgba(154,166,182,0.40)';
    sctx.lineWidth = i === 0 ? 2 : 1;
    sctx.strokeRect(x1080 + 0.5, yThumb + 0.5, 57, 61);

    const x720 = x1080 + 68;
    sctx.drawImage(canvas, x720, yThumb + 5, 48, 52);
    sctx.strokeStyle = 'rgba(154,166,182,0.40)';
    sctx.lineWidth = 1;
    sctx.strokeRect(x720 + 0.5, yThumb + 5.5, 47, 51);
    sctx.font = 'bold 12px Segoe UI, sans-serif';
  }

  return {
    results,
    contactSheetDataUrl: sheetCv.toDataURL('image/png')
  };
};
window.__studioReady = true;
</script>
</body>
</html>`;

function startLocalServer() {
  const srv = http.createServer((req, res) => {
    const cleanUrl = decodeURIComponent((req.url || '/').split('?')[0]);
    if (cleanUrl === '/__bake_portraits__.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(STUDIO_HTML);
      return;
    }
    const rel = normalize(cleanUrl.replace(/^\/+/, ''));
    const abs = resolve(ROOT, rel);
    if (!abs.startsWith(ROOT) || !existsSync(abs) || statSync(abs).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = extname(abs).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(readFileSync(abs));
  });
  return new Promise((resolvePromise, rejectPromise) => {
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolvePromise({ server: srv, port: addr.port });
    });
    srv.on('error', rejectPromise);
  });
}

function parsePngDimensions(buf) {
  // PNG signature + IHDR width/height at bytes 16..23
  if (buf.length < 32 || buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    throw new Error('Invalid PNG header');
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

async function main() {
  const args = process.argv.slice(2);
  let contactOut = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--contact-out' && args[i + 1]) {
      contactOut = resolve(args[i + 1]);
      i++;
    }
  }

  mkdirSync(OUT_DIR, { recursive: true });
  const { server, port } = await startLocalServer();
  let browser = null;

  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        '--enable-webgl',
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist'
      ]
    });
    const page = await browser.newPage({ viewport: { width: 700, height: 700 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto(`http://127.0.0.1:${port}/__bake_portraits__.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__studioReady === true, null, { timeout: 10000 });

    const payload = await page.evaluate(async (classes) => {
      return await window.__bakeAllPortraits(classes);
    }, PORTRAIT_CLASSES);

    if (errors.length > 0) {
      throw new Error(`Browser errors during portrait bake: ${errors.join(' | ')}`);
    }

    const summary = [];
    for (const item of payload.results) {
      const b64 = item.dataUrl.replace(/^data:image\/png;base64,/, '');
      const buf = Buffer.from(b64, 'base64');
      const dims = parsePngDimensions(buf);
      const outPath = join(OUT_DIR, `${item.typeId}.png`);
      writeFileSync(outPath, buf);

      // Strict automated quality assertions on every baked 160x160 portrait!
      const maxFill = Math.max(item.stats.fillWidthPct, item.stats.fillHeightPct);
      if (dims.width !== 160 || dims.height !== 160) {
        throw new Error(`${item.typeId}.png invalid size ${dims.width}x${dims.height} (expected 160x160)`);
      }
      if (buf.length < 2500) {
        throw new Error(`${item.typeId}.png suspiciously small (${buf.length} bytes)`);
      }
      if (item.stats.fgMeanLuma < 42 || item.stats.stdLuma < 14) {
        throw new Error(`${item.typeId}.png too dark or low contrast: fgMeanLuma=${item.stats.fgMeanLuma}, stdLuma=${item.stats.stdLuma}`);
      }
      if (maxFill < 70 || maxFill > 100) {
        throw new Error(`${item.typeId}.png framing out of bounds: maxFill=${maxFill}% (expected 70..100%)`);
      }

      summary.push({
        file: `assets/ui/portraits/${item.typeId}.png`,
        dimensions: `${dims.width}x${dims.height}`,
        bytes: buf.length,
        kb: +(buf.length / 1024).toFixed(1),
        triangles: item.triCount,
        ...item.stats
      });
    }

    if (contactOut) {
      mkdirSync(dirname(contactOut), { recursive: true });
      const cb64 = payload.contactSheetDataUrl.replace(/^data:image\/png;base64,/, '');
      writeFileSync(contactOut, Buffer.from(cb64, 'base64'));
    }

    console.log(JSON.stringify({
      ok: true,
      bakedCount: summary.length,
      contactSheet: contactOut || null,
      portraits: summary
    }, null, 2));
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[bake_unit_portraits] FAIL:', err);
  process.exit(1);
});

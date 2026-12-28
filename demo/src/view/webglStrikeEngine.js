// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 6 Unified 3D WebGL Strike Engine
// Powered directly by the shared Engine3D 26-Unit Rig Catalog (`unitCatalog3d.js`):
//   1) FPV / Fiber-Optic / Cruise Missile / Bomber first-person angled dive PiP
//      rendering the ACTUAL 3D unit rig, real surrounding tile terrain context
//      (urban walls, forest trees, river water, trenches) & prior 4-sector scars!
//   2) 3D Armor & Strongpoint Impact Cutaway with flying 3D ERA bricks,
//      live 4-sector destruction, molten breach glow & 3D Tank Turret Cook-Off!
// Sleeps completely outside strike playback (0 ms overhead on tactical map)
// and falls back gracefully if WebGL is unavailable.
// ═══════════════════════════════════════════════════════════════════════════

import {
  mat4Identity,
  mat4Mul,
  mat4Perspective,
  mat4LookAt,
  mat4TRS,
  clamp
} from './engine3d/math3d.js?v=7e041e77d854';
import {
  MeshBuilder3D,
  VERTEX_FLOATS,
  VERTEX_STRIDE,
  makeRng3D,
  shadeCol
} from './engine3d/meshBuilder.js?v=7e041e77d854';
import { getUnitRig3D } from './engine3d/unitCatalog3d.js?v=7e041e77d854';
import { NODE_DAMAGED, NODE_DESTROYED } from './damageModel.js?v=7e041e77d854';

const PRECISION_HEADER = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const STRIKE_VERT = `${PRECISION_HEADER}
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat;

uniform mat4 uMvp;
uniform mat4 uModel;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  mat3 nm = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz);
  vNorm = normalize(nm * aNorm);
  vCol = aCol;
  vMat = aMat;
  gl_Position = uMvp * vec4(aPos, 1.0);
}
`;

const STRIKE_FRAG = `${PRECISION_HEADER}
uniform vec3 uEyePos;
uniform vec3 uLightDir;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uAlpha;
uniform float uFlir;
uniform float uTime;
uniform vec4 uScar0;
uniform vec4 uScar1;
uniform vec4 uScar2;
uniform vec4 uScar3;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;

void applyScar(vec4 s, vec3 lp, inout vec3 albedo, inout float heatBoost, inout float ember) {
  if (s.w <= 0.001) return;
  float d = length(lp - s.xyz);
  if (d < s.w) {
    float k = 1.0 - d / s.w;
    albedo = mix(albedo, vec3(0.06, 0.055, 0.055), clamp(k * 1.35, 0.0, 0.94));
    heatBoost = max(heatBoost, k * 0.92);
    float ring = smoothstep(0.18, 0.72, k) * (0.65 + 0.35 * sin(uTime * 10.0 + d * 14.0));
    ember = max(ember, ring * k);
  }
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 H = normalize(L + V);

  vec3 base = vCol * uTint;
  float specStr = vMat.x;
  float heat = vMat.y;
  float ember = 0.0;

  applyScar(uScar0, vLocalPos, base, heat, ember);
  applyScar(uScar1, vLocalPos, base, heat, ember);
  applyScar(uScar2, vLocalPos, base, heat, ember);
  applyScar(uScar3, vLocalPos, base, heat, ember);

  if (uFlir > 0.5) {
    float nDotV = max(dot(N, V), 0.0);
    float thermal = clamp(0.10 + heat * 0.74 + uEmissive * 0.65 + nDotV * 0.14 + ember * 0.45, 0.06, 1.0);
    vec3 cool = vec3(0.09, 0.14, 0.19);
    vec3 hot = vec3(0.95, 0.98, 1.0);
    vec3 col = mix(cool, hot, smoothstep(0.08, 0.92, thermal));
    gl_FragColor = vec4(col, uAlpha);
    return;
  }

  float diff = max(dot(N, L), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 ambient = mix(vec3(0.18, 0.17, 0.16), vec3(0.34, 0.40, 0.48), hemi);
  float spec = pow(max(dot(N, H), 0.0), 22.0) * (0.14 + specStr * 0.58);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.16;

  vec3 lit = base * (ambient + vec3(1.0, 0.96, 0.88) * (diff * 0.92)) + vec3(0.95, 0.92, 0.86) * spec;
  lit += vec3(0.45, 0.62, 0.80) * rim;
  lit += vec3(1.0, 0.36, 0.06) * (ember * 0.92);
  lit = mix(lit, base, clamp(uEmissive, 0.0, 1.0));

  // Subtle combat atmospheric haze
  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - 10.0) / 26.0, 0.0, 0.55);
  lit = mix(lit, vec3(0.11, 0.14, 0.18), fogF);

  gl_FragColor = vec4(lit, uAlpha);
}
`;

// ── Procedural Battlefield Context Grounds (Urban, Forest, Water, Trench, Road) ─

function buildContextGroundMesh(terrainType = 'grass') {
  const m = new MeshBuilder3D();
  const t = terrainType || 'grass';

  if (t === 'water' || t === 'bridge') {
    // Shimmering dark river channel with flanking concrete riverbanks
    m.addBox(0, -0.18, 0, 22, 0.36, 22, [0.10, 0.21, 0.28], { topCol: [0.14, 0.28, 0.38], spec: 0.78, heat: 0.05 });
    // Distant riverbank embankments
    m.addBox(-8.5, 0.35, 0, 5.2, 0.9, 22, [0.22, 0.24, 0.18], { spec: 0.08 });
    m.addBox( 8.5, 0.35, 0, 5.2, 0.9, 22, [0.22, 0.24, 0.18], { spec: 0.08 });
    if (t === 'bridge') {
      m.addBox(0, 0.06, 0, 14, 0.18, 2.8, [0.34, 0.35, 0.37], { spec: 0.2 });
      m.addBox(0, 0.22,  1.32, 14, 0.24, 0.16, [0.46, 0.47, 0.48]);
      m.addBox(0, 0.22, -1.32, 14, 0.24, 0.16, [0.46, 0.47, 0.48]);
    }
    return m.build();
  }

  // Base earth slab
  const isUrban = t === 'building' || t === 'urban_block' || t === 'ruins';
  const baseCol = isUrban ? [0.20, 0.21, 0.22] : t === 'forest' ? [0.16, 0.21, 0.14] : [0.19, 0.20, 0.16];
  m.addBox(0, -0.25, 0, 22, 0.5, 22, baseCol, { topCol: shadeCol(baseCol, 1.12), spec: 0.10, heat: 0.08 });

  if (isUrban) {
    // Cracked urban asphalt street + concrete sidewalks + surrounding Bakhmut building walls!
    m.addBox(0, 0.02, 0, 22, 0.04, 4.4, [0.23, 0.24, 0.26], { spec: 0.18 });
    for (const [bx, bz, bw, bh, bd] of [
      [-4.2, -5.2, 4.4, 3.6, 3.2],
      [ 3.8, -5.6, 4.8, 4.4, 3.4],
      [-5.2,  5.4, 3.8, 2.9, 3.0],
      [ 4.6,  5.6, 4.2, 3.4, 3.2]
    ]) {
      const wallCol = t === 'ruins' ? [0.38, 0.36, 0.34] : [0.46, 0.45, 0.43];
      m.addBeveledBox(bx, bh * 0.5, bz, bw, bh, bd, wallCol, 0.08, { spec: 0.12 });
      // Dark recessed window grid
      const rows = Math.floor(bh / 1.1);
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= 1; c++) {
          const wy = 0.75 + r * 1.05;
          const isLit = ((r + c + Math.round(bx)) & 3) === 0;
          m.addBox(bx + c * 1.1, wy, bz + (bz < 0 ? bd * 0.51 : -bd * 0.51), 0.54, 0.62, 0.06,
            isLit ? [0.85, 0.52, 0.18] : [0.10, 0.12, 0.15],
            { heat: isLit ? 0.75 : 0.12 }
          );
        }
      }
    }
    // Red-brick & concrete rubble chunks on curbs
    for (const [rx, rz, s] of [[-2.6, 2.5, 0.5], [2.9, -2.4, 0.65], [-3.2, -2.6, 0.45], [3.5, 2.7, 0.55]]) {
      m.addBox(rx, s * 0.35, rz, s * 1.3, s * 0.6, s, [0.44, 0.28, 0.22], { rotY: rx * 1.4 });
    }
  } else if (t === 'forest') {
    // Surrounding sculpted conifer pine trees flanking the forest clearing!
    for (const [tx, tz, h] of [
      [-3.8, -3.2, 2.9], [3.6, -3.5, 3.3], [-4.5, 2.9, 2.7], [4.1, 3.4, 3.1],
      [-5.6, -0.4, 3.4], [5.4, 0.6, 2.8], [0.2, -5.2, 3.5], [-1.4, 5.1, 3.0]
    ]) {
      m.addCylinder(tx, h * 0.25, tz, 0.14, 0.20, h * 0.5, 'y', 6, [0.29, 0.21, 0.14], { spec: 0.08 });
      m.addCylinder(tx, h * 0.55, tz, 0.18, 1.05, h * 0.55, 'y', 7, [0.16, 0.27, 0.15], { spec: 0.08 });
      m.addCylinder(tx, h * 0.85, tz, 0.04, 0.74, h * 0.46, 'y', 7, [0.20, 0.32, 0.18], { spec: 0.08 });
    }
  } else if (t === 'trench' || t === 'bunker') {
    // Field trench berms, pine timber revetment & curved sandbag parapets!
    m.addBox(0, 0.18, -2.6, 8.6, 0.48, 1.4, [0.27, 0.22, 0.16], { taperTopZ: 0.65 });
    m.addBox(0, 0.18,  2.8, 8.6, 0.48, 1.4, [0.27, 0.22, 0.16], { taperTopZ: 0.65 });
    m.addSandbagRow(-2.8, 0.0, -1.9, 2.8, -1.9, 9, 3, [0.58, 0.52, 0.39], 0.11);
    m.addSandbagRow(-2.8, 0.0,  2.0, 2.8,  2.0, 9, 3, [0.58, 0.52, 0.39], 0.11);
  } else {
    // Open steppe highway & shell craters
    m.addBox(0, 0.015, 0, 22, 0.03, 3.4, [0.19, 0.20, 0.22], { topCol: [0.23, 0.24, 0.26], spec: 0.16 });
    for (let x = -8; x <= 8; x += 2.6) {
      m.addBox(x, 0.036, 0, 1.1, 0.014, 0.12, [0.64, 0.58, 0.36]);
    }
    for (const [cx, cz, rad] of [[-3.6, 2.7, 0.9], [4.1, -2.9, 1.1], [-4.8, -3.2, 0.75], [3.4, 3.6, 0.85]]) {
      m.addCylinder(cx, 0.06, cz, rad * 1.15, rad * 1.3, 0.14, 'y', 9, [0.24, 0.21, 0.17]);
      m.addCylinder(cx, 0.12, cz, rad * 0.68, rad * 0.75, 0.06, 'y', 9, [0.09, 0.09, 0.085]);
    }
  }

  return m.build();
}

function buildUnitCube3D() {
  const m = new MeshBuilder3D();
  m.addBox(0, 0, 0, 1, 1, 1, [1, 1, 1], { spec: 0.35, heat: 0.85 });
  return m.build();
}

function buildMunitionMesh3D(isFiber = false) {
  const m = new MeshBuilder3D();
  const bodyCol = isFiber ? [0.18, 0.78, 0.98] : [0.92, 0.64, 0.18];
  const noseCol = [0.96, 0.94, 0.86];
  // Sleek incoming PG-7 / missile warhead with cross-stabilizer fins
  m.addCylinder(0, 0, 0, 0.075, 0.095, 0.82, 'x', 8, bodyCol, { spec: 0.55, heat: 0.92 });
  m.addCylinder(0.50, 0, 0, 0.015, 0.075, 0.24, 'x', 8, noseCol, { spec: 0.65, heat: 0.98 });
  m.addBox(-0.34, 0, 0, 0.24, 0.42, 0.03, [0.22, 0.25, 0.28], { spec: 0.45 });
  m.addBox(-0.34, 0, 0, 0.24, 0.03, 0.42, [0.22, 0.25, 0.28], { spec: 0.45 });
  return m.build();
}

function buildCookoffTurretDebris3D() {
  const m = new MeshBuilder3D();
  m.addBeveledBox(0, 0, 0, 0.72, 0.30, 0.64, [0.26, 0.28, 0.24], 0.05, { spec: 0.35, heat: 0.92 });
  m.addCylinder(0.68, 0.02, 0, 0.04, 0.052, 0.96, 'x', 8, [0.20, 0.22, 0.22], { spec: 0.55, heat: 0.95 });
  return m.build();
}

// ── Main Autonomous Unified WebGL Strike Engine ───────────────────────────

class WebGLStrikeEngine {
  constructor() {
    this._canvas = null;
    this._gl = null;
    this._prog = null;
    this._locs = null;
    this._buffers = new Map();
    this._failed = false;
    this._active = false;
  }

  get available() {
    return !this._failed;
  }

  _ensureInit() {
    if (this._gl && this._prog) return true;
    if (this._failed) return false;
    if (typeof document === 'undefined') {
      this._failed = true;
      return false;
    }
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 320;
      const gl = canvas.getContext('webgl', {
        alpha: false,
        antialias: true,
        depth: true,
        preserveDrawingBuffer: true
      }) || canvas.getContext('experimental-webgl', {
        alpha: false,
        antialias: true,
        depth: true,
        preserveDrawingBuffer: true
      });
      if (!gl) {
        this._failed = true;
        return false;
      }

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(s) || 'strike shader compile error');
        }
        return s;
      };

      const vs = compile(gl.VERTEX_SHADER, STRIKE_VERT);
      const fs = compile(gl.FRAGMENT_SHADER, STRIKE_FRAG);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || 'strike program link error');
      }

      this._canvas = canvas;
      this._gl = gl;
      this._prog = prog;
      this._locs = {
        aPos: gl.getAttribLocation(prog, 'aPos'),
        aNorm: gl.getAttribLocation(prog, 'aNorm'),
        aCol: gl.getAttribLocation(prog, 'aCol'),
        aMat: gl.getAttribLocation(prog, 'aMat'),
        uMvp: gl.getUniformLocation(prog, 'uMvp'),
        uModel: gl.getUniformLocation(prog, 'uModel'),
        uEyePos: gl.getUniformLocation(prog, 'uEyePos'),
        uLightDir: gl.getUniformLocation(prog, 'uLightDir'),
        uTint: gl.getUniformLocation(prog, 'uTint'),
        uEmissive: gl.getUniformLocation(prog, 'uEmissive'),
        uAlpha: gl.getUniformLocation(prog, 'uAlpha'),
        uFlir: gl.getUniformLocation(prog, 'uFlir'),
        uTime: gl.getUniformLocation(prog, 'uTime'),
        uScar0: gl.getUniformLocation(prog, 'uScar0'),
        uScar1: gl.getUniformLocation(prog, 'uScar1'),
        uScar2: gl.getUniformLocation(prog, 'uScar2'),
        uScar3: gl.getUniformLocation(prog, 'uScar3')
      };
      return true;
    } catch {
      this._failed = true;
      return false;
    }
  }

  _getBuffer(key, builderFn) {
    const existing = this._buffers.get(key);
    if (existing) return existing;
    const gl = this._gl;
    const verts = typeof builderFn === 'function' ? builderFn() : builderFn;
    if (!verts || !verts.length) return null;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    const entry = { buf, count: verts.length / VERTEX_FLOATS };
    this._buffers.set(key, entry);
    return entry;
  }

  _drawMesh(entry, vp, model, opts = {}) {
    if (!entry || !entry.count) return;
    const gl = this._gl;
    const L = this._locs;
    const mvp = mat4Mul(vp, model);
    gl.uniformMatrix4fv(L.uMvp, false, mvp);
    gl.uniformMatrix4fv(L.uModel, false, model);
    const tint = opts.tint || [1, 1, 1];
    gl.uniform3f(L.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(L.uEmissive, opts.emissive ?? 0.0);
    gl.uniform1f(L.uAlpha, opts.alpha ?? 1.0);
    const scars = opts.scars || [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    gl.uniform4fv(L.uScar0, scars[0]);
    gl.uniform4fv(L.uScar1, scars[1]);
    gl.uniform4fv(L.uScar2, scars[2]);
    gl.uniform4fv(L.uScar3, scars[3]);

    gl.bindBuffer(gl.ARRAY_BUFFER, entry.buf);
    if (L.aPos >= 0) {
      gl.enableVertexAttribArray(L.aPos);
      gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    }
    if (L.aNorm >= 0) {
      gl.enableVertexAttribArray(L.aNorm);
      gl.vertexAttribPointer(L.aNorm, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    }
    if (L.aCol >= 0) {
      gl.enableVertexAttribArray(L.aCol);
      gl.vertexAttribPointer(L.aCol, 3, gl.FLOAT, false, VERTEX_STRIDE, 24);
    }
    if (L.aMat >= 0) {
      gl.enableVertexAttribArray(L.aMat);
      gl.vertexAttribPointer(L.aMat, 2, gl.FLOAT, false, VERTEX_STRIDE, 36);
    }
    gl.drawArrays(gl.TRIANGLES, 0, entry.count);
  }

  _drawUnitRig(typeId, faction, vp, rootMat, sectors, anim, opts = {}) {
    const rig = getUnitRig3D(typeId || 'tnk', faction || 'red');
    const nodeMats = rig.computeNodeMatrices(rootMat, anim);
    const scars = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      if ((sectors?.[sIdx] || 0) >= NODE_DAMAGED) {
        const sc = rig.sectorCenters[sIdx] || [0, 0.4, 0];
        scars[sIdx] = [sc[0], sc[1], sc[2], (sectors[sIdx] >= NODE_DESTROYED ? 0.50 : 0.30)];
      }
    }

    for (let i = 0; i < rig.nodes.length; i++) {
      const node = rig.nodes[i];
      if (!node.vertices || !node.vertices.length) continue;
      if (node.hideWhenDestroyed && node.sectorIdx >= 0 && (sectors?.[node.sectorIdx] || 0) >= NODE_DESTROYED) {
        continue;
      }
      if (opts.skipTurret && node.animRole === 'turret') continue;
      if (opts.skipTurret && node.parent === 'turret') continue;

      const bufKey = `rig:${rig.id}:${faction || 'red'}:${node.name}`;
      const buf = this._getBuffer(bufKey, node.vertices);
      const model = nodeMats.get(node.name) || rootMat;
      const charred = node.sectorIdx >= 0 && (sectors?.[node.sectorIdx] || 0) >= NODE_DESTROYED;
      this._drawMesh(buf, vp, model, {
        scars,
        tint: charred ? [0.44, 0.38, 0.35] : [1, 1, 1],
        emissive: opts.emissive || 0.0
      });
    }
    return rig;
  }

  sleep() {
    this._active = false;
  }

  /**
   * Render live first-person 3D FPV / Fiber-Optic / Bomber Dive into PiP canvas.
   * Uses the ACTUAL 26-unit Engine3D rig + matching tile terrain + prior 4-sector battle scars!
   */
  renderFpvDive(targetCtx, w, h, spec, progress, timeSec) {
    if (!this._ensureInit()) return false;
    this._active = true;
    const gl = this._gl;
    const cw = this._canvas.width;
    const ch = this._canvas.height;
    const rw = Math.min(w, cw);
    const rh = Math.min(h, ch);

    gl.viewport(0, ch - rh, rw, rh);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, ch - rh, rw, rh);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const isFlir = spec.mode === 'bomber_flir';
    const isFiber = spec.mode === 'fpv_fiber';
    const p = clamp(progress, 0, 1);

    if (isFlir) gl.clearColor(0.06, 0.09, 0.12, 1);
    else if (isFiber) gl.clearColor(0.11, 0.18, 0.24, 1);
    else gl.clearColor(0.14, 0.16, 0.19, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this._prog);
    gl.uniform3f(this._locs.uLightDir, 0.55, 0.86, 0.42);
    gl.uniform1f(this._locs.uFlir, isFlir ? 1.0 : 0.0);
    gl.uniform1f(this._locs.uTime, timeSec);

    const approach = 1.0 - Math.pow(p, 1.38) * 0.90;
    const attackYaw = spec.attackYaw ?? 0.65;
    const dist = (isFlir ? 5.6 : 10.2) * approach + 1.05;
    const alt = isFlir ? 5.4 * approach + 1.45 : 4.2 * approach + 0.58;
    const wobble = (1 - p * 0.72) * (spec.jammed && p > 0.42 ? 0.52 : 0.14);
    const jamVeer = spec.jammed && p > 0.46 ? Math.pow((p - 0.46) / 0.54, 1.8) * 3.4 : 0;

    const eye = [
      Math.cos(attackYaw) * dist + Math.sin(timeSec * 5.2) * wobble + jamVeer,
      alt + Math.cos(timeSec * 4.4) * wobble * 0.5 - jamVeer * 0.35,
      Math.sin(attackYaw) * dist + Math.cos(timeSec * 4.8) * wobble
    ];
    const targetPt = [jamVeer * 0.45, 0.52, 0];
    const bank = Math.sin(timeSec * 4.1 + (spec.seed || 1)) * 0.11 * (1 - p * 0.55) + (spec.jammed && p > 0.48 ? 0.45 : 0);
    const up = [Math.sin(bank), Math.cos(bank), 0];

    gl.uniform3fv(this._locs.uEyePos, eye);
    const proj = mat4Perspective((isFlir ? 46 : 62) * (Math.PI / 180), w / Math.max(1, h), 0.1, 60);
    const view = mat4LookAt(eye, targetPt, up);
    const vp = mat4Mul(proj, view);

    const terrainKey = spec.terrainType || 'grass';
    const ground = this._getBuffer(`gnd:${terrainKey}`, () => buildContextGroundMesh(terrainKey));
    const ident = mat4Identity();

    this._drawMesh(ground, vp, ident, { emissive: 0 });
    // Scale Engine3D unit rig slightly up (1.35x) so its ERA bricks, soldiers & antennas fill the seeker nicely
    const unitRoot = mat4TRS(0, 0.02, 0, 0, 0, 0, 1.35, 1.35, 1.35);
    this._drawUnitRig(
      spec.targetType || 'tnk',
      spec.targetFaction || 'red',
      vp,
      unitRoot,
      spec.sectorsBefore || [0, 0, 0, 0],
      { timeSec, seed: spec.seed || 1 },
      { emissive: isFlir ? 0.12 : 0.0 }
    );

    // Final detonation flash at p > 0.88 if not jammed
    if (!spec.jammed && p > 0.88) {
      const k = (p - 0.88) / 0.12;
      const cube = this._getBuffer('cube', buildUnitCube3D);
      const s = 0.65 + k * 2.3;
      this._drawMesh(cube, vp, mat4TRS(0, 0.85, 0, k * 2, k * 3, 0, s, s, s), {
        tint: [1.0, 0.72 - k * 0.3, 0.22],
        emissive: 1.0,
        alpha: 0.92
      });
    }

    gl.disable(gl.SCISSOR_TEST);
    targetCtx.drawImage(this._canvas, 0, 0, rw, rh, 0, 0, w, h);
    return true;
  }

  /**
   * Render 3D Armor & Strongpoint Impact Cutaway into the left 3D viewport of #impact-cutaway-canvas.
   * Renders the EXACT 26-unit Engine3D rig, real surrounding terrain, real 4-sector destruction,
   * flying 3D ERA bricks/shards, molten breach & dramatic 3D Tank Turret Cook-Off ("Башнемёт")!
   */
  renderImpactCutaway(targetCtx, dx, dy, w, h, report, progress, timeSec) {
    if (!this._ensureInit()) return false;
    this._active = true;
    const gl = this._gl;
    const cw = this._canvas.width;
    const ch = this._canvas.height;
    const rw = Math.min(w, cw);
    const rh = Math.min(h, ch);

    const impactT = 0.28;
    const struck = progress >= impactT;
    const postT = struck ? clamp((progress - impactT) / (1 - impactT), 0, 1) : 0;
    const shake = struck && postT < 0.28 ? (1 - postT / 0.28) * 0.14 : 0;

    gl.viewport(0, ch - rh, rw, rh);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, ch - rh, rw, rh);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0.06, 0.09, 0.13, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this._prog);
    gl.uniform3f(this._locs.uLightDir, 0.62, 0.88, 0.45);
    gl.uniform1f(this._locs.uFlir, 0.0);
    gl.uniform1f(this._locs.uTime, timeSec);

    const targetType = report.targetTypeId || 'tnk';
    const targetFaction = report.targetFaction || (report.targetTeam === 'player' ? 'blue' : 'red');
    const rigPreview = getUnitRig3D(targetType, targetFaction);

    const baseAngle =
      report.sectorIdx === 0 ? 0.42 :
      report.sectorIdx === 3 ? 2.55 :
      report.side === 'left' ? -1.12 : 1.05;
    const orbit = baseAngle + progress * 0.30;
    const camDist = (rigPreview.camDist || 4.0) * 1.18 - postT * 0.28;
    const camY = (report.sectorIdx === 2 ? 3.25 : 2.35) * ((rigPreview.camHeight || 1.6) / 1.6);
    const eye = [
      Math.cos(orbit) * camDist + Math.sin(timeSec * 65) * shake,
      camY + Math.cos(timeSec * 57) * shake,
      Math.sin(orbit) * camDist
    ];
    gl.uniform3fv(this._locs.uEyePos, eye);
    const proj = mat4Perspective(42 * (Math.PI / 180), w / Math.max(1, h), 0.1, 45);
    const view = mat4LookAt(eye, [0, 0.65, 0], [0, 1, 0]);
    const vp = mat4Mul(proj, view);

    const terrainKey = report.terrainType || 'grass';
    const ground = this._getBuffer(`gnd:${terrainKey}`, () => buildContextGroundMesh(terrainKey));
    const cube = this._getBuffer('cube', buildUnitCube3D);
    const ident = mat4Identity();

    this._drawMesh(ground, vp, ident, { emissive: 0 });

    const sectorsVis = struck
      ? (report.sectorsAfter || report.sectors || [0, 0, 0, 0])
      : (report.sectorsBefore || [0, 0, 0, 0]);
    const isTurretCookoff = Boolean(struck && report.killed && (targetType === 'tnk' || targetType === 'apc'));
    const rigScale = 1.45;
    const unitRoot = mat4TRS(0, 0.02, 0, 0, 0, 0, rigScale, rigScale, rigScale);

    const rig = this._drawUnitRig(
      targetType,
      targetFaction,
      vp,
      unitRoot,
      sectorsVis,
      { timeSec, seed: report.hitSeq || 1, turretPopped: false },
      { skipTurret: isTurretCookoff }
    );

    const rawCenter = rig.sectorCenters[report.sectorIdx ?? 1] || [0, 0.45, 0];
    const hitPt = [rawCenter[0] * rigScale, rawCenter[1] * rigScale, rawCenter[2] * rigScale];

    // Phase 1 (0..impactT): Incoming 3D munition streaking along real attack angle!
    if (!struck) {
      const k = clamp(progress / impactT, 0, 1);
      const startPt =
        report.sectorIdx === 2
          ? [hitPt[0] + 1.6, hitPt[1] + 3.8, hitPt[2] + 1.4]
          : report.sectorIdx === 0
            ? [hitPt[0] + 4.2, hitPt[1] + 1.0, hitPt[2] + 0.5]
            : report.sectorIdx === 3
              ? [hitPt[0] - 4.2, hitPt[1] + 1.1, hitPt[2] - 0.5]
              : [hitPt[0] + 0.5, hitPt[1] + 1.4, hitPt[2] + (report.side === 'left' ? -4.0 : 4.0)];
      const mx = startPt[0] + (hitPt[0] - startPt[0]) * k;
      const my = startPt[1] + (hitPt[1] - startPt[1]) * k;
      const mz = startPt[2] + (hitPt[2] - startPt[2]) * k;
      const yaw = Math.atan2(-(hitPt[2] - startPt[2]), hitPt[0] - startPt[0]);
      const isFiber = report.attackerSprite === 'fpv_fiber';
      const mun = this._getBuffer(isFiber ? 'mun_fiber' : 'mun_std', () => buildMunitionMesh3D(isFiber));
      this._drawMesh(mun, vp, mat4TRS(mx, my, mz, 0, yaw, -0.22, 0.9, 0.9, 0.9), { emissive: 0.35 });
    }

    // Phase 2 (impactT..1.0): 3D Sector Glow + Molten Breach + Flying ERA bricks + 3D Turret Cook-Off!
    if (struck) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 14);
      this._drawMesh(
        cube,
        vp,
        mat4TRS(hitPt[0], hitPt[1], hitPt[2], 0, 0, 0, 0.95, 0.65, 0.95),
        {
          tint: report.killed ? [1.0, 0.16, 0.12] : [1.0, 0.56, 0.12],
          emissive: 0.85,
          alpha: 0.24 + pulse * 0.14
        }
      );

      // Dramatic 3D Tank Turret Pop-Off ("Танковый башнемёт") flying skyward on ammo cook-off!
      if (isTurretCookoff) {
        const tDebris = this._getBuffer('cookoff_turret', buildCookoffTurretDebris3D);
        const ty = Math.max(0.24, 0.85 + postT * 5.8 - 4.4 * postT * postT);
        const tx = postT * 0.95;
        const tz = postT * 0.55;
        this._drawMesh(
          tDebris,
          vp,
          mat4TRS(tx, ty, tz, postT * 4.8, postT * 3.1, postT * 6.2, 1.35, 1.35, 1.35),
          { tint: [0.68, 0.58, 0.52], emissive: 0.18 }
        );
      }

      // Molten glowing armor breach core
      const glowScale = Math.max(0.25, 0.86 * (1 - postT * 0.55));
      this._drawMesh(
        cube,
        vp,
        mat4TRS(hitPt[0], hitPt[1], hitPt[2], postT * 2.2, postT * 3.1, 0, glowScale, glowScale, glowScale),
        {
          tint: [1.0, 0.84 - postT * 0.45, 0.24],
          emissive: 1.0,
          alpha: clamp(1.1 - postT * 0.75, 0.28, 1)
        }
      );

      // Deterministic flying 3D ERA bricks, armor plates, shards & sparks with gravity
      const rng = makeRng3D(((report.hitSeq || 1) * 7919) ^ ((report.sectorIdx || 0) * 997));
      const pieceCount = report.killed ? 18 : 11;
      for (let i = 0; i < pieceCount; i++) {
        const ang = rng() * Math.PI * 2;
        const spd = 1.3 + rng() * 3.1;
        const vx = Math.cos(ang) * spd;
        const vz = Math.sin(ang) * spd;
        const vy = 1.9 + rng() * (report.killed ? 4.3 : 2.7);
        const px = hitPt[0] + vx * postT;
        const pz = hitPt[2] + vz * postT;
        const py = Math.max(0.08, hitPt[1] + vy * postT - 3.6 * postT * postT);
        const spin = postT * (5 + rng() * 8);
        const isSpark = i >= pieceCount - 5;
        const sx = isSpark ? 0.09 : 0.26 + rng() * 0.14;
        const sy = isSpark ? 0.09 : 0.10 + rng() * 0.08;
        const sz = isSpark ? 0.09 : 0.20 + rng() * 0.12;
        const tint = isSpark
          ? [1.0, 0.75, 0.20]
          : i % 3 === 0
            ? [0.22, 0.28, 0.20]
            : [0.36, 0.34, 0.30];
        this._drawMesh(cube, vp, mat4TRS(px, py, pz, spin, spin * 1.3, spin * 0.7, sx, sy, sz), {
          tint,
          emissive: isSpark ? 1.0 : 0.08,
          alpha: isSpark ? clamp(1 - postT * 1.1, 0, 1) : 1.0
        });
      }

      // Tall glowing fire/smoke column on fatal ammo cook-off
      if (report.killed) {
        for (let k = 0; k < 5; k++) {
          const rise = (postT * 2.2 + k * 0.34) % 2.4;
          const sc = 0.42 + rise * 0.34;
          this._drawMesh(
            cube,
            vp,
            mat4TRS(
              hitPt[0] + Math.sin(k * 2.1 + timeSec * 2) * 0.18,
              hitPt[1] + 0.32 + rise * 1.12,
              hitPt[2] + Math.cos(k * 1.7 + timeSec * 2) * 0.18,
              rise,
              rise * 1.4,
              0,
              sc,
              sc,
              sc
            ),
            {
              tint: k < 2 ? [1.0, 0.48, 0.10] : [0.16, 0.16, 0.18],
              emissive: k < 2 ? 0.95 : 0.0,
              alpha: clamp(0.88 - rise * 0.32, 0.15, 0.88)
            }
          );
        }
      }
    }

    gl.disable(gl.SCISSOR_TEST);
    targetCtx.drawImage(this._canvas, 0, 0, rw, rh, dx, dy, w, h);
    return true;
  }
}

export const webglStrikeEngine = new WebGLStrikeEngine();

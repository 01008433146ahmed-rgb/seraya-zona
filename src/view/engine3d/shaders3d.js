// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Custom Military GLSL Shader Suite
// WebGL2 / WebGL1 compatible (zero external deps, RGBA-packed PCF shadows):
//   1) pbrMain         — PBR-lite + Shadow Map + Damage Decals + Rim + 3D FLIR
//   2) shadowDepth     — Directional shadow-map depth pass
//   3) waterRiver      — Animated river waves, shore/pier foam & Fresnel glint
//   4) tacticalOverlay — 3D contours, dashed depth, LOS hatch & 3D EW domes
// ═══════════════════════════════════════════════════════════════════════════

const PRECISION_HEADER = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

// ── 1. PBR-Lite Military Shader + PCF Shadow Map + Burn Decals + 3D FLIR ──

const PBR_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // x = specularity/metalness (0..1), y = thermalHeat (0..1)

uniform mat4 uMvp;
uniform mat4 uModel;
uniform mat4 uLightVp;

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;
varying vec4 vLightPos;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = aPos;
  mat3 nMat = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz);
  vNorm = normalize(nMat * aNorm);
  vCol = aCol;
  vMat = aMat;
  vLightPos = uLightVp * wp;
  gl_Position = uMvp * vec4(aPos, 1.0);
}
`;

const PBR_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;
varying vec4 vLightPos;

uniform vec3 uEyePos;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uSkyCol;
uniform vec3 uGroundCol;
uniform vec3 uFogCol;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uFlir;
uniform float uUseShadow;
uniform sampler2D uShadowMap;
uniform float uShadowTexel;
uniform float uAlpha;
uniform float uTime;

// Up to 4 local-space battle scar decals: xyz = local center, w = radius (>0 active)
uniform vec4 uScar0;
uniform vec4 uScar1;
uniform vec4 uScar2;
uniform vec4 uScar3;

float unpackDepth(vec4 rgba) {
  return rgba.r + rgba.g / 255.0;
}

float calcShadow(vec4 lp, float ndl) {
  if (uUseShadow < 0.5) return 1.0;
  vec3 proj = lp.xyz / max(lp.w, 0.0001) * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.995) {
    return 1.0;
  }
  float bias = max(0.0028 * (1.0 - ndl), 0.0012);
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec2 uv = proj.xy + vec2(float(x), float(y)) * uShadowTexel;
      float mapD = unpackDepth(texture2D(uShadowMap, uv));
      lit += (proj.z - bias <= mapD) ? 1.0 : 0.36;
    }
  }
  return lit / 9.0;
}

void applyScar(vec4 scar, inout vec3 albedo, inout float heatBoost, inout float emberGlow) {
  if (scar.w <= 0.001) return;
  float d = length(vLocalPos - scar.xyz);
  if (d < scar.w) {
    float k = 1.0 - d / scar.w;
    // Charred scorch soot ring + dark armor crater core
    albedo = mix(albedo, vec3(0.05, 0.04, 0.04), clamp(k * 1.45, 0.0, 0.92));
    // Hot glowing ember ring inside crater
    float rim = smoothstep(0.35, 0.85, k) * (0.72 + 0.28 * sin(uTime * 8.0 + d * 12.0));
    emberGlow = max(emberGlow, rim * 0.85);
    heatBoost = max(heatBoost, k * 0.95);
  }
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 H = normalize(L + V);

  vec3 albedo = vCol * uTint;
  float heatBoost = 0.0;
  float emberGlow = 0.0;
  applyScar(uScar0, albedo, heatBoost, emberGlow);
  applyScar(uScar1, albedo, heatBoost, emberGlow);
  applyScar(uScar2, albedo, heatBoost, emberGlow);
  applyScar(uScar3, albedo, heatBoost, emberGlow);

  float ndl = max(dot(N, L), 0.0);
  float shadow = calcShadow(vLightPos, ndl);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 ambient = mix(uGroundCol, uSkyCol, hemi);

  // PBR-lite metal/roughness specular + tactical silhouette rim highlight
  float specPow = mix(10.0, 44.0, vMat.x);
  float specStrength = mix(0.08, 0.55, vMat.x);
  float spec = pow(max(dot(N, H), 0.0), specPow) * specStrength * shadow * step(0.01, ndl);
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2) * 0.24;

  vec3 col = albedo * (ambient + uLightCol * ndl * shadow) + uLightCol * spec + uSkyCol * rim;
  col = mix(col, albedo, clamp(uEmissive, 0.0, 1.0));
  if (emberGlow > 0.01) {
    col += vec3(1.0, 0.42, 0.08) * emberGlow;
  }

  // Distance fog
  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.82);

  if (uFlir > 0.5) {
    // True 3D Thermal FLIR (White-Hot): crisp shaded cold geometry + blazing hot engines/barrels/troops
    float geoShade = 0.14 + 0.16 * ndl + 0.12 * rim;
    float thermal = clamp(geoShade + (vMat.y + heatBoost) * 0.82 + uEmissive * 0.65, 0.06, 1.0);
    // Crisp high-contrast WHOT grayscale with cool steel-blue cold tint
    vec3 flirCol = mix(vec3(0.05, 0.08, 0.12), vec3(0.97, 0.99, 1.0), thermal);
    col = mix(flirCol, vec3(0.06, 0.08, 0.11), fogF * 0.55);
  } else {
    col = mix(col, uFogCol, fogF);
  }

  gl_FragColor = vec4(col, uAlpha);
}
`;

// ── 2. Shadow Map Depth-Only Shader (RGBA Depth Packing) ──────────────────

const SHADOW_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
uniform mat4 uLightMvp;
void main() {
  gl_Position = uLightMvp * vec4(aPos, 1.0);
}
`;

const SHADOW_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
vec4 packDepth(float d) {
  float v = clamp(d, 0.0, 0.9999);
  float hi = floor(v * 255.0) / 255.0;
  float lo = fract(v * 255.0);
  return vec4(hi, lo, 0.0, 1.0);
}
void main() {
  gl_FragColor = packDepth(gl_FragCoord.z);
}
`;

// ── 3. Animated Live River Water Shader (Waves, Shore/Pier Foam & Glint) ──

const WATER_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // x = shoreFoam (0..1 near banks/piers), y = flowSpeed

uniform mat4 uMvp;
uniform mat4 uModel;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vCol;
varying vec2 vMat;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  float w1 = sin(wp.x * 1.9 + uTime * 2.1 + wp.z * 0.7) * 0.025;
  float w2 = cos(wp.z * 2.6 - uTime * 1.7 + wp.x * 0.9) * 0.020;
  wp.y += (w1 + w2) * (1.0 - aMat.x * 0.4);
  vWorldPos = wp.xyz;
  vCol = aCol;
  vMat = aMat;
  gl_Position = uMvp * vec4(aPos.x, aPos.y + w1 + w2, aPos.z, 1.0);
}
`;

const WATER_FRAG = PRECISION_HEADER + `
varying vec3 vWorldPos;
varying vec3 vCol;
varying vec2 vMat;

uniform vec3 uEyePos;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uSkyCol;
uniform vec3 uFogCol;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uTime;
uniform float uFlir;
uniform float uFrozen;

void main() {
  vec2 p = vWorldPos.xz;
  float ripple1 = sin(p.x * 4.5 + uTime * 2.4 + sin(p.y * 2.3)) * 0.5 + 0.5;
  float ripple2 = cos(p.y * 5.2 - uTime * 1.9 + p.x * 1.4) * 0.5 + 0.5;
  float wave = ripple1 * 0.55 + ripple2 * 0.45;

  vec3 N = normalize(vec3(
    (ripple1 - 0.5) * 0.16,
    1.0,
    (ripple2 - 0.5) * 0.16
  ));
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float spec = pow(max(dot(N, H), 0.0), 48.0) * 0.65;

  // Animated foam near banks & bridge piers
  float foamBand = smoothstep(0.45, 0.95, vMat.x + sin(p.x * 5.0 + p.y * 4.0 - uTime * 2.6) * 0.16);
  vec3 deepCol = mix(vCol, vCol * 1.24, wave * 0.35);
  vec3 waterCol = mix(deepCol, uSkyCol * 0.72, fresnel * 0.48) + uLightCol * spec;
  waterCol = mix(waterCol, vec3(0.76, 0.86, 0.90), foamBand * 0.62);

  if (uFrozen > 0.5) {
    waterCol = mix(vec3(0.56, 0.70, 0.80), vec3(0.78, 0.88, 0.94), wave * 0.35 + foamBand * 0.3);
  }

  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.8);
  vec3 col = mix(waterCol, uFogCol, fogF);

  if (uFlir > 0.5) {
    // Water is cold dark signature in FLIR with faint foam contrast
    float fLum = 0.08 + foamBand * 0.07 + wave * 0.03;
    col = vec3(fLum * 0.85, fLum * 0.95, fLum * 1.1);
  }

  gl_FragColor = vec4(col, uFrozen > 0.5 ? 0.96 : 0.88);
}
`;

// ── 4. 3D Tactical Markup & Volumetric 3D EW Jammer Dome Shader ───────────

const OVERLAY_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // x = patternMode (0=solid, 1=dashed, 2=hatchLOS, 3=ewDome), y = alphaWeight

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
  mat3 nMat = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz);
  vNorm = normalize(nMat * aNorm);
  vCol = aCol;
  vMat = aMat;
  gl_Position = uMvp * vec4(aPos, 1.0);
}
`;

const OVERLAY_FRAG = PRECISION_HEADER + `
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;

uniform vec3 uEyePos;
uniform float uTime;
uniform float uAlpha;

void main() {
  float mode = vMat.x;
  float a = vMat.y * uAlpha;
  vec3 col = vCol;

  if (mode > 2.5) {
    // Volumetric 3D Violet EW Jammer Dome with upward-traveling interference waves & Fresnel rim
    vec3 N = normalize(vNorm);
    vec3 V = normalize(uEyePos - vWorldPos);
    float rim = pow(1.0 - abs(dot(N, V)), 2.2);
    float scan = sin(vLocalPos.y * 14.0 - uTime * 5.2) * 0.5 + 0.5;
    float grid = step(0.90, fract(vLocalPos.x * 2.4)) + step(0.90, fract(vLocalPos.z * 2.4));
    float band = smoothstep(0.68, 0.98, scan) * 0.35 + clamp(grid, 0.0, 1.0) * 0.14;
    a *= clamp(0.10 + rim * 0.58 + band, 0.06, 0.78);
    col = mix(vCol, vec3(0.88, 0.72, 1.0), rim * 0.55 + band * 0.4);
  } else if (mode > 1.5) {
    // Diagonal hatched LOS-blocked pattern
    float stripe = fract((vWorldPos.x + vWorldPos.z) * 2.6 - uTime * 0.35);
    if (stripe > 0.38) discard;
    a *= 0.85;
  } else if (mode > 0.5) {
    // Animated dashed tactical depth envelope
    float dash = fract((vWorldPos.x - vWorldPos.z) * 1.4 - uTime * 0.6);
    if (dash > 0.52) discard;
  }

  gl_FragColor = vec4(col, a);
}
`;

function compileShader(gl, type, src, label) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown';
    gl.deleteShader(sh);
    throw new Error(`[shaders3d] Failed to compile ${label}: ${log}`);
  }
  return sh;
}

function linkProgram(gl, vsSrc, fsSrc, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc, `${label}:VS`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc, `${label}:FS`);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown';
    gl.deleteProgram(prog);
    throw new Error(`[shaders3d] Failed to link ${label}: ${log}`);
  }
  return prog;
}

function queryLocations(gl, prog, attribs, uniforms) {
  const loc = { prog, a: {}, u: {} };
  for (const name of attribs) loc.a[name] = gl.getAttribLocation(prog, name);
  for (const name of uniforms) loc.u[name] = gl.getUniformLocation(prog, name);
  return loc;
}

export class ShaderSuite3D {
  constructor(gl) {
    this.gl = gl;
    this.pbr = queryLocations(
      gl,
      linkProgram(gl, PBR_VERT, PBR_FRAG, 'pbrMain'),
      ['aPos', 'aNorm', 'aCol', 'aMat'],
      [
        'uMvp', 'uModel', 'uLightVp', 'uEyePos', 'uLightDir', 'uLightCol',
        'uSkyCol', 'uGroundCol', 'uFogCol', 'uFogStart', 'uFogEnd',
        'uTint', 'uEmissive', 'uFlir', 'uUseShadow', 'uShadowMap',
        'uShadowTexel', 'uAlpha', 'uTime', 'uScar0', 'uScar1', 'uScar2', 'uScar3'
      ]
    );

    this.shadow = queryLocations(
      gl,
      linkProgram(gl, SHADOW_VERT, SHADOW_FRAG, 'shadowDepth'),
      ['aPos'],
      ['uLightMvp']
    );

    this.water = queryLocations(
      gl,
      linkProgram(gl, WATER_VERT, WATER_FRAG, 'waterRiver'),
      ['aPos', 'aNorm', 'aCol', 'aMat'],
      [
        'uMvp', 'uModel', 'uEyePos', 'uLightDir', 'uLightCol',
        'uSkyCol', 'uFogCol', 'uFogStart', 'uFogEnd', 'uTime', 'uFlir', 'uFrozen'
      ]
    );

    this.overlay = queryLocations(
      gl,
      linkProgram(gl, OVERLAY_VERT, OVERLAY_FRAG, 'tacticalOverlay'),
      ['aPos', 'aNorm', 'aCol', 'aMat'],
      ['uMvp', 'uModel', 'uEyePos', 'uTime', 'uAlpha']
    );

    // Shadow Map Framebuffer (1024x1024 RGBA packed depth + renderbuffer depth)
    this.shadowSize = 1024;
    this.shadowFbo = null;
    this.shadowTex = null;
    this.shadowRbo = null;
    this._initShadowTarget(gl);
  }

  _initShadowTarget(gl) {
    try {
      const sz = this.shadowSize;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, sz, sz, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const rbo = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rbo);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, sz, sz);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rbo);

      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);

      if (status === gl.FRAMEBUFFER_COMPLETE) {
        this.shadowFbo = fbo;
        this.shadowTex = tex;
        this.shadowRbo = rbo;
      } else {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        gl.deleteRenderbuffer(rbo);
      }
    } catch {
      this.shadowFbo = null;
    }
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    for (const s of [this.pbr, this.shadow, this.water, this.overlay]) {
      if (s?.prog) gl.deleteProgram(s.prog);
    }
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    if (this.shadowTex) gl.deleteTexture(this.shadowTex);
    if (this.shadowRbo) gl.deleteRenderbuffer(this.shadowRbo);
    this.shadowFbo = null;
    this.shadowTex = null;
    this.shadowRbo = null;
  }
}

export const SHADER_SOURCES = {
  PBR_VERT,
  PBR_FRAG,
  SHADOW_VERT,
  SHADOW_FRAG,
  WATER_VERT,
  WATER_FRAG,
  OVERLAY_VERT,
  OVERLAY_FRAG
};

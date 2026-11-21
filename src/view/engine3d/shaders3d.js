// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Ultra 3D WebGL2/WebGL1 Military Shader Suite
// Multi-Pass Pipeline:
//   1) shadowDepth      — 2048x2048 directional shadow-map depth pass (RG16)
//   2) pbrMain          — PBR-lite + 2048 PCF 3x3 Shadows + Cloud Shadows +
//                         4 Live Dynamic Point Lights + Reflective Puddles +
//                         4 Local Burn Scars + True 3D Thermal FLIR
//   3) waterRiver       — Multi-wave river, Fresnel sky/fire reflection,
//                         expanding splash rings & animated bank/pier foam
//   4) tacticalOverlay  — 3D contours, dashed depth, LOS hatch, 3D arrow & EW domes
//   5) postExtract/Blur/Composite — HDR Bloom + Depth/Edge SSAO + ACES Filmic!
// ═══════════════════════════════════════════════════════════════════════════

const PRECISION_HEADER = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

// ── 1. Ultra PBR Military Shader + 2048 PCF Shadows + Cloud Shadows + 4 Dynamic Lights ──

const PBR_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // x = specularity/metalness (>0.88 = reflective puddle), y = thermalHeat (0..1)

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

const PBR_FRAG = PRECISION_HEADER + `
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

// Up to 4 local-space battle scar decals: xyz = local center, w = radius
uniform vec4 uScar0;
uniform vec4 uScar1;
uniform vec4 uScar2;
uniform vec4 uScar3;

// Up to 4 live world-space dynamic point lights (explosions, muzzle flashes, burning ruins!)
uniform vec4 uDynPos0; // xyz = worldPos, w = radius (>0 active)
uniform vec3 uDynCol0;
uniform vec4 uDynPos1;
uniform vec3 uDynCol1;
uniform vec4 uDynPos2;
uniform vec3 uDynCol2;
uniform vec4 uDynPos3;
uniform vec3 uDynCol3;

float unpackDepth(vec4 rgba) {
  return rgba.r + rgba.g / 255.0;
}

float calcShadow(vec4 lp, float ndl) {
  if (uUseShadow < 0.5) return 1.0;
  vec3 proj = lp.xyz / max(lp.w, 0.0001) * 0.5 + 0.5;
  if (proj.x < 0.01 || proj.x > 0.99 || proj.y < 0.01 || proj.y > 0.99 || proj.z > 0.995) {
    return 1.0;
  }
  float bias = max(0.0022 * (1.0 - ndl), 0.0009);
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      vec2 uv = proj.xy + vec2(float(x), float(y)) * uShadowTexel;
      float mapD = unpackDepth(texture2D(uShadowMap, uv));
      lit += (proj.z - bias <= mapD) ? 1.0 : 0.28;
    }
  }
  return lit / 9.0;
}

// Procedural drifting cloud shadows sweeping across the frontline terrain
float calcCloudShadow(vec2 xz, float t) {
  vec2 uv = xz * 0.095 + vec2(t * 0.055, t * 0.028);
  float c1 = sin(uv.x * 2.1 + cos(uv.y * 1.7));
  float c2 = cos(uv.x * 1.3 - uv.y * 2.4 + sin(uv.x * 0.9));
  float cloud = (c1 + c2) * 0.25 + 0.5;
  return mix(0.76, 1.04, smoothstep(0.22, 0.78, cloud));
}

// Subtle procedural surface micro-detail (eliminates flat plastic look on soil, concrete & steel)
float surfaceGrain(vec3 wp) {
  float g1 = sin(wp.x * 9.5 + wp.z * 7.3) * cos(wp.z * 11.1 - wp.y * 8.4);
  float g2 = sin(wp.x * 23.0 - wp.z * 19.0 + wp.y * 15.0);
  return 0.95 + (g1 * 0.032 + g2 * 0.018);
}

void applyScar(vec4 scar, inout vec3 albedo, inout float heatBoost, inout float emberGlow) {
  if (scar.w <= 0.001) return;
  float d = length(vLocalPos - scar.xyz);
  if (d < scar.w) {
    float k = 1.0 - d / scar.w;
    albedo = mix(albedo, vec3(0.045, 0.038, 0.038), clamp(k * 1.5, 0.0, 0.94));
    float rim = smoothstep(0.32, 0.86, k) * (0.72 + 0.28 * sin(uTime * 8.5 + d * 13.0));
    emberGlow = max(emberGlow, rim * 1.25);
    heatBoost = max(heatBoost, k * 0.96);
  }
}

vec3 addPointLight(vec4 lp, vec3 lc, vec3 wp, vec3 N, vec3 V, vec3 albedo, float specStr) {
  if (lp.w <= 0.01) return vec3(0.0);
  vec3 toL = lp.xyz - wp;
  float dist = length(toL);
  if (dist >= lp.w) return vec3(0.0);
  vec3 L = toL / max(dist, 0.001);
  float atten = 1.0 - dist / lp.w;
  atten = atten * atten;
  float ndl = max(dot(N, L), 0.14);
  vec3 H = normalize(L + V);
  float sp = pow(max(dot(N, H), 0.0), 24.0) * (0.25 + specStr * 0.75);
  return (albedo * ndl + vec3(sp)) * lc * atten;
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 H = normalize(L + V);

  vec3 albedo = vCol * uTint * surfaceGrain(vWorldPos);

  // Stage 6 Visual Polish: Organic multi-octave steppe/soil/grass variation on matte horizontal ground!
  float isGround = step(0.84, N.y) * (1.0 - smoothstep(0.16, 0.30, vMat.x));
  if (isGround > 0.01) {
    vec2 gp = vWorldPos.xz;
    float macro1 = sin(gp.x * 0.24 + cos(gp.y * 0.19) * 1.6) * cos(gp.y * 0.27 - sin(gp.x * 0.17) * 1.4);
    float macro2 = sin(gp.x * 0.78 + gp.y * 0.62) * 0.5 + cos(gp.x * 0.53 - gp.y * 0.89) * 0.5;
    float fine = sin(gp.x * 3.7 + cos(gp.y * 4.1)) * cos(gp.y * 3.9 - gp.x * 2.1);
    float patchDry = clamp(macro1 * 0.5 + 0.5, 0.0, 1.0);
    float patchMud = clamp(macro2 * 0.5 + 0.5, 0.0, 1.0);
    vec3 dryGrass = albedo * vec3(1.10, 1.04, 0.86);
    vec3 richSoil = albedo * vec3(0.84, 0.80, 0.72);
    vec3 organic = mix(albedo, dryGrass, patchDry * 0.28);
    organic = mix(organic, richSoil, smoothstep(0.62, 0.95, patchMud) * 0.24);
    organic *= (0.96 + fine * 0.045);
    albedo = mix(albedo, organic, isGround);
  }
  float heatBoost = 0.0;
  float emberGlow = 0.0;
  applyScar(uScar0, albedo, heatBoost, emberGlow);
  applyScar(uScar1, albedo, heatBoost, emberGlow);
  applyScar(uScar2, albedo, heatBoost, emberGlow);
  applyScar(uScar3, albedo, heatBoost, emberGlow);

  float ndl = max(dot(N, L), 0.0);
  float shadow = calcShadow(vLightPos, ndl);
  float clouds = calcCloudShadow(vWorldPos.xz, uTime);
  float sunVis = shadow * clouds;

  // Hemisphere skylight + subtle bounce light from sun-facing ground
  float hemi = 0.5 + 0.5 * N.y;
  float backFill = max(dot(N, normalize(vec3(-L.x, 0.35, -L.z))), 0.0) * 0.18;
  vec3 ambient = mix(uGroundCol, uSkyCol, hemi) + uSkyCol * backFill;

  // Specular + reflective mud puddles (vMat.x > 0.88)
  float specPow = mix(12.0, 56.0, vMat.x);
  float specStrength = mix(0.08, 0.68, vMat.x);
  float spec = pow(max(dot(N, H), 0.0), specPow) * specStrength * sunVis * step(0.01, ndl);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float rim = fresnel * 0.24;

  // Reflective rainwater puddle sky-glint on wet dirt/asphalt roads
  float isPuddle = smoothstep(0.86, 0.95, vMat.x) * step(0.85, N.y);
  vec3 puddleSky = mix(uSkyCol * 0.85, uLightCol * 0.95, pow(max(dot(reflect(-V, N), L), 0.0), 16.0));
  albedo = mix(albedo, mix(albedo, puddleSky, 0.52 + fresnel * 0.38), isPuddle);

  vec3 col = albedo * (ambient + uLightCol * ndl * sunVis) + uLightCol * spec + uSkyCol * rim;

  // Add 4 dynamic frontline point lights (explosions, muzzle flashes & burning rooms casting glow on nearby walls!)
  col += addPointLight(uDynPos0, uDynCol0, vWorldPos, N, V, albedo, vMat.x);
  col += addPointLight(uDynPos1, uDynCol1, vWorldPos, N, V, albedo, vMat.x);
  col += addPointLight(uDynPos2, uDynCol2, vWorldPos, N, V, albedo, vMat.x);
  col += addPointLight(uDynPos3, uDynCol3, vWorldPos, N, V, albedo, vMat.x);

  // HDR emissive boost (triggers warm bloom halo on fires, flashes & lit windows!)
  if (uEmissive > 0.01) {
    col = mix(col, albedo * (1.28 + uEmissive * 0.45), clamp(uEmissive, 0.0, 1.0));
  }
  // Auto-bloom hot burning building window interiors / coals (thermalHeat > 0.90 + warm orange hue)
  float isHotFire = smoothstep(0.87, 0.96, vMat.y) * smoothstep(0.50, 0.78, vCol.r) * (1.0 - smoothstep(0.45, 0.75, vCol.b));
  if (isHotFire > 0.01) {
    float flick = 0.84 + 0.16 * sin(uTime * 11.0 + vWorldPos.x * 5.0 + vWorldPos.z * 7.0);
    col += vec3(1.15, 0.48, 0.10) * (isHotFire * flick * 0.85);
  }
  if (emberGlow > 0.01) {
    col += vec3(1.35, 0.46, 0.08) * emberGlow;
  }

  // Atmospheric golden-hour distance haze
  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.82);

  if (uFlir > 0.5) {
    float geoShade = 0.14 + 0.16 * ndl + 0.12 * rim;
    float thermal = clamp(geoShade + (vMat.y + heatBoost) * 0.82 + uEmissive * 0.65, 0.06, 1.0);
    vec3 flirCol = mix(vec3(0.05, 0.08, 0.12), vec3(0.97, 0.99, 1.0), thermal);
    col = mix(flirCol, vec3(0.06, 0.08, 0.11), fogF * 0.55);
  } else {
    // Warm sunlit aerial scatter tint in distance fog
    float sunAlign = pow(max(dot(-V, L), 0.0), 4.0);
    vec3 hazeCol = mix(uFogCol, uLightCol * 0.48, sunAlign * 0.35);
    col = mix(col, hazeCol, fogF);
  }

  gl_FragColor = vec4(col, uAlpha);
}
`;

// ── 2. Shadow Map Depth-Only Shader (RG16 Depth Packing) ──────────────────

const SHADOW_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
uniform mat4 uLightMvp;
void main() {
  gl_Position = uLightMvp * vec4(aPos, 1.0);
}
`;

const SHADOW_FRAG = PRECISION_HEADER + `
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

// ── 3. Animated Live Ultra 3D River Shader (Waves, Fire/Sky Reflection, Splash Rings & Foam) ──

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
  float w1 = sin(wp.x * 2.0 + uTime * 2.3 + wp.z * 0.75) * 0.030;
  float w2 = cos(wp.z * 2.8 - uTime * 1.85 + wp.x * 1.05) * 0.022;
  wp.y += (w1 + w2) * (1.0 - aMat.x * 0.35);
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
uniform vec4 uDynPos0;
uniform vec3 uDynCol0;
uniform vec4 uSplash0; // xy = world xz, z = age (0..1), w = active

void main() {
  vec2 p = vWorldPos.xz;
  float r1 = sin(p.x * 4.8 + uTime * 2.6 + sin(p.y * 2.4)) * 0.5 + 0.5;
  float r2 = cos(p.y * 5.6 - uTime * 2.1 + p.x * 1.6) * 0.5 + 0.5;
  float r3 = sin((p.x + p.y) * 8.2 + uTime * 3.4) * 0.5 + 0.5;
  float wave = r1 * 0.45 + r2 * 0.35 + r3 * 0.20;

  // Expanding concentric water ripple ring from impacts / shrapnel splashes!
  float splashFoam = 0.0;
  vec2 splashN = vec2(0.0);
  if (uSplash0.w > 0.5) {
    vec2 sd = p - uSplash0.xy;
    float sDist = length(sd);
    float ringR = uSplash0.z * 4.2;
    float band = exp(-abs(sDist - ringR) * 3.4) * (1.0 - uSplash0.z);
    splashFoam = band * 0.92;
    splashN = normalize(sd + vec2(0.0001)) * band * 0.42;
  }

  vec3 N = normalize(vec3(
    (r1 - 0.5) * 0.20 + (r3 - 0.5) * 0.09 + splashN.x,
    1.0,
    (r2 - 0.5) * 0.20 + (r3 - 0.5) * 0.09 + splashN.y
  ));
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
  float spec = pow(max(dot(N, H), 0.0), 64.0) * 1.05;
  float broadGlint = pow(max(dot(N, H), 0.0), 14.0) * 0.24;

  // Animated organic bank & bridge-pier foam (smooth vertex-interpolated, zero blocky tile seams!)
  float foamWave = sin(p.x * 5.2 + p.y * 4.3 - uTime * 2.9) * 0.14 + cos(p.x * 3.1 - uTime * 1.9) * 0.08;
  float foamBand = smoothstep(0.46, 0.92, vMat.x + foamWave * smoothstep(0.05, 0.35, vMat.x));

  vec3 deepCol = mix(vCol * 0.72, vCol * 1.18, wave * 0.42);
  vec3 skyRefl = mix(uSkyCol * 0.76, uLightCol * 0.60, broadGlint);
  vec3 waterCol = mix(deepCol, skyRefl, clamp(fresnel * 0.62, 0.08, 0.72)) + uLightCol * spec;

  // Warm orange fire/explosion reflection dancing on the river ripples!
  if (uDynPos0.w > 0.01) {
    vec3 toF = uDynPos0.xyz - vWorldPos;
    float fd = length(toF);
    float fAtten = clamp(1.0 - fd / (uDynPos0.w * 1.6), 0.0, 1.0);
    vec3 Hf = normalize(normalize(toF) + V);
    float fSpec = pow(max(dot(N, Hf), 0.0), 20.0);
    waterCol += uDynCol0 * (fAtten * fAtten * (0.30 + fSpec * 1.25));
  }

  waterCol = mix(waterCol, vec3(0.80, 0.88, 0.92), clamp(foamBand * 0.46 + splashFoam, 0.0, 0.88));

  if (uFrozen > 0.5) {
    waterCol = mix(vec3(0.56, 0.70, 0.80), vec3(0.80, 0.90, 0.96), wave * 0.35 + foamBand * 0.3);
  }

  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.8);
  vec3 col = mix(waterCol, uFogCol, fogF);

  if (uFlir > 0.5) {
    float fLum = 0.08 + foamBand * 0.07 + wave * 0.03;
    col = vec3(fLum * 0.85, fLum * 0.95, fLum * 1.1);
  }

  gl_FragColor = vec4(col, uFrozen > 0.5 ? 0.96 : 0.86);
}
`;

// ── 4. 3D Tactical Markup, 3D Glowing Guide Arc & Volumetric EW Dome Shader ──

const OVERLAY_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // x = patternMode (0=solid, 1=dashed, 2=hatchLOS, 3=ewDome, 4=flowArc), y = alphaWeight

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

  if (mode > 3.5) {
    // Glowing animated flow pulse for 3D airborne Step-2 arrow & supply arcs!
    float pulse = 0.65 + 0.35 * sin((vWorldPos.x + vWorldPos.z) * 3.5 - uTime * 7.5);
    col = vCol * (1.15 + pulse * 0.45);
    a *= clamp(0.62 + pulse * 0.35, 0.25, 0.95);
  } else if (mode > 2.5) {
    vec3 N = normalize(vNorm);
    vec3 V = normalize(uEyePos - vWorldPos);
    float rim = pow(1.0 - abs(dot(N, V)), 2.2);
    float scan = sin(vLocalPos.y * 14.0 - uTime * 5.2) * 0.5 + 0.5;
    float grid = step(0.90, fract(vLocalPos.x * 2.4)) + step(0.90, fract(vLocalPos.z * 2.4));
    float band = smoothstep(0.68, 0.98, scan) * 0.35 + clamp(grid, 0.0, 1.0) * 0.14;
    a *= clamp(0.10 + rim * 0.58 + band, 0.06, 0.78);
    col = mix(vCol, vec3(0.88, 0.72, 1.0), rim * 0.55 + band * 0.4);
  } else if (mode > 1.5) {
    float stripe = fract((vWorldPos.x + vWorldPos.z) * 2.6 - uTime * 0.35);
    if (stripe > 0.38) discard;
    a *= 0.85;
  } else if (mode > 0.5) {
    float dash = fract((vWorldPos.x - vWorldPos.z) * 1.4 - uTime * 0.6);
    if (dash > 0.52) discard;
  }

  gl_FragColor = vec4(col, a);
}
`;

// ── 5. Multi-Pass Ultra 3D Post-Processing (HDR Bloom + SSAO + ACES Filmic) ──

const POST_VERT = PRECISION_HEADER + `
attribute vec2 aQuadPos;
varying vec2 vUv;
void main() {
  vUv = aQuadPos * 0.5 + 0.5;
  gl_Position = vec4(aQuadPos, 0.0, 1.0);
}
`;

const BLOOM_EXTRACT_FRAG = PRECISION_HEADER + `
varying vec2 vUv;
uniform sampler2D uSceneTex;
uniform float uThreshold;

void main() {
  vec3 col = texture2D(uSceneTex, vUv).rgb;
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // Soft knee bright pass for fires, explosions, embers, lit windows & cyan/violet FX
  float contrib = smoothstep(uThreshold, uThreshold + 0.38, luma);
  // Warm fire boost
  float fireBoost = max(0.0, col.r - col.b * 1.15) * 0.35;
  gl_FragColor = vec4(col * clamp(contrib + fireBoost * contrib, 0.0, 1.4), 1.0);
}
`;

const BLOOM_BLUR_FRAG = PRECISION_HEADER + `
varying vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uDir; // (texelX, 0) or (0, texelY)

void main() {
  vec3 acc = texture2D(uTex, vUv).rgb * 0.227027;
  acc += texture2D(uTex, vUv + uDir * 1.3846).rgb * 0.316216;
  acc += texture2D(uTex, vUv - uDir * 1.3846).rgb * 0.316216;
  acc += texture2D(uTex, vUv + uDir * 3.2307).rgb * 0.070270;
  acc += texture2D(uTex, vUv - uDir * 3.2307).rgb * 0.070270;
  gl_FragColor = vec4(acc, 1.0);
}
`;

const POST_COMPOSITE_FRAG = PRECISION_HEADER + `
varying vec2 vUv;
uniform sampler2D uSceneTex;
uniform sampler2D uBloomTex;
uniform sampler2D uDepthTex;
uniform vec2 uTexelSize;
uniform float uHasDepth;
uniform float uBloomStrength;
uniform float uFlir;
uniform float uAnalogGlitch;
uniform float uTime;

vec3 acesFilm(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

float linearizeDepth(float d) {
  float nearP = 0.35;
  float farP = 140.0;
  float z = d * 2.0 - 1.0;
  return (2.0 * nearP * farP) / max(0.001, farP + nearP - z * (farP - nearP));
}

void main() {
  vec2 uv = vUv;
  // Optional brief analog FPV static tear right at drone impact / EW jam!
  if (uAnalogGlitch > 0.01) {
    float tear = sin(uv.y * 140.0 + uTime * 65.0) * 0.012 * uAnalogGlitch;
    uv.x = clamp(uv.x + tear, 0.0, 1.0);
  }

  vec3 scene = texture2D(uSceneTex, uv).rgb;
  vec3 bloom = texture2D(uBloomTex, uv).rgb;

  // Screen-Space Ambient Occlusion (SSAO): true 8-tap depth crevice darkening on WebGL2!
  float ao = 1.0;
  if (uHasDepth > 0.5 && uFlir < 0.5) {
    float centerD = texture2D(uDepthTex, uv).r;
    if (centerD < 0.998) {
      float linC = linearizeDepth(centerD);
      float occ = 0.0;
      float rad = 2.4;
      vec2 offs[8];
      offs[0] = vec2( 1.0,  0.0);
      offs[1] = vec2(-1.0,  0.0);
      offs[2] = vec2( 0.0,  1.0);
      offs[3] = vec2( 0.0, -1.0);
      offs[4] = vec2( 0.7,  0.7);
      offs[5] = vec2(-0.7,  0.7);
      offs[6] = vec2( 0.7, -0.7);
      offs[7] = vec2(-0.7, -0.7);
      for (int i = 0; i < 8; i++) {
        float sd = texture2D(uDepthTex, uv + offs[i] * uTexelSize * rad).r;
        float linS = linearizeDepth(sd);
        float diff = linC - linS;
        if (diff > 0.06 && diff < 1.35) {
          occ += smoothstep(0.06, 0.65, diff) * (1.0 - smoothstep(0.65, 1.35, diff));
        }
      }
      ao = clamp(1.0 - (occ / 8.0) * 0.50, 0.56, 1.0);
    }
  }

  vec3 col = scene * ao;
  if (uFlir < 0.5) {
    col += bloom * uBloomStrength;
    // ACES Filmic Tone Mapping + rich golden-hour frontline contrast
    col = acesFilm(col * 1.15);
    // Subtle lens vignette focusing eye on the battlefield center
    vec2 vig = (uv - 0.5) * 1.44;
    float vAmt = clamp(1.0 - dot(vig, vig) * 0.20, 0.76, 1.0);
    col *= vAmt;
  } else {
    // Crisp thermal bloom on white-hot engines/fires without altering WHOT palette
    col = clamp(col + bloom * (uBloomStrength * 0.35), 0.0, 1.0);
  }

  if (uAnalogGlitch > 0.01) {
    float grain = fract(sin(dot(uv * 240.0 + uTime * 31.0, vec2(12.9898, 78.233))) * 43758.5453);
    col = mix(col, vec3(grain), uAnalogGlitch * 0.52);
  }

  gl_FragColor = vec4(col, 1.0);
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
    this.isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

    this.pbr = queryLocations(
      gl,
      linkProgram(gl, PBR_VERT, PBR_FRAG, 'pbrMain'),
      ['aPos', 'aNorm', 'aCol', 'aMat'],
      [
        'uMvp', 'uModel', 'uLightVp', 'uEyePos', 'uLightDir', 'uLightCol',
        'uSkyCol', 'uGroundCol', 'uFogCol', 'uFogStart', 'uFogEnd',
        'uTint', 'uEmissive', 'uFlir', 'uUseShadow', 'uShadowMap',
        'uShadowTexel', 'uAlpha', 'uTime',
        'uScar0', 'uScar1', 'uScar2', 'uScar3',
        'uDynPos0', 'uDynCol0', 'uDynPos1', 'uDynCol1',
        'uDynPos2', 'uDynCol2', 'uDynPos3', 'uDynCol3'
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
        'uSkyCol', 'uFogCol', 'uFogStart', 'uFogEnd', 'uTime', 'uFlir', 'uFrozen',
        'uDynPos0', 'uDynCol0', 'uSplash0'
      ]
    );

    this.overlay = queryLocations(
      gl,
      linkProgram(gl, OVERLAY_VERT, OVERLAY_FRAG, 'tacticalOverlay'),
      ['aPos', 'aNorm', 'aCol', 'aMat'],
      ['uMvp', 'uModel', 'uEyePos', 'uTime', 'uAlpha']
    );

    // Multi-Pass Post-Processing Programs (HDR Bloom + Depth SSAO + ACES Filmic)
    this.postExtract = queryLocations(
      gl,
      linkProgram(gl, POST_VERT, BLOOM_EXTRACT_FRAG, 'bloomExtract'),
      ['aQuadPos'],
      ['uSceneTex', 'uThreshold']
    );
    this.postBlur = queryLocations(
      gl,
      linkProgram(gl, POST_VERT, BLOOM_BLUR_FRAG, 'bloomBlur'),
      ['aQuadPos'],
      ['uTex', 'uDir']
    );
    this.postComposite = queryLocations(
      gl,
      linkProgram(gl, POST_VERT, POST_COMPOSITE_FRAG, 'postComposite'),
      ['aQuadPos'],
      ['uSceneTex', 'uBloomTex', 'uDepthTex', 'uTexelSize', 'uHasDepth', 'uBloomStrength', 'uFlir', 'uAnalogGlitch', 'uTime']
    );

    // Fullscreen quad VBO for post-processing
    this.quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    // Ultra 3D 2048x2048 Shadow Map Framebuffer (with automatic 1024 fallback)
    this.shadowSize = 2048;
    this.shadowFbo = null;
    this.shadowTex = null;
    this.shadowRbo = null;
    this._initShadowTarget(gl);

    // Post-processing FBOs (created lazily on first render & resized ONLY on dimension change)
    this.postReady = false;
    this.postW = 0;
    this.postH = 0;
    this.bloomW = 0;
    this.bloomH = 0;
    this.sceneFbo = null;
    this.sceneTex = null;
    this.sceneDepthTex = null;
    this.sceneDepthRbo = null;
    this.bloomFboA = null;
    this.bloomTexA = null;
    this.bloomFboB = null;
    this.bloomTexB = null;
  }

  _initShadowTarget(gl) {
    const trySize = (sz) => {
      try {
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

        const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindRenderbuffer(gl.RENDERBUFFER, null);
        if (ok) {
          this.shadowSize = sz;
          this.shadowFbo = fbo;
          this.shadowTex = tex;
          this.shadowRbo = rbo;
          return true;
        }
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(tex);
        gl.deleteRenderbuffer(rbo);
        return false;
      } catch {
        return false;
      }
    };
    if (!trySize(2048)) trySize(1024);
  }

  _disposePostTargets() {
    const gl = this.gl;
    if (!gl) return;
    for (const f of [this.sceneFbo, this.bloomFboA, this.bloomFboB]) {
      if (f) gl.deleteFramebuffer(f);
    }
    for (const t of [this.sceneTex, this.sceneDepthTex, this.bloomTexA, this.bloomTexB]) {
      if (t) gl.deleteTexture(t);
    }
    if (this.sceneDepthRbo) gl.deleteRenderbuffer(this.sceneDepthRbo);
    this.sceneFbo = this.bloomFboA = this.bloomFboB = null;
    this.sceneTex = this.sceneDepthTex = this.bloomTexA = this.bloomTexB = null;
    this.sceneDepthRbo = null;
    this.postReady = false;
  }

  ensurePostTargets(w, h) {
    const gl = this.gl;
    if (!gl || w < 4 || h < 4) return false;
    if (this.postReady && this.postW === w && this.postH === h) return true;
    this._disposePostTargets();

    const makeColorTex = (tw, th) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return tex;
    };

    try {
      // 1. Main Scene FBO (Color + Depth Texture on WebGL2 for real SSAO, or Depth RBO fallback)
      const sceneTex = makeColorTex(w, h);
      const sceneFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);

      let depthTex = null;
      let depthRbo = null;
      if (this.isWebGL2) {
        depthTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, depthTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
          gl.deleteTexture(depthTex);
          depthTex = null;
        }
      }
      if (!depthTex) {
        depthRbo = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, depthRbo);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRbo);
      }

      const sceneOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

      // 2. Half-Resolution Ping-Pong Bloom FBOs
      const bw = Math.max(2, w >> 1);
      const bh = Math.max(2, h >> 1);
      const bloomTexA = makeColorTex(bw, bh);
      const bloomFboA = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFboA);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomTexA, 0);
      const bloomAOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

      const bloomTexB = makeColorTex(bw, bh);
      const bloomFboB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFboB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomTexB, 0);
      const bloomBOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);

      if (sceneOk && bloomAOk && bloomBOk) {
        this.sceneFbo = sceneFbo;
        this.sceneTex = sceneTex;
        this.sceneDepthTex = depthTex;
        this.sceneDepthRbo = depthRbo;
        this.bloomFboA = bloomFboA;
        this.bloomTexA = bloomTexA;
        this.bloomFboB = bloomFboB;
        this.bloomTexB = bloomTexB;
        this.postW = w;
        this.postH = h;
        this.bloomW = bw;
        this.bloomH = bh;
        this.postReady = true;
        return true;
      }

      // Cleanup partial targets
      this.sceneFbo = sceneFbo; this.sceneTex = sceneTex; this.sceneDepthTex = depthTex; this.sceneDepthRbo = depthRbo;
      this.bloomFboA = bloomFboA; this.bloomTexA = bloomTexA; this.bloomFboB = bloomFboB; this.bloomTexB = bloomTexB;
      this._disposePostTargets();
      return false;
    } catch {
      this._disposePostTargets();
      return false;
    }
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    this._disposePostTargets();
    for (const s of [this.pbr, this.shadow, this.water, this.overlay, this.postExtract, this.postBlur, this.postComposite]) {
      if (s?.prog) gl.deleteProgram(s.prog);
    }
    if (this.quadBuf) gl.deleteBuffer(this.quadBuf);
    if (this.shadowFbo) gl.deleteFramebuffer(this.shadowFbo);
    if (this.shadowTex) gl.deleteTexture(this.shadowTex);
    if (this.shadowRbo) gl.deleteRenderbuffer(this.shadowRbo);
    this.shadowFbo = this.shadowTex = this.shadowRbo = this.quadBuf = null;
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
  OVERLAY_FRAG,
  POST_VERT,
  BLOOM_EXTRACT_FRAG,
  BLOOM_BLUR_FRAG,
  POST_COMPOSITE_FRAG
};

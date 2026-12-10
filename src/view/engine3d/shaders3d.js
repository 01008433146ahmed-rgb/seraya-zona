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
uniform vec2 uCutaway; // x = local max height in meters (e.g. 0.45), y = active (0 or 1)

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;
varying vec4 vLightPos;
varying float vCutRim;

void main() {
  vec3 pos = aPos;
  vCutRim = 0.0;
  if (uCutaway.y > 0.5) {
    float cutY = uCutaway.x;
    vCutRim = smoothstep(cutY - 0.08, cutY + 0.005, pos.y);
    pos.y = min(pos.y, cutY);
  }
  vec4 wp = uModel * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vLocalPos = pos;
  mat3 nMat = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz);
  vNorm = normalize(nMat * aNorm);
  vCol = aCol;
  vMat = aMat;
  vLightPos = uLightVp * wp;
  gl_Position = uMvp * vec4(pos, 1.0);
}
`;

const PBR_FRAG = PRECISION_HEADER + `
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vMat;
varying vec4 vLightPos;
varying float vCutRim;

uniform vec3 uEyePos;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uSkyCol;
uniform vec3 uGroundCol;
uniform vec3 uFogCol;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec4 uMapBounds; // xy = min world XZ (0,0), zw = max world XZ (mapW, mapH)
uniform vec3 uTint;
uniform float uEmissive;
uniform float uFlir;
uniform float uUseShadow;
uniform sampler2D uShadowMap;
uniform sampler2D uTex0;  // Concrete (terrain) or Armor Steel (uMatHint=1)
uniform sampler2D uNorm0;
uniform sampler2D uTex1;  // Wet Frontline Asphalt
uniform sampler2D uNorm1;
uniform sampler2D uTex2;  // Raw Donbas Soil & Autumn Stubble
uniform sampler2D uNorm2;
uniform float uHasTextures;
uniform float uMatHint; // 0.0 = terrain/buildings/roads, 1.0 = armored vehicles/units
uniform float uShadowTexel;
uniform float uAlpha;
uniform float uTime;
uniform float uCanyonShadow;
uniform vec3 uRearZoneDim; // x = rearStartZ, y = rearEndZ, z = dimStrength (0..1)
// Smooth camera-ray occlusion fade for buildings, trees & poles blocking Duel Cam / 360° Flyover
uniform vec4 uOcclStart; // xyz = camera eye, w = fade strength (0..1)
uniform vec4 uOcclEnd;   // xyz = focus target, w = corridor radius in world units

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
      lit += (proj.z - bias <= mapD) ? 1.0 : 0.48;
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
  return mix(0.88, 1.03, smoothstep(0.22, 0.78, cloud));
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

vec3 addPointLight(vec4 lp, vec3 lc, vec3 wp, vec3 N, vec3 V, vec3 albedo, float glossVal) {
  if (lp.w <= 0.01) return vec3(0.0);
  vec3 toL = lp.xyz - wp;
  float dist = length(toL);
  if (dist >= lp.w) return vec3(0.0);
  vec3 L = toL / max(dist, 0.001);
  float atten = 1.0 - dist / lp.w;
  atten = atten * atten;
  float ndl = max(dot(N, L), 0.14);
  vec3 H = normalize(L + V);
  // Crisp wet-puddle specular glint driven by textured smoothness (1 - rough) so flashlight & muzzle flashes shimmer on wet asphalt!
  float specExp = mix(16.0, 72.0, glossVal * glossVal);
  float specGain = mix(0.12, 1.35, glossVal * glossVal);
  float sp = pow(max(dot(N, H), 0.0), specExp) * specGain;
  return (albedo * ndl + vec3(sp)) * lc * atten;
}

vec3 addPuddleLampRefl(vec4 lp, vec3 lc, vec3 wp, vec3 reflDir) {
  if (lp.w <= 0.01) return vec3(0.0);
  vec3 toLamp = lp.xyz - wp;
  float fDist = length(toLamp);
  float maxR = lp.w * 2.05;
  if (fDist >= maxR) return vec3(0.0);
  float fAtt = 1.0 - fDist / maxR;
  float fRefl = pow(max(dot(reflDir, toLamp / max(fDist, 0.001)), 0.0), 14.0);
  return lc * (fAtt * fAtt * (0.18 + fRefl * 0.78));
}

void sampleTriplanarPBR(
  sampler2D albTex,
  sampler2D nrmTex,
  vec3 pos,
  vec3 N,
  float scale,
  out vec3 outCol,
  out vec3 outBumpN,
  out float outRough
) {
  vec3 w = pow(abs(N), vec3(4.0));
  w /= max(w.x + w.y + w.z, 0.0001);

  vec2 uvX = pos.zy * scale;
  vec2 uvY = pos.xz * scale;
  vec2 uvZ = pos.xy * scale;

  vec3 cX = texture2D(albTex, uvX).rgb;
  vec3 cY = texture2D(albTex, uvY).rgb;
  vec3 cZ = texture2D(albTex, uvZ).rgb;
  outCol = cX * w.x + cY * w.y + cZ * w.z;

  vec4 nX = texture2D(nrmTex, uvX);
  vec4 nY = texture2D(nrmTex, uvY);
  vec4 nZ = texture2D(nrmTex, uvZ);
  outRough = nX.a * w.x + nY.a * w.y + nZ.a * w.z;

  vec3 tX = nX.xyz * 2.0 - 1.0;
  vec3 tY = nY.xyz * 2.0 - 1.0;
  vec3 tZ = nZ.xyz * 2.0 - 1.0;

  // World-space normal perturbation from seamless REPEAT triplanar normal maps
  vec3 wnX = vec3(N.x, tX.y, tX.x);
  vec3 wnY = vec3(tY.x, N.y, tY.y);
  vec3 wnZ = vec3(tZ.x, tZ.y, N.z);
  outBumpN = normalize(wnX * w.x + wnY * w.y + wnZ * w.z);
}

void main() {
  vec3 N = normalize(vNorm);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 H = normalize(L + V);

  // Smooth ray-segment occlusion fade: buildings/barriers/poles on camera->target corridor become translucent
  // without touching ground (y <= 0.34) or military units (uMatHint > 0.5)!
  if (uOcclStart.w > 0.01 && uMatHint < 0.5 && vWorldPos.y > 0.34) {
    vec3 ab = uOcclEnd.xyz - uOcclStart.xyz;
    float abLen2 = max(0.01, dot(ab, ab));
    float projT = dot(vWorldPos - uOcclStart.xyz, ab) / abLen2;
    float nearR0 = min(1.2, uOcclEnd.w * 0.65);
    float nearR1 = max(0.85, uOcclEnd.w * 1.15);
    float nearEye = 1.0 - smoothstep(nearR0, nearR1, length(vWorldPos.xz - uOcclStart.xz));
    float nearStage = (uOcclStart.w > 0.94 && uOcclEnd.w > 1.5)
      ? (1.0 - smoothstep(uOcclEnd.w * 0.62, uOcclEnd.w * 1.08, length(vWorldPos.xz - uOcclEnd.xz)))
      : 0.0;
    float corridor = 0.0;
    if (projT > -0.05 && projT < 0.92) {
      vec3 closest = uOcclStart.xyz + ab * clamp(projT, 0.0, 1.0);
      float distRay = length(vWorldPos.xz - closest.xz);
      corridor = 1.0 - smoothstep(uOcclEnd.w * 0.42, uOcclEnd.w, distRay);
    }
    float fade = max(max(corridor, nearEye), nearStage) * uOcclStart.w;
    if (fade > 0.06 && vWorldPos.y > 0.32) {
      if (fade > 0.78) discard;
      vec2 p = mod(floor(gl_FragCoord.xy), 4.0);
      float bayer = fract(dot(p, vec2(0.25, 0.0625)) * 4.0 + (p.x + p.y) * 0.13);
      if (bayer < fade * 0.98) discard;
    }
  }

  vec3 albedo = vCol * uTint;
  float rough = mix(0.88, 0.24, clamp(vMat.x, 0.0, 1.0));
  // Differentiate matte tactical cloth/vest (vMat.x <= 0.14), helmet dome, blued gunmetal (0.34..0.58),
  // dry matte masonry walls (uMatHint < 0.5, vMat.x < 0.48), architectural glass/metal (uMatHint < 0.5, vMat.x >= 0.48),
  // and damp slate street asphalt (wAsph) — 0 extra samplers!
  float isMatteGear = step(0.5, uMatHint) * (1.0 - smoothstep(0.11, 0.23, vMat.x));
  float isGunMetal = step(0.5, uMatHint) * smoothstep(0.32, 0.48, vMat.x) * (1.0 - smoothstep(0.24, 0.40, dot(vCol, vec3(0.333))));
  float isHelmetCrown = step(0.5, uMatHint) * smoothstep(0.68, 0.80, vLocalPos.y) * smoothstep(0.28, 0.82, N.y);
  float isArchGlassMetal = (1.0 - step(0.5, uMatHint)) * smoothstep(0.46, 0.56, vMat.x) * (1.0 - smoothstep(0.84, 0.90, vMat.x));
  float wallMatteMask = 0.0;
  float roadAsphaltMask = 0.0;
  // Distant anti-shimmer filter for far building windows/roofs & road stripes (ZERO extra samplers!)
  float camDist = length(uEyePos - vWorldPos);
  float distAntiShimmer = smoothstep(20.0, 58.0, camDist);

  // Textured PBR Albedo + Normal/Bump + Roughness Pipeline (Stage 5.17 Silver-Grey Material Separation!)
  if (uHasTextures > 0.5) {
    vec3 texC = vec3(1.0);
    vec3 bumpN = N;
    float texR = rough;

    if (uMatHint > 0.5) {
      // uTex0/uNorm0 = Rolled Military Armor Steel in object-space (weld seams, bolts, chips, oil streaks!)
      sampleTriplanarPBR(uTex0, uNorm0, vLocalPos, N, 0.95, texC, bumpN, texR);
      // Matte Cordura/Ripstop fabric weave micro-grain + subtle fabric cavity depth for infantry uniforms & vests (0 plastic sheen!)
      float clothWeave = 0.94 + 0.06 * sin(vLocalPos.x * 58.0 + vLocalPos.z * 52.0) * cos(vLocalPos.y * 64.0 - vLocalPos.x * 34.0);
      float clothCavity = 0.90 + 0.10 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 steelMod = mix(vec3(1.0), texC * 1.10, 0.88);
      vec3 matteMod = vec3(clothWeave * clothCavity) * mix(vec3(1.0), texC * 0.94, 0.26);
      albedo *= mix(steelMod, matteMod, isMatteGear);
      N = normalize(mix(N, bumpN, mix(0.52, 0.18, isMatteGear)));
      float steelRough = mix(rough, texR, 0.68);
      float matteRough = max(0.92, mix(0.91, texR, 0.14));
      rough = mix(steelRough, matteRough, isMatteGear);
      // Helmet composite shell catches a tighter cold overcast specular highlight than Cordura cloth
      rough = mix(rough, 0.44, isHelmetCrown * 0.72);

      // Realistic frontline dried mud & road splash caked onto lower hull & roadwheels (vLocalPos.y < 0.36)
      float mudNoise = sin(vLocalPos.x * 13.0 + vLocalPos.z * 11.0) * 0.5 + 0.5;
      float mudMask = smoothstep(0.36, 0.04, vLocalPos.y) * (0.42 + mudNoise * 0.46) * (1.0 - step(0.85, uEmissive));
      albedo = mix(albedo, vec3(0.18, 0.17, 0.15), clamp(mudMask * mix(0.62, 0.38, isMatteGear), 0.0, 0.62));
      rough = mix(rough, 0.95, clamp(mudMask * 0.65, 0.0, 0.65));
    } else if (isArchGlassMetal > 0.5) {
      // Smooth recessed window glass & sheet-metal roof vents/flashings: keep planar normal & crisp low roughness!
      sampleTriplanarPBR(uTex0, uNorm0, vWorldPos, N, 0.40, texC, bumpN, texR);
      albedo *= mix(vec3(1.0), texC * 1.04, 0.18);
      N = normalize(mix(N, bumpN, 0.07 * (1.0 - distAntiShimmer)));
      rough = clamp(mix(0.32, 0.14, smoothstep(0.50, 0.82, vMat.x)), 0.12, 0.36);
    } else if (abs(N.y) < 0.45 && vMat.x >= 0.08) {
      // Dry matte concrete, precast panel, plaster & brick walls: subtle architectural micro-grain (no noisy dark crack scribbles!), dry matte finish, soft plinth AO!
      wallMatteMask = 1.0;
      sampleTriplanarPBR(uTex0, uNorm0, vWorldPos, N, 0.62, texC, bumpN, texR);
      float nearRelief = 1.0 - smoothstep(4.5, 16.0, camDist);
      vec3 calmWallTex = mix(vec3(0.98), clamp(texC * 0.62 + vec3(0.38), 0.78, 1.08), 0.68);
      vec3 smoothWallTex = mix(calmWallTex, vec3(0.99), distAntiShimmer * 0.78);
      albedo *= mix(vec3(1.0), smoothWallTex, 0.36);
      N = normalize(mix(N, bumpN, (0.20 + 0.08 * nearRelief) * (1.0 - distAntiShimmer * 0.82)));
      rough = max(0.89, mix(mix(rough, texR, 0.55), 0.94, distAntiShimmer * 0.70));
      float baseContactAo = smoothstep(0.48, 0.0, vWorldPos.y) * 0.14;
      albedo *= (1.0 - baseContactAo);
    } else {
      // Smooth world-space organic splatting across Soil/Grass/Mud, Urban Concrete/Roofs & Damp Slate Asphalt (ZERO hard tile seams!)
      float edgeN =
        (sin(vWorldPos.x * 2.4 + cos(vWorldPos.z * 2.1) * 1.3) +
         cos(vWorldPos.z * 4.3 - vWorldPos.x * 3.7) * 0.48) * 0.028;
      float m = clamp(vMat.x + edgeN, 0.0, 1.0);

      // Smooth weights for concrete/courtyard/roof (around 0.10..0.18) and damp slate asphalt (around 0.26..0.44)
      float wConc = smoothstep(0.085, 0.135, m) * (1.0 - smoothstep(0.190, 0.235, m));
      float wAsph = smoothstep(0.205, 0.278, m) * (1.0 - smoothstep(0.46, 0.56, m));
      float wSoil = clamp(1.0 - max(wConc, wAsph), 0.0, 1.0);
      roadAsphaltMask = wAsph * smoothstep(0.75, 0.95, N.y) * (1.0 - smoothstep(0.45, 0.85, vWorldPos.y));
      // Horizontal concrete roofs & sidewalks stay dry matte to contrast with damp slate asphalt
      wallMatteMask = clamp(wConc * smoothstep(0.45, 0.95, N.y) * smoothstep(0.35, 1.10, vWorldPos.y), 0.0, 1.0);

      vec3 blendTex = vec3(0.0);
      vec3 blendN = vec3(0.0);
      float blendR = 0.0;
      float wTot = 0.0001;

      if (wSoil > 0.005) {
        vec3 sC1; vec3 sN1; float sR1;
        vec3 sC2; vec3 sN2; float sR2;
        sampleTriplanarPBR(uTex2, uNorm2, vWorldPos, N, 0.36, sC1, sN1, sR1);
        sampleTriplanarPBR(uTex2, uNorm2, vWorldPos + vec3(7.3, 0.0, 11.7), N, 0.12, sC2, sN2, sR2);
        float macroBlend = clamp(sin(vWorldPos.x * 0.19 + cos(vWorldPos.z * 0.23) * 1.5) * 0.5 + 0.5, 0.0, 1.0);
        vec3 sTex = mix(sC1, sC2, 0.42 + macroBlend * 0.25);
        blendTex += sTex * wSoil;
        blendN += normalize(sN1 + sN2) * wSoil;
        blendR += mix(sR1, sR2, 0.45) * wSoil;
        wTot += wSoil;
      }
      if (wConc > 0.005) {
        vec3 cC; vec3 cN; float cR;
        sampleTriplanarPBR(uTex0, uNorm0, vWorldPos, N, 0.52, cC, cN, cR);
        blendTex += cC * wConc;
        blendN += cN * wConc;
        blendR += cR * wConc;
        wTot += wConc;
      }
      if (wAsph > 0.005) {
        vec3 aC; vec3 aN; float aR;
        sampleTriplanarPBR(uTex1, uNorm1, vWorldPos, N, 0.42, aC, aN, aR);
        blendTex += aC * wAsph;
        blendN += aN * wAsph;
        blendR += aR * wAsph;
        wTot += wAsph;
      }

      texC = blendTex / wTot;
      bumpN = normalize(blendN / wTot);
      texR = blendR / wTot;

      // Subtle slate-gravel shoulder transition along road/curb edges
      float shoulderBand = smoothstep(0.08, 0.17, m) * (1.0 - smoothstep(0.22, 0.31, m)) * step(0.65, N.y) * (1.0 - smoothstep(0.35, 0.85, vWorldPos.y));
      float gritPatch = clamp(sin(vWorldPos.x * 7.8 + vWorldPos.z * 6.4) * 0.5 + 0.5, 0.0, 1.0);
      vec3 gravelMud = mix(vec3(0.27, 0.28, 0.29), vec3(0.33, 0.34, 0.35), gritPatch);
      albedo = mix(albedo, gravelMud, shoulderBand * 0.26);

      vec3 calmGroundTex = clamp(texC * 0.66 + vec3(0.36), 0.76, 1.08);
      vec3 smoothGroundTex = mix(calmGroundTex, vec3(0.98), distAntiShimmer * 0.68);
      albedo *= mix(vec3(1.0), smoothGroundTex, 0.46);
      // Close-up underfoot asphalt/concrete micro-aggregate relief in SquadCam (fades past 11m, 0 noisy black cracks!)
      float nearGroundK = (1.0 - smoothstep(3.8, 11.5, camDist)) * step(0.80, N.y) * max(wAsph, wConc);
      if (nearGroundK > 0.01) {
        float gritFine = sin(vWorldPos.x * 29.0 + vWorldPos.z * 23.0) * cos(vWorldPos.z * 37.0 - vWorldPos.x * 19.0);
        albedo *= (1.0 + gritFine * 0.024 * nearGroundK);
        rough = clamp(rough + gritFine * 0.03 * nearGroundK, 0.08, 0.98);
      }
      // Damp slate asphalt smoothness variation (subtle satin moisture without harsh mirror puddles!)
      if (roadAsphaltMask > 0.01) {
        float dampPatch = 0.5 + 0.5 * sin(vWorldPos.x * 0.55 + cos(vWorldPos.z * 0.48) * 1.7);
        rough = mix(rough, mix(0.50, 0.32, dampPatch), roadAsphaltMask * 0.82);
      }
      N = normalize(mix(N, bumpN, mix(0.26, 0.18, roadAsphaltMask) * (1.0 - distAntiShimmer * 0.76)));
      rough = mix(mix(rough, texR, mix(0.55, 0.30, roadAsphaltMask)), 0.90, distAntiShimmer * 0.48);
    }
  } else {
    albedo *= surfaceGrain(vWorldPos);
  }

  float heatBoost = 0.0;
  float emberGlow = 0.0;
  applyScar(uScar0, albedo, heatBoost, emberGlow);
  applyScar(uScar1, albedo, heatBoost, emberGlow);
  applyScar(uScar2, albedo, heatBoost, emberGlow);
  applyScar(uScar3, albedo, heatBoost, emberGlow);

  float rawNdl = dot(N, L);
  // Soft half-wrap diffuse so concrete facades & trooper silhouettes read organically instead of hard CAD edges (0 extra samplers!)
  float wrapK = mix(0.22, 0.30, step(0.5, uMatHint));
  float ndlWrapped = clamp((rawNdl + wrapK) / (1.0 + wrapK), 0.0, 1.0);
  float ndl = ndlWrapped * (0.36 + 0.64 * ndlWrapped);
  float shadow = calcShadow(vLightPos, max(rawNdl, 0.0));
  float clouds = calcCloudShadow(vWorldPos.xz, uTime);
  float sunVis = shadow * clouds;

  // Stage 5.17 Node 1.1: 3-component silver-grey hemisphere + oblique key lighting:
  //   1) Cool overcast-silver sky ambient from above (uSkyCol)
  //   2) Soft neutral-warm concrete ground bounce from below (uGroundCol)
  //   3) Oblique directional key light sculpting facades, window niches, roofs & armor silhouettes
  float hemi = smoothstep(-0.92, 0.92, N.y);
  float backFill = max(dot(N, normalize(vec3(-L.x, 0.46, -L.z))), 0.0) * 0.22;
  vec3 ambient = mix(uGroundCol * 1.06, uSkyCol, hemi) + uSkyCol * backFill;
  // Gentle lower-street canyon depth shading in SquadCam without crushing shadows into charcoal black
  if (uCanyonShadow > 0.01 && uMatHint < 0.5) {
    float canyonLow = smoothstep(5.2, 0.0, vWorldPos.y) * uCanyonShadow;
    float canyonWall = 0.70 + 0.30 * (1.0 - abs(N.y));
    float canyonDark = clamp(canyonLow * canyonWall * 0.24, 0.0, 0.24);
    ambient *= mix(vec3(1.0), vec3(0.80, 0.84, 0.90), canyonDark);
    sunVis *= (1.0 - clamp(canyonLow * 0.22, 0.0, 0.24));
  }
  ambient = max(ambient, vec3(0.18, 0.20, 0.23));

  // Stage 5.17 Node 2.2: Surface interplay via roughness, tight cool specular & overcast-sky Fresnel sheen
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float smoothVal = clamp(1.0 - rough, 0.03, 0.94);
  float matteSuppress = mix(1.0, 0.14, max(isMatteGear * (1.0 - isHelmetCrown * 0.75), wallMatteMask));
  float specPow = mix(12.0, 74.0, smoothVal * smoothVal);
  float specStrength = mix(0.035, 0.62, smoothVal) * matteSuppress;
  float spec = pow(max(dot(N, H), 0.0), specPow) * specStrength * (0.30 + 0.70 * sunVis) * smoothstep(-0.08, 0.16, rawNdl);
  vec3 coolSpecCol = mix(uLightCol, vec3(0.76, 0.82, 0.90), 0.58);
  vec3 specTint = mix(coolSpecCol, coolSpecCol * (albedo * 2.1 + vec3(0.32)), max(isGunMetal, isHelmetCrown * 0.55) * 0.72);
  float fresnel = pow(1.0 - ndv, 3.0);

  // Architectural glass & metal roof fixtures: crisp cool sky-specular glint + subtle Fresnel sky reflection
  vec3 reflDir = reflect(-V, N);
  vec3 glassMetalGlint = vec3(0.0);
  if (isArchGlassMetal > 0.01) {
    vec3 skyGlintDir = normalize(vec3(L.x * 0.65, 0.72, L.z * 0.65));
    float skyGlint = pow(max(dot(reflDir, skyGlintDir), 0.0), 32.0) * 0.44 + fresnel * 0.28;
    glassMetalGlint = mix(uSkyCol, vec3(0.78, 0.84, 0.92), 0.62) * (skyGlint * isArchGlassMetal);
  }

  // Slightly damp slate street asphalt: noble silvery overcast-sky Fresnel sheen at grazing camera angles (0 mirror puddles!)
  vec3 asphaltFresnelCol = vec3(0.0);
  if (roadAsphaltMask > 0.01) {
    float asphGrazing = pow(1.0 - ndv, 2.40) * roadAsphaltMask;
    float dampVar = 0.80 + 0.20 * sin(vWorldPos.x * 0.62 + cos(vWorldPos.z * 0.54) * 1.4);
    vec3 silverOvercast = mix(uSkyCol * 1.02, vec3(0.68, 0.73, 0.79), 0.56);
    float broadRoadGlint = pow(max(dot(N, H), 0.0), 14.0) * 0.13 * (0.35 + 0.65 * sunVis) * roadAsphaltMask;
    asphaltFresnelCol = silverOvercast * (asphGrazing * 0.46 * dampVar + broadRoadGlint);
  }

  // Subtle wet curb/crater rainwater pockets (explicit vMat.x > 0.86 ONLY — zero mirror puddles across main street!)
  float isPuddle = smoothstep(0.87, 0.96, vMat.x) * step(0.85, N.y) * (1.0 - step(0.5, uMatHint));
  if (isPuddle > 0.01) {
    vec3 puddleSky = mix(uSkyCol * 0.78, vec3(0.58, 0.62, 0.68), 0.42);
    puddleSky += addPuddleLampRefl(uDynPos0, uDynCol0, vWorldPos, reflDir) * 0.65;
    puddleSky += addPuddleLampRefl(uDynPos1, uDynCol1, vWorldPos, reflDir) * 0.65;
    puddleSky += addPuddleLampRefl(uDynPos2, uDynCol2, vWorldPos, reflDir) * 0.65;
    puddleSky += addPuddleLampRefl(uDynPos3, uDynCol3, vWorldPos, reflDir) * 0.65;
    albedo = mix(albedo, mix(albedo * 0.72, puddleSky, 0.28 + fresnel * 0.22), isPuddle);
  }

  float envRim = fresnel * (0.06 + smoothVal * 0.09) * (1.0 - step(0.5, uMatHint)) * (1.0 - wallMatteMask * 0.88);
  vec3 col = albedo * (ambient + uLightCol * ndl * sunVis)
    + specTint * spec
    + glassMetalGlint
    + asphaltFresnelCol
    + uSkyCol * envRim;

  // Add 4 dynamic frontline point lights (explosions, flashlight & muzzle flashes casting wet glints on puddles!)
  // Stage 3.6: Suppress warm yellow-orange point-light wash on matte soldier meshes (isMatteGear > 0.5) in ALL views
  // (SquadCam AND Overview) so ambush muzzle/impact flashes NEVER paint troops' uniforms yellow (0 extra samplers!)
  float streetUnitWarmGuard = max(step(0.5, uMatHint) * smoothstep(32.0, 24.0, uFogEnd), isMatteGear);
  float ptGloss = max(vMat.x * 0.65, clamp(1.0 - rough, 0.05, 0.96)) * mix(1.0, 0.16, isMatteGear);
  vec3 ptSum = vec3(0.0);
  ptSum += addPointLight(uDynPos0, uDynCol0, vWorldPos, N, V, albedo, ptGloss);
  ptSum += addPointLight(uDynPos1, uDynCol1, vWorldPos, N, V, albedo, ptGloss);
  ptSum += addPointLight(uDynPos2, uDynCol2, vWorldPos, N, V, albedo, ptGloss);
  ptSum += addPointLight(uDynPos3, uDynCol3, vWorldPos, N, V, albedo, ptGloss);
  if (streetUnitWarmGuard > 0.01) {
    float warmBias = clamp((ptSum.r - ptSum.b) * 1.4, 0.0, 1.0);
    float neutralPt = dot(ptSum, vec3(0.28, 0.54, 0.18));
    vec3 mutedPt = mix(ptSum, vec3(neutralPt * 0.42, neutralPt * 0.42, neutralPt * 0.44), warmBias * 0.92);
    ptSum = mix(ptSum, mutedPt, streetUnitWarmGuard);
  }
  col += ptSum;

  // HDR emissive boost (triggers warm bloom halo on fires, flashes & lit windows!)
  if (uEmissive > 0.01) {
    col = mix(col, albedo * (1.28 + uEmissive * 0.45), clamp(uEmissive, 0.0, 1.0));
  }
  // Stage 5.17 Node 2.3: Delicate cool silvery Fresnel rim light on infantry & vehicles in BOTH SquadCam & Overview
  // (strictly Fresnel-based, zero colored outlines, zero yellow wash -> yellowWoundTintCount = 0!)
  float streetFogMode = smoothstep(34.0, 24.0, uFogEnd);
  float rim = fresnel * 0.18;
  if (uMatHint > 0.5) {
    float unitEdge = pow(1.0 - ndv, 2.35);
    float upperWeight = smoothstep(0.05, 0.54, vLocalPos.y);
    float rimBackBias = 0.58 + 0.42 * clamp(dot(N, normalize(vec3(-L.x, 0.55, -L.z))), 0.0, 1.0);
    vec3 coolSilverRim = mix(uSkyCol * 1.22, vec3(0.79, 0.85, 0.92), 0.68);
    float rimAmt = (0.26 + 0.08 * streetFogMode) * (0.38 + 0.62 * upperWeight) * rimBackBias * mix(1.0, 0.80, isMatteGear);
    col += coolSilverRim * (unitEdge * rimAmt);
    rim = unitEdge * rimAmt;
  }
  // Self-emissive Dark Zone sodium streetlamp globes & amber emergency fixtures baked in terrain (0 new shaders/samplers!)
  float lampGlow = (1.0 - step(0.5, uMatHint)) * smoothstep(0.980, 0.994, vMat.y) * smoothstep(0.86, 0.93, vMat.x);
  if (lampGlow > 0.01) {
    float lampFlick = 0.88 + 0.12 * sin(uTime * 11.3 + vWorldPos.x * 2.7 + vWorldPos.z * 3.1);
    col = mix(col, albedo * (1.88 * lampFlick), lampGlow);
  }
  // Auto-bloom hot burning building window interiors / coals (thermalHeat > 0.90 + warm orange hue)
  float isHotFire = smoothstep(0.87, 0.96, vMat.y) * smoothstep(0.50, 0.78, vCol.r) * (1.0 - smoothstep(0.45, 0.75, vCol.b)) * (1.0 - lampGlow);
  if (isHotFire > 0.01) {
    float flick = 0.84 + 0.16 * sin(uTime * 11.0 + vWorldPos.x * 5.0 + vWorldPos.z * 7.0);
    col += vec3(1.15, 0.48, 0.10) * (isHotFire * flick * 0.85);
  }
  if (emberGlow > 0.01) {
    col += vec3(1.35, 0.46, 0.08) * emberGlow;
  }

  // Stage 5.17 Node 1.2: Pearl-Grey Aerial Perspective (replaces heavy dark/black depth darkening; 0 extra samplers!)
  // - Near foreground street stays crisp & saturated without milky washout;
  // - Mid and far city blocks step smoothly into calm pearl-silver atmospheric depth!
  float dist = length(uEyePos - vWorldPos);
  float rawFog = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 1.0);
  float smoothAerial = rawFog * rawFog * (2.25 - 1.25 * rawFog);
  float roofSilhouetteLift = smoothstep(3.2, 6.0, vWorldPos.y) * (1.0 - step(0.5, uMatHint)) * streetFogMode;
  float canyonMistCap = mix(0.72, 0.80, uCanyonShadow) * (1.0 - roofSilhouetteLift * 0.14);
  float overviewAerial = smoothAerial * 0.54;
  float fogF = mix(overviewAerial, clamp(smoothAerial * canyonMistCap, 0.0, canyonMistCap), streetFogMode);
  // Glowing streetlamp fixtures & direct-LOS combat silhouettes read crisply through mid-distance mist
  fogF *= (1.0 - lampGlow * 0.62);
  float losUnitMistCut = step(0.5, uMatHint) * smoothstep(0.16, 0.34, uEmissive) * streetFogMode;
  fogF *= (1.0 - losUnitMistCut * 0.42);
  // Soft low pearl street mist ribbon beyond 3.5 tiles (never milky on near foreground!)
  float lowMist = smoothstep(2.05, -0.10, vWorldPos.y)
    * smoothstep(mix(11.5, 9.0, uCanyonShadow), mix(28.0, 21.0, uCanyonShadow), dist)
    * mix(0.04, 0.16 + 0.06 * uCanyonShadow, streetFogMode);
  float mistSwirl = 0.86 + 0.14 * sin(vWorldPos.x * 0.44 + uTime * 0.22 + cos(vWorldPos.z * 0.38));
  // Smooth outer-perimeter atmospheric dissolve beyond playable city blocks (eliminates hard rectangular map cutoff, 0 extra samplers!)
  float outEdge = 0.0;
  if (uMapBounds.z > 1.0 && uMapBounds.w > 1.0 && uMatHint < 0.5) {
    float outX = max(uMapBounds.x - vWorldPos.x, vWorldPos.x - uMapBounds.z);
    float outZ = max(uMapBounds.y - vWorldPos.z, vWorldPos.z - uMapBounds.w);
    outEdge = max(outX, outZ);
  }
  float edgeMist = smoothstep(-0.35, 22.0, outEdge);

  if (uFlir > 1.5) {
    // Gen-3 Military NVG (ПНВ ЗЕЛЁНЫЙ): preserve full 3D shadows, crisp dark-emerald architecture,
    // clear roads/craters & bright highlighted vehicle/infantry silhouettes (ZERO flat green washout!)
    float baseLum = dot(col, vec3(0.28, 0.58, 0.14));
    float wallEdge = abs(N.x) * 0.22 + abs(N.z) * 0.18 + (1.0 - abs(N.y)) * 0.10;
    float roofSep = smoothstep(0.65, 0.98, N.y) * 0.08 + clamp(vWorldPos.y * 0.032, 0.0, 0.14);
    float roadContrast = smoothstep(0.18, 0.42, vMat.x) * 0.11;
    // Highlight combat units & hot armor/soldiers (uMatHint > 0.5) clearly over dark-emerald ground!
    float unitPop = step(0.5, uMatHint) * (0.26 + vMat.y * 0.34 + rim * 0.36);
    float firePop = isHotFire * 0.72 + emberGlow * 0.75 + uEmissive * 0.55;
    float nvSig = clamp(baseLum * 0.92 + wallEdge * 0.52 + roofSep + roadContrast + rim * 0.18 + unitPop + firePop, 0.02, 1.35);
    vec3 nvNightFog = vec3(0.014, 0.046, 0.020);
    // Keep neutral-encoded green-tinted luminance for crisp post-process EOP grading + SSAO!
    vec3 nvCol = vec3(nvSig * 0.32, nvSig * 1.00, nvSig * 0.46);
    col = mix(nvCol, nvNightFog, max(fogF * 0.26, edgeMist * 0.96));
  } else if (uFlir > 0.5) {
    // High-readability Military FLIR Thermal (WHOT):
    // Cold blue-grey / graphite thermal gradient for roads, asphalt, craters & all building walls
    // with guaranteed ambient luminance >= 0.22 + crisp roof/window contrast, and blazing white-yellow hot units/fires!
    float wallContrast = abs(N.x) * 0.24 + abs(N.z) * 0.20 + (1.0 - abs(N.y)) * 0.10;
    float roofLight = max(N.y, 0.0) * 0.14;
    float texLum = dot(albedo, vec3(0.30, 0.55, 0.15));
    float matThermal = smoothstep(0.08, 0.44, vMat.x) * 0.20; // concrete panels, asphalt roads, craters
    float elevContour = clamp(vWorldPos.y * 0.055, -0.02, 0.18);
    float baseCold = clamp(0.24 + roofLight + wallContrast + (texLum - 0.28) * 0.26 + matThermal + elevContour + rim * 0.24, 0.22, 0.62);
    float unitHeat = step(0.5, uMatHint) * (0.48 + vMat.y * 0.55 + rim * 0.26);
    float rawHeat = unitHeat + vMat.y * 1.15 + heatBoost + uEmissive * 0.92 + isHotFire * 0.95 + emberGlow * 0.95;
    float hotSig = smoothstep(0.26, 0.72, rawHeat);
    vec3 coldSlate = vec3(0.14, 0.19, 0.26);
    vec3 coldGraphite = vec3(0.46, 0.55, 0.66);
    vec3 warmYellow = vec3(1.00, 0.94, 0.68);
    vec3 whiteHot = vec3(1.00, 0.99, 0.94);
    vec3 coldCol = mix(coldSlate, coldGraphite, smoothstep(0.22, 0.62, baseCold));
    vec3 hotCol = mix(warmYellow, whiteHot, smoothstep(0.55, 1.0, hotSig));
    vec3 flirCol = mix(coldCol, hotCol, hotSig);
    col = mix(flirCol, vec3(0.11, 0.15, 0.21), max(fogF * 0.22, edgeMist * 0.96));
  } else {
    // Stage 5.17 Node 1.2: Calm pearl-grey aerial perspective with subtle silver horizon lift (0 extra samplers!)
    vec3 pearlMistCol = mix(uFogCol, uFogCol * 1.05 + vec3(0.018, 0.022, 0.028), 0.50);
    col = mix(col, pearlMistCol, clamp(lowMist * mistSwirl, 0.0, 0.18));
    float horizonLift = smoothstep(-0.08, 0.36, -V.y);
    vec3 horizonPearl = uFogCol * vec3(1.06, 1.07, 1.09) + vec3(0.020, 0.024, 0.030);
    vec3 hazeCol = mix(uFogCol, horizonPearl, horizonLift * 0.46);
    col = mix(col, hazeCol, max(fogF, edgeMist * 0.97));
    // Soft rear base-zone cool slate dimming in Overview (readable silver-slate tone, ZERO charcoal black crush!)
    if (uRearZoneDim.z > 0.001) {
      float rearT = smoothstep(uRearZoneDim.x, uRearZoneDim.y, vWorldPos.z);
      float rearK = rearT * uRearZoneDim.z * mix(1.0, 0.20, step(0.5, uMatHint));
      col = mix(col, max(uFogCol * 0.68, vec3(0.22, 0.24, 0.27)), rearK * 0.32);
      col *= (1.0 - rearK * 0.12);
    }
  }

  // XCOM-style crisp dark graphite concrete cutaway slab cap (#343942 — never a pale white square!)
  if (vCutRim > 0.05 && uMatHint < 0.5) {
    vec3 rimCol = uFlir > 1.5
      ? vec3(0.09, 0.34, 0.18)
      : uFlir > 0.5
        ? vec3(0.22, 0.26, 0.32)
        : vec3(0.204, 0.224, 0.259);
    col = mix(col, rimCol, clamp(vCutRim * 0.88, 0.0, 0.88));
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
uniform vec4 uMapBounds; // xy = min world XZ (0,0), zw = max world XZ (mapW, mapH)
uniform float uTime;
uniform float uFlir;
uniform float uFrozen;
uniform vec4 uDynPos0;
uniform vec3 uDynCol0;
uniform vec4 uSplash0; // xy = world xz, z = age (0..1), w = active

void main() {
  vec2 p = vWorldPos.xz;
  // 4-octave fine cold wind chop (realistic dark murky river ripples, ZERO cartoon pool blue!)
  float r1 = sin(p.x * 6.4 + uTime * 2.2 + sin(p.y * 3.8)) * 0.5 + 0.5;
  float r2 = cos(p.y * 7.8 - uTime * 1.9 + p.x * 2.4) * 0.5 + 0.5;
  float r3 = sin((p.x * 1.3 - p.y * 1.1) * 11.5 + uTime * 3.1) * 0.5 + 0.5;
  float r4 = cos((p.x * 0.7 + p.y * 1.5) * 18.0 - uTime * 3.8) * 0.5 + 0.5;
  float wave = r1 * 0.34 + r2 * 0.28 + r3 * 0.22 + r4 * 0.16;

  // Expanding concentric water ripple ring from impacts / shrapnel splashes!
  float splashFoam = 0.0;
  vec2 splashN = vec2(0.0);
  if (uSplash0.w > 0.5) {
    vec2 sd = p - uSplash0.xy;
    float sDist = length(sd);
    float ringR = uSplash0.z * 4.2;
    float band = exp(-abs(sDist - ringR) * 3.4) * (1.0 - uSplash0.z);
    splashFoam = band * 0.82;
    splashN = normalize(sd + vec2(0.0001)) * band * 0.42;
  }

  vec3 N = normalize(vec3(
    (r1 - 0.5) * 0.18 + (r3 - 0.5) * 0.11 + (r4 - 0.5) * 0.06 + splashN.x,
    1.0,
    (r2 - 0.5) * 0.18 + (r3 - 0.5) * 0.10 - (r4 - 0.5) * 0.06 + splashN.y
  ));
  vec3 V = normalize(uEyePos - vWorldPos);
  vec3 L = normalize(uLightDir);
  vec3 H = normalize(L + V);

  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float spec = pow(max(dot(N, H), 0.0), 72.0) * 0.65;
  float broadGlint = pow(max(dot(N, H), 0.0), 16.0) * 0.16;

  // Directional downstream river current streaks + lively shoreline foam along banks & bridge/pontoon piers!
  float flowStreak = sin(p.x * 2.8 - uTime * 2.6 + sin(p.y * 2.4) * 1.4) * 0.5 + 0.5;
  float siltWave = sin(p.x * 5.2 + p.y * 4.3 - uTime * 2.4) * 0.14 + cos(p.x * 3.1 - uTime * 1.8) * 0.08;
  float bankEdge = smoothstep(0.24, 0.88, vMat.x + siltWave * smoothstep(0.05, 0.35, vMat.x));
  float shoreFoamBand = smoothstep(0.56, 0.92, vMat.x + sin(p.x * 7.5 - uTime * 3.2 + p.y * 5.0) * 0.14)
                      * (0.55 + 0.45 * sin(p.x * 11.0 + p.y * 9.0 - uTime * 4.0));

  // Grim dark leaden-olive river water with subtle current highlights & crisp white-grey shore foam!
  vec3 leadOlive = vec3(0.065, 0.092, 0.086);
  vec3 deepCol = mix(leadOlive * 0.72, leadOlive * 1.24, wave * 0.45 + flowStreak * 0.18);
  vec3 muddyShallow = vec3(0.155, 0.145, 0.112);
  deepCol = mix(deepCol, muddyShallow, bankEdge * 0.58);
  vec3 overcastRefl = mix(uSkyCol * 0.58, uLightCol * 0.48, broadGlint);
  vec3 waterCol = mix(deepCol, overcastRefl, clamp(fresnel * 0.68, 0.12, 0.76)) + uLightCol * spec;

  // Warm orange fire/explosion reflection dancing on the dark leaden ripples!
  if (uDynPos0.w > 0.01) {
    vec3 toF = uDynPos0.xyz - vWorldPos;
    float fd = length(toF);
    float fAtten = clamp(1.0 - fd / (uDynPos0.w * 1.6), 0.0, 1.0);
    vec3 Hf = normalize(normalize(toF) + V);
    float fSpec = pow(max(dot(N, Hf), 0.0), 22.0);
    waterCol += uDynCol0 * (fAtten * fAtten * (0.28 + fSpec * 1.25));
  }

  vec3 foamCol = vec3(0.72, 0.76, 0.76);
  waterCol = mix(waterCol, foamCol, clamp(shoreFoamBand * 0.56 + bankEdge * 0.14 + splashFoam * 0.78, 0.0, 0.85));

  if (uFrozen > 0.5) {
    waterCol = mix(vec3(0.42, 0.48, 0.52), vec3(0.64, 0.69, 0.72), wave * 0.35 + bankEdge * 0.3);
  }

  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.54);
  vec3 col = mix(waterCol, uFogCol, fogF);

  if (uFlir > 1.5) {
    float nLum = 0.06 + bankEdge * 0.18 + wave * 0.06 + shoreFoamBand * 0.14;
    col = vec3(nLum * 0.22, nLum * 0.86, nLum * 0.38);
  } else if (uFlir > 0.5) {
    float fLum = 0.22 + bankEdge * 0.18 + wave * 0.08;
    col = vec3(fLum * 0.78, fLum * 0.92, fLum * 1.12);
  }

  gl_FragColor = vec4(col, uFrozen > 0.5 ? 0.96 : 0.90);
}
`;

// ── 3b. Alpha-Cutout Crossed Branch-Card Foliage Shader (2 samplers: Shadow + Foliage) ──

const FOLIAGE_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // (u, v) in 512x512 foliage branch-card atlas!

uniform mat4 uMvp;
uniform mat4 uModel;
uniform float uTime;

varying vec3 vWorldPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vUv;

void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  // Subtle organic wind sway on upper foliage tips (aNorm.y > 0.4 or local height)
  float swayMask = clamp(aMat.y < 0.5 ? (0.5 - aMat.y) * 2.0 : (1.0 - aMat.y) * 2.0, 0.0, 1.0);
  float wind = sin(uTime * 1.9 + wp.x * 1.3 + wp.z * 0.9) * 0.055 * swayMask;
  vec3 p = aPos + vec3(wind, 0.0, wind * 0.6);
  vWorldPos = (uModel * vec4(p, 1.0)).xyz;
  vNorm = normalize(mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNorm);
  vCol = aCol;
  vUv = aMat;
  gl_Position = uMvp * vec4(p, 1.0);
}
`;

const FOLIAGE_FRAG = PRECISION_HEADER + `
varying vec3 vWorldPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vUv;

uniform sampler2D uFoliageTex;
uniform vec3 uEyePos;
uniform vec3 uLightDir;
uniform vec3 uLightCol;
uniform vec3 uSkyCol;
uniform vec3 uGroundCol;
uniform vec3 uFogCol;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec4 uMapBounds; // xy = min world XZ (0,0), zw = max world XZ (mapW, mapH)
uniform float uFlir;
uniform vec4 uOcclStart;
uniform vec4 uOcclEnd;

void main() {
  vec4 tex = texture2D(uFoliageTex, vUv);
  if (tex.a < 0.34) discard;
  if (uOcclStart.w > 0.01) {
    vec3 ab = uOcclEnd.xyz - uOcclStart.xyz;
    float abLen2 = max(0.01, dot(ab, ab));
    float projT = dot(vWorldPos - uOcclStart.xyz, ab) / abLen2;
    float nearR0 = min(1.2, uOcclEnd.w * 0.65);
    float nearR1 = max(0.85, uOcclEnd.w * 1.15);
    float nearEye = 1.0 - smoothstep(nearR0, nearR1, length(vWorldPos.xz - uOcclStart.xz));
    float nearStage = (uOcclStart.w > 0.94 && uOcclEnd.w > 1.5)
      ? (1.0 - smoothstep(uOcclEnd.w * 0.62, uOcclEnd.w * 1.08, length(vWorldPos.xz - uOcclEnd.xz)))
      : 0.0;
    float corridor = 0.0;
    if (projT > -0.05 && projT < 0.92) {
      vec3 closest = uOcclStart.xyz + ab * clamp(projT, 0.0, 1.0);
      float distRay = length(vWorldPos.xz - closest.xz);
      corridor = 1.0 - smoothstep(uOcclEnd.w * 0.42, uOcclEnd.w, distRay);
    }
    float fade = max(max(corridor, nearEye), nearStage) * uOcclStart.w;
    if (fade > 0.06 && vWorldPos.y > 0.32) {
      if (fade > 0.78) discard;
      vec2 p = mod(floor(gl_FragCoord.xy), 4.0);
      float bayer = fract(dot(p, vec2(0.25, 0.0625)) * 4.0 + (p.x + p.y) * 0.13);
      if (bayer < fade * 0.98) discard;
    }
  }

  vec3 N = normalize(vNorm);
  vec3 L = normalize(uLightDir);
  // Two-sided soft wrap lighting for realistic sparse autumn canopy
  float ndl = abs(dot(N, L)) * 0.65 + 0.35;
  vec3 ambient = mix(uGroundCol, uSkyCol, 0.55);
  vec3 col = tex.rgb * vCol * (ambient + uLightCol * ndl * 0.85);

  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.54);
  col = mix(col, uFogCol, fogF);

  if (uFlir > 1.5) {
    float nLum = 0.07 + tex.g * 0.18 + ndl * 0.10;
    col = vec3(nLum * 0.24, nLum * 0.88, nLum * 0.36);
  } else if (uFlir > 0.5) {
    float fLum = 0.24 + tex.r * 0.16 + ndl * 0.08;
    col = vec3(fLum * 0.78, fLum * 0.92, fLum * 1.10);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

// ── 3c. GPU Textured Billboard & Ribbon VFX Particle Shader (1 sampler: uVfxTex) ──

const VFX_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec4 aCol;

uniform mat4 uVp;

varying vec2 vUv;
varying vec4 vCol;

void main() {
  vUv = aUv;
  vCol = aCol;
  gl_Position = uVp * vec4(aPos, 1.0);
}
`;

const VFX_FRAG = PRECISION_HEADER + `
varying vec2 vUv;
varying vec4 vCol;

uniform sampler2D uVfxTex;
uniform float uFlir;

void main() {
  vec4 tex = texture2D(uVfxTex, vUv);
  float a = tex.a * vCol.a;
  if (a < 0.015) discard;
  vec3 col = tex.rgb * vCol.rgb;
  if (uFlir > 0.5) {
    float lum = dot(col, vec3(0.35, 0.50, 0.15));
    col = vec3(lum * 1.15);
  }
  gl_FragColor = vec4(col, a);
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
    a *= clamp(0.12 + rim * 0.58 + band, 0.08, 0.82);
    col = mix(vCol, clamp(vCol * 1.42 + vec3(0.14, 0.24, 0.32), 0.0, 1.0), rim * 0.55 + band * 0.4);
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

// Stage 5.17 Node 1.1 & 1.3: Calm silver-grey soft-shoulder filmic tone mapping
// Eliminates charcoal-black shadow crushes (crushedBlackPixelRatio <= 0.04) via a cool slate-steel shadow shelf
// while smoothly compressing highlights into a calm silver-grey luminance corridor (0.26..0.52).
vec3 silverFilmic(vec3 x) {
  vec3 u = max(x, vec3(0.0));
  vec3 mapped = (u * (1.72 * u + 0.78)) / (u * (1.64 * u + 0.88) + 0.54);
  vec3 shadowFloor = vec3(0.088, 0.096, 0.108);
  return clamp(shadowFloor + mapped * (vec3(1.0) - shadowFloor), 0.0, 1.0);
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

  // Screen-Space Ambient Occlusion (SSAO): active in Optic, NVG Green AND subtle in FLIR WHOT!
  float ao = 1.0;
  if (uHasDepth > 0.5) {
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
      float aoStrength = (uFlir > 0.5 && uFlir < 1.5) ? 0.34 : 0.36;
      ao = clamp(1.0 - (occ / 8.0) * aoStrength, 0.72, 1.0);
    }
  }

  vec3 col = scene * ao;
  if (uFlir < 0.5) {
    col += bloom * uBloomStrength;
    // Stage 5.17 Node 1.3: Soft-shoulder silver filmic curve + refined cool-silver shadow / neutral highlight balance
    col = silverFilmic(col * 0.98);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    // Preserve noble tactical markers (matte green move cells, warm amber-crimson ambush glow, muzzle flashes & tracers) without acidity
    float markerMask = clamp(max(col.r - col.b, col.g - col.b) * 2.1 - 0.18, 0.0, 1.0);
    float sat = mix(0.84, 1.02, markerMask);
    col = mix(vec3(luma), col, sat);
    // Calm cool-silver shadow shelf transitioning into neutral architectural silver-grey midtones
    col *= mix(vec3(0.96, 0.98, 1.02), vec3(1.00, 1.00, 0.99), smoothstep(0.16, 0.68, luma));
    // Gentle peripheral framing (never darkens corners into black!)
    vec2 vig = (uv - 0.5) * 1.36;
    float vAmt = clamp(1.0 - dot(vig, vig) * 0.10, 0.89, 1.0);
    col *= vAmt;
  } else if (uFlir > 1.5) {
    // High-Contrast Gen-3 Military Green Phosphor NVG (ПНВ ЗЕЛЁНЫЙ — crisp dark-emerald buildings/roads,
    // bright vehicle silhouettes, subtle EOP phosphor grain, 0 extra samplers!)
    vec3 baseNvg = clamp(col + bloom * (uBloomStrength * 0.34), 0.0, 1.4);
    float rawLum = dot(baseNvg, vec3(0.24, 0.66, 0.10));
    // Depth-edge architectural contour enhancement so dark roofs/streets always read razor-sharp!
    float edgeBoost = 0.0;
    if (uHasDepth > 0.5) {
      float dC = linearizeDepth(texture2D(uDepthTex, uv).r);
      float dR = linearizeDepth(texture2D(uDepthTex, uv + vec2(uTexelSize.x * 1.4, 0.0)).r);
      float dU = linearizeDepth(texture2D(uDepthTex, uv + vec2(0.0, uTexelSize.y * 1.4)).r);
      float dGrad = abs(dC - dR) + abs(dC - dU);
      edgeBoost = smoothstep(0.22, 1.45, dGrad) * 0.14;
    }
    float tl = clamp(pow(clamp(rawLum, 0.0, 1.0), 0.92) + edgeBoost, 0.0, 1.0);
    // Clean filmic Gen-3 NVG without VHS horizontal stripes
    float eopGrain = fract(sin(dot(floor(uv * vec2(640.0, 360.0)) + floor(uTime * 24.0), vec2(12.9898, 78.233))) * 43758.5453);
    float grainMod = (eopGrain - 0.5) * 0.026;
    vec3 cShadow = vec3(0.008, 0.032, 0.015);
    vec3 cWall   = vec3(0.048, 0.275, 0.125);
    vec3 cMid    = vec3(0.165, 0.660, 0.300);
    vec3 cHot    = vec3(0.760, 1.000, 0.805);
    vec3 nvOut = mix(cShadow, cWall, smoothstep(0.02, 0.28, tl));
    nvOut = mix(nvOut, cMid, smoothstep(0.26, 0.62, tl));
    nvOut = mix(nvOut, cHot, smoothstep(0.60, 0.94, tl));
    col = clamp(nvOut + vec3(grainMod * 0.35, grainMod, grainMod * 0.45), 0.0, 1.0);
    vec2 vigG = (uv - 0.5) * 1.42;
    col *= clamp(1.0 - dot(vigG, vigG) * 0.24, 0.68, 1.0);
  } else {
    // Crisp thermal architectural edge enhancement + white-hot bloom on engines/fires (zero black void!)
    float edgeBoost = 0.0;
    if (uHasDepth > 0.5) {
      float dC = linearizeDepth(texture2D(uDepthTex, uv).r);
      float dR = linearizeDepth(texture2D(uDepthTex, uv + vec2(uTexelSize.x * 1.4, 0.0)).r);
      float dU = linearizeDepth(texture2D(uDepthTex, uv + vec2(0.0, uTexelSize.y * 1.4)).r);
      float dGrad = abs(dC - dR) + abs(dC - dU);
      edgeBoost = smoothstep(0.20, 1.35, dGrad) * 0.16;
    }
    col = clamp(col + vec3(edgeBoost * 0.80, edgeBoost * 0.92, edgeBoost * 1.08) + bloom * (uBloomStrength * 0.42), 0.0, 1.0);
  }

  if (uAnalogGlitch > 0.01) {
    // Subtle clean radio static during active FPV EW jam (zero striped VHS scan-bars)
    float grain = fract(sin(dot(uv * 240.0 + uTime * 31.0, vec2(12.9898, 78.233))) * 43758.5453);
    float staticMix = clamp(uAnalogGlitch * 0.38, 0.0, 0.60);
    col = mix(col, vec3(grain * 0.72), staticMix);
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
        'uSkyCol', 'uGroundCol', 'uFogCol', 'uFogStart', 'uFogEnd', 'uMapBounds',
        'uTint', 'uEmissive', 'uFlir', 'uUseShadow', 'uShadowMap',
        'uTex0', 'uNorm0', 'uTex1', 'uNorm1', 'uTex2', 'uNorm2', 'uHasTextures', 'uMatHint',
        'uShadowTexel', 'uAlpha', 'uTime', 'uCanyonShadow', 'uRearZoneDim', 'uOcclStart', 'uOcclEnd', 'uCutaway',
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

    this.foliage = queryLocations(
      gl,
      linkProgram(gl, FOLIAGE_VERT, FOLIAGE_FRAG, 'foliageCards'),
      ['aPos', 'aNorm', 'aCol', 'aMat'],
      ['uMvp', 'uModel', 'uTime', 'uFoliageTex', 'uEyePos', 'uLightDir', 'uLightCol', 'uSkyCol', 'uGroundCol', 'uFogCol', 'uFogStart', 'uFogEnd', 'uFlir', 'uOcclStart', 'uOcclEnd']
    );

    this.vfx = queryLocations(
      gl,
      linkProgram(gl, VFX_VERT, VFX_FRAG, 'vfxBillboards'),
      ['aPos', 'aUv', 'aCol'],
      ['uVp', 'uVfxTex', 'uFlir']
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
    for (const s of [this.pbr, this.shadow, this.water, this.overlay, this.foliage, this.vfx, this.postExtract, this.postBlur, this.postComposite]) {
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

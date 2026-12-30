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
// ANGLE translates normalize into rsqrt(dot(v,v)). Degenerate faces and
// opposing view/light vectors must never feed it a zero squared length.
vec3 safeNormalize(vec3 v) {
  return v * inversesqrt(max(dot(v, v), 0.0001));
}
vec2 safeNormalize(vec2 v) {
  return v * inversesqrt(max(dot(v, v), 0.0001));
}
float pow01(float base, float exponent) {
  return pow(clamp(base, 0.0001, 1.0), exponent);
}
`;

// ── 1. Ultra PBR Military Shader + 2048 PCF Shadows + Cloud Shadows + 4 Dynamic Lights ──

const PBR_VERT = PRECISION_HEADER + `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
attribute vec2 aMat; // specularity and heat, or panel wear coordinates for negative y

uniform mat4 uMvp;
uniform mat4 uModel;
uniform mat4 uLightVp;
uniform float uTime;
uniform vec2 uCutaway; // x = local max height in meters (e.g. 0.45), y = active (0 or 1)

varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vPackedMat;
varying vec4 vLightPos;
varying float vCutRim;

void main() {
  vec3 pos = aPos;
  vCutRim = 0.0;
  if (uCutaway.y > 0.5) {
    float cutY = uCutaway.x;
    vCutRim = smoothstep(cutY - 0.075, cutY, pos.y);
  }
  // Only the orange tips sway. Amber roots, char and the coal bed stay anchored.
  if (aMat.x == -1. && aMat.y > .77 && aMat.y < .79 && aCol.r > .99 && aCol.g < .5) {
    float phase = dot(pos, vec3(7., 12., 5.));
    pos.xy += vec2(.028 * sin(phase + uTime * 8.), .041 * sin(phase + uTime * 13.));
  }
  vec4 wp = uModel * vec4(pos, 1.0);
  bool roofLine = aMat.y < -100.0;
  vWorldPos = wp.xyz;
  vLocalPos = pos;
  mat3 nMat = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz);
  vNorm = safeNormalize(nMat * aNorm);
  vCol = aCol;
  vPackedMat = roofLine ? vec2(.04,-16.) : aMat;
  vLightPos = uLightVp * wp;
  gl_Position = uMvp * vec4(pos, 1.0);
  if (aMat.y == -22.) {
    // The terrain batch has an identity model. Undo the perspective scale
    // on its VP rows to interpolate an unnormalised world ray at far depth.
    vec2 clip = vec2(pos.x, -pos.z);
    vec3 right = vec3(uMvp[0].x, uMvp[1].x, uMvp[2].x);
    vec3 up = vec3(uMvp[0].y, uMvp[1].y, uMvp[2].y);
    vec3 forward = vec3(uMvp[0].w, uMvp[1].w, uMvp[2].w);
    vWorldPos = forward + clip.x * right / dot(right,right) + clip.y * up / dot(up,up);
    gl_Position = vec4(clip, .99996, 1.);
  }
}
`;

const PBR_FRAG = `#ifdef GL_OES_standard_derivatives
#extension GL_OES_standard_derivatives : enable
#endif
` + PRECISION_HEADER + `
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vNorm;
varying vec3 vCol;
varying vec2 vPackedMat;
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
uniform float uMatHint; // 0.0 = terrain/buildings/roads, 1.0 = armored vehicles/units, 2.0 = allied SquadCam infantry
uniform float uShadowTexel;
uniform bool uOpaqueTerrain;
uniform float uAlpha;
uniform float uTime;
uniform vec2 uCutaway;
uniform vec4 uWallSilhouette;
uniform float uCanyonShadow;
uniform float uUnitSquadFill;
uniform float uUnitSupportY;
uniform bool uSkyToneMapped;
uniform vec2 uPlanHover;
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

vec3 addPointLight(vec4 lp, vec3 lc, vec3 wp, vec3 N, vec3 V, vec3 albedo, float glossVal) {
  if (lp.w <= 0.01) return vec3(0.0);
  vec3 toL = lp.xyz - wp;
  float dist = length(toL);
  if (dist >= lp.w) return vec3(0.0);
  vec3 L = toL / max(dist, 0.001);
  float atten = 1.0 - dist / lp.w;
  atten = atten * atten;
  float ndl = max(dot(N, L), 0.14);
  vec3 H = safeNormalize(L + V);
  // Crisp wet-puddle specular glint driven by textured smoothness (1 - rough) so flashlight & muzzle flashes shimmer on wet asphalt!
  float specExp = mix(16.0, 72.0, glossVal * glossVal);
  float specGain = mix(0.12, 1.35, glossVal * glossVal);
  float sp = pow01(dot(N, H), specExp) * specGain;
  return (albedo * ndl + vec3(sp)) * lc * atten;
}

vec3 addPuddleLampRefl(vec4 lp, vec3 lc, vec3 wp, vec3 reflDir) {
  if (lp.w <= 0.01) return vec3(0.0);
  vec3 toLamp = lp.xyz - wp;
  float fDist = length(toLamp);
  float maxR = lp.w * 2.05;
  if (fDist >= maxR) return vec3(0.0);
  float fAtt = 1.0 - fDist / maxR;
  float fRefl = pow01(dot(reflDir, toLamp / max(fDist, 0.001)), 14.0);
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
  vec3 w = pow(clamp(abs(N), vec3(0.0001), vec3(1.0)), vec3(4.0));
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
  outBumpN = safeNormalize(wnX * w.x + wnY * w.y + wnZ * w.z);
}

// Share the same colour at the far plane on both sides of the horizon (calm overcast dusk slate, zero white band below horizon).
vec3 horizonMist(float rayY) {
  vec3 skyHz  = (uSkyToneMapped ? vec3(48.,52.,57.) : vec3(77.,83.,90.)) / 255.;
  vec3 distHz = (uSkyToneMapped ? vec3(36.,39.,43.) : vec3(57.,62.,68.)) / 255.;
  return mix(skyHz, distHz, smoothstep(.005, .20, -rayY));
}

void main() {
  if (uWallSilhouette.a > 0.0) {
    gl_FragColor = uWallSilhouette;
    return;
  }
  if (vPackedMat.y < -21.5 && vPackedMat.y > -22.5) {
    if (uFlir >= .5) discard;
    vec3 ray = normalize(vWorldPos);
    float elevation = pow(max(ray.y, 0.), .68);
    // Pre-exposed endpoints for the ACES pass and their direct RGB equivalents.
    vec3 zenith = uSkyToneMapped ? vec3(38.,42.,46.) : vec3(58.,64.,71.);
    vec3 sky = mix(horizonMist(ray.y), zenith / 255., elevation);
    float cloud = sin(10.*ray.x + 15.*ray.y + sin(9.*ray.z)) + cos(13.*ray.z - 19.*ray.y);
    gl_FragColor = vec4(sky + .012 * cloud * elevation * (1.-elevation), 1.);
    return;
  }
  if (vPackedMat.y < -22.5 && vPackedMat.y > -23.5) {
    float u=abs(fract(vWorldPos.x*8.)-.5);
    float y=vWorldPos.y;
    float spear=max(.0,1.-abs(y-.961)*18.);
    bool crossbar=abs(y-.439)<.024 || abs(y-.871)<.019 || abs(y-.796)<.012;
    if (!crossbar && (u>.112+.118*spear || y>1.024-u*.47)) discard;
    gl_FragColor=vec4(vCol*(crossbar ? .82 : .48+.33*u),1.);
    return;
  }
  if (vPackedMat.y < -23.5 && vPackedMat.y > -24.5) {
    // Emergency ~1 Hz blinking amber traffic-light lens (RGB [1.0, 0.74, 0.14], 0 extra samplers).
    float wave = 0.5 + 0.5 * cos(uTime * 6.2831853);
    float pulse = smoothstep(0.18, 0.72, wave);
    if (uFlir > 1.5) {
      float nv = mix(0.08, 1.15, pulse);
      gl_FragColor = vec4(nv * 0.32, nv, nv * 0.46, 1.0);
      return;
    }
    if (uFlir > 0.5) {
      gl_FragColor = vec4(mix(vec3(0.20, 0.25, 0.32), vec3(1.0, 0.96, 0.78), pulse), 1.0);
      return;
    }
    float centerHot = clamp(vPackedMat.x, 0.0, 1.0);
    vec3 offGlass = vec3(0.082, 0.060, 0.032);
    vec3 onAmber = vCol * (1.42 + 0.62 * centerHot);
    gl_FragColor = vec4(mix(offGlass, onAmber, pulse), 1.0);
    return;
  }
  if (vPackedMat.y < -24.5 && vPackedMat.y > -25.5 && uFlir < .5) {
    gl_FragColor = vec4(vCol * surfaceGrain(vWorldPos), 1.);
    return;
  }
  if (vPackedMat.y < -29.5 && vPackedMat.y > -34.5) {
    vec4 edge = vec4(vCol, vPackedMat.x) - 1.0;
    float wall = min(min(edge.x, edge.y), min(edge.z, edge.w));
    vec2 cell = abs(mod(vWorldPos.xz, 2.0) - 1.0);
    float door = -30.0 - vPackedMat.y;
    float depth = door < 1.5 ? edge.w : door < 2.5 ? edge.z : door < 3.5 ? edge.x : edge.y;
    bool entry = door > 0.5 && depth < 0.40 && (door < 2.5 ? cell.x : cell.y) < 0.34;
    // Shared circulation along the long axis. Door gaps in both corridor
    // walls open into separate rooms. Keep joins continuous across tiles.
    // A joined edge has a sentinel distance. Paired cells meet 1.85 m
    // from their outer face, while complete perimeter plans use their own midpoint.
    vec2 span = edge.xz + edge.yw;
    bool alongZ = span.x < span.y;
    vec2 bay = alongZ ? cell.yx : cell;
    vec2 sides = alongZ ? edge.xy : edge.zw;
    float hall = max(sides.x,sides.y) > 30. ? abs(min(sides.x,sides.y) - 1.85)
                                            : abs(sides.x - sides.y) * .5;
    // Signed distance to the nearest wall face, including the doorway gaps.
    float spine = max(abs(hall - .38) - .074, .22 - bay.x);
    float divider = max(.925 - bay.x, .38 - hall);
    float clearance = min(wall - .21, min(spine, divider));
    // Pre-ACES matte concrete. Keep the contact shadow on the floor only.
    float indoorAO = mix(.81, 1., smoothstep(0., .24, clearance));
    float value = clearance < 0. ? (wall < .21 ? .180 : .171)
                                : (hall < .38 ? .149 : .140) * indoorAO;
    if (entry) value = depth < .16 ? .165 : .145;
    vec3 concrete = vec3(1.035, 1., .941) * value * surfaceGrain(vWorldPos);
    // Only the exposed plan receives a pointer outline. Facades are untouched.
    if (uPlanHover.x >= 0. && all(equal(floor(vWorldPos.xz * .5), uPlanHover))) {
      float rim = max(cell.x, cell.y);
      if (rim > .64 && rim < .71) concrete = vec3(.216,.198,.161);
    }
    gl_FragColor = vec4(concrete, 1.);
    return;
  }
  if (uCutaway.y > 0.5 && vLocalPos.y > uCutaway.x) {
    discard;
  }
  vec3 N = safeNormalize(vNorm);
  // Soft silhouette of each overlapping smoke volume. No atlas or shadow lookup.
  if (uMatHint > 4.5 && uFlir < .5) {
    float facing = abs(dot(N, safeNormalize(uEyePos-vWorldPos)));
    // The unused specular channel carries a per-tile opacity in this batch.
    gl_FragColor = vec4(vCol*(.77+.16*N.y),uAlpha*vPackedMat.x*smoothstep(.02,.88,facing));
    return;
  }
  vec3 L = safeNormalize(uLightDir);
  vec3 V = safeNormalize(uEyePos - vWorldPos);
  vec3 H = safeNormalize(L + V);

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

  // Reserved breach material: Layer 1 cellular glowing ember-fissure coal/rafter bed (heat > 0.36)
  // + warm flickering firelight bounce on ragged bitumen & broken concrete crater lips (heat <= 0.36).
  if (vPackedMat.x == -1. && vPackedMat.y >= 0. && uFlir < .5) {
    float phase = dot(vWorldPos, vec3(7.4, -11.8, 5.9));
    float flicker = .86 + .16 * sin(phase * .28 + uTime * 7.6) + .09 * sin(phase * .51 - uTime * 13.4);
    float heat = vPackedMat.y;
    if (heat <= .36) {
      vec3 bounce = vCol * (.24 + .18 * max(N.y, 0.)) + vec3(.72, .25, .068) * (heat * flicker * .88);
      gl_FragColor = vec4(bounce * surfaceGrain(vWorldPos), 1.);
      return;
    }
    // 3D warped cellular coal & timber-fissure crack network (0 extra samplers!)
    vec3 p1 = vWorldPos * 10.8;
    float w1 = abs(sin(p1.x + .68 * sin(p1.z * 1.35 + p1.y * 1.1)) * cos(p1.z - .68 * cos(p1.x * 1.28 - p1.y)));
    float w2 = abs(sin(p1.x * 2.35 - p1.z * 1.92 + .52 * sin(p1.y * 3.2)) * cos(p1.z * 2.18 + p1.x * 1.74));
    float fissure = pow01(1. - clamp(w1 * .66 + w2 * .34, 0., 1.), 2.25);
    float breath = .78 + .20 * sin(uTime * 4.4 + p1.x * .85 + p1.z * .78) + .10 * sin(uTime * 9.6 - p1.z * 1.25);
    float coreHot = smoothstep(.62, .96, heat);
    float glow = clamp((fissure * (.58 + .82 * heat) + coreHot * .34) * breath, 0., 1.36);
    vec3 charCrust = vec3(.030, .025, .024) * surfaceGrain(vWorldPos);
    vec3 emberCol = mix(vec3(.48, .068, .012), vec3(1.14, .39, .058), smoothstep(.16, .70, glow));
    emberCol = mix(emberCol, vec3(1.54, .92, .34), smoothstep(.74, 1.26, glow));
    vec3 outEmber = mix(charCrust, emberCol, smoothstep(.09, .80, glow));
    gl_FragColor = vec4(outEmber, 1.);
    return;
  }
  // Dark kiln brick and isolated coals share one material. Heat is zero
  // on the surrounding masonry, including all the outer window reveals.
  if (uOpaqueTerrain && uFlir < .5 && vPackedMat.x == 0. &&
      vPackedMat.y >= 0. && vPackedMat.y <= .261 && vCol.r > 1.32*vCol.g && vCol.r > .15) {
    vec2 course=vec2(vWorldPos.x*4.8+vWorldPos.z*1.7,(vWorldPos.y-vWorldPos.z*.62)*8.6);
    course.x+=.5*mod(floor(course.y),2.);
    vec2 edge=abs(fract(course)-.5);
    float mortar=smoothstep(.409,.49,max(edge.x,edge.y));
    float ash=.78+.25*fract(sin(dot(floor(course),vec2(6.37,15.1)))*1493.25);
    float glow=smoothstep(.13,.225,vPackedMat.y);
    vec3 brick=vCol*(.606+.21*max(0.,dot(N,L)))*ash;
    brick*=mix(1.,.54,mortar)*surfaceGrain(vWorldPos);
    gl_FragColor=vec4(brick+vec3(.185,.039,.006)*glow,1.);
    return;
  }
  vec2 hzOutBox = max(vec2(-42.0 - vWorldPos.x, vWorldPos.x - 72.0), vec2(0.0));
  float hzOutNorth = max(-22.5 - vWorldPos.z, 0.0);
  float hzOutSouth = max(vWorldPos.z - 46.0, 0.0);
  float hzOutDist = length(vec2(max(hzOutBox.x, hzOutBox.y), max(hzOutNorth * 1.15, hzOutSouth)));
  // Fade entire blocks, pavements and trees together beyond the first belt.
  float flank = max(-26. - vWorldPos.x, vWorldPos.x - 49.);
  float districtMist = smoothstep(0., 78., max(flank, hzOutNorth));
  float hzGroundMistK = max(smoothstep(34., 96., hzOutDist), districtMist);
  vec3 hzGroundMistCol = horizonMist(-V.y);
  if (vPackedMat.y < -19.5 && vPackedMat.y > -21.5 && uFlir < .5) {
    // Distant horizon city LOD silhouettes on level urban horizon plane in ash-slate mist (dark silhouettes 15..25 luma below mist).
    float isWall = step(-20.5, vPackedMat.y);
    float along = dot(vWorldPos.xz, vec2(N.z, -N.x));
    vec2 q = fract(vec2(along * 0.78, max(0.0, vPackedMat.x)));
    float pane = step(.24, q.x) * step(q.x, .74) * step(.26, q.y) * step(q.y, .78) * step(0., vPackedMat.x);
    float shade = .62 + .12 * max(N.y, 0.) + .08 * max(N.z, 0.) - .28 * pane * isWall;
    vec3 bldg = vCol * shade * 0.74;
    float seam = max(step(.962,q.y),step(.974,q.x)) * isWall;
    if (isWall > .5 && vCol.r > .16) {
      float batch = fract(sin(dot(floor(vec2(along*.78,vPackedMat.x)),vec2(13.7,7.3)))*781.54);
      float rain = texture2D(uTex0,vec2(along,vWorldPos.y)*.58).a;
      bldg *= (.94+.18*batch-.08*rain) * (1.-.34*seam);
    }
    float bars = max(1.-step(.022, abs(q.x-.49)), 1.-step(.022, abs(q.y-.60)));
    bldg += vCol*.15*bars*pane*isWall;
    float baseHaze = (1. - smoothstep(0.,1.4,vPackedMat.x)) * isWall;
    float fogK = mix(.105 + .045*baseHaze, 1., hzGroundMistK);
    gl_FragColor = vec4(mix(bldg * (1.-.22*seam), hzGroundMistCol, fogK), 1.);
    return;
  }
  if (vPackedMat.y < -15.5 && vPackedMat.y > -16.5 && uFlir < .5) {
    gl_FragColor = vec4(vCol*.43,1.);
    return;
  }
  // Broken concrete retains a cold sky fill even in a deep recess.
  if (vPackedMat.y < -16.5 && vPackedMat.y > -17.5 && uFlir < .5) {
    float fill = .48 + .18*max(N.y,0.) + .08*max(dot(N,L),0.);
    // Outer panels use the same mineral streaks and wall scale as the playable blocks.
    vec3 surface = vCol;
    if (abs(N.y)<.45 && abs(vPackedMat.x-.10)<.001 && vCol.r>vCol.g && vCol.g>.18) {
      vec2 uv = (abs(N.x)>abs(N.z) ? vWorldPos.zy : vWorldPos.xy)*.58;
      vec4 concrete = texture2D(uTex0,uv);
      float stain = smoothstep(.42,.91,concrete.a);
      surface *= clamp(1.+(concrete.rgb-.90)*.76,vec3(.76),vec3(1.13));
      surface *= 1.-vec3(.17,.24,.29)*stain*(.65+.55*smoothstep(3.65,4.83,vWorldPos.y));
      surface *= .78+.22*smoothstep(.04,1.55,vWorldPos.y);
    }
    gl_FragColor = vec4(surface*fill*surfaceGrain(vWorldPos),1.);
    return;
  }
  if (vPackedMat.y < -17.5 && vPackedMat.y > -18.5 && uFlir < .5) {
    vec2 p=vWorldPos.xz;
    float patchiness = sin(p.x*1.79+p.y*.98+sin(p.y*1.16))
                     + cos(p.y*2.53-p.x*.89+sin(p.x*1.47+p.y*.55));
    float grain=fract(sin(dot(floor(p*vec2(29.,42.)),vec2(3.17,13.5)))*237.45);
    vec3 outSoil = vCol * (.63 + .105*(grain-.5) + .012*patchiness);
    gl_FragColor=vec4(mix(outSoil, hzGroundMistCol, hzGroundMistK), 1.);
    return;
  }
  if (vPackedMat.y < -18.5 && vPackedMat.y > -19.5 && uFlir < .5) {
    float needles=fract(sin(dot(floor(vWorldPos*vec3(18.,9.,18.)),vec3(9.3,7.8,2.4)))*4258.67);
    float canopy=.48+.22*needles+.12*max(dot(N,L),0.);
    vec3 outTree=vCol*canopy*surfaceGrain(vWorldPos);
    gl_FragColor=vec4(mix(outTree, hzGroundMistCol, hzGroundMistK), 1.);
    return;
  }
  // The matte soil bed uses the same packed attribute as facade wear.
  // Keep it independent of the blue road illumination and section rim.
  if (vPackedMat.y < -13.5 && uFlir < 0.5) {
    float soilGrain = surfaceGrain(vWorldPos);
    vec3 outMatte = vCol * (0.68 * soilGrain);
    if (vWorldPos.y < .16 && vWorldPos.y > .06 && N.y > .8) {
      outMatte = dot(outMatte,vec3(.25,.65,.1))*vec3(.955,.932,.893);
    }
    gl_FragColor = vec4(mix(outMatte, hzGroundMistCol, hzGroundMistK), 1.0);
    return;
  }
  bool wornPanel = vPackedMat.y < -0.5;
  vec2 vMat = uMatHint > 4.5 ? vec2(.02,.01) : (wornPanel ? vec2(0.14, 0.03) : vPackedMat);
  vec3 albedo = vCol * uTint;
  float rough = mix(0.88, 0.24, clamp(vMat.x, 0.0, 1.0));
  float roadAo = 1.0;
  float roadFow = 1.0;
  float roadGravelW = 0.0;
  float roadCrackAo = 0.0;
  // Differentiate matte tactical cloth/vest/helmet (vMat.x <= 0.14) vs blued dark gunmetal (0.34..0.58) on units — 0 extra samplers!
  float isMatteGear = step(0.5, uMatHint) * (1.0 - smoothstep(0.11, 0.23, vMat.x));
  float isGunMetal = step(0.5, uMatHint) * smoothstep(0.32, 0.48, vMat.x) * (1.0 - smoothstep(0.24, 0.40, dot(vCol, vec3(0.333))));
  // Distant anti-shimmer filter for far building windows/roofs & road stripes (ZERO extra samplers!)
  float camDist = length(uEyePos - vWorldPos);
  float distAntiShimmer = smoothstep(20.0, 58.0, camDist);

  // Textured PBR Albedo + Normal/Bump + Roughness Pipeline (WARNO / Broken Arrow realistic materials!)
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
      N = safeNormalize(mix(N, bumpN, mix(0.52, 0.18, isMatteGear)));
      float steelRough = mix(rough, texR, 0.74);
      float matteRough = max(0.92, mix(0.91, texR, 0.14));
      rough = mix(steelRough, matteRough, isMatteGear);

      // Realistic frontline dried mud & road splash caked onto lower hull & roadwheels (vLocalPos.y < 0.36)
      float mudNoise = sin(vLocalPos.x * 13.0 + vLocalPos.z * 11.0) * 0.5 + 0.5;
      float mudMask = (1.0 - smoothstep(0.04, 0.36, vLocalPos.y)) * (0.42 + mudNoise * 0.46) * (1.0 - step(0.85, uEmissive));
      albedo = mix(albedo, vec3(0.16, 0.14, 0.11), clamp(mudMask * mix(0.70, 0.44, isMatteGear), 0.0, 0.70));
      rough = mix(rough, 0.95, clamp(mudMask * 0.65, 0.0, 0.65));
    } else if (uMatHint < -0.5) {
      // Stage 2.44 (?v=244a): Offline-baked 4096x4096 Canvas2D RGBA8 Besieged Russian Roads Megatexture
      // (RGB = razor-sharp 1.5cm/px albedo + baked slab joints, cracks, bitumen seams, curb chips & crater gravel/earth;
      //  A   = physical surface roughness 0.25..0.94; bound to existing uTex1 during terrain:cleanStreets draw -> 0 extra samplers!)
      vec2 roadSpan = max(vec2(0.001), uMapBounds.zw - uMapBounds.xy);
      vec2 roadPos = vWorldPos.xz;
      // Repeat only the remote straight runs, by whole 3.10 dash periods.
      // The junctions and the complete NW bend stay in world coordinates.
      if (uMapBounds.x < -47.) {
        if (roadPos.y < -12.) {
          vec2 period = normalize(vec2(1.84,1.))*12.4;
          roadPos += period*ceil((-12.-roadPos.y)/period.y);
        } else if (roadPos.y > 50.) {
          vec2 period = normalize(vec2(.42,1.))*18.6;
          roadPos -= period*ceil((roadPos.y-50.)/period.y);
        } else if (roadPos.x < -44.) {
          roadPos.x = -44.+mod(roadPos.x+44.,18.6);
        } else if (roadPos.x > 70.) {
          roadPos.x = 70.-mod(70.-roadPos.x,18.6);
        }
      }
      vec2 roadUv = clamp((roadPos-uMapBounds.xy)/roadSpan,0.,1.);
      vec4 megaSample = texture2D(uTex1, roadUv);

      // Stage 2.63 (?v=263a): Uniform cold nocturnal blue-steel road transfer (base asphalt 26..30, yards 31..36, curbs 37..44, markings 46..57, 16x aniso)
      vec3 megaLin = vec3(0.0020) + pow(clamp(megaSample.rgb, 0.005, 1.0), vec3(1.22)) * 0.575;
      roadFow = clamp(dot(vCol, vec3(0.6666667)), 0.895, 1.02);
      // Keep the avenue visually continuous across the visibility boundary.
      // Leave the full shroud on paths, kerbs, walls and road paint.
      if (uMapBounds.x < -47.) {
        float pavement = (1.0-smoothstep(.025,.115,vWorldPos.y)) * (1.0-smoothstep(.32,.43,megaSample.g));
        roadFow = mix(roadFow,1.0,.72*pavement);
      }
      albedo = megaLin * uTint;
      rough = clamp(megaSample.a > 0.985 ? 0.88 : megaSample.a, 0.14, 0.96);

      // Subtle close-up normal micro-relief from existing uNorm0 (ZERO procedural striped sin/cos crack scratches!)
      float ndv = abs(dot(N, V));
      float nearMicroBump = (1.0 - smoothstep(5.0, 22.0, camDist)) * smoothstep(0.08, 0.24, ndv);
      if (nearMicroBump > 0.005) {
        vec3 unusedC;
        vec3 microN;
        float unusedR;
        sampleTriplanarPBR(uTex0, uNorm0, vWorldPos, N, 0.62, unusedC, microN, unusedR);
        float wetSmooth = 1.0 - smoothstep(0.24, 0.46, rough);
        float bumpK = nearMicroBump * mix(0.22, 0.08, wetSmooth);
        N = safeNormalize(mix(N, microN, bumpK));
      }

      // Delicate geometric pit AO (<= 22% only inside crater depressions; sidewalks stay bright & clean!)
      roadAo = mix(1.0, 0.78, (1.0 - smoothstep(-0.24, -0.03, vWorldPos.y)));
    } else if (abs(N.y) < 0.45 && vMat.x >= 0.10) {
      // Planar wall sample. Alpha carries mineral wear only.
      bool isXWall = abs(N.x) > abs(N.z);
      vec2 wallPlanarUv = (isXWall ? vWorldPos.zy : vWorldPos.xy) * 0.58;
      vec4 albSample = texture2D(uTex0, wallPlanarUv);
      vec4 nrmSample = texture2D(uNorm0, wallPlanarUv);
      texC = albSample.rgb;
      float texWearA = albSample.a;
      texR = nrmSample.a;
      vec3 tWall = nrmSample.xyz * 2.0 - 1.0;
      bumpN = safeNormalize(isXWall ? vec3(N.x, tWall.y, tWall.x) : vec3(tWall.x, tWall.y, N.z));

      float nearRelief = 1.0 - smoothstep(4.5, 16.0, camDist);
      vec3 cleanWallGrain = clamp(vec3(1.0) + (texC - 0.90) * 0.76, vec3(0.76), vec3(1.13));
      albedo *= mix(cleanWallGrain, vec3(1.0), distAntiShimmer * 0.55);
      N = safeNormalize(mix(N, bumpN, (0.23 + 0.11 * nearRelief) * (1.0 - distAntiShimmer * 0.80)));
      rough = clamp(max(rough, 0.86), 0.84, 0.97);

      float damp = 1.0 - smoothstep(0.02, 1.10 + texWearA * 0.76, vWorldPos.y);
      albedo *= mix(vec3(1.0), vec3(0.71, 0.67, 0.61), damp * (0.36 + texWearA));
      // Damp precast slabs. The alpha channel carries continuous mineral
      // streaks across panel seams, while aperture UVs anchor local runoff.
      if (vMat.y < 0.1 && vCol.g > 0.25) {
        float rust = smoothstep(0.42, 0.91, texWearA);
        float cornice = smoothstep(3.65, 4.83, vWorldPos.y);
        albedo *= vec3(0.84,0.85,0.81) - vec3(0.18,0.25,0.30)*rust*(0.65+cornice*0.55);
        albedo *= 1.0 - 0.17*abs(vNorm.x);
      }
      if (wornPanel) {
        // 1 = below sill/slab, 3 = above blown opening, 5 = both.
        float tag = -vPackedMat.y;
        float u = vPackedMat.x;
        if (tag > 6.5) {
          // Local aperture UV. Use the mineral atlas alpha for dust and chipped glass.
          float v = clamp(tag - (tag > 10.5 ? 11.0 : tag > 8.5 ? 9.0 : 7.0), 0.0, 1.0);
          float edgeShade = smoothstep(0.0, 0.19, min(min(u, 1.0-u), 1.0-v));
          float glass = tag < 8.5 ? 1.0 : tag < 10.5 ? 0.0 : step(0.53, u - v*0.25 + texWearA*0.24);
          albedo *= mix(0.46, 1.0, edgeShade);
          albedo += vec3(0.043,0.053,0.056) * glass * texWearA * edgeShade;
        } else {
          float v = clamp(tag - (tag > 4.5 ? 5.0 : tag > 2.5 ? 3.0 : 1.0), 0.0, 1.0);
          float noise = texWearA - 0.45;
          if (tag < 2.5 || tag > 4.5) {
            float edge = abs(abs(u - 0.5) - 0.31);
            float runoff = (1.0 - smoothstep(0.015, 0.135, edge)) * smoothstep(0.0, 0.98, v + noise * 0.45);
            albedo *= vec3(1.0) - vec3(0.65, 0.76, 0.84) * runoff * texWearA;
          }
          if (tag > 2.5) {
            float spread = 0.26 + 0.32 * v;
            float lateral = abs(u - 0.5 + v * 0.14 + noise * 0.38);
            float plume = (1.0 - smoothstep(0.025, spread, lateral)) * (1.0 - smoothstep(0.23, 1.12, v + noise * 0.32));
            float sootMask = clamp(plume * (0.94 + noise * 0.65), 0.0, 1.0);
            albedo *= mix(vec3(1.0), vec3(0.14, 0.10, 0.075), sootMask);
          }
        }
      }

      // 3) Faded matte cold-whitish stencil graffiti paint erosion (vMat.y ~ 0.78 < 0.87 fire threshold, 0 emissive, concrete grain showing through!)
      float isStencilPaint = smoothstep(0.72, 0.77, vMat.y) * (1.0 - step(0.84, vMat.y));
      if (isStencilPaint > 0.01) {
        float paintPeel = clamp((texWearA - 0.34) * 1.55, 0.0, 1.0);
        vec3 concreteUnder = vec3(0.312, 0.318, 0.326) * cleanWallGrain;
        albedo = mix(albedo, concreteUnder, paintPeel * 0.46 * isStencilPaint);
        rough = 0.96;
      }
    } else if (uMatHint < 0.5 && (vWorldPos.y > 0.38 || (uOpaqueTerrain && vWorldPos.y > 0.075))) {
      // Stage 2.62 + Step 5.1: Clean matte porous concrete / ruberoid grain on roofs, parapets, low 1F ruin floors, talus & collapsed slabs!
      sampleTriplanarPBR(uTex0, uNorm0, vWorldPos, N, 0.58, texC, bumpN, texR);
      vec3 roofGrain = clamp(vec3(1.0) + (texC - 0.90) * 0.68, vec3(0.80), vec3(1.10));
      albedo *= roofGrain;
      N = safeNormalize(mix(N, bumpN, 0.20 * (1.0 - distAntiShimmer * 0.80)));
      rough = clamp(max(rough, 0.89), 0.87, 0.97);
    } else {
      // Smooth world-space organic splatting across Soil/Grass/Mud, Urban Concrete/Gravel & Wet Asphalt (ZERO hard tile seams!)
      float edgeN =
        (sin(vWorldPos.x * 2.4 + cos(vWorldPos.z * 2.1) * 1.3) +
         cos(vWorldPos.z * 4.3 - vWorldPos.x * 3.7) * 0.48) * 0.028;
      float m = clamp(vMat.x + edgeN, 0.0, 1.0);

      // Smooth weights for concrete/courtyard (around 0.15) and wet asphalt (around 0.26..0.44)
      float wConc = smoothstep(0.115, 0.148, m) * (1.0 - smoothstep(0.190, 0.235, m));
      float wAsph = smoothstep(0.205, 0.278, m) * (1.0 - smoothstep(0.46, 0.56, m));
      float wSoil = clamp(1.0 - max(wConc, wAsph), 0.0, 1.0);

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
        blendN += safeNormalize(sN1 + sN2) * wSoil;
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
      bumpN = safeNormalize(blendN / wTot);
      texR = blendR / wTot;

      // Crushed gravel & damp slate shoulder dusting right along road/urban transition edges (strictly cold nocturnal slate, 0% warm mud!)
      float shoulderBand = smoothstep(0.08, 0.17, m) * (1.0 - smoothstep(0.22, 0.31, m)) * step(0.65, N.y);
      float gritPatch = clamp(sin(vWorldPos.x * 7.8 + vWorldPos.z * 6.4) * 0.5 + 0.5, 0.0, 1.0);
      vec3 gravelMud = mix(vec3(0.145, 0.175, 0.225), vec3(0.185, 0.222, 0.282), gritPatch);
      albedo = mix(albedo, gravelMud, shoulderBand * 0.28);

      vec3 smoothGroundTex = mix(texC * 1.14, vec3(0.95), distAntiShimmer * 0.62);
      albedo *= mix(vec3(1.0), smoothGroundTex, 0.91);
      // Close-up underfoot asphalt/concrete micro-aggregate & faint tar-seam relief in SquadCam (fades past 11m, 0 extra samplers!)
      float nearGroundK = (1.0 - smoothstep(3.8, 11.5, camDist)) * step(0.80, N.y) * max(wAsph, wConc);
      if (nearGroundK > 0.01) {
        float gritFine = sin(vWorldPos.x * 29.0 + vWorldPos.z * 23.0) * cos(vWorldPos.z * 37.0 - vWorldPos.x * 19.0);
        float tarWiggle = abs(sin(vWorldPos.x * 3.1 + sin(vWorldPos.z * 4.7) * 0.55) * cos(vWorldPos.z * 2.9 - cos(vWorldPos.x * 4.3) * 0.45));
        float fineCrack = 1.0 - smoothstep(0.0, 0.042, tarWiggle);
        albedo *= (1.0 + gritFine * 0.045 * nearGroundK - fineCrack * 0.18 * nearGroundK);
        rough = clamp(rough + (gritFine * 0.05 + fineCrack * 0.14) * nearGroundK, 0.08, 0.98);
      }
      N = safeNormalize(mix(N, bumpN, 0.56 * (1.0 - distAntiShimmer * 0.72)));
      rough = mix(mix(rough, texR, 0.85), 0.92, distAntiShimmer * 0.58);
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
  float rawShadow = calcShadow(vLightPos, max(rawNdl, 0.0));
  float shadow = rawShadow;
  float rawClouds = calcCloudShadow(vWorldPos.xz, uMatHint < -0.5 ? 0.0 : uTime);
  float clouds = rawClouds;
  if (uMatHint < -0.5) {
    // Stage 2.44 (?v=244a): Uniform overcast night sky illumination across center & left/right flanks
    // (eliminates pitch-black building-shadow lakes around ШТ-1/БПЛА-1 and ШТ-3/РЭБ/БПЛА-2 while keeping subtle 12% directional relief!)
    shadow = mix(0.968, 1.0, shadow);
    clouds = mix(0.992, 1.0, clouds);
  } else if (uMatHint < 0.5 && vWorldPos.y < 0.25 && N.y > 0.85) {
    // Stage 2.52 (?v=252a): Overcast night sky lighting on flat outskirts ground (eliminates harsh sunlit-vs-shadow
    // carpet cutoff between left moonlit outskirts behind БТР and right shadowed outskirts behind БПЛА-2!)
    shadow = mix(0.28, 0.34, shadow);
  }
  float sunVis = shadow * clouds;

  // Cold overcast frontline skylight + gentle bounced earth fill + soft grazing edge lift
  bool isArch3D = (uMatHint >= -0.5 && uMatHint < 0.5) && (vWorldPos.y > 0.10 || abs(N.y) < 0.82);
  if (isArch3D) {
    // A south-west key separates the two visible sides of each block.
    vec3 archL = safeNormalize(vec3(-0.48, 0.58, 0.66));
    float archRawNdl = dot(N, archL);
    float archWrap = clamp((archRawNdl + 0.14) / 1.14, 0.0, 1.0);
    ndl = archWrap * (0.42 + 0.58 * archWrap);
    sunVis = mix(0.84, 1.0, shadow) * mix(0.92, 1.0, clouds);
  }
  float hemi = smoothstep(-0.95, 0.95, N.y);
  float backFill = max(dot(N, safeNormalize(vec3(-L.x, 0.42, -L.z))), 0.0) * (isArch3D ? 0.18 : 0.19);
  vec3 effSkyCol = uSkyCol;
  vec3 effGroundCol = uGroundCol;
  vec3 effLightCol = uLightCol;
  bool isFlatGround = (uMatHint >= -0.5 && uMatHint < 0.5) && !isArch3D;
  if (uMatHint < -0.5) {
    // Wet asphalt under overcast light.
    float skyLum = dot(uSkyCol, vec3(0.30, 0.56, 0.14));
    float gndLum = dot(uGroundCol, vec3(0.30, 0.56, 0.14));
    float litLum = dot(uLightCol, vec3(0.30, 0.56, 0.14));
    vec3 steelCool = vec3(1.06,1.025,.98);
    effSkyCol = mix(vec3(skyLum), uSkyCol, 0.10) * steelCool * 0.94;
    effGroundCol = mix(vec3(gndLum), uGroundCol, 0.10) * steelCool * 0.94;
    effLightCol = mix(vec3(litLum), uLightCol, 0.10) * steelCool * 0.74;
  } else if (isFlatGround) {
    // Stage 2.63 (?v=263a): Matching cold nocturnal blue-steel lighting on all flat outskirts & courtyard ground (ZERO warm sun/hemi wash!)
    float skyLum = dot(uSkyCol, vec3(0.30, 0.56, 0.14));
    float gndLum = dot(uGroundCol, vec3(0.30, 0.56, 0.14));
    float litLum = dot(uLightCol, vec3(0.30, 0.56, 0.14));
    vec3 groundCool = vec3(0.935, 1.022, 1.168);
    effSkyCol = mix(vec3(skyLum), uSkyCol, 0.11) * groundCool * 0.95;
    effGroundCol = mix(vec3(gndLum), uGroundCol, 0.11) * groundCool * 0.95;
    effLightCol = mix(vec3(litLum), uLightCol, 0.11) * groundCool * 0.68;
  } else if (isArch3D) {
    // Neutral diffuse light on prefabricated concrete.
    float skyLum = dot(uSkyCol, vec3(0.30, 0.56, 0.14));
    float gndLum = dot(uGroundCol, vec3(0.30, 0.56, 0.14));
    float litLum = dot(uLightCol, vec3(0.30, 0.56, 0.14));
    vec3 archCool = vec3(1.029, 1.000, 0.967);
    effSkyCol = mix(vec3(skyLum), uSkyCol, 0.02) * archCool * 1.10;
    effGroundCol = mix(vec3(gndLum), uGroundCol, 0.02) * archCool * 1.36;
    effLightCol = mix(vec3(litLum), uLightCol, 0.02) * archCool * 0.64;
  } else if (uMatHint > 0.5) {
    // Step 4.6: Neutral overcast frontline lighting on 3D armor, infantry & HQ so Soviet 4BO olive-khaki & burlap sandbags never turn icy blue!
    float skyLum = dot(uSkyCol, vec3(0.30, 0.56, 0.14));
    float gndLum = dot(uGroundCol, vec3(0.30, 0.56, 0.14));
    float litLum = dot(uLightCol, vec3(0.30, 0.56, 0.14));
    vec3 unitBal = vec3(1.03, 1.01, 0.94);
    effSkyCol = mix(vec3(skyLum), uSkyCol, 0.06) * unitBal * 1.18;
    effGroundCol = mix(vec3(gndLum), uGroundCol, 0.06) * unitBal * 1.24;
    effLightCol = mix(vec3(litLum), uLightCol, 0.06) * unitBal * 1.12;
  }
  vec3 ambient = mix(effGroundCol * 1.04, effSkyCol, hemi) + effSkyCol * backFill;
  // "Dark Zone" cold twilight canyon shading on lower facades, plinths, doorways & street floor (uMatHint < 0.5):
  // preserves readable cold steel-blue urban silhouettes with a hard non-black ambient floor (0 extra samplers!)
  if (uCanyonShadow > 0.01 && uMatHint < 0.5) {
    float canyonLow = (1.0 - smoothstep(0.0, 5.8, vWorldPos.y)) * uCanyonShadow;
    float canyonWall = 0.74 + 0.26 * (1.0 - abs(N.y));
    float canyonScale = (uMatHint < -0.5) ? 0.18 : (isArch3D ? 0.08 : 0.68);
    float canyonDark = clamp(canyonLow * canyonWall * canyonScale, 0.0, 0.68);
    vec3 canyonTint = (uMatHint < -0.5)
      ? vec3(0.80, 0.89, 0.98)
      : (isArch3D ? vec3(0.92, 0.93, 0.95) : vec3(0.44, 0.55, 0.74));
    ambient *= mix(vec3(1.0), canyonTint, canyonDark);
    sunVis *= (1.0 - clamp(canyonLow * ((uMatHint < -0.5) ? 0.14 : (isArch3D ? 0.07 : 0.62)), 0.0, 0.66));
  }
  vec3 ambFloor = (uMatHint < -0.5)
    ? vec3(0.148, 0.182, 0.217)
    : (isArch3D ? vec3(0.346, 0.350, 0.356) : vec3(0.032, 0.040, 0.052));
  // Use world height above the rig support, not each animated limb's origin.
  float legToShoulder = smoothstep(.07, .245, vWorldPos.y - uUnitSupportY);
  float squadFill = uUnitSquadFill * (uMatHint > 1.5 ? mix(.12, .85, legToShoulder) : 1.);
  if (uMatHint > 0.5 && uUnitSquadFill > 0.001) {
    vec3 sqHemiFloor = mix(vec3(0.18, 0.20, 0.22), vec3(0.32, 0.35, 0.38), hemi);
    ambFloor = mix(ambFloor, sqHemiFloor, squadFill);
  }
  ambient = max(ambient, ambFloor);
  if (uOpaqueTerrain && isArch3D) {
    float skyAccess = smoothstep(0.52, 3.80, vWorldPos.y);
    float facingUp = smoothstep(0.55, 0.95, N.y);
    float concreteCapMask = smoothstep(0.22, 0.27, dot(vCol, vec3(0.3333)));
    float indirect = 0.064 * skyAccess + mix(0.042, 0.092, concreteCapMask) * facingUp * skyAccess;
    indirect += 0.285 * (1.0 - smoothstep(0.0, 0.46, ndl));
    ambient += vec3(1.035, 1.0, 0.965) * indirect;
    float exposure = mix(0.65, 1.0, skyAccess);
    ambient *= exposure;
    sunVis *= exposure;
  }
  if (uMatHint < -0.5) {
    ambient *= roadAo;
    sunVis *= mix(0.62, 1.0, roadAo);
  }

  // Physically driven roughness specular + reflective rainwater puddles (vMat.x > 0.86)
  float smoothVal = clamp(1.0 - rough, 0.04, 0.95);
  float specPow = mix(10.0, 68.0, smoothVal * smoothVal);
  float ovSpecDamp = smoothstep(24.0, 32.0, uFogEnd);
  float specStrength = mix(0.045, 0.56, smoothVal) * mix(1.0, 0.10, isMatteGear) * ((uMatHint < -0.5) ? mix(0.42, 0.045, ovSpecDamp) : (isArch3D ? 0.24 : 1.0));
  float spec = pow01(dot(N, H), specPow) * specStrength * sunVis * smoothstep(0.0, 0.14, ndl);
  vec3 specTint = mix(effLightCol, effLightCol * (albedo * 2.5 + vec3(0.24)), isGunMetal * 0.74);
  float fresnel = pow01(1.0 - dot(N, V), 3.1);
  float isNight = smoothstep(1.22, 1.48, uSkyCol.b / max(0.02, uSkyCol.r));
  float rim = fresnel * (0.16 + smoothVal * 0.15 + isNight * 0.34) * mix(1.0, 0.28, isMatteGear) * (isArch3D ? 0.06 : (uMatHint > 0.5 ? 0.22 : 1.0));

  // Reflective dark rainwater puddles (explicit vMat.x > 0.86 OR wet asphalt spots where rough < 0.26; disabled on elevated 3D roofs/HVAC!)
  // Muted mirror sheen catching twilight sky + all 4 live streetlights/flashlight (uDynPos0..3, 0 extra samplers!)
  float archNoPuddle = isArch3D ? 0.0 : 1.0;
  float texWetPuddle = (uMatHint < -0.5)
    ? ((1.0 - smoothstep(0.22, 0.32, rough)) * step(0.86, N.y) * mix(0.32, 0.06, ovSpecDamp))
    : ((1.0 - smoothstep(0.10, 0.28, rough)) * step(0.84, N.y) * (1.0 - step(0.5, uMatHint)) * archNoPuddle);
  float isPuddle = (uMatHint < -0.5)
    ? texWetPuddle
    : (max(smoothstep(0.86, 0.95, vMat.x) * step(0.85, N.y), texWetPuddle * 0.82) * archNoPuddle);
  vec3 reflDir = reflect(-V, N);
  vec3 puddleSky = mix(effSkyCol * 0.72, effLightCol * 0.68, pow01(dot(reflDir, L), 12.0));
  if (isPuddle > 0.01 && uMatHint > -0.5) {
    puddleSky += addPuddleLampRefl(uDynPos0, uDynCol0, vWorldPos, reflDir);
    puddleSky += addPuddleLampRefl(uDynPos1, uDynCol1, vWorldPos, reflDir);
    puddleSky += addPuddleLampRefl(uDynPos2, uDynCol2, vWorldPos, reflDir);
    puddleSky += addPuddleLampRefl(uDynPos3, uDynCol3, vWorldPos, reflDir);
    // Keep wet puddle base dark & low-roughness so streetlight reflections stay crisp yet muted (never glaring silver!)
    rough = mix(rough, 0.13, isPuddle * 0.85);
  }
  albedo = mix(albedo, mix(albedo * 0.72, puddleSky, 0.24 + fresnel * 0.18), isPuddle);

  // Crisp moonlight architectural edge contour on trenches & roads during night ops (muted on 3D buildings & units so 4BO armor stays olive-khaki!)
  float roadFlatGuard = (uMatHint < -0.5) ? (roadAo * 0.055) : (isArch3D ? 0.055 : (uMatHint > 0.5 ? 0.14 : 1.0));
  vec3 moonContour = effSkyCol * (isNight * (smoothstep(0.28, 0.88, 1.0 - abs(N.y)) * 0.28 + smoothstep(0.65, 0.98, N.y) * 0.14)) * roadFlatGuard;
  vec3 col = albedo * (ambient + effLightCol * ndl * sunVis) + specTint * spec * ((uMatHint < -0.5) ? roadAo : 1.0) + effSkyCol * (rim * ((uMatHint < -0.5) ? (roadAo * 0.10) : 1.0)) + moonContour;
  if (uMatHint < -0.5) {
    // Compensate post-pass lens edge vignette relative to active camera X so panned West/East outskirts extensions match center brightness!
    float flankNorm = clamp(abs(vWorldPos.x - uEyePos.x) / 22.0, 0.0, 1.0);
    float ovMode = smoothstep(24.0, 32.0, uFogEnd);
    col *= (1.0 + 0.05 * smoothstep(0.35, 0.95, flankNorm) * ovMode);
    // Stage 2.51 (?v=251a): Multiplicative pit exposure lift preserves 100% of dark basalt stone texture (ZERO flat grey clamp puddle!)
    // while keeping deepest SSAO crease cleanly inside minCraterBowlLuma 15..22!
    float inPitFloor = max(
      1.0 - smoothstep(-0.115, -0.015, vWorldPos.y),
      smoothstep(0.24, 0.38, vMat.y) * (1.0 - smoothstep(0.024, 0.045, vWorldPos.y))
    );
    vec3 sqBaseFloor = mix(vec3(0.0088, 0.0108, 0.0138), vec3(0.0070, 0.0088, 0.0112), inPitFloor);
    vec3 ovBaseFloor = mix(vec3(0.0088, 0.0108, 0.0138), vec3(0.0070, 0.0088, 0.0112), inPitFloor);
    vec3 baseFloor = mix(sqBaseFloor, ovBaseFloor, ovMode);
    vec3 softLift = mix(vec3(0.0010, 0.0014, 0.0019), vec3(0.0011, 0.0015, 0.0020), ovMode);
    col = col + softLift * (1.0 - clamp(dot(col, vec3(0.333)) * 3.8, 0.0, 1.0));
    col = max(col, baseFloor);
  }

  if (uOpaqueTerrain && isArch3D && abs(vNorm.y) < 0.45) {
    // Exterior precast facade panels (vCol.g >= 0.26) keep porous concrete bounce;
    // recessed glass and dusty-ash interior apartment partitions (vCol.g ~ 0.15..0.20) keep natural shaded cellular depth (Overview luma = 22..36)!
    float masonry = smoothstep(0.23, 0.27, vCol.g);
    // Preserve the soot silhouette in shadow instead of lifting it to clean concrete.
    float bounce = mix(0.082, 0.031, float(wornPanel && vPackedMat.y < -2.5)) * masonry;
    col = max(col, vec3(1.005, 1.0, 0.995) * bounce * (0.88 + 0.6 * albedo.g));
  }

  // Add 4 dynamic frontline point lights (explosions, flashlight & muzzle flashes casting wet glints on puddles!)
  // Stage 3.6: Suppress warm yellow-orange point-light wash on matte soldier meshes (isMatteGear > 0.5) in ALL views
  // (SquadCam AND Overview) so ambush muzzle/impact flashes NEVER paint troops' uniforms yellow (0 extra samplers!)
  float streetUnitWarmGuard = max(step(0.5, uMatHint) * (1.0 - smoothstep(24.0, 32.0, uFogEnd)), isMatteGear);
  float ptGloss = max(vMat.x * 0.65, clamp(1.0 - rough, 0.05, 0.96)) * mix(1.0, 0.16, isMatteGear);
  vec3 ptSum = vec3(0.0);
  if (uMatHint < -0.5 || isFlatGround) {
    // Stage 2.63 (?v=263a): Strictly 100% cold lunar steel vec3(0.68, 0.80, 1.0) <= 0.05 on all roads, sidewalks, yards & ground!
    ptSum += addPointLight(vec4(uDynPos0.xyz, min(uDynPos0.w, 1.8)), uDynCol0, vWorldPos, N, V, albedo, ptGloss);
    ptSum += addPointLight(vec4(uDynPos1.xyz, min(uDynPos1.w, 1.8)), uDynCol1, vWorldPos, N, V, albedo, ptGloss);
    ptSum += addPointLight(vec4(uDynPos2.xyz, min(uDynPos2.w, 1.8)), uDynCol2, vWorldPos, N, V, albedo, ptGloss);
    ptSum += addPointLight(vec4(uDynPos3.xyz, min(uDynPos3.w, 1.8)), uDynCol3, vWorldPos, N, V, albedo, ptGloss);
    float inCraterBowl = 1.0 - smoothstep(-0.08, -0.015, vWorldPos.y);
    float ptNeutral = min(0.05, dot(ptSum, vec3(0.30, 0.54, 0.16)) * mix(0.08, 0.03, inCraterBowl));
    ptSum = vec3(0.68, 0.80, 1.00) * ptNeutral;
  } else {
    ptSum += addPointLight(uDynPos0, uDynCol0, vWorldPos, N, V, albedo, ptGloss);
    ptSum += addPointLight(uDynPos1, uDynCol1, vWorldPos, N, V, albedo, ptGloss);
    ptSum += addPointLight(uDynPos2, uDynCol2, vWorldPos, N, V, albedo, ptGloss);
    ptSum += addPointLight(uDynPos3, uDynCol3, vWorldPos, N, V, albedo, ptGloss);
    if (isArch3D) {
      // Limit the warm sodium cast on concrete near the street.
      float ptArchLum = min(0.052, dot(ptSum, vec3(0.30, 0.54, 0.16)) * 0.15);
      ptSum = vec3(0.96, 1.00, 1.03) * ptArchLum;
    } else if (streetUnitWarmGuard > 0.01) {
      float warmBias = clamp((ptSum.r - ptSum.b) * 1.4, 0.0, 1.0);
      float neutralPt = dot(ptSum, vec3(0.28, 0.54, 0.18));
      vec3 mutedPt = mix(ptSum, vec3(neutralPt * 0.42, neutralPt * 0.42, neutralPt * 0.44), warmBias * 0.92);
      ptSum = mix(ptSum, mutedPt, streetUnitWarmGuard);
    }
  }
  col += ptSum;

  // HDR emissive boost (triggers warm bloom halo on fires, flashes & lit windows!)
  if (uEmissive > 0.01) {
    col = mix(col, albedo * (1.28 + uEmissive * 0.45), clamp(uEmissive, 0.0, 1.0));
  }
  // Natural backlit Fresnel silhouette separation + subtle lower-world doorway depth bounce (0 extra samplers!)
  float streetFogMode = (1.0 - smoothstep(24.0, 32.0, uFogEnd));
  if (streetFogMode > 0.01 && uMatHint < 0.5) {
    float wallVert = smoothstep(0.35, 0.92, 1.0 - abs(N.y));
    float doorwayPocket = (1.0 - smoothstep(0.32, 2.4, vWorldPos.y)) * step(0.26, vWorldPos.y) * wallVert;
    vec3 underBounce = vec3(0.022, 0.038, 0.064);
    col += underBounce * (doorwayPocket * (0.18 + fresnel * 0.22) * streetFogMode);
    // Subtle cold architectural rim contour on shadowed walls so urban geometry always reads cleanly without flare
    col += vec3(0.004, 0.006, 0.010) * (wallVert * (0.28 + fresnel * 0.72) * streetFogMode);
  }
  if (uMatHint > 0.5 && streetFogMode > 0.01) {
    float unitEdge = pow01(1.0 - dot(N, V), 2.5);
    vec3 baseRimTone = mix(uSkyCol * 1.35, vec3(0.76, 0.84, 0.94), 0.42);
    col += baseRimTone * (unitEdge * (0.16 + 0.10 * uCanyonShadow) * mix(1.0, 0.44, isMatteGear) * streetFogMode);
    if (uEmissive > 0.16) {
      vec3 rimTone = mix(uSkyCol * 1.15, vec3(0.96, 0.86, 0.74), 0.52);
      col += rimTone * (unitEdge * clamp(uEmissive * 1.48, 0.0, 0.58) * mix(1.0, 0.58, isMatteGear) * streetFogMode);
    }
  }
  // Player infantry in SquadCam. The rig supplies separate cloth, steel,
  // webbing and skin albedos. Preserve their ratios in the street shadow.
  if (uMatHint > 1.5) {
    float key = max(dot(N,normalize(vec3(-.52,.79,.36))),0.);
    float sky = .5+.5*N.y;
    float cloth = 1.-smoothstep(.09,.28,vMat.x);
    float weave = 1.+.042*cloth*sin(vLocalPos.x*184.)*cos(vLocalPos.y*230.);
    float value = .19 + .24*sky + .23*key + .18*max(dot(N,L),0.)*sunVis;
    float upSideRim = pow01(1.0 - dot(N, V), 2.6) * smoothstep(-0.10, 0.76, N.y + 0.35 * abs(N.x));
    float grey = dot(vCol, vec3(.30,.59,.11));
    vec3 fabric = mix(vCol, grey * vec3(.97, 1., 1.02), .60 * cloth * uUnitSquadFill);
    vec3 fill = vec3(.90,.96,1.) * (grey * (.055 + .05*sky) + .014*upSideRim);
    col = fabric * (value * weave) + .04*col + vec3(.010,.012,.014)*fresnel + fill*squadFill;
  } else if (uMatHint > 0.5 && uUnitSquadFill > 0.001) {
    float upSideRim = pow01(1.0 - dot(N, V), 2.5) * smoothstep(-0.10, 0.76, N.y + 0.35 * abs(N.x));
    col += mix(albedo * 0.55, vec3(0.46, 0.52, 0.58), 0.42) * (upSideRim * 0.20 * squadFill);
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

  // Layered Dark Zone cold twilight depth haze in SquadCam (0 extra samplers!):
  // - Near 2-3 tiles stay razor-sharp & high-contrast under tactical flashlight + sodium streetlamps;
  // - Beyond 3-4 tiles the street softens into readable cold steel-blue dusk mist with towering 3-5 story silhouettes!
  float dist = length(uEyePos - vWorldPos);
  float rawFog = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 1.0);
  float viscousStreetFog = rawFog * rawFog * (2.05 - 1.05 * rawFog);
  float roofSilhouetteLift = smoothstep(3.4, 6.2, vWorldPos.y) * (1.0 - step(0.5, uMatHint)) * streetFogMode;
  float canyonMistCap = mix(0.86, 0.93, uCanyonShadow) * (1.0 - roofSilhouetteLift * 0.16);
  float fogF = mix(min(rawFog, 0.24), clamp(viscousStreetFog * canyonMistCap, 0.0, canyonMistCap), streetFogMode);
  // Glowing sodium streetlamps pierce cleanly through cold twilight haze
  fogF *= (1.0 - lampGlow * 0.68);
  // Direct-LOS combat silhouettes punch slightly cleaner through mid-alley haze without breaking !hasLos concealment
  float losUnitMistCut = step(0.5, uMatHint) * smoothstep(0.16, 0.34, uEmissive) * streetFogMode;
  fogF *= (1.0 - losUnitMistCut * 0.44);
  // Dense ground-hugging lower mist blanket rolling beyond 2.5 tiles (thickest below y = 2.0m!)
  float lowMist = (1.0 - smoothstep(-0.12, 1.95 + 0.45 * uCanyonShadow, vWorldPos.y))
    * smoothstep(mix(6.4, 4.6, uCanyonShadow), mix(21.0, 14.5, uCanyonShadow), dist)
    * mix(0.035, 0.25 + 0.13 * uCanyonShadow, streetFogMode);
  float mistSwirl = 0.80 + 0.20 * sin(vWorldPos.x * 0.44 + (uMatHint < -0.5 ? 0.0 : uTime) * 0.24 + cos(vWorldPos.z * 0.38));
  // Smooth outer-perimeter atmospheric dissolve beyond playable city blocks (eliminates hard rectangular map cutoff, 0 extra samplers!)
  float outEdge = 0.0;
  if (uMapBounds.z > 1.0 && uMapBounds.w > 1.0 && uMatHint > -0.5 && uMatHint < 0.5) {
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
  } else if (uMatHint < -0.5) {
    // Stage 2.63 (?v=263a): Cold nocturnal blue-steel mist + seamless outer border dissolve into outskirts ground
    float fogLum = max(0.052, dot(uFogCol, vec3(0.30, 0.56, 0.14)) * 1.45);
    vec3 roadMistCol = vec3(fogLum * 0.78, fogLum * 0.99, fogLum * 1.28);
    float roadLowMist = clamp(lowMist * mistSwirl * 0.36, 0.0, 0.10) * streetFogMode;
    col = mix(col, roadMistCol, roadLowMist);
    float roadFogK = mix(min(rawFog, 0.025), clamp(fogF * 0.64, 0.0, 0.70), streetFogMode);
    col = mix(col, roadMistCol * 1.03, roadFogK);
    col *= roadFow;
    if (uMapBounds.z > 1.0 && uMapBounds.w > 1.0 && uMapBounds.x >= -5.0) {
      float effMinX = min(0.0, uMapBounds.x + 17.74);
      float effMaxX = max(uMapBounds.z - 17.74, uMapBounds.z);
      float dLeft = vWorldPos.x - effMinX;
      float dRight = effMaxX - vWorldPos.x;
      float dNorth = vWorldPos.z - uMapBounds.y;
      float sideBorderT = 1.0 - smoothstep(0.0, 2.35, max(0.0, min(dLeft, dRight)));
      float northBorderT = 1.0 - smoothstep(0.0, 2.20, max(0.0, dNorth));
      float borderT = max(sideBorderT, northBorderT);
      if (borderT > 0.001) {
        vec3 outAmb = mix(effGroundCol * 1.04, effSkyCol, hemi) + effSkyCol * backFill;
        outAmb = max(outAmb, vec3(0.044, 0.056, 0.074));
        float outSunVis = mix(0.28, 0.34, rawShadow) * rawClouds;
        vec3 outBaseAlb = vec3(0.078, 0.082, 0.088);
        vec3 outRefCol = outBaseAlb * (outAmb + effLightCol * ndl * outSunVis);
        outRefCol = mix(outRefCol, roadMistCol * 0.72, clamp(fogF * 0.85, 0.0, 0.42));
        col = mix(col, outRefCol, borderT * borderT * (3.0 - 2.0 * borderT));
      }
    }
  } else {
    // Step 3.1 (feat/v1.2-panel-city): Cold ash-grey atmospheric mist on 3D panel buildings (B >= G >= R, zero blue wash)
    float archFogLum = dot(uFogCol, vec3(0.30, 0.56, 0.14));
    vec3 archFogBase = mix(vec3(archFogLum), uFogCol, 0.03) * vec3(0.986, 1.000, 1.015);
    vec3 baseFogUse = isArch3D ? archFogBase : uFogCol;
    vec3 streetMistCol = isArch3D
      ? (archFogBase * 1.10 + vec3(0.008, 0.009, 0.011))
      : mix(uFogCol, uFogCol * 1.15 + vec3(0.014, 0.024, 0.040), 0.44);
    col = mix(col, streetMistCol, clamp(lowMist * mistSwirl, 0.0, isArch3D ? 0.14 : 0.24));
    float sunAlign = pow01(dot(-V, L), 4.0);
    float horizonLift = smoothstep(-0.08, 0.34, -V.y);
    vec3 horizonSteel = isArch3D
      ? (archFogBase * 1.16 + vec3(0.010, 0.011, 0.013))
      : (uFogCol * vec3(1.20, 1.28, 1.42) + vec3(0.032, 0.052, 0.084));
    vec3 hazeLight = isArch3D ? (effLightCol * 0.24) : (uLightCol * 0.30);
    vec3 hazeCol = mix(mix(baseFogUse, horizonSteel, horizonLift * (isArch3D ? 0.36 : 0.58)), hazeLight, sunAlign * 0.16);
    col = mix(col, hazeCol, max(fogF, edgeMist * 0.97));
    // Soft rear base-zone darkening gradient (strictly preserves readable dark-slate floor, never pitch black; 0 extra samplers!)
    if (uRearZoneDim.z > 0.001) {
      float rearT = smoothstep(uRearZoneDim.x, uRearZoneDim.y, vWorldPos.z);
      float rearK = rearT * uRearZoneDim.z * mix(1.0, 0.22, step(0.5, uMatHint));
      col = mix(col, max(baseFogUse * 0.44, vec3(0.042, 0.045, 0.050)), rearK * 0.44);
      col *= (1.0 - rearK * 0.22);
    }
  }

  if (uFlir < .5) {
    if (uMatHint < -.5) {
      col = dot(col,vec3(.26,.63,.11))*vec3(1.070,1.018,.957);
    } else if (uMatHint > 2.5) {
      // 3 = field camouflage, 4 = burnt steel. Keep the diffuse relief
      // even in a fully shadowed canyon and compress specular highlights.
      float paint = clamp(dot(vCol,vec3(.28,.62,.10))*3.,0.,1.);
      float relief = .42*max(N.y,0.)+.32*max(dot(N,L),0.)+.26*paint;
      float lit = dot(col,vec3(.28,.62,.10));
      float value = uMatHint > 3.5 ? .068+.016*relief :
        clamp(.109+.091*relief+.17*lit,.116,.292);
      col = value*(uMatHint > 3.5 ? vec3(1.05,1.,.92) : vec3(1.095,1.013,.792));
    } else if (isArch3D && vNorm.y > .96 && vWorldPos.y > 3.4 && vCol.g < .135) {
      float seam = 1.-smoothstep(.006,.030,abs(fract(vWorldPos.x+.17)-.5));
      col = vec3(1.058,1.,.939)*(.073+.007*surfaceGrain(vWorldPos)-.010*seam);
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

  // The same program also draws translucent units, silhouettes and effects.
  gl_FragColor = vec4(col, clamp(uAlpha, 0.0, 1.0));
  if (uOpaqueTerrain) gl_FragColor.a = 1.0;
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
    splashN = safeNormalize(sd + vec2(0.0001)) * band * 0.42;
  }

  vec3 N = safeNormalize(vec3(
    (r1 - 0.5) * 0.18 + (r3 - 0.5) * 0.11 + (r4 - 0.5) * 0.06 + splashN.x,
    1.0,
    (r2 - 0.5) * 0.18 + (r3 - 0.5) * 0.10 - (r4 - 0.5) * 0.06 + splashN.y
  ));
  vec3 V = safeNormalize(uEyePos - vWorldPos);
  vec3 L = safeNormalize(uLightDir);
  vec3 H = safeNormalize(L + V);

  float fresnel = pow01(1.0 - dot(N, V), 3.0);
  float spec = pow01(dot(N, H), 72.0) * 0.65;
  float broadGlint = pow01(dot(N, H), 16.0) * 0.16;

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
    vec3 Hf = safeNormalize(safeNormalize(toF) + V);
    float fSpec = pow01(dot(N, Hf), 22.0);
    waterCol += uDynCol0 * (fAtten * fAtten * (0.28 + fSpec * 1.25));
  }

  vec3 foamCol = vec3(0.72, 0.76, 0.76);
  waterCol = mix(waterCol, foamCol, clamp(shoreFoamBand * 0.56 + bankEdge * 0.14 + splashFoam * 0.78, 0.0, 0.85));

  if (uFrozen > 0.5) {
    waterCol = mix(vec3(0.42, 0.48, 0.52), vec3(0.64, 0.69, 0.72), wave * 0.35 + bankEdge * 0.3);
  }

  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.42);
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
  vNorm = safeNormalize(mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNorm);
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

  vec3 N = safeNormalize(vNorm);
  vec3 L = safeNormalize(uLightDir);
  // Two-sided soft wrap lighting for realistic sparse autumn canopy
  float ndl = abs(dot(N, L)) * 0.65 + 0.35;
  vec3 ambient = mix(uGroundCol, uSkyCol, 0.55);
  vec3 col = tex.rgb * vCol * (ambient + uLightCol * ndl * 0.85);

  float dist = length(uEyePos - vWorldPos);
  float fogF = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.42);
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
uniform float uTime;

float flameHash21(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float flameValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(flameHash21(i), flameHash21(i + vec2(1.0, 0.0)), u.x),
    mix(flameHash21(i + vec2(0.0, 1.0)), flameHash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  // Organic multi-segment 3D flame petal & upper soot-dissolve mode (vUv.y < -0.01, 0 extra samplers!)
  if (vUv.y < -0.01) {
    float seed = floor(vUv.x);
    float xSide = (fract(vUv.x) - 0.5) / 0.48; // -1..+1 across curved ribbon width
    float h = clamp((-vUv.y - 0.02) / 0.98, 0.0, 1.0); // 0 at glowing coals -> 1 at smoke dissolve tip
    float tFlow = uTime * (2.55 + 0.42 * fract(seed * 0.37));

    vec2 np = vec2(xSide * 1.65 + seed * 3.17, h * 3.55 - tFlow);
    float n1 = flameValueNoise(np);
    float n2 = flameValueNoise(np * 2.25 + vec2(4.7, -tFlow * 0.72));
    float n3 = flameValueNoise(np * 4.50 - vec2(2.3, tFlow * 1.24));
    float fbm = n1 * 0.52 + n2 * 0.32 + n3 * 0.16;

    // Slender undulating flame tongue spine with split licking wisps & deep Gaussian edge softness (zero X-plane creases!)
    float meander = (n1 - 0.5) * (0.52 * pow(h, 0.78)) + 0.16 * sin(h * 6.4 - tFlow * 1.85 + seed * 1.9) * h;
    float dist = abs(xSide - meander);
    float belly = 0.70 * pow(max(0.0, 1.0 - h * 0.78), 0.66) + 0.14 * sin(clamp(h * 1.28, 0.0, 1.0) * 3.14159);
    float erosion = (1.0 - fbm) * (0.18 + 0.80 * h * h);
    float rawShape = 1.0 - smoothstep(belly * 0.12, max(0.11, belly), dist + erosion * 0.62);

    // Guaranteed soft zero-alpha feather well inside all geometric ribbon borders (zero sharp corners!)
    float borderGuard = (1.0 - smoothstep(0.54, 0.96, abs(xSide)))
                      * smoothstep(0.0, 0.085, h)
                      * (1.0 - smoothstep(0.70, 0.985, h));
    float flameMask = pow(clamp(rawShape * borderGuard, 0.0, 1.0), 1.32);
    if (flameMask < 0.008) discard;

    float coreK = flameMask * (1.0 - smoothstep(0.04, 0.46, h)) * (1.0 - smoothstep(0.0, 0.36, dist));
    vec3 col;
    float a;
    if (vCol.b > 0.5) {
      // Additive incandescent layer: white-yellow core at coals -> fiery orange body -> soft crimson tip fade
      vec3 cTip  = vec3(0.58, 0.09, 0.012);
      vec3 cBody = vec3(1.00, 0.41, 0.062);
      vec3 cCore = vec3(1.00, 0.88, 0.48);
      col = mix(cTip, cBody, smoothstep(0.84, 0.18, h + (1.0 - fbm) * 0.20));
      col = mix(col, cCore, clamp(coreK * 1.25, 0.0, 1.0));
      col *= vCol.r;
      a = flameMask * (1.0 - smoothstep(0.52, 0.94, h)) * vCol.a;
    } else {
      // Alpha-blended body & upper soot hood: warm orange-crimson flame body dissolving into dark charcoal soot at tips
      float sootK = smoothstep(0.44, 0.82, h + (0.5 - fbm) * 0.24);
      vec3 warmBody = mix(vec3(0.92, 0.32, 0.050), vec3(1.00, 0.68, 0.22), clamp(coreK * 1.10, 0.0, 1.0));
      vec3 darkCrimson = vec3(0.36, 0.058, 0.014);
      vec3 sootHood = vec3(0.065, 0.064, 0.070);
      col = mix(warmBody, darkCrimson, smoothstep(0.16, 0.58, h));
      col = mix(col, sootHood, sootK);
      col *= vCol.r;
      a = flameMask * mix(0.72, 0.48, sootK) * vCol.a;
    }
    if (a < 0.008) discard;
    if (uFlir > 0.5) {
      float lum = dot(col, vec3(0.35, 0.50, 0.15));
      col = vec3(lum * 1.25);
    }
    gl_FragColor = vec4(col, a);
    return;
  }

  vec4 tex = texture2D(uVfxTex, vUv);
  float a = tex.a * vCol.a;
  // Step 2.4: Strict smooth radial edge-feather on Q0 (smoke/soft glow) so billboards NEVER show square edges
  if (vUv.x < 0.5 && vUv.y < 0.5) {
    vec2 q0Local = (vUv - vec2(0.25, 0.25)) * 4.1667;
    a *= (1.0 - smoothstep(0.58, 1.0, length(q0Local)));
  }
  if (a < 0.012) discard;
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
  vNorm = safeNormalize(nMat * aNorm);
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
    vec3 N = safeNormalize(vNorm);
    vec3 V = safeNormalize(uEyePos - vWorldPos);
    float rim = pow01(1.0 - abs(dot(N, V)), 2.2);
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
      float aoStrength = (uFlir > 0.5 && uFlir < 1.5) ? 0.34 : 0.54;
      ao = clamp(1.0 - (occ / 8.0) * aoStrength, 0.48, 1.0);
    }
  }

  vec3 col = scene * ao;
  if (uFlir < 0.5) {
    col += bloom * uBloomStrength;
    // ACES Filmic Tone Mapping + Grim Frontline Color Grading (WARNO / Broken Arrow cold desaturation!)
    col = acesFilm(col * 1.08);
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    // Preserve fiery orange explosions/tracers while muting cartoon greens/blues!
    float fireMask = clamp((col.r - col.b) * 2.2 - 0.35, 0.0, 1.0);
    float sat = mix(0.76, 1.04, fireMask);
    col = mix(vec3(luma), col, sat);
    // Neutral shadows preserve the colour of ash and asphalt.
    col *= mix(vec3(1.005,1.,.99), vec3(1.02,1.,.97), smoothstep(.18,.72,luma));
    // Subtle lens vignette focusing eye on the battlefield center
    vec2 vig = (uv - 0.5) * 1.44;
    float vAmt = clamp(1.0 - dot(vig, vig) * 0.22, 0.74, 1.0);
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
    float tl = clamp(pow01(rawLum, 0.92) + edgeBoost, 0.0, 1.0);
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
        'uOpaqueTerrain',
        'uShadowTexel', 'uAlpha', 'uTime', 'uCanyonShadow', 'uUnitSquadFill', 'uRearZoneDim', 'uOcclStart', 'uOcclEnd', 'uCutaway',
        'uUnitSupportY', 'uSkyToneMapped', 'uPlanHover', 'uWallSilhouette',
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
      ['uVp', 'uVfxTex', 'uFlir', 'uTime']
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

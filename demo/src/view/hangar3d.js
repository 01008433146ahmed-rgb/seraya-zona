// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Sprint 7: Interactive 3D Hangar & Armor X-Ray
// ("3D-АНГАР И РЕНТГЕН БРОНИ")
// Accessible from Main Menu, Army Builder cards & Battle Inspector (NO match reset!).
// Features:
//  - Full 26-unit 360° turntable inspection (drag orbit + wheel zoom + BLUE/RED + Day/FLIR)
//  - Interactive 4-Sector "РЕНТГЕН УЯЗВИМЫХ МЕСТ" (clickable 3D pins + camera focus + newbie guide)
//  - Live 3D "ПРОБНЫЙ ВЫСТРЕЛ В АНГАРЕ": Radio FPV vs Fiber-Optic FPV vs Tank APFSDS
//    with live toggleable 3D EW Jammer Truck + Translucent Violet EW Dome!
// ═══════════════════════════════════════════════════════════════════════════

import { UNIT_LIST, UNIT_TYPES } from '../core/config.js?v=49d87ed6eef8';
import { t } from '../i18n.js?v=49d87ed6eef8';
import {
  mat4Identity,
  mat4Mul,
  mat4Perspective,
  mat4LookAt,
  mat4TRS,
  clamp
} from './engine3d/math3d.js?v=49d87ed6eef8';

function projectWorldToScreen(wx, wy, wz, vp, viewW, viewH) {
  const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
  const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
  const cz = vp[2] * wx + vp[6] * wy + vp[10] * wz + vp[14];
  const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
  if (cw <= 0.001) return null;
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  if (cz / cw > 1.0) return null;
  return {
    x: (ndcX * 0.5 + 0.5) * viewW,
    y: (0.5 - ndcY * 0.5) * viewH
  };
}
import {
  MeshBuilder3D,
  VERTEX_FLOATS,
  VERTEX_STRIDE,
  makeRng3D
} from './engine3d/meshBuilder.js?v=49d87ed6eef8';
import { getUnitRig3D } from './engine3d/unitCatalog3d.js?v=49d87ed6eef8';
import { buildMatchupHtml } from './glossary.js?v=49d87ed6eef8';
import { NODE_DAMAGED, NODE_DESTROYED } from './damageModel.js?v=49d87ed6eef8';
import { soundEngine } from './sound.js?v=49d87ed6eef8';

const PRECISION_HEADER = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

const HANGAR_VERT = `${PRECISION_HEADER}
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

const HANGAR_FRAG = `${PRECISION_HEADER}
uniform vec3 uEyePos;
uniform vec3 uLightDir;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uAlpha;
uniform float uFlir;
uniform float uTime;
uniform float uPulseRim;
uniform vec3 uXrayTint;
uniform float uXrayMix;
uniform float uRimEdge;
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
    heatBoost = max(heatBoost, k * 0.94);
    float ring = smoothstep(0.18, 0.72, k) * (0.65 + 0.35 * sin(uTime * 9.0 + d * 14.0));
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

  if (uFlir > 0.5 && uPulseRim < 0.5) {
    float facet = 0.22 + max(N.y, 0.0) * 0.12 + abs(N.x) * 0.08 + abs(N.z) * 0.05;
    float hotSig = smoothstep(0.24, 0.88, heat + uEmissive * 0.72 + ember * 0.65);
    float thermal = clamp(mix(facet, 1.0, hotSig), 0.20, 1.0);
    vec3 cool = vec3(0.14, 0.18, 0.22);
    vec3 hot = vec3(0.97, 0.99, 1.0);
    gl_FragColor = vec4(mix(cool, hot, thermal), uAlpha);
    return;
  }

  // Block 4 Serious Military Steel Material (0 extra samplers!):
  // Procedural rolled-armor micro-grain, worn metallic bevel edges, deep crevice AO & filmic ACES contrast!
  float g1 = sin(vLocalPos.x * 58.0 + sin(vLocalPos.z * 47.0) * 1.4) * cos(vLocalPos.y * 52.0 - vLocalPos.x * 31.0);
  float g2 = sin(vLocalPos.x * 124.0 - vLocalPos.y * 96.0 + vLocalPos.z * 110.0);
  float microGrain = (g1 * 0.62 + g2 * 0.38) * 0.048;
  float edgeWear = pow(1.0 - abs(N.y), 2.2) * smoothstep(0.22, 0.65, specStr) * (0.55 + 0.45 * abs(g1));
  vec3 weatheredBase = base * (1.0 + microGrain) + vec3(0.14, 0.15, 0.16) * (edgeWear * 0.24);

  // Hard directional hangar spotlight + cool steel rim + deep crevice/undercarriage darkening
  float diff = max(dot(N, L), 0.0);
  float fill = max(dot(N, normalize(vec3(-0.68, 0.36, -0.58))), 0.0) * 0.24;
  float hemi = 0.5 + 0.5 * N.y;
  float creviceAo = clamp(smoothstep(-0.06, 0.48, vWorldPos.y) * 0.38 + 0.62, 0.52, 1.0) * (0.68 + 0.32 * hemi);
  vec3 ambient = mix(vec3(0.10, 0.115, 0.135), vec3(0.26, 0.31, 0.38), hemi) * creviceAo;

  float roughSpec = clamp(0.18 + specStr * 0.68 + microGrain * 1.4, 0.08, 0.95);
  float specPow = mix(16.0, 56.0, roughSpec);
  float spec = pow(max(dot(N, H), 0.0), specPow) * (0.12 + roughSpec * 0.52) * step(0.01, diff);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

  vec3 lit = weatheredBase * (ambient + vec3(1.06, 1.01, 0.93) * (diff * 1.08 + fill))
    + vec3(0.88, 0.92, 0.96) * (spec + edgeWear * 0.07)
    + vec3(0.32, 0.44, 0.58) * (fresnel * 0.18 * creviceAo);
  lit += vec3(1.0, 0.36, 0.06) * (ember * 0.95);

  // Subtle Armor X-Ray — preserves >=75% natural military steel/camo + crisp rim on selected pin 1-4
  if (uXrayMix > 0.005) {
    vec3 tinted = mix(lit, lit * 0.55 + uXrayTint * (0.34 + diff * 0.28), clamp(uXrayMix, 0.0, 0.28));
    lit = tinted;
  }
  if (uRimEdge > 0.05) {
    float edgeFresnel = pow(1.0 - max(dot(N, V), 0.0), 3.4);
    float edgePulse = 0.80 + 0.20 * sin(uTime * 5.2);
    lit += uXrayTint * (edgeFresnel * 0.85 * uRimEdge * edgePulse);
  }

  // ACES Filmic compression & slight grim desaturation (eliminates plastic toy look at close zoom!)
  vec3 aces = clamp((lit * (2.51 * lit + 0.03)) / (lit * (2.43 * lit + 0.59) + 0.14), 0.0, 1.0);
  float luma = dot(aces, vec3(0.299, 0.587, 0.114));
  lit = mix(vec3(luma), aces, 0.88);
  lit = mix(lit, base, clamp(uEmissive, 0.0, 1.0));

  float outAlpha = uAlpha;
  if (uPulseRim > 0.5) {
    // Translucent volumetric EW dome / X-ray glow
    float wave = 0.78 + 0.22 * sin(vWorldPos.y * 8.0 - uTime * 5.0);
    outAlpha = clamp(uAlpha * (0.35 + fresnel * 1.15) * wave, 0.06, 0.78);
  }

  gl_FragColor = vec4(lit, outAlpha);
}
`;

// ── Hangar Stage Geometry (Turntable Pedestal + Workshop Floor + EW Dome) ──

function buildHangarStageMesh() {
  const m = new MeshBuilder3D();
  // Calm matte dark-graphite concrete floor with crisp subtle technical grid (zero loud yellow checkers!)
  m.addBox(0, -0.30, 0, 18, 0.36, 18, [0.095, 0.105, 0.120], { topCol: [0.105, 0.115, 0.130], spec: 0.07, heat: 0.06 });
  for (let i = -7.5; i <= 7.5; i += 1.5) {
    const isMajor = Math.abs(i % 3) < 0.01;
    const col = isMajor ? [0.155, 0.175, 0.205] : [0.122, 0.134, 0.152];
    const w = isMajor ? 0.030 : 0.016;
    m.addBox(i, -0.116, 0, w, 0.008, 15, col, { spec: 0.08 });
    m.addBox(0, -0.116, i, 15, 0.008, w, col, { spec: 0.08 });
  }
  // Matte dark-graphite circular inspection turntable with subtle brushed steel rim
  m.addCylinder(0, -0.05, 0, 1.74, 1.84, 0.13, 'y', 28, [0.155, 0.170, 0.192], { spec: 0.16, heat: 0.08 });
  m.addCylinder(0, 0.015, 0, 1.58, 1.58, 0.018, 'y', 28, [0.125, 0.138, 0.155], { spec: 0.12, heat: 0.07 });
  // Subtle muted graphite-steel perimeter ticks (replaces harsh yellow stripes)
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const cx = Math.cos(a) * 1.66;
    const cz = Math.sin(a) * 1.66;
    const isMajor = i % 4 === 0;
    m.addBox(cx, 0.022, cz, isMajor ? 0.10 : 0.06, 0.010, isMajor ? 0.24 : 0.14, isMajor ? [0.24, 0.28, 0.33] : [0.17, 0.19, 0.22], {
      rotY: -a, spec: 0.14, heat: 0.08
    });
  }
  // 4 Structural matte steel hangar columns in the distant background framing the scene
  for (const [px, pz] of [[-5.6, -5.6], [5.6, -5.6], [-5.6, 5.6], [5.6, 5.6]]) {
    m.addBox(px, 2.2, pz, 0.38, 4.6, 0.38, [0.14, 0.16, 0.19], { spec: 0.18 });
    m.addBox(px, 0.18, pz, 0.56, 0.36, 0.56, [0.18, 0.20, 0.23], { spec: 0.15 });
  }
  return m.build();
}

function buildEwDemoDomeMesh() {
  const m = new MeshBuilder3D();
  m.addHemisphere(0, 0.0, 0, 3.2, 8, 22, [0.68, 0.32, 0.98], 0.5, 0.4);
  return m.build();
}

function buildUnitCubeMesh() {
  const m = new MeshBuilder3D();
  m.addBox(0, 0, 0, 1, 1, 1, [1, 1, 1], { spec: 0.35, heat: 0.92 });
  return m.build();
}

function buildFpvDroneMesh(isFiber = false) {
  const m = new MeshBuilder3D();
  m.addBox(0, 0, 0, 0.52, 0.035, 0.055, [0.12, 0.13, 0.15], { rotY: 0.785, heat: 0.55 });
  m.addBox(0, 0, 0, 0.52, 0.035, 0.055, [0.12, 0.13, 0.15], { rotY: -0.785, heat: 0.55 });
  m.addBeveledBox(0, 0.035, 0, 0.24, 0.08, 0.14, isFiber ? [0.16, 0.76, 0.98] : [0.88, 0.32, 0.24], 0.015, { heat: 0.85 });
  m.addCylinder(0.05, -0.06, 0, 0.035, 0.03, 0.32, 'x', 8, [0.92, 0.62, 0.16], { heat: 0.65 });
  return m.build();
}

function buildSabotMesh() {
  const m = new MeshBuilder3D();
  m.addCylinder(0, 0, 0, 0.035, 0.045, 0.95, 'x', 8, [1.0, 0.82, 0.24], { spec: 0.9, heat: 1.0 });
  m.addBox(-0.36, 0, 0, 0.22, 0.22, 0.025, [0.95, 0.45, 0.12]);
  m.addBox(-0.36, 0, 0, 0.22, 0.025, 0.22, [0.95, 0.45, 0.12]);
  return m.build();
}

// ── Plain-Language 4-Sector X-Ray Intelligence Metadata ───────────────────

const HEAVY_ARMOR_UNITS = new Set(['tnk', 'for', 'hq_bunker']);
const AIRCRAFT_ORBITAL_UNITS = new Set(['crm', 'sat', 'hel', 'sbm']);
const UAV_CREW_UNITS = new Set(['fpv', 'fpv_fiber', 'rec', 'bmb', 'aid']);

function getSectorXrayProfile(typeId) {
  const isHeavy = HEAVY_ARMOR_UNITS.has(typeId);
  const isEw = typeId === 'ew';
  const isRer = typeId === 'rer_station';
  const isAirOrb = AIRCRAFT_ORBITAL_UNITS.has(typeId);
  const isUav = UAV_CREW_UNITS.has(typeId);
  const isInf = ['inf', 'ass', 'par', 'eng', 'atg', 'mor'].includes(typeId);
  const isNaval = typeId === 'usv';

  if (isHeavy) {
    return [
      { idx: 0, risk: 'thick',  col: [0.16, 0.80, 0.36], hex: '#22c55e', titleKey: 'hangar.sec.heavy_front.t', descKey: 'hangar.sec.heavy_front.d', orbitYaw: 0.35, orbitPitch: 0.26 },
      { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.heavy_side.t',  descKey: 'hangar.sec.heavy_side.d',  orbitYaw: 1.52, orbitPitch: 0.30 },
      { idx: 2, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.heavy_roof.t',  descKey: 'hangar.sec.heavy_roof.d',  orbitYaw: 0.72, orbitPitch: 0.78 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.heavy_rear.t',  descKey: 'hangar.sec.heavy_rear.d',  orbitYaw: 2.75, orbitPitch: 0.34 }
    ];
  }
  if (isEw) {
    return [
      { idx: 0, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.light_front.t', descKey: 'hangar.sec.light_front.d', orbitYaw: 0.35, orbitPitch: 0.26 },
      { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.ew_side.t',     descKey: 'hangar.sec.ew_side.d',     orbitYaw: 1.48, orbitPitch: 0.32 },
      { idx: 2, risk: 'ew',     col: [0.72, 0.34, 0.98], hex: '#a855f7', titleKey: 'hangar.sec.ew_mast.t',     descKey: 'hangar.sec.ew_mast.d',     orbitYaw: 0.80, orbitPitch: 0.56 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.ew_gen.t',      descKey: 'hangar.sec.ew_gen.d',      orbitYaw: 2.85, orbitPitch: 0.30 }
    ];
  }
  if (isRer) {
    return [
      { idx: 0, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.light_front.t', descKey: 'hangar.sec.light_front.d', orbitYaw: 0.35, orbitPitch: 0.26 },
      { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.rer_dish.t',    descKey: 'hangar.sec.rer_dish.d',    orbitYaw: 1.45, orbitPitch: 0.38 },
      { idx: 2, risk: 'ew',     col: [0.18, 0.78, 0.96], hex: '#38bdf8', titleKey: 'hangar.sec.rer_ring.t',    descKey: 'hangar.sec.rer_ring.d',    orbitYaw: 0.82, orbitPitch: 0.52 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.rer_rear.t',    descKey: 'hangar.sec.rer_rear.d',    orbitYaw: 2.80, orbitPitch: 0.30 }
    ];
  }
  if (isAirOrb) {
    return [
      { idx: 0, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.air_nose.t',    descKey: 'hangar.sec.air_nose.d',    orbitYaw: 0.38, orbitPitch: 0.32 },
      { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.air_wings.t',   descKey: 'hangar.sec.air_wings.d',   orbitYaw: 1.48, orbitPitch: 0.42 },
      { idx: 2, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.air_core.t',    descKey: 'hangar.sec.air_core.d',    orbitYaw: 0.70, orbitPitch: 0.64 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.air_jet.t',     descKey: 'hangar.sec.air_jet.d',     orbitYaw: 2.75, orbitPitch: 0.34 }
    ];
  }
  if (isUav) {
    return [
      { idx: 0, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.uav_cover.t',   descKey: 'hangar.sec.uav_cover.d',   orbitYaw: 0.45, orbitPitch: 0.36 },
      { idx: 1, risk: 'ew',     col: [0.72, 0.34, 0.98], hex: '#a855f7', titleKey: 'hangar.sec.uav_link.t',    descKey: 'hangar.sec.uav_link.d',    orbitYaw: 1.35, orbitPitch: 0.42 },
      { idx: 2, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.uav_air.t',     descKey: 'hangar.sec.uav_air.d',     orbitYaw: 0.68, orbitPitch: 0.62 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.uav_bat.t',     descKey: 'hangar.sec.uav_bat.d',     orbitYaw: 2.60, orbitPitch: 0.36 }
    ];
  }
  if (isNaval) {
    return [
      { idx: 0, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.usv_nose.t',    descKey: 'hangar.sec.usv_nose.d',    orbitYaw: 0.30, orbitPitch: 0.30 },
      { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.usv_opt.t',     descKey: 'hangar.sec.usv_opt.d',     orbitYaw: 1.25, orbitPitch: 0.38 },
      { idx: 2, risk: 'ew',     col: [0.72, 0.34, 0.98], hex: '#a855f7', titleKey: 'hangar.sec.usv_sat.t',     descKey: 'hangar.sec.usv_sat.d',     orbitYaw: 0.72, orbitPitch: 0.72 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.usv_jet.t',     descKey: 'hangar.sec.usv_jet.d',     orbitYaw: 2.75, orbitPitch: 0.32 }
    ];
  }
  if (isInf) {
    return [
      { idx: 0, risk: 'thick',  col: [0.16, 0.80, 0.36], hex: '#22c55e', titleKey: 'hangar.sec.inf_front.t',   descKey: 'hangar.sec.inf_front.d',   orbitYaw: 0.32, orbitPitch: 0.30 },
      { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.inf_flank.t',   descKey: 'hangar.sec.inf_flank.d',   orbitYaw: 1.50, orbitPitch: 0.36 },
      { idx: 2, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.inf_top.t',     descKey: 'hangar.sec.inf_top.d',     orbitYaw: 0.65, orbitPitch: 0.75 },
      { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.inf_rear.t',    descKey: 'hangar.sec.inf_rear.d',    orbitYaw: 2.70, orbitPitch: 0.36 }
    ];
  }
  // Light/medium armored vehicles, trucks, MLRS, APCs
  return [
    { idx: 0, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.light_front.t', descKey: 'hangar.sec.light_front.d', orbitYaw: 0.35, orbitPitch: 0.28 },
    { idx: 1, risk: 'med',    col: [0.96, 0.64, 0.12], hex: '#f59e0b', titleKey: 'hangar.sec.heavy_side.t',  descKey: 'hangar.sec.heavy_side.d',  orbitYaw: 1.52, orbitPitch: 0.30 },
    { idx: 2, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.heavy_roof.t',  descKey: 'hangar.sec.heavy_roof.d',  orbitYaw: 0.72, orbitPitch: 0.74 },
    { idx: 3, risk: 'weak',   col: [0.96, 0.22, 0.24], hex: '#ef4444', titleKey: 'hangar.sec.heavy_rear.t',  descKey: 'hangar.sec.heavy_rear.d',  orbitYaw: 2.75, orbitPitch: 0.32 }
  ];
}

// ── Interactive 3D Hangar Controller ──────────────────────────────────────

export class Hangar3DController {
  constructor(opts = {}) {
    this.onInspectRecorded = opts.onInspectRecorded || null;
    this.onClose = opts.onClose || null;

    this.modal = null;
    this.canvas = null;
    this.pinsWrap = null;
    this.gl = null;
    this.prog = null;
    this.locs = null;
    this.buffers = new Map();
    this.available = false;

    this.isOpen = false;
    this.lang = 'ru';
    this.typeId = 'tnk';
    this.faction = 'blue';
    this.flir = false;
    this.xray = true;
    this.ewActive = false;
    this.selectedSector = 2; // Highlight thin roof by default — immediately teaches newbie!
    this.hoveredSector = null;
    this.sectors = [0, 0, 0, 0];

    // Smooth damped orbit camera
    this.yaw = 0.65;
    this.targetYaw = 0.65;
    this.pitch = 0.42;
    this.targetPitch = 0.42;
    this.dist = 4.4;
    this.targetDist = 4.4;
    this.autoRotate = true;
    this._dragging = false;
    this._lastPtrX = 0;
    this._lastPtrY = 0;

    // Live Test-Fire Simulation State
    this._shot = null;
    this._rafId = 0;
    this._lastTime = 0;
    this._timeSec = 0;
    this._frameCount = 0;
    this._bound = false;
  }

  _el(id) {
    return typeof document !== 'undefined' ? document.getElementById(id) : null;
  }

  _initDomAndGl() {
    if (!this._bound) {
      this._bound = true;
      this.modal = this._el('hangar3d-modal');
      this.canvas = this._el('hangar3d-canvas');
      this.pinsWrap = this._el('hangar3d-pins');
      this._bindEvents();
    }
    if (this.gl && this.prog) return true;
    if (!this.canvas) return false;
    try {
      const gl =
        this.canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true }) ||
        this.canvas.getContext('webgl', { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true }) ||
        this.canvas.getContext('experimental-webgl', { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true });
      if (!gl) return false;

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(s) || 'hangar shader error');
        }
        return s;
      };
      const vs = compile(gl.VERTEX_SHADER, HANGAR_VERT);
      const fs = compile(gl.FRAGMENT_SHADER, HANGAR_FRAG);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || 'hangar link error');
      }

      this.gl = gl;
      this.prog = prog;
      this.locs = {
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
        uPulseRim: gl.getUniformLocation(prog, 'uPulseRim'),
        uXrayTint: gl.getUniformLocation(prog, 'uXrayTint'),
        uXrayMix: gl.getUniformLocation(prog, 'uXrayMix'),
        uRimEdge: gl.getUniformLocation(prog, 'uRimEdge'),
        uScar0: gl.getUniformLocation(prog, 'uScar0'),
        uScar1: gl.getUniformLocation(prog, 'uScar1'),
        uScar2: gl.getUniformLocation(prog, 'uScar2'),
        uScar3: gl.getUniformLocation(prog, 'uScar3')
      };
      this.available = true;
      return true;
    } catch {
      this.available = false;
      return false;
    }
  }

  _bindEvents() {
    this._el('h3d-close-btn')?.addEventListener('click', () => this.close());
    this._el('h3d-close-top')?.addEventListener('click', () => this.close());
    this.modal?.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });

    this._el('h3d-faction-btn')?.addEventListener('click', () => {
      this.faction = this.faction === 'blue' ? 'red' : 'blue';
      this._syncUI();
    });
    this._el('h3d-flir-btn')?.addEventListener('click', () => {
      this.flir = !this.flir;
      this._syncUI();
    });
    this._el('h3d-xray-btn')?.addEventListener('click', () => {
      this.xray = !this.xray;
      this._syncUI();
    });
    this._el('h3d-ew-toggle-btn')?.addEventListener('click', () => {
      this.ewActive = !this.ewActive;
      this._syncUI();
      this._updateRangeSummary(this._activeThreat || 'fpv_radio');
    });
    this._el('h3d-reset-dmg-btn')?.addEventListener('click', () => {
      this.sectors = [0, 0, 0, 0];
      this._shot = null;
      this._syncUI();
      this._setBanner(t(this.lang, 'hangar.repaired_msg'), this._getUnitBattleTip(), 'green');
    });

    // Live 3D Firing Range buttons (5 Combat Threats + EW Toggle!)
    this._el('h3d-fire-tank')?.addEventListener('click', () => this.fireTestShot('tank_front'));
    this._el('h3d-fire-atgm')?.addEventListener('click', () => this.fireTestShot('atgm_flank'));
    this._el('h3d-fire-mortar')?.addEventListener('click', () => this.fireTestShot('mortar_roof'));
    this._el('h3d-fire-radio')?.addEventListener('click', () => this.fireTestShot('fpv_radio'));
    this._el('h3d-fire-fiber')?.addEventListener('click', () => this.fireTestShot('fpv_fiber'));

    // Direct Context Action CTA: Test in Free Battle (from Menu) OR Return to Squad Command (from Battle)
    this._el('h3d-action-btn')?.addEventListener('click', () => {
      const pickedType = this.typeId;
      const fromBattle = Boolean(this.fromBattle);
      this.close();
      if (!fromBattle && typeof this.onTestInFreeBattle === 'function') {
        this.onTestInFreeBattle(pickedType);
      }
    });

    // Zoom buttons
    this._el('h3d-zoom-in')?.addEventListener('click', () => {
      this.targetDist = clamp(this.targetDist * 0.84, 2.0, 7.2);
    });
    this._el('h3d-zoom-out')?.addEventListener('click', () => {
      this.targetDist = clamp(this.targetDist * 1.18, 2.0, 7.2);
    });
    this._el('h3d-spin-btn')?.addEventListener('click', () => {
      this.autoRotate = !this.autoRotate;
      this._syncUI();
    });

    // Mouse / Touch 360° orbit & wheel zoom on canvas
    if (this.canvas) {
      this.canvas.addEventListener('pointerdown', (e) => {
        this._dragging = true;
        this.autoRotate = false;
        this._lastPtrX = e.clientX;
        this._lastPtrY = e.clientY;
        try { this.canvas.setPointerCapture(e.pointerId); } catch {}
      });
      this.canvas.addEventListener('pointermove', (e) => {
        if (!this._dragging) return;
        const dx = e.clientX - this._lastPtrX;
        const dy = e.clientY - this._lastPtrY;
        this._lastPtrX = e.clientX;
        this._lastPtrY = e.clientY;
        this.targetYaw -= dx * 0.0085;
        this.targetPitch = clamp(this.targetPitch + dy * 0.0065, 0.14, 1.25);
      });
      const endDrag = () => { this._dragging = false; };
      this.canvas.addEventListener('pointerup', endDrag);
      this.canvas.addEventListener('pointercancel', endDrag);
      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 1.12 : 0.89;
        this.targetDist = clamp(this.targetDist * factor, 2.0, 7.2);
      }, { passive: false });
    }
  }

  open(options = {}) {
    this._initDomAndGl();
    this.lang = options.lang || this.lang || 'ru';
    this.typeId = UNIT_TYPES[options.typeId] ? options.typeId : 'tnk';
    this.faction = options.faction === 'red' ? 'red' : 'blue';
    this.fromBattle = Boolean(options.fromBattle);
    this.sectors = Array.isArray(options.sectors) ? [...options.sectors] : [0, 0, 0, 0];
    this._shot = null;
    this._activeThreat = 'tank_front';
    this.xray = options.xray !== undefined ? Boolean(options.xray) : true;
    this.ewActive = Boolean(options.ewActive);
    this.flir = Boolean(options.flir);
    this.autoRotate = true;

    const rig = getUnitRig3D(this.typeId, this.faction);
    this.targetDist = clamp((rig.camDist || 4.0) * 1.06, 2.6, 5.8);
    this.dist = this.targetDist;
    this.targetYaw = 0.68;
    this.yaw = 0.68;
    this.targetPitch = 0.42;
    this.pitch = 0.42;
    this.selectedSector = 2;

    if (this.modal) this.modal.classList.remove('hidden');
    this.isOpen = true;
    this._renderUnitSelector();
    this._syncUI();
    this._updateRangeSummary(this._activeThreat);

    if (typeof this.onInspectRecorded === 'function') {
      this.onInspectRecorded(this.typeId);
    }

    this._lastTime = performance.now();
    this._startLoop();
  }

  selectUnit(typeId) {
    if (!UNIT_TYPES[typeId]) return;
    this.typeId = typeId;
    this.sectors = [0, 0, 0, 0];
    this._shot = null;
    this.selectedSector = 2;
    const rig = getUnitRig3D(this.typeId, this.faction);
    this.targetDist = clamp((rig.camDist || 4.0) * 1.06, 2.6, 5.8);
    this._syncUI();
    this._updateRangeSummary(this._activeThreat || 'tank_front');
    if (typeof this.onInspectRecorded === 'function') {
      this.onInspectRecorded(this.typeId);
    }
  }

  focusSector(idx) {
    const prof = getSectorXrayProfile(this.typeId)[idx];
    if (!prof) return;
    this.selectedSector = idx;
    this.autoRotate = false;
    this.targetYaw = prof.orbitYaw;
    this.targetPitch = prof.orbitPitch;
    this._syncUI();
  }

  _getUnitBattleTip() {
    const lang = this.lang;
    const id = this.typeId;
    if (id === 'tnk') return t(lang, 'hangar.tip.tnk');
    if (id === 'apc' || id === 'ifv') return t(lang, 'hangar.tip.apc');
    if (id === 'ass' || id === 'par') return t(lang, 'hangar.tip.ass');
    if (id === 'fpv_fiber') return t(lang, 'hangar.tip.fpv_fiber');
    if (id === 'fpv' || id === 'aid' || id === 'bmb') return t(lang, 'hangar.tip.fpv');
    if (id === 'mor' || id === 'mrl' || id === 'art') return t(lang, 'hangar.tip.arty');
    if (id === 'ew' || id === 'rer_station' || id === 'tec' || id === 'sam') return t(lang, 'hangar.tip.ew_aa');
    if (id === 'supply_truck') return t(lang, 'hangar.tip.supply');
    if (id === 'rec') return t(lang, 'hangar.tip.rec');
    return t(lang, 'hangar.tip.inf');
  }

  _computeThreatForecast(kind) {
    const lang = this.lang;
    const isHeavy = HEAVY_ARMOR_UNITS.has(this.typeId);
    const def = UNIT_TYPES[this.typeId];
    const isSoft = !isHeavy && (def?.category === 'infantry' || def?.category === 'drone' || def?.category === 'recon' || def?.id === 'supply_truck');
    if (kind === 'fpv_radio' && this.ewActive) {
      return { res: t(lang, 'hangar.shot.result_jammed'), tone: 'violet' };
    }
    if (kind === 'fpv_fiber') {
      return {
        res: this.ewActive ? t(lang, 'hangar.shot.result_fiber_pierced') : t(lang, 'hangar.shot.result_roof_breach'),
        tone: 'cyan'
      };
    }
    if (kind === 'tank_front') {
      return isHeavy
        ? { res: t(lang, 'hangar.shot.result_era_blocked'), tone: 'green' }
        : { res: t(lang, 'hangar.shot.result_tank_pierced'), tone: 'red' };
    }
    if (kind === 'atgm_flank') {
      return isHeavy
        ? { res: t(lang, 'hangar.shot.result_atgm_flank_heavy'), tone: 'red' }
        : { res: t(lang, 'hangar.shot.result_atgm_flank_light'), tone: 'red' };
    }
    if (kind === 'mortar_roof') {
      return isSoft
        ? { res: t(lang, 'hangar.shot.result_mortar_soft'), tone: 'red' }
        : { res: t(lang, 'hangar.shot.result_mortar_armor'), tone: 'amber' };
    }
    return { res: t(lang, 'hangar.shot.result_roof_breach'), tone: 'red' };
  }

  _updateRangeSummary(kind) {
    this._activeThreat = kind || 'tank_front';
    const fc = this._computeThreatForecast(this._activeThreat);
    this._setBanner(fc.res, this._getUnitBattleTip(), fc.tone);
    const mapIds = {
      tank_front: 'h3d-fire-tank',
      atgm_flank: 'h3d-fire-atgm',
      mortar_roof: 'h3d-fire-mortar',
      fpv_radio: 'h3d-fire-radio',
      fpv_fiber: 'h3d-fire-fiber'
    };
    for (const [k, elId] of Object.entries(mapIds)) {
      this._el(elId)?.classList.toggle('threat-selected', k === this._activeThreat);
    }
  }

  fireTestShot(kind) {
    this._activeThreat = kind;
    const isHeavy = HEAVY_ARMOR_UNITS.has(this.typeId);
    const rig = getUnitRig3D(this.typeId, this.faction);
    const targetSector =
      kind === 'tank_front' ? 0 :
      kind === 'atgm_flank' ? 1 : 2;
    const sc = rig.sectorCenters[targetSector] || [0, 0.55, 0];
    const jammed = kind === 'fpv_radio' && this.ewActive;

    this.autoRotate = false;
    this.selectedSector = targetSector;
    this.targetYaw =
      kind === 'tank_front' ? 0.42 :
      kind === 'atgm_flank' ? 1.48 : 0.72;
    this.targetPitch =
      kind === 'tank_front' ? 0.30 :
      kind === 'atgm_flank' ? 0.34 : 0.56;

    this._shot = {
      kind, // 'tank_front' | 'atgm_flank' | 'mortar_roof' | 'fpv_radio' | 'fpv_fiber'
      jammed,
      isHeavy,
      targetSector,
      hitPt: [...sc],
      elapsed: 0,
      duration: kind === 'tank_front' ? 1350 : kind === 'atgm_flank' ? 1550 : kind === 'mortar_roof' ? 1750 : 1950,
      impactTriggered: false,
      seed: Math.floor(this._timeSec * 1000) + 17
    };

    if (kind === 'fpv_radio' || kind === 'fpv_fiber') {
      soundEngine.playFpvDive?.({
        isFiber: kind === 'fpv_fiber',
        inEwZone: this.ewActive,
        jammed,
        durationSec: 1.15
      });
    } else if (kind === 'mortar_roof') {
      soundEngine.playShot?.('he_area', 'mor');
    } else if (kind === 'atgm_flank') {
      soundEngine.playShot?.('top_attack', 'atg');
    } else {
      soundEngine.playShot?.('kinetic', 'tnk');
    }

    const launchKey =
      kind === 'fpv_fiber' ? 'hangar.shot.launch_fiber' :
      kind === 'fpv_radio' ? 'hangar.shot.launch_radio' :
      kind === 'atgm_flank' ? 'hangar.shot.launch_atgm' :
      kind === 'mortar_roof' ? 'hangar.shot.launch_mortar' :
      'hangar.shot.launch_tank';
    this._setBanner(t(this.lang, launchKey), this._getUnitBattleTip(), kind === 'fpv_fiber' ? 'cyan' : 'amber');
    this._syncUI();
  }

  close() {
    this.isOpen = false;
    this._shot = null;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
    // Free cached unit rig VBOs on close so repeated Hangar opens never bloat VRAM!
    if (this.gl && this.buffers) {
      for (const [key, entry] of Array.from(this.buffers.entries())) {
        if (key.startsWith('rig:')) {
          this.gl.deleteBuffer(entry.buf);
          this.buffers.delete(key);
        }
      }
    }
    soundEngine.stopCamAudio?.();
    if (this.modal) this.modal.classList.add('hidden');
    if (typeof this.onClose === 'function') this.onClose();
  }

  dispose() {
    this.close();
    if (this.gl) {
      for (const entry of this.buffers.values()) {
        this.gl.deleteBuffer(entry.buf);
      }
    }
    this.buffers.clear();
  }

  _setBanner(resultText, tipText = '', tone = 'neutral') {
    const el = this._el('h3d-range-banner');
    if (!el) return;
    el.className = `h3d-range-banner tone-${tone}`;
    const rEl = this._el('h3d-rb-result');
    const tEl = this._el('h3d-rb-tip');
    if (rEl && tEl) {
      rEl.textContent = resultText;
      tEl.textContent = tipText || this._getUnitBattleTip();
    } else {
      el.textContent = resultText;
    }
  }

  _renderUnitSelector() {
    const list = this._el('h3d-unit-list');
    if (!list) return;
    list.innerHTML = '';
    // Priority land-warfare ordering: Tank, BTR-82, Stormtroopers, Fiber-FPV right at the top;
    // experimental naval USV pushed to the very bottom!
    const LAND_PRIORITY = [
      'tnk', 'apc', 'ass', 'fpv_fiber', 'inf', 'fpv', 'mor', 'rec', 'atg',
      'supply_truck', 'ew', 'mrl', 'tec', 'sam', 'eng', 'snk', 'par',
      'aid', 'bmb', 'rer_station', 'hel', 'crm', 'bal', 'hq_bunker', 'for', 'usv'
    ];
    const rankOf = (id) => {
      const idx = LAND_PRIORITY.indexOf(id);
      return idx >= 0 ? idx : 50;
    };
    const ordered = [...UNIT_LIST].sort((a, b) => rankOf(a.id) - rankOf(b.id));
    for (const u of ordered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `h3d-unit-chip${u.id === this.typeId ? ' active' : ''}`;
      btn.dataset.unitId = u.id;
      btn.innerHTML = `<span class="h3d-u-name">${t(this.lang, u.nameKey)}</span><span class="h3d-u-cost">${u.cost}</span>`;
      btn.addEventListener('click', () => this.selectUnit(u.id));
      list.appendChild(btn);
    }
  }

  _syncUI() {
    const def = UNIT_TYPES[this.typeId] || UNIT_TYPES.tnk;
    const lang = this.lang;
    const profs = getSectorXrayProfile(this.typeId);
    const activeSec = profs[this.selectedSector] || profs[0];

    const setText = (id, txt) => {
      const el = this._el(id);
      if (el) el.textContent = txt;
    };

    setText('h3d-title', t(lang, 'hangar.title'));
    setText('h3d-sub', t(lang, 'hangar.subtitle'));
    setText('h3d-unit-title', t(lang, def.nameKey));
    setText('h3d-unit-desc', t(lang, def.descKey));
    setText('h3d-faction-btn', this.faction === 'blue' ? t(lang, 'hangar.btn_blue') : t(lang, 'hangar.btn_red'));
    setText('h3d-flir-btn', this.flir ? t(lang, 'hangar.btn_flir_on') : t(lang, 'hangar.btn_flir_off'));
    setText('h3d-xray-btn', this.xray ? t(lang, 'hangar.btn_xray_on') : t(lang, 'hangar.btn_xray_off'));
    setText('h3d-ew-toggle-btn', this.ewActive ? t(lang, 'hangar.btn_ew_on') : t(lang, 'hangar.btn_ew_off'));
    setText('h3d-reset-dmg-btn', t(lang, 'hangar.btn_repair'));
    setText('h3d-fire-tank', t(lang, 'hangar.fire_tank'));
    setText('h3d-fire-atgm', t(lang, 'hangar.fire_atgm'));
    setText('h3d-fire-mortar', t(lang, 'hangar.fire_mortar'));
    setText('h3d-fire-radio', t(lang, 'hangar.fire_radio'));
    setText('h3d-fire-fiber', t(lang, 'hangar.fire_fiber'));
    setText('h3d-range-title', t(lang, 'hangar.range_title'));
    setText('h3d-xray-title', t(lang, 'hangar.xray_title'));
    setText('h3d-close-btn', t(lang, 'hangar.close_btn'));
    setText(
      'h3d-action-btn',
      this.fromBattle
        ? `↩ ${t(lang, 'hangar.cta_return_battle')}`
        : `▶ ${t(lang, 'hangar.cta_test_free')}`
    );
    setText('h3d-hint-orbit', t(lang, 'hangar.orbit_hint'));
    setText('h3d-spin-btn', this.autoRotate ? '⏸' : '▶');

    this._el('h3d-flir-btn')?.classList.toggle('active-toggle', this.flir);
    this._el('h3d-xray-btn')?.classList.toggle('active-toggle', this.xray);
    this._el('h3d-ew-toggle-btn')?.classList.toggle('active-toggle', this.ewActive);

    // Highlight active unit chip
    const list = this._el('h3d-unit-list');
    if (list) {
      for (const ch of list.children) {
        ch.classList.toggle('active', ch.dataset.unitId === this.typeId);
      }
    }

    // Stats pills
    const statsEl = this._el('h3d-stats');
    if (statsEl) {
      const linkLbl = t(lang, `link.${def.controlLink || 'crew'}.name`);
      const whLbl = t(lang, `warhead.${def.warhead || 'small_arms'}.name`);
      statsEl.innerHTML = `
        <span class="h3d-stat"><b>${t(lang, 'hangar.stat_hp')}:</b> ${def.hp}</span>
        <span class="h3d-stat"><b>${t(lang, 'hangar.stat_dmg')}:</b> ${def.damage}</span>
        <span class="h3d-stat"><b>${t(lang, 'hangar.stat_rng')}:</b> ${def.minRange || 1}-${def.range}</span>
        <span class="h3d-stat"><b>${t(lang, 'hangar.stat_link')}:</b> ${linkLbl}</span>
        <span class="h3d-stat"><b>${t(lang, 'hangar.stat_wh')}:</b> ${whLbl}</span>
      `;
    }

    // Who-Beats-Whom plain-language badges
    const matchupEl = this._el('h3d-matchup');
    if (matchupEl) {
      matchupEl.innerHTML = buildMatchupHtml(this.typeId, lang, true);
    }

    // 4 Clickable X-Ray Armor Sector Cards + Active Newbie Explanation
    const secList = this._el('h3d-sector-list');
    if (secList) {
      secList.innerHTML = '';
      for (const p of profs) {
        const dmgSt = this.sectors[p.idx] || 0;
        const statusTxt = dmgSt >= NODE_DESTROYED
          ? t(lang, 'hangar.st_destroyed')
          : dmgSt >= NODE_DAMAGED
            ? t(lang, 'hangar.st_damaged')
            : t(lang, 'hangar.st_intact');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `h3d-sec-btn risk-${p.risk}${p.idx === this.selectedSector ? ' active' : ''}${dmgSt >= NODE_DESTROYED ? ' broken' : ''}`;
        btn.dataset.sectorIdx = String(p.idx);
        btn.innerHTML = `
          <span class="h3d-sec-num" style="background:${p.hex}">${p.idx + 1}</span>
          <span class="h3d-sec-name">${t(lang, p.titleKey)}</span>
          <span class="h3d-sec-st">${statusTxt}</span>
        `;
        btn.addEventListener('click', () => this.focusSector(p.idx));
        btn.addEventListener('mouseenter', () => { this.hoveredSector = p.idx; });
        btn.addEventListener('mouseleave', () => { if (this.hoveredSector === p.idx) this.hoveredSector = null; });
        secList.appendChild(btn);
      }
    }

    setText('h3d-xray-detail-title', `${this.selectedSector + 1}. ${t(lang, activeSec.titleKey)}`);
    setText('h3d-xray-detail-body', t(lang, activeSec.descKey));
  }

  // ── WebGL Buffer & Render Loop ──────────────────────────────────────────

  _getBuffer(key, builderFn) {
    const ex = this.buffers.get(key);
    if (ex) return ex;
    const verts = typeof builderFn === 'function' ? builderFn() : builderFn;
    if (!verts || !verts.length) return null;
    const gl = this.gl;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    const entry = { buf, count: verts.length / VERTEX_FLOATS };
    this.buffers.set(key, entry);
    return entry;
  }

  _drawMesh(entry, vp, model, opts = {}) {
    if (!entry || !entry.count) return;
    const gl = this.gl;
    const L = this.locs;
    const mvp = mat4Mul(vp, model);
    gl.uniformMatrix4fv(L.uMvp, false, mvp);
    gl.uniformMatrix4fv(L.uModel, false, model);
    const tint = opts.tint || [1, 1, 1];
    gl.uniform3f(L.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(L.uEmissive, opts.emissive ?? 0.0);
    gl.uniform1f(L.uAlpha, opts.alpha ?? 1.0);
    gl.uniform1f(L.uPulseRim, opts.pulseRim ? 1.0 : 0.0);
    const xt = opts.xrayTint || [0, 0, 0];
    gl.uniform3f(L.uXrayTint, xt[0], xt[1], xt[2]);
    gl.uniform1f(L.uXrayMix, opts.xrayMix ?? 0.0);
    gl.uniform1f(L.uRimEdge, opts.rimEdge ?? 0.0);
    const scars = opts.scars || [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    gl.uniform4fv(L.uScar0, scars[0]);
    gl.uniform4fv(L.uScar1, scars[1]);
    gl.uniform4fv(L.uScar2, scars[2]);
    gl.uniform4fv(L.uScar3, scars[3]);

    gl.bindBuffer(gl.ARRAY_BUFFER, entry.buf);
    if (L.aPos >= 0) { gl.enableVertexAttribArray(L.aPos); gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, VERTEX_STRIDE, 0); }
    if (L.aNorm >= 0) { gl.enableVertexAttribArray(L.aNorm); gl.vertexAttribPointer(L.aNorm, 3, gl.FLOAT, false, VERTEX_STRIDE, 12); }
    if (L.aCol >= 0) { gl.enableVertexAttribArray(L.aCol); gl.vertexAttribPointer(L.aCol, 3, gl.FLOAT, false, VERTEX_STRIDE, 24); }
    if (L.aMat >= 0) { gl.enableVertexAttribArray(L.aMat); gl.vertexAttribPointer(L.aMat, 2, gl.FLOAT, false, VERTEX_STRIDE, 36); }
    gl.drawArrays(gl.TRIANGLES, 0, entry.count);
  }

  _startLoop() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    const step = (now) => {
      if (!this.isOpen) return;
      const dtMs = Math.min(50, Math.max(1, now - this._lastTime));
      this._lastTime = now;
      this._timeSec += dtMs * 0.001;
      this._renderFrame(dtMs);
      this._rafId = requestAnimationFrame(step);
    };
    this._rafId = requestAnimationFrame(step);
  }

  _renderFrame(dtMs) {
    if (!this.available || !this.gl || !this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(320, Math.floor(rect.width || 640));
    const cssH = Math.max(240, Math.floor(rect.height || 420));
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const bw = Math.floor(cssW * dpr);
    const bh = Math.floor(cssH * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }

    // Damped spring camera + gentle idle turntable spin
    if (this.autoRotate) this.targetYaw += dtMs * 0.00038;
    const k = 1 - Math.exp(-dtMs * 0.010);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.pitch += (this.targetPitch - this.pitch) * k;
    this.dist += (this.targetDist - this.dist) * k;

    const gl = this.gl;
    gl.viewport(0, 0, bw, bh);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (this.flir) gl.clearColor(0.04, 0.07, 0.10, 1);
    else gl.clearColor(0.06, 0.08, 0.11, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const rig = getUnitRig3D(this.typeId, this.faction);
    const lookY = clamp((rig.camHeight || 1.5) * 0.44, 0.48, 0.96);
    const cosP = Math.cos(this.pitch);
    const eye = [
      Math.cos(this.yaw) * cosP * this.dist,
      lookY + Math.sin(this.pitch) * this.dist,
      Math.sin(this.yaw) * cosP * this.dist
    ];
    const proj = mat4Perspective(40 * (Math.PI / 180), cssW / Math.max(1, cssH), 0.1, 60);
    const view = mat4LookAt(eye, [0, lookY, 0], [0, 1, 0]);
    const vp = mat4Mul(proj, view);

    gl.useProgram(this.prog);
    gl.uniform3fv(this.locs.uEyePos, eye);
    gl.uniform3f(this.locs.uLightDir, 0.58, 0.88, 0.45);
    gl.uniform1f(this.locs.uFlir, this.flir ? 1.0 : 0.0);
    gl.uniform1f(this.locs.uTime, this._timeSec);

    const ident = mat4Identity();
    const stage = this._getBuffer('h3d:stage', buildHangarStageMesh);
    const cube = this._getBuffer('h3d:cube', buildUnitCubeMesh);
    this._drawMesh(stage, vp, ident, { emissive: 0 });

    // 1. Draw Main Inspected 3D Unit Rig on Turntable!
    const unitScale = 1.15;
    const unitRoot = mat4TRS(0, 0.03, 0, 0, 0, 0, unitScale, unitScale, unitScale);
    const nodeMats = rig.computeNodeMatrices(unitRoot, {
      timeSec: this._timeSec,
      seed: 1,
      turretYaw: Math.sin(this._timeSec * 0.7) * 0.28
    });

    const scars = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    for (let sIdx = 0; sIdx < 4; sIdx++) {
      if ((this.sectors[sIdx] || 0) >= NODE_DAMAGED) {
        const sc = rig.sectorCenters[sIdx] || [0, 0.4, 0];
        scars[sIdx] = [sc[0], sc[1], sc[2], this.sectors[sIdx] >= NODE_DESTROYED ? 0.52 : 0.30];
      }
    }

    const xrayProfs = this.xray ? getSectorXrayProfile(this.typeId) : null;
    const focusIdx = this.hoveredSector != null ? this.hoveredSector : this.selectedSector;
    for (let i = 0; i < rig.nodes.length; i++) {
      const node = rig.nodes[i];
      if (!node.vertices || !node.vertices.length) continue;
      if (node.hideWhenDestroyed && node.sectorIdx >= 0 && this.sectors[node.sectorIdx] >= NODE_DESTROYED) {
        continue;
      }
      const buf = this._getBuffer(`rig:${rig.id}:${this.faction}:${node.name}`, node.vertices);
      const model = nodeMats.get(node.name) || unitRoot;
      const charred = node.sectorIdx >= 0 && this.sectors[node.sectorIdx] >= NODE_DESTROYED;

      // Soft Armor X-Ray: preserve 72-82% natural camo + volumetric shadows, tint <= 28%,
      // and highlight ONLY the active/hovered sector with a crisp thin edge contour!
      let xrayTint = [0, 0, 0];
      let xrayMix = 0.0;
      let rimEdge = 0.0;
      if (xrayProfs && !charred) {
        const sIdx = node.sectorIdx >= 0 ? node.sectorIdx : 0;
        const secProf = xrayProfs[sIdx] || xrayProfs[0];
        if (secProf) {
          xrayTint = secProf.col;
          const isFocus = sIdx === focusIdx;
          // Strictly preserve >=75% natural military camo & shadows, with 25% soft tint + crisp contour on selected node!
          xrayMix = isFocus ? 0.25 : 0.14;
          rimEdge = isFocus ? 1.0 : 0.14;
        }
      }
      this._drawMesh(buf, vp, model, {
        scars,
        tint: charred ? [0.45, 0.38, 0.35] : [1, 1, 1],
        xrayTint,
        xrayMix,
        rimEdge
      });
    }

    // 2. If EW Jammer Toggle is ON -> Draw Real 3D EW Truck beside turntable!
    if (this.ewActive) {
      const ewRig = getUnitRig3D('ew', this.faction);
      const ewRoot = mat4TRS(-2.35, -0.04, -1.45, 0, 0.62, 0, 0.85, 0.85, 0.85);
      const ewMats = ewRig.computeNodeMatrices(ewRoot, { timeSec: this._timeSec, seed: 3 });
      for (const n of ewRig.nodes) {
        if (!n.vertices?.length) continue;
        const buf = this._getBuffer(`rig:ew:${this.faction}:${n.name}`, n.vertices);
        this._drawMesh(buf, vp, ewMats.get(n.name) || ewRoot);
      }
    }

    // 3. Live 3D Test-Fire Projectile & Impact Simulation!
    if (this._shot) {
      this._renderTestShot(dtMs, vp, unitScale, cube);
    }

    // 4. Translucent Pass: Translucent Violet EW Dome only (zero acid floating X-Ray cubes!)
    gl.depthMask(false);
    if (this.ewActive) {
      const dome = this._getBuffer('h3d:ewdome', buildEwDemoDomeMesh);
      const dMat = mat4TRS(-0.85, -0.05, -0.55, 0, 0, 0, 1.0, 0.72, 1.0);
      this._drawMesh(dome, vp, dMat, {
        tint: [0.76, 0.36, 1.0],
        emissive: 0.85,
        alpha: 0.34,
        pulseRim: true
      });
    }
    gl.depthMask(true);

    // 5. Update Projected 2D Clickable X-Ray Pins over Canvas
    this._updateProjectedPins(rig, vp, cssW, cssH, unitScale);

    this._frameCount++;
    this.canvas.dataset.unitId = this.typeId;
    this.canvas.dataset.faction = this.faction;
    this.canvas.dataset.xray = this.xray ? '1' : '0';
    this.canvas.dataset.ew = this.ewActive ? '1' : '0';
    this.canvas.dataset.flir = this.flir ? '1' : '0';
    this.canvas.dataset.frames = String(this._frameCount);
  }

  _renderTestShot(dtMs, vp, unitScale, cube) {
    const s = this._shot;
    s.elapsed += dtMs;
    if (s.elapsed >= s.duration) {
      this._shot = null;
      return;
    }

    const impactT = s.kind === 'tank_front' ? 0.24 : s.kind === 'atgm_flank' ? 0.40 : s.kind === 'mortar_roof' ? 0.48 : 0.56;
    const p = clamp(s.elapsed / s.duration, 0, 1);
    const hitW = [s.hitPt[0] * unitScale, s.hitPt[1] * unitScale + 0.04, s.hitPt[2] * unitScale];
    const startW =
      s.kind === 'tank_front' ? [hitW[0] + 5.6, hitW[1] + 0.15, hitW[2] + 0.2] :
      s.kind === 'atgm_flank' ? [hitW[0] + 0.3, hitW[1] + 0.45, hitW[2] + 5.4] :
      s.kind === 'mortar_roof' ? [hitW[0] + 1.1, hitW[1] + 6.2, hitW[2] + 0.9] :
      [hitW[0] + 3.4, hitW[1] + 3.1, hitW[2] + 2.4];

    if (p < impactT) {
      const k = p / impactT;
      const px = startW[0] + (hitW[0] - startW[0]) * k;
      const arcBoost =
        s.kind === 'tank_front' ? 0 :
        s.kind === 'atgm_flank' ? Math.sin(k * Math.PI) * 0.28 :
        s.kind === 'mortar_roof' ? Math.sin(k * Math.PI) * 0.95 :
        Math.sin(k * Math.PI) * 0.45;
      const py = startW[1] + (hitW[1] - startW[1]) * k + arcBoost;
      const pz = startW[2] + (hitW[2] - startW[2]) * k;
      const yaw = Math.atan2(-(hitW[2] - startW[2]), hitW[0] - startW[0]);

      if (s.kind === 'tank_front' || s.kind === 'atgm_flank' || s.kind === 'mortar_roof') {
        const sabot = this._getBuffer('h3d:sabot', buildSabotMesh);
        const pitchM = s.kind === 'mortar_roof' ? -1.18 : s.kind === 'atgm_flank' ? -0.10 : 0;
        const tintM = s.kind === 'atgm_flank' ? [1.0, 0.72, 0.28] : s.kind === 'mortar_roof' ? [0.95, 0.50, 0.22] : [1, 1, 1];
        this._drawMesh(sabot, vp, mat4TRS(px, py, pz, 0, yaw, pitchM, 1, 1, 1), { tint: tintM, emissive: 0.92 });
        if (s.kind === 'atgm_flank' || s.kind === 'mortar_roof') {
          for (let i = 1; i <= 8; i++) {
            const tk = Math.max(0, k - i * 0.045);
            const sx = startW[0] + (hitW[0] - startW[0]) * tk;
            const sy = startW[1] + (hitW[1] - startW[1]) * tk + (s.kind === 'mortar_roof' ? Math.sin(tk * Math.PI) * 0.95 : Math.sin(tk * Math.PI) * 0.28);
            const sz = startW[2] + (hitW[2] - startW[2]) * tk;
            const szP = 0.07 + i * 0.025;
            this._drawMesh(cube, vp, mat4TRS(sx, sy, sz, i, i * 0.7, 0, szP, szP, szP), {
              tint: i <= 2 ? [1.0, 0.78, 0.35] : [0.58, 0.60, 0.62],
              emissive: i <= 2 ? 0.85 : 0.10,
              alpha: Math.max(0.12, 0.72 - i * 0.08)
            });
          }
        }
      } else {
        const isFiber = s.kind === 'fpv_fiber';
        const drone = this._getBuffer(isFiber ? 'h3d:fpv_fib' : 'h3d:fpv_rad', () => buildFpvDroneMesh(isFiber));
        this._drawMesh(drone, vp, mat4TRS(px, py, pz, 0, yaw, -0.32, 0.95, 0.95, 0.95), { emissive: 0.25 });
        // Continuous gleaming cyan optical-fiber wire trailing behind fiber drone!
        if (isFiber) {
          for (let i = 1; i <= 14; i++) {
            const tk = k * (1 - i / 15);
            const fx = startW[0] + (hitW[0] - startW[0]) * tk;
            const fy = startW[1] + (hitW[1] - startW[1]) * tk + Math.sin(tk * Math.PI) * 0.45;
            const fz = startW[2] + (hitW[2] - startW[2]) * tk;
            this._drawMesh(cube, vp, mat4TRS(fx, fy, fz, 0, yaw, 0, 0.22, 0.025, 0.025), {
              tint: [0.46, 0.94, 1.0],
              emissive: 0.95
            });
          }
        }
      }
      return;
    }

    // Impact / EW Jam Trigger (fires once!)
    const postP = clamp((p - impactT) / (1 - impactT), 0, 1);
    if (!s.impactTriggered) {
      s.impactTriggered = true;
      const fc = this._computeThreatForecast(s.kind);
      if (s.jammed) {
        soundEngine.playEwHum?.();
        this._setBanner(fc.res, this._getUnitBattleTip(), fc.tone);
      } else if (s.kind === 'tank_front' && s.isHeavy) {
        this.sectors[0] = Math.max(this.sectors[0], NODE_DAMAGED);
        soundEngine.playImpactBreach?.({ killed: false, archetype: 'vehicle', sectorIdx: 0 });
        this._setBanner(fc.res, this._getUnitBattleTip(), fc.tone);
        this._syncUI();
      } else {
        this.sectors[s.targetSector] = NODE_DESTROYED;
        soundEngine.playImpactBreach?.({ killed: false, archetype: 'vehicle', sectorIdx: s.targetSector });
        this._setBanner(fc.res, this._getUnitBattleTip(), fc.tone);
        this._syncUI();
      }
    }

    if (s.jammed) {
      // Radio drone sparks violet, loses control & tumbles off turntable onto concrete floor!
      const jamOrigin = [
        startW[0] + (hitW[0] - startW[0]) * 0.56,
        startW[1] + (hitW[1] - startW[1]) * 0.56,
        startW[2] + (hitW[2] - startW[2]) * 0.56
      ];
      const drone = this._getBuffer('h3d:fpv_rad', () => buildFpvDroneMesh(false));
      const dx = jamOrigin[0] + postP * 1.1;
      const dz = jamOrigin[2] + postP * 1.4;
      const dy = Math.max(0.06, jamOrigin[1] - postP * postP * 4.2);
      this._drawMesh(drone, vp, mat4TRS(dx, dy, dz, postP * 9, postP * 7, postP * 11, 0.9, 0.9, 0.9), {
        tint: [0.85, 0.48, 1.0],
        emissive: 0.5
      });
      // Violet EW static sparks
      const rng = makeRng3D(s.seed);
      for (let i = 0; i < 10; i++) {
        const a = rng() * Math.PI * 2;
        const r = 0.25 + postP * 1.4;
        this._drawMesh(cube, vp, mat4TRS(dx + Math.cos(a) * r, dy + rng() * 0.6, dz + Math.sin(a) * r, 0, 0, 0, 0.08, 0.08, 0.08), {
          tint: [0.84, 0.42, 1.0],
          emissive: 1.0,
          alpha: clamp(1 - postP * 1.1, 0, 1)
        });
      }
    } else {
      // Real molten breach flash + flying 3D ERA bricks & glowing orange embers!
      const glow = Math.max(0.15, 0.85 * (1 - postP * 0.72));
      this._drawMesh(cube, vp, mat4TRS(hitW[0], hitW[1], hitW[2], postP * 3, postP * 4, 0, glow, glow, glow), {
        tint: [1.0, 0.78 - postP * 0.42, 0.16],
        emissive: 1.0,
        alpha: clamp(1 - postP * 0.85, 0.15, 1)
      });
      const rng = makeRng3D(s.seed);
      const count = 14;
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        const spd = 1.2 + rng() * 2.8;
        const vy = 1.8 + rng() * 3.0;
        const bx = hitW[0] + Math.cos(a) * spd * postP;
        const bz = hitW[2] + Math.sin(a) * spd * postP;
        const by = Math.max(0.05, hitW[1] + vy * postP - 3.8 * postP * postP);
        const isSpark = i >= count - 5;
        const sc = isSpark ? 0.07 : 0.18 + rng() * 0.10;
        this._drawMesh(cube, vp, mat4TRS(bx, by, bz, postP * 8 + i, postP * 6, i, sc, sc * 0.55, sc * 0.85), {
          tint: isSpark ? [1.0, 0.76, 0.22] : [0.24, 0.30, 0.22],
          emissive: isSpark ? 1.0 : 0.12,
          alpha: isSpark ? clamp(1 - postP * 1.1, 0, 1) : 1.0
        });
      }
    }
  }

  _updateProjectedPins(rig, vp, cssW, cssH, unitScale) {
    if (!this.pinsWrap) return;
    if (!this.xray) {
      this.pinsWrap.innerHTML = '';
      return;
    }
    const profs = getSectorXrayProfile(this.typeId);
    if (this.pinsWrap.children.length !== 4) {
      this.pinsWrap.innerHTML = '';
      for (let i = 0; i < 4; i++) {
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'h3d-pin';
        pin.dataset.sectorIdx = String(i);
        pin.textContent = String(i + 1);
        pin.addEventListener('click', (e) => {
          e.stopPropagation();
          this.focusSector(i);
        });
        pin.addEventListener('mouseenter', () => {
          this.hoveredSector = i;
        });
        pin.addEventListener('mouseleave', () => {
          if (this.hoveredSector === i) this.hoveredSector = null;
        });
        this.pinsWrap.appendChild(pin);
      }
    }
    for (let i = 0; i < 4; i++) {
      const pin = this.pinsWrap.children[i];
      const sc = rig.sectorCenters[i] || [0, 0.4, 0];
      const pt = projectWorldToScreen(sc[0] * unitScale, sc[1] * unitScale + 0.05, sc[2] * unitScale, vp, cssW, cssH);
      if (pt && pt.x > 16 && pt.x < cssW - 16 && pt.y > 16 && pt.y < cssH - 16) {
        pin.style.display = 'flex';
        pin.style.left = `${pt.x}px`;
        pin.style.top = `${pt.y}px`;
        pin.style.borderColor = profs[i].hex;
        pin.classList.toggle('active', i === this.selectedSector);
      } else {
        pin.style.display = 'none';
      }
    }
  }
}

export const hangar3d = new Hangar3DController();

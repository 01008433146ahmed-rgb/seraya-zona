// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Procedural Composite 3D Geometry Builder,
// Hierarchical Bone/Node Rig System & Leak-Free GPU VBO Cache.
// Vertex layout (11 floats / 44 bytes):
//   [px, py, pz,  nx, ny, nz,  r, g, b,  specMetal, thermalHeat]
// ═══════════════════════════════════════════════════════════════════════════

import { mat4Identity, mat4Mul, mat4TRS } from './math3d.js?v=7cae110824f7';

export const VERTEX_FLOATS = 11;
export const VERTEX_STRIDE = VERTEX_FLOATS * 4;

// Stage 4a + Astra 3 unified adult tactical infantry skeleton metrics (~1:7.53 head-to-height ratio, ~220-280 tris/soldier):
// Unified standing height ~0.590 m (~80.1% of T-72B3 turret roof 0.7370 m; kneeling ~0.408 m = ~69.1% of standing).
export const UNIFIED_SOLDIER_SCALE = 1.072;

export const COMPACT_SOLDIER_METRICS = Object.freeze({
  hipY: 0.278,
  crouchHipY: 0.212,
  kneelCrewHipY: 0.136,
  thighLen: 0.137,
  shinLen: 0.141,
  shRelY: 0.198,
  helmetCrownY: +(0.550 * UNIFIED_SOLDIER_SCALE).toFixed(4),
  headHeight: 0.073,
  helmetWidth: 0.0496,
  shoulderWidth: 0.158,
  plateCarrierWidth: 0.086,
  backpackDepthStd: 0.016,
  backpackDepthAssault: 0.020,
  backpackWidthStd: 0.056,
  backpackWidthAssault: 0.062,
  headToHeightRatio: 0.1327,
  shoulderToHeadWidthRatio: 3.18,
  doorwayHeightRef: 0.90,
  shoulderHalfZ: 0.062,
  elbowMaxZ: 0.082,
  weaponTipMaxX: 0.268,
  squadRadiusMax: 0.29,
  minWallStandoffM: 0.42
});

export const SOLDIER_HEAD_GEO_META = Object.freeze({
  headSegs: 12,
  headRings: 4,
  helmetSegs: 12,
  helmetRings: 5,
  smoothNormals: true
});

// Step 4b + Queue 8/8: Precomputed deterministic 0-GC per-slot combat role & stride desync tables (no Math.random!)
const SOLDIER_ROLE_BLADE_YAW = new Float32Array([-0.18, -0.24, -0.12, -0.21, -0.15]);
const SOLDIER_ROLE_HEAD_YAW = new Float32Array([0.18, -0.24, 0.27, -0.20, 0.15]);
const SOLDIER_ROLE_WEAPON_PITCH = new Float32Array([0.025, -0.025, -0.105, -0.145, -0.060]);
const SOLDIER_RUN_CADENCE_MUL = new Float32Array([1.00, 0.91, 1.08, 0.95, 1.04, 0.93, 1.06, 0.97]);
const SOLDIER_RUN_PHASE_OFF = new Float32Array([0.00, 1.18, 2.51, 3.89, 5.14, 0.74, 2.05, 4.47]);

export function makeRng3D(seed = 1) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shadeCol(c, k) {
  return [
    Math.min(1, Math.max(0, c[0] * k)),
    Math.min(1, Math.max(0, c[1] * k)),
    Math.min(1, Math.max(0, c[2] * k))
  ];
}

export function mixCol(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  ];
}

export class MeshBuilder3D {
  constructor() {
    this.data = [];
  }

  get vertexCount() {
    return this.data.length / VERTEX_FLOATS;
  }

  pushVertex(px, py, pz, nx, ny, nz, col, spec = 0.22, heat = 0.12) {
    this.data.push(px, py, pz, nx, ny, nz, col[0], col[1], col[2], spec, heat);
  }

  addTri(p0, p1, p2, col, spec = 0.22, heat = 0.12, customNorm = null) {
    let nx, ny, nz;
    if (customNorm) {
      [nx, ny, nz] = customNorm;
    } else {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
      nx = uy * vz - uz * vy;
      ny = uz * vx - ux * vz;
      nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
    }
    this.pushVertex(p0[0], p0[1], p0[2], nx, ny, nz, col, spec, heat);
    this.pushVertex(p1[0], p1[1], p1[2], nx, ny, nz, col, spec, heat);
    this.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, col, spec, heat);
  }

  addQuad(p0, p1, p2, p3, col, spec = 0.22, heat = 0.12) {
    this.addTri(p0, p1, p2, col, spec, heat);
    this.addTri(p0, p2, p3, col, spec, heat);
  }

  /**
   * Quad with vertical vertex-color gradient (bottom edge p0-p1 -> botCol, top edge p2-p3 -> topCol).
   * Zero extra triangles, zero new shaders — ideal for tank slush skirts & lower-hull AO darkening!
   */
  addGradQuad(p0, p1, p2, p3, botCol, topCol, spec = 0.22, heat = 0.12) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.pushVertex(p0[0], p0[1], p0[2], nx, ny, nz, botCol, spec, heat);
    this.pushVertex(p1[0], p1[1], p1[2], nx, ny, nz, botCol, spec, heat);
    this.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, topCol, spec, heat);
    this.pushVertex(p0[0], p0[1], p0[2], nx, ny, nz, botCol, spec, heat);
    this.pushVertex(p2[0], p2[1], p2[2], nx, ny, nz, topCol, spec, heat);
    this.pushVertex(p3[0], p3[1], p3[2], nx, ny, nz, topCol, spec, heat);
  }

  /**
   * Flat ground-overlay quad with independent per-vertex alpha in aMat.y (for smooth gradient danger wedges, 0 new shaders).
   */
  addQuadAlpha(p0, p1, p2, p3, col, a0, a1, a2, a3, mode = 0) {
    this.pushVertex(p0[0], p0[1], p0[2], 0, 1, 0, col, mode, a0);
    this.pushVertex(p1[0], p1[1], p1[2], 0, 1, 0, col, mode, a1);
    this.pushVertex(p2[0], p2[1], p2[2], 0, 1, 0, col, mode, a2);
    this.pushVertex(p0[0], p0[1], p0[2], 0, 1, 0, col, mode, a0);
    this.pushVertex(p2[0], p2[1], p2[2], 0, 1, 0, col, mode, a2);
    this.pushVertex(p3[0], p3[1], p3[2], 0, 1, 0, col, mode, a3);
  }

  /**
   * Sloped / tapered box with full 3-axis Euler rotation (ideal for tank glacis, hulls, turrets, roofs).
   */
  addBox(cx, cy, cz, sx, sy, sz, col, opts = {}) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const tx = hx * (opts.taperTopX ?? 1);
    const tz = hz * (opts.taperTopZ ?? 1);
    const bx = hx * (opts.taperBotX ?? 1);
    const bz = hz * (opts.taperBotZ ?? 1);
    const shiftTopX = opts.shiftTopX ?? 0;
    const shiftTopZ = opts.shiftTopZ ?? 0;
    const rx = opts.rotX ?? 0;
    const ry = opts.rotY ?? 0;
    const rz = opts.rotZ ?? 0;
    const spec = opts.spec ?? 0.24;
    const heat = opts.heat ?? 0.12;

    const cxr = Math.cos(rx), sxr = Math.sin(rx);
    const cyr = Math.cos(ry), syr = Math.sin(ry);
    const czr = Math.cos(rz), szr = Math.sin(rz);

    const xform = (lx, ly, lz) => {
      // Rz * Ry * Rx
      const y1 = ly * cxr - lz * sxr;
      const z1 = ly * sxr + lz * cxr;
      const x1 = lx;
      const x2 = x1 * cyr + z1 * syr;
      const z2 = -x1 * syr + z1 * cyr;
      const y2 = y1;
      const x3 = x2 * czr - y2 * szr;
      const y3 = x2 * szr + y2 * czr;
      return [cx + x3, cy + y3, cz + z2];
    };

    const b0 = xform(-bx, -hy, -bz);
    const b1 = xform( bx, -hy, -bz);
    const b2 = xform( bx, -hy,  bz);
    const b3 = xform(-bx, -hy,  bz);

    const t0 = xform(-tx + shiftTopX, hy, -tz + shiftTopZ);
    const t1 = xform( tx + shiftTopX, hy, -tz + shiftTopZ);
    const t2 = xform( tx + shiftTopX, hy,  tz + shiftTopZ);
    const t3 = xform(-tx + shiftTopX, hy,  tz + shiftTopZ);

    const topCol = opts.topCol || shadeCol(col, 1.06);
    const sideCol = opts.sideCol || shadeCol(col, 0.94);
    const botCol = opts.botCol || shadeCol(col, 0.72);
    const sideBotCol = opts.sideBotCol || null;

    if (!opts.noTop) this.addQuad(t3, t2, t1, t0, topCol, spec, heat);
    if (!opts.noBottom) this.addQuad(b0, b1, b2, b3, botCol, spec * 0.5, heat);
    if (sideBotCol) {
      const fbBotCol = opts.frontBotCol || sideBotCol;
      this.addGradQuad(b3, b2, t2, t3, sideBotCol, sideCol, spec, heat);
      this.addGradQuad(b1, b0, t0, t1, sideBotCol, sideCol, spec, heat);
      this.addGradQuad(b2, b1, t1, t2, fbBotCol, col, spec, heat);
      this.addGradQuad(b0, b3, t3, t0, fbBotCol, col, spec, heat);
    } else {
      this.addQuad(b3, b2, t2, t3, sideCol, spec, heat);
      this.addQuad(b1, b0, t0, t1, sideCol, spec, heat);
      this.addQuad(b2, b1, t1, t2, col, spec, heat);
      this.addQuad(b0, b3, t3, t0, col, spec, heat);
    }
  }

  /**
   * Sculpted beveled box with 45° chamfered upper crown (catches directional highlights cleanly).
   */
  addBeveledBox(cx, cy, cz, sx, sy, sz, col, bevel = 0.04, opts = {}) {
    const b = Math.min(bevel, sx * 0.22, sy * 0.28, sz * 0.22);
    const mainH = sy - b;
    this.addBox(cx, cy - b * 0.5, cz, sx, mainH, sz, col, opts);
    this.addBox(cx, cy + mainH * 0.5, cz, sx, b, sz, shadeCol(col, 1.07), {
      ...opts,
      taperTopX: Math.max(0.5, (sx - b * 2) / sx),
      taperTopZ: Math.max(0.5, (sz - b * 2) / sz),
      noBottom: true
    });
  }

  /**
   * Faceted cylinder / barrel / exhaust / tire along 'x', 'y', or 'z' axis.
   */
  addCylinder(cx, cy, cz, rTop, rBot, len, axis = 'y', segs = 10, col = [0.4, 0.4, 0.4], opts = {}) {
    const half = len * 0.5;
    const spec = opts.spec ?? 0.35;
    const heat = opts.heat ?? 0.14;
    const rx = opts.rotX ?? 0;
    const ry = opts.rotY ?? 0;
    const rz = opts.rotZ ?? 0;
    const hasRot = rx !== 0 || ry !== 0 || rz !== 0;

    const cxr = Math.cos(rx), sxr = Math.sin(rx);
    const cyr = Math.cos(ry), syr = Math.sin(ry);
    const czr = Math.cos(rz), szr = Math.sin(rz);

    const xform = (lx, ly, lz) => {
      if (!hasRot) return [cx + lx, cy + ly, cz + lz];
      const y1 = ly * cxr - lz * sxr;
      const z1 = ly * sxr + lz * cxr;
      const x2 = lx * cyr + z1 * syr;
      const z2 = -lx * syr + z1 * cyr;
      return [cx + (x2 * czr - y1 * szr), cy + (x2 * szr + y1 * czr), cz + z2];
    };

    const ptsA = [];
    const ptsB = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      if (axis === 'x') {
        ptsA.push(xform(-half, ca * rBot, sa * rBot));
        ptsB.push(xform( half, ca * rTop, sa * rTop));
      } else if (axis === 'z') {
        ptsA.push(xform(ca * rBot, sa * rBot, -half));
        ptsB.push(xform(ca * rTop, sa * rTop,  half));
      } else {
        ptsA.push(xform(ca * rBot, -half, sa * rBot));
        ptsB.push(xform(ca * rTop,  half, sa * rTop));
      }
    }
    const cA = axis === 'x' ? xform(-half, 0, 0) : axis === 'z' ? xform(0, 0, -half) : xform(0, -half, 0);
    const cB = axis === 'x' ? xform( half, 0, 0) : axis === 'z' ? xform(0, 0,  half) : xform(0,  half, 0);
    const capCol = shadeCol(col, 0.86);

    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      if (rBot > 0.0005 && rTop > 0.0005) {
        this.addQuad(ptsA[i], ptsB[i], ptsB[j], ptsA[j], col, spec, heat);
      } else if (rTop <= 0.0005) {
        this.addTri(ptsA[i], cB, ptsA[j], col, spec, heat);
      } else {
        this.addTri(cA, ptsB[i], ptsB[j], col, spec, heat);
      }
      if (!opts.noCaps && rBot > 0.0005) this.addTri(cA, ptsA[j], ptsA[i], capCol, spec * 0.7, heat);
      if (!opts.noCaps && rTop > 0.0005) this.addTri(cB, ptsB[i], ptsB[j], capCol, spec * 0.7, heat);
    }
  }

  /**
   * Detailed cylindrical armored tire / road wheel with smooth radial normals (>=12 segments),
   * beveled rubber sidewalls, recessed metallic wheel rim & central axle hub (zero extra samplers).
   */
  addWheel(cx, cy, cz, radius, width, hubCol, opts = {}) {
    const tireCol = opts.tireCol || [0.10, 0.105, 0.115];
    const sidewallCol = shadeCol(tireCol, 1.16);
    const heat = opts.heat ?? 0.34; // Friction-warm wheels in FLIR!
    const segs = Math.max(12, opts.segs || 14);
    const halfW = width * 0.5;
    const bevelW = Math.min(width * 0.18, radius * 0.16);
    const innerHalfW = Math.max(0.005, halfW - bevelW);
    const shoulderR = radius * 0.90;
    const rimR = radius * 0.56;
    const hubR = radius * 0.24;
    const rimHalfW = width * 0.535;
    const hubHalfW = width * 0.58;

    // 1. Smooth-shaded outer rubber tread + chamfered tire shoulders around Z axle
    const ring = (r, zOff) => {
      const pts = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        pts.push({ p: [cx + ca * r, cy + sa * r, cz + zOff], n: [ca, sa, 0] });
      }
      return pts;
    };

    const rBackEdge = ring(shoulderR, -halfW);
    const rBackTread = ring(radius, -innerHalfW);
    const rFrontTread = ring(radius, innerHalfW);
    const rFrontEdge = ring(shoulderR, halfW);
    const rBackRim = ring(rimR, -halfW);
    const rFrontRim = ring(rimR, halfW);

    const emitSmoothBand = (rA, rB, col, spec, nzBias = 0) => {
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        const a0 = rA[i], a1 = rA[j], b0 = rB[i], b1 = rB[j];
        const normOf = (v) => {
          const nx = v.n[0], ny = v.n[1], nz = nzBias;
          const l = Math.hypot(nx, ny, nz) || 1;
          return [nx / l, ny / l, nz / l];
        };
        const na0 = normOf(a0), na1 = normOf(a1), nb0 = normOf(b0), nb1 = normOf(b1);
        this.pushVertex(a0.p[0], a0.p[1], a0.p[2], na0[0], na0[1], na0[2], col, spec, heat);
        this.pushVertex(b0.p[0], b0.p[1], b0.p[2], nb0[0], nb0[1], nb0[2], col, spec, heat);
        this.pushVertex(b1.p[0], b1.p[1], b1.p[2], nb1[0], nb1[1], nb1[2], col, spec, heat);

        this.pushVertex(a0.p[0], a0.p[1], a0.p[2], na0[0], na0[1], na0[2], col, spec, heat);
        this.pushVertex(b1.p[0], b1.p[1], b1.p[2], nb1[0], nb1[1], nb1[2], col, spec, heat);
        this.pushVertex(a1.p[0], a1.p[1], a1.p[2], na1[0], na1[1], na1[2], col, spec, heat);
      }
    };

    // Main smooth cylindrical tire tread + chamfered shoulders
    emitSmoothBand(rBackTread, rFrontTread, tireCol, 0.14, 0);
    emitSmoothBand(rBackEdge, rBackTread, sidewallCol, 0.16, -0.55);
    emitSmoothBand(rFrontTread, rFrontEdge, sidewallCol, 0.16, 0.55);

    // Sidewall rubber rings connecting tire shoulder to metallic wheel rim
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      // Front (+Z) sidewall
      this.pushVertex(rFrontRim[i].p[0], rFrontRim[i].p[1], rFrontRim[i].p[2], 0, 0, 1, sidewallCol, 0.15, heat);
      this.pushVertex(rFrontEdge[i].p[0], rFrontEdge[i].p[1], rFrontEdge[i].p[2], 0, 0, 1, sidewallCol, 0.15, heat);
      this.pushVertex(rFrontEdge[j].p[0], rFrontEdge[j].p[1], rFrontEdge[j].p[2], 0, 0, 1, sidewallCol, 0.15, heat);
      this.pushVertex(rFrontRim[i].p[0], rFrontRim[i].p[1], rFrontRim[i].p[2], 0, 0, 1, sidewallCol, 0.15, heat);
      this.pushVertex(rFrontEdge[j].p[0], rFrontEdge[j].p[1], rFrontEdge[j].p[2], 0, 0, 1, sidewallCol, 0.15, heat);
      this.pushVertex(rFrontRim[j].p[0], rFrontRim[j].p[1], rFrontRim[j].p[2], 0, 0, 1, sidewallCol, 0.15, heat);
      // Back (-Z) sidewall
      this.pushVertex(rBackEdge[i].p[0], rBackEdge[i].p[1], rBackEdge[i].p[2], 0, 0, -1, sidewallCol, 0.15, heat);
      this.pushVertex(rBackRim[i].p[0], rBackRim[i].p[1], rBackRim[i].p[2], 0, 0, -1, sidewallCol, 0.15, heat);
      this.pushVertex(rBackRim[j].p[0], rBackRim[j].p[1], rBackRim[j].p[2], 0, 0, -1, sidewallCol, 0.15, heat);
      this.pushVertex(rBackEdge[i].p[0], rBackEdge[i].p[1], rBackEdge[i].p[2], 0, 0, -1, sidewallCol, 0.15, heat);
      this.pushVertex(rBackRim[j].p[0], rBackRim[j].p[1], rBackRim[j].p[2], 0, 0, -1, sidewallCol, 0.15, heat);
      this.pushVertex(rBackEdge[j].p[0], rBackEdge[j].p[1], rBackEdge[j].p[2], 0, 0, -1, sidewallCol, 0.15, heat);
    }

    // 2. Multi-segment steel wheel rim & central axle hub (12+ segments!)
    const rimSegs = Math.max(12, segs);
    this.addCylinder(cx, cy, cz, rimR, rimR, rimHalfW * 2, 'z', rimSegs, hubCol, {
      spec: 0.42,
      heat: heat * 0.8
    });
    this.addCylinder(cx, cy, cz, hubR, hubR, hubHalfW * 2, 'z', 12, shadeCol(hubCol, 0.65), {
      spec: 0.55,
      heat: heat * 0.7
    });
  }

  /**
   * Sculpted dome / hemisphere (for EW jammer domes, radar radomes, helmets, craters).
   */
  addHemisphere(cx, cy, cz, radius, rings = 6, segs = 14, col = [0.6, 0.3, 0.9], spec = 0.2, heat = 0.3, fullSphere = false) {
    const maxPhi = fullSphere ? Math.PI : Math.PI * 0.5;
    for (let r = 0; r < rings; r++) {
      const phi0 = (r / rings) * maxPhi;
      const phi1 = ((r + 1) / rings) * maxPhi;
      const y0 = Math.cos(phi0) * radius;
      const y1 = Math.cos(phi1) * radius;
      const rad0 = Math.sin(phi0) * radius;
      const rad1 = Math.sin(phi1) * radius;
      for (let s = 0; s < segs; s++) {
        const th0 = (s / segs) * Math.PI * 2;
        const th1 = ((s + 1) / segs) * Math.PI * 2;
        const p00 = [cx + Math.cos(th0) * rad0, cy + y0, cz + Math.sin(th0) * rad0];
        const p10 = [cx + Math.cos(th1) * rad0, cy + y0, cz + Math.sin(th1) * rad0];
        const p01 = [cx + Math.cos(th0) * rad1, cy + y1, cz + Math.sin(th0) * rad1];
        const p11 = [cx + Math.cos(th1) * rad1, cy + y1, cz + Math.sin(th1) * rad1];
        if (r === 0) {
          this.addTri(p00, p01, p11, col, spec, heat);
        } else if (fullSphere && r === rings - 1) {
          this.addTri(p00, p01, p10, col, spec, heat);
        } else {
          this.addQuad(p00, p01, p11, p10, col, spec, heat);
        }
      }
    }
  }

  /**
   * Smoothly shaded ellipsoid (Gouraud/Phong smooth normals) with optional organic cloth folds.
   * Ideal for helmets, heads, shoulders, plate carriers, optical gimbals, and rounded sandbags.
   */
  addSmoothEllipsoid(cx, cy, cz, rx, ry, rz, col, opts = {}) {
    const rings = opts.rings ?? 7;
    const segs = opts.segs ?? 12;
    const spec = opts.spec ?? 0.16;
    const heat = opts.heat ?? 0.14;
    const foldAmp = opts.foldAmp ?? 0;
    const oxr = opts.rotX ?? 0, oyr = opts.rotY ?? 0, ozr = opts.rotZ ?? 0;
    const hasRot = oxr !== 0 || oyr !== 0 || ozr !== 0;
    const cX = Math.cos(oxr), sX = Math.sin(oxr);
    const cY = Math.cos(oyr), sY = Math.sin(oyr);
    const cZ = Math.cos(ozr), sZ = Math.sin(ozr);

    const rotVec = (vx, vy, vz) => {
      if (!hasRot) return [vx, vy, vz];
      const y1 = vy * cX - vz * sX;
      const z1 = vy * sX + vz * cX;
      const x2 = vx * cY + z1 * sY;
      const z2 = -vx * sY + z1 * cY;
      return [x2 * cZ - y1 * sZ, x2 * sZ + y1 * cZ, z2];
    };

    const invRx = 1 / Math.max(0.0001, rx);
    const invRy = 1 / Math.max(0.0001, ry);
    const invRz = 1 / Math.max(0.0001, rz);

    const evalVert = (rIdx, sIdx) => {
      const phi = (rIdx / rings) * Math.PI;
      const th = (sIdx / segs) * Math.PI * 2;
      const sp = Math.sin(phi), cp = Math.cos(phi);
      const ct = Math.cos(th), st = Math.sin(th);
      const fold = foldAmp > 0 ? 1 + foldAmp * Math.sin(th * 5 + phi * 4) * sp : 1;
      const lx = sp * ct * rx * fold;
      const ly = cp * ry;
      const lz = sp * st * rz * fold;
      const [px, py, pz] = rotVec(lx, ly, lz);
      let [nx, ny, nz] = rotVec(sp * ct * invRx, cp * invRy, sp * st * invRz);
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const shade = 0.90 + 0.14 * cp;
      return { p: [cx + px, cy + py, cz + pz], n: [nx, ny, nz], c: shadeCol(col, shade) };
    };

    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const sNext = (s + 1) % segs;
        const v00 = evalVert(r, s);
        const v10 = evalVert(r, sNext);
        const v01 = evalVert(r + 1, s);
        const v11 = evalVert(r + 1, sNext);
        if (r > 0) {
          this.pushVertex(v00.p[0], v00.p[1], v00.p[2], v00.n[0], v00.n[1], v00.n[2], v00.c, spec, heat);
          this.pushVertex(v01.p[0], v01.p[1], v01.p[2], v01.n[0], v01.n[1], v01.n[2], v01.c, spec, heat);
          this.pushVertex(v10.p[0], v10.p[1], v10.p[2], v10.n[0], v10.n[1], v10.n[2], v10.c, spec, heat);
        }
        if (r < rings - 1) {
          this.pushVertex(v10.p[0], v10.p[1], v10.p[2], v10.n[0], v10.n[1], v10.n[2], v10.c, spec, heat);
          this.pushVertex(v01.p[0], v01.p[1], v01.p[2], v01.n[0], v01.n[1], v01.n[2], v01.c, spec, heat);
          this.pushVertex(v11.p[0], v11.p[1], v11.p[2], v11.n[0], v11.n[1], v11.n[2], v11.c, spec, heat);
        }
      }
    }
  }

  /**
   * Smoothly shaded tapered capsule between two arbitrary 3D points p0 -> p1.
   * Ideal for articulated human limbs (arms, thighs, shins), carbon UAV arms, and struts.
   */
  addSmoothCapsule(p0, p1, r0, r1, segs = 9, col = [0.3, 0.3, 0.3], opts = {}) {
    const spec = opts.spec ?? 0.16;
    const heat = opts.heat ?? 0.14;
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.0005) {
      this.addSmoothEllipsoid(p0[0], p0[1], p0[2], r0, r0, r0, col, { rings: 5, segs, spec, heat });
      return;
    }
    const ax = dx / len, ay = dy / len, az = dz / len;
    // Build orthonormal basis (u, v, axis)
    let rx = Math.abs(ay) < 0.9 ? 0 : 1, ry = Math.abs(ay) < 0.9 ? 1 : 0, rz = 0;
    let ux = ay * rz - az * ry, uy = az * rx - ax * rz, uz = ax * ry - ay * rx;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;

    const slope = (r0 - r1) / Math.max(0.001, len);
    const ring = (base, rad, capDir = 0) => {
      const arr = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        const rxv = ux * ca + vx * sa;
        const ryv = uy * ca + vy * sa;
        const rzv = uz * ca + vz * sa;
        let nx = rxv + ax * (capDir !== 0 ? capDir : slope);
        let ny = ryv + ay * (capDir !== 0 ? capDir : slope);
        let nz = rzv + az * (capDir !== 0 ? capDir : slope);
        const nl = Math.hypot(nx, ny, nz) || 1;
        arr.push({
          p: [base[0] + rxv * rad, base[1] + ryv * rad, base[2] + rzv * rad],
          n: [nx / nl, ny / nl, nz / nl]
        });
      }
      return arr;
    };

    const ringA = ring(p0, r0, 0);
    const ringB = ring(p1, r1, 0);
    const colA = opts.colA || shadeCol(col, 0.95);
    const colB = opts.colB || shadeCol(col, 1.03);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const a0 = ringA[i], a1 = ringA[j], b0 = ringB[i], b1 = ringB[j];
      this.pushVertex(a0.p[0], a0.p[1], a0.p[2], a0.n[0], a0.n[1], a0.n[2], colA, spec, heat);
      this.pushVertex(b0.p[0], b0.p[1], b0.p[2], b0.n[0], b0.n[1], b0.n[2], colB, spec, heat);
      this.pushVertex(b1.p[0], b1.p[1], b1.p[2], b1.n[0], b1.n[1], b1.n[2], colB, spec, heat);

      this.pushVertex(a0.p[0], a0.p[1], a0.p[2], a0.n[0], a0.n[1], a0.n[2], colA, spec, heat);
      this.pushVertex(b1.p[0], b1.p[1], b1.p[2], b1.n[0], b1.n[1], b1.n[2], colB, spec, heat);
      this.pushVertex(a1.p[0], a1.p[1], a1.p[2], a1.n[0], a1.n[1], a1.n[2], colA, spec, heat);
    }

    // Rounded end caps so joints never show sharp open seams!
    if (!opts.noCaps) {
      const capA = opts.capA !== false;
      const capB = opts.capB !== false;
      const tipA = [p0[0] - ax * r0 * 0.72, p0[1] - ay * r0 * 0.72, p0[2] - az * r0 * 0.72];
      const tipB = [p1[0] + ax * r1 * 0.72, p1[1] + ay * r1 * 0.72, p1[2] + az * r1 * 0.72];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        if (capA) {
          this.pushVertex(tipA[0], tipA[1], tipA[2], -ax, -ay, -az, colA, spec, heat);
          this.pushVertex(ringA[j].p[0], ringA[j].p[1], ringA[j].p[2], ringA[j].n[0], ringA[j].n[1], ringA[j].n[2], colA, spec, heat);
          this.pushVertex(ringA[i].p[0], ringA[i].p[1], ringA[i].p[2], ringA[i].n[0], ringA[i].n[1], ringA[i].n[2], colA, spec, heat);
        }
        if (capB) {
          this.pushVertex(tipB[0], tipB[1], tipB[2], ax, ay, az, colB, spec, heat);
          this.pushVertex(ringB[i].p[0], ringB[i].p[1], ringB[i].p[2], ringB[i].n[0], ringB[i].n[1], ringB[i].n[2], colB, spec, heat);
          this.pushVertex(ringB[j].p[0], ringB[j].p[1], ringB[j].p[2], ringB[j].n[0], ringB[j].n[1], ringB[j].n[2], colB, spec, heat);
        }
      }
    }
  }

  /**
   * Lean 6-8 sided elliptical tapered prism/frustum between two Y-levels (ideal for athletic V-taper
   * operator torsos, sloping trapezius shoulders, sculpted war-belts & anatomical thighs/calves!).
   */
  addEllipticalFrustum(cx0, y0, cz0, rx0, rz0, cx1, y1, cz1, rx1, rz1, yaw = 0, segs = 8, col = [0.3, 0.3, 0.3], opts = {}) {
    const spec = opts.spec ?? 0.05;
    const heat = opts.heat ?? 0.65;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const rot = (lx, lz) => [lx * c + lz * s, -lx * s + lz * c];
    const colBot = opts.botCol || shadeCol(col, 0.92);
    const colTop = opts.topCol || shadeCol(col, 1.05);
    const dy = Math.max(0.001, y1 - y0);
    const slopeX = (rx0 - rx1) / dy;
    const slopeZ = (rz0 - rz1) / dy;
    const rA = [];
    const rB = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const [ox0, oz0] = rot(ca * rx0, sa * rz0);
      const [ox1, oz1] = rot(ca * rx1, sa * rz1);
      const [nx0, nz0] = rot(ca, sa);
      const ny0 = ca * slopeX * 0.5 + sa * slopeZ * 0.5;
      const nl = Math.hypot(nx0, ny0, nz0) || 1;
      const nrm = [nx0 / nl, ny0 / nl, nz0 / nl];
      rA.push({ p: [cx0 + ox0, y0, cz0 + oz0], n: nrm });
      rB.push({ p: [cx1 + ox1, y1, cz1 + oz1], n: nrm });
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      const a0 = rA[i], a1 = rA[j], b0 = rB[i], b1 = rB[j];
      this.pushVertex(a0.p[0], a0.p[1], a0.p[2], a0.n[0], a0.n[1], a0.n[2], colBot, spec, heat);
      this.pushVertex(b0.p[0], b0.p[1], b0.p[2], b0.n[0], b0.n[1], b0.n[2], colTop, spec, heat);
      this.pushVertex(b1.p[0], b1.p[1], b1.p[2], b1.n[0], b1.n[1], b1.n[2], colTop, spec, heat);
      this.pushVertex(a0.p[0], a0.p[1], a0.p[2], a0.n[0], a0.n[1], a0.n[2], colBot, spec, heat);
      this.pushVertex(b1.p[0], b1.p[1], b1.p[2], b1.n[0], b1.n[1], b1.n[2], colTop, spec, heat);
      this.pushVertex(a1.p[0], a1.p[1], a1.p[2], a1.n[0], a1.n[1], a1.n[2], colBot, spec, heat);
      if (!opts.noCaps) {
        this.pushVertex(cx0, y0, cz0, 0, -1, 0, shadeCol(col, 0.78), spec, heat);
        this.pushVertex(a1.p[0], a1.p[1], a1.p[2], 0, -1, 0, shadeCol(col, 0.78), spec, heat);
        this.pushVertex(a0.p[0], a0.p[1], a0.p[2], 0, -1, 0, shadeCol(col, 0.78), spec, heat);
        this.pushVertex(cx1, y1, cz1, 0, 1, 0, colTop, spec, heat);
        this.pushVertex(b0.p[0], b0.p[1], b0.p[2], 0, 1, 0, colTop, spec, heat);
        this.pushVertex(b1.p[0], b1.p[1], b1.p[2], 0, 1, 0, colTop, spec, heat);
      }
    }
  }

  /**
   * Queue 8/8: Multi-tone matte military vertex-color material separation & baked AO base palette
   * harmonized 1:1 with T-72B3 & BTR-82A (0 new sampler2D, 0 bare beige mannequin skin, 0 yellow tint):
   *   - Ally: matte dark army-olive VKPO/Gorka (#2c3528), denser Cordura 6B45 armor/pouches (#394231 / #232920),
   *           matte charcoal combat boots, tactical gloves, kneepads & enclosed balaclava (#191c1f),
   *           blued ordnance steel barrels/receivers (#1d2126, spec ~ 0.44..0.52).
   *   - Enemy: contrasting dark anthracite-slate cold urban camouflage with identical volumetric gear separation.
   */
  _resolveCompactSoldierPalette(pal, opts = {}) {
    const isRed = Boolean(pal?.iff && (pal.iff[0] > pal.iff[2] + 0.14));
    const rawUni = pal?.uniform || pal?.hull || [0.18, 0.21, 0.16];
    const uniLuma = rawUni[0] * 0.30 + rawUni[1] * 0.55 + rawUni[2] * 0.15;
    const isDarkAssault = !isRed && (opts.soldierClass === 'assault' || uniLuma < 0.16);

    const uniform = isRed
      ? [0.172, 0.186, 0.210]   // Enemy: dark anthracite-slate cold urban camouflage
      : isDarkAssault
        ? [0.228, 0.274, 0.188] // Ally assault: matte dark army-olive VKPO/Gorka (#2c3528 calibrated for PBR alley shadow 22..32!)
        : [0.242, 0.290, 0.200]; // Ally line/MG: matte field dark olive-khaki
    const pants = isRed
      ? [0.148, 0.160, 0.182]
      : [0.210, 0.252, 0.174];  // Volumetric VKPO/Gorka field trousers
    const plate = isRed
      ? [0.118, 0.128, 0.146]   // Enemy charcoal-slate 6B45 plate carrier
      : [0.276, 0.322, 0.220];  // Ally olive-Cordura 6B45 plate carrier (#394231 contrasting cleanly over Gorka jacket)
    const pouch = isRed
      ? [0.136, 0.148, 0.166]
      : [0.166, 0.198, 0.138];  // Dense dark-olive Cordura pouches & webbing (#232920 w/ 0.56 inter-pouch AO)
    const pack = isRed
      ? [0.152, 0.164, 0.184]
      : [0.254, 0.296, 0.204];  // Compact assault pack / buttpack contrasting cleanly over backplate
    const helmet = isRed
      ? [0.142, 0.156, 0.178]
      : [0.236, 0.280, 0.192];  // 6B47 matte dark-olive cloth helmet cover
    const belt = [0.086, 0.090, 0.082];
    // Matte charcoal military boots ("берцы"), gloves, kneepads & enclosed balaclava (#191c1f, brightBootVertsCount === 0!)
    const boot = isRed ? [0.082, 0.080, 0.076] : [0.080, 0.084, 0.088];
    const bootDust = isRed ? [0.096, 0.092, 0.086] : [0.096, 0.098, 0.094];
    const sole = [0.044, 0.046, 0.048];
    const knee = [0.106, 0.114, 0.122];
    const glove = isRed ? [0.094, 0.100, 0.108] : [0.098, 0.106, 0.112];
    const balaclava = isRed ? [0.102, 0.108, 0.118] : [0.108, 0.120, 0.114];
    const shroud = [0.082, 0.090, 0.098];
    const goggleFrame = [0.078, 0.084, 0.092];
    const goggle = isRed ? [0.056, 0.048, 0.054] : [0.046, 0.064, 0.078];
    const headset = [0.104, 0.112, 0.110];
    const gunMetal = [0.126, 0.140, 0.156];  // Blued ordnance steel receiver (#1d2126)
    const gunPoly = [0.088, 0.094, 0.102];   // Dark polymer grip / stock / handguard
    const plumMag = isRed ? [0.092, 0.096, 0.104] : [0.124, 0.088, 0.098]; // Dark plum/black 5.45 AK magazine
    const gunSteel = [0.188, 0.204, 0.224];  // Cold metallic barrel / gas tube / DTK
    const pkmWood = isRed ? [0.118, 0.110, 0.106] : [0.225, 0.138, 0.092];
    const pkmBox = isRed ? [0.132, 0.148, 0.142] : [0.178, 0.228, 0.146];  // Green 100-rd stamped metal PKM box
    const brassBelt = [0.46, 0.38, 0.19];    // 7.62x54R cartridge belt glint (r < 0.55 -> 0 yellow warning!)
    const iff = pal?.iff ? shadeCol(pal.iff, 0.68) : [0.22, 0.36, 0.48];
    const iffBand = isRed
      ? [0.66, 0.18, 0.16]                   // Enemy tactical crimson-red identification armband ("повязка")
      : (pal?.iff ? shadeCol(pal.iff, 0.72) : [0.18, 0.42, 0.62]);
    return {
      isRed, isDarkAssault, uniform, pants, plate, pouch, pack, helmet,
      belt, boot, bootDust, sole, knee, glove, balaclava, shroud, goggleFrame,
      goggle, headset, gunMetal, gunPoly, plumMag, gunSteel, pkmWood, pkmBox, brassBelt, iff, iffBand
    };
  }

  /**
   * Queue 8/8: Sculpted tall military combat boot ("берцы") seated strictly flush on `soleY`
   * (0 floating gap, 0 vertices below soleY, brightBootVertsCount === 0!).
   * Distinct lugged sole, heel step, reinforced rounded toe cap, high laced ankle shaft & dusty ground contact AO.
   */
  addCombatBoot3D(cx, soleY, cz, yaw, scale, bootCol, soleCol) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const L = (lx, ly, lz) => [cx + (lx * c + lz * s) * scale, soleY + ly * scale, cz + (-lx * s + lz * c) * scale];
    const dustUpper = shadeCol(bootCol, 1.10);
    const deepCrease = shadeCol(bootCol, 0.68);
    // 1. Vulcanized lugged outsole & heel block seated strictly at y = soleY (0.000 .. +0.008*scale)
    this.addBox(...L(0.011, 0.004, 0.0), 0.074 * scale, 0.008 * scale, 0.035 * scale, soleCol, {
      rotY: yaw,
      taperTopX: 0.96,
      taperTopZ: 0.96,
      topCol: deepCrease,
      sideCol: soleCol,
      sideBotCol: soleCol,
      noBottom: true,
      spec: 0.05,
      heat: 0.18
    });
    // Defined rear heel block step
    this.addBox(...L(-0.015, 0.008, 0.0), 0.024 * scale, 0.008 * scale, 0.034 * scale, soleCol, {
      rotY: yaw,
      noBottom: true,
      noTop: true,
      spec: 0.05,
      heat: 0.18
    });
    // 2. Sculpted boot vamp & reinforced rounded toe cap (y = 0.007 .. 0.025*scale)
    this.addBox(...L(0.013, 0.016, 0.0), 0.070 * scale, 0.018 * scale, 0.033 * scale, bootCol, {
      rotY: yaw,
      taperTopX: 0.72,
      taperTopZ: 0.84,
      shiftTopX: -0.010 * scale,
      topCol: dustUpper,
      sideCol: bootCol,
      sideBotCol: soleCol,
      noBottom: true,
      spec: 0.08,
      heat: 0.24
    });
    // Rounded toe cap nose
    this.addBox(...L(0.038, 0.013, 0.0), 0.022 * scale, 0.013 * scale, 0.029 * scale, dustUpper, {
      rotY: yaw,
      taperTopX: 0.65,
      taperTopZ: 0.76,
      sideBotCol: soleCol,
      noBottom: true,
      spec: 0.10,
      heat: 0.22
    });
    // 3. Tall 8-sided laced combat ankle shaft rising into bloused trouser cuff (y = 0.020 .. 0.046*scale)
    this.addEllipticalFrustum(
      ...L(-0.003, 0.021, 0.0), 0.0178 * scale, 0.0168 * scale,
      ...L(-0.002, 0.046, 0.0), 0.0166 * scale, 0.0160 * scale,
      yaw, 8, bootCol, { noCaps: true, botCol: deepCrease, spec: 0.07, heat: 0.28 }
    );
  }

  /**
   * Queue 8/8: Volumetric joint-sealed hip-pivoted leg sub-mesh (`legL` / `legR`) rooted at hip `[0, 0, 0]`:
   *   - Spherical hip joint dome w/ 0.58 groin vertex AO (zero gap at hip during sprint/kneel!)
   *   - Volumetric 8-segment VKPO/Gorka thigh (0.15..0.17m human width) with tailored cloth fold bulge
   *   - Sealed spherical knee bridge + sculpted dark-graphite tactical kneepad & rear strap
   *   - 8-segment bloused trouser shin overhanging tall laced combat boot seated strictly at `y = -hipY * scale`.
   */
  addSoldierFullLeg3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const isCombatCrouch = Boolean(opts.combatCrouch);
    const crouchHip = COMPACT_SOLDIER_METRICS.crouchHipY || 0.212;
    const strideShift = (opts.legOffsetX || 0) * s;
    const kneeX = (isCombatCrouch ? 0.045 : 0.013) * s + strideShift * 0.65;
    const kneeY = -(isCombatCrouch ? 0.104 : COMPACT_SOLDIER_METRICS.thighLen) * s;
    const ankX = (isCombatCrouch ? -0.007 : -0.004) * s + strideShift;
    const ankY = -(isCombatCrouch ? 0.178 : (COMPACT_SOLDIER_METRICS.thighLen + 0.108)) * s;
    const soleY = -(isCombatCrouch ? crouchHip : COMPACT_SOLDIER_METRICS.hipY) * s;

    const pantsAoGroin = shadeCol(p.pants, 0.58);
    const pantsMid = p.pants;
    const pantsFoldHi = shadeCol(p.pants, 1.06);
    const pantsCreaseAo = shadeCol(p.pants, 0.64);

    // 1. Rounded 8-seg hip joint dome + 2-stage VKPO/Gorka thigh (~0.165m human thigh width, tailored fold & groin AO)
    this.addSmoothCapsule(
      [0.0, 0.002 * s, 0.0],
      [kneeX * 0.52 + 0.003 * s, kneeY * 0.48, 0.0],
      0.0260 * s, 0.0270 * s, 8, pantsMid,
      { colA: pantsAoGroin, colB: pantsFoldHi, capA: true, capB: false, spec: 0.035, heat: 0.64 }
    );
    this.addSmoothCapsule(
      [kneeX * 0.52 + 0.003 * s, kneeY * 0.48, 0.0],
      [kneeX, kneeY, 0.0],
      0.0270 * s, 0.0216 * s, 8, pantsMid,
      { colA: pantsFoldHi, colB: pantsCreaseAo, capA: false, capB: true, spec: 0.035, heat: 0.64 }
    );
    // Outer thigh cargo pocket relief on VKPO trousers
    const cargoSide = (opts.legSideSign || 1);
    this.addBox((kneeX * 0.48), (kneeY * 0.48) + 0.004 * s, cargoSide * 0.0235 * s, 0.026 * s, 0.036 * s, 0.008 * s, shadeCol(p.pants, 0.84), {
      rotZ: isCombatCrouch ? -0.34 : -0.09,
      taperTopX: 0.88,
      noBottom: true,
      spec: 0.04,
      heat: 0.62
    });

    // 2. Sculpted dark-graphite hard-shell tactical kneepad & retention strap
    const kpRotZ = isCombatCrouch ? -0.24 : -0.10;
    this.addBox(kneeX + 0.015 * s, kneeY - 0.002 * s, 0.0, 0.016 * s, 0.036 * s, 0.033 * s, p.knee, {
      rotZ: kpRotZ,
      taperTopX: 0.78,
      taperTopZ: 0.86,
      topCol: shadeCol(p.knee, 1.18),
      sideBotCol: shadeCol(p.knee, 0.72),
      spec: 0.14,
      heat: 0.36
    });
    this.addCylinder(kneeX - 0.001 * s, kneeY - 0.002 * s, 0.0, 0.0218 * s, 0.0218 * s, 0.011 * s, 'y', 8, p.belt, {
      rotZ: kpRotZ,
      noCaps: true,
      spec: 0.06
    });

    // 3. Volumetric 2-stage 8-seg bloused Gorka shin overhanging combat boot collar with dusty road-grime & under-cuff AO
    // Note: keep cuffY >= soleY + 0.050*s and lower cuff luma <= 0.125 so brightBootVerts (wy < 0.045 && lum > 0.14) === 0!
    const cuffX = ankX + (kneeX - ankX) * 0.18;
    const cuffY = soleY + 0.052 * s;
    const pantsDustLow = shadeCol(p.pants, 0.52);
    this.addSmoothCapsule(
      [kneeX, kneeY - 0.001 * s, 0.0],
      [cuffX, cuffY, 0.0],
      0.0214 * s, 0.0202 * s, 8, pantsMid,
      { colA: pantsCreaseAo, colB: pantsDustLow, capA: true, capB: false, spec: 0.035, heat: 0.60 }
    );
    this.addEllipticalFrustum(
      ankX, soleY + 0.038 * s, 0.0, 0.0168 * s, 0.0160 * s,
      cuffX, cuffY, 0.0, 0.0202 * s, 0.0194 * s,
      0, 8, pantsDustLow, { noCaps: true, topCol: pantsDustLow, botCol: shadeCol(p.pants, 0.38), spec: 0.035, heat: 0.56 }
    );

    // 4. Tall grounded combat boot ("берцы") seated strictly flush at soleY (0.0000 world drop!)
    this.addCombatBoot3D(ankX, soleY, 0.0, 0, s, p.boot, p.sole);
  }

  /**
   * Helper: Build a volumetric 8-segment jacket arm from shoulder `sh` -> elbow `elb` -> wrist/hand `hnd`
   * with spherical shoulder & elbow joint seals, dark-graphite elbow pad, cuff AO & sculpted tactical glove.
   */
  _addVolumetricTacticalArm3D(sh, elb, hnd, s, p, opts = {}) {
    const sleeveMid = p.uniform;
    const sleeveAo = shadeCol(p.uniform, 0.58);
    const sleeveHi = shadeCol(p.uniform, 1.05);
    const hasPauldron = Boolean(opts.hasPauldron);
    const sideSign = opts.sideSign || 1; // +1 right (+Z), -1 left (-Z)

    if (hasPauldron) {
      // 6B45 volumetric fragmentation pauldron ("противоосколочный наплечник") overlapping upper bicep + dark strap
      const px = sh[0] + (elb[0] - sh[0]) * 0.24;
      const py = sh[1] + (elb[1] - sh[1]) * 0.26;
      const pz = sh[2] + sideSign * 0.006 * s;
      this.addBox(px, py, pz, 0.038 * s, 0.046 * s, 0.030 * s, p.plate, {
        rotX: -sideSign * 0.16,
        rotZ: -0.14,
        taperTopX: 0.76,
        taperTopZ: 0.80,
        topCol: shadeCol(p.plate, 1.08),
        sideBotCol: shadeCol(p.plate, 0.58),
        botCol: shadeCol(p.plate, 0.58),
        spec: 0.06,
        heat: 0.66
      });
      this.addCylinder(
        sh[0] + (elb[0] - sh[0]) * 0.44,
        sh[1] + (elb[1] - sh[1]) * 0.44,
        sh[2] + (elb[2] - sh[2]) * 0.44,
        0.0185 * s, 0.0185 * s, 0.009 * s, 'y', 8, p.belt, { noCaps: true, spec: 0.05 }
      );
    }

    // 1. 8-segment volumetric upper jacket sleeve w/ spherical shoulder & elbow joint caps + armpit AO -> elbow
    this.addSmoothCapsule(sh, elb, 0.0188 * s, 0.0160 * s, 8, sleeveMid, {
      colA: sleeveAo,
      colB: sleeveHi,
      capA: true,
      capB: true,
      spec: 0.035,
      heat: 0.72
    });

    // 1b. Volumetric tactical faction IFF armband ("командная повязка") wrapped around upper bicep
    if (!opts.skipIffBand && (p.isRed || sideSign < 0 || opts.forceIffBand)) {
      const bA = [
        sh[0] + (elb[0] - sh[0]) * 0.34,
        sh[1] + (elb[1] - sh[1]) * 0.34,
        sh[2] + (elb[2] - sh[2]) * 0.34
      ];
      const bB = [
        sh[0] + (elb[0] - sh[0]) * 0.52,
        sh[1] + (elb[1] - sh[1]) * 0.52,
        sh[2] + (elb[2] - sh[2]) * 0.52
      ];
      const bandCol = p.iffBand || p.iff;
      this.addSmoothCapsule(bA, bB, 0.0196 * s, 0.0188 * s, 8, bandCol, {
        colA: shadeCol(bandCol, 0.86),
        colB: shadeCol(bandCol, 1.04),
        capA: false,
        capB: false,
        spec: 0.06,
        heat: 0.32
      });
    }

    // 2. Sculpted dark-graphite tactical elbow pad ("налокотник")
    this.addBox(
      elb[0] - 0.005 * s,
      elb[1] - 0.004 * s,
      elb[2] + sideSign * 0.008 * s,
      0.021 * s, 0.024 * s, 0.017 * s, p.knee, {
        taperTopX: 0.80,
        taperTopZ: 0.82,
        topCol: shadeCol(p.knee, 1.16),
        sideBotCol: shadeCol(p.knee, 0.70),
        spec: 0.14,
        heat: 0.40
      }
    );

    // 3. 8-segment volumetric forearm sleeve w/ spherical elbow cap tapering into wrist cuff
    const wrist = [
      elb[0] + (hnd[0] - elb[0]) * 0.86,
      elb[1] + (hnd[1] - elb[1]) * 0.86,
      elb[2] + (hnd[2] - elb[2]) * 0.86
    ];
    this.addSmoothCapsule(elb, wrist, 0.0158 * s, 0.0132 * s, 8, sleeveMid, {
      colA: sleeveHi,
      colB: sleeveAo,
      capA: true,
      capB: false,
      spec: 0.035,
      heat: 0.72
    });
    const fDx = hnd[0] - elb[0], fDy = hnd[1] - elb[1], fDz = hnd[2] - elb[2];
    const fYaw = Math.atan2(-fDz, Math.max(0.001, Math.hypot(fDx, fDy)));
    const fPitch = Math.atan2(fDy, Math.max(0.001, Math.hypot(fDx, fDz)));
    this.addBox(wrist[0], wrist[1], wrist[2], 0.013 * s, 0.023 * s, 0.023 * s, sleeveAo, {
      rotY: fYaw,
      rotZ: fPitch,
      noBottom: true,
      spec: 0.04
    });

    // 4. Sculpted tactical combat glove (palm + finger wrap + thumb locked onto weapon grip!)
    this.addBox(hnd[0], hnd[1], hnd[2], 0.022 * s, 0.018 * s, 0.017 * s, p.glove, {
      rotY: fYaw,
      rotZ: fPitch,
      taperTopX: 0.84,
      topCol: shadeCol(p.glove, 1.14),
      sideBotCol: shadeCol(p.glove, 0.68),
      spec: 0.08,
      heat: 0.48
    });
    this.addBox(
      hnd[0] + 0.004 * s,
      hnd[1] + 0.007 * s,
      hnd[2] - sideSign * 0.006 * s,
      0.013 * s, 0.009 * s, 0.009 * s, shadeCol(p.glove, 1.14), {
        rotY: fYaw,
        rotZ: fPitch + 0.25,
        noBottom: true,
        spec: 0.09
      }
    );
  }

  /**
   * Queue 8/8: Volumetric hip-pivoted upper-body sub-mesh (`torso`) with multi-layer 6B45 armor,
   * vertex AO in crevices, 6B47 helmet w/ NVG shroud/rails/headset/goggles, class differentiation
   * (`assault` w/ pauldrons, groin apron & slung RPG-7 vs `infantry` w/ buttpack, PKM & radio whip antenna),
   * and an authentic two-handed tactical grip where both gloved hands meet directly on the weapon!
   */
  addSoldierUpperBody3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const soldierClass = opts.soldierClass || (p.isDarkAssault || opts.assaultGear ? 'assault' : 'infantry');
    const isAssaultClass = soldierClass === 'assault';
    const shY = COMPACT_SOLDIER_METRICS.shRelY; // 0.198 above hipY -> 0.476 world standing
    const shZ = COMPACT_SOLDIER_METRICS.shoulderHalfZ;
    const weapon = opts.weapon || 'rifle';
    const hasShield = Boolean(opts.ballisticShield);
    const skipRightArm = Boolean(opts.skipRightArm);
    const isRpgAimed = weapon === 'rpg_aimed' || weapon === 'rpg_empty' || weapon === 'atgm';
    const armLiftY = isRpgAimed ? 0.018 : 0.004;
    const hasRole = Number.isInteger(opts.roleIdx) && opts.roleIdx >= 0 && !skipRightArm && !isRpgAimed && !hasShield;
    const rSlot = hasRole ? (opts.roleIdx % 5) : -1;
    const wPitch = rSlot >= 0 ? SOLDIER_ROLE_WEAPON_PITCH[rSlot] : 0.0;
    const tacticalKit = opts.tacticalKit !== undefined ? Boolean(opts.tacticalKit) : isAssaultClass;

    // 1. Trim rounded pelvis & tactical battle belt rooted at hip y = 0 with 0.56 groin underside AO (zero boxy hip block!)
    const groinAo = shadeCol(p.pants, 0.56);
    this.addEllipticalFrustum(
      0.002 * s, -0.010 * s, 0, 0.034 * s, 0.045 * s,
      0.002 * s, 0.032 * s, 0, 0.037 * s, 0.048 * s,
      0, 10, p.pants, { noCaps: false, botCol: groinAo, topCol: p.pants, spec: 0.04, heat: 0.66 }
    );
    // Sculpted 10-seg tactical war-belt wrapping the waist + side pistol holster / dump pouch
    this.addEllipticalFrustum(
      0.002 * s, 0.024 * s, 0, 0.0385 * s, 0.0495 * s,
      0.002 * s, 0.038 * s, 0, 0.0385 * s, 0.0495 * s,
      0, 10, p.belt, { noCaps: true, botCol: shadeCol(p.belt, 0.78), topCol: shadeCol(p.belt, 1.08), spec: 0.06, heat: 0.50 }
    );
    this.addBox(0.004 * s, 0.016 * s, 0.052 * s, 0.026 * s, 0.032 * s, 0.014 * s, p.pouch, {
      taperTopX: 0.86,
      spec: 0.07
    }); // right hip holster/utility
    this.addBox(-0.024 * s, 0.018 * s, -0.044 * s, 0.022 * s, 0.030 * s, 0.018 * s, shadeCol(p.pouch, 0.88), {
      taperTopX: 0.86,
      spec: 0.05
    }); // left rear dump pouch

    if (isAssaultClass) {
      // Assault 6B45 trapezoidal fragmentation groin armor apron ("противоосколочный напашник") w/ under-apron AO shadow
      this.addBox(0.036 * s, 0.015 * s, 0.0, 0.007 * s, 0.046 * s, 0.056 * s, groinAo, {
        rotZ: 0.10,
        taperBotZ: 0.78,
        spec: 0.03
      });
      this.addBox(0.041 * s, 0.017 * s, 0.0, 0.010 * s, 0.048 * s, 0.060 * s, p.plate, {
        rotZ: 0.12,
        taperTopZ: 0.88,
        taperBotZ: 0.74,
        topCol: shadeCol(p.plate, 0.72),
        sideBotCol: shadeCol(p.plate, 0.80),
        spec: 0.06,
        heat: 0.58
      });
      this.addBox(0.046 * s, 0.022 * s, 0.0, 0.004 * s, 0.008 * s, 0.050 * s, p.pouch, {
        rotZ: 0.12,
        spec: 0.05
      });
    } else {
      // Line/MG Infantry horizontal rear buttpack ("сухарная сумка / мародёрка") mounted on lower rear belt
      this.addBox(-0.043 * s, 0.040 * s, 0.0, 0.022 * s, 0.034 * s, 0.068 * s, p.pack, {
        taperTopX: 0.86,
        taperTopZ: 0.90,
        topCol: shadeCol(p.pack, 1.06),
        sideBotCol: shadeCol(p.pack, 0.68),
        spec: 0.05,
        heat: 0.44
      });
      for (const sz of [-0.020, 0.020]) {
        this.addBox(-0.054 * s, 0.040 * s, sz * s, 0.004 * s, 0.034 * s, 0.006 * s, p.belt, { spec: 0.05 });
      }
    }

    // 2. Volumetric jacket torso + 6B45 plate carrier + collar + 3 AK mag pouches + class back gear + 6B47 helmet
    this.addSoldierTorso3D(pal, { ...opts, soldierClass, tacticalKit });

    // Compute exact weapon anchor & local-to-torso helper so BOTH gloved hands lock directly onto grips (0.000m gap!)
    const wBx = (isRpgAimed ? 0.020 : 0.022) * s;
    const wBy = (shY - (isRpgAimed ? 0.006 : 0.015) + armLiftY) * s;
    const wBz = (isRpgAimed ? 0.044 : 0.040) * s;
    const wYaw = isRpgAimed ? 0.05 : 0.23;
    const cW = Math.cos(wYaw), sW = Math.sin(wYaw);
    const cpW = Math.cos(wPitch), spW = Math.sin(wPitch);
    const weaponPt = (lx, ly, lz) => {
      const px = lx * cpW - ly * spW;
      const py = lx * spW + ly * cpW;
      return [
        wBx + (px * cW + lz * sW) * s,
        wBy + py * s,
        wBz + (-px * sW + lz * cW) * s
      ];
    };

    const rSh = [(rSlot >= 0 ? -0.010 : -0.006) * s, (shY - 0.008 + armLiftY) * s, (shZ + 0.004) * s];
    const lSh = [(rSlot >= 0 ? 0.012 : 0.008) * s, (shY - 0.008 + armLiftY * 0.65) * s, -(shZ + 0.004) * s];

    // Exact right pistol-grip & left forend-grip coordinates in torso space
    const rGripPt = isRpgAimed
      ? weaponPt(0.092, 0.024, 0.018)
      : (weapon === 'none'
        ? [0.128 * s, (shY - 0.048) * s, 0.042 * s]
        : weaponPt(0.028, -0.024, 0.0));
    const lGripPt = isRpgAimed
      ? weaponPt(0.016, 0.022, 0.014)
      : (weapon === 'none'
        ? [0.128 * s, (shY - 0.048) * s, -0.042 * s]
        : (weapon === 'lmg'
          ? weaponPt(0.118, -0.015, -0.002)
          : (tacticalKit
            ? weaponPt(0.116, -0.024, 0.0)
            : weaponPt(0.112, -0.012, 0.0))));

    // 3. Right firing arm + weapon welded tightly into right shoulder pocket
    if (!skipRightArm) {
      const rElb = [
        rSh[0] + 0.014 * s,
        rSh[1] - (isRpgAimed ? 0.056 : 0.066) * s,
        rSh[2] + 0.006 * s
      ];
      this._addVolumetricTacticalArm3D(rSh, rElb, rGripPt, s, p, {
        hasPauldron: isAssaultClass,
        sideSign: 1
      });
      if (weapon !== 'none') {
        this.addCompactWeapon3D(weapon, wBx, wBy, wBz, wYaw, s, p, wPitch, {
          tacticalKit,
          slungRpg7: Boolean(opts.slungRpg7 || weapon === 'rpg')
        });
      }
    } else if (weapon !== 'none') {
      // Grenade thrower holds AK slung tightly across front-left chest while right arm executes throw swing
      this.addCompactWeapon3D('rifle', 0.032 * s, (shY - 0.066) * s, -0.016 * s, 0.30, s * 0.92, p, -0.18, {
        tacticalKit
      });
    }

    // 4. Left support arm reaching cleanly across chest to cup handguard / tactical foregrip (or ballistic shield)
    if (hasShield) {
      const lElbS = [lSh[0] + 0.016 * s, lSh[1] - 0.070 * s, lSh[2] - 0.006 * s];
      const lHndS = [lSh[0] + 0.078 * s, lSh[1] - 0.044 * s, lSh[2] + 0.028 * s];
      this._addVolumetricTacticalArm3D(lSh, lElbS, lHndS, s, p, {
        hasPauldron: isAssaultClass,
        sideSign: -1
      });
      const shieldSteel = [0.076, 0.082, 0.090];
      const shieldFrame = [0.118, 0.125, 0.136];
      const shieldGlass = [0.048, 0.094, 0.114];
      const sx = lSh[0] + 0.100 * s;
      const sy = lSh[1] - 0.106 * s;
      const sz = lSh[2] + 0.052 * s;
      this.addBox(sx, sy, sz, 0.026 * s, 0.365 * s, 0.235 * s, shieldSteel, { taperTopZ: 0.90, spec: 0.32, heat: 0.22 });
      this.addBox(sx + 0.014 * s, sy + 0.102 * s, sz, 0.012 * s, 0.058 * s, 0.132 * s, shieldFrame, { spec: 0.42 });
      this.addBox(sx + 0.019 * s, sy + 0.102 * s, sz, 0.008 * s, 0.034 * s, 0.104 * s, shieldGlass, { spec: 0.74, heat: 0.28 });
    } else {
      const lElb = [
        lSh[0] + 0.036 * s,
        lSh[1] - (isRpgAimed ? 0.054 : 0.064) * s,
        lSh[2] + 0.014 * s
      ];
      const effLGrip = skipRightArm
        ? [0.096 * s, (shY - 0.074) * s, 0.004 * s]
        : lGripPt;
      this._addVolumetricTacticalArm3D(lSh, lElb, effLGrip, s, p, {
        hasPauldron: isAssaultClass,
        sideSign: -1
      });
    }
  }

  /**
   * Queue 8/8: Volumetric articulated right throwing arm rooted at shoulder `[0, 0, 0]`
   * matching 6B45 pauldron, 8-seg jacket sleeve, elbow pad, charcoal tactical glove & F-1 grenade.
   */
  addThrowerRightArm3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const isAssaultClass = (opts.soldierClass || 'assault') === 'assault';
    this._addVolumetricTacticalArm3D(
      [0.0, 0.0, 0.0],
      [0.054 * s, 0.010 * s, 0.014 * s],
      [0.118 * s, 0.045 * s, 0.004 * s],
      s,
      p,
      { hasPauldron: isAssaultClass, sideSign: 1 }
    );
    if (opts.holdingGrenade) {
      // Ribbed dark-olive cast-iron F-1 fragmentation grenade + UZRGM fuze neck & spoon
      this.addSmoothEllipsoid(0.128 * s, 0.056 * s, 0.004 * s, 0.0125 * s, 0.0165 * s, 0.0125 * s, [0.18, 0.23, 0.14], {
        rings: 4,
        segs: 8,
        spec: 0.26,
        heat: 0.50
      });
      this.addCylinder(0.128 * s, 0.076 * s, 0.004 * s, 0.0050 * s, 0.0060 * s, 0.010 * s, 'y', 6, [0.42, 0.44, 0.42], { spec: 0.56 });
    }
  }

  /**
   * Lean adult-proportioned low-poly thigh segment rooted at hip `[0, 0, 0]`, terminating at knee `[0.010*s, -0.137*s, 0]`.
   * 8 tris per thigh (4-sided tapered limb, zero excess caps).
   */
  addSoldierThigh3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    this.addEllipticalFrustum(
      0.010 * s, -COMPACT_SOLDIER_METRICS.thighLen * s, 0.0, 0.0185 * s, 0.0185 * s,
      0.0, 0.0, 0.0, 0.0245 * s, 0.0230 * s,
      0, 4, p.pants, { noCaps: true, spec: 0.03, heat: 0.64 }
    );
  }

  /**
   * Lean adult-proportioned low-poly shin + low-profile kneepad + grounded dark combat boot rooted at knee `[0, 0, 0]`.
   * Boot sole bottom lies strictly at `y = -0.141 * scale` so `hipY (0.278) - 0.137 - 0.141 === 0.000`!
   * 26 tris per lower leg (8 shin + 8 kneepad + 10 boot).
   */
  addSoldierShinBoot3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    this.addBox(0.011 * s, -0.004 * s, 0.0, 0.012 * s, 0.028 * s, 0.023 * s, p.knee, {
      rotZ: -0.10, taperTopX: 0.72, taperBotX: 0.74, noBottom: true, noTop: true, spec: 0.08
    });
    this.addEllipticalFrustum(
      -0.004 * s, -0.115 * s, 0.0, 0.0145 * s, 0.0145 * s,
      0.0, 0.0, 0.0, 0.0190 * s, 0.0180 * s,
      0, 4, p.pants, { noCaps: true, spec: 0.03, heat: 0.60 }
    );
    this.addCombatBoot3D(-0.004 * s, -COMPACT_SOLDIER_METRICS.shinLen * s, 0.0, 0, s, p.boot, p.sole);
  }

  /**
   * Lean adult-proportioned single-piece tactical leg compatibility wrapper rooted at hip `[x, y, z]`.
   * Sole bottom lies strictly at `y - hipY * scale` (world groundY = 0.0!).
   */
  addSoldierLeg3D(x, y, z, yaw, pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const L = (lx, ly, lz) => [x + (lx * c + lz * sn) * s, y + ly * s, z + (-lx * sn + lz * c) * s];
    const thL = COMPACT_SOLDIER_METRICS.thighLen;
    const hipL = COMPACT_SOLDIER_METRICS.hipY;
    const pHip = L(0, 0, 0);
    const pKnee = L(0.011, -thL, 0);
    const pAnk = L(-0.004, -(hipL - 0.026), 0);
    this.addEllipticalFrustum(pKnee[0], pKnee[1], pKnee[2], 0.0185 * s, 0.0185 * s, pHip[0], pHip[1], pHip[2], 0.0245 * s, 0.0230 * s, yaw, 4, p.pants, { noCaps: true, spec: 0.03, heat: 0.64 });
    this.addBox(...L(0.022, -thL, 0), 0.012 * s, 0.028 * s, 0.023 * s, p.knee, { rotY: yaw, rotZ: -0.10, noBottom: true, noTop: true, spec: 0.08 });
    this.addEllipticalFrustum(pAnk[0], pAnk[1], pAnk[2], 0.0145 * s, 0.0145 * s, pKnee[0], pKnee[1], pKnee[2], 0.0190 * s, 0.0180 * s, yaw, 4, p.pants, { noCaps: true, spec: 0.03, heat: 0.60 });
    const bPos = L(-0.004, -hipL, 0.0);
    this.addCombatBoot3D(bPos[0], bPos[1], bPos[2], yaw, s, p.boot, p.sole);
  }

  /**
   * Queue 8/8: Detailed blued-steel AK-74M (standard vs assault tactical kit w/ collimator & foregrip),
   * reference 7.62mm PKM machine gun (long barrel, gas tube, bipod, skeletonized buttstock, green 100-rd box & brass belt),
   * and shoulder-mounted / diagonally slung RPG-7 with PG-7V HEAT warhead.
   */
  addCompactWeapon3D(kind, bx, by, bz, yaw, scale, p, pitch = 0.0, opts = {}) {
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const L = (lx, ly, lz) => {
      const px = lx * cp - ly * sp;
      const py = lx * sp + ly * cp;
      return [bx + (px * c + lz * sn) * scale, by + py * scale, bz + (-px * sn + lz * c) * scale];
    };
    if (kind === 'none') return;
    if (kind === 'detector') {
      this.addBox(...L(0.08, -0.04, 0.0), 0.16 * scale, 0.011 * scale, 0.011 * scale, p.gunMetal, { rotY: yaw, rotZ: -0.45, noBottom: true, spec: 0.42 });
      this.addCylinder(...L(0.16, -0.10, 0.0), 0.042 * scale, 0.042 * scale, 0.010 * scale, 'y', 8, [0.32, 0.27, 0.13], { spec: 0.24 });
      return;
    }

    if (kind === 'rpg_aimed' || kind === 'rpg_empty' || kind === 'atgm') {
      // Shoulder-mounted RPG-7 launcher tube with birch thermal sleeve, flared rear venturi bell, PGO-7 sight, dual grips & PG-7V warhead
      const tubeCol = p.gunMetal;
      const heatWrap = [0.38, 0.22, 0.11];
      const bandCol = [0.10, 0.11, 0.13];
      const bellCol = [0.26, 0.28, 0.31];
      const warheadCol = [0.21, 0.29, 0.15];
      const fuseCol = [0.46, 0.49, 0.52];
      const tyOff = 0.052;
      const tzOff = 0.018;
      this.addCylinder(...L(0.00, tyOff, tzOff), 0.0160 * scale, 0.0160 * scale, 0.38 * scale, 'x', 8, tubeCol, { rotY: yaw, spec: 0.44, heat: 0.48 });
      this.addCylinder(...L(-0.02, tyOff, tzOff), 0.0200 * scale, 0.0200 * scale, 0.142 * scale, 'x', 8, heatWrap, { rotY: yaw, spec: 0.16 });
      this.addCylinder(...L( 0.052, tyOff, tzOff), 0.0215 * scale, 0.0215 * scale, 0.012 * scale, 'x', 8, bandCol, { rotY: yaw, noCaps: true, spec: 0.48 });
      this.addCylinder(...L(-0.092, tyOff, tzOff), 0.0215 * scale, 0.0215 * scale, 0.012 * scale, 'x', 8, bandCol, { rotY: yaw, noCaps: true, spec: 0.48 });
      this.addCylinder(...L(-0.222, tyOff, tzOff), 0.0160 * scale, 0.0325 * scale, 0.086 * scale, 'x', 8, bellCol, { rotY: yaw, spec: 0.52, heat: 0.62 });
      // Front iron sight + PGO-7V optical sight + front firing grip & rear support grip
      this.addBox(...L(0.155, tyOff + 0.022, tzOff), 0.012 * scale, 0.018 * scale, 0.008 * scale, bandCol, { rotY: yaw, spec: 0.44 });
      this.addBeveledBox(...L(0.048, tyOff + 0.018, tzOff - 0.019), 0.038 * scale, 0.022 * scale, 0.016 * scale, [0.14, 0.16, 0.16], 0.003 * scale, { rotY: yaw, spec: 0.46 });
      this.addBox(...L(0.092, tyOff - 0.026, tzOff), 0.017 * scale, 0.036 * scale, 0.012 * scale, bandCol, { rotY: yaw, rotZ: -0.18, spec: 0.28 });
      this.addBox(...L(0.016, tyOff - 0.028, tzOff - 0.003), 0.016 * scale, 0.034 * scale, 0.012 * scale, bandCol, { rotY: yaw, rotZ: -0.10, spec: 0.28 });
      if (kind !== 'rpg_empty') {
        this.addCylinder(...L(0.218, tyOff, tzOff), 0.030 * scale, 0.015 * scale, 0.056 * scale, 'x', 8, warheadCol, { rotY: yaw, spec: 0.28 });
        this.addCylinder(...L(0.282, tyOff, tzOff), 0.0135 * scale, 0.030 * scale, 0.074 * scale, 'x', 8, warheadCol, { rotY: yaw, spec: 0.32 });
        this.addCylinder(...L(0.344, tyOff, tzOff), 0.004 * scale, 0.0135 * scale, 0.050 * scale, 'x', 8, fuseCol, { rotY: yaw, spec: 0.58 });
      }
      return;
    }

    if (kind === 'lmg') {
      // ── Reference 7.62mm PKM Machine Gun (#1 Gunner in ПК-1..2) ──
      // 1. Skeletonized frame buttstock ("приклад ПКМ с вырезом") welded into right shoulder
      this.addBox(...L(-0.028, -0.003, 0.0), 0.056 * scale, 0.009 * scale, 0.013 * scale, p.pkmWood, {
        rotY: yaw, rotZ: pitch - 0.08, spec: 0.20
      });
      this.addBox(...L(-0.028, -0.020, 0.0), 0.058 * scale, 0.009 * scale, 0.013 * scale, p.pkmWood, {
        rotY: yaw, rotZ: pitch + 0.14, spec: 0.20
      });
      this.addBox(...L(-0.054, -0.012, 0.0), 0.010 * scale, 0.032 * scale, 0.015 * scale, p.gunMetal, {
        rotY: yaw, rotZ: pitch, spec: 0.36
      }); // steel shoulder buttplate
      // 2. Stamped steel receiver + feed tray cover + pistol grip
      this.addBeveledBox(...L(0.044, -0.001, 0.0), 0.104 * scale, 0.024 * scale, 0.019 * scale, p.gunMetal, 0.0025 * scale, {
        rotY: yaw, rotZ: pitch, topCol: p.gunSteel, spec: 0.44, heat: 0.48
      });
      this.addBox(...L(0.028, -0.024, 0.0), 0.016 * scale, 0.030 * scale, 0.012 * scale, p.pkmWood, {
        rotY: yaw, rotZ: pitch - 0.24, spec: 0.18
      });
      // Carry handle above barrel root
      this.addBox(...L(0.098, 0.016, 0.004), 0.026 * scale, 0.012 * scale, 0.008 * scale, p.pkmWood, {
        rotY: yaw, rotZ: pitch, spec: 0.22
      });
      // 3. Long heavy fluted 7.62mm barrel + slotted PKM flash hider + front sight tower + under-barrel gas cylinder
      this.addCylinder(...L(0.172, 0.005, 0.0), 0.0062 * scale, 0.0056 * scale, 0.156 * scale, 'x', 6, p.gunSteel, {
        rotY: yaw, rotZ: pitch, spec: 0.52, heat: 0.62
      });
      this.addCylinder(...L(0.258, 0.005, 0.0), 0.0074 * scale, 0.0066 * scale, 0.026 * scale, 'x', 6, p.gunMetal, {
        rotY: yaw, rotZ: pitch, spec: 0.48
      }); // slotted PKM flash hider
      this.addBox(...L(0.236, 0.016, 0.0), 0.008 * scale, 0.016 * scale, 0.006 * scale, p.gunMetal, {
        rotY: yaw, rotZ: pitch, spec: 0.44
      }); // front sight tower
      this.addCylinder(...L(0.148, -0.007, 0.0), 0.0052 * scale, 0.0050 * scale, 0.106 * scale, 'x', 6, p.gunMetal, {
        rotY: yaw, rotZ: pitch, spec: 0.42
      }); // under-barrel gas tube
      // 4. Combat bipod legs ("сошки ПКМ") mounted forward on gas tube
      for (const bSide of [-1, 1]) {
        this.addBox(...L(0.206, -0.026, bSide * 0.012), 0.008 * scale, 0.048 * scale, 0.006 * scale, p.gunSteel, {
          rotY: yaw, rotZ: pitch - 0.28, rotX: bSide * 0.26, spec: 0.48
        });
      }
      // 5. Unmistakable olive-green 100-round stamped metal PKM ammo box ("короб на 100 патронов") + brass 7.62 belt feed!
      this.addBeveledBox(...L(0.056, -0.033, 0.004), 0.054 * scale, 0.046 * scale, 0.044 * scale, p.pkmBox, 0.004 * scale, {
        rotY: yaw, rotZ: pitch, topCol: shadeCol(p.pkmBox, 1.10), sideBotCol: shadeCol(p.pkmBox, 0.72), spec: 0.24
      });
      // Short curved 7.62x54R ammo belt with brass cartridge glint feeding from right side of box into receiver
      this.addBox(...L(0.058, -0.013, 0.024), 0.024 * scale, 0.024 * scale, 0.008 * scale, p.brassBelt, {
        rotY: yaw, rotZ: pitch, rotX: -0.36, spec: 0.58, heat: 0.36
      });
      this.addBox(...L(0.058, -0.003, 0.016), 0.022 * scale, 0.007 * scale, 0.016 * scale, p.brassBelt, {
        rotY: yaw, rotZ: pitch, spec: 0.58, heat: 0.36
      });
      return;
    }

    // ── AK-74M Assault Rifle (`tacticalKit = true` for ШТ-1..3 vs classic motorized `tacticalKit = false` for ПК-1..2) ──
    const isTacticalAk = Boolean(opts.tacticalKit || kind === 'ak_tactical');
    // 1. Polymer AK-74M buttstock seated into right shoulder pocket
    this.addBox(...L(-0.026, -0.005, 0.0), 0.054 * scale, 0.022 * scale, 0.014 * scale, p.gunPoly, {
      rotY: yaw, rotZ: pitch + 0.06, taperBotX: 0.80, spec: 0.12
    });
    // 2. Stamped blued-steel receiver + ribbed dust cover + pistol grip
    this.addBeveledBox(...L(0.042, 0.000, 0.0), 0.088 * scale, 0.020 * scale, 0.016 * scale, p.gunMetal, 0.002 * scale, {
      rotY: yaw, rotZ: pitch, topCol: p.gunSteel, spec: 0.44, heat: 0.46
    });
    this.addBox(...L(0.028, -0.022, 0.0), 0.015 * scale, 0.028 * scale, 0.012 * scale, p.gunPoly, {
      rotY: yaw, rotZ: pitch - 0.26, spec: 0.12
    });
    // 3. Handguard ("цевьё") + upper gas tube
    this.addBeveledBox(...L(0.108, -0.002, 0.0), 0.052 * scale, 0.018 * scale, 0.0165 * scale, isTacticalAk ? p.gunMetal : p.gunPoly, 0.002 * scale, {
      rotY: yaw, rotZ: pitch, spec: isTacticalAk ? 0.34 : 0.14
    });
    this.addCylinder(...L(0.112, 0.009, 0.0), 0.0046 * scale, 0.0044 * scale, 0.062 * scale, 'x', 6, p.gunSteel, {
      rotY: yaw, rotZ: pitch, spec: 0.46
    }); // gas tube above barrel
    // 4. Barrel + front sight post + iconic AK-74 DTK-2 muzzle brake
    this.addCylinder(...L(0.168, 0.001, 0.0), 0.0046 * scale, 0.0044 * scale, 0.074 * scale, 'x', 6, p.gunSteel, {
      rotY: yaw, rotZ: pitch, spec: 0.52, heat: 0.58
    });
    this.addBox(...L(0.192, 0.011, 0.0), 0.007 * scale, 0.014 * scale, 0.005 * scale, p.gunMetal, {
      rotY: yaw, rotZ: pitch, spec: 0.44
    }); // front sight tower
    this.addCylinder(...L(0.214, 0.001, 0.0), 0.0066 * scale, 0.0064 * scale, 0.024 * scale, 'x', 6, p.gunMetal, {
      rotY: yaw, rotZ: pitch, spec: 0.48
    }); // DTK muzzle brake
    // 5. Curved dark-plum / black 30-round 5.45x39 magazine
    this.addBox(...L(0.068, -0.025, 0.0), 0.018 * scale, 0.030 * scale, 0.0125 * scale, p.plumMag, {
      rotY: yaw, rotZ: pitch + 0.18, spec: 0.16
    });
    this.addBox(...L(0.077, -0.044, 0.0), 0.017 * scale, 0.024 * scale, 0.0120 * scale, shadeCol(p.plumMag, 0.88), {
      rotY: yaw, rotZ: pitch + 0.42, spec: 0.16
    });

    if (isTacticalAk) {
      // Tactical assault kit (ШТ-1..3): top rail + collimator optic sight w/ dark lens glint + vertical foregrip
      this.addBeveledBox(...L(0.046, 0.017, 0.0), 0.028 * scale, 0.016 * scale, 0.015 * scale, p.shroud, 0.002 * scale, {
        rotY: yaw, rotZ: pitch, spec: 0.34
      });
      this.addBox(...L(0.061, 0.018, 0.0), 0.003 * scale, 0.011 * scale, 0.011 * scale, [0.05, 0.12, 0.14], {
        rotY: yaw, rotZ: pitch, spec: 0.65
      }); // collimator lens glint
      this.addBox(...L(0.116, -0.021, 0.0), 0.013 * scale, 0.026 * scale, 0.012 * scale, p.gunPoly, {
        rotY: yaw, rotZ: pitch - 0.08, spec: 0.14
      }); // vertical tactical foregrip held by left gloved hand!
    }
  }

  /**
   * Articulated low-poly pelvis + battle belt root (`y = 0` at boot sole plane; pelvis sits at `y = 0.278 * scale`).
   * 16 tris total.
   */
  addSoldierPelvis3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const hipY = COMPACT_SOLDIER_METRICS.hipY;
    this.addBox(0, (hipY + 0.011) * s, 0, 0.068 * s, 0.044 * s, 0.094 * s, p.pants, {
      taperTopX: 0.92, taperTopZ: 0.94, topCol: p.belt, sideCol: p.belt, sideBotCol: p.pants, noBottom: true, spec: 0.04, heat: 0.68
    });
    this.addBox(-0.036 * s, (hipY + 0.018) * s, 0, 0.014 * s, 0.026 * s, 0.044 * s, p.pouch, {
      noTop: true, noBottom: true, spec: 0.05
    });
  }

  /**
   * Stage 5.15 Node 2.1 + Step 4a: Smooth 12-segment rounded ~1:7.53 soldier head/neck capsule + streamlined 12-segment
   * low-profile Ops-Core / 6B47 ballistic helmet dome with analytical smooth normals (0 balloon/bobblehead silhouette!).
   * Cached once inside static VBOs — 0 extra draw calls, 0 new shaders/textures, 0 runtime CPU cost.
   */
  addSmoothSoldierHead3D(cx, shYWorld, cz, yaw, scale, p, opts = {}) {
    const s = scale ?? 1.0;
    const cY = Math.cos(yaw || 0);
    const sY = Math.sin(yaw || 0);
    const xformPos = (lx, ly, lz) => [
      cx + (lx * cY + lz * sY) * s,
      shYWorld + ly * s,
      cz + (-lx * sY + lz * cY) * s
    ];
    const xformNorm = (nx, ny, nz) => {
      const wx = nx * cY + nz * sY;
      const wz = -nx * sY + nz * cY;
      const l = Math.hypot(wx, ny, wz) || 1;
      return [wx / l, ny / l, wz / l];
    };

    const headCol = opts.headCol || p.balaclava || [0.072, 0.080, 0.076];
    const helmCol = opts.helmetCol || p.helmet || [0.168, 0.198, 0.136];
    const goggleCol = opts.goggleCol || p.goggle || [0.036, 0.050, 0.062];
    const goggleFrameCol = p.goggleFrame || [0.058, 0.062, 0.068];
    const shroudCol = p.shroud || [0.060, 0.066, 0.072];
    const headsetCol = opts.headsetCol || p.headset || [0.078, 0.084, 0.082];
    const gogglesOnBrow = Boolean(opts.gogglesOnBrow);

    // 0. Enclosed charcoal-olive balaclava neck gaiter seating deep into 6B45 collar w/ 0.56 under-chin AO
    const neckBot = xformPos(0.004, -0.008, 0.0);
    const neckTop = xformPos(0.006, 0.014, 0.0);
    this.addEllipticalFrustum(
      neckBot[0], neckBot[1], neckBot[2], 0.0175 * s, 0.0170 * s,
      neckTop[0], neckTop[1], neckTop[2], 0.0155 * s, 0.0150 * s,
      yaw || 0, 8, shadeCol(headCol, 0.58), { noCaps: true, spec: 0.03, heat: 0.78 }
    );

    // 1. Rounded 12-segment balaclava head w/ nose-bridge/cheekbone contour & under-brow/chin vertex AO (4 latitude bands)
    const H_SEGS = SOLDIER_HEAD_GEO_META.headSegs; // 12
    const H_RINGS = SOLDIER_HEAD_GEO_META.headRings; // 4
    const hCx = 0.008;
    const hCy = 0.0235;
    const hRx = 0.0196;
    const hRy = 0.0238;
    const hRz = 0.0180;
    const phiH0 = 0.26 * Math.PI;
    const phiH1 = 0.94 * Math.PI;
    const evalHead = (ri, si) => {
      const phi = phiH0 + ((phiH1 - phiH0) * ri) / H_RINGS;
      const th = (si / H_SEGS) * Math.PI * 2;
      const sp = Math.sin(phi);
      const cp = Math.cos(phi);
      const ct = Math.cos(th);
      const st = Math.sin(th);
      const neckTaper = cp < -0.28 ? (1.0 - ((-0.28 - cp) * 0.22)) : 1.0;
      const noseBridge = (ct > 0.70 && cp > -0.25 && cp < 0.35) ? (ct - 0.70) * 0.0065 : 0.0;
      const lx = hCx + sp * ct * hRx * neckTaper + noseBridge;
      const ly = hCy + cp * hRy;
      const lz = sp * st * hRz * neckTaper;
      const pos = xformPos(lx, ly, lz);
      const nrm = xformNorm((sp * ct) / hRx, cp / hRy, (sp * st) / hRz);
      const aoChinRim = (ri === 0 || ri === H_RINGS) ? 0.58 : (0.86 + 0.16 * cp);
      const col = shadeCol(headCol, aoChinRim);
      return { p: pos, n: nrm, c: col };
    };
    for (let r = 0; r < H_RINGS; r++) {
      for (let sg = 0; sg < H_SEGS; sg++) {
        const sgNext = (sg + 1) % H_SEGS;
        const v00 = evalHead(r, sg);
        const v10 = evalHead(r, sgNext);
        const v01 = evalHead(r + 1, sg);
        const v11 = evalHead(r + 1, sgNext);
        this.pushVertex(v00.p[0], v00.p[1], v00.p[2], v00.n[0], v00.n[1], v00.n[2], v00.c, 0.035, 0.84);
        this.pushVertex(v01.p[0], v01.p[1], v01.p[2], v01.n[0], v01.n[1], v01.n[2], v01.c, 0.035, 0.84);
        this.pushVertex(v11.p[0], v11.p[1], v11.p[2], v11.n[0], v11.n[1], v11.n[2], v11.c, 0.035, 0.84);

        this.pushVertex(v00.p[0], v00.p[1], v00.p[2], v00.n[0], v00.n[1], v00.n[2], v00.c, 0.035, 0.84);
        this.pushVertex(v11.p[0], v11.p[1], v11.p[2], v11.n[0], v11.n[1], v11.n[2], v11.c, 0.035, 0.84);
        this.pushVertex(v10.p[0], v10.p[1], v10.p[2], v10.n[0], v10.n[1], v10.n[2], v10.c, 0.035, 0.84);
      }
    }

    // 2. Ballistic Goggles OR Lowered FPV Video Goggles (opts.fpvGoggles)
    if (opts.fpvGoggles) {
      const fgPos = xformPos(hCx + 0.0245, 0.0330, 0.0);
      this.addBeveledBox(fgPos[0], fgPos[1], fgPos[2], 0.019 * s, 0.0165 * s, 0.038 * s, [0.052, 0.056, 0.064], 0.0025 * s, {
        rotY: yaw || 0,
        spec: 0.24,
        heat: 0.58
      });
      for (const [sideL, lCol] of [[-1, [0.15, 0.40, 0.42]], [1, [0.46, 0.34, 0.14]]]) {
        const lp = xformPos(hCx + 0.0342, 0.0330, sideL * 0.0095);
        this.addBox(lp[0], lp[1], lp[2], 0.0026 * s, 0.0085 * s, 0.0125 * s, lCol, {
          rotY: yaw || 0,
          spec: 0.52,
          heat: 0.66
        });
      }
      // Compact diversity patch & omni stub antenna strictly below 6B47 helmet crown (y <= 0.071)
      const patchP = xformPos(hCx + 0.029, 0.044, -0.012);
      this.addBox(patchP[0], patchP[1], patchP[2], 0.006 * s, 0.008 * s, 0.008 * s, [0.22, 0.24, 0.27], { rotY: yaw || 0, spec: 0.32 });
      const stubA = xformPos(hCx + 0.028, 0.041, 0.013);
      const stubB = xformPos(hCx + 0.029, 0.066, 0.014);
      this.addSmoothCapsule(stubA, stubB, 0.0018 * s, 0.0014 * s, 4, shroudCol, { spec: 0.34 });
    } else if (!opts.skipGoggles) {
      const gSegs = 4;
      const gAngMax = 0.64;
      const gBotY = gogglesOnBrow ? 0.0445 : 0.0270;
      const gTopY = gogglesOnBrow ? 0.0545 : 0.0380;
      const gRx = gogglesOnBrow ? 0.0282 : 0.0218;
      const gRz = gogglesOnBrow ? 0.0258 : 0.0200;
      const gCx = gogglesOnBrow ? 0.006 : hCx;
      for (let gi = 0; gi < gSegs; gi++) {
        const a0 = -gAngMax + (2 * gAngMax * gi) / gSegs;
        const a1 = -gAngMax + (2 * gAngMax * (gi + 1)) / gSegs;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const p00 = xformPos(gCx + c0 * gRx, gBotY, s0 * gRz);
        const p10 = xformPos(gCx + c1 * gRx, gBotY, s1 * gRz);
        const p11 = xformPos(gCx + c1 * gRx, gTopY, s1 * gRz);
        const p01 = xformPos(gCx + c0 * gRx, gTopY, s0 * gRz);
        const n0 = xformNorm(c0, 0.08, s0);
        const n1 = xformNorm(c1, 0.08, s1);
        this.pushVertex(p00[0], p00[1], p00[2], n0[0], n0[1], n0[2], goggleCol, 0.58, 0.20);
        this.pushVertex(p10[0], p10[1], p10[2], n1[0], n1[1], n1[2], goggleCol, 0.58, 0.20);
        this.pushVertex(p11[0], p11[1], p11[2], n1[0], n1[1], n1[2], goggleFrameCol, 0.18, 0.20);
        this.pushVertex(p00[0], p00[1], p00[2], n0[0], n0[1], n0[2], goggleCol, 0.58, 0.20);
        this.pushVertex(p11[0], p11[1], p11[2], n1[0], n1[1], n1[2], goggleFrameCol, 0.18, 0.20);
        this.pushVertex(p01[0], p01[1], p01[2], n0[0], n0[1], n0[2], goggleFrameCol, 0.18, 0.20);
      }
      if (gogglesOnBrow) {
        // Shaded balaclava eye-opening slit under helmet visor when goggles are raised onto brow
        const eyePos = xformPos(hCx + 0.0185, 0.0325, 0.0);
        this.addBox(eyePos[0], eyePos[1], eyePos[2], 0.004 * s, 0.0055 * s, 0.022 * s, shadeCol(headCol, 0.42), {
          rotY: yaw || 0,
          spec: 0.06,
          heat: 0.90
        });
      }
    }

    // 3. Authentic 12-segment 6B47 ballistic helmet dome in matte dark-olive cloth cover w/ visor lip, ear cutouts & 0.60 rim AO
    const M_SEGS = SOLDIER_HEAD_GEO_META.helmetSegs; // 12
    const M_RINGS = SOLDIER_HEAD_GEO_META.helmetRings; // 5
    const mCx = 0.006;
    const mCy = 0.049;
    const mRx = 0.0272;
    const mRy = 0.0252;
    const mRz = 0.0250;
    const maxPhiM = 0.60 * Math.PI;
    const evalHelm = (ri, si) => {
      const uR = ri / M_RINGS;
      const phi = uR * maxPhiM;
      const th = (si / M_SEGS) * Math.PI * 2;
      const sp = Math.sin(phi);
      const cp = Math.cos(phi);
      const ct = Math.cos(th);
      const st = Math.sin(th);
      const rimWeight = uR * uR;
      const earArch = (st * st) * 0.0034 * rimWeight;
      const visorLip = ct > 0.55 ? ((ct - 0.55) * 0.0032 * rimWeight) : 0.0;
      const napeDrop = (ct < 0 ? (-ct * 0.0042) : (-ct * 0.0012)) * rimWeight;
      const flare = 1.0 + 0.032 * rimWeight;
      const lx = mCx + sp * ct * mRx * flare + visorLip;
      const ly = mCy + cp * mRy + earArch - napeDrop;
      const lz = sp * st * mRz * flare;
      const pos = xformPos(lx, ly, lz);
      const nrm = xformNorm((sp * ct) / mRx, Math.max(0.08, cp / mRy), (sp * st) / mRz);
      const shade = ri === M_RINGS ? 0.60 : (1.12 - 0.24 * uR);
      return { p: pos, n: nrm, c: shadeCol(helmCol, shade) };
    };
    const crownPos = xformPos(mCx, mCy + mRy, 0);
    const crownNorm = xformNorm(0, 1, 0);
    const crownCol = shadeCol(helmCol, 1.14);
    for (let sg = 0; sg < M_SEGS; sg++) {
      const sgNext = (sg + 1) % M_SEGS;
      const v1a = evalHelm(1, sg);
      const v1b = evalHelm(1, sgNext);
      this.pushVertex(crownPos[0], crownPos[1], crownPos[2], crownNorm[0], crownNorm[1], crownNorm[2], crownCol, 0.07, 0.56);
      this.pushVertex(v1a.p[0], v1a.p[1], v1a.p[2], v1a.n[0], v1a.n[1], v1a.n[2], v1a.c, 0.07, 0.56);
      this.pushVertex(v1b.p[0], v1b.p[1], v1b.p[2], v1b.n[0], v1b.n[1], v1b.n[2], v1b.c, 0.07, 0.56);
    }
    for (let r = 1; r < M_RINGS; r++) {
      for (let sg = 0; sg < M_SEGS; sg++) {
        const sgNext = (sg + 1) % M_SEGS;
        const v00 = evalHelm(r, sg);
        const v10 = evalHelm(r, sgNext);
        const v01 = evalHelm(r + 1, sg);
        const v11 = evalHelm(r + 1, sgNext);
        this.pushVertex(v00.p[0], v00.p[1], v00.p[2], v00.n[0], v00.n[1], v00.n[2], v00.c, 0.07, 0.56);
        this.pushVertex(v01.p[0], v01.p[1], v01.p[2], v01.n[0], v01.n[1], v01.n[2], v01.c, 0.07, 0.56);
        this.pushVertex(v11.p[0], v11.p[1], v11.p[2], v11.n[0], v11.n[1], v11.n[2], v11.c, 0.07, 0.56);

        this.pushVertex(v00.p[0], v00.p[1], v00.p[2], v00.n[0], v00.n[1], v00.n[2], v00.c, 0.07, 0.56);
        this.pushVertex(v11.p[0], v11.p[1], v11.p[2], v11.n[0], v11.n[1], v11.n[2], v11.c, 0.07, 0.56);
        this.pushVertex(v10.p[0], v10.p[1], v10.p[2], v10.n[0], v10.n[1], v10.n[2], v10.c, 0.07, 0.56);
      }
    }

    // 3b. Front black 6B47 NVG shroud ("кронштейн ПНВ") + left/right accessory rails + rear goggle strap
    const nvgPos = xformPos(mCx + 0.0268, gogglesOnBrow ? 0.0565 : 0.0505, 0.0);
    this.addBox(nvgPos[0], nvgPos[1], nvgPos[2], 0.0055 * s, 0.0115 * s, 0.0115 * s, shroudCol, {
      rotY: yaw || 0,
      rotZ: -0.22,
      spec: 0.28
    });
    for (const rSide of [-1, 1]) {
      const railPos = xformPos(mCx + 0.002, 0.0485, rSide * 0.0252);
      this.addBox(railPos[0], railPos[1], railPos[2], 0.023 * s, 0.0055 * s, 0.004 * s, shroudCol, {
        rotY: yaw || 0,
        rotZ: -0.10,
        spec: 0.24
      });
    }
    const strapBack = xformPos(mCx - 0.0262, 0.0445, 0.0);
    this.addBox(strapBack[0], strapBack[1], strapBack[2], 0.004 * s, 0.0065 * s, 0.028 * s, goggleFrameCol, {
      rotY: yaw || 0,
      spec: 0.08
    });

    // 4. Active tactical headset earcups + microphone boom on left cheek
    if (!opts.skipHeadset) {
      for (const sideZ of [-0.0246, 0.0246]) {
        const ep = xformPos(0.006, 0.036, sideZ);
        this.addSmoothEllipsoid(ep[0], ep[1], ep[2], 0.0086 * s, 0.0106 * s, 0.0046 * s, headsetCol, {
          rings: 3,
          segs: 6,
          rotY: yaw || 0,
          spec: 0.12,
          heat: 0.42
        });
      }
      const micA = xformPos(0.008, 0.031, -0.023);
      const micB = xformPos(0.025, 0.018, -0.007);
      this.addSmoothCapsule(micA, micB, 0.0018 * s, 0.0022 * s, 4, shroudCol, { noCaps: true, spec: 0.28 });
    }
  }

  /**
   * Queue 8/8: Volumetric jacket torso + 6B45 plate carrier + fragmentation collar + 3 individual AK mag pouches
   * + side grenade/IFAK pouches + shoulder PTT radio + class-specific back gear (slung RPG-7 w/ PG-7V on Assault,
   * field radio w/ ~0.55m whip antenna or spare PKM ammo boxes on Line/MG Infantry) + baked vertex AO in crevices.
   */
  addSoldierTorso3D(pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const soldierClass = opts.soldierClass || (p.isDarkAssault || opts.assaultGear ? 'assault' : 'infantry');
    const isAssaultClass = soldierClass === 'assault';
    const shY = COMPACT_SOLDIER_METRICS.shRelY; // 0.198 above hipY -> 0.476 world standing
    const bodyHeat = 0.84;
    const weapon = opts.weapon || 'rifle';
    const isRpg = weapon === 'rpg_aimed' || weapon === 'rpg_empty' || weapon === 'atgm';
    const hasRole = Number.isInteger(opts.roleIdx) && opts.roleIdx >= 0 && !opts.skipRightArm && !isRpg && !opts.ballisticShield;
    const rSlot = hasRole ? (opts.roleIdx % 5) : -1;
    const bladeYaw = rSlot >= 0 ? SOLDIER_ROLE_BLADE_YAW[rSlot] : 0.0;
    const headYaw = rSlot >= 0 ? SOLDIER_ROLE_HEAD_YAW[rSlot] : (isRpg ? 0.06 : 0.0);
    const cB = Math.cos(bladeYaw), sB = Math.sin(bladeYaw);
    const B = (lx, ly, lz) => [(lx * cB + lz * sB) * s, ly * s, (-lx * sB + lz * cB) * s];

    const uniAo = shadeCol(p.uniform, 0.56);
    const plateAo = shadeCol(p.plate, 0.58);
    const pouchAo = shadeCol(p.pouch, 0.56);

    // 1. Anatomical 2-stage 10-seg elliptical V-taper VKPO/Gorka jacket torso (narrow waist -> broad ribcage -> sloping shoulders; ZERO rectangular cube!)
    const pWaist = B(0.002, 0.028, 0);
    const pChest = B(0.004, 0.136, 0);
    const pShould = B(0.003, 0.194, 0);
    this.addEllipticalFrustum(
      pWaist[0], pWaist[1], pWaist[2], 0.0365 * s, 0.0475 * s,
      pChest[0], pChest[1], pChest[2], 0.0425 * s, 0.0645 * s,
      bladeYaw, 10, p.uniform, { noCaps: true, botCol: uniAo, topCol: p.uniform, spec: 0.035, heat: bodyHeat * 0.78 }
    );
    this.addEllipticalFrustum(
      pChest[0], pChest[1], pChest[2], 0.0425 * s, 0.0645 * s,
      pShould[0], pShould[1], pShould[2], 0.0335 * s, 0.0545 * s,
      bladeYaw, 10, p.uniform, { noCaps: false, botCol: p.uniform, topCol: uniAo, spec: 0.035, heat: bodyHeat * 0.78 }
    );

    // 2. Shooter-cut chamfered 6B45 front & rear SAPI armor plates + snug waist cummerbund + shoulder straps + under-vest AO
    this.addBox(...B(0.038, 0.122, 0.0), 0.019 * s, 0.118 * s, 0.088 * s, p.plate, {
      rotY: bladeYaw,
      rotZ: -0.05,
      taperTopZ: 0.68,
      taperTopX: 0.80,
      taperBotZ: 0.88,
      topCol: shadeCol(p.plate, 1.10),
      sideCol: p.plate,
      sideBotCol: plateAo,
      botCol: plateAo,
      spec: 0.06,
      heat: bodyHeat * 0.70
    });
    this.addBox(...B(-0.034, 0.126, 0.0), 0.016 * s, 0.112 * s, COMPACT_SOLDIER_METRICS.plateCarrierWidth * s, p.plate, {
      rotY: bladeYaw,
      rotZ: -0.03,
      taperTopZ: 0.74,
      taperBotZ: 0.88,
      topCol: shadeCol(p.plate, 1.08),
      sideCol: p.plate,
      sideBotCol: plateAo,
      botCol: plateAo,
      spec: 0.06,
      heat: bodyHeat * 0.66
    });
    // Snug cummerbund wrap hugging the V-taper ribcage & padded shoulder straps bridging front/rear 6B45 plates
    for (const cSide of [-1, 1]) {
      this.addBox(...B(0.002, 0.088, cSide * 0.055), 0.062 * s, 0.042 * s, 0.011 * s, shadeCol(p.plate, 0.82), {
        rotY: bladeYaw,
        rotX: cSide * 0.14,
        sideBotCol: plateAo,
        spec: 0.055
      });
      this.addBox(...B(0.002, shY - 0.005, cSide * 0.034), 0.062 * s, 0.011 * s, 0.020 * s, shadeCol(p.plate, 1.06), {
        rotY: bladeYaw,
        spec: 0.06
      });
    }
    // 2b. Stand-up 3-piece 6B45 fragmentation collar ("противоосколочный воротник") w/ inner neck AO
    this.addBox(...B(-0.020, shY + 0.004, 0.0), 0.009 * s, 0.021 * s, 0.052 * s, p.plate, {
      rotY: bladeYaw,
      rotZ: 0.16,
      sideBotCol: plateAo,
      spec: 0.06
    });
    for (const colSide of [-1, 1]) {
      this.addBox(...B(0.004, shY + 0.003, colSide * 0.026), 0.042 * s, 0.019 * s, 0.008 * s, shadeCol(p.plate, 0.94), {
        rotY: bladeYaw,
        rotX: -colSide * 0.18,
        sideBotCol: plateAo,
        spec: 0.06
      });
    }

    // 3. Three individual sculpted front AK magazine pouches w/ flaps & dark 0.56 inter-pouch AO backing
    this.addBox(...B(0.046, 0.088, 0.0), 0.005 * s, 0.042 * s, 0.076 * s, pouchAo, {
      rotY: bladeYaw,
      rotZ: -0.05,
      spec: 0.04
    });
    for (const mz of [-0.025, 0.0, 0.025]) {
      this.addBox(...B(0.050, 0.088, mz), 0.015 * s, 0.043 * s, 0.021 * s, p.pouch, {
        rotY: bladeYaw,
        rotZ: -0.05,
        taperTopX: 0.86,
        topCol: shadeCol(p.pouch, 1.18),
        sideBotCol: pouchAo,
        botCol: pouchAo,
        spec: 0.055
      });
    }
    // Side cummerbund pouches: right fragmentation grenade pouch + left IFAK medical pouch
    this.addBox(...B(0.020, 0.088, 0.064), 0.020 * s, 0.030 * s, 0.014 * s, p.pouch, {
      rotY: bladeYaw,
      taperTopX: 0.86,
      sideBotCol: pouchAo,
      spec: 0.055
    });
    this.addBox(...B(0.010, 0.090, -0.065), 0.026 * s, 0.034 * s, 0.015 * s, shadeCol(p.pouch, 0.94), {
      rotY: bladeYaw,
      taperTopX: 0.86,
      sideBotCol: pouchAo,
      spec: 0.055
    });
    // Left-shoulder tactical radio + PTT ("тангента") + coiled cord stub
    this.addBeveledBox(...B(0.034, shY - 0.028, -0.036), 0.014 * s, 0.024 * s, 0.016 * s, p.shroud, 0.002 * s, {
      rotY: bladeYaw,
      spec: 0.22
    });
    this.addCylinder(...B(0.034, shY - 0.006, -0.040), 0.0018 * s, 0.0022 * s, 0.028 * s, 'y', 5, p.shroud, {
      rotY: bladeYaw,
      spec: 0.26
    });

    // 4. Class-specific back load: compact assault pack / radio pack w/ ~0.55m whip antenna / spare PKM boxes / slung RPG-7!
    const hasPack = Boolean(isAssaultClass || opts.assaultBackpack || opts.radioAntenna || opts.pkmAmmoPouches);
    const packDepth = isAssaultClass ? COMPACT_SOLDIER_METRICS.backpackDepthAssault : COMPACT_SOLDIER_METRICS.backpackDepthStd;
    const packHeight = isAssaultClass ? 0.090 : 0.082;
    const packWidth = isAssaultClass ? COMPACT_SOLDIER_METRICS.backpackWidthAssault : COMPACT_SOLDIER_METRICS.backpackWidthStd;
    const packX = isAssaultClass ? -0.048 : -0.046;
    if (hasPack) {
      this.addBeveledBox(...B(packX, 0.130, 0.0), packDepth * s, packHeight * s, packWidth * s, p.pack, 0.0035 * s, {
        rotY: bladeYaw,
        rotZ: -0.03,
        topCol: shadeCol(p.pack, 1.08),
        sideCol: p.pack,
        sideBotCol: shadeCol(p.pack, 0.72),
        spec: 0.05,
        heat: bodyHeat * 0.46
      });
      for (const side of [-1, 1]) {
        this.addBox(...B(packX - packDepth * 0.50, 0.129, side * packWidth * 0.29), 0.004 * s, packHeight * s, 0.006 * s, p.belt, {
          rotY: bladeYaw,
          rotZ: -0.03,
          spec: 0.04
        });
      }
    }

    if (opts.radioAntenna) {
      // Squad Leader (ПК-1..2): military field radio transceiver housing + spring base + tactical whip antenna tucked cleanly <= 97% of 6B47 crown!
      this.addBeveledBox(...B(packX - 0.004, 0.148, -0.014), 0.014 * s, 0.048 * s, 0.034 * s, [0.10, 0.12, 0.10], 0.002 * s, {
        rotY: bladeYaw,
        spec: 0.20
      });
      this.addCylinder(...B(packX - 0.006, 0.180, -0.022), 0.0048 * s, 0.0054 * s, 0.018 * s, 'y', 6, p.shroud, {
        rotY: bladeYaw,
        spec: 0.34
      }); // antenna spring mount
      const antBase = B(packX - 0.007, 0.188, -0.022);
      const antTip = B(packX - 0.016, 0.264, -0.028); // Rises cleanly past shoulder up to helmet-crown rim without spiking bounding box!
      this.addSmoothCapsule(antBase, antTip, 0.0026 * s, 0.0014 * s, 5, [0.22, 0.25, 0.24], {
        spec: 0.42,
        heat: 0.18
      });
    }

    if (opts.pkmAmmoPouches) {
      // Assistant MG #2 (ПК-1..2): two spare olive-green 100-rd PKM metal ammo boxes strapped to pack flanks
      for (const side of [-1, 1]) {
        this.addBeveledBox(...B(-0.040, 0.088, side * 0.038), 0.024 * s, 0.040 * s, 0.022 * s, p.pkmBox, 0.003 * s, {
          rotY: bladeYaw,
          sideBotCol: shadeCol(p.pkmBox, 0.70),
          spec: 0.22
        });
      }
    }

    if ((opts.slungRpg7 || weapon === 'rpg') && !isRpg) {
      // Assault AT Trooper (ШТ-1..3): detailed diagonally slung RPG-7 across back w/ muted bakelite wrap,
      // flared steel rear venturi bell & matte 4BO olive PG-7V HEAT warhead emerging cleanly past outer shoulder (strictly <= 6B47 crown!)
      const tubeCol = p.gunMetal;
      const heatWrap = [0.195, 0.118, 0.070];
      const bellCol = [0.20, 0.22, 0.25];
      const warheadCol = [0.148, 0.188, 0.108];
      const fuseCol = [0.32, 0.35, 0.38];
      const rpgCenter = B(-0.048, 0.140, 0.014);
      const rpgProf = [
        [-0.132 * s, 0.019 * s, bellCol],
        [-0.094 * s, 0.0115 * s, bellCol],
        [-0.080 * s, 0.0150 * s, heatWrap],
        [ 0.006 * s, 0.0150 * s, heatWrap],
        [ 0.018 * s, 0.0120 * s, tubeCol],
        [ 0.046 * s, 0.0120 * s, tubeCol],
        [ 0.078 * s, 0.0235 * s, warheadCol],
        [ 0.118 * s, 0.0100 * s, warheadCol],
        [ 0.142 * s, 0.0030 * s, fuseCol]
      ];
      this.addLathe(rpgCenter[0], rpgCenter[1], rpgCenter[2], rpgProf, 'y', 7, tubeCol, {
        rotX: 0.60,
        rotZ: 0.08,
        rotY: bladeYaw,
        spec: 0.32,
        heat: 0.34
      });
      // Canvas RPG-7 spare rocket carry pouch tucked beside pack
      this.addBox(...B(-0.043, 0.112, -0.022), 0.015 * s, 0.074 * s, 0.022 * s, shadeCol(p.pack, 0.88), {
        rotY: bladeYaw,
        rotX: 0.18,
        taperTopX: 0.86,
        sideBotCol: shadeCol(p.pack, 0.64),
        spec: 0.05
      });
    }

    if (opts.slungCarbine) {
      // Compact diagonally slung AKS-74U / AK-74M carbine across backplate for mortar/UAV/EW weapon crews
      const carbCenter = B(-0.048, 0.128, -0.004);
      this.addBox(carbCenter[0], carbCenter[1], carbCenter[2], 0.014 * s, 0.135 * s, 0.026 * s, p.gunPoly, {
        rotX: opts.slungCarbineFlip ? -0.52 : 0.52,
        rotZ: 0.12,
        rotY: bladeYaw,
        spec: 0.24
      });
      const bblP = B(-0.055, 0.195, opts.slungCarbineFlip ? -0.048 : 0.048);
      this.addCylinder(bblP[0], bblP[1], bblP[2], 0.0042 * s, 0.0048 * s, 0.095 * s, 'y', 6, p.gunSteel, {
        rotX: opts.slungCarbineFlip ? -0.52 : 0.52,
        rotZ: 0.12,
        rotY: bladeYaw,
        spec: 0.42
      });
    }

    // Subtle muted shoulder IFF patch flush on upper sleeve/pauldron
    const iffZ = isAssaultClass ? 0.088 : 0.074;
    this.addQuad(
      B(-0.012, shY - 0.032, iffZ),
      B( 0.012, shY - 0.032, iffZ),
      B( 0.012, shY - 0.014, iffZ),
      B(-0.012, shY - 0.014, iffZ),
      p.iff, 0.06, 0.20
    );

    // 5. Smooth 12-segment enclosed balaclava head + per-role sector gaze yaw + 6B47 helmet w/ NVG shroud, rails & goggles
    this.addSmoothSoldierHead3D(0.0, shY * s, 0.0, headYaw, s, p, {
      gogglesOnBrow: Boolean(opts.gogglesOnBrow),
      fpvGoggles: Boolean(opts.fpvGoggles)
    });
  }

  /**
   * Articulated lean low-poly two-segment arm rooted at shoulder `[0, 0, 0]`.
   * Elbows tucked tightly against ribcage (`|z| <= 0.082`); weapon held firmly into shoulder!
   * ~24 tris per bare arm (4-sided tapered segments + dark tactical glove).
   */
  addSoldierArm3D(side, pal, opts = {}) {
    const s = opts.scale ?? 1.0;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const isRight = side === 'right';
    const weapon = opts.weapon || 'rifle';
    const hasShield = Boolean(opts.ballisticShield && !isRight);

    // Compact deltoid shoulder pad (8 tris)
    this.addBox(0, 0, 0, 0.028 * s, 0.028 * s, 0.025 * s, p.uniform, {
      taperTopX: 0.78, taperTopZ: 0.78, noBottom: true, noTop: true, spec: 0.03, heat: 0.74
    });

    if (isRight) {
      this.addEllipticalFrustum(
        0.006 * s, -0.078 * s, 0.006 * s, 0.0132 * s, 0.0132 * s,
        0.0, -0.004 * s, 0.0, 0.0165 * s, 0.0155 * s,
        0, 4, p.uniform, { noCaps: true, spec: 0.03, heat: 0.72 }
      );
      this.addEllipticalFrustum(
        0.068 * s, -0.046 * s, -0.024 * s, 0.0105 * s, 0.0105 * s,
        0.006 * s, -0.078 * s, 0.006 * s, 0.0132 * s, 0.0132 * s,
        0, 4, p.uniform, { noCaps: true, spec: 0.03, heat: 0.72 }
      );
      this.addBox(0.070 * s, -0.044 * s, -0.025 * s, 0.017 * s, 0.016 * s, 0.014 * s, p.glove, {
        noTop: true, noBottom: true, spec: 0.06
      });
      if (weapon !== 'none') {
        this.addCompactWeapon3D(weapon, 0.032 * s, -0.022 * s, -0.026 * s, 0, s, p);
      }
    } else if (hasShield) {
      this.addEllipticalFrustum(
        0.012 * s, -0.074 * s, -0.005 * s, 0.0132 * s, 0.0132 * s,
        0.0, -0.004 * s, 0.0, 0.0165 * s, 0.0155 * s,
        0, 4, p.uniform, { noCaps: true, spec: 0.03, heat: 0.72 }
      );
      this.addEllipticalFrustum(
        0.076 * s, -0.046 * s, 0.028 * s, 0.0105 * s, 0.0105 * s,
        0.012 * s, -0.074 * s, -0.005 * s, 0.0132 * s, 0.0132 * s,
        0, 4, p.uniform, { noCaps: true, spec: 0.03, heat: 0.72 }
      );
      const shieldSteel = [0.076, 0.082, 0.090];
      const shieldFrame = [0.118, 0.125, 0.136];
      const shieldGlass = [0.048, 0.094, 0.114];
      const sx = 0.100 * s;
      const sy = -0.106 * s;
      const sz = 0.052 * s;
      this.addBox(sx, sy, sz, 0.026 * s, 0.365 * s, 0.235 * s, shieldSteel, { taperTopZ: 0.90, spec: 0.32, heat: 0.22 });
      this.addBox(sx + 0.014 * s, sy + 0.102 * s, sz, 0.012 * s, 0.058 * s, 0.132 * s, shieldFrame, { spec: 0.42 });
      this.addBox(sx + 0.019 * s, sy + 0.102 * s, sz, 0.008 * s, 0.034 * s, 0.104 * s, shieldGlass, { spec: 0.74, heat: 0.28 });
    } else {
      this.addEllipticalFrustum(
        0.022 * s, -0.074 * s, 0.002 * s, 0.0125 * s, 0.0125 * s,
        0.0, -0.004 * s, 0.0, 0.0160 * s, 0.0150 * s,
        0, 4, p.uniform, { noCaps: true, spec: 0.03, heat: 0.72 }
      );
      this.addEllipticalFrustum(
        0.114 * s, -0.028 * s, 0.064 * s, 0.0100 * s, 0.0100 * s,
        0.022 * s, -0.074 * s, 0.002 * s, 0.0125 * s, 0.0125 * s,
        0, 4, p.uniform, { noCaps: true, spec: 0.03, heat: 0.72 }
      );
      this.addBox(0.116 * s, -0.026 * s, 0.066 * s, 0.017 * s, 0.016 * s, 0.014 * s, p.glove, {
        noTop: true, noBottom: true, spec: 0.06
      });
    }
  }

  /**
   * Smooth surface of revolution (Lathe) along 'x' or 'y' axis with tangent-continuous smooth normals.
   * profile: array of [axisOffset, radius, optionalColor]
   * Ideal for aerodynamic Orlan-10 / Lancet fuselages, PG-7V warheads, 82mm mortar shells & helmets!
   */
  addLathe(cx, cy, cz, profile, axis = 'x', segs = 12, col = [0.5, 0.5, 0.5], opts = {}) {
    if (!Array.isArray(profile) || profile.length < 2) return;
    const spec = opts.spec ?? 0.32;
    const heat = opts.heat ?? 0.22;
    const oxr = opts.rotX ?? 0, oyr = opts.rotY ?? 0, ozr = opts.rotZ ?? 0;
    const hasRot = oxr !== 0 || oyr !== 0 || ozr !== 0;
    const cX = Math.cos(oxr), sX = Math.sin(oxr);
    const cY = Math.cos(oyr), sY = Math.sin(oyr);
    const cZ = Math.cos(ozr), sZ = Math.sin(ozr);

    const rotVec = (vx, vy, vz) => {
      if (!hasRot) return [vx, vy, vz];
      const y1 = vy * cX - vz * sX;
      const z1 = vy * sX + vz * cX;
      const x2 = vx * cY + z1 * sY;
      const z2 = -vx * sY + z1 * cY;
      return [x2 * cZ - y1 * sZ, x2 * sZ + y1 * cZ, z2];
    };

    const rings = [];
    for (let k = 0; k < profile.length; k++) {
      const [tPos, rad, pCol] = profile[k];
      const prev = profile[Math.max(0, k - 1)];
      const next = profile[Math.min(profile.length - 1, k + 1)];
      const dt = next[0] - prev[0];
      const dr = next[1] - prev[1];
      // Outward normal in 2D (axis, radial) plane is perpendicular to tangent (dt, dr) -> (-dr, dt)
      let nAxis = -dr;
      let nRad = dt;
      const nl = Math.hypot(nAxis, nRad) || 1;
      nAxis /= nl;
      nRad /= nl;
      if (nRad < 0) { nAxis = -nAxis; nRad = -nRad; }

      const ringCol = pCol || col;
      const ringVerts = [];
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        let lx, ly, lz, lnx, lny, lnz;
        if (axis === 'y') {
          lx = ca * rad; ly = tPos; lz = sa * rad;
          lnx = ca * nRad; lny = nAxis; lnz = sa * nRad;
        } else {
          lx = tPos; ly = ca * rad; lz = sa * rad;
          lnx = nAxis; lny = ca * nRad; lnz = sa * nRad;
        }
        const [px, py, pz] = rotVec(lx, ly, lz);
        const [nx, ny, nz] = rotVec(lnx, lny, lnz);
        ringVerts.push({ p: [cx + px, cy + py, cz + pz], n: [nx, ny, nz], c: ringCol });
      }
      rings.push(ringVerts);
    }

    for (let k = 0; k < rings.length - 1; k++) {
      const rA = rings[k];
      const rB = rings[k + 1];
      for (let s = 0; s < segs; s++) {
        const j = (s + 1) % segs;
        const a0 = rA[s], a1 = rA[j], b0 = rB[s], b1 = rB[j];
        this.pushVertex(a0.p[0], a0.p[1], a0.p[2], a0.n[0], a0.n[1], a0.n[2], a0.c, spec, heat);
        this.pushVertex(b0.p[0], b0.p[1], b0.p[2], b0.n[0], b0.n[1], b0.n[2], b0.c, spec, heat);
        this.pushVertex(b1.p[0], b1.p[1], b1.p[2], b1.n[0], b1.n[1], b1.n[2], b1.c, spec, heat);

        this.pushVertex(a0.p[0], a0.p[1], a0.p[2], a0.n[0], a0.n[1], a0.n[2], a0.c, spec, heat);
        this.pushVertex(b1.p[0], b1.p[1], b1.p[2], b1.n[0], b1.n[1], b1.n[2], b1.c, spec, heat);
        this.pushVertex(a1.p[0], a1.p[1], a1.p[2], a1.n[0], a1.n[1], a1.n[2], a1.c, spec, heat);
      }
    }
  }

  /**
   * Cambered aerodynamic airfoil wing / tailplane with taper, sweep, dihedral & optional upturned winglets!
   */
  addAirfoilWing(cx, cy, cz, chordRoot, chordTip, halfSpan, thickness, sweepX = -0.06, dihedralY = 0.04, col = [0.65, 0.68, 0.72], opts = {}) {
    const swX = typeof sweepX === 'number' ? sweepX : (opts.sweepX ?? -0.06);
    const dihY = typeof dihedralY === 'number' ? dihedralY : (opts.dihedralY ?? 0.04);
    const wingCol = Array.isArray(col) ? col : (Array.isArray(sweepX) ? sweepX : [0.65, 0.68, 0.72]);
    const spec = opts.spec ?? 0.36;
    const heat = opts.heat ?? 0.24;
    const winglets = opts.winglets ?? false;
    const sides = opts.singleSide ? [opts.singleSide] : [-1, 1];

    const section = (zOff, chord, yOff, xShift) => {
      const th = thickness * (chord / Math.max(0.01, chordRoot));
      return [
        [cx + xShift + chord * 0.50, cy + yOff, cz + zOff],
        [cx + xShift + chord * 0.18, cy + yOff + th * 0.65, cz + zOff],
        [cx + xShift - chord * 0.16, cy + yOff + th * 0.42, cz + zOff],
        [cx + xShift - chord * 0.50, cy + yOff, cz + zOff],
        [cx + xShift + chord * 0.05, cy + yOff - th * 0.32, cz + zOff]
      ];
    };

    for (const side of sides) {
      const s0 = section(0, chordRoot, 0, 0);
      const s1 = section(side * halfSpan, chordTip, dihY, swX);
      for (let i = 0; i < 5; i++) {
        const j = (i + 1) % 5;
        const cFace = i <= 2 ? shadeCol(wingCol, 1.04) : shadeCol(wingCol, 0.84);
        if (side > 0) this.addQuad(s0[i], s1[i], s1[j], s0[j], cFace, spec, heat);
        else this.addQuad(s0[j], s1[j], s1[i], s0[i], cFace, spec, heat);
      }
      if (winglets) {
        const s2 = section(side * (halfSpan + 0.03), chordTip * 0.68, dihY + 0.085, swX - 0.04);
        for (let i = 0; i < 5; i++) {
          const j = (i + 1) % 5;
          if (side > 0) this.addQuad(s1[i], s2[i], s2[j], s1[j], shadeCol(wingCol, 0.96), spec, heat);
          else this.addQuad(s1[j], s2[j], s2[i], s1[i], shadeCol(wingCol, 0.96), spec, heat);
        }
      }
    }
  }

  /**
   * Naturally draped, sagging camouflage net / tarp mesh with ragged tattered edges & smooth normals!
   */
  addDrapedCloth(cx, cy, cz, width, depth, gridX = 5, gridZ = 5, sag = 0.08, raggedAmp = 0.06, col = [0.22, 0.26, 0.17], opts = {}) {
    const spec = opts.spec ?? 0.07;
    const heat = opts.heat ?? 0.12;
    const tiltZ = opts.tiltZ ?? 0;
    const ragged = typeof raggedAmp === 'number' ? raggedAmp : (opts.ragged ?? 0.06);
    const clothCol = Array.isArray(col) ? col : (Array.isArray(raggedAmp) ? raggedAmp : [0.22, 0.26, 0.17]);
    const pts = [];
    for (let iz = 0; iz <= gridZ; iz++) {
      const v = iz / gridZ;
      for (let ix = 0; ix <= gridX; ix++) {
        const u = ix / gridX;
        const edgeMask = (ix === 0 || ix === gridX || iz === 0 || iz === gridZ) ? 1 : 0;
        const ragX = edgeMask * Math.sin(iz * 4.7 + ix * 3.1) * ragged;
        const ragZ = edgeMask * Math.cos(ix * 5.3 + iz * 2.7) * ragged;
        const lx = (u - 0.5) * width + ragX;
        const lz = (v - 0.5) * depth + ragZ;
        // Natural hammock sag in center + organic draped skirt drop around outer rim
        const centerDist = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
        const hammock = -Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * sag;
        const rimDrop = edgeMask * (-0.045 - Math.abs(Math.sin(u * 9 + v * 7)) * 0.055);
        const ripple = Math.sin(u * 11 + v * 8) * 0.014;
        const ly = hammock + rimDrop + ripple + lx * tiltZ;
        const shade = 0.86 + 0.20 * Math.sin(u * 7.3 + v * 5.1) - centerDist * 0.06;
        pts.push({ p: [cx + lx, cy + ly, cz + lz], c: shadeCol(clothCol, shade) });
      }
    }
    const W = gridX + 1;
    for (let iz = 0; iz < gridZ; iz++) {
      for (let ix = 0; ix < gridX; ix++) {
        const a = pts[iz * W + ix];
        const b = pts[iz * W + ix + 1];
        const c = pts[(iz + 1) * W + ix + 1];
        const d = pts[(iz + 1) * W + ix];
        this.addQuad(a.p, d.p, c.p, b.p, a.c, spec, heat);
        // Backface so sagging net is visible from low rooftop angles too
        this.addQuad(a.p, b.p, c.p, d.p, shadeCol(a.c, 0.78), spec, heat);
      }
    }
  }

  /**
   * Sloped natural earthen dugout berm / foxhole lip that feathers smoothly to y = 0.0
   * to blend seamlessly into the battlefield soil (ZERO boxy unit plinths!).
   */
  addSlopedEarthBerm(cx, cy, cz, innerR, outerR, height, arcStart = 0, arcEnd = Math.PI * 2, segs = 14, col = [0.20, 0.17, 0.12], opts = {}) {
    const spec = opts.spec ?? 0.06;
    const heat = opts.heat ?? 0.08;
    const crestR = innerR + (outerR - innerR) * 0.36;
    const ring = [];
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const a = arcStart + (arcEnd - arcStart) * u;
      const ca = Math.cos(a), sa = Math.sin(a);
      const endTaper = (arcEnd - arcStart) < Math.PI * 1.95 ? Math.sin(u * Math.PI) : 1.0;
      const h = height * Math.max(0.15, endTaper) * (0.88 + 0.22 * Math.sin(a * 5.0 + 1.2));
      const rJitter = 0.92 + 0.14 * Math.cos(a * 4.0);
      ring.push({
        inP: [cx + ca * innerR * rJitter, cy, cz + sa * innerR * rJitter],
        crP: [cx + ca * crestR * rJitter, cy + h, cz + sa * crestR * rJitter],
        outP: [cx + ca * outerR * rJitter, cy - 0.02, cz + sa * outerR * rJitter]
      });
    }
    const innerCol = shadeCol(col, 0.76);
    const outerCol = shadeCol(col, 0.94);
    for (let i = 0; i < segs; i++) {
      const a = ring[i], b = ring[i + 1];
      // Inner slope facing foxhole
      this.addQuad(a.inP, b.inP, b.crP, a.crP, innerCol, spec, heat);
      // Outer gentle slope feathering smoothly into terrain soil
      this.addQuad(a.crP, b.crP, b.outP, a.outP, outerCol, spec, heat);
    }
  }

  /**
   * Dense grid of individual beveled ERA reactive armor bricks (Kontakt-5 / Relikt).
   */
  addEraGrid(cx, cy, cz, cols, rows, brickW, brickH, brickD, gap, col, opts = {}) {
    const spanX = (cols - 1) * (brickW + gap);
    const spanZ = (rows - 1) * (brickD + gap);
    for (let ic = 0; ic < cols; ic++) {
      for (let ir = 0; ir < rows; ir++) {
        const ox = -spanX * 0.5 + ic * (brickW + gap);
        const oz = -spanZ * 0.5 + ir * (brickD + gap);
        this.addBeveledBox(cx + ox, cy, cz + oz, brickW, brickH, brickD, col, 0.015, {
          spec: 0.34,
          heat: opts.heat ?? 0.18,
          ...opts
        });
      }
    }
  }

  /**
   * Stacked interlocking row of tightly packed sandy-earth sandbags (smooth ellipsoids seated flush on y0, ZERO gaps!).
   */
  addSandbagRow(x0, y0, z0, x1, z1, count, layers, col = [0.49, 0.43, 0.32], bagR = 0.068) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const yaw = Math.atan2(-dz, dx);
    const segLen = Math.hypot(dx, dz) / Math.max(1, count);
    for (let l = 0; l < layers; l++) {
      const stagger = (l % 2) * 0.48;
      const n = l % 2 === 0 ? count : Math.max(1, count - 1);
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5 + stagger) / Math.max(1, count);
        const px = x0 + dx * u;
        const pz = z0 + dz * u;
        // Seat bottom tier firmly into ground (0 floating gap) and interlock upper tiers tightly
        const py = y0 + bagR * 0.54 + l * (bagR * 1.08);
        const tint = shadeCol(col, 0.86 + ((i * 7 + l * 13) % 5) * 0.055);
        this.addSmoothEllipsoid(px, py, pz, segLen * 0.56, bagR * 0.66, bagR * 1.08, tint, {
          rings: 5,
          segs: 8,
          rotY: yaw + ((i + l) % 2 === 0 ? 0.035 : -0.035),
          foldAmp: 0.045,
          spec: 0.06,
          heat: 0.08
        });
      }
    }
  }

  /**
   * Line of metallic rivets/bolts along an armor plate edge.
   */
  addRivetLine(x0, y0, z0, x1, y1, z1, count, col = [0.22, 0.24, 0.25], r = 0.018) {
    for (let i = 0; i < count; i++) {
      const u = count <= 1 ? 0.5 : i / (count - 1);
      this.addBox(
        x0 + (x1 - x0) * u,
        y0 + (y1 - y0) * u,
        z0 + (z1 - z0) * u,
        r * 2,
        r * 1.6,
        r * 2,
        col,
        { spec: 0.65, heat: 0.14 }
      );
    }
  }

  /**
   * Astra 3: Volumetric joint-sealed 8-segment VKPO/Gorka kneeling lower-body sub-mesh (`minY = 0.0000` strictly!)
   * for mortar crews (`МН-1..2`), FPV/Fiber operators (`БПЛА-1..2`), EW operators (`РЭБ`), ATGM & OP crews.
   * Rooted at `[cx, 0, cz]` (default `[0, 0, 0]`):
   *   - Lead leg bent forward with hard-shell kneepad, bloused trouser cuff & `addCombatBoot3D` flat at `y = 0.0000`
   *   - Rear leg kneeling on sculpted ground kneepad (`y = 0.0000`), shin extending back to braced boot flat at `y = 0.0000`
   *   - Rounded 10-segment pelvis + war-belt + hip pouches + rear buttpack at `hipY = 0.146 * s` (~0.160m).
   */
  addKneelingCrewLegs3D(pal, opts = {}) {
    const s = (opts.scale ?? 1.0) * UNIFIED_SOLDIER_SCALE;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const cx = opts.cx || 0;
    const cz = opts.cz || 0;
    const yaw = opts.yaw || 0;
    const cY = Math.cos(yaw), sY = Math.sin(yaw);
    const L = (lx, ly, lz) => [
      cx + (lx * cY + lz * sY) * s,
      ly * s,
      cz + (-lx * sY + lz * cY) * s
    ];
    const leadSide = opts.leadSide || -1; // -1 = left leg forward, +1 = right leg forward
    const rearSide = -leadSide;
    const hipY = COMPACT_SOLDIER_METRICS.kneelCrewHipY; // 0.152

    const groinAo = shadeCol(p.pants, 0.56);
    const pantsMid = p.pants;
    const pantsHi = shadeCol(p.pants, 1.06);
    const pantsDust = shadeCol(p.pants, 0.54);

    // 1. Lead leg: hip -> forward knee (y = 0.118*s) -> bloused shin -> combat boot strictly at y = 0.0000
    const lHip = L(-0.006, hipY, leadSide * 0.038);
    const lMid = L(0.036, 0.136, leadSide * 0.042);
    const lKnee = L(0.078, 0.118, leadSide * 0.044);
    const lCuff = L(0.072, 0.048, leadSide * 0.044);
    const lBoot = L(0.070, 0.0, leadSide * 0.044);
    this.addSmoothCapsule(lHip, lMid, 0.0255 * s, 0.0265 * s, 8, pantsMid, {
      colA: groinAo, colB: pantsHi, capA: true, capB: false, spec: 0.035, heat: 0.64
    });
    this.addSmoothCapsule(lMid, lKnee, 0.0265 * s, 0.0212 * s, 8, pantsMid, {
      colA: pantsHi, colB: groinAo, capA: false, capB: true, spec: 0.035, heat: 0.64
    });
    // Outer thigh cargo pocket
    const lCargo = L(0.038, 0.130, leadSide * 0.066);
    this.addBox(lCargo[0], lCargo[1], lCargo[2], 0.026 * s, 0.028 * s, 0.008 * s, shadeCol(p.pants, 0.84), {
      rotY: yaw, noBottom: true, spec: 0.04
    });
    // Lead hard-shell kneepad
    const lKp = L(0.092, 0.116, leadSide * 0.044);
    this.addBox(lKp[0], lKp[1], lKp[2], 0.015 * s, 0.034 * s, 0.032 * s, p.knee, {
      rotY: yaw, taperTopX: 0.78, taperTopZ: 0.86, topCol: shadeCol(p.knee, 1.16), noBottom: true, spec: 0.14
    });
    this.addSmoothCapsule(lKnee, lCuff, 0.0210 * s, 0.0195 * s, 8, pantsMid, {
      colA: groinAo, colB: pantsDust, capA: true, capB: false, spec: 0.035, heat: 0.60
    });
    this.addEllipticalFrustum(
      lBoot[0], 0.036 * s, lBoot[2], 0.0166 * s, 0.0158 * s,
      lCuff[0], lCuff[1], lCuff[2], 0.0195 * s, 0.0188 * s,
      yaw, 8, pantsDust, { noCaps: true, spec: 0.035 }
    );
    this.addCombatBoot3D(lBoot[0], 0.0, lBoot[2], yaw, s, p.boot, p.sole);

    // 2. Rear kneeling leg: hip -> ground kneepad seated flush at y = 0.0000 -> rear shin -> braced boot at y = 0.0000
    const rHip = L(-0.010, hipY - 0.004, rearSide * 0.038);
    const rKnee = L(0.022, 0.025, rearSide * 0.045);
    const rAnk = L(-0.094, 0.024, rearSide * 0.046);
    const rBoot = L(-0.114, 0.0, rearSide * 0.046);
    this.addSmoothCapsule(rHip, rKnee, 0.0255 * s, 0.0212 * s, 8, pantsMid, {
      colA: groinAo, colB: pantsDust, capA: true, capB: true, spec: 0.035, heat: 0.64
    });
    // Grounded kneepad seated strictly at y = 0.0000 (height = 0.026*s, center y = 0.013*s, noBottom: true -> minY = 0.0000!)
    const rKp = L(0.028, 0.013, rearSide * 0.045);
    this.addBox(rKp[0], rKp[1], rKp[2], 0.034 * s, 0.026 * s, 0.034 * s, p.knee, {
      rotY: yaw, taperTopX: 0.84, topCol: shadeCol(p.knee, 1.14), noBottom: true, spec: 0.14
    });
    this.addSmoothCapsule(rKnee, rAnk, 0.0205 * s, 0.0175 * s, 8, pantsDust, {
      colA: pantsDust, colB: groinAo, capA: true, capB: true, spec: 0.035, heat: 0.58
    });
    this.addCombatBoot3D(rBoot[0], 0.0, rBoot[2], yaw, s * 0.90, p.boot, p.sole);

    // 3. Rounded 10-segment pelvis + battle belt + hip utility pouches + horizontal buttpack at hipY
    if (!opts.skipPelvis) {
      const pelBot = L(-0.004, hipY - 0.012, 0.0);
      const pelTop = L(-0.002, hipY + 0.030, 0.0);
      this.addEllipticalFrustum(
        pelBot[0], pelBot[1], pelBot[2], 0.034 * s, 0.045 * s,
        pelTop[0], pelTop[1], pelTop[2], 0.037 * s, 0.048 * s,
        yaw, 10, p.pants, { noCaps: false, botCol: groinAo, topCol: p.pants, spec: 0.04, heat: 0.66 }
      );
      const beltBot = L(-0.002, hipY + 0.022, 0.0);
      const beltTop = L(-0.002, hipY + 0.036, 0.0);
      this.addEllipticalFrustum(
        beltBot[0], beltBot[1], beltBot[2], 0.0385 * s, 0.0495 * s,
        beltTop[0], beltTop[1], beltTop[2], 0.0385 * s, 0.0495 * s,
        yaw, 10, p.belt, { noCaps: true, spec: 0.06, heat: 0.50 }
      );
      const holP = L(0.002, hipY + 0.014, 0.052);
      this.addBox(holP[0], holP[1], holP[2], 0.026 * s, 0.030 * s, 0.014 * s, p.pouch, { rotY: yaw, taperTopX: 0.86, spec: 0.07 });
      const buttP = L(-0.044, hipY + 0.036, 0.0);
      this.addBox(buttP[0], buttP[1], buttP[2], 0.022 * s, 0.032 * s, 0.066 * s, p.pack, {
        rotY: yaw, taperTopX: 0.86, topCol: shadeCol(p.pack, 1.06), sideBotCol: shadeCol(p.pack, 0.68), spec: 0.05
      });
    }
  }

  /**
   * Astra 3: Volumetric 6B47 / 6B45 / VKPO kneeling upper-body sub-mesh rooted at hip `[0, 0, 0]`
   * (world pivot `[0, COMPACT_SOLDIER_METRICS.kneelCrewHipY * UNIFIED_SOLDIER_SCALE, 0]` -> crown ~0.408m = 69.1% of standing!).
   */
  addKneelingCrewTorso3D(pal, opts = {}) {
    const s = (opts.scale ?? 1.0) * UNIFIED_SOLDIER_SCALE;
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const shY = COMPACT_SOLDIER_METRICS.shRelY;
    const shZ = COMPACT_SOLDIER_METRICS.shoulderHalfZ;
    const startVertIdx = this.data.length;

    // Build full 6B45 / VKPO / 6B47 torso + head at local hip origin
    this.addSoldierTorso3D(pal, {
      ...opts,
      scale: s,
      soldierClass: opts.soldierClass || 'infantry',
      assaultBackpack: opts.assaultBackpack !== false,
      fpvGoggles: Boolean(opts.fpvGoggles),
      gogglesOnBrow: Boolean(opts.gogglesOnBrow),
      slungCarbine: Boolean(opts.slungCarbine),
      slungCarbineFlip: Boolean(opts.slungCarbineFlip)
    });

    // Pitch torso slightly forward (-0.25 rad ~ 14.3 deg) + crouch compression (0.905) around hip so kneeling crown sits cleanly at ~0.408 m (~69% of standing)
    const pitch = opts.torsoPitch ?? -0.25;
    const ySquash = opts.torsoSquashY ?? 0.905;
    const cP = Math.cos(pitch), sP = Math.sin(pitch);
    for (let i = startVertIdx; i < this.data.length; i += VERTEX_FLOATS) {
      const vx = this.data[i];
      const vy = this.data[i + 1] * ySquash;
      this.data[i] = vx * cP - vy * sP;
      this.data[i + 1] = vx * sP + vy * cP;
      const nx = this.data[i + 3];
      const ny = this.data[i + 4];
      this.data[i + 3] = nx * cP - ny * sP;
      this.data[i + 4] = nx * sP + ny * cP;
    }

    const rotPitchPt = (lx, ly, lz) => {
      const py = ly * ySquash;
      return [(lx * cP - py * sP) * s, (lx * sP + py * cP) * s, lz * s];
    };

    if (!opts.skipArms) {
      const lSh = rotPitchPt(0.006, shY - 0.008, -(shZ + 0.004));
      const rSh = rotPitchPt(-0.004, shY - 0.008, (shZ + 0.004));
      const lHnd = opts.leftHand
        ? [opts.leftHand[0] * s, opts.leftHand[1] * s, opts.leftHand[2] * s]
        : (opts.rcController ? [0.142 * s, 0.104 * s, -0.042 * s] : [0.148 * s, 0.095 * s, -0.046 * s]);
      const rHnd = opts.rightHand
        ? [opts.rightHand[0] * s, opts.rightHand[1] * s, opts.rightHand[2] * s]
        : (opts.rcController ? [0.142 * s, 0.104 * s, 0.042 * s] : [0.148 * s, 0.095 * s, 0.046 * s]);
      const lElb = opts.leftElbow
        ? [opts.leftElbow[0] * s, opts.leftElbow[1] * s, opts.leftElbow[2] * s]
        : [(lSh[0] + lHnd[0]) * 0.46 - 0.012 * s, Math.min(lSh[1], lHnd[1]) - 0.022 * s, lSh[2] - 0.008 * s];
      const rElb = opts.rightElbow
        ? [opts.rightElbow[0] * s, opts.rightElbow[1] * s, opts.rightElbow[2] * s]
        : [(rSh[0] + rHnd[0]) * 0.46 - 0.012 * s, Math.min(rSh[1], rHnd[1]) - 0.022 * s, rSh[2] + 0.008 * s];

      this._addVolumetricTacticalArm3D(lSh, lElb, lHnd, s, p, { sideSign: -1, forceIffBand: true });
      this._addVolumetricTacticalArm3D(rSh, rElb, rHnd, s, p, { sideSign: 1 });

      if (opts.rcController) {
        const rcX = (lHnd[0] + rHnd[0]) * 0.5 + 0.014 * s;
        const rcY = (lHnd[1] + rHnd[1]) * 0.5 + 0.005 * s;
        const rcZ = (lHnd[2] + rHnd[2]) * 0.5;
        this.addBeveledBox(rcX, rcY, rcZ, 0.046 * s, 0.022 * s, 0.088 * s, [0.11, 0.12, 0.14], 0.004 * s, {
          rotZ: 0.30, spec: 0.30, heat: 0.54
        });
        this.addBox(rcX + 0.004 * s, rcY + 0.011 * s, rcZ, 0.020 * s, 0.005 * s, 0.030 * s, [0.16, 0.42, 0.44], {
          rotZ: 0.30, spec: 0.48
        });
        for (const sz of [-0.024, 0.024]) {
          this.addCylinder(rcX + 0.008 * s, rcY + 0.022 * s, rcZ + sz * s, 0.0022 * s, 0.0024 * s, 0.020 * s, 'y', 5, [0.48, 0.52, 0.56], {
            rotZ: -0.22, spec: 0.62
          });
        }
      }
    }

    // Optional translational offset & yaw rotation in parent space (for single-VBO multi-crew nodes like `op_crew_upper`)
    if (opts.cx || opts.cy != null || opts.cz || opts.yaw) {
      const ox = opts.cx || 0;
      const oy = opts.cy != null ? opts.cy : (COMPACT_SOLDIER_METRICS.kneelCrewHipY * s);
      const oz = opts.cz || 0;
      const cY = Math.cos(opts.yaw || 0), sY = Math.sin(opts.yaw || 0);
      for (let i = startVertIdx; i < this.data.length; i += VERTEX_FLOATS) {
        const lx = this.data[i], ly = this.data[i + 1], lz = this.data[i + 2];
        this.data[i] = ox + lx * cY + lz * sY;
        this.data[i + 1] = oy + ly;
        this.data[i + 2] = oz - lx * sY + lz * cY;
        const nx = this.data[i + 3], nz = this.data[i + 5];
        this.data[i + 3] = nx * cY + nz * sY;
        this.data[i + 5] = -nx * sY + nz * cY;
      }
    }
  }

  /**
   * Unified 2026 Modern Soldier / UAV Operator figurine (Astra 3: 6B47 / 6B45 / VKPO at UNIFIED_SOLDIER_SCALE).
   * Standing height ~0.590m; kneeling/fpv_op/atgm height ~0.408m; grounded boots strictly at y = 0.0000!
   * Poses: 'stand' | 'kneel' | 'crouch_low' | 'prone' | 'atgm' | 'fpv_op'
   */
  addSoldier3D(x, y, z, yaw, pal, opts = {}) {
    const rawScale = opts.scale ?? 1.0;
    const pose = opts.pose || 'stand';
    if (pose !== 'prone') {
      const isKneelPose = pose === 'kneel' || pose === 'fpv_op' || pose === 'atgm' || pose === 'crouch_low';
      const startIdx = this.data.length;
      if (isKneelPose) {
        if (!opts.skipLegs) {
          this.addKneelingCrewLegs3D(pal, { scale: rawScale, leadSide: -1 });
        }
        this.addKneelingCrewTorso3D(pal, {
          scale: rawScale,
          cy: COMPACT_SOLDIER_METRICS.kneelCrewHipY * rawScale * UNIFIED_SOLDIER_SCALE,
          fpvGoggles: pose === 'fpv_op',
          rcController: pose === 'fpv_op',
          skipArms: Boolean(opts.skipArms),
          slungCarbine: opts.weapon === 'rifle'
        });
      } else {
        const s = rawScale * UNIFIED_SOLDIER_SCALE;
        const hipY = COMPACT_SOLDIER_METRICS.hipY * s;
        const hipZ = 0.042 * s;
        if (!opts.skipLegs) {
          const lStart = this.data.length;
          this.addSoldierFullLeg3D(pal, { scale: s, combatCrouch: false, legSideSign: -1, legOffsetX: 0.008 });
          for (let i = lStart; i < this.data.length; i += VERTEX_FLOATS) {
            this.data[i + 1] += hipY;
            this.data[i + 2] -= hipZ;
          }
          const rStart = this.data.length;
          this.addSoldierFullLeg3D(pal, { scale: s, combatCrouch: false, legSideSign: 1, legOffsetX: -0.007 });
          for (let i = rStart; i < this.data.length; i += VERTEX_FLOATS) {
            this.data[i + 1] += hipY;
            this.data[i + 2] += hipZ;
          }
        }
        const tStart = this.data.length;
        this.addSoldierUpperBody3D(pal, {
          scale: s,
          weapon: opts.weapon || 'rifle',
          skipRightArm: Boolean(opts.skipArms)
        });
        for (let i = tStart; i < this.data.length; i += VERTEX_FLOATS) {
          this.data[i + 1] += hipY;
        }
      }
      // Transform generated figure to [x, y, z] with yaw
      const c = Math.cos(yaw), sn = Math.sin(yaw);
      for (let i = startIdx; i < this.data.length; i += VERTEX_FLOATS) {
        const lx = this.data[i], ly = this.data[i + 1], lz = this.data[i + 2];
        this.data[i] = x + lx * c + lz * sn;
        this.data[i + 1] = y + ly;
        this.data[i + 2] = z - lx * sn + lz * c;
        const nx = this.data[i + 3], nz = this.data[i + 5];
        this.data[i + 3] = nx * c + nz * sn;
        this.data[i + 5] = -nx * sn + nz * c;
      }
      return;
    }
    const scale = rawScale * UNIFIED_SOLDIER_SCALE;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const L = (lx, ly, lz) => [x + (lx * c + lz * s) * scale, y + ly * scale, z + (-lx * s + lz * c) * scale];
    const p = this._resolveCompactSoldierPalette(pal, opts);
    const bodyHeat = 0.84;

    if (pose === 'prone') {
      // Compact prone firing silhouette grounded strictly at y >= 0.005 (no floor sink, no protruding pack!)
      this.addSmoothCapsule(L(-0.09, 0.040, -0.042), L(-0.29, 0.034, -0.062), 0.028 * scale, 0.020 * scale, 5, p.pants, { spec: 0.03, heat: bodyHeat * 0.70 });
      this.addSmoothCapsule(L(-0.09, 0.040,  0.042), L(-0.29, 0.034,  0.062), 0.028 * scale, 0.020 * scale, 5, p.pants, { spec: 0.03, heat: bodyHeat * 0.70 });
      this.addBox(...L(-0.31, 0.028, -0.062), 0.048 * scale, 0.026 * scale, 0.026 * scale, p.boot, { rotY: yaw, spec: 0.08 });
      this.addBox(...L(-0.31, 0.028,  0.062), 0.048 * scale, 0.026 * scale, 0.026 * scale, p.boot, { rotY: yaw, spec: 0.08 });
      // Torso + plate carrier
      this.addBox(...L(0.01, 0.078, 0), 0.19 * scale, 0.072 * scale, 0.116 * scale, p.uniform, { rotY: yaw, rotZ: 0.18, spec: 0.03, heat: bodyHeat * 0.80 });
      this.addBox(...L(0.02, 0.118, 0), 0.12 * scale, 0.028 * scale, 0.098 * scale, p.plate, { rotY: yaw, rotZ: 0.18, spec: 0.05 });
      // Tucked elbows & forearms
      this.addSmoothCapsule(L(0.08, 0.096,  0.056), L(0.12, 0.042,  0.060), 0.020 * scale, 0.016 * scale, 5, p.uniform, { spec: 0.03 });
      this.addSmoothCapsule(L(0.12, 0.042,  0.060), L(0.18, 0.096,  0.020), 0.016 * scale, 0.013 * scale, 5, p.uniform, { spec: 0.03 });
      this.addSmoothCapsule(L(0.08, 0.096, -0.056), L(0.12, 0.042, -0.058), 0.020 * scale, 0.016 * scale, 5, p.uniform, { spec: 0.03 });
      this.addSmoothCapsule(L(0.12, 0.042, -0.058), L(0.20, 0.096,  0.000), 0.016 * scale, 0.013 * scale, 5, p.uniform, { spec: 0.03 });
      // Smooth 12-segment rounded ~1:7.53 head + tactical helmet dome
      const prHead = L(0.125, 0.112, 0);
      this.addSmoothSoldierHead3D(prHead[0], prHead[1], prHead[2], yaw, scale * 1.04, p);
      // Compact tucked weapon
      const wPos = L(0.096, 0.105, 0.010);
      this.addCompactWeapon3D(opts.weapon === 'lmg' ? 'lmg' : 'rifle', wPos[0], wPos[1], wPos[2], yaw, scale, p);
      return;
    }

    const isKneel = pose === 'kneel' || pose === 'fpv_op' || pose === 'atgm';
    const isCrouchLow = pose === 'crouch_low';
    const hipY = isKneel ? 0.174 : (isCrouchLow ? 0.178 : 0.236);
    const leanX = isCrouchLow ? 0.032 : (isKneel ? 0.024 : 0.022);
    const shY = hipY + (isCrouchLow ? 0.176 : COMPACT_SOLDIER_METRICS.shRelY);

    // 1. Grounded volumetric 8-segment VKPO/Gorka legs + sculpted kneepads + combat boots (sole strictly at y = 0.0!)
    const groinAo = shadeCol(p.pants, 0.58);
    if (!opts.skipLegs) {
      if (isKneel) {
        this.addSmoothCapsule(L(0.0, hipY, -0.036), L(0.064, 0.120, -0.038), 0.0255 * scale, 0.0210 * scale, 8, p.pants, { colA: groinAo, spec: 0.035 });
        this.addBeveledBox(...L(0.076, 0.120, -0.038), 0.015 * scale, 0.034 * scale, 0.030 * scale, p.knee, 0.003 * scale, { rotY: yaw, spec: 0.14 });
        this.addSmoothCapsule(L(0.064, 0.120, -0.038), L(0.058, 0.032, -0.038), 0.0205 * scale, 0.0168 * scale, 8, p.pants, { spec: 0.035 });
        const fBoot = L(0.062, 0.0, -0.038);
        this.addCombatBoot3D(fBoot[0], fBoot[1], fBoot[2], yaw, scale, p.boot, p.sole);
        this.addSmoothCapsule(L(-0.008, hipY, 0.036), L(0.004, 0.024, 0.038), 0.0255 * scale, 0.0210 * scale, 8, p.pants, { colA: groinAo, spec: 0.035 });
        this.addBeveledBox(...L(0.015, 0.020, 0.038), 0.015 * scale, 0.028 * scale, 0.030 * scale, p.knee, 0.003 * scale, { rotY: yaw, rotZ: -0.55, spec: 0.14 });
        this.addSmoothCapsule(L(0.004, 0.024, 0.038), L(-0.102, 0.024, 0.038), 0.0200 * scale, 0.0165 * scale, 8, p.pants, { spec: 0.035 });
        const rBoot = L(-0.108, 0.0, 0.038);
        this.addCombatBoot3D(rBoot[0], rBoot[1], rBoot[2], yaw, scale * 0.92, p.boot, p.sole);
      } else if (isCrouchLow) {
        for (const side of [-1, 1]) {
          const zHip = side * 0.040;
          const zKnee = side * 0.064;
          const zFoot = side * 0.058;
          const xKnee = side < 0 ? 0.082 : 0.068;
          const xFoot = side < 0 ? 0.052 : -0.018;
          this.addSmoothCapsule(L(-0.012, hipY, zHip), L(xKnee, 0.120, zKnee), 0.0255 * scale, 0.0210 * scale, 8, p.pants, { colA: groinAo, spec: 0.035 });
          this.addBeveledBox(...L(xKnee + 0.013, 0.120, zKnee), 0.015 * scale, 0.034 * scale, 0.030 * scale, p.knee, 0.003 * scale, { rotY: yaw, spec: 0.14 });
          this.addSmoothCapsule(L(xKnee, 0.120, zKnee), L(xFoot, 0.032, zFoot), 0.0205 * scale, 0.0168 * scale, 8, p.pants, { spec: 0.035 });
          const cBoot = L(xFoot + 0.006, 0.0, zFoot);
          this.addCombatBoot3D(cBoot[0], cBoot[1], cBoot[2], yaw, scale, p.boot, p.sole);
        }
      } else {
        for (const [side, xK, xF] of [[-1, 0.056, 0.034], [1, 0.018, -0.042]]) {
          const zH = side * 0.038, zF = side * 0.044;
          this.addSmoothCapsule(L(0.0, hipY, zH), L(xK, 0.126, zF), 0.0258 * scale, 0.0212 * scale, 8, p.pants, { colA: groinAo, spec: 0.035 });
          this.addBeveledBox(...L(xK + 0.014, 0.124, zF), 0.015 * scale, 0.034 * scale, 0.030 * scale, p.knee, 0.003 * scale, { rotY: yaw, rotZ: -0.18, spec: 0.14 });
          this.addSmoothCapsule(L(xK, 0.126, zF), L(xF, 0.032, zF), 0.0206 * scale, 0.0168 * scale, 8, p.pants, { spec: 0.035 });
          const sBoot = L(xF + 0.004, 0.0, zF);
          this.addCombatBoot3D(sBoot[0], sBoot[1], sBoot[2], yaw, scale, p.boot, p.sole);
        }
      }
    }

    // 2. Volumetric Pelvis + Bladed 6B45 Torso + 3 AK Mag Pouches + Compact Pack + 6B47 Helmet
    this.addBeveledBox(...L(0, hipY + 0.012, 0), 0.074 * scale, 0.046 * scale, 0.102 * scale, p.pants, 0.005 * scale, {
      rotY: yaw, topCol: p.belt, sideCol: p.pants, sideBotCol: groinAo, botCol: groinAo, spec: 0.04, heat: 0.68
    });
    const torsoPitch = isCrouchLow ? -0.18 : (isKneel ? -0.11 : -0.14);
    const bladeStand = (!isCrouchLow && !isKneel) ? -0.16 : -0.08;
    this.addBeveledBox(...L(leanX, hipY + (isCrouchLow ? 0.104 : 0.114), 0), 0.080 * scale, (isCrouchLow ? 0.160 : 0.176) * scale, 0.144 * scale, p.uniform, 0.008 * scale, {
      rotY: yaw + bladeStand, rotZ: torsoPitch, sideBotCol: shadeCol(p.uniform, 0.56), spec: 0.035, heat: bodyHeat * 0.78
    });
    this.addBeveledBox(...L(leanX + 0.038, hipY + (isCrouchLow ? 0.108 : 0.120), 0), 0.021 * scale, 0.120 * scale, 0.096 * scale, p.plate, 0.004 * scale, {
      rotY: yaw + bladeStand, rotZ: torsoPitch - 0.03, sideBotCol: shadeCol(p.plate, 0.58), spec: 0.06
    });
    for (const pz of [-0.026, 0.0, 0.026]) {
      this.addBeveledBox(...L(leanX + 0.050, hipY + (isCrouchLow ? 0.080 : 0.088), pz), 0.015 * scale, 0.044 * scale, 0.022 * scale, p.pouch, 0.002 * scale, {
        rotY: yaw + bladeStand, rotZ: torsoPitch, sideBotCol: shadeCol(p.pouch, 0.56), spec: 0.055
      });
    }
    this.addBeveledBox(...L(leanX - 0.046, hipY + (isCrouchLow ? 0.114 : 0.126), 0), 0.020 * scale, 0.088 * scale, 0.062 * scale, p.pack, 0.003 * scale, {
      rotY: yaw + bladeStand, rotZ: torsoPitch, sideBotCol: shadeCol(p.pack, 0.70), spec: 0.05
    });
    const hdBase = L(leanX + 0.008, shY - 0.004, 0);
    this.addSmoothSoldierHead3D(hdBase[0], hdBase[1], hdBase[2], yaw + 0.12, scale, p);

    // 3. Volumetric 8-segment arms & true two-handed weapon grip
    const wYaw = yaw + 0.22;
    const wPos = L(leanX + 0.024, shY - 0.020, 0.038);
    const cW = Math.cos(wYaw), sW = Math.sin(wYaw);
    const wPt = (lx, ly, lz) => [wPos[0] + (lx * cW + lz * sW) * scale, wPos[1] + ly * scale, wPos[2] + (-lx * sW + lz * cW) * scale];
    if (!opts.skipArms) {
      const rSh = L(leanX - 0.006, shY - 0.008,  0.064);
      const lSh = L(leanX + 0.010, shY - 0.008, -0.064);
      const rElb = L(leanX + 0.008, shY - 0.074,  0.068);
      const lElb = L(leanX + 0.040, shY - 0.070, -0.048);
      const rHnd = (pose === 'fpv_op' || opts.weapon === 'none') ? L(leanX + 0.106, shY - 0.048,  0.036) : wPt(0.028, -0.024, 0.0);
      const lHnd = (pose === 'fpv_op' || opts.weapon === 'none') ? L(leanX + 0.106, shY - 0.048, -0.036) : wPt(0.112, -0.012, 0.0);
      this._addVolumetricTacticalArm3D(rSh, rElb, rHnd, scale, p, { sideSign: 1 });
      this._addVolumetricTacticalArm3D(lSh, lElb, lHnd, scale, p, { sideSign: -1 });
    }

    if (pose === 'fpv_op') {
      this.addBox(...L(leanX + 0.110, shY - 0.050, 0), 0.048 * scale, 0.024 * scale, 0.084 * scale, [0.10, 0.12, 0.15], { rotY: yaw, rotZ: 0.30, spec: 0.32, heat: 0.50 });
    } else if (opts.weapon !== 'none') {
      const wKind = (pose === 'atgm' || opts.weapon === 'rpg') ? 'rpg_aimed' : (opts.weapon || 'rifle');
      this.addCompactWeapon3D(wKind, wPos[0], wPos[1], wPos[2], wYaw, scale, p);
    }
  }

  /**
   * Deterministic branching asphalt cracks or concrete slab expansion joints (static terrain batch, 0 GC!).
   * Strictly low muted dark-tar/seam colors & vertical offset <= +0.084 (always beneath shell craters).
   */
  addGroundCracks3D(cx, cz, sampleY, offY, seed, span = 0.72, isSlab = false) {
    let s = (seed ^ 0x9e3779b9) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const pushStrip = (x0, z0, x1, z1, hw, col, specVal) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.02) return;
      const px = (-dz / len) * hw;
      const pz = (dx / len) * hw;
      const y0 = sampleY(x0, z0) + offY;
      const y1 = sampleY(x1, z1) + offY;
      this.addQuad(
        [x0 - px, y0, z0 - pz],
        [x1 - px, y1, z1 - pz],
        [x1 + px, y1, z1 + pz],
        [x0 + px, y0, z0 + pz],
        col,
        specVal,
        0.04
      );
    };

    if (isSlab) {
      // Weathered Soviet concrete courtyard slab expansion joints + faint diagonal fracture
      const seamCol = [0.095, 0.100, 0.106];
      const hw = 0.015;
      const jx = cx + (rnd() - 0.5) * 0.22;
      const jz = cz + (rnd() - 0.5) * 0.22;
      pushStrip(cx - span, jz, cx + span, jz, hw, seamCol, 0.08);
      pushStrip(jx, cz - span, jx, cz + span, hw, seamCol, 0.08);
      if (rnd() < 0.65) {
        const ang = rnd() * Math.PI * 2;
        const cLen = 0.34 + rnd() * 0.32;
        const mx = jx + Math.cos(ang) * (cLen * 0.5) + (rnd() - 0.5) * 0.08;
        const mz = jz + Math.sin(ang) * (cLen * 0.5) + (rnd() - 0.5) * 0.08;
        const ex = jx + Math.cos(ang) * cLen;
        const ez = jz + Math.sin(ang) * cLen;
        pushStrip(jx, jz, mx, mz, 0.012, [0.072, 0.075, 0.080], 0.06);
        pushStrip(mx, mz, ex, ez, 0.009, [0.072, 0.075, 0.080], 0.06);
      }
      return;
    }

    // Irregular branching dark-tar asphalt crack network + optional transverse thermal joint
    const tarCol = [0.062, 0.066, 0.072];
    const jointCol = [0.082, 0.086, 0.092];
    if (rnd() < 0.55) {
      const horizSeam = rnd() < 0.5;
      const off = (rnd() - 0.5) * (span * 0.85);
      if (horizSeam) {
        pushStrip(cx - span * 0.82, cz + off, cx + span * 0.82, cz + off, 0.013, jointCol, 0.18);
      } else {
        pushStrip(cx + off, cz - span * 0.82, cx + off, cz + span * 0.82, 0.013, jointCol, 0.18);
      }
    }
    const cracks = 1 + (rnd() < 0.58 ? 1 : 0);
    for (let ci = 0; ci < cracks; ci++) {
      let x0 = cx + (rnd() - 0.5) * span * 0.9;
      let z0 = cz + (rnd() - 0.5) * span * 0.9;
      let ang = rnd() * Math.PI * 2;
      for (let seg = 0; seg < 3; seg++) {
        const segLen = 0.22 + rnd() * 0.24;
        ang += (rnd() - 0.5) * 0.78;
        const x1 = x0 + Math.cos(ang) * segLen;
        const z1 = z0 + Math.sin(ang) * segLen;
        pushStrip(x0, z0, x1, z1, seg === 2 ? 0.009 : 0.013, tarCol, 0.14);
        if (seg === 1 && rnd() < 0.65) {
          const bAng = ang + (rnd() < 0.5 ? 0.65 : -0.65);
          const bLen = 0.16 + rnd() * 0.16;
          pushStrip(x1, z1, x1 + Math.cos(bAng) * bLen, z1 + Math.sin(bAng) * bLen, 0.008, tarCol, 0.12);
        }
        x0 = x1;
        z0 = z1;
      }
    }
  }

  /**
   * Spilled dark-earth & gritty silt apron creeping off curbs/shoulders onto outer asphalt (0 Z-fighting, baked static!).
   */
  addCurbDirtSpill3D(cx, cz, sampleY, offY, seed, edgeDx = 0, edgeDz = 0) {
    let s = (seed ^ 0x6b43a9b5) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const dirtCols = [
      [0.135, 0.120, 0.102],
      [0.155, 0.138, 0.116]
    ];
    const alongX = Math.abs(edgeDz) >= Math.abs(edgeDx);
    for (let i = 0; i < 2; i++) {
      const tAlong = (rnd() - 0.5) * 1.15;
      const px = alongX ? (cx + tAlong) : (cx + edgeDx * (0.76 - rnd() * 0.16));
      const pz = alongX ? (cz + edgeDz * (0.76 - rnd() * 0.16)) : (cz + tAlong);
      const rA = 0.16 + rnd() * 0.14;
      const rB = 0.09 + rnd() * 0.08;
      const ang = rnd() * Math.PI;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const pts = [
        [px + (-rA * ca - rB * sa), pz + (-rA * sa + rB * ca)],
        [px + ( rA * ca - rB * sa), pz + ( rA * sa + rB * ca)],
        [px + ( rA * ca + rB * sa), pz + ( rA * sa - rB * ca)],
        [px + (-rA * ca + rB * sa), pz + (-rA * sa - rB * ca)]
      ];
      this.addQuad(
        [pts[0][0], sampleY(pts[0][0], pts[0][1]) + offY, pts[0][1]],
        [pts[1][0], sampleY(pts[1][0], pts[1][1]) + offY, pts[1][1]],
        [pts[2][0], sampleY(pts[2][0], pts[2][1]) + offY, pts[2][1]],
        [pts[3][0], sampleY(pts[3][0], pts[3][1]) + offY, pts[3][1]],
        dirtCols[i & 1],
        0.06,
        0.04
      );
    }
  }

  /**
   * Muted low-profile crushed gravel, broken terracotta brick & chipped concrete shards along curbs, barricades & ruins.
   * Built once into the static terrain VBO (0 GC in render(), low relief <= 0.042m, dark muted palette!).
   */
  addEdgeRubbleScatter3D(cx, cz, sampleY, seed, count = 6, edgeDx = 0, edgeDz = 0, spread = 0.72, brickBias = 0.38) {
    let s = (seed ^ 0x517cc1b7) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const gravelCols = [
      [0.19, 0.195, 0.19],
      [0.23, 0.225, 0.21],
      [0.16, 0.165, 0.16]
    ];
    const brickCols = [
      [0.27, 0.165, 0.135],
      [0.23, 0.150, 0.125]
    ];
    const shardCols = [
      [0.26, 0.265, 0.255],
      [0.21, 0.215, 0.21]
    ];
    const alongX = Math.abs(edgeDz) >= Math.abs(edgeDx);
    for (let i = 0; i < count; i++) {
      const tAlong = (rnd() - 0.5) * 2.0 * spread;
      const tInward = 0.04 + rnd() * 0.28;
      const px = alongX
        ? (cx + tAlong)
        : (cx + edgeDx * (0.94 - tInward));
      const pz = alongX
        ? (cz + edgeDz * (0.94 - tInward))
        : (cz + tAlong);
      const py = sampleY(px, pz);
      const roll = rnd();
      const isBrick = roll < brickBias;
      const isShard = !isBrick && roll < (brickBias + 0.28);
      const col = isBrick
        ? brickCols[(i + (s & 1)) % brickCols.length]
        : isShard
          ? shardCols[i % shardCols.length]
          : gravelCols[i % gravelCols.length];
      const sx = isBrick ? (0.042 + rnd() * 0.042) : isShard ? (0.056 + rnd() * 0.048) : (0.030 + rnd() * 0.044);
      const sy = isShard ? (0.011 + rnd() * 0.012) : (0.015 + rnd() * 0.022);
      const sz = isBrick ? (0.028 + rnd() * 0.024) : isShard ? (0.036 + rnd() * 0.034) : (0.026 + rnd() * 0.038);
      this.addBox(px, py + sy * 0.42, pz, sx, sy, sz, col, {
        rotY: rnd() * Math.PI,
        rotX: (rnd() - 0.5) * 0.22,
        rotZ: (rnd() - 0.5) * 0.22,
        spec: isBrick ? 0.06 : 0.09
      });
    }
  }

  /**
   * Welded dark rusted steel anti-tank Czech hedgehog (3 orthogonal I-beam rails + central gusset + grounded feet).
   * Strictly seated at y (0 floating objects, 0 GC in render() — static terrain batch).
   */
  addAntiTankHedgehog3D(x, y, z, yaw = 0, scale = 1.0) {
    const steel = [0.16, 0.135, 0.120];
    const rust = [0.24, 0.145, 0.105];
    const cy = y + 0.19 * scale;
    const len = 0.50 * scale;
    const thick = 0.056 * scale;
    this.addBox(x, cy, z, len, thick, thick, steel, { rotZ: 0.74, rotY: yaw + 0.18, spec: 0.24 });
    this.addBox(x, cy, z, len, thick, thick, rust,  { rotZ: -0.74, rotY: yaw + 1.23, spec: 0.20 });
    this.addBox(x, cy, z, len, thick, thick, steel, { rotZ: 0.74, rotY: yaw + 2.28, spec: 0.24 });
    // Central welded steel gusset collar
    this.addBeveledBox(x, cy, z, 0.11 * scale, 0.11 * scale, 0.11 * scale, rust, 0.012 * scale, { rotY: yaw, spec: 0.22 });
  }

  /**
   * Row of reinforced concrete anti-tank pyramids ("зубы дракона") with rebar lifting loops & ground skirt.
   */
  addDragonToothRow3D(x0, z0, x1, z1, sampleY, count = 3) {
    const conc = [0.35, 0.355, 0.34];
    const concDark = [0.26, 0.265, 0.255];
    const iron = [0.20, 0.16, 0.14];
    const n = Math.max(2, Math.min(5, count | 0));
    const yaw = Math.atan2(-(z1 - z0), x1 - x0);
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0.5 : i / (n - 1);
      const px = x0 + (x1 - x0) * u;
      const pz = z0 + (z1 - z0) * u;
      const py = sampleY(px, pz);
      // Tapered concrete pyramid firmly embedded in ground
      this.addBox(px, py + 0.135, pz, 0.23, 0.27, 0.23, (i & 1) ? conc : concDark, {
        taperTopX: 0.26,
        taperTopZ: 0.26,
        rotY: yaw + ((i & 1) ? 0.06 : -0.06),
        spec: 0.14
      });
      // Top steel rebar lifting eye
      this.addBox(px, py + 0.275, pz, 0.036, 0.026, 0.014, iron, { rotY: yaw, spec: 0.28 });
    }
  }

  /**
   * Coiled steel concertina barbed wire on driven steel stakes (slim dark metal, zero doorway/camera clip).
   */
  addConcertinaWire3D(x0, z0, x1, z1, sampleY, coils = 5) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.18) return;
    const ux = dx / len;
    const uz = dz / len;
    const px = -uz;
    const pz = ux;
    const stakeCol = [0.18, 0.16, 0.14];
    const wireCol = [0.16, 0.175, 0.195];

    // 3 driven steel fence stakes
    for (const u of [0.0, 0.5, 1.0]) {
      const sx = x0 + dx * u;
      const sz = z0 + dz * u;
      const sy = sampleY(sx, sz);
      this.addCylinder(sx, sy + 0.15, sz, 0.013, 0.015, 0.30, 'y', 5, stakeCol, { spec: 0.24 });
    }
    // Sagging top & mid horizontal tension strands connecting the 3 driven stakes
    for (const hOff of [0.13, 0.24]) {
      for (let seg = 0; seg < 2; seg++) {
        const u0 = seg * 0.5;
        const u1 = (seg + 1) * 0.5;
        const uM = (u0 + u1) * 0.5;
        const sx0 = x0 + dx * u0, sz0 = z0 + dz * u0;
        const sxM = x0 + dx * uM, szM = z0 + dz * uM;
        const sx1 = x0 + dx * u1, sz1 = z0 + dz * u1;
        this.addSmoothCapsule(
          [sx0, sampleY(sx0, sz0) + hOff, sz0],
          [sxM, sampleY(sxM, szM) + hOff - 0.028, szM],
          0.006, 0.006, 3, wireCol, { spec: 0.34 }
        );
        this.addSmoothCapsule(
          [sxM, sampleY(sxM, szM) + hOff - 0.028, szM],
          [sx1, sampleY(sx1, sz1) + hOff, sz1],
          0.006, 0.006, 3, wireCol, { spec: 0.34 }
        );
      }
    }
    // Spiral concertina hoops with natural mid-span sag approximated by crisp 5-segment closed loops
    const n = Math.max(3, Math.min(8, coils | 0));
    const r = 0.115;
    const segs = 5;
    for (let ci = 0; ci < n; ci++) {
      const u = (ci + 0.5) / n;
      const cx = x0 + dx * u;
      const cz = z0 + dz * u;
      const sag = Math.sin(u * Math.PI) * 0.028;
      const cy = sampleY(cx, cz) + r + 0.032 - sag;
      const tilt = (ci % 2 === 0 ? 0.32 : -0.32);
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        const p0 = [
          cx + px * Math.cos(a0) * r + ux * Math.sin(a0) * r * tilt,
          cy + Math.sin(a0) * r,
          cz + pz * Math.cos(a0) * r + uz * Math.sin(a0) * r * tilt
        ];
        const p1 = [
          cx + px * Math.cos(a1) * r + ux * Math.sin(a1) * r * tilt,
          cy + Math.sin(a1) * r,
          cz + pz * Math.cos(a1) * r + uz * Math.sin(a1) * r * tilt
        ];
        this.addSmoothCapsule(p0, p1, 0.0075, 0.0075, 4, wireCol, { spec: 0.38 });
      }
    }
  }

  /**
   * Stage 5.15 Node 2.2: Clean urban reinforced concrete curb barricade (weathered stacked FBS concrete blocks
   * + fractured concrete apron + steel rebar loops + rear steel/timber brace — ZERO street sandbags!).
   * Chest-high crouch profile (~0.42m) so soldiers brace shoulders cleanly behind crest with 0 camera clip and 0 doorway block!
   */
  addReinforcedBarricade3D(cx, cz, sampleY, yaw = 0) {
    const conc = [0.36, 0.365, 0.35];
    const concDark = [0.27, 0.275, 0.27];
    const iron = [0.22, 0.17, 0.14];
    const wood = [0.24, 0.19, 0.14];
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const pt = (lx, lz) => [cx + lx * c + lz * s, cz - lx * s + lz * c];
    const py = sampleY(cx, cz);

    // Base FBS concrete block seated flush into ground
    this.addBeveledBox(cx, py + 0.11, cz, 0.58, 0.22, 0.22, conc, 0.016, { rotY: yaw, sideBotCol: concDark, spec: 0.15 });
    // Upper staggered concrete parapet block + steel rebar lifting loops (0 sandbags!)
    const [u0x, u0z] = pt(0.02, 0.02);
    this.addBeveledBox(u0x, py + 0.29, u0z, 0.50, 0.16, 0.18, shadeCol(conc, 0.94), 0.014, { rotY: yaw + 0.04, spec: 0.14 });
    for (const lx of [-0.15, 0.15]) {
      const [hx, hz] = pt(lx, 0.02);
      this.addBox(hx, py + 0.38, hz, 0.045, 0.032, 0.018, iron, { rotY: yaw, spec: 0.22 });
    }
    // Low front concrete curb slab apron seated flush to ground (0 floating gap!)
    const [f0x, f0z] = pt(0.0, 0.14);
    this.addBeveledBox(f0x, py + 0.055, f0z, 0.52, 0.11, 0.12, concDark, 0.012, { rotY: yaw - 0.03, spec: 0.12 });
    // Angled rear timber/steel support props
    for (const lx of [-0.16, 0.16]) {
      const [rx, rz] = pt(lx, -0.14);
      this.addBox(rx, py + 0.14, rz, 0.04, 0.28, 0.04, wood, { rotY: yaw, rotX: 0.42, spec: 0.10 });
    }
  }

  /**
   * Weathered old mortar impact pit with charred radial scorch rays, darkened core & displaced dirt/gravel rim.
   * Strictly seated flush on sampleY (height <= 0.045m, always below live shell craters +0.118, 0 GC in render()!).
   */
  addOldMortarPit3D(cx, cz, sampleY, seed, onAsphalt = false) {
    let s = (seed ^ 0x85ebca6b) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const offY = onAsphalt ? 0.071 : 0.023;
    const py = sampleY(cx, cz) + offY;
    const sootCol = [0.068, 0.066, 0.064];
    const coreCol = onAsphalt ? [0.115, 0.110, 0.104] : [0.098, 0.086, 0.074];
    const rimCol = onAsphalt ? [0.19, 0.185, 0.18] : [0.17, 0.145, 0.115];

    // Outer charred blast ring + recessed gravel/earth core (strictly below asphalt puddles 0.082 & markings 0.086!)
    const rOut = 0.28 + rnd() * 0.10;
    this.addCylinder(cx, py, cz, rOut, rOut + 0.03, 0.006, 'y', 8, sootCol, { spec: 0.06, heat: 0.04 });
    this.addCylinder(cx, py + 0.003, cz, rOut * 0.56, rOut * 0.62, 0.006, 'y', 7, coreCol, { spec: 0.08, heat: 0.04 });
    // 4 short radial scorch blast streaks fanning outward
    for (let ri = 0; ri < 4; ri++) {
      const ang = ri * (Math.PI * 0.5) + (rnd() - 0.5) * 0.65;
      const len = rOut + 0.12 + rnd() * 0.14;
      const ux = Math.cos(ang), uz = Math.sin(ang);
      const px = -uz * 0.024, pz = ux * 0.024;
      const x0 = cx + ux * (rOut * 0.45), z0 = cz + uz * (rOut * 0.45);
      const x1 = cx + ux * len, z1 = cz + uz * len;
      const y0 = sampleY(x0, z0) + offY + 0.002;
      const y1 = sampleY(x1, z1) + offY + 0.001;
      this.addQuad(
        [x0 - px, y0, z0 - pz], [x1 - px * 0.4, y1, z1 - pz * 0.4],
        [x1 + px * 0.4, y1, z1 + pz * 0.4], [x0 + px, y0, z0 + pz],
        sootCol, 0.05, 0.03
      );
    }
    // 5 low displaced dirt/asphalt clods around rim
    for (let ci = 0; ci < 5; ci++) {
      const ang = (ci / 5) * Math.PI * 2 + rnd() * 0.6;
      const dist = rOut * (0.85 + rnd() * 0.35);
      const rx = cx + Math.cos(ang) * dist;
      const rz = cz + Math.sin(ang) * dist;
      const ry = sampleY(rx, rz);
      const h = 0.018 + rnd() * 0.022;
      this.addBox(rx, ry + h * 0.5 + (onAsphalt ? 0.052 : 0.014), rz, 0.05 + rnd() * 0.04, h, 0.04 + rnd() * 0.04, rimCol, {
        rotY: rnd() * Math.PI, rotX: (rnd() - 0.5) * 0.3, spec: 0.08
      });
    }
  }

  /**
   * Spent infantry firing-position dressing: splintered wooden ammo crate, opened steel "цинк" tin & tarnished brass casings.
   * Placed behind curbs/barricades/trenches (low profile <= 0.18m, 0 picking interference!).
   */
  addSpentAmmoPos3D(cx, cz, sampleY, yaw = 0, seed = 1) {
    let s = (seed ^ 0xc2b2ae35) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const pt = (lx, lz) => [cx + lx * c + lz * sn, cz - lx * sn + lz * c];
    const woodOlive = [0.23, 0.25, 0.17];
    const woodSplinter = [0.34, 0.27, 0.18];
    const zincCol = [0.18, 0.22, 0.16];
    const brassCol = [0.52, 0.42, 0.18];

    // 1. Open splintered wooden ammo crate + canted loose plank lid beside it
    const py = sampleY(cx, cz);
    this.addBeveledBox(cx, py + 0.072, cz, 0.26, 0.135, 0.16, woodOlive, 0.010, { rotY: yaw, spec: 0.10 });
    // Dark hollow interior recess on top of open crate
    this.addBox(cx, py + 0.138, cz, 0.21, 0.016, 0.11, [0.08, 0.075, 0.065], { rotY: yaw, spec: 0.04 });
    // Broken loose plank lid leaning on ground right next to crate
    const [lx, lz] = pt(0.18, 0.09);
    this.addBox(lx, sampleY(lx, lz) + 0.022, lz, 0.24, 0.018, 0.11, woodSplinter, { rotY: yaw + 0.42, rotZ: 0.18, spec: 0.08 });

    // 2. Opened dark-olive steel "цинк" (tin ammo box) with peeled curled lid
    const [zx, zz] = pt(-0.19, 0.08);
    const zy = sampleY(zx, zz);
    this.addBox(zx, zy + 0.042, zz, 0.145, 0.074, 0.082, zincCol, { rotY: yaw - 0.36, spec: 0.28 });
    this.addBox(zx + 0.03, zy + 0.085, zz, 0.095, 0.008, 0.072, [0.32, 0.34, 0.35], { rotY: yaw - 0.36, rotZ: 0.65, spec: 0.42 });

    // 3. Muted tarnished brass spent shell casings scatter right behind cover
    for (let bi = 0; bi < 7; bi++) {
      const [bx, bz] = pt((rnd() - 0.5) * 0.44, -0.06 - rnd() * 0.24);
      const by = sampleY(bx, bz);
      this.addBox(bx, by + 0.016, bz, 0.024, 0.009, 0.009, brassCol, { rotY: rnd() * Math.PI, spec: 0.56 });
    }
  }

  /**
   * Fractured concrete slab with protruding bent rusted steel rebar rods & crushed mortar rubble.
   * Grounds ruins, damaged walls & road corners with authentic urban destruction silhouette.
   */
  addBentRebarSlab3D(cx, cz, sampleY, yaw = 0, seed = 1) {
    let s = (seed ^ 0x27d4eb2d) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const conc = [0.172, 0.184, 0.204];
    const rebarRust = [0.135, 0.146, 0.162];
    const py = sampleY(cx, cz);
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const pt = (lx, lz) => [cx + lx * c + lz * sn, cz - lx * sn + lz * c];

    // Low horizontal cracked reinforced-concrete slab seated flush on ground (height <= 0.22m, cold dark slate!)
    this.addBeveledBox(cx, py + 0.048, cz, 0.40, 0.088, 0.26, conc, 0.012, { rotY: yaw, rotZ: 0.08, rotX: -0.05, spec: 0.12 });
    // 3 low bent steel rebar rods emerging from fractured edge
    for (let ri = 0; ri < 3; ri++) {
      const zOff = (ri - 1) * 0.075;
      const [r0x, r0z] = pt(0.16, zOff);
      const [r1x, r1z] = pt(0.30 + rnd() * 0.06, zOff + (rnd() - 0.5) * 0.04);
      const [r2x, r2z] = pt(0.38 + rnd() * 0.06, zOff + (rnd() - 0.5) * 0.10);
      const y0 = py + 0.075 + ri * 0.008;
      const y1 = y0 + 0.045 + rnd() * 0.06;
      const y2 = y1 - 0.04 + (rnd() - 0.5) * 0.06;
      this.addSmoothCapsule([r0x, y0, r0z], [r1x, y1, r1z], 0.0085, 0.008, 4, rebarRust, { spec: 0.30 });
      this.addSmoothCapsule([r1x, y1, r1z], [r2x, y2, r2z], 0.008, 0.007, 4, rebarRust, { spec: 0.30 });
    }
    // Fine chipped concrete & mortar fragments right around slab base
    for (let fi = 0; fi < 4; fi++) {
      const [fx, fz] = pt((rnd() - 0.5) * 0.52, (rnd() - 0.5) * 0.36);
      const fy = sampleY(fx, fz);
      this.addBox(fx, fy + 0.022, fz, 0.055 + rnd() * 0.04, 0.028 + rnd() * 0.02, 0.045 + rnd() * 0.03, [0.25, 0.25, 0.24], {
        rotY: rnd() * Math.PI, spec: 0.10
      });
    }
  }

  /**
   * Append another MeshBuilder3D's raw vertices (optional offset) for static batching.
   */
  appendBuilder(other, ox = 0, oy = 0, oz = 0) {
    const src = other.data;
    if (ox === 0 && oy === 0 && oz === 0) {
      for (let i = 0; i < src.length; i++) this.data.push(src[i]);
      return;
    }
    for (let i = 0; i < src.length; i += VERTEX_FLOATS) {
      this.data.push(
        src[i] + ox, src[i + 1] + oy, src[i + 2] + oz,
        src[i + 3], src[i + 4], src[i + 5],
        src[i + 6], src[i + 7], src[i + 8],
        src[i + 9], src[i + 10]
      );
    }
  }

  build() {
    return new Float32Array(this.data);
  }
}

// ── Hierarchical Node Rig (Hull -> Turret -> Barrel -> Rotors -> Sectors) ─

// Vehicle axes are +X forward, +Y up. Keep the wheels, gun and antenna in
// local space so the normal rig animation and idle VBO fusion can share them.
export function buildBtr82aRig3D(_palette, faction) {
  const red = faction === 'red';
  const armor = red ? [0.238, 0.25, 0.156] : [0.207, 0.242, 0.137];
  const light = shadeCol(armor, 1.23), edge = shadeCol(armor, 0.76);
  const steel = [0.149, 0.157, 0.145], dark = [0.062, 0.068, 0.065];
  const glass = [0.105, 0.205, 0.226], rubber = [0.094, 0.101, 0.108];
  const mark = red ? [0.61, 0.29, 0.22] : [0.65, 0.68, 0.60];
  const hull = new MeshBuilder3D(), flank = new MeshBuilder3D();
  const turret = new MeshBuilder3D(), gun = new MeshBuilder3D(), aerial = new MeshBuilder3D();

  // Cut corners on successive welded plates form the chine and sloping glacis.
  const ring = (rear, bow, y, w, bevel) => [
    [bow,y,-w+bevel], [bow,y,w-bevel], [bow-bevel,y,w], [rear+bevel,y,w],
    [rear,y,w-bevel], [rear,y,-w+bevel], [rear+bevel,y,-w], [bow-bevel,y,-w]
  ];
  const sections = [
    ring(-0.79,0.72,0.135,0.245,0.082), ring(-0.924,0.995,0.335,0.347,0.096),
    ring(-0.916,0.90,0.397,0.382,0.082), ring(-0.816,0.615,0.536,0.284,0.074)
  ];
  for (let i = 0; i < 8; i++) {
    const j = (i+1)%8;
    for (let k = 0; k < 3; k++) {
      const a = sections[k], b = sections[k+1];
      hull.addQuad(a[i], b[i], b[j], a[j], k === 0 ? edge : k === 1 ? armor : light, 0.19);
    }
    hull.addTri([0,0.536,0], sections[3][j], sections[3][i], light, 0.16);
    hull.addTri([0,0.135,0], sections[0][i], sections[0][j], dark, 0.06);
  }
  hull.addBeveledBox(0.937,0.353,0,0.024,0.148,0.53,armor,0.008,{rotZ:0.92});
  hull.addBox(1.002,0.312,0,0.022,0.022,0.56,edge);
  for (let i = -2; i <= 2; i++) hull.addBox(0.951,0.36,i*0.106,0.012,0.131,0.012,light,{rotZ:0.92});

  const axles = [];
  for (const x of [-0.652,-0.278,0.236,0.61]) {
    const wheel = new MeshBuilder3D();
    for (const side of [-1,1]) {
      const z = side * 0.33;
      wheel.addWheel(0,0,z,0.164,0.122,edge,{segs:20,tireCol:rubber});
      wheel.addCylinder(0,0,z+side*0.068,0.077,0.077,0.012,'z',16,armor);
      wheel.addCylinder(0,0,z+side*0.077,0.041,0.041,0.019,'z',10,light);
      for (let i=0; i<8; i++) {
        const a=i*Math.PI/4;
        wheel.addCylinder(0.058*Math.cos(a),0.058*Math.sin(a),z+side*0.076,
          0.006,0.006,0.009,'z',5,steel,{noCaps:true});
      }
      for (let i=0; i<20; i++) {
        const a=i*Math.PI/10;
        wheel.addBox(0.163*Math.cos(a),0.163*Math.sin(a),z,0.009,0.024,0.096,
          [0.126,0.13,0.128],{rotZ:a,rotX:i%2 ? 0.23 : -0.23});
      }
      for (let i=-2; i<=2; i++) {
        const a=i*0.49;
        flank.addBox(x-0.184*Math.sin(a),0.168+0.184*Math.cos(a),side*0.369,
          0.10,0.021,0.103,armor,{rotZ:a,topCol:light});
      }
    }
    axles.push(new RigNode3D('wheel_axle_'+axles.length,wheel,{
      parent:'hull',pivot:[x,0.168,0],animRole:'wheel_axle'
    }));
  }

  for (const side of [-1,1]) {
    // Driver and commander vision blocks, armored shutters and guard rails.
    const z=side*0.143;
    hull.addCylinder(0.451,0.546,z,0.089,0.098,0.021,'y',12,edge);
    hull.addCylinder(0.451,0.561,z,0.079,0.084,0.012,'y',12,light);
    hull.addBox(0.653,0.529,z,0.042,0.072,0.203,edge,{rotZ:0.44});
    hull.addBox(0.674,0.539,z,0.016,0.046,0.169,glass,{rotZ:0.44,spec:0.82});
    hull.addBox(0.676,0.573,z,0.085,0.013,0.214,light,{rotZ:0.12});
    hull.addCylinder(0.84,0.439,side*0.255,0.033,0.034,0.06,'x',10,edge);
    hull.addCylinder(0.874,0.439,side*0.255,0.023,0.023,0.01,'x',10,[0.56,0.54,0.398]);
    flank.addBox(-0.031,0.383,side*0.384,1.596,0.02,0.045,edge,{topCol:light});
    flank.addBeveledBox(-0.024,0.298,side*0.37,0.184,0.181,0.034,armor,0.012);
    flank.addBeveledBox(-0.024,0.464,side*0.34,0.211,0.156,0.022,armor,0.008,{rotX:-side*0.59});
    for (const dx of [-0.095,0.052]) {
      flank.addCylinder(dx,0.39,side*0.397,0.011,0.011,0.049,'x',6,steel);
    }
    flank.addBox(0.028,0.476,side*0.351,0.057,0.013,0.013,dark);
    for (const dx of [-0.6,-0.22,0.215,0.412]) {
      flank.addCylinder(dx,0.468,side*0.336,0.033,0.04,0.02,'z',10,edge,{rotX:-side*0.59});
      flank.addCylinder(dx,0.477,side*0.349,0.022,0.022,0.009,'z',8,steel,{rotX:-side*0.59});
    }
    for (const dx of [-1,1]) {
      flank.addBox(-0.431+dx*0.033,0.464,side*0.345,0.016,0.096,0.009,mark,
        {rotX:-side*0.61,rotZ:dx*0.58});
    }
    // Recessed engine grilles, mufflers, exhaust lips and rear lights.
    hull.addBox(-0.557,0.546,z,0.388,0.018,0.208,dark);
    for (let i=0;i<12;i++) hull.addBox(-0.731+i*0.032,0.56,z,0.017,0.014,0.197,armor,{rotZ:0.31});
    hull.addCylinder(-0.721,0.48,side*0.323,0.047,0.047,0.296,'x',10,steel);
    hull.addCylinder(-0.895,0.48,side*0.323,0.027,0.027,0.096,'x',10,edge);
    hull.addCylinder(-0.945,0.48,side*0.323,0.019,0.019,0.006,'x',10,dark);
    hull.addBox(-0.924,0.378,side*0.249,0.014,0.038,0.035,[0.44,0.116,0.073]);
    for (const x of [-0.80,-0.65]) hull.addCylinder(x,0.48,side*0.323,0.05,0.05,0.017,'x',10,edge);
  }
  hull.addCylinder(-0.906,0.298,0,0.101,0.105,0.055,'x',16,edge);
  hull.addCylinder(-0.937,0.298,0,0.083,0.083,0.013,'x',16,armor);

  // BPPU. The trunnion carries both weapons and the muzzle attachment.
  turret.addCylinder(0,0.022,0,0.214,0.235,0.044,'y',18,edge);
  turret.addCylinder(0,0.117,0,0.153,0.216,0.155,'y',12,armor);
  turret.addCylinder(0,0.201,0,0.139,0.159,0.018,'y',12,light);
  turret.addBeveledBox(-0.037,0.236,-0.062,0.157,0.091,0.111,edge,0.012);
  turret.addBox(0.044,0.238,-0.062,0.009,0.057,0.076,glass,{spec:0.86});
  turret.addBox(0.024,0.282,-0.062,0.107,0.013,0.12,light);
  for (const side of [-1,1]) {
    turret.addBox(-0.056,0.097,side*0.179,0.154,0.06,0.061,edge);
    for (let i=0; i<3; i++) {
      const x=-0.106+i*0.05, z=side*(0.20-0.012*Math.abs(i-1));
      turret.addCylinder(x,0.151,z,0.021,0.022,0.111,'y',8,steel,{rotX:side*0.47,rotZ:-0.26});
      turret.addCylinder(x+0.013,0.20,z+side*0.026,0.018,0.018,0.009,'y',8,dark,{rotX:side*0.47,rotZ:-0.26});
    }
  }
  gun.addBeveledBox(0.033,0,0,0.184,0.115,0.15,armor,0.024);
  gun.addCylinder(0.23,0,0,0.033,0.045,0.26,'x',10,edge);
  gun.addCylinder(0.564,0,0,0.016,0.023,0.482,'x',12,steel,{spec:0.48,heat:0.86});
  for (const x of [0.161,0.232,0.312,0.349]) gun.addCylinder(x,0,0,0.043,0.043,0.016,'x',10,steel);
  gun.addCylinder(0.809,0,0,0.029,0.028,0.087,'x',10,dark);
  for (const x of [0.782,0.81,0.838]) gun.addCylinder(x,0,0,0.031,0.031,0.013,'x',10,steel);
  gun.addCylinder(0.261,-0.019,0.06,0.009,0.014,0.311,'x',8,dark);
  gun.addCylinder(0.417,-0.019,0.06,0.014,0.014,0.04,'x',8,steel);
  aerial.addCylinder(0,0.265,0,0.003,0.007,0.53,'y',6,steel);
  aerial.addCylinder(0,0.033,0,0.016,0.021,0.066,'y',8,edge);
  return new UnitRig3D('apc', [
    new RigNode3D('hull',hull), ...axles,
    new RigNode3D('flank_armor',flank,{parent:'hull',sectorIdx:1,hideWhenDestroyed:true}),
    new RigNode3D('turret',turret,{parent:'hull',pivot:[0.096,0.536,0],animRole:'turret',sectorIdx:2}),
    new RigNode3D('whip_antenna',aerial,{parent:'turret',pivot:[-0.119,0.17,0.073],animRole:'whip_antenna'}),
    new RigNode3D('barrel',gun,{parent:'turret',pivot:[0.154,0.145,0],animRole:'barrel'})
  ], {muzzleLength:0.853, boundsRadius:1.33, camDist:3.9, camHeight:1.38,
    sectorCenters:[[0.80,0.31,0],[0,0.32,0.4],[0.096,0.65,0],[-0.62,0.40,0]]});
}

// Shared concrete courses, firing ports and overlapping steel roof plates.
// At the outpost the port on +X remains clear for the animated tripod gun.
export function addFortifiedShelter3D(mb, x, z) {
  const concrete = [0.31,0.308,0.264], lip = [0.217,0.232,0.17], steel = [0.146,0.162,0.128];
  for (const sign of [-1,1]) {
    for (let row=0;row<2;row++) {
      for (const half of [-1,1]) {
        const block = shadeCol(concrete,1+0.046*half*sign-0.09*row);
        mb.addBeveledBox(x+sign*0.353,0.091+row*0.178,z+half*0.203,0.103,0.175,0.403,block,0.012);
        if (sign < 0) mb.addBeveledBox(x+half*0.15,0.091+row*0.178,z-0.354,0.296,0.175,0.10,block,0.01);
      }
    }
    for (const corner of [-1,1]) {
      mb.addBox(x+sign*0.35,0.487,z+corner*0.29,0.112,0.269,0.231,concrete);
      mb.addBox(x+sign*0.36,0.493,z+corner*0.16,0.12,0.277,0.034,steel);
    }
    mb.addBox(x+sign*0.36,0.566,z,0.141,0.103,0.326,lip,{rotZ:sign*0.08});
    mb.addBox(x+sign*0.354,0.364,z,0.123,0.021,0.33,steel);
    mb.addBox(x+sign*0.176,0.596,z,0.061,0.047,0.877,steel);
  }
  mb.addBox(x,0.496,z-0.35,0.618,0.281,0.106,lip);
  for (let i=-1;i<2;i++) {
    mb.addBeveledBox(x,0.646,z+i*0.304,0.908,0.061,0.303,lip,0.012,{topCol:shadeCol(lip,1.13)});
    for (const side of [-1,1]) mb.addBox(x+side*0.404,0.679,z+i*0.304,0.032,0.017,0.22,steel);
  }
}

export function addShelterNet3D(mb, x, y, z) {
  const patches = [[0.251,0.28,0.153],[0.135,0.168,0.092],[0.34,0.312,0.204],[0.178,0.205,0.116]];
  const point = (i,j) => {
    const u=i/6-1, v=j/6-1;
    return [x+u*0.491, y+0.025*Math.cos(i*1.3+j*1.7)-0.138*(u**16+v**16), z+v*0.49];
  };
  for (let i=0;i<12;i++) {
    for (let j=0;j<12;j++) {
      const k=(i*37+j*17+i*j*23)%29;
      if (k===0 || k===4 || k===16) continue;
      const a=point(i,j), b=point(i,j+0.96), c=point(i+0.96,j+0.96), d=point(i+0.96,j);
      mb.addQuad(a,b,c,d,patches[k%4],0.02,0.05);
      if (k%3===0) mb.addTri(a,b,[a[0]+0.055,a[1]+0.038,a[2]+0.041],patches[(k+1)%4],0.01,0.05);
    }
  }
}

export class RigNode3D {
  constructor(name, builderOrFloats, opts = {}) {
    this.name = name;
    this.vertices = builderOrFloats instanceof MeshBuilder3D ? builderOrFloats.build() : builderOrFloats;
    this.parent = opts.parent || null; // parent node name
    this.pivot = opts.pivot || [0, 0, 0]; // local offset relative to parent
    this.sectorIdx = opts.sectorIdx ?? -1; // 0..3 Battleships armor sector binding (-1 = core hull)
    this.hideWhenDestroyed = Boolean(opts.hideWhenDestroyed);
    this.animRole = opts.animRole || null; // 'turret' | 'barrel' | 'rotor' | 'radar' | 'flag' | 'hover' | 'squad_soldier'
    this.baseRot = opts.baseRot || [0, 0, 0];
    this.minHpRatio = opts.minHpRatio ?? -1; // Hide individual soldier when squad HP ratio <= minHpRatio (visual casualties!)
    this.soldierIdx = opts.soldierIdx ?? -1;
    this.colShift = opts.colShift || null;   // [dx, dz] shift to form single-file column on bridges & pontoons
    this.basePose = opts.basePose || 'stand';
    this.submeshPart = opts.submeshPart || null; // Stage 5.5: 'torso' | 'legL' | 'legR'
    this.flankSide = opts.flankSide || 0;        // Stage 5.5: -1 (left flanker), +1 (right flanker), 0 (center)
    this.xrayEnemyLegs = Boolean(opts.xrayEnemyLegs); // Stage 5.7: hidden-leg crimson X-ray behind fortification blocks/sandbags
    this.hoverAmp = opts.hoverAmp ?? 0.08;       // Stage 5.7: configurable sinusoidal hover bob amplitude (0 GC)
    this.hipY = opts.hipY ?? null;               // Stage 5.8: per-soldier baked hip height (combat crouch 0.210 vs stand 0.264)
    this.combatCrouch = Boolean(opts.combatCrouch); // Stage 5.8: tactical half-crouch stance flag
  }
}

export class UnitRig3D {
  constructor(id, nodes = [], meta = {}) {
    this.id = id;
    this.nodes = nodes;
    this.meta = meta;
    let totalVerts = 0;
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i]?.vertices) totalVerts += nodes[i].vertices.length / VERTEX_FLOATS;
    }
    this.totalTriangles = Math.round(totalVerts / 3);
    this.sectorCenters = meta.sectorCenters || [
      [0.65, 0.35, 0],
      [0.0, 0.28, 0.55],
      [0.0, 0.72, 0],
      [-0.65, 0.38, 0]
    ];
    this.boundsRadius = meta.boundsRadius || 1.15;
    this.camDist = meta.camDist || 4.0;
    this.camHeight = meta.camHeight || 1.5;

    // Precompute parent indices once so computeNodeMatrices() runs with 0 Map lookups & 0 GC!
    const nameToIdx = new Map();
    for (let i = 0; i < this.nodes.length; i++) {
      nameToIdx.set(this.nodes[i].name, i);
    }
    this._parentIdx = new Int16Array(this.nodes.length);
    for (let i = 0; i < this.nodes.length; i++) {
      const pName = this.nodes[i].parent;
      this._parentIdx[i] = pName && nameToIdx.has(pName) ? nameToIdx.get(pName) : -1;
    }

    // 32-slot pre-allocated matrix ring so up to 32 simultaneous instances of the same rig draw with ZERO GC & ZERO aliasing!
    this._matRingSize = 32;
    this._matRingCursor = 0;
    this._matRing = [];
    this._outMaps = [];
    for (let s = 0; s < this._matRingSize; s++) {
      const slotMats = [];
      const slotMap = new Map();
      for (let i = 0; i < this.nodes.length; i++) {
        const m = new Float32Array(16);
        slotMats.push(m);
        slotMap.set(this.nodes[i].name, m);
      }
      this._matRing.push(slotMats);
      this._outMaps.push(slotMap);
    }
    this._tmpLocal = new Float32Array(16);
    // Pre-allocated per-soldier procedural animation state scratch (8 slots, 0 GC!)
    this._soldierScratch = [];
    for (let k = 0; k < 8; k++) {
      this._soldierScratch.push({
        crouchK: 0,
        kneelK: 0,
        defenseKneelK: 0,
        moveK: 0,
        stridePhase: 0,
        recoilK: 0,
        rifleWeldK: 0,
        throwP: -1,
        launchP: -1,
        flinchK: 0,
        downP: 0,
        isActor: false,
        isMg: false,
        isShield: false,
        breath: 0,
        scanYaw: 0,
        chkEnv: 0,
        woundK: 0,
        vaultK: 0,
        vaultPhase: 0,
        vaultPrepK: 0,
        commandSignalK: 0,
        accelLeanRad: 0,
        brakeRecoilK: 0,
        stepOutK: 0,
        stepOutSide: 1,
        postStopRoleYaw: 0,
        rearCheckActive: false,
        duckK: 0,
        turnAmt: 0,
        sideSign: k % 2 === 0 ? 1 : -1,
        stanceSplay: 0,
        stanceLean: 0,
        stanceYaw: 0,
        stanceStride: 0,
        rpgReadyK: 0,
        walkLegSwingRad: 0,
        flankYawRad: 0,
        hasRigidLegs: false,
        stateTag: 'idle'
      });
    }
  }

  /**
   * Compute hierarchical world matrices for every node given root transform + live animation state.
   * Strictly ZERO GC allocations per call (reuses 32-slot pre-allocated matrix ring).
   */
  computeNodeMatrices(rootMat, anim = {}) {
    const slotIdx = (this._matRingCursor++) & 31;
    const slotMats = this._matRing[slotIdx];
    const out = this._outMaps[slotIdx];
    const tmpLocal = this._tmpLocal;
    const L1 = COMPACT_SOLDIER_METRICS.thighLen;
    const L2 = COMPACT_SOLDIER_METRICS.shinLen;
    const hipY0 = COMPACT_SOLDIER_METRICS.hipY;

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const pIdx = this._parentIdx[i];
      const pMat = pIdx >= 0 ? slotMats[pIdx] : rootMat;
      let tx = n.pivot[0], ty = n.pivot[1], tz = n.pivot[2];
      let rx = n.baseRot[0], ry = n.baseRot[1], rz = n.baseRot[2];
      let sc = 1.0;
      let scY = 1.0;

      const isSoldierRoot = n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge';
      const sIdx = n.soldierIdx >= 0 && n.soldierIdx < 8 ? n.soldierIdx : 0;
      const st = this._soldierScratch[sIdx];

      // ── 1. Soldier Root (Pelvis): computes unified 6-state blend (idle/crouch, move, aim/fire, throw, flinch, down) ──
      if (isSoldierRoot) {
        const sp = Array.isArray(anim.worldSoldierPoses) && n.soldierIdx >= 0
          ? anim.worldSoldierPoses[n.soldierIdx]
          : null;
        const sa = anim.soldierAction && anim.soldierAction.kind ? anim.soldierAction : null;
        const burstShooterCnt = sa && sa.kind === 'burst' ? Math.max(2, Number(sa.shooterCount) || 3) : 1;
        const isActor = Boolean(
          sa && (
            sa.kind === 'burst'
              ? (n.soldierIdx >= 0 && n.soldierIdx < burstShooterCnt)
              : (n.soldierIdx === sa.activeIdx || sa.activeIdx < 0)
          )
        );
        const tSec = anim.timeSec || 0;
        const seed = anim.seed || 1;
        const ph = sIdx * 1.93 + seed * 1.13;
        const entrenchK = typeof anim.entrenchBlend === 'number' ? anim.entrenchBlend : 0;
        const suppressK = typeof anim.suppressBlend === 'number' ? anim.suppressBlend : (anim.isSuppressed ? 1.0 : 0.0);
        const coverK = typeof anim.coverBlend === 'number' ? anim.coverBlend : (anim.inCover ? 1.0 : 0.0);
        const woundK = typeof anim.woundedRatio === 'number' ? anim.woundedRatio : 0;
        const downP = typeof anim.downProgress === 'number'
          ? Math.max(0, Math.min(1, anim.downProgress))
          : (sa && sa.kind === 'down' ? sa.p : 0);

        // Compute smooth blend weights for all 6 procedural states
        const isRunning = Boolean(
          downP <= 0.001 && (
            sp?.isSprinting ||
            (!sp && (anim.isMoving || anim.marchMode === 'bound_pairs' || anim.marchMode === 'shield_advance'))
          )
        );
        const moveK = isRunning
          ? (typeof sp?.strideEnv === 'number' ? sp.strideEnv : (typeof anim.moveBlend === 'number' ? anim.moveBlend : 1.0))
          : 0.0;
        const strideDist = typeof anim.strideDist === 'number' ? anim.strideDist : -1;
        const cadSlot = SOLDIER_RUN_CADENCE_MUL[sIdx & 7];
        const phOffSlot = SOLDIER_RUN_PHASE_OFF[sIdx & 7];
        const spdMul = cadSlot * (woundK > 0.01 ? (1.0 - 0.30 * woundK) : 1.0);
        // Step 4b: Irrational per-soldier phase + cadence spread synced with sp.stridePhase so NO two fighters ever bob or step in lockstep!
        const stridePhase = (sp && Number.isFinite(sp.stridePhase))
          ? sp.stridePhase
          : (strideDist >= 0
              ? (strideDist * 8.8 * spdMul + phOffSlot + seed * 0.53)
              : (tSec * 10.6 * spdMul + phOffSlot + seed * 0.53));

        const isCrouchFlankR = n.basePose === 'crouch_flank_r';
        const isCrouchFlankL = n.basePose === 'crouch_flank_l';
        const isRpgShoulder = n.basePose === 'rpg_shoulder';
        const hasRigidLegs = Boolean(this.meta?.soldierSubmeshCount === 3);
        let crouchK = n.basePose === 'kneel'
          ? 0.90
          : (isCrouchFlankR || isCrouchFlankL)
            ? 0.76
            : isRpgShoulder
              ? 0.34
              : 0.28;
        crouchK = Math.max(crouchK, coverK * 0.74, entrenchK * 0.94, suppressK * 0.96, woundK * 0.44);
        if (sp && !sp.isSprinting && sp.stateTag === 'ready') crouchK = Math.max(crouchK, 0.65);
        if (sa && sa.kind === 'defend') {
          const dp = sa.p;
          const drop = dp < 0.52 ? Math.sin((dp / 0.52) * Math.PI * 0.5) : 1.0 - 0.10 * Math.sin(((dp - 0.52) / 0.48) * Math.PI);
          crouchK = Math.max(crouchK, 0.96 * drop);
        } else if (sa && sa.kind === 'settle') {
          crouchK = Math.max(crouchK, 0.52 * Math.sin(sa.p * Math.PI));
        } else if (sa && sa.kind === 'launch' && isActor) {
          // Slot 3 (RPG, 0.00-1.00s): 0.00-0.25s compact crouch brace -> 0.25-0.55s hold -> 0.55-1.00s smooth recovery
          const lp = sa.p;
          const kL = lp < 0.25
            ? Math.sin((lp / 0.25) * Math.PI * 0.5)
            : lp < 0.55
              ? 1.0
              : Math.max(0, 1 - (lp - 0.55) / 0.45);
          crouchK = Math.max(crouchK, 0.88 * kL);
        } else if (sa && sa.kind === 'burst' && isActor) {
          // Slot 1 (Rifle burst, 0.00-1.00s): 2-3 shooters brace shoulders & weld stocks toward target
          const bp = sa.p;
          const kM = bp < 0.11
            ? Math.sin((bp / 0.11) * Math.PI * 0.5)
            : bp < 0.62
              ? 1.0
              : Math.max(0, 1 - (bp - 0.62) / 0.38);
          crouchK = Math.max(crouchK, 0.66 * kM);
        } else if (sa && (sa.kind === 'throw' || sa.kind === 'launch') && !isActor) {
          crouchK = Math.max(crouchK, 0.68 * Math.sin(sa.p * Math.PI));
        }
        crouchK *= (1.0 - moveK);

        // Recoil impulse (strictly axial backward into shoulder on aim/fire!)
        let recoilK = 0;
        let rifleWeldK = 0;
        if (downP <= 0.001 && !isRunning) {
          if (sa && sa.kind === 'burst') {
            const bp = sa.p;
            // 0.00-0.11s shoulder weld; 0.11-0.59s 4 crisp burst impulses (0.11, 0.23, 0.35, 0.47); 0.59-1.00s recovery
            const weldAmp = isActor ? 1.0 : 0.35;
            rifleWeldK = weldAmp * (bp < 0.11
              ? Math.sin((bp / 0.11) * Math.PI * 0.5)
              : bp < 0.60
                ? 1.0
                : Math.pow(Math.max(0, 1 - (bp - 0.60) / 0.40), 1.4));
            if (bp >= 0.11 && bp <= 0.63) {
              const localT = bp - 0.11;
              const slotLen = 0.12; // 4 crisp impulses across the burst
              const impulseIdx = Math.floor(localT / slotLen);
              if (impulseIdx >= 0 && impulseIdx < 4) {
                const phI = (localT - impulseIdx * slotLen) / slotLen;
                const pulse = phI < 0.22 ? (phI / 0.22) : Math.exp(-((phI - 0.22) / 0.78) * 4.4);
                const activeMask = isActor ? 1.0 : 0.25;
                recoilK = pulse * activeMask;
              }
            }
          } else if (sa && sa.kind === 'launch' && isActor && sa.p >= 0.25 && sa.p <= 0.52) {
            // Slot 3 (RPG): crisp launch ignition recoil at 0.25-0.45s
            const u = (sa.p - 0.25) / 0.27;
            recoilK = Math.sin(Math.min(1, u * 2.2) * Math.PI) * Math.exp(-u * 2.4) * 1.15;
          } else if (anim.recoil > 0.01) {
            recoilK = Math.min(1.2, anim.recoil * 2.2);
          }
        }

        // Flinch impulse (short shoulder knockback on taking damage!)
        let flinchK = 0;
        if (downP <= 0.001) {
          if (sa && sa.kind === 'flinch') {
            const fp = sa.p;
            flinchK = fp < 0.18
              ? Math.sin((fp / 0.18) * Math.PI * 0.5)
              : fp < 0.56
                ? 1.0 - ((fp - 0.18) / 0.38) * 0.14
                : Math.pow(Math.max(0, 1.0 - (fp - 0.56) / 0.44), 1.6) * 0.86;
          }
          if (anim.hitFlinch && anim.hitFlinch.k > 0.01 && (anim.hitFlinch.idx === sIdx || anim.hitFlinch.idx < 0)) {
            flinchK = Math.max(flinchK, Math.min(1.2, anim.hitFlinch.k));
          }
          if (flinchK > 0.01) crouchK = Math.min(1.0, crouchK + 0.36 * flinchK * (1 - moveK));
        }

        const throwP = (downP <= 0.001 && !isRunning && sa && sa.kind === 'throw' && isActor) ? sa.p : -1;
        const launchP = (downP <= 0.001 && !isRunning && sa && sa.kind === 'launch' && isActor) ? sa.p : -1;
        const lungeP = (downP <= 0.001 && !isRunning && sa && sa.kind === 'lunge' && isActor) ? sa.p : -1;

        // Subtle vertical breathing & enemy idle sector scan (ZERO lateral wall lean!)
        const breath = Math.sin(tSec * 1.95 + ph);
        let scanYaw = 0;
        let chkEnv = 0;
        if (downP <= 0.001 && !isRunning && !sa) {
          if (anim.isEnemyIdle) {
            const cad = 0.88 + ((sIdx * 37 + seed * 13) % 7) * 0.045;
            const rawScan = Math.sin(tSec * 0.64 * cad + ph * 0.91);
            scanYaw = rawScan * (0.65 + 0.35 * rawScan * rawScan) * 0.22 * (entrenchK > 0.2 ? 0.55 : 1.0);
            const chkU = (((tSec * cad * 0.145 + ph * 0.19) % 1) + 1) % 1;
            chkEnv = chkU < 0.20 ? Math.sin((chkU / 0.20) * Math.PI) : 0;
          } else if (anim.yawLockedIdle) {
            // Settled player infantry hold rock-steady yaw along locked cover/threat normal (zero fidgeting!)
            scanYaw = 0;
          } else {
            const swayDamp = (entrenchK > 0.2 || (anim.squadAimAlign || 0) > 0.4) ? 0.22 : 1.0;
            scanYaw = Math.sin(tSec * 0.50 + ph * 0.9) * 0.024 * swayDamp;
          }
        }

        // Stage 5.16 Node 1.1 & 1.2: Collected tactical stance (forward torso lean, wide grounded boot splay & stride),
        // distinct low kneeling "Defend" posture (barrels tight on front sector, 0 sandbags), and pinned low suppressed crouch!
        const stanceWeight = downP <= 0.001 ? (1.0 - moveK) : 0.0;
        const defendActionK = (sa && sa.kind === 'defend')
          ? (sa.p < 0.45 ? Math.sin((sa.p / 0.45) * Math.PI * 0.5) : 1.0)
          : 0.0;
        const defenseKneelK = Math.max(entrenchK, defendActionK) * stanceWeight;
        const suppressCrouchK = suppressK * stanceWeight * (1.0 - defenseKneelK * 0.65);
        const kneelK = (n.basePose === 'kneel' && downP <= 0.001) ? (1.0 - moveK) : 0.0;
        const stanceSplay = (isCrouchFlankR || isCrouchFlankL)
          ? (0.058 * stanceWeight)
          : (isRpgShoulder
              ? 0.050 * stanceWeight
              : (kneelK > 0.01 ? 0.054 * kneelK : 0.048 * stanceWeight));
        const lowCovBonus = anim.inLowCoverCrouch ? (0.034 * stanceWeight * (1.0 - defenseKneelK)) : 0.0;
        const stanceLean = ((isCrouchFlankR || isCrouchFlankL)
          ? (0.118 * stanceWeight)
          : (kneelK > 0.01
              ? (0.138 * kneelK)
              : (isRpgShoulder ? 0.102 * stanceWeight : 0.110 * stanceWeight))) + lowCovBonus + 0.085 * suppressCrouchK;
        // Corridor-aware flank yaw: tightened strictly onto target during any active shot/throw, or tightened forward in Defend!
        const passedFlankYaw = (anim.soldierFlankYaw && n.soldierIdx >= 0 && n.soldierIdx < anim.soldierFlankYaw.length)
          ? anim.soldierFlankYaw[n.soldierIdx]
          : 0.0;
        const isCombatEngageAction = Boolean(sa && (sa.kind === 'burst' || sa.kind === 'launch' || sa.kind === 'throw' || sa.kind === 'lunge'));
        const aimTighten = isCombatEngageAction ? 0.98 : (0.72 * defenseKneelK);
        const flankYawRad = (moveK <= 0.01 && downP <= 0.001) ? (passedFlankYaw * stanceWeight * Math.max(0, 1.0 - aimTighten)) : 0.0;
        // Distinct per-fighter shoulder/torso angles in staggered formation (tightened onto target when engaging, 0 wall-facing in narrow corridor!)
        const indivShoulderOff = (!isCombatEngageAction && !anim.narrowCorridor && moveK <= 0.01 && downP <= 0.001)
          ? ([ -0.07, -0.14, 0.15, 0.09, -0.06 ][sIdx % 5] * stanceWeight * (1.0 - 0.55 * defenseKneelK))
          : 0.0;
        const stanceYaw = indivShoulderOff;
        const altSign = (sIdx % 2 === 0) ? 1 : -1;
        const stanceStride = kneelK > 0.01
          ? (n.combatCrouch ? (0.15 * kneelK) : (0.34 * kneelK))
          : isCrouchFlankR
            ? (0.125 * stanceWeight)
            : isCrouchFlankL
              ? (-0.125 * stanceWeight)
              : isRpgShoulder
                ? (0.115 * stanceWeight)
                : (altSign * 0.105 * stanceWeight);
        const rpgReadyK = isRpgShoulder ? stanceWeight : 0.0;
        const effHipY = n.hipY != null ? n.hipY : hipY0;
        let crouchHipDrop = 0;
        if (hasRigidLegs) {
          // Exact rigid-leg ground contact: lowest boot sole/knee stays strictly flush at y = 0.000 (0 sink, 0 floating!)
          // Stage 5.16c Node 3.2 + 5.16h Node 1 + Astra 3: Smooth (1 - moveK) scaling & exact scaled boot footprint!
          if (moveK < 0.995) {
            const extraLowCrouch = ((anim.inLowCoverCrouch ? 0.038 : 0.0) + 0.16 * suppressCrouchK) * stanceWeight * (1.0 - defenseKneelK);
            const stdAbsRz = Math.abs(stanceStride) + (kneelK > 0.01 ? 0.0 : ((0.035 * crouchK + extraLowCrouch) * stanceWeight));
            const effAbsRz = stdAbsRz * (1.0 - defenseKneelK) + 0.48 * defenseKneelK;
            const effAbsRx = stanceSplay * (1.0 - defenseKneelK) + 0.050 * defenseKneelK;
            const effLegSy = (1.0 - 0.08 * suppressCrouchK) * (1.0 - 0.465 * defenseKneelK);
            const baseHipRef = n.combatCrouch ? (COMPACT_SOLDIER_METRICS.crouchHipY || 0.212) : hipY0;
            const sScale = effHipY / Math.max(0.1, baseHipRef);
            const bootFootHalfX = 0.014 * sScale;
            const bootHalfZ = 0.008 * sScale;
            const lowestRelY =
              -(effHipY * effLegSy * Math.cos(effAbsRz) * Math.cos(effAbsRx)) -
              bootFootHalfX * Math.sin(effAbsRz) -
              bootHalfZ * Math.cos(effAbsRz) * Math.sin(effAbsRx);
            crouchHipDrop = Math.max(0, effHipY + lowestRelY) * (1.0 - moveK);
          } else {
            crouchHipDrop = 0;
          }
        } else if (kneelK > 0.01) {
          const thL = 1.28 * kneelK + (0.58 + 0.16 * entrenchK) * crouchK * (1 - kneelK);
          const shL = -1.28 * kneelK - (1.10 + 0.30 * entrenchK) * crouchK * (1 - kneelK);
          const footRelY = -(L1 * Math.cos(thL) + L2 * Math.cos(thL + shL));
          crouchHipDrop = Math.max(0, (hipY0 + footRelY) - 0.016);
        } else {
          const thC = (0.58 + 0.16 * entrenchK) * crouchK;
          const shC = -(1.10 + 0.30 * entrenchK) * crouchK;
          const splayCos = Math.cos(stanceSplay);
          const strideLift = Math.abs(stanceStride) * 0.068;
          const footRelY = -(L1 * Math.cos(thC) + L2 * Math.cos(thC + shC)) * splayCos - strideLift;
          crouchHipDrop = Math.max(0, hipY0 + footRelY);
        }

        const vRaw0 = Math.max(0, Math.min(1, (typeof sp?.vaultK === 'number' ? sp.vaultK : 0) / 0.28));
        const vBlend0 = vRaw0 * vRaw0 * (3 - 2 * vRaw0);
        const walkLegSwingRad = (downP <= 0.001 && moveK > 0.01)
          ? Math.abs(Math.sin(stridePhase) * 0.46 * moveK * (1.0 - vBlend0))
          : 0.0;

        st.crouchK = crouchK;
        st.kneelK = kneelK;
        st.defenseKneelK = defenseKneelK;
        st.suppressCrouchK = suppressCrouchK;
        st.extraLowCrouch = (moveK <= 0.01)
          ? (((anim.inLowCoverCrouch ? 0.038 : 0.0) + 0.16 * suppressCrouchK) * stanceWeight * (1.0 - defenseKneelK))
          : 0.0;
        st.stanceSplay = stanceSplay;
        st.stanceLean = stanceLean;
        st.stanceYaw = stanceYaw;
        st.stanceStride = stanceStride;
        st.rpgReadyK = rpgReadyK;
        st.walkLegSwingRad = walkLegSwingRad;
        st.flankYawRad = flankYawRad;
        st.hasRigidLegs = hasRigidLegs;
        st.moveK = moveK;
        st.stridePhase = stridePhase;
        st.recoilK = recoilK;
        st.rifleWeldK = rifleWeldK;
        st.throwP = throwP;
        st.launchP = launchP;
        st.lungeP = lungeP;
        st.flinchK = flinchK;
        st.downP = downP;
        st.isActor = isActor;
        st.isMg = Boolean(sa?.isMg);
        st.isShield = n.animRole === 'shield_wedge';
        st.breath = breath;
        st.scanYaw = scanYaw;
        st.chkEnv = chkEnv;
        st.woundK = woundK;
        st.vaultK = typeof sp?.vaultK === 'number' ? sp.vaultK : 0;
        st.vaultPhase = typeof sp?.vaultPhase === 'number' ? sp.vaultPhase : 0;
        st.vaultPrepK = typeof sp?.vaultPrepK === 'number' ? sp.vaultPrepK : 0;
        st.commandSignalK = typeof sp?.commandSignalK === 'number' ? sp.commandSignalK : 0;
        st.accelLeanRad = typeof sp?.accelLeanRad === 'number' ? sp.accelLeanRad : 0;
        st.brakeRecoilK = typeof sp?.brakeRecoilK === 'number' ? sp.brakeRecoilK : 0;
        // Stage 5.9 Node 2.1: Tactical step-out on fire (~180..220ms rise & lateral peek ~0.25m from behind corner/block!)
        let stepOutK = 0;
        let stepOutSide = st.sideSign || 1;
        if (downP <= 0.001 && !isRunning && isActor && sa && sa.stepOut && (sa.kind === 'burst' || sa.kind === 'aim_fire' || sa.kind === 'launch')) {
          let spOut = 0;
          if (sa.kind === 'launch') {
            spOut = sa.p < 0.16 ? Math.sin((sa.p / 0.16) * Math.PI * 0.5) : sa.p < 0.72 ? 1.0 : Math.max(0, 1.0 - (sa.p - 0.72) / 0.28);
          } else {
            // Burst / aim_fire: crisp ~200ms step-out bell over active shot window
            const pWin = sa.p < 0.26 ? Math.sin((sa.p / 0.26) * Math.PI * 0.5) : sa.p < 0.52 ? 1.0 : Math.max(0, 1.0 - (sa.p - 0.52) / 0.22);
            spOut = pWin;
          }
          stepOutK = Math.max(0, Math.min(1, spOut));
          stepOutSide = Number.isFinite(sa.stepOutSide) ? sa.stepOutSide : stepOutSide;
        }
        st.stepOutK = stepOutK;
        st.stepOutSide = stepOutSide;
        st.isRpgStepOut = Boolean(sa && sa.kind === 'launch' && isActor);
        // Stage 5.9 Node 1.3 + Stage 5.16c Node 3.2: Post-stop tactical role separation without permanent sideways rifle twist or pelvis kink!
        // Whole soldier root pivots 82% of the check angle while torso leads by only 18% (0 unnatural shoulder/pelvis twist), then settles cleanly forward.
        let postStopRoleYaw = 0;
        let postStopRoleActiveK = 0;
        let rearCheckActive = false;
        if (downP <= 0.001 && !isRunning && !sa && !anim.isEnemyIdle && typeof anim.postStopElapsedSec === 'number' && anim.postStopElapsedSec >= 0) {
          const ps = anim.postStopElapsedSec;
          const openFlanks = !anim.narrowCorridor;
          let roleEnv = 0;
          if (ps >= 0.22 && ps < 0.60) {
            const uF = (ps - 0.22) / 0.38;
            roleEnv = uF * uF * (3 - 2 * uF);
          } else if (ps >= 0.60 && ps < 1.30) {
            roleEnv = 1.0;
          } else if (ps >= 1.30 && ps < 1.80) {
            const uFBack = (ps - 1.30) / 0.50;
            roleEnv = 1.0 - uFBack * uFBack * (3 - 2 * uFBack);
          }
          if (sIdx === 0) {
            postStopRoleYaw = 0.0; // Point/vanguard holds forward sector
          } else if (sIdx === 1 && openFlanks) {
            postStopRoleYaw = -0.58 * stanceWeight * roleEnv; // Right flanker briefly checks ~33 deg sector then settles forward
            postStopRoleActiveK = roleEnv;
          } else if (sIdx === 2 && openFlanks) {
            postStopRoleYaw = 0.60 * stanceWeight * roleEnv;  // Left flanker briefly checks ~34 deg sector then settles forward
            postStopRoleActiveK = roleEnv;
          } else if (sIdx === 3) {
            // Rearguard checks rear sector (~135 deg) with whole-body pivot after stop, then smoothly returns to front!
            let rk = 0;
            if (ps >= 0.22 && ps < 0.62) {
              const uR = (ps - 0.22) / 0.40;
              rk = uR * uR * (3 - 2 * uR);
            } else if (ps >= 0.62 && ps < 1.32) {
              rk = 1.0;
            } else if (ps >= 1.32 && ps < 1.76) {
              const uBack = (ps - 1.32) / 0.44;
              rk = 1.0 - uBack * uBack * (3 - 2 * uBack);
            }
            if (rk > 0.05) rearCheckActive = true;
            postStopRoleYaw = rk * 2.36 * stanceWeight;
            postStopRoleActiveK = rk;
          }
        }
        st.postStopRoleYaw = postStopRoleYaw;
        st.postStopRoleActiveK = postStopRoleActiveK;
        st.rearCheckActive = rearCheckActive;
        // Stage 5.9 Node 2.3 + Stage 5.16 Node 1.2: Instinctive grounded duck on hit/incoming fire (ZERO yellow color tint!)
        st.duckK = (downP <= 0.001 && !isRunning && ((sa && sa.kind === 'flinch') || flinchK > 0.02)) ? flinchK : 0;
        st.turnAmt = typeof anim.squadAimDelta === 'number' ? Math.min(1, Math.abs(anim.squadAimDelta) * 1.35) : 0;
        st.stateTag = downP > 0.01 ? 'down'
          : flinchK > 0.05 ? 'flinch'
          : throwP >= 0 ? 'throw'
          : recoilK > 0.04 || rifleWeldK > 0.04 || launchP >= 0 ? 'aim_fire'
          : moveK > 0.05 ? 'move'
          : crouchK > 0.25 ? 'crouch' : 'idle';

          if (sp) {
          // World-space pose (moving along spline / roof parapet / pickup)
          const sVal = sp.scale ?? 1.0;
          const vRaw = Math.max(0, Math.min(1, (st.vaultK || 0) / 0.24));
          const vBlend = vRaw * vRaw * (3 - 2 * vRaw);
          const sprintW = 1.0 - vBlend;
          const prepDip = (st.vaultPrepK || 0) * 0.032;
          let wyLive = sp.wy - crouchHipDrop * sVal * sprintW - prepDip * sVal;
          let rollLive = (sp.roll || 0) * 0.45;
          let yawLive = (sp.yaw || 0) + scanYaw;
          let pitchLive = (-0.14 * (st.vaultK || 0)) * vBlend + (-0.11 * (st.vaultPrepK || 0)) * sprintW;
          if (!sp.isSprinting && anim.squadAimDelta) yawLive += anim.squadAimDelta;
          if (moveK > 0.01 && sprintW > 0.005) {
            // Step 4b: Desynchronized weighted tactical stride bob (0.041m in 0.025..0.055m), locked to per-soldier stridePhase!
            const bobWave = 0.5 - 0.5 * Math.cos(stridePhase * 2.0);
            wyLive += bobWave * 0.041 * moveK * sprintW * sVal;
            rollLive += Math.sin(stridePhase) * 0.022 * moveK * sprintW;
          }
          if (downP > 0.001) {
            const dropK = Math.min(1, downP / 0.45);
            const foldK = Math.max(0, (downP - 0.30) / 0.70);
            const fEase = foldK * foldK * (3 - 2 * foldK);
            pitchLive = 1.24 * fEase;
            rollLive = st.sideSign * 0.22 * fEase;
            const targetHipY = hipY0 * (1 - dropK) + 0.090 * dropK;
            wyLive = sp.wy + (targetHipY - hipY0 * Math.cos(pitchLive)) * sVal;
            sc = sVal;
            scY = 1.0;
          }
          if (anim.soldierDiagOut && n.soldierIdx >= 0 && n.soldierIdx < anim.soldierDiagOut.length) {
            const d = anim.soldierDiagOut[n.soldierIdx];
            d.active = !sp.hidden;
            d.worldYaw = yawLive;
            d.flankYawRad = 0;
            d.walkLegSwingRad = walkLegSwingRad;
            d.scY = sVal * (1.0 - 0.10 * crouchK - 0.18 * entrenchK + breath * 0.014 + chkEnv * 0.025);
            d.leanLat = 0;
            d.pitchZ = pitchLive + crouchK * 0.12 + chkEnv * 0.09 + breath * 0.012;
          }
          mat4TRS(sp.wx, wyLive, sp.wz, rollLive, yawLive, pitchLive, sVal, sVal, sVal, slotMats[i]);
          continue;
        }

        // Local-space squad pose strictly inside cell cylinder!
        const alignK = typeof anim.squadAimAlign === 'number' ? anim.squadAimAlign : 0;
        const activeEngageAlign = (sa && (sa.kind === 'burst' || sa.kind === 'launch' || sa.kind === 'throw' || sa.kind === 'lunge'))
          ? 0.98
          : (0.42 + 0.30 * defenseKneelK);
        if (alignK > 0.001) ry *= (1.0 - activeEngageAlign * alignK);
        if (Math.abs(flankYawRad) > 0.001 && (st.postStopRoleActiveK || 0) < 0.99) {
          ry = flankYawRad * 0.85 * (1.0 - (st.postStopRoleActiveK || 0));
        }
        if (anim.squadAimDelta) ry += anim.squadAimDelta;
        const roleRootWeight = (1.0 - 0.85 * defenseKneelK);
        ry += (st.postStopRoleYaw || 0) * 0.92 * roleRootWeight + scanYaw;

        if (anim.onBridge && n.colShift) {
          tx += n.colShift[0] * 0.45;
          tz += n.colShift[1] * 0.45;
        } else if (
          moveK <= 0.02 &&
          anim.soldierCoverOffsets &&
          n.soldierIdx >= 0 &&
          (n.soldierIdx * 2 + 1) < anim.soldierCoverOffsets.length &&
          anim.soldierCoverOffsetsActive
        ) {
          // Stage 5.6 Node 3C: Real cover-edge / ruin wall-corner placement inside final tile (0 clump overlap, 0 out-of-tile!)
          tx = anim.soldierCoverOffsets[n.soldierIdx * 2];
          tz = anim.soldierCoverOffsets[n.soldierIdx * 2 + 1];
        } else if (coverK > 0.005) {
          // Tighten slightly inward toward cell center behind cover (zero wall lean!)
          tz *= (1.0 - 0.14 * coverK);
          tx *= (1.0 - 0.08 * coverK);
        }
        // Subtle compact pivot during turn (strictly inside cylinder!)
        if (Math.abs(anim.turnRate || 0) > 0.01) {
          ry += Math.max(-0.08, Math.min(0.08, anim.turnRate * 0.10));
        }

        if (downP > 0.001) {
          // Compact collapse backward onto flat backplate in the center of its own cell:
          // weapon & arms stay ABOVE chest (y >= +0.025 -> ZERO floor clip, ZERO wall clip!)
          const dEase = downP * downP * (3 - 2 * downP);
          const dropU = Math.min(1, downP / 0.42);
          const foldU = Math.max(0, (downP - 0.30) / 0.70);
          const fEase = foldU * foldU * (3 - 2 * foldU);
          tx *= (1.0 - 0.65 * dEase);
          tz *= (1.0 - 0.65 * dEase);
          rz = 1.24 * fEase;
          rx = st.sideSign * 0.20 * fEase;
          const targetHipY = hipY0 * (1 - dropU) + 0.112 * dropU;
          ty = targetHipY - hipY0 * Math.cos(rz);
          tx += hipY0 * Math.sin(rz) * 0.42;
        } else {
          // Grounded vertical crouch drop + per-fighter terrain height conformity + heavy collected stride bob (0 floating in statics!)
          ty -= crouchHipDrop;
          if (anim.soldierGroundDy && n.soldierIdx >= 0 && n.soldierIdx < anim.soldierGroundDy.length) {
            ty += anim.soldierGroundDy[n.soldierIdx];
          }
          if (moveK > 0.01) {
            const bobWaveLocal = 0.5 - 0.5 * Math.cos(stridePhase * 2.0);
            ty += bobWaveLocal * 0.041 * moveK;
            rx += Math.sin(stridePhase) * 0.022 * moveK;
          }
          // Compact lunge stays strictly inside cylinder (<= 0.075u!)
          if (sa && sa.kind === 'lunge' && isActor) {
            const lp = sa.p < 0.42 ? (sa.p / 0.42) : (1 - (sa.p - 0.42) / 0.58);
            tx += 0.072 * lp * lp;
            ry += 0.24 * lp;
          }
          // Subtle axial recoil / flinch duck + Stage 5.16b grounded tactical step-out (0 vertical levitation!)
          if (recoilK > 0.01) tx -= 0.018 * recoilK;
          if (flinchK > 0.01) {
            tx -= 0.020 * flinchK;
            ty -= 0.068 * (st.duckK || 0);
          }
          if (st.stepOutK > 0.005) {
            if (st.isRpgStepOut) {
              tx += 0.24 * st.stepOutK;
              tz += st.stepOutSide * 0.28 * st.stepOutK;
            } else {
              tx += 0.06 * st.stepOutK;
              tz += st.stepOutSide * 0.16 * st.stepOutK;
            }
          }
          if (throwP >= 0) {
            // Stage 5.16b Node 2.1: Thrower steps back on wind-up (0.00-0.19s) then drives weight forward on release (0.19-0.36s)!
            const tCoil = throwP < 0.19 ? Math.sin((throwP / 0.19) * Math.PI * 0.5) : throwP < 0.28 ? (1 - (throwP - 0.19) / 0.09) : 0;
            const tFwd = throwP >= 0.18 && throwP < 0.48 ? Math.sin(((throwP - 0.18) / 0.30) * Math.PI) : 0;
            tx += (-0.055 * tCoil + 0.125 * tFwd);
          }
        }

        if (anim.soldierDiagOut && n.soldierIdx >= 0 && n.soldierIdx < anim.soldierDiagOut.length) {
          const d = anim.soldierDiagOut[n.soldierIdx];
          d.active = true;
          d.worldYaw = (anim.rootBaseYaw || 0) + ry;
          d.flankYawRad = flankYawRad;
          d.walkLegSwingRad = walkLegSwingRad;
          d.scY = (anim.rootScaleY || 1.0) * (1.0 - 0.10 * crouchK - 0.18 * entrenchK + breath * 0.014 + chkEnv * 0.025);
          d.leanLat = 0;
          d.pitchZ = rz + crouchK * 0.12 + chkEnv * 0.09 + breath * 0.012;
        }
      } else if (n.animRole === 'soldier_torso') {
        // ── 2. Articulated Torso + Pelvis + Plate Carrier + Helmet + Tucked Arms & Weapon ──
        if (st.downP > 0.001) {
          const fU = Math.max(0, (st.downP - 0.30) / 0.70);
          rz -= 0.14 * fU; // head & chest stay lifted slightly above asphalt
        } else {
          const dkT = st.defenseKneelK || 0;
          ty += st.breath * 0.0034 * (1.0 - 0.5 * dkT) - 0.016 * dkT;
          scY *= (1.0 + st.breath * 0.010) * (1.0 - 0.05 * dkT);
          // Collected forward combat lean + kneeling Defense brace (kneel = 66..72% of standing, defendHeightDropRatio >= 0.25!)
          rz -= (0.036 * st.crouchK + 0.075 * st.woundK + st.stanceLean) * (1.0 - 0.65 * dkT) + 0.155 * dkT + 0.10 * (st.vaultPrepK || 0);
          ry += st.stanceYaw + (st.postStopRoleYaw || 0) * 0.08 * (1.0 - 0.85 * dkT);
          rx += st.sideSign * 0.035 * st.woundK;
          if ((st.commandSignalK || 0) > 0.01) {
            // Commander raises chest/arm slightly to wave squad forward during 135ms pre-launch micro-pause!
            rz += 0.10 * st.commandSignalK;
            ry -= 0.14 * st.commandSignalK;
            ty += 0.014 * st.commandSignalK;
          }
          // Enemy idle subtle weapon-check nod
          if (st.chkEnv > 0.005) {
            rz -= 0.065 * st.chkEnv;
            ry -= 0.06 * st.chkEnv;
          }
          // Step 4b Node 2: Expressive tactical sprint forward pitch (~12.2 deg inside 8..14 deg) & tight chest weapon carry!
          if (st.moveK > 0.01) {
            const runSin = Math.sin(st.stridePhase);
            const runCos = Math.cos(st.stridePhase);
            const pump2 = Math.sin(st.stridePhase * 2.0);
            rz -= (0.196 + (st.accelLeanRad || 0) * 0.18 + pump2 * 0.018) * st.moveK;
            rz += 0.05 * (st.brakeRecoilK || 0);
            ry -= runSin * 0.074 * st.moveK;
            rx += runSin * 0.026 * st.moveK;
            tz += runCos * 0.006 * st.moveK;
          }
          // Aim / Fire (Slot 1 А3) + Stage 5.9 step-out recoil kick back
          if (st.rifleWeldK > 0.005) {
            ry -= 0.14 * st.rifleWeldK;
            rz -= 0.055 * st.rifleWeldK;
          }
          if (st.recoilK > 0.005) {
            rz += (0.092 + (st.stepOutK || 0) * 0.09) * st.recoilK;
            ry -= 0.052 * st.recoilK;
          }
          // Launch (Slot 3 RPG): level shoulder-mounted launcher brace aimed dead-on at target!
          if (st.launchP >= 0 && st.hasRigidLegs) {
            const lp = st.launchP;
            const up = lp < 0.22
              ? Math.sin((lp / 0.22) * Math.PI * 0.5)
              : lp < 0.62
                ? 1.0
                : Math.pow(Math.max(0, 1 - (lp - 0.62) / 0.38), 1.3);
            rz += 0.20 * up;
          }
          // Throw (Slot 2 Г3, 0.00-1.00s): full readable shoulder/torso wind-up back (0.00-0.19s) -> forward whip release at p=0.26 -> settle!
          if (st.throwP >= 0) {
            const p = st.throwP;
            if (p < 0.19) {
              const u = p / 0.19;
              const s = u * u * (3 - 2 * u);
              ry -= 0.48 * s;
              rz += 0.16 * s;
            } else if (p < 0.35) {
              const u = (p - 0.19) / 0.16;
              const d = u * u * (3 - 2 * u);
              ry += -0.48 * (1 - d) + 0.32 * d;
              rz += 0.16 * (1 - d) - 0.24 * d;
            } else {
              const u = Math.min(1, (p - 0.35) / 0.50);
              const rec = (1 - u) * (1 - u);
              ry += 0.32 * rec;
              rz -= 0.24 * rec;
            }
          }
          // Flinch / Stage 5.9 instinctive low duck under incoming ambush/OP fire (350..500ms)
          if (st.flinchK > 0.005) {
            if ((st.duckK || 0) > 0.05) {
              rz -= 0.24 * st.duckK; // instinctive forward duck lower behind concrete block!
              ty -= 0.022 * st.duckK;
            } else {
              rz += 0.22 * st.flinchK;
            }
            ry += st.sideSign * 0.18 * st.flinchK;
            rx += st.sideSign * 0.08 * st.flinchK;
          }
          // Lunge (Stage 4B Knife Fiber Cut): crisp forward torso lean & slash twist strictly inside cell cylinder!
          if (st.lungeP >= 0) {
            const p = st.lungeP;
            if (p < 0.26) {
              const u = p / 0.26;
              const s = u * u * (3 - 2 * u);
              ry -= 0.28 * s;
              rz -= 0.08 * s;
            } else if (p < 0.56) {
              const u = (p - 0.26) / 0.30;
              const d = u * u * (3 - 2 * u);
              ry += -0.28 * (1 - d) + 0.36 * d;
              rz -= 0.08 + 0.10 * Math.sin(u * Math.PI);
            } else {
              const u = Math.min(1, (p - 0.56) / 0.44);
              const rec = (1 - u) * (1 - u);
              ry += 0.36 * rec;
              rz -= 0.08 * rec;
            }
          }
        }
      } else if (n.animRole === 'soldier_arm_r' || n.animRole === 'soldier_arm_l') {
        // ── 3. Two-Segment Arms & Tucked Weapon / Ballistic Shield ──
        const isRight = n.animRole === 'soldier_arm_r';
        if (st.downP > 0.001) {
          const fU = Math.max(0, (st.downP - 0.28) / 0.72);
          rz -= (isRight ? 0.18 : 0.12) * fU; // arms rest cleanly across chest above ground
          rx += (isRight ? -0.10 : 0.10) * fU;
        } else {
          // Subtle breathing micro-settle + baked RPG-7 shoulder brace / flanker shoulder-weld
          rz += st.breath * 0.012;
          if (st.rpgReadyK > 0.01) {
            rz += (isRight ? 0.16 : 0.10) * st.rpgReadyK;
            if (isRight) tx -= 0.008 * st.rpgReadyK;
          } else if (st.stanceLean > 0.01) {
            // Low flanker half-crouch: rifle tucked tightly into shoulder pocket
            rz += (isRight ? 0.07 : 0.05) * (st.stanceLean / 0.12);
            tx -= (isRight ? 0.008 : 0.004) * (st.stanceLean / 0.12);
          }
          // Move: compact tucked chest-carry bob (ZERO wide swings!)
          if (st.moveK > 0.01) {
            const armBob = Math.sin(st.stridePhase) * (isRight ? 1 : -1);
            rz += armBob * 0.055 * st.moveK - 0.04 * st.moveK;
          }
          // Aim / Fire (Slot 1 А3): crisp shoulder-weld lift (0.00-0.12s) + strict axial backward recoil into shoulder!
          if (st.rifleWeldK > 0.005) {
            tx -= (isRight ? 0.014 : 0.008) * st.rifleWeldK;
            rz += (isRight ? 0.075 : 0.055) * st.rifleWeldK;
          }
          if (st.recoilK > 0.005) {
            tx -= (isRight ? 0.030 : 0.020) * st.recoilK;
            rz += (isRight ? 0.118 : 0.074) * st.recoilK;
          }
          // Launch (Slot 3 RPG, 0.00-1.00s): 0.00-0.25s mount RPG-7 on right shoulder -> 0.25-0.45s fire brace -> 0.45-1.00s lower smoothly
          if (st.launchP >= 0) {
            const p = st.launchP;
            const up = p < 0.25
              ? Math.sin((p / 0.25) * Math.PI * 0.5)
              : p < 0.45
                ? 1.0
                : Math.pow(Math.max(0, 1 - (p - 0.45) / 0.55), 1.3);
            rz += (isRight ? 0.34 : 0.22) * up;
            if (isRight) tx -= 0.012 * up;
          }
          // Throw (Slot 2 Г3, 0.00-1.00s): compact elbow-tucked overhand release at p = 0.28 strictly inside cell cylinder -> smooth return!
          if (st.throwP >= 0) {
            const p = st.throwP;
            if (isRight) {
              if (p < 0.17) {
                const u = p / 0.17;
                const s = u * u * (3 - 2 * u);
                rz += 1.08 * s;
                ry -= 0.18 * s;
                rx -= 0.14 * s;
              } else if (p < 0.30) {
                const u = (p - 0.17) / 0.13;
                const d = u * u * (3 - 2 * u);
                rz += 1.08 * (1 - d) - 0.20 * d;
                ry += -0.18 * (1 - d) + 0.10 * d;
                rx -= 0.14 * (1 - d);
              } else {
                const u = Math.min(1, (p - 0.30) / 0.54);
                const rec = (1 - u) * (1 - u);
                rz -= 0.20 * rec;
                ry += 0.10 * rec;
              }
            } else {
              // Support arm stays tucked close to chest (zero wall poke!)
              const brace = p < 0.45 ? Math.sin((p / 0.45) * Math.PI) : 0;
              rz -= 0.10 * brace;
            }
          }
          // Flinch: shoulder-jolt arm reaction
          if (st.flinchK > 0.005) {
            tx -= 0.016 * st.flinchK;
            rz += (isRight ? 0.18 : 0.14) * st.flinchK;
          }
          // Lunge (Stage 4B Knife Fiber Cut): sharp tactical knife arm slash across the taut optical fiber!
          if (st.lungeP >= 0) {
            const p = st.lungeP;
            if (isRight) {
              if (p < 0.26) {
                const u = p / 0.26;
                const s = u * u * (3 - 2 * u);
                rz += 0.68 * s;
                ry -= 0.32 * s;
                rx -= 0.16 * s;
              } else if (p < 0.56) {
                const u = (p - 0.26) / 0.30;
                const d = u * u * (3 - 2 * u);
                rz += 0.68 * (1 - d) - 0.28 * d;
                ry += -0.32 * (1 - d) + 0.42 * d;
                rx += -0.16 * (1 - d) + 0.18 * d;
                tx += 0.028 * Math.sin(u * Math.PI);
              } else {
                const u = Math.min(1, (p - 0.56) / 0.44);
                const rec = (1 - u) * (1 - u);
                rz -= 0.28 * rec;
                ry += 0.42 * rec;
                rx += 0.18 * rec;
              }
            } else {
              const brace = p < 0.60 ? Math.sin((p / 0.60) * Math.PI) : 0;
              rz -= 0.14 * brace;
            }
          }
        }
      } else if (n.animRole === 'soldier_leg_l' || n.animRole === 'soldier_leg_r') {
        // ── 4. Stage 5.5 Hip-Pivoted Legs (`legL` / `legR`): antiphase walking swing (>=0.35 rad) -> baked combat stance at idle (idleLegSwingRad = 0)! ──
        const sign = n.animRole === 'soldier_leg_l' ? 1 : -1;
        if (st.downP > 0.001) {
          const dU = Math.min(1, st.downP / 0.42);
          const fU = Math.max(0, (st.downP - 0.30) / 0.70);
          if (st.hasRigidLegs) {
            // Keep whole leg lifted cleanly horizontal above asphalt (root rz=1.24 + leg rz=0.35 -> y >= +0.025!)
            rz += 0.32 * dU * (1 - fU) + 0.35 * fU + sign * 0.04 * fU;
          } else {
            rz += 0.56 * dU * (1 - fU) + 0.38 * fU + sign * 0.06 * fU;
          }
        } else if ((st.vaultK || 0) > 0.002 || st.moveK > 0.01) {
          // Stage 5.16c Node 3.2: Restrained heavy tactical run stride (no cartoon scissor-kick, no lateral splay) & grounded barrier step-over!
          const vRawL = Math.max(0, Math.min(1, (st.vaultK || 0) / 0.24));
          const vBlendL = vRawL * vRawL * (3 - 2 * vRawL);
          const sprintWL = 1.0 - vBlendL;
          const asymMul = (st.woundK > 0.01 && sign < 0) ? (1.0 - 0.40 * st.woundK) : 1.0;
          const phS = Math.sin(st.stridePhase) * sign;
          const swingAmp = phS >= 0 ? 0.48 : 0.42;
          const swingRz = st.moveK > 0.01 ? (phS * asymMul * swingAmp * st.moveK) : 0;
          const kneeDriveLiftY = st.moveK > 0.01 ? (Math.max(0, phS) * 0.014 * st.moveK * sprintWL) : 0;
          const kneeDriveFwdX = st.moveK > 0.01 ? (Math.max(0, phS) * 0.008 * st.moveK * sprintWL) : 0;
          const leadWave = Math.sin(st.vaultPhase * Math.PI);
          const trailWave = Math.sin(Math.max(0, st.vaultPhase - 0.16) * Math.PI);
          const tuckRz = (sign > 0 ? (0.24 + 0.12 * leadWave) : (0.10 + 0.12 * trailWave)) * (st.vaultK || 0);
          ty += kneeDriveLiftY;
          tx += kneeDriveFwdX;
          rz += swingRz * sprintWL + tuckRz * vBlendL;
          rx -= sign * (0.012 * Math.max(0, phS) * st.moveK * sprintWL + 0.025 * (st.vaultK || 0) * vBlendL);
        } else if (st.hasRigidLegs) {
          // Stopped: smoothly settled into collected combat stance, pinned suppressed crouch, OR compact low Defense crouch (idleLegSwingRad === 0!)
          const dk = st.defenseKneelK || 0;
          const supK = st.suppressCrouchK || 0;
          const extraLow = st.extraLowCrouch || 0;
          const baseRz = st.kneelK > 0.01
            ? (sign * st.stanceStride)
            : (sign * (st.stanceStride + 0.035 * st.crouchK + extraLow));
          const baseRx = st.stanceSplay > 0.005 ? (-sign * st.stanceSplay) : 0;
          if (dk > 0.005) {
            const kneelRz = sign > 0 ? 0.48 : -0.52;
            const kneelRx = -sign * 0.050;
            rz += baseRz * (1.0 - dk) + kneelRz * dk;
            rx += baseRx * (1.0 - dk) + kneelRx * dk;
            scY *= (1.0 - 0.08 * supK) * (1.0 - 0.465 * dk);
          } else {
            rz += baseRz;
            rx += baseRx;
            if (supK > 0.005) scY *= (1.0 - 0.08 * supK);
          }
        } else {
          if (st.kneelK > 0.01) {
            const k = st.kneelK;
            const stdRz = 0.58 * st.crouchK + sign * 0.08 * (1 - st.crouchK * 0.5);
            const kneelRz = sign > 0 ? 1.28 : -0.20;
            rz += kneelRz * k + stdRz * (1 - k);
          } else {
            rz += 0.58 * st.crouchK + sign * (0.08 * (1 - st.crouchK * 0.5) + st.stanceStride);
            if (st.stanceSplay > 0.005) rx -= sign * st.stanceSplay;
          }
          if (st.turnAmt > 0.08) {
            const turnPh = (anim.timeSec || 0) * 13.0 + sIdx * 1.4;
            rz += Math.sin(turnPh) * sign * 0.16 * st.turnAmt;
          }
        }
      } else if (n.animRole === 'soldier_shin_l' || n.animRole === 'soldier_shin_r') {
        // ── 5. Articulated Shins & Grounded Boots (exact counter-bend keeps soles flat at y = 0.000!) ──
        const sign = n.animRole === 'soldier_shin_l' ? 1 : -1;
        if (st.downP > 0.001) {
          const dU = Math.min(1, st.downP / 0.42);
          const fU = Math.max(0, (st.downP - 0.30) / 0.70);
          // Counter-bend during buckle, then rest shins/boots cleanly above floor (world angle ~ 1.24 rad -> boot >= +0.02m!)
          rz -= 1.08 * dU * (1 - fU) + 0.32 * fU;
        } else if ((st.vaultK || 0) > 0.002 || st.moveK > 0.01) {
          const vRawS = Math.max(0, Math.min(1, (st.vaultK || 0) / 0.24));
          const vBlendS = vRawS * vRawS * (3 - 2 * vRawS);
          const sprintWS = 1.0 - vBlendS;
          const swing = Math.sin(st.stridePhase) * sign;
          const lift = Math.max(0, Math.cos(st.stridePhase + (sign > 0 ? 0 : Math.PI)));
          const runShinRz = st.moveK > 0.01 ? -((0.14 + Math.max(0, -swing) * 0.54 + lift * 0.24) * st.moveK) : 0;
          const vaultShinRz = -0.68 * (st.vaultK || 0);
          rz += runShinRz * sprintWS + vaultShinRz * vBlendS;
        } else {
          if (st.kneelK > 0.01) {
            // Left shin vertical (-1.28 rad -> front boot flat at y = 0.000), right shin flat back (-1.24 rad -> rear knee & boot grounded on asphalt!)
            const k = st.kneelK;
            const stdRz = -(1.10 * st.crouchK + (sign < 0 ? 0.10 : 0.04) * (1 - st.crouchK * 0.5));
            const kneelRz = sign > 0 ? -1.28 : -1.24;
            rz += kneelRz * k + stdRz * (1 - k);
          } else {
            // Exact inverse knee counter-angle for grounded vertical crouch + boot counter-splay so soles sit flat!
            rz -= 1.10 * st.crouchK + (sign < 0 ? 0.10 : 0.04) * (1 - st.crouchK * 0.5) + sign * st.stanceStride * 0.65;
            if (st.stanceSplay > 0.005) rx += sign * st.stanceSplay * 0.65;
          }
        }
      } else if (n.animRole === 'turret') {
        // Local forward is +X. Only the authored rest rotation precedes world aim.
        ry += Number.isFinite(anim.turretYaw) ? anim.turretYaw : 0;
        if (anim.turretPopped) {
          ty += 0.28;
          rx += 0.32;
          rz += 0.26;
        }
      } else if (n.animRole === 'barrel') {
        rz += Number.isFinite(anim.barrelPitch) ? anim.barrelPitch : 0;
        tx -= Number.isFinite(anim.recoil) ? Math.max(0,anim.recoil) : 0;
      } else if (n.animRole === 'wheel_axle') {
        rz -= anim.wheelSpinRad || 0;
      } else if (n.animRole === 'track_scroll') {
        if (anim.wheelSpinRad) {
          const cyc = (((anim.wheelSpinRad * 0.088) % 0.12) + 0.12) % 0.12;
          tx += cyc - 0.06;
        }
      } else if (n.animRole === 'rotor') {
        ry += (anim.timeSec || 0) * 24.0;
      } else if (n.animRole === 'radar') {
        if (anim.isMoving) {
          const dp = anim.deployProgress || 0;
          ty -= 0.24 * (1 - dp);
          ry += dp * (anim.timeSec || 0) * 2.4;
        } else {
          ry += (anim.timeSec || 0) * 2.4;
        }
      } else if (n.animRole === 'stabilizer_jacks') {
        const ext = anim.jacksDeployed ? 1.0 : (anim.deployProgress || 0);
        ty -= 0.055 * ext;
      } else if (n.animRole === 'supply_tailgate') {
        const openP = anim.tailgateOpen ? 1.0 : (anim.deployProgress || 0);
        rz += 1.32 * openP;
      } else if (n.animRole === 'mortar_baseplate') {
        const lp = anim.mortarLoadPhase;
        if (typeof lp === 'number' && lp >= 0.62) {
          const kick = Math.sin(Math.min(1, (lp - 0.62) / 0.34) * Math.PI);
          ty -= 0.062 * kick;
          rz += 0.09 * kick;
        }
      } else if (n.animRole === 'mortar_arms') {
        const lp = anim.mortarLoadPhase;
        if (typeof lp === 'number' && lp >= 0) {
          if (lp < 0.48) {
            const u = lp / 0.48;
            rz += 0.42 * u;
          } else {
            const u = Math.min(1, (lp - 0.48) / 0.24);
            tx -= 0.14 * u;
            ty += 0.12 * u;
            rz += 0.42 + 0.85 * u;
          }
        }
      } else if (n.animRole === 'mortar_loader') {
        const lp = anim.mortarLoadPhase;
        if (typeof lp === 'number' && lp >= 0) {
          if (lp < 0.48) {
            const u = lp / 0.48;
            tx += 0.16 * u;
            tz -= 0.14 * u;
            rz -= 0.14 * u;
          } else {
            const u = Math.min(1, (lp - 0.48) / 0.26);
            tx -= 0.10 * u;
            ty -= 0.21 * u;
            rz -= 0.36 * u;
          }
        } else if (anim.deployProgress > 0) {
          ty -= 0.12 * Math.sin(anim.deployProgress * Math.PI);
        }
      } else if (n.animRole === 'mortar_bomb_hand') {
        const lp = anim.mortarLoadPhase;
        if (typeof lp === 'number' && lp >= 0) {
          if (lp < 0.44) {
            const u = lp / 0.44;
            tx += 0.18 * u;
            ty += 0.22 * u;
            rz -= 0.38 * u;
            sc = 1.08;
          } else if (lp < 0.62) {
            const u = (lp - 0.44) / 0.18;
            tx += 0.18 - 0.10 * u;
            ty += 0.22 - 0.56 * u;
            rz -= 0.38;
            sc = Math.max(0.001, 1.08 * (1 - u));
          } else {
            sc = 0.001;
          }
        } else {
          tx = 0.14;
          ty = 0.36;
          sc = 0.82;
        }
      } else if (n.animRole === 'hover') {
        ty += Math.sin((anim.timeSec || 0) * 3.8 + (anim.seed || 0)) * (n.hoverAmp ?? 0.08);
      } else if (n.animRole === 'flag') {
        ry += Math.sin((anim.timeSec || 0) * 4.5) * 0.14;
      } else if (n.animRole === 'whip_antenna') {
        const tS = anim.timeSec || 0;
        const sd = anim.seed || 1;
        const slewVel = Math.max(-1.6, Math.min(1.6, anim.turretAngularVel || 0));
        const imp = Math.max(0, Math.min(1.5, anim.antennaImpulse || 0));
        const idleFlutter = Math.sin(tS * 5.6 + sd * 1.9) * 0.032 + Math.sin(tS * 12.8 + sd) * 0.012;
        const dampOsc = imp > 0.005 ? (Math.sin(tS * 14.5 + sd * 0.7) * 0.28 * imp) : 0;
        rx += idleFlutter + slewVel * 0.19 + dampOsc * 0.45;
        rz += Math.cos(tS * 4.4 + sd * 1.3) * 0.026 - dampOsc;
      } else if (n.animRole === 'squad_pair_a' || n.animRole === 'squad_pair_b') {
        if (anim.marchMode === 'bound_pairs') {
          const ph = (anim.marchPhase || 0) * 7.2 + (n.animRole === 'squad_pair_b' ? 0.65 : 0);
          scY *= 1.0 - Math.abs(Math.sin(ph)) * 0.024;
          rz -= 0.10;
          rx += Math.sin(ph) * 0.04;
        }
      }

      mat4TRS(tx, ty, tz, rx, ry, rz, sc, sc * scY, sc, tmpLocal);
      mat4Mul(pMat, tmpLocal, slotMats[i]);
    }
    return out;
  }
}

// ── Managed GPU VBO Cache (Zero Leaks) ────────────────────────────────────

export class MeshGpuCache {
  constructor(gl) {
    this.gl = gl;
    this._map = new Map();
  }

  get bufferCount() {
    return this._map.size;
  }

  upload(key, floatData, usage = null) {
    const gl = this.gl;
    if (!gl || !floatData || !floatData.length) return null;
    const glUsage = usage || gl.STATIC_DRAW;
    const prev = this._map.get(key);
    if (prev) {
      gl.bindBuffer(gl.ARRAY_BUFFER, prev.buf);
      gl.bufferData(gl.ARRAY_BUFFER, floatData, glUsage);
      prev.count = floatData.length / VERTEX_FLOATS;
      return prev;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, floatData, glUsage);
    const entry = { buf, count: floatData.length / VERTEX_FLOATS };
    this._map.set(key, entry);
    return entry;
  }

  getOrUpload(key, floatDataOrFn) {
    const existing = this._map.get(key);
    if (existing) return existing;
    const data = typeof floatDataOrFn === 'function' ? floatDataOrFn() : floatDataOrFn;
    return this.upload(key, data);
  }

  deleteKey(key) {
    const entry = this._map.get(key);
    if (entry && this.gl) {
      this.gl.deleteBuffer(entry.buf);
    }
    this._map.delete(key);
  }

  deletePrefix(prefix) {
    for (const key of Array.from(this._map.keys())) {
      if (key.startsWith(prefix)) this.deleteKey(key);
    }
  }

  disposeAll() {
    if (this.gl) {
      for (const entry of this._map.values()) {
        this.gl.deleteBuffer(entry.buf);
      }
    }
    this._map.clear();
  }
}

/**
 * Lightweight procedural crow silhouette meshes (matte charcoal body + hinged L/R wing blades).
 * Baked once at WebGL init; reuses existing PBR shader pass (0 new shaders, 0 new samplers, 0 GC in render()!).
 */
export function buildCrowMeshes3D() {
  const featherDark = [0.048, 0.050, 0.060];
  const featherTip = [0.072, 0.074, 0.086];
  const beakCol = [0.115, 0.105, 0.095];

  const bodyMb = new MeshBuilder3D();
  // Streamlined torso (+X forward)
  bodyMb.addBox(0.0, 0.0, 0.0, 0.22, 0.085, 0.088, featherDark, { taperTopX: 0.72, taperTopZ: 0.78, spec: 0.08 });
  // Head & pointed beak (+X)
  bodyMb.addBox(0.13, 0.028, 0.0, 0.082, 0.068, 0.064, featherDark, { taperTopX: 0.80, spec: 0.09 });
  bodyMb.addBox(0.20, 0.022, 0.0, 0.078, 0.028, 0.024, beakCol, { taperTopX: 0.25, taperTopZ: 0.30, spec: 0.14 });
  // Fanned wedge tail (-X)
  bodyMb.addBox(-0.17, -0.008, 0.0, 0.14, 0.016, 0.11, featherTip, { taperTopX: 0.85, spec: 0.07 });

  const buildWing = (sideSign) => {
    const wMb = new MeshBuilder3D();
    // Inner arm extending from shoulder hinge (0,0,0) along ±Z
    wMb.addBox(0.01, 0.0, sideSign * 0.11, 0.135, 0.016, 0.22, featherDark, { spec: 0.07 });
    // Swept outer primary feather tip
    wMb.addBox(-0.025, -0.004, sideSign * 0.28, 0.095, 0.012, 0.18, featherTip, { taperTopZ: 0.45, spec: 0.06 });
    return wMb.build();
  };

  return {
    body: bodyMb.build(),
    wingL: buildWing(-1),
    wingR: buildWing(1)
  };
}

/**
 * Persistent 3D sculpted ground crater rim overlay mesh (baked once at WebGL init as 'prim:crater_rim'):
 * Deep charred pit floor + 8 upturned ragged asphalt/concrete rim chunks & spalled gravel blocks.
 * Reuses existing PBR shader pass (0 new shaders, 0 new samplers, 0 GC in render()!).
 */
export function buildCraterRimMesh3D() {
  const mb = new MeshBuilder3D();
  const charCore = [0.022, 0.020, 0.024];
  const ashRing = [0.145, 0.138, 0.132];
  const chunkDark = [0.12, 0.125, 0.135];
  const chunkStone = [0.26, 0.25, 0.23];

  // Deep charred central blast pit & crushed gravel/soot lip
  mb.addCylinder(0, 0.012, 0, 0.46, 0.52, 0.016, 'y', 10, charCore, { spec: 0.06 });
  mb.addCylinder(0, 0.020, 0, 0.60, 0.68, 0.014, 'y', 10, ashRing, { spec: 0.10 });

  // 8 irregular upturned broken asphalt/earth rim slabs around crater perimeter
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (i % 2 === 0 ? 0.12 : -0.09);
    const r = 0.52 + (i % 3) * 0.045;
    const w = 0.24 + (i % 2) * 0.07;
    const h = 0.068 + (i % 3) * 0.026;
    const d = 0.17 + ((i + 1) % 2) * 0.05;
    mb.addBox(Math.cos(a) * r, 0.038 + h * 0.32, Math.sin(a) * r, w, h, d, i % 2 === 0 ? chunkDark : chunkStone, {
      rotY: -a + 0.35, rotZ: 0.26 + (i % 3) * 0.08, spec: 0.16
    });
  }
  // 6 outer thrown rubble & shattered concrete clods fanning outward from the blast lip
  for (let j = 0; j < 6; j++) {
    const a = (j / 6) * Math.PI * 2 + 0.31;
    const r = 0.74 + (j % 3) * 0.08;
    const sh = 0.026 + (j % 2) * 0.018;
    mb.addBox(Math.cos(a) * r, sh * 0.5 + 0.010, Math.sin(a) * r, 0.10 + (j % 2) * 0.05, sh, 0.08 + (j % 3) * 0.03, j % 2 === 0 ? chunkStone : chunkDark, {
      rotY: a * 1.4, rotZ: (j % 2 === 0 ? 0.18 : -0.20), spec: 0.12
    });
  }
  return mb.build();
}

/**
 * Persistent 3D building facade shell-breach overlay mesh (baked once at WebGL init as 'prim:facade_breach'):
 * Centered at local origin facing +X outward wall normal so mat4TRS(..., rotY = atan2(-nz, nx)) seats flush on any facade!
 * Deep pitch-black interior hole + shattered red-brick & broken concrete spall rim + 3 bent rebar rods + blast soot plume.
 */
export function buildFacadeBreachMesh3D() {
  const mb = new MeshBuilder3D();
  const voidCol = [0.018, 0.020, 0.026];
  const sootCol = [0.045, 0.042, 0.046];
  const brickCol = [0.35, 0.21, 0.17];
  const concCol = [0.29, 0.30, 0.31];
  const rebarCol = [0.26, 0.15, 0.11];

  // Irregular jagged dark breach cavity (two overlapping angled plates flush on exterior wall)
  mb.addBox(0.024, 0.0, 0.0, 0.034, 0.52, 0.56, voidCol, { spec: 0.03 });
  mb.addBox(0.028, 0.03, -0.04, 0.030, 0.42, 0.46, voidCol, { rotX: 0.42, spec: 0.03 });
  // Upward charred blast soot plume licking above top edge of shell hole
  mb.addBox(0.018, 0.40, 0.0, 0.016, 0.38, 0.48, sootCol, { taperTopZ: 0.42, spec: 0.04 });

  // 8 jagged broken brick & concrete spall chunks ringing the blown-out opening
  const rimPts = [
    [0.042,  0.26, -0.24, 0.12, 0.16, 0.32, true],
    [0.046,  0.29,  0.04, 0.11, 0.18, -0.24, false],
    [0.044,  0.22,  0.26, 0.13, 0.15, 0.45, true],
    [0.048, -0.02,  0.30, 0.15, 0.12, -0.18, false],
    [0.045, -0.24,  0.24, 0.12, 0.17, 0.28, true],
    [0.042, -0.28, -0.02, 0.11, 0.20, -0.15, false],
    [0.046, -0.22, -0.26, 0.13, 0.16, 0.38, true],
    [0.044,  0.02, -0.30, 0.16, 0.12, -0.30, false]
  ];
  for (let i = 0; i < rimPts.length; i++) {
    const [rx, ry, rz, rh, rd, rot, isBrick] = rimPts[i];
    mb.addBox(rx, ry, rz, 0.056, rh, rd, isBrick ? brickCol : concCol, { rotX: rot, spec: 0.14 });
  }

  // 4 radial facade fracture cracks fanning out from the shattered shell hole
  const cracks = [
    [0.022,  0.34, -0.30, 0.26,  0.72],
    [0.022,  0.32,  0.32, 0.24, -0.68],
    [0.022, -0.32, -0.28, 0.22, -0.78],
    [0.022, -0.34,  0.28, 0.24,  0.74]
  ];
  for (let ci = 0; ci < cracks.length; ci++) {
    const [cx0, cy0, cz0, clen, crot] = cracks[ci];
    mb.addBox(cx0, cy0, cz0, 0.010, clen, 0.022, sootCol, { rotX: crot, spec: 0.05 });
  }

  // 5 bent rusted steel rebar rods protruding diagonally out of the shattered concrete rim
  mb.addCylinder(0.074,  0.19, -0.14, 0.008, 0.009, 0.21, 'x', 4, rebarCol, { rotY: 0.28, rotZ: -0.36, spec: 0.24 });
  mb.addCylinder(0.070, -0.16,  0.16, 0.008, 0.009, 0.20, 'x', 4, rebarCol, { rotY: -0.34, rotZ: 0.32, spec: 0.24 });
  mb.addCylinder(0.072,  0.06,  0.22, 0.007, 0.008, 0.18, 'x', 4, rebarCol, { rotY: -0.22, rotZ: -0.18, spec: 0.24 });
  mb.addCylinder(0.068, -0.20, -0.12, 0.007, 0.008, 0.17, 'x', 4, rebarCol, { rotY: 0.36, rotZ: 0.26, spec: 0.24 });
  mb.addCylinder(0.066,  0.23,  0.10, 0.007, 0.008, 0.16, 'x', 4, rebarCol, { rotY: -0.30, rotZ: -0.24, spec: 0.24 });

  return mb.build();
}

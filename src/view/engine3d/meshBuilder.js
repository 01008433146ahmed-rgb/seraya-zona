// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Procedural Composite 3D Geometry Builder,
// Hierarchical Bone/Node Rig System & Leak-Free GPU VBO Cache.
// Vertex layout (11 floats / 44 bytes):
//   [px, py, pz,  nx, ny, nz,  r, g, b,  specMetal, thermalHeat]
// ═══════════════════════════════════════════════════════════════════════════

import { mat4Identity, mat4Mul, mat4TRS } from './math3d.js';

export const VERTEX_FLOATS = 11;
export const VERTEX_STRIDE = VERTEX_FLOATS * 4;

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

    this.addQuad(t3, t2, t1, t0, topCol, spec, heat);
    if (!opts.noBottom) this.addQuad(b0, b1, b2, b3, botCol, spec * 0.5, heat);
    this.addQuad(b3, b2, t2, t3, sideCol, spec, heat);
    this.addQuad(b1, b0, t0, t1, sideCol, spec, heat);
    this.addQuad(b2, b1, t1, t2, col, spec, heat);
    this.addQuad(b0, b3, t3, t0, col, spec, heat);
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
    const colA = shadeCol(col, 0.95);
    const colB = shadeCol(col, 1.03);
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
      const tipA = [p0[0] - ax * r0 * 0.72, p0[1] - ay * r0 * 0.72, p0[2] - az * r0 * 0.72];
      const tipB = [p1[0] + ax * r1 * 0.72, p1[1] + ay * r1 * 0.72, p1[2] + az * r1 * 0.72];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        this.pushVertex(tipA[0], tipA[1], tipA[2], -ax, -ay, -az, colA, spec, heat);
        this.pushVertex(ringA[j].p[0], ringA[j].p[1], ringA[j].p[2], ringA[j].n[0], ringA[j].n[1], ringA[j].n[2], colA, spec, heat);
        this.pushVertex(ringA[i].p[0], ringA[i].p[1], ringA[i].p[2], ringA[i].n[0], ringA[i].n[1], ringA[i].n[2], colA, spec, heat);

        this.pushVertex(tipB[0], tipB[1], tipB[2], ax, ay, az, colB, spec, heat);
        this.pushVertex(ringB[i].p[0], ringB[i].p[1], ringB[i].p[2], ringB[i].n[0], ringB[i].n[1], ringB[i].n[2], colB, spec, heat);
        this.pushVertex(ringB[j].p[0], ringB[j].p[1], ringB[j].p[2], ringB[j].n[0], ringB[j].n[1], ringB[j].n[2], colB, spec, heat);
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
    const colBot = shadeCol(col, 0.92);
    const colTop = shadeCol(col, 1.05);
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
   * Heavy sculpted tactical combat boot (laced ankle collar + sloped vamp + distinct grounded rubber sole welt).
   * Strictly seated so sole bottom rests flush on `soleY` (0 floating gap!).
   */
  addCombatBoot3D(cx, soleY, cz, yaw, scale, bootCol, soleCol) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const L = (lx, ly, lz) => [cx + (lx * c + lz * s) * scale, soleY + ly * scale, cz + (-lx * s + lz * c) * scale];
    // 1. Thick dark-rubber lugged outsole welt (flush bottom strictly at soleY!)
    this.addBox(...L(0.018, 0.008, 0.0), 0.114 * scale, 0.016 * scale, 0.062 * scale, soleCol, {
      rotY: yaw, taperTopX: 0.94, taperTopZ: 0.92, spec: 0.06, heat: 0.25
    });
    // 2. Sculpted tapered boot upper / toe box
    this.addBox(...L(0.014, 0.028, 0.0), 0.102 * scale, 0.028 * scale, 0.054 * scale, bootCol, {
      rotY: yaw, taperTopX: 0.72, taperTopZ: 0.80, shiftTopX: -0.010 * scale, spec: 0.09, heat: 0.34
    });
    // 3. High laced tactical ankle cuff (6-sided tapered collar)
    this.addCylinder(...L(-0.012, 0.052, 0.0), 0.027 * scale, 0.031 * scale, 0.044 * scale, 'y', 6, shadeCol(bootCol, 1.08), {
      rotY: yaw, spec: 0.07, heat: 0.42
    });
  }

  /**
   * Shared articulated tactical operator leg rooted at hip `[x, y, z]` with bent athletic knee,
   * Crye-style molded hard-shell kneepad & grounded heavy combat boot (`soleBottom = y - 0.30 * scale`).
   */
  addSoldierLeg3D(x, y, z, yaw, pal, opts = {}) {
    const scale = opts.scale ?? 1.0;
    const rawUni = pal.uniform || pal.hull || [0.22, 0.27, 0.19];
    const uniform = [rawUni[0] * 0.92, Math.min(1, rawUni[1] * 0.96), rawUni[2] * 0.88];
    const pants = shadeCol(uniform, 0.80);
    const kneeCol = [0.095, 0.10, 0.092];
    const bootCol = [0.075, 0.070, 0.065];
    const soleCol = [0.045, 0.044, 0.044];
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const L = (lx, ly, lz) => [x + (lx * c + lz * s) * scale, y + ly * scale, z + (-lx * s + lz * c) * scale];
    // Tapered 6-sided thigh angled slightly forward into athletic knee flex
    this.addSmoothCapsule(L(0.0, 0.0, 0.0), L(0.042, -0.145, 0.0), 0.048 * scale, 0.036 * scale, 6, pants, { spec: 0.03, heat: 0.66 });
    // Sculpted hard-shell tactical kneepad (chamfered protective cap + rear elastic strap)
    this.addBox(...L(0.064, -0.144, 0.0), 0.026 * scale, 0.054 * scale, 0.046 * scale, kneeCol, {
      rotY: yaw, rotZ: -0.18, taperTopX: 0.68, taperTopZ: 0.78, taperBotX: 0.72, taperBotZ: 0.80, spec: 0.12
    });
    // Tapered 6-sided calf angling down into boot collar
    this.addSmoothCapsule(L(0.042, -0.145, 0.0), L(-0.008, -0.256, 0.0), 0.036 * scale, 0.026 * scale, 6, pants, { spec: 0.03, heat: 0.62 });
    // Heavy combat boot strictly grounded at y - 0.300 * scale (world groundY = 0.0!)
    const bPos = L(0.004, -0.300, 0.0);
    this.addCombatBoot3D(bPos[0], bPos[1], bPos[2], yaw, scale, bootCol, soleCol);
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
   * Anatomically proportioned, smoothly-shaded 2026 Modern Soldier / UAV Operator figurine!
   * ZERO Lego boxes: sculpted with smooth capsules, contoured plate carrier + mag pouches,
   * Ops-Core / 6B47 ballistic helmet with cover, articulated arms/knees, & authentic combat poses:
   *   'stand' | 'kneel' | 'prone' | 'atgm' | 'fpv_op'
   */
  addSoldier3D(x, y, z, yaw, pal, opts = {}) {
    const scale = opts.scale ?? 1.0;
    const pose = opts.pose || 'stand';
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const L = (lx, ly, lz) => [x + (lx * c + lz * s) * scale, y + ly * scale, z + (-lx * s + lz * c) * scale];
    const bodyHeat = 0.88;
    // Authentic matte tactical palette with crisp tone/material separation (uniform vs Cordura vest vs helmet vs blued steel):
    // Strictly spec <= 0.10 on fabric/vest/helmet so PBR_FRAG renders zero plastic gloss!
    const rawUni = pal.uniform || pal.hull || [0.22, 0.27, 0.19];
    const uniform = [rawUni[0] * 0.92, Math.min(1, rawUni[1] * 0.96), rawUni[2] * 0.88];
    const pants = shadeCol(uniform, 0.80);
    // Distinct tactical vest/rig contrast (coyote-drab on dark charcoal assault suits; deep olive-charcoal on green uniforms)
    const uniLuma = uniform[0] * 0.3 + uniform[1] * 0.55 + uniform[2] * 0.15;
    const vest = uniLuma < 0.16
      ? [0.20, 0.19, 0.155]
      : shadeCol([uniform[0] * 0.86, uniform[1] * 0.82, uniform[2] * 0.76], 0.66);
    const pouchCol = shadeCol(vest, 0.74);
    const strapCol = [0.09, 0.095, 0.09];
    const helmet = pal.helmet || shadeCol(uniform, 0.70);
    const kneeCol = [0.10, 0.105, 0.095];
    const bootCol = [0.075, 0.070, 0.065];
    const gloveCol = [0.095, 0.095, 0.09];
    const skin = [0.60, 0.47, 0.38];
    const balaclava = [0.12, 0.135, 0.115];
    // Dark blued weapon steel + matte polymer furniture + machined barrel/bolt highlight
    const gunMetal = [0.085, 0.092, 0.102];
    const gunPoly = [0.135, 0.14, 0.132];
    const gunSteel = [0.175, 0.185, 0.205];
    const rpgOlive = [0.17, 0.21, 0.14];
    const rpgWood = [0.27, 0.18, 0.11];

    // Helper: realistic blued-metal assault rifle / LMG / RPG silhouette (zero primitive sticks!)
    const addDetailedWeapon = (kind, bx, by, bz) => {
      if (kind === 'rpg' || kind === 'atgm') {
        // RPG-7V2 silhouette: launch tube + flared rear venturi cone + mid heat-shield wrap + pistol grip + PGO-7 sight + conical PG-7V warhead!
        this.addSmoothCapsule(L(bx - 0.28, by + 0.055, bz), L(bx + 0.30, by + 0.075, bz), 0.024 * scale, 0.024 * scale, 8, gunMetal, { spec: 0.44, heat: 0.42 });
        // Flared rear venturi blast cone
        this.addSmoothCapsule(L(bx - 0.36, by + 0.052, bz), L(bx - 0.25, by + 0.056, bz), 0.040 * scale, 0.025 * scale, 8, gunSteel, { spec: 0.50, heat: 0.55 });
        // Mid thermal wooden/polymer heat-shield sleeve
        this.addSmoothCapsule(L(bx - 0.08, by + 0.062, bz), L(bx + 0.12, by + 0.069, bz), 0.031 * scale, 0.031 * scale, 8, rpgWood, { spec: 0.14 });
        // Pistol grip + trigger guard + PGO-7 optical sight on left side
        this.addBeveledBox(...L(bx + 0.08, by + 0.015, bz), 0.030 * scale, 0.072 * scale, 0.022 * scale, gunPoly, 0.004 * scale, { rotY: yaw, rotZ: -0.26, spec: 0.12 });
        this.addBeveledBox(...L(bx + 0.10, by + 0.102, bz - 0.034), 0.095 * scale, 0.042 * scale, 0.028 * scale, gunMetal, 0.005 * scale, { rotY: yaw, spec: 0.46 });
        // Iconic PG-7V tapered shaped-charge warhead + nose piezo probe protruding from muzzle!
        this.addSmoothCapsule(L(bx + 0.29, by + 0.075, bz), L(bx + 0.39, by + 0.079, bz), 0.024 * scale, 0.043 * scale, 8, rpgOlive, { spec: 0.26, heat: 0.36 });
        this.addSmoothCapsule(L(bx + 0.39, by + 0.079, bz), L(bx + 0.50, by + 0.083, bz), 0.043 * scale, 0.009 * scale, 8, rpgOlive, { spec: 0.26, heat: 0.36 });
        this.addSmoothCapsule(L(bx + 0.49, by + 0.083, bz), L(bx + 0.54, by + 0.085, bz), 0.007 * scale, 0.005 * scale, 5, gunSteel, { spec: 0.55 });
        return;
      }
      const isLmg = kind === 'lmg';
      // 1. Buttstock seated solidly into right shoulder
      this.addBeveledBox(...L(bx - 0.03, by - 0.006, bz + 0.008), 0.135 * scale, 0.048 * scale, 0.026 * scale, gunPoly, 0.006 * scale, { rotY: yaw, rotZ: -0.06, spec: 0.11 });
      // 2. Angled pistol grip
      this.addBeveledBox(...L(bx + 0.052, by - 0.052, bz + 0.004), 0.026 * scale, 0.066 * scale, 0.022 * scale, gunPoly, 0.004 * scale, { rotY: yaw, rotZ: -0.34, spec: 0.11 });
      // 3. Milled upper/lower receiver body (blued steel) + side bolt-carrier / charging handle detail
      this.addBeveledBox(...L(bx + 0.125, by + 0.002, bz), (isLmg ? 0.205 : 0.165) * scale, (isLmg ? 0.052 : 0.042) * scale, (isLmg ? 0.042 : 0.030) * scale, gunMetal, 0.005 * scale, { rotY: yaw, spec: 0.46, heat: 0.48 });
      this.addBox(...L(bx + 0.145, by + 0.008, bz + (isLmg ? 0.024 : 0.017)), 0.046 * scale, 0.012 * scale, 0.008 * scale, gunSteel, { rotY: yaw, spec: 0.56 });
      // 4. Railed tactical handguard + gas tube
      this.addBeveledBox(...L(bx + (isLmg ? 0.275 : 0.248), by + 0.006, bz - 0.003), (isLmg ? 0.135 : 0.115) * scale, 0.034 * scale, 0.028 * scale, gunPoly, 0.005 * scale, { rotY: yaw, spec: 0.14 });
      // 5. Distinct free-float barrel + front sight post + muzzle brake / flash suppressor
      const barrelEnd = isLmg ? 0.53 : 0.42;
      this.addSmoothCapsule(L(bx + 0.20, by + 0.011, bz - 0.003), L(bx + barrelEnd, by + 0.016, bz - 0.006), (isLmg ? 0.014 : 0.010) * scale, (isLmg ? 0.011 : 0.0085) * scale, 6, gunSteel, { spec: 0.56, heat: 0.56 });
      this.addSmoothCapsule(L(bx + barrelEnd - 0.035, by + 0.015, bz - 0.006), L(bx + barrelEnd + 0.032, by + 0.017, bz - 0.007), (isLmg ? 0.015 : 0.0125) * scale, (isLmg ? 0.014 : 0.0115) * scale, 6, gunMetal, { spec: 0.50, heat: 0.62 });
      // Front sight block
      this.addBox(...L(bx + (isLmg ? 0.44 : 0.365), by + 0.028, bz - 0.005), 0.016 * scale, 0.028 * scale, 0.012 * scale, gunMetal, { rotY: yaw, spec: 0.48 });
      // 6. Top holographic / collimator optic housing (EOTech / 1P87 silhouette)
      this.addBeveledBox(...L(bx + 0.125, by + (isLmg ? 0.044 : 0.036), bz), 0.068 * scale, 0.032 * scale, 0.026 * scale, gunMetal, 0.004 * scale, { rotY: yaw, spec: 0.48 });
      // 7. Magazine: 100-rd ammo drum/box + folded bipod for LMG, OR 2-segment curved 30-rd AK/M4 mag for rifle!
      if (isLmg) {
        // Distinct 100-rd heavy ammo box + 3-link curved brass cartridge feed belt + folded forward bipod legs!
        const brassBeltCol = [0.68, 0.56, 0.24];
        this.addBeveledBox(...L(bx + 0.165, by - 0.058, bz + 0.010), 0.098 * scale, 0.086 * scale, 0.072 * scale, rpgOlive, 0.007 * scale, { rotY: yaw, spec: 0.18 });
        // Segmented gleaming brass ammo feed belt curving up from box into receiver feed tray
        this.addBox(...L(bx + 0.162, by - 0.036, bz + 0.046), 0.044 * scale, 0.016 * scale, 0.014 * scale, brassBeltCol, { rotY: yaw, rotX: 0.55, spec: 0.52 });
        this.addBox(...L(bx + 0.156, by - 0.016, bz + 0.044), 0.048 * scale, 0.016 * scale, 0.014 * scale, brassBeltCol, { rotY: yaw, rotX: 0.18, spec: 0.52 });
        this.addBox(...L(bx + 0.150, by + 0.002, bz + 0.034), 0.046 * scale, 0.014 * scale, 0.014 * scale, brassBeltCol, { rotY: yaw, rotX: -0.24, spec: 0.52 });
        // Spare hip ammo box pouch on right belt
        this.addBeveledBox(...L(bx - 0.06, by - 0.145, bz + 0.088), 0.072 * scale, 0.068 * scale, 0.052 * scale, rpgOlive, 0.006 * scale, { rotY: yaw, spec: 0.12 });
        // Folded forward bipod legs tucked beneath barrel
        this.addSmoothCapsule(L(bx + 0.42, by + 0.002, bz - 0.005), L(bx + 0.30, by - 0.014, bz - 0.024), 0.006 * scale, 0.006 * scale, 4, gunMetal, { spec: 0.46 });
        this.addSmoothCapsule(L(bx + 0.42, by + 0.002, bz - 0.005), L(bx + 0.30, by - 0.014, bz + 0.014), 0.006 * scale, 0.006 * scale, 4, gunMetal, { spec: 0.46 });
      } else {
        // Two-segment curved 30-rd rifle magazine
        this.addBeveledBox(...L(bx + 0.175, by - 0.044, bz - 0.001), 0.034 * scale, 0.062 * scale, 0.020 * scale, gunPoly, 0.004 * scale, { rotY: yaw, rotZ: 0.16, spec: 0.12 });
        this.addBeveledBox(...L(bx + 0.192, by - 0.095, bz - 0.001), 0.032 * scale, 0.058 * scale, 0.019 * scale, gunPoly, 0.004 * scale, { rotY: yaw, rotZ: 0.38, spec: 0.12 });
      }
    };

    // ── PRONE POSE (low firing position behind earthen berm!) ──
    if (pose === 'prone') {
      // Stretched legs & boots lying on ground
      this.addSmoothCapsule(L(-0.14, 0.06, -0.06), L(-0.46, 0.05, -0.10), 0.044 * scale, 0.032 * scale, 7, pants, { spec: 0.03, heat: bodyHeat * 0.72 });
      this.addSmoothCapsule(L(-0.14, 0.06,  0.06), L(-0.46, 0.05,  0.11), 0.044 * scale, 0.032 * scale, 7, pants, { spec: 0.03, heat: bodyHeat * 0.72 });
      this.addSmoothEllipsoid(...L(-0.49, 0.05, -0.10), 0.045 * scale, 0.032 * scale, 0.030 * scale, bootCol, { rings: 4, segs: 6, spec: 0.08 });
      this.addSmoothEllipsoid(...L(-0.49, 0.05,  0.11), 0.045 * scale, 0.032 * scale, 0.030 * scale, bootCol, { rings: 4, segs: 6, spec: 0.08 });
      // Contoured torso & plate carrier pitched up on elbows
      this.addSmoothCapsule(L(-0.14, 0.08, 0), L(0.12, 0.16, 0), 0.078 * scale, 0.084 * scale, 8, vest, { spec: 0.04, heat: bodyHeat * 0.82 });
      this.addSmoothEllipsoid(...L(0.02, 0.21, 0), 0.11 * scale, 0.048 * scale, 0.092 * scale, pouchCol, { rings: 5, segs: 8, rotZ: 0.25, spec: 0.05 });
      // Propped elbows & forearms holding rifle/LMG forward
      this.addSmoothCapsule(L(0.10, 0.16,  0.085), L(0.18, 0.07,  0.10), 0.032 * scale, 0.026 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.75 });
      this.addSmoothCapsule(L(0.18, 0.07,  0.10), L(0.28, 0.16,  0.03), 0.026 * scale, 0.022 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.75 });
      this.addSmoothCapsule(L(0.10, 0.16, -0.085), L(0.19, 0.07, -0.09), 0.032 * scale, 0.026 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.75 });
      this.addSmoothCapsule(L(0.19, 0.07, -0.09), L(0.32, 0.16,  0.00), 0.026 * scale, 0.022 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.75 });
      // Head + low matte ballistic helmet
      const hPos = L(0.20, 0.24, 0);
      this.addSmoothEllipsoid(hPos[0], hPos[1], hPos[2], 0.056 * scale, 0.062 * scale, 0.052 * scale, balaclava, { rings: 5, segs: 8, spec: 0.04, heat: 0.94 });
      this.addSmoothEllipsoid(hPos[0] - c * 0.008 * scale, hPos[1] + 0.024 * scale, hPos[2] + s * 0.008 * scale, 0.070 * scale, 0.058 * scale, 0.066 * scale, helmet, { rings: 5, segs: 10, foldAmp: 0.03, spec: 0.08, heat: 0.62 });
      // Detailed rifle / LMG on bipod
      addDetailedWeapon(opts.weapon === 'lmg' ? 'lmg' : 'rifle', 0.14, 0.17, 0.02);
      if (opts.weapon === 'lmg') {
        this.addSmoothCapsule(L(0.50, 0.16, 0.02), L(0.52, 0.02, 0.10), 0.007 * scale, 0.007 * scale, 4, gunMetal, { spec: 0.45 });
        this.addSmoothCapsule(L(0.50, 0.16, 0.02), L(0.52, 0.02, -0.06), 0.007 * scale, 0.007 * scale, 4, gunMetal, { spec: 0.45 });
      }
      return;
    }

    const isKneel = pose === 'kneel' || pose === 'fpv_op' || pose === 'atgm';
    const isRedFaction = Boolean(pal?.iff && (pal.iff[0] > pal.iff[2] + 0.14));
    const hipY = isKneel ? 0.22 : 0.30;
    // Athletic forward-leaning tactical combat posture (eliminates stiff toy standing pose!)
    const leanX = pose === 'fpv_op' ? 0.095 : pose === 'atgm' ? 0.068 : isKneel ? 0.075 : 0.058;
    const shY = hipY + (pose === 'fpv_op' ? 0.22 : 0.255);
    const soleCol = [0.045, 0.044, 0.044];
    const antennaCol = [0.11, 0.12, 0.13];

    // 1. Articulated Tapered Anatomical Legs + Hard-Shell Kneepads + Heavy Combat Boots (0 floating gap!)
    if (!opts.skipLegs) {
      if (isKneel) {
        // Left leg forward foot firmly planted, right knee resting on ground with molded kneepad
        this.addSmoothCapsule(L(-0.01, hipY, -0.058), L(0.092, 0.165, -0.070), 0.048 * scale, 0.037 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.72 });
        this.addBox(...L(0.114, 0.166, -0.070), 0.026 * scale, 0.052 * scale, 0.046 * scale, kneeCol, {
          rotY: yaw, rotZ: -0.22, taperTopX: 0.68, taperTopZ: 0.78, taperBotX: 0.72, taperBotZ: 0.80, spec: 0.12
        });
        this.addSmoothCapsule(L(0.092, 0.165, -0.070), L(0.088, 0.042, -0.070), 0.036 * scale, 0.026 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.70 });
        const fBoot = L(0.098, 0.0, -0.070);
        this.addCombatBoot3D(fBoot[0], fBoot[1], fBoot[2], yaw + 0.08, scale, bootCol, soleCol);

        // Right kneeling leg grounded on knee pad & rear boot toe
        this.addSmoothCapsule(L(-0.02, hipY, 0.058), L(-0.005, 0.046, 0.068), 0.048 * scale, 0.037 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.72 });
        this.addBox(...L(0.018, 0.032, 0.068), 0.030 * scale, 0.046 * scale, 0.046 * scale, kneeCol, {
          rotY: yaw, rotZ: -0.62, taperTopX: 0.70, taperTopZ: 0.80, spec: 0.12
        });
        this.addSmoothCapsule(L(-0.005, 0.046, 0.068), L(-0.155, 0.048, 0.068), 0.035 * scale, 0.026 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.70 });
        const rBoot = L(-0.172, 0.0, 0.068);
        this.addCombatBoot3D(rBoot[0], rBoot[1], rBoot[2], yaw - 0.06, scale * 0.94, bootCol, soleCol);
      } else {
        // Athletic staggered combat stance: lead left boot braced forward, rear right foot offset back, both knees flexed!
        this.addSmoothCapsule(L(0.010, hipY, -0.056), L(0.088, 0.158, -0.066), 0.048 * scale, 0.037 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.74 });
        this.addBox(...L(0.110, 0.158, -0.066), 0.026 * scale, 0.052 * scale, 0.046 * scale, kneeCol, {
          rotY: yaw, rotZ: -0.22, taperTopX: 0.68, taperTopZ: 0.78, taperBotX: 0.72, taperBotZ: 0.80, spec: 0.12
        });
        this.addSmoothCapsule(L(0.088, 0.158, -0.066), L(0.058, 0.042, -0.068), 0.036 * scale, 0.026 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.70 });
        const lfBoot = L(0.072, 0.0, -0.068);
        this.addCombatBoot3D(lfBoot[0], lfBoot[1], lfBoot[2], yaw + 0.10, scale, bootCol, soleCol);

        this.addSmoothCapsule(L(-0.018, hipY, 0.056), L(-0.022, 0.158, 0.072), 0.048 * scale, 0.037 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.74 });
        this.addBox(...L(0.002, 0.158, 0.072), 0.026 * scale, 0.052 * scale, 0.046 * scale, kneeCol, {
          rotY: yaw, rotZ: -0.14, taperTopX: 0.68, taperTopZ: 0.78, taperBotX: 0.72, taperBotZ: 0.80, spec: 0.12
        });
        this.addSmoothCapsule(L(-0.022, 0.158, 0.072), L(-0.082, 0.042, 0.076), 0.036 * scale, 0.026 * scale, 6, pants, { spec: 0.03, heat: bodyHeat * 0.70 });
        const rrBoot = L(-0.070, 0.0, 0.076);
        this.addCombatBoot3D(rrBoot[0], rrBoot[1], rrBoot[2], yaw - 0.28, scale, bootCol, soleCol);
      }
    }

    // 2. Sculpted Anatomical V-Taper Torso, Narrow Battle Belt, Shooter-Cut Plate Carrier, 3 Chest Pouches & Compact Assault Pack + Radio Whip
    const bladeYaw = yaw - 0.14; // Subtle bladed fighting stance (left shoulder slightly forward, right shoulder pocketed!)
    const pPelvisBot = L(-0.004, hipY - 0.015, 0);
    const pPelvisTop = L(leanX * 0.22, hipY + 0.056, 0);
    // Tapered 8-sided pelvis -> trim athletic waist
    this.addEllipticalFrustum(
      pPelvisBot[0], pPelvisBot[1], pPelvisBot[2], 0.068 * scale, 0.090 * scale,
      pPelvisTop[0], pPelvisTop[1], pPelvisTop[2], 0.060 * scale, 0.078 * scale,
      bladeYaw, 8, pants, { spec: 0.03, heat: bodyHeat * 0.74 }
    );
    // Contoured 8-sided tactical battle belt (NO blocky square belt!) + rear dump pouch
    const pBeltBot = L(leanX * 0.16, hipY + 0.030, 0);
    const pBeltTop = L(leanX * 0.26, hipY + 0.066, 0);
    this.addEllipticalFrustum(
      pBeltBot[0], pBeltBot[1], pBeltBot[2], 0.069 * scale, 0.088 * scale,
      pBeltTop[0], pBeltTop[1], pBeltTop[2], 0.067 * scale, 0.086 * scale,
      bladeYaw, 8, strapCol, { spec: 0.07, heat: bodyHeat * 0.68 }
    );
    this.addBox(...L(leanX * 0.18 - 0.074, hipY + 0.044, 0.015), 0.036 * scale, 0.058 * scale, 0.068 * scale, pouchCol, {
      rotY: bladeYaw, taperTopX: 0.82, taperTopZ: 0.84, spec: 0.06
    });
    // Athletic V-taper 8-sided torso expanding from trim waist to broad muscular chest
    const pTorsoBot = L(leanX * 0.24, hipY + 0.056, 0);
    const pTorsoTop = L(leanX * 0.92, shY - 0.022, 0);
    this.addEllipticalFrustum(
      pTorsoBot[0], pTorsoBot[1], pTorsoBot[2], 0.062 * scale, 0.079 * scale,
      pTorsoTop[0], pTorsoTop[1], pTorsoTop[2], 0.078 * scale, 0.114 * scale,
      bladeYaw, 8, uniform, { spec: 0.03, heat: bodyHeat * 0.80 }
    );
    // Sloping trapezius / upper-shoulder yoke tapering cleanly into neck (eliminates flat Lego shoulder shelf!)
    const pYokeTop = L(leanX * 0.98, shY + 0.028, 0);
    this.addEllipticalFrustum(
      pTorsoTop[0], pTorsoTop[1], pTorsoTop[2], 0.076 * scale, 0.112 * scale,
      pYokeTop[0], pYokeTop[1], pYokeTop[2], 0.048 * scale, 0.058 * scale,
      bladeYaw, 8, uniform, { spec: 0.03, heat: bodyHeat * 0.80 }
    );
    // Shooter-cut contoured SAPI front & rear ballistic plate carrier (angled beveled upper corners, zero brick slab!)
    const torsoTilt = -leanX * 2.15;
    this.addBox(...L(leanX * 0.72 + 0.064, hipY + 0.158, 0.004), 0.036 * scale, 0.172 * scale, 0.144 * scale, vest, {
      rotY: bladeYaw, rotZ: torsoTilt, taperTopZ: 0.70, taperTopX: 0.76, taperBotZ: 0.92, spec: 0.05, heat: bodyHeat * 0.78
    });
    this.addBox(...L(leanX * 0.56 - 0.060, hipY + 0.160, -0.004), 0.034 * scale, 0.176 * scale, 0.142 * scale, vest, {
      rotY: bladeYaw, rotZ: torsoTilt * 0.88, taperTopZ: 0.72, taperTopX: 0.78, taperBotZ: 0.92, spec: 0.05, heat: bodyHeat * 0.76
    });
    // Slim skeletal cummerbund side bands (preserves athletic tapered waist contour!)
    for (const cyOff of [0.092, 0.128]) {
      this.addBox(...L(leanX * 0.54, hipY + cyOff, 0), 0.132 * scale, 0.022 * scale, 0.168 * scale, shadeCol(vest, 0.82), {
        rotY: bladeYaw, taperTopZ: 0.96, spec: 0.05
      });
    }
    // Sloping padded shoulder harness straps hugging the trapezius
    for (const sz of [-0.060, 0.060]) {
      this.addBox(...L(leanX * 0.88, shY + 0.004, sz), 0.088 * scale, 0.020 * scale, 0.030 * scale, strapCol, {
        rotY: bladeYaw, rotZ: torsoTilt * 0.5, rotX: sz < 0 ? 0.24 : -0.24, taperTopX: 0.82, spec: 0.06
      });
    }
    // 3 contoured chest MOLLE magazine pouches + flank PRC-152 tactical radio pouch
    for (const pz of [-0.046, 0, 0.046]) {
      this.addBox(...L(leanX * 0.76 + 0.088, hipY + 0.114, pz + 0.004), 0.030 * scale, 0.072 * scale, 0.036 * scale, pouchCol, {
        rotY: bladeYaw, rotZ: torsoTilt, taperTopX: 0.78, taperTopZ: 0.86, spec: 0.06
      });
    }
    this.addBox(...L(leanX * 0.58 + 0.006, hipY + 0.122, -0.094), 0.044 * scale, 0.066 * scale, 0.028 * scale, strapCol, {
      rotY: bladeYaw, taperTopX: 0.84, spec: 0.08
    });
    // Compact contoured tapered assault pack (sloped profile hugging rear plate, distinct enemy field-pack volume!)
    const packW = isRedFaction ? 0.084 : 0.072;
    const packH = isRedFaction ? 0.184 : 0.168;
    const packD = isRedFaction ? 0.144 : 0.132;
    this.addBox(...L(leanX * 0.44 - 0.096, hipY + 0.156, -0.006), packW * scale, packH * scale, packD * scale, shadeCol(vest, 0.78), {
      rotY: bladeYaw, rotZ: torsoTilt * 0.75, taperTopX: 0.64, taperTopZ: 0.78, shiftTopX: 0.014 * scale, spec: 0.05
    });
    // Pack compression straps + compact rolled top pouch
    this.addBox(...L(leanX * 0.40 - 0.130, hipY + 0.175, -0.006), 0.010 * scale, 0.014 * scale, packD * 0.90 * scale, strapCol, { rotY: bladeYaw, spec: 0.07 });
    this.addBox(...L(leanX * 0.40 - 0.130, hipY + 0.122, -0.006), 0.010 * scale, 0.014 * scale, packD * 0.96 * scale, strapCol, { rotY: bladeYaw, spec: 0.07 });
    // Slender tactical radio whip antenna rising cleanly from rear-left radio pouch (iconic operator silhouette in SquadCam!)
    this.addSmoothCapsule(
      L(leanX * 0.52 - 0.088, hipY + 0.215, -0.062),
      L(leanX * 0.34 - 0.142, shY + 0.255, -0.076),
      0.0046 * scale, 0.0024 * scale, 5, antennaCol, { spec: 0.36, noCaps: true }
    );
    // Subtle matte IFF tactical tape band on right upper sleeve
    this.addBox(...L(leanX * 0.86 - 0.016, shY - 0.044, 0.108), 0.036 * scale, 0.022 * scale, 0.016 * scale, shadeCol(pal.iff, 0.78), {
      rotY: bladeYaw, spec: 0.06
    });

    // 3. Sculpted Head, Matte Balaclava, Wrap-Around Goggles & Ops-Core FAST (Blue) / 6B47 (Red) Tactical Helmet + Peltor Earpro + NVG Shroud!
    // Neck collar connecting yoke cleanly to head
    const pNeckBot = L(leanX + 0.004, shY + 0.022, 0);
    const pNeckTop = L(leanX + 0.014, shY + 0.058, 0);
    this.addEllipticalFrustum(
      pNeckBot[0], pNeckBot[1], pNeckBot[2], 0.036 * scale, 0.036 * scale,
      pNeckTop[0], pNeckTop[1], pNeckTop[2], 0.033 * scale, 0.033 * scale,
      yaw, 6, balaclava, { spec: 0.04, heat: 0.88 }
    );
    // Anatomical head wrapped in muted dark balaclava (subtle eye-bridge skin tone, zero bright cartoon head!)
    const hCenter = L(leanX + 0.022, shY + 0.084, 0.004);
    this.addSmoothEllipsoid(hCenter[0], hCenter[1], hCenter[2], 0.052 * scale, 0.060 * scale, 0.047 * scale, balaclava, {
      rings: 5, segs: 8, rotY: yaw, spec: 0.04, heat: 0.90
    });
    // Subtle face/cheek bridge under ballistic eyewear
    this.addSmoothEllipsoid(...L(leanX + 0.046, shY + 0.088, 0.004), 0.030 * scale, 0.016 * scale, 0.036 * scale, skin, {
      rings: 3, segs: 6, rotY: yaw, spec: 0.04, heat: 0.95
    });
    // Contoured two-angle wrap-around dark tactical goggles seated flush over eyes (ZERO blocky visor bar!)
    const goggleCol = isRedFaction ? [0.10, 0.075, 0.065] : [0.055, 0.072, 0.085];
    this.addBox(...L(leanX + 0.062, shY + 0.092, -0.018), 0.016 * scale, 0.022 * scale, 0.038 * scale, goggleCol, {
      rotY: yaw + 0.28, taperTopX: 0.80, spec: 0.52
    });
    this.addBox(...L(leanX + 0.062, shY + 0.092,  0.024), 0.016 * scale, 0.022 * scale, 0.038 * scale, goggleCol, {
      rotY: yaw - 0.28, taperTopX: 0.80, spec: 0.52
    });
    // Sleek Ops-Core FAST high-cut tactical helmet dome (or slightly deeper 6B47 shell for red faction!)
    this.addSmoothEllipsoid(...L(leanX + 0.010, shY + 0.114, 0.004), 0.073 * scale, (isRedFaction ? 0.060 : 0.055) * scale, 0.064 * scale, helmet, {
      rings: 5, segs: 9, rotY: yaw, foldAmp: 0.025, spec: 0.08, heat: 0.60
    });
    // Angled rear nape protective shell & low front brow lip (gives crisp military helmet silhouette!)
    this.addBox(...L(leanX - 0.036, shY + 0.090, 0.004), 0.046 * scale, 0.048 * scale, 0.094 * scale, shadeCol(helmet, 0.92), {
      rotY: yaw, rotZ: 0.22, taperTopX: 0.78, taperBotZ: 0.82, spec: 0.08
    });
    this.addBox(...L(leanX + 0.068, shY + 0.111, 0.004), 0.022 * scale, 0.012 * scale, 0.086 * scale, shadeCol(helmet, 0.88), {
      rotY: yaw, taperTopZ: 0.78, spec: 0.09
    });
    // Wilcox-style aluminum forehead NVG mount shroud + rear helmet battery counterweight pouch
    this.addBox(...L(leanX + 0.078, shY + 0.126, 0.004), 0.016 * scale, 0.028 * scale, 0.026 * scale, gunMetal, {
      rotY: yaw, rotZ: -0.24, taperTopZ: 0.74, spec: 0.46
    });
    this.addBox(...L(leanX - 0.062, shY + 0.104, 0.004), 0.022 * scale, 0.032 * scale, 0.056 * scale, pouchCol, {
      rotY: yaw, taperTopX: 0.76, spec: 0.06
    });
    // Active tactical headset (Peltor ComTac earcups + ARC side rail mounts) OR 6B47 ear flaps for enemy distinction
    const earCol = isRedFaction ? shadeCol(helmet, 0.86) : [0.13, 0.14, 0.12];
    for (const side of [-0.062, 0.062]) {
      const sgn = side < 0 ? -1 : 1;
      // Molded active headset cup tucked into high-cut cutout
      this.addBox(...L(leanX + 0.012, shY + 0.082, side + 0.004), 0.034 * scale, 0.040 * scale, 0.020 * scale, earCol, {
        rotY: yaw, taperTopX: 0.76, taperBotX: 0.80, spec: isRedFaction ? 0.08 : 0.16
      });
      // ARC side helmet rail strip above earcup
      this.addBox(...L(leanX + 0.018, shY + 0.108, side * 1.02 + 0.004), 0.072 * scale, 0.012 * scale, 0.010 * scale, strapCol, {
        rotY: yaw, rotX: sgn * 0.18, spec: 0.22
      });
    }
    // Thin comms boom microphone sweeping from left headset toward balaclava (player Ops-Core detail!)
    if (!isRedFaction) {
      this.addSmoothCapsule(
        L(leanX + 0.020, shY + 0.072, -0.058),
        L(leanX + 0.060, shY + 0.066, -0.012),
        0.0038 * scale, 0.0045 * scale, 4, strapCol, { spec: 0.24, noCaps: true }
      );
    }

    // 4. Sculpted Deltoid Shoulders, Tapered 6-Sided Arms, Tight Shoulder Weapon Weld & Gloved Hands
    const lSh = L(leanX + 0.020, shY - 0.014, -0.104); // Lead support shoulder forward
    const rSh = L(leanX - 0.018, shY - 0.016,  0.104); // Firing shoulder tucked back in bladed stance
    // Rounded anatomical deltoid caps blending sloped yoke seamlessly into upper arms
    this.addSmoothEllipsoid(...lSh, 0.038 * scale, 0.038 * scale, 0.034 * scale, uniform, { rings: 3, segs: 6, rotY: bladeYaw, spec: 0.03, heat: bodyHeat * 0.78 });
    this.addSmoothEllipsoid(...rSh, 0.038 * scale, 0.038 * scale, 0.034 * scale, uniform, { rings: 3, segs: 6, rotY: bladeYaw, spec: 0.03, heat: bodyHeat * 0.78 });
    if (pose === 'fpv_op') {
      // FPV operator leaning forward over rugged RC transmitter / tablet with black FPV goggles & stub antennas!
      this.addSmoothEllipsoid(...L(leanX + 0.068, shY + 0.088, 0.004), 0.034 * scale, 0.026 * scale, 0.056 * scale, [0.08, 0.09, 0.11], { rings: 4, segs: 7, rotY: yaw, spec: 0.40, heat: 0.58 });
      this.addSmoothCapsule(L(leanX + 0.075, shY + 0.105, -0.028), L(leanX + 0.085, shY + 0.165, -0.038), 0.005 * scale, 0.004 * scale, 4, gunMetal, { spec: 0.44 });
      this.addSmoothCapsule(L(leanX + 0.075, shY + 0.105,  0.034), L(leanX + 0.085, shY + 0.155,  0.044), 0.005 * scale, 0.007 * scale, 4, gunMetal, { spec: 0.44 });
      const lElb = L(leanX + 0.06, shY - 0.11, -0.105);
      const rElb = L(leanX + 0.05, shY - 0.11,  0.105);
      const lHnd = L(leanX + 0.17, shY - 0.09, -0.052);
      const rHnd = L(leanX + 0.17, shY - 0.09,  0.054);
      this.addSmoothCapsule(lSh, lElb, 0.033 * scale, 0.026 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addSmoothCapsule(lElb, lHnd, 0.026 * scale, 0.020 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addSmoothCapsule(rSh, rElb, 0.033 * scale, 0.026 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addSmoothCapsule(rElb, rHnd, 0.026 * scale, 0.020 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addBeveledBox(...L(leanX + 0.185, shY - 0.09, 0), 0.075 * scale, 0.038 * scale, 0.135 * scale, [0.12, 0.14, 0.17], 0.008 * scale, { rotY: yaw, rotZ: 0.35, spec: 0.38, heat: 0.55 });
    } else if (pose === 'atgm' || opts.weapon === 'rpg') {
      // Shoulder-fired ATGM / RPG-7V2 braced aiming stance
      const rElb = L(leanX + 0.04, shY - 0.065, 0.132);
      const rHnd = L(leanX + 0.15, shY + 0.022, 0.084);
      const lElb = L(leanX + 0.11, shY - 0.068, -0.068);
      const lHnd = L(leanX + 0.24, shY + 0.034, 0.056);
      this.addSmoothCapsule(rSh, rElb, 0.033 * scale, 0.026 * scale, 6, uniform, { spec: 0.03 });
      this.addSmoothCapsule(rElb, rHnd, 0.026 * scale, 0.020 * scale, 6, uniform, { spec: 0.03 });
      this.addSmoothCapsule(lSh, lElb, 0.033 * scale, 0.026 * scale, 6, uniform, { spec: 0.03 });
      this.addSmoothCapsule(lElb, lHnd, 0.026 * scale, 0.020 * scale, 6, uniform, { spec: 0.03 });
      this.addBox(...rHnd, 0.036 * scale, 0.030 * scale, 0.028 * scale, gloveCol, { rotY: yaw, taperTopX: 0.80, spec: 0.06 });
      this.addBox(...lHnd, 0.036 * scale, 0.030 * scale, 0.028 * scale, gloveCol, { rotY: yaw, taperTopX: 0.80, spec: 0.06 });
      if (opts.weapon !== 'none') {
        addDetailedWeapon('rpg', leanX + 0.06, shY + 0.01, 0.085);
      }
    } else if (opts.weapon !== 'none') {
      // Authentic C-clamp tactical rifle / LMG grip: elbows tucked low, buttstock welded tightly into right shoulder pocket!
      const isDet = opts.weapon === 'detector';
      const rElb = L(leanX + 0.008, shY - 0.116, 0.106);
      const rHnd = L(leanX + 0.102, shY - 0.060, 0.054);
      const lElb = L(leanX + 0.102, shY - 0.104, -0.056);
      const lHnd = L(leanX + 0.252, shY - 0.028, 0.028);
      this.addSmoothCapsule(rSh, rElb, 0.033 * scale, 0.026 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addSmoothCapsule(rElb, rHnd, 0.026 * scale, 0.020 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addSmoothCapsule(lSh, lElb, 0.033 * scale, 0.026 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addSmoothCapsule(lElb, lHnd, 0.026 * scale, 0.020 * scale, 6, uniform, { spec: 0.03, heat: bodyHeat * 0.76 });
      this.addBox(...rHnd, 0.036 * scale, 0.030 * scale, 0.028 * scale, gloveCol, { rotY: yaw, taperTopX: 0.80, spec: 0.06 });
      this.addBox(...lHnd, 0.036 * scale, 0.030 * scale, 0.028 * scale, gloveCol, { rotY: yaw, taperTopX: 0.80, spec: 0.06 });
      if (isDet) {
        this.addSmoothCapsule(L(leanX + 0.10, shY - 0.06, 0.05), L(leanX + 0.48, 0.07, 0.05), 0.011 * scale, 0.009 * scale, 5, gunMetal, { spec: 0.46 });
        this.addCylinder(...L(leanX + 0.50, 0.05, 0.05), 0.085 * scale, 0.085 * scale, 0.018 * scale, 'y', 10, [0.56, 0.46, 0.16], { spec: 0.28 });
      } else {
        // Buttstock seated tightly into right pectoral/collarbone pocket for natural SquadCam aiming silhouette!
        addDetailedWeapon(opts.weapon === 'lmg' ? 'lmg' : 'rifle', leanX + 0.044, shY - 0.024, 0.048);
      }
      // Optional slung RPG-7V2 tube strapped diagonally across rear assault pack (flush clearance, 0 pack clip!)
      if (opts.slungRpg) {
        this.addSmoothCapsule(L(leanX * 0.40 - 0.155, hipY + 0.04, -0.078), L(leanX * 0.40 - 0.115, shY + 0.24, 0.076), 0.024 * scale, 0.024 * scale, 7, gunMetal, { spec: 0.44 });
        this.addSmoothCapsule(L(leanX * 0.40 - 0.115, shY + 0.23, 0.072), L(leanX * 0.40 - 0.098, shY + 0.35, 0.116), 0.038 * scale, 0.010 * scale, 7, rpgOlive, { spec: 0.24 });
        this.addSmoothCapsule(L(leanX * 0.40 - 0.165, hipY - 0.01, -0.098), L(leanX * 0.40 - 0.155, hipY + 0.05, -0.074), 0.036 * scale, 0.024 * scale, 7, gunSteel, { spec: 0.48 });
      }
      // Optional slung MANPADS / Igla launch tube with bulbous IR seeker head & coolant ball strapped cleanly over rear pack!
      if (opts.slungManpads) {
        this.addSmoothCapsule(L(leanX * 0.40 - 0.160, hipY - 0.01, 0.088), L(leanX * 0.40 - 0.112, shY + 0.29, -0.082), 0.028 * scale, 0.028 * scale, 7, rpgOlive, { spec: 0.20 });
        // Forward seeker shroud + spherical thermal battery unit
        this.addSmoothCapsule(L(leanX * 0.40 - 0.114, shY + 0.27, -0.076), L(leanX * 0.40 - 0.098, shY + 0.37, -0.115), 0.038 * scale, 0.032 * scale, 7, gunMetal, { spec: 0.36 });
        this.addSmoothEllipsoid(...L(leanX * 0.40 - 0.092, shY + 0.22, -0.105), 0.025 * scale, 0.025 * scale, 0.025 * scale, [0.24, 0.30, 0.18], { rings: 3, segs: 6, spec: 0.24 });
        // Rear protective cap
        this.addSmoothCapsule(L(leanX * 0.40 - 0.170, hipY - 0.05, 0.108), L(leanX * 0.40 - 0.158, hipY + 0.01, 0.084), 0.034 * scale, 0.030 * scale, 7, gunPoly, { spec: 0.14 });
      }
      // Visible belt/rig hand grenades (F-1 / RGD-5 + smoke canister + contoured waist pouches seated snug on war-belt!)
      if (opts.beltGrenades) {
        const grenCol = [0.22, 0.29, 0.17];
        const spoonCol = [0.56, 0.58, 0.60];
        // Pair of frag grenades clipped to left front war-belt
        for (const gz of [-0.078, -0.038]) {
          this.addSmoothEllipsoid(...L(leanX * 0.62 + 0.068, hipY + 0.058, gz), 0.021 * scale, 0.028 * scale, 0.021 * scale, grenCol, { rings: 3, segs: 6, spec: 0.16 });
          this.addBox(...L(leanX * 0.62 + 0.072, hipY + 0.086, gz), 0.011 * scale, 0.016 * scale, 0.011 * scale, spoonCol, { rotY: bladeYaw, spec: 0.48 });
        }
        // Cylindrical dark-grey smoke grenade on right war-belt
        this.addCylinder(...L(leanX * 0.32 - 0.016, hipY + 0.052, 0.092), 0.017 * scale, 0.017 * scale, 0.072 * scale, 'y', 6, [0.28, 0.31, 0.32], { rotY: bladeYaw, spec: 0.22 });
        this.addCylinder(...L(leanX * 0.32 - 0.016, hipY + 0.090, 0.092), 0.018 * scale, 0.018 * scale, 0.012 * scale, 'y', 6, [0.68, 0.56, 0.20], { rotY: bladeYaw, spec: 0.32 });
        // Contoured waist utility pouches seated flush against battle belt
        this.addBox(...L(leanX * 0.30 - 0.008, hipY + 0.044, -0.092), 0.046 * scale, 0.064 * scale, 0.028 * scale, pouchCol, { rotY: bladeYaw, taperTopX: 0.84, spec: 0.08 });
      }
    } else {
      // Unarmed crewman (loader / gunner hands forward on weapon/console)
      const rElb = L(leanX + 0.04, shY - 0.11, 0.12);
      const rHnd = L(leanX + 0.17, shY - 0.07, 0.06);
      const lElb = L(leanX + 0.04, shY - 0.11, -0.12);
      const lHnd = L(leanX + 0.17, shY - 0.07, -0.06);
      this.addSmoothCapsule(rSh, rElb, 0.034 * scale, 0.028 * scale, 6, uniform, { spec: 0.03 });
      this.addSmoothCapsule(rElb, rHnd, 0.027 * scale, 0.022 * scale, 6, uniform, { spec: 0.03 });
      this.addSmoothCapsule(lSh, lElb, 0.034 * scale, 0.028 * scale, 6, uniform, { spec: 0.03 });
      this.addSmoothCapsule(lElb, lHnd, 0.027 * scale, 0.022 * scale, 6, uniform, { spec: 0.03 });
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
   * Compact reinforced curb barricade (weathered FBS concrete block + tightly packed 3-tier sandy-earth sandbag berm + rear brace).
   * Chest-high crouch profile (~0.44m) so soldiers brace shoulders cleanly behind crest with 0 camera clip and 0 doorway block!
   */
  addReinforcedBarricade3D(cx, cz, sampleY, yaw = 0) {
    const conc = [0.36, 0.365, 0.35];
    const bagCol = [0.49, 0.43, 0.32];
    const wood = [0.24, 0.19, 0.14];
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const pt = (lx, lz) => [cx + lx * c + lz * s, cz - lx * s + lz * c];
    const py = sampleY(cx, cz);

    // Base FBS concrete block seated flush into ground
    this.addBeveledBox(cx, py + 0.105, cz, 0.54, 0.21, 0.20, conc, 0.016, { rotY: yaw, spec: 0.15 });
    // Tightly packed sandy-earth 2-tier sandbag breastwork crowning the concrete barrier (clean low cover, never a narrow tower!)
    const [b0x, b0z] = pt(-0.30, 0.05);
    const [b1x, b1z] = pt( 0.30, 0.05);
    this.addSandbagRow(b0x, py + 0.17, b0z, b1x, b1z, 5, 2, bagCol, 0.038);
    // Low front base sandbag apron seated flush to ground (0 floating gap!)
    const [f0x, f0z] = pt(-0.28, 0.14);
    const [f1x, f1z] = pt( 0.28, 0.14);
    this.addSandbagRow(f0x, py, f0z, f1x, f1z, 4, 1, shadeCol(bagCol, 0.90), 0.036);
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
    const conc = [0.31, 0.315, 0.305];
    const rebarRust = [0.26, 0.145, 0.11];
    const py = sampleY(cx, cz);
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const pt = (lx, lz) => [cx + lx * c + lz * sn, cz - lx * sn + lz * c];

    // Cracked tilted reinforced-concrete slab embedded firmly into ground
    this.addBeveledBox(cx, py + 0.075, cz, 0.42, 0.12, 0.26, conc, 0.014, { rotY: yaw, rotZ: 0.24, rotX: -0.10, spec: 0.12 });
    // 3 protruding bent rusted steel rebar rods emerging from fractured edge
    for (let ri = 0; ri < 3; ri++) {
      const zOff = (ri - 1) * 0.075;
      const [r0x, r0z] = pt(0.16, zOff);
      const [r1x, r1z] = pt(0.32 + rnd() * 0.08, zOff + (rnd() - 0.5) * 0.05);
      const [r2x, r2z] = pt(0.42 + rnd() * 0.08, zOff + (rnd() - 0.5) * 0.12);
      const y0 = py + 0.11 + ri * 0.012;
      const y1 = y0 + 0.08 + rnd() * 0.06;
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
  }
}

export class UnitRig3D {
  constructor(id, nodes = [], meta = {}) {
    this.id = id;
    this.nodes = nodes;
    this.sectorCenters = meta.sectorCenters || [
      [0.65, 0.35, 0],
      [0.0, 0.28, 0.55],
      [0.0, 0.72, 0],
      [-0.65, 0.38, 0]
    ];
    this.boundsRadius = meta.boundsRadius || 1.15;
    this.camDist = meta.camDist || 4.0;
    this.camHeight = meta.camHeight || 1.5;
  }

  /**
   * Compute hierarchical world matrices for every node given root transform + live animation state.
   */
  computeNodeMatrices(rootMat, anim = {}) {
    const out = new Map();
    const tmpLocal = new Float32Array(16);

    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const pMat = n.parent && out.has(n.parent) ? out.get(n.parent) : rootMat;
      let tx = n.pivot[0], ty = n.pivot[1], tz = n.pivot[2];
      let rx = n.baseRot[0], ry = n.baseRot[1], rz = n.baseRot[2];
      let sc = 1.0;
      let scY = 1.0;

      // Direct world-space soldier choreography override (Cover-Hugging Spline + Bounding Overwatch + Doorway Breach!)
      if (
        (n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge') &&
        Array.isArray(anim.worldSoldierPoses) &&
        n.soldierIdx >= 0 &&
        anim.worldSoldierPoses[n.soldierIdx]
      ) {
        const sp = anim.worldSoldierPoses[n.soldierIdx];
        const sVal = sp.scale ?? 1.0;
        let sValY = sp.scaleY ?? sVal;
        let wyLive = sp.wy;
        let rollLive = sp.roll || 0;
        let yawLive = sp.yaw || 0;
        let pitchLive = sp.pitch || 0;
        // Persistent braced defensive crouch & grounded ~460ms defend/swap/flinch for world-space poses (0 GC!)
        const entrenchKWorld = typeof anim.entrenchBlend === 'number' ? anim.entrenchBlend : 0;
        if (!sp.isSprinting && entrenchKWorld > 0.005) {
          sValY *= 1.0 - 0.19 * entrenchKWorld;
          pitchLive += 0.12 * entrenchKWorld;
        }
        if (!sp.isSprinting && anim.squadAimDelta) {
          yawLive += anim.squadAimDelta;
        }
        if (!sp.isSprinting && anim.soldierAction && anim.soldierAction.kind === 'defend') {
          const p = anim.soldierAction.p;
          const drop = p < 0.52
            ? Math.sin((p / 0.52) * Math.PI * 0.5)
            : 1.0 - 0.18 * Math.sin(((p - 0.52) / 0.48) * Math.PI);
          sValY *= 1.0 - 0.15 * drop;
          pitchLive += 0.12 * drop;
        } else if (!sp.isSprinting && anim.soldierAction && anim.soldierAction.kind === 'swap') {
          const sa = anim.soldierAction;
          const p = sa.p;
          const isLead = n.soldierIdx === (sa.activeIdx || 0);
          const scaleK = isLead ? 1.0 : 0.55;
          if (p < 0.48) {
            const u = p / 0.48;
            const dip = u * u * (3 - 2 * u);
            sValY *= 1.0 - 0.075 * dip * scaleK;
            pitchLive += 0.15 * dip * scaleK;
            yawLive -= 0.14 * dip * scaleK;
          } else {
            const u = (p - 0.48) / 0.52;
            const rec = (1 - u) * (1 - u);
            sValY *= 1.0 - 0.075 * rec * scaleK;
            pitchLive += (sa.upAim ? -0.10 : -0.05) * Math.sin(u * Math.PI) * scaleK;
            yawLive -= 0.14 * rec * scaleK;
          }
        } else if (!sp.isSprinting && anim.soldierAction && anim.soldierAction.kind === 'flinch') {
          // Sharp incoming-fire duck into cover without lifting boots or shifting SquadCam anchor
          const p = anim.soldierAction.p;
          const env = p < 0.18
            ? Math.sin((p / 0.18) * Math.PI * 0.5)
            : p < 0.58
              ? 1.0 - ((p - 0.18) / 0.40) * 0.12
              : Math.pow(Math.max(0, 1.0 - (p - 0.58) / 0.42), 1.6) * 0.88;
          sValY *= 1.0 - 0.24 * env;
          pitchLive += 0.20 * env;
        }
        // Grounded living-frame idle breathing (chest compression only, ZERO vertical boot bounce, 0 GC!)
        // For enemy infantry (`anim.isEnemyIdle`), add expressive phase-staggered look-around, weapon-check & cover-peek cycles!
        let idleLeanLat = 0;
        if (!sp.isSprinting && !(anim.soldierAction && anim.soldierAction.kind)) {
          const tSec = anim.timeSec || 0;
          const sIdx = n.soldierIdx || 0;
          if (anim.isEnemyIdle) {
            const ph = sIdx * 2.17 + (anim.seed || 1) * 1.37;
            const cad = 0.86 + ((sIdx * 37 + (anim.seed || 1) * 13) % 7) * 0.045;
            const swayDamp = entrenchKWorld > 0.2 ? 0.55 : 1.0;
            const breath = Math.sin(tSec * 2.05 * cad + ph);
            const shift = Math.sin(tSec * 0.82 * cad + ph * 1.3);
            const rawScan = Math.sin(tSec * 0.62 * cad + ph * 0.91);
            const scan = rawScan * (0.65 + 0.35 * rawScan * rawScan);
            const chkU = (((tSec * cad * 0.135 + ph * 0.19) % 1) + 1) % 1;
            const chkEnv = chkU < 0.18 ? Math.sin((chkU / 0.18) * Math.PI) : 0;
            const peekU = (((tSec * cad * 0.165 + ph * 0.31) % 1) + 1) % 1;
            const peekEnv = peekU < 0.28 ? Math.sin((peekU / 0.28) * Math.PI) : 0;
            const peekSide = (sIdx % 2 === 0) ? 1 : -1;
            const peekMul = (anim.inCover || anim.inBuilding) ? 1.0 : 0.48;
            sValY *= 1.0 + (breath * 0.016 + peekEnv * 0.030 * peekMul) * swayDamp;
            rollLive += (shift * 0.026 - chkEnv * 0.052 + peekSide * peekEnv * 0.046 * peekMul) * swayDamp;
            yawLive += (scan * 0.24 - chkEnv * 0.085 + peekSide * peekEnv * 0.14 * peekMul) * swayDamp;
            pitchLive += (breath * 0.012 + chkEnv * 0.082) * swayDamp;
            idleLeanLat = (shift * 0.014 + peekSide * peekEnv * 0.062 * peekMul) * swayDamp;
          } else {
            const ph = sIdx * 1.63 + (anim.seed || 1) * 0.71;
            const swayDamp = entrenchKWorld > 0.2 ? 0.25 : 1.0;
            const breath = Math.sin(tSec * 1.85 + ph);
            const shift = Math.sin(tSec * 0.68 + ph * 1.4);
            const scan = Math.sin(tSec * 0.48 + ph * 0.9);
            sValY *= 1.0 + breath * 0.008 * swayDamp;
            rollLive += shift * 0.009 * swayDamp;
            yawLive += scan * 0.026 * swayDamp;
            pitchLive += breath * 0.007 * swayDamp;
          }
        }
        // Natural tighter braced cover posture when taking cover behind barricades, ruins, trenches or wrecks (world-space!)
        const coverKWorld = !sp.isSprinting
          ? (typeof anim.coverBlend === 'number' ? anim.coverBlend : (anim.inCover ? 1.0 : 0.0))
          : 0;
        if (coverKWorld > 0.01) {
          const sIdxCov = Math.max(0, n.soldierIdx || 0);
          sValY *= 1.0 - 0.145 * coverKWorld;
          pitchLive += (0.155 + (sIdxCov % 2) * 0.04) * coverKWorld;
          rollLive += (sIdxCov % 2 === 0 ? 0.055 : -0.055) * coverKWorld;
        }
        // Division-style wounded <50% HP hunched silhouette & injured-side cant in world-space poses!
        const woundKWorld = typeof anim.woundedRatio === 'number' ? anim.woundedRatio : 0;
        if (woundKWorld > 0.01) {
          const sIdxW = Math.max(0, n.soldierIdx || 0);
          const wBreath = Math.sin((anim.timeSec || 0) * 3.1 + sIdxW * 1.4);
          sValY *= 1.0 - (0.10 + 0.018 * wBreath) * woundKWorld;
          pitchLive += 0.145 * woundKWorld;
          rollLive += (sIdxW % 2 === 0 ? 0.085 : -0.085) * woundKWorld;
        }
        // Crisp Division-style per-soldier hit flinch jolt back when struck (world-space pose!)
        let flinchBackX = 0;
        let flinchBackZ = 0;
        if (anim.hitFlinch && anim.hitFlinch.k > 0.01 && (anim.hitFlinch.idx === (n.soldierIdx || 0) || anim.hitFlinch.idx < 0)) {
          const fk = anim.hitFlinch.k;
          const sIdxF = Math.max(0, n.soldierIdx || 0);
          pitchLive -= 0.24 * fk;
          rollLive += (sIdxF % 2 === 0 ? 0.13 : -0.13) * fk;
          flinchBackX = -Math.cos(yawLive) * 0.085 * fk;
          flinchBackZ = Math.sin(yawLive) * 0.085 * fk;
        }
        const latX = idleLeanLat !== 0 ? Math.sin(yawLive) * idleLeanLat : 0;
        const latZ = idleLeanLat !== 0 ? Math.cos(yawLive) * idleLeanLat : 0;
        if (anim.soldierDiagOut && n.soldierIdx >= 0 && n.soldierIdx < anim.soldierDiagOut.length) {
          const d = anim.soldierDiagOut[n.soldierIdx];
          d.active = !sp.hidden;
          d.worldYaw = yawLive;
          d.scY = sValY;
          d.leanLat = idleLeanLat;
          d.pitchZ = pitchLive;
        }
        const wMat = mat4TRS(sp.wx + latX + flinchBackX, wyLive, sp.wz + latZ + flinchBackZ, rollLive, yawLive, pitchLive, sVal, sValY, sVal);
        out.set(n.name, wMat);
        continue;
      }

      // Synchronous full-squad facing convergence & persistent crouched defense posture (0 GC, 0 anchor drift!)
      const isSoldierNode = n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge';
      const entrenchK = isSoldierNode && typeof anim.entrenchBlend === 'number' ? anim.entrenchBlend : 0;
      if (isSoldierNode) {
        const alignK = typeof anim.squadAimAlign === 'number' ? anim.squadAimAlign : 0;
        if (alignK > 0.001) {
          // Converge static baseRot splay smoothly toward 0 so 100% of soldiers point barrels squarely down the target sector!
          ry *= (1.0 - 0.95 * alignK);
        }
        if (anim.squadAimDelta) {
          ry += anim.squadAimDelta;
        }
        if (entrenchK > 0.005) {
          // Persistent grounded low defensive crouch (~28-30% combined drop with cover/stance: readable without squashing!)
          const isShield = n.animRole === 'shield_wedge';
          scY *= 1.0 - (isShield ? 0.11 : 0.14) * entrenchK;
          rz += (isShield ? 0.09 : 0.13) * entrenchK;
          tx -= (isShield ? 0.015 : 0.025) * entrenchK;
        }
      }

      // Grounded living-frame idle breathing & subtle sector scan for local-space foot soldiers (ZERO boot hop, 0 GC!)
      // Enemy infantry (`anim.isEnemyIdle`) run a richer phase-staggered scan + weapon-check + cover/window-peek loop!
      let localIdleLeanZ = 0;
      if (
        isSoldierNode &&
        !anim.isMoving &&
        !(anim.soldierAction && anim.soldierAction.kind)
      ) {
        const tSec = anim.timeSec || 0;
        const sIdx = n.soldierIdx || 0;
        if (anim.isEnemyIdle) {
          const ph = sIdx * 2.17 + (anim.seed || 1) * 1.37;
          const cad = 0.86 + ((sIdx * 37 + (anim.seed || 1) * 13) % 7) * 0.045;
          const swayDamp = entrenchK > 0.2 ? 0.55 : 1.0;
          const breath = Math.sin(tSec * 2.05 * cad + ph);
          const shift = Math.sin(tSec * 0.82 * cad + ph * 1.3);
          const rawScan = Math.sin(tSec * 0.62 * cad + ph * 0.91);
          const scan = rawScan * (0.65 + 0.35 * rawScan * rawScan);
          const chkU = (((tSec * cad * 0.135 + ph * 0.19) % 1) + 1) % 1;
          const chkEnv = chkU < 0.18 ? Math.sin((chkU / 0.18) * Math.PI) : 0;
          const peekU = (((tSec * cad * 0.165 + ph * 0.31) % 1) + 1) % 1;
          const peekEnv = peekU < 0.28 ? Math.sin((peekU / 0.28) * Math.PI) : 0;
          const peekSide = (sIdx % 2 === 0) ? 1 : -1;
          const peekMul = (anim.inCover || anim.inBuilding) ? 1.0 : 0.48;
          scY *= 1.0 + (breath * 0.016 + peekEnv * 0.030 * peekMul) * swayDamp;
          rx += (shift * 0.026 - chkEnv * 0.052 + peekSide * peekEnv * 0.046 * peekMul) * swayDamp;
          ry += (scan * 0.24 - chkEnv * 0.085 + peekSide * peekEnv * 0.14 * peekMul) * swayDamp;
          rz += (breath * 0.012 + chkEnv * 0.082) * swayDamp;
          localIdleLeanZ = (shift * 0.014 + peekSide * peekEnv * 0.062 * peekMul) * swayDamp;
          tz += localIdleLeanZ;
        } else {
          const ph = sIdx * 1.63 + (anim.seed || 1) * 0.71;
          const swayDamp = (entrenchK > 0.2 || (anim.squadAimAlign || 0) > 0.4) ? 0.22 : 1.0;
          const breath = Math.sin(tSec * 1.85 + ph);
          const shift = Math.sin(tSec * 0.68 + ph * 1.4);
          const scan = Math.sin(tSec * 0.48 + ph * 0.9);
          scY *= 1.0 + breath * 0.008 * swayDamp;
          rx += shift * 0.009 * swayDamp;
          ry += scan * 0.026 * swayDamp;
          rz += breath * 0.007 * swayDamp;
        }
      }

      // Grounded, weighted tactical combat animations (throw / flinch / burst / launch / lunge / swap)
      // Boots stay 100% planted (ty = 0), strictly local offsets -> ZERO SquadCam anchor drift & ZERO GC!
      if (
        (n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge') &&
        anim.soldierAction &&
        anim.soldierAction.kind
      ) {
        const sa = anim.soldierAction;
        const p = sa.p;
        const isActor = n.soldierIdx === sa.activeIdx;
        if (sa.kind === 'throw') {
          // Expressive 3-phase grenade/smoke throw (440ms):
          // Phase 1: crouch & lean laterally out onto cover edge while coiling throwing shoulder back;
          // Phase 2: drive forward & whip overhand arm through raised wrist release;
          // Phase 3: weighted recoil duck smoothly back behind cover (boots planted, 0 anchor drift, 0 GC!)
          if (isActor) {
            if (p < 0.28) {
              const u = p / 0.28;
              const s = u * u * (3 - 2 * u);
              tx -= 0.095 * s;
              tz += 0.165 * s;
              scY *= 1.0 - 0.17 * s;
              rx -= 0.18 * s;
              ry -= 0.78 * s;
              rz -= 0.26 * s;
            } else if (p < 0.56) {
              const u = (p - 0.28) / 0.28;
              const d = u * u * (3 - 2 * u);
              tx += -0.095 * (1 - d) + 0.210 * d;
              tz += 0.165 + 0.025 * Math.sin(u * Math.PI);
              scY *= 1.0 - 0.17 * (1 - d) - 0.03 * d;
              rx += -0.18 * (1 - d) + 0.16 * d;
              ry += -0.78 * (1 - d) + 0.60 * d;
              rz += -0.26 * (1 - d) + 0.30 * d;
            } else {
              const u = (p - 0.56) / 0.44;
              const rec = Math.pow(Math.max(0, 1 - u), 1.9);
              const duckSettle = Math.sin(Math.min(1, u * 1.45) * Math.PI) * 0.09;
              tx += 0.210 * rec;
              tz += 0.165 * rec;
              scY *= 1.0 - 0.03 * rec - duckSettle;
              rx += 0.16 * rec;
              ry += 0.60 * rec;
              rz += 0.30 * rec + duckSettle * 0.75;
            }
          } else {
            // Squadmates smoothly drop into low braced covering stance holding barrels downrange (boots glued to ground!)
            const brace = p < 0.20
              ? (p / 0.20) * (p / 0.20) * (3 - 2 * (p / 0.20))
              : p < 0.74
                ? 1.0
                : Math.pow(Math.max(0, 1 - (p - 0.74) / 0.26), 1.8);
            const flkSign = ((n.soldierIdx || 0) % 2 === 0) ? -1 : 1;
            scY *= 1.0 - 0.17 * brace;
            rz += 0.12 * brace;
            rx += flkSign * 0.042 * brace;
          }
        } else if (sa.kind === 'settle') {
          // Grounded post-march arrival plant into cover (~260ms weight drop onto boots & rifle shoulder lock, 0 hop!)
          const settleEnv = Math.sin(p * Math.PI) * Math.pow(Math.max(0, 1 - p * 0.45), 1.2);
          scY *= 1.0 - 0.085 * settleEnv;
          rz += 0.085 * settleEnv;
          tx += 0.028 * (1 - p) * settleEnv;
        } else if (sa.kind === 'flinch') {
          // Sharp incoming-fire reaction: squad snaps low into cover/brace and steadily returns onto sights (0 boot sink!)
          const env = p < 0.18
            ? Math.sin((p / 0.18) * Math.PI * 0.5)
            : p < 0.58
              ? 1.0 - ((p - 0.18) / 0.40) * 0.12
              : Math.pow(Math.max(0, 1.0 - (p - 0.58) / 0.42), 1.6) * 0.88;
          const idxBias = 0.88 + ((n.soldierIdx || 0) % 3) * 0.08;
          tx -= 0.036 * env * idxBias;
          scY *= 1.0 - 0.24 * env * idxBias;
          rz += 0.18 * env * idxBias;
          rx += (((n.soldierIdx || 0) % 2 === 0 ? -1 : 1) * 0.045) * env;
        } else if (sa.kind === 'lunge') {
          // Grounded close-quarters strike: forward drive without cartoon vertical hop
          if (isActor) {
            if (p < 0.42) {
              const u = p / 0.42;
              const s = u * u * (3 - 2 * u);
              tx += 0.36 * s;
              scY *= 1.0 - 0.07 * s;
              ry += 0.42 * s;
              rz += 0.18 * s;
            } else {
              const u = (p - 0.42) / 0.58;
              const rec = (1 - u) * (1 - u);
              tx += 0.36 * rec;
              scY *= 1.0 - 0.07 * rec;
              ry += 0.42 * rec;
              rz += 0.18 * rec;
            }
          } else {
            const brace = Math.sin(p * Math.PI);
            scY *= 1.0 - 0.08 * brace;
            rz += 0.06 * brace;
          }
        } else if (sa.kind === 'launch') {
          // 3-phase RPG / MANPADS kneeling deployment (520-560ms):
          // Phase 1 (0..0.34): drop onto one knee & swing tube from back onto right shoulder;
          // Phase 2 (0.34..0.66): ignition axial kickback & shoulder torque;
          // Phase 3 (0.66..1.00): weighted recovery back to ready stance (boots planted, 0 anchor drift!)
          if (isActor) {
            const upBias = sa.upAim ? -0.30 : -0.11;
            if (p < 0.34) {
              const u = p / 0.34;
              const s = u * u * (3 - 2 * u);
              const slingTwist = Math.sin(u * Math.PI) * -0.38;
              tx -= 0.038 * s;
              scY *= 1.0 - 0.21 * s;
              ry += slingTwist + 0.05 * s;
              rx -= 0.08 * Math.sin(u * Math.PI);
              rz += upBias * s;
            } else if (p < 0.66) {
              const u = (p - 0.34) / 0.32;
              const kick = Math.sin(Math.min(1, u * 1.85) * Math.PI) * Math.exp(-u * 2.2);
              const kneelHold = 1.0 - 0.28 * u;
              tx -= 0.038 * kneelHold + 0.105 * kick;
              scY *= 1.0 - 0.21 * kneelHold - 0.065 * kick;
              rx -= 0.095 * kick;
              ry -= 0.08 * kick;
              rz += upBias * kneelHold + 0.115 * kick;
            } else {
              const u = (p - 0.66) / 0.34;
              const rec = (1 - u) * (1 - u);
              tx -= 0.028 * rec;
              scY *= 1.0 - 0.15 * rec;
              rz += upBias * 0.72 * rec;
            }
          } else {
            // Squadmates crouch-brace low & angle away from rear backblast cone (boots planted)
            const duck = Math.sin(p * Math.PI);
            const flkSign = ((n.soldierIdx || 0) % 2 === 0) ? -1 : 1;
            scY *= 1.0 - 0.16 * duck;
            rz += 0.11 * duck;
            ry += flkSign * 0.22 * duck;
          }
        } else if (sa.kind === 'burst') {
          // Alive firing dynamics:
          // - MG gunner (`sa.isMg && isActor`): drops low onto bipod/cover edge + rapid cyclic barrel/shoulder micro-vibration;
          // - Riflemen: pronounced shoulder-pocket recoil, rearward torso rock & muzzle climb stabilization!
          if (sa.isMg && isActor) {
            const bipodIn = p < 0.16
              ? (p / 0.16) * (p / 0.16) * (3 - 2 * (p / 0.16))
              : p < 0.86
                ? 1.0
                : Math.pow(Math.max(0, 1 - (p - 0.86) / 0.14), 1.8);
            const fireEnv = p >= 0.12 && p <= 0.90 ? 1.0 : 0.0;
            const vib = Math.sin(p * Math.PI * 16.0) * fireEnv;
            const pulsePhase = (p * 5.0) % 1.0;
            const pulseKick = pulsePhase < 0.26
              ? (pulsePhase / 0.26)
              : Math.exp(-((pulsePhase - 0.26) / 0.74) * 3.8);
            tx += 0.062 * bipodIn - (0.030 * pulseKick + 0.014 * Math.abs(vib)) * fireEnv;
            scY *= 1.0 - 0.155 * bipodIn - 0.016 * Math.abs(vib);
            rz += 0.145 * bipodIn - (0.028 * pulseKick + 0.018 * vib) * fireEnv;
            rx += 0.024 * vib * fireEnv;
            ry -= (0.032 * pulseKick + 0.016 * vib) * fireEnv;
          } else if (isActor || n.soldierIdx === 0 || n.soldierIdx === 1 || n.soldierIdx === 2) {
            const stagger = (n.soldierIdx || 0) * 0.08;
            const pulsePhase = ((p + stagger) * 5.0) % 1.0;
            const pulseKick = pulsePhase < 0.24
              ? (pulsePhase / 0.24)
              : Math.exp(-((pulsePhase - 0.24) / 0.76) * 3.5);
            const env = (1 - p * 0.18) * (isActor ? 1.0 : 0.72);
            const rockBack = Math.sin(p * Math.PI) * (isActor ? 0.026 : 0.016);
            const climb = Math.sin(p * Math.PI) * 0.022 * (isActor ? 1.0 : 0.60);
            tx -= (0.042 * pulseKick * env + rockBack);
            scY *= 1.0 - 0.045 * pulseKick * env;
            rx -= 0.048 * pulseKick * env;
            ry -= 0.058 * pulseKick * env;
            rz -= (0.044 * pulseKick * env + climb);
          }
        } else if (sa.kind === 'defend') {
          // Expressive grounded ~460ms «Оборона» drop-into-cover animation: ALL soldiers smoothly drop into
          // braced defensive stance and lock barrels onto target sector (boots 100% planted, 0 anchor drift!)
          const isShield = n.animRole === 'shield_wedge';
          const stagger = Math.min(0.14, ((n.soldierIdx || 0) % 4) * 0.032);
          const lp = Math.max(0, Math.min(1, (p - stagger) / Math.max(0.25, 1.0 - stagger)));
          const drop = lp < 0.52
            ? Math.sin((lp / 0.52) * Math.PI * 0.5)
            : 1.0 - 0.16 * Math.sin(((lp - 0.52) / 0.48) * Math.PI);
          scY *= 1.0 - (isShield ? 0.07 : 0.095) * drop;
          rz += (isShield ? 0.08 : 0.12) * drop;
          tx -= (isShield ? 0.014 : 0.024) * drop;
          rx += (((n.soldierIdx || 0) % 2 === 0 ? -1 : 1) * 0.022) * drop;
        } else if (sa.kind === 'swap') {
          // Grounded ~220ms weapon swap (compact crouch-dip, zero floating/sinking!)
          const scaleK = isActor ? 1.0 : 0.55;
          if (p < 0.48) {
            const u = p / 0.48;
            const dip = u * u * (3 - 2 * u);
            scY *= 1.0 - 0.075 * dip * scaleK;
            rz += 0.14 * dip * scaleK;
            ry -= 0.14 * dip * scaleK;
          } else {
            const u = (p - 0.48) / 0.52;
            const rec = (1 - u) * (1 - u);
            scY *= 1.0 - 0.075 * rec * scaleK;
            rz += (sa.upAim ? -0.10 : -0.05) * Math.sin(u * Math.PI) * scaleK;
            ry -= 0.14 * rec * scaleK;
          }
        }
      }

      // Articulated running legs & grounded stance transfer (anti-phase stride while moving, wounded limp <50% HP, barricade vault tuck!)
      if (n.animRole === 'soldier_leg_l' || n.animRole === 'soldier_leg_r') {
        const sp = Array.isArray(anim.worldSoldierPoses) && n.soldierIdx >= 0 ? anim.worldSoldierPoses[n.soldierIdx] : null;
        const running = Boolean(sp?.isSprinting || (anim.isMoving && !sp));
        const sign = n.animRole === 'soldier_leg_l' ? 1 : -1;
        const woundK = typeof anim.woundedRatio === 'number' ? anim.woundedRatio : 0;
        const vaultK = typeof sp?.vaultK === 'number' ? sp.vaultK : 0;
        if (vaultK > 0.05) {
          // 3-phase barricade hurdle leg articulation: lead leg mounts cover -> scissor transfer across crest -> drop landing!
          const vPh = typeof sp?.vaultPhase === 'number' ? sp.vaultPhase : 0.5;
          const scissor = Math.sin(vPh * Math.PI * 2.0);
          if (sign > 0) {
            rz -= (0.68 + 0.18 * Math.max(0, scissor)) * vaultK;
            tx += (0.072 + 0.018 * Math.max(0, scissor)) * vaultK;
            ty += 0.068 * vaultK;
          } else {
            rz += (0.48 - 0.22 * Math.max(0, -scissor)) * vaultK;
            tx -= (0.050 - 0.022 * Math.max(0, -scissor)) * vaultK;
            ty += (0.034 + 0.024 * Math.max(0, -scissor)) * vaultK;
          }
        } else if (running) {
          const speedMul = woundK > 0.01 ? (1.0 - 0.34 * woundK) : 1.0;
          const phase = (anim.timeSec || 0) * (13.8 * speedMul) + (n.soldierIdx || 0) * 1.37 + (anim.seed || 1) * 0.5;
          const asymMul = (woundK > 0.01 && sign < 0) ? (1.0 - 0.54 * woundK) : 1.0;
          const stride = Math.sin(phase) * sign * asymMul;
          const lift = Math.max(0, Math.cos(phase + (sign > 0 ? 0 : Math.PI))) * asymMul;
          const strideGain = typeof sp?.strideEnv === 'number' ? sp.strideEnv : 1.0;
          rz += stride * 0.76 * strideGain;
          tx += stride * 0.036 * strideGain;
          ty += lift * 0.028 * strideGain;
        } else if (n.basePose === 'kneel') {
          // Grounded tactical kneeling leg stagger at rest (left foot braced forward, right knee tucked low)
          if (n.animRole === 'soldier_leg_l') {
            tx += 0.055;
            rz -= 0.24;
          } else {
            tx -= 0.048;
            ty -= 0.035;
            rz += 0.56;
          }
        } else {
          // Grounded staggered combat foot stance; dynamically kneels for RPG/MANPADS, braces & shifts weight during fire/throw/turning!
          const saLeg = anim.soldierAction && anim.soldierAction.kind ? anim.soldierAction : null;
          const isLegActor = Boolean(saLeg && n.soldierIdx === saLeg.activeIdx);
          const turnAmt = typeof anim.squadAimDelta === 'number' ? Math.min(1, Math.abs(anim.squadAimDelta) * 1.35) : 0;
          const legCoverK = Math.max(
            typeof anim.coverBlend === 'number' ? anim.coverBlend : (anim.inCover ? 1.0 : 0.0),
            typeof anim.entrenchBlend === 'number' ? anim.entrenchBlend : 0
          );
          if (saLeg && saLeg.kind === 'launch' && isLegActor) {
            // Kneel cleanly onto right knee & plant left boot forward for RPG/MANPADS shoulder fire!
            const pL = saLeg.p;
            const kneelK = pL < 0.30
              ? (pL / 0.30) * (pL / 0.30) * (3 - 2 * (pL / 0.30))
              : pL < 0.72
                ? 1.0
                : Math.pow(Math.max(0, 1 - (pL - 0.72) / 0.28), 1.8);
            if (sign > 0) {
              tx += 0.026 + 0.048 * kneelK;
              rz -= 0.10 + 0.22 * kneelK;
            } else {
              tx -= 0.026 + 0.042 * kneelK;
              ty -= 0.052 * kneelK;
              rz += 0.10 + 0.56 * kneelK;
            }
          } else if (saLeg && saLeg.kind === 'throw' && isLegActor) {
            // Cover-edge step-out & hip-drive pivot during grenade throw
            const pT = saLeg.p;
            const driveK = Math.sin(Math.min(1, pT * 1.25) * Math.PI);
            if (sign > 0) {
              tx += 0.026 + 0.052 * driveK;
              rz -= 0.10 + 0.20 * driveK;
            } else {
              tx -= 0.026 + 0.040 * driveK;
              ty -= 0.020 * driveK;
              rz += 0.10 + 0.24 * driveK;
            }
          } else if (saLeg && saLeg.kind === 'burst') {
            // Recoil foot-brace & subtle weight transfer during MG/rifle firing
            const pB = saLeg.p;
            const braceK = Math.sin(pB * Math.PI);
            const shiftStep = Math.sin(pB * Math.PI * 2.0) * 0.022 * sign;
            if (sign > 0) {
              tx += 0.026 + 0.030 * braceK + shiftStep;
              rz -= 0.10 + 0.14 * braceK;
            } else {
              tx -= 0.026 + 0.034 * braceK - shiftStep;
              ty -= (saLeg.isMg && isLegActor ? 0.032 : 0.016) * braceK;
              rz += 0.10 + (saLeg.isMg && isLegActor ? 0.26 : 0.16) * braceK;
            }
          } else if (legCoverK > 0.04) {
            if (sign > 0) {
              tx += 0.026 + 0.036 * legCoverK;
              rz -= 0.10 + 0.18 * legCoverK;
            } else {
              tx -= 0.026 + 0.032 * legCoverK;
              ty -= 0.026 * legCoverK;
              rz += 0.10 + 0.38 * legCoverK;
            }
          } else {
            // Athletic bladed ready stance: front lead boot braced slightly forward, rear boot offset back
            tx += sign * 0.034;
            rz -= sign * 0.13;
          }
          // Subtle grounded foot-shuffle pivot whenever squad turns onto a new threat/hover direction!
          if (turnAmt > 0.08) {
            const turnPh = (anim.timeSec || 0) * 14.5 + (n.soldierIdx || 0) * 1.4;
            const stepW = Math.sin(turnPh) * sign * turnAmt;
            tx += stepW * 0.026;
            rz += stepW * 0.22;
            ty += Math.max(0, Math.cos(turnPh + (sign > 0 ? 0 : Math.PI))) * 0.016 * turnAmt;
          }
        }
      } else if (n.animRole === 'turret') {
        ry += anim.turretYaw || 0;
        if (anim.turretPopped) {
          ty += 0.28;
          rx += 0.32;
          rz += 0.26;
        }
      } else if (n.animRole === 'barrel') {
        rz += anim.barrelPitch || 0;
        tx -= anim.recoil || 0;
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
          // Baseplate violently jumps & slams down into wet mud on shot ignition!
          const kick = Math.sin(Math.min(1, (lp - 0.62) / 0.34) * Math.PI);
          ty -= 0.062 * kick;
          rz += 0.09 * kick;
        }
      } else if (n.animRole === 'mortar_arms') {
        const lp = anim.mortarLoadPhase;
        if (typeof lp === 'number' && lp >= 0) {
          if (lp < 0.48) {
            const u = lp / 0.48;
            rz += 0.42 * u; // Lift bomb with both hands up to high-angle muzzle!
          } else {
            const u = Math.min(1, (lp - 0.48) / 0.24);
            // Snap both hands back & up to clamp helmet ears as loader ducks!
            tx -= 0.14 * u;
            ty += 0.12 * u;
            rz += 0.42 + 0.85 * u;
          }
        }
      } else if (n.animRole === 'mortar_loader') {
        const lp = anim.mortarLoadPhase;
        if (typeof lp === 'number' && lp >= 0) {
          if (lp < 0.48) {
            // Lean forward lifting finned bomb over high-angle mortar muzzle!
            const u = lp / 0.48;
            tx += 0.16 * u;
            tz -= 0.14 * u;
            rz -= 0.14 * u;
          } else {
            // Sharply duck down & clamp ears as bomb slides down tube and baseplate slams mud!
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
            // Bomb drops straight down inside the mortar tube!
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
        ty += Math.sin((anim.timeSec || 0) * 3.8 + (anim.seed || 0)) * 0.08;
      } else if (n.animRole === 'flag') {
        ry += Math.sin((anim.timeSec || 0) * 4.5) * 0.14;
      } else if (n.animRole === 'whip_antenna') {
        // Springy elastic whip-antenna sway driven by turret slew velocity, brake/recoil impulse & engine idle hum
        const tS = anim.timeSec || 0;
        const sd = anim.seed || 1;
        const slewVel = Math.max(-1.6, Math.min(1.6, anim.turretAngularVel || 0));
        const imp = Math.max(0, Math.min(1.5, anim.antennaImpulse || 0));
        const idleFlutter = Math.sin(tS * 5.6 + sd * 1.9) * 0.032 + Math.sin(tS * 12.8 + sd) * 0.012;
        const dampOsc = imp > 0.005 ? (Math.sin(tS * 14.5 + sd * 0.7) * 0.28 * imp) : 0;
        rx += idleFlutter + slewVel * 0.19 + dampOsc * 0.45;
        rz += Math.cos(tS * 4.4 + sd * 1.3) * 0.026 - dampOsc;
      } else if (n.animRole === 'squad_soldier') {
        const sIdx = Math.max(0, n.soldierIdx || 0);
        const coverK = typeof anim.coverBlend === 'number' ? anim.coverBlend : (anim.inCover ? 1.0 : 0.0);
        const turnRate = anim.turnRate || 0;
        const alignK = typeof anim.squadAimAlign === 'number' ? anim.squadAimAlign : 0;
        if (anim.onBridge && n.colShift) {
          // Single-file tactical bridge/pontoon crossing column!
          tx += n.colShift[0];
          tz += n.colShift[1];
        } else if (coverK > 0.005) {
          // Tighter natural braced cover crouch + staggered "лесенкой" echelon leaning forward into sectors (shoulders below cover crest!)
          const echelonDepth = ((sIdx % 3) - 1) * 0.055;
          tz *= (1.0 - 0.22 * coverK);
          tx = tx * (1.0 - 0.10 * coverK) + echelonDepth * coverK;
          scY *= (1.0 - 0.165 * coverK);
          rz += (0.145 + (sIdx % 2) * 0.045) * coverK;
          rx += (sIdx % 2 === 0 ? 0.052 : -0.052) * coverK;
          // Staggered sector-watch yaw (<= 0.096 rad total spread, converging cleanly to 0 when aim-aligned!)
          const sectorYaw = sIdx === 0 ? 0 : (sIdx % 2 === 1 ? 0.048 : -0.046);
          ry += sectorYaw * coverK * (1.0 - 0.90 * alignK);
        }
        if (Math.abs(turnRate) > 0.01) {
          // Natural smooth flanker pivot step during squad hull turn (0 GC, 0 anchor drift!)
          tx += Math.max(-0.055, Math.min(0.055, -tz * turnRate * 0.12));
          ry += Math.max(-0.10, Math.min(0.10, turnRate * 0.12));
        }
        // Division-style wounded <50% HP hunched silhouette & injured-side cant (readable without UI text!)
        const woundKNode = typeof anim.woundedRatio === 'number' ? anim.woundedRatio : 0;
        if (woundKNode > 0.01) {
          const wBreath = Math.sin((anim.timeSec || 0) * 3.1 + sIdx * 1.4);
          scY *= 1.0 - (0.10 + 0.018 * wBreath) * woundKNode;
          rz += 0.145 * woundKNode;
          rx += (sIdx % 2 === 0 ? 0.085 : -0.085) * woundKNode;
        }
        // Crisp Division-style per-soldier hit flinch jolt back when struck!
        if (anim.hitFlinch && anim.hitFlinch.k > 0.01 && (anim.hitFlinch.idx === sIdx || anim.hitFlinch.idx < 0)) {
          const fk = anim.hitFlinch.k;
          tx -= 0.092 * fk;
          rz -= 0.24 * fk;
          rx += (sIdx % 2 === 0 ? 0.13 : -0.13) * fk;
        }
        if (anim.marchMode === 'bound_pairs' || anim.marchMode === 'shield_advance') {
          // Grounded tactical advance stride (torso roll, counter-shoulder twist, knee absorption — slowed asymmetric limp if <50% HP!)
          const spdK = woundKNode > 0.01 ? (1.0 - 0.34 * woundKNode) : 1.0;
          const ph = (anim.marchPhase || 0) * (7.2 * spdK) + sIdx * 1.15;
          scY *= 1.0 - Math.abs(Math.sin(ph)) * (0.026 + 0.032 * woundKNode);
          rz += 0.145 + Math.abs(Math.sin(ph)) * 0.035;
          rx += Math.sin(ph) * (0.058 + 0.072 * woundKNode) + 0.055 * woundKNode;
          ry += Math.sin(ph) * 0.068;
        }
      } else if (n.animRole === 'squad_pair_a' || n.animRole === 'squad_pair_b') {
        if (anim.marchMode === 'bound_pairs') {
          const ph = (anim.marchPhase || 0) * 7.2 + (n.animRole === 'squad_pair_b' ? 0.65 : 0);
          scY *= 1.0 - Math.abs(Math.sin(ph)) * 0.024;
          rz += 0.135;
          rx += Math.sin(ph) * 0.052;
        }
      } else if (n.animRole === 'shield_wedge') {
        const coverK = typeof anim.coverBlend === 'number' ? anim.coverBlend : (anim.inCover ? 1.0 : 0.0);
        const turnRate = anim.turnRate || 0;
        const woundKShield = typeof anim.woundedRatio === 'number' ? anim.woundedRatio : 0;
        if (coverK > 0.005) {
          // Ballistic shield pointman braces forward into echelon lead with shoulders tucked behind barrier crest
          scY *= (1.0 - 0.125 * coverK);
          rz += 0.13 * coverK;
          tx += 0.045 * coverK;
        }
        if (Math.abs(turnRate) > 0.01) {
          // Synchronize shield pointman turn lead identically with squad_soldier flankers!
          ry += Math.max(-0.10, Math.min(0.10, turnRate * 0.12));
        }
        if (woundKShield > 0.01) {
          const wBreath = Math.sin((anim.timeSec || 0) * 3.1);
          scY *= 1.0 - (0.09 + 0.015 * wBreath) * woundKShield;
          rz += 0.125 * woundKShield;
          rx += 0.075 * woundKShield;
        }
        if (anim.hitFlinch && anim.hitFlinch.k > 0.01 && (anim.hitFlinch.idx === 0 || anim.hitFlinch.idx < 0)) {
          const fk = anim.hitFlinch.k;
          tx -= 0.085 * fk;
          rz -= 0.22 * fk;
          rx += 0.11 * fk;
        }
        if (anim.marchMode === 'shield_advance') {
          const spdK = woundKShield > 0.01 ? (1.0 - 0.34 * woundKShield) : 1.0;
          const ph = (anim.marchPhase || 0) * (7.2 * spdK);
          scY *= 1.0 - Math.abs(Math.sin(ph)) * (0.022 + 0.028 * woundKShield);
          rz += 0.125;
          rx += Math.sin(ph) * (0.044 + 0.062 * woundKShield) + 0.045 * woundKShield;
          ry += Math.sin(ph) * 0.042;
        }
      }

      if (isSoldierNode && anim.soldierDiagOut && n.soldierIdx >= 0 && n.soldierIdx < anim.soldierDiagOut.length) {
        const d = anim.soldierDiagOut[n.soldierIdx];
        d.active = true;
        d.worldYaw = (anim.rootBaseYaw || 0) + ry;
        d.scY = (anim.rootScaleY || 1.0) * sc * scY;
        d.leanLat = localIdleLeanZ;
        d.pitchZ = rz;
      }

      mat4TRS(tx, ty, tz, rx, ry, rz, sc, sc * scY, sc, tmpLocal);
      const worldMat = mat4Mul(pMat, tmpLocal);
      out.set(n.name, worldMat);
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

  upload(key, floatData) {
    const gl = this.gl;
    if (!gl || !floatData || !floatData.length) return null;
    const prev = this._map.get(key);
    if (prev) {
      gl.bindBuffer(gl.ARRAY_BUFFER, prev.buf);
      gl.bufferData(gl.ARRAY_BUFFER, floatData, gl.STATIC_DRAW);
      prev.count = floatData.length / VERTEX_FLOATS;
      return prev;
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, floatData, gl.STATIC_DRAW);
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

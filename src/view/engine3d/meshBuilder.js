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
   * Detailed armored tire / road wheel with rubber tread, steel hub rim & central axle bolt.
   */
  addWheel(cx, cy, cz, radius, width, hubCol, opts = {}) {
    const tireCol = opts.tireCol || [0.10, 0.105, 0.115];
    const heat = opts.heat ?? 0.34; // Friction-warm wheels in FLIR!
    this.addCylinder(cx, cy, cz, radius, radius, width, 'z', opts.segs || 10, tireCol, {
      spec: 0.14,
      heat
    });
    this.addCylinder(cx, cy, cz, radius * 0.56, radius * 0.56, width * 1.07, 'z', 8, hubCol, {
      spec: 0.42,
      heat: heat * 0.8
    });
    this.addCylinder(cx, cy, cz, radius * 0.22, radius * 0.22, width * 1.15, 'z', 6, shadeCol(hubCol, 0.65), {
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
   * Stacked organic row of sandbags for trenches, dugouts, garrisoned windows & checkpoints.
   */
  addSandbagRow(x0, y0, z0, x1, z1, count, layers, col = [0.58, 0.52, 0.39], bagR = 0.075) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const yaw = Math.atan2(-dz, dx);
    const segLen = Math.hypot(dx, dz) / Math.max(1, count);
    for (let l = 0; l < layers; l++) {
      const stagger = (l % 2) * 0.45;
      const n = l % 2 === 0 ? count : Math.max(1, count - 1);
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5 + stagger) / Math.max(1, count);
        const px = x0 + dx * u;
        const pz = z0 + dz * u;
        const py = y0 + bagR * 0.82 + l * (bagR * 1.48);
        const tint = shadeCol(col, 0.92 + ((i * 7 + l * 13) % 5) * 0.04);
        this.addBeveledBox(px, py, pz, segLen * 0.92, bagR * 1.55, bagR * 2.1, tint, bagR * 0.35, {
          rotY: yaw,
          spec: 0.08,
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
   * Articulated 3D Soldier / UAV Operator figurine (legs, armored vest torso, helmet, rifle or FPV goggles + controller).
   */
  addSoldier3D(x, y, z, yaw, pal, opts = {}) {
    const scale = opts.scale ?? 1.0;
    const pose = opts.pose || 'stand'; // 'stand' | 'kneel' | 'fpv_op'
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const local = (lx, ly, lz) => [x + (lx * c + lz * s) * scale, y + ly * scale, z + (-lx * s + lz * c) * scale];
    const bodyHeat = 0.88; // Warm human thermal signature in FLIR!
    const uniform = pal.uniform || pal.hull;
    const vest = shadeCol(uniform, 0.72);
    const helmet = pal.helmet || shadeCol(uniform, 0.84);
    const skin = [0.78, 0.62, 0.50];
    const gun = [0.14, 0.15, 0.17];

    const crouchY = pose === 'kneel' || pose === 'fpv_op' ? -0.10 : 0;
    // Boots & legs
    for (const side of [-0.055, 0.055]) {
      const [lx, ly, lz] = local(0, 0.14 + crouchY * 0.4, side);
      this.addBox(lx, ly, lz, 0.08 * scale, (0.28 + crouchY * 0.6) * scale, 0.08 * scale, shadeCol(uniform, 0.82), {
        rotY: yaw, spec: 0.1, heat: bodyHeat * 0.75
      });
    }
    // Armored plate-carrier torso
    const [tx, ty, tz] = local(0, 0.39 + crouchY, 0);
    this.addBeveledBox(tx, ty, tz, 0.15 * scale, 0.25 * scale, 0.21 * scale, vest, 0.02 * scale, {
      rotY: yaw, spec: 0.15, heat: bodyHeat * 0.82
    });
    // Faction IFF armband patch on shoulder
    const [ix, iy, iz] = local(0.01, 0.45 + crouchY, 0.115);
    this.addBox(ix, iy, iz, 0.06 * scale, 0.05 * scale, 0.03 * scale, pal.iff, {
      rotY: yaw, spec: 0.2, heat: bodyHeat
    });
    // Head + Ballistic Kevlar Helmet
    const [hx, hy, hz] = local(0.01, 0.57 + crouchY, 0);
    this.addBox(hx, hy, hz, 0.10 * scale, 0.11 * scale, 0.10 * scale, skin, {
      rotY: yaw, spec: 0.12, heat: 0.96
    });
    this.addHemisphere(hx, hy + 0.02 * scale, hz, 0.072 * scale, 4, 8, helmet, 0.22, 0.65);

    if (pose === 'fpv_op') {
      // Chunky black FPV Goggles with twin stubby antennas + handheld RC transmitter!
      const [gx, gy, gz] = local(0.065, 0.565 + crouchY, 0);
      this.addBox(gx, gy, gz, 0.055 * scale, 0.055 * scale, 0.115 * scale, [0.08, 0.09, 0.11], {
        rotY: yaw, spec: 0.55, heat: 0.55
      });
      const [cx, cy, cz] = local(0.14, 0.37 + crouchY, 0);
      this.addBox(cx, cy, cz, 0.08 * scale, 0.05 * scale, 0.13 * scale, [0.16, 0.18, 0.21], {
        rotY: yaw, spec: 0.45, heat: 0.45
      });
    } else if (opts.weapon !== 'none') {
      // Assault rifle / LMG / mine-detector held forward
      const len = opts.weapon === 'lmg' ? 0.46 : opts.weapon === 'detector' ? 0.54 : 0.36;
      const [rx, ry, rz] = local(0.18, 0.40 + crouchY, 0.05);
      this.addBox(rx, ry, rz, len * scale, 0.045 * scale, 0.04 * scale, gun, {
        rotY: yaw, rotZ: opts.weapon === 'detector' ? -0.52 : 0.04, spec: 0.55, heat: 0.48
      });
      if (opts.weapon === 'detector') {
        const [dx, dy, dz] = local(0.40, 0.22 + crouchY, 0.05);
        this.addCylinder(dx, dy, dz, 0.09 * scale, 0.09 * scale, 0.025 * scale, 'y', 8, [0.85, 0.68, 0.18], { spec: 0.4, heat: 0.25 });
      }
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
    this.animRole = opts.animRole || null; // 'turret' | 'barrel' | 'rotor' | 'radar' | 'flag' | 'hover'
    this.baseRot = opts.baseRot || [0, 0, 0];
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

      if (n.animRole === 'turret') {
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
        ry += (anim.timeSec || 0) * 2.4;
      } else if (n.animRole === 'hover') {
        ty += Math.sin((anim.timeSec || 0) * 3.8 + (anim.seed || 0)) * 0.08;
      } else if (n.animRole === 'flag') {
        ry += Math.sin((anim.timeSec || 0) * 4.5) * 0.14;
      }

      mat4TRS(tx, ty, tz, rx, ry, rz, 1, 1, 1, tmpLocal);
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

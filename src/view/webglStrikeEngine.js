// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Autonomous Zero-CDN 3D WebGL Strike Engine
// Pure WebGL1 perspective 3D renderer for:
//   1) FPV / Cruise Missile / Bomber first-person angled dive camera (PiP)
//   2) 3D Armor & Strongpoint Impact Cutaway with flying 3D ERA bricks,
//      detached skirts/wheels/sandbags, molten breach & Battleships sector glow
// Sleeps completely outside strike playback (0 ms overhead on tactical map)
// and falls back gracefully if WebGL is unavailable.
// ═══════════════════════════════════════════════════════════════════════════

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Minimal Fast Column-Major Mat4 Math (Zero Dependencies) ───────────────

function mat4Identity() {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
}

function mat4Mul(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4]     = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0
  ]);
}

function mat4LookAt(eye, target, up) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1
  ]);
}

function mat4TRS(tx, ty, tz, rx, ry, rz, sx, sy, sz) {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  // R = Rz * Ry * Rx
  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;
  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;
  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;

  return new Float32Array([
    r00 * sx, r10 * sx, r20 * sx, 0,
    r01 * sy, r11 * sy, r21 * sy, 0,
    r02 * sz, r12 * sz, r22 * sz, 0,
    tx, ty, tz, 1
  ]);
}

// ── Procedural Faceted 3D Geometry Builder (Pos3 + Norm3 + Color3) ────────

class MeshBuilder {
  constructor() {
    this.data = []; // interleaved: px,py,pz, nx,ny,nz, r,g,b
  }

  _pushTri(p0, p1, p2, col) {
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    const [r, g, b] = col;
    this.data.push(
      p0[0], p0[1], p0[2], nx, ny, nz, r, g, b,
      p1[0], p1[1], p1[2], nx, ny, nz, r, g, b,
      p2[0], p2[1], p2[2], nx, ny, nz, r, g, b
    );
  }

  addQuad(p0, p1, p2, p3, col) {
    this._pushTri(p0, p1, p2, col);
    this._pushTri(p0, p2, p3, col);
  }

  /**
   * Add an axis-aligned or sloped box centered at (cx, cy, cz) with size (sx, sy, sz).
   * Optional taperTop (0..1) slopes top face inward for modern sloped tank hulls/turrets.
   */
  addBox(cx, cy, cz, sx, sy, sz, col, opts = {}) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const tx = hx * (opts.taperTopX ?? 1);
    const tz = hz * (opts.taperTopZ ?? 1);
    const shiftTopX = opts.shiftTopX ?? 0;
    const shiftTopZ = opts.shiftTopZ ?? 0;
    const rotY = opts.rotY ?? 0;
    const rotZ = opts.rotZ ?? 0;
    const crY = Math.cos(rotY), srY = Math.sin(rotY);
    const crZ = Math.cos(rotZ), srZ = Math.sin(rotZ);

    const xform = (lx, ly, lz) => {
      // rotZ then rotY then translate
      const x1 = lx * crZ - ly * srZ;
      const y1 = lx * srZ + ly * crZ;
      const z1 = lz;
      const x2 = x1 * crY + z1 * srY;
      const z2 = -x1 * srY + z1 * crY;
      return [cx + x2, cy + y1, cz + z2];
    };

    const b0 = xform(-hx, -hy, -hz);
    const b1 = xform( hx, -hy, -hz);
    const b2 = xform( hx, -hy,  hz);
    const b3 = xform(-hx, -hy,  hz);

    const t0 = xform(-tx + shiftTopX, hy, -tz + shiftTopZ);
    const t1 = xform( tx + shiftTopX, hy, -tz + shiftTopZ);
    const t2 = xform( tx + shiftTopX, hy,  tz + shiftTopZ);
    const t3 = xform(-tx + shiftTopX, hy,  tz + shiftTopZ);

    const topCol = opts.topCol || col;
    const sideCol = opts.sideCol || [col[0] * 0.9, col[1] * 0.9, col[2] * 0.9];
    const darkCol = [col[0] * 0.72, col[1] * 0.72, col[2] * 0.72];

    this.addQuad(t3, t2, t1, t0, topCol); // +Y top
    this.addQuad(b0, b1, b2, b3, darkCol); // -Y bottom
    this.addQuad(b3, b2, t2, t3, sideCol); // +Z front
    this.addQuad(b1, b0, t0, t1, sideCol); // -Z back
    this.addQuad(b2, b1, t1, t2, col);     // +X right
    this.addQuad(b0, b3, t3, t0, col);     // -X left
  }

  /**
   * Add a faceted 3D cylinder / wheel / barrel along X, Y, or Z axis.
   */
  addCylinder(cx, cy, cz, r, len, axis, segs, col) {
    const half = len * 0.5;
    const ptsA = [];
    const ptsB = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a) * r;
      const sa = Math.sin(a) * r;
      if (axis === 'x') {
        ptsA.push([cx - half, cy + ca, cz + sa]);
        ptsB.push([cx + half, cy + ca, cz + sa]);
      } else if (axis === 'z') {
        ptsA.push([cx + ca, cy + sa, cz - half]);
        ptsB.push([cx + ca, cy + sa, cz + half]);
      } else {
        ptsA.push([cx + ca, cy - half, cz + sa]);
        ptsB.push([cx + ca, cy + half, cz + sa]);
      }
    }
    const capCol = [col[0] * 0.82, col[1] * 0.82, col[2] * 0.82];
    const cA = axis === 'x' ? [cx - half, cy, cz] : axis === 'z' ? [cx, cy, cz - half] : [cx, cy - half, cz];
    const cB = axis === 'x' ? [cx + half, cy, cz] : axis === 'z' ? [cx, cy, cz + half] : [cx, cy + half, cz];
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.addQuad(ptsA[i], ptsB[i], ptsB[j], ptsA[j], col);
      this._pushTri(cA, ptsA[j], ptsA[i], capCol);
      this._pushTri(cB, ptsB[i], ptsB[j], capCol);
    }
  }

  build() {
    return new Float32Array(this.data);
  }
}

// ── Faceted 3D Vehicle, Building & Battlefield Mesh Recipes ───────────────

function getFactionPalette(isPlayer) {
  return isPlayer
    ? {
        hull: [0.30, 0.39, 0.31],
        hullLight: [0.39, 0.49, 0.39],
        turret: [0.34, 0.44, 0.35],
        era: [0.25, 0.34, 0.27],
        iff: [0.20, 0.66, 0.94]
      }
    : {
        hull: [0.34, 0.36, 0.29],
        hullLight: [0.43, 0.45, 0.36],
        turret: [0.38, 0.40, 0.32],
        era: [0.28, 0.31, 0.25],
        iff: [0.86, 0.28, 0.24]
      };
}

function buildGroundMesh() {
  const m = new MeshBuilder();
  // Main battlefield earth slab
  m.addBox(0, -0.25, 0, 22, 0.5, 22, [0.16, 0.17, 0.14], { topCol: [0.20, 0.21, 0.17] });
  // Asphalt road strip running along X
  m.addBox(0, 0.015, 0, 22, 0.03, 3.4, [0.18, 0.19, 0.21], { topCol: [0.22, 0.23, 0.25] });
  // Road center markings
  for (let x = -8; x <= 8; x += 2.6) {
    m.addBox(x, 0.035, 0, 1.1, 0.015, 0.12, [0.62, 0.56, 0.36]);
  }
  // Sculpted shell craters & berms
  const craters = [[-3.6, 2.7, 0.9], [4.1, -2.9, 1.1], [-4.8, -3.2, 0.75], [3.4, 3.6, 0.85]];
  for (const [cx, cz, rad] of craters) {
    m.addCylinder(cx, 0.05, cz, rad, 0.14, 'y', 8, [0.24, 0.21, 0.16]);
    m.addCylinder(cx, 0.07, cz, rad * 0.68, 0.15, 'y', 8, [0.10, 0.09, 0.08]);
  }
  // Distant ruined concrete wall blocks for depth parallax in FPV dive
  m.addBox(-5.2, 0.65, -4.6, 2.4, 1.3, 0.45, [0.34, 0.35, 0.36]);
  m.addBox(5.6, 0.9, 4.4, 2.0, 1.8, 1.8, [0.30, 0.31, 0.33]);
  m.addBox(5.6, 1.2, 3.48, 0.45, 0.5, 0.08, [0.08, 0.10, 0.13]);
  return m.build();
}

function buildTankMesh(isPlayer, damagedSectors = [0, 0, 0, 0], killed = false) {
  const m = new MeshBuilder();
  const pal = getFactionPalette(isPlayer);
  const darkMetal = [0.14, 0.15, 0.16];
  const trackCol = [0.11, 0.11, 0.12];
  const scorch = [0.10, 0.08, 0.07];

  // Tracks & 6 road wheels per side
  for (const side of [-1, 1]) {
    const z = side * 0.92;
    const trackBroken = damagedSectors[1] >= 2;
    m.addBox(0, 0.30, z, 3.15, 0.52, 0.44, trackBroken ? scorch : trackCol);
    for (let i = -2.5; i <= 2.5; i += 1.0) {
      if (trackBroken && side === 1 && Math.abs(i) < 0.6) continue; // blown road wheel!
      m.addCylinder(i * 0.52, 0.26, z, 0.22, 0.48, 'z', 8, [0.19, 0.20, 0.21]);
    }
    // Side rubber/armor skirts
    if (!(trackBroken && side === 1)) {
      m.addBox(0, 0.56, side * 1.12, 3.0, 0.28, 0.09, pal.hull);
    }
  }

  // Main sloped tank hull (front = +X, rear engine = -X)
  m.addBox(0, 0.62, 0, 3.1, 0.52, 1.66, pal.hull, {
    taperTopX: 0.9,
    taperTopZ: 0.92,
    topCol: pal.hullLight
  });
  // Sloped glacis plate (+X front)
  m.addBox(1.52, 0.56, 0, 0.58, 0.40, 1.56, damagedSectors[0] >= 2 ? scorch : pal.hullLight, {
    rotZ: -0.42
  });

  // Individual 3D Kontakt-5 / Relikt ERA reactive armor bricks on glacis
  if (damagedSectors[0] < 2) {
    for (let iz = -0.52; iz <= 0.52; iz += 0.34) {
      m.addBox(1.62, 0.72, iz, 0.24, 0.12, 0.26, pal.era, { rotZ: -0.42 });
    }
  }

  // Rear engine deck & exhaust louvres (-X)
  m.addBox(-1.12, 0.90, 0, 0.82, 0.09, 1.24, damagedSectors[3] >= 1 ? scorch : darkMetal);
  // External fuel drums on rear
  if (damagedSectors[3] < 2) {
    m.addCylinder(-1.66, 0.72, -0.42, 0.16, 0.52, 'z', 8, pal.era);
    m.addCylinder(-1.66, 0.72,  0.42, 0.16, 0.52, 'z', 8, pal.era);
  }

  // Wedge-shaped turret + 125mm gun barrel (popped / tilted if cooked-off!)
  const ty = killed ? 1.38 : 1.12;
  const tRotY = killed ? 0.48 : 0.10;
  const tRotZ = killed ? 0.34 : 0;
  m.addBox(0.08, ty, 0, 1.56, 0.46, 1.32, damagedSectors[2] >= 2 ? scorch : pal.turret, {
    taperTopX: 0.76,
    taperTopZ: 0.78,
    rotY: tRotY,
    rotZ: tRotZ,
    topCol: pal.hullLight
  });
  // Turret cheek ERA wedges
  if (damagedSectors[2] < 2) {
    m.addBox(0.76, ty - 0.02,  0.46, 0.34, 0.26, 0.26, pal.era, { rotY: 0.36 });
    m.addBox(0.76, ty - 0.02, -0.46, 0.34, 0.26, 0.26, pal.era, { rotY: -0.36 });
  }
  // Commander cupola & anti-drone cope cage frame
  m.addCylinder(-0.14, ty + 0.30, -0.26, 0.24, 0.14, 'y', 8, darkMetal);
  // 125mm main cannon barrel + thermal bore evacuator
  if (!killed) {
    m.addCylinder(1.75, ty + 0.02, 0, 0.085, 2.35, 'x', 8, [0.22, 0.24, 0.23]);
    m.addCylinder(1.65, ty + 0.02, 0, 0.125, 0.48, 'x', 8, darkMetal);
  }
  // Faction IFF strip
  m.addBox(-0.56, ty + 0.12, 0.62, 0.36, 0.10, 0.05, pal.iff);
  m.addBox(-0.56, ty + 0.12, -0.62, 0.36, 0.10, 0.05, pal.iff);
  return m.build();
}

function buildApcMesh(isPlayer, damagedSectors = [0, 0, 0, 0]) {
  const m = new MeshBuilder();
  const pal = getFactionPalette(isPlayer);
  const tire = [0.10, 0.10, 0.11];
  const dark = [0.16, 0.18, 0.20];
  // 8-wheeled chassis (4 axles x 2 sides)
  for (const side of [-1, 1]) {
    for (const wx of [-1.05, -0.35, 0.35, 1.05]) {
      if (damagedSectors[1] >= 2 && side === 1 && wx === 0.35) continue;
      m.addCylinder(wx, 0.32, side * 0.92, 0.31, 0.28, 'z', 10, tire);
      m.addCylinder(wx, 0.32, side * 0.96, 0.15, 0.24, 'z', 8, pal.hull);
    }
  }
  // Boat-shaped armored hull
  m.addBox(0, 0.78, 0, 3.05, 0.62, 1.56, pal.hull, { taperTopX: 0.86, taperTopZ: 0.84, topCol: pal.hullLight });
  // Compact turret + 30mm autocannon
  m.addBox(0.32, 1.24, 0, 0.82, 0.34, 0.78, pal.turret, { taperTopX: 0.75, taperTopZ: 0.75 });
  m.addCylinder(1.22, 1.26, 0, 0.05, 1.15, 'x', 6, dark);
  m.addBox(-0.8, 0.92, 0.78, 0.35, 0.10, 0.04, pal.iff);
  return m.build();
}

function buildTruckOrMlrsMesh(isPlayer, kind = 'truck') {
  const m = new MeshBuilder();
  const pal = getFactionPalette(isPlayer);
  const tire = [0.10, 0.10, 0.11];
  const glass = [0.15, 0.26, 0.34];
  // 6x6 wheels
  for (const side of [-1, 1]) {
    for (const wx of [-1.15, -0.45, 0.95]) {
      m.addCylinder(wx, 0.32, side * 0.84, 0.31, 0.25, 'z', 10, tire);
    }
  }
  // Chassis frame
  m.addBox(0, 0.56, 0, 3.1, 0.22, 1.38, [0.16, 0.17, 0.18]);
  // Front armored cab + hood
  m.addBox(1.02, 1.02, 0, 0.92, 0.72, 1.44, pal.hull);
  m.addBox(1.42, 1.12, 0, 0.14, 0.30, 1.28, glass);
  if (kind === 'mlrs') {
    // Elevated 3D multi-tube rocket launcher rack!
    m.addBox(-0.62, 1.24, 0, 1.65, 0.62, 1.28, pal.turret, { rotZ: 0.28 });
    for (let rz = -0.42; rz <= 0.42; rz += 0.28) {
      for (let ry = -0.14; ry <= 0.14; ry += 0.28) {
        m.addCylinder(-0.56, 1.26 + ry, rz, 0.095, 1.72, 'x', 6, [0.22, 0.24, 0.22]);
      }
    }
  } else if (kind === 'ew') {
    // EW van box + telescopic jamming antenna mast
    m.addBox(-0.52, 1.16, 0, 1.85, 0.96, 1.46, pal.hull, { topCol: pal.hullLight });
    m.addCylinder(-0.4, 2.25, 0, 0.05, 1.35, 'y', 6, [0.28, 0.30, 0.34]);
    m.addBox(-0.4, 2.82, 0, 0.85, 0.16, 0.85, [0.68, 0.38, 0.96]);
  } else {
    // Arched canvas supply bed
    m.addBox(-0.55, 1.22, 0, 1.88, 1.04, 1.46, [0.31, 0.37, 0.25], { taperTopZ: 0.82 });
    m.addBox(-0.55, 1.02, 0.74, 0.45, 0.14, 0.04, pal.iff);
  }
  return m.build();
}

function buildStrongpointMesh(isPlayer, kind = 'bunker') {
  const m = new MeshBuilder();
  const pal = getFactionPalette(isPlayer);
  const sand = [0.56, 0.50, 0.38];
  const log = [0.32, 0.23, 0.15];
  const conc = [0.42, 0.44, 0.46];

  if (kind === 'building') {
    // Multi-story urban concrete building with dark window recesses & roof sandbags
    m.addBox(0, 1.25, 0, 2.6, 2.5, 2.2, conc, { topCol: [0.34, 0.36, 0.39] });
    for (const wy of [0.65, 1.45, 2.1]) {
      for (const wx of [-0.75, 0, 0.75]) {
        m.addBox(wx, wy, 1.12, 0.42, 0.40, 0.06, [0.09, 0.11, 0.14]);
        m.addBox(wx, wy, -1.12, 0.42, 0.40, 0.06, [0.09, 0.11, 0.14]);
      }
    }
    // Roof parapet & garrison camo net
    m.addBox(0, 2.62, 0, 2.66, 0.24, 2.26, [0.30, 0.32, 0.35]);
    m.addBox(0.3, 2.78, 0.2, 1.35, 0.10, 1.15, pal.hullLight);
    m.addBox(-0.85, 2.86, 0.92, 0.45, 0.22, 0.22, sand);
    m.addBox(0, 2.75, 1.14, 0.52, 0.14, 0.05, pal.iff);
    return m.build();
  }

  // Dugout bunker / fortified trench parapet with log roof, sandbags & radio mast
  m.addBox(0, 0.55, 0, 2.7, 1.1, 2.3, [0.28, 0.24, 0.19], { taperTopX: 0.88, taperTopZ: 0.88 });
  // Log roof beams
  for (let lz = -0.82; lz <= 0.82; lz += 0.27) {
    m.addCylinder(0, 1.14, lz, 0.12, 2.35, 'x', 6, log);
  }
  // Stacked sandbag firing wall on front
  for (let sx = -0.9; sx <= 0.9; sx += 0.45) {
    m.addBox(sx, 0.34, 1.16, 0.40, 0.22, 0.28, sand);
    m.addBox(sx + 0.1, 0.56, 1.14, 0.38, 0.20, 0.26, sand);
  }
  // Firing slit & weapon barrel / radio mast
  m.addBox(0, 0.72, 1.12, 1.1, 0.22, 0.14, [0.06, 0.07, 0.08]);
  m.addCylinder(0.82, 1.95, -0.62, 0.04, 1.65, 'y', 6, [0.68, 0.72, 0.76]);
  m.addBox(0.82, 2.66, -0.62, 0.46, 0.08, 0.46, pal.iff);
  return m.build();
}

function buildUnitCubeMesh() {
  const m = new MeshBuilder();
  m.addBox(0, 0, 0, 1, 1, 1, [1, 1, 1]);
  return m.build();
}

function buildMunitionMesh(isFiber = false) {
  const m = new MeshBuilder();
  // Compact 3D FPV quadcopter / missile body
  m.addBox(0, 0, 0, 0.52, 0.14, 0.28, isFiber ? [0.22, 0.74, 0.97] : [0.95, 0.45, 0.15]);
  // X-arms
  m.addBox(0, 0.03, 0, 0.88, 0.05, 0.07, [0.15, 0.17, 0.20], { rotY: 0.72 });
  m.addBox(0, 0.03, 0, 0.88, 0.05, 0.07, [0.15, 0.17, 0.20], { rotY: -0.72 });
  // Slung warhead nose
  m.addCylinder(0.28, -0.06, 0, 0.08, 0.42, 'x', 6, [0.98, 0.78, 0.22]);
  return m.build();
}

// ── WebGL1 Flat-Shaded Directional + Hemisphere + Emissive + FLIR Shader ──

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNorm;
attribute vec3 aCol;
uniform mat4 uMvp;
uniform mat4 uModel;
varying vec3 vNorm;
varying vec3 vCol;
varying vec3 vWorldPos;
void main() {
  vec4 wp = uModel * vec4(aPos, 1.0);
  vWorldPos = wp.xyz;
  vNorm = mat3(uModel) * aNorm;
  vCol = aCol;
  gl_Position = uMvp * vec4(aPos, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;
varying vec3 vNorm;
varying vec3 vCol;
varying vec3 vWorldPos;
uniform vec3 uLightDir;
uniform vec3 uTint;
uniform float uEmissive;
uniform float uFlir;
uniform float uAlpha;
void main() {
  vec3 n = normalize(vNorm);
  float ndl = max(dot(n, normalize(uLightDir)), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 lit = vCol * (0.34 + 0.24 * hemi + 0.68 * ndl) * uTint;
  vec3 col = mix(lit, vCol * uTint, uEmissive);
  if (uFlir > 0.5) {
    float lum = dot(col, vec3(0.32, 0.54, 0.14));
    float heat = clamp(lum * 1.45 + uEmissive * 0.65, 0.06, 1.0);
    col = vec3(heat * 0.94, heat * 0.98, heat);
  }
  gl_FragColor = vec4(col, uAlpha);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function selectModelKind(typeId = 'tnk') {
  if (typeId === 'tnk') return 'tank';
  if (typeId === 'apc' || typeId === 'tec') return 'apc';
  if (typeId === 'mrl' || typeId === 'bal') return 'mlrs';
  if (typeId === 'ew' || typeId === 'rer_station') return 'ew';
  if (typeId === 'supply_truck') return 'truck';
  if (typeId === 'for' || typeId === 'hq_bunker') return 'bunker';
  if (typeId === 'inf' || typeId === 'ass' || typeId === 'atg' || typeId === 'mor') return 'building';
  return 'bunker';
}

function getSectorLocalCenter(archetype, sectorIdx, side) {
  if (archetype === 'vehicle') {
    if (sectorIdx === 0) return [1.55, 0.66, 0];
    if (sectorIdx === 1) return [0.0, 0.45, side === 'left' ? -1.08 : 1.08];
    if (sectorIdx === 2) return [0.05, 1.38, 0];
    return [-1.35, 0.78, 0];
  }
  if (sectorIdx === 0) return [0.0, 0.55, 1.18];
  if (sectorIdx === 1) return [0.82, 1.85, -0.62];
  if (sectorIdx === 2) return [0.0, 1.25, 0.0];
  return [-0.85, 0.75, -0.75];
}

class WebGLStrikeEngine {
  constructor() {
    this._canvas = null;
    this._gl = null;
    this._prog = null;
    this._locs = null;
    this._bufCache = new Map();
    this._available = null;
    this._active = false;
  }

  _ensureInit() {
    if (this._available === false) return false;
    if (this._gl && this._prog) return true;
    if (typeof document === 'undefined') {
      this._available = false;
      return false;
    }
    try {
      const cv = document.createElement('canvas');
      cv.width = 320;
      cv.height = 216;
      const gl =
        cv.getContext('webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true }) ||
        cv.getContext('experimental-webgl', { antialias: true, alpha: false, preserveDrawingBuffer: true });
      if (!gl) {
        this._available = false;
        return false;
      }
      const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      if (!vs || !fs) {
        this._available = false;
        return false;
      }
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        this._available = false;
        return false;
      }
      this._canvas = cv;
      this._gl = gl;
      this._prog = prog;
      this._locs = {
        aPos: gl.getAttribLocation(prog, 'aPos'),
        aNorm: gl.getAttribLocation(prog, 'aNorm'),
        aCol: gl.getAttribLocation(prog, 'aCol'),
        uMvp: gl.getUniformLocation(prog, 'uMvp'),
        uModel: gl.getUniformLocation(prog, 'uModel'),
        uLightDir: gl.getUniformLocation(prog, 'uLightDir'),
        uTint: gl.getUniformLocation(prog, 'uTint'),
        uEmissive: gl.getUniformLocation(prog, 'uEmissive'),
        uFlir: gl.getUniformLocation(prog, 'uFlir'),
        uAlpha: gl.getUniformLocation(prog, 'uAlpha')
      };
      this._available = true;
      return true;
    } catch {
      this._available = false;
      return false;
    }
  }

  isAvailable() {
    return this._ensureInit();
  }

  /**
   * Release dynamic mesh buffers when strike scene ends so tactical map pays 0 GPU overhead.
   */
  sleep() {
    this._active = false;
    if (!this._gl) return;
    // Keep only small static primitives (ground, cube, munition) to prevent re-upload jitter, prune scene targets
    for (const [k, entry] of this._bufCache.entries()) {
      if (k.startsWith('tgt:')) {
        this._gl.deleteBuffer(entry.buf);
        this._bufCache.delete(k);
      }
    }
  }

  _getBuffer(key, builderFn) {
    let entry = this._bufCache.get(key);
    if (entry) return entry;
    const gl = this._gl;
    const verts = builderFn();
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    entry = { buf, count: verts.length / 9 };
    this._bufCache.set(key, entry);
    return entry;
  }

  _drawMesh(entry, vp, model, opts = {}) {
    const gl = this._gl;
    const L = this._locs;
    const mvp = mat4Mul(vp, model);
    gl.bindBuffer(gl.ARRAY_BUFFER, entry.buf);
    const stride = 9 * 4;
    gl.enableVertexAttribArray(L.aPos);
    gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(L.aNorm);
    gl.vertexAttribPointer(L.aNorm, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(L.aCol);
    gl.vertexAttribPointer(L.aCol, 3, gl.FLOAT, false, stride, 6 * 4);

    gl.uniformMatrix4fv(L.uMvp, false, mvp);
    gl.uniformMatrix4fv(L.uModel, false, model);
    const tint = opts.tint || [1, 1, 1];
    gl.uniform3f(L.uTint, tint[0], tint[1], tint[2]);
    gl.uniform1f(L.uEmissive, opts.emissive ?? 0.0);
    gl.uniform1f(L.uAlpha, opts.alpha ?? 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, entry.count);
  }

  _getTargetMesh(typeId, isPlayer, sectors = [0, 0, 0, 0], killed = false) {
    const kind = selectModelKind(typeId);
    const key = `tgt:${kind}:${isPlayer ? 1 : 0}:${sectors.join('')}:${killed ? 1 : 0}`;
    return this._getBuffer(key, () => {
      if (kind === 'tank') return buildTankMesh(isPlayer, sectors, killed);
      if (kind === 'apc') return buildApcMesh(isPlayer, sectors);
      if (kind === 'mlrs') return buildTruckOrMlrsMesh(isPlayer, 'mlrs');
      if (kind === 'ew') return buildTruckOrMlrsMesh(isPlayer, 'ew');
      if (kind === 'truck') return buildTruckOrMlrsMesh(isPlayer, 'truck');
      return buildStrongpointMesh(isPlayer, kind);
    });
  }

  /**
   * Render real 3D perspective FPV / cruise missile dive onto target canvas.
   * Returns true if WebGL rendered successfully, false to invoke 2D fallback.
   */
  renderFpvDive(targetCtx, w, h, spec, progress, timeSec) {
    if (!this._ensureInit()) return false;
    this._active = true;
    const gl = this._gl;
    // Use fixed backing canvas (320x216) + viewport/scissor so dual PiP + Cutaway NEVER reallocate GPU backbuffers!
    const cw = this._canvas.width;
    const ch = this._canvas.height;
    const rw = Math.min(w, cw);
    const rh = Math.min(h, ch);
    const isFlir = spec.mode === 'bomber_flir';
    const isFiber = spec.mode === 'fpv_fiber';
    const p = clamp(progress, 0, 1);
    const ease = p * p * (2.2 - 1.2 * p);

    gl.viewport(0, ch - rh, rw, rh);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, ch - rh, rw, rh);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (isFlir) gl.clearColor(0.05, 0.07, 0.09, 1);
    else gl.clearColor(0.08, 0.11, 0.15, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this._prog);
    gl.uniform3f(this._locs.uLightDir, 0.55, 0.85, 0.42);
    gl.uniform1f(this._locs.uFlir, isFlir ? 1.0 : 0.0);

    // Wide-angle FPV camera banking into dive at realistic angle
    const fov = ((isFiber ? 66 : 72) + ease * 8) * (Math.PI / 180);
    const proj = mat4Perspective(fov, w / Math.max(1, h), 0.15, 45);
    const dist = 11.5 * (1 - ease * 0.84);
    const alt = isFlir ? 9.5 - ease * 5.2 : 6.4 * (1 - ease * 0.82) + 0.72;
    const yaw = (spec.attackYaw ?? 0.58) + Math.sin(p * Math.PI) * 0.16;
    const vibe = Math.sin(timeSec * 52) * 0.025 * (1 - ease * 0.5);
    const eye = [
      Math.cos(yaw) * dist + vibe,
      alt + Math.cos(timeSec * 41) * 0.02,
      Math.sin(yaw) * dist
    ];
    const roll = Math.sin(p * Math.PI) * (isFlir ? 0.04 : 0.22);
    const up = [Math.sin(roll), Math.cos(roll), 0];
    const view = mat4LookAt(eye, [0, 0.85, 0], up);
    const vp = mat4Mul(proj, view);

    const ground = this._getBuffer('ground', buildGroundMesh);
    const tgtMesh = this._getTargetMesh(spec.targetType || 'tnk', false, [0, 0, 0, 0], false);
    const ident = mat4Identity();

    this._drawMesh(ground, vp, ident, { emissive: 0 });
    this._drawMesh(tgtMesh, vp, ident, { emissive: isFlir ? 0.35 : 0.0 });

    // Final detonation flash sphere (cube cluster) at p > 0.88 if not jammed
    if (!spec.jammed && p > 0.88) {
      const k = (p - 0.88) / 0.12;
      const cube = this._getBuffer('cube', buildUnitCubeMesh);
      const s = 0.6 + k * 2.2;
      this._drawMesh(cube, vp, mat4TRS(0, 1.0, 0, k * 2, k * 3, 0, s, s, s), {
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
   * Shows real-angle munition impact, flying 3D ERA bricks / skirts / wheels, molten breach & sector glow!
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
    gl.clearColor(0.05, 0.08, 0.12, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(this._prog);
    gl.uniform3f(this._locs.uLightDir, 0.62, 0.88, 0.45);
    gl.uniform1f(this._locs.uFlir, 0.0);

    // Dramatic 3/4 orbital tactical camera slightly shifting around the struck sector
    const baseAngle =
      report.sectorIdx === 0 ? 0.42 :
      report.sectorIdx === 3 ? 2.55 :
      report.side === 'left' ? -1.12 : 1.05;
    const orbit = baseAngle + progress * 0.28;
    const camDist = 5.45 - postT * 0.35;
    const camY = report.sectorIdx === 2 ? 3.9 : 2.85;
    const eye = [
      Math.cos(orbit) * camDist + Math.sin(timeSec * 65) * shake,
      camY + Math.cos(timeSec * 57) * shake,
      Math.sin(orbit) * camDist
    ];
    const proj = mat4Perspective(42 * (Math.PI / 180), w / Math.max(1, h), 0.1, 40);
    const view = mat4LookAt(eye, [0, 0.85, 0], [0, 1, 0]);
    const vp = mat4Mul(proj, view);

    const ground = this._getBuffer('ground', buildGroundMesh);
    const cube = this._getBuffer('cube', buildUnitCubeMesh);
    const sectorsVis = struck ? (report.sectorsAfter || [0, 0, 0, 0]) : [0, 0, 0, 0];
    const tgtMesh = this._getTargetMesh(
      report.targetTypeId || 'tnk',
      report.targetTeam === 'player',
      sectorsVis,
      Boolean(struck && report.killed)
    );
    const ident = mat4Identity();

    this._drawMesh(ground, vp, ident, { emissive: 0 });
    this._drawMesh(tgtMesh, vp, ident, { emissive: 0 });

    const hitPt = getSectorLocalCenter(report.archetype || 'vehicle', report.sectorIdx ?? 1, report.side || 'right');

    // Phase 1 (0..impactT): Incoming 3D munition streaking along real attack angle!
    if (!struck) {
      const k = clamp(progress / impactT, 0, 1);
      const startPt =
        report.sectorIdx === 2
          ? [hitPt[0] + 1.8, hitPt[1] + 4.0, hitPt[2] + 1.5]
          : report.sectorIdx === 0
            ? [hitPt[0] + 4.4, hitPt[1] + 1.1, hitPt[2] + 0.5]
            : report.sectorIdx === 3
              ? [hitPt[0] - 4.4, hitPt[1] + 1.2, hitPt[2] - 0.5]
              : [hitPt[0] + 0.6, hitPt[1] + 1.5, hitPt[2] + (report.side === 'left' ? -4.2 : 4.2)];
      const mx = startPt[0] + (hitPt[0] - startPt[0]) * k;
      const my = startPt[1] + (hitPt[1] - startPt[1]) * k;
      const mz = startPt[2] + (hitPt[2] - startPt[2]) * k;
      const yaw = Math.atan2(-(hitPt[2] - startPt[2]), hitPt[0] - startPt[0]);
      const isFiber = report.attackerSprite === 'fpv_fiber';
      const mun = this._getBuffer(isFiber ? 'mun_fiber' : 'mun_std', () => buildMunitionMesh(isFiber));
      this._drawMesh(mun, vp, mat4TRS(mx, my, mz, 0, yaw, -0.22, 1.0, 1.0, 1.0), { emissive: 0.35 });
    }

    // Phase 2 (impactT..1.0): 3D Sector Glow + Molten Breach + Flying ERA bricks / wheels / sparks!
    if (struck) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 14);
      // Battleships sector volumetric crimson/amber highlight box
      this._drawMesh(
        cube,
        vp,
        mat4TRS(hitPt[0], hitPt[1], hitPt[2], 0, 0, 0, 1.05, 0.72, 1.05),
        {
          tint: report.killed ? [1.0, 0.16, 0.12] : [1.0, 0.56, 0.12],
          emissive: 0.85,
          alpha: 0.24 + pulse * 0.14
        }
      );

      // Molten glowing armor breach core
      const glowScale = Math.max(0.28, 0.92 * (1 - postT * 0.55));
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

      // Deterministic flying 3D ERA bricks, armor plates, road-wheel shards & embers with gravity
      const rng = makeRng(((report.hitSeq || 1) * 7919) ^ ((report.sectorIdx || 0) * 997));
      const pieceCount = report.killed ? 18 : 11;
      for (let i = 0; i < pieceCount; i++) {
        const ang = rng() * Math.PI * 2;
        const spd = 1.4 + rng() * 3.2;
        const vx = Math.cos(ang) * spd;
        const vz = Math.sin(ang) * spd;
        const vy = 2.0 + rng() * (report.killed ? 4.4 : 2.8);
        const px = hitPt[0] + vx * postT;
        const pz = hitPt[2] + vz * postT;
        const py = Math.max(0.08, hitPt[1] + vy * postT - 3.6 * postT * postT);
        const spin = postT * (5 + rng() * 8);
        const isSpark = i >= pieceCount - 5;
        const sx = isSpark ? 0.10 : 0.28 + rng() * 0.14;
        const sy = isSpark ? 0.10 : 0.12 + rng() * 0.08;
        const sz = isSpark ? 0.10 : 0.22 + rng() * 0.12;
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
          const sc = 0.45 + rise * 0.36;
          this._drawMesh(
            cube,
            vp,
            mat4TRS(
              hitPt[0] + Math.sin(k * 2.1 + timeSec * 2) * 0.18,
              hitPt[1] + 0.35 + rise * 1.15,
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

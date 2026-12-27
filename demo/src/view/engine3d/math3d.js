// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Custom Zero-Dependency 3D Math, Frustum,
// Damped-Spring Tactical Camera & Exact 3D Terrain/AABB Raycaster.
// ═══════════════════════════════════════════════════════════════════════════

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;
export const TILE_WORLD_SIZE = 2.0; // Each grid cell is 2.0 x 2.0 world units
export const ELEV_WORLD_STEP = 0.55; // Height step per elevation level

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function damp(cur, target, lambda, dt) {
  return lerp(cur, target, 1 - Math.exp(-lambda * dt));
}

export function dampAngle(cur, target, lambda, dt) {
  let diff = ((target - cur + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return cur + diff * (1 - Math.exp(-lambda * dt));
}

// ── Vec3 Helpers ──────────────────────────────────────────────────────────

export function vec3Sub(a, b) {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vec3Add(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vec3Scale(a, s) {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function vec3Dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vec3Cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

export function vec3Norm(a) {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// ── Column-Major Mat4 (Float32Array(16)) ──────────────────────────────────

export function mat4Identity(out = new Float32Array(16)) {
  out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = 1; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = 1; out[11] = 0;
  out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
  return out;
}

export function mat4Mul(a, b, out = new Float32Array(16)) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
  const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
  const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

  for (let c = 0; c < 4; c++) {
    const o = c * 4;
    const b0 = b[o], b1 = b[o + 1], b2 = b[o + 2], b3 = b[o + 3];
    out[o]     = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    out[o + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    out[o + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    out[o + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }
  return out;
}

export function mat4Invert(m, out = new Float32Array(16)) {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];

  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;

  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (Math.abs(det) < 1e-10) return null;
  det = 1.0 / det;

  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return out;
}

export function mat4Perspective(fovRad, aspect, near, far, out = new Float32Array(16)) {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(0.01, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function mat4Ortho(left, right, bottom, top, near, far, out = new Float32Array(16)) {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = -2 * lr;
  out[5] = -2 * bt;
  out[10] = 2 * nf;
  out[12] = (left + right) * lr;
  out[13] = (top + bottom) * bt;
  out[14] = (far + near) * nf;
  out[15] = 1;
  return out;
}

export function mat4LookAt(eye, target, up, out = new Float32Array(16)) {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xl = Math.hypot(xx, xy, xz);
  if (xl < 1e-6) {
    xx = 1; xy = 0; xz = 0;
  } else {
    xx /= xl; xy /= xl; xz /= xl;
  }

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

export function mat4TRS(tx, ty, tz, rx, ry, rz, sx, sy, sz, out = new Float32Array(16)) {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);

  const r00 = cz * cy;
  const r01 = cz * syr * sxr - szr * cx;
  const r02 = cz * syr * cx + szr * sxr;
  const r10 = szr * cy;
  const r11 = szr * syr * sxr + cz * cx;
  const r12 = szr * syr * cx - cz * sxr;
  const r20 = -syr;
  const r21 = cy * sxr;
  const r22 = cy * cx;

  out[0] = r00 * sx; out[1] = r10 * sx; out[2] = r20 * sx; out[3] = 0;
  out[4] = r01 * sy; out[5] = r11 * sy; out[6] = r21 * sy; out[7] = 0;
  out[8] = r02 * sz; out[9] = r12 * sz; out[10] = r22 * sz; out[11] = 0;
  out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
  return out;
}

// ── Quaternions (Float32Array(4): x, y, z, w) ─────────────────────────────

export function quatIdentity() {
  return new Float32Array([0, 0, 0, 1]);
}

export function quatFromAxisAngle(ax, ay, az, rad) {
  const half = rad * 0.5;
  const s = Math.sin(half);
  const l = Math.hypot(ax, ay, az) || 1;
  return new Float32Array([(ax / l) * s, (ay / l) * s, (az / l) * s, Math.cos(half)]);
}

export function quatFromEuler(rx, ry, rz) {
  const cx = Math.cos(rx * 0.5), sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5), sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5), sz = Math.sin(rz * 0.5);
  return new Float32Array([
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz
  ]);
}

export function quatMul(a, b) {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3];
  const bx = b[0], by = b[1], bz = b[2], bw = b[3];
  return new Float32Array([
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz
  ]);
}

export function quatSlerp(a, b, t) {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cosom = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cosom < 0) {
    cosom = -cosom;
    bx = -bx; by = -by; bz = -bz; bw = -bw;
  }
  let s0, s1;
  if (1 - cosom > 1e-5) {
    const omega = Math.acos(clamp(cosom, -1, 1));
    const sinom = Math.sin(omega);
    s0 = Math.sin((1 - t) * omega) / sinom;
    s1 = Math.sin(t * omega) / sinom;
  } else {
    s0 = 1 - t;
    s1 = t;
  }
  return new Float32Array([
    s0 * a[0] + s1 * bx,
    s0 * a[1] + s1 * by,
    s0 * a[2] + s1 * bz,
    s0 * a[3] + s1 * bw
  ]);
}

export function mat4FromQuatTRS(tx, ty, tz, q, sx, sy, sz, out = new Float32Array(16)) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;

  out[0] = (1 - (yy + zz)) * sx;
  out[1] = (xy + wz) * sx;
  out[2] = (xz - wy) * sx;
  out[3] = 0;
  out[4] = (xy - wz) * sy;
  out[5] = (1 - (xx + zz)) * sy;
  out[6] = (yz + wx) * sy;
  out[7] = 0;
  out[8] = (xz + wy) * sz;
  out[9] = (yz - wx) * sz;
  out[10] = (1 - (xx + yy)) * sz;
  out[11] = 0;
  out[12] = tx;
  out[13] = ty;
  out[14] = tz;
  out[15] = 1;
  return out;
}

// ── Frustum Plane Extraction & Sphere Culling ─────────────────────────────

export function extractFrustumPlanes(vp, out = null) {
  const planes = (out && out.length >= 24) ? out : new Float32Array(24); // 6 planes x (a,b,c,d)
  let o = 0;
  let a, b, c, d, invL;
  a = vp[3] + vp[0]; b = vp[7] + vp[4]; c = vp[11] + vp[8]; d = vp[15] + vp[12];
  invL = 1.0 / (Math.hypot(a, b, c) || 1);
  planes[o++] = a * invL; planes[o++] = b * invL; planes[o++] = c * invL; planes[o++] = d * invL; // Left
  a = vp[3] - vp[0]; b = vp[7] - vp[4]; c = vp[11] - vp[8]; d = vp[15] - vp[12];
  invL = 1.0 / (Math.hypot(a, b, c) || 1);
  planes[o++] = a * invL; planes[o++] = b * invL; planes[o++] = c * invL; planes[o++] = d * invL; // Right
  a = vp[3] + vp[1]; b = vp[7] + vp[5]; c = vp[11] + vp[9]; d = vp[15] + vp[13];
  invL = 1.0 / (Math.hypot(a, b, c) || 1);
  planes[o++] = a * invL; planes[o++] = b * invL; planes[o++] = c * invL; planes[o++] = d * invL; // Bottom
  a = vp[3] - vp[1]; b = vp[7] - vp[5]; c = vp[11] - vp[9]; d = vp[15] - vp[13];
  invL = 1.0 / (Math.hypot(a, b, c) || 1);
  planes[o++] = a * invL; planes[o++] = b * invL; planes[o++] = c * invL; planes[o++] = d * invL; // Top
  a = vp[3] + vp[2]; b = vp[7] + vp[6]; c = vp[11] + vp[10]; d = vp[15] + vp[14];
  invL = 1.0 / (Math.hypot(a, b, c) || 1);
  planes[o++] = a * invL; planes[o++] = b * invL; planes[o++] = c * invL; planes[o++] = d * invL; // Near
  a = vp[3] - vp[2]; b = vp[7] - vp[6]; c = vp[11] - vp[10]; d = vp[15] - vp[14];
  invL = 1.0 / (Math.hypot(a, b, c) || 1);
  planes[o++] = a * invL; planes[o++] = b * invL; planes[o++] = c * invL; planes[o++] = d * invL; // Far
  return planes;
}

export function frustumIntersectsSphere(planes, cx, cy, cz, radius) {
  for (let i = 0; i < 6; i++) {
    const o = i * 4;
    const dist = planes[o] * cx + planes[o + 1] * cy + planes[o + 2] * cz + planes[o + 3];
    if (dist < -radius) return false;
  }
  return true;
}

// ── Grid <-> World Space Helpers ──────────────────────────────────────────

export function tileToWorld3D(gx, gy, elev = 0) {
  return [
    (gx + 0.5) * TILE_WORLD_SIZE,
    elev * ELEV_WORLD_STEP,
    (gy + 0.5) * TILE_WORLD_SIZE
  ];
}

export function world3DToTileFloat(wx, wz) {
  return {
    x: wx / TILE_WORLD_SIZE - 0.5,
    y: wz / TILE_WORLD_SIZE - 0.5
  };
}

// ── Tactical Front Camera Auto-Orientation ("Behind Friendly Forces") ──────

export const TACTICAL_ZOOM_MIN_PITCH_RAD = 0.575959; // 33.0° minimum wheel-zoom pitch (strong 3D relief & vehicle silhouettes!)
export const TACTICAL_ZOOM_MAX_PITCH_RAD = 0.733038; // 42.0° maximum working wheel-zoom pitch
export const TACTICAL_ZOOM_OVERVIEW_PITCH_RAD = 0.855211; // 49.0° high-altitude strategic flank overview pitch at max zoom-out
export const TACTICAL_HOME_PITCH_RAD = 0.619592; // 35.5° tilted 3D tactical angle showing terrain volume & armor depth
export const ADVICE_PITCH_RAD = 0.680678; // 39.0° elevated advisor framing angle for crisp zero-miss tile clicks
export const SQUAD_EYE_PITCH_RAD = 0.227; // ~13° shoulder-level squad eye angle (ONLY via Squad Eye [F]!)
export const HIGH_OVERVIEW_PITCH_RAD = 0.767945; // 44.0° high tactical altitude angle
export const DEFAULT_TACTICAL_DIST = 27.0; // Closer tactile combat framing (>= 27.0) with tilted 3D pitch so terrain volume & armor pop on Turn 1!
export const AUTO_ZOOM_MIN_DIST = DEFAULT_TACTICAL_DIST; // Zoom-Out Only floor when auto-expanding
export const MAX_TACTICAL_DIST = 122.0; // RC4.9: Expanded (+35%) wheel zoom-out ceiling for full-sector Satellite/Mortar overview!
export const AUTO_ZOOM_MAX_CAM = 1.05;

export const BUILDING_CUTAWAY_HEIGHT = 0.45; // XCOM-style ground-floor wall contour height (meters)
export const BUILDING_CUTAWAY_RADIUS_TILES = 0.0; // Strictly 1 exact tile under cursor (+ active player squad tile)
export const BUILDING_CUTAWAY_HYSTERESIS_TILES = 0.0; // Instant grow-back when cursor leaves the tile

const AIR_OR_STATIC_NO_CUT_TYPES = new Set(['rec', 'uav', 'sat', 'hel', 'bmb', 'aid', 'hq_bunker', 'for']);

/**
 * Pure XCOM-style Building Cutaway evaluator (Node-testable & used at 60 FPS by renderer3d):
 * Step 7.1 Local Front-Wall Cut Rule (`0` new sampler2D, preserves full Bakhmut skyline!):
 *   - `'always_low'` (hotkey X): lowers all buildings to 0.45 m architectural floorplan.
 *   - `'full'`: keeps every building strictly monolithic (`cutFactor === 0`).
 *   - `'auto'` (default):
 *       * When NO ground squad is selected (e.g. Turn 1 Recon Drone `rec`/`uav`), keeps all buildings
 *         strictly monolithic (`cutFactor === 0`, `buildingXrayCount === 0`).
 *       * When an active player GROUND squad is selected, locally lowers ONLY buildings directly
 *         between the camera eye and the active squad / hovered cell (1–2 tile camera-ray cone),
 *         so reachable movement tiles & alleys behind houses are visible without rotating the camera!
 */
export function computeBuildingCutawayTarget(bldg, ctx = {}) {
  const fullH = Math.max(BUILDING_CUTAWAY_HEIGHT, bldg?.fullHeight ?? 2.4);
  const mode = ctx.mode || 'auto';
  if (mode === 'always_low') {
    return { cutFactor: 1, targetHeight: BUILDING_CUTAWAY_HEIGHT, reason: 'always_low' };
  }
  if (mode === 'full') {
    return { cutFactor: 0, targetHeight: fullH, reason: 'full' };
  }

  const sel = ctx.selectedUnit || null;
  const eye = ctx.cameraEye || null;
  const squadCamActive = Boolean(ctx.squadCamActive);
  const isGroundSelected = ctx.isGroundSelected != null
    ? Boolean(ctx.isGroundSelected)
    : Boolean(sel && sel.alive && sel.team === 'player' && !AIR_OR_STATIC_NO_CUT_TYPES.has(sel.typeId));

  if ((!isGroundSelected && !squadCamActive) || !sel || !bldg || !eye) {
    return { cutFactor: 0, targetHeight: fullH, reason: 'monolithic' };
  }

  const S = TILE_WORLD_SIZE;
  const bx = Number.isFinite(bldg.wx) ? bldg.wx : (bldg.gx + 0.5) * S;
  const bz = Number.isFinite(bldg.wz) ? bldg.wz : (bldg.gy + 0.5) * S;

  const isInFrontCone = (targetGx, targetGy, maxAheadTiles, maxSideTiles) => {
    if (targetGx == null || targetGy == null) return false;
    if (bldg.gx === targetGx && bldg.gy === targetGy) return true;
    const distTiles = Math.hypot(bldg.gx - targetGx, bldg.gy - targetGy);
    if (distTiles > maxAheadTiles + 0.4) return false;
    const tx = (targetGx + 0.5) * S;
    const tz = (targetGy + 0.5) * S;
    const vx = eye[0] - tx;
    const vz = eye[2] - tz;
    const vLen = Math.hypot(vx, vz);
    if (vLen < 1e-4) return false;
    const dirX = vx / vLen;
    const dirZ = vz / vLen;
    const dx = (bx - tx) / S;
    const dz = (bz - tz) / S;
    const along = dx * dirX + dz * dirZ;
    const perp = Math.abs(dx * (-dirZ) + dz * dirX);
    return along > 0.15 && along <= maxAheadTiles && perp <= maxSideTiles;
  };

  if (squadCamActive) {
    // Squad Cam / Immersion Mode universal facade cutaway (0 new shaders):
    // 1) Own garrison building always cuts cleanly so squad inside building/ruins is 100% visible
    if (bldg.gx === sel.x && bldg.gy === sel.y) {
      return { cutFactor: 1, targetHeight: BUILDING_CUTAWAY_HEIGHT, reason: 'squad_cam_garrison' };
    }
    const tx = (sel.x + 0.5) * S;
    const tz = (sel.y + 0.5) * S;
    const vx = eye[0] - tx;
    const vz = eye[2] - tz;
    const eyeDistTiles = Math.hypot(vx, vz) / S;
    // 2) Any building directly between camera eye and selected unit
    if (isInFrontCone(sel.x, sel.y, Math.max(2.6, eyeDistTiles + 0.55), 1.35)) {
      return { cutFactor: 1, targetHeight: BUILDING_CUTAWAY_HEIGHT, reason: 'squad_cam_occluder' };
    }
    // 3) All 8 immediate neighbor buildings around the selected squad (cheb <= 1) cut cleanly so every
    //    adjacent cell (road, intersection, building corner, courtyard, garrison) is open and 360°-clickable
    const cheb = Math.max(Math.abs(bldg.gx - sel.x), Math.abs(bldg.gy - sel.y));
    if (cheb <= 1) {
      return { cutFactor: 1, targetHeight: BUILDING_CUTAWAY_HEIGHT, reason: 'squad_cam_neighbor' };
    }
  }

  // 1. Local camera-side cone (1–2 tiles) in front of the selected ground squad
  if (isInFrontCone(sel.x, sel.y, 2.25, 1.25)) {
    return { cutFactor: 1, targetHeight: BUILDING_CUTAWAY_HEIGHT, reason: 'local_front_cut_unit' };
  }

  // 2. Local camera-side cone (1–2 tiles) in front of hovered cell when hovering near the tactical sector
  const hov = ctx.hoverTile || null;
  if (hov && Number.isFinite(hov.x) && Number.isFinite(hov.y)) {
    if (isInFrontCone(hov.x, hov.y, squadCamActive ? 2.25 : 2.05, squadCamActive ? 1.15 : 1.05)) {
      return { cutFactor: 1, targetHeight: BUILDING_CUTAWAY_HEIGHT, reason: 'local_front_cut_hover' };
    }
  }

  return { cutFactor: 0, targetHeight: fullH, reason: 'monolithic' };
}

// ── Step 4: FPV Killcam Roof-Envelope & Ground Clearance Trajectory Math ───

export const FPV_MIN_GROUND_CLEARANCE = 1.22;
export const FPV_EW_JAM_MIN_GROUND_CLEARANCE = 1.38;
export const FPV_ROOF_CLEARANCE_MARGIN = 1.85;
export const FPV_VEHICLE_STANDOFF_DIST = 1.78;
export const FPV_INFANTRY_STANDOFF_DIST = 2.15;

/**
 * Sample maximum 3D building roof world-Y within `clearanceRadius` of world `(px, pz)`.
 * Uses an expanded AABB+radius check so building corners and parapets are never clipped.
 * Optionally excludes `excludeTile` ({ x, y }) during final terminal descent onto a garrisoned target.
 */
export function computeFpvRoofEnvelopeY(buildings, px, pz, excludeTile = null, clearanceRadius = 2.15) {
  if (!Array.isArray(buildings) || buildings.length === 0) return -Infinity;
  let maxRoofY = -Infinity;
  const rSq = clearanceRadius * clearanceRadius;
  const boxPad = Math.max(TILE_WORLD_SIZE * 0.5 + 0.72, clearanceRadius * 0.86);
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    if (!b) continue;
    if (excludeTile && b.gx === excludeTile.x && b.gy === excludeTile.y) continue;
    const dx = Math.abs(px - b.wx);
    const dz = Math.abs(pz - b.wz);
    if ((dx <= boxPad && dz <= boxPad) || (dx * dx + dz * dz <= rSq)) {
      const roofY = (b.wy || 0) + Math.max(0.8, b.fullHeight || 2.4);
      if (roofY > maxRoofY) maxRoofY = roofY;
    }
  }
  return maxRoofY;
}

/**
 * Deterministic FPV killcam flight pose with:
 *   1) High parabolic apex + strict vertical roof-envelope clearance above every 3D building along the flight corridor;
 *   2) Minimum ground clearance (`>= 1.22` normal, `>= 1.38` under EW jam so camera NEVER slams into ground);
 *   3) Safe terminal standoff distance before vehicle hulls (`1.78`) and infantry meshes (`2.15`).
 */
export function computeFpvFlightPose(params) {
  const {
    fp: rawFp = 0,
    startX = 0,
    startY = 6.0,
    startZ = 0,
    impactPt = [0, 0.5, 0],
    dirX = 1,
    dirZ = 0,
    rightX = 0,
    rightZ = 1,
    ty0 = 0,
    groundY = 0,
    buildings = null,
    targetTile = null,
    corridorRoofY = -Infinity,
    isVehicleTarget = true,
    isFlirDrop = false,
    jammed = false,
    strictAvenue = false,
    isDemo = false,
    stX = 0,
    timeSec = 0
  } = params || {};

  const fp = clamp(rawFp, 0, 1);

  if (isFlirDrop) {
    const dropH = 8.8 * (1 - fp * 0.72) + 1.65;
    const fx = impactPt[0] - dirX * (1 - fp) * 2.0 + Math.sin(timeSec * 2.1) * 0.14;
    const fz = impactPt[2] - dirZ * (1 - fp) * 2.0;
    const localRoofY = computeFpvRoofEnvelopeY(buildings, fx, fz, targetTile, 2.05);
    const minY = Math.max(groundY, ty0) + FPV_EW_JAM_MIN_GROUND_CLEARANCE;
    const roofFloor = Number.isFinite(localRoofY) ? localRoofY + 1.45 : -Infinity;
    const fy = Math.max(ty0 + dropH, minY, roofFloor);
    return {
      pos: [fx, fy, fz],
      target: [impactPt[0], Math.max(ty0 + 0.4, impactPt[1]), impactPt[2]],
      bank: 0,
      localRoofY,
      minGroundY: minY,
      distToTarget: Math.hypot(impactPt[0] - fx, impactPt[1] - fy, impactPt[2] - fz),
      clearedRoof: !Number.isFinite(localRoofY) || fy > localRoofY
    };
  }

  const standoffDist = isVehicleTarget ? FPV_VEHICLE_STANDOFF_DIST : FPV_INFANTRY_STANDOFF_DIST;
  const endX = impactPt[0] - dirX * standoffDist;
  const endZ = impactPt[2] - dirZ * standoffDist;
  const endY = Math.max(
    impactPt[1] + (isVehicleTarget ? 0.65 : 0.78),
    ty0 + (jammed ? FPV_EW_JAM_MIN_GROUND_CLEARANCE : FPV_MIN_GROUND_CLEARANCE)
  );

  const sBankAmp = strictAvenue ? 0.08 : (isDemo ? 0.22 : 0.52);
  const sBank = Math.sin(fp * Math.PI * 1.55) * sBankAmp * Math.pow(1 - fp, 1.20);
  // EW jam veers laterally + slightly upward (lost attitude control), NEVER nose-diving into the dirt!
  const jamVeer = jammed && fp > 0.64 ? Math.pow((fp - 0.64) / 0.36, 1.8) * 2.8 : 0;
  const jamLift = jammed && fp > 0.64 ? Math.pow((fp - 0.64) / 0.36, 1.4) * 0.65 : 0;

  const px = startX + (endX - startX) * fp + rightX * (sBank + jamVeer);
  const pz = startZ + (endZ - startZ) * fp + rightZ * (sBank + jamVeer);

  // RC4.12: High parabolic cruise arc strictly above urban skyline until steep top-attack dive (fp > 0.80)
  let altFrac;
  if (fp <= 0.80) {
    const u = fp / 0.80;
    altFrac = 0.66 + 0.34 * Math.pow(1 - u, 1.05);
  } else {
    const u = (fp - 0.80) / 0.20;
    altFrac = 0.66 * Math.pow(1 - u, 1.45);
  }

  const apexBoost = Math.sin(fp * Math.PI) * 1.65;
  let py = endY + (startY - endY) * altFrac + apexBoost + jamLift;

  // Enforce strict corridor & local vertical clearance above every 3D building roof along the route
  const excludeTgt = fp > 0.86 ? targetTile : null;
  const localRoofY = computeFpvRoofEnvelopeY(buildings, px, pz, excludeTgt, 2.15);
  // Also sample slightly ahead along flight vector so camera frustum never clips a roof parapet before crossing it
  const aheadRoofY = computeFpvRoofEnvelopeY(buildings, px + dirX * 1.15, pz + dirZ * 1.15, excludeTgt, 1.95);
  const effLocalRoofY = Math.max(localRoofY, aheadRoofY);
  if (Number.isFinite(corridorRoofY) && fp <= 0.82) {
    const corridorFloor = corridorRoofY + FPV_ROOF_CLEARANCE_MARGIN;
    if (py < corridorFloor) py = corridorFloor;
  }
  if (Number.isFinite(effLocalRoofY)) {
    const roofMargin = fp <= 0.84
      ? FPV_ROOF_CLEARANCE_MARGIN
      : lerp(FPV_ROOF_CLEARANCE_MARGIN, 1.05, (fp - 0.84) / 0.16);
    if (py < effLocalRoofY + roofMargin) {
      py = effLocalRoofY + roofMargin;
    }
  }

  // Enforce strict minimum ground clearance (even higher under EW jam)
  const minGroundY = Math.max(groundY, ty0) + (jammed ? FPV_EW_JAM_MIN_GROUND_CLEARANCE : FPV_MIN_GROUND_CLEARANCE);
  if (py < minGroundY) py = minGroundY;

  const pos = [px, py, pz];
  const lookAhead = [
    impactPt[0] + rightX * (sBank * 0.14 + jamVeer * 1.15),
    Math.max(ty0 + 0.35, impactPt[1] + 0.08 + jamLift * 0.45),
    impactPt[2] + rightZ * (sBank * 0.14 + jamVeer * 1.15)
  ];
  const bankAmp = strictAvenue ? 0.08 : 0.28;
  const bank =
    Math.cos(fp * Math.PI * 1.55) * bankAmp * Math.pow(1 - fp, 0.88) +
    (jammed && fp > 0.64 ? 0.52 : 0) -
    stX * 0.20;

  return {
    pos,
    target: lookAhead,
    bank,
    localRoofY: effLocalRoofY,
    minGroundY,
    distToTarget: Math.hypot(impactPt[0] - px, impactPt[1] - py, impactPt[2] - pz),
    clearedRoof: !Number.isFinite(effLocalRoofY) || py > effLocalRoofY
  };
}

/**
 * Resolve exact HUD-safe pixel rectangle inside viewport (left: 300, right: 360, top: 100, bottom: 105).
 * When canvas is already inset between DOM sidebars (#cv-wrap), maps global HUD margins cleanly into canvas space!
 */
export function resolveHudSafePixelBox(viewportW = 1920, viewportH = 1080, hudMargins = null) {
  const vw = Math.max(320, viewportW || 1920);
  const vh = Math.max(240, viewportH || 1080);
  let left = hudMargins?.left ?? 300;
  let right = hudMargins?.right ?? 360;
  let top = hudMargins?.top ?? 100;
  let bottom = hudMargins?.bottom ?? 105;

  // If canvas is already narrower than window (inside #cv-wrap), offset global left/right sidebar widths
  if (hudMargins == null && typeof window !== 'undefined' && window.innerWidth && vw < window.innerWidth - 200) {
    const sideConsumed = window.innerWidth - vw;
    left = Math.max(36, 300 - Math.round(sideConsumed * 0.40));
    right = Math.max(36, 360 - Math.round(sideConsumed * 0.60));
  }
  // Ensure box stays valid even on compact viewports
  if (left + right > vw * 0.56) {
    const scale = (vw * 0.56) / Math.max(1, left + right);
    left = Math.round(left * scale);
    right = Math.round(right * scale);
  }
  if (top + bottom > vh * 0.42) {
    const scale = (vh * 0.42) / Math.max(1, top + bottom);
    top = Math.round(top * scale);
    bottom = Math.round(bottom * scale);
  }
  return {
    minX: left,
    maxX: vw - right,
    minY: top,
    maxY: vh - bottom
  };
}

/**
 * Pure projection helper using a candidate VP matrix (exact worldToScreen check!).
 */
function projectPointWithVp(vp, wx, wy, wz, viewportW, viewportH) {
  const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
  const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
  const cz = vp[2] * wx + vp[6] * wy + vp[10] * wz + vp[14];
  const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
  if (cw <= 0.001) return null;
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  return {
    x: (ndcX * 0.5 + 0.5) * viewportW,
    y: (0.5 - ndcY * 0.5) * viewportH,
    visible: ndcZ >= -1 && ndcZ <= 1
  };
}

/**
 * Tactically locked wheel-zoom pitch: keeps a crisp, open top-down viewing angle
 * strictly within 38°..46° (TACTICAL_ZOOM_MIN_PITCH_RAD .. TACTICAL_ZOOM_MAX_PITCH_RAD)
 * across the entire working zoom range so streets between buildings stay wide & clickable!
 * Low ground-level pitch is ONLY activated via explicit "Squad Eye [F]" toggle.
 */
export function computeZoomLinkedPitch(distance) {
  if (distance <= 58.0) {
    const u = clamp((distance - 7.0) / (58.0 - 7.0), 0, 1);
    return lerp(TACTICAL_ZOOM_MIN_PITCH_RAD, TACTICAL_ZOOM_MAX_PITCH_RAD, u);
  }
  const hi = clamp((distance - 58.0) / Math.max(1.0, MAX_TACTICAL_DIST - 58.0), 0, 1);
  return lerp(TACTICAL_ZOOM_MAX_PITCH_RAD, TACTICAL_ZOOM_OVERVIEW_PITCH_RAD, hi);
}

/**
 * Compute optimal "behind friendly troops looking straight downrange toward the front"
 * 3D camera pose for ANY scenario, tutorial, or free battle map.
 */
export function computeFrontCameraPose(state, viewportW = 900, viewportH = 720) {
  const W = state?.width || 16;
  const H = state?.height || 12;
  const units = Array.isArray(state?.units) ? state.units : [];

  const friendly = [];
  const enemy = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (!u || !u.alive || u.embarkedInId != null) continue;
    if (u.x < 0 || u.y < 0 || u.x >= W || u.y >= H) continue;
    if (u.team === 'player') friendly.push(u);
    else enemy.push(u);
  }

  let px = W * 0.5;
  let py = H * 0.78;
  if (friendly.length > 0) {
    let wSum = 0;
    let sx = 0;
    let sy = 0;
    for (const u of friendly) {
      const w = u.typeId === 'hq_bunker' ? 1.8 : 1.0;
      sx += u.x * w;
      sy += u.y * w;
      wSum += w;
    }
    px = sx / wSum;
    py = sy / wSum;
  }

  let ex = W * 0.5;
  let ey = H * 0.18;
  if (enemy.length > 0) {
    let wSum = 0;
    let sx = 0;
    let sy = 0;
    for (const u of enemy) {
      const w = u.typeId === 'hq_bunker' ? 1.8 : 1.0;
      sx += u.x * w;
      sy += u.y * w;
      wSum += w;
    }
    ex = sx / wSum;
    ey = sy / wSum;
  } else {
    ex = W - 1 - px;
    ey = H - 1 - py;
  }

  const dx = ex - px;
  const dy = ey - py;
  const span = Math.hypot(dx, dy);

  // Camera forward vector in XZ plane is (-sin(yaw), -cos(yaw)).
  // Align forward vector strictly along (dx, dy) from player centroid to enemy/front centroid!
  const yaw = span > 0.2 ? Math.atan2(-dx, -dy) : 0;

  // Focus point sits ahead of friendly troops toward the front line so:
  // - friendly army & HQ sit cleanly in the lower half of the canvas above bottom controls
  // - front line, roads, bridges & enemy positions extend forward/upward below the top advisor bar
  const focusAlpha = span < 6.5 ? 0.44 : 0.36;
  const fwdX = span > 0.2 ? dx / span : 0;
  const fwdY = span > 0.2 ? dy / span : -1;
  const rightX = -fwdY;
  const rightY = fwdX;

  let baseFx = px + dx * focusAlpha;
  let baseFy = py + dy * focusAlpha;

  // Center laterally on friendly bounding interval so flank units (boats in Dnipro, wings in Bakhmut) stay framed
  let minLat = Infinity;
  let maxLat = -Infinity;
  let maxBehind = 1.2;
  let maxAhead = Math.min(span * (1 - focusAlpha), 5.2);
  for (const u of friendly) {
    const rx = u.x - baseFx;
    const ry = u.y - baseFy;
    const lat = rx * rightX + ry * rightY;
    const along = rx * fwdX + ry * fwdY;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (-along > maxBehind) maxBehind = -along;
  }
  if (minLat <= maxLat) {
    const latShift = (minLat + maxLat) * 0.5;
    baseFx += rightX * latShift * 0.86;
    baseFy += rightY * latShift * 0.86;
  }

  const targetGx = clamp(baseFx, 1.5, Math.max(1.5, W - 2.5));
  const targetGy = clamp(baseFy, 1.5, Math.max(1.5, H - 2.5));

  // Re-measure symmetric extents from adjusted focus point
  let halfLatTiles = 2.0;
  maxBehind = 1.4;
  for (const u of friendly) {
    const rx = u.x - targetGx;
    const ry = u.y - targetGy;
    const lat = Math.abs(rx * rightX + ry * rightY);
    const along = rx * fwdX + ry * fwdY;
    if (lat > halfLatTiles) halfLatTiles = lat;
    if (-along > maxBehind) maxBehind = -along;
  }
  const sortedEnemies = [...enemy].sort(
    (a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py)
  );
  const frontEnemies = sortedEnemies.slice(0, Math.min(3, sortedEnemies.length));
  for (const u of frontEnemies) {
    const rx = u.x - targetGx;
    const ry = u.y - targetGy;
    const along = rx * fwdX + ry * fwdY;
    if (along > maxAhead) maxAhead = Math.min(along, 5.2);
  }

  const pitch = TACTICAL_HOME_PITCH_RAD;
  const aspect = clamp((viewportW || 900) / Math.max(240, viewportH || 720), 0.78, 2.2);
  const tanHalfV = Math.tan(21 * DEG2RAD);
  const tanHalfH = tanHalfV * aspect;
  const sinP = Math.sin(pitch);

  // Convert tile extents into world units (TILE_WORLD_SIZE = 2.0) and add HUD breathing margin
  const halfLatWorld = (halfLatTiles + 1.05) * TILE_WORLD_SIZE;
  const halfDepthWorld = (Math.max(maxBehind + 1.0, maxAhead + 0.75)) * TILE_WORLD_SIZE;

  const distForWidth = halfLatWorld / Math.max(0.24, tanHalfH * 0.94);
  const distForDepth = (halfDepthWorld * Math.max(0.42, sinP)) / Math.max(0.18, tanHalfV * 0.80);
  const distance = clamp(
    Math.max(distForWidth * 1.06, distForDepth * 1.06, DEFAULT_TACTICAL_DIST),
    DEFAULT_TACTICAL_DIST,
    41.0
  );

  let elev = 0;
  const gxI = clamp(Math.round(targetGx), 0, W - 1);
  const gyI = clamp(Math.round(targetGy), 0, H - 1);
  if (state?.elevation?.[gyI]?.[gxI] != null) {
    elev = state.elevation[gyI][gxI];
  } else if (state?.grid?.[gyI]?.[gxI]?.elevation != null) {
    elev = state.grid[gyI][gxI].elevation;
  }

  return {
    targetGx,
    targetGy,
    elev,
    yaw,
    pitch,
    distance,
    playerCenter: { x: px, y: py },
    enemyCenter: { x: ex, y: ey }
  };
}

// ── Damped-Spring 3D Tactical Camera ──────────────────────────────────────

export const BAKHMUT_OVERVIEW_DISTANCE = 38.5;

export class TacticalCamera3D {
  constructor() {
    this.targetX = 14;
    this.targetY = 0.2;
    this.targetZ = 14;
    this.yaw = 0; // Behind friendly troops looking downrange toward the front
    this.pitch = TACTICAL_HOME_PITCH_RAD; // ~26° live tactical horizon overview
    this.distance = DEFAULT_TACTICAL_DIST;
    this.fovDeg = 42;
    this.near = 1.5; // High Z-buffer precision across distant Bakhmut blocks (strictly >= 1.5, far <= 450)
    this.far = 450;

    // Saved per-map "home" command pose for C key camera reset
    this.homeTargetGx = 7;
    this.homeTargetGy = 7;
    this.homeElev = 0;
    this.homeYaw = this.yaw;
    this.homePitch = this.pitch;
    this.homeDistance = this.distance;

    // Goal targets for smooth critically damped spring interpolation (0 overshoot, dt-spike safe)
    this.goalX = this.targetX;
    this.goalY = this.targetY;
    this.goalZ = this.targetZ;
    this.goalYaw = this.yaw;
    this.goalPitch = this.pitch;
    this.goalDistance = this.distance;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this.velYaw = 0;
    this.velPitch = 0;
    this.velDist = 0;
    this._manualInputFrames = 0;
    this._lastStepDist = 0;
    this._maxTransitionStepDist = 0;
    // Preserved player wheel/button zoom distance: NEVER reset on squad switch, Tab, or action-cam return!
    this.userCameraDistance = null;
    this.mapW = 18;
    this.mapH = 14;
    this.bypassBoundsClamp = false;

    this.viewMat = mat4Identity();
    this.projMat = mat4Identity();
    this.vpMat = mat4Identity();
    this.invVpMat = mat4Identity();
    this.eyePos = [0, 14, 14];
    this.frustum = new Float32Array(24);
  }

  setMapBounds(mapW, mapH) {
    if (Number.isFinite(mapW) && mapW > 0) this.mapW = mapW;
    if (Number.isFinite(mapH) && mapH > 0) this.mapH = mapH;
  }

  /**
   * Clamp battle camera goal target by actual viewport frustum corners on the ground plane
   * so selecting extreme left/right/south flank squads never opens 35-40% empty grey void!
   */
  clampGoalToBattlefield(mapW = this.mapW, mapH = this.mapH, viewportW = this._lastViewportW || 1280, viewportH = this._lastViewportH || 720) {
    if (this.bypassBoundsClamp) return;
    const W = Math.max(8, mapW || 18);
    const H = Math.max(8, mapH || 14);
    const S = TILE_WORLD_SIZE;
    const worldW = W * S;
    const worldH = H * S;
    const dist = Math.max(6.2, this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST);
    const yaw = this.goalYaw ?? this.yaw ?? 0;
    const pitch = clamp(this.goalPitch ?? this.pitch ?? TACTICAL_HOME_PITCH_RAD, SQUAD_EYE_PITCH_RAD, 1.25);
    const absCosY = Math.abs(Math.cos(yaw));
    const absSinY = Math.abs(Math.sin(yaw));
    const aspect = clamp((viewportW || 1280) / Math.max(240, viewportH || 720), 0.9, 2.4);
    const halfFovRad = ((this.fovDeg || 42) * 0.5) * DEG2RAD;
    const tanHalfFov = Math.tan(halfFovRad);

    // Exact visible half-width on ground plane at focus depth & south ground extent to bottom screen edge
    const latHalf = dist * tanHalfFov * aspect;
    const eyeH = dist * Math.sin(pitch);
    const eyeBack = dist * Math.cos(pitch);
    const bottomAngle = Math.min(Math.PI * 0.48, pitch + halfFovRad);
    const southHalf = Math.max(S * 1.5, eyeBack - eyeH / Math.tan(bottomAngle));

    const worldHalfX = absCosY * latHalf + absSinY * Math.min(latHalf, southHalf);
    const worldHalfSouth = absCosY * southHalf + absSinY * latHalf;

    // Pin viewport edges cleanly inside the outer city blocks so the bare skirt never dominates frame,
    // while keeping extreme flank squads (ШТУРМ-1 / ШТУРМ-4, FPV Fiber, right-flank APC) genuinely focusable!
    const marginX = clamp(Math.max(S * 2.15, worldHalfX * 0.72), S * 2.15, worldW * 0.30);
    let minX = marginX;
    let maxX = worldW - marginX;
    if (minX > maxX) {
      minX = worldW * 0.5;
      maxX = worldW * 0.5;
    }

    const northMargin = clamp(Math.max(S * 2.45, dist * 0.30 * Math.max(0.35, absCosY)), S * 2.45, worldH * 0.50);
    const southMargin = clamp(Math.max(S * 1.45, worldHalfSouth * 0.54 - S * 0.25), S * 1.45, worldH * 0.50);
    let minZ = northMargin;
    let maxZ = worldH - southMargin;
    if (minZ > maxZ) {
      minZ = worldH * 0.5;
      maxZ = worldH * 0.5;
    }

    this.goalX = clamp(this.goalX, minX, maxX);
    this.goalZ = clamp(this.goalZ, minZ, maxZ);
    this._lastClampedGoalX = this.goalX;
    this._lastClampedGoalZ = this.goalZ;
    this._lastClampedGoalDist = this.goalDistance;
  }

  snapToGoal(viewportW = 1280, viewportH = 720) {
    this._lastViewportW = viewportW || this._lastViewportW || 1280;
    this._lastViewportH = viewportH || this._lastViewportH || 720;
    this.clampGoalToBattlefield(this.mapW, this.mapH, this._lastViewportW, this._lastViewportH);
    this.targetX = this.goalX;
    this.targetY = this.goalY;
    this.targetZ = this.goalZ;
    this.yaw = this.goalYaw;
    this.pitch = this.goalPitch;
    this.distance = this.goalDistance;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this.velYaw = 0;
    this.velPitch = 0;
    this.velDist = 0;
    this.update(0, viewportW, viewportH);
  }

  /**
   * Immediately adopt an external camera pose (used for seamless 0.7s Frostpunk menu -> battle handoff!).
   */
  adoptPose(pose) {
    if (!pose) return;
    this.targetX = pose.targetX ?? this.targetX;
    this.targetY = pose.targetY ?? this.targetY;
    this.targetZ = pose.targetZ ?? this.targetZ;
    this.yaw = pose.yaw ?? this.yaw;
    this.pitch = pose.pitch ?? this.pitch;
    this.distance = pose.distance ?? this.distance;
    this.goalX = this.targetX;
    this.goalY = this.targetY;
    this.goalZ = this.targetZ;
    this.goalYaw = this.yaw;
    this.goalPitch = this.pitch;
    this.goalDistance = this.distance;
    this.velX = 0;
    this.velY = 0;
    this.velZ = 0;
    this.velYaw = 0;
    this.velPitch = 0;
    this.velDist = 0;
  }

  /**
   * Wide unified commander overview showing the ENTIRE open front, flanks, crossings & rear
   * while allowing smooth scroll-wheel zoom all the way down to a single trench!
   */
  alignToFullFrontOverview(state, immediate = false, viewportW = 1280, viewportH = 720) {
    this.setMapBounds(state?.width, state?.height);
    const w = state?.width || 20;
    const h = state?.height || 14;
    if (state?.scenarioId === 'free_battle') {
      // RC4.10: Center & pull back Steppe Breakthrough starting camera so 100% of friendly forces
      // (left to right flank incl. APC, infantry, rear supply truck, FPV & mortar) fit cleanly
      // inside both 1280x720 and 1920x1080 viewports from frame 1 without edge clipping.
      this.userCameraDistance = null;
      const vw = Math.max(320, viewportW || this._lastViewportW || 1280);
      const vh = Math.max(240, viewportH || this._lastViewportH || 720);
      const S = TILE_WORLD_SIZE;
      const units = Array.isArray(state.units) ? state.units : [];
      const friendly = units.filter(
        (u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.x >= 0 && u.y >= 0 && u.x < w && u.y < h
      );
      let minX = 1;
      let maxX = w - 2;
      let minY = Math.max(0, h - 5);
      let maxY = h - 1;
      const armyPts = [];
      if (friendly.length > 0) {
        minX = Infinity;
        maxX = -Infinity;
        minY = Infinity;
        maxY = -Infinity;
        for (let i = 0; i < friendly.length; i++) {
          const u = friendly[i];
          if (u.x < minX) minX = u.x;
          if (u.x > maxX) maxX = u.x;
          if (u.y < minY) minY = u.y;
          if (u.y > maxY) maxY = u.y;
          const elev = state.elevation?.[u.y]?.[u.x] ?? state.grid?.[u.y]?.[u.x]?.elevation ?? 0;
          const [wx, wy, wz] = tileToWorld3D(u.x, u.y, elev);
          // Include balanced lateral & vertical badge padding around every squad
          armyPts.push(
            [wx, wy + 0.45, wz],
            [wx - S * 0.42, wy + 0.35, wz],
            [wx + S * 0.42, wy + 0.35, wz],
            [wx, wy + 1.15, wz - S * 0.32],
            [wx, wy + 0.15, wz + S * 0.38]
          );
        }
      }
      const targetGx = clamp((minX + maxX) * 0.5, 2.0, Math.max(2.0, w - 3.0));
      const targetGy = clamp((minY + maxY) * 0.5 - 1.25, 2.0, Math.max(2.0, h - 3.0));
      const yaw = 0;
      const gxI = clamp(Math.round(targetGx), 0, w - 1);
      const gyI = clamp(Math.round(targetGy), 0, h - 1);
      const elev = state.elevation?.[gyI]?.[gxI] ?? state.grid?.[gyI]?.[gxI]?.elevation ?? 0;
      const [rawCx, rawCy, rawCz] = tileToWorld3D(targetGx, targetGy, elev);

      const safeBox = {
        minX: Math.max(52, vw * 0.07),
        maxX: vw - Math.max(52, vw * 0.07),
        minY: Math.max(58, vh * 0.09),
        maxY: vh - Math.max(96, vh * 0.14)
      };

      // Tilted 3D steppe angle (~31°..37°) so hills, tree-lines & armor silhouettes read with depth instead of flat chessboard!
      const steppePitchForDist = (d) => clamp(computeZoomLinkedPitch(d) - 0.075, 0.54, 0.66);

      const fitsAtDist = (candDist) => {
        const candPitch = steppePitchForDist(candDist);
        const saved = {
          gx: this.goalX,
          gy: this.goalY,
          gz: this.goalZ,
          gw: this.goalYaw,
          gp: this.goalPitch,
          gd: this.goalDistance
        };
        this.goalX = rawCx;
        this.goalY = rawCy * 0.4;
        this.goalZ = rawCz;
        this.goalYaw = yaw;
        this.goalPitch = candPitch;
        this.goalDistance = candDist;
        this.clampGoalToBattlefield(w, h, vw, vh);
        const cx = this.goalX;
        const cy = this.goalY;
        const cz = this.goalZ;
        this.goalX = saved.gx;
        this.goalY = saved.gy;
        this.goalZ = saved.gz;
        this.goalYaw = saved.gw;
        this.goalPitch = saved.gp;
        this.goalDistance = saved.gd;
        if (armyPts.length === 0) return true;
        return this._allWorldPointsFitInHud(armyPts, cx, cy, cz, yaw, candPitch, candDist, vw, vh, safeBox);
      };

      let lo = 36.5;
      let hi = MAX_TACTICAL_DIST;
      if (!fitsAtDist(lo)) {
        for (let iter = 0; iter < 16; iter++) {
          const mid = (lo + hi) * 0.5;
          if (fitsAtDist(mid)) hi = mid;
          else lo = mid;
        }
        lo = hi;
      }
      const steppeDist = clamp(lo * 1.03, 36.5, MAX_TACTICAL_DIST);
      const steppePitch = steppePitchForDist(steppeDist);

      this.homeTargetGx = targetGx;
      this.homeTargetGy = targetGy;
      this.homeElev = elev || 0.3;
      this.homeYaw = yaw;
      this.homePitch = steppePitch;
      this.homeDistance = steppeDist;

      this.goalYaw = yaw;
      this.goalPitch = steppePitch;
      this.goalDistance = steppeDist;
      this.centerOnTile(this.homeTargetGx, this.homeTargetGy, this.homeElev, false);
      if (immediate) this.snapToGoal(vw, vh);
      return {
        targetGx: this.homeTargetGx,
        targetGy: this.homeTargetGy,
        yaw: this.homeYaw,
        pitch: this.homePitch,
        distance: this.homeDistance
      };
    }

    if (state?.scenarioId === 'bakhmut') {
      // Stage 2.1b (v1.2-unified-3d): Low-angle (~24°) full 18x14 Bakhmut tactical overview with comfortable 4-side HUD margins
      this.userCameraDistance = null;
      const vw = Math.max(320, viewportW || this._lastViewportW || 1280);
      const vh = Math.max(240, viewportH || this._lastViewportH || 720);
      const targetGxB = (w - 1) * 0.5;
      const targetGyB = (h - 1) * 0.5 + 0.85;
      const gxI = clamp(Math.round(targetGxB), 0, w - 1);
      const gyI = clamp(Math.round(targetGyB), 0, h - 1);
      const elevB = state.elevation?.[gyI]?.[gxI] ?? state.grid?.[gyI]?.[gxI]?.elevation ?? 0;
      const bakhmutDist = BAKHMUT_OVERVIEW_DISTANCE;
      const bakhmutPitch = 0.72;
      this.homeTargetGx = targetGxB;
      this.homeTargetGy = targetGyB;
      this.homeElev = elevB || 0.2;
      this.homeYaw = 0;
      this.homePitch = bakhmutPitch;
      this.homeDistance = bakhmutDist;
      this.goalYaw = 0;
      this.goalPitch = bakhmutPitch;
      this.goalDistance = bakhmutDist;
      this.centerOnTile(this.homeTargetGx, this.homeTargetGy, this.homeElev, false);
      if (immediate) this.snapToGoal(vw, vh);
      return {
        targetGx: this.homeTargetGx,
        targetGy: this.homeTargetGy,
        yaw: this.homeYaw,
        pitch: this.homePitch,
        distance: this.homeDistance
      };
    }

    const pose = computeFrontCameraPose(state, viewportW, viewportH);
    const mapSpan = Math.hypot(w, h) * TILE_WORLD_SIZE;
    let overviewDist = clamp(Math.max(pose.distance * 1.04, mapSpan * 0.43), AUTO_ZOOM_MIN_DIST, 42.0);
    let targetGx = pose.targetGx;
    let targetGy = pose.targetGy;
    let targetPitch = TACTICAL_HOME_PITCH_RAD; // ~34° open tactical view behind friendly troops!

    // Item 7: On maximum difficulty (`minority`), guarantee 100% of starting player troops fit cleanly
    // inside the viewport via exact world-to-screen binary search!
    if (state?.operationDifficulty === 'minority') {
      const vw = Math.max(320, viewportW || this._lastViewportW || 1280);
      const vh = Math.max(240, viewportH || this._lastViewportH || 720);
      const S = TILE_WORLD_SIZE;
      const friendly = (Array.isArray(state.units) ? state.units : []).filter(
        (u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.x >= 0 && u.y >= 0 && u.x < w && u.y < h
      );
      if (friendly.length > 0) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        const armyPts = [];
        for (let i = 0; i < friendly.length; i++) {
          const u = friendly[i];
          if (u.x < minX) minX = u.x;
          if (u.x > maxX) maxX = u.x;
          if (u.y < minY) minY = u.y;
          if (u.y > maxY) maxY = u.y;
          const uElev = state.elevation?.[u.y]?.[u.x] ?? state.grid?.[u.y]?.[u.x]?.elevation ?? 0;
          const [wx, wy, wz] = tileToWorld3D(u.x, u.y, uElev);
          armyPts.push(
            [wx, wy + 0.45, wz],
            [wx - S * 0.42, wy + 0.35, wz],
            [wx + S * 0.42, wy + 0.35, wz],
            [wx, wy + 1.15, wz - S * 0.32],
            [wx, wy + 0.15, wz + S * 0.38]
          );
        }
        targetGx = clamp((minX + maxX) * 0.5, 2.0, Math.max(2.0, w - 3.0));
        targetGy = clamp((minY + maxY) * 0.5 - 0.85, 2.0, Math.max(2.0, h - 3.0));
        const gxI = clamp(Math.round(targetGx), 0, w - 1);
        const gyI = clamp(Math.round(targetGy), 0, h - 1);
        const cElev = state.elevation?.[gyI]?.[gxI] ?? state.grid?.[gyI]?.[gxI]?.elevation ?? 0;
        const [rawCx, rawCy, rawCz] = tileToWorld3D(targetGx, targetGy, cElev);
        const safeBox = {
          minX: Math.max(44, vw * 0.06),
          maxX: vw - Math.max(44, vw * 0.06),
          minY: Math.max(54, vh * 0.08),
          maxY: vh - Math.max(88, vh * 0.13)
        };
        const fitsAll = (candDist) => {
          const candPitch = computeZoomLinkedPitch(candDist);
          const saved = { gx: this.goalX, gy: this.goalY, gz: this.goalZ, gw: this.goalYaw, gp: this.goalPitch, gd: this.goalDistance };
          this.goalX = rawCx;
          this.goalY = rawCy * 0.4;
          this.goalZ = rawCz;
          this.goalYaw = pose.yaw;
          this.goalPitch = candPitch;
          this.goalDistance = candDist;
          this.clampGoalToBattlefield(w, h, vw, vh);
          const cx = this.goalX, cy = this.goalY, cz = this.goalZ;
          this.goalX = saved.gx; this.goalY = saved.gy; this.goalZ = saved.gz;
          this.goalYaw = saved.gw; this.goalPitch = saved.gp; this.goalDistance = saved.gd;
          return this._allWorldPointsFitInHud(armyPts, cx, cy, cz, pose.yaw, candPitch, candDist, vw, vh, safeBox);
        };
        let lo = Math.max(overviewDist, 36.0);
        let hi = MAX_TACTICAL_DIST;
        if (!fitsAll(lo)) {
          for (let iter = 0; iter < 16; iter++) {
            const mid = (lo + hi) * 0.5;
            if (fitsAll(mid)) hi = mid;
            else lo = mid;
          }
          lo = hi;
        }
        overviewDist = clamp(lo * 1.04, 36.0, MAX_TACTICAL_DIST);
        targetPitch = computeZoomLinkedPitch(overviewDist);
      }
    }

    this.homeTargetGx = targetGx;
    this.homeTargetGy = targetGy;
    this.homeElev = pose.elev || 0.4;
    this.homeYaw = pose.yaw;
    this.homePitch = targetPitch;
    this.homeDistance = overviewDist;

    this.goalYaw = this.homeYaw;
    this.goalPitch = this.homePitch;
    this.goalDistance = this.homeDistance;
    this.centerOnTile(this.homeTargetGx, this.homeTargetGy, this.homeElev, false);
    if (immediate) this.snapToGoal(viewportW, viewportH);
    return {
      targetGx: this.homeTargetGx,
      targetGy: this.homeTargetGy,
      yaw: this.homeYaw,
      pitch: this.homePitch,
      distance: this.homeDistance
    };
  }

  /**
   * Automatically orient & frame camera behind friendly forces looking straight downrange
   * toward the front line, and store this pose as the map's C-key reset view.
   */
  alignToFront(state, immediate = false, viewportW = 900, viewportH = 720) {
    this.setMapBounds(state?.width, state?.height);
    if (state?.scenarioId === 'bakhmut') {
      // Stage 2.1b (v1.2-unified-3d): Low-angle (~24°) full 18x14 Bakhmut tactical overview with comfortable 4-side HUD margins
      const w = state?.width || 18;
      const h = state?.height || 14;
      this.userCameraDistance = null;
      const vw = Math.max(320, viewportW || this._lastViewportW || 1280);
      const vh = Math.max(240, viewportH || this._lastViewportH || 720);
      const targetGxB = (w - 1) * 0.5;
      const targetGyB = (h - 1) * 0.5 + 0.85;
      const gxI = clamp(Math.round(targetGxB), 0, w - 1);
      const gyI = clamp(Math.round(targetGyB), 0, h - 1);
      const elevB = state.elevation?.[gyI]?.[gxI] ?? state.grid?.[gyI]?.[gxI]?.elevation ?? 0;
      const bakhmutDist = BAKHMUT_OVERVIEW_DISTANCE;
      const bakhmutPitch = 0.72;
      this.homeTargetGx = targetGxB;
      this.homeTargetGy = targetGyB;
      this.homeElev = elevB || 0.2;
      this.homeYaw = 0;
      this.homePitch = bakhmutPitch;
      this.homeDistance = bakhmutDist;
      this.goalYaw = 0;
      this.goalPitch = bakhmutPitch;
      this.goalDistance = bakhmutDist;
      this.centerOnTile(this.homeTargetGx, this.homeTargetGy, this.homeElev, false);
      if (immediate) this.snapToGoal(vw, vh);
      return {
        targetGx: this.homeTargetGx,
        targetGy: this.homeTargetGy,
        yaw: this.homeYaw,
        pitch: this.homePitch,
        distance: this.homeDistance
      };
    }

    const pose = computeFrontCameraPose(state, viewportW, viewportH);
    this.homeTargetGx = pose.targetGx;
    this.homeTargetGy = pose.targetGy;
    this.homeElev = pose.elev;
    this.homeYaw = pose.yaw;
    this.homePitch = pose.pitch;
    this.homeDistance = pose.distance;

    this.goalYaw = pose.yaw;
    this.goalPitch = pose.pitch;
    this.goalDistance = pose.distance;
    this.centerOnTile(pose.targetGx, pose.targetGy, pose.elev, immediate);
    return pose;
  }

  centerOnTile(gx, gy, elev = 0, immediate = false) {
    const [wx, wy, wz] = tileToWorld3D(gx, gy, elev);
    this.goalX = wx;
    this.goalY = wy * 0.4;
    this.goalZ = wz;
    if (this.userCameraDistance != null && Number.isFinite(this.userCameraDistance)) {
      this.goalDistance = clamp(this.userCameraDistance, 6.2, MAX_TACTICAL_DIST);
      this.goalPitch = computeZoomLinkedPitch(this.goalDistance);
    }
    this.clampGoalToBattlefield();
    if (immediate) this.snapToGoal();
  }

  /**
   * Build exact world-to-screen VP matrix for a candidate camera pose (center, yaw, pitch, dist).
   */
  _buildCandidateVp(cx, cy, cz, yaw, pitch, dist, viewportW, viewportH) {
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const eye = [
      cx + Math.sin(yaw) * cosP * dist,
      cy + sinP * dist,
      cz + Math.cos(yaw) * cosP * dist
    ];
    const aspect = Math.max(0.1, (viewportW || 1280) / Math.max(1, viewportH || 720));
    const proj = mat4Perspective(this.fovDeg * DEG2RAD, aspect, this.near || 1.5, this.far || 450);
    const view = mat4LookAt(eye, [cx, cy, cz], [0, 1, 0]);
    return mat4Mul(proj, view);
  }

  /**
   * Exact worldToScreen check: returns true iff 100% of world points project inside the HUD-safe pixel box!
   */
  _allWorldPointsFitInHud(worldPts, cx, cy, cz, yaw, pitch, dist, viewportW, viewportH, box) {
    const vp = this._buildCandidateVp(cx, cy, cz, yaw, pitch, dist, viewportW, viewportH);
    for (let i = 0; i < worldPts.length; i++) {
      const p = worldPts[i];
      const sp = projectPointWithVp(vp, p[0], p[1], p[2], viewportW, viewportH);
      if (!sp || !sp.visible) return false;
      if (sp.x < box.minX || sp.x > box.maxX || sp.y < box.minY || sp.y > box.maxY) return false;
    }
    return true;
  }

  /**
   * Convert tile list [{x, y, elev}] into padded world points (including +/- padTiles border)
   * and compute geometric center.
   */
  _buildEnvelopeWorldPoints(points, padTiles = 1.2) {
    const worldPts = [];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, sumY = 0;
    let count = 0;
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (!pt || pt.x == null || pt.y == null) continue;
      const [wx, wy, wz] = tileToWorld3D(pt.x, pt.y, pt.elev || 0);
      worldPts.push([wx, wy + 0.35, wz]);
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wz < minZ) minZ = wz;
      if (wz > maxZ) maxZ = wz;
      sumY += wy;
      count++;
    }
    if (!count) return null;
    const avgY = sumY / count;
    const padW = Math.max(0.5, padTiles) * TILE_WORLD_SIZE;
    // Add 4 outer padded corners so the bounding box gets clean breathing margin inside HUD!
    worldPts.push(
      [minX - padW, avgY + 0.25, minZ - padW],
      [maxX + padW, avgY + 0.25, minZ - padW],
      [minX - padW, avgY + 0.25, maxZ + padW],
      [maxX + padW, avgY + 0.25, maxZ + padW]
    );
    return {
      worldPts,
      cx: (minX + maxX) * 0.5,
      cy: avgY * 0.35,
      cz: (minZ + maxZ) * 0.5
    };
  }

  /**
   * STEADY WARGAME CAMERA (ZOOM-OUT ONLY):
   * Smoothly pans center (goalX, goalZ) to frame `points` (e.g. unit + ALL reachableTiles + advice target)
   * inside the exact HUD-safe pixel box via real worldToScreen projection!
   *  - NEVER auto-zooms IN (`goalDistance` is strictly monotonic non-decreasing during auto-framing!).
   *  - If all points already fit at current distance -> keeps exact current distance & pitch untouched!
   *  - If current zoom is too close (manual zoom-in or distant advice target) -> smoothly zooms OUT to
   *    `Math.max(currentDist, neededDistForFit, DEFAULT_TACTICAL_DIST)` until 100% of points fit!
   */
  frameTileBounds(points, immediate = false, viewportW = 1280, viewportH = 720, padTiles = 1.4, opts = {}) {
    if (!Array.isArray(points) || points.length === 0) return;
    const isAdvice = Boolean(opts?.adviceMode);
    const effectivePad = isAdvice ? Math.max(padTiles || 1.4, 2.0) : (padTiles || 1.4);
    const env = this._buildEnvelopeWorldPoints(points, effectivePad);
    if (!env) return;

    const vw = Math.max(320, viewportW || 1280);
    const vh = Math.max(240, viewportH || 720);
    const box = resolveHudSafePixelBox(vw, vh, opts.hudMargins || null);

    // Optional center override (e.g. anchor directly on selected unit when panning via Tab/Roster/Auto-switch!)
    let cx = env.cx;
    let cy = env.cy;
    let cz = env.cz;
    if (opts.preserveCenter) {
      cx = this.goalX;
      cy = this.goalY;
      cz = this.goalZ;
    } else if (opts.centerOnAnchor && opts.anchorTile && opts.anchorTile.x != null && opts.anchorTile.y != null) {
      const [ax, ay, az] = tileToWorld3D(opts.anchorTile.x, opts.anchorTile.y, opts.anchorTile.elev || 0);
      // Offset focus slightly south along camera view axis so the squad lands squarely in the clean visual center
      // above the bottom #center-ability-bar instead of sitting behind bottom buttons!
      const yawNow = this.goalYaw ?? this.yaw ?? 0;
      const distNow = this.userCameraDistance ?? this.goalDistance ?? this.distance ?? DEFAULT_TACTICAL_DIST;
      const bottomBarShift = clamp(distNow * 0.036, 0.55, 1.35);
      cx = ax + Math.sin(yawNow) * bottomBarShift;
      cy = ay * 0.35;
      cz = az + Math.cos(yawNow) * bottomBarShift;
    } else if (opts.anchorTile && opts.anchorTile.x != null && opts.anchorTile.y != null) {
      const [ax, ay, az] = tileToWorld3D(opts.anchorTile.x, opts.anchorTile.y, opts.anchorTile.elev || 0);
      // Blend 55% anchor unit + 45% envelope midpoint so the unit is squarely visible & whole radius stays centered!
      cx = lerp(env.cx, ax, 0.55);
      cy = lerp(env.cy, ay * 0.35, 0.55);
      cz = lerp(env.cz, az, 0.55);
    }

    if (!opts.preserveCenter) {
      this.goalX = cx;
      this.goalY = cy;
      this.goalZ = cz;
      this.clampGoalToBattlefield(this.mapW, this.mapH, vw, vh);
    }

    // Strictly preserve player's wheel/button zoom (`userCameraDistance`) across Tab, squad switches,
    // turn handoffs, and enemy turn return! NEVER silently overwrite player zoom unless `opts.forceZoom === true`!
    if (!opts.forceZoom && this.userCameraDistance != null && Number.isFinite(this.userCameraDistance)) {
      this.goalDistance = clamp(this.userCameraDistance, 6.2, MAX_TACTICAL_DIST);
      this.goalPitch = computeZoomLinkedPitch(this.goalDistance);
      if (immediate) this.snapToGoal();
      return;
    }
    if (!opts.forceZoom && opts.preserveUserZoom !== false && !isAdvice) {
      if (immediate) this.snapToGoal();
      return;
    }

    const yaw = this.goalYaw ?? this.yaw ?? 0;
    const curDist = this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST;
    const curPitch = this.goalPitch || this.pitch || TACTICAL_HOME_PITCH_RAD;
    const desiredPitch = isAdvice
      ? Math.max(curPitch, ADVICE_PITCH_RAD)
      : Math.max(curPitch, TACTICAL_HOME_PITCH_RAD);
    const adviceFloorDist = isAdvice
      ? Math.max(curDist, DEFAULT_TACTICAL_DIST * 1.12)
      : curDist;

    // 1. Check if 100% of points ALREADY fit at current distance (or opened advice floor/pitch) -> ZERO unnecessary zoom!
    const testPitch = isAdvice ? desiredPitch : curPitch;
    if (this._allWorldPointsFitInHud(env.worldPts, cx, cy, cz, yaw, testPitch, adviceFloorDist, vw, vh, box)) {
      if (isAdvice) {
        this.goalDistance = clamp(Math.max(curDist, adviceFloorDist), curDist, MAX_TACTICAL_DIST);
        if (curPitch < ADVICE_PITCH_RAD) {
          this.goalPitch = ADVICE_PITCH_RAD;
        }
      }
      if (immediate) this.snapToGoal();
      return;
    }

    // 2. ZOOM-OUT ONLY: binary search exact minimum distance >= Math.max(adviceFloorDist, DEFAULT_TACTICAL_DIST)
    //    using real worldToScreen projection! Never zooms in, never clamps prematurely!
    const fitPitch = desiredPitch;
    let lo = Math.max(adviceFloorDist, DEFAULT_TACTICAL_DIST);
    let hi = MAX_TACTICAL_DIST;
    if (!this._allWorldPointsFitInHud(env.worldPts, cx, cy, cz, yaw, fitPitch, lo, vw, vh, box)) {
      for (let iter = 0; iter < 12; iter++) {
        const mid = (lo + hi) * 0.5;
        if (this._allWorldPointsFitInHud(env.worldPts, cx, cy, cz, yaw, fitPitch, mid, vw, vh, box)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }
      lo = hi;
    }
    const targetDist = isAdvice ? lo * 1.06 : lo;
    this.goalDistance = clamp(Math.max(curDist, targetDist, DEFAULT_TACTICAL_DIST), curDist, MAX_TACTICAL_DIST);
    if (curPitch < fitPitch) {
      this.goalPitch = fitPitch;
    }
    if (immediate) this.snapToGoal();
  }

  /**
   * Soft Zoom-Out Only safety check for direct LMB unit click on map:
   * NEVER moves camera center (goalX, goalZ) and NEVER zooms in; only zooms out if the unit's
   * green movement radius is severely clipped by extreme manual zoom!
   */
  ensurePointsFitZoomOutOnly(points, viewportW = 1280, viewportH = 720, padTiles = 0.8, hudMargins = null) {
    this.frameTileBounds(points, false, viewportW, viewportH, padTiles, { preserveCenter: true, hudMargins });
  }

  /**
   * Auto-frame two tiles (e.g. unit + target) strictly ZOOM-OUT ONLY (never auto-zooms in!).
   */
  frameTwoTiles(gx1, gy1, e1, gx2, gy2, e2, immediate = false, viewportW = 1280, viewportH = 720, hudMargins = null, opts = null) {
    this.frameTileBounds(
      [
        { x: gx1, y: gy1, elev: e1 || 0 },
        { x: gx2, y: gy2, elev: e2 || 0 }
      ],
      immediate,
      viewportW,
      viewportH,
      1.8,
      { hudMargins, adviceMode: Boolean(opts?.adviceMode) }
    );
  }

  /**
   * Focus a single tactical sector (e.g. HQ Satellite [9,4] radius 4) strictly ZOOM-OUT ONLY!
   */
  focusSingleTile(gx, gy, elev = 0, immediate = false, viewportW = 1280, viewportH = 720, radiusTiles = 3.5, hudMargins = null, opts = null) {
    const r = Math.max(2.0, radiusTiles);
    this.frameTileBounds(
      [
        { x: gx - r, y: gy - r, elev },
        { x: gx + r, y: gy + r, elev },
        { x: gx, y: gy, elev }
      ],
      immediate,
      viewportW,
      viewportH,
      1.4,
      { anchorTile: { x: gx, y: gy, elev }, hudMargins, adviceMode: Boolean(opts?.adviceMode) }
    );
  }

  /**
   * Shoulder-level "Squad Eye View [F]" right behind the selected unit facing downrange (~13° pitch!).
   */
  setSquadEyeView(gx, gy, elev = 0, facingYaw = null, immediate = false) {
    this.centerOnTile(gx, gy, elev, false);
    if (facingYaw != null && Number.isFinite(facingYaw)) {
      this.goalYaw = facingYaw;
    }
    this.goalDistance = 7.4;
    this.goalPitch = SQUAD_EYE_PITCH_RAD; // ~13° shoulder horizon!
    if (immediate) this.snapToGoal();
  }

  /**
   * Effective optical magnification derived directly from live 3D camera distance:
   * ~24.0 world units = 1.0X baseline -> dist 12.0 = 2.0X close-up, dist 28.5 = 0.84X wide.
   */
  getZoomFactor(useGoal = false) {
    const d = useGoal ? (this.goalDistance || this.distance || 24.0) : (this.distance || 24.0);
    return clamp(24.0 / Math.max(5.5, d), 0.18, 3.6);
  }

  /**
   * Stage 2: Apply transient FOV punch (10–15% optical zoom-in) & exact screen-pixel micro-shake (2–4 px)
   * without touching eyePos, yaw, pitch, or distance (0 anchor drift, 0 yaw drift, 0 wall clipping, 0 GC!).
   */
  setShotImpulseOffsets(fovZoomFrac = 0, shakePxX = 0, shakePxY = 0) {
    this._shotFovZoomFrac = clamp(Number(fovZoomFrac) || 0, 0, 0.22);
    this._shotShakePxX = clamp(Number(shakePxX) || 0, -6.0, 6.0);
    this._shotShakePxY = clamp(Number(shakePxY) || 0, -6.0, 6.0);
  }

  clearShotImpulseOffsets() {
    this._shotFovZoomFrac = 0;
    this._shotShakePxX = 0;
    this._shotShakePxY = 0;
  }

  /**
   * Stage 3: Override view/proj/vp/frustum for real-time In-World 3D FPV Strike Cam & Squad Over-the-Shoulder Cam
   * without touching the tactical camera's saved goal state! (Zero per-frame array allocations.)
   */
  applyCinematicPose(eye, lookTarget, up, fovDeg, viewportW, viewportH, near = 0.14, far = 150) {
    if (!this.eyePos || this.eyePos.length < 3) this.eyePos = [0, 0, 0];
    this.eyePos[0] = eye[0];
    this.eyePos[1] = eye[1];
    this.eyePos[2] = eye[2];
    const vw = Math.max(1, viewportW);
    const vh = Math.max(1, viewportH);
    const aspect = Math.max(0.1, vw / vh);
    const baseFov = fovDeg || 64;
    const effFov = baseFov * (1 - (this._shotFovZoomFrac || 0));
    this._baseFovDeg = baseFov;
    this._effectiveFovDeg = effFov;
    mat4Perspective(effFov * DEG2RAD, aspect, near, far, this.projMat);
    const spx = this._shotShakePxX || 0;
    const spy = this._shotShakePxY || 0;
    if (spx !== 0 || spy !== 0) {
      this.projMat[8] += (spx * 2) / vw;
      this.projMat[9] += (spy * 2) / vh;
    }
    const upAxis = this._upAxisScratch || (this._upAxisScratch = [0, 1, 0]);
    mat4LookAt(this.eyePos, lookTarget, up || upAxis, this.viewMat);
    mat4Mul(this.projMat, this.viewMat, this.vpMat);
    mat4Invert(this.vpMat, this.invVpMat);
    this.frustum = extractFrustumPlanes(this.vpMat, this._frustumScratch || (this._frustumScratch = new Float32Array(24)));
  }

  /**
   * Advance transient damped shake offset without modifying tactical goal/target/yaw/pitch/distance.
   * Returns reusable internal 3-element shake offset array (zero allocations).
   */
  stepShakeOnly(dtSec) {
    if (!this._shakeOffset || this._shakeOffset.length < 3) this._shakeOffset = [0, 0, 0];
    const dt = clamp(dtSec || 0.016, 0.001, 0.08);
    if ((this._shakeTrauma || 0) > 0.0005 && (this._shakeDuration || 0) > 0) {
      if ((dtSec || 0) > 0) {
        this._shakeElapsed = (this._shakeElapsed || 0) + dt;
        this._shakePhase = (this._shakePhase || 0) + dt * 44.0;
      }
      if (this._shakeElapsed >= this._shakeDuration) {
        this._shakeTrauma = 0;
        this._shakeElapsed = 0;
        this._shakeDuration = 0;
        this._shakeOffset[0] = 0;
        this._shakeOffset[1] = 0;
        this._shakeOffset[2] = 0;
      } else {
        const remain = clamp(1 - this._shakeElapsed / this._shakeDuration, 0, 1);
        const decay = remain * remain;
        const amp = this._shakeTrauma * decay * 0.24;
        const ph = this._shakePhase || 0;
        this._shakeOffset[0] = (Math.sin(ph * 1.13) + 0.45 * Math.sin(ph * 2.41 + 1.1)) * amp * 0.85;
        this._shakeOffset[1] = (Math.cos(ph * 1.37 + 0.7) + 0.40 * Math.sin(ph * 2.89 + 2.3)) * amp * 0.65;
        this._shakeOffset[2] = Math.sin(ph * 0.91 + 1.9) * amp * 0.45;
      }
    } else {
      this._shakeOffset[0] = 0;
      this._shakeOffset[1] = 0;
      this._shakeOffset[2] = 0;
    }
    return this._shakeOffset;
  }

  resetView(centerGx, centerGy, immediate = false, state = null) {
    this.userCameraDistance = null;
    if (state) {
      this.alignToFront(state, immediate);
      return;
    }
    this.goalYaw = this.homeYaw;
    this.goalPitch = this.homePitch || TACTICAL_HOME_PITCH_RAD;
    this.goalDistance = this.homeDistance || 21.0;
    this.centerOnTile(
      centerGx != null ? centerGx : this.homeTargetGx,
      centerGy != null ? centerGy : this.homeTargetGy,
      this.homeElev || 0,
      immediate
    );
  }

  orbitBy(deltaYaw, deltaPitch = 0, directDrag = false) {
    this.goalYaw += deltaYaw;
    this.goalPitch = clamp(this.goalPitch + deltaPitch, SQUAD_EYE_PITCH_RAD, 1.15);
    if (directDrag) {
      this.yaw = this.goalYaw;
      this.pitch = this.goalPitch;
      this.velYaw = 0;
      this.velPitch = 0;
      this._manualInputFrames = 0;
    } else {
      this._manualInputFrames = 4;
    }
  }

  setPitchPreset(mode) {
    if (mode === 'low') {
      this.goalPitch = SQUAD_EYE_PITCH_RAD; // ~13° shoulder horizon
      this.goalDistance = clamp(this.goalDistance, 6.8, 12.5);
    } else if (mode === 'high') {
      this.goalPitch = HIGH_OVERVIEW_PITCH_RAD; // ~46° high overview
      this.goalDistance = clamp(this.goalDistance, 38.0, 84.0);
    } else {
      this.goalPitch = TACTICAL_HOME_PITCH_RAD; // ~34° open tactical angle
      this.goalDistance = clamp(this.homeDistance || DEFAULT_TACTICAL_DIST, 26.0, 44.0);
    }
    this.userCameraDistance = this.goalDistance;
  }

  zoomByFactor(factor) {
    // Manual player wheel / +/- zoom: allowed from squad-shoulder (6.2) all the way out to full dual-flank theater (90.0)!
    this.goalDistance = clamp(this.goalDistance / factor, 6.2, MAX_TACTICAL_DIST);
    this.goalPitch = computeZoomLinkedPitch(this.goalDistance);
    this.userCameraDistance = this.goalDistance;
    this._manualInputFrames = 4;
    this.clampGoalToBattlefield(this.mapW, this.mapH);
  }

  setUserCameraDistance(dist) {
    if (!Number.isFinite(dist)) return;
    const clamped = clamp(dist, 6.2, MAX_TACTICAL_DIST);
    this.userCameraDistance = clamped;
    this.goalDistance = clamped;
    this.goalPitch = computeZoomLinkedPitch(clamped);
    this.clampGoalToBattlefield(this.mapW, this.mapH);
  }

  restoreUserCameraDistance() {
    if (this.userCameraDistance != null && Number.isFinite(this.userCameraDistance)) {
      this.goalDistance = clamp(this.userCameraDistance, 6.2, MAX_TACTICAL_DIST);
      this.goalPitch = computeZoomLinkedPitch(this.goalDistance);
    }
  }

  /**
   * Step 7.1 Overview Floor (e.g. 82mm Mortar):
   * Gently zooms out ONLY if current/user distance is closer than `minDist` (default 46.0).
   * If the commander manually zoomed further out (e.g. 68.0, 88.0, 90.0), their exact distance is preserved!
   */
  ensureOverviewDistance(minDist = 46.0) {
    const baseDist = Number.isFinite(this.userCameraDistance)
      ? this.userCameraDistance
      : (this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST);
    const targetDist = clamp(Math.max(baseDist, minDist), 6.2, MAX_TACTICAL_DIST);
    this.goalDistance = targetDist;
    this.goalPitch = computeZoomLinkedPitch(targetDist);
    this.clampGoalToBattlefield(this.mapW, this.mapH);
    return targetDist;
  }

  /**
   * One-way comfortable zoom floor (e.g. Mortar `mor`):
   * Only expands ONCE if current/user zoom is closer than `triggerDist` (34.0), locking `userCameraDistance`
   * to `comfortDist` (36.0) so switching to/from Mortar NEVER springs back or bounces!
   */
  ensureComfortZoomOnce(triggerDist = 34.0, comfortDist = 36.0) {
    const baseDist = Number.isFinite(this.userCameraDistance)
      ? this.userCameraDistance
      : (this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST);
    if (baseDist >= triggerDist - 1e-4) {
      return baseDist;
    }
    const targetDist = clamp(Math.max(baseDist, comfortDist), 6.2, MAX_TACTICAL_DIST);
    this.userCameraDistance = targetDist;
    this.goalDistance = targetDist;
    this.goalPitch = computeZoomLinkedPitch(targetDist);
    this.clampGoalToBattlefield(this.mapW, this.mapH);
    return targetDist;
  }

  /**
   * Mortar Target / Fire Camera Framing (Strictly Preserves Player Zoom):
   * Never zooms out automatically on mortar fire — keeps current zoom and gently pans
   * onto the target/impact zone only if it is outside the central deadzone.
   */
  pullBackForMortar(fromTile, toTile = null, pullFactor = 1.0, viewportW = 1280, viewportH = 720) {
    void fromTile;
    void pullFactor;
    const settled = Number.isFinite(this.userCameraDistance)
      ? this.userCameraDistance
      : (this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST);
    if (toTile && toTile.x != null && toTile.y != null) {
      const toInDeadzone = this.isTileInCentralDeadzone(
        toTile.x,
        toTile.y,
        toTile.elev || 0,
        viewportW,
        viewportH,
        0.60
      );
      if (!toInDeadzone) {
        const [wx, wy, wz] = tileToWorld3D(toTile.x, toTile.y, toTile.elev || 0);
        this.goalX = wx;
        this.goalY = wy * 0.4;
        this.goalZ = wz;
      }
    }
    this.clampGoalToBattlefield(this.mapW, this.mapH, viewportW, viewportH);
    return settled;
  }

  /**
   * 60% Central Viewport Deadzone Check:
   * Returns true iff tile (gx, gy, elev) already projects inside the central 60% of the viewport
   * ([20%..80%] W x [20%..80%] H) under the current camera goal center & preserved `userCameraDistance`!
   * Strictly preserves `userCameraDistance`.
   */
  isTileInCentralDeadzone(gx, gy, elev = 0, viewportW = 1280, viewportH = 720, deadzoneRatio = 0.60) {
    if (gx == null || gy == null) return false;
    const vw = Math.max(320, viewportW || 1280);
    const vh = Math.max(240, viewportH || 720);
    const hasUserZoom = this.userCameraDistance != null && Number.isFinite(this.userCameraDistance);
    const dist = hasUserZoom
      ? clamp(this.userCameraDistance, 6.2, MAX_TACTICAL_DIST)
      : (this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST);
    const pitch = hasUserZoom
      ? computeZoomLinkedPitch(dist)
      : (this.goalPitch || this.pitch || TACTICAL_HOME_PITCH_RAD);
    if (hasUserZoom) {
      this.goalDistance = dist;
      this.goalPitch = pitch;
    }
    const yaw = this.goalYaw ?? this.yaw ?? 0;
    const vp = this._buildCandidateVp(this.goalX, this.goalY, this.goalZ, yaw, pitch, dist, vw, vh);
    const [wx, wy, wz] = tileToWorld3D(gx, gy, elev || 0);
    const sp = projectPointWithVp(vp, wx, wy + 0.35, wz, vw, vh);
    if (!sp || !sp.visible) return false;
    const ratio = clamp(deadzoneRatio, 0.25, 0.90);
    const mx = (1.0 - ratio) * 0.5;
    const topLim = vh * Math.max(0.16, (1.0 - ratio) * 0.5);
    const botLim = vh * Math.min(0.72, 1.0 - (1.0 - ratio) * 0.5);
    return (
      sp.x >= vw * mx &&
      sp.x <= vw * (1.0 - mx) &&
      sp.y >= topLim &&
      sp.y <= botLim
    );
  }

  /**
   * Project tile (gx, gy, elev) onto normalized stereo pan [-0.85 .. +0.85] by screen X position.
   */
  getTileScreenPan(gx, gy, elev = 0, viewportW = 1280, viewportH = 720) {
    if (gx == null || gy == null || !this.vpMat) return 0;
    const vw = Math.max(320, viewportW || 1280);
    const vh = Math.max(240, viewportH || 720);
    const [wx, wy, wz] = tileToWorld3D(gx, gy, elev || 0);
    const sp = projectPointWithVp(this.vpMat, wx, wy + 0.35, wz, vw, vh);
    if (!sp || !Number.isFinite(sp.x)) return 0;
    return clamp(((sp.x / vw) * 2.0 - 1.0) * 0.85, -0.85, 0.85);
  }

  panScreenDelta(dxPx, dyPx, mapW = 16, mapH = 14) {
    this.setMapBounds(mapW, mapH);
    const scale = (this.distance * 0.0021);
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    // Right vector in XZ plane: (cosY, -sinY), Forward vector in XZ plane: (-sinY, -cosY)
    const rightX = cosY;
    const rightZ = -sinY;
    const fwdX = -sinY;
    const fwdZ = -cosY;
    this.goalX += (dxPx * rightX - dyPx * fwdX) * scale;
    this.goalZ += (dxPx * rightZ - dyPx * fwdZ) * scale;
    this._manualInputFrames = 4;
    this.clampGoalToBattlefield(mapW, mapH);
  }

  /**
   * Trigger damped trauma-based camera shake without mutating goal/target/yaw/pitch/distance.
   * Guarantees zero drift after decay and zero conflict with manual player orbit/zoom/pan.
   * @param {number} [intensity=0.55] - Normalized trauma intensity (0.0..1.25)
   * @param {number} [durationMs=320] - Decay duration in milliseconds
   */
  triggerShake(intensity = 0.55, durationMs = 320) {
    const clamped = clamp(Number(intensity) || 0, 0, 1.25);
    if (clamped <= 0.001) return;
    const durSec = clamp((Number(durationMs) || 320) / 1000, 0.08, 1.2);
    const curRemaining = Math.max(0, (this._shakeDuration || 0) - (this._shakeElapsed || 0));
    const curEff = (this._shakeTrauma || 0) * (this._shakeDuration > 0 ? clamp(curRemaining / this._shakeDuration, 0, 1) : 0);
    this._shakeTrauma = Math.max(curEff, clamped);
    this._shakeDuration = Math.max(curRemaining, durSec);
    this._shakeElapsed = 0;
    if (!Number.isFinite(this._shakePhase)) this._shakePhase = 0;
    this._shakeCount = (this._shakeCount || 0) + 1;
  }

  clearShake() {
    this._shakeTrauma = 0;
    this._shakeElapsed = 0;
    this._shakeDuration = 0;
    this._shakeOffset = [0, 0, 0];
  }

  resetTransitionStepTelemetry() {
    this._lastStepDist = 0;
    this._maxTransitionStepDist = 0;
  }

  update(dtSec, viewportW, viewportH) {
    if (viewportW && viewportH) {
      this._lastViewportW = viewportW;
      this._lastViewportH = viewportH;
    }
    if (
      this.goalX !== this._lastClampedGoalX ||
      this.goalZ !== this._lastClampedGoalZ ||
      this.goalDistance !== this._lastClampedGoalDist
    ) {
      this.clampGoalToBattlefield(this.mapW, this.mapH, viewportW || this._lastViewportW, viewportH || this._lastViewportH);
    }
    // Stage 5.12 Node 2.1: Guard against dt spikes (<= 33ms step) + critically damped spring smoothing
    // so programmatic pans, focus switches & post-shot returns accelerate/decelerate with zero frame-1 jerk,
    // while manual drag/wheel remains immediately responsive and idle hoverEyeDrift stays strictly 0!
    const rawDt = dtSec || 0;
    const prevTargetX = this.targetX;
    const prevTargetY = this.targetY;
    const prevTargetZ = this.targetZ;
    if (rawDt > 0) {
      const dt = clamp(rawDt, 0.001, 0.033);
      const isManual = (this._manualInputFrames || 0) > 0;
      if (isManual) this._manualInputFrames--;
      const posOmega = isManual ? 20.0 : 9.4;
      const distOmega = isManual ? 18.0 : 9.2;
      const angleLambda = isManual ? 18.0 : 9.0;

      const stepSpring = (cur, goal, vel, omega) => {
        const dx = cur - goal;
        if (Math.abs(dx) < 0.0005) {
          return [goal, 0];
        }
        // Prevent any stale velocity from pushing away from goal if target was externally snapped or reversed
        const safeVel = (dx * vel > 0) ? 0 : vel;
        const exp = Math.exp(-omega * dt);
        const tmp = safeVel + omega * dx;
        let next = goal + (dx + tmp * dt) * exp;
        let nextVel = (safeVel - tmp * omega * dt) * exp;
        if (Math.abs(next - goal) < 0.0005) {
          next = goal;
          nextVel = 0;
        }
        return [next, nextVel];
      };

      const sx = stepSpring(this.targetX, this.goalX, this.velX || 0, posOmega);
      const sy = stepSpring(this.targetY, this.goalY, this.velY || 0, posOmega);
      const sz = stepSpring(this.targetZ, this.goalZ, this.velZ || 0, posOmega);
      const sd = stepSpring(this.distance, this.goalDistance, this.velDist || 0, distOmega);
      this.targetX = sx[0]; this.velX = sx[1];
      this.targetY = sy[0]; this.velY = sy[1];
      this.targetZ = sz[0]; this.velZ = sz[1];
      this.distance = sd[0]; this.velDist = sd[1];

      this.yaw = Math.abs(this.goalYaw - this.yaw) < 0.0002 ? this.goalYaw : dampAngle(this.yaw, this.goalYaw, angleLambda, dt);
      this.pitch = Math.abs(this.goalPitch - this.pitch) < 0.0002 ? this.goalPitch : damp(this.pitch, this.goalPitch, angleLambda, dt);

      const stepDist = Math.hypot(this.targetX - prevTargetX, this.targetY - prevTargetY, this.targetZ - prevTargetZ);
      this._lastStepDist = stepDist;
      if (stepDist > (this._maxTransitionStepDist || 0)) {
        this._maxTransitionStepDist = stepDist;
      }
    }
    const dt = clamp(dtSec || 0.016, 0.001, 0.033);

    // Damped trauma camera shake offset (strictly transient view offset -> ZERO drift on completion!)
    let shX = 0;
    let shY = 0;
    let shZ = 0;
    if ((this._shakeTrauma || 0) > 0.0005 && (this._shakeDuration || 0) > 0) {
      if ((dtSec || 0) > 0) {
        this._shakeElapsed = (this._shakeElapsed || 0) + dt;
        this._shakePhase = (this._shakePhase || 0) + dt * 44.0;
      }
      if (this._shakeElapsed >= this._shakeDuration) {
        this._shakeTrauma = 0;
        this._shakeElapsed = 0;
        this._shakeDuration = 0;
      } else {
        const remain = clamp(1 - this._shakeElapsed / this._shakeDuration, 0, 1);
        const decay = remain * remain; // quadratic damped trauma envelope
        const distScale = clamp(this.distance * 0.022, 0.22, 0.92);
        const amp = this._shakeTrauma * decay * distScale;
        const ph = this._shakePhase || 0;
        const localRight = (Math.sin(ph * 1.13) + 0.45 * Math.sin(ph * 2.41 + 1.1)) * amp * 0.85;
        const localUp = (Math.cos(ph * 1.37 + 0.7) + 0.40 * Math.sin(ph * 2.89 + 2.3)) * amp * 0.65;
        const localFwd = Math.sin(ph * 0.91 + 1.9) * amp * 0.35;
        const cosY = Math.cos(this.yaw);
        const sinY = Math.sin(this.yaw);
        shX = cosY * localRight - sinY * localFwd;
        shY = localUp;
        shZ = -sinY * localRight - cosY * localFwd;
      }
    }
    this._shakeOffset = [shX, shY, shZ];

    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const ex = this.targetX + Math.sin(this.yaw) * cosP * this.distance + shX;
    const ey = this.targetY + sinP * this.distance + shY;
    const ez = this.targetZ + Math.cos(this.yaw) * cosP * this.distance + shZ;
    this.eyePos = [ex, ey, ez];

    const vw = Math.max(1, viewportW || this._lastViewportW || 1280);
    const vh = Math.max(1, viewportH || this._lastViewportH || 720);
    const aspect = Math.max(0.1, vw / vh);
    const baseFov = this.fovDeg || 42;
    const effFov = baseFov * (1 - (this._shotFovZoomFrac || 0));
    this._baseFovDeg = baseFov;
    this._effectiveFovDeg = effFov;
    mat4Perspective(effFov * DEG2RAD, aspect, this.near || 1.5, this.far || 450, this.projMat);
    const spx = this._shotShakePxX || 0;
    const spy = this._shotShakePxY || 0;
    if (spx !== 0 || spy !== 0) {
      this.projMat[8] += (spx * 2) / vw;
      this.projMat[9] += (spy * 2) / vh;
    }
    const lookTgt = this._lookTgtScratch || (this._lookTgtScratch = [0, 0, 0]);
    lookTgt[0] = this.targetX + shX * 0.82;
    lookTgt[1] = this.targetY + shY * 0.75;
    lookTgt[2] = this.targetZ + shZ * 0.82;
    const upAxis = this._upAxisScratch || (this._upAxisScratch = [0, 1, 0]);
    mat4LookAt(this.eyePos, lookTgt, upAxis, this.viewMat);
    mat4Mul(this.projMat, this.viewMat, this.vpMat);
    mat4Invert(this.vpMat, this.invVpMat);
    this.frustum = extractFrustumPlanes(this.vpMat, this._frustumScratch || (this._frustumScratch = new Float32Array(24)));
  }

  /**
   * Project 3D world point to 2D canvas pixel coordinates (for floating damage tags, beacons & HUD pins).
   */
  projectToScreen(wx, wy, wz, viewportW, viewportH, out = null) {
    const m = this.vpMat;
    const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
    const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
    const cz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
    const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
    if (cw <= 0.001) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    const ndcZ = cz / cw;
    const sx = (ndcX * 0.5 + 0.5) * viewportW;
    const sy = (0.5 - ndcY * 0.5) * viewportH;
    const vis = ndcZ >= -1 && ndcZ <= 1;
    if (out) {
      out.x = sx;
      out.y = sy;
      out.depth = ndcZ;
      out.visible = vis;
      return out;
    }
    return {
      x: sx,
      y: sy,
      depth: ndcZ,
      visible: vis
    };
  }

  /**
   * Unproject screen pixel (sx, sy) into a normalized world-space ray { origin, dir }.
   */
  screenToRay(sx, sy, viewportW, viewportH) {
    const ndcX = (sx / Math.max(1, viewportW)) * 2 - 1;
    const ndcY = 1 - (sy / Math.max(1, viewportH)) * 2;
    const inv = this.invVpMat;

    const unproj = (z) => {
      const x = inv[0] * ndcX + inv[4] * ndcY + inv[8] * z + inv[12];
      const y = inv[1] * ndcX + inv[5] * ndcY + inv[9] * z + inv[13];
      const zp = inv[2] * ndcX + inv[6] * ndcY + inv[10] * z + inv[14];
      const w = inv[3] * ndcX + inv[7] * ndcY + inv[11] * z + inv[15];
      const iw = Math.abs(w) > 1e-8 ? 1 / w : 1;
      return [x * iw, y * iw, zp * iw];
    };

    const nearPt = unproj(-1);
    const farPt = unproj(1);
    return {
      origin: nearPt,
      dir: vec3Norm(vec3Sub(farPt, nearPt))
    };
  }
}

// ── Exact Continuous Terrain Height & Ray-Heightfield Raycasting ──────────

/**
 * Sample the continuous smooth 3D terrain surface height (Y in world space) at (wx, wz).
 * Matches the smooth SUB=3 bilinear terrain mesh in terrain3dMeshes.js so clicks on hills,
 * slopes, trenches & riverbanks NEVER suffer parallax drift onto neighboring tiles!
 */
export function sampleTerrainHeightWorld(state, wx, wz, getElevationFn = null) {
  if (!state || !state.grid) return 0;
  const W = state.width || 1;
  const H = state.height || 1;
  const fx = clamp(wx / TILE_WORLD_SIZE - 0.5, 0, W - 1);
  const fz = clamp(wz / TILE_WORLD_SIZE - 0.5, 0, H - 1);
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(W - 1, x0 + 1);
  const z1 = Math.min(H - 1, z0 + 1);
  const tx = fx - x0;
  const tz = fz - z0;

  const hAt = (gx, gy) => {
    const tile = state.grid[gy]?.[gx];
    if (tile?.type === 'water') return -0.22;
    const elev = getElevationFn
      ? getElevationFn(state, gx, gy)
      : (state.elevation?.[gy]?.[gx] ?? tile?.elevation ?? 0);
    return elev * ELEV_WORLD_STEP;
  };

  const h00 = hAt(x0, z0);
  const h10 = hAt(x1, z0);
  const h01 = hAt(x0, z1);
  const h11 = hAt(x1, z1);
  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * tz;
}

export function rayIntersectsAABBInterval(ray, minX, minY, minZ, maxX, maxY, maxZ) {
  let tmin = -Infinity;
  let tmax = Infinity;
  const o = ray.origin;
  const d = ray.dir;

  const axes = [
    [o[0], d[0], minX, maxX],
    [o[1], d[1], minY, maxY],
    [o[2], d[2], minZ, maxZ]
  ];
  for (let i = 0; i < 3; i++) {
    const [oi, di, lo, hi] = axes[i];
    if (Math.abs(di) < 1e-7) {
      if (oi < lo || oi > hi) return null;
    } else {
      const inv = 1 / di;
      let t1 = (lo - oi) * inv;
      let t2 = (hi - oi) * inv;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  if (tmax < 0) return null;
  return { tEnter: Math.max(0, tmin), tExit: tmax };
}

export function rayIntersectsAABB(ray, minX, minY, minZ, maxX, maxY, maxZ) {
  const iv = rayIntersectsAABBInterval(ray, minX, minY, minZ, maxX, maxY, maxZ);
  return iv ? iv.tEnter : -1;
}

/**
 * Exact 3D mouse picking via ray-march + 8-step binary refinement directly against
 * the continuous sculpted terrain heightfield `sampleTerrainHeightWorld(wx, wz)`
 * plus compact unit AABBs (preventing angled foreground silhouettes from stealing
 * clicks meant for the target ground tile behind them!).
 */
export function raycastBattlefield(ray, state, getElevationFn, getUnitsFn = null, opts = null) {
  if (!ray || !state || !state.grid) return null;
  const W = state.width || 0;
  const H = state.height || 0;
  if (!W || !H) return null;

  const maxX = W * TILE_WORLD_SIZE;
  const maxZ = H * TILE_WORLD_SIZE;
  const o = ray.origin;
  const d = ray.dir;
  const sampleY = typeof opts?.sampleGroundY === 'function'
    ? opts.sampleGroundY
    : (wx, wz) => sampleTerrainHeightWorld(state, wx, wz, getElevationFn);

  // 1. Exact continuous terrain surface intersection (ray-march + 8x binary search refinement)
  let groundHit = null;
  const boardIv = rayIntersectsAABBInterval(ray, 0, -1.2, 0, maxX, 7.5, maxZ);
  if (boardIv) {
    const dt = 0.12;
    let prevT = boardIv.tEnter;
    let prevDiff = (o[1] + d[1] * prevT) - sampleY(
      o[0] + d[0] * prevT,
      o[2] + d[2] * prevT
    );

    // If ray enters the board AABB already below surface, step slightly inward
    if (prevDiff <= 0.008) {
      const wx = o[0] + d[0] * prevT;
      const wz = o[2] + d[2] * prevT;
      const gx = clamp(Math.floor(wx / TILE_WORLD_SIZE), 0, W - 1);
      const gy = clamp(Math.floor(wz / TILE_WORLD_SIZE), 0, H - 1);
      groundHit = { x: gx, y: gy, unitId: null, hitDist: prevT, wx, wz };
    } else {
      for (let t = boardIv.tEnter + dt; t <= boardIv.tExit + dt; t += dt) {
        const tc = Math.min(t, boardIv.tExit);
        const wx = o[0] + d[0] * tc;
        const wy = o[1] + d[1] * tc;
        const wz = o[2] + d[2] * tc;
        const surfY = sampleY(wx, wz);
        const diff = wy - surfY;
        if (diff <= 0.008) {
          // 8-iteration binary search refinement -> < 0.001 world-unit surface accuracy!
          let lo = prevT;
          let hi = tc;
          for (let iter = 0; iter < 8; iter++) {
            const mid = (lo + hi) * 0.5;
            const mWx = o[0] + d[0] * mid;
            const mWy = o[1] + d[1] * mid;
            const mWz = o[2] + d[2] * mid;
            const mSurf = sampleY(mWx, mWz);
            if (mWy > mSurf) lo = mid;
            else hi = mid;
          }
          const bestT = (lo + hi) * 0.5;
          const hitWx = o[0] + d[0] * bestT;
          const hitWz = o[2] + d[2] * bestT;
          if (hitWx >= 0 && hitWx <= maxX && hitWz >= 0 && hitWz <= maxZ) {
            const gx = clamp(Math.floor(hitWx / TILE_WORLD_SIZE), 0, W - 1);
            const gy = clamp(Math.floor(hitWz / TILE_WORLD_SIZE), 0, H - 1);
            groundHit = { x: gx, y: gy, unitId: null, hitDist: bestT, wx: hitWx, wz: hitWz };
          }
          break;
        }
        prevT = tc;
        prevDiff = diff;
        if (tc >= boardIv.tExit) break;
      }
    }
  }

  // If ray hit the exact advised target tile on the real terrain surface, NEVER let an adjacent
  // friendly unit figure hijack the click!
  const priorityTile = opts?.priorityTile || null;
  if (
    priorityTile &&
    groundHit &&
    groundHit.x === priorityTile.x &&
    groundHit.y === priorityTile.y
  ) {
    return groundHit;
  }

  // 2. Compact unit AABBs (only override terrain hit when clicking directly on elevated/enemy silhouette;
  //    never let ground friendly supply trucks or bulky hulls steal adjacent grid cells!)
  let unitHit = null;
  let bestUnitT = groundHit ? groundHit.hitDist : Infinity;
  if (!opts?.terrainOnly && typeof getUnitsFn === 'function') {
    const units = getUnitsFn(state);
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      if (u.team === 'player' && u.typeId === 'supply_truck') continue;
      const wx = (u.x + 0.5) * TILE_WORLD_SIZE;
      const wz = (u.y + 0.5) * TILE_WORLD_SIZE;
      const wy = sampleY(wx, wz);
      const isEnemy = u.team !== 'player';
      const isAir = u.typeId === 'uav' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'rec' || u.typeId === 'bmb' || u.typeId === 'lancet' || u.typeId === 'heli' || u.typeId === 'awacs';
      const halfXZ = isEnemy ? 0.46 : 0.28;
      const topH = isAir ? 1.25 : (isEnemy ? 0.88 : 0.54);
      const tHit = rayIntersectsAABB(ray, wx - halfXZ, wy, wz - halfXZ, wx + halfXZ, wy + topH, wz + halfXZ);
      if (tHit >= 0 && tHit < bestUnitT) {
        bestUnitT = tHit;
        unitHit = { x: u.x, y: u.y, unitId: u.uid, hitDist: tHit };
      }
    }
  }

  return unitHit || groundHit;
}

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

export function extractFrustumPlanes(vp) {
  const planes = new Float32Array(24); // 6 planes x (a,b,c,d)
  const setPlane = (idx, a, b, c, d) => {
    const l = Math.hypot(a, b, c) || 1;
    const o = idx * 4;
    planes[o] = a / l;
    planes[o + 1] = b / l;
    planes[o + 2] = c / l;
    planes[o + 3] = d / l;
  };
  setPlane(0, vp[3] + vp[0], vp[7] + vp[4], vp[11] + vp[8], vp[15] + vp[12]); // Left
  setPlane(1, vp[3] - vp[0], vp[7] - vp[4], vp[11] - vp[8], vp[15] - vp[12]); // Right
  setPlane(2, vp[3] + vp[1], vp[7] + vp[5], vp[11] + vp[9], vp[15] + vp[13]); // Bottom
  setPlane(3, vp[3] - vp[1], vp[7] - vp[5], vp[11] - vp[9], vp[15] - vp[13]); // Top
  setPlane(4, vp[3] + vp[2], vp[7] + vp[6], vp[11] + vp[10], vp[15] + vp[14]); // Near
  setPlane(5, vp[3] - vp[2], vp[7] - vp[6], vp[11] - vp[10], vp[15] - vp[14]); // Far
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

export const TACTICAL_HOME_PITCH_RAD = 0.454; // ~26° live horizon tactical angle (shows sky, smoke & tall 9-story blocks!)
export const SQUAD_EYE_PITCH_RAD = 0.227; // ~13° shoulder-level squad eye angle
export const HIGH_OVERVIEW_PITCH_RAD = 0.785; // ~45° high tactical altitude angle
export const DEFAULT_TACTICAL_DIST = 25.5; // Steady default tactical overview distance (CAM ~0.95X, full squad + move radius!)
export const AUTO_ZOOM_MIN_DIST = DEFAULT_TACTICAL_DIST; // Zoom-Out Only floor when auto-expanding
export const MAX_TACTICAL_DIST = 58.0; // Generous ceiling so full cross-map routes always fit inside HUD!
export const AUTO_ZOOM_MAX_CAM = 1.05;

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
 * Smoothly link wheel zoom distance [6.2 .. 52.0] to camera pitch [13° .. 45°]:
 * close to ground -> behind squad shoulder looking at horizon; high altitude -> clean tactical overview.
 */
export function computeZoomLinkedPitch(distance) {
  const u = clamp((distance - 6.2) / (46.0 - 6.2), 0, 1);
  const eased = Math.pow(u, 0.85);
  return lerp(SQUAD_EYE_PITCH_RAD, HIGH_OVERVIEW_PITCH_RAD, eased);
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

  const distForWidth = halfLatWorld / Math.max(0.24, tanHalfH * 0.90);
  const distForDepth = (halfDepthWorld * Math.max(0.42, sinP)) / Math.max(0.18, tanHalfV * 0.76);
  const distance = clamp(Math.max(distForWidth, distForDepth, DEFAULT_TACTICAL_DIST), DEFAULT_TACTICAL_DIST, 38.0);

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

export class TacticalCamera3D {
  constructor() {
    this.targetX = 14;
    this.targetY = 0.2;
    this.targetZ = 14;
    this.yaw = 0; // Behind friendly troops looking downrange toward the front
    this.pitch = TACTICAL_HOME_PITCH_RAD; // ~26° live tactical horizon overview
    this.distance = DEFAULT_TACTICAL_DIST;
    this.fovDeg = 42;

    // Saved per-map "home" command pose for C key camera reset
    this.homeTargetGx = 7;
    this.homeTargetGy = 7;
    this.homeElev = 0;
    this.homeYaw = this.yaw;
    this.homePitch = this.pitch;
    this.homeDistance = this.distance;

    // Goal targets for smooth damped spring interpolation
    this.goalX = this.targetX;
    this.goalY = this.targetY;
    this.goalZ = this.targetZ;
    this.goalYaw = this.yaw;
    this.goalPitch = this.pitch;
    this.goalDistance = this.distance;

    this.viewMat = mat4Identity();
    this.projMat = mat4Identity();
    this.vpMat = mat4Identity();
    this.invVpMat = mat4Identity();
    this.eyePos = [0, 14, 14];
    this.frustum = new Float32Array(24);
  }

  snapToGoal() {
    this.targetX = this.goalX;
    this.targetY = this.goalY;
    this.targetZ = this.goalZ;
    this.yaw = this.goalYaw;
    this.pitch = this.goalPitch;
    this.distance = this.goalDistance;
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
  }

  /**
   * Wide unified commander overview showing the ENTIRE open front, flanks, crossings & rear
   * while allowing smooth scroll-wheel zoom all the way down to a single trench!
   */
  alignToFullFrontOverview(state, immediate = false, viewportW = 1280, viewportH = 720) {
    const pose = computeFrontCameraPose(state, viewportW, viewportH);
    const w = state?.width || 20;
    const h = state?.height || 14;
    const mapSpan = Math.hypot(w, h) * TILE_WORLD_SIZE;
    const overviewDist = clamp(Math.max(pose.distance * 1.05, mapSpan * 0.44), AUTO_ZOOM_MIN_DIST, 38.0);
    this.homeTargetGx = pose.targetGx;
    this.homeTargetGy = pose.targetGy;
    this.homeElev = pose.elev || 0.4;
    this.homeYaw = pose.yaw;
    this.homePitch = TACTICAL_HOME_PITCH_RAD; // ~26° live horizon view behind friendly troops!
    this.homeDistance = overviewDist;

    this.goalYaw = this.homeYaw;
    this.goalPitch = this.homePitch;
    this.goalDistance = this.homeDistance;
    this.centerOnTile(this.homeTargetGx, this.homeTargetGy, this.homeElev, immediate);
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
    const proj = mat4Perspective(this.fovDeg * DEG2RAD, aspect, 0.4, 210);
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
    const env = this._buildEnvelopeWorldPoints(points, padTiles);
    if (!env) return;

    const vw = Math.max(320, viewportW || 1280);
    const vh = Math.max(240, viewportH || 720);
    const box = resolveHudSafePixelBox(vw, vh, opts.hudMargins || null);

    // Optional center override (e.g. anchor tightly on selected unit when panning via Tab/Roster!)
    let cx = env.cx;
    let cy = env.cy;
    let cz = env.cz;
    if (opts.preserveCenter) {
      cx = this.goalX;
      cy = this.goalY;
      cz = this.goalZ;
    } else if (opts.anchorTile && opts.anchorTile.x != null && opts.anchorTile.y != null) {
      const [ax, ay, az] = tileToWorld3D(opts.anchorTile.x, opts.anchorTile.y, opts.anchorTile.elev || 0);
      // Blend 65% anchor unit + 35% envelope midpoint so the unit is squarely visible & whole radius stays centered!
      cx = lerp(env.cx, ax, 0.55);
      cy = lerp(env.cy, ay * 0.35, 0.55);
      cz = lerp(env.cz, az, 0.55);
    }

    if (!opts.preserveCenter) {
      this.goalX = cx;
      this.goalY = cy;
      this.goalZ = cz;
    }

    const yaw = this.goalYaw ?? this.yaw ?? 0;
    const curDist = this.goalDistance || this.distance || DEFAULT_TACTICAL_DIST;
    const curPitch = this.goalPitch || this.pitch || TACTICAL_HOME_PITCH_RAD;

    // 1. Check if 100% of points ALREADY fit at current distance -> ZERO zoom change (no accordion jitter!)
    if (this._allWorldPointsFitInHud(env.worldPts, cx, cy, cz, yaw, curPitch, curDist, vw, vh, box)) {
      if (immediate) this.snapToGoal();
      return;
    }

    // 2. ZOOM-OUT ONLY: binary search exact minimum distance >= Math.max(curDist, DEFAULT_TACTICAL_DIST)
    //    using real worldToScreen projection! Never zooms in, never clamps prematurely!
    const fitPitch = Math.max(curPitch, TACTICAL_HOME_PITCH_RAD);
    let lo = Math.max(curDist, DEFAULT_TACTICAL_DIST);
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
    this.goalDistance = clamp(Math.max(curDist, lo, DEFAULT_TACTICAL_DIST), curDist, MAX_TACTICAL_DIST);
    if (curPitch < TACTICAL_HOME_PITCH_RAD) {
      this.goalPitch = TACTICAL_HOME_PITCH_RAD;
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
  frameTwoTiles(gx1, gy1, e1, gx2, gy2, e2, immediate = false, viewportW = 1280, viewportH = 720, hudMargins = null) {
    this.frameTileBounds(
      [
        { x: gx1, y: gy1, elev: e1 || 0 },
        { x: gx2, y: gy2, elev: e2 || 0 }
      ],
      immediate,
      viewportW,
      viewportH,
      1.8,
      { hudMargins }
    );
  }

  /**
   * Focus a single tactical sector (e.g. HQ Satellite [9,4] radius 4) strictly ZOOM-OUT ONLY!
   */
  focusSingleTile(gx, gy, elev = 0, immediate = false, viewportW = 1280, viewportH = 720, radiusTiles = 3.5, hudMargins = null) {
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
      { anchorTile: { x: gx, y: gy, elev }, hudMargins }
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
    return clamp(24.0 / Math.max(5.5, d), 0.55, 3.6);
  }

  /**
   * Stage 3: Override view/proj/vp/frustum for real-time In-World 3D FPV Strike Cam & External Slow-Mo Payoff
   * without touching the tactical camera's saved goal state!
   */
  applyCinematicPose(eye, lookTarget, up, fovDeg, viewportW, viewportH) {
    this.eyePos = [eye[0], eye[1], eye[2]];
    const aspect = Math.max(0.1, viewportW / Math.max(1, viewportH));
    mat4Perspective((fovDeg || 64) * DEG2RAD, aspect, 0.14, 150, this.projMat);
    mat4LookAt(this.eyePos, lookTarget, up || [0, 1, 0], this.viewMat);
    mat4Mul(this.projMat, this.viewMat, this.vpMat);
    mat4Invert(this.vpMat, this.invVpMat);
    this.frustum = extractFrustumPlanes(this.vpMat);
  }

  resetView(centerGx, centerGy, immediate = false, state = null) {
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

  orbitBy(deltaYaw, deltaPitch = 0) {
    this.goalYaw += deltaYaw;
    this.goalPitch = clamp(this.goalPitch + deltaPitch, SQUAD_EYE_PITCH_RAD, 1.15);
  }

  setPitchPreset(mode) {
    if (mode === 'low') {
      this.goalPitch = SQUAD_EYE_PITCH_RAD; // ~13° shoulder horizon
      this.goalDistance = clamp(this.goalDistance, 6.8, 11.5);
    } else if (mode === 'high') {
      this.goalPitch = HIGH_OVERVIEW_PITCH_RAD; // ~45° high overview
      this.goalDistance = clamp(this.goalDistance, 26.0, 38.0);
    } else {
      this.goalPitch = TACTICAL_HOME_PITCH_RAD; // ~26° live horizon
      this.goalDistance = clamp(this.homeDistance || 22.0, 16.0, 30.0);
    }
  }

  zoomByFactor(factor) {
    // Manual player wheel / +/- zoom: allowed from squad-shoulder (6.2) all the way out to full theater (58.0)!
    this.goalDistance = clamp(this.goalDistance / factor, 6.2, MAX_TACTICAL_DIST);
    this.goalPitch = computeZoomLinkedPitch(this.goalDistance);
  }

  panScreenDelta(dxPx, dyPx, mapW = 16, mapH = 14) {
    const scale = (this.distance * 0.0021);
    const cosY = Math.cos(this.yaw);
    const sinY = Math.sin(this.yaw);
    // Right vector in XZ plane: (cosY, -sinY), Forward vector in XZ plane: (-sinY, -cosY)
    const rightX = cosY;
    const rightZ = -sinY;
    const fwdX = -sinY;
    const fwdZ = -cosY;
    this.goalX = clamp(this.goalX + (dxPx * rightX - dyPx * fwdX) * scale, 0.5, mapW * TILE_WORLD_SIZE - 0.5);
    this.goalZ = clamp(this.goalZ + (dxPx * rightZ - dyPx * fwdZ) * scale, 0.5, mapH * TILE_WORLD_SIZE - 0.5);
  }

  update(dtSec, viewportW, viewportH) {
    const dt = clamp(dtSec || 0.016, 0.001, 0.08);
    const lambda = 11.5;
    this.targetX = damp(this.targetX, this.goalX, lambda, dt);
    this.targetY = damp(this.targetY, this.goalY, lambda, dt);
    this.targetZ = damp(this.targetZ, this.goalZ, lambda, dt);
    this.yaw = dampAngle(this.yaw, this.goalYaw, lambda, dt);
    this.pitch = damp(this.pitch, this.goalPitch, lambda, dt);
    this.distance = damp(this.distance, this.goalDistance, lambda, dt);

    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const ex = this.targetX + Math.sin(this.yaw) * cosP * this.distance;
    const ey = this.targetY + sinP * this.distance;
    const ez = this.targetZ + Math.cos(this.yaw) * cosP * this.distance;
    this.eyePos = [ex, ey, ez];

    const aspect = Math.max(0.1, viewportW / Math.max(1, viewportH));
    mat4Perspective(this.fovDeg * DEG2RAD, aspect, 0.4, 210, this.projMat);
    mat4LookAt(this.eyePos, [this.targetX, this.targetY, this.targetZ], [0, 1, 0], this.viewMat);
    mat4Mul(this.projMat, this.viewMat, this.vpMat);
    mat4Invert(this.vpMat, this.invVpMat);
    this.frustum = extractFrustumPlanes(this.vpMat);
  }

  /**
   * Project 3D world point to 2D canvas pixel coordinates (for floating damage tags, beacons & HUD pins).
   */
  projectToScreen(wx, wy, wz, viewportW, viewportH) {
    const m = this.vpMat;
    const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
    const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
    const cz = m[2] * wx + m[6] * wy + m[10] * wz + m[14];
    const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
    if (cw <= 0.001) return null;
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    const ndcZ = cz / cw;
    return {
      x: (ndcX * 0.5 + 0.5) * viewportW,
      y: (0.5 - ndcY * 0.5) * viewportH,
      depth: ndcZ,
      visible: ndcZ >= -1 && ndcZ <= 1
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

// ── Exact Ray-AABB & Ray-Elevation-Grid Raycasting ────────────────────────

export function rayIntersectsAABB(ray, minX, minY, minZ, maxX, maxY, maxZ) {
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
      if (oi < lo || oi > hi) return -1;
    } else {
      const inv = 1 / di;
      let t1 = (lo - oi) * inv;
      let t2 = (hi - oi) * inv;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return -1;
    }
  }
  return tmax >= 0 ? (tmin >= 0 ? tmin : tmax) : -1;
}

/**
 * Exact 3D mouse picking against unit AABBs first (tanks, buildings, hovering drones),
 * then against elevated terrain tiles so hills & deep valleys pick with zero parallax error.
 */
export function raycastBattlefield(ray, state, getElevationFn, getUnitsFn = null) {
  if (!ray || !state || !state.grid) return null;
  const W = state.width || 0;
  const H = state.height || 0;
  if (!W || !H) return null;

  // 1. Check live visible unit AABBs first for crisp unit selection even at low cinematic tilt
  let bestHit = null;
  let bestT = Infinity;
  if (typeof getUnitsFn === 'function') {
    const units = getUnitsFn(state);
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      const elev = getElevationFn ? getElevationFn(state, u.x, u.y) : 0;
      const [wx, wy, wz] = tileToWorld3D(u.x, u.y, elev);
      const tHit = rayIntersectsAABB(ray, wx - 0.78, wy, wz - 0.78, wx + 0.78, wy + 1.45, wz + 0.78);
      if (tHit >= 0 && tHit < bestT) {
        bestT = tHit;
        bestHit = { x: u.x, y: u.y, unitId: u.uid, hitDist: tHit };
      }
    }
  }

  // 2. Ray-box check against every tile prism [x*S..(x+1)*S] x [-0.5..elev*E] x [y*S..(y+1)*S]
  // Quick outer board AABB rejection first
  const boardT = rayIntersectsAABB(ray, 0, -1.0, 0, W * TILE_WORLD_SIZE, 6.0, H * TILE_WORLD_SIZE);
  if (boardT < 0) return bestHit;

  for (let gy = 0; gy < H; gy++) {
    const z0 = gy * TILE_WORLD_SIZE;
    const z1 = z0 + TILE_WORLD_SIZE;
    for (let gx = 0; gx < W; gx++) {
      const elev = getElevationFn ? getElevationFn(state, gx, gy) : 0;
      const tile = state.grid[gy]?.[gx];
      const topY =
        tile?.type === 'water'
          ? -0.22
          : elev * ELEV_WORLD_STEP + (tile?.type === 'building' || tile?.type === 'urban_block' ? 0.55 : 0.04);
      const x0 = gx * TILE_WORLD_SIZE;
      const x1 = x0 + TILE_WORLD_SIZE;
      const tHit = rayIntersectsAABB(ray, x0, -0.6, z0, x1, topY, z1);
      if (tHit >= 0 && tHit < bestT) {
        bestT = tHit;
        bestHit = { x: gx, y: gy, unitId: null, hitDist: tHit };
      }
    }
  }

  return bestHit;
}

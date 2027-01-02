// World-space presentation only. Inputs are snapshots, never simulation state.
const clamp01 = t => Math.min(1, Math.max(0, t));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const ease = t => (t = clamp01(t), t*t*(3 - 2*t));
const mix = (a, b, t) => a + (b - a)*t;

export function isDropCrew(type, def) {
  return type === 'fpv' || type === 'fpv_fiber' || type === 'uav' ||
    type === 'bmb' || (def?.category === 'drone' && def.damage > 0);
}

export function roofTop(b) {
  return Math.max((b.wy || 0) + (b.fullHeight || 0), b.wallBounds?.[4] || 0);
}

// Only an intact roof in the addressed cell can receive a roof hit. The combat
// cut is scheduled before the renderer has advanced currentCut for this frame.
export function contactSurface(floor, tile, building, opened) {
  const roof = !opened && building && !building.isOutskirts && !building.isDamaged &&
    !building.damageStage && !tile?.breachedWall && !building.wantCut &&
    (tile?.type === 'building' || tile?.type === 'urban_block') && roofTop(building);
  return roof > floor ? roof + .02 : floor + .02;
}

export function arcHeight(a, t) {
  const u = 4*t*(1 - t);
  const k = a.archK || 0;
  const s = k > 0 ? ((1 + k)*u)/(1 + k*u) : u;
  return mix(a.y0, a.y1, t) + .25*a.lift*s;
}

export function sampleArc(a, t, out = []) {
  t = clamp01(t);
  const bowX = a.bowX || 0;
  const sinPt = bowX && t > 0 && t < 1 ? Math.sin(Math.PI*t) : 0;
  const u = 4*t*(1 - t);
  const k = a.archK || 0;
  const denom = 1 + k*u;
  const ds = k > 0 ? ((1 + k)*4*(1 - 2*t))/(denom*denom) : 4*(1 - 2*t);
  out[0] = mix(a.x0, a.x1, t) + bowX*sinPt;
  out[1] = arcHeight(a, t);
  out[2] = mix(a.z0, a.z1, t);
  out[3] = a.x1 - a.x0 + (bowX ? bowX*Math.PI*Math.cos(Math.PI*t) : 0);
  out[4] = a.y1 - a.y0 + .25*a.lift*ds;
  out[5] = a.z1 - a.z0;
  return out;
}

export function grenadeArc(x0, floor0, z0, x1, floor1, z1) {
  const h = Math.min(1.78, 1.05 + Math.hypot(x1-x0, z1-z0)*.16);
  return { x0, y0: floor0 + 1.35, z0, x1, y1: floor1 + .03, z1, lift: 4*h };
}

// Slab intersections shape the concave arch shoulder without inflating peakY
// out of the combat camera viewport or interrupting descent to the target.
export function mortarArc(x0, y0, z0, x1, y1, z1, buildings, sx, sy, tx, ty) {
  const dx = x1 - x0, dz = z1 - z0;
  const D = Math.hypot(dx, dz);
  const bowX = Math.abs(dx) < .35 ? (((sx + ty) & 1 ? 1 : -1) * .24) : 0;
  const hx = 1 + Math.abs(bowX);
  const hasDx = Math.abs(dx) >= 1e-4, hasDz = Math.abs(dz) >= 1e-4;
  let maxCorridorRoofY = 0;
  for (const b of buildings || []) {
    if (!b || b.isOutskirts || (b.gx === sx && b.gy === sy) || (b.gx === tx && b.gy === ty)) continue;
    const rx = b.wx - x0, rz = b.wz - z0;
    if ((!hasDx && Math.abs(rx) > hx) || (!hasDz && Math.abs(rz) > 1)) continue;
    const ax = hasDx ? (rx - Math.sign(dx)*hx) / dx : 0;
    const bx = hasDx ? (rx + Math.sign(dx)*hx) / dx : 1;
    const az = hasDz ? (rz - Math.sign(dz)) / dz : 0;
    const bz = hasDz ? (rz + Math.sign(dz)) / dz : 1;
    const enter = Math.max(0, ax, az), leave = Math.min(1, bx, bz);
    if (enter > leave) continue;
    maxCorridorRoofY = Math.max(maxCorridorRoofY, roofTop(b));
  }
  const baseTop = Math.max(y0, y1, maxCorridorRoofY, y0 + 4.4);
  const apex = baseTop + clamp(2.6 + .14*D, 2.8, 4.4);
  const lift = (Math.sqrt(apex - y0) + Math.sqrt(apex - y1))**2;
  const H = Math.max(.5, .25*lift);
  let archK = 0;
  for (const b of buildings || []) {
    if (!b || b.isOutskirts || (b.gx === sx && b.gy === sy) || (b.gx === tx && b.gy === ty)) continue;
    const rx = b.wx - x0, rz = b.wz - z0;
    if ((!hasDx && Math.abs(rx) > hx) || (!hasDz && Math.abs(rz) > 1)) continue;
    const ax = hasDx ? (rx - Math.sign(dx)*hx) / dx : 0;
    const bx = hasDx ? (rx + Math.sign(dx)*hx) / dx : 1;
    const az = hasDz ? (rz - Math.sign(dz)) / dz : 0;
    const bz = hasDz ? (rz + Math.sign(dz)) / dz : 1;
    const enter = Math.max(0, ax, az), leave = Math.min(1, bx, bz);
    if (enter > leave) continue;
    const roof = roofTop(b);
    for (let ei = 0; ei < 2; ei++) {
      const t = ei === 0 ? enter : leave;
      if (t > 0 && t < 1) {
        const u = 4*t*(1 - t);
        const req = (roof + .36 - mix(y0, y1, t)) / H;
        if (req > u && req < .96) {
          archK = Math.max(archK, (req - u) / Math.max(1e-4, u*(1 - req)));
        }
      }
    }
  }
  archK = Math.min(14, archK);
  const a = { x0, y0, z0, x1, y1, z1, lift, archK, bowX, D, maxCorridorRoofY };
  const dy = y1 - y0;
  let peakY = arcHeight(a, .5);
  for (let s = 16; s <= 32; s++) peakY = Math.max(peakY, arcHeight(a, s/48));
  a.peakY = peakY;
  a.launchAngleDeg = Math.atan2(dy + lift*(1 + archK), Math.max(.01, D))*180/Math.PI;
  a.impactAngleDeg = Math.atan2(lift*(1 + archK) - dy, Math.max(.01, D))*180/Math.PI;
  a.expectedMinClearanceAboveRoofsM = a.peakY - maxCorridorRoofY;
  return a;
}

export function dropPlan(x0, y0, z0, x1, y1, z1, roof, corridorTop) {
  const hoverY = y1 + (roof ? 2.5 : 8.25);
  const transitY = Math.max(hoverY, y0, corridorTop + 1);
  const approach = 420 + Math.min(340, 15*Math.hypot(x1-x0, z1-z0));
  const release = approach + 165;
  const fall = 1000*Math.sqrt(2*(hoverY - .13 - y1)/9.81);
  return { x0, y0, z0, x1, y1, z1, hoverY, transitY, approach, release, fall,
    contact: release + fall, returnMs: approach + 180, yaw: Math.atan2(z0-z1, x1-x0) };
}

export function sampleDrop(d, ms, out) {
  const returning = ms >= d.contact;
  const travel = clamp01((returning ? d.contact+d.returnMs-ms : ms)/d.approach);
  const t = ease((travel-.22)/.62);
  out.x = mix(d.x0, d.x1, t);
  out.z = mix(d.z0, d.z1, t);
  out.y = mix(d.y0, d.transitY, ease(travel/.32)) +
    (d.hoverY - d.transitY)*ease((travel-.8)/.20);
  out.released = ms >= d.release;
  out.payloadY = out.y - .13 - (d.hoverY - .13 - d.y1)*clamp01((ms-d.release)/d.fall)**2;
  out.returning = returning;
  return out;
}

export function buildVogMesh(mesh) {
  const green = [.27,.32,.17], brass = [.63,.47,.21], steel = [.35,.37,.35];
  mesh.addCylinder(0,-.012,0,.019,.018,.046,'y',10,green);
  mesh.addCylinder(0,-.041,0,.018,.008,.012,'y',10,brass);
  mesh.addCylinder(0,.024,0,.007,.008,.026,'y',8,steel);
  mesh.addCylinder(0,.041,0,.016,.016,.008,'y',8,brass);
  mesh.addBox(0,.031,0,.034,.020,.003,green);
  mesh.addBox(0,.031,0,.003,.020,.034,green);
  return mesh.build();
}

export const WEAPON_MESHES = ['prim:pg7v_rocket', 'prim:rpg7_tube', 'prim:mortar82_bomb',
  'prim:lowpoly_grenade', 'prim:vog', 'prim:vog_carrier', 'prim:fpv_rotor_blade_3d'];

// Two feathered triangles per side, using the existing overlay vertex format.
// The caller owns GPU handles so a context/scene reset can recreate them.
export function prewarmWeaponVfxPools3D(reserve, stride) {
  const aim = new Float32Array(96*12*stride);
  const trail = new Float32Array(8*48*12*stride);
  reserve('ov:weaponAim', aim);
  reserve('ov:mortarArc', trail);
  return { aim, trail, point: new Float64Array(6), previous: new Float64Array(6),
    c0: new Float32Array(3), c1: new Float32Array(3),
    exhaust: {life:0, billboard:false, quadIdx:3, additive:false, r:.66, g:.68, b:.69},
    trails: Array.from({ length: 8 }, () => ({ mb: null, uCur: 0 })) };
}

const slate = [.50,.61,.67], sand = [.90,.72,.38], red = [.86,.26,.18];
const smokeHead = [.72,.70,.65], smokeTail = [.40,.43,.45];
function vertex(dst, i, x, y, z, c, a) {
  dst[i++] = x; dst[i++] = y; dst[i++] = z;
  dst[i++] = 0; dst[i++] = 1; dst[i++] = 0;
  dst[i++] = c[0]; dst[i++] = c[1]; dst[i++] = c[2]; dst[i++] = 0; dst[i++] = a;
  return i;
}

function band(dst, i, a, b, c0, c1, alpha0, alpha1, edge) {
  i = vertex(dst, i, a[0], a[1], a[2], c0, alpha0);
  i = vertex(dst, i, b[0], b[1], b[2], c1, alpha1);
  i = vertex(dst, i, b[0]+b[3], b[1]+b[4], b[2]+b[5], c1, edge);
  i = vertex(dst, i, a[0], a[1], a[2], c0, alpha0);
  i = vertex(dst, i, b[0]+b[3], b[1]+b[4], b[2]+b[5], c1, edge);
  i = vertex(dst, i, a[0]+a[3], a[1]+a[4], a[2]+a[5], c0, edge);
  return i;
}

// Shared edge vertices and linearly interpolated coverage avoid cracks and
// atlas stippling, while live mortar wakes fade cleanly to 0 toward launch.
export function writeArc(pool, dst, i, arc, eye, end, live, valid, segments, fade = 1) {
  let a = pool.previous, b = pool.point, alpha0 = 0;
  const baseColor = !valid ? red : slate;
  const c0 = pool.c0, c1 = pool.c1;
  for (let s = 0; s <= segments; s++) {
    const f = s/segments;
    sampleArc(arc, end*f, b);
    const ex = eye[0]-b[0], ey = eye[1]-b[1], ez = eye[2]-b[2];
    const x = b[4]*ez - b[5]*ey, y = b[5]*ex - b[3]*ez, z = b[3]*ey - b[4]*ex;
    const baseW = Math.min(.042, Math.max(.012, Math.hypot(ex,ey,ez)*.0015));
    let alpha, w;
    if (live) {
      const cut = .12*end;
      const tail = f <= cut ? 0 : (f - cut)/Math.max(.15, 1 - cut);
      alpha = fade*.86*tail*tail*(.32 + .68*tail);
      w = baseW*(.48 + .72*tail);
      c1[0] = mix(smokeTail[0], smokeHead[0], tail);
      c1[1] = mix(smokeTail[1], smokeHead[1], tail);
      c1[2] = mix(smokeTail[2], smokeHead[2], tail);
    } else {
      alpha = .60 + .30*Math.sin(Math.PI*f);
      w = baseW;
      c1[0] = baseColor[0]; c1[1] = baseColor[1]; c1[2] = baseColor[2];
    }
    let k = w / Math.max(.00001, Math.hypot(x,y,z));
    if (s && x*a[3]+y*a[4]+z*a[5] < 0) k = -k;
    b[3] = k*x; b[4] = k*y; b[5] = k*z;
    if (s) {
      i = band(dst,i,a,b,c0,c1,alpha0,alpha,0);
      for (let j=3; j<6; j++) { a[j] *= -1; b[j] *= -1; }
      i = band(dst,i,a,b,c0,c1,alpha0,alpha,0);
      for (let j=3; j<6; j++) b[j] *= -1;
    }
    alpha0 = alpha;
    c0[0] = c1[0]; c0[1] = c1[1]; c0[2] = c1[2];
    const tmp = a; a = b; b = tmp;
  }
  return i;
}

export function writeDropMarker(pool, x, y, z, top, eye, valid) {
  const a = pool.previous, b = pool.point, c = valid ? sand : red;
  const k = .036 / Math.max(.001, Math.hypot(eye[0]-x,eye[2]-z));
  let i = 0;
  for (let n=0; n<18; n++) {
    const lo = mix(y,top,(n+.18)/18), hi = mix(y,top,(n+.68)/18);
    const dx = (eye[2]-z)*k, dz = (x-eye[0])*k;
    a.set([x-dx/2,lo,z-dz/2,dx,0,dz]);
    b.set([x-dx/2,hi,z-dz/2,dx,0,dz]);
    i = band(pool.aim,i,a,b,c,c,.52,.52,.52);
  }
  for (let n=0; n<48; n++) {
    if (n%12 < 2) continue;
    for (let j=0; j<2; j++) {
      const theta = (n+j)*Math.PI/24, dx = Math.cos(theta), dz = Math.sin(theta);
      (j ? b : a).set([x+dx*.42,top,z+dz*.42,dx*.055,0,dz*.055]);
    }
    i = band(pool.aim,i,a,b,c,c,.94,.94,.94);
  }
  return i;
}

export function writeFootprint(pool, i, x, y, z, size, valid) {
  const a = pool.previous, b = pool.point, h = size/2, w = .044;
  const c = valid ? sand : red;
  for (let n=0; n<4; n++) {
    for (let j=0; j<2; j++) {
      const k = (n+j)%4, dx = k<2 ? -1 : 1, dz = k===0 || k===3 ? -1 : 1;
      (j ? b : a).set([x+dx*h,y,z+dz*h,-dx*w,0,-dz*w]);
    }
    i = band(pool.aim,i,a,b,c,c,.95,.95,.95);
  }
  return i;
}

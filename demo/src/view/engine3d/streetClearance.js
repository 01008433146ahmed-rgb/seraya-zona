// All positions are presentation-space metres. Local +X is the nose.
export function footprint(box, scale, x, z, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const a = (box.maxX + box.minX) * scale / 2, b = (box.maxZ + box.minZ) * scale / 2;
  return { x: x + a*c + b*s, z: z - a*s + b*c, c, s,
    length: (box.maxX - box.minX) * scale / 2, width: (box.maxZ - box.minZ) * scale / 2 };
}

// Positive projection gap on any separating axis guarantees at least that
// much Euclidean clearance. Include both frames for crossing vehicles.
export function separated(a, b, pad) {
  const dx = a.x - b.x, dz = a.z - b.z;
  const c = Math.abs(a.c*b.c + a.s*b.s), s = Math.abs(a.c*b.s - a.s*b.c);
  return Math.abs(dx*a.c - dz*a.s) >= a.length + b.length*c + b.width*s + pad ||
    Math.abs(dx*a.s + dz*a.c) >= a.width + b.length*s + b.width*c + pad ||
    Math.abs(dx*b.c - dz*b.s) >= b.length + a.length*c + a.width*s + pad ||
    Math.abs(dx*b.s + dz*b.c) >= b.width + a.length*s + a.width*c + pad;
}

export function overlapsVehicle(slots, box, scale, x, z, yaw) {
  if (!box || !slots.length) return false;
  const wreck = footprint(box, scale, x, z, yaw);
  return slots.some(other => !separated(wreck, other, .02));
}

// Keep the first reservation stable. Try the staggered lane first, then
// slide along the road, always testing the actual OBB after displacement.
export function reserveVehicle(slots, box, scale, x, z, yaw, axis, lane, clear) {
  const obb = footprint(box, scale, x, z, yaw);
  const ox = obb.x, oz = obb.z;
  const ns = Math.abs(Math.sin(axis ?? yaw)) > Math.SQRT1_2;
  // Asphalt ends before the raised edge of a two-metre cell.
  const laneLimit = Math.min(.4, Math.max(.06, .76 - Math.max(box.maxZ, -box.minZ)*scale));
  const lateral = axis == null ? (ns ? x : z) : 2*Math.floor((ns ? x : z)/2) + 1;
  const shift = lateral - (ns ? x : z);
  const attempt = (dx, dz) => {
    obb.x = ox + dx;
    obb.z = oz + dz;
    for (const other of slots) if (!separated(obb, other, .48)) return false;
    if (!clear(x + dx, z + dz, yaw)) return false;
    slots.push(obb);
    return true;
  };
  const sign = Math.sign(lane) || 1;
  const stagger = lane * laneLimit;
  // Solve the longitudinal displacement exactly on straight approaches.
  // A step search alone would introduce stop/start jitter at each bumper.
  let slide = 0;
  for (const other of slots) {
    const dl = ns ? oz-other.z : ox-other.x;
    const cross = ns ? ox-other.x : oz-other.z;
    if (Math.abs(cross) > 1.1 || Math.abs(dl) > 3.2) continue;
    const span = body => ns
      ? Math.abs(body.s)*body.length + Math.abs(body.c)*body.width
      : Math.abs(body.c)*body.length + Math.abs(body.s)*body.width;
    const required = span(obb) + span(other) + .481 - Math.abs(dl);
    if (required > Math.abs(slide)) slide = (Math.sign(dl) || -sign)*required;
  }
  const attemptLane = (d,t) => ns ? attempt(shift+t,d) : attempt(d,shift+t);
  if (attemptLane(0,stagger) || (slide && attemptLane(slide,stagger))) return {x:x+obb.x-ox,z:z+obb.z-oz};
  // At a junction use the nearest admissible lane in either direction.
  for (let i = 0; i <= 52; i++) {
    const d = Math.ceil(i / 2) * .1 * (i % 2 ? -sign : sign);
    if (attemptLane(d,stagger) || attemptLane(d,0) ||
        attemptLane(d,sign*laneLimit) || attemptLane(d,-sign*laneLimit)) {
      return {x:x+obb.x-ox,z:z+obb.z-oz};
    }
  }
  // No feasible free slot (e.g. a blocked spawn). Never lose the live rig.
  obb.x = ox;
  obb.z = oz;
  slots.push(obb);
  return { x, z };
}

// First entry into the solid wall on the finite segment, including an
// endpoint inside the building. Parallel rays on the street stay outside.
export function wallEntry(box, x, y, z, tx, ty, tz) {
  let near = 0, far = 1;
  for (let i = 0; i < 3; i++) {
    const start = i === 0 ? x : i === 1 ? y : z;
    const delta = (i === 0 ? tx : i === 1 ? ty : tz) - start;
    if (Math.abs(delta) < 1e-8) {
      if (start < box[i] || start > box[i+3]) return Infinity;
    } else {
      const a = (box[i] - start)/delta, b = (box[i+3] - start)/delta;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
      if (near > far) return Infinity;
    }
  }
  return near;
}

export function visibleHull(walls, eye, obb, y, height) {
  const [ex, ey, ez] = eye;
  for (let i = 0; i < 9; i++) {
    const a = i === 0 ? 0 : (i & 1 ? 1 : -1)*obb.length*.96;
    const b = i === 0 ? 0 : (i & 2 ? 1 : -1)*obb.width*.96;
    const x = obb.x + a*obb.c + b*obb.s, z = obb.z - a*obb.s + b*obb.c;
    const ty = y + height*(i < 5 ? .84 : .32);
    let blocked = false;
    for (const box of walls) {
      if (box[0] > Math.max(ex,x) || box[3] < Math.min(ex,x) ||
          box[2] > Math.max(ez,z) || box[5] < Math.min(ez,z)) continue;
      if (wallEntry(box, ex, ey, ez, x, ty, z) <= 1) {
        blocked = true;
        break;
      }
    }
    if (!blocked) return true;
  }
  return false;
}

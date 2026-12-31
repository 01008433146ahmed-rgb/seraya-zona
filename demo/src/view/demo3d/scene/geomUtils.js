// ═══════════════════════════════════════════════════════════════════════
// CAD GEOMETRY UTILS — Strictly NO bare boxes!
// Provides beveled ExtrudeGeometry armor plates, LatheGeometry barrels /
// optics / mines / spools, TubeGeometry cables / rebar / handles,
// and InstancedMesh rivets / bolts / treads.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7cae110824f7';

/**
 * Create a chamfered/beveled extruded plate centered in X/Y/Z.
 */
export function makeBeveledPlate(w, h, depth, bevel = 0.015, material) {
  const hw = w * 0.5 - bevel;
  const hh = h * 0.5 - bevel;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.004, depth - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2
  });
  geo.center();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Create a beveled polygonal hull / armor block from 2D [x,y] points.
 */
export function makeBeveledPolygon(points2d, depth, bevel = 0.02, material) {
  const shape = new THREE.Shape();
  points2d.forEach(([x, y], idx) => {
    if (idx === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.005, depth - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2
  });
  geo.translate(0, 0, -(depth - bevel * 2) * 0.5);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Create a LatheGeometry from array of [radius, y] profile pairs.
 * Axis is +Y by default.
 */
export function makeLathe(profilePairs, segments = 28, material) {
  const pts = profilePairs.map(([r, y]) => new THREE.Vector2(Math.max(0.0005, r), y));
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Create a TubeGeometry along 3D control points (cables, hoses, handles, rebar, slings).
 */
export function makeTube(points3d, radius = 0.012, tubularSegments = 24, radialSegments = 8, material) {
  const curve = new THREE.CatmullRomCurve3(
    points3d.map((p) => (p instanceof THREE.Vector3 ? p : new THREE.Vector3(p[0], p[1], p[2])))
  );
  const geo = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Place hexagonal bolts or rivets via InstancedMesh along a list of { pos, rot?, scale? }.
 */
export function makeInstancedBolts(placements, radius = 0.014, height = 0.012, material) {
  const geo = new THREE.CylinderGeometry(radius, radius * 1.05, height, 6);
  const inst = new THREE.InstancedMesh(geo, material, placements.length);
  const dummy = new THREE.Object3D();
  placements.forEach((p, i) => {
    dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
    if (p.rot) dummy.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
    else dummy.rotation.set(0, 0, 0);
    const s = p.scale ?? 1;
    dummy.scale.set(s, s, s);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  });
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = true;
  inst.receiveShadow = true;
  return inst;
}

/**
 * Create a realistic optical scope / sight assembly with Lathe housing + coated opticsGlass lens.
 */
export function makeOpticalLensAssembly(radius, length, housingMat, glassMat) {
  const group = new THREE.Group();
  const housing = makeLathe(
    [
      [radius * 0.85, 0],
      [radius * 1.06, 0.015 * length],
      [radius * 1.08, 0.25 * length],
      [radius * 0.92, 0.35 * length],
      [radius * 0.92, 0.78 * length],
      [radius * 1.15, 0.86 * length],
      [radius * 1.15, length],
      [radius * 0.96, length],
      [radius * 0.96, length * 0.9]
    ],
    24,
    housingMat
  );
  housing.rotation.x = Math.PI * 0.5;
  group.add(housing);

  const lensGeo = new THREE.SphereGeometry(radius * 0.95, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.32);
  const lens = new THREE.Mesh(lensGeo, glassMat);
  lens.rotation.x = Math.PI * 0.5;
  lens.position.z = length * 0.84;
  group.add(lens);

  return group;
}

/**
 * Build a realistic sculpted sandbag geometry (pillow deformation with pinched ends).
 */
export function createSandbagGeometry() {
  const geo = new THREE.BoxGeometry(0.62, 0.19, 0.34, 14, 6, 8);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const nx = x / 0.31; // -1..1
    const ny = y / 0.095;
    const nz = z / 0.17;

    // Pillow bulge in center, pinched seams at X ends
    const bulge = Math.cos(nx * Math.PI * 0.42) * Math.cos(nz * Math.PI * 0.42);
    const pinchEnd = 1.0 - 0.52 * Math.pow(Math.abs(nx), 2.4);
    const sag = -0.018 * (nx * nx + nz * nz);
    const wrinkle = Math.sin(nx * 9.0 + nz * 4.0) * 0.008;

    y = y * (0.65 + 0.55 * bulge) * pinchEnd + sag + wrinkle;
    z = z * (0.78 + 0.28 * Math.cos(nx * Math.PI * 0.45));
    // Flatten bottom slightly so it sits heavy
    if (ny < -0.5) y = Math.max(y, -0.092);

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build an authentic 82mm fin-stabilized mortar bomb via LatheGeometry + beveled tail fins.
 */
export function makeMortarShell(materials, scale = 1.0) {
  const g = new THREE.Group();
  const body = makeLathe(
    [
      [0.002, 0.34], // fuse tip
      [0.016, 0.31], // fuse collar
      [0.022, 0.29],
      [0.036, 0.24],
      [0.041, 0.19], // max 82mm caliber
      [0.041, 0.15],
      [0.035, 0.10],
      [0.014, 0.06], // tail boom
      [0.012, 0.0]
    ],
    20,
    materials.warheadOlive
  );
  g.add(body);

  // Brass/steel nose fuze ring
  const fuze = makeLathe(
    [
      [0.001, 0.355],
      [0.014, 0.325],
      [0.017, 0.302],
      [0.015, 0.30]
    ],
    16,
    materials.brassShell
  );
  g.add(fuze);

  // Flush open-ended yellow explosive band
  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0418, 0.0418, 0.016, 20, 1, true),
    materials.hazardYellow
  );
  band.position.y = 0.185;
  g.add(band);

  // 8 stabilizer tail fins
  for (let i = 0; i < 8; i++) {
    const fin = makeBeveledPlate(0.028, 0.056, 0.004, 0.001, materials.gunmetal);
    const ang = (i / 8) * Math.PI * 2;
    fin.position.set(Math.cos(ang) * 0.024, 0.028, Math.sin(ang) * 0.024);
    fin.rotation.y = -ang;
    g.add(fin);
  }

  g.scale.setScalar(scale);
  return g;
}

/**
 * Helper to create a smooth cubic interpolation & clamping
 */
export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smooth01(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

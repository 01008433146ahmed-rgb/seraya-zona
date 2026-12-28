// ═══════════════════════════════════════════════════════════════════════
// DIORAMA «АЛЬТ. БАХМУТ» — High-Detail Destroyed Urban Quarter
// Foreground firing position (0,0,0), flanking ruined apartment blocks,
// shattered concrete + bent rebar, instanced bricks/sandbags/casings,
// drifting ground haze, and burnt target armored hull at z = -52m.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7e041e77d854';
import {
  makeBeveledPlate,
  makeBeveledPolygon,
  makeTube,
  createSandbagGeometry
} from './geomUtils.js?v=7e041e77d854';
import {
  getProceduralSmokeTexture,
  getContactShadowTexture,
  computeLitSmokeColor
} from './smokeSystem.js?v=7e041e77d854';

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a multi-story ruined Soviet panel/brick facade with real window openings,
 * broken roof line, interior depth, balconies, and exposed rebar.
 */
function buildRuinedBuilding(materials, opts) {
  const {
    width = 16,
    depth = 10,
    floors = 4,
    floorH = 3.1,
    material = materials.crackedConcrete,
    trimMat = materials.bakhmutBrick,
    seed = 1,
    breachCenter = false
  } = opts;

  const rand = seededRand(seed);
  const group = new THREE.Group();
  const totalH = floors * floorH;
  const wallT = 0.45;
  const bays = Math.max(3, Math.floor(width / 3.4));
  const bayW = width / bays;

  // Recessed interior shadow shell (strictly shorter than top floor so collapsed bays show open sky!)
  const coreH = Math.max(floorH * 1.5, (floors - 1.35) * floorH);
  const coreGeo = new THREE.BoxGeometry(width - 1.1, coreH, depth - 1.1);
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x1b1c1e,
    roughness: 0.98,
    metalness: 0.0
  });
  const core = new THREE.Mesh(coreGeo, coreMat);
  core.position.set(0, coreH * 0.5, 0);
  core.receiveShadow = true;
  group.add(core);

  // Track highest intact floor per bay so roofline rebar attaches cleanly to real concrete!
  const bayTopY = new Array(bays).fill(0);

  // Build front facade piers & spandrels around real window openings
  for (let f = 0; f < floors; f++) {
    const yBase = f * floorH;
    // Floor slab / spandrel band
    for (let b = 0; b < bays; b++) {
      const bx = -width * 0.5 + (b + 0.5) * bayW;
      // Skip collapsed upper corner or center breach
      const isCollapsed =
        (f === floors - 1 && (rand() < 0.42 || (breachCenter && Math.abs(b - bays / 2) < 1.2))) ||
        (f === floors - 2 && breachCenter && Math.abs(b - bays / 2) < 0.8);
      if (isCollapsed) continue;
      bayTopY[b] = yBase + floorH;

      // Spandrel below window
      const spandrel = makeBeveledPlate(bayW + 0.04, 1.05, wallT, 0.03, material);
      spandrel.position.set(bx, yBase + 0.52, depth * 0.5 - wallT * 0.5);
      group.add(spandrel);

      // Lintel above window
      const lintel = makeBeveledPlate(bayW + 0.04, 0.52, wallT, 0.03, material);
      lintel.position.set(bx, yBase + floorH - 0.26, depth * 0.5 - wallT * 0.5);
      group.add(lintel);

      // Left pier
      const pierW = bayW * 0.28;
      const pierL = makeBeveledPlate(pierW, floorH - 1.4, wallT, 0.03, material);
      pierL.position.set(bx - bayW * 0.5 + pierW * 0.5, yBase + 1.05 + (floorH - 1.57) * 0.5, depth * 0.5 - wallT * 0.5);
      group.add(pierL);

      // Right pier
      const pierR = makeBeveledPlate(pierW, floorH - 1.4, wallT, 0.03, material);
      pierR.position.set(bx + bayW * 0.5 - pierW * 0.5, yBase + 1.05 + (floorH - 1.57) * 0.5, depth * 0.5 - wallT * 0.5);
      group.add(pierR);

      // Broken charred window frame mullion inside opening
      if (rand() < 0.72) {
        const frameV = makeBeveledPlate(0.08, floorH - 1.6, 0.09, 0.01, materials.charredSteel);
        frameV.position.set(bx + (rand() - 0.5) * 0.22, yBase + 1.8, depth * 0.5 - wallT * 0.55);
        frameV.rotation.z = (rand() - 0.5) * 0.14;
        group.add(frameV);
      }

      // Rigid anchored concrete balcony assembly with side return walls (ZERO floating white rectangles!)
      if (f >= 1 && (b % 2 === 1) && rand() < 0.56) {
        const balcW = bayW * 0.74;
        const balcD = 0.92;
        const balcGroup = new THREE.Group();
        balcGroup.position.set(bx, yBase + 0.08, depth * 0.5 - 0.04);

        const balcSlab = makeBeveledPlate(balcW, 0.16, balcD, 0.02, materials.crackedConcrete);
        balcSlab.position.set(0, 0, balcD * 0.5);
        balcGroup.add(balcSlab);

        // Weathered dark-steel / brick parapet railing with side return walls anchored solidly into facade!
        const railMat = trimMat === materials.crackedConcrete ? materials.charredSteel : trimMat;
        const railFront = makeBeveledPlate(balcW, 0.72, 0.08, 0.015, railMat);
        railFront.position.set(0, 0.42, balcD - 0.04);
        balcGroup.add(railFront);

        for (const side of [-1, 1]) {
          const railSide = makeBeveledPlate(0.08, 0.72, balcD, 0.015, railMat);
          railSide.position.set(side * (balcW * 0.5 - 0.04), 0.42, balcD * 0.5);
          balcGroup.add(railSide);
        }

        if (rand() < 0.28) {
          balcGroup.rotation.x = 0.06 + rand() * 0.07;
          balcGroup.rotation.z = (rand() - 0.5) * 0.06;
        }
        group.add(balcGroup);
      }
    }
  }

  // Side walls (brick or concrete) with jagged top
  for (const side of [-1, 1]) {
    const sideH = totalH * (0.72 + rand() * 0.24);
    const sideWall = makeBeveledPlate(wallT, sideH, depth, 0.04, trimMat);
    sideWall.position.set(side * (width * 0.5 - wallT * 0.5), sideH * 0.5, 0);
    group.add(sideWall);
  }

  // Rear wall
  const rearWall = makeBeveledPlate(width, totalH * 0.85, wallT, 0.04, material);
  rearWall.position.set(0, totalH * 0.425, -depth * 0.5 + wallT * 0.5);
  group.add(rearWall);

  // Exposed bent rebar anchored directly to intact bay tops (zero floating rods!)
  for (let b = 0; b < bays; b++) {
    const topY = bayTopY[b];
    if (topY <= 0 || rand() > 0.65) continue;
    const bx = -width * 0.5 + (b + 0.5) * bayW + (rand() - 0.5) * bayW * 0.4;
    const rebar = makeTube(
      [
        [bx, topY - 0.15, depth * 0.5 - 0.2],
        [bx + (rand() - 0.5) * 0.35, topY + 0.32, depth * 0.5 - 0.05],
        [bx + (rand() - 0.5) * 0.85, topY + 0.62, depth * 0.5 + 0.28]
      ],
      0.022,
      8,
      5,
      materials.charredSteel
    );
    group.add(rebar);
  }

  // Rubble mound against building base
  const moundGeo = new THREE.ConeGeometry(width * 0.38, 1.35, 9);
  moundGeo.scale(1.5, 1.0, 0.55);
  const mound = new THREE.Mesh(moundGeo, materials.rubbleGround);
  mound.position.set((rand() - 0.5) * width * 0.3, 0.45, depth * 0.5 + 1.05);
  mound.receiveShadow = true;
  mound.castShadow = true;
  group.add(mound);

  return group;
}

/**
 * Build the burnt-out armored target wreck at z = -52m (distance 45-60m).
 * Includes hull, angled glacis, burnt roadwheels, blown turret lying nearby.
 */
function buildBurntTargetWreck(materials) {
  const group = new THREE.Group();

  // Charred tank hull (beveled polygon profile extruded along width)
  const hullPts = [
    [-3.1, 0.32],
    [-2.4, 1.08],
    [1.8, 1.12],
    [3.0, 0.78],
    [2.85, 0.30],
    [-2.85, 0.28]
  ];
  const hull = makeBeveledPolygon(hullPts, 2.95, 0.06, materials.charredSteel);
  hull.rotation.y = Math.PI * 0.5;
  group.add(hull);

  // Track sponsons & charred road wheels
  for (const side of [-1, 1]) {
    const skirt = makeBeveledPlate(0.18, 0.62, 5.8, 0.03, materials.charredSteel);
    skirt.position.set(side * 1.56, 0.64, 0.0);
    skirt.rotation.z = side * 0.08;
    group.add(skirt);

    for (let w = 0; w < 6; w++) {
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.38, 0.28, 14),
        materials.charredSteel
      );
      wheel.rotation.z = Math.PI * 0.5;
      wheel.position.set(side * 1.38, 0.38, -2.2 + w * 0.88);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      group.add(wheel);
    }
  }

  // Open burnt turret ring
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.92, 0.11, 10, 22),
    materials.charredSteel
  );
  ring.rotation.x = Math.PI * 0.5;
  ring.position.set(0, 1.15, -0.15);
  group.add(ring);

  // Blown-off turret resting tilted on the asphalt next to the hull!
  const turretGroup = new THREE.Group();
  const turretDome = new THREE.Mesh(
    new THREE.CylinderGeometry(0.88, 1.24, 0.62, 16),
    materials.charredSteel
  );
  turretDome.castShadow = true;
  turretDome.receiveShadow = true;
  turretGroup.add(turretDome);

  const deadBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.105, 4.4, 12),
    materials.charredSteel
  );
  deadBarrel.rotation.x = Math.PI * 0.5;
  deadBarrel.position.set(0, 0.02, 2.5);
  deadBarrel.castShadow = true;
  turretGroup.add(deadBarrel);

  turretGroup.position.set(2.45, 0.52, 1.35);
  turretGroup.rotation.set(0.32, -0.85, 0.42);
  group.add(turretGroup);

  // Subtle smoldering ember glow inside turret ring (low intensity, enhances target readability)
  const ember = new THREE.Mesh(
    new THREE.CircleGeometry(0.75, 16),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.55, 0.1), toneMapped: false })
  );
  ember.rotation.x = -Math.PI * 0.5;
  ember.position.set(0, 1.06, -0.15);
  group.add(ember);

  group.position.set(0, 0, -52);
  group.rotation.y = 0.34;
  return group;
}

/**
 * Build a wooden green military ammo crate with metal latches and lid lip.
 */
function buildAmmoCrate(materials, w = 0.88, h = 0.36, d = 0.42) {
  const g = new THREE.Group();
  const body = makeBeveledPlate(w, h, d, 0.014, materials.woodCrate);
  body.position.y = h * 0.5;
  g.add(body);

  const lid = makeBeveledPlate(w + 0.04, 0.055, d + 0.04, 0.01, materials.woodCrate);
  lid.position.y = h + 0.01;
  g.add(lid);

  // Side reinforcement cleats & steel latches
  for (const sx of [-1, 1]) {
    const cleat = makeBeveledPlate(0.06, h * 0.86, d + 0.03, 0.008, materials.woodCrate);
    cleat.position.set(sx * (w * 0.42), h * 0.5, 0);
    g.add(cleat);

    const latch = makeBeveledPlate(0.04, 0.08, 0.025, 0.005, materials.gunmetal);
    latch.position.set(sx * (w * 0.28), h * 0.82, d * 0.5 + 0.01);
    g.add(latch);
  }
  return g;
}

/**
 * Build a shattered concrete slab with bent rebar rods sticking out.
 */
function buildShatteredSlab(materials, seed = 1) {
  const rand = seededRand(seed);
  const g = new THREE.Group();
  const pts = [
    [-1.1, -0.65],
    [0.85, -0.78],
    [1.25, -0.12],
    [0.72, 0.62],
    [-0.45, 0.74],
    [-1.18, 0.25]
  ];
  const slab = makeBeveledPolygon(pts, 0.22, 0.028, materials.crackedConcrete);
  slab.rotation.x = Math.PI * 0.5;
  g.add(slab);

  // Bent steel rebar sticking out of broken edge
  for (let i = 0; i < 4; i++) {
    const a = rand() * Math.PI * 2;
    const x0 = Math.cos(a) * 0.72;
    const z0 = Math.sin(a) * 0.45;
    const rebar = makeTube(
      [
        [x0, 0.0, z0],
        [x0 + Math.cos(a) * 0.45, 0.08 + rand() * 0.16, z0 + Math.sin(a) * 0.45],
        [x0 + Math.cos(a + 0.45) * 0.88, 0.26 + rand() * 0.25, z0 + Math.sin(a + 0.45) * 0.88]
      ],
      0.014,
      10,
      6,
      materials.charredSteel
    );
    g.add(rebar);
  }
  return g;
}

export function createDiorama(materials) {
  const root = new THREE.Group();
  root.name = 'Diorama_Alt_Bakhmut';
  const rand = seededRand(20261129);

  // ── 1. Sculpted urban terrain ground (clean flat central road corridor + side rubble mounds) ──
  const groundGeo = new THREE.PlaneGeometry(160, 180, 96, 96);
  groundGeo.rotateX(-Math.PI * 0.5);
  const gPos = groundGeo.attributes.position;
  for (let i = 0; i < gPos.count; i++) {
    const x = gPos.getX(i);
    const z = gPos.getZ(i);
    // Keep hero pad (radius < 6m), target pad (z=-52), and central road corridor (|x| < 5.6) cleanly recessed below asphalt!
    const distHero = Math.hypot(x, z);
    const distTarget = Math.hypot(x, z + 52);
    const roadMask = Math.min(1, Math.max(0, (Math.abs(x) - 5.2) / 3.2));
    const flatMask =
      Math.min(1, Math.max(0, (distHero - 6.0) / 4.2)) *
      Math.min(1, Math.max(0, (distTarget - 5.5) / 4.0));
    const curbLift = Math.max(0, (Math.abs(x) - 6.8) * 0.11);
    const wave = Math.sin(x * 0.22) * Math.cos(z * 0.19) * 0.24 + Math.sin(x * 0.65 + z * 0.5) * 0.07;
    const c1 = Math.max(0, 1 - Math.hypot(x + 6.5, z + 24) / 3.6);
    const c2 = Math.max(0, 1 - Math.hypot(x - 6.8, z + 36) / 4.0);
    const craterY = -(c1 * c1 * 0.6 + c2 * c2 * 0.65);
    const y = -0.055 + (wave + curbLift + craterY + 0.06) * flatMask * roadMask;
    gPos.setY(i, y);
  }
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeo, materials.rubbleGround);
  ground.position.z = -38;
  ground.receiveShadow = true;
  root.add(ground);

  // Cleanly raised cracked concrete/asphalt avenue + flanking stone curbs (tiled properly along 126m!)
  const roadMat = materials.crackedConcrete.clone();
  roadMat.map = materials.crackedConcrete.map.clone();
  roadMat.roughnessMap = materials.crackedConcrete.roughnessMap.clone();
  roadMat.bumpMap = materials.crackedConcrete.bumpMap.clone();
  [roadMat.map, roadMat.roughnessMap, roadMat.bumpMap].forEach((t) => {
    t.repeat.set(3, 36);
    t.needsUpdate = true;
  });
  roadMat.color = new THREE.Color(0x7c7a75);
  roadMat.envMapIntensity = 1.18;
  const roadMesh = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.08, 126), roadMat);
  roadMesh.position.set(0, -0.038, -46);
  roadMesh.receiveShadow = true;
  root.add(roadMesh);

  for (const sx of [-1, 1]) {
    const curb = makeBeveledPlate(0.36, 0.18, 118, 0.025, materials.crackedConcrete);
    curb.position.set(sx * 5.25, 0.05, -46);
    root.add(curb);
  }

  // Splintered winter trees / shattered trunks along sidewalks (iconic Bakhmut silhouette)
  const treeSpots = [
    [-8.4, -10.5, 4.8],
    [8.2, -14.2, 5.4],
    [-8.8, -28.0, 4.3],
    [8.6, -33.5, 5.1],
    [-8.0, -47.0, 4.6]
  ];
  treeSpots.forEach(([tx, tz, th], idx) => {
    const trunk = makeTube(
      [
        [tx, 0, tz],
        [tx + (idx % 2 ? 0.18 : -0.16), th * 0.45, tz + 0.1],
        [tx + (idx % 2 ? -0.12 : 0.22), th * 0.85, tz - 0.12],
        [tx + (idx % 2 ? -0.35 : 0.4), th, tz]
      ],
      0.16,
      10,
      7,
      materials.charredSteel
    );
    root.add(trunk);
    // 2 broken jagged branches
    for (let br = 0; br < 2; br++) {
      const dir = br === 0 ? 1 : -1;
      const by = th * (0.55 + br * 0.22);
      const branch = makeTube(
        [
          [tx, by, tz],
          [tx + dir * 0.9, by + 0.55, tz + (br ? 0.4 : -0.35)],
          [tx + dir * 1.65, by + 0.78, tz + (br ? 0.6 : -0.5)]
        ],
        0.055,
        8,
        5,
        materials.charredSteel
      );
      root.add(branch);
    }
  });

  // Concertina barbed wire coil near left-front flank
  const coilPts = [];
  for (let i = 0; i <= 48; i++) {
    const t = i / 48;
    const ang = t * Math.PI * 10;
    coilPts.push([-4.2 + t * 3.1, 0.34 + Math.sin(ang) * 0.30, -4.4 + Math.cos(ang) * 0.32]);
  }
  const concertina = makeTube(coilPts, 0.011, 80, 5, materials.charredSteel);
  root.add(concertina);

  // Optional flooded canal basin for USV unit (toggled via setPositionPreset('naval'))
  const canalGroup = new THREE.Group();
  const waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(16, 76), materials.waterSurface);
  waterMesh.rotation.x = -Math.PI * 0.5;
  waterMesh.position.set(0, 0.03, -26);
  waterMesh.receiveShadow = true;
  canalGroup.add(waterMesh);
  for (const sx of [-1, 1]) {
    const embankment = makeBeveledPlate(1.2, 0.65, 76, 0.06, materials.crackedConcrete);
    embankment.position.set(sx * 8.4, 0.22, -26);
    canalGroup.add(embankment);
  }
  canalGroup.visible = false;
  root.add(canalGroup);

  // ── 2. Foreground Firing Position (Sandbag parapet, shattered slabs, crates, casings) ──
  const sandbagGeo = createSandbagGeometry();
  const sandbagsGroup = new THREE.Group();
  sandbagsGroup.name = 'FiringPositionSandbags';
  sandbagsGroup.visible = false;
  root.add(sandbagsGroup);

  // 2A. Flanking revetment sandbag walls (visible only when firing unit is entrenched)
  const flankBagTransforms = [];
  const addBagArc = (cx, cz, radius, startAng, endAng, layers, list) => {
    for (let layer = 0; layer < layers; layer++) {
      const count = Math.max(3, Math.round((Math.abs(endAng - startAng) * radius) / 0.56));
      for (let i = 0; i <= count; i++) {
        const frac = (i + (layer % 2) * 0.45) / (count + 0.5);
        const ang = startAng + (endAng - startAng) * Math.min(1, frac);
        const r = radius + (rand() - 0.5) * 0.05;
        const bx = cx + Math.cos(ang) * r;
        const bz = cz + Math.sin(ang) * r;
        const by = 0.085 + layer * 0.155 + (rand() - 0.5) * 0.012;
        list.push({
          pos: [bx, by, bz],
          rot: [(rand() - 0.5) * 0.08, -ang + Math.PI * 0.5 + (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.07],
          scale: [0.94 + rand() * 0.16, 0.92 + rand() * 0.18, 0.94 + rand() * 0.14]
        });
      }
    }
  };

  // Left & right flanking berms (clear of central 7m vehicle pad!)
  addBagArc(-4.6, -2.0, 2.2, -Math.PI * 0.85, -Math.PI * 0.12, 4, flankBagTransforms);
  addBagArc(4.6, -2.0, 2.2, -Math.PI * 0.88, -Math.PI * 0.15, 4, flankBagTransforms);
  // Secondary low sandbag stack near front-left / front-right
  addBagArc(-5.8, 1.5, 1.8, -Math.PI * 0.4, Math.PI * 0.45, 3, flankBagTransforms);
  addBagArc(5.8, 1.5, 1.8, Math.PI * 0.55, Math.PI * 1.4, 3, flankBagTransforms);

  const flankBags = new THREE.InstancedMesh(sandbagGeo, materials.sandbagBurlap, flankBagTransforms.length);
  flankBags.castShadow = true;
  flankBags.receiveShadow = true;
  const dummy = new THREE.Object3D();
  flankBagTransforms.forEach((b, idx) => {
    dummy.position.set(...b.pos);
    dummy.rotation.set(...b.rot);
    dummy.scale.set(...b.scale);
    dummy.updateMatrix();
    flankBags.setMatrixAt(idx, dummy.matrix);
  });
  flankBags.instanceMatrix.needsUpdate = true;
  sandbagsGroup.add(flankBags);

  // Shared dark soft contact-shadow decal helper (grounds barriers, slabs, crates, parapets firmly on road!)
  const contactTex = getContactShadowTexture(128);
  const decalGeo = new THREE.PlaneGeometry(1, 1);
  function addContactDecal(parent, x, z, w, d, rotY = 0, opacity = 0.68) {
    const mat = new THREE.MeshBasicMaterial({
      map: contactTex,
      color: 0x0b0c0e,
      transparent: true,
      opacity,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1
    });
    const m = new THREE.Mesh(decalGeo, mat);
    m.rotation.order = 'YXZ';
    m.rotation.set(-Math.PI * 0.5, rotY, 0);
    m.position.set(x, 0.012, z);
    m.scale.set(w, d, 1);
    m.renderOrder = 2;
    parent.add(m);
    return m;
  }

  // Grounded contact AO decals under hero firing pad (toggled per unit preset so tanks/tripods/mortars press into asphalt!)
  const vehicleAoDecal = addContactDecal(root, 0, -0.1, 4.4, 7.4, 0, 0.72);
  vehicleAoDecal.visible = false;
  const infantryAoDecal = addContactDecal(root, 0, 0.12, 2.3, 2.2, 0, 0.42);
  infantryAoDecal.visible = true;

  // Contact shadow decals beneath flanking sandbag berms
  addContactDecal(sandbagsGroup, -4.6, -2.0, 5.4, 3.8, 0.18, 0.68);
  addContactDecal(sandbagsGroup, 4.6, -2.0, 5.4, 3.8, -0.18, 0.68);
  addContactDecal(sandbagsGroup, -5.8, 1.5, 4.0, 4.2, 0.0, 0.62);
  addContactDecal(sandbagsGroup, 5.8, 1.5, 4.0, 4.2, 0.0, 0.62);

  // 2B. Close infantry/mortar/ATGM sandbag parapet (z = -2.35, organic irregular stack, toggled off for large vehicles!)
  const infantryParapetGroup = new THREE.Group();
  const frontBagTransforms = [];
  addBagArc(0, -0.35, 2.32, -Math.PI * 0.82, -Math.PI * 0.18, 4, frontBagTransforms);
  // Extra 5th-layer uneven firing embrasure shoulders on left & right
  addBagArc(0, -0.35, 2.32, -Math.PI * 0.80, -Math.PI * 0.56, 1, frontBagTransforms);
  addBagArc(0, -0.35, 2.32, -Math.PI * 0.44, -Math.PI * 0.20, 1, frontBagTransforms);
  const topStart = frontBagTransforms.length - 10;
  for (let i = Math.max(0, topStart); i < frontBagTransforms.length; i++) {
    if (frontBagTransforms[i].pos[1] < 0.2) frontBagTransforms[i].pos[1] = 0.085 + 4 * 0.155 + (rand() - 0.5) * 0.025;
  }
  // Add organic combat-stacked sag, twist & settling variation to every sandbag
  for (let i = 0; i < frontBagTransforms.length; i++) {
    frontBagTransforms[i].rot[0] += (rand() - 0.5) * 0.14;
    frontBagTransforms[i].rot[2] += (rand() - 0.5) * 0.14;
    frontBagTransforms[i].scale[0] *= 0.92 + rand() * 0.18;
    frontBagTransforms[i].scale[1] *= 0.88 + rand() * 0.24;
  }

  const frontBags = new THREE.InstancedMesh(sandbagGeo, materials.sandbagBurlap, frontBagTransforms.length);
  frontBags.castShadow = true;
  frontBags.receiveShadow = true;
  frontBagTransforms.forEach((b, idx) => {
    dummy.position.set(...b.pos);
    dummy.rotation.set(...b.rot);
    dummy.scale.set(...b.scale);
    dummy.updateMatrix();
    frontBags.setMatrixAt(idx, dummy.matrix);
  });
  frontBags.instanceMatrix.needsUpdate = true;
  infantryParapetGroup.add(frontBags);
  // Contact shadow decals hugging the curved sandbag parapet base
  addContactDecal(infantryParapetGroup, 0.0, -2.42, 3.6, 1.35, 0.0, 0.72);
  addContactDecal(infantryParapetGroup, -1.65, -1.72, 1.75, 1.25, 0.72, 0.68);
  addContactDecal(infantryParapetGroup, 1.65, -1.72, 1.75, 1.25, -0.72, 0.68);
  sandbagsGroup.add(infantryParapetGroup);

  // 2C. Shattered concrete slabs with bent rebar around the firing position & mid-street
  const slabPlacements = [
    { pos: [-4.4, 0.28, -4.6], rot: [0.22, 0.55, -0.18], scale: 1.15 },
    { pos: [4.6, 0.34, -5.2], rot: [-0.28, -0.7, 0.24], scale: 1.25 },
    { pos: [-6.2, 0.18, -1.2], rot: [0.12, 1.2, 0.08], scale: 0.95 },
    { pos: [6.4, 0.24, -0.6], rot: [-0.16, 2.1, -0.12], scale: 1.05 },
    { pos: [-3.8, 0.18, -14.5], rot: [0.18, 0.4, 0.22], scale: 1.4 },
    { pos: [4.2, 0.22, -19.0], rot: [-0.24, -1.1, 0.14], scale: 1.5 },
    { pos: [-4.8, 0.26, -32.0], rot: [0.25, 0.85, -0.18], scale: 1.6 }
  ];
  slabPlacements.forEach((sp, i) => {
    const slab = buildShatteredSlab(materials, 500 + i * 19);
    slab.position.set(...sp.pos);
    slab.rotation.set(...sp.rot);
    slab.scale.setScalar(sp.scale);
    root.add(slab);
    addContactDecal(root, sp.pos[0], sp.pos[2], 2.8 * sp.scale, 1.9 * sp.scale, sp.rot[1], 0.68);
  });

  // 2D. Wooden ammo crates near the position
  const crateSpots = [
    { pos: [-3.5, 0, -0.5], rotY: 0.35 },
    { pos: [-3.35, 0.36, -0.45], rotY: 0.18 },
    { pos: [3.65, 0, -1.35], rotY: -0.52 },
    { pos: [4.2, 0, -0.45], rotY: 1.15 }
  ];
  crateSpots.forEach((cs) => {
    const crate = buildAmmoCrate(materials);
    crate.position.set(...cs.pos);
    crate.rotation.y = cs.rotY;
    root.add(crate);
    if (cs.pos[1] < 0.05) {
      addContactDecal(root, cs.pos[0], cs.pos[2], 1.25, 0.78, cs.rotY, 0.74);
    }
  });

  // 2E. Instanced shattered bricks (460 scattered around foreground & street edges)
  const brickGeo = new THREE.BoxGeometry(0.24, 0.075, 0.12);
  const brickCount = 460;
  const bricks = new THREE.InstancedMesh(brickGeo, materials.bakhmutBrick, brickCount);
  bricks.castShadow = true;
  bricks.receiveShadow = true;
  for (let i = 0; i < brickCount; i++) {
    let bx, bz;
    if (i < 220) {
      // Foreground ring around firing position (outside inner 1.8m radius)
      const ang = rand() * Math.PI * 2;
      const dist = 2.0 + rand() * 9.5;
      bx = Math.cos(ang) * dist;
      bz = Math.sin(ang) * dist - 2.0;
    } else {
      // Along street curbs & building rubble edges
      const side = rand() < 0.5 ? -1 : 1;
      bx = side * (3.2 + rand() * 8.5);
      bz = -6 - rand() * 58;
    }
    dummy.position.set(bx, 0.03 + rand() * 0.06, bz);
    dummy.rotation.set(rand() * 0.6, rand() * Math.PI * 2, rand() * 0.6);
    const sc = 0.55 + rand() * 0.85;
    dummy.scale.set(sc, sc * (0.7 + rand() * 0.5), sc);
    dummy.updateMatrix();
    bricks.setMatrixAt(i, dummy.matrix);
  }
  bricks.instanceMatrix.needsUpdate = true;
  root.add(bricks);

  // 2F. Instanced spent brass shell casings near the firing position
  const casingGeo = new THREE.CylinderGeometry(0.007, 0.008, 0.055, 8);
  const casingCount = 140;
  const casings = new THREE.InstancedMesh(casingGeo, materials.brassShell, casingCount);
  for (let i = 0; i < casingCount; i++) {
    const ang = rand() * Math.PI * 2;
    const r = 0.75 + rand() * 3.1;
    dummy.position.set(Math.cos(ang) * r, 0.012, Math.sin(ang) * r - 0.5);
    dummy.rotation.set(Math.PI * 0.5, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
    const sc = 0.85 + rand() * 0.65;
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    casings.setMatrixAt(i, dummy.matrix);
  }
  casings.instanceMatrix.needsUpdate = true;
  root.add(casings);

  // Concrete Jersey roadblocks down the avenue (midground depth anchors)
  const jerseyPts = [
    [-0.32, 0],
    [0.32, 0],
    [0.24, 0.25],
    [0.10, 0.85],
    [-0.10, 0.85],
    [-0.24, 0.25]
  ];
  const barrierSpots = [
    { pos: [-3.4, 0, -12.5], rotY: 0.28 },
    { pos: [3.8, 0, -16.8], rotY: -0.45 },
    { pos: [-2.8, 0, -29.5], rotY: 0.62 },
    { pos: [3.5, 0, -40.5], rotY: -0.22 }
  ];
  barrierSpots.forEach((bs) => {
    const jb = makeBeveledPolygon(jerseyPts, 2.2, 0.035, materials.crackedConcrete);
    jb.position.set(...bs.pos);
    jb.rotation.y = bs.rotY;
    root.add(jb);
    addContactDecal(root, bs.pos[0], bs.pos[2], 1.25, 2.75, bs.rotY, 0.78);
  });

  // Bent burnt streetlamp poles lining the urban canyon
  for (let i = 0; i < 6; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const pz = -9 - i * 11;
    const px = side * 6.8;
    const lean = (rand() - 0.35) * 0.35 * side;
    const pole = makeTube(
      [
        [px, 0, pz],
        [px - side * 0.25 + lean, 3.6, pz],
        [px - side * 1.45 + lean * 1.5, 6.2, pz],
        [px - side * 2.55 + lean * 1.8, 6.0, pz]
      ],
      0.075,
      14,
      8,
      materials.charredSteel
    );
    root.add(pole);
  }

  // ── 3. Midground & Background Ruined Bakhmut Quarter ──
  const buildings = [
    // Left flank of street
    { pos: [-16.5, 0, -15], rotY: Math.PI * 0.5, width: 17, depth: 10, floors: 4, mat: materials.bakhmutBrick, trim: materials.crackedConcrete, breach: true, seed: 11 },
    { pos: [-17.5, 0, -36], rotY: Math.PI * 0.5 - 0.05, width: 19, depth: 11, floors: 5, mat: materials.crackedConcrete, trim: materials.bakhmutBrick, breach: false, seed: 22 },
    { pos: [-16.0, 0, -58], rotY: Math.PI * 0.5 + 0.06, width: 18, depth: 10, floors: 4, mat: materials.bakhmutBrick, trim: materials.crackedConcrete, breach: true, seed: 33 },
    // Right flank of street
    { pos: [16.5, 0, -18], rotY: -Math.PI * 0.5, width: 18, depth: 10, floors: 5, mat: materials.crackedConcrete, trim: materials.bakhmutBrick, breach: true, seed: 44 },
    { pos: [17.2, 0, -40], rotY: -Math.PI * 0.5 + 0.04, width: 17, depth: 11, floors: 4, mat: materials.bakhmutBrick, trim: materials.crackedConcrete, breach: false, seed: 55 },
    { pos: [16.4, 0, -61], rotY: -Math.PI * 0.5 - 0.05, width: 18, depth: 10, floors: 5, mat: materials.crackedConcrete, trim: materials.bakhmutBrick, breach: true, seed: 66 },
    // Rear backdrop closing the urban horizon behind target (z = -80..-96)
    { pos: [-11.5, 0, -82], rotY: 0.14, width: 25, depth: 10, floors: 5, mat: materials.crackedConcrete, trim: materials.bakhmutBrick, breach: true, seed: 77 },
    { pos: [12.5, 0, -86], rotY: -0.18, width: 25, depth: 10, floors: 6, mat: materials.bakhmutBrick, trim: materials.crackedConcrete, breach: true, seed: 88 },
    // Rear flank walls behind camera (for Orbit 360 views!)
    { pos: [-17, 0, 14], rotY: Math.PI * 0.5, width: 16, depth: 9, floors: 3, mat: materials.bakhmutBrick, trim: materials.crackedConcrete, breach: true, seed: 99 },
    { pos: [17, 0, 15], rotY: -Math.PI * 0.5, width: 16, depth: 9, floors: 3, mat: materials.crackedConcrete, trim: materials.bakhmutBrick, breach: true, seed: 105 }
  ];

  buildings.forEach((b) => {
    const bldg = buildRuinedBuilding(materials, {
      width: b.width,
      depth: b.depth,
      floors: b.floors,
      material: b.mat,
      trimMat: b.trim,
      breachCenter: b.breach,
      seed: b.seed
    });
    bldg.position.set(...b.pos);
    bldg.rotation.y = b.rotY;
    root.add(bldg);
  });

  // ── 4. Burnt Armored Target Wreck at z = -52m + Heavy Contact AO ──
  const targetWreck = buildBurntTargetWreck(materials);
  root.add(targetWreck);
  addContactDecal(root, 0, -52.0, 4.6, 7.6, 0.34, 0.84);
  addContactDecal(root, 2.45, -50.65, 2.8, 2.8, -0.5, 0.74);

  // ── 4B. Reflective Rain Puddles on Wet Cracked Asphalt (Soft Feathered Edges + Bright Sky Sheen!) ──
  // Reuses existing contactTex as soft radial feathered alphaMap (0 new textures, 0 hard circle outlines!)
  const puddleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#6b7b8a'),
    metalness: 0.86,
    roughness: 0.05,
    envMapIntensity: 2.15,
    alphaMap: contactTex,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2
  });
  const puddleGeo = new THREE.PlaneGeometry(1, 1);
  puddleGeo.rotateX(-Math.PI * 0.5);
  const puddleSpots = [
    { x: -1.65, z: -7.8, sx: 3.4, sz: 5.2, ry: 0.22 },
    { x: 2.05, z: -13.6, sx: 2.9, sz: 4.5, ry: -0.35 },
    { x: -0.95, z: -21.2, sx: 3.8, sz: 5.8, ry: 0.14 },
    { x: 1.75, z: -28.8, sx: 3.2, sz: 4.8, ry: -0.24 },
    { x: -1.85, z: -37.5, sx: 3.6, sz: 5.4, ry: 0.32 },
    { x: 0.95, z: -45.2, sx: 3.0, sz: 4.4, ry: -0.15 }
  ];
  puddleSpots.forEach((ps) => {
    const p = new THREE.Mesh(puddleGeo, puddleMat);
    p.position.set(ps.x, 0.009, ps.z);
    p.rotation.y = ps.ry;
    p.scale.set(ps.sx, 1, ps.sz);
    p.receiveShadow = true;
    p.renderOrder = 3;
    root.add(p);
  });

  // ── 4C. Jagged Artillery Shell Craters & Midground Charred Vehicle Hulks (Flanks ONLY, central corridor clear!) ──
  const craterRimGeo = new THREE.TorusGeometry(1.55, 0.28, 6, 16);
  craterRimGeo.rotateX(Math.PI * 0.5);
  const cPos = craterRimGeo.attributes.position;
  for (let i = 0; i < cPos.count; i++) {
    const vx = cPos.getX(i);
    const vy = cPos.getY(i);
    const vz = cPos.getZ(i);
    const ang = Math.atan2(vz, vx);
    const jag = 1.0 + Math.sin(ang * 3.0 + 0.7) * 0.18 + Math.cos(ang * 5.0 - 0.4) * 0.12;
    cPos.setXYZ(i, vx * jag, vy * (0.45 + 0.35 * Math.abs(Math.sin(ang * 4.0))), vz * jag);
  }
  craterRimGeo.computeVertexNormals();
  const craterSpots = [
    { x: -4.45, z: -22.8, sc: 0.88 },
    { x: 4.55, z: -34.2, sc: 0.96 }
  ];
  craterSpots.forEach((cs) => {
    const rim = new THREE.Mesh(craterRimGeo, materials.rubbleGround);
    rim.position.set(cs.x, 0.03, cs.z);
    rim.scale.set(cs.sc, 0.75 * cs.sc, cs.sc * 1.15);
    rim.receiveShadow = true;
    rim.castShadow = true;
    root.add(rim);
    addContactDecal(root, cs.x, cs.z, 3.0 * cs.sc, 3.0 * cs.sc, 0, 0.78);
  });

  // Two burnt-out charred vehicle frames tucked cleanly against the midground curbs (|x| >= 6.4m!)
  const hulkBodyProto = makeBeveledPlate(1.95, 0.88, 4.35, 0.06, materials.charredSteel);
  const hulkCabProto = makeBeveledPlate(1.78, 0.62, 1.85, 0.05, materials.charredSteel);
  const hulkSpots = [
    { x: -6.85, z: -25.5, ry: 0.42 },
    { x: 6.95, z: -38.8, ry: -0.58 }
  ];
  hulkSpots.forEach((hs) => {
    const hg = new THREE.Group();
    const hb = new THREE.Mesh(hulkBodyProto.geometry, materials.charredSteel);
    hb.position.y = 0.52;
    hb.castShadow = true;
    hb.receiveShadow = true;
    hg.add(hb);
    const hc = new THREE.Mesh(hulkCabProto.geometry, materials.charredSteel);
    hc.position.set(0, 1.14, 0.25);
    hc.rotation.z = 0.08;
    hc.castShadow = true;
    hg.add(hc);
    hg.position.set(hs.x, 0, hs.z);
    hg.rotation.y = hs.ry;
    root.add(hg);
    addContactDecal(root, hs.x, hs.z, 2.7, 5.0, hs.ry, 0.78);
  });

  // ── 4D. Multi-Layered Outer Urban Quarter Skyline (Eliminates Empty Horizon in Aerial/Orbital Views!) ──
  // Instanced ruined apartment silhouettes + industrial smokestack surrounding the central avenue!
  const outerBlockGeo = new THREE.BoxGeometry(1, 1, 1);
  const outerBlocks = [
    // Left outer district (x = -36..-48)
    [-36, 6.8, -14, 15, 13.6, 12],
    [-38, 8.2, -34, 16, 16.4, 13],
    [-35, 6.2, -56, 15, 12.4, 12],
    [-39, 7.6, -78, 17, 15.2, 14],
    // Right outer district (x = +36..+48)
    [36, 7.4, -16, 16, 14.8, 12],
    [39, 6.0, -38, 15, 12.0, 13],
    [37, 8.6, -60, 16, 17.2, 13],
    [38, 7.0, -82, 17, 14.0, 14],
    // Deep horizon city skyline beyond z = -98
    [-28, 9.2, -104, 22, 18.4, 14],
    [0, 10.4, -108, 24, 20.8, 14],
    [28, 8.8, -102, 22, 17.6, 14],
    // Rear city blocks behind launch zone (visible from high satellite & aerial angles)
    [-34, 6.4, 10, 14, 12.8, 12],
    [34, 6.8, 12, 14, 13.6, 12]
  ];
  const outerInst = new THREE.InstancedMesh(outerBlockGeo, materials.crackedConcrete, outerBlocks.length);
  outerInst.receiveShadow = true;
  outerBlocks.forEach(([bx, by, bz, sx, sy, sz], i) => {
    dummy.position.set(bx, by, bz);
    dummy.rotation.set(0, ((i % 3) - 1) * 0.08, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    outerInst.setMatrixAt(i, dummy.matrix);
  });
  outerInst.instanceMatrix.needsUpdate = true;
  root.add(outerInst);

  // Shattered Soviet industrial smokestack rising on the distant left-rear skyline
  const smokestack = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 2.05, 29.0, 14),
    materials.bakhmutBrick
  );
  smokestack.position.set(-28.5, 14.5, -94.0);
  root.add(smokestack);

  // ── 5. Pooled Soft Volumetric Smoke Plumes & Low Drifting Mist (zero-alloc update!) ──
  // Uses procedural fBM + radial falloff texture (zero square edges, depthWrite: false, key-light tinted)
  const smokeTex = getProceduralSmokeTexture(256);
  const keyLightCol = new THREE.Color(0xffe0be);
  const hemiSkyCol = new THREE.Color(0x8899ad);
  const hemiGndCol = new THREE.Color(0x1c1a18);

  const hazeSprites = [];

  // 5A. Three wind-sheared smoldering smoke plumes (dense dark base -> smoky charcoal trail, zero milky steam!)
  const plumeSources = [
    {
      x: 0.0, y: 1.25, z: -52.0, count: 16,
      baseHex: 0x161514, topHex: 0x3b3937,
      maxH: 15.0, windX: 12.8, windZ: -3.4,
      baseSc: 1.9, growSc: 11.4, peakOp: 0.82, rate: 0.11, sunExp: 0.34
    },
    {
      x: -6.2, y: 0.88, z: -17.5, count: 11,
      baseHex: 0x2c2b29, topHex: 0x4d4b48,
      maxH: 11.2, windX: 8.8, windZ: -2.2,
      baseSc: 1.5, growSc: 6.8, peakOp: 0.48, rate: 0.13, sunExp: 0.40
    },
    {
      x: 5.6, y: 0.82, z: -29.5, count: 11,
      baseHex: 0x383633, topHex: 0x575551,
      maxH: 12.4, windX: 9.6, windZ: -2.5,
      baseSc: 1.7, growSc: 7.4, peakOp: 0.44, rate: 0.12, sunExp: 0.42
    }
  ];

  const _baseSmokeCol = new THREE.Color();
  const _topSmokeCol = new THREE.Color();

  plumeSources.forEach((src, sIdx) => {
    for (let i = 0; i < src.count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: src.baseHex,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        rotation: rand() * Math.PI * 2
      });
      const sp = new THREE.Sprite(mat);
      sp.renderOrder = 11;
      sp.userData = {
        kind: 'plume',
        srcX: src.x,
        srcY: src.y,
        srcZ: src.z,
        baseHex: src.baseHex,
        topHex: src.topHex,
        baseColLit: new THREE.Color(src.baseHex),
        topColLit: new THREE.Color(src.topHex),
        sunExp: src.sunExp,
        maxH: src.maxH,
        windX: src.windX,
        windZ: src.windZ,
        baseSc: src.baseSc,
        growSc: src.growSc,
        peakOp: src.peakOp,
        rate: src.rate,
        offset: i / src.count + sIdx * 0.17,
        rotBase: rand() * Math.PI * 2,
        rotSpeed: (rand() < 0.5 ? -1 : 1) * (0.18 + rand() * 0.28),
        swayPhase: rand() * Math.PI * 2,
        swayAmp: 0.45 + rand() * 0.72
      };
      root.add(sp);
      hazeSprites.push(sp);
    }
  });

  // 5B. Layered distant horizon haze (pushed strictly to midground/horizon z=-32..-78 so foreground stays razor sharp!)
  for (let i = 0; i < 8; i++) {
    const mat = new THREE.SpriteMaterial({
      map: smokeTex,
      color: 0x454a50,
      transparent: true,
      opacity: 0.042 + rand() * 0.026,
      depthWrite: false,
      rotation: rand() * Math.PI * 2
    });
    const sp = new THREE.Sprite(mat);
    sp.renderOrder = 10;
    const baseX = (rand() - 0.5) * 20;
    const baseZ = -32 - i * 6.5;
    const sc = 8.4 + rand() * 5.8;
    sp.scale.set(sc * 1.75, sc * 0.48, 1);
    sp.position.set(baseX, 1.55 + rand() * 1.35, baseZ);
    sp.userData = {
      kind: 'mist',
      baseHex: 0x454a50,
      sunExp: 0.34,
      baseX,
      baseY: sp.position.y,
      phase: rand() * Math.PI * 2,
      speed: 0.22 + rand() * 0.22,
      rotBase: rand() * Math.PI * 2,
      rotSpeed: (rand() < 0.5 ? -1 : 1) * 0.06
    };
    root.add(sp);
    hazeSprites.push(sp);
  }

  function syncLighting(keyColor, _keyIntensity, skyColor, groundColor) {
    keyLightCol.copy(keyColor);
    hemiSkyCol.copy(skyColor);
    hemiGndCol.copy(groundColor);
    for (let i = 0; i < hazeSprites.length; i++) {
      const sp = hazeSprites[i];
      const ud = sp.userData;
      if (ud.kind === 'plume') {
        computeLitSmokeColor(ud.baseColLit, ud.baseHex, keyLightCol, hemiSkyCol, hemiGndCol, ud.sunExp * 0.78);
        computeLitSmokeColor(ud.topColLit, ud.topHex, keyLightCol, hemiSkyCol, hemiGndCol, ud.sunExp);
      } else {
        computeLitSmokeColor(sp.material.color, ud.baseHex, keyLightCol, hemiSkyCol, hemiGndCol, ud.sunExp);
      }
    }
  }
  syncLighting(keyLightCol, 3.05, hemiSkyCol, hemiGndCol);

  function update(timeSec) {
    for (let i = 0; i < hazeSprites.length; i++) {
      const sp = hazeSprites[i];
      const ud = sp.userData;
      if (ud.kind === 'mist') {
        sp.position.x = ud.baseX + Math.sin(timeSec * ud.speed + ud.phase) * 1.9;
        sp.position.y = ud.baseY + Math.cos(timeSec * ud.speed * 0.7 + ud.phase) * 0.22;
        sp.material.rotation = ud.rotBase + timeSec * ud.rotSpeed;
      } else if (ud.kind === 'plume') {
        const cycle = (timeSec * ud.rate + ud.offset) % 1.0;
        // Buoyant rise slows down at top while horizontal wind shear bends plume smoothly diagonally!
        const rise = Math.pow(cycle, 0.78);
        const windFactor = Math.pow(cycle, 1.42);
        const sway = Math.sin(timeSec * 0.9 + ud.swayPhase + cycle * 4.5) * ud.swayAmp * (0.25 + cycle * 1.25);

        sp.position.set(
          ud.srcX + windFactor * ud.windX + sway,
          ud.srcY + rise * ud.maxH,
          ud.srcZ + windFactor * ud.windZ + Math.cos(timeSec * 0.65 + ud.swayPhase) * ud.swayAmp * 0.5
        );
        // Compact dense base -> wide expanding dispersing plume at altitude
        const s = ud.baseSc + Math.pow(cycle, 1.15) * ud.growSc;
        sp.scale.set(s * (1.0 + cycle * 0.28), s * (1.0 - cycle * 0.12), 1);
        sp.material.rotation = ud.rotBase + timeSec * ud.rotSpeed;

        // Color & density gradient: dense dark soot at fire base -> lighter dispersing smoke aloft
        sp.material.color.lerpColors(ud.baseColLit, ud.topColLit, Math.pow(cycle, 0.75));
        const fadeIn = cycle < 0.12 ? (cycle / 0.12) * (cycle / 0.12) * (3 - 2 * (cycle / 0.12)) : 1.0;
        const disperse = Math.pow(1.0 - cycle, 1.35);
        sp.material.opacity = fadeIn * disperse * ud.peakOp;
      }
    }
  }

  function setPositionPreset(preset) {
    // 'infantry': close foreground sandbag parapet + tight mortar/tripod/bipod contact AO
    // 'vehicle': open paved pad + heavy armored hull contact AO for Tank, APC, MLRS
    // 'naval': flooded urban canal for USV
    infantryParapetGroup.visible = preset === 'infantry';
    infantryAoDecal.visible = preset === 'infantry';
    vehicleAoDecal.visible = preset === 'vehicle';
    canalGroup.visible = preset === 'naval';
  }

  function setEntrenched(entrenched) {
    sandbagsGroup.visible = Boolean(entrenched);
  }

  return {
    root,
    sandbagsGroup,
    targetPos: new THREE.Vector3(0, 1.1, -52),
    update,
    syncLighting,
    setPositionPreset,
    setEntrenched
  };
}

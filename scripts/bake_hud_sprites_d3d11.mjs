// Offline only. High-detail 3/4 miniature studio PBR baker for the 13 squad portraits.
// Keeps the 15 approved `assets/hud/item_*.webp` weapon/gear icons 100% untouched on disk.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const ITEM_KEYS = 'ak74m pkm f1 rpg7 ifak sandbags shell125 auto30 tucha_era mortar82 uav_optics ew_antenna hq_arta152 hq_missile hq_supply'.split(' ');
const PORTRAIT_SPECS = [
  ['ass1', 'ass', 1], ['ass2', 'ass', 2], ['ass3', 'ass', 3],
  ['inf1', 'inf', 1], ['inf2', 'inf', 2],
  ['tnk1', 'tnk', 1], ['tnk2', 'tnk', 2],
  ['apc1', 'apc', 1],
  ['mor1', 'mor', 1], ['mor2', 'mor', 2],
  ['fpv1', 'fpv', 1], ['fpv2', 'fpv', 2],
  ['ew1',  'ew',  1]
];

// Record SHA-256 of all 15 approved `item_*.webp` icons prior to baking to guarantee 0 bytes altered.
const itemHashesBefore = new Map();
for (const k of ITEM_KEYS) {
  const p = path.join('assets/hud', `item_${k}.webp`);
  assert.ok(fs.existsSync(p), `Missing approved item icon: ${p}`);
  itemHashesBefore.set(k, crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
}

const modules = {
  '/three.js': 'build/three.module.js',
  '/three.core.js': 'build/three.core.js',
  '/round.js': 'examples/jsm/geometries/RoundedBoxGeometry.js',
  '/room.js': 'examples/jsm/environments/RoomEnvironment.js'
};

const server = http.createServer(({ url }, res) => {
  const cleanUrl = (url || '/').split('?')[0];
  if (cleanUrl === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(
      '<!doctype html><style>' +
      'body{margin:0;background:#1c242c;display:grid;grid-template-columns:repeat(7,160px);color:#c4d2dc;font:12px monospace;text-align:center}' +
      'figure{margin:0;height:188px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start}' +
      'img{display:block;width:160px;height:160px}' +
      '</style><script type="importmap">{"imports":{"three":"/three.js"}}</script>'
    );
  }
  if (cleanUrl.startsWith('/hud/item_') && cleanUrl.endsWith('.webp')) {
    const file = path.join('assets/hud', path.basename(cleanUrl));
    if (fs.existsSync(file)) {
      res.setHeader('Content-Type', 'image/webp');
      return fs.createReadStream(file).pipe(res);
    }
  }
  if (!Object.hasOwn(modules, cleanUrl)) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', 'text/javascript');
  fs.createReadStream('node_modules/three/' + modules[cleanUrl]).pipe(res);
});

let browser;
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-webgl'] });
  const page = await browser.newPage({ viewport: { width: 1120, height: 752 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto('http://127.0.0.1:' + server.address().port);

  const portraits = await page.evaluate(studio, { itemKeys: ITEM_KEYS, portraitSpecs: PORTRAIT_SPECS });
  assert.equal(pageErrors.length, 0, `Studio page errors: ${pageErrors.join('; ')}`);
  assert.equal(Object.keys(portraits).length, 13);

  fs.mkdirSync('assets/hud', { recursive: true });
  for (const [key, url] of Object.entries(portraits)) {
    assert.ok(key.startsWith('portrait_'), `Unexpected non-portrait key: ${key}`);
    assert.match(url, /^data:image\/webp;base64,/);
    const outPath = path.join('assets/hud', `${key}.webp`);
    const data = Buffer.from(url.split(',')[1], 'base64');
    fs.writeFileSync(outPath, data);
  }

  // Verify all 15 `item_*.webp` files remained 100% byte-identical and total size of all 28 WebPs <= 350 KB (358400 B).
  for (const k of ITEM_KEYS) {
    const p = path.join('assets/hud', `item_${k}.webp`);
    const hashAfter = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    assert.equal(hashAfter, itemHashesBefore.get(k), `Approved icon modified: ${p}`);
  }
  const allWebps = fs.readdirSync('assets/hud').filter((f) => /^(?:item|portrait)_.*\.webp$/.test(f));
  assert.equal(allWebps.length, 28, `Expected 28 HUD icon/portrait WebP files in assets/hud, found ${allWebps.length}`);
  let totalBytes = 0;
  for (const f of allWebps) totalBytes += fs.statSync(path.join('assets/hud', f)).size;
  console.log(`28 WebPs: ${totalBytes} bytes (${(totalBytes / 1024).toFixed(2)} KB)`);
  assert.ok(totalBytes <= 358400, `Total WebP size ${totalBytes} exceeds 350 KB (358400 B)`);

  fs.mkdirSync('.research/refs', { recursive: true });
  await page.screenshot({ path: '.research/refs/hud_v1_baked_sprites_sheet.png' });
} finally {
  await browser?.close();
  server.close();
}

async function studio({ itemKeys, portraitSpecs }) {
  const T = await import('/three.js');
  const { RoundedBoxGeometry } = await import('/round.js');
  const { RoomEnvironment } = await import('/room.js');

  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  const gl = renderer.getContext();
  const gpuStr = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  if (!/Direct3D11/.test(gpuStr)) throw new Error('ANGLE D3D11 required, got: ' + gpuStr);

  // 512x512 studio SSAA buffer (2x internal supersampling -> 1024x1024 MSAA -> stepped 320 -> 160 downsample)
  renderer.setPixelRatio(2);
  renderer.setSize(512, 512, false);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.14;

  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  camera.position.set(0, 0, 20);

  scene.environment = new T.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.54;

  // Miniature 4-point PBR studio rig: crisp key, cool sky fill, razor back-left rim kicker, warm lower bounce
  const lightSpecs = [
    [0xfff3e2, 3.45,  3.5,  4.8,  4.1], // Key light (front-right-top)
    [0x9ac2f0, 1.38, -4.4,  2.6,  3.2], // Cool sky fill (front-left)
    [0xdcf2ff, 5.10, -3.8,  3.9, -3.6], // Razor silhouette rim kicker (back-left-top)
    [0xffbe7e, 1.55,  4.2, -2.2,  1.8]  // Warm metallic bounce (lower-right)
  ];
  for (const [col, intensity, lx, ly, lz] of lightSpecs) {
    const l = new T.DirectionalLight(col, intensity);
    l.position.set(lx, ly, lz);
    scene.add(l);
  }

  // Procedural micro-relief bump/albedo maps: ripstop tactical fabric, peened rolled armor steel, and 3K twill carbon fiber
  function makeMicroTexture(kind, rep = 4) {
    const sz = 256;
    const data = new Uint8Array(sz * sz * 4);
    let s = kind === 'fabric' ? 1947 : kind === 'carbon' ? 4099 : 7331;
    const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) / 16777216; };
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        let v = 168;
        if (kind === 'fabric') {
          const warp = ((x % 4) < 2) ? 18 : -14;
          const weft = ((y % 4) < 2) ? 16 : -14;
          const rip = (x % 16 === 0 || y % 16 === 0) ? 22 : 0;
          const fold = Math.sin(x * 0.098 + Math.cos(y * 0.075) * 1.8) * 14;
          v = 164 + (((x ^ y) & 2) ? warp : weft) + rip + fold + (rnd() - 0.5) * 18;
        } else if (kind === 'carbon') {
          const diag = ((x + y) >> 2) & 3;
          const band = (diag < 2) ? 38 : -34;
          const fine = (((x - y) & 3) === 0) ? 14 : 0;
          v = 160 + band + fine + (rnd() - 0.5) * 10;
        } else {
          const pit = (rnd() - 0.5) * 34;
          const brush = Math.sin(x * 0.24 + y * 0.05) * 8;
          v = 172 + pit + brush;
        }
        const c = Math.max(40, Math.min(248, v | 0));
        const i = (y * sz + x) * 4;
        data[i] = c; data[i + 1] = c; data[i + 2] = c; data[i + 3] = 255;
      }
    }
    const tex = new T.DataTexture(data, sz, sz);
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.repeat.set(rep, rep);
    tex.needsUpdate = true;
    return tex;
  }

  const texFabric = makeMicroTexture('fabric', 5);
  const texArmor  = makeMicroTexture('armor', 3);
  const texCarbon = makeMicroTexture('carbon', 6);

  const matCloth = (color, rough = 0.88, bump = 0.016) =>
    new T.MeshStandardMaterial({ color, metalness: 0.04, roughness: rough, map: texFabric, bumpMap: texFabric, bumpScale: bump, side: T.DoubleSide });
  const matArmor = (color, metal = 0.28, rough = 0.54, bump = 0.007) =>
    new T.MeshStandardMaterial({ color, metalness: metal, roughness: rough, map: texArmor, bumpMap: texArmor, bumpScale: bump, side: T.DoubleSide });
  const matMetal = (color, metal = 0.84, rough = 0.28, bump = 0.004) =>
    new T.MeshStandardMaterial({ color, metalness: metal, roughness: rough, map: texArmor, bumpMap: texArmor, bumpScale: bump, side: T.DoubleSide });
  const matCarbon = (color = 0x23282e) =>
    new T.MeshStandardMaterial({ color, metalness: 0.38, roughness: 0.32, map: texCarbon, bumpMap: texCarbon, bumpScale: 0.012, side: T.DoubleSide });
  const matVisor = (color, metal = 0.44, rough = 0.05) =>
    new T.MeshPhysicalMaterial({ color, metalness: metal, roughness: rough, clearcoat: 1.0, clearcoatRoughness: 0.03, reflectivity: 1.0, side: T.DoubleSide });

  const mGunSteel  = matMetal(0x4e5862, 0.86, 0.27);
  const mEdgeSteel = matMetal(0xa4b0ba, 0.88, 0.20);
  const mDarkSteel = matMetal(0x22272c, 0.72, 0.38);
  const mPolymer   = matArmor(0x1b1f23, 0.14, 0.60, 0.005);
  const mRubber    = matArmor(0x15181b, 0.06, 0.84, 0.010);
  const mSoot      = matArmor(0x0f1113, 0.04, 0.95, 0.012);
  const mWood      = matArmor(0x914421, 0.10, 0.43, 0.006);
  const mWoodCrate = matArmor(0x555d3c, 0.08, 0.70, 0.010);
  const mBrass     = matMetal(0xdead4c, 0.88, 0.22, 0.003);
  const mCopper    = matMetal(0xce6c38, 0.86, 0.25, 0.004);
  const mOpticBlue = matVisor(0x164a72, 0.50, 0.04);
  const mOpticGold = matVisor(0xc88024, 0.56, 0.05);
  const mOpticSmok = matVisor(0x223846, 0.48, 0.05);
  const mGlint     = new T.MeshBasicMaterial({ color: 0xeef8ff, transparent: true, opacity: 0.82 });

  const pi = Math.PI;
  let group;

  function addMesh(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (rx || ry || rz) mesh.rotation.set(rx, ry, rz);
    group.add(mesh);
    return mesh;
  }
  const box = (x, y, z, w, h, d, m, rz = 0, bev = 0.014) =>
    addMesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(bev, Math.min(w, h, d) * 0.35)), m, x, y, z, 0, 0, rz);
  const ball = (x, y, z, sx, sy, sz, m) => {
    const o = addMesh(new T.SphereGeometry(1, 32, 22), m, x, y, z);
    o.scale.set(sx, sy, sz);
    return o;
  };
  const cyl = (x, y, z, rTop, rBot, h, m, seg = 32, rx = 0, ry = 0, rz = 0) =>
    addMesh(new T.CylinderGeometry(rTop, rBot, h, seg), m, x, y, z, rx, ry, rz);
  const barrelX = (x, y, z, r, len, m, rFront = r) =>
    cyl(x, y, z, rFront, r, len, m, 32, 0, 0, -pi / 2);
  const ring = (x, y, z, r, t, m, arc = pi * 2) =>
    addMesh(new T.TorusGeometry(r, t, 12, 36, arc), m, x, y, z);
  function extrude(pts, depth, m, zCenter = 0, bev = 0.010) {
    const s = new T.Shape(pts.map(([x, y]) => new T.Vector2(x, y)));
    const geo = new T.ExtrudeGeometry(s, { depth, bevelEnabled: bev > 0, bevelSize: bev, bevelThickness: bev, bevelSegments: 3 });
    return addMesh(geo, m, 0, 0, zCenter - depth * 0.5);
  }
  function curveTube(pts3, radius, m, tubularSegs = 36, radialSegs = 10) {
    const curve = new T.CatmullRomCurve3(pts3.map((p) => new T.Vector3(...p)));
    return addMesh(new T.TubeGeometry(curve, tubularSegs, radius, radialSegs, false), m);
  }
  // Helper: build arbitrary convex/faceted 3D quad hull with smooth/flat computed vertex normals
  function quadHullMesh(quads, mat) {
    const pos = [];
    for (const [a, b, c, d] of quads) {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return addMesh(geo, mat);
  }

  // Detailed AK-74M / PKM weapon builder for close-up infantry hands
  function buildDetailedWeapon(isPkm, variant = 1) {
    const wGroup = new T.Group();
    const prev = group;
    group = wGroup;

    if (isPkm) {
      // PKM 7.62x54R general-purpose machine gun with skeletonized stock, 100-rd box & gleaming brass cartridge belt
      extrude([[-1.92, 0.08], [-0.96, 0.05], [-0.84, -0.10], [-1.80, -0.34], [-1.94, -0.38]], 0.14, mWood, 0, 0.012);
      extrude([[-1.74, -0.02], [-1.22, -0.04], [-1.70, -0.22]], 0.16, mSoot, 0, 0.002);
      box(-1.95, -0.15, 0, 0.07, 0.50, 0.18, mRubber);
      box(-0.34, 0.01, 0, 1.28, 0.30, 0.24, mGunSteel, 0, 0.022);
      box(-0.34, 0.17, 0, 1.16, 0.08, 0.22, mDarkSteel, 0, 0.016);
      box(-0.78, -0.33, 0, 0.17, 0.44, 0.15, mWood, -0.34, 0.03);
      ring(-0.54, -0.19, 0, 0.11, 0.020, mGunSteel);
      const mBox = matArmor(0x4d5939, 0.26, 0.52);
      box(-0.02, -0.49, 0.02, 0.74, 0.64, 0.46, mBox, 0, 0.04);
      box(-0.02, -0.20, 0.02, 0.77, 0.09, 0.49, matArmor(0x66724c, 0.30, 0.48));
      for (let j = -2; j <= 2; j++) box(j * 0.13, -0.51, 0.26, 0.045, 0.45, 0.03, mBox);
      // Curved draped brass 7.62x54R ammunition belt feeding from box up into feed tray!
      for (let k = 0; k < 11; k++) {
        const t = k / 10;
        const cy = -0.36 + t * 0.48;
        const cz = 0.27 + Math.sin(t * pi) * 0.13;
        const cx = -0.16 + Math.cos(t * 1.4) * 0.06;
        const cGroup = new T.Group();
        cGroup.position.set(cx, cy, cz);
        cGroup.rotation.x = 0.28 - t * 0.48;
        wGroup.add(cGroup);
        const saved = group; group = cGroup;
        barrelX(0, 0, 0, 0.032, 0.24, mBrass);
        barrelX(0.15, 0, 0, 0.028, 0.11, mCopper, 0.008);
        barrelX(-0.02, 0, 0, 0.036, 0.065, mDarkSteel);
        group = saved;
      }
      barrelX(1.06, 0.04, 0, 0.062, 1.88, mGunSteel);
      barrelX(0.68, 0.14, 0, 0.054, 1.05, mDarkSteel);
      box(0.24, 0.30, 0.04, 0.38, 0.085, 0.11, mWood, 0.08);
      cyl(0.10, 0.20, 0.04, 0.026, 0.026, 0.20, mGunSteel, 16);
      for (const s of [-1, 1]) box(1.22, -0.06, s * 0.09, 0.88, 0.048, 0.048, mDarkSteel, -0.05);
      box(1.74, 0.15, 0, 0.08, 0.28, 0.07, mDarkSteel, 0.18);
      barrelX(2.08, 0.04, 0, 0.084, 0.34, mDarkSteel, 0.094);
    } else {
      // AK-74M 5.45mm assault rifle
      extrude([[-1.88, 0.09], [-0.94, 0.06], [-0.84, -0.09], [-1.76, -0.32], [-1.90, -0.36]], 0.14, mPolymer, 0, 0.012);
      box(-1.90, -0.14, 0, 0.07, 0.48, 0.18, mRubber);
      box(-0.36, 0.0, 0, 1.18, 0.28, 0.22, mGunSteel, 0, 0.02);
      barrelX(-0.38, 0.128, 0, 0.118, 1.06, mDarkSteel);
      for (let j = 0; j < 5; j++) barrelX(-0.78 + j * 0.13, 0.124, 0, 0.126, 0.026, mGunSteel);
      box(-0.44, 0.03, 0.125, 0.58, 0.046, 0.034, mEdgeSteel, 0.07);
      box(-0.76, -0.32, 0, 0.17, 0.44, 0.15, mPolymer, -0.35, 0.03);
      ring(-0.52, -0.19, 0, 0.11, 0.019, mGunSteel);
      const mMag = variant === 3 ? matArmor(0x3a201e, 0.18, 0.46) : mPolymer;
      extrude([[-0.35, -0.12], [-0.04, -0.12], [0.06, -0.56], [0.26, -0.94], [-0.04, -1.08], [-0.26, -0.64]], 0.17, mMag, 0, 0.014);
      for (let j = 0; j < 4; j++) box(-0.20 + j * 0.07, -0.52 - j * 0.10, 0, 0.03, 0.34, 0.186, mDarkSteel, 0.35);
      box(0.56, 0.0, 0, 0.76, 0.26, 0.215, mPolymer, 0, 0.05);
      for (let j = 0; j < 8; j++) box(0.26 + j * 0.08, 0.0, 0, 0.032, 0.225, 0.232, mDarkSteel);
      barrelX(0.62, 0.128, 0, 0.056, 0.86, mDarkSteel);
      barrelX(1.18, 0.0, 0, 0.054, 1.56, mGunSteel);
      box(1.10, 0.08, 0, 0.08, 0.20, 0.09, mGunSteel, 0.52);
      box(1.66, 0.13, 0, 0.08, 0.29, 0.07, mDarkSteel, 0.20);
      barrelX(1.98, 0.0, 0, 0.098, 0.34, mDarkSteel);
      for (const x of [1.85, 1.99, 2.11]) barrelX(x, 0.0, 0, 0.106, 0.036, mEdgeSteel);
      if (variant === 1) {
        // GP-25 Kostyor 40mm underbarrel grenade launcher on ass1!
        barrelX(0.52, -0.18, 0, 0.088, 0.52, mDarkSteel);
        barrelX(0.80, -0.18, 0, 0.092, 0.04, mEdgeSteel);
        box(0.28, -0.29, 0, 0.14, 0.22, 0.12, mPolymer, -0.25, 0.02);
      } else if (variant === 2) {
        // 1P87 collimator optic on dovetail mount
        box(-0.32, 0.25, 0, 0.32, 0.19, 0.17, mDarkSteel, 0, 0.025);
        ball(-0.15, 0.26, 0, 0.02, 0.065, 0.065, mOpticBlue);
      } else if (variant === 3) {
        // Tactical weapon light + magnified scope + PBS-4 suppressor
        barrelX(0.68, 0.02, 0.145, 0.050, 0.28, mDarkSteel);
        ball(0.83, 0.02, 0.145, 0.015, 0.044, 0.044, mOpticGold);
        barrelX(-0.34, 0.26, 0, 0.072, 0.46, mDarkSteel);
        ball(-0.10, 0.26, 0, 0.016, 0.058, 0.058, mOpticBlue);
        barrelX(2.08, 0.0, 0, 0.118, 0.56, mDarkSteel);
      }
    }

    group = prev;
    return wGroup;
  }

  // 1. ANATOMICAL CLOSE-UP TACTICAL INFANTRY BUST (`ass1..3`, `inf1..2` — tucked chin, sculpted pauldrons, zero snowmen!)
  function buildInfantryBust(type, index) {
    const isPkm = type === 'inf';
    const helmHex  = index === 2 ? 0x626649 : index === 3 ? 0x434d36 : 0x4c573c;
    const vestHex  = isPkm ? (index === 2 ? 0x52583e : 0x475038) : (index === 2 ? 0x565c41 : 0x4b553b);
    const pouchHex = index === 2 ? 0x3e442e : 0x363e2a;
    const mHelm    = matCloth(helmHex, 0.86, 0.020);
    const mHelmRim = matArmor(0x23281f, 0.18, 0.64);
    const mBala    = matCloth(index === 3 ? 0x1c201e : 0x232924, 0.93, 0.024);
    const mBalaCrease = matCloth(0x131714, 0.96, 0.026);
    const mVest    = matCloth(vestHex, 0.84, 0.019);
    const mPouch   = matCloth(pouchHex, 0.82, 0.018);
    const mWebbing = matCloth(0x252b1f, 0.80, 0.015);
    const mJacket  = matCloth(0x373f2d, 0.90, 0.022);
    const mGlove   = matArmor(0x1a1d20, 0.12, 0.66, 0.012);
    const mVisor   = (type === 'ass' && index === 3) ? mOpticGold : (isPkm && index === 2) ? mOpticSmok : mOpticBlue;

    const bustRoot = group;

    // ── A. Head, Sculpted Balaclava Folds, 6B47 Helmet, Headset & Full Panoramic 6B50 Ballistic Goggles ──
    const headGrp = new T.Group();
    headGrp.position.set(0.026, 0.194, 0.0);
    if (type === 'ass') {
      headGrp.rotation.set(index === 2 ? 0.08 : -0.02, index === 1 ? 0.10 : index === 2 ? -0.15 : 0.22, index === 2 ? -0.05 : 0.03);
    } else {
      headGrp.rotation.set(index === 2 ? 0.06 : 0.02, index === 1 ? -0.08 : 0.18, index === 2 ? -0.04 : 0.03);
    }
    bustRoot.add(headGrp);
    group = headGrp;

    // Sculpted cranium, jaw, cheekbones & nose bridge under taut olive-charcoal fabric balaclava
    const mBalaSoft = matCloth(index === 3 ? 0x222724 : 0x29302a, 0.91, 0.020);
    const mBalaFold = matCloth(0x1d231e, 0.94, 0.022);
    const skullProfile = [
      [0.00, 0.01], [0.084, 0.02], [0.082, 0.068], [0.092, 0.118],
      [0.100, 0.168], [0.095, 0.228], [0.068, 0.268], [0.00, 0.278]
    ];
    const skull = addMesh(new T.LatheGeometry(skullProfile.map((p) => new T.Vector2(...p)), 44), mBalaSoft, 0, 0, 0);
    skull.scale.set(1.09, 1.0, 0.94);

    // Sculpted nose bridge, lower nasal mask, cheekbones & chin
    ball(0.105, 0.142, 0, 0.025, 0.028, 0.022, mBalaSoft);
    ball(0.113, 0.126, 0, 0.020, 0.018, 0.021, mBalaSoft);
    ball(0.086, 0.092, 0, 0.044, 0.034, 0.045, mBalaSoft);
    for (const s of [-1, 1]) {
      ball(0.084, 0.138, s * 0.052, 0.036, 0.025, 0.034, mBalaSoft);
      // Subtle tailored fabric tension creases from nose bridge across cheekbones (no thick dark bands!)
      curveTube([
        [0.110, 0.136, s * 0.014],
        [0.096, 0.124, s * 0.048],
        [0.058, 0.108, s * 0.082]
      ], 0.0032, mBalaFold, 14, 6);
      curveTube([
        [0.106, 0.116, s * 0.016],
        [0.086, 0.102, s * 0.050],
        [0.046, 0.090, s * 0.080]
      ], 0.0028, mBalaFold, 14, 6);
    }
    // Horizontal stitched balaclava eye-opening hem & gathered neck fold
    const neckHem = ring(0.006, 0.058, 0, 0.084, 0.0055, mBalaFold);
    neckHem.rotation.x = pi / 2;
    neckHem.scale.set(1.08, 0.94, 1);

    // 6B47 Ratnik Helmet with raised front brow (`y = 0.202` in front so full panoramic 6B50 goggles sit cleanly underneath!),
    // flared side ear-arches, and dropped rear nape protection (`y = 0.168`)!
    const helmProfile = [
      [0.125, 0.194], [0.133, 0.212], [0.135, 0.244], [0.127, 0.282],
      [0.110, 0.318], [0.079, 0.345], [0.040, 0.358], [0.00, 0.362]
    ];
    const domeGeo = new T.LatheGeometry(helmProfile.map((p) => new T.Vector2(...p)), 56);
    const dPos = domeGeo.attributes.position;
    const helmRimY = (bx, bz) => {
      const frontLift = bx > 0.02 ? 0.012 * Math.min(1, (bx - 0.02) / 0.09) : 0;
      const earArch = Math.max(0, 1.0 - Math.abs(bx + 0.005) / 0.068) * (Math.abs(bz) > 0.06 ? 1 : 0) * 0.020;
      const napeDrop = bx < -0.04 ? -0.028 * Math.min(1, (-bx - 0.04) / 0.08) : 0;
      return frontLift + earArch + napeDrop;
    };
    for (let i = 0; i < dPos.count; i++) {
      const vx = dPos.getX(i), vy = dPos.getY(i), vz = dPos.getZ(i);
      if (vy < 0.236) {
        const w = Math.max(0, (0.236 - vy) / 0.042);
        dPos.setY(i, vy + helmRimY(vx, vz) * w);
      }
    }
    domeGeo.computeVertexNormals();
    const dome = addMesh(domeGeo, mHelm, 0.004, 0, 0);
    dome.scale.set(1.11, 1.0, 0.96);

    const brimPts = [];
    for (let k = 0; k <= 48; k++) {
      const a = (k / 48) * pi * 2;
      const lx = Math.cos(a) * 0.126, lz = Math.sin(a) * 0.126;
      const bx = 0.004 + lx * 1.11, bz = lz * 0.96;
      brimPts.push([bx, 0.195 + helmRimY(lx, lz), bz]);
    }
    curveTube(brimPts, 0.0068, mHelmRim, 52, 8);

    // Helmet cover straps, Velcro patch, scrim & counterweight
    for (const ang of [-0.46, 0.46]) {
      const strap = ring(0.004, 0.244, 0, 0.129, 0.0055, mWebbing, pi * 0.92);
      strap.rotation.set(ang * 0.35, ang, 0.06);
      strap.scale.set(1.10, 1.02, 0.96);
    }
    box(0.008, 0.358, 0, 0.082, 0.012, 0.054, mWebbing, 0, 0.004);
    box(-0.130, 0.226, 0, 0.036, 0.056, 0.086, mPouch, 0.14, 0.010);
    if (index === 2) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * pi * 2;
        const sc = box(0.004 + Math.cos(a) * 0.139, 0.248 + (i % 3) * 0.018, Math.sin(a) * 0.125, 0.022, 0.038, 0.026, i % 2 ? mPouch : mWebbing, 0.2, 0.005);
        sc.rotation.y = -a + 0.3;
      }
    }
    if (index === 3) {
      box(0.012, 0.368, 0, 0.054, 0.020, 0.036, mPolymer, 0, 0.006);
      ball(0.026, 0.379, 0, 0.010, 0.007, 0.010, mOpticGold);
    }

    // Front aluminum NVG shroud (`крепление ПНВ`) with locking insert & 3 bolts
    box(0.139, 0.264, 0, 0.024, 0.056, 0.060, mGunSteel, -0.24, 0.005);
    box(0.149, 0.262, 0, 0.014, 0.036, 0.038, mDarkSteel, -0.24, 0.003);
    box(0.151, 0.282, 0, 0.016, 0.010, 0.024, mEdgeSteel, -0.24, 0.002);
    for (const [dy, dz] of [[0.018, -0.019], [0.018, 0.019], [-0.018, 0]]) {
      ball(0.152, 0.264 + dy, dz, 0.0045, 0.0045, 0.0045, mEdgeSteel);
    }

    // Side ARC rails, active headset ear cups (`ГСШ-01 / Peltor`) & flexible boom mic
    for (const s of [-1, 1]) {
      const rail = box(0.016, 0.238, s * 0.123, 0.118, 0.025, 0.016, mPolymer, 0.10, 0.004);
      rail.rotation.y = -s * 0.12;
      for (let j = 0; j < 4; j++) box(-0.022 + j * 0.025, 0.238, s * 0.130, 0.012, 0.013, 0.007, mGunSteel, 0.10, 0.002);
      if (s === 1 && (index === 3 || isPkm)) {
        barrelX(0.042, 0.252, s * 0.135, 0.011, 0.068, mDarkSteel);
        ball(0.078, 0.252, s * 0.135, 0.004, 0.010, 0.010, mEdgeSteel);
      }
      curveTube([[0.010, 0.234, s * 0.127], [0.002, 0.204, s * 0.130], [-0.006, 0.168, s * 0.122]], 0.0036, mEdgeSteel, 12, 6);
      const cup = ball(-0.006, 0.160, s * 0.110, 0.038, 0.050, 0.026, mPolymer);
      cup.rotation.y = s * 0.14;
      const seal = ring(-0.006, 0.160, s * 0.098, 0.034, 0.010, mRubber);
      seal.rotation.y = pi / 2;
      seal.scale.set(1.12, 0.84, 1);
      curveTube([[0.056, 0.214, s * 0.108], [0.052, 0.140, s * 0.090], [0.056, 0.090, s * 0.046]], 0.0042, mWebbing, 10, 6);
    }
    curveTube([[0.006, 0.144, 0.116], [0.068, 0.126, 0.098], [0.116, 0.114, 0.050], [0.126, 0.114, 0.014]], 0.0040, mDarkSteel, 18, 8);
    ball(0.128, 0.114, 0.010, 0.015, 0.010, 0.011, mRubber);

    // Full Panoramic `6Б50` Tactical Ballistic Goggles (`y = 0.172`, 100% clear below `0.206` helmet brow!)
    // Curved single-piece wide ballistic lens + dark tactical polymer goggle frame + razor studio lens reflection!
    {
      const gY = 0.171, gR = 0.112;
      // Outer sculpted rubberized goggle housing (`theta` centered on `+X` = `pi * 0.5`)
      const gHousing = addMesh(new T.CylinderGeometry(gR + 0.004, gR + 0.004, 0.058, 40, 1, false, pi * 0.17, pi * 0.66), mPolymer, 0.022, gY, 0);
      gHousing.scale.set(1.06, 1.0, 0.96);
      // Wide glossy curved panoramic polycarbonate ballistic lens (`clearcoat = 1.0`)
      const gVisor = addMesh(new T.CylinderGeometry(gR + 0.009, gR + 0.009, 0.044, 44, 1, true, pi * 0.20, pi * 0.60), mVisor, 0.022, gY, 0);
      gVisor.scale.set(1.06, 1.0, 0.96);
      // Nose notch cutout & top/bottom frame molding
      box(0.138, gY - 0.020, 0, 0.018, 0.018, 0.026, mPolymer, 0, 0.004);
      // Crisp bright diagonal studio reflection highlight across the curved visor!
      curveTube([
        [0.118, gY + 0.015, 0.068],
        [0.138, gY + 0.012, 0.036],
        [0.143, gY + 0.004, 0.004]
      ], 0.0038, mGlint, 16, 6);
      curveTube([
        [0.130, gY + 0.014, -0.046],
        [0.138, gY + 0.008, -0.024]
      ], 0.0026, mGlint, 10, 6);
      // Wide elastic retention strap around helmet sides & rear
      const gStrap = addMesh(new T.CylinderGeometry(0.133, 0.133, 0.026, 40, 1, true, pi * 0.80, pi * 1.40), mWebbing, 0.004, 0.196, 0);
      gStrap.scale.set(1.11, 1.0, 0.97);
      box(0.030, 0.186, 0.126, 0.032, 0.032, 0.014, mPolymer, 0.08, 0.003);
    }

    // ── B. Broad Muscular Shoulders, 6B45 Body Armor, Standing Collar, Solid Curved Pauldrons, Loadout & High-Ready Weapon ──
    group = bustRoot;

    // Anatomical V-tapered upper torso & trapezius
    const torsoPts = [
      [0.00, -0.09], [0.136, -0.085], [0.148, -0.01], [0.168, 0.09],
      [0.182, 0.175], [0.158, 0.232], [0.104, 0.256], [0.00, 0.26]
    ];
    const torso = addMesh(new T.LatheGeometry(torsoPts.map((p) => new T.Vector2(...p)), 40), mJacket, 0, 0, 0);
    torso.scale.set(0.84, 1.0, 1.28);

    // 6B45 Ballistic Plate Carrier + beveled SAPI plate contour
    box(0.006, 0.086, 0, 0.25, 0.32, 0.33, mVest, 0, 0.044);
    box(0.118, 0.102, 0, 0.056, 0.255, 0.25, mVest, -0.06, 0.022);
    box(-0.108, 0.108, 0, 0.052, 0.25, 0.25, mVest, 0.06, 0.022);

    // 3-piece standing armored 6B45 kevlar collar (`воротник 6Б45` — open in front `+X`, wrapping sides & nape!)
    // Note: in Three.js CylinderGeometry, `+X` is `theta = pi * 0.5`; open front `[0.25*pi .. 0.75*pi]`, solid wrap `[0.75*pi .. 2.25*pi]`!
    addMesh(new T.CylinderGeometry(0.118, 0.140, 0.072, 36, 1, false, pi * 0.74, pi * 1.52), mVest, 0.016, 0.248, 0);
    box(0.116, 0.228, 0, 0.044, 0.056, 0.132, mPouch, 0.24, 0.012); // front throat protector pad

    // Padded shoulder damper straps, quick-release buckles & dark MOLLE webbing rows
    for (const s of [-1, 1]) {
      const shStrap = box(0.022, 0.242, s * 0.120, 0.155, 0.036, 0.068, mVest, -0.08, 0.012);
      shStrap.rotation.x = s * 0.10;
      box(0.098, 0.220, s * 0.120, 0.026, 0.030, 0.044, mPolymer, 0.24, 0.004);
    }
    for (let r = 0; r < 4; r++) {
      box(0.146, 0.134 + r * 0.025, 0, 0.012, 0.013, 0.228, mWebbing, 0, 0.002);
    }

    // Chest Pouches with crisp dark backing & brass/grenade details
    if (isPkm) {
      box(0.160, 0.058, -0.015, 0.068, 0.126, 0.134, mPouch, -0.04, 0.014);
      box(0.186, 0.098, -0.015, 0.022, 0.046, 0.128, mWebbing, -0.04, 0.006);
      box(0.152, 0.064, 0.108, 0.056, 0.114, 0.068, mPouch, -0.04, 0.012);
      for (let k = 0; k < 6; k++) {
        barrelX(0.086 + k * 0.013, 0.248 - k * 0.020, -0.145 - k * 0.004, 0.0095, 0.072, mBrass);
      }
    } else {
      for (const zOff of [-0.082, 0.0, 0.082]) {
        box(0.156, 0.058, zOff, 0.056, 0.124, 0.068, mPouch, -0.04, 0.012);
        box(0.180, 0.096, zOff, 0.022, 0.044, 0.064, mWebbing, -0.04, 0.006);
        ball(0.192, 0.078, zOff, 0.0055, 0.0055, 0.0055, mEdgeSteel);
      }
    }

    // Two detailed F-1 fragmentation grenades with steel fuze, spoon lever & pin ring!
    for (const [gx, gy, gz] of [[0.128, 0.154, -0.120], [0.090, 0.056, 0.172]]) {
      const mGren = matArmor(0x536038, 0.24, 0.48);
      ball(gx, gy, gz, 0.025, 0.034, 0.025, mGren);
      for (let r = -1; r <= 1; r++) ring(gx, gy + r * 0.011, gz, 0.023, 0.0038, mGren).rotation.x = pi / 2;
      cyl(gx, gy + 0.038, gz, 0.007, 0.008, 0.016, mEdgeSteel, 12);
      box(gx + 0.015, gy + 0.016, gz, 0.005, 0.044, 0.008, mEdgeSteel, 0.22, 0.001);
      ring(gx - 0.008, gy + 0.040, gz + 0.010, 0.009, 0.002, mEdgeSteel);
    }

    // Azart Tactical Radio + Rear Whip Antenna + PTT Button + 3D Helical Coiled Cord (`витой шнур тангенты`)!
    box(0.096, 0.146, 0.150, 0.044, 0.096, 0.054, mPouch, 0.08, 0.008);
    box(0.100, 0.196, 0.150, 0.034, 0.036, 0.044, mPolymer, 0.08, 0.004);
    cyl(-0.082, 0.355, -0.130, 0.0022, 0.005, 0.34, mDarkSteel, 10, -0.08, 0, 0.12);
    box(0.138, 0.198, 0.090, 0.028, 0.042, 0.034, mPolymer, -0.16, 0.005);
    ball(0.152, 0.198, 0.090, 0.007, 0.010, 0.010, matArmor(0x983024, 0.2, 0.45));
    const coilPts = [];
    const cStart = [0.108, 0.188, 0.146], cEnd = [0.138, 0.196, 0.096];
    for (let k = 0; k <= 44; k++) {
      const t = k / 44;
      const ang = t * pi * 2 * 6.5;
      const env = Math.sin(t * pi);
      coilPts.push([
        cStart[0] + (cEnd[0] - cStart[0]) * t + Math.cos(ang) * 0.008 * env + 0.014 * env,
        cStart[1] + (cEnd[1] - cStart[1]) * t - 0.026 * env + Math.sin(ang) * 0.008 * env,
        cStart[2] + (cEnd[2] - cStart[2]) * t
      ]);
    }
    curveTube(coilPts, 0.0028, mRubber, 48, 6);

    // Solid Sculpted 3D `6Б45` Shoulder Pauldrons (`наплечники` — full volumetric armored caps over muscular deltoids, zero thin fins!)
    for (const s of [-1, 1]) {
      const deltoid = ball(0.008, 0.168, s * 0.205, 0.086, 0.098, 0.078, mJacket);
      deltoid.rotation.x = s * 0.24;
      // Thick beveled 6B45 armored shoulder pad hugging the outer deltoid slope
      const pPad = box(0.008, 0.176, s * 0.236, 0.146, 0.138, 0.036, mVest, 0, 0.016);
      pPad.rotation.x = s * -0.32;
      const pPatch = box(0.010, 0.182, s * 0.254, 0.082, 0.056, 0.012, mPouch, 0, 0.004);
      pPatch.rotation.x = s * -0.32;
      const pStrap = box(0.008, 0.132, s * 0.244, 0.148, 0.018, 0.022, mWebbing, 0, 0.004);
      pStrap.rotation.x = s * -0.32;
    }

    // Bold Close-Up Held Weapon (`АК-74М` for `ass1..3`, `ПКМ` with belt for `inf1..2`) + Bent Arms & Gloved Hands!
    const wep = buildDetailedWeapon(isPkm, index);
    const wepScale = isPkm ? 0.238 : 0.248;
    wep.scale.setScalar(wepScale);
    const gunPitch = index === 2 ? 0.30 : index === 3 ? 0.19 : 0.24;
    const gunYaw   = isPkm ? (index === 2 ? -1.04 : -1.14) : (index === 2 ? -1.06 : index === 3 ? -1.22 : -1.14);
    wep.position.set(0.242, 0.032, 0.020);
    wep.rotation.set(0.10, gunYaw, gunPitch, 'YXZ');
    bustRoot.add(wep);

    // Articulated upper arms -> elbow joint creases -> tapered forearms -> wrist cuffs -> gloved hands!
    curveTube([[0.012, 0.158, 0.212], [0.052, 0.036, 0.232]], 0.060, mJacket, 12, 14);
    ball(0.056, 0.030, 0.228, 0.058, 0.054, 0.058, mJacket);
    curveTube([[0.056, 0.030, 0.228], [0.142, -0.020, 0.160], [0.206, -0.006, 0.094]], 0.048, mJacket, 16, 14);

    curveTube([[0.016, 0.158, -0.210], [0.076, 0.034, -0.214]], 0.058, mJacket, 12, 14);
    ball(0.080, 0.028, -0.210, 0.056, 0.052, 0.056, mJacket);
    curveTube([[0.080, 0.028, -0.210], [0.188, 0.014, -0.128], [0.260, 0.056, -0.046]], 0.047, mJacket, 16, 14);

    for (const [wx, wy, wz, ry] of [[0.188, -0.012, 0.112, -0.6], [0.238, 0.042, -0.068, 0.6]]) {
      const cuff = ring(wx, wy, wz, 0.045, 0.008, mWebbing);
      cuff.rotation.y = ry;
    }
    for (const [hx, hy, hz, fSign] of [[0.216, -0.004, 0.084, 1], [0.270, 0.062, -0.038, -1]]) {
      ball(hx, hy, hz, 0.038, 0.034, 0.036, mGlove);
      box(hx + 0.016, hy + 0.013, hz + fSign * 0.016, 0.030, 0.016, 0.026, mPolymer, 0, 0.004);
      for (let f = 0; f < 4; f++) {
        box(hx + 0.025, hy - 0.013 + f * 0.009, hz - fSign * 0.010, 0.030, 0.009, 0.018, mGlove, 0, 0.003);
      }
    }
  }

  // 2. HIGH-DETAIL `3/4` STUDIO SCULPT OF `Т-72Б3` MBT (`tnk1`, `tnk2`)
  function buildT72B3(index) {
    const mHull  = matArmor(index === 2 ? 0x4a5438 : 0x515c3e, 0.28, 0.54, 0.008);
    const mCamo  = matArmor(index === 2 ? 0x33392a : 0x434c33, 0.26, 0.58, 0.008);
    const mEra   = matArmor(index === 2 ? 0x5c6646 : 0x5b6545, 0.32, 0.48, 0.007);
    const mSkirt = matArmor(0x202423, 0.10, 0.78, 0.010);
    const mTrack = matMetal(0x34393d, 0.68, 0.44, 0.008);

    // Armored hull, sloped upper glacis (`ВЛД`), lower bow & rear engine deck
    extrude([
      [-0.96, 0.17], [0.76, 0.17], [1.04, 0.30], [0.98, 0.41],
      [0.46, 0.48], [-0.92, 0.48], [-0.98, 0.36]
    ], 0.86, mHull, 0, 0.016);
    if (index === 2) box(-0.40, 0.465, 0.10, 0.56, 0.05, 0.66, mCamo, 0, 0.01);

    // Sloped `Контакт-5` ERA bricks on upper glacis (`ВЛД`) with dark AO shadow backing & bolts!
    for (let row = 0; row < 2; row++) {
      for (let col = -2; col <= 2; col++) {
        if (row === 1 && col === 0) continue;
        const ex = 0.62 + row * 0.19;
        const ey = 0.456 - row * 0.048;
        const ez = col * 0.160;
        box(ex, ey - 0.006, ez, 0.180, 0.024, 0.152, mSoot, -0.24, 0.002);
        box(ex, ey, ez, 0.168, 0.036, 0.142, mEra, -0.24, 0.005);
        for (const bz of [-0.048, 0.048]) ball(ex + 0.05, ey + 0.019, ez + bz, 0.007, 0.007, 0.007, mEdgeSteel);
      }
    }
    box(0.58, 0.488, 0, 0.085, 0.046, 0.115, mDarkSteel, 0, 0.006);
    box(0.625, 0.492, 0, 0.020, 0.028, 0.084, mOpticBlue, 0, 0.003);
    for (const s of [-1, 1]) {
      ring(1.02, 0.27, s * 0.28, 0.034, 0.011, mGunSteel).rotation.y = pi / 2;
      box(0.96, 0.38, s * 0.52, 0.24, 0.04, 0.22, mHull, -0.28, 0.008);
      box(-0.66, 0.485, s * 0.22, 0.36, 0.020, 0.30, mDarkSteel, 0, 0.004);
      cyl(-1.02, 0.39, s * 0.25, 0.095, 0.095, 0.28, mHull, 20, pi / 2, 0, 0);
    }
    ball(0.84, 0.45, 0.36, 0.024, 0.034, 0.034, matArmor(0xdcd3a8, 0.2, 0.3));
    ring(0.855, 0.45, 0.36, 0.036, 0.006, mDarkSteel).rotation.y = pi / 2;
    cyl(-0.99, 0.25, 0, 0.044, 0.044, 1.04, mWood, 16, pi / 2, 0, 0);

    // 6 Stamped Roadwheels (`6 опорных катков`), Ribbed Caterpillar Track Belt & Side ERA Skirts
    for (const s of [-1, 1]) {
      const zMid = s * 0.535;
      box(-0.02, 0.042, zMid, 1.62, 0.032, 0.19, mTrack, 0, 0.004);
      box(-0.02, 0.305, zMid, 1.72, 0.028, 0.19, mTrack, 0, 0.004);
      for (let t = 0; t < 20; t++) box(-0.80 + t * 0.084, 0.026, zMid, 0.046, 0.018, 0.204, mEdgeSteel, 0, 0.002);
      for (let a = 0; a < 9; a++) {
        const ang = -pi * 0.5 + (a / 8) * pi;
        box(0.84 + Math.cos(ang) * 0.145, 0.185 + Math.sin(ang) * 0.145, zMid, 0.042, 0.018, 0.204, mEdgeSteel, ang + pi / 2, 0.002);
        box(-0.86 - Math.cos(ang) * 0.145, 0.185 + Math.sin(ang) * 0.145, zMid, 0.042, 0.018, 0.204, mEdgeSteel, -ang + pi / 2, 0.002);
      }
      for (let w = 0; w < 6; w++) {
        const wx = -0.68 + w * 0.272;
        cyl(wx, 0.162, zMid, 0.132, 0.132, 0.165, mRubber, 28, pi / 2, 0, 0);
        cyl(wx, 0.162, s * 0.595, 0.100, 0.100, 0.036, mHull, 24, pi / 2, 0, 0);
        cyl(wx, 0.162, s * 0.618, 0.042, 0.042, 0.028, mEdgeSteel, 18, pi / 2, 0, 0);
        for (let r = 0; r < 6; r++) {
          const ra = (r / 6) * pi * 2;
          box(wx + Math.cos(ra) * 0.068, 0.162 + Math.sin(ra) * 0.068, s * 0.610, 0.042, 0.016, 0.016, mEra, ra, 0.003);
        }
      }
      cyl(0.84, 0.205, zMid, 0.118, 0.118, 0.15, mGunSteel, 22, pi / 2, 0, 0);
      cyl(-0.86, 0.205, zMid, 0.122, 0.122, 0.15, mGunSteel, 22, pi / 2, 0, 0);

      // Rubber-fabric side skirts + 3 heavy forward ERA side armor modules with dark seam lines
      box(-0.02, 0.345, s * 0.630, 1.88, 0.155, 0.026, mSkirt, 0, 0.005);
      for (let p = 0; p < 6; p++) box(-0.78 + p * 0.31, 0.345, s * 0.642, 0.016, 0.145, 0.010, mSoot);
      for (let e = 0; e < 3; e++) {
        box(0.24 + e * 0.245, 0.375, s * 0.642, 0.232, 0.170, 0.036, mSoot, 0.04, 0.003);
        box(0.24 + e * 0.245, 0.375, s * 0.650, 0.218, 0.158, 0.042, mEra, 0.04, 0.007);
      }
    }

    // Bold T-72B3 Turret with Arrowhead `Контакт-5` Wedge Array, `Сосна-У`, `Туча`, Cupola + `НСВТ` & Sooted `125-мм` Barrel!
    const turGrp = new T.Group();
    turGrp.position.set(0.03, 0.48, 0);
    turGrp.rotation.y = index === 2 ? 0.24 : 0.12;
    turGrp.scale.setScalar(1.06);
    group.add(turGrp);
    const saved = group; group = turGrp;

    const turDome = cyl(-0.04, 0.105, 0, 0.39, 0.48, 0.22, index === 2 ? mCamo : mHull, 36);
    turDome.scale.set(1.08, 1.0, 0.96);
    box(-0.48, 0.135, 0, 0.24, 0.18, 0.56, mHull, 0, 0.02);
    for (const s of [-1, 1]) box(-0.22, 0.135, s * 0.46, 0.32, 0.16, 0.14, mHull, 0, 0.018);

    // Arrowhead V-array of sloped `Контакт-5` ERA wedges with crisp dark gaps between modules!
    for (const s of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        const ang = s * (0.25 + k * 0.24);
        const wx = Math.cos(ang) * 0.46 + 0.02;
        const wz = Math.sin(ang) * 0.46 * 0.96;
        const wedgeGrp = new T.Group();
        wedgeGrp.position.set(wx, 0.11, wz);
        wedgeGrp.rotation.y = -ang;
        turGrp.add(wedgeGrp);
        const gPrev = group; group = wedgeGrp;
        box(0.01, 0, 0, 0.10, 0.185, 0.168, mSoot, 0, 0.003);
        extrude([[-0.03, -0.095], [0.125, -0.016], [0.125, 0.016], [-0.03, 0.095]], 0.154, mEra, 0, 0.008);
        group = gPrev;
      }
      for (let k = 0; k < 4; k++) {
        cyl(0.02 - k * 0.052, 0.17 + (k % 2) * 0.042, s * 0.46, 0.022, 0.022, 0.13, mDarkSteel, 14, s * 0.16, 0, -0.55);
        ball(0.055 - k * 0.052, 0.215 + (k % 2) * 0.042, s * 0.47, 0.023, 0.023, 0.023, mRubber);
      }
    }

    // `Сосна-У` multi-channel gunner thermal sight + wind mast
    box(0.12, 0.275, 0.20, 0.17, 0.14, 0.15, mHull, 0, 0.014);
    box(0.208, 0.275, 0.20, 0.018, 0.10, 0.11, mDarkSteel, 0, 0.004);
    ball(0.216, 0.275, 0.20, 0.010, 0.042, 0.046, mOpticBlue);
    cyl(-0.34, 0.31, 0.16, 0.013, 0.017, 0.24, mDarkSteel, 10);

    // Commander cupola + `12.7-мм НСВТ` HMG
    cyl(-0.08, 0.23, -0.17, 0.14, 0.15, 0.06, mHull, 24);
    ring(-0.08, 0.26, -0.17, 0.13, 0.017, mDarkSteel).rotation.x = pi / 2;
    box(-0.18, 0.32, -0.22, 0.03, 0.15, 0.20, mEra, 0.35, 0.006);
    box(-0.01, 0.32, -0.16, 0.24, 0.07, 0.06, mDarkSteel, 0, 0.008);
    box(-0.01, 0.30, -0.085, 0.12, 0.09, 0.07, mEra, 0, 0.008);
    barrelX(0.24, 0.325, -0.16, 0.017, 0.36, mGunSteel, 0.015);
    barrelX(0.43, 0.325, -0.16, 0.026, 0.055, mDarkSteel, 0.019);

    // `125-мм` 2A46M-5 Barrel + Gunpowder-Sooted Bore Evacuator (`следы пороховой копоти на эжекторе`)
    box(0.38, 0.12, 0, 0.21, 0.15, 0.19, mSkirt, 0, 0.022);
    barrelX(0.74, 0.125, 0, 0.046, 0.64, mHull);
    for (const sx of [0.57, 0.73, 0.88]) barrelX(sx, 0.125, 0, 0.050, 0.018, mEdgeSteel);
    barrelX(1.03, 0.125, 0, 0.072, 0.26, mHull);
    barrelX(1.12, 0.125, 0, 0.074, 0.14, mSoot);
    barrelX(1.34, 0.125, 0, 0.044, 0.40, mHull);
    barrelX(1.50, 0.125, 0, 0.047, 0.11, mSoot);

    group = saved;
  }

  // 3. TRUE FACETED `3/4` STUDIO SCULPT OF `БТР-82А` (`apc1` — true sloped tumblehome boat hull, zero boxy side step!)
  function buildBtr82A() {
    const mHull = matArmor(0x4e593d, 0.26, 0.52, 0.008);
    const mTrim = matArmor(0x39422c, 0.28, 0.58, 0.007);
    const mTire = matArmor(0x181b1e, 0.06, 0.84, 0.012);

    // True 3D faceted BTR-82A boat hull built from 5 cross-section stations (sharp nose -> wide mid-chine -> sloped roof tumblehome -> stern!)
    const ringAt = (xB, yB, zB, xC, yC, zC, xT, yT, zT) => ({
      BL: [xB, yB, -zB], BR: [xB, yB, zB],
      CL: [xC, yC, -zC], CR: [xC, yC, zC],
      TL: [xT, yT, -zT], TR: [xT, yT, zT]
    });
    const st = [
      ringAt(-0.98, 0.28, 0.34, -1.04, 0.43, 0.45, -0.92, 0.64, 0.34), // 0: angled stern
      ringAt(-0.45, 0.22, 0.35, -0.45, 0.42, 0.47, -0.45, 0.65, 0.35), // 1: rear hull
      ringAt( 0.42, 0.22, 0.35,  0.42, 0.42, 0.47,  0.42, 0.65, 0.35), // 2: forward troop bay
      ringAt( 0.72, 0.24, 0.32,  0.76, 0.41, 0.44,  0.54, 0.65, 0.33), // 3: cab brow / nose break
      ringAt( 0.90, 0.31, 0.24,  1.08, 0.40, 0.28,  0.84, 0.51, 0.28)  // 4: sharp prow nose
    ];
    const hullQuads = [];
    for (let i = 0; i < st.length - 1; i++) {
      const a = st[i], b = st[i + 1];
      hullQuads.push([a.TL, b.TL, b.TR, a.TR]); // roof deck
      hullQuads.push([a.TR, b.TR, b.CR, a.CR]); // right sloped upper armor (+Z)
      hullQuads.push([a.CR, b.CR, b.BR, a.BR]); // right sloped lower tub (+Z)
      hullQuads.push([b.TL, a.TL, a.CL, b.CL]); // left sloped upper armor (-Z)
      hullQuads.push([b.CL, a.CL, a.BL, b.BL]); // left sloped lower tub (-Z)
      hullQuads.push([b.BL, a.BL, a.BR, b.BR]); // belly plate
    }
    const f = st[4], r = st[0];
    hullQuads.push([f.TL, f.CL, f.CR, f.TR]); // upper nose plate
    hullQuads.push([f.CL, f.BL, f.BR, f.CR]); // lower bow plate
    hullQuads.push([r.TR, r.CR, r.CL, r.TL]); // upper stern plate
    hullQuads.push([r.CR, r.BR, r.BL, r.CL]); // lower stern plate
    quadHullMesh(hullQuads, mHull);

    // Ribbed wave-deflector shield (`волноотражательный щиток`) on front nose struts
    box(0.99, 0.48, 0, 0.17, 0.022, 0.62, mTrim, 0.46, 0.005);
    for (const z of [-0.20, 0, 0.20]) box(0.94, 0.44, z, 0.10, 0.018, 0.022, mGunSteel, -0.35, 0.003);

    // Propped armored windshield shutters (`смотровые бронезаслонки`), periscopes, headlights, troop hatches & handrails!
    for (const s of [-1, 1]) {
      const ws = box(0.68, 0.57, s * 0.165, 0.16, 0.10, 0.21, mOpticBlue, 0.54, 0.005);
      void ws;
      box(0.71, 0.63, s * 0.165, 0.18, 0.022, 0.23, mTrim, 0.22, 0.005);
      for (let p = -1; p <= 1; p++) box(0.53, 0.662, s * 0.165 + p * 0.055, 0.044, 0.026, 0.040, mOpticBlue, 0, 0.003);
      ball(0.92, 0.43, s * 0.28, 0.020, 0.036, 0.036, matArmor(0xdfd5aa, 0.2, 0.3));
      ring(0.935, 0.43, s * 0.28, 0.040, 0.006, mDarkSteel).rotation.y = pi / 2;
      ring(1.06, 0.36, s * 0.19, 0.028, 0.010, mEdgeSteel).rotation.y = pi / 2;
      // Side troop escape hatch & firing ports on sloped upper tumblehome
      const hatch = box(-0.02, 0.53, s * 0.415, 0.28, 0.17, 0.024, mTrim, 0, 0.006);
      hatch.rotation.x = s * 0.46;
      for (const fx of [-0.46, 0.28]) {
        const fp = box(fx, 0.55, s * 0.40, 0.075, 0.052, 0.026, mDarkSteel, 0, 0.004);
        fp.rotation.x = s * 0.46;
      }
      curveTube([[-0.76, 0.62, s * 0.36], [-0.18, 0.62, s * 0.36]], 0.009, mGunSteel, 10, 6);
      box(-0.68, 0.652, s * 0.17, 0.34, 0.020, 0.24, mDarkSteel, 0, 0.004);
      box(-0.90, 0.60, s * 0.26, 0.18, 0.07, 0.11, mTrim, 0.22, 0.010);
    }

    // 4 Axles (8 Wheels) with Deep Herringbone/Chevron Treads (`ёлочный протектор`) & CTIS Hubs
    const axleXs = [-0.69, -0.25, 0.25, 0.69];
    for (let ai = 0; ai < 4; ai++) {
      const wx = axleXs[ai];
      const steer = ai >= 2 ? -0.10 : 0.0;
      for (const s of [-1, 1]) {
        const wGrp = new T.Group();
        wGrp.position.set(wx, 0.168, s * 0.445);
        wGrp.rotation.y = steer;
        group.add(wGrp);
        const saved = group; group = wGrp;
        cyl(0, 0, 0, 0.184, 0.184, 0.138, mTire, 32, pi / 2, 0, 0);
        cyl(0, 0, s * 0.058, 0.112, 0.112, 0.028, mHull, 24, pi / 2, 0, 0);
        cyl(0, 0, s * 0.076, 0.054, 0.054, 0.032, mTrim, 18, pi / 2, 0, 0);
        cyl(0, 0, s * 0.094, 0.024, 0.024, 0.022, mEdgeSteel, 14, pi / 2, 0, 0);
        for (let b = 0; b < 8; b++) {
          const ba = (b / 8) * pi * 2;
          ball(Math.cos(ba) * 0.082, Math.sin(ba) * 0.082, s * 0.074, 0.008, 0.008, 0.008, mEdgeSteel);
        }
        for (let t = 0; t < 16; t++) {
          const a = (t / 16) * pi * 2;
          const cx = Math.cos(a) * 0.185, cy = Math.sin(a) * 0.185;
          for (const hSide of [-1, 1]) {
            const lug = box(cx, cy, hSide * 0.034, 0.034, 0.020, 0.062, mRubber, a + pi / 2, 0.004);
            lug.rotation.x = hSide * 0.36;
          }
        }
        group = saved;
      }
    }

    // Bold `БППУ` Turret Module (`30-мм` `2А72`, coaxial `ПКТ`, `ТКН-4ГА` optic & `Туча` smoke bank)
    const bpGrp = new T.Group();
    bpGrp.position.set(0.16, 0.645, 0);
    bpGrp.rotation.y = 0.15;
    bpGrp.scale.setScalar(1.12);
    group.add(bpGrp);
    const saved = group; group = bpGrp;

    cyl(0, 0.075, 0, 0.22, 0.31, 0.15, mHull, 32);
    for (const s of [-1, 1]) {
      box(0.02, 0.18, s * 0.13, 0.20, 0.14, 0.055, mHull, 0.10, 0.010);
      for (let k = 0; k < 3; k++) {
        cyl(0.04 - k * 0.045, 0.14 + k * 0.018, s * 0.25, 0.020, 0.020, 0.115, mDarkSteel, 14, s * 0.14, 0, -0.52);
        ball(0.07 - k * 0.045, 0.18 + k * 0.018, s * 0.26, 0.021, 0.021, 0.021, mRubber);
      }
    }
    box(0.04, 0.24, 0, 0.32, 0.11, 0.18, mTrim, 0, 0.014);
    barrelX(0.32, 0.245, 0, 0.042, 0.28, mDarkSteel);
    for (let r = 0; r < 5; r++) barrelX(0.22 + r * 0.045, 0.245, 0, 0.048, 0.016, mGunSteel);
    barrelX(0.66, 0.245, 0, 0.023, 0.56, mGunSteel, 0.021);
    box(0.44, 0.278, 0, 0.32, 0.017, 0.018, mTrim, -0.10, 0.003);
    barrelX(0.97, 0.245, 0, 0.034, 0.09, mDarkSteel, 0.040);
    barrelX(0.28, 0.240, 0.11, 0.017, 0.26, mDarkSteel);
    box(0.08, 0.22, -0.19, 0.14, 0.11, 0.10, mHull, 0, 0.010);
    ball(0.152, 0.22, -0.19, 0.010, 0.034, 0.034, mOpticBlue);
    cyl(-0.18, 0.32, -0.18, 0.003, 0.007, 0.38, mDarkSteel, 8);

    group = saved;
  }

  // 4. `82-мм` MORTAR `2Б14 «ПОДНОС»` + FULL-SCALE KNEELING LOADER LOOKING DOWN OVER MUZZLE + AMMO CRATES (`mor1`, `mor2`)
  function buildMortar2B14(index) {
    const mTube    = matArmor(0x4a5539, 0.30, 0.50, 0.007);
    const mPlate   = matArmor(0x39412d, 0.34, 0.56, 0.009);
    const mUniform = matCloth(index === 2 ? 0x4d543b : 0x434d34, 0.88, 0.020);
    const mVest    = matCloth(0x4e583c, 0.85, 0.018);
    const mPouch   = matCloth(0x3c442e, 0.83, 0.016);
    const mBala    = matCloth(0x222723, 0.92, 0.022);
    const mBomb    = matArmor(0x586240, 0.26, 0.48, 0.006);

    function build82mmRound() {
      const rGrp = new T.Group();
      const prev = group; group = rGrp;
      const prof = [[0.018, -0.12], [0.048, -0.055], [0.056, 0.02], [0.050, 0.075], [0.020, 0.14]];
      addMesh(new T.LatheGeometry(prof.map((p) => new T.Vector2(...p)), 28), mBomb);
      for (let g = 0; g < 3; g++) cyl(0, 0.01 + g * 0.018, 0, 0.057, 0.057, 0.006, mCopper, 24);
      cyl(0, 0.162, 0, 0.008, 0.020, 0.045, mEdgeSteel, 18);
      cyl(0, -0.16, 0, 0.016, 0.016, 0.10, mGunSteel, 14);
      for (let f = 0; f < 6; f++) {
        const fa = (f / 6) * pi * 2;
        box(Math.cos(fa) * 0.026, -0.18, Math.sin(fa) * 0.026, 0.036, 0.060, 0.006, mPlate, 0, 0.001).rotation.y = -fa;
      }
      group = prev;
      return rGrp;
    }

    // ── A. Compact `2Б14 «Поднос»` Baseplate, `82-мм` Barrel (`muzzleY = 0.59 m`) & Bipod Carriage in Foreground ──
    const bx = -0.24, bz = 0.10;
    cyl(bx, 0.028, bz, 0.21, 0.25, 0.038, mPlate, 28);
    ball(bx, 0.056, bz, 0.058, 0.042, 0.058, mGunSteel);
    for (let r = 0; r < 6; r++) {
      const ra = (r / 6) * pi * 2;
      box(bx + Math.cos(ra) * 0.13, 0.042, bz + Math.sin(ra) * 0.13, 0.17, 0.020, 0.024, mGunSteel, 0, 0.004).rotation.y = -ra;
    }

    // 82mm mortar barrel tilted toward +X (`muzzleX = 0.13, muzzleY = 0.59` — right at the kneeling soldier's chest height!)
    const tiltZ = -0.58;
    const barrelLen = 0.65;
    const muzzleX = bx - Math.sin(tiltZ) * barrelLen;
    const muzzleY = 0.056 + Math.cos(tiltZ) * barrelLen;
    cyl((bx + muzzleX) * 0.5, (0.056 + muzzleY) * 0.5, bz, 0.055, 0.058, barrelLen, mTube, 32, 0, 0, tiltZ);
    cyl(muzzleX, muzzleY, bz, 0.061, 0.061, 0.034, mGunSteel, 28, 0, 0, tiltZ);
    cyl(muzzleX, muzzleY, bz, 0.045, 0.045, 0.038, mSoot, 24, 0, 0, tiltZ);
    for (let c = 0; c < 5; c++) {
      const t = 0.14 + c * 0.052;
      cyl(bx + (muzzleX - bx) * t, 0.056 + (muzzleY - 0.056) * t, bz, 0.064, 0.064, 0.011, mDarkSteel, 24, 0, 0, tiltZ);
    }

    // Bipod carriage (`двунога-лафет`), shock absorbers, elevation screw, traverse handwheel & MPM-44M optical sight!
    const colX = bx + (muzzleX - bx) * 0.60, colY = 0.056 + (muzzleY - 0.056) * 0.60;
    cyl(colX, colY, bz, 0.070, 0.070, 0.058, mGunSteel, 24, 0, 0, tiltZ);
    const yokeX = colX + 0.13, yokeY = colY - 0.07;
    for (const s of [-1, 1]) curveTube([[colX, colY, bz + s * 0.048], [yokeX, yokeY, bz + s * 0.042]], 0.015, mGunSteel, 8, 8);
    curveTube([[yokeX, yokeY + 0.04, bz], [yokeX + 0.03, 0.17, bz]], 0.020, mDarkSteel, 10, 10);
    for (const s of [-1, 1]) {
      curveTube([[yokeX + 0.01, 0.29, bz], [yokeX + 0.17, 0.02, bz + s * 0.28]], 0.017, mPlate, 10, 8);
      cyl(yokeX + 0.17, 0.018, bz + s * 0.28, 0.048, 0.056, 0.020, mGunSteel, 14);
    }
    ring(yokeX + 0.02, yokeY + 0.01, bz + 0.085, 0.040, 0.008, mEdgeSteel);
    box(colX - 0.02, colY + 0.07, bz + 0.09, 0.064, 0.088, 0.052, mDarkSteel, 0, 0.008);
    ball(colX + 0.016, colY + 0.088, bz + 0.105, 0.016, 0.016, 0.016, mOpticBlue);

    // ── B. Full-Scale Kneeling Mortar Crewman (`head top y = 0.86 m` ABOVE muzzle `0.59 m`!), Facing Camera/Muzzle in 3/4! ──
    const bombInHand = build82mmRound();
    bombInHand.position.set(muzzleX + 0.065, muzzleY + 0.105, bz);
    bombInHand.rotation.z = tiltZ;
    group.add(bombInHand);

    // Place crewman behind & slightly right of muzzle (`cx = 0.30, cz = -0.14`), facing front-left toward muzzle & viewer!
    const cx = 0.32, cz = -0.14;
    const mBoot = matArmor(0x171a1c, 0.10, 0.76);
    // Left leg bent forward (foot planted on ground), right knee kneeling on ground
    curveTube([[cx - 0.02, 0.28, cz + 0.10], [cx - 0.12, 0.22, cz + 0.22], [cx - 0.12, 0.04, cz + 0.22]], 0.062, mUniform, 14, 10);
    box(cx - 0.14, 0.032, cz + 0.24, 0.14, 0.055, 0.078, mBoot, 0, 0.012);
    curveTube([[cx + 0.04, 0.26, cz - 0.06], [cx + 0.06, 0.055, cz + 0.04], [cx + 0.22, 0.045, cz - 0.04]], 0.062, mUniform, 14, 10);
    box(cx + 0.25, 0.055, cz - 0.05, 0.065, 0.12, 0.076, mBoot, -0.2, 0.012);

    // Crewman Torso (`6Б45` body armor + pouches + pauldrons) & Helmeted Head (`6Б47` + unobstructed 6B50 visor + NVG mount)!
    const crewGrp = new T.Group();
    crewGrp.position.set(cx + 0.04, 0.44, cz - 0.02);
    crewGrp.rotation.set(0.04, -0.72, -0.10, 'YXZ');
    group.add(crewGrp);
    const saved = group; group = crewGrp;

    box(0, 0, 0, 0.21, 0.28, 0.26, mVest, 0, 0.038);
    for (const pz of [-0.065, 0, 0.065]) box(0.115, -0.02, pz, 0.046, 0.105, 0.058, mPouch, 0, 0.010);
    addMesh(new T.CylinderGeometry(0.092, 0.110, 0.060, 24, 1, false, pi * 0.75, pi * 1.50), mVest, 0.01, 0.155, 0);
    for (const s of [-1, 1]) {
      const pPad = box(0.0, 0.09, s * 0.155, 0.12, 0.11, 0.032, mVest, 0, 0.012);
      pPad.rotation.x = s * -0.30;
    }
    // Head looking toward muzzle with raised 6B47 brow (`0.43*pi`) so the reflective 6B50 goggles & NVG mount shine clearly!
    const hSub = new T.Group();
    hSub.position.set(0.02, 0.235, 0);
    hSub.rotation.z = -0.08;
    crewGrp.add(hSub);
    group = hSub;
    ball(0, 0, 0, 0.084, 0.092, 0.080, mBala);
    const cDome = addMesh(new T.SphereGeometry(0.104, 28, 20, 0, pi * 2, 0, pi * 0.43), mUniform, 0, 0.024, 0);
    cDome.scale.set(1.09, 1.0, 0.96);
    box(0.108, 0.064, 0, 0.022, 0.042, 0.044, mGunSteel, -0.2, 0.004); // NVG shroud
    addMesh(new T.CylinderGeometry(0.092, 0.092, 0.042, 28, 1, false, pi * 0.18, pi * 0.64), mPolymer, 0.014, 0.006, 0);
    addMesh(new T.CylinderGeometry(0.096, 0.096, 0.034, 28, 1, true, pi * 0.21, pi * 0.58), index === 2 ? mOpticGold : mOpticBlue, 0.014, 0.006, 0);
    for (const s of [-1, 1]) ball(-0.005, -0.006, s * 0.088, 0.026, 0.038, 0.020, mPolymer);

    group = saved;

    // Natural bent arms reaching forward BELOW chin sightline to cradle the 82mm bomb above the muzzle!
    curveTube([[cx + 0.11, 0.51, cz + 0.08], [cx + 0.03, 0.49, cz + 0.19], [muzzleX + 0.07, muzzleY + 0.06, bz + 0.04]], 0.045, mUniform, 16, 10);
    curveTube([[cx - 0.07, 0.51, cz - 0.10], [cx - 0.12, 0.52, cz - 0.02], [muzzleX + 0.04, muzzleY + 0.13, bz - 0.03]], 0.045, mUniform, 16, 10);
    ball(muzzleX + 0.08, muzzleY + 0.07, bz + 0.035, 0.032, 0.028, 0.030, mPolymer);
    ball(muzzleX + 0.05, muzzleY + 0.14, bz - 0.035, 0.032, 0.028, 0.030, mPolymer);

    // ── C. Stacked Military Ammo Crates (`укладка снарядных ящиков рядом`) with Open Lid & Ready 82mm Rounds! ──
    box(-0.34, 0.085, -0.22, 0.44, 0.15, 0.26, mWoodCrate, 0, 0.012);
    for (const kx of [-0.50, -0.18]) box(kx, 0.085, -0.22, 0.035, 0.158, 0.27, mDarkSteel, 0, 0.004);
    box(-0.32, 0.225, -0.24, 0.44, 0.13, 0.25, mWoodCrate, 0.02, 0.010);
    box(-0.32, 0.31, -0.35, 0.44, 0.022, 0.24, mWoodCrate, 0, 0.005).rotation.x = -0.95;
    for (let s = 0; s < 2; s++) {
      const spare = build82mmRound();
      spare.scale.setScalar(0.86);
      spare.position.set(-0.33, 0.28, -0.20 - s * 0.078);
      spare.rotation.z = -pi / 2;
      group.add(spare);
    }
  }

  // 5. PREDATORY `3/4` COMBAT STRIKE FPV QUADCOPTER (`fpv1`: `ПГ-7ВЛ` HEAT, `fpv2`: `ОФБЧ` Frag + Fiber Spool)
  function buildFpvStrikeDrone(index) {
    const mFrame    = matCarbon(0x20252b);
    const mArm      = matCarbon(0x1b2026);
    const mBell     = matMetal(0x262c33, 0.85, 0.26);
    const mStandoff = matMetal(index === 2 ? 0x3b7ea1 : 0xb2362e, 0.84, 0.26);
    const mLipo     = matArmor(0x1c222a, 0.18, 0.40);
    const mWarhead  = matArmor(index === 2 ? 0x4d5640 : 0x596540, 0.28, 0.46, 0.007);
    const mBlurDisc = new T.MeshStandardMaterial({
      color: 0xaabec9, metalness: 0.25, roughness: 0.20, transparent: true, opacity: 0.25, depthWrite: false, side: T.DoubleSide
    });
    const mBlurStreak = new T.MeshStandardMaterial({
      color: 0xdff0fc, metalness: 0.30, roughness: 0.14, transparent: true, opacity: 0.38, depthWrite: false, side: T.DoubleSide
    });
    const mBlade = new T.MeshStandardMaterial({
      color: 0x222830, metalness: 0.24, roughness: 0.32, transparent: true, opacity: 0.84, side: T.DoubleSide
    });

    box(0, 0.0, 0, 0.46, 0.024, 0.20, mFrame, 0, 0.006);
    box(0.02, 0.090, 0, 0.42, 0.022, 0.18, mFrame, 0, 0.006);
    for (const [sx, sz] of [[-0.16, -0.072], [-0.16, 0.072], [0.02, -0.075], [0.02, 0.075], [0.19, -0.068], [0.19, 0.068]]) {
      cyl(sx, 0.045, sz, 0.012, 0.012, 0.074, mStandoff, 12);
    }
    for (let p = 0; p < 3; p++) box(0.0, 0.024 + p * 0.020, 0, 0.15, 0.009, 0.15, matArmor(0x1f402d, 0.3, 0.4), 0, 0.002);
    cyl(-0.10, 0.036, 0.055, 0.020, 0.020, 0.050, mDarkSteel, 14, 0, 0, pi / 2);

    const armTips = [[0.37, 0.37], [0.37, -0.37], [-0.35, 0.39], [-0.35, -0.39]];
    armTips.forEach(([mx, mz], idx) => {
      const ang = Math.atan2(mz, mx);
      const len = Math.hypot(mx, mz);
      box(mx * 0.5, -0.004, mz * 0.5, len, 0.028, 0.060, mArm, 0, 0.006).rotation.y = -ang;
      cyl(mx, 0.012, mz, 0.060, 0.064, 0.016, mFrame, 24);
      for (let c = 0; c < 12; c++) {
        const ca = (c / 12) * pi * 2;
        cyl(mx + Math.cos(ca) * 0.036, 0.040, mz + Math.sin(ca) * 0.036, 0.012, 0.012, 0.034, mCopper, 10);
      }
      cyl(mx, 0.058, mz, 0.054, 0.056, 0.016, mBell, 24);
      for (let s = 0; s < 6; s++) {
        const sa = (s / 6) * pi * 2;
        box(mx + Math.cos(sa) * 0.050, 0.042, mz + Math.sin(sa) * 0.050, 0.012, 0.032, 0.014, mBell, 0, 0.002).rotation.y = -sa;
      }
      cyl(mx, 0.084, mz, 0.015, 0.019, 0.028, mEdgeSteel, 14);

      const propR = 0.248;
      const rotOff = idx * 0.72 + 0.35;
      cyl(mx, 0.070, mz, 0.027, 0.027, 0.018, mDarkSteel, 18);
      for (let b = 0; b < 3; b++) {
        const ba = rotOff + (b / 3) * pi * 2;
        const blade = box(mx + Math.cos(ba) * propR * 0.52, 0.072, mz + Math.sin(ba) * propR * 0.52, propR * 0.94, 0.005, 0.040, mBlade, 0, 0.002);
        blade.rotation.set(0.24, -ba, 0, 'YXZ');
      }
      addMesh(new T.CylinderGeometry(propR, propR, 0.003, 40), mBlurDisc, mx, 0.072, mz);
      for (let b = 0; b < 3; b++) {
        const sa = rotOff + (b / 3) * pi * 2 - 0.38;
        addMesh(new T.RingGeometry(0.038, propR * 0.98, 20, 1, sa, 0.44), mBlurStreak, mx, 0.074, mz, -pi / 2, 0, 0);
      }
    });

    // Top LiPo Battery on Strap + XT60 Leads
    box(-0.01, 0.148, 0, 0.26, 0.102, 0.140, mLipo, 0, 0.018);
    box(-0.01, 0.148, 0, 0.060, 0.110, 0.148, matCloth(0x2b3228), 0, 0.008);
    box(-0.01, 0.206, 0.03, 0.064, 0.012, 0.034, mEdgeSteel, 0, 0.002);
    box(-0.150, 0.132, 0.04, 0.034, 0.026, 0.038, matArmor(0xd8a024, 0.1, 0.4), 0, 0.004);
    curveTube([[-0.135, 0.132, 0.05], [-0.175, 0.09, 0.06], [-0.09, 0.04, 0.04]], 0.0075, matArmor(0xb42a24), 12, 6);
    curveTube([[-0.135, 0.132, 0.03], [-0.175, 0.08, 0.02], [-0.09, 0.04, 0.02]], 0.0075, mRubber, 12, 6);

    if (index === 2) {
      barrelX(-0.29, 0.03, 0, 0.058, 0.19, matArmor(0x3a434c, 0.35, 0.45));
      barrelX(-0.39, 0.03, 0, 0.028, 0.04, mEdgeSteel, 0.014);
    }
    curveTube([[-0.20, 0.09, 0], [-0.28, 0.22, 0]], 0.0085, mDarkSteel, 10, 6);
    cyl(-0.28, 0.238, 0, 0.025, 0.025, 0.046, matArmor(0x962c26, 0.2, 0.45), 16);

    // Front Gimbal FPV Camera
    for (const s of [-1, 1]) extrude([[0.17, -0.01], [0.255, -0.01], [0.265, 0.088], [0.19, 0.098]], 0.013, mFrame, s * 0.070, 0.002);
    const camGrp = new T.Group();
    camGrp.position.set(0.228, 0.044, 0);
    camGrp.rotation.z = 0.28;
    group.add(camGrp);
    const saved = group; group = camGrp;
    box(0, 0, 0, 0.076, 0.076, 0.086, mDarkSteel, 0, 0.010);
    barrelX(0.050, 0, 0, 0.038, 0.046, mRubber, 0.042);
    ring(0.073, 0, 0, 0.038, 0.0045, mEdgeSteel).rotation.y = pi / 2;
    ball(0.071, 0, 0, 0.015, 0.035, 0.035, mOpticBlue);
    ball(0.082, 0.012, 0.012, 0.003, 0.007, 0.007, mGlint);
    group = saved;

    // Prominent Underslung `ПГ-7ВЛ` HEAT Warhead (`fpv1`) / Ribbed `ОФБЧ` Frag Warhead (`fpv2`)
    if (index === 1) {
      const pgProfile = [
        [0.038, -0.35], [0.044, -0.14], [0.128, 0.02], [0.130, 0.09],
        [0.036, 0.31], [0.024, 0.37]
      ];
      addMesh(new T.LatheGeometry(pgProfile.map((p) => new T.Vector2(...p)), 36), mWarhead, 0.05, -0.142, 0, 0, 0, -pi / 2);
      barrelX(0.10, -0.142, 0, 0.131, 0.028, matArmor(0xc8bf96, 0.1, 0.6));
      barrelX(0.45, -0.142, 0, 0.024, 0.08, mEdgeSteel, 0.016);
      ring(0.505, -0.142, 0, 0.024, 0.0045, mCopper);
    } else {
      barrelX(0.03, -0.138, 0, 0.098, 0.46, mWarhead);
      for (let r = -4; r <= 4; r++) barrelX(0.03 + r * 0.046, -0.138, 0, 0.101, 0.013, mDarkSteel);
      barrelX(0.30, -0.138, 0, 0.096, 0.10, mWarhead, 0.034);
      barrelX(0.38, -0.138, 0, 0.026, 0.075, mEdgeSteel, 0.015);
      ring(0.435, -0.138, 0, 0.024, 0.0045, mCopper);
    }
    for (const cx of [-0.08, 0.11]) {
      const clampR = index === 1 ? (cx > 0 ? 0.128 : 0.058) : 0.102;
      ring(cx, -0.140, 0, clampR + 0.006, 0.012, mPolymer).rotation.y = pi / 2;
      box(cx, -0.058, 0, 0.046, 0.095, 0.125, mPolymer, 0, 0.006);
    }
  }

  // 6. THREE-AXLE ARMORED EW COMPLEX VEHICLE (`ew1` — `РЭБ`)
  function buildEwComplexVehicle() {
    const mHull   = matArmor(0x4c563b, 0.26, 0.54, 0.008);
    const mTrim   = matArmor(0x363e2a, 0.28, 0.60, 0.007);
    const mTire   = matArmor(0x181b1e, 0.06, 0.84, 0.012);
    const mRadome = matArmor(0x6b735f, 0.18, 0.46, 0.006);

    box(-0.04, 0.22, 0, 1.80, 0.20, 0.82, mTrim, 0, 0.022);
    box(0.92, 0.21, 0, 0.14, 0.15, 0.90, mDarkSteel, 0, 0.018);
    for (const s of [-1, 1]) ring(0.99, 0.21, s * 0.25, 0.032, 0.010, mEdgeSteel).rotation.y = pi / 2;

    // Armored hood with radiator louvers & caged headlights
    extrude([[0.36, 0.30], [0.92, 0.30], [0.90, 0.53], [0.40, 0.61]], 0.82, mHull, 0, 0.016);
    box(0.912, 0.415, 0, 0.036, 0.17, 0.44, mSoot, 0, 0.006);
    for (let i = 0; i < 7; i++) box(0.930, 0.348 + i * 0.022, 0, 0.022, 0.011, 0.40, mGunSteel, 0, 0.002);
    for (let i = 0; i < 5; i++) box(0.50 + i * 0.068, 0.58 - i * 0.012, 0, 0.034, 0.015, 0.48, mSoot, -0.16, 0.003);
    for (const s of [-1, 1]) {
      ball(0.915, 0.415, s * 0.31, 0.018, 0.044, 0.044, matArmor(0xe2d8ae, 0.2, 0.25));
      ring(0.928, 0.415, s * 0.31, 0.048, 0.007, mDarkSteel).rotation.y = pi / 2;
      for (let g = -1; g <= 1; g++) box(0.935, 0.415 + g * 0.023, s * 0.31, 0.008, 0.006, 0.096, mDarkSteel);
    }

    // Two-leaf ballistic windshield cab + sun visor
    extrude([[-0.06, 0.32], [0.45, 0.32], [0.45, 0.59], [0.33, 0.84], [-0.06, 0.84]], 0.84, mHull, 0, 0.016);
    for (const s of [-1, 1]) {
      box(0.405, 0.705, s * 0.19, 0.024, 0.18, 0.32, mOpticBlue, 0.42, 0.005);
      box(0.432, 0.675, s * 0.17, 0.008, 0.115, 0.008, mSoot, 0.42);
      box(0.17, 0.695, s * 0.424, 0.29, 0.155, 0.022, mOpticBlue, 0, 0.005);
      box(0.35, 0.685, s * 0.505, 0.036, 0.13, 0.060, mDarkSteel, 0, 0.008);
      curveTube([[0.35, 0.75, s * 0.42], [0.35, 0.75, s * 0.50], [0.35, 0.62, s * 0.50], [0.35, 0.62, s * 0.42]], 0.008, mDarkSteel, 12, 6);
    }
    box(0.412, 0.705, 0, 0.036, 0.195, 0.048, mHull, 0.42, 0.005);
    box(0.378, 0.828, 0, 0.14, 0.026, 0.85, mTrim, -0.14, 0.006);

    // Rear EW Shelter Module + Wheel Arches + Cooling Louvers
    extrude([[-0.92, 0.32], [-0.04, 0.32], [-0.04, 0.85], [-0.85, 0.85], [-0.92, 0.75]], 0.86, mHull, 0, 0.018);
    const ewAxles = [-0.60, -0.12, 0.58];
    for (const s of [-1, 1]) {
      for (const wx of ewAxles) {
        box(wx, 0.335, s * 0.445, 0.39, 0.045, 0.095, mTrim, 0, 0.008);
        box(wx - 0.195, 0.26, s * 0.445, 0.045, 0.16, 0.095, mTrim, -0.36, 0.006);
        box(wx + 0.195, 0.26, s * 0.445, 0.045, 0.16, 0.095, mTrim, 0.36, 0.006);
      }
      box(-0.48, 0.60, s * 0.436, 0.56, 0.25, 0.024, mTrim, 0, 0.008);
      for (let i = 0; i < 8; i++) box(-0.72 + i * 0.068, 0.60, s * 0.448, 0.036, 0.20, 0.014, mSoot, 0, 0.002);
    }

    for (let ai = 0; ai < 3; ai++) {
      const wx = ewAxles[ai];
      for (const s of [-1, 1]) {
        cyl(wx, 0.148, s * 0.425, 0.195, 0.195, 0.145, mTire, 30, pi / 2, 0, 0);
        cyl(wx, 0.148, s * 0.500, 0.115, 0.115, 0.026, mTrim, 22, pi / 2, 0, 0);
        cyl(wx, 0.148, s * 0.516, 0.052, 0.052, 0.024, mEdgeSteel, 16, pi / 2, 0, 0);
        for (let t = 0; t < 16; t++) {
          const a = (t / 16) * pi * 2;
          box(wx + Math.cos(a) * 0.196, 0.148 + Math.sin(a) * 0.196, s * 0.425, 0.034, 0.022, 0.138, mRubber, a + pi / 2, 0.004);
        }
      }
    }

    // Deployed Telescopic Mast with Phased-Array Grids & Parabolic Jammer Radomes
    box(-0.44, 0.89, 0, 0.48, 0.09, 0.52, mTrim, 0, 0.014);
    cyl(-0.44, 1.02, 0, 0.064, 0.072, 0.22, mDarkSteel, 18);
    cyl(-0.44, 1.22, 0, 0.048, 0.052, 0.24, mGunSteel, 18);
    cyl(-0.44, 1.42, 0, 0.034, 0.038, 0.22, mEdgeSteel, 16);
    for (const s of [-1, 1]) curveTube([[-0.44, 0.90, s * 0.20], [-0.44, 1.14, s * 0.055]], 0.014, mDarkSteel, 8, 6);

    const mastHead = new T.Group();
    mastHead.position.set(-0.44, 1.48, 0);
    mastHead.rotation.set(0, 0.26, -0.08);
    group.add(mastHead);
    const saved = group; group = mastHead;

    box(0, 0, 0, 0.10, 0.08, 0.76, mDarkSteel, 0, 0.010);
    for (const s of [-1, 1]) {
      const pz = s * 0.26;
      box(0.02, 0.04, pz, 0.075, 0.35, 0.25, mRadome, 0, 0.012);
      box(0.060, 0.04, pz, 0.016, 0.30, 0.21, mDarkSteel, 0, 0.004);
      for (let r = -2; r <= 2; r++) box(0.070, 0.04 + r * 0.058, pz, 0.008, 0.010, 0.20, mEdgeSteel);
      for (let c = -2; c <= 2; c++) box(0.070, 0.04, pz + c * 0.044, 0.008, 0.29, 0.010, mEdgeSteel);
    }
    const dishProfile = [[0.00, 0.00], [0.07, 0.012], [0.13, 0.042], [0.18, 0.088], [0.19, 0.104]];
    addMesh(new T.LatheGeometry(dishProfile.map((p) => new T.Vector2(...p)), 28), mRadome, 0.05, 0.06, 0, 0, 0, -pi / 2);
    ball(0.115, 0.06, 0, 0.080, 0.098, 0.098, mRadome);
    ring(0.148, 0.06, 0, 0.184, 0.010, mEdgeSteel).rotation.y = pi / 2;

    group = saved;
    for (const s of [-1, 1]) {
      cyl(-0.16, 0.96, s * 0.28, 0.048, 0.056, 0.18, mTrim, 18);
      ball(-0.16, 1.07, s * 0.28, 0.056, 0.072, 0.056, mRadome);
      cyl(-0.80, 1.14, s * 0.34, 0.003, 0.007, 0.56, mDarkSteel, 8);
    }
  }

  function buildPortrait(type, index) {
    if (type === 'ass' || type === 'inf') {
      buildInfantryBust(type, index);
      const yaw = type === 'ass'
        ? (index === 1 ? -0.76 : index === 2 ? -0.62 : -0.88)
        : (index === 1 ? -0.74 : -0.60);
      group.rotation.set(0.09, yaw, index === 3 ? -0.03 : 0.02, 'ZXY');
    } else if (type === 'tnk') {
      buildT72B3(index);
      group.rotation.set(0.32, index === 2 ? -0.78 : -0.92, 0.02, 'ZXY');
    } else if (type === 'apc') {
      buildBtr82A();
      group.rotation.set(0.31, -0.86, 0.02, 'ZXY');
    } else if (type === 'mor') {
      buildMortar2B14(index);
      group.rotation.set(0.27, index === 2 ? -0.64 : -0.86, 0.02, 'ZXY');
    } else if (type === 'fpv') {
      buildFpvStrikeDrone(index);
      group.rotation.set(index === 2 ? 0.56 : 0.50, index === 2 ? -0.74 : -0.92, index === 2 ? -0.10 : -0.05, 'ZXY');
    } else if (type === 'ew') {
      buildEwComplexVehicle();
      group.rotation.set(0.30, -0.88, 0.02, 'ZXY');
    }
  }

  // First append the 15 untouched approved `item_*.webp` icons onto the contact sheet directly from disk
  for (const k of itemKeys) {
    const fig = document.createElement('figure');
    const img = new Image();
    img.src = `/hud/item_${k}.webp`;
    fig.append(img, k);
    document.body.append(fig);
    await img.decode();
  }

  // Multi-step SSAA downsampler (`1024 -> 320 -> 160`)
  const midCv = document.createElement('canvas');
  midCv.width = midCv.height = 320;
  const midCtx = midCv.getContext('2d');
  midCtx.imageSmoothingEnabled = true;
  midCtx.imageSmoothingQuality = 'high';

  const outCv = document.createElement('canvas');
  outCv.width = outCv.height = 160;
  const outCtx = outCv.getContext('2d', { willReadFrequently: true });
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';

  const out = {};
  for (const [name, type, index] of portraitSpecs) {
    group = new T.Group();
    scene.add(group);
    buildPortrait(type, index);

    const bounds = new T.Box3().setFromObject(group, true);
    const center = bounds.getCenter(new T.Vector3());
    const size = bounds.getSize(new T.Vector3());
    group.position.sub(center);

    const isInf = type === 'ass' || type === 'inf';
    const fill = isInf ? 1.03 : type === 'fpv' ? 0.99 : (type === 'tnk' || type === 'apc') ? 0.96 : 0.95;
    if (isInf) group.position.y -= size.y * 0.012;
    camera.zoom = (2 * fill) / Math.max(size.x, size.y);
    camera.updateProjectionMatrix();

    renderer.render(scene, camera);
    midCtx.clearRect(0, 0, 320, 320);
    midCtx.drawImage(renderer.domElement, 0, 0, 320, 320);
    outCtx.clearRect(0, 0, 160, 160);
    outCtx.drawImage(midCv, 0, 0, 160, 160);

    const fig = document.createElement('figure');
    const img = new Image();
    const id = `portrait_${name}`;
    out[id] = img.src = outCv.toDataURL('image/webp', 0.92);
    fig.append(img, name);
    document.body.append(fig);
    await img.decode();

    scene.remove(group);
    group.traverse((o) => o.geometry?.dispose());
  }

  renderer.dispose();
  return out;
}

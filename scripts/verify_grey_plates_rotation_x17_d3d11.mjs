#!/usr/bin/env node
// Astra final 1 — live Bakhmut movement, rotation and eastern street boundary.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('Not Found');
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

let browser = null;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    pageErrors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID')) {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      consoleErrors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate((seed) => {
    window.__gzFastAutoBattle = false;
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      aiDifficulty: 'hard',
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 202616);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.evaluate(() => {
    const hardBtn = document.querySelector('[data-diff="hard"], [data-difficulty="hard"], #pst-diff-hard');
    if (hardBtn) hardBtn.click();
  });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10,
    null,
    { timeout: 30000 }
  );

  // Dismiss tactical briefing if open, align Overview camera, and wait for ХОД 1 banner fade-out
  await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    if (R.flyover?.active) R.flyover.cancel();
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront?.(L.state, true);
  });
  await page.mouse.move(10, 10);
  await new Promise((r) => setTimeout(r, 2200));


  const frame = async (count = 4) => page.evaluate(async n => {
    for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
  }, count);

  const setup = await page.evaluate(async () => {
    const L = window.__gzLoop, S = L.state, R = L.renderer.renderer3d;
    const gl = R.gl, dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
    const { MeshBuilder3D } = await import('./src/view/engine3d/meshBuilder.js');
    const { emitAvenueBarrierNet3D, EAST_PO2_X } = await import('./src/view/engine3d/terrain3dMeshes.js');
    const walls = [new MeshBuilder3D(), new MeshBuilder3D()];
    emitAvenueBarrierNet3D(...walls, EAST_PO2_X);
    const westFaces = walls.map(mb => {
      let min = Infinity;
      for (let i = 0; i < mb.data.length; i += 11) min = Math.min(min, mb.data[i]);
      return min;
    });
    const find = (type, x) => S.units.find(u => u.team === 'player' && u.typeId === type && u.x === x).uid;
    return { gpu, wallX: EAST_PO2_X, westFaces,
      maxOverhangIntoWalkableM: Math.max(0, S.width * 2 - Math.min(...westFaces)),
      a: find('ass', 10), b: find('tnk', 10), east: find('ass', 15), hq: find('hq_bunker', 8) };
  });
  console.log('Scene', setup);
  assert.match(setup.gpu, /ANGLE.*GTX 1080 Ti.*Direct3D11/i);
  assert.ok(setup.wallX >= 36.26 && setup.wallX <= 36.36);
  assert.ok(setup.westFaces.every(x => Number.isFinite(x) && x > 36 && x < setup.wallX));
  assert.equal(setup.maxOverhangIntoWalkableM, 0);

  const select = async uid => {
    await page.mouse.move(10, 10);
    await page.evaluate(uid => {
      const L = window.__gzLoop;
      L.selectUnitById(uid);
      if (L.isSquadCamActive()) L.exitSquadCam(true);
      L.renderer.alignCamera3DToFront(L.state, true);
    }, uid);
    await frame(25);
  };
  const point = async (x, y) => page.evaluate(([x, y]) => {
    const L = window.__gzLoop, R = L.renderer.renderer3d;
    const p = R.projectTileToScreen(L.state, x, y, 0.06);
    const box = R.canvas.getBoundingClientRect();
    return [box.left + p.x, box.top + p.y];
  }, [x, y]);
  const hover = async (x, y) => {
    await page.mouse.move(...await point(x, y));
    await frame(8);
    return page.evaluate(() => {
      const L = window.__gzLoop, R = L.renderer.renderer3d;
      return [L.state.hoverTile?.x, L.state.hoverTile?.y, R._lastCircularHoverReticle3DActive];
    });
  };
  const stats = async uid => page.evaluate(uid => {
    const L = window.__gzLoop, u = L.state.units.find(u => u.uid === uid);
    const el = document.querySelector('#hud6a-squad-strip [data-uid="' + uid + '"] .hud6a-sq-plaque');
    return { pos: [u.x, u.y], ap: u.ap, spent: u.moveApSpent, label: el.textContent };
  }, uid);

  await select(setup.a);
  const fixture = await page.evaluate(async ({ a, b, hq }) => {
    const L = window.__gzLoop, S = L.state;
    const units = await import('./src/core/units.js');
    const map = await import('./src/core/map.js');
    const get = uid => S.units.find(u => u.uid === uid);
    const A = get(a), B = get(b);
    const atSpawn = units.canSwapUnits(S, A, B);
    // The stock deployment is (10,10). Walk to the requested (9,11) and
    // begin a fresh player turn there without altering the scenario roster.
    const moved = units.moveUnit(S, A, 9, 11);
    if (A.x !== 9 || A.y !== 11) throw Error('Cannot stage ШТ-2: ' + JSON.stringify(moved));
    const exhausted = units.canSwapUnits(S, A, B).ok;
    units.startTeamTurn(S, 'player');
    L._recomputeHighlights();
    L.ui.updateHud(S, L.uiState);
    const route = S.highlights.move.find(m => m.swapUnitId === b);
    const hqUnit = get(hq);
    const walls = JSON.parse(JSON.stringify(S));
    const testA = walls.units.find(u => u.uid === a), testB = walls.units.find(u => u.uid === b);
    const blocked = () => !units.canSwapUnits(walls, testA, testB).ok &&
      !units.getMovementOptions(walls, testA).swaps.some(m => m.swapUnitId === b);
    testB.moveApSpent = testB.maxMoveAp;
    const noReply = blocked();
    testB.moveApSpent = 0;
    walls.grid[testA.y][testA.x].type = 'building';
    const armorCannotEnter = blocked();
    walls.grid[testA.y][testA.x].type = 'road';
    walls.grid[11][10].sealedRubble = walls.grid[12][9].sealedRubble = true;
    const noCornerCut = blocked();
    const plain = map.getReachableTiles(S, A);
    return { atSpawn: atSpawn.ok, exhausted, route, noReply, armorCannotEnter, noCornerCut,
      hqBlocked: hqUnit.x === 8 && hqUnit.y === 13 && !units.canSwapUnits(S, A, hqUnit).ok &&
        !map.getReachableTiles(S, hqUnit).length && !S.highlights.move.some(m => m.x === 8 && m.y === 13),
      ordinaryMoveBlocked: !plain.some(t => t.x === B.x && t.y === B.y) };
  }, setup);
  console.log('Rotation rules', fixture);
  assert.ok(fixture.atSpawn && !fixture.exhausted && fixture.hqBlocked && fixture.ordinaryMoveBlocked);
  assert.ok(fixture.noReply && fixture.armorCannotEnter && fixture.noCornerCut);
  assert.equal(fixture.route.cost, 2);
  assert.equal(fixture.route.path.length, 3);
  fixture.route.path.slice(1).forEach((p, i) => {
    const prev = fixture.route.path[i];
    assert.equal(Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y), 1);
  });

  // Exercise both directions on a clear lane in isolated copies of the live
  // state. Check the minimum reply budget, three-step boundary and repeat lock.
  const pairs = await page.evaluate(async () => {
    const units = await import('./src/core/units.js');
    const { cloneState } = await import('./src/core/state.js');
    const S = window.__gzLoop.state;
    const runs = [];
    for (const [left, right] of [['ass', 'tnk'], ['ass', 'apc'], ['ass', 'inf'],
      ['tnk', 'apc'], ['mor', 'fpv'], ['mor', 'ew']]) {
      for (const [typeA, typeB] of [[left, right], [right, left]]) {
        const copy = cloneState(S);
        const find = type => copy.units.find(u => u.alive && u.team === 'player' && u.typeId === type);
        const A = find(typeA), B = find(typeB);
        copy.units = [A, B];
        Object.assign(A, { x: 2, y: 11 });
        Object.assign(B, { x: 6, y: 11, moveApSpent: B.maxMoveAp - 1, ap: 1 });
        for (let x = 2; x <= 6; x++) {
          Object.assign(copy.grid[11][x], { type: 'road', hasWreck: false, hasBarricade: false });
        }
        const steps = Math.min(3, A.maxMoveAp);
        const tooFar = units.canSwapUnits(copy, A, B).ok;
        B.x = A.x + steps;
        const offered = units.getMovementOptions(copy, A).swaps.some(m => m.swapUnitId === B.uid);
        const ap = A.ap;
        const result = units.swapUnits(copy, A, B);
        if (tooFar || !offered || !result.ok || A.ap !== ap - steps || A.moveApSpent !== steps ||
            B.ap !== 0 || B.moveApSpent !== B.maxMoveAp || A.x !== 2 + steps || B.x !== 2 ||
            units.canSwapUnits(copy, A, B).reason !== 'already_swapped') {
          throw Error('Unexpected rotation ' + typeA + '/' + typeB + ': ' + JSON.stringify(result));
        }
        runs.push([typeA, typeB, steps]);
      }
    }
    return runs;
  });
  assert.equal(pairs.length, 12);
  console.log('Rotation directions', pairs.length);

  const hud = await page.evaluate(uid => {
    const L = window.__gzLoop;
    const card = id => document.querySelector('#hud6a-squad-strip [data-uid="' + id + '"] .hud6a-sq-plaque');
    const cards = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-plaque')];
    const ru = cards.map(el => el.textContent);
    const clip = () => cards.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent);
    const overflow = clip();
    L.ui.toggleSquadDossier(uid);
    const kpi = document.querySelector('#hud6a-dossier .hud6a-dos-kpi:nth-child(2) .hud6a-dos-kpi-val');
    const dossier = kpi.textContent;
    if (kpi.scrollWidth > kpi.clientWidth + 1) overflow.push('dossier');
    L.ui.closeSquadDossier();
    L.toggleLanguage();
    const en = card(uid).textContent;
    overflow.push(...clip());
    L.toggleLanguage();
    return { ru, en, dossier, overflow };
  }, setup.a);
  console.log('HUD', hud);
  assert.equal(hud.en, 'MOVE 3/3 • CMB 2');
  assert.equal(hud.dossier, 'ХОД 3/3 • БОЙ 2');
  assert.ok(hud.ru.every(t => !/100%|5\/5 ОД/.test(t)));
  assert.ok(hud.ru.includes('ХОД 2/2 • БОЙ 3'));
  assert.equal(hud.ru.filter(t => t === 'ХОД 3/3 • БОЙ 3').length, 3);
  assert.deepEqual(hud.overflow, []);
  const before = await stats(setup.a);
  assert.equal(before.label, 'ХОД 3/3 • БОЙ 2');
  assert.deepEqual(await hover(9, 11), [9, 11, false]);
  await page.mouse.click(...await point(9, 11));
  await frame();
  assert.deepEqual(await stats(setup.a), before);
  assert.deepEqual(await hover(9, 12), [9, 12, true]);
  // Sample the actual screenshot as well as every packed vertex. A green tint,
  // a thin outline or an occluding wall can otherwise pass a geometry-only check.
  const capture = async (name, open, covered) => {
    const png = await page.screenshot({ path: path.join(REFS_DIR, name + '_d3d11.png') });
    const audit = await page.evaluate(async ({ data, open, covered }) => {
      const L = window.__gzLoop, S = L.state, R = L.renderer.renderer3d;
      const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const { width, height } = bitmap;
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const rgb = (x, y) => {
        const p = R.projectTileToScreen(S, x, y, 0.06);
        const i = (Math.floor(p.y) * width + Math.floor(p.x)) * 4;
        return [pixels[i], pixels[i + 1], pixels[i + 2]];
      };
      const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const buf = R._lastTerrainGridVertsSnapshot;
      const cells = {}, palette = new Set();
      for (let i = 0; i < buf.length; i += 11) {
        const x = buf[i], z = buf[i + 2];
        const id = Math.floor(x / 2) + ',' + Math.floor(z / 2);
        const cell = cells[id] ??= [Infinity, Infinity, -Infinity, -Infinity];
        cell[0] = Math.min(cell[0], x);
        cell[1] = Math.min(cell[1], z);
        cell[2] = Math.max(cell[2], x);
        cell[3] = Math.max(cell[3], z);
        palette.add([6, 7, 8, 10].map(k => Math.round(buf[i + k] * 100)).join(','));
      }
      let maxEdgeLuma = 0, edges = 0;
      const medians = [];
      for (const [x, y] of open) {
        const samples = [];
        for (let i = -8; i <= 8; i++) {
          for (let j = -8; j <= 8; j++) samples.push(rgb(x + i / 23, y + j / 23));
        }
        medians.push([0, 1, 2].map(k => samples.map(v => v[k]).sort((a, b) => a - b)[144]));
        for (let i = -20; i <= 20; i++) {
          const t = i / 44;
          for (const d of [-0.49, -0.48, -0.47, 0.47, 0.48, 0.49]) {
            maxEdgeLuma = Math.max(maxEdgeLuma, luma(rgb(x + d, y + t)), luma(rgb(x + t, y + d)));
            edges += 2;
          }
        }
      }
      const visibleCorners = covered.map(([x, y]) => {
        const offsets = [-0.41, 0.41];
        return offsets.flatMap(i => offsets.map(j => luma(rgb(x + i, y + j)))).filter(v => v > 50).length;
      });
      const x17Scan = [];
      if (cells['17,11']) {
        for (let i = -46; i <= 46; i++) {
          x17Scan.push(luma(rgb(17 + i / 100, 11)));
        }
      }
      return { width, height, palette: [...palette], medians, maxEdgeLuma, edges, visibleCorners,
        tiles: Object.keys(cells).length, x17MinLuma: x17Scan.length ? Math.min(...x17Scan) : null, x17Samples: x17Scan.length,
        bounds: [...open, ...covered].map(p => cells[p.join(',')]),
        roadArrows: R._roadMoveArrowCount, border: R._lastMoveTileBorderRingAlpha,
        perimeter: R.cache._map.get('ov:movePerim')?.count ?? 0,
        hqPlate: !!cells['8,13'], vertices: buf.length / 11, uploaded: R.cache._map.get('terrain:grid')?.count };
    }, { data: png.toString('base64'), open, covered });
    const { bounds, ...summary } = audit;
    console.log(name, summary);
    assert.deepEqual([audit.width, audit.height], [1920, 1080]);
    assert.deepEqual(audit.palette, ['55,58,61,27']);
    assert.equal(audit.vertices, audit.uploaded);
    assert.equal(audit.roadArrows, 0);
    assert.equal(audit.border, 0);
    assert.equal(audit.perimeter, 0);
    assert.equal(audit.hqPlate, false);
    assert.ok(audit.maxEdgeLuma <= 180);
    for (const [r, g, b] of audit.medians) {
      assert.ok(r > 50 && Math.abs(g - r) <= 8 && Math.abs(b - g) <= 10, 'Plate RGB ' + [r, g, b]);
    }
    assert.ok(audit.visibleCorners.every(n => n >= 1));
    [...open, ...covered].forEach(([x, y], i) => {
      const expected = [2*x + .035, 2*y + .035, 2*x + 1.965, 2*y + 1.965];
      assert.ok(bounds[i] && expected.every((n, k) => Math.abs(bounds[i][k] - n) < 0.0001),
        'Incomplete plate at ' + [x, y]);
    });
    return audit;
  };
  await capture('fin1_uniform_grey_plates_rotation',
    [[7, 11], [8, 11], [8, 12], [11, 12]], [[9, 11], [10, 12]]);
  assert.deepEqual(await hover(10, 12), [10, 12, true]);
  await page.mouse.click(...await point(10, 12));
  await frame(5);
  const sync = await page.evaluate(({ a, b }) => {
    const R = window.__gzLoop.renderer.renderer3d;
    return [a, b].map(id => {
      const m = R._unitMarches.get(id);
      return m && [m.isSwap, m.durationMs, m.elapsed, m.path.length];
    });
  }, setup);
  console.log('Swap animation', sync);
  assert.ok(sync[0]?.[0] && sync[0][2] > 0 && sync[0][3] === 3);
  assert.deepEqual(sync[0], sync[1]);
  const settled = async ids => page.waitForFunction(ids =>
    ids.every(id => !window.__gzLoop.renderer.renderer3d._unitMarches.has(id)), ids, { timeout: 12000 });
  await settled([setup.a, setup.b]);
  assert.deepEqual(await stats(setup.a), { pos: [10, 12], ap: 3, spent: 2, label: 'ХОД 1/3 • БОЙ 2' });
  assert.deepEqual(await stats(setup.b), { pos: [9, 11], ap: 5, spent: 1, label: 'ХОД 2/3 • БОЙ 3' });

  await select(setup.east);
  assert.deepEqual(await hover(16, 11), [16, 11, true]);
  const east = await capture('fin1_east_x17_full_tile_po2',
    [[16, 10], [17, 10], [15, 11], [17, 11], [16, 12]], [[15, 10]]);
  assert.equal(east.x17Samples, 93);
  assert.ok(east.x17MinLuma > 50, 'Occluded eastern tile');
  const perf = await page.evaluate(async () => {
    const L = window.__gzLoop, R = L.renderer.renderer3d, gl = R.gl;
    const names = new Map();
    for (const [name, entry] of R.cache._map) names.set(entry.buf, name);
    let staticDrawCount = 0;
    const draw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const key = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
      if (key.startsWith('bldg:') || (key.startsWith('terrain:') && key !== 'terrain:solidGroundDepth')) {
        staticDrawCount++;
      }
      return draw.apply(this, args);
    };
    try { L.renderer.render(L.state, L.uiState); }
    finally { gl.drawArrays = draw; }
    const dt = [];
    let last;
    for (let i = 0; i < 200; i++) {
      const now = await new Promise(requestAnimationFrame);
      if (i >= 40) dt.push(now - last);
      last = now;
    }
    dt.sort((a, b) => a - b);
    return { staticDrawCount, frames: dt.length, p95FrameMs: +dt[Math.ceil(dt.length * .95) - 1].toFixed(3) };
  });
  console.log('Overview', perf);
  await page.mouse.click(...await point(17, 11));
  await page.waitForFunction(uid => window.__gzLoop.state.units.find(u => u.uid === uid).moved, setup.east, { timeout: 8000 });
  await settled([setup.east]);
  await frame(15);
  const after = await stats(setup.east);
  console.log('After three steps', after);
  assert.deepEqual(after, { pos: [17, 11], ap: 2, spent: 3, label: 'ХОД 0/3 • БОЙ 2' });
  assert.equal(perf.staticDrawCount, 64);
  assert.ok(perf.p95FrameMs <= 16.8);
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(consoleErrors, []);
  console.log('PASS — grey plates, tactical rotation, x=17, movement and combat HUD.');
} finally {
  await browser?.close();
  server.close();
}

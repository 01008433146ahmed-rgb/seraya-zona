// Bakhmut west street. One Chromium instance, actual WebGL buffers and HUD input.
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

  await page.addInitScript(() => {
    window.__staticVboArrays = new WeakMap();
    for (const api of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const orig = api.prototype.bufferData;
      api.prototype.bufferData = function (target, data, usage, ...rest) {
        if (target === this.ARRAY_BUFFER && data instanceof Float32Array && usage === this.STATIC_DRAW) {
          const b = this.getParameter(this.ARRAY_BUFFER_BINDING);
          if (b) window.__staticVboArrays.set(b, data.slice());
        }
        return orig.call(this, target, data, usage, ...rest);
      };
    }
  });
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
  const wait = ms => page.waitForTimeout(ms);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-1"]');
  await page.evaluate(async () => {
    const L = window.__gzLoop, S = L.state, R = L.renderer.renderer3d;
    if (L.isSquadCamActive()) L.exitSquadCam(true);
    L.renderer.alignCamera3DToFront(S, true);
    const squad = S.units.find(u => u.uid === S.selectedUnitId);
    if (squad?.typeId !== 'ass' || squad.x !== 2 || squad.y !== 10) throw Error('ШТ-1');
    Object.assign(window, {L, S, R, squad, map: await import('./src/core/map.js'), units: await import('./src/core/units.js')});
  });
  await wait(950);
  const geometry = await page.evaluate(() => {
    const gl = R.gl, names = new Map();
    for (const [name, entry] of R.cache._map) names.set(entry.buf, name);
    const original = gl.drawArrays;
    const draws = {}, widths = {};
    const armor = S.units.filter(u => u.team === 'player' && ['tnk','apc'].includes(u.typeId));
    const modelUniforms = new Map();
    const fused = new Map();
    for (const u of armor) {
      const cache = R._unitWorldMatsCache.get(u.uid);
      for (let i=0; i < (cache?.fusedGroupCount || 0); i++) {
        const group = cache.fusedGroups[i];
        fused.set(group.vboEntry.buf, {u, v:group.cpuBuf});
      }
    }
    let staticDrawCount = 0;
    gl.drawArrays = function (...args) {
      const buffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      const key = names.get(buffer) || '';
      const group = fused.get(buffer);
      if (group || /^rig:(tnk|apc):/.test(key)) {
        const program = gl.getParameter(gl.CURRENT_PROGRAM);
        if (!modelUniforms.has(program)) modelUniforms.set(program, gl.getUniformLocation(program, 'uModel'));
        const model = gl.getUniform(program, modelUniforms.get(program));
        const u = group?.u || armor.find(u => u.typeId === key.split(':')[1] && Math.hypot(model[12]-2*u.x-1, model[14]-2*u.y-1) < 1.6);
        const v = group?.v || window.__staticVboArrays.get(buffer);
        if (u && v) {
          const yaw = R._unitLastHullYaw.get(u.uid);
          const extent = widths[u.typeId] ??= {min:0,max:0};
          for (let i = args[1]*11; i < (args[1]+args[2])*11; i += 11) {
            const dx = model[0]*v[i]+model[4]*v[i+1]+model[8]*v[i+2]+model[12]-u.x*2-1;
            const dz = model[2]*v[i]+model[6]*v[i+1]+model[10]*v[i+2]+model[14]-u.y*2-1;
            const lateral = Math.sin(yaw)*dx+Math.cos(yaw)*dz;
            extent.min = Math.min(extent.min,lateral);
            extent.max = Math.max(extent.max,lateral);
          }
        }
      }
      if (key.startsWith('bldg:') || (key.startsWith('terrain:') && key !== 'terrain:solidGroundDepth')) {
        staticDrawCount++;
        const type = key.startsWith('bldg:') ? 'bldg' : key;
        draws[type] = (draws[type] || 0) + 1;
      }
      return original.apply(this, args);
    };
    try { L.renderer.render(S, L.uiState); }
    finally { gl.drawArrays = original; }
    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    let bldgVerts = 0;
    for (const b of playableBlocks) bldgVerts += (b.fullBuf?.count || 0);
    const staticKeys = [
      'terrain:cleanStreets', 'terrain:bldgPlinths', 'terrain:instancedRubble',
      'terrain:outskirts76m', 'terrain:outskirtsCuttableFull', 'terrain:outskirtsCuttablePlinth',
      'terrain:solidObstacles', 'terrain:streetPoles', 'terrain:po2Fence',
      'prop:streetWires', 'prop:streetProps256a'
    ];
    let totalStaticVerts = bldgVerts;
    for (const k of staticKeys) totalStaticVerts += (R.cache?._map?.get(k)?.count || 0);

    const W = S.width, H = S.height;
    const isBldgCell = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const t = S.grid[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block';
    };
    const network = R._roofLineRange;
    const inLane = {};
    for (const key of staticKeys) {
      const vertices = window.__staticVboArrays.get(R.cache._map.get(key)?.buf);
      if (!vertices) continue;
      for (let i=0; i < vertices.length; i+=11) {
        const x=vertices[i], y=vertices[i+1], z=vertices[i+2];
        if (x < 0 || x >= 2 || z < 2 || z > 26 || y <= 0.028 || y > 4) continue;
        (inLane[key] ??= []).push([+x.toFixed(3),+y.toFixed(3),+z.toFixed(3)]);
      }
    }
    for (const key of Object.keys(inLane)) inLane[key] = [inLane[key].length, ...inLane[key].slice(0,3)];
    let walkableViolations = 0;
    const bySource = {};
    let source = '';
    const checkWorldVertex = (wx, wy, wz) => {
      if (wy <= 0.028) return;
      if (wx < 0.0 || wx >= W * 2.0 || wz < 0.0 || wz >= H * 2.0) return;
      const gx = Math.floor(wx / 2.0);
      const gy = Math.floor(wz / 2.0);
      if (isBldgCell(gx, gy)) return;
      const cellMinX = gx * 2.0, cellMaxX = (gx + 1) * 2.0;
      const cellMinZ = gy * 2.0, cellMaxZ = (gy + 1) * 2.0;
      let pen = 999;
      if (gx === 0 || isBldgCell(gx - 1, gy)) pen = Math.min(pen, wx - cellMinX);
      if (gx === W - 1 || isBldgCell(gx + 1, gy)) pen = Math.min(pen, cellMaxX - wx);
      if (gy === 0 || isBldgCell(gx, gy - 1)) pen = Math.min(pen, wz - cellMinZ);
      if (gy === H - 1 || isBldgCell(gx, gy + 1)) pen = Math.min(pen, cellMaxZ - wz);
      if (pen > 1e-3) {
        walkableViolations++;
        bySource[source] = (bySource[source] || 0) + 1;
      }
    };

    for (const b of playableBlocks) {
      const arr = window.__staticVboArrays.get(b.fullBuf?.buf);
      if (!arr) throw Error('Missing building vertex buffer');
      source = `b(${b.gx},${b.gy})`;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        checkWorldVertex(b.wx + arr[i], b.wy + arr[i + 1], b.wz + arr[i + 2]);
      }
    }
    for (const worldKey of ['terrain:instancedRubble', 'terrain:bldgPlinths', 'terrain:outskirts76m', 'terrain:outskirtsCuttableFull']) {
      const entry = R.cache?._map?.get(worldKey);
      const arr = entry ? window.__staticVboArrays.get(entry.buf) : null;
      if (!arr) continue;
      source = worldKey;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (worldKey === 'terrain:outskirts76m' && (arr[i + 2] > 27.8 || arr[i + 2] < 0.4)) continue;
        const v = i / 11;
        if (worldKey === 'terrain:outskirtsCuttableFull' && v >= network.spansStart && v < network.dropsStart) continue;
        checkWorldVertex(arr[i], arr[i + 1], arr[i + 2]);
      }
    }

    const full = window.__staticVboArrays.get(R.cache._map.get('terrain:outskirtsCuttableFull').buf);
    let detached = 0;
    if (!(network.spansStart < network.dropsStart)) throw Error('Missing overhead spans');
    for (let v = network.spansStart; v < network.dropsStart; v += 7 * 18) {
      for (const end of [v, v + 7 * 18 - 1]) {
        const j = end * 11;
        let nearest = Infinity;
        for (let i = network.start * 11; i < network.spansStart * 11; i += 11) {
          nearest = Math.min(nearest, Math.hypot(full[i] - full[j], full[i + 1] - full[j + 1], full[i + 2] - full[j + 2]));
        }
        if (nearest > 0.08) detached++;
      }
    }

    let maxCutY = 0;
    const plinthArr = window.__staticVboArrays.get(R.cache._map.get('terrain:outskirtsCuttablePlinth').buf);
    for (const data of [plinthArr, ...playableBlocks.map((b) => window.__staticVboArrays.get(b.cutBuf?.buf))]) {
      if (data) for (let i = 1; i < data.length; i += 11) maxCutY = Math.max(maxCutY, data[i]);
    }
    // Horizontal triangle sections at squad height, in metres. Include the off-grid PO-2 spans.
    window.measureRays = (state, segments) => {
      const rays = segments
        .map(([x,z,X,Z]) => ({x,z,X,Z, los: map.hasLos(state,(x-1)/2,(z-1)/2,(X-1)/2,(Z-1)/2), hit:false}));
      const eye = 0.65;
      for (const b of [...R._buildings.filter(b => !b.isOutskirts), {wx:0,wy:0,wz:0,fullBuf:R.cache._map.get('terrain:outskirtsCuttableFull')}]) {
        const a = window.__staticVboArrays.get(b.fullBuf.buf);
        for (let k = 0; k < a.length; k += 33) {
          const pts = [];
          for (let j = 0; j < 3; ++j) {
            const v = k + j*11, w = k + ((j+1)%3)*11;
            const y = b.wy+a[v+1], Y = b.wy+a[w+1];
            if ((y <= eye) === (Y <= eye)) continue;
            const u = (eye-y)/(Y-y);
            pts.push([b.wx+a[v]+u*(a[w]-a[v]), b.wz+a[v+2]+u*(a[w+2]-a[v+2])]);
          }
          if (pts.length !== 2) continue;
          const [[ax,az],[bx,bz]] = pts;
          for (const ray of rays) {
            const {x,z,X,Z} = ray;
            const det = (X-x)*(bz-az)-(Z-z)*(bx-ax);
            if (Math.abs(det) < 1e-8) continue;
            const t = ((ax-x)*(bz-az)-(az-z)*(bx-ax))/det;
            const u = ((ax-x)*(Z-z)-(az-z)*(X-x))/det;
            if (t > 0 && t < 1 && u >= 0 && u <= 1) ray.hit = true;
          }
        }
      }
      return rays;
    };
    const rays = measureRays(S,[
      [1,25,1,3], [1,15,5,15], [3,21,3,15], [11,21,11,15],
      [31,21,31,15], [33,21,33,15], [35,21,35,15], [1,23,-5,23], [35,23,39,23]
    ]);
    return {gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      staticDrawCount, draws, widths, inLane, totalStaticVerts, walkableViolations, bySource, detached, maxCutY, rays};
  });
  console.log('geometry', JSON.stringify(geometry));

  await page.evaluate(() => L.toggleGlobalBuildingCutaway(true));
  await wait(1100);
  const cut = await page.evaluate(() => ({
    uncutPlayable: R._buildings.filter(b => !b.isOutskirts && (!b.wantCut || b.currentCut < 0.99)).length,
    uncutOutskirts: R._outskirtsCuttableRecords.filter(b => !b.wantCut || !b._frameSliced || b.currentCut < 0.99).length
  }));
  console.log(cut);
  await page.evaluate(() => L.toggleGlobalBuildingCutaway(false));
  await wait(800);

  const frameTimes = () => page.evaluate(() => new Promise(resolve => {
    const dt = [];
    let previous;
    function frame(t) {
      if (previous != null) dt.push(t-previous);
      previous = t;
      if (dt.length < 140) return requestAnimationFrame(frame);
      dt.sort((a,b) => a-b);
      resolve({n:dt.length, p95FrameMs:+dt[Math.ceil(0.95*dt.length)-1].toFixed(3)});
    }
    requestAnimationFrame(frame);
  }));

  const focus = async () => {
    await page.evaluate(() => {
      const c = R.camera;
      c.targetX = c.goalX = 5;
      c.targetZ = c.goalZ = squad.y*2;
      c.distance = c.goalDistance = c.userCameraDistance = 19;
      c.pitch = c.goalPitch = 1.0;
      c.yaw = c.goalYaw = -0.42;
    });
    await wait(700);
  };
  // Exercise a sequence of real clicks, isolating the path from enemy movement and attacks.
  const nextTurn = async () => {
    await page.evaluate(() => {
      S.turn++;
      units.startTeamTurn(S,'player');
      L.selectUnitById(squad.uid);
      if (L.isSquadCamActive()) L.exitSquadCam(true);
    });
    await focus();
  };
  const preview = async (x,y) => {
    const dst = await page.evaluate(([x,y]) => {
      const move = S.highlights.move.find(p => p.x === x && p.y === y);
      if (!move) throw Error('unavailable '+JSON.stringify([x,y,S.highlights.move.map(p => [p.x,p.y])]));
      const box = R.canvas.getBoundingClientRect();
      const p = R.projectTileToScreen(S,x,y,0.06);
      const hit = L.renderer.screenToMapTile(S,p.x,p.y);
      const data = R._lastTerrainGridVertsSnapshot;
      const plates = [];
      for (let i = 0; i < R._terrainGridStreetVertCount*11; i+=11) {
        const gx = Math.floor(data[i]/2), gy = Math.floor(data[i+2]/2);
        if (gx === 0 && !plates.includes(gy)) plates.push(gy);
      }
      return {x,y,sx:box.left+p.x,sy:box.top+p.y,hit:[hit?.x,hit?.y],path:move.path,plates};
    },[x,y]);
    console.log('preview',JSON.stringify(dst));
    assert.deepEqual(dst.hit,[x,y]);
    assert.ok(dst.plates.includes(y));
    await page.mouse.move(dst.sx,dst.sy);
    await wait(350);
    return dst;
  };
  const move = async dst => {
    await page.mouse.click(dst.sx,dst.sy);
    await page.waitForFunction(([x,y]) => squad.x === x && squad.y === y && !R._unitMarches?.has(squad.uid),[dst.x,dst.y],{timeout:9000});
    await wait(450);
  };
  await focus();
  await move(await preview(0,9));
  await nextTurn();
  const mid = await preview(0,7);
  const overview = await frameTimes();
  console.log({overview});
  await page.screenshot({path:path.join(REFS_DIR,'astra2_left_street_open_move_plates_d3d11.png')});
  assert.ok([6,7,8].every(y => mid.plates.includes(y)));
  await move(mid);
  await nextTurn();
  const routes = await page.evaluate(() => ({
    north: map.findPath(S,squad,0,1), right: map.findPath(S,squad,2,6),
    highlighted: S.highlights.move.map(({x,y}) => [x,y])
  }));
  console.log(JSON.stringify(routes));
  assert.equal(routes.north.cost,6);
  assert.ok(routes.north.path.every(p => p.x === 0));
  assert.deepEqual(routes.right.path.map(p => [p.x,p.y]),[[0,7],[1,7],[2,7],[2,6]]);
  assert.ok(routes.highlighted.some(([x,y]) => x === 2 && y === 6));
  await page.mouse.move(10,10);
  await page.evaluate(() => { if (!L.isSquadCamActive()) L.toggleSquadCam(); });
  await wait(900);
  await page.evaluate(() => {
    for (let i=0; i<4 && R._squadCam.cardinalIdx !== 1; i++) L.renderer.stepSquadCamCardinal(-1);
  });
  await wait(1300);
  const squadCam = await frameTimes();
  console.log({squadCam},await page.evaluate(() => [L.isSquadCamActive(),R._squadCam.cardinalIdx,R._squadCam.curForwardYaw]));
  await page.screenshot({path:path.join(REFS_DIR,'astra2_left_street_squadcam_clear_d3d11.png')});
  assert.ok(await page.evaluate(() => L.isSquadCamActive() && R._squadCam.cardinalIdx === 1));
  await page.evaluate(() => L.exitSquadCam(true));
  await focus();
  await move(await preview(0,4));
  await nextTurn();
  await move(await preview(0,1));
  assert.deepEqual(await page.evaluate(() => [squad.x,squad.y,squad.moveApSpent]),[0,1,3]);
  const breached = await page.evaluate(async () => {
    const combat = await import('./src/core/combat.js');
    const test = structuredClone(S);
    test.units = test.units.filter(u => u.uid === squad.uid || u.typeId === 'hq_bunker');
    const u = test.units.find(u => u.uid === squad.uid);
    for (const x of [5,15]) {
      for (const y of [9,8]) {
        Object.assign(u, {x,y:10,ap:u.maxAp,acted:false,attacked:false,rpgAmmo:2});
        if (!combat.resolveRpgWallBreach(test,u,x,y).ok) throw Error('breach '+x+','+y);
      }
    }
    L.renderer.render(test,L.uiState);
    return measureRays(test,[[11,21,11,15],[9,21,9,15],[31,21,31,15],[33,21,33,15]]);
  });
  console.log('breached',breached);
  assert.deepEqual(breached.map(r => r.los),[true,false,true,false]);
  assert.ok(breached.every(r => r.los !== r.hit));
  assert.match(geometry.gpu,/GTX 1080 Ti.*Direct3D11/);
  for (const id of ['tnk','apc']) {
    const {min,max} = geometry.widths[id];
    assert.ok(min < 0 && min > -1 && max > 0 && max < 1, id+' exceeds road width');
  }
  assert.deepEqual(geometry.inLane,{});
  assert.equal(geometry.walkableViolations,0);
  assert.equal(geometry.detached,0);
  assert.equal(cut.uncutPlayable + cut.uncutOutskirts,0);
  assert.ok(geometry.maxCutY <= 0.45001);
  assert.ok(geometry.totalStaticVerts <= 640000);
  assert.equal(geometry.staticDrawCount,64);
  assert.deepEqual(geometry.rays.map(r => r.los),[true,true,false,false,false,false,false,false,false]);
  assert.ok(geometry.rays.every(r => r.los !== r.hit));
  assert.ok(overview.p95FrameMs <= 16.8 && squadCam.p95FrameMs <= 16.8);
  assert.deepEqual([...pageErrors,...consoleErrors],[]);
  console.log('PASS');
} finally {
  await browser?.close();
  server.close();
}

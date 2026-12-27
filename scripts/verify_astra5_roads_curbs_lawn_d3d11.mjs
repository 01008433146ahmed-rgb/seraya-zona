import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';
import { evalBakhmutSidewalkSurfaceY3D } from '../src/view/engine3d/terrain3dMeshes.js';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

// Static check: southern sidewalk elevation for y = 13 crews (`0.134 m`)
for (const wx of [3.0, 5.0, 9.0, 17.0, 23.0, 33.0]) {
  const sy = evalBakhmutSidewalkSurfaceY3D(wx, 27.0, 36, 28);
  assert.ok(Math.abs(sy - 0.134) < 1e-4, `Expected y=13 sidewalk Y = 0.134m at wx=${wx}, got ${sy}`);
}

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];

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

  page.on('pageerror', (e) => { console.error('[PAGEERROR]', String(e)); errors.push(String(e)); });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });
  const wait = (ms) => page.waitForTimeout(ms);

  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state.units.length > 10, null, { timeout: 30000 });

  await page.evaluate(() => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    window.__measureFrames = (n) => new Promise((resolve) => {
      const d = [];
      let prior;
      function tick(t) {
        if (prior != null) d.push(t - prior);
        prior = t;
        if (d.length < n) return requestAnimationFrame(tick);
        d.sort((a, b) => a - b);
        resolve({
          n,
          medianMs: +d[n >> 1].toFixed(3),
          p95FrameMs: +d[Math.ceil(n * 0.95) - 1].toFixed(3),
          maxMs: +d[d.length - 1].toFixed(3)
        });
      }
      requestAnimationFrame(tick);
    });
  });

  await wait(1100);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await page.mouse.move(10, 10);
  await wait(1500);

  await page.evaluate(() => window.__measureFrames(50));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  const baseAudit = await page.evaluate(() => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const calls = {}, names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const draw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      const key = name.startsWith('terrain:') ? name : name.split(':')[0];
      calls[key] = (calls[key] || 0) + 1;
      return draw.apply(this, args);
    };
    try { L.renderer.render(L.state, L.uiState || {}); }
    finally { gl.drawArrays = draw; }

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
    let walkableViolations = 0, maxOverhangIntoWalkableM = 0;
    const checkWorldVertex = (wx, wy, wz) => {
      if (wy <= 0.028) return;
      if (wx < 0.0 || wx >= W * 2.0 || wz < 0.0 || wz >= H * 2.0) return;
      const gx = Math.floor(wx / 2.0), gy = Math.floor(wz / 2.0);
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
        if (pen < 50 && pen > maxOverhangIntoWalkableM) maxOverhangIntoWalkableM = pen;
      }
    };
    for (const b of playableBlocks) {
      const arr = window.__staticVboArrays.get(b.fullBuf?.buf);
      if (!arr) continue;
      for (let i = 0; i + 2 < arr.length; i += 11) checkWorldVertex(b.wx + arr[i], b.wy + arr[i + 1], b.wz + arr[i + 2]);
    }
    for (const worldKey of ['terrain:instancedRubble', 'terrain:bldgPlinths', 'terrain:outskirts76m', 'terrain:outskirtsCuttableFull']) {
      const entry = R.cache?._map?.get(worldKey);
      const arr = entry ? window.__staticVboArrays.get(entry.buf) : null;
      if (!arr) continue;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (worldKey === 'terrain:outskirts76m' && (arr[i + 2] > 27.8 || arr[i + 2] < 0.4)) continue;
        const v = i / 11;
        if (worldKey === 'terrain:outskirtsCuttableFull' && v >= network.spansStart && v < network.dropsStart) continue;
        checkWorldVertex(arr[i], arr[i + 1], arr[i + 2]);
      }
    }

    // Verify 0 southern background boxes or floating trees behind southern cast-iron fence (`wz > 29.0 m`)
    let southBoxesOrTreesVerts = 0;
    for (const worldKey of ['terrain:outskirts76m', 'terrain:outskirtsCuttableFull']) {
      const entry = R.cache?._map?.get(worldKey);
      const arr = entry ? window.__staticVboArrays.get(entry.buf) : null;
      if (!arr) continue;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (arr[i + 2] > 29.0 && arr[i + 1] > 0.25) southBoxesOrTreesVerts++;
      }
    }

    const staticDrawCalls = Object.entries(calls).reduce((a, [k, v]) =>
      a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v, 0);

    return {
      gpu,
      viewport: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      staticDrawCalls,
      totalStaticVerts,
      walkableViolations,
      maxOverhangIntoWalkableM,
      southBoxesOrTreesVerts
    };
  });

  // Unlock diagnostic camera & clear unit selection highlight overlays so all 4 close-up shots show pure unobstructed street/lawn surfaces
  await page.evaluate(() => {
    L.state.selectedUnitId = null;
    L.state.highlights = [];
    window.__savedClamp = R._clampBakhmutOverviewPair;
    R._clampBakhmutOverviewPair = (x, z, ...args) => { const out = args.at(-1); out[0] = x; out[1] = z; };
  });

  const pose = async (x, z, d, p, yaw = 0) => {
    await page.evaluate(([x, z, d, p, yaw]) => {
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.targetX = c.goalX = x;
      c.targetZ = c.goalZ = z;
      c.distance = c.goalDistance = c.userCameraDistance = d;
      c.pitch = c.goalPitch = p;
      c.yaw = c.goalYaw = yaw;
    }, [x, z, d, p, yaw]);
    await wait(650);
  };

  const auditWorldRects = async (rects) => page.evaluate((rects) => {
    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const m = R.camera.vpMat;
    const project = ([x, y, z]) => {
      const a = (k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
      return [w * (1 + a(0) / a(3)) / 2, h * (1 + a(1) / a(3)) / 2];
    };
    const out = {};
    for (const [name, pts] of Object.entries(rects)) {
      const q = pts.map(project);
      const es = q.map(([x, y], i) => {
        const [u, v] = q[(i + 1) % 4], l = Math.hypot(u - x, v - y) || 1;
        return [(v - y) / l, (x - u) / l, (u * y - x * v) / l];
      });
      let n = 0, sumR = 0, sumG = 0, sumB = 0, sumL = 0, blueCyanPixels = 0;
      for (let j = 60; j < h - 90; j++) {
        for (let i = 160; i < w - 60; i++) {
          if (!es.every(([a, b, c]) => a * i + b * j + c > 1) && !es.every(([a, b, c]) => a * i + b * j + c < -1)) continue;
          const k = 4 * (j * w + i);
          const r = px[k], g = px[k + 1], b = px[k + 2];
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          n++; sumR += r; sumG += g; sumB += b; sumL += l;
          // Detect glowing blue-cyan ground square/strip defects along plinths, aprons & sidewalks (`B >> R` cyan-blue tinting on dark/mid ground)
          if (b - r >= 24 && b - g >= 14 && b >= 54 && r < 54) blueCyanPixels++;
        }
      }
      out[name] = n > 0 ? {
        n,
        meanR: +(sumR / n).toFixed(2),
        meanG: +(sumG / n).toFixed(2),
        meanB: +(sumB / n).toFixed(2),
        meanLuma: +(sumL / n).toFixed(2),
        gMinusR: +((sumG - sumR) / n).toFixed(2),
        gMinusB: +((sumG - sumB) / n).toFixed(2),
        blueCyanPixels
      } : { n: 0, blueCyanPixels: 0 };
    }
    return out;
  }, rects);

  const rect = (x0, x1, z0, z1, y = 0.05) => [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]];

  // 1) Shot 1: Frontyard perimeter in front of `front_left_6x2` opposite БПЛА-1 & courtyards (no blue squares, no stakes, lawn + shrubs + BR-100 curbs)
  await pose(8.2, 18.8, 15.8, 0.74, 0.16);
  const frontyardAudit = await auditWorldRects({
    frontSidewalk: rect(5.0, 10.1, 20.02, 20.46, 0.045),
    frontPlinthApron: rect(2.6, 11.4, 19.55, 19.98, 0.046),
    alleySidewalk: rect(12.02, 12.32, 16.4, 19.8, 0.045),
    courtyardStrip: rect(14.2, 19.8, 15.68, 15.98, 0.045),
    mainAveAsphalt: rect(4.8, 11.2, 21.1, 22.8, 0.02)
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'astra5_frontyard_before_bpla1_no_blue_d3d11.png') });

  // 2) Shot 2: Left intersection, bus stop & smooth circular curve of NW road with unified markings & 0 brown patch
  await pose(-7.2, 18.8, 22.5, 0.74, -0.14);
  const leftAudit = await auditWorldRects({
    leftBusStopSidewalk: rect(-6.5, -3.2, 18.9, 20.4, 0.134),
    leftJunctionAsphalt: rect(-11.5, -7.8, 22.15, 22.62, 0.02),
    nwStreetAsphalt: rect(-11.8, -8.8, 13.5, 17.8, 0.02),
    westLawnVerge: rect(-22.5, -15.8, 13.2, 18.1, 0.02)
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'astra5_left_smooth_curve_crosswalk_d3d11.png') });

  // 3) Shot 3: Right SE road exit with smooth tangent BR-100 curbs, continuous curb at east_front_ruin & continuous lawn
  await pose(38.0, 26.2, 23.5, 0.72, 0.22);
  const rightAudit = await auditWorldRects({
    seRoadAsphalt: rect(37.6, 41.2, 30.0, 35.0, 0.02),
    eastSouthLawn: rect(45.5, 53.0, 29.2, 35.0, 0.02),
    westOfSeLawn: rect(24.0, 32.5, 29.2, 35.0, 0.02)
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'astra5_right_road_and_continuous_lawn_d3d11.png') });

  // 4) Shot 4: 180-degree view of continuous neat tactical lawn south of the cast-iron fence (`wz > 28.0 m`) without boxes or floating trees
  await pose(18.0, 34.0, 27.5, 0.62, Math.PI);
  const southLawnAudit = await auditWorldRects({
    southCentralLawn: rect(6.0, 30.0, 30.0, 44.0, 0.02)
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'astra5_south_continuous_lawn_180_d3d11.png') });

  await page.evaluate(() => { R._clampBakhmutOverviewPair = window.__savedClamp; });

  const blueCyanGroundArtifactPixels =
    (frontyardAudit.frontSidewalk?.blueCyanPixels || 0) +
    (frontyardAudit.frontPlinthApron?.blueCyanPixels || 0) +
    (frontyardAudit.alleySidewalk?.blueCyanPixels || 0) +
    (frontyardAudit.courtyardStrip?.blueCyanPixels || 0) +
    (leftAudit.leftBusStopSidewalk?.blueCyanPixels || 0) +
    (leftAudit.leftJunctionAsphalt?.blueCyanPixels || 0);

  const report = {
    perfOverview,
    baseAudit,
    blueCyanGroundArtifactPixels,
    frontyardAudit,
    leftAudit,
    rightAudit,
    southLawnAudit,
    errorsCount: errors.length
  };
  console.log(JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(REFS_DIR, 'astra5_audit_d3d11.json'), JSON.stringify(report, null, 2));

  assert.match(baseAudit.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.deepEqual(baseAudit.viewport, [1920, 1080]);
  assert.equal(baseAudit.staticDrawCalls, 64);
  assert.ok(baseAudit.totalStaticVerts <= 431500, `totalStaticVerts ${baseAudit.totalStaticVerts} > 431500`);
  assert.ok(perfOverview.p95FrameMs <= 16.8, `p95FrameMs ${perfOverview.p95FrameMs} > 16.8`);
  assert.equal(baseAudit.walkableViolations, 0);
  assert.equal(baseAudit.maxOverhangIntoWalkableM, 0);
  assert.equal(baseAudit.southBoxesOrTreesVerts, 0);
  assert.equal(blueCyanGroundArtifactPixels, 0);
  assert.equal(errors.length, 0);

  for (const [k, lawn] of [
    ['southCentralLawn', southLawnAudit.southCentralLawn],
    ['eastSouthLawn', rightAudit.eastSouthLawn],
    ['westOfSeLawn', rightAudit.westOfSeLawn],
    ['westLawnVerge', leftAudit.westLawnVerge]
  ]) {
    assert.ok(lawn.n > 1000, `${k} insufficient sample pixels: ${lawn.n}`);
    assert.ok(lawn.meanLuma >= 17 && lawn.meanLuma <= 26, `${k} meanLuma ${lawn.meanLuma} outside 17..26`);
    assert.ok(lawn.gMinusR > 4, `${k} G - R = ${lawn.gMinusR} <= 4`);
    assert.ok(lawn.gMinusB > 6, `${k} G - B = ${lawn.gMinusB} <= 6`);
  }

  // Unified road asphalt tone across Main Avenue, Left NW Street & Right SE Exit Road
  const aveL = frontyardAudit.mainAveAsphalt.meanLuma;
  assert.ok(Math.abs(leftAudit.nwStreetAsphalt.meanLuma - aveL) <= 7.5, `NW street luma ${leftAudit.nwStreetAsphalt.meanLuma} diverges from Main Avenue ${aveL}`);
  assert.ok(Math.abs(rightAudit.seRoadAsphalt.meanLuma - aveL) <= 7.5, `SE road luma ${rightAudit.seRoadAsphalt.meanLuma} diverges from Main Avenue ${aveL}`);
} finally {
  await browser?.close();
  server.close();
}

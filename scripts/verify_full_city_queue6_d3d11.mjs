import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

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
          if (window.staticWrites != null) window.staticWrites++;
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
    __gzLoop.startMatch = (cfg) => start(window.launchCfg = {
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
  await page.evaluate(() => { L.renderer.alignCamera3DToFront(L.state, true); });
  await page.mouse.move(10, 10);
  await wait(1400);

  const camera = await page.evaluate(() => ({
    fov: R.camera.fovDeg,
    gpu: R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
    avenuePlayerUnits: S.units.filter((u) => u.alive && u.team === 'player' && u.y >= 10).length
  }));
  assert.match(camera.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(camera.fov, 42);
  assert.ok(camera.avenuePlayerUnits >= 8);

  // 1) Clean 120-frame frame-time telemetry strictly isolated from `readPixels` / screenshots
  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  // Shot 1/4: Master Overview (`q6_final_master_overview_d3d11.png`)
  await page.screenshot({ path: path.join(REFS_DIR, 'q6_final_master_overview_d3d11.png') });

  // 2) Geometry, static draw count, wire attachment, traffic light count, and 4-fire / cold-ruin audit
  const geomAudit = await page.evaluate(() => {
    const gl = R.gl;
    // Warm up 1 frame so periodic shadow-map refresh does not double-count static VBO draws
    L.renderer.render(L.state, L.uiState || {});
    const calls = {};
    const names = new Map();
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

    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);

    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    let bldgVerts = 0, coldHot = 0;
    for (const b of playableBlocks) bldgVerts += (b.fullBuf?.count || 0);
    const staticKeys = [
      'terrain:cleanStreets', 'terrain:bldgPlinths', 'terrain:instancedRubble',
      'terrain:outskirts76m', 'terrain:outskirtsCuttableFull', 'terrain:outskirtsCuttablePlinth',
      'terrain:solidObstacles', 'terrain:streetPoles', 'terrain:po2Fence',
      'prop:streetWires', 'prop:streetProps256a'
    ];
    let totalStaticVerts = bldgVerts;
    for (const k of staticKeys) totalStaticVerts += (R.cache?._map?.get(k)?.count || 0);
    const plans = playableBlocks.reduce((n, b) => n + (b.cutBuf?.count || 0), 0);

    const W = S.width, H = S.height;
    const isBldgCell = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const t = S.grid[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block';
    };
    const network = R._roofLineRange;
    let walkableViolations = 0;
    let maxOverhangIntoWalkableM = 0;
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
        if (pen < 50 && pen > maxOverhangIntoWalkableM) maxOverhangIntoWalkableM = pen;
      }
    };

    for (const b of playableBlocks) {
      const arr = window.__staticVboArrays.get(b.fullBuf?.buf);
      if (!arr) continue;
      source = `b(${b.gx},${b.gy})`;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (b.gx >= 15 && b.gx <= 17 && b.gy >= 8 && b.gy <= 9 && arr[i + 10] > 0) coldHot++;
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

    const fire = {};
    for (const [key, rects] of Object.entries({
      nw: [[278, 44, 361, 93], [359, 77, 426, 173]],
      front: [[541, 460, 713, 610]],
      ne1: [[1310, 69, 1389, 201]],
      ne2: [[1440, 94, 1552, 205]],
      cold: [[1418, 464, 1770, 645]]
    })) {
      let count = 0, maxR = 0;
      for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const j = ((h - 1 - y) * w + x) * 4;
        if (px[j] >= 165 && px[j] - px[j + 2] >= 75) count++;
        maxR = Math.max(maxR, px[j]);
      }
      fire[key] = { count, maxR };
    }

    const staticDrawCount = Object.entries(calls).reduce((a, [k, v]) =>
      a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v, 0);

    return {
      viewport: [w, h],
      staticDrawCount,
      totalStaticVerts,
      withPlans: totalStaticVerts + plans,
      detached,
      maxCutY,
      walkableViolations,
      maxOverhangIntoWalkableM,
      bySource,
      trafficLightsCount: R._trafficLightsTelemetry?.count || 0,
      trafficLightsVerts: (R._trafficLightsTelemetry?.endVert || 0) - (R._trafficLightsTelemetry?.startVert || 0),
      fire,
      coldHot,
      outerLitWindowsCount: R._outerLitWindowsTelemetry?.outerLitWindowsCount || 0
    };
  });

  // 3) Hover sweep across Overview buildings: `cutBuildingsOnHover === 0` and `hoverStaticWrites === 0`
  await page.evaluate(() => { window.staticWrites = 0; });
  let cutBuildingsOnHover = 0;
  for (const [mx, my] of [[617, 530], [852, 530], [1183, 530], [1520, 530], [852, 340], [10, 10]]) {
    await page.mouse.move(mx, my);
    await wait(220);
    const cutNow = await page.evaluate(() =>
      R._buildings.filter((b) => b.wantCut || (b.currentCut || 0) > 0.01).length
    );
    cutBuildingsOnHover = Math.max(cutBuildingsOnHover, cutNow);
  }
  const hoverStaticWrites = await page.evaluate(() => window.staticWrites);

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

  // 4) 360° Skirt & 180° Yellow X-Ray Roof Blotch Audit (`0° / 90° / 180° / 270°`) + Shot 2/4 (`q6_final_rotated_180_roofs_south_d3d11.png`)
  await page.evaluate(() => {
    window.savedClamp = R._clampBakhmutOverviewPair;
    R._clampBakhmutOverviewPair = (x, z, ...args) => { const out = args.at(-1); out[0] = x; out[1] = z; };
  });

  const auditHeading = async (yaw, label) => {
    await pose(18.0, 14.8, 34.5, 0.68, yaw);
    if (label === '180deg') {
      await page.screenshot({ path: path.join(REFS_DIR, 'q6_final_rotated_180_roofs_south_d3d11.png') });
    }
    return page.evaluate(() => {
      const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      L.renderer.render(S, L.uiState || {});
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const m = R.camera.vpMat;
      const project = ([x, y, z]) => {
        const a = (k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
        const wc = a(3);
        if (wc <= 0.05) return null;
        return [w * (1 + a(0) / wc) / 2, h * (1 + a(1) / wc) / 2];
      };
      // Check lower terrain region (`y >= h * 0.45`, clear of HUD roster/bottom dock) for any unrendered sky/clear-background terrain drop-off leak!
      let voidDropOffPixels = 0;
      for (let y = Math.floor(h * 0.45); y < h - 108; y++) {
        for (let x = 180; x < w - 180; x++) {
          const j = ((h - 1 - y) * w + x) * 4;
          const r = px[j], g = px[j + 1], b = px[j + 2];
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (l > 112 && (b - r) >= 8 && (b - g) >= 3) voidDropOffPixels++;
        }
      }
      // Sample intact roofs of Row 2 (`gy = 5..6`) and Row 1 (`gy = 8..9`) for yellow X-ray blotches
      const roofRects = [
        [0.45, 3.55, 8.45, 13.55, 4.95],
        [6.45, 11.55, 10.45, 13.55, 4.95],
        [14.45, 18.20, 11.20, 13.55, 4.95],
        [22.45, 26.20, 10.45, 13.55, 4.95],
        [0.45, 7.60, 16.45, 19.55, 4.95],
        [22.45, 27.55, 16.45, 19.55, 4.95]
      ];
      let roofSampledPixels = 0, yellowRoofBlotchPixels = 0;
      for (const [x0, x1, z0, z1, ry] of roofRects) {
        const pts = [[x0, ry, z0], [x0, ry, z1], [x1, ry, z1], [x1, ry, z0]].map(project);
        if (pts.some((p) => !p || p[0] < 4 || p[0] >= w - 4 || p[1] < 4 || p[1] >= h - 4)) continue;
        const es = pts.map(([x, y], i) => {
          const [u, v] = pts[(i + 1) % 4], l = Math.hypot(u - x, v - y) || 1;
          return [(v - y) / l, (x - u) / l, (u * y - x * v) / l];
        });
        const minX = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0]))));
        const maxX = Math.min(w - 1, Math.ceil(Math.max(...pts.map((p) => p[0]))));
        const minY = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))));
        const maxY = Math.min(h - 1, Math.ceil(Math.max(...pts.map((p) => p[1]))));
        for (let py = minY; py <= maxY; py++) {
          for (let pxI = minX; pxI <= maxX; pxI++) {
            if (!es.every(([a, b, c]) => a * pxI + b * py + c > 2) && !es.every(([a, b, c]) => a * pxI + b * py + c < -2)) continue;
            const k = (py * w + pxI) * 4;
            const r = px[k], g = px[k + 1], b = px[k + 2];
            roofSampledPixels++;
            if (r > 95 && g > 75 && (r - b) > 38 && (g - b) > 22) yellowRoofBlotchPixels++;
          }
        }
      }
      return { voidDropOffPixels, roofSampledPixels, yellowRoofBlotchPixels };
    });
  };

  const headings360 = {
    deg0: await auditHeading(0, '0deg'),
    deg90: await auditHeading(Math.PI * 0.5, '90deg'),
    deg180: await auditHeading(Math.PI, '180deg'),
    deg270: await auditHeading(-Math.PI * 0.5, '270deg')
  };

  // Shot 3/4: Close-up of intersection with city traffic lights, ribbed tank/tire tracks on asphalt & solid PO-2 concrete roadblock
  await pose(31.2, 22.8, 13.4, 0.54, 0.34);
  await page.screenshot({ path: path.join(REFS_DIR, 'q6_final_traffic_lights_tracks_po2_d3d11.png') });

  // Restore camera clamp & verify Global `СРЕЗ <= 0.450 m` (`uncutPlayable === 0`, `uncutOutskirts === 0`, `cut.plumes === 0`)
  await page.evaluate(() => { R._clampBakhmutOverviewPair = window.savedClamp; });
  await pose(18, 15.7, 38.5, 0.72, 0);
  await page.evaluate(() => L.toggleGlobalBuildingCutaway(true));
  await wait(1200);
  const cut = await page.evaluate(() => ({
    uncutPlayable: R._buildings.filter((b) => !b.isOutskirts && (!b.wantCut || b.currentCut < 0.99)).length,
    uncutOutskirts: R._outskirtsCuttableRecords.filter((b) => !b.wantCut || !b._frameSliced || b.currentCut < 0.99).length,
    plumes: R._step24FxTelemetry?.breachSmokeCount ?? -1
  }));
  await page.evaluate(() => L.toggleGlobalBuildingCutaway(false));
  await wait(700);

  // 5) Shot 4/4: SquadCam looking East (`cardinalIdx === 0`) along Main Avenue (`q6_final_squadcam_day_avenue_d3d11.png`) + Overcast Daytime Sky Audit (0 stars!)
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-1"]', { timeout: 8000 });
  await wait(450);
  await page.evaluate(() => {
    if (!L.isSquadCamActive?.() && !L.uiState?.squadCamActive) L.toggleSquadCam();
  });
  await wait(950);
  await page.evaluate(() => {
    for (let k = 0; k < 4 && R._squadCam?.cardinalIdx !== 0; k++) {
      L.renderer?.stepSquadCamCardinal?.(-1);
    }
  });
  await wait(1200);
  await page.mouse.move(10, 10);
  await wait(350);
  await page.screenshot({ path: path.join(REFS_DIR, 'q6_final_squadcam_day_avenue_d3d11.png') });

  const squadCamSky = await page.evaluate(() => {
    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    // Sample open overcast sky wedge above the eastern Main Avenue horizon (`x = 1040..1540, y = 24..108` from top, clear of SV-95 pole at x~930)
    let sum = 0, n = 0, starSpikes = 0;
    for (let y = 24; y < 108; y++) {
      for (let x = 1040; x < 1540; x++) {
        const j = ((h - 1 - y) * w + x) * 4;
        const l = 0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2];
        sum += l; n++;
        const jL = j - 4, jR = j + 4, jU = j + w * 4, jD = j - w * 4;
        const nb = 0.25 * (
          (0.2126 * px[jL] + 0.7152 * px[jL + 1] + 0.0722 * px[jL + 2]) +
          (0.2126 * px[jR] + 0.7152 * px[jR + 1] + 0.0722 * px[jR + 2]) +
          (0.2126 * px[jU] + 0.7152 * px[jU + 1] + 0.0722 * px[jU + 2]) +
          (0.2126 * px[jD] + 0.7152 * px[jD + 1] + 0.0722 * px[jD + 2])
        );
        if (l - nb > 35) starSpikes++;
      }
    }
    return {
      squadCamActive: Boolean(L.uiState?.squadCamActive),
      cardinalIdx: R._squadCam?.cardinalIdx ?? -1,
      meanSkyLuma: +(sum / Math.max(1, n)).toFixed(2),
      starSpikes
    };
  });

  const report = {
    camera,
    perfOverview,
    geomAudit,
    cutBuildingsOnHover,
    hoverStaticWrites,
    headings360,
    cut,
    squadCamSky,
    errors
  };
  console.log(JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(REFS_DIR, 'q6_final_audit_d3d11.json'), JSON.stringify(report, null, 2));

  assert.deepEqual(geomAudit.viewport, [1920, 1080]);
  assert.equal(errors.length, 0, `Console/page errors: ${errors.join('; ')}`);
  assert.equal(geomAudit.staticDrawCount, 64);
  assert.ok(geomAudit.totalStaticVerts <= 640000, `totalStaticVerts ${geomAudit.totalStaticVerts} > 640000`);
  assert.ok(perfOverview.p95FrameMs <= 16.8, `p95FrameMs ${perfOverview.p95FrameMs} > 16.8`);
  assert.equal(geomAudit.walkableViolations, 0);
  assert.equal(geomAudit.maxOverhangIntoWalkableM, 0);
  assert.equal(geomAudit.detached, 0);
  assert.equal(geomAudit.trafficLightsCount, 8);
  assert.equal(cutBuildingsOnHover, 0);
  assert.equal(hoverStaticWrites, 0);
  assert.ok(geomAudit.maxCutY <= 0.45001);
  assert.equal(cut.uncutPlayable, 0);
  assert.equal(cut.uncutOutskirts, 0);
  assert.equal(cut.plumes, 0);
  for (const [hk, hv] of Object.entries(headings360)) {
    assert.equal(hv.voidDropOffPixels, 0, `Terrain drop-off pixels at ${hk}: ${hv.voidDropOffPixels}`);
    assert.equal(hv.yellowRoofBlotchPixels, 0, `Yellow roof blotch pixels at ${hk}: ${hv.yellowRoofBlotchPixels}`);
  }
  assert.ok(headings360.deg180.roofSampledPixels > 10000);
  assert.ok(squadCamSky.squadCamActive, 'Expected SquadCam active');
  assert.ok(squadCamSky.meanSkyLuma >= 55, `Expected overcast daytime sky in SquadCam (>= 55), got ${squadCamSky.meanSkyLuma}`);
  assert.equal(squadCamSky.starSpikes, 0, `Expected 0 stars in SquadCam sky, got ${squadCamSky.starSpikes}`);
  for (const k of ['nw', 'front', 'ne1', 'ne2']) {
    assert.ok(geomAudit.fire[k].count >= 50 && geomAudit.fire[k].maxR >= 180, `Fire ${k} inactive: ${JSON.stringify(geomAudit.fire[k])}`);
  }
  assert.equal(geomAudit.fire.cold.count + geomAudit.coldHot + geomAudit.outerLitWindowsCount, 0);
} finally {
  await browser?.close();
  server.close();
}

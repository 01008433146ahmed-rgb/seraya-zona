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

  await wait(900);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await page.mouse.move(10, 10);
  await wait(1300);

  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  const audit = await page.evaluate(() => {
    const gl = R.gl;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    let coldHot = 0;
    const calls = {}, names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const draw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      const key = name.startsWith('terrain:') ? name : name.split(':')[0];
      calls[key] = (calls[key] || 0) + 1;
      return draw.apply(this, args);
    };
    try {
      L.renderer.render(L.state, L.uiState || {});
    } finally {
      gl.drawArrays = draw;
    }

    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);

    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    let bldgVerts = 0;
    for (const b of playableBlocks) bldgVerts += (b.fullBuf?.count || 0);
    const staticKeys = [
      'terrain:cleanStreets',
      'terrain:bldgPlinths',
      'terrain:instancedRubble',
      'terrain:outskirts76m',
      'terrain:outskirtsCuttableFull',
      'terrain:outskirtsCuttablePlinth',
      'terrain:solidObstacles',
      'terrain:streetPoles',
      'terrain:po2Fence',
      'prop:streetWires',
      'prop:streetProps256a'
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
    const getArr = (key) => window.__staticVboArrays.get(R.cache._map.get('terrain:' + key).buf);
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
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (b.gx >= 15 && b.gx <= 17 && b.gy >= 8 && b.gy <= 9 && arr[i + 10] > 0) coldHot++;
        checkWorldVertex(b.wx + arr[i], b.wy + arr[i + 1], b.wz + arr[i + 2]);
      }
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

    const full = getArr('outskirtsCuttableFull');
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
    for (const data of [getArr('outskirtsCuttablePlinth'), ...playableBlocks.map((b) => window.__staticVboArrays.get(b.cutBuf?.buf))]) {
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
      for (const [x0, y0, x1, y1] of rects) {
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const j = ((h - 1 - y) * w + x) * 4;
            if (px[j] >= 165 && px[j] - px[j + 2] >= 75) count++;
            maxR = Math.max(maxR, px[j]);
          }
        }
      }
      fire[key] = { count, maxR };
    }

    const staticDrawCalls = Object.entries(calls).reduce((a, [k, v]) =>
      a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v, 0);

    return {
      gpu,
      viewport: [w, h],
      staticDrawCalls,
      totalStaticVerts,
      withPlans: totalStaticVerts + plans,
      walkableViolations,
      maxOverhangIntoWalkableM,
      detached,
      maxCutY: +maxCutY.toFixed(5),
      coldHot,
      fire
    };
  });

  // Unlock diagnostic camera for close-up inspection shots of all 3 reworked ruin zones
  await page.evaluate(() => {
    window.__savedClamp = R._clampBakhmutOverviewPair;
    R._clampBakhmutOverviewPair = (x, z, ...args) => {
      const out = args.at(-1);
      out[0] = x;
      out[1] = z;
    };
    S.selectedUnitId = null;
    S.highlights = [];
  });

  const pose = async (x, z, d, p, yaw = 0, targetY = null) => {
    await page.evaluate(([x, z, d, p, yaw, targetY]) => {
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.targetX = c.goalX = x;
      c.targetZ = c.goalZ = z;
      if (targetY != null) c.targetY = c.goalY = targetY;
      c.distance = c.goalDistance = c.userCameraDistance = d;
      c.pitch = c.goalPitch = p;
      c.yaw = c.goalYaw = yaw;
    }, [x, z, d, p, yaw, targetY]);
    await wait(600);
  };

  // 1) Close-up of `front_left_6x2` (`wx = 8.0..12.0, wz = 16.48..19.52`)
  await pose(9.5, 18.2, 8.8, 0.44, -0.14, 2.35);
  await page.screenshot({ path: path.join(REFS_DIR, 'astra4_front_left_apartment_frame_clean_fire_d3d11.png') });

  // 2) Close-up framing `east_front_ruin` (`wx = 30.25..45.6, wz = 16.15..19.85`) and `СВ-1..2` (`NE-1..2`)
  await pose(36.2, 11.6, 20.5, 0.46, 0.14, 2.40);
  await page.screenshot({ path: path.join(REFS_DIR, 'astra4_east_ruin_and_ne_breaches_d3d11.png') });

  // 3) Close-up of `СЗ-дом` roof crater (`NW_BURN` at `wx = -5.05, wz = -4.65, wy = 4.93`)
  await pose(-5.05, -4.65, 6.2, 0.62, 0.34, 4.30);
  await page.screenshot({ path: path.join(REFS_DIR, 'astra4_nw_crater_no_brown_mounds_d3d11.png') });

  // Restore Overview & verify global SREZ cutaway invariants
  await page.evaluate(() => {
    R._clampBakhmutOverviewPair = window.__savedClamp;
    R.camera.targetY = R.camera.goalY = 0;
    L.renderer.alignCamera3DToFront(L.state, true);
    L.toggleGlobalBuildingCutaway(true);
  });
  await wait(1200);
  const cut = await page.evaluate(() => ({
    uncutPlayable: R._buildings.filter((b) => !b.isOutskirts && (!b.wantCut || b.currentCut < 0.99)).length,
    uncutOutskirts: R._outskirtsCuttableRecords.filter((b) => !b.wantCut || !b._frameSliced || b.currentCut < 0.99).length,
    plumes: R._step24FxTelemetry?.breachSmokeCount ?? -1
  }));

  console.log('[astra4-audit]', JSON.stringify({ perfOverview, audit, cut, errors }, null, 2));

  assert.deepEqual(audit.viewport, [1920, 1080]);
  assert.ok(audit.gpu.includes('Direct3D11'), `Expected ANGLE D3D11, got ${audit.gpu}`);
  assert.equal(audit.staticDrawCalls, 64);
  assert.ok(audit.totalStaticVerts <= 640000, `Expected totalStaticVerts <= 640000, got ${audit.totalStaticVerts}`);
  assert.ok(perfOverview.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${perfOverview.p95FrameMs}`);
  assert.equal(audit.walkableViolations, 0);
  assert.equal(audit.maxOverhangIntoWalkableM, 0);
  assert.equal(audit.detached, 0);
  assert.ok(audit.maxCutY <= 0.45001);
  assert.equal(audit.coldHot, 0);
  assert.equal(audit.fire.cold.count, 0);
  for (const k of ['nw', 'front', 'ne1', 'ne2']) {
    assert.ok(
      audit.fire[k].count >= 60 && audit.fire[k].maxR >= 185,
      `Expected fire.${k} count>=60 & maxR>=185, got ${JSON.stringify(audit.fire[k])}`
    );
  }
  assert.equal(cut.uncutPlayable, 0);
  assert.equal(cut.uncutOutskirts, 0);
  assert.equal(cut.plumes, 0);
  assert.equal(errors.length, 0);
} finally {
  await browser?.close();
  server.close();
}

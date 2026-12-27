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
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg'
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

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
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
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await page.mouse.move(10, 10);
  await wait(1500);

  // 1) Pure 120-frame steady-state performance measurement (strictly separate from readPixels)
  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  // 2) Overview pixel & static VBO audit across all 4 active fires + cold east_front_ruin
  const overviewAudit = await page.evaluate(() => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    const calls = {};
    const origDraw = gl.drawArrays;
    const byBuf = new Map();
    for (const [k, v] of R.cache._map) if (v?.buf) byBuf.set(v.buf, k);
    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    for (const b of playableBlocks) if (b.fullBuf?.buf) byBuf.set(b.fullBuf.buf, 'bldg');
    gl.drawArrays = function (mode, first, count) {
      const k = byBuf.get(this.getParameter(this.ARRAY_BUFFER_BINDING)) || 'dyn';
      calls[k] = (calls[k] || 0) + 1;
      return origDraw.call(this, mode, first, count);
    };
    L.renderer.render(S, L.uiState || {});
    gl.drawArrays = origDraw;

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);

    const FIRE_RECTS = {
      nw: [[278, 44, 361, 93], [359, 77, 426, 173]],
      front: [[541, 460, 713, 610]],
      ne1: [[1310, 69, 1389, 201]],
      ne2: [[1440, 94, 1552, 205]],
      cold: [[1418, 464, 1770, 645]]
    };
    const fire = {};
    for (const [key, rects] of Object.entries(FIRE_RECTS)) {
      let count = 0;
      let maxR = 0;
      for (const [x0, y0, x1, y1] of rects) {
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const j = ((h - 1 - y) * w + x) * 4;
            if (px[j] >= 165 && px[j] - px[j + 2] >= 75) count++;
            if (px[j] > maxR) maxR = px[j];
          }
        }
      }
      fire[key] = { count, maxR };
    }

    let totalLuma = 0;
    for (let i = 0; i < px.length; i += 4) {
      totalLuma += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    }
    const globalMeanLuma = +(totalLuma / (w * h)).toFixed(2);

    let coldHot = 0;
    let totalStaticVerts = 0;
    for (const [k, entry] of R.cache._map.entries()) {
      if (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth' && entry?.count) {
        totalStaticVerts += entry.count;
      }
    }
    for (const b of playableBlocks) {
      if (b.fullBuf?.count) totalStaticVerts += b.fullBuf.count;
      const arr = window.__staticVboArrays.get(b.fullBuf?.buf);
      if (arr && b.gx >= 15 && b.gx <= 17 && b.gy >= 8 && b.gy <= 9) {
        for (let i = 0; i + 10 < arr.length; i += 11) {
          if (arr[i + 10] > 0) coldHot++;
        }
      }
    }
    const plans = playableBlocks.reduce((n, b) => n + (b.cutBuf?.count || 0), 0);
    const staticDrawCalls = Object.entries(calls).reduce((a, [k, v]) =>
      a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v, 0);

    return {
      gpu,
      fov: R.camera.fovDeg,
      viewport: [w, h],
      globalMeanLuma,
      fire,
      coldHot,
      staticDrawCalls,
      totalStaticVerts,
      withPlans: totalStaticVerts + plans,
      outerLitWindowsCount: R._outerLitWindowsTelemetry?.outerLitWindowsCount ?? 0,
      organicFireHearthCount: R._step24FxTelemetry?.organicFireHearthCount ?? 0,
      breachSmokeCount: R._step24FxTelemetry?.breachSmokeCount ?? 0
    };
  });

  await page.screenshot({ path: path.join(REFS_DIR, 'q17_overview_four_fires_check_d3d11.png') });

  // 3) Macro close-up captures of NW roof crater (`СЗ-дом`) & front_left_6x2 burning apartment breach
  const setDiagPose = async (tx, tz, dist, pitch, yaw, targetY = null) => {
    await page.evaluate(([x, z, d, p, yw, ty]) => {
      if (!window.__savedClampQ17) {
        window.__savedClampQ17 = R._clampBakhmutOverviewPair;
        R._clampBakhmutOverviewPair = (cx, cz, ...rest) => {
          const out = rest.at(-1);
          out[0] = cx;
          out[1] = cz;
        };
      }
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.targetX = c.goalX = x;
      c.targetZ = c.goalZ = z;
      if (ty != null) c.targetY = c.goalY = ty;
      c.distance = c.goalDistance = c.userCameraDistance = d;
      c.pitch = c.goalPitch = p;
      c.yaw = c.goalYaw = yw;
    }, [tx, tz, dist, pitch, yaw, targetY]);
    await wait(650);
  };

  // Macro 1: NW roof crater (`СЗ-дом`, matching q3_nw_roof_crater_d3d11.png close-up framing!)
  await setDiagPose(-5.05, -4.65, 5.4, 0.98, 0.30, 4.10);
  const nwCloseupStats = await page.evaluate(() => {
    const gl = R.gl;
    L.renderer.render(S, L.uiState || {});
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let warmFirePx = 0, hotCorePx = 0, emberCrimsonPx = 0;
    for (let y = 200; y < 880; y++) {
      for (let x = 540; x < 1380; x++) {
        const j = ((h - 1 - y) * w + x) * 4;
        const r = px[j], g = px[j + 1], b = px[j + 2];
        if (r >= 165 && r - b >= 75) warmFirePx++;
        if (r >= 210 && g >= 135 && r - b >= 75) hotCorePx++;
        if (r >= 78 && r < 165 && r - b >= 42 && g < r * 0.65) emberCrimsonPx++;
      }
    }
    return { warmFirePx, hotCorePx, emberCrimsonPx };
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'q17_nw_crater_organic_fire_closeup_d3d11.png') });

  // Macro 2: front_left_6x2 burning 2F-3F breach close-up
  await setDiagPose(10.0, 18.6, 6.2, 0.46, -0.22, 2.05);
  const frontCloseupStats = await page.evaluate(() => {
    const gl = R.gl;
    L.renderer.render(S, L.uiState || {});
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let warmFirePx = 0, hotCorePx = 0, emberCrimsonPx = 0;
    for (let y = 180; y < 880; y++) {
      for (let x = 500; x < 1420; x++) {
        const j = ((h - 1 - y) * w + x) * 4;
        const r = px[j], g = px[j + 1], b = px[j + 2];
        if (r >= 165 && r - b >= 75) warmFirePx++;
        if (r >= 210 && g >= 135 && r - b >= 75) hotCorePx++;
        if (r >= 78 && r < 165 && r - b >= 42 && g < r * 0.65) emberCrimsonPx++;
      }
    }
    return { warmFirePx, hotCorePx, emberCrimsonPx };
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'q17_front_left_organic_fire_closeup_d3d11.png') });

  // 4) Restore Overview & verify Global СРЕЗ <= 0.450 m hides 100% of fire & smoke (`floatingFireInSrez === 0`, `cut.plumes === 0`)
  await page.evaluate(() => {
    if (window.__savedClampQ17) {
      R._clampBakhmutOverviewPair = window.__savedClampQ17;
      window.__savedClampQ17 = null;
    }
    const c = R.camera;
    c.bypassBoundsClamp = false;
    c.targetY = c.goalY = 0;
    c.targetX = c.goalX = 18;
    c.targetZ = c.goalZ = 15.7;
    c.distance = c.goalDistance = c.userCameraDistance = 38.5;
    c.pitch = c.goalPitch = 0.72;
    c.yaw = c.goalYaw = 0;
    L.toggleGlobalBuildingCutaway(true);
  });
  await wait(1250);

  const srezAudit = await page.evaluate(() => {
    const gl = R.gl;
    L.renderer.render(S, L.uiState || {});
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);

    const FIRE_RECTS = [
      [278, 44, 361, 93],
      [359, 77, 426, 173],
      [541, 460, 713, 610],
      [1310, 69, 1389, 201],
      [1440, 94, 1552, 205],
      [1418, 464, 1770, 645]
    ];
    let floatingFireInSrez = 0;
    for (const [x0, y0, x1, y1] of FIRE_RECTS) {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const j = ((h - 1 - y) * w + x) * 4;
          if (px[j] >= 165 && px[j] - px[j + 2] >= 75) floatingFireInSrez++;
        }
      }
    }
    return {
      uncutPlayable: R._buildings.filter((b) => !b.isOutskirts && (!b.wantCut || b.currentCut < 0.99)).length,
      uncutOutskirts: R._outskirtsCuttableRecords.filter((b) => !b.wantCut || !b._frameSliced || b.currentCut < 0.99).length,
      plumes: R._step24FxTelemetry?.breachSmokeCount ?? -1,
      organicHearthsInSrez: R._step24FxTelemetry?.organicFireHearthCount ?? -1,
      floatingFireInSrez
    };
  });

  const report = {
    perfOverview,
    overviewAudit,
    nwCloseupStats,
    frontCloseupStats,
    srezAudit,
    errors
  };
  fs.writeFileSync(path.join(REFS_DIR, 'q17_organic_fires_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  assert.equal(errors.length, 0, `Unexpected console/page errors: ${errors.join('; ')}`);
  assert.deepEqual(overviewAudit.viewport, [1920, 1080]);
  assert.match(overviewAudit.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.ok(perfOverview.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${perfOverview.p95FrameMs}`);
  assert.equal(overviewAudit.staticDrawCalls, 64, `Expected staticDrawCalls === 64, got ${overviewAudit.staticDrawCalls}`);
  assert.ok(overviewAudit.totalStaticVerts <= 640000, `Expected totalStaticVerts <= 640000, got ${overviewAudit.totalStaticVerts}`);
  assert.ok(overviewAudit.withPlans <= 640000, `Expected withPlans <= 640000, got ${overviewAudit.withPlans}`);
  assert.equal(overviewAudit.outerLitWindowsCount, 0);
  assert.equal(overviewAudit.coldHot, 0);
  assert.equal(overviewAudit.fire.cold.count, 0, `Expected east_front_ruin fire count === 0, got ${overviewAudit.fire.cold.count}`);
  assert.ok(overviewAudit.fire.cold.maxR <= 95, `Expected east_front_ruin maxR <= 95, got ${overviewAudit.fire.cold.maxR}`);
  assert.ok(overviewAudit.globalMeanLuma < 58, `Expected globalMeanLuma < 58, got ${overviewAudit.globalMeanLuma}`);
  assert.ok(overviewAudit.organicFireHearthCount >= 12, `Expected >= 12 active organic fire hearths, got ${overviewAudit.organicFireHearthCount}`);

  for (const key of ['nw', 'front', 'ne1', 'ne2']) {
    const f = overviewAudit.fire[key];
    assert.ok(f.count >= 60 && f.maxR >= 185, `Expected ${key} fire count >= 60 & maxR >= 185, got ${JSON.stringify(f)}`);
  }

  assert.ok(nwCloseupStats.warmFirePx >= 350 && nwCloseupStats.hotCorePx >= 30 && nwCloseupStats.emberCrimsonPx >= 80,
    `Expected rich 3-layer NW crater close-up fire/core/embers, got ${JSON.stringify(nwCloseupStats)}`);
  assert.ok(frontCloseupStats.warmFirePx >= 350 && frontCloseupStats.hotCorePx >= 30 && frontCloseupStats.emberCrimsonPx >= 80,
    `Expected rich 3-layer front_left_6x2 close-up fire/core/embers, got ${JSON.stringify(frontCloseupStats)}`);

  assert.equal(srezAudit.uncutPlayable, 0);
  assert.equal(srezAudit.uncutOutskirts, 0);
  assert.equal(srezAudit.plumes, 0);
  assert.equal(srezAudit.organicHearthsInSrez, 0);
  assert.equal(srezAudit.floatingFireInSrez, 0, `Expected floatingFireInSrez === 0, got ${srezAudit.floatingFireInSrez}`);
  console.log('[verify_organic_fires_q11_d3d11] PASS');
} finally {
  await browser?.close();
  server.close();
}

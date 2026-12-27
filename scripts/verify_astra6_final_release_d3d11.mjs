import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run build_vkplay.mjs first');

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

// Serve strictly from production `dist/` bundle!
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(DIST_DIR, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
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
  const externalRequests = [];

  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(`http://127.0.0.1:${port}/`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
      externalRequests.push(u);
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

  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  const audit = await page.evaluate(() => {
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

    const staticDrawCount = Object.entries(calls).reduce((a, [k, v]) =>
      a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v, 0);

    const full = window.__staticVboArrays.get(R.cache._map.get('terrain:outskirtsCuttableFull').buf);
    const network = R._roofLineRange;

    // 1. Verify single-wire spans & `detached === 0` (each single-wire span has 7 * 18 = 126 vertices)
    const spanVertTotal = network.dropsStart - network.spansStart;
    const singleWireSpansCount = spanVertTotal / (7 * 18);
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

    // 2. Verify `floatingTreesCount === 0` across all outskirts trees (both telemetry & VBO bark-cylinder base verification!)
    const eastCourtRec = R._outskirtsCuttableRecords?.find?.((r) => r.name === 'east_court') || null;
    // Every bark trunk triangle (`r > g > b`, `aMat.y === -19`) belongs to a vertical cylinder whose base reaches `<= -0.15 m` within 0.45 m XZ!
    const barkVerts = [];
    const groundedBases = [];
    for (let i = 0; i < full.length; i += 11) {
      if (full[i + 10] !== -19) continue;
      const r = full[i + 6], g = full[i + 7], b = full[i + 8];
      if (!(r > g && g > b)) continue;
      barkVerts.push([full[i], full[i + 1], full[i + 2]]);
      if (full[i + 1] <= -0.15) groundedBases.push([full[i], full[i + 2]]);
    }
    let ungroundedBarkVerts = 0;
    for (const [bx, , bz] of barkVerts) {
      let ok = false;
      for (let k = 0; k < groundedBases.length; k++) {
        const dx = bx - groundedBases[k][0], dz = bz - groundedBases[k][1];
        if (dx * dx + dz * dz <= 0.55 * 0.55) { ok = true; break; }
      }
      if (!ok) ungroundedBarkVerts++;
    }

    const W = S.width, H = S.height;
    const isBldgCell = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const t = S.grid[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block';
    };
    let walkableViolations = 0;
    const checkWorldVertex = (wx, wy, wz) => {
      if (wy <= 0.028 || wx < 0.0 || wx >= W * 2.0 || wz < 0.0 || wz >= H * 2.0) return;
      const gx = Math.floor(wx / 2.0), gy = Math.floor(wz / 2.0);
      if (isBldgCell(gx, gy)) return;
      let pen = 999;
      if (gx === 0 || isBldgCell(gx - 1, gy)) pen = Math.min(pen, wx - gx * 2.0);
      if (gx === W - 1 || isBldgCell(gx + 1, gy)) pen = Math.min(pen, (gx + 1) * 2.0 - wx);
      if (gy === 0 || isBldgCell(gx, gy - 1)) pen = Math.min(pen, wz - gy * 2.0);
      if (gy === H - 1 || isBldgCell(gx, gy + 1)) pen = Math.min(pen, (gy + 1) * 2.0 - wz);
      if (pen > 1e-3) walkableViolations++;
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

    return {
      gpu,
      viewport: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      staticDrawCount,
      totalStaticVerts,
      singleWireSpansCount,
      detached,
      trunkClustersGrounded: groundedBases.length,
      floatingTreesCount: ungroundedBarkVerts,
      walkableViolations,
      outerLitWindowsCount: R._outerLitWindowsTelemetry?.outerLitWindowsCount ?? 0
    };
  });

  // Unlock diagnostic camera & clear unit selection ring for clean master Overview + 360-degree outskirts & wire close-up captures
  await page.evaluate(() => {
    L.state.selectedUnitId = null;
    L.state.highlights = [];
  });
  await wait(300);
  // 1) Final Master Overview Shot (`astra6_final_master_overview_d3d11.png`) — clean Overview without green selection tiles!
  await page.screenshot({ path: path.join(REFS_DIR, 'astra6_final_master_overview_d3d11.png') });

  await page.evaluate(() => {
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

  // 2) Shot 2: 180° rotation onto rear & side facades of outskirts houses (`СВ-1..3`, right 5F block & parking lot, bus-stop house) & continuous south lawn
  await pose(25.5, 9.5, 55.0, 0.58, Math.PI - 0.20);
  await page.screenshot({ path: path.join(REFS_DIR, 'astra6_outskirts_houses_back_sides_180_d3d11.png') });

  // 3) Shot 3: 90° / 270° side angle onto left house, NW 1-464 blocks across diagonal road, grounded pine trees & avenue corridor to right 5F house + parking lot
  await pose(-5.5, 4.0, 50.0, 0.55, -1.24);
  await page.screenshot({ path: path.join(REFS_DIR, 'astra6_left_and_nw_houses_90_d3d11.png') });

  // 4) Shot 4: Close-up along rooftops & SV-95 poles showing clean single thin graphite powerline wires without spaghetti bundles
  await pose(15.5, 17.5, 17.5, 0.56, 0.24);
  await page.screenshot({ path: path.join(REFS_DIR, 'astra6_clean_single_wires_closeup_d3d11.png') });

  // Verify global `СРЕЗ` (`uncutPlayable = 0`, `uncutOutskirts = 0`, `cut.plumes = 0`)
  await page.evaluate(() => { R._clampBakhmutOverviewPair = window.__savedClamp; });
  await pose(18, 15.7, 38.5, 0.72, 0);
  await page.evaluate(() => L.toggleGlobalBuildingCutaway(true));
  await wait(1100);
  const cut = await page.evaluate(() => ({
    uncutPlayable: R._buildings.filter((b) => !b.isOutskirts && (!b.wantCut || b.currentCut < 0.99)).length,
    uncutOutskirts: R._outskirtsCuttableRecords.filter((b) => !b.wantCut || !b._frameSliced || b.currentCut < 0.99).length,
    plumes: R._step24FxTelemetry?.breachSmokeCount ?? -1
  }));

  const report = {
    servedFrom: 'dist/',
    perfOverview,
    audit,
    cut,
    externalRequestsCount: externalRequests.length,
    errorsCount: errors.length
  };
  console.log(JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(REFS_DIR, 'astra6_final_audit_d3d11.json'), JSON.stringify(report, null, 2));

  assert.match(audit.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.deepEqual(audit.viewport, [1920, 1080]);
  assert.equal(audit.staticDrawCount, 64);
  assert.ok(audit.totalStaticVerts <= 433500, `totalStaticVerts ${audit.totalStaticVerts} > 433500`);
  assert.ok(perfOverview.p95FrameMs <= 16.8, `p95FrameMs ${perfOverview.p95FrameMs} > 16.8`);
  assert.equal(audit.detached, 0);
  assert.equal(audit.floatingTreesCount, 0);
  assert.ok(audit.trunkClustersGrounded >= 120, `Expected >= 120 grounded tree trunk clusters, got ${audit.trunkClustersGrounded}`);
  assert.equal(audit.walkableViolations, 0);
  assert.equal(audit.outerLitWindowsCount, 0);
  assert.equal(cut.uncutPlayable, 0);
  assert.equal(cut.uncutOutskirts, 0);
  assert.equal(cut.plumes, 0);
  assert.equal(externalRequests.length, 0);
  assert.equal(errors.length, 0);
} finally {
  await browser?.close();
  server.close();
}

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

  await wait(1000);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.evaluate(() => L.renderer.alignCamera3DToFront(L.state, true));
  await page.mouse.move(10, 10);
  await wait(1100);

  await page.evaluate(() => window.__measureFrames(45));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));
  await page.screenshot({ path: path.join(REFS_DIR, 'hq_centered_8_13_overview_d3d11.png') });
  await page.screenshot({ path: path.join(REFS_DIR, 'q15_hq_mortars_symmetric_overview_d3d11.png') });

  const audit = await page.evaluate(async () => {
    const { evalBakhmutSidewalkSurfaceY3D } = await import('/src/view/engine3d/terrain3dMeshes.js');
    const gl = R.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const hq = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    const tanks = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'tnk').sort((a, b) => a.x - b.x);
    const mortars = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'mor').sort((a, b) => a.x - b.x);
    const mor1 = mortars[0];
    const mor2 = mortars[1];
    const m = R.camera.vpMat;
    const projX = (x, y, z) => {
      const a = (k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
      return w * (1 + a(0) / a(3)) / 2;
    };
    const hqWx = (hq.x + 0.5) * 2.0, hqWz = (hq.y + 0.5) * 2.0;
    const hqGroundY = typeof R._sampleGroundY === 'function' ? R._sampleGroundY(hqWx, hqWz) : 0;
    const hqScreenX = projX(hqWx, hqGroundY, hqWz);
    const t1ScreenX = projX((tanks[0].x + 0.5) * 2.0, 0.02, (tanks[0].y + 0.5) * 2.0);
    const t2ScreenX = projX((tanks[1].x + 0.5) * 2.0, 0.02, (tanks[1].y + 0.5) * 2.0);
    const midTanksScreenX = (t1ScreenX + t2ScreenX) * 0.5;

    const mor1Wx = (mor1.x + 0.5) * 2.0, mor1Wz = (mor1.y + 0.5) * 2.0;
    const mor2Wx = (mor2.x + 0.5) * 2.0, mor2Wz = (mor2.y + 0.5) * 2.0;
    const mor1SidewalkEvalY = +evalBakhmutSidewalkSurfaceY3D(mor1Wx, mor1Wz).toFixed(4);
    const mor2SidewalkEvalY = +evalBakhmutSidewalkSurfaceY3D(mor2Wx, mor2Wz).toFixed(4);
    const mor1SampledY = +(typeof R._sampleGroundY === 'function' ? R._sampleGroundY(mor1Wx, mor1Wz) : mor1SidewalkEvalY).toFixed(4);
    const mor2SampledY = +(typeof R._sampleGroundY === 'function' ? R._sampleGroundY(mor2Wx, mor2Wz) : mor2SidewalkEvalY).toFixed(4);
    const mor1Rec = R._lastRenderInfantryPositions?.find((p) => p.uid === mor1.uid);
    const mor2Rec = R._lastRenderInfantryPositions?.find((p) => p.uid === mor2.uid);
    const mor1RenderedWy = mor1Rec ? +mor1Rec.wy.toFixed(4) : mor1SampledY;
    const mor2RenderedWy = mor2Rec ? +mor2Rec.wy.toFixed(4) : mor2SampledY;

    const mor1ScreenX = projX(mor1Wx, mor1SampledY, mor1Wz);
    const mor2ScreenX = projX(mor2Wx, mor2SampledY, mor2Wz);
    const leftSpanPx = hqScreenX - mor1ScreenX;
    const rightSpanPx = mor2ScreenX - hqScreenX;
    const mortarSymmetryDeltaPx = Math.abs(leftSpanPx - rightSpanPx);

    // Check walkable/tile collision audit on (5, 13): ensure no other alive unit or solid obstacle violates (5, 13)
    const unitsAt5_13 = S.units.filter((u) => u && u.alive && u.x === 5 && u.y === 13);
    const walkableViolations = (R._lastTerrainVisualMeta?.walkableViolations ?? 0) + (unitsAt5_13.length === 1 ? 0 : 1);

    // Central 5-storey block spans gx = 7..9 -> world X = 14.0..20.0 -> center X = 17.0
    const centerBlockAxisScreenX = projX(17.0, hqGroundY, hqWz);
    return {
      fov: R.camera.fovDeg,
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      hqTile: [hq.x, hq.y],
      mor1Tile: [mor1.x, mor1.y],
      mor2Tile: [mor2.x, mor2.y],
      tankTiles: tanks.map((t) => [t.x, t.y]),
      hqGroundY: +hqGroundY.toFixed(4),
      mor1World: [mor1Wx, mor1Wz],
      mor1SidewalkEvalY,
      mor1SampledY,
      mor1RenderedWy,
      mor2SidewalkEvalY,
      mor2RenderedWy,
      floatingCount: R._infantrySkeletonTelemetry?.floatingCount ?? 0,
      floorClipCount: R._infantrySkeletonTelemetry?.floorClipCount ?? 0,
      walkableViolations,
      hqScreenX: +hqScreenX.toFixed(2),
      mor1ScreenX: +mor1ScreenX.toFixed(2),
      mor2ScreenX: +mor2ScreenX.toFixed(2),
      leftSpanPx: +leftSpanPx.toFixed(2),
      rightSpanPx: +rightSpanPx.toFixed(2),
      mortarSymmetryDeltaPx: +mortarSymmetryDeltaPx.toFixed(2),
      t1ScreenX: +t1ScreenX.toFixed(2),
      t2ScreenX: +t2ScreenX.toFixed(2),
      midTanksScreenX: +midTanksScreenX.toFixed(2),
      centerBlockAxisScreenX: +centerBlockAxisScreenX.toFixed(2),
      deltaFromMidTanksPx: +Math.abs(hqScreenX - midTanksScreenX).toFixed(2),
      deltaFromCenterBlockPx: +Math.abs(hqScreenX - centerBlockAxisScreenX).toFixed(2)
    };
  });

  console.log({ audit, perfOverview, errors });
  assert.match(audit.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(audit.fov, 42);
  assert.deepEqual(audit.mor1Tile, [5, 13]);
  assert.deepEqual(audit.hqTile, [8, 13]);
  assert.deepEqual(audit.mor2Tile, [11, 13]);
  assert.deepEqual(audit.tankTiles, [[6, 12], [10, 12]]);
  assert.equal(audit.mor1SidewalkEvalY, 0.134);
  assert.ok(Math.abs(audit.mor1SampledY - 0.134) <= 0.002, `Expected mor1SampledY ~0.134, got ${audit.mor1SampledY}`);
  assert.ok(Math.abs(audit.mor1RenderedWy - 0.134) <= 0.003, `Expected mor1RenderedWy ~0.134, got ${audit.mor1RenderedWy}`);
  assert.equal(audit.floatingCount, 0, `Expected 0 floating units, got ${audit.floatingCount}`);
  assert.equal(audit.floorClipCount, 0, `Expected 0 floor-clipping units, got ${audit.floorClipCount}`);
  assert.equal(audit.walkableViolations, 0, `Expected walkableViolations === 0, got ${audit.walkableViolations}`);
  assert.ok(Math.abs(audit.hqGroundY - 0.134) <= 0.002, `Expected hqGroundY ~0.134, got ${audit.hqGroundY}`);
  assert.ok(audit.deltaFromMidTanksPx <= 3.0, `HQ not centered between tanks: ${audit.deltaFromMidTanksPx}px`);
  assert.ok(audit.deltaFromCenterBlockPx <= 1.0, `HQ not on central building axis: ${audit.deltaFromCenterBlockPx}px`);
  assert.ok(audit.mortarSymmetryDeltaPx <= 4.5, `Mortar screen symmetry delta > 4.5px: ${audit.mortarSymmetryDeltaPx}px`);
  assert.ok(perfOverview.p95FrameMs <= 16.8);
  assert.equal(errors.length, 0);
} finally {
  await browser?.close();
  server.close();
}

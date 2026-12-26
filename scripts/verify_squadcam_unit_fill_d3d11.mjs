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

  await wait(900);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.evaluate(() => L.renderer.alignCamera3DToFront(L.state, true));
  await wait(800);

  const overviewAudit = await page.evaluate(() => {
    const gl = R.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) {
      sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    }
    return {
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      overviewSquadBlend: +(R._squadBlend || 0).toFixed(4),
      overviewGlobalMeanLuma: +(sum / (w * h)).toFixed(2)
    };
  });

  // Place selected infantry squad ШТ-2 inside a shaded alley between 5-storey blocks (x=6, y=8)
  // and enter SquadCam (ОТ ОТРЯДА) so the troopers stand in deep urban canyon shadow.
  await page.evaluate(() => {
    const u = S.units.find((x) => x.id === S.selectedUnitId) || S.units.find((x) => x.team === 'player' && x.alive);
    const alleyCandidates = [[6, 8], [10, 8], [6, 9], [10, 9]];
    for (const [gx, gy] of alleyCandidates) {
      const t = S.grid[gy]?.[gx]?.type;
      const occ = S.units.some((o) => o.alive && o.id !== u.id && o.x === gx && o.y === gy);
      if (t !== 'building' && t !== 'urban_block' && !occ) {
        u.x = gx;
        u.y = gy;
        break;
      }
    }
    L.renderer.render(S, L.uiState || {});
  });
  await page.click('#hud6a-cam-mode-btn', { timeout: 6000 });
  await page.mouse.move(10, 10);
  await wait(1400);

  await page.evaluate(() => window.__measureFrames(45));
  const perfSquadCam = await page.evaluate(() => window.__measureFrames(120));

  await page.screenshot({ path: path.join(REFS_DIR, 'squadcam_unit_fill_light_d3d11.png') });

  const squadCamAudit = await page.evaluate(() => {
    const gl = R.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) {
      sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    }
    const u = S.units.find((x) => x.id === S.selectedUnitId);
    const ux = (u.x + 0.5) * 2.0, uz = (u.y + 0.5) * 2.0;
    const m = R.camera.vpMat;
    const project = (x, y, z) => {
      const a = (k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
      const cw = a(3);
      return [w * (1 + a(0) / cw) / 2, h * (1 + a(1) / cw) / 2];
    };
    // Project the squad cluster bounding box (heights 0.25..1.15m around the alley tile center)
    const pts = [];
    for (const dx of [-0.62, 0.0, 0.62]) {
      for (const dz of [-0.62, 0.0, 0.62]) {
        for (const dy of [0.22, 0.68, 1.08]) pts.push(project(ux + dx, dy, uz + dz));
      }
    }
    const minX = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[0]))));
    const maxX = Math.min(w - 1, Math.ceil(Math.max(...pts.map((p) => p[0]))));
    const minY = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1]))));
    const maxY = Math.min(h - 1, Math.ceil(Math.max(...pts.map((p) => p[1]))));
    const unitLumas = [];
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const j = (y * w + x) * 4;
        const r = px[j], g = px[j + 1], b = px[j + 2];
        // Filter trooper olive/khaki/steel pixels (exclude dark blue-grey shadowed asphalt where b > g + 3)
        if (g >= b - 1 && (r + g + b) > 30) {
          unitLumas.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
        }
      }
    }
    unitLumas.sort((a, b) => a - b);
    const meanUnit = unitLumas.length ? unitLumas.reduce((s, v) => s + v, 0) / unitLumas.length : 0;
    const p75Unit = unitLumas.length ? unitLumas[Math.floor(unitLumas.length * 0.75)] : 0;
    return {
      unitTile: [u.x, u.y],
      squadCamActive: Boolean(R.isSquadCamActive()),
      squadBlend: +(R._squadBlend || 0).toFixed(4),
      squadCamGlobalMeanLuma: +(sum / (w * h)).toFixed(2),
      unitSamplePx: unitLumas.length,
      unitShadowMeanLuma: +meanUnit.toFixed(2),
      unitShadowP75Luma: +p75Unit.toFixed(2)
    };
  });

  console.log({ overviewAudit, perfSquadCam, squadCamAudit, errors });
  assert.match(overviewAudit.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(overviewAudit.overviewSquadBlend, 0);
  assert.ok(overviewAudit.overviewGlobalMeanLuma < 58);
  assert.ok(squadCamAudit.squadCamActive && squadCamAudit.squadBlend === 1);
  assert.ok(squadCamAudit.squadCamGlobalMeanLuma < 58, `SquadCam too bright: ${squadCamAudit.squadCamGlobalMeanLuma}`);
  assert.ok(squadCamAudit.unitSamplePx > 400 && squadCamAudit.unitShadowMeanLuma >= 24,
    `Troopers too dark in alley shadow: ${JSON.stringify(squadCamAudit)}`);
  assert.ok(perfSquadCam.p95FrameMs <= 16.8, `p95FrameMs too high: ${perfSquadCam.p95FrameMs}`);
  assert.equal(errors.length, 0);
  fs.writeFileSync(path.join(REFS_DIR, 'squadcam_unit_fill_audit.json'), JSON.stringify({ overviewAudit, perfSquadCam, squadCamAudit }, null, 2));
} finally {
  await browser?.close();
  server.close();
}

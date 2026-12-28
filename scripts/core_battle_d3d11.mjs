import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

export async function withBattle(directory, verify) {
const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, directory);
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` before this gate');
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
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(DIST_DIR, '.' + rel);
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

  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });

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
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state?.units?.length > 10, null, { timeout: 30000 });

  

  const budget = await page.evaluate(async () => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront(L.state, true);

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

    await window.__measureFrames(35);
    const perfOverview = await window.__measureFrames(110);

    const gl = R.gl;
    window.__staticDrawCount = () => {
      const names = new Map();
      for (const [k,v] of R.cache._map) names.set(v.buf,k);
      const draw = gl.drawArrays;
      let count = 0;
      window.__pass = {};
      gl.drawArrays = function (...args) {
        const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
        const [, , w, h] = gl.getParameter(gl.VIEWPORT);
        if (w === gl.drawingBufferWidth && h === gl.drawingBufferHeight &&
            (name.startsWith('bldg:') || (name.startsWith('terrain:') && name !== 'terrain:solidGroundDepth'))) {
          count++;
          const k = name.startsWith('bldg:') ? 'bldg' : name;
          __pass[k] = (__pass[k] || 0) + 1;
        }
        return draw.apply(this,args);
      };
      try {
        L.renderer.render(L.state,L.uiState || {});
      } finally {
        gl.drawArrays = draw;
      }
      return count;
    };
    const staticDrawCount = window.__staticDrawCount();
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *, #settings-modal, #settings-modal *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');

    return { gpu, staticDrawCount, pass:__pass, perfOverview, backdropFilterUsed };
  });
  console.log(budget);
  await verify(page, REFS_DIR, budget);
  assert.deepEqual(errors, []);
  assert.match(budget.gpu, /Direct3D11/);
  assert.equal(budget.staticDrawCount, 64);
  assert.equal(budget.backdropFilterUsed, false);
  assert.ok(budget.perfOverview.p95FrameMs <= 16.8);
} finally {
  await browser?.close();
  server.close();
}
}

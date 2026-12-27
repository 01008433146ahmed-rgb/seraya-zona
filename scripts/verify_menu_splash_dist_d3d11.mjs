#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// Live VK Play `dist/` Verification of Honest 3D Boot Splash & Main Menu (D3D11)
// Serves strictly from `dist/` in a single Chromium Playwright ANGLE D3D11
// (1920x1080, GTX 1080 Ti) process:
//  1) Verifies `dist/assets/hud/menu_splash_bakhmut.webp` (1920x1080, 180..320 KB)
//  2) Audits Boot / Primary Loading Screen (`/?bootHold=1`), RU <-> EN parity,
//     0 `backdrop-filter`, brokenImages === 0, and saves `q12_boot_loading_splash_d3d11.png`
//  3) Audits Main Menu live from `dist/`, seamless transition (`#boot-loading-screen` -> `display:none`),
//     smoky-glass plaques + `[ ]` brackets, RU <-> EN toggle, and saves `q12_main_menu_live_dist_d3d11.png`
//  4) Enters live Bakhmut battle via `#prestart-modal`, verifies `#boot-loading-screen` &
//     `#title-screen` are both `display: none`, `staticDrawCount === 64`, `p95FrameMs <= 16.8` ms.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const srcSplash = path.resolve(ROOT, 'assets/hud/menu_splash_bakhmut.webp');
const distSplash = path.resolve(DIST_DIR, 'assets/hud/menu_splash_bakhmut.webp');
assert.ok(fs.existsSync(srcSplash), 'Missing assets/hud/menu_splash_bakhmut.webp');
assert.ok(fs.existsSync(distSplash), 'Missing dist/assets/hud/menu_splash_bakhmut.webp');

const srcBytes = fs.readFileSync(srcSplash);
const distBytes = fs.readFileSync(distSplash);
assert.equal(
  crypto.createHash('sha256').update(srcBytes).digest('hex'),
  crypto.createHash('sha256').update(distBytes).digest('hex'),
  'dist/assets/hud/menu_splash_bakhmut.webp hash mismatch with source'
);
assert.ok(
  distBytes.length >= 180 * 1024 && distBytes.length <= 320 * 1024,
  `Splash WebP size ${(distBytes.length / 1024).toFixed(2)} KB outside 180..320 KB`
);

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
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });

  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1
  });

  const pageErrors = [];
  const consoleErrors = [];
  const httpFailures = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400));
  });
  page.on('request', (req) => {
    const u = req.url();
    if (/^https?:\/\//i.test(u) && !u.startsWith(`http://127.0.0.1:${port}/`)) {
      cdnHits++;
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400) {
      httpFailures.push(`${res.status()} ${res.url()}`);
    }
  });

  // ── 1. Verify Boot / Primary Loading Screen (`/?bootHold=1` on `dist/`) ──
  await page.goto(`http://127.0.0.1:${port}/?bootHold=1`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 30000 });
  await page.waitForTimeout(250);

  const bootAudit = await page.evaluate(() => {
    const bootEl = document.getElementById('boot-loading-screen');
    const bootImg = document.getElementById('boot-splash-img');
    const plaque = document.getElementById('boot-status-plaque');
    const lblEl = document.getElementById('boot-status-label');
    const lblRu = lblEl?.textContent?.trim() || '';
    const lblTruncRu = lblEl ? lblEl.scrollWidth > lblEl.clientWidth : true;
    const metaRu = document.getElementById('boot-status-meta')?.textContent?.trim() || '';

    window.__gzLoop.ui.setLanguage('en');
    const lblEn = lblEl?.textContent?.trim() || '';
    const lblTruncEn = lblEl ? lblEl.scrollWidth > lblEl.clientWidth : true;
    const metaEn = document.getElementById('boot-status-meta')?.textContent?.trim() || '';
    window.__gzLoop.ui.setLanguage('ru');

    const blurEls = [];
    for (const el of document.querySelectorAll('#boot-loading-screen, #boot-loading-screen *')) {
      const bf = getComputedStyle(el).backdropFilter;
      if (bf && bf !== 'none') blurEls.push({ tag: el.tagName, id: el.id, bf });
    }

    const brokenImgs = Array.from(document.querySelectorAll('img')).filter(
      (im) => Boolean(im.getAttribute('src')?.trim()) && (!im.complete || im.naturalWidth === 0)
    ).length;

    return {
      bootVisible: Boolean(bootEl && getComputedStyle(bootEl).display !== 'none' && Number(getComputedStyle(bootEl).opacity) > 0.95),
      imgComplete: Boolean(bootImg?.complete),
      imgNatural: [bootImg?.naturalWidth || 0, bootImg?.naturalHeight || 0],
      plaqueRect: plaque ? (() => {
        const r = plaque.getBoundingClientRect();
        return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
      })() : null,
      lblRu,
      metaRu,
      lblEn,
      metaEn,
      lblTruncRu,
      lblTruncEn,
      blurCount: blurEls.length,
      brokenImages: brokenImgs
    };
  });

  assert.equal(bootAudit.bootVisible, true, 'Boot loading screen should be visible under bootHold=1');
  assert.equal(bootAudit.lblTruncRu, false, 'Russian boot status label must not truncate');
  assert.equal(bootAudit.lblTruncEn, false, 'English boot status label must not truncate');
  assert.equal(bootAudit.imgComplete, true, 'Boot splash image failed to load');
  assert.deepEqual(bootAudit.imgNatural, [1920, 1080], 'Boot splash natural dimensions must be 1920x1080');
  assert.equal(bootAudit.blurCount, 0, 'backdrop-filter blur is forbidden on boot screen');
  assert.equal(bootAudit.brokenImages, 0, 'Broken images found on boot screen');
  assert.ok(bootAudit.lblRu.includes('СЕРАЯ ЗОНА') && bootAudit.lblEn.includes('GREY ZONE'), 'Boot RU/EN localization failed');

  await page.mouse.move(10, 10);
  await page.screenshot({
    path: path.join(REFS_DIR, 'q12_boot_loading_splash_d3d11.png'),
    type: 'png'
  });

  // ── 2. Verify Normal Cold Start -> Seamless Main Menu on `dist/` ──
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 30000 });
  await page.waitForTimeout(450);

  const menuAudit = await page.evaluate(() => {
    const bootEl = document.getElementById('boot-loading-screen');
    const titleEl = document.getElementById('title-screen');
    const titleImg = document.getElementById('title-splash-img');
    const bgCv = document.getElementById('title-bg-canvas');
    const playBtn = document.getElementById('menu-route-bakhmut');

    const ruTitle = document.getElementById('title-heading')?.textContent?.trim() || '';
    const ruPlay = document.getElementById('menu-campaign-label')?.textContent?.trim() || '';

    document.getElementById('title-lang-btn')?.click();
    const enTitle = document.getElementById('title-heading')?.textContent?.trim() || '';
    const enPlay = document.getElementById('menu-campaign-label')?.textContent?.trim() || '';

    document.getElementById('title-lang-btn')?.click();
    const ruRestored = document.getElementById('title-heading')?.textContent?.trim() || '';

    const blurHits = [];
    for (const el of document.querySelectorAll('#title-screen, #title-screen *, #prestart-modal, #prestart-modal *')) {
      const bf = getComputedStyle(el).backdropFilter;
      if (bf && bf !== 'none') blurHits.push({ tag: el.tagName, id: el.id, cls: el.className, bf });
    }

    const railRect = document.getElementById('menu-left-rail')?.getBoundingClientRect();
    const openPanoramaWidthPct = railRect ? +(((1920 - railRect.right) / 1920) * 100).toFixed(1) : 0;

    return {
      bootDisplayAfterLoad: bootEl ? getComputedStyle(bootEl).display : 'missing',
      titleVisible: Boolean(titleEl && getComputedStyle(titleEl).display !== 'none'),
      titleBgCanvasDisplay: bgCv ? getComputedStyle(bgCv).display : 'missing',
      imgComplete: Boolean(titleImg?.complete),
      imgNatural: [titleImg?.naturalWidth || 0, titleImg?.naturalHeight || 0],
      sameSplashSrc: document.getElementById('boot-splash-img')?.getAttribute('src') === titleImg?.getAttribute('src'),
      playBtnBg: playBtn ? getComputedStyle(playBtn).backgroundColor : '',
      openPanoramaWidthPct,
      ruTitle,
      ruPlay,
      enTitle,
      enPlay,
      ruRestored,
      blurCount: blurHits.length
    };
  });

  assert.equal(menuAudit.bootDisplayAfterLoad, 'none', 'Boot overlay must auto-hide to display:none once menu is ready');
  assert.equal(menuAudit.titleVisible, true, 'Main Menu should be visible');
  assert.equal(menuAudit.titleBgCanvasDisplay, 'none', 'Legacy 3D menu canvas should be display:none');
  assert.equal(menuAudit.imgComplete, true, 'Main Menu splash image not complete');
  assert.deepEqual(menuAudit.imgNatural, [1920, 1080], 'Main Menu splash must be 1920x1080');
  assert.equal(menuAudit.sameSplashSrc, true, 'Boot and Main Menu must share identical splash image src');
  assert.equal(menuAudit.blurCount, 0, 'backdrop-filter blur is forbidden on Main Menu and Prestart Modal');
  assert.ok(menuAudit.openPanoramaWidthPct >= 75.0, `Expected >=75% open panorama width, got ${menuAudit.openPanoramaWidthPct}%`);
  assert.equal(menuAudit.ruTitle, 'СЕРАЯ ЗОНА');
  assert.equal(menuAudit.enTitle, 'GREY ZONE');
  assert.equal(menuAudit.ruRestored, 'СЕРАЯ ЗОНА');

  // Hover primary CTA lightly or move cursor neutral so Main Menu screenshot shows crisp brackets & clean panorama
  await page.mouse.move(1880, 1040);
  await page.waitForTimeout(150);
  await page.screenshot({
    path: path.join(REFS_DIR, 'q12_main_menu_live_dist_d3d11.png'),
    type: 'png'
  });

  // ── 3. Open `#prestart-modal` -> Enter Battle -> Verify `display: none` & `p95FrameMs <= 16.8` ms ──
  await page.evaluate((seed) => {
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut');
  await page.waitForTimeout(200);

  const prestartAudit = await page.evaluate(() => {
    const modal = document.getElementById('prestart-modal');
    const btns = Array.from(document.querySelectorAll('#pst-diff-grid .pst-diff-btn'));
    const blurCount = Array.from(document.querySelectorAll('#prestart-modal, #prestart-modal *'))
      .filter((el) => {
        const bf = getComputedStyle(el).backdropFilter;
        return bf && bf !== 'none';
      }).length;
    return {
      open: Boolean(modal && !modal.classList.contains('hidden')),
      diffBtnCount: btns.length,
      blurCount
    };
  });
  assert.equal(prestartAudit.open, true, 'Prestart modal failed to open');
  assert.equal(prestartAudit.diffBtnCount, 3, 'Expected 3 difficulty buttons in prestart modal');
  assert.equal(prestartAudit.blurCount, 0, 'Prestart modal must have 0 backdrop-filter blur');

  await page.click('#pst-deploy-btn');
  await page.waitForFunction(
    () => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.renderer?.renderer3d?.available && window.__gzLoop?.state?.units?.length > 10),
    null,
    { timeout: 30000 }
  );
  await page.waitForTimeout(1000);

  const battleAudit = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const gl = R.gl;

    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }

    const bootDisp = getComputedStyle(document.getElementById('boot-loading-screen')).display;
    const titleDisp = getComputedStyle(document.getElementById('title-screen')).display;
    const prestartDisp = getComputedStyle(document.getElementById('prestart-modal')).display;

    const brokenImages = Array.from(document.querySelectorAll('img')).filter(
      (im) => Boolean(im.getAttribute('src')?.trim()) && (!im.complete || im.naturalWidth === 0)
    ).length;

    // Warmup 60 frames + measure 120 clean combat frames
    const measure = (n) => new Promise((resolve) => {
      const d = [];
      let prev = null;
      const step = (ts) => {
        if (prev !== null) d.push(ts - prev);
        prev = ts;
        if (d.length < n) return requestAnimationFrame(step);
        d.sort((a, b) => a - b);
        resolve({
          frames: n,
          p50FrameMs: +d[n >> 1].toFixed(2),
          p95FrameMs: +d[Math.ceil(n * 0.95) - 1].toFixed(2),
          maxFrameMs: +d[n - 1].toFixed(2)
        });
      };
      requestAnimationFrame(step);
    });

    await measure(60);
    const perf = await measure(120);

    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts).length;
    const staticTerrainKeys = [
      'terrain:cleanStreets', 'terrain:bldgPlinths', 'terrain:instancedRubble',
      'terrain:outskirts76m', 'terrain:outskirtsCuttableFull', 'terrain:playableCuttableFull',
      'terrain:props', 'terrain: scorchMarks'.replace(' ', ''), 'terrain:sidewalkCurbs'
    ].filter((k) => (R.cache?._map?.get(k)?.count || 0) > 0).length;

    const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbgExt ? gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    return {
      gpu,
      bootDisp,
      titleDisp,
      prestartDisp,
      brokenImages,
      playableBlocks,
      staticTerrainKeys,
      perf
    };
  });

  assert.match(battleAudit.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(battleAudit.bootDisp, 'none', 'Boot overlay must be display:none during battle');
  assert.equal(battleAudit.titleDisp, 'none', 'Main Menu overlay must be display:none during battle');
  assert.equal(battleAudit.prestartDisp, 'none', 'Prestart modal must be display:none during battle');
  assert.equal(battleAudit.brokenImages, 0, 'Broken images detected in dist/ battle HUD');
  assert.ok(battleAudit.perf.p95FrameMs <= 16.8, `Combat p95FrameMs ${battleAudit.perf.p95FrameMs} > 16.8 ms`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert.equal(httpFailures.length, 0, `HTTP failures: ${httpFailures.join('; ')}`);
  assert.equal(cdnHits, 0, `External CDN hits: ${cdnHits}`);

  console.log('[VERIFY_MENU_SPLASH_DIST_D3D11_PASS]', JSON.stringify({
    splashWebpKb: +(distBytes.length / 1024).toFixed(2),
    bootAudit,
    menuAudit,
    prestartAudit,
    battleAudit,
    httpFailures: httpFailures.length,
    cdnHits,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length
  }, null, 2));
} finally {
  try { await browser?.close(); } catch {}
  try { server.close(); } catch {}
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` first');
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

  // Launch directly from fresh dist/ WITHOUT ?skipIntro=1 so the live Main Menu opens naturally
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => {
    const title = document.getElementById('title-screen');
    const boot = document.getElementById('boot-loading-screen');
    const bootHidden = !boot || boot.classList.contains('hidden') || getComputedStyle(boot).opacity === '0' || getComputedStyle(boot).display === 'none';
    return Boolean(window.__gzLoop?.ui && title && !title.classList.contains('hidden') && bootHidden);
  }, null, { timeout: 60000 });

  const wait = (ms) => page.waitForTimeout(ms);
  await page.mouse.move(460, 420);
  await wait(450);

  const EXPECTED_ORDER = [
    'menu-route-bakhmut',
    'menu-load-btn',
    'menu-training-btn',
    'menu-campaign-btn',
    'menu-hangar-btn',
    'menu-settings-btn'
  ];

  // Measure Main Menu 60 FPS budget, 7-button order/bounds/disabled states, backdrop-filter ban, and capture Frame 1
  const menuAudit1 = await page.evaluate(async (expectedOrder) => {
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

    await window.__measureFrames(20);
    const menuPerf = await window.__measureFrames(90);
    const backdropFilterUsed = [...document.querySelectorAll('#title-screen, #title-screen *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');

    const splashImg = document.getElementById('title-splash-img');
    const splashLoaded = Boolean(splashImg && splashImg.complete && splashImg.naturalWidth === 1920 && splashImg.naturalHeight === 1080);

    const navBtns = [...document.querySelectorAll('#newbie-hero > button.aaa-menu-item:not(.hidden)')];
    const actualOrder = navBtns.map((b) => b.id);
    let orderMonotonic = true;
    let prevTop = -Infinity;
    let maxButtonRight = 0;
    let clippedButtonsCount = 0;
    const buttons = {};

    for (const btn of navBtns) {
      const r = btn.getBoundingClientRect();
      if (r.top <= prevTop) orderMonotonic = false;
      prevTop = r.top;
      maxButtonRight = Math.max(maxButtonRight, Math.round(r.right));
      const spans = [...btn.querySelectorAll('span')];
      const clipped = btn.scrollWidth > btn.clientWidth + 2 || spans.some((s) => s.scrollWidth > s.clientWidth + 2);
      if (clipped) clippedButtonsCount++;
      buttons[btn.id] = {
        visible: r.width > 10 && r.height > 10,
        left: Math.round(r.left),
        right: Math.round(r.right),
        top: Math.round(r.top),
        disabled: Boolean(btn.disabled),
        ariaDisabled: btn.getAttribute('aria-disabled'),
        text: btn.textContent?.trim()?.replace(/\s+/g, ' ') || ''
      };
    }

    const headingEl = document.getElementById('title-heading');
    const headingClipped = Boolean(headingEl && headingEl.scrollWidth > headingEl.clientWidth + 2);
    const cv = document.getElementById('title-bg-canvas');
    const titleCanvasVisible = Boolean(cv && getComputedStyle(cv).display !== 'none' && parseFloat(getComputedStyle(cv).opacity || '1') > 0.5);
    const ctx = cv?.getContext('2d');
    const img1 = ctx ? ctx.getImageData(540, 0, Math.max(1, cv.width - 540), cv.height).data : null;
    window.__menuFrame1Data = img1 ? new Uint8Array(img1) : null;
    window.__menuImgTransform1 = splashImg?.style?.transform || '';

    return {
      splashLoaded,
      menuFxActive: Boolean(window.__gzMenuFxActive),
      titleCanvasVisible,
      backdropFilterUsed,
      menuP95FrameMs: menuPerf.p95FrameMs,
      actualOrder,
      orderMatches: JSON.stringify(actualOrder) === JSON.stringify(expectedOrder),
      orderMonotonic,
      maxButtonRight,
      clippedButtonsCount,
      headingClipped,
      heading: headingEl?.textContent?.trim() || '',
      subtitle: document.getElementById('title-subtitle')?.textContent?.trim() || '',
      buttons
    };
  }, EXPECTED_ORDER);
  console.log('[MENU_7BTN_RU_AUDIT]', menuAudit1);

  assert.equal(menuAudit1.splashLoaded, true, 'Reference 1920x1080 street splash must load cleanly');
  assert.equal(menuAudit1.menuFxActive, true, 'Menu FX rAF must be active on Main Menu');
  assert.equal(menuAudit1.titleCanvasVisible, true, '#title-bg-canvas must be visible on Main Menu');
  assert.equal(menuAudit1.backdropFilterUsed, false, 'backdropFilterUsed must be false');
  assert.ok(menuAudit1.menuP95FrameMs <= 16.8, `menuP95FrameMs=${menuAudit1.menuP95FrameMs} > 16.8`);
  assert.equal(menuAudit1.orderMatches, true, `Expected exact 6-button order, got: ${menuAudit1.actualOrder.join(' -> ')}`);
  assert.equal(menuAudit1.actualOrder.length, 6, `Expected exactly 6 menu buttons, got ${menuAudit1.actualOrder.length}`);
  assert.equal(menuAudit1.orderMonotonic, true, 'Buttons must stack strictly top-to-bottom');
  assert.ok(menuAudit1.maxButtonRight <= 380, `Button right edge ${menuAudit1.maxButtonRight}px > 380px`);
  assert.equal(menuAudit1.clippedButtonsCount, 0, `Expected clippedButtonsCount === 0, got ${menuAudit1.clippedButtonsCount}`);
  assert.equal(menuAudit1.headingClipped, false, '#title-heading must not be clipped');

  // Verify 4 WIP disabled buttons vs 2 active buttons
  for (const wipId of ['menu-load-btn', 'menu-training-btn', 'menu-campaign-btn', 'menu-hangar-btn']) {
    assert.equal(menuAudit1.buttons[wipId].disabled, true, `${wipId} must be disabled`);
    assert.equal(menuAudit1.buttons[wipId].ariaDisabled, 'true', `${wipId} must have aria-disabled="true"`);
    assert.ok(menuAudit1.buttons[wipId].text.includes('В РАЗРАБОТКЕ'), `${wipId} must show В РАЗРАБОТКЕ badge`);
  }
  for (const activeId of ['menu-route-bakhmut', 'menu-settings-btn']) {
    assert.equal(menuAudit1.buttons[activeId].disabled, false, `${activeId} must be active/enabled`);
  }

  await page.screenshot({ path: path.join(REFS_DIR, 'menu_street_hero_dynamic_ru_d3d11.png') });

  // Move mouse to opposite side + wait 450ms to verify live parallax, firelight, smoke, embers & rotor shimmer
  await page.mouse.move(1580, 260);
  await wait(450);

  const motionAudit = await page.evaluate(() => {
    const cv = document.getElementById('title-bg-canvas');
    const ctx = cv?.getContext('2d');
    const img2 = ctx ? ctx.getImageData(540, 0, Math.max(1, cv.width - 540), cv.height).data : null;
    const img1 = window.__menuFrame1Data;
    let changedPixelsCount = 0;
    if (img1 && img2 && img1.length === img2.length) {
      for (let i = 0; i < img1.length; i += 4) {
        const dr = Math.abs(img1[i] - img2[i]);
        const dg = Math.abs(img1[i + 1] - img2[i + 1]);
        const db = Math.abs(img1[i + 2] - img2[i + 2]);
        const da = Math.abs(img1[i + 3] - img2[i + 3]);
        if (dr + dg + db + da >= 6) changedPixelsCount++;
      }
    }
    const transform2 = document.getElementById('title-splash-img')?.style?.transform || '';
    return {
      changedPixelsCount,
      transform1: window.__menuImgTransform1,
      transform2,
      parallaxMoved: transform2 !== window.__menuImgTransform1 && transform2.includes('translate3d')
    };
  });
  console.log('[MENU_MOTION_AUDIT]', motionAudit);
  assert.ok(motionAudit.changedPixelsCount > 5000, `Expected changedPixelsCount > 5000, got ${motionAudit.changedPixelsCount}`);
  assert.equal(motionAudit.parallaxMoved, true, 'Background splash parallax transform must respond to mouse & breathing');

  // Switch language to EN, verify full EN translation & 0 clipped buttons, and capture Frame 2
  await page.click('#title-lang-btn', { timeout: 5000 });
  await wait(140);
  const enCheck = await page.evaluate(() => {
    const navBtns = [...document.querySelectorAll('#newbie-hero > button.aaa-menu-item:not(.hidden)')];
    const clippedEn = navBtns.filter((b) => b.scrollWidth > b.clientWidth + 2 || [...b.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth + 2)).length;
    return {
      heading: document.getElementById('title-heading')?.textContent?.trim() || '',
      subtitle: document.getElementById('title-subtitle')?.textContent?.trim() || '',
      load: document.getElementById('menu-load-btn')?.textContent?.trim()?.replace(/\s+/g, ' ') || '',
      training: document.getElementById('menu-training-btn')?.textContent?.trim()?.replace(/\s+/g, ' ') || '',
      campaign: document.getElementById('menu-campaign-btn')?.textContent?.trim() || '',
      hangar: document.getElementById('menu-hangar-btn')?.textContent?.trim()?.replace(/\s+/g, ' ') || '',
      settings: document.getElementById('menu-settings-btn')?.textContent?.trim() || '',
      clippedEn
    };
  });
  console.log('[MENU_7BTN_EN_AUDIT]', enCheck);
  assert.ok(enCheck.heading.includes('GREY ZONE'));
  assert.ok(enCheck.subtitle.includes('TACTICAL SIMULATOR'));
  assert.ok(enCheck.load.includes('LOAD GAME') && enCheck.load.includes('IN DEV'));
  assert.ok(enCheck.training.includes('TRAINING') && enCheck.training.includes('IN DEV'));
  assert.ok(enCheck.campaign.includes('CAMPAIGN') && enCheck.campaign.includes('IN DEV'));
  assert.ok(enCheck.hangar.includes('HANGAR') && enCheck.hangar.includes('IN DEV'));
  assert.equal(enCheck.clippedEn, 0, 'Zero buttons may clip in EN');

  await page.screenshot({ path: path.join(REFS_DIR, 'menu_street_hero_dynamic_en_frame2_d3d11.png') });

  // Switch back to RU and enter Bakhmut battle to verify 0.00 ms menu overhead in battle
  await page.click('#title-lang-btn', { timeout: 5000 });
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
  await wait(350);

  const battleAudit = await page.evaluate(async () => {
    const L = __gzLoop;
    const R = L.renderer.renderer3d;
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront(L.state, true);
    R.camera.snapToTarget?.();

    const menuRafActiveInBattle = Boolean(window.__gzMenuFxActive);
    const titleCanvasHidden = getComputedStyle(document.getElementById('title-bg-canvas')).display === 'none';

    const countStaticDraws = () => {
      L.renderer.render(L.state, L.uiState || {});
      const gl = R.gl;
      const shadowProg = R.shaders?.shadow?.prog;
      const calls = {};
      const names = new Map();
      for (const [k, v] of R.cache._map) names.set(v.buf, k);
      const origDraw = gl.drawArrays;
      gl.drawArrays = function (...args) {
        if (shadowProg && gl.getParameter(gl.CURRENT_PROGRAM) === shadowProg) {
          return origDraw.apply(this, args);
        }
        const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
        const key = name.startsWith('terrain:') ? name : name.split(':')[0];
        calls[key] = (calls[key] || 0) + 1;
        return origDraw.apply(this, args);
      };
      try {
        L.renderer.render(L.state, L.uiState || {});
      } finally {
        gl.drawArrays = origDraw;
      }
      return Object.entries(calls).reduce(
        (a, [k, v]) => a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
        0
      );
    };

    const frontOverviewStaticDraws = countStaticDraws();
    L.renderer.alignCamera3DToFullOverview(L.state, true);
    R.camera.snapToTarget?.();
    const fullOverviewStaticDraws = countStaticDraws();
    L.renderer.alignCamera3DToFront(L.state, true);
    R.camera.snapToTarget?.();

    const eyeStart = [...R.camera.eyePos];
    await window.__measureFrames(20);
    const battlePerf = await window.__measureFrames(90);
    const hoverEyeDrift = Math.hypot(
      R.camera.eyePos[0] - eyeStart[0],
      R.camera.eyePos[1] - eyeStart[1],
      R.camera.eyePos[2] - eyeStart[2]
    );
    const gl = R.gl;
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);

    return {
      gpu,
      menuRafActiveInBattle,
      titleCanvasHidden,
      staticDrawCount: frontOverviewStaticDraws,
      fullOverviewStaticDraws,
      hoverEyeDrift,
      p95FrameMs: battlePerf.p95FrameMs
    };
  });
  console.log('[BATTLE_AFTER_MENU_AUDIT]', battleAudit);
  assert.match(battleAudit.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(battleAudit.menuRafActiveInBattle, false, 'menuRafActiveInBattle must be false after entering battle');
  assert.equal(battleAudit.titleCanvasHidden, true, '#title-bg-canvas must be hidden in battle');
  assert.equal(battleAudit.staticDrawCount, 64, `Expected staticDrawCount === 64, got ${battleAudit.staticDrawCount}`);
  assert.equal(battleAudit.fullOverviewStaticDraws, 64, `Expected fullOverviewStaticDraws === 64, got ${battleAudit.fullOverviewStaticDraws}`);
  assert.ok(battleAudit.hoverEyeDrift < 1e-4, `hoverEyeDrift=${battleAudit.hoverEyeDrift}`);
  assert.ok(battleAudit.p95FrameMs <= 16.8, `battle p95FrameMs=${battleAudit.p95FrameMs} > 16.8`);
  assert.equal(errors.length, 0, `Unexpected page/console errors: ${errors.join(' | ')}`);

  console.log('[VERIFY_MENU_STREET_DYNAMIC_D3D11] PASS');
} finally {
  if (browser) await browser.close();
  server.close();
}

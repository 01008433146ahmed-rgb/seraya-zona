#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// Queue 7/7 — Smoky-Glass Staff Directive Difficulty Selector Verification
// Runs in a SINGLE Chromium Playwright ANGLE D3D11 (1920x1080, GTX 1080 Ti)
// process served directly from the built `dist/` VK Play directory:
//  - Verifies backdropFilterUsed === false, 0 overflow, 0 text truncation (RU & EN)
//  - Verifies corner brackets `[ ]` discipline (opacity 1 on 1 active card, 0 on 2 inactive, ~0.45 on hover)
//  - Verifies real signal rail colors via computed style + pixel readback on screenshots:
//      Green  (G > R + 25 && G > B + 20)
//      Yellow (R > B + 45 && G > B + 30)
//      Red    (R > G + 45 && R > B + 45)
//    and globalMeanLuma < 58
//  - Captures 3 control frames in `.research/refs/`:
//      1) q13_menu_difficulty_green_d3d11.png
//      2) q13_menu_difficulty_yellow_d3d11.png
//      3) q13_menu_difficulty_red_en_d3d11.png
//  - Launches battle from Red (`hard`) difficulty and verifies 2 enemy T-72 + 1 APC,
//    pageerror === 0, and p95FrameMs <= 16.8 ms.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'Missing dist/index.html — run build_vkplay.mjs first');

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

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 30000 });
  await page.evaluate(() => {
    try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch {}
    window.__gzLoop?.ui?.setLanguage?.('ru');
  });
  await page.waitForTimeout(450);

  // Open pre-deployment difficulty selector over menu_splash_bakhmut.webp
  await page.click('#menu-route-bakhmut');
  await page.waitForTimeout(220);

  // Helper to audit current difficulty modal DOM, brackets, overflow, truncation, and computed colors
  const auditModalState = async (expectedDiff, expectedLang) => {
    await page.mouse.move(12, 12);
    await page.waitForTimeout(160);

    return await page.evaluate(({ expDiff, expLang }) => {
      const parseRgb = (str) => {
        const m = String(str || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
      };

      const modal = document.getElementById('prestart-modal');
      const shell = document.getElementById('pst-shell') || document.querySelector('#prestart-modal .pst-shell');
      const intel = document.getElementById('pst-intel-plaque');
      const intelRail = document.getElementById('pst-intel-rail');

      const blurElements = [];
      for (const el of document.querySelectorAll('#title-screen, #title-screen *, #prestart-modal, #prestart-modal *')) {
        const bf = getComputedStyle(el).backdropFilter;
        if (bf && bf !== 'none') blurElements.push({ tag: el.tagName, id: el.id, cls: el.className, bf });
      }

      const cards = Array.from(document.querySelectorAll('#pst-diff-grid .pst-diff-btn')).map((btn) => {
        const id = btn.getAttribute('data-pst-diff');
        const rail = btn.querySelector('.pst-diff-rail');
        const railRect = rail.getBoundingClientRect();
        const afterOp = Number(getComputedStyle(btn, '::after').opacity);
        const railRgb = parseRgb(getComputedStyle(rail).backgroundColor);
        const railOp = Number(getComputedStyle(rail).opacity);
        const litSegs = btn.querySelectorAll('.pst-tm-seg.is-lit').length;
        const chevPolylines = btn.querySelectorAll('.pst-chev-svg polyline').length;
        const borderRadiusPx = parseFloat(getComputedStyle(btn).borderTopLeftRadius || '0') || 0;

        const textNodes = Array.from(btn.querySelectorAll('.pst-diff-title, .pst-diff-badge, .pst-diff-stat, .pst-diff-idx'));
        const truncated = textNodes
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.className + ':' + n.textContent);

        return {
          id,
          selected: btn.classList.contains('is-selected'),
          ariaChecked: btn.getAttribute('aria-checked'),
          afterOpacity: +afterOp.toFixed(2),
          railRgb,
          railOpacity: +railOp.toFixed(2),
          railSamplePt: [
            Math.round(railRect.left + 1.5),
            Math.round(railRect.top + railRect.height * 0.5)
          ],
          litSegs,
          chevPolylines,
          borderRadiusPx,
          title: btn.querySelector('.pst-diff-title')?.textContent?.trim() || '',
          badge: btn.querySelector('.pst-diff-badge')?.textContent?.trim() || '',
          stat: btn.querySelector('.pst-diff-stat')?.textContent?.trim() || '',
          truncated
        };
      });

      const intelLines = ['pst-intel-kicker', 'pst-intel-code', 'pst-intel-line1', 'pst-intel-line2'].map((id) => {
        const el = document.getElementById(id);
        return {
          id,
          text: el?.textContent?.trim() || '',
          truncated: el ? el.scrollWidth > el.clientWidth + 1 : true
        };
      });

      const shellRect = shell.getBoundingClientRect();
      const rawI18nHits = Array.from(modal.querySelectorAll('*'))
        .filter((el) => el.children.length === 0 && /(?:prestart\.|boot\.|menu\.|undefined|NaN)/.test(el.textContent || ''))
        .map((el) => el.textContent.trim());

      return {
        expDiff,
        expLang,
        lang: window.__gzLoop?.ui?.lang || '',
        backdropFilterUsed: blurElements.length > 0,
        horizOverflowPx: Math.max(0, shell.scrollWidth - shell.clientWidth),
        fitsViewport: shellRect.top >= 0 && shellRect.bottom <= window.innerHeight && shellRect.left >= 0 && shellRect.right <= window.innerWidth,
        shellTierAttr: shell.getAttribute('data-tier'),
        intelTierAttr: intel?.getAttribute('data-tier'),
        intelRailRgb: parseRgb(getComputedStyle(intelRail).backgroundColor),
        cards,
        intelLines,
        rawI18nHits
      };
    }, { expDiff: expectedDiff, expLang: expectedLang });
  };

  // Helper to capture PNG and analyze pixel colors at the 3 signal rails + globalMeanLuma
  const captureAndSamplePixels = async (outFile, cards) => {
    const buf = await page.screenshot({ path: outFile, type: 'png' });
    const b64 = buf.toString('base64');
    return await page.evaluate(async ({ pngB64, pts }) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + pngB64;
      await img.decode();
      const cv = document.createElement('canvas');
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;

      let lumaSum = 0;
      let count = 0;
      for (let y = 0; y < cv.height; y += 2) {
        for (let x = 0; x < cv.width; x += 2) {
          const idx = (y * cv.width + x) * 4;
          lumaSum += 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
          count++;
        }
      }
      const globalMeanLuma = +(lumaSum / count).toFixed(2);

      const railPixels = {};
      for (const [id, [px, py]] of Object.entries(pts)) {
        // Sample best signal pixel in 3x3 horizontal window around rail center X
        let best = [0, 0, 0];
        let bestSat = -1;
        for (let dx = -1; dx <= 1; dx++) {
          const sx = Math.max(0, Math.min(cv.width - 1, px + dx));
          const sy = Math.max(0, Math.min(cv.height - 1, py));
          const idx = (sy * cv.width + sx) * 4;
          const rgb = [data[idx], data[idx + 1], data[idx + 2]];
          const sat = Math.max(...rgb) - Math.min(...rgb);
          if (sat > bestSat) {
            bestSat = sat;
            best = rgb;
          }
        }
        railPixels[id] = best;
      }

      return { globalMeanLuma, railPixels };
    }, {
      pngB64: b64,
      pts: Object.fromEntries(cards.map((c) => [c.id, c.railSamplePt]))
    });
  };

  const assertCommonInvariants = (st, pix, expectedActiveId) => {
    assert.equal(st.backdropFilterUsed, false, 'backdrop-filter blur is strictly forbidden');
    assert.equal(st.horizOverflowPx, 0, `Horizontal overflow detected: ${st.horizOverflowPx}px`);
    assert.equal(st.fitsViewport, true, 'Difficulty shell overflows viewport');
    assert.equal(st.rawI18nHits.length, 0, `Raw i18n keys found: ${st.rawI18nHits.join(', ')}`);
    assert.equal(st.shellTierAttr, expectedActiveId);
    assert.equal(st.intelTierAttr, expectedActiveId);
    assert.equal(st.cards.length, 3);

    for (const c of st.cards) {
      assert.equal(c.truncated.length, 0, `Card ${c.id} has truncated text: ${c.truncated.join(', ')}`);
      assert.ok(c.borderRadiusPx <= 2, `Card ${c.id} has childish pill border-radius ${c.borderRadiusPx}px`);
      if (c.id === expectedActiveId) {
        assert.equal(c.selected, true);
        assert.equal(c.ariaChecked, 'true');
        assert.equal(c.afterOpacity, 1, `Selected card ${c.id} must have corner brackets opacity === 1`);
        assert.equal(c.railOpacity, 1);
      } else {
        assert.equal(c.selected, false);
        assert.equal(c.ariaChecked, 'false');
        assert.equal(c.afterOpacity, 0, `Unselected card ${c.id} must have corner brackets opacity === 0 at rest`);
        assert.ok(c.railOpacity >= 0.58 && c.railOpacity <= 0.66, `Unselected rail opacity ${c.railOpacity}`);
      }
    }

    assert.deepEqual(st.cards.map((c) => c.litSegs), [1, 2, 3], 'Threat meter segments must be [1, 2, 3]');
    assert.deepEqual(st.cards.map((c) => c.chevPolylines), [1, 2, 3], 'Vector chevrons must be [1, 2, 3]');

    for (const il of st.intelLines) {
      assert.ok(il.text.length > 4, `Empty intel line ${il.id}`);
      assert.equal(il.truncated, false, `Truncated intel line ${il.id}: ${il.text}`);
    }

    // Verify BOTH computed RGB AND live screenshot pixel RGB for Green, Amber-Yellow, and Crimson-Red!
    for (const src of [
      { label: 'computed', easy: st.cards[0].railRgb, medium: st.cards[1].railRgb, hard: st.cards[2].railRgb },
      { label: 'pixel', easy: pix.railPixels.easy, medium: pix.railPixels.medium, hard: pix.railPixels.hard }
    ]) {
      const [gR, gG, gB] = src.easy;
      const [yR, yG, yB] = src.medium;
      const [rR, rG, rB] = src.hard;
      assert.ok(gG > gR + 25 && gG > gB + 20, `Green rail (${src.label}) failed threshold: [${gR}, ${gG}, ${gB}]`);
      assert.ok(yR > yB + 45 && yG > yB + 30, `Yellow rail (${src.label}) failed threshold: [${yR}, ${yG}, ${yB}]`);
      assert.ok(rR > rG + 45 && rR > rB + 45, `Red rail (${src.label}) failed threshold: [${rR}, ${rG}, ${rB}]`);
    }

    assert.ok(pix.globalMeanLuma < 58, `globalMeanLuma ${pix.globalMeanLuma} >= 58`);
  };

  // ── 1. Select GREEN (`easy`, RU) + Verify Hover Bracket Discipline + Capture Shot 1 ──
  await page.click('[data-pst-diff="easy"]');
  await page.waitForTimeout(150);

  // Verify hover bracket opacity (~0.45) on an unselected card before moving cursor away
  await page.hover('[data-pst-diff="hard"]');
  await page.waitForTimeout(150);
  const hoverBracketOpacity = await page.evaluate(() =>
    +Number(getComputedStyle(document.querySelector('[data-pst-diff="hard"]'), '::after').opacity).toFixed(2)
  );
  assert.ok(
    hoverBracketOpacity >= 0.40 && hoverBracketOpacity <= 0.50,
    `Expected hover bracket opacity ~0.45 on unselected card, got ${hoverBracketOpacity}`
  );

  const greenState = await auditModalState('easy', 'ru');
  const greenPixels = await captureAndSamplePixels(
    path.join(REFS_DIR, 'q13_menu_difficulty_green_d3d11.png'),
    greenState.cards
  );
  assertCommonInvariants(greenState, greenPixels, 'easy');

  // ── 2. Select YELLOW (`medium`, RU) + Capture Shot 2 ──
  await page.click('[data-pst-diff="medium"]');
  await page.waitForTimeout(150);
  const yellowState = await auditModalState('medium', 'ru');
  const yellowPixels = await captureAndSamplePixels(
    path.join(REFS_DIR, 'q13_menu_difficulty_yellow_d3d11.png'),
    yellowState.cards
  );
  assertCommonInvariants(yellowState, yellowPixels, 'medium');

  // ── 3. Select RED (`hard`) + Switch Locale to `EN` + Capture Shot 3 ──
  await page.click('[data-pst-diff="hard"]');
  await page.waitForTimeout(120);
  await page.click('#pst-lang-btn');
  await page.waitForTimeout(180);
  const redEnState = await auditModalState('hard', 'en');
  assert.equal(redEnState.lang, 'en');
  assert.equal(redEnState.cards[2].title, 'HARD');
  const redEnPixels = await captureAndSamplePixels(
    path.join(REFS_DIR, 'q13_menu_difficulty_red_en_d3d11.png'),
    redEnState.cards
  );
  assertCommonInvariants(redEnState, redEnPixels, 'hard');

  // Quick 1280x720 responsive fit check in EN before restoring 1920x1080 & launching battle
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(120);
  const en720Check = await auditModalState('hard', 'en');
  assert.equal(en720Check.horizOverflowPx, 0, '1280x720 EN horizontal overflow');
  assert.equal(en720Check.fitsViewport, true, '1280x720 EN vertical overflow');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(120);

  // ── 4. Launch Battle from RED (`hard`) Difficulty & Verify Combat Startup + p95FrameMs <= 16.8 ms ──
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

  await page.click('#pst-deploy-btn');
  await page.waitForFunction(
    () => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.renderer?.renderer3d?.available && window.__gzLoop?.state?.units?.length > 10),
    null,
    { timeout: 30000 }
  );
  await page.waitForTimeout(900);

  const battleReport = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const gl = R.gl;

    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }

    const enemyUnits = (S.units || []).filter((u) => u && u.alive && u.team !== 'player');
    const enemyTanks = enemyUnits.filter((u) => u.typeId === 'tnk').length;
    const enemyApcs = enemyUnits.filter((u) => u.typeId === 'apc').length;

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

    const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbgExt ? gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    return {
      gpu,
      aiDifficulty: S.aiDifficulty,
      enemyArmorTier: S.enemyArmorTier,
      enemyTanks,
      enemyApcs,
      modalDisplay: getComputedStyle(document.getElementById('prestart-modal')).display,
      titleDisplay: getComputedStyle(document.getElementById('title-screen')).display,
      perf
    };
  });

  assert.match(battleReport.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(battleReport.aiDifficulty, 'hard');
  assert.equal(battleReport.enemyArmorTier, 'hard');
  assert.equal(battleReport.enemyTanks, 2, 'Hard difficulty must spawn 2 enemy T-72 tanks per reconnaissance brief');
  assert.equal(battleReport.enemyApcs, 1, 'Hard difficulty must spawn 1 enemy APC per reconnaissance brief');
  assert.equal(battleReport.modalDisplay, 'none');
  assert.equal(battleReport.titleDisplay, 'none');
  assert.ok(battleReport.perf.p95FrameMs <= 16.8, `p95FrameMs ${battleReport.perf.p95FrameMs} > 16.8 ms`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert.equal(httpFailures.length, 0, `HTTP failures: ${httpFailures.join('; ')}`);
  assert.equal(cdnHits, 0, `External CDN hits: ${cdnHits}`);

  console.log('[VERIFY_DIFFICULTY_MENU_V1_D3D11_PASS]', JSON.stringify({
    hoverBracketOpacity,
    green: { luma: greenPixels.globalMeanLuma, rails: greenPixels.railPixels, intel: greenState.intelLines.map((x) => x.text) },
    yellow: { luma: yellowPixels.globalMeanLuma, rails: yellowPixels.railPixels, intel: yellowState.intelLines.map((x) => x.text) },
    redEn: { luma: redEnPixels.globalMeanLuma, rails: redEnPixels.railPixels, intel: redEnState.intelLines.map((x) => x.text) },
    battleReport,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    httpFailures: httpFailures.length,
    cdnHits
  }, null, 2));
} finally {
  try { await browser?.close(); } catch {}
  try { server.close(); } catch {}
}

/**
 * Stage 2.49 (?v=249a) Audit — Clean БПЛА-2 Card in Bottom Roster (Zero Neon "ОПТ" Badge):
 *  - Verifies inside БПЛА-2 card (data-fiber-optic="1"):
 *      0 overlay badges with text ОПТ / OPT / FBR;
 *      CAD drone silhouette (img.hud6a-bp-img) has 0 overlapping visible sibling/overlay nodes.
 *  - Pixel audit on cropped БПЛА-2 card PNG:
 *      0 bright neon cyan pixels (B - R > 45 && G - R > 35 === 0);
 *      computed header color of БПЛА-2 === computed header color of БПЛА-1.
 *  - Hover & click on БПЛА-2 verifies fiber-optic EW-immunity explanation in tooltip (title)
 *    and left weapon card (#hud6a-uc-status-badge) in both RU and EN (1920x1080 & 1280x720).
 *  - Captures:
 *      1) roster_uav2_clean_249a.png (close crop of bottom roster including БПЛА-1, БПЛА-2, РЭБ)
 *      2) battle_hud_uav2_clean_249a.png (full 1080p battle HUD with БПЛА-2 selected)
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=249a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_249a_local_verify');
const EXPECT_V = process.argv[4] || '249a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };
  const report = {
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    uav2CardDomCheck: {},
    uav2PixelCheck: {},
    ruSpecCheck: {},
    enSpecCheck: {},
    check720p: {},
    screenshots: {},
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let active = 0;
      const q = [];
      const acq = () => active < 2 ? (active++, Promise.resolve()) : new Promise((r) => q.push(r));
      const rel = () => { active = Math.max(0, active - 1); if (q.length && active < 2) { active++; q.shift()(); } };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acq();
        try {
          let resp = null;
          for (let i = 0; i < 3; i++) {
            try { resp = await fetch(reqUrl); break; } catch (e) { if (i === 2) throw e; await sleep(40 * (i + 1)); }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          if (reqUrl.includes('/src/') || reqUrl.includes('/styles/')) loadedUrls.push(reqUrl);
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_e) {
          await route.abort();
        } finally {
          rel();
        }
      });
    }
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
    });
    await sleep(300);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    await page.click('#menu-route-bakhmut');
    await sleep(220);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 40000 });
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      loop.ui._clearTurnPhaseBanner?.(false);
    });
    await sleep(350);

    // 1. Inspect БПЛА-2 vs БПЛА-1 while neither is selected (unselected baseline colors)
    const domCheck = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const uav1 = cards.find((c) => c.dataset.unitClass === 'fpv');
      const uav2 = cards.find((c) => c.dataset.fiberOptic === '1' || c.dataset.unitClass === 'fpv_fiber');
      if (!uav1 || !uav2) return { found: false };
      const isVis = (el) => {
        if (!el) return false;
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0.02 && r.width > 1 && r.height > 1;
      };
      const optBadgeEls = Array.from(uav2.querySelectorAll('*')).filter((el) => {
        const txt = (el.textContent || '').trim();
        return isVis(el) && /^(опт|opt|fbr)$/i.test(txt);
      });
      const imgR = uav2.querySelector('.hud6a-bp-img')?.getBoundingClientRect();
      const overlapsImg = [];
      if (imgR) {
        for (const ch of uav2.children) {
          if (ch.classList.contains('hud6a-bp-art') || ch.classList.contains('hud6a-bp-top') || ch.classList.contains('hud6a-bp-hp') || ch.classList.contains('hud6a-sq-plaque')) continue;
          if (!isVis(ch)) continue;
          const cr = ch.getBoundingClientRect();
          if (cr.right > imgR.left && cr.left < imgR.right && cr.bottom > imgR.top && cr.top < imgR.bottom) {
            overlapsImg.push(ch.className);
          }
        }
      }
      const cs1Color = getComputedStyle(uav1.querySelector('.hud6a-bp-cs')).color;
      const cs2Color = getComputedStyle(uav2.querySelector('.hud6a-bp-cs')).color;
      const r2 = uav2.getBoundingClientRect();
      const stripR = document.getElementById('hud6a-squad-strip')?.getBoundingClientRect();
      return {
        found: true,
        uav1Callsign: uav1.dataset.callsign,
        uav2Callsign: uav2.dataset.callsign,
        uav2TitleRu: uav2.getAttribute('title') || '',
        optBadgeCount: optBadgeEls.length,
        hasFiberBadgeNode: Boolean(uav2.querySelector('.hud6a-sq-fiber-badge')),
        overlapsImg,
        cs1Color,
        cs2Color,
        headerColorMatches: cs1Color === cs2Color,
        uav2Rect: { x: Math.round(r2.left), y: Math.round(r2.top), width: Math.round(r2.width), height: Math.round(r2.height) },
        stripRect: stripR ? { x: Math.max(0, Math.round(stripR.left - 8)), y: Math.max(0, Math.round(stripR.top - 8)), width: Math.round(stripR.width + 16), height: Math.round(stripR.height + 16) } : null
      };
    });
    report.uav2CardDomCheck = domCheck;
    assertCheck(domCheck.found, 'БПЛА-1 or БПЛА-2 card not found');
    assertCheck(domCheck.optBadgeCount === 0 && !domCheck.hasFiberBadgeNode, `OPT badge still present: count=${domCheck.optBadgeCount}, node=${domCheck.hasFiberBadgeNode}`);
    assertCheck(domCheck.overlapsImg.length === 0, `Elements overlap БПЛА-2 CAD silhouette: ${domCheck.overlapsImg.join(',')}`);
    assertCheck(domCheck.headerColorMatches, `Header color mismatch: БПЛА-1=${domCheck.cs1Color} vs БПЛА-2=${domCheck.cs2Color}`);

    // 2. Capture close roster crop (unselected БПЛА-2) & pixel-audit БПЛА-2 card for zero neon cyan pixels
    const rosterCropPath = path.join(OUT_DIR, `roster_uav2_clean_${EXPECT_V}.png`);
    await page.screenshot({ path: rosterCropPath, clip: domCheck.stripRect, type: 'png' });
    report.screenshots.rosterCrop = rosterCropPath;

    const uav2CardPng = await page.screenshot({ clip: domCheck.uav2Rect, type: 'png' });
    const pixelStats = await page.evaluate(async (b64) => {
      const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
      const bmp = await createImageBitmap(blob);
      const cv = document.createElement('canvas');
      cv.width = bmp.width; cv.height = bmp.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let neonCyanPixels = 0;
      const scanH = Math.max(1, cv.height - 9); // exclude bottom green HP bar strip (#4ade80)
      const totalPixels = cv.width * scanH;
      for (let y = 0; y < scanH; y++) {
        for (let x = 0; x < cv.width; x++) {
          const i = (y * cv.width + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          if ((b - r) > 45 && (g - r) > 35 && b >= g - 15) neonCyanPixels++;
        }
      }
      return { width: cv.width, height: cv.height, totalPixels, neonCyanPixels };
    }, uav2CardPng.toString('base64'));
    report.uav2PixelCheck = pixelStats;
    assertCheck(pixelStats.neonCyanPixels === 0, `Found ${pixelStats.neonCyanPixels} neon cyan pixels inside БПЛА-2 card`);

    // 3. Hover & click БПЛА-2 -> verify RU tooltip & left card fiber explanation + full 1080p screenshot
    const uav2Locator = page.locator('#hud6a-squad-strip .hud6a-sq-tile[data-fiber-optic="1"]').first();
    await uav2Locator.hover();
    await sleep(150);
    await uav2Locator.click();
    await sleep(300);

    const ruSpec = await page.evaluate(() => {
      const uav2 = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile[data-fiber-optic="1"]');
      const badge = document.getElementById('hud6a-uc-status-badge');
      return {
        cardTitle: uav2?.getAttribute('title') || '',
        leftCardBadgeText: badge?.textContent?.trim() || '',
        leftCardBadgeVisible: Boolean(badge && !badge.classList.contains('hidden')),
        leftCardWeaponTitle: document.getElementById('hud6a-uc-wpn-name')?.textContent?.trim() || ''
      };
    });
    report.ruSpecCheck = ruSpec;
    assertCheck(/оптоволокн/i.test(ruSpec.cardTitle) && /рэб/i.test(ruSpec.cardTitle), `RU БПЛА-2 tooltip missing fiber/EW text: ${ruSpec.cardTitle}`);
    assertCheck(ruSpec.leftCardBadgeVisible && /оптоволокн/i.test(ruSpec.leftCardBadgeText) && /рэб/i.test(ruSpec.leftCardBadgeText), `RU left card missing fiber/EW text: ${JSON.stringify(ruSpec)}`);

    const fullShotPath = path.join(OUT_DIR, `battle_hud_uav2_clean_${EXPECT_V}.png`);
    await page.screenshot({ path: fullShotPath, type: 'png' });
    report.screenshots.battleHud1080p = fullShotPath;

    // 4. Switch to EN + 1280x720 and verify EN tooltip & left card text + zero OPT/FBR badge
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.state) loop.state.lang = 'en';
      loop?.ui?.setLanguage?.('en');
      loop?.ui?.renderHud6a?.(loop.state, loop.uiState || {});
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(280);

    const enSpec = await page.evaluate(() => {
      const uav2 = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile[data-fiber-optic="1"]');
      const badge = document.getElementById('hud6a-uc-status-badge');
      return {
        callsign: uav2?.dataset?.callsign || '',
        cardTitle: uav2?.getAttribute('title') || '',
        hasFiberBadgeNode: Boolean(uav2?.querySelector('.hud6a-sq-fiber-badge')),
        leftCardBadgeText: badge?.textContent?.trim() || '',
        leftCardBadgeVisible: Boolean(badge && !badge.classList.contains('hidden'))
      };
    });
    report.enSpecCheck = enSpec;
    report.check720p = { viewport: '1280x720', hasFiberBadgeNode: enSpec.hasFiberBadgeNode };
    assertCheck(!enSpec.hasFiberBadgeNode, 'EN 720p: fiber badge node present');
    assertCheck(/fiber/i.test(enSpec.cardTitle) && /ew/i.test(enSpec.cardTitle), `EN UAV-2 tooltip missing fiber/EW text: ${enSpec.cardTitle}`);
    assertCheck(enSpec.leftCardBadgeVisible && /fiber/i.test(enSpec.leftCardBadgeText) && /ew/i.test(enSpec.leftCardBadgeText), `EN left card missing fiber/EW text: ${JSON.stringify(enSpec)}`);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

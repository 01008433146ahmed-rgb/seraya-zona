/**
 * Stage 2.38 (?v=238a) Lightweight Playwright Audit:
 *  - Verifies RU & EN Main Menu and Battle start screen on 1920x1080:
 *    * document.title contains NO "2026", contains "СЕРАЯ ЗОНА" (RU) / "GREY ZONE" (EN)
 *    * Visible document.body.innerText contains 0 occurrences of "2026" in Main Menu & Battle
 *    * Main Menu displays "СЕРАЯ ЗОНА" + "ТАКТИЧЕСКИЙ СИМУЛЯТОР" (RU) and "GREY ZONE" + "TACTICAL SIMULATOR" (EN)
 *    * consoleErrors === 0, pageErrors === 0
 *  - Saves main_menu_ru_no_2026.png & main_menu_en_no_2026.png.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=238a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_238a_local_verify');
const EXPECT_V = process.argv[4] || '238a';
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
  const report = { ok: false, url: TARGET_URL, cacheBustVerified: false, ruMenu: {}, enMenu: {}, ruBattle: {}, enBattle: {}, consoleErrorsCount: 0, pageErrorsCount: 0, screenshots: {}, failures };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2 ? (activeLocalReqs++, Promise.resolve()) : new Promise((r) => waitQueue.push(r));
      const releaseSlot = () => {
        activeLocalReqs = Math.max(0, activeLocalReqs - 1);
        if (waitQueue.length > 0 && activeLocalReqs < 2) { activeLocalReqs++; waitQueue.shift()(); }
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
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
          releaseSlot();
        }
      });
    }
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await sleep(450);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    const inspectScreen = async () => await page.evaluate(() => {
      const title = document.title;
      const bodyText = document.body.innerText || '';
      const heading = document.getElementById('title-heading')?.textContent?.trim() || '';
      const subtitle = document.getElementById('title-subtitle')?.textContent?.trim() || '';
      const matches2026 = (bodyText.match(/2026/g) || []).length;
      return { title, heading, subtitle, matches2026 };
    });

    // 1) RU Main Menu
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(250);
    report.ruMenu = await inspectScreen();
    assertCheck(!report.ruMenu.title.includes('2026') && report.ruMenu.title.includes('СЕРАЯ ЗОНА'), `Bad RU title: ${report.ruMenu.title}`);
    assertCheck(report.ruMenu.matches2026 === 0, `RU menu body has ${report.ruMenu.matches2026} occurrences of 2026`);
    assertCheck(report.ruMenu.heading === 'СЕРАЯ ЗОНА', `RU heading=${report.ruMenu.heading}`);
    assertCheck(report.ruMenu.subtitle === 'ТАКТИЧЕСКИЙ СИМУЛЯТОР', `RU subtitle=${report.ruMenu.subtitle}`);
    const ruShot = path.join(OUT_DIR, 'main_menu_ru_no_2026.png');
    await page.screenshot({ path: ruShot, type: 'png' });
    report.screenshots.mainMenuRu = ruShot;

    // 2) EN Main Menu
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('en'); });
    await sleep(250);
    report.enMenu = await inspectScreen();
    assertCheck(!report.enMenu.title.includes('2026') && report.enMenu.title.includes('GREY ZONE'), `Bad EN title: ${report.enMenu.title}`);
    assertCheck(report.enMenu.matches2026 === 0, `EN menu body has ${report.enMenu.matches2026} occurrences of 2026`);
    assertCheck(report.enMenu.heading === 'GREY ZONE', `EN heading=${report.enMenu.heading}`);
    assertCheck(report.enMenu.subtitle === 'TACTICAL SIMULATOR', `EN subtitle=${report.enMenu.subtitle}`);
    const enShot = path.join(OUT_DIR, 'main_menu_en_no_2026.png');
    await page.screenshot({ path: enShot, type: 'png' });
    report.screenshots.mainMenuEn = enShot;

    // 3) Enter Battle & check EN + RU start screen (0 occurrences of 2026)
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 30000 });
    await page.evaluate(() => {
      if (window.__gzLoop?.renderer?.renderer3d?.flyover?.active) window.__gzLoop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
    });
    await sleep(350);

    report.enBattle = await inspectScreen();
    assertCheck(!report.enBattle.title.includes('2026') && report.enBattle.title.includes('GREY ZONE'), `Bad EN battle title: ${report.enBattle.title}`);
    assertCheck(report.enBattle.matches2026 === 0, `EN battle body has ${report.enBattle.matches2026} occurrences of 2026`);

    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(250);
    report.ruBattle = await inspectScreen();
    assertCheck(!report.ruBattle.title.includes('2026') && report.ruBattle.title.includes('СЕРАЯ ЗОНА'), `Bad RU battle title: ${report.ruBattle.title}`);
    assertCheck(report.ruBattle.matches2026 === 0, `RU battle body has ${report.ruBattle.matches2026} occurrences of 2026`);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors: ${pageErrors.join('; ')}`);
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_238a_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

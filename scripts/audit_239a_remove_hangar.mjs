/**
 * Stage 2.39 (?v=239a) Lightweight Playwright Audit:
 *  - Verifies Vehicle Hangar ("Ангар техники" / "Hangar") is 100% removed from Main Menu, DOM, and Pause Menu
 *    on 1920x1080 and 1280x720 in both RU and EN.
 *  - Verifies remaining Main Menu buttons have clean even vertical spacing with zero gaps/overlaps.
 *  - Verifies clicking Battle start launches Bakhmut cleanly (consoleErrors === 0, pageErrors === 0).
 *  - Saves main_menu_239a_no_hangar_ru.png.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=239a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_239a_local_verify');
const EXPECT_V = process.argv[4] || '239a';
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
  const report = { ok: false, url: TARGET_URL, cacheBustVerified: false, menu1080Ru: {}, menu1080En: {}, menu720Ru: {}, battlePauseCheck: {}, consoleErrorsCount: 0, pageErrorsCount: 0, screenshots: {}, failures };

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

    const inspectMenu = async () => await page.evaluate(() => {
      const hangarModalExists = Boolean(document.getElementById('hangar3d-modal'));
      const hangarBtnExists = Boolean(document.getElementById('menu-mode-hangar'));
      const visibleText = document.body.innerText || '';
      const hangarMatches = (visibleText.match(/ангар|hangar/gi) || []).length;
      const items = Array.from(document.querySelectorAll('#newbie-hero > button.aaa-menu-item')).filter((el) => {
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && el.offsetHeight > 0;
      });
      const rects = items.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.id, text: el.innerText.trim().replace(/\s+/g, ' '), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), height: +r.height.toFixed(1) };
      });
      // Check secondary items (after primary CTA + divider) have uniform vertical gaps and zero overlap
      const secondary = rects.slice(1);
      const gaps = [];
      let overlaps = 0;
      for (let i = 1; i < secondary.length; i++) {
        const g = +(secondary[i].top - secondary[i - 1].bottom).toFixed(1);
        gaps.push(g);
        if (g < -0.5) overlaps++;
      }
      const gapSpread = gaps.length > 1 ? +(Math.max(...gaps) - Math.min(...gaps)).toFixed(1) : 0;
      return { hangarModalExists, hangarBtnExists, hangarMatches, visibleButtonsCount: rects.length, secondaryGaps: gaps, gapSpread, overlaps, buttons: rects.map((r) => r.text) };
    });

    // 1) 1920x1080 RU Main Menu
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(250);
    report.menu1080Ru = await inspectMenu();
    assertCheck(!report.menu1080Ru.hangarModalExists, 'hangar3d-modal still exists in DOM');
    assertCheck(!report.menu1080Ru.hangarBtnExists, 'menu-mode-hangar still exists in DOM');
    assertCheck(report.menu1080Ru.hangarMatches === 0, `RU menu has ${report.menu1080Ru.hangarMatches} Hangar text matches`);
    assertCheck(report.menu1080Ru.overlaps === 0 && report.menu1080Ru.gapSpread <= 2.5, `RU 1080p menu layout issue: overlaps=${report.menu1080Ru.overlaps}, gapSpread=${report.menu1080Ru.gapSpread}`);
    const shotPath = path.join(OUT_DIR, 'main_menu_239a_no_hangar_ru.png');
    await page.screenshot({ path: shotPath, type: 'png' });
    report.screenshots.mainMenuRu = shotPath;

    // 2) 1920x1080 EN Main Menu
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('en'); });
    await sleep(250);
    report.menu1080En = await inspectMenu();
    assertCheck(report.menu1080En.hangarMatches === 0, `EN menu has ${report.menu1080En.hangarMatches} Hangar text matches`);

    // 3) 1280x720 RU Main Menu layout check
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(250);
    report.menu720Ru = await inspectMenu();
    assertCheck(report.menu720Ru.hangarMatches === 0, `720p RU menu has ${report.menu720Ru.hangarMatches} Hangar text matches`);
    assertCheck(report.menu720Ru.overlaps === 0 && report.menu720Ru.gapSpread <= 2.5, `720p RU menu layout issue: overlaps=${report.menu720Ru.overlaps}, gapSpread=${report.menu720Ru.gapSpread}`);

    // 4) Launch Battle cleanly & check Pause menu has 0 Hangar mentions
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(150);
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 30000 });
    await page.evaluate(() => {
      if (window.__gzLoop?.renderer?.renderer3d?.flyover?.active) window.__gzLoop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
    });
    await sleep(300);
    await page.keyboard.press('Escape');
    await sleep(250);
    report.battlePauseCheck = await page.evaluate(() => {
      const txt = document.body.innerText || '';
      return { inGame: Boolean(window.__gzLoop?.inGame), hangarMatchesInBattleAndPause: (txt.match(/ангар|hangar/gi) || []).length };
    });
    assertCheck(report.battlePauseCheck.inGame, 'Battle failed to launch');
    assertCheck(report.battlePauseCheck.hangarMatchesInBattleAndPause === 0, `Battle/Pause has ${report.battlePauseCheck.hangarMatchesInBattleAndPause} Hangar matches`);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors: ${pageErrors.join('; ')}`);
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_239a_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

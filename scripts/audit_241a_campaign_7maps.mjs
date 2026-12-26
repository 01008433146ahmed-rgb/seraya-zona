/**
 * Stage 2.41 (?v=241a) Lightweight Playwright Audit:
 *  - Verifies Main Menu has NO "Достижения"/"Achievements", "Ангар"/"Hangar", "Сценарии"/"Scenarios"
 *    and displays "КАМПАНИЯ" (RU) / "CAMPAIGN" (EN) with clean uniform button spacing.
 *  - Verifies clicking "КАМПАНИЯ" opens #campaign-modal with exactly 7 map cards (0 horizontal overflow at 1080p & 720p):
 *    * Map 01 = "Битва за Бахмут" / "Battle for Bakhmut" (unlocked & playable)
 *    * Maps 02..07 = locked with visible "В разработке" (RU) / "In Development" (EN) status
 *    * Exactly 7 unique individual achievements (1 per map, 0 duplicate titles)
 *  - Verifies Esc / BACK closes modal back to Main Menu and clicking START OPERATION on Map 01 launches battle cleanly.
 *  - Saves 3 screenshots: main_menu_241a_final_buttons_ru.png, campaign_7maps_ru_1080p.png, campaign_7maps_en_720p.png.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=241a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_241a_local_verify');
const EXPECT_V = process.argv[4] || '241a';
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
  const report = { ok: false, url: TARGET_URL, cacheBustVerified: false, mainMenuRu: {}, mainMenuEn: {}, campaignRu1080: {}, campaignEn720: {}, escAndLaunch: {}, consoleErrorsCount: 0, pageErrorsCount: 0, screenshots: {}, failures };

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

    const inspectMainMenu = async () => await page.evaluate(() => {
      const visibleText = document.body.innerText || '';
      const forbiddenMatches = (visibleText.match(/достижения|achievements|ангар|hangar|сценарии|scenarios/gi) || []).length;
      const campaignBtn = document.getElementById('menu-campaign-btn');
      const campaignBtnText = campaignBtn?.innerText?.trim() || '';
      const items = Array.from(document.querySelectorAll('#newbie-hero > button.aaa-menu-item')).filter((el) => {
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && el.offsetHeight > 0;
      });
      const rects = items.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.id, text: el.innerText.trim().replace(/\s+/g, ' '), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) };
      });
      const secondary = rects.slice(1);
      const gaps = [];
      let overlaps = 0;
      for (let i = 1; i < secondary.length; i++) {
        const g = +(secondary[i].top - secondary[i - 1].bottom).toFixed(1);
        gaps.push(g);
        if (g < -0.5) overlaps++;
      }
      const gapSpread = gaps.length > 1 ? +(Math.max(...gaps) - Math.min(...gaps)).toFixed(1) : 0;
      return { forbiddenMatches, campaignBtnText, visibleButtonsCount: rects.length, secondaryGaps: gaps, gapSpread, overlaps, buttons: rects.map((r) => r.text) };
    });

    // 1) RU Main Menu 1080p
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(250);
    report.mainMenuRu = await inspectMainMenu();
    assertCheck(report.mainMenuRu.forbiddenMatches === 0, `RU Main Menu has forbidden text matches: ${report.mainMenuRu.forbiddenMatches}`);
    assertCheck(report.mainMenuRu.campaignBtnText === 'КАМПАНИЯ', `RU campaign btn="${report.mainMenuRu.campaignBtnText}"`);
    assertCheck(report.mainMenuRu.overlaps === 0 && report.mainMenuRu.gapSpread <= 2.5, 'RU Main Menu layout uneven');
    const shotMenu = path.join(OUT_DIR, 'main_menu_241a_final_buttons_ru.png');
    await page.screenshot({ path: shotMenu, type: 'png' });
    report.screenshots.mainMenuRu = shotMenu;

    // 2) EN Main Menu 1080p
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('en'); });
    await sleep(200);
    report.mainMenuEn = await inspectMainMenu();
    assertCheck(report.mainMenuEn.forbiddenMatches === 0, `EN Main Menu has forbidden text matches`);
    assertCheck(report.mainMenuEn.campaignBtnText === 'CAMPAIGN', `EN campaign btn="${report.mainMenuEn.campaignBtnText}"`);

    const inspectCampaignModal = async (expectedInDev) => await page.evaluate((expDev) => {
      const modal = document.getElementById('campaign-modal');
      const grid = document.getElementById('cmp-grid');
      const shell = modal?.querySelector('.cmp-shell');
      const isOpen = Boolean(modal && !modal.classList.contains('hidden'));
      const horizOverflow = grid ? Math.max(0, grid.scrollWidth - grid.clientWidth) : 999;
      const shellOverflowX = shell ? Math.max(0, shell.scrollWidth - shell.clientWidth) : 999;
      const cards = Array.from(document.querySelectorAll('#cmp-grid .cmp-card'));
      const cardData = cards.map((c) => {
        const num = c.getAttribute('data-cmp-map');
        const unlocked = c.getAttribute('data-unlocked') === '1';
        const name = c.querySelector('.cmp-map-name')?.textContent?.trim() || '';
        const badge = c.querySelector('.cmp-badge')?.textContent?.trim() || '';
        const achTitle = c.querySelector('.cmp-ach-title')?.textContent?.trim() || '';
        const achDesc = c.querySelector('.cmp-ach-desc')?.textContent?.trim() || '';
        const btn = c.querySelector('.cmp-action-btn');
        const btnDisabled = Boolean(btn?.disabled || btn?.getAttribute('aria-disabled') === 'true');
        return { num, unlocked, name, badge, achTitle, achDesc, btnDisabled };
      });
      const uniqueAchTitles = new Set(cardData.map((c) => c.achTitle).filter(Boolean)).size;
      const lockedCards = cardData.filter((c) => !c.unlocked);
      const lockedAllInDev = lockedCards.length === 6 && lockedCards.every((c) => c.badge.includes(expDev) && c.btnDisabled);
      return {
        isOpen,
        cardsCount: cardData.length,
        uniqueAchTitles,
        lockedAllInDev,
        horizOverflow,
        shellOverflowX,
        map01: cardData[0] || null,
        achTitles: cardData.map((c) => c.achTitle)
      };
    }, expectedInDev);

    // 3) Open Campaign Modal in RU at 1920x1080
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(150);
    await page.click('#menu-campaign-btn');
    await sleep(250);
    report.campaignRu1080 = await inspectCampaignModal('В разработке');
    assertCheck(report.campaignRu1080.isOpen, 'Campaign modal failed to open');
    assertCheck(report.campaignRu1080.cardsCount === 7, `Expected 7 map cards, got ${report.campaignRu1080.cardsCount}`);
    assertCheck(report.campaignRu1080.uniqueAchTitles === 7, `Expected 7 unique achievements, got ${report.campaignRu1080.uniqueAchTitles}`);
    assertCheck(report.campaignRu1080.map01?.name === 'Битва за Бахмут' && report.campaignRu1080.map01?.unlocked && !report.campaignRu1080.map01?.btnDisabled, 'Map 01 RU invalid');
    assertCheck(report.campaignRu1080.lockedAllInDev, 'Maps 02-07 RU not all locked/In Development');
    assertCheck(report.campaignRu1080.horizOverflow === 0 && report.campaignRu1080.shellOverflowX === 0, `1080p horizontal overflow: ${report.campaignRu1080.horizOverflow}/${report.campaignRu1080.shellOverflowX}`);
    const shotCmpRu = path.join(OUT_DIR, 'campaign_7maps_ru_1080p.png');
    await page.screenshot({ path: shotCmpRu, type: 'png' });
    report.screenshots.campaignRu1080 = shotCmpRu;

    // 4) Switch to EN & 1280x720 while modal open
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('en'); });
    await sleep(250);
    report.campaignEn720 = await inspectCampaignModal('In Development');
    assertCheck(report.campaignEn720.cardsCount === 7 && report.campaignEn720.uniqueAchTitles === 7, 'EN 720p cards/achievements mismatch');
    assertCheck(report.campaignEn720.map01?.name === 'Battle for Bakhmut' && report.campaignEn720.map01?.unlocked, 'Map 01 EN invalid');
    assertCheck(report.campaignEn720.lockedAllInDev, 'Maps 02-07 EN not all locked/In Development');
    assertCheck(report.campaignEn720.horizOverflow === 0 && report.campaignEn720.shellOverflowX === 0, `720p horizontal overflow: ${report.campaignEn720.horizOverflow}/${report.campaignEn720.shellOverflowX}`);
    const shotCmpEn = path.join(OUT_DIR, 'campaign_7maps_en_720p.png');
    await page.screenshot({ path: shotCmpEn, type: 'png' });
    report.screenshots.campaignEn720 = shotCmpEn;

    // 5) Close with Esc, reopen & click START OPERATION on Map 01 -> launches battle cleanly
    await page.keyboard.press('Escape');
    await sleep(200);
    const closedByEsc = await page.evaluate(() => Boolean(document.getElementById('campaign-modal')?.classList.contains('hidden')));
    assertCheck(closedByEsc, 'Escape did not close campaign modal');

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(150);
    await page.click('#menu-campaign-btn');
    await sleep(200);
    await page.click('[data-cmp-launch="bakhmut"]');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.scenarioId === 'bakhmut' && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 30000 });
    await sleep(250);
    const inBattle = await page.evaluate(() => ({
      inGame: Boolean(window.__gzLoop?.inGame),
      scenarioId: window.__gzLoop?.state?.scenarioId || '',
      modalClosed: Boolean(document.getElementById('campaign-modal')?.classList.contains('hidden'))
    }));
    report.escAndLaunch = { closedByEsc, ...inBattle };
    assertCheck(inBattle.inGame && inBattle.scenarioId === 'bakhmut' && inBattle.modalClosed, 'Map 01 launch failed');

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors: ${pageErrors.join('; ')}`);
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_241a_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

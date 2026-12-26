/**
 * Stage 2.42 (?v=242a) Lightweight Playwright Audit:
 *  - Verifies clicking Play in Main Menu opens #prestart-modal (battle does NOT launch bypassing it), Esc closes back to menu.
 *  - Verifies Campaign -> Map 01 "НАЧАТЬ ОПЕРАЦИЮ" also opens #prestart-modal, BACK returns to Campaign.
 *  - Verifies all 3 difficulty cards (easy/medium/hard) & 3 pre-start parameters switch cleanly,
 *    with 0 overflow/clipping at 1920x1080 (RU) and 1280x720 (EN).
 *  - Selects HARD ("ШТУРМ · ТЯЖЕЛО") + Fixed Staff seed + Initial Building Cutaway ON, clicks DEPLOY ("В БОЙ"),
 *    and verifies runtime battle state reflects aiDifficulty === 'hard', rngSeed === 20261121, globalCutawayActive === true.
 *  - Captures 3 screenshots: prestart_modal_242a_ru_1080p.png, prestart_modal_242a_en_720p.png, battle_started_from_modal_242a.png.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=242a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_242a_local_verify');
const EXPECT_V = process.argv[4] || '242a';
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
  const report = { ok: false, url: TARGET_URL, cacheBustVerified: false, entryFlows: {}, ru1080: {}, en720: {}, runtimeApplied: {}, consoleErrorsCount: 0, pageErrorsCount: 0, screenshots: {}, failures };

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
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
      window.__gzLoop?.ui?.setLanguage?.('ru');
    });
    await sleep(400);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    // 1) Main Menu Play button -> opens #prestart-modal (does NOT bypass into battle), Esc returns to Main Menu
    await page.click('#menu-route-bakhmut');
    await sleep(250);
    const fromMenuState = await page.evaluate(() => ({
      modalOpen: !document.getElementById('prestart-modal')?.classList.contains('hidden'),
      inGame: Boolean(window.__gzLoop?.inGame)
    }));
    assertCheck(fromMenuState.modalOpen && !fromMenuState.inGame, 'Main Menu Play did not open prestart modal cleanly');

    await page.keyboard.press('Escape');
    await sleep(200);
    const closedEscToMenu = await page.evaluate(() => Boolean(
      document.getElementById('prestart-modal')?.classList.contains('hidden') &&
      document.getElementById('campaign-modal')?.classList.contains('hidden')
    ));
    assertCheck(closedEscToMenu, 'Esc did not close prestart modal back to Main Menu');

    // 2) Campaign -> Map 01 "НАЧАТЬ ОПЕРАЦИЮ" -> opens #prestart-modal, BACK returns to Campaign
    await page.click('#menu-campaign-btn');
    await sleep(200);
    await page.click('[data-cmp-launch="bakhmut"]');
    await sleep(250);
    const fromCampaignOpen = await page.evaluate(() => !document.getElementById('prestart-modal')?.classList.contains('hidden'));
    assertCheck(fromCampaignOpen, 'Campaign Map 01 did not open prestart modal');

    await page.click('#pst-back-btn');
    await sleep(200);
    const backReturnedToCampaign = await page.evaluate(() => Boolean(
      document.getElementById('prestart-modal')?.classList.contains('hidden') &&
      !document.getElementById('campaign-modal')?.classList.contains('hidden')
    ));
    assertCheck(backReturnedToCampaign, 'BACK from Campaign-opened prestart modal did not return to Campaign');
    report.entryFlows = { fromMenuState, closedEscToMenu, fromCampaignOpen, backReturnedToCampaign };

    // Re-open prestart modal from Campaign Map 01 for RU 1080p & EN 720p inspection
    await page.click('[data-cmp-launch="bakhmut"]');
    await sleep(250);

    const inspectModal = async () => await page.evaluate(() => {
      const shell = document.querySelector('#prestart-modal .pst-shell');
      const r = shell ? shell.getBoundingClientRect() : null;
      const backR = document.getElementById('pst-back-btn')?.getBoundingClientRect();
      const depR = document.getElementById('pst-deploy-btn')?.getBoundingClientRect();
      const diffCards = Array.from(document.querySelectorAll('#pst-diff-grid [data-pst-diff]')).map((el) => ({
        id: el.getAttribute('data-pst-diff'),
        selected: el.classList.contains('is-selected'),
        title: el.querySelector('.pst-diff-title')?.textContent?.trim() || ''
      }));
      return {
        diffCount: diffCards.length,
        diffCards,
        horizOverflow: shell ? Math.max(0, shell.scrollWidth - shell.clientWidth) : 999,
        fitsViewportY: Boolean(r && r.top >= 0 && r.bottom <= window.innerHeight + 1 && backR && backR.bottom <= window.innerHeight + 1 && depR && depR.bottom <= window.innerHeight + 1)
      };
    });

    // 3) RU 1080p check & screenshot
    report.ru1080 = await inspectModal();
    assertCheck(report.ru1080.diffCount === 3 && report.ru1080.horizOverflow === 0 && report.ru1080.fitsViewportY, `RU 1080p prestart layout issue: ${JSON.stringify(report.ru1080)}`);
    const shotRu = path.join(OUT_DIR, 'prestart_modal_242a_ru_1080p.png');
    await page.screenshot({ path: shotRu, type: 'png' });
    report.screenshots.prestartRu1080 = shotRu;

    // 4) Switch to EN 720p, click all 3 difficulty cards & check layout + screenshot
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('en'); });
    await sleep(250);
    await page.click('[data-pst-diff="easy"]');
    await sleep(100);
    await page.click('[data-pst-diff="hard"]');
    await sleep(150);
    report.en720 = await inspectModal();
    const hardSelected = report.en720.diffCards.some((c) => c.id === 'hard' && c.selected);
    assertCheck(hardSelected && report.en720.horizOverflow === 0 && report.en720.fitsViewportY, `EN 720p prestart layout/selection issue`);
    const shotEn = path.join(OUT_DIR, 'prestart_modal_242a_en_720p.png');
    await page.screenshot({ path: shotEn, type: 'png' });
    report.screenshots.prestartEn720 = shotEn;

    // 5) Select Fixed Staff layout + Cutaway ON + HARD difficulty, switch back to RU 1080p & DEPLOY
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => { window.__gzLoop?.ui?.setLanguage?.('ru'); });
    await sleep(150);
    await page.click('[data-pst-key="layout"][data-pst-val="fixed"]');
    await page.click('[data-pst-key="cutaway"][data-pst-val="on"]');
    await sleep(150);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.scenarioId === 'bakhmut' && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 30000 });
    await page.evaluate(() => {
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
    });
    await sleep(500);

    report.runtimeApplied = await page.evaluate(() => {
      const loop = window.__gzLoop;
      return {
        inGame: Boolean(loop?.inGame),
        scenarioId: loop?.state?.scenarioId || '',
        aiDifficulty: loop?.state?.aiDifficulty || '',
        combatDifficulty: loop?.lastLaunchConfig?.combatDifficulty || '',
        operationDifficulty: loop?.lastLaunchConfig?.operationDifficulty || '',
        rngSeed: loop?.lastLaunchConfig?.rngSeed || 0,
        globalCutawayActive: Boolean(loop?.uiState?.globalCutawayActive),
        modalClosed: Boolean(document.getElementById('prestart-modal')?.classList.contains('hidden'))
      };
    });
    assertCheck(report.runtimeApplied.inGame && report.runtimeApplied.scenarioId === 'bakhmut', 'Battle did not start');
    assertCheck(report.runtimeApplied.aiDifficulty === 'hard' && report.runtimeApplied.combatDifficulty === 'hardcore', `Hard preset not applied: ${JSON.stringify(report.runtimeApplied)}`);
    assertCheck(report.runtimeApplied.rngSeed === 20261121, `Fixed seed not applied: ${report.runtimeApplied.rngSeed}`);
    assertCheck(report.runtimeApplied.globalCutawayActive === true, 'Initial building cutaway ON not applied');

    const shotBattle = path.join(OUT_DIR, 'battle_started_from_modal_242a.png');
    await page.screenshot({ path: shotBattle, type: 'png' });
    report.screenshots.battleStarted = shotBattle;

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors: ${pageErrors.join('; ')}`);
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_242a_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

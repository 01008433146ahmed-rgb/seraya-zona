/**
 * Stage 2.47 (?v=247a) Audit — Complete Removal of Legacy "Обучение" (Tutorial):
 *  - Verifies Main Menu (1920x1080 & 1280x720, RU & EN):
 *      0 visible Tutorial buttons, drawers, modals, or overlays;
 *      remaining Main Menu buttons (#menu-route-bakhmut, #menu-settings-btn, #menu-campaign-btn)
 *      are aligned with uniform left edge, uniform width, and clean vertical spacing (no empty gaps).
 *  - Verifies Prestart Difficulty modal opens cleanly and enters battle without errors.
 *  - Verifies Battle HUD, Pause/Settings menu (#hud6a-btn-menu -> #settings-modal), and KeyH hotkey:
 *      0 visible Tutorial buttons, modals, or overlays; consoleErrors === 0; pageErrors === 0.
 *  - Saves main_menu_247a_no_tutorial_ru.png.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=247a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_247a_local_verify');
const EXPECT_V = process.argv[4] || '247a';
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
    mainMenuChecks: {},
    battleAndPauseChecks: {},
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
    await sleep(350);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    const auditVisibleTutorial = async () => page.evaluate(() => {
      const isVis = (el) => {
        if (!el) return false;
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      };
      const removedIds = ['hero-start-tut1-btn', 'training-drawer', 'tutorial-modal', 'newbie-guard-modal', 'tab-tutorial-btn', 'battle-guide-modal'];
      const presentRemovedIds = removedIds.filter((id) => Boolean(document.getElementById(id)));
      const visibleRemovedIds = removedIds.filter((id) => isVis(document.getElementById(id)));
      const tutRe = /(?:^|\s)(обучение|tutorial)(?:\s|$)/i;
      const visibleTutTextEls = [];
      for (const el of document.querySelectorAll('button, a, h1, h2, h3, [role="dialog"], .missions-drawer, #guide-banner')) {
        if (!isVis(el)) continue;
        const txt = (el.textContent || '').trim();
        if (tutRe.test(txt)) {
          visibleTutTextEls.push({ tag: el.tagName, id: el.id || '', text: txt.slice(0, 60) });
        }
      }
      const guideVisible = isVis(document.getElementById('guide-banner'));
      const cheatVisible = isVis(document.getElementById('cheatsheet-modal'));
      return { presentRemovedIds, visibleRemovedIds, visibleTutTextEls, guideVisible, cheatVisible };
    });

    const auditMenuLayout = async () => page.evaluate(() => {
      const nav = document.getElementById('newbie-hero');
      const items = Array.from(nav?.querySelectorAll('.aaa-menu-item') || []).filter((el) => {
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && r.width > 1 && r.height > 1;
      });
      const rects = items.map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.id, text: el.textContent.trim().replace(/\s+/g, ' '), x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), bottom: +r.bottom.toFixed(1) };
      });
      const gaps = [];
      for (let i = 1; i < rects.length; i++) gaps.push(+(rects[i].y - rects[i - 1].bottom).toFixed(1));
      const leftSpread = rects.length ? +(Math.max(...rects.map((r) => r.x)) - Math.min(...rects.map((r) => r.x))).toFixed(1) : 999;
      const widthSpread = rects.length ? +(Math.max(...rects.map((r) => r.w)) - Math.min(...rects.map((r) => r.w))).toFixed(1) : 999;
      return { visibleCount: rects.length, rects, gaps, leftSpread, widthSpread };
    });

    // 1. 1920x1080 RU Main Menu + Screenshot
    const ru1080Tut = await auditVisibleTutorial();
    const ru1080Layout = await auditMenuLayout();
    const shotPath = path.join(OUT_DIR, `main_menu_${EXPECT_V}_no_tutorial_ru.png`);
    await page.screenshot({ path: shotPath, type: 'png' });
    report.screenshots.mainMenuRu1080 = shotPath;

    // 2. 1920x1080 EN Main Menu
    await page.click('#title-lang-btn');
    await sleep(220);
    const en1080Tut = await auditVisibleTutorial();
    const en1080Layout = await auditMenuLayout();

    // 3. 1280x720 EN & RU Main Menu
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(220);
    const en720Tut = await auditVisibleTutorial();
    const en720Layout = await auditMenuLayout();
    await page.click('#title-lang-btn');
    await sleep(220);
    const ru720Tut = await auditVisibleTutorial();
    const ru720Layout = await auditMenuLayout();

    report.mainMenuChecks = { ru1080Tut, ru1080Layout, en1080Tut, en1080Layout, en720Tut, en720Layout, ru720Tut, ru720Layout };

    for (const [label, check] of [['ru1080', ru1080Tut], ['en1080', en1080Tut], ['en720', en720Tut], ['ru720', ru720Tut]]) {
      assertCheck(check.presentRemovedIds.length === 0, `${label}: removed tutorial DOM ids still present: ${check.presentRemovedIds.join(',')}`);
      assertCheck(check.visibleTutTextEls.length === 0, `${label}: visible tutorial text elements: ${JSON.stringify(check.visibleTutTextEls)}`);
      assertCheck(!check.guideVisible && !check.cheatVisible, `${label}: guide/cheatsheet visible`);
    }
    for (const [label, lay] of [['ru1080', ru1080Layout], ['en1080', en1080Layout], ['en720', en720Layout], ['ru720', ru720Layout]]) {
      assertCheck(lay.visibleCount === 3, `${label}: expected 3 visible Main Menu buttons (Play, Settings, Campaign), got ${lay.visibleCount}`);
      assertCheck(lay.leftSpread <= 1.0 && lay.widthSpread <= 1.0, `${label}: menu alignment drift left=${lay.leftSpread} width=${lay.widthSpread}`);
      assertCheck(lay.gaps.every((g) => g >= 4 && g <= 44), `${label}: uneven menu gaps=${JSON.stringify(lay.gaps)}`);
    }

    // 4. Open Prestart Difficulty modal -> Deploy into battle -> Check Battle HUD + KeyH + Pause/Settings modal
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(200);
    await page.click('#menu-route-bakhmut');
    await sleep(240);
    const prestartOpen = await page.evaluate(() => !document.getElementById('prestart-modal')?.classList.contains('hidden'));
    assertCheck(prestartOpen, 'Prestart difficulty modal failed to open');

    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 35000 });
    await sleep(450);

    // Press KeyH (must NOT open tutorial/cheatsheet modal)
    await page.keyboard.press('KeyH');
    await sleep(180);
    const battleTut = await auditVisibleTutorial();

    // Open Pause/Settings menu via #hud6a-btn-menu
    await page.click('#hud6a-btn-menu');
    await sleep(220);
    const pauseOpen = await page.evaluate(() => !document.getElementById('settings-modal')?.classList.contains('hidden'));
    const pauseTut = await auditVisibleTutorial();

    report.battleAndPauseChecks = { prestartOpen, battleTut, pauseOpen, pauseTut };
    assertCheck(pauseOpen, 'Pause/Settings modal did not open from #hud6a-btn-menu');
    assertCheck(battleTut.visibleTutTextEls.length === 0 && !battleTut.guideVisible && !battleTut.cheatVisible, 'Battle screen showed tutorial/guide/cheatsheet');
    assertCheck(pauseTut.visibleTutTextEls.length === 0 && !pauseTut.guideVisible && !pauseTut.cheatVisible, 'Pause menu showed tutorial/guide/cheatsheet');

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

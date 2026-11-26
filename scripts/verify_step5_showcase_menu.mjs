// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — STEP 5 SHOWCASE & MENU VERIFICATION SUITE
// Verifies:
//   5.1 Strict minimalist left-rail menu (<=35% width @ 1280x720, >=65% open live 3D city,
//       0 button overlaps, 0 text overflow in RU & EN at 1280x720, 1366x768, 1920x1080)
//   5.2 Title 3D diorama cleanliness (menuUnitCarpetCount === 0, menuFrontBlastCount === 0,
//       right 3D scene nonBlackPct >= 90%)
//   5.3 Briefing modal & difficulty cards open cleanly with 0 overlap
//   5.4 Cinema Demo full cycle friendly-fire corridor verification
//       (demoTankShotsVerified >= 1, demoFriendlyFireLineClips === 0)
//   + Saves control screenshots: .research/step5_menu_ru.png & .research/step5_menu_en.png
// ═══════════════════════════════════════════════════════════════════════════

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/';
const RESEARCH_DIR = path.resolve(process.cwd(), '.research');
fs.mkdirSync(RESEARCH_DIR, { recursive: true });

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function auditMenuLayout(page, label) {
  return page.evaluate((lbl) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rail = document.getElementById('menu-left-rail');
    const railRect = rail ? rail.getBoundingClientRect() : null;
    const widthPct = railRect ? (railRect.width / vw) * 100 : 100;

    // Collect visible interactive buttons inside #title-screen
    const titleEl = document.getElementById('title-screen');
    const btns = Array.from(titleEl.querySelectorAll('button')).filter((b) => {
      if (b.classList.contains('hidden')) return false;
      const st = window.getComputedStyle(b);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const r = b.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    });

    const overlaps = [];
    const overflowItems = [];
    const outOfRail = [];

    for (let i = 0; i < btns.length; i++) {
      const a = btns[i];
      const ra = a.getBoundingClientRect();
      if (railRect && ra.right > railRect.right + 2) {
        outOfRail.push({ id: a.id, right: Math.round(ra.right), railRight: Math.round(railRect.right) });
      }
      if (ra.bottom > vh + 1 || ra.top < -1) {
        overflowItems.push({ id: a.id, reason: 'viewport_clip', top: Math.round(ra.top), bottom: Math.round(ra.bottom), vh });
      }
      if (a.scrollWidth > a.clientWidth + 3) {
        overflowItems.push({ id: a.id, reason: 'btn_scrollWidth', sw: a.scrollWidth, cw: a.clientWidth, text: a.textContent.trim() });
      }
      for (const sp of a.querySelectorAll('span')) {
        if (sp.classList.contains('hidden')) continue;
        if (sp.scrollWidth > sp.clientWidth + 3) {
          overflowItems.push({ id: sp.id || a.id, reason: 'span_scrollWidth', sw: sp.scrollWidth, cw: sp.clientWidth, text: sp.textContent.trim() });
        }
      }
      for (let j = i + 1; j < btns.length; j++) {
        const b = btns[j];
        const rb = b.getBoundingClientRect();
        const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ox > 1 && oy > 1) {
          overlaps.push({ a: a.id, b: b.id, ox: Math.round(ox), oy: Math.round(oy) });
        }
      }
    }

    // Check brand title & subtitle clipping
    for (const id of ['title-heading', 'title-subtitle']) {
      const el = document.getElementById(id);
      if (el && el.scrollWidth > el.clientWidth + 3) {
        overflowItems.push({ id, reason: 'header_scrollWidth', sw: el.scrollWidth, cw: el.clientWidth, text: el.textContent.trim() });
      }
    }

    // Sample right >= 65% of #title-bg-canvas to confirm live non-black 3D render
    const bgCanvas = document.getElementById('title-bg-canvas');
    let nonBlackPct = 0;
    if (bgCanvas && bgCanvas.width > 0 && bgCanvas.height > 0) {
      const probe = document.createElement('canvas');
      probe.width = 160;
      probe.height = 90;
      const pctx = probe.getContext('2d', { willReadFrequently: true });
      pctx.drawImage(bgCanvas, 0, 0, probe.width, probe.height);
      const data = pctx.getImageData(0, 0, probe.width, probe.height).data;
      const startX = Math.floor(probe.width * 0.35);
      let total = 0;
      let nonBlack = 0;
      for (let y = 4; y < probe.height - 4; y++) {
        for (let x = startX; x < probe.width - 4; x++) {
          const idx = (y * probe.width + x) * 4;
          const lum = data[idx] + data[idx + 1] + data[idx + 2];
          total++;
          if (lum > 18) nonBlack++;
        }
      }
      nonBlackPct = total > 0 ? Math.round((nonBlack / total) * 1000) / 10 : 0;
    }

    // Step 6.2 visual & CTA hierarchy audit
    const railStyle = rail ? window.getComputedStyle(rail) : null;
    const scrimEl = titleEl.querySelector('.fp-left-scrim');
    const scrimStyle = scrimEl ? window.getComputedStyle(scrimEl) : null;
    const devAbBtn = document.getElementById('menu-dev-autobattle');
    const devAbVisible = Boolean(
      devAbBtn && !devAbBtn.classList.contains('hidden') && window.getComputedStyle(devAbBtn).display !== 'none'
    );
    const solidCtaBtns = btns.filter((b) => b.classList.contains('aaa-cta-solid'));
    const outlineCtaBtns = btns.filter((b) => b.classList.contains('aaa-cta-outline'));
    const solidBgColors = solidCtaBtns.map((b) => window.getComputedStyle(b).backgroundColor);

    return {
      label: lbl,
      vw,
      vh,
      railWidth: railRect ? Math.round(railRect.width) : 0,
      widthPct: Math.round(widthPct * 10) / 10,
      railBg: railStyle ? railStyle.backgroundColor : '',
      railBorderRightWidth: railStyle ? railStyle.borderRightWidth : '',
      hasGradientScrim: Boolean(scrimStyle && scrimStyle.pointerEvents === 'none' && /linear-gradient/i.test(scrimStyle.backgroundImage || '')),
      devAbVisible,
      solidCtaIds: solidCtaBtns.map((b) => b.id),
      solidBgColors,
      outlineCtaIds: outlineCtaBtns.map((b) => b.id),
      titleText: document.getElementById('title-heading')?.textContent?.trim() || '',
      subtitleText: document.getElementById('title-subtitle')?.textContent?.trim() || '',
      visibleBtnCount: btns.length,
      overlaps,
      overflowItems,
      outOfRail,
      nonBlackPct
    };
  }, label);
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--ignore-gpu-blocklist',
      '--no-proxy-server'
    ],
    windowsHide: true,
    ...(process.platform === 'win32' ? { chromiumSandbox: false } : {})
  });

  const pageErrors = [];
  const consoleErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });

    // Let live 3D diorama run for ~4.2s to verify zero carpets & zero foreground blast spam
    await page.waitForTimeout(4200);

    // 1. Check 5.1 / 6.2 & 5.2 in RU at 1280x720 (no saved match) + screenshot
    const ru1280 = await auditMenuLayout(page, 'RU_1280x720');
    console.log('[5.1 RU 1280x720]', JSON.stringify(ru1280));
    assert(ru1280.widthPct <= 35.0, `Left rail too wide at 1280x720: ${ru1280.widthPct}%`);
    assert(ru1280.railBg === 'rgba(0, 0, 0, 0)', `#menu-left-rail must be transparent (no slab), got ${ru1280.railBg}`);
    assert(ru1280.railBorderRightWidth === '0px', `#menu-left-rail must have no border-right, got ${ru1280.railBorderRightWidth}`);
    assert(ru1280.hasGradientScrim === true, 'Fullscreen gradient scrim .fp-left-scrim missing');
    assert(ru1280.devAbVisible === false, '#menu-dev-autobattle must be hidden without ?dev=1');
    assert(ru1280.titleText === 'СЕРАЯ ЗОНА', `Expected RU title "СЕРАЯ ЗОНА", got "${ru1280.titleText}"`);
    assert(ru1280.subtitleText === '2026 · ТАКТИЧЕСКИЙ СИМУЛЯТОР', `Unexpected RU subtitle "${ru1280.subtitleText}"`);
    assert(ru1280.solidCtaIds.length === 1 && ru1280.solidCtaIds[0] === 'menu-route-bakhmut', `Expected sole solid CTA #menu-route-bakhmut, got ${JSON.stringify(ru1280.solidCtaIds)}`);
    assert(ru1280.solidBgColors[0] === 'rgb(226, 160, 40)', `Expected solid amber #E2A028 (rgb(226, 160, 40)), got ${ru1280.solidBgColors[0]}`);
    assert(ru1280.outlineCtaIds.length === 0, `Expected 0 outline CTAs without save, got ${JSON.stringify(ru1280.outlineCtaIds)}`);
    assert(ru1280.overlaps.length === 0, `Menu button overlaps in RU 1280x720: ${JSON.stringify(ru1280.overlaps)}`);
    assert(ru1280.overflowItems.length === 0, `Menu text overflow in RU 1280x720: ${JSON.stringify(ru1280.overflowItems)}`);
    assert(ru1280.outOfRail.length === 0, `Buttons outside left rail in RU 1280x720: ${JSON.stringify(ru1280.outOfRail)}`);
    assert(ru1280.nonBlackPct >= 90.0, `Right 3D scene nonBlackPct too low: ${ru1280.nonBlackPct}%`);

    const showcaseTitle = await page.evaluate(() => window.__gzDebugShowcase || null);
    console.log('[5.2 Diorama Telemetry]', JSON.stringify(showcaseTitle));
    assert(showcaseTitle && showcaseTitle.menuPanoramaActive === true, 'menuPanoramaActive must be true on title screen');
    assert(showcaseTitle.menuUnitCarpetCount === 0, `Expected menuUnitCarpetCount === 0, got ${showcaseTitle.menuUnitCarpetCount}`);
    assert(showcaseTitle.menuFrontBlastCount === 0, `Expected menuFrontBlastCount === 0, got ${showcaseTitle.menuFrontBlastCount}`);

    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_2_menu_ru.png') });

    // 1b. Check WITH saved match (CONTINUE becomes sole solid amber CTA, DEPLOY becomes outline) + screenshot
    await page.evaluate(() => {
      const dummySave = {
        v: 2,
        savedAt: Date.now(),
        scenarioId: 'bakhmut',
        turn: 2,
        stage: 1,
        stateJson: JSON.stringify({ grid: [[{ type: 'road' }]], turn: 2, scenarioId: 'bakhmut' })
      };
      window.localStorage.setItem('gz2026_active_match_v1', JSON.stringify(dummySave));
      window.__gzLoop?.ui?.renderTitleScreen?.();
    });
    await page.waitForTimeout(300);
    const ruContinue1280 = await auditMenuLayout(page, 'RU_CONTINUE_1280x720');
    console.log('[6.2 RU CONTINUE 1280x720]', JSON.stringify(ruContinue1280));
    assert(ruContinue1280.solidCtaIds.length === 1 && ruContinue1280.solidCtaIds[0] === 'menu-continue-btn', `Expected sole solid CTA #menu-continue-btn with save, got ${JSON.stringify(ruContinue1280.solidCtaIds)}`);
    assert(ruContinue1280.solidBgColors[0] === 'rgb(226, 160, 40)', `Expected solid amber on CONTINUE, got ${ruContinue1280.solidBgColors[0]}`);
    assert(ruContinue1280.outlineCtaIds.length === 1 && ruContinue1280.outlineCtaIds[0] === 'menu-route-bakhmut', `Expected outline CTA #menu-route-bakhmut with save, got ${JSON.stringify(ruContinue1280.outlineCtaIds)}`);
    assert(ruContinue1280.overlaps.length === 0, `Overlaps with CONTINUE visible: ${JSON.stringify(ruContinue1280.overlaps)}`);
    assert(ruContinue1280.overflowItems.length === 0, `Overflow with CONTINUE visible: ${JSON.stringify(ruContinue1280.overflowItems)}`);
    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_2_menu_continue_ru.png') });

    // Clear synthetic save before EN & multi-resolution checks
    await page.evaluate(() => {
      window.localStorage.removeItem('gz2026_active_match_v1');
      window.__gzLoop?.ui?.renderTitleScreen?.();
    });
    await page.waitForTimeout(200);

    // 2. Toggle to EN at 1280x720 + screenshot
    await page.click('#title-lang-btn');
    await page.waitForTimeout(350);
    const en1280 = await auditMenuLayout(page, 'EN_1280x720');
    console.log('[5.1 EN 1280x720]', JSON.stringify(en1280));
    assert(en1280.widthPct <= 35.0, `Left rail too wide in EN 1280x720: ${en1280.widthPct}%`);
    assert(en1280.titleText === 'GREY ZONE', `Expected EN title "GREY ZONE", got "${en1280.titleText}"`);
    assert(en1280.subtitleText === '2026 · TACTICAL SIMULATOR', `Unexpected EN subtitle "${en1280.subtitleText}"`);
    assert(en1280.devAbVisible === false, '#menu-dev-autobattle must be hidden in EN without ?dev=1');
    assert(en1280.solidCtaIds.length === 1 && en1280.solidCtaIds[0] === 'menu-route-bakhmut', `Expected sole solid CTA #menu-route-bakhmut in EN, got ${JSON.stringify(en1280.solidCtaIds)}`);
    assert(en1280.overlaps.length === 0, `Menu button overlaps in EN 1280x720: ${JSON.stringify(en1280.overlaps)}`);
    assert(en1280.overflowItems.length === 0, `Menu text overflow in EN 1280x720: ${JSON.stringify(en1280.overflowItems)}`);
    assert(en1280.outOfRail.length === 0, `Buttons outside left rail in EN 1280x720: ${JSON.stringify(en1280.outOfRail)}`);
    assert(en1280.nonBlackPct >= 90.0, `Right 3D scene nonBlackPct too low in EN: ${en1280.nonBlackPct}%`);

    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_2_menu_en.png') });

    // 3. Check 1366x768 & 1920x1080 in both EN and RU
    for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(350);
      const enCheck = await auditMenuLayout(page, `EN_${vp.width}x${vp.height}`);
      console.log(`[5.1 ${enCheck.label}]`, JSON.stringify(enCheck));
      assert(enCheck.widthPct <= 35.0, `Left rail too wide at ${enCheck.label}: ${enCheck.widthPct}%`);
      assert(enCheck.overlaps.length === 0, `Overlaps at ${enCheck.label}: ${JSON.stringify(enCheck.overlaps)}`);
      assert(enCheck.overflowItems.length === 0, `Overflow at ${enCheck.label}: ${JSON.stringify(enCheck.overflowItems)}`);
      assert(enCheck.nonBlackPct >= 90.0, `3D scene dark at ${enCheck.label}: ${enCheck.nonBlackPct}%`);

      await page.click('#title-lang-btn');
      await page.waitForTimeout(250);
      const ruCheck = await auditMenuLayout(page, `RU_${vp.width}x${vp.height}`);
      console.log(`[5.1 ${ruCheck.label}]`, JSON.stringify(ruCheck));
      assert(ruCheck.widthPct <= 35.0, `Left rail too wide at ${ruCheck.label}: ${ruCheck.widthPct}%`);
      assert(ruCheck.overlaps.length === 0, `Overlaps at ${ruCheck.label}: ${JSON.stringify(ruCheck.overlaps)}`);
      assert(ruCheck.overflowItems.length === 0, `Overflow at ${ruCheck.label}: ${JSON.stringify(ruCheck.overflowItems)}`);
      assert(ruCheck.nonBlackPct >= 90.0, `3D scene dark at ${ruCheck.label}: ${ruCheck.nonBlackPct}%`);

      // Switch back to EN for next iteration or keep RU after final
      if (vp.width === 1366) {
        await page.click('#title-lang-btn');
        await page.waitForTimeout(200);
      }
    }

    // Return to 1280x720 RU and check 5.3 Briefing modal & difficulty cards
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.waitForTimeout(250);
    await page.click('#menu-mode-briefing');
    await page.waitForSelector('#briefing-screen:not(.hidden)', { timeout: 5000 });
    await page.waitForTimeout(250);
    const briefAudit = await page.evaluate(() => {
      const screen = document.getElementById('briefing-screen');
      const cards = Array.from(screen.querySelectorAll('.brief-diff-card, .diff-card, [data-diff], button')).filter((el) => {
        if (el.classList.contains('hidden')) return false;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 2 && r.height > 2;
      });
      const overlaps = [];
      for (let i = 0; i < cards.length; i++) {
        const ra = cards[i].getBoundingClientRect();
        for (let j = i + 1; j < cards.length; j++) {
          const rb = cards[j].getBoundingClientRect();
          if (cards[i].contains(cards[j]) || cards[j].contains(cards[i])) continue;
          const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
          const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
          if (ox > 1 && oy > 1) overlaps.push({ a: cards[i].id || cards[i].textContent.trim().slice(0, 18), b: cards[j].id || cards[j].textContent.trim().slice(0, 18) });
        }
      }
      const txt = screen.innerText || '';
      return {
        open: !screen.classList.contains('hidden'),
        hasAdvantageCards: txt.includes('Перевес') || txt.includes('Паритет') || txt.includes('Меньшинство') || txt.includes('Advantage') || txt.includes('Parity'),
        overlaps
      };
    });
    console.log('[5.3 Briefing Modal]', JSON.stringify(briefAudit));
    assert(briefAudit.open, 'Briefing modal did not open');
    assert(briefAudit.overlaps.length === 0, `Briefing overlaps: ${JSON.stringify(briefAudit.overlaps)}`);
    await page.click('#br-back-btn');
    await page.waitForSelector('#title-screen:not(.hidden)', { timeout: 5000 });
    await page.waitForTimeout(300);

    // 4. Check 5.4 Cinema Demo full cycle friendly-fire verification (including Scene 3 Tank shot)
    await page.click('#menu-mode-demo');
    await page.waitForSelector('#game-screen:not(.hidden)', { timeout: 10000 });
    await page.waitForTimeout(600);

    // Step through all 5 scenes cleanly via demo timeline offset so every stage executes deterministically
    const sceneTimeStopsSec = [0.4, 3.9, 8.0, 14.0, 16.7, 20.5, 22.2, 24.2, 27.6, 30.5];
    for (const targetSec of sceneTimeStopsSec) {
      await page.evaluate((secTarget) => {
        const app = window.__gzLoop || window.__gzApp || window.app;
        if (app && app._cinemaDemo && app._cinemaDemo.active) {
          app._cinemaDemo.startMs = performance.now() - secTarget * 1000;
          app._tickCinemaDemo();
        }
      }, targetSec);
      await page.waitForTimeout(380);
    }

    const demoTelemetry = await page.evaluate(() => ({
      showcase: window.__gzDebugShowcase || null,
      hasLoop: Boolean(window.__gzLoop),
      demoActive: Boolean(window.__gzLoop?._cinemaDemo?.active),
      demoStage: window.__gzLoop?._cinemaDemo?.stage ?? null
    }));
    console.log('[5.4 Cinema Demo Telemetry]', JSON.stringify(demoTelemetry), 'pageErrors=', JSON.stringify(pageErrors));
    assert(pageErrors.length === 0, `Page errors detected: ${JSON.stringify(pageErrors)}`);
    const sh = demoTelemetry.showcase;
    assert(sh !== null, 'window.__gzDebugShowcase missing after Cinema Demo');
    assert(sh.demoTankShotsVerified >= 1, `Expected demoTankShotsVerified >= 1, got ${sh.demoTankShotsVerified}`);
    assert(sh.demoShotsTotal >= 2, `Expected demoShotsTotal >= 2, got ${sh.demoShotsTotal}`);
    assert(sh.demoFriendlyFireLineClips === 0, `Expected demoFriendlyFireLineClips === 0, got ${sh.demoFriendlyFireLineClips}`);

    console.log('ALL STEP 5 SHOWCASE & MENU CHECKS PASSED (0 pageerror)');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

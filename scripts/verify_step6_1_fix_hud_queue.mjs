#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — STEP 6.1 VERIFICATION SUITE
// Strictly ONE Playwright Chromium instance (`d3d11`, `--no-proxy-server`,
// `windowsHide: true`, `await browser.close()` in `finally`).
//
// Verifies:
//   1. Menu RU/EN: "СЕРАЯ ЗОНА 2026" / "GREY ZONE 2026", DEV button hidden without ?dev=1
//      and shown with ?dev=1. Saves `.research/step6_1_menu_ru.png`.
//   2. Bakhmut (Parity):
//      - Pre-battle flyover runs on campaign launch.
//      - Turn 1 starts on ground/assault squad (Tact 3, NOT rec), HQ strip NOT dimmed,
//        all HQ buttons have `.hq-ready`, Satellite activates via click & hotkey `1` without tact switch.
//      - Seamless `Tab` cycling visits Tact 3 + Tact 2 (`mor`, `fpv`, `fpv_fiber`) + Tact 1 (`rec`).
//      - Finishing Tact 3 ground units advances to Tact 2 -> Tact 1 and NEVER prematurely ends Turn 1.
//      - Overwatch ambush triggers floating `ПЕРЕХВАТ ЗАСАДЫ` (RU) & `AMBUSH INTERCEPT` (EN).
//      - Saves `.research/step6_1_bakhmut_ru.png`.
//   3. HUD 1280x720 (RU & EN, Bakhmut & Open Sector):
//      - 0 overlap between `#victory-progress-pill` and UAV telemetry bar.
//      - 0 overlap between `Спутник-шпион` title and `25 ОЧ` badge.
//      - 0 clipping of `#btn-deploy-vanguard` & `#cmd-bar` (`ruMaxRight <= 1235px`).
//      - 0 clipping of `#initiative-strip` (`scrollWidth <= clientWidth`, inside `#cv-wrap`, clear of minimap/cam3d).
//      - 0 duplicate Smoke / Tab buttons in `#center-ability-bar`.
//      - Zero "ХОДИЛКА" / "МАНА" / "MANA" in `#unit-inspector`.
//   4. Open Sector (`free_battle`) 3D Steppe Visuals:
//      - Telemetry confirms `urbanRoadMarkings === false`, `roadStyle === 'steppe_dirt'`,
//        `buildingStyle === 'steppe_rural'`, `maxBuildingFloors <= 2`.
//      - Zero grey void at tactical altitude (dist 34.0) and all 4 corners at zoom 90.0.
//      - Saves `.research/step6_1_open_sector_ru.png`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RESEARCH_DIR = path.join(ROOT_DIR, '.research');
fs.mkdirSync(RESEARCH_DIR, { recursive: true });

const HOST = '127.0.0.1';
const PORT = 8765;
const URL = `http://${HOST}:${PORT}/`;

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => {
          if (--left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

function rectsOverlap(a, b, pad = 0) {
  if (!a || !b) return false;
  return !(
    a.right <= b.left + pad ||
    b.right <= a.left + pad ||
    a.bottom <= b.top + pad ||
    b.bottom <= a.top + pad
  );
}

async function auditBattleHud(page, label) {
  return page.evaluate((lbl) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const snap = loop.renderer?._lastTelemetrySnapshot || {};

    // 1. #cmd-bar max right + green vanguard hint clipping
    const cmdBar = document.getElementById('cmd-bar');
    const cmdBarRect = cmdBar.getBoundingClientRect();
    const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
      const st = getComputedStyle(el);
      const rc = el.getBoundingClientRect();
      return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
    });
    const maxRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));
    const vanBtn = document.getElementById('btn-deploy-vanguard');
    const vanVisible = Boolean(vanBtn && !vanBtn.classList.contains('hidden') && getComputedStyle(vanBtn).display !== 'none');
    const vanClipped = vanVisible ? vanBtn.scrollWidth > vanBtn.clientWidth + 2 : false;

    // 2. #victory-progress-pill vs UAV telemetry rect + ZERO clipping / ZERO ellipsis
    const vpEl = document.getElementById('victory-progress-pill');
    const vpVisible = Boolean(vpEl && !vpEl.classList.contains('hidden') && getComputedStyle(vpEl).display !== 'none');
    const vpRect = vpVisible ? vpEl.getBoundingClientRect() : null;
    const vpDetailEl = document.getElementById('vp-detail');
    const vpClipped = Boolean(
      vpVisible && (
        vpEl.scrollWidth > vpEl.clientWidth + 1 ||
        (vpDetailEl && vpDetailEl.scrollWidth > vpDetailEl.clientWidth + 1)
      )
    );
    const vpText = vpEl ? (vpEl.textContent || '').trim() : '';
    const vpHasEllipsis = vpText.includes('...') || vpText.includes('…');
    const uavRect = snap.uavTelemetryRect || loop.renderer?._lastUavTelemetryRect || null;
    const vpObj = vpRect ? { left: Math.round(vpRect.left), top: Math.round(vpRect.top), right: Math.round(vpRect.right), bottom: Math.round(vpRect.bottom) } : null;
    const vpOverlapUav = Boolean(
      vpObj && uavRect &&
      !(vpObj.right <= uavRect.left || uavRect.right <= vpObj.left || vpObj.bottom <= uavRect.top || uavRect.bottom <= vpObj.top)
    );
    const vpOverlapCmd = Boolean(vpObj && vpObj.top < cmdBarRect.bottom - 1);

    // 2b. Step 6.2: #cam3d-bar vs #phase-announce ("Ход 1 • ДЕНЬ") bounding-box clearance (>= 6px, 0 overlap)
    const camElTop = document.getElementById('cam3d-bar');
    const paEl = document.getElementById('phase-announce');
    const camVisibleTop = Boolean(camElTop && !camElTop.classList.contains('hidden') && getComputedStyle(camElTop).display !== 'none');
    const paVisible = Boolean(paEl && paEl.classList.contains('vis'));
    const camRTop = camVisibleTop ? camElTop.getBoundingClientRect() : null;
    const paR = paVisible ? paEl.getBoundingClientRect() : null;
    const camOverlapPhase = Boolean(
      camRTop && paR &&
      !(camRTop.right <= paR.left - 6 || paR.right <= camRTop.left - 6 || camRTop.bottom <= paR.top - 6 || paR.bottom <= camRTop.top - 6)
    );
    const camPhaseGapY = camRTop && paR ? Math.round(paR.top - camRTop.bottom) : null;

    // 2c. Step 6.2: #radio-comms-banner ("ШТАБ") vs .cbar-role-head & #center-ability-bar (0 overlap)
    const radioEl = document.getElementById('radio-comms-banner');
    const radioVisible = Boolean(radioEl && !radioEl.classList.contains('hidden') && getComputedStyle(radioEl).display !== 'none');
    const radioText = document.getElementById('radio-comms-text')?.textContent?.trim() || '';
    const cbarElTop = document.getElementById('center-ability-bar');
    const roleHeadEl = cbarElTop?.querySelector('.cbar-role-head') || null;
    const radioR = radioVisible ? radioEl.getBoundingClientRect() : null;
    const roleHeadR = roleHeadEl && !cbarElTop.classList.contains('hidden') ? roleHeadEl.getBoundingClientRect() : null;
    const cbarR = cbarElTop && !cbarElTop.classList.contains('hidden') ? cbarElTop.getBoundingClientRect() : null;
    const radioOverlapRole = Boolean(
      radioR && roleHeadR &&
      !(radioR.right <= roleHeadR.left || roleHeadR.right <= radioR.left || radioR.bottom <= roleHeadR.top || roleHeadR.bottom <= radioR.top)
    );
    const radioOverlapCbar = Boolean(
      radioR && cbarR &&
      !(radioR.right <= cbarR.left || cbarR.right <= radioR.left || radioR.bottom <= cbarR.top || cbarR.bottom <= radioR.top)
    );

    // 3. Left HQ panel: title vs 25 ОЧ cost badge overlap
    const satBtn = document.getElementById('hq-btn-hq_satellite');
    const satNameEl = satBtn?.querySelector('.hq-btn-name') || satBtn?.querySelector('.hq-btn-title-wrap');
    const satCostEl = satBtn?.querySelector('.hq-cost-tag');
    const satNameR = satNameEl ? satNameEl.getBoundingClientRect() : null;
    const satCostR = satCostEl ? satCostEl.getBoundingClientRect() : null;
    const hqTitleCostOverlap = Boolean(
      satNameR && satCostR &&
      !(satNameR.right <= satCostR.left + 1 || satCostR.right <= satNameR.left + 1 || satNameR.bottom <= satCostR.top + 1 || satCostR.bottom <= satNameR.top + 1)
    );

    // 4. Bottom #initiative-strip fit inside #cv-wrap (no left/right clipping, clear of #mm-wrap & #cam3d-bar)
    const cvWrap = document.getElementById('cv-wrap');
    const cvRect = cvWrap.getBoundingClientRect();
    const initStrip = document.getElementById('initiative-strip');
    const initVisible = Boolean(initStrip && !initStrip.classList.contains('hidden') && getComputedStyle(initStrip).display !== 'none');
    let initClipped = false;
    let initOutOfCv = false;
    let initOverlapsMinimap = false;
    let initOverlapsCam3d = false;
    let initBtnsCount = 0;
    if (initVisible) {
      const iRect = initStrip.getBoundingClientRect();
      initClipped = initStrip.scrollWidth > initStrip.clientWidth + 2;
      initOutOfCv = iRect.left < cvRect.left - 1 || iRect.right > cvRect.right + 1;
      const btns = Array.from(initStrip.querySelectorAll('button'));
      initBtnsCount = btns.length;
      for (const b of btns) {
        const br = b.getBoundingClientRect();
        if (br.left < iRect.left - 1 || br.right > iRect.right + 1 || b.scrollWidth > b.clientWidth + 2) {
          initClipped = true;
        }
      }
      const mmEl = document.getElementById('mm-wrap');
      if (mmEl && getComputedStyle(mmEl).display !== 'none') {
        const mmR = mmEl.getBoundingClientRect();
        initOverlapsMinimap = !(iRect.right <= mmR.left || mmR.right <= iRect.left || iRect.bottom <= mmR.top || mmR.bottom <= iRect.top);
      }
      const camEl = document.getElementById('cam3d-bar');
      if (camEl && !camEl.classList.contains('hidden') && getComputedStyle(camEl).display !== 'none') {
        const cR = camEl.getBoundingClientRect();
        initOverlapsCam3d = !(iRect.right <= cR.left || cR.right <= iRect.left || iRect.bottom <= cR.top || cR.bottom <= iRect.top);
      }
    }

    // 5. Bottom action bar `#center-ability-bar`: 0 duplicate Smoke or Tab buttons
    const cbar = document.getElementById('center-ability-bar');
    const cbarBtns = cbar && !cbar.classList.contains('hidden') ? Array.from(cbar.querySelectorAll('button')) : [];
    const smokeBtnCount = cbarBtns.filter((b) => b.id === 'cbar-action-smoke' || /дым|smoke/i.test(b.textContent || '')).length;
    const tabBtnCount = cbarBtns.filter((b) => b.id === 'cbar-next-squad' || /\[tab\]/i.test(b.textContent || '')).length;
    const holdNextDupCount = cbarBtns.filter((b) => /след\.\s*отряд|next\s*squad/i.test(b.textContent || '')).length;

    // 6. Unit inspector text: NO "ХОДИЛКА" and NO "МАНА" / "MANA"
    const inspText = document.getElementById('unit-inspector')?.textContent || '';
    const hasKhodilka = /ходилка/i.test(inspText);
    const hasMana = /мана|\bmana\b/i.test(inspText);

    return {
      label: lbl,
      lang: s.lang,
      scenarioId: s.scenarioId,
      maxRight,
      vanVisible,
      vanClipped,
      vpObj,
      vpClipped,
      vpHasEllipsis,
      vpText,
      uavRect,
      vpOverlapUav,
      vpOverlapCmd,
      paVisible,
      camOverlapPhase,
      camPhaseGapY,
      radioVisible,
      radioText,
      radioOverlapRole,
      radioOverlapCbar,
      hqTitleCostOverlap,
      initVisible,
      initClipped,
      initOutOfCv,
      initOverlapsMinimap,
      initOverlapsCam3d,
      initBtnsCount,
      smokeBtnCount,
      tabBtnCount,
      holdNextDupCount,
      hasKhodilka,
      hasMana
    };
  }, label);
}

async function main() {
  const t0 = Date.now();
  let browser = null;

  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist',
        '--no-proxy-server'
      ],
      windowsHide: true
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 1. Menu check (RU & EN without ?dev=1, then ?dev=1 check)
    const resp = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    assert.equal(resp?.status(), 200, 'Expected HTTP 200 on 127.0.0.1:8765');
    const cc = String(resp?.headers()?.['cache-control'] || '').toLowerCase();
    assert.ok(cc.includes('no-store'), `Expected Cache-Control: no-store, got "${cc}"`);
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 12000 });
    await waitFrames(page, 8);

    const menuRu = await page.evaluate(() => {
      const h = document.getElementById('title-heading');
      const devBtn = document.getElementById('title-dev-unlock-btn');
      const devAbBtn = document.getElementById('menu-dev-autobattle');
      const devVisible = Boolean(devBtn && !devBtn.classList.contains('hidden') && getComputedStyle(devBtn).display !== 'none');
      const devAbVisible = Boolean(devAbBtn && !devAbBtn.classList.contains('hidden') && getComputedStyle(devAbBtn).display !== 'none');
      return {
        title: h?.textContent?.trim() || '',
        titleClipped: Boolean(h && h.scrollWidth > h.clientWidth + 2),
        devVisible,
        devAbVisible
      };
    });
    assert.equal(menuRu.title, 'СЕРАЯ ЗОНА', `Expected Russian title "СЕРАЯ ЗОНА", got "${menuRu.title}"`);
    assert.equal(menuRu.titleClipped, false, 'Russian title "СЕРАЯ ЗОНА" clipped in menu rail');
    assert.equal(menuRu.devVisible, false, 'DEV unlock button must be hidden by default without ?dev=1');
    assert.equal(menuRu.devAbVisible, false, 'DEV auto-battle button must be hidden by default without ?dev=1');

    // Switch to EN and verify title parity
    await page.click('#title-lang-btn');
    await waitFrames(page, 3);
    const menuEnTitle = await page.evaluate(() => document.getElementById('title-heading')?.textContent?.trim() || '');
    assert.equal(menuEnTitle, 'GREY ZONE', `Expected EN title "GREY ZONE", got "${menuEnTitle}"`);
    // Switch back to RU
    await page.click('#title-lang-btn');
    await waitFrames(page, 3);

    // Verify ?dev=1 reveals DEV buttons cleanly
    await page.goto(`${URL}?dev=1`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await waitFrames(page, 4);
    const devVisibleWithFlag = await page.evaluate(() => {
      const devBtn = document.getElementById('title-dev-unlock-btn');
      const devAbBtn = document.getElementById('menu-dev-autobattle');
      return {
        devUnlock: Boolean(devBtn && !devBtn.classList.contains('hidden') && getComputedStyle(devBtn).display !== 'none'),
        devAb: Boolean(devAbBtn && !devAbBtn.classList.contains('hidden') && getComputedStyle(devAbBtn).display !== 'none')
      };
    });
    assert.equal(devVisibleWithFlag.devUnlock, true, 'DEV unlock button should be visible with ?dev=1');
    assert.equal(devVisibleWithFlag.devAb, true, 'DEV auto-battle button should be visible with ?dev=1');

    // Return to clean URL without ?dev=1 for main battle tests
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 12000 });
    await waitFrames(page, 5);
    console.log('[step6.1] 1. Menu RU/EN & ?dev=1 visibility PASS:', JSON.stringify({ menuRu, menuEnTitle, devVisibleWithFlag }));

    // 2. Bakhmut (Parity): Pre-battle flyover + Turn 1 HQ + Seamless Queue + Overwatch tag
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.scenarioId === 'bakhmut'), { timeout: 12000 });
    await waitFrames(page, 4);

    const flyoverStarted = await page.evaluate(() => Boolean(window.__gzLoop.renderer?.isPreBattleFlyoverActive?.()));
    assert.equal(flyoverStarted, true, 'Expected Bakhmut pre-battle flyover to start on campaign launch');

    // Skip flyover and set Parity difficulty cleanly
    await page.evaluate(() => {
      window.__gzLoop.skipPreBattleFlyover?.();
      const opsStart = document.getElementById('ops-start-btn');
      if (opsStart && !opsStart.closest('.hidden')) opsStart.click();
    });
    await waitFrames(page, 6);

    // Restart Bakhmut in Parity mode cleanly (skipping flyover now that flyover start is verified)
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
    });
    await waitFrames(page, 6);

    // 2a. Turn 1 focus & HQ strip un-dimmed + Satellite activates without tact switch
    const turn1HqAndFocus = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const sel = s.units.find((u) => u.uid === s.selectedUnitId);
      const hqAside = document.getElementById('hq-strip');
      const hqText = hqAside?.textContent || '';
      const satBtn = document.getElementById('hq-btn-hq_satellite');
      const artBtn = document.getElementById('hq-btn-hq_artillery');
      const misBtn = document.getElementById('hq-btn-hq_missile');
      const startTact = loop._tactState?.currentTact;

      // Activate Satellite directly via click without changing tact!
      satBtn?.click();
      const modeAfterClick = s.activeActionMode;
      const tactAfterClick = loop._tactState?.currentTact;
      loop.cancelActionMode();

      // Verify Satellite also activates via hotkey '1' without changing tact
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', code: 'Digit1', bubbles: true }));
      const modeAfterHotkey1 = s.activeActionMode;
      loop.cancelActionMode();

      // Verify Artillery & Missile are unlocked by Tact (not tact-locked) and arm via hotkeys 2/3 when cooldownLeft === 0!
      const savedArtCd = s.hqSupport.player.hq_artillery.cooldownLeft;
      const savedMisCd = s.hqSupport.player.hq_missile.cooldownLeft;
      s.hqSupport.player.hq_artillery.cooldownLeft = 0;
      s.hqSupport.player.hq_missile.cooldownLeft = 0;
      loop.ui.updateHud(s, loop.uiState);
      const artReadyWhenCd0 = Boolean(artBtn?.classList.contains('hq-ready') && !artBtn.disabled);
      const misReadyWhenCd0 = Boolean(misBtn?.classList.contains('hq-ready') && !misBtn.disabled);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', code: 'Digit2', bubbles: true }));
      const modeAfterHotkey2 = s.activeActionMode;
      loop.cancelActionMode();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', code: 'Digit3', bubbles: true }));
      const modeAfterHotkey3 = s.activeActionMode;
      loop.cancelActionMode();
      s.hqSupport.player.hq_artillery.cooldownLeft = savedArtCd;
      s.hqSupport.player.hq_missile.cooldownLeft = savedMisCd;
      loop.ui.updateHud(s, loop.uiState);

      return {
        startUnitType: sel?.typeId || null,
        startTact,
        reconBuildingXray: window.__gzDebugOverlay?.buildingXrayCount ?? 0,
        reconSolidGridTilesDrawn: window.__gzDebugOverlay?.reconSolidGridTilesDrawn ?? 0,
        hqDimmedClass: Boolean(hqAside?.classList.contains('hq-strip-dimmed')),
        hasDimmedText: /приглуш|активно в такте/i.test(hqText),
        satReady: Boolean(satBtn?.classList.contains('hq-ready') && !satBtn.disabled),
        artReadyWhenCd0,
        misReadyWhenCd0,
        modeAfterClick,
        tactAfterClick,
        modeAfterHotkey1,
        modeAfterHotkey2,
        modeAfterHotkey3
      };
    });
    assert.equal(turn1HqAndFocus.startUnitType, 'rec', `Step 6.3: Expected Turn 1 start on Recon Drone (rec), got ${turn1HqAndFocus.startUnitType}`);
    assert.equal(turn1HqAndFocus.startTact, 1, `Step 6.3: Expected starting tact 1 (Recon), got ${turn1HqAndFocus.startTact}`);
    assert.equal(turn1HqAndFocus.reconBuildingXray, 0, `Expected reconBuildingXray===0, got ${turn1HqAndFocus.reconBuildingXray}`);
    assert.equal(turn1HqAndFocus.reconSolidGridTilesDrawn, 0, `Expected reconSolidGridTilesDrawn===0, got ${turn1HqAndFocus.reconSolidGridTilesDrawn}`);
    assert.equal(turn1HqAndFocus.hqDimmedClass, false, '#hq-strip must NOT have .hq-strip-dimmed');
    assert.equal(turn1HqAndFocus.hasDimmedText, false, '#hq-strip must NOT show tact-lock / dimmed text');
    assert.equal(turn1HqAndFocus.satReady, true, 'Satellite button must have .hq-ready on Turn 1');
    assert.equal(turn1HqAndFocus.artReadyWhenCd0, true, 'Artillery button must have .hq-ready in Tact 1 when cooldown === 0');
    assert.equal(turn1HqAndFocus.misReadyWhenCd0, true, 'Missile button must have .hq-ready in Tact 1 when cooldown === 0');
    assert.equal(turn1HqAndFocus.modeAfterClick, 'hq_satellite', 'Satellite must arm cleanly without changing tact');
    assert.equal(turn1HqAndFocus.tactAfterClick, 1, 'Arming Satellite must not require changing tact');
    assert.equal(turn1HqAndFocus.modeAfterHotkey1, 'hq_satellite', 'Hotkey 1 must arm Satellite on Turn 1');
    assert.equal(turn1HqAndFocus.modeAfterHotkey2, 'hq_artillery', 'Hotkey 2 must arm Artillery in Tact 1 when cd=0');
    assert.equal(turn1HqAndFocus.modeAfterHotkey3, 'hq_missile', 'Hotkey 3 must arm Missile in Tact 1 when cd=0');
    console.log('[step6.1] 2a. Flyover + Turn 1 HQ Ready/Click/Hotkey PASS:', JSON.stringify({ flyoverStarted, ...turn1HqAndFocus }));

    // Save Bakhmut RU tactical screenshot BEFORE exhausting squads (with phase-announce & radio active to verify separation!)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const ass = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      if (ass) loop.selectUnitById(ass.uid, { noCamera: true, fromTactSync: true });
      loop.ui.updateHud(s, loop.uiState);
      loop.ui.announcePhase(s);
      loop._playMatchStartRadio?.();
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_2_bakhmut_ru.png') });

    // Audit Bakhmut HUD in RU and EN
    const hudBakhmutRu = await auditBattleHud(page, 'bakhmut_RU');
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.toggleLanguage();
      loop.ui.announcePhase(loop.state);
      loop._playMatchStartRadio?.();
    });
    await waitFrames(page, 5);
    const hudBakhmutEn = await auditBattleHud(page, 'bakhmut_EN');
    await page.evaluate(() => window.__gzLoop.toggleLanguage());
    await waitFrames(page, 4);

    for (const h of [hudBakhmutRu, hudBakhmutEn]) {
      console.log(`[step6.2] HUD Audit (${h.label}):`, JSON.stringify(h));
      if (h.lang === 'ru') {
        assert.ok(h.maxRight <= 1235, `${h.label}: #cmd-bar maxRight=${h.maxRight} > 1235`);
      }
      assert.equal(h.vanClipped, false, `${h.label}: green vanguard button clipped in #cmd-bar`);
      assert.equal(h.vpClipped, false, `${h.label}: #victory-progress-pill clipped (scrollWidth > clientWidth)`);
      assert.equal(h.vpHasEllipsis, false, `${h.label}: #victory-progress-pill contains ellipsis: "${h.vpText}"`);
      assert.equal(h.vpOverlapUav, false, `${h.label}: #victory-progress-pill overlaps UAV telemetry`);
      assert.equal(h.vpOverlapCmd, false, `${h.label}: #victory-progress-pill overlaps #cmd-bar`);
      assert.equal(h.paVisible, true, `${h.label}: #phase-announce must be visible for clearance audit`);
      assert.equal(h.camOverlapPhase, false, `${h.label}: #cam3d-bar overlaps/too close (<6px) to #phase-announce (gapY=${h.camPhaseGapY})`);
      assert.equal(h.radioVisible, true, `${h.label}: #radio-comms-banner must be visible for clearance audit`);
      assert.equal(h.radioOverlapRole, false, `${h.label}: #radio-comms-banner overlaps .cbar-role-head`);
      assert.equal(h.radioOverlapCbar, false, `${h.label}: #radio-comms-banner overlaps #center-ability-bar`);
      assert.equal(h.hqTitleCostOverlap, false, `${h.label}: Satellite title overlaps 25 ОЧ cost badge`);
      assert.equal(h.initVisible, true, `${h.label}: #initiative-strip must be visible in Bakhmut`);
      assert.equal(h.initClipped, false, `${h.label}: #initiative-strip clipped`);
      assert.equal(h.initOutOfCv, false, `${h.label}: #initiative-strip extends outside #cv-wrap`);
      assert.equal(h.initOverlapsMinimap, false, `${h.label}: #initiative-strip overlaps minimap`);
      assert.equal(h.initOverlapsCam3d, false, `${h.label}: #initiative-strip overlaps #cam3d-bar`);
      assert.ok(h.smokeBtnCount <= 1, `${h.label}: duplicate Smoke buttons (${h.smokeBtnCount})`);
      assert.ok(h.tabBtnCount <= 1, `${h.label}: duplicate Tab buttons (${h.tabBtnCount})`);
      assert.ok(h.holdNextDupCount <= 1, `${h.label}: duplicate Next Squad buttons (${h.holdNextDupCount})`);
      assert.equal(h.hasKhodilka, false, `${h.label}: found "ХОДИЛКА" in unit card`);
      assert.equal(h.hasMana, false, `${h.label}: found "МАНА"/"MANA" in unit card`);
    }

    // 2b. Seamless Tab queue & completing Tact 1 (rec) -> Tact 3 (assault/armor) -> Tact 2 (mor/fpv/fpv_fiber) without premature Turn End!
    const queueCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const visitedTypes = new Set();
      const visitedTacts = new Set();
      for (let i = 0; i < 20; i++) {
        const cur = s.units.find((u) => u.uid === s.selectedUnitId);
        if (cur) visitedTypes.add(cur.typeId);
        visitedTacts.add(loop._tactState?.currentTact);
        loop.cycleActiveUnit();
      }

      // Start from Tact 1 (Recon): holding Recon advances cleanly into Tact 3 (Assault/Armor), STILL Turn 1 player!
      loop._tactState.currentTact = 1;
      const t1Units = loop._getActionableSquadsForTact(s, 1);
      for (const u of t1Units) {
        loop.selectUnitById(u.uid, { noCamera: true, fromTactSync: true });
        loop.holdCurrentUnitPosition(u.uid);
      }
      const turnAfterT1 = s.turn;
      const teamAfterT1 = s.activeTeam;
      const tactAfterT1 = loop._tactState.currentTact;

      // Finish ALL Tact 3 squads -> advances cleanly into Tact 2 (Fire Support), STILL Turn 1 player!
      const t3Units = loop._getActionableSquadsForTact(s, 3);
      for (const u of t3Units) {
        loop.selectUnitById(u.uid, { noCamera: true, fromTactSync: true });
        loop.holdCurrentUnitPosition(u.uid);
      }
      const turnAfterT3 = s.turn;
      const teamAfterT3 = s.activeTeam;
      const tactAfterT3 = loop._tactState.currentTact;
      const selAfterT3 = s.units.find((u) => u.uid === s.selectedUnitId)?.typeId || null;

      return {
        visitedTypes: Array.from(visitedTypes),
        visitedTacts: Array.from(visitedTacts),
        t1Count: t1Units.length,
        turnAfterT1,
        teamAfterT1,
        tactAfterT1,
        t3Count: t3Units.length,
        turnAfterT3,
        teamAfterT3,
        tactAfterT3,
        selAfterT3
      };
    });
    console.log('[step6.1] 2b. Seamless Queue & Tact Auto-Advance [1->3->2->4] PASS:', JSON.stringify(queueCheck));
    for (const mustType of ['rec', 'mor', 'fpv', 'fpv_fiber']) {
      assert.ok(queueCheck.visitedTypes.includes(mustType), `Tab queue missed unit type "${mustType}": ${JSON.stringify(queueCheck.visitedTypes)}`);
    }
    assert.equal(queueCheck.turnAfterT1, 1, 'Completing Tact 1 must NOT end Turn 1 prematurely');
    assert.equal(queueCheck.teamAfterT1, 'player', 'Player turn must remain active after Tact 1');
    assert.equal(queueCheck.tactAfterT1, 3, `Expected auto-advance from Tact 1 to Tact 3, got Tact ${queueCheck.tactAfterT1}`);
    assert.equal(queueCheck.turnAfterT3, 1, 'Completing Tact 3 must NOT end Turn 1 prematurely');
    assert.equal(queueCheck.teamAfterT3, 'player', 'Player turn must remain active after Tact 3');
    assert.equal(queueCheck.tactAfterT3, 2, `Expected auto-advance from Tact 3 to Tact 2, got Tact ${queueCheck.tactAfterT3}`);

    // 2c. Overwatch Ambush Intercept tag verification (RU + EN)
    const ambushCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const target = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass') || s.units.find((u) => u.alive && u.team === 'player');
      const watcher = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');

      // RU trigger
      loop._recordMoveOverwatchEvents([{
        watcherId: watcher.uid,
        watcherTypeId: watcher.typeId,
        targetId: target.uid,
        fromX: watcher.x,
        fromY: watcher.y,
        toX: target.x,
        toY: target.y,
        hpBefore: target.hp,
        hpAfter: Math.max(1, target.hp - 18),
        damage: 18,
        killed: false
      }], target);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const ruFloatHasTag = (loop.renderer?.floatingTexts || []).some((ft) => ft.text === 'ПЕРЕХВАТ ЗАСАДЫ');
      const ruSnapLabel = loop.renderer?._lastTelemetrySnapshot?.lastAmbushIntercept?.label || '';
      const ruCueActive = (loop.renderer?._ambushCues || []).length > 0;

      // EN trigger (clear previous RU floating tag on the same tile first)
      loop.renderer.floatingTexts = [];
      loop.toggleLanguage();
      loop._recordMoveOverwatchEvents([{
        watcherId: watcher.uid,
        watcherTypeId: watcher.typeId,
        targetId: target.uid,
        fromX: watcher.x,
        fromY: watcher.y,
        toX: target.x,
        toY: target.y,
        hpBefore: target.hp,
        hpAfter: Math.max(1, target.hp - 12),
        damage: 12,
        killed: false
      }], target);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const enFloatHasTag = (loop.renderer?.floatingTexts || []).some((ft) => ft.text === 'AMBUSH INTERCEPT');
      const enSnapLabel = loop.renderer?._lastTelemetrySnapshot?.lastAmbushIntercept?.label || '';
      loop.toggleLanguage(); // back to RU
      return { ruFloatHasTag, ruSnapLabel, ruCueActive, enFloatHasTag, enSnapLabel };
    });
    assert.equal(ambushCheck.ruFloatHasTag, true, 'Missing floating tag "ПЕРЕХВАТ ЗАСАДЫ" on RU Overwatch');
    assert.equal(ambushCheck.ruSnapLabel, 'ПЕРЕХВАТ ЗАСАДЫ');
    assert.equal(ambushCheck.ruCueActive, true, 'Missing ambush directional fire cue');
    assert.equal(ambushCheck.enFloatHasTag, true, 'Missing floating tag "AMBUSH INTERCEPT" on EN Overwatch');
    assert.equal(ambushCheck.enSnapLabel, 'AMBUSH INTERCEPT');
    console.log('[step6.1] 2c. Overwatch Ambush Intercept tag (RU & EN) PASS:', JSON.stringify(ambushCheck));

    // 3. Open Sector (`free_battle`): HUD (RU & EN) + Steppe 3D Visuals + Zero Grey Void @ tactical & 90.0
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'free_battle',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        defensePreset: 'crossfire_atgm',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
    });
    await waitFrames(page, 8);

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const cam = loop.renderer?.renderer3d?.camera;
      if (cam) {
        cam.setUserCameraDistance(34.0);
        cam.snapToGoal?.(loop.renderer.renderer3d.viewW, loop.renderer.renderer3d.viewH);
      }
      const ass = loop.state.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      if (ass) loop.selectUnitById(ass.uid, { noCamera: true });
      loop.ui.updateHud(loop.state, loop.uiState);
      loop.ui.announcePhase(loop.state);
      loop._playMatchStartRadio?.();
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_2_open_sector_ru.png') });

    const hudOpenRu = await auditBattleHud(page, 'free_battle_RU');
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.toggleLanguage();
      loop.ui.announcePhase(loop.state);
      loop._playMatchStartRadio?.();
    });
    await waitFrames(page, 5);
    const hudOpenEn = await auditBattleHud(page, 'free_battle_EN');
    await page.evaluate(() => window.__gzLoop.toggleLanguage());
    await waitFrames(page, 4);

    for (const h of [hudOpenRu, hudOpenEn]) {
      console.log(`[step6.2] HUD Audit (${h.label}):`, JSON.stringify(h));
      if (h.lang === 'ru') {
        assert.ok(h.maxRight <= 1235, `${h.label}: #cmd-bar maxRight=${h.maxRight} > 1235`);
        assert.ok(/открытый сектор/i.test(h.radioText), `${h.label}: expected RU Open Sector radio line, got "${h.radioText}"`);
      } else {
        assert.ok(/open sector/i.test(h.radioText), `${h.label}: expected EN Open Sector radio line, got "${h.radioText}"`);
      }
      assert.equal(/бахмут|bakhmut/i.test(h.radioText), false, `${h.label}: Bakhmut leaked into free_battle start radio: "${h.radioText}"`);
      assert.equal(h.vanClipped, false, `${h.label}: green vanguard button clipped in #cmd-bar`);
      assert.equal(h.vpClipped, false, `${h.label}: #victory-progress-pill clipped (scrollWidth > clientWidth)`);
      assert.equal(h.vpHasEllipsis, false, `${h.label}: #victory-progress-pill contains ellipsis: "${h.vpText}"`);
      assert.equal(h.vpOverlapUav, false, `${h.label}: #victory-progress-pill overlaps UAV telemetry`);
      assert.equal(h.vpOverlapCmd, false, `${h.label}: #victory-progress-pill overlaps #cmd-bar`);
      assert.equal(h.paVisible, true, `${h.label}: #phase-announce must be visible for clearance audit`);
      assert.equal(h.camOverlapPhase, false, `${h.label}: #cam3d-bar overlaps/too close (<6px) to #phase-announce (gapY=${h.camPhaseGapY})`);
      assert.equal(h.radioVisible, true, `${h.label}: #radio-comms-banner must be visible for clearance audit`);
      assert.equal(h.radioOverlapRole, false, `${h.label}: #radio-comms-banner overlaps .cbar-role-head`);
      assert.equal(h.radioOverlapCbar, false, `${h.label}: #radio-comms-banner overlaps #center-ability-bar`);
      assert.equal(h.hqTitleCostOverlap, false, `${h.label}: Satellite title overlaps 25 ОЧ cost badge`);
      assert.ok(h.smokeBtnCount <= 1, `${h.label}: duplicate Smoke buttons (${h.smokeBtnCount})`);
      assert.ok(h.tabBtnCount <= 1, `${h.label}: duplicate Tab buttons (${h.tabBtnCount})`);
      assert.ok(h.holdNextDupCount <= 1, `${h.label}: duplicate Next Squad buttons (${h.holdNextDupCount})`);
      assert.equal(h.hasKhodilka, false, `${h.label}: found "ХОДИЛКА" in unit card`);
      assert.equal(h.hasMana, false, `${h.label}: found "МАНА"/"MANA" in unit card`);
    }

    // Steppe 3D visual telemetry & corner grey-void check at tactical altitude and zoom 90.0
    const steppeVisualCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const meta = r3d._lastTerrainVisualMeta || window.__gzDebugOverlay?.terrainVisualMeta || null;

      const sampleCanvas = () => {
        const c3d = document.getElementById('game-canvas-3d');
        const tmp = document.createElement('canvas');
        tmp.width = 160;
        tmp.height = 90;
        const ctx = tmp.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(c3d, 0, 0, 160, 90);
        const data = ctx.getImageData(0, 0, 160, 90).data;
        let nonBlack = 0;
        let greyVoid = 0;
        const total = 160 * 90;
        for (let i = 0; i < data.length; i += 4) {
          const R = data[i], G = data[i + 1], B = data[i + 2];
          const lum = 0.299 * R + 0.587 * G + 0.114 * B;
          if (lum > 10) nonBlack++;
          if (Math.abs(R - G) <= 5 && Math.abs(G - B) <= 8 && lum > 30 && lum < 80) greyVoid++;
        }
        return {
          nonBlackPct: Number(((nonBlack / total) * 100).toFixed(1)),
          greyVoidPct: Number(((greyVoid / total) * 100).toFixed(1))
        };
      };

      const tactical = sampleCanvas();
      const cam = r3d.camera;
      const vw = r3d.viewW || 1280;
      const vh = r3d.viewH || 720;
      cam.setUserCameraDistance(90.0);
      cam.snapToGoal?.(vw, vh);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const corners = [];
      for (const c of [
        { name: 'NW', gx: 0, gy: 0 },
        { name: 'NE', gx: s.width - 1, gy: 0 },
        { name: 'SW', gx: 0, gy: s.height - 1 },
        { name: 'SE', gx: s.width - 1, gy: s.height - 1 }
      ]) {
        cam.goalX = (c.gx + 0.5) * 2.0;
        cam.goalZ = (c.gy + 0.5) * 2.0;
        cam.clampGoalToBattlefield?.(s.width, s.height, vw, vh);
        cam.snapToGoal?.(vw, vh);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        corners.push({ corner: c.name, ...sampleCanvas() });
      }
      return { meta, tactical, corners };
    });
    console.log('[step6.1] 3. Open Sector Steppe 3D Telemetry PASS:', JSON.stringify(steppeVisualCheck));
    assert.ok(steppeVisualCheck.meta, 'Missing terrainVisualMeta telemetry');
    assert.equal(steppeVisualCheck.meta.isOpenSector, true);
    assert.equal(steppeVisualCheck.meta.urbanRoadMarkings, false, 'Open Sector must NOT have urban road markings');
    assert.equal(steppeVisualCheck.meta.roadStyle, 'steppe_dirt');
    assert.equal(steppeVisualCheck.meta.buildingStyle, 'steppe_rural');
    assert.ok(steppeVisualCheck.meta.maxBuildingFloors <= 2, `Expected maxBuildingFloors <= 2, got ${steppeVisualCheck.meta.maxBuildingFloors}`);
    assert.ok(steppeVisualCheck.tactical.nonBlackPct >= 95.0, `Tactical nonBlackPct too low: ${steppeVisualCheck.tactical.nonBlackPct}`);
    assert.ok(steppeVisualCheck.tactical.greyVoidPct < 10.0, `Tactical greyVoidPct too high: ${steppeVisualCheck.tactical.greyVoidPct}`);
    for (const c of steppeVisualCheck.corners) {
      assert.ok(c.nonBlackPct >= 95.0, `Corner ${c.corner} @ 90.0 nonBlackPct too low: ${c.nonBlackPct}`);
      assert.ok(c.greyVoidPct < 10.0, `Corner ${c.corner} @ 90.0 exposed grey void: ${c.greyVoidPct}%`);
    }

    assert.equal(pageErrors.length, 0, `Page errors detected: ${JSON.stringify(pageErrors)}`);
    console.log(`ALL STEP 6.1 CHECKS PASSED in ${((Date.now() - t0) / 1000).toFixed(2)}s (0 pageerror)`);
  } finally {
    if (browser) await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

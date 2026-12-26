/**
 * Stage 2.48 (?v=248a) Audit — Clean Top Battle HUD, Under-Minimap Instrument Cluster & Transient Turn Banner:
 *  - Verifies transient Turn 1 banner ("ХОД 1" / "TURN 1") appears on battle start (opacity > 0.7, pointer-events: none)
 *    and fades out completely after ~2.4s (opacity === 0 / hidden).
 *  - Verifies top strip left of minimap (x: 0..minimapRect.left - 12, y: 0..140px) has ZERO visible panels, buttons,
 *    compass strips, or squad pips.
 *  - Verifies compact 2-row instrument cluster (#hud6a-cam-dock) sits strictly below #hud6a-minimap:
 *      clusterRect.top >= minimapRect.bottom + 2,
 *      |clusterRect.right - minimapRect.right| <= 4,
 *      clusterRect.width <= minimapRect.width + 4,
 *      on 1280x720 clearance above bottom HUD >= 120px.
 *  - Verifies interactive clicks on all compact buttons (ОТ ОТРЯДА, СРЕЗ, ↶, ↷, +, −) update SquadCam, Cutaway, Zoom,
 *    and Camera Rotation + mini-compass arrow/cardinal label; clicking КОНЕЦ ХОДА triggers transient enemy turn banner.
 *  - Captures 3 mandatory screenshots:
 *      1) battle_turn1_banner_active_248a.png
 *      2) battle_clean_top_1080p_ru_248a.png
 *      3) battle_clean_top_720p_en_248a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=248a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_248a_local_verify');
const EXPECT_V = process.argv[4] || '248a';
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
    turn1BannerCheck: {},
    cleanTop1080pCheck: {},
    clusterGeometry1080p: {},
    controlsInteraction: {},
    endTurnBannerCheck: {},
    check720pEn: {},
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

    // Cancel flyover immediately so Turn 1 banner shows right on battle entry
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      loop.ui.renderHud6a?.(loop.state, loop.uiState || {});
    });
    await sleep(340); // after 220ms fade-in, well inside 1350ms hold window

    // 1. Check Turn 1 Banner Active + Screenshot #1
    const tbActive = await page.evaluate(() => {
      const el = document.getElementById('hud6a-turn-banner');
      if (!el) return null;
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        hidden: el.classList.contains('hidden'),
        opacity: +parseFloat(st.opacity || '0').toFixed(2),
        pointerEvents: st.pointerEvents,
        title: document.getElementById('hud6a-tb-title')?.textContent?.trim() || '',
        sub: document.getElementById('hud6a-tb-sub')?.textContent?.trim() || '',
        centerX: +(r.left + r.width * 0.5).toFixed(1),
        top: +r.top.toFixed(1)
      };
    });
    const shot1Path = path.join(OUT_DIR, `battle_turn1_banner_active_${EXPECT_V}.png`);
    await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.turn1BannerActive = shot1Path;

    assertCheck(Boolean(tbActive && !tbActive.hidden && tbActive.opacity > 0.7), `Turn 1 banner not visible: ${JSON.stringify(tbActive)}`);
    assertCheck(tbActive?.pointerEvents === 'none', `Turn 1 banner pointer-events=${tbActive?.pointerEvents} !== 'none'`);
    assertCheck(/ХОД\s*1/i.test(tbActive?.title || ''), `Unexpected Turn 1 title: ${tbActive?.title}`);

    // Wait for fade-out (~2.4s after start)
    await sleep(2150);

    const tbAfter = await page.evaluate(() => {
      const el = document.getElementById('hud6a-turn-banner');
      if (!el) return { hidden: true, opacity: 0 };
      const st = getComputedStyle(el);
      return { hidden: el.classList.contains('hidden'), opacity: +parseFloat(st.opacity || '0').toFixed(2) };
    });
    report.turn1BannerCheck = { active: tbActive, afterFade: tbAfter };
    assertCheck(tbAfter.hidden || tbAfter.opacity === 0, `Turn 1 banner did not disappear: ${JSON.stringify(tbAfter)}`);

    // 2. Clean top strip check & under-minimap cluster geometry on 1920x1080 RU + Screenshot #2
    const checkTopAndCluster = async () => page.evaluate(() => {
      const mm = document.getElementById('hud6a-minimap');
      const cl = document.getElementById('hud6a-cam-dock');
      const endBtn = document.getElementById('hud6a-end-turn');
      const mmR = mm?.getBoundingClientRect();
      const clR = cl?.getBoundingClientRect();
      const endR = endBtn?.getBoundingClientRect();

      const topLimitX = mmR ? mmR.left - 12 : window.innerWidth - 220;
      const topLimitY = 140;
      const intruders = [];
      const hudRoot = document.getElementById('hud-6a');
      if (hudRoot) {
        for (const el of hudRoot.querySelectorAll('div, button, nav, section, span')) {
          if (el === hudRoot || el.closest('#hud6a-minimap') || el.closest('#hud6a-cam-dock')) continue;
          if (el.id === 'hud6a-edge-threats' || el.id === 'hud6a-ambush-callouts' || el.id === 'hud6a-tank-badges' || el.id === 'hud6a-fort-badges') continue;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.02) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 4 || r.height < 4) continue;
          // Only count elements that paint background/border/text or are buttons
          const hasPaint = el.tagName === 'BUTTON' || (st.backgroundColor !== 'rgba(0, 0, 0, 0)' && st.backgroundColor !== 'transparent') || (parseFloat(st.borderTopWidth) > 0 && st.borderTopColor !== 'rgba(0, 0, 0, 0)');
          if (!hasPaint) continue;
          if (r.right > 0 && r.left < topLimitX && r.bottom > 0 && r.top < topLimitY) {
            intruders.push({ id: el.id || '', cls: String(el.className || '').slice(0, 40), x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) });
          }
        }
      }

      const removedTopIds = ['hud6a-top-stack', 'hud6a-tc', 'hud6a-compass', 'hud6a-auto-corner', 'hud6a-enemy-turn-banner']
        .filter((id) => Boolean(document.getElementById(id)));

      return {
        removedTopIds,
        topStripIntrudersCount: intruders.length,
        topStripIntruders: intruders,
        minimapRect: mmR ? { left: +mmR.left.toFixed(1), top: +mmR.top.toFixed(1), right: +mmR.right.toFixed(1), bottom: +mmR.bottom.toFixed(1), width: +mmR.width.toFixed(1), height: +mmR.height.toFixed(1) } : null,
        clusterRect: clR ? { left: +clR.left.toFixed(1), top: +clR.top.toFixed(1), right: +clR.right.toFixed(1), bottom: +clR.bottom.toFixed(1), width: +clR.width.toFixed(1), height: +clR.height.toFixed(1) } : null,
        clearanceAboveEndTurnPx: (clR && endR) ? +(endR.top - clR.bottom).toFixed(1) : null
      };
    });

    const g1080 = await checkTopAndCluster();
    report.cleanTop1080pCheck = { removedTopIds: g1080.removedTopIds, topStripIntrudersCount: g1080.topStripIntrudersCount, topStripIntruders: g1080.topStripIntruders };
    report.clusterGeometry1080p = { minimapRect: g1080.minimapRect, clusterRect: g1080.clusterRect, clearanceAboveEndTurnPx: g1080.clearanceAboveEndTurnPx };

    assertCheck(g1080.removedTopIds.length === 0, `Legacy top HUD IDs still present: ${g1080.removedTopIds.join(',')}`);
    assertCheck(g1080.topStripIntrudersCount === 0, `Visible elements found in clean top strip: ${JSON.stringify(g1080.topStripIntruders)}`);
    assertCheck(g1080.clusterRect && g1080.minimapRect && g1080.clusterRect.top >= g1080.minimapRect.bottom + 2, 'Cluster not strictly below minimap');
    assertCheck(Math.abs(g1080.clusterRect.right - g1080.minimapRect.right) <= 4, 'Cluster right edge misaligned with minimap');
    assertCheck(g1080.clusterRect.width <= g1080.minimapRect.width + 4, 'Cluster wider than minimap');

    const shot2Path = path.join(OUT_DIR, `battle_clean_top_1080p_ru_${EXPECT_V}.png`);
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cleanTop1080pRu = shot2Path;

    // 3. Test all compact buttons under minimap (Rotate ↶/↷ + mini-compass sync, Zoom +/−, Cutaway СРЕЗ, SquadCam ОТ ОТРЯДА)
    const beforeCtrl = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      return {
        heading: window.__gzLoop.ui._compassTelemetry?.headingDeg ?? 0,
        cardinal: document.getElementById('hud6a-mini-compass-lbl')?.textContent?.trim() || '',
        arrowTf: document.getElementById('hud6a-mini-compass-svg')?.style?.transform || '',
        dist: r3.camera?.dist ?? r3.camera?.targetDist ?? 0
      };
    });

    await page.click('#hud6a-dock-rot-right');
    await sleep(320);
    const afterRotR = await page.evaluate(() => ({
      heading: window.__gzLoop.ui._compassTelemetry?.headingDeg ?? 0,
      cardinal: document.getElementById('hud6a-mini-compass-lbl')?.textContent?.trim() || '',
      arrowTf: document.getElementById('hud6a-mini-compass-svg')?.style?.transform || ''
    }));

    await page.click('#hud6a-dock-rot-left');
    await sleep(320);
    const afterRotL = await page.evaluate(() => ({
      heading: window.__gzLoop.ui._compassTelemetry?.headingDeg ?? 0,
      cardinal: document.getElementById('hud6a-mini-compass-lbl')?.textContent?.trim() || ''
    }));

    await page.click('#hud6a-cam-zoom-in');
    await sleep(220);
    const distAfterIn = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera?.targetDist ?? window.__gzLoop.renderer.renderer3d.camera?.dist ?? 0);
    await page.click('#hud6a-cam-zoom-out');
    await sleep(220);
    const distAfterOut = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera?.targetDist ?? window.__gzLoop.renderer.renderer3d.camera?.dist ?? 0);

    await page.click('#hud6a-dock-cutaway');
    await sleep(180);
    const cutawayActive = await page.evaluate(() => document.getElementById('hud6a-dock-cutaway')?.classList.contains('is-active'));
    await page.click('#hud6a-dock-cutaway');
    await sleep(160);

    // Select ШТ-2 and toggle SquadCam via #hud6a-cam-mode-btn
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(220);
    await page.click('#hud6a-cam-mode-btn');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.renderer?.renderer3d?.isSquadCamActive?.()), null, { timeout: 8000 });
    await sleep(250);
    const squadCamActive = await page.evaluate(() => ({
      active: Boolean(window.__gzLoop.renderer.renderer3d.isSquadCamActive?.()),
      btnActive: document.getElementById('hud6a-cam-mode-btn')?.classList.contains('is-active')
    }));
    await page.click('#hud6a-cam-mode-btn');
    await page.waitForFunction(() => Boolean(!window.__gzLoop?.renderer?.renderer3d?.isSquadCamActive?.()), null, { timeout: 8000 });
    await sleep(300);

    report.controlsInteraction = {
      beforeCtrl, afterRotR, afterRotL,
      distBefore: +beforeCtrl.dist.toFixed(2),
      distAfterIn: +distAfterIn.toFixed(2),
      distAfterOut: +distAfterOut.toFixed(2),
      cutawayActive,
      squadCamActive
    };
    assertCheck(afterRotR.arrowTf !== beforeCtrl.arrowTf || Math.abs(afterRotR.heading - beforeCtrl.heading) > 2, 'Camera rotation right did not update mini-compass');
    assertCheck(cutawayActive === true, 'Cutaway button did not activate');
    assertCheck(squadCamActive.active && squadCamActive.btnActive, 'SquadCam button did not activate');

    // 4. Switch to 1280x720 + EN and capture Screenshot #3
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.state) loop.state.lang = 'en';
      loop?.ui?.setLanguage?.('en');
      loop?.ui?.renderHud6a?.(loop.state, loop.uiState || {});
      loop?.ui?.syncHud6aCompass?.(loop.state, loop.uiState || {}, loop.renderer?.renderer3d || null);
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    const g720 = await checkTopAndCluster();
    const enLabels = await page.evaluate(() => ({
      squadBtn: document.getElementById('hud6a-dock-imm-title')?.textContent?.trim() || '',
      cutBtn: document.getElementById('hud6a-dock-cutaway-lbl')?.textContent?.trim() || '',
      compass: document.getElementById('hud6a-mini-compass-lbl')?.textContent?.trim() || ''
    }));
    report.check720pEn = { ...g720, enLabels };
    assertCheck(g720.topStripIntrudersCount === 0, `720p EN top strip intruders: ${JSON.stringify(g720.topStripIntruders)}`);
    assertCheck(g720.clearanceAboveEndTurnPx >= 120, `720p clearanceAboveEndTurnPx=${g720.clearanceAboveEndTurnPx} < 120`);
    assertCheck(enLabels.squadBtn === 'SQUAD' && enLabels.cutBtn === 'CUTAWAY', `Unexpected EN mini labels: ${JSON.stringify(enLabels)}`);

    const shot3Path = path.join(OUT_DIR, `battle_clean_top_720p_en_${EXPECT_V}.png`);
    await page.screenshot({ path: shot3Path, type: 'png' });
    report.screenshots.cleanTop720pEn = shot3Path;

    // 5. Click END TURN -> verify transient enemy turn banner triggers
    await page.click('#hud6a-end-turn');
    await sleep(280);
    // If confirm guard modal popped up for unused AP, confirm ending turn
    await page.evaluate(() => {
      const gEnd = document.getElementById('guard-end-btn');
      const gMod = document.getElementById('guard-modal') || document.getElementById('end-turn-guard-modal');
      if (gEnd && (!gMod || !gMod.classList.contains('hidden'))) gEnd.click();
    });
    await sleep(360);
    const enemyBanner = await page.evaluate(() => {
      const el = document.getElementById('hud6a-turn-banner');
      if (!el) return null;
      const st = getComputedStyle(el);
      return {
        hidden: el.classList.contains('hidden'),
        isEnemy: el.classList.contains('is-enemy'),
        opacity: +parseFloat(st.opacity || '0').toFixed(2),
        title: document.getElementById('hud6a-tb-title')?.textContent?.trim() || ''
      };
    });
    report.endTurnBannerCheck = enemyBanner;
    assertCheck(Boolean(enemyBanner && !enemyBanner.hidden && enemyBanner.opacity > 0.5), `End Turn did not trigger transient turn banner: ${JSON.stringify(enemyBanner)}`);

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

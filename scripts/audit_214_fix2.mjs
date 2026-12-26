import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = 'C:/Project/seraya-zona/tmp_214_fix2_verify';
fs.mkdirSync(OUT_DIR, { recursive: true });

function waitFrames(page, n = 10) {
  return page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

function rectsOverlap(a, b, tol = 1.0) {
  if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  return (
    a.left < b.right - tol &&
    a.right > b.left + tol &&
    a.top < b.bottom - tol &&
    a.bottom > b.top + tol
  );
}

async function measureViewport(page) {
  return page.evaluate(() => {
    const rOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: +r.left.toFixed(1),
        top: +r.top.toFixed(1),
        right: +r.right.toFixed(1),
        bottom: +r.bottom.toFixed(1),
        width: +r.width.toFixed(1),
        height: +r.height.toFixed(1),
      };
    };

    const unitCardEl = document.getElementById('hud6a-unit-card');
    const ordersGroupEl = document.getElementById('hud6a-orders-group');
    const hqGroupEl = document.getElementById('hud6a-hq');
    const squadStripEl = document.getElementById('hud6a-squad-strip');
    const endTurnEl = document.getElementById('hud6a-end-turn');

    const blocks = {
      unitCard: rOf(unitCardEl),
      ordersGroup: rOf(ordersGroupEl),
      hqGroup: rOf(hqGroupEl),
      squadStrip: rOf(squadStripEl),
      endTurn: rOf(endTurnEl),
    };

    const orderBtns = [...document.querySelectorAll('#hud6a-orders-group .hud6a-sq-action')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => {
        const lblEl = b.querySelector('.hud6a-tile-lbl');
        const lr = rOf(lblEl);
        const br = rOf(b);
        return {
          id: b.id,
          lbl: lblEl?.textContent?.trim() || '',
          rect: br,
          lblClipped: Boolean(lblEl && (lblEl.scrollWidth > lblEl.clientWidth + 1 || (lr && br && (lr.left < br.left - 0.5 || lr.right > br.right + 0.5)))),
        };
      });

    const hqBtns = [...document.querySelectorAll('#hud6a-hq .hud6a-sq-action')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => {
        const lblEl = b.querySelector('.hud6a-tile-lbl');
        const lr = rOf(lblEl);
        const br = rOf(b);
        return {
          id: b.id,
          lbl: lblEl?.textContent?.trim() || '',
          rect: br,
          lblClipped: Boolean(lblEl && (lblEl.scrollWidth > lblEl.clientWidth + 1 || (lr && br && (lr.left < br.left - 0.5 || lr.right > br.right + 0.5)))),
        };
      });

    const stripRect = blocks.squadStrip;
    const rosterTiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')].map((t) => {
      const r = rOf(t);
      const fullyVisible = Boolean(
        stripRect &&
        r.left >= stripRect.left - 0.5 &&
        r.right <= stripRect.right + 0.5 &&
        r.right <= blocks.endTurn.left - 0.5 &&
        r.left >= blocks.hqGroup.right + 0.5
      );
      const partiallyClipped = !fullyVisible && Boolean(
        stripRect && r.right > stripRect.left + 0.5 && r.left < stripRect.right - 0.5
      );
      return {
        callsign: t.querySelector('.hud6a-bp-cs')?.textContent?.trim() || '',
        rect: r,
        fullyVisible,
        partiallyClipped,
      };
    });

    const statsEl = document.querySelector('#hud6a-unit-card .hud6a-uc-stats');
    const roleEl = document.querySelector('#hud6a-unit-card .hud6a-uc-role');
    const unitCardTextClipped = Boolean(
      (statsEl && statsEl.scrollWidth > statsEl.clientWidth + 1) ||
      (roleEl && roleEl.scrollWidth > roleEl.clientWidth + 1)
    );

    const actionLabelClipped = [...orderBtns, ...hqBtns].some((b) => b.lblClipped);

    // Check if End Turn text wrapped onto 2 lines
    const endTurnLblEl = endTurnEl?.querySelector?.('#hud6a-end-lbl, span') || endTurnEl;
    const endTurnWrapped = Boolean(
      endTurnLblEl && (endTurnLblEl.getClientRects().length > 1 || endTurnEl.scrollWidth > endTurnEl.clientWidth + 1)
    );

    const minGap = (arr) => {
      if (arr.length < 2) return 999;
      let m = 999;
      for (let i = 1; i < arr.length; i++) {
        const g = +(arr[i].rect.left - arr[i - 1].rect.right).toFixed(1);
        if (g < m) m = g;
      }
      return m;
    };

    const lastHq = hqBtns[hqBtns.length - 1];
    const firstCard = rosterTiles[0];
    const lastCard = rosterTiles[rosterTiles.length - 1];

    const beltTops = [
      ...orderBtns.map((b) => b.rect.top),
      ...hqBtns.map((b) => b.rect.top),
      ...rosterTiles.map((t) => t.rect.top),
      blocks.endTurn?.top,
    ].filter(Number.isFinite);
    const beltBottoms = [
      ...orderBtns.map((b) => b.rect.bottom),
      ...hqBtns.map((b) => b.rect.bottom),
      ...rosterTiles.map((t) => t.rect.bottom),
      blocks.endTurn?.bottom,
    ].filter(Number.isFinite);

    return {
      blocks,
      actionBtnSize: orderBtns[0]?.rect ? { w: orderBtns[0].rect.width, h: orderBtns[0].rect.height } : null,
      rosterCardSize: firstCard?.rect ? { w: firstCard.rect.width, h: firstCard.rect.height } : null,
      unitCardSize: blocks.unitCard ? { w: blocks.unitCard.width, h: blocks.unitCard.height } : null,
      endTurnSize: blocks.endTurn ? { w: blocks.endTurn.width, h: blocks.endTurn.height } : null,
      rosterCount: rosterTiles.length,
      rosterScrollWidth: squadStripEl ? squadStripEl.scrollWidth : 0,
      rosterClientWidth: squadStripEl ? squadStripEl.clientWidth : 0,
      fullyVisibleCardsCount: rosterTiles.filter((t) => t.fullyVisible).length,
      partiallyClippedCardsCount: rosterTiles.filter((t) => t.partiallyClipped).length,
      gapUnitCardToOrdersPx: +(orderBtns[0].rect.left - blocks.unitCard.right).toFixed(1),
      minActionIntraGapPx: Math.min(minGap(orderBtns), minGap(hqBtns)),
      gapOrdersToSupportPx: +(hqBtns[0].rect.left - orderBtns[orderBtns.length - 1].rect.right).toFixed(1),
      gapSupportToFirstCardPx: +(firstCard.rect.left - lastHq.rect.right).toFixed(1),
      minRosterIntraGapPx: minGap(rosterTiles),
      gapLastCardToEndTurnPx: +(blocks.endTurn.left - lastCard.rect.right).toFixed(1),
      beltTopSpreadPx: +(Math.max(...beltTops) - Math.min(...beltTops)).toFixed(1),
      beltBottomSpreadPx: +(Math.max(...beltBottoms) - Math.min(...beltBottoms)).toFixed(1),
      unitCardTextClipped,
      actionLabelClipped,
      endTurnWrapped,
      clippedLabels: [...orderBtns, ...hqBtns].filter((b) => b.lblClipped).map((b) => b.lbl),
    };
  });
}

function countOverlaps(blocks) {
  const names = ['unitCard', 'ordersGroup', 'hqGroup', 'squadStrip', 'endTurn'];
  const hits = [];
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      if (rectsOverlap(blocks[names[i]], blocks[names[j]], 1.0)) {
        hits.push(`${names[i]}<->${names[j]}`);
      }
    }
  }
  return hits;
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
  });

  const results = { ok: true, failed: [], metrics: {} };
  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        combatDifficulty: 'standard',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true,
      });
    });
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('#hud6a-squad-strip img.hud6a-bp-img')];
      return imgs.length >= 13 && imgs.every((im) => im.complete && im.naturalWidth >= 180);
    }, { timeout: 25000 });
    await page.evaluate(() => {
      const L = window.__gzLoop;
      const ass = L.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      if (ass) L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 14);

    // ── 1280x720 Verification ────────────────────────────────────────────────
    const g720 = await measureViewport(page);
    const overlaps720 = countOverlaps(g720.blocks);
    const all13CardsVisibleNoScroll720p =
      g720.rosterCount === 13 &&
      g720.fullyVisibleCardsCount === 13 &&
      g720.partiallyClippedCardsCount === 0 &&
      g720.rosterScrollWidth <= g720.rosterClientWidth + 1;

    const s720Full = path.join(OUT_DIR, '214_fix2_720p_overview_assault_all13_visible.png');
    await page.screenshot({ path: s720Full });
    const s720Crop = path.join(OUT_DIR, '214_fix2_720p_bottom_hud_closeup_crop.png');
    await page.screenshot({ path: s720Crop, clip: { x: 0, y: 610, width: 1280, height: 110 } });

    // ── 1920x1080 Regression Check (SAME TAB) ────────────────────────────────
    await page.setViewportSize({ width: 1920, height: 1080 });
    await waitFrames(page, 12);
    const g1080 = await measureViewport(page);
    const overlaps1080 = countOverlaps(g1080.blocks);
    const all13CardsVisibleNoScroll1080p =
      g1080.rosterCount === 13 &&
      g1080.fullyVisibleCardsCount === 13 &&
      g1080.partiallyClippedCardsCount === 0 &&
      g1080.rosterScrollWidth <= g1080.rosterClientWidth + 1;

    // 30 idle frames check on 1080p
    const idleHudDomWrites = await page.evaluate(async () => {
      const bc = document.querySelector('.hud6a-bc');
      const br = document.querySelector('.hud6a-br');
      let writes = 0;
      const mo = new MutationObserver((list) => { writes += list.length; });
      if (bc) mo.observe(bc, { childList: true, subtree: true, attributes: true, characterData: true });
      if (br) mo.observe(br, { childList: true, subtree: true, attributes: true, characterData: true });
      for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
      mo.disconnect();
      return writes;
    });

    const s1080 = path.join(OUT_DIR, '214_fix2_1080p_unchanged_regression_check.png');
    await page.screenshot({ path: s1080 });

    const check = (name, cond, detail) => {
      if (!cond) {
        results.ok = false;
        results.failed.push({ name, detail });
      }
    };

    // 720p assertions
    check('all13CardsVisibleNoScroll720p === true', all13CardsVisibleNoScroll720p, {
      count: g720.rosterCount,
      fullyVisible: g720.fullyVisibleCardsCount,
      clipped: g720.partiallyClippedCardsCount,
      sw: g720.rosterScrollWidth,
      cw: g720.rosterClientWidth,
    });
    check('gapUnitCardToOrders720Px >= 12', g720.gapUnitCardToOrdersPx >= 12, g720.gapUnitCardToOrdersPx);
    check('minActionIntraGap720Px >= 3.5', g720.minActionIntraGapPx >= 3.5, g720.minActionIntraGapPx);
    check('gapOrdersToSupport720Px >= 8', g720.gapOrdersToSupportPx >= 8, g720.gapOrdersToSupportPx);
    check('gapSupportToFirstCard720Px >= 16', g720.gapSupportToFirstCardPx >= 16, g720.gapSupportToFirstCardPx);
    check('minRosterIntraGap720Px >= 3.5', g720.minRosterIntraGapPx >= 3.5, g720.minRosterIntraGapPx);
    check('gapLastCardToEndTurn720Px >= 16', g720.gapLastCardToEndTurnPx >= 16, g720.gapLastCardToEndTurnPx);
    check('beltTopSpread720Px <= 1', g720.beltTopSpreadPx <= 1, g720.beltTopSpreadPx);
    check('beltBottomSpread720Px <= 1', g720.beltBottomSpreadPx <= 1, g720.beltBottomSpreadPx);
    check('hudOverlapCount720 === 0', overlaps720.length === 0, overlaps720);
    check('unitCardTextClipped720p === false', !g720.unitCardTextClipped, g720.unitCardTextClipped);
    check('actionLabelClipped720p === false', !g720.actionLabelClipped, g720.clippedLabels);
    check('endTurnWrapped720p === false', !g720.endTurnWrapped, g720.endTurnWrapped);

    // 1080p regression lock
    check('1080p actionBtn 52x68', g1080.actionBtnSize?.w === 52 && g1080.actionBtnSize?.h === 68, g1080.actionBtnSize);
    check('1080p rosterCard >=56x68 (flex-fitted 63.8x68)', g1080.rosterCardSize?.w >= 56 && g1080.rosterCardSize?.h === 68, g1080.rosterCardSize);
    check('1080p gaps 32/6/14/36/6/36',
      g1080.gapUnitCardToOrdersPx === 32 &&
      g1080.minActionIntraGapPx === 6 &&
      g1080.gapOrdersToSupportPx === 14 &&
      g1080.gapSupportToFirstCardPx === 36 &&
      g1080.minRosterIntraGapPx === 6 &&
      g1080.gapLastCardToEndTurnPx === 36,
      {
        g1: g1080.gapUnitCardToOrdersPx,
        g2: g1080.minActionIntraGapPx,
        g3: g1080.gapOrdersToSupportPx,
        g4: g1080.gapSupportToFirstCardPx,
        g5: g1080.minRosterIntraGapPx,
        g6: g1080.gapLastCardToEndTurnPx,
      }
    );
    check('all13CardsVisibleNoScroll1080p === true', all13CardsVisibleNoScroll1080p, g1080.fullyVisibleCardsCount);
    check('hudOverlapCount1080 === 0', overlaps1080.length === 0, overlaps1080);
    check('idleHudDomWrites === 0', idleHudDomWrites === 0, idleHudDomWrites);
    check('consoleErrorsCount === 0', consoleErrors.length === 0, consoleErrors);
    check('pageErrorsCount === 0', pageErrors.length === 0, pageErrors);

    results.metrics = {
      v720: {
        ...g720,
        all13CardsVisibleNoScroll720p,
        hudOverlapCount720: overlaps720.length,
      },
      v1080: {
        ...g1080,
        all13CardsVisibleNoScroll1080p,
        hudOverlapCount1080: overlaps1080.length,
      },
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [s720Full, s720Crop, s1080],
    };
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

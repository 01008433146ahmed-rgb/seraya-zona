import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = 'C:/Project/seraya-zona/tmp_214_fix_verify';
fs.mkdirSync(OUT_DIR, { recursive: true });

function waitFrames(page, n = 8) {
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

async function measureLayout(page) {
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

    const unitCard = rOf(document.getElementById('hud6a-unit-card'));
    const ordersGroup = rOf(document.getElementById('hud6a-orders-group'));
    const hqGroup = rOf(document.getElementById('hud6a-hq'));
    const squadStripEl = document.getElementById('hud6a-squad-strip');
    const squadStrip = rOf(squadStripEl);
    const endTurn = rOf(document.getElementById('hud6a-end-turn'));

    const orderBtns = [...document.querySelectorAll('#hud6a-orders-group .hud6a-sq-action')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => ({
        id: b.id,
        lbl: b.querySelector('.hud6a-tile-lbl')?.textContent?.trim() || b.id,
        disabled: b.disabled,
        rect: rOf(b),
        svgRect: rOf(b.querySelector('svg')),
      }));

    const hqBtns = [...document.querySelectorAll('#hud6a-hq .hud6a-sq-action')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => ({
        id: b.id,
        lbl: b.querySelector('.hud6a-tile-lbl')?.textContent?.trim() || b.id,
        disabled: b.disabled,
        rect: rOf(b),
        svgRect: rOf(b.querySelector('svg')),
      }));

    const rosterTiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')].map((t) => {
      const img = t.querySelector('img.hud6a-bp-img');
      return {
        uid: Number(t.dataset.uid),
        callsign: t.querySelector('.hud6a-bp-cs')?.textContent?.trim() || '',
        bpKind: t.dataset.bpKind || '',
        imgComplete: Boolean(img && img.complete),
        naturalWidth: img ? img.naturalWidth : 0,
        naturalHeight: img ? img.naturalHeight : 0,
        imgRect: rOf(img),
        artRect: rOf(t.querySelector('.hud6a-bp-art')),
        rect: rOf(t),
      };
    });

    const floatingTitles = [...document.querySelectorAll('#hud6a-orders-title, #hud6a-hq-title')]
      .filter((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
      }).length;

    const minGapOf = (arr) => {
      if (arr.length < 2) return 999;
      let m = 999;
      for (let i = 1; i < arr.length; i++) {
        const g = +(arr[i].rect.left - arr[i - 1].rect.right).toFixed(1);
        if (g < m) m = g;
      }
      return m;
    };

    const actionIntraGap = Math.min(minGapOf(orderBtns), minGapOf(hqBtns));
    const rosterIntraGap = minGapOf(rosterTiles);

    const gapUnitCardToOrdersPx = (unitCard && orderBtns[0]) ? +(orderBtns[0].rect.left - unitCard.right).toFixed(1) : -1;
    const gapOrdersToSupportPx = (orderBtns.length && hqBtns[0]) ? +(hqBtns[0].rect.left - orderBtns[orderBtns.length - 1].rect.right).toFixed(1) : -1;
    const lastHq = hqBtns[hqBtns.length - 1];
    const firstRoster = rosterTiles[0];
    const lastRoster = rosterTiles[rosterTiles.length - 1];
    const gapSupportToRosterPx = (lastHq && firstRoster) ? +(firstRoster.rect.left - lastHq.rect.right).toFixed(1) : -1;
    const gapRosterToEndTurnPx = (lastRoster && endTurn) ? +(endTurn.left - lastRoster.rect.right).toFixed(1) : -1;
    const gapRosterContainerToEndTurnPx = (squadStrip && endTurn) ? +(endTurn.left - squadStrip.right).toFixed(1) : -1;

    const beltTops = [
      ...orderBtns.map((b) => b.rect.top),
      ...hqBtns.map((b) => b.rect.top),
      ...rosterTiles.map((t) => t.rect.top),
      endTurn?.top,
    ].filter((v) => Number.isFinite(v));
    const beltBottoms = [
      ...orderBtns.map((b) => b.rect.bottom),
      ...hqBtns.map((b) => b.rect.bottom),
      ...rosterTiles.map((t) => t.rect.bottom),
      endTurn?.bottom,
    ].filter((v) => Number.isFinite(v));

    return {
      blocks: { unitCard, ordersGroup, hqGroup, squadStrip, endTurn },
      orderBtns,
      hqBtns,
      rosterTiles,
      rosterCount: rosterTiles.length,
      rosterScrollWidth: squadStripEl ? squadStripEl.scrollWidth : 0,
      rosterClientWidth: squadStripEl ? squadStripEl.clientWidth : 0,
      floatingSectionTitlesVisibleCount: floatingTitles,
      gapUnitCardToOrdersPx,
      minActionIntraGapPx: actionIntraGap,
      gapOrdersToSupportPx,
      gapSupportToRosterPx,
      minRosterIntraGapPx: rosterIntraGap,
      gapRosterToEndTurnPx,
      gapRosterContainerToEndTurnPx,
      beltTopSpreadPx: +(Math.max(...beltTops) - Math.min(...beltTops)).toFixed(1),
      beltBottomSpreadPx: +(Math.max(...beltBottoms) - Math.min(...beltBottoms)).toFixed(1),
    };
  });
}

async function measurePeakIconLumaFromScreenshot(page, pngBuffer, allActionBtns) {
  const b64 = pngBuffer.toString('base64');
  const rects = allActionBtns.map((b) => ({
    id: b.id,
    lbl: b.lbl,
    disabled: b.disabled,
    rect: b.svgRect || b.rect,
  }));
  return page.evaluate(async ({ dataUrl, items }) => {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();

    const out = [];
    for (const it of items) {
      const r = it.rect;
      const x0 = Math.max(0, Math.floor(r.left));
      const y0 = Math.max(0, Math.floor(r.top));
      const w = Math.max(1, Math.min(c.width - x0, Math.ceil(r.width)));
      const h = Math.max(1, Math.min(c.height - y0, Math.ceil(r.height)));
      const data = ctx.getImageData(x0, y0, w, h).data;
      let peak = 0;
      for (let i = 0; i < data.length; i += 4) {
        const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (luma > peak) peak = luma;
      }
      out.push({ id: it.id, lbl: it.lbl, disabled: it.disabled, peakIconLuma: +peak.toFixed(1) });
    }
    return out;
  }, { dataUrl: `data:image/png;base64,${b64}`, items: rects });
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
    // STRICTLY ONE BROWSER CONTEXT & ONE PAGE TAB
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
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
    await waitFrames(page, 14);

    // Select ШТ-1 (assault #1 with 4 order buttons)
    await page.evaluate(() => {
      const L = window.__gzLoop;
      const ass = L.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      if (ass) L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 10);

    const g1080 = await measureLayout(page);

    // Screenshot 1: 1080p Overview Assault Approved Layout
    const s1 = path.join(OUT_DIR, '214_fix_1080p_overview_assault_approved_layout.png');
    const s1Buf = await page.screenshot({ path: s1 });

    // Screenshot 2: 1080p Bottom HUD Closeup Crop
    const s2 = path.join(OUT_DIR, '214_fix_1080p_bottom_hud_closeup_crop.png');
    await page.screenshot({ path: s2, clip: { x: 0, y: 920, width: 1920, height: 160 } });

    // Measure peakIconLuma on all 8 action buttons from real rendered pixels
    const peakLumas = await measurePeakIconLumaFromScreenshot(page, s1Buf, [...g1080.orderBtns, ...g1080.hqBtns]);

    // 30 idle frames MutationObserver check
    const idleHudDomWrites = await page.evaluate(async () => {
      const bc = document.querySelector('.hud6a-bc');
      const br = document.querySelector('.hud6a-br');
      let writes = 0;
      const mo = new MutationObserver((list) => { writes += list.length; });
      if (bc) mo.observe(bc, { childList: true, subtree: true, attributes: true, characterData: true });
      if (br) mo.observe(br, { childList: true, subtree: true, attributes: true, characterData: true });
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      mo.disconnect();
      return writes;
    });

    // Click ТНК-1 via real mouse click and capture balanced gaps shot
    const tnkTile = g1080.rosterTiles.find((t) => t.callsign.startsWith('ТНК'));
    if (tnkTile) {
      await page.mouse.click(tnkTile.rect.left + tnkTile.rect.width / 2, tnkTile.rect.top + tnkTile.rect.height / 2);
      await waitFrames(page, 10);
    }
    const tankSelectedOk = await page.evaluate((uid) => window.__gzLoop.state.selectedUnitId === uid, tnkTile?.uid);
    const s3 = path.join(OUT_DIR, '214_fix_1080p_tank_selected_balanced_gaps.png');
    await page.screenshot({ path: s3 });

    // Real mouse click on ПОДВОЗ
    const podvozPos = await page.evaluate(() => {
      const L = window.__gzLoop;
      const u = L.state.units.find((x) => x.team === 'player' && x.alive && typeof x.ammo === 'number' && x.ammo > 0);
      if (u) u.ammo = 0;
      L.ui.updateHud(L.state, L.uiState);
      const btn = document.getElementById('hud6a-hq-sup');
      const r = btn?.getBoundingClientRect();
      return r ? { cx: r.left + r.width / 2, cy: r.top + r.height / 2, disabled: btn.disabled } : null;
    });
    await waitFrames(page, 4);
    let podvozActivated = false;
    if (podvozPos && !podvozPos.disabled) {
      await page.mouse.click(podvozPos.cx, podvozPos.cy);
      await waitFrames(page, 6);
      podvozActivated = await page.evaluate(() => window.__gzLoop.state.activeActionMode === 'hq_resupply');
      await page.keyboard.press('Escape');
      await waitFrames(page, 4);
    }

    // Switch SAME TAB to 1280x720
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const L = window.__gzLoop;
      const ass = L.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      if (ass) L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 12);

    const g720 = await measureLayout(page);
    const s4 = path.join(OUT_DIR, '214_fix_720p_overview_clean_gaps_no_collision.png');
    await page.screenshot({ path: s4 });

    // Check pairwise overlaps on 1080p & 720p
    const bNames = ['unitCard', 'ordersGroup', 'hqGroup', 'squadStrip', 'endTurn'];
    const findOverlaps = (blocks) => {
      const hits = [];
      for (let i = 0; i < bNames.length; i++) {
        for (let j = i + 1; j < bNames.length; j++) {
          if (rectsOverlap(blocks[bNames[i]], blocks[bNames[j]], 1.0)) {
            hits.push(`${bNames[i]}<->${bNames[j]}`);
          }
        }
      }
      return hits;
    };
    const overlaps1080 = findOverlaps(g1080.blocks);
    const overlaps720 = findOverlaps(g720.blocks);

    const brokenImagesCount = g1080.rosterTiles.filter((t) => !t.imgComplete || t.naturalWidth < 180).length;
    const all13CardsVisibleNoScroll1080p =
      g1080.rosterCount >= 13 &&
      g1080.rosterScrollWidth <= g1080.rosterClientWidth + 1 &&
      g1080.rosterTiles.every((t) => t.rect.left >= g1080.blocks.hqGroup.right && t.rect.right <= g1080.blocks.endTurn.left);

    const minSpriteFillRatio = Math.min(
      ...g1080.rosterTiles.map((t) => {
        if (!t.imgRect || !t.artRect || t.artRect.height <= 0) return 0;
        return +(Math.max(t.imgRect.width / t.artRect.width, t.imgRect.height / t.artRect.height)).toFixed(2);
      })
    );
    const minPeakIconLuma = Math.min(...peakLumas.map((p) => p.peakIconLuma));

    const check = (name, cond, detail) => {
      if (!cond) {
        results.ok = false;
        results.failed.push({ name, detail });
      }
    };

    check('gapUnitCardToOrdersPx >= 28', g1080.gapUnitCardToOrdersPx >= 28, g1080.gapUnitCardToOrdersPx);
    check('minActionIntraGapPx >= 5', g1080.minActionIntraGapPx >= 5, g1080.minActionIntraGapPx);
    check('gapOrdersToSupportPx >= 12', g1080.gapOrdersToSupportPx >= 12, g1080.gapOrdersToSupportPx);
    check('gapSupportToRosterPx >= 32', g1080.gapSupportToRosterPx >= 32, g1080.gapSupportToRosterPx);
    check('minRosterIntraGapPx >= 5', g1080.minRosterIntraGapPx >= 5, g1080.minRosterIntraGapPx);
    check('gapRosterToEndTurnPx >= 32', g1080.gapRosterToEndTurnPx >= 32, g1080.gapRosterToEndTurnPx);
    check('all13CardsVisibleNoScroll1080p === true', all13CardsVisibleNoScroll1080p === true, {
      count: g1080.rosterCount,
      sw: g1080.rosterScrollWidth,
      cw: g1080.rosterClientWidth,
    });
    check('beltTopSpread1080Px <= 1', g1080.beltTopSpreadPx <= 1, g1080.beltTopSpreadPx);
    check('beltBottomSpread1080Px <= 1', g1080.beltBottomSpreadPx <= 1, g1080.beltBottomSpreadPx);
    check('floatingSectionTitlesVisibleCount === 0', g1080.floatingSectionTitlesVisibleCount === 0, g1080.floatingSectionTitlesVisibleCount);
    check('minActionIntraGap720Px >= 4', g720.minActionIntraGapPx >= 4, g720.minActionIntraGapPx);
    check('minRosterIntraGap720Px >= 4', g720.minRosterIntraGapPx >= 4, g720.minRosterIntraGapPx);
    check('gapSupportToRoster720Px >= 16', g720.gapSupportToRosterPx >= 16, g720.gapSupportToRosterPx);
    check('gapRosterContainerToEndTurn720Px >= 16', g720.gapRosterContainerToEndTurnPx >= 16, g720.gapRosterContainerToEndTurnPx);
    check('hudOverlapCount === 0 (1080 & 720)', overlaps1080.length === 0 && overlaps720.length === 0, { overlaps1080, overlaps720 });
    check('brokenImagesCount === 0', brokenImagesCount === 0, brokenImagesCount);
    check('minSpriteFillRatio >= 0.70', minSpriteFillRatio >= 0.70, minSpriteFillRatio);
    check('minPeakIconLuma >= 155', minPeakIconLuma >= 155, peakLumas);
    check('tankSelectedOk === true', tankSelectedOk === true, tankSelectedOk);
    check('podvozActivated === true', podvozActivated === true, podvozPos);
    check('idleHudDomWrites === 0', idleHudDomWrites === 0, idleHudDomWrites);
    check('consoleErrorsCount === 0', consoleErrors.length === 0, consoleErrors);
    check('pageErrorsCount === 0', pageErrors.length === 0, pageErrors);

    results.metrics = {
      gaps1080p: {
        gapUnitCardToOrdersPx: g1080.gapUnitCardToOrdersPx,
        minActionIntraGapPx: g1080.minActionIntraGapPx,
        gapOrdersToSupportPx: g1080.gapOrdersToSupportPx,
        gapSupportToRosterPx: g1080.gapSupportToRosterPx,
        minRosterIntraGapPx: g1080.minRosterIntraGapPx,
        gapRosterToEndTurnPx: g1080.gapRosterToEndTurnPx,
        beltTopSpread1080Px: g1080.beltTopSpreadPx,
        beltBottomSpread1080Px: g1080.beltBottomSpreadPx,
        floatingSectionTitlesVisibleCount: g1080.floatingSectionTitlesVisibleCount,
        all13CardsVisibleNoScroll1080p,
        rosterScrollWidth: g1080.rosterScrollWidth,
        rosterClientWidth: g1080.rosterClientWidth,
        hudOverlapCount: overlaps1080.length,
      },
      gaps720p: {
        gapUnitCardToOrders720Px: g720.gapUnitCardToOrdersPx,
        minActionIntraGap720Px: g720.minActionIntraGapPx,
        gapOrdersToSupport720Px: g720.gapOrdersToSupportPx,
        gapSupportToRoster720Px: g720.gapSupportToRosterPx,
        minRosterIntraGap720Px: g720.minRosterIntraGapPx,
        gapRosterContainerToEndTurn720Px: g720.gapRosterContainerToEndTurnPx,
        hudOverlapCount: overlaps720.length,
      },
      sprites: {
        rosterCount: g1080.rosterCount,
        brokenImagesCount,
        minNaturalWidth: Math.min(...g1080.rosterTiles.map((t) => t.naturalWidth)),
        minSpriteFillRatio,
        kinds: g1080.rosterTiles.map((t) => `${t.callsign}:${t.bpKind}`),
      },
      peakIconLumas: peakLumas,
      tankSelectedOk,
      podvozActivated,
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [
        path.join(OUT_DIR, '214_fix_extracted_blueprints_sheet.png'),
        s1,
        s2,
        s3,
        s4,
      ],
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

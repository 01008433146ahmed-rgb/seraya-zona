import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = 'C:/Project/seraya-zona/tmp_214_verify';
fs.mkdirSync(OUT_DIR, { recursive: true });

function waitFrames(page, n = 6) {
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

async function startBakhmut(page) {
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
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
    const L = window.__gzLoop;
    return L && L.state && L.state.units && L.state.units.length >= 12 &&
      document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 12;
  }, { timeout: 20000 });
  await waitFrames(page, 18);
}

async function measureHudGeometry(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rectOf = (el) => {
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

    const unitCard = document.getElementById('hud6a-unit-card');
    const ordersGroup = document.getElementById('hud6a-orders-group');
    const hqGroup = document.getElementById('hud6a-hq');
    const squadStrip = document.getElementById('hud6a-squad-strip');
    const endTurn = document.getElementById('hud6a-end-turn');

    const blocks = {
      unitCard: rectOf(unitCard),
      ordersGroup: rectOf(ordersGroup),
      hqGroup: rectOf(hqGroup),
      squadStrip: rectOf(squadStrip),
      endTurn: rectOf(endTurn),
    };

    const orderBtns = [...document.querySelectorAll('#hud6a-orders-group .hud6a-sq-action')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => ({
        id: b.id,
        key: b.querySelector('.hud6a-act-key')?.textContent?.trim() || '',
        lbl: b.querySelector('.hud6a-act-lbl')?.textContent?.trim() || '',
        cd: b.querySelector('.hud6a-act-cd')?.textContent?.trim() || '',
        rect: rectOf(b),
      }));

    const hqBtns = [...document.querySelectorAll('#hud6a-hq .hud6a-sq-action')]
      .filter((b) => getComputedStyle(b).display !== 'none')
      .map((b) => ({
        id: b.id,
        key: b.querySelector('.hud6a-act-key')?.textContent?.trim() || '',
        lbl: b.querySelector('.hud6a-act-lbl')?.textContent?.trim() || '',
        cd: b.querySelector('.hud6a-act-cd')?.textContent?.trim() || '',
        rect: rectOf(b),
      }));

    const rosterImgs = document.querySelectorAll('#hud6a-squad-strip img').length;
    const rosterTiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')].map((t) => {
      const svg = t.querySelector('svg.hud6a-bp-svg');
      const prims = svg ? svg.querySelectorAll('path, circle, line, rect, polyline, polygon, ellipse').length : 0;
      const cs = t.querySelector('.hud6a-bp-cs')?.textContent?.trim() || '';
      const ap = t.querySelector('.hud6a-bp-ap')?.textContent?.trim() || '';
      const hpFill = t.querySelector('.hud6a-bp-hp-fill');
      return {
        uid: t.dataset.uid,
        typeId: t.dataset.typeId,
        callsign: cs,
        apText: ap,
        hpWidth: hpFill ? hpFill.style.width : '',
        hasSvg: Boolean(svg),
        svgPrims: prims,
        svgHtml: svg ? svg.innerHTML : '',
        active: t.classList.contains('is-active'),
        rect: rectOf(t),
      };
    });

    const scrollWidth = squadStrip ? squadStrip.scrollWidth : 0;
    const clientWidth = squadStrip ? squadStrip.clientWidth : 0;

    return {
      vw,
      vh,
      blocks,
      orderBtns,
      hqBtns,
      glossyRasterRosterImgsCount: rosterImgs,
      rosterCount: rosterTiles.length,
      rosterScrollWidth: scrollWidth,
      rosterClientWidth: clientWidth,
      rosterTiles,
    };
  });
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const results = { ok: true, failed: [], metrics: {} };
  const consoleErrors = [];
  const pageErrors = [];

  try {
    // ── PASS 1: 1920x1080 ────────────────────────────────────────────────────
    const ctx1080 = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await ctx1080.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await startBakhmut(page);

    // Ensure assault squad 1 is selected
    await page.evaluate(() => {
      const L = window.__gzLoop;
      const ass = L.state.units.find((u) => u.team === 'player' && u.hp > 0 && (u.typeId === 'ass' || u.typeId === 'infantry' || u.typeId === 'assault'));
      if (ass) {
        L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
      }
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 10);

    const g1080 = await measureHudGeometry(page);

    // Check pairwise overlaps among 5 bottom blocks on 1080p
    const bNames = ['unitCard', 'ordersGroup', 'hqGroup', 'squadStrip', 'endTurn'];
    const overlaps1080 = [];
    for (let i = 0; i < bNames.length; i++) {
      for (let j = i + 1; j < bNames.length; j++) {
        const a = g1080.blocks[bNames[i]];
        const b = g1080.blocks[bNames[j]];
        if (rectsOverlap(a, b, 1.0)) {
          overlaps1080.push(`${bNames[i]}<->${bNames[j]}`);
        }
      }
    }

    // Check unified belt height spread on 1080p
    const beltHeights = [
      ...g1080.orderBtns.map((b) => b.rect.height),
      ...g1080.hqBtns.map((b) => b.rect.height),
      ...g1080.rosterTiles.map((t) => t.rect.height),
      g1080.blocks.endTurn?.height || 0,
    ].filter((h) => h > 0);
    const minBeltH = Math.min(...beltHeights);
    const maxBeltH = Math.max(...beltHeights);
    const beltHeightSpread1080 = +(maxBeltH - minBeltH).toFixed(1);

    // Bottom edge alignment spread
    const beltBottoms = [
      ...g1080.orderBtns.map((b) => b.rect.bottom),
      ...g1080.hqBtns.map((b) => b.rect.bottom),
      ...g1080.rosterTiles.map((t) => t.rect.bottom),
      g1080.blocks.endTurn?.bottom || 0,
    ].filter((v) => v > 0);
    const beltBottomSpread1080 = +(Math.max(...beltBottoms) - Math.min(...beltBottoms)).toFixed(1);

    // All 12 visible without scroll
    const endTurnLeft = g1080.blocks.endTurn ? g1080.blocks.endTurn.left : 1920;
    const hqRight = g1080.blocks.hqGroup ? g1080.blocks.hqGroup.right : 0;
    const all12Inside = g1080.rosterTiles.length >= 12 && g1080.rosterTiles.every(
      (t) => t.rect.left >= hqRight - 1 && t.rect.right <= endTurnLeft + 1 && t.rect.right <= 1920
    );
    const roster1080pAll12VisibleNoScroll =
      all12Inside && g1080.rosterScrollWidth <= g1080.rosterClientWidth + 1;

    // Duplicate callsign check (RU)
    const callsignsRu = g1080.rosterTiles.map((t) => t.callsign);
    const dupRu = callsignsRu.length - new Set(callsignsRu).size;

    // Standing vs kneeling assault SVG diff (compare ШТ-1 vs ШТ-2 actual SVG markup)
    const assTiles = g1080.rosterTiles.filter((t) => t.callsign.startsWith('ШТ-'));
    const standingVsKneelingSvgDiff =
      assTiles.length >= 2 &&
      assTiles[0].svgHtml.length > 50 &&
      assTiles[1].svgHtml.length > 50 &&
      assTiles[0].svgHtml !== assTiles[1].svgHtml;

    // Min SVG primitives across all roster tiles
    const minSvgPrims = Math.min(...g1080.rosterTiles.map((t) => t.svgPrims));

    // Check EN callsigns too (temporarily switch lang to 'en', check, then back to 'ru')
    const dupEn = await page.evaluate(() => {
      const L = window.__gzLoop;
      L.state.lang = 'en';
      L.ui.updateHud(L.state, L.uiState);
      const cs = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-bp-cs')].map((el) => el.textContent.trim());
      L.state.lang = 'ru';
      L.ui.updateHud(L.state, L.uiState);
      return { cs, dups: cs.length - new Set(cs).size };
    });
    await waitFrames(page, 6);

    // Screenshot 1: 1080p overview assault full blueprint HUD
    const s1 = path.join(OUT_DIR, '214_1080p_overview_assault_full_blueprint_hud.png');
    await page.screenshot({ path: s1 });

    // Screenshot 3: 1080p bottom HUD closeup crop (1920x220)
    const s3 = path.join(OUT_DIR, '214_1080p_roster_closeup_crop_400pct_clarity.png');
    await page.screenshot({ path: s3, clip: { x: 0, y: 860, width: 1920, height: 220 } });

    // Idle 60-frame MutationObserver check on bottom HUD (#hud6a-bl + #hud6a-br)
    const idleHudDomWrites = await page.evaluate(async () => {
      const bl = document.getElementById('hud6a-bl') || document.getElementById('hud6a-squad-strip')?.parentElement;
      const br = document.getElementById('hud6a-br');
      let writes = 0;
      const mo = new MutationObserver((list) => { writes += list.length; });
      if (bl) mo.observe(bl, { childList: true, subtree: true, attributes: true, characterData: true });
      if (br) mo.observe(br, { childList: true, subtree: true, attributes: true, characterData: true });
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }
      mo.disconnect();
      return writes;
    });

    // Click tank/BTR roster card via real mouse click and verify dynamic orders
    const vehicleTileBox = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')];
      const t = tiles.find((el) => {
        const cs = el.querySelector('.hud6a-bp-cs')?.textContent?.trim() || '';
        return cs.startsWith('ТНК') || cs === 'БТР';
      });
      if (!t) return null;
      const r = t.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, uid: Number(t.dataset.uid), cs: t.querySelector('.hud6a-bp-cs')?.textContent?.trim() };
    });
    if (vehicleTileBox) {
      await page.mouse.click(vehicleTileBox.cx, vehicleTileBox.cy);
      await waitFrames(page, 10);
    }
    const tankSelectedCheck = await page.evaluate((uid) => {
      const L = window.__gzLoop;
      const orders = [...document.querySelectorAll('#hud6a-orders-group .hud6a-sq-action')]
        .filter((b) => getComputedStyle(b).display !== 'none')
        .map((b) => b.querySelector('.hud6a-wcard-name, .hud6a-act-lbl')?.textContent?.trim() || b.textContent.replace(/\s+/g, ' ').trim());
      return { selectedUid: L.state.selectedUnitId, matched: L.state.selectedUnitId === uid, orders };
    }, vehicleTileBox?.uid);

    // Screenshot 2: 1080p overview tank/BTR selected dynamic orders
    const s2 = path.join(OUT_DIR, '214_1080p_overview_btr_or_tank_selected_dynamic_orders.png');
    await page.screenshot({ path: s2 });

    // Real mouse click on ПОДВОЗ (give tank 0 ammo so ПОДВОЗ is active)
    const podvozResult = await page.evaluate(() => {
      const L = window.__gzLoop;
      const u = L.state.units.find((x) => x.team === 'player' && x.alive && typeof x.ammo === 'number' && x.ammo > 0);
      if (u) u.ammo = 0;
      L.ui.updateHud(L.state, L.uiState);
      const btn = document.getElementById('hud6a-hq-sup');
      const r = btn ? btn.getBoundingClientRect() : null;
      return r ? { cx: r.left + r.width / 2, cy: r.top + r.height / 2, disabled: btn.disabled, unitId: u?.uid } : null;
    });
    await waitFrames(page, 4);
    let podvozActivated = false;
    if (podvozResult && !podvozResult.disabled) {
      await page.mouse.click(podvozResult.cx, podvozResult.cy);
      await waitFrames(page, 6);
      podvozActivated = await page.evaluate(() => window.__gzLoop.state.activeActionMode === 'hq_resupply');
      // Cancel resupply mode cleanly
      await page.keyboard.press('Escape');
      await waitFrames(page, 4);
    }

    // Node 3: Hover mortar on visible enemy -> confirm splash active -> click КОНЕЦ ХОДА without moving mouse
    const mortarHoverInfo = await page.evaluate(() => {
      const L = window.__gzLoop;
      const m = L.state.units.find((u) => u.team === 'player' && u.alive && (u.typeId === 'mor' || u.typeId === 'mortar'));
      const enemy = L.state.units.find((u) => u.team === 'enemy' && u.alive && L.state.fog?.[u.y]?.[u.x] === 2) ||
        L.state.units.find((u) => u.team === 'enemy' && u.alive);
      if (!m || !enemy) return { ok: false };
      L.selectUnitById(m.uid, { forceCenter: false, silent: true });
      L.state.activeActionMode = 'normal';
      L.state.hoverTile = { x: enemy.x, y: enemy.y };
      L.ui.updateHud(L.state, L.uiState);
      return { ok: true, mId: m.uid, ex: enemy.x, ey: enemy.y };
    });
    await waitFrames(page, 8);
    const splashBeforeEndTurn = await page.evaluate(() => {
      const r3d = window.__gzLoop?.renderer?.renderer3d;
      return r3d?._lastSplashStats?.edgeCount || 0;
    });

    // Click End Turn button
    const endTurnBox = await page.evaluate(() => {
      const r = document.getElementById('hud6a-end-turn').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    });
    await page.mouse.click(endTurnBox.cx, endTurnBox.cy);
    await waitFrames(page, 6);

    const aiTurnCheck = await page.evaluate(() => {
      const L = window.__gzLoop;
      const r3d = L.renderer?.renderer3d;
      return {
        hoverTile: L.state.hoverTile,
        activeTeam: L.state.activeTeam,
        playerFaction: L.state.playerFaction,
        splashEdges: r3d?._lastSplashStats?.edgeCount || 0,
      };
    });

    // Screenshot 5: AI turn with zero residual splash
    const s5 = path.join(OUT_DIR, '214_1080p_ai_turn_hover_splash_cleanly_cleared.png');
    await page.screenshot({ path: s5 });

    await ctx1080.close();

    // ── PASS 2: 1280x720 ─────────────────────────────────────────────────────
    const ctx720 = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page720 = await ctx720.newPage();
    page720.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page720.on('pageerror', (e) => pageErrors.push(String(e)));

    await startBakhmut(page720);
    await waitFrames(page720, 10);

    const g720 = await measureHudGeometry(page720);
    const overlaps720 = [];
    for (let i = 0; i < bNames.length; i++) {
      for (let j = i + 1; j < bNames.length; j++) {
        const a = g720.blocks[bNames[i]];
        const b = g720.blocks[bNames[j]];
        if (rectsOverlap(a, b, 1.0)) {
          overlaps720.push(`${bNames[i]}<->${bNames[j]}`);
        }
      }
    }

    // Screenshot 4: 720p responsive zero overlap
    const s4 = path.join(OUT_DIR, '214_720p_overview_responsive_zero_overlap.png');
    await page720.screenshot({ path: s4 });

    await ctx720.close();

    // ── Assertions ───────────────────────────────────────────────────────────
    const check = (name, cond, detail) => {
      if (!cond) {
        results.ok = false;
        results.failed.push({ name, detail });
      }
    };

    check('glossyRasterRosterImgsCount === 0', g1080.glossyRasterRosterImgsCount === 0 && g720.glossyRasterRosterImgsCount === 0, {
      c1080: g1080.glossyRasterRosterImgsCount,
      c720: g720.glossyRasterRosterImgsCount,
    });
    check('minSvgPrims >= 4', minSvgPrims >= 4, { minSvgPrims });
    check('duplicateCallsignCount === 0 (RU & EN)', dupRu === 0 && dupEn.dups === 0, { dupRu, dupEn });
    check('standingVsKneelingSvgDiff === true', standingVsKneelingSvgDiff === true, {
      assCount: assTiles.length,
      len0: assTiles[0]?.svgHtml.length || 0,
      len1: assTiles[1]?.svgHtml.length || 0,
    });
    check('hudOverlapCount1080 === 0', overlaps1080.length === 0, { overlaps1080, blocks: g1080.blocks });
    check('hudOverlapCount720 === 0', overlaps720.length === 0, { overlaps720, blocks: g720.blocks });
    check('roster1080pAll12VisibleNoScroll === true', roster1080pAll12VisibleNoScroll === true, {
      all12Inside,
      scrollWidth: g1080.rosterScrollWidth,
      clientWidth: g1080.rosterClientWidth,
      hqRight,
      endTurnLeft,
    });
    check('beltHeightSpread1080 <= 4', beltHeightSpread1080 <= 4, { beltHeightSpread1080, minBeltH, maxBeltH });
    check('beltBottomSpread1080 <= 4', beltBottomSpread1080 <= 4, { beltBottomSpread1080 });
    check('idleHudDomWrites === 0', idleHudDomWrites === 0, { idleHudDomWrites });
    check('tankClickSelection', tankSelectedCheck.matched === true, tankSelectedCheck);
    check('podvozRealMouseClick', podvozActivated === true, { podvozResult, podvozActivated });
    check('aiTurnResidualSplashEdges === 0', aiTurnCheck.splashEdges === 0 && aiTurnCheck.hoverTile === null, {
      mortarHoverInfo,
      splashBeforeEndTurn,
      aiTurnCheck,
    });
    check('consoleErrors === 0', consoleErrors.length === 0, consoleErrors);
    check('pageErrors === 0', pageErrors.length === 0, pageErrors);

    results.metrics = {
      glossyRasterRosterImgsCount: g1080.glossyRasterRosterImgsCount,
      minSvgPrims,
      duplicateCallsignCountRu: dupRu,
      duplicateCallsignCountEn: dupEn.dups,
      callsignsRu,
      callsignsEn: dupEn.cs,
      standingVsKneelingSvgDiff,
      hudOverlapCount1080: overlaps1080.length,
      hudOverlapCount720: overlaps720.length,
      roster1080pAll12VisibleNoScroll,
      roster1080pScrollWidth: g1080.rosterScrollWidth,
      roster1080pClientWidth: g1080.rosterClientWidth,
      beltHeightSpread1080,
      beltBottomSpread1080,
      sizes1080p: {
        unitCard: g1080.blocks.unitCard,
        orderBtn: g1080.orderBtns[0]?.rect || null,
        hqBtn: g1080.hqBtns[0]?.rect || null,
        rosterCard: g1080.rosterTiles[0]?.rect || null,
        endTurn: g1080.blocks.endTurn,
      },
      sizes720p: {
        unitCard: g720.blocks.unitCard,
        orderBtn: g720.orderBtns[0]?.rect || null,
        hqBtn: g720.hqBtns[0]?.rect || null,
        rosterCard: g720.rosterTiles[0]?.rect || null,
        endTurn: g720.blocks.endTurn,
      },
      idleHudDomWrites,
      tankSelectedCheck,
      podvozActivated,
      splashBeforeEndTurn,
      aiTurnResidualSplashEdges: aiTurnCheck.splashEdges,
      aiTurnHoverTileNull: aiTurnCheck.hoverTile === null,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [s1, s2, s3, s4, s5],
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

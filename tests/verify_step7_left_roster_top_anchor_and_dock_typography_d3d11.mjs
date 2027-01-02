import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.resolve('tmp_step7_hud_verify');
fs.mkdirSync(outDir, { recursive: true });

const SHOTS = {
  tactics1080: 'step7_01_tactics_1080p_left_roster_anchored_under_burger_and_uav_dock_1080p.png',
  satellite1080: 'step7_02_satellite_mode_1080p_updated_left_roster_clip_mask_1080p.png',
  compact768: 'step7_03_compact_1366x768_left_roster_clean_fit_no_overlap.png'
};

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(960, 540);

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) 1920x1080 TACTICS VIEW — LEFT ROSTER ANCHOR, CLICK-THROUGH & UAV-2 DOCK
  // ═══════════════════════════════════════════════════════════════════════════
  const desktopAudit = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    // Select БПЛА-2 (fpv_fiber, uid 14) so bottom dock shows ОПТОВОЛОКНО + СБРОС ВОГ
    const uav2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
    if (uav2) select(uav2);
    await frames(16);

    const burgerEl = document.getElementById('hud6a-btn-menu');
    const hdrEl = document.getElementById('hud6a-roster-hdr');
    const stripEl = document.getElementById('hud6a-squad-strip');
    const cards = Array.from(stripEl.querySelectorAll('.hud6a-sq-tile'));
    const burgerRect = burgerEl.getBoundingClientRect();
    const hdrRect = hdrEl.getBoundingClientRect();
    const stripRect = stripEl.getBoundingClientRect();
    const firstCardRect = cards[0].getBoundingClientRect();
    const lastCardRect = cards[cards.length - 1].getBoundingClientRect();

    const stripStyle = window.getComputedStyle(stripEl);
    const burgerToRosterGapPx = +(stripRect.top - burgerRect.bottom).toFixed(2);
    const leftAlignDeltaPx = +Math.abs(stripRect.left - burgerRect.left).toFixed(2);
    const rosterScrollOverflowAt1080pPx = Math.max(0, Math.round(stripEl.scrollHeight - stripEl.clientHeight));
    const freedBottomLeftHeightPx = +(window.innerHeight - Math.max(stripRect.bottom, lastCardRect.bottom)).toFixed(2);

    // Click-through checks in freed bottom-left area
    const probe1 = { x: Math.round(stripRect.left + 36), y: Math.round(stripRect.bottom + 40) };
    const probe2 = { x: 60, y: 960 };
    const el1 = document.elementFromPoint(probe1.x, probe1.y);
    const el2 = document.elementFromPoint(probe2.x, probe2.y);
    const bottomLeftCanvasClickThrough = Boolean(
      el1 && el1.tagName === 'CANVAS' && el2 && el2.tagName === 'CANVAS'
    );

    // Verify clicking a squad card still selects that squad cleanly
    const prevSelUid = S.selectedUnitId;
    const clickTargetCard = cards.find((c) => Number(c.dataset.uid) !== prevSelUid) || cards[0];
    const targetUid = Number(clickTargetCard.dataset.uid);
    clickTargetCard.click();
    await frames(4);
    const cardClickSelectedOk = S.selectedUnitId === targetUid;

    // Re-select БПЛА-2 for UAV dock typography audit & screenshot
    if (uav2) select(uav2);
    await frames(8);

    const measureDock = () => {
      const card = document.getElementById('hud6a-w-mg');
      const lbl = document.getElementById('hud6a-w-mg-lbl');
      const cr = card.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(lbl);
      const tr = range.getBoundingClientRect();
      const cs = window.getComputedStyle(lbl);
      const overflowPx = Math.max(0, lbl.scrollWidth - lbl.clientWidth, Math.ceil(tr.width) - card.clientWidth);
      const leftGapPx = +(tr.left - cr.left).toFixed(2);
      const rightGapPx = +(cr.right - tr.right).toFixed(2);
      return {
        text: lbl.textContent,
        computedFontSizePx: parseFloat(cs.fontSize),
        overflowPx,
        leftGapPx,
        rightGapPx,
        minGapPx: +Math.min(leftGapPx, rightGapPx).toFixed(2)
      };
    };

    const ruDock = measureDock();
    S.lang = 'en';
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    const enDock = measureDock();
    S.lang = 'ru';
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    await frames(6);

    const p95FrameMs = await frames(90);

    return {
      gpu,
      viewport: [window.innerWidth, window.innerHeight],
      scenario: S.scenarioId,
      p95FrameMs,
      squadCardCount: cards.length,
      burgerRect: { left: +burgerRect.left.toFixed(2), top: +burgerRect.top.toFixed(2), right: +burgerRect.right.toFixed(2), bottom: +burgerRect.bottom.toFixed(2) },
      hdrRect: { left: +hdrRect.left.toFixed(2), top: +hdrRect.top.toFixed(2), right: +hdrRect.right.toFixed(2), bottom: +hdrRect.bottom.toFixed(2) },
      rosterRect: { left: +stripRect.left.toFixed(2), top: +stripRect.top.toFixed(2), right: +stripRect.right.toFixed(2), bottom: +stripRect.bottom.toFixed(2) },
      firstCardTopPx: +firstCardRect.top.toFixed(2),
      lastCardBottomPx: +lastCardRect.bottom.toFixed(2),
      burgerToRosterGapPx,
      leftAlignDeltaPx,
      rosterScrollOverflowAt1080pPx,
      freedBottomLeftHeightPx,
      overflowY: stripStyle.overflowY,
      scrollbarWidth: stripStyle.scrollbarWidth,
      probe1: { ...probe1, tag: el1?.tagName || null, id: el1?.id || null },
      probe2: { ...probe2, tag: el2?.tagName || null, id: el2?.id || null },
      bottomLeftCanvasClickThrough,
      cardClickSelectedOk,
      uavDock: { ru: ruDock, en: enDock }
    };
  });

  const shot1Path = path.join(outDir, SHOTS.tactics1080);
  const png1 = await page.screenshot({ path: shot1Path });
  assert.deepEqual([png1.readUInt32BE(16), png1.readUInt32BE(20)], [1920, 1080]);

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) 1920x1080 SATELLITE MODE — UPDATED LEFT ROSTER CLIP MASK AUDIT
  // ═══════════════════════════════════════════════════════════════════════════
  let shot2Path = null;
  await page.exposeFunction('__step7TakeSatShot', async () => {
    const p = path.join(outDir, SHOTS.satellite1080);
    const png = await page.screenshot({ path: p });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    shot2Path = p;
    return p;
  });

  const satAudit = await page.evaluate(async () => {
    const cv = L.renderer.canvas;
    const ctx = L.renderer.ctx;
    const stripEl = document.getElementById('hud6a-squad-strip');
    const stripRect = stripEl.getBoundingClientRect();
    let peakSampled = false;
    let freedBottomLeftSatPixels = 0;
    let rosterSlabMaxY = 0;

    const origDrawClipped = L.renderer.drawClippedSatelliteScan.bind(L.renderer);
    L.renderer.drawClippedSatelliteScan = function (st) {
      const sw = R._satRevealWave;
      const tProg = sw?.shot ? ((sw.elapsed - sw.panMs) / Math.max(1, sw.duration)) : -1;
      const shouldMeasure = Boolean(!peakSampled && sw?.shot && tProg >= 0.44 && tProg <= 0.62);
      const before = shouldMeasure ? ctx.getImageData(0, 0, cv.width, cv.height).data : null;
      origDrawClipped(st);
      if (shouldMeasure && before) {
        peakSampled = true;
        const after = ctx.getImageData(0, 0, cv.width, cv.height).data;
        const w = cv.width, h = cv.height;
        const cvRect = cv.getBoundingClientRect();
        const sx = w / Math.max(1, cvRect.width);
        const sy = h / Math.max(1, cvRect.height);
        const x0 = Math.max(0, Math.floor((stripRect.left - cvRect.left) * sx));
        const x1 = Math.min(w, Math.ceil((stripRect.right - cvRect.left) * sx));
        const y0 = Math.min(h, Math.ceil((stripRect.bottom + 14 - cvRect.top) * sy));
        const y1 = Math.min(h, Math.floor((window.innerHeight - 20 - cvRect.top) * sy));
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) {
            const idx = (y * w + x) * 4;
            if (
              Math.abs(after[idx] - before[idx]) +
              Math.abs(after[idx + 1] - before[idx + 1]) +
              Math.abs(after[idx + 2] - before[idx + 2]) +
              Math.abs(after[idx + 3] - before[idx + 3]) > 0
            ) {
              freedBottomLeftSatPixels++;
            }
          }
        }
        const slabs = L.renderer._lastSatelliteHudClipTelemetry?.slabs || [];
        for (const sl of slabs) {
          if (sl[0] <= x1 && sl[2] >= x0 && sl[1] < y0) {
            rosterSlabMaxY = Math.max(rosterSlabMaxY, sl[3]);
          }
        }
        window.__step7WantSatShot = true;
      }
    };

    try {
      L.triggerSectorSatellitePulse();
      const deadline = performance.now() + 12000;
      while (R._satRevealWave?.shot && performance.now() < deadline) {
        await new Promise((res) => requestAnimationFrame(res));
        if (window.__step7WantSatShot) {
          window.__step7WantSatShot = false;
          const t0 = performance.now();
          await window.__step7TakeSatShot();
          if (R._satRevealWave) R._satRevealWave.started += (performance.now() - t0);
        }
      }
    } finally {
      L.renderer.drawClippedSatelliteScan = origDrawClipped;
    }

    return {
      peakSampled,
      rosterBottomPx: +stripRect.bottom.toFixed(2),
      rosterSlabMaxY,
      freedBottomLeftSatPixels
    };
  });

  if (!shot2Path) {
    shot2Path = path.join(outDir, SHOTS.satellite1080);
    await page.screenshot({ path: shot2Path });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3) 1366x768 COMPACT VIEWPORT — CLEAN FIT UNDER BURGER & NO BOTTOM CLIP
  // ═══════════════════════════════════════════════════════════════════════════
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('resize'));
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    await frames(16);
  });

  const compactAudit = await page.evaluate(() => {
    const burgerEl = document.getElementById('hud6a-btn-menu');
    const stripEl = document.getElementById('hud6a-squad-strip');
    const cards = Array.from(stripEl.querySelectorAll('.hud6a-sq-tile'));
    const br = burgerEl.getBoundingClientRect();
    const sr = stripEl.getBoundingClientRect();
    const cs = window.getComputedStyle(stripEl);
    return {
      viewport: [window.innerWidth, window.innerHeight],
      squadCardCount: cards.length,
      burgerBottomPx: +br.bottom.toFixed(2),
      rosterTopPx: +sr.top.toFixed(2),
      rosterBottomPx: +sr.bottom.toFixed(2),
      burgerToRosterGapPx: +(sr.top - br.bottom).toFixed(2),
      leftAlignDeltaPx: +Math.abs(sr.left - br.left).toFixed(2),
      overflowY: cs.overflowY,
      scrollbarWidth: cs.scrollbarWidth,
      clientHeight: stripEl.clientHeight,
      scrollHeight: stripEl.scrollHeight
    };
  });

  const shot3Path = path.join(outDir, SHOTS.compact768);
  const png3 = await page.screenshot({ path: shot3Path });
  assert.deepEqual([png3.readUInt32BE(16), png3.readUInt32BE(20)], [1366, 768]);

  const report = {
    desktop1080p: desktopAudit,
    satellite1080p: satAudit,
    compact1366x768: compactAudit,
    screenshots: [shot1Path, shot2Path, shot3Path],
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'step7_hud_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(desktopAudit.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(desktopAudit.scenario, 'bakhmut');
  assert.equal(desktopAudit.squadCardCount, 13, `Expected 13 squad cards, got ${desktopAudit.squadCardCount}`);
  assert.ok(
    desktopAudit.burgerToRosterGapPx >= 8 && desktopAudit.burgerToRosterGapPx <= 12,
    `burgerToRosterGapPx=${desktopAudit.burgerToRosterGapPx} must be in [8, 12]`
  );
  assert.ok(
    desktopAudit.leftAlignDeltaPx <= 2.0,
    `leftAlignDeltaPx=${desktopAudit.leftAlignDeltaPx} > 2.0`
  );
  assert.equal(desktopAudit.rosterScrollOverflowAt1080pPx, 0, 'All 13 cards must fit without scroll at 1080p');
  assert.ok(
    desktopAudit.freedBottomLeftHeightPx >= 180,
    `freedBottomLeftHeightPx=${desktopAudit.freedBottomLeftHeightPx} < 180`
  );
  assert.equal(desktopAudit.bottomLeftCanvasClickThrough, true, 'Freed bottom-left corner must click through to 3D canvas');
  assert.equal(desktopAudit.cardClickSelectedOk, true, 'Clicking a squad card must select the squad');
  assert.equal(desktopAudit.uavDock.ru.overflowPx, 0, 'RU ОПТОВОЛОКНО must not overflow');
  assert.equal(desktopAudit.uavDock.en.overflowPx, 0, 'EN FIBER FPV must not overflow');
  assert.ok(
    desktopAudit.uavDock.ru.leftGapPx >= 3.0 && desktopAudit.uavDock.ru.leftGapPx <= 6.0 &&
    desktopAudit.uavDock.ru.rightGapPx >= 3.0 && desktopAudit.uavDock.ru.rightGapPx <= 6.0,
    `RU ОПТОВОЛОКНО gaps must be in [3.0, 6.0]: ${JSON.stringify(desktopAudit.uavDock.ru)}`
  );
  assert.ok(desktopAudit.uavDock.ru.computedFontSizePx >= 7.0, `Expected readable font >= 7.0px, got ${desktopAudit.uavDock.ru.computedFontSizePx}`);
  assert.equal(satAudit.peakSampled, true, 'Satellite scan peak frame must be sampled');
  assert.ok(satAudit.rosterSlabMaxY <= satAudit.rosterBottomPx + 8, `Expected left roster clip slab to end near ${satAudit.rosterBottomPx}px, got ${satAudit.rosterSlabMaxY}px`);
  assert.ok(satAudit.freedBottomLeftSatPixels >= 250, `Expected satellite scan to illuminate freed bottom-left map, got ${satAudit.freedBottomLeftSatPixels}px`);
  assert.ok(compactAudit.burgerToRosterGapPx >= 6, `1366x768 burgerToRosterGapPx=${compactAudit.burgerToRosterGapPx} < 6`);
  assert.ok(compactAudit.rosterBottomPx <= 768 - 8, `1366x768 rosterBottomPx=${compactAudit.rosterBottomPx} > 760`);
  assert.equal(compactAudit.overflowY, 'auto', 'Compact roster must support vertical scrolling');
  assert.equal(compactAudit.scrollbarWidth, 'none', 'Compact roster must hide system scrollbar');
  assert.ok(desktopAudit.p95FrameMs <= 16.8, `p95FrameMs=${desktopAudit.p95FrameMs} > 16.8`);

  console.log('[verify_step7_left_roster_top_anchor_and_dock_typography_d3d11] PASS');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

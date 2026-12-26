import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}
function hasFlag(name) {
  return args.includes(name);
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223z_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_LIVE_SHOTS = hasFlag('--capture-live-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 60) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(6).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-tr', '#hud6a-minimap',
      '#hud6a-bottom-left', '#hud6a-bottom-actions', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ s, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let overlaps = 0;
    const pairs = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) {
          overlaps++;
          pairs.push(`${a.s} x ${b.s}`);
        }
      }
    }
    return { overlaps, pairs };
  });
}

async function probeMinimapState(page) {
  return page.evaluate(() => {
    const wrap = document.getElementById('hud6a-minimap');
    const cv = document.getElementById('hud6a-minimap-cv');
    const tr = document.getElementById('hud6a-tr');
    if (!wrap || !cv) return { missing: true };

    const wr = wrap.getBoundingClientRect();
    const cr = cv.getBoundingClientRect();
    const trr = tr ? tr.getBoundingClientRect() : { bottom: 0, left: 0, right: 0, top: 0 };

    // Check visible text nodes inside #hud6a-minimap
    const walker = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT);
    const visibleTexts = [];
    let node;
    while ((node = walker.nextNode())) {
      const txt = (node.nodeValue || '').trim();
      if (!txt) continue;
      const parent = node.parentElement;
      if (parent) {
        const cs = getComputedStyle(parent);
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.02) {
          visibleTexts.push(txt);
        }
      }
    }
    const hasHeaderEl = Boolean(wrap.querySelector('.hud6a-minimap-hdr, #hud6a-minimap-lbl'));

    // Check minimap canvas pixels (non-uniform content: buildings, roads, dots)
    const ctx = cv.getContext('2d');
    const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let blueMarkers = 0;
    let brightPixels = 0;
    const totalPx = cv.width * cv.height;
    for (let i = 0; i < img.length; i += 4) {
      const r = img[i], g = img[i + 1], b = img[i + 2];
      if (b > 160 && b > r + 40) blueMarkers++;
      if (r + g + b > 120) brightPixels++;
    }

    const mmStats = window.__gzLoop?.ui?._lastMinimapStats || {};

    return {
      missing: false,
      visibleTexts,
      hasHeaderEl,
      headerVisible: hasHeaderEl || visibleTexts.length > 0,
      containerWidthPx: +wr.width.toFixed(2),
      containerHeightPx: +wr.height.toFixed(2),
      canvasWidthPx: +cr.width.toFixed(2),
      canvasHeightPx: +cr.height.toFixed(2),
      topPaddingPx: +(cr.top - wr.top).toFixed(2),
      bottomPaddingPx: +(wr.bottom - cr.bottom).toFixed(2),
      leftPaddingPx: +(cr.left - wr.left).toFixed(2),
      rightPaddingPx: +(wr.right - cr.right).toFixed(2),
      minimapGapToTopButtonsPx: +(wr.top - trr.bottom).toFixed(2),
      wrapRect: { left: wr.left, top: wr.top, width: wr.width, height: wr.height },
      trRect: { left: trr.left, top: trr.top, width: trr.width, height: trr.height },
      blueMarkerPixels: blueMarkers,
      brightPixelRatio: +(brightPixels / Math.max(1, totalPx)).toFixed(4),
      allyDotsDrawn: mmStats.allyDotsDrawn || 0
    };
  });
}

async function probeBadgeBordersAndPixels(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const loop = window.__gzLoop;
    const rend = loop.renderer;
    const ctx = rend.ctx;
    const origFillRect = ctx.fillRect.bind(ctx);
    const origMoveTo = ctx.moveTo.bind(ctx);
    const origLineTo = ctx.lineTo.bind(ctx);
    const origQuad = ctx.quadraticCurveTo.bind(ctx);
    const origStroke = ctx.stroke.bind(ctx);
    const origBeginPath = ctx.beginPath.bind(ctx);

    let capturing = false;
    let leftWhiteStripeCalls = 0;
    let hpBarCalls = 0;
    const badgeRects = [];
    let pathMinX = Infinity, pathMinY = Infinity, pathMaxX = -Infinity, pathMaxY = -Infinity;

    const trackPt = (x, y) => {
      if (!capturing) return;
      const m = ctx.getTransform();
      const tx = m.a * x + m.c * y + m.e;
      const ty = m.b * x + m.d * y + m.f;
      if (tx < pathMinX) pathMinX = tx;
      if (ty < pathMinY) pathMinY = ty;
      if (tx > pathMaxX) pathMaxX = tx;
      if (ty > pathMaxY) pathMaxY = ty;
    };

    const origHud = rend._render3dProjectedHud.bind(rend);
    let done = false;
    rend._render3dProjectedHud = function (...rArgs) {
      if (done) return origHud(...rArgs);
      capturing = true;
      let res;
      try {
        res = origHud(...rArgs);
      } finally {
        capturing = false;
      }
      done = true;
      rend._render3dProjectedHud = origHud;
      ctx.fillRect = origFillRect;
      ctx.moveTo = origMoveTo;
      ctx.lineTo = origLineTo;
      ctx.quadraticCurveTo = origQuad;
      ctx.stroke = origStroke;
      ctx.beginPath = origBeginPath;

      const cv = rend.canvas;
      const cw = cv.width;
      const ch = cv.height;

      const uniq = [];
      for (const br of badgeRects) {
        if (!uniq.some((u) => Math.hypot(u.x - br.x, u.y - br.y) < 4)) uniq.push(br);
      }

      let maxLeftVsOther3EdgesLumaDiff = 0;
      let all4GreyBorderSidesPresentCount = 0;

      const pxLuma = (data, width, px, py) => {
        const idx = (py * width + px) * 4;
        const a = data[idx + 3] / 255;
        if (a < 0.05) return 0;
        return (0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2]) * a;
      };

      for (const br of uniq) {
        if (br.x < 6 || br.y < 6 || br.x + br.w > cw - 6 || br.y + br.h > ch - 6) continue;
        const rx = Math.max(0, Math.floor(br.x));
        const ry = Math.max(0, Math.floor(br.y));
        const rw = Math.min(cw - rx, Math.ceil(br.w) + 1);
        const rh = Math.min(ch - ry, Math.ceil(br.h) + 1);
        if (rw < 20 || rh < 20) continue;

        const img = ctx.getImageData(rx, ry, rw, rh).data;
        const xMax = Math.min(rw - 1, Math.round(br.w));
        const yMax = Math.min(rh - 1, Math.round(br.h));

        const leftPts = [], rightPts = [], topPts = [], botPts = [];
        for (let py = 5; py <= yMax - 5; py++) {
          leftPts.push([[0, py], [1, py]]);
          rightPts.push([[xMax - 1, py], [xMax, py]]);
        }
        for (let px = 5; px <= xMax - 5; px++) {
          topPts.push([[px, 0], [px, 1]]);
          botPts.push([[px, yMax - 1], [px, yMax]]);
        }
        const sampleEdge = (pairs) => {
          const vals = [];
          for (const [pA, pB] of pairs) {
            const lA = pxLuma(img, rw, Math.max(0, Math.min(rw - 1, pA[0])), Math.max(0, Math.min(rh - 1, pA[1])));
            const lB = pxLuma(img, rw, Math.max(0, Math.min(rw - 1, pB[0])), Math.max(0, Math.min(rh - 1, pB[1])));
            vals.push(Math.max(lA, lB));
          }
          vals.sort((a, b) => a - b);
          return vals.length > 0 ? vals[Math.floor(vals.length * 0.5)] : 0;
        };

        const L = sampleEdge(leftPts);
        const R = sampleEdge(rightPts);
        const T = sampleEdge(topPts);
        const B = sampleEdge(botPts);
        const diff = Math.abs(L - (R + T + B) / 3);
        if (diff > maxLeftVsOther3EdgesLumaDiff) maxLeftVsOther3EdgesLumaDiff = diff;
        if (L > 22 && R > 22 && T > 22 && B > 22) all4GreyBorderSidesPresentCount++;
      }

      const stats = rend._lastUnitMarkerStats || {};
      resolve({
        leftWhiteStripeDrawCallsCount: leftWhiteStripeCalls + (stats.leftWhiteStripeDrawCallsCount || 0),
        mapOverheadHpBarsDrawnCount: hpBarCalls + (stats.mapOverheadHpBarsDrawnCount || 0),
        maxLeftVsOther3EdgesLumaDiff: +maxLeftVsOther3EdgesLumaDiff.toFixed(2),
        all4GreyBorderSidesPresentCount
      });
      return res;
    };
    ctx.beginPath = function () {
      if (capturing) { pathMinX = Infinity; pathMinY = Infinity; pathMaxX = -Infinity; pathMaxY = -Infinity; }
      return origBeginPath();
    };
    ctx.moveTo = function (x, y) { trackPt(x, y); return origMoveTo(x, y); };
    ctx.lineTo = function (x, y) { trackPt(x, y); return origLineTo(x, y); };
    ctx.quadraticCurveTo = function (cpx, cpy, x, y) { trackPt(cpx, cpy); trackPt(x, y); return origQuad(cpx, cpy, x, y); };
    ctx.stroke = function (...sArgs) {
      if (capturing && Number.isFinite(pathMinX)) {
        const dpr = rend.dpr || window.devicePixelRatio || 1;
        const w = (pathMaxX - pathMinX) / dpr;
        const h = (pathMaxY - pathMinY) / dpr;
        if (Math.abs(w - 27) < 1.5 && Math.abs(h - 24) < 1.5) {
          badgeRects.push({ x: pathMinX, y: pathMinY, w: pathMaxX - pathMinX, h: pathMaxY - pathMinY });
        }
      }
      return origStroke(...sArgs);
    };
    ctx.fillRect = function (x, y, w, h) {
      if (capturing) {
        const aw = Math.abs(w), ah = Math.abs(h);
        if (aw >= 1.2 && aw <= 4.0 && ah >= 14.0 && ah <= 26.0) leftWhiteStripeCalls++;
        if (aw >= 14.0 && aw <= 34.0 && ah >= 1.5 && ah <= 7.5) hpBarCalls++;
      }
      return origFillRect(x, y, w, h);
    };
  }));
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
      '--ignore-gpu-blocklist'
    ]
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };

  const report = {
    url: TARGET_URL,
    ok: false,
    metrics: {},
    screenshots: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('/src/') || u.includes('/styles/')) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.metrics.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    await sleep(600);

    // 1. Intercept Canvas2D fillText on minimap canvas across RU and EN renders
    const canvasTextCalls = await page.evaluate(() => {
      const cv = document.getElementById('hud6a-minimap-cv');
      const ctx = cv?.getContext('2d');
      if (!ctx) return -1;
      let calls = 0;
      const origFillText = ctx.fillText.bind(ctx);
      ctx.fillText = function (...ftArgs) {
        calls++;
        return origFillText(...ftArgs);
      };
      const loop = window.__gzLoop;
      loop.ui.syncHud6aMinimap(loop.state, loop.uiState, loop.renderer.renderer3d);
      const prevLang = loop.state.lang || 'ru';
      loop.state.lang = 'en';
      loop.ui.lang = 'en';
      loop.ui.syncHud6aMinimap(loop.state, loop.uiState, loop.renderer.renderer3d);
      const enWrap = document.getElementById('hud6a-minimap');
      const enHasHdr = Boolean(enWrap?.querySelector('.hud6a-minimap-hdr, #hud6a-minimap-lbl')) || (enWrap?.textContent || '').trim().length > 0;
      loop.state.lang = prevLang;
      loop.ui.lang = prevLang;
      loop.ui.syncHud6aMinimap(loop.state, loop.uiState, loop.renderer.renderer3d);
      ctx.fillText = origFillText;
      return { calls, enHasHdr };
    });

    // 2. Probe minimap geometry & content in RU @ 1920x1080
    const mm1080 = await probeMinimapState(page);
    report.metrics.minimapHeaderVisibleRU = Boolean(mm1080.headerVisible);
    report.metrics.minimapHeaderVisibleEN = Boolean(canvasTextCalls.enHasHdr);
    report.metrics.minimapTitleCanvasTextCalls = canvasTextCalls.calls;
    report.metrics.container1080p = `${mm1080.containerWidthPx}x${mm1080.containerHeightPx}`;
    report.metrics.canvas1080p = `${mm1080.canvasWidthPx}x${mm1080.canvasHeightPx}`;
    report.metrics.topPaddingPx = mm1080.topPaddingPx;
    report.metrics.bottomPaddingPx = mm1080.bottomPaddingPx;
    report.metrics.leftPaddingPx = mm1080.leftPaddingPx;
    report.metrics.rightPaddingPx = mm1080.rightPaddingPx;
    report.metrics.minimapGapToTopButtonsPx = mm1080.minimapGapToTopButtonsPx;
    report.metrics.minimapAllyDotsDrawn = mm1080.allyDotsDrawn;
    report.metrics.minimapBlueMarkerPixels = mm1080.blueMarkerPixels;

    assertCheck(!mm1080.missing, 'Minimap element missing');
    assertCheck(mm1080.headerVisible === false, `minimapHeaderVisibleRU=true (${mm1080.visibleTexts.join(',')})`);
    assertCheck(canvasTextCalls.enHasHdr === false, 'minimapHeaderVisibleEN=true');
    assertCheck(canvasTextCalls.calls === 0, `minimapTitleCanvasTextCalls=${canvasTextCalls.calls} !== 0`);
    assertCheck(mm1080.topPaddingPx <= 6.0, `topPaddingPx=${mm1080.topPaddingPx} > 6.0`);
    assertCheck(Math.abs(mm1080.topPaddingPx - mm1080.bottomPaddingPx) <= 2.0, `vertical pad asymmetry: top=${mm1080.topPaddingPx}, bottom=${mm1080.bottomPaddingPx}`);
    assertCheck(Math.abs(mm1080.leftPaddingPx - mm1080.rightPaddingPx) <= 2.0, `horizontal pad asymmetry: left=${mm1080.leftPaddingPx}, right=${mm1080.rightPaddingPx}`);
    assertCheck(mm1080.minimapGapToTopButtonsPx >= 6.0, `minimapGapToTopButtonsPx=${mm1080.minimapGapToTopButtonsPx} < 6.0`);
    assertCheck(mm1080.allyDotsDrawn >= 13 && mm1080.blueMarkerPixels > 20, `Minimap canvas markers missing (dots=${mm1080.allyDotsDrawn}, bluePx=${mm1080.blueMarkerPixels})`);

    // Capture Shot 1 (1080p Overview) & Shot 3 (top-right minimap close-up crop)
    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '223z_gh_live_1_overview_clean_frameless_title_minimap_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;

      const clipX = Math.max(0, Math.floor(Math.min(mm1080.wrapRect.left, mm1080.trRect.left) - 24));
      const clipY = Math.max(0, Math.floor(mm1080.trRect.top - 16));
      const clipW = Math.min(1920 - clipX, Math.ceil(1920 - clipX));
      const clipH = Math.min(1080 - clipY, Math.ceil(mm1080.wrapRect.top + mm1080.wrapRect.height - clipY + 24));
      const shot3 = path.join(OUT_DIR, '223z_gh_live_3_minimap_closeup_crop_symmetric_border.png');
      await page.screenshot({ path: shot3, type: 'png', clip: { x: clipX, y: clipY, width: clipW, height: clipH } });
      report.screenshots.shot3 = shot3;
    }

    // 3. Regression checks at 1080p BEFORE panning away: p95 first (before getImageData), then 223y borders, 223x no HP bars + 13 roster bars, 223v HQ, HUD overlaps
    const ovP95 = await measureFrameStats(page, 60);
    const badgeProbe = await probeBadgeBordersAndPixels(page);
    const rosterCount = await page.evaluate(() => document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length);
    const ov1080 = await measureHudOverlaps(page);
    const hqDiag = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state));

    // 4. Test minimap click navigation accuracy (exact tile mapping without vertical shift from removed header)
    const camClickPrep = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const before2d = [loop.renderer.camTargetX || 0, loop.renderer.camTargetY || 0];
      const cv = document.getElementById('hud6a-minimap-cv');
      const r = cv.getBoundingClientRect();
      window.__gz223zClickedTile = null;
      const origCenter = loop.ui.handlers.onCenterTile;
      window.__gz223zOrigCenter = origCenter;
      loop.ui.handlers.onCenterTile = (gx, gy) => {
        window.__gz223zClickedTile = { gx, gy };
        return origCenter?.(gx, gy);
      };
      return {
        before2d,
        clickX: r.left + r.width * 0.25,
        clickY: r.top + r.height * 0.25,
        expectedGx: Math.floor(0.25 * loop.state.width),
        expectedGy: Math.floor(0.25 * loop.state.height)
      };
    });
    await page.mouse.click(camClickPrep.clickX, camClickPrep.clickY);
    await sleep(220);
    const camAfterClick = await page.evaluate((prep) => {
      const loop = window.__gzLoop;
      if (window.__gz223zOrigCenter) {
        loop.ui.handlers.onCenterTile = window.__gz223zOrigCenter;
        delete window.__gz223zOrigCenter;
      }
      const clicked = window.__gz223zClickedTile;
      delete window.__gz223zClickedTile;
      const after2d = [loop.renderer.camTargetX || 0, loop.renderer.camTargetY || 0];
      const tileErr = clicked
        ? Math.hypot(clicked.gx - prep.expectedGx, clicked.gy - prep.expectedGy)
        : 999;
      const camTargetDelta = +Math.hypot(after2d[0] - prep.before2d[0], after2d[1] - prep.before2d[1]).toFixed(2);
      // Restore camera to selected unit
      const sel = loop.state.units.find((u) => u && u.alive && u.uid === loop.state.selectedUnitId);
      if (sel) loop.renderer.centerOn?.(loop.state, sel.x, sel.y, true);
      return { clicked, tileErr: +tileErr.toFixed(3), camTargetDelta };
    }, camClickPrep);
    await sleep(200);
    report.metrics.minimapClickTileError = camAfterClick.tileErr;
    report.metrics.minimapClickCamTargetDelta = camAfterClick.camTargetDelta;
    assertCheck(camAfterClick.tileErr === 0, `minimapClickTileError=${camAfterClick.tileErr} !== 0`);
    assertCheck(camAfterClick.camTargetDelta > 1.0, `minimapClickCamTargetDelta=${camAfterClick.camTargetDelta} <= 1.0`);

    report.metrics.leftWhiteStripeDrawCallsCount = badgeProbe.leftWhiteStripeDrawCallsCount;
    report.metrics.maxLeftVsOther3EdgesLumaDiff = badgeProbe.maxLeftVsOther3EdgesLumaDiff;
    report.metrics.all4GreyBorderSidesPresentCount = badgeProbe.all4GreyBorderSidesPresentCount;
    report.metrics.mapOverheadHpBarsDrawnCount = badgeProbe.mapOverheadHpBarsDrawnCount;
    report.metrics.rosterBottomHpBarsCount = rosterCount;
    report.metrics.hqOuterWidthXM = hqDiag?.hqOuterWidthXM ?? 99;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;

    assertCheck(badgeProbe.leftWhiteStripeDrawCallsCount === 0, `leftWhiteStripeDrawCallsCount=${badgeProbe.leftWhiteStripeDrawCallsCount} !== 0`);
    assertCheck(badgeProbe.maxLeftVsOther3EdgesLumaDiff <= 4.0, `maxLeftVsOther3EdgesLumaDiff=${badgeProbe.maxLeftVsOther3EdgesLumaDiff} > 4.0`);
    assertCheck(badgeProbe.all4GreyBorderSidesPresentCount === 14, `all4GreyBorderSidesPresentCount=${badgeProbe.all4GreyBorderSidesPresentCount} !== 14`);
    assertCheck(badgeProbe.mapOverheadHpBarsDrawnCount === 0, `mapOverheadHpBarsDrawnCount=${badgeProbe.mapOverheadHpBarsDrawnCount} !== 0`);
    assertCheck(rosterCount === 13, `rosterBottomHpBarsCount=${rosterCount} !== 13`);
    assertCheck((hqDiag?.hqOuterWidthXM ?? 99) <= 1.82, `hqOuterWidthXM=${hqDiag?.hqOuterWidthXM} > 1.82`);
    assertCheck(ovP95.p95FrameMs <= 17.0, `overviewP95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);

    // 5. Test 1280x720 Overview: minimap geometry, clearance & shot 2
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const mm720 = await probeMinimapState(page);
    const ov720 = await measureHudOverlaps(page);
    report.metrics.container720p = `${mm720.containerWidthPx}x${mm720.containerHeightPx}`;
    report.metrics.minimapGapToTopButtons720pPx = mm720.minimapGapToTopButtonsPx;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    assertCheck(mm720.topPaddingPx <= 6.0, `720p topPaddingPx=${mm720.topPaddingPx} > 6.0`);
    assertCheck(Math.abs(mm720.topPaddingPx - mm720.bottomPaddingPx) <= 2.0, `720p vertical pad asymmetry`);
    assertCheck(mm720.minimapGapToTopButtonsPx >= 6.0, `720p minimapGapToTopButtonsPx=${mm720.minimapGapToTopButtonsPx} < 6.0`);
    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot2 = path.join(OUT_DIR, '223z_gh_live_2_overview_720p_minimap_and_dock_clearance_720p.png');
      await page.screenshot({ path: shot2, type: 'png' });
      report.screenshots.shot2 = shot2;
    }

    // 6. Back to 1920x1080 & verify smooth Overview -> SquadCam transition + minimap opacity fade
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(250);
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], ringRadii: [], droppedTarp: 0, done: false };
      window.__gz223zCamRec = rec;
      const btn = document.getElementById('hud6a-cam-mode-btn');
      const onC = () => {
        if (rec.clickTs === 0) rec.clickTs = performance.now();
        btn.removeEventListener('click', onC, false);
      };
      btn.addEventListener('click', onC, false);
      r3d.render = function (...rArgs) {
        const res = orig(...rArgs);
        if (rec.clickTs > 0 && !rec.done) {
          const ct = r3d._camModeTrans || {};
          const ep = r3d.camera?.eyePos || [0, 0, 0];
          rec.frames.push({
            elapsedMs: performance.now() - rec.clickTs,
            eye: [
              Number.isFinite(ct.lastEyeX) ? ct.lastEyeX : ep[0],
              Number.isFinite(ct.lastEyeY) ? ct.lastEyeY : ep[1],
              Number.isFinite(ct.lastEyeZ) ? ct.lastEyeZ : ep[2]
            ]
          });
          if (r3d._lastSelRing3DDrawn && r3d._lastSelRing3DMeta?.outerR > 0) {
            rec.ringRadii.push(r3d._lastSelRing3DMeta.outerR);
          }
          const hd = r3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state);
          if (hd && (hd.hqDrawCallSkippedFramesCount || 0) > 0) rec.droppedTarp++;
          if (rec.frames.length >= 45) {
            rec.done = true;
            r3d.render = orig;
          }
        }
        return res;
      };
    });
    await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);
    await page.waitForFunction(() => Boolean(window.__gz223zCamRec?.done), null, { timeout: 8000 });
    const camStats = await page.evaluate(() => {
      const rec = window.__gz223zCamRec;
      delete window.__gz223zCamRec;
      const f = rec.frames;
      const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      let tail = 0;
      for (let i = 1; i < f.length; i++) {
        if (f[i].elapsedMs > 390 && dist3(f[i].eye, f[i - 1].eye) > 0.0001) tail++;
      }
      let maxRingDelta = 0;
      for (let i = 1; i < rec.ringRadii.length; i++) {
        const d = Math.abs(rec.ringRadii[i] - rec.ringRadii[0]);
        if (d > maxRingDelta) maxRingDelta = d;
      }
      const mmHiddenInSquadCam = document.getElementById('hud6a-minimap')?.classList.contains('hidden') === true;
      return {
        crawlingTailFramesCount: tail,
        droppedBlueTarpFrames: rec.droppedTarp,
        maxOuterRingWorldRadiusDeltaM: +maxRingDelta.toFixed(5),
        mmHiddenInSquadCam
      };
    });
    const sqP95 = await measureFrameStats(page, 55);

    report.metrics.crawlingTailFramesCount = camStats.crawlingTailFramesCount;
    report.metrics.droppedBlueTarpFrames = camStats.droppedBlueTarpFrames;
    report.metrics.maxOuterRingWorldRadiusDeltaM = camStats.maxOuterRingWorldRadiusDeltaM;
    report.metrics.minimapHiddenInSquadCam = camStats.mmHiddenInSquadCam;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(camStats.crawlingTailFramesCount === 0, `crawlingTailFramesCount=${camStats.crawlingTailFramesCount} !== 0`);
    assertCheck(camStats.droppedBlueTarpFrames === 0, `droppedBlueTarpFrames=${camStats.droppedBlueTarpFrames} !== 0`);
    assertCheck(camStats.maxOuterRingWorldRadiusDeltaM === 0, `maxOuterRingWorldRadiusDeltaM=${camStats.maxOuterRingWorldRadiusDeltaM} !== 0`);
    assertCheck(camStats.mmHiddenInSquadCam === true, 'Minimap not hidden in SquadCam');
    assertCheck(sqP95.p95FrameMs <= 17.0, `squadCamP95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

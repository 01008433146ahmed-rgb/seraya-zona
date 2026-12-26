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
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224a_local_verify'));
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
      '#hud6a-unit-card', '#hud6a-orders-group', '#hud6a-hq', '#hud6a-squad-strip', '#hud6a-end-turn'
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

async function probeFloatingBottomHud(page) {
  return page.evaluate(() => {
    const vh = window.innerHeight;
    const hudRoot = document.getElementById('hud-6a');
    const afterCs = hudRoot ? getComputedStyle(hudRoot, '::after') : null;
    const afterPresent = Boolean(
      afterCs &&
      afterCs.content !== 'none' &&
      afterCs.content !== 'normal' &&
      afterCs.display !== 'none' &&
      parseFloat(afterCs.height) > 1
    );

    const bc = document.getElementById('hud6a-bc');
    const baseRow = document.getElementById('hud6a-base-row');
    const unitCard = document.getElementById('hud6a-unit-card');
    const ordersGrp = document.getElementById('hud6a-orders-group');
    const hqGrp = document.getElementById('hud6a-hq');
    const strip = document.getElementById('hud6a-squad-strip');
    const br = document.getElementById('hud6a-br');
    const endTurn = document.getElementById('hud6a-end-turn');
    const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    const selTile = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile.is-selected .hud6a-bp-cs');

    const bcCs = bc ? getComputedStyle(bc) : null;
    const stripCs = strip ? getComputedStyle(strip) : null;
    const ucCs = unitCard ? getComputedStyle(unitCard) : null;
    const ordersCs = ordersGrp ? getComputedStyle(ordersGrp) : null;
    const hqCs = hqGrp ? getComputedStyle(hqGrp) : null;
    const brCs = br ? getComputedStyle(br) : null;

    const ucRect = unitCard?.getBoundingClientRect();
    const ordersRect = ordersGrp?.getBoundingClientRect();
    const stripRect = strip?.getBoundingClientRect();
    const endRect = endTurn?.getBoundingClientRect();
    const t0Rect = tiles[0]?.getBoundingClientRect();
    const t1Rect = tiles[1]?.getBoundingClientRect();

    const bottomOffsets = [
      ucRect ? +(vh - ucRect.bottom).toFixed(2) : -1,
      ordersRect ? +(vh - ordersRect.bottom).toFixed(2) : -1,
      t0Rect ? +(vh - t0Rect.bottom).toFixed(2) : -1,
      endRect ? +(vh - endRect.bottom).toFixed(2) : -1
    ];

    // Check pointer-events pass-through in gaps between modules and below modules
    const gapPoints = [];
    if (ucRect && ordersRect && ordersRect.left - ucRect.right > 4) {
      gapPoints.push({ name: 'weapon_orders_gap', x: (ucRect.right + ordersRect.left) * 0.5, y: vh - 35 });
    }
    if (t0Rect && t1Rect && t1Rect.left - t0Rect.right > 2) {
      gapPoints.push({ name: 'roster_tile_gap', x: (t0Rect.right + t1Rect.left) * 0.5, y: vh - 35 });
    }
    if (stripRect && endRect && endRect.left - stripRect.right > 4) {
      gapPoints.push({ name: 'roster_endturn_gap', x: (stripRect.right + endRect.left) * 0.5, y: vh - 35 });
    }
    gapPoints.push({ name: 'below_roster_margin', x: Math.round(window.innerWidth * 0.5), y: vh - 4 });

    const gapHitResults = gapPoints.map((pt) => {
      const hit = document.elementFromPoint(pt.x, pt.y);
      const isCanvasOrScene = Boolean(
        hit && (
          hit.tagName === 'CANVAS' ||
          hit.id === 'game-canvas' ||
          hit.id === 'game-canvas-3d' ||
          hit.id === 'canvas-wrap'
        )
      );
      return { name: pt.name, x: Math.round(pt.x), y: Math.round(pt.y), hitTag: hit?.tagName, hitId: hit?.id || '', passThrough: isCanvasOrScene };
    });

    // Sample WebGL canvas pixels directly behind the bottom gaps to verify 3D asphalt/terrain renders all the way to y = vh
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    const gl = r3d?.gl;
    let gapPixelStdDev = 0;
    let gapMeanLuma = 0;
    if (gl && gapPoints.length > 0) {
      const cw = gl.drawingBufferWidth;
      const ch = gl.drawingBufferHeight;
      const sx = cw / Math.max(1, window.innerWidth);
      const sy = ch / Math.max(1, window.innerHeight);
      const lumas = [];
      const buf = new Uint8Array(4 * 16 * 16);
      for (const pt of gapPoints.slice(0, 3)) {
        const px = Math.max(0, Math.min(cw - 16, Math.floor(pt.x * sx) - 8));
        const py = Math.max(0, Math.min(ch - 16, Math.floor((window.innerHeight - pt.y) * sy) - 8));
        gl.readPixels(px, py, 16, 16, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        for (let i = 0; i < buf.length; i += 4) {
          lumas.push(0.2126 * buf[i] + 0.7152 * buf[i + 1] + 0.0722 * buf[i + 2]);
        }
      }
      if (lumas.length > 0) {
        const mean = lumas.reduce((a, b) => a + b, 0) / lumas.length;
        const variance = lumas.reduce((a, b) => a + (b - mean) * (b - mean), 0) / lumas.length;
        gapMeanLuma = +mean.toFixed(2);
        gapPixelStdDev = +Math.sqrt(variance).toFixed(2);
      }
    }

    return {
      bottomBarWidthFullWidthFill: afterPresent,
      bottomBarBgColor: bcCs?.backgroundColor || '',
      bottomBarPointerEvents: bcCs?.pointerEvents || '',
      rosterContainerBgColor: stripCs?.backgroundColor || '',
      rosterPointerEvents: stripCs?.pointerEvents || '',
      ordersBgColor: ordersCs?.backgroundColor || '',
      hqBgColor: hqCs?.backgroundColor || '',
      brBgColor: brCs?.backgroundColor || '',
      weaponCardBgColor: ucCs?.backgroundColor || '',
      weaponCardBorder: ucCs?.borderTopWidth || '',
      bottomOffsets,
      bottomOffsetPx: bottomOffsets[2],
      rosterTilesCount: tiles.length,
      selectedSquadCallsign: (selTile?.textContent || '').trim(),
      gapHitResults,
      allGapsPassThrough: gapHitResults.every((g) => g.passThrough),
      gapMeanLuma,
      gapPixelStdDev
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
      try { res = origHud(...rArgs); } finally { capturing = false; }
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

    // 1. Measure Overview p95 BEFORE getImageData / gl.readPixels
    const ovP95 = await measureFrameStats(page, 60);

    // 2. Probe floating bottom HUD @ 1920x1080
    const hud1080 = await probeFloatingBottomHud(page);
    const ov1080 = await measureHudOverlaps(page);
    const badgeProbe = await probeBadgeBordersAndPixels(page);
    const rosterHpBars = await page.evaluate(() => document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length);
    const minimapHasHeader = await page.evaluate(() => Boolean(document.querySelector('#hud6a-minimap .hud6a-minimap-hdr, #hud6a-minimap-lbl')));
    const hqDiag = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state));

    report.metrics.bottomBarBgColor = hud1080.bottomBarBgColor;
    report.metrics.rosterContainerBgColor = hud1080.rosterContainerBgColor;
    report.metrics.bottomBarWidthFullWidthFill = hud1080.bottomBarWidthFullWidthFill;
    report.metrics.bottomOffsetPx = hud1080.bottomOffsetPx;
    report.metrics.bottomOffsetsAllModules = hud1080.bottomOffsets;
    report.metrics.allGapsPassThrough = hud1080.allGapsPassThrough;
    report.metrics.gapPixelStdDev = hud1080.gapPixelStdDev;
    report.metrics.gapMeanLuma = hud1080.gapMeanLuma;
    report.metrics.rosterTilesCount = hud1080.rosterTilesCount;
    report.metrics.rosterBottomHpBarsCount = rosterHpBars;
    report.metrics.selectedSquadCallsign = hud1080.selectedSquadCallsign;
    report.metrics.minimapHeaderVisible = minimapHasHeader;
    report.metrics.leftWhiteStripeDrawCallsCount = badgeProbe.leftWhiteStripeDrawCallsCount;
    report.metrics.maxLeftVsOther3EdgesLumaDiff = badgeProbe.maxLeftVsOther3EdgesLumaDiff;
    report.metrics.all4GreyBorderSidesPresentCount = badgeProbe.all4GreyBorderSidesPresentCount;
    report.metrics.mapOverheadHpBarsDrawnCount = badgeProbe.mapOverheadHpBarsDrawnCount;
    report.metrics.hqOuterWidthXM = hqDiag?.hqOuterWidthXM ?? 99;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;

    assertCheck(hud1080.bottomBarBgColor === 'rgba(0, 0, 0, 0)', `bottomBarBgColor=${hud1080.bottomBarBgColor}`);
    assertCheck(hud1080.rosterContainerBgColor === 'rgba(0, 0, 0, 0)', `rosterContainerBgColor=${hud1080.rosterContainerBgColor}`);
    assertCheck(hud1080.bottomBarWidthFullWidthFill === false, 'Full-width bottom bar ::after still present');
    assertCheck(hud1080.bottomOffsets.every((o) => o >= 8.0 && o <= 12.0), `bottomOffsets=${JSON.stringify(hud1080.bottomOffsets)} out of [8..12]`);
    assertCheck(hud1080.allGapsPassThrough === true, `Gaps blocked by UI: ${JSON.stringify(hud1080.gapHitResults)}`);
    assertCheck(hud1080.gapPixelStdDev > 1.0, `gapPixelStdDev=${hud1080.gapPixelStdDev} <= 1.0 (looks like flat strip)`);
    assertCheck(hud1080.rosterTilesCount === 13 && rosterHpBars === 13, `roster=${hud1080.rosterTilesCount}/${rosterHpBars}`);
    assertCheck(hud1080.selectedSquadCallsign === 'ШТ-2', `selectedSquad=${hud1080.selectedSquadCallsign}`);
    assertCheck(minimapHasHeader === false, 'minimap header reappeared');
    assertCheck(badgeProbe.leftWhiteStripeDrawCallsCount === 0, `leftWhiteStripeDrawCallsCount=${badgeProbe.leftWhiteStripeDrawCallsCount}`);
    assertCheck(badgeProbe.maxLeftVsOther3EdgesLumaDiff <= 4.0, `maxLeftVsOther3EdgesLumaDiff=${badgeProbe.maxLeftVsOther3EdgesLumaDiff}`);
    assertCheck(badgeProbe.all4GreyBorderSidesPresentCount === 14, `all4GreyBorderSidesPresentCount=${badgeProbe.all4GreyBorderSidesPresentCount}`);
    assertCheck(badgeProbe.mapOverheadHpBarsDrawnCount === 0, `mapOverheadHpBarsDrawnCount=${badgeProbe.mapOverheadHpBarsDrawnCount}`);
    assertCheck((hqDiag?.hqOuterWidthXM ?? 99) <= 1.82, `hqOuterWidthXM=${hqDiag?.hqOuterWidthXM}`);
    assertCheck(ovP95.p95FrameMs <= 17.0, `overviewP95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '224a_gh_live_1_overview_clean_floating_bottom_hud_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;

      const shot2 = path.join(OUT_DIR, '224a_gh_live_2_bottom_hud_closeup_roster_and_weapon_clearance.png');
      await page.screenshot({ path: shot2, type: 'png', clip: { x: 0, y: 940, width: 1920, height: 140 } });
      report.screenshots.shot2 = shot2;
    }

    // 3. Check 1280x720 bottom offsets & zero overlaps
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const hud720 = await probeFloatingBottomHud(page);
    const ov720 = await measureHudOverlaps(page);
    report.metrics.bottomOffset720pPx = hud720.bottomOffsetPx;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    assertCheck(hud720.bottomBarWidthFullWidthFill === false, '720p full-width bottom bar ::after still present');
    assertCheck(hud720.bottomOffsets.every((o) => o >= 8.0 && o <= 12.0), `720p bottomOffsets=${JSON.stringify(hud720.bottomOffsets)}`);
    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);

    // 4. Back to 1920x1080 -> click #hud6a-cam-mode-btn -> SquadCam regression + Shot 3
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(250);
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], ringRadii: [], droppedTarp: 0, done: false };
      window.__gz224aCamRec = rec;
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
    await page.waitForFunction(() => Boolean(window.__gz224aCamRec?.done), null, { timeout: 8000 });
    const camStats = await page.evaluate(() => {
      const rec = window.__gz224aCamRec;
      delete window.__gz224aCamRec;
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
      return {
        crawlingTailFramesCount: tail,
        droppedBlueTarpFrames: rec.droppedTarp,
        maxOuterRingWorldRadiusDeltaM: +maxRingDelta.toFixed(5)
      };
    });
    const sqP95 = await measureFrameStats(page, 55);

    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '224a_gh_live_3_squadcam_floating_bottom_hud_clean_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots.shot3 = shot3;
    }

    report.metrics.crawlingTailFramesCount = camStats.crawlingTailFramesCount;
    report.metrics.droppedBlueTarpFrames = camStats.droppedBlueTarpFrames;
    report.metrics.maxOuterRingWorldRadiusDeltaM = camStats.maxOuterRingWorldRadiusDeltaM;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(camStats.crawlingTailFramesCount === 0, `crawlingTailFramesCount=${camStats.crawlingTailFramesCount}`);
    assertCheck(camStats.droppedBlueTarpFrames === 0, `droppedBlueTarpFrames=${camStats.droppedBlueTarpFrames}`);
    assertCheck(camStats.maxOuterRingWorldRadiusDeltaM === 0, `maxOuterRingWorldRadiusDeltaM=${camStats.maxOuterRingWorldRadiusDeltaM}`);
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

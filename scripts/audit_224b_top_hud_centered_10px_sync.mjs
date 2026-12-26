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
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224b_local_verify'));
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
      '#hud6a-tc', '#hud6a-compass', '#hud6a-cam-dock', '#hud6a-tr', '#hud6a-minimap',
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

async function probeTopAndBottomSync(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const expectedCenterX = vw * 0.5;

    const stack = document.getElementById('hud6a-top-stack');
    const tc = document.getElementById('hud6a-tc');
    const compass = document.getElementById('hud6a-compass');
    const dock = document.getElementById('hud6a-cam-dock');
    const unitCard = document.getElementById('hud6a-unit-card');
    const firstTile = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile');
    const bc = document.getElementById('hud6a-bc');
    const strip = document.getElementById('hud6a-squad-strip');

    const stackCs = stack ? getComputedStyle(stack) : null;
    const tcRect = tc?.getBoundingClientRect();
    const compRect = compass?.getBoundingClientRect();
    const dockRect = dock?.getBoundingClientRect();
    const ucRect = unitCard?.getBoundingClientRect();
    const tileRect = firstTile?.getBoundingClientRect();

    const centerOf = (r) => r ? +((r.left + r.right) * 0.5).toFixed(2) : -1;
    const topForcesBarTopPx = tcRect ? +tcRect.top.toFixed(2) : -1;
    const bottomHudGapPx = tileRect ? +(vh - tileRect.bottom).toFixed(2) : (ucRect ? +(vh - ucRect.bottom).toFixed(2) : -1);

    const gap1 = (tcRect && compRect) ? +(compRect.top - tcRect.bottom).toFixed(2) : -1;
    const gap2 = (compRect && dockRect) ? +(dockRect.top - compRect.bottom).toFixed(2) : -1;

    // Click pass-through left and right of #hud6a-tc
    const checkHit = (x, y) => {
      const hit = document.elementFromPoint(x, y);
      return Boolean(hit && (hit.tagName === 'CANVAS' || hit.id === 'game-canvas' || hit.id === 'game-canvas-3d' || hit.id === 'canvas-wrap'));
    };
    const sidePassLeft = tcRect ? checkHit(tcRect.left - 32, tcRect.top + tcRect.height * 0.5) : false;
    const sidePassRight = tcRect ? checkHit(tcRect.right + 32, tcRect.top + tcRect.height * 0.5) : false;

    const hudRoot = document.getElementById('hud-6a');
    const afterCs = hudRoot ? getComputedStyle(hudRoot, '::after') : null;
    const afterPresent = Boolean(
      afterCs && afterCs.content !== 'none' && afterCs.content !== 'normal' && afterCs.display !== 'none' && parseFloat(afterCs.height) > 1
    );

    return {
      vw,
      vh,
      expectedCenterX,
      topStackBgColor: stackCs?.backgroundColor || '',
      topStackPointerEvents: stackCs?.pointerEvents || '',
      topForcesBarTopPx,
      bottomHudGapPx,
      topBottomSyncDiffPx: +Math.abs(topForcesBarTopPx - bottomHudGapPx).toFixed(2),
      forcesBarCenterX: centerOf(tcRect),
      sectorBarCenterX: centerOf(compRect),
      cameraDockCenterX: centerOf(dockRect),
      gapTcToCompassPx: gap1,
      gapCompassToDockPx: gap2,
      topSideClickPassThrough: sidePassLeft && sidePassRight,
      bottomBarBgColor: bc ? getComputedStyle(bc).backgroundColor : '',
      rosterContainerBgColor: strip ? getComputedStyle(strip).backgroundColor : '',
      bottomBarWidthFullWidthFill: afterPresent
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

    // 1. Measure p95 first, then probe 1080p Overview top/bottom sync & regressions
    const ovP95 = await measureFrameStats(page, 60);
    const sync1080 = await probeTopAndBottomSync(page);
    const ov1080 = await measureHudOverlaps(page);
    const badgeProbe = await probeBadgeBordersAndPixels(page);
    const rosterHpBars = await page.evaluate(() => document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length);
    const minimapHasHeader = await page.evaluate(() => Boolean(document.querySelector('#hud6a-minimap .hud6a-minimap-hdr, #hud6a-minimap-lbl')));
    const hqDiag = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state));

    report.metrics.topForcesBarTopPx = sync1080.topForcesBarTopPx;
    report.metrics.bottomHudGapPx = sync1080.bottomHudGapPx;
    report.metrics.topBottomSyncDiffPx = sync1080.topBottomSyncDiffPx;
    report.metrics.forcesBarCenterX_1080p = sync1080.forcesBarCenterX;
    report.metrics.sectorBarCenterX_1080p = sync1080.sectorBarCenterX;
    report.metrics.cameraDockCenterX_1080p = sync1080.cameraDockCenterX;
    report.metrics.verticalRowGapPx = [sync1080.gapTcToCompassPx, sync1080.gapCompassToDockPx];
    report.metrics.topStackBgColor = sync1080.topStackBgColor;
    report.metrics.topSideClickPassThrough = sync1080.topSideClickPassThrough;
    report.metrics.bottomBarBgColor = sync1080.bottomBarBgColor;
    report.metrics.rosterContainerBgColor = sync1080.rosterContainerBgColor;
    report.metrics.minimapHeaderVisible = minimapHasHeader;
    report.metrics.leftWhiteStripeDrawCallsCount = badgeProbe.leftWhiteStripeDrawCallsCount;
    report.metrics.mapOverheadHpBarsDrawnCount = badgeProbe.mapOverheadHpBarsDrawnCount;
    report.metrics.rosterBottomHpBarsCount = rosterHpBars;
    report.metrics.hqOuterWidthXM = hqDiag?.hqOuterWidthXM ?? 99;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;

    assertCheck(sync1080.topForcesBarTopPx >= 9.0 && sync1080.topForcesBarTopPx <= 11.0, `topForcesBarTopPx=${sync1080.topForcesBarTopPx}`);
    assertCheck(sync1080.bottomHudGapPx >= 9.0 && sync1080.bottomHudGapPx <= 11.0, `bottomHudGapPx=${sync1080.bottomHudGapPx}`);
    assertCheck(sync1080.topBottomSyncDiffPx <= 1.0, `topBottomSyncDiffPx=${sync1080.topBottomSyncDiffPx} > 1.0`);
    assertCheck(Math.abs(sync1080.forcesBarCenterX - 960.0) <= 1.0, `forcesBarCenterX_1080p=${sync1080.forcesBarCenterX}`);
    assertCheck(Math.abs(sync1080.sectorBarCenterX - 960.0) <= 1.0, `sectorBarCenterX_1080p=${sync1080.sectorBarCenterX}`);
    assertCheck(Math.abs(sync1080.cameraDockCenterX - 960.0) <= 1.0, `cameraDockCenterX_1080p=${sync1080.cameraDockCenterX}`);
    assertCheck(sync1080.gapTcToCompassPx >= 3.0 && sync1080.gapTcToCompassPx <= 7.0, `gapTcToCompassPx=${sync1080.gapTcToCompassPx}`);
    assertCheck(sync1080.gapCompassToDockPx >= 3.0 && sync1080.gapCompassToDockPx <= 7.0, `gapCompassToDockPx=${sync1080.gapCompassToDockPx}`);
    assertCheck(sync1080.topStackBgColor === 'rgba(0, 0, 0, 0)', `topStackBgColor=${sync1080.topStackBgColor}`);
    assertCheck(sync1080.topSideClickPassThrough === true, 'topSideClickPassThrough=false');
    assertCheck(sync1080.bottomBarBgColor === 'rgba(0, 0, 0, 0)' && sync1080.rosterContainerBgColor === 'rgba(0, 0, 0, 0)' && !sync1080.bottomBarWidthFullWidthFill, '224a floating bottom HUD regression');
    assertCheck(minimapHasHeader === false, '223z minimap header regression');
    assertCheck(badgeProbe.leftWhiteStripeDrawCallsCount === 0 && badgeProbe.maxLeftVsOther3EdgesLumaDiff <= 4.0 && badgeProbe.all4GreyBorderSidesPresentCount === 14, '223y badge border regression');
    assertCheck(badgeProbe.mapOverheadHpBarsDrawnCount === 0 && rosterHpBars === 13, '223x HP bar regression');
    assertCheck((hqDiag?.hqOuterWidthXM ?? 99) <= 1.82, '223v HQ width regression');
    assertCheck(ovP95.p95FrameMs <= 17.0, `overviewP95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '224b_gh_live_1_overview_synced_10px_top_and_bottom_hud_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;
    }

    // 2. Check 1280x720 Overview centering, 10px sync & Shot 2
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const sync720 = await probeTopAndBottomSync(page);
    const ov720 = await measureHudOverlaps(page);
    report.metrics.topForcesBarTop720pPx = sync720.topForcesBarTopPx;
    report.metrics.bottomHudGap720pPx = sync720.bottomHudGapPx;
    report.metrics.forcesBarCenterX_720p = sync720.forcesBarCenterX;
    report.metrics.sectorBarCenterX_720p = sync720.sectorBarCenterX;
    report.metrics.cameraDockCenterX_720p = sync720.cameraDockCenterX;
    report.metrics.hudOverlaps720p = ov720.overlaps;

    assertCheck(sync720.topForcesBarTopPx >= 9.0 && sync720.topForcesBarTopPx <= 11.0, `720p topForcesBarTopPx=${sync720.topForcesBarTopPx}`);
    assertCheck(sync720.bottomHudGapPx >= 9.0 && sync720.bottomHudGapPx <= 11.0, `720p bottomHudGapPx=${sync720.bottomHudGapPx}`);
    assertCheck(sync720.topBottomSyncDiffPx <= 1.0, `720p topBottomSyncDiffPx=${sync720.topBottomSyncDiffPx}`);
    assertCheck(Math.abs(sync720.forcesBarCenterX - 640.0) <= 1.0, `forcesBarCenterX_720p=${sync720.forcesBarCenterX}`);
    assertCheck(Math.abs(sync720.sectorBarCenterX - 640.0) <= 1.0, `sectorBarCenterX_720p=${sync720.sectorBarCenterX}`);
    assertCheck(Math.abs(sync720.cameraDockCenterX - 640.0) <= 1.0, `cameraDockCenterX_720p=${sync720.cameraDockCenterX}`);
    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot2 = path.join(OUT_DIR, '224b_gh_live_2_overview_720p_centered_top_stack_clearance_720p.png');
      await page.screenshot({ path: shot2, type: 'png' });
      report.screenshots.shot2 = shot2;
    }

    // 3. Back to 1920x1080 -> SquadCam transition, sync check & Shot 3
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(250);
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], droppedTarp: 0, done: false };
      window.__gz224bCamRec = rec;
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
    await page.waitForFunction(() => Boolean(window.__gz224bCamRec?.done), null, { timeout: 8000 });
    const camStats = await page.evaluate(() => {
      const rec = window.__gz224bCamRec;
      delete window.__gz224bCamRec;
      const f = rec.frames;
      const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      let tail = 0;
      for (let i = 1; i < f.length; i++) {
        if (f[i].elapsedMs > 390 && dist3(f[i].eye, f[i - 1].eye) > 0.0001) tail++;
      }
      return { crawlingTailFramesCount: tail, droppedBlueTarpFrames: rec.droppedTarp };
    });
    const sqSync = await probeTopAndBottomSync(page);
    const sqP95 = await measureFrameStats(page, 55);

    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '224b_gh_live_3_squadcam_synced_top_and_bottom_hud_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots.shot3 = shot3;
    }

    report.metrics.squadCamTopForcesBarTopPx = sqSync.topForcesBarTopPx;
    report.metrics.squadCamBottomHudGapPx = sqSync.bottomHudGapPx;
    report.metrics.crawlingTailFramesCount = camStats.crawlingTailFramesCount;
    report.metrics.droppedBlueTarpFrames = camStats.droppedBlueTarpFrames;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(sqSync.topBottomSyncDiffPx <= 1.0, `SquadCam topBottomSyncDiffPx=${sqSync.topBottomSyncDiffPx}`);
    assertCheck(Math.abs(sqSync.forcesBarCenterX - 960.0) <= 1.0, `SquadCam forcesBarCenterX=${sqSync.forcesBarCenterX}`);
    assertCheck(Math.abs(sqSync.cameraDockCenterX - 960.0) <= 1.0, `SquadCam cameraDockCenterX=${sqSync.cameraDockCenterX}`);
    assertCheck(camStats.crawlingTailFramesCount === 0, `crawlingTailFramesCount=${camStats.crawlingTailFramesCount}`);
    assertCheck(camStats.droppedBlueTarpFrames === 0, `droppedBlueTarpFrames=${camStats.droppedBlueTarpFrames}`);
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

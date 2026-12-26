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
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224c_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_LIVE_SHOTS = hasFlag('--capture-live-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(12).sort((a, b) => a - b);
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

async function probeRosterCallsignsDom(page) {
  return page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    let dotElements = 0;
    let maxOffsetPx = 0;
    let clippedOrWrapped = 0;
    const details = [];

    for (const card of cards) {
      const top = card.querySelector('.hud6a-bp-top');
      const cs = card.querySelector('.hud6a-bp-cs');
      const dots = card.querySelectorAll('.hud6a-bp-ap-dot');
      dotElements += dots.length;
      if (top) {
        if (top.children.length > 1) dotElements += (top.children.length - 1);
        for (const el of [top, cs].filter(Boolean)) {
          for (const pseudo of ['::before', '::after']) {
            const ps = getComputedStyle(el, pseudo);
            if (ps.content && ps.content !== 'none' && ps.content !== 'normal' && ps.display !== 'none') {
              dotElements++;
            }
          }
        }
      }
      if (!cs) continue;
      const cardRect = card.getBoundingClientRect();
      let textRect = cs.getBoundingClientRect();
      if (cs.firstChild && cs.firstChild.nodeType === Node.TEXT_NODE) {
        const range = document.createRange();
        range.selectNodeContents(cs.firstChild);
        const rr = range.getBoundingClientRect();
        if (rr.width > 0) textRect = rr;
      }
      const cardMid = (cardRect.left + cardRect.right) * 0.5;
      const textMid = (textRect.left + textRect.right) * 0.5;
      const off = Math.abs(textMid - cardMid);
      if (off > maxOffsetPx) maxOffsetPx = off;
      const clipped = textRect.left < cardRect.left + 1.0 || textRect.right > cardRect.right - 1.0 || textRect.height > 16.0;
      if (clipped) clippedOrWrapped++;
      const topRect = top ? top.getBoundingClientRect() : textRect;
      details.push({
        text: (cs.textContent || '').trim(),
        off: +off.toFixed(2),
        cardLeft: cardRect.left,
        cardTop: cardRect.top,
        cardRight: cardRect.right,
        cardBottom: cardRect.bottom,
        topTop: topRect.top,
        topBottom: topRect.bottom,
        textLeft: textRect.left,
        textTop: textRect.top,
        textRight: textRect.right,
        textBottom: textRect.bottom,
        clipped
      });
    }
    return {
      cardsCount: cards.length,
      rosterHeaderDotElementsCount: dotElements,
      maxCallsignCenterOffsetPx: +maxOffsetPx.toFixed(2),
      clippedOrWrappedCallsignsCount: clippedOrWrapped,
      details
    };
  });
}

async function probeRosterHeaderColoredDotPixels(page, details) {
  const stripBox = await page.locator('#hud6a-squad-strip').boundingBox();
  if (!stripBox) return { coloredDotPixelsCount: -1 };
  const clip = {
    x: Math.max(0, Math.floor(stripBox.x)),
    y: Math.max(0, Math.floor(stripBox.y)),
    width: Math.ceil(stripBox.width),
    height: Math.ceil(stripBox.height)
  };
  const pngBuf = await page.screenshot({ type: 'png', clip });
  const b64 = pngBuf.toString('base64');

  return page.evaluate(({ b64Data, clipRect, cardDetails }) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = img.width;
      cv.height = img.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let coloredDotPixels = 0;
      const sampleHits = [];
      for (const d of cardDetails) {
        const y0 = Math.max(0, Math.ceil(d.topTop - clipRect.y));
        const y1 = Math.min(cv.height - 1, Math.floor(d.topBottom - clipRect.y) - 1);
        const regions = [
          // Left of callsign strictly inside .hud6a-bp-top header band (skip 2px selected border + 2px AA)
          [Math.ceil(d.cardLeft - clipRect.x) + 4, Math.floor(d.textLeft - clipRect.x) - 3],
          // Right of callsign strictly inside .hud6a-bp-top header band (skip 2px selected border + 2px AA)
          [Math.ceil(d.textRight - clipRect.x) + 3, Math.floor(d.cardRight - clipRect.x) - 4]
        ];
        for (const [rx0, rx1] of regions) {
          const x0 = Math.max(0, rx0);
          const x1 = Math.min(cv.width - 1, rx1);
          if (x1 <= x0) continue;
          for (let py = y0; py <= y1; py++) {
            for (let px = x0; px <= x1; px++) {
              const idx = (py * cv.width + px) * 4;
              const r = data[idx], g = data[idx + 1], b = data[idx + 2];
              const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
              const chroma = Math.max(r, g, b) - Math.min(r, g, b);
              // Background is dark #0B1018 (~luma 16) + subtle grid (~luma 28) + selected card inset glow (~luma 48, chroma 45).
              // Any real dot (#60A5FA blue luma=154/chroma=154, #F5B942 amber luma=194/chroma=179, grey dot luma=114) has luma > 95 or (chroma > 65 && luma > 60).
              if (luma > 95 || (chroma > 65 && luma > 60)) {
                coloredDotPixels++;
                if (sampleHits.length < 6) sampleHits.push({ card: d.text, px, py, r, g, b, luma: +luma.toFixed(1) });
              }
            }
          }
        }
      }
      resolve({ coloredDotPixelsCount: coloredDotPixels, sampleHits });
    };
    img.src = `data:image/png;base64,${b64Data}`;
  }), { b64Data: b64, clipRect: clip, cardDetails: details });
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

    // 1. Measure Overview p95 first
    const ovP95 = await measureFrameStats(page, 60);

    // 2. RU @ 1080p: DOM + Pixel check of all 13 roster cards
    const ru1080 = await probeRosterCallsignsDom(page);
    const ruPix = await probeRosterHeaderColoredDotPixels(page, ru1080.details);

    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '224c_gh_live_1_overview_clean_centered_roster_callsigns_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;

      const stripBox = await page.locator('#hud6a-squad-strip').boundingBox();
      const shot2 = path.join(OUT_DIR, '224c_gh_live_2_roster_closeup_crop_all_13_cards_centered_no_dots.png');
      await page.screenshot({
        path: shot2,
        type: 'png',
        clip: {
          x: Math.max(0, Math.floor(stripBox.x + 20)),
          y: Math.max(0, Math.floor(stripBox.y - 12)),
          width: Math.min(1920 - Math.floor(stripBox.x + 20), Math.ceil(stripBox.width - 40)),
          height: Math.min(1080 - Math.floor(stripBox.y - 12), Math.ceil(stripBox.height + 22))
        }
      });
      report.screenshots.shot2 = shot2;
    }

    // 3. EN @ 1080p: switch to EN and verify centering & zero dots
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.lang = 'en';
      loop.ui.lang = 'en';
      loop.ui.updateHud(loop.state, loop.uiState);
    });
    await sleep(120);
    const en1080 = await probeRosterCallsignsDom(page);
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.lang = 'ru';
      loop.ui.lang = 'ru';
      loop.ui.updateHud(loop.state, loop.uiState);
    });
    await sleep(120);

    // 4. Regression checks at 1080p (224b top stack, 224a bottom HUD, 223z minimap, 223y/x badges, 223v HQ)
    const reg1080 = await page.evaluate(() => {
      const vh = window.innerHeight;
      const tc = document.getElementById('hud6a-tc');
      const tcR = tc?.getBoundingClientRect();
      const firstTile = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile');
      const tR = firstTile?.getBoundingClientRect();
      const topPips = document.querySelectorAll('#hud6a-tc .hud6a-tc-pip').length;
      const bc = document.getElementById('hud6a-bc');
      const strip = document.getElementById('hud6a-squad-strip');
      const rosterHp = document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length;
      const mmHdr = Boolean(document.querySelector('#hud6a-minimap .hud6a-minimap-hdr, #hud6a-minimap-lbl'));
      const mStats = window.__gzLoop.renderer._lastUnitMarkerStats || {};
      const hqDiag = window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state);
      return {
        topForcesBarTopPx: tcR ? +tcR.top.toFixed(2) : -1,
        forcesBarCenterX_1080p: tcR ? +((tcR.left + tcR.right) * 0.5).toFixed(2) : -1,
        topForcesPipsCount: topPips,
        bottomHudGapPx: tR ? +(vh - tR.bottom).toFixed(2) : -1,
        bottomBarBgColor: bc ? getComputedStyle(bc).backgroundColor : '',
        rosterContainerBgColor: strip ? getComputedStyle(strip).backgroundColor : '',
        rosterBottomHpBarsCount: rosterHp,
        minimapHeaderVisible: mmHdr,
        leftWhiteStripeDrawCallsCount: mStats.leftWhiteStripeDrawCallsCount || 0,
        mapOverheadHpBarsDrawnCount: mStats.mapOverheadHpBarsDrawnCount || 0,
        hqOuterWidthXM: hqDiag?.hqOuterWidthXM ?? 99
      };
    });
    const ov1080 = await measureHudOverlaps(page);

    // 5. Spent AP + Defend mode check + Shot 3
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player');
      const sht1 = allies[0];
      const sht2 = allies.find((u) => u.uid === s.selectedUnitId) || allies[1];
      const sht3 = allies[2];
      if (sht1) sht1.ap = 0; // exhausted (0 AP)
      if (sht2) { sht2.ap = Math.max(1, sht2.ap - 2); sht2.entrenched = true; } // defending + partial AP
      if (sht3) sht3.ap = Math.max(1, sht3.ap - 1);
      loop.ui.updateHud(s, loop.uiState);
    });
    await sleep(180);
    const spentDefDom = await probeRosterCallsignsDom(page);
    const spentDefPix = await probeRosterHeaderColoredDotPixels(page, spentDefDom.details);

    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '224c_gh_live_3_spent_ap_and_defend_roster_clean_centered_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots.shot3 = shot3;
    }

    // 6. 1280x720 check (centering, zero dots, zero overlaps)
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
    const ru720 = await probeRosterCallsignsDom(page);
    const ov720 = await measureHudOverlaps(page);

    // 7. Back to 1920x1080 -> SquadCam transition check
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(220);
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], done: false };
      window.__gz224cCamRec = rec;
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
          if (rec.frames.length >= 45) {
            rec.done = true;
            r3d.render = orig;
          }
        }
        return res;
      };
    });
    await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);
    await page.waitForFunction(() => Boolean(window.__gz224cCamRec?.done), null, { timeout: 8000 });
    const crawlingTailFramesCount = await page.evaluate(() => {
      const rec = window.__gz224cCamRec;
      delete window.__gz224cCamRec;
      const f = rec.frames;
      let tail = 0;
      for (let i = 1; i < f.length; i++) {
        if (f[i].elapsedMs > 390 && Math.hypot(f[i].eye[0] - f[i - 1].eye[0], f[i].eye[1] - f[i - 1].eye[1], f[i].eye[2] - f[i - 1].eye[2]) > 0.0001) tail++;
      }
      return tail;
    });
    const sqP95 = await measureFrameStats(page, 55);

    const totalDotElements = ru1080.rosterHeaderDotElementsCount + en1080.rosterHeaderDotElementsCount + spentDefDom.rosterHeaderDotElementsCount + ru720.rosterHeaderDotElementsCount;
    const totalColoredDotPx = ruPix.coloredDotPixelsCount + spentDefPix.coloredDotPixelsCount;
    const totalClipped = ru1080.clippedOrWrappedCallsignsCount + en1080.clippedOrWrappedCallsignsCount + ru720.clippedOrWrappedCallsignsCount;

    report.metrics.rosterHeaderDotElementsCount = totalDotElements;
    report.metrics.rosterHeaderColoredDotPixelsCount = totalColoredDotPx;
    report.metrics.maxCallsignCenterOffsetPx_RU = ru1080.maxCallsignCenterOffsetPx;
    report.metrics.maxCallsignCenterOffsetPx_EN = en1080.maxCallsignCenterOffsetPx;
    report.metrics.maxCallsignCenterOffsetPx_720p = ru720.maxCallsignCenterOffsetPx;
    report.metrics.clippedOrWrappedCallsignsCount = totalClipped;
    report.metrics.topForcesBarTopPx = reg1080.topForcesBarTopPx;
    report.metrics.forcesBarCenterX_1080p = reg1080.forcesBarCenterX_1080p;
    report.metrics.topForcesPipsCount = reg1080.topForcesPipsCount;
    report.metrics.bottomHudGapPx = reg1080.bottomHudGapPx;
    report.metrics.rosterBottomHpBarsCount = reg1080.rosterBottomHpBarsCount;
    report.metrics.leftWhiteStripeDrawCallsCount = reg1080.leftWhiteStripeDrawCallsCount;
    report.metrics.mapOverheadHpBarsDrawnCount = reg1080.mapOverheadHpBarsDrawnCount;
    report.metrics.crawlingTailFramesCount = crawlingTailFramesCount;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(ru1080.cardsCount === 13, `cardsCount=${ru1080.cardsCount} !== 13`);
    assertCheck(totalDotElements === 0, `rosterHeaderDotElementsCount=${totalDotElements} !== 0`);
    assertCheck(totalColoredDotPx === 0, `rosterHeaderColoredDotPixelsCount=${totalColoredDotPx} !== 0 (${JSON.stringify(ruPix.sampleHits)})`);
    assertCheck(ru1080.maxCallsignCenterOffsetPx <= 1.0, `maxCallsignCenterOffsetPx_RU=${ru1080.maxCallsignCenterOffsetPx}`);
    assertCheck(en1080.maxCallsignCenterOffsetPx <= 1.0, `maxCallsignCenterOffsetPx_EN=${en1080.maxCallsignCenterOffsetPx}`);
    assertCheck(ru720.maxCallsignCenterOffsetPx <= 1.0, `maxCallsignCenterOffsetPx_720p=${ru720.maxCallsignCenterOffsetPx}`);
    assertCheck(totalClipped === 0, `clippedOrWrappedCallsignsCount=${totalClipped}`);
    assertCheck(reg1080.topForcesPipsCount >= 16, `topForcesPipsCount=${reg1080.topForcesPipsCount}`);
    assertCheck(reg1080.topForcesBarTopPx >= 9.0 && reg1080.topForcesBarTopPx <= 11.0, `topForcesBarTopPx=${reg1080.topForcesBarTopPx}`);
    assertCheck(Math.abs(reg1080.forcesBarCenterX_1080p - 960.0) <= 1.0, `forcesBarCenterX_1080p=${reg1080.forcesBarCenterX_1080p}`);
    assertCheck(reg1080.bottomHudGapPx >= 9.0 && reg1080.bottomHudGapPx <= 11.0, `bottomHudGapPx=${reg1080.bottomHudGapPx}`);
    assertCheck(reg1080.bottomBarBgColor === 'rgba(0, 0, 0, 0)' && reg1080.rosterContainerBgColor === 'rgba(0, 0, 0, 0)', '224a bottom HUD regression');
    assertCheck(reg1080.rosterBottomHpBarsCount === 13, `rosterBottomHpBarsCount=${reg1080.rosterBottomHpBarsCount}`);
    assertCheck(reg1080.minimapHeaderVisible === false, '223z minimap regression');
    assertCheck(reg1080.leftWhiteStripeDrawCallsCount === 0, '223y left stripe regression');
    assertCheck(reg1080.mapOverheadHpBarsDrawnCount === 0, '223x overhead HP bar regression');
    assertCheck(reg1080.hqOuterWidthXM <= 1.82, '223v HQ regression');
    assertCheck(crawlingTailFramesCount === 0, `crawlingTailFramesCount=${crawlingTailFramesCount}`);
    assertCheck(ovP95.p95FrameMs <= 17.0, `overviewP95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `squadCamP95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);
    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);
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

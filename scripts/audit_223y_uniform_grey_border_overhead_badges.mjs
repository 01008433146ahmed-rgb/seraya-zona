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
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223y_local_verify'));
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
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-minimap',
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

/**
 * Intercepts Canvas2D commands during `_render3dProjectedHud` to:
 * 1) verify leftWhiteStripeDrawCallsCount === 0 and mapOverheadHpBarsDrawnCount === 0;
 * 2) capture exact screen rects of all 28x25 allied + HQ overhead map badges;
 * 3) sample real getImageData pixels along all 4 border edges (left/top/right/bottom)
 *    and compute inner glyph horizontal centering for symmetric badges.
 */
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
        if (!uniq.some((u) => Math.hypot(u.x - br.x, u.y - br.y) < 4)) {
          uniq.push(br);
        }
      }

      let maxLeftVsOther3EdgesLumaDiff = 0;
      let leftEdgePeakLuma = 0;
      let all4GreyBorderSidesPresentCount = 0;
      const sampleDetails = [];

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

        const sampleSpan = (pts) => {
          const vals = [];
          let peak = 0;
          for (const [px, py] of pts) {
            const l = pxLuma(img, rw, Math.max(0, Math.min(rw - 1, px)), Math.max(0, Math.min(rh - 1, py)));
            vals.push(l);
            if (l > peak) peak = l;
          }
          vals.sort((a, b) => a - b);
          const med = vals.length > 0 ? vals[Math.floor(vals.length * 0.5)] : 0;
          return { mean: med, peak };
        };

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
          let peak = 0;
          for (const [pA, pB] of pairs) {
            const lA = pxLuma(img, rw, Math.max(0, Math.min(rw - 1, pA[0])), Math.max(0, Math.min(rh - 1, pA[1])));
            const lB = pxLuma(img, rw, Math.max(0, Math.min(rw - 1, pB[0])), Math.max(0, Math.min(rh - 1, pB[1])));
            const l = Math.max(lA, lB);
            vals.push(l);
            if (l > peak) peak = l;
          }
          vals.sort((a, b) => a - b);
          const med = vals.length > 0 ? vals[Math.floor(vals.length * 0.5)] : 0;
          return { mean: med, peak };
        };
        const leftInnerPts = [];
        for (let py = 5; py <= yMax - 5; py++) {
          leftInnerPts.push([1, py], [2, py]);
        }

        const L = sampleEdge(leftPts);
        const LI = sampleSpan(leftInnerPts);
        const R = sampleEdge(rightPts);
        const T = sampleEdge(topPts);
        const B = sampleEdge(botPts);

        const other3Mean = (R.mean + T.mean + B.mean) / 3;
        const diff = Math.abs(L.mean - other3Mean);
        if (diff > maxLeftVsOther3EdgesLumaDiff) maxLeftVsOther3EdgesLumaDiff = diff;
        const peakLeft = Math.max(L.peak, LI.peak);
        if (peakLeft > leftEdgePeakLuma) leftEdgePeakLuma = peakLeft;

        if (L.mean > 22 && R.mean > 22 && T.mean > 22 && B.mean > 22) {
          all4GreyBorderSidesPresentCount++;
        }

        let minGx = rw, maxGx = 0;
        for (let py = 4; py <= yMax - 4; py++) {
          for (let px = 4; px <= xMax - 4; px++) {
            if (pxLuma(img, rw, px, py) > 130) {
              if (px < minGx) minGx = px;
              if (px > maxGx) maxGx = px;
            }
          }
        }
        let symOff = 0;
        if (maxGx > minGx) {
          const glyphMid = (minGx + maxGx) * 0.5;
          const badgeMid = xMax * 0.5;
          symOff = Math.abs(glyphMid - badgeMid);
        }
        sampleDetails.push({
          rx, ry,
          L: +L.mean.toFixed(1), R: +R.mean.toFixed(1), T: +T.mean.toFixed(1), B: +B.mean.toFixed(1),
          peakLeft: +peakLeft.toFixed(1),
          diff: +diff.toFixed(2),
          symOff: +symOff.toFixed(2)
        });
      }

      const sortedSym = sampleDetails.map((d) => d.symOff).sort((a, b) => a - b);
      const symmetricGlyphMedianOffsetPx = sortedSym.length > 0 ? sortedSym[Math.floor(sortedSym.length * 0.5)] : 0;
      const stats = rend._lastUnitMarkerStats || {};
      sampleDetails.sort((a, b) => b.diff - a.diff);
      resolve({
        badgesFoundCount: uniq.length,
        leftWhiteStripeDrawCallsCount: leftWhiteStripeCalls + (stats.leftWhiteStripeDrawCallsCount || 0),
        mapOverheadHpBarsDrawnCount: hpBarCalls + (stats.mapOverheadHpBarsDrawnCount || 0),
        maxLeftVsOther3EdgesLumaDiff: +maxLeftVsOther3EdgesLumaDiff.toFixed(2),
        leftEdgePeakLuma: +leftEdgePeakLuma.toFixed(2),
        all4GreyBorderSidesPresentCount,
        glyphHorizontalOffsetFromBadgeCenterPx: +symmetricGlyphMedianOffsetPx.toFixed(2),
        sampleDetails: sampleDetails.slice(0, 5)
      });
      return res;
    };
    ctx.beginPath = function () {
      if (capturing) {
        pathMinX = Infinity; pathMinY = Infinity; pathMaxX = -Infinity; pathMaxY = -Infinity;
      }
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
        // Allied/HQ overhead map square badge border (27x24 pixel-centered inside 28x25 plaque)
        if (Math.abs(w - 27) < 1.5 && Math.abs(h - 24) < 1.5) {
          badgeRects.push({
            x: pathMinX,
            y: pathMinY,
            w: pathMaxX - pathMinX,
            h: pathMaxY - pathMinY,
            strokeStyle: String(ctx.strokeStyle)
          });
        }
      }
      return origStroke(...sArgs);
    };
    ctx.fillRect = function (x, y, w, h) {
      if (capturing) {
        const aw = Math.abs(w);
        const ah = Math.abs(h);
        // Left vertical accent stripe was 2.0 x 21.4 px
        if (aw >= 1.2 && aw <= 4.0 && ah >= 14.0 && ah <= 26.0) {
          leftWhiteStripeCalls++;
        }
        // Horizontal overhead HP bar was 18..30 x 2..7 px
        if (aw >= 14.0 && aw <= 34.0 && ah >= 1.5 && ah <= 7.5) {
          hpBarCalls++;
        }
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
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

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

    // 1. Overview (all 14 badges: 13 squads + HQ)
    const ovProbe = await probeBadgeBordersAndPixels(page);
    report.metrics.leftWhiteStripeDrawCallsCount = ovProbe.leftWhiteStripeDrawCallsCount;
    report.metrics.maxLeftVsOther3EdgesLumaDiff = ovProbe.maxLeftVsOther3EdgesLumaDiff;
    report.metrics.leftEdgePeakLuma = ovProbe.leftEdgePeakLuma;
    report.metrics.all4GreyBorderSidesPresentCount = ovProbe.all4GreyBorderSidesPresentCount;
    report.metrics.glyphHorizontalOffsetFromBadgeCenterPx = ovProbe.glyphHorizontalOffsetFromBadgeCenterPx;
    report.metrics.mapOverheadHpBarsDrawnCount = ovProbe.mapOverheadHpBarsDrawnCount;

    assertCheck(ovProbe.leftWhiteStripeDrawCallsCount === 0, `leftWhiteStripeDrawCallsCount=${ovProbe.leftWhiteStripeDrawCallsCount} !== 0`);
    assertCheck(ovProbe.maxLeftVsOther3EdgesLumaDiff <= 4.0, `maxLeftVsOther3EdgesLumaDiff=${ovProbe.maxLeftVsOther3EdgesLumaDiff} > 4.0 (${JSON.stringify(ovProbe.sampleDetails)})`);
    assertCheck(ovProbe.leftEdgePeakLuma < 175, `leftEdgePeakLuma=${ovProbe.leftEdgePeakLuma} >= 175`);
    assertCheck(ovProbe.all4GreyBorderSidesPresentCount === 14, `all4GreyBorderSidesPresentCount=${ovProbe.all4GreyBorderSidesPresentCount} !== 14`);
    assertCheck(ovProbe.glyphHorizontalOffsetFromBadgeCenterPx <= 0.75, `glyphHorizontalOffsetFromBadgeCenterPx=${ovProbe.glyphHorizontalOffsetFromBadgeCenterPx} > 0.75`);
    assertCheck(ovProbe.mapOverheadHpBarsDrawnCount === 0, `mapOverheadHpBarsDrawnCount=${ovProbe.mapOverheadHpBarsDrawnCount} !== 0`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '223y_gh_live_1_overview_all_unit_badges_uniform_4sided_grey_frame_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;
    }

    // 2. Close zoom 12.5m on selected ШТ-2 + neighbors (ТНК-2, ШТАБ, МН-1)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      if (r3d?.camera) {
        r3d.camera.setUserCameraDistance?.(12.5);
        r3d.camera.distance = 12.5;
        r3d.camera.goalDistance = 12.5;
        r3d._syncOverviewAnchorFromCurrentCamera?.(true);
        if (r3d._overviewSpring) {
          const sp = r3d._overviewSpring;
          sp.goalAx = sp.ax; sp.goalAy = sp.ay; sp.goalAz = sp.az;
          sp.goalDist = sp.dist; sp.goalPitch = sp.pitch; sp.goalYaw = sp.yaw;
          sp.vx = sp.vy = sp.vz = sp.vDist = sp.vPitch = sp.vYaw = 0;
        }
        r3d.camera.update(0, r3d.viewW || 1920, r3d.viewH || 1080);
      }
    });
    await sleep(300);
    const closeProbe = await probeBadgeBordersAndPixels(page);
    assertCheck(closeProbe.leftWhiteStripeDrawCallsCount === 0, `closeZoom leftWhiteStripeDrawCallsCount=${closeProbe.leftWhiteStripeDrawCallsCount} !== 0`);
    assertCheck(closeProbe.maxLeftVsOther3EdgesLumaDiff <= 4.0, `closeZoom maxLeftVsOther3EdgesLumaDiff=${closeProbe.maxLeftVsOther3EdgesLumaDiff} > 4.0 (${JSON.stringify(closeProbe.sampleDetails)})`);
    assertCheck(closeProbe.leftEdgePeakLuma < 175, `closeZoom leftEdgePeakLuma=${closeProbe.leftEdgePeakLuma} >= 175`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot2 = path.join(OUT_DIR, '223y_gh_live_2_close_zoom_selected_and_unselected_badges_clean_grey_border_1080p.png');
      await page.screenshot({ path: shot2, type: 'png' });
      report.screenshots.shot2 = shot2;
    }

    // 3. Defend mode on ШТ-2 + Hover on ТНК-2
    const tnk2Pt = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const sel = s.units.find((u) => u && u.alive && u.uid === s.selectedUnitId);
      if (sel) sel.entrenched = true;
      const tanks = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const tnk2 = tanks[1] || tanks[0];
      loop.ui.updateHud(s, loop.uiState);
      if (!tnk2) return null;
      const scr = r3d.projectTileToScreen(s, tnk2.x, tnk2.y, 0.3);
      const rect = r3d.canvas.getBoundingClientRect();
      return scr ? { x: rect.left + scr.x, y: rect.top + scr.y } : null;
    });
    if (tnk2Pt) {
      await page.mouse.move(tnk2Pt.x, tnk2Pt.y);
      await sleep(180);
    }
    const defHovProbe = await probeBadgeBordersAndPixels(page);
    report.metrics.defendHoverLeftStripeCalls = defHovProbe.leftWhiteStripeDrawCallsCount;
    report.metrics.defendHoverMaxLumaDiff = defHovProbe.maxLeftVsOther3EdgesLumaDiff;
    report.metrics.defendHoverLeftPeakLuma = defHovProbe.leftEdgePeakLuma;
    assertCheck(defHovProbe.leftWhiteStripeDrawCallsCount === 0, `defend/hover leftWhiteStripeDrawCallsCount=${defHovProbe.leftWhiteStripeDrawCallsCount} !== 0`);
    assertCheck(defHovProbe.maxLeftVsOther3EdgesLumaDiff <= 4.0, `defend/hover maxLeftVsOther3EdgesLumaDiff=${defHovProbe.maxLeftVsOther3EdgesLumaDiff} > 4.0 (${JSON.stringify(defHovProbe.sampleDetails)})`);
    assertCheck(defHovProbe.leftEdgePeakLuma < 175, `defend/hover leftEdgePeakLuma=${defHovProbe.leftEdgePeakLuma} >= 175`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '223y_gh_live_3_hovered_and_defending_unit_badge_uniform_grey_border_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots.shot3 = shot3;
    }

    // 4. Regression checks: roster HP bars (13), 223w transition, 223v HQ, 223s ring, p95, HUD overlaps 1080p/720p
    const rosterCount = await page.evaluate(() => {
      return document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length;
    });
    const ovP95 = await measureFrameStats(page, 60);
    const ov1080 = await measureHudOverlaps(page);
    const hqDiag = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state));

    // Smooth Overview -> SquadCam transition check
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], ringRadii: [], droppedTarp: 0, done: false };
      window.__gz223yCamRec = rec;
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
    await page.waitForFunction(() => Boolean(window.__gz223yCamRec?.done), null, { timeout: 8000 });
    const camStats = await page.evaluate(() => {
      const rec = window.__gz223yCamRec;
      delete window.__gz223yCamRec;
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

    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
    const ov720 = await measureHudOverlaps(page);

    report.metrics.rosterBottomHpBarsCount = rosterCount;
    report.metrics.crawlingTailFramesCount = camStats.crawlingTailFramesCount;
    report.metrics.hqOuterWidthXM = hqDiag?.hqOuterWidthXM ?? 99;
    report.metrics.droppedBlueTarpFrames = camStats.droppedBlueTarpFrames;
    report.metrics.maxOuterRingWorldRadiusDeltaM = camStats.maxOuterRingWorldRadiusDeltaM;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(rosterCount === 13, `rosterBottomHpBarsCount=${rosterCount} !== 13`);
    assertCheck(camStats.crawlingTailFramesCount === 0, `crawlingTailFramesCount=${camStats.crawlingTailFramesCount} !== 0`);
    assertCheck((hqDiag?.hqOuterWidthXM ?? 99) <= 1.82, `hqOuterWidthXM=${hqDiag?.hqOuterWidthXM} > 1.82`);
    assertCheck(camStats.droppedBlueTarpFrames === 0, `droppedBlueTarpFrames=${camStats.droppedBlueTarpFrames} !== 0`);
    assertCheck(camStats.maxOuterRingWorldRadiusDeltaM === 0, `maxOuterRingWorldRadiusDeltaM=${camStats.maxOuterRingWorldRadiusDeltaM} !== 0`);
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

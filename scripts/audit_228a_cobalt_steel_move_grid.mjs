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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=228a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_228a_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '228a');
const CAPTURE_SHOTS = !hasFlag('--no-shots');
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

async function decodeScreenshotPixels(page, pngBuffer) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async (dataUrl) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.naturalWidth;
    cv.height = img.naturalHeight;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    window.__audit228Img = { w: cv.width, h: cv.height, data: ctx.getImageData(0, 0, cv.width, cv.height).data };
    return { w: cv.width, h: cv.height };
  }, `data:image/png;base64,${b64}`);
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
    pixelAssert1OuterPerimeter: {},
    pixelAssert2DashedGridAndAsphalt: {},
    stage227FixRegression: {},
    perfAndInvariants: {},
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
      report.perfAndInvariants.cacheBustVerified = hasV && staleV.length === 0;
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
    await sleep(650);

    // Ensure ШТ-2 is selected (default active squad)
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(300);

    // Capture full 1920x1080 Overview screenshot and decode pixels in-page for exact pixel assertions
    const fullPngBuf = await page.screenshot({ type: 'png' });
    if (CAPTURE_SHOTS) {
      const pFull = path.join(OUT_DIR, 'full_1080p_overview.png');
      fs.writeFileSync(pFull, fullPngBuf);
      report.screenshots.full1080pOverview = pFull;
    }
    await decodeScreenshotPixels(page, fullPngBuf);

    // ── Pixel Assert #1 & #2 on Overview 1920x1080 ──
    const pixelAudit = await page.evaluate(() => {
      const img = window.__audit228Img;
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const S = 2.0;
      const gW = s.width || s.grid[0].length;
      const gH = s.height || s.grid.length;
      const inSet = r3._activeInSetPerimMask;
      const loops = r3._activeMovePerimLoops || [];
      const loopsCount = r3._activeMovePerimLoopsCount || 0;

      const getPx = (x, y) => {
        const ix = Math.max(0, Math.min(img.w - 1, Math.round(x)));
        const iy = Math.max(0, Math.min(img.h - 1, Math.round(y)));
        const o = (iy * img.w + ix) * 4;
        const r = img.data[o], g = img.data[o + 1], b = img.data[o + 2];
        return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };

      // 1) Sample along outer perimeter edges of active ШТ-2 (away from HUD top/bottom)
      let brightWhiteCount = 0;
      let totalPerimSamples = 0;
      let sumR = 0, sumG = 0, sumB = 0;
      let maxG = 0, maxB = 0;
      let cornerCandidate = null;

      for (let li = 0; li < loopsCount; li++) {
        const knots = loops[li];
        if (!knots || knots.length < 4) continue;
        const N = knots.length;
        for (let vi = 0; vi < N; vi++) {
          const a = knots[vi];
          const b = knots[(vi + 1) % N];
          // Pick a clean convex outer corner near the south/west open road for close-up crop
          if (!cornerCandidate && (a.n0x !== a.n1x || a.n0z !== a.n1z)) {
            const spC = r3.projectTileToScreen(s, a.x / S - 0.5, a.z / S - 0.5, 0.024);
            if (spC && spC.visible && spC.x > 350 && spC.x < 1550 && spC.y > 400 && spC.y < 850) {
              cornerCandidate = { wx: a.x, wz: a.z, sx: spC.x, sy: spC.y };
            }
          }
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          const steps = Math.max(4, Math.round(segLen * 6));
          for (let si = 1; si < steps; si++) {
            const t = si / steps;
            const wx = a.x + (b.x - a.x) * t;
            const wz = a.z + (b.z - a.z) * t;
            const sp = r3.projectTileToScreen(s, wx / S - 0.5, wz / S - 0.5, 0.024);
            if (!sp || !sp.visible) continue;
            if (sp.y < 140 || sp.y > img.h - 140 || sp.x < 60 || sp.x > img.w - 60) continue;
            // Take local peak within ±2px across the thin line
            let best = null;
            for (let oy = -2; oy <= 2; oy++) {
              for (let ox = -2; ox <= 2; ox++) {
                const p = getPx(sp.x + ox, sp.y + oy);
                if (!best || p.luma > best.luma) best = p;
              }
            }
            if (best.r > 195 && best.g > 195 && best.b > 195) brightWhiteCount++;
            sumR += best.r; sumG += best.g; sumB += best.b;
            if (best.g > maxG) maxG = best.g;
            if (best.b > maxB) maxB = best.b;
            totalPerimSamples++;
          }
        }
      }
      const avgR = +(sumR / Math.max(1, totalPerimSamples)).toFixed(2);
      const avgG = +(sumG / Math.max(1, totalPerimSamples)).toFixed(2);
      const avgB = +(sumB / Math.max(1, totalPerimSamples)).toFixed(2);

      // 2) Internal dashed grid verification: sample along a clean internal edge between two open reachable cells
      const isOccupied = (cx, cy) => s.units.some((u) => u && u.alive && u.x === cx && u.y === cy);
      const isOpenRoad = (cx, cy) => {
        const t = s.grid?.[cy]?.[cx]?.type;
        return (t === 'road' || t === 'grass' || t === 'asphalt') && !isOccupied(cx, cy);
      };
      let dashEdgeFound = null;
      let dashPeaks = 0;
      let dashValleys = 0;
      let dashLumaSpan = 0;

      for (let gy = 8; gy < gH - 2 && !dashEdgeFound; gy++) {
        for (let gx = 4; gx < gW - 4 && !dashEdgeFound; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || inSet[(gy + 1) * gW + gx] !== 1) continue;
          if (!isOpenRoad(gx, gy) || !isOpenRoad(gx, gy + 1)) continue;
          // Horizontal shared edge at z = (gy + 1) * S, x in [gx*S + 0.16, (gx+1)*S - 0.16]
          const zEdge = (gy + 1) * S;
          const samples = [];
          const N_SMP = 48;
          for (let i = 0; i < N_SMP; i++) {
            const t = 0.08 + (i / (N_SMP - 1)) * 0.84;
            const wx = (gx + t) * S;
            const sp = r3.projectTileToScreen(s, wx / S - 0.5, zEdge / S - 0.5, 0.024);
            if (!sp || !sp.visible) continue;
            // Peak in 3px vertical band on the horizontal divider
            let bestL = 0;
            for (let oy = -1; oy <= 1; oy++) {
              const p = getPx(sp.x, sp.y + oy);
              if (p.luma > bestL) bestL = p.luma;
            }
            samples.push(bestL);
          }
          if (samples.length >= 30) {
            const minL = Math.min(...samples);
            const maxL = Math.max(...samples);
            const midL = (minL + maxL) * 0.5;
            let transitions = 0;
            let prevHi = samples[0] > midL;
            for (let i = 1; i < samples.length; i++) {
              const hi = samples[i] > midL;
              if (hi !== prevHi) {
                transitions++;
                if (hi) dashPeaks++; else dashValleys++;
                prevHi = hi;
              }
            }
            if (transitions >= 4 && (maxL - minL) >= 3.0) {
              dashEdgeFound = { gx, gy, minL: +minL.toFixed(2), maxL: +maxL.toFixed(2), transitions };
              dashLumaSpan = +(maxL - minL).toFixed(2);
            }
          }
        }
      }

      // 3) Center-of-cell asphalt brightness inside reachable zone vs outside reachable zone (same row/road band)
      let insideSum = 0, insideN = 0;
      let outsideSum = 0, outsideN = 0;
      for (let gy = 9; gy <= 13; gy++) {
        for (let gx = 2; gx < gW - 2; gx++) {
          if (!isOpenRoad(gx, gy)) continue;
          const sp = r3.projectTileToScreen(s, gx, gy, 0.02);
          if (!sp || !sp.visible || sp.y < 200 || sp.y > img.h - 160) continue;
          // 5x5 patch at exact cell center (away from 0.16m outer fade & cell borders)
          let patchL = 0, patchC = 0;
          for (let oy = -2; oy <= 2; oy++) {
            for (let ox = -2; ox <= 2; ox++) {
              patchL += getPx(sp.x + ox, sp.y + oy).luma;
              patchC++;
            }
          }
          const cellL = patchL / patchC;
          if (inSet && inSet[gy * gW + gx] === 1) { insideSum += cellL; insideN++; }
          else { outsideSum += cellL; outsideN++; }
        }
      }
      const insideCenterLuma = +(insideSum / Math.max(1, insideN)).toFixed(2);
      const outsideCenterLuma = +(outsideSum / Math.max(1, outsideN)).toFixed(2);
      const centerDeltaLuma = +(insideCenterLuma - outsideCenterLuma).toFixed(2);

      // VBO geometry verification (number of internal dash quads vs edges)
      const gridQuadsCount = Math.round((r3._lastTerrainGridVertsSnapshot?.length || 0) / 66);
      const perimQuadsCount = Math.round((r3._lastMoveGridVertsSnapshot?.length || 0) / 66);

      // 2.27-fix regression check
      const hqDomExists = Boolean(document.getElementById('hud6a-hq-world-label')) || document.querySelectorAll('.hud6a-hq-world-label').length > 0;

      return {
        totalPerimSamples,
        brightWhiteCount,
        avgR, avgG, avgB, maxG, maxB,
        cobaltSteelBalanceOk: avgB > avgG && avgG >= avgR,
        noNeonCyanOk: avgG < 155 && avgB < 175,
        dashEdgeFound,
        dashPeaks,
        dashValleys,
        dashLumaSpan,
        gridQuadsCount,
        perimQuadsCount,
        insideCenterLuma,
        outsideCenterLuma,
        centerDeltaLuma,
        insideN,
        outsideN,
        cornerCandidate,
        hqDomExists
      };
    });

    report.pixelAssert1OuterPerimeter = {
      totalPerimSamples: pixelAudit.totalPerimSamples,
      brightWhiteCount: pixelAudit.brightWhiteCount,
      avgRgb: { r: pixelAudit.avgR, g: pixelAudit.avgG, b: pixelAudit.avgB },
      maxG: pixelAudit.maxG,
      maxB: pixelAudit.maxB,
      cobaltSteelBalanceOk: pixelAudit.cobaltSteelBalanceOk,
      noNeonCyanOk: pixelAudit.noNeonCyanOk,
      perimQuadsCount: pixelAudit.perimQuadsCount
    };
    report.pixelAssert2DashedGridAndAsphalt = {
      dashEdgeFound: pixelAudit.dashEdgeFound,
      dashPeaks: pixelAudit.dashPeaks,
      dashValleys: pixelAudit.dashValleys,
      dashLumaSpan: pixelAudit.dashLumaSpan,
      gridQuadsCount: pixelAudit.gridQuadsCount,
      insideCenterLuma: pixelAudit.insideCenterLuma,
      outsideCenterLuma: pixelAudit.outsideCenterLuma,
      centerDeltaLuma: pixelAudit.centerDeltaLuma,
      insideCellsSampled: pixelAudit.insideN,
      outsideCellsSampled: pixelAudit.outsideN
    };
    report.stage227FixRegression = {
      hqDomExists: pixelAudit.hqDomExists
    };

    assertCheck(pixelAudit.totalPerimSamples >= 20, `Too few perimeter samples: ${pixelAudit.totalPerimSamples}`);
    assertCheck(pixelAudit.brightWhiteCount === 0, `Bright white perimeter pixels found: ${pixelAudit.brightWhiteCount}`);
    assertCheck(pixelAudit.cobaltSteelBalanceOk, `Perimeter avg RGB (${pixelAudit.avgR}, ${pixelAudit.avgG}, ${pixelAudit.avgB}) is not cobalt-steel (B > G >= R)`);
    assertCheck(pixelAudit.noNeonCyanOk, `Perimeter RGB too bright/neon: G=${pixelAudit.avgG}, B=${pixelAudit.avgB}`);
    assertCheck(Boolean(pixelAudit.dashEdgeFound), `No alternating dashed internal grid edge detected`);
    assertCheck(Math.abs(pixelAudit.centerDeltaLuma) <= 3.0, `Reachable cell center asphalt brightened/filled: deltaLuma=${pixelAudit.centerDeltaLuma} > 3.0`);
    assertCheck(!pixelAudit.hqDomExists, `Stage 2.27-fix regression: #hud6a-hq-world-label reappeared!`);

    // Capture close-up crop of an outer corner with L-bracket, soft inner fade & internal dashes
    if (CAPTURE_SHOTS && pixelAudit.cornerCandidate) {
      const cc = pixelAudit.cornerCandidate;
      const clip = {
        x: Math.max(0, Math.floor(cc.sx - 150)),
        y: Math.max(0, Math.floor(cc.sy - 130)),
        width: Math.min(1920 - Math.max(0, Math.floor(cc.sx - 150)), 360),
        height: Math.min(1080 - Math.max(0, Math.floor(cc.sy - 130)), 280)
      };
      const pCrop = path.join(OUT_DIR, 'crop_corner_bracket_and_dashes.png');
      await page.screenshot({ path: pCrop, clip, type: 'png' });
      report.screenshots.cropCornerBracketAndDashes = pCrop;
    }

    const ovP95 = await measureFrameStats(page, 75);

    // ── SquadCam 1920x1080 check & screenshot ──
    await page.click('#hud6a-cam-mode-btn');
    await sleep(650);
    const sqBlend = await page.evaluate(() => +(window.__gzLoop?.renderer?.renderer3d?._squadBlend || 0).toFixed(3));
    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_1080p.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCam1080p = pSq;
    }
    const sqP95 = await measureFrameStats(page, 75);
    assertCheck(sqBlend >= 0.95, `SquadCam blend did not settle: ${sqBlend}`);

    // Exit SquadCam -> verify 1280x720 clean render
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const ok720 = await page.evaluate(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && (r3._lastMoveGridVertsSnapshot?.length || 0) > 0 && (r3._lastTerrainGridVertsSnapshot?.length || 0) > 0);
    });
    assertCheck(ok720, `1280x720 move perimeter/grid buffers empty`);

    assertCheck(ovP95.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `SquadCam p95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.perfAndInvariants = {
      ...report.perfAndInvariants,
      squadCamBlendSettled: sqBlend,
      viewport720pBuffersOk: ok720,
      overviewP95FrameMs: ovP95.p95FrameMs,
      squadCamP95FrameMs: sqP95.p95FrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

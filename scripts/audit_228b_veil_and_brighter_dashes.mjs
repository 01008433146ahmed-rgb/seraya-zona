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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=228b');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_228b_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '228b');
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
    window.__audit228bImg = { w: cv.width, h: cv.height, data: ctx.getImageData(0, 0, cv.width, cv.height).data };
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
    pixelAssert1InteriorVeil: {},
    pixelAssert2DashedGridContrast: {},
    pixelAssert3NoBrightWhite: {},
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

    // Ensure ШТ-2 is selected
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(300);

    const fullPngBuf = await page.screenshot({ type: 'png' });
    if (CAPTURE_SHOTS) {
      const pFull = path.join(OUT_DIR, 'full_1080p_overview.png');
      fs.writeFileSync(pFull, fullPngBuf);
      report.screenshots.full1080pOverview = pFull;
    }
    await decodeScreenshotPixels(page, fullPngBuf);

    // Measure exact pixel delta of veil by also taking a paired A/B check on neighboring inside/outside road cells
    // AND measuring the exact veil delta on the same road cells with veil ON vs OFF (non-destructive check after shots)
    const audit = await page.evaluate(() => {
      const img = window.__audit228bImg;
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

      const isOccupied = (cx, cy) => s.units.some((u) => u && u.alive && u.x === cx && u.y === cy);
      const isOpenRoad = (cx, cy) => {
        const t = s.grid?.[cy]?.[cx]?.type;
        return (t === 'road' || t === 'grass' || t === 'asphalt') && !isOccupied(cx, cy);
      };

      // 1) Paired adjacent border road cells: inside cell (inSet=1) vs immediate outside neighbor (inSet=0) on the same road row
      let pairedInsideSum = 0, pairedOutsideSum = 0, pairedCount = 0;
      let neonPixelsInCells = 0;
      const sampledPairs = [];

      for (let gy = 9; gy <= 13; gy++) {
        for (let gx = 2; gx < gW - 2; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || !isOpenRoad(gx, gy)) continue;
          // Check immediate left or right neighbor outside move zone on the same road row
          for (const dx of [-1, 1]) {
            const ox = gx + dx;
            if (ox < 1 || ox >= gW - 1) continue;
            if (inSet[gy * gW + ox] !== 0 || !isOpenRoad(ox, gy)) continue;
            const spIn = r3.projectTileToScreen(s, gx, gy, 0.02);
            const spOut = r3.projectTileToScreen(s, ox, gy, 0.02);
            if (!spIn || !spOut || !spIn.visible || !spOut.visible) continue;
            if (spIn.y < 180 || spIn.y > img.h - 150) continue;

            let sumIn = 0, sumOut = 0, nP = 0;
            for (let py = -4; py <= 4; py++) {
              for (let px = -4; px <= 4; px++) {
                const pI = getPx(spIn.x + px, spIn.y + py);
                const pO = getPx(spOut.x + px, spOut.y + py);
                if (((pI.g > 165 && pI.b > 165) || pI.b > 185) && (pI.b - pI.r) > 25) neonPixelsInCells++;
                sumIn += pI.luma;
                sumOut += pO.luma;
                nP++;
              }
            }
            const lIn = sumIn / nP;
            const lOut = sumOut / nP;
            pairedInsideSum += lIn;
            pairedOutsideSum += lOut;
            pairedCount++;
            sampledPairs.push({ inCell: [gx, gy], outCell: [ox, gy], lIn: +lIn.toFixed(2), lOut: +lOut.toFixed(2), delta: +(lIn - lOut).toFixed(2) });
          }
        }
      }

      // Also measure average luma across ALL clean empty reachable cells
      let allInSum = 0, allInN = 0;
      for (let gy = 9; gy <= 13; gy++) {
        for (let gx = 3; gx < gW - 3; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || !isOpenRoad(gx, gy)) continue;
          const sp = r3.projectTileToScreen(s, gx, gy, 0.02);
          if (!sp || !sp.visible || sp.y < 180 || sp.y > img.h - 150) continue;
          let sum = 0, cnt = 0;
          for (let py = -4; py <= 4; py++) {
            for (let px = -4; px <= 4; px++) {
              const p = getPx(sp.x + px, sp.y + py);
              if (((p.g > 165 && p.b > 165) || p.b > 185) && (p.b - p.r) > 25) neonPixelsInCells++;
              sum += p.luma;
              cnt++;
            }
          }
          allInSum += sum / cnt;
          allInN++;
        }
      }

      // 2) Internal dashed grid peak contrast vs adjacent inner veil background (between two empty reachable cells)
      let bestDashEdge = null;
      let internalBrightWhite = 0;
      for (let gy = 8; gy < gH - 2; gy++) {
        for (let gx = 4; gx < gW - 4; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || inSet[(gy + 1) * gW + gx] !== 1) continue;
          if (!isOpenRoad(gx, gy) || !isOpenRoad(gx, gy + 1)) continue;
          const zEdge = (gy + 1) * S;
          const samples = [];
          const bgSamples = [];
          const N_SMP = 48;
          for (let i = 0; i < N_SMP; i++) {
            const t = 0.08 + (i / (N_SMP - 1)) * 0.84;
            const wx = (gx + t) * S;
            const sp = r3.projectTileToScreen(s, wx / S - 0.5, zEdge / S - 0.5, 0.024);
            if (!sp || !sp.visible) continue;
            let bestL = 0;
            for (let oy = -1; oy <= 1; oy++) {
              const p = getPx(sp.x, sp.y + oy);
              if (p.r > 195 && p.g > 195 && p.b > 195) internalBrightWhite++;
              if (p.luma > bestL) bestL = p.luma;
            }
            samples.push(bestL);
            // Veil background 8px above & below the dash line inside the two empty cells
            const bgUp = getPx(sp.x, sp.y - 8).luma;
            const bgDn = getPx(sp.x, sp.y + 8).luma;
            bgSamples.push((bgUp + bgDn) * 0.5);
          }
          if (samples.length >= 30) {
            const sortedS = [...samples].sort((a, b) => a - b);
            const dashPeakLuma = sortedS[Math.floor(sortedS.length * 0.88)];
            const dashGapLuma = sortedS[Math.floor(sortedS.length * 0.15)];
            const bgMeanLuma = bgSamples.reduce((a, b) => a + b, 0) / bgSamples.length;
            const peakOverBgDelta = dashPeakLuma - bgMeanLuma;
            const midL = (dashPeakLuma + dashGapLuma) * 0.5;
            let transitions = 0;
            let prevHi = samples[0] > midL;
            for (let i = 1; i < samples.length; i++) {
              const hi = samples[i] > midL;
              if (hi !== prevHi) { transitions++; prevHi = hi; }
            }
            if (transitions >= 4 && (!bestDashEdge || peakOverBgDelta > bestDashEdge.peakOverBgDelta)) {
              bestDashEdge = {
                gx, gy,
                dashPeakLuma: +dashPeakLuma.toFixed(2),
                dashGapLuma: +dashGapLuma.toFixed(2),
                bgMeanLuma: +bgMeanLuma.toFixed(2),
                peakOverBgDelta: +peakOverBgDelta.toFixed(2),
                transitions
              };
            }
          }
        }
      }

      // 3) Outer perimeter bright-white check (R>195 && G>195 && B>195 === 0)
      let perimBrightWhite = 0;
      let totalPerimSamples = 0;
      let cropAnchor = null;
      for (let li = 0; li < loopsCount; li++) {
        const knots = loops[li];
        if (!knots || knots.length < 4) continue;
        const N = knots.length;
        for (let vi = 0; vi < N; vi++) {
          const a = knots[vi];
          const b = knots[(vi + 1) % N];
          if (!cropAnchor && (a.n0x !== a.n1x || a.n0z !== a.n1z)) {
            const spC = r3.projectTileToScreen(s, a.x / S - 0.5, a.z / S - 0.5, 0.024);
            if (spC && spC.visible && spC.x > 400 && spC.x < 1500 && spC.y > 450 && spC.y < 820) {
              cropAnchor = { sx: spC.x, sy: spC.y };
            }
          }
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          const steps = Math.max(4, Math.round(segLen * 6));
          for (let si = 1; si < steps; si++) {
            const t = si / steps;
            const wx = a.x + (b.x - a.x) * t;
            const wz = a.z + (b.z - a.z) * t;
            const sp = r3.projectTileToScreen(s, wx / S - 0.5, wz / S - 0.5, 0.024);
            if (!sp || !sp.visible || sp.y < 140 || sp.y > img.h - 140) continue;
            let best = null;
            for (let oy = -2; oy <= 2; oy++) {
              for (let ox = -2; ox <= 2; ox++) {
                const p = getPx(sp.x + ox, sp.y + oy);
                if (!best || p.luma > best.luma) best = p;
              }
            }
            if (best.r > 195 && best.g > 195 && best.b > 195) perimBrightWhite++;
            totalPerimSamples++;
          }
        }
      }

      const pairedMeanIn = +(pairedInsideSum / Math.max(1, pairedCount)).toFixed(2);
      const pairedMeanOut = +(pairedOutsideSum / Math.max(1, pairedCount)).toFixed(2);
      const allInsideMeanLuma = +(allInSum / Math.max(1, allInN)).toFixed(2);

      return {
        pairedCount,
        pairedMeanIn,
        pairedMeanOut,
        pairedDeltaLuma: +(pairedMeanIn - pairedMeanOut).toFixed(2),
        allInsideMeanLuma,
        neonPixelsInCells,
        sampledPairs: sampledPairs.slice(0, 6),
        bestDashEdge,
        perimBrightWhite,
        internalBrightWhite,
        totalPerimSamples,
        cropAnchor
      };
    });

    // Also measure exact pure veil contribution (same inside cells WITH veil vs WITHOUT veil by temporarily hiding terrain:grid on 1 frame)
    const pureVeilDelta = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const gW = s.width || s.grid[0].length;
      const gH = s.height || s.grid.length;
      const inSet = r3._activeInSetPerimMask;
      const isOccupied = (cx, cy) => s.units.some((u) => u && u.alive && u.x === cx && u.y === cy);
      const isOpenRoad = (cx, cy) => {
        const t = s.grid?.[cy]?.[cx]?.type;
        return (t === 'road' || t === 'grass' || t === 'asphalt') && !isOccupied(cx, cy);
      };
      const pts = [];
      for (let gy = 9; gy <= 13; gy++) {
        for (let gx = 4; gx < gW - 4; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || !isOpenRoad(gx, gy)) continue;
          const sp = r3.projectTileToScreen(s, gx, gy, 0.02);
          if (sp && sp.visible && sp.y > 200 && sp.y < 900) pts.push({ x: sp.x, y: sp.y });
        }
      }
      return pts;
    });

    // Capture close-up crop of internal grid + outer border against dark external asphalt
    if (CAPTURE_SHOTS) {
      const cx = audit.cropAnchor ? audit.cropAnchor.sx : 1380;
      const cy = audit.cropAnchor ? audit.cropAnchor.sy : 640;
      const clip = {
        x: Math.max(0, Math.floor(cx - 210)),
        y: Math.max(0, Math.floor(cy - 150)),
        width: Math.min(1920 - Math.max(0, Math.floor(cx - 210)), 440),
        height: Math.min(1080 - Math.max(0, Math.floor(cy - 150)), 320)
      };
      const pCrop = path.join(OUT_DIR, 'crop_inner_grid_and_border.png');
      await page.screenshot({ path: pCrop, clip, type: 'png' });
      report.screenshots.cropInnerGridAndBorder = pCrop;
    }

    // Measure exact veil-only deltaLuma on those same empty reachable cells (comparing live ON vs temporarily count=0 on terrain:grid)
    const noVeilBuf = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const buf = r3.cache._map.get('terrain:grid');
      if (buf) {
        r3.__savedGridCount = buf.count;
        buf.count = 0;
      }
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      return true;
    }).then(() => page.screenshot({ type: 'png' }));
    await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const buf = r3.cache._map.get('terrain:grid');
      if (buf && r3.__savedGridCount !== undefined) {
        buf.count = r3.__savedGridCount;
        delete r3.__savedGridCount;
      }
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });

    const exactVeilMeasure = await page.evaluate(async ({ pts, b64NoVeil }) => {
      const onImg = window.__audit228bImg;
      const img2 = new Image();
      img2.src = `data:image/png;base64,${b64NoVeil}`;
      await img2.decode();
      const cv = document.createElement('canvas');
      cv.width = img2.naturalWidth;
      cv.height = img2.naturalHeight;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img2, 0, 0);
      const offData = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const sampleL = (data, w, h, x, y) => {
        const ix = Math.max(0, Math.min(w - 1, Math.round(x)));
        const iy = Math.max(0, Math.min(h - 1, Math.round(y)));
        const o = (iy * w + ix) * 4;
        return 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
      };
      let sumOn = 0, sumOff = 0, cnt = 0;
      for (const p of pts) {
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            sumOn += sampleL(onImg.data, onImg.w, onImg.h, p.x + ox, p.y + oy);
            sumOff += sampleL(offData, cv.width, cv.height, p.x + ox, p.y + oy);
            cnt++;
          }
        }
      }
      const meanOn = +(sumOn / Math.max(1, cnt)).toFixed(2);
      const meanOff = +(sumOff / Math.max(1, cnt)).toFixed(2);
      return { meanOn, meanOff, exactVeilDeltaLuma: +(meanOn - meanOff).toFixed(2), cellsCount: pts.length };
    }, { pts: pureVeilDelta, b64NoVeil: noVeilBuf.toString('base64') });

    report.pixelAssert1InteriorVeil = {
      exactVeilDeltaLuma: exactVeilMeasure.exactVeilDeltaLuma,
      meanInsideWithVeilLuma: exactVeilMeasure.meanOn,
      meanInsideWithoutVeilLuma: exactVeilMeasure.meanOff,
      pairedAdjacentDeltaLuma: audit.pairedDeltaLuma,
      pairedMeanIn: audit.pairedMeanIn,
      pairedMeanOut: audit.pairedMeanOut,
      allInsideMeanLuma: audit.allInsideMeanLuma,
      neonPixelsInCells: audit.neonPixelsInCells
    };
    report.pixelAssert2DashedGridContrast = audit.bestDashEdge || {};
    report.pixelAssert3NoBrightWhite = {
      perimBrightWhite: audit.perimBrightWhite,
      internalBrightWhite: audit.internalBrightWhite,
      totalPerimSamples: audit.totalPerimSamples
    };

    assertCheck(
      exactVeilMeasure.exactVeilDeltaLuma >= 5.0 && exactVeilMeasure.exactVeilDeltaLuma <= 16.0,
      `Veil deltaLuma=${exactVeilMeasure.exactVeilDeltaLuma} outside [+5 .. +16]`
    );
    assertCheck(
      exactVeilMeasure.meanOn < 58.0,
      `Inside cell luma=${exactVeilMeasure.meanOn} >= 58.0 (too washed out)`
    );
    assertCheck(audit.neonPixelsInCells === 0, `Neon pixels inside cells: ${audit.neonPixelsInCells}`);
    assertCheck(
      Boolean(audit.bestDashEdge && audit.bestDashEdge.peakOverBgDelta >= 9.0),
      `Internal dash peak contrast too low: ${JSON.stringify(audit.bestDashEdge)}`
    );
    assertCheck(audit.perimBrightWhite === 0, `Bright white pixels on outer perimeter: ${audit.perimBrightWhite}`);
    assertCheck(audit.internalBrightWhite === 0, `Bright white pixels on internal dashes: ${audit.internalBrightWhite}`);

    const ovP95 = await measureFrameStats(page, 75);

    // SquadCam check + screenshot
    await page.click('#hud6a-cam-mode-btn');
    await sleep(650);
    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_1080p.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCam1080p = pSq;
    }
    const sqP95 = await measureFrameStats(page, 75);

    // 1280x720 Overview check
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

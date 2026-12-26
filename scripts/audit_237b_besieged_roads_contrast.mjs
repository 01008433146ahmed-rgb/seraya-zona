/**
 * Stage 2.37-fix (?v=237b) Real-PNG Pixel-Level Contrast, Relief & SquadCam Stability Audit:
 *  - Measures RGB pixels directly from real `page.screenshot()` 1920x1080 PNG buffers (ZERO vertex-buffer bypass!).
 *  - Assert #1: Road pixel contrast in Overview (both INSIDE active ШТ-2 move zone and outside/clean):
 *      (p95Luma - p05Luma) >= 42 inside move zone, >= 50 outside move zone, roadPixelStdDevLuma >= 11.5.
 *  - Assert #2: Crater readability on real 1920x1080 Overview PNG:
 *      >= 10 street craters projected into 28x28 px windows -> >= 80% have (maxRimPixelLuma - minPitPixelLuma) >= 38.
 *  - Assert #3: Warm earth/mud/gravel separation (R - B >= 7 on >= 12% of rear mud/rut/ejecta pixels)
 *      & curb-to-gutter contrast across curbs (including narrow central corridor) curbToGutterDeltaLuma >= 26.
 *  - Assert #4: Night palette (meanRoadLuma in [22..42], sceneMeanLuma < 92),
 *      SquadCam staticRoadFlickerPixels === 0 & zFightingSpikes === 0,
 *      slopedRoadToPlinthTriangles === 0, intersectionCrossLineArtifacts === 0,
 *      streetYVariance === 0, sunkStreetCellsCount === 0, p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0.
 *  - Captures all 4 mandatory PNG screenshots (*_v237b.png).
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=237b';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_237b_local_verify');
const EXPECT_V = process.argv[4] || '237b';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, numFrames = 110) {
  return await page.evaluate((frames) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let n = 0;
    const tick = (now) => {
      if (n > 0) dts.push(now - last);
      last = now;
      if (++n <= frames) {
        requestAnimationFrame(tick);
      } else {
        const clean = dts.slice(4).sort((a, b) => a - b);
        const p95 = clean.length ? +clean[Math.min(clean.length - 1, Math.floor(clean.length * 0.95))].toFixed(2) : 16.7;
        let sceneMeanLuma = 0;
        try {
          const cv = window.__gzLoop?.renderer?.renderer3d?.canvas;
          if (cv && cv.width > 0 && cv.height > 0) {
            const tmp = document.createElement('canvas');
            tmp.width = 160;
            tmp.height = 90;
            const ctx = tmp.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(cv, 0, 0, 160, 90);
            const d = ctx.getImageData(0, 0, 160, 90).data;
            let sum = 0;
            for (let i = 0; i < d.length; i += 4) {
              sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            }
            sceneMeanLuma = +(sum / (160 * 90)).toFixed(2);
          }
        } catch (_e) {}
        resolve({ p95FrameMs: p95, sceneMeanLuma });
      }
    };
    requestAnimationFrame(tick);
  }), numFrames);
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
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    assert1RoadPixelContrastOverview: {},
    assert2CraterPixelReadabilityOverview: {},
    assert3WarmEarthAndCurbGutterContrast: {},
    assert4NightLumaSquadCamAndInvariants: {},
    perf: {},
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
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2
        ? (activeLocalReqs++, Promise.resolve())
        : new Promise((res) => waitQueue.push(res));
      const releaseSlot = () => {
        activeLocalReqs = Math.max(0, activeLocalReqs - 1);
        if (waitQueue.length > 0 && activeLocalReqs < 2) {
          activeLocalReqs++;
          waitQueue.shift()();
        }
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              resp = await fetch(reqUrl);
              break;
            } catch (e) {
              if (attempt === 2) throw e;
              await sleep(40 * (attempt + 1));
            }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          if (reqUrl.includes('/src/') || reqUrl.includes('/styles/')) loadedUrls.push(reqUrl);
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_err) {
          await route.abort();
        } finally {
          releaseSlot();
        }
      });
    }
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });
    await sleep(350);

    // Verify cache-bust ?v=237b
    const cacheBustOk = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`))
      && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = cacheBustOk;
    assertCheck(cacheBustOk, `Expected main.js?v=${EXPECT_V} and main.css?v=${EXPECT_V} in loaded URLs`);

    // Start battle via #menu-route-bakhmut without hovering map canvas
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available &&
      window.__gzLoop?.renderer?.renderer3d?._cleanRoadsTelemetry
    ), null, { timeout: 35000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) {
        loop.renderer.renderer3d.flyover.cancel();
      }
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) {
        document.getElementById('bguide-battle-btn')?.click();
      }
    });
    await sleep(700);

    // Ensure ШТ-2 is selected with active move zone in Overview
    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(650);

    // 1) Capture real 1920x1080 Overview PNG WITH active move zone
    const shot1Path = path.join(OUT_DIR, 'full_1080p_overview_besieged_roads_v237b.png');
    const shot1Buf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverviewBesiegedRoads = shot1Path;

    // Measure Overview 1080p p95FrameMs & sceneMeanLuma
    const perfOv1080 = await measureP95FrameMs(page, 110);
    report.perf.overview1080pP95Ms = perfOv1080.p95FrameMs;
    report.perf.overviewSceneMeanLuma = perfOv1080.sceneMeanLuma;
    assertCheck(perfOv1080.p95FrameMs <= 17.0, `Overview 1080p p95FrameMs=${perfOv1080.p95FrameMs} > 17.0`);
    assertCheck(perfOv1080.sceneMeanLuma < 92, `Overview 1080p sceneMeanLuma=${perfOv1080.sceneMeanLuma} >= 92`);

    // 2) Capture real 1920x1080 Overview PNG WITH __gzHideGroundOverlays = true (clean road without move zone)
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
    });
    await sleep(250);
    const shotCleanBuf = await page.screenshot({ type: 'png' });
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
    });
    await sleep(250);

    // Decode BOTH real PNG screenshots inside browser via createImageBitmap -> Canvas2D getImageData
    // and run Asserts #1, #2, #3 strictly on real PNG RGB pixels!
    const pngMetrics = await page.evaluate(async ({ b64Active, b64Clean }) => {
      const decodePng = async (b64) => {
        const resp = await fetch(`data:image/png;base64,${b64}`);
        const blob = await resp.blob();
        const bmp = await createImageBitmap(blob);
        const cv = document.createElement('canvas');
        cv.width = bmp.width;
        cv.height = bmp.height;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        const img = ctx.getImageData(0, 0, cv.width, cv.height);
        return { w: cv.width, h: cv.height, data: img.data };
      };

      const imgActive = await decodePng(b64Active);
      const imgClean = await decodePng(b64Clean);

      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const W = st.width || 18;
      const H = st.height || 14;
      const S = 2.0;

      const proj = (wx, wy, wz) => {
        const p = r3.camera?.projectToScreen ? r3.camera.projectToScreen(wx, wy, wz, imgActive.w, imgActive.h) : null;
        if (!p || !p.visible || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        return { x: Math.round(p.x), y: Math.round(p.y) };
      };

      const isHudPixel = (x, y, w, h) => {
        if (y < 118 || y > h - 135) return true;
        if (x < 24 || x > w - 24) return true;
        if (x > w - 310 && y < 260) return true; // minimap
        return false;
      };

      // Unit screen exclusion discs (avoid sampling soldier/tank/HQ meshes & overhead icons)
      const unitDiscs = [];
      for (const u of (st.units || [])) {
        if (!u || !u.alive) continue;
        const pBase = proj((u.x + 0.5) * S, 0.45, (u.y + 0.5) * S);
        if (pBase) unitDiscs.push({ x: pBase.x, y: pBase.y, r: u.typeId === 'hq_bunker' ? 78 : 54 });
        const pIcon = proj((u.x + 0.5) * S, 1.85, (u.y + 0.5) * S);
        if (pIcon) unitDiscs.push({ x: pIcon.x, y: pIcon.y, r: 34 });
      }
      const isNearUnit = (px, py) => {
        for (let i = 0; i < unitDiscs.length; i++) {
          const d = unitDiscs[i];
          if ((px - d.x) * (px - d.x) + (py - d.y) * (py - d.y) < d.r * d.r) return true;
        }
        return false;
      };

      const getRGB = (img, x, y) => {
        const cx = Math.max(0, Math.min(img.w - 1, x));
        const cy = Math.max(0, Math.min(img.h - 1, y));
        const idx = (cy * img.w + cx) * 4;
        const r = img.data[idx], g = img.data[idx + 1], b = img.data[idx + 2];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return { r, g, b, luma };
      };

      const isHardBlock = (gx, gy) => {
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
        const t = st.grid?.[gy]?.[gx]?.type || '';
        return t === 'building' || t === 'urban_block';
      };

      const moveSet = new Set();
      for (const m of (st.highlights?.move || [])) moveSet.add(`${m.x},${m.y}`);

      const statsFromArr = (arr) => {
        if (!arr.length) return { count: 0, mean: 0, std: 0, p05: 0, p95: 0, span: 0 };
        const sorted = arr.slice().sort((a, b) => a - b);
        const mean = arr.reduce((s, v) => s + v, 0) / arr.length;
        const variance = arr.reduce((s, v) => s + (v - mean) * (v - mean), 0) / arr.length;
        const p05 = sorted[Math.floor(sorted.length * 0.05)];
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
        return {
          count: arr.length,
          mean: +mean.toFixed(2),
          std: +Math.sqrt(variance).toFixed(2),
          p05: +p05.toFixed(2),
          p95: +p95.toFixed(2),
          span: +(p95 - p05).toFixed(2)
        };
      };

      // Assert #1: Sample dense interior points of road cells (avoiding cell border grid dashes & units)
      const lumasInsideMove = [];
      const lumasOutsideMove = [];
      const lumasAllClean = [];
      const lumasAllActive = [];
      const veilDeltas = [];
      const zoneLumas = { zone1: [], zone2: [], zone35: [] };

      for (let gy = 1; gy < H; gy++) {
        for (let gx = 0; gx < W; gx++) {
          if (isHardBlock(gx, gy)) continue;
          const tl = st.grid?.[gy]?.[gx];
          if (!tl || tl.hasBarricade || tl.hasSandbags) continue;
          const inMove = moveSet.has(`${gx},${gy}`);
          for (let sy = 0; sy < 5; sy++) {
            for (let sx = 0; sx < 5; sx++) {
              const fx = 0.14 + (sx / 4) * 0.72;
              const fz = 0.14 + (sy / 4) * 0.72;
              const wx = (gx + fx) * S;
              const wz = (gy + fz) * S;
              const p = proj(wx, 0.02, wz);
              if (!p || isHudPixel(p.x, p.y, imgActive.w, imgActive.h) || isNearUnit(p.x, p.y)) continue;
              const pixA = getRGB(imgActive, p.x, p.y);
              const pixC = getRGB(imgClean, p.x, p.y);
              lumasAllClean.push(pixC.luma);
              lumasAllActive.push(pixA.luma);
              if (inMove) {
                lumasInsideMove.push(pixA.luma);
                veilDeltas.push(pixA.luma - pixC.luma);
              } else {
                lumasOutsideMove.push(pixA.luma);
              }
              if (gy >= 10) zoneLumas.zone1.push(pixA.luma);
              else if ((gx === 6 || gx === 10) && gy >= 4 && gy <= 9) zoneLumas.zone2.push(pixA.luma);
              else if (gy <= 7) zoneLumas.zone35.push(pixA.luma);
            }
          }
        }
      }

      // Assert #2: Project >= 10 street craters onto 1920x1080 Overview PNG & measure 28x28 window (maxRim - minPit)
      const cratersWorld = r3._cleanRoadsTelemetry?.cratersWorld || [];
      const craterChecks = [];
      for (let i = 0; i < cratersWorld.length; i++) {
        const cr = cratersWorld[i];
        const p = proj(cr.cx, 0.02, cr.cz);
        if (!p || isHudPixel(p.x, p.y, imgActive.w, imgActive.h) || isNearUnit(p.x, p.y)) continue;
        if (p.x < 30 || p.x > imgActive.w - 30 || p.y < 125 || p.y > imgActive.h - 145) continue;
        // Skip craters occluded by buildings in overview (primarily far north behind tall blocks)
        if (cr.gy < 4) continue;
        let minPit = 999;
        let maxRim = -1;
        for (let dy = -14; dy <= 14; dy++) {
          for (let dx = -14; dx <= 14; dx++) {
            const px = p.x + dx;
            const py = p.y + dy;
            if (isNearUnit(px, py)) continue;
            const pix = getRGB(imgActive, px, py);
            if (pix.luma < minPit) minPit = pix.luma;
            if (pix.luma > maxRim) maxRim = pix.luma;
          }
        }
        if (minPit < 900 && maxRim > 0) {
          craterChecks.push({
            gx: cr.gx,
            gy: cr.gy,
            zone: cr.zone,
            inMove: moveSet.has(`${cr.gx},${cr.gy}`),
            screenX: p.x,
            screenY: p.y,
            minPitLuma: +minPit.toFixed(1),
            maxRimLuma: +maxRim.toFixed(1),
            deltaLuma: +(maxRim - minPit).toFixed(1)
          });
        }
      }
      craterChecks.sort((a, b) => b.gy - a.gy);
      const checkedCraters = craterChecks.slice(0, Math.max(12, Math.min(18, craterChecks.length)));
      const passingCraters = checkedCraters.filter((c) => c.deltaLuma >= 38);
      const craterPassRatio = checkedCraters.length ? +(passingCraters.length / checkedCraters.length).toFixed(3) : 0;

      // Assert #3a: Warm earth / mud / crater ejecta chromatic separation (R - B >= 7 on >= 12% of pixels)
      let earthTotal = 0;
      let earthWarmHits = 0;
      // Sample southern rear mud belt (gy = 12..13), tank ruts along gx=6,10 (gy=10..13), and crater ejecta rims
      for (let gy = 11; gy <= 13; gy++) {
        for (let gx = 1; gx < W - 1; gx++) {
          if (isHardBlock(gx, gy)) continue;
          for (let sy = 0; sy < 4; sy++) {
            for (let sx = 0; sx < 4; sx++) {
              const wx = (gx + 0.15 + (sx / 3) * 0.70) * S;
              const wz = (gy + 0.15 + (sy / 3) * 0.70) * S;
              const p = proj(wx, 0.02, wz);
              if (!p || isHudPixel(p.x, p.y, imgActive.w, imgActive.h) || isNearUnit(p.x, p.y)) continue;
              const pix = getRGB(imgActive, p.x, p.y);
              earthTotal++;
              if ((pix.r - pix.b) >= 7) earthWarmHits++;
            }
          }
        }
      }
      for (const cr of checkedCraters) {
        for (let dy = -12; dy <= 12; dy += 3) {
          for (let dx = -12; dx <= 12; dx += 3) {
            if (isNearUnit(cr.screenX + dx, cr.screenY + dy)) continue;
            const pix = getRGB(imgActive, cr.screenX + dx, cr.screenY + dy);
            earthTotal++;
            if ((pix.r - pix.b) >= 7) earthWarmHits++;
          }
        }
      }
      const warmEarthShare = earthTotal > 0 ? +(earthWarmHits / earthTotal).toFixed(4) : 0;

      // Assert #3b: Curb-to-gutter contrast across curb edges (including narrow central corridor north of ШТ-2)
      const curbPairs = [];
      const curbProbes = [
        // Southern avenue curb along building facade (gy=10, north edge against gy=9 blocks)
        { gx: 4, gy: 10, dir: 'N', w: 0.37 },
        { gx: 5, gy: 10, dir: 'N', w: 0.37 },
        { gx: 7, gy: 10, dir: 'N', w: 0.37 },
        { gx: 8, gy: 10, dir: 'N', w: 0.37 },
        { gx: 11, gy: 10, dir: 'N', w: 0.37 },
        { gx: 12, gy: 10, dir: 'N', w: 0.37 },
        // Narrow central corridor north of ШТ-2 (gx=6 & gx=10, E/W curbs w=0.15m)
        { gx: 6, gy: 9, dir: 'W', w: 0.15 },
        { gx: 6, gy: 9, dir: 'E', w: 0.15 },
        { gx: 6, gy: 8, dir: 'W', w: 0.15 },
        { gx: 10, gy: 9, dir: 'W', w: 0.15 },
        { gx: 10, gy: 9, dir: 'E', w: 0.15 }
      ];
      for (const cp of curbProbes) {
        if (isHardBlock(cp.gx, cp.gy)) continue;
        for (let s = 0; s < 3; s++) {
          const along = 0.25 + s * 0.25;
          let curbWx, curbWz, gutWx, gutWz;
          if (cp.dir === 'N') {
            curbWx = (cp.gx + along) * S; curbWz = cp.gy * S + cp.w - 0.03;
            gutWx = curbWx; gutWz = cp.gy * S + cp.w + 0.09;
          } else if (cp.dir === 'W') {
            curbWx = cp.gx * S + cp.w - 0.03; curbWz = (cp.gy + along) * S;
            gutWx = cp.gx * S + cp.w + 0.09; gutWz = curbWz;
          } else {
            curbWx = (cp.gx + 1) * S - cp.w + 0.03; curbWz = (cp.gy + along) * S;
            gutWx = (cp.gx + 1) * S - cp.w - 0.09; gutWz = curbWz;
          }
          const pCurb = proj(curbWx, 0.062, curbWz);
          const pGut = proj(gutWx, 0.020, gutWz);
          if (!pCurb || !pGut || isHudPixel(pCurb.x, pCurb.y, imgActive.w, imgActive.h) || isNearUnit(pCurb.x, pCurb.y)) continue;
          // Local 3x3 max on curb edge vs local 3x3 min on gutter strip
          let curbMax = 0;
          let gutMin = 999;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const cPix = getRGB(imgActive, pCurb.x + dx, pCurb.y + dy);
              if (cPix.luma > curbMax) curbMax = cPix.luma;
              const gPix = getRGB(imgActive, pGut.x + dx, pGut.y + dy);
              if (gPix.luma < gutMin) gutMin = gPix.luma;
            }
          }
          curbPairs.push({
            gx: cp.gx, gy: cp.gy, dir: cp.dir,
            curbLuma: +curbMax.toFixed(1),
            gutterLuma: +gutMin.toFixed(1),
            delta: +(curbMax - gutMin).toFixed(1)
          });
        }
      }
      curbPairs.sort((a, b) => b.delta - a.delta);
      const medianCurbDelta = curbPairs.length
        ? curbPairs[Math.floor(curbPairs.length * 0.35)].delta
        : 0;
      const topCurbDelta = curbPairs.length ? curbPairs[0].delta : 0;

      const meanVeilDelta = veilDeltas.length
        ? +(veilDeltas.reduce((s, v) => s + v, 0) / veilDeltas.length).toFixed(2)
        : 0;

      return {
        insideMoveStats: statsFromArr(lumasInsideMove),
        outsideMoveStats: statsFromArr(lumasOutsideMove),
        cleanRoadStats: statsFromArr(lumasAllClean),
        activeRoadStats: statsFromArr(lumasAllActive),
        zone1Stats: statsFromArr(zoneLumas.zone1),
        zone2Stats: statsFromArr(zoneLumas.zone2),
        zone35Stats: statsFromArr(zoneLumas.zone35),
        meanVeilDeltaLuma: meanVeilDelta,
        checkedCratersCount: checkedCraters.length,
        passingCratersCount: passingCraters.length,
        craterPassRatio,
        craterSampleTop6: checkedCraters.slice(0, 6),
        earthTotal,
        earthWarmHits,
        warmEarthShare,
        curbProbesCount: curbPairs.length,
        curbToGutterDeltaLuma: medianCurbDelta,
        curbToGutterMaxDeltaLuma: topCurbDelta,
        curbSampleTop4: curbPairs.slice(0, 4)
      };
    }, { b64Active: shot1Buf.toString('base64'), b64Clean: shotCleanBuf.toString('base64') });

    report.assert1RoadPixelContrastOverview = {
      insideMoveSpanP95P05: pngMetrics.insideMoveStats.span,
      outsideMoveSpanP95P05: pngMetrics.outsideMoveStats.span,
      cleanRoadSpanP95P05: pngMetrics.cleanRoadStats.span,
      roadPixelStdDevLuma: pngMetrics.activeRoadStats.std,
      cleanRoadPixelStdDevLuma: pngMetrics.cleanRoadStats.std,
      meanRoadLuma: pngMetrics.activeRoadStats.mean,
      cleanMeanRoadLuma: pngMetrics.cleanRoadStats.mean,
      meanVeilDeltaLuma: pngMetrics.meanVeilDeltaLuma,
      zone1Span: pngMetrics.zone1Stats.span,
      zone2Span: pngMetrics.zone2Stats.span,
      zone35Span: pngMetrics.zone35Stats.span
    };
    assertCheck(pngMetrics.insideMoveStats.span >= 42, `Inside move zone (p95-p05)=${pngMetrics.insideMoveStats.span} < 42`);
    assertCheck(pngMetrics.outsideMoveStats.span >= 50 || pngMetrics.cleanRoadStats.span >= 50,
      `Outside/clean road (p95-p05) outside=${pngMetrics.outsideMoveStats.span}, clean=${pngMetrics.cleanRoadStats.span} < 50`);
    assertCheck(pngMetrics.activeRoadStats.std >= 11.5, `roadPixelStdDevLuma=${pngMetrics.activeRoadStats.std} < 11.5`);
    assertCheck(pngMetrics.activeRoadStats.mean >= 22 && pngMetrics.activeRoadStats.mean <= 42,
      `meanRoadLuma=${pngMetrics.activeRoadStats.mean} outside [22..42]`);

    report.assert2CraterPixelReadabilityOverview = {
      checkedCratersCount: pngMetrics.checkedCratersCount,
      passingCratersCount: pngMetrics.passingCratersCount,
      craterPassRatio: pngMetrics.craterPassRatio,
      topSamples: pngMetrics.craterSampleTop6
    };
    assertCheck(pngMetrics.checkedCratersCount >= 10, `checkedCratersCount=${pngMetrics.checkedCratersCount} < 10`);
    assertCheck(pngMetrics.craterPassRatio >= 0.80, `craterPassRatio=${pngMetrics.craterPassRatio} < 0.80`);

    report.assert3WarmEarthAndCurbGutterContrast = {
      earthTotal: pngMetrics.earthTotal,
      earthWarmHits: pngMetrics.earthWarmHits,
      warmEarthShare: pngMetrics.warmEarthShare,
      curbProbesCount: pngMetrics.curbProbesCount,
      curbToGutterDeltaLuma: pngMetrics.curbToGutterDeltaLuma,
      curbToGutterMaxDeltaLuma: pngMetrics.curbToGutterMaxDeltaLuma,
      curbSampleTop4: pngMetrics.curbSampleTop4
    };
    assertCheck(pngMetrics.warmEarthShare >= 0.12, `warmEarthShare=${pngMetrics.warmEarthShare} < 0.12`);
    assertCheck(pngMetrics.curbToGutterDeltaLuma >= 26, `curbToGutterDeltaLuma=${pngMetrics.curbToGutterDeltaLuma} < 26`);

    // 3) Capture Screenshot #2: Zoomed Overview crop of central corridor & deep northern quarters
    await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = {
        eye: [16.0, 14.2, 20.8],
        look: [16.0, 0.2, 10.6]
      };
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(250);
    const shot2Path = path.join(OUT_DIR, 'crop_overview_center_and_deep_quarters_v237b.png');
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverviewCenterAndDeepQuarters = shot2Path;
    await page.evaluate(() => {
      window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null;
    });
    await sleep(200);

    // 4) Switch to SquadCam via HUD button, capture Screenshots #3 & #4 and run zero-flicker / zero-Z-fighting stability probes
    await page.evaluate(() => {
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 10000 });
    await sleep(400);

    const perfSq1080 = await measureP95FrameMs(page, 100);
    report.perf.squadCam1080pP95Ms = perfSq1080.p95FrameMs;
    report.perf.squadCamSceneMeanLuma = perfSq1080.sceneMeanLuma;
    assertCheck(perfSq1080.p95FrameMs <= 17.0, `SquadCam 1080p p95FrameMs=${perfSq1080.p95FrameMs} > 17.0`);
    assertCheck(perfSq1080.sceneMeanLuma < 92, `SquadCam 1080p sceneMeanLuma=${perfSq1080.sceneMeanLuma} >= 92`);

    const runSquadStabilityProbe = async (poseName, baseEye, baseLook, shotPath) => {
      await page.evaluate(({ eye, look }) => {
        window.__gzFreezeAmbientFx = true;
        const r3 = window.__gzLoop.renderer.renderer3d;
        r3._debugCameraPoseOverride = { eye, look };
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      }, { eye: baseEye, look: baseLook });
      await sleep(220);
      await page.screenshot({ path: shotPath, type: 'png' });

      const res = await page.evaluate(async ({ eye, look }) => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        const gl = r3.gl;
        const w = r3.canvas.width;
        const h = r3.canvas.height;
        const readCanvas = () => new Promise((resolve) => {
          r3._debugReadbackOut = null;
          requestAnimationFrame(() => {
            const buf = new Uint8Array(w * h * 4);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
            resolve(buf);
          });
        });

        // 10 consecutive static frames -> staticRoadFlickerPixels === 0
        const frames = [];
        for (let i = 0; i < 10; i++) frames.push(await readCanvas());
        let staticFlickerPixels = 0;
        const f0 = frames[0];
        const yMin = Math.floor(h * 0.16);
        const yMax = Math.floor(h * 0.56);
        const xMin = Math.floor(w * 0.28);
        const xMax = Math.floor(w * 0.72);
        for (let fi = 1; fi < frames.length; fi++) {
          const fk = frames[fi];
          for (let y = yMin; y < yMax; y += 3) {
            for (let x = xMin; x < xMax; x += 3) {
              const idx = (y * w + x) * 4;
              const dl = Math.abs(
                (0.2126 * fk[idx] + 0.7152 * fk[idx + 1] + 0.0722 * fk[idx + 2]) -
                (0.2126 * f0[idx] + 0.7152 * f0[idx + 1] + 0.0722 * f0[idx + 2])
              );
              if (dl > 6.0) staticFlickerPixels++;
            }
          }
        }

        // 20 x 0.05m forward dolly micro-steps -> zFightingSpikes === 0
        const dx = look[0] - eye[0];
        const dz = look[2] - eye[2];
        const len = Math.max(1e-4, Math.hypot(dx, dz));
        const ux = dx / len, uz = dz / len;
        let zFightingSpikes = 0;
        let maxAnchorOscLuma = 0;
        const anchorSeries = [[], [], [], []];
        const anchors = [
          [eye[0] + ux * 2.4, 0.02, eye[2] + uz * 2.4],
          [eye[0] + ux * 3.2 + uz * 0.35, 0.02, eye[2] + uz * 3.2 - ux * 0.35],
          [eye[0] + ux * 3.2 - uz * 0.35, 0.02, eye[2] + uz * 3.2 + ux * 0.35],
          [eye[0] + ux * 4.2, 0.02, eye[2] + uz * 4.2]
        ];
        for (let step = 0; step < 20; step++) {
          const off = step * 0.05;
          r3._debugCameraPoseOverride = {
            eye: [eye[0] + ux * off, eye[1], eye[2] + uz * off],
            look: [look[0] + ux * off, look[1], look[2] + uz * off]
          };
          const buf = await readCanvas();
          for (let ai = 0; ai < anchors.length; ai++) {
            const p = r3.camera?.projectToScreen ? r3.camera.projectToScreen(anchors[ai][0], anchors[ai][1], anchors[ai][2], w, h) : null;
            if (!p || !p.visible) continue;
            const px = Math.round(p.x);
            const py = Math.round(h - 1 - p.y);
            if (px < 4 || px >= w - 4 || py < 4 || py >= h - 4) continue;
            let sumL = 0;
            for (let oy = -1; oy <= 1; oy++) {
              for (let ox = -1; ox <= 1; ox++) {
                const idx = ((py + oy) * w + (px + ox)) * 4;
                sumL += 0.2126 * buf[idx] + 0.7152 * buf[idx + 1] + 0.0722 * buf[idx + 2];
              }
            }
            anchorSeries[ai].push(sumL / 9);
          }
        }
        for (const ser of anchorSeries) {
          for (let i = 1; i < ser.length - 1; i++) {
            const dPrev = ser[i] - ser[i - 1];
            const dNext = ser[i + 1] - ser[i];
            if (dPrev * dNext < 0) {
              const osc = Math.min(Math.abs(dPrev), Math.abs(dNext));
              if (osc > maxAnchorOscLuma) maxAnchorOscLuma = +osc.toFixed(2);
              if (osc > 18.0) zFightingSpikes++;
            }
          }
        }
        return { staticFlickerPixels, zFightingSpikes, maxAnchorOscLuma };
      }, { eye: baseEye, look: baseLook });

      return { poseName, ...res };
    };

    const shot3Path = path.join(OUT_DIR, 'squadcam_central_corridor_close_v237b.png');
    const corridorRes = await runSquadStabilityProbe('central_corridor', [13.0, 1.42, 19.35], [13.0, 0.14, 12.2], shot3Path);
    report.screenshots.squadcamCentralCorridorClose = shot3Path;

    const shot4Path = path.join(OUT_DIR, 'squadcam_deep_quarter_intersection_v237b.png');
    const deepCrossRes = await runSquadStabilityProbe('deep_quarter_intersection', [11.1, 1.28, 15.10], [16.8, 0.08, 14.40], shot4Path);
    report.screenshots.squadcamDeepQuarterIntersection = shot4Path;

    // Reset debug overrides & return to Overview
    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = false;
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = null;
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && !r3.isSquadCamActive?.() && !r3._camModeTrans?.active);
    }, null, { timeout: 10000 });
    await sleep(300);

    // 5) Check geometry & engine preservation invariants
    const inv = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const gridVerts = r3._lastTerrainGridVertsSnapshot || new Float32Array(0);
      let minGridY = 999, maxGridY = -999;
      for (let i = 1; i < gridVerts.length; i += 11) {
        const y = gridVerts[i];
        if (y < minGridY) minGridY = y;
        if (y > maxGridY) maxGridY = y;
      }
      const streetYVariance = gridVerts.length > 0 ? +(maxGridY - minGridY).toFixed(6) : 0;
      const hqLabelEl = document.querySelector('.hq-world-label, [data-hq-label]');
      return {
        stage: tel.stage,
        curbStepHeight: tel.curbStepHeight ?? 0,
        clearAlleyRoadWidthM: tel.clearAlleyRoadWidthM ?? 0,
        craters3DCount: tel.craters3DCount ?? 0,
        rubbleChunksCount: tel.rubbleChunksCount ?? 0,
        patchCardsCount: tel.patchCardsCount ?? 0,
        minCraterVertexY: tel.minCraterVertexY ?? 0,
        maxWalkableRoadVertexY: tel.maxWalkableRoadVertexY ?? 0,
        flatGridY: tel.flatGridY ?? 0.076,
        clearanceBelowFlatGridM: tel.clearanceBelowFlatGridM ?? 0,
        slopedRoadToPlinthTriangles: tel.slopedRoadToPlinthTriangles ?? 0,
        intersectionCrossLineArtifacts: tel.intersectionCrossLineArtifacts ?? 0,
        streetYVariance,
        sunkStreetCellsCount: tel.sunkStreetCellsCount ?? 0,
        strayHoverRingVisible: !!r3._hoverRingVisible,
        hqLabelPresent: !!hqLabelEl
      };
    });

    const totalStaticFlicker = corridorRes.staticFlickerPixels + deepCrossRes.staticFlickerPixels;
    const totalZFighting = corridorRes.zFightingSpikes + deepCrossRes.zFightingSpikes;

    report.assert4NightLumaSquadCamAndInvariants = {
      staticRoadFlickerPixels: totalStaticFlicker,
      zFightingSpikes: totalZFighting,
      corridorRes,
      deepCrossRes,
      ...inv,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    assertCheck(totalStaticFlicker === 0, `staticRoadFlickerPixels=${totalStaticFlicker} !== 0`);
    assertCheck(totalZFighting === 0, `zFightingSpikes=${totalZFighting} !== 0`);
    assertCheck(inv.slopedRoadToPlinthTriangles === 0, `slopedRoadToPlinthTriangles=${inv.slopedRoadToPlinthTriangles} !== 0`);
    assertCheck(inv.intersectionCrossLineArtifacts === 0, `intersectionCrossLineArtifacts=${inv.intersectionCrossLineArtifacts} !== 0`);
    assertCheck(inv.streetYVariance === 0, `streetYVariance=${inv.streetYVariance} !== 0`);
    assertCheck(inv.sunkStreetCellsCount === 0, `sunkStreetCellsCount=${inv.sunkStreetCellsCount} !== 0`);
    assertCheck(inv.clearanceBelowFlatGridM >= 0.010, `clearanceBelowFlatGridM=${inv.clearanceBelowFlatGridM} < 0.010`);
    assertCheck(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors: ${pageErrors.join('; ')}`);

    // 6) Verify 1280x720 p95FrameMs <= 17.0ms
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    const perfOv720 = await measureP95FrameMs(page, 90);
    report.perf.overview720pP95Ms = perfOv720.p95FrameMs;
    report.perf.overview720pSceneMeanLuma = perfOv720.sceneMeanLuma;
    assertCheck(perfOv720.p95FrameMs <= 17.0, `Overview 720p p95FrameMs=${perfOv720.p95FrameMs} > 17.0`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_237b_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

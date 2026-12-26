import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const getArg = (name, defVal) => {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : defVal;
};

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=232a');
const EXPECT_CACHE_BUST = getArg('--expect-v', '232a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_232a_local_verify'));
const CAPTURE_SHOTS = getArg('--shots', '1') !== '0';

fs.mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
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
    assert1ForegroundReadability: {},
    assert2WarmLampVsColdSteel: {},
    assert3NorthDepthFade: {},
    assert4DepthOcclusionAndSquadCam: {},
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
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2
        ? (activeLocalReqs++, Promise.resolve())
        : new Promise((res) => waitQueue.push(res));
      const releaseSlot = () => {
        const next = waitQueue.shift();
        if (next) next();
        else activeLocalReqs--;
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
              await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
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
    await sleep(300);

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
        lang: 'ru',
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

    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(400);

    // Capture full 1920x1080 Overview screenshot + 2x foreground wire & lamp close-up crop
    if (CAPTURE_SHOTS) {
      const pFull = path.join(OUT_DIR, 'full_1080p_overview_wires.png');
      await page.screenshot({ path: pFull, type: 'png' });
      report.screenshots.full1080pOverviewWires = pFull;

      const fgCropRect = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3 = loop.renderer.renderer3d;
        const pL = r3.projectTileToScreen(s, 5, 9, 2.2);
        const pR = r3.projectTileToScreen(s, 11, 9, 2.2);
        const pTop = r3.projectTileToScreen(s, 8, 8, 3.2);
        const pBot = r3.projectTileToScreen(s, 8, 12, 0.2);
        const minX = Math.max(0, Math.floor(Math.min(pL?.x ?? 520, pR?.x ?? 1380) - 60));
        const maxX = Math.min(window.innerWidth, Math.ceil(Math.max(pL?.x ?? 520, pR?.x ?? 1380) + 60));
        const minY = Math.max(95, Math.floor((pTop?.y ?? 280) - 20));
        const maxY = Math.min(window.innerHeight - 135, Math.ceil((pBot?.y ?? 760) + 25));
        return { x: minX, y: minY, width: Math.max(400, maxX - minX), height: Math.max(260, maxY - minY) };
      });
      const rawBuf = await page.screenshot({ clip: fgCropRect, type: 'png' });
      const up2x = await page.evaluate(async ([b64, w, h]) => {
        const im = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + b64; });
        const cv = document.createElement('canvas');
        cv.width = w * 2; cv.height = h * 2;
        const cx = cv.getContext('2d');
        cx.imageSmoothingEnabled = false;
        cx.drawImage(im, 0, 0, w * 2, h * 2);
        return cv.toDataURL('image/png').split(',')[1];
      }, [rawBuf.toString('base64'), fgCropRect.width, fgCropRect.height]);
      const pCrop = path.join(OUT_DIR, 'crop_foreground_wires_steel_and_warm_glint.png');
      fs.writeFileSync(pCrop, Buffer.from(up2x, 'base64'));
      report.screenshots.cropForegroundWires2x = pCrop;
    }

    // Freeze scene & capture paired page.screenshot() with streetWires ON vs OFF for exact pixel-level wire readability, warm glint & north fade!
    const measureWiresOnViewport = async (vpLabel) => {
      await page.evaluate(() => {
        const loop = window.__gzLoop, s = loop.state, r3 = loop.renderer.renderer3d;
        window.__audit232Saved = {
          perfNow: performance.now.bind(performance),
          dateNow: Date.now.bind(Date),
          camUpdate: r3.camera.update ? r3.camera.update.bind(r3.camera) : null,
          vfxUpdate: r3.vfx?.updateAndRender ? r3.vfx.updateAndRender.bind(r3.vfx) : null
        };
        let simNow = window.__audit232Saved.perfNow();
        let simDate = window.__audit232Saved.dateNow();
        performance.now = () => simNow;
        Date.now = () => simDate;
        for (let i = 0; i < 36; i++) { simNow += 16.67; simDate += 17; loop.renderer.render(s, loop.uiState || {}); }
        if (r3.camera.update) r3.camera.update = () => {};
        if (r3.vfx) r3.vfx.updateAndRender = () => {};
        loop.renderer.render(s, loop.uiState || {});
      });
      const b64With = (await page.screenshot({ type: 'png' })).toString('base64');

      await page.evaluate(() => {
        const loop = window.__gzLoop, s = loop.state, r3 = loop.renderer.renderer3d;
        const wb = r3.cache._map.get('prop:streetWires');
        window.__audit232WireCnt = wb ? wb.count : 0;
        if (wb) wb.count = 0;
        loop.renderer.render(s, loop.uiState || {});
      });
      const b64Without = (await page.screenshot({ type: 'png' })).toString('base64');

      return await page.evaluate(async ([a64, b64, lbl]) => {
        const loop = window.__gzLoop, s = loop.state, r3 = loop.renderer.renderer3d;
        const saved = window.__audit232Saved || {};
        try {
          const loadImg = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = 'data:image/png;base64,' + src; });
          const [imA, imB] = await Promise.all([loadImg(a64), loadImg(b64)]);
          const W = imA.naturalWidth || window.innerWidth;
          const H = imA.naturalHeight || window.innerHeight;
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
          const cx = cv.getContext('2d', { willReadFrequently: true });
          cx.drawImage(imA, 0, 0, W, H); const dA = cx.getImageData(0, 0, W, H).data;
          cx.clearRect(0, 0, W, H); cx.drawImage(imB, 0, 0, W, H); const dB = cx.getImageData(0, 0, W, H).data;

          const luma = (buf, x, y) => {
            const ix = Math.max(0, Math.min(W - 1, Math.round(x)));
            const iy = Math.max(0, Math.min(H - 1, Math.round(y)));
            const o = (iy * W + ix) * 4;
            return 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
          };

          const rawW = r3._rawStreetWiresArr;
          const mW = (s.width || 18) * 2.0;
          const mH = (s.height || 14) * 2.0;
          const activeLamps = (r3._streetLamps || []).filter((lp) => lp && !lp.broken);
          const hudEls = document.querySelectorAll('#hud6a-top-stack, #hud6a-minimap-dock, #hud6a-weapon, #hud6a-actions, #hud6a-squad-strip, #hud6a-end-turn');
          const hudRects = Array.from(hudEls).map((el) => el.getBoundingClientRect());
          const inHud = (x, y) => hudRects.some((r) => x >= r.left - 8 && x <= r.right + 8 && y >= r.top - 8 && y <= r.bottom + 8);
          const nearUnitBadge = (x, y) => (s.units || []).some((u) => {
            if (!u || !u.alive) return false;
            const sp = r3.camera.projectToScreen((u.x + 0.5) * 2.0, 1.85, (u.y + 0.5) * 2.0, W, H);
            return sp && sp.visible && Math.abs(sp.x - x) < 28 && Math.abs(sp.y - y) < 28;
          });

          // Sample triangles from `rawW` across South foreground (`zNorm >= 0.62`) and North deep (`zNorm <= 0.35`)
          const southDeltas = [];
          const southLumas = [];
          const northDeltas = [];
          let brightWhiteWirePixels = 0;
          let maxWireLuma = 0;
          const seenBucketS = new Set();
          const seenBucketN = new Set();

          for (let ti = 0; rawW && ti + 32 < rawW.length; ti += 33) {
            const cxW = (rawW[ti] + rawW[ti + 11] + rawW[ti + 22]) / 3.0;
            const cyW = (rawW[ti + 1] + rawW[ti + 12] + rawW[ti + 23]) / 3.0;
            const czW = (rawW[ti + 2] + rawW[ti + 13] + rawW[ti + 24]) / 3.0;
            if (cxW < 2.0 || cxW > mW - 2.0 || czW < 1.0 || czW > mH - 1.0) continue;
            const sp = r3.camera.projectToScreen(cxW, cyW, czW, W, H);
            if (!sp || !sp.visible || sp.x < 40 || sp.x > W - 40 || sp.y < 110 || sp.y > H - 150) continue;
            if (inHud(sp.x, sp.y) || nearUnitBadge(sp.x, sp.y)) continue;

            // Find strongest wire pixel in 5x5 neighborhood where Frame A != Frame B
            let bestDiff = 0, bestPx = -1, bestPy = -1;
            for (let dy = -2; dy <= 2; dy++) {
              for (let dx = -2; dx <= 2; dx++) {
                const px = Math.round(sp.x + dx), py = Math.round(sp.y + dy);
                const o = (py * W + px) * 4;
                const dl = luma(dA, px, py) - luma(dB, px, py);
                if (dl > bestDiff) {
                  bestDiff = dl; bestPx = px; bestPy = py;
                }
              }
            }
            if (bestDiff < 2.0 || bestPx < 0) continue;
            const oB = (bestPy * W + bestPx) * 4;
            const rW = dA[oB], gW = dA[oB + 1], bW = dA[oB + 2];
            const wireL = 0.2126 * rW + 0.7152 * gW + 0.0722 * bW;
            if (wireL > maxWireLuma) maxWireLuma = wireL;
            if (rW > 195 && gW > 195 && bW > 195) brightWhiteWirePixels++;

            // Measure local asphalt background 5px away perpendicular/around the wire
            let bgSum = 0, bgCnt = 0;
            for (const [ox, oy] of [[0, -5], [0, 5], [-5, 0], [5, 0]]) {
              const bx = bestPx + ox, by = bestPy + oy;
              if (Math.abs(luma(dA, bx, by) - luma(dB, bx, by)) < 1.5) {
                bgSum += luma(dA, bx, by);
                bgCnt++;
              }
            }
            const localDelta = bgCnt > 0 ? (wireL - bgSum / bgCnt) : bestDiff;
            const zN = czW / mH;
            const bKey = `${Math.round(cxW * 0.8)},${Math.round(czW * 0.8)}`;
            if (zN >= 0.62 && !seenBucketS.has(bKey)) {
              seenBucketS.add(bKey);
              southDeltas.push(localDelta);
              southLumas.push(wireL);
            } else if (zN <= 0.35 && !seenBucketN.has(bKey)) {
              seenBucketN.add(bKey);
              northDeltas.push(bestDiff);
            }
          }

          const avg = (arr) => arr.length > 0 ? +(arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2) : 0;
          const southWireContrast = avg(southDeltas);
          const southAvgLuma = avg(southLumas);
          const northWireContrast = avg(northDeltas);

          // Check honest DEPTH_TEST: check `render()` source for wires block
          const renderSrc = String(r3.render);
          const wIdx = renderSrc.indexOf('prop:streetWiresSq');
          const wSlice = wIdx >= 0 ? renderSrc.slice(Math.max(0, wIdx - 120), wIdx + 750) : '';
          const wiresUseDepthTest = wSlice.includes('gl.enable(gl.DEPTH_TEST)') && wSlice.includes('gl.depthFunc(gl.LEQUAL)') && !wSlice.includes('gl.disable(gl.DEPTH_TEST)');

          return {
            viewport: [W, H],
            label: lbl,
            telemetry: r3._streetWiresVisualTelemetry,
            southSamples: southDeltas.length,
            wireDeltaLuma: southWireContrast,
            southAvgLuma,
            maxWireLuma: +maxWireLuma.toFixed(2),
            brightWhiteWirePixels,
            northSamples: northDeltas.length,
            northWireContrast,
            northToSouthScreenRatio: southWireContrast > 0 ? +(northWireContrast / southWireContrast).toFixed(3) : 0,
            wiresUseDepthTest,
            activeLampsCount: activeLamps.length
          };
        } finally {
          const wb = r3.cache._map.get('prop:streetWires');
          if (wb && window.__audit232WireCnt > 0) wb.count = window.__audit232WireCnt;
          if (saved.camUpdate) r3.camera.update = saved.camUpdate;
          if (saved.vfxUpdate && r3.vfx) r3.vfx.updateAndRender = saved.vfxUpdate;
          if (saved.perfNow) performance.now = saved.perfNow;
          if (saved.dateNow) Date.now = saved.dateNow;
          loop.renderer.render(s, loop.uiState || {});
        }
      }, [b64With, b64Without, vpLabel]);
    };

    const m1080 = await measureWiresOnViewport('overview1080p');
    const tel = m1080.telemetry || {};

    report.assert1ForegroundReadability.overview1080p = {
      southSamples: m1080.southSamples,
      wireDeltaLuma: m1080.wireDeltaLuma,
      southAvgLuma: m1080.southAvgLuma,
      maxWireLuma: m1080.maxWireLuma,
      brightWhiteWirePixels: m1080.brightWhiteWirePixels,
      wireRadiusM: tel.wireRadiusM
    };
    assertCheck(m1080.southSamples >= 4, `Expected >= 4 foreground wire samples, got ${m1080.southSamples}`);
    assertCheck(m1080.wireDeltaLuma >= 12.0 && m1080.wireDeltaLuma <= 38.0,
      `1080p wireDeltaLuma=${m1080.wireDeltaLuma} outside [+12..+38]`);
    assertCheck(m1080.maxWireLuma < 150.0, `1080p maxWireLuma=${m1080.maxWireLuma} >= 150`);
    assertCheck(m1080.brightWhiteWirePixels === 0, `1080p brightWhiteWirePixels=${m1080.brightWhiteWirePixels} > 0`);

    report.assert2WarmLampVsColdSteel = {
      activeLampsCount: tel.activeLampsCount,
      warmNearCount: tel.warmNearCount,
      warmNearRgtB: tel.warmNearRgtB,
      warmRatio: tel.warmNearCount > 0 ? +(tel.warmNearRgtB / tel.warmNearCount).toFixed(3) : 0,
      coldFarCount: tel.coldFarCount,
      coldFarBgtR: tel.coldFarBgtR,
      coldRatio: tel.coldFarCount > 0 ? +(tel.coldFarBgtR / tel.coldFarCount).toFixed(3) : 0
    };
    assertCheck(tel.warmNearCount > 0 && tel.warmNearRgtB / tel.warmNearCount >= 0.85,
      `Warm lamp glint check failed: ${JSON.stringify(report.assert2WarmLampVsColdSteel)}`);
    assertCheck(tel.coldFarCount > 0 && tel.coldFarBgtR === tel.coldFarCount,
      `Cold steel balance check failed: ${JSON.stringify(report.assert2WarmLampVsColdSteel)}`);

    report.assert3NorthDepthFade = {
      southVertsAvgLuma: tel.southVertsAvgLuma,
      northVertsAvgLuma: tel.northVertsAvgLuma,
      northToSouthVertRatio: tel.northToSouthVertRatio,
      southWireContrast: m1080.wireDeltaLuma,
      northWireContrast: m1080.northWireContrast,
      northToSouthScreenRatio: m1080.northToSouthScreenRatio
    };
    assertCheck(tel.northToSouthVertRatio > 0 && tel.northToSouthVertRatio <= 0.60,
      `northToSouthVertRatio=${tel.northToSouthVertRatio} > 0.60`);
    assertCheck(m1080.northToSouthScreenRatio <= 0.60,
      `northToSouthScreenRatio=${m1080.northToSouthScreenRatio} > 0.60`);

    // Overview p95 frame time (120 rAF frames)
    const ovP95 = await page.evaluate(() => new Promise((resolve) => {
      const dts = []; let last = performance.now(), n = 0;
      const tick = (now) => {
        if (n > 0) dts.push(now - last);
        last = now;
        if (++n < 121) requestAnimationFrame(tick);
        else { dts.sort((a, b) => a - b); resolve(+dts[Math.floor(dts.length * 0.95)].toFixed(2)); }
      };
      requestAnimationFrame(tick);
    }));
    report.perfAndInvariants.overviewP95FrameMs = ovP95;
    assertCheck(ovP95 <= 17.0, `Overview p95FrameMs=${ovP95}ms > 17.0ms`);

    // SquadCam screenshot & p95
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 10000 });
    await sleep(400);

    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_wires_street.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCamWiresStreet = pSq;
    }

    const sqP95 = await page.evaluate(() => new Promise((resolve) => {
      const dts = []; let last = performance.now(), n = 0;
      const tick = (now) => {
        if (n > 0) dts.push(now - last);
        last = now;
        if (++n < 121) requestAnimationFrame(tick);
        else { dts.sort((a, b) => a - b); resolve(+dts[Math.floor(dts.length * 0.95)].toFixed(2)); }
      };
      requestAnimationFrame(tick);
    }));
    report.perfAndInvariants.squadCamP95FrameMs = sqP95;
    assertCheck(sqP95 <= 17.0, `SquadCam p95FrameMs=${sqP95}ms > 17.0ms`);

    report.assert4DepthOcclusionAndSquadCam = {
      wiresUseDepthTest: m1080.wiresUseDepthTest,
      squadCamActiveVerified: true
    };
    assertCheck(m1080.wiresUseDepthTest, 'Wires must render with DEPTH_TEST LEQUAL');

    // Exit SquadCam and verify 1280x720 foreground wire readability
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await sleep(1050);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    const m720 = await measureWiresOnViewport('overview720p');
    report.assert1ForegroundReadability.overview720p = {
      southSamples: m720.southSamples,
      wireDeltaLuma: m720.wireDeltaLuma,
      maxWireLuma: m720.maxWireLuma,
      brightWhiteWirePixels: m720.brightWhiteWirePixels
    };
    assertCheck(m720.southSamples >= 3 && m720.wireDeltaLuma >= 10.0 && m720.wireDeltaLuma <= 40.0 && m720.maxWireLuma < 150.0 && m720.brightWhiteWirePixels === 0,
      `720p wire readability check failed: ${JSON.stringify(report.assert1ForegroundReadability.overview720p)}`);

    report.perfAndInvariants.consoleErrorsCount = consoleErrors.length;
    report.perfAndInvariants.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

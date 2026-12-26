import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const getArg = (name, defVal) => {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : defVal;
};

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=235a');
const EXPECT_CACHE_BUST = getArg('--expect-v', '235a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_235a_local_verify'));
const CAPTURE_SHOTS = getArg('--shots', '1') !== '0';

fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, frames = 120) {
  return await page.evaluate((numFrames) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let n = 0;
    let lumaSample = 0;
    const tick = (now) => {
      if (n > 0) dts.push(now - last);
      last = now;
      if (++n <= numFrames) {
        requestAnimationFrame(tick);
      } else {
        dts.sort((a, b) => a - b);
        const p95 = +dts[Math.floor(dts.length * 0.95)].toFixed(2);
        try {
          const r3 = window.__gzLoop?.renderer?.renderer3d;
          const cv = r3?.canvas;
          if (cv && cv.width > 0 && cv.height > 0) {
            const tmp = document.createElement('canvas');
            tmp.width = 160;
            tmp.height = 90;
            const ctx = tmp.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(cv, 0, 0, 160, 90);
            const d = ctx.getImageData(0, 0, 160, 90).data;
            let sum = 0;
            const cnt = 160 * 90;
            for (let i = 0; i < d.length; i += 4) {
              sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            }
            lumaSample = +(sum / cnt).toFixed(2);
          }
        } catch (_e) {}
        resolve({ p95FrameMs: p95, sceneMeanLuma: lumaSample });
      }
    };
    requestAnimationFrame(tick);
  }), frames);
}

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
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    url: TARGET_URL,
    ok: false,
    cacheBustVerified: false,
    cleanRoadsGeometry: {},
    assert1CleanAsphaltAndIntersections: {},
    assert2NoStrayHoverRingAndCleanDoubleRing: {},
    assert3MoveZoneReadabilityAndZeroZFighting: {},
    preservedInvariants: {},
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
    await sleep(350);

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    // Start battle via real UI click on #menu-route-bakhmut (NO subsequent mouse move!) to test real startup cursor state
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    // Skip flyover / ops briefing cleanly if active, without moving mouse pointer over canvas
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
    await sleep(750);

    // ── Check Assert #2 Part A IMMEDIATELY on startup (before any mouse move on the map!) ──
    const startupHoverCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(s, loop.uiState || {});
      return {
        activeMapPointerHover: Boolean(r3._activeMapPointerHover),
        circularHoverReticleActive: Boolean(r3._lastCircularHoverReticle3DActive),
        squadCamReticleVisible: Boolean(r3._squadCamHoverReticleTelemetry?.squadCamHoverTargetReticleVisible),
        stateHoverTile: s.hoverTile ? { ...s.hoverTile } : null
      };
    });

    // Ensure ШТ-2 is selected via DOM click on roster tile (cursor is on bottom HUD, NOT map canvas!)
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(450);

    // Capture Full 1080p Overview Screenshot (with tactical move zone ON, clean streets, 0 stray hover ring)
    if (CAPTURE_SHOTS) {
      const pOv = path.join(OUT_DIR, 'full_1080p_clean_roads_overview.png');
      await page.screenshot({ path: pOv, type: 'png' });
      report.screenshots.full1080pCleanRoadsOverview = pOv;
    }

    // ── Assert #1: Clean Asphalt & Intersections (`window.__gzHideGroundOverlays = true`) ──
    const assert1Result = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const vw = Math.max(1, r3.viewW || window.innerWidth);
      const vh = Math.max(1, r3.viewH || window.innerHeight);
      const W = r3.canvas.width || vw;
      const H = r3.canvas.height || vh;
      const dprX = W / vw;
      const dprY = H / vh;

      const origPerf = performance.now.bind(performance);
      const origDate = Date.now.bind(Date);
      const fNow = origPerf();
      const fDate = origDate();
      performance.now = () => fNow;
      Date.now = () => fDate;

      let imgOnData = null;
      let imgOffData = null;
      try {
        window.__gzHideGroundOverlays = false;
        loop.renderer.render(s, loop.uiState || {});
        const cv = document.createElement('canvas');
        cv.width = W;
        cv.height = H;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(r3.canvas, 0, 0, W, H);
        imgOnData = cx.getImageData(0, 0, W, H).data;

        window.__gzHideGroundOverlays = true;
        loop.renderer.render(s, loop.uiState || {});
        cx.clearRect(0, 0, W, H);
        cx.drawImage(r3.canvas, 0, 0, W, H);
        imgOffData = cx.getImageData(0, 0, W, H).data;
      } finally {
        window.__gzHideGroundOverlays = false;
        performance.now = origPerf;
        Date.now = origDate;
        loop.renderer.render(s, loop.uiState || {});
      }

      // Build screen-space exclusion mask for overhead wires, street poles & 3D unit silhouettes so we sample pure asphalt
      const maskCv = document.createElement('canvas');
      maskCv.width = W;
      maskCv.height = H;
      const mCtx = maskCv.getContext('2d', { willReadFrequently: true });
      mCtx.clearRect(0, 0, W, H);
      mCtx.fillStyle = '#FFFFFF';
      mCtx.strokeStyle = '#FFFFFF';

      const projectPt = (wx, wy, wz) => {
        const sp = r3.camera.projectToScreen(wx, wy, wz, vw, vh);
        if (!sp || !sp.visible) return null;
        return [sp.x * dprX, sp.y * dprY];
      };

      // Mask standing poles & their upper horizontal crossarms (y = 2.54m)
      for (const pl of (r3._streetPoles || [])) {
        if (!pl || pl.kind === 'fallen_stump') continue;
        const px = Number.isFinite(pl.px) ? pl.px : pl.x;
        const pz = Number.isFinite(pl.pz) ? pl.pz : pl.z;
        const pBot = projectPt(px, 0.0, pz);
        const pTop = projectPt(px, 2.8, pz);
        if (pBot && pTop) {
          mCtx.lineWidth = 14 * dprX;
          mCtx.beginPath();
          mCtx.moveTo(pBot[0], pBot[1]);
          mCtx.lineTo(pTop[0], pTop[1]);
          mCtx.stroke();
        }
        for (const [ax0, az0, ax1, az1] of [[px - 0.35, pz, px + 0.35, pz], [px, pz - 0.35, px, pz + 0.35]]) {
          const cA = projectPt(ax0, 2.56, az0);
          const cB = projectPt(ax1, 2.56, az1);
          if (cA && cB) {
            mCtx.lineWidth = 12 * dprX;
            mCtx.beginPath();
            mCtx.moveTo(cA[0], cA[1]);
            mCtx.lineTo(cB[0], cB[1]);
            mCtx.stroke();
          }
        }
      }
      // Mask active sodium streetlamp ground light cones so cell stdDev measures asphalt surface uniformity rather than lamp cone falloff
      for (const lp of (r3._streetLamps || [])) {
        if (!lp || lp.broken) continue;
        const pLampGnd = projectPt(lp.x, 0.02, lp.z);
        if (pLampGnd) {
          mCtx.beginPath();
          mCtx.arc(pLampGnd[0], pLampGnd[1], 56 * dprX, 0, Math.PI * 2);
          mCtx.fill();
        }
      }
      // Mask armored vehicle forward headlight beams (2.5m ahead of tanks/APCs)
      for (const u of (s.units || [])) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'supply_truck' || u.typeId === 'tec') {
          const pBeam = projectPt((u.x + 0.5) * 2.0, 0.05, (u.y - 0.6) * 2.0);
          if (pBeam) {
            mCtx.beginPath();
            mCtx.arc(pBeam[0], pBeam[1], 48 * dprX, 0, Math.PI * 2);
            mCtx.fill();
          }
        }
      }
      // Mask overhead wire vertices projected onto screen
      const maskWireArr = (arr) => {
        if (!arr || arr.length < 33) return;
        for (let i = 0; i + 32 < arr.length; i += 33) {
          const pA = projectPt(arr[i], arr[i + 1], arr[i + 2]);
          const pB = projectPt(arr[i + 11], arr[i + 12], arr[i + 13]);
          if (pA && pB) {
            mCtx.lineWidth = 8 * dprX;
            mCtx.beginPath();
            mCtx.moveTo(pA[0], pA[1]);
            mCtx.lineTo(pB[0], pB[1]);
            mCtx.stroke();
          }
        }
      };
      maskWireArr(r3._rawStreetWiresArr);
      maskWireArr(r3._rawBldgWiresArr);

      // Mask 3D units & HQ
      for (const u of (s.units || [])) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        const pU = projectPt((u.x + 0.5) * 2.0, 0.65, (u.y + 0.5) * 2.0);
        if (pU) {
          mCtx.beginPath();
          mCtx.arc(pU[0], pU[1], 44 * dprX, 0, Math.PI * 2);
          mCtx.fill();
        }
      }

      const excl = mCtx.getImageData(0, 0, W, H).data;
      const isCleanAsphaltPx = (px, py) => {
        const ix = Math.round(px);
        const iy = Math.round(py);
        if (ix < 20 || ix >= W - 20 || iy < 20 || iy >= H - 20) return false;
        return excl[(iy * W + ix) * 4] < 20;
      };
      const lumaOffAt = (px, py) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(px)));
        const iy = Math.max(0, Math.min(H - 1, Math.round(py)));
        const o = (iy * W + ix) * 4;
        return 0.2126 * imgOffData[o] + 0.7152 * imgOffData[o + 1] + 0.0722 * imgOffData[o + 2];
      };
      const lumaOnAt = (px, py) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(px)));
        const iy = Math.max(0, Math.min(H - 1, Math.round(py)));
        const o = (iy * W + ix) * 4;
        return 0.2126 * imgOnData[o] + 0.7152 * imgOnData[o + 1] + 0.0722 * imgOnData[o + 2];
      };

      const isOccupied = (gx, gy) =>
        (s.units || []).some((u) => u && u.alive && u.embarkedInId == null && Math.abs(u.x - gx) <= 0 && Math.abs(u.y - gy) <= 0);

      // Sample open unobstructed foreground & central street/intersection cells
      const candidateCells = [
        [8, 13], [7, 12], [8, 12], [9, 12], [10, 12], [11, 12], [12, 12],
        [7, 11], [10, 11], [11, 11], [12, 11],
        [6, 10], [8, 10], [10, 10], [12, 10]
      ];
      const cellReports = [];
      let allLumas = [];
      let maxCellStdDev = 0;
      let sumCellStdDev = 0;

      for (const [gx, gy] of candidateCells) {
        const tl = s.grid?.[gy]?.[gx];
        if (!tl || (tl.type !== 'road' && tl.type !== 'grass')) continue;
        if (isOccupied(gx, gy) || isOccupied(gx, gy + 1)) continue;
        const samples = [];
        for (let uz = 0.22; uz <= 0.78; uz += 0.08) {
          for (let ux = 0.22; ux <= 0.78; ux += 0.08) {
            const pt = projectPt((gx + ux) * 2.0, 0.004, (gy + uz) * 2.0);
            if (!pt || !isCleanAsphaltPx(pt[0], pt[1])) continue;
            samples.push(lumaOffAt(pt[0], pt[1]));
          }
        }
        if (samples.length < 14) continue;
        const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
        const variance = samples.reduce((a, b) => a + (b - mean) * (b - mean), 0) / samples.length;
        const stdDev = Math.sqrt(variance);
        if (stdDev > maxCellStdDev) maxCellStdDev = stdDev;
        sumCellStdDev += stdDev;
        allLumas = allLumas.concat(samples);
        cellReports.push({
          cell: [gx, gy],
          samples: samples.length,
          meanLuma: +mean.toFixed(2),
          stdDevLuma: +stdDev.toFixed(2)
        });
      }

      const meanAsphaltLuma = allLumas.length > 0
        ? +(allLumas.reduce((a, b) => a + b, 0) / allLumas.length).toFixed(2)
        : 0;
      const avgCellStdDevLuma = cellReports.length > 0
        ? +(sumCellStdDev / cellReports.length).toFixed(2)
        : 99;
      const maxAsphaltCellStdDevLuma = +maxCellStdDev.toFixed(2);

      // Scan open intersections for crossing stripe/rail/curb step artifacts
      const intersections = [[6, 10], [10, 10], [8, 12], [10, 12], [6, 12]];
      let intersectionCrossLineArtifacts = 0;
      const intersectionScans = [];
      for (const [ix, iy] of intersections) {
        if (isOccupied(ix, iy) || isOccupied(ix, iy + 1)) continue;
        let stepSpikesH = 0;
        let stepSpikesV = 0;
        let prevL = null;
        for (let u = 0.16; u <= 0.84; u += 0.04) {
          const pt = projectPt((ix + u) * 2.0, 0.004, (iy + 0.5) * 2.0);
          if (!pt || !isCleanAsphaltPx(pt[0], pt[1])) { prevL = null; continue; }
          const L = lumaOffAt(pt[0], pt[1]);
          if (prevL !== null && Math.abs(L - prevL) > 7.5) stepSpikesH++;
          prevL = L;
        }
        prevL = null;
        for (let v = 0.16; v <= 0.84; v += 0.04) {
          const pt = projectPt((ix + 0.5) * 2.0, 0.004, (iy + v) * 2.0);
          if (!pt || !isCleanAsphaltPx(pt[0], pt[1])) { prevL = null; continue; }
          const L = lumaOffAt(pt[0], pt[1]);
          if (prevL !== null && Math.abs(L - prevL) > 7.5) stepSpikesV++;
          prevL = L;
        }
        if (stepSpikesH > 0 || stepSpikesV > 0) {
          intersectionCrossLineArtifacts += stepSpikesH + stepSpikesV;
        }
        intersectionScans.push({ intersection: [ix, iy], stepSpikesH, stepSpikesV });
      }

      // Check tile left of ШТАБ (8, 13): with overlays ON vs OFF, outside move-zone veil, zero stuck white `◎` ring!
      const hqUnit = (s.units || []).find((u) => u && u.alive && u.typeId === 'hq_bunker');
      const leftGx = hqUnit ? hqUnit.x - 1 : 8;
      const leftGy = hqUnit ? hqUnit.y : 13;
      let leftOfHqMaxWhiteSpike = 0;
      for (let ang = 0; ang < 16; ang++) {
        const a = (ang / 16) * Math.PI * 2;
        // Sample exact radius 0.34m of the circular target reticle `◎` around center of (8, 13)
        const wx = (leftGx + 0.5) * 2.0 + Math.cos(a) * 0.34;
        const wz = (leftGy + 0.5) * 2.0 + Math.sin(a) * 0.34;
        const pt = projectPt(wx, 0.042, wz);
        if (!pt || !isCleanAsphaltPx(pt[0], pt[1])) continue;
        const dOnOff = lumaOnAt(pt[0], pt[1]) - lumaOffAt(pt[0], pt[1]);
        if (dOnOff > leftOfHqMaxWhiteSpike) leftOfHqMaxWhiteSpike = dOnOff;
      }
      // Note: (8, 13) is inside ШТ-2's 3-AP reachable veil (`veilDelta ~ +6..+13`), whereas a white `◎` ring (`alpha=0.52`, `#8EA6BE`) spikes `+32..+55`!
      const leftOfHqHasReticleSpike = leftOfHqMaxWhiteSpike > 22.0;

      return {
        cleanRoadsTelemetry: r3.getCleanRoadsTelemetry?.() || null,
        testedCellsCount: cellReports.length,
        meanAsphaltLuma,
        asphaltCellStdDevLuma: maxAsphaltCellStdDevLuma,
        avgAsphaltCellStdDevLuma: avgCellStdDevLuma,
        intersectionCrossLineArtifacts,
        intersectionScans,
        cellReports,
        leftOfHqTile: [leftGx, leftGy],
        leftOfHqMaxOverlayDeltaLuma: +leftOfHqMaxWhiteSpike.toFixed(2),
        leftOfHqHasReticleSpike
      };
    });

    report.cleanRoadsGeometry = assert1Result.cleanRoadsTelemetry || {};
    report.assert1CleanAsphaltAndIntersections = {
      testedCellsCount: assert1Result.testedCellsCount,
      meanAsphaltLuma: assert1Result.meanAsphaltLuma,
      asphaltCellStdDevLuma: assert1Result.asphaltCellStdDevLuma,
      avgAsphaltCellStdDevLuma: assert1Result.avgAsphaltCellStdDevLuma,
      intersectionCrossLineArtifacts: assert1Result.intersectionCrossLineArtifacts,
      intersectionScans: assert1Result.intersectionScans,
      cellReports: assert1Result.cellReports
    };

    assertCheck(assert1Result.testedCellsCount >= 6, `Insufficient open street cells sampled: ${assert1Result.testedCellsCount}`);
    assertCheck(
      assert1Result.meanAsphaltLuma >= 15.0 && assert1Result.meanAsphaltLuma <= 34.0,
      `meanAsphaltLuma=${assert1Result.meanAsphaltLuma} outside [15 .. 34]`
    );
    assertCheck(
      assert1Result.asphaltCellStdDevLuma <= 6.5,
      `asphaltCellStdDevLuma=${assert1Result.asphaltCellStdDevLuma} > 6.5`
    );
    assertCheck(
      assert1Result.intersectionCrossLineArtifacts === 0,
      `intersectionCrossLineArtifacts=${assert1Result.intersectionCrossLineArtifacts} !== 0`
    );
    assertCheck(
      (assert1Result.cleanRoadsTelemetry?.clearanceBelowFlatGridM ?? 0) >= 0.015,
      `Street mesh clearance below Y_STREET_FLAT=${assert1Result.cleanRoadsTelemetry?.clearanceBelowFlatGridM} < 0.015m`
    );

    // ── Capture Side-by-Side 2x Pair Crop (`pair_crop_clean_asphalt_and_intersections.png`):
    //    Central intersection + southern line (`ШТ-2`, `ТНК-2`, `ШТАБ`, tile `(8, 13)` left of `ШТАБ`)
    //    with tactical move zone ON vs `window.__gzHideGroundOverlays = true` ──
    if (CAPTURE_SHOTS) {
      const cropRect = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3 = loop.renderer.renderer3d;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const pTL = r3.camera.projectToScreen(6.2 * 2.0, 0.2, 9.2 * 2.0, vw, vh);
        const pTR = r3.camera.projectToScreen(11.8 * 2.0, 0.2, 9.2 * 2.0, vw, vh);
        const pB  = r3.camera.projectToScreen(9.0 * 2.0, 0.0, 13.95 * 2.0, vw, vh);
        const x0 = Math.max(0, Math.floor(Math.min(pTL?.x ?? 560, pTR?.x ?? 1360) - 40));
        const x1 = Math.min(vw, Math.ceil(Math.max(pTL?.x ?? 560, pTR?.x ?? 1360) + 40));
        const y0 = Math.max(0, Math.floor(Math.min(pTL?.y ?? 420, pTR?.y ?? 420) - 45));
        const y1 = Math.min(vh - 115, Math.ceil((pB?.y ?? 900) + 24));
        return {
          x: x0,
          y: y0,
          width: Math.max(320, x1 - x0),
          height: Math.max(240, y1 - y0)
        };
      });

      await page.evaluate(() => {
        window.__gzHideGroundOverlays = false;
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      });
      const cropWithOverlayBuf = await page.screenshot({ clip: cropRect, type: 'png' });

      await page.evaluate(() => {
        window.__gzHideGroundOverlays = true;
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      });
      const cropCleanAsphaltBuf = await page.screenshot({ clip: cropRect, type: 'png' });

      await page.evaluate(() => {
        window.__gzHideGroundOverlays = false;
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      });

      const pairB64 = await page.evaluate(async ([b64On, b64Off]) => {
        const load = (src) => new Promise((res) => {
          const im = new Image();
          im.onload = () => res(im);
          im.src = 'data:image/png;base64,' + src;
        });
        const [imOn, imOff] = await Promise.all([load(b64On), load(b64Off)]);
        const scale = 1.5;
        const wScaled = Math.round(imOn.width * scale);
        const hScaled = Math.round(imOn.height * scale);
        const gap = 10;
        const headH = 36;
        const cv = document.createElement('canvas');
        cv.width = wScaled * 2 + gap;
        cv.height = hScaled + headH;
        const c = cv.getContext('2d');
        c.imageSmoothingEnabled = true;
        c.imageSmoothingQuality = 'high';
        c.fillStyle = '#090d14';
        c.fillRect(0, 0, cv.width, cv.height);
        c.fillStyle = '#dbe6f3';
        c.font = 'bold 14px sans-serif';
        c.fillText('ЗОНА ХОДА ВКЛ (ШТ-2, ТНК-2, ШТАБ, перекрёстки, 0 залипшего ◎)', 14, 23);
        c.fillText('ЧИСТОЕ ПОЛОТНО (__gzHideGroundOverlays = true, 0 сквозных линий и кругов)', wScaled + gap + 14, 23);
        c.drawImage(imOn, 0, headH, wScaled, hScaled);
        c.drawImage(imOff, wScaled + gap, headH, wScaled, hScaled);
        return cv.toDataURL('image/png').split(',')[1];
      }, [cropWithOverlayBuf.toString('base64'), cropCleanAsphaltBuf.toString('base64')]);

      const pPair = path.join(OUT_DIR, 'pair_crop_clean_asphalt_and_intersections.png');
      fs.writeFileSync(pPair, Buffer.from(pairB64, 'base64'));
      report.screenshots.pairCropCleanAsphaltAndIntersections = pPair;
    }

    // ── Assert #2 Part B & C: Active pointermove -> HUD leave -> АВТОБОЙ suppression + Double Ring Concentric Check ──
    const moveHoverPt = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const sp = r3.camera.projectToScreen(8.5 * 2.0, 0.042, 10.5 * 2.0, window.innerWidth, window.innerHeight);
      return sp && sp.visible ? { x: Math.round(sp.x), y: Math.round(sp.y) } : { x: 860, y: 540 };
    });
    await page.mouse.move(moveHoverPt.x, moveHoverPt.y);
    await sleep(160);
    const activeCanvasHoverState = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(loop.state, loop.uiState || {});
      return {
        activeMapPointerHover: Boolean(r3._activeMapPointerHover),
        reticleActiveOnMoveCell: Boolean(r3._lastCircularHoverReticle3DActive)
      };
    });

    // Move mouse onto bottom HUD button (#hud6a-end-turn) -> hover reticle must immediately hide!
    const hudEndBox = await page.locator('#hud6a-end-turn').boundingBox();
    if (hudEndBox) {
      await page.mouse.move(Math.round(hudEndBox.x + hudEndBox.width * 0.5), Math.round(hudEndBox.y + hudEndBox.height * 0.5));
      await sleep(140);
    }
    const hudLeaveHoverState = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(loop.state, loop.uiState || {});
      return {
        activeMapPointerHover: Boolean(r3._activeMapPointerHover),
        reticleActiveOverHud: Boolean(r3._lastCircularHoverReticle3DActive)
      };
    });

    // Move mouse back onto canvas, then start АВТОБОЙ via #hud6a-auto-overview -> hover reticle must stay hidden during АВТОБОЙ!
    await page.mouse.move(moveHoverPt.x, moveHoverPt.y);
    await sleep(100);
    await page.evaluate(() => {
      document.getElementById('hud6a-auto-overview')?.click();
    });
    await sleep(220);
    const autobattleHoverState = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(loop.state, loop.uiState || {});
      return {
        autoBattleActive: Boolean(loop.uiState?.autoBattleActive),
        activeMapPointerHover: Boolean(r3._activeMapPointerHover),
        reticleActiveDuringAutobattle: Boolean(r3._lastCircularHoverReticle3DActive)
      };
    });
    // Stop АВТОБОЙ immediately and re-select ШТ-2
    await page.evaluate(() => {
      if (window.__gzLoop?.uiState?.autoBattleActive) {
        document.getElementById('hud6a-auto-overview')?.click();
      }
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2') || tiles.find((el) => !el.classList.contains('is-spent'));
      sht2?.click();
    });
    await sleep(250);

    const doubleRingCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(s, loop.uiState || {});
      const meta = r3._lastSelRing3DMeta ? { ...r3._lastSelRing3DMeta } : null;
      const outerBuf = r3.cache._map.get('ov:selectedDoubleRing3D');
      const innerBuf = r3.cache._map.get('ov:selectedInnerRing3D');
      return {
        drawn: Boolean(r3._lastSelRing3DDrawn),
        outerVertCount: outerBuf?.count || 0,
        innerVertCount: innerBuf?.count || 0,
        meta
      };
    });

    const strayHoverRingVisible = Boolean(
      startupHoverCheck.activeMapPointerHover ||
      startupHoverCheck.circularHoverReticleActive ||
      assert1Result.leftOfHqHasReticleSpike ||
      hudLeaveHoverState.activeMapPointerHover ||
      hudLeaveHoverState.reticleActiveOverHud ||
      autobattleHoverState.activeMapPointerHover ||
      autobattleHoverState.reticleActiveDuringAutobattle
    );

    report.assert2NoStrayHoverRingAndCleanDoubleRing = {
      strayHoverRingVisible,
      startupHoverCheck,
      leftOfHqTile: assert1Result.leftOfHqTile,
      leftOfHqMaxOverlayDeltaLuma: assert1Result.leftOfHqMaxOverlayDeltaLuma,
      leftOfHqHasReticleSpike: assert1Result.leftOfHqHasReticleSpike,
      activeCanvasHoverWorksWhenMoved: activeCanvasHoverState,
      hudLeaveHoverState,
      autobattleHoverState,
      doubleRingCheck
    };

    assertCheck(!strayHoverRingVisible, `strayHoverRingVisible must be false: ${JSON.stringify(report.assert2NoStrayHoverRingAndCleanDoubleRing)}`);
    assertCheck(activeCanvasHoverState.activeMapPointerHover && activeCanvasHoverState.reticleActiveOnMoveCell,
      `Expected live pointermove over reachable cell to show reticle: ${JSON.stringify(activeCanvasHoverState)}`);
    assertCheck(
      doubleRingCheck.drawn &&
      doubleRingCheck.outerVertCount === 64 * 2 * 6 &&
      doubleRingCheck.innerVertCount === 64 * 2 * 6 &&
      doubleRingCheck.meta?.concentricClean === true &&
      doubleRingCheck.meta?.radialTeethCount === 0 &&
      doubleRingCheck.meta?.brokenGapsCount === 0 &&
      Math.abs((doubleRingCheck.meta?.flatY ?? 0) - 0.042) < 1e-4,
      `Selected double ring check failed: ${JSON.stringify(doubleRingCheck)}`
    );

    // ── Assert #3: Flat straight move zone (`streetYVariance === 0`), `sunkStreetCellsCount === 0`,
    //    veil `deltaLuma` in `+5 .. +16`, steel dash `deltaLuma >= +9`, and 15-frame micro-rotation `Z-fighting === 0` ──
    // Reload clean Turn-1 Bakhmut state so ШТ-2 is guaranteed at its exact starting position (9, 10) with full 5/5 AP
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
    ), null, { timeout: 25000 });
    await sleep(450);
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(300);

    const assert3Result = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      r3._flatLinesForceRefresh = true;
      loop.renderer.render(s, loop.uiState || {});

      const fnSrc = String(r3._updateFlatTacticalLinesDynamic3D);
      const usesSampleGroundY = fnSrc.includes('_sampleGroundY');
      const perimSnap = r3._lastMoveGridVertsSnapshot;
      const gridSnap = r3._lastTerrainGridVertsSnapshot;
      const streetVertCount = r3._terrainGridStreetVertCount || 0;

      let pMinY = Infinity, pMaxY = -Infinity, pCnt = 0;
      if (perimSnap && perimSnap.length >= 11) {
        for (let i = 1; i < perimSnap.length; i += 11) {
          const y = perimSnap[i];
          if (y < pMinY) pMinY = y;
          if (y > pMaxY) pMaxY = y;
          pCnt++;
        }
      }
      let gMinY = Infinity, gMaxY = -Infinity, gCnt = 0;
      const streetLimitFloats = Math.min(gridSnap ? gridSnap.length : 0, streetVertCount * 11);
      for (let i = 1; i < streetLimitFloats; i += 11) {
        const y = gridSnap[i];
        if (y < gMinY) gMinY = y;
        if (y > gMaxY) gMaxY = y;
        gCnt++;
      }
      const perimYVariance = pCnt > 0 ? +(pMaxY - pMinY).toFixed(6) : -1;
      const gridStreetYVariance = gCnt > 0 ? +(gMaxY - gMinY).toFixed(6) : -1;
      const streetYVariance = Math.max(perimYVariance, gridStreetYVariance);

      const vw = Math.max(1, r3.viewW || window.innerWidth);
      const vh = Math.max(1, r3.viewH || window.innerHeight);
      const W = r3.canvas.width || vw;
      const H = r3.canvas.height || vh;
      const dprX = W / vw;
      const dprY = H / vh;

      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      const grab = () => {
        cx.clearRect(0, 0, W, H);
        cx.drawImage(r3.canvas, 0, 0, W, H);
        return cx.getImageData(0, 0, W, H).data;
      };
      const lumaAt = (buf, px, py) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(px * dprX)));
        const iy = Math.max(0, Math.min(H - 1, Math.round(py * dprY)));
        const o = (iy * W + ix) * 4;
        return 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
      };

      const origPerf = performance.now.bind(performance);
      const origDate = Date.now.bind(Date);
      const fNow = origPerf(), fDate = origDate();
      performance.now = () => fNow;
      Date.now = () => fDate;

      let imgOn, imgOff;
      let zFightingFlickerCount = 0;
      const origYaw = r3.camera.yaw || 0;
      const origTargetYaw = r3.camera.targetYaw ?? origYaw;
      try {
        window.__gzHideGroundOverlays = false;
        loop.renderer.render(s, loop.uiState || {});
        imgOn = grab();
        window.__gzHideGroundOverlays = true;
        loop.renderer.render(s, loop.uiState || {});
        imgOff = grab();
        window.__gzHideGroundOverlays = false;

        // 15-frame micro-rotation Z-fighting test across open move-zone street cells
        const testCells = [[8, 12], [10, 12], [8, 10], [10, 10], [7, 12], [11, 12]];
        const series = testCells.map(() => []);
        for (let fi = 0; fi < 15; fi++) {
          const microYaw = origYaw + (fi - 7) * 0.0045;
          r3.camera.yaw = microYaw;
          r3.camera.targetYaw = microYaw;
          r3.camera.update?.(0);
          loop.renderer.render(s, loop.uiState || {});
          const frameBuf = grab();
          for (let ci = 0; ci < testCells.length; ci++) {
            const [gx, gy] = testCells[ci];
            const sp = r3.camera.projectToScreen((gx + 0.5) * 2.0, 0.042, (gy + 0.5) * 2.0, vw, vh);
            if (sp && sp.visible) {
              series[ci].push(lumaAt(frameBuf, sp.x, sp.y));
            }
          }
        }
        for (let ci = 0; ci < series.length; ci++) {
          const arr = series[ci];
          // Alternating up/down/up saw-tooth jumps > 4.5 luma across micro-rotations indicate depth Z-fighting
          let alternations = 0;
          for (let k = 1; k + 1 < arr.length; k++) {
            const d0 = arr[k] - arr[k - 1];
            const d1 = arr[k + 1] - arr[k];
            if (Math.abs(d0) > 4.5 && Math.abs(d1) > 4.5 && d0 * d1 < 0) {
              alternations++;
            }
          }
          if (alternations >= 2) zFightingFlickerCount += alternations;
        }
      } finally {
        r3.camera.yaw = origYaw;
        r3.camera.targetYaw = origTargetYaw;
        r3.camera.update?.(0);
        window.__gzHideGroundOverlays = false;
        performance.now = origPerf;
        Date.now = origDate;
        loop.renderer.render(s, loop.uiState || {});
      }

      const isOccupiedTile = (cx0, cy0) =>
        (s.units || []).some((u) => u && u.alive && u.x === cx0 && u.y === cy0) ||
        (s.supplyNodes || []).some((n) => n && n.x === cx0 && n.y === cy0);
      const hl = s.highlights?.move || [];
      const openStreetCells = hl.filter((m) => {
        if (!m || m.y < 9) return false;
        const tt = s.grid?.[m.y]?.[m.x]?.type;
        if (tt !== 'road' && tt !== 'grass') return false;
        if (isOccupiedTile(m.x, m.y) || isOccupiedTile(m.x, m.y + 1)) return false;
        return true;
      });

      let sumVeilDelta = 0, veilSamples = 0, sunkStreetCellsCount = 0;
      for (const m of openStreetCells) {
        const sp = r3.camera.projectToScreen((m.x + 0.5) * 2.0, 0.042, (m.y + 0.5) * 2.0, vw, vh);
        if (!sp || !sp.visible || sp.x < 140 || sp.x > vw - 140 || sp.y < 140 || sp.y > vh - 180) continue;
        let cellBestDelta = -999;
        for (const [ox, oy] of [[0, 0], [-14, 0], [14, 0], [0, -10], [0, 10]]) {
          const dL = lumaAt(imgOn, sp.x + ox, sp.y + oy) - lumaAt(imgOff, sp.x + ox, sp.y + oy);
          if (dL > cellBestDelta) cellBestDelta = dL;
        }
        if (cellBestDelta < 2.0) sunkStreetCellsCount++;
        sumVeilDelta += cellBestDelta;
        veilSamples++;
      }
      const veilDeltaLuma = veilSamples > 0 ? +(sumVeilDelta / veilSamples).toFixed(2) : 0;

      let bestDashDelta = 0;
      for (const m of openStreetCells) {
        const hasRight = openStreetCells.some((o) => o.x === m.x + 1 && o.y === m.y);
        if (!hasRight) continue;
        for (let t = 0.20; t <= 0.80; t += 0.04) {
          const sp = r3.camera.projectToScreen((m.x + 1.0) * 2.0, 0.042, (m.y + t) * 2.0, vw, vh);
          if (!sp || !sp.visible || sp.x < 140 || sp.x > vw - 140 || sp.y < 140 || sp.y > vh - 180) continue;
          const dL = lumaAt(imgOn, sp.x, sp.y) - lumaAt(imgOff, sp.x, sp.y);
          if (dL > bestDashDelta) bestDashDelta = dL;
        }
      }

      // Preserved HQ label (?v=230a) + wires (?v=232a) + dual autobattle buttons (?v=233a)
      const hqEl = document.getElementById('hud6a-hq-world-label');
      const hqDiag = r3.getHqBunkerDimensionsDiagnostics?.(s);
      let hqDeltaX = 99;
      let hqVisible = false;
      if (hqEl && hqDiag?.worldBox3) {
        const rect = hqEl.getBoundingClientRect();
        const wb = hqDiag.worldBox3;
        const hqCx = (wb.min[0] + wb.max[0]) * 0.5;
        const hqCz = (wb.min[2] + wb.max[2]) * 0.5;
        const hqGy = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(hqCx, hqCz) : wb.min[1];
        const sp = r3.camera.projectToScreen(hqCx, hqGy + 1.18, hqCz, vw, vh);
        hqDeltaX = +((rect.left + rect.width * 0.5) - (sp?.x ?? 0)).toFixed(2);
        const cs = getComputedStyle(hqEl);
        hqVisible = !hqEl.classList.contains('hidden') && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.85;
      }

      return {
        usesSampleGroundY,
        streetYVariance,
        testedStreetCells: veilSamples,
        sunkStreetCellsCount,
        veilDeltaLuma,
        dashDeltaLuma: +bestDashDelta.toFixed(2),
        zFighting: zFightingFlickerCount,
        hqPreserved: { visible: hqVisible, text: (hqEl?.textContent || '').trim(), deltaX: hqDeltaX },
        wiresPreserved: Boolean(r3._streetWiresVisualTelemetry?.southVertsCount > 0),
        autobattleCornerBtnsPreserved: Boolean(
          document.getElementById('hud6a-auto-overview') && document.getElementById('hud6a-auto-urban')
        )
      };
    });

    report.assert3MoveZoneReadabilityAndZeroZFighting = {
      usesSampleGroundY: assert3Result.usesSampleGroundY,
      streetYVariance: assert3Result.streetYVariance,
      testedStreetCells: assert3Result.testedStreetCells,
      sunkStreetCellsCount: assert3Result.sunkStreetCellsCount,
      veilDeltaLuma: assert3Result.veilDeltaLuma,
      dashDeltaLuma: assert3Result.dashDeltaLuma,
      zFighting: assert3Result.zFighting
    };
    report.preservedInvariants = {
      hqPreserved: assert3Result.hqPreserved,
      wiresPreserved: assert3Result.wiresPreserved,
      autobattleCornerBtnsPreserved: assert3Result.autobattleCornerBtnsPreserved
    };

    assertCheck(!assert3Result.usesSampleGroundY, '_updateFlatTacticalLinesDynamic3D must not call _sampleGroundY');
    assertCheck(assert3Result.streetYVariance === 0, `Expected streetYVariance === 0, got ${assert3Result.streetYVariance}`);
    assertCheck(assert3Result.testedStreetCells >= 8 && assert3Result.sunkStreetCellsCount === 0,
      `sunkStreetCellsCount=${assert3Result.sunkStreetCellsCount}/${assert3Result.testedStreetCells}`);
    assertCheck(assert3Result.veilDeltaLuma >= 5.0 && assert3Result.veilDeltaLuma <= 16.0,
      `veilDeltaLuma=${assert3Result.veilDeltaLuma} outside [+5 .. +16]`);
    assertCheck(assert3Result.dashDeltaLuma >= 9.0,
      `dashDeltaLuma=${assert3Result.dashDeltaLuma} < +9.0`);
    assertCheck(assert3Result.zFighting === 0, `Expected Z-fighting === 0 across 15 micro-rotations, got ${assert3Result.zFighting}`);
    assertCheck(assert3Result.hqPreserved.visible && Math.abs(assert3Result.hqPreserved.deltaX) <= 1.5,
      `HQ 2.30 label regression: ${JSON.stringify(assert3Result.hqPreserved)}`);
    assertCheck(assert3Result.wiresPreserved, 'Overhead wires (?v=232a) missing');
    assertCheck(assert3Result.autobattleCornerBtnsPreserved, 'Autobattle corner buttons (?v=233a) missing');

    // Overview 1080p p95 & night luma
    const ovPerf = await measureP95FrameMs(page, 120);
    report.perf.overview1080pP95Ms = ovPerf.p95FrameMs;
    report.perf.overviewSceneMeanLuma = ovPerf.sceneMeanLuma;
    assertCheck(ovPerf.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovPerf.p95FrameMs}ms > 17.0ms`);
    assertCheck(ovPerf.sceneMeanLuma < 92.0, `Overview sceneMeanLuma=${ovPerf.sceneMeanLuma} >= 92`);

    // ── SquadCam street & intersection underfoot check + mandatory screenshot ──
    await page.evaluate(() => {
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 10000 });
    await sleep(450);

    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_clean_street_underfoot.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCamCleanStreetUnderfoot = pSq;
    }

    const sqPerf = await measureP95FrameMs(page, 120);
    report.perf.squadCam1080pP95Ms = sqPerf.p95FrameMs;
    report.perf.squadCamSceneMeanLuma = sqPerf.sceneMeanLuma;
    assertCheck(sqPerf.p95FrameMs <= 17.0, `SquadCam p95FrameMs=${sqPerf.p95FrameMs}ms > 17.0ms`);
    assertCheck(sqPerf.sceneMeanLuma < 92.0, `SquadCam sceneMeanLuma=${sqPerf.sceneMeanLuma} >= 92`);

    // ── Return to Overview and verify 1280x720 clean asphalt & p95 ──
    await page.evaluate(() => {
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await sleep(950);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(400);

    const check720 = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      window.__gzHideGroundOverlays = true;
      loop.renderer.render(s, loop.uiState || {});
      const W = r3.canvas.width, H = r3.canvas.height;
      const dprX = W / Math.max(1, r3.viewW || window.innerWidth);
      const dprY = H / Math.max(1, r3.viewH || window.innerHeight);
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(r3.canvas, 0, 0, W, H);
      const data = cx.getImageData(0, 0, W, H).data;
      window.__gzHideGroundOverlays = false;
      loop.renderer.render(s, loop.uiState || {});

      const samples = [];
      for (let uz = 0.28; uz <= 0.72; uz += 0.11) {
        for (let ux = 0.28; ux <= 0.72; ux += 0.11) {
          const sp = r3.camera.projectToScreen((11 + ux) * 2.0, 0.004, (11 + uz) * 2.0, window.innerWidth, window.innerHeight);
          if (!sp || !sp.visible) continue;
          const ix = Math.max(0, Math.min(W - 1, Math.round(sp.x * dprX)));
          const iy = Math.max(0, Math.min(H - 1, Math.round(sp.y * dprY)));
          const o = (iy * W + ix) * 4;
          samples.push(0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]);
        }
      }
      const mean = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
      const stdDev = Math.sqrt(samples.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, samples.length));
      return {
        samples: samples.length,
        meanLuma720p: +mean.toFixed(2),
        stdDevLuma720p: +stdDev.toFixed(2)
      };
    });
    const perf720 = await measureP95FrameMs(page, 90);
    report.perf.overview720p = { ...check720, p95FrameMs: perf720.p95FrameMs };
    assertCheck(check720.meanLuma720p >= 15.0 && check720.meanLuma720p <= 34.0, `720p meanLuma=${check720.meanLuma720p} outside [15..34]`);
    assertCheck(check720.stdDevLuma720p <= 6.5, `720p stdDevLuma=${check720.stdDevLuma720p} > 6.5`);
    assertCheck(perf720.p95FrameMs <= 17.0, `720p p95FrameMs=${perf720.p95FrameMs}ms > 17.0ms`);

    report.perf.p95FrameMs = Math.max(ovPerf.p95FrameMs, sqPerf.p95FrameMs);
    report.perf.consoleErrorsCount = consoleErrors.length;
    report.perf.pageErrorsCount = pageErrors.length;
    if (consoleErrors.length > 0) report.perf.consoleErrors = consoleErrors;
    if (pageErrors.length > 0) report.perf.pageErrors = pageErrors;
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

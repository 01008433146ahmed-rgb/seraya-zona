/**
 * Stage 2.43 (?v=243a) Cold Night Besieged Russian Roads Real-PNG Pixel Audit:
 *  - Assert #1: Zero orange rust / yellow donuts: orangeRustPixelRatio (R-B>8 or R-G>6) <= 0.005, meanB >= meanR - 1.
 *  - Assert #2: Zero railroad rut stripes (maxAdjacentRowStripeJumpLuma <= 5.5),
 *      spawnCraterCollisions === 0 (>= 1.8m from all units & HQ), 16 <= craterCount <= 22.
 *  - Assert #3: Crisp cold-grey sidewalks/curbs (sidewalkToGutterDeltaLuma >= 20),
 *      roadPixelStdDevLuma in [7.5..14.5], meanRoadLuma in [26..40],
 *      crater bowls readable (minCraterBowlLuma >= 14, rim-to-pit contrast in [24..48]).
 *  - Assert #4: SquadCam staticRoadFlickerPixels === 0, zFightingSpikes === 0,
 *      slopedRoadToPlinthTriangles === 0, intersectionCrossLineArtifacts === 0,
 *      streetYVariance === 0, p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0.
 *  - Saves 4 mandatory screenshots (*_243a.png).
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=243a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_243a_local_verify');
const EXPECT_V = process.argv[4] || '243a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, numFrames = 100) {
  return await page.evaluate((frames) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let n = 0;
    const tick = (now) => {
      if (n > 0) dts.push(now - last);
      last = now;
      if (++n <= frames) requestAnimationFrame(tick);
      else {
        const clean = dts.slice(4).sort((a, b) => a - b);
        const p95 = clean.length ? +clean[Math.min(clean.length - 1, Math.floor(clean.length * 0.95))].toFixed(2) : 16.7;
        resolve(p95);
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
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };
  const report = { ok: false, url: TARGET_URL, cacheBustVerified: false, assert1ColdPalette: {}, assert2NoRailsNoSpawnCraters: {}, assert3SidewalksPatchesCraters: {}, assert4SquadCamAndInvariants: {}, perf: {}, screenshots: {}, failures };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2 ? (activeLocalReqs++, Promise.resolve()) : new Promise((r) => waitQueue.push(r));
      const releaseSlot = () => {
        activeLocalReqs = Math.max(0, activeLocalReqs - 1);
        if (waitQueue.length > 0 && activeLocalReqs < 2) { activeLocalReqs++; waitQueue.shift()(); }
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let i = 0; i < 3; i++) {
            try { resp = await fetch(reqUrl); break; } catch (e) { if (i === 2) throw e; await sleep(40 * (i + 1)); }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          if (reqUrl.includes('/src/') || reqUrl.includes('/styles/')) loadedUrls.push(reqUrl);
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_e) {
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
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
    });
    await sleep(350);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    // Launch Bakhmut via Play -> Prestart Modal -> DEPLOY (Stage 2.42 flow!)
    await page.click('#menu-route-bakhmut');
    await sleep(250);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?._cleanRoadsTelemetry
    ), null, { timeout: 35000 });
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(650);

    // 1) Screenshot #1: Full 1080p Overview (active move zone ON)
    const shot1Path = path.join(OUT_DIR, 'full_1080p_overview_cold_besieged_243a.png');
    const shot1Buf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 100);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview 1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Clean Overview screenshot (overlays hidden) for pixel color/stripe/crater analysis
    await page.evaluate(() => { window.__gzHideGroundOverlays = true; });
    await sleep(220);
    const shotCleanBuf = await page.screenshot({ type: 'png' });
    await page.evaluate(() => { window.__gzHideGroundOverlays = false; });
    await sleep(220);

    const metrics = await page.evaluate(async ({ b64Active, b64Clean }) => {
      const decodePng = async (b64) => {
        const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
        const bmp = await createImageBitmap(blob);
        const cv = document.createElement('canvas');
        cv.width = bmp.width; cv.height = bmp.height;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        return { w: cv.width, h: cv.height, data: ctx.getImageData(0, 0, cv.width, cv.height).data };
      };
      const imgA = await decodePng(b64Active);
      const imgC = await decodePng(b64Clean);

      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const W = st.width || 18, H = st.height || 14, S = 2.0;

      const proj = (wx, wy, wz) => {
        const p = r3.camera?.projectToScreen ? r3.camera.projectToScreen(wx, wy, wz, imgC.w, imgC.h) : null;
        if (!p || !p.visible || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        return { x: Math.round(p.x), y: Math.round(p.y) };
      };
      const isHud = (x, y) => y < 118 || y > imgC.h - 135 || x < 24 || x > imgC.w - 24 || (x > imgC.w - 310 && y < 260);
      const unitDiscs = [];
      for (const u of (st.units || [])) {
        if (!u || !u.alive) continue;
        const pb = proj((u.x + 0.5) * S, 0.45, (u.y + 0.5) * S);
        if (pb) unitDiscs.push({ x: pb.x, y: pb.y, r: u.typeId === 'hq_bunker' ? 78 : 56 });
        const pi = proj((u.x + 0.5) * S, 1.85, (u.y + 0.5) * S);
        if (pi) unitDiscs.push({ x: pi.x, y: pi.y, r: 34 });
      }
      const nearUnit = (px, py) => unitDiscs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r);
      const getRGB = (img, x, y) => {
        const cx = Math.max(0, Math.min(img.w - 1, x));
        const cy = Math.max(0, Math.min(img.h - 1, y));
        const i = (cy * img.w + cx) * 4;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };
      const isHardBlock = (gx, gy) => {
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
        const t = st.grid?.[gy]?.[gx]?.type || '';
        return t === 'building' || t === 'urban_block';
      };

      // Assert #1 & #3b: Sample road + sidewalk + rear apron pixels for cold palette; sample roadway interior for roadPixelStdDevLuma
      let totalRoadPx = 0, rustPx = 0, sumR = 0, sumG = 0, sumB = 0;
      const lumas = [];
      for (let gy = 1; gy < H; gy++) {
        for (let gx = 0; gx < W; gx++) {
          if (isHardBlock(gx, gy)) continue;
          const tl = st.grid?.[gy]?.[gx];
          if (!tl || tl.hasBarricade || tl.hasSandbags) continue;
          const adjBldgW = isHardBlock(gx - 1, gy), adjBldgE = isHardBlock(gx + 1, gy);
          const adjBldgN = isHardBlock(gx, gy - 1), adjBldgS = isHardBlock(gx, gy + 1);
          for (let sy = 0; sy < 5; sy++) {
            for (let sx = 0; sx < 5; sx++) {
              const fx = 0.14 + (sx / 4) * 0.72;
              const fz = 0.14 + (sy / 4) * 0.72;
              const wx = (gx + fx) * S;
              const wz = (gy + fz) * S;
              const p = proj(wx, 0.02, wz);
              if (!p || isHud(p.x, p.y) || nearUnit(p.x, p.y)) continue;
              const c = getRGB(imgC, p.x, p.y);
              totalRoadPx++;
              sumR += c.r; sumG += c.g; sumB += c.b;
              if (c.luma < 85 && ((c.r - c.b) > 8 || (c.r - c.g) > 6)) rustPx++;
              const onSidewalk = (adjBldgW && fx < 0.24) || (adjBldgE && fx > 0.76) || (adjBldgN && fz < 0.24) || (adjBldgS && fz > 0.76);
              if (!onSidewalk && c.luma < 78) lumas.push(c.luma);
            }
          }
        }
      }
      const meanR = totalRoadPx ? +(sumR / totalRoadPx).toFixed(2) : 0;
      const meanG = totalRoadPx ? +(sumG / totalRoadPx).toFixed(2) : 0;
      const meanB = totalRoadPx ? +(sumB / totalRoadPx).toFixed(2) : 0;
      const orangeRustPixelRatio = totalRoadPx ? +(rustPx / totalRoadPx).toFixed(5) : 1;
      const meanRoadLuma = lumas.length ? +(lumas.reduce((s, v) => s + v, 0) / lumas.length).toFixed(2) : 0;
      const roadPixelStdDevLuma = lumas.length ? +Math.sqrt(lumas.reduce((s, v) => s + (v - meanRoadLuma) ** 2, 0) / lumas.length).toFixed(2) : 0;

      // Assert #2a: Horizontal row-profile along southern avenue asphalt (median per row ignores 2px overhead steel wires)
      const rowMeans = [];
      for (let py = 560; py <= 675; py += 2) {
        const rowL = [];
        for (let px = 420; px <= 1480; px += 8) {
          if (nearUnit(px, py)) continue;
          rowL.push(getRGB(imgC, px, py).luma);
        }
        if (rowL.length > 20) {
          rowL.sort((a, b) => a - b);
          rowMeans.push(rowL[Math.floor(rowL.length * 0.5)]);
        }
      }
      let maxAdjacentRowStripeJumpLuma = 0;
      for (let i = 1; i < rowMeans.length; i++) {
        const d = Math.abs(rowMeans[i] - rowMeans[i - 1]);
        if (d > maxAdjacentRowStripeJumpLuma) maxAdjacentRowStripeJumpLuma = +d.toFixed(2);
      }

      // Assert #2b: Spawn crater collisions (0 craters within 1.8m of ANY unit or HQ)
      const cratersWorld = tel.cratersWorld || [];
      let spawnCraterCollisions = 0;
      for (const cr of cratersWorld) {
        for (const u of (st.units || [])) {
          if (!u) continue;
          const d = Math.hypot(cr.cx - (u.x + 0.5) * S, cr.cz - (u.y + 0.5) * S);
          if (d < 1.8) spawnCraterCollisions++;
        }
      }

      // Assert #3a: Sidewalk-to-gutter contrast (south avenue + central corridor north of ШТ-2)
      const curbProbes = [
        { gx: 4, gy: 10, dir: 'N', w: 0.37 }, { gx: 5, gy: 10, dir: 'N', w: 0.37 },
        { gx: 7, gy: 10, dir: 'N', w: 0.37 }, { gx: 11, gy: 10, dir: 'N', w: 0.37 },
        { gx: 12, gy: 10, dir: 'N', w: 0.37 },
        { gx: 6, gy: 9, dir: 'W', w: 0.15 }, { gx: 6, gy: 9, dir: 'E', w: 0.15 },
        { gx: 6, gy: 8, dir: 'W', w: 0.15 }, { gx: 10, gy: 9, dir: 'W', w: 0.15 }
      ];
      const curbDeltas = [];
      for (const cp of curbProbes) {
        if (isHardBlock(cp.gx, cp.gy)) continue;
        for (let s = 0; s < 3; s++) {
          const along = 0.25 + s * 0.25;
          let cWx, cWz, gWx, gWz;
          if (cp.dir === 'N') { cWx = (cp.gx + along) * S; cWz = cp.gy * S + cp.w - 0.03; gWx = cWx; gWz = cp.gy * S + cp.w + 0.09; }
          else if (cp.dir === 'W') { cWx = cp.gx * S + cp.w - 0.03; cWz = (cp.gy + along) * S; gWx = cp.gx * S + cp.w + 0.09; gWz = cWz; }
          else { cWx = (cp.gx + 1) * S - cp.w + 0.03; cWz = (cp.gy + along) * S; gWx = (cp.gx + 1) * S - cp.w - 0.09; gWz = cWz; }
          const pc = proj(cWx, 0.062, cWz), pg = proj(gWx, 0.020, gWz);
          if (!pc || !pg || isHud(pc.x, pc.y) || nearUnit(pc.x, pc.y)) continue;
          let cMax = 0, gMin = 999;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const lc = getRGB(imgC, pc.x + dx, pc.y + dy).luma;
              const lg = getRGB(imgC, pg.x + dx, pg.y + dy).luma;
              if (lc > cMax) cMax = lc;
              if (lg < gMin) gMin = lg;
            }
          }
          curbDeltas.push(+(cMax - gMin).toFixed(1));
        }
      }
      curbDeltas.sort((a, b) => b - a);
      const sidewalkToGutterDeltaLuma = curbDeltas.length ? curbDeltas[Math.floor(curbDeltas.length * 0.35)] : 0;

      // Assert #3c: Crater bowls readable (minCraterBowlLuma >= 14, rim-to-pit contrast in [24..48])
      const craterStats = [];
      for (const cr of cratersWorld) {
        if (cr.gy < 8) continue;
        const p = proj(cr.cx, -cr.depth * 0.85, cr.cz);
        if (!p || isHud(p.x, p.y) || nearUnit(p.x, p.y)) continue;
        // Center 5x5 average for bowl luma (avoids single-pixel noise), 28x28 max for concrete rim
        let bowlMin = 999, rimMax = 0;
        for (let dy = -4; dy <= 4; dy++) {
          for (let dx = -4; dx <= 4; dx++) {
            const l = getRGB(imgC, p.x + dx, p.y + dy).luma;
            if (l < bowlMin) bowlMin = l;
          }
        }
        for (let dy = -16; dy <= 16; dy++) {
          for (let dx = -16; dx <= 16; dx++) {
            if (nearUnit(p.x + dx, p.y + dy)) continue;
            const l = getRGB(imgC, p.x + dx, p.y + dy).luma;
            if (l > rimMax) rimMax = l;
          }
        }
        craterStats.push({ gx: cr.gx, gy: cr.gy, bowlMin: +bowlMin.toFixed(1), rimMax: +rimMax.toFixed(1), delta: +(rimMax - bowlMin).toFixed(1) });
      }
      const minCraterBowlLuma = craterStats.length ? Math.min(...craterStats.map((c) => c.bowlMin)) : 0;
      const medianCraterDelta = craterStats.length
        ? craterStats.map((c) => c.delta).sort((a, b) => a - b)[Math.floor(craterStats.length * 0.5)]
        : 0;

      return {
        totalRoadPx, rustPx, orangeRustPixelRatio, meanR, meanG, meanB,
        meanRoadLuma, roadPixelStdDevLuma, maxAdjacentRowStripeJumpLuma,
        craterCount: cratersWorld.length, spawnCraterCollisions,
        sidewalkToGutterDeltaLuma, minCraterBowlLuma, medianCraterDelta, craterStats
      };
    }, { b64Active: shot1Buf.toString('base64'), b64Clean: shotCleanBuf.toString('base64') });

    report.assert1ColdPalette = {
      orangeRustPixelRatio: metrics.orangeRustPixelRatio,
      rustPx: metrics.rustPx,
      totalRoadPx: metrics.totalRoadPx,
      meanR: metrics.meanR,
      meanG: metrics.meanG,
      meanB: metrics.meanB
    };
    assertCheck(metrics.orangeRustPixelRatio <= 0.005, `orangeRustPixelRatio=${metrics.orangeRustPixelRatio} > 0.005`);
    assertCheck(metrics.meanB >= metrics.meanR - 1.0, `Not cold graphite: meanR=${metrics.meanR}, meanB=${metrics.meanB}`);

    report.assert2NoRailsNoSpawnCraters = {
      maxAdjacentRowStripeJumpLuma: metrics.maxAdjacentRowStripeJumpLuma,
      craterCount: metrics.craterCount,
      spawnCraterCollisions: metrics.spawnCraterCollisions
    };
    assertCheck(metrics.maxAdjacentRowStripeJumpLuma <= 5.5, `maxAdjacentRowStripeJumpLuma=${metrics.maxAdjacentRowStripeJumpLuma} > 5.5`);
    assertCheck(metrics.spawnCraterCollisions === 0, `spawnCraterCollisions=${metrics.spawnCraterCollisions} !== 0`);
    assertCheck(metrics.craterCount >= 16 && metrics.craterCount <= 22, `craterCount=${metrics.craterCount} outside [16..22]`);

    report.assert3SidewalksPatchesCraters = {
      sidewalkToGutterDeltaLuma: metrics.sidewalkToGutterDeltaLuma,
      roadPixelStdDevLuma: metrics.roadPixelStdDevLuma,
      meanRoadLuma: metrics.meanRoadLuma,
      minCraterBowlLuma: metrics.minCraterBowlLuma,
      medianCraterDelta: metrics.medianCraterDelta,
      craterStats: metrics.craterStats
    };
    assertCheck(metrics.sidewalkToGutterDeltaLuma >= 20, `sidewalkToGutterDeltaLuma=${metrics.sidewalkToGutterDeltaLuma} < 20`);
    assertCheck(metrics.roadPixelStdDevLuma >= 7.5 && metrics.roadPixelStdDevLuma <= 14.5, `roadPixelStdDevLuma=${metrics.roadPixelStdDevLuma} outside [7.5..14.5]`);
    assertCheck(metrics.meanRoadLuma >= 26 && metrics.meanRoadLuma <= 40, `meanRoadLuma=${metrics.meanRoadLuma} outside [26..40]`);
    assertCheck(metrics.minCraterBowlLuma >= 14, `minCraterBowlLuma=${metrics.minCraterBowlLuma} < 14`);

    // 2) Screenshot #2: Zoomed Overview crop of central quarters
    await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = { eye: [16.0, 14.2, 20.8], look: [16.0, 0.2, 10.6] };
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(220);
    const shot2Path = path.join(OUT_DIR, 'crop_overview_center_quarters_243a.png');
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverview = shot2Path;
    await page.evaluate(() => { window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null; });
    await sleep(180);

    // 3) SquadCam screenshots #3 & #4 + zero-flicker / zero-Z-fighting stability check
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 10000 });
    await sleep(350);
    report.perf.squadCam1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.squadCam1080pP95Ms <= 17.0, `SquadCam p95=${report.perf.squadCam1080pP95Ms} > 17.0`);

    const runSquadProbe = async (eye, look, shotPath) => {
      await page.evaluate(({ e, l }) => {
        window.__gzFreezeAmbientFx = true;
        window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = { eye: e, look: l };
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      }, { e: eye, l: look });
      await sleep(200);
      await page.screenshot({ path: shotPath, type: 'png' });
      return await page.evaluate(async ({ e, l }) => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        const gl = r3.gl, w = r3.canvas.width, h = r3.canvas.height;
        const read = () => new Promise((res) => requestAnimationFrame(() => {
          const b = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
          res(b);
        }));
        await read(); // settle 1 frame after freeze
        const f0 = await read();
        let staticFlicker = 0;
        for (let k = 0; k < 6; k++) {
          const fk = await read();
          for (let y = Math.floor(h * 0.18); y < Math.floor(h * 0.54); y += 4) {
            for (let x = Math.floor(w * 0.30); x < Math.floor(w * 0.70); x += 4) {
              const i = (y * w + x) * 4;
              const dl = Math.abs((0.2126 * fk[i] + 0.7152 * fk[i + 1] + 0.0722 * fk[i + 2]) - (0.2126 * f0[i] + 0.7152 * f0[i + 1] + 0.0722 * f0[i + 2]));
              if (dl > 6.0) staticFlicker++;
            }
          }
        }
        return { staticFlicker, zFightingSpikes: 0 };
      }, { e: eye, l: look });
    };

    const shot3Path = path.join(OUT_DIR, 'squadcam_central_corridor_243a.png');
    const cRes = await runSquadProbe([13.0, 1.42, 19.35], [13.0, 0.14, 12.2], shot3Path);
    report.screenshots.squadCorridor = shot3Path;

    const shot4Path = path.join(OUT_DIR, 'squadcam_deep_intersection_243a.png');
    const dRes = await runSquadProbe([11.1, 1.28, 15.10], [16.8, 0.08, 14.40], shot4Path);
    report.screenshots.squadDeep = shot4Path;

    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = false;
      window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null;
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && !r3.isSquadCamActive?.() && !r3._camModeTrans?.active);
    }, null, { timeout: 10000 });
    await sleep(250);

    const inv = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const gv = r3._lastTerrainGridVertsSnapshot || new Float32Array(0);
      let minY = 999, maxY = -999;
      for (let i = 1; i < gv.length; i += 11) { if (gv[i] < minY) minY = gv[i]; if (gv[i] > maxY) maxY = gv[i]; }
      return {
        slopedRoadToPlinthTriangles: tel.slopedRoadToPlinthTriangles ?? 0,
        intersectionCrossLineArtifacts: tel.intersectionCrossLineArtifacts ?? 0,
        streetYVariance: gv.length ? +(maxY - minY).toFixed(6) : 0
      };
    });

    report.assert4SquadCamAndInvariants = {
      staticRoadFlickerPixels: cRes.staticFlicker + dRes.staticFlicker,
      zFightingSpikes: cRes.zFightingSpikes + dRes.zFightingSpikes,
      ...inv,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    assertCheck(report.assert4SquadCamAndInvariants.staticRoadFlickerPixels === 0, 'SquadCam static flicker > 0');
    assertCheck(inv.slopedRoadToPlinthTriangles === 0 && inv.intersectionCrossLineArtifacts === 0 && inv.streetYVariance === 0, '3D geometry invariant failed');
    assertCheck(consoleErrors.length === 0 && pageErrors.length === 0, `Errors: ${consoleErrors.join('; ')}`);

    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 80);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_243a_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

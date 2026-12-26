/**
 * Stage 2.45 (?v=245a) Real-PNG Pixel Audit — True Graphite-Grey & Concrete-Grey Roads (ZERO Olive/Khaki):
 *  - Assert #1: Pure cool graphite-grey (ZERO olive/khaki & ZERO blue ink):
 *      meanR < meanG < meanB,
 *      meanB - meanR in [+5.0 .. +11.5],
 *      oliveGreenExcess = meanG - (0.48 * meanR + 0.52 * meanB) in [-1.5 .. +1.2],
 *      oliveOrWarmPixelRatio (R >= B or G > B) <= 0.01 (1.0%).
 *  - Assert #2: Dense night asphalt luma, concrete sidewalk contrast & flank uniformity:
 *      meanAsphaltLuma in [39..49],
 *      meanSidewalkLuma in [59..74], (meanSidewalkLuma - meanAsphaltLuma) >= 14.0,
 *      curbToGutterDeltaLuma >= 26.0,
 *      leftFlankToCenterRatio >= 0.80, rightFlankToCenterRatio >= 0.80,
 *      flankDarkRatio (luma < 18) <= 0.020 (2.0%).
 *  - Assert #3: Preserved patch/crater detail & SquadCam stability:
 *      asphaltStdDevLuma in [8.0..15.5], (p95AsphaltLuma - p05AsphaltLuma) >= 30.0,
 *      >= 80% visible craters have (maxRimLuma - minBowlLuma) >= 38.0 and minBowlLuma >= 16.0,
 *      4096x4096 megatexture mipmaps + anisotropy >= 8,
 *      staticRoadFlickerPixels === 0, zFightingSpikes === 0,
 *      slopedRoadToPlinthTriangles === 0, intersectionCrossLineArtifacts === 0, streetYVariance === 0,
 *      p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0.
 *  - Captures 4 mandatory screenshots (*_245a.png).
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=245a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_245a_local_verify');
const EXPECT_V = process.argv[4] || '245a';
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
  const report = {
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    assert1TrueGraphiteGrey: {},
    assert2NightLumaAndSidewalks: {},
    assert3DetailAndSquadCam: {},
    perf: {},
    screenshots: {},
    failures
  };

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

    await page.click('#menu-route-bakhmut');
    await sleep(250);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?._cleanRoadsTelemetry
    ), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(700);

    // Screenshot #1: Full 1080p Overview (HUD + active move zone)
    const shot1Path = path.join(OUT_DIR, `full_1080p_overview_graphite_grey_${EXPECT_V}.png`);
    const shot1Buf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 100);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview 1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Clean Overview capture (overlays & ambient VFX frozen for pure road/sidewalk/crater pixel check)
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
    });
    await sleep(240);
    const shotCleanBuf = await page.screenshot({ type: 'png' });
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
    });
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
      const isHud = (x, y) => y < 118 || y > imgC.h - 138 || x < 18 || x > imgC.w - 18 || (x > imgC.w - 315 && y < 265) || (x < 330 && y > imgC.h - 245);
      const getRGB = (img, x, y) => {
        const cx = Math.max(0, Math.min(img.w - 1, x));
        const cy = Math.max(0, Math.min(img.h - 1, y));
        const i = (cy * img.w + cx) * 4;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };

      const unitDiscs = [];
      for (const u of (st.units || [])) {
        if (!u || !u.alive) continue;
        const pb = proj((u.x + 0.5) * S, 0.45, (u.y + 0.5) * S);
        if (pb) unitDiscs.push({ x: pb.x, y: pb.y, r: u.typeId === 'hq_bunker' ? 82 : 56 });
        const pi = proj((u.x + 0.5) * S, 1.85, (u.y + 0.5) * S);
        if (pi) unitDiscs.push({ x: pi.x, y: pi.y, r: 36 });
      }
      const poleDiscs = [];
      for (const pp of (r3._streetPoles || [])) {
        if (!pp) continue;
        for (const hPole of [0.2, 1.4, 2.8, 4.2]) {
          const pl = proj(pp.x, hPole, pp.z);
          if (pl) poleDiscs.push({ x: pl.x, y: pl.y, r: 16 });
        }
      }
      const lampGroundDiscs = [];
      for (const lp of (r3._streetLamps || [])) {
        if (!lp) continue;
        const pl = proj(lp.x, 0.25, lp.z);
        if (pl) {
          poleDiscs.push({ x: pl.x, y: pl.y, r: 24 });
          lampGroundDiscs.push({ x: pl.x, y: pl.y, r: 44 });
        }
      }
      if (r3._stage3Anchors?.burningCar) {
        const bc = r3._stage3Anchors.burningCar;
        const pb = proj(bc.x, 0.5, bc.z);
        if (pb) unitDiscs.push({ x: pb.x, y: pb.y, r: 58 });
      }
      const nearOccluder = (px, py) => (
        unitDiscs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r) ||
        poleDiscs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r)
      );
      const nearLampPool = (px, py) => lampGroundDiscs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r);

      const isHardBlock = (gx, gy) => {
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
        const t = st.grid?.[gy]?.[gx]?.type || '';
        return t === 'building' || t === 'urban_block';
      };

      const eye = r3.camera?.eyePos || [18, 22, 39];
      const bldgs = (r3._buildings || []).filter((b) => b && !b.isOutskirts && (b.fullHeight || 0) > 0.5);
      const isOccludedBy3DBuilding = (wx, wy, wz) => {
        const dx = wx - eye[0], dy = wy - eye[1], dz = wz - eye[2];
        for (let bi = 0; bi < bldgs.length; bi++) {
          const b = bldgs[bi];
          const bx0 = b.gx * S - 0.06, bx1 = (b.gx + 1) * S + 0.06;
          const bz0 = b.gy * S - 0.06, bz1 = (b.gy + 1) * S + 0.06;
          const by1 = (b.wy || 0) + (b.fullHeight || 4.5);
          let tmin = 0.02, tmax = 0.98;
          const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
          let tx0 = (bx0 - eye[0]) * invX, tx1 = (bx1 - eye[0]) * invX;
          if (tx0 > tx1) { const t = tx0; tx0 = tx1; tx1 = t; }
          tmin = Math.max(tmin, tx0); tmax = Math.min(tmax, tx1);
          if (tmax < tmin) continue;
          const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;
          let tz0 = (bz0 - eye[2]) * invZ, tz1 = (bz1 - eye[2]) * invZ;
          if (tz0 > tz1) { const t = tz0; tz0 = tz1; tz1 = t; }
          tmin = Math.max(tmin, tz0); tmax = Math.min(tmax, tz1);
          if (tmax < tmin) continue;
          const yAtT = eye[1] + dy * ((tmin + tmax) * 0.5);
          if (yAtT >= -0.1 && yAtT <= by1) return true;
        }
        return false;
      };

      const cratersWorld = tel.cratersWorld || [];
      const nearCrater = (wx, wz, extra = 0.30) => cratersWorld.some((c) => Math.hypot(wx - c.cx, wz - c.cz) < c.rad + extra);

      const measureSpan = (gx, gy, sx, sy) => {
        let sp = 0, cx = gx, cy = gy;
        while (cx >= 0 && cy >= 0 && cx < W && cy < H && !isHardBlock(cx, cy) && sp < 8) { sp++; cx += sx; cy += sy; }
        return sp;
      };
      const swWidth = (gx, gy, dir) => {
        let bx = gx, by = gy, sx = 0, sy = 0;
        if (dir === 'W') { bx = gx - 1; sx = 1; }
        else if (dir === 'E') { bx = gx + 1; sx = -1; }
        else if (dir === 'N') { by = gy - 1; sy = 1; }
        else if (dir === 'S') { by = gy + 1; sy = -1; }
        if (!isHardBlock(bx, by)) return 0;
        const sp = measureSpan(gx, gy, sx, sy);
        return sp >= 3 ? 0.78 : (sp === 2 ? 0.38 : 0.18);
      };

      // Assert #1 & #2: Full ground mask (asphalt, sidewalks, rear apron, craters) + open asphalt & flank metrics
      const asphaltLumas = [];
      const leftFlankLumas = [];
      const rightFlankLumas = [];
      const centerRoadLumas = [];
      let sumR = 0, sumG = 0, sumB = 0, colorN = 0;
      let oliveOrWarmPx = 0, openNonLampN = 0;

      for (let gy = 1; gy < H; gy++) {
        for (let gx = 0; gx < W; gx++) {
          if (isHardBlock(gx, gy)) continue;
          const tl = st.grid?.[gy]?.[gx];
          if (!tl || tl.hasBarricade || tl.hasSandbags || tl.type === 'bunker') continue;
          const wW = swWidth(gx, gy, 'W'), wE = swWidth(gx, gy, 'E'), wN = swWidth(gx, gy, 'N'), wS = swWidth(gx, gy, 'S');

          for (let sy = 0; sy < 5; sy++) {
            for (let sx = 0; sx < 5; sx++) {
              const lx = (0.12 + (sx / 4) * 0.76) * S;
              const lz = (0.12 + (sy / 4) * 0.76) * S;
              const wx = gx * S + lx;
              const wz = gy * S + lz;
              if (wx < 0.8 || wx > W * S - 0.8 || wz < 0.8 || wz > H * S - 0.8) continue;
              if (isOccludedBy3DBuilding(wx, 0.03, wz)) continue;
              const p = proj(wx, 0.03, wz);
              if (!p || isHud(p.x, p.y) || nearOccluder(p.x, p.y)) continue;
              const c = getRGB(imgC, p.x, p.y);

              if (!nearLampPool(p.x, p.y)) {
                sumR += c.r; sumG += c.g; sumB += c.b; colorN++;
                openNonLampN++;
                if (c.r >= c.b || c.g > c.b) oliveOrWarmPx++;
              }

              const onSw = (wW > 0 && lx < wW + 0.16) || (wE > 0 && (S - lx) < wE + 0.16) ||
                           (wN > 0 && lz < wN + 0.16) || (wS > 0 && (S - lz) < wS + 0.16);
              const inRear = wz > H * S - 3.35;
              const inCrater = nearCrater(wx, wz, 0.30);

              if (!onSw && !inRear && !inCrater && c.luma < 86) {
                asphaltLumas.push(c.luma);
                if (gy >= 10 && gy <= 12) {
                  if (gx >= 0 && gx <= 3 && wx >= 1.2) leftFlankLumas.push(c.luma);
                  else if (gx >= 14 && gx <= 17 && wx <= W * S - 1.2) rightFlankLumas.push(c.luma);
                  else if (gx >= 6 && gx <= 11) centerRoadLumas.push(c.luma);
                }
              }
            }
          }
        }
      }

      const meanOf = (arr) => arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : 0;
      const meanR = colorN ? +(sumR / colorN).toFixed(2) : 0;
      const meanG = colorN ? +(sumG / colorN).toFixed(2) : 0;
      const meanB = colorN ? +(sumB / colorN).toFixed(2) : 0;
      const meanBMinusR = +(meanB - meanR).toFixed(2);
      const oliveGreenExcess = +(meanG - (0.48 * meanR + 0.52 * meanB)).toFixed(2);
      const oliveOrWarmPixelRatio = openNonLampN ? +(oliveOrWarmPx / openNonLampN).toFixed(5) : 1;

      const meanAsphaltLuma = meanOf(asphaltLumas);
      const asphaltStdDevLuma = asphaltLumas.length
        ? +Math.sqrt(asphaltLumas.reduce((s, v) => s + (v - meanAsphaltLuma) ** 2, 0) / asphaltLumas.length).toFixed(2)
        : 0;
      const sortedAsph = [...asphaltLumas].sort((a, b) => a - b);
      const p05AsphaltLuma = sortedAsph.length ? +sortedAsph[Math.floor(sortedAsph.length * 0.05)].toFixed(2) : 0;
      const p95AsphaltLuma = sortedAsph.length ? +sortedAsph[Math.floor(sortedAsph.length * 0.95)].toFixed(2) : 0;
      const asphaltRangeP95MinusP05 = +(p95AsphaltLuma - p05AsphaltLuma).toFixed(2);

      const leftFlankMeanLuma = meanOf(leftFlankLumas);
      const rightFlankMeanLuma = meanOf(rightFlankLumas);
      const centerRoadMeanLuma = meanOf(centerRoadLumas) || meanAsphaltLuma;
      const leftFlankToCenterRatio = centerRoadMeanLuma > 0 ? +(leftFlankMeanLuma / centerRoadMeanLuma).toFixed(3) : 0;
      const rightFlankToCenterRatio = centerRoadMeanLuma > 0 ? +(rightFlankMeanLuma / centerRoadMeanLuma).toFixed(3) : 0;
      const leftFlankDarkRatio = leftFlankLumas.length ? +(leftFlankLumas.filter((l) => l < 18).length / leftFlankLumas.length).toFixed(4) : 0;
      const rightFlankDarkRatio = rightFlankLumas.length ? +(rightFlankLumas.filter((l) => l < 18).length / rightFlankLumas.length).toFixed(4) : 0;

      // Sidewalk & curb-to-gutter probes
      const sidewalkLumas = [];
      const curbDeltas = [];
      for (let gy = 5; gy <= 11; gy++) {
        for (let gx = 1; gx < W - 1; gx++) {
          if (isHardBlock(gx, gy)) continue;
          const dirs = [
            { d: 'N', w: swWidth(gx, gy, 'N') },
            { d: 'W', w: swWidth(gx, gy, 'W') },
            { d: 'E', w: swWidth(gx, gy, 'E') }
          ];
          for (const entry of dirs) {
            if (entry.w < 0.30) continue;
            for (const along of [0.28, 0.50, 0.72]) {
              let swX, swZ, cbX, cbZ, gtX, gtZ;
              const midSlab = entry.w * 0.52;
              if (entry.d === 'N') {
                swX = (gx + along) * S; swZ = gy * S + midSlab;
                cbX = swX; cbZ = gy * S + entry.w - 0.04;
                gtX = swX; gtZ = gy * S + entry.w + 0.08;
              } else if (entry.d === 'W') {
                swX = gx * S + midSlab; swZ = (gy + along) * S;
                cbX = gx * S + entry.w - 0.04; cbZ = swZ;
                gtX = gx * S + entry.w + 0.08; gtZ = swZ;
              } else {
                swX = (gx + 1) * S - midSlab; swZ = (gy + along) * S;
                cbX = (gx + 1) * S - entry.w + 0.04; cbZ = swZ;
                gtX = (gx + 1) * S - entry.w - 0.08; gtZ = swZ;
              }
              if (isOccludedBy3DBuilding(swX, 0.062, swZ) || isOccludedBy3DBuilding(gtX, 0.016, gtZ)) continue;
              const pSw = proj(swX, 0.062, swZ);
              const pCb = proj(cbX, 0.062, cbZ);
              const pGt = proj(gtX, 0.014, gtZ);
              if (!pSw || !pCb || !pGt || isHud(pSw.x, pSw.y) || nearOccluder(pSw.x, pSw.y) || nearOccluder(pGt.x, pGt.y)) continue;
              sidewalkLumas.push(getRGB(imgC, pSw.x, pSw.y).luma);

              let cMax = 0, gMin = 999;
              for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                  const lc = getRGB(imgC, pCb.x + dx, pCb.y + dy).luma;
                  const lg = getRGB(imgC, pGt.x + dx, pGt.y + dy).luma;
                  if (lc > cMax) cMax = lc;
                  if (lg < gMin) gMin = lg;
                }
              }
              curbDeltas.push(+(cMax - gMin).toFixed(1));
            }
          }
        }
      }
      const meanSidewalkLuma = meanOf(sidewalkLumas);
      const sidewalkMinusAsphaltLuma = +(meanSidewalkLuma - meanAsphaltLuma).toFixed(2);
      curbDeltas.sort((a, b) => b - a);
      const curbToGutterDeltaLuma = curbDeltas.length ? curbDeltas[Math.floor(curbDeltas.length * 0.40)] : 0;

      // Crater contrast & neutral-cool color check
      const craterStats = [];
      for (const cr of cratersWorld) {
        if (isOccludedBy3DBuilding(cr.cx, 0.02, cr.cz)) continue;
        const pCenter = proj(cr.cx, -cr.depth * 0.7, cr.cz);
        const pRimEdge = proj(cr.cx + cr.rad, 0.02, cr.cz + cr.rad * 0.6);
        if (!pCenter || isHud(pCenter.x, pCenter.y) || nearOccluder(pCenter.x, pCenter.y)) continue;
        const pxRad = pRimEdge ? Math.max(10, Math.min(28, Math.round(Math.hypot(pRimEdge.x - pCenter.x, pRimEdge.y - pCenter.y) * 1.15))) : 16;

        let minBowl = 999, maxRim = 0, crSumR = 0, crSumB = 0, crN = 0;
        for (let dy = -pxRad; dy <= pxRad; dy++) {
          for (let dx = -pxRad; dx <= pxRad; dx++) {
            if (dx * dx + dy * dy > pxRad * pxRad) continue;
            if (nearOccluder(pCenter.x + dx, pCenter.y + dy)) continue;
            const c = getRGB(imgC, pCenter.x + dx, pCenter.y + dy);
            if (c.luma < minBowl) minBowl = c.luma;
            if (c.luma > maxRim) maxRim = c.luma;
            crSumR += c.r; crSumB += c.b; crN++;
          }
        }
        if (crN < 25) continue;
        const delta = +(maxRim - minBowl).toFixed(1);
        const passes = (minBowl >= 16.0 && delta >= 38.0);
        craterStats.push({
          gx: cr.gx, gy: cr.gy,
          minBowlLuma: +minBowl.toFixed(1),
          maxRimLuma: +maxRim.toFixed(1),
          delta,
          meanBMinusR: +((crSumB - crSumR) / crN).toFixed(2),
          passes
        });
      }
      const craterPassRatio = craterStats.length ? +(craterStats.filter((c) => c.passes).length / craterStats.length).toFixed(3) : 0;
      const medianCraterDelta = craterStats.length
        ? craterStats.map((c) => c.delta).sort((a, b) => a - b)[Math.floor(craterStats.length * 0.5)]
        : 0;

      // Dynamic SquadCam poses
      const sht2 = (st.units || []).find((u) => u && u.alive && u.typeId === 'ass' && u.x >= 6 && u.x <= 12) || { x: 9, y: 10 };
      let corrWorldX = (sht2.x + 0.5) * S;
      for (let gx = Math.max(4, sht2.x - 2); gx <= Math.min(W - 3, sht2.x + 2); gx++) {
        if (!isHardBlock(gx, 9) && !isHardBlock(gx, 8)) {
          corrWorldX = !isHardBlock(gx + 1, 9) && !isHardBlock(gx + 1, 8) ? (gx + 1.0) * S : (gx + 0.5) * S;
          break;
        }
      }
      let deepEye = [corrWorldX, 1.34, 15.2];
      let deepLook = [Math.min(W * S - 3.0, corrWorldX + 6.8), 0.08, 13.8];
      for (let gy = 5; gy <= 7; gy++) {
        let runStart = -1, runLen = 0;
        for (let gx = 2; gx < W - 2; gx++) {
          if (!isHardBlock(gx, gy)) {
            if (runStart < 0) runStart = gx;
            runLen++;
            if (runLen >= 5) break;
          } else {
            runStart = -1; runLen = 0;
          }
        }
        if (runLen >= 5 && runStart >= 0) {
          const zMid = (gy + 0.5) * S;
          deepEye = [(runStart + 0.6) * S, 1.34, zMid + 0.15];
          deepLook = [(runStart + 4.4) * S, 0.08, zMid - 0.10];
          break;
        }
      }

      return {
        meanR, meanG, meanB, meanBMinusR, oliveGreenExcess,
        oliveOrWarmPixelRatio, oliveOrWarmPx, openNonLampN,
        meanAsphaltLuma, asphaltStdDevLuma, p05AsphaltLuma, p95AsphaltLuma, asphaltRangeP95MinusP05,
        centerRoadMeanLuma, leftFlankMeanLuma, rightFlankMeanLuma,
        leftFlankToCenterRatio, rightFlankToCenterRatio,
        leftFlankDarkRatio, rightFlankDarkRatio,
        meanSidewalkLuma, sidewalkMinusAsphaltLuma, curbToGutterDeltaLuma,
        craterCount: cratersWorld.length, craterPassRatio, medianCraterDelta, craterStats,
        megatexture: tel.megatexture || null,
        corrWorldX, deepEye, deepLook
      };
    }, { b64Active: shot1Buf.toString('base64'), b64Clean: shotCleanBuf.toString('base64') });

    // Assert #1
    report.assert1TrueGraphiteGrey = {
      meanR: metrics.meanR,
      meanG: metrics.meanG,
      meanB: metrics.meanB,
      meanBMinusR: metrics.meanBMinusR,
      oliveGreenExcess: metrics.oliveGreenExcess,
      oliveOrWarmPixelRatio: metrics.oliveOrWarmPixelRatio,
      oliveOrWarmPx: metrics.oliveOrWarmPx,
      openNonLampN: metrics.openNonLampN
    };
    assertCheck(metrics.meanR < metrics.meanG && metrics.meanG < metrics.meanB, `Expected meanR < meanG < meanB, got ${metrics.meanR}/${metrics.meanG}/${metrics.meanB}`);
    assertCheck(metrics.meanBMinusR >= 5.0 && metrics.meanBMinusR <= 11.5, `meanBMinusR=${metrics.meanBMinusR} outside [+5.0..+11.5]`);
    assertCheck(metrics.oliveGreenExcess >= -1.5 && metrics.oliveGreenExcess <= 1.2, `oliveGreenExcess=${metrics.oliveGreenExcess} outside [-1.5..+1.2]`);
    assertCheck(metrics.oliveOrWarmPixelRatio <= 0.01, `oliveOrWarmPixelRatio=${metrics.oliveOrWarmPixelRatio} > 0.01`);

    // Assert #2
    report.assert2NightLumaAndSidewalks = {
      meanAsphaltLuma: metrics.meanAsphaltLuma,
      meanSidewalkLuma: metrics.meanSidewalkLuma,
      sidewalkMinusAsphaltLuma: metrics.sidewalkMinusAsphaltLuma,
      curbToGutterDeltaLuma: metrics.curbToGutterDeltaLuma,
      centerRoadMeanLuma: metrics.centerRoadMeanLuma,
      leftFlankMeanLuma: metrics.leftFlankMeanLuma,
      rightFlankMeanLuma: metrics.rightFlankMeanLuma,
      leftFlankToCenterRatio: metrics.leftFlankToCenterRatio,
      rightFlankToCenterRatio: metrics.rightFlankToCenterRatio,
      leftFlankDarkRatio: metrics.leftFlankDarkRatio,
      rightFlankDarkRatio: metrics.rightFlankDarkRatio
    };
    assertCheck(metrics.meanAsphaltLuma >= 39.0 && metrics.meanAsphaltLuma <= 49.0, `meanAsphaltLuma=${metrics.meanAsphaltLuma} outside [39..49]`);
    assertCheck(metrics.meanSidewalkLuma >= 59.0 && metrics.meanSidewalkLuma <= 74.0, `meanSidewalkLuma=${metrics.meanSidewalkLuma} outside [59..74]`);
    assertCheck(metrics.sidewalkMinusAsphaltLuma >= 14.0, `sidewalkMinusAsphaltLuma=${metrics.sidewalkMinusAsphaltLuma} < 14.0`);
    assertCheck(metrics.curbToGutterDeltaLuma >= 26.0, `curbToGutterDeltaLuma=${metrics.curbToGutterDeltaLuma} < 26.0`);
    assertCheck(metrics.leftFlankToCenterRatio >= 0.80, `leftFlankToCenterRatio=${metrics.leftFlankToCenterRatio} < 0.80`);
    assertCheck(metrics.rightFlankToCenterRatio >= 0.80, `rightFlankToCenterRatio=${metrics.rightFlankToCenterRatio} < 0.80`);
    assertCheck(metrics.leftFlankDarkRatio <= 0.020 && metrics.rightFlankDarkRatio <= 0.020, `flankDarkRatio L=${metrics.leftFlankDarkRatio} R=${metrics.rightFlankDarkRatio} > 0.020`);

    // Screenshot #2: Detail overview of center + flanks
    await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = { eye: [18.0, 15.8, 32.8], look: [18.0, 0.1, 18.8] };
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(220);
    const shot2Path = path.join(OUT_DIR, `crop_overview_center_and_flanks_${EXPECT_V}.png`);
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverviewCenterAndFlanks = shot2Path;
    await page.evaluate(() => { window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null; });
    await sleep(180);

    // SquadCam stability + screenshots #3 & #4
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });
    await sleep(320);

    report.perf.squadCam1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.squadCam1080pP95Ms <= 17.0, `SquadCam p95=${report.perf.squadCam1080pP95Ms} > 17.0`);

    const runSquadProbe = async (eye, look, shotPath, dzDrive = 0) => {
      await page.evaluate(({ e, l }) => {
        window.__gzFreezeAmbientFx = true;
        window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = { eye: e, look: l };
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      }, { e: eye, l: look });
      await sleep(200);
      await page.screenshot({ path: shotPath, type: 'png' });

      return await page.evaluate(async ({ e, l, dz }) => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        const gl = r3.gl, w = r3.canvas.width, h = r3.canvas.height;
        const read = () => new Promise((res) => requestAnimationFrame(() => {
          const b = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
          res(b);
        }));
        await read();
        const f0 = await read();
        let staticFlicker = 0;
        for (let k = 0; k < 10; k++) {
          const fk = await read();
          for (let y = Math.floor(h * 0.16); y < Math.floor(h * 0.52); y += 4) {
            for (let x = Math.floor(w * 0.28); x < Math.floor(w * 0.72); x += 4) {
              const i = (y * w + x) * 4;
              const dl = Math.abs((0.2126 * fk[i] + 0.7152 * fk[i + 1] + 0.0722 * fk[i + 2]) - (0.2126 * f0[i] + 0.7152 * f0[i + 1] + 0.0722 * f0[i + 2]));
              if (dl > 5.0) staticFlicker++;
            }
          }
        }
        let zFightingSpikes = 0;
        if (Math.abs(dz) > 0.05) {
          const stepMeans = [];
          for (let s = 0; s <= 6; s++) {
            const t = s / 6;
            r3._debugCameraPoseOverride = { eye: [e[0], e[1], e[2] + dz * t], look: [l[0], l[1], l[2] + dz * t] };
            window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
            const fs = await read();
            let sum = 0, cnt = 0;
            for (let y = Math.floor(h * 0.18); y < Math.floor(h * 0.45); y += 6) {
              for (let x = Math.floor(w * 0.32); x < Math.floor(w * 0.68); x += 6) {
                const i = (y * w + x) * 4;
                sum += 0.2126 * fs[i] + 0.7152 * fs[i + 1] + 0.0722 * fs[i + 2];
                cnt++;
              }
            }
            stepMeans.push(sum / Math.max(1, cnt));
          }
          for (let s = 1; s < stepMeans.length - 1; s++) {
            if (Math.abs(stepMeans[s] - 0.5 * (stepMeans[s - 1] + stepMeans[s + 1])) > 6.5) zFightingSpikes++;
          }
        }
        return { staticFlicker, zFightingSpikes };
      }, { e: eye, l: look, dz: dzDrive });
    };

    const corrX = metrics.corrWorldX || 18.0;
    const shot3Path = path.join(OUT_DIR, `squadcam_central_corridor_grey_${EXPECT_V}.png`);
    const cRes = await runSquadProbe([corrX, 1.38, 19.6], [corrX, 0.12, 12.8], shot3Path, -1.6);
    report.screenshots.squadCamCentralCorridor = shot3Path;

    const shot4Path = path.join(OUT_DIR, `squadcam_deep_quarter_grey_${EXPECT_V}.png`);
    const dRes = await runSquadProbe(metrics.deepEye, metrics.deepLook, shot4Path, 0.0);
    report.screenshots.squadCamDeepQuarter = shot4Path;

    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = false;
      window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null;
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && !r3.isSquadCamActive?.() && !r3._camModeTrans?.active);
    }, null, { timeout: 12000 });
    await sleep(220);

    const inv = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const gv = r3._lastTerrainGridVertsSnapshot || new Float32Array(0);
      let minY = 999, maxY = -999;
      for (let i = 1; i < gv.length; i += 11) { if (gv[i] < minY) minY = gv[i]; if (gv[i] > maxY) maxY = gv[i]; }
      return {
        slopedRoadToPlinthTriangles: tel.slopedRoadToPlinthTriangles ?? 0,
        intersectionCrossLineArtifacts: tel.intersectionCrossLineVerts ?? 0,
        streetYVariance: gv.length ? +(maxY - minY).toFixed(6) : 0
      };
    });

    const megaMeta = metrics.megatexture || {};
    report.assert3DetailAndSquadCam = {
      asphaltStdDevLuma: metrics.asphaltStdDevLuma,
      asphaltRangeP95MinusP05: metrics.asphaltRangeP95MinusP05,
      p05AsphaltLuma: metrics.p05AsphaltLuma,
      p95AsphaltLuma: metrics.p95AsphaltLuma,
      craterCount: metrics.craterCount,
      craterPassRatio: metrics.craterPassRatio,
      medianCraterDelta: metrics.medianCraterDelta,
      craterStats: metrics.craterStats,
      megatexture: megaMeta,
      staticRoadFlickerPixels: cRes.staticFlicker + dRes.staticFlicker,
      zFightingSpikes: cRes.zFightingSpikes + dRes.zFightingSpikes,
      ...inv,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    assertCheck(metrics.asphaltStdDevLuma >= 8.0 && metrics.asphaltStdDevLuma <= 15.5, `asphaltStdDevLuma=${metrics.asphaltStdDevLuma} outside [8.0..15.5]`);
    assertCheck(metrics.asphaltRangeP95MinusP05 >= 30.0, `asphaltRangeP95MinusP05=${metrics.asphaltRangeP95MinusP05} < 30.0`);
    assertCheck(metrics.craterPassRatio >= 0.80, `craterPassRatio=${metrics.craterPassRatio} < 0.80`);
    assertCheck(megaMeta.width === 4096 && megaMeta.height === 4096 && megaMeta.hasMipmaps === true && (megaMeta.anisotropy || 0) >= 8, 'Megatexture check failed');
    assertCheck(report.assert3DetailAndSquadCam.staticRoadFlickerPixels === 0, 'SquadCam static flicker > 0');
    assertCheck(report.assert3DetailAndSquadCam.zFightingSpikes === 0, 'SquadCam zFightingSpikes > 0');
    assertCheck(inv.slopedRoadToPlinthTriangles === 0 && inv.intersectionCrossLineArtifacts === 0 && inv.streetYVariance === 0, '3D road geometry invariant failed');
    assertCheck(consoleErrors.length === 0 && pageErrors.length === 0, `Errors: ${[...consoleErrors, ...pageErrors].join('; ')}`);

    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(280);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 80);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

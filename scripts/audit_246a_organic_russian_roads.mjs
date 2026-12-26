/**
 * Stage 2.46 (?v=246a) Pixel & Geometry Audit — Organic Multi-Layered Russian Frontline Roads:
 *  - Assert #1 (Singular Asymmetric Craters — ZERO Rows & ZERO Corridor Chain):
 *      5 <= craters.length <= 7,
 *      southernAvenueCraterCount === 1 (asymmetrically right of central tank ТНК-2),
 *      spawnCraterCollisions === 0 (dist >= 1.65 m from all units & ШТАБ),
 *      centralCorridorCraterCount === 0,
 *      minPairwiseCraterDistM >= 11.5,
 *      alignedNearPairsCount === 0 (for dist < 22 m: |dx| >= 4.5 m AND |dz| >= 4.5 m),
 *      minTriangleAltitudeM >= 3.5 (deviation of middle point from line through other two >= 3.5 m).
 *  - Assert #2 (Clean Bottom 1st & 2nd Horizontal Rows at Southern Fence):
 *      pag14SlabGridCount === 0,
 *      mainAvenueVerticalZebraCount === 0,
 *      sideStreetMouthZebraCount >= 2,
 *      |meanRearRowsLuma - meanMidAvenueLuma| <= 5.5 (outside unit/pole silhouettes with __gzHideGroundOverlays = true),
 *      rearSlabPeriodicJumpCount === 0.
 *  - Assert #3 (Authentic Multi-Layered Asphalt Repair + Manholes + Diagonal Trench):
 *      boxyFullOutlineRectPatches === 0,
 *      angledUtilityTrenchCount >= 2,
 *      6 <= manholeCount <= 9,
 *      6.5 <= asphaltStdDevLuma <= 13.5.
 *  - Assert #4 (Preserved ?v=245a Pure Graphite-Grey Palette, Sidewalks & SquadCam Stability):
 *      meanR < meanG < meanB, meanB - meanR in [+5.0 .. +11.5],
 *      oliveGreenExcess in [-1.5 .. +1.2], oliveOrWarmPixelRatio <= 0.01,
 *      meanAsphaltLuma in [39 .. 49], meanSidewalkLuma in [59 .. 74], (meanSidewalkLuma - meanAsphaltLuma) >= 14.0,
 *      leftFlankToCenterRatio >= 0.80, rightFlankToCenterRatio >= 0.80,
 *      SquadCam: staticRoadFlickerPixels === 0, zFightingSpikes === 0,
 *      slopedRoadToPlinthTriangles === 0, intersectionCrossLineArtifacts === 0, streetYVariance === 0,
 *      p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0.
 *  - Captures 4 mandatory screenshots:
 *      1) full_1080p_overview_organic_roads_246a.png
 *      2) crop_overview_avenue_and_corridor_246a.png
 *      3) squadcam_central_corridor_organic_246a.png
 *      4) squadcam_avenue_trench_and_crater_246a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=246a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_246a_local_verify');
const EXPECT_V = process.argv[4] || '246a';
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
    assert1SingularAsymmetricCraters: {},
    assert2CleanRearRowsAndZebras: {},
    assert3OrganicRepairsTrenchManholes: {},
    assert4GraphitePaletteAndSquadCam: {},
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
      window.__gzLoop?.renderer?.renderer3d?._cleanRoadsTelemetry &&
      window.__gzRoadAuditMeta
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
    const shot1Path = path.join(OUT_DIR, `full_1080p_overview_organic_roads_${EXPECT_V}.png`);
    const shot1Buf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 100);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview 1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Clean Overview capture (overlays & ambient VFX frozen for pure road/rear-row/sidewalk/crater pixel analysis)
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
    await sleep(200);

    const metrics = await page.evaluate(async ({ b64Clean }) => {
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
      const imgC = await decodePng(b64Clean);

      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const meta = window.__gzRoadAuditMeta || {};
      const W = st.width || 18, H = st.height || 14, S = 2.0;
      const southStartGy = Math.max(Math.floor(H * 0.5) + 2, H - 4);

      // 1. Crater Anti-Linearity & Spawn Clearance Audit
      const craters = Array.isArray(meta.craters) ? meta.craters : [];
      let minPairwiseCraterDistM = craters.length >= 2 ? 999.0 : 0.0;
      let alignedNearPairsCount = 0;
      let minTriangleAltitudeM = craters.length >= 3 ? 999.0 : 0.0;
      for (let i = 0; i < craters.length; i++) {
        const a = craters[i];
        for (let j = i + 1; j < craters.length; j++) {
          const b = craters[j];
          const d = Math.hypot(a.x - b.x, a.z - b.z);
          if (d < minPairwiseCraterDistM) minPairwiseCraterDistM = d;
          if (d < 22.0 && (Math.abs(a.x - b.x) < 4.5 || Math.abs(a.z - b.z) < 4.5)) {
            alignedNearPairsCount++;
          }
          for (let k = j + 1; k < craters.length; k++) {
            const c = craters[k];
            const dab = Math.hypot(a.x - b.x, a.z - b.z);
            const dbc = Math.hypot(b.x - c.x, b.z - c.z);
            const dac = Math.hypot(a.x - c.x, a.z - c.z);
            const area2 = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
            const alt = area2 / Math.max(1e-4, Math.max(dab, dbc, dac));
            if (alt < minTriangleAltitudeM) minTriangleAltitudeM = alt;
          }
        }
      }

      let spawnCraterCollisions = 0;
      let minSpawnCraterDistM = 999.0;
      let tnk2Wx = 21.0, tnk2Wz = 25.0;
      const southTanks = (st.units || []).filter((u) => u && u.y >= southStartGy && u.typeId === 'tnk').sort((a, b) => b.x - a.x);
      if (southTanks.length > 0) {
        tnk2Wx = (southTanks[0].x + 0.5) * S;
        tnk2Wz = (southTanks[0].y + 0.5) * S;
      }
      for (const cr of craters) {
        for (const u of (st.units || [])) {
          if (!u || typeof u.x !== 'number' || typeof u.y !== 'number') continue;
          const ux = (u.x + 0.5) * S, uz = (u.y + 0.5) * S;
          const du = Math.hypot(cr.x - ux, cr.z - uz);
          if (du < minSpawnCraterDistM) minSpawnCraterDistM = du;
          if (du < 1.65) spawnCraterCollisions++;
        }
      }
      const southCraters = craters.filter((c) => c.z >= southStartGy * S);
      const heroSouthCrater = southCraters[0] || null;
      const heroIsRightOfTnk2 = Boolean(heroSouthCrater && heroSouthCrater.x > tnk2Wx + 1.5);
      const heroDiamM = heroSouthCrater ? +(heroSouthCrater.r * 2.0).toFixed(3) : 0;

      // 2. Real-PNG Pixel Analysis (Rear 2 rows vs Mid Avenue, Graphite-Grey Palette, Sidewalks, Flanks)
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
        if (pb) unitDiscs.push({ x: pb.x, y: pb.y, r: u.typeId === 'hq_bunker' ? 84 : 58 });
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
      const nearCrater = (wx, wz, extra = 0.35) => cratersWorld.some((c) => Math.hypot(wx - c.cx, wz - c.cz) < c.rad + extra);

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

      const asphaltLumas = [];
      const rearTwoRowsLumas = [];
      const midAvenueLumas = [];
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
              if (wx < 0.8 || wx > W * S - 0.8 || wz < 0.8 || wz > H * S - 0.75) continue;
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
              const inCrater = nearCrater(wx, wz, 0.35);

              if (!onSw && !inCrater && c.luma < 86) {
                asphaltLumas.push(c.luma);
                if (wx >= 2.2 && wx <= W * S - 2.2) {
                  if (gy >= H - 2 && wz <= H * S - 0.75) rearTwoRowsLumas.push(c.luma);
                  else if (gy >= southStartGy && gy < H - 2) midAvenueLumas.push(c.luma);
                }
                if (gy >= southStartGy && gy <= H - 2) {
                  if (gx >= 0 && gx <= 3 && wx >= 1.2) leftFlankLumas.push(c.luma);
                  else if (gx >= 14 && gx <= 17 && wx <= W * S - 1.2) rightFlankLumas.push(c.luma);
                  else if (gx >= 6 && gx <= 11) centerRoadLumas.push(c.luma);
                }
              }
            }
          }
        }
      }

      // Check absence of regular 2.0m ПАГ-14 slab-joint dark spikes along X in the bottom 2 rows
      let rearSlabJointHits = 0, rearSlabJointProbes = 0;
      for (const wzProbe of [(H - 1.55) * S, (H - 0.85) * S]) {
        for (let k = 2; k <= W - 2; k++) {
          const jx = k * 2.0; // exact old ПАГ-14 2.0m joint coordinates!
          const pJ = proj(jx, 0.015, wzProbe);
          const pL = proj(jx - 0.22, 0.015, wzProbe);
          const pR = proj(jx + 0.22, 0.015, wzProbe);
          if (!pJ || !pL || !pR || isHud(pJ.x, pJ.y) || nearOccluder(pJ.x, pJ.y) || nearOccluder(pL.x, pL.y) || nearOccluder(pR.x, pR.y)) continue;
          if (nearCrater(jx, wzProbe, 0.8)) continue;
          rearSlabJointProbes++;
          const lJ = getRGB(imgC, pJ.x, pJ.y).luma;
          const lMid = 0.5 * (getRGB(imgC, pL.x, pL.y).luma + getRGB(imgC, pR.x, pR.y).luma);
          if (lMid - lJ > 8.5) rearSlabJointHits++;
        }
      }
      const rearSlabJointDropRatio = rearSlabJointProbes > 0 ? +(rearSlabJointHits / rearSlabJointProbes).toFixed(3) : 0;

      const meanOf = (arr) => arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : 0;
      const meanRearRowsLuma = meanOf(rearTwoRowsLumas);
      const meanMidAvenueLuma = meanOf(midAvenueLumas);
      const absRearMinusMidAvenueLuma = +Math.abs(meanRearRowsLuma - meanMidAvenueLuma).toFixed(2);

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

      const leftFlankMeanLuma = meanOf(leftFlankLumas);
      const rightFlankMeanLuma = meanOf(rightFlankLumas);
      const centerRoadMeanLuma = meanOf(centerRoadLumas) || meanAsphaltLuma;
      const leftFlankToCenterRatio = centerRoadMeanLuma > 0 ? +(leftFlankMeanLuma / centerRoadMeanLuma).toFixed(3) : 0;
      const rightFlankToCenterRatio = centerRoadMeanLuma > 0 ? +(rightFlankMeanLuma / centerRoadMeanLuma).toFixed(3) : 0;

      const sidewalkLumas = [];
      for (let gy = 5; gy <= 11; gy++) {
        for (let gx = 1; gx < W - 1; gx++) {
          if (isHardBlock(gx, gy)) continue;
          for (const d of ['N', 'W', 'E']) {
            const w = swWidth(gx, gy, d);
            if (w < 0.30) continue;
            for (const along of [0.30, 0.50, 0.70]) {
              const midSlab = w * 0.52;
              const swX = d === 'N' ? (gx + along) * S : (d === 'W' ? gx * S + midSlab : (gx + 1) * S - midSlab);
              const swZ = d === 'N' ? gy * S + midSlab : (gy + along) * S;
              if (isOccludedBy3DBuilding(swX, 0.062, swZ)) continue;
              const pSw = proj(swX, 0.062, swZ);
              if (!pSw || isHud(pSw.x, pSw.y) || nearOccluder(pSw.x, pSw.y)) continue;
              sidewalkLumas.push(getRGB(imgC, pSw.x, pSw.y).luma);
            }
          }
        }
      }
      const meanSidewalkLuma = meanOf(sidewalkLumas);
      const sidewalkMinusAsphaltLuma = +(meanSidewalkLuma - meanAsphaltLuma).toFixed(2);

      // SquadCam camera targets
      const sht2 = (st.units || []).find((u) => u && u.alive && u.typeId === 'ass' && u.x >= 7 && u.x <= 12) || { x: 10, y: 10 };
      const corrWorldX = (sht2.x + 0.5) * S;

      return {
        meta,
        craterCount: craters.length,
        minPairwiseCraterDistM: +minPairwiseCraterDistM.toFixed(2),
        alignedNearPairsCount,
        minTriangleAltitudeM: +minTriangleAltitudeM.toFixed(2),
        spawnCraterCollisions,
        minSpawnCraterDistM: +minSpawnCraterDistM.toFixed(2),
        heroSouthCrater,
        heroIsRightOfTnk2,
        heroDiamM,
        tnk2World: { x: tnk2Wx, z: tnk2Wz },
        meanRearRowsLuma,
        meanMidAvenueLuma,
        absRearMinusMidAvenueLuma,
        rearTwoRowsSampleCount: rearTwoRowsLumas.length,
        rearSlabJointDropRatio,
        meanR, meanG, meanB, meanBMinusR, oliveGreenExcess, oliveOrWarmPixelRatio,
        meanAsphaltLuma, asphaltStdDevLuma,
        meanSidewalkLuma, sidewalkMinusAsphaltLuma,
        leftFlankToCenterRatio, rightFlankToCenterRatio,
        megatexture: tel.megatexture || null,
        corrWorldX
      };
    }, { b64Clean: shotCleanBuf.toString('base64') });

    // Assert #1: Singular asymmetric craters
    report.assert1SingularAsymmetricCraters = {
      totalCraters: metrics.craterCount,
      craters: metrics.meta.craters,
      southernAvenueCraterCount: metrics.meta.southernAvenueCraterCount,
      heroSouthCrater: metrics.heroSouthCrater,
      heroDiamM: metrics.heroDiamM,
      heroIsRightOfTnk2: metrics.heroIsRightOfTnk2,
      tnk2World: metrics.tnk2World,
      centralCorridorCraterCount: metrics.meta.centralCorridorCraterCount,
      spawnCraterCollisions: metrics.spawnCraterCollisions,
      minSpawnCraterDistM: metrics.minSpawnCraterDistM,
      minPairwiseCraterDistM: metrics.minPairwiseCraterDistM,
      alignedNearPairsCount: metrics.alignedNearPairsCount,
      minTriangleAltitudeM: metrics.minTriangleAltitudeM
    };
    assertCheck(metrics.craterCount >= 5 && metrics.craterCount <= 7, `Expected 5..7 craters, got ${metrics.craterCount}`);
    assertCheck(metrics.meta.southernAvenueCraterCount === 1, `Expected southernAvenueCraterCount === 1, got ${metrics.meta.southernAvenueCraterCount}`);
    assertCheck(metrics.heroIsRightOfTnk2, `Expected south avenue crater right of ТНК-2 (${metrics.tnk2World.x}), got ${JSON.stringify(metrics.heroSouthCrater)}`);
    assertCheck(metrics.heroDiamM >= 1.75 && metrics.heroDiamM <= 2.05, `Expected hero crater diam 1.75..2.05m, got ${metrics.heroDiamM}`);
    assertCheck(metrics.spawnCraterCollisions === 0, `spawnCraterCollisions=${metrics.spawnCraterCollisions} (minDist=${metrics.minSpawnCraterDistM} < 1.65m)`);
    assertCheck(metrics.meta.centralCorridorCraterCount === 0, `Expected centralCorridorCraterCount === 0, got ${metrics.meta.centralCorridorCraterCount}`);
    assertCheck(metrics.minPairwiseCraterDistM >= 11.5, `minPairwiseCraterDistM=${metrics.minPairwiseCraterDistM} < 11.5m`);
    assertCheck(metrics.alignedNearPairsCount === 0, `alignedNearPairsCount=${metrics.alignedNearPairsCount} !== 0`);
    assertCheck(metrics.minTriangleAltitudeM >= 3.5, `minTriangleAltitudeM=${metrics.minTriangleAltitudeM} < 3.5m`);

    // Assert #2: Clean bottom 1st & 2nd horizontal rows at southern fence & zebras
    report.assert2CleanRearRowsAndZebras = {
      pag14SlabGridCount: metrics.meta.pag14SlabGridCount,
      mainAvenueVerticalZebraCount: metrics.meta.mainAvenueVerticalZebraCount,
      sideStreetMouthZebraCount: metrics.meta.sideStreetMouthZebraCount,
      meanRearRowsLuma: metrics.meanRearRowsLuma,
      meanMidAvenueLuma: metrics.meanMidAvenueLuma,
      absRearMinusMidAvenueLuma: metrics.absRearMinusMidAvenueLuma,
      rearTwoRowsSampleCount: metrics.rearTwoRowsSampleCount,
      rearSlabJointDropRatio: metrics.rearSlabJointDropRatio
    };
    assertCheck(metrics.meta.pag14SlabGridCount === 0, `pag14SlabGridCount=${metrics.meta.pag14SlabGridCount} !== 0`);
    assertCheck(metrics.meta.mainAvenueVerticalZebraCount === 0, `mainAvenueVerticalZebraCount=${metrics.meta.mainAvenueVerticalZebraCount} !== 0`);
    assertCheck(metrics.meta.sideStreetMouthZebraCount >= 2, `sideStreetMouthZebraCount=${metrics.meta.sideStreetMouthZebraCount} < 2`);
    assertCheck(metrics.absRearMinusMidAvenueLuma <= 5.5, `|meanRearRowsLuma - meanMidAvenueLuma| = ${metrics.absRearMinusMidAvenueLuma} > 5.5`);
    assertCheck(metrics.rearSlabJointDropRatio <= 0.15, `rearSlabJointDropRatio=${metrics.rearSlabJointDropRatio} indicates regular 2.0m slab grid jumps`);

    // Assert #3: Realistic multi-layered asphalt repairs, diagonal trench & manholes
    report.assert3OrganicRepairsTrenchManholes = {
      boxyFullOutlineRectPatches: metrics.meta.boxyFullOutlineRectPatches,
      angledUtilityTrenchCount: metrics.meta.angledUtilityTrenchCount,
      manholeCount: metrics.meta.manholeCount,
      halfLaneStripCount: metrics.meta.halfLaneStripCount,
      organicPatchCount: metrics.meta.organicPatchCount,
      asphaltStdDevLuma: metrics.asphaltStdDevLuma
    };
    assertCheck(metrics.meta.boxyFullOutlineRectPatches === 0, `boxyFullOutlineRectPatches=${metrics.meta.boxyFullOutlineRectPatches} !== 0`);
    assertCheck(metrics.meta.angledUtilityTrenchCount >= 2, `angledUtilityTrenchCount=${metrics.meta.angledUtilityTrenchCount} < 2`);
    assertCheck(metrics.meta.manholeCount >= 6 && metrics.meta.manholeCount <= 9, `manholeCount=${metrics.meta.manholeCount} outside [6..9]`);
    assertCheck(metrics.asphaltStdDevLuma >= 6.5 && metrics.asphaltStdDevLuma <= 13.5, `asphaltStdDevLuma=${metrics.asphaltStdDevLuma} outside [6.5..13.5]`);

    // Screenshot #2: Crop/close overview of southern avenue (clean bottom rows, diagonal trench, manholes, single crater right of ТНК-2) & central corridor mouth
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = { eye: [19.5, 14.2, 32.6], look: [19.5, 0.1, 21.2] };
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(220);
    const shot2Path = path.join(OUT_DIR, `crop_overview_avenue_and_corridor_${EXPECT_V}.png`);
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverviewAvenueAndCorridor = shot2Path;
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null;
    });
    await sleep(180);

    // Enter SquadCam for Screenshots #3 & #4 and stability audit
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
        window.__gzHideGroundOverlays = true;
        window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = { eye: e, look: l };
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      }, { e: eye, l: look });
      await sleep(220);
      await page.screenshot({ path: shotPath, type: 'png' });

      return await page.evaluate(async ({ e, l, dz }) => {
        const loop = window.__gzLoop;
        const st = loop.state;
        const r3 = loop.renderer.renderer3d;
        const gl = r3.gl, w = r3.canvas.width, h = r3.canvas.height;
        // Build screen-space mask of animated 3D units/HQ so unit idle breathing/antenna rotation is not counted as static road flicker
        const animDiscs = [];
        for (const u of (st.units || [])) {
          if (!u || !u.alive) continue;
          for (const hy of [0.35, 1.15]) {
            const p = r3.camera?.projectToScreen?.((u.x + 0.5) * 2.0, hy, (u.y + 0.5) * 2.0, w, h);
            if (p && p.visible && Number.isFinite(p.x) && Number.isFinite(p.y)) {
              // gl.readPixels is bottom-up in Y
              animDiscs.push({ x: p.x, glY: h - p.y, r: u.typeId === 'hq_bunker' ? 140 : 88 });
            }
          }
        }
        const inAnimUnit = (x, glY) => animDiscs.some((d) => (x - d.x) ** 2 + (glY - d.glY) ** 2 < d.r * d.r);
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
          for (let y = Math.floor(h * 0.16); y < Math.floor(h * 0.46); y += 4) {
            for (let x = Math.floor(w * 0.28); x < Math.floor(w * 0.72); x += 4) {
              if (inAnimUnit(x, y)) continue;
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

    const corrX = metrics.corrWorldX || 21.0;
    // Screenshot #3: SquadCam looking north down central corridor (0 craters, half-lane strip, manholes, side-street mouth zebra)
    const shot3Path = path.join(OUT_DIR, `squadcam_central_corridor_organic_${EXPECT_V}.png`);
    const cRes = await runSquadProbe([corrX, 1.38, 19.8], [corrX, 0.10, 12.6], shot3Path, -1.5);
    report.screenshots.squadCamCentralCorridor = shot3Path;

    // Screenshot #4: SquadCam street-level across southern avenue showing diagonal utility trench, cast-iron manholes & single hero crater right of ТНК-2
    const heroX = metrics.heroSouthCrater?.x || 24.0;
    const heroZ = metrics.heroSouthCrater?.z || 23.85;
    const shot4Path = path.join(OUT_DIR, `squadcam_avenue_trench_and_crater_${EXPECT_V}.png`);
    const dRes = await runSquadProbe([13.2, 2.18, 23.55], [heroX, 0.05, heroZ - 0.15], shot4Path, 0.0);
    report.screenshots.squadCamAvenueTrenchAndCrater = shot4Path;

    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = false;
      window.__gzHideGroundOverlays = false;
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
    report.assert4GraphitePaletteAndSquadCam = {
      meanR: metrics.meanR,
      meanG: metrics.meanG,
      meanB: metrics.meanB,
      meanBMinusR: metrics.meanBMinusR,
      oliveGreenExcess: metrics.oliveGreenExcess,
      oliveOrWarmPixelRatio: metrics.oliveOrWarmPixelRatio,
      meanAsphaltLuma: metrics.meanAsphaltLuma,
      meanSidewalkLuma: metrics.meanSidewalkLuma,
      sidewalkMinusAsphaltLuma: metrics.sidewalkMinusAsphaltLuma,
      leftFlankToCenterRatio: metrics.leftFlankToCenterRatio,
      rightFlankToCenterRatio: metrics.rightFlankToCenterRatio,
      megatexture: megaMeta,
      staticRoadFlickerPixels: cRes.staticFlicker + dRes.staticFlicker,
      zFightingSpikes: cRes.zFightingSpikes + dRes.zFightingSpikes,
      ...inv,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    assertCheck(metrics.meanR < metrics.meanG && metrics.meanG < metrics.meanB, `Expected meanR < meanG < meanB, got ${metrics.meanR}/${metrics.meanG}/${metrics.meanB}`);
    assertCheck(metrics.meanBMinusR >= 5.0 && metrics.meanBMinusR <= 11.5, `meanBMinusR=${metrics.meanBMinusR} outside [+5.0..+11.5]`);
    assertCheck(metrics.oliveGreenExcess >= -1.5 && metrics.oliveGreenExcess <= 1.2, `oliveGreenExcess=${metrics.oliveGreenExcess} outside [-1.5..+1.2]`);
    assertCheck(metrics.oliveOrWarmPixelRatio <= 0.01, `oliveOrWarmPixelRatio=${metrics.oliveOrWarmPixelRatio} > 0.01`);
    assertCheck(metrics.meanAsphaltLuma >= 39.0 && metrics.meanAsphaltLuma <= 49.0, `meanAsphaltLuma=${metrics.meanAsphaltLuma} outside [39..49]`);
    assertCheck(metrics.meanSidewalkLuma >= 59.0 && metrics.meanSidewalkLuma <= 74.0, `meanSidewalkLuma=${metrics.meanSidewalkLuma} outside [59..74]`);
    assertCheck(metrics.sidewalkMinusAsphaltLuma >= 14.0, `sidewalkMinusAsphaltLuma=${metrics.sidewalkMinusAsphaltLuma} < 14.0`);
    assertCheck(metrics.leftFlankToCenterRatio >= 0.80 && metrics.rightFlankToCenterRatio >= 0.80, `Flank ratio L=${metrics.leftFlankToCenterRatio} R=${metrics.rightFlankToCenterRatio} < 0.80`);
    assertCheck(megaMeta.width === 4096 && megaMeta.height === 4096 && megaMeta.hasMipmaps === true && (megaMeta.anisotropy || 0) >= 8, 'Megatexture mipmap/aniso check failed');
    assertCheck(report.assert4GraphitePaletteAndSquadCam.staticRoadFlickerPixels === 0, 'SquadCam static flicker > 0');
    assertCheck(report.assert4GraphitePaletteAndSquadCam.zFightingSpikes === 0, 'SquadCam zFightingSpikes > 0');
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

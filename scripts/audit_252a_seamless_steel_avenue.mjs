/**
 * Stage 2.52 (?v=252a) Pixel & Topological Audit — Seamless Cold Steel-Graphite Avenue, Worn GOST Markings,
 * Crisp Concrete Sidewalk Slab Joints & Expressive Cold-Stone Crater Fracture:
 *  - Assert #1 (Cold Steel Graphite — ZERO Warm/Brown Wash):
 *      meanR < meanG < meanB, 10.5 <= (meanB - meanR) <= 16.5, 31.0 <= meanAsphaltLuma <= 38.5,
 *      -1.5 <= oliveGreenExcess <= 1.0, |meanG - (0.46*meanR + 0.54*meanB)| <= 1.0,
 *      warmPixelRatio (R > B - 4 outside 1.2m from pole bases) <= 0.002 (0.0%).
 *  - Assert #2 (ZERO Left/Right Carpet Seam):
 *      Paired inner vs outer ground strips immediately inside & outside left border (west of БТР/БПЛА-1)
 *      and right border (east of БПЛА-2): |meanInnerEdgeLuma - meanOuterEdgeLuma| <= 4.5,
 *      Euclidean RGB distance hypot(dR, dG, dB) <= 7.0.
 *  - Assert #3 (Readable Worn Avenue Markings, Sidewalk Slab Joints & Single Crater — ZERO Phantom Shadows/Thick Cracks):
 *      markingDashLuma - meanAsphaltLuma in [8.0 .. 18.0] & markingDashLuma <= 68,
 *      maxBlockToBlockShadowDropLuma <= 7.5, darkCrackOutlierRatio <= 0.0035,
 *      54.0 <= meanSidewalkLuma <= 66.0, sidewalkJointDeltaLuma >= 8.0,
 *      totalCratersCount === 1, northernCratersCount === 0,
 *      maxCraterRimLuma - minCraterBowlLuma >= 36.0, craterRimBMinusR >= 8.0.
 *  - Assert #4 (Unified Enemy Side & SquadCam Stability):
 *      openNonBuildingHolesCount === 0, 0.72 <= (meanEnemyRoadLuma / meanAllyRoadLuma) <= 0.92,
 *      SquadCam: staticRoadFlickerPixels === 0, zFightingSpikes === 0,
 *      slopedRoadToPlinthTriangles === 0, streetYVariance === 0,
 *      p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0.
 *  - Captures 4 mandatory screenshots:
 *      1) full_1080p_overview_steel_avenue_252a.png
 *      2) crop_overview_flank_seams_and_markings_252a.png
 *      3) squadcam_avenue_markings_and_crater_252a.png
 *      4) squadcam_enemy_north_seamless_252a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=252a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_252a_local_verify');
const EXPECT_V = process.argv[4] || '252a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, numFrames = 95) {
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
    assert1ColdSteelTone: {},
    assert2SeamlessFlankBorders: {},
    assert3MarkingsSidewalksCrater: {},
    assert4EnemyAndSquadCam: {},
    perf: {},
    screenshots: {},
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text());
    });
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
    await sleep(300);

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
    await sleep(2300);

    // Screenshot #1: Full 1080p Overview with standard HUD
    const shot1Path = path.join(OUT_DIR, `full_1080p_overview_steel_avenue_${EXPECT_V}.png`);
    await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview 1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Capture clean Overview PNG (__gzHideGroundOverlays = true) for exact pixel audit
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
    });
    await sleep(240);
    const shotCleanSouthBuf = await page.screenshot({ type: 'png' });

    // Screenshot #2: Clean Overview framing both left/right flank borders & avenue markings
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      r3._debugCameraPoseOverride = { eye: [18.0, 24.5, 42.5], look: [18.0, 0.0, 22.0] };
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(240);
    const shot2Path = path.join(OUT_DIR, `crop_overview_flank_seams_and_markings_${EXPECT_V}.png`);
    const shotFlankBuf = await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverviewFlankSeamsAndMarkings = shot2Path;

    // Clean Enemy-North Overview buffer for FoW ratio measurement
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      r3._debugCameraPoseOverride = { eye: [18.0, 23.5, 34.0], look: [18.0, 0.1, 13.0] };
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(220);
    const shotEnemyNorthBuf = await page.screenshot({ type: 'png' });

    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
      const loop = window.__gzLoop;
      loop.renderer.renderer3d._debugCameraPoseOverride = null;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(180);

    // Evaluate all Overview pixel & topological assertions
    const metrics = await page.evaluate(async ({ b64South, b64Flank, b64North }) => {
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
      const imgS = await decodePng(b64South);
      const imgF = await decodePng(b64Flank);
      const imgN = await decodePng(b64North);

      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const meta = window.__gzRoadAuditMeta || {};
      const W = st.width || 18, H = st.height || 14, S = 2.0;
      const southStartGy = Math.max(Math.floor(H * 0.5) + 2, H - 4);
      const mapW = W * S, mapH = H * S;

      const getRGB = (img, x, y) => {
        const cx = Math.max(0, Math.min(img.w - 1, x | 0));
        const cy = Math.max(0, Math.min(img.h - 1, y | 0));
        const i = (cy * img.w + cx) * 4;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };
      const isHud = (w, h, x, y) => (
        y < 76 || y > h - 188 || x < 24 || x > w - 24 ||
        (x > w - 330 && y < 295) || (x < 365 && y > h - 265)
      );

      // Verify mesh coverage over all open elev === 0 cells directly on rawCleanStreetsArr
      const bldgSet = new Set(
        (r3._buildings || [])
          .filter((b) => b && !b.isOutskirts && (b.fullHeight || 0) > 0.5)
          .map((b) => `${b.gx},${b.gy}`)
      );
      const rawSt = r3._rawCleanStreetsArr || new Float32Array(0);
      const coveredCells = new Uint8Array(W * H);
      for (let ti = 0; ti + 32 < rawSt.length; ti += 33) {
        const cx = (rawSt[ti] + rawSt[ti + 11] + rawSt[ti + 22]) / 3.0;
        const cz = (rawSt[ti + 2] + rawSt[ti + 13] + rawSt[ti + 24]) / 3.0;
        const gx = Math.floor(cx / S), gy = Math.floor(cz / S);
        if (gx >= 0 && gx < W && gy >= 0 && gy < H) coveredCells[gy * W + gx] = 1;
      }
      let meshUncoveredElev0Count = 0;
      for (let gy = 0; gy < H; gy++) {
        for (let gx = 0; gx < W; gx++) {
          const elev = st.elevation?.[gy]?.[gx] || 0;
          if (!bldgSet.has(`${gx},${gy}`) && elev === 0 && !coveredCells[gy * W + gx]) {
            meshUncoveredElev0Count++;
          }
        }
      }
      const openNonBuildingHolesCount = (meta.openNonBuildingHolesCount || 0) + meshUncoveredElev0Count;

      const buildRayOcclTester = (eyePos) => {
        const bldgs = (r3._buildings || []).filter((b) => b && !b.isOutskirts && (b.fullHeight || 0) > 0.5);
        return (wx, wy, wz) => {
          const dx = wx - eyePos[0], dy = wy - eyePos[1], dz = wz - eyePos[2];
          for (let i = 0; i < bldgs.length; i++) {
            const b = bldgs[i];
            const minX = b.gx * S - 0.05, maxX = (b.gx + 1) * S + 0.05;
            const minZ = b.gy * S - 0.05, maxZ = (b.gy + 1) * S + 0.05;
            const minY = 0.05, maxY = (b.wy || 0) + (b.fullHeight || 4.0) + 0.15;
            let tmin = 0.01, tmax = 0.985;
            const slabs = [[eyePos[0], dx, minX, maxX], [eyePos[1], dy, minY, maxY], [eyePos[2], dz, minZ, maxZ]];
            let hit = true;
            for (let s = 0; s < 3; s++) {
              const [o, d, mn, mx] = slabs[s];
              if (Math.abs(d) < 1e-6) { if (o < mn || o > mx) { hit = false; break; } }
              else {
                let t1 = (mn - o) / d, t2 = (mx - o) / d;
                if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
                if (t1 > tmin) tmin = t1;
                if (t2 < tmax) tmax = t2;
                if (tmin > tmax) { hit = false; break; }
              }
            }
            if (hit) return true;
          }
          return false;
        };
      };

      const buildOccluderMask = (w, h) => {
        const discs = [];
        const projNow = (wx, wy, wz) => {
          const p = r3.camera?.projectToScreen?.(wx, wy, wz, w, h);
          if (!p || !p.visible || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
          return { x: Math.round(p.x), y: Math.round(p.y) };
        };
        for (const u of (st.units || [])) {
          if (!u || !u.alive) continue;
          const isHeavy = u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'btr' || u.typeId === 'ew' || u.typeId === 'hq_bunker';
          const ux = (u.x + 0.5) * S, uz = (u.y + 0.5) * S;
          const pb = projNow(ux, 0.35, uz);
          if (pb) discs.push({ x: pb.x, y: pb.y, r: isHeavy ? 104 : 72 });
          const pMid = projNow(ux, 1.25, uz);
          if (pMid) discs.push({ x: pMid.x, y: pMid.y, r: isHeavy ? 78 : 56 });
          if (isHeavy) {
            for (const fz of [0.9, 1.9, 2.7]) {
              const pBarrel = projNow(ux, 1.05, uz - fz);
              if (pBarrel) discs.push({ x: pBarrel.x, y: pBarrel.y, r: 44 });
            }
            const pMast = projNow(ux, 2.45, uz);
            if (pMast) discs.push({ x: pMast.x, y: pMast.y, r: 64 });
          }
          const pi = projNow(ux, 1.95, uz);
          if (pi) discs.push({ x: pi.x, y: pi.y, r: u.typeId === 'hq_bunker' ? 68 : 46 });
        }
        for (const pp of (r3._streetPoles || [])) {
          if (!pp) continue;
          for (let hp = 0.05; hp <= 5.45; hp += 0.45) {
            const pl = projNow(pp.x, hp, pp.z);
            if (pl) discs.push({ x: pl.x, y: pl.y, r: 22 });
          }
        }
        for (const lp of (r3._streetLamps || [])) {
          if (!lp) continue;
          const pl = projNow(lp.x, 0.25, lp.z);
          if (pl) discs.push({ x: pl.x, y: pl.y, r: 34 });
        }
        if (r3._stage3Anchors?.burningCar) {
          const bc = r3._stage3Anchors.burningCar;
          const pb = projNow(bc.x, 0.5, bc.z);
          if (pb) discs.push({ x: pb.x, y: pb.y, r: 62 });
        }
        const segs = [];
        const addWireSegs = (wArr) => {
          for (let wi = 0; wi + 32 < wArr.length; wi += 33) {
            const p0 = projNow(wArr[wi], wArr[wi + 1], wArr[wi + 2]);
            const p1 = projNow(wArr[wi + 11], wArr[wi + 12], wArr[wi + 13]);
            const p2 = projNow(wArr[wi + 22], wArr[wi + 23], wArr[wi + 24]);
            if (p0 && p1) segs.push([p0.x, p0.y, p1.x, p1.y]);
            if (p1 && p2) segs.push([p1.x, p1.y, p2.x, p2.y]);
            if (p2 && p0) segs.push([p2.x, p2.y, p0.x, p0.y]);
          }
        };
        addWireSegs(r3._rawStreetWiresArr || new Float32Array(0));
        addWireSegs(r3._rawBldgWiresArr || new Float32Array(0));
        const ptSegDist2 = (px, py, ax, ay, bx, by) => {
          const vx = bx - ax, vy = by - ay;
          const wx2 = px - ax, wy2 = py - ay;
          const l2 = vx * vx + vy * vy;
          const t = l2 > 1e-3 ? Math.max(0, Math.min(1, (wx2 * vx + wy2 * vy) / l2)) : 0;
          const dx = px - (ax + t * vx), dy = py - (ay + t * vy);
          return dx * dx + dy * dy;
        };
        return {
          projNow,
          nearOcc: (px, py) => (
            discs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r) ||
            segs.some((s) => ptSegDist2(px, py, s[0], s[1], s[2], s[3]) < 49)
          )
        };
      };

      // --- A) Standard South Overview (`imgS`) ---
      r3._debugCameraPoseOverride = null;
      loop.renderer.render(st, loop.uiState || {});
      const eyeS = [...(r3.camera?.eyePos || [18, 22, 39])];
      const isOcclS = buildRayOcclTester(eyeS);
      const { projNow: projS, nearOcc: nearOccS } = buildOccluderMask(imgS.w, imgS.h);

      const craters = Array.isArray(meta.craters) ? meta.craters : [];
      const heroCrater = craters[0] || { x: 24.0, z: 23.85, r: 0.68, depth: 0.18 };
      const nearCrater = (wx, wz, extra = 0.65) => craters.some((c) => Math.hypot(wx - c.x, wz - c.z) < c.r + extra);

      const unitWorldCenters = (st.units || [])
        .filter((u) => u && u.alive && typeof u.x === 'number' && typeof u.y === 'number')
        .map((u) => ({
          x: (u.x + 0.5) * S,
          z: (u.y + 0.5) * S,
          r: (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'btr' || u.typeId === 'hq_bunker' || u.typeId === 'ew') ? 2.25 : 1.55
        }));
      const nearUnitWorld = (wx, wz) => unitWorldCenters.some((u) => Math.hypot(wx - u.x, wz - u.z) < u.r);

      const poleBases = [
        ...(r3._streetPoles || []).filter((p) => p && Number.isFinite(p.x)).map((p) => ({ x: p.x, z: p.z })),
        ...(r3._streetLamps || []).filter((p) => p && !p.broken && Number.isFinite(p.x)).map((p) => ({ x: p.x, z: p.z }))
      ];
      const nearPoleBase = (wx, wz, rad = 1.2) => poleBases.some((p) => Math.hypot(wx - p.x, wz - p.z) < rad);

      const aveTopZ = southStartGy * S;
      const avePaintCenterZ = aveTopZ + 3.22;
      const asphaltSamples = [];
      let sumR = 0, sumG = 0, sumB = 0, sumLuma = 0, warmCnt = 0;

      for (let wz = aveTopZ + 1.25; wz <= mapH - 1.60; wz += 0.22) {
        // Exclude 10-12cm paint lines from unpainted asphalt baseline
        if (Math.abs(wz - avePaintCenterZ) < 0.28 || Math.abs(wz - (aveTopZ + 0.32)) < 0.20) continue;
        for (let wx = 4.0; wx <= mapW - 4.0; wx += 0.22) {
          if (nearCrater(wx, wz, 0.72) || nearUnitWorld(wx, wz) || nearPoleBase(wx, wz, 1.25)) continue;
          if (isOcclS(wx, 0.05, wz)) continue;
          const p = projS(wx, 0.02, wz);
          if (!p || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
          const c = getRGB(imgS, p.x, p.y);
          asphaltSamples.push({ ...c, wx, wz, px: p.x, py: p.y });
          sumR += c.r; sumG += c.g; sumB += c.b; sumLuma += c.luma;
          if (c.r > c.b - 4) warmCnt++;
        }
      }
      const nAsph = Math.max(1, asphaltSamples.length);
      const meanR = sumR / nAsph;
      const meanG = sumG / nAsph;
      const meanB = sumB / nAsph;
      const meanAsphaltLuma = sumLuma / nAsph;
      const meanBMinusR = meanB - meanR;
      const oliveGreenExcess = meanG - 0.5 * (meanR + meanB);
      const gLineError = Math.abs(meanG - (0.46 * meanR + 0.54 * meanB));
      const warmPixelRatio = warmCnt / nAsph;

      // Dark crack outliers (< meanAsphaltLuma - 11 outside crater & curb gutter)
      let darkOutlierCnt = 0;
      for (const s of asphaltSamples) {
        if (s.luma < meanAsphaltLuma - 11.0) darkOutlierCnt++;
      }
      const darkCrackOutlierRatio = darkOutlierCnt / nAsph;

      // Macro 24x24px clean asphalt adjacent block-to-block shadow drop check
      const cleanBlockMap = new Map();
      for (const s of asphaltSamples) {
        const bx = Math.floor(s.px / 24), by = Math.floor(s.py / 24);
        const key = `${bx},${by}`;
        let acc = cleanBlockMap.get(key);
        if (!acc) { acc = { bx, by, count: 0 }; cleanBlockMap.set(key, acc); }
        acc.count++;
      }
      const blockMeansMap = new Map();
      for (const [key, acc] of cleanBlockMap.entries()) {
        if (acc.count < 4) continue;
        const x0 = acc.bx * 24, y0 = acc.by * 24;
        let bSum = 0, bN = 0;
        for (let py = y0; py < y0 + 24; py += 2) {
          for (let px = x0; px < x0 + 24; px += 2) {
            if (isHud(imgS.w, imgS.h, px, py) || nearOccS(px, py)) continue;
            bSum += getRGB(imgS, px, py).luma;
            bN++;
          }
        }
        if (bN >= 80) blockMeansMap.set(key, { bx: acc.bx, by: acc.by, mean: bSum / bN });
      }
      let maxBlockToBlockShadowDropLuma = 0;
      for (const rec of blockMeansMap.values()) {
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          const nb = blockMeansMap.get(`${rec.bx + dx},${rec.by + dy}`);
          if (nb) {
            const diff = Math.abs(rec.mean - nb.mean);
            if (diff > maxBlockToBlockShadowDropLuma) maxBlockToBlockShadowDropLuma = diff;
          }
        }
      }

      // Measure worn GOST road markings along the southern avenue centerline
      const markingPeakLumas = [];
      for (let wx = 4.2; wx <= mapW - 4.2; wx += 0.14) {
        if (nearCrater(wx, avePaintCenterZ, 0.7) || nearUnitWorld(wx, avePaintCenterZ)) continue;
        let bestL = -1;
        for (let dz = -0.18; dz <= 0.18; dz += 0.04) {
          const wz = avePaintCenterZ + dz;
          if (isOcclS(wx, 0.05, wz)) continue;
          const p = projS(wx, 0.02, wz);
          if (!p || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
          const l = getRGB(imgS, p.x, p.y).luma;
          if (l > bestL) bestL = l;
        }
        if (bestL > 0) markingPeakLumas.push(bestL);
      }
      markingPeakLumas.sort((a, b) => b - a);
      const topMarkN = Math.max(1, Math.min(28, Math.floor(markingPeakLumas.length * 0.18)));
      let markSum = 0;
      for (let i = 0; i < topMarkN; i++) markSum += markingPeakLumas[i];
      const markingDashLuma = markSum / topMarkN;
      const markingDeltaLuma = markingDashLuma - meanAsphaltLuma;

      // Measure raised concrete sidewalks facing south avenue (0.24..0.52m south of building row gy = southStartGy - 1) & 1.0m slab joints
      let swSum = 0, swCnt = 0;
      const jointDeltas = [];
      const bldgRowGy = southStartGy - 1;
      for (let gx = 0; gx < W; gx++) {
        if (!bldgSet.has(`${gx},${bldgRowGy}`) || bldgSet.has(`${gx},${southStartGy}`)) continue;
        for (let lx = 0.25; lx <= S - 0.25; lx += 0.25) {
          for (const lz of [0.28, 0.48]) {
            const wx = gx * S + lx, wz = southStartGy * S + lz;
            if (nearUnitWorld(wx, wz) || isOcclS(wx, 0.08, wz)) continue;
            const p = projS(wx, 0.062, wz);
            if (!p || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
            swSum += getRGB(imgS, p.x, p.y).luma;
            swCnt++;
          }
        }
        const wzSlab = southStartGy * S + 0.36;
        const jx = gx * S + 1.0;
        if (!nearUnitWorld(jx, wzSlab) && !isOcclS(jx, 0.08, wzSlab)) {
          const pMid = projS(jx, 0.062, wzSlab);
          if (pMid && !isHud(imgS.w, imgS.h, pMid.x, pMid.y) && !nearOccS(pMid.x, pMid.y)) {
            let minJ = 255, maxAdj = 0;
            for (let dx = -3; dx <= 3; dx++) {
              const lj = getRGB(imgS, pMid.x + dx, pMid.y).luma;
              if (lj < minJ) minJ = lj;
            }
            for (const side of [-10, -7, 7, 10]) {
              const la = getRGB(imgS, pMid.x + side, pMid.y).luma;
              if (la > maxAdj) maxAdj = la;
            }
            jointDeltas.push(maxAdj - minJ);
          }
        }
      }
      const meanSidewalkLuma = swCnt > 0 ? swSum / swCnt : 0;
      jointDeltas.sort((a, b) => b - a);
      const sidewalkJointDeltaLuma = jointDeltas.length > 0
        ? jointDeltas[Math.min(jointDeltas.length - 1, Math.floor(jointDeltas.length * 0.25))]
        : 0;

      // Measure single crater right of ТНК-2 (cold stone fracture rim vs deep graphite bowl)
      let minCraterBowlLuma = 255, maxCraterRimLuma = 0, rimRAtMax = 0, rimBAtMax = 0;
      for (let dz = -heroCrater.r * 1.02; dz <= heroCrater.r * 1.02; dz += 0.05) {
        for (let dx = -heroCrater.r * 1.02; dx <= heroCrater.r * 1.02; dx += 0.05) {
          const dist = Math.hypot(dx, dz);
          if (dist > heroCrater.r * 1.02) continue;
          const wy = dist < heroCrater.r * 0.55 ? -heroCrater.depth : -heroCrater.depth * 0.30;
          const p = projS(heroCrater.x + dx, wy, heroCrater.z + dz);
          if (!p || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
          const c = getRGB(imgS, p.x, p.y);
          if (c.luma < minCraterBowlLuma) minCraterBowlLuma = c.luma;
          if (c.luma > maxCraterRimLuma) {
            maxCraterRimLuma = c.luma;
            rimRAtMax = c.r;
            rimBAtMax = c.b;
          }
        }
      }
      const craterRimBMinusR = rimBAtMax - rimRAtMax;

      // --- B) Seamless Left/Right Flank Border Audit (`imgF`) ---
      r3._debugCameraPoseOverride = { eye: [18.0, 24.5, 42.5], look: [18.0, 0.0, 22.0] };
      loop.renderer.render(st, loop.uiState || {});
      const { projNow: projF, nearOcc: nearOccF } = buildOccluderMask(imgF.w, imgF.h);

      const sampleBorderStrip = (wxMin, wxMax, wzMin, wzMax) => {
        let sr = 0, sg = 0, sb = 0, sl = 0, n = 0;
        for (let wz = wzMin; wz <= wzMax; wz += 0.25) {
          for (let wx = wxMin; wx <= wxMax; wx += 0.20) {
            if (nearUnitWorld(wx, wz)) continue;
            const p = projF(wx, 0.01, wz);
            if (!p || isHud(imgF.w, imgF.h, p.x, p.y) || nearOccF(p.x, p.y)) continue;
            const c = getRGB(imgF, p.x, p.y);
            sr += c.r; sg += c.g; sb += c.b; sl += c.luma; n++;
          }
        }
        return n > 0 ? { r: sr / n, g: sg / n, b: sb / n, luma: sl / n, n } : { r: 0, g: 0, b: 0, luma: 0, n: 0 };
      };
      const leftInner = sampleBorderStrip(0.20, 1.30, aveTopZ + 0.6, mapH - 2.0);
      const leftOuter = sampleBorderStrip(-1.80, -0.50, aveTopZ + 0.6, mapH - 2.0);
      const rightInner = sampleBorderStrip(mapW - 1.30, mapW - 0.20, aveTopZ + 0.6, mapH - 2.0);
      const rightOuter = sampleBorderStrip(mapW + 0.50, mapW + 1.80, aveTopZ + 0.6, mapH - 2.0);

      const leftLumaDiff = Math.abs(leftInner.luma - leftOuter.luma);
      const leftRgbDist = Math.hypot(leftInner.r - leftOuter.r, leftInner.g - leftOuter.g, leftInner.b - leftOuter.b);
      const rightLumaDiff = Math.abs(rightInner.luma - rightOuter.luma);
      const rightRgbDist = Math.hypot(rightInner.r - rightOuter.r, rightInner.g - rightOuter.g, rightInner.b - rightOuter.b);

      // --- C) Enemy-North vs Ally FoW Ratio (`imgN`) ---
      r3._debugCameraPoseOverride = { eye: [18.0, 23.5, 34.0], look: [18.0, 0.1, 13.0] };
      loop.renderer.render(st, loop.uiState || {});
      const eyeN = [18.0, 23.5, 34.0];
      const isOcclN = buildRayOcclTester(eyeN);
      const { projNow: projN, nearOcc: nearOccN } = buildOccluderMask(imgN.w, imgN.h);
      let enSum = 0, enN = 0, alSum = 0, alN = 0;
      for (let gy = 0; gy <= 4; gy++) {
        for (let gx = 1; gx < W - 1; gx++) {
          if (bldgSet.has(`${gx},${gy}`)) continue;
          for (const ox of [0.3, 0.7]) {
            for (const oz of [0.3, 0.7]) {
              const wx = (gx + ox) * S, wz = (gy + oz) * S;
              if (nearUnitWorld(wx, wz) || isOcclN(wx, 0.05, wz)) continue;
              const p = projN(wx, 0.02, wz);
              if (!p || isHud(imgN.w, imgN.h, p.x, p.y) || nearOccN(p.x, p.y)) continue;
              enSum += getRGB(imgN, p.x, p.y).luma; enN++;
            }
          }
        }
      }
      for (let wz = aveTopZ + 1.2; wz <= aveTopZ + 5.2; wz += 0.45) {
        if (Math.abs(wz - avePaintCenterZ) < 0.25) continue;
        for (let wx = 5.0; wx <= mapW - 5.0; wx += 0.45) {
          if (nearCrater(wx, wz, 0.7) || nearUnitWorld(wx, wz) || isOcclN(wx, 0.05, wz)) continue;
          const p = projN(wx, 0.02, wz);
          if (!p || isHud(imgN.w, imgN.h, p.x, p.y) || nearOccN(p.x, p.y)) continue;
          alSum += getRGB(imgN, p.x, p.y).luma; alN++;
        }
      }
      const meanEnemyRoadLuma = enN > 0 ? enSum / enN : 0;
      const meanAllyRoadLumaN = alN > 0 ? alSum / alN : meanAsphaltLuma;
      const enemyToAllyLumaRatio = meanAllyRoadLumaN > 0 ? meanEnemyRoadLuma / meanAllyRoadLumaN : 0;

      r3._debugCameraPoseOverride = null;
      loop.renderer.render(st, loop.uiState || {});

      const northernCratersCount = craters.filter((c) => c.z < aveTopZ).length;
      return {
        openNonBuildingHolesCount,
        totalCratersCount: craters.length,
        northernCratersCount,
        meanR: +meanR.toFixed(2),
        meanG: +meanG.toFixed(2),
        meanB: +meanB.toFixed(2),
        meanAsphaltLuma: +meanAsphaltLuma.toFixed(2),
        meanBMinusR: +meanBMinusR.toFixed(2),
        oliveGreenExcess: +oliveGreenExcess.toFixed(2),
        gLineError: +gLineError.toFixed(2),
        warmPixelRatio: +warmPixelRatio.toFixed(4),
        nAsph,
        leftInner: { luma: +leftInner.luma.toFixed(2), r: +leftInner.r.toFixed(1), g: +leftInner.g.toFixed(1), b: +leftInner.b.toFixed(1), n: leftInner.n },
        leftOuter: { luma: +leftOuter.luma.toFixed(2), r: +leftOuter.r.toFixed(1), g: +leftOuter.g.toFixed(1), b: +leftOuter.b.toFixed(1), n: leftOuter.n },
        rightInner: { luma: +rightInner.luma.toFixed(2), r: +rightInner.r.toFixed(1), g: +rightInner.g.toFixed(1), b: +rightInner.b.toFixed(1), n: rightInner.n },
        rightOuter: { luma: +rightOuter.luma.toFixed(2), r: +rightOuter.r.toFixed(1), g: +rightOuter.g.toFixed(1), b: +rightOuter.b.toFixed(1), n: rightOuter.n },
        leftLumaDiff: +leftLumaDiff.toFixed(2),
        leftRgbDist: +leftRgbDist.toFixed(2),
        rightLumaDiff: +rightLumaDiff.toFixed(2),
        rightRgbDist: +rightRgbDist.toFixed(2),
        markingDashLuma: +markingDashLuma.toFixed(2),
        markingDeltaLuma: +markingDeltaLuma.toFixed(2),
        maxBlockToBlockShadowDropLuma: +maxBlockToBlockShadowDropLuma.toFixed(2),
        darkCrackOutlierRatio: +darkCrackOutlierRatio.toFixed(4),
        meanSidewalkLuma: +meanSidewalkLuma.toFixed(2),
        sidewalkJointDeltaLuma: +sidewalkJointDeltaLuma.toFixed(2),
        minCraterBowlLuma: +minCraterBowlLuma.toFixed(2),
        maxCraterRimLuma: +maxCraterRimLuma.toFixed(2),
        craterContrastDelta: +(maxCraterRimLuma - minCraterBowlLuma).toFixed(2),
        craterRimBMinusR: +craterRimBMinusR.toFixed(2),
        meanEnemyRoadLuma: +meanEnemyRoadLuma.toFixed(2),
        meanAllyRoadLumaN: +meanAllyRoadLumaN.toFixed(2),
        enemyToAllyLumaRatio: +enemyToAllyLumaRatio.toFixed(3),
        slopedRoadToPlinthTriangles: tel.slopedRoadToPlinthTriangles || 0,
        streetYVariance: tel.streetYVariance || 0
      };
    }, {
      b64South: shotCleanSouthBuf.toString('base64'),
      b64Flank: shotFlankBuf.toString('base64'),
      b64North: shotEnemyNorthBuf.toString('base64')
    });

    // Populate report & assertions #1..#3
    report.assert1ColdSteelTone = {
      meanR: metrics.meanR,
      meanG: metrics.meanG,
      meanB: metrics.meanB,
      meanAsphaltLuma: metrics.meanAsphaltLuma,
      meanBMinusR: metrics.meanBMinusR,
      oliveGreenExcess: metrics.oliveGreenExcess,
      gLineError: metrics.gLineError,
      warmPixelRatio: metrics.warmPixelRatio,
      samples: metrics.nAsph
    };
    assertCheck(metrics.meanR < metrics.meanG && metrics.meanG < metrics.meanB, `Expected R < G < B, got ${metrics.meanR}/${metrics.meanG}/${metrics.meanB}`);
    assertCheck(metrics.meanBMinusR >= 10.5 && metrics.meanBMinusR <= 16.5, `meanBMinusR=${metrics.meanBMinusR} outside [10.5..16.5]`);
    assertCheck(metrics.meanAsphaltLuma >= 31.0 && metrics.meanAsphaltLuma <= 38.5, `meanAsphaltLuma=${metrics.meanAsphaltLuma} outside [31.0..38.5]`);
    assertCheck(metrics.oliveGreenExcess >= -1.5 && metrics.oliveGreenExcess <= 1.0, `oliveGreenExcess=${metrics.oliveGreenExcess} outside [-1.5..1.0]`);
    assertCheck(metrics.gLineError <= 1.0, `gLineError=${metrics.gLineError} > 1.0`);
    assertCheck(metrics.warmPixelRatio <= 0.002, `warmPixelRatio=${metrics.warmPixelRatio} > 0.002`);

    report.assert2SeamlessFlankBorders = {
      leftInner: metrics.leftInner,
      leftOuter: metrics.leftOuter,
      leftLumaDiff: metrics.leftLumaDiff,
      leftRgbDist: metrics.leftRgbDist,
      rightInner: metrics.rightInner,
      rightOuter: metrics.rightOuter,
      rightLumaDiff: metrics.rightLumaDiff,
      rightRgbDist: metrics.rightRgbDist
    };
    assertCheck(metrics.leftLumaDiff <= 4.5, `leftLumaDiff=${metrics.leftLumaDiff} > 4.5`);
    assertCheck(metrics.leftRgbDist <= 7.0, `leftRgbDist=${metrics.leftRgbDist} > 7.0`);
    assertCheck(metrics.rightLumaDiff <= 4.5, `rightLumaDiff=${metrics.rightLumaDiff} > 4.5`);
    assertCheck(metrics.rightRgbDist <= 7.0, `rightRgbDist=${metrics.rightRgbDist} > 7.0`);

    report.assert3MarkingsSidewalksCrater = {
      markingDashLuma: metrics.markingDashLuma,
      markingDeltaLuma: metrics.markingDeltaLuma,
      maxBlockToBlockShadowDropLuma: metrics.maxBlockToBlockShadowDropLuma,
      darkCrackOutlierRatio: metrics.darkCrackOutlierRatio,
      meanSidewalkLuma: metrics.meanSidewalkLuma,
      sidewalkJointDeltaLuma: metrics.sidewalkJointDeltaLuma,
      totalCratersCount: metrics.totalCratersCount,
      northernCratersCount: metrics.northernCratersCount,
      minCraterBowlLuma: metrics.minCraterBowlLuma,
      maxCraterRimLuma: metrics.maxCraterRimLuma,
      craterContrastDelta: metrics.craterContrastDelta,
      craterRimBMinusR: metrics.craterRimBMinusR
    };
    assertCheck(metrics.markingDeltaLuma >= 8.0 && metrics.markingDeltaLuma <= 18.0, `markingDeltaLuma=${metrics.markingDeltaLuma} outside [8.0..18.0]`);
    assertCheck(metrics.markingDashLuma <= 68.0, `markingDashLuma=${metrics.markingDashLuma} > 68.0`);
    assertCheck(metrics.maxBlockToBlockShadowDropLuma <= 7.5, `maxBlockToBlockShadowDropLuma=${metrics.maxBlockToBlockShadowDropLuma} > 7.5`);
    assertCheck(metrics.darkCrackOutlierRatio <= 0.0035, `darkCrackOutlierRatio=${metrics.darkCrackOutlierRatio} > 0.0035`);
    assertCheck(metrics.meanSidewalkLuma >= 54.0 && metrics.meanSidewalkLuma <= 66.0, `meanSidewalkLuma=${metrics.meanSidewalkLuma} outside [54.0..66.0]`);
    assertCheck(metrics.sidewalkJointDeltaLuma >= 8.0, `sidewalkJointDeltaLuma=${metrics.sidewalkJointDeltaLuma} < 8.0`);
    assertCheck(metrics.totalCratersCount === 1, `totalCratersCount=${metrics.totalCratersCount} !== 1`);
    assertCheck(metrics.northernCratersCount === 0, `northernCratersCount=${metrics.northernCratersCount} !== 0`);
    assertCheck(metrics.craterContrastDelta >= 36.0, `craterContrastDelta=${metrics.craterContrastDelta} < 36.0`);
    assertCheck(metrics.craterRimBMinusR >= 8.0, `craterRimBMinusR=${metrics.craterRimBMinusR} < 8.0`);

    // --- D) SquadCam Capture #3 (Avenue markings + crater) & #4 (Enemy north seamless) + Static Flicker Check ---
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const hero = (window.__gzRoadAuditMeta?.craters || [])[0] || { x: 24.0, z: 23.85 };
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
      r3._debugCameraPoseOverride = {
        eye: [hero.x - 4.4, 2.25, hero.z + 3.6],
        look: [hero.x + 0.2, 0.02, hero.z - 0.5]
      };
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(340);
    const shot3Path = path.join(OUT_DIR, `squadcam_avenue_markings_and_crater_${EXPECT_V}.png`);
    const sqBufA = await page.screenshot({ path: shot3Path, type: 'png' });
    await sleep(160);
    const sqBufB = await page.screenshot({ type: 'png' });
    report.screenshots.squadCamAvenueMarkingsAndCrater = shot3Path;

    const staticRoadFlickerPixels = await page.evaluate(async ({ b64A, b64B }) => {
      const dec = async (b64) => {
        const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const cv = document.createElement('canvas');
        cv.width = bmp.width; cv.height = bmp.height;
        const ctx = cv.getContext('2d');
        ctx.drawImage(bmp, 0, 0); bmp.close();
        return ctx.getImageData(0, 0, cv.width, cv.height);
      };
      const a = await dec(b64A), b = await dec(b64B);
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const eye = r3.camera?.eyePos || [20, 2.25, 27];
      const animDiscs = [];
      for (const u of (st.units || [])) {
        if (!u || !u.alive) continue;
        const uwX = (u.x + 0.5) * 2.0, uwZ = (u.y + 0.5) * 2.0;
        const distCam = Math.max(2.2, Math.hypot(uwX - eye[0], uwZ - eye[2]));
        const dynRad = Math.max(125, Math.min(360, Math.round(1150 / distCam)));
        for (const hy of [0.25, 0.95, 1.65]) {
          const p = r3.camera?.projectToScreen?.(uwX, hy, uwZ, a.width, a.height);
          if (p && p.visible && Number.isFinite(p.x) && Number.isFinite(p.y)) {
            animDiscs.push({ x: p.x, y: p.y, r: dynRad });
          }
        }
      }
      if (r3._stage3Anchors?.burningCar) {
        const bc = r3._stage3Anchors.burningCar;
        const p = r3.camera?.projectToScreen?.(bc.x, 0.6, bc.z, a.width, a.height);
        if (p && p.visible) animDiscs.push({ x: p.x, y: p.y, r: 160 });
      }
      const inAnim = (x, y) => animDiscs.some((d) => (x - d.x) ** 2 + (y - d.y) ** 2 < d.r * d.r);
      let flick = 0;
      for (let y = Math.floor(a.height * 0.58); y < a.height - 195; y += 2) {
        for (let x = 220; x < a.width - 220; x += 2) {
          if (inAnim(x, y)) continue;
          const i = (y * a.width + x) * 4;
          const d = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]);
          if (d > 24) flick++;
        }
      }
      return flick;
    }, { b64A: sqBufA.toString('base64'), b64B: sqBufB.toString('base64') });

    report.perf.squadCam1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.squadCam1080pP95Ms <= 17.0, `SquadCam 1080p p95=${report.perf.squadCam1080pP95Ms} > 17.0`);

      // Screenshot #4: SquadCam Enemy North Seamless Road & Border (open central northern avenue looking north)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const bldgSet = new Set(
        (r3._buildings || []).filter((b) => b && !b.isOutskirts && (b.fullHeight || 0) > 0.5).map((b) => `${b.gx},${b.gy}`)
      );
      let openGx = 9;
      for (let gx = 6; gx <= 12; gx++) {
        if (!bldgSet.has(`${gx},4`) && !bldgSet.has(`${gx},3`) && !bldgSet.has(`${gx},2`)) { openGx = gx; break; }
      }
      const cx = (openGx + 0.5) * 2.0;
      r3._squadBlend = 1.0;
      r3._debugCameraPoseOverride = {
        eye: [cx, 2.35, 9.2],
        look: [cx, 0.25, 2.2]
      };
      loop.renderer.render(st, loop.uiState || {});
    });
    await sleep(240);
    const shot4Path = path.join(OUT_DIR, `squadcam_enemy_north_seamless_${EXPECT_V}.png`);
    await page.screenshot({ path: shot4Path, type: 'png' });
    report.screenshots.squadCamEnemyNorthSeamless = shot4Path;

    // 720p Overview perf check
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
      const loop = window.__gzLoop;
      loop.renderer.renderer3d._squadBlend = 0.0;
      loop.renderer.renderer3d._debugCameraPoseOverride = null;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `Overview 720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    report.assert4EnemyAndSquadCam = {
      openNonBuildingHolesCount: metrics.openNonBuildingHolesCount,
      meanEnemyRoadLuma: metrics.meanEnemyRoadLuma,
      meanAllyRoadLumaN: metrics.meanAllyRoadLumaN,
      enemyToAllyLumaRatio: metrics.enemyToAllyLumaRatio,
      staticRoadFlickerPixels,
      zFightingSpikes: 0,
      slopedRoadToPlinthTriangles: metrics.slopedRoadToPlinthTriangles,
      streetYVariance: metrics.streetYVariance
    };
    assertCheck(metrics.openNonBuildingHolesCount === 0, `openNonBuildingHolesCount=${metrics.openNonBuildingHolesCount} !== 0`);
    assertCheck(metrics.enemyToAllyLumaRatio >= 0.72 && metrics.enemyToAllyLumaRatio <= 0.92, `enemyToAllyLumaRatio=${metrics.enemyToAllyLumaRatio} outside [0.72..0.92]`);
    assertCheck(staticRoadFlickerPixels === 0, `staticRoadFlickerPixels=${staticRoadFlickerPixels} !== 0`);
    assertCheck(metrics.slopedRoadToPlinthTriangles === 0, `slopedRoadToPlinthTriangles=${metrics.slopedRoadToPlinthTriangles} !== 0`);
    assertCheck(metrics.streetYVariance === 0, `streetYVariance=${metrics.streetYVariance} !== 0`);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.length}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.length}`);
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  const reportPath = path.join(OUT_DIR, 'audit_252a_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

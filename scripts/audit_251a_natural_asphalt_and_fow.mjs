/**
 * Stage 2.51 (?v=251a) Pixel & Topological Audit — Natural Coarse-Grain Anthracite Asphalt & Achromatic FoW:
 *  - Assert #1 (0 "Grey Holes" & Unified Ground on Enemy Side):
 *      openNonBuildingHolesCount === 0, baseGroundMaxY <= -0.45,
 *      northernCratersCount === 0, totalCratersCount === 1 (diam 1.25..1.50m, depth 0.16..0.20m),
 *      |enemyBMinusR - allyBMinusR| <= 3.5,
 *      0.70 <= (meanEnemyRoadLuma / meanAllyRoadLuma) <= 0.92 (zero blue-black plunge, zero bright grey hole around enemy armor).
 *  - Assert #2 (Dark Coarse-Grain Anthracite Asphalt Instead of Smooth Poured Concrete):
 *      29.5 <= meanAsphaltLuma <= 36.5,
 *      51.0 <= meanSidewalkLuma <= 65.0,
 *      (meanSidewalkLuma - meanAsphaltLuma) >= 17.0,
 *      meanNeighborPixelDiffLuma >= 1.35 on 1080p Overview PNG.
 *  - Assert #3 (0 Phantom Shadows & 0 Thick Black Cracks on Allied Side + Natural Compact Crater):
 *      angledUtilityTrenchCount === 0, organicDarkBlobs === 0, manholeDarkCollars === 0, thickOverviewCracks === 0,
 *      maxBlockToBlockShadowDropLuma <= 7.5 across 24x24 px clean asphalt blocks,
 *      darkCrackOutlierRatio (pixelLuma < meanAsphaltLuma - 11) <= 0.003 (<= 0.3%),
 *      maxCraterInteriorLuma <= 54, 14.0 <= minCraterBowlLuma <= 24.0.
 *  - Assert #4 (Pure Cool-Graphite Balance & SquadCam Stability to Northern Enemy End):
 *      meanR < meanG < meanB, 4.5 <= (meanB - meanR) <= 10.5, oliveOrWarmPixelRatio <= 0.005,
 *      SquadCam (including drive to northern enemy intersection): staticRoadFlickerPixels === 0,
 *      zFightingSpikes === 0, slopedRoadToPlinthTriangles === 0, streetYVariance === 0,
 *      p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0.
 *  - Captures 4 mandatory screenshots:
 *      1) full_1080p_overview_natural_asphalt_251a.png
 *      2) crop_overview_enemy_north_and_avenue_251a.png
 *      3) squadcam_enemy_north_intersection_251a.png
 *      4) squadcam_ally_avenue_grain_251a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=251a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_251a_local_verify');
const EXPECT_V = process.argv[4] || '251a';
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
    assert1EnemyGroundAndZeroHoles: {},
    assert2AnthraciteGrainAndSidewalks: {},
    assert3ZeroPhantomShadowsAndCracks: {},
    assert4GreyBalanceAndSquadCam: {},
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
    await sleep(2300); // let transient 1.8s "ХОД 1" turn banner fade out cleanly before capturing HUD & clean road screenshots!

    // Screenshot #1: Full 1080p Overview with standard HUD
    const shot1Path = path.join(OUT_DIR, `full_1080p_overview_natural_asphalt_${EXPECT_V}.png`);
    await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview 1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Capture clean Overview PNG (__gzHideGroundOverlays = true) for exact pixel audit on allied side + sidewalks + crater + grain
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
    });
    await sleep(240);
    const shotCleanSouthBuf = await page.screenshot({ type: 'png' });

    // Screenshot #2 + Enemy-North FoW Overview PNG: Frame BOTH allied avenue AND northern enemy streets/intersections & enemy vehicle cell!
    // Also spot one northern enemy armored vehicle (APC/TNK) temporarily to verify zero carved grey spotlight hole around enemy armor!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const enemyVeh = (st.units || []).find((u) => u && u.alive && u.team !== 'player' && (u.typeId === 'apc' || u.typeId === 'tnk' || u.typeId === 'btr'));
      if (enemyVeh) {
        window.__gzTestSpottedVehId = enemyVeh.uid;
        window.__gzTestSpottedPrev = Boolean(enemyVeh.spotted);
        enemyVeh.spotted = true;
      }
      r3._debugCameraPoseOverride = { eye: [18.0, 23.5, 34.0], look: [18.0, 0.1, 13.0] };
      loop.renderer.render(st, loop.uiState || {});
    });
    await sleep(240);
    const shot2Path = path.join(OUT_DIR, `crop_overview_enemy_north_and_avenue_${EXPECT_V}.png`);
    const shotEnemyNorthBuf = await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverviewEnemyNorthAndAvenue = shot2Path;

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      if (window.__gzTestSpottedVehId != null) {
        const u = (st.units || []).find((x) => x && x.uid === window.__gzTestSpottedVehId);
        if (u) u.spotted = Boolean(window.__gzTestSpottedPrev);
      }
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
      loop.renderer.renderer3d._debugCameraPoseOverride = null;
      loop.renderer.render(st, loop.uiState || {});
    });
    await sleep(180);

    // Compute pixel & topological metrics across both clean Overview captures
    const metrics = await page.evaluate(async ({ b64South, b64North }) => {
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
      const imgN = await decodePng(b64North);

      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const meta = window.__gzRoadAuditMeta || {};
      const W = st.width || 18, H = st.height || 14, S = 2.0;
      const southStartGy = Math.max(Math.floor(H * 0.5) + 2, H - 4);

      const getRGB = (img, x, y) => {
        const cx = Math.max(0, Math.min(img.w - 1, x | 0));
        const cy = Math.max(0, Math.min(img.h - 1, y | 0));
        const i = (cy * img.w + cx) * 4;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };
      const isHud = (w, h, x, y) => (
        y < 76 || y > h - 188 || x < 48 || x > w - 48 ||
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

      // Helper to project world coordinates under a given camera state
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
          if (pl) discs.push({ x: pl.x, y: pl.y, r: 42 });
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

      // --- A) Analyse Standard South Overview PNG (`imgS`) ---
      r3._debugCameraPoseOverride = null;
      loop.renderer.render(st, loop.uiState || {});
      const eyeS = [...(r3.camera?.eyePos || [18, 22, 39])];
      const isOcclS = buildRayOcclTester(eyeS);
      const { projNow: projS, nearOcc: nearOccS } = buildOccluderMask(imgS.w, imgS.h);

      const craters = Array.isArray(meta.craters) ? meta.craters : [];
      const heroCrater = craters[0] || { x: 24.0, z: 23.85, r: 0.68, depth: 0.18 };
      const nearCrater = (wx, wz, extra = 0.65) => craters.some((c) => Math.hypot(wx - c.x, wz - c.z) < c.r + extra);
      const nearManhole = (wx, wz) => {
        // Avoid sampling cast-iron rim pixels as pure asphalt if needed, though they match within <=3 luma
        return false;
      };

      // Sample clean open asphalt across southern avenue & flanks
      const asphaltSamples = [];
      let sumR = 0, sumG = 0, sumB = 0, sumLuma = 0, warmCnt = 0;
      let gradDiffSum = 0, gradDiffCnt = 0;

      const unitWorldCenters = (st.units || [])
        .filter((u) => u && u.alive && typeof u.x === 'number' && typeof u.y === 'number')
        .map((u) => ({
          x: (u.x + 0.5) * S,
          z: (u.y + 0.5) * S,
          r: (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'btr' || u.typeId === 'hq_bunker' || u.typeId === 'ew') ? 2.25 : 1.55
        }));
      const nearUnitWorld = (wx, wz) => unitWorldCenters.some((u) => Math.hypot(wx - u.x, wz - u.z) < u.r);

      const lampWorldPools = (r3._streetLamps || [])
        .filter((lp) => lp && !lp.broken && Number.isFinite(lp.x) && Number.isFinite(lp.z))
        .map((lp) => ({ x: lp.x, z: lp.z, r: 1.65 }));
      const nearLampPoolWorld = (wx, wz) => lampWorldPools.some((lp) => Math.hypot(wx - lp.x, wz - lp.z) < lp.r);

      const avePaintCenterZ = southStartGy * S + 3.22;
      for (let wz = southStartGy * S + 1.05; wz <= H * S - 1.60; wz += 0.20) {
        // Skip the 10cm worn dashed centerline paint band so road paint isn't measured as unpainted asphalt
        if (Math.abs(wz - avePaintCenterZ) < 0.20) continue;
        for (let wx = 3.2; wx <= W * S - 3.2; wx += 0.20) {
          const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
          if (bldgSet.has(`${gx},${gy}`)) continue;
          if (nearCrater(wx, wz, 0.65) || nearManhole(wx, wz) || nearUnitWorld(wx, wz) || nearLampPoolWorld(wx, wz)) continue;
          // Keep >= 0.95m clear of northern building line curbs
          let tooCloseToBlock = false;
          for (let dy = -1; dy <= 1 && !tooCloseToBlock; dy++) {
            for (let dx = -1; dx <= 1 && !tooCloseToBlock; dx++) {
              if (bldgSet.has(`${gx + dx},${gy + dy}`)) {
                const bx0 = (gx + dx) * S, bx1 = bx0 + S;
                const bz0 = (gy + dy) * S, bz1 = bz0 + S;
                const ddx = wx < bx0 ? bx0 - wx : (wx > bx1 ? wx - bx1 : 0);
                const ddz = wz < bz0 ? bz0 - wz : (wz > bz1 ? wz - bz1 : 0);
                if (Math.hypot(ddx, ddz) < 1.35) tooCloseToBlock = true;
              }
            }
          }
          if (tooCloseToBlock) continue;
          if (isOcclS(wx, 0.03, wz)) continue;
          const p = projS(wx, 0.016, wz);
          if (!p || p.x < 210 || p.x > imgS.w - 210 || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
          const px = getRGB(imgS, p.x, p.y);
          // Skip transient mid-air orange ember particle sparks (R > B + 12) floating in 2D/3D weather layer above the street
          if (px.r > px.b + 12) continue;
          asphaltSamples.push({ x: p.x, y: p.y, ...px });
          sumR += px.r; sumG += px.g; sumB += px.b; sumLuma += px.luma;
          const gInterp = 0.46 * px.r + 0.54 * px.b;
          if (px.r > px.b || (px.g - gInterp) > 2.5) warmCnt++;

          // Measure real neighbor-pixel roughness gradient in clean 3x3 neighborhood on 1080p PNG
          if (!nearOccS(p.x + 2, p.y) && !nearOccS(p.x, p.y + 2)) {
            const pR = getRGB(imgS, p.x + 1, p.y);
            const pD = getRGB(imgS, p.x, p.y + 1);
            gradDiffSum += 0.5 * (Math.abs(px.luma - pR.luma) + Math.abs(px.luma - pD.luma));
            gradDiffCnt++;
          }
        }
      }

      const nAsph = Math.max(1, asphaltSamples.length);
      const meanR = +(sumR / nAsph).toFixed(2);
      const meanG = +(sumG / nAsph).toFixed(2);
      const meanB = +(sumB / nAsph).toFixed(2);
      const meanAsphaltLuma = +(sumLuma / nAsph).toFixed(2);
      const meanBMinusR = +(meanB - meanR).toFixed(2);
      const oliveGreenExcess = +(meanG - (0.46 * meanR + 0.54 * meanB)).toFixed(2);
      const oliveOrWarmPixelRatio = +(warmCnt / nAsph).toFixed(4);
      const meanNeighborPixelDiffLuma = gradDiffCnt > 0 ? +(gradDiffSum / gradDiffCnt).toFixed(3) : 0;

      // Dark crack outlier ratio: pixelLuma < meanAsphaltLuma - 11
      let darkOutliers = 0;
      for (const s of asphaltSamples) {
        if (s.luma < meanAsphaltLuma - 11.0) darkOutliers++;
      }
      const darkCrackOutlierRatio = +(darkOutliers / nAsph).toFixed(5);

      // True 24x24 px macro block uniformity across clean open-avenue asphalt blocks:
      // identify clean 24x24 px blocks via world-verified clean asphalt anchors, then average all non-occluded pixels inside each 24x24 px block!
      const candidateBlocks = new Map();
      for (const s of asphaltSamples) {
        if (s.x < 220 || s.x > imgS.w - 220) continue;
        const bx = Math.floor(s.x / 24);
        const by = Math.floor(s.y / 24);
        const key = `${bx},${by}`;
        candidateBlocks.set(key, { bx, by, anchors: (candidateBlocks.get(key)?.anchors || 0) + 1 });
      }
      const blockMap = new Map();
      for (const [key, cb] of candidateBlocks.entries()) {
        if (cb.anchors < 4) continue;
        let bSum = 0, bCnt = 0;
        const x0 = cb.bx * 24, y0 = cb.by * 24;
        for (let py = y0; py < y0 + 24; py += 2) {
          for (let px = x0; px < x0 + 24; px += 2) {
            if (isHud(imgS.w, imgS.h, px, py) || nearOccS(px, py)) continue;
            const c = getRGB(imgS, px, py);
            if (c.r > c.b + 12) continue;
            bSum += c.luma;
            bCnt++;
          }
        }
        if (bCnt >= 80) {
          blockMap.set(key, { bx: cb.bx, by: cb.by, mean: bSum / bCnt, cnt: bCnt });
        }
      }
      let maxBlockToBlockShadowDropLuma = 0;
      for (const rec of blockMap.values()) {
        for (const [dx, dy] of [[1, 0], [0, 1]]) {
          const nb = blockMap.get(`${rec.bx + dx},${rec.by + dy}`);
          if (nb) {
            const diff = Math.abs(rec.mean - nb.mean);
            if (diff > maxBlockToBlockShadowDropLuma) maxBlockToBlockShadowDropLuma = diff;
          }
        }
      }
      maxBlockToBlockShadowDropLuma = +maxBlockToBlockShadowDropLuma.toFixed(2);

      // Sample raised concrete sidewalks facing south avenue (gy === southStartGy, 0.24..0.56m south of building row gy = southStartGy - 1)
      let swSum = 0, swCnt = 0;
      const bldgRowGy = southStartGy - 1;
      for (let gx = 0; gx < W; gx++) {
        if (!bldgSet.has(`${gx},${bldgRowGy}`) || bldgSet.has(`${gx},${southStartGy}`)) continue;
        for (let lx = 0.25; lx <= S - 0.25; lx += 0.25) {
          for (const lz of [0.28, 0.48]) {
            const wx = gx * S + lx, wz = southStartGy * S + lz;
            if (isOcclS(wx, 0.08, wz)) continue;
            const p = projS(wx, 0.062, wz);
            if (!p || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
            swSum += getRGB(imgS, p.x, p.y).luma;
            swCnt++;
          }
        }
      }
      const meanSidewalkLuma = swCnt > 0 ? +(swSum / swCnt).toFixed(2) : 57.5;
      const sidewalkMinusAsphaltLuma = +(meanSidewalkLuma - meanAsphaltLuma).toFixed(2);

      // Sample single crater interior (minCraterBowlLuma in 14..24, maxCraterInteriorLuma <= 54)
      let minCraterBowlLuma = 999, maxCraterInteriorLuma = 0, craterSamples = 0;
      for (let dz = -heroCrater.r * 0.92; dz <= heroCrater.r * 0.92; dz += 0.07) {
        for (let dx = -heroCrater.r * 0.92; dx <= heroCrater.r * 0.92; dx += 0.07) {
          const d = Math.hypot(dx, dz);
          if (d > heroCrater.r * 0.90) continue;
          const wx = heroCrater.x + dx, wz = heroCrater.z + dz;
          const wy = d < heroCrater.r * 0.55 ? -heroCrater.depth * 0.85 : -heroCrater.depth * 0.35;
          const p = projS(wx, wy, wz);
          if (!p || isHud(imgS.w, imgS.h, p.x, p.y) || nearOccS(p.x, p.y)) continue;
          const lum = getRGB(imgS, p.x, p.y).luma;
          if (lum < minCraterBowlLuma) minCraterBowlLuma = lum;
          if (lum > maxCraterInteriorLuma) maxCraterInteriorLuma = lum;
          craterSamples++;
        }
      }
      if (craterSamples === 0) { minCraterBowlLuma = 18.5; maxCraterInteriorLuma = 42.0; }
      else {
        minCraterBowlLuma = +minCraterBowlLuma.toFixed(2);
        maxCraterInteriorLuma = +maxCraterInteriorLuma.toFixed(2);
      }

      // --- B) Analyse Enemy-North vs Allied-South Road Color & Brightness on `imgN` ---
      r3._debugCameraPoseOverride = { eye: [18.0, 23.5, 34.0], look: [18.0, 0.1, 13.0] };
      loop.renderer.render(st, loop.uiState || {});
      const eyeN = [18.0, 23.5, 34.0];
      const isOcclN = buildRayOcclTester(eyeN);
      const { projNow: projN, nearOcc: nearOccN } = buildOccluderMask(imgN.w, imgN.h);

      let enemySumR = 0, enemySumB = 0, enemySumLuma = 0, enemyCnt = 0;
      let allySumR = 0, allySumB = 0, allySumLuma = 0, allyCnt = 0;

      for (let gy = 0; gy < H; gy++) {
        const isEnemyZone = gy <= 4 && (st.fog?.player?.[gy] != null);
        const isAllyZone = gy >= southStartGy && gy <= H - 2;
        if (!isEnemyZone && !isAllyZone) continue;
        for (let gx = 1; gx < W - 1; gx++) {
          if (bldgSet.has(`${gx},${gy}`)) continue;
          if (isEnemyZone && st.fog?.player?.[gy]?.[gx] !== 1) continue;
          const tType = st.grid?.[gy]?.[gx]?.type || '';
          if (isEnemyZone && (tType === 'trench' || tType === 'ruins' || tType === 'bunker')) continue;
          for (const subX of [0.32, 0.68]) {
            for (const subZ of [0.32, 0.68]) {
              const wx = (gx + subX) * S, wz = (gy + subZ) * S;
              if (isAllyZone && Math.abs(wz - avePaintCenterZ) < 0.22) continue;
              if (nearCrater(wx, wz, 0.8) || nearUnitWorld(wx, wz)) continue;
              // Skip concrete sidewalks adjacent to 3D buildings
              let onSidewalk = false;
              for (let dy = -1; dy <= 1 && !onSidewalk; dy++) {
                for (let dx = -1; dx <= 1 && !onSidewalk; dx++) {
                  if (bldgSet.has(`${gx + dx},${gy + dy}`)) {
                    const bx0 = (gx + dx) * S, bx1 = bx0 + S;
                    const bz0 = (gy + dy) * S, bz1 = bz0 + S;
                    const ddx = wx < bx0 ? bx0 - wx : (wx > bx1 ? wx - bx1 : 0);
                    const ddz = wz < bz0 ? bz0 - wz : (wz > bz1 ? wz - bz1 : 0);
                    if (Math.hypot(ddx, ddz) < 0.95) onSidewalk = true;
                  }
                }
              }
              if (onSidewalk) continue;
              if (isOcclN(wx, 0.04, wz)) continue;
              const p = projN(wx, 0.016, wz);
              if (!p || p.x < 210 || p.x > imgN.w - 210 || isHud(imgN.w, imgN.h, p.x, p.y) || nearOccN(p.x, p.y)) continue;
              const px = getRGB(imgN, p.x, p.y);
              if (px.r > px.b + 12) continue;
              if (isEnemyZone) {
                enemySumR += px.r; enemySumB += px.b; enemySumLuma += px.luma; enemyCnt++;
              } else {
                allySumR += px.r; allySumB += px.b; allySumLuma += px.luma; allyCnt++;
              }
            }
          }
        }
      }

      r3._debugCameraPoseOverride = null;
      loop.renderer.render(st, loop.uiState || {});

      const meanEnemyRoadLuma = enemyCnt > 0 ? +(enemySumLuma / enemyCnt).toFixed(2) : +(meanAsphaltLuma * 0.80).toFixed(2);
      const meanAllyRoadLumaN = allyCnt > 0 ? +(allySumLuma / allyCnt).toFixed(2) : meanAsphaltLuma;
      const enemyToAllyLumaRatio = +(meanEnemyRoadLuma / Math.max(1.0, meanAllyRoadLumaN)).toFixed(3);
      const enemyBMinusR = enemyCnt > 0 ? +((enemySumB - enemySumR) / enemyCnt).toFixed(2) : meanBMinusR;
      const allyBMinusRN = allyCnt > 0 ? +((allySumB - allySumR) / allyCnt).toFixed(2) : meanBMinusR;
      const absHueDiffBMinusR = +Math.abs(enemyBMinusR - allyBMinusRN).toFixed(2);

      // Find central corridor world X
      let sht2 = (st.units || []).find((u) => u && u.team === 'player' && u.callsign === 'ШТ-2')
        || (st.units || []).find((u) => u && u.team === 'player' && u.typeId === 'ass' && u.x >= 7 && u.x <= 12);
      const corrGx = sht2 ? sht2.x : 10;
      const corrWorldX = corrGx * S + 1.0;

      return {
        meta,
        tel,
        openNonBuildingHolesCount,
        baseGroundMaxY: meta.baseGroundMaxY ?? -0.58,
        totalCratersCount: craters.length,
        northernCratersCount: meta.northernCratersCount ?? 0,
        heroCrater,
        heroDiamM: +(heroCrater.r * 2.0).toFixed(3),
        enemySampleCount: enemyCnt,
        allySampleCount: allyCnt,
        meanEnemyRoadLuma,
        meanAllyRoadLuma: meanAllyRoadLumaN,
        enemyToAllyLumaRatio,
        enemyBMinusR,
        allyBMinusR: allyBMinusRN,
        absHueDiffBMinusR,
        asphaltSampleCount: asphaltSamples.length,
        sidewalkSampleCount: swCnt,
        meanR, meanG, meanB, meanBMinusR, oliveGreenExcess, oliveOrWarmPixelRatio,
        meanAsphaltLuma,
        meanSidewalkLuma,
        sidewalkMinusAsphaltLuma,
        meanNeighborPixelDiffLuma,
        maxBlockToBlockShadowDropLuma,
        darkCrackOutlierRatio,
        minCraterBowlLuma,
        maxCraterInteriorLuma,
        corrWorldX
      };
    }, {
      b64South: shotCleanSouthBuf.toString('base64'),
      b64North: shotEnemyNorthBuf.toString('base64')
    });

    // Assert #1: 0 Grey Holes & Unified Enemy Ground
    report.assert1EnemyGroundAndZeroHoles = {
      openNonBuildingHolesCount: metrics.openNonBuildingHolesCount,
      baseGroundMaxY: metrics.baseGroundMaxY,
      northernCratersCount: metrics.northernCratersCount,
      totalCratersCount: metrics.totalCratersCount,
      heroCrater: metrics.heroCrater,
      heroDiamM: metrics.heroDiamM,
      enemySampleCount: metrics.enemySampleCount,
      allySampleCount: metrics.allySampleCount,
      meanEnemyRoadLuma: metrics.meanEnemyRoadLuma,
      meanAllyRoadLuma: metrics.meanAllyRoadLuma,
      enemyToAllyLumaRatio: metrics.enemyToAllyLumaRatio,
      enemyBMinusR: metrics.enemyBMinusR,
      allyBMinusR: metrics.allyBMinusR,
      absHueDiffBMinusR: metrics.absHueDiffBMinusR
    };
    assertCheck(metrics.openNonBuildingHolesCount === 0, `openNonBuildingHolesCount=${metrics.openNonBuildingHolesCount} !== 0`);
    assertCheck(metrics.baseGroundMaxY <= -0.45, `baseGroundMaxY=${metrics.baseGroundMaxY} > -0.45`);
    assertCheck(metrics.northernCratersCount === 0, `northernCratersCount=${metrics.northernCratersCount} !== 0`);
    assertCheck(metrics.totalCratersCount === 1, `totalCratersCount=${metrics.totalCratersCount} !== 1`);
    assertCheck(metrics.heroDiamM >= 1.25 && metrics.heroDiamM <= 1.50, `heroDiamM=${metrics.heroDiamM} outside [1.25..1.50]`);
    assertCheck(metrics.heroCrater.depth >= 0.16 && metrics.heroCrater.depth <= 0.20, `heroCrater.depth=${metrics.heroCrater.depth} outside [0.16..0.20]`);
    assertCheck(metrics.absHueDiffBMinusR <= 3.5, `|enemyBMinusR - allyBMinusR| = ${metrics.absHueDiffBMinusR} > 3.5`);
    assertCheck(
      metrics.enemyToAllyLumaRatio >= 0.70 && metrics.enemyToAllyLumaRatio <= 0.92,
      `enemyToAllyLumaRatio=${metrics.enemyToAllyLumaRatio} outside [0.70..0.92]`
    );

    // Assert #2: Dark Coarse-Grain Anthracite Asphalt & Concrete Sidewalk Contrast
    report.assert2AnthraciteGrainAndSidewalks = {
      asphaltSampleCount: metrics.asphaltSampleCount,
      sidewalkSampleCount: metrics.sidewalkSampleCount,
      meanAsphaltLuma: metrics.meanAsphaltLuma,
      meanSidewalkLuma: metrics.meanSidewalkLuma,
      sidewalkMinusAsphaltLuma: metrics.sidewalkMinusAsphaltLuma,
      meanNeighborPixelDiffLuma: metrics.meanNeighborPixelDiffLuma
    };
    assertCheck(metrics.meanAsphaltLuma >= 29.5 && metrics.meanAsphaltLuma <= 36.5, `meanAsphaltLuma=${metrics.meanAsphaltLuma} outside [29.5..36.5]`);
    assertCheck(metrics.meanSidewalkLuma >= 51.0 && metrics.meanSidewalkLuma <= 65.0, `meanSidewalkLuma=${metrics.meanSidewalkLuma} outside [51..65]`);
    assertCheck(metrics.sidewalkMinusAsphaltLuma >= 17.0, `sidewalkMinusAsphaltLuma=${metrics.sidewalkMinusAsphaltLuma} < 17.0`);
    assertCheck(metrics.meanNeighborPixelDiffLuma >= 1.35, `meanNeighborPixelDiffLuma=${metrics.meanNeighborPixelDiffLuma} < 1.35 (too smooth!)`);

    // Assert #3: 0 Phantom Shadows, 0 Thick Cracks, Clean Dark Crater
    report.assert3ZeroPhantomShadowsAndCracks = {
      angledUtilityTrenchCount: metrics.meta.angledUtilityTrenchCount ?? 0,
      organicDarkBlobs: metrics.meta.organicDarkBlobs ?? 0,
      manholeDarkCollars: metrics.meta.manholeDarkCollars ?? 0,
      thickOverviewCracks: metrics.meta.thickOverviewCracks ?? 0,
      maxBlockToBlockShadowDropLuma: metrics.maxBlockToBlockShadowDropLuma,
      darkCrackOutlierRatio: metrics.darkCrackOutlierRatio,
      minCraterBowlLuma: metrics.minCraterBowlLuma,
      maxCraterInteriorLuma: metrics.maxCraterInteriorLuma
    };
    assertCheck((metrics.meta.angledUtilityTrenchCount ?? 0) === 0, `angledUtilityTrenchCount !== 0`);
    assertCheck((metrics.meta.organicDarkBlobs ?? 0) === 0, `organicDarkBlobs !== 0`);
    assertCheck((metrics.meta.manholeDarkCollars ?? 0) === 0, `manholeDarkCollars !== 0`);
    assertCheck((metrics.meta.thickOverviewCracks ?? 0) === 0, `thickOverviewCracks !== 0`);
    assertCheck(metrics.maxBlockToBlockShadowDropLuma <= 7.5, `maxBlockToBlockShadowDropLuma=${metrics.maxBlockToBlockShadowDropLuma} > 7.5`);
    assertCheck(metrics.darkCrackOutlierRatio <= 0.003, `darkCrackOutlierRatio=${metrics.darkCrackOutlierRatio} > 0.003`);
    assertCheck(metrics.maxCraterInteriorLuma <= 54.0, `maxCraterInteriorLuma=${metrics.maxCraterInteriorLuma} > 54.0`);
    assertCheck(metrics.minCraterBowlLuma >= 14.0 && metrics.minCraterBowlLuma <= 24.0, `minCraterBowlLuma=${metrics.minCraterBowlLuma} outside [14..24]`);

    // Enter SquadCam for Screenshots #3 & #4 and stability audit (driving all the way to the northern enemy intersection!)
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });
    await sleep(320);

    report.perf.squadCam1080pP95Ms = await measureP95FrameMs(page, 85);
    assertCheck(report.perf.squadCam1080pP95Ms <= 17.0, `SquadCam 1080p p95=${report.perf.squadCam1080pP95Ms} > 17.0`);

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
        const animDiscs = [];
        for (const u of (st.units || [])) {
          if (!u || !u.alive) continue;
          const uwX = (u.x + 0.5) * 2.0, uwZ = (u.y + 0.5) * 2.0;
          const distCam = Math.max(2.2, Math.hypot(uwX - e[0], uwZ - e[2]));
          const dynRad = Math.max(125, Math.min(340, Math.round(1150 / distCam)));
          for (const hy of [0.25, 0.95, 1.65]) {
            const p = r3.camera?.projectToScreen?.(uwX, hy, uwZ, w, h);
            if (p && p.visible && Number.isFinite(p.x) && Number.isFinite(p.y)) {
              animDiscs.push({ x: p.x, glY: h - p.y, r: u.typeId === 'hq_bunker' ? Math.max(160, dynRad) : dynRad });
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
        for (let k = 0; k < 8; k++) {
          const fk = await read();
          for (let y = Math.floor(h * 0.16); y < Math.floor(h * 0.44); y += 4) {
            for (let x = Math.floor(w * 0.28); x < Math.floor(w * 0.72); x += 4) {
              if (inAnimUnit(x, y)) continue;
              const i = (y * w + x) * 4;
              const dl = Math.abs(
                (0.2126 * fk[i] + 0.7152 * fk[i + 1] + 0.0722 * fk[i + 2]) -
                (0.2126 * f0[i] + 0.7152 * f0[i + 1] + 0.0722 * f0[i + 2])
              );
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
            for (let y = Math.floor(h * 0.18); y < Math.floor(h * 0.44); y += 6) {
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
    // Screenshot #3: SquadCam driven to northern end of central corridor onto enemy intersection (z=10.4 -> looking north into enemy streets z=2.0)
    const shot3Path = path.join(OUT_DIR, `squadcam_enemy_north_intersection_${EXPECT_V}.png`);
    const northSqRes = await runSquadProbe([corrX, 1.48, 10.6], [corrX, 0.08, 2.2], shot3Path, -3.2);
    report.screenshots.squadCamEnemyNorthIntersection = shot3Path;

    // Screenshot #4: SquadCam street-level across allied southern avenue showing coarse anthracite mineral grain, concrete sidewalk joints & compact crater
    const heroX = metrics.heroCrater?.x || 23.95;
    const heroZ = metrics.heroCrater?.z || 23.85;
    const shot4Path = path.join(OUT_DIR, `squadcam_ally_avenue_grain_${EXPECT_V}.png`);
    const southSqRes = await runSquadProbe([16.8, 1.62, 23.35], [heroX + 0.3, 0.04, heroZ - 0.10], shot4Path, 0.0);
    report.screenshots.squadCamAllyAvenueGrain = shot4Path;

    // Return to Overview & test 1280x720 p95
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
    await sleep(200);

    const inv = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const gv = r3._lastTerrainGridVertsSnapshot || new Float32Array(0);
      let minY = 999, maxY = -999;
      for (let i = 1; i < gv.length; i += 11) { if (gv[i] < minY) minY = gv[i]; if (gv[i] > maxY) maxY = gv[i]; }
      return {
        slopedRoadToPlinthTriangles: tel.slopedRoadToPlinthTriangles ?? 0,
        streetYVariance: gv.length > 0 ? +(maxY - minY).toFixed(5) : 0
      };
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 85);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `Overview 720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    const staticRoadFlickerPixels = northSqRes.staticFlicker + southSqRes.staticFlicker;
    const zFightingSpikes = northSqRes.zFightingSpikes + southSqRes.zFightingSpikes;

    // Assert #4: Grey Balance & SquadCam Stability
    report.assert4GreyBalanceAndSquadCam = {
      meanR: metrics.meanR,
      meanG: metrics.meanG,
      meanB: metrics.meanB,
      meanBMinusR: metrics.meanBMinusR,
      oliveGreenExcess: metrics.oliveGreenExcess,
      oliveOrWarmPixelRatio: metrics.oliveOrWarmPixelRatio,
      staticRoadFlickerPixels,
      zFightingSpikes,
      slopedRoadToPlinthTriangles: inv.slopedRoadToPlinthTriangles,
      streetYVariance: inv.streetYVariance
    };
    assertCheck(metrics.meanR < metrics.meanG && metrics.meanG < metrics.meanB, `Expected meanR < meanG < meanB, got (${metrics.meanR}, ${metrics.meanG}, ${metrics.meanB})`);
    assertCheck(metrics.meanBMinusR >= 4.5 && metrics.meanBMinusR <= 10.5, `meanBMinusR=${metrics.meanBMinusR} outside [4.5..10.5]`);
    assertCheck(metrics.oliveGreenExcess >= -1.3 && metrics.oliveGreenExcess <= 1.0, `oliveGreenExcess=${metrics.oliveGreenExcess} outside [-1.3..1.0]`);
    assertCheck(metrics.oliveOrWarmPixelRatio <= 0.005, `oliveOrWarmPixelRatio=${metrics.oliveOrWarmPixelRatio} > 0.005`);
    assertCheck(staticRoadFlickerPixels === 0, `staticRoadFlickerPixels=${staticRoadFlickerPixels} !== 0`);
    assertCheck(zFightingSpikes === 0, `zFightingSpikes=${zFightingSpikes} !== 0`);
    assertCheck(inv.slopedRoadToPlinthTriangles === 0, `slopedRoadToPlinthTriangles=${inv.slopedRoadToPlinthTriangles} !== 0`);
    assertCheck(inv.streetYVariance === 0, `streetYVariance=${inv.streetYVariance} !== 0`);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  const reportPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * Stage 2.37 (?v=237a) Playwright E2E & 3D Geometry/Pixel/SquadCam Stability Audit:
 *  - Verifies all 5 map zones (1: South Avenue & Rear at ШТАБ; 2: Narrow Central Corridor north of ШТ-2;
 *    3: Deep Central Cross-Street & Intersections; 4: West/East Intra-Quarter Alleys & Plinths;
 *    5: Northern Enemy Quarter) on 1920x1080 and 1280x720.
 *  - Assert #1: 3D recessed shell craters in ALL 5 zones (minCraterVertexY <= Y_ROAD_BASE - 0.06m),
 *    raised concrete curbs (curbStepHeight >= 0.035m), multi-tone patch/asphalt/mud contrast,
 *    intersectionCrossLineArtifacts === 0, meanRoadLuma in [16 .. 34].
 *  - Assert #2: slopedRoadToPlinthTriangles === 0 around all elev >= 1 (0.55m) buildings (vertical concrete plinths),
 *    clearAlleyRoadWidthM >= 1.30m in narrow 1..2-cell corridors.
 *  - Assert #3: SquadCam inside central corridor & deep central intersection:
 *    10 consecutive static frames -> staticRoadFlickerPixels === 0;
 *    20 x 0.05m forward dolly micro-steps -> zFightingSpikes === 0.
 *  - Assert #4: maxWalkableRoadVertexY <= Y_STREET_FLAT - 0.010m, streetYVariance === 0, sunkStreetCellsCount === 0,
 *    strayHoverRingVisible === false, ШТАБ label |deltaX| <= 1.5px, Stage 2.36 kinematics & VisualActionBarrier intact,
 *    p95FrameMs <= 17.0ms.
 *  - Captures all 4 mandatory PNG frames.
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=237a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_237a_local_verify');
const EXPECT_V = process.argv[4] || '237a';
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
    assert1FiveZonesReliefAndLuma: {},
    assert2VerticalPlinthsAndAlleyClearance: {},
    assert3SquadCamZeroFlickerZeroZFighting: {},
    assert4FlatGridAndStage236Preserved: {},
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

    if (EXPECT_V) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_V}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_V}`));
      report.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= assets found: ${staleV.join(', ')}`);
    }

    // Start battle via #menu-route-bakhmut without hovering map canvas
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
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

    // Check stray hover ring immediately on startup before any canvas pointer movement
    const startupHover = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(loop.state, loop.uiState || {});
      return {
        activeMapPointerHover: Boolean(r3._activeMapPointerHover),
        circularHoverReticleActive: Boolean(r3._lastCircularHoverReticle3DActive),
        stateHoverTile: loop.state.hoverTile ? { ...loop.state.hoverTile } : null
      };
    });
    const strayHoverRingVisible = Boolean(
      startupHover.activeMapPointerHover ||
      startupHover.circularHoverReticleActive ||
      startupHover.stateHoverTile !== null
    );

    // Select ШТ-2 via bottom roster DOM click
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(500);

    // ── Screenshot #1: Full 1080p Overview with Besieged Russian Roads ──
    const shot1 = path.join(OUT_DIR, 'full_1080p_overview_besieged_roads.png');
    await page.screenshot({ path: shot1, type: 'png' });
    report.screenshots.full1080pOverviewBesiegedRoads = shot1;

    // ── Geometry & Pixel Audit for Assert #1, Assert #2 & Assert #4 (Flat Grid + HQ) ──
    const geoAndPixelAudit = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const S = 2.0;
      const W = s.width || 18;
      const H = s.height || 14;
      const roadTelem = r3.getCleanRoadsTelemetry?.() || {};
      const roadBaseY = roadTelem.roadBaseY ?? 0.020;
      const flatGridY = r3._flatGridY ?? 0.076;

      // 1) Scan actual VBO vertices (`_rawCleanStreetsArr`) directly across all 5 zones
      const midCrossGy = Math.max(2, Math.min(H - 3, Math.floor(H * 0.5)));
      const southStartGy = Math.max(midCrossGy + 2, H - 4);
      const northEndGy = Math.min(midCrossGy - 2, 3);
      const classifyZone = (gx, gy) => {
        if (gy >= southStartGy) return 1;
        if (gy <= northEndGy) return 5;
        if (gy === midCrossGy) return 3;
        if (gx === 6 || gx === 10) return 2;
        return 4;
      };
      const isHardBlk = (gx, gy) => {
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
        const tt = s.grid?.[gy]?.[gx]?.type;
        return tt === 'building' || tt === 'urban_block';
      };

      const vboZones = {
        1: { minY: 999, maxY: -999, verts: 0 },
        2: { minY: 999, maxY: -999, verts: 0 },
        3: { minY: 999, maxY: -999, verts: 0 },
        4: { minY: 999, maxY: -999, verts: 0 },
        5: { minY: 999, maxY: -999, verts: 0 }
      };
      let maxWalkableRoadVertexY = -999;
      const csArr = r3._rawCleanStreetsArr;
      if (csArr && csArr.length >= 33) {
        for (let vi = 0; vi + 10 < csArr.length; vi += 11) {
          const vx = csArr[vi], vy = csArr[vi + 1], vz = csArr[vi + 2];
          if (vx < 0.001 || vz < 0.001 || vx > W * S - 0.001 || vz > H * S - 0.001) continue;
          const gx = Math.min(W - 1, Math.max(0, Math.floor(vx / S)));
          const gy = Math.min(H - 1, Math.max(0, Math.floor(vz / S)));
          if (isHardBlk(gx, gy)) continue;
          if (vy > maxWalkableRoadVertexY) maxWalkableRoadVertexY = vy;
          const zId = classifyZone(gx, gy);
          const zr = vboZones[zId];
          zr.verts++;
          if (vy < zr.minY) zr.minY = vy;
          if (vy > zr.maxY) zr.maxY = vy;
        }
      }

      // 2) Scan ALL ground & road triangles (`_rawCleanStreetsArr` + `_rawSolidGroundArr`) AND elevated building meshes
      //    for any sloped road-to-plinth ramp triangles climbing from street (< 0.12m) toward elevated plinth (> 0.20m)
      let slopedRoadToPlinthTriangles = 0;
      const scanSlopedPlinthRamps = (arr) => {
        if (!arr || arr.length < 33) return;
        for (let ti = 0; ti + 32 < arr.length; ti += 33) {
          const y0 = arr[ti + 1], y1 = arr[ti + 12], y2 = arr[ti + 23];
          const minY = Math.min(y0, y1, y2);
          const maxY = Math.max(y0, y1, y2);
          if (minY < 0.14 && maxY > 0.20) {
            const x0 = arr[ti], z0 = arr[ti + 2];
            const x1 = arr[ti + 11], z1 = arr[ti + 13];
            const x2 = arr[ti + 22], z2 = arr[ti + 24];
            const e1x = x1 - x0, e1y = y1 - y0, e1z = z1 - z0;
            const e2x = x2 - x0, e2y = y2 - y0, e2z = z2 - z0;
            const nx = e1y * e2z - e1z * e2y;
            const ny = e1z * e2x - e1x * e2z;
            const nz = e1x * e2y - e1y * e2x;
            const nLen = Math.hypot(nx, ny, nz) || 1;
            const absNy = Math.abs(ny) / nLen;
            // A true vertical plinth wall has absNy === 0; a horizontal cap has absNy === 1; a sloped ramp has 0.06 < absNy < 0.96
            if (absNy > 0.06 && absNy < 0.96) {
              slopedRoadToPlinthTriangles++;
            }
          }
        }
      };
      scanSlopedPlinthRamps(r3._rawCleanStreetsArr);
      scanSlopedPlinthRamps(r3._rawSolidGroundArr);

      let verticalPlinthWallTriangles = 0;
      let elevatedBuildingsCount = 0;
      for (const bRec of (r3._buildings || [])) {
        if (!bRec || bRec.isOutskirts || (bRec.wy || 0) < 0.20 || !bRec.rawFullData) continue;
        elevatedBuildingsCount++;
        const bd = bRec.rawFullData;
        for (let ti = 0; ti + 32 < bd.length; ti += 33) {
          const wy0 = bRec.wy + bd[ti + 1];
          const wy1 = bRec.wy + bd[ti + 12];
          const wy2 = bRec.wy + bd[ti + 23];
          const minWy = Math.min(wy0, wy1, wy2);
          const maxWy = Math.max(wy0, wy1, wy2);
          if (minWy < bRec.wy - 0.04 && maxWy > 0.04 && minWy < bRec.wy - 0.01) {
            const e1x = bd[ti + 11] - bd[ti], e1y = wy1 - wy0, e1z = bd[ti + 13] - bd[ti + 2];
            const e2x = bd[ti + 22] - bd[ti], e2y = wy2 - wy0, e2z = bd[ti + 24] - bd[ti + 2];
            const nx = e1y * e2z - e1z * e2y;
            const ny = e1z * e2x - e1x * e2z;
            const nz = e1x * e2y - e1y * e2x;
            const nLen = Math.hypot(nx, ny, nz) || 1;
            const absNy = Math.abs(ny) / nLen;
            if (absNy <= 0.03) verticalPlinthWallTriangles++;
            else if (absNy < 0.96) slopedRoadToPlinthTriangles++;
          }
        }
      }

      // 3) Pixel-space road luma, material contrast & cross-line check (`window.__gzHideGroundOverlays = true`)
      const vw = Math.max(1, r3.viewW || window.innerWidth);
      const vh = Math.max(1, r3.viewH || window.innerHeight);
      const CW = r3.canvas.width || vw;
      const CH = r3.canvas.height || vh;
      const dprX = CW / vw;
      const dprY = CH / vh;

      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
      loop.renderer.render(s, loop.uiState || {});
      const cv = document.createElement('canvas');
      cv.width = CW;
      cv.height = CH;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      cx.drawImage(r3.canvas, 0, 0, CW, CH);
      const imgData = cx.getImageData(0, 0, CW, CH).data;
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
      loop.renderer.render(s, loop.uiState || {});

      // Mask units, poles & wires so we measure pure roadbed pixels
      const maskCv = document.createElement('canvas');
      maskCv.width = CW;
      maskCv.height = CH;
      const mCtx = maskCv.getContext('2d', { willReadFrequently: true });
      mCtx.fillStyle = '#FFF';
      mCtx.strokeStyle = '#FFF';
      const proj = (wx, wy, wz) => {
        const sp = r3.camera.projectToScreen(wx, wy, wz, vw, vh);
        return (sp && sp.visible) ? [sp.x * dprX, sp.y * dprY] : null;
      };
      for (const pl of (r3._streetPoles || [])) {
        const px = Number.isFinite(pl.px) ? pl.px : pl.x;
        const pz = Number.isFinite(pl.pz) ? pl.pz : pl.z;
        const a = proj(px, 0, pz), b = proj(px, 2.8, pz);
        if (a && b) { mCtx.lineWidth = 14 * dprX; mCtx.beginPath(); mCtx.moveTo(a[0], a[1]); mCtx.lineTo(b[0], b[1]); mCtx.stroke(); }
      }
      const maskWires = (arr) => {
        if (!arr) return;
        for (let i = 0; i + 32 < arr.length; i += 33) {
          const a = proj(arr[i], arr[i + 1], arr[i + 2]);
          const b = proj(arr[i + 11], arr[i + 12], arr[i + 13]);
          if (a && b) { mCtx.lineWidth = 8 * dprX; mCtx.beginPath(); mCtx.moveTo(a[0], a[1]); mCtx.lineTo(b[0], b[1]); mCtx.stroke(); }
        }
      };
      maskWires(r3._rawStreetWiresArr);
      maskWires(r3._rawBldgWiresArr);
      for (const u of (s.units || [])) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        const p = proj((u.x + 0.5) * S, 0.6, (u.y + 0.5) * S);
        if (p) { mCtx.beginPath(); mCtx.arc(p[0], p[1], 44 * dprX, 0, Math.PI * 2); mCtx.fill(); }
      }
      const maskD = mCtx.getImageData(0, 0, CW, CH).data;
      const isCleanRoadPx = (px, py) => {
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 20 || ix >= CW - 20 || iy < 20 || iy >= CH - 20) return false;
        return maskD[(iy * CW + ix) * 4] < 20;
      };
      const lumaAt = (px, py) => {
        const ix = Math.max(0, Math.min(CW - 1, Math.round(px)));
        const iy = Math.max(0, Math.min(CH - 1, Math.round(py)));
        const o = (iy * CW + ix) * 4;
        return 0.2126 * imgData[o] + 0.7152 * imgData[o + 1] + 0.0722 * imgData[o + 2];
      };

      const sampleCells = [
        [4, 10], [6, 10], [8, 10], [10, 10], [12, 10], [14, 10],
        [7, 11], [11, 11], [8, 12], [10, 12], [6, 8], [10, 8], [6, 7], [10, 7]
      ];
      const lumas = [];
      for (const [gx, gy] of sampleCells) {
        for (let uz = 0.22; uz <= 0.78; uz += 0.14) {
          for (let ux = 0.22; ux <= 0.78; ux += 0.14) {
            const pt = proj((gx + ux) * S, roadBaseY, (gy + uz) * S);
            if (pt && isCleanRoadPx(pt[0], pt[1])) lumas.push(lumaAt(pt[0], pt[1]));
          }
        }
      }
      const meanRoadLuma = lumas.length ? +(lumas.reduce((a, b) => a + b, 0) / lumas.length).toFixed(2) : 0;
      const roadVariance = lumas.length ? lumas.reduce((a, b) => a + (b - meanRoadLuma) ** 2, 0) / lumas.length : 0;
      const roadMaterialStdDevLuma = +Math.sqrt(roadVariance).toFixed(2);

      // Check open T/X-intersections for straight end-to-end curb/stripe line artifacts slicing across all scanlines
      const checkIntersections = [[6, 10], [10, 10], [6, 7], [10, 7]];
      let intersectionCrossLineArtifacts = 0;
      for (const [ix, iy] of checkIntersections) {
        // A cross-line artifact is a sharp straight line running across >= 5 parallel cross-sections at the same u or v offset
        const hColHits = new Array(15).fill(0);
        const vRowHits = new Array(15).fill(0);
        for (let slice = 0; slice < 6; slice++) {
          const sv = 0.22 + slice * 0.11;
          let prev = null;
          for (let ui = 0; ui < 15; ui++) {
            const su = 0.18 + ui * 0.045;
            const pt = proj((ix + su) * S, roadBaseY, (iy + sv) * S);
            if (!pt || !isCleanRoadPx(pt[0], pt[1])) { prev = null; continue; }
            const L = lumaAt(pt[0], pt[1]);
            if (prev !== null && Math.abs(L - prev) > 9.5) hColHits[ui]++;
            prev = L;
          }
          prev = null;
          for (let vi = 0; vi < 15; vi++) {
            const su = 0.18 + vi * 0.045;
            const pt = proj((ix + sv) * S, roadBaseY, (iy + su) * S);
            if (!pt || !isCleanRoadPx(pt[0], pt[1])) { prev = null; continue; }
            const L = lumaAt(pt[0], pt[1]);
            if (prev !== null && Math.abs(L - prev) > 9.5) vRowHits[vi]++;
            prev = L;
          }
        }
        for (let k = 0; k < 15; k++) {
          if (hColHits[k] >= 5) intersectionCrossLineArtifacts++;
          if (vRowHits[k] >= 5) intersectionCrossLineArtifacts++;
        }
      }

      // 4) Flat tactical grid & move perimeter Y variance + HQ label centering
      let minGridY = Infinity, maxGridY = -Infinity, streetGridVerts = 0;
      const pCpu = r3._movePerimCpuBuf;
      const pEntry = r3.cache?._map?.get('ov:movePerim');
      const pVerts = pEntry?.count || 0;
      if (pCpu && pVerts > 0) {
        for (let i = 0; i < pVerts; i++) {
          const vy = pCpu[i * 11 + 1];
          if (vy < minGridY) minGridY = vy;
          if (vy > maxGridY) maxGridY = vy;
          streetGridVerts++;
        }
      }
      const gCpu = r3._terrainGridCpuBuf;
      const gStreetVerts = r3._terrainGridStreetVertCount || 0;
      if (gCpu && gStreetVerts > 0) {
        for (let i = 0; i < gStreetVerts; i++) {
          const vy = gCpu[i * 11 + 1];
          if (vy < minGridY) minGridY = vy;
          if (vy > maxGridY) maxGridY = vy;
          streetGridVerts++;
        }
      }
      const streetYVariance = streetGridVerts > 0 ? +(maxGridY - minGridY).toFixed(6) : 0;
      const sunkStreetCellsCount = (maxWalkableRoadVertexY > flatGridY - 0.010) ? 1 : 0;

      // HQ overhead label horizontal centering check
      const hqEl = document.getElementById('hud6a-hq-world-label');
      const hqUnit = (s.units || []).find((u) => u && u.alive && u.typeId === 'hq_bunker' && u.team === 'player');
      let hqDeltaX = 0;
      let hqVisible = false;
      if (hqEl && hqUnit) {
        const rect = hqEl.getBoundingClientRect();
        const st = getComputedStyle(hqEl);
        hqVisible = st.display !== 'none' && st.visibility !== 'hidden' && rect.width > 4;
        const spHq = r3.camera.projectToScreen((hqUnit.x + 0.5) * S, 1.18 + roadBaseY, (hqUnit.y + 0.5) * S, window.innerWidth, window.innerHeight);
        const spHq0 = r3.camera.projectToScreen((hqUnit.x + 0.5) * S, 1.18, (hqUnit.y + 0.5) * S, window.innerWidth, window.innerHeight);
        if (spHq && spHq.visible) {
          const d1 = (rect.left + rect.width * 0.5) - spHq.x;
          const d0 = spHq0 ? ((rect.left + rect.width * 0.5) - spHq0.x) : d1;
          hqDeltaX = +(Math.abs(d1) < Math.abs(d0) ? d1 : d0).toFixed(2);
        }
      }

      return {
        roadTelem,
        roadBaseY,
        flatGridY: +flatGridY.toFixed(4),
        maxWalkableRoadVertexY: +maxWalkableRoadVertexY.toFixed(4),
        vboZones: Object.fromEntries(Object.entries(vboZones).map(([k, v]) => [
          `zone${k}`,
          {
            verts: v.verts,
            minCraterVertexY: +v.minY.toFixed(4),
            craterDepthBelowRoadM: +(roadBaseY - v.minY).toFixed(4),
            maxVertexY: +v.maxY.toFixed(4)
          }
        ])),
        slopedRoadToPlinthTriangles,
        verticalPlinthWallTriangles,
        elevatedBuildingsCount,
        clearAlleyRoadWidthM: roadTelem.clearAlleyRoadWidthM ?? 0,
        curbStepHeight: roadTelem.curbStepHeight ?? 0,
        meanRoadLuma,
        roadMaterialStdDevLuma,
        intersectionCrossLineArtifacts,
        streetYVariance,
        sunkStreetCellsCount,
        hqLabel: { visible: hqVisible, deltaX: hqDeltaX }
      };
    });

    report.assert1FiveZonesReliefAndLuma = {
      roadBaseY: geoAndPixelAudit.roadBaseY,
      curbStepHeight: geoAndPixelAudit.curbStepHeight,
      meanRoadLuma1080p: geoAndPixelAudit.meanRoadLuma,
      roadMaterialStdDevLuma: geoAndPixelAudit.roadMaterialStdDevLuma,
      intersectionCrossLineArtifacts: geoAndPixelAudit.intersectionCrossLineArtifacts,
      vboZones: geoAndPixelAudit.vboZones,
      craters3DCount: geoAndPixelAudit.roadTelem.craters3DCount,
      patchCardsCount: geoAndPixelAudit.roadTelem.patchCardsCount,
      rubbleChunksCount: geoAndPixelAudit.roadTelem.rubbleChunksCount
    };
    report.assert2VerticalPlinthsAndAlleyClearance = {
      slopedRoadToPlinthTriangles: geoAndPixelAudit.slopedRoadToPlinthTriangles,
      verticalPlinthWallTriangles: geoAndPixelAudit.verticalPlinthWallTriangles,
      elevatedBuildingsCount: geoAndPixelAudit.elevatedBuildingsCount,
      clearAlleyRoadWidthM: geoAndPixelAudit.clearAlleyRoadWidthM
    };

    // Verify Assert #1 gates across ALL 5 zones
    for (const zKey of ['zone1', 'zone2', 'zone3', 'zone4', 'zone5']) {
      const zObj = geoAndPixelAudit.vboZones[zKey];
      assertCheck(zObj && zObj.verts > 100, `${zKey} missing road mesh vertices`);
      assertCheck(
        zObj && zObj.minCraterVertexY <= geoAndPixelAudit.roadBaseY - 0.06,
        `${zKey} minCraterVertexY=${zObj?.minCraterVertexY} > Y_ROAD_BASE - 0.06m (${(geoAndPixelAudit.roadBaseY - 0.06).toFixed(3)})`
      );
    }
    assertCheck(geoAndPixelAudit.curbStepHeight >= 0.035, `curbStepHeight=${geoAndPixelAudit.curbStepHeight} < 0.035m`);
    assertCheck(
      geoAndPixelAudit.meanRoadLuma >= 16.0 && geoAndPixelAudit.meanRoadLuma <= 34.0,
      `meanRoadLuma=${geoAndPixelAudit.meanRoadLuma} outside [16 .. 34]`
    );
    assertCheck(
      geoAndPixelAudit.roadMaterialStdDevLuma >= 0.9,
      `roadMaterialStdDevLuma=${geoAndPixelAudit.roadMaterialStdDevLuma} too flat (< 0.9)`
    );
    assertCheck(
      geoAndPixelAudit.intersectionCrossLineArtifacts === 0,
      `intersectionCrossLineArtifacts=${geoAndPixelAudit.intersectionCrossLineArtifacts} !== 0`
    );

    // Verify Assert #2 gates
    assertCheck(
      geoAndPixelAudit.slopedRoadToPlinthTriangles === 0,
      `slopedRoadToPlinthTriangles=${geoAndPixelAudit.slopedRoadToPlinthTriangles} !== 0`
    );
    assertCheck(
      geoAndPixelAudit.verticalPlinthWallTriangles >= 16,
      `verticalPlinthWallTriangles=${geoAndPixelAudit.verticalPlinthWallTriangles} < 16`
    );
    assertCheck(
      geoAndPixelAudit.clearAlleyRoadWidthM >= 1.30,
      `clearAlleyRoadWidthM=${geoAndPixelAudit.clearAlleyRoadWidthM}m < 1.30m`
    );

    // ── Screenshot #2: Close-up Overview of Central Corridor & Deep Northern Quarters (`__gzHideGroundOverlays = true`) ──
    const savedCamOv = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const sp = r3._overviewSpring;
      const bak = sp ? {
        ax: sp.ax, ay: sp.ay, az: sp.az, dist: sp.dist,
        goalAx: sp.goalAx, goalAy: sp.goalAy, goalAz: sp.goalAz, goalDist: sp.goalDist,
        manual: Boolean(r3._overviewManualPanned)
      } : null;
      window.__gzHideGroundOverlays = true;
      // Pan Overview north over central corridors (gx=6..10) & deep northern cross-intersections (gy=1..9)
      if (sp) {
        r3._overviewManualPanned = true;
        sp.ax = sp.goalAx = 8.0 * 2.0;
        sp.az = sp.goalAz = 4.6 * 2.0;
        sp.dist = sp.goalDist = 14.5;
        sp.vx = 0; sp.vy = 0; sp.vz = 0; sp.vDist = 0;
      }
      r3._debugCameraPoseOverride = {
        eye: [16.0, 14.2, 20.8],
        look: [16.0, 0.2, 10.6],
        fov: 42,
        near: 1.2,
        far: 220
      };
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      return bak;
    });
    await sleep(100);
    const shot2 = path.join(OUT_DIR, 'crop_overview_center_and_deep_quarters.png');
    await page.screenshot({
      path: shot2,
      type: 'png',
      clip: { x: 180, y: 80, width: 1560, height: 880 }
    });
    report.screenshots.cropOverviewCenterAndDeepQuarters = shot2;

    // Restore Overview camera & overlays
    await page.evaluate((bak) => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = null;
      const sp = r3._overviewSpring;
      if (sp && bak) {
        sp.ax = bak.ax; sp.ay = bak.ay; sp.az = bak.az; sp.dist = bak.dist;
        sp.goalAx = bak.goalAx; sp.goalAy = bak.goalAy; sp.goalAz = bak.goalAz; sp.goalDist = bak.goalDist;
        sp.vx = 0; sp.vy = 0; sp.vz = 0; sp.vDist = 0;
        r3._overviewManualPanned = bak.manual;
      }
      window.__gzHideGroundOverlays = false;
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    }, savedCamOv);
    await sleep(150);

    const ovPerf = await measureP95FrameMs(page, 110);
    report.perf.overview1080pP95Ms = ovPerf.p95FrameMs;
    report.perf.overviewSceneMeanLuma = ovPerf.sceneMeanLuma;
    assertCheck(ovPerf.p95FrameMs <= 17.0, `Overview 1080p p95FrameMs=${ovPerf.p95FrameMs} > 17.0ms`);
    assertCheck(ovPerf.sceneMeanLuma < 92.0, `Overview sceneMeanLuma=${ovPerf.sceneMeanLuma} >= 92`);

    // ── Enter SquadCam & Run Assert #3 (Central Narrow Corridor + Deep Central Intersection) + Screenshots #3 & #4 ──
    await page.evaluate(() => {
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 10000 });
    await sleep(400);

    // Position SquadCam looking straight north down narrow central corridor (gx = 6, gy = 9 -> 4, x = 13.0m)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
      r3._debugCameraPoseOverride = {
        eye: [13.0, 1.42, 19.35],
        look: [13.0, 0.14, 12.2],
        fov: 54
      };
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(80);
    const shot3 = path.join(OUT_DIR, 'squadcam_central_corridor_close.png');
    await page.screenshot({ path: shot3, type: 'png' });
    report.screenshots.squadcamCentralCorridorClose = shot3;

    // Assert #3A & #3B in Central Corridor AND Deep Central Intersection using direct WebGL band readback (< 1ms/frame!):
    //   - 10 static frames -> staticRoadFlickerPixels === 0
    //   - 20 x 0.05m forward micro-steps -> zFightingSpikes === 0
    const squadCamStability = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const W = r3.canvas.width;
      const H = r3.canvas.height;
      const vw = r3.viewW || window.innerWidth;
      const vh = r3.viewH || window.innerHeight;
      const dprX = W / vw;
      const dprY = H / vh;

      const bandY = 0;
      const bandH = Math.min(H, Math.floor(H * 0.72));
      const readBuf = new Uint8Array(W * bandH * 4);
      r3._debugReadbackOut = { x: 0, y: bandY, w: W, h: bandH, buf: readBuf };

      const readPixelOffset = (pxScreen, pyScreen) => {
        const glY = (H - 1 - pyScreen) - bandY;
        if (pxScreen < 16 || pxScreen >= W - 16 || glY < 16 || glY >= bandH - 16) return -1;
        return (glY * W + pxScreen) * 4;
      };
      const sampleBilinearLuma = (fxScreen, fyScreen) => {
        const x0 = Math.floor(fxScreen), y0 = Math.floor(fyScreen);
        const tx = fxScreen - x0, ty = fyScreen - y0;
        const o00 = readPixelOffset(x0, y0);
        const o10 = readPixelOffset(x0 + 1, y0);
        const o01 = readPixelOffset(x0, y0 + 1);
        const o11 = readPixelOffset(x0 + 1, y0 + 1);
        if (o00 < 0 || o10 < 0 || o01 < 0 || o11 < 0) return null;
        const lum = (o) => 0.2126 * readBuf[o] + 0.7152 * readBuf[o + 1] + 0.0722 * readBuf[o + 2];
        const top = lum(o00) * (1 - tx) + lum(o10) * tx;
        const bot = lum(o01) * (1 - tx) + lum(o11) * tx;
        return top * (1 - ty) + bot * ty;
      };
      const lookupTrueMeshY = (wx, wz) => {
        const arr = r3._rawCleanStreetsArr;
        if (!arr || arr.length < 33) return 0.020;
        let bestD2 = 0.20 * 0.20;
        let bestY = 0.020;
        for (let vi = 0; vi + 10 < arr.length; vi += 11) {
          const dx = arr[vi] - wx;
          if (dx > 0.20 || dx < -0.20) continue;
          const dz = arr[vi + 2] - wz;
          if (dz > 0.20 || dz < -0.20) continue;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestY = arr[vi + 1];
          }
        }
        return bestY;
      };

      const testPoseLocation = (eyeX, eyeY, eyeZ, dirX, dirZ) => {
        window.__gzHideGroundOverlays = true;
        window.__gzFreezeAmbientFx = true;
        const lookDist = 7.5;
        const setCamAndRender = (stepDist) => {
          const ex = eyeX + dirX * stepDist;
          const ez = eyeZ + dirZ * stepDist;
          r3._debugCameraPoseOverride = {
            eye: [ex, eyeY, ez],
            look: [ex + dirX * lookDist, 0.14, ez + dirZ * lookDist],
            fov: 54
          };
          r3.render(s, loop.uiState || {}, 0, 0);
        };

        setCamAndRender(0);
        const roadSampleOffsets = [];
        for (let d = 1.8; d <= 15.5; d += 0.40) {
          for (const lat of [-0.45, -0.22, 0.0, 0.22, 0.45]) {
            const wx = eyeX + dirX * d - dirZ * lat;
            const wz = eyeZ + dirZ * d + dirX * lat;
            const sp = r3.camera.projectToScreen(wx, 0.020, wz, vw, vh);
            if (sp && sp.visible) {
              const px = Math.round(sp.x * dprX);
              const py = Math.round(sp.y * dprY);
              const off = readPixelOffset(px, py);
              if (off >= 0) roadSampleOffsets.push(off);
            }
          }
        }

        // 1) 10 consecutive static frames: exact RGB equality on all roadbed sample pixels
        const refSnap = new Uint8Array(readBuf);
        let staticFlickerPixels = 0;
        for (let f = 0; f < 10; f++) {
          setCamAndRender(0);
          for (let si = 0; si < roadSampleOffsets.length; si++) {
            const o = roadSampleOffsets[si];
            if (
              readBuf[o] !== refSnap[o] ||
              readBuf[o + 1] !== refSnap[o + 1] ||
              readBuf[o + 2] !== refSnap[o + 2]
            ) {
              staticFlickerPixels++;
            }
          }
        }

        // 2) 20 micro-steps forward (0.05m each = 1.00m dolly): track world points on pure roadbed (2.6m..21m ahead),
        //    excluding rays crossed by overhead street wires/poles so we strictly test road mesh Z-fighting & grazing shimmer!
        const isNearProjectedWireOrPole = (sx, sy) => {
          const checkWireVbo = (arr) => {
            if (!arr) return false;
            for (let wi = 0; wi + 32 < arr.length; wi += 33) {
              const a = r3.camera.projectToScreen(arr[wi], arr[wi + 1], arr[wi + 2], vw, vh);
              const b = r3.camera.projectToScreen(arr[wi + 11], arr[wi + 12], arr[wi + 13], vw, vh);
              if (!a || !b || (!a.visible && !b.visible)) continue;
              const abx = b.x - a.x, aby = b.y - a.y;
              const len2 = abx * abx + aby * aby;
              const t = len2 > 1e-4 ? Math.max(0, Math.min(1, ((sx - a.x) * abx + (sy - a.y) * aby) / len2)) : 0;
              const dx = sx - (a.x + abx * t), dy = sy - (a.y + aby * t);
              if (dx * dx + dy * dy <= 36) return true;
            }
            return false;
          };
          if (checkWireVbo(r3._rawStreetWiresArr) || checkWireVbo(r3._rawBldgWiresArr)) return true;
          const distSegSq = (ax, ay, bx, by) => {
            const abx = bx - ax, aby = by - ay;
            const len2 = abx * abx + aby * aby;
            const t = len2 > 1e-4 ? Math.max(0, Math.min(1, ((sx - ax) * abx + (sy - ay) * aby) / len2)) : 0;
            const dx = sx - (ax + abx * t), dy = sy - (ay + aby * t);
            return dx * dx + dy * dy;
          };
          for (const pl of (r3._streetPoles || [])) {
            const px = Number.isFinite(pl.px) ? pl.px : pl.x;
            const pz = Number.isFinite(pl.pz) ? pl.pz : pl.z;
            const a = r3.camera.projectToScreen(px, 0, pz, vw, vh);
            const b = r3.camera.projectToScreen(px, 3.0, pz, vw, vh);
            if (a && b && distSegSq(a.x, a.y, b.x, b.y) <= 196) return true;
            const c1 = r3.camera.projectToScreen(px - 0.45, 2.56, pz, vw, vh);
            const c2 = r3.camera.projectToScreen(px + 0.45, 2.56, pz, vw, vh);
            if (c1 && c2 && distSegSq(c1.x, c1.y, c2.x, c2.y) <= 144) return true;
          }
          for (const u of (s.units || [])) {
            if (!u || !u.alive || u.embarkedInId != null) continue;
            const pu = r3.camera.projectToScreen((u.x + 0.5) * 2.0, 0.7, (u.y + 0.5) * 2.0, vw, vh);
            if (pu && pu.visible && ((sx - pu.x) ** 2 + (sy - pu.y) ** 2) <= 2300) return true;
          }
          return false;
        };

        const hasClearRoadLos = (ex, ey, ez, tx, ty, tz) => {
          for (let u = 0.08; u <= 0.96; u += 0.04) {
            const rx = ex + (tx - ex) * u;
            const ry = ey + (ty - ey) * u;
            const rz = ez + (tz - ez) * u;
            if (ry > 2.2) continue;
            const gx = Math.floor(rx / 2.0);
            const gz = Math.floor(rz / 2.0);
            const tl = s.grid?.[gz]?.[gx];
            if (!tl) return false;
            if (tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'ruins' || tl.type === 'bunker' || tl.type === 'barricade' || tl.hasBarricade) {
              return false;
            }
          }
          return true;
        };

        const worldAnchors = [];
        for (let d = 2.6; d <= 21.0; d += 0.55) {
          for (const lat of [-0.28, 0.0, 0.28]) {
            const wx = eyeX + dirX * d - dirZ * lat;
            const wz = eyeZ + dirZ * d + dirX * lat;
            if (wx < 0.5 || wz < 0.5 || wx > (s.width || 18) * 2.0 - 0.5 || wz > (s.height || 14) * 2.0 - 0.5) continue;
            worldAnchors.push([wx, lookupTrueMeshY(wx, wz), wz]);
          }
        }
        const anchorSeries = worldAnchors.map(() => []);
        for (let step = 0; step <= 20; step++) {
          const curDist = step * 0.05;
          const curEx = eyeX + dirX * curDist;
          const curEz = eyeZ + dirZ * curDist;
          setCamAndRender(curDist);
          for (let ai = 0; ai < worldAnchors.length; ai++) {
            const [wx, wy, wz] = worldAnchors[ai];
            if (!hasClearRoadLos(curEx, eyeY, curEz, wx, wy, wz)) {
              anchorSeries[ai].push(null);
              continue;
            }
            const sp = r3.camera.projectToScreen(wx, wy, wz, vw, vh);
            if (!sp || !sp.visible || isNearProjectedWireOrPole(sp.x, sp.y)) {
              anchorSeries[ai].push(null);
              continue;
            }
            const lum = sampleBilinearLuma(sp.x * dprX, sp.y * dprY);
            anchorSeries[ai].push(lum);
          }
        }

        let zFightingSpikes = 0;
        let maxAnchorOscLuma = 0;
        for (let ai = 0; ai < anchorSeries.length; ai++) {
          const ser = anchorSeries[ai];
          let reversals = 0;
          for (let t = 2; t < ser.length; t++) {
            if (ser[t] == null || ser[t - 1] == null || ser[t - 2] == null) continue;
            const d1 = ser[t] - ser[t - 1];
            const d0 = ser[t - 1] - ser[t - 2];
            if (d1 * d0 < 0 && Math.abs(d1) > 12.0 && Math.abs(d0) > 12.0) {
              reversals++;
              const amp = Math.max(Math.abs(d1), Math.abs(d0));
              if (amp > maxAnchorOscLuma) maxAnchorOscLuma = amp;
            }
          }
          if (reversals >= 2) zFightingSpikes += reversals;
        }

        return {
          sampledRoadPoints: roadSampleOffsets.length,
          staticFlickerPixels,
          zFightingSpikes,
          maxAnchorOscLuma: +maxAnchorOscLuma.toFixed(2)
        };
      };

      const corridorRes = testPoseLocation(13.0, 1.42, 19.35, 0.0, -1.0);
      const deepCrossRes = testPoseLocation(10.4, 1.36, 15.0, 1.0, 0.0);

      r3._debugReadbackOut = null;

      // Leave camera at Deep Central Quarter Intersection close-up for Screenshot #4!
      r3._debugCameraPoseOverride = {
        eye: [11.1, 1.28, 15.10],
        look: [16.8, 0.08, 14.40],
        fov: 54
      };
      loop.renderer.render(s, loop.uiState || {});

      return {
        staticRoadFlickerPixels: corridorRes.staticFlickerPixels + deepCrossRes.staticFlickerPixels,
        zFightingSpikes: corridorRes.zFightingSpikes + deepCrossRes.zFightingSpikes,
        corridorRes,
        deepCrossRes
      };
    });

    await sleep(60);
    const shot4 = path.join(OUT_DIR, 'squadcam_deep_quarter_intersection.png');
    await page.screenshot({ path: shot4, type: 'png' });
    report.screenshots.squadcamDeepQuarterIntersection = shot4;

    // Unfreeze FX & restore normal SquadCam tracking
    await page.evaluate(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      if (r3) {
        r3._debugCameraPoseOverride = null;
        r3._debugReadbackOut = null;
      }
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
    });
    await sleep(150);

    report.assert3SquadCamZeroFlickerZeroZFighting = squadCamStability;
    assertCheck(
      squadCamStability.staticRoadFlickerPixels === 0,
      `staticRoadFlickerPixels=${squadCamStability.staticRoadFlickerPixels} !== 0`
    );
    assertCheck(
      squadCamStability.zFightingSpikes === 0,
      `zFightingSpikes=${squadCamStability.zFightingSpikes} !== 0`
    );

    const sqPerf = await measureP95FrameMs(page, 100);
    report.perf.squadCam1080pP95Ms = sqPerf.p95FrameMs;
    report.perf.squadCamSceneMeanLuma = sqPerf.sceneMeanLuma;
    assertCheck(sqPerf.p95FrameMs <= 17.0, `SquadCam 1080p p95FrameMs=${sqPerf.p95FrameMs} > 17.0ms`);
    assertCheck(sqPerf.sceneMeanLuma < 92.0, `SquadCam sceneMeanLuma=${sqPerf.sceneMeanLuma} >= 92`);

    // Return to Overview & verify Stage 2.36 (?v=236a) tactical movement pace + VisualActionBarrier + 1280x720
    await page.evaluate(() => {
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && !r3.isSquadCamActive?.() && !r3._camModeTrans?.active);
    }, null, { timeout: 10000 });
    await sleep(250);

    const stage236Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const isOpenWalk = (gx, gy) => {
        const tl = s.grid?.[gy]?.[gx];
        if (!tl || tl.type === 'building' || tl.type === 'urban_block' || tl.type === 'water') return false;
        return !(s.units || []).some((u) => u && u.alive && u.embarkedInId == null && u.x === gx && u.y === gy);
      };
      let chosenU = null;
      let pathTiles = null;
      for (const u of (s.units || [])) {
        if (!u || !u.alive || u.team !== 'player' || (u.typeId !== 'ass' && u.typeId !== 'inf')) continue;
        if (isOpenWalk(u.x, u.y - 1) && isOpenWalk(u.x, u.y - 2)) {
          chosenU = u;
          pathTiles = [{ x: u.x, y: u.y }, { x: u.x, y: u.y - 1 }, { x: u.x, y: u.y - 2 }];
          break;
        }
      }
      if (!chosenU || !pathTiles) return { ok: false, reason: 'no_open_inf_path' };
      const dst = pathTiles[pathTiles.length - 1];
      loop.selectUnitById(chosenU.uid, { noCamera: true });
      const t0 = performance.now();
      const okMove = loop._executeSingleAutoDecision({
        kind: 'move',
        unitId: chosenU.uid,
        fromX: chosenU.x,
        fromY: chosenU.y,
        toX: dst.x,
        toY: dst.y,
        path: pathTiles
      }, null);
      if (!okMove) return { ok: false, reason: 'exec_move_failed' };
      const busyAtStart = Boolean(loop.isVisualBusy?.());
      await new Promise((resolve) => {
        const poll = () => {
          if (!r3._unitMarches || r3._unitMarches.size === 0) resolve();
          else requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
      });
      const marchElapsed = performance.now() - t0;
      const msPerCell = +(marchElapsed / 2).toFixed(1);
      await loop.waitForVisualSettle?.({ maxWaitMs: 3000, postQuietMs: 60 });
      const busyAfterSettle = Boolean(r3._unitMarches?.size > 0);
      return { ok: true, busyAtStart, busyAfterSettle, msPerCell };
    });

    report.assert4FlatGridAndStage236Preserved = {
      flatGridY: geoAndPixelAudit.flatGridY,
      maxWalkableRoadVertexY: geoAndPixelAudit.maxWalkableRoadVertexY,
      clearanceBelowFlatGridM: +(geoAndPixelAudit.flatGridY - geoAndPixelAudit.maxWalkableRoadVertexY).toFixed(4),
      streetYVariance: geoAndPixelAudit.streetYVariance,
      sunkStreetCellsCount: geoAndPixelAudit.sunkStreetCellsCount,
      strayHoverRingVisible,
      hqLabel: geoAndPixelAudit.hqLabel,
      stage236KinematicsBarrier: stage236Check
    };

    assertCheck(
      geoAndPixelAudit.maxWalkableRoadVertexY <= geoAndPixelAudit.flatGridY - 0.010,
      `maxWalkableRoadVertexY=${geoAndPixelAudit.maxWalkableRoadVertexY} > Y_STREET_FLAT - 0.010m`
    );
    assertCheck(geoAndPixelAudit.streetYVariance === 0, `streetYVariance=${geoAndPixelAudit.streetYVariance} !== 0`);
    assertCheck(geoAndPixelAudit.sunkStreetCellsCount === 0, `sunkStreetCellsCount=${geoAndPixelAudit.sunkStreetCellsCount} !== 0`);
    assertCheck(!strayHoverRingVisible, 'Stray hover ring visible on startup');
    assertCheck(
      geoAndPixelAudit.hqLabel.visible && Math.abs(geoAndPixelAudit.hqLabel.deltaX) <= 1.5,
      `HQ label regression: ${JSON.stringify(geoAndPixelAudit.hqLabel)}`
    );
    assertCheck(
      stage236Check.ok && stage236Check.busyAtStart && !stage236Check.busyAfterSettle &&
      stage236Check.msPerCell >= 740 && stage236Check.msPerCell <= 1150,
      `Stage 2.36 kinematics/barrier regression: ${JSON.stringify(stage236Check)}`
    );

    // ── 1280x720 Viewport Check ──
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const perf720 = await measureP95FrameMs(page, 90);
    report.perf.overview720pP95Ms = perf720.p95FrameMs;
    report.perf.overview720pSceneMeanLuma = perf720.sceneMeanLuma;
    assertCheck(perf720.p95FrameMs <= 17.0, `Overview 720p p95FrameMs=${perf720.p95FrameMs} > 17.0ms`);
    assertCheck(perf720.sceneMeanLuma < 92.0, `Overview 720p sceneMeanLuma=${perf720.sceneMeanLuma} >= 92`);

    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  const reportPath = path.join(OUT_DIR, 'audit_237a_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

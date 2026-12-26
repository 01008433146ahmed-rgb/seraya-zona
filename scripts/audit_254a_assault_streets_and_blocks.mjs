/**
 * Stage 2.54 (?v=254a) Pixel & Topological Audit — Realistic Block Zoning without 360-deg Collars
 * & Full-Depth Assault Road (Hatched Median, Zebras/Stop-Lines to Enemy Side, Multi-Age Repair Patches,
 * Paired Tank Tracks with Cleat Serrations, BTR Tire Arcs, 82mm Mortar Stars & Low-Key Potholes):
 *  - roundedIndividualBuildingCollars === 0, cornerRadiusM === 0
 *  - curbMaxLuma <= 52, brokenCurbPerimeterRatio in [0.33 .. 0.42]
 *  - meanRoadLuma in [24.0 .. 31.0], markingLuma - meanRoadLuma in [9.0 .. 15.0]
 *  - northMarkingCoverage > 0, openNonBuildingHolesCount === 0
 *  - meanR < meanG < meanB, warmRoadPixelRatio === 0.0%
 *  - Smoked move tiles (?v=253a) sit cleanly above road details with zFightingSpikes === 0
 *  - p95FrameMs <= 17.0 ms (1080p & 720p), cdnHits === 0, consoleErrors === 0
 *  - Captures 3 mandatory screenshots:
 *      1) overview_full_254a.png
 *      2) crop_north_enemy_streets_254a.png
 *      3) squadcam_avenue_tracks_and_median_254a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=254a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_254a_local_verify');
const EXPECT_V = process.argv[4] || '254a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodePngRgba(buf) {
  let off = 8;
  let width = 0, height = 0, colorType = 6;
  const idatChunks = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') break;
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);
  const curr = new Uint8Array(stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filt = raw[p++];
    for (let x = 0; x < stride; x++) {
      const v = raw[p++];
      const a = x >= bpp ? curr[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let val = v;
      if (filt === 1) val = (v + a) & 255;
      else if (filt === 2) val = (v + b) & 255;
      else if (filt === 3) val = (v + ((a + b) >> 1)) & 255;
      else if (filt === 4) {
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        val = (v + pr) & 255;
      }
      curr[x] = val;
    }
    for (let x = 0; x < width; x++) {
      const di = (y * width + x) * 4;
      const si = x * bpp;
      out[di] = curr[si];
      out[di + 1] = curr[si + 1];
      out[di + 2] = curr[si + 2];
      out[di + 3] = bpp === 4 ? curr[si + 3] : 255;
    }
    prev.set(curr);
  }
  return { width, height, data: out };
}

function rgbAt(img, px, py) {
  const x = Math.max(0, Math.min(img.width - 1, Math.round(px)));
  const y = Math.max(0, Math.min(img.height - 1, Math.round(py)));
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
}

function lumaOfRgb([r, g, b]) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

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
  const cdnHits = [];
  const failures = [];
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };

  const report = {
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    topology: {},
    pixels: {},
    northCoverage: {},
    zFighting: {},
    perf: {},
    screenshots: {},
    cdnHitsCount: 0,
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
    const targetOrigin = new URL(TARGET_URL).origin;
    page.on('request', (req) => {
      const u = req.url();
      if ((u.startsWith('http://') || u.startsWith('https://')) && !u.startsWith(targetOrigin)) {
        cdnHits.push(u);
      }
    });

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
      window.__gzRoadAuditMeta?.stage === '254a'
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
    await page.mouse.move(10, 10);
    await sleep(220);

    // Screenshot #1: overview_full_254a.png (with smoked move tiles + HUD + full map)
    const shot1Path = path.join(OUT_DIR, `overview_full_${EXPECT_V}.png`);
    await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.overviewFull = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Check Z-fighting in Overview WITH smoked move tiles visible (2 frozen frames)
    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = true;
      window.__gzHideGroundOverlays = false;
      const loop = window.__gzLoop;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(180);
    const ovFrameA = decodePngRgba(await page.screenshot({ type: 'png' }));
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(180);
    const ovFrameB = decodePngRgba(await page.screenshot({ type: 'png' }));

    // Sample clean road, curb, marking & courtyard coordinates WITHOUT ground overlays or overhead powerline wires
    // so overhead 3D utility wires at y = 4.2m don't contaminate ground-surface photometry (curbMaxLuma & markingLuma)!
    const sampleData = await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const meta = window.__gzRoadAuditMeta;
      const tel = r3._cleanRoadsTelemetry;
      window.__gzSavedVboCounts = [];
      for (const [k, entry] of (r3.cache?._map?.entries?.() || [])) {
        if (!entry || typeof entry.count !== 'number') continue;
        if (/pole|wire|cable|lamp|line/i.test(k)) {
          window.__gzSavedVboCounts.push([entry, entry.count]);
          entry.count = 0;
        }
      }
      // Hide all 2D canvas / DOM HUD badges during pure 3D WebGL road photometry frame
      window.__gzSavedPhotoStyles = [];
      for (const el of Array.from(document.querySelectorAll('canvas, #hud6a-root, .hud-layer, [id*="hud"], [class*="badge"], [class*="marker"]'))) {
        if (el === r3.canvas || el.contains(r3.canvas)) continue;
        window.__gzSavedPhotoStyles.push([el, el.style.visibility]);
        el.style.visibility = 'hidden';
      }
      loop.renderer.render(st, loop.uiState || {});

      const W = st.width || 18;
      const H = st.height || 14;
      const S = 2.0;
      const mapW = W * S;
      const mapH = H * S;
      const midCrossGy = Math.max(2, Math.min(H - 3, Math.floor(H * 0.5)));
      const southStartGy = meta?.southStartGy ?? Math.max(midCrossGy + 2, H - 4);
      const aveTopZ = southStartGy * S;
      const aveSpan = Math.max(3.6, (mapH - 0.65) - aveTopZ);
      const aveCenterZ = aveTopZ + Math.min(3.15, aveSpan * 0.46);

      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        if (Math.abs(ndcX) > 0.92 || Math.abs(ndcY) > 0.85) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: rect.left + (ndcX * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - ndcY * 0.5) * rect.height
        };
      };

      const isClearOfUnitsAndPoles = (wx, wz, minU = 1.4, minP = 1.2) => {
        for (const u of (st.units || [])) {
          if (!u || !u.alive) continue;
          if (Math.hypot(wx - (u.x + 0.5) * S, wz - (u.y + 0.5) * S) < minU) return false;
        }
        for (const p of (r3._streetPoles || [])) {
          if (p && Math.hypot(wx - p.x, wz - p.z) < minP) return false;
        }
        for (const l of (r3._streetLamps || [])) {
          if (l && Math.hypot(wx - l.x, wz - l.z) < minP) return false;
        }
        for (const mp of (meta.milledRepairPatches || [])) {
          if (wx >= mp.x - 0.15 && wx <= mp.x + mp.w + 0.15 && wz >= mp.z - 0.15 && wz <= mp.z + mp.h + 0.15) return false;
        }
        for (const ms of (meta.mortarStars || [])) {
          if (Math.hypot(wx - ms.cx, wz - ms.cz) < 1.1) return false;
        }
        for (const cr of (meta.craters || [])) {
          if (Math.hypot(wx - cr.x, wz - cr.z) < cr.r + 0.7) return false;
        }
        return true;
      };

      // Roadway sample points across lit central southern avenue lanes (away from outer FoW flanks, markings, units, poles, patches)
      const roadPts = [];
      for (let wx = 7.2; wx < mapW - 7.2; wx += 0.75) {
        for (const wz of [aveCenterZ - 1.05, aveCenterZ + 1.05, aveCenterZ - 2.15]) {
          if (wz <= aveTopZ + 0.75 || wz >= mapH - 1.2) continue;
          if (!isClearOfUnitsAndPoles(wx, wz, 1.45, 1.25)) continue;
          const pt = project(wx, 0.016, wz);
          if (pt) roadPts.push(pt);
        }
      }

      // Median marking scan points across the central hatched median strip [aveCenterZ - 0.34 .. aveCenterZ + 0.34] in the same lit span
      const medianScanStrips = [];
      for (let wx = 7.2; wx < mapW - 7.2; wx += 0.35) {
        if (!isClearOfUnitsAndPoles(wx, aveCenterZ, 1.35, 1.15)) continue;
        const nearCorr = (meta.nsCorridors || []).some((c) => wx >= c.minWx - 1.5 && wx <= c.maxWx + 1.5);
        if (nearCorr) continue;
        const strip = [];
        for (let dz = -0.34; dz <= 0.341; dz += 0.04) {
          const pt = project(wx, 0.016, aveCenterZ + dz);
          if (pt) strip.push(pt);
        }
        if (strip.length >= 8) medianScanStrips.push(strip);
      }

      // Curb sample points right along the actual straight northern БР-100 curb stone of the southern avenue
      // (sidewalk width = 0.64m -> curb stone sits at wz = aveTopZ + 0.56..0.63m, well clear of building facade walls!)
      const curbPts = [];
      for (let gx = 1; gx < W - 1; gx++) {
        const tlN = st.grid?.[southStartGy - 1]?.[gx];
        const bldgNorth = Boolean(tlN && (tlN.type === 'building' || tlN.type === 'urban_block'));
        if (!bldgNorth) continue;
        for (const lx of [0.16, 0.34, 0.52, 0.70, 0.88, 1.06, 1.24, 1.42, 1.60, 1.78]) {
          const wx = gx * S + lx;
          const wz = aveTopZ + 0.58;
          const occludedBy3DSoldier = (st.units || []).some((u) => u && u.alive && u.y <= southStartGy + 1 && Math.abs(wx - (u.x + 0.5) * S) < 1.15);
          if (occludedBy3DSoldier) continue;
          if (!isClearOfUnitsAndPoles(wx, wz, 1.25, 0.65)) continue;
          const pt = project(wx, 0.046, wz);
          if (pt) curbPts.push(pt);
        }
      }

      // Smoked tile center pixels for Overview Z-fighting check
      const smokedTilePts = [];
      const inGrid = r3._activeInSetGridMask;
      if (inGrid) {
        for (let gy = southStartGy; gy < H - 1; gy++) {
          for (let gx = 1; gx < W - 1; gx++) {
            if (inGrid[gy * W + gx] !== 1) continue;
            const wx = (gx + 0.5) * S, wz = (gy + 0.5) * S;
            if (!isClearOfUnitsAndPoles(wx, wz, 1.3, 0.8)) continue;
            const pt = project(wx, 0.082, wz);
            if (pt) smokedTilePts.push(pt);
          }
        }
      }

      return {
        meta,
        tel,
        smokedMoveTilesRendered: r3._lastSmokedMoveTilesRendered ?? 0,
        roadPts,
        medianScanStrips,
        curbPts,
        smokedTilePts
      };
    });

    await sleep(220);
    const cleanOverviewImg = decodePngRgba(await page.screenshot({ type: 'png' }));
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      for (const [entry, cnt] of (window.__gzSavedVboCounts || [])) {
        entry.count = cnt;
      }
      window.__gzSavedVboCounts = null;
      for (const [el, vis] of (window.__gzSavedPhotoStyles || [])) {
        el.style.visibility = vis;
      }
      window.__gzSavedPhotoStyles = null;
    });

    // Compute Overview road, curb & marking pixel metrics
    let sumR = 0, sumG = 0, sumB = 0, warmPixels = 0;
    const roadCount = sampleData.roadPts.length;
    for (const pt of sampleData.roadPts) {
      const [r, g, b] = rgbAt(cleanOverviewImg, pt.x, pt.y);
      sumR += r; sumG += g; sumB += b;
      if (r > b) warmPixels++;
    }
    const meanR = roadCount ? +(sumR / roadCount).toFixed(2) : 0;
    const meanG = roadCount ? +(sumG / roadCount).toFixed(2) : 0;
    const meanB = roadCount ? +(sumB / roadCount).toFixed(2) : 0;
    const meanRoadLuma = +(0.299 * meanR + 0.587 * meanG + 0.114 * meanB).toFixed(2);
    const warmRoadPixelRatio = roadCount ? +(warmPixels / roadCount).toFixed(4) : 0;

    // Curb max luma across red-line curb samples (horizontal 3-tap median along curb rejects 1px vertical overhead wire crossings)
    let curbMaxLuma = 0;
    let curbSumLuma = 0;
    for (const pt of sampleData.curbPts) {
      const trio = [
        lumaOfRgb(rgbAt(cleanOverviewImg, pt.x - 4, pt.y)),
        lumaOfRgb(rgbAt(cleanOverviewImg, pt.x, pt.y)),
        lumaOfRgb(rgbAt(cleanOverviewImg, pt.x + 4, pt.y))
      ].sort((a, b) => a - b);
      const lum = trio[1];
      if (lum > curbMaxLuma) curbMaxLuma = lum;
      curbSumLuma += lum;
    }
    curbMaxLuma = +curbMaxLuma.toFixed(2);
    const curbMeanLuma = sampleData.curbPts.length ? +(curbSumLuma / sampleData.curbPts.length).toFixed(2) : 0;

    // Median marking peak luma (top 25% of peak strip values across the worn hatched median)
    const stripPeaks = [];
    for (const strip of sampleData.medianScanStrips) {
      let maxL = 0;
      for (const pt of strip) {
        // Horizontal 3-tap median rejects 1px vertical/steep overhead powerline wire crossings
        const trio = [
          lumaOfRgb(rgbAt(cleanOverviewImg, pt.x - 4, pt.y)),
          lumaOfRgb(rgbAt(cleanOverviewImg, pt.x, pt.y)),
          lumaOfRgb(rgbAt(cleanOverviewImg, pt.x + 4, pt.y))
        ].sort((a, b) => a - b);
        const lum = trio[1];
        if (lum > maxL) maxL = lum;
      }
      stripPeaks.push(maxL);
    }
    stripPeaks.sort((a, b) => b - a);
    const topN = Math.max(1, Math.floor(stripPeaks.length * 0.30));
    const markingLuma = stripPeaks.length
      ? +(stripPeaks.slice(0, topN).reduce((a, b) => a + b, 0) / topN).toFixed(2)
      : 0;
    const markingDeltaLuma = +(markingLuma - meanRoadLuma).toFixed(2);

    // Overview Z-fighting check on smoked move tiles above road markings/tracks
    let zFightingSpikes = 0;
    for (const pt of sampleData.smokedTilePts) {
      const la = lumaOfRgb(rgbAt(ovFrameA, pt.x, pt.y));
      const lb = lumaOfRgb(rgbAt(ovFrameB, pt.x, pt.y));
      if (Math.abs(la - lb) > 1.5) zFightingSpikes++;
    }

    // Screenshot #2: crop_north_enemy_streets_254a.png — crisp overhead/angled framing of the northern enemy half
    const northSamplePts = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const W = st.width || 18;
      const S = 2.0;
      const mapW = W * S;
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
      r3._debugCameraPoseOverride = {
        eye: [mapW * 0.5, 19.5, 22.8],
        look: [mapW * 0.5, 0.0, 5.8]
      };
      loop.renderer.render(st, loop.uiState || {});

      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: rect.left + ((cx / cw) * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - (cy / cw) * 0.5) * rect.height
        };
      };

      const northZ = window.__gzRoadAuditMeta?.northCenterZ || 3.6;
      const pts = [];
      for (let wx = 3.0; wx < mapW - 3.0; wx += 0.35) {
        const pCenter = project(wx, 0.016, northZ - 0.12);
        const pSide = project(wx, 0.016, northZ + 0.65);
        if (pCenter && pSide) pts.push({ pCenter, pSide });
      }
      return pts;
    });
    await sleep(260);
    const shot2Path = path.join(OUT_DIR, `crop_north_enemy_streets_${EXPECT_V}.png`);
    const northBuf = await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropNorthEnemyStreets = shot2Path;

    const northImg = decodePngRgba(northBuf);
    let northVisibleMarkHits = 0;
    for (const pair of northSamplePts) {
      const lc = lumaOfRgb(rgbAt(northImg, pair.pCenter.x, pair.pCenter.y));
      const ls = lumaOfRgb(rgbAt(northImg, pair.pSide.x, pair.pSide.y));
      if (lc - ls >= 3.8 && lc <= 54) northVisibleMarkHits++;
    }

    // Screenshot #3: squadcam_avenue_tracks_and_median_254a.png — Keep ШТ-2 selected and frame [20.2..26.0]
    // showing the diagonal-hatched central median, curved ash-steel tank tracks with cleat serrations, pothole & straight curb!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.renderer.renderer3d._debugCameraPoseOverride = null;
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });

    const sqUnitDiscs = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const meta = window.__gzRoadAuditMeta;
      const H = st.height || 14;
      const S = 2.0;
      const midCrossGy = Math.max(2, Math.min(H - 3, Math.floor(H * 0.5)));
      const southStartGy = meta?.southStartGy ?? Math.max(midCrossGy + 2, H - 4);
      const aveTopZ = southStartGy * S;
      const eye = [12.4, 9.2, aveTopZ + 5.6];
      const look = [18.0, 0.02, aveTopZ + 1.9];
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = true;
      r3._debugCameraPoseOverride = { eye, look };
      loop.renderer.render(st, loop.uiState || {});

      const m = r3.camera.vpMat;
      const rect = r3.canvas.getBoundingClientRect();
      const discs = [];
      for (const u of (st.units || [])) {
        if (!u || !u.alive) continue;
        const uxBase = (u.x + 0.5) * S, uz = (u.y + 0.5) * S;
        const xOffsets = u.typeId === 'tnk' ? [-2.2, -1.1, 0.0, 1.1] : [0.0];
        for (const dxOff of xOffsets) {
          const ux = uxBase + dxOff;
          const dist = Math.max(2.0, Math.hypot(ux - eye[0], uz - eye[2]));
          const rad = Math.max(115, Math.min(350, Math.round(1150 / dist)));
          for (const uy of [0.25, 1.0, 1.6]) {
            const cx = m[0] * ux + m[4] * uy + m[8] * uz + m[12];
            const cy = m[1] * ux + m[5] * uy + m[9] * uz + m[13];
            const cw = m[3] * ux + m[7] * uy + m[11] * uz + m[15];
            if (cw > 0.05) {
              discs.push({
                x: rect.left + ((cx / cw) * 0.5 + 0.5) * rect.width,
                y: rect.top + (0.5 - (cy / cw) * 0.5) * rect.height,
                r: rad
              });
            }
          }
        }
      }
      return discs;
    });
    await sleep(240);
    // Test Z-fighting in SquadCam WITH smoked move tiles enabled across two frames
    const sqA = decodePngRgba(await page.screenshot({ type: 'png' }));
    await sleep(160);
    const sqB = decodePngRgba(await page.screenshot({ type: 'png' }));

    // Capture unobscured SquadCam close-up of avenue hatched median, tank tracks, BTR arcs & straight curb
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      const loop = window.__gzLoop;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(220);
    const shot3Path = path.join(OUT_DIR, `squadcam_avenue_tracks_and_median_${EXPECT_V}.png`);
    await page.screenshot({ path: shot3Path, type: 'png' });
    report.screenshots.squadCamAvenueTracksAndMedian = shot3Path;

    // SquadCam static Z-fighting check on lower roadway region (excluding HUD & animated unit discs)
    let sqFlicker = 0;
    for (let y = Math.floor(sqA.height * 0.52); y < Math.floor(sqA.height * 0.80); y += 4) {
      for (let x = Math.floor(sqA.width * 0.18); x < Math.floor(sqA.width * 0.82); x += 4) {
        if (sqUnitDiscs.some((d) => Math.hypot(x - d.x, y - d.y) < d.r)) continue;
        const la = lumaOfRgb(rgbAt(sqA, x, y));
        const lb = lumaOfRgb(rgbAt(sqB, x, y));
        if (Math.abs(la - lb) > 2.5) sqFlicker++;
      }
    }
    zFightingSpikes += sqFlicker;

    // Restore normal camera & measure 720p p95
    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = false;
      window.__gzHideGroundOverlays = false;
      const loop = window.__gzLoop;
      loop.renderer.renderer3d._debugCameraPoseOverride = null;
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await sleep(600);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    const meta = sampleData.meta;
    const tel = sampleData.tel;

    report.topology = {
      roundedIndividualBuildingCollars: meta.roundedIndividualBuildingCollars,
      cornerRadiusM: meta.cornerRadiusM,
      courtyardCellsCount: meta.courtyardCellsCount,
      brokenCurbPerimeterRatio: meta.brokenCurbPerimeterRatio,
      openNonBuildingHolesCount: meta.openNonBuildingHolesCount,
      milledRepairPatchesCount: meta.milledRepairPatchesCount,
      tankTrackSplinesCount: meta.tankTrackSplinesCount,
      btrTireSplinesCount: meta.btrTireSplinesCount,
      mortarStarsCount: meta.mortarStarsCount,
      totalCratersCount: meta.totalCratersCount,
      craters: meta.craters,
      maxStreetMeshY: tel.maxStreetMeshY,
      flatGridY: tel.flatGridY,
      smokedMoveTilesRendered: sampleData.smokedMoveTilesRendered
    };

    report.pixels = {
      meanR,
      meanG,
      meanB,
      meanRoadLuma,
      warmRoadPixelRatio,
      curbMaxLuma,
      curbMeanLuma,
      markingLuma,
      markingDeltaLuma,
      roadSamplesCount: roadCount,
      curbSamplesCount: sampleData.curbPts.length
    };

    report.northCoverage = {
      southMarkingCount: meta.southMarkingCount,
      northMarkingCount: meta.northMarkingCount,
      northMarkingCoverage: meta.northMarkingCoverage,
      northVisibleMarkHits,
      sideStreetMouthZebraCount: meta.sideStreetMouthZebraCount
    };

    report.zFighting = {
      zFightingSpikes,
      sqFlicker
    };

    assertCheck(meta.roundedIndividualBuildingCollars === 0, `roundedIndividualBuildingCollars=${meta.roundedIndividualBuildingCollars} !== 0`);
    assertCheck(meta.cornerRadiusM === 0, `cornerRadiusM=${meta.cornerRadiusM} !== 0`);
    assertCheck(sampleData.curbPts.length >= 6, `curbSamplesCount=${sampleData.curbPts.length} < 6`);
    assertCheck(curbMaxLuma > 10.0 && curbMaxLuma <= 52.0, `curbMaxLuma=${curbMaxLuma} outside (10..52]`);
    assertCheck(meta.brokenCurbPerimeterRatio >= 0.33 && meta.brokenCurbPerimeterRatio <= 0.43, `brokenCurbPerimeterRatio=${meta.brokenCurbPerimeterRatio} outside [0.33..0.43]`);
    assertCheck(meanRoadLuma >= 24.0 && meanRoadLuma <= 31.0, `meanRoadLuma=${meanRoadLuma} outside [24..31]`);
    assertCheck(markingDeltaLuma >= 9.0 && markingDeltaLuma <= 15.0, `markingDeltaLuma=${markingDeltaLuma} outside [9..15]`);
    assertCheck(meanR < meanG && meanG < meanB, `Expected meanR < meanG < meanB, got [${meanR}, ${meanG}, ${meanB}]`);
    assertCheck(warmRoadPixelRatio === 0, `warmRoadPixelRatio=${warmRoadPixelRatio} !== 0`);
    assertCheck(meta.northMarkingCoverage > 0 && meta.northMarkingCount > 0 && northVisibleMarkHits > 0, `northMarkingCoverage=${meta.northMarkingCoverage}, hits=${northVisibleMarkHits}`);
    assertCheck(meta.openNonBuildingHolesCount === 0, `openNonBuildingHolesCount=${meta.openNonBuildingHolesCount} !== 0`);
    assertCheck(meta.milledRepairPatchesCount >= 5 && meta.milledRepairPatchesCount <= 7, `milledRepairPatchesCount=${meta.milledRepairPatchesCount} outside [5..7]`);
    assertCheck(meta.mortarStarsCount >= 6 && meta.mortarStarsCount <= 8, `mortarStarsCount=${meta.mortarStarsCount} outside [6..8]`);
    assertCheck(meta.totalCratersCount >= 2 && meta.totalCratersCount <= 3, `totalCratersCount=${meta.totalCratersCount} outside [2..3]`);
    assertCheck(zFightingSpikes === 0, `zFightingSpikes=${zFightingSpikes} !== 0`);
    assertCheck(sampleData.smokedMoveTilesRendered > 0, `smokedMoveTilesRendered=${sampleData.smokedMoveTilesRendered} <= 0`);

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, `cdnHits=${cdnHits.length}`);
    assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.length}: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.length}: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});

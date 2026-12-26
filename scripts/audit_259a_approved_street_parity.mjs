import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=259a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_259a_local_verify');
const EXPECT_V = process.argv[4] || '259a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(buf) {
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  let rOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rOff++];
    for (let i = 0; i < stride; i++) {
      const x = raw[rOff++];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      if (filter === 0) curRow[i] = x;
      else if (filter === 1) curRow[i] = (x + a) & 255;
      else if (filter === 2) curRow[i] = (x + b) & 255;
      else if (filter === 3) curRow[i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) curRow[i] = (x + paethPredictor(a, b, c)) & 255;
    }
    prevRow.set(curRow);
    for (let x = 0; x < width; x++) {
      const si = x * bpp;
      const di = (y * width + x) * 4;
      rgba[di] = curRow[si];
      rgba[di + 1] = curRow[si + 1];
      rgba[di + 2] = curRow[si + 2];
      rgba[di + 3] = bpp === 4 ? curRow[si + 3] : 255;
    }
  }
  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const makeChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const tBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0);
    return Buffer.concat([len, tBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4).copy(raw, y * (1 + width * 4) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))]);
}

function saveCropPng(img, x0, y0, cw, ch, outPath) {
  const sx0 = Math.max(0, Math.min(img.width - 1, Math.round(x0)));
  const sy0 = Math.max(0, Math.min(img.height - 1, Math.round(y0)));
  const w = Math.max(1, Math.min(img.width - sx0, Math.round(cw)));
  const h = Math.max(1, Math.min(img.height - sy0, Math.round(ch)));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcOff = ((sy0 + y) * img.width + sx0) * 4;
    const dstOff = y * w * 4;
    out.set(img.rgba.subarray(srcOff, srcOff + w * 4), dstOff);
  }
  fs.writeFileSync(outPath, encodePngRgba(w, h, out));
}

function saveSideBySideFlanksCrop(img, outPath) {
  // Composite left flank (x=0..460, y=420..880) + right flank (x=1460..1920, y=420..880) side by side
  const fw = 460, fh = 460;
  const gap = 8;
  const totalW = fw * 2 + gap;
  const out = new Uint8Array(totalW * fh * 4);
  for (let y = 0; y < fh; y++) {
    const sy = 420 + y;
    const dstRow = y * totalW * 4;
    out.set(img.rgba.subarray((sy * img.width + 0) * 4, (sy * img.width + fw) * 4), dstRow);
    out.set(img.rgba.subarray((sy * img.width + (img.width - fw)) * 4, (sy * img.width + img.width) * 4), dstRow + (fw + gap) * 4);
  }
  fs.writeFileSync(outPath, encodePngRgba(totalW, fh, out));
}

function rgbAt(img, x, y) {
  const ix = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const o = (iy * img.width + ix) * 4;
  return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
}

function lumaOfRgb([r, g, b]) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function isHudFreeOverviewPixel(x, y, w = 1920, h = 1080) {
  if (x < 14 || x > w - 14 || y < 10 || y > h - 148) return false;
  if (x > w - 355 && y < 220) return false;
  if (x < 260 && y > h - 320) return false;
  return true;
}

async function measureP95FrameMs(page, sampleFrames = 90) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 12;
    function step(now) {
      const dt = now - last;
      last = now;
      if (warm > 0) warm--;
      else dts.push(dt);
      if (dts.length < n) requestAnimationFrame(step);
      else {
        dts.sort((a, b) => a - b);
        const idx = Math.min(dts.length - 1, Math.floor(dts.length * 0.95));
        resolve(+(dts[idx] || 0).toFixed(2));
      }
    }
    requestAnimationFrame(step);
  }), sampleFrames);
}

async function run() {
  const failures = [];
  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    ok: false,
    stage: '259a',
    url: TARGET_URL,
    cacheBustVerified: false,
    roadAndBorder: {},
    markingsAndTracks: {},
    smokedMoveTiles: {},
    propsAndOutskirts: {},
    invariants: {},
    perf: {},
    screenshots: {},
    cdnHitsCount: 0,
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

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
      window.__gzStreetProps256aMeta?.stage === '256a'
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
    await sleep(2200);
    await page.mouse.move(10, 10);
    await sleep(250);

    // Screenshot #1: full_1080p_approved_parity_259a.png
    const shot1Path = path.join(OUT_DIR, `full_1080p_approved_parity_${EXPECT_V}.png`);
    const ovBuf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pApprovedParity = shot1Path;
    const ovImg = decodePngRgba(ovBuf);

    // Screenshot #2 & #3 crops directly from 1080p Overview PNG
    const shot2Path = path.join(OUT_DIR, `crop_smoked_tiles_and_median_${EXPECT_V}.png`);
    saveCropPng(ovImg, 440, 420, 1040, 460, shot2Path);
    report.screenshots.cropSmokedTilesAndMedian = shot2Path;

    const shot3Path = path.join(OUT_DIR, `crop_flanks_seamless_border_${EXPECT_V}.png`);
    saveSideBySideFlanksCrop(ovImg, shot3Path);
    report.screenshots.cropFlanksSeamlessBorder = shot3Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    const plan = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const S = 2.0;
      const W = st.width || 18;
      const H = st.height || 14;
      const mapW = W * S;
      const mapH = H * S;
      const topo = r3._lastRoadTopoMeta || {};
      const southStartGy = Number.isFinite(topo.southStartGy) ? topo.southStartGy : 10;
      const aveTopZ = southStartGy * S;
      const aveSpan = Math.max(3.6, (mapH - 0.65) - aveTopZ);
      const aveCenterZ = aveTopZ + Math.min(3.00, aveSpan * 0.44);
      const nsCorridors = Array.isArray(topo.nsCorridors) ? topo.nsCorridors : [];

      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        const ndcX = cx / cw, ndcY = cy / cw;
        if (Math.abs(ndcX) > 0.98 || Math.abs(ndcY) > 0.94) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: +(rect.left + (ndcX * 0.5 + 0.5) * rect.width).toFixed(2),
          y: +(rect.top + (0.5 - ndcY * 0.5) * rect.height).toFixed(2),
          wx: +wx.toFixed(3),
          wz: +wz.toFixed(3)
        };
      };

      const moveSet = new Set();
      const moves = [];
      const mask = r3._activeInSetPerimMask;
      if (mask && mask.length >= W * H) {
        for (let gy = 0; gy < H; gy++) {
          for (let gx = 0; gx < W; gx++) {
            if (mask[gy * W + gx] === 1) {
              moveSet.add(`${gx},${gy}`);
              moves.push({ x: gx, y: gy });
            }
          }
        }
      }

      const units = (st.units || []).filter((u) => u && u.alive !== false);
      const isNearAnyUnitOrBadge = (wx, wz, padM = 1.25) => {
        for (const u of units) {
          const ux = (u.x + 0.5) * S;
          const uz = (u.y + 0.5) * S;
          if (Math.hypot(wx - ux, wz - uz) < padM) return true;
          if (Math.abs(wx - ux) < 1.05 && wz < uz && wz > uz - 2.35) return true;
        }
        return false;
      };

      const propsMeta = window.__gzStreetProps256aMeta || {};
      const southAvenueCars = (propsMeta.burnedCars || []).filter((c) => c.cz >= aveTopZ - 0.5);
      const southAvenueFbs = (propsMeta.fbsPairs || []).filter((f) => f.cz >= aveTopZ - 0.5);

      // 1) Open asphalt samples outside move tiles & markings
      const openRoadPts = [];
      for (let wz = aveTopZ + 0.75; wz <= mapH - 1.30; wz += 0.32) {
        if (Math.abs(wz - aveCenterZ) < 0.50) continue;
        if (Math.abs(Math.abs(wz - aveCenterZ) - 1.55) < 0.25) continue;
        for (let wx = 4.2; wx <= mapW - 3.2; wx += 0.35) {
          const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
          if (moveSet.has(`${gx},${gy}`)) continue;
          if (isNearAnyUnitOrBadge(wx, wz, 1.35)) continue;
          const p = project(wx, 0.016, wz);
          if (p) openRoadPts.push(p);
        }
      }

      // 2) Border step samples right inside vs right outside the right flank edge (avoiding flank zebra stripes at wx = mapW - 1.35 +/- 0.7)
      const borderPairs = [];
      for (let wz = aveTopZ + 0.8; wz <= aveTopZ + 5.2; wz += 0.35) {
        if (Math.abs(wz - aveCenterZ) < 0.5) continue;
        const pInR = project(mapW - 0.25, 0.016, wz);
        const pOutR = project(mapW + 0.35, 0.016, wz);
        if (pInR && pOutR) borderPairs.push({ pIn: pInR, pOut: pOutR });
      }

      // 3) Mid-avenue zebra check points (between cols 2 and gridW-3 around wx = 17.0, wz = 24.0..26.0 where old ladder sat)
      const midAvenueZebraCheckPts = [];
      for (let wz = aveTopZ + 3.65; wz <= aveTopZ + 5.65; wz += 0.14) {
        if (Math.abs(wz - (aveCenterZ + 1.56)) < 0.22) continue;
        for (let wx = 16.0; wx <= 18.0; wx += 0.18) {
          if (isNearAnyUnitOrBadge(wx, wz, 1.25)) continue;
          const p = project(wx, 0.016, wz);
          if (p) midAvenueZebraCheckPts.push(p);
        }
      }

      // 4) Central hatched median & northern corridor marking points
      const medianMarkPts = [];
      for (let wx = 5.5; wx <= mapW - 4.0; wx += 0.10) {
        for (const zOff of [-0.26, 0.26, 0.0]) {
          const wz = aveCenterZ + zOff;
          if (isNearAnyUnitOrBadge(wx, wz, 1.10)) continue;
          const p = project(wx, 0.016, wz);
          if (p) {
            const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
            medianMarkPts.push({ ...p, inTile: moveSet.has(`${gx},${gy}`) });
          }
        }
      }

      const northMarkPts = [];
      for (const corr of nsCorridors) {
        const cx = corr.centerWx;
        // Exact northern corridor centerline (dx = 0) & northern intersection mouth zebras (wz ~ 6.6..7.9 & 12.6..13.9)
        for (let wz = 6.6; wz <= 13.8; wz += 0.16) {
          if (isNearAnyUnitOrBadge(cx, wz, 1.05)) continue;
          const p = project(cx, 0.016, wz);
          if (p) northMarkPts.push(p);
        }
      }

      // 5) Track spline samples (should be DARK-graphite, maxTrackPixelLuma <= screenRoadLuma + 4.5, NO bright light-grey rails!)
      const trackCheckPts = [];
      for (const baseTx of [13.0, 21.0]) {
        for (let wz = aveTopZ + 0.65; wz <= aveTopZ + 4.15; wz += 0.18) {
          if (Math.abs(wz - aveCenterZ) < 0.52) continue;
          if (Math.abs(Math.abs(wz - aveCenterZ) - 1.55) < 0.26) continue;
          for (const side of [-1.0, 1.0]) {
            const wx = baseTx + side;
            if (isNearAnyUnitOrBadge(wx, wz, 1.35)) continue;
            const p = project(wx, 0.016, wz);
            if (p) trackCheckPts.push(p);
          }
        }
      }

      // 6) Smoked move tile fill & 12.4cm seam samples
      const moveTileFillPts = [];
      const moveTileSeamPts = [];
      for (const m of moves) {
        const gx = m.x, gy = m.y;
        if (gy < southStartGy) continue;
        const tt = st.grid?.[gy]?.[gx]?.type;
        if (tt === 'building' || tt === 'urban_block') continue;
        const cx = (gx + 0.5) * S, cz = (gy + 0.5) * S;
        if (isNearAnyUnitOrBadge(cx, cz, 1.25)) continue;
        for (const [ox, oz] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
          const wx = cx + ox, wz = cz + oz;
          if (Math.abs(wz - aveCenterZ) < 0.55) continue;
          if (Math.abs(Math.abs(wz - aveCenterZ) - 1.55) < 0.28) continue;
          const p = project(wx, 0.022, wz);
          if (p) moveTileFillPts.push(p);
        }
        if (moveSet.has(`${gx + 1},${gy}`)) {
          const sx = (gx + 1) * S;
          for (const oz of [-0.42, 0.42]) {
            const sz = cz + oz;
            if (Math.abs(sz - aveCenterZ) < 0.55) continue;
            if (isNearAnyUnitOrBadge(sx, sz, 1.20)) continue;
            const sp = project(sx, 0.016, sz);
            const lp = project(sx - 0.32, 0.022, sz);
            const rp = project(sx + 0.32, 0.022, sz);
            if (sp && lp && rp) moveTileSeamPts.push({ seam: sp, leftFill: lp, rightFill: rp });
          }
        }
      }

      return {
        openRoadPts,
        borderPairs,
        midAvenueZebraCheckPts,
        medianMarkPts,
        northMarkPts,
        trackCheckPts,
        moveTileFillPts,
        moveTileSeamPts,
        southAvenueCarAndCubeCount: southAvenueCars.length + southAvenueFbs.length,
        propsMeta,
        buildings255aMeta: window.__gzBuildings255aMeta || {},
        cleanRoadsMeta: r3._cleanRoadsTelemetry || {},
        outerLitWinsMeta: r3._outerLitWindowsTelemetry || {},
        moveTileMeta: {
          smokedMoveTilesRendered: r3._lastSmokedMoveTilesRendered,
          enemyMoveTilesRendered: r3._lastEnemyMoveTilesRendered,
          hoverActive: r3._lastHoverMoveTileActive,
          whitePerimeterVertices: r3._lastWhitePerimeterVertices,
          interiorDashedLineVertices: r3._lastInteriorDashedLineVertices,
          insetM: r3._lastMoveTileInsetM
        }
      };
    });

    // Clean deselected reference screenshot for exact delta measurements
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop?.renderer?.renderer3d;
      if (loop?.state) {
        loop.state.selectedUnitId = null;
        loop.state.hoverTile = null;
        if (r3) {
          r3._hasActivePerimUnitEdges = false;
          r3._activeMovePerimLoopsCount = 0;
          r3._flatLinesForceRefresh = true;
          r3._invalidateFlatLines?.();
        }
      }
    });
    await sleep(300);
    const cleanImg = decodePngRgba(await page.screenshot({ type: 'png' }));

    // 1) Open road photometry + seamless border check
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0, warmCnt = 0, roadN = 0;
    for (const p of plan.openRoadPts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const [r, g, b] = rgbAt(ovImg, p.x, p.y);
      const lum = lumaOfRgb([r, g, b]);
      if (lum < 14 || lum > 34) continue;
      sumR += r; sumG += g; sumB += b; sumLum += lum;
      if (r > g + 3 && g > b + 3) warmCnt++;
      roadN++;
    }
    const meanR = +(sumR / Math.max(1, roadN)).toFixed(2);
    const meanG = +(sumG / Math.max(1, roadN)).toFixed(2);
    const meanB = +(sumB / Math.max(1, roadN)).toFixed(2);
    const screenRoadLuma = +(sumLum / Math.max(1, roadN)).toFixed(2);
    const warmRoadPixelRatio = +((warmCnt / Math.max(1, roadN)) * 100).toFixed(3);

    const borderDiffs = [];
    for (const bp of plan.borderPairs) {
      if (!isHudFreeOverviewPixel(bp.pIn.x, bp.pIn.y) || !isHudFreeOverviewPixel(bp.pOut.x, bp.pOut.y)) continue;
      const lIn = lumaOfRgb(rgbAt(cleanImg, bp.pIn.x, bp.pIn.y));
      const lOut = lumaOfRgb(rgbAt(cleanImg, bp.pOut.x, bp.pOut.y));
      borderDiffs.push(Math.abs(lIn - lOut));
    }
    const borderStepDeltaLuma = borderDiffs.length > 0
      ? +(borderDiffs.reduce((s, v) => s + v, 0) / borderDiffs.length).toFixed(2)
      : 0;

    report.roadAndBorder = {
      roadSamples: roadN,
      screenRoadLuma,
      meanR,
      meanG,
      meanB,
      bMinusR: +(meanB - meanR).toFixed(2),
      warmRoadPixelRatio,
      borderStepDeltaLuma
    };
    assertCheck(roadN >= 40, `Insufficient open road samples (${roadN})`);
    assertCheck(screenRoadLuma >= 20.0 && screenRoadLuma <= 25.0, `screenRoadLuma=${screenRoadLuma} outside [20.0..25.0]`);
    assertCheck(meanR < meanG && meanG < meanB, `Road RGB [${meanR}, ${meanG}, ${meanB}] violates meanR < meanG < meanB`);
    assertCheck(warmRoadPixelRatio === 0, `warmRoadPixelRatio=${warmRoadPixelRatio}% !== 0.0%`);
    assertCheck(borderStepDeltaLuma <= 2.5, `borderStepDeltaLuma=${borderStepDeltaLuma} > 2.5`);

    // 2) Markings & Tracks check (midAvenueZebraPixels === 0, screenMarkingLuma in 36..46, maxTrackPixelLuma <= screenRoadLuma + 4.5)
    let midAvenueZebraPixels = 0;
    for (const p of plan.midAvenueZebraCheckPts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const [r, g, b] = rgbAt(cleanImg, p.x, p.y);
      const lum = lumaOfRgb([r, g, b]);
      // Count grey road-paint pixels only (ignore transient warm orange ember VFX sparks where r - b > 25)
      if (lum >= screenRoadLuma + 11.0 && Math.abs(r - b) < 20) midAvenueZebraPixels++;
    }

    const measureMarkings = (pts, imgRef, minLum, maxLum = 52) => {
      const hits = [];
      for (const p of pts) {
        if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
        let best = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const l = lumaOfRgb(rgbAt(imgRef, p.x + dx, p.y + dy));
            if (l > best && l <= maxLum) best = l;
          }
        }
        if (best >= minLum) hits.push(best);
      }
      hits.sort((a, b) => a - b);
      if (hits.length === 0) return { count: 0, meanLuma: 0 };
      const top = hits.slice(Math.floor(hits.length * 0.40));
      return { count: hits.length, meanLuma: +(top.reduce((s, v) => s + v, 0) / top.length).toFixed(2) };
    };

    const medianMark = measureMarkings(plan.medianMarkPts, cleanImg, screenRoadLuma + 11.0);
    const northMark = measureMarkings(plan.northMarkPts, cleanImg, screenRoadLuma + 10.0);

    const trackLumas = [];
    for (const p of plan.trackCheckPts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const l = lumaOfRgb(rgbAt(cleanImg, p.x, p.y));
      if (l >= 14 && l <= 44) trackLumas.push(l);
    }
    trackLumas.sort((a, b) => a - b);
    const p90TrackLuma = trackLumas.length ? +trackLumas[Math.min(trackLumas.length - 1, Math.floor(trackLumas.length * 0.90))].toFixed(2) : 0;

    report.markingsAndTracks = {
      midAvenueZebraPixels,
      medianMark,
      northMark,
      p90TrackLuma,
      maxAllowedTrackLuma: +(screenRoadLuma + 4.5).toFixed(2)
    };
    assertCheck(midAvenueZebraPixels === 0, `midAvenueZebraPixels=${midAvenueZebraPixels} !== 0`);
    assertCheck(medianMark.count >= 15 && medianMark.meanLuma >= 36.0 && medianMark.meanLuma <= 46.0, `medianMark=${JSON.stringify(medianMark)} outside [36.0..46.0]`);
    assertCheck(northMark.count >= 15 && northMark.meanLuma >= 36.0 && northMark.meanLuma <= 46.0, `northMark=${JSON.stringify(northMark)} outside [36.0..46.0]`);
    assertCheck(p90TrackLuma <= screenRoadLuma + 4.5, `p90TrackLuma=${p90TrackLuma} > ${(screenRoadLuma + 4.5).toFixed(2)}`);

    // 3) Smoked Move Tiles (screenTileLuma - screenRoadLuma in +10.5..+14.5, gapLuma <= 25.5, median visible through tiles)
    const tileLumas = [];
    const tileDeltas = [];
    for (const p of plan.moveTileFillPts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const baseL = lumaOfRgb(rgbAt(cleanImg, p.x, p.y));
      const tileL = lumaOfRgb(rgbAt(ovImg, p.x, p.y));
      if (baseL >= 16 && baseL <= 29) {
        const d = tileL - baseL;
        if (d > 5.0 && d < 22.0) {
          tileLumas.push(tileL);
          tileDeltas.push(d);
        }
      }
    }
    const screenTileLuma = tileLumas.length ? +(tileLumas.reduce((s, v) => s + v, 0) / tileLumas.length).toFixed(2) : 0;
    const tileDeltaLuma = tileDeltas.length ? +(tileDeltas.reduce((s, v) => s + v, 0) / tileDeltas.length).toFixed(2) : 0;

    const gapLumas = [];
    for (const sm of plan.moveTileSeamPts) {
      if (!isHudFreeOverviewPixel(sm.seam.x, sm.seam.y)) continue;
      let minGap = 999;
      for (let dx = -2; dx <= 2; dx++) {
        const l = lumaOfRgb(rgbAt(ovImg, sm.seam.x + dx, sm.seam.y));
        if (l < minGap) minGap = l;
      }
      const adj = 0.5 * (lumaOfRgb(rgbAt(ovImg, sm.leftFill.x, sm.leftFill.y)) + lumaOfRgb(rgbAt(ovImg, sm.rightFill.x, sm.rightFill.y)));
      if (adj - minGap >= 6.0) gapLumas.push(minGap);
    }
    const meanGapLuma = gapLumas.length ? +(gapLumas.reduce((s, v) => s + v, 0) / gapLumas.length).toFixed(2) : 99;
    const medianUnderTiles = measureMarkings(plan.medianMarkPts.filter((p) => p.inTile), ovImg, screenTileLuma + 6.0);

    report.smokedMoveTiles = {
      tileSamples: tileDeltas.length,
      screenTileLuma,
      tileDeltaLuma,
      insetM: plan.moveTileMeta.insetM,
      gapVerifiedCount: gapLumas.length,
      meanGapLuma,
      medianUnderTilesCount: medianUnderTiles.count,
      hoverActiveAtStart: plan.moveTileMeta.hoverActive,
      whitePerimeterVertices: plan.moveTileMeta.whitePerimeterVertices,
      interiorDashedLineVertices: plan.moveTileMeta.interiorDashedLineVertices
    };
    assertCheck(tileDeltaLuma >= 10.5 && tileDeltaLuma <= 14.5, `tileDeltaLuma=${tileDeltaLuma} outside [+10.5..+14.5]`);
    assertCheck(gapLumas.length >= 3 && meanGapLuma <= 25.5, `gapLuma=${meanGapLuma} > 25.5 or count=${gapLumas.length}`);
    assertCheck(medianUnderTiles.count >= 8, `Median not readable through smoked tiles (count=${medianUnderTiles.count})`);
    assertCheck(!plan.moveTileMeta.hoverActive, 'hoverCell must be OFF by default at start');
    assertCheck(plan.moveTileMeta.whitePerimeterVertices === 0 && plan.moveTileMeta.interiorDashedLineVertices === 0, 'Perimeter/dashed line vertices !== 0');

    // 4) Street Props & Outskirts Windows Parity (southAvenueCarAndCubeCount === 0, leftAndNorthOutskirtsYellowWindows === 0, rightOutskirtsWarmWindows > 0)
    // Check left outskirts facades (x=4..220, y=10..520) for any yellow window blocks (excluding single-pixel VFX fire sparks)
    let leftAndNorthYellowPx = 0;
    for (let y = 10; y <= 520; y += 2) {
      for (let x = 4; x <= 220; x += 2) {
        const [r, g, b] = rgbAt(ovImg, x, y);
        const lum = lumaOfRgb([r, g, b]);
        if (r > g + 22 && g > b + 18 && r >= 95 && lum >= 55) leftAndNorthYellowPx++;
      }
    }
    let rightOutskirtsWarmPx = 0;
    for (const [x0, y0, x1, y1] of [[1590, 10, 1732, 220], [1740, 218, 1919, 620]]) {
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const [r, g, b] = rgbAt(ovImg, x, y);
          const lum = lumaOfRgb([r, g, b]);
          if (r > g + 14 && g > b + 8 && r >= 68 && lum >= 40) rightOutskirtsWarmPx++;
        }
      }
    }

    report.propsAndOutskirts = {
      southAvenueCarAndCubeCount: plan.southAvenueCarAndCubeCount,
      burnedCarsTotal: plan.propsMeta.burnedCarsCount,
      fbsBlocksTotal: plan.propsMeta.fbsBlocksTotalCount,
      unitPropCollisionCount: plan.propsMeta.unitPropCollisionCount,
      walkableCellCenterOverlapCount: plan.propsMeta.walkableCellCenterOverlapCount,
      combatZoneLitYellowWindows: plan.buildings255aMeta.combatZoneLitYellowWindows ?? 0,
      leftAndNorthYellowPx,
      rightOutskirtsWarmPx,
      outerLitWindowsVboCount: plan.outerLitWinsMeta.outerLitWindowsCount ?? 0,
      roundedIndividualBuildingCollars: plan.cleanRoadsMeta.roundedIndividualBuildingCollars ?? 0
    };
    assertCheck(plan.southAvenueCarAndCubeCount === 0, `southAvenueCarAndCubeCount=${plan.southAvenueCarAndCubeCount} !== 0`);
    assertCheck(plan.propsMeta.burnedCarsCount <= 2, `burnedCarsCount=${plan.propsMeta.burnedCarsCount} > 2`);
    assertCheck(plan.propsMeta.unitPropCollisionCount === 0, 'unitPropCollisionCount !== 0');
    assertCheck(plan.propsMeta.walkableCellCenterOverlapCount === 0, 'walkableCellCenterOverlapCount !== 0');
    assertCheck((plan.buildings255aMeta.combatZoneLitYellowWindows ?? 0) === 0, 'combatZoneLitYellowWindows !== 0');
    assertCheck(leftAndNorthYellowPx === 0, `leftAndNorthOutskirtsYellowWindows=${leftAndNorthYellowPx} !== 0`);
    assertCheck(rightOutskirtsWarmPx > 0, `rightOutskirtsWarmWindows=${rightOutskirtsWarmPx} === 0`);
    assertCheck((plan.cleanRoadsMeta.roundedIndividualBuildingCollars ?? 0) === 0, 'roundedIndividualBuildingCollars !== 0');

    // 5) 1280x720 Viewport Pass
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    report.perf.viewport720pP95Ms = await measureP95FrameMs(page, 70);
    assertCheck(report.perf.viewport720pP95Ms <= 17.0, `720p p95=${report.perf.viewport720pP95Ms} > 17.0`);

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, `External CDN hits: ${cdnHits.join(', ')}`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

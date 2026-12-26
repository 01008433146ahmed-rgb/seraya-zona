import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=258a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_258a_local_verify');
const EXPECT_V = process.argv[4] || '258a';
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
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format bitDepth=${bitDepth} colorType=${colorType}`);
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
  if (x < 18 || x > w - 18 || y < 12 || y > h - 148) return false;
  // Top-right minimap / tactical panel exclusion
  if (x > w - 355 && y < 375) return false;
  // Left squad card / inspector exclusion if open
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
    stage: '258a',
    url: TARGET_URL,
    cacheBustVerified: false,
    assert1_roadAndMarkings: {},
    assert2_smokedMoveTiles: {},
    assert3_tracksPropsOutskirts: {},
    invariants: {},
    perf: {},
    screenshots: {},
    cdnHitsCount: 0,
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  // GPU Guardrail: strictly 1 headless Chromium instance, always closed in finally!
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
    await page.mouse.move(12, 12);
    await sleep(250);

    // 1) Capture main agreed 1080p Overview screenshot with smoked move tiles active (`ШТ-2` selected)
    const shot1Path = path.join(OUT_DIR, `full_1080p_overview_agreed_street_${EXPECT_V}.png`);
    const ovWithTilesBuf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;
    const ovImg = decodePngRgba(ovWithTilesBuf);

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Extract exact scene telemetry & projected screen sampling coordinates from live camera vpMat
    const sceneSamplePlan = await page.evaluate(() => {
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
      const northSpanMinZ = Number.isFinite(topo.northSpanMinZ) ? topo.northSpanMinZ : 0.85;
      const northSpanMaxZ = Number.isFinite(topo.northSpanMaxZ) ? topo.northSpanMaxZ : 8.0;
      const northCenterZ = Number.isFinite(topo.northCenterZ)
        ? topo.northCenterZ
        : Math.max(1.5, Math.min(northSpanMaxZ - 0.85, (northSpanMinZ + northSpanMaxZ) * 0.5 + 0.25));
      const nsCorridors = Array.isArray(topo.nsCorridors) ? topo.nsCorridors : [];

      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        const ndcX = cx / cw, ndcY = cy / cw;
        if (Math.abs(ndcX) > 0.96 || Math.abs(ndcY) > 0.90) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: +(rect.left + (ndcX * 0.5 + 0.5) * rect.width).toFixed(2),
          y: +(rect.top + (0.5 - ndcY * 0.5) * rect.height).toFixed(2),
          wx: +wx.toFixed(3),
          wz: +wz.toFixed(3)
        };
      };

      // Active reachable move cells mask directly from renderer3d._activeInSetPerimMask (Uint8Array W*H)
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
          // Exclude unit hull AND overhead tactical badge screen shadow above unit (-Z in isometric view)
          if (Math.hypot(wx - ux, wz - uz) < padM) return true;
          if (Math.abs(wx - ux) < 1.05 && wz < uz && wz > uz - 2.35) return true;
        }
        return false;
      };

      const propsMeta = window.__gzStreetProps256aMeta || {};
      const allProps = [
        ...(propsMeta.burnedCars || []),
        ...(propsMeta.fbsPairs || []),
        ...(propsMeta.trafficLights || []),
        ...(propsMeta.gostSigns || [])
      ];
      const isNearAnyProp = (wx, wz, padM = 0.85) => {
        for (const p of allProps) {
          if (Math.hypot(wx - p.cx, wz - p.cz) < padM + (p.halfL || 0.2)) return true;
        }
        return false;
      };

      // 1) Open asphalt sample points OUTSIDE move tiles (Southern Avenue flanks & corridors, revealed FoW)
      const openRoadPts = [];
      for (let wz = aveTopZ + 0.75; wz <= mapH - 1.25; wz += 0.32) {
        // Avoid central median (aveCenterZ +/- 0.50), dashed lane dividers (aveCenterZ +/- 1.55 +/- 0.25), and flank zebras (2.65, 17.0, 32.35)
        if (Math.abs(wz - aveCenterZ) < 0.52) continue;
        if (Math.abs(Math.abs(wz - aveCenterZ) - 1.55) < 0.28) continue;
        for (let wx = 1.2; wx <= mapW - 1.2; wx += 0.35) {
          if (Math.abs(wx - 2.65) < 1.75 || Math.abs(wx - 17.0) < 1.75 || Math.abs(wx - (mapW - 3.65)) < 1.75) continue;
          const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
          if (moveSet.has(`${gx},${gy}`)) continue;
          const tt = st.grid?.[gy]?.[gx]?.type;
          if (tt === 'building' || tt === 'urban_block' || tt === 'ruins' || tt === 'trench') continue;
          if (isNearAnyUnitOrBadge(wx, wz, 1.35) || isNearAnyProp(wx, wz, 0.9)) continue;
          const p = project(wx, 0.016, wz);
          if (p) openRoadPts.push(p);
        }
      }

      // 2) Marking sample points across 4 mandatory zones: South Left (near БТР), South Center, South Right (near БПЛА-2), North Enemy
      const southLeftMarkPts = [];
      const southCenterMarkPts = [];
      const southRightMarkPts = [];
      const northEnemyMarkPts = [];

      // South avenue hatched median lines + diagonal hatch bars
      for (let wx = 0.85; wx <= mapW - 0.95; wx += 0.08) {
        for (const zOff of [-0.31, 0.31, 0.0]) {
          const wz = aveCenterZ + zOff;
          if (isNearAnyUnitOrBadge(wx, wz, 1.05)) continue;
          const p = project(wx, 0.016, wz);
          if (!p) continue;
          const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
          const inTile = moveSet.has(`${gx},${gy}`);
          const rec = { ...p, inTile };
          if (wx <= 7.5) southLeftMarkPts.push(rec);
          else if (wx >= mapW - 8.5) southRightMarkPts.push(rec);
          else southCenterMarkPts.push(rec);
        }
      }
      // Flank & center avenue zebras (2.65, 17.0, 32.35)
      for (const [zx, bucket] of [[2.65, southLeftMarkPts], [17.0, southCenterMarkPts], [mapW - 3.65, southRightMarkPts]]) {
        for (let bz = aveTopZ + 0.72; bz <= aveTopZ + 5.35; bz += 0.80) {
          for (let dx = -0.60; dx <= 0.60; dx += 0.14) {
            const wx = zx + dx;
            if (isNearAnyUnitOrBadge(wx, bz, 1.05) || isNearAnyProp(wx, bz, 0.6)) continue;
            const p = project(wx, 0.016, bz);
            if (!p) continue;
            const gx = Math.floor(wx / S), gy = Math.floor(bz / S);
            bucket.push({ ...p, inTile: moveSet.has(`${gx},${gy}`) });
          }
        }
      }
      // Northern enemy boulevard & northern N-S street crosswalks/centerlines visible through unobstructed northern street corridors
      for (const corr of nsCorridors) {
        const cx = corr.centerWx;
        // Unobstructed northern corridor crosswalks & centerlines on enemy half (wz < mapH * 0.5)
        for (let wz = 1.5; wz <= mapH * 0.5 - 0.5; wz += 0.14) {
          for (let dx = -0.75; dx <= 0.75; dx += 0.15) {
            const wx = cx + dx;
            if (isNearAnyUnitOrBadge(wx, wz, 1.05) || isNearAnyProp(wx, wz, 0.55)) continue;
            const p = project(wx, 0.016, wz);
            if (p) northEnemyMarkPts.push(p);
          }
        }
        for (const zx of [corr.minWx - 0.90, corr.maxWx + 0.96]) {
          if (zx < 1.0 || zx > mapW - 1.0) continue;
          for (let bz = northCenterZ - 1.8; bz <= northCenterZ + 1.8; bz += 0.40) {
            if (Math.abs(zx - cx) > 2.2) continue;
            if (isNearAnyUnitOrBadge(zx, bz, 1.05) || isNearAnyProp(zx, bz, 0.6)) continue;
            const p = project(zx, 0.016, bz);
            if (p) northEnemyMarkPts.push(p);
          }
        }
      }

      // 3) Smoked Move Tiles: paired interior fill points, 10.4cm seam midpoints between adjacent move tiles, and hover target cell
      const moveTileFillPts = [];
      const moveTileSeamPts = [];
      let hoverTargetCell = null;
      for (const m of moves) {
        const gx = m.x, gy = m.y;
        if (gy < southStartGy) continue;
        const tt = st.grid?.[gy]?.[gx]?.type;
        if (tt === 'building' || tt === 'urban_block') continue;
        const cx = (gx + 0.5) * S, cz = (gy + 0.5) * S;
        if (isNearAnyUnitOrBadge(cx, cz, 1.25) || isNearAnyProp(cx, cz, 0.8)) continue;
        // Pick sub-points inside tile fill away from median (aveCenterZ)
        for (const [ox, oz] of [[-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
          const wx = cx + ox, wz = cz + oz;
          if (Math.abs(wz - aveCenterZ) < 0.55) continue;
          if (Math.abs(Math.abs(wz - aveCenterZ) - 1.55) < 0.28) continue;
          if (Math.abs(wx - 17.0) < 1.75) continue;
          const p = project(wx, 0.022, wz);
          if (p) moveTileFillPts.push({ ...p, gx, gy });
        }
        if (!hoverTargetCell && Math.abs(cz - aveCenterZ) > 0.75 && Math.abs(cx - 17.0) > 1.8) {
          const hp = project(cx, 0.022, cz);
          if (hp) hoverTargetCell = { gx, gy, cx, cz, screenX: hp.x, screenY: hp.y };
        }
        // Adjacent right neighbor seam (x = (gx + 1) * S)
        if (moveSet.has(`${gx + 1},${gy}`)) {
          const sx = (gx + 1) * S;
          for (const oz of [-0.42, 0.42]) {
            const sz = cz + oz;
            if (Math.abs(sz - aveCenterZ) < 0.55) continue;
            if (isNearAnyUnitOrBadge(sx, sz, 1.20)) continue;
            const sp = project(sx, 0.016, sz);
            const lp = project(sx - 0.30, 0.022, sz);
            const rp = project(sx + 0.30, 0.022, sz);
            if (sp && lp && rp) moveTileSeamPts.push({ seam: sp, leftFill: lp, rightFill: rp });
          }
        }
      }

      // 4) Tank track stone-dust scuff sample points along tankTrackSplines in Southern Avenue & Central throat (sampled on cleanImg!)
      const trackSamplePts = [];
      for (const baseTx of [13.0, 21.0]) {
        for (let wz = aveTopZ + 0.6; wz <= aveTopZ + 4.2; wz += 0.16) {
          if (Math.abs(wz - aveCenterZ) < 0.52) continue;
          if (Math.abs(Math.abs(wz - aveCenterZ) - 1.55) < 0.25) continue;
          for (let dx = -1.35; dx <= 1.35; dx += 0.12) {
            const wx = baseTx + dx;
            if (Math.abs(wx - 17.0) < 1.65) continue;
            if (isNearAnyUnitOrBadge(wx, wz, 1.30) || isNearAnyProp(wx, wz, 0.7)) continue;
            const p = project(wx, 0.016, wz);
            if (p) trackSamplePts.push(p);
          }
        }
      }

      // 5) 3D Street Props projected bounding centers
      const projPropList = (arr, ySample) => (arr || []).map((item) => {
        const p = project(item.cx, ySample, item.cz);
        return p ? { ...item, screenX: p.x, screenY: p.y } : null;
      }).filter(Boolean);

      return {
        mapW,
        mapH,
        aveTopZ,
        aveCenterZ,
        northCenterZ,
        openRoadPts,
        southLeftMarkPts,
        southCenterMarkPts,
        southRightMarkPts,
        northEnemyMarkPts,
        moveTileFillPts,
        moveTileSeamPts,
        hoverTargetCell,
        trackSamplePts,
        burnedCarsProj: projPropList(propsMeta.burnedCars, 0.34),
        fbsPairsProj: projPropList(propsMeta.fbsPairs, 0.28),
        gostSignsProj: (propsMeta.gostSigns || []).map((s) => {
          const p = project(s.cx, s.shieldTopY || 1.16, s.cz);
          return p ? { ...s, screenX: p.x, screenY: p.y } : null;
        }).filter(Boolean),
        trafficLightsProj: projPropList(propsMeta.trafficLights, 1.92),
        propsMeta,
        buildings255aMeta: window.__gzBuildings255aMeta || {},
        cleanRoadsMeta: r3._cleanRoadsTelemetry || {},
        roadMegatexMeta: r3._roadMegatexMeta || {},
        outerLitWinsMeta: r3._outerLitWindowsTelemetry || {},
        moveTileMeta: {
          smokedMoveTilesRendered: r3._lastSmokedMoveTilesRendered,
          enemyMoveTilesRendered: r3._lastEnemyMoveTilesRendered,
          whitePerimeterVertices: r3._lastWhitePerimeterVertices,
          interiorDashedLineVertices: r3._lastInteriorDashedLineVertices,
          insetM: r3._lastMoveTileInsetM,
          alpha: r3._lastMoveTileAlpha
        }
      };
    });

    // Save Crop #2 & Crop #3 directly from the 1080p Overview PNG
    const crop2Path = path.join(OUT_DIR, `crop_avenue_median_tracks_through_smoked_tiles_${EXPECT_V}.png`);
    saveCropPng(ovImg, 360, 520, 1200, 420, crop2Path);
    report.screenshots.cropAvenueMedianTracks = crop2Path;

    const crop3Path = path.join(OUT_DIR, `crop_north_enemy_zebras_signs_wrecks_${EXPECT_V}.png`);
    saveCropPng(ovImg, 320, 12, 1240, 390, crop3Path);
    report.screenshots.cropNorthEnemyZebras = crop3Path;

    // 2) Capture Hover Cell frame + Deselected clean-street reference frame for exact pixel-paired tileFillDeltaLuma & hoverDeltaLuma!
    let hovImg = null;
    if (sceneSamplePlan.hoverTargetCell) {
      const hCell = sceneSamplePlan.hoverTargetCell;
      await page.mouse.move(hCell.screenX, hCell.screenY);
      await page.evaluate(({ gx, gy }) => {
        const loop = window.__gzLoop;
        const r3 = loop?.renderer?.renderer3d;
        if (loop?.state) loop.state.hoverTile = { x: gx, y: gy };
        if (r3) {
          r3._activeMapPointerHover = true;
          r3._lastPointerMoveMs = performance.now();
          r3._flatLinesForceRefresh = true;
          r3._invalidateFlatLines?.();
        }
      }, { gx: hCell.gx, gy: hCell.gy });
      await sleep(280);
      hovImg = decodePngRgba(await page.screenshot({ type: 'png' }));
    }
    await page.mouse.move(12, 12);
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
    await sleep(320);
    const cleanImg = decodePngRgba(await page.screenshot({ type: 'png' }));

    // ── Evaluate ASSERT #1: Open Asphalt & Markings (South Left / South Center / South Right / North Enemy) ──
    let sumR = 0, sumG = 0, sumB = 0, sumLum = 0, warmCnt = 0, roadN = 0;
    for (const p of sceneSamplePlan.openRoadPts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const [r, g, b] = rgbAt(ovImg, p.x, p.y);
      const lum = lumaOfRgb([r, g, b]);
      // Exclude localized mortar black scorch core (<16) or stray bright icon edge (>44) when measuring open asphalt mean
      if (lum < 16 || lum > 44) continue;
      sumR += r; sumG += g; sumB += b; sumLum += lum;
      if (r > g + 3 && g > b + 3) warmCnt++;
      roadN++;
    }
    const meanR = +(sumR / Math.max(1, roadN)).toFixed(2);
    const meanG = +(sumG / Math.max(1, roadN)).toFixed(2);
    const meanB = +(sumB / Math.max(1, roadN)).toFixed(2);
    const screenRoadLuma = +(sumLum / Math.max(1, roadN)).toFixed(2);
    const warmRoadPct = +((warmCnt / Math.max(1, roadN)) * 100).toFixed(3);

    const measureMarkingZone = (pts, imgRef, minThresh) => {
      const hits = [];
      for (const p of pts) {
        if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
        // Small 3x3 neighborhood peak to hit the 12..13cm line center cleanly without subpixel offset loss
        let best = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const lum = lumaOfRgb(rgbAt(imgRef, p.x + dx, p.y + dy));
            if (lum > best && lum <= 74) best = lum;
          }
        }
        if (best >= minThresh) hits.push(best);
      }
      hits.sort((a, b) => a - b);
      if (hits.length === 0) return { count: 0, meanLuma: 0, p75Luma: 0 };
      const topSlice = hits.slice(Math.floor(hits.length * 0.35));
      const avg = topSlice.reduce((s, v) => s + v, 0) / topSlice.length;
      return {
        count: hits.length,
        meanLuma: +avg.toFixed(2),
        p75Luma: +hits[Math.min(hits.length - 1, Math.floor(hits.length * 0.75))].toFixed(2)
      };
    };

    const markMinThresh = screenRoadLuma + 16.0;
    const southLeftMark = measureMarkingZone(sceneSamplePlan.southLeftMarkPts, cleanImg, markMinThresh);
    const southCenterMark = measureMarkingZone(sceneSamplePlan.southCenterMarkPts, cleanImg, markMinThresh);
    const southRightMark = measureMarkingZone(sceneSamplePlan.southRightMarkPts, cleanImg, markMinThresh);
    const northEnemyMark = measureMarkingZone(sceneSamplePlan.northEnemyMarkPts, cleanImg, markMinThresh - 4.0);

    report.assert1_roadAndMarkings = {
      roadSamples: roadN,
      screenRoadLuma,
      meanR,
      meanG,
      meanB,
      bMinusR: +(meanB - meanR).toFixed(2),
      warmRoadPct,
      southLeftMark,
      southCenterMark,
      southRightMark,
      northEnemyMark
    };

    assertCheck(roadN >= 40, `Insufficient open road samples (${roadN})`);
    assertCheck(screenRoadLuma >= 25.0 && screenRoadLuma <= 31.5, `screenRoadLuma=${screenRoadLuma} outside [25.0..31.5]`);
    assertCheck(meanR < meanG && meanG < meanB, `Road RGB [${meanR}, ${meanG}, ${meanB}] violates meanR < meanG < meanB`);
    assertCheck(warmRoadPct === 0, `warmRoadPct=${warmRoadPct}% !== 0.0%`);
    for (const [zName, zm] of [
      ['southLeft', southLeftMark],
      ['southCenter', southCenterMark],
      ['southRight', southRightMark],
      ['northEnemy', northEnemyMark]
    ]) {
      assertCheck(zm.count >= 8, `Zone ${zName} missing markings on screen (count=${zm.count})`);
      assertCheck(zm.meanLuma >= 48.0 && zm.meanLuma <= 66.0, `Zone ${zName} screenMarkingLuma=${zm.meanLuma} outside [48.0..66.0]`);
      assertCheck(zm.meanLuma - screenRoadLuma >= 20.0, `Zone ${zName} marking contrast +${(zm.meanLuma - screenRoadLuma).toFixed(2)} < +20.0`);
    }

    // ── Evaluate ASSERT #2: Transparent Smoked Move Tiles, ~10.4cm Dark Gap, Markings Under Tiles & Hover Cell ──
    const tileDeltas = [];
    for (const p of sceneSamplePlan.moveTileFillPts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const baseLum = lumaOfRgb(rgbAt(cleanImg, p.x, p.y));
      const tiledLum = lumaOfRgb(rgbAt(ovImg, p.x, p.y));
      if (baseLum >= 20 && baseLum <= 38) {
        const d = tiledLum - baseLum;
        if (d > 1.5 && d < 22.0) tileDeltas.push(d);
      }
    }
    const tileFillDeltaLuma = tileDeltas.length > 0
      ? +(tileDeltas.reduce((s, v) => s + v, 0) / tileDeltas.length).toFixed(2)
      : 0;

    // Inter-tile ~10.4cm dark seam check on ovImg vs cleanImg
    const seamDrops = [];
    for (const sm of sceneSamplePlan.moveTileSeamPts) {
      if (!isHudFreeOverviewPixel(sm.seam.x, sm.seam.y)) continue;
      // Search 3px horizontal window around projected seam for exact dark gap pixel
      let minSeamLum = 999;
      for (let dx = -2; dx <= 2; dx++) {
        const l = lumaOfRgb(rgbAt(ovImg, sm.seam.x + dx, sm.seam.y));
        if (l < minSeamLum) minSeamLum = l;
      }
      const adjFillLum = 0.5 * (
        lumaOfRgb(rgbAt(ovImg, sm.leftFill.x, sm.leftFill.y)) +
        lumaOfRgb(rgbAt(ovImg, sm.rightFill.x, sm.rightFill.y))
      );
      if (adjFillLum - minSeamLum >= 3.5) {
        seamDrops.push(adjFillLum - minSeamLum);
      }
    }

    // Markings shining through smoked move tiles on ovImg (`>= +17.0 luma` local contrast over tiled asphalt!)
    const tiledMarkPts = [
      ...sceneSamplePlan.southLeftMarkPts,
      ...sceneSamplePlan.southCenterMarkPts,
      ...sceneSamplePlan.southRightMarkPts
    ].filter((p) => p.inTile);
    const tiledAsphaltLum = screenRoadLuma + tileFillDeltaLuma;
    const markUnderTiles = measureMarkingZone(tiledMarkPts, ovImg, tiledAsphaltLum + 14.0);
    const markUnderTilesLocalContrast = +(markUnderTiles.meanLuma - tiledAsphaltLum).toFixed(2);

    let hoverDeltaLuma = 0;
    if (hovImg && sceneSamplePlan.hoverTargetCell) {
      const hx = sceneSamplePlan.hoverTargetCell.screenX;
      const hy = sceneSamplePlan.hoverTargetCell.screenY;
      let sumHov = 0, sumClean = 0, hc = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          sumHov += lumaOfRgb(rgbAt(hovImg, hx + dx, hy + dy));
          sumClean += lumaOfRgb(rgbAt(cleanImg, hx + dx, hy + dy));
          hc++;
        }
      }
      hoverDeltaLuma = +((sumHov - sumClean) / Math.max(1, hc)).toFixed(2);
    }

    report.assert2_smokedMoveTiles = {
      tileSamples: tileDeltas.length,
      tileFillDeltaLuma,
      insetM: sceneSamplePlan.moveTileMeta.insetM,
      darkSeamVerifiedCount: seamDrops.length,
      meanSeamDropLuma: seamDrops.length ? +(seamDrops.reduce((s, v) => s + v, 0) / seamDrops.length).toFixed(2) : 0,
      markUnderTilesCount: markUnderTiles.count,
      markUnderTilesMeanLuma: markUnderTiles.meanLuma,
      markUnderTilesLocalContrast,
      hoverDeltaLuma,
      whitePerimeterVertices: sceneSamplePlan.moveTileMeta.whitePerimeterVertices,
      interiorDashedLineVertices: sceneSamplePlan.moveTileMeta.interiorDashedLineVertices
    };

    assertCheck(tileFillDeltaLuma >= 5.0 && tileFillDeltaLuma <= 9.0, `tileFillDeltaLuma=${tileFillDeltaLuma} outside [+5.0..+9.0]`);
    assertCheck(seamDrops.length >= 3, `Dark ~10..11cm inter-tile seam not detected (count=${seamDrops.length})`);
    assertCheck(markUnderTiles.count >= 5 && markUnderTilesLocalContrast >= 17.0, `Markings under smoked tiles contrast=${markUnderTilesLocalContrast} < +17.0`);
    assertCheck(hoverDeltaLuma >= 10.0 && hoverDeltaLuma <= 21.0, `hoverDeltaLuma=${hoverDeltaLuma} outside [10.0..21.0]`);
    assertCheck(sceneSamplePlan.moveTileMeta.whitePerimeterVertices === 0, 'whitePerimeterVertices !== 0');
    assertCheck(sceneSamplePlan.moveTileMeta.interiorDashedLineVertices === 0, 'interiorDashedLineVertices !== 0');

    // ── Evaluate ASSERT #3: Tank Tracks, Visible 3D Street Props & Outskirts Warm Windows ──
    const trackHits = [];
    for (const p of sceneSamplePlan.trackSamplePts) {
      if (!isHudFreeOverviewPixel(p.x, p.y)) continue;
      const lum = lumaOfRgb(rgbAt(cleanImg, p.x, p.y));
      if (lum >= screenRoadLuma + 7.0 && lum <= screenRoadLuma + 18.0) {
        trackHits.push(lum);
      }
    }
    trackHits.sort((a, b) => a - b);
    const trackTop = trackHits.slice(Math.floor(trackHits.length * 0.4));
    const trackScuffLuma = trackTop.length > 0
      ? +(trackTop.reduce((s, v) => s + v, 0) / trackTop.length).toFixed(2)
      : 0;
    const trackContrastOverRoad = +(trackScuffLuma - screenRoadLuma).toFixed(2);

    const samplePeakInPatch = (img, cx, cy, radPx, maxCap = 92) => {
      let best = 0;
      let rustPx = 0;
      for (let dy = -radPx; dy <= radPx; dy++) {
        for (let dx = -radPx; dx <= radPx; dx++) {
          const [r, g, b] = rgbAt(img, cx + dx, cy + dy);
          const lum = lumaOfRgb([r, g, b]);
          if (lum <= maxCap && lum > best) best = lum;
          if (r > g + 8 && g > b + 8) rustPx++;
        }
      }
      return { peakLuma: +best.toFixed(2), rustPx };
    };

    const carChecks = sceneSamplePlan.burnedCarsProj
      .filter((c) => isHudFreeOverviewPixel(c.screenX, c.screenY))
      .map((c) => ({ zone: c.zone, ...samplePeakInPatch(ovImg, c.screenX, c.screenY, 14, 68) }));
    const fbsChecks = sceneSamplePlan.fbsPairsProj
      .filter((f) => isHudFreeOverviewPixel(f.screenX, f.screenY))
      .map((f) => samplePeakInPatch(ovImg, f.screenX, f.screenY, 12, 72));
    const signChecks = sceneSamplePlan.gostSignsProj
      .filter((s) => isHudFreeOverviewPixel(s.screenX, s.screenY))
      .map((s) => ({ kind: s.signKind, zone: s.zone, ...samplePeakInPatch(ovImg, s.screenX, s.screenY, 8, 88) }));
    const tlChecks = sceneSamplePlan.trafficLightsProj
      .filter((t) => isHudFreeOverviewPixel(t.screenX, t.screenY))
      .map((t) => ({ zone: t.zone, standby: t.standbyMode, ...samplePeakInPatch(ovImg, t.screenX, t.screenY, 14, 140) }));

    // Scan decorative outskirts zones on actual 1080p screenshot (right side below minimap buttons y=222..860, far left x=8..260, top horizon y=10..160)
    let outskirtsWarmScreenPixels = 0;
    for (const [x0, y0, x1, y1] of [[1680, 222, 1918, 860], [6, 12, 260, 760], [260, 8, 1660, 145]]) {
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const [r, g, b] = rgbAt(ovImg, x, y);
          const lum = lumaOfRgb([r, g, b]);
          if (r > g + 14 && g > b + 8 && r >= 68 && lum >= 40) {
            outskirtsWarmScreenPixels++;
          }
        }
      }
    }

    const combatZoneLitYellowWindows = sceneSamplePlan.buildings255aMeta.combatZoneLitYellowWindows ?? 0;
    const outskirtsWarmWindowsCount = sceneSamplePlan.outerLitWinsMeta.outerLitWindowsCount ?? 0;
    const maxCarPeakLuma = carChecks.length ? Math.max(...carChecks.map((c) => c.peakLuma)) : 0;
    const maxFbsPeakLuma = fbsChecks.length ? Math.max(...fbsChecks.map((f) => f.peakLuma)) : 0;
    const validSignsInBand = signChecks.filter((s) => s.peakLuma >= 50.0 && s.peakLuma <= 88.0).length;

    report.assert3_tracksPropsOutskirts = {
      trackSamples: trackHits.length,
      trackScuffLuma,
      trackContrastOverRoad,
      unitPropCollisionCount: sceneSamplePlan.propsMeta.unitPropCollisionCount,
      walkableCellCenterOverlapCount: sceneSamplePlan.propsMeta.walkableCellCenterOverlapCount,
      warmCarVerticesCount: sceneSamplePlan.propsMeta.warmCarVerticesCount,
      carChecks,
      fbsChecks,
      signChecks,
      tlChecks,
      combatZoneLitYellowWindows,
      outskirtsWarmWindowsCount,
      outskirtsWarmScreenPixels,
      roundedIndividualBuildingCollars: sceneSamplePlan.cleanRoadsMeta.roundedIndividualBuildingCollars ?? 0
    };

    assertCheck(trackHits.length >= 10 && trackContrastOverRoad >= 8.0, `Track scuff contrast +${trackContrastOverRoad} < +8.0`);
    assertCheck(sceneSamplePlan.propsMeta.unitPropCollisionCount === 0, 'unitPropCollisionCount !== 0');
    assertCheck(sceneSamplePlan.propsMeta.walkableCellCenterOverlapCount === 0, 'walkableCellCenterOverlapCount !== 0');
    assertCheck(sceneSamplePlan.propsMeta.warmCarVerticesCount === 0, 'warmCarVerticesCount !== 0');
    assertCheck(carChecks.length >= 2 && maxCarPeakLuma >= 40.0, `Burned cars not readable in Overview (visible=${carChecks.length}, peak=${maxCarPeakLuma})`);
    assertCheck(fbsChecks.length >= 2 && maxFbsPeakLuma >= 46.0, `FBS blocks not readable in Overview (visible=${fbsChecks.length}, peak=${maxFbsPeakLuma})`);
    assertCheck(validSignsInBand >= 3, `GOST signs in [50..88] screenLuma count=${validSignsInBand} < 3`);
    assertCheck(tlChecks.length >= 2, `Traffic lights visible in Overview=${tlChecks.length} < 2`);
    assertCheck(combatZoneLitYellowWindows === 0, `combatZoneLitYellowWindows=${combatZoneLitYellowWindows} !== 0`);
    assertCheck(outskirtsWarmWindowsCount > 0 && outskirtsWarmScreenPixels >= 12, `Outskirts warm windows missing (vbo=${outskirtsWarmWindowsCount}, screenPx=${outskirtsWarmScreenPixels})`);
    assertCheck((sceneSamplePlan.cleanRoadsMeta.roundedIndividualBuildingCollars ?? 0) === 0, 'roundedIndividualBuildingCollars !== 0');

    // 3) Re-select ПХ-1 (left-center street mouth facing traffic light, GOST signs, FBS blocks, burned car & damaged facades) -> Screenshot #4
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      (tiles.find((el) => el.dataset.callsign === 'ПХ-1') || tiles.find((el) => el.dataset.callsign === 'ШТ-2'))?.click();
    });
    await sleep(300);
    await page.evaluate(() => {
      const btn = document.getElementById('hud6a-cam-mode-btn') || document.querySelector('[data-action="toggle-squad-cam"]');
      if (btn) btn.click();
      else window.__gzLoop?.toggleSquadCamera?.();
    });
    await sleep(1600);
    const shot4Path = path.join(OUT_DIR, `squadcam_street_props_and_damaged_facades_${EXPECT_V}.png`);
    await page.screenshot({ path: shot4Path, type: 'png' });
    report.screenshots.squadCamPropsAndFacades = shot4Path;

    // 4) 1280x720 Viewport Pass + Enemy Turn `enemyMoveTilesRendered === 0` Check
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(500);
    report.perf.viewport720pP95Ms = await measureP95FrameMs(page, 70);
    assertCheck(report.perf.viewport720pP95Ms <= 17.0, `720p p95=${report.perf.viewport720pP95Ms} > 17.0`);

    const enemyCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const enemyU = (loop.state.units || []).find((u) => u && u.alive !== false && u.team !== 'player');
      if (enemyU) {
        loop.state.selectedUnitId = enemyU.uid || enemyU.id;
        r3._invalidateFlatLines?.();
      }
      return new Promise((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve({
              enemyMoveTilesRendered: r3._lastEnemyMoveTilesRendered ?? 0,
              terrainGridStreetVertCount: r3._terrainGridStreetVertCount ?? 0
            });
          });
        });
      });
    });
    report.invariants.enemyTurnCheck = enemyCheck;
    assertCheck(enemyCheck.enemyMoveTilesRendered === 0 && enemyCheck.terrainGridStreetVertCount === 0, 'Enemy move tiles rendered !== 0');

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, `External CDN requests detected: ${cdnHits.join(', ')}`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  const repPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
  fs.writeFileSync(repPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=260a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_260a_local_verify');
const EXPECT_V = process.argv[4] || '260a';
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
  let width = 0, height = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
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

function rgbAt(img, x, y) {
  const ix = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const o = (iy * img.width + ix) * 4;
  return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
}

function lumaOfRgb([r, g, b]) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function isHudFreeOverviewPixel(x, y, w, h) {
  const sx = w / 1920;
  const sy = h / 1080;
  if (x < 14 * sx || x > w - 14 * sx || y < 10 * sy || y > h - 148 * sy) return false;
  if (x > w - 360 * sx && y < 225 * sy) return false;
  if (x < 265 * sx && y > h - 325 * sy) return false;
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

async function buildProjectionPlan(page) {
  return page.evaluate(() => {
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
    const mainMidCorr = nsCorridors.reduce((best, c) => (!best || Math.abs(c.centerWx - mapW * 0.5) < Math.abs(best.centerWx - mapW * 0.5)) ? c : best, null);
    const isAtMainAveCrossroad = (wx, pad = 1.25) => Boolean(mainMidCorr && wx >= mainMidCorr.minWx - pad && wx <= mainMidCorr.maxWx + pad);

    const project = (wx, wy, wz, maxNdcX = 0.98) => {
      const m = r3.camera.vpMat;
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      if (cw <= 0.05) return null;
      const ndcX = cx / cw, ndcY = cy / cw;
      if (Math.abs(ndcX) > maxNdcX || Math.abs(ndcY) > 0.94) return null;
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
        if (Math.abs(wx - ux) < 1.08 && wz < uz && wz > uz - 2.40) return true;
      }
      return false;
    };

    const megaMeta = r3._roadMegatexMeta || {};
    const rawTracks = Array.isArray(megaMeta.trackGrooveWorldPts) ? megaMeta.trackGrooveWorldPts : [];
    const isNearTrackGroove = (wx, wz, padM = 0.42) => {
      for (let i = 0; i < rawTracks.length; i++) {
        const tp = rawTracks[i];
        if (Math.abs(wx - tp[0]) < padM && Math.abs(wz - tp[1]) < padM) return true;
      }
      return false;
    };

    // 1) Open asphalt outside move tiles, markings, and dark track grooves
    const openRoadPts = [];
    for (let wz = aveTopZ + 0.78; wz <= mapH - 1.25; wz += 0.30) {
      if (Math.abs(wz - aveCenterZ) < 0.62) continue;
      if (Math.abs(Math.abs(wz - aveCenterZ) - 1.53) < 0.28) continue;
      for (let wx = 4.2; wx <= mapW - 3.6; wx += 0.34) {
        const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
        if (moveSet.has(`${gx},${gy}`)) continue;
        if (isNearAnyUnitOrBadge(wx, wz, 1.35)) continue;
        if (isNearTrackGroove(wx, wz, 0.46)) continue;
        const p = project(wx, 0.016, wz);
        if (p) openRoadPts.push(p);
      }
    }

    // 2) Flank border step pairs across unobstructed flat road-to-outskirts ground seam (cleanStreets ends at mapW + 0.26)
    const borderPairs = [];
    for (let wz = aveTopZ + 1.90; wz <= aveTopZ + 3.90; wz += 0.16) {
      if (Math.abs(wz - aveCenterZ) < 0.58) continue;
      if (Math.abs(Math.abs(wz - aveCenterZ) - 1.53) < 0.26) continue;
      const pInR = project(mapW - 0.02, 0.016, wz, 0.996);
      const pOutR = project(mapW + 0.32, 0.016, wz, 0.996);
      if (pInR && pOutR) borderPairs.push({ pIn: pInR, pOut: pOutR });
    }

    // 3) Mid-avenue zebra check points (must be 0 vertical zebra stripes between tanks & HQ)
    const midAvenueZebraCheckPts = [];
    for (let wz = aveTopZ + 3.70; wz <= aveTopZ + 5.60; wz += 0.14) {
      if (Math.abs(wz - (aveCenterZ + 1.54)) < 0.25) continue;
      for (let wx = 15.8; wx <= 18.2; wx += 0.18) {
        if (isNearAnyUnitOrBadge(wx, wz, 1.30)) continue;
        const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
        if (moveSet.has(`${gx},${gy}`)) continue;
        const p = project(wx, 0.016, wz);
        if (p) midAvenueZebraCheckPts.push(p);
      }
    }

    // 4) Horizontal 45-deg hatched central median points (both OUTSIDE and INSIDE smoked move tiles of ШТ-2!)
    const medianOpenPts = [];
    const medianInsideTilePts = [];
    for (let wx = 4.2; wx <= mapW - 3.8; wx += 0.12) {
      if (isAtMainAveCrossroad(wx, 1.25)) continue;
      for (const zOff of [-0.35, 0.35]) {
        const wz = aveCenterZ + zOff;
        if (isNearAnyUnitOrBadge(wx, wz, 1.15)) continue;
        const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
        const lx = wx - gx * S;
        // Keep away from 10.4cm tile seam / 2.8cm rim when classifying in-tile vs open
        const inTile = moveSet.has(`${gx},${gy}`);
        if (inTile && (lx < 0.14 || lx > S - 0.14)) continue;
        if (!inTile && (moveSet.has(`${gx - 1},${gy}`) && lx < 0.12)) continue;
        if (!inTile && (moveSet.has(`${gx + 1},${gy}`) && lx > S - 0.12)) continue;
        if (!inTile && isNearTrackGroove(wx, wz, 0.36)) continue;
        const p = project(wx, inTile ? 0.022 : 0.016, wz);
        if (!p) continue;
        if (inTile) medianInsideTilePts.push(p);
        else medianOpenPts.push(p);
      }
    }

    // 5) Northern enemy street zebras & centerlines (wz < mapH * 0.5)
    const northMarkPts = [];
    const northCenterZ = Number.isFinite(topo.northCenterZ) ? topo.northCenterZ : 3.0;
    for (const corr of nsCorridors) {
      const cx = corr.centerWx;
      for (let wz = 3.6; wz <= 13.8; wz += 0.14) {
        for (const xOff of [0.0, -0.78, 0.78]) {
          const wx = cx + xOff;
          if (xOff !== 0.0 && !( (wz >= 4.2 && wz <= 6.2) || (wz >= 12.2 && wz <= 13.8) )) continue;
          if (isNearAnyUnitOrBadge(wx, wz, 1.05)) continue;
          if (isNearTrackGroove(wx, wz, 0.28)) continue;
          const p = project(wx, 0.016, wz);
          if (p) northMarkPts.push(p);
        }
      }
    }
    for (let wx = 3.5; wx <= mapW - 3.5; wx += 0.22) {
      if (isNearAnyUnitOrBadge(wx, northCenterZ, 1.05)) continue;
      if (isNearTrackGroove(wx, northCenterZ, 0.28)) continue;
      const p = project(wx, 0.016, northCenterZ);
      if (p) northMarkPts.push(p);
    }

    // 6) Dark rolled tank track groove points (outside move tiles, paint & units)
    const trackGroovePts = [];
    for (let i = 0; i < rawTracks.length; i++) {
      const [wx, wz] = rawTracks[i];
      if (wz < 11.5) continue; // southern half & mid-corridors outside northern FoW
      if (Math.abs(wz - aveCenterZ) < 0.62) continue;
      if (Math.abs(Math.abs(wz - aveCenterZ) - 1.53) < 0.28) continue;
      const gx = Math.floor(wx / S), gy = Math.floor(wz / S);
      if (moveSet.has(`${gx},${gy}`)) continue;
      if (isNearAnyUnitOrBadge(wx, wz, 1.20)) continue;
      const p = project(wx, 0.016, wz);
      if (p) trackGroovePts.push(p);
    }

    // 7) Smoked-glass move tile plain asphalt fill & 10.4cm dark asphalt gap seams
    const tilePlainPts = [];
    const tileGapSeams = [];
    for (const m of moves) {
      const gx = m.x, gy = m.y;
      if (gy < southStartGy) continue;
      const tt = st.grid?.[gy]?.[gx]?.type;
      if (tt === 'building' || tt === 'urban_block') continue;
      const cx = (gx + 0.5) * S, cz = (gy + 0.5) * S;
      if (isNearAnyUnitOrBadge(cx, cz, 1.20)) continue;
      for (const [ox, oz] of [[-0.44, -0.46], [0.44, -0.46], [-0.44, 0.46], [0.44, 0.46], [0.0, -0.56], [0.0, 0.56]]) {
        const wx = cx + ox, wz = cz + oz;
        if (Math.abs(wz - aveCenterZ) < 0.62) continue;
        if (Math.abs(Math.abs(wz - aveCenterZ) - 1.53) < 0.30) continue;
        if (isNearTrackGroove(wx, wz, 0.42)) continue;
        if (isNearAnyUnitOrBadge(wx, wz, 1.15)) continue;
        const p = project(wx, 0.022, wz);
        if (p) tilePlainPts.push(p);
      }
      if (moveSet.has(`${gx + 1},${gy}`)) {
        const sx = (gx + 1) * S;
        for (const oz of [-0.52, 0.52]) {
          const sz = cz + oz;
          if (Math.abs(sz - aveCenterZ) < 0.62) continue;
          if (Math.abs(Math.abs(sz - aveCenterZ) - 1.53) < 0.30) continue;
          if (isNearTrackGroove(sx, sz, 0.48)) continue;
          if (isNearAnyUnitOrBadge(sx, sz, 1.25)) continue;
          const sp = project(sx, 0.016, sz);
          const lp = project(sx - 0.34, 0.022, sz);
          const rp = project(sx + 0.34, 0.022, sz);
          if (sp && lp && rp) tileGapSeams.push({ axis: 'v', seam: sp, leftFill: lp, rightFill: rp });
        }
      }
      if (moveSet.has(`${gx},${gy + 1}`)) {
        const sz = (gy + 1) * S;
        for (const ox of [-0.46, 0.46]) {
          const sx = cx + ox;
          if (Math.abs(sz - aveCenterZ) < 0.62) continue;
          if (Math.abs(Math.abs(sz - aveCenterZ) - 1.53) < 0.30) continue;
          if (isNearTrackGroove(sx, sz, 0.48)) continue;
          if (isNearAnyUnitOrBadge(sx, sz, 1.25)) continue;
          const sp = project(sx, 0.016, sz);
          const lp = project(sx, 0.022, sz - 0.34);
          const rp = project(sx, 0.022, sz + 0.34);
          if (sp && lp && rp) tileGapSeams.push({ axis: 'h', seam: sp, leftFill: lp, rightFill: rp });
        }
      }
    }

    return {
      anisotropyApplied: megaMeta.anisotropyApplied ?? megaMeta.anisotropy ?? 0,
      openRoadPts,
      borderPairs,
      midAvenueZebraCheckPts,
      medianOpenPts,
      medianInsideTilePts,
      northMarkPts,
      trackGroovePts,
      tilePlainPts,
      tileGapSeams,
      moveTileMeta: {
        smokedMoveTilesRendered: r3._lastSmokedMoveTilesRendered,
        enemyMoveTilesRendered: r3._lastEnemyMoveTilesRendered,
        hoverActive: r3._lastHoverMoveTileActive,
        whitePerimeterVertices: r3._lastWhitePerimeterVertices,
        interiorDashedLineVertices: r3._lastInteriorDashedLineVertices
      }
    };
  });
}

function evaluateViewportPhotometry(img, plan) {
  const W = img.width, H = img.height;

  // 1) Open asphalt Level 1
  let sumR = 0, sumG = 0, sumB = 0, sumLum = 0, warmCnt = 0, roadN = 0;
  for (const p of plan.openRoadPts) {
    if (!isHudFreeOverviewPixel(p.x, p.y, W, H)) continue;
    const [r, g, b] = rgbAt(img, p.x, p.y);
    const lum = lumaOfRgb([r, g, b]);
    if (lum < 19.0 || lum > 35.0) continue;
    sumR += r; sumG += g; sumB += b; sumLum += lum;
    if (r > g + 3 && g > b + 3) warmCnt++;
    roadN++;
  }
  const meanR = +(sumR / Math.max(1, roadN)).toFixed(2);
  const meanG = +(sumG / Math.max(1, roadN)).toFixed(2);
  const meanB = +(sumB / Math.max(1, roadN)).toFixed(2);
  const screenRoadLuma = +(sumLum / Math.max(1, roadN)).toFixed(2);
  const warmRoadPixelRatio = +((warmCnt / Math.max(1, roadN)) * 100).toFixed(3);

  // Flank border dissolve (exclude overhead wire/pole occluders > 35 luma; allow right edge up to W - 3 below minimap)
  const borderDiffs = [];
  const sy = H / 1080;
  for (const bp of plan.borderPairs) {
    if (bp.pIn.y < 230 * sy || bp.pIn.y > H - 150 * sy) continue;
    if (bp.pOut.x > W - 3 || bp.pIn.x < 3) continue;
    const lIn = lumaOfRgb(rgbAt(img, bp.pIn.x, bp.pIn.y));
    const lOut = lumaOfRgb(rgbAt(img, bp.pOut.x, bp.pOut.y));
    if (lIn < 18.0 || lIn > 35.0 || lOut < 18.0 || lOut > 35.0) continue;
    borderDiffs.push(Math.abs(lIn - lOut));
  }
  const borderStepDeltaLuma = borderDiffs.length
    ? +(borderDiffs.reduce((s, v) => s + v, 0) / borderDiffs.length).toFixed(2)
    : 99;

  // Mid-avenue zebra pixels (must be 0)
  let midAvenueZebraPixels = 0;
  for (const p of plan.midAvenueZebraCheckPts) {
    if (!isHudFreeOverviewPixel(p.x, p.y, W, H)) continue;
    const [r, g, b] = rgbAt(img, p.x, p.y);
    const lum = lumaOfRgb([r, g, b]);
    if (lum >= screenRoadLuma + 14.0 && Math.abs(r - b) < 20) midAvenueZebraPixels++;
  }

  // Helper for peak marking sampling within +/-1px vertical projection jitter
  const sampleMarkingLuma = (pts, minThreshold, maxCap = 76.0) => {
    const hits = [];
    for (const p of pts) {
      if (!isHudFreeOverviewPixel(p.x, p.y, W, H)) continue;
      let best = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [r, g, b] = rgbAt(img, p.x + dx, p.y + dy);
          if (Math.abs(r - b) > 24) continue; // ignore orange ember sparks
          const l = lumaOfRgb([r, g, b]);
          if (l > best && l <= maxCap) best = l;
        }
      }
      if (best >= minThreshold) hits.push(best);
    }
    hits.sort((a, b) => a - b);
    if (!hits.length) return { count: 0, meanLuma: 0 };
    const topHalf = hits.slice(Math.floor(hits.length * 0.35));
    const mean = topHalf.reduce((s, v) => s + v, 0) / topHalf.length;
    return { count: hits.length, meanLuma: +mean.toFixed(2) };
  };

  // 2) Dark rolled track grooves Level 2
  const trackHits = [];
  for (const p of plan.trackGroovePts) {
    if (!isHudFreeOverviewPixel(p.x, p.y, W, H)) continue;
    let darkest = 999;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const l = lumaOfRgb(rgbAt(img, p.x + dx, p.y + dy));
        if (l < darkest) darkest = l;
      }
    }
    if (darkest >= 9.0 && darkest <= screenRoadLuma - 4.0) trackHits.push(darkest);
  }
  trackHits.sort((a, b) => a - b);
  const coreTracks = trackHits.slice(0, Math.max(1, Math.ceil(trackHits.length * 0.65)));
  const trackGrooveLuma = trackHits.length
    ? +(coreTracks.reduce((s, v) => s + v, 0) / coreTracks.length).toFixed(2)
    : 0;

  // 3) Smoked-glass move tiles plain asphalt & inter-tile gap
  const tilePlainHits = [];
  for (const p of plan.tilePlainPts) {
    if (!isHudFreeOverviewPixel(p.x, p.y, W, H)) continue;
    const [r, g, b] = rgbAt(img, p.x, p.y);
    if (Math.abs(r - b) > 24) continue;
    const l = lumaOfRgb([r, g, b]);
    if (l >= 29.0 && l <= 44.0) tilePlainHits.push(l);
  }
  const tilePlainAsphaltLuma = tilePlainHits.length
    ? +(tilePlainHits.reduce((s, v) => s + v, 0) / tilePlainHits.length).toFixed(2)
    : 0;

  const gapHits = [];
  for (const sm of plan.tileGapSeams) {
    if (!isHudFreeOverviewPixel(sm.seam.x, sm.seam.y, W, H)) continue;
    let minGap = 999;
    if (sm.axis === 'h') {
      for (let dy = -1; dy <= 1; dy++) {
        const l = lumaOfRgb(rgbAt(img, sm.seam.x, sm.seam.y + dy));
        if (l < minGap) minGap = l;
      }
    } else {
      for (let dx = -1; dx <= 1; dx++) {
        const l = lumaOfRgb(rgbAt(img, sm.seam.x + dx, sm.seam.y));
        if (l < minGap) minGap = l;
      }
    }
    const adjL = lumaOfRgb(rgbAt(img, sm.leftFill.x, sm.leftFill.y));
    const adjR = lumaOfRgb(rgbAt(img, sm.rightFill.x, sm.rightFill.y));
    if (minGap >= 22.0 && minGap <= 31.0 && Math.min(adjL, adjR) - minGap >= 5.5) gapHits.push(minGap);
  }
  const gapAsphaltLuma = gapHits.length
    ? +(gapHits.reduce((s, v) => s + v, 0) / gapHits.length).toFixed(2)
    : screenRoadLuma;

  // 4) Horizontal hatched median (open AND inside smoked move tiles) + Northern enemy markings
  const medOpen = sampleMarkingLuma(plan.medianOpenPts, screenRoadLuma + 16.0, 74.0);
  const medInTile = sampleMarkingLuma(plan.medianInsideTilePts, tilePlainAsphaltLuma + 12.0, 78.0);
  const northMark = sampleMarkingLuma(plan.northMarkPts, 42.0, 72.0);

  return {
    roadSamples: roadN,
    screenRoadLuma,
    meanR,
    meanG,
    meanB,
    bMinusR: +(meanB - meanR).toFixed(2),
    warmRoadPixelRatio,
    borderSamples: borderDiffs.length,
    borderStepDeltaLuma,
    midAvenueZebraPixels,
    trackGrooveSamples: trackHits.length,
    trackGrooveLuma,
    roadMinusTrackLuma: +(screenRoadLuma - trackGrooveLuma).toFixed(2),
    horizontalMedianOpenSamples: medOpen.count,
    horizontalMedianOpenLuma: medOpen.meanLuma,
    medianOpenMinusRoadLuma: +(medOpen.meanLuma - screenRoadLuma).toFixed(2),
    horizontalMedianInsideTileSamples: medInTile.count,
    horizontalMedianInsideTileLuma: medInTile.meanLuma,
    medianInsideMinusTilePlainLuma: +(medInTile.meanLuma - tilePlainAsphaltLuma).toFixed(2),
    northMarkingSamples: northMark.count,
    northMarkingLuma: northMark.meanLuma,
    tilePlainSamples: tilePlainHits.length,
    tilePlainAsphaltLuma,
    gapSamples: gapHits.length,
    gapAsphaltLuma,
    tilePlainMinusGapLuma: +(tilePlainAsphaltLuma - gapAsphaltLuma).toFixed(2)
  };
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
    stage: '260a',
    url: TARGET_URL,
    cacheBustVerified: false,
    anisotropyApplied: 0,
    viewport1080p: {},
    viewport720p: {},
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

    // ── 1920x1080 Overview Pass (ШТ-2 selected) ──
    const shotFullPath = path.join(OUT_DIR, `full_1080p_overview_sht2_${EXPECT_V}.png`);
    const ov1080Buf = await page.screenshot({ path: shotFullPath, type: 'png' });
    report.screenshots.full1080pOverviewSht2 = shotFullPath;
    const img1080 = decodePngRgba(ov1080Buf);

    const shotCropPath = path.join(OUT_DIR, `crop_median_through_smoked_tiles_${EXPECT_V}.png`);
    saveCropPng(img1080, 340, 420, 1240, 460, shotCropPath);
    report.screenshots.cropMedianThroughSmokedTiles = shotCropPath;

    const plan1080 = await buildProjectionPlan(page);
    report.anisotropyApplied = plan1080.anisotropyApplied;
    assertCheck(report.anisotropyApplied >= 8, `anisotropyApplied=${report.anisotropyApplied} < 8`);

    const m1080 = evaluateViewportPhotometry(img1080, plan1080);
    report.viewport1080p = m1080;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Assert all 1080p pixel targets
    assertCheck(m1080.roadSamples >= 30, `1080p insufficient open road samples (${m1080.roadSamples})`);
    assertCheck(m1080.screenRoadLuma >= 24.5 && m1080.screenRoadLuma <= 28.5, `1080p screenRoadLuma=${m1080.screenRoadLuma} outside [24.5..28.5]`);
    assertCheck(m1080.meanR < m1080.meanG && m1080.meanG < m1080.meanB, `1080p RGB [${m1080.meanR},${m1080.meanG},${m1080.meanB}] violates meanR < meanG < meanB`);
    assertCheck(m1080.bMinusR >= 5.0 && m1080.bMinusR <= 9.5, `1080p meanB-meanR=${m1080.bMinusR} outside [5.0..9.5]`);
    assertCheck(m1080.warmRoadPixelRatio === 0, `1080p warmRoadPixelRatio=${m1080.warmRoadPixelRatio}% !== 0.0%`);
    assertCheck(m1080.borderSamples >= 3 && m1080.borderStepDeltaLuma <= 2.5, `1080p borderStepDeltaLuma=${m1080.borderStepDeltaLuma} (n=${m1080.borderSamples}) > 2.5`);
    assertCheck(m1080.midAvenueZebraPixels === 0, `1080p midAvenueZebraPixels=${m1080.midAvenueZebraPixels} !== 0`);

    assertCheck(m1080.horizontalMedianOpenSamples >= 12, `1080p median open samples=${m1080.horizontalMedianOpenSamples} < 12`);
    assertCheck(m1080.horizontalMedianOpenLuma >= 50.0 && m1080.horizontalMedianOpenLuma <= 63.0, `1080p horizontalMedianOpenLuma=${m1080.horizontalMedianOpenLuma} outside [50.0..63.0]`);
    assertCheck(m1080.medianOpenMinusRoadLuma >= 23.0, `1080p horizontalMedianOpenLuma - screenRoadLuma = ${m1080.medianOpenMinusRoadLuma} < 23.0`);

    assertCheck(m1080.horizontalMedianInsideTileSamples >= 10, `1080p median inside tile samples=${m1080.horizontalMedianInsideTileSamples} < 10`);
    assertCheck(m1080.horizontalMedianInsideTileLuma >= 54.0 && m1080.horizontalMedianInsideTileLuma <= 67.0, `1080p horizontalMedianInsideTileLuma=${m1080.horizontalMedianInsideTileLuma} outside [54.0..67.0]`);
    assertCheck(m1080.medianInsideMinusTilePlainLuma >= 18.0, `1080p horizontalMedianInsideTileLuma - tilePlainAsphaltLuma = ${m1080.medianInsideMinusTilePlainLuma} < 18.0`);

    assertCheck(m1080.northMarkingSamples >= 10, `1080p north marking samples=${m1080.northMarkingSamples} < 10`);
    assertCheck(m1080.northMarkingLuma >= 48.0 && m1080.northMarkingLuma <= 62.0, `1080p northMarkingLuma=${m1080.northMarkingLuma} outside [48.0..62.0]`);

    assertCheck(m1080.trackGrooveSamples >= 10, `1080p track groove samples=${m1080.trackGrooveSamples} < 10`);
    assertCheck(m1080.trackGrooveLuma >= 13.5 && m1080.trackGrooveLuma <= 17.5, `1080p trackGrooveLuma=${m1080.trackGrooveLuma} outside [13.5..17.5]`);
    assertCheck(m1080.roadMinusTrackLuma >= 8.5, `1080p screenRoadLuma - trackGrooveLuma = ${m1080.roadMinusTrackLuma} < 8.5`);

    assertCheck(m1080.gapAsphaltLuma >= 24.5 && m1080.gapAsphaltLuma <= 28.5, `1080p gapAsphaltLuma=${m1080.gapAsphaltLuma} outside [24.5..28.5]`);
    assertCheck(m1080.tilePlainAsphaltLuma >= 33.5 && m1080.tilePlainAsphaltLuma <= 38.5, `1080p tilePlainAsphaltLuma=${m1080.tilePlainAsphaltLuma} outside [33.5..38.5]`);
    assertCheck(m1080.tilePlainMinusGapLuma >= 8.0 && m1080.tilePlainMinusGapLuma <= 11.5, `1080p tilePlainAsphaltLuma - gapAsphaltLuma = ${m1080.tilePlainMinusGapLuma} outside [8.0..11.5]`);

    assertCheck(plan1080.moveTileMeta.whitePerimeterVertices === 0 && plan1080.moveTileMeta.interiorDashedLineVertices === 0, 'Perimeter/dashed line vertices !== 0');

    // ── 1280x720 Overview Pass (ШТ-2 selected) ──
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(500);
    await page.mouse.move(10, 10);
    await sleep(200);

    const img720 = decodePngRgba(await page.screenshot({ type: 'png' }));
    const plan720 = await buildProjectionPlan(page);
    const m720 = evaluateViewportPhotometry(img720, plan720);
    report.viewport720p = m720;

    report.perf.viewport720pP95Ms = await measureP95FrameMs(page, 70);
    assertCheck(report.perf.viewport720pP95Ms <= 17.0, `720p p95=${report.perf.viewport720pP95Ms} > 17.0`);

    assertCheck(m720.screenRoadLuma >= 24.5 && m720.screenRoadLuma <= 28.5, `720p screenRoadLuma=${m720.screenRoadLuma} outside [24.5..28.5]`);
    assertCheck(m720.meanR < m720.meanG && m720.meanG < m720.meanB, `720p RGB [${m720.meanR},${m720.meanG},${m720.meanB}] violates meanR < meanG < meanB`);
    assertCheck(m720.warmRoadPixelRatio === 0, `720p warmRoadPixelRatio=${m720.warmRoadPixelRatio}% !== 0.0%`);
    assertCheck(m720.midAvenueZebraPixels === 0, `720p midAvenueZebraPixels=${m720.midAvenueZebraPixels} !== 0`);
    assertCheck(m720.horizontalMedianOpenLuma >= 50.0 && m720.horizontalMedianOpenLuma <= 63.0 && m720.medianOpenMinusRoadLuma >= 23.0, `720p median open=${m720.horizontalMedianOpenLuma} (+${m720.medianOpenMinusRoadLuma})`);
    assertCheck(m720.horizontalMedianInsideTileLuma >= 54.0 && m720.horizontalMedianInsideTileLuma <= 67.0 && m720.medianInsideMinusTilePlainLuma >= 18.0, `720p median in tile=${m720.horizontalMedianInsideTileLuma} (+${m720.medianInsideMinusTilePlainLuma})`);
    assertCheck(m720.northMarkingLuma >= 48.0 && m720.northMarkingLuma <= 62.0, `720p northMarkingLuma=${m720.northMarkingLuma} outside [48.0..62.0]`);
    assertCheck(m720.roadMinusTrackLuma >= 8.5, `720p screenRoadLuma - trackGrooveLuma = ${m720.roadMinusTrackLuma} < 8.5`);
    assertCheck(m720.tilePlainMinusGapLuma >= 8.0 && m720.tilePlainMinusGapLuma <= 11.5, `720p tilePlainAsphaltLuma - gapAsphaltLuma = ${m720.tilePlainMinusGapLuma} outside [8.0..11.5]`);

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

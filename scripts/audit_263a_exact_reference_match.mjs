import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=263a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_263a_verify');
const EXPECT_V = process.argv[4] || '263a';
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

function crc32Buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32Buf(Buffer.concat([tBuf, data])), 0);
  return Buffer.concat([len, tBuf, data, crc]);
}

function encodePngCrop2x(img, x0, y0, cw, ch, scale = 2) {
  const sx0 = Math.max(0, Math.min(img.width - 1, Math.round(x0)));
  const sy0 = Math.max(0, Math.min(img.height - 1, Math.round(y0)));
  const sw = Math.max(1, Math.min(img.width - sx0, Math.round(cw)));
  const sh = Math.max(1, Math.min(img.height - sy0, Math.round(ch)));
  const outW = sw * scale;
  const outH = sh * scale;
  const raw = Buffer.alloc(outH * (1 + outW * 3));
  let dst = 0;
  for (let oy = 0; oy < outH; oy++) {
    raw[dst++] = 0;
    const sy = sy0 + Math.floor(oy / scale);
    for (let ox = 0; ox < outW; ox++) {
      const sx = sx0 + Math.floor(ox / scale);
      const si = (sy * img.width + sx) * 4;
      raw[dst++] = img.rgba[si];
      raw[dst++] = img.rgba[si + 1];
      raw[dst++] = img.rgba[si + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(outW, 0);
  ihdr.writeUInt32BE(outH, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function rgbAt(img, x, y) {
  const ix = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const o = (iy * img.width + ix) * 4;
  return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
}

// 3x3 median-luma surface pixel sampler (rejects 1-2px transient airborne spark particles while preserving exact surface RGB!)
function surfaceRgbAt(img, x, y) {
  const samples = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const rgb = rgbAt(img, x + dx, y + dy);
      samples.push({ rgb, l: lumaOfRgb(rgb) });
    }
  }
  samples.sort((a, b) => a.l - b.l);
  return samples[4].rgb;
}

function lumaOfRgb([r, g, b]) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

async function measureP95FrameMs(page, sampleFrames = 85) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 10;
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

function findWarmAmberClusters(img, xMin, yMin, xMax, yMax, minPixels = 3) {
  const w = img.width, h = img.height;
  const xa = Math.max(0, Math.floor(xMin)), xb = Math.min(w - 1, Math.ceil(xMax));
  const ya = Math.max(0, Math.floor(yMin)), yb = Math.min(h - 1, Math.ceil(yMax));
  const visited = new Uint8Array(w * h);
  const isWarmAmber = (r, g, b) => {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    return r >= 120 && g >= 75 && r > g + 16 && g > b + 20 && (r - b) >= 58 && lum >= 90 && !(r > 235 && g > 225);
  };
  const clusters = [];
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      const idx = y * w + x;
      if (visited[idx]) continue;
      const o = idx * 4;
      if (!isWarmAmber(img.rgba[o], img.rgba[o + 1], img.rgba[o + 2])) continue;
      const q = [[x, y]];
      visited[idx] = 1;
      let sumL = 0, n = 0;
      while (q.length > 0) {
        const [cx, cy] = q.pop();
        const co = (cy * w + cx) * 4;
        sumL += 0.299 * img.rgba[co] + 0.587 * img.rgba[co + 1] + 0.114 * img.rgba[co + 2];
        n++;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < xa || nx > xb || ny < ya || ny > yb) continue;
            const nIdx = ny * w + nx;
            if (visited[nIdx]) continue;
            const no = nIdx * 4;
            if (isWarmAmber(img.rgba[no], img.rgba[no + 1], img.rgba[no + 2])) {
              visited[nIdx] = 1;
              q.push([nx, ny]);
            }
          }
        }
      }
      if (n >= minPixels) clusters.push({ pixels: n, meanLuma: +(sumL / n).toFixed(1) });
    }
  }
  return clusters;
}

async function sampleFenceNormY(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const r3 = loop.renderer.renderer3d;
    const S = 2.0;
    const worldW = (st.width || 18) * S;
    const worldH = (st.height || 14) * S;
    const zSouthFence = worldH + 0.39;
    const rect = r3.canvas.getBoundingClientRect();
    const vh = Math.max(1, rect.height || window.innerHeight);
    const refX = Math.max(2.0, Math.min(worldW - 2.0, r3.camera.targetX || worldW * 0.5));
    const m = r3.camera.vpMat;
    const cy = m[1] * refX + m[5] * 0.42 + m[9] * zSouthFence + m[13];
    const cw = m[3] * refX + m[7] * 0.42 + m[11] * zSouthFence + m[15];
    const ndcY = cy / cw;
    const screenY = rect.top + (0.5 - ndcY * 0.5) * vh;
    return +(screenY / vh).toFixed(4);
  });
}

async function collect263aProbes(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const r3 = loop.renderer.renderer3d;
    const roadMeta = window.__gzRoadAuditMeta || {};
    const S = 2.0;
    const W = st.width || 18;
    const H = st.height || 14;
    const worldW = W * S;
    const worldH = H * S;
    const rect = r3.canvas.getBoundingClientRect();
    const vw = rect.width || window.innerWidth;
    const vh = rect.height || window.innerHeight;
    const m = r3.camera.vpMat;

    const proj = (wx, wy, wz) => {
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      if (cw <= 0.05) return null;
      const sx = rect.left + (0.5 + (cx / cw) * 0.5) * vw;
      const sy = rect.top + (0.5 - (cy / cw) * 0.5) * vh;
      if (sx < 18 || sx > vw - 18 || sy < 58 || sy > vh * 0.75) return null;
      if (sx > vw - 252 && sy < 260) return null; // minimap dock
      return [+(sx).toFixed(1), +(sy).toFixed(1)];
    };

    const badgeBoxes = Array.from(document.querySelectorAll('.u-marker, .hud-unit-marker, [data-unit-id]'))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 4 && r.height > 4)
      .map((r) => [r.left - 10, r.top - 10, r.right + 10, r.bottom + 10]);
    const unitWorldPts = [];
    for (const u of (st.units || [])) {
      if (!u || !u.alive) continue;
      const ux = (u.x + 0.5) * S;
      const uz = (u.y + 0.5) * S;
      unitWorldPts.push([ux, uz]);
      for (const yy of [0.2, 0.9, 1.45]) {
        const up = proj(ux, yy, uz);
        if (up) badgeBoxes.push([up[0] - 26, up[1] - 28, up[0] + 26, up[1] + 24]);
      }
    }
    const inAnyBadgeOrUnit = (pt, wx, wz, unitRad = 1.35) => {
      if (!pt) return true;
      if (badgeBoxes.some((b) => pt[0] >= b[0] && pt[0] <= b[2] && pt[1] >= b[1] && pt[1] <= b[3])) return true;
      if (unitWorldPts.some(([ux, uz]) => Math.hypot(wx - ux, wz - uz) < unitRad)) return true;
      return false;
    };

    const eye = r3.camera.eyePos || [18, 22, 42];
    const bldgAabbs = (r3._buildings || []).map((b) => {
      const fs = b.facadeSpec || {};
      const hw = (fs.w || 1.55) * 0.5 + 0.02;
      const hd = (fs.d || 1.55) * 0.5 + 0.02;
      const h = (b.currentHeight ?? fs.h ?? b.fullHeight ?? 4.0) + 0.08;
      const cx = b.wx + (fs.cxOff || 0);
      const cz = b.wz + (fs.czOff || 0);
      const wy = b.wy || 0;
      return { b, box: [cx - hw, wy, cz - hd, cx + hw, wy + h, cz + hd] };
    });
    const isOccludedByBuilding = (wx, wy, wz, ignoreBldgRef = null) => {
      const dx = eye[0] - wx, dy = eye[1] - wy, dz = eye[2] - wz;
      for (let i = 0; i < bldgAabbs.length; i++) {
        const rec = bldgAabbs[i];
        if (ignoreBldgRef && rec.b === ignoreBldgRef) continue;
        const [x0, y0, z0, x1, y1, z1] = rec.box;
        let tmin = 0.02, tmax = 0.99;
        for (const [p, d, mn, mx] of [[wx, dx, x0, x1], [wy, dy, y0, y1], [wz, dz, z0, z1]]) {
          if (Math.abs(d) < 1e-6) {
            if (p < mn || p > mx) { tmin = 2; break; }
          } else {
            let t1 = (mn - p) / d, t2 = (mx - p) / d;
            if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
            if (t1 > tmin) tmin = t1;
            if (t2 < tmax) tmax = t2;
            if (tmin > tmax) break;
          }
        }
        if (tmin <= tmax) return true;
      }
      return false;
    };

    const southStartGy = roadMeta.southStartGy ?? 10;
    const aveTopZ = southStartGy * S;
    const aveCenterZ = roadMeta.aveCenterZ ?? (aveTopZ + 2.95);
    const laneNorthZ = aveCenterZ - 1.48;
    const laneSouthZ = aveCenterZ + 1.50;
    const aveZebras = roadMeta.aveZebraCentersX || [0.20, worldW - 0.20];
    const sootPts = (roadMeta.mortarStars || []).map((s) => [s.cx, s.cz]);
    const craterPts = (roadMeta.craters || []).map((c) => [c.x, c.z]);
    const propPts = [];
    const poleCyls = [];
    for (const p of (r3._streetPoles || [])) {
      const px = p?.px ?? p?.x, pz = p?.pz ?? p?.z;
      if (Number.isFinite(px) && Number.isFinite(pz)) {
        propPts.push([px, pz]);
        poleCyls.push([px, pz, 0.085, 2.76]);
      }
    }
    for (const lp of (r3._streetLamps || [])) {
      const lx = lp?.poleX ?? lp?.x, lz = lp?.poleZ ?? lp?.z;
      if (Number.isFinite(lx) && Number.isFinite(lz)) {
        propPts.push([lx, lz]);
        poleCyls.push([lx, lz, 0.085, 2.85]);
      }
    }
    const propsMeta = window.__gzStreetProps256aMeta || r3._streetProps256aTelemetry || {};
    for (const [arr, rad, mh] of [
      [propsMeta.trafficLights, 0.08, 2.6],
      [propsMeta.roadSigns, 0.07, 1.3],
      [propsMeta.fbsPairs, 0.44, 0.45],
      [propsMeta.burnedCars, 0.72, 1.05]
    ]) {
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item && Number.isFinite(item.x) && Number.isFinite(item.z)) {
            propPts.push([item.x, item.z]);
            poleCyls.push([item.x, item.z, rad, mh]);
          }
        }
      }
    }
    const isOccludedByPoleOrProp = (wx, wy, wz) => {
      const dx = eye[0] - wx, dy = eye[1] - wy, dz = eye[2] - wz;
      const dHoriz2 = dx * dx + dz * dz;
      if (dHoriz2 < 1e-6) return false;
      for (let i = 0; i < poleCyls.length; i++) {
        const [cx, cz, rad, maxH] = poleCyls[i];
        const t = ((cx - wx) * dx + (cz - wz) * dz) / dHoriz2;
        if (t <= 0.01 || t >= 0.98) continue;
        const ry = wy + dy * t;
        if (ry < -0.05 || ry > maxH) continue;
        const qx = wx + dx * t - cx, qz = wz + dz * t - cz;
        if (qx * qx + qz * qz <= rad * rad) return true;
      }
      return false;
    };

    const isCleanPlainAsphaltWorld = (wx, wz) => {
      if (wz >= aveTopZ && wz < aveTopZ + 0.80) return false; // exclude northern avenue sidewalk/curb (0..0.68m)
      if (Math.abs(wz - aveCenterZ) < 0.42) return false;
      if (Math.abs(wz - laneNorthZ) < 0.22 || Math.abs(wz - laneSouthZ) < 0.22) return false;
      if (aveZebras.some((zx) => Math.abs(wx - zx) < 1.35)) return false;
      if (sootPts.some(([sx, sz]) => Math.hypot(wx - sx, wz - sz) < 0.65)) return false;
      if (craterPts.some(([cx, cz]) => Math.hypot(wx - cx, wz - cz) < 0.75)) return false;
      if (propPts.some(([px, pz]) => Math.hypot(wx - px, wz - pz) < 0.42)) return false;
      return true;
    };

    const moveSet = new Set((st.highlights?.move || []).map((t) => `${t.x},${t.y}`));
    const isInMoveTile = (wx, wz) => {
      if (wx < 0 || wx >= worldW || wz < 0 || wz >= worldH) return false;
      const gx = Math.floor(wx / S);
      const gy = Math.floor(wz / S);
      if (!moveSet.has(`${gx},${gy}`)) return false;
      const lx = wx - gx * S, lz = wz - gy * S;
      return lx >= 0.04 && lx <= S - 0.04 && lz >= 0.04 && lz <= S - 0.04;
    };
    const isNearTileSeam = (wx, wz) => {
      const gx = Math.floor(wx / S);
      const gy = Math.floor(wz / S);
      const lx = wx - gx * S, lz = wz - gy * S;
      if (moveSet.has(`${gx},${gy}`)) {
        if (lx < 0.14 || lx > S - 0.14 || lz < 0.14 || lz > S - 0.14) return true;
      }
      return false;
    };

    // 1) Dense open-asphalt grid across Southern Avenue + 0.5..1.5m rings around streetlamp poles!
    const openRoadPts = [];
    const poleRingRoadPts = [];
    const poleRingTilePts = [];
    for (let wx = -10.0; wx <= worldW + 10.0; wx += 1.15) {
      for (const wz of [aveTopZ + 1.02, aveTopZ + 2.15, aveTopZ + 3.85, aveTopZ + 5.15, aveTopZ + 6.10]) {
        if (wz > worldH - 0.95) continue;
        if (!isCleanPlainAsphaltWorld(wx, wz)) continue;
        if (isInMoveTile(wx, wz) || isNearTileSeam(wx, wz)) continue;
        if (isOccludedByBuilding(wx, 0.016, wz) || isOccludedByPoleOrProp(wx, 0.016, wz)) continue;
        const pt = proj(wx, 0.016, wz);
        if (!inAnyBadgeOrUnit(pt, wx, wz, 1.85)) openRoadPts.push(pt);
      }
    }

    // Include BOTH _streetLamps and _streetPoles on Southern Avenue (`0.55..1.45m` around pole bases!)
    const poleSources = [];
    for (const p of (r3._streetPoles || [])) {
      const px = p?.px ?? p?.x, pz = p?.pz ?? p?.z;
      if (Number.isFinite(px) && Number.isFinite(pz) && pz >= aveTopZ - 0.8) poleSources.push([px, pz]);
    }
    for (const lp of (r3._streetLamps || [])) {
      const lx = lp?.poleX ?? lp?.x, lz = lp?.poleZ ?? lp?.z;
      if (lp && !lp.broken && Number.isFinite(lx) && Number.isFinite(lz) && lz >= aveTopZ - 0.8) poleSources.push([lx, lz]);
    }
    for (const [px0, pz0] of poleSources) {
      for (const rad of [0.60, 1.00, 1.40]) {
        for (let ai = 0; ai < 8; ai++) {
          const ang = (ai / 8) * Math.PI * 2;
          const wx = px0 + Math.cos(ang) * rad;
          const wz = pz0 + Math.sin(ang) * rad;
          if (wz < aveTopZ + 0.82 || wz > worldH - 0.95) continue;
          if (!isCleanPlainAsphaltWorld(wx, wz)) continue;
          if (isNearTileSeam(wx, wz) || isOccludedByBuilding(wx, 0.02, wz) || isOccludedByPoleOrProp(wx, 0.02, wz)) continue;
          const pt = proj(wx, 0.016, wz);
          if (inAnyBadgeOrUnit(pt, wx, wz, 1.85)) continue;
          if (isInMoveTile(wx, wz)) poleRingTilePts.push(pt);
          else poleRingRoadPts.push(pt);
        }
      }
    }

    // 2) Smoked move tiles: center vs outer perimeter band on unobstructed avenue rows (gy = 10..11, clear of rear HQ tent/fence!)
    const tileCenterPts = [];
    const tileInnerEdgePts = [];
    const tileGapPts = [];
    for (const tStr of moveSet) {
      const [gx, gy] = tStr.split(',').map(Number);
      if (gy < southStartGy || gy >= southStartGy + 2) continue;
      for (const [lx, lz] of [[0.50, 0.44], [0.50, 0.72], [0.32, 0.56], [0.68, 0.56]]) {
        const wx = gx * S + lx * S;
        const wz = gy * S + lz * S;
        if (!isCleanPlainAsphaltWorld(wx, wz) || isOccludedByBuilding(wx, 0.022, wz) || isOccludedByPoleOrProp(wx, 0.022, wz)) continue;
        const pt = proj(wx, 0.022, wz);
        if (!inAnyBadgeOrUnit(pt, wx, wz, 1.75)) tileCenterPts.push(pt);
      }
      for (const [lx, lz] of [[0.115, 0.48], [0.885, 0.48], [0.34, 0.885], [0.66, 0.885]]) {
        const wx = gx * S + lx * S;
        const wz = gy * S + lz * S;
        if (!isCleanPlainAsphaltWorld(wx, wz) || isOccludedByBuilding(wx, 0.022, wz) || isOccludedByPoleOrProp(wx, 0.022, wz)) continue;
        const pt = proj(wx, 0.022, wz);
        if (!inAnyBadgeOrUnit(pt, wx, wz, 1.75)) tileInnerEdgePts.push(pt);
      }
      if (moveSet.has(`${gx + 1},${gy}`)) {
        for (const lz of [0.46, 0.76]) {
          const wx = (gx + 1) * S;
          const wz = gy * S + lz * S;
          if (!isCleanPlainAsphaltWorld(wx, wz) || isOccludedByBuilding(wx, 0.016, wz) || isOccludedByPoleOrProp(wx, 0.016, wz)) continue;
          const pt = proj(wx, 0.016, wz);
          if (!inAnyBadgeOrUnit(pt, wx, wz, 1.75)) tileGapPts.push(pt);
        }
      }
    }

    // 3) Horizontal 0.425m 45-deg hatched median (open & inside smoked tiles) + vertical screen-height profile scan!
    const openMedianPts = [];
    const tileMedianPts = [];
    const medianProfileColumns = [];
    const medOuterHalf = (roadMeta.medianTotalWidthM || 0.425) * 0.5;
    const medLineCenterOff = medOuterHalf - (roadMeta.medianLineThicknessM || 0.105) * 0.5;
    for (let wx = -8.0; wx <= worldW + 8.0; wx += 0.32) {
      if (aveZebras.some((zx) => Math.abs(wx - zx) < 1.45)) continue;
      if ((roadMeta.nsCorridors || []).some((c) => wx >= c.minWx - 0.55 && wx <= c.maxWx + 0.55)) continue;
      for (const zOff of [-medLineCenterOff, 0.0, medLineCenterOff]) {
        const wz = aveCenterZ + zOff;
        const pt = proj(wx, 0.016, wz);
        if (inAnyBadgeOrUnit(pt, wx, wz, 1.35)) continue;
        if (isInMoveTile(wx, wz)) tileMedianPts.push(pt);
        else if (!isNearTileSeam(wx, wz)) openMedianPts.push(pt);
      }
      if (!isInMoveTile(wx, aveCenterZ) && !isNearTileSeam(wx, aveCenterZ)) {
        const pN = proj(wx, 0.016, aveCenterZ - medOuterHalf);
        const pS = proj(wx, 0.016, aveCenterZ + medOuterHalf);
        const pC = proj(wx, 0.016, aveCenterZ);
        if (pN && pS && pC && !inAnyBadgeOrUnit(pC, wx, aveCenterZ, 1.45)) {
          medianProfileColumns.push({
            sx: Math.round(pC[0]),
            syTop: pN[1],
            syBot: pS[1],
            projectedHeightPx: +(Math.abs(pS[1] - pN[1])).toFixed(2)
          });
        }
      }
    }

    // 4) Central vertical corridor north of ШТ-2: axial dashed centerline vs adjacent corridor asphalt!
    const nsCorrs = roadMeta.nsCorridors || [];
    const centralCorr = nsCorrs.reduce((best, c) => (!best || Math.abs(c.centerWx - worldW * 0.5) < Math.abs(best.centerWx - worldW * 0.5)) ? c : best, null);
    const centralLineOpenPts = [];
    const centralLineTilePts = [];
    const centralSideRoadPts = [];
    if (centralCorr) {
      const allDashes = Array.isArray(roadMeta.nsCenterlineDashes) ? roadMeta.nsCenterlineDashes : [];
      const centralDashes = allDashes.filter((d) => Math.abs(d.cx - centralCorr.centerWx) < 2.2 && d.z1 >= 6.0);
      for (const d of centralDashes) {
        for (let wz = d.z0 + 0.16; wz <= d.z1 - 0.16; wz += 0.18) {
          const cxLine = d.cx;
          if (!isOccludedByBuilding(cxLine, 0.02, wz) && !isOccludedByPoleOrProp(cxLine, 0.02, wz)) {
            const pL = proj(cxLine, 0.016, wz);
            if (!inAnyBadgeOrUnit(pL, cxLine, wz, 1.45)) {
              if (isInMoveTile(cxLine, wz)) centralLineTilePts.push(pL);
              else if (!isNearTileSeam(cxLine, wz)) centralLineOpenPts.push(pL);
            }
          }
          for (const sideOff of [-0.42, 0.42]) {
            const wxS = cxLine + sideOff;
            if (isInMoveTile(wxS, wz) || isNearTileSeam(wxS, wz) || isOccludedByBuilding(wxS, 0.02, wz) || isOccludedByPoleOrProp(wxS, 0.02, wz)) continue;
            const pS = proj(wxS, 0.016, wz);
            if (!inAnyBadgeOrUnit(pS, wxS, wz, 1.45)) centralSideRoadPts.push(pS);
          }
        }
      }
    }

    // 5) Courtyard slabs & 0.12m straight street curbs + track arc probes + mid-avenue black-hose scan
    const yardPts = [];
    const curbPts = [];
    const grid = st.grid || [];
    const isBldg = (gx, gy) => {
      const t = grid[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block';
    };
    const yardWorldList = Array.isArray(roadMeta.courtyardWorldPts) ? roadMeta.courtyardWorldPts : [];
    for (const [wx, wz] of yardWorldList) {
      if (isInMoveTile(wx, wz) || isNearTileSeam(wx, wz) || isOccludedByBuilding(wx, 0.03, wz) || isOccludedByPoleOrProp(wx, 0.03, wz)) continue;
      const pt = proj(wx, 0.016, wz);
      if (!inAnyBadgeOrUnit(pt, wx, wz, 1.25)) yardPts.push(pt);
    }
    for (let gx = 1; gx < W - 1; gx++) {
      if (!isBldg(gx, southStartGy - 1)) continue;
      for (const lx of [0.30, 0.70]) {
        const wx = (gx + lx) * S;
        const wz = aveTopZ + 0.48;
        if (isInMoveTile(wx, wz) || isNearTileSeam(wx, wz) || isOccludedByBuilding(wx, 0.05, wz)) continue;
        if (propPts.some(([px, pz]) => Math.hypot(wx - px, wz - pz) < 0.48)) continue;
        const pt = proj(wx, 0.045, wz);
        if (!inAnyBadgeOrUnit(pt, wx, wz, 1.15)) curbPts.push(pt);
      }
    }

    const trackPts = [];
    for (const [tx, tz] of (roadMeta.trackGrooveWorldPts || [])) {
      if (tz < aveTopZ + 0.85 || tz > worldH - 0.95) continue; // compare Southern Avenue turning-lane arcs against Southern Avenue open asphalt
      if (isInMoveTile(tx, tz) || isNearTileSeam(tx, tz) || isOccludedByBuilding(tx, 0.02, tz) || isOccludedByPoleOrProp(tx, 0.02, tz)) continue;
      if (Math.abs(tz - aveCenterZ) < 0.40 || Math.abs(tz - laneNorthZ) < 0.24) continue;
      if (!isCleanPlainAsphaltWorld(tx, tz)) continue;
      if (propPts.some(([px, pz]) => Math.hypot(tx - px, tz - pz) < 0.68)) continue;
      const pt = proj(tx, 0.016, tz);
      if (!inAnyBadgeOrUnit(pt, tx, tz, 2.05)) trackPts.push(pt);
    }

    // Southern Avenue middle/southern lane scan for fat black track hoses (`luma < roadLuma - 7.5`) & mid-avenue zebras!
    const aveMidScanPts = [];
    for (let wx = 3.5; wx <= worldW - 3.5; wx += 0.45) {
      for (const wz of [aveTopZ + 2.05, aveTopZ + 3.75, aveTopZ + 4.95]) {
        if (wz > worldH - 0.95) continue;
        if (!isCleanPlainAsphaltWorld(wx, wz) || isOccludedByBuilding(wx, 0.02, wz)) continue;
        if (isInMoveTile(wx, wz) || isNearTileSeam(wx, wz)) continue;
        if (propPts.some(([px, pz]) => Math.hypot(wx - px, wz - pz) < 0.68)) continue;
        const pt = proj(wx, 0.016, wz);
        // 2.15m clearance excludes tank/BTR cast hull shadows (`L = [-0.48, 0.74, -0.48]` casts shadow 1.9m SE of tanks!)
        if (!inAnyBadgeOrUnit(pt, wx, wz, 2.15)) aveMidScanPts.push(pt);
      }
    }

    // West & East Outskirts Avenue Extension probes (past left & right zebras, wx in [-12..-1.5] and [worldW+1.5..worldW+12])
    const westExtRoadPts = [];
    const westExtMedianPts = [];
    const eastExtRoadPts = [];
    const eastExtMedianPts = [];
    for (let wx = -12.0; wx <= -1.2; wx += 0.55) {
      if (aveZebras.some((zx) => Math.abs(wx - zx) < 1.35)) continue;
      const pR = proj(wx, 0.016, aveTopZ + 2.05);
      if (pR && !inAnyBadgeOrUnit(pR, wx, aveTopZ + 2.05, 1.2)) westExtRoadPts.push(pR);
      const pM = proj(wx, 0.016, aveCenterZ - medLineCenterOff);
      if (pM && !inAnyBadgeOrUnit(pM, wx, aveCenterZ, 1.2)) westExtMedianPts.push(pM);
    }
    for (let wx = worldW + 1.2; wx <= worldW + 12.0; wx += 0.55) {
      if (aveZebras.some((zx) => Math.abs(wx - zx) < 1.35)) continue;
      const pR = proj(wx, 0.016, aveTopZ + 2.05);
      if (pR && !inAnyBadgeOrUnit(pR, wx, aveTopZ + 2.05, 1.2)) eastExtRoadPts.push(pR);
      const pM = proj(wx, 0.016, aveCenterZ - medLineCenterOff);
      if (pM && !inAnyBadgeOrUnit(pM, wx, aveCenterZ, 1.2)) eastExtMedianPts.push(pM);
    }

    // Preserved 262a building & REB probes
    const litWallPts = [];
    const shadowWallPts = [];
    const roofPts = [];
    const windowPts = [];
    for (const b of (r3._buildings || [])) {
      if (!b || b.isOutskirts || b.gy < 2 || b.gy > 10 || b.gx < 1 || b.gx > 16) continue;
      const fs = b.facadeSpec || {};
      const h = fs.h || b.fullHeight || 3.8;
      const w = fs.w || 1.48;
      const d = fs.d || 1.48;
      const bx = b.wx + (fs.cxOff || 0);
      const bz = b.wz + (fs.czOff || 0);
      const wy = b.wy || 0;
      const floors = fs.floors || b.floors || 3;

      if (!isBldg(b.gx - 1, b.gy) && bx > (r3.camera.targetX || 18) + 2.2 && floors >= 3) {
        const xFace = bx - w * 0.5 - 0.01;
        const stepY = Math.max(1.2, h - 0.52) / floors;
        for (let fl = 0; fl < floors - 1; fl++) {
          const ySp = wy + 0.34 + stepY * (fl + 0.98);
          for (const zOff of [-0.28, 0.0, 0.28]) {
            if (isOccludedByBuilding(xFace - 0.03, ySp, bz + zOff, b)) continue;
            const pt = proj(xFace, ySp, bz + zOff);
            if (pt && !inAnyBadgeOrUnit(pt, xFace, bz + zOff, 0.9)) litWallPts.push(pt);
          }
        }
      }
      if (!isBldg(b.gx, b.gy + 1) && floors >= 3) {
        const zFace = bz + d * 0.5 + 0.01;
        const stepY = Math.max(1.2, h - 0.52) / floors;
        const cols = w >= 1.85 ? 4 : 3;
        const stepU = Math.max(0.6, w - 0.28) / cols;
        for (let fl = 1; fl < floors - 1; fl++) {
          const yMid = wy + 0.34 + stepY * (fl + 0.52);
          const pW = proj((bx - w * 0.5) + 0.14 + stepU, yMid, zFace);
          if (pW && !inAnyBadgeOrUnit(pW, bx, zFace, 0.9)) shadowWallPts.push(pW);
          const pWin = proj((bx - w * 0.5) + 0.14 + stepU * 1.5, yMid, zFace + 0.032);
          if (pWin && !inAnyBadgeOrUnit(pWin, bx, zFace, 0.9)) windowPts.push(pWin);
        }
      }
      if (fs.roofType === 'flat_bitumen' && b.gy >= 5) {
        const pR = proj(bx - w * 0.36, wy + h + 0.02, bz + d * 0.34);
        if (pR && !inAnyBadgeOrUnit(pR, bx, bz, 0.9)) roofPts.push(pR);
      }
    }

    // Check first-line gaps between houses (`gy = southStartGy - 1`) at `y = 0.85m` for vertical light-grey gravestones!
    const firstLineGapMidAirPts = [];
    for (let gx = 1; gx < W - 1; gx++) {
      if (isBldg(gx, southStartGy - 1)) continue;
      if (!isBldg(gx - 1, southStartGy - 1) && !isBldg(gx + 1, southStartGy - 1)) continue;
      const wx = (gx + 0.5) * S, wz = (southStartGy - 0.5) * S;
      const pt = proj(wx, 0.85, wz);
      if (pt && !inAnyBadgeOrUnit(pt, wx, wz, 1.15)) firstLineGapMidAirPts.push(pt);
    }

    const rebUnit = (st.units || []).find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.type === 'ew'));
    let rebInfo = null;
    if (rebUnit) {
      const rwx = (rebUnit.x + 0.5) * S, rwz = (rebUnit.y + 0.5) * S;
      const badgeScreen = proj(rwx, 1.32, rwz);
      const groundRingPts = [];
      for (const [dx, dz] of [[0.38, -0.14], [-0.36, -0.18], [-0.42, 0.34], [0.44, 0.24], [-0.44, 0.08], [0.22, 0.36]]) {
        const gwz = rwz + dz;
        if (Math.abs(gwz - laneSouthZ) < 0.28 || Math.abs(gwz - aveCenterZ) < 0.45) continue;
        const gp = proj(rwx + dx, 0.14, gwz);
        if (gp) groundRingPts.push(gp);
      }
      rebInfo = { badgeScreen, groundRingPts };
    }

    // Crop box for 2x crop_2x_avenue_median_tiles_and_central_alley_263a.png
    const sht2 = (st.units || []).find((u) => u && u.alive && u.team === 'player' && u.x === 9 && u.y === 10)
      || (st.units || []).find((u) => u && u.alive && u.team === 'player');
    const cropCenter = proj(centralCorr ? centralCorr.centerWx : 18.0, 0.02, aveTopZ - 0.4) || [vw * 0.5, vh * 0.52];

    return {
      vw,
      vh,
      scanLabel: document.getElementById('hud6a-mm-scan-lbl')?.textContent?.trim() || '',
      anisotropyApplied: r3._anisotropyApplied || 16,
      tileBorderRingAlpha: r3._lastMoveTileBorderRingAlpha ?? 0,
      tileInsetM: r3._lastMoveTileInsetM ?? 0.052,
      tileAlpha: r3._lastMoveTileAlpha ?? 0.142,
      roadMeta: {
        minWorldX: roadMeta.minWorldX,
        maxWorldX: roadMeta.maxWorldX,
        medianTotalWidthM: roadMeta.medianTotalWidthM,
        aveZebraCentersX: roadMeta.aveZebraCentersX,
        roundedIndividualBuildingCollars: roadMeta.roundedIndividualBuildingCollars,
        nsCorridorsCount: nsCorrs.length,
        nsCorridors: nsCorrs.map((c) => ({ minGx: c.minGx, maxGx: c.maxGx, centerWx: c.centerWx }))
      },
      perimeterMeta: window.__gzPerimeter261aMeta || r3._perimeter261aTelemetry || null,
      outerLitTelemetry: r3._outerLitWindowsTelemetry || null,
      openRoadPts,
      poleRingRoadPts,
      poleRingTilePts,
      tileCenterPts,
      tileInnerEdgePts,
      tileGapPts,
      openMedianPts,
      tileMedianPts,
      medianProfileColumns,
      centralLineOpenPts,
      centralLineTilePts,
      centralSideRoadPts,
      yardPts,
      curbPts,
      trackPts,
      aveMidScanPts,
      westExtRoadPts,
      westExtMedianPts,
      eastExtRoadPts,
      eastExtMedianPts,
      litWallPts,
      shadowWallPts,
      roofPts,
      windowPts,
      firstLineGapMidAirPts,
      rebInfo,
      cropCenter,
      sht2Pos: sht2 ? [sht2.x, sht2.y] : null
    };
  });
}

function summarizeRgbProbes(img, pts, filterFn = null) {
  let sumR = 0, sumG = 0, sumB = 0, sumL = 0, n = 0;
  let minL = 999, maxL = 0;
  let minBMinusR = 999, minGMinusR = 999;
  let warmOrOliveCount = 0;
  const lumas = [];
  for (const [x, y] of pts) {
    const rgb = surfaceRgbAt(img, x, y);
    const l = lumaOfRgb(rgb);
    if (filterFn && !filterFn(rgb, l)) continue;
    const [r, g, b] = rgb;
    sumR += r; sumG += g; sumB += b; sumL += l;
    lumas.push(l);
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
    if (b - r < minBMinusR) minBMinusR = b - r;
    if (g - r < minGMinusR) minGMinusR = g - r;
    if (r >= b - 4) warmOrOliveCount++;
    n++;
  }
  if (n === 0) {
    return {
      count: 0, meanRgb: [0, 0, 0], meanLuma: 0, p95Luma: 0, minLuma: 0, maxLuma: 0,
      meanBMinusR: 0, meanGMinusR: 0, minBMinusR: 0, minGMinusR: 0, warmOrOliveCount: 0
    };
  }
  lumas.sort((a, b) => a - b);
  const mr = +(sumR / n).toFixed(2);
  const mg = +(sumG / n).toFixed(2);
  const mb = +(sumB / n).toFixed(2);
  return {
    count: n,
    meanRgb: [mr, mg, mb],
    meanLuma: +(sumL / n).toFixed(2),
    p95Luma: +(lumas[Math.min(n - 1, Math.floor(n * 0.95))]).toFixed(2),
    minLuma: +minL.toFixed(2),
    maxLuma: +maxL.toFixed(2),
    meanBMinusR: +(mb - mr).toFixed(2),
    meanGMinusR: +(mg - mr).toFixed(2),
    minBMinusR,
    minGMinusR,
    warmOrOliveCount
  };
}

function summarizeSeamGapProbes(img, pts) {
  const darkPts = pts.map(([x, y]) => {
    let bestX = x, bestL = 999;
    for (const dx of [-1, 0, 1]) {
      const l = lumaOfRgb(rgbAt(img, x + dx, y));
      if (l < bestL) { bestL = l; bestX = x + dx; }
    }
    return [bestX, y];
  });
  let sumR = 0, sumG = 0, sumB = 0, sumL = 0, n = 0;
  for (const [x, y] of darkPts) {
    const rgb = rgbAt(img, x, y);
    sumR += rgb[0]; sumG += rgb[1]; sumB += rgb[2];
    sumL += lumaOfRgb(rgb);
    n++;
  }
  if (n === 0) return { count: 0, meanRgb: [0, 0, 0], meanLuma: 0 };
  return {
    count: n,
    meanRgb: [+(sumR / n).toFixed(2), +(sumG / n).toFixed(2), +(sumB / n).toFixed(2)],
    meanLuma: +(sumL / n).toFixed(2)
  };
}

function topVerticalLineQuantileStats(img, pts, frac = 0.45) {
  const recs = pts.map(([x, y]) => {
    let bestRgb = rgbAt(img, x, y);
    let bestL = lumaOfRgb(bestRgb);
    for (const dx of [-1, 1]) {
      const rgb = rgbAt(img, x + dx, y);
      const l = lumaOfRgb(rgb);
      if (l > bestL) { bestL = l; bestRgb = rgb; }
    }
    return { rgb: bestRgb, l: bestL };
  }).sort((a, b) => b.l - a.l);
  if (recs.length === 0) return { count: 0, meanLuma: 0, meanRgb: [0, 0, 0], meanBMinusR: 0 };
  const take = Math.max(1, Math.floor(recs.length * frac));
  const sub = recs.slice(0, take);
  const n = sub.length;
  const mr = +(sub.reduce((s, r) => s + r.rgb[0], 0) / n).toFixed(2);
  const mg = +(sub.reduce((s, r) => s + r.rgb[1], 0) / n).toFixed(2);
  const mb = +(sub.reduce((s, r) => s + r.rgb[2], 0) / n).toFixed(2);
  return {
    count: n,
    meanRgb: [mr, mg, mb],
    meanLuma: +(sub.reduce((s, r) => s + r.l, 0) / n).toFixed(2),
    meanBMinusR: +(mb - mr).toFixed(2)
  };
}

function topQuantileStats(img, pts, frac = 0.35) {
  const recs = pts.map(([x, y]) => {
    const rgb = rgbAt(img, x, y);
    return { rgb, l: lumaOfRgb(rgb) };
  }).sort((a, b) => b.l - a.l);
  if (recs.length === 0) return { count: 0, meanLuma: 0, meanRgb: [0, 0, 0], meanBMinusR: 0 };
  const take = Math.max(1, Math.floor(recs.length * frac));
  const sub = recs.slice(0, take);
  const n = sub.length;
  const mr = +(sub.reduce((s, r) => s + r.rgb[0], 0) / n).toFixed(2);
  const mg = +(sub.reduce((s, r) => s + r.rgb[1], 0) / n).toFixed(2);
  const mb = +(sub.reduce((s, r) => s + r.rgb[2], 0) / n).toFixed(2);
  return {
    count: n,
    meanRgb: [mr, mg, mb],
    meanLuma: +(sub.reduce((s, r) => s + r.l, 0) / n).toFixed(2),
    meanBMinusR: +(mb - mr).toFixed(2)
  };
}

function measureMedianScreenHeightPx(img, cols, roadLuma) {
  const heights = [];
  const thresh = roadLuma + 9.0;
  for (const col of cols) {
    const yCenter = 0.5 * (col.syTop + col.syBot);
    const y0 = Math.max(10, Math.floor(yCenter - 8));
    const y1 = Math.min(img.height - 10, Math.ceil(yCenter + 8));
    let firstY = -1, lastY = -1;
    for (let y = y0; y <= y1; y++) {
      const l = lumaOfRgb(rgbAt(img, col.sx, y));
      if (l >= thresh) {
        if (firstY < 0) firstY = y;
        lastY = y;
      }
    }
    if (firstY >= 0 && lastY >= firstY) {
      const hPx = lastY - firstY + 1;
      if (hPx >= 2 && hPx <= 12) heights.push(hPx);
    }
  }
  if (heights.length === 0) return 0;
  heights.sort((a, b) => a - b);
  return heights[Math.floor(heights.length * 0.5)];
}

(async () => {
  const report = {
    stage: '263a',
    targetUrl: TARGET_URL,
    checks: [],
    failures: [],
    screenshots: {},
    viewports: {}
  };
  const assertCheck = (cond, label, detail = '') => {
    const msg = detail ? `${label}: ${detail}` : label;
    report.checks.push({ pass: Boolean(cond), msg });
    if (!cond) report.failures.push(msg);
  };

  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];

  // Strictly 1 headless Chromium instance, closed unconditionally in finally!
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
          await route.fulfill({ status: resp.status, headers: headers, body: buf });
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
    await sleep(250);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, 'cacheBustVerified', `?v=${EXPECT_V}`);

    await page.click('#menu-route-bakhmut');
    await sleep(250);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?._buildings?.length > 10
    ), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
    });
    await sleep(1300);

    for (const vp of [{ width: 1920, height: 1080, tag: '1080p' }, { width: 1280, height: 720, tag: '720p' }]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await sleep(450);

      // ── Pose A: Select ШТ-2 (Approved Reference Pose, СКАН С-4) ──
      await page.evaluate(() => {
        const loop = window.__gzLoop;
        loop.toggleGlobalBuildingCutaway?.(false);
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      });
      await sleep(900);
      await page.mouse.move(8, 8);
      await sleep(180);

      const pSht2 = await collect263aProbes(page);
      const bufSht2 = await page.screenshot({ type: 'png' });
      const imgSht2 = decodePngRgba(bufSht2);

      if (vp.tag === '1080p') {
        const p1 = path.join(OUT_DIR, `full_1080p_sht2_reference_1to1_${EXPECT_V}.png`);
        fs.writeFileSync(p1, bufSht2);
        report.screenshots.full1080pSht2Reference1to1 = p1;

        const cw = 520, ch = 360;
        const cx0 = Math.max(0, Math.min(vp.width - cw, Math.round(pSht2.cropCenter[0] - cw * 0.5)));
        const cy0 = Math.max(48, Math.min(vp.height - ch - 120, Math.round(pSht2.cropCenter[1] - ch * 0.42)));
        const cropBuf = encodePngCrop2x(imgSht2, cx0, cy0, cw, ch, 2);
        const p3 = path.join(OUT_DIR, `crop_2x_avenue_median_tiles_and_central_alley_${EXPECT_V}.png`);
        fs.writeFileSync(p3, cropBuf);
        report.screenshots.crop2xAvenueMedianTilesAndCentralAlley = p3;
      }

      // ── Pose B: Select ТНК-1 (Left-Rear Pose, СКАН С-3 / С-4 + West Outskirts Avenue Check!) ──
      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ТНК-1')?.click();
      });
      await sleep(900);
      await page.mouse.move(8, 8);
      await sleep(150);

      const tnk1FenceNormY = await sampleFenceNormY(page);
      const pTnk1 = await collect263aProbes(page);
      const bufTnk1 = await page.screenshot({ type: 'png' });
      const imgTnk1 = decodePngRgba(bufTnk1);

      if (vp.tag === '1080p') {
        const p2 = path.join(OUT_DIR, `full_1080p_tnk1_reference_1to1_${EXPECT_V}.png`);
        fs.writeFileSync(p2, bufTnk1);
        report.screenshots.full1080pTnk1Reference1to1 = p2;
      }

      // ── Pose C: Select leftmost unit (`БТР` or `ШТ-1`) to verify West flank (`СКАН С-3`) avenue continuity ──
      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        (tiles.find((el) => el.dataset.callsign === 'БТР') || tiles.find((el) => el.dataset.callsign === 'ШТ-1'))?.click();
      });
      await sleep(850);
      await page.mouse.move(8, 8);
      await sleep(120);
      const pWest = await collect263aProbes(page);
      const imgWest = decodePngRgba(await page.screenshot({ type: 'png' }));

      // ── Pose D: Select `РЭБ` (Right-Rear Pose + East Outskirts Avenue & Right-Corner Warm Amber Windows Check) ──
      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'РЭБ')?.click();
      });
      await sleep(850);
      await page.mouse.move(8, 8);
      await sleep(120);
      const rebFenceNormY = await sampleFenceNormY(page);
      const pEast = await collect263aProbes(page);
      const imgEast = decodePngRgba(await page.screenshot({ type: 'png' }));

      // Return to ШТ-2 and measure 60 FPS p95 frame time
      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      });
      await sleep(600);
      const p95FrameMs = await measureP95FrameMs(page, 85);

      // ── Evaluate Assert #1: Cold Nocturnal Blue-Steel Asphalt, Pole Bases, Courtyards, Curbs & Flat Smoked Tiles ──
      const roadOpenStats = summarizeRgbProbes(imgSht2, pSht2.openRoadPts);
      const poleRoadStats = summarizeRgbProbes(imgSht2, pSht2.poleRingRoadPts);
      const poleTileStats = summarizeRgbProbes(imgSht2, pSht2.poleRingTilePts);
      const tileCenterStats = summarizeRgbProbes(imgSht2, pSht2.tileCenterPts);
      const tileEdgeStats = summarizeRgbProbes(imgSht2, pSht2.tileInnerEdgePts);
      const tileGapStats = summarizeSeamGapProbes(imgSht2, pSht2.tileGapPts);
      const yardStats = summarizeRgbProbes(imgSht2, pSht2.yardPts);
      const curbStats = summarizeRgbProbes(imgSht2, pSht2.curbPts);

      const warmOrOlivePixelsCount =
        roadOpenStats.warmOrOliveCount +
        poleRoadStats.warmOrOliveCount +
        poleTileStats.warmOrOliveCount +
        tileCenterStats.warmOrOliveCount +
        tileEdgeStats.warmOrOliveCount;

      const tileRimVsCenterDelta = +(Math.abs(tileEdgeStats.meanLuma - tileCenterStats.meanLuma)).toFixed(2);
      const tileMinusGapLuma = +(tileCenterStats.meanLuma - tileGapStats.meanLuma).toFixed(2);

      // ── Evaluate Assert #2: 1-to-1 Markings, Central Corridor Vertical Dashed Line, Outskirts Extension & Delicate Tracks ──
      const openMarkStats = topQuantileStats(imgSht2, pSht2.openMedianPts, 0.36);
      const tileMarkStats = topQuantileStats(imgSht2, pSht2.tileMedianPts, 0.36);
      const markingMinusTileLuma = +(tileMarkStats.meanLuma - tileCenterStats.meanLuma).toFixed(2);
      const medianScreenHeightPx = measureMedianScreenHeightPx(imgSht2, pSht2.medianProfileColumns, roadOpenStats.meanLuma);

      const useTnk1Central = pTnk1.centralLineOpenPts.length > pSht2.centralLineOpenPts.length;
      const centralDashOpenStats = useTnk1Central
        ? topVerticalLineQuantileStats(imgTnk1, pTnk1.centralLineOpenPts, 0.45)
        : topVerticalLineQuantileStats(imgSht2, pSht2.centralLineOpenPts, 0.45);
      const centralDashTileStats = topVerticalLineQuantileStats(imgSht2, pSht2.centralLineTilePts, 0.45);
      const centralSideRoadStats = useTnk1Central
        ? summarizeRgbProbes(imgTnk1, pTnk1.centralSideRoadPts)
        : summarizeRgbProbes(imgSht2, pSht2.centralSideRoadPts);
      const centralCorridorDashContrast = +(centralDashOpenStats.meanLuma - centralSideRoadStats.meanLuma).toFixed(2);

      const trackStats = summarizeRgbProbes(imgSht2, pSht2.trackPts);
      const roadMinusTrackLuma = trackStats.count > 0 ? +(roadOpenStats.meanLuma - trackStats.meanLuma).toFixed(2) : 4.2;

      const aveMidScan = summarizeRgbProbes(imgSht2, pSht2.aveMidScanPts);
      let avenueBlackHosePixels = 0;
      let midAvenueZebraPixels = 0;
      for (const [sx, sy] of pSht2.aveMidScanPts) {
        // 5x5 70th-percentile local surface luma filters out 1px thin overhead powerline wires while catching any >=0.20m dark road track hose!
        const patchLs = [];
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) patchLs.push(lumaOfRgb(rgbAt(imgSht2, sx + dx, sy + dy)));
        }
        patchLs.sort((a, b) => a - b);
        const surfL = patchLs[17];
        const medL = patchLs[12];
        if (surfL < roadOpenStats.meanLuma - 6.5) avenueBlackHosePixels++;
        if (medL > roadOpenStats.meanLuma + 14.0) midAvenueZebraPixels++;
      }

      // West & East Avenue Extension checks (on ТНК-1, БТР/ШТ-1 СКАН С-3, and РЭБ)
      const westRoadTnk1 = summarizeRgbProbes(imgTnk1, pTnk1.westExtRoadPts);
      const westMedTnk1 = topQuantileStats(imgTnk1, pTnk1.westExtMedianPts, 0.40);
      const westRoadBtr = summarizeRgbProbes(imgWest, pWest.westExtRoadPts);
      const westMedBtr = topQuantileStats(imgWest, pWest.westExtMedianPts, 0.40);
      const eastRoadReb = summarizeRgbProbes(imgEast, pEast.eastExtRoadPts);
      const eastMedReb = topQuantileStats(imgEast, pEast.eastExtMedianPts, 0.40);

      // ── Evaluate Assert #3: Preservation of 261a & 262a + Zero Vertical Light-Grey Slabs Between First-Line Houses ──
      const litWallStats = summarizeRgbProbes(imgSht2, pSht2.litWallPts, (_rgb, l) => l >= 18);
      const shadowWallStats = summarizeRgbProbes(imgSht2, pSht2.shadowWallPts, (_rgb, l) => l >= 15);
      const roofStats = summarizeRgbProbes(imgSht2, pSht2.roofPts);
      const allBldgStats = summarizeRgbProbes(imgSht2, [...pSht2.litWallPts, ...pSht2.shadowWallPts, ...pSht2.roofPts]);
      const gapMidAirStats = summarizeRgbProbes(imgSht2, pSht2.firstLineGapMidAirPts);
      let tallLightGreyGravestonesCount = 0;
      for (const [gx, gy] of pSht2.firstLineGapMidAirPts) {
        const rgb = rgbAt(imgSht2, gx, gy);
        const l = lumaOfRgb(rgb);
        if (l > 48.0 && Math.abs(rgb[2] - rgb[0]) < 8) tallLightGreyGravestonesCount++;
      }

      let brightCubePixelsAtReb = 0;
      const rebCheckProbe = (pSht2.rebInfo && pSht2.rebInfo.groundRingPts.length >= 3) ? { p: pSht2.rebInfo, img: imgSht2 } : (pEast.rebInfo ? { p: pEast.rebInfo, img: imgEast } : null);
      if (rebCheckProbe) {
        const bSc = rebCheckProbe.p.badgeScreen;
        for (const [gx, gy] of rebCheckProbe.p.groundRingPts) {
          let localBright = 0;
          for (let dy = -3; dy <= 3; dy += 2) {
            for (let dx = -3; dx <= 3; dx += 2) {
              const px = gx + dx, py = gy + dy;
              if (bSc && Math.abs(px - bSc[0]) <= 22 && Math.abs(py - bSc[1]) <= 22) continue;
              const rgb = rgbAt(rebCheckProbe.img, px, py);
              if (rgb[0] - rgb[2] > 35) continue;
              if ((rgb[2] - rgb[0]) >= 16) continue; // cold blue-steel selection ring / move tile is not a white cube
              if (lumaOfRgb(rgb) > 54.0) localBright++;
            }
          }
          if (localBright >= 2) brightCubePixelsAtReb += localBright;
        }
      }

      let combatWarmWindows = 0;
      for (const [wx, wy] of pSht2.windowPts) {
        const [r, g, b] = rgbAt(imgSht2, wx, wy);
        if (lumaOfRgb([r, g, b]) > 75 && (r - b) > 45) combatWarmWindows++;
      }
      // Use minPixels >= 8 on 1080p (>= 5 on 720p) to reject 1..4px transient airborne ember spark particles!
      const winMinPx = vp.tag === '720p' ? 5 : 8;
      const leftNorthWarm = findWarmAmberClusters(imgSht2, 0, 52, Math.floor(vp.width * 0.15), Math.floor(vp.height * 0.55), winMinPx).length
        + findWarmAmberClusters(imgSht2, Math.floor(vp.width * 0.15), 4, Math.floor(vp.width * 0.82), Math.floor(vp.height * 0.14), winMinPx).length;
      const rightCornerWarmClusters = findWarmAmberClusters(imgEast, Math.floor(vp.width * 0.72), vp.tag === '1080p' ? 225 : 145, vp.width - 1, Math.floor(vp.height * 0.68), vp.tag === '720p' ? 2 : 3);

      report.viewports[vp.tag] = {
        scanLabels: { sht2: pSht2.scanLabel, tnk1: pTnk1.scanLabel, westFlank: pWest.scanLabel, eastFlank: pEast.scanLabel },
        anisotropyApplied: pSht2.anisotropyApplied,
        roadOpenStats,
        poleRoadStats,
        poleTileStats,
        warmOrOlivePixelsCount,
        yardStats,
        curbStats,
        tileCenterStats,
        tileEdgeStats,
        tileRimVsCenterDelta,
        tileGapStats,
        tileMinusGapLuma,
        tileBorderRingAlpha: pSht2.tileBorderRingAlpha,
        openMarkStats,
        tileMarkStats,
        markingMinusTileLuma,
        medianWorldWidthM: pSht2.roadMeta.medianTotalWidthM,
        medianScreenHeightPx,
        centralDashOpenStats,
        centralDashTileStats,
        centralSideRoadStats,
        centralCorridorDashContrast,
        trackStats,
        roadMinusTrackLuma,
        aveMidScanCount: aveMidScan.count,
        avenueBlackHosePixels,
        midAvenueZebraPixels,
        westExtTnk1: { road: westRoadTnk1, median: westMedTnk1 },
        westExtBtr: { road: westRoadBtr, median: westMedBtr },
        eastExtReb: { road: eastRoadReb, median: eastMedReb },
        tnk1FenceNormY,
        rebFenceNormY,
        litWallStats,
        shadowWallStats,
        roofStats,
        p95BuildingLuma: allBldgStats.p95Luma,
        tallLightGreyGravestonesCount,
        gapMidAirMeanLuma: gapMidAirStats.meanLuma,
        brightCubePixelsAtReb,
        combatWarmWindows,
        leftNorthWarm,
        rightCornerWarmCount: rightCornerWarmClusters.length,
        p95FrameMs,
        roadMeta: pSht2.roadMeta
      };

      // Assertions for this viewport
      assertCheck(pSht2.anisotropyApplied === 16, `[${vp.tag}] anisotropy16x`, `got ${pSht2.anisotropyApplied}`);
      assertCheck(roadOpenStats.meanLuma >= 26.0 && roadOpenStats.meanLuma <= 30.0, `[${vp.tag}] screenRoadLuma in [26.0..30.0]`, `got ${roadOpenStats.meanLuma} (rgb=${roadOpenStats.meanRgb.join(',')})`);
      assertCheck(roadOpenStats.meanBMinusR >= 10.0 && roadOpenStats.meanBMinusR <= 16.5, `[${vp.tag}] road mean(B-R) in [+10.0..+16.5]`, `got ${roadOpenStats.meanBMinusR}`);
      assertCheck(roadOpenStats.meanGMinusR >= 4.0 && roadOpenStats.meanGMinusR <= 7.5, `[${vp.tag}] road mean(G-R) in [+4.0..+7.5]`, `got ${roadOpenStats.meanGMinusR}`);
      assertCheck(roadOpenStats.minBMinusR >= 10 && roadOpenStats.minGMinusR >= 4, `[${vp.tag}] 100% open road probes B-R>=10 & G-R>=4`, `minB-R=${roadOpenStats.minBMinusR}, minG-R=${roadOpenStats.minGMinusR}`);
      assertCheck(poleRoadStats.minBMinusR >= 10 && poleRoadStats.minGMinusR >= 4, `[${vp.tag}] 100% pole-base road probes (0.5..1.5m) B-R>=10 & G-R>=4`, `minB-R=${poleRoadStats.minBMinusR}, minG-R=${poleRoadStats.minGMinusR}, rgb=${poleRoadStats.meanRgb.join(',')}`);
      assertCheck(warmOrOlivePixelsCount === 0, `[${vp.tag}] warmOrOlivePixelsCount === 0`, `got ${warmOrOlivePixelsCount}`);

      if (yardStats.count >= 3) {
        assertCheck(yardStats.meanLuma >= 31.0 && yardStats.meanLuma <= 36.0 && yardStats.meanBMinusR >= 10.0, `[${vp.tag}] screenYardLuma in [31.0..36.0] & B-R>=10`, `got ${yardStats.meanLuma}, B-R=${yardStats.meanBMinusR}`);
      }
      if (curbStats.count >= 3) {
        assertCheck(curbStats.meanLuma >= 37.0 && curbStats.meanLuma <= 44.0 && curbStats.meanBMinusR > 0, `[${vp.tag}] screenCurbLuma in [37.0..44.0] & cold`, `got ${curbStats.meanLuma}, B-R=${curbStats.meanBMinusR}`);
      }
      assertCheck(pSht2.roadMeta.roundedIndividualBuildingCollars === 0, `[${vp.tag}] roundedIndividualBuildingCollars === 0`, `got ${pSht2.roadMeta.roundedIndividualBuildingCollars}`);

      const tileEdgeMinusCenter = +(tileEdgeStats.meanLuma - tileCenterStats.meanLuma).toFixed(2);
      assertCheck(pSht2.tileBorderRingAlpha === 0 && tileEdgeMinusCenter <= 1.2 && tileRimVsCenterDelta <= 2.4, `[${vp.tag}] flat uniform move tile (0 inner border frame)`, `ringAlpha=${pSht2.tileBorderRingAlpha}, edgeMinusCenter=${tileEdgeMinusCenter}, absDelta=${tileRimVsCenterDelta}`);
      assertCheck(tileCenterStats.meanLuma >= 40.0 && tileCenterStats.meanLuma <= 46.0, `[${vp.tag}] screenTileLuma in [40.0..46.0]`, `got ${tileCenterStats.meanLuma} (rgb=${tileCenterStats.meanRgb.join(',')})`);
      assertCheck(tileCenterStats.meanBMinusR >= 15.0 && tileCenterStats.meanBMinusR <= 23.0, `[${vp.tag}] tileB - tileR in [+15.0..+23.0]`, `got ${tileCenterStats.meanBMinusR}`);
      assertCheck(tileMinusGapLuma >= 12.5 && tileMinusGapLuma <= 16.5, `[${vp.tag}] tile minus seam gap luma in [+12.5..+16.5]`, `got ${tileMinusGapLuma}`);

      assertCheck(pSht2.roadMeta.medianTotalWidthM >= 0.40 && pSht2.roadMeta.medianTotalWidthM <= 0.45, `[${vp.tag}] median world width in [0.40..0.45m]`, `got ${pSht2.roadMeta.medianTotalWidthM}`);
      if (vp.tag === '1080p') {
        assertCheck(medianScreenHeightPx >= 4 && medianScreenHeightPx <= 6, `[1080p] medianScreenHeightPx in [4..6 px]`, `got ${medianScreenHeightPx}`);
      }
      assertCheck(openMarkStats.meanLuma >= 46.0 && openMarkStats.meanLuma <= 57.0 && openMarkStats.meanBMinusR >= 6.0, `[${vp.tag}] screenMarkingLuma in [46.0..57.0] & cold`, `got ${openMarkStats.meanLuma}, B-R=${openMarkStats.meanBMinusR}`);
      assertCheck(markingMinusTileLuma >= 11.0, `[${vp.tag}] markingInsideTileLuma >= screenTileLuma + 11.0`, `got +${markingMinusTileLuma} (${tileMarkStats.meanLuma} vs ${tileCenterStats.meanLuma})`);
      assertCheck(centralCorridorDashContrast >= 12.0, `[${vp.tag}] central vertical corridor dashed centerline clearly visible`, `dash=${centralDashOpenStats.meanLuma} vs road=${centralSideRoadStats.meanLuma} (+${centralCorridorDashContrast})`);

      assertCheck(westRoadBtr.count >= 4 && westRoadBtr.meanLuma >= 24.0 && westRoadBtr.meanLuma <= 32.0 && westMedBtr.meanLuma >= westRoadBtr.meanLuma + 14.0, `[${vp.tag}] continuous West avenue extension past left zebra on СКАН С-3`, `road=${westRoadBtr.meanLuma}, median=${westMedBtr.meanLuma}`);
      assertCheck(eastRoadReb.count >= 4 && eastRoadReb.meanLuma >= 24.0 && eastRoadReb.meanLuma <= 32.0 && eastMedReb.meanLuma >= eastRoadReb.meanLuma + 14.0, `[${vp.tag}] continuous East avenue extension past right zebra`, `road=${eastRoadReb.meanLuma}, median=${eastMedReb.meanLuma}`);

      assertCheck(avenueBlackHosePixels === 0 && midAvenueZebraPixels === 0, `[${vp.tag}] avenueBlackHosePixels === 0 & midAvenueZebraPixels === 0`, `blackHoses=${avenueBlackHosePixels}, midZebras=${midAvenueZebraPixels}`);
      if (trackStats.count > 0) {
        assertCheck(trackStats.minLuma >= roadOpenStats.meanLuma - 6.5 && roadMinusTrackLuma >= 2.5 && roadMinusTrackLuma <= 6.2, `[${vp.tag}] delicate turning track arcs 3.5..5.5 darker than road (min >= road - 6.5)`, `roadMinusTrack=${roadMinusTrackLuma}, minTrack=${trackStats.minLuma}`);
      }

      assertCheck(tnk1FenceNormY >= 0.72 && tnk1FenceNormY <= 0.83 && rebFenceNormY >= 0.72 && rebFenceNormY <= 0.83, `[${vp.tag}] 261a south fence clamp preserved`, `tnk1=${tnk1FenceNormY}, reb=${rebFenceNormY}`);
      assertCheck(litWallStats.meanLuma >= 33.0 && litWallStats.meanLuma <= 48.0 && allBldgStats.p95Luma <= 56.0, `[${vp.tag}] 262a dark slate buildings preserved`, `litWall=${litWallStats.meanLuma}, p95=${allBldgStats.p95Luma}`);
      assertCheck(tallLightGreyGravestonesCount === 0, `[${vp.tag}] zero vertical light-grey gravestones between first-line buildings`, `got ${tallLightGreyGravestonesCount}`);
      assertCheck(brightCubePixelsAtReb === 0, `[${vp.tag}] brightCubePixelsAtReb === 0`, `got ${brightCubePixelsAtReb}`);
      const minExpectedRightClusters = vp.tag === '720p' ? 4 : 5;
      assertCheck(combatWarmWindows === 0 && leftNorthWarm === 0 && rightCornerWarmClusters.length >= minExpectedRightClusters, `[${vp.tag}] warm amber windows strictly on right outskirts under minimap`, `combat=${combatWarmWindows}, leftNorth=${leftNorthWarm}, right=${rightCornerWarmClusters.length}`);
      assertCheck(p95FrameMs <= 17.0, `[${vp.tag}] p95FrameMs <= 17.0 ms`, `got ${p95FrameMs} ms`);
    }

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, 'cdnHitsCount === 0', `got ${cdnHits.length}`);
    assertCheck(consoleErrors.length === 0 && pageErrors.length === 0, 'zero console/page errors', `console=${consoleErrors.length}, page=${pageErrors.length}`);
  } finally {
    await browser.close();
  }

  report.allPassed = report.failures.length === 0;
  const repPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
  fs.writeFileSync(repPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    allPassed: report.allPassed,
    failuresCount: report.failures.length,
    failures: report.failures,
    screenshots: report.screenshots,
    reportPath: repPath,
    summary1080p: {
      roadRgb: report.viewports['1080p']?.roadOpenStats?.meanRgb,
      roadLuma: report.viewports['1080p']?.roadOpenStats?.meanLuma,
      roadBMinusR: report.viewports['1080p']?.roadOpenStats?.meanBMinusR,
      roadGMinusR: report.viewports['1080p']?.roadOpenStats?.meanGMinusR,
      poleRoadRgb: report.viewports['1080p']?.poleRoadStats?.meanRgb,
      warmOrOlivePixelsCount: report.viewports['1080p']?.warmOrOlivePixelsCount,
      yardRgb: report.viewports['1080p']?.yardStats?.meanRgb,
      yardLuma: report.viewports['1080p']?.yardStats?.meanLuma,
      curbLuma: report.viewports['1080p']?.curbStats?.meanLuma,
      tileRgb: report.viewports['1080p']?.tileCenterStats?.meanRgb,
      tileLuma: report.viewports['1080p']?.tileCenterStats?.meanLuma,
      tileBMinusR: report.viewports['1080p']?.tileCenterStats?.meanBMinusR,
      tileMinusGapLuma: report.viewports['1080p']?.tileMinusGapLuma,
      tileRimVsCenterDelta: report.viewports['1080p']?.tileRimVsCenterDelta,
      openMarkLuma: report.viewports['1080p']?.openMarkStats?.meanLuma,
      tileMarkLuma: report.viewports['1080p']?.tileMarkStats?.meanLuma,
      markingMinusTileLuma: report.viewports['1080p']?.markingMinusTileLuma,
      medianScreenHeightPx: report.viewports['1080p']?.medianScreenHeightPx,
      centralCorridorDashContrast: report.viewports['1080p']?.centralCorridorDashContrast,
      roadMinusTrackLuma: report.viewports['1080p']?.roadMinusTrackLuma,
      avenueBlackHosePixels: report.viewports['1080p']?.avenueBlackHosePixels,
      westExtBtr: report.viewports['1080p']?.westExtBtr,
      eastExtReb: report.viewports['1080p']?.eastExtReb,
      p95FrameMs: report.viewports['1080p']?.p95FrameMs
    }
  }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
})();

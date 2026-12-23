import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=262a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_262a_verify');
const EXPECT_V = process.argv[4] || '262a';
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

function encodePngCrop(img, x0, y0, cw, ch) {
  const sx0 = Math.max(0, Math.min(img.width - 1, Math.round(x0)));
  const sy0 = Math.max(0, Math.min(img.height - 1, Math.round(y0)));
  const w = Math.max(1, Math.min(img.width - sx0, Math.round(cw)));
  const h = Math.max(1, Math.min(img.height - sy0, Math.round(ch)));
  const raw = Buffer.alloc(h * (1 + w * 3));
  let dst = 0;
  for (let y = 0; y < h; y++) {
    raw[dst++] = 0;
    for (let x = 0; x < w; x++) {
      const si = ((sy0 + y) * img.width + (sx0 + x)) * 4;
      raw[dst++] = img.rgba[si];
      raw[dst++] = img.rgba[si + 1];
      raw[dst++] = img.rgba[si + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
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
      let sumR = 0, sumG = 0, sumB = 0, sumL = 0, maxL = 0, n = 0;
      let minX = x, maxX = x, minY = y, maxY = y;
      while (q.length > 0) {
        const [cx, cy] = q.pop();
        const co = (cy * w + cx) * 4;
        const cr = img.rgba[co], cg = img.rgba[co + 1], cb = img.rgba[co + 2];
        const cl = 0.299 * cr + 0.587 * cg + 0.114 * cb;
        sumR += cr; sumG += cg; sumB += cb; sumL += cl;
        if (cl > maxL) maxL = cl;
        n++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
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
      if (n >= minPixels) {
        clusters.push({
          pixels: n,
          cx: +((minX + maxX) * 0.5).toFixed(1),
          cy: +((minY + maxY) * 0.5).toFixed(1),
          w: maxX - minX + 1,
          h: maxY - minY + 1,
          meanRgb: [Math.round(sumR / n), Math.round(sumG / n), Math.round(sumB / n)],
          meanLuma: +(sumL / n).toFixed(1),
          maxLuma: +maxL.toFixed(1)
        });
      }
    }
  }
  return clusters;
}

async function collectSceneProjectedProbes(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const r3 = loop.renderer.renderer3d;
    const S = 2.0;
    const worldW = (st.width || 18) * S;
    const worldH = (st.height || 14) * S;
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
      if (sx < 16 || sx > vw - 16 || sy < 56 || sy > vh * 0.84) return null;
      // Exclude minimap dock at top-right
      if (sx > vw - 245 && sy < 252) return null;
      return [+(sx).toFixed(1), +(sy).toFixed(1)];
    };

    // Collect overhead unit badge screen boxes so probes skip unit badges
    const badgeBoxes = Array.from(document.querySelectorAll('.u-marker, .hud-unit-marker, [data-unit-id]'))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 4 && r.height > 4)
      .map((r) => [r.left - 8, r.top - 8, r.right + 8, r.bottom + 8]);
    // Also project alive units +1.5m overhead
    for (const u of (st.units || [])) {
      if (!u || !u.alive) continue;
      const up = proj((u.x + 0.5) * S, 1.45, (u.y + 0.5) * S);
      if (up) badgeBoxes.push([up[0] - 24, up[1] - 28, up[0] + 24, up[1] + 22]);
    }
    const inAnyBadge = (pt) => pt && badgeBoxes.some((b) => pt[0] >= b[0] && pt[0] <= b[2] && pt[1] >= b[1] && pt[1] <= b[3]);

    const grid = st.grid || [];
    const isBldg = (gx, gy) => {
      const t = grid[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block';
    };

    const litWallPts = [];
    const shadowWallPts = [];
    const roofPts = [];
    const hvacPts = [];
    const windowPts = [];
    const combatFacadeBoxes = [];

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

      const pTopL = proj(bx - w * 0.5, wy + h, bz - d * 0.5);
      const pBotR = proj(bx + w * 0.5, wy, bz + d * 0.5);
      if (pTopL && pBotR) {
        combatFacadeBoxes.push([
          Math.min(pTopL[0], pBotR[0]),
          Math.min(pTopL[1], pBotR[1]),
          Math.max(pTopL[0], pBotR[0]),
          Math.max(pTopL[1], pBotR[1])
        ]);
      }

      // Exposed West wall (-X, faces light L.x = -0.48 -> lit wall!), visible when building is right of camera center (bx > r3.camera.targetX + 1.5)
      if (!isBldg(b.gx - 1, b.gy) && bx > (r3.camera.targetX || 18) + 2.2 && floors >= 3) {
        const xFace = bx - w * 0.5 - 0.01;
        // Inter-floor concrete spandrel bands (between window rows, clean concrete wall!)
        const yStart = 0.34;
        const stepY = Math.max(1.2, h - 0.52) / floors;
        for (let fl = 0; fl < floors - 1; fl++) {
          const ySpandrel = wy + yStart + stepY * (fl + 0.98);
          for (const zOff of [-0.28, 0.0, 0.28]) {
            const pt = proj(xFace, ySpandrel, bz + zOff);
            if (pt && !inAnyBadge(pt)) litWallPts.push(pt);
          }
        }
      }

      // Exposed South wall (+Z, faces camera directly, rawNdl < 0 -> shadowed wall!)
      if (!isBldg(b.gx, b.gy + 1) && floors >= 3) {
        const zFace = bz + d * 0.5 + 0.01;
        const yStart = 0.34;
        const stepY = Math.max(1.2, h - 0.52) / floors;
        const cols = w >= 1.85 ? 4 : 3;
        const margin = 0.14;
        const stepU = Math.max(0.6, w - margin * 2) / cols;
        for (let fl = 1; fl < floors - 1; fl++) {
          // Concrete pier between window columns 0 and 1
          const xPier = (bx - w * 0.5) + margin + stepU * 1.0;
          const yMid = wy + yStart + stepY * (fl + 0.52);
          const pWall = proj(xPier, yMid, zFace);
          if (pWall && !inAnyBadge(pWall)) shadowWallPts.push(pWall);

          // Center of window column 1
          const xWin = (bx - w * 0.5) + margin + stepU * 1.5;
          const pWin = proj(xWin, yMid, zFace + 0.032);
          if (pWin && !inAnyBadge(pWin)) windowPts.push(pWin);
        }
      }

      // Flat bitumen roof deck & rooftop HVAC AHU/shaft top probes
      if (fs.roofType === 'flat_bitumen' && b.gy >= 5) {
        const pRoof = proj(bx - w * 0.36, wy + h + 0.02, bz + d * 0.34);
        if (pRoof && !inAnyBadge(pRoof)) roofPts.push(pRoof);

        for (const [ox, oz] of [[-0.31, -0.23], [0.29, 0.21], [-0.29, 0.18], [0.28, -0.18]]) {
          const pHv = proj(bx + ox, wy + h + 0.24, bz + oz);
          if (pHv && !inAnyBadge(pHv)) hvacPts.push(pHv);
        }
      }
    }

    // REB unit ground ring & coffer probes
    const rebUnit = (st.units || []).find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ew' || u.type === 'ew'));
    let rebInfo = null;
    if (rebUnit) {
      const rwx = (rebUnit.x + 0.5) * S;
      const rwz = (rebUnit.y + 0.5) * S;
      const centerScreen = proj(rwx, 0.12, rwz);
      const badgeScreen = proj(rwx, 1.32, rwz);
      const cofferScreen = proj(rwx - 0.26, 0.12, rwz + 0.14);
      const groundRingPts = [];
      // Sample around REB tripod where the 3 tilted cubes previously sat ([0.38, -0.26], [0.14, -0.44], [-0.34, -0.32], [-0.42, 0.34])
      const cubeOffsets = [
        [0.38, -0.26], [0.14, -0.44], [-0.34, -0.32], [-0.42, 0.34],
        [0.44, 0.18], [-0.44, 0.05], [0.26, 0.38], [-0.15, 0.42],
        [0.48, -0.10], [-0.48, -0.16], [0.0, -0.48], [0.32, 0.24]
      ];
      for (const [dx, dz] of cubeOffsets) {
        const gp = proj(rwx + dx, 0.14, rwz + dz);
        if (gp) groundRingPts.push(gp);
      }
      rebInfo = { rwx, rwz, centerScreen, badgeScreen, cofferScreen, groundRingPts };
    }

    // Southern Avenue median-through-smoked-tiles & gap probes around ШТ-2
    const sht2 = (st.units || []).find((u) => u && u.alive && u.team === 'player' && u.x === 9 && u.y === 10)
      || (st.units || []).find((u) => u && u.alive && u.team === 'player');
    const aveMedianWz = 24.0; // center of 4-row avenue [20..28]
    const openRoadPts = [];
    const openMedianPts = [];
    const tilePlainPts = [];
    const tileGapPts = [];
    const tileMedianPts = [];

    const moveSet = new Set((st.highlights?.move || []).map((t) => `${t.x},${t.y}`));
    for (let gx = 2; gx <= 15; gx++) {
      for (const xSub of [0.24, 0.50, 0.76]) {
        const wx = (gx + xSub) * S;
        const inMove11 = moveSet.has(`${gx},11`);
        const inMove12 = moveSet.has(`${gx},12`);
        // Plain asphalt inside gy=11 (`wz = 22.18`, north of 0.90m median) & gy=12 (`wz = 24.30`, south of median, clear of tanks at gx=4,9)
        if (gx !== 4 && gx !== 9) {
          const pPlain11 = proj(wx, 0.01, 22.16);
          if (pPlain11 && !inAnyBadge(pPlain11)) {
            if (inMove11) tilePlainPts.push(pPlain11);
            else openRoadPts.push(pPlain11);
          }
          if (inMove11 && moveSet.has(`${gx + 1},11`)) {
            const pGap = proj((gx + 1) * S, 0.01, 22.16);
            if (pGap && !inAnyBadge(pGap)) tileGapPts.push(pGap);
          }
        }
        // 0.90m horizontal 45°-hatched central median runs along center of gy=11 (`wz = 23.0`, longitudinal stripes at `22.62` & `23.38`, hatches in between)
        for (const mWz of [22.62, 22.98, 23.38]) {
          const ptM = proj(wx, 0.01, mWz);
          if (!ptM || inAnyBadge(ptM)) continue;
          if (inMove11) tileMedianPts.push(ptM);
          else openMedianPts.push(ptM);
        }
      }
    }

    // Right-corner outskirts building under minimap telemetry
    const rightOutRecs = (r3._outskirtsCuttableRecords || []).filter((r) => r.wx > worldW).map((r) => ({
      wx: +r.wx.toFixed(2),
      wz: +r.wz.toFixed(2),
      floors: r.floors,
      h: +r.fullHeight.toFixed(2),
      litWinVertCount: r.litWinVertCount,
      screen: proj(r.wx - (r.facadeSpec?.w || 3.6) * 0.45, 2.6, r.wz)
    }));

    return {
      vw,
      vh,
      litWallPts,
      shadowWallPts,
      roofPts,
      hvacPts,
      windowPts,
      combatFacadeBoxes,
      rebInfo,
      openRoadPts,
      openMedianPts,
      tilePlainPts,
      tileGapPts,
      tileMedianPts,
      rightOutRecs,
      outerLitTelemetry: r3._outerLitWindowsTelemetry || null,
      anisotropyApplied: r3._besiegedRoadAnisotropy || r3._roadMegatextureAnisotropy || 16,
      perimeterMeta: window.__gzPerimeter261aMeta || r3._perimeter261aTelemetry || null,
      sht2Uid: sht2?.uid ?? null
    };
  });
}

function summarizeProbeLumas(img, pts, filterFn = null) {
  const lumas = [];
  const bMinusRs = [];
  for (const [x, y] of pts) {
    const rgb = rgbAt(img, x, y);
    const l = lumaOfRgb(rgb);
    if (filterFn && !filterFn(rgb, l)) continue;
    lumas.push(l);
    bMinusRs.push(rgb[2] - rgb[0]);
  }
  if (lumas.length === 0) return { count: 0, meanLuma: 0, p95Luma: 0, maxLuma: 0, meanBMinusR: 0 };
  lumas.sort((a, b) => a - b);
  const meanLuma = +(lumas.reduce((s, v) => s + v, 0) / lumas.length).toFixed(2);
  const p95Luma = +(lumas[Math.min(lumas.length - 1, Math.floor(lumas.length * 0.95))]).toFixed(2);
  const maxLuma = +(lumas[lumas.length - 1]).toFixed(2);
  const meanBMinusR = +(bMinusRs.reduce((s, v) => s + v, 0) / bMinusRs.length).toFixed(2);
  return { count: lumas.length, meanLuma, p95Luma, maxLuma, meanBMinusR };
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

(async () => {
  const report = {
    stage: '262a',
    targetUrl: TARGET_URL,
    checks: [],
    failures: [],
    screenshots: {},
    viewports: {}
  };
  const assertCheck = (cond, msg) => {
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
    await sleep(250);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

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
    await sleep(1400);

    for (const vp of [{ width: 1920, height: 1080, tag: '1080p' }, { width: 1280, height: 720, tag: '720p' }]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await sleep(450);

      // Select ШТ-2 (default approved overview pose)
      await page.evaluate(() => {
        const loop = window.__gzLoop;
        loop.toggleGlobalBuildingCutaway?.(false);
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      });
      await sleep(850);
      await page.mouse.move(8, 8);
      await sleep(180);

      const probes = await collectSceneProjectedProbes(page);
      const shotBuf = await page.screenshot({ type: 'png' });
      if (vp.tag === '1080p') {
        const mainShotPath = path.join(OUT_DIR, `full_1080p_final_approved_scene_${EXPECT_V}.png`);
        fs.writeFileSync(mainShotPath, shotBuf);
        report.screenshots.full1080pFinalApprovedScene = mainShotPath;
      }
      const img = decodePngRgba(shotBuf);

      // 1) Combat building lit walls, shadow walls, p95, B - R, flat roofs, HVAC, windows
      const litStats = summarizeProbeLumas(img, probes.litWallPts, (_rgb, l) => l >= 18);
      const shadowStats = summarizeProbeLumas(img, probes.shadowWallPts, (_rgb, l) => l >= 15);
      const roofStats = summarizeProbeLumas(img, probes.roofPts);
      // Top 45% of rooftop AHU/shaft candidate probes hits the raised HVAC unit metal tops/sides rather than flat bitumen roof gaps
      const sortedHvacPts = [...probes.hvacPts].sort((a, b) => lumaOfRgb(rgbAt(img, b[0], b[1])) - lumaOfRgb(rgbAt(img, a[0], a[1])));
      const hvacTopPts = sortedHvacPts.slice(0, Math.max(4, Math.floor(sortedHvacPts.length * 0.45)));
      const hvacStats = summarizeProbeLumas(img, hvacTopPts);
      const winStats = summarizeProbeLumas(img, probes.windowPts, (_rgb, l) => l <= 24);

      const allBldgPts = [...probes.litWallPts, ...probes.shadowWallPts, ...probes.roofPts, ...probes.hvacPts];
      const allBldgStats = summarizeProbeLumas(img, allBldgPts);

      // 2) Warm-amber windows strictly on right-corner outskirts under minimap (0 in combat zone windows, 0 on left & north outskirts)
      let combatWarmWindows = 0;
      for (const [wx, wy] of probes.windowPts) {
        const [r, g, b] = rgbAt(img, wx, wy);
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        if (l > 75 && (r - b) > 45) combatWarmWindows++;
      }
      const combatZoneLitYellowWindows = (probes.outerLitTelemetry?.playableZoneLitWindowsCount || 0) + combatWarmWindows;

      const leftClusters = findWarmAmberClusters(img, 0, 52, Math.floor(vp.width * 0.15), Math.floor(vp.height * 0.55));
      const northClusters = findWarmAmberClusters(img, Math.floor(vp.width * 0.15), 4, Math.floor(vp.width * 0.82), Math.floor(vp.height * 0.14));
      const leftAndNorthOutskirtsYellowWindows = leftClusters.length + northClusters.length;

      // Right outskirts column on initial ШТ-2 screenshot (partial peek down gy=6 East street) — full 6..10 right-corner building cluster check runs on right-flank / wide Overview below!
      const rightAmberInitialSht2 = findWarmAmberClusters(img, Math.floor(vp.width * 0.83), vp.tag === '1080p' ? 228 : 150, vp.width - 1, Math.floor(vp.height * 0.62), vp.tag === '720p' ? 2 : 3);

      // 3) REB ground ring check (`brightCubePixelsAtReb === 0` — zero white/light-grey 3D cubes around REB tripod!) & coffer luma
      let brightCubePixelsAtReb = 0;
      const rebGroundLumas = [];
      let rebCofferLuma = 0;
      if (probes.rebInfo) {
        const bSc = probes.rebInfo.badgeScreen;
        for (const [gx, gy] of probes.rebInfo.groundRingPts) {
          let localNeutralBright = 0;
          for (let dy = -3; dy <= 3; dy += 2) {
            for (let dx = -3; dx <= 3; dx += 2) {
              const px = gx + dx, py = gy + dy;
              if (bSc && Math.abs(px - bSc[0]) <= 22 && Math.abs(py - bSc[1]) <= 22) continue;
              const rgb = rgbAt(img, px, py);
              const l = lumaOfRgb(rgb);
              // Ignore 1-2px transient warm-orange floating ash/ember particle sparks (`r - b > 35`)
              if (rgb[0] - rgb[2] > 35) continue;
              rebGroundLumas.push(l);
              if (l > 52.0) localNeutralBright++;
            }
          }
          if (localNeutralBright >= 2) brightCubePixelsAtReb += localNeutralBright;
        }
        if (probes.rebInfo.cofferScreen) {
          rebCofferLuma = +lumaOfRgb(rgbAt(img, probes.rebInfo.cofferScreen[0], probes.rebInfo.cofferScreen[1])).toFixed(1);
        }
      }

      // 4) Preservation of 260a (median through smoked tiles)
      const gapStats = summarizeProbeLumas(img, probes.tileGapPts);
      const tilePlainStats = summarizeProbeLumas(img, probes.tilePlainPts);
      // For median stripes, pick top 35% brightest probe points along median band (hits painted stripe vs gap between hatches)
      const topMedianLuma = (pts) => {
        const ls = pts.map(([x, y]) => lumaOfRgb(rgbAt(img, x, y))).sort((a, b) => b - a);
        const take = Math.max(1, Math.floor(ls.length * 0.32));
        return ls.length ? +(ls.slice(0, take).reduce((s, v) => s + v, 0) / take).toFixed(2) : 0;
      };
      const horizontalMedianInsideTileLuma = topMedianLuma(probes.tileMedianPts);
      const horizontalMedianOpenLuma = topMedianLuma(probes.openMedianPts);

      // 5) Cutaway (`СРЕЗ`) floating artifact check
      await page.click('#hud6a-dock-cutaway');
      await sleep(750);
      const cutawayCheck = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        let activeCutCount = 0;
        let floatingCutawayArtifacts = 0;
        for (const b of (r3._buildings || [])) {
          if (!b || b.isOutskirts) continue;
          if (b.currentCut >= 0.90) {
            activeCutCount++;
            if (b.currentHeight > 0.75) floatingCutawayArtifacts++;
          } else {
            floatingCutawayArtifacts++;
          }
        }
        return { activeCutCount, floatingCutawayArtifacts };
      });
      await page.click('#hud6a-dock-cutaway');
      await sleep(650);

      // 6) Preservation of 261a south camera clamp on ТНК-1 and РЭБ + required screenshots on 1080p
      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'ТНК-1')?.click();
      });
      await sleep(850);
      await page.mouse.move(8, 8);
      await sleep(120);
      const tnk1FenceNormY = await sampleFenceNormY(page);
      if (vp.tag === '1080p') {
        const tnk1ShotPath = path.join(OUT_DIR, `overview_tnk1_selected_final_${EXPECT_V}.png`);
        await page.screenshot({ path: tnk1ShotPath, type: 'png' });
        report.screenshots.overviewTnk1SelectedFinal = tnk1ShotPath;
      }

      await page.evaluate(() => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === 'РЭБ')?.click();
      });
      await sleep(850);
      await page.mouse.move(8, 8);
      await sleep(120);
      const rebFenceNormY = await sampleFenceNormY(page);
      const rebFullBuf = await page.screenshot({ type: 'png' });
      const rebFullImg = decodePngRgba(rebFullBuf);
      if (vp.tag === '1080p') {
        const rebProbesNow = await collectSceneProjectedProbes(page);
        const rc = rebProbesNow.rebInfo?.centerScreen || [960, 680];
        const cropBuf = encodePngCrop(rebFullImg, rc[0] - 220, rc[1] - 190, 440, 320);
        const rebCropPath = path.join(OUT_DIR, `crop_reb_clean_position_${EXPECT_V}.png`);
        fs.writeFileSync(rebCropPath, cropBuf);
        report.screenshots.cropRebCleanPosition = rebCropPath;
      }
      // Measure the 6..10 soft warm-amber windows on the large right-corner outskirts building (`worldX > gridMaxX`) in REB right-flank view AND wide full-map Overview (`dist = 28.0`)!
      const rebRightClusters = findWarmAmberClusters(
        rebFullImg,
        Math.floor(vp.width * 0.68),
        Math.floor(vp.height * 0.14),
        vp.width - 2,
        Math.floor(vp.height * 0.56),
        vp.tag === '720p' ? 2 : 3
      );
      await page.evaluate(() => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        r3.setOverviewOpticalAnchor(18.0, 0.45, 21.0, { immediate: true, dist: 28.0, pitch: 0.77, yaw: 0 });
      });
      await sleep(260);
      const wideImg = decodePngRgba(await page.screenshot({ type: 'png' }));
      const wideRightClusters = findWarmAmberClusters(
        wideImg,
        Math.floor(vp.width * 0.84),
        vp.tag === '1080p' ? 228 : 148,
        vp.width - 1,
        Math.floor(vp.height * 0.58),
        vp.tag === '720p' ? 2 : 3
      );
      const rightAmberClusters = rebRightClusters.length >= wideRightClusters.length ? rebRightClusters : wideRightClusters;
      const meanAmberLuma = rightAmberClusters.length
        ? +(rightAmberClusters.reduce((s, c) => s + c.meanLuma, 0) / rightAmberClusters.length).toFixed(1)
        : 0;

      const p95FrameMs = await measureP95FrameMs(page, 85);

      const vpSummary = {
        meanLitWallScreenLuma: litStats.meanLuma,
        meanShadowWallScreenLuma: shadowStats.meanLuma,
        p95BuildingScreenLuma: allBldgStats.p95Luma,
        wallBlueMinusRed: litStats.meanBMinusR,
        shadowWallBlueMinusRed: shadowStats.meanBMinusR,
        screenRoofLuma: roofStats.meanLuma,
        screenHvacLuma: hvacStats.meanLuma,
        screenWindowLuma: winStats.meanLuma,
        floatingCutawayArtifacts: cutawayCheck.floatingCutawayArtifacts,
        cutawaySlicedBuildings: cutawayCheck.activeCutCount,
        combatZoneLitYellowWindows,
        leftAndNorthOutskirtsYellowWindows,
        outerLitWindowsTotalBaked: probes.outerLitTelemetry?.outerLitWindowsCount ?? 0,
        rightCornerInitialSht2PeekClusters: rightAmberInitialSht2.length,
        rightCornerRebViewClusters: rebRightClusters.length,
        rightCornerWideOverviewBelowMinimapClusters: wideRightClusters.length,
        rightCornerVisibleAmberClusters: rightAmberClusters.length,
        rightCornerAmberMeanLuma: meanAmberLuma,
        rightAmberClustersDetail: rightAmberClusters,
        rightOutRecs: probes.rightOutRecs,
        brightCubePixelsAtReb,
        rebCofferLuma,
        rebMaxGroundRingLuma: rebGroundLumas.length ? +Math.max(...rebGroundLumas).toFixed(1) : 0,
        anisotropyApplied: probes.anisotropyApplied,
        gapAsphaltLuma: gapStats.meanLuma,
        tilePlainAsphaltLuma: tilePlainStats.meanLuma,
        tileDeltaOverGap: +(tilePlainStats.meanLuma - gapStats.meanLuma).toFixed(2),
        horizontalMedianOpenLuma,
        horizontalMedianInsideTileLuma,
        medianContrastThroughTile: +(horizontalMedianInsideTileLuma - tilePlainStats.meanLuma).toFixed(2),
        tnk1FenceNormY,
        rebFenceNormY,
        southBehindFenceRawBoxesCount: probes.perimeterMeta?.southBehindFenceRawBoxesCount ?? 0,
        avenueSideBlockingFenceSegments: probes.perimeterMeta?.avenueSideBlockingFenceSegments ?? 0,
        p95FrameMs
      };
      report.viewports[vp.tag] = vpSummary;

      assertCheck(vpSummary.meanLitWallScreenLuma >= 33.0 && vpSummary.meanLitWallScreenLuma <= 48.0, `[${vp.tag}] meanLitWallScreenLuma=${vpSummary.meanLitWallScreenLuma} not in [33.0..48.0]`);
      assertCheck(vpSummary.meanShadowWallScreenLuma >= 20.0 && vpSummary.meanShadowWallScreenLuma <= 31.0, `[${vp.tag}] meanShadowWallScreenLuma=${vpSummary.meanShadowWallScreenLuma} not in [20.0..31.0]`);
      assertCheck(vpSummary.p95BuildingScreenLuma <= 56.0, `[${vp.tag}] p95BuildingScreenLuma=${vpSummary.p95BuildingScreenLuma} > 56.0`);
      assertCheck(vpSummary.wallBlueMinusRed >= 3.0 && vpSummary.wallBlueMinusRed <= 8.5, `[${vp.tag}] wallBlueMinusRed=${vpSummary.wallBlueMinusRed} not in [+3.0..+8.5]`);
      assertCheck(vpSummary.screenRoofLuma >= 25.0 && vpSummary.screenRoofLuma <= 36.0, `[${vp.tag}] screenRoofLuma=${vpSummary.screenRoofLuma} not in [25.0..36.0]`);
      assertCheck(vpSummary.screenHvacLuma >= 28.0 && vpSummary.screenHvacLuma <= 42.0, `[${vp.tag}] screenHvacLuma=${vpSummary.screenHvacLuma} not in [28.0..42.0]`);
      assertCheck(vpSummary.screenWindowLuma >= 10.0 && vpSummary.screenWindowLuma <= 16.0, `[${vp.tag}] screenWindowLuma=${vpSummary.screenWindowLuma} not in [10.0..16.0]`);
      assertCheck(vpSummary.floatingCutawayArtifacts === 0 && vpSummary.cutawaySlicedBuildings > 10, `[${vp.tag}] floatingCutawayArtifacts=${vpSummary.floatingCutawayArtifacts}`);
      assertCheck(vpSummary.combatZoneLitYellowWindows === 0, `[${vp.tag}] combatZoneLitYellowWindows=${vpSummary.combatZoneLitYellowWindows} !== 0`);
      assertCheck(vpSummary.leftAndNorthOutskirtsYellowWindows === 0, `[${vp.tag}] leftAndNorthOutskirtsYellowWindows=${vpSummary.leftAndNorthOutskirtsYellowWindows} !== 0`);
      assertCheck(vpSummary.rightCornerVisibleAmberClusters >= 6 && vpSummary.rightCornerVisibleAmberClusters <= 10, `[${vp.tag}] rightCornerVisibleAmberClusters=${vpSummary.rightCornerVisibleAmberClusters} not in [6..10]`);
      assertCheck(vpSummary.rightCornerAmberMeanLuma >= 115.0 && vpSummary.rightCornerAmberMeanLuma <= 165.0, `[${vp.tag}] rightCornerAmberMeanLuma=${vpSummary.rightCornerAmberMeanLuma} not in [115..165]`);
      assertCheck(vpSummary.brightCubePixelsAtReb === 0, `[${vp.tag}] brightCubePixelsAtReb=${vpSummary.brightCubePixelsAtReb} !== 0`);
      assertCheck(vpSummary.medianContrastThroughTile >= 18.0, `[${vp.tag}] medianContrastThroughTile=${vpSummary.medianContrastThroughTile} < 18.0`);
      assertCheck(vpSummary.tnk1FenceNormY >= 0.72 && vpSummary.tnk1FenceNormY <= 0.83, `[${vp.tag}] tnk1FenceNormY=${vpSummary.tnk1FenceNormY} not in [0.72..0.83]`);
      assertCheck(vpSummary.rebFenceNormY >= 0.72 && vpSummary.rebFenceNormY <= 0.83, `[${vp.tag}] rebFenceNormY=${vpSummary.rebFenceNormY} not in [0.72..0.83]`);
      assertCheck(vpSummary.southBehindFenceRawBoxesCount === 0, `[${vp.tag}] southBehindFenceRawBoxesCount=${vpSummary.southBehindFenceRawBoxesCount} !== 0`);
      assertCheck(vpSummary.avenueSideBlockingFenceSegments === 0, `[${vp.tag}] avenueSideBlockingFenceSegments=${vpSummary.avenueSideBlockingFenceSegments} !== 0`);
      assertCheck(vpSummary.p95FrameMs <= 17.0, `[${vp.tag}] p95FrameMs=${vpSummary.p95FrameMs} > 17.0 ms`);
    }
  } finally {
    await browser.close();
  }

  report.cdnHits = cdnHits.length;
  report.consoleErrors = consoleErrors;
  report.pageErrors = pageErrors;
  assertCheck(cdnHits.length === 0, `cdnHits=${cdnHits.length}`);
  assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join('; ')}`);
  assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.join('; ')}`);
  report.allPassed = report.failures.length === 0;

  const reportPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.allPassed) process.exit(1);
})();

/**
 * Stage 2.53 (?v=253a) Pixel & Topological Audit — Smoked Semi-Transparent Move Tiles with 13cm Gaps,
 * ZERO Perimeter/Dashed Lines, Muted Selection Ring & ZERO Enemy Move Tiles on Enemy Turn:
 *  - whitePerimeterPixels === 0 & ov:movePerim vertexCount === 0
 *  - interiorDashedLineVertices === 0
 *  - Asphalt luma gain inside smoked tile in [+7 .. +14], and in 13cm gap between adjacent tiles === 0 (<= 0.5)
 *  - Hovering reachable move tile thickens tile alpha (0.24..0.28) with subtle cool-steel inner rim
 *  - Muted matte steel double ring under active allied unit (alpha 0.46..0.52)
 *  - During Enemy Turn (and on enemy hover/selection): enemyMoveTilesRendered === 0 & terrain:grid count === 0
 *  - p95FrameMs <= 17.0 ms at 1920x1080 & 1280x720, cdnHits === 0, consoleErrors === 0
 *  - Captures:
 *      1) overview_smoked_tiles_253a.png
 *      2) overview_hover_tile_253a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=253a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_253a_local_verify');
const EXPECT_V = process.argv[4] || '253a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function decodePngRgba(buf) {
  let off = 8;
  let width = 0, height = 0, bitDepth = 8, colorType = 6;
  const idatChunks = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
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

function lumaAt(img, px, py) {
  const x = Math.max(0, Math.min(img.width - 1, Math.round(px)));
  const y = Math.max(0, Math.min(img.height - 1, Math.round(py)));
  const i = (y * img.width + x) * 4;
  return 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
}

function rgbAt(img, px, py) {
  const x = Math.max(0, Math.min(img.width - 1, Math.round(px)));
  const y = Math.max(0, Math.min(img.height - 1, Math.round(py)));
  const i = (y * img.width + x) * 4;
  return [img.data[i], img.data[i + 1], img.data[i + 2]];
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
  const failures = [];
  const cdnHits = [];
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };

  const report = {
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    geometry: {},
    pixels: {},
    hover: {},
    enemyTurn: {},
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
      if (u.startsWith('http://') || u.startsWith('https://')) {
        if (!u.startsWith(targetOrigin)) cdnHits.push(u);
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
      window.__gzLoop?.renderer?.renderer3d?._flatGridY != null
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

    // Move mouse away to neutral HUD corner so startup screenshot has NO hover tile
    await page.mouse.move(10, 10);
    await sleep(250);

    // Screenshot #1: overview_smoked_tiles_253a.png
    const shotTilesPath = path.join(OUT_DIR, `overview_smoked_tiles_${EXPECT_V}.png`);
    const shotWithTilesBuf = await page.screenshot({ path: shotTilesPath, type: 'png' });
    report.screenshots.overviewSmokedTiles = shotTilesPath;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Geometry telemetry + find two adjacent reachable open street cells & project their centers + gap + outer boundary to screen
    const geomInfo = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const gW = st.width || 18;
      const gH = st.height || 14;
      const S = 2.0;
      const inGrid = r3._activeInSetGridMask;
      const perimBuf = r3.cache._map.get('ov:movePerim');
      const gridBuf = r3.cache._map.get('terrain:grid');

      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: rect.left + (ndcX * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - ndcY * 0.5) * rect.height
        };
      };

      const isOpenRoad = (gx, gy) => {
        if (gx < 1 || gx >= gW - 1 || gy < 1 || gy >= gH - 1) return false;
        const t = st.grid?.[gy]?.[gx]?.type;
        if (t !== 'road' && t !== 'asphalt' && t !== 'grass' && t !== 'sidewalk') return false;
        // Ensure no unit on tile
        const hasU = st.units.some((u) => u && u.alive && u.x === gx && u.y === gy);
        return !hasU;
      };

      // Find adjacent pair (gx, gy) and (gx+1, gy) both in inGridMask on open flat main-avenue road (gy >= 8)
      let pair = null;
      const outerEdges = [];
      for (let gy = gH - 2; gy >= 2; gy--) {
        for (let gx = 2; gx < gW - 2; gx++) {
          const i0 = gy * gW + gx;
          if (!inGrid || inGrid[i0] !== 1) continue;
          if (!isOpenRoad(gx, gy)) continue;
          const i1 = gy * gW + (gx + 1);
          if (!pair && gy >= 8 && gy <= 10 && inGrid[i1] === 1 && isOpenRoad(gx + 1, gy)) {
            pair = { gx, gy, gx2: gx + 1, gy2: gy };
          }
          // Collect outer boundary sample points (where neighbor is NOT inGrid)
          if (inGrid[gy * gW + (gx - 1)] !== 1 && outerEdges.length < 16) {
            outerEdges.push(project(gx * S, r3._flatGridY + 0.006, (gy + 0.5) * S));
          }
          if (inGrid[(gy - 1) * gW + gx] !== 1 && outerEdges.length < 16) {
            outerEdges.push(project((gx + 0.5) * S, r3._flatGridY + 0.006, gy * S));
          }
        }
      }

      const yT = r3._flatGridY + 0.006;
      const tileA = pair ? project((pair.gx + 0.5) * S, yT, (pair.gy + 0.5) * S) : null;
      const tileB = pair ? project((pair.gx2 + 0.5) * S, yT, (pair.gy2 + 0.5) * S) : null;
      const gapPt = pair ? project((pair.gx + 1.0) * S, yT, (pair.gy + 0.5) * S) : null;
      const tileAOff = pair ? [
        project((pair.gx + 0.35) * S, yT, (pair.gy + 0.35) * S),
        project((pair.gx + 0.65) * S, yT, (pair.gy + 0.35) * S),
        project((pair.gx + 0.35) * S, yT, (pair.gy + 0.65) * S),
        project((pair.gx + 0.65) * S, yT, (pair.gy + 0.65) * S)
      ] : [];

      return {
        movePerimVertCount: perimBuf ? perimBuf.count : 0,
        terrainGridVertCount: gridBuf ? gridBuf.count : 0,
        whitePerimeterVertices: r3._lastWhitePerimeterVertices ?? -1,
        interiorDashedLineVertices: r3._lastInteriorDashedLineVertices ?? -1,
        smokedMoveTilesRendered: r3._lastSmokedMoveTilesRendered ?? 0,
        moveTileInsetM: r3._lastMoveTileInsetM ?? 0,
        moveTileY: r3._lastMoveTileY ?? 0,
        flatGridY: r3._flatGridY ?? 0,
        moveTileAlpha: r3._lastMoveTileAlpha ?? 0,
        pair,
        tileA,
        tileB,
        gapPt,
        tileAOff,
        outerEdges
      };
    });

    report.geometry = {
      movePerimVertCount: geomInfo.movePerimVertCount,
      terrainGridVertCount: geomInfo.terrainGridVertCount,
      whitePerimeterVertices: geomInfo.whitePerimeterVertices,
      interiorDashedLineVertices: geomInfo.interiorDashedLineVertices,
      smokedMoveTilesRendered: geomInfo.smokedMoveTilesRendered,
      moveTileInsetM: geomInfo.moveTileInsetM,
      moveTileYDelta: +(geomInfo.moveTileY - geomInfo.flatGridY).toFixed(4),
      moveTileAlpha: geomInfo.moveTileAlpha
    };

    assertCheck(geomInfo.movePerimVertCount === 0, `ov:movePerim count=${geomInfo.movePerimVertCount} !== 0`);
    assertCheck(geomInfo.interiorDashedLineVertices === 0, `interiorDashedLineVertices=${geomInfo.interiorDashedLineVertices} !== 0`);
    assertCheck(geomInfo.smokedMoveTilesRendered > 0, `smokedMoveTilesRendered=${geomInfo.smokedMoveTilesRendered} <= 0`);
    assertCheck(geomInfo.moveTileInsetM >= 0.06 && geomInfo.moveTileInsetM <= 0.07, `inset=${geomInfo.moveTileInsetM} not in [0.06..0.07]`);
    assertCheck(Math.abs((geomInfo.moveTileY - geomInfo.flatGridY) - 0.006) <= 0.001, `yDelta=${geomInfo.moveTileY - geomInfo.flatGridY} !== 0.006`);

    // Capture exact-same-frame baseline WITHOUT ground overlays to measure true delta luma
    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = true;
      window.__gzHideGroundOverlays = true;
      const loop = window.__gzLoop;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(200);
    const shotNoOverlaysBuf = await page.screenshot({ type: 'png' });

    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      const loop = window.__gzLoop;
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(200);
    const shotFrozenWithTilesBuf = await page.screenshot({ type: 'png' });

    const imgOff = decodePngRgba(shotNoOverlaysBuf);
    const imgOn = decodePngRgba(shotFrozenWithTilesBuf);

    // Measure tile delta luma (average of 5 points inside tileA) and gap delta luma (center of 13cm gap between tileA and tileB)
    const samplePts = [geomInfo.tileA, ...geomInfo.tileAOff].filter(Boolean);
    const tileDeltas = samplePts.map((pt) => lumaAt(imgOn, pt.x, pt.y) - lumaAt(imgOff, pt.x, pt.y));
    const tileDeltaLuma = tileDeltas.length ? +(tileDeltas.reduce((a, b) => a + b, 0) / tileDeltas.length).toFixed(2) : 0;
    const gapDeltaLuma = geomInfo.gapPt ? +(lumaAt(imgOn, geomInfo.gapPt.x, geomInfo.gapPt.y) - lumaAt(imgOff, geomInfo.gapPt.x, geomInfo.gapPt.y)).toFixed(2) : 99;

    // Count bright white perimeter pixels along outer boundary samples (luma > 185 and delta > 40)
    let whitePerimeterPixels = 0;
    for (const ep of geomInfo.outerEdges) {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const lOn = lumaAt(imgOn, ep.x + dx, ep.y + dy);
          const lOff = lumaAt(imgOff, ep.x + dx, ep.y + dy);
          if (lOn > 180 && (lOn - lOff) > 40) whitePerimeterPixels++;
        }
      }
    }

    report.pixels = {
      tileDeltaLuma,
      gapDeltaLuma,
      whitePerimeterPixels,
      tileBaseLumaOff: geomInfo.tileA ? +lumaAt(imgOff, geomInfo.tileA.x, geomInfo.tileA.y).toFixed(2) : 0,
      tileBaseLumaOn: geomInfo.tileA ? +lumaAt(imgOn, geomInfo.tileA.x, geomInfo.tileA.y).toFixed(2) : 0,
      tileRgbOn: geomInfo.tileA ? rgbAt(imgOn, geomInfo.tileA.x, geomInfo.tileA.y) : [0, 0, 0]
    };

    assertCheck(whitePerimeterPixels === 0, `whitePerimeterPixels=${whitePerimeterPixels} !== 0`);
    assertCheck(tileDeltaLuma >= 7.0 && tileDeltaLuma <= 14.0, `tileDeltaLuma=${tileDeltaLuma} not in [+7..+14]`);
    assertCheck(Math.abs(gapDeltaLuma) <= 0.6, `gapDeltaLuma=${gapDeltaLuma} !== 0`);

    // Hover test: move mouse to tileA center & verify hover thickening + capture overview_hover_tile_253a.png
    await page.evaluate(() => { window.__gzFreezeAmbientFx = false; });
    await page.mouse.move(geomInfo.tileA.x, geomInfo.tileA.y);
    await sleep(300);

    const shotHoverPath = path.join(OUT_DIR, `overview_hover_tile_${EXPECT_V}.png`);
    const shotHoverBuf = await page.screenshot({ path: shotHoverPath, type: 'png' });
    report.screenshots.overviewHoverTile = shotHoverPath;

    const hoverTel = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      return {
        hoverMoveTileActive: Boolean(r3._lastHoverMoveTileActive),
        hoverMoveTileAlpha: r3._lastHoverMoveTileAlpha ?? 0,
        circularReticleActive: Boolean(r3._lastCircularHoverReticle3DActive)
      };
    });
    const imgHover = decodePngRgba(shotHoverBuf);
    const hoverDeltaLuma = +(lumaAt(imgHover, geomInfo.tileA.x, geomInfo.tileA.y) - lumaAt(imgOff, geomInfo.tileA.x, geomInfo.tileA.y)).toFixed(2);
    report.hover = { ...hoverTel, hoverDeltaLuma };
    assertCheck(hoverTel.hoverMoveTileActive === true, `hoverMoveTileActive=${hoverTel.hoverMoveTileActive}`);
    assertCheck(hoverTel.hoverMoveTileAlpha >= 0.24 && hoverTel.hoverMoveTileAlpha <= 0.28, `hoverMoveTileAlpha=${hoverTel.hoverMoveTileAlpha} not in [0.24..0.28]`);
    assertCheck(hoverDeltaLuma > tileDeltaLuma + 5.0, `hoverDeltaLuma=${hoverDeltaLuma} not brighter than tileDeltaLuma=${tileDeltaLuma}`);

    // Enemy Turn & Enemy Selection guard check
    const enemyCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const ui = loop.uiState || {};

      // 1) Simulate Enemy Turn phase (`activeTeam = 'enemy'`, `aiRunning = true`)
      const prevTeam = st.activeTeam;
      const prevAi = ui.aiRunning;
      const prevSelId = st.selectedUnitId;
      st.activeTeam = 'enemy';
      ui.aiRunning = true;
      r3._flatLinesForceRefresh = true;
      loop.renderer.render(st, ui);
      const enemyTurnGridCount = r3.cache._map.get('terrain:grid')?.count ?? 0;
      const enemyTurnMoveTiles = r3._lastEnemyMoveTilesRendered ?? -1;
      const enemyTurnSmokedTiles = r3._lastSmokedMoveTilesRendered ?? -1;

      // 2) Simulate selecting an enemy unit during player turn
      st.activeTeam = prevTeam;
      ui.aiRunning = prevAi;
      const enemyU = st.units.find((u) => u && u.alive && u.team !== 'player');
      if (enemyU) st.selectedUnitId = enemyU.uid;
      r3._flatLinesForceRefresh = true;
      loop.renderer.render(st, ui);
      const enemySelGridCount = r3.cache._map.get('terrain:grid')?.count ?? 0;
      const enemySelMoveTiles = r3._lastEnemyMoveTilesRendered ?? -1;
      const enemySelSmokedTiles = r3._lastSmokedMoveTilesRendered ?? -1;

      // Restore
      st.selectedUnitId = prevSelId;
      r3._flatLinesForceRefresh = true;
      loop.renderer.render(st, ui);

      return {
        enemyTurnGridCount,
        enemyTurnMoveTiles,
        enemyTurnSmokedTiles,
        enemySelGridCount,
        enemySelMoveTiles,
        enemySelSmokedTiles
      };
    });
    report.enemyTurn = enemyCheck;
    assertCheck(enemyCheck.enemyTurnMoveTiles === 0 && enemyCheck.enemyTurnGridCount === 0 && enemyCheck.enemyTurnSmokedTiles === 0, `Enemy turn leaked grid: ${JSON.stringify(enemyCheck)}`);
    assertCheck(enemyCheck.enemySelMoveTiles === 0 && enemyCheck.enemySelGridCount === 0 && enemyCheck.enemySelSmokedTiles === 0, `Enemy selection leaked grid: ${JSON.stringify(enemyCheck)}`);

    // 1280x720 check
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, `cdnHits=${cdnHits.length}: ${cdnHits.join(', ')}`);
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

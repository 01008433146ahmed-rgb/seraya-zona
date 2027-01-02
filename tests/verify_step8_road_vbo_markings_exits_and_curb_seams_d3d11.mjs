import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.resolve('tmp_step8_roads_verify');
fs.mkdirSync(outDir, { recursive: true });
for (const entry of fs.readdirSync(outDir)) {
  if (entry.endsWith('.png')) {
    fs.unlinkSync(path.join(outDir, entry));
  }
}

const SHOTS = [
  'step8_01_south_avenue_continuous_dashed_lanes_and_se_small_crosswalk_1080p.png',
  'step8_02_north_exit_and_northern_avenue_continuous_dashes_1080p.png',
  'step8_03_southwest_sidewalk_gap_small_crosswalk_and_clean_west_flank_1080p.png',
  'step8_04_southeast_reb_small_crosswalk_and_sht3_sealed_seam_1080p.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(18, 18);

  const saveShot = async (idx) => {
    const file = path.join(outDir, SHOTS[idx]);
    const png = await page.screenshot({ path: file });
    assert.deepEqual(
      [png.readUInt32BE(16), png.readUInt32BE(20)],
      [1920, 1080],
      `Shot ${SHOTS[idx]} must be 1920x1080`
    );
    return file;
  };

  const audit = await page.evaluate(async () => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const { getMoveCost, getStepCost } = await import('/src/core/map.js' + ver);
    const gl = R.gl;
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    window.setStep8Cam = async (x, z, d, pitch, yaw, y = 0.25) => {
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.targetX = c.goalX = x;
      c.targetZ = c.goalZ = z;
      c.targetY = c.goalY = y;
      c.distance = c.goalDistance = c.userCameraDistance = d;
      c.pitch = c.goalPitch = pitch;
      c.yaw = c.goalYaw = yaw;
      c.snapToGoal(1920, 1080);
      await frames(16);
    };

    // Select an infantry squad (avoiding fiber-optic UAV tether line on the avenue) & measure overview budget
    const sht1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    if (sht1) L.selectUnitById(sht1.uid, { forceCenter: false });
    S.highlights.move = [];
    S.highlights.attack = [];
    R._overlaySig = '';
    R._flatLinesForceRefresh = true;

    L.renderer.alignCamera3DToFront(S, true);
    await frames(25);
    const p95FrameMs = await frames(120);

    const px = new Uint8Array(W * H * 4);
    const readFb = () => {
      R.render(S, L.uiState, 0, performance.now() * 0.001);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    };
    readFb();
    let lumaSum = 0;
    let lumaCnt = 0;
    for (let i = 0; i < px.length; i += 16) {
      lumaSum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      lumaCnt++;
    }
    const overviewLuma = +(lumaSum / Math.max(1, lumaCnt)).toFixed(2);

    const readGpuVbo = (key) => {
      const entry = R.cache?._map?.get(key);
      if (!entry?.buf || !entry?.count) return null;
      const data = new Float32Array(entry.count * 11);
      gl.bindBuffer(gl.ARRAY_BUFFER, entry.buf);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, data);
      return data;
    };

    const cleanStreets = readGpuVbo('terrain:cleanStreets');
    const outStatic = readGpuVbo('terrain:outskirts76m');
    const outCutFull = readGpuVbo('terrain:outskirtsCuttableFull');
    const solidObs = readGpuVbo('terrain:solidObstacles');
    if (!cleanStreets || !outStatic || !outCutFull) {
      throw new Error('Missing required road/outskirts GPU VBOs');
    }

    // ── 1. Node 1 VBO Audit: 0 transverse curb barriers across perimeter road exits & 4.00 m north exit width ──
    let transverseRoadExitCurbBarriersCount = 0;
    const transverseExitViolations = [];
    let northExitExtMinX = Infinity;
    let northExitExtMaxX = -Infinity;

    for (let i = 0; i + 32 < cleanStreets.length; i += 33) {
      const cz = (cleanStreets[i + 2] + cleanStreets[i + 13] + cleanStreets[i + 24]) / 3;
      const cx = (cleanStreets[i] + cleanStreets[i + 11] + cleanStreets[i + 22]) / 3;
      const mat = cleanStreets[i + 10];
      if (cx >= 15.5 && cx <= 20.5 && cz >= -5.5 && cz <= -0.30 && Math.abs(mat - 0.08) < 0.02) {
        northExitExtMinX = Math.min(northExitExtMinX, cleanStreets[i], cleanStreets[i + 11], cleanStreets[i + 22]);
        northExitExtMaxX = Math.max(northExitExtMaxX, cleanStreets[i], cleanStreets[i + 11], cleanStreets[i + 22]);
      }
    }
    const exteriorNorthRoadWidthM = Number.isFinite(northExitExtMinX)
      ? +(northExitExtMaxX - northExitExtMinX).toFixed(3)
      : 0;

    for (const [vboName, arr] of [
      ['cleanStreets', cleanStreets],
      ['outskirts76m', outStatic],
      ['outskirtsCuttableFull', outCutFull],
      ['solidObstacles', solidObs || new Float32Array(0)]
    ]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const x0 = Math.min(arr[i], arr[i + 11], arr[i + 22]);
        const x1 = Math.max(arr[i], arr[i + 11], arr[i + 22]);
        const z0 = Math.min(arr[i + 2], arr[i + 13], arr[i + 24]);
        const z1 = Math.max(arr[i + 2], arr[i + 13], arr[i + 24]);
        const y0 = Math.min(arr[i + 1], arr[i + 12], arr[i + 23]);
        const y1 = Math.max(arr[i + 1], arr[i + 12], arr[i + 23]);
        const cx = (arr[i] + arr[i + 11] + arr[i + 22]) / 3;
        const cz = (arr[i + 2] + arr[i + 13] + arr[i + 24]) / 3;
        const nz = (arr[i + 5] + arr[i + 16] + arr[i + 27]) / 3;
        const nx = (arr[i + 3] + arr[i + 14] + arr[i + 25]) / 3;
        const mat = arr[i + 10];
        if (Math.abs(mat - (-22)) < 0.4 || Math.abs(mat - (-16)) < 0.4) continue;

        if (x1 > 16.27 && x0 < 19.73 && z1 > -2.50 && z0 < 2.50 && y1 < 1.20) {
          const isLowCurbOrStep = y1 > 0.024 && y0 < 0.35 && (Math.abs(mat - (-14)) < 0.4 || Math.abs(mat - (-25)) < 0.4 || Math.abs(nz) > 0.45);
          const isSoilPokingThrough = Math.abs(mat - (-18)) < 0.4 && y1 > 0.014;
          if (isLowCurbOrStep || isSoilPokingThrough) {
            transverseRoadExitCurbBarriersCount++;
            if (transverseExitViolations.length < 8) {
              transverseExitViolations.push({ exit: 'north', vboName, cx: +cx.toFixed(2), cz: +cz.toFixed(2), y0: +y0.toFixed(3), y1: +y1.toFixed(3), mat });
            }
          }
        }
        if (x1 > -2.00 && x0 < 1.00 && z1 > 5.65 && z0 < 9.95 && y1 > 0.026 && y0 < 0.35) {
          if (Math.abs(mat - (-14)) < 0.4 || Math.abs(nx) > 0.45) {
            transverseRoadExitCurbBarriersCount++;
            if (transverseExitViolations.length < 8) {
              transverseExitViolations.push({ exit: 'west_side', vboName, cx: +cx.toFixed(2), cz: +cz.toFixed(2), y1: +y1.toFixed(3), mat });
            }
          }
        }
        if (x1 > 35.20 && x0 < 38.60 && z1 > 0.75 && z0 < 7.45 && y1 > 0.026 && y0 < 0.35) {
          if (Math.abs(mat - (-14)) < 0.4 || Math.abs(nx) > 0.45) {
            transverseRoadExitCurbBarriersCount++;
            if (transverseExitViolations.length < 8) {
              transverseExitViolations.push({ exit: 'east_north', vboName, cx: +cx.toFixed(2), cz: +cz.toFixed(2), y1: +y1.toFixed(3), mat });
            }
          }
        }
        if (cz >= 26.20 && cz <= 29.80) {
          const seW = 38.88 + Math.max(0, cz - 28.02) * 0.42 + 0.35;
          const seE = seW + 6.74 - 0.70;
          if (cx > seW && cx < seE && y1 > 0.026 && y0 < 0.35 && Math.abs(mat - (-14)) < 0.4) {
            transverseRoadExitCurbBarriersCount++;
            if (transverseExitViolations.length < 8) {
              transverseExitViolations.push({ exit: 'se_branch', vboName, cx: +cx.toFixed(2), cz: +cz.toFixed(2), y1: +y1.toFixed(3), mat });
            }
          }
        }
      }
    }

    // ── 2. VBO Marking / Clutter / Manhole Audit ──
    let westExteriorDiagonalStripeArtifactTrisCount = 0;
    let southAvenueDiagonalHatchingTrisCount = 0;
    let floatingBusOrParkingBoxLineTrisCount = 0;
    let roadDirectionalArrowTrisCount = 0;
    let solidRoadLineArtifactTrisCount = 0;
    let addedManholeCoverCount = R._besiegedUrbanStats?.manholeCount ?? 0;
    const formerManholesXZ = [[2.04, 23.84], [18.04, 23.84], [32.94, 23.84], [6.50, 3.23], [22.50, 3.23]];

    for (const arr of [cleanStreets, outStatic, outCutFull]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const cx = (arr[i] + arr[i + 11] + arr[i + 22]) / 3;
        const cz = (arr[i + 2] + arr[i + 13] + arr[i + 24]) / 3;
        const cy = (arr[i + 1] + arr[i + 12] + arr[i + 23]) / 3;
        const ny = (arr[i + 4] + arr[i + 15] + arr[i + 26]) / 3;
        const r = arr[i + 6], g = arr[i + 7], b = arr[i + 8];
        const spec = arr[i + 9];
        const mat = arr[i + 10];
        if (ny < 0.85 || cy < 0.010 || cy > 0.032) continue;

        // Check for any overlaid circular manhole cover mesh triangles (`mat = -17`, `spec != 0.22` storm grate, near roadway)
        if (arr === cleanStreets && Math.abs(mat - (-17)) < 0.4 && Math.abs(spec - 0.22) > 0.02) {
          if (formerManholesXZ.some(([mx, mz]) => Math.hypot(cx - mx, cz - mz) < 0.42)) {
            addedManholeCoverCount++;
          }
        }

        const isBrightPaintTri =
          !(arr === cleanStreets && mat >= 0) &&
          Math.abs(mat - (-14)) > 0.4 &&
          Math.abs(mat - (-16)) > 0.4 &&
          Math.abs(mat - (-17)) > 0.4 &&
          Math.abs(mat - (-18)) > 0.4 &&
          (r + g + b) / 3 > 0.21;
        if (!isBrightPaintTri) continue;

        if (cx < -6.6 && cx > -14.8 && cz >= 17.0 && cz <= 22.0) {
          westExteriorDiagonalStripeArtifactTrisCount++;
        }
        if (cx >= 0.0 && cx <= 36.0 && cz >= 0.0 && cz <= 26.0) {
          const spanX = Math.max(arr[i], arr[i + 11], arr[i + 22]) - Math.min(arr[i], arr[i + 11], arr[i + 22]);
          const spanZ = Math.max(arr[i + 2], arr[i + 13], arr[i + 24]) - Math.min(arr[i + 2], arr[i + 13], arr[i + 24]);
          if (Math.max(spanX, spanZ) > 1.80) solidRoadLineArtifactTrisCount++;
          if (spanX > 0.24 && spanZ > 0.24) roadDirectionalArrowTrisCount++;
          if (cz >= 22.5 && cz <= 23.5) southAvenueDiagonalHatchingTrisCount++;
          if (cz >= 24.4 && cz <= 25.95) floatingBusOrParkingBoxLineTrisCount++;
        }
      }
    }

    // Also verify both southern sidewalk gaps (`[-2.10..-0.22]x[26.15..27.85]` & `[28.10..29.90]x[26.15..27.85]`)
    // are 100% open ROAD_Y asphalt with 0 concrete sidewalk slab triangles covering them!
    let sidewalkDeckIntrusionIntoSmallCrosswalkGaps = 0;
    for (const arr of [cleanStreets, outStatic]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const y1 = Math.max(arr[i + 1], arr[i + 12], arr[i + 23]);
        const mat = arr[i + 10];
        if (y1 <= 0.024 || y1 > 0.35 || Math.abs(mat - (-14)) > 0.4) continue;
        const x0 = Math.min(arr[i], arr[i + 11], arr[i + 22]);
        const x1 = Math.max(arr[i], arr[i + 11], arr[i + 22]);
        const z0 = Math.min(arr[i + 2], arr[i + 13], arr[i + 24]);
        const z1 = Math.max(arr[i + 2], arr[i + 13], arr[i + 24]);
        if (z1 > 26.16 && z0 < 27.84) {
          if ((x1 > -2.10 && x0 < -0.22) || (x1 > 28.10 && x0 < 29.90)) {
            sidewalkDeckIntrusionIntoSmallCrosswalkGaps++;
          }
        }
      }
    }

    // ── 3. Unobstructed D3D11 Framebuffer Road-Surface Pixel Audit ──
    const savedAlive = S.units.map((u) => u.alive);
    const savedSelectedId = S.selectedUnitId;
    const savedFog = S.fog?.player ? S.fog.player.map((row) => row.slice()) : null;
    const savedVboEntries = new Map();

    let exteriorRoadLuma = 0;
    let interiorRoadLuma = 0;
    let mainSouthRoadwayCrosswalkCount = 0;
    let northRoadwayCrosswalkCount = 0;
    let interiorVerticalAlleyCrosswalkCount = 0;
    let southSidewalkGapSmallCrosswalkCount = 0;
    const smallCrosswalkAudits = [];
    const southLane22Dashes = [];
    const southLane24Dashes = [];
    const northStreetDashes = [];
    const verticalAlleyAudits = {};
    let markingsUnderHedgehogsCount = 0;
    let westCombBrightPixelCols = 0;
    let southHatchingOffAxisPixels = 0;
    let southBayBoxBrightPixels = 0;
    let solidLinePixelViolations = 0;

    try {
      for (const u of S.units) u.alive = false;
      S.selectedUnitId = null;
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
      // Keep only the road/sidewalk ground VBOs (`terrain:cleanStreets` & `terrain:outskirts76m`) during the top-down
      // road-paint pixel scan so 5.5m overhead streetlamp heads/poles & 5F walls never occlude `(wx, 0.015, wz)`
      if (R.cache?._map) {
        for (const [k, v] of R.cache._map.entries()) {
          if (k !== 'terrain:cleanStreets' && k !== 'terrain:outskirts76m' && k !== 'terrain:solidGroundDepth' && v && typeof v.count === 'number') {
            savedVboEntries.set(k, v.count);
            v.count = 0;
          }
        }
      }
      if (S.fog?.player) {
        for (let gy = 0; gy < S.height; gy++) S.fog.player[gy].fill(2);
      }
      R._syncCleanStreetsFogColors(S, L.uiState, true);

      const sampleScreenLumaAt = (wx, wy, wz) => {
        const p = R.camera.projectToScreen(wx, wy, wz, W, H, {});
        if (!p?.visible) return null;
        const sx = Math.round(p.x);
        const sy = Math.round(H - p.y);
        if (sx < 8 || sx >= W - 8 || sy < 8 || sy >= H - 8) return null;
        const off = (sy * W + sx) * 4;
        return 0.299 * px[off] + 0.587 * px[off + 1] + 0.114 * px[off + 2];
      };

      const groupSpans = (vals, maxGap = 0.28, minLen = 0.36) => {
        if (!vals.length) return [];
        const spans = [];
        let s0 = vals[0], s1 = vals[0];
        for (let i = 1; i < vals.length; i++) {
          if (vals[i] - s1 <= maxGap) s1 = vals[i];
          else {
            if (s1 - s0 >= minLen) spans.push([+s0.toFixed(2), +s1.toFixed(2)]);
            s0 = s1 = vals[i];
          }
        }
        if (s1 - s0 >= minLen) spans.push([+s0.toFixed(2), +s1.toFixed(2)]);
        return spans;
      };

      // (3a) Exterior vs Interior Asphalt Luma across North Exit vs Interior Northern Street
      await window.setStep8Cam(18.0, 0.5, 18.5, 1.08, 0.0);
      readFb();
      const extSamples = [];
      const intSamples = [];
      for (let z = -6.5; z <= -0.8; z += 0.45) {
        for (const x of [16.7, 17.35, 18.65, 19.3]) {
          const y = z >= -3.2 ? 0.015 : (z <= -8.8 ? 0.125 : 0.015 + 0.11 * Math.pow((-3.2 - z) / 5.6, 2));
          const lum = sampleScreenLumaAt(x, y, z);
          if (lum != null) extSamples.push(lum);
        }
      }
      for (let z = 0.8; z <= 3.4; z += 0.45) {
        for (const x of [16.7, 17.35, 18.65, 19.3]) {
          const lum = sampleScreenLumaAt(x, 0.015, z);
          if (lum != null) intSamples.push(lum);
        }
      }
      exteriorRoadLuma = +(extSamples.reduce((a, b) => a + b, 0) / Math.max(1, extSamples.length)).toFixed(2);
      interiorRoadLuma = +(intSamples.reduce((a, b) => a + b, 0) / Math.max(1, intSamples.length)).toFixed(2);

      // (3b) West exterior NW road mouth (0 11-stripe comb) & West hedgehogs asphalt (wx < 3.35)
      await window.setStep8Cam(-4.5, 21.5, 19.0, 1.18, 0.0);
      readFb();
      const nwFrame = (z) => {
        if (z >= 18.5) return [-10.15, z, 1, 0];
        const nz = (z - 18.5) / 24.6;
        const nx = Math.sqrt(Math.max(0, 1 - nz * nz));
        return [-10.15 - 24.6 * (1 - nx), z, nx, nz];
      };
      const nwBaseArr = [];
      for (let bz = 15.4; bz <= 17.1; bz += 0.42) {
        const [cxN, czN, nxN, nzN] = nwFrame(bz);
        for (const u of [-2.0, -1.1, 1.1, 2.0]) {
          const l = sampleScreenLumaAt(cxN + nxN * u, 0.018, czN + nzN * u);
          if (l != null) nwBaseArr.push(l);
        }
      }
      const nwBaseLuma = nwBaseArr.reduce((a, b) => a + b, 0) / Math.max(1, nwBaseArr.length);
      for (let u = -2.45; u <= 2.45; u += 0.20) {
        if (Math.abs(u) < 0.24) continue;
        let runBrightW = 0;
        let maxRunW = 0;
        for (let z = 18.25; z <= 19.85; z += 0.14) {
          const [cxN, czN, nxN, nzN] = nwFrame(z);
          const l = sampleScreenLumaAt(cxN + nxN * u, 0.016, czN + nzN * u);
          if (l != null && l > nwBaseLuma + 14.0) {
            runBrightW++;
            if (runBrightW > maxRunW) maxRunW = runBrightW;
          } else {
            runBrightW = 0;
          }
        }
        if (maxRunW >= 3) westCombBrightPixelCols++;
      }
      westExteriorDiagonalStripeArtifactTrisCount += westCombBrightPixelCols;

      for (let x = -2.8; x <= 3.30; x += 0.16) {
        let runH = 0;
        for (let z = 20.55; z <= 25.55; z += 0.14) {
          if (Math.hypot(x - 3.72, z - 24.58) < 1.15) {
            runH = 0;
            continue;
          }
          const l = sampleScreenLumaAt(x, 0.015, z);
          if (l != null && l > interiorRoadLuma + 15.0) {
            runH++;
            if (runH >= 2) markingsUnderHedgehogsCount++;
          } else {
            runH = 0;
          }
        }
      }

      // (3c) Main South Avenue Scan (`wz in [20.00..26.00]`):
      //      - `mainSouthRoadwayCrosswalkCount === 0`
      //      - Two parallel dashed lines at `wz = 22.00` and `wz = 24.00` (`>= 18` total dashes, no solid lines > 1.75 m)
      //      - 0 hatched median at `wz = 23.00`, 0 floating bay box lines at `wz = 24.86`, 0 markings under east hedgehogs (`wx > 32.65`)
      const aveCrossCols = [];
      const lane22Hits = [];
      const lane24Hits = [];
      const outEntryFor3c = R.cache?._map?.get('terrain:outskirts76m');
      const savedOutCountFor3c = outEntryFor3c ? outEntryFor3c.count : 0;
      if (outEntryFor3c) outEntryFor3c.count = 0;
      try {
      for (const [camX, xStart, xEnd] of [[10.0, 0.4, 19.8], [28.0, 19.9, 36.2]]) {
        await window.setStep8Cam(camX, 23.0, 18.0, 1.24, 0.0);
        readFb();

        const baseAsphSamples = [];
        for (const bx of [camX - 4.0, camX - 1.5, camX + 1.5, camX + 4.0]) {
          const l1 = sampleScreenLumaAt(bx, 0.015, 21.15);
          const l2 = sampleScreenLumaAt(bx, 0.015, 23.00);
          if (l1 != null) baseAsphSamples.push(l1);
          if (l2 != null) baseAsphSamples.push(l2);
        }
        baseAsphSamples.sort((a, b) => a - b);
        const medianAsphLuma = baseAsphSamples[Math.floor(baseAsphSamples.length * 0.5)] || interiorRoadLuma;
        const minPaintAbsLuma = medianAsphLuma + 12.5;

        const isThermoplasticHorizLine = (qx, qz, dzOff = 0.28) => {
          const lc = sampleScreenLumaAt(qx, 0.015, qz);
          if (lc == null || lc < minPaintAbsLuma) return false;
          const ln = sampleScreenLumaAt(qx, 0.015, Math.max(20.12, qz - dzOff));
          const ls = sampleScreenLumaAt(qx, 0.015, Math.min(25.88, qz + dzOff));
          if (ln == null || ls == null) return false;
          return (lc - Math.max(ln, ls)) > 12.5;
        };

        for (let x = xStart; x <= xEnd; x += 0.08) {
          // Check for any zebra across wz in [20.40..25.60] (requires both true thermoplastic brightness & sharp Z-edge)
          let barsHit = 0;
          let runBright = 0;
          for (let z = 20.42; z <= 25.58; z += 0.06) {
            if (Math.abs(z - 22.00) < 0.16 || Math.abs(z - 24.00) < 0.16) {
              if (runBright >= 3) barsHit++;
              runBright = 0;
              continue;
            }
            const inCrater = (R._craters3DExact || []).some((c) => Math.hypot(x - c.cx, z - c.cz) < c.rad * 1.28);
            if (inCrater) {
              if (runBright >= 3) barsHit++;
              runBright = 0;
              continue;
            }
            const lc = sampleScreenLumaAt(x, 0.015, z);
            const ln = sampleScreenLumaAt(x, 0.015, Math.max(20.12, z - 0.36));
            const ls = sampleScreenLumaAt(x, 0.015, Math.min(25.88, z + 0.36));
            const isZebraBarPx = lc != null && lc >= minPaintAbsLuma && ln != null && ls != null && (lc - Math.min(ln, ls)) > 10.5;
            if (isZebraBarPx) {
              runBright++;
            } else {
              if (runBright >= 3) barsHit++;
              runBright = 0;
            }
          }
          if (runBright >= 3) barsHit++;
          if (barsHit >= 3) aveCrossCols.push(+x.toFixed(2));

          if (x >= 3.35 && x <= 32.65) {
            if (isThermoplasticHorizLine(x, 22.00, 0.28)) lane22Hits.push(+x.toFixed(2));
            if (isThermoplasticHorizLine(x, 24.00, 0.28)) lane24Hits.push(+x.toFixed(2));
          }

          // 0 old hatched median along wz = 22.78..23.22
          if (x >= 0.5 && x <= 35.8) {
            for (const hz of [22.78, 23.00, 23.21]) {
              const inCrater = (R._craters3DExact || []).some((c) => Math.hypot(x - c.cx, hz - c.cz) < c.rad * 1.28);
              if (inCrater) continue;
              if (isThermoplasticHorizLine(x, hz, 0.36)) southHatchingOffAxisPixels++;
            }
          }

          // 0 floating parking/bus bay front line at wz = 24.86
          if ((x >= 6.55 && x <= 11.15) || (x >= 14.70 && x <= 19.15) || (x >= 30.60 && x <= 32.88)) {
            const inCrater = (R._craters3DExact || []).some((c) => Math.hypot(x - c.cx, 24.86 - c.cz) < c.rad * 1.28);
            if (!inCrater && isThermoplasticHorizLine(x, 24.86, 0.28)) {
              southBayBoxBrightPixels++;
            }
          }

          // 0 markings under eastern hedgehogs (`wx > 32.68`)
          if (x > 32.68 && x <= 36.2) {
            let runE = 0;
            for (let z = 20.55; z <= 25.55; z += 0.14) {
              const inEastCrater = (R._craters3DExact || []).some((c) => Math.hypot(x - c.cx, z - c.cz) < c.rad * 1.32);
              if (inEastCrater) {
                runE = 0;
                continue;
              }
              if (isThermoplasticHorizLine(x, z, 0.34)) {
                runE++;
                if (runE >= 2) markingsUnderHedgehogsCount++;
              } else {
                runE = 0;
              }
            }
          }
        }
      }
      } finally {
        if (outEntryFor3c) outEntryFor3c.count = savedOutCountFor3c;
      }
      mainSouthRoadwayCrosswalkCount = groupSpans(aveCrossCols, 0.35, 0.55).length;
      southLane22Dashes.push(...groupSpans(lane22Hits, 0.24, 0.38));
      southLane24Dashes.push(...groupSpans(lane24Hits, 0.24, 0.38));
      for (const sp of [...southLane22Dashes, ...southLane24Dashes]) {
        if (sp[1] - sp[0] > 1.75) solidLinePixelViolations++;
      }
      southAvenueDiagonalHatchingTrisCount += southHatchingOffAxisPixels;
      floatingBusOrParkingBoxLineTrisCount += southBayBoxBrightPixels;

      // (3d) Northern Street (`wz in [0.00..8.00]`): 0 zebras + continuous axial dashed line along `wz = 4.00`
      const northCrossCols = [];
      const northHits = [];
      for (const [camX, xStart, xEnd] of [[9.5, 0.5, 18.0], [26.5, 18.1, 35.5]]) {
        await window.setStep8Cam(camX, 4.0, 17.5, 1.24, 0.0);
        readFb();
        const baseSamples = [];
        for (const bx of [camX - 3.0, camX, camX + 3.0]) {
          const l = sampleScreenLumaAt(bx, 0.015, 2.20);
          if (l != null) baseSamples.push(l);
        }
        const nBase = baseSamples.reduce((a, b) => a + b, 0) / Math.max(1, baseSamples.length);
        const nThresh = nBase + 11.0;

        for (let x = xStart; x <= xEnd; x += 0.08) {
          let barsN = 0;
          let runN = 0;
          for (let z = 0.45; z <= 7.55; z += 0.06) {
            if (Math.abs(z - 4.00) < 0.14 || Math.abs(x - 18.00) < 0.16) {
              if (runN >= 3) barsN++;
              runN = 0;
              continue;
            }
            const ln = sampleScreenLumaAt(x, 0.015, z);
            if (ln != null && ln > nThresh + 1.5) runN++;
            else {
              if (runN >= 3) barsN++;
              runN = 0;
            }
          }
          if (runN >= 3) barsN++;
          if (barsN >= 3) northCrossCols.push(+x.toFixed(2));

          const lc = sampleScreenLumaAt(x, 0.015, 4.00);
          if (lc != null && lc > nThresh) northHits.push(+x.toFixed(2));
        }
      }
      northRoadwayCrosswalkCount = groupSpans(northCrossCols, 0.35, 0.55).length;
      northStreetDashes.push(...groupSpans(northHits, 0.24, 0.38));
      for (const sp of northStreetDashes) {
        if (sp[1] - sp[0] > 1.75) solidLinePixelViolations++;
      }

      // (3e) All 4 Vertical Passages (`wx = 1.00, 13.00, 21.00, 29.00`, `wz in [8.00..20.00]`):
      //      - 0 transverse zebras in upper or lower mouths (`interiorVerticalAlleyCrosswalkCount === 0`)
      //      - `>= 4` axial dashes in EACH passage, including both northern `[8.4..10.2]` & southern `[17.8..19.6]` mouths!
      for (const ax of [1.00, 13.00, 21.00, 29.00]) {
        await window.setStep8Cam(ax, 14.0, 16.5, 1.32, 0.0);
        readFb();
        const baseArr = [];
        for (const bz of [9.2, 11.6, 16.4, 18.8]) {
          const l = sampleScreenLumaAt(ax - 0.52, 0.015, bz);
          if (l != null) baseArr.push(l);
        }
        const aBase = baseArr.reduce((a, b) => a + b, 0) / Math.max(1, baseArr.length);
        const aThresh = aBase + 10.5;

        const zHits = [];
        const zebraRows = [];
        for (let z = 8.20; z <= 19.80; z += 0.06) {
          const la = sampleScreenLumaAt(ax, 0.015, z);
          if (la != null && la > aThresh) zHits.push(+z.toFixed(2));

          // Check off-center vertical zebra bars (`ax +- 0.42`, `ax +- 0.68`) in mouths `[8.1..10.4]` & `[17.6..19.9]`
          if (z <= 10.4 || z >= 17.6) {
            let offHits = 0;
            for (const ox of [-0.62, -0.38, 0.38, 0.62]) {
              const lo = sampleScreenLumaAt(ax + ox, 0.015, z);
              if (lo != null && lo > aThresh + 2.0) offHits++;
            }
            if (offHits >= 2) zebraRows.push(+z.toFixed(2));
          }
        }
        const dashes = groupSpans(zHits, 0.22, 0.38);
        const alleyZebras = groupSpans(zebraRows, 0.25, 0.45);
        interiorVerticalAlleyCrosswalkCount += alleyZebras.length;
        for (const sp of dashes) {
          if (sp[1] - sp[0] > 1.75) solidLinePixelViolations++;
        }
        const hasNorthMouthDash = dashes.some(([z0, z1]) => z1 > 8.40 && z0 < 10.20);
        const hasSouthMouthDash = dashes.some(([z0, z1]) => z1 > 17.80 && z0 < 19.60);
        verticalAlleyAudits[ax] = {
          dashCount: dashes.length,
          dashes,
          hasNorthMouthDash,
          hasSouthMouthDash,
          alleyZebraCount: alleyZebras.length
        };
      }
      interiorVerticalAlleyCrosswalkCount += northRoadwayCrosswalkCount;

      // (3f) Two Small GOST Crosswalks inside Southern Sidewalk Asphalt Gaps (`wz in [26.00..28.00]`):
      //      1) SW gap (`wx in [-2.18 .. -0.14]`)
      //      2) SE gap (`wx in [28.00 .. 30.00]`)
      for (const gapSpec of [
        { id: 'sw', leftCurbX: -2.18, rightCurbX: -0.14 },
        { id: 'se', leftCurbX: 28.00, rightCurbX: 30.00 }
      ]) {
        const midX = (gapSpec.leftCurbX + gapSpec.rightCurbX) * 0.5;
        await window.setStep8Cam(midX, 27.0, 9.5, 1.32, 0.0);
        readFb();
        const asphSamples = [];
        for (const sx of [gapSpec.leftCurbX + 0.10, midX, gapSpec.rightCurbX - 0.10]) {
          const lTop = sampleScreenLumaAt(sx, 0.015, 26.09);
          const lBot = sampleScreenLumaAt(sx, 0.015, 27.91);
          if (lTop != null) asphSamples.push(lTop);
          if (lBot != null) asphSamples.push(lBot);
        }
        const gBase = asphSamples.reduce((a, b) => a + b, 0) / Math.max(1, asphSamples.length);
        const gThresh = gBase + 10.5;

        const barCols = [];
        for (let x = gapSpec.leftCurbX + 0.08; x <= gapSpec.rightCurbX - 0.08; x += 0.02) {
          let brightZ = 0;
          let totalZ = 0;
          for (let z = 26.32; z <= 27.68; z += 0.08) {
            const l = sampleScreenLumaAt(x, 0.015, z);
            if (l != null) {
              totalZ++;
              if (l > gThresh) brightZ++;
            }
          }
          if (totalZ > 0 && brightZ >= Math.floor(totalZ * 0.70)) {
            barCols.push(+x.toFixed(3));
          }
        }
        const bars = groupSpans(barCols, 0.05, 0.11);
        const minClearLeftM = bars.length ? +(bars[0][0] - gapSpec.leftCurbX).toFixed(3) : 0;
        const minClearRightM = bars.length ? +(gapSpec.rightCurbX - bars[bars.length - 1][1]).toFixed(3) : 0;
        const validSmallCrosswalk =
          bars.length >= 5 &&
          bars.length <= 6 &&
          minClearLeftM >= 0.14 &&
          minClearRightM >= 0.14;
        if (validSmallCrosswalk) southSidewalkGapSmallCrosswalkCount++;
        smallCrosswalkAudits.push({
          id: gapSpec.id,
          leftCurbX: gapSpec.leftCurbX,
          rightCurbX: gapSpec.rightCurbX,
          barCount: bars.length,
          bars,
          minClearLeftM,
          minClearRightM,
          validSmallCrosswalk
        });
      }
      solidRoadLineArtifactTrisCount += solidLinePixelViolations;
    } finally {
      for (const [k, origCount] of savedVboEntries.entries()) {
        const entry = R.cache._map.get(k);
        if (entry) entry.count = origCount;
      }
      S.units.forEach((u, idx) => { u.alive = savedAlive[idx]; });
      S.selectedUnitId = savedSelectedId;
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
      if (savedFog && S.fog?.player) {
        for (let gy = 0; gy < S.height; gy++) S.fog.player[gy] = savedFog[gy];
      }
      R._syncCleanStreetsFogColors(S, L.uiState, true);
    }

    // ── 4. Node 3 Audit: Cast-Iron Storm Grates Distance to 2.00 m Curbs, Doorway & Crosswalk Clearances ──
    const infantry = S.units.find((u) => u.typeId === 'inf') || { typeId: 'inf', maxAp: 4 };
    const empty = new Int32Array(S.width * S.height);
    const room = (x, y) => R.getBuildingCutRec(x, y);
    const doors = [];
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) {
        if (!room(x, y) || !Number.isFinite(getMoveCost(S, infantry, x, y, empty))) continue;
        for (const [dx, dz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
          if (room(x + dx, y + dz) || !Number.isFinite(getStepCost(S, infantry, x, y, x + dx, y + dz, empty))) continue;
          doors.push({ x, y, dx, dz, cx: 2 * x + 1 + dx, cz: 2 * y + 1 + dz });
        }
      }
    }

    const grateTris = [];
    for (let i = 0; i + 32 < cleanStreets.length; i += 33) {
      if (cleanStreets[i + 10] !== -17) continue;
      const ny = (cleanStreets[i + 4] + cleanStreets[i + 15] + cleanStreets[i + 26]) / 3;
      if (ny < 0.95) continue;
      const y0 = cleanStreets[i + 1], y1 = cleanStreets[i + 12], y2 = cleanStreets[i + 23];
      if (Math.abs(y0 - y1) > 1e-4 || Math.abs(y0 - y2) > 1e-4) continue;
      if (y0 < 0.0149 || y0 > 0.021) continue;
      const spec = cleanStreets[i + 9];
      if (Math.abs(spec - 0.22) > 0.01) continue;
      const cx = (cleanStreets[i] + cleanStreets[i + 11] + cleanStreets[i + 22]) / 3;
      const cz = (cleanStreets[i + 2] + cleanStreets[i + 13] + cleanStreets[i + 24]) / 3;
      grateTris.push({
        cx, cz,
        minX: Math.min(cleanStreets[i], cleanStreets[i + 11], cleanStreets[i + 22]),
        maxX: Math.max(cleanStreets[i], cleanStreets[i + 11], cleanStreets[i + 22]),
        minZ: Math.min(cleanStreets[i + 2], cleanStreets[i + 13], cleanStreets[i + 24]),
        maxZ: Math.max(cleanStreets[i + 2], cleanStreets[i + 13], cleanStreets[i + 24])
      });
    }

    const stormGrates = [];
    for (const gt of grateTris) {
      let cl = stormGrates.find((g) => Math.hypot(gt.cx - g.cx, gt.cz - g.cz) < 0.45);
      if (!cl) {
        cl = { minX: gt.minX, maxX: gt.maxX, minZ: gt.minZ, maxZ: gt.maxZ, cx: gt.cx, cz: gt.cz, n: 1 };
        stormGrates.push(cl);
      } else {
        cl.minX = Math.min(cl.minX, gt.minX);
        cl.maxX = Math.max(cl.maxX, gt.maxX);
        cl.minZ = Math.min(cl.minZ, gt.minZ);
        cl.maxZ = Math.max(cl.maxZ, gt.maxZ);
        cl.cx = (cl.minX + cl.maxX) * 0.5;
        cl.cz = (cl.minZ + cl.maxZ) * 0.5;
        cl.n++;
      }
    }

    const gridCurbZs = [0.00, 8.00, 20.00, 26.00];
    const allCrosswalkBoxes = [
      { x0: -2.18, x1: -0.14, z0: 26.00, z1: 28.02 },
      { x0: 28.00, x1: 30.00, z0: 26.00, z1: 28.02 }
    ];
    let maxStormGrateDistanceToCurbM = 0;
    let maxStormGrateEdgeGapToCurbM = 0;
    let minStormGrateEdgeGapToCurbM = Infinity;
    let stormGratesInFrontOfDoorwaysCount = 0;
    let stormGratesOverlappingCrosswalksCount = 0;
    let minStormGrateDoorDeltaXM = Infinity;

    for (const g of stormGrates) {
      let nearestCurbZ = gridCurbZs[0];
      for (const cz of gridCurbZs) {
        if (Math.abs(g.cz - cz) < Math.abs(g.cz - nearestCurbZ)) nearestCurbZ = cz;
      }
      const centerDist = Math.abs(g.cz - nearestCurbZ);
      const edgeGap = g.cz >= nearestCurbZ ? (g.minZ - nearestCurbZ) : (nearestCurbZ - g.maxZ);
      g.curbZ = nearestCurbZ;
      g.centerDistToCurbM = +centerDist.toFixed(3);
      g.edgeGapToCurbM = +edgeGap.toFixed(3);
      if (centerDist > maxStormGrateDistanceToCurbM) maxStormGrateDistanceToCurbM = centerDist;
      if (edgeGap > maxStormGrateEdgeGapToCurbM) maxStormGrateEdgeGapToCurbM = edgeGap;
      if (edgeGap < minStormGrateEdgeGapToCurbM) minStormGrateEdgeGapToCurbM = edgeGap;

      for (const d of doors) {
        if (Math.abs(g.cz - d.cz) >= 3.0) continue;
        const dx = Math.abs(g.cx - d.cx);
        if (dx < minStormGrateDoorDeltaXM) minStormGrateDoorDeltaXM = dx;
        if (dx < 1.25) {
          stormGratesInFrontOfDoorwaysCount++;
        }
      }
      for (const cw of allCrosswalkBoxes) {
        if (g.maxX > cw.x0 - 0.05 && g.minX < cw.x1 + 0.05 && g.maxZ > cw.z0 && g.minZ < cw.z1) {
          stormGratesOverlappingCrosswalksCount++;
        }
      }
    }

    // ── 5. Node 4 Audit: SHT-3 East Sector Sidewalk, Curb & PO-2 Fence Seam ──
    let sht3EastSidewalkGapOrZFightCount = 0;
    const sht3SeamViolations = [];

    for (const [vboName, arr] of [['outskirts76m', outStatic], ['outskirtsCuttableFull', outCutFull]]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const x0 = Math.min(arr[i], arr[i + 11], arr[i + 22]);
        const x1 = Math.max(arr[i], arr[i + 11], arr[i + 22]);
        const z0 = Math.min(arr[i + 2], arr[i + 13], arr[i + 24]);
        const z1 = Math.max(arr[i + 2], arr[i + 13], arr[i + 24]);
        const y1 = Math.max(arr[i + 1], arr[i + 12], arr[i + 23]);
        const mat = arr[i + 10];
        if (x1 > 35.98 && x0 < 37.45 && z1 > 20.06 && z0 < 20.85 && y1 > 0.065 && y1 < 0.20 && Math.abs(mat - (-14)) < 0.4) {
          sht3EastSidewalkGapOrZFightCount++;
          if (sht3SeamViolations.length < 10) {
            sht3SeamViolations.push({ kind: 'protruding_2065_sidewalk', vboName, x0: +x0.toFixed(2), x1: +x1.toFixed(2), z0: +z0.toFixed(2), z1: +z1.toFixed(2), y1: +y1.toFixed(3) });
          }
        }
        if (x1 > 35.98 && x0 < 36.35 && z1 > 14.02 && z0 < 15.98 && y1 > 0.04 && Math.abs(mat - (-18)) < 0.4) {
          sht3EastSidewalkGapOrZFightCount++;
          if (sht3SeamViolations.length < 10) {
            sht3SeamViolations.push({ kind: 'floating_alley_grass_ledge', vboName, x0: +x0.toFixed(2), x1: +x1.toFixed(2), z0: +z0.toFixed(2), y1: +y1.toFixed(3) });
          }
        }
      }
    }

    const pointInTri = (px0, pz0, ax, az, bx, bz, cx, cz) => {
      const d1 = (px0 - bx) * (az - bz) - (ax - bx) * (pz0 - bz);
      const d2 = (px0 - cx) * (bz - cz) - (bx - cx) * (pz0 - cz);
      const d3 = (px0 - ax) * (cz - az) - (cx - ax) * (pz0 - az);
      return !((d1 < -1e-5 || d2 < -1e-5 || d3 < -1e-5) && (d1 > 1e-5 || d2 > 1e-5 || d3 > 1e-5));
    };

    const seamProbes = [
      [36.15, 19.60], [36.85, 19.60], [37.55, 19.60],
      [35.50, 20.30], [36.20, 20.30], [37.10, 20.30],
      [35.80, 15.00], [36.15, 15.00], [36.32, 15.00],
      [35.50, 27.00], [37.20, 27.00], [38.20, 27.00],
      [35.50, 28.20], [37.10, 28.20], [38.10, 28.20]
    ];

    for (const [qx, qz] of seamProbes) {
      const hits = [];
      for (const [vboName, arr] of [['cleanStreets', cleanStreets], ['outskirts76m', outStatic]]) {
        for (let i = 0; i + 32 < arr.length; i += 33) {
          const ny = (arr[i + 4] + arr[i + 15] + arr[i + 26]) / 3;
          if (ny < 0.85) continue;
          const maxY = Math.max(arr[i + 1], arr[i + 12], arr[i + 23]);
          if (maxY < -0.02 || maxY > 0.25) continue;
          if (!pointInTri(qx, qz, arr[i], arr[i + 2], arr[i + 11], arr[i + 13], arr[i + 22], arr[i + 24])) continue;
          const cy = (arr[i + 1] + arr[i + 12] + arr[i + 23]) / 3;
          hits.push({ vboName, y: +cy.toFixed(4), mat: arr[i + 10] });
        }
      }
      if (hits.length === 0) {
        sht3EastSidewalkGapOrZFightCount++;
        sht3SeamViolations.push({ kind: 'missing_ground_at_seam', qx, qz });
      } else {
        hits.sort((a, b) => b.y - a.y);
        if (hits.length >= 2 && Math.abs(hits[0].y - hits[1].y) < 0.0012 && hits[0].vboName !== hits[1].vboName) {
          sht3EastSidewalkGapOrZFightCount++;
          sht3SeamViolations.push({ kind: 'coplanar_zfight', qx, qz, top2: [hits[0], hits[1]] });
        }
      }
    }

    return {
      gpu,
      p95FrameMs,
      overviewLuma,
      transverseRoadExitCurbBarriersCount,
      transverseExitViolations,
      exteriorNorthRoadWidthM,
      exteriorRoadLuma,
      interiorRoadLuma,
      roadLumaDiff: +Math.abs(exteriorRoadLuma - interiorRoadLuma).toFixed(2),
      westExteriorDiagonalStripeArtifactTrisCount,
      mainSouthRoadwayCrosswalkCount,
      northRoadwayCrosswalkCount,
      interiorVerticalAlleyCrosswalkCount,
      southSidewalkGapSmallCrosswalkCount,
      sidewalkDeckIntrusionIntoSmallCrosswalkGaps,
      smallCrosswalkAudits,
      southLane22DashCount: southLane22Dashes.length,
      southLane24DashCount: southLane24Dashes.length,
      southAvenueParallelLaneDashCount: southLane22Dashes.length + southLane24Dashes.length,
      southLane22Dashes,
      southLane24Dashes,
      northStreetDashCount: northStreetDashes.length,
      northStreetDashes,
      verticalAlleyAudits,
      roadDirectionalArrowTrisCount,
      solidRoadLineArtifactTrisCount,
      addedManholeCoverCount,
      southAvenueDiagonalHatchingTrisCount,
      floatingBusOrParkingBoxLineTrisCount,
      markingsUnderHedgehogsCount,
      stormGratesCount: stormGrates.length,
      maxStormGrateDistanceToCurbM: +maxStormGrateDistanceToCurbM.toFixed(3),
      minStormGrateEdgeGapToCurbM: +minStormGrateEdgeGapToCurbM.toFixed(3),
      maxStormGrateEdgeGapToCurbM: +maxStormGrateEdgeGapToCurbM.toFixed(3),
      minStormGrateDoorDeltaXM: +minStormGrateDoorDeltaXM.toFixed(3),
      stormGratesInFrontOfDoorwaysCount,
      stormGratesOverlappingCrosswalksCount,
      stormGrates: stormGrates.map((g) => ({
        cx: +g.cx.toFixed(2),
        cz: +g.cz.toFixed(3),
        curbZ: g.curbZ,
        centerDistToCurbM: g.centerDistToCurbM,
        edgeGapToCurbM: g.edgeGapToCurbM
      })),
      sht3EastSidewalkGapOrZFightCount,
      sht3SeamViolations
    };
  });

  // ── Capture 4 Native 1920x1080 Control Screenshots ──
  // Shot 1: Combat overview of South Avenue (2 parallel dashed lane lines wz = 22 & 24, 0 big crosswalk under SHT-1, continuous alley dashes, SW & SE small crosswalks)
  await page.evaluate(async () => {
    L.renderer.alignCamera3DToFront(S, true);
    await window.setStep8Cam(18.0, 21.8, 26.8, 0.72, 0.0);
  });
  await saveShot(0);

  // Shot 2: Northern exit in PO-2 gate & Northern Street with continuous axial dashes and clean alley mouths without old zebras
  await page.evaluate(() => window.setStep8Cam(18.0, 3.2, 22.5, 0.72, 0.04));
  await saveShot(1);

  // Shot 3: SW southern sidewalk asphalt gap small 5-bar GOST crosswalk, western anti-tank hedgehogs, blue bus shelter & clean west flank
  await page.evaluate(() => window.setStep8Cam(0.4, 24.4, 15.8, 0.76, -0.12));
  await saveShot(2);

  // Shot 4: SE southern sidewalk asphalt gap small 5-bar GOST crosswalk next to REB, flush storm grates & sealed SHT-3 sidewalk/PO-2 seam
  await page.evaluate(() => window.setStep8Cam(31.2, 24.2, 15.2, 0.78, -0.14));
  await saveShot(3);

  const report = {
    ...audit,
    shots: SHOTS,
    consoleErrors: errors
  };
  fs.writeFileSync(path.join(outDir, 'step8_roads_report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  assert.match(report.gpu, /Direct3D11|D3D11/i, `Expected ANGLE D3D11 GPU, got: ${report.gpu}`);
  assert.equal(report.transverseRoadExitCurbBarriersCount, 0, `Transverse exit barriers: ${JSON.stringify(report.transverseExitViolations)}`);
  assert.ok(Math.abs(report.exteriorNorthRoadWidthM - 4.0) <= 0.06, `Expected 4.00m north exit road width, got ${report.exteriorNorthRoadWidthM}`);
  assert.ok(report.roadLumaDiff <= 5.0, `Expected |exteriorRoadLuma - interiorRoadLuma| <= 5.0, got ${report.roadLumaDiff} (${report.exteriorRoadLuma} vs ${report.interiorRoadLuma})`);
  assert.ok(report.overviewLuma < 92, `Expected overviewLuma < 92, got ${report.overviewLuma}`);
  assert.equal(report.westExteriorDiagonalStripeArtifactTrisCount, 0);

  // Step 8b Node 1 & Node 3 crosswalk & anti-clutter contracts
  assert.equal(report.mainSouthRoadwayCrosswalkCount, 0, 'Big crosswalk on main South Avenue must be 0');
  assert.equal(report.northRoadwayCrosswalkCount, 0, 'North Street interior zebras must be 0');
  assert.equal(report.interiorVerticalAlleyCrosswalkCount, 0, 'Interior vertical alley zebras must be 0');
  assert.equal(report.sidewalkDeckIntrusionIntoSmallCrosswalkGaps, 0);
  assert.equal(
    report.southSidewalkGapSmallCrosswalkCount,
    2,
    `Expected 2 small GOST crosswalks in SW & SE sidewalk gaps, got ${JSON.stringify(report.smallCrosswalkAudits)}`
  );
  assert.equal(report.roadDirectionalArrowTrisCount, 0);
  assert.equal(report.solidRoadLineArtifactTrisCount, 0);
  assert.equal(report.addedManholeCoverCount, 0);
  assert.equal(report.southAvenueDiagonalHatchingTrisCount, 0);
  assert.equal(report.floatingBusOrParkingBoxLineTrisCount, 0);
  assert.equal(report.markingsUnderHedgehogsCount, 0);

  // Step 8b Node 2 continuous rhythmic dashed lane & alley contracts
  assert.ok(
    report.southLane22DashCount >= 9 && report.southLane24DashCount >= 9 && report.southAvenueParallelLaneDashCount >= 18,
    `Expected >= 18 dashes across South Avenue wz=22 & wz=24, got ${report.southLane22DashCount} + ${report.southLane24DashCount} = ${report.southAvenueParallelLaneDashCount}`
  );
  assert.ok(report.northStreetDashCount >= 12, `Expected >= 12 dashes on North Street wz=4.00, got ${report.northStreetDashCount}`);
  for (const ax of [1, 13, 21, 29]) {
    const va = report.verticalAlleyAudits[ax];
    assert.ok(va && va.dashCount >= 4, `Expected >= 4 dashes in vertical passage wx=${ax}, got ${JSON.stringify(va)}`);
    assert.equal(va.hasNorthMouthDash, true, `Expected dash in northern mouth [8.4..10.2] of wx=${ax}`);
    assert.equal(va.hasSouthMouthDash, true, `Expected dash in southern mouth [17.8..19.6] of wx=${ax}`);
  }

  // Step 8 Node 3 & Node 4 storm grates and SHT-3 seam contracts
  assert.equal(report.stormGratesCount, 10, `Expected 10 storm grates, got ${report.stormGratesCount}`);
  assert.ok(report.maxStormGrateDistanceToCurbM <= 0.28, `Expected maxStormGrateDistanceToCurbM <= 0.28, got ${report.maxStormGrateDistanceToCurbM}`);
  assert.ok(
    report.minStormGrateEdgeGapToCurbM >= 0.04 && report.maxStormGrateEdgeGapToCurbM <= 0.20,
    `Expected storm grate edge gap in [0.04..0.20]m, got [${report.minStormGrateEdgeGapToCurbM}..${report.maxStormGrateEdgeGapToCurbM}]`
  );
  assert.equal(report.stormGratesInFrontOfDoorwaysCount, 0);
  assert.equal(report.stormGratesOverlappingCrosswalksCount, 0);
  assert.equal(report.sht3EastSidewalkGapOrZFightCount, 0, `SHT-3 seam issues: ${JSON.stringify(report.sht3SeamViolations)}`);
  assert.ok(report.p95FrameMs <= 17.0, `Expected p95FrameMs <= 17.0 ms, got ${report.p95FrameMs} ms`);
  console.log('[verify_step8_road_vbo_markings_exits_and_curb_seams_d3d11] PASS');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});
try {
  const serveRoot = process.argv.includes('--live') ? process.cwd() : path.resolve('dist');
  await withCityServer(serveRoot, (port) => run(browser, port));
} finally {
  await browser.close();
}

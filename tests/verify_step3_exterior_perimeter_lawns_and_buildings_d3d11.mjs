import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.resolve('tmp_step3_verify');
fs.mkdirSync(outDir, { recursive: true });

const SHOTS = [
  'step3_01_south_and_se_clean_lawn_no_shack_boxes_1080p.png',
  'step3_02_north_forest_full_grass_to_fence_and_trees_1080p.png',
  'step3_03_east_and_ne_detailed_panel_buildings_and_courtyard_lawns_1080p.png',
  'step3_04_west_and_nw_detailed_buildings_and_lawns_1080p.png',
  'step3_05_sht1_narrow_building_courtyard_paved_no_green_hole_1080p.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(20, 20);

  const saveShot = async (idx) => {
    const file = path.join(outDir, SHOTS[idx]);
    const png = await page.screenshot({ path: file });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080], `Shot ${SHOTS[idx]} must be 1920x1080`);
    return file;
  };

  // 1) Standard Overview Luma & 120-frame p95FrameMs Budget + Full Independent VBO Geometry Audit
  const baseAudit = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    window.setCam = async (x, z, d, pitch, yaw, y = 0.25) => {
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

    L.renderer.alignCamera3DToFront(S, true);
    await frames(25);
    const p95FrameMs = await frames(120);

    // Measure Overview WebGL framebuffer mean luma (`overviewLuma < 92`)
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    R.render(S, L.uiState, 0, performance.now() * 0.001);
    const ovPx = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, ovPx);
    let lumaAcc = 0;
    let lumaSamples = 0;
    for (let i = 0; i < ovPx.length; i += 16) {
      lumaAcc += 0.299 * ovPx[i] + 0.587 * ovPx[i + 1] + 0.114 * ovPx[i + 2];
      lumaSamples++;
    }
    const overviewLuma = +(lumaAcc / Math.max(1, lumaSamples)).toFixed(2);

    const getVbo = (key) => {
      const e = R.cache._map.get(key);
      return e ? window.__staticVboArrays?.get(e.buf) : null;
    };
    const outStatic = getVbo('terrain:outskirts76m');
    const outCutFull = getVbo('terrain:outskirtsCuttableFull');
    const outCutPlinth = getVbo('terrain:outskirtsCuttablePlinth');
    if (!outStatic || !outCutFull || !outCutPlinth) {
      throw new Error('Missing expected outskirts static VBOs');
    }

    const triAreaXZ = (arr, i) => {
      const ax = arr[i], az = arr[i + 2];
      const bx = arr[i + 11], bz = arr[i + 13];
      const cx = arr[i + 22], cz = arr[i + 24];
      return 0.5 * Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az));
    };

    // ── Node 1 Audit: 0 southern placeholder shack boxes & 0 bare brown exterior ground ──
    let southernPlaceholderBoxesCount = 0;
    let bareBrownExteriorGroundAreaM2 = 0;
    let southernTacticalLawnAreaM2 = 0;
    for (const arr of [outStatic, outCutFull]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const cx = (arr[i] + arr[i + 11] + arr[i + 22]) / 3;
        const cz = (arr[i + 2] + arr[i + 13] + arr[i + 24]) / 3;
        const maxY = Math.max(arr[i + 1], arr[i + 12], arr[i + 23]);
        const ny = (arr[i + 4] + arr[i + 15] + arr[i + 26]) / 3;
        const r = arr[i + 6], g = arr[i + 7], b = arr[i + 8];
        const mat = arr[i + 10];

        // Any non-tree structure box south of the outer southern sidewalk/fence (`z > 29.2 m`)
        if (cz > 29.2 && maxY > 0.32 && Math.abs(mat - (-19)) > 0.4 && Math.abs(mat - (-22)) > 0.4) {
          southernPlaceholderBoxesCount++;
        }

        // Exterior ground plane check in South (`z > 28.5`), SW (`x < -15.5, z > 18.7`), and SE (`x > 46.5, z > 28.5`)
        const inSouthOrSwOrSeGround =
          ny > 0.78 &&
          maxY < 0.25 &&
          (cz > 28.5 || (cx < -15.5 && cz > 18.7));
        if (inSouthOrSwOrSeGround) {
          // Exclude the SE diagonal road & its sidewalks (`xRoad = 38.88 + (cz - 28.02) * 0.42`, width `6.74 + 2*1.55`)
          const seCenter = 38.88 + 3.37 + Math.max(0, cz - 28.02) * 0.42;
          const onSeRoad = cz >= 28.0 && Math.abs(cx - seCenter) <= 5.15;
          const onBusPocket = cx >= -10.4 && cx <= -5.2 && cz >= 28.3 && cz <= 29.2;
          if (!onSeRoad && !onBusPocket) {
            const area = triAreaXZ(arr, i);
            const isBareBrownDirt = r > g + 0.004 && g > b + 0.004 && g < 0.16;
            if (isBareBrownDirt) bareBrownExteriorGroundAreaM2 += area;
            if (Math.abs(mat - (-18)) < 0.4 && g > r + 0.02 && g > b + 0.03) {
              southernTacticalLawnAreaM2 += area;
            }
          }
        }
      }
    }

    // ── Node 2 Audit: All external 5-story buildings have 3D balconies, roof parapet & roof superstructures, and 0 cutaway rooms ──
    const outerFiveStoryFootprints = [
      // East & NE courts (23)
      [32, -18.7, 12.6, 4.4], [42, -19, 4.5, 6.5], [56, -17, 13, 4.8],
      [65, -18, 4.5, 6.6], [55, -4, 12.6, 4.3], [65, 0.6, 4.4, 8],
      [32, -31, 13.4, 4.6], [42, -32, 4.5, 9.6], [52, -32, 4.6, 10],
      [62, -34, 11.6, 4.4], [30, -44.5, 4.6, 6.8], [39, -46, 11.6, 4.6],
      [59, -45, 15, 4.5], [78, -44, 9, 4.4], [90, -45, 10, 4.8],
      [76, -31.5, 4.8, 9.6], [89, -31, 10.5, 4.6], [78, -17, 10, 4.8],
      [91, -14, 4.5, 13.6], [77, -3, 4.8, 9.4], [88, 0, 12, 4.6],
      [78, 14, 10, 4.5], [91, 12, 4.8, 11.6],
      // West & NW courts (19)
      [-23.5, -17.5, 8.2, 4.2], [-33.0, -19.5, 4.3, 8.6],
      [-15, -22, 4.3, 10.6], [-24, -30.5, 11, 4.6], [-37, -32, 4.4, 9],
      [-47, -31, 10, 4.5], [-17, -44, 8.4, 4.7], [-27, -45, 8.4, 4.5],
      [-43, -45, 13, 4.7], [-61, -43, 8.6, 4.5],
      [-30, 6.5, 10.5, 4.5], [-42, 2, 4.4, 13], [-54, -9, 10, 4.8],
      [-55, 7, 12.5, 4.7], [-68, 7, 4.4, 10], [-68, -12, 4.7, 14],
      [-81, 9, 10, 4.6], [-81, -5, 10, 4.5], [-81, -19, 4.5, 12],
      // Horizon 5-story blocks (28)
      [-92.0, 2.0, 4.8, 12.8], [-94.0, -18.0, 4.8, 12.2], [-83.0, -47.0, 12.0, 4.8],
      [-74.0, -56.5, 14.5, 4.8], [-58.5, -55.0, 16.5, 5.0], [-45.0, -57.5, 9.8, 4.8],
      [-35.5, -55.5, 12.8, 4.6], [-23.5, -58.0, 13.6, 4.6], [-9.5, -61.5, 15.2, 4.8],
      [8.5, -63.0, 14.8, 4.8], [-80.0, -72.0, 14.8, 5.0], [-63.0, -70.5, 11.2, 4.8],
      [-50.5, -73.0, 15.6, 5.0], [-31.0, -71.5, 10.6, 4.8], [-17.5, -74.0, 14.2, 4.8],
      [26.5, -60.0, 14.2, 4.8], [39.0, -56.0, 10.4, 4.8], [48.5, -57.5, 13.2, 4.8],
      [63.5, -55.5, 16.8, 5.0], [78.5, -57.0, 11.4, 4.8], [91.5, -59.5, 14.0, 4.8],
      [32.0, -72.5, 14.8, 5.0], [45.5, -70.5, 10.6, 5.0], [57.5, -73.5, 15.2, 5.0],
      [71.5, -71.5, 11.2, 5.0], [85.5, -74.0, 14.6, 5.0], [100.0, -28.0, 4.8, 12.8],
      [102.0, -6.0, 4.8, 13.2],
      // Near-perimeter intact & semi-intact 5-story houses outside fence (6)
      [57.4, 14.7, 21.2, 10.2],
      [-4.1, 15.03, 3.8, 7.66],
      [-5.1, -2.2, 3.8, 13.6],
      [43.2, 2.95, 3.3, 12.8],
      [29.1, -4.55, 8.4, 3.8],
      [38.9, -4.85, 4.96, 7.4]
    ];

    let detailedExteriorFiveStoryCount = 0;
    const totalExteriorFiveStoryCount = outerFiveStoryFootprints.length;
    const failedBuildings = [];

    for (const [bx, bz, bw, bd] of outerFiveStoryFootprints) {
      const hw = bw * 0.5;
      const hd = bd * 0.5;
      let balcVerts = 0;
      let parapetVerts = 0;
      let roofSuperVerts = 0;
      for (let i = 0; i < outCutFull.length; i += 11) {
        const vx = outCutFull[i];
        const vy = outCutFull[i + 1];
        const vz = outCutFull[i + 2];
        const dx = Math.abs(vx - bx);
        const dz = Math.abs(vz - bz);
        if (dx > hw + 0.58 || dz > hd + 0.58) continue;
        // Projecting 3D balcony geometry extends 0.14..0.52m beyond main wall face at 1.1..4.8m height
        if (vy > 1.1 && vy < 4.8 && (dx > hw + 0.13 || dz > hd + 0.13)) {
          balcVerts++;
        }
        // Roof parapet rim sits around yRoof (4.93..5.26m)
        if (vy >= 4.98 && vy <= 5.28 && (dx > hw - 0.25 || dz > hd - 0.25)) {
          parapetVerts++;
        }
        // Roof superstructures (ventilation shafts & roof access penthouses) rise above parapet (`> 5.32m`)
        if (vy > 5.32 && vy < 6.15 && dx < hw - 0.12 && dz < hd - 0.12) {
          roofSuperVerts++;
        }
      }
      if (balcVerts >= 24 && parapetVerts >= 18 && roofSuperVerts >= 18) {
        detailedExteriorFiveStoryCount++;
      } else {
        failedBuildings.push({ bx, bz, balcVerts, parapetVerts, roofSuperVerts });
      }
    }

    // Count interior cutaway room floor / partition triangles inside any exterior building footprint in `terrain:outskirtsCuttablePlinth`
    // (`addOutskirtsRooms3D` previously emitted `heat === -25` room floors at `y = 0.32` + internal party walls up to `y = 0.45`!)
    let exteriorCutawayRoomsCount = 0;
    for (let i = 0; i + 32 < outCutPlinth.length; i += 33) {
      const mat = outCutPlinth[i + 10];
      const maxY = Math.max(outCutPlinth[i + 1], outCutPlinth[i + 12], outCutPlinth[i + 23]);
      const cx = (outCutPlinth[i] + outCutPlinth[i + 11] + outCutPlinth[i + 22]) / 3;
      const cz = (outCutPlinth[i + 2] + outCutPlinth[i + 13] + outCutPlinth[i + 24]) / 3;
      if (Math.abs(mat - (-25)) < 0.4) {
        exteriorCutawayRoomsCount++;
        continue;
      }
      if (maxY > 0.325) {
        // Interior rooms live inside the 0.28m outer bearing walls (exclude external FO-2 fence socket cups abutting wall corners)
        const insideAnyExteriorBldg = outerFiveStoryFootprints.some(
          ([bx, bz, bw, bd]) => Math.abs(cx - bx) < bw * 0.5 - 0.32 && Math.abs(cz - bz) < bd * 0.5 - 0.32
        );
        if (insideAnyExteriorBldg) exteriorCutawayRoomsCount++;
      }
    }

    // ── Node 3 Audit: Northern Forest 0 grey concrete base & uniform southern-edge tree infill ──
    let northernForestGreyConcreteAreaM2 = 0;
    let northernForestGrassAreaM2 = 0;
    for (const arr of [outStatic, outCutFull]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const cx = (arr[i] + arr[i + 11] + arr[i + 22]) / 3;
        const cz = (arr[i + 2] + arr[i + 13] + arr[i + 24]) / 3;
        const maxY = Math.max(arr[i + 1], arr[i + 12], arr[i + 23]);
        const ny = (arr[i + 4] + arr[i + 15] + arr[i + 26]) / 3;
        if (ny < 0.78 || maxY > 0.25) continue;
        const isNwHouseEntranceStep = cx < -1.28 && cz >= -2.35 && cz <= -1.08;
        const inWestForestPoly = cx >= -2.15 && cx <= 15.25 && cz <= -0.66 && cz >= -24.0 && !isNwHouseEntranceStep;
        const inEastForestPocket = cx >= 20.75 && cx <= 23.80 && cz <= -0.66 && cz >= -10.8;
        if (!inWestForestPoly && !inEastForestPocket) continue;
        const r = arr[i + 6], g = arr[i + 7], b = arr[i + 8];
        const mat = arr[i + 10];
        const area = triAreaXZ(arr, i);
        const isGreyConcrete = Math.abs(mat - (-14)) < 0.4 || Math.abs(mat - (-25)) < 0.4 || g <= r + 0.012;
        if (isGreyConcrete) northernForestGreyConcreteAreaM2 += area;
        if (Math.abs(mat - (-18)) < 0.4 && g > r + 0.025) northernForestGrassAreaM2 += area;
      }
    }

    // Check tree vertices in the former bare southern forest belt (`wz = -5.8 .. -1.0, wx = -2.0 .. 24.0`)
    let southForestEdgeTreeVerts = 0;
    let maxNorthernForestCrownZ = -99;
    for (let i = 0; i < outCutFull.length; i += 11) {
      const vx = outCutFull[i], vy = outCutFull[i + 1], vz = outCutFull[i + 2], mat = outCutFull[i + 10];
      if (Math.abs(mat - (-19)) > 0.4) continue;
      if (vx >= -2.0 && vx <= 24.0 && vz >= -5.8 && vz <= -1.0 && vy > 1.2) {
        southForestEdgeTreeVerts++;
      }
      if (vx >= 0.5 && vx <= 35.5 && vz > -5.0 && vz < 2.0 && vy > 1.4) {
        if (vz > maxNorthernForestCrownZ) maxNorthernForestCrownZ = vz;
      }
    }

    // ── Node 4 Audit: 0 giant grey concrete slabs in external courtyards (East, NE, North, NW, West) ──
    const courtyardProbes = [
      { sector: 'east_near', x: 42.6, z: 14.0 },
      { sector: 'east_outer', x: 59.5, z: 3.5 },
      { sector: 'ne_behind_ne2', x: 48.0, z: -9.5 },
      { sector: 'north_behind_enemies_a', x: 35.0, z: -10.2 },
      { sector: 'north_behind_enemies_b', x: 58.0, z: -28.0 },
      { sector: 'nw_courtyard_a', x: -24.0, z: -24.0 },
      { sector: 'nw_courtyard_b', x: -28.0, z: -35.5 },
      { sector: 'west_courtyard_a', x: -35.0, z: 11.5 },
      { sector: 'west_courtyard_b', x: -49.5, z: 3.0 }
    ];
    const pointInTriXZ = (px, pz, ax, az, bx, bz, cx, cz) => {
      const d1 = (px - bx) * (az - bz) - (ax - bx) * (pz - bz);
      const d2 = (px - cx) * (bz - cz) - (bx - cx) * (pz - cz);
      const d3 = (px - ax) * (cz - az) - (cx - ax) * (pz - az);
      const hasNeg = d1 < -1e-5 || d2 < -1e-5 || d3 < -1e-5;
      const hasPos = d1 > 1e-5 || d2 > 1e-5 || d3 > 1e-5;
      return !(hasNeg && hasPos);
    };
    let bareGreyExteriorCourtyardSlabsCount = 0;
    const courtyardProbeResults = [];
    for (const pr of courtyardProbes) {
      let topY = -99;
      let topMat = 0;
      let topRgb = [0, 0, 0];
      for (const arr of [outStatic, outCutFull]) {
        for (let i = 0; i + 32 < arr.length; i += 33) {
          const ny = (arr[i + 4] + arr[i + 15] + arr[i + 26]) / 3;
          if (ny < 0.78) continue;
          const cy = (arr[i + 1] + arr[i + 12] + arr[i + 23]) / 3;
          if (cy > 0.35 || cy < -0.05) continue;
          if (pointInTriXZ(pr.x, pr.z, arr[i], arr[i + 2], arr[i + 11], arr[i + 13], arr[i + 22], arr[i + 24])) {
            if (cy > topY) {
              topY = cy;
              topMat = arr[i + 10];
              topRgb = [arr[i + 6], arr[i + 7], arr[i + 8]];
            }
          }
        }
      }
      const isLawn = Math.abs(topMat - (-18)) < 0.4 && topRgb[1] > topRgb[0] + 0.025;
      if (!isLawn) bareGreyExteriorCourtyardSlabsCount++;
      courtyardProbeResults.push({ ...pr, topY: +topY.toFixed(3), topMat, isLawn });
    }

    // ── Node 5 VBO Audit: 0 green triangles in SW narrow building courtyard pad (`[-10..-0.1] x [10.2..20.6]`) ──
    let swCourtyardGreenTris = 0;
    for (const arr of [outStatic, outCutFull]) {
      for (let i = 0; i + 32 < arr.length; i += 33) {
        const cx = (arr[i] + arr[i + 11] + arr[i + 22]) / 3;
        const cz = (arr[i + 2] + arr[i + 13] + arr[i + 24]) / 3;
        const cy = (arr[i + 1] + arr[i + 12] + arr[i + 23]) / 3;
        if (cx >= -10.0 && cx <= -0.10 && cz >= 10.20 && cz <= 20.60 && cy < 0.50) {
          const r = arr[i + 6], g = arr[i + 7], b = arr[i + 8];
          if (g > r + 0.015 && g > b + 0.015) swCourtyardGreenTris++;
        }
      }
    }

    return {
      gpu,
      p95FrameMs,
      overviewLuma,
      southernPlaceholderBoxesCount,
      bareBrownExteriorGroundAreaM2: +bareBrownExteriorGroundAreaM2.toFixed(3),
      southernTacticalLawnAreaM2: +southernTacticalLawnAreaM2.toFixed(1),
      detailedExteriorFiveStoryCount,
      totalExteriorFiveStoryCount,
      failedBuildings,
      exteriorCutawayRoomsCount,
      northernForestGreyConcreteAreaM2: +northernForestGreyConcreteAreaM2.toFixed(3),
      northernForestGrassAreaM2: +northernForestGrassAreaM2.toFixed(1),
      southForestEdgeTreeVerts,
      maxNorthernForestCrownZ: +maxNorthernForestCrownZ.toFixed(3),
      bareGreyExteriorCourtyardSlabsCount,
      courtyardProbeResults,
      swCourtyardGreenTris,
      southBehindFenceRawBoxesCount: R._southBehindFenceRawBoxesCount
    };
  });

  // 2) Capture 5 Native 1920x1080 Control Screenshots + Framebuffer Pixel Check for Node 5 (`greenGrassGapPixelsAtSht1Courtyard === 0`)
  // Shot 1: South & SE behind ШТАБ, БПЛА-2, and blue bus stop — continuous green lawn, trees on grass, 0 brown shack boxes
  await page.evaluate(() => window.setCam(19.5, 34.5, 46, 0.55, 2.86));
  await saveShot(0);

  // Shot 2: Northern forest at northern fence and exit road — continuous grass under trees right up to fence & curb, 0 grey concrete strip
  await page.evaluate(() => window.setCam(11.2, -5.2, 27.5, 0.60, 0.14));
  await saveShot(1);

  // Shot 3: East, NE, and North background 5-story buildings & green courtyard lawns
  await page.evaluate(() => window.setCam(46.5, -5.5, 45, 0.57, -0.62));
  await saveShot(2);

  // Shot 4: West & NW external quarters — detailed 5-story panel buildings and green courtyard lawns
  await page.evaluate(() => window.setCam(-37.0, -7.5, 46, 0.57, 0.78));
  await saveShot(3);

  // Shot 5: Close-up of ШТ-1 area and southern end (`южный торец`) of the narrow longitudinal 5-story house — monolithic grey paving, 0 green gap
  const node5PixelAudit = await page.evaluate(async () => {
    await window.setCam(-1.5, 19.2, 16.5, 0.72, -0.22);
    const gl = R.gl;
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    R.render(S, L.uiState, 0, performance.now() * 0.001);
    const px = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);

    let greenGrassGapPixelsAtSht1Courtyard = 0;
    let sampledCourtyardPavedPixels = 0;
    for (let ix = 0; ix < 36; ix++) {
      const wx = -6.20 + (5.70 * ix) / 35;
      for (let iz = 0; iz < 22; iz++) {
        const wz = 18.88 + (1.68 * iz) / 21;
        // Skip points occluded by the PO-2 roadblock wall (`wx ≈ -3.04, wz >= 20.4`)
        if (Math.abs(wx - (-3.04)) < 0.35 && wz > 20.1) continue;
        const p = R.camera.projectToScreen(wx, 0.134, wz, W, H, {});
        if (!p?.visible) continue;
        const sx = Math.round(p.x);
        const sy = Math.round(H - p.y);
        if (sx < 10 || sx >= W - 10 || sy < 10 || sy >= H - 10) continue;
        const off = (sy * W + sx) * 4;
        const r = px[off], g = px[off + 1], b = px[off + 2];
        sampledCourtyardPavedPixels++;
        if (g > r + 9 && g > b + 11) {
          greenGrassGapPixelsAtSht1Courtyard++;
        }
      }
    }
    return { greenGrassGapPixelsAtSht1Courtyard, sampledCourtyardPavedPixels };
  });
  await saveShot(4);

  const report = {
    ...baseAudit,
    ...node5PixelAudit,
    shots: SHOTS,
    consoleErrors: errors
  };
  fs.writeFileSync(path.join(outDir, 'step3_d3d11_report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  assert.match(report.gpu, /Direct3D11|D3D11/i, `Expected ANGLE D3D11 GPU, got: ${report.gpu}`);
  assert.equal(report.southernPlaceholderBoxesCount, 0);
  assert.equal(report.bareBrownExteriorGroundAreaM2, 0);
  assert.ok(report.southernTacticalLawnAreaM2 > 20000, `Expected southern tactical lawn area > 20000 m2, got ${report.southernTacticalLawnAreaM2}`);
  assert.equal(report.detailedExteriorFiveStoryCount, report.totalExteriorFiveStoryCount, `Failed 5F buildings: ${JSON.stringify(report.failedBuildings)}`);
  assert.equal(report.exteriorCutawayRoomsCount, 0);
  assert.equal(report.northernForestGreyConcreteAreaM2, 0);
  assert.ok(report.northernForestGrassAreaM2 > 380, `Expected northern forest grass area > 380 m2, got ${report.northernForestGrassAreaM2}`);
  assert.ok(report.southForestEdgeTreeVerts >= 1500, `Expected dense tree infill on southern forest edge, got ${report.southForestEdgeTreeVerts} verts`);
  assert.ok(report.maxNorthernForestCrownZ <= -0.60, `Expected northern forest crowns behind northern fence (-0.62m), got maxZ=${report.maxNorthernForestCrownZ}`);
  assert.equal(report.bareGreyExteriorCourtyardSlabsCount, 0, `Courtyard probes: ${JSON.stringify(report.courtyardProbeResults)}`);
  assert.equal(report.swCourtyardGreenTris, 0);
  assert.ok(report.sampledCourtyardPavedPixels >= 400);
  assert.equal(report.greenGrassGapPixelsAtSht1Courtyard, 0);
  assert.ok(report.overviewLuma < 92, `Expected overviewLuma < 92, got ${report.overviewLuma}`);
  assert.ok(report.p95FrameMs <= 17.0, `Expected p95FrameMs <= 17.0 ms, got ${report.p95FrameMs} ms`);
  console.log('[verify_step3_exterior_perimeter_lawns_and_buildings_d3d11] PASS');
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

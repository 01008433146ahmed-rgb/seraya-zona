import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p05');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p05_01_squadcam_pk1_corner_room_cutaway_flush_plate_d3d11.png',
  'p05_02_squadcam_pk2_indoor_neighbor_rooms_fan_flush_plates_d3d11.png',
  'p05_03_overview_cutaway_building_aimed_and_ruin_plates_d3d11.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(40, 20);

  const shot = async (idx) => {
    const filePath = path.join(outDir, shotNames[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) EXHAUSTIVE VBO + GPU PIXEL OCCLUSION AUDIT OF ALL CUTAWAY ROOMS ON BAKHMUT
  //    (6 central 5-story blocks + 2 eastern blocks + west pavilion + damaged/destroyed stages)
  // ═══════════════════════════════════════════════════════════════════════════
  const geomAndGpuAudit = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    window.snapshotUnits = () => JSON.parse(JSON.stringify(S.units));
    window.initSnap = window.snapshotUnits();
    window.restoreUnits = () => {
      S.units = JSON.parse(JSON.stringify(window.initSnap));
      for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
      R._unitMarches.clear();
      S.pendingCombat = null;
      S.hoverTile = null;
      R._activeMapPointerHover = false;
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
    };

    L.toggleGlobalBuildingCutaway(true);
    await frames(20);
    draw();

    const targetBuildingIds = new Set([
      'front_left_6x2',
      'front_center_low_3x2',
      'front_right_intact_3x2',
      'back_left_5f_3x2',
      'back_center_5f_3x2',
      'back_right_5f_3x2',
      'east_front_ruin_3x2',
      'east_back_gutted_3x2',
      'back_left_graffiti_2x3'
    ]);

    const playableBlocks = R._buildings.filter((b) => b && !b.isOutskirts);
    let totalRoomsChecked = 0;
    let enterableRoomsChecked = 0;
    let maxPlateOverhangOutsideFloorM = 0;
    let minParapetClearanceM = Infinity;
    let maxInteriorPartitionTopY = 0;
    let minInteriorPartitionTopY = Infinity;
    let interiorPartitionTrisCount = 0;
    const perBuildingSummary = {};

    for (const b of playableBlocks) {
      const bId = S.grid[b.gy]?.[b.gx]?.buildingId || 'unknown';
      if (!targetBuildingIds.has(bId)) continue;
      const cutBuf = b.cutBuf || R.cache._map.get(b.cutKey);
      if (!cutBuf?.count) throw new Error(`Missing cutBuf on [${b.gx},${b.gy}] (${bId})`);
      const cd = new Float32Array(cutBuf.count * 11);
      gl.bindBuffer(gl.ARRAY_BUFFER, cutBuf.buf);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, cd);

      const rooms = b.battlePlan?.planRooms || [{ gx: b.gx, gy: b.gy }];
      for (const r of rooms) {
        totalRoomsChecked++;
        const tl = S.grid[r.gy]?.[r.gx];
        const isEnterableCell = tl?.type === 'building' || tl?.type === 'ruins';
        if (isEnterableCell) enterableRoomsChecked++;

        const px0 = 2 * r.gx + 0.065;
        const px1 = 2 * (r.gx + 1) - 0.065;
        const pz0 = 2 * r.gy + 0.065;
        const pz1 = 2 * (r.gy + 1) - 0.065;

        let fx0 = Infinity, fx1 = -Infinity, fz0 = Infinity, fz1 = -Infinity;
        for (let i = 0; i < cd.length; i += 11) {
          const wx = b.wx + cd[i], wy = b.wy + cd[i + 1], wz = b.wz + cd[i + 2], ny = cd[i + 4];
          if (
            ny > 0.99 &&
            Math.abs(wy - 0.32) < 0.002 &&
            wx >= 2 * r.gx - 0.02 &&
            wx <= 2 * (r.gx + 1) + 0.02 &&
            wz >= 2 * r.gy - 0.02 &&
            wz <= 2 * (r.gy + 1) + 0.02
          ) {
            fx0 = Math.min(fx0, wx);
            fx1 = Math.max(fx1, wx);
            fz0 = Math.min(fz0, wz);
            fz1 = Math.max(fz1, wz);
          }
        }
        const overhang = Math.max(0, fx0 - px0, px1 - fx1, fz0 - pz0, pz1 - fz1);
        if (overhang > maxPlateOverhangOutsideFloorM) {
          maxPlateOverhangOutsideFloorM = +overhang.toFixed(6);
        }

        let roomMinGap = Infinity;
        for (let i = 0; i + 32 < cd.length; i += 33) {
          const wx0 = b.wx + cd[i], wy0 = b.wy + cd[i + 1], wz0 = b.wz + cd[i + 2];
          const wx1 = b.wx + cd[i + 11], wy1 = b.wy + cd[i + 12], wz1 = b.wz + cd[i + 13];
          const wx2 = b.wx + cd[i + 22], wy2 = b.wy + cd[i + 23], wz2 = b.wz + cd[i + 24];
          const topY = Math.max(wy0, wy1, wy2);
          const tMinX = Math.min(wx0, wx1, wx2), tMaxX = Math.max(wx0, wx1, wx2);
          const tMinZ = Math.min(wz0, wz1, wz2), tMaxZ = Math.max(wz0, wz1, wz2);

          if (topY > 0.321 && topY < 0.40) {
            interiorPartitionTrisCount++;
            if (topY > maxInteriorPartitionTopY) maxInteriorPartitionTopY = +topY.toFixed(5);
            if (topY < minInteriorPartitionTopY) minInteriorPartitionTopY = +topY.toFixed(5);
          }
          // Any geometry rising above the 0.342 m plate plane must stay outside the 1.87 x 1.87 m plate!
          if (topY >= 0.341) {
            if (
              tMaxX < 2 * r.gx - 0.001 ||
              tMinX > 2 * (r.gx + 1) + 0.001 ||
              tMaxZ < 2 * r.gy - 0.001 ||
              tMinZ > 2 * (r.gy + 1) + 0.001
            ) {
              continue;
            }
            const dx = Math.max(0, px0 - tMaxX, tMinX - px1);
            const dz = Math.max(0, pz0 - tMaxZ, tMinZ - pz1);
            const gap = Math.hypot(dx, dz);
            if (gap < roomMinGap) roomMinGap = gap;
            if (gap < minParapetClearanceM) minParapetClearanceM = +gap.toFixed(5);
          }
        }

        const bs = (perBuildingSummary[bId] ??= {
          rooms: 0,
          enterableRooms: 0,
          maxOverhangM: 0,
          minParapetGapM: Infinity
        });
        bs.rooms++;
        if (isEnterableCell) bs.enterableRooms++;
        bs.maxOverhangM = Math.max(bs.maxOverhangM, +overhang.toFixed(6));
        bs.minParapetGapM = Math.min(bs.minParapetGapM, +roomMinGap.toFixed(5));
      }
    }

    // GPU framebuffer depth-occlusion probe across every building cluster from top-down camera:
    // Draw the cutaway building meshes into depth, then compare every room's 1.87x1.87m plate
    // WITH depth test vs WITHOUT depth test -> 0 clipped plate pixels!
    const savedClamp = R._clampBakhmutOverviewPair;
    const savedZoom = R.getOverviewZoomBounds;
    R._clampBakhmutOverviewPair = (x, z, ...args) => {
      const p = args.at(-1);
      p[0] = x;
      p[1] = z;
    };
    R.getOverviewZoomBounds = () => ({ minDist: 2.5, maxDist: 75, startDist: 14 });
    R.camera.bypassBoundsClamp = true;

    const probeClusters = [
      { id: 'back_left_graffiti_2x3', cx: 1.0, cy: 5.0, cells: [[1, 4], [1, 6]] },
      { id: 'back_left_5f_3x2', cx: 4.0, cy: 5.5, cells: [[5, 5], [3, 6]] },
      { id: 'back_center_5f_3x2', cx: 8.0, cy: 5.5, cells: [[9, 5], [7, 6]] },
      { id: 'back_right_5f_3x2', cx: 12.0, cy: 5.5, cells: [[12, 5], [13, 5], [11, 6]] },
      { id: 'east_back_gutted_3x2', cx: 16.0, cy: 5.5, cells: [[16, 6]] },
      { id: 'front_left_6x2', cx: 3.0, cy: 8.5, cells: [[2, 8], [1, 9], [3, 9], [5, 9]] },
      { id: 'front_center_low_3x2', cx: 8.0, cy: 8.5, cells: [[9, 8], [7, 9]] },
      { id: 'front_right_intact_3x2', cx: 12.0, cy: 8.5, cells: [[13, 8], [11, 9], [12, 9]] },
      { id: 'east_front_ruin_3x2', cx: 16.0, cy: 8.5, cells: [[16, 9], [17, 9]] }
    ];

    let clippedIndoorPlateEdgePixels = 0;
    let wallClippedPlatePixels = 0;
    let measuredIndoorPlatePixels = 0;
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const half = 420, left = Math.round(W / 2) - half, bottom = Math.round(H / 2) - half;
    const normalPx = new Uint8Array(2 * half * 2 * half * 4);
    const refPx = new Uint8Array(2 * half * 2 * half * 4);

    // Hide units temporarily so unit boot stencil doesn't mask the pure building-vs-plate depth probe
    const pk1 = S.units.find((u) => u && u.uid === 6);
    for (const u of S.units) {
      if (u && u.team === 'player' && u.typeId !== 'hq_bunker' && u.uid !== 6) u.embarkedInId = 1;
    }

    for (const cl of probeClusters) {
      pk1.x = cl.cells[0][0];
      pk1.y = cl.cells[0][1];
      // Put pk1 off-cell during pure move-plate depth check so soldier boots don't sit on the tested move plates
      pk1.x = 2;
      pk1.y = 10;
      R._invalidateUnitWorldMatsEntry(pk1.uid);
      select(pk1);
      S.highlights.move = cl.cells.map(([x, y]) => ({ x, y, cost: 1 }));
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
      focusCell(cl.cx, cl.cy, 12.5, 0, 1.48);

      const origDraw = gl.drawArrays;
      gl.drawArrays = function (...args) {
        const buf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        if (R.cache._map.get('terrain:grid')?.buf !== buf) {
          return origDraw.apply(gl, args);
        }
        const clear = gl.getParameter(gl.COLOR_CLEAR_VALUE);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.BLEND);
        origDraw.apply(gl, args);
        gl.readPixels(left, bottom, 2 * half, 2 * half, gl.RGBA, gl.UNSIGNED_BYTE, normalPx);
        gl.disable(gl.DEPTH_TEST);
        origDraw.apply(gl, args);
        gl.readPixels(left, bottom, 2 * half, 2 * half, gl.RGBA, gl.UNSIGNED_BYTE, refPx);
        gl.enable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.clearColor(...clear);
      };
      try {
        draw();
      } finally {
        gl.drawArrays = origDraw;
      }

      for (let i = 0; i < refPx.length; i += 4) {
        if (refPx[i] > 0) {
          measuredIndoorPlatePixels++;
          if (normalPx[i] === 0) {
            clippedIndoorPlateEdgePixels++;
            wallClippedPlatePixels++;
          }
        }
      }
    }

    // Also test damaged (stage=1) and destroyed (stage=2) room cells with infantry standing inside!
    window.restoreUnits();
    L.toggleGlobalBuildingCutaway(false);
    const dmgTile = S.grid[9][7];
    const savedTileSnap = {
      type: dmgTile.type,
      hp: dmgTile.hp,
      maxHp: dmgTile.maxHp,
      damaged: dmgTile.damaged,
      destroyed: dmgTile.destroyed
    };
    const damagedStagesAudit = [];
    for (const stage of [1, 2]) {
      dmgTile.hp = stage === 1 ? (dmgTile.maxHp || 100) * 0.5 : 0;
      dmgTile.damaged = true;
      if (stage === 2) {
        dmgTile.type = 'ruins';
        dmgTile.destroyed = true;
      }
      R._ensureTerrainBuffers(S);
      const u = S.units.find((x) => x && x.uid === 6);
      u.x = 7;
      u.y = 9;
      R._invalidateUnitWorldMatsEntry(u.uid);
      L.selectUnitById(u.uid, { forceCenter: false });
      select(u);
      await frames(6);
      draw();
      const rec = R.getBuildingCutRec(7, 9);
      const frame = R._lastActiveUnitWhiteFrame;
      damagedStagesAudit.push({
        stage,
        tileType: dmgTile.type,
        wantCut: Boolean(rec?.wantCut),
        damageStage: rec?.damageStage,
        activePlateUid: frame?.uid,
        plateY: frame?.plateY
      });
    }
    Object.assign(dmgTile, savedTileSnap);
    R._ensureTerrainBuffers(S);
    window.restoreUnits();
    R._clampBakhmutOverviewPair = savedClamp;
    R.getOverviewZoomBounds = savedZoom;
    R.camera.bypassBoundsClamp = false;
    L.renderer.alignCamera3DToFront(S, true);
    await frames(10);

    return {
      gpu,
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      totalRoomsChecked,
      enterableRoomsChecked,
      plateOverhangOutsideFloorM: maxPlateOverhangOutsideFloorM,
      minParapetClearanceM,
      maxInteriorPartitionTopY,
      minInteriorPartitionTopY,
      interiorPartitionTrisCount,
      measuredIndoorPlatePixels,
      clippedIndoorPlateEdgePixels,
      wallClippedPlatePixels,
      damagedStagesAudit,
      perBuildingSummary
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) CAPTURE 3 FULL-HD 1920x1080 FRAMES FROM THE VIDEO ANGLES
  // ═══════════════════════════════════════════════════════════════════════════

  // Shot 1: SquadCam (`ПОГРУЖЕНИЕ`) on ПК-1 (uid=6) in corner room [3, 9] of cutaway front_left_6x2 (clean unobstructed SquadCam view!)
  await page.evaluate(async () => {
    window.restoreUnits();
    L.toggleGlobalBuildingCutaway(false);
    const pk1 = S.units.find((u) => u && u.uid === 6);
    pk1.x = 5;
    pk1.y = 9;
    R._invalidateUnitWorldMatsEntry(pk1.uid);
    L.selectUnitById(pk1.uid, { forceCenter: false });
    select(pk1);
    await frames(12);
  });
  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(30, 20);
  await page.waitForFunction(() => R._squadCam?.phase === 'active');
  await page.evaluate(async () => {
    R.adjustSquadCamOrbit?.(Math.PI - (R._squadCam?.freeYaw || 0));
    await frames(50);
  });
  const shot1Path = await shot(0);

  // Shot 2: SquadCam on ПК-2 (uid=7) in [12, 9] with reachable move plates inside neighboring rooms ([11, 9], [12, 8], [13, 8])
  await page.evaluate(async () => {
    const pk2 = S.units.find((u) => u && u.uid === 7);
    pk2.x = 12;
    pk2.y = 9;
    R._invalidateUnitWorldMatsEntry(pk2.uid);
    L.selectUnitById(pk2.uid, { forceCenter: false });
    select(pk2);
    await frames(50);
  });
  const shot2Path = await shot(1);

  // Shot 3: Overview with opened cutaway building under aim/selection ([7, 9] & [11..13, 8..9]) showing flush 1.87m room plates & 0.328m seams
  await page.evaluate(async () => {
    L.exitSquadCam(true, { silent: true });
    window.restoreUnits();
    L.toggleGlobalBuildingCutaway(true);
    const pk2 = S.units.find((u) => u && u.uid === 7);
    pk2.x = 12;
    pk2.y = 9;
    R._invalidateUnitWorldMatsEntry(pk2.uid);
    L.selectUnitById(pk2.uid, { forceCenter: false });
    select(pk2);
    S.hoverTile = null;
    R._activeMapPointerHover = false;
    focusCell(12.0, 9.2, 13.5, 0.08, 1.04);
    await frames(35);
  });
  const shot3Path = await shot(2);

  const perfOverview = await page.evaluate(async () => {
    L.toggleGlobalBuildingCutaway(false);
    window.restoreUnits();
    L.renderer.alignCamera3DToFront(S, true);
    await frames(30);
    const p95FrameMs = await frames(120);
    return { p95FrameMs };
  });

  const report = {
    ...geomAndGpuAudit,
    perfOverview,
    screenshots: [shot1Path, shot2Path, shot3Path],
    consoleErrors: errors
  };
  const reportPath = path.join(outDir, 'p05_cutaway_room_plates_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(report.viewport, [1920, 1080]);
  assert.equal(report.scenario, 'bakhmut');
  assert.ok(report.totalRoomsChecked >= 53, `Expected >= 53 rooms checked, got ${report.totalRoomsChecked}`);
  assert.ok(report.enterableRoomsChecked >= 18, `Expected >= 18 enterable rooms, got ${report.enterableRoomsChecked}`);
  assert.equal(report.plateOverhangOutsideFloorM, 0, 'plateOverhangOutsideFloorM must be 0');
  assert.ok(
    report.minParapetClearanceM >= 0.007,
    `minParapetClearanceM=${report.minParapetClearanceM} < 0.007 m`
  );
  assert.ok(
    report.maxInteriorPartitionTopY >= 0.326 && report.maxInteriorPartitionTopY <= 0.332,
    `maxInteriorPartitionTopY=${report.maxInteriorPartitionTopY} outside 0.326..0.332 m`
  );
  assert.ok(report.maxInteriorPartitionTopY < 0.342);
  assert.ok(report.interiorPartitionTrisCount > 0);
  assert.ok(report.measuredIndoorPlatePixels > 25000);
  assert.equal(report.clippedIndoorPlateEdgePixels, 0, 'clippedIndoorPlateEdgePixels must be 0');
  assert.equal(report.wallClippedPlatePixels, 0, 'wallClippedPlatePixels must be 0');
  for (const d of report.damagedStagesAudit) {
    assert.equal(d.wantCut, true, `Stage ${d.stage} occupied ruin must auto-cut cleanly`);
    assert.equal(d.damageStage, d.stage);
    assert.equal(d.activePlateUid, 6);
    assert.ok(Math.abs(d.plateY - 0.342) <= 0.005);
  }
  assert.ok(report.perfOverview.p95FrameMs <= 16.8, `p95FrameMs=${report.perfOverview.p95FrameMs} > 16.8`);

  console.log('[verify_p05_cutaway_floor_and_flush_room_plates_d3d11] PASS');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

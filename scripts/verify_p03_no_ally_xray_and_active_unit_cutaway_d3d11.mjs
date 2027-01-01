import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p03');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p03_01_active_tank_behind_sw_building_single_cut_d3d11.png',
  'p03_02_inactive_allies_behind_uncut_walls_zero_xray_d3d11.png',
  'p03_03_post_satellite_south_avenue_zero_cuts_d3d11.png'
];

async function run(browser, port) {
  const { page, wait, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(70, 20);

  const shot = async (idx) => {
    const filePath = path.join(outDir, shotNames[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  const envInfo = await page.evaluate(() => {
    const gl = R.gl;
    window.unit = (uid) => S.units.find((u) => u && u.uid === uid);
    window.snapshotUnits = () => JSON.parse(JSON.stringify(S.units));
    window.restoreUnits = (snap) => {
      S.units = JSON.parse(JSON.stringify(snap));
      for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
      R._unitMarches.clear();
      R._unitTurretSlew.clear();
      R._unitHullSlew.clear();
      R._unitRecoil.clear();
      R._fx3d.length = 0;
      R._resetAutoCuts?.();
      S.pendingCombat = null;
      S.hoverTile = null;
      R._overlaySig = '';
    };
    window.place = (uid, x, y) => {
      const u = unit(uid);
      u.x = x;
      u.y = y;
      R._invalidateUnitWorldMatsEntry?.(uid);
    };
    window.pick = (uid) => {
      L.selectUnitById(uid, { forceCenter: false });
      select(unit(uid));
    };
    window.setStandardOverview = () => {
      L.exitSquadCam?.(true, { silent: true });
      R.camera.bypassBoundsClamp = false;
      L.renderer.alignCamera3DToFront(S, true);
      S.hoverTile = null;
      R._activeMapPointerHover = false;
      draw();
    };
    window.blockIdAt = (x, y) => R.getBuildingCutRec(x, y)?.componentId ?? -1;
    // 6 central 5-story blocks: [0]=NW(4,5), [1]=NC(8,5), [2]=NE(12,5), [3]=SW(4,8), [4]=SC(8,8), [5]=SE(12,8)
    window.centralBlocks = [
      blockIdAt(4, 5), blockIdAt(8, 5), blockIdAt(12, 5),
      blockIdAt(4, 8), blockIdAt(8, 8), blockIdAt(12, 8)
    ];
    window.cutComponentIds = () =>
      R._buildingComponents.flatMap((b, i) => (b?.cells?.some((c) => c && c.wantCut) ? [i] : []));
    window.xrayTelemetry = () => ({
      occludedAllyDrawsCount: (R._lastOccludedAllyXrayDraws || 0) + (R._lastAllyWallSilhouetteDraws || 0),
      occludedSelectedDrawsCount: R._lastOccludedSelectedAllyXrayDraws || 0,
      rawOccludedAllyXrayDraws: R._lastOccludedAllyXrayDraws || 0,
      rawAllyWallSilhouetteDraws: R._lastAllyWallSilhouetteDraws || 0
    });

    window.__initUnitsSnap = snapshotUnits();
    const pTanks = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    const pAssaults = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const pApcs = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'apc');

    return {
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      centralBlocks: window.centralBlocks,
      tnk1Uid: pTanks[0]?.uid,
      tnk2Uid: pTanks[1]?.uid,
      ass1Uid: pAssaults[0]?.uid,
      ass2Uid: pAssaults[1]?.uid,
      apcUid: pApcs[0]?.uid
    };
  });

  console.log('[p03] Environment:', envInfo);
  assert.match(envInfo.gpu, /GTX 1080 Ti.*Direct3D11|D3D11/i);
  assert.deepEqual(envInfo.viewport, [1920, 1080]);
  assert.equal(envInfo.scenario, 'bakhmut');
  assert.equal(new Set(envInfo.centralBlocks).size, 6, 'Expected 6 distinct central 5-story blocks');

  const swBlockId = envInfo.centralBlocks[3]; // South-West 5-story block (x=1..5, y=8..9)
  const nwBlockId = envInfo.centralBlocks[0]; // North-West 5-story block (x=3..5, y=5..6)

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 1: ACTIVE ALLIED UNIT (ТНК-1 & ШТ-1) ACTING ON STREET [3, 7] DIRECTLY
  //         NORTH OF SOUTH-WEST 5-STORY BUILDING -> STRICTLY 1 BUILDING CUT!
  // ═══════════════════════════════════════════════════════════════════════════
  const activeCutAudit = await page.evaluate(async ({ tnk1Uid, tnk2Uid, ass1Uid, ass2Uid, apcUid, swBlockId, nwBlockId }) => {
    restoreUnits(window.__initUnitsSnap);
    setStandardOverview();

    // Place inactive allied units behind OTHER uncut 5-story buildings ([8, 7] & [12, 7])
    place(ass2Uid, 8, 7);
    place(tnk2Uid, 12, 7);
    place(apcUid, 8, 4);

    // 1A. Manual selection: ТНК-1 on street [3, 7] north of SW 5-story building
    place(tnk1Uid, 3, 7);
    R._unitFacingYaw.set(tnk1Uid, 0);
    R._unitLastHullYaw.set(tnk1Uid, 0);
    pick(tnk1Uid);
    await frames(12);
    const tnkManualCuts = cutComponentIds();
    const tnkManualCentralCuts = tnkManualCuts.filter((id) => centralBlocks.includes(id));
    const tnkManualXray = xrayTelemetry();

    // 1B. Auto-Battle firing: ТНК-1 at [3, 7] firing east along y=7 street at [5, 7] (street target, not in building)
    L._autoBattle.active = true;
    L._syncAutoBattleUiState?.();
    L.uiState.autoBattleActive = true;
    L.uiState.autoOrderUnitId = tnk1Uid;
    R.recordUnitFire(tnk1Uid, 3, 7, 6, 7, { spriteType: 'tnk', isTankCannon: true, team: 'player', warhead: 'kinetic' });
    await frames(6);
    const tnkAutoFireCuts = cutComponentIds();
    const tnkAutoFireCentralCuts = tnkAutoFireCuts.filter((id) => centralBlocks.includes(id));
    const tnkAutoFireXray = xrayTelemetry();

    L._autoBattle.active = false;
    L._syncAutoBattleUiState?.();
    L.uiState.autoBattleActive = false;
    L.uiState.autoOrderUnitId = null;
    R._resetAutoCuts?.();

    // 1C. ШТ-1 (assault squad) acting on street [3, 7] north of SW 5-story building
    place(tnk1Uid, 2, 12);
    place(ass1Uid, 3, 7);
    pick(ass1Uid);
    await frames(12);
    const assManualCuts = cutComponentIds();
    const assManualCentralCuts = assManualCuts.filter((id) => centralBlocks.includes(id));
    const assManualXray = xrayTelemetry();

    // 1D. Double-row max-t<0.95 check: ТНК-1 on northern street [4, 4] north of NW 5-story block (y=5..6) & SW block (y=8..9)
    //     Must cut STRICTLY <= 1 closest occluding building (NW block), NEVER 2 buildings!
    place(ass1Uid, 2, 12);
    place(tnk1Uid, 4, 4);
    pick(tnk1Uid);
    await frames(14);
    const northStreetCuts = cutComponentIds();
    const northStreetCentralCuts = northStreetCuts.filter((id) => centralBlocks.includes(id));

    // Re-stage Shot #1: ТНК-1 active on [3, 7] behind surgically cut SW 5-story building while all other 5 stand full height!
    place(tnk1Uid, 3, 7);
    R._unitFacingYaw.set(tnk1Uid, 0);
    R._unitLastHullYaw.set(tnk1Uid, 0);
    pick(tnk1Uid);
    await frames(14);
    const shot1Cuts = cutComponentIds();
    const uncutCentralCount = centralBlocks.filter((id) =>
      !shot1Cuts.includes(id) &&
      R._buildingComponents[id].cells.every((c) => !c.wantCut && c.currentCut === 0 && c.currentHeight === c.fullHeight)
    ).length;

    return {
      swBlockId,
      nwBlockId,
      tnkManualCuts,
      tnkManualCentralCuts,
      tnkManualXray,
      tnkAutoFireCuts,
      tnkAutoFireCentralCuts,
      tnkAutoFireXray,
      assManualCuts,
      assManualCentralCuts,
      assManualXray,
      northStreetCuts,
      northStreetCentralCuts,
      shot1Cuts,
      uncutCentralCount
    };
  }, { ...envInfo, swBlockId, nwBlockId });

  console.log('[p03] Test 1 (Active unit surgical cutaway):', activeCutAudit);
  await shot(0);

  assert.deepEqual(activeCutAudit.tnkManualCentralCuts, [swBlockId]);
  assert.deepEqual(activeCutAudit.tnkAutoFireCentralCuts, [swBlockId]);
  assert.deepEqual(activeCutAudit.assManualCentralCuts, [swBlockId]);
  assert.equal(activeCutAudit.uncutCentralCount, 5, 'Remaining 5 central 5-story buildings must stand at full height');
  assert.ok(activeCutAudit.northStreetCentralCuts.length <= 1, `Expected <= 1 cut building on northern street, got ${activeCutAudit.northStreetCentralCuts}`);
  assert.equal(activeCutAudit.tnkManualXray.occludedAllyDrawsCount, 0);
  assert.equal(activeCutAudit.tnkAutoFireXray.occludedAllyDrawsCount, 0);
  assert.equal(activeCutAudit.assManualXray.occludedAllyDrawsCount, 0);

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 2: ZERO X-RAY BLEED FOR ALLIED UNITS BEHIND UNCUT 5-STORY FACADES
  //         (WEBGL PIXEL-LEVEL DIFFERENTIAL AUDIT + TELEMETRY IN OVERVIEW & SQUADCAM)
  // ═══════════════════════════════════════════════════════════════════════════
  const xrayAudit = await page.evaluate(async ({ tnk1Uid, tnk2Uid, ass1Uid, ass2Uid, apcUid }) => {
    restoreUnits(window.__initUnitsSnap);
    setStandardOverview();

    // Select ТНК-1 out in the open on southern Main Street (6, 10) -> 0 cut buildings!
    place(tnk1Uid, 6, 10);
    pick(tnk1Uid);

    // Place 4 inactive allied units directly behind the uncut 5-story facades at [3,7], [8,7], [12,7]
    place(ass1Uid, 3, 7);
    place(ass2Uid, 8, 7);
    place(tnk2Uid, 12, 7);
    place(apcUid, 4, 7);
    await frames(14);

    const cutsWithHiddenAllies = cutComponentIds();
    const ovTel = xrayTelemetry();

    // Pixel-level WebGL facade comparison: sample upper wall facade pixels in front of [3,7], [8,7], [12,7]
    // WITH allies behind the walls vs WITHOUT allies behind the walls!
    const gl = R.gl;
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    R.render(S, L.uiState, 0, performance.now() * 0.001);
    const pxWith = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pxWith);

    // Compute screen sample rectangles on the upper concrete facade (worldY = 1.4m..2.8m) directly occluding [3,7], [8,7], [12,7]
    const samplePatches = [];
    for (const [gx, gy] of [[3, 7], [8, 7], [12, 7]]) {
      const wx = (gx + 0.5) * 2.0;
      const wz = (gy + 0.5) * 2.0;
      const pLo = R.camera.projectToScreen(wx, 0.45, wz, W, H, {});
      const pHi = R.camera.projectToScreen(wx, 1.45, wz, W, H, {});
      if (pLo?.visible && pHi?.visible) {
        const cx = Math.round((pLo.x + pHi.x) * 0.5);
        const cy = Math.round((pLo.y + pHi.y) * 0.5);
        samplePatches.push({
          gx, gy,
          x0: Math.max(10, cx - 22),
          x1: Math.min(W - 10, cx + 22),
          y0: Math.max(10, Math.min(pLo.y, pHi.y) | 0),
          y1: Math.min(H - 10, Math.max(pLo.y, pHi.y) | 0)
        });
      }
    }

    // Temporarily move those 4 hidden allies offscreen to rear corner & re-render identical frame
    place(ass1Uid, 0, 13);
    place(ass2Uid, 1, 13);
    place(tnk2Uid, 2, 13);
    place(apcUid, 3, 13);
    R.render(S, L.uiState, 0, performance.now() * 0.001);
    const pxWithout = new Uint8Array(W * H * 4);
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, pxWithout);

    let allyXrayPixelsOnWallFacade = 0;
    let totalFacadePixelsChecked = 0;
    for (const patch of samplePatches) {
      for (let sy = patch.y0; sy <= patch.y1; sy++) {
        const glY = (H - 1) - sy;
        for (let sx = patch.x0; sx <= patch.x1; sx++) {
          const idx = (glY * W + sx) * 4;
          totalFacadePixelsChecked++;
          const dR = Math.abs(pxWith[idx] - pxWithout[idx]);
          const dG = Math.abs(pxWith[idx + 1] - pxWithout[idx + 1]);
          const dB = Math.abs(pxWith[idx + 2] - pxWithout[idx + 2]);
          // Steel-blue X-ray bleed changes RGB by ~25..80 counts on concrete wall pixels
          if (dR + dG + dB > 4) {
            allyXrayPixelsOnWallFacade++;
          }
        }
      }
    }

    // Restore the 4 inactive allies behind the uncut 5-story buildings for Control Screenshot #2!
    place(ass1Uid, 3, 7);
    place(ass2Uid, 8, 7);
    place(tnk2Uid, 12, 7);
    place(apcUid, 4, 7);
    await frames(4);

    return {
      cutsWithHiddenAllies,
      ovTel,
      totalFacadePixelsChecked,
      allyXrayPixelsOnWallFacade
    };
  }, envInfo);

  console.log('[p03] Test 2 (Zero ally X-ray through uncut walls):', xrayAudit);
  await shot(1);

  assert.deepEqual(xrayAudit.cutsWithHiddenAllies, []);
  assert.equal(xrayAudit.ovTel.occludedAllyDrawsCount, 0);
  assert.equal(xrayAudit.ovTel.occludedSelectedDrawsCount, 0);
  assert.ok(xrayAudit.totalFacadePixelsChecked >= 200, 'Expected valid facade pixel patches over occluded allies');
  assert.equal(xrayAudit.allyXrayPixelsOnWallFacade, 0, `Expected 0 X-ray bleed pixels on uncut wall facades, got ${xrayAudit.allyXrayPixelsOnWallFacade}`);

  // Also check SquadCam mode: occluded friendly infantry behind cover/walls must emit 0 occludedAlly/occludedSelected draws!
  const squadCamXrayAudit = await page.evaluate(async ({ ass1Uid, ass2Uid }) => {
    place(ass1Uid, 6, 10);
    place(ass2Uid, 6, 7);
    pick(ass1Uid);
    L.enterSquadCam?.(ass1Uid, { instant: true });
    if (!R.isSquadCamActive()) R.enterSquadCam(S, ass1Uid, L.uiState);
    await frames(15);
    const sqTel = xrayTelemetry();
    L.exitSquadCam(true, { silent: true });
    await frames(12);
    return sqTel;
  }, envInfo);
  console.log('[p03] SquadCam X-ray check:', squadCamXrayAudit);
  assert.equal(squadCamXrayAudit.occludedAllyDrawsCount, 0);
  assert.equal(squadCamXrayAudit.occludedSelectedDrawsCount, 0);

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 3: POST-SATELLITE SCAN WITH SELECTED UNIT ON SOUTHERN AVENUE
  //         -> STRICTLY 0 OF 6 CENTRAL BUILDINGS CUT!
  // ═══════════════════════════════════════════════════════════════════════════
  const satAudit = await page.evaluate(async ({ tnk1Uid }) => {
    restoreUnits(window.__initUnitsSnap);
    setStandardOverview();
    // Select ТНК-1 on southern avenue (6, 10) in front of all 6 central 5-story buildings
    place(tnk1Uid, 6, 10);
    pick(tnk1Uid);
    await frames(10);

    const started = L.triggerSectorSatellitePulse();
    const scanCutCounts = [];
    while (R._satRevealWave?.shot && scanCutCounts.length < 450) {
      await new Promise(requestAnimationFrame);
      scanCutCounts.push(cutComponentIds().filter((id) => centralBlocks.includes(id)).length);
    }
    setStandardOverview();
    pick(tnk1Uid);
    await frames(12);

    const postScanCuts = cutComponentIds();
    const autoCutCentralBuildingsCount = postScanCuts.filter((id) => centralBlocks.includes(id)).length;
    const intactCentralBuildingsCount = centralBlocks.filter((id) =>
      R._buildingComponents[id].cells.every((c) => !c.wantCut && c.currentCut === 0 && c.currentHeight === c.fullHeight)
    ).length;

    return {
      started: Boolean(started),
      scanFrames: scanCutCounts.length,
      maxCutsDuringScan: scanCutCounts.length ? Math.max(...scanCutCounts) : 0,
      postScanCuts,
      autoCutCentralBuildingsCount,
      intactCentralBuildingsCount,
      xrayAfterSat: xrayTelemetry()
    };
  }, envInfo);

  console.log('[p03] Test 3 (Post-Satellite southern avenue 0/6 cuts):', satAudit);
  await shot(2);

  assert.equal(satAudit.started, true);
  assert.equal(satAudit.maxCutsDuringScan, 0);
  assert.equal(satAudit.autoCutCentralBuildingsCount, 0, 'Expected 0 of 6 central buildings cut after Satellite scan');
  assert.equal(satAudit.intactCentralBuildingsCount, 6, 'Expected all 6 central buildings standing intact after Satellite scan');
  assert.equal(satAudit.xrayAfterSat.occludedAllyDrawsCount, 0);

  // 120-frame D3D11 frame budget verification
  const p95FrameMs = await page.evaluate(async () => {
    await frames(20);
    return await frames(120);
  });
  console.log('[p03] 120-frame p95FrameMs:', p95FrameMs);

  const report = {
    ok: true,
    gpu: envInfo.gpu,
    viewport: envInfo.viewport,
    outDir,
    screenshots: shotNames.map((n) => path.join(outDir, n)),
    metrics: {
      activeUnitBehindSwBuildingCutsCount: activeCutAudit.tnkManualCentralCuts.length,
      activeUnitUncutCentralBuildingsCount: activeCutAudit.uncutCentralCount,
      occludedAllyDrawsCount: Math.max(
        activeCutAudit.tnkManualXray.occludedAllyDrawsCount,
        activeCutAudit.tnkAutoFireXray.occludedAllyDrawsCount,
        xrayAudit.ovTel.occludedAllyDrawsCount,
        squadCamXrayAudit.occludedAllyDrawsCount
      ),
      occludedSelectedDrawsCount: Math.max(
        activeCutAudit.tnkManualXray.occludedSelectedDrawsCount,
        xrayAudit.ovTel.occludedSelectedDrawsCount,
        squadCamXrayAudit.occludedSelectedDrawsCount
      ),
      allyXrayPixelsOnWallFacade: xrayAudit.allyXrayPixelsOnWallFacade,
      postSatelliteAutoCutCentralBuildingsCount: satAudit.autoCutCentralBuildingsCount,
      postSatelliteIntactCentralBuildingsCount: satAudit.intactCentralBuildingsCount,
      p95FrameMs
    },
    activeCutAudit,
    xrayAudit,
    squadCamXrayAudit,
    satAudit,
    errors
  };

  const reportPath = path.join(outDir, 'p03_audit_d3d11.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');

  assert.equal(report.metrics.activeUnitBehindSwBuildingCutsCount, 1);
  assert.equal(report.metrics.activeUnitUncutCentralBuildingsCount, 5);
  assert.equal(report.metrics.occludedAllyDrawsCount, 0);
  assert.equal(report.metrics.occludedSelectedDrawsCount, 0);
  assert.equal(report.metrics.allyXrayPixelsOnWallFacade, 0);
  assert.equal(report.metrics.postSatelliteAutoCutCentralBuildingsCount, 0);
  assert.equal(report.metrics.postSatelliteIntactCentralBuildingsCount, 6);
  assert.ok(report.metrics.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${report.metrics.p95FrameMs}`);
  assert.deepEqual(errors, []);

  console.log('[p03] PASS:', report.metrics);
  console.log('[p03] Report written to:', reportPath);
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl'] });
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

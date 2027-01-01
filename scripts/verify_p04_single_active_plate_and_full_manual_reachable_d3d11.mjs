import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p04');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p04_01_manual_stormtrooper_full_reachable_fan_zero_inactive_pads_d3d11.png',
  'p04_02_manual_sht1_cutaway_all_17_plates_zero_inactive_pads_d3d11.png',
  'p04_03_autobattle_live_march_single_sliding_plate_d3d11.png'
];

function inspectGroundAndReachable(live = false) {
  const gl = R.gl;
  const ovBuf = R.cache._map.get('ov:ground');
  const frame = R._lastActiveUnitWhiteFrame;
  const ovData = live
    ? R._lastGroundOverlayVertsSnapshot
    : (ovBuf?.count ? new Float32Array(ovBuf.count * 11) : null);
  if (!live && ovBuf?.count && ovData) {
    gl.bindBuffer(gl.ARRAY_BUFFER, ovBuf.buf);
    gl.getBufferSubData(gl.ARRAY_BUFFER, 0, ovData);
  }

  const allies = S.units.filter(
    (u) => u && u.team === 'player' && u.alive && u.embarkedInId == null && u.typeId !== 'hq_bunker'
  );
  let activeSelectedPlatesCount = 0;
  let inactiveAlliedPlatesCount = 0;
  let autobattleOrphanTargetPlatesCount = 0;
  let activeCellFillAlpha = 0;
  let whiteQuads = 0;
  let blueCyanVertices = 0;
  let activeCenterWx = null;
  let activeCenterWz = null;
  let centerErrorM = null;
  let activePlateY = null;

  if (ovData && ovBuf && ovData.length === ovBuf.count * 11) {
    const actU = allies.find((u) => u.uid === frame?.uid);
    const march = actU ? R._unitMarches.get(actU.uid) : null;
    let expX = march ? march.curWx : (actU ? 2 * actU.x + 1 : NaN);
    let expZ = march ? march.curWz : (actU ? 2 * actU.y + 1 : NaN);
    if (march?.storyPlan?.valid && !march.isVeh && !march.isSwap) {
      const pts = march.path;
      const legs = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
      let fraction = Math.min(1, march.elapsed / march.durationMs);
      if (march.chassis === 'foot') {
        const signal = Math.min(.12, Math.max(.04, 120 / Math.max(450, march.durationMs)));
        const u = Math.max(0, (fraction - signal) / (1 - signal));
        fraction = 3 * u * u - 2 * u * u * u;
      }
      let remaining = fraction * legs.reduce((a, b) => a + b, 0);
      for (let i = 0; i < legs.length; i++) {
        const t = Math.min(1, remaining / (legs[i] || 1));
        expX = 1 + 2 * ((1 - t) * pts[i].x + t * pts[i + 1].x);
        expZ = 1 + 2 * ((1 - t) * pts[i].y + t * pts[i + 1].y);
        remaining -= legs[i];
        if (remaining <= 0) break;
      }
    }
    let matchedActiveFillSegs = 0;
    let unionMinX = Infinity, unionMaxX = -Infinity;
    let unionMinZ = Infinity, unionMaxZ = -Infinity;
    let sampleFillAlpha = 0, sampleFillY = null;

    for (let i = 0; i < ovData.length; i += 66) {
      const a = ovData[i + 10];
      if (Math.abs(a - 0.96) < 1e-5 && ovData[i + 6] > 0.95) {
        whiteQuads++;
        for (let j = i; j < i + 66; j += 11) {
          if (ovData[j + 8] > ovData[j + 7] + 1e-4) blueCyanVertices++;
        }
        continue;
      }
      const qMinX = Math.min(ovData[i], ovData[i + 22]);
      const qMaxX = Math.max(ovData[i], ovData[i + 22]);
      const qMinZ = Math.min(ovData[i + 2], ovData[i + 24]);
      const qMaxZ = Math.max(ovData[i + 2], ovData[i + 24]);
      const spanX = qMaxX - qMinX;
      const spanZ = qMaxZ - qMinZ;
      if (spanX < 0.05 || spanZ < 0.05 || spanX > 1.872 || spanZ > 1.872) continue;
      if (ovData[i + 8] > ovData[i + 7] + 1e-4) blueCyanVertices++;
      if (Math.abs(a - 0.14) < 1e-4 && Math.abs(spanX - 1.87) < 1e-3 && Math.abs(spanZ - 1.87) < 1e-3) {
        autobattleOrphanTargetPlatesCount++;
        continue;
      }
      if (a >= 0.05 && a <= 0.13) {
        inactiveAlliedPlatesCount++;
        continue;
      }
      if (a >= 0.16 && a <= 0.19) {
        const insideActiveEnvelope = Boolean(
          actU &&
          Number.isFinite(expX) &&
          qMinX >= expX - 0.9365 &&
          qMaxX <= expX + 0.9365 &&
          qMinZ >= expZ - 0.9365 &&
          qMaxZ <= expZ + 0.9365
        );
        if (insideActiveEnvelope) {
          matchedActiveFillSegs++;
          unionMinX = Math.min(unionMinX, qMinX);
          unionMaxX = Math.max(unionMaxX, qMaxX);
          unionMinZ = Math.min(unionMinZ, qMinZ);
          unionMaxZ = Math.max(unionMaxZ, qMaxZ);
          sampleFillAlpha = +a.toFixed(4);
          sampleFillY = ovData[i + 1];
        } else {
          inactiveAlliedPlatesCount++;
        }
      }
    }
    if (matchedActiveFillSegs > 0 && actU) {
      const cx = frame?.splitOrClipped ? frame.plateX : (unionMinX + unionMaxX) * 0.5;
      const cz = frame?.splitOrClipped ? frame.plateZ : (unionMinZ + unionMaxZ) * 0.5;
      centerErrorM = Math.hypot(cx - expX, cz - expZ);
      if (centerErrorM < 1e-3) {
        activeSelectedPlatesCount = 1;
        activeCellFillAlpha = sampleFillAlpha;
        activeCenterWx = cx;
        activeCenterWz = cz;
        activePlateY = frame?.plateY ?? sampleFillY;
      } else {
        inactiveAlliedPlatesCount++;
      }
    }
  }

  let coreValidMoveTilesCount = 0;
  let renderedReachablePlatesCount = R._lastSmokedMoveTilesRendered || 0;
  let vboReachableFillPlatesCount = 0;
  let missingCoreCells = [];
  let extraRenderedCells = [];

  if (!live && window.UM && !R._suspendOrders && S.activeTeam === 'player' && !L.uiState.aiRunning) {
    const sel = S.units.find((u) => u && u.uid === S.selectedUnitId);
    if (sel && sel.alive && sel.team === 'player') {
      const opts = window.UM.getMovementOptions(S, sel);
      const coreList = [...(opts.moves || []), ...(opts.swaps || [])];
      const coreSet = new Set(coreList.map((m) => `${m.x},${m.y}`));
      coreValidMoveTilesCount = coreSet.size;

      const gridBuf = R.cache._map.get('terrain:grid');
      const gData = gridBuf?.count ? new Float32Array(gridBuf.count * 11) : new Float32Array(0);
      if (gridBuf?.count) {
        gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf.buf);
        gl.getBufferSubData(gl.ARRAY_BUFFER, 0, gData);
      }
      const renderedSet = new Set();
      for (let i = 0; i + 65 < gData.length; i += 66) {
        for (let j = i; j < i + 66; j += 11) {
          if (gData[j + 8] > gData[j + 7] + 1e-4) blueCyanVertices++;
        }
        // Standard emitMovePlate inner fill quad has alpha = 0.145 and span 1.79 m (or >= 1.25 m when curb-clipped against high perimeter curbs)
        const sx = Math.abs(gData[i + 22] - gData[i]);
        const sz = Math.abs(gData[i + 24] - gData[i + 2]);
        const al = gData[i + 10];
        if (sx >= 1.25 && sx <= 1.792 && sz >= 1.25 && sz <= 1.792 && Math.abs(al - 0.145) < 5e-3) {
          const midX = 0.5 * (gData[i] + gData[i + 22]);
          const midZ = 0.5 * (gData[i + 2] + gData[i + 24]);
          const gx = Math.floor(midX / 2.0);
          const gy = Math.floor(midZ / 2.0);
          renderedSet.add(`${gx},${gy}`);
        }
      }
      vboReachableFillPlatesCount = renderedSet.size;
      missingCoreCells = [...coreSet].filter((k) => !renderedSet.has(k));
      extraRenderedCells = [...renderedSet].filter((k) => !coreSet.has(k));
    }
  }

  return {
    uid: frame?.uid ?? null,
    activeSelectedPlatesCount,
    inactiveAlliedPlatesCount,
    autobattleOrphanTargetPlatesCount,
    activeCellFillAlpha,
    whiteQuads,
    blueCyanVertices,
    activeCenterWx,
    activeCenterWz,
    centerErrorM,
    activePlateY,
    coreValidMoveTilesCount,
    renderedReachablePlatesCount,
    vboReachableFillPlatesCount,
    missingCoreCells,
    extraRenderedCells
  };
}

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(40, 20);

  await page.evaluate(async () => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    window.UM = (await import('/src/core/units.js' + ver)).UnitManager;
  });
  await page.evaluate('window.inspectGroundAndReachable = ' + inspectGroundAndReachable.toString());

  const shot = async (idx) => {
    const filePath = path.join(outDir, shotNames[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  const envInfo = await page.evaluate(() => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const allies = S.units
      .filter((u) => u && u.team === 'player' && u.alive && u.embarkedInId == null && u.typeId !== 'hq_bunker')
      .map((u) => ({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, ap: u.ap }));
    return {
      gpu: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '',
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      startingAlliesCount: allies.length,
      startingAllies: allies
    };
  });

  assert.match(envInfo.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(envInfo.viewport, [1920, 1080]);
  assert.equal(envInfo.scenario, 'bakhmut');
  assert.equal(envInfo.startingAlliesCount, 13, 'Expected all 13 starting allied units on Bakhmut');

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) MANUAL MODE AUDIT ACROSS ALL 13 STARTING ALLIED UNITS + STICKY WEAPON RE-CLICK
  // ═══════════════════════════════════════════════════════════════════════════
  const manualUnitsAudit = [];
  for (const ally of envInfo.startingAllies) {
    const cardSelector = `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${ally.uid}"]`;
    const hasCard = await page.locator(cardSelector).count();
    if (hasCard > 0) {
      await page.click(cardSelector);
      await page.mouse.move(40, 20);
    } else {
      await page.evaluate((uid) => L.selectUnitById(uid, { fromSquadStrip: true }), ally.uid);
    }
    const unitRes = await page.evaluate(async (uid) => {
      S.hoverTile = null;
      R._activeMapPointerHover = false;
      await frames(6);
      draw();
      const res = window.inspectGroundAndReachable(false);
      const u = S.units.find((x) => x && x.uid === uid);
      return {
        uid,
        typeId: u?.typeId,
        pos: [u?.x, u?.y],
        selectedUid: S.selectedUnitId,
        ...res
      };
    }, ally.uid);
    manualUnitsAudit.push(unitRes);
  }

  // Verify sticky weapon-slot re-click on ШТ-1 (arming grenade, then clicking ШТ-1 card again restores 100% move fan)
  const stickyWeaponRecheck = await page.evaluate(async () => {
    L.selectUnitById(3, { fromSquadStrip: true });
    await frames(3);
    L.setAssaultWeaponMode('grenade');
    draw();
    const armedPlates = R._lastSmokedMoveTilesRendered || 0;
    document.querySelector('#hud6a-squad-strip .hud6a-sq-tile[data-uid="3"]')?.click();
    S.hoverTile = null;
    R._activeMapPointerHover = false;
    await frames(4);
    draw();
    const restored = window.inspectGroundAndReachable(false);
    return { armedPlates, restored };
  });

  // Isolated GPU pixel palette check (0 blue-cyan pixels in both terrain:grid and ov:ground)
  const plateColors = await page.evaluate(() => {
    L.selectUnitById(4, { forceCenter: false });
    S.hoverTile = null;
    R._activeMapPointerHover = false;
    focusCell(9.5, 11.0, 21.5, 0, 1.02);
    const gl = R.gl, original = gl.drawArrays, results = {};
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
    gl.drawArrays = function (...args) {
      const buf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      const key = ['terrain:grid', 'ov:ground'].find((k) => R.cache._map.get(k)?.buf === buf);
      if (!key) return original.apply(gl, args);
      const clear = gl.getParameter(gl.COLOR_CLEAR_VALUE);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.clearColor(...clear);
      original.apply(gl, args);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let measured = 0, blueCyanPixels = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] || px[i + 1] || px[i + 2]) measured++;
        if (px[i + 2] > px[i + 1]) blueCyanPixels++;
      }
      results[key] = { measured, blueCyanPixels };
    };
    try { draw(); } finally { gl.drawArrays = original; }
    draw();
    return results;
  });

  // Shot 1: Manual selection of ШТ-2 ([10, 10]) with full 18/18 reachable fan & 0 pads under all 12 other allies
  await page.evaluate(async () => {
    L.toggleGlobalBuildingCutaway(false);
    L.selectUnitById(4, { forceCenter: false });
    S.hoverTile = null;
    R._activeMapPointerHover = false;
    focusCell(9.5, 11.0, 21.5, 0, 1.02);
    await frames(25);
  });
  const shot1Path = await shot(0);

  // Shot 2: Manual selection of ШТ-1 ([2, 10]) with СРЕЗ ON showing all 17/17 plates (including 2 indoor rooms) & 0 pads on nearby allies
  await page.evaluate(async () => {
    L.toggleGlobalBuildingCutaway(true);
    L.selectUnitById(3, { forceCenter: false });
    S.hoverTile = null;
    R._activeMapPointerHover = false;
    focusCell(3.8, 10.8, 18.5, 0, 1.02);
    await frames(40);
  });
  const shot2Path = await shot(1);
  await page.evaluate(async () => {
    L.toggleGlobalBuildingCutaway(false);
    L.renderer.alignCamera3DToFront(S, true);
    L.selectUnitById(4, { forceCenter: false });
    await frames(35);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) LIVE 500-FRAME AUTOBATTLE AUDIT + MID-MARCH SCREENSHOT + ENEMY TURN CHECK
  // ═══════════════════════════════════════════════════════════════════════════
  const [autoBattleStats, shot3Path] = await Promise.all([
    page.evaluate(async () => {
      const original = R.render, bind = R._bindPbrAttribs, gl = R.gl, drawArrays = gl.drawArrays;
      const stats = {
        frames: 0,
        playerTurnFrames: 0,
        enemyTurnFrames: 0,
        movingFrames: 0,
        maxSimultaneousPlatesInAutobattle: 0,
        inactiveAlliedPlatesCount: 0,
        autobattleOrphanTargetPlatesCount: 0,
        reachableCarpetFlickerFramesCount: 0,
        enemyTurnAlliedPlatesCount: 0,
        missingActiveFramesCount: 0,
        minActiveFillAlpha: 1,
        maxActiveFillAlpha: 0,
        maxMarchPlateCenterErrorM: 0,
        maxMarchPlateStepYM: 0,
        blueCyanVertices: 0,
        distinctActingUnits: []
      };
      let binding = null, groundDrawn = false, gridDrawn = false;
      let prevMarchUid = null, prevMarchPlateY = null;

      R._bindPbrAttribs = function (shader, buf) {
        binding = buf;
        return bind.apply(this, arguments);
      };
      gl.drawArrays = function (mode, first, count) {
        if (count && binding) {
          if (binding === R.cache._map.get('ov:ground')) groundDrawn = true;
          if (binding === R.cache._map.get('terrain:grid')) gridDrawn = true;
        }
        return drawArrays.apply(this, arguments);
      };
      R.render = function () {
        groundDrawn = false;
        gridDrawn = false;
        binding = null;
        const result = original.apply(this, arguments);
        if (!L.uiState.autoBattleActive || stats.frames >= 500) return result;
        const p = window.inspectGroundAndReachable(true);
        stats.frames++;
        if (gridDrawn) stats.reachableCarpetFlickerFramesCount++;
        stats.inactiveAlliedPlatesCount += p.inactiveAlliedPlatesCount;
        stats.autobattleOrphanTargetPlatesCount += p.autobattleOrphanTargetPlatesCount;
        stats.blueCyanVertices += p.blueCyanVertices;

        const simPlates =
          p.activeSelectedPlatesCount + p.inactiveAlliedPlatesCount + p.autobattleOrphanTargetPlatesCount;
        if (simPlates > stats.maxSimultaneousPlatesInAutobattle) {
          stats.maxSimultaneousPlatesInAutobattle = simPlates;
        }

        const isPlayerTurn = S.activeTeam === 'player' && !L.uiState.aiRunning && !S.over;
        if (isPlayerTurn) {
          stats.playerTurnFrames++;
          const expectedWhite = R._lastActiveUnitWhiteFrame?.splitOrClipped
            ? R._lastActiveUnitWhiteFrame.expectedWhiteQuads
            : 12;
          if (
            !groundDrawn ||
            p.activeSelectedPlatesCount !== 1 ||
            p.whiteQuads !== expectedWhite ||
            p.activeCellFillAlpha < 0.16 ||
            p.activeCellFillAlpha > 0.19
          ) {
            stats.missingActiveFramesCount++;
          } else {
            stats.minActiveFillAlpha = Math.min(stats.minActiveFillAlpha, p.activeCellFillAlpha);
            stats.maxActiveFillAlpha = Math.max(stats.maxActiveFillAlpha, p.activeCellFillAlpha);
          }
          if (p.uid != null && !stats.distinctActingUnits.includes(p.uid)) {
            stats.distinctActingUnits.push(p.uid);
          }
          const march = p.uid != null ? R._unitMarches.get(p.uid) : null;
          if (march && p.activeCenterWx != null && p.activeCenterWz != null) {
            stats.movingFrames++;
            const errM = p.centerErrorM;
            if (errM > stats.maxMarchPlateCenterErrorM) {
              stats.maxMarchPlateCenterErrorM = +errM.toFixed(5);
            }
            if (prevMarchUid === p.uid && prevMarchPlateY != null && p.activePlateY != null) {
              const dy = Math.abs(p.activePlateY - prevMarchPlateY);
              if (dy > stats.maxMarchPlateStepYM) stats.maxMarchPlateStepYM = +dy.toFixed(5);
            }
            prevMarchUid = p.uid;
            prevMarchPlateY = p.activePlateY;
          } else {
            prevMarchUid = null;
            prevMarchPlateY = null;
          }
        } else {
          stats.enemyTurnFrames++;
          stats.enemyTurnAlliedPlatesCount += p.activeSelectedPlatesCount + p.inactiveAlliedPlatesCount;
          prevMarchUid = null;
          prevMarchPlateY = null;
        }
        window.__p04AutoFrame = stats.frames;
        return result;
      };

      try {
        window.__p04AutoFrame = 0;
        L.setAutoBattleSpeed(2);
        L.toggleAutoBattleMode('overview');
        stats.p95FrameMs = await frames(500);
        if (stats.frames < 500) await frames(15);
        stats.ordersExecuted = (L._autoBattleTelemetry?.orders || []).map((o) => o.type);
      } finally {
        R.render = original;
        R._bindPbrAttribs = bind;
        gl.drawArrays = drawArrays;
        L.stopAutoBattleWithCleanReturn();
      }
      return stats;
    }),
    page
      .waitForFunction(
        () => {
          if (
            !(window.__p04AutoFrame >= 120 &&
              window.R?._unitMarches?.size > 0 &&
              window.S?.activeTeam === 'player' &&
              !window.L?.uiState?.aiRunning)
          ) {
            return window.__p04AutoFrame >= 460;
          }
          const f = window.R?._lastActiveUnitWhiteFrame;
          if (!f?.active || !window.R._unitMarches.has(f.uid)) return false;
          const m = window.R._unitMarches.get(f.uid);
          const distM = Math.hypot(m.curWx - (2 * m.fromX + 1), m.curWz - (2 * m.fromY + 1));
          if (distM < 0.35) return false;
          const scr = window.project(m.curWx, f.plateY ?? 0.06, m.curWz);
          return scr && scr[0] >= 360 && scr[0] <= 1560 && scr[1] >= 240 && scr[1] <= 840;
        }
      )
      .then(() => shot(2))
  ]);

  // Explicit ХОД ПРОТИВНИКА check (0 plates under our standing troops)
  const enemyPhaseAudit = await page.evaluate(async () => {
    const prevActiveTeam = S.activeTeam;
    const prevAiRunning = L.uiState.aiRunning;
    S.activeTeam = 'enemy';
    L.uiState.aiRunning = true;
    R._overlaySig = '';
    R._flatLinesForceRefresh = true;
    draw();
    const snap = window.inspectGroundAndReachable(true);
    const gridCount = R.cache._map.get('terrain:grid')?.count || 0;
    S.activeTeam = prevActiveTeam;
    L.uiState.aiRunning = prevAiRunning;
    R._overlaySig = '';
    R._flatLinesForceRefresh = true;
    draw();
    return {
      activeSelectedPlatesCount: snap.activeSelectedPlatesCount,
      inactiveAlliedPlatesCount: snap.inactiveAlliedPlatesCount,
      whiteQuads: snap.whiteQuads,
      terrainGridVertCount: gridCount
    };
  });

  const report = {
    envInfo,
    manualUnitsAudit,
    stickyWeaponRecheck,
    plateColors,
    autoBattleStats,
    enemyPhaseAudit,
    screenshots: [shot1Path, shot2Path, shot3Path],
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'p04_tactical_plates_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(
    'Manual 13/13 summary:',
    manualUnitsAudit.map(
      (u) => `${u.typeId}#${u.uid}:${u.renderedReachablePlatesCount}/${u.coreValidMoveTilesCount}(inact=${u.inactiveAlliedPlatesCount})`
    ).join(', ')
  );
  console.log('AutoBattle 500 frames:', autoBattleStats);
  console.log('Enemy phase audit:', enemyPhaseAudit);

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.equal(manualUnitsAudit.length, 13);
  for (const u of manualUnitsAudit) {
    assert.equal(u.selectedUid, u.uid, `Unit ${u.uid} (${u.typeId}) failed to select`);
    assert.ok(u.coreValidMoveTilesCount > 0, `Unit ${u.uid} (${u.typeId}) must have > 0 core move tiles`);
    assert.equal(
      u.renderedReachablePlatesCount,
      u.coreValidMoveTilesCount,
      `Unit ${u.uid} (${u.typeId}) renderedReachablePlatesCount=${u.renderedReachablePlatesCount} !== coreValidMoveTilesCount=${u.coreValidMoveTilesCount}`
    );
    assert.equal(
      u.vboReachableFillPlatesCount,
      u.coreValidMoveTilesCount,
      `Unit ${u.uid} (${u.typeId}) VBO 1.87x1.87 fill plates=${u.vboReachableFillPlatesCount} !== core=${u.coreValidMoveTilesCount}`
    );
    assert.deepEqual(u.missingCoreCells, [], `Unit ${u.uid} (${u.typeId}) missing core cells: ${u.missingCoreCells}`);
    assert.deepEqual(u.extraRenderedCells, [], `Unit ${u.uid} (${u.typeId}) extra non-core cells: ${u.extraRenderedCells}`);
    assert.equal(u.activeSelectedPlatesCount, 1, `Unit ${u.uid} (${u.typeId}) must have strictly 1 active plate`);
    assert.equal(u.inactiveAlliedPlatesCount, 0, `Unit ${u.uid} (${u.typeId}) must have 0 inactive allied plates`);
    assert.equal(u.autobattleOrphanTargetPlatesCount, 0);
    assert.equal(u.whiteQuads, 12);
    assert.ok(u.activeCellFillAlpha >= 0.16 && u.activeCellFillAlpha <= 0.19);
    assert.equal(u.blueCyanVertices, 0);
  }

  assert.equal(stickyWeaponRecheck.armedPlates, 0);
  assert.equal(
    stickyWeaponRecheck.restored.renderedReachablePlatesCount,
    stickyWeaponRecheck.restored.coreValidMoveTilesCount
  );
  assert.ok(stickyWeaponRecheck.restored.coreValidMoveTilesCount > 0);

  assert.ok(plateColors['terrain:grid'].measured > 10000);
  assert.ok(plateColors['ov:ground'].measured > 1500);
  assert.equal(plateColors['terrain:grid'].blueCyanPixels, 0);
  assert.equal(plateColors['ov:ground'].blueCyanPixels, 0);

  assert.equal(autoBattleStats.frames, 500);
  assert.equal(autoBattleStats.maxSimultaneousPlatesInAutobattle, 1);
  assert.equal(autoBattleStats.inactiveAlliedPlatesCount, 0);
  assert.equal(autoBattleStats.autobattleOrphanTargetPlatesCount, 0);
  assert.equal(autoBattleStats.reachableCarpetFlickerFramesCount, 0);
  assert.equal(autoBattleStats.enemyTurnAlliedPlatesCount, 0);
  assert.equal(autoBattleStats.missingActiveFramesCount, 0);
  assert.equal(autoBattleStats.blueCyanVertices, 0);
  assert.ok(autoBattleStats.movingFrames > 0, 'Expected moving frames during 500 AutoBattle frames');
  assert.ok(autoBattleStats.distinctActingUnits.length >= 2, 'Expected >= 2 acting allied units in AutoBattle');
  assert.ok(autoBattleStats.maxMarchPlateCenterErrorM <= 0.01, `Plate center lag=${autoBattleStats.maxMarchPlateCenterErrorM}m`);
  assert.ok(autoBattleStats.minActiveFillAlpha >= 0.16 && autoBattleStats.maxActiveFillAlpha <= 0.19);
  assert.ok(autoBattleStats.p95FrameMs <= 16.8, `p95FrameMs=${autoBattleStats.p95FrameMs} > 16.8`);

  assert.equal(enemyPhaseAudit.activeSelectedPlatesCount, 0);
  assert.equal(enemyPhaseAudit.inactiveAlliedPlatesCount, 0);
  assert.equal(enemyPhaseAudit.whiteQuads, 0);
  assert.equal(enemyPhaseAudit.terrainGridVertCount, 0);

  console.log('[verify_p04_single_active_plate_and_full_manual_reachable_d3d11] PASS');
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.resolve('tmp_step4_verify');
fs.mkdirSync(outDir, { recursive: true });

const SHOTS = [
  'step4_01_uav_moving_in_ruined_block_plate_flush_on_ground_1080p.png',
  'step4_02_pk1_mid_doorway_threshold_zero_floating_shelf_1080p.png',
  'step4_03_infantry_entering_building_pre_and_mid_cutaway_grounded_1080p.png',
  'step4_04_tactics_infantry_and_uav_reachable_fan_in_blocks_and_ruins_1080p.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(18, 18);

  const saveShot = async (idx) => {
    const filePath = path.join(outDir, SHOTS[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  // Measure baseline 60 Hz Overview p95FrameMs before installing deterministic 60 Hz stepping harness
  const envAndPerf = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    await frames(25);
    const p95FrameMs = await frames(120);
    return { gpu, p95FrameMs };
  });

  // Install deterministic 60 Hz frame stepper & ground/wall plate geometry auditors
  await page.evaluate(async () => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    window.UM = (await import('/src/core/units.js' + ver)).UnitManager;

    window.__initUnitsSnap = JSON.parse(JSON.stringify(S.units));
    window.__initGridSnap = S.grid.map((row) => row.map((t) => ({ ...t })));

    const view = L.renderer;
    const origViewRender = view.render.bind(view);
    const origR3dRender = R.render.bind(R);
    view.render = () => {};
    let simTime = performance.now() / 1000;
    R.render = (s, ui) => origR3dRender(s, ui, 1000 / 60, (simTime += 1 / 60));

    window.tick60 = () => {
      view._lastFrameMs = performance.now() - 1000 / 60;
      origViewRender(S, L.uiState);
    };

    window.setCam = (x, z, dist, pitch = 0.78, yaw = 0) => {
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.targetX = c.goalX = x;
      c.targetY = c.goalY = 0.25;
      c.targetZ = c.goalZ = z;
      c.distance = c.goalDistance = c.userCameraDistance = dist;
      c.pitch = c.goalPitch = pitch;
      c.yaw = c.goalYaw = yaw;
      c.snapToGoal(1920, 1080);
      tick60();
    };

    window.resetScene = () => {
      S.units = JSON.parse(JSON.stringify(window.__initUnitsSnap));
      for (let y = 0; y < S.height; y++) {
        for (let x = 0; x < S.width; x++) Object.assign(S.grid[y][x], window.__initGridSnap[y][x]);
      }
      R._unitMarches.clear();
      R._activeLaunchingFpvUids?.clear?.();
      for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
      S.pendingCombat = null;
      S.hoverTile = null;
      R._activeMapPointerHover = false;
      L.toggleGlobalBuildingCutaway(false);
      R.resetBuildingCutawayImmediate();
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
      for (let i = 0; i < 6; i++) tick60();
    };

    window.parkOthers = (keepUids) => {
      const keep = new Set(keepUids);
      let slot = 0;
      for (const u of S.units) {
        if (!u || !u.alive) continue;
        if (u.team === 'enemy') {
          u.spotted = false;
          if (u.concealedFor) u.concealedFor.player = true;
          if (S.fog?.player?.[u.y]) S.fog.player[u.y][u.x] = 1;
          continue;
        }
        if (keep.has(u.uid) || u.typeId === 'hq_bunker') continue;
        u.x = slot % 7;
        u.y = 13;
        slot++;
        R._invalidateUnitWorldMatsEntry?.(u.uid);
      }
    };

    window.pickUnit = (uid) => {
      const u = S.units.find((x) => x && x.uid === uid);
      if (u) {
        u.ap = Math.max(4, u.maxAp || 4);
        if ('moveAp' in u) u.moveAp = Math.max(3, u.maxMoveAp || 3);
        u.acted = false;
        u.moved = false;
      }
      L.selectUnitById(uid, { forceCenter: false });
      R.clearOverviewFollowUnit?.();
      R.cancelSmoothOverviewGlide?.();
      S.hoverTile = null;
      R._activeMapPointerHover = false;
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
      tick60();
    };

    // Independent outdoor walkable 1st-tier mesh surface height (including real [0.0135..0.022m] street camber)
    window.trueOutdoorMeshSurfaceY = (wx, wz) => {
      const base = R.sampleWalkableBootFloorY(S, wx, wz, -1, -1);
      if (Math.abs(base - 0.018) < 1e-4 && typeof R._sampleGroundY === 'function') {
        const raw = R._sampleGroundY(wx, wz);
        if (Number.isFinite(raw)) return Math.max(0.0135, Math.min(0.022, raw));
      }
      return base;
    };

    // Collect 1st-floor solid masonry building wall boxes (`wallBounds`) across all playable blocks
    window.getPlayableWallBoxes = () =>
      R._buildings
        .filter((b) => b && !b.isOutskirts && !b.isForestSector && b.wallBounds)
        .map((b) => ({ gx: b.gx, gy: b.gy, box: b.wallBounds, floorBounds: b.floorBounds, wx: b.wx, wz: b.wz }));

    // Audit every active plate vertex in `ov:ground` (`_lastGroundOverlayVertsSnapshot`)
    window.auditActivePlateFrame = (uid, opts = {}) => {
      const { allowRoomCells = null } = opts;
      const v = R._lastGroundOverlayVertsSnapshot;
      const f = R._lastActiveUnitWhiteFrame;
      if (!v || !v.length || !f || f.uid !== uid) {
        throw new Error(`Missing active plate for uid=${uid} (frameUid=${f?.uid}, len=${v?.length || 0})`);
      }
      const wallBoxes = window.getPlayableWallBoxes();
      let maxGroundGapM = 0;
      let maxWallPenM = 0;
      let maxRoomFloorOverhangM = 0;
      let droneLeak = false;
      let roofSnap = false;
      let floatingOutdoorShelf = false;
      let activeVertsChecked = 0;

      // Also check crew/soldier live boot floor height at the active unit's tracked soldiers
      const trackSlots = R._liveSoldierWorldTrack?.get?.(uid)?.slots?.filter((s) => s && s.valid) || [];

      for (let i = 0; i < v.length; i += 11) {
        const a = v[i + 10];
        const isActiveVert = Math.abs(a - 0.175) < 1e-3 || (Math.abs(a - 0.96) < 1e-3 && v[i + 6] > 0.92);
        if (!isActiveVert) continue;
        const vx = v[i], vy = v[i + 1], vz = v[i + 2];
        // Ignore unrelated reticles if any exist outside the active plate envelope
        if (Math.abs(vx - f.plateX) > f.halfW + 0.05 || Math.abs(vz - f.plateZ) > f.halfD + 0.05) continue;
        activeVertsChecked++;

        if (vy > 0.38) {
          droneLeak = true;
          roofSnap = true;
        }

        const cGx = Math.floor(vx / 2);
        const cGy = Math.floor(vz / 2);
        const cellKey = `${cGx},${cGy}`;
        const inAllowedRoom = allowRoomCells && allowRoomCells.has(cellKey) && Boolean(R._footRoom(S, cGx, cGy));

        if (inAllowedRoom) {
          const roomGap = Math.abs(vy - 0.32);
          if (roomGap > maxGroundGapM) maxGroundGapM = roomGap;
          const px0 = 2 * cGx + 0.065, px1 = 2 * (cGx + 1) - 0.065;
          const pz0 = 2 * cGy + 0.065, pz1 = 2 * (cGy + 1) - 0.065;
          const over = Math.max(0, px0 - vx, vx - px1, pz0 - vz, vz - pz1);
          if (over > maxRoomFloorOverhangM) maxRoomFloorOverhangM = over;
        } else {
          // Vertex is outdoors: must sit flush on outdoor walkable floor (`<= 0.030 m`) and NEVER at room height (`0.342 m`)!
          const outFloorY = window.trueOutdoorMeshSurfaceY(vx, vz);
          const gap = Math.abs(vy - outFloorY);
          if (gap > maxGroundGapM) maxGroundGapM = gap;
          if (vy > outFloorY + 0.030) {
            floatingOutdoorShelf = true;
          }
          // Check horizontal penetration into every non-entered 1st-floor solid building wall box
          for (const wb of wallBoxes) {
            if (allowRoomCells && allowRoomCells.has(`${wb.gx},${wb.gy}`)) continue;
            const b = wb.box;
            if (vx > b[0] + 1e-3 && vx < b[3] - 1e-3 && vz > b[2] + 1e-3 && vz < b[5] - 1e-3) {
              const pen = Math.min(vx - b[0], b[3] - vx, vz - b[2], b[5] - vz);
              if (pen > maxWallPenM) maxWallPenM = pen;
            }
          }
        }
      }

      // Verify soldier boot floor agreement (`|plateSegY - soldierBootFloorY| <= 0.030 m`) for every soldier standing inside a plate segment
      let maxSoldierBootDiffM = 0;
      if (trackSlots.length > 0) {
        for (const sl of trackSlots) {
          for (let i = 0; i < v.length; i += 66) {
            if (Math.abs(v[i + 10] - 0.175) > 1e-3) continue;
            const qx0 = Math.min(v[i], v[i + 22]), qx1 = Math.max(v[i], v[i + 22]);
            const qz0 = Math.min(v[i + 2], v[i + 24]), qz1 = Math.max(v[i + 2], v[i + 24]);
            if (sl.wx >= qx0 + 0.02 && sl.wx <= qx1 - 0.02 && sl.wz >= qz0 + 0.02 && sl.wz <= qz1 - 0.02) {
              const sGx = Math.floor(sl.wx / 2), sGy = Math.floor(sl.wz / 2);
              const sfY = R.sampleWalkableBootFloorY(S, sl.wx, sl.wz, sGx, sGy);
              const diff = Math.abs(v[i + 1] - sfY);
              if (diff > maxSoldierBootDiffM) maxSoldierBootDiffM = diff;
            }
          }
        }
      }

      assert_verts: if (activeVertsChecked === 0) {
        throw new Error(`0 active plate vertices emitted for uid=${uid}`);
      }
      return {
        activeVertsChecked,
        maxGroundGapM,
        maxSoldierBootDiffM,
        maxWallPenM,
        maxRoomFloorOverhangM,
        droneLeak,
        roofSnap,
        floatingOutdoorShelf
      };
    };

    // Audit every reachable fan tile in `terrain:grid` (`_lastTerrainGridVertsSnapshot`)
    window.auditReachableFan = () => {
      const g = R._lastTerrainGridVertsSnapshot;
      if (!g || !g.length) return { tilesCount: 0, roofOrUpperWallCount: 0, maxGapM: 0, maxPlanarDeltaM: 0 };
      const byTile = new Map();
      let roofOrUpperWallCount = 0;
      let maxGapM = 0;
      for (let i = 0; i < g.length; i += 11) {
        const vx = g[i], vy = g[i + 1], vz = g[i + 2];
        const gx = Math.floor(vx / 2), gy = Math.floor(vz / 2);
        const key = `${gx},${gy}`;
        let rec = byTile.get(key);
        if (!rec) {
          rec = { gx, gy, minY: vy, maxY: vy, isRoom: Boolean(R._footRoom(S, gx, gy)) };
          byTile.set(key, rec);
        }
        rec.minY = Math.min(rec.minY, vy);
        rec.maxY = Math.max(rec.maxY, vy);
        const floorY = rec.isRoom ? 0.32 : window.trueOutdoorMeshSurfaceY(vx, vz);
        const gap = Math.abs(vy - floorY);
        if (gap > maxGapM) maxGapM = gap;
      }
      let maxPlanarDeltaM = 0;
      for (const rec of byTile.values()) {
        const delta = rec.maxY - rec.minY;
        if (delta > maxPlanarDeltaM) maxPlanarDeltaM = delta;
        if (rec.isRoom) {
          if (rec.maxY > 0.36 || Math.abs(rec.maxY - 0.342) > 0.008) roofOrUpperWallCount++;
        } else if (rec.maxY > 0.175) {
          roofOrUpperWallCount++;
        }
      }
      return {
        tilesCount: byTile.size,
        roofOrUpperWallCount,
        maxGapM: +maxGapM.toFixed(4),
        maxPlanarDeltaM: +maxPlanarDeltaM.toFixed(6)
      };
    };

    window.runMarchAudit = (uid, pathPts, opts = {}) => {
      const { stopAtS = null, allowRoomCells = null } = opts;
      const u = S.units.find((x) => x && x.uid === uid);
      const from = pathPts[0];
      const to = pathPts[pathPts.length - 1];
      u.x = from.x;
      u.y = from.y;
      R._invalidateUnitWorldMatsEntry?.(uid);
      pickUnit(uid);
      for (let w = 0; w < 6; w++) tick60();

      const agg = {
        frames: 0,
        maxGroundGapM: 0,
        maxWallPenM: 0,
        maxRoomFloorOverhangM: 0,
        droneLeakFrames: 0,
        roofSnapFrames: 0,
        floatingOutdoorShelfFrames: 0
      };
      const accumulate = () => {
        const res = window.auditActivePlateFrame(uid, { allowRoomCells });
        agg.frames++;
        agg.maxGroundGapM = Math.max(agg.maxGroundGapM, res.maxGroundGapM, res.maxSoldierBootDiffM);
        agg.maxWallPenM = Math.max(agg.maxWallPenM, res.maxWallPenM);
        agg.maxRoomFloorOverhangM = Math.max(agg.maxRoomFloorOverhangM, res.maxRoomFloorOverhangM);
        if (res.droneLeak) agg.droneLeakFrames++;
        if (res.roofSnap) agg.roofSnapFrames++;
        if (res.floatingOutdoorShelf) agg.floatingOutdoorShelfFrames++;
      };

      accumulate();
      if (S.highlights) S.highlights.move = [];
      R._flatLinesForceRefresh = true;
      u.x = to.x;
      u.y = to.y;
      L._playStepEffects({
        unitId: uid,
        type: 'move',
        fromX: from.x,
        fromY: from.y,
        toX: to.x,
        toY: to.y,
        path: pathPts
      });
      if (!R._unitMarches.has(uid)) throw new Error(`March did not start for uid=${uid}`);

      let settled = 0;
      for (let f = 0; f < 420; f++) {
        tick60();
        accumulate();
        const m = R._unitMarches.get(uid);
        if (!m) {
          if (++settled >= 12) break;
        } else if (stopAtS != null && (R._lastActiveUnitWhiteFrame?.s ?? 0) >= stopAtS) {
          break;
        }
      }
      return agg;
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 1: UAV-1 & UAV-2 MOVEMENT FROM SOUTHERN FENCE THROUGH QUARTERS, CURBS,
  //         FACADES, AND SHT-3 RUINS (WITH ACTIVE / LAUNCHED DRONE) + SHOT 1
  // ═══════════════════════════════════════════════════════════════════════════
  const test1Uav = await page.evaluate(() => {
    resetScene();
    const uavs = S.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
    if (uavs.length < 2) throw new Error(`Expected >= 2 allied UAV crews, got ${uavs.length}`);
    const [uav1, uav2] = uavs;
    parkOthers([uav1.uid, uav2.uid]);

    let uavPlateDroneAltitudeLeakFrames = 0;
    let maxUavPlateGroundGapM = 0;
    let maxUavWallPenM = 0;
    let totalUavFrames = 0;
    const fanChecks = [];

    // Check UAV-1 & UAV-2 reachable move fans at southern fence, mid-avenue, and beside SHT-3 ruins
    for (const [u, gx, gy] of [
      [uav1, 11, 13],
      [uav1, 10, 10],
      [uav2, 16, 13],
      [uav2, 15, 10],
      [uav2, 14, 8]
    ]) {
      u.x = gx;
      u.y = gy;
      R._invalidateUnitWorldMatsEntry?.(u.uid);
      pickUnit(u.uid);
      const fan = auditReachableFan();
      fanChecks.push({ uid: u.uid, pos: [gx, gy], ...fan });
      maxUavPlateGroundGapM = Math.max(maxUavPlateGroundGapM, fan.maxGapM);
      if (fan.roofOrUpperWallCount > 0) uavPlateDroneAltitudeLeakFrames += fan.roofOrUpperWallCount;
    }

    // UAV-1 route: Southern sidewalk [11,13] -> curb -> Main Avenue [11,12]->[10,11]->[10,10] -> narrow alley [10,9]->[10,8]->[10,7]
    // Simulate active launched drone in flight (`_activeLaunchingFpvUids` + airborne FPV dive FX at y=17.5m)
    R._activeLaunchingFpvUids = R._activeLaunchingFpvUids || new Set();
    R._activeLaunchingFpvUids.add(uav1.uid);
    const r1 = runMarchAudit(uav1.uid, [
      { x: 11, y: 13 }, { x: 11, y: 12 }, { x: 10, y: 12 }, { x: 10, y: 11 },
      { x: 10, y: 10 }, { x: 10, y: 9 }, { x: 10, y: 8 }, { x: 10, y: 7 }
    ]);
    R._activeLaunchingFpvUids.delete(uav1.uid);
    uavPlateDroneAltitudeLeakFrames += r1.droneLeakFrames;
    maxUavPlateGroundGapM = Math.max(maxUavPlateGroundGapM, r1.maxGroundGapM);
    maxUavWallPenM = Math.max(maxUavWallPenM, r1.maxWallPenM);
    totalUavFrames += r1.frames;

    // UAV-2 full route from southern fence/bus-stop sector past EAST_CURB_Z (25.87m) & SHT-3 ruined block (`east_front_ruin_3x2`)
    R._activeLaunchingFpvUids.add(uav2.uid);
    const r2Full = runMarchAudit(uav2.uid, [
      { x: 16, y: 13 }, { x: 16, y: 12 }, { x: 16, y: 11 }, { x: 15, y: 11 },
      { x: 15, y: 10 }, { x: 14, y: 10 }, { x: 14, y: 9 }, { x: 14, y: 8 }, { x: 14, y: 7 }
    ]);
    uavPlateDroneAltitudeLeakFrames += r2Full.droneLeakFrames;
    maxUavPlateGroundGapM = Math.max(maxUavPlateGroundGapM, r2Full.maxGroundGapM);
    maxUavWallPenM = Math.max(maxUavWallPenM, r2Full.maxWallPenM);
    totalUavFrames += r2Full.frames;

    // Replay UAV-2 mid-stride right beside the ruined block `east_front_ruin_3x2` & narrow alley facade for Control Shot 1
    R._activeLaunchingFpvUids.delete(uav2.uid);
    setCam(30.2, 19.6, 11.2, 0.74, -0.34);
    const r2Shot = runMarchAudit(
      uav2.uid,
      [{ x: 16, y: 11 }, { x: 15, y: 10 }, { x: 14, y: 10 }, { x: 14, y: 9 }],
      { stopAtS: 0.68 }
    );
    uavPlateDroneAltitudeLeakFrames += r2Shot.droneLeakFrames;
    maxUavPlateGroundGapM = Math.max(maxUavPlateGroundGapM, r2Shot.maxGroundGapM);
    maxUavWallPenM = Math.max(maxUavWallPenM, r2Shot.maxWallPenM);
    totalUavFrames += r2Shot.frames;

    return {
      uav1Uid: uav1.uid,
      uav2Uid: uav2.uid,
      totalUavFrames,
      uavPlateDroneAltitudeLeakFrames,
      maxUavPlateGroundGapM: +maxUavPlateGroundGapM.toFixed(4),
      maxUavWallPenM: +maxUavWallPenM.toFixed(5),
      fanChecks
    };
  });
  await saveShot(0);

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 2: OUTDOOR INFANTRY (SHT-1, PK-1, SHT-3) ALONG BLIND FACADES, CURBS & RUINS
  // ═══════════════════════════════════════════════════════════════════════════
  const test2InfantryOutdoor = await page.evaluate(() => {
    resetScene();
    const ass = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const inf = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const sht1 = ass[0], sht3 = ass[2] || ass[1], pk1 = inf[0];
    parkOthers([sht1.uid, pk1.uid, sht3.uid]);

    let maxOutdoorInfantryPlateGroundGapM = 0;
    let plateWallPenetrationM = 0;
    let totalOutdoorFrames = 0;

    // 1) ШТ-1: outdoor west flank street [2,10]->[0,10..7] -> central cross street [1..6,7] -> gx=6 narrow alley [6,8..10]
    const mSht1 = runMarchAudit(sht1.uid, [
      { x: 2, y: 10 }, { x: 1, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 9 }, { x: 0, y: 8 }, { x: 0, y: 7 },
      { x: 1, y: 7 }, { x: 2, y: 7 }, { x: 3, y: 7 }, { x: 4, y: 7 }, { x: 5, y: 7 }, { x: 6, y: 7 },
      { x: 6, y: 8 }, { x: 6, y: 9 }, { x: 6, y: 10 }
    ]);

    // 2) ПК-1: along blind southern facade & sidewalk collar of front_left_6x2 + crater street cell [3,11]
    const mPk1 = runMarchAudit(pk1.uid, [
      { x: 3, y: 11 }, { x: 3, y: 10 }, { x: 4, y: 10 }, { x: 5, y: 10 }, { x: 6, y: 10 }, { x: 7, y: 10 }
    ]);

    // 3) ШТ-3: off 0.134m southern sidewalk curb -> past east_front_ruin_3x2 -> narrow east alley -> gy=3 open street ruins & gy=4 rear courtyard
    const mSht3A = runMarchAudit(sht3.uid, [
      { x: 16, y: 13 }, { x: 16, y: 12 }, { x: 16, y: 11 }, { x: 16, y: 10 },
      { x: 15, y: 10 }, { x: 14, y: 10 }, { x: 14, y: 9 }, { x: 14, y: 8 }, { x: 14, y: 7 }
    ]);
    const mSht3B = runMarchAudit(sht3.uid, [
      { x: 14, y: 5 }, { x: 14, y: 4 }, { x: 15, y: 4 }, { x: 15, y: 3 }, { x: 14, y: 3 }
    ]);

    for (const r of [mSht1, mPk1, mSht3A, mSht3B]) {
      maxOutdoorInfantryPlateGroundGapM = Math.max(maxOutdoorInfantryPlateGroundGapM, r.maxGroundGapM);
      plateWallPenetrationM = Math.max(plateWallPenetrationM, r.maxWallPenM);
      totalOutdoorFrames += r.frames;
    }

    return {
      totalOutdoorFrames,
      maxOutdoorInfantryPlateGroundGapM: +maxOutdoorInfantryPlateGroundGapM.toFixed(4),
      plateWallPenetrationM: +plateWallPenetrationM.toFixed(5)
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 4A: PK-1 EXITING BUILDING [5,9] -> [5,10] (EXACT step1_02 ANGLE & MOMENT) + SHOT 2
  // ═══════════════════════════════════════════════════════════════════════════
  const test4Exit = await page.evaluate(() => {
    resetScene();
    const pk1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const sht1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    parkOthers([pk1.uid, sht1.uid]);
    sht1.x = 2;
    sht1.y = 10;
    R._invalidateUnitWorldMatsEntry?.(sht1.uid);

    // Exact camera & mid-threshold s=0.53 pause from step1_02!
    setCam(11.0, 19.7, 12.0, 0.81, 0.25);
    const allowed = new Set(['5,9']);
    const midExit = runMarchAudit(pk1.uid, [{ x: 5, y: 9 }, { x: 5, y: 10 }], {
      stopAtS: 0.53,
      allowRoomCells: allowed
    });
    return { pk1Uid: pk1.uid, midExit };
  });
  await saveShot(1);

  // Finish PK-1 exit tail + run SHT-1 & SHT-3 building entries (starting from UNCUT 0% cutaway!) + SHOT 3
  const test4Entry = await page.evaluate(() => {
    // Finish remaining frames of PK-1 exit [5,9] -> [5,10]
    const pk1Uid = S.selectedUnitId;
    const allowedPk1 = new Set(['5,9']);
    let tailFrames = 0;
    let tailFloating = 0;
    let tailRoofSnap = 0;
    let tailOverhang = 0;
    let tailMaxGap = 0;
    let settled = 0;
    for (let f = 0; f < 160; f++) {
      tick60();
      const res = auditActivePlateFrame(pk1Uid, { allowRoomCells: allowedPk1 });
      tailFrames++;
      tailMaxGap = Math.max(tailMaxGap, res.maxGroundGapM);
      tailOverhang = Math.max(tailOverhang, res.maxRoomFloorOverhangM);
      if (res.floatingOutdoorShelf) tailFloating++;
      if (res.roofSnap) tailRoofSnap++;
      if (!R._unitMarches.has(pk1Uid) && ++settled >= 10) break;
    }

    // Now test building ENTRY starting from 100% UNCUT buildings (`currentCut === 0`, `wantCut === false`)
    resetScene();
    const ass = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const sht1 = ass[0], sht3 = ass[2] || ass[1];
    parkOthers([sht1.uid, sht3.uid]);

    // 1) SHT-1 full entry from street into uncut front_left_6x2 ([3,11] -> [3,10] -> [3,9])
    L.toggleGlobalBuildingCutaway(false);
    R.resetBuildingCutawayImmediate();
    const entrySht1 = runMarchAudit(
      sht1.uid,
      [{ x: 3, y: 11 }, { x: 3, y: 10 }, { x: 3, y: 9 }],
      { allowRoomCells: new Set(['3,9']) }
    );

    // 2) SHT-3 full entry from street into ruined east_front_ruin_3x2 ([16,11] -> [16,10] -> [16,9])
    L.toggleGlobalBuildingCutaway(false);
    R.resetBuildingCutawayImmediate();
    const entrySht3Ruin = runMarchAudit(
      sht3.uid,
      [{ x: 16, y: 11 }, { x: 16, y: 10 }, { x: 16, y: 9 }],
      { allowRoomCells: new Set(['16,9']) }
    );
    const exitSht3Ruin = runMarchAudit(
      sht3.uid,
      [{ x: 16, y: 9 }, { x: 16, y: 10 }],
      { allowRoomCells: new Set(['16,9']) }
    );

    // 3) SHT-3 mid-doorway entry from street into front_right_intact_3x2 ([12,11] -> [12,10] -> [12,9]) for Control Shot 3
    L.toggleGlobalBuildingCutaway(false);
    R.resetBuildingCutawayImmediate();
    setCam(25.0, 20.1, 11.4, 0.77, -0.22);
    const entrySht3Shot = runMarchAudit(
      sht3.uid,
      [{ x: 12, y: 11 }, { x: 12, y: 10 }, { x: 12, y: 9 }],
      { stopAtS: 0.74, allowRoomCells: new Set(['12,9']) }
    );

    return {
      tail: { tailFrames, tailFloating, tailRoofSnap, tailOverhang, tailMaxGap },
      entrySht1,
      entrySht3Ruin,
      exitSht3Ruin,
      entrySht3Shot
    };
  });
  await saveShot(2);

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 3: TACTICS REACHABLE MOVE FAN COVERING UNCUT BUILDINGS, SHT-3 RUINS,
  //         AND SIDEWALK <-> ASPHALT TRANSITIONS + SHOT 4
  // ═══════════════════════════════════════════════════════════════════════════
  const test3ReachableFan = await page.evaluate(() => {
    // Finish remaining entry frames first so everything is clean
    resetScene();
    const ass = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const inf = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const uavs = S.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
    const sht1 = ass[0], sht2 = ass[1], sht3 = ass[2] || ass[1];
    const pk1 = inf[0];
    const uav2 = uavs[1] || uavs[0];

    let reachableTilesOnRoofOrUpperWallCount = 0;
    let maxReachableFanGroundGapM = 0;
    let maxReachableTilePlanarDeltaM = 0;
    const cases = [];

    const checkFanAt = (label, unit, gx, gy) => {
      L.toggleGlobalBuildingCutaway(false);
      R.resetBuildingCutawayImmediate();
      unit.x = gx;
      unit.y = gy;
      R._invalidateUnitWorldMatsEntry?.(unit.uid);
      pickUnit(unit.uid);
      for (let i = 0; i < 4; i++) tick60();
      const res = auditReachableFan();
      reachableTilesOnRoofOrUpperWallCount += res.roofOrUpperWallCount;
      maxReachableFanGroundGapM = Math.max(maxReachableFanGroundGapM, res.maxGapM);
      maxReachableTilePlanarDeltaM = Math.max(maxReachableTilePlanarDeltaM, res.maxPlanarDeltaM);
      cases.push({ label, uid: unit.uid, typeId: unit.typeId, pos: [gx, gy], ...res });
    };

    parkOthers([sht1.uid, sht2.uid, sht3.uid, pk1.uid, uav2.uid]);
    checkFanAt('sht1_uncut_front_left', sht1, 2, 10);
    checkFanAt('pk1_uncut_front_left_door', pk1, 5, 10);
    checkFanAt('sht2_north_ruins_and_courtyard', sht2, 10, 3);
    checkFanAt('uav2_ruins_and_curb', uav2, 15, 11);
    // Position SHT-3 right in front of `east_front_ruin_3x2`, crosswalk [14,13], and 0.134m southern sidewalk [15..17,13] for Shot 4!
    uav2.x = 17;
    uav2.y = 13;
    R._invalidateUnitWorldMatsEntry?.(uav2.uid);
    checkFanAt('sht3_ruins_and_sidewalk_curb', sht3, 15, 11);
    setCam(31.4, 21.8, 15.2, 0.84, -0.18);
    for (let i = 0; i < 6; i++) tick60();

    return {
      reachableTilesOnRoofOrUpperWallCount,
      maxReachableFanGroundGapM: +maxReachableFanGroundGapM.toFixed(4),
      maxReachableTilePlanarDeltaM: +maxReachableTilePlanarDeltaM.toFixed(6),
      cases
    };
  });
  await saveShot(3);

  const plateSnapToRoofBeforeCutawayFrames =
    test4Exit.midExit.roofSnapFrames +
    test4Entry.tail.tailRoofSnap +
    test4Entry.entrySht1.roofSnapFrames +
    test4Entry.entrySht3Ruin.roofSnapFrames +
    test4Entry.exitSht3Ruin.roofSnapFrames +
    test4Entry.entrySht3Shot.roofSnapFrames;

  const outdoorFloatingRoomHeightShelfFrames =
    test4Exit.midExit.floatingOutdoorShelfFrames +
    test4Entry.tail.tailFloating +
    test4Entry.entrySht1.floatingOutdoorShelfFrames +
    test4Entry.entrySht3Ruin.floatingOutdoorShelfFrames +
    test4Entry.exitSht3Ruin.floatingOutdoorShelfFrames +
    test4Entry.entrySht3Shot.floatingOutdoorShelfFrames;

  const plateOverhangOutsideFloorM = +Math.max(
    test4Exit.midExit.maxRoomFloorOverhangM,
    test4Entry.tail.tailOverhang,
    test4Entry.entrySht1.maxRoomFloorOverhangM,
    test4Entry.entrySht3Ruin.maxRoomFloorOverhangM,
    test4Entry.exitSht3Ruin.maxRoomFloorOverhangM,
    test4Entry.entrySht3Shot.maxRoomFloorOverhangM
  ).toFixed(6);

  const maxThresholdPlateGroundGapM = +Math.max(
    test4Exit.midExit.maxGroundGapM,
    test4Entry.tail.tailMaxGap,
    test4Entry.entrySht1.maxGroundGapM,
    test4Entry.entrySht3Ruin.maxGroundGapM,
    test4Entry.exitSht3Ruin.maxGroundGapM,
    test4Entry.entrySht3Shot.maxGroundGapM
  ).toFixed(4);

  const plateWallPenetrationM = +Math.max(
    test1Uav.maxUavWallPenM,
    test2InfantryOutdoor.plateWallPenetrationM,
    test4Exit.midExit.maxWallPenM,
    test4Entry.entrySht1.maxWallPenM,
    test4Entry.entrySht3Ruin.maxWallPenM,
    test4Entry.entrySht3Shot.maxWallPenM
  ).toFixed(5);

  const report = {
    gpu: envAndPerf.gpu,
    p95FrameMs: envAndPerf.p95FrameMs,
    uavPlateDroneAltitudeLeakFrames: test1Uav.uavPlateDroneAltitudeLeakFrames,
    maxUavPlateGroundGapM: test1Uav.maxUavPlateGroundGapM,
    maxOutdoorInfantryPlateGroundGapM: test2InfantryOutdoor.maxOutdoorInfantryPlateGroundGapM,
    plateWallPenetrationM,
    reachableTilesOnRoofOrUpperWallCount: test3ReachableFan.reachableTilesOnRoofOrUpperWallCount,
    maxReachableFanGroundGapM: test3ReachableFan.maxReachableFanGroundGapM,
    maxReachableTilePlanarDeltaM: test3ReachableFan.maxReachableTilePlanarDeltaM,
    plateSnapToRoofBeforeCutawayFrames,
    outdoorFloatingRoomHeightShelfFrames,
    plateOverhangOutsideFloorM,
    maxThresholdPlateGroundGapM,
    details: {
      test1Uav,
      test2InfantryOutdoor,
      test3ReachableFan,
      test4Threshold: {
        midExit: test4Exit.midExit,
        ...test4Entry
      }
    },
    shots: SHOTS,
    consoleErrors: errors
  };

  fs.writeFileSync(path.join(outDir, 'step4_d3d11_report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${JSON.stringify(errors)}`);
  assert.match(report.gpu, /Direct3D11|D3D11/i, `Expected ANGLE D3D11 GPU, got: ${report.gpu}`);
  assert.equal(report.uavPlateDroneAltitudeLeakFrames, 0);
  assert.ok(report.maxUavPlateGroundGapM <= 0.030, `maxUavPlateGroundGapM=${report.maxUavPlateGroundGapM} > 0.030 m`);
  assert.ok(
    report.maxOutdoorInfantryPlateGroundGapM <= 0.030,
    `maxOutdoorInfantryPlateGroundGapM=${report.maxOutdoorInfantryPlateGroundGapM} > 0.030 m`
  );
  assert.equal(report.plateWallPenetrationM, 0);
  assert.equal(report.reachableTilesOnRoofOrUpperWallCount, 0);
  assert.ok(report.maxReachableFanGroundGapM <= 0.030, `maxReachableFanGroundGapM=${report.maxReachableFanGroundGapM} > 0.030 m`);
  assert.equal(report.maxReachableTilePlanarDeltaM, 0);
  assert.equal(report.plateSnapToRoofBeforeCutawayFrames, 0);
  assert.equal(report.outdoorFloatingRoomHeightShelfFrames, 0);
  assert.equal(report.plateOverhangOutsideFloorM, 0);
  assert.ok(report.maxThresholdPlateGroundGapM <= 0.030, `maxThresholdPlateGroundGapM=${report.maxThresholdPlateGroundGapM} > 0.030 m`);
  assert.ok(report.p95FrameMs <= 17.0, `p95FrameMs=${report.p95FrameMs} > 17.0 ms`);
  console.log('[verify_step4_grounded_move_plates_uav_infantry_and_thresholds_d3d11] PASS');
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

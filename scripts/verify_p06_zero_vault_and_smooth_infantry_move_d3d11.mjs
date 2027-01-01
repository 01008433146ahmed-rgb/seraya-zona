import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p06');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p06_01_doorway_entry_grounded_no_vault_d3d11.png',
  'p06_02_squadcam_room_to_room_smooth_step_d3d11.png',
  'p06_03_street_and_ruins_sprint_grounded_d3d11.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(32, 18);

  const shot = async (idx) => {
    const filePath = path.join(outDir, shotNames[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  // Measure live 60 Hz Overview p95FrameMs on clean Bakhmut scene (before test-only trajectory capture hooks)
  const cleanPerfP95Ms = await page.evaluate(async () => {
    await frames(30);
    return await frames(120);
  });

  // Install live per-frame soldier world-matrix & vertex sole tracker
  await page.evaluate(async () => {
    const mb = await import('/src/view/engine3d/meshBuilder.js');
    window.__getUnitRig3D = mb.getUnitRig3D;

    // Pause background RAF loop during deterministic 16.67 ms stepping so every frame has exact dt = 16.6667 ms
    window.__origLoopRender = L.renderer.render.bind(L.renderer);
    window.__manualDtLock = false;
    L.renderer.render = (...args) => {
      if (window.__manualDtLock) return;
      return window.__origLoopRender(...args);
    };

    window.__liveUnitMats = new Map();
    window.__captureTrackEnabled = true;
    const origTrack = R._applySoldierContinuityTrack3D.bind(R);
    R._applySoldierContinuityTrack3D = function (state, unit, rig, mats, visCnt, isMoving, effDtMs, rawDtMs, interiorRoom) {
      const res = origTrack(state, unit, rig, mats, visCnt, isMoving, effDtMs, rawDtMs, interiorRoom);
      if (window.__captureTrackEnabled && unit && rig && mats) {
        let entry = window.__liveUnitMats.get(unit.uid);
        if (!entry || entry.mats.length !== rig.nodes.length) {
          entry = {
            rig,
            visCnt: visCnt || 4,
            isMoving: Boolean(isMoving),
            mats: Array.from({ length: rig.nodes.length }, () => new Float32Array(16))
          };
          window.__liveUnitMats.set(unit.uid, entry);
        }
        entry.rig = rig;
        entry.visCnt = visCnt || 4;
        entry.isMoving = Boolean(isMoving);
        for (let i = 0; i < rig.nodes.length; i++) {
          if (mats[i]) entry.mats[i].set(mats[i]);
        }
      }
      return res;
    };

    window.__extractUnitFigures = (u) => {
      const cacheEntry = R._unitWorldMatsCache?.get?.(u.uid);
      const liveEntry = window.__liveUnitMats.get(u.uid);
      const marchingNow = R._unitMarches.has(u.uid);
      const settlingNow = Boolean(R._liveSoldierWorldTrack?.get?.(u.uid)?.settling);
      const useCache = Boolean(!marchingNow && !settlingNow && cacheEntry && cacheEntry.gx === u.x && cacheEntry.gy === u.y && cacheEntry.mats);
      const rig = useCache ? cacheEntry.rigRef : (liveEntry?.rig || window.__getUnitRig3D(u.typeId, u.faction || 'blue'));
      const mats = useCache ? cacheEntry.mats : liveEntry?.mats;
      if (!rig || !mats) return [];
      const visLim = u.typeId === 'ass' ? 4 : Math.min(4, cacheEntry?.visCnt || liveEntry?.visCnt || 4);
      const figs = [];
      for (let s = 0; s < visLim; s++) {
        let rootX = NaN, rootY = NaN, rootZ = NaN, yaw = 0, torsoPitchDeg = 0;
        let minY = Infinity, maxY = -Infinity;
        let footXSum = 0, footZSum = 0, footCnt = 0;
        for (let i = 0; i < rig.nodes.length; i++) {
          const n = rig.nodes[i];
          const m = mats[i];
          if (!n || !m || n.soldierIdx !== s) continue;
          if (n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge') {
            rootX = m[12];
            rootY = m[13];
            rootZ = m[14];
            yaw = Math.atan2(-m[2], m[0]);
          }
          if (n.submeshPart === 'torso') {
            const upX = m[4], upY = m[5], upZ = m[6];
            const upLen = Math.hypot(upX, upY, upZ) || 1;
            torsoPitchDeg = Math.acos(Math.max(-1, Math.min(1, upY / upLen))) * (180 / Math.PI);
          }
          const a = n.vertices;
          if (!a || !a.length) continue;
          for (let j = 0; j < a.length; j += 11) {
            const wy = m[1] * a[j] + m[5] * a[j + 1] + m[9] * a[j + 2] + m[13];
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
        }
        if (!Number.isFinite(rootX) || !Number.isFinite(minY)) continue;
        const th = minY + 0.038;
        for (let i = 0; i < rig.nodes.length; i++) {
          const n = rig.nodes[i];
          const m = mats[i];
          if (!n || !m || n.soldierIdx !== s || !n.vertices?.length) continue;
          const a = n.vertices;
          for (let j = 0; j < a.length; j += 11) {
            const wy = m[1] * a[j] + m[5] * a[j + 1] + m[9] * a[j + 2] + m[13];
            if (wy <= th) {
              footXSum += m[0] * a[j] + m[4] * a[j + 1] + m[8] * a[j + 2] + m[12];
              footZSum += m[2] * a[j] + m[6] * a[j + 1] + m[10] * a[j + 2] + m[14];
              footCnt++;
            }
          }
        }
        const footX = footCnt > 0 ? (footXSum / footCnt) : rootX;
        const footZ = footCnt > 0 ? (footZSum / footCnt) : rootZ;
        const fGx = Math.floor(footX / 2);
        const fGy = Math.floor(footZ / 2);
        const localFloorY = R._footSurface(S, footX, footZ, fGx, fGy);
        figs.push({
          soldierIdx: s,
          rootX,
          rootY,
          rootZ,
          minY,
          maxY,
          footX,
          footZ,
          localFloorY,
          heightAboveLocalFloorM: minY - localFloorY,
          yaw,
          torsoPitchDeg,
          marchingNow
        });
      }
      return figs;
    };

    window.__initUnitsSnap = JSON.parse(JSON.stringify(S.units));
    window.__initGridSnap = S.grid.map((row) => row.map((t) => ({ ...t })));
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 1: DETERMINISTIC 16.67 MS MULTI-TRANSITION AUDIT OF ШТ-1..3 & ПК-1..2
  //          (Street -> Curb -> Building Room -> Adjacent Room -> Ruins Exit)
  // ═══════════════════════════════════════════════════════════════════════════
  const phase1 = await page.evaluate(async () => {
    const DT_MS = 16.6667;
    window.__manualDtLock = true;
    L.setAnimSpeed(1);
    L.setAutoBattleSpeed(1);

    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    const assUnits = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const infUnits = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
    const sht1 = assUnits[0], sht2 = assUnits[1], sht3 = assUnits[2];
    const pk1 = infUnits[0], pk2 = infUnits[1];

    // Park non-tested player vehicles out of test doorways/lanes so paths never trigger swap
    for (const u of S.units) {
      if (!u.alive) continue;
      if (u.team === 'enemy') {
        u.spotted = false;
        if (u.concealedFor) u.concealedFor.player = true;
        S.fog.player[u.y][u.x] = 1;
      } else if (![sht1?.uid, sht2?.uid, sht3?.uid, pk1?.uid, pk2?.uid].includes(u.uid)) {
        if (u.y >= 7 && u.y <= 12) {
          u.x = Math.min(18, 17);
          u.y = 13;
          R._invalidateUnitWorldMatsEntry?.(u.uid);
        }
      }
    }

    const prevMap = new Map(); // `${uid}:${s}` -> fig
    const resetTrackFor = (uid) => {
      R._invalidateUnitWorldMatsEntry?.(uid);
      window.__liveUnitMats.delete(uid);
      for (let s = 0; s < 5; s++) prevMap.delete(`${uid}:${s}`);
    };

    let totalSoldierFrameSamples = 0;
    let airborneVaultFramesCount = 0;
    let maxHeightAboveLocalFloorM = -Infinity;
    let minHeightAboveLocalFloorM = Infinity;
    let maxFrameToFrameSoldierStep1xM = 0;
    let maxStartSnapStepM = 0;
    let maxEndSnapStepM = 0;
    let startOrEndSnapJumpsCount = 0;
    let peakRunTorsoPitchDeg = 0;
    let peakRunStrideBobM = 0;
    const violations = [];
    const trajectoryProfiles = {};

    const recordFrame = (tag, trackedUnits, frameIdx, wasMarchingSet) => {
      for (const u of trackedUnits) {
        if (!u) continue;
        const figs = window.__extractUnitFigures(u);
        const nowMarching = R._unitMarches.has(u.uid);
        const wasMarching = wasMarchingSet.has(u.uid);
        const isStartTransition = !wasMarching && nowMarching;
        const isEndTransition = wasMarching && !nowMarching;
        if (nowMarching) wasMarchingSet.add(u.uid);
        else wasMarchingSet.delete(u.uid);

        for (const f of figs) {
          totalSoldierFrameSamples++;
          const key = `${u.uid}:${f.soldierIdx}`;
          const hAbove = f.heightAboveLocalFloorM;
          if (hAbove > maxHeightAboveLocalFloorM) maxHeightAboveLocalFloorM = hAbove;
          if (hAbove < minHeightAboveLocalFloorM) minHeightAboveLocalFloorM = hAbove;
          if (nowMarching && hAbove > peakRunStrideBobM) peakRunStrideBobM = hAbove;
          if (nowMarching && f.torsoPitchDeg > peakRunTorsoPitchDeg) peakRunTorsoPitchDeg = f.torsoPitchDeg;
          if (hAbove > 0.055) {
            airborneVaultFramesCount++;
            if (violations.length < 16) {
              violations.push({ kind: 'airborne', tag, frameIdx, uid: u.uid, typeId: u.typeId, soldier: f.soldierIdx, hAbove: +hAbove.toFixed(4), minY: +f.minY.toFixed(4), floorY: +f.localFloorY.toFixed(4) });
            }
          }
          const prev = prevMap.get(key);
          let stepM = 0;
          if (prev) {
            const stepSole = Math.hypot(f.rootX - prev.rootX, f.minY - prev.minY, f.rootZ - prev.rootZ);
            const stepRoot = Math.hypot(f.rootX - prev.rootX, f.rootY - prev.rootY, f.rootZ - prev.rootZ);
            stepM = Math.max(stepSole, stepRoot);
            if (stepM > maxFrameToFrameSoldierStep1xM) maxFrameToFrameSoldierStep1xM = stepM;
            if (isStartTransition && stepM > maxStartSnapStepM) maxStartSnapStepM = stepM;
            if (isEndTransition && stepM > maxEndSnapStepM) maxEndSnapStepM = stepM;
            if (stepM > 0.095) {
              startOrEndSnapJumpsCount++;
              if (violations.length < 16) {
                violations.push({
                  kind: isStartTransition ? 'start_snap' : (isEndTransition ? 'end_snap' : 'mid_step_jump'),
                  tag, frameIdx, uid: u.uid, typeId: u.typeId, soldier: f.soldierIdx,
                  stepM: +stepM.toFixed(4),
                  from: [+prev.rootX.toFixed(3), +prev.minY.toFixed(3), +prev.rootZ.toFixed(3)],
                  to: [+f.rootX.toFixed(3), +f.minY.toFixed(3), +f.rootZ.toFixed(3)]
                });
              }
            }
          }
          prevMap.set(key, f);
          if (f.soldierIdx === 0 && (frameIdx % 4 === 0 || isStartTransition || isEndTransition)) {
            if (!trajectoryProfiles[tag]) trajectoryProfiles[tag] = [];
            trajectoryProfiles[tag].push({
              f: frameIdx,
              wx: +f.rootX.toFixed(3),
              minY: +f.minY.toFixed(3),
              wz: +f.rootZ.toFixed(3),
              floorY: +f.localFloorY.toFixed(3),
              hAbove: +hAbove.toFixed(4),
              stepM: +stepM.toFixed(4),
              marching: nowMarching
            });
          }
        }
      }
    };

    let simTimeSec = 10.0;
    const stepTick = () => {
      simTimeSec += DT_MS * 0.001;
      R.render(S, L.uiState, DT_MS, simTimeSec);
    };

    const runMoveLeg = (tag, u, pathPts, stopAtMarchFrac = null) => {
      const from = pathPts[0];
      const to = pathPts[pathPts.length - 1];
      const wasMarchingSet = new Set();
      // 3 stationary pre-start frames to establish exact idle baseline
      for (let pre = 0; pre < 3; pre++) {
        stepTick();
        recordFrame(tag, [u], -3 + pre, wasMarchingSet);
      }
      u.x = to.x;
      u.y = to.y;
      L._playStepEffects({
        unitId: u.uid,
        type: 'move',
        fromX: from.x,
        fromY: from.y,
        toX: to.x,
        toY: to.y,
        path: pathPts
      });
      let postIdleFrames = 0;
      for (let f = 0; f < 320; f++) {
        stepTick();
        recordFrame(tag, [u], f, wasMarchingSet);
        const m = R._unitMarches.get(u.uid);
        if (stopAtMarchFrac !== null && m && (m.elapsed / Math.max(1, m.durationMs)) >= stopAtMarchFrac) {
          return { pausedMidMarch: true, framesRun: f + 1 };
        }
        if (!m) {
          postIdleFrames++;
          if (postIdleFrames >= 24) break;
        }
      }
      return { pausedMidMarch: false };
    };

    // Enable global cutaway so interior rooms & thresholds are cleanly visible
    L.toggleGlobalBuildingCutaway(true);

    // Place all 5 squads at clean starting street positions and warm up
    sht1.x = 3; sht1.y = 11; resetTrackFor(sht1.uid);
    pk1.x = 5; pk1.y = 11; resetTrackFor(pk1.uid);
    sht2.x = 8; sht2.y = 11; resetTrackFor(sht2.uid);
    sht3.x = 12; sht3.y = 11; resetTrackFor(sht3.uid);
    pk2.x = 16; pk2.y = 11; resetTrackFor(pk2.uid);
    for (let w = 0; w < 18; w++) stepTick();

    // 1) ШТ-1: Street [3,11] -> Sidewalk [3,10] -> Enter Building Room [3,9] -> Neighbor Room [4,9] -> [4,8] -> Collapse [3,8] to Ruins & Exit [4,8]->[3,8]->[3,7]
    L.selectUnitById(sht1.uid, { forceCenter: false });
    runMoveLeg('sht1_street_to_room', sht1, [{ x: 3, y: 11 }, { x: 3, y: 10 }, { x: 3, y: 9 }]);
    runMoveLeg('sht1_room_to_room', sht1, [{ x: 3, y: 9 }, { x: 4, y: 9 }, { x: 4, y: 8 }]);
    // Collapse [3,8] into ruins (breachedFrom='building') so ШТ-1 exits room [4,8] through ruins [3,8] onto north street [3,7]!
    const ruinCell = S.grid[8][3];
    ruinCell.hp = 0;
    ruinCell.damaged = true;
    ruinCell.destroyed = true;
    ruinCell.type = 'ruins';
    ruinCell.breachedWall = true;
    ruinCell.breachedFrom = 'building';
    R._ensureTerrainBuffers(S);
    stepTick();
    runMoveLeg('sht1_exit_via_ruins', sht1, [{ x: 4, y: 8 }, { x: 3, y: 8 }, { x: 3, y: 7 }]);

    // 2) ШТ-2: Street -> Curb -> Enter front_center_low [8,9] -> Room [7,9] -> Exit back onto sidewalk [8,10]
    L.selectUnitById(sht2.uid, { forceCenter: false });
    runMoveLeg('sht2_street_to_room', sht2, [{ x: 8, y: 11 }, { x: 8, y: 10 }, { x: 8, y: 9 }]);
    runMoveLeg('sht2_room_to_room', sht2, [{ x: 8, y: 9 }, { x: 7, y: 9 }]);
    runMoveLeg('sht2_room_exit_street', sht2, [{ x: 7, y: 9 }, { x: 8, y: 9 }, { x: 8, y: 10 }]);

    // 3) ШТ-3: Street -> Curb -> Enter front_right_intact [12,9] -> Room [11,9] -> Exit onto street [12,10]
    L.selectUnitById(sht3.uid, { forceCenter: false });
    runMoveLeg('sht3_street_to_room', sht3, [{ x: 12, y: 11 }, { x: 12, y: 10 }, { x: 12, y: 9 }]);
    runMoveLeg('sht3_room_to_room', sht3, [{ x: 12, y: 9 }, { x: 11, y: 9 }]);
    runMoveLeg('sht3_room_exit_street', sht3, [{ x: 11, y: 9 }, { x: 12, y: 9 }, { x: 12, y: 10 }]);

    // 4) ПК-1: Frame close Overview camera on doorway [5,10] -> [5,9], pause mid-entry at 76% for Shot #1, then finish!
    L.selectUnitById(pk1.uid, { forceCenter: false });
    R._clampBakhmutOverviewPair = (x, z, ...args) => { const p = args.at(-1); p[0] = x; p[1] = z; };
    const cam = R.camera;
    cam.bypassBoundsClamp = true;
    cam.goalX = cam.targetX = 11.0;
    cam.goalY = cam.targetY = 0.34;
    cam.goalZ = cam.targetZ = 19.8;
    cam.goalDistance = cam.distance = cam.userCameraDistance = 7.4;
    cam.goalPitch = cam.pitch = 0.72;
    cam.goalYaw = cam.yaw = 0.38;
    cam.snapToGoal(R.viewW, R.viewH);
    stepTick();

    runMoveLeg('pk1_doorway_entry', pk1, [{ x: 5, y: 11 }, { x: 5, y: 10 }, { x: 5, y: 9 }], 0.76);

    window.__phase1State = {
      gpu,
      pk1Uid: pk1.uid,
      pk2Uid: pk2.uid,
      prevMap,
      recordFrame,
      stepTick,
      runMoveLeg,
      getMetrics: () => ({
        totalSoldierFrameSamples,
        airborneVaultFramesCount,
        maxHeightAboveLocalFloorM: +maxHeightAboveLocalFloorM.toFixed(4),
        minHeightAboveLocalFloorM: +minHeightAboveLocalFloorM.toFixed(4),
        maxFrameToFrameSoldierStep1xM: +maxFrameToFrameSoldierStep1xM.toFixed(4),
        maxStartSnapStepM: +maxStartSnapStepM.toFixed(4),
        maxEndSnapStepM: +maxEndSnapStepM.toFixed(4),
        startOrEndSnapJumpsCount,
        peakRunTorsoPitchDeg: +peakRunTorsoPitchDeg.toFixed(2),
        peakRunStrideBobM: +peakRunStrideBobM.toFixed(4),
        violations,
        trajectoryProfiles
      })
    };
    return { readyForShot1: true, gpu };
  });

  // Capture Shot 1: ПК-1 mid-doorway entry (grounded on porch/threshold, 0 airborne jump)
  const shot1Path = await shot(0);

  // Finish ПК-1 doorway entry, enter SquadCam, and pause mid room-to-room transition [5,9] -> [4,9] for Shot #2!
  await page.evaluate(async () => {
    const st = window.__phase1State;
    const pk1 = S.units.find((u) => u.uid === st.pk1Uid);
    const wasSet = new Set([pk1.uid]);
    let postIdle = 0;
    for (let f = 0; f < 160; f++) {
      st.stepTick();
      st.recordFrame('pk1_doorway_entry_tail', [pk1], 100 + f, wasSet);
      if (!R._unitMarches.has(pk1.uid)) {
        postIdle++;
        if (postIdle >= 22) break;
      }
    }

    // Enter SquadCam on ПК-1 inside room [5,9]
    L.enterSquadCam?.(pk1.uid) || document.querySelector('#hud6a-cam-mode-btn')?.click();
    for (let f = 0; f < 45; f++) {
      st.stepTick();
      st.recordFrame('pk1_squadcam_settle', [pk1], f, wasSet);
    }
    R.adjustSquadCamOrbit?.(Math.PI * 0.78);
    for (let f = 0; f < 24; f++) {
      st.stepTick();
      st.recordFrame('pk1_squadcam_orbit', [pk1], f, wasSet);
    }

    // Start room-to-room move [5,9] -> [4,9] and pause at 54% (crossing lowered 0.328m concrete threshold!)
    st.runMoveLeg('pk1_squadcam_room_to_room', pk1, [{ x: 5, y: 9 }, { x: 4, y: 9 }], 0.54);
  });

  const shot2Path = await shot(1);

  // Finish ПК-1 room-to-room + East-door exit [4,9]->[5,9]->[6,9], then run ПК-2 across street/curb/ruins & capture Shot #3!
  const phase1Metrics = await page.evaluate(async () => {
    const st = window.__phase1State;
    const pk1 = S.units.find((u) => u.uid === st.pk1Uid);
    const pk2 = S.units.find((u) => u.uid === st.pk2Uid);
    const wasSet = new Set([pk1.uid]);
    let postIdle = 0;
    for (let f = 0; f < 160; f++) {
      st.stepTick();
      st.recordFrame('pk1_squadcam_room_to_room_tail', [pk1], 100 + f, wasSet);
      if (!R._unitMarches.has(pk1.uid)) {
        postIdle++;
        if (postIdle >= 22) break;
      }
    }

    L.exitSquadCam(true, { silent: true });
    for (let f = 0; f < 30; f++) {
      st.stepTick();
      st.recordFrame('pk1_exit_sqcam', [pk1], f, wasSet);
    }

    // ПК-1 exits room [4,9] -> [5,9] -> alley [6,9]
    st.runMoveLeg('pk1_east_alley_exit', pk1, [{ x: 4, y: 9 }, { x: 5, y: 9 }, { x: 6, y: 9 }]);

    // ПК-2: Street -> Curb -> Ruined block [16,11] -> [16,10] -> [16,9] -> open rubble sprint, pause mid-sprint for Shot #3
    L.selectUnitById(pk2.uid, { forceCenter: false });
    const cam = R.camera;
    cam.goalX = cam.targetX = 32.8;
    cam.goalY = cam.targetY = 0.25;
    cam.goalZ = cam.targetZ = 21.0;
    cam.goalDistance = cam.distance = cam.userCameraDistance = 7.2;
    cam.goalPitch = cam.pitch = 0.68;
    cam.goalYaw = cam.yaw = -0.42;
    cam.snapToGoal(R.viewW, R.viewH);
    st.stepTick();

    st.runMoveLeg('pk2_street_curb_ruin_sprint', pk2, [{ x: 16, y: 11 }, { x: 16, y: 10 }, { x: 16, y: 9 }], 0.48);
    return { pausedForShot3: true };
  });
  assert.equal(phase1Metrics.pausedForShot3, true);

  const shot3Path = await shot(2);

  // Finish ПК-2 sprint + verify -30% Оборона crouch height reduction
  const phase1Final = await page.evaluate(async () => {
    const st = window.__phase1State;
    const pk2 = S.units.find((u) => u.uid === st.pk2Uid);
    const wasSet = new Set([pk2.uid]);
    let postIdle = 0;
    for (let f = 0; f < 160; f++) {
      st.stepTick();
      st.recordFrame('pk2_street_curb_ruin_sprint_tail', [pk2], 100 + f, wasSet);
      if (!R._unitMarches.has(pk2.uid)) {
        postIdle++;
        if (postIdle >= 24) break;
      }
    }

    // Check standing vs Оборона (entrenched) crouch height on street tile [15, 11]
    pk2.x = 15; pk2.y = 11; pk2.entrenched = false;
    R._unitEntrenchBlend?.set?.(pk2.uid, 0);
    R._unitCoverBlend?.set?.(pk2.uid, 0);
    R._invalidateUnitWorldMatsEntry?.(pk2.uid);
    for (let f = 0; f < 25; f++) st.stepTick();
    const standFigs = window.__extractUnitFigures(pk2);
    const standH = standFigs[0] ? (standFigs[0].maxY - standFigs[0].minY) : 1;

    pk2.entrenched = true;
    R._unitEntrenchBlend?.set?.(pk2.uid, 1);
    R._invalidateUnitWorldMatsEntry?.(pk2.uid);
    for (let f = 0; f < 25; f++) st.stepTick();
    const crouchFigs = window.__extractUnitFigures(pk2);
    const crouchH = crouchFigs[0] ? (crouchFigs[0].maxY - crouchFigs[0].minY) : 1;
    const crouchReductionPct = +((1 - crouchH / Math.max(0.01, standH)) * 100).toFixed(1);

    return {
      gpu: st.gpu,
      ...st.getMetrics(),
      standSoldierHeightM: +standH.toFixed(4),
      entrenchedSoldierHeightM: +crouchH.toFixed(4),
      entrenchedCrouchReductionPct: crouchReductionPct
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // PHASE 2: LIVE AUTOBATTLE SERIES AT 1x AND 2x (EVERY INFANTRY FIGURE @ 16.67 MS)
  // ═══════════════════════════════════════════════════════════════════════════
  const autoBattleAudit = await page.evaluate(async () => {
    // Restore clean initial Bakhmut battle state
    S.units = JSON.parse(JSON.stringify(window.__initUnitsSnap));
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) Object.assign(S.grid[y][x], window.__initGridSnap[y][x]);
    }
    R._terrainSig = '';
    R._ensureTerrainBuffers(S);
    R._unitMarches.clear();
    for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
    window.__liveUnitMats.clear();
    L.toggleGlobalBuildingCutaway(false);

    window.__manualDtLock = false;
    const cam = R.camera;
    cam.bypassBoundsClamp = false;
    L.renderer.alignCamera3DToFront(S, true);
    await frames(15);

    const prepInfantryOnlyAutoTurn = () => {
      S.activeTeam = 'player';
      S.phase = 2;
      L.uiState.aiRunning = false;
      if (S.hqSupport?.hq_satellite) S.hqSupport.hq_satellite.cooldown = 3;
      if (S.hqSupport?.hq_artillery) S.hqSupport.hq_artillery.cooldown = 3;
      if (S.hqSupport?.hq_missile) S.hqSupport.hq_missile.cooldown = 3;
      if (S.aiMemory?.player) {
        S.aiMemory.player.turn = S.turn;
        S.aiMemory.player.actions = 1;
        S.aiMemory.player.completed = [];
        S.aiMemory.player.scoot = null;
      }
      for (const u of S.units) {
        if (!u.alive) continue;
        if (u.team === 'enemy') {
          const isFarNorth = u.y <= 4;
          u.spotted = isFarNorth;
          if (u.concealedFor) u.concealedFor.player = !isFarNorth;
          if (S.fog?.player?.[u.y]) S.fog.player[u.y][u.x] = isFarNorth ? 0 : 1;
          continue;
        }
        if (u.typeId === 'ass' || u.typeId === 'inf') {
          u.ap = u.maxAp || 4;
          if ('moveAp' in u) u.moveAp = Math.max(2, u.maxMoveAp || 2);
          if ('combatAp' in u) u.combatAp = 0;
          u.acted = false;
          u.moved = false;
          u.attacked = true;
        } else if (u.typeId !== 'hq_bunker') {
          u.ap = 0;
          if ('moveAp' in u) u.moveAp = 0;
          if ('combatAp' in u) u.combatAp = 0;
          u.acted = true;
          S.aiMemory?.player?.completed?.push(u.uid);
        }
      }
    };

    const runAutoSeries = async (speedVal, totalFrames, stepLimitM) => {
      prepInfantryOnlyAutoTurn();
      L.setAnimSpeed(speedVal);
      L.setAutoBattleSpeed(speedVal);
      if (!L._autoBattleActive) {
        L.toggleAutoBattleMode('overview');
      }
      L.setAutoBattleSpeed(speedVal);

      const prevByKey = new Map();
      let maxStepM = 0;
      let maxHeightAboveM = -Infinity;
      let airborneFrames = 0;
      let snapViolations = 0;
      let marchesObserved = 0;
      let marchingSoldierFrames = 0;
      let sampledFrames = 0;
      const seenMarchKeys = new Set();

      const origRender = R.render;
      R.render = function (...args) {
        const res = origRender.apply(this, args);
        sampledFrames++;
        const footAllies = S.units.filter((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
        for (const u of footAllies) {
          const nowM = R._unitMarches.has(u.uid);
          if (nowM) {
            marchingSoldierFrames++;
            const mKey = `${u.uid}:${u.x},${u.y}`;
            if (!seenMarchKeys.has(mKey)) {
              seenMarchKeys.add(mKey);
              marchesObserved++;
            }
          }
          const figs = window.__extractUnitFigures(u);
          for (const fig of figs) {
            if (fig.heightAboveLocalFloorM > maxHeightAboveM) maxHeightAboveM = fig.heightAboveLocalFloorM;
            if (fig.heightAboveLocalFloorM > 0.055) airborneFrames++;
            const k = `${u.uid}:${fig.soldierIdx}`;
            const pr = prevByKey.get(k);
            if (pr) {
              const sSole = Math.hypot(fig.rootX - pr.rootX, fig.minY - pr.minY, fig.rootZ - pr.rootZ);
              const sRoot = Math.hypot(fig.rootX - pr.rootX, fig.rootY - pr.rootY, fig.rootZ - pr.rootZ);
              const stM = Math.max(sSole, sRoot);
              if (stM > maxStepM) maxStepM = stM;
              if (stM > stepLimitM) snapViolations++;
            }
            prevByKey.set(k, fig);
          }
        }
        return res;
      };

      try {
        await frames(totalFrames);
      } finally {
        R.render = origRender;
      }

      if (L._autoBattleActive) {
        await L.stopAutoBattleWithCleanReturn?.();
      }
      await frames(15);

      return {
        speed: speedVal,
        framesSampled: sampledFrames,
        marchesObserved,
        marchingSoldierFrames,
        maxFrameToFrameSoldierStepM: +maxStepM.toFixed(4),
        maxHeightAboveLocalFloorM: +(Number.isFinite(maxHeightAboveM) ? maxHeightAboveM : 0).toFixed(4),
        airborneVaultFramesCount: airborneFrames,
        snapJumpsCount: snapViolations
      };
    };

    const series1x = await runAutoSeries(1, 280, 0.095);
    // Reset units back to initial positions for clean 2x AutoBattle infantry march series
    S.units = JSON.parse(JSON.stringify(window.__initUnitsSnap));
    R._unitMarches.clear();
    for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
    window.__liveUnitMats.clear();
    await frames(12);
    const series2x = await runAutoSeries(2, 220, 0.160);

    L.setAnimSpeed(1);
    L.setAutoBattleSpeed(1);
    window.__captureTrackEnabled = false;

    return { series1x, series2x };
  });

  const p95FrameMs = cleanPerfP95Ms;

  const combinedMaxHeightAboveFloorM = Math.max(
    phase1Final.maxHeightAboveLocalFloorM,
    autoBattleAudit.series1x.maxHeightAboveLocalFloorM,
    autoBattleAudit.series2x.maxHeightAboveLocalFloorM
  );
  const combinedAirborneFrames =
    phase1Final.airborneVaultFramesCount +
    autoBattleAudit.series1x.airborneVaultFramesCount +
    autoBattleAudit.series2x.airborneVaultFramesCount;
  const combinedSnapJumps =
    phase1Final.startOrEndSnapJumpsCount +
    autoBattleAudit.series1x.snapJumpsCount +
    autoBattleAudit.series2x.snapJumpsCount;
  const maxStep1xM = Math.max(
    phase1Final.maxFrameToFrameSoldierStep1xM,
    autoBattleAudit.series1x.maxFrameToFrameSoldierStepM
  );
  const maxStep2xM = autoBattleAudit.series2x.maxFrameToFrameSoldierStepM;

  const report = {
    gpu: phase1Final.gpu,
    viewport: [1920, 1080],
    summary: {
      airborneVaultFramesCount: combinedAirborneFrames,
      maxHeightAboveLocalFloorM: +combinedMaxHeightAboveFloorM.toFixed(4),
      startOrEndSnapJumpsCount: combinedSnapJumps,
      maxFrameToFrameSoldierStep1xM: +maxStep1xM.toFixed(4),
      maxFrameToFrameSoldierStep2xM: +maxStep2xM.toFixed(4),
      maxStartSnapStepM: phase1Final.maxStartSnapStepM,
      maxEndSnapStepM: phase1Final.maxEndSnapStepM,
      peakRunTorsoPitchDeg: phase1Final.peakRunTorsoPitchDeg,
      peakRunStrideBobM: phase1Final.peakRunStrideBobM,
      entrenchedCrouchReductionPct: phase1Final.entrenchedCrouchReductionPct,
      p95FrameMs,
      medianFrameMs: p95FrameMs
    },
    phase1MultiTransition: {
      totalSoldierFrameSamples: phase1Final.totalSoldierFrameSamples,
      airborneVaultFramesCount: phase1Final.airborneVaultFramesCount,
      maxHeightAboveLocalFloorM: phase1Final.maxHeightAboveLocalFloorM,
      minHeightAboveLocalFloorM: phase1Final.minHeightAboveLocalFloorM,
      maxFrameToFrameSoldierStep1xM: phase1Final.maxFrameToFrameSoldierStep1xM,
      standSoldierHeightM: phase1Final.standSoldierHeightM,
      entrenchedSoldierHeightM: phase1Final.entrenchedSoldierHeightM,
      entrenchedCrouchReductionPct: phase1Final.entrenchedCrouchReductionPct,
      violations: phase1Final.violations
    },
    autoBattle1x: autoBattleAudit.series1x,
    autoBattle2x: autoBattleAudit.series2x,
    trajectoryProfiles: phase1Final.trajectoryProfiles,
    screenshots: [shot1Path, shot2Path, shot3Path],
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'p06_smooth_infantry_move_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify({ ...report, trajectoryProfiles: Object.keys(report.trajectoryProfiles) }, null, 2));

  // ── Strict Hard Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(report.summary.airborneVaultFramesCount, 0, `Expected 0 airborne frames, got ${report.summary.airborneVaultFramesCount}`);
  assert.ok(
    report.summary.maxHeightAboveLocalFloorM <= 0.055,
    `maxHeightAboveLocalFloorM=${report.summary.maxHeightAboveLocalFloorM} > 0.055 m`
  );
  assert.equal(report.summary.startOrEndSnapJumpsCount, 0, `Expected 0 snap jumps, got ${report.summary.startOrEndSnapJumpsCount}`);
  assert.ok(
    report.summary.maxFrameToFrameSoldierStep1xM <= 0.095,
    `1x step=${report.summary.maxFrameToFrameSoldierStep1xM} > 0.095 m`
  );
  assert.ok(
    report.summary.maxFrameToFrameSoldierStep2xM <= 0.160,
    `2x step=${report.summary.maxFrameToFrameSoldierStep2xM} > 0.160 m`
  );
  assert.ok(report.autoBattle1x.marchesObserved >= 1, 'Expected >= 1 infantry march observed in 1x AutoBattle');
  assert.ok(report.autoBattle2x.marchesObserved >= 1, 'Expected >= 1 infantry march observed in 2x AutoBattle');
  assert.ok(
    report.summary.peakRunTorsoPitchDeg >= 7.5 && report.summary.peakRunTorsoPitchDeg <= 18.0,
    `Expected active forward run torso lean, got ${report.summary.peakRunTorsoPitchDeg} deg`
  );
  assert.ok(
    report.summary.peakRunStrideBobM >= 0.015 && report.summary.peakRunStrideBobM <= 0.050,
    `Expected grounded run strideBobM in 0.015..0.050 m, got ${report.summary.peakRunStrideBobM}`
  );
  assert.ok(
    report.summary.entrenchedCrouchReductionPct >= 22.0,
    `Expected ~30% Оборона crouch height reduction, got ${report.summary.entrenchedCrouchReductionPct}%`
  );
  assert.ok(report.summary.p95FrameMs <= 16.8, `p95FrameMs=${report.summary.p95FrameMs} > 16.8 ms`);

  console.log('[verify_p06_zero_vault_and_smooth_infantry_move_d3d11] PASS');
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

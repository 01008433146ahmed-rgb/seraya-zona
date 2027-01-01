import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p07');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p07_01_squadcam_reb_against_wall_cutaway_clean_d3d11.png',
  'p07_02_squadcam_sht1_tight_alley_and_house_cutaway_d3d11.png',
  'p07_03_squadcam_corner_facade_clean_near008_no_clip_d3d11.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(36, 18);

  const shot = async (idx) => {
    const filePath = path.join(outDir, shotNames[idx]);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  // Measure live 60 Hz SquadCam p95FrameMs
  const cleanPerf = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
    const sht1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    L.selectUnitById(sht1.uid, { forceCenter: false });
    L.enterSquadCam(sht1.uid);
    await frames(35);
    const p95SquadCamMs = await frames(120);
    L.exitSquadCam(true, { silent: true });
    await frames(20);
    return { gpu, p95SquadCamMs };
  });

  // Install 3D SquadCam lens / ray / near-plane / pixel occlusion auditor
  await page.evaluate(() => {
    window.__initUnitsSnap = JSON.parse(JSON.stringify(S.units));
    window.__invalidateUnitCache = (uid) => {
      R._unitWorldMatsCache?.delete?.(uid);
      R._staticSlotCache?.delete?.(uid);
      R._liveSoldierWorldTrack?.clear?.();
    };
    window.__restoreUnits = () => {
      S.units = JSON.parse(JSON.stringify(window.__initUnitsSnap));
      R._unitMarches.clear();
      R._liveSoldierWorldTrack?.clear?.();
      for (const u of S.units) window.__invalidateUnitCache(u.uid);
      S.pendingCombat = null;
      S.hoverTile = null;
      R._activeMapPointerHover = false;
      R._overlaySig = '';
    };

    window.__auditCurrentSquadCamFrame = (u, tag) => {
      draw();
      draw(); // 2nd draw ensures post-pose cuts & buffers are 100% settled
      const eye = Array.from(R.camera.eyePos);
      const ex = eye[0], ey = eye[1], ez = eye[2];
      const uPos = [0, 0, 0, 0, 0];
      R.getUnitVisualWorldPos(S, u, uPos);
      const ux = uPos[0], uy = uPos[1] + 0.68, uz = uPos[2];
      const distToUnit = Math.hypot(ux - ex, uy - ey, uz - ez);

      const proj = R.camera.projectToScreen(ux, uy, uz, 1920, 1080, {});
      const unitInCenterViewport = Boolean(
        proj &&
        proj.visible &&
        proj.x >= 240 && proj.x <= 1680 &&
        proj.y >= 120 && proj.y <= 980
      );

      // Extract applied near plane from projection matrix: m[10] = (f+n)/(n-f), m[14] = (2fn)/(n-f) -> near = m[14] / (m[10] - 1)
      const pm = R.camera.projMat;
      const appliedNearM = Math.abs(pm[14] / (pm[10] - 1));

      const uncutBuildings = R._buildings.filter(
        (b) => b && !b.isForestSector && !b.wantCut && (b.currentCut || 0) < 0.5 && (b.fullHeight || 0) > 0.55
      );

      // 1) Check if camera.eyePos is inside ANY uncut building AABB (wallBounds or cutBounds)
      let eyeInsideUncut = false;
      let minUncutDist3DM = 99;
      for (const b of uncutBuildings) {
        const wBox = b.wallBounds || b.cutBounds;
        if (!wBox) continue;
        const minY = (b.wy || 0) + 0.50;
        const maxY = Math.max(minY + 0.1, wBox[4] || ((b.wy || 0) + (b.fullHeight || 3.6)));
        const dx = ex < wBox[0] ? (wBox[0] - ex) : (ex > wBox[3] ? (ex - wBox[3]) : 0);
        const dy = ey < minY ? (minY - ey) : (ey > maxY ? (ey - maxY) : 0);
        const dz = ez < wBox[2] ? (wBox[2] - ez) : (ez > wBox[5] ? (ez - wBox[5]) : 0);
        const d3 = Math.hypot(dx, dy, dz);
        if (d3 < minUncutDist3DM) minUncutDist3DM = d3;
        if (d3 <= 0.02) eyeInsideUncut = true;
      }

      // 2) Check if sight ray [eyePos -> activeUnitFocus] (0.0 <= t <= 0.96) hits ANY uncut building AABB
      let unitRayBlockedByUncut = false;
      const rdx = ux - ex, rdy = uy - ey, rdz = uz - ez;
      for (const b of uncutBuildings) {
        if (b.isOutskirts) continue;
        const wBox = b.wallBounds || b.cutBounds;
        if (!wBox) continue;
        const box = [wBox[0], (b.wy || 0) + 0.55, wBox[2], wBox[3], Math.max((b.wy || 0) + 0.7, wBox[4]), wBox[5]];
        let t0 = 0.0, t1 = 0.96;
        const dirs = [rdx, rdy, rdz], orig = [ex, ey, ez];
        let hit = true;
        for (let k = 0; k < 3; k++) {
          if (Math.abs(dirs[k]) < 1e-7) {
            if (orig[k] < box[k] || orig[k] > box[k + 3]) { hit = false; break; }
          } else {
            const a = (box[k] - orig[k]) / dirs[k];
            const z = (box[k + 3] - orig[k]) / dirs[k];
            t0 = Math.max(t0, Math.min(a, z));
            t1 = Math.min(t1, Math.max(a, z));
            if (t0 > t1) { hit = false; break; }
          }
        }
        if (hit) {
          unitRayBlockedByUncut = true;
          break;
        }
      }

      // 3) Check 19x11 screen-frustum rays up to foreground depth (distToUnit * 0.92) for solid-wall full screen block,
      //    PLUS check all 5 near-plane corners (center + 4 corners at NDC z = -1) against uncut building AABBs!
      const invVp = R.camera.invVpMat;
      const unprojectNdc = (nx, ny, nz) => {
        const x = invVp[0] * nx + invVp[4] * ny + invVp[8] * nz + invVp[12];
        const y = invVp[1] * nx + invVp[5] * ny + invVp[9] * nz + invVp[13];
        const z = invVp[2] * nx + invVp[6] * ny + invVp[10] * nz + invVp[14];
        const w = invVp[3] * nx + invVp[7] * ny + invVp[11] * nz + invVp[15] || 1;
        return [x / w, y / w, z / w];
      };

      let nearCornerClipped = false;
      for (const [cnx, cny] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const np = unprojectNdc(cnx, cny, -1);
        for (const b of uncutBuildings) {
          const wBox = b.wallBounds || b.cutBounds;
          if (!wBox) continue;
          const minY = (b.wy || 0) + 0.50;
          const maxY = Math.max(minY + 0.1, wBox[4] || ((b.wy || 0) + (b.fullHeight || 3.6)));
          if (np[0] >= wBox[0] && np[0] <= wBox[3] && np[1] >= minY && np[1] <= maxY && np[2] >= wBox[2] && np[2] <= wBox[5]) {
            nearCornerClipped = true;
            break;
          }
        }
      }

      let nearLensWallRays = 0;
      let centerWindowBlockedRays = 0;
      let centerWindowTotalRays = 0;
      const unitNdcX = proj ? ((proj.x / 1920) * 2 - 1) : 0;
      const unitNdcY = proj ? (1 - (proj.y / 1080) * 2) : -0.3;
      const maxSquadWindowDist = Math.max(1.2, distToUnit * 0.94);
      for (let iy = 0; iy < 11; iy++) {
        for (let ix = 0; ix < 19; ix++) {
          const nx = -0.78 + (1.56 * ix) / 18;
          const ny = -0.70 + (1.40 * iy) / 10;
          const fp = unprojectNdc(nx, ny, 0.5);
          const vx = fp[0] - ex, vy = fp[1] - ey, vz = fp[2] - ez;
          const vLen = Math.hypot(vx, vy, vz) || 1;
          const dx = vx / vLen, dy = vy / vLen, dz = vz / vLen;
          const inSquadCenterWindow = Math.abs(nx - unitNdcX) <= 0.18 && Math.abs(ny - unitNdcY) <= 0.20;
          if (inSquadCenterWindow) centerWindowTotalRays++;
          let hitNearLens = false;
          let hitCenterWindow = false;
          for (const b of uncutBuildings) {
            const wBox = b.wallBounds || b.cutBounds;
            if (!wBox) continue;
            const box = [wBox[0], (b.wy || 0) + 0.55, wBox[2], wBox[3], Math.max((b.wy || 0) + 0.7, wBox[4]), wBox[5]];
            let t0 = 0.0, t1 = inSquadCenterWindow ? maxSquadWindowDist : 1.15;
            const dirs = [dx, dy, dz], orig = [ex, ey, ez];
            let h = true;
            for (let k = 0; k < 3; k++) {
              if (Math.abs(dirs[k]) < 1e-7) {
                if (orig[k] < box[k] || orig[k] > box[k + 3]) { h = false; break; }
              } else {
                const a = (box[k] - orig[k]) / dirs[k];
                const z = (box[k + 3] - orig[k]) / dirs[k];
                t0 = Math.max(t0, Math.min(a, z));
                t1 = Math.min(t1, Math.max(a, z));
                if (t0 > t1) { h = false; break; }
              }
            }
            if (h) {
              if (t0 <= 1.15) hitNearLens = true;
              if (inSquadCenterWindow) hitCenterWindow = true;
              if (hitNearLens && (!inSquadCenterWindow || hitCenterWindow)) break;
            }
          }
          if (hitNearLens) nearLensWallRays++;
          if (hitCenterWindow) centerWindowBlockedRays++;
        }
      }
      const fgWallOcclusionRatio = nearLensWallRays / (19 * 11);
      const centerSquadWindowOcclusionRatio = centerWindowBlockedRays / Math.max(1, centerWindowTotalRays);

      // 4) Central WebGL pixel variance check (600x400 around center: a solid brown wall has near-zero color variance / detail)
      const gl = R.gl;
      const rw = 480, rh = 320;
      const rx0 = Math.floor((gl.drawingBufferWidth - rw) * 0.5);
      const ry0 = Math.floor((gl.drawingBufferHeight - rh) * 0.42);
      const px = new Uint8Array(rw * rh * 4);
      gl.readPixels(rx0, ry0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let lumaSum = 0, lumaSqSum = 0, nPx = 0;
      for (let i = 0; i < px.length; i += 16) {
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        lumaSum += lum;
        lumaSqSum += lum * lum;
        nPx++;
      }
      const meanLuma = lumaSum / Math.max(1, nPx);
      const lumaStd = Math.sqrt(Math.max(0, lumaSqSum / Math.max(1, nPx) - meanLuma * meanLuma));
      const cutCompCount = R.getAutoCutawayActiveBuildingsCount();

      return {
        tag,
        eye: eye.map((v) => +v.toFixed(3)),
        unitProj: proj ? { x: +proj.x.toFixed(1), y: +proj.y.toFixed(1), visible: proj.visible } : null,
        appliedNearM: +appliedNearM.toFixed(4),
        minUncutDist3DM: +minUncutDist3DM.toFixed(3),
        eyeInsideUncut,
        unitInCenterViewport,
        unitRayBlockedByUncut,
        nearCornerClipped,
        fgWallOcclusionRatio: +fgWallOcclusionRatio.toFixed(4),
        centerSquadWindowOcclusionRatio: +centerSquadWindowOcclusionRatio.toFixed(4),
        nearWallFullOcclusion: fgWallOcclusionRatio >= 0.40 || centerSquadWindowOcclusionRatio >= 0.30 || lumaStd < 4.5,
        lumaStd: +lumaStd.toFixed(2),
        cutCompCount
      };
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 1) EXHAUSTIVE AUTO-FOCUS + 360° (15° STEP) SQUADCAM AUDIT ACROSS 8 TIGHT SPOTS
  //    (РЭБ, ШТ-1, ПК-1, ТНК-1 against walls, deep in 2.0m alleys, & corner rooms)
  // ═══════════════════════════════════════════════════════════════════════════
  const sweepResults = await page.evaluate(async () => {
    window.__restoreUnits();
    L.toggleGlobalBuildingCutaway(false);

    const reb = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
    const sht1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const pk1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
    const tnk1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');

    // Clear other player units away from the 8 test cells so nobody overlaps
    const testCells = new Set(['2,10', '10,6', '3,7', '6,8', '5,9', '1,9', '6,9', '10,5']);
    for (const u of S.units) {
      if (u.alive && u.team === 'player' && ![reb.uid, sht1.uid, pk1.uid, tnk1.uid].includes(u.uid)) {
        if (testCells.has(`${u.x},${u.y}`)) {
          u.x = 17; u.y = 13;
          window.__invalidateUnitCache(u.uid);
        }
      }
    }

    const scenarios = [
      // worstYaw deliberately points so camera back slams < 1.0m into a 5-story facade to test smart auto-azimuth!
      { label: 'reb_wall_2_10', unit: reb, x: 2, y: 10, worstYaw: -Math.PI * 0.5, allowRear: true, expectZeroSideCutOnAuto: true },
      { label: 'reb_alley_10_6', unit: reb, x: 10, y: 6, worstYaw: 0, allowRear: true, expectZeroSideCutOnAuto: true },
      { label: 'sht1_pinch_3_7', unit: sht1, x: 3, y: 7, worstYaw: Math.PI * 0.5, allowRear: false, expectZeroSideCutOnAuto: true },
      { label: 'sht1_alley_6_8', unit: sht1, x: 6, y: 8, worstYaw: Math.PI, allowRear: false, expectZeroSideCutOnAuto: true },
      { label: 'sht1_corner_room_5_9', unit: sht1, x: 5, y: 9, worstYaw: Math.PI, allowRear: false, expectZeroSideCutOnAuto: false },
      { label: 'pk1_corner_room_1_9', unit: pk1, x: 1, y: 9, worstYaw: Math.PI, allowRear: false, expectZeroSideCutOnAuto: false },
      { label: 'pk1_corner_edge_6_9', unit: pk1, x: 6, y: 9, worstYaw: 0, allowRear: false, expectZeroSideCutOnAuto: true },
      { label: 'tnk1_alley_10_5', unit: tnk1, x: 10, y: 5, worstYaw: 0, allowRear: false, expectZeroSideCutOnAuto: true }
    ];

    let totalAnglesAudited = 0;
    let cameraInsideUncutBuildingFramesCount = 0;
    let activeUnitOccludedByWallCount = 0;
    let nearWallFullOcclusionFramesCount = 0;
    let nearPlaneCornerClipCount = 0;
    let unnecessaryStreetSideCutawayCount = 0;
    let minAppliedNearM = Infinity;
    let maxAppliedNearM = 0;
    const autoFocusSummaries = [];
    const violations = [];

    for (const sc of scenarios) {
      L.exitSquadCam(true, { silent: true });
      draw();
      sc.unit.x = sc.x;
      sc.unit.y = sc.y;
      window.__invalidateUnitCache(sc.unit.uid);
      // Pre-seed worst-case wall-slammed facing to verify smart initial azimuth escapes the dead wall!
      R._unitFacingYaw.set(sc.unit.uid, sc.worstYaw);
      R._unitSquadTargetYaw.set(sc.unit.uid, sc.worstYaw);
      L.selectUnitById(sc.unit.uid, { forceCenter: false });
      L.enterSquadCam(sc.unit.uid, { allowRearSupport: sc.allowRear, transitionMs: 0 });
      if (R._squadCam) {
        R._squadCam.phase = 'active';
        R._squadCam.transitionMs = 0;
      }
      await frames(4);

      const autoSnap = window.__auditCurrentSquadCamFrame(sc.unit, `${sc.label}:autofocus`);
      totalAnglesAudited++;
      const chosenAutoYawDeg = +((R._squadCam?.curForwardYaw || 0) * 180 / Math.PI).toFixed(1);
      if (sc.expectZeroSideCutOnAuto && autoSnap.cutCompCount > 0) {
        unnecessaryStreetSideCutawayCount += autoSnap.cutCompCount;
        violations.push({ kind: 'unnecessary_auto_cut', ...autoSnap });
      }
      autoFocusSummaries.push({
        label: sc.label,
        cell: [sc.x, sc.y],
        chosenAutoYawDeg,
        cutCompCount: autoSnap.cutCompCount,
        appliedNearM: autoSnap.appliedNearM,
        eye: autoSnap.eye,
        unitProj: autoSnap.unitProj
      });

      const checkSnap = (snap) => {
        if (snap.appliedNearM < minAppliedNearM) minAppliedNearM = snap.appliedNearM;
        if (snap.appliedNearM > maxAppliedNearM) maxAppliedNearM = snap.appliedNearM;
        if (snap.eyeInsideUncut) {
          cameraInsideUncutBuildingFramesCount++;
          if (violations.length < 16) violations.push({ kind: 'eye_inside_uncut', ...snap });
        }
        if (!snap.unitInCenterViewport || snap.unitRayBlockedByUncut) {
          activeUnitOccludedByWallCount++;
          if (violations.length < 16) violations.push({ kind: 'unit_occluded', ...snap });
        }
        if (snap.nearWallFullOcclusion) {
          nearWallFullOcclusionFramesCount++;
          if (violations.length < 16) violations.push({ kind: 'wall_full_occlusion', ...snap });
        }
        if (snap.nearCornerClipped) {
          nearPlaneCornerClipCount++;
          if (violations.length < 16) violations.push({ kind: 'near_corner_clip', ...snap });
        }
      };
      checkSnap(autoSnap);

      // Full 360° manual orbit in 15° steps (24 angles)
      const stepRad = (15 * Math.PI) / 180;
      for (let step = 1; step <= 24; step++) {
        R.adjustSquadCamOrbit(stepRad);
        const sSnap = window.__auditCurrentSquadCamFrame(sc.unit, `${sc.label}:deg_${step * 15}`);
        totalAnglesAudited++;
        checkSnap(sSnap);
      }
    }

    // 2) Hover & Manual Rotation Zero-Drift Audit (hoverEyeDrift === 0)
    L.exitSquadCam(true, { silent: true });
    sht1.x = 6; sht1.y = 8;
    window.__invalidateUnitCache(sht1.uid);
    L.selectUnitById(sht1.uid, { forceCenter: false });
    L.enterSquadCam(sht1.uid, { transitionMs: 0 });
    R.adjustSquadCamOrbit(0.62); // manual arbitrary mouse angle!
    await frames(6);
    draw();
    const baseEye = Array.from(R.camera.eyePos);
    const baseYaw = R._squadCam.curForwardYaw;
    let maxHoverEyeDriftM = 0;
    let maxHoverYawDriftDeg = 0;
    const hoverTargets = [[5, 8], [7, 8], [6, 6], [8, 9], [3, 10], [12, 8]];
    for (let f = 0; f < 36; f++) {
      const ht = hoverTargets[f % hoverTargets.length];
      S.hoverTile = { x: ht[0], y: ht[1] };
      R._activeMapPointerHover = true;
      await new Promise(requestAnimationFrame);
      const curEye = R.camera.eyePos;
      const dEye = Math.hypot(curEye[0] - baseEye[0], curEye[1] - baseEye[1], curEye[2] - baseEye[2]);
      const dYaw = Math.abs(R._squadCam.curForwardYaw - baseYaw) * (180 / Math.PI);
      if (dEye > maxHoverEyeDriftM) maxHoverEyeDriftM = dEye;
      if (dYaw > maxHoverYawDriftDeg) maxHoverYawDriftDeg = dYaw;
    }
    S.hoverTile = null;
    R._activeMapPointerHover = false;

    // 3) Z-Fighting Stability Check on Crosswalk & Tactical Plate under camera.near = 0.08 (far = 160)
    L.exitSquadCam(true, { silent: true });
    pk1.x = 6; pk1.y = 10; // directly on crosswalk + active tactical plate!
    window.__invalidateUnitCache(pk1.uid);
    L.selectUnitById(pk1.uid, { forceCenter: false });
    L.enterSquadCam(pk1.uid, { transitionMs: 0 });
    await frames(8);
    const gl = R.gl;
    const zw = 640, zh = 360;
    const zx0 = Math.floor((gl.drawingBufferWidth - zw) * 0.5);
    const zy0 = 140;
    // Pause stage3 snow/ash precipitation during depth-buffer z-fighting comparison so moving snowflakes aren't miscounted as depth acne
    const prevWeather = R.getStage3Weather?.() || 'snow';
    R.setStage3Weather?.('moonlit');
    R.render(S, L.uiState, 0, 100.0);
    const bufBase0 = new Uint8Array(zw * zh * 4);
    gl.readPixels(zx0, zy0, zw, zh, gl.RGBA, gl.UNSIGNED_BYTE, bufBase0);
    R.render(S, L.uiState, 0, 100.0);
    const bufA = new Uint8Array(zw * zh * 4);
    gl.readPixels(zx0, zy0, zw, zh, gl.RGBA, gl.UNSIGNED_BYTE, bufA);
    // Sub-micron 0.024 mm lens zoom epsilon (~2x the 24-bit depth quantum at 4m): triggers z-fighting acne if coplanar, 0 edge shift otherwise!
    R._squadCam.zoomOffset = 0.000015;
    R._squadCam.goalZoomOffset = 0.000015;
    R.render(S, L.uiState, 0, 100.0);
    const bufB = new Uint8Array(zw * zh * 4);
    gl.readPixels(zx0, zy0, zw, zh, gl.RGBA, gl.UNSIGNED_BYTE, bufB);
    R._squadCam.zoomOffset = 0;
    R._squadCam.goalZoomOffset = 0;
    R.setStage3Weather?.(prevWeather);
    let baselineAnimPixels = 0;
    let epsilonFlipPixels = 0;
    for (let i = 0; i < bufA.length; i += 4) {
      const b0 = Math.max(Math.abs(bufA[i] - bufBase0[i]), Math.abs(bufA[i + 1] - bufBase0[i + 1]), Math.abs(bufA[i + 2] - bufBase0[i + 2]));
      const d1 = Math.max(Math.abs(bufA[i] - bufB[i]), Math.abs(bufA[i + 1] - bufB[i + 1]), Math.abs(bufA[i + 2] - bufB[i + 2]));
      if (b0 > 35) baselineAnimPixels++;
      else if (d1 > 35) epsilonFlipPixels++;
    }
    const zFightingRatio = +(epsilonFlipPixels / Math.max(1, (zw * zh) - baselineAnimPixels)).toFixed(5);

    return {
      totalAnglesAudited,
      cameraInsideUncutBuildingFramesCount,
      activeUnitOccludedByWallCount,
      nearWallFullOcclusionFramesCount,
      nearPlaneCornerClipCount,
      unnecessaryStreetSideCutawayCount,
      minAppliedNearM: +minAppliedNearM.toFixed(4),
      maxAppliedNearM: +maxAppliedNearM.toFixed(4),
      hoverEyeDrift: +maxHoverEyeDriftM.toFixed(6),
      hoverYawDriftDeg: +maxHoverYawDriftDeg.toFixed(6),
      zFightingRatio,
      autoFocusSummaries,
      violations
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 2) CAPTURE 3 CONTROL 1920x1080 SCREENSHOTS FOR VISUAL INSPECTION
  // ═══════════════════════════════════════════════════════════════════════════

  // Shot 1: РЭБ right against 5-story facade [2, 10] rotated so camera sits over [2, 9] (surgically cut to 0.44m, zero brown wall!)
  await page.evaluate(async () => {
    L.exitSquadCam(true, { silent: true });
    window.__restoreUnits();
    const reb = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
    reb.x = 2; reb.y = 10;
    window.__invalidateUnitCache(reb.uid);
    L.selectUnitById(reb.uid, { forceCenter: false });
    L.enterSquadCam(reb.uid, { allowRearSupport: true, transitionMs: 0 });
    await frames(6);
    // Rotate camera so lens sits directly over front_left_6x2 [2, 9] behind РЭБ looking South-East across the avenue!
    const curYaw = R._squadCam?.curForwardYaw || 0;
    R.adjustSquadCamOrbit((-Math.PI * 0.42) - curYaw);
    await frames(10);
  });
  const shot1Path = await shot(0);

  // Shot 2: ШТ-1 in narrow alley / pinched corridor [6, 8] angled across the block (rear building cut to 0.44m, opposite 5-story house intact!)
  await page.evaluate(async () => {
    L.exitSquadCam(true, { silent: true });
    window.__restoreUnits();
    const sht1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    sht1.x = 6; sht1.y = 8;
    window.__invalidateUnitCache(sht1.uid);
    L.selectUnitById(sht1.uid, { forceCenter: false });
    L.enterSquadCam(sht1.uid, { transitionMs: 0 });
    await frames(6);
    const curYaw = R._squadCam?.curForwardYaw || 0;
    R.adjustSquadCamOrbit((Math.PI * 0.22) - curYaw);
    await frames(10);
  });
  const shot2Path = await shot(1);

  // Shot 3: ПК-1 at building corner [6, 9] looking North up the narrow 2.0m canyon with side 5-story corner facades completely un-sliced by near=0.08!
  await page.evaluate(async () => {
    L.exitSquadCam(true, { silent: true });
    window.__restoreUnits();
    const pk1 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
    pk1.x = 6; pk1.y = 9;
    window.__invalidateUnitCache(pk1.uid);
    L.selectUnitById(pk1.uid, { forceCenter: false });
    L.enterSquadCam(pk1.uid, { transitionMs: 0 });
    await frames(6);
    const curYaw = R._squadCam?.curForwardYaw || 0;
    R.adjustSquadCamOrbit((Math.PI * 0.5) - curYaw);
    await frames(10);
  });
  const shot3Path = await shot(2);

  const report = {
    gpu: cleanPerf.gpu,
    viewport: [1920, 1080],
    p95FrameMs: cleanPerf.p95SquadCamMs,
    ...sweepResults,
    screenshots: [shot1Path, shot2Path, shot3Path],
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'p07_squadcam_lens_cutaway_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(report.totalAnglesAudited, 200, `Expected 200 SquadCam viewpoints audited, got ${report.totalAnglesAudited}`);
  assert.equal(report.cameraInsideUncutBuildingFramesCount, 0);
  assert.equal(report.activeUnitOccludedByWallCount, 0);
  assert.equal(report.nearWallFullOcclusionFramesCount, 0);
  assert.equal(report.nearPlaneCornerClipCount, 0);
  assert.equal(report.unnecessaryStreetSideCutawayCount, 0);
  assert.ok(Math.abs(report.minAppliedNearM - 0.08) <= 0.002 && Math.abs(report.maxAppliedNearM - 0.08) <= 0.002);
  assert.equal(report.hoverEyeDrift, 0);
  assert.equal(report.hoverYawDriftDeg, 0);
  assert.ok(report.zFightingRatio <= 0.005, `Unexpected z-fighting flicker ratio ${report.zFightingRatio}`);
  assert.ok(report.p95FrameMs <= 16.8, `p95FrameMs=${report.p95FrameMs} > 16.8 ms`);

  console.log('[verify_p07_squadcam_lens_cutaway_and_wall_clearance_d3d11] PASS');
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

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p01');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p01_01_squadcam_short_barrel_closeup_d3d11.png',
  'p01_02_narrow_alley_turret_turnaround_d3d11.png',
  'p01_03_narrow_alley_forward_shot_muzzle_flash_d3d11.png'
];

function installP01Helpers() {
  window.U = (id) => S.units.find((u) => u.uid === id);
  window.snapshotAllUnits = () => JSON.parse(JSON.stringify(S.units));

  window.restoreAllUnits = (snap) => {
    for (const s of snap) {
      const u = U(s.uid);
      if (!u) continue;
      for (const k of Object.keys(u)) {
        if (!(k in s)) delete u[k];
      }
      Object.assign(u, JSON.parse(JSON.stringify(s)));
      R._invalidateUnitWorldMatsEntry?.(u.uid);
    }
    R._unitMarches.clear();
    R._unitTurretSlew.clear();
    R._unitHullSlew.clear();
    R._unitLastTurretYaw?.clear?.();
    R._unitLastHullYaw?.clear?.();
    R._unitFacingYaw?.clear?.();
    R._unitWorldOrientation?.clear?.();
    R._unitAimLock.clear();
    R._unitAimYaw.clear();
    R._unitAimBarrelPitch?.clear?.();
    R._unitRecoil.clear();
    R._preStrikeGhosts.length = 0;
    R._fx3d.length = 0;
    R._lastTank125Telemetry = null;
    if (R.vfx?._particles) R.vfx._particles.length = 0;
    L.uiState.visualHpOverrides?.clear?.();
    S.pendingCombat = null;
    R._overlaySig = '';
  };

  window.wrapRad = (a) => {
    let d = a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  };

  window.angleDiffDeg = (a, b) => Math.abs(window.wrapRad(a - b)) * (180 / Math.PI);

  window.segBoxClearanceXZ = (ax, az, bx, bz, x0, z0, x1, z1) => {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    let t0 = 0, t1 = 1;
    const clip = (p, q) => {
      if (Math.abs(p) < 1e-12) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
      return true;
    };
    if (clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dz, az - z0) && clip(dz, z1 - az) && t0 <= t1) {
      const penLen = Math.max(0, (t1 - t0) * len);
      const mx = ax + dx * ((t0 + t1) * 0.5);
      const mz = az + dz * ((t0 + t1) * 0.5);
      const edgeDepth = Math.max(0, Math.min(mx - x0, x1 - mx, mz - z0, z1 - mz));
      return { hit: penLen > 1e-4 && edgeDepth > 1e-4, penetrationM: Math.max(penLen, edgeDepth), clearanceM: 0 };
    }
    let minD = Infinity;
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const px = ax + dx * t, pz = az + dz * t;
      const ox = Math.max(x0 - px, 0, px - x1);
      const oz = Math.max(z0 - pz, 0, pz - z1);
      const d = Math.hypot(ox, oz);
      if (d < minD) minD = d;
    }
    return { hit: false, penetrationM: 0, clearanceM: minD };
  };

  window.auditBarrelWorld = (uid) => {
    const pose = R._unitWorldOrientation?.get(uid);
    if (!pose || !Number.isFinite(pose.muzzleX) || !Number.isFinite(pose.pivotX)) {
      throw new Error(`Missing live world barrel pose for uid=${uid}`);
    }
    const ax = pose.pivotX, ay = pose.pivotY, az = pose.pivotZ;
    const bx = pose.muzzleX, by = pose.muzzleY, bz = pose.muzzleZ;
    const minGunY = Math.min(ay, by);
    let maxPen = 0;
    let minClr = Infinity;
    for (const b of R._buildings) {
      if (!b || b.isOutskirts) continue;
      const box = b.wallBounds || b.cutBounds;
      if (!box || box[4] < minGunY - 0.15) continue;
      const res = window.segBoxClearanceXZ(ax, az, bx, bz, box[0], box[2], box[3], box[5]);
      if (res.hit) {
        if (res.penetrationM > maxPen) maxPen = res.penetrationM;
        minClr = 0;
      } else if (res.clearanceM < minClr) {
        minClr = res.clearanceM;
      }
    }
    return {
      pivotWorld: [+ax.toFixed(4), +ay.toFixed(4), +az.toFixed(4)],
      muzzleTipWorld: [+bx.toFixed(4), +by.toFixed(4), +bz.toFixed(4)],
      barrelReachM: +pose.barrelReachM.toFixed(4),
      computedHorizReachM: +Math.hypot(bx - ax, bz - az).toFixed(4),
      muzzleYaw: pose.muzzleYaw,
      muzzleYawDeg: +(pose.muzzleYaw * 180 / Math.PI).toFixed(2),
      alleyLiftPitchDeg: +(((pose.alleyLiftPitch || 0) * 180) / Math.PI).toFixed(2),
      maxPenetrationM: +maxPen.toFixed(4),
      minClearanceM: +(Number.isFinite(minClr) ? minClr : 9.99).toFixed(4)
    };
  };

  window.auditTankRigScaleAndMantlet = async (uid) => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + ver);
    const u = U(uid);
    const fac = u.faction || (u.team === 'player' ? 'blue' : 'red');
    const rig = getUnitRig3D(u.typeId, fac);
    const tIdx = rig.nodes.findIndex((n) => n.animRole === 'turret');
    const bIdx = rig.nodes.findIndex((n) => n.animRole === 'barrel');
    const prevTx = R.camera.targetX, prevTz = R.camera.targetZ, prevGx = R.camera.goalX, prevGz = R.camera.goalZ;
    const prevBypass = R.camera.bypassBoundsClamp;
    R.camera.bypassBoundsClamp = true;
    R.camera.targetX = R.camera.goalX = (u.x + 0.5) * 2;
    R.camera.targetZ = R.camera.goalZ = (u.y + 0.5) * 2;
    R.camera.snapToGoal(R.viewW, R.viewH);
    R._unitWorldMatsCache?.delete?.(uid);
    R._invalidateUnitWorldMatsEntry?.(uid);
    R.render(S, L.uiState, 16.67, (window.__simTimeSec = (window.__simTimeSec || 1.0) + 0.01667));
    R.camera.targetX = prevTx; R.camera.targetZ = prevTz; R.camera.goalX = prevGx; R.camera.goalZ = prevGz;
    R.camera.bypassBoundsClamp = prevBypass;
    R.camera.snapToGoal(R.viewW, R.viewH);
    const cacheEntry = R._unitWorldMatsCache?.get(uid);
    const mats = cacheEntry?.mats || rig._matRing?.[(rig._matRingCursor - 1) & 31];
    if (!mats || !mats[tIdx] || !mats[bIdx]) {
      throw new Error(`Missing node matrices for tank uid=${uid}`);
    }
    const tMat = mats[tIdx];
    const bMat = mats[bIdx];
    const tScaleX = Math.hypot(tMat[0], tMat[1], tMat[2]);
    const tScaleY = Math.hypot(tMat[4], tMat[5], tMat[6]);
    const tScaleZ = Math.hypot(tMat[8], tMat[9], tMat[10]);
    const bScaleX = Math.hypot(bMat[0], bMat[1], bMat[2]);
    const bScaleY = Math.hypot(bMat[4], bMat[5], bMat[6]);
    const bScaleZ = Math.hypot(bMat[8], bMat[9], bMat[10]);

    const longitudinalRatio = bScaleX / tScaleX;
    const caliberRatioY = bScaleY / tScaleY;
    const caliberRatioZ = bScaleZ / tScaleZ;

    // Project turret front vertices and barrel mantlet rear vertices onto turret world +X axis to verify zero mantlet gap!
    const fwdX = tMat[0] / tScaleX, fwdY = tMat[1] / tScaleX, fwdZ = tMat[2] / tScaleX;
    const projAlong = (m, verts) => {
      let minP = Infinity, maxP = -Infinity;
      for (let i = 0; i < verts.length; i += 11) {
        const wx = m[0] * verts[i] + m[4] * verts[i + 1] + m[8] * verts[i + 2] + m[12];
        const wy = m[1] * verts[i] + m[5] * verts[i + 1] + m[9] * verts[i + 2] + m[13];
        const wz = m[2] * verts[i] + m[6] * verts[i + 1] + m[10] * verts[i + 2] + m[14];
        const p = (wx - tMat[12]) * fwdX + (wy - tMat[13]) * fwdY + (wz - tMat[14]) * fwdZ;
        if (p < minP) minP = p;
        if (p > maxP) maxP = p;
      }
      return { minP, maxP };
    };
    const turSpan = projAlong(tMat, rig.nodes[tIdx].vertices);
    const barSpan = projAlong(bMat, rig.nodes[bIdx].vertices);
    // Overlap > 0 means barrel mantlet rear is seated inside turret front armor (gap = 0)
    const mantletGapM = Math.max(0, barSpan.minP - turSpan.maxP);
    const mantletOverlapM = Math.max(0, turSpan.maxP - barSpan.minP);
    const pose = R._unitWorldOrientation.get(uid);
    const exactShaderTipX = bMat[12] + bMat[0] * 1.702;
    const exactShaderTipY = bMat[13] + bMat[1] * 1.702;
    const exactShaderTipZ = bMat[14] + bMat[2] * 1.702;
    const poseTipSyncErrM = Math.hypot(
      pose.muzzleX - exactShaderTipX,
      pose.muzzleY - exactShaderTipY,
      pose.muzzleZ - exactShaderTipZ
    );

    return {
      uid,
      team: u.team,
      longitudinalRatio: +longitudinalRatio.toFixed(4),
      caliberRatioY: +caliberRatioY.toFixed(4),
      caliberRatioZ: +caliberRatioZ.toFixed(4),
      turretMantletGapM: +mantletGapM.toFixed(5),
      turretMantletOverlapM: +mantletOverlapM.toFixed(4),
      barrelReachM: +pose.barrelReachM.toFixed(4),
      poseTipSyncErrM: +poseTipSyncErrM.toFixed(6)
    };
  };
}

async function run(browser, port) {
  const { page, wait, errors } = await openCityScene(browser, port);
  await page.evaluate(installP01Helpers);

  const shot = (idx) => page.screenshot({ path: path.join(outDir, shotNames[idx]) });

  const envInfo = await page.evaluate(() => {
    const gl = R.gl;
    window.__initialUnitsSnap = snapshotAllUnits();
    const playerTanks = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    const enemyTanks = S.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    const playerApcs = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
    return {
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      playerTankUids: playerTanks.map((u) => u.uid),
      enemyTankUids: enemyTanks.map((u) => u.uid),
      playerApcUids: playerApcs.map((u) => u.uid)
    };
  });
  console.log('[p01] Environment:', envInfo);
  assert.match(envInfo.gpu, /GTX 1080 Ti.*Direct3D11|D3D11/i);
  assert.deepEqual(envInfo.viewport, [1920, 1080]);
  assert.equal(envInfo.scenario, 'bakhmut');
  assert.ok(envInfo.playerTankUids.length >= 2, 'Expected both ТНК-1 and ТНК-2 in Bakhmut roster');

  const [tnk1Uid, tnk2Uid] = envInfo.playerTankUids;
  const enemyTnkUid = envInfo.enemyTankUids[0];

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. RIG MATRIX SCALE AUDIT (ALL TANKS: BLUE ТНК-1, ТНК-2 & RED ENEMY TANK)
  //    + SQUADCAM CLOSE-UP SCREENSHOT OF 0.70 SHORTENED BARREL & MANTLET
  // ═══════════════════════════════════════════════════════════════════════════
  const rigAudits = await page.evaluate(async ({ t1, t2, eTnk }) => {
    // Place enemy tank on Main Street in direct player LOS so visibleToPlayer(S, eu) is true and its live 3D rig renders
    const eu = U(eTnk);
    if (eu) {
      eu.x = 10; eu.y = 10;
      eu.spotted = true;
      if (eu.concealedFor) eu.concealedFor.player = false;
      S.fog.player[eu.y][eu.x] = 0;
    }
    const a1 = await auditTankRigScaleAndMantlet(t1);
    const a2 = await auditTankRigScaleAndMantlet(t2);
    const ae = eu ? await auditTankRigScaleAndMantlet(eTnk) : null;
    restoreAllUnits(window.__initialUnitsSnap);
    return { tnk1: a1, tnk2: a2, enemyTnk: ae };
  }, { t1: tnk1Uid, t2: tnk2Uid, eTnk: enemyTnkUid });

  console.log('[p01] Tank rig scale & mantlet audits:', rigAudits);
  for (const rec of [rigAudits.tnk1, rigAudits.tnk2, rigAudits.enemyTnk].filter(Boolean)) {
    assert.ok(Math.abs(rec.longitudinalRatio - 0.70) <= 0.001, `Expected 0.70 longitudinal barrel ratio, got ${rec.longitudinalRatio}`);
    assert.ok(Math.abs(rec.caliberRatioY - 1.0) <= 0.001, `Expected 1.0 transverse Y caliber, got ${rec.caliberRatioY}`);
    assert.ok(Math.abs(rec.caliberRatioZ - 1.0) <= 0.001, `Expected 1.0 transverse Z caliber, got ${rec.caliberRatioZ}`);
    assert.equal(rec.turretMantletGapM, 0);
    assert.ok(rec.poseTipSyncErrM <= 0.001);
  }

  // Enter SquadCam on ТНК-1 on clean open street for Shot #1 (close-up of shortened 0.70 barrel & flush mantlet)
  await page.evaluate((uid) => {
    const t = U(uid);
    t.x = 6; t.y = 10;
    const northYaw = Math.PI * 0.5;
    R._unitFacingYaw.set(uid, northYaw);
    R._unitLastHullYaw.set(uid, northYaw);
    R._invalidateUnitWorldMatsEntry?.(uid);
    L.selectUnitById(uid, { forceCenter: false });
  }, tnk1Uid);
  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(960, 14);
  await page.waitForFunction(() => R._squadCam?.phase === 'active', null, { timeout: 6500 });
  // Orbit SquadCam slightly to a 3/4 front-side hero angle so the shortened barrel, evacuator & mantlet joint read unmistakably
  await page.evaluate((uid) => {
    if (R._squadCam) {
      R._squadCam.freeYaw = Math.PI * 0.5;
    }
    const pose = R._unitWorldOrientation.get(uid);
    if (pose) {
      const c = R.camera;
      const eye = [pose.wx + 2.35, pose.wy + 1.22, pose.wz - 1.55];
      const look = [pose.wx + 0.05, pose.wy + 0.50, pose.wz - 0.82];
      window.__origRender1 = L.renderer.render.bind(L.renderer);
      L.renderer.render = () => {};
      R.render(S, L.uiState, 16.67, 1.5);
      c.applyCinematicPose(eye, look, [0, 1, 0], 40, R.viewW, R.viewH);
      // Render with exact 3/4 close-up inspection framing in SquadCam lighting
      const origStep = R._applySquadCamPose;
      R._applySquadCamPose = () => {
        c.applyCinematicPose(eye, look, [0, 1, 0], 40, R.viewW, R.viewH);
      };
      R.render(S, L.uiState, 16.67, 1.51667);
      R._applySquadCamPose = origStep;
    }
  }, tnk1Uid);
  await shot(0);
  await page.evaluate(() => {
    if (window.__origRender1) {
      L.renderer.render = window.__origRender1;
      window.__origRender1 = null;
    }
    L.exitSquadCam(true, { silent: true });
  });
  await wait(250);

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. FRAME-BY-FRAME (dt = 16.67 ms) NARROW 2.0m ALLEY TURNAROUND & GATED SHOTS
  //    ACROSS ALL 3 ALLEYS (X = 13 [gx=6], X = 21 [gx=10], X = 29 [gx=14])
  //    FOR BOTH ТНК-1 AND ТНК-2 (NORTH EXIT + DIAGONAL AROUND CORNER) + BTR!
  // ═══════════════════════════════════════════════════════════════════════════
  const scenarios = [
    // Alley 13 (gx = 6, X = 13.0m): ТНК-1 deep in alley (6,8) -> North exit (6,3), and (6,5) -> Diagonal corner (7,4)
    { label: 'alley13_tnk1_north', tankIdx: 0, gx: 6, gy: 8, tx: 6, ty: 3, rearOffDeg: 165 },
    { label: 'alley13_tnk2_diag',  tankIdx: 1, gx: 6, gy: 5, tx: 7, ty: 4, rearOffDeg: -165 },
    // Alley 21 (gx = 10, X = 21.0m): ТНК-2 deep in alley (10,8) -> North exit (10,3) [captures mid-turn Shot #2 & ignition Shot #3!], and ТНК-1 (10,5) -> Diagonal (9,4)
    { label: 'alley21_tnk2_north', tankIdx: 1, gx: 10, gy: 8, tx: 10, ty: 3, rearOffDeg: 165, captureShots: true },
    { label: 'alley21_tnk1_diag',  tankIdx: 0, gx: 10, gy: 5, tx: 9,  ty: 4, rearOffDeg: -165 },
    // Alley 29 (gx = 14, X = 29.0m): ТНК-1 deep in alley (14,8) -> North exit (14,3), and ТНК-2 (14,5) -> Diagonal corner (13,4)
    { label: 'alley29_tnk1_north', tankIdx: 0, gx: 14, gy: 8, tx: 14, ty: 3, rearOffDeg: 165 },
    { label: 'alley29_tnk2_diag',  tankIdx: 1, gx: 14, gy: 5, tx: 13, ty: 4, rearOffDeg: -165 },
    // Bonus BTR (`apc`) backward-turret gate check inside Alley 21 (10,8) -> (10,5) (within APC 3-tile range)
    { label: 'alley21_apc_north',  isApc: true, gx: 10, gy: 8, tx: 10, ty: 5, rearOffDeg: 165 }
  ];

  const caseResults = [];
  let stuckRearHemisphereCount = 0;
  let backwardShotsCount = 0;
  let maxBarrelWallPenetrationM = 0;
  let maxShotAimErrorDeg = 0;
  let maxMuzzleFlashToBarrelTipErrorM = 0;

  for (const sc of scenarios) {
    // Pause background RAF loop so we step strictly at dt = 16.67 ms per frame!
    const prep = await page.evaluate((cfg) => {
      if (!window.__pausedMainRender) {
        window.__pausedMainRender = L.renderer.render.bind(L.renderer);
        L.renderer.render = () => {};
      }
      restoreAllUnits(window.__initialUnitsSnap);
      const pTanks = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const pApc = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
      const shooter = cfg.isApc ? pApc : pTanks[cfg.tankIdx];
      const target = S.units.find((u) => u.alive && u.team === 'enemy' && ['inf', 'ass', 'apc', 'tnk'].includes(u.typeId));

      // Clear corridor between (gx, gy) and (tx, ty) of other units & conceal unrelated enemies
      for (const u of S.units) {
        if (u.uid === shooter.uid || u.uid === target.uid) continue;
        if (u.team === 'enemy') {
          u.spotted = false;
          if (u.concealedFor) u.concealedFor.player = true;
          S.fog.player[u.y][u.x] = 1;
        }
        if ((u.x === cfg.gx && u.y >= Math.min(cfg.gy, cfg.ty) - 1 && u.y <= Math.max(cfg.gy, cfg.ty) + 1) ||
            (u.x === cfg.tx && u.y === cfg.ty)) {
          u.x = 1; u.y = 12;
          R._invalidateUnitWorldMatsEntry?.(u.uid);
        }
      }

      // March shooter 1 tile north into (gx, gy) and force turret backward by 165° from North (+90°)!
      const startY = Math.min(10, cfg.gy + 1);
      shooter.x = cfg.gx; shooter.y = cfg.gy;
      shooter.ap = 8; shooter.ammo = 6; shooter.acted = false; shooter.attacked = false;
      target.x = cfg.tx; target.y = cfg.ty;
      target.hp = 120; target.maxHp = 120; target.alive = true; target.spotted = true;
      if (target.concealedFor) target.concealedFor.player = false;
      S.fog.player[cfg.ty][cfg.tx] = 0;
      S.grid[cfg.ty][cfg.tx].type = 'road';
      S.grid[cfg.ty][cfg.tx].hasBarricade = false;

      const northYaw = Math.PI * 0.5;
      const forcedRearYaw = window.wrapRad(northYaw + (cfg.rearOffDeg * Math.PI) / 180);
      const tnkOff = shooter.typeId === 'tnk' ? 0.2182 : 0;

      R._invalidateUnitWorldMatsEntry?.(shooter.uid);
      R._invalidateUnitWorldMatsEntry?.(target.uid);
      L.selectUnitById(shooter.uid, { forceCenter: false });

      // Always frame camera cleanly down the active alley so shooter & target are inside camera frustum
      R.camera.bypassBoundsClamp = true;
      const c = R.camera;
      c.goalX = c.targetX = (cfg.gx + 0.5) * 2;
      c.goalY = c.targetY = 0.52;
      c.goalZ = c.targetZ = (cfg.gy - 1.2) * 2;
      c.goalDistance = c.distance = c.userCameraDistance = 12.6;
      c.goalPitch = c.pitch = 0.72;
      c.goalYaw = c.yaw = 0.06;
      c.snapToGoal(R.viewW, R.viewH);

      // Drive shooter into the alley at dt = 16.67 ms first, then lock turret at 165° backward right inside the 2.0m alley!
      const path = [{ x: cfg.gx, y: startY }, { x: cfg.gx, y: cfg.gy }];
      L._playStepEffects({ unitId: shooter.uid, type: 'move', fromX: cfg.gx, fromY: startY, toX: cfg.gx, toY: cfg.gy, path });
      let marchFrames = 0;
      let marchMaxPen = 0;
      while (R._unitMarches.has(shooter.uid) && marchFrames < 90) {
        window.__simTimeSec = (window.__simTimeSec || 2.0) + 0.01667;
        R.render(S, L.uiState, 16.67, window.__simTimeSec);
        const ma = window.auditBarrelWorld(shooter.uid);
        if (ma.maxPenetrationM > marchMaxPen) marchMaxPen = ma.maxPenetrationM;
        marchFrames++;
      }

      // Force turret strictly to 165° backward inside the narrow 2.0m alley (reproducing the exact 01:54.0 video state!)
      R._unitFacingYaw.set(shooter.uid, northYaw);
      R._unitLastHullYaw.set(shooter.uid, northYaw);
      R._unitLastTurretYaw.set(shooter.uid, window.wrapRad(forcedRearYaw - northYaw) - tnkOff);
      R._unitAimYaw.set(shooter.uid, forcedRearYaw);
      R._unitAimLock.delete(shooter.uid);
      R._unitTurretSlew.delete(shooter.uid);
      const pose = R._unitWorldOrientation.get(shooter.uid);
      if (pose) {
        pose.hullYaw = northYaw;
        pose.clearYaw = forcedRearYaw;
        pose.muzzleYaw = forcedRearYaw;
        pose._pinchTraversalActive = false;
        pose._pinchTurnSign = 0;
        pose.alleyLiftPitch = 0;
      }
      R._invalidateUnitWorldMatsEntry?.(shooter.uid);
      // Clear any residual particles before firing order
      if (R.vfx?._particles) R.vfx._particles.length = 0;
      R._fx3d.length = 0;

      const targetAzimuth = Math.atan2(-((cfg.ty - cfg.gy) * 2), (cfg.tx - cfg.gx) * 2);
      // Issue real combat attack order immediately while turret is 165° backward!
      S.pendingCombat = { attackerId: shooter.uid, defenderId: target.uid, tx: cfg.tx, ty: cfg.ty };
      L.confirmCombat();

      return {
        shooterUid: shooter.uid,
        shooterType: shooter.typeId,
        targetUid: target.uid,
        forcedRearYawDeg: +(forcedRearYaw * 180 / Math.PI).toFixed(2),
        targetAzimuth,
        targetAzimuthDeg: +(targetAzimuth * 180 / Math.PI).toFixed(2),
        marchFrames,
        marchMaxPen
      };
    }, sc);

    if (prep.marchMaxPen > maxBarrelWallPenetrationM) {
      maxBarrelWallPenetrationM = prep.marchMaxPen;
    }

    let ignitionFrame = -1;
    let midTurnCaptured = false;
    let ignitionCaptured = false;
    let caseMaxPen = prep.marchMaxPen;
    let prematureFlashOrRecoilCount = 0;
    let ignitionReport = null;
    let stuckInRear = true;

    for (let f = 1; f <= 42; f++) {
      const stepRes = await page.evaluate(({ shooterUid, targetAzimuth, isApc, frameIdx }) => {
        window.__simTimeSec = (window.__simTimeSec || 2.0) + 0.01667;
        R.render(S, L.uiState, 16.67, window.__simTimeSec);
        const bAudit = window.auditBarrelWorld(shooterUid);
        const errToGoalDeg = window.angleDiffDeg(bAudit.muzzleYaw, targetAzimuth);
        const errFromNorthDeg = window.angleDiffDeg(bAudit.muzzleYaw, Math.PI * 0.5);

        const fxKind = isApc ? 'autocannon30_round' : 'tank125_shell';
        const shellFx = R._fx3d.find((o) => o.kind === fxKind && (o.salvoIdx || 0) === 0);
        const recState = R._unitRecoil.get(shooterUid);
        const recoilActive = Boolean(recState && recState.age > 0);
        const muzzleFired = Boolean(shellFx && shellFx.directMuzzleFired);

        let flashTipErrM = null;
        if (muzzleFired) {
          const pose = R._unitWorldOrientation.get(shooterUid);
          const parts = R.vfx?._particles || [];
          let bestCore = null;
          let bestAge = Infinity;
          for (let pi = 0; pi < parts.length; pi++) {
            const p = parts[pi];
            if (p && (isApc ? p.additive : (p.quad === 2 && p.additive)) && p.age < 0.08 && p.age < bestAge) {
              bestAge = p.age;
              bestCore = p;
            }
          }
          const flashPos = bestCore
            ? [bestCore.x, bestCore.y, bestCore.z]
            : (shellFx.origin ? [shellFx.origin.muzX, shellFx.origin.muzY, shellFx.origin.muzZ] : null);
          flashTipErrM = flashPos
            ? +Math.hypot(flashPos[0] - pose.muzzleX, flashPos[1] - pose.muzzleY, flashPos[2] - pose.muzzleZ).toFixed(5)
            : 9.99;
        }

        return {
          frameIdx,
          errToGoalDeg: +errToGoalDeg.toFixed(3),
          errFromNorthDeg: +errFromNorthDeg.toFixed(2),
          muzzleFired,
          recoilActive,
          fxElapsed: shellFx ? +shellFx.elapsed.toFixed(3) : null,
          flashTipErrM,
          bAudit
        };
      }, { shooterUid: prep.shooterUid, targetAzimuth: prep.targetAzimuth, isApc: Boolean(sc.isApc), frameIdx: f });

      if (stepRes.bAudit.maxPenetrationM > caseMaxPen) {
        caseMaxPen = stepRes.bAudit.maxPenetrationM;
      }
      if (stepRes.errFromNorthDeg < 85.0) {
        stuckInRear = false;
      }
      if (!stepRes.muzzleFired && stepRes.recoilActive && stepRes.errToGoalDeg > 6.0) {
        prematureFlashOrRecoilCount++;
      }

      // Capture Shot #2 right as ТНК-2 rotates past the narrow 2.0m alley side facade (~55..115° from North)!
      if (sc.captureShots && !midTurnCaptured && !stepRes.muzzleFired && stepRes.errFromNorthDeg >= 55 && stepRes.errFromNorthDeg <= 115) {
        midTurnCaptured = true;
        await shot(1);
      }

      if (stepRes.muzzleFired && ignitionFrame < 0) {
        ignitionFrame = f;
        ignitionReport = stepRes;
        if (sc.captureShots && !ignitionCaptured) {
          ignitionCaptured = true;
          await shot(2);
        }
      }

      if (ignitionFrame > 0 && f >= ignitionFrame + 14) {
        break;
      }
    }

    assert.ok(ignitionReport, `Expected shot ignition within 42 frames for ${sc.label}`);
    if (stuckInRear) stuckRearHemisphereCount++;
    if (ignitionReport.errToGoalDeg > 15.0 || prematureFlashOrRecoilCount > 0) backwardShotsCount++;
    if (caseMaxPen > maxBarrelWallPenetrationM) maxBarrelWallPenetrationM = caseMaxPen;
    if (ignitionReport.errToGoalDeg > maxShotAimErrorDeg) maxShotAimErrorDeg = ignitionReport.errToGoalDeg;
    if (!sc.isApc && ignitionReport.flashTipErrM != null && ignitionReport.flashTipErrM > maxMuzzleFlashToBarrelTipErrorM) {
      maxMuzzleFlashToBarrelTipErrorM = ignitionReport.flashTipErrM;
    }

    const summary = {
      label: sc.label,
      alleyX: (sc.gx + 0.5) * 2,
      cell: [sc.gx, sc.gy],
      targetCell: [sc.tx, sc.ty],
      shooterUid: prep.shooterUid,
      shooterType: prep.shooterType,
      forcedRearOffDeg: sc.rearOffDeg,
      targetAzimuthDeg: prep.targetAzimuthDeg,
      ignitionFrame,
      ignitionTimeMs: +(ignitionFrame * 16.67).toFixed(1),
      shotAimErrorDeg: ignitionReport.errToGoalDeg,
      muzzleFlashToBarrelTipErrorM: ignitionReport.flashTipErrM,
      maxBarrelWallPenetrationM: +caseMaxPen.toFixed(4),
      prematureFlashOrRecoilCount,
      stuckInRear
    };
    console.log(`[p01] Case ${sc.label}:`, summary);
    caseResults.push(summary);
  }

  // Restore live render loop, let post-shot HUD/selection timers settle, and measure 120-frame p95 performance on Bakhmut overview
  await page.evaluate(() => {
    if (window.__pausedMainRender) {
      L.renderer.render = window.__pausedMainRender;
      window.__pausedMainRender = null;
    }
  });
  await wait(1350);
  const perfAudit = await page.evaluate(async () => {
    restoreAllUnits(window.__initialUnitsSnap);
    R.camera.bypassBoundsClamp = false;
    L.renderer.alignCamera3DToFront(S, true);
    const t0 = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    if (t0) L.selectUnitById(t0.uid, { forceCenter: false });
    const gateTel = R._turretShotGateTelemetry ? JSON.parse(JSON.stringify(R._turretShotGateTelemetry)) : null;
    for (let w = 0; w < 25; w++) {
      await new Promise(requestAnimationFrame);
    }
    const perf = await window.__measureFrames(120);
    return { perf, gateTel };
  });
  console.log('[p01] 120-frame perf & gate telemetry:', perfAudit);

  const maxMantletGapM = Math.max(
    rigAudits.tnk1.turretMantletGapM,
    rigAudits.tnk2.turretMantletGapM,
    rigAudits.enemyTnk?.turretMantletGapM ?? 0
  );

  const report = {
    ok: true,
    gpu: envInfo.gpu,
    viewport: envInfo.viewport,
    outDir,
    screenshots: shotNames.map((n) => path.join(outDir, n)),
    metrics: {
      barrelLongitudinalRatio: rigAudits.tnk1.longitudinalRatio,
      barrelTransverseCaliberY: rigAudits.tnk1.caliberRatioY,
      barrelTransverseCaliberZ: rigAudits.tnk1.caliberRatioZ,
      barrelReachM: rigAudits.tnk1.barrelReachM,
      turretMantletGapM: maxMantletGapM,
      stuckRearHemisphereCount,
      maxBarrelWallPenetrationM: +maxBarrelWallPenetrationM.toFixed(4),
      maxShotAimErrorDeg: +maxShotAimErrorDeg.toFixed(3),
      backwardShotsCount: backwardShotsCount + (perfAudit.gateTel?.backwardShotsCount || 0),
      muzzleFlashToBarrelTipErrorM: +maxMuzzleFlashToBarrelTipErrorM.toFixed(5),
      p95FrameMs: perfAudit.perf.p95FrameMs
    },
    rigAudits,
    caseResults,
    gateTelemetry: perfAudit.gateTel,
    perf: perfAudit.perf,
    errors
  };

  const reportPath = path.join(outDir, 'p01_audit_d3d11.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');

  assert.equal(report.metrics.stuckRearHemisphereCount, 0);
  assert.equal(report.metrics.maxBarrelWallPenetrationM, 0);
  assert.ok(report.metrics.maxShotAimErrorDeg <= 6.0, `Expected maxShotAimErrorDeg <= 6.0, got ${report.metrics.maxShotAimErrorDeg}`);
  assert.equal(report.metrics.backwardShotsCount, 0);
  assert.ok(report.metrics.muzzleFlashToBarrelTipErrorM <= 0.06, `Expected muzzleFlashToBarrelTipErrorM <= 0.06, got ${report.metrics.muzzleFlashToBarrelTipErrorM}`);
  assert.equal(report.metrics.turretMantletGapM, 0);
  assert.ok(report.metrics.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${report.metrics.p95FrameMs}`);
  assert.deepEqual(errors, []);

  console.log('[p01] PASS:', report.metrics);
  console.log('[p01] Report written to:', reportPath);
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl'] });
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p02');
fs.mkdirSync(outDir, { recursive: true });

const shotNames = [
  'p02_01_alley_corner_turn_and_axial_march_d3d11.png',
  'p02_02_alley_idle_post_satellite_zero_turret_hunt_d3d11.png'
];

function installP02Helpers() {
  window.U = (id) => S.units.find((u) => u && u.uid === id);
  window.snapshotAllUnits = () => JSON.parse(JSON.stringify(S.units));
  window.snapshotFog = () => JSON.parse(JSON.stringify(S.fog));
  window.snapshotSpotted = () => JSON.parse(JSON.stringify(S.spottedTiles || []));

  window.restoreBattleSnapshot = (unitSnap, fogSnap, spottedSnap) => {
    S.units = JSON.parse(JSON.stringify(unitSnap));
    if (fogSnap) S.fog = JSON.parse(JSON.stringify(fogSnap));
    if (spottedSnap) S.spottedTiles = JSON.parse(JSON.stringify(spottedSnap));
    for (const u of S.units) {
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
    R._unitParkOffsets?.clear?.();
    R._preStrikeGhosts.length = 0;
    R._fx3d.length = 0;
    if (R.vfx?._particles) R.vfx._particles.length = 0;
    L.uiState.visualHpOverrides?.clear?.();
    S.pendingCombat = null;
    R._satScans3D = [];
    R._overlaySig = '';
  };

  window.wrapRad = (a) => {
    let d = a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  };

  window.angleDiffDeg = (a, b) => Math.abs(window.wrapRad(a - b)) * (180 / Math.PI);

  window.prepareTankHullBox = async (uid) => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + ver);
    const { VERTEX_FLOATS } = await import('/src/view/engine3d/meshBuilder.js' + ver);
    const { hasLos } = await import('/src/core/map.js' + ver);
    window.__hasLosCore = hasLos;
    const u = U(uid);
    const fac = u.faction || (u.team === 'player' ? 'blue' : 'red');
    const rig = getUnitRig3D(u.typeId, fac);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const n of rig.nodes) {
      if (!n || !n.vertices || !n.vertices.length) continue;
      if (
        n.animRole === 'turret' ||
        n.animRole === 'barrel' ||
        n.animRole === 'whip_antenna' ||
        n.parent === 'turret' ||
        n.parent === 'barrel'
      ) {
        continue;
      }
      const px = n.pivot?.[0] || 0;
      const pz = n.pivot?.[2] || 0;
      const v = n.vertices;
      for (let i = 0; i < v.length; i += VERTEX_FLOATS) {
        const x = px + v[i];
        const z = pz + v[i + 2];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
    }
    window.__tnkHullBox = { minX, maxX, minZ, maxZ, scale: 1.12 };
    return window.__tnkHullBox;
  };

  window.obbBoxPenetration2D = (box, cx, cz, yaw, hb, scale) => {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const acy = Math.abs(cy), asy = Math.abs(sy);
    const mx = 0.5 * (hb.minX + hb.maxX);
    const mz = 0.5 * (hb.minZ + hb.maxZ);
    const hx = 0.5 * (hb.maxX - hb.minX) * scale;
    const hz = 0.5 * (hb.maxZ - hb.minZ) * scale;
    const ocx = cx + (mx * cy + mz * sy) * scale;
    const ocz = cz + (-mx * sy + mz * cy) * scale;
    const bcx = 0.5 * (box[0] + box[3]);
    const bcz = 0.5 * (box[2] + box[5]);
    const bhx = 0.5 * (box[3] - box[0]);
    const bhz = 0.5 * (box[5] - box[2]);
    const dx = ocx - bcx;
    const dz = ocz - bcz;
    const gapX = Math.abs(dx) - (bhx + hx * acy + hz * asy);
    if (gapX >= 0) return 0;
    const gapZ = Math.abs(dz) - (bhz + hx * asy + hz * acy);
    if (gapZ >= 0) return 0;
    const gapF = Math.abs(dx * cy - dz * sy) - (hx + bhx * acy + bhz * asy);
    if (gapF >= 0) return 0;
    const gapR = Math.abs(dx * sy + dz * cy) - (hz + bhx * asy + bhz * acy);
    if (gapR >= 0) return 0;
    return -Math.max(gapX, gapZ, gapF, gapR);
  };

  window.segBoxPenetrationXZ = (ax, az, bx, bz, x0, z0, x1, z1) => {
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
      return (penLen > 1e-4 && edgeDepth > 1e-4) ? Math.max(penLen, edgeDepth) : 0;
    }
    return 0;
  };

  window.auditTankPoseVsWalls = (uid) => {
    const pose = R._unitWorldOrientation?.get(uid);
    if (!pose || !Number.isFinite(pose.hullYaw) || !Number.isFinite(pose.muzzleYaw)) {
      throw new Error(`Missing live world orientation for tank uid=${uid}`);
    }
    const cx = Number.isFinite(pose.rigX) ? pose.rigX : pose.wx;
    const cz = Number.isFinite(pose.rigZ) ? pose.rigZ : pose.wz;
    const hb = window.__tnkHullBox;
    let maxHullPen = 0;
    let maxBarrelPen = 0;
    const hasBarrel = Number.isFinite(pose.pivotX) && Number.isFinite(pose.muzzleX);
    const minGunY = hasBarrel ? Math.min(pose.pivotY, pose.muzzleY) : 0.7;
    for (const b of R._buildings) {
      if (!b || b.isOutskirts) continue;
      const box = b.wallBounds || b.cutBounds;
      if (!box) continue;
      const hPen = window.obbBoxPenetration2D(box, cx, cz, pose.hullYaw, hb, hb.scale);
      if (hPen > maxHullPen) maxHullPen = hPen;
      if (hasBarrel && box[4] >= minGunY - 0.15) {
        const bPen = window.segBoxPenetrationXZ(pose.pivotX, pose.pivotZ, pose.muzzleX, pose.muzzleZ, box[0], box[2], box[3], box[5]);
        if (bPen > maxBarrelPen) maxBarrelPen = bPen;
      }
    }
    return {
      wx: +cx.toFixed(4),
      wy: +(pose.wy || 0).toFixed(4),
      wz: +cz.toFixed(4),
      hullYaw: pose.hullYaw,
      hullYawDeg: +(pose.hullYaw * 180 / Math.PI).toFixed(4),
      muzzleYaw: pose.muzzleYaw,
      muzzleYawDeg: +(pose.muzzleYaw * 180 / Math.PI).toFixed(4),
      turretToHullDiffDeg: +window.angleDiffDeg(pose.muzzleYaw, pose.hullYaw).toFixed(4),
      hullWallPenetrationM: +maxHullPen.toFixed(5),
      barrelWallPenetrationM: +maxBarrelPen.toFixed(5)
    };
  };
}

async function run(browser, port) {
  const { page, wait, errors } = await openCityScene(browser, port);
  await page.evaluate(installP02Helpers);

  const shot = (idx) => page.screenshot({ path: path.join(outDir, shotNames[idx]) });

  const envInfo = await page.evaluate(async () => {
    const gl = R.gl;
    window.__unitSnap0 = snapshotAllUnits();
    window.__fogSnap0 = snapshotFog();
    window.__spottedSnap0 = snapshotSpotted();
    const playerTanks = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    const hullBox = await prepareTankHullBox(playerTanks[0].uid);
    return {
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      playerTankUids: playerTanks.map((u) => u.uid),
      hullBox
    };
  });
  console.log('[p02] Environment:', envInfo);
  assert.match(envInfo.gpu, /GTX 1080 Ti.*Direct3D11|D3D11/i);
  assert.deepEqual(envInfo.viewport, [1920, 1080]);
  assert.equal(envInfo.scenario, 'bakhmut');
  assert.ok(envInfo.playerTankUids.length >= 2, 'Expected ТНК-1 and ТНК-2 in Bakhmut roster');

  const tnk1Uid = envInfo.playerTankUids[0];

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 1: CORNER PIVOT TURN AROUND 5-STORY BUILDING BLOCKS + AXIAL ALLEY
  //         DRIVING + FORWARD TURRET LOCK ON MARCH (dt = 16.67 ms)
  //   Southern Avenue (y=10) -> Narrow 2.0m Alley (x=6 / x=10) -> Northern Avenue (y=4)
  // ═══════════════════════════════════════════════════════════════════════════
  const routeConfigs = [
    {
      label: 'alley13_corner_bypass_tnk1',
      alleyWx: 13.0,
      captureShot0: true,
      startHullYaw: 0.0, // Facing East on southern Main Street (4,10)
      startTurretWorldYaw: (135 * Math.PI) / 180, // Off-axis rear-left turret before move starts
      path: [
        { x: 4, y: 10 }, { x: 5, y: 10 }, { x: 6, y: 10 },
        { x: 6, y: 9 }, { x: 6, y: 8 }, { x: 6, y: 7 }, { x: 6, y: 6 }, { x: 6, y: 5 },
        { x: 6, y: 4 }, { x: 7, y: 4 }, { x: 8, y: 4 }
      ]
    },
    {
      label: 'alley21_corner_bypass_tnk1',
      alleyWx: 21.0,
      captureShot0: false,
      startHullYaw: Math.PI, // Facing West on southern Main Street (12,10)
      startTurretWorldYaw: (-45 * Math.PI) / 180,
      path: [
        { x: 12, y: 10 }, { x: 11, y: 10 }, { x: 10, y: 10 },
        { x: 10, y: 9 }, { x: 10, y: 8 }, { x: 10, y: 7 }, { x: 10, y: 6 }, { x: 10, y: 5 },
        { x: 10, y: 4 }, { x: 11, y: 4 }, { x: 12, y: 4 }
      ]
    }
  ];

  const routeReports = [];
  let maxHullWallIntersectionM = 0;
  let maxBarrelWallPenetrationM = 0;
  let maxAlleyHullAxisErrorDeg = 0;
  let maxPostAlignTurretToHullErrorDeg = 0;
  let shot0Captured = false;

  for (const rc of routeConfigs) {
    await page.evaluate(({ uid, cfg }) => {
      if (!window.__pausedMainRender) {
        window.__pausedMainRender = L.renderer.render.bind(L.renderer);
        L.renderer.render = () => {};
      }
      restoreBattleSnapshot(window.__unitSnap0, window.__fogSnap0, window.__spottedSnap0);

      // Move other friendly units out of the test corridor so route tiles are unobstructed
      const pathSet = new Set(cfg.path.map((p) => `${p.x},${p.y}`));
      let parkX = 0;
      for (const u of S.units) {
        if (!u || !u.alive || u.uid === uid) continue;
        if (u.team === 'player' && pathSet.has(`${u.x},${u.y}`)) {
          u.x = parkX;
          u.y = 12;
          parkX = (parkX + 1) % 4;
        }
      }

      // Place spotted enemies behind the adjacent 5-story buildings (no direct LOS from alley)
      // to verify moving tank NEVER hunts sideways at enemies behind walls during march!
      const behindSlots = [[3, 9], [8, 9], [3, 6], [8, 6], [12, 9], [12, 6]];
      const enemies = S.units.filter((u) => u && u.alive && u.team === 'enemy' && !u.staticObj && u.typeId !== 'hq_bunker');
      for (let i = 0; i < enemies.length; i++) {
        const eu = enemies[i];
        if (i < behindSlots.length) {
          eu.x = behindSlots[i][0];
          eu.y = behindSlots[i][1];
          eu.spotted = true;
          if (eu.concealedFor) eu.concealedFor.player = false;
          if (S.fog?.player?.[eu.y]) S.fog.player[eu.y][eu.x] = 0;
        } else {
          eu.x = 17;
          eu.y = 1;
          eu.spotted = false;
          if (eu.concealedFor) eu.concealedFor.player = true;
          if (S.fog?.player?.[eu.y]) S.fog.player[eu.y][eu.x] = 1;
        }
      }

      const startPt = cfg.path[0];
      const endPt = cfg.path[cfg.path.length - 1];
      const tnk = U(uid);
      tnk.x = startPt.x;
      tnk.y = startPt.y;

      R._unitFacingYaw.set(uid, cfg.startHullYaw);
      R._unitLastHullYaw.set(uid, cfg.startHullYaw);
      R._unitAimYaw.set(uid, cfg.startTurretWorldYaw);

      // Frame camera cleanly straight down the narrow 2.0m alley corridor centered on ТНК-1
      L.exitSquadCam?.(true, { silent: true });
      R.camera.bypassBoundsClamp = true;
      R.camera.userCameraDistance = R.camera.goalDistance = R.camera.distance = 13.8;
      const alleyGx = Math.round(cfg.alleyWx / 2 - 0.5);
      L._focusOverviewOnTileOptical(S, alleyGx, 8, true, 0.56, 0.015);

      window.__simTimeSec = 2.0;
      R.render(S, L.uiState, 16.67, window.__simTimeSec);
      const pose0 = R._unitWorldOrientation.get(uid);
      if (pose0) {
        pose0.clearYaw = cfg.startTurretWorldYaw;
        pose0.muzzleYaw = cfg.startTurretWorldYaw;
      }

      // Commit destination tile & start 3D vehicle march with zero camera pan hold
      tnk.x = endPt.x;
      tnk.y = endPt.y;
      L.selectUnitById(uid, { forceCenter: false });
      R.startUnitMarch3D(tnk, cfg.path, 9.5, S, { tempo: 1.0, moveCamMode: 'hq' });
      const m = R._unitMarches.get(uid);
      if (m) m.panRemaining = 0;
    }, { uid: tnk1Uid, cfg: rc });

    let frameCount = 0;
    let initialAlignCompletedFrame = -1;
    let routeMaxHullWallM = 0;
    let routeMaxBarrelWallM = 0;
    let routeMaxAlleyHullErrDeg = 0;
    let routeMaxPostAlignTurretErrDeg = 0;
    let alleySampleCount = 0;

    for (let f = 1; f <= 900; f++) {
      const snap = await page.evaluate(({ uid, alleyWx }) => {
        window.__simTimeSec += 0.01667;
        R.render(S, L.uiState, 16.67, window.__simTimeSec);
        const m = R._unitMarches.get(uid);
        const a = window.auditTankPoseVsWalls(uid);
        // Inside narrow 1-tile alley corridor between 5-story blocks (rows y=5..6 and y=8..9 -> Z in [10.3, 19.7])
        // excluding intersection pivot centers (y=10 -> Z=21.0, y=4 -> Z=9.0)
        const inAlley = Math.abs(a.wx - alleyWx) < 0.85 && a.wz >= 10.35 && a.wz <= 19.65;
        const alleyAxisErrDeg = inAlley ? +window.angleDiffDeg(a.hullYaw, Math.PI * 0.5).toFixed(4) : 0;
        return {
          marching: Boolean(m),
          inAlley,
          alleyAxisErrDeg,
          audit: a
        };
      }, { uid: tnk1Uid, alleyWx: rc.alleyWx });

      frameCount = f;
      if (snap.audit.hullWallPenetrationM > routeMaxHullWallM) {
        routeMaxHullWallM = snap.audit.hullWallPenetrationM;
      }
      if (snap.audit.barrelWallPenetrationM > routeMaxBarrelWallM) {
        routeMaxBarrelWallM = snap.audit.barrelWallPenetrationM;
      }
      if (snap.inAlley) {
        alleySampleCount++;
        if (snap.alleyAxisErrDeg > routeMaxAlleyHullErrDeg) {
          routeMaxAlleyHullErrDeg = snap.alleyAxisErrDeg;
        }
      }

      if (initialAlignCompletedFrame < 0 && snap.audit.turretToHullDiffDeg <= 5.0) {
        initialAlignCompletedFrame = f;
      }
      if (initialAlignCompletedFrame > 0 && snap.marching) {
        if (snap.audit.turretToHullDiffDeg > routeMaxPostAlignTurretErrDeg) {
          routeMaxPostAlignTurretErrDeg = snap.audit.turretToHullDiffDeg;
        }
      }

      // Capture Control Screenshot #1 right as ТНК-1 drives axially inside narrow Alley 13 between the two 5-story facades
      if (rc.captureShot0 && !shot0Captured && snap.inAlley && snap.audit.wz <= 17.2 && snap.audit.wz >= 15.8) {
        shot0Captured = true;
        await shot(0);
      }

      if (!snap.marching) break;
    }

    assert.ok(alleySampleCount >= 40, `Expected >= 40 in-alley frames for ${rc.label}, got ${alleySampleCount}`);
    assert.ok(initialAlignCompletedFrame > 0 && initialAlignCompletedFrame <= 36, `Expected fast initial turret alignment on march for ${rc.label}, got frame ${initialAlignCompletedFrame}`);
    if (routeMaxHullWallM > maxHullWallIntersectionM) maxHullWallIntersectionM = routeMaxHullWallM;
    if (routeMaxBarrelWallM > maxBarrelWallPenetrationM) maxBarrelWallPenetrationM = routeMaxBarrelWallM;
    if (routeMaxAlleyHullErrDeg > maxAlleyHullAxisErrorDeg) maxAlleyHullAxisErrorDeg = routeMaxAlleyHullErrDeg;
    if (routeMaxPostAlignTurretErrDeg > maxPostAlignTurretToHullErrorDeg) {
      maxPostAlignTurretToHullErrorDeg = routeMaxPostAlignTurretErrDeg;
    }

    const rec = {
      label: rc.label,
      totalFrames: frameCount,
      alleySampleCount,
      initialAlignCompletedFrame,
      hullWallIntersectionM: +routeMaxHullWallM.toFixed(5),
      maxBarrelWallPenetrationM: +routeMaxBarrelWallM.toFixed(5),
      maxAlleyHullAxisErrorDeg: +routeMaxAlleyHullErrDeg.toFixed(4),
      maxPostAlignTurretToHullErrorDeg: +routeMaxPostAlignTurretErrDeg.toFixed(4)
    };
    console.log(`[p02] Route ${rc.label}:`, rec);
    routeReports.push(rec);
  }

  assert.ok(shot0Captured, 'Expected Control Screenshot #1 to be captured inside narrow Alley 13');

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 2: 300 FRAMES OF IDLE TANK PARKED IN NARROW ALLEY AFTER SATELLITE SCAN
  //         (12 ENEMIES REVEALED BEHIND BUILDINGS WITHOUT DIRECT LOS)
  //         -> idleTurretOscillationDeg === 0 OVER LAST 200 FRAMES!
  // ═══════════════════════════════════════════════════════════════════════════
  const satPrep = await page.evaluate((uid) => {
    restoreBattleSnapshot(window.__unitSnap0, window.__fogSnap0, window.__spottedSnap0);

    // Park ТНК-1 inside narrow Alley 21 at (10, 8) (X = 21.0, Z = 17.0, flanked by 5-story blocks x=7..9 & x=11..13)
    const tnk = U(uid);
    tnk.x = 10;
    tnk.y = 8;
    // Move any other friendly unit off (10, 8)
    for (const u of S.units) {
      if (u && u.alive && u.uid !== uid && u.x === 10 && u.y === 8) {
        u.x = 6;
        u.y = 12;
      }
    }

    // Place 12 live enemy units behind concrete 5-story buildings with ZERO direct LOS to (10, 8)
    const hiddenBehindBuildingCoords = [
      [3, 9], [5, 8], [7, 9], [8, 8], [12, 9], [13, 8],
      [4, 6], [8, 6], [9, 5], [12, 6], [13, 5], [8, 3]
    ];
    const enemyUnits = S.units.filter((u) => u && u.team === 'enemy');
    while (enemyUnits.length < 12 && enemyUnits.length > 0) {
      const clone = JSON.parse(JSON.stringify(enemyUnits[0]));
      clone.uid = 900 + enemyUnits.length;
      S.units.push(clone);
      enemyUnits.push(clone);
    }

    let revealedBehindCount = 0;
    let directLosCount = 0;
    for (let i = 0; i < enemyUnits.length; i++) {
      const eu = enemyUnits[i];
      eu.alive = true;
      eu.hp = Math.max(50, eu.hp || 100);
      eu.embarkedInId = null;
      if (i < 12) {
        const [ex, ey] = hiddenBehindBuildingCoords[i];
        eu.x = ex;
        eu.y = ey;
        eu.spotted = true;
        eu.ambushRevealed = true;
        if (eu.concealedFor) eu.concealedFor.player = false;
        if (S.fog?.player?.[ey]) S.fog.player[ey][ex] = 0;
        if (window.__hasLosCore(S, tnk.x, tnk.y, ex, ey)) {
          directLosCount++;
        }
        revealedBehindCount++;
      } else {
        eu.spotted = false;
        if (eu.concealedFor) eu.concealedFor.player = true;
        if (S.fog?.player?.[eu.y]) S.fog.player[eu.y][eu.x] = 1;
      }
    }

    // Activate СПУТНИК (hq_satellite) reveal across the sector!
    S.spottedTiles = [{ team: 'player', x: 9, y: 6, radius: 12, expiresTurn: (S.turn || 1) + 2, source: 'hq_satellite' }];
    R.triggerSatelliteScan3D?.(9, 6, 12);
    if (Array.isArray(R._satScans3D)) {
      for (const sc of R._satScans3D) {
        sc.ageMs = Math.max(sc.ageMs || 0, 1400); // Past sweep wavefront so getSatelliteRevealFactor === 1.0
      }
    }

    // Start tank with slightly perturbed hull (+92.5°) & off-axis turret (+132°) so it aligns to corridor axis & freezes
    const startHull = (92.5 * Math.PI) / 180;
    const startTurret = (132.0 * Math.PI) / 180;
    R._unitFacingYaw.set(uid, startHull);
    R._unitLastHullYaw.set(uid, startHull);
    R._unitAimYaw.set(uid, startTurret);

    L.selectUnitById(uid, { forceCenter: false });
    R.camera.bypassBoundsClamp = true;
    R.camera.userCameraDistance = R.camera.goalDistance = R.camera.distance = 15.4;
    L._focusOverviewOnTileOptical(S, 10, 8, true, 0.58, 0.015);

    window.__simTimeSec = 10.0;
    R.render(S, L.uiState, 16.67, window.__simTimeSec);
    const pose0 = R._unitWorldOrientation.get(uid);
    if (pose0) {
      pose0.clearYaw = startTurret;
      pose0.muzzleYaw = startTurret;
    }
    L.ui?.updateHud?.(S, L.uiState);

    return { revealedBehindCount, directLosCount };
  }, tnk1Uid);

  console.log('[p02] Satellite idle setup:', satPrep);
  assert.equal(satPrep.revealedBehindCount, 12);
  assert.equal(satPrep.directLosCount, 0, 'All 12 satellite-revealed enemies must lack direct LOS to (10,8)');

  const idleResult = await page.evaluate((uid) => {
    const muzzleRadSeries = [];
    const hullRadSeries = [];
    let maxIdleHullPen = 0;
    let maxIdleBarrelPen = 0;

    for (let f = 1; f <= 300; f++) {
      window.__simTimeSec += 0.01667;
      // Keep satellite scan fully revealed throughout all 300 frames
      if (Array.isArray(R._satScans3D)) {
        for (const sc of R._satScans3D) sc.ageMs = 1500;
      }
      R.render(S, L.uiState, 16.67, window.__simTimeSec);
      const a = window.auditTankPoseVsWalls(uid);
      muzzleRadSeries.push(a.muzzleYaw);
      hullRadSeries.push(a.hullYaw);
      if (a.hullWallPenetrationM > maxIdleHullPen) maxIdleHullPen = a.hullWallPenetrationM;
      if (a.barrelWallPenetrationM > maxIdleBarrelPen) maxIdleBarrelPen = a.barrelWallPenetrationM;
    }

    // Measure oscillation strictly over the last 200 frames (frames 101..300 -> indices 100..299)
    const refYaw = muzzleRadSeries[100];
    let minOffDeg = Infinity;
    let maxOffDeg = -Infinity;
    let maxHullAxisErrLast200 = 0;
    let maxTurretToHullErrLast200 = 0;
    for (let i = 100; i < 300; i++) {
      const offDeg = window.wrapRad(muzzleRadSeries[i] - refYaw) * (180 / Math.PI);
      if (offDeg < minOffDeg) minOffDeg = offDeg;
      if (offDeg > maxOffDeg) maxOffDeg = offDeg;
      const hErr = window.angleDiffDeg(hullRadSeries[i], Math.PI * 0.5);
      if (hErr > maxHullAxisErrLast200) maxHullAxisErrLast200 = hErr;
      const thErr = window.angleDiffDeg(muzzleRadSeries[i], hullRadSeries[i]);
      if (thErr > maxTurretToHullErrLast200) maxTurretToHullErrLast200 = thErr;
    }
    const oscDeg = +(maxOffDeg - minOffDeg).toFixed(6);

    return {
      totalFrames: 300,
      evaluatedTailFrames: 200,
      idleTurretOscillationDeg: oscDeg,
      finalHullYawDeg: +(hullRadSeries[299] * 180 / Math.PI).toFixed(4),
      finalMuzzleYawDeg: +(muzzleRadSeries[299] * 180 / Math.PI).toFixed(4),
      maxHullAxisErrLast200Deg: +maxHullAxisErrLast200.toFixed(5),
      maxTurretToHullErrLast200Deg: +maxTurretToHullErrLast200.toFixed(5),
      maxIdleHullPenM: +maxIdleHullPen.toFixed(5),
      maxIdleBarrelPenM: +maxIdleBarrelPen.toFixed(5),
      threatYawWhileBlocked: R._visibleThreatYaw(S, U(uid), 21.0, 17.0)
    };
  }, tnk1Uid);

  console.log('[p02] 300-frame post-Satellite idle audit:', idleResult);
  await shot(1);

  if (idleResult.maxIdleHullPenM > maxHullWallIntersectionM) maxHullWallIntersectionM = idleResult.maxIdleHullPenM;
  if (idleResult.maxIdleBarrelPenM > maxBarrelWallPenetrationM) maxBarrelWallPenetrationM = idleResult.maxIdleBarrelPenM;
  if (idleResult.maxHullAxisErrLast200Deg > maxAlleyHullAxisErrorDeg) {
    maxAlleyHullAxisErrorDeg = idleResult.maxHullAxisErrLast200Deg;
  }

  // Positive control: verify an enemy WITH real direct LOS, within weapon range (<=4), and wall-free bearing IS tracked!
  const directLosControl = await page.evaluate((uid) => {
    const tnk = U(uid);
    const eu = S.units.find((u) => u && u.alive && u.team === 'enemy');
    eu.x = 10;
    eu.y = 5; // 3 tiles due North along open Alley 21 centerline (hasLos === true, dist = 3 <= 4, 0 wall hit)
    eu.spotted = true;
    if (eu.concealedFor) eu.concealedFor.player = false;
    S.fog.player[5][10] = 0;
    const hasDirectLos = window.__hasLosCore(S, tnk.x, tnk.y, eu.x, eu.y);
    const trackedYaw = R._visibleThreatYaw(S, tnk, 21.0, 17.0);
    return {
      hasDirectLos,
      trackedYawDeg: trackedYaw != null ? +(trackedYaw * 180 / Math.PI).toFixed(2) : null
    };
  }, tnk1Uid);
  console.log('[p02] Direct-LOS positive control:', directLosControl);
  assert.equal(directLosControl.hasDirectLos, true);
  assert.equal(directLosControl.trackedYawDeg, 90);

  // Restore live render loop & measure 120-frame p95 frame budget on Bakhmut overview
  await page.evaluate(() => {
    restoreBattleSnapshot(window.__unitSnap0, window.__fogSnap0, window.__spottedSnap0);
    if (window.__pausedMainRender) {
      L.renderer.render = window.__pausedMainRender;
      window.__pausedMainRender = null;
    }
    R.camera.bypassBoundsClamp = false;
    L.renderer.alignCamera3DToFront(S, true);
  });
  await wait(500);
  const perf = await page.evaluate(async () => {
    for (let w = 0; w < 25; w++) await new Promise(requestAnimationFrame);
    return await window.__measureFrames(120);
  });
  console.log('[p02] 120-frame D3D11 performance:', perf);

  const report = {
    ok: true,
    gpu: envInfo.gpu,
    viewport: envInfo.viewport,
    outDir,
    screenshots: shotNames.map((n) => path.join(outDir, n)),
    metrics: {
      hullWallIntersectionM: +maxHullWallIntersectionM.toFixed(5),
      maxBarrelWallPenetrationM: +maxBarrelWallPenetrationM.toFixed(5),
      maxAlleyHullAxisErrorDeg: +maxAlleyHullAxisErrorDeg.toFixed(4),
      maxPostAlignTurretToHullErrorDeg: +maxPostAlignTurretToHullErrorDeg.toFixed(4),
      idleTurretOscillationDeg: idleResult.idleTurretOscillationDeg,
      idleHullAxisErrorDeg: idleResult.maxHullAxisErrLast200Deg,
      idleTurretToHullErrorDeg: idleResult.maxTurretToHullErrLast200Deg,
      p95FrameMs: perf.p95FrameMs
    },
    routeReports,
    idleResult,
    directLosControl,
    perf,
    errors
  };

  const reportPath = path.join(outDir, 'p02_audit_d3d11.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');

  assert.equal(report.metrics.hullWallIntersectionM, 0, `Expected hullWallIntersectionM === 0, got ${report.metrics.hullWallIntersectionM}`);
  assert.equal(report.metrics.maxBarrelWallPenetrationM, 0, `Expected maxBarrelWallPenetrationM === 0, got ${report.metrics.maxBarrelWallPenetrationM}`);
  assert.ok(report.metrics.maxAlleyHullAxisErrorDeg <= 4.0, `Expected maxAlleyHullAxisErrorDeg <= 4.0, got ${report.metrics.maxAlleyHullAxisErrorDeg}`);
  assert.ok(report.metrics.maxPostAlignTurretToHullErrorDeg <= 5.0, `Expected maxPostAlignTurretToHullErrorDeg <= 5.0, got ${report.metrics.maxPostAlignTurretToHullErrorDeg}`);
  assert.equal(idleResult.threatYawWhileBlocked, null);
  assert.equal(report.metrics.idleTurretOscillationDeg, 0, `Expected idleTurretOscillationDeg === 0, got ${report.metrics.idleTurretOscillationDeg}`);
  assert.ok(report.metrics.idleHullAxisErrorDeg <= 4.0);
  assert.ok(report.metrics.idleTurretToHullErrorDeg <= 0.5);
  assert.ok(report.metrics.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${report.metrics.p95FrameMs}`);
  assert.deepEqual(errors, []);

  console.log('[p02] PASS:', report.metrics);
  console.log('[p02] Report written to:', reportPath);
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl'] });
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

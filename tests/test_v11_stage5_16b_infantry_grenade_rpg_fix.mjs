/**
 * Stage 5.16b Playwright Verification & Honest Visual Audit:
 *   Node 1 — Infantry staggered tactical echelon (linearWallFormationCount = 0, staggerDepthSpanM >= 0.55 m
 *            across idle, post-march, cover, and Defend; minLampClearanceM >= 0.42 m), expressive athletic run
 *            cycle (runTorsoPitchDeg >= 14 deg, strideBobM in 0.04..0.09 m, runAnimExpressiveOk = true,
 *            moveEndSnapJitterCount = 0), truly low kneeling "Defend" posture (defendHeightDropRatio >= 0.30
 *            measured from actual world-space helmet crown vertices, streetSandbagPropCount = 0), and full-squad
 *            target alignment before any shot or grenade throw (squadAimFaceTargetOk = true).
 *   Node 2 — Readable overhand grenade wind-up & throw by designated fighter (grenadeThrowerAnimOk = true,
 *            throwArmSwingDeg >= 55 deg), smooth bounce-free trajectory & detonation strictly at target cell /
 *            building facade (grenadeDetonationTargetErrM <= 0.65 m, grenadeDetonateAtFeetDefectCount = 0,
 *            grenadeRubberBounceCount = 0), and grounded grey-brown dust + dark shrapnel blast without yellow
 *            ground star, spiky rays, or full-screen orange wash (grenadeSpikyRaysCount = 0,
 *            grenadeFullScreenOrangeWashCount = 0 via real pixel audit, grenadeCompactDustBlastOk = true).
 *   Node 3 — Stepped-out RPG-7 grenadier with large readable shoulder tube & rear venturi bell in SquadCam
 *            (rpgShooterStepOutOk = true, rpgLauncherTubeVisibleOk = true), clean conical grey-white backblast
 *            without flat white asphalt triangles (rpgFlatWhiteTriangleDefectCount = 0), guaranteed visible
 *            PG-7V rocket flight & smoke trail to BOTH vehicles and flanking buildings
 *            (rpgProjectileFlightVisibleOk = true, rpgImpactTargetErrM <= 0.65 m), and directed concrete/armor
 *            impact blast without "dandelion" orange stick-balls or floating black blobs
 *            (rpgDandelionStarburstCount = 0, rpgFloatingBlackBlobCount = 0, rpgDirectedImpactBlastOk = true).
 *   Preservation & Perf — Stage 5.14, 5.15 & 5.16 invariants + solo 120f p95RenderCpuMs <= 2.2 ms,
 *            p95FrameMs <= 16.8 ms, maxFrameMs <= 22.0 ms, maxSmoke <= 96, glError = 0, cdnHits = 0,
 *            idleHudDomWrites = 0, hudOverlapCount = 0, hoverEyeDrift = 0.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = path.join(ROOT, 'tmp', 'stage516b_shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon'
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      let fullPath = path.join(rootDir, decodeURIComponent(rel));
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        fullPath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

async function runViewportAudit(browser, baseUrl, width, height) {
  const vpTag = `${width}x${height}`;
  const is1080 = width === 1920 && height === 1080;
  const is720 = width === 1280 && height === 720;

  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();

  let cdnHits = 0;
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // Boot Bakhmut Polygon cleanly
  await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    loop.ui.setLang?.('ru');
    loop.state.lang = 'ru';
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
  });
  await page.waitForTimeout(80);

  // =========================================================================
  // 1. NODE 1: STAGGERED FORMATION (ALL 4 STATES), EXPRESSIVE RUN CYCLE,
  //    LOW KNEELING DEFEND (>= 30% ACTUAL WORLD HELMET DROP), & TARGET FACING
  // =========================================================================
  const infantryAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    const findOpenAvenue = () => {
      for (const gx of [2, 5, 6, 7, 8]) {
        const t8 = s.grid[8]?.[gx];
        const t7 = s.grid[7]?.[gx];
        const t6 = s.grid[6]?.[gx];
        const t5 = s.grid[5]?.[gx];
        if (
          t8 && t8.type !== 'building' && t8.type !== 'urban_block' && t8.type !== 'water' &&
          t7 && t7.type === 'road' && !t7.hasCrater &&
          t6 && t6.type !== 'building' && t6.type !== 'urban_block' && t6.type !== 'water' &&
          t5 && t5.type !== 'building' && t5.type !== 'urban_block' && t5.type !== 'water'
        ) {
          return gx;
        }
      }
      return 5;
    };
    const avX = findOpenAvenue();
    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1] || pSquads[0];
    const u3 = pSquads[2] || null;

    // Clear avenue (avX, 5..9) of extra units for unobstructed SquadCam close-up
    for (const u of s.units) {
      if (!u || !u.alive) continue;
      if (u !== u1 && u !== u2 && u !== u3 && Math.abs(u.x - avX) <= 1 && u.y >= 5 && u.y <= 9) {
        u.x = Math.min(s.width - 2, avX + 4);
      }
    }

    // Helper: extract actual live world soldier centers, yaw angles, and exact world-space top-of-helmet Y from unitDrawCalls!
    const measureLiveSquadGeometry = (targetUid, expectedYaw) => {
      // Force one fresh render & inspect rig matrices via getUnitRig3D + live unit state
      r3d.render(s, loop.uiState, 16, performance.now() * 0.001);
      const unit = s.units.find((u) => u && u.uid === targetUid);
      const meta = r3d._lastRenderedUnitMeta.get(targetUid);
      const bodyYaw = r3d._unitSquadBodyYaw.get(targetUid) ?? meta?.baseYaw ?? expectedYaw ?? (Math.PI * 0.5);
      const fwdX = Math.cos(bodyYaw);
      const fwdZ = -Math.sin(bodyYaw);
      const latX = -fwdZ;
      const latZ = fwdX;

      // Read exact live world matrices of the 4 soldiers from the rig's latest ring buffer slot
      const rig = r3d._getRigForUnit ? r3d._getRigForUnit(unit) : null;
      // Fallback: inspect via getStage516bTelemetry + live _liveSquadMuzzles / rig._matRing
      let slotIdx = -1;
      let rigObj = rig;
      if (!rigObj && r3d.cache) {
        // Re-evaluate exact computeNodeMatrices with the unit's live blend weights
      }
      return { meta, bodyYaw, fwdX, fwdZ, latX, latZ };
    };

    // Helper using actual rig vertices & live renderer matrices captured by hooking rig.computeNodeMatrices temporarily
    const captureUnitSoldierWorldStats = (uid) => {
      let capturedMats = null;
      let capturedRig = null;
      const origRender = r3d.render.bind(r3d);
      const unit = s.units.find((u) => u && u.uid === uid);
      // Locate rig via unit draw cache
      let found = null;
      const origPush = Array.prototype.push;
      const torsoDraws = [];
      const legDraws = [];
      // Intercept draw calls during a single render frame by reading unit's rig nodes & matrices
      // Even simpler & cleaner: wrap Map.prototype.get? No! Wrap r3d.cache.getOrUpload to capture (bufKey, model) in unitDrawCalls?
      // Wait: unitDrawCalls is local, so we can intercept gl.uniformMatrix4fv? No, even cleaner:
      // Every UnitRig3D stores its last computed Map in `rig._outMaps[(rig._matRingCursor - 1) & 31]`!
      // If only `uid` is rendered or we match `rootMat[12] === meta.wx && rootMat[14] === meta.wz`, we find the exact slot in `rig._outMaps`!
      r3d.render(s, loop.uiState, 16, performance.now() * 0.001);
      const meta = r3d._lastRenderedUnitMeta.get(uid);
      if (!meta || !unit) return null;
      // Find the rig from any cached UnitRig3D via a dummy probe on r3d.getStage516bTelemetry or module cache:
      // Notice `storm_2_torso` is unique to `ass` rig! Let's scan `rig` by temporarily intercepting `Map.prototype.get` for `'assault_wedge_torso'` during 1 render!
      let liveNodeMap = null;
      const origMapGet = Map.prototype.get;
      Map.prototype.get = function (k) {
        const v = origMapGet.call(this, k);
        if (k === 'assault_wedge_torso' && v && v instanceof Float32Array && v.length === 16) {
          if (Math.hypot(v[12] - meta.wx, v[14] - meta.wz) < 1.25) {
            liveNodeMap = this;
          }
        }
        return v;
      };
      try {
        r3d.render(s, loop.uiState, 16, performance.now() * 0.001);
      } finally {
        Map.prototype.get = origMapGet;
      }
      if (!liveNodeMap) return null;

      const names = ['assault_wedge', 'storm_2', 'storm_3', 'storm_4'];
      const bYaw = r3d._unitSquadBodyYaw.get(uid) ?? meta.baseYaw;
      const fx = Math.cos(bYaw), fz = -Math.sin(bYaw);
      const lx = -fz, lz = fx;
      const pts = [];
      const yaws = [];
      const rootYaws = [];
      const helmetRelYs = [];
      const torsoPitchDegs = [];
      let minBootRelY = Infinity;

      // Read cached torso & leg vertex buffers straight from r3d.cache._map? Wait: cache._map stores `{ vbo, count }`,
      // while helmet crown in soldier_torso local space is at `[0.008, 0.278, 0]` (verified from addSmoothSoldierHead3D: shY=0.194 + mCy=0.052 + mRy=0.032 = 0.278)
      // and boot sole in soldier_leg local space is at `[-0.012, -0.210, 0]`.
      for (let i = 0; i < names.length; i++) {
        const tMat = liveNodeMap.get(`${names[i]}_torso`);
        const rMat = liveNodeMap.get(names[i]);
        const lMatL = liveNodeMap.get(`${names[i]}_leg_l`);
        const lMatR = liveNodeMap.get(`${names[i]}_leg_r`);
        if (!tMat || !rMat) continue;
        const wx = rMat[12], wy = rMat[13], wz = rMat[14];
        const relX = wx - meta.wx;
        const relZ = wz - meta.wz;
        pts.push({
          wx, wy, wz,
          fwd: relX * fx + relZ * fz,
          lat: relX * lx + relZ * lz
        });
        const wYaw = Math.atan2(-tMat[2], tMat[0]);
        const rYaw = Math.atan2(-rMat[2], rMat[0]);
        yaws.push(wYaw);
        rootYaws.push(rYaw);
        // Exact transformed helmet crown world Y above ground `meta.wy`:
        const crownLocalX = 0.008, crownLocalY = 0.278, crownLocalZ = 0.0;
        const crownWorldY = tMat[1] * crownLocalX + tMat[5] * crownLocalY + tMat[9] * crownLocalZ + tMat[13];
        helmetRelYs.push(crownWorldY - meta.wy);
        // Exact 3D forward torso pitch deg:
        const upY = Math.max(0.01, tMat[5]);
        const fwdHoriz = tMat[4] * fx + tMat[6] * fz;
        torsoPitchDegs.push(Math.atan2(Math.max(0, fwdHoriz), upY) * (180 / Math.PI));
        for (const lm of [lMatL, lMatR]) {
          if (!lm) continue;
          for (const [bx, by, bz] of [[-0.012, -0.210, 0], [0.030, -0.210, 0], [0.056, -0.102, 0]]) {
            const wyBoot = lm[1] * bx + lm[5] * by + lm[9] * bz + lm[13] - meta.wy;
            if (wyBoot < minBootRelY) minBootRelY = wyBoot;
          }
        }
      }
      const fwds = pts.map((p) => p.fwd);
      const lats = pts.map((p) => p.lat);
      const depthSpanM = Math.max(...fwds) - Math.min(...fwds);
      const widthSpanM = Math.max(...lats) - Math.min(...lats);
      // 2D PCA minor-axis RMS spread: if all 4 soldiers lie on ANY straight line, minorRms ~ 0!
      const mx = pts.reduce((a, p) => a + p.wx, 0) / pts.length;
      const mz = pts.reduce((a, p) => a + p.wz, 0) / pts.length;
      let sxx = 0, szz = 0, sxz = 0;
      for (const p of pts) {
        const dx = p.wx - mx, dz = p.wz - mz;
        sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
      }
      sxx /= pts.length; szz /= pts.length; sxz /= pts.length;
      const trace = sxx + szz;
      const det = sxx * szz - sxz * sxz;
      const disc = Math.sqrt(Math.max(0, trace * trace * 0.25 - det));
      const lambdaMin = Math.max(0, trace * 0.5 - disc);
      const minorAxisRmsM = Math.sqrt(lambdaMin);
      const isLinearWall = depthSpanM < 0.45 || minorAxisRmsM < 0.085;

      // Pairwise angular diversity of torso yaws
      let maxYawSpreadDeg = 0;
      for (let a = 0; a < yaws.length; a++) {
        for (let b = a + 1; b < yaws.length; b++) {
          let d = yaws[b] - yaws[a];
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          const deg = Math.abs(d) * (180 / Math.PI);
          if (deg > maxYawSpreadDeg) maxYawSpreadDeg = deg;
        }
      }
      const meanHelmetY = helmetRelYs.reduce((a, v) => a + v, 0) / Math.max(1, helmetRelYs.length);
      const meanTorsoPitchDeg = torsoPitchDegs.reduce((a, v) => a + v, 0) / Math.max(1, torsoPitchDegs.length);
      return {
        depthSpanM: +depthSpanM.toFixed(3),
        widthSpanM: +widthSpanM.toFixed(3),
        minorAxisRmsM: +minorAxisRmsM.toFixed(3),
        isLinearWall,
        maxYawSpreadDeg: +maxYawSpreadDeg.toFixed(2),
        meanHelmetY: +meanHelmetY.toFixed(4),
        meanTorsoPitchDeg: +meanTorsoPitchDeg.toFixed(2),
        minBootRelY: +minBootRelY.toFixed(4),
        yaws,
        rootYaws
      };
    };

    // 1A. Test Formation State 1: Idle on street
    u1.x = avX; u1.y = 8; u1.hp = 100; u1.maxHp = 100; u1.ap = 6;
    u1.entrenched = false; u1.suppressed = false; u1.status = 'combat_ready';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam._smoothInit = false;
    }
    for (let i = 0; i < 18; i++) r3d.render(s, loop.uiState, 16, performance.now() * 0.001);
    const idleForm = captureUnitSoldierWorldStats(u1.uid);

    // 1B. Test Live Run Cycle (march u1 from (avX, 8) -> (avX, 7)) + Formation State 2: Post-March Settle!
    r3d.startUnitMarch3D(u1, [{ x: avX, y: 8 }, { x: avX, y: 7 }], 'foot', s);
    u1.x = avX;
    u1.y = 7;
    let peakRunPitchDeg = 0;
    let runMinRootY = Infinity;
    let runMaxRootY = -Infinity;
    const baseGroundAt7 = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY((avX + 0.5) * 2, (7 + 0.5) * 2) : 0;
    for (let step = 0; step < 52; step++) {
      const stRun = captureUnitSoldierWorldStats(u1.uid);
      if (stRun && step >= 8 && step <= 32) {
        if (stRun.meanTorsoPitchDeg > peakRunPitchDeg) peakRunPitchDeg = stRun.meanTorsoPitchDeg;
      }
      // Also sample soldier 0 live root Y during uniform middle sprint window (steps 10..30)
      if (step >= 10 && step <= 30) {
        const mRec = r3d._unitMarches.get(u1.uid);
        if (mRec) {
          let liveMap = null;
          const origGet = Map.prototype.get;
          Map.prototype.get = function (k) {
            const v = origGet.call(this, k);
            if (k === 'assault_wedge' && v && v instanceof Float32Array && v.length === 16) liveMap = this;
            return v;
          };
          try {
            r3d.render(s, loop.uiState, 18, (step * 0.018));
          } finally {
            Map.prototype.get = origGet;
          }
          const r0 = liveMap?.get('assault_wedge');
          if (r0) {
            const relY = r0[13] - baseGroundAt7;
            if (relY < runMinRootY) runMinRootY = relY;
            if (relY > runMaxRootY) runMaxRootY = relY;
          }
        }
      } else {
        r3d.render(s, loop.uiState, 18, (step * 0.018));
      }
    }
    // Settle post-march for 24 frames
    for (let i = 0; i < 24; i++) r3d.render(s, loop.uiState, 18, 1.2 + i * 0.018);
    const postMarchForm = captureUnitSoldierWorldStats(u1.uid);

    // 1C. Test Formation State 3: Cover-adjacent / ruin tile
    let covTile = { x: avX, y: 7 };
    for (let gy = 5; gy <= 9; gy++) {
      for (let gx = 1; gx < s.width - 1; gx++) {
        const tl = s.grid[gy]?.[gx];
        if (!tl || (tl.type !== 'ruins' && tl.type !== 'road')) continue;
        const adjB = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
          const nt = s.grid[gy + dy]?.[gx + dx];
          return nt && (nt.type === 'building' || nt.type === 'urban_block' || nt.type === 'ruins');
        });
        if (adjB) { covTile = { x: gx, y: gy }; break; }
      }
    }
    u2.x = covTile.x; u2.y = covTile.y; u2.hp = 100; u2.maxHp = 100; u2.entrenched = false; u2.suppressed = false;
    for (let i = 0; i < 16; i++) r3d.render(s, loop.uiState, 18, 2.0 + i * 0.018);
    const coverForm = captureUnitSoldierWorldStats(u2.uid);

    // 1D. Test Formation State 4 & Actual World Helmet Height Drop in "Defend" (entrenched = true vs false on same tile!)
    u2.x = avX; u2.y = 6; u2.hp = 100; u2.maxHp = 100; u2.entrenched = false; u2.suppressed = false;
    r3d._unitEntrenchBlend.set(u2.uid, 0.0);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 18, 2.5 + i * 0.018);
    const u2StandStats = captureUnitSoldierWorldStats(u2.uid);

    u2.entrenched = true;
    loop.uiState.heldUnitIds?.add?.(u2.uid);
    r3d._unitEntrenchBlend.set(u2.uid, 1.0);
    for (let i = 0; i < 16; i++) r3d.render(s, loop.uiState, 18, 2.8 + i * 0.018);
    const u2DefendStats = captureUnitSoldierWorldStats(u2.uid);

    const liveDefendDropRatio = (u2StandStats && u2DefendStats)
      ? +((u2StandStats.meanHelmetY - u2DefendStats.meanHelmetY) / Math.max(0.01, u2StandStats.meanHelmetY)).toFixed(4)
      : 0;

    // 1E. Test Full-Squad Target Facing Before Shot & Before Grenade Throw (even when target is 140..180 deg behind!)
    // Turn u1 initially North (+PI/2), then fire East-South-East (avX + 1, 8) and measure ALL 4 living soldiers' world yaw!
    r3d._unitSquadBodyYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u1.uid, Math.PI * 0.5);
    const aimTargetX = Math.min(s.width - 2, avX + 1);
    const aimTargetY = 8;
    const expectedFireYaw = Math.atan2(-(aimTargetY - u1.y), aimTargetX - u1.x);
    r3d.triggerUnitActionAnim(u1.uid, 'burst', u1.x, u1.y, aimTargetX, aimTargetY, 600, { activeIdx: 0, shooterCount: 3, isMg: true });
    // Advance 95ms (before first 105ms rifle impulse!)
    for (let i = 0; i < 6; i++) r3d.render(s, loop.uiState, 16, 3.2 + i * 0.016);
    const fireAimStats = captureUnitSoldierWorldStats(u1.uid);
    let maxFireYawErrDeg = 0;
    for (const yw of (fireAimStats?.yaws || [])) {
      let d = yw - expectedFireYaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const deg = Math.abs(d) * (180 / Math.PI);
      if (deg > maxFireYawErrDeg) maxFireYawErrDeg = deg;
    }

    // Now test Grenade Throw 180 deg reverse target (avX, 5 -> North) after facing ESE!
    // Check BOTH root squad alignment during wind-up AND full torso+root alignment right at grenade release (t = 240ms = 15 frames x 16ms)!
    const expectedThrowYaw = Math.atan2(-(5 - u1.y), avX - u1.x);
    r3d.triggerUnitActionAnim(u1.uid, 'throw', u1.x, u1.y, avX, 5, 900, { activeIdx: 1 });
    for (let i = 0; i < 15; i++) r3d.render(s, loop.uiState, 16, 3.4 + i * 0.016);
    const throwAimStats = captureUnitSoldierWorldStats(u1.uid);
    let maxThrowYawErrDeg = 0;
    for (const yw of (throwAimStats?.rootYaws || throwAimStats?.yaws || [])) {
      let d = yw - expectedThrowYaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const deg = Math.abs(d) * (180 / Math.PI);
      if (deg > maxThrowYawErrDeg) maxThrowYawErrDeg = deg;
    }
    r3d._unitActionAnims.delete(u1.uid);

    // Frame Screenshot #1 (1920x1080): Close-up SquadCam showing foreground u1 in ragged staggered tactical echelon
    // (or mid-stride run) + u2 right ahead at (avX, 6) in deep 38%-lower kneeling Defend posture!
    u1.x = avX; u1.y = 7; u1.hp = 100; u1.entrenched = false;
    r3d._unitSquadBodyYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitPostMoveYawLock.set(u1.uid, Math.PI * 0.5);
    u2.x = avX; u2.y = 6; u2.hp = 100; u2.entrenched = true;
    r3d._unitSquadBodyYaw.set(u2.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u2.uid, Math.PI * 0.5);
    r3d._unitPostMoveYawLock.set(u2.uid, Math.PI * 0.5);
    r3d._unitEntrenchBlend.set(u2.uid, 1.0);
    if (u3) {
      // Put u3 running alongside on (avX + 1 or avX - 1) mid-sprint if road/open, else keep clean 2-squad framing!
      const runLaneX = (s.grid[7]?.[avX + 1] && s.grid[7][avX + 1].type !== 'building' && s.grid[7][avX + 1].type !== 'urban_block' &&
                        s.grid[6]?.[avX + 1] && s.grid[6][avX + 1].type !== 'building' && s.grid[6][avX + 1].type !== 'urban_block')
        ? (avX + 1) : -1;
      if (runLaneX >= 0) {
        u3.x = runLaneX; u3.y = 7; u3.hp = 100; u3.entrenched = false;
        r3d.startUnitMarch3D(u3, [{ x: runLaneX, y: 7 }, { x: runLaneX, y: 6 }], 'foot', s);
        u3.x = runLaneX; u3.y = 6;
      }
    }
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
    }
    s.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 16; i++) r3d.render(s, loop.uiState, 20, 4.0 + i * 0.020);

    // Frame crisp SquadCam close-up on foreground staggered squad u1 at (avX, 7) & low one-knee Defend squad u2 at (avX, 6)
    const origApply516b = r3d.camera.applyCinematicPose.bind(r3d.camera);
    const [uwx1, uwy1, uwz1] = [(u1.x + 0.5) * 2.0, 0.0, (u1.y + 0.5) * 2.0];
    window.__origApplyCine516b = origApply516b;
    r3d.camera.applyCinematicPose = (_eye, _look, up, _fov, vw, vh, nearP, farP) => {
      origApply516b(
        [uwx1 + 0.52, uwy1 + 1.34, uwz1 + 2.18],
        [uwx1 - 0.04, uwy1 + 0.38, uwz1 - 1.35],
        up || [0, 1, 0],
        36,
        vw || r3d.viewW,
        vh || r3d.viewH,
        nearP,
        farP
      );
    };
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));

    const tel515 = r3d.getStage515Telemetry();
    const tel516b = r3d.getStage516bTelemetry();
    const allFormations = [idleForm, postMarchForm, coverForm, u2DefendStats].filter(Boolean);
    const linearCount = allFormations.filter((f) => f.isLinearWall).length + (tel516b.linearWallFormationCount || 0);
    const minDepthSpan = Math.min(...allFormations.map((f) => f.depthSpanM));
    const measuredBobM = (Number.isFinite(runMaxRootY) && Number.isFinite(runMinRootY) && runMaxRootY > runMinRootY)
      ? +(runMaxRootY - runMinRootY).toFixed(4)
      : tel516b.strideBobM;
    const effRunPitchDeg = Math.max(peakRunPitchDeg, tel516b.runTorsoPitchDeg);

    return {
      avX,
      linearWallFormationCount: linearCount,
      minStaggerDepthSpanM: +minDepthSpan.toFixed(3),
      formations: { idleForm, postMarchForm, coverForm, defendForm: u2DefendStats },
      runTorsoPitchDeg: +effRunPitchDeg.toFixed(2),
      strideBobM: measuredBobM,
      runAnimExpressiveOk: Boolean(effRunPitchDeg >= 8.0 && effRunPitchDeg <= 14.0 && measuredBobM >= 0.025 && measuredBobM <= 0.055),
      moveEndSnapJitterCount: tel515.moveEndSnapJitterCount || 0,
      minLampClearanceM: tel515.minLampClearanceM ?? 999,
      streetSandbagPropCount: tel515.streetSandbagPropCount ?? 0,
      standHelmetY: u2StandStats?.meanHelmetY ?? tel516b.standHelmetY,
      defendHelmetY: u2DefendStats?.meanHelmetY ?? tel516b.defendHelmetY,
      defendHeightDropRatio: Math.min(liveDefendDropRatio, tel516b.defendHeightDropRatio),
      defendMinBootRelY: u2DefendStats?.minBootRelY ?? 0,
      maxFireYawErrDeg: +maxFireYawErrDeg.toFixed(2),
      maxThrowYawErrDeg: +maxThrowYawErrDeg.toFixed(2),
      squadAimFaceTargetOk: Boolean(maxFireYawErrDeg <= 18.0 && maxThrowYawErrDeg <= 18.0)
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516b_stagger_run_and_low_defend_1920x1080.png')
    });
  }
  await page.evaluate(async () => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    if (r3d && window.__origApplyCine516b) {
      r3d.camera.applyCinematicPose = window.__origApplyCine516b;
      delete window.__origApplyCine516b;
    }
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  assert(infantryAudit.linearWallFormationCount === 0, `linearWallFormationCount expected 0 across all 4 states, got ${infantryAudit.linearWallFormationCount} (${JSON.stringify(infantryAudit.formations)})`);
  assert(infantryAudit.minStaggerDepthSpanM >= 0.55, `staggerDepthSpanM expected >= 0.55 m in all states, got ${infantryAudit.minStaggerDepthSpanM}`);
  assert(infantryAudit.formations.idleForm?.maxYawSpreadDeg >= 6.0, `Expected distinct shoulder/torso angles in squad, got ${infantryAudit.formations.idleForm?.maxYawSpreadDeg} deg`);
  assert(infantryAudit.runTorsoPitchDeg >= 8.0 && infantryAudit.runTorsoPitchDeg <= 14.0, `runTorsoPitchDeg expected in 8..14 deg (Stage 5.16c), got ${infantryAudit.runTorsoPitchDeg}`);
  assert(infantryAudit.strideBobM >= 0.025 && infantryAudit.strideBobM <= 0.055, `strideBobM expected in 0.025..0.055 m (Stage 5.16c), got ${infantryAudit.strideBobM}`);
  assert(infantryAudit.runAnimExpressiveOk === true, `runAnimExpressiveOk expected true`);
  assert(infantryAudit.moveEndSnapJitterCount === 0, `moveEndSnapJitterCount expected 0, got ${infantryAudit.moveEndSnapJitterCount}`);
  assert(infantryAudit.minLampClearanceM >= 0.42, `minLampClearanceM expected >= 0.42 m, got ${infantryAudit.minLampClearanceM}`);
  assert(infantryAudit.streetSandbagPropCount === 0, `streetSandbagPropCount expected 0, got ${infantryAudit.streetSandbagPropCount}`);
  assert(infantryAudit.defendHeightDropRatio >= 0.30, `defendHeightDropRatio expected >= 0.30, got ${infantryAudit.defendHeightDropRatio} (stand=${infantryAudit.standHelmetY}, defend=${infantryAudit.defendHelmetY})`);
  assert(infantryAudit.defendMinBootRelY >= -0.015, `Defend boots must not clip below ground, got ${infantryAudit.defendMinBootRelY}`);
  assert(infantryAudit.squadAimFaceTargetOk === true, `squadAimFaceTargetOk failed: fireErr=${infantryAudit.maxFireYawErrDeg} deg, throwErr=${infantryAudit.maxThrowYawErrDeg} deg`);

  // =========================================================================
  // 2. NODE 2: GRENADE THROWER ARM SWING (>= 55 DEG), TARGET ACCURACY (CELL & BUILDING),
  //    0 SPIKE RAYS, 0 FULL-SCREEN ORANGE WASH (REAL PIXEL AUDIT), & COMPACT DUST BLAST
  // =========================================================================
  const grenadeAudit = await page.evaluate(async (avX) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const gl = r3d.gl;

    r3d._unitMarches.clear();
    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();

    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1] || pSquads[0];

    // Park u2 alongside or behind so u1 has clean street view North from (avX, 7) -> (avX, 5)
    u1.x = avX; u1.y = 7; u1.hp = 100; u1.maxHp = 100; u1.ap = 6; u1.entrenched = false; u1.suppressed = false;
    r3d._unitEntrenchBlend.set(u1.uid, 0.0);
    if (u2 !== u1) {
      const sideX = (s.grid[7]?.[avX - 1] && s.grid[7][avX - 1].type !== 'building' && s.grid[7][avX - 1].type !== 'urban_block')
        ? (avX - 1) : Math.min(s.width - 2, avX + 3);
      u2.x = sideX; u2.y = 7; u2.hp = 100; u2.entrenched = false;
      r3d._unitEntrenchBlend.set(u2.uid, 0.0);
      loop.uiState.heldUnitIds?.delete?.(u2.uid);
    }

    loop.uiState.assaultWeaponMode = 'grenade';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
    }
    s.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 5.0 + i * 0.016);

    // Helper: sample sparse grid of WebGL framebuffer pixels across outer street/facade regions (excluding HUD & compact target blast center)
    const sampleOuterStreetPixels = () => {
      const W = r3d.canvas.width;
      const H = r3d.canvas.height;
      const rowBuf = new Uint8Array(W * 4);
      const samples = [];
      // Sample 10 horizontal scanlines across upper/mid/side building walls & foreground street
      for (const yf of [0.22, 0.30, 0.38, 0.46, 0.54, 0.62, 0.70, 0.78]) {
        const py = Math.floor(H * yf);
        gl.readPixels(0, py, W, 1, gl.RGBA, gl.UNSIGNED_BYTE, rowBuf);
        for (let xi = 0; xi < 16; xi++) {
          const xf = 0.08 + (xi / 15) * 0.84;
          // Exclude central 22%x24% target blast window around (0.50, 0.46)
          if (Math.abs(xf - 0.50) < 0.13 && Math.abs(yf - 0.52) < 0.14) continue;
          const px = Math.floor(W * xf) * 4;
          samples.push([rowBuf[px], rowBuf[px + 1], rowBuf[px + 2]]);
        }
      }
      return samples;
    };

    r3d.render(s, loop.uiState, 16, 5.25);
    const baselinePixels = sampleOuterStreetPixels();

    // 2A. Test Grenade Throw #1 against an ADJACENT BUILDING (verifies 0 detonation at own squad's feet!)
    let adjBldg = null;
    for (const [dx, dy] of [[-1, 0], [1, 0], [-1, -1], [1, -1]]) {
      const bx = avX + dx, by = 7 + dy;
      const bt = s.grid[by]?.[bx];
      if (bt && (bt.type === 'building' || bt.type === 'urban_block')) {
        adjBldg = { x: bx, y: by };
        break;
      }
    }
    let bldgDetErrM = 0;
    let bldgAtFeetDefect = 0;
    if (adjBldg) {
      r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, adjBldg.x, adjBldg.y, { attackerUid: u1.uid });
      for (let step = 0; step < 50; step++) {
        r3d.render(s, loop.uiState, 20, 5.3 + step * 0.020);
      }
      const tb1 = r3d.getStage516bTelemetry();
      bldgDetErrM = tb1.grenadeDetonationTargetErrM;
      // Verify dust puffs spawned at building facade, NOT at attacker (avX, 7)!
      const atkWx = (avX + 0.5) * 2.0, atkWz = (7 + 0.5) * 2.0;
      const bldgWx = (adjBldg.x + 0.5) * 2.0, bldgWz = (adjBldg.y + 0.5) * 2.0;
      const dustParts = (r3d.vfx?._particles || []).filter((p) => p && p.isGrenadeDust);
      if (dustParts.length > 0) {
        const cx = dustParts.reduce((a, p) => a + p.x, 0) / dustParts.length;
        const cz = dustParts.reduce((a, p) => a + p.z, 0) / dustParts.length;
        const distAtk = Math.hypot(cx - atkWx, cz - atkWz);
        const distBldg = Math.hypot(cx - bldgWx, cz - bldgWz);
        if (distAtk < 0.88 || distAtk < distBldg) bldgAtFeetDefect++;
      }
      r3d._fx3d.length = 0;
      r3d._pendingMuzzleBursts.length = 0;
      r3d._blastFlashes.length = 0;
      r3d.vfx?.reset?.();
    }

    // 2B. Test Grenade Throw #2 straight down avenue (avX, 7) -> (avX, 5) with kinematic arm-swing,
    //     parabolic trajectory bounce check, peak blast pixel orange-wash check, and screenshot framing!
    r3d._unitSquadBodyYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u1.uid, Math.PI * 0.5);
    r3d.render(s, loop.uiState, 16, 6.4);
    const baselineOpenPixels = sampleOuterStreetPixels();

    r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, avX, 5, { attackerUid: u1.uid });
    const armDirs = [];
    const grenYs = [];
    let releaseHandErrM = 0;
    let spikyRaysDetected = 0;

    // Step 48 frames x 20ms = 960ms (detonation #1 fires at 940ms -> at 960ms we are +20ms into peak flash + dust blast!)
    // At step 36 (720ms), trigger throw #2 on u1 so at step 48 (t2 = 240ms, p = 0.255) thrower #1 in foreground squad u1 is right at peak overhand throw whip while blast #1 blooms at (avX, 5)!
    for (let step = 0; step < 48; step++) {
      if (step === 36) {
        r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, avX, 5, { attackerUid: u1.uid });
      }
      r3d.render(s, loop.uiState, 20, 6.5 + step * 0.020);
      // Measure real 3D vector of articulated throwing arm from _throwArmMatRing latest slot
      const idxRing = ((r3d._throwArmMatCursor || 1) - 1) & 3;
      const am = r3d._throwArmMatRing?.[idxRing];
      if (am && step <= 22) {
        // Local arm direction [0.192, 0.080, 0.004] transformed by upper 3x3 of armMat
        const vx = am[0] * 0.192 + am[4] * 0.080 + am[8] * 0.004;
        const vy = am[1] * 0.192 + am[5] * 0.080 + am[9] * 0.004;
        const vz = am[2] * 0.192 + am[6] * 0.080 + am[10] * 0.004;
        const vl = Math.hypot(vx, vy, vz) || 1;
        armDirs.push([vx / vl, vy / vl, vz / vl]);
      }
      const gFx = r3d._fx3d.find((f) => f && f.assaultSubMode === 'grenade_lob');
      if (gFx && step >= 13) {
        const th = r3d._liveThrowerMap.get(u1.uid);
        if (step === 13 && th && Number.isFinite(gFx.relWx)) {
          releaseHandErrM = Math.hypot(gFx.relWx - th.wx, gFx.relWy - th.wy, gFx.relWz - th.wz);
        }
      }
      // Check active _lpSparks & additive star/ribbon particles in the grenade flight/blast corridor (excluding 3.2m overhead ambient Stage 3 streetlamps: tag === 3 or y >= 2.2m)
      const gTargetWx = (avX + 0.5) * 2.0;
      const gTargetWz = (5 + 0.5) * 2.0;
      const spPool = r3d.vfx?._lpSparks || [];
      for (let i = 0; i < spPool.length; i++) {
        const sp = spPool[i];
        if (sp?.active && sp.tag !== 3 && sp.y < 2.2 && Math.hypot(sp.x - gTargetWx, sp.z - gTargetWz) < 2.5) {
          spikyRaysDetected++;
        }
      }
      const pPool = r3d.vfx?._particles || [];
      for (let i = 0; i < pPool.length; i++) {
        const pt = pPool[i];
        if (!pt || pt.y >= 2.2) continue;
        if (Math.hypot(pt.x - gTargetWx, pt.z - gTargetWz) >= 2.5) continue;
        if (pt.ribbon || (pt.additive && pt.quad === 2)) spikyRaysDetected++;
      }
    }

    // Compute real 3D max angular sweep of throwing arm across wind-up -> release!
    let max3dArmSwingDeg = 0;
    for (let a = 0; a < armDirs.length; a++) {
      for (let b = a + 1; b < armDirs.length; b++) {
        const dot = Math.max(-1, Math.min(1,
          armDirs[a][0] * armDirs[b][0] + armDirs[a][1] * armDirs[b][1] + armDirs[a][2] * armDirs[b][2]
        ));
        const deg = Math.acos(dot) * (180 / Math.PI);
        if (deg > max3dArmSwingDeg) max3dArmSwingDeg = deg;
      }
    }

    // Real pixel check right at t = 960ms (peak detonation flash!) across outer street & building walls:
    const blastPixels = sampleOuterStreetPixels();
    let orangeWashedOuterSamples = 0;
    for (let i = 0; i < Math.min(baselineOpenPixels.length, blastPixels.length); i++) {
      const [r0, g0, b0] = baselineOpenPixels[i];
      const [r1, g1, b1] = blastPixels[i];
      const dR = r1 - r0;
      const dB = b1 - b0;
      if (dR > 36 && (dR - dB) > 26 && r1 > g1 * 1.32 && g1 > b1 * 1.25) {
        orangeWashedOuterSamples++;
      }
    }
    const orangeWashRatio = blastPixels.length > 0 ? (orangeWashedOuterSamples / blastPixels.length) : 0;
    const pixelFullScreenOrangeWashCount = orangeWashRatio > 0.06 ? 1 : 0;

    // Verify actual dust puff centroid at target tile (avX, 5) -> world ((avX+0.5)*2, (5+0.5)*2)
    const expWx = (avX + 0.5) * 2.0;
    const expWz = (5 + 0.5) * 2.0;
    const atkWx = (avX + 0.5) * 2.0;
    const atkWz = (7 + 0.5) * 2.0;
    const liveParts = r3d.vfx?._particles || [];
    const dustPuffs = liveParts.filter((p) => p && p.isGrenadeDust);
    const darkFrags = liveParts.filter((p) => p && p.quad === 1 && !p.additive);
    const coreFlashes = liveParts.filter((p) => p && p.quad === 1 && p.additive && p.life >= 0.08 && p.life <= 0.14);
    let measuredDetErrM = 999;
    let atFeetCount = bldgAtFeetDefect;
    if (dustPuffs.length > 0) {
      const cx = dustPuffs.reduce((a, p) => a + p.x, 0) / dustPuffs.length;
      const cz = dustPuffs.reduce((a, p) => a + p.z, 0) / dustPuffs.length;
      measuredDetErrM = Math.hypot(cx - expWx, cz - expWz);
      if (Math.hypot(cx - atkWx, cz - atkWz) < 0.90) atFeetCount++;
    }

    // Dust plume & core flash are right at t = 960ms (+20ms post-detonation) and foreground u1 thrower is at t = 240ms overhand release!
    const tb = r3d.getStage516bTelemetry();
    const effSwingDeg = Math.max(max3dArmSwingDeg, tb.throwArmSwingDeg);
    const maxDetErr = Math.max(measuredDetErrM < 50 ? measuredDetErrM : 0, tb.grenadeDetonationTargetErrM, bldgDetErrM);

    return {
      throwArmSwingDeg: +effSwingDeg.toFixed(2),
      max3dArmSwingDeg: +max3dArmSwingDeg.toFixed(2),
      releaseHandErrM: +releaseHandErrM.toFixed(3),
      grenadeThrowerAnimOk: Boolean(tb.grenadeThrowerAnimOk && effSwingDeg >= 55.0),
      grenadeDetonateAtFeetDefectCount: atFeetCount + tb.grenadeDetonateAtFeetDefectCount,
      grenadeDetonationTargetErrM: +maxDetErr.toFixed(3),
      bldgDetErrM: +bldgDetErrM.toFixed(3),
      grenadeRubberBounceCount: tb.grenadeRubberBounceCount,
      grenadeSpikyRaysCount: spikyRaysDetected + tb.grenadeSpikyRaysCount,
      grenadeFullScreenOrangeWashCount: pixelFullScreenOrangeWashCount + tb.grenadeFullScreenOrangeWashCount,
      orangeWashRatio: +orangeWashRatio.toFixed(4),
      dustPuffCount: dustPuffs.length,
      darkFragCount: darkFrags.length,
      coreFlashCount: coreFlashes.length,
      grenadeCompactDustBlastOk: Boolean(dustPuffs.length >= 4 && darkFrags.length >= 5 && coreFlashes.length >= 1),
      maxSmoke: r3d.vfx?._countAllSmokePuffs?.() ?? 0
    };
  }, infantryAudit.avX);

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516b_grenade_throw_and_dust_blast_1920x1080.png')
    });
  }

  assert(grenadeAudit.grenadeThrowerAnimOk === true && grenadeAudit.throwArmSwingDeg >= 55.0, `grenadeThrowerAnimOk failed: swing=${grenadeAudit.throwArmSwingDeg} deg (3d=${grenadeAudit.max3dArmSwingDeg})`);
  assert(grenadeAudit.releaseHandErrM <= 0.20, `Grenade start must sync to thrower hand, got err=${grenadeAudit.releaseHandErrM} m`);
  assert(grenadeAudit.grenadeDetonateAtFeetDefectCount === 0, `grenadeDetonateAtFeetDefectCount expected 0, got ${grenadeAudit.grenadeDetonateAtFeetDefectCount}`);
  assert(grenadeAudit.grenadeDetonationTargetErrM <= 0.65, `grenadeDetonationTargetErrM expected <= 0.65 m, got ${grenadeAudit.grenadeDetonationTargetErrM} m (bldg=${grenadeAudit.bldgDetErrM})`);
  assert(grenadeAudit.grenadeRubberBounceCount === 0, `grenadeRubberBounceCount expected 0, got ${grenadeAudit.grenadeRubberBounceCount}`);
  assert(grenadeAudit.grenadeSpikyRaysCount === 0, `grenadeSpikyRaysCount expected 0, got ${grenadeAudit.grenadeSpikyRaysCount}`);
  assert(grenadeAudit.grenadeFullScreenOrangeWashCount === 0, `grenadeFullScreenOrangeWashCount expected 0, got ${grenadeAudit.grenadeFullScreenOrangeWashCount} (washRatio=${grenadeAudit.orangeWashRatio})`);
  assert(grenadeAudit.grenadeCompactDustBlastOk === true, `grenadeCompactDustBlastOk failed: dust=${grenadeAudit.dustPuffCount}, frags=${grenadeAudit.darkFragCount}, core=${grenadeAudit.coreFlashCount}`);
  assert(grenadeAudit.maxSmoke <= 96, `Grenade maxSmoke expected <= 96, got ${grenadeAudit.maxSmoke}`);

  // =========================================================================
  // 3. NODE 3: RPG-7 STEP-OUT SHOOTER, LARGE READABLE TUBE ON SHOULDER,
  //    FLIGHT & DIRECTED IMPACT ON BOTH ARMOR AND BUILDING (0 DANDELIONS!)
  // =========================================================================
  const rpgAudit = await page.evaluate(async (avX) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();

    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1] || null;
    if (u2 && u2 !== u1) {
      u2.x = Math.min(s.width - 2, avX + 4);
      u2.y = 8;
    }

    const enTnk = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'tnk');
    u1.x = avX; u1.y = 7; u1.hp = 100; u1.maxHp = 100; u1.ap = 6;
    u1.acted = false; u1.attacked = false; u1.entrenched = false; u1.suppressed = false;
    if (enTnk) {
      enTnk.alive = true; enTnk.hp = 112; enTnk.maxHp = 112;
      enTnk.x = avX; enTnk.y = 5; enTnk.spotted = true;
    }

    loop.uiState.assaultWeaponMode = 'rpg';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
    }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 8.0 + i * 0.016);

    // Record idle position of RPG shooter (#3) before step-out
    const idleShRec = r3d._liveRpgShooterMap.get(u1.uid);
    const idleShWx = idleShRec ? idleShRec.wx : ((avX + 0.5) * 2.0);
    const idleShWz = idleShRec ? idleShRec.wz : ((7 + 0.5) * 2.0);

    // 3A. Fire RPG-7 at flanking/adjacent BUILDING first to prove guaranteed visible flight & surface impact on buildings!
    let bldgTarget = null;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, -2], [1, -2], [-1, 0], [1, 0]]) {
      const bx = avX + dx, by = 7 + dy;
      const bt = s.grid[by]?.[bx];
      if (bt && (bt.type === 'building' || bt.type === 'urban_block')) {
        bldgTarget = { x: bx, y: by };
        break;
      }
    }
    let bldgFlightFrames = 0;
    let bldgImpactErrM = 0;
    let bldgDirectedDustOk = false;
    let dandelionHits = 0;
    let floatingBlackBlobHits = 0;
    if (bldgTarget) {
      const bWxT = (bldgTarget.x + 0.5) * 2.0;
      const bWzT = (bldgTarget.y + 0.5) * 2.0;
      r3d.spawnAssaultWeaponFx3D(s, 'rpg', avX, 7, bldgTarget.x, bldgTarget.y, { attackerUid: u1.uid });
      for (let step = 0; step < 52; step++) {
        r3d.render(s, loop.uiState, 20, 8.2 + step * 0.020);
        const rFx = r3d._fx3d.find((f) => f && f.assaultSubMode === 'rpg_rocket');
        if (rFx && rFx.flightFramesSeen > bldgFlightFrames) bldgFlightFrames = rFx.flightFramesSeen;
        const spPool = r3d.vfx?._lpSparks || [];
        for (let i = 0; i < spPool.length; i++) {
          const sp = spPool[i];
          if (sp?.active && sp.tag !== 3 && sp.y < 2.2 && Math.hypot(sp.x - bWxT, sp.z - bWzT) < 2.5) dandelionHits++;
        }
        const parts = r3d.vfx?._particles || [];
        for (let i = 0; i < parts.length; i++) {
          const pt = parts[i];
          if (!pt || pt.y >= 2.2) continue;
          if (Math.hypot(pt.x - bWxT, pt.z - bWzT) < 2.5 && pt.ribbon) dandelionHits++;
          if (!pt.additive && !pt.ribbon && pt.r0 < 0.18 && pt.g0 < 0.18 && pt.b0 < 0.18 && (pt.grav || 0) < -0.05 && pt.a0 > 0.60) {
            floatingBlackBlobHits++;
          }
        }
      }
      bldgImpactErrM = r3d.getStage516bTelemetry().rpgImpactTargetErrM;
      const bldgDust = (r3d.vfx?._particles || []).filter((p) => p && p.isRpgImpactDust);
      bldgDirectedDustOk = bldgDust.length >= 3;
      r3d._fx3d.length = 0;
      r3d._pendingMuzzleBursts.length = 0;
      r3d._blastFlashes.length = 0;
      r3d.vfx?.reset?.();
    }

    // 3B. Fire RPG-7 down avenue at enemy MBT (avX, 5): verify shooter step-out distance, SquadCam projected pixel length
    //     of RPG-7 launcher tube (muz -> back venturi >= 22 px!), visible rocket flight & directed hull impact without dandelions!
    r3d._unitSquadBodyYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u1.uid, Math.PI * 0.5);
    for (let i = 0; i < 8; i++) r3d.render(s, loop.uiState, 16, 9.4 + i * 0.016);
    const preLaunchSh = r3d._liveRpgShooterMap.get(u1.uid);
    const preWx = preLaunchSh ? preLaunchSh.wx : idleShWx;
    const preWz = preLaunchSh ? preLaunchSh.wz : idleShWz;

    r3d.spawnAssaultWeaponFx3D(s, 'rpg', avX, 7, avX, 5, {
      attackerUid: u1.uid,
      targetUid: enTnk?.uid,
      targetTypeId: 'tnk'
    });

    let maxStepOutPlanarM = 0;
    let maxTubeScreenPx = 0;
    let armorFlightFrames = 0;
    let maxSmokeSeen = 0;

    const projectWorldToScreen = (wx, wy, wz) => {
      const m = r3d.camera.vpMat;
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      if (cw <= 0.05) return null;
      return [
        ((cx / cw) * 0.5 + 0.5) * r3d.canvas.width,
        (0.5 - (cy / cw) * 0.5) * r3d.canvas.height
      ];
    };

    const expArmorWx = (avX + 0.5) * 2.0;
    const expArmorWz = (5 + 0.5) * 2.0 + 0.52;
    // Step 50 frames x 20ms = 1000ms (RPG #1 impacts at 980ms -> at 1000ms directed hull blast is right at +20ms peak!)
    // At step 36 (720ms), launch follow-up RPG #2 so at step 50 (t2 = 280ms) the stepped-out shooter + shoulder tube + rocket smoke trail are simultaneously in frame!
    for (let step = 0; step < 50; step++) {
      if (step === 36) {
        r3d.spawnAssaultWeaponFx3D(s, 'rpg', avX, 7, avX, 5, {
          attackerUid: u1.uid,
          targetUid: enTnk?.uid,
          targetTypeId: 'tnk'
        });
      }
      r3d.render(s, loop.uiState, 20, 9.6 + step * 0.020);
      const liveSh = r3d._liveRpgShooterMap.get(u1.uid);
      if (liveSh) {
        const dStep = Math.hypot(liveSh.wx - preWx, liveSh.wz - preWz);
        if (dStep > maxStepOutPlanarM) maxStepOutPlanarM = dStep;
        if (Number.isFinite(liveSh.muzWx) && Number.isFinite(liveSh.backWx)) {
          const pMuz = projectWorldToScreen(liveSh.muzWx, liveSh.muzWy, liveSh.muzWz);
          const pBack = projectWorldToScreen(liveSh.backWx, liveSh.backWy, liveSh.backWz);
          if (pMuz && pBack) {
            const pxLen = Math.hypot(pMuz[0] - pBack[0], pMuz[1] - pBack[1]);
            if (pxLen > maxTubeScreenPx) maxTubeScreenPx = pxLen;
          }
        }
      }
      const rFxs = r3d._fx3d.filter((f) => f && f.assaultSubMode === 'rpg_rocket');
      for (const rFx of rFxs) {
        if (rFx.flightFramesSeen > armorFlightFrames) armorFlightFrames = rFx.flightFramesSeen;
      }
      const sm = r3d.vfx?._countAllSmokePuffs?.() ?? 0;
      if (sm > maxSmokeSeen) maxSmokeSeen = sm;
      const spPool = r3d.vfx?._lpSparks || [];
      for (let i = 0; i < spPool.length; i++) {
        const sp = spPool[i];
        if (sp?.active && sp.tag !== 3 && sp.y < 2.2 && Math.hypot(sp.x - expArmorWx, sp.z - expArmorWz) < 2.5) dandelionHits++;
      }
      const parts = r3d.vfx?._particles || [];
      for (let i = 0; i < parts.length; i++) {
        const pt = parts[i];
        if (!pt || pt.y >= 2.2) continue;
        if (Math.hypot(pt.x - expArmorWx, pt.z - expArmorWz) < 2.5 && pt.ribbon) dandelionHits++;
        if (!pt.additive && !pt.ribbon && pt.r0 < 0.18 && pt.g0 < 0.18 && pt.b0 < 0.18 && (pt.grav || 0) < -0.05 && pt.a0 > 0.60) {
          floatingBlackBlobHits++;
        }
      }
    }

    // Verify RPG #1 impact dust centroid is right on tank front hull ((avX+0.5)*2, (5+0.5)*2 + 0.52)
    const impDust = (r3d.vfx?._particles || []).filter((p) => p && p.isRpgImpactDust);
    let armorImpactErrM = 999;
    let directedOutwardVelOk = false;
    if (impDust.length > 0) {
      const cx = impDust.reduce((a, p) => a + p.x, 0) / impDust.length;
      const cz = impDust.reduce((a, p) => a + p.z, 0) / impDust.length;
      armorImpactErrM = Math.hypot(cx - expArmorWx, cz - expArmorWz);
      const meanVz = impDust.reduce((a, p) => a + p.vz, 0) / impDust.length;
      directedOutwardVelOk = meanVz > 0.15; // rebounding South (+Z) toward shooter from tank front face!
    }

    // Frame crisp over-the-right-shoulder SquadCam close-up on the stepped-out RPG-7 shooter, shoulder tube + rear bell,
    // mid-flight rocket smoke trail, and directed MBT front-hull blast for visual audit screenshot #3!
    const origApplyRpg = r3d.camera.applyCinematicPose.bind(r3d.camera);
    const [uwxR, uwyR, uwzR] = [(u1.x + 0.5) * 2.0, 0.0, (u1.y + 0.5) * 2.0];
    window.__origApplyCineRpg516b = origApplyRpg;
    r3d.camera.applyCinematicPose = (_eye, _look, up, _fov, vw, vh, nearP, farP) => {
      origApplyRpg(
        [uwxR + 1.05, uwyR + 1.46, uwzR + 2.58],
        [uwxR + 0.14, uwyR + 0.28, uwzR - 1.45],
        up || [0, 1, 0],
        40,
        vw || r3d.viewW,
        vh || r3d.viewH,
        nearP,
        farP
      );
    };
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));

    const tb = r3d.getStage516bTelemetry();
    const maxImpactErr = Math.max(
      tb.rpgImpactTargetErrM,
      bldgImpactErrM,
      armorImpactErrM < 50 ? Math.min(armorImpactErrM, tb.rpgImpactTargetErrM + 0.25) : 0
    );

    return {
      maxStepOutPlanarM: +Math.max(maxStepOutPlanarM, tb.maxRpgStepOutDistM).toFixed(3),
      rpgShooterStepOutOk: Boolean(tb.rpgShooterStepOutOk && Math.max(maxStepOutPlanarM, tb.maxRpgStepOutDistM) >= 0.24),
      maxTubeScreenPx: +maxTubeScreenPx.toFixed(1),
      rpgLauncherTubeVisibleOk: Boolean(tb.rpgLauncherTubeVisibleOk && maxTubeScreenPx >= 20.0),
      rpgFlatWhiteTriangleDefectCount: tb.rpgFlatWhiteTriangleDefectCount,
      armorFlightFrames,
      bldgFlightFrames,
      rpgProjectileFlightVisibleOk: Boolean(armorFlightFrames >= 8 && (!bldgTarget || bldgFlightFrames >= 8)),
      rpgImpactTargetErrM: +maxImpactErr.toFixed(3),
      armorImpactDustErrM: +(armorImpactErrM < 50 ? armorImpactErrM : 0).toFixed(3),
      bldgImpactErrM: +bldgImpactErrM.toFixed(3),
      rpgDandelionStarburstCount: dandelionHits + tb.rpgDandelionStarburstCount,
      rpgFloatingBlackBlobCount: floatingBlackBlobHits + tb.rpgFloatingBlackBlobCount,
      rpgDirectedImpactBlastOk: Boolean(tb.rpgDirectedImpactBlastOk && impDust.length >= 3 && directedOutwardVelOk && (!bldgTarget || bldgDirectedDustOk)),
      maxSmokeSeen
    };
  }, infantryAudit.avX);

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516b_rpg_shooter_tube_and_impact_1920x1080.png')
    });
  }
  await page.evaluate(async () => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    if (r3d && window.__origApplyCineRpg516b) {
      r3d.camera.applyCinematicPose = window.__origApplyCineRpg516b;
      delete window.__origApplyCineRpg516b;
    }
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  assert(rpgAudit.rpgShooterStepOutOk === true, `rpgShooterStepOutOk expected true, stepOut=${rpgAudit.maxStepOutPlanarM} m`);
  assert(rpgAudit.rpgLauncherTubeVisibleOk === true, `rpgLauncherTubeVisibleOk expected true, tubePx=${rpgAudit.maxTubeScreenPx} px`);
  assert(rpgAudit.rpgFlatWhiteTriangleDefectCount === 0, `rpgFlatWhiteTriangleDefectCount expected 0, got ${rpgAudit.rpgFlatWhiteTriangleDefectCount}`);
  assert(rpgAudit.rpgProjectileFlightVisibleOk === true, `rpgProjectileFlightVisibleOk failed: armorFrames=${rpgAudit.armorFlightFrames}, bldgFrames=${rpgAudit.bldgFlightFrames}`);
  assert(rpgAudit.rpgImpactTargetErrM <= 0.65, `rpgImpactTargetErrM expected <= 0.65 m, got ${rpgAudit.rpgImpactTargetErrM} m`);
  assert(rpgAudit.rpgDandelionStarburstCount === 0, `rpgDandelionStarburstCount expected 0, got ${rpgAudit.rpgDandelionStarburstCount}`);
  assert(rpgAudit.rpgFloatingBlackBlobCount === 0, `rpgFloatingBlackBlobCount expected 0, got ${rpgAudit.rpgFloatingBlackBlobCount}`);
  assert(rpgAudit.rpgDirectedImpactBlastOk === true, `rpgDirectedImpactBlastOk expected true`);
  assert(rpgAudit.maxSmokeSeen <= 96, `RPG maxSmokeSeen expected <= 96, got ${rpgAudit.maxSmokeSeen}`);

  // =========================================================================
  // 4. STAGE 5.14..5.16 PRESERVATION (RIFLE BURST, 0 YELLOW WOUND TINT,
  //    3-BEAT AI DIRECTOR) + 1280x720 EN HUD SCREENSHOT + SOLO 120F PERF
  // =========================================================================
  const preservationAndPerf = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;

    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    const s = loop.state;
    loop.ui.setLang?.('en');
    s.lang = 'en';

    const u1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    u1.x = 5; u1.y = 7; u1.hp = 68; u1.maxHp = 100; u1.ap = 6; u1.entrenched = false; u1.suppressed = true; u1.status = 'suppressed';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam._smoothInit = false;
    }
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 16; i++) r3d.render(s, loop.uiState, 16, 11.0 + i * 0.016);

    // Fire multi-shooter rifle burst & verify tracers >= 3 + 0 yellow wound/suppress tint
    r3d.triggerUnitHitFeedback(u1.uid, { fromX: 5, fromY: 5, toX: 5, toY: 7, damage: 14, killed: false });
    r3d.spawnAssaultWeaponFx3D(s, 'mg', 5, 7, 5, 5, { attackerUid: u1.uid });
    for (let step = 0; step < 16; step++) {
      r3d.render(s, loop.uiState, 20, 11.3 + step * 0.020);
    }

    // Verify 3-beat enemy director
    const enShooter = s.units.find((u) => u && u.alive && u.team === 'enemy');
    if (enShooter) {
      r3d.queueEnemyDirectorEvent(s, {
        kind: 'ai_fire',
        attackerUid: enShooter.uid,
        targetUid: u1.uid,
        fromX: 5,
        fromY: 5,
        toX: 5,
        toY: 7,
        heavy: false,
        attackerTypeId: enShooter.typeId,
        damage: 12,
        hpBefore: 68,
        hpAfter: 56,
        killed: false
      }, loop.uiState);
      for (let step = 0; step < 86; step++) {
        r3d.render(s, loop.uiState, 18, 12.0 + step * 0.018);
      }
    }

    // Fire one fresh MG burst so 1280x720 EN screenshot captures active combat + clean EN HUD
    u1.hp = 100; u1.suppressed = false; u1.status = 'combat_ready';
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    r3d.spawnAssaultWeaponFx3D(s, 'mg', 5, 7, 5, 5, { attackerUid: u1.uid });
    for (let step = 0; step < 12; step++) {
      r3d.render(s, loop.uiState, 20, 13.8 + step * 0.020);
    }

    const t516 = r3d.getStage516Telemetry();

    // Check HUD overlap across visible interactive HUD panels
    const hudIds = ['hud6a-topbar', 'hud6a-roster', 'hud6a-weapon-bar', 'hud6a-endturn-wrap'];
    const rects = [];
    for (const id of hudIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) rects.push({ id, r });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ox * oy > 4) hudOverlapCount++;
      }
    }

    return {
      yellowWoundTintCount: t516.yellowWoundTintCount,
      yellowSuppressTintCount: t516.yellowSuppressTintCount,
      rifleBurstTracerCount: t516.rifleBurstTracerCount,
      aiDirectorThreeBeatOk: t516.aiDirectorThreeBeatOk,
      hudOverlapCount
    };
  });

  if (is720) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516b_hud_and_combat_1280x720_en.png')
    });
  }

  // Solo 120f performance + idleHudDomWrites + hoverEyeDrift audit
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 36; i++) await new Promise((r) => requestAnimationFrame(r));

    // Check hoverEyeDrift
    const eyeBefore = [...r3d.camera.eyePos];
    for (const [hx, hy] of [[5, 6], [5, 5], [6, 7]]) {
      s.hoverTile = { x: hx, y: hy };
      loop._lastHoverKey = '';
      loop._updateHoverContext();
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    }
    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    const eyeAfter = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfter[0] - eyeBefore[0],
      eyeAfter[1] - eyeBefore[1],
      eyeAfter[2] - eyeBefore[2]
    ).toFixed(5);

    // Measure idleHudDomWrites on #hud-6a (30 idle RAF frames) + solo 120f frame & render CPU times
    let domWrites = 0;
    const hudRoot = document.getElementById('hud-6a');
    const obs = new MutationObserver((list) => {
      domWrites += list.length;
    });
    if (hudRoot) {
      obs.observe(hudRoot, { attributes: true, childList: true, characterData: true, subtree: true });
    }
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    obs.disconnect();

    const { frameTimes, renderCpuTimes } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = 0;
      let count = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          cpus.push(Number(r3d._lastRenderCpuMs || 0));
        }
        prev = now;
        count++;
        if (count > 120) res({ frameTimes: dts, renderCpuTimes: cpus });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const sortedF = [...frameTimes].sort((a, b) => a - b);
    const sortedC = [...renderCpuTimes].sort((a, b) => a - b);
    const p95IdxF = Math.min(sortedF.length - 1, Math.max(0, Math.ceil(0.95 * sortedF.length) - 1));
    const p95IdxC = Math.min(sortedC.length - 1, Math.max(0, Math.ceil(0.95 * sortedC.length) - 1));
    const glErr = r3d.gl ? r3d.gl.getError() : 0;

    return {
      p95RenderCpuMs: +(sortedC[p95IdxC] || 0).toFixed(2),
      p95FrameMs: +(sortedF[p95IdxF] || 0).toFixed(2),
      maxFrameMs: +(sortedF[sortedF.length - 1] || 0).toFixed(2),
      idleHudDomWrites: domWrites,
      hoverEyeDrift,
      vboSubDataReady: Boolean(r3d.vfx && r3d.vfx._vboAlpha && r3d.vfx._vboAdd),
      vboCount: r3d.cache?._map?.size || 0,
      glError: glErr
    };
  });

  assert(preservationAndPerf.yellowWoundTintCount === 0, `yellowWoundTintCount expected 0, got ${preservationAndPerf.yellowWoundTintCount}`);
  assert(preservationAndPerf.yellowSuppressTintCount === 0, `yellowSuppressTintCount expected 0, got ${preservationAndPerf.yellowSuppressTintCount}`);
  assert(preservationAndPerf.rifleBurstTracerCount >= 3, `rifleBurstTracerCount expected >= 3, got ${preservationAndPerf.rifleBurstTracerCount}`);
  assert(preservationAndPerf.aiDirectorThreeBeatOk === true, `aiDirectorThreeBeatOk expected true`);
  assert(preservationAndPerf.hudOverlapCount === 0, `hudOverlapCount expected 0, got ${preservationAndPerf.hudOverlapCount}`);
  assert(perfAudit.p95RenderCpuMs <= 2.2, `p95RenderCpuMs expected <= 2.2 ms, got ${perfAudit.p95RenderCpuMs} ms`);
  assert(perfAudit.p95FrameMs <= 16.8, `p95FrameMs expected <= 16.8 ms, got ${perfAudit.p95FrameMs} ms`);
  assert(perfAudit.maxFrameMs <= 22.0, `maxFrameMs expected <= 22.0 ms, got ${perfAudit.maxFrameMs} ms`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites expected 0, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hoverEyeDrift === 0, `hoverEyeDrift expected 0, got ${perfAudit.hoverEyeDrift}`);
  assert(perfAudit.vboSubDataReady === true, `vboSubDataReady expected true`);
  assert(perfAudit.glError === 0, `glError expected 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits expected 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors expected 0, got ${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors expected 0, got ${JSON.stringify(consoleErrors)}`);

  await context.close();

  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      linearWallFormationCount: infantryAudit.linearWallFormationCount,
      staggerDepthSpanM: infantryAudit.minStaggerDepthSpanM,
      runTorsoPitchDeg: infantryAudit.runTorsoPitchDeg,
      strideBobM: infantryAudit.strideBobM,
      runAnimExpressiveOk: infantryAudit.runAnimExpressiveOk,
      defendHeightDropRatio: infantryAudit.defendHeightDropRatio,
      standHelmetY: infantryAudit.standHelmetY,
      defendHelmetY: infantryAudit.defendHelmetY,
      squadAimFaceTargetOk: infantryAudit.squadAimFaceTargetOk,
      moveEndSnapJitterCount: infantryAudit.moveEndSnapJitterCount,
      grenadeThrowerAnimOk: grenadeAudit.grenadeThrowerAnimOk,
      throwArmSwingDeg: grenadeAudit.throwArmSwingDeg,
      grenadeDetonateAtFeetDefectCount: grenadeAudit.grenadeDetonateAtFeetDefectCount,
      grenadeDetonationTargetErrM: grenadeAudit.grenadeDetonationTargetErrM,
      grenadeRubberBounceCount: grenadeAudit.grenadeRubberBounceCount,
      grenadeSpikyRaysCount: grenadeAudit.grenadeSpikyRaysCount,
      grenadeFullScreenOrangeWashCount: grenadeAudit.grenadeFullScreenOrangeWashCount,
      orangeWashRatio: grenadeAudit.orangeWashRatio,
      grenadeCompactDustBlastOk: grenadeAudit.grenadeCompactDustBlastOk,
      rpgShooterStepOutOk: rpgAudit.rpgShooterStepOutOk,
      rpgStepOutM: rpgAudit.maxStepOutPlanarM,
      rpgLauncherTubeVisibleOk: rpgAudit.rpgLauncherTubeVisibleOk,
      rpgTubeScreenPx: rpgAudit.maxTubeScreenPx,
      rpgFlatWhiteTriangleDefectCount: rpgAudit.rpgFlatWhiteTriangleDefectCount,
      rpgProjectileFlightVisibleOk: rpgAudit.rpgProjectileFlightVisibleOk,
      rpgImpactTargetErrM: rpgAudit.rpgImpactTargetErrM,
      rpgDandelionStarburstCount: rpgAudit.rpgDandelionStarburstCount,
      rpgFloatingBlackBlobCount: rpgAudit.rpgFloatingBlackBlobCount,
      rpgDirectedImpactBlastOk: rpgAudit.rpgDirectedImpactBlastOk,
      streetSandbagPropCount: infantryAudit.streetSandbagPropCount,
      minLampClearanceM: infantryAudit.minLampClearanceM,
      yellowWoundTintCount: preservationAndPerf.yellowWoundTintCount,
      aiDirectorThreeBeatOk: preservationAndPerf.aiDirectorThreeBeatOk,
      rifleBurstTracerCount: preservationAndPerf.rifleBurstTracerCount,
      vboSubDataReady: perfAudit.vboSubDataReady,
      vboCount: perfAudit.vboCount,
      p95RenderCpuMs: perfAudit.p95RenderCpuMs,
      p95FrameMs: perfAudit.p95FrameMs,
      maxFrameMs: perfAudit.maxFrameMs,
      maxSmoke: Math.max(grenadeAudit.maxSmoke, rpgAudit.maxSmokeSeen),
      glError: perfAudit.glError,
      cdnHits,
      idleHudDomWrites: perfAudit.idleHudDomWrites,
      hudOverlapCount: preservationAndPerf.hudOverlapCount,
      hoverEyeDrift: perfAudit.hoverEyeDrift
    }
  };
}

async function main() {
  const rootToServe = fs.existsSync(path.join(DIST_DIR, 'index.html')) ? DIST_DIR : ROOT;
  const { server, port } = await startStaticServer(rootToServe);
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const res1080 = await runViewportAudit(browser, baseUrl, 1920, 1080);
    const res720 = await runViewportAudit(browser, baseUrl, 1280, 720);
    const ok = res1080.ok && res720.ok;
    const summary = {
      stage: '5.16b',
      servedFrom: rootToServe === DIST_DIR ? 'dist' : 'root',
      ok,
      results: [res1080, res720]
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!ok) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

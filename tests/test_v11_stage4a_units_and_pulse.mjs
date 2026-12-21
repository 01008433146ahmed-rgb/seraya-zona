import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = process.env.STAGE4A_SHOT_DIR || '';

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
  '.wasm': 'application/wasm'
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      let filePath = path.join(rootDir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function normAngleDiffRad(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

async function runStage4AViewportAudit(browser, url, width, height) {
  const vpTag = `${width}x${height}`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(e.message || String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning' && m.text().includes('WebGL frame exception')) consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  // Launch Bakhmut Polygon (/demo/)
  await page.evaluate(() => {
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
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1; // North along Street 1
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
  });
  await page.waitForTimeout(450);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // RIG AUDIT: NODE 1 (4-SOLDIER WEDGE), NODE 2 (TANK), NODE 3A/3B (CREWS)
  // ═══════════════════════════════════════════════════════════════════════
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { mat4Identity, TILE_WORLD_SIZE } = await import('/src/view/engine3d/math3d.js');

    const assRig = getUnitRig3D('ass', 'blue');
    const tnkRig = getUnitRig3D('tnk', 'red');
    const morRig = getUnitRig3D('mor', 'red');
    const fpvRig = getUnitRig3D('fpv_fiber', 'red');

    // 1. Audit 4-soldier staggered wedge strictly inside green tile half-span (TILE_WORLD_SIZE * 0.48 = 0.96)
    const root = mat4Identity();
    const assMats = assRig.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true });
    const soldierRoots = assRig.nodes.filter((n) => n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge');
    const tileHalfBound = TILE_WORLD_SIZE * 0.48; // 0.96m green tile boundary
    let squadOutOfTileCount = 0;
    const soldierBounds = [];
    for (let si = 0; si < soldierRoots.length; si++) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const n of assRig.nodes) {
        if (n.soldierIdx !== si) continue;
        const m = assMats.get(n.name);
        const v = n.vertices;
        if (!m || !v) continue;
        for (let i = 0; i < v.length; i += 11) {
          const vx = v[i], vy = v[i + 1], vz = v[i + 2];
          const wx = m[0] * vx + m[4] * vy + m[8] * vz + m[12];
          const wy = m[1] * vx + m[5] * vy + m[9] * vz + m[13];
          const wz = m[2] * vx + m[6] * vy + m[10] * vz + m[14];
          if (wx < minX) minX = wx;
          if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (wz < minZ) minZ = wz;
          if (wz > maxZ) maxZ = wz;
        }
      }
      // Check across 45-degree worst-case diagonal rotation too!
      const maxCornerR = Math.max(
        Math.hypot(minX, minZ), Math.hypot(minX, maxZ),
        Math.hypot(maxX, minZ), Math.hypot(maxX, maxZ)
      );
      const outOfTile = (
        Math.abs(minX) > tileHalfBound ||
        Math.abs(maxX) > tileHalfBound ||
        Math.abs(minZ) > tileHalfBound ||
        Math.abs(maxZ) > tileHalfBound ||
        maxCornerR > tileHalfBound
      );
      if (outOfTile) squadOutOfTileCount++;
      soldierBounds.push({
        idx: si,
        name: soldierRoots[si].name,
        basePose: soldierRoots[si].basePose,
        minX: +minX.toFixed(3), maxX: +maxX.toFixed(3),
        minY: +minY.toFixed(3), maxY: +maxY.toFixed(3),
        minZ: +minZ.toFixed(3), maxZ: +maxZ.toFixed(3),
        maxCornerR: +maxCornerR.toFixed(3),
        outOfTile
      });
    }

    // 2. Audit low-poly enemy tank triangle budget & details
    let tankVerts = 0;
    const tankNodeTris = {};
    let tankMinY = Infinity;
    const tnkMats = tnkRig.computeNodeMatrices(root, { timeSec: 0, seed: 2 });
    for (const n of tnkRig.nodes) {
      const vc = (n.vertices?.length || 0) / 11;
      tankVerts += vc;
      tankNodeTris[n.name] = Math.round(vc / 3);
      const m = tnkMats.get(n.name);
      if (m && n.vertices) {
        for (let i = 0; i < n.vertices.length; i += 11) {
          const wy = m[1] * n.vertices[i] + m[5] * n.vertices[i + 1] + m[9] * n.vertices[i + 2] + m[13];
          if (wy < tankMinY) tankMinY = wy;
        }
      }
    }
    const tankTriangles = Math.round(tankVerts / 3);

    // 3. Audit Mortar & Fiber-Optic FPV crews
    const mortarTubeNode = morRig.nodes.find((n) => n.name === 'mortar_tube');
    const mortarTubeAngleDeg = mortarTubeNode ? +(mortarTubeNode.baseRot[2] * 180 / Math.PI).toFixed(1) : 0;
    const mortarMeshReady = Boolean(
      morRig.meta?.mortarMeshReady &&
      morRig.nodes.some((n) => n.name === 'front_revetment') &&
      morRig.nodes.some((n) => n.name === 'mortar_baseplate') &&
      morRig.nodes.some((n) => n.name === 'mortar_bipod') &&
      morRig.nodes.some((n) => n.name === 'mortar_shells') &&
      mortarTubeNode
    );

    const fpvCrewReady = Boolean(
      fpvRig.meta?.fpvCrewReady &&
      fpvRig.nodes.some((n) => n.name === 'front_cover') &&
      fpvRig.nodes.some((n) => n.name === 'fiber_spool') &&
      fpvRig.nodes.some((n) => n.name === 'drone_body') &&
      fpvRig.nodes.some((n) => n.name === 'drone_rotors')
    );

    return {
      squadSoldierCount: soldierRoots.length,
      squadFormation: assRig.meta?.squadFormation || [],
      soldierBounds,
      squadOutOfTileCount,
      tankTriangles,
      tankNodeTris,
      tankMinY: +tankMinY.toFixed(4),
      tankHasEra: Boolean(tnkRig.meta?.tankHasEra && tankNodeTris.era_front > 0 && tankNodeTris.turret_era > 0),
      tankHasCopeCage: Boolean(tnkRig.meta?.tankHasCopeCage && tankNodeTris.turret_era >= 40),
      tankHasSkirts: Boolean(tnkRig.meta?.tankHasSkirts && tankNodeTris.skirts_flank > 0),
      tankHasBoreEvacuator: Boolean(tnkRig.meta?.tankHasBoreEvacuator && tankNodeTris.barrel >= 40),
      mortarMeshReady,
      mortarTubeAngleDeg,
      fpvCrewReady
    };
  });

  // Assert Node 1 rig invariants (synced with Stage 5.4: kneeling vanguard + 2 half-crouch flankers + RPG-7 carrier)
  assert(rigAudit.squadSoldierCount === 4, `Expected 4 soldiers in assault squad, got ${rigAudit.squadSoldierCount}`);
  assert(rigAudit.squadOutOfTileCount === 0, `Expected 0 soldiers out of tile bounds, got ${JSON.stringify(rigAudit.soldierBounds)}`);
  const frontPair = rigAudit.squadFormation.slice(0, 2);
  const rearPair = rigAudit.squadFormation.slice(2, 4);
  const distinctStances = new Set(rigAudit.squadFormation.map((s) => s.pose));
  assert(distinctStances.size >= 3, `Expected >=3 distinct combat stances in wedge, got ${Array.from(distinctStances).join(',')}`);
  assert(frontPair.some((s) => s.pose === 'kneel'), `Front vanguard must be kneeling: ${JSON.stringify(frontPair)}`);
  assert(frontPair.some((s) => s.weapon === 'rifle') && frontPair.some((s) => s.weapon === 'lmg'), `Front pair must be AK + LMG: ${JSON.stringify(frontPair)}`);
  assert(rearPair.some((s) => s.weapon === 'rpg') && rearPair.some((s) => s.weapon === 'rifle' && s.assaultBackpack), `Rear pair must be RPG-7 + AK with backpack: ${JSON.stringify(rearPair)}`);
  // Verify kneeling point vanguard is noticeably lower than braced rear RPG-7 carrier
  assert(rigAudit.soldierBounds[0].maxY < rigAudit.soldierBounds[3].maxY - 0.04, `Kneeling vanguard (${rigAudit.soldierBounds[0].maxY}) must be lower than RPG-7 carrier (${rigAudit.soldierBounds[3].maxY})`);

  // Assert Node 2 tank invariants
  assert(rigAudit.tankTriangles >= 220 && rigAudit.tankTriangles <= 380, `tankTriangles must be in 220..380, got ${rigAudit.tankTriangles}`);
  assert(rigAudit.tankHasEra, `tankHasEra must be true`);
  assert(rigAudit.tankHasCopeCage, `tankHasCopeCage must be true`);
  assert(rigAudit.tankHasSkirts, `tankHasSkirts must be true`);
  assert(rigAudit.tankHasBoreEvacuator, `tankHasBoreEvacuator must be true`);
  assert(Math.abs(rigAudit.tankMinY) <= 0.015, `Tank must sit flush on asphalt (minY ~ 0), got ${rigAudit.tankMinY}`);

  // Assert Node 3A/3B rig invariants
  assert(rigAudit.mortarMeshReady, `mortarMeshReady must be true`);
  assert(rigAudit.mortarTubeAngleDeg >= 62 && rigAudit.mortarTubeAngleDeg <= 68, `mortarTubeAngleDeg must be ~65 deg, got ${rigAudit.mortarTubeAngleDeg}`);
  assert(rigAudit.fpvCrewReady, `fpvCrewReady must be true`);

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 1 (1920x1080): OUR 4-SOLDIER WEDGE CLOSEUP IN SQUADCAM + MOUSE SWEEP
  // ═══════════════════════════════════════════════════════════════════════
  const initBodyYaw = await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    return window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0;
  });

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4a_infantry_wedge_closeup_1920x1080.png'), type: 'png' });
  }

  let bodyHoverYawDriftRad = 0;
  const sweepPts = [
    [width * 0.18, height * 0.40],
    [width * 0.82, height * 0.40],
    [width * 0.30, height * 0.62],
    [width * 0.72, height * 0.62]
  ];
  for (const [mx, my] of sweepPts) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(90);
    const curYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0);
    bodyHoverYawDriftRad = Math.max(bodyHoverYawDriftRad, normAngleDiffRad(curYaw, initBodyYaw));
  }
  bodyHoverYawDriftRad = +bodyHoverYawDriftRad.toFixed(6);
  assert(bodyHoverYawDriftRad <= 0.001, `bodyHoverYawDriftRad must be 0, got ${bodyHoverYawDriftRad}`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3C: SMOOTH AMBUSH HEX PULSATION (PERIOD ~3.0s, 0 VBO REBUILDS!)
  // ═══════════════════════════════════════════════════════════════════════
  // Position squad 1 at (2, 7) facing ambush building (1, 6) cleanly
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 7;
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
    }
    loop.selectUnitById(1, { forceCenter: true });
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    loop._recomputeHighlights();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  // Measure ambush hex alpha across ~1.6s (2+ samples at ~0.75s intervals -> covers half-period ~1.5s regardless of start phase!)
  const pulseStart = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getAmbushHexTelemetry());
  await page.waitForTimeout(750);
  const pulseMid = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getAmbushHexTelemetry());
  await page.waitForTimeout(750);
  const pulseEnd = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getAmbushHexTelemetry());

  const pulseVals = [pulseStart.ambushHexPulseAlpha, pulseMid.ambushHexPulseAlpha, pulseEnd.ambushHexPulseAlpha];
  const ambushHexPulseMin = +Math.min(...pulseVals).toFixed(4);
  const ambushHexPulseMax = +Math.max(...pulseVals).toFixed(4);
  const ambushHexPulseDelta = +(ambushHexPulseMax - ambushHexPulseMin).toFixed(4);
  const ambushHexRebuildCountDelta = (pulseEnd.ambushHexRebuildCount || 0) - (pulseStart.ambushHexRebuildCount || 0);

  assert(ambushHexPulseMin < ambushHexPulseMax && ambushHexPulseDelta >= 0.25, `Ambush hex pulse delta must be >= 0.25, got min=${ambushHexPulseMin}, max=${ambushHexPulseMax}, delta=${ambushHexPulseDelta}`);
  assert(ambushHexRebuildCountDelta === 0, `ov:ambushHex VBO must NOT rebuild during pulsation: delta=${ambushHexRebuildCountDelta}`);

  // Wait briefly until pulse approaches peak (>= 1.08) for crisp peak screenshot
  if (SHOT_DIR && width === 1920) {
    for (let k = 0; k < 35; k++) {
      const a = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getAmbushHexTelemetry().ambushHexPulseAlpha);
      if (a >= 1.08) break;
      await page.waitForTimeout(90);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4a_ambush_hex_pulse_peak_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 2 (1920x1080): ENEMY TANK CLOSEUP + TURRET ATTACK ROTATION CHECK
  // ═══════════════════════════════════════════════════════════════════════
  const tankRuntime = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const tnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (!tnk) return { found: false };
    // Frame tank in tactical 3/4 closeup camera (immediately end SquadCam exit tween + snap Camera3D!)
    r3d.exitSquadCam?.();
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    const wx = (tnk.x + 0.5) * 2.0;
    const wz = (tnk.y + 0.5) * 2.0;
    // Face tank angled down Street 1 with slight turret traverse so glacis ERA, skirts, tracks, barrel+evacuator & cope cage all read crisply!
    r3d._unitFacingYaw.set(tnk.uid, -Math.PI * 0.42);
    r3d._unitAimYaw.set(tnk.uid, -Math.PI * 0.25);
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = wx;
    r3d.camera.targetY = r3d.camera.goalY = 0.42;
    r3d.camera.targetZ = r3d.camera.goalZ = wz;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.28;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.38;
    r3d.camera.distance = r3d.camera.goalDistance = 3.5;
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const sc = r3d.getSquadCamTelemetry();
    return {
      found: true,
      tnkUid: tnk.uid,
      turretYawAfterAim: +(r3d._unitLastTurretYaw.get(tnk.uid) ?? 0).toFixed(4),
      floatingObjectsCount: sc.floatingObjectsCount,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });
  assert(tankRuntime.found, `Enemy tank must exist on Bakhmut Polygon`);
  assert(tankRuntime.floatingObjectsCount === 0, `floatingObjectsCount near tank must be 0, got ${tankRuntime.floatingObjectsCount}`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4a_enemy_tank_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 3 (1920x1080): MORTAR CREW FIRE BURST + FIBER-OPTIC FPV CREW RIBBON
  // ═══════════════════════════════════════════════════════════════════════
  const crewsRuntime = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const mor = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'mor');
    const fpv = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');
    if (!mor || !fpv) return { found: false };

    // Frame Mortar crew closely right as it fires (sandbags, 65° tube, ammo crate, 2 crewmen, muzzle flash + wind-drifted smoke!)
    const mwx = (mor.x + 0.5) * 2.0;
    const mwz = (mor.y + 0.5) * 2.0;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = mwx;
    r3d.camera.targetY = r3d.camera.goalY = 0.44;
    r3d.camera.targetZ = r3d.camera.goalZ = mwz;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.52;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.36;
    r3d.camera.distance = r3d.camera.goalDistance = 3.4;
    const burstsBefore = r3d.getStage4ATelemetry().mortarMuzzleBurstsCount;
    r3d.spawnMortarFireFx3D(s, mor.x, mor.y, mor.x, mor.y + 4);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterMortarTel = r3d.getStage4ATelemetry();
    const denseStats = r3d.vfx?.getDenseCombatStats?.() || {};
    return {
      found: true,
      mortarBurstFired: afterMortarTel.mortarMuzzleBurstsCount > burstsBefore,
      mortarMuzzleBurstsCount: afterMortarTel.mortarMuzzleBurstsCount,
      smokeCount: denseStats.smokeCount || 0,
      maxSmoke: denseStats.maxSmoke || 96,
      vboSubDataReady: Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd)
    };
  });
  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4a_mortar_closeup_1920x1080.png'), type: 'png' });
  }

  const fpvRuntime = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const fpv = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');
    if (!fpv) return { found: false };
    // Frame Fiber-Optic FPV crew from unobstructed south-east angle (low cover, 2 operators, spool, hovering drone & taut translucent fiber ribbon!)
    const fwx = (fpv.x + 0.5) * 2.0;
    const fwz = (fpv.y + 0.5) * 2.0;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = fwx;
    r3d.camera.targetY = r3d.camera.goalY = 0.48;
    r3d.camera.targetZ = r3d.camera.goalZ = fwz;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.85;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.44;
    r3d.camera.distance = r3d.camera.goalDistance = 3.3;
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const fpvTel = r3d.getStage4ATelemetry();
    const sc = r3d.getSquadCamTelemetry();
    const hexTel = r3d.getAmbushHexTelemetry();
    return {
      found: true,
      fpvFiberRibbonActive: fpvTel.fpvFiberRibbonActive,
      fpvFiberRibbonCount: fpvTel.fpvFiberRibbonCount,
      unitYellowTintCount: hexTel.unitYellowTintCount,
      floatingObjectsCount: sc.floatingObjectsCount,
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4a_mortar_and_fpv_1920x1080.png'), type: 'png' });
  }

  Object.assign(crewsRuntime, fpvRuntime, { found: Boolean(crewsRuntime.found && fpvRuntime.found) });

  assert(crewsRuntime.found, `Mortar & fpv_fiber crews must exist on Bakhmut Polygon`);
  assert(crewsRuntime.mortarBurstFired, `Mortar fire must emit wind-drifted muzzle flash + smoke burst`);
  assert(crewsRuntime.smokeCount <= 96 && crewsRuntime.maxSmoke <= 96, `Smoke pool must stay <= 96: ${crewsRuntime.smokeCount}/${crewsRuntime.maxSmoke}`);
  assert(crewsRuntime.vboSubDataReady, `vboSubDataReady must be true`);
  assert(crewsRuntime.fpvFiberRibbonActive, `fpvFiberRibbonActive must be true (pushPooledRibbon active)`);
  assert(crewsRuntime.unitYellowTintCount === 0, `unitYellowTintCount must be 0, got ${crewsRuntime.unitYellowTintCount}`);
  assert(crewsRuntime.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${crewsRuntime.floatingObjectsCount}`);
  assert(crewsRuntime.idleArrows === 0, `idleArrows must be 0, got ${crewsRuntime.idleArrows}`);
  assert(crewsRuntime.glError === 0, `glError must be 0, got ${crewsRuntime.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      squadSoldierCount: rigAudit.squadSoldierCount,
      squadOutOfTileCount: rigAudit.squadOutOfTileCount,
      bodyHoverYawDriftRad,
      tankTriangles: rigAudit.tankTriangles,
      tankHasEra: rigAudit.tankHasEra,
      tankHasCopeCage: rigAudit.tankHasCopeCage,
      mortarMeshReady: rigAudit.mortarMeshReady,
      mortarTubeAngleDeg: rigAudit.mortarTubeAngleDeg,
      mortarBurstFired: crewsRuntime.mortarBurstFired,
      fpvCrewReady: rigAudit.fpvCrewReady,
      fpvFiberRibbonActive: crewsRuntime.fpvFiberRibbonActive,
      ambushHexPulseMin,
      ambushHexPulseMax,
      ambushHexPulseDelta,
      ambushHexRebuildCountDelta,
      smokeCount: crewsRuntime.smokeCount,
      maxSmoke: crewsRuntime.maxSmoke,
      vboSubDataReady: crewsRuntime.vboSubDataReady,
      unitYellowTintCount: crewsRuntime.unitYellowTintCount,
      floatingObjectsCount: crewsRuntime.floatingObjectsCount,
      idleArrows: crewsRuntime.idleArrows,
      glError: crewsRuntime.glError,
      cdnHits,
      errors: pageErrors.length + consoleErrors.length
    }
  };
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.error('ERROR: dist/index.html missing — run node scripts/build_vkplay.mjs first.');
    process.exit(1);
  }
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runStage4AViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage4AViewportAudit(browser, url, 1280, 720);
    const report = { ok: r1080.ok && r720.ok, results: [r1080, r720] };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

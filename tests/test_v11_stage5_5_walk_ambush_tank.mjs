// Synced with locked v1.1-polish (5.16h + Steps 1-9)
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
const SHOT_DIR = process.env.STAGE55_SHOT_DIR || path.join(ROOT, 'tmp', 'stage55_shots');
const SAVE_SHOTS = process.env.STAGE55_SKIP_SHOTS !== '1';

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

async function runStage55ViewportAudit(browser, url, width, height) {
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
    loop.ui.setLang?.('ru');
    loop.state.lang = 'ru';
    const r3d = loop.renderer.renderer3d;
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(loop.state, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(420);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // 1. RIG AUDIT: 3-SUBMESH INFANTRY WALK CYCLE + BALANCED MBT + CAGE LUMA
  // ═══════════════════════════════════════════════════════════════════════
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const { mat4Identity, TILE_WORLD_SIZE } = await import('/src/view/engine3d/math3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const root = mat4Identity();

    const assBlue = getUnitRig3D('ass', 'blue');
    const infRed = getUnitRig3D('inf', 'red');
    const tnkRed = getUnitRig3D('tnk', 'red');

    // Verify 3 rigid static cached sub-meshes per soldier (torso, legL, legR)
    const soldierRoots = assBlue.nodes.filter((n) => n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge');
    const submeshCountsPerSoldier = [];
    const trisPerSoldier = [];
    const distinctPoses = new Set();
    let brightBootVertsCount = 0;
    let squadMinBootY = Infinity;
    let squadOutOfTileCount = 0;
    const tileHalfBound = TILE_WORLD_SIZE * 0.48;

    const idleMats = assBlue.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true, isMoving: false, moveBlend: 0 });
    const idleLegSwingRad = Math.max(...assBlue._soldierScratch.slice(0, soldierRoots.length).map((s) => s.walkLegSwingRad || 0));

    for (let si = 0; si < soldierRoots.length; si++) {
      distinctPoses.add(soldierRoots[si].basePose);
      const parts = new Set();
      let verts = 0;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const n of assBlue.nodes) {
        if (n.soldierIdx !== si) continue;
        if (n.vertices && n.vertices.length > 0) {
          parts.add(n.submeshPart || n.animRole);
          verts += n.vertices.length / 11;
          const m = idleMats.get(n.name);
          const v = n.vertices;
          for (let i = 0; i < v.length; i += 11) {
            const wx = m[0] * v[i] + m[4] * v[i + 1] + m[8] * v[i + 2] + m[12];
            const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
            const wz = m[2] * v[i] + m[6] * v[i + 1] + m[10] * v[i + 2] + m[14];
            if (wx < minX) minX = wx;
            if (wx > maxX) maxX = wx;
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
            if (wz < minZ) minZ = wz;
            if (wz > maxZ) maxZ = wz;
            if (wy < 0.045) {
              const luma = v[i + 6] * 0.299 + v[i + 7] * 0.587 + v[i + 8] * 0.114;
              if (luma > 0.14) brightBootVertsCount++;
            }
          }
        }
      }
      submeshCountsPerSoldier.push(parts.size);
      trisPerSoldier.push(Math.round(verts / 3));
      if (minY < squadMinBootY) squadMinBootY = minY;
      const maxR = Math.max(Math.hypot(minX, minZ), Math.hypot(minX, maxZ), Math.hypot(maxX, minZ), Math.hypot(maxX, maxZ));
      if (Math.abs(minX) > tileHalfBound || Math.abs(maxX) > tileHalfBound || Math.abs(minZ) > tileHalfBound || Math.abs(maxZ) > tileHalfBound || maxR > tileHalfBound) {
        squadOutOfTileCount++;
      }
    }

    // Walk cycle audit across full stride cycle: antiphase legL/legR swing >= 0.35 rad, desynced per-soldier phases, no floor sink!
    let walkCycleLegSwingRad = 0;
    let walkAntiphaseCount = 0;
    let walkMinBootY = Infinity;
    const phaseSnapshot = [];
    for (let step = 0; step <= 20; step++) {
      const tSec = step * 0.05;
      const mWalk = assBlue.computeNodeMatrices(root, { timeSec: tSec, seed: 1, isMoving: true, moveBlend: 1.0 });
      for (let si = 0; si < soldierRoots.length; si++) {
        const sRootName = soldierRoots[si].name;
        const mL = mWalk.get(`${sRootName}_leg_l`);
        const mR = mWalk.get(`${sRootName}_leg_r`);
        if (mL && mR) {
          // Local X-axis pitch angle in matrix (rz = atan2(m[1], m[0]))
          const rzL = Math.atan2(mL[1], mL[0]);
          const rzR = Math.atan2(mR[1], mR[0]);
          const swingAmp = Math.abs(rzL - rzR) * 0.5;
          if (swingAmp > walkCycleLegSwingRad) walkCycleLegSwingRad = swingAmp;
          if (rzL * rzR < -0.02) walkAntiphaseCount++;
          if (step === 4) phaseSnapshot.push(+rzL.toFixed(3));
        }
      }
      for (const n of assBlue.nodes) {
        if (n.soldierIdx < 0 || !n.vertices || !n.vertices.length) continue;
        const m = mWalk.get(n.name);
        const v = n.vertices;
        for (let i = 0; i < v.length; i += 11) {
          const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
          if (wy < walkMinBootY) walkMinBootY = wy;
        }
      }
    }
    const distinctSoldierWalkPhases = new Set(phaseSnapshot).size;

    // Proportions audit on standing enemy soldier_1 (Stage 5.4 regression)
    const infMats = infRed.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true });
    const p0 = infRed.nodes.find((n) => n.name === 'soldier_1')?.pivot || [0, 0, 0];
    let sMaxY = -Infinity, headMinY = Infinity, headMaxY = -Infinity;
    let headMinZ = Infinity, headMaxZ = -Infinity, shMinZ = Infinity, shMaxZ = -Infinity;
    let enemyInf0Verts = 0;
    let enemyInf0Parts = 0;
    for (const n of infRed.nodes) {
      if (n.soldierIdx !== 0 || !n.vertices || !n.vertices.length) continue;
      enemyInf0Parts++;
      const m = infMats.get(n.name);
      const v = n.vertices;
      enemyInf0Verts += v.length / 11;
      for (let i = 0; i < v.length; i += 11) {
        const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
        const wz = m[2] * v[i] + m[6] * v[i + 1] + m[10] * v[i + 2] + m[14] - p0[2];
        if (wy > sMaxY) sMaxY = wy;
        if (n.animRole === 'soldier_torso' && wy > 0.468) {
          if (wy < headMinY) headMinY = wy;
          if (wy > headMaxY) headMaxY = wy;
          if (wz < headMinZ) headMinZ = wz;
          if (wz > headMaxZ) headMaxZ = wz;
        }
        if (n.animRole === 'soldier_torso' && wy >= 0.40 && wy <= 0.465) {
          if (wz < shMinZ) shMinZ = wz;
          if (wz > shMaxZ) shMaxZ = wz;
        }
      }
    }
    const headToHeightRatio = +((headMaxY - headMinY) / Math.max(0.01, sMaxY)).toFixed(4);
    const shoulderToHeadWidthRatio = +((shMaxZ - shMinZ) / Math.max(0.005, headMaxZ - headMinZ)).toFixed(3);

    // Tank balanced shading & dark matte cope cage audit (Node 3)
    const tnkMats = tnkRed.computeNodeMatrices(root, { timeSec: 0, seed: 2 });
    let tnkVerts = 0, tnkMinY = Infinity;
    let lowerLumaSum = 0, lowerCount = 0, upperLumaSum = 0, upperCount = 0;
    let cageLumaSum = 0, cageCount = 0;
    for (const n of tnkRed.nodes) {
      const m = tnkMats.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
      tnkVerts += v.length / 11;
      for (let i = 0; i < v.length; i += 11) {
        const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
        if (wy < tnkMinY) tnkMinY = wy;
        const luma = v[i + 6] * 0.299 + v[i + 7] * 0.587 + v[i + 8] * 0.114;
        if (wy <= 0.19) { lowerLumaSum += luma; lowerCount++; }
        if (n.name === 'turret' && wy >= 0.45) { upperLumaSum += luma; upperCount++; }
        if (n.name === 'turret_era' && wy >= 0.56) { cageLumaSum += luma; cageCount++; }
      }
    }
    const upperAvg = upperLumaSum / Math.max(1, upperCount);
    const lowerAvg = lowerLumaSum / Math.max(1, lowerCount);
    const cageAvg = cageLumaSum / Math.max(1, cageCount);
    const tankLowerDarknessRatio = +(lowerAvg / Math.max(0.001, upperAvg)).toFixed(4);
    const tankCageToTurretLumaRatio = +(cageAvg / Math.max(0.001, upperAvg)).toFixed(4);

    return {
      submeshCountsPerSoldier,
      enemyInf0Parts,
      trisPerSoldier,
      infantryTrisPerSoldier: Math.round(trisPerSoldier.reduce((a, b) => a + b, 0) / Math.max(1, trisPerSoldier.length)),
      enemyInfantryTris: Math.round(enemyInf0Verts / 3),
      distinctSquadStancesCount: distinctPoses.size,
      squadHasRpgCarrier: Boolean(assBlue.meta?.squadHasRpgCarrier),
      brightBootVertsCount,
      squadOutOfTileCount,
      squadMinBootY: +squadMinBootY.toFixed(4),
      walkMinBootY: +walkMinBootY.toFixed(4),
      headToHeightRatio,
      shoulderToHeadWidthRatio,
      walkCycleLegSwingRad: +walkCycleLegSwingRad.toFixed(4),
      idleLegSwingRad: +idleLegSwingRad.toFixed(4),
      walkAntiphaseCount,
      distinctSoldierWalkPhases,
      tankTriangles: Math.round(tnkVerts / 3),
      tankMinY: +tnkMinY.toFixed(4),
      tankLowerDarknessRatio,
      tankCageToTurretLumaRatio,
      cageVertCount: cageCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2. CORRIDOR FACING, OPEN-FLANK SECTOR, HOVER ZERO-DRIFT & DEFEND HOLD
  // ═══════════════════════════════════════════════════════════════════════
  const initFacingAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    // Squad 1 starts at open boulevard (2, 10): both flanks open (2 tiles) -> flankers should be 20..30 deg!
    const openTel = r3d.getCorridorWalkTelemetry();
    const initBodyYaw = r3d._unitSquadBodyYaw?.get?.(1) ?? 0;
    return { openTel, initBodyYaw };
  });

  // Mouse hover sweep -> bodyHoverYawDriftRad === 0
  let bodyHoverYawDriftRad = 0;
  for (const [mx, my] of [[width * 0.20, height * 0.42], [width * 0.80, height * 0.42], [width * 0.32, height * 0.60]]) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(70);
    const curYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0);
    bodyHoverYawDriftRad = Math.max(bodyHoverYawDriftRad, normAngleDiffRad(curYaw, initFacingAudit.initBodyYaw));
  }
  bodyHoverYawDriftRad = +bodyHoverYawDriftRad.toFixed(6);

  // Defend (G) holds facing on Q/E check
  await page.keyboard.press('KeyG');
  await page.evaluate(() => window.__gzLoop._cancelAutoCycleTimer());
  await page.waitForTimeout(180);
  const preDefendYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0);
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(260);
  const postDefendQeYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0);
  const defendModeHoldsFacingOnQE = normAngleDiffRad(postDefendQeYaw, preDefendYaw) <= 0.02;
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(200);

  // Clear entrench and test narrow street corridor (2, 8) [walls at (1,8) & (3,8)] + mid-stride sprint shot!
  const corridorAndWalkAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.entrenched = false;
      u1.ap = 5;
      u1.acted = false;
      u1.x = 2;
      u1.y = 8; // Narrow street corridor: (1,8)=building, (3,8)=building!
      r3d._unitFacingYaw.set(1, Math.PI * 0.5);
      r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
      r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const narrowIdleTel = r3d.getCorridorWalkTelemetry();
    const diagNarrow = (r3d._squadSoldierDiag || []).filter((d) => d && d.active).map((d) => ({
      flankDeg: +(Math.abs(d.flankYawRad || 0) * (180 / Math.PI)).toFixed(2),
      walkSwing: +(d.walkLegSwingRad || 0).toFixed(4)
    }));

    // Trigger live corridor march from (2, 10) -> (2, 7) through narrow corridor (2, 8) and capture mid-stride!
    let midStrideTel = null;
    if (u1) {
      u1.x = 2;
      u1.y = 10;
      const path = [{ x: 2, y: 10 }, { x: 2, y: 9 }, { x: 2, y: 8 }, { x: 2, y: 7 }];
      u1.x = 2;
      u1.y = 7;
      r3d.startUnitMarch3D(u1, path, 'foot', s, { durationMs: 1800 });
      // Advance to mid-stride inside narrow corridor (2, 8)
      const march = r3d._unitMarches.get(1);
      if (march) {
        march.elapsed = 820;
      }
      for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
      midStrideTel = r3d.getCorridorWalkTelemetry();
    }

    return { narrowIdleTel, diagNarrow, midStrideTel };
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    // Frame mid-stride corridor closeup smoothly while squad is actively sprinting!
    await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const march = r3d._unitMarches.get(1);
      if (march) march.elapsed = 860;
      for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
    });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage55_corridor_walk_midstride_1920x1080.png'), type: 'png' });
  }

  // Also measure 120-frame perf DURING active corridor walk with visible ambush houses (at 1920x1080)!
  const walkPerfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const path = [{ x: 2, y: 10 }, { x: 2, y: 9 }, { x: 2, y: 8 }, { x: 2, y: 7 }];
    if (u1) {
      u1.x = 2;
      u1.y = 7;
      r3d.startUnitMarch3D(u1, path, 'foot', s, { durationMs: 2600 });
    }
    const frameMs = [];
    let prev = 0;
    let peakSwing = 0;
    let moveWallMax = 0;
    for (let f = 0; f < 66; f++) {
      const ts = await new Promise((r) => requestAnimationFrame(r));
      if (prev > 0 && f >= 6) frameMs.push(ts - prev);
      prev = ts;
      const ct = r3d.getCorridorWalkTelemetry();
      if (ct.activeWalkLegSwingRad > peakSwing) peakSwing = ct.activeWalkLegSwingRad;
      if (ct.moveWallFacingCount > moveWallMax) moveWallMax = ct.moveWallFacingCount;
    }
    const sorted = [...frameMs].sort((a, b) => a - b);
    const p95WalkMs = +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2);
    // End march cleanly so squad settles at (2, 7) facing ambush house (1, 6)
    r3d._unitMarches.delete(1);
    return { p95WalkMs, peakSwing: +peakSwing.toFixed(4), moveWallMax };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 2: MULTI-FACE AMBUSH WINDOWS, CSS PULSE, APPROACH HATCH & LIFECYCLE
  // ═══════════════════════════════════════════════════════════════════════
  const ambushAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 8; // 2 tiles from ambush house (1, 6) -> in range of MG, Grenade, RPG + direct view of South & East facades!
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      r3d._unitFacingYaw.set(1, Math.PI * 0.5);
      r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
      r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
      loop.uiState.assaultWeaponMode = 'mg';
      loop.uiState.squadCamActive = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));

    const hexTel0 = r3d.getAmbushHexTelemetry();
    const hatchTel = r3d.getTargetHatchTelemetry();
    const calloutTel = loop.ui.getAmbushCalloutsTelemetry?.() || {};
    const visiblePills = Array.from(document.querySelectorAll('#hud6a-ambush-callouts .hud6a-ambush-tag:not(.hidden) .hud6a-ambush-pill'));
    const pillStyles = visiblePills.map((el) => {
      const cs = getComputedStyle(el);
      return {
        text: el.textContent?.trim() || '',
        animationName: cs.animationName,
        animationDuration: cs.animationDuration
      };
    });
    const ambushCalloutHasPulseAnimation = pillStyles.length > 0 && pillStyles.every((p) => p.animationName && p.animationName !== 'none');

    // Ready weapon cards check (at (2,8), MG & RPG & Grenade can hit ambush house (1,6))
    const mgBtn = document.getElementById('hud6a-w-mg');
    const rpgBtn = document.getElementById('hud6a-w-rpg');
    const mgReady = Boolean(mgBtn?.classList.contains('is-target-ready'));
    const rpgReady = Boolean(rpgBtn?.classList.contains('is-target-ready'));
    const mgBadge = mgBtn?.querySelector('.hud6a-wtgt')?.textContent?.trim() || '';

    // Verify 0 VBO rebuilds during ambush pulse
    const rebuildStart = hexTel0.ambushHexRebuildCount || 0;
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));
    const hexTel1 = r3d.getAmbushHexTelemetry();
    const ambushHexRebuildCountDelta = (hexTel1.ambushHexRebuildCount || 0) - rebuildStart;

    // HUD overlap check including ambush callouts
    const ids = ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = [];
    let outOfBounds = 0;
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const rc = el.getBoundingClientRect();
      if (rc.width <= 1 || rc.height <= 1) continue;
      rects.push({ id, left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom });
      if (rc.left < -1 || rc.top < -1 || rc.right > window.innerWidth + 1 || rc.bottom > window.innerHeight + 1) {
        outOfBounds++;
      }
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) {
          hudOverlapCount++;
        }
      }
    }
    for (const pill of visiblePills) {
      const pr = pill.getBoundingClientRect();
      for (const hr of rects) {
        if (Math.min(pr.right, hr.right) - Math.max(pr.left, hr.left) > 2 &&
            Math.min(pr.bottom, hr.bottom) - Math.max(pr.top, hr.top) > 2) {
          hudOverlapCount++;
        }
      }
    }

    return {
      hexTel: hexTel1,
      hatchTel,
      calloutTel,
      pillStyles,
      ambushCalloutHasPulseAnimation,
      ambushHexRebuildCountDelta,
      mgReady,
      rpgReady,
      mgBadge,
      hudOverlapCount,
      outOfBounds
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage55_ambush_multiface_pulse_hatch_1920x1080.png'), type: 'png' });
  }

  // For 1280x720, switch to EN and capture compact EN shot showing AMBUSH + TGT: N + graphite END TURN!
  let enCompactAudit = null;
  if (width === 1280) {
    enCompactAudit = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      loop.ui.setLang?.('en');
      loop.state.lang = 'en';
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(loop.state, loop.uiState);
      for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
      const pills = Array.from(document.querySelectorAll('#hud6a-ambush-callouts .hud6a-ambush-tag:not(.hidden) .hud6a-ambush-lbl')).map((e) => e.textContent?.trim());
      const mgBadge = document.querySelector('#hud6a-w-mg .hud6a-wtgt')?.textContent?.trim() || '';
      const endLbl = document.querySelector('#hud6a-end-turn .hud6a-end-lbl')?.textContent?.trim() || '';
      return { pills, mgBadge, endLbl };
    });
    if (SAVE_SHOTS) {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SHOT_DIR, 'stage55_compact_1280x720_en.png'), type: 'png' });
    }
    await page.evaluate(() => {
      window.__gzLoop.ui.setLang?.('ru');
      window.__gzLoop.state.lang = 'ru';
      window.__gzLoop.ui.invalidateHud6aCache?.();
      window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState);
    });
  }

  // Lifecycle 4 -> 3 -> 4 check (neutralize ambush (1,6) -> windows, plaque, hatch & roof removed -> restart restores all 4!)
  const lifecycleAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);
    if (amb1) {
      amb1.hp = 0;
      amb1.alive = false;
    }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterNeutralizeHex = r3d.getAmbushHexTelemetry();
    const afterNeutralizeBldgs = afterNeutralizeHex.ambushXrayBuildingsCount;
    const afterNeutralizeRoof = afterNeutralizeHex.ambushRoofBuildingsCount;
    const afterNeutralizeCurtains = afterNeutralizeHex.ambushFoundationCurtainCount;
    const afterNeutralizeSoldiers = afterNeutralizeHex.ambushXraySoldiersCount;
    const afterNeutralizeHatch = r3d.getTargetHatchTelemetry().ambushInRangeGroundHatchCount;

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
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterRestartHex = r3d.getAmbushHexTelemetry();
    return {
      afterNeutralizeBldgs,
      afterNeutralizeRoof,
      afterNeutralizeCurtains,
      afterNeutralizeSoldiers,
      afterNeutralizeHatch,
      afterRestartBldgs: afterRestartHex.ambushXrayBuildingsCount,
      afterRestartRoof: afterRestartHex.ambushRoofBuildingsCount,
      afterRestartCurtains: afterRestartHex.ambushFoundationCurtainCount,
      afterRestartSoldiers: afterRestartHex.ambushXraySoldiersCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 4. SHOT 3 (1920x1080): BALANCED MBT CLOSEUP OVER VAR D GROUND HATCHING
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (u1 && tnk) {
      u1.x = tnk.x;
      u1.y = Math.min(s.height - 2, tnk.y + 3);
      u1.ap = 5;
      u1.acted = false;
      loop.selectUnitById(u1.uid, { noCamera: true });
      loop.uiState.assaultWeaponMode = 'rpg';
      loop.uiState.assaultWeapon = 'rpg';
      if (s.fog?.player?.[tnk.y]) s.fog.player[tnk.y][tnk.x] = 2;
      tnk.spotted = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);

      r3d.exitSquadCam?.();
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      const twx = (tnk.x + 0.5) * 2.0;
      const twz = (tnk.y + 0.5) * 2.0;
      r3d.camera.targetX = r3d.camera.goalX = twx;
      r3d.camera.targetY = r3d.camera.goalY = 0.36;
      r3d.camera.targetZ = r3d.camera.goalZ = twz;
      r3d.camera.yaw = r3d.camera.goalYaw = 0.66;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.40;
      r3d.camera.distance = r3d.camera.goalDistance = 5.1;
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  if (SAVE_SHOTS && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage55_tank_balanced_cage_silhouette_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. CANONICAL 120-FRAME SOLO PERF + 0 IDLE DOM WRITES (WITH VISIBLE AMBUSH!)
  // ═══════════════════════════════════════════════════════════════════════
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 8; // In sight & range of ambush house (1,6) so CSS pulsing plaque + multi-face windows + approach hatch are all live!
      u1.ap = 5;
      u1.acted = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      r3d._unitFacingYaw.set(1, Math.PI * 0.5);
      r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
      r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
      loop.uiState.assaultWeaponMode = 'mg';
      loop.uiState.squadCamActive = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }

    for (let w = 0; w < 30; w++) await new Promise((r) => requestAnimationFrame(r));
    const hudRoot = document.getElementById('hud-6a') || document.body;
    let idleHudDomWrites = 0;
    // Settle transient toasts, auto-advance and CSS fades before measuring idle writes.
    await new Promise(resolve => setTimeout(resolve, 1800));
    const obs = new MutationObserver((muts) => { idleHudDomWrites += muts.length; });
    obs.observe(hudRoot, { subtree: true, childList: true, attributes: true, characterData: true });

    const frameMs = [];
    let prev = 0;
    for (let f = 0; f < 126; f++) {
      const ts = await new Promise((r) => requestAnimationFrame(r));
      if (prev > 0 && f >= 6) frameMs.push(ts - prev);
      prev = ts;
    }
    obs.disconnect();

    const sorted = [...frameMs].sort((a, b) => a - b);
    const p95FrameMs = +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2);
    const maxFrameMs = +sorted[sorted.length - 1].toFixed(2);

    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    const scTel = r3d.getSquadCamTelemetry?.() || {};
    const sk = r3d.getInfantrySkeletonTelemetry?.() || {};
    const street = r3d.getStreetLifeStats?.() || {};
    const ct = r3d.getCorridorWalkTelemetry?.() || {};

    return {
      idleHudDomWrites,
      p95FrameMs,
      maxFrameMs,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      floatingObjectsCount: Math.max(sk.floatingCount || 0, scTel.floatingObjectsCount || 0),
      unitYellowTintCount: scTel.unitYellowTintCount || 0,
      yellowTileEdgeBarCount: scTel.yellowTileEdgeBarCount || 0,
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      ambientAnimalsCount: street.ambientAnimalsCount ?? street.animalCount ?? 0,
      ambientAnimalDrawCalls: street.ambientAnimalDrawCalls ?? 0,
      idleLegSwingLive: ct.idleLegSwingRad || 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  // Node 1A: Corridor facing & open-flank bounds
  assert(corridorAndWalkAudit.narrowIdleTel.corridorWallFacingCount === 0, `corridorWallFacingCount must be 0, got ${corridorAndWalkAudit.narrowIdleTel.corridorWallFacingCount}`);
  assert(corridorAndWalkAudit.narrowIdleTel.maxFlankOffsetDeg === 0, `In narrow corridor (2,8) flank offset must be 0 deg, got ${corridorAndWalkAudit.narrowIdleTel.maxFlankOffsetDeg}`);
  assert(initFacingAudit.openTel.corridorWallFacingCount === 0, `open boulevard wallFacing must be 0`);
  assert(initFacingAudit.openTel.maxFlankOffsetDeg >= 20 && initFacingAudit.openTel.maxFlankOffsetDeg <= 30, `Open flank offset must be 20..30 deg, got ${initFacingAudit.openTel.maxFlankOffsetDeg}`);
  assert(walkPerfAudit.moveWallMax === 0, `moveWallFacingCount must be 0, got ${walkPerfAudit.moveWallMax}`);
  assert(bodyHoverYawDriftRad <= 0.001, `bodyHoverYawDriftRad must be 0, got ${bodyHoverYawDriftRad}`);
  assert(defendModeHoldsFacingOnQE === true, `defendModeHoldsFacingOnQE must be true`);

  // Node 1B: 3-submesh rigid walk animation + Stage 5.4 proportions preserved
  assert(rigAudit.submeshCountsPerSoldier.every((c) => c === 3) && rigAudit.enemyInf0Parts === 3, `Every soldier must have exactly 3 sub-meshes (torso/legL/legR), got ass=${JSON.stringify(rigAudit.submeshCountsPerSoldier)}, inf=${rigAudit.enemyInf0Parts}`);
  assert(rigAudit.walkCycleLegSwingRad >= 0.35 && Math.round(walkPerfAudit.peakSwing * 100) >= 35, `walkCycleLegSwingRad must be >= 0.35, got rig=${rigAudit.walkCycleLegSwingRad}, live=${walkPerfAudit.peakSwing}`);
  assert(rigAudit.walkAntiphaseCount > 0 && rigAudit.distinctSoldierWalkPhases >= 3, `Expected antiphase desynced leg swing across squad, got antiphase=${rigAudit.walkAntiphaseCount}, phases=${rigAudit.distinctSoldierWalkPhases}`);
  assert(rigAudit.idleLegSwingRad === 0 && perfAudit.idleLegSwingLive === 0, `idleLegSwingRad must be 0, got rig=${rigAudit.idleLegSwingRad}, live=${perfAudit.idleLegSwingLive}`);
  assert(rigAudit.infantryTrisPerSoldier >= 1500 && rigAudit.infantryTrisPerSoldier <= 1750, `infantryTrisPerSoldier must be 1500..1750, got ${rigAudit.infantryTrisPerSoldier}`);
  assert(rigAudit.enemyInfantryTris >= 1500 && rigAudit.enemyInfantryTris <= 1750, `enemyInfantryTris must be 1500..1750, got ${rigAudit.enemyInfantryTris}`);
  assert(rigAudit.headToHeightRatio <= 0.215, `helmet profile must be <= 0.215, got ${rigAudit.headToHeightRatio}`);
  assert(rigAudit.shoulderToHeadWidthRatio >= 0.95, `vest to helmet width must be >= 0.95, got ${rigAudit.shoulderToHeadWidthRatio}`);
  assert(rigAudit.brightBootVertsCount === 0, `brightBootVertsCount must be 0, got ${rigAudit.brightBootVertsCount}`);
  assert(rigAudit.squadOutOfTileCount === 0, `squadOutOfTileCount must be 0`);
  assert(Math.abs(rigAudit.squadMinBootY) <= 0.015 && rigAudit.walkMinBootY >= -0.012, `Boots must stay grounded without sink: idle=${rigAudit.squadMinBootY}, walk=${rigAudit.walkMinBootY}`);

  // Node 2 (Stage 5.6 sync): Red 2nd-floor X-ray fighters + fading red foundation curtain + zero yellow frames/text plaques + approach hatch + lifecycle 4->3->4
  assert(ambushAudit.hexTel.ambushStreetFacesCoveredRatio === 1, `ambushStreetFacesCoveredRatio must be 1, got ${ambushAudit.hexTel.ambushStreetFacesCoveredRatio}`);
  assert(ambushAudit.hexTel.ambushMultiFaceBuildingsCount >= 1, `ambushMultiFaceBuildingsCount must be >= 1, got ${ambushAudit.hexTel.ambushMultiFaceBuildingsCount}`);
  assert(ambushAudit.hexTel.yellowAmbushFrameCount === 0 && ambushAudit.pillStyles.length === 0, `Stage 5.6 ambush must have 0 yellow frames & 0 DOM plaques, got yellow=${ambushAudit.hexTel.yellowAmbushFrameCount}, pills=${ambushAudit.pillStyles.length}`);
  assert(ambushAudit.hexTel.ambushXrayBuildingsCount === 0 && ambushAudit.hexTel.ambushXraySoldiersCount === 0 && ambushAudit.hexTel.ambushFoundationCurtainCount === 4, `Expected 0 exterior ambush X-ray silhouettes (Stage 5.16c) & 4 foundation curtains, got bldgs=${ambushAudit.hexTel.ambushXrayBuildingsCount}, soldiers=${ambushAudit.hexTel.ambushXraySoldiersCount}, curtains=${ambushAudit.hexTel.ambushFoundationCurtainCount}`);
  assert(ambushAudit.ambushHexRebuildCountDelta === 0, `ambushHexRebuildCountDelta must be 0, got ${ambushAudit.ambushHexRebuildCountDelta}`);
  assert(ambushAudit.hatchTel.ambushInRangeGroundHatchCount === 0, `No ambush ground hatch, got ${ambushAudit.hatchTel.ambushInRangeGroundHatchCount}`);
  assert(!ambushAudit.mgReady && !ambushAudit.mgBadge, 'No legacy target pill');
  assert(lifecycleAudit.afterNeutralizeBldgs === 0 && lifecycleAudit.afterNeutralizeRoof === 0 && lifecycleAudit.afterNeutralizeCurtains === 3 && lifecycleAudit.afterNeutralizeHatch === 0, `Neutralize must clear ambush 4->3 & strip hatch: ${JSON.stringify(lifecycleAudit)}`);
  assert(lifecycleAudit.afterRestartBldgs === 0 && lifecycleAudit.afterRestartRoof === 0 && lifecycleAudit.afterRestartCurtains === 4 && lifecycleAudit.afterRestartSoldiers === 0, `Restart must restore all 4 ambush curtains: ${JSON.stringify(lifecycleAudit)}`);
  if (enCompactAudit) {
    assert(enCompactAudit.pills.length === 0 && !enCompactAudit.mgBadge && enCompactAudit.endLbl === 'END TURN', `1280x720 EN check failed: ${JSON.stringify(enCompactAudit)}`);
  }

  // Node 3: MBT dark thin cope cage & balanced lower shading
  assert(rigAudit.tankCageToTurretLumaRatio <= 0.72 && rigAudit.cageVertCount > 0, `tankCageToTurretLumaRatio must be <= 0.72, got ${rigAudit.tankCageToTurretLumaRatio}`);
  assert(rigAudit.tankLowerDarknessRatio >= 0.48 && rigAudit.tankLowerDarknessRatio <= 0.68, `tankLowerDarknessRatio must be in [0.48, 0.68], got ${rigAudit.tankLowerDarknessRatio}`);
  assert(Math.abs(rigAudit.tankMinY) <= 0.015, `tankMinY must be 0.000, got ${rigAudit.tankMinY}`);
  assert(rigAudit.tankTriangles >= 320 && rigAudit.tankTriangles <= 380, `tankTriangles must be ~340..380, got ${rigAudit.tankTriangles}`);

  // Global invariants & solo 120f perf budget
  assert(perfAudit.ambientAnimalsCount === 0 && perfAudit.ambientAnimalDrawCalls === 0, `ambientAnimals must be 0`);
  assert(ambushAudit.hudOverlapCount === 0 && ambushAudit.outOfBounds === 0, `HUD overlap/oob=${ambushAudit.hudOverlapCount}/${ambushAudit.outOfBounds}`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.p95FrameMs <= 17.0, `solo idle p95FrameMs must be <= 17.0ms, got ${perfAudit.p95FrameMs}`);
  assert(walkPerfAudit.p95WalkMs <= 17.0, `walk p95FrameMs must be <= 17.0ms, got ${walkPerfAudit.p95WalkMs}`);
  assert(perfAudit.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(perfAudit.maxSmoke <= 96 && perfAudit.smokeCount <= 96, `Smoke cap exceeded`);
  assert(perfAudit.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${perfAudit.floatingObjectsCount}`);
  assert(perfAudit.unitYellowTintCount === 0, `unitYellowTintCount must be 0`);
  assert(perfAudit.yellowTileEdgeBarCount === 0, `yellowTileEdgeBarCount must be 0`);
  assert(perfAudit.idleArrows === 0, `idleArrows must be 0`);
  assert(perfAudit.glError === 0, `glError must be 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0 && consoleErrors.length === 0, `errors: page=${JSON.stringify(pageErrors)}, console=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      corridorWallFacingCount: corridorAndWalkAudit.narrowIdleTel.corridorWallFacingCount,
      narrowFlankOffsetDeg: corridorAndWalkAudit.narrowIdleTel.maxFlankOffsetDeg,
      maxFlankOffsetDeg: initFacingAudit.openTel.maxFlankOffsetDeg,
      moveWallFacingCount: walkPerfAudit.moveWallMax,
      bodyHoverYawDriftRad,
      defendModeHoldsFacingOnQE,
      submeshCountsPerSoldier: rigAudit.submeshCountsPerSoldier,
      walkCycleLegSwingRad: rigAudit.walkCycleLegSwingRad,
      liveWalkCycleLegSwingRad: walkPerfAudit.peakSwing,
      idleLegSwingRad: rigAudit.idleLegSwingRad,
      infantryTrisPerSoldier: rigAudit.infantryTrisPerSoldier,
      enemyInfantryTris: rigAudit.enemyInfantryTris,
      headToHeightRatio: rigAudit.headToHeightRatio,
      shoulderToHeadWidthRatio: rigAudit.shoulderToHeadWidthRatio,
      brightBootVertsCount: rigAudit.brightBootVertsCount,
      ambushStreetFacesCoveredRatio: ambushAudit.hexTel.ambushStreetFacesCoveredRatio,
      ambushMultiFaceBuildingsCount: ambushAudit.hexTel.ambushMultiFaceBuildingsCount,
      ambushFortifiedWindowsCount: ambushAudit.hexTel.ambushFortifiedWindowsCount,
      ambushFortifiedWindowFacesCount: ambushAudit.hexTel.ambushFortifiedWindowFacesCount,
      ambushCalloutHasPulseAnimation: ambushAudit.ambushCalloutHasPulseAnimation,
      ambushInRangeGroundHatchCount: ambushAudit.hatchTel.ambushInRangeGroundHatchCount,
      ambushHexRebuildCountDelta: ambushAudit.ambushHexRebuildCountDelta,
      lifecycleBldgs: `${ambushAudit.hexTel.ambushFortifiedWindowsCount}->${lifecycleAudit.afterNeutralizeBldgs}->${lifecycleAudit.afterRestartBldgs}`,
      tankTriangles: rigAudit.tankTriangles,
      tankCageToTurretLumaRatio: rigAudit.tankCageToTurretLumaRatio,
      tankLowerDarknessRatio: rigAudit.tankLowerDarknessRatio,
      tankMinY: rigAudit.tankMinY,
      ambientAnimalsCount: perfAudit.ambientAnimalsCount,
      hudOverlapCount: ambushAudit.hudOverlapCount,
      outOfBounds: ambushAudit.outOfBounds,
      idleHudDomWrites: perfAudit.idleHudDomWrites,
      p95FrameMs: perfAudit.p95FrameMs,
      p95WalkMs: walkPerfAudit.p95WalkMs,
      maxFrameMs: perfAudit.maxFrameMs,
      vboSubDataReady: perfAudit.vboSubDataReady,
      maxSmoke: perfAudit.maxSmoke,
      floatingObjectsCount: perfAudit.floatingObjectsCount,
      unitYellowTintCount: perfAudit.unitYellowTintCount,
      yellowTileEdgeBarCount: perfAudit.yellowTileEdgeBarCount,
      idleArrows: perfAudit.idleArrows,
      glError: perfAudit.glError,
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
  if (SAVE_SHOTS) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runStage55ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage55ViewportAudit(browser, url, 1280, 720);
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

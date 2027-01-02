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
const SHOT_DIR = process.env.STAGE54_SHOT_DIR || path.join(ROOT, 'tmp', 'stage54_shots');
const SAVE_SHOTS = process.env.STAGE54_SKIP_SHOTS !== '1';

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

async function runStage54ViewportAudit(browser, url, width, height) {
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
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(450);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1 + NODE 2 + NODE 3 RIG & ANIMAL AUDIT
  // ═══════════════════════════════════════════════════════════════════════
  const rigAndAnimalAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const { mat4Identity, TILE_WORLD_SIZE } = await import('/src/view/engine3d/math3d.js' + new URL(document.querySelector('script[type=module]').src).search);

    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    // 1. Animals completely removed
    const streetStats = r3d.getStreetLifeStats?.() || {};
    const scTel = r3d.getSquadCamTelemetry?.() || {};
    const animalMeshCached = Boolean(
      r3d.cache?._map?.has('prim:street_dog') ||
      r3d.cache?._map?.has('prim:street_cat')
    );
    const streetAnimalEntries = (r3d._streetLife || []).filter((it) => it && it.category === 'animal').length;

    // 2. Infantry proportions, stances, triangle counts, dark boots & mortar crew
    const root = mat4Identity();
    const assBlue = getUnitRig3D('ass', 'blue');
    const infRed = getUnitRig3D('inf', 'red');
    const morRed = getUnitRig3D('mor', 'red');
    const tnkRed = getUnitRig3D('tnk', 'red');

    const assMats = assBlue.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true });
    const soldierRoots = assBlue.nodes.filter((n) => n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge');
    const trisPerSoldier = [];
    const distinctPoses = new Set();
    let brightBootVertsCount = 0;
    let squadOutOfTileCount = 0;
    let squadMinBootY = Infinity;
    const tileHalfBound = TILE_WORLD_SIZE * 0.48;

    for (let si = 0; si < soldierRoots.length; si++) {
      distinctPoses.add(soldierRoots[si].basePose);
      let verts = 0;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const n of assBlue.nodes) {
        if (n.soldierIdx !== si) continue;
        const m = assMats.get(n.name);
        const v = n.vertices;
        if (!m || !v) continue;
        verts += v.length / 11;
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
      trisPerSoldier.push(Math.round(verts / 3));
      if (minY < squadMinBootY) squadMinBootY = minY;
      const maxR = Math.max(Math.hypot(minX, minZ), Math.hypot(minX, maxZ), Math.hypot(maxX, minZ), Math.hypot(maxX, maxZ));
      if (Math.abs(minX) > tileHalfBound || Math.abs(maxX) > tileHalfBound || Math.abs(minZ) > tileHalfBound || Math.abs(maxZ) > tileHalfBound || maxR > tileHalfBound) {
        squadOutOfTileCount++;
      }
    }

    // Measure adult head/height & shoulder/head ratios on standing soldier_1 (inf red)
    const infMats = infRed.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true });
    const p0 = infRed.nodes.find((n) => n.name === 'soldier_1')?.pivot || [0, 0, 0];
    let sMaxY = -Infinity, headMinY = Infinity, headMaxY = -Infinity;
    let headMinZ = Infinity, headMaxZ = -Infinity, shMinZ = Infinity, shMaxZ = -Infinity;
    let enemyInf0Verts = 0;
    for (const n of infRed.nodes) {
      if (n.soldierIdx !== 0) continue;
      const m = infMats.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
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
        if ((n.animRole === 'soldier_torso' || n.animRole === 'soldier_arm_l' || n.animRole === 'soldier_arm_r') && wy >= 0.40 && wy <= 0.465) {
          if (wz < shMinZ) shMinZ = wz;
          if (wz > shMaxZ) shMaxZ = wz;
        }
      }
    }
    const headToHeightRatio = +((headMaxY - headMinY) / Math.max(0.01, sMaxY)).toFixed(4);
    const shoulderToHeadWidthRatio = +((shMaxZ - shMinZ) / Math.max(0.005, headMaxZ - headMinZ)).toFixed(3);
    const avgInfantryTris = Math.round(trisPerSoldier.reduce((a, b) => a + b, 0) / Math.max(1, trisPerSoldier.length));
    const enemyInfantryTris = Math.round(enemyInf0Verts / 3);

    // Mortar crew low crouch audit
    const morMats = morRed.computeNodeMatrices(root, { timeSec: 0, seed: 1 });
    const loaderNode = morRed.nodes.find((n) => n.name === 'mortar_loader');
    const loaderMat = morMats.get('mortar_loader');
    let loaderMaxY = -Infinity, loaderMinY = Infinity;
    if (loaderNode && loaderMat && loaderNode.vertices) {
      const v = loaderNode.vertices;
      for (let i = 0; i < v.length; i += 11) {
        const wy = loaderMat[1] * v[i] + loaderMat[5] * v[i + 1] + loaderMat[9] * v[i + 2] + loaderMat[13];
        if (wy < loaderMinY) loaderMinY = wy;
        if (wy > loaderMaxY) loaderMaxY = wy;
      }
    }
    const mortarCrewCrouching = Boolean(loaderMaxY > .15 && loaderMaxY <= .45 && loaderMinY >= -.015 && loaderMinY < .15);

    // 3. Tank grounded vertex-color shading audit
    const tnkMats = tnkRed.computeNodeMatrices(root, { timeSec: 0, seed: 2 });
    let tnkVerts = 0, tnkMinY = Infinity;
    let lowerLumaSum = 0, lowerCount = 0, upperLumaSum = 0, upperCount = 0;
    const tnkNodeTris = {};
    for (const n of tnkRed.nodes) {
      const m = tnkMats.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
      tnkVerts += v.length / 11;
      tnkNodeTris[n.name] = Math.round((v.length / 11) / 3);
      for (let i = 0; i < v.length; i += 11) {
        const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
        if (wy < tnkMinY) tnkMinY = wy;
        const luma = v[i + 6] * 0.299 + v[i + 7] * 0.587 + v[i + 8] * 0.114;
        if (wy <= 0.19) { lowerLumaSum += luma; lowerCount++; }
        if (n.name === 'turret' && wy >= 0.45) { upperLumaSum += luma; upperCount++; }
      }
    }
    const tankLowerDarknessRatio = +((lowerLumaSum / Math.max(1, lowerCount)) / Math.max(0.001, upperLumaSum / Math.max(1, upperCount))).toFixed(4);

    return {
      ambientAnimalsCount: Math.max(
        streetStats.ambientAnimalsCount ?? 0,
        streetStats.animalCount ?? 0,
        scTel.ambientAnimalsCount ?? 0,
        streetAnimalEntries
      ),
      ambientAnimalDrawCalls: Math.max(streetStats.ambientAnimalDrawCalls ?? 0, scTel.ambientAnimalDrawCalls ?? 0),
      animalMeshCached,
      trisPerSoldier,
      infantryTrisPerSoldier: avgInfantryTris,
      enemyInfantryTris,
      headToHeightRatio,
      shoulderToHeadWidthRatio,
      distinctSquadStancesCount: distinctPoses.size,
      squadHasRpgCarrier: Boolean(assBlue.meta?.squadHasRpgCarrier && assBlue.meta?.squadFormation?.some((s) => s.weapon === 'rpg')),
      brightBootVertsCount,
      squadOutOfTileCount,
      squadMinBootY: +squadMinBootY.toFixed(4),
      mortarCrewCrouching,
      mortarLoaderMaxY: +loaderMaxY.toFixed(4),
      mortarLoaderMinY: +loaderMinY.toFixed(4),
      tankTriangles: Math.round(tnkVerts / 3),
      tankMinY: +tnkMinY.toFixed(4),
      tankLowerDarknessRatio,
      tankHasEra: Boolean(tnkRed.meta?.tankHasEra && tnkNodeTris.era_front > 0 && tnkNodeTris.turret_era > 0),
      tankHasCopeCage: Boolean(tnkRed.meta?.tankHasCopeCage && tnkNodeTris.turret_era >= 40),
      tankHasSkirts: Boolean(tnkRed.meta?.tankHasSkirts && tnkNodeTris.skirts_flank > 0)
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 1 (1920x1080): INFANTRY WEDGE CLOSEUP + BODY HOVER & Q/E FACING CHECK
  // ═══════════════════════════════════════════════════════════════════════
  const initBodyYaw = await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    return window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0;
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage54_infantry_wedge_closeup_1920x1080.png'), type: 'png' });
  }

  let bodyHoverYawDriftRad = 0;
  for (const [mx, my] of [[width * 0.20, height * 0.40], [width * 0.80, height * 0.40], [width * 0.35, height * 0.62]]) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(80);
    const curYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0);
    bodyHoverYawDriftRad = Math.max(bodyHoverYawDriftRad, normAngleDiffRad(curYaw, initBodyYaw));
  }
  bodyHoverYawDriftRad = +bodyHoverYawDriftRad.toFixed(6);

  // Q/E squad facing rotation check (Stage 5.2 regression)
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(320);
  const qeTurnDeltaRad = await page.evaluate((prevYaw) => {
    const curYaw = window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? prevYaw;
    let d = curYaw - prevYaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return +Math.abs(d).toFixed(4);
  }, initBodyYaw);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(260);

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 2 (1920x1080): TANK GROUNDED SHADING + VAR D TARGET HATCHING
  // ═══════════════════════════════════════════════════════════════════════
  const stage52_53Check = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    const savedPos = u1 ? { x: u1.x, y: u1.y, ap: u1.ap } : null;

    if (u1 && tnk) {
      u1.x = tnk.x;
      u1.y = Math.min(s.height - 2, tnk.y + 3);
      u1.ap = 5;
      u1.acted = false;
      loop.selectUnitById(u1.uid, { noCamera: true });
      loop.uiState.assaultWeapon = 'rpg';
      loop.uiState.assaultPendingAction = 'rpg';
      if (s.fog?.player?.[tnk.y]) s.fog.player[tnk.y][tnk.x] = 2;
      tnk.spotted = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);

      // Frame tank in tight 3/4 closeup showing darkened tracks/skirts + Var D red hatching
      r3d.exitSquadCam?.();
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      const twx = (tnk.x + 0.5) * 2.0;
      const twz = (tnk.y + 0.5) * 2.0;
      r3d.camera.targetX = r3d.camera.goalX = twx;
      r3d.camera.targetY = r3d.camera.goalY = 0.35;
      r3d.camera.targetZ = r3d.camera.goalZ = twz;
      r3d.camera.yaw = r3d.camera.goalYaw = 0.68;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.42;
      r3d.camera.distance = r3d.camera.goalDistance = 5.4;
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));

    const hatchTel = r3d.getTargetHatchTelemetry?.() || {};
    const compassPresent = Boolean(document.getElementById('hud6a-compass'));
    const endBtn = document.getElementById('hud6a-end-turn');
    const endBg = endBtn ? getComputedStyle(endBtn).backgroundColor : '';
    const rpgBtn = document.getElementById('hud6a-w-rpg');
    const rpgReady = Boolean(rpgBtn?.classList.contains('is-target-ready'));

    return {
      savedPos,
      targetHatchActiveCount: hatchTel.targetHatchActiveCount ?? 0,
      compassPresent,
      endBg,
      rpgReady
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage54_tank_grounded_shading_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SHOT 3 (1920x1080): MORTAR CREW IN LOW CROUCH + ENEMY INFANTRY
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    loop.uiState.spectatorRevealAll = true;
    const mor = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'mor');
    // Pick an enemy infantry squad and place it on an open street tile right beside the mortar pit for clear side-by-side closeup!
    const enemyInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf');
    if (mor) {
      if (enemyInf) {
        const adj = [[0, 1], [1, 0], [-1, 0], [0, -1]].find(([dx, dy]) => {
          const nx = mor.x + dx, ny = mor.y + dy;
          const t = s.grid[ny]?.[nx]?.type;
          return (t === 'road' || t === 'grass' || t === 'ruins') && !s.units.some((o) => o && o.alive && o.x === nx && o.y === ny);
        });
        if (adj) {
          enemyInf.x = mor.x + adj[0];
          enemyInf.y = mor.y + adj[1];
          enemyInf.spotted = true;
          if (s.fog?.player?.[enemyInf.y]) s.fog.player[enemyInf.y][enemyInf.x] = 2;
        }
      }
      mor.spotted = true;
      if (s.fog?.player?.[mor.y]) s.fog.player[mor.y][mor.x] = 2;
      const mwx = (mor.x + 0.5) * 2.0;
      const mwz = (mor.y + 0.5) * 2.0;
      const ewx = enemyInf ? (enemyInf.x + 0.5) * 2.0 : mwx;
      const ewz = enemyInf ? (enemyInf.y + 0.5) * 2.0 : mwz;
      r3d.camera.targetX = r3d.camera.goalX = (mwx + ewx) * 0.5;
      r3d.camera.targetY = r3d.camera.goalY = 0.25;
      r3d.camera.targetZ = r3d.camera.goalZ = (mwz + ewz) * 0.5;
      r3d.camera.yaw = r3d.camera.goalYaw = 0.92;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.54;
      r3d.camera.distance = r3d.camera.goalDistance = 5.0;
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  if (SAVE_SHOTS && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage54_mortar_and_enemy_infantry_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // CLEAN STREET OVERVIEW (SHOT 4 @ 1280x720) + HUD OVERLAP + 120F PERF + IDLE DOM
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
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
    r3d.exitSquadCam?.();
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    loop.uiState.spectatorRevealAll = true;
    r3d.camera.targetX = r3d.camera.goalX = 12.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.0;
    r3d.camera.targetZ = r3d.camera.goalZ = 11.2;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.80;
    r3d.camera.distance = r3d.camera.goalDistance = 19.5;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  if (SAVE_SHOTS && width === 1280) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage54_clean_street_overview_1280x720.png'), type: 'png' });
  }

  const perfAndInvariants = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    // Capture overview Stage 5.3 telemetry (4 fortified ambush windows + >=4 unit silhouette icon types, 0 NATO boxes!)
    const overviewHex = r3d.getAmbushHexTelemetry?.() || {};
    const overviewMarkers = loop.renderer._lastUnitMarkerStats || { natoBoxIconCount: 99, silhouetteIconTypesCount: 0 };

    // HUD overlap & outOfBounds check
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

    // Switch to standard SquadCam idle (spectatorRevealAll = false) and snap camera before canonical 120-frame solo perf + 0 idleHudDomWrites
    loop.uiState.spectatorRevealAll = false;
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
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);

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

    return {
      facadeGiantHexCount: overviewHex.facadeGiantHexCount ?? 0,
      ambushXrayBuildingsCount: overviewHex.ambushXrayBuildingsCount ?? 0,
      ambushFoundationCurtainCount: overviewHex.ambushFoundationCurtainCount ?? 0,
      ambushFortifiedWindowsCount: overviewHex.ambushFortifiedWindowsCount ?? 0,
      natoBoxIconCount: overviewMarkers.natoBoxIconCount ?? 99,
      silhouetteIconTypesCount: overviewMarkers.silhouetteIconTypesCount ?? 0,
      hudOverlapCount,
      outOfBounds,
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
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  assert(rigAndAnimalAudit.ambientAnimalsCount === 0, `ambientAnimalsCount must be 0, got ${rigAndAnimalAudit.ambientAnimalsCount}`);
  assert(rigAndAnimalAudit.ambientAnimalDrawCalls === 0, `ambientAnimalDrawCalls must be 0, got ${rigAndAnimalAudit.ambientAnimalDrawCalls}`);
  assert(!rigAndAnimalAudit.animalMeshCached, `street_dog/street_cat mesh must not be cached`);
  assert(perfAndInvariants.ambientAnimalsCount === 0 && perfAndInvariants.ambientAnimalDrawCalls === 0, `overview animals must be 0`);

  assert(rigAndAnimalAudit.infantryTrisPerSoldier >= 1500 && rigAndAnimalAudit.infantryTrisPerSoldier <= 1750, `infantryTrisPerSoldier must be 1500..1750, got ${rigAndAnimalAudit.infantryTrisPerSoldier}`);
  assert(rigAndAnimalAudit.enemyInfantryTris >= 1500 && rigAndAnimalAudit.enemyInfantryTris <= 1750, `enemyInfantryTris must be 1500..1750, got ${rigAndAnimalAudit.enemyInfantryTris}`);
  assert(rigAndAnimalAudit.headToHeightRatio <= 0.215, `helmet profile must be <= 0.215, got ${rigAndAnimalAudit.headToHeightRatio}`);
  assert(rigAndAnimalAudit.shoulderToHeadWidthRatio >= 0.95, `vest to helmet width must be >= 0.95, got ${rigAndAnimalAudit.shoulderToHeadWidthRatio}`);
  assert(rigAndAnimalAudit.distinctSquadStancesCount >= 3, `distinctSquadStancesCount must be >= 3, got ${rigAndAnimalAudit.distinctSquadStancesCount}`);
  assert(rigAndAnimalAudit.squadHasRpgCarrier === true, `squadHasRpgCarrier must be true`);
  assert(rigAndAnimalAudit.brightBootVertsCount === 0, `brightBootVertsCount must be 0, got ${rigAndAnimalAudit.brightBootVertsCount}`);
  assert(rigAndAnimalAudit.squadOutOfTileCount === 0, `squadOutOfTileCount must be 0`);
  assert(Math.abs(rigAndAnimalAudit.squadMinBootY) <= 0.015, `squadMinBootY must sit flush on ground, got ${rigAndAnimalAudit.squadMinBootY}`);
  assert(rigAndAnimalAudit.mortarCrewCrouching === true, `mortarCrewCrouching must be true (loaderMaxY=${rigAndAnimalAudit.mortarLoaderMaxY})`);

  assert(rigAndAnimalAudit.tankLowerDarknessRatio < 0.72, `tankLowerDarknessRatio must be < 0.72, got ${rigAndAnimalAudit.tankLowerDarknessRatio}`);
  assert(rigAndAnimalAudit.tankHasEra && rigAndAnimalAudit.tankHasCopeCage && rigAndAnimalAudit.tankHasSkirts, `Tank ERA/copeCage/skirts must be preserved`);
  assert(Math.abs(rigAndAnimalAudit.tankMinY) <= 0.015, `tankMinY must sit flush on ground, got ${rigAndAnimalAudit.tankMinY}`);

  assert(bodyHoverYawDriftRad <= 0.001, `bodyHoverYawDriftRad must be 0, got ${bodyHoverYawDriftRad}`);
  assert(qeTurnDeltaRad >= 0.4, `Q/E squad turn must rotate body smoothly, got ${qeTurnDeltaRad}`);
  assert(stage52_53Check.compassPresent === false, `Retired compass should remain hidden`);
  assert(stage52_53Check.targetHatchActiveCount === 0, `No ground hatch in RPG range`);
  assert(stage52_53Check.rpgReady === true, `Ready RPG weapon card must stay active`);
  assert(perfAndInvariants.facadeGiantHexCount === 0 && perfAndInvariants.ambushXrayBuildingsCount === 0 && perfAndInvariants.ambushFoundationCurtainCount === 4, `Stage 5.16c clean facade + 4 foundation curtains must remain intact (got xray=${perfAndInvariants.ambushXrayBuildingsCount}, curtain=${perfAndInvariants.ambushFoundationCurtainCount})`);
  assert(perfAndInvariants.natoBoxIconCount === 0 && perfAndInvariants.silhouetteIconTypesCount === 0, `Legacy silhouettes must stay hidden (got nato=${perfAndInvariants.natoBoxIconCount}, sil=${perfAndInvariants.silhouetteIconTypesCount})`);

  assert(perfAndInvariants.hudOverlapCount === 0 && perfAndInvariants.outOfBounds === 0, `HUD overlap/oob=${perfAndInvariants.hudOverlapCount}/${perfAndInvariants.outOfBounds}`);
  assert(perfAndInvariants.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${perfAndInvariants.idleHudDomWrites}`);
  assert(perfAndInvariants.p95FrameMs <= 17.0, `p95FrameMs must be <= 17.0ms, got ${perfAndInvariants.p95FrameMs}`);
  assert(perfAndInvariants.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(perfAndInvariants.maxSmoke <= 96 && perfAndInvariants.smokeCount <= 96, `Smoke cap exceeded`);
  assert(perfAndInvariants.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${perfAndInvariants.floatingObjectsCount}`);
  assert(perfAndInvariants.unitYellowTintCount === 0, `unitYellowTintCount must be 0`);
  assert(perfAndInvariants.yellowTileEdgeBarCount === 0, `yellowTileEdgeBarCount must be 0`);
  assert(perfAndInvariants.idleArrows === 0, `idleArrows must be 0`);
  assert(perfAndInvariants.glError === 0, `glError must be 0, got ${perfAndInvariants.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0 && consoleErrors.length === 0, `errors: page=${JSON.stringify(pageErrors)}, console=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      ambientAnimalsCount: rigAndAnimalAudit.ambientAnimalsCount,
      ambientAnimalDrawCalls: rigAndAnimalAudit.ambientAnimalDrawCalls,
      infantryTrisPerSoldier: rigAndAnimalAudit.infantryTrisPerSoldier,
      trisPerSoldier: rigAndAnimalAudit.trisPerSoldier,
      enemyInfantryTris: rigAndAnimalAudit.enemyInfantryTris,
      headToHeightRatio: rigAndAnimalAudit.headToHeightRatio,
      shoulderToHeadWidthRatio: rigAndAnimalAudit.shoulderToHeadWidthRatio,
      distinctSquadStancesCount: rigAndAnimalAudit.distinctSquadStancesCount,
      squadHasRpgCarrier: rigAndAnimalAudit.squadHasRpgCarrier,
      brightBootVertsCount: rigAndAnimalAudit.brightBootVertsCount,
      mortarCrewCrouching: rigAndAnimalAudit.mortarCrewCrouching,
      mortarLoaderMaxY: rigAndAnimalAudit.mortarLoaderMaxY,
      tankTriangles: rigAndAnimalAudit.tankTriangles,
      tankLowerDarknessRatio: rigAndAnimalAudit.tankLowerDarknessRatio,
      bodyHoverYawDriftRad,
      qeTurnDeltaRad,
      targetHatchActiveCount: stage52_53Check.targetHatchActiveCount,
      ambushFortifiedWindowsCount: perfAndInvariants.ambushFortifiedWindowsCount,
      natoBoxIconCount: perfAndInvariants.natoBoxIconCount,
      silhouetteIconTypesCount: perfAndInvariants.silhouetteIconTypesCount,
      hudOverlapCount: perfAndInvariants.hudOverlapCount,
      outOfBounds: perfAndInvariants.outOfBounds,
      idleHudDomWrites: perfAndInvariants.idleHudDomWrites,
      p95FrameMs: perfAndInvariants.p95FrameMs,
      maxFrameMs: perfAndInvariants.maxFrameMs,
      vboSubDataReady: perfAndInvariants.vboSubDataReady,
      maxSmoke: perfAndInvariants.maxSmoke,
      floatingObjectsCount: perfAndInvariants.floatingObjectsCount,
      unitYellowTintCount: perfAndInvariants.unitYellowTintCount,
      yellowTileEdgeBarCount: perfAndInvariants.yellowTileEdgeBarCount,
      idleArrows: perfAndInvariants.idleArrows,
      glError: perfAndInvariants.glError,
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
    const r1080 = await runStage54ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage54ViewportAudit(browser, url, 1280, 720);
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

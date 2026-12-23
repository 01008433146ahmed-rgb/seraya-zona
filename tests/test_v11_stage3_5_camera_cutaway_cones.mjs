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
const SHOT_DIR = process.env.STAGE35_SHOT_DIR || '';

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

function normDeg(rad) {
  let d = (rad * 180) / Math.PI;
  while (d < 0) d += 360;
  while (d >= 360) d -= 360;
  return +d.toFixed(2);
}

function angDiffDeg(aDeg, bDeg) {
  let d = ((aDeg - bDeg) % 360 + 540) % 360 - 180;
  return +Math.abs(d).toFixed(2);
}

async function runStage35ViewportAudit(browser, url, width, height) {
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

  // Launch Bakhmut Polygon cleanly (default snow weather preserved!)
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
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    const r3d = loop.renderer.renderer3d;
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(loop.state, 1, loop.uiState);
    // Lock North along Street 1 (x = 2, clear avenue!)
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    loop.uiState.squadCamActive = true;
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(550);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1: STATIC SQUADCAM — 0 YAW DRIFT ON MOUSE, MOVE & UNIT SWITCHES
  // ═══════════════════════════════════════════════════════════════════════
  const baseYawRad = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);

  // 1a. Verify open street corridor has 0 cutaway active
  const openStreetCheck = await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const r3d = window.__gzLoop.renderer.renderer3d;
    const tel = r3d.getSquadCamTelemetry();
    return {
      cutawayActiveCount: tel.cutawayActiveCount,
      buildingRayCutCount: tel.orbitCutawayCount,
      obstacleRayCutCount: tel.obstacleRayCutCount,
      eyeToUnitHorizDist: tel.eyeToUnitHorizDist,
      noFirstPersonCollapse: tel.noFirstPersonCollapse,
      camY: +(tel.eye?.[1] || 0).toFixed(3),
      wallClipFrames: tel.wallClipFrames
    };
  });
  assert(openStreetCheck.cutawayActiveCount === 0, `Open street corridor expected cutawayActiveCount === 0, got ${JSON.stringify(openStreetCheck)}`);
  assert(openStreetCheck.noFirstPersonCollapse && openStreetCheck.eyeToUnitHorizDist >= 1.9, `Open street expected noFirstPersonCollapse, got ${JSON.stringify(openStreetCheck)}`);
  assert(openStreetCheck.camY <= 1.88, `Open street camPos.y exceeded 1.88m: ${openStreetCheck.camY}`);

  // 1b. Mouse sweep across entire viewport (center, edges, walls) -> strictly 0 yaw drift
  let maxMouseYawDriftRad = 0;
  const sweepPts = [
    [width * 0.5, height * 0.5],
    [6, height * 0.45],
    [width - 6, height * 0.45],
    [width * 0.25, height * 0.35],
    [width * 0.75, height * 0.35],
    [width * 0.5, 10],
    [width * 0.5, height - 10],
    [width * 0.5, height * 0.5]
  ];
  for (const [mx, my] of sweepPts) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(110);
    const curYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
    const d = normAngleDiffRad(curYaw, baseYawRad);
    if (d > maxMouseYawDriftRad) maxMouseYawDriftRad = d;
  }
  maxMouseYawDriftRad = +maxMouseYawDriftRad.toFixed(6);
  assert(maxMouseYawDriftRad <= 0.001, `Mouse sweep drifted SquadCam yaw: ${maxMouseYawDriftRad} rad`);

  // 1c. Series of REAL click-to-move steps along Street 1 -> 0 yaw drift & 0 first-person collapse!
  const moveStepResult = await (async () => {
    const yawBefore = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
    let maxYawDrift = 0;
    let maxCamY = 0;
    let minHorizDist = Infinity;
    let allVisible = true;
    const stepTargets = [
      { x: 2, y: 9 },
      { x: 2, y: 8 },
      { x: 2, y: 7 }
    ];
    for (const tgt of stepTargets) {
      const clickInfo = await page.evaluate((t) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const u1 = s.units.find((u) => u && u.uid === 1);
        loop.selectUnitById(1, { forceCenter: false });
        loop._recomputeHighlights();
        const moves = (s.highlights?.move || []).filter((m) => m.smartTier !== 'forbidden');
        const cv = document.getElementById('game-canvas');
        const rect = cv.getBoundingClientRect();
        const tryTile = (m) => {
          if (!m) return null;
          const sp = r3d.projectTileToScreen(s, m.x, m.y, 0.05);
          if (!sp || !sp.visible) return null;
          if (sp.x < 120 || sp.x > rect.width - 120 || sp.y < 100 || sp.y > rect.height - 150) return null;
          const picked = loop._resolveAdviceAwareTile?.(sp.x, sp.y, true);
          if (picked && (picked.x !== m.x || picked.y !== m.y)) return null;
          return { ok: true, x: m.x, y: m.y, cx: rect.left + sp.x, cy: rect.top + sp.y };
        };
        const exact = tryTile(moves.find((m) => m.x === t.x && m.y === t.y));
        if (exact) return exact;
        for (const m of moves) {
          const hit = tryTile(m);
          if (hit) return hit;
        }
        return { ok: false, ap: u1?.ap ?? 0, movesLen: moves.length };
      }, tgt);
      if (!clickInfo.ok) continue;
      await page.mouse.move(clickInfo.cx, clickInfo.cy);
      await page.waitForTimeout(80);
      await page.mouse.click(clickInfo.cx, clickInfo.cy);
      await page.mouse.move(10, 10);
      await page.waitForFunction(
        ([gx, gy]) => {
          const loop = window.__gzLoop;
          const u1 = loop.state.units.find((u) => u && u.uid === 1);
          const r3d = loop.renderer.renderer3d;
          return u1 && u1.x === gx && u1.y === gy && !r3d._unitMarches?.has?.(1);
        },
        [clickInfo.x, clickInfo.y],
        { timeout: 10000 }
      );
      const stepSample = await page.evaluate(async (yRef) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const u1 = s.units.find((u) => u && u.uid === 1);
        let maxD = 0;
        let maxY = 0;
        let minHD = Infinity;
        let visOk = true;
        for (let f = 0; f < 16; f++) {
          await new Promise((r) => requestAnimationFrame(r));
          const sc = r3d._squadCam;
          const tel = r3d.getSquadCamTelemetry();
          let d = Math.abs((sc?.curForwardYaw ?? 0) - yRef);
          if (d > Math.PI) d = Math.abs(d - Math.PI * 2);
          if (d > maxD) maxD = d;
          const ey = tel.eye?.[1] ?? 0;
          if (ey > maxY) maxY = ey;
          if (tel.eyeToUnitHorizDist < minHD) minHD = tel.eyeToUnitHorizDist;
          const sp = r3d.projectTileToScreen(s, u1.x, u1.y, 0.45);
          if (!sp || !sp.visible || sp.x < window.innerWidth * 0.15 || sp.x > window.innerWidth * 0.85 || sp.y < window.innerHeight * 0.25 || sp.y > window.innerHeight * 0.94) {
            visOk = false;
          }
        }
        return { maxD, maxY, minHD, visOk };
      }, yawBefore);
      if (stepSample.maxD > maxYawDrift) maxYawDrift = stepSample.maxD;
      if (stepSample.maxY > maxCamY) maxCamY = stepSample.maxY;
      if (stepSample.minHD < minHorizDist) minHorizDist = stepSample.minHD;
      if (!stepSample.visOk) allVisible = false;
    }
    const endInfo = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const u1 = s.units.find((u) => u && u.uid === 1);
      const tel = r3d.getSquadCamTelemetry();
      const spEnd = r3d.projectTileToScreen(s, u1.x, u1.y, 0.45);
      return {
        finalPos: { x: u1.x, y: u1.y },
        spVisible: Boolean(spEnd && spEnd.visible),
        finalProjNy: spEnd ? +(spEnd.y / window.innerHeight).toFixed(3) : -1,
        wallClipFrames: tel.wallClipFrames
      };
    });
    return {
      finalPos: endInfo.finalPos,
      yawDriftOnMoveRad: +maxYawDrift.toFixed(6),
      maxCamY: +maxCamY.toFixed(3),
      minHorizDist: +minHorizDist.toFixed(3),
      noFirstPersonCollapse: minHorizDist >= 1.90,
      squadVisibleInFrame: allVisible && endInfo.spVisible,
      finalProjNy: endInfo.finalProjNy,
      wallClipFrames: endInfo.wallClipFrames
    };
  })();
  assert(moveStepResult.yawDriftOnMoveRad <= 0.001, `SquadCam yaw drifted during move steps: ${JSON.stringify(moveStepResult)}`);
  assert(moveStepResult.noFirstPersonCollapse, `SquadCam collapsed toward first-person on move: ${JSON.stringify(moveStepResult)}`);
  assert(moveStepResult.squadVisibleInFrame, `Active squad left visible frame during move: ${JSON.stringify(moveStepResult)}`);
  assert(moveStepResult.maxCamY <= 1.88, `camPos.y exceeded 1.88m during move: ${moveStepResult.maxCamY}`);

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage35_after_move_static_cam_1920x1080.png'), type: 'png' });
  }

  // 1d. Switching across all 4 squads (ШТУРМ-1..4) -> strictly 0 yaw drift!
  const switchYawCheck = await page.evaluate(async (expectedYaw) => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const uids = [2, 3, 4, 1];
    let maxDrift = 0;
    for (const uid of uids) {
      loop.selectUnitById(uid, { forceCenter: false });
      for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
      let d = Math.abs((r3d._squadCam?.curForwardYaw ?? 0) - expectedYaw);
      if (d > Math.PI) d = Math.abs(d - Math.PI * 2);
      if (d > maxDrift) maxDrift = d;
    }
    return { yawDriftOnSwitchRad: +maxDrift.toFixed(6) };
  }, baseYawRad);
  assert(switchYawCheck.yawDriftOnSwitchRad <= 0.001, `Switching squads 1..4 drifted SquadCam yaw: ${JSON.stringify(switchYawCheck)}`);

  // 1e. Verify explicit Q/E still steps exact 90° x4
  const eAnglesDeg = [normDeg(baseYawRad)];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(420);
    const yNow = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
    eAnglesDeg.push(normDeg(yNow));
  }
  const eStepsDeg = [];
  for (let i = 1; i < eAnglesDeg.length; i++) eStepsDeg.push(angDiffDeg(eAnglesDeg[i], eAnglesDeg[i - 1]));
  assert(eStepsDeg.every((st) => Math.abs(st - 90) <= 1.0), `E x4 discrete steps must be [90,90,90,90], got ${JSON.stringify(eStepsDeg)}`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2: WALL CUTAWAY ON ШТУРМ-4 BESIDE COURTYARD WALLS / BARRIERS
  // ═══════════════════════════════════════════════════════════════════════
  // Position ШТУРМ-4 (uid=4) on Street 4 right between flanking buildings/walls at (11, 8),
  // rotate E so camera sits directly behind the concrete wall/building (10, 8) or (12, 8)!
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u4 = s.units.find((u) => u && u.uid === 4);
    if (u4) {
      u4.x = 11;
      u4.y = 8;
      u4.ap = 5;
      u4.acted = false;
      u4.entrenched = false;
    }
    r3d._squadCamWallClipFrames = 0;
    loop.selectUnitById(4, { forceCenter: false });
    loop._recomputeHighlights();
    // Face West (cardinalIdx = 2, yaw = PI) -> camera sits East at x~12.9 inside building (12, 8) looking West at ШТУРМ-4!
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 2;
      r3d._squadCam.orbitSector = 2;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI;
    }
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 18; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  const wallCutawayCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u4 = s.units.find((u) => u && u.uid === 4);
    const tel = r3d.getSquadCamTelemetry();
    const spFeet = r3d.projectTileToScreen(s, u4.x, u4.y, 0.05);
    const spHead = r3d.projectTileToScreen(s, u4.x, u4.y, 0.51);
    const spCenter = r3d.projectTileToScreen(s, u4.x, u4.y, 0.35);
    const squadVisibleInFrame = Boolean(
      spCenter && spCenter.visible &&
      spCenter.x >= window.innerWidth * 0.20 && spCenter.x <= window.innerWidth * 0.80 &&
      spCenter.y >= window.innerHeight * 0.40 && spCenter.y <= window.innerHeight * 0.92
    );
    return {
      cutawayActiveCount: tel.cutawayActiveCount,
      buildingRayCutCount: tel.orbitCutawayCount,
      obstacleRayCutCount: tel.obstacleRayCutCount,
      occlCorridorActive: tel.occlCorridorActive,
      eyeToUnitHorizDist: tel.eyeToUnitHorizDist,
      noFirstPersonCollapse: tel.noFirstPersonCollapse,
      camY: +(tel.eye?.[1] || 0).toFixed(3),
      wallClipFrames: tel.wallClipFrames,
      squadVisibleInFrame,
      projHeadNy: spHead ? +(spHead.y / window.innerHeight).toFixed(3) : -1,
      projFeetNy: spFeet ? +(spFeet.y / window.innerHeight).toFixed(3) : -1
    };
  });
  assert(wallCutawayCheck.cutawayActiveCount >= 1, `ШТУРМ-4 near wall expected cutawayActiveCount >= 1, got ${JSON.stringify(wallCutawayCheck)}`);
  assert(wallCutawayCheck.noFirstPersonCollapse, `ШТУРМ-4 near wall must not collapse into first-person: ${JSON.stringify(wallCutawayCheck)}`);
  assert(wallCutawayCheck.squadVisibleInFrame, `ШТУРМ-4 must stay clearly visible in lower third near wall: ${JSON.stringify(wallCutawayCheck)}`);
  assert(wallCutawayCheck.wallClipFrames === 0, `Expected wallClipFrames === 0 near wall, got ${JSON.stringify(wallCutawayCheck)}`);
  assert(wallCutawayCheck.camY <= 1.88, `ШТУРМ-4 near wall camPos.y exceeded 1.88m: ${wallCutawayCheck.camY}`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage35_squad_near_wall_cutaway_1920x1080.png'), type: 'png' });
  }

  // Rotate Q back to clear North Street 4 corridor (cardinalIdx = 1) -> cutaway must restore cleanly to 0!
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(550);
  const restoredOpenCheck = await page.evaluate(async () => {
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));
    const r3d = window.__gzLoop.renderer.renderer3d;
    const tel = r3d.getSquadCamTelemetry();
    return {
      cardinalIdx: tel.cardinalIdx,
      cutawayActiveCount: tel.cutawayActiveCount,
      buildingRayCutCount: tel.orbitCutawayCount,
      obstacleRayCutCount: tel.obstacleRayCutCount,
      occlCorridorActive: tel.occlCorridorActive
    };
  });
  assert(restoredOpenCheck.cutawayActiveCount === 0, `After rotating Q back to clear street corridor, cutawayActiveCount must return to 0, got ${JSON.stringify(restoredOpenCheck)}`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3A: SOFT LOS-CLIPPED DANGER CONES (WALL BLEED = 0, SOFT OVERLAP)
  // ═══════════════════════════════════════════════════════════════════════
  // Exit to Overview to inspect 3 overlapping LOS-clipped danger sectors around urban facades clearly!
  const coneSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    loop.exitSquadCam?.(true, { manual: true });
    loop.uiState.squadCamActive = false;

    const u2 = s.units.find((u) => u && u.uid === 2);
    u2.x = 5;
    u2.y = 9;
    u2.ap = 5;
    u2.acted = false;
    u2.entrenched = false;

    // Position 3 visible direct-fire enemies overlooking reachable street tile (5, 8) beside flanking buildings!
    // (5, 4) down Street 2, (4, 5) in building window overlooking street, and (6, 6) in cross-alley — all have real LOS to (5, 8)!
    const enemies = s.units.filter((e) => e && e.alive && e.team === 'enemy' && e.typeId !== 'fpv_fiber');
    const spots = [
      { x: 5, y: 5 },
      { x: 4, y: 6 },
      { x: 6, y: 6 }
    ];
    for (let i = 0; i < spots.length && i < enemies.length; i++) {
      enemies[i].x = spots[i].x;
      enemies[i].y = spots[i].y;
      enemies[i].spotted = true;
      enemies[i].entrenched = i === 0;
      if (enemies[i].concealedFor) enemies[i].concealedFor.player = false;
      if (s.fog?.player?.[spots[i].y]) s.fog.player[spots[i].y][spots[i].x] = 0;
    }

    loop.selectUnitById(u2.uid, { forceCenter: false });
    loop._recomputeHighlights();
    r3d.camera.centerOnTile(5, 7, 0, true);
    r3d.camera.goalDistance = 15.5;
    r3d.camera.snapToGoal();

    // Clear hover first -> verify 0 danger cones in idle
    const cv = document.getElementById('game-canvas');
    cv?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
    const idleCones = { ...r3d.getDangerConeTelemetry() };

    const spHover = r3d.projectTileToScreen(s, 5, 8, 0.05);
    return {
      ok: Boolean(spHover && spHover.visible),
      idleCones,
      spHover
    };
  });
  assert(coneSetup.ok, 'Failed to project exposed street tile (5, 8) for danger cone check');
  assert(coneSetup.idleCones.activeDangerCones === 0, `Idle danger cones must be 0, got ${JSON.stringify(coneSetup.idleCones)}`);

  // Real pointer move onto exposed street tile (5, 8)
  await page.mouse.move(coneSetup.spHover.x, coneSetup.spHover.y);
  await page.waitForTimeout(160);
  const coneHoverCheck = await page.evaluate(async () => {
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    return {
      hoverTile: loop.state.hoverTile,
      hoverReachableMove: loop.uiState.hoverReachableMove,
      fanLen: loop.uiState.hoverIncomingFireFan?.length || 0,
      tel: { ...r3d.getDangerConeTelemetry() }
    };
  });
  assert(coneHoverCheck.tel.activeDangerCones >= 2, `Expected >= 2 overlapping danger cones on exposed street tile, got ${JSON.stringify(coneHoverCheck)}`);
  assert(coneHoverCheck.tel.wallBleedCount === 0, `Danger cones bled through walls (wallBleedCount=${coneHoverCheck.tel.wallBleedCount}): ${JSON.stringify(coneHoverCheck)}`);
  assert(coneHoverCheck.tel.clippedRaysCount >= 1, `Expected flanking building walls to clip cone rays (clippedRaysCount >= 1), got ${JSON.stringify(coneHoverCheck)}`);
  assert(
    coneHoverCheck.tel.singleConePeakAlpha > 0.03 && coneHoverCheck.tel.singleConePeakAlpha <= 0.095 &&
    coneHoverCheck.tel.effectiveMaxStackedAlpha <= 0.24,
    `Danger cone alpha must be soft & capped (single <= 0.095, stacked <= 0.24): ${JSON.stringify(coneHoverCheck.tel)}`
  );

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage35_soft_clipped_cones_1920x1080.png'), type: 'png' });
  }

  // Mouse leave -> back to 0 cones
  await page.evaluate(async () => {
    const cv = document.getElementById('game-canvas');
    cv?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  const coneAfterLeave = await page.evaluate(() => ({ ...window.__gzLoop.renderer.renderer3d.getDangerConeTelemetry() }));
  assert(coneAfterLeave.activeDangerCones === 0, `After mouseleave danger cones must be 0, got ${JSON.stringify(coneAfterLeave)}`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3B: CLEAN CURSOR AT 0 AP & IN DEFEND MODE (F) — ZERO "ПРЕГРАДА" PLATE
  // ═══════════════════════════════════════════════════════════════════════
  // Enter SquadCam on ШТУРМ-1 at (2, 8) beside building walls (1, 8) & (3, 8)
  const wallScreenPt = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    u1.x = 2;
    u1.y = 8;
    u1.ap = 5;
    u1.acted = false;
    u1.entrenched = false;
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));
    // Project flanking building wall tile (3, 7) and (1, 7) on screen
    const spW1 = r3d.projectTileToScreen(s, 3, 7, 0.9);
    const spW2 = r3d.projectTileToScreen(s, 1, 7, 0.9);
    return {
      spW1,
      spW2,
      camYawBefore: r3d._squadCam?.curForwardYaw ?? 0
    };
  });

  // Activate Defend via real KeyF!
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(260);

  const defendBeforeSweep = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const u1 = loop.state.units.find((u) => u && u.uid === 1);
    const r3d = loop.renderer.renderer3d;
    return {
      entrenched: Boolean(u1?.entrenched),
      ap: u1?.ap ?? -1,
      camYaw: r3d._squadCam?.curForwardYaw ?? 0,
      bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
    };
  });
  assert(defendBeforeSweep.entrenched && defendBeforeSweep.ap === 0, `KeyF must engage Defend (entrenched=true, ap=0), got ${JSON.stringify(defendBeforeSweep)}`);

  // Sweep mouse over flanking building walls while in Defend mode
  const wallSweepPts = [
    wallScreenPt.spW1?.visible ? [wallScreenPt.spW1.x, wallScreenPt.spW1.y] : [width * 0.72, height * 0.45],
    wallScreenPt.spW2?.visible ? [wallScreenPt.spW2.x, wallScreenPt.spW2.y] : [width * 0.28, height * 0.45],
    [width * 0.5, height * 0.42],
    wallScreenPt.spW1?.visible ? [wallScreenPt.spW1.x, wallScreenPt.spW1.y] : [width * 0.72, height * 0.45]
  ];
  let defMaxCamDrift = 0;
  let defMaxBodyDrift = 0;
  for (const [mx, my] of wallSweepPts) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(100);
    const stNow = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      return {
        camYaw: r3d._squadCam?.curForwardYaw ?? 0,
        bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
      };
    });
    defMaxCamDrift = Math.max(defMaxCamDrift, normAngleDiffRad(stNow.camYaw, defendBeforeSweep.camYaw));
    defMaxBodyDrift = Math.max(defMaxBodyDrift, normAngleDiffRad(stNow.bodyYaw, defendBeforeSweep.bodyYaw));
  }
  const defendCursorCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const warnEl = document.getElementById('hover-warning-pill') || document.querySelector('.hover-warning');
    const warnText = warnEl && !warnEl.classList.contains('hidden') ? (warnEl.textContent || '').trim() : '';
    return {
      hoverBlockedTile: loop.uiState.hoverBlockedTile,
      hoverInaccessibleBuilding: loop.uiState.hoverInaccessibleBuilding,
      hoverFireLine: loop.uiState.hoverFireLine,
      blockedTooltipText: r._lastBlockedTileTooltipRendered || null,
      inaccTooltipText: r._lastInaccessibleBuildingTooltipRendered || null,
      warnText,
      activeDangerCones: r3d.getDangerConeTelemetry().activeDangerCones
    };
  });
  assert(
    !defendCursorCheck.hoverBlockedTile &&
    !defendCursorCheck.hoverInaccessibleBuilding &&
    !defendCursorCheck.hoverFireLine &&
    !defendCursorCheck.blockedTooltipText &&
    !defendCursorCheck.inaccTooltipText &&
    defendCursorCheck.activeDangerCones === 0,
    `Defend mode wall-hover must suppress blocked plate & aim overlays: ${JSON.stringify(defendCursorCheck)}`
  );
  assert(defMaxCamDrift <= 0.001, `Defend mode mouse sweep moved SquadCam yaw by ${defMaxCamDrift} rad`);
  assert(defMaxBodyDrift <= 0.01, `Defend mode mouse sweep rotated squad soldiers by ${defMaxBodyDrift} rad`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage35_defense_0ap_clean_cursor_1920x1080.png'), type: 'png' });
  }

  // Test pure 0 AP (not entrenched) wall-hover too!
  await page.keyboard.press('KeyF'); // cancel Defend
  await page.waitForTimeout(160);
  const zeroApInit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const u1 = loop.state.units.find((u) => u && u.uid === 1);
    u1.entrenched = false;
    u1.ap = 0;
    loop._recomputeHighlights();
    loop._updateHoverContext();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const r3d = loop.renderer.renderer3d;
    return {
      camYaw: r3d._squadCam?.curForwardYaw ?? 0,
      bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
    };
  });
  let zeroApMaxCamDrift = 0;
  let zeroApMaxBodyDrift = 0;
  for (const [mx, my] of wallSweepPts) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(100);
    const stNow = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      return {
        camYaw: r3d._squadCam?.curForwardYaw ?? 0,
        bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
      };
    });
    zeroApMaxCamDrift = Math.max(zeroApMaxCamDrift, normAngleDiffRad(stNow.camYaw, zeroApInit.camYaw));
    zeroApMaxBodyDrift = Math.max(zeroApMaxBodyDrift, normAngleDiffRad(stNow.bodyYaw, zeroApInit.bodyYaw));
  }
  const zeroApCursorCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    return {
      hoverBlockedTile: loop.uiState.hoverBlockedTile,
      hoverInaccessibleBuilding: loop.uiState.hoverInaccessibleBuilding,
      hoverFireLine: loop.uiState.hoverFireLine,
      blockedTooltipText: r._lastBlockedTileTooltipRendered || null,
      inaccTooltipText: r._lastInaccessibleBuildingTooltipRendered || null,
      activeDangerCones: r3d.getDangerConeTelemetry().activeDangerCones,
      idleArrows: Number(r._lastAimArrowDraws || 0),
      floatingObjectsCount: Number(r3d.getSquadCamTelemetry().floatingObjectsCount || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });
  assert(
    !zeroApCursorCheck.hoverBlockedTile &&
    !zeroApCursorCheck.hoverInaccessibleBuilding &&
    !zeroApCursorCheck.hoverFireLine &&
    !zeroApCursorCheck.blockedTooltipText &&
    !zeroApCursorCheck.inaccTooltipText &&
    zeroApCursorCheck.activeDangerCones === 0,
    `0 AP mode wall-hover must suppress blocked plate & aim overlays: ${JSON.stringify(zeroApCursorCheck)}`
  );
  assert(zeroApMaxCamDrift <= 0.001, `0 AP mode mouse sweep moved SquadCam yaw by ${zeroApMaxCamDrift} rad`);
  assert(zeroApMaxBodyDrift <= 0.01, `0 AP mode mouse sweep rotated squad soldiers by ${zeroApMaxBodyDrift} rad`);
  assert(zeroApCursorCheck.idleArrows === 0, `idleArrows must be 0, got ${zeroApCursorCheck.idleArrows}`);
  assert(zeroApCursorCheck.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${zeroApCursorCheck.floatingObjectsCount}`);
  assert(zeroApCursorCheck.glError === 0, `glError must be 0, got ${zeroApCursorCheck.glError}`);
  assert(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);
  assert(cdnHits === 0, `cdnHits=${cdnHits}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      maxMouseYawDriftRad,
      yawDriftOnMoveRad: moveStepResult.yawDriftOnMoveRad,
      yawDriftOnSwitchRad: switchYawCheck.yawDriftOnSwitchRad,
      eStepsDeg,
      openStreetCutawayCount: openStreetCheck.cutawayActiveCount,
      nearWallCutawayCount: wallCutawayCheck.cutawayActiveCount,
      restoredOpenCutawayCount: restoredOpenCheck.cutawayActiveCount,
      nearWallHorizDistM: wallCutawayCheck.eyeToUnitHorizDist,
      noFirstPersonCollapse: moveStepResult.noFirstPersonCollapse && wallCutawayCheck.noFirstPersonCollapse,
      squadVisibleInFrame: moveStepResult.squadVisibleInFrame && wallCutawayCheck.squadVisibleInFrame,
      wallClipFrames: wallCutawayCheck.wallClipFrames,
      maxCamY: Math.max(openStreetCheck.camY, moveStepResult.maxCamY, wallCutawayCheck.camY),
      dangerConesIdle: coneSetup.idleCones.activeDangerCones,
      dangerConesMoveHover: coneHoverCheck.tel.activeDangerCones,
      dangerConesAfterLeave: coneAfterLeave.activeDangerCones,
      coneWallBleedCount: coneHoverCheck.tel.wallBleedCount,
      coneClippedRaysCount: coneHoverCheck.tel.clippedRaysCount,
      coneSinglePeakAlpha: coneHoverCheck.tel.singleConePeakAlpha,
      coneMaxStackedAlpha: coneHoverCheck.tel.effectiveMaxStackedAlpha,
      defendBlockedSuppressed: !defendCursorCheck.hoverBlockedTile && !defendCursorCheck.blockedTooltipText,
      defendCamDriftRad: +defMaxCamDrift.toFixed(6),
      defendBodyDriftRad: +defMaxBodyDrift.toFixed(6),
      zeroApBlockedSuppressed: !zeroApCursorCheck.hoverBlockedTile && !zeroApCursorCheck.blockedTooltipText,
      zeroApCamDriftRad: +zeroApMaxCamDrift.toFixed(6),
      zeroApBodyDriftRad: +zeroApMaxBodyDrift.toFixed(6),
      idleArrows: zeroApCursorCheck.idleArrows,
      floatingObjectsCount: zeroApCursorCheck.floatingObjectsCount,
      glError: zeroApCursorCheck.glError,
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
    const r1080 = await runStage35ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage35ViewportAudit(browser, url, 1280, 720);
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

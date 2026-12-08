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
const SHOT_DIR = process.env.STAGE36_SHOT_DIR || '';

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

async function measureSquadYellowRatio(page, pngBuf, cx, cy, boxW = 160, boxH = 140) {
  const b64 = pngBuf.toString('base64');
  return await page.evaluate(async ({ dataUrl, x0, y0, w, h }) => {
    const img = new Image();
    img.src = dataUrl;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const sx = Math.max(0, Math.min(img.width - w, Math.round(x0 - w * 0.5)));
    const sy = Math.max(0, Math.min(img.height - h, Math.round(y0 - h * 0.5)));
    ctx.drawImage(img, sx, sy, w, h, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let yellowPx = 0;
    const total = w * h;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // Bright yellow / amber soldier-fill signature
      if (r >= 130 && g >= 110 && (r - b) >= 55 && (g - b) >= 45 && Math.abs(r - g) <= 55) {
        yellowPx++;
      }
    }
    return +(yellowPx / Math.max(1, total)).toFixed(5);
  }, { dataUrl: `data:image/png;base64,${b64}`, x0: cx, y0: cy, w: boxW, h: boxH });
}

async function runStage36ViewportAudit(browser, url, width, height) {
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

  // Launch Bakhmut Polygon (/demo/) WITHOUT any manual reveal/просвет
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
    // Position ШТУРМ-1 down Street 1 at (2, 7) right across from ambush building (1, 6)
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 7;
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1; // North along Street 1 facing ambush building (1, 6)!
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
  await page.waitForTimeout(480);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2: PERSISTENT AMBUSH HEX-GRID & WINDOW CORNER BRACKETS IN /DEMO/
  // ═══════════════════════════════════════════════════════════════════════
  const ambushHexInitial = await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const r3d = window.__gzLoop.renderer.renderer3d;
    const hexTel = r3d.getAmbushHexTelemetry();
    const scTel = r3d.getSquadCamTelemetry();
    return {
      ambushHexBuildingsCount: hexTel.ambushHexBuildingsCount,
      ambushHexSegmentsCount: hexTel.ambushHexSegmentsCount,
      floatingObjectsCount: scTel.floatingObjectsCount,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });
  assert(ambushHexInitial.ambushHexBuildingsCount >= 1, `Expected >= 1 active ambush hex building at start without reveal, got ${JSON.stringify(ambushHexInitial)}`);
  assert(ambushHexInitial.ambushHexSegmentsCount > 0, `Expected ambushHexSegmentsCount > 0, got ${JSON.stringify(ambushHexInitial)}`);
  assert(ambushHexInitial.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${ambushHexInitial.floatingObjectsCount}`);

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage36_ambush_hex_buildings_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1A: ACTIVE-AP MOUSE SWEEP -> 0 CAMERA YAW DRIFT & 0 SOLDIER TURN
  // ═══════════════════════════════════════════════════════════════════════
  const initStaticCheck = await page.evaluate(async () => {
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const r3d = window.__gzLoop.renderer.renderer3d;
    const u1 = window.__gzLoop.state.units.find((u) => u && u.uid === 1);
    return {
      ap: u1?.ap ?? 0,
      camYaw: r3d._squadCam?.curForwardYaw ?? 0,
      bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
    };
  });
  assert(initStaticCheck.ap > 0, `Active AP sweep requires AP > 0, got ${initStaticCheck.ap}`);

  let maxMouseYawDriftRad = 0;
  let bodyHoverYawDriftRad = 0;
  const sweepPts = [
    [width * 0.50, height * 0.50],
    [width * 0.12, height * 0.42],
    [width * 0.88, height * 0.42],
    [width * 0.30, height * 0.65],
    [width * 0.70, height * 0.65],
    [width * 0.20, height * 0.25],
    [width * 0.80, height * 0.25],
    [width * 0.50, height * 0.55]
  ];
  for (const [mx, my] of sweepPts) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(100);
    const cur = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      return {
        camYaw: r3d._squadCam?.curForwardYaw ?? 0,
        bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
      };
    });
    maxMouseYawDriftRad = Math.max(maxMouseYawDriftRad, normAngleDiffRad(cur.camYaw, initStaticCheck.camYaw));
    bodyHoverYawDriftRad = Math.max(bodyHoverYawDriftRad, normAngleDiffRad(cur.bodyYaw, initStaticCheck.bodyYaw));
  }
  maxMouseYawDriftRad = +maxMouseYawDriftRad.toFixed(6);
  bodyHoverYawDriftRad = +bodyHoverYawDriftRad.toFixed(6);
  assert(maxMouseYawDriftRad <= 0.001, `Active-AP mouse sweep drifted SquadCam yaw: ${maxMouseYawDriftRad} rad`);
  assert(bodyHoverYawDriftRad <= 0.001, `Active-AP mouse sweep rotated 3D soldiers: ${bodyHoverYawDriftRad} rad`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1B: DEFEND (F) STRICTLY BY CAMERA GAZE ACROSS >= 2 Q/E DIRECTIONS
  // ═══════════════════════════════════════════════════════════════════════
  const defendDirChecks = [];
  // Direction 1: Rotate E once -> press F -> verify bodyYaw === camYaw (<= 0.01 rad)
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(420);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(260);
  const defDir1 = await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const u1 = loop.state.units.find((u) => u && u.uid === 1);
    const camYaw = r3d._squadCam?.curForwardYaw ?? 0;
    const bodyYaw = r3d._unitSquadBodyYaw?.get?.(1) ?? 0;
    const facingYaw = r3d._unitFacingYaw?.get?.(1) ?? 0;
    const tel = r3d.getSquadCamTelemetry();
    const soldMeanYaw = tel.squadSoldiersFacing?.meanYawRad ?? bodyYaw;
    return {
      dirLabel: 'after_E_1',
      entrenched: Boolean(u1?.entrenched),
      cardinalIdx: r3d._squadCam?.cardinalIdx ?? -1,
      camYaw: +camYaw.toFixed(5),
      bodyYaw: +bodyYaw.toFixed(5),
      facingYaw: +facingYaw.toFixed(5),
      soldMeanYaw: +soldMeanYaw.toFixed(5)
    };
  });
  defDir1.errRad = +Math.max(
    normAngleDiffRad(defDir1.bodyYaw, defDir1.camYaw),
    normAngleDiffRad(defDir1.facingYaw, defDir1.camYaw),
    normAngleDiffRad(defDir1.soldMeanYaw, defDir1.camYaw)
  ).toFixed(5);
  defendDirChecks.push(defDir1);
  assert(defDir1.entrenched && defDir1.errRad <= 0.01, `Defend dir 1 must match camera gaze (<= 0.01 rad): ${JSON.stringify(defDir1)}`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage36_defend_camera_facing_1920x1080.png'), type: 'png' });
  }

  // Cancel Defend (KeyF), rotate Q twice (opposite direction), press KeyF again!
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(180);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(380);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(420);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(260);
  const defDir2 = await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const u1 = loop.state.units.find((u) => u && u.uid === 1);
    const camYaw = r3d._squadCam?.curForwardYaw ?? 0;
    const bodyYaw = r3d._unitSquadBodyYaw?.get?.(1) ?? 0;
    const facingYaw = r3d._unitFacingYaw?.get?.(1) ?? 0;
    const tel = r3d.getSquadCamTelemetry();
    const soldMeanYaw = tel.squadSoldiersFacing?.meanYawRad ?? bodyYaw;
    return {
      dirLabel: 'after_Q_2',
      entrenched: Boolean(u1?.entrenched),
      cardinalIdx: r3d._squadCam?.cardinalIdx ?? -1,
      camYaw: +camYaw.toFixed(5),
      bodyYaw: +bodyYaw.toFixed(5),
      facingYaw: +facingYaw.toFixed(5),
      soldMeanYaw: +soldMeanYaw.toFixed(5)
    };
  });
  defDir2.errRad = +Math.max(
    normAngleDiffRad(defDir2.bodyYaw, defDir2.camYaw),
    normAngleDiffRad(defDir2.facingYaw, defDir2.camYaw),
    normAngleDiffRad(defDir2.soldMeanYaw, defDir2.camYaw)
  ).toFixed(5);
  defendDirChecks.push(defDir2);
  assert(defDir2.entrenched && defDir2.errRad <= 0.01, `Defend dir 2 must match camera gaze (<= 0.01 rad): ${JSON.stringify(defDir2)}`);
  assert(defDir1.cardinalIdx !== defDir2.cardinalIdx, `Expected 2 distinct cardinal directions for Defend check, got ${defDir1.cardinalIdx} & ${defDir2.cardinalIdx}`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3: AMBUSH HIT / SUPPRESSION -> ZERO YELLOW TINT + CLEAN VFX
  // ═══════════════════════════════════════════════════════════════════════
  // Cancel Defend, face North down Street 1 so ambush building (1, 6) & ШТУРМ-1 at (2, 7) are both framed cleanly!
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(160);
  const preHitCrop = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    u1.x = 2;
    u1.y = 7;
    u1.ap = 5;
    u1.entrenched = false;
    u1.suppressed = false;
    u1.status = 'combat_ready';
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
    const sp = r3d.projectTileToScreen(s, u1.x, u1.y, 0.32);
    return {
      sx: sp ? sp.x : window.innerWidth * 0.45,
      sy: sp ? sp.y : window.innerHeight * 0.72,
      ambushVfxBefore: r3d.getAmbushHexTelemetry().ambushVfxCount
    };
  });
  const beforeHitPng = await page.screenshot({ type: 'png' });
  const yellowRatioBefore = await measureSquadYellowRatio(page, beforeHitPng, preHitCrop.sx, preHitCrop.sy);

  // Trigger REAL ambush fire from garrison enemy at (1, 6) onto ШТУРМ-1 at (2, 7) + suppression + hit feedback!
  const ambushTriggerRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const ambusher = s.units.find((e) => e && e.alive && e.team === 'enemy' && e.x === 1 && e.y === 6);
    u1.suppressed = true;
    u1.status = 'suppressed';
    const fxRes = r3d.spawnIncomingFireFx3D(s, 1, 6, u1.x, u1.y, { heavy: false, durationMs: 100 });
    r3d.triggerUnitHitFeedback(u1.uid, { fromX: 1, fromY: 6, toX: u1.x, toY: u1.y, damage: 18, killed: false });
    loop.ui.updateHud(s, loop.uiState);
    // Advance ~6 frames (~100ms) right into active tracer/hit-impact/flinch window!
    let maxYellowCount = 0;
    let maxYellowBias = 0;
    for (let f = 0; f < 6; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const hTel = r3d.getAmbushHexTelemetry();
      const sTel = r3d.getSquadCamTelemetry();
      if (hTel.unitYellowTintCount > maxYellowCount) maxYellowCount = hTel.unitYellowTintCount;
      if (sTel.squadFiringYellowTintMax > maxYellowBias) maxYellowBias = sTel.squadFiringYellowTintMax;
    }
    const afterTel = r3d.getAmbushHexTelemetry();
    const scTel = r3d.getSquadCamTelemetry();
    return {
      ambusherFound: Boolean(ambusher),
      fxOk: Boolean(fxRes?.ok),
      fromWindow: Boolean(fxRes?.fromWindow),
      ambushVfxCount: afterTel.ambushVfxCount,
      unitYellowTintCount: maxYellowCount,
      unitYellowTintActive: afterTel.unitYellowTintActive,
      squadFiringYellowTintMax: +maxYellowBias.toFixed(4),
      flinchAnimCount: scTel.flinchAnimCount
    };
  });
  const duringHitPng = await page.screenshot({ type: 'png' });
  const yellowRatioDuring = await measureSquadYellowRatio(page, duringHitPng, preHitCrop.sx, preHitCrop.sy);
  const yellowPixelRatioDelta = +Math.abs(yellowRatioDuring - yellowRatioBefore).toFixed(5);

  if (SHOT_DIR && width === 1920) {
    fs.writeFileSync(path.join(SHOT_DIR, 'stage36_ambush_hit_no_yellow_1920x1080.png'), duringHitPng);
  }

  const ambushVfxTriggered = Boolean(ambushTriggerRes.fxOk && ambushTriggerRes.ambushVfxCount > preHitCrop.ambushVfxBefore);
  assert(ambushVfxTriggered, `Ambush VFX must trigger from building window: ${JSON.stringify(ambushTriggerRes)}`);
  assert(ambushTriggerRes.unitYellowTintCount === 0 && !ambushTriggerRes.unitYellowTintActive, `3D soldiers must have 0 yellow tint on ambush hit/suppression: ${JSON.stringify(ambushTriggerRes)}`);
  assert(yellowPixelRatioDelta <= 0.01, `Yellow pixel ratio delta in squad crop exceeded 0.01: before=${yellowRatioBefore}, during=${yellowRatioDuring}, delta=${yellowPixelRatioDelta}`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2B: NEUTRALIZING AMBUSH REMOVES HEX FROM BUILDING & RESTART RESTORES
  // ═══════════════════════════════════════════════════════════════════════
  const neutralizeAndRestart = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const beforeCnt = r3d.getAmbushHexTelemetry().ambushHexBuildingsCount;
    const amb1 = s.units.find((e) => e && e.alive && e.team === 'enemy' && e.x === 1 && e.y === 6);
    if (amb1) {
      amb1.hp = 0;
      amb1.alive = false;
    }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterNeutralizeCnt = r3d.getAmbushHexTelemetry().ambushHexBuildingsCount;

    // Restart match -> all ambush hex buildings must restore cleanly!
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
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterRestartTel = r3d.getAmbushHexTelemetry();
    const scEnd = r3d.getSquadCamTelemetry();
    return {
      beforeCnt,
      afterNeutralizeCnt,
      afterRestartCnt: afterRestartTel.ambushHexBuildingsCount,
      afterRestartSegs: afterRestartTel.ambushHexSegmentsCount,
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      floatingObjectsCount: Number(scEnd.floatingObjectsCount || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });
  assert(neutralizeAndRestart.afterNeutralizeCnt === neutralizeAndRestart.beforeCnt - 1, `Neutralizing 1 ambush building must decrement count by 1: ${JSON.stringify(neutralizeAndRestart)}`);
  assert(neutralizeAndRestart.afterRestartCnt === neutralizeAndRestart.beforeCnt && neutralizeAndRestart.afterRestartSegs > 0, `Restarting match must restore ambush hex highlights: ${JSON.stringify(neutralizeAndRestart)}`);
  assert(neutralizeAndRestart.idleArrows === 0, `idleArrows must be 0, got ${neutralizeAndRestart.idleArrows}`);
  assert(neutralizeAndRestart.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${neutralizeAndRestart.floatingObjectsCount}`);
  assert(neutralizeAndRestart.glError === 0, `glError must be 0, got ${neutralizeAndRestart.glError}`);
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
      bodyHoverYawDriftRad,
      defendDir1ErrRad: defDir1.errRad,
      defendDir2ErrRad: defDir2.errRad,
      defendMaxErrRad: Math.max(defDir1.errRad, defDir2.errRad),
      ambushHexBuildingsInitial: ambushHexInitial.ambushHexBuildingsCount,
      ambushHexSegmentsInitial: ambushHexInitial.ambushHexSegmentsCount,
      ambushHexAfterNeutralize: neutralizeAndRestart.afterNeutralizeCnt,
      ambushHexAfterRestart: neutralizeAndRestart.afterRestartCnt,
      unitYellowTintCount: ambushTriggerRes.unitYellowTintCount,
      yellowRatioBefore,
      yellowRatioDuring,
      yellowPixelRatioDelta,
      ambushVfxTriggered,
      ambushFromWindow: ambushTriggerRes.fromWindow,
      idleArrows: neutralizeAndRestart.idleArrows,
      floatingObjectsCount: neutralizeAndRestart.floatingObjectsCount,
      glError: neutralizeAndRestart.glError,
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
    const r1080 = await runStage36ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage36ViewportAudit(browser, url, 1280, 720);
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

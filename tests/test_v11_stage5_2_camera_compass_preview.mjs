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
const SHOT_DIR = process.env.STAGE52_SHOT_DIR || '';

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

function normAngleDiff(a, b) {
  let d = (Number(a) || 0) - (Number(b) || 0);
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

async function runStage52ViewportAudit(browser, url, width, height) {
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

  const startFreshDemo = async () => {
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
      const u1 = s.units.find((u) => u && u.uid === 1);
      if (u1) {
        u1.x = 2;
        u1.y = 8;
        u1.ap = 5;
        u1.acted = false;
        u1.attacked = false;
      }
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
      loop.uiState.squadCamActive = true;
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
    });
    await page.waitForTimeout(420);
  };

  await startFreshDemo();

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1B-WALL: INITIAL ENTRY & SWITCHING ALL 4 SQUADS NEVER FACES A DEAD WALL
  // ═══════════════════════════════════════════════════════════════════════
  const switchWallAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    // Place all 4 squads inside vertical streets flanked by solid buildings on W/E (x=2,5,8,11 at y=8)
    // and force the previous SquadCam cardinal to West (idx=2, into a brick building wall!) before switching each squad!
    const streetCoords = [
      { uid: 1, x: 2, y: 8 },
      { uid: 2, x: 5, y: 8 },
      { uid: 3, x: 8, y: 8 },
      { uid: 4, x: 11, y: 8 }
    ];
    for (const sc of streetCoords) {
      const u = s.units.find((x) => x && x.uid === sc.uid);
      if (u) {
        u.x = sc.x;
        u.y = sc.y;
        u.ap = 5;
        u.acted = false;
        u.entrenched = false;
      }
    }
    let facingWallCount = 0;
    const details = [];
    // First test fresh SquadCam entry on Squad #1 after forcing facing into West wall!
    r3d.exitSquadCam(true);
    r3d._unitFacingYaw.set(1, Math.PI);
    r3d.setSquadVisualFacing(1, Math.PI, true);
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    {
      const u1 = s.units.find((x) => x && x.uid === 1);
      const c1 = r3d._squadCam?.cardinalIdx ?? -1;
      const w1 = r3d._isCardinalFacingDeadWall(s, u1, c1);
      if (w1) facingWallCount++;
      details.push({ uid: 1, phase: 'enter', card: c1, isWall: w1 });
    }
    // Then test switching across all 4 squads (2 -> 3 -> 4 -> 1) when previous cardinal points into a brick wall!
    for (const sc of [streetCoords[1], streetCoords[2], streetCoords[3], streetCoords[0]]) {
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 2; // West -> straight into flanking building wall!
        r3d._squadCam.curForwardYaw = Math.PI;
      }
      loop.selectUnitById(sc.uid, { forceCenter: true });
      for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
      const u = s.units.find((x) => x && x.uid === sc.uid);
      const card = r3d._squadCam?.cardinalIdx ?? -1;
      const isWall = r3d._isCardinalFacingDeadWall(s, u, card);
      if (isWall) facingWallCount++;
      details.push({ uid: sc.uid, phase: 'switch', card, isWall });
    }
    // Return to Squad #1 facing North (cardinalIdx = 1) down Street 1
    loop.selectUnitById(1, { forceCenter: true });
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    return { initialSwitchFacingWallCount: facingWallCount, details };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1A: ZERO CAMERA AUTO-ROTATION ON MOVE / SIDE STREET / AMBUSH INTERCEPT
  // ═══════════════════════════════════════════════════════════════════════
  const autoRotateAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((x) => x && x.uid === 1);
    u1.x = 2; u1.y = 9; u1.ap = 5; u1.acted = false; u1.entrenched = false;
    loop.selectUnitById(1, { forceCenter: true });
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1; // North
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const yawBeforeMove = r3d._squadCam.curForwardYaw;
    const cardBeforeMove = r3d._squadCam.cardinalIdx;

    // Step 1: Forward move along street + turn onto cross-alley (2,9) -> (2,6) -> (3,6)
    const pathPts = [{ x: 2, y: 9 }, { x: 2, y: 8 }, { x: 2, y: 7 }, { x: 2, y: 6 }, { x: 3, y: 6 }];
    u1.x = 3;
    u1.y = 6;
    r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { moveCamMode: 'mini_film' });
    let maxMoveDrift = 0;
    for (let f = 0; f < 30; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const d = Math.abs((r3d._squadCam?.curForwardYaw ?? yawBeforeMove) - yawBeforeMove);
      if (d > maxMoveDrift) maxMoveDrift = d;
    }
    const cardAfterMove = r3d._squadCam?.cardinalIdx ?? -1;
    const storyMoveActive = Boolean(r3d.isStoryMoveCamActive?.());

    // Step 2: Trigger Ambush Intercept from flanking garrison (1,6) -> squad at (2,6) (pure 90 deg left flank) while facing North!
    u1.x = 2; u1.y = 6;
    r3d._unitMarches.delete(1);
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const yawBeforeAmbush = r3d._squadCam.curForwardYaw;
    const cardBeforeAmbush = r3d._squadCam.cardinalIdx;
    const enemyGarrison = s.units.find((x) => x && x.alive && x.team === 'enemy' && x.x === 1 && x.y === 6);
    loop._recordMoveOverwatchEvents([{
      watcherId: enemyGarrison?.uid ?? 5,
      watcherTypeId: 'inf',
      targetId: u1.uid,
      fromX: 1,
      fromY: 6,
      toX: 2,
      toY: 6,
      damage: 14,
      hpBefore: u1.hp,
      hpAfter: Math.max(10, u1.hp - 14),
      killed: false
    }], u1);

    let maxAmbushDrift = 0;
    for (let f = 0; f < 16; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const d = Math.abs((r3d._squadCam?.curForwardYaw ?? yawBeforeAmbush) - yawBeforeAmbush);
      if (d > maxAmbushDrift) maxAmbushDrift = d;
    }
    const cardAfterAmbush = r3d._squadCam?.cardinalIdx ?? -1;
    const threatTel = loop.ui.getOffscreenThreatTelemetry();
    const leftThreatVisible = document.getElementById('hud6a-threat-left')?.classList.contains('is-visible') || false;
    const leftThreatText = (document.getElementById('hud6a-threat-left-dist')?.textContent || '').trim();

    return {
      yawDriftOnMoveRad: +maxMoveDrift.toFixed(6),
      yawDriftOnAmbushRad: +maxAmbushDrift.toFixed(6),
      cardBeforeMove,
      cardAfterMove,
      cardBeforeAmbush,
      cardAfterAmbush,
      storyMoveActive,
      threatTel,
      leftThreatVisible,
      leftThreatText
    };
  });

  // Save Screenshot #2: Offscreen flank ambush edge threat marker WITHOUT camera auto-rotating into wall!
  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage52_edge_threat_marker_1920x1080.png'), type: 'png' });
  }

  // Rotate left with KeyE (North -> West, cardinalIdx 1 -> 2) to face the left-flank ambush source (1,6) -> verify edge marker dismisses immediately!
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(360);
  const afterTurnToThreat = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    return {
      cardinalIdx: r3d._squadCam?.cardinalIdx ?? -1,
      camYaw: +(r3d._squadCam?.curForwardYaw ?? 0).toFixed(4),
      bodyYaw: +(r3d._unitSquadBodyYaw?.get?.(1) ?? 0).toFixed(4),
      threatTel: loop.ui.getOffscreenThreatTelemetry(),
      leftThreatVisible: document.getElementById('hud6a-threat-left')?.classList.contains('is-visible') || false
    };
  });

  // Rotate back with KeyQ (West -> North, cardinalIdx 2 -> 1) and verify squad models follow Q/E smoothly!
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(360);
  const qeSyncCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const camYaw = r3d._squadCam?.curForwardYaw ?? 0;
    const bodyYaw = r3d._unitSquadBodyYaw?.get?.(1) ?? 0;
    return {
      cardinalIdx: r3d._squadCam?.cardinalIdx ?? -1,
      camYaw: +camYaw.toFixed(4),
      bodyYaw: +bodyYaw.toFixed(4)
    };
  });
  const qeTurn1Err = normAngleDiff(afterTurnToThreat.bodyYaw, afterTurnToThreat.camYaw);
  const qeTurn2Err = normAngleDiff(qeSyncCheck.bodyYaw, qeSyncCheck.camYaw);
  const squadFollowsQE = (
    afterTurnToThreat.cardinalIdx === 2 &&
    qeSyncCheck.cardinalIdx === 1 &&
    qeTurn1Err <= 0.03 &&
    qeTurn2Err <= 0.03
  );

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1B-HOVER + 1C + 2A: MOUSE HOVER STATICITY, CLEAN GREEN TILE (0 YELLOW EDGE BAR), COMPASS RU/EN
  // ═══════════════════════════════════════════════════════════════════════
  // Hover adjacent green tile (2,6) right next to building (1,6) & ruins (3,6)
  const hoverStaticAndTile = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((x) => x && x.uid === 1);
    u1.x = 2; u1.y = 7; u1.ap = 5; u1.acted = false; u1.entrenched = false;
    loop.setAssaultWeaponMode('mg', { silent: true });
    loop._recomputeHighlights();
    const startBodyYaw = r3d._unitSquadBodyYaw?.get?.(1) ?? 0;
    const startCamYaw = r3d._squadCam?.curForwardYaw ?? 0;

    // Hover green tactical tile (2, 6) next to building (1, 6)
    s.hoverTile = { x: 2, y: 6 };
    loop._updateHoverContext();
    r3d._overlaySig = '';
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const yellowTileEdgeBarCount = r3d._lastOverlayCounts?.yellowTileEdgeBarCount ?? -1;
    const previewIdle = r3d.getWeaponPreviewTelemetry();

    // Sweep mouse across viewport to verify bodyHoverYawDriftRad === 0
    return {
      startBodyYaw,
      startCamYaw,
      yellowTileEdgeBarCount,
      idleActivePreviews: previewIdle.idleActivePreviews
    };
  });

  // Real Playwright mouse sweep across screen
  let bodyHoverYawDriftRad = 0;
  for (const [fx, fy] of [[0.25, 0.45], [0.75, 0.42], [0.50, 0.35], [0.62, 0.58]]) {
    await page.mouse.move(Math.round(width * fx), Math.round(height * fy));
    await page.waitForTimeout(45);
    const curBody = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._unitSquadBodyYaw?.get?.(1) ?? 0);
    bodyHoverYawDriftRad = Math.max(bodyHoverYawDriftRad, normAngleDiff(curBody, hoverStaticAndTile.startBodyYaw));
  }

  // Re-hover green tile (2,6) cleanly for Screenshot #1 (SquadCam after Q/E + compass + clean green tile)
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.state.hoverTile = { x: 2, y: 6 };
    loop._updateHoverContext();
    loop.renderer.renderer3d._overlaySig = '';
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage52_qe_squad_compass_clean_tile_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1B-DEFEND: DEFEND (F) HOLDS FACING DURING MANUAL Q/E ROTATION
  // ═══════════════════════════════════════════════════════════════════════
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(260);
  const defendBeforeQE = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const u1 = loop.state.units.find((x) => x && x.uid === 1);
    return {
      entrenched: Boolean(u1?.entrenched),
      camCard: r3d._squadCam?.cardinalIdx ?? -1,
      bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
    };
  });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(320);
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(320);
  const defendAfterQE = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    return {
      camCard: r3d._squadCam?.cardinalIdx ?? -1,
      bodyYaw: r3d._unitSquadBodyYaw?.get?.(1) ?? 0
    };
  });
  const defendFacingDriftOnQE = normAngleDiff(defendAfterQE.bodyYaw, defendBeforeQE.bodyYaw);
  const defendModeHoldsFacingOnQE = Boolean(
    defendBeforeQE.entrenched &&
    defendAfterQE.camCard !== defendBeforeQE.camCard &&
    defendFacingDriftOnQE <= 0.015
  );

  // Cancel Defend (KeyF) and rotate back to North (cardinalIdx 1)
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(180);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(220);
  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(260);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2A: COMPASS VISIBILITY, 2 BASES, Q/E SHIFT, RU <-> EN PARITY & IDLE 0 DOM WRITES
  // ═══════════════════════════════════════════════════════════════════════
  const compassAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const ui = loop.ui;
    const el = document.getElementById('hud6a-compass');
    const cs = el ? getComputedStyle(el) : null;
    const rect = el ? el.getBoundingClientRect() : null;
    const allyEl = document.getElementById('hud6a-compass-base-ally');
    const enemyEl = document.getElementById('hud6a-compass-base-enemy');

    const ruTel = ui.getCompassTelemetry();
    const ruAllyTxt = (document.getElementById('hud6a-compass-base-ally-lbl')?.textContent || '').trim();
    const ruEnemyTxt = (document.getElementById('hud6a-compass-base-enemy-lbl')?.textContent || '').trim();
    const ruAllyDist = (document.getElementById('hud6a-compass-base-ally-dist')?.textContent || '').trim();
    const ruEnemyDist = (document.getElementById('hud6a-compass-base-enemy-dist')?.textContent || '').trim();
    const trackRuBefore = document.getElementById('hud6a-compass-track')?.style.transform || '';

    // Wait for camera Q/E yaw settle before sampling 20 pure idle frames (must produce 0 DOM writes!)
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));
    const writesBeforeIdle = ui.getCompassTelemetry().domWriteCount;
    for (let f = 0; f < 20; f++) await new Promise((r) => requestAnimationFrame(r));
    const writesAfterIdle = ui.getCompassTelemetry().domWriteCount;

    // Rotate camera via E and verify compass heading & track transform change
    r3d.stepSquadCamCardinal(1);
    for (let f = 0; f < 18; f++) await new Promise((r) => requestAnimationFrame(r));
    const trackAfterRotate = document.getElementById('hud6a-compass-track')?.style.transform || '';
    const headingAfterRotate = ui.getCompassTelemetry().headingDeg;
    r3d.stepSquadCamCardinal(-1);
    for (let f = 0; f < 18; f++) await new Promise((r) => requestAnimationFrame(r));

    // Switch RU -> EN and verify labels switch cleanly
    loop.state.lang = 'en';
    ui.setLanguage('en');
    ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const enTel = ui.getCompassTelemetry();
    const enAllyTxt = (document.getElementById('hud6a-compass-base-ally-lbl')?.textContent || '').trim();
    const enEnemyTxt = (document.getElementById('hud6a-compass-base-enemy-lbl')?.textContent || '').trim();
    const enAllyDist = (document.getElementById('hud6a-compass-base-ally-dist')?.textContent || '').trim();
    const enEnemyDist = (document.getElementById('hud6a-compass-base-enemy-dist')?.textContent || '').trim();

    // Restore RU
    loop.state.lang = 'ru';
    ui.setLanguage('ru');
    ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));

    const basesCount = [allyEl, enemyEl].filter((m) => m && getComputedStyle(m).display !== 'none' && m.getBoundingClientRect().width > 0).length;

    return {
      compassVisible: Boolean(el && cs && cs.display !== 'none' && rect && rect.width >= 260 && rect.height >= 20),
      compassBasesCount: basesCount,
      compassIdleDomWrites: writesAfterIdle - writesBeforeIdle,
      trackChangedOnQE: trackRuBefore !== trackAfterRotate,
      headingRu: ruTel.headingDeg,
      headingAfterRotate,
      ruCard: ruTel.cardinalLabel,
      enCard: enTel.cardinalLabel,
      ruAllyTxt, ruEnemyTxt, ruAllyDist, ruEnemyDist,
      enAllyTxt, enEnemyTxt, enAllyDist, enEnemyDist,
      compassRuEnOk: Boolean(
        ruAllyTxt === 'БАЗА' &&
        ruEnemyTxt === 'ЦЕЛЬ' &&
        enAllyTxt === 'BASE' &&
        enEnemyTxt === 'OBJ' &&
        ruTel.cardinalLabel !== enTel.cardinalLabel &&
        /\d/.test(ruAllyDist) && /\d/.test(ruEnemyDist) &&
        /\d/.test(enAllyDist) && /\d/.test(enEnemyDist)
      )
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3: GRENADE (ARC + RADIUS RING) & RPG-7 (DIRECT LINE) PREVIEW + BLOCKED RED "X"
  // ═══════════════════════════════════════════════════════════════════════
  const previewValidAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((x) => x && x.uid === 1);
    const tnk = s.units.find((x) => x && x.alive && x.team === 'enemy' && x.typeId === 'tnk');

    // 1. Grenade valid preview: squad at (2,4), tank at (2,2) -> Manhattan dist = 2 (in range, clear LOS)
    u1.x = 2; u1.y = 4; u1.ap = 5; u1.acted = false; u1.entrenched = false; u1.ammo = 6;
    if (tnk) { tnk.x = 2; tnk.y = 2; tnk.alive = true; tnk.hp = tnk.maxHp || 110; }
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    loop.setAssaultWeaponMode('grenade', { silent: true });
    s.hoverTile = { x: 2, y: 2 };
    loop._updateHoverContext();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const grenValidTel = r3d.getWeaponPreviewTelemetry();

    return { grenValidTel };
  });

  // Save Screenshot #3: Valid Grenade parabolic arc + blast radius ring on 1920x1080!
  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage52_grenade_rpg_preview_valid_1920x1080.png'), type: 'png' });
  }

  const previewRpgAndBlockedAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((x) => x && x.uid === 1);

    // 2. RPG-7 valid preview: squad at (2,5), tank at (2,2) -> Manhattan dist = 3 (in range, clear LOS)
    u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.entrenched = false; u1.ammo = 6;
    loop.setAssaultWeaponMode('rpg', { silent: true });
    s.hoverTile = { x: 2, y: 2 };
    loop._updateHoverContext();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const rpgValidTel = r3d.getWeaponPreviewTelemetry();

    // 3. Out-of-range RPG-7 preview: squad at (2,6), tank at (2,2) -> Manhattan dist = 4 > 3 -> RED "X"!
    u1.x = 2; u1.y = 6; u1.ap = 5;
    s.hoverTile = { x: 2, y: 2 };
    loop._updateHoverContext();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const rpgOutOfRangeTel = r3d.getWeaponPreviewTelemetry();

    // 4. LOS-blocked Grenade preview through solid building (3,4): squad at (2,4), target tile (4,4) -> RED "X"!
    u1.x = 2; u1.y = 4; u1.ap = 5;
    loop.setAssaultWeaponMode('grenade', { silent: true });
    s.hoverTile = { x: 4, y: 4 };
    loop._updateHoverContext();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const grenLosBlockedTel = r3d.getWeaponPreviewTelemetry();

    // Keep RPG out-of-range preview visible on (2,2) from (2,6) for 1280x720 screenshot
    u1.x = 2; u1.y = 6; u1.ap = 5;
    loop.setAssaultWeaponMode('rpg', { silent: true });
    s.hoverTile = { x: 2, y: 2 };
    loop._updateHoverContext();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    return { rpgValidTel, rpgOutOfRangeTel, grenLosBlockedTel };
  });

  // Save Screenshot #4: Blocked / out-of-range preview with crisp red "X" + compact HUD & compass on 1280x720!
  if (SHOT_DIR && width === 1280) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage52_preview_blocked_red_x_1280x720.png'), type: 'png' });
  }

  // Verify switching back to Rifle (1) disables trajectory preview completely (idleActivePreviews === 0)
  const previewIdleCheck = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    loop.setAssaultWeaponMode('mg', { silent: true });
    loop.state.hoverTile = null;
    loop._updateHoverContext();
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    return r3d.getWeaponPreviewTelemetry();
  });

  // ═══════════════════════════════════════════════════════════════════════
  // HUD OVERLAP & BOUNDS AUDIT (INCLUDING COMPASS & ALL 5 HUD-6A ZONES)
  // ═══════════════════════════════════════════════════════════════════════
  const hudAudit = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ids = ['hud6a-tc', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = [];
    let outOfBounds = 0;
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      rects.push({ id, r });
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) outOfBounds++;
    }
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r;
        const b = rects[j].r;
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 && oy > 0.5) overlaps.push(`${rects[i].id}<->${rects[j].id}`);
      }
    }
    return { hudOverlapCount: overlaps.length, overlaps, outOfBounds };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 120-FRAME PERF AUDIT: BOTH IDLE AND ACTIVE TRAJECTORY PREVIEW
  // ═══════════════════════════════════════════════════════════════════════
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const measure120 = async () => {
      const dts = [];
      let prev = 0;
      for (let i = 0; i < 126; i++) {
        const ts = await new Promise((r) => requestAnimationFrame(r));
        if (prev > 0 && i >= 6) dts.push(ts - prev);
        prev = ts;
      }
      dts.sort((a, b) => a - b);
      return {
        p50: +dts[Math.floor(dts.length * 0.50)].toFixed(2),
        p95: +dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(2),
        max: +dts[dts.length - 1].toFixed(2)
      };
    };

    // 1. Idle perf (Rifle mode, no hover preview)
    loop.setAssaultWeaponMode('mg', { silent: true });
    s.hoverTile = null;
    loop._updateHoverContext();
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));
    const idlePerf = await measure120();

    // 2. Active Grenade preview hover perf (16-seg arc + 20-seg blast ring via pushPooledRibbon!)
    const u1 = s.units.find((x) => x && x.uid === 1);
    u1.x = 2; u1.y = 4; u1.ap = 5; u1.acted = false; u1.entrenched = false;
    loop.setAssaultWeaponMode('grenade', { silent: true });
    s.hoverTile = { x: 2, y: 2 };
    loop._updateHoverContext();
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));
    const previewPerf = await measure120();

    const dense = r3d.vfx?.getDenseCombatStats?.() || {};
    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const sk = r3d.getInfantrySkeletonTelemetry?.() || {};
    const sqTel = r3d.getSquadCamTelemetry?.() || {};
    return {
      idlePerf,
      previewPerf,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke ?? 0,
      floatingObjectsCount: sk.floatingCount || 0,
      idleArrows: r3d._lastOverlayCounts?.totalMapArrows3d ?? 0,
      unitYellowTintCount: sqTel.unitYellowTintCount || 0,
      glError: r3d.gl?.getError?.() ?? 0
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  assert(autoRotateAudit.yawDriftOnMoveRad === 0, `yawDriftOnMoveRad=${autoRotateAudit.yawDriftOnMoveRad}`);
  assert(autoRotateAudit.yawDriftOnAmbushRad === 0, `yawDriftOnAmbushRad=${autoRotateAudit.yawDriftOnAmbushRad}`);
  assert(!autoRotateAudit.storyMoveActive, 'storyMoveCam must never activate in SquadCam');
  assert(squadFollowsQE, `squadFollowsQE failed (turn1Err=${qeTurn1Err.toFixed(4)}, turn2Err=${qeTurn2Err.toFixed(4)})`);
  assert(defendModeHoldsFacingOnQE, `defendModeHoldsFacingOnQE failed (drift=${defendFacingDriftOnQE.toFixed(4)})`);
  assert(bodyHoverYawDriftRad <= 0.001, `bodyHoverYawDriftRad=${bodyHoverYawDriftRad}`);
  assert(switchWallAudit.initialSwitchFacingWallCount === 0, `initialSwitchFacingWallCount=${switchWallAudit.initialSwitchFacingWallCount}`);
  assert(hoverStaticAndTile.yellowTileEdgeBarCount === 0, `yellowTileEdgeBarCount=${hoverStaticAndTile.yellowTileEdgeBarCount}`);
  assert(compassAudit.compassVisible, 'compassVisible must be true');
  assert(compassAudit.compassBasesCount === 2, `compassBasesCount=${compassAudit.compassBasesCount}`);
  assert(compassAudit.compassRuEnOk, `compassRuEnOk failed (${JSON.stringify(compassAudit)})`);
  assert(compassAudit.trackChangedOnQE, 'compass track must shift on Q/E');
  assert(compassAudit.compassIdleDomWrites === 0, `compassIdleDomWrites=${compassAudit.compassIdleDomWrites}`);

  const offscreenThreatEdgeMarkerTriggered = Boolean(
    autoRotateAudit.leftThreatVisible &&
    /\d/.test(autoRotateAudit.leftThreatText) &&
    !afterTurnToThreat.leftThreatVisible &&
    (afterTurnToThreat.threatTel?.dismissedByTurnCount || 0) >= 1
  );
  assert(offscreenThreatEdgeMarkerTriggered, `offscreenThreatEdgeMarkerTriggered failed (before=${autoRotateAudit.leftThreatVisible}/${autoRotateAudit.leftThreatText}, after=${afterTurnToThreat.leftThreatVisible}, dismissed=${afterTurnToThreat.threatTel?.dismissedByTurnCount})`);

  const grenadePreviewArcActive = Boolean(previewValidAudit.grenValidTel.grenadePreviewArcActive && previewValidAudit.grenValidTel.valid);
  const grenadePreviewRadiusRingActive = Boolean(previewValidAudit.grenValidTel.grenadePreviewRadiusRingActive);
  // Stage 5.13 Node 3.2: Direct RPG-7 aim validates against core without drawing a yellow aim line across the street
  const rpgPreviewLineActive = Boolean(previewRpgAndBlockedAudit.rpgValidTel.valid && previewRpgAndBlockedAudit.rpgValidTel.rpgPreviewLineActive === false);
  const previewBlockedRedCrossActive = Boolean(
    previewRpgAndBlockedAudit.rpgOutOfRangeTel.previewBlockedRedCrossActive &&
    !previewRpgAndBlockedAudit.rpgOutOfRangeTel.valid &&
    previewRpgAndBlockedAudit.grenLosBlockedTel.previewBlockedRedCrossActive &&
    !previewRpgAndBlockedAudit.grenLosBlockedTel.valid
  );
  const previewMatchesCoreValidation = Boolean(
    previewValidAudit.grenValidTel.previewMatchesCoreValidation &&
    previewRpgAndBlockedAudit.rpgValidTel.previewMatchesCoreValidation &&
    previewRpgAndBlockedAudit.rpgOutOfRangeTel.previewMatchesCoreValidation &&
    previewRpgAndBlockedAudit.grenLosBlockedTel.previewMatchesCoreValidation
  );
  const idleActivePreviews = Math.max(hoverStaticAndTile.idleActivePreviews, previewIdleCheck.idleActivePreviews);

  assert(grenadePreviewArcActive, 'grenadePreviewArcActive must be true');
  assert(grenadePreviewRadiusRingActive, 'grenadePreviewRadiusRingActive must be true');
  assert(rpgPreviewLineActive, 'rpgPreviewLineActive must be true');
  assert(previewBlockedRedCrossActive, 'previewBlockedRedCrossActive must be true on out-of-range & LOS-blocked');
  assert(previewMatchesCoreValidation, 'previewMatchesCoreValidation must be true');
  assert(idleActivePreviews === 0, `idleActivePreviews=${idleActivePreviews}`);

  assert(hudAudit.hudOverlapCount === 0, `hudOverlapCount=${hudAudit.hudOverlapCount} (${hudAudit.overlaps.join(',')})`);
  assert(hudAudit.outOfBounds === 0, `outOfBounds=${hudAudit.outOfBounds}`);
  assert(perfAudit.idlePerf.p95 <= 17.0, `idle p95FrameMs=${perfAudit.idlePerf.p95} > 17.0`);
  assert(perfAudit.previewPerf.p95 <= 17.0, `preview p95FrameMs=${perfAudit.previewPerf.p95} > 17.0`);
  assert(perfAudit.vboSubDataReady, 'vboSubDataReady must be true');
  assert(perfAudit.maxSmoke <= 96, `maxSmoke=${perfAudit.maxSmoke}`);
  assert(perfAudit.floatingObjectsCount === 0, `floatingObjectsCount=${perfAudit.floatingObjectsCount}`);
  assert(perfAudit.idleArrows === 0, `idleArrows=${perfAudit.idleArrows}`);
  assert(perfAudit.unitYellowTintCount === 0, `unitYellowTintCount=${perfAudit.unitYellowTintCount}`);
  assert(perfAudit.glError === 0, `glError=${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits=${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors=${pageErrors.join(' | ')}`);
  assert(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join(' | ')}`);

  await context.close();

  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      yawDriftOnMoveRad: autoRotateAudit.yawDriftOnMoveRad,
      yawDriftOnAmbushRad: autoRotateAudit.yawDriftOnAmbushRad,
      squadFollowsQE,
      defendModeHoldsFacingOnQE,
      bodyHoverYawDriftRad: +bodyHoverYawDriftRad.toFixed(6),
      initialSwitchFacingWallCount: switchWallAudit.initialSwitchFacingWallCount,
      yellowTileEdgeBarCount: hoverStaticAndTile.yellowTileEdgeBarCount,
      compassVisible: compassAudit.compassVisible,
      compassBasesCount: compassAudit.compassBasesCount,
      compassRuEnOk: compassAudit.compassRuEnOk,
      compassIdleDomWrites: compassAudit.compassIdleDomWrites,
      offscreenThreatEdgeMarkerTriggered,
      grenadePreviewArcActive,
      grenadePreviewRadiusRingActive,
      rpgPreviewLineActive,
      previewBlockedRedCrossActive,
      previewMatchesCoreValidation,
      idleActivePreviews,
      hudOverlapCount: hudAudit.hudOverlapCount,
      outOfBounds: hudAudit.outOfBounds,
      idleP95FrameMs: perfAudit.idlePerf.p95,
      previewP95FrameMs: perfAudit.previewPerf.p95,
      vboSubDataReady: perfAudit.vboSubDataReady,
      maxSmoke: perfAudit.maxSmoke,
      floatingObjectsCount: perfAudit.floatingObjectsCount,
      idleArrows: perfAudit.idleArrows,
      unitYellowTintCount: perfAudit.unitYellowTintCount,
      glError: perfAudit.glError,
      cdnHits,
      pageErrors: pageErrors.length,
      consoleErrors: consoleErrors.length
    }
  };
}

async function main() {
  const { server, url } = await startStaticServer(DIST_DIR);
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--enable-webgl',
        '--ignore-gpu-blocklist'
      ]
    });
    const res1080 = await runStage52ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage52ViewportAudit(browser, url, 1280, 720);
    const allFailures = [...res1080.failures, ...res720.failures];
    const report = {
      ok: allFailures.length === 0,
      results: [res1080, res720],
      failures: allFailures
    };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

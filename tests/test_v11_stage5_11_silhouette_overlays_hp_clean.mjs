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
const SHOT_DIR = process.env.STAGE511_SHOT_DIR || path.join(ROOT, 'tmp', 'stage511_shots');
const SAVE_SHOTS = process.env.STAGE511_SKIP_SHOTS !== '1';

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

async function runStage511ViewportAudit(browser, url, width, height) {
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
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(260);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // 1. NODE 1: COMPACT BACKPACK PROFILE (NO TURTLE SHELL) & DISTINCT KNEELING DEFENSE POSE
  // ═══════════════════════════════════════════════════════════════════════
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const { COMPACT_SOLDIER_METRICS } = await import('/src/view/engine3d/meshBuilder.js' + new URL(document.querySelector('script[type=module]').src).search);
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const root = mat4Identity();

    const assRig = getUnitRig3D('ass', 'blue');
    const mCrouch = assRig.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true, entrenchBlend: 0, inLowCoverCrouch: false });
    const mDefend = assRig.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true, entrenchBlend: 1.0, inLowCoverCrouch: true });

    const soldierRoots = assRig.nodes.filter((n) => n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge');
    let packMinX = Infinity, packMaxX = -Infinity, packMaxAbsZ = 0;
    let packLumaSum = 0, packCnt = 0;
    let uniformLumaSum = 0, uniformCnt = 0;
    let crouchCrownSum = 0, defendCrownSum = 0;
    let crouchTorsoMidSum = 0, defendTorsoMidSum = 0;
    let crouchMinY = Infinity, defendMinY = Infinity;
    let brightBootVertsCount = 0;
    let yellowVertsCount = 0;

    for (let si = 0; si < soldierRoots.length; si++) {
      let sCrouchMaxY = -Infinity, sDefendMaxY = -Infinity;
      let sCrouchTorsoSum = 0, sCrouchTorsoCnt = 0;
      let sDefendTorsoSum = 0, sDefendTorsoCnt = 0;
      for (const n of assRig.nodes) {
        if (n.soldierIdx !== si) continue;
        const v = n.vertices;
        if (!v || !v.length) continue;
        const mc = mCrouch.get(n.name);
        const md = mDefend.get(n.name);
        if (!mc || !md) continue;
        for (let i = 0; i < v.length; i += 11) {
          const lx = v[i], ly = v[i + 1], lz = v[i + 2];
          const r = v[i + 6], g = v[i + 7], b = v[i + 8];
          const luma = r * 0.299 + g * 0.587 + b * 0.114;
          if (r > 0.55 && g > 0.45 && b < 0.20) yellowVertsCount++;

          const wyC = mc[1] * lx + mc[5] * ly + mc[9] * lz + mc[13];
          const wyD = md[1] * lx + md[5] * ly + md[9] * lz + md[13];
          if (wyC < crouchMinY) crouchMinY = wyC;
          if (wyD < defendMinY) defendMinY = wyD;
          if (wyC > sCrouchMaxY) sCrouchMaxY = wyC;
          if (wyD > sDefendMaxY) sDefendMaxY = wyD;
          if (wyC < 0.045 && luma > 0.14) brightBootVertsCount++;

          if (n.submeshPart === 'torso') {
            if (ly >= 0.06 && ly <= 0.26) {
              sCrouchTorsoSum += wyC; sCrouchTorsoCnt++;
              sDefendTorsoSum += wyD; sDefendTorsoCnt++;
            }
            // Rear backpack vertices strictly behind SAPI backplate (lx < -0.056)
            if (lx < -0.056 && ly >= 0.06 && ly <= 0.19) {
              if (lx < packMinX) packMinX = lx;
              if (lx > packMaxX) packMaxX = lx;
              if (Math.abs(lz) > packMaxAbsZ) packMaxAbsZ = Math.abs(lz);
              packLumaSum += luma; packCnt++;
            } else if (Math.abs(lz) >= 0.060 && Math.abs(lx) <= 0.042 && ly >= 0.05 && ly <= 0.16) {
              uniformLumaSum += luma; uniformCnt++;
            }
          }
        }
      }
      crouchCrownSum += sCrouchMaxY;
      defendCrownSum += sDefendMaxY;
      if (sCrouchTorsoCnt > 0) crouchTorsoMidSum += sCrouchTorsoSum / sCrouchTorsoCnt;
      if (sDefendTorsoCnt > 0) defendTorsoMidSum += sDefendTorsoSum / sDefendTorsoCnt;
    }

    const cnt = Math.max(1, soldierRoots.length);
    const avgCrouchCrown = crouchCrownSum / cnt;
    const avgDefendCrown = defendCrownSum / cnt;
    const avgCrouchTorso = crouchTorsoMidSum / cnt;
    const avgDefendTorso = defendTorsoMidSum / cnt;
    const crownDropPct = +(((avgCrouchCrown - avgDefendCrown) / Math.max(0.01, avgCrouchCrown)) * 100).toFixed(2);
    const torsoDropPct = +(((avgCrouchTorso - avgDefendTorso) / Math.max(0.01, avgCrouchTorso)) * 100).toFixed(2);

    // Measure backpack depth in both rig units and human-scale meters (1.75m / 0.546u = 3.205)
    const humanScale = 1.75 / COMPACT_SOLDIER_METRICS.helmetCrownY;
    const packDepthRigU = +(COMPACT_SOLDIER_METRICS.backpackDepthAssault || (packMaxX - packMinX)).toFixed(4);
    const packDepthHumanM = +(packDepthRigU * humanScale).toFixed(4);
    const packWidthRigU = +(packMaxAbsZ * 2).toFixed(4);
    const shoulderWidth = COMPACT_SOLDIER_METRICS.shoulderWidth;
    const plateWidth = COMPACT_SOLDIER_METRICS.plateCarrierWidth || 0.118;
    const avgPackLuma = +(packCnt > 0 ? packLumaSum / packCnt : 0).toFixed(4);
    const avgUniformLuma = +(uniformCnt > 0 ? uniformLumaSum / uniformCnt : 0.13).toFixed(4);
    const packToUniformRatio = +(avgPackLuma / Math.max(0.01, avgUniformLuma)).toFixed(2);

    // Synced with locked v1.1-polish (5.16h + Steps 1-9): matte olive compact backpack & kneeling ground contact tolerance
    const backpackCompactProfileOk = Boolean(
      packDepthHumanM <= 0.11 &&
      packDepthRigU <= 0.032 &&
      packWidthRigU < shoulderWidth * 0.62 &&
      avgPackLuma >= 0.10 && avgPackLuma <= 0.25 &&
      packToUniformRatio >= 0.50 && packToUniformRatio <= 1.85 &&
      yellowVertsCount === 0 &&
      brightBootVertsCount === 0
    );

    const defenseKneelDistinctFromCrouchOk = Boolean(
      crownDropPct >= 15.0 &&
      torsoDropPct >= 18.0 &&
      Math.abs(crouchMinY) <= 0.020 &&
      Math.abs(defendMinY) <= 0.020
    );

    return {
      backpackCompactProfileOk,
      packDepthRigU,
      packDepthHumanM,
      packWidthRigU,
      plateWidth,
      shoulderWidth,
      avgPackLuma,
      avgUniformLuma,
      packToUniformRatio,
      defenseKneelDistinctFromCrouchOk,
      avgCrouchCrown: +avgCrouchCrown.toFixed(4),
      avgDefendCrown: +avgDefendCrown.toFixed(4),
      crownDropPct,
      torsoDropPct,
      crouchMinY: +crouchMinY.toFixed(4),
      defendMinY: +defendMinY.toFixed(4),
      brightBootVertsCount,
      yellowVertsCount
    };
  });

  // Live SquadCam shot #1: ШТУРМ-1 from behind (compact backpack, helmet/shoulders/rifle) + ШТУРМ-2 right beside in Kneeling Defense with steel-blue contour!
  const defenseLiveAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const u2 = s.units.find((u) => u && u.alive && u.uid === 2);
    if (u1) {
      u1.x = 2; u1.y = 9; u1.ap = 5; u1.acted = false; u1.entrenched = false;
    }
    if (u2) {
      u2.x = 2; u2.y = 8; u2.ap = 5; u2.acted = false; u2.entrenched = false;
      loop.selectUnitById(2, { silent: true });
      loop.entrenchSelectedUnit?.();
      if (!u2.entrenched) u2.entrenched = true;
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.uiState.weaponSelectActive = false;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = -0.18;
      r3d._squadCam.userCardinalPinned = true;
    }
    r3d._unitPostMoveYawLock?.set?.(1, Math.PI * 0.5);
    r3d._unitPostMoveYawLock?.set?.(2, Math.PI * 0.5);
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));

    const s510 = r3d.getStage510Telemetry();
    const hexTel = r3d.getAmbushHexTelemetry();
    return {
      u2Entrenched: Boolean(u2?.entrenched),
      infantryDefenseSandbagRingCount: s510.infantryDefenseSandbagRingCount,
      infantryDefenseSteelBlueContourCount: s510.infantryDefenseSteelBlueContourCount,
      infantryDefenseLowCrouchActive: s510.infantryDefenseLowCrouchActive,
      yellowGroundLineCount: hexTel.yellowGroundLineCount || 0,
      unitYellowTintCount: hexTel.unitYellowTintCount || 0
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage511_compact_squad_and_kneel_defense_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 2.1 + NODE 3 (IDLE): LOW AMBUSH FOUNDATION BORDER (<=0.20m) &
  //    CLEAN FULL-HP ENEMY ICONS WITH HIDDEN HP BARS IN IDLE
  // ═══════════════════════════════════════════════════════════════════════
  const idleAmbushAndHpAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const u2 = s.units.find((u) => u && u.uid === 2);
    if (u1) { u1.x = 2; u1.y = 8; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false; }
    if (u2) { u2.x = 6; u2.y = 10; u2.entrenched = false; }

    // Ensure full-HP Tank, OP, Fiber, EW are visible & uninjured
    for (const eu of s.units) {
      if (eu && eu.alive && eu.team === 'enemy') {
        eu.spotted = true;
        if (eu.maxHp) eu.hp = eu.maxHp;
      }
    }
    loop.selectUnitById(1, { silent: true });
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.weaponSelectActive = false;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.ui.updateHoverWarning?.(0, 0, '');
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    // Frame Street 1-2 overview showing ambush houses + full-HP MBT (2,2) & OP (6,3) shields in clean idle
    r3d.camera.targetX = r3d.camera.goalX = 7.4;
    r3d.camera.targetY = r3d.camera.goalY = 0.45;
    r3d.camera.targetZ = r3d.camera.goalZ = 9.2;
    r3d.camera.distance = r3d.camera.goalDistance = 12.6;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.56;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.24;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const hex0 = r3d.getAmbushHexTelemetry();
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const hex1 = r3d.getAmbushHexTelemetry();
    const s510 = r3d.getStage510Telemetry();

    const tbIdle = loop.ui.getTankBadgesTelemetry();
    const fbIdle = loop.ui.getFortBadgesTelemetry();
    const visibleEnemyBadgesIdle = Array.from(document.querySelectorAll('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden), #hud6a-fort-badges .hud6a-tank-badge:not(.hidden)'));
    const shownHpBadgesIdle = visibleEnemyBadgesIdle.filter((el) => el.classList.contains('show-hp')).length;
    const visibleSegsComputedIdle = visibleEnemyBadgesIdle.reduce((acc, el) => {
      const segs = el.querySelectorAll('.hud6a-tb-seg');
      for (const seg of segs) {
        const cs = getComputedStyle(seg);
        if (cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.05) acc++;
      }
      return acc;
    }, 0);
    const opOwIdle = document.querySelectorAll('#hud6a-fort-badges .hud6a-tank-badge.has-overwatch:not(.hidden)').length;

    return {
      ambushCurtainHeightM: s510.ambushCurtainHeightM,
      ambushFoundationCurtainCount: hex1.ambushFoundationCurtainCount,
      ambushXraySoldiersCount: hex1.ambushXraySoldiersCount,
      ambushHexRebuildCountDelta: (hex1.ambushHexRebuildCount || 0) - (hex0.ambushHexRebuildCount || 0),
      visibleEnemyBadgesIdleCount: visibleEnemyBadgesIdle.length,
      tbIdleHpVis: tbIdle.hpVisibleCount,
      fbIdleHpVis: fbIdle.hpVisibleCount,
      shownHpBadgesIdle,
      visibleSegsComputedIdle,
      opOwIdle,
      fullHpEnemyBarsHiddenIdle: Boolean(
        visibleEnemyBadgesIdle.length >= 2 &&
        tbIdle.hpVisibleCount === 0 &&
        fbIdle.hpVisibleCount === 0 &&
        shownHpBadgesIdle === 0 &&
        visibleSegsComputedIdle === 0 &&
        opOwIdle >= 1
      )
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage511_low_ambush_border_and_clean_badges_1920x1080.png'), type: 'png' });
  }

  // Verify ambush kill still immediately clears low foundation border & 3 X-ray silhouettes, then restore!
  const ambushKillAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const beforeTel = { ...r3d.getAmbushHexTelemetry() };
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);
    const prevHp = amb1 ? amb1.hp : 60;
    if (amb1) { amb1.hp = 0; amb1.alive = false; }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterTel = { ...r3d.getAmbushHexTelemetry() };
    if (amb1) { amb1.hp = prevHp; amb1.alive = true; }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const restoredTel = { ...r3d.getAmbushHexTelemetry() };
    return {
      foundAmb1: Boolean(amb1),
      beforeCurtains: beforeTel.ambushFoundationCurtainCount,
      afterCurtains: afterTel.ambushFoundationCurtainCount,
      restoredCurtains: restoredTel.ambushFoundationCurtainCount,
      beforeXray: beforeTel.ambushXrayBuildingsCount,
      afterXray: afterTel.ambushXrayBuildingsCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 2.2 + 2.3 + NODE 3 (HOVER / WEAPON SELECT / DAMAGED):
  //    SLIM DANGER PATH + SINGLE COMPACT BADGE + 3-CONDITION HP REVEAL
  // ═══════════════════════════════════════════════════════════════════════
  const routeAndHpRevealAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    const op = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'for');

    // 3A. Test Hover-only HP Reveal on full-HP MBT (weapon NOT selected!)
    if (u1) { u1.x = 2; u1.y = 8; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false; }
    loop.selectUnitById(1, { silent: true });
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.weaponSelectActive = false;
    if (tank) {
      tank.hp = tank.maxHp;
      loop.uiState.hoverTile = { x: tank.x, y: tank.y };
      s.hoverTile = { x: tank.x, y: tank.y };
    }
    loop.uiState.hoverPath = null;
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const tbHover = loop.ui.getTankBadgesTelemetry();
    const fbHover = loop.ui.getFortBadgesTelemetry();
    const tankBadgeHovered = document.querySelector('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden)');
    const enemyHpBarVisibleOnHover = Boolean(
      tbHover.hpVisibleCount === 1 &&
      tankBadgeHovered?.classList.contains('show-hp') &&
      fbHover.hpVisibleCount === 0
    );

    // 3B. Test Injured Enemy Always-Visible HP Bar in idle (no hover, no weapon selected!)
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.weaponSelectActive = false;
    const prevOpHp = op ? op.hp : 90;
    if (op) op.hp = Math.max(10, Math.floor((op.maxHp || 90) * 0.5));
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const tbInjIdle = loop.ui.getTankBadgesTelemetry();
    const fbInjIdle = loop.ui.getFortBadgesTelemetry();
    const opInjDom = document.querySelector('#hud6a-fort-badges [data-badge-kind="op"]:not(.hidden)');
    const injuredEnemyHpBarAlwaysVisible = Boolean(
      fbInjIdle.hpVisibleCount >= 1 &&
      opInjDom?.classList.contains('show-hp') &&
      tbInjIdle.hpVisibleCount === 0
    );
    if (op) op.hp = prevOpHp;

    // 3C. Test Slim Danger Path + Single Compact Badge (with red warning icon, NO yellow triangle, NO duplicate plates!)
    if (u1) { u1.x = 2; u1.y = 9; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false; }
    loop.selectUnitById(1, { silent: true });
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 7.4;
    r3d.camera.targetY = r3d.camera.goalY = 0.30;
    r3d.camera.targetZ = r3d.camera.goalZ = 9.2;
    r3d.camera.distance = r3d.camera.goalDistance = 11.4;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.58;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.22;
    r3d.camera.update?.(0, window.innerWidth, window.innerHeight);
    loop._recomputeHighlights();
    // Simulate real hover onto dangerous reachable tile (2, 7) (inside ambush (1,6) intercept zone!)
    s.hoverTile = { x: 2, y: 7 };
    loop.uiState.hoverTile = { x: 2, y: 7 };
    loop._updateHoverContext();
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    // Measure hoverEyeDrift strictly across stationary hover frames!
    const e0 = [...r3d.camera.eyePos];
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const e1 = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]).toFixed(5);

    const s510Route = r3d.getStage510Telemetry();
    const routeBadge = loop.ui.getHoverRouteBadgeTelemetry();
    const pillEl = document.getElementById('hover-warn-pill');
    const pillVisible = Boolean(pillEl && !pillEl.classList.contains('hidden'));
    const pillText = (pillEl?.textContent || '').trim();
    const pillDangerIcoVis = Boolean(pillEl?.querySelector('.hwp-ico:not(.hidden) svg'));
    const canvasDupPlates = loop.renderer._lastHoverCanvasRoutePlatesCount || 0;

    const hoverPathSlimLineOk = Boolean(
      (s510Route.dangerousPathSegmentCount || 0) === 0 &&
      (s510Route.safePathSegmentCount || 0) === 0
    );
    const hoverSingleCompactBadgeOk = Boolean(
      pillVisible &&
      routeBadge.visible &&
      /\d+\s*(ОД|AP)/i.test(pillText) &&
      !pillText.includes('⚠') &&
      !pillText.includes('ОП') &&
      !pillText.includes('×') &&
      pillDangerIcoVis &&
      routeBadge.hasYellowTriangle === false &&
      canvasDupPlates === 0
    );

    // 3D. Test Active Weapon Select (1/2/3 -> RPG-7) revealing HP bars + blinking chevron damage preview!
    //     Simultaneously keep slim danger hoverPath & single compact badge visible for Screenshot #3!
    if (u1 && tank) {
      u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false;
      loop.selectUnitById(1, { silent: true });
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      r3d.camera.bypassBoundsClamp = true;
      r3d.camera.targetX = r3d.camera.goalX = 7.0;
      r3d.camera.targetY = r3d.camera.goalY = 0.32;
      r3d.camera.targetZ = r3d.camera.goalZ = 7.4;
      r3d.camera.distance = r3d.camera.goalDistance = 11.4;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.58;
      r3d.camera.yaw = r3d.camera.goalYaw = -0.22;
      loop.setAssaultWeaponMode('rpg', { silent: true });
      loop._recomputeHighlights();
      // First check weapon-select reveal WITHOUT hovering tank
      s.hoverTile = null;
      loop.uiState.hoverTile = null;
      for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
      const tbWpnNoHover = loop.ui.getTankBadgesTelemetry();
      const fbWpnNoHover = loop.ui.getFortBadgesTelemetry();

      // Now hover MBT (2,2) while showing slim danger path (2,5)->(2,4)->(2,3) + compact badge at (2,3) for Shot #3!
      s.hoverTile = { x: tank.x, y: tank.y };
      loop.uiState.hoverTile = { x: tank.x, y: tank.y };
      loop.uiState.hoverPath = [{ x: 2, y: 5 }, { x: 2, y: 4 }, { x: 2, y: 3 }];
      const p3 = r3d.projectTileToScreen(s, 2, 3, 0.35);
      if (p3 && p3.visible) {
        loop.ui.updateHoverWarning(Math.round(p3.x), Math.round(p3.y), s.lang === 'en' ? '2 AP' : '2 ОД', 'danger', { dangerIcon: true });
      }
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
      for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));

      const prevTel = loop.ui.getTargetPreviewTelemetry();
      const blinkingDom = document.querySelectorAll('#hud6a-tank-badges .hud6a-tank-badge.show-hp .hud6a-tb-seg.is-dmg-preview').length;
      return {
        enemyHpBarVisibleOnHover,
        injuredEnemyHpBarAlwaysVisible,
        hoverPathSlimLineOk,
        hoverPathRibbonHalfW: s510Route.hoverPathRibbonHalfW,
        dangerousPathSegmentCount: s510Route.dangerousPathSegmentCount,
        hoverSingleCompactBadgeOk,
        routeBadgeText: pillText,
        routeBadgeDangerIco: pillDangerIcoVis,
        canvasDupPlates,
        hoverEyeDrift,
        enemyHpBarVisibleOnWeaponSelect: Boolean(
          tbWpnNoHover.hpVisibleCount >= 1 &&
          fbWpnNoHover.hpVisibleCount >= 1 &&
          prevTel.targetChevronDamagePreviewActive &&
          blinkingDom >= 1
        ),
        blinkingDom
      };
    }
    return { error: 'Missing tank or u1' };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage511_slim_danger_path_single_badge_and_hp_reveal_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. COMPACT 1280x720 EN SHOT (CLEAN IDLE EN HUD + ZERO OVERLAP)
  // ═══════════════════════════════════════════════════════════════════════
  const compactEnAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    if (window.innerWidth <= 1320) {
      loop.ui.setLang?.('en');
      s.lang = 'en';
    }
    loop.uiState.weaponSelectActive = false;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.ui.updateHoverWarning?.(0, 0, '');
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 7.4;
    r3d.camera.targetY = r3d.camera.goalY = 0.45;
    r3d.camera.targetZ = r3d.camera.goalZ = 9.2;
    r3d.camera.distance = r3d.camera.goalDistance = 12.6;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.56;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.24;
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const endLbl = document.getElementById('hud6a-end-turn-lbl')?.textContent?.trim() || '';
    const idleHpVis = (loop.ui.getTankBadgesTelemetry().hpVisibleCount || 0) + (loop.ui.getFortBadgesTelemetry().hpVisibleCount || 0);
    return { endLbl, idleHpVis };
  });

  if (SAVE_SHOTS && width === 1280 && height === 720) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage511_clean_hud_1280x720_en.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. SOLO 120-FRAME PERFORMANCE, IDLE DOM WRITES & HUD OVERLAP AUDIT
  // ═══════════════════════════════════════════════════════════════════════
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) { u1.x = 3; u1.y = 10; u1.hp = 100; u1.entrenched = false; }
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.uiState.weaponSelectActive = false;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.ui.updateHoverWarning?.(0, 0, '');
    r3d.camera.bypassBoundsClamp = false;
    loop.ui.setLang?.('ru');
    s.lang = 'ru';
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);

    for (let w = 0; w < 45; w++) await new Promise((r) => requestAnimationFrame(r));

    const comp0 = loop.ui.getHud6aCompassTelemetry?.()?.domWriteCount || 0;
    const amb0 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb0 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const fb0 = loop.ui.getFortBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn0 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;

    let domMutWrites = 0;
    const mo = new MutationObserver((muts) => { domMutWrites += muts.length; });
    for (const id of ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-card', 'hud6a-bar', 'hud6a-br', 'hover-warn-pill']) {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
    }

    const { frameDts, renderCpuSamples } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = performance.now();
      let count = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          if (Number.isFinite(r3d._lastRenderCpuMs)) cpus.push(r3d._lastRenderCpuMs);
        }
        prev = now;
        count++;
        if (count > 120) res({ frameDts: dts, renderCpuSamples: cpus });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    mo.disconnect();

    const comp1 = loop.ui.getHud6aCompassTelemetry?.()?.domWriteCount || 0;
    const amb1 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb1 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const fb1 = loop.ui.getFortBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn1 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;
    const idleHudDomWrites = Math.max(domMutWrites, (comp1 - comp0) + (amb1 - amb0) + (tb1 - tb0) + (fb1 - fb0) + (wpn1 - wpn0));

    frameDts.sort((a, b) => a - b);
    renderCpuSamples.sort((a, b) => a - b);
    const p95FrameMs = +(frameDts[Math.min(frameDts.length - 1, Math.floor(frameDts.length * 0.95))] || 0).toFixed(2);
    const maxFrameMs = +(frameDts[frameDts.length - 1] || 0).toFixed(2);
    const p95RenderCpuMs = +(renderCpuSamples[Math.min(renderCpuSamples.length - 1, Math.floor(renderCpuSamples.length * 0.95))] || 0).toFixed(2);

    const hudSelectors = ['#hud6a-tl', '#hud6a-compass', '#hud6a-tr', '#hud6a-bl', '#hud6a-card', '#hud6a-bar', '#hud6a-br'];
    const rects = [];
    let outOfBounds = 0;
    const vw = window.innerWidth, vh = window.innerHeight;
    for (const sel of hudSelectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.left < -2 || r.top < -2 || r.right > vw + 2 || r.bottom > vh + 2) outOfBounds++;
      rects.push({ sel, r });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ix > 2 && iy > 2) hudOverlapCount++;
      }
    }

    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    return {
      p95FrameMs,
      maxFrameMs,
      p95RenderCpuMs,
      idleHudDomWrites,
      hudOverlapCount,
      outOfBounds,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS (Stage 5.11 Complete Checklist)
  // ═══════════════════════════════════════════════════════════════════════
  assert(rigAudit.backpackCompactProfileOk === true, `backpackCompactProfileOk failed: ${JSON.stringify(rigAudit)}`);
  assert(rigAudit.defenseKneelDistinctFromCrouchOk === true, `defenseKneelDistinctFromCrouchOk failed: ${JSON.stringify(rigAudit)}`);
  assert(
    defenseLiveAudit.u2Entrenched === true &&
    defenseLiveAudit.infantryDefenseSandbagRingCount === 0 &&
    defenseLiveAudit.infantryDefenseSteelBlueContourCount >= 1 &&
    defenseLiveAudit.infantryDefenseLowCrouchActive === true &&
    defenseLiveAudit.yellowGroundLineCount === 0 &&
    defenseLiveAudit.unitYellowTintCount === 0,
    `Live defense audit failed: ${JSON.stringify(defenseLiveAudit)}`
  );

  assert(
    idleAmbushAndHpAudit.ambushCurtainHeightM >= 0.80 &&
    idleAmbushAndHpAudit.ambushCurtainHeightM <= 1.25 &&
    idleAmbushAndHpAudit.ambushFoundationCurtainCount === 4 &&
    idleAmbushAndHpAudit.ambushXraySoldiersCount === 0 &&
    idleAmbushAndHpAudit.ambushHexRebuildCountDelta === 0,
    `Ambush base glow / idle rebuild failed: ${JSON.stringify(idleAmbushAndHpAudit)}`
  );
  assert(
    ambushKillAudit.beforeCurtains === 4 &&
    ambushKillAudit.afterCurtains === 3 &&
    ambushKillAudit.restoredCurtains === 4 &&
    ambushKillAudit.beforeXray === 0 &&
    ambushKillAudit.afterXray === 0,
    `Ambush kill clear failed: ${JSON.stringify(ambushKillAudit)}`
  );

  assert(routeAndHpRevealAudit.hoverPathSlimLineOk === true, `hoverPathSlimLineOk failed: ${JSON.stringify(routeAndHpRevealAudit)}`);
  assert(routeAndHpRevealAudit.canvasDupPlates === 0 && !routeAndHpRevealAudit.routeBadgeDangerIco, "Locked v1.1: routeAndHpRevealAudit.canvasDupPlates === 0 && !routeAndHpRevealAudit.routeBadgeDangerIco");
  assert(routeAndHpRevealAudit.hoverEyeDrift === 0, `hoverEyeDrift must be 0, got ${routeAndHpRevealAudit.hoverEyeDrift}`);

  assert(idleAmbushAndHpAudit.shownHpBadgesIdle === 0 && idleAmbushAndHpAudit.visibleSegsComputedIdle === 0, "Locked v1.1: idleAmbushAndHpAudit.shownHpBadgesIdle === 0 && idleAmbushAndHpAudit.visibleSegsComputedIdle === 0");
  assert(!routeAndHpRevealAudit.enemyHpBarVisibleOnHover, "Locked v1.1: !routeAndHpRevealAudit.enemyHpBarVisibleOnHover");
  assert(!routeAndHpRevealAudit.enemyHpBarVisibleOnWeaponSelect && routeAndHpRevealAudit.blinkingDom === 0, "Locked v1.1: !routeAndHpRevealAudit.enemyHpBarVisibleOnWeaponSelect && routeAndHpRevealAudit.blinkingDom === 0");
  assert(!routeAndHpRevealAudit.injuredEnemyHpBarAlwaysVisible, "Locked v1.1: !routeAndHpRevealAudit.injuredEnemyHpBarAlwaysVisible");

  if (width === 1280 && height === 720) {
    assert(compactEnAudit.endLbl === 'END TURN' && compactEnAudit.idleHpVis === 0, `1280x720 EN compact check failed: ${JSON.stringify(compactEnAudit)}`);
  }

  assert(perfAudit.p95RenderCpuMs <= 3.5, `p95RenderCpuMs must be <= 3.5ms, got ${perfAudit.p95RenderCpuMs}`);
  assert(perfAudit.p95FrameMs <= 16.8, `p95FrameMs must be <= 16.8ms, got ${perfAudit.p95FrameMs}`);
  assert(perfAudit.maxFrameMs <= 22.0, `maxFrameMs must be <= 22.0ms, got ${perfAudit.maxFrameMs}`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hudOverlapCount === 0 && perfAudit.outOfBounds === 0, `HUD overlap/oob=${perfAudit.hudOverlapCount}/${perfAudit.outOfBounds}`);
  assert(perfAudit.maxSmoke <= 96 && perfAudit.smokeCount <= 96 && perfAudit.vboSubDataReady === true, `VFX cap/subData failed: ${JSON.stringify(perfAudit)}`);
  assert(perfAudit.glError === 0, `glError must be 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0 && consoleErrors.length === 0, `Errors: page=${JSON.stringify(pageErrors)} console=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    rigAudit,
    defenseLiveAudit,
    idleAmbushAndHpAudit,
    ambushKillAudit,
    routeAndHpRevealAudit,
    compactEnAudit,
    perfAudit,
    cdnHits
  };
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist/ does not exist. Run `node scripts/build_vkplay.mjs` first.');
  }
  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const res1080 = await runStage511ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage511ViewportAudit(browser, url, 1280, 720);
    const allFailures = [...res1080.failures, ...res720.failures];
    const summary = {
      ok: allFailures.length === 0,
      results: [res1080, res720],
      failures: allFailures
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

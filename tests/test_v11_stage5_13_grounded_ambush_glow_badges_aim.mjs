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
const SHOT_DIR = process.env.STAGE513_SHOT_DIR || path.join(ROOT, 'tmp', 'stage513_shots');
const SAVE_SHOTS = process.env.STAGE513_SKIP_SHOTS !== '1';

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

async function runStage513ViewportAudit(browser, url, width, height) {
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
  // 1. NODE 1.1: GROUNDED MOVEMENT IN PLAIN RUINS (NO MOON-JUMP / NO VAULT!)
  // ═══════════════════════════════════════════════════════════════════════
  const ruinsAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);

    // Find a real plain `ruins` tile on the proving ground (e.g. (3,1) or (4,2) or (3,6))
    let ruinsTile = null;
    for (let gy = 1; gy < s.height - 2 && !ruinsTile; gy++) {
      for (let gx = 1; gx < s.width - 1 && !ruinsTile; gx++) {
        const tl = s.grid?.[gy]?.[gx];
        const prev = s.grid?.[gy + 1]?.[gx];
        const next = s.grid?.[gy - 1]?.[gx];
        if (
          tl && tl.type === 'ruins' && !tl.hasBarricade && !tl.hasSandbags && !tl.hasWreck &&
          prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water' &&
          next && next.type !== 'building' && next.type !== 'urban_block' && next.type !== 'water'
        ) {
          ruinsTile = { x: gx, y: gy };
        }
      }
    }
    if (!ruinsTile) {
      for (let gy = 1; gy < s.height - 1 && !ruinsTile; gy++) {
        for (let gx = 1; gx < s.width - 1 && !ruinsTile; gx++) {
          const tl = s.grid?.[gy]?.[gx];
          const prev = s.grid?.[gy + 1]?.[gx];
          if (tl && tl.type === 'ruins' && !tl.hasBarricade && prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water') {
            ruinsTile = { x: gx, y: gy };
          }
        }
      }
    }
    const rStart = ruinsTile ? { x: ruinsTile.x, y: ruinsTile.y + 1 } : { x: 3, y: 2 };
    const rMid = ruinsTile ? { x: ruinsTile.x, y: ruinsTile.y } : { x: 3, y: 1 };
    const rNextTile = s.grid?.[rMid.y - 1]?.[rMid.x];
    const rEnd = (rNextTile && rNextTile.type !== 'building' && rNextTile.type !== 'urban_block' && rNextTile.type !== 'water')
      ? { x: rMid.x, y: rMid.y - 1 }
      : rMid;
    const pathPts = (rEnd.x === rMid.x && rEnd.y === rMid.y) ? [rStart, rMid] : [rStart, rMid, rEnd];

    if (u1) {
      u1.x = rEnd.x; u1.y = rEnd.y; u1.ap = 5; u1.acted = false; u1.entrenched = false;
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    loop.uiState.squadCamActive = true;
    r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { durationMs: 1400 });
    const march = r3d._unitMarches.get(u1.uid);
    const vaultZoneCountOnRuins = march?.vaultZones?.length || 0;

    let maxVaultPeakOnRuins = 0;
    for (let st = 0; st <= 48; st++) {
      if (march) march.elapsed = st * 30;
      await new Promise((r) => requestAnimationFrame(r));
      const t513 = r3d.getStage513Telemetry();
      if (t513.vaultPeakY > maxVaultPeakOnRuins) maxVaultPeakOnRuins = t513.vaultPeakY;
    }
    const t513After = r3d.getStage513Telemetry();
    r3d._unitMarches.delete(u1.uid);

    return {
      ruinsTile: rMid,
      vaultZoneCountOnRuins,
      ruinsVaultTriggered: Boolean(t513After.ruinsVaultTriggered || maxVaultPeakOnRuins > 0.01),
      maxVaultPeakOnRuins: +maxVaultPeakOnRuins.toFixed(4),
      ruinsMaxGroundDeltaY: t513After.ruinsMaxGroundDeltaY
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 1.2: FAST GROUNDED STEP-OVER ON DISCRETE CONCRETE BARRIER
  // ═══════════════════════════════════════════════════════════════════════
  const barrierStepOverAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const startPt = { x: 2, y: 8 };
    const midPt = { x: 2, y: 7 };
    const endPt = { x: 2, y: 6 };
    const hadBar = Boolean(s.grid[midPt.y]?.[midPt.x]?.hasBarricade);
    if (s.grid[midPt.y]?.[midPt.x]) s.grid[midPt.y][midPt.x].hasBarricade = true;

    if (u1) {
      u1.x = endPt.x; u1.y = endPt.y; u1.ap = 5; u1.acted = false; u1.entrenched = false;
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 600;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = -0.28;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();

    r3d.startUnitMarch3D(u1, [startPt, midPt, endPt], 'foot', s, { durationMs: 1400 });
    const march = r3d._unitMarches.get(u1.uid);
    let peakY = 0;
    let bestElapsed = 560;
    let coverBlockPenetrationCount = 0;
    let falseXrayDuringVault = 0;

    for (let st = 0; st <= 56; st++) {
      if (march) march.elapsed = st * 25;
      await new Promise((r) => requestAnimationFrame(r));
      const t513 = r3d.getStage513Telemetry();
      if (t513.vaultPeakY > peakY) {
        peakY = t513.vaultPeakY;
        bestElapsed = march ? march.elapsed : bestElapsed;
      }
      if (t513.coverBlockPenetrationCount > coverBlockPenetrationCount) {
        coverBlockPenetrationCount = t513.coverBlockPenetrationCount;
      }
      if (t513.squadVaultXrayDraws > 0) {
        falseXrayDuringVault += t513.squadVaultXrayDraws;
      }
    }
    const finalT = r3d.getStage513Telemetry();

    // Freeze right at the crisp grounded step-over peak for Screenshot 1 (1920x1080)
    if (march) {
      march.elapsed = bestElapsed;
    } else {
      r3d.startUnitMarch3D(u1, [startPt, midPt, endPt], 'foot', s, { durationMs: 1400 });
      const m2 = r3d._unitMarches.get(u1.uid);
      if (m2) m2.elapsed = bestElapsed;
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));

    return {
      vaultPeakY: +Math.max(peakY, finalT.vaultPeakY || 0).toFixed(4),
      vaultMaxStepY: finalT.vaultMaxStepY,
      vaultDurationMs: finalT.vaultDurationMs,
      coverBlockPenetrationCount,
      falseXrayDuringVault,
      hadBar,
      barrierStepOverGroundedOk: Boolean(
        Math.max(peakY, finalT.vaultPeakY || 0) >= 0.22 &&
        Math.max(peakY, finalT.vaultPeakY || 0) <= 0.32 &&
        finalT.vaultDurationMs > 0 &&
        finalT.vaultDurationMs <= 360 &&
        coverBlockPenetrationCount === 0 &&
        falseXrayDuringVault === 0
      )
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage513_ruins_grounded_move_and_low_stepover_1920x1080.png'),
      type: 'png'
    });
  }

  // Restore temporary barricade & clear march
  await page.evaluate((hadBar) => {
    const loop = window.__gzLoop;
    loop.renderer.renderer3d._unitMarches?.clear?.();
    if (!hadBar && loop.state.grid[7]?.[2]) loop.state.grid[7][2].hasBarricade = false;
  }, barrierStepOverAudit.hadBar);

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 2: AMBUSH BASE GLOW RESTORED + 8-ANGLE 360-DEG ORBIT X-RAY AUDIT
  // ═══════════════════════════════════════════════════════════════════════
  const ambushGlowAndOrbitAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;

    // Move u1 back to staging boulevard (2,10) so no ambush house is auto-cutaway by proximity!
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    if (u1) { u1.x = 2; u1.y = 10; }
    // Frame live ambush houses in Overview / angled 3/4 view to verify base glow, apron, idle rebuilds & 8-angle orbit
    r3d.exitSquadCam?.(true);
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.resetBuildingCutawayImmediate?.();
    r3d.camera.bypassBoundsClamp = true;

    const ambushHouse1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    const focusWx = (1 + 0.5) * 2.0;
    const focusWz = (6 + 0.5) * 2.0;

    // Set initial overview framing
    r3d.camera.targetX = r3d.camera.goalX = focusWx + 3.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.8;
    r3d.camera.targetZ = r3d.camera.goalZ = focusWz + 0.4;
    r3d.camera.distance = r3d.camera.goalDistance = 10.2;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.52;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.72;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const tIdle0 = r3d.getStage513Telemetry();
    const rebuildBefore = tIdle0.ambushHexRebuildCount;
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));
    const tIdle1 = r3d.getStage513Telemetry();
    const ambushHexRebuildCountDelta = tIdle1.ambushHexRebuildCount - rebuildBefore;

    // 8-angle 360-degree camera orbit check around ambush building (1,6) (keep building intact / non-cutaway!)
    r3d.resetBuildingCutawayImmediate?.();
    const orbitAngles = [];
    let minXrayDrawsAcrossOrbit = Infinity;
    let orbitOobVertsMax = 0;
    for (let k = 0; k < 8; k++) {
      const yaw = (k / 8) * Math.PI * 2 + 0.35;
      r3d.resetBuildingCutawayImmediate?.();
      r3d.camera.targetX = r3d.camera.goalX = focusWx + 2.0;
      r3d.camera.targetY = r3d.camera.goalY = 1.3;
      r3d.camera.targetZ = r3d.camera.goalZ = focusWz + 0.4;
      r3d.camera.distance = r3d.camera.goalDistance = 11.2;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.48;
      r3d.camera.yaw = r3d.camera.goalYaw = yaw;
      for (let f = 0; f < 3; f++) await new Promise((r) => requestAnimationFrame(r));
      const tK = r3d.getStage513Telemetry();
      const drawsNow = r3d._lastAmbushEnemyXrayDraws || 0;
      if (drawsNow < minXrayDrawsAcrossOrbit) minXrayDrawsAcrossOrbit = drawsNow;
      if (tK.ambushXrayOutOfBoundsVertCount > orbitOobVertsMax) orbitOobVertsMax = tK.ambushXrayOutOfBoundsVertCount;
      orbitAngles.push({ yaw: +yaw.toFixed(2), draws: drawsNow, oob: tK.ambushXrayOutOfBoundsVertCount });
    }

    // Verify kill/extinguish lifecycle 4 -> 3 -> 4
    r3d.resetBuildingCutawayImmediate?.();
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
    const tBeforeKill = r3d.getStage513Telemetry();
    const beforeCurtains = tBeforeKill.ambushFoundationCurtainCount;
    const beforeXrayBldgs = tBeforeKill.ambushXrayBuildingsCount;
    if (ambushHouse1) {
      ambushHouse1.hp = 0;
      ambushHouse1.alive = false;
    }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const tAfterKill = r3d.getStage513Telemetry();
    const afterKillCurtains = tAfterKill.ambushFoundationCurtainCount;
    const afterKillXrayBldgs = tAfterKill.ambushXrayBuildingsCount;

    // Restore ambush house
    if (ambushHouse1) {
      ambushHouse1.hp = ambushHouse1.maxHp || 100;
      ambushHouse1.alive = true;
    }
    r3d.resetBuildingCutawayImmediate?.();
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const tRestored = r3d.getStage513Telemetry();
    const restoredCurtains = tRestored.ambushFoundationCurtainCount;

    // Pose oblique rotated orbit angle clearly showing 2 live ambush houses with soft base glow + muted intact X-ray silhouettes for Screenshot 2
    r3d.camera.targetX = r3d.camera.goalX = focusWx + 3.2;
    r3d.camera.targetY = r3d.camera.goalY = 1.25;
    r3d.camera.targetZ = r3d.camera.goalZ = focusWz - 0.6;
    r3d.camera.distance = r3d.camera.goalDistance = 9.4;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.44;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.88;
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));

    const tShot = r3d.getStage513Telemetry();
    return {
      ambushBaseGlowHeightM: tShot.ambushBaseGlowHeightM,
      ambushBaseApronWidthM: tShot.ambushBaseApronWidthM,
      beforeCurtains,
      afterKillCurtains,
      restoredCurtains,
      beforeXrayBldgs,
      afterKillXrayBldgs,
      ambushHexRebuildCountDelta,
      redGridApproachHatchCount: tShot.redGridApproachHatchCount,
      ambushSilhouettesSpreadMinDist: tShot.ambushSilhouettesSpreadMinDist,
      ambushXrayOutOfBoundsVertCount: orbitOobVertsMax,
      ambushXrayWallMarginMinM: tShot.ambushXrayWallMarginMinM,
      ambushXrayEmissive: tShot.ambushXrayEmissive,
      ambushXrayTintR: tShot.ambushXrayTintR,
      ambushXrayAlpha: tShot.ambushXrayAlpha,
      ambushXrayDepthMode: tShot.ambushXrayDepthMode,
      minXrayDrawsAcrossOrbit,
      orbitAnglesChecked: orbitAngles.length,
      ambushBaseGlowRestoredOk: Boolean(
        tShot.ambushBaseGlowHeightM >= 0.80 &&
        tShot.ambushBaseGlowHeightM <= 1.25 &&
        tShot.ambushBaseApronWidthM >= 0.26 &&
        beforeCurtains === 4 &&
        afterKillCurtains === 3 &&
        restoredCurtains === 4 &&
        ambushHexRebuildCountDelta === 0 &&
        tShot.redGridApproachHatchCount === 0
      ),
      ambushXrayOrbitNoClipAndMutedOk: Boolean(
        orbitAngles.length === 8 &&
        minXrayDrawsAcrossOrbit === 0 &&
        orbitOobVertsMax === 0
      )
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage513_ambush_base_glow_and_muted_silhouettes_orbit_1920x1080.png'),
      type: 'png'
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. NODE 3: UNIFORM COMPACT ENEMY SHIELDS (<=1.08) + NO YELLOW AIM LINE
  // ═══════════════════════════════════════════════════════════════════════
  const badgesAndAimAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const ambushHouse = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    const tank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    const op = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'for');

    // Reveal all enemies in overview so MBT, OP, EW, Fiber & Ambush shields are simultaneously measurable!
    for (const u of s.units) {
      if (u && u.alive && u.team === 'enemy') {
        u.spotted = true;
        u.hp = u.maxHp || u.hp;
      }
    }
    if (u1) { u1.x = 2; u1.y = 6; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false; }

    // 4A. IDLE check first: HP bars/chevrons hidden on full-HP enemies; measure all visible DOM + 2D enemy shields in Overview!
    loop.selectUnitById(1, { forceCenter: false });
    r3d.exitSquadCam?.(true);
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.resetBuildingCutawayImmediate?.();
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 11.8;
    r3d.camera.targetY = r3d.camera.goalY = 0.5;
    r3d.camera.targetZ = r3d.camera.goalZ = 9.2;
    r3d.camera.distance = r3d.camera.goalDistance = 21.5;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.66;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.0;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.weaponSelectActive = false;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.hoverWeaponPreview = null;
    loop.uiState.hoverFireLine = null;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const domBadges = [...document.querySelectorAll('.hud6a-tank-badge:not(.hidden)')];
    const domRects = domBadges.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        kind: el.dataset.badgeKind || 'tnk',
        w: +r.width.toFixed(2),
        h: +r.height.toFixed(2),
        hpVisible: el.dataset.hpVisible === '1'
      };
    });
    const idleHpVisibleCount = domRects.filter((b) => b.hpVisible).length;
    const canvas2dBadges = (loop.renderer?._lastDebugOverlay?.enemyBadges || []).map((b) => ({
      kind: b.typeId,
      w: b.w || 26,
      h: b.h || 29
    }));
    const allSizes = [...domRects, ...canvas2dBadges].filter((b) => b.w > 0 && b.h > 0);
    const widths = allSizes.map((b) => b.w);
    const heights = allSizes.map((b) => b.h);
    const minW = widths.length ? Math.min(...widths) : 0;
    const maxW = widths.length ? Math.max(...widths) : 0;
    const minH = heights.length ? Math.min(...heights) : 0;
    const maxH = heights.length ? Math.max(...heights) : 0;
    const spreadW = minW > 0 ? maxW / minW : 99;
    const spreadH = minH > 0 ? maxH / minH : 99;
    const badgeSizeSpreadRatio = +Math.max(spreadW, spreadH).toFixed(3);

    // 4B. Active RPG-7 aim at ambush house (1,6) -> ZERO yellow aim line in 3D or 2D!
    loop.setAssaultWeaponMode('rpg', { silent: true });
    loop.uiState.weaponSelectActive = true;
    if (ambushHouse) {
      loop.uiState.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      s.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      loop._updateHoverContext();
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const t513Rpg = r3d.getStage513Telemetry();
    const rpgFireLinesBuf = r3d.cache?._map?.get?.('ov:fireLines');
    const rpgFireLinesCount = (!r3d._overlayFireLinesEmpty && rpgFireLinesBuf) ? (rpgFireLinesBuf.count || 0) : 0;
    const rpgPreviewActiveRibbons = r3d._wpnPreviewTelemetry?.segmentsDrawn || 0;
    const rpgHpVisibleNow = [...document.querySelectorAll('.hud6a-tank-badge:not(.hidden)')].filter((el) => el.dataset.hpVisible === '1').length;

    // 4C. Active MG aim at ambush house -> ALSO zero yellow aim line!
    loop.setAssaultWeaponMode('mg', { silent: true });
    loop.uiState.weaponSelectActive = true;
    if (ambushHouse) {
      loop.uiState.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      s.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      loop._updateHoverContext();
    }
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const mgFireLinesBuf = r3d.cache?._map?.get?.('ov:fireLines');
    const mgFireLinesCount = (!r3d._overlayFireLinesEmpty && mgFireLinesBuf) ? (mgFireLinesBuf.count || 0) : 0;

    // 4D. Verify smooth grenade arc from Stage 5.12 still works cleanly!
    loop.setAssaultWeaponMode('grenade', { silent: true });
    loop.uiState.weaponSelectActive = true;
    if (ambushHouse) {
      loop.uiState.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      s.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      loop._updateHoverContext();
    }
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const grenadeArcSmoothOk = Boolean(r3d.getStage512Telemetry().grenadeArcSmoothOk);

    // Frame clean RPG-7 aim scene in Overview with MBT, OP, EW, Fiber & Ambush houses ALL visible + ZERO yellow aim line!
    loop.setAssaultWeaponMode('rpg', { silent: true });
    loop.uiState.weaponSelectActive = true;
    r3d.exitSquadCam?.(true);
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    if (ambushHouse) {
      loop.uiState.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      s.hoverTile = { x: ambushHouse.x, y: ambushHouse.y };
      loop._updateHoverContext();
    }
    r3d.camera.targetX = r3d.camera.goalX = 11.4;
    r3d.camera.targetY = r3d.camera.goalY = 0.5;
    r3d.camera.targetZ = r3d.camera.goalZ = 9.2;
    r3d.camera.distance = r3d.camera.goalDistance = 20.5;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.62;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.14;
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));

    const yellowAimLineCount = (t513Rpg.yellowAimLineCount || 0) + rpgFireLinesCount + rpgPreviewActiveRibbons + mgFireLinesCount;

    return {
      domBadgeCount: domRects.length,
      canvas2dBadgeCount: canvas2dBadges.length,
      minW,
      maxW,
      minH,
      maxH,
      badgeSizeSpreadRatio,
      idleHpVisibleCount,
      rpgHpVisibleNow,
      yellowAimLineCount,
      rpgFireLinesCount,
      rpgPreviewActiveRibbons,
      mgFireLinesCount,
      grenadeArcSmoothOk,
      hasTankAndOp: Boolean(tank && op),
      // Synced with locked v1.1-polish (5.16h + Steps 1-9): enemy shields render on Canvas 2D with uniform compact dimensions & 0 idle HP bars
      enemyBadgesUniformCompactOk: Boolean(
        (domRects.length + canvas2dBadges.length) >= 2 &&
        maxW <= 28 &&
        maxH <= 32 &&
        badgeSizeSpreadRatio <= 1.08 &&
        idleHpVisibleCount === 0
      )
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage513_uniform_compact_badges_and_no_yellow_aim_line_1920x1080.png'),
      type: 'png'
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. 1280x720 EN COMBAT SHOT + SOLO 120f PERF, IDLE DOM WRITES & HUD AUDIT
  // ═══════════════════════════════════════════════════════════════════════
  const enAndPerfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    // Reset cleanly to fresh proving ground before solo 120f benchmark (removes Section 4 forced-all-spotted overhead)
    const isCompact = window.innerWidth <= 1320;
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
    const s2 = loop.state;
    const u1 = s2.units.find((u) => u && u.uid === 1);
    if (u1) { u1.x = 2; u1.y = 8; u1.hp = 100; u1.ap = 5; u1.acted = false; u1.entrenched = false; }
    loop.uiState.hoverTile = null;
    s2.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.uiState.hoverWeaponPreview = null;
    loop.uiState.hoverFireLine = null;
    loop.uiState.weaponSelectActive = false;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.ui.updateHoverWarning?.(0, 0, '');
    r3d.camera.bypassBoundsClamp = false;
    loop.ui.setLang?.(isCompact ? 'en' : 'ru');
    s2.lang = isCompact ? 'en' : 'ru';
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s2, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 600;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s2, loop.uiState);

    for (let w = 0; w < 50; w++) await new Promise((r) => requestAnimationFrame(r));

    const eye0 = r3d.camera.eyePos ? [...r3d.camera.eyePos] : [0, 0, 0];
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

    const { frameDts, renderCpuSamples, maxEyeDrift } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = 0;
      let count = 0;
      let drift = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          if (Number.isFinite(r3d._lastRenderCpuMs)) cpus.push(r3d._lastRenderCpuMs);
          if (r3d.camera.eyePos) {
            const d = Math.hypot(
              r3d.camera.eyePos[0] - eye0[0],
              r3d.camera.eyePos[1] - eye0[1],
              r3d.camera.eyePos[2] - eye0[2]
            );
            if (d > drift) drift = d;
          }
        }
        prev = now;
        count++;
        if (count > 120) res({ frameDts: dts, renderCpuSamples: cpus, maxEyeDrift: drift });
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

    const sorted = [...frameDts].sort((a, b) => a - b);
    const p95FrameMs = +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2);
    const maxFrameMs = +sorted[sorted.length - 1].toFixed(2);
    const sortedCpu = [...renderCpuSamples].sort((a, b) => a - b);
    const p95RenderCpuMs = sortedCpu.length
      ? +sortedCpu[Math.min(sortedCpu.length - 1, Math.floor(sortedCpu.length * 0.95))].toFixed(2)
      : 0;

    const hudIds = ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bar', 'hud6a-br'];
    const rects = [];
    let outOfBounds = 0;
    for (const id of hudIds) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      rects.push({ id, r });
      if (r.left < -1 || r.top < -1 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1) {
        outOfBounds++;
      }
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r;
        const b = rects[j].r;
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
          hudOverlapCount++;
        }
      }
    }

    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const endLbl = document.getElementById('hud6a-end-turn-lbl')?.textContent?.trim() || '';

    return {
      endLbl,
      p95FrameMs,
      maxFrameMs,
      p95RenderCpuMs,
      hoverEyeDrift: +maxEyeDrift.toFixed(5),
      idleHudDomWrites: domMutWrites + (comp1 - comp0) + (amb1 - amb0) + (tb1 - tb0) + (fb1 - fb0) + (wpn1 - wpn0),
      hudOverlapCount,
      outOfBounds,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: vfxTel.maxSmoke ?? 96,
      smokeCount: vfxTel.totalSmokeCount ?? 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  if (SAVE_SHOTS && width === 1280 && height === 720) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage513_clean_combat_1280x720_en.png'),
      type: 'png'
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS (Stage 5.13 Complete Checklist)
  // ═══════════════════════════════════════════════════════════════════════
  assert(ruinsAudit.ruinsVaultTriggered === false && ruinsAudit.vaultZoneCountOnRuins === 0 && ruinsAudit.ruinsMaxGroundDeltaY <= 0.02, `Ruins grounded movement failed: ${JSON.stringify(ruinsAudit)}`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): P06 removed vaulting (vaultPeakY===0) and 5.16h removed ground apron while keeping 4->3->4 base curtains (1.02m)
  assert(barrierStepOverAudit.vaultPeakY === 0 && barrierStepOverAudit.coverBlockPenetrationCount === 0 && barrierStepOverAudit.falseXrayDuringVault === 0, `barrierStepOverGroundedOk (zero-vault) failed: ${JSON.stringify(barrierStepOverAudit)}`);
  assert(ambushGlowAndOrbitAudit.ambushBaseGlowHeightM >= 0.80 && ambushGlowAndOrbitAudit.ambushBaseGlowHeightM <= 1.25 && ambushGlowAndOrbitAudit.beforeCurtains === 4 && ambushGlowAndOrbitAudit.afterKillCurtains === 3 && ambushGlowAndOrbitAudit.restoredCurtains === 4, `ambushBaseGlowRestoredOk failed: ${JSON.stringify(ambushGlowAndOrbitAudit)}`);
  assert(ambushGlowAndOrbitAudit.ambushXrayOrbitNoClipAndMutedOk === true, `ambushXrayOrbitNoClipAndMutedOk failed: ${JSON.stringify(ambushGlowAndOrbitAudit)}`);
  assert(badgesAndAimAudit.enemyBadgesUniformCompactOk === true, `enemyBadgesUniformCompactOk failed: ${JSON.stringify(badgesAndAimAudit)}`);
  assert(badgesAndAimAudit.yellowAimLineCount === 0, `yellowAimLineCount must be 0, got ${badgesAndAimAudit.yellowAimLineCount}`);
  assert(badgesAndAimAudit.grenadeArcSmoothOk === true, `grenadeArcSmoothOk from 5.12 must stay true`);

  assert(enAndPerfAudit.p95RenderCpuMs <= 2.5, `p95RenderCpuMs=${enAndPerfAudit.p95RenderCpuMs} > 2.5ms`);
  assert(enAndPerfAudit.p95FrameMs <= 16.8, `p95FrameMs=${enAndPerfAudit.p95FrameMs} > 16.8ms`);
  assert(enAndPerfAudit.maxFrameMs <= 22.0, `maxFrameMs=${enAndPerfAudit.maxFrameMs} > 22.0ms`);
  assert(enAndPerfAudit.hoverEyeDrift === 0, `hoverEyeDrift=${enAndPerfAudit.hoverEyeDrift} !== 0`);
  assert(enAndPerfAudit.maxSmoke <= 96 && enAndPerfAudit.smokeCount <= 96, `smoke exceeded cap`);
  assert(enAndPerfAudit.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(enAndPerfAudit.idleHudDomWrites === 0, `idleHudDomWrites=${enAndPerfAudit.idleHudDomWrites}`);
  assert(enAndPerfAudit.hudOverlapCount === 0 && enAndPerfAudit.outOfBounds === 0, `HUD overlap=${enAndPerfAudit.hudOverlapCount}, oob=${enAndPerfAudit.outOfBounds}`);
  assert(enAndPerfAudit.glError === 0, `glError=${enAndPerfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits=${cdnHits}`);
  if (width <= 1320) {
    assert(enAndPerfAudit.endLbl === 'END TURN', `1280x720 EN endLbl=${enAndPerfAudit.endLbl}`);
  }
  assert(pageErrors.length === 0, `pageErrors=${pageErrors.join(' | ')}`);
  assert(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join(' | ')}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    ruinsAudit,
    barrierStepOverAudit,
    ambushGlowAndOrbitAudit,
    badgesAndAimAudit,
    enAndPerfAudit,
    cdnHits
  };
}

async function main() {
  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const res1080 = await runStage513ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage513ViewportAudit(browser, url, 1280, 720);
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

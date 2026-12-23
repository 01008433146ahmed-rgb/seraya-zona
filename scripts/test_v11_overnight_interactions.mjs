import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});

async function launchScenario(scenarioId) {
  await page.evaluate((id) => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    loop.setImmersionCamMode(false, { immediate: true });
    loop.startMatch({
      scenarioId: id,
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
    document.getElementById('tutorial-modal')?.classList.add('hidden');
    if (loop.renderer?.isPreBattleFlyoverActive?.()) loop.skipPreBattleFlyover();
    loop.ui.updateHud(loop.state, loop.uiState);
  }, scenarioId);
  await page.waitForTimeout(550);
}

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);

  // =========================================================================
  // CHECK 1 (bakhmut): Infantry + Vehicle Movement & Building/Ruins Garrison Entry/Exit
  // =========================================================================
  await launchScenario('bakhmut');
  const moveCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };
    const hasUnitAt = (gx, gy) => s.units.some((u) => u && u.alive && u.embarkedInId === null && u.x === gx && u.y === gy);

    // Find road adjacent to building, plus another adjacent road for vehicle
    let spot = null;
    for (let y = 2; y < s.height - 2 && !spot; y++) {
      for (let x = 2; x < s.width - 2 && !spot; x++) {
        if (s.grid[y][x]?.type !== 'road' || hasUnitAt(x, y)) continue;
        let bldg = null;
        let road2 = null;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx;
          const ny = y + dy;
          if (hasUnitAt(nx, ny)) continue;
          const tt = s.grid[ny]?.[nx]?.type;
          if (!bldg && tt === 'building') bldg = { x: nx, y: ny };
          if (!road2 && tt === 'road') road2 = { x: nx, y: ny };
        }
        if (bldg && road2) spot = { road1: { x, y }, road2, bldg };
      }
    }
    if (!spot) throw new Error('Could not find road+road+building cluster on bakhmut');

    const inf = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'));
    if (!inf || !tnk) throw new Error('Missing inf or tnk on bakhmut');

    // Clear fog around cluster
    for (const p of [spot.road1, spot.road2, spot.bldg]) {
      s.fog.player[p.y][p.x] = 0;
    }

    // 1a. Infantry enters building garrison via _handleMapClick
    inf.x = spot.road1.x; inf.y = spot.road1.y; inf.ap = 4; inf.entrenched = false;
    loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
    const apBeforeEnter = inf.ap;
    loop._handleMapClick(spot.bldg.x, spot.bldg.y);
    stepFrames(18, 45);
    const enteredBldg = Boolean(inf.x === spot.bldg.x && inf.y === spot.bldg.y && inf.entrenched === true && inf.ap < apBeforeEnter);

    // 1b. Infantry exits building back onto road1
    const apBeforeExit = inf.ap;
    loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
    loop._handleMapClick(spot.road1.x, spot.road1.y);
    stepFrames(18, 45);
    const exitedBldg = Boolean(inf.x === spot.road1.x && inf.y === spot.road1.y && inf.entrenched === false && inf.ap < apBeforeExit);

    // 1c. Vehicle moves along road and CANNOT enter building
    inf.x = 1; inf.y = 1; // clear road1
    tnk.x = spot.road1.x; tnk.y = spot.road1.y; tnk.ap = 5;
    loop.selectUnitById(tnk.uid, { noCamera: true, silent: true });
    loop._handleMapClick(spot.bldg.x, spot.bldg.y); // impassable for tank!
    const tnkBlockedFromBldg = (tnk.x === spot.road1.x && tnk.y === spot.road1.y);
    const tnkApBefore = tnk.ap;
    loop._handleMapClick(spot.road2.x, spot.road2.y); // passable road!
    stepFrames(28, 45);
    const tnkMovedRoad = Boolean(tnk.x === spot.road2.x && tnk.y === spot.road2.y && tnk.ap < tnkApBefore);

    return { spot, enteredBldg, exitedBldg, tnkBlockedFromBldg, tnkMovedRoad, marchesSettled: r3d._unitMarches.size === 0 };
  });
  console.log('[CHECK 1 MOVE & GARRISON]', JSON.stringify(moveCheck));
  if (!moveCheck.enteredBldg || !moveCheck.exitedBldg || !moveCheck.tnkBlockedFromBldg || !moveCheck.tnkMovedRoad || !moveCheck.marchesSettled) {
    throw new Error(`CHECK 1 failed: ${JSON.stringify(moveCheck)}`);
  }

  // =========================================================================
  // CHECK 2 (bakhmut): Ortho & Diagonal Swap, 1x-per-turn Limit, Refusals, Turn Rollover Restore
  // =========================================================================
  const swapCheck = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };
    const hasUnitAt = (gx, gy) => s.units.some((u) => u && u.alive && u.embarkedInId === null && u.x === gx && u.y === gy);

    // Find 2x2 passable road/grass patch so we can test ortho AND diagonal swaps cleanly
    let pairOrtho = null;
    for (let y = 2; y < s.height - 2 && !pairOrtho; y++) {
      for (let x = 2; x < s.width - 2 && !pairOrtho; x++) {
        if (s.grid[y][x]?.type === 'road' && s.grid[y][x + 1]?.type === 'road' && !hasUnitAt(x, y) && !hasUnitAt(x + 1, y)) {
          pairOrtho = [{ x, y }, { x: x + 1, y }];
        }
      }
    }
    const foot = s.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const veh = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'));
    const uA = foot[0];
    const uB = foot[1];
    uA.x = pairOrtho[0].x; uA.y = pairOrtho[0].y; uA.ap = 4; uA.swappedThisTurn = false;
    uB.x = pairOrtho[1].x; uB.y = pairOrtho[1].y; uB.ap = 4; uB.swappedThisTurn = false;
    s.fog.player[uA.y][uA.x] = 0;
    s.fog.player[uB.y][uB.x] = 0;

    // 2a. Orthogonal swap via map click
    loop.selectUnitById(uA.uid, { noCamera: true, silent: true });
    loop._handleMapClick(uB.x, uB.y);
    stepFrames(16, 45);
    const orthoOk = Boolean(uA.x === pairOrtho[1].x && uB.x === pairOrtho[0].x && uA.swappedThisTurn && uB.swappedThisTurn);

    // 2b. 2nd swap same turn MUST fail with already_swapped + RU/EN hover tooltip
    uA.ap = 4; uB.ap = 4;
    loop.selectUnitById(uA.uid, { noCamera: true, silent: true });
    s.hoverTile = { x: uB.x, y: uB.y };
    loop._updateHoverContext();
    stepFrames(2, 20);
    const tipAlreadyRu = r._lastSwapTooltipRendered?.text || '';
    s.lang = 'en';
    stepFrames(1, 20);
    const tipAlreadyEn = r._lastSwapTooltipRendered?.text || '';
    s.lang = 'ru';
    const resAlready = loop.swapAdjacentUnits(uA, uB);

    // 2c. Turn rollover restores swap quota
    const { UnitManager } = await import('/src/core/units.js');
    UnitManager.startTeamTurn(s, 'player');
    const resetAfterTurn = Boolean(!uA.swappedThisTurn && !uB.swappedThisTurn);

    // 2d. Diagonal swap after turn rollover
    let pairDiag = null;
    for (let y = 2; y < s.height - 2 && !pairDiag; y++) {
      for (let x = 2; x < s.width - 2 && !pairDiag; x++) {
        const t1 = s.grid[y][x]?.type;
        const t2 = s.grid[y + 1]?.[x + 1]?.type;
        if ((t1 === 'road' || t1 === 'grass') && (t2 === 'road' || t2 === 'grass') && !hasUnitAt(x, y) && !hasUnitAt(x + 1, y + 1)) {
          pairDiag = [{ x, y }, { x: x + 1, y: y + 1 }];
        }
      }
    }
    uA.x = pairDiag[0].x; uA.y = pairDiag[0].y; uA.ap = 4;
    uB.x = pairDiag[1].x; uB.y = pairDiag[1].y; uB.ap = 4;
    loop.selectUnitById(uA.uid, { noCamera: true, silent: true });
    loop._handleMapClick(uB.x, uB.y);
    stepFrames(16, 45);
    const diagOk = Boolean(uA.x === pairDiag[1].x && uA.y === pairDiag[1].y && uB.x === pairDiag[0].x && uB.y === pairDiag[0].y);

    // 2e. Refusals: no_ap and impassable (building for vehicle)
    uA.swappedThisTurn = false; uB.swappedThisTurn = false;
    uA.ap = 4; uB.ap = 0;
    const resNoAp = loop.swapAdjacentUnits(uA, uB);

    let bldgRoad = null;
    for (let y = 2; y < s.height - 2 && !bldgRoad; y++) {
      for (let x = 2; x < s.width - 2 && !bldgRoad; x++) {
        if (s.grid[y][x]?.type === 'building' && s.grid[y][x + 1]?.type === 'road' && !hasUnitAt(x, y) && !hasUnitAt(x + 1, y)) {
          bldgRoad = { bldg: { x, y }, road: { x: x + 1, y } };
        }
      }
    }
    uA.x = bldgRoad.bldg.x; uA.y = bldgRoad.bldg.y; uA.ap = 4; uA.swappedThisTurn = false;
    veh.x = bldgRoad.road.x; veh.y = bldgRoad.road.y; veh.ap = 4; veh.swappedThisTurn = false;
    const resImpassable = loop.swapAdjacentUnits(veh, uA);

    return {
      orthoOk,
      alreadyReason: resAlready?.reason,
      tipAlreadyRu,
      tipAlreadyEn,
      resetAfterTurn,
      diagOk,
      noApReason: resNoAp?.reason,
      impassableReason: resImpassable?.reason
    };
  });
  console.log('[CHECK 2 SWAP FULL LIFECYCLE]', JSON.stringify(swapCheck));
  if (
    !swapCheck.orthoOk ||
    swapCheck.alreadyReason !== 'already_swapped' ||
    !swapCheck.tipAlreadyRu || !swapCheck.tipAlreadyEn ||
    /swap\.err_/i.test(swapCheck.tipAlreadyRu) || /swap\.err_/i.test(swapCheck.tipAlreadyEn) ||
    !swapCheck.resetAfterTurn ||
    !swapCheck.diagOk ||
    swapCheck.noApReason !== 'no_ap' ||
    swapCheck.impassableReason !== 'impassable'
  ) {
    throw new Error(`CHECK 2 failed: ${JSON.stringify(swapCheck)}`);
  }

  // =========================================================================
  // CHECK 3 (bakhmut): Direct Fire (Tank) — Slew-Before-Fire, Synchronized Recoil, 1 Damage Card, Instant Line Clear
  // =========================================================================
  const directFireCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy');
    if (!tnk || !enemy) throw new Error('Missing tnk or enemy on bakhmut');

    // Find open 3-tile straight road line so LOS is 100% clear
    let line = null;
    for (let y = 2; y < s.height - 2 && !line; y++) {
      for (let x = 2; x < s.width - 4 && !line; x++) {
        if (s.grid[y][x]?.type === 'road' && s.grid[y][x + 1]?.type === 'road' && s.grid[y][x + 2]?.type === 'road') {
          line = { a: { x, y }, b: { x: x + 2, y } };
        }
      }
    }
    if (!line) throw new Error('Could not find 3-tile clear road line on bakhmut');

    for (const u of s.units) {
      if (u && u.alive && u.uid !== tnk.uid && u.uid !== enemy.uid) {
        if ((u.x === line.a.x && u.y === line.a.y) || (u.x === line.b.x && u.y === line.b.y) || (u.x === line.a.x + 1 && u.y === line.a.y)) {
          u.x = 0; u.y = 0;
        }
      }
    }
    tnk.x = line.a.x; tnk.y = line.a.y; tnk.ap = 5; tnk.acted = false; tnk.ammo = Math.max(tnk.ammo || 0, 5);
    enemy.x = line.b.x; enemy.y = line.b.y; enemy.hp = Math.max(enemy.hp, 120); enemy.spotted = true;
    if (enemy.concealedFor) enemy.concealedFor.player = false;
    s.fog.player[enemy.y][enemy.x] = 0;
    s.fog.player[tnk.y][tnk.x] = 0;

    // Point tank turret intentionally 180 deg away so pre-shot slew MUST engage!
    r3d._unitLastHullYaw.set(tnk.uid, Math.PI);
    r3d._unitLastTurretYaw.set(tnk.uid, 0);
    r3d._unitFacingYaw.set(tnk.uid, Math.PI);

    loop.selectUnitById(tnk.uid, { noCamera: true, silent: true });
    s.hoverTile = { x: enemy.x, y: enemy.y };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const snapHover = { ...(r._lastTelemetrySnapshot || {}) };

    // Confirm fire -> aim line hides immediately, slew starts before recoil!
    s.pendingCombat = {
      attackerId: tnk.uid,
      defenderId: enemy.uid,
      tx: enemy.x,
      ty: enemy.y,
      preview: { valid: true, expectedDamage: snapHover.hoverFireCard?.expectedDamage || 30 }
    };
    const tnkCoordBefore = { x: tnk.x, y: tnk.y };
    loop.confirmCombat();
    stepFrames(1, 16);
    const rightAfterFire = {
      fireLineCleared: loop.uiState.hoverFireLine === null,
      arcsCount: r3d._lastOverlayCounts?.fireArcs3dCount || 0,
      fb: r3d.getUnitFeedbackTelemetry()
    };
    // Advance past slew (~360ms) so recoil triggers and settles cleanly
    stepFrames(20, 45);
    const afterSettled = r3d.getUnitFeedbackTelemetry();

    return {
      hoverFireCardPresent: Boolean(snapHover.hoverFireCard),
      hoveredTargetDamagePlatesCount: snapHover.hoveredTargetDamagePlatesCount ?? -1,
      fireLineCleared: rightAfterFire.fireLineCleared,
      arcsCountOnFire: rightAfterFire.arcsCount,
      slewMs: rightAfterFire.fb?.lastFireTiming?.slewMs ?? 0,
      recoilPeakAfterSettled: afterSettled.lastRecoilPeakWorld || 0,
      pendingRecoilsSettled: afterSettled.pendingRecoils,
      activeRecoilsSettled: afterSettled.activeRecoils,
      coordsPreserved: tnk.x === tnkCoordBefore.x && tnk.y === tnkCoordBefore.y
    };
  });
  console.log('[CHECK 3 DIRECT FIRE SLEW/RECOIL/RETICLE]', JSON.stringify(directFireCheck));
  if (
    !directFireCheck.hoverFireCardPresent ||
    directFireCheck.hoveredTargetDamagePlatesCount !== 1 ||
    !directFireCheck.fireLineCleared ||
    directFireCheck.arcsCountOnFire !== 0 ||
    !(directFireCheck.slewMs > 50) ||
    !(directFireCheck.recoilPeakAfterSettled > 0) ||
    directFireCheck.pendingRecoilsSettled !== 0 ||
    directFireCheck.activeRecoilsSettled !== 0 ||
    !directFireCheck.coordsPreserved
  ) {
    throw new Error(`CHECK 3 failed: ${JSON.stringify(directFireCheck)}`);
  }

  // =========================================================================
  // CHECK 4 (bakhmut): Mortar Smart Auto-Zoom (ONLY when targets exist!), Bright Rings, Gold Dashed Arc, Instant Hide
  // =========================================================================
  await launchScenario('bakhmut');
  const mortarCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const cam = r3d.camera;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const mor = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
    const inf = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
    if (!mor || !inf) throw new Error('Missing mor or inf on bakhmut');

    // Case A: Hide ALL enemies into fog / out of mortar range -> select mortar while zoomed close (<34) -> MUST NOT expand zoom!
    for (const en of s.units) {
      if (en && en.alive && en.team === 'enemy') {
        en.x = s.width - 1;
        en.y = s.height - 1;
        en.spotted = false;
        s.fog.player[en.y][en.x] = 2;
      }
    }
    mor.x = 1; mor.y = 1; mor.ap = 3; mor.acted = false;
    loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
    cam.distance = 24; cam.goalDistance = 24; cam.userCameraDistance = 24;
    loop.selectUnitById(mor.uid, { silent: true });
    const distNoTargets = cam.goalDistance;

    // Case B: Bring one enemy clearly inside mortar range & spotted -> re-select mortar -> smart auto-zoom expands to >= 35.5!
    const en0 = s.units.find((u) => u && u.alive && u.team === 'enemy');
    en0.x = mor.x + 3; en0.y = mor.y + 2; en0.spotted = true;
    if (en0.concealedFor) en0.concealedFor.player = false;
    s.fog.player[en0.y][en0.x] = 0;

    loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
    cam.distance = 24; cam.goalDistance = 24; cam.userCameraDistance = 24;
    loop.selectUnitById(mor.uid, { silent: true });
    const distWithTarget = cam.goalDistance;

    // Idle rings (no idle arrows!)
    s.hoverTile = null;
    loop._updateHoverContext();
    stepFrames(2, 30);
    const ovIdle = { ...(r3d._lastOverlayCounts || {}) };

    // Hover enemy -> gold dashed arc + 1 damage card
    s.hoverTile = { x: en0.x, y: en0.y };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const ovHover = { ...(r3d._lastOverlayCounts || {}) };
    const snapHover = { ...(r._lastTelemetrySnapshot || {}) };

    // Fire -> instant hide
    s.pendingCombat = {
      attackerId: mor.uid,
      defenderId: en0.uid,
      tx: en0.x,
      ty: en0.y,
      preview: { valid: true, expectedDamage: 24 }
    };
    loop.confirmCombat();
    stepFrames(1, 20);
    const arcsOnFire = r3d._lastOverlayCounts?.fireArcs3dCount || 0;
    const fireLineCleared = loop.uiState.hoverFireLine === null;

    return {
      distNoTargets,
      distWithTarget,
      idleRings: ovIdle.indirectTargetRingsCount || 0,
      idleArcs: ovIdle.fireArcs3dCount || 0,
      hoverArcs: ovHover.fireArcs3dCount || 0,
      mortarArcDashed: Boolean(ovHover.mortarArcDashed),
      mortarArcWidth: ovHover.mortarArcWidth || 0,
      splashTiles: ovHover.indirectSplashTilesCount || 0,
      hoveredTargetDamagePlatesCount: snapHover.hoveredTargetDamagePlatesCount ?? -1,
      arcsOnFire,
      fireLineCleared
    };
  });
  console.log('[CHECK 4 MORTAR AUTO-ZOOM & DASHED ARC]', JSON.stringify(mortarCheck));
  if (
    !(mortarCheck.distNoTargets < 34.0) ||
    !(mortarCheck.distWithTarget >= 35.5) ||
    mortarCheck.idleRings < 1 ||
    mortarCheck.idleArcs !== 0 ||
    mortarCheck.hoverArcs !== 1 ||
    !mortarCheck.mortarArcDashed ||
    !(mortarCheck.mortarArcWidth >= 0.06) ||
    mortarCheck.splashTiles < 1 ||
    mortarCheck.hoveredTargetDamagePlatesCount !== 1 ||
    mortarCheck.arcsOnFire !== 0 ||
    !mortarCheck.fireLineCleared
  ) {
    throw new Error(`CHECK 4 failed: ${JSON.stringify(mortarCheck)}`);
  }

  // =========================================================================
  // CHECK 5 (bakhmut): HQ Artillery Off-Center Pan, 5-Burst Salvo, Asphalt (0.132) & Ground (0.118) Craters, maxDrift = 0
  // + CHECK 6: HQ Radio Dispatch in Immersion/SquadCam (RU/EN, pointer-events: none, cooldown)
  // =========================================================================
  const hqAndRadioCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const cam = r3d.camera;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    // Find a far urban road tile near opposite side of map
    let farRoad = null;
    for (let y = s.height - 3; y >= 4 && !farRoad; y--) {
      for (let x = s.width - 3; x >= 4 && !farRoad; x--) {
        if (s.grid[y][x]?.type === 'road') farRoad = { x, y };
      }
    }
    if (!farRoad) throw new Error('No far road tile found on bakhmut');

    r.centerOn(s, 1, 1, true);
    cam.snapToGoal(r3d.viewW, r3d.viewH);
    const panned = loop._ensureTileFramedForHqImpact(s, farRoad.x, farRoad.y);
    stepFrames(24, 45);
    cam.snapToGoal(r3d.viewW, r3d.viewH);
    const proj = r3d.projectTileToScreen(s, farRoad.x, farRoad.y, 0.5);

    const beforeShake = { tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ, gx: cam.goalX, gz: cam.goalZ };
    r3d.vfx.reset();
    r.triggerHqArtillerySalvo(farRoad.x, farRoad.y, { count: 5, firstDelayMs: 60 });
    stepFrames(30, 45);
    const atmo = r3d.getBattleAtmosphereStats();
    const shakeEnd = Math.hypot(...cam._shakeOffset);
    const maxDrift = Math.max(
      Math.abs(cam.targetX - beforeShake.tx),
      Math.abs(cam.targetY - beforeShake.ty),
      Math.abs(cam.targetZ - beforeShake.tz),
      Math.abs(cam.goalX - beforeShake.gx),
      Math.abs(cam.goalZ - beforeShake.gz)
    );

    // CHECK 6: HQ Radio Dispatch inside Immersion / SquadCam
    const inf = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy');
    let bldg = null;
    for (let y = 2; y < s.height - 2 && !bldg; y++) {
      for (let x = 2; x < s.width - 2 && !bldg; x++) {
        if (s.grid[y][x]?.type === 'building' && s.grid[y][x - 1]?.type !== 'urban_block') bldg = { x, y };
      }
    }
    inf.x = bldg.x - 1; inf.y = bldg.y;
    enemy.x = Math.min(s.width - 2, bldg.x + 2); enemy.y = bldg.y;
    enemy.spotted = true;
    if (enemy.concealedFor) enemy.concealedFor.player = false;
    s.fog.player[enemy.y][enemy.x] = 0;

    loop.setImmersionCamMode(true, { silent: true });
    loop._radioDispatchCooldowns.clear();
    loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
    if (!loop.isSquadCamActive()) loop.enterSquadCam(inf.uid, { silent: true });
    stepFrames(10, 45);

    loop._evaluateSquadCamRadioDispatch({ force: true });
    const box = document.getElementById('hq-radio-dispatch');
    const txtEl = document.getElementById('hq-radio-dispatch-text');
    const radioRu = txtEl?.textContent?.trim() || '';
    const pointerEvents = box ? window.getComputedStyle(box).pointerEvents : '';
    const cooldownBlocked = loop._evaluateSquadCamRadioDispatch({ force: false }) === null;

    s.lang = 'en'; loop.ui.lang = 'en';
    loop._evaluateSquadCamRadioDispatch({ force: true });
    const radioEn = txtEl?.textContent?.trim() || '';
    s.lang = 'ru'; loop.ui.lang = 'ru';

    // Queue another mid-flight salvo right before scenario switch to verify leak-free reset!
    r.triggerHqArtillerySalvo(farRoad.x, farRoad.y, { count: 5, firstDelayMs: 60 });
    stepFrames(1, 20);
    const pendingBeforeSwitch = r3d.getBattleAtmosphereStats().pendingSalvoBursts;

    return {
      panned,
      projVisible: Boolean(proj && proj.visible),
      craterCount: atmo.craterCount,
      minCraterYOffset: atmo.minCraterYOffset,
      maxCraterYOffset: atmo.maxCraterYOffset,
      lastScorchQuads: atmo.lastScorchQuads,
      shakeEnd,
      maxDrift,
      radioVisible: Boolean(box && !box.classList.contains('hidden')),
      pointerEvents,
      radioRu,
      radioEn,
      cooldownBlocked,
      pendingBeforeSwitch
    };
  });
  console.log('[CHECK 5 & 6 HQ SALVO/PAN & RADIO DISPATCH]', JSON.stringify(hqAndRadioCheck));
  if (
    !hqAndRadioCheck.panned ||
    !hqAndRadioCheck.projVisible ||
    hqAndRadioCheck.craterCount < 4 ||
    !(hqAndRadioCheck.minCraterYOffset >= 0.115) ||
    !(hqAndRadioCheck.maxCraterYOffset >= 0.13) ||
    hqAndRadioCheck.lastScorchQuads < 16 ||
    hqAndRadioCheck.shakeEnd !== 0 ||
    hqAndRadioCheck.maxDrift > 1e-4 ||
    !hqAndRadioCheck.radioVisible ||
    hqAndRadioCheck.pointerEvents !== 'none' ||
    !hqAndRadioCheck.radioRu || !hqAndRadioCheck.radioEn ||
    /radio_disp\./i.test(hqAndRadioCheck.radioRu) || /radio_disp\./i.test(hqAndRadioCheck.radioEn) ||
    !hqAndRadioCheck.cooldownBlocked ||
    hqAndRadioCheck.pendingBeforeSwitch < 4
  ) {
    throw new Error(`CHECK 5/6 failed: ${JSON.stringify(hqAndRadioCheck)}`);
  }

  // =========================================================================
  // CHECK 7 (free_battle / Steppe): Leak-Free Scenario Switch + Steppe Direct Fire & Cruise Missile Pan/Crater
  // =========================================================================
  await launchScenario('free_battle');
  const steppeAndResetCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const cam = r3d.camera;
    const stepFrames = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const atmoAtStart = r3d.getBattleAtmosphereStats();
    const scTelAtStart = r3d.getSquadCamTelemetry();
    const radioBox = document.getElementById('hq-radio-dispatch');
    const cleanAfterSwitch = Boolean(
      s.scenarioId === 'free_battle' &&
      atmoAtStart.scorchCount === 0 &&
      atmoAtStart.craterCount === 0 &&
      atmoAtStart.pendingSalvoBursts === 0 &&
      atmoAtStart.pendingShakesCount === 0 &&
      !scTelAtStart.active &&
      scTelAtStart.phase === 'off' &&
      radioBox?.classList.contains('hidden') &&
      loop._activeRadioDispatch === null &&
      loop.uiState.hoverFireLine === null &&
      (r3d._lastOverlayCounts?.fireArcs3dCount || 0) === 0
    );

    // Steppe direct fire (infantry) reticle + instant line clear
    const inf = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy');
    inf.x = 5; inf.y = 5; inf.ap = 4; inf.acted = false;
    enemy.x = 7; enemy.y = 5; enemy.spotted = true; enemy.hp = 100;
    if (enemy.concealedFor) enemy.concealedFor.player = false;
    s.fog.player[5][5] = 0; s.fog.player[5][7] = 0;
    loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
    s.hoverTile = { x: 7, y: 5 };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const steppePlates = r._lastTelemetrySnapshot?.hoveredTargetDamagePlatesCount ?? -1;

    // Steppe HQ Cruise Missile off-center pan + heavy shake (maxDrift = 0) + crater
    r.centerOn(s, 1, 1, true);
    cam.snapToGoal(r3d.viewW, r3d.viewH);
    const tx = s.width - 3;
    const ty = s.height - 3;
    const crmPanned = loop._ensureTileFramedForHqImpact(s, tx, ty);
    stepFrames(24, 45);
    cam.snapToGoal(r3d.viewW, r3d.viewH);
    const beforeCrm = { tx: cam.targetX, tz: cam.targetZ, gx: cam.goalX, gz: cam.goalZ };
    r3d.spawnExplosion3D(tx, ty, 1.55, false, 0);
    r.triggerCameraShake(0.95, 520, 0);
    stepFrames(24, 45);
    const crmAtmo = r3d.getBattleAtmosphereStats();
    const crmDrift = Math.max(
      Math.abs(cam.targetX - beforeCrm.tx),
      Math.abs(cam.targetZ - beforeCrm.tz),
      Math.abs(cam.goalX - beforeCrm.gx),
      Math.abs(cam.goalZ - beforeCrm.gz)
    );

    return {
      cleanAfterSwitch,
      steppePlates,
      crmPanned,
      crmCraters: crmAtmo.craterCount,
      crmCraterY: crmAtmo.maxCraterYOffset,
      crmDrift
    };
  });
  console.log('[CHECK 7 STEPPE & RESET CLEANUP]', JSON.stringify(steppeAndResetCheck));
  if (
    !steppeAndResetCheck.cleanAfterSwitch ||
    steppeAndResetCheck.steppePlates !== 1 ||
    !steppeAndResetCheck.crmPanned ||
    steppeAndResetCheck.crmCraters < 1 ||
    !(steppeAndResetCheck.crmCraterY >= 0.115) ||
    steppeAndResetCheck.crmDrift > 1e-4
  ) {
    throw new Error(`CHECK 7 failed: ${JSON.stringify(steppeAndResetCheck)}`);
  }

  if (pageErrors.length > 0 || consoleErrors.length > 0) {
    throw new Error(`Runtime errors: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}`);
  }
  console.log('[test_v11_overnight_interactions] 100% PASS — all 7 interaction/combat/HQ/radio/reset checks verified on bakhmut & steppe (0 errors)!');
} finally {
  await browser.close();
  server.close();
}

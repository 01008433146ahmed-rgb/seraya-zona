import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = path.resolve('tmp/overnight_audit');
fs.mkdirSync(shotDir, { recursive: true });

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

async function launchBakhmut() {
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    loop.setImmersionCamMode(false, { immediate: true });
    loop.startMatch({
      scenarioId: 'bakhmut',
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
  });
  await page.waitForTimeout(550);
}

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);
  await launchBakhmut();

  // ── 1. Strict Manual SquadCam (no auto-jumps on neighbor clicks) + Smooth Focus Switch in Urban Bakhmut ──
  const manualAndSwitch = await page.evaluate(() => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const inf = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    if (!ass || !inf) throw new Error('Missing ass or inf on bakhmut');

    // Default: selecting ass & inf MUST NOT auto-enter squadCam
    loop.selectUnitById(ass.uid, { silent: true });
    stepFrames(6, 45);
    const activeOnDefaultAss = loop.isSquadCamActive();
    loop.selectUnitById(inf.uid, { silent: true });
    stepFrames(6, 45);
    const activeOnDefaultInf = loop.isSquadCamActive();

    // Enter SquadCam manually via toggleSquadCam (V) on ass, then click neighbor inf -> stays smoothly in SquadCam!
    cam.snapToGoal(r3d.viewW, r3d.viewH);
    const savedBefore = {
      tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ,
      gx: cam.goalX, gz: cam.goalZ, yaw: cam.yaw, pitch: cam.pitch, dist: cam.distance
    };
    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.toggleSquadCam();
    stepFrames(16, 45);
    const telAss = r3d.getSquadCamTelemetry();

    // Switch to adjacent urban squad while in SquadCam -> NO jump to overview, smooth focus shift
    inf.x = Math.min(s.width - 2, ass.x + 1);
    inf.y = ass.y;
    loop.selectUnitById(inf.uid, { silent: true });
    stepFrames(10, 45);
    const telAfterSwitch = r3d.getSquadCamTelemetry();

    // Exit SquadCam -> exact restore (maxDrift === 0)
    loop.toggleSquadCam();
    stepFrames(18, 45);
    const telAfterExit = r3d.getSquadCamTelemetry();
    const maxDrift = Math.max(
      Math.abs(cam.targetX - savedBefore.tx),
      Math.abs(cam.targetY - savedBefore.ty),
      Math.abs(cam.targetZ - savedBefore.tz),
      Math.abs(cam.goalX - savedBefore.gx),
      Math.abs(cam.goalZ - savedBefore.gz),
      Math.abs(cam.yaw - savedBefore.yaw),
      Math.abs(cam.pitch - savedBefore.pitch),
      Math.abs(cam.distance - savedBefore.dist)
    );

    return {
      activeOnDefaultAss,
      activeOnDefaultInf,
      telAssActive: telAss.active,
      telAssUid: telAss.unitId,
      telAfterSwitchActive: telAfterSwitch.active,
      telAfterSwitchUid: telAfterSwitch.unitId,
      telAfterExitActive: telAfterExit.active,
      maxDrift
    };
  });
  console.log('[CHECK 1 MANUAL & SMOOTH SWITCH]', JSON.stringify(manualAndSwitch));
  if (
    manualAndSwitch.activeOnDefaultAss ||
    manualAndSwitch.activeOnDefaultInf ||
    !manualAndSwitch.telAssActive ||
    !manualAndSwitch.telAfterSwitchActive ||
    manualAndSwitch.telAfterSwitchUid === manualAndSwitch.telAssUid ||
    manualAndSwitch.telAfterExitActive ||
    manualAndSwitch.maxDrift > 1e-4
  ) {
    throw new Error(`CHECK 1 failed: ${JSON.stringify(manualAndSwitch)}`);
  }

  // ── 2. Reference Assault (`ass`) Street Framing (clear of bottom HUD bar), 8-Neighbor 360° Picking & Cutaway ──
  const framingAndPick = await page.evaluate(() => {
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
    const isSolid = (gx, gy) => {
      const tt = s.grid[gy]?.[gx]?.type;
      return tt === 'building' || tt === 'urban_block';
    };

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const spots = [];
    // Road / intersection / corner / garrison
    for (let y = 2; y < s.height - 2; y++) {
      for (let x = 2; x < s.width - 2; x++) {
        const tt = s.grid[y][x]?.type;
        const orthoB = (isSolid(x, y - 1) ? 1 : 0) + (isSolid(x, y + 1) ? 1 : 0) + (isSolid(x + 1, y) ? 1 : 0) + (isSolid(x - 1, y) ? 1 : 0);
        if (!spots.some((p) => p.kind === 'road_corner') && tt === 'road' && orthoB >= 2) {
          spots.push({ kind: 'road_corner', x, y });
        }
        if (!spots.some((p) => p.kind === 'garrison') && tt === 'building') {
          spots.push({ kind: 'garrison', x, y });
        }
      }
    }

    const barEl = document.getElementById('center-ability-bar');
    const cvEl = document.getElementById('game-canvas');
    const cvRect = cvEl.getBoundingClientRect();
    const barRect = barEl ? barEl.getBoundingClientRect() : null;
    const barTopCanvasY = barRect ? (barRect.top - cvRect.top) : (r3d.viewH - 130);

    const results = [];
    for (const spSpot of spots) {
      for (const other of s.units) {
        if (other && other.alive && other.uid !== ass.uid && other.x === spSpot.x && other.y === spSpot.y) {
          other.x = 0; other.y = 0;
        }
      }
      ass.x = spSpot.x;
      ass.y = spSpot.y;
      ass.ap = 5;
      ass.entrenched = spSpot.kind === 'garrison';
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = ass.x + dx; const ny = ass.y + dy;
          if (nx >= 0 && nx < s.width && ny >= 0 && ny < s.height && s.fog?.player?.[ny]) {
            s.fog.player[ny][nx] = 0;
          }
        }
      }
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      stepFrames(22, 45);

      const tel = r3d.getSquadCamTelemetry();
      const et = tel.eyeTile;
      const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
      const isEyeInsideForeignBuilding = Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === ass.x && et.y === ass.y));
      const unitScreen = r3d.projectTileToScreen(s, ass.x, ass.y, 0.35);
      const clearanceAboveBarPx = unitScreen ? Math.round(barTopCanvasY - unitScreen.y) : -999;

      // Test all 8 neighbors via 360° orbit + screenToMapTile (every one of the 8 neighbors must be pickable!)
      const pickedNeighbors = new Set();
      const pickMisses = [];
      const W = r3d.viewW || 1280;
      const H = r3d.viewH || 720;
      for (let ai = 0; ai < 4; ai++) {
        if (ai > 0) {
          r.orbit3D(Math.PI * 0.5, 0);
          stepFrames(16, 45);
        }
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = ass.x + dx; const ny = ass.y + dy;
            if (nx < 0 || nx >= s.width || ny < 0 || ny >= s.height) continue;
            const p = r3d.projectTileToScreen(s, nx, ny, 0.0);
            if (!p || !p.visible) continue;
            if (p.x < 90 || p.x > W - 90 || p.y < 80 || p.y > barTopCanvasY - 12) continue;
            const picked = r.screenToMapTile(s, p.x, p.y);
            if (picked && picked.x === nx && picked.y === ny) {
              pickedNeighbors.add(`${nx},${ny}`);
            } else {
              pickMisses.push(`${nx},${ny}->${picked ? `${picked.x},${picked.y}` : 'null'}`);
            }
          }
        }
      }
      // Return to default yaw 0
      r.orbit3D(Math.PI * 0.5, 0);
      stepFrames(16, 45);

      results.push({
        kind: spSpot.kind,
        coord: `${spSpot.x},${spSpot.y}`,
        eyeY: +(tel.eye?.[1] || 0).toFixed(2),
        cutawayCount: tel.cutawayCount || 0,
        isEyeInsideForeignBuilding,
        unitScreenY: unitScreen ? Math.round(unitScreen.y) : -1,
        barTopCanvasY: Math.round(barTopCanvasY),
        clearanceAboveBarPx,
        uniqueNeighborsPicked: pickedNeighbors.size,
        pickMisses
      });
    }
    return results;
  });
  console.log('[CHECK 2 ASS FRAMING & 8-NEIGHBOR PICK]', JSON.stringify(framingAndPick));
  for (const r of framingAndPick) {
    if (
      r.isEyeInsideForeignBuilding ||
      r.cutawayCount < 1 ||
      r.clearanceAboveBarPx < 16 ||
      r.uniqueNeighborsPicked < 8 ||
      r.pickMisses.length > 0
    ) {
      throw new Error(`CHECK 2 failed on ${r.kind}: ${JSON.stringify(r)}`);
    }
  }

  // Capture reference street screenshot of `ass` in SquadCam with lower-world dimming + vignette!
  const refShot = path.join(shotDir, 'bakhmut_ass_reference_street.png');
  await page.screenshot({ path: refShot });

  // ── 3. Clean Hover Card Anti-Overlap (strictly 1 plate, 0 unit-plate overlaps) + Shot Hold (~350-500ms) ──
  //    + Lower-World Atmosphere (15-20% light dim, non-blocking vignette, WebAudio filter) & Clean Reset!
  const hoverHoldAndAtmo = await page.evaluate(() => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy');
    const en1 = enemies[0];
    const en2 = enemies[1] || enemies[0];
    if (!ass || !en1) throw new Error('Missing ass or enemy for hover/shot-hold test');

    // Place ass on clear road with two adjacent enemies side-by-side to stress-test card anti-overlap!
    let lane = null;
    for (let y = 2; y < s.height - 2 && !lane; y++) {
      for (let x = 2; x < s.width - 4 && !lane; x++) {
        if (s.grid[y][x]?.type === 'road' && s.grid[y][x + 1]?.type === 'road' && s.grid[y][x + 2]?.type === 'road') {
          lane = { x, y };
        }
      }
    }
    ass.x = lane.x; ass.y = lane.y; ass.ap = 5; ass.acted = false; ass.ammo = 6;
    en1.x = lane.x + 2; en1.y = lane.y; en1.hp = 120; en1.spotted = true;
    if (en1.concealedFor) en1.concealedFor.player = false;
    if (en2 && en2.uid !== en1.uid) {
      en2.x = lane.x + 2; en2.y = Math.max(1, lane.y - 1); en2.spotted = true;
      if (en2.concealedFor) en2.concealedFor.player = false;
    }
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -1; dx <= 3; dx++) {
        const nx = lane.x + dx; const ny = lane.y + dy;
        if (nx >= 0 && nx < s.width && ny >= 0 && ny < s.height) s.fog.player[ny][nx] = 0;
      }
    }

    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    if (!loop.isSquadCamActive()) loop.enterSquadCam(ass.uid, { silent: true });
    stepFrames(24, 45); // settle dimming fully

    // Verify all 3 lower-world atmosphere effects while ACTIVE in SquadCam
    const telInSquad = r3d.getSquadCamTelemetry();
    const vigEl = document.getElementById('squad-cam-vignette');
    const vigActiveInSquad = Boolean(vigEl?.classList.contains('is-active'));
    const vigStyle = vigEl ? window.getComputedStyle(vigEl) : null;
    const camBarEl = document.getElementById('cam3d-bar');
    const camBarZ = camBarEl ? Number(window.getComputedStyle(camBarEl).zIndex || 0) : 24;
    const vigZ = vigStyle ? Number(vigStyle.zIndex || 0) : 999;
    const audioInSquad = loop.getSquadCamAudioState();

    // Hover over en1 -> verify clean reticle (1 card, 0 overlaps with neighbor unit plates!)
    s.hoverTile = { x: en1.x, y: en1.y };
    loop._updateHoverContext();
    stepFrames(3, 30);
    const snapHover = { ...(r._lastTelemetrySnapshot || {}) };

    // Fire at en1 -> verify ~350-500ms shot hold engages, aim line hides immediately, then settles cleanly!
    s.pendingCombat = {
      attackerId: ass.uid,
      defenderId: en1.uid,
      tx: en1.x,
      ty: en1.y,
      preview: { valid: true, expectedDamage: snapHover.hoverFireCard?.expectedDamage || 24 }
    };
    loop.confirmCombat();
    stepFrames(1, 16);
    const telRightAfterShot = r3d.getSquadCamTelemetry();
    const arcsOnShot = r3d._lastOverlayCounts?.fireArcs3dCount || 0;
    const fireLineClearedOnShot = loop.uiState.hoverFireLine === null;
    stepFrames(14, 45); // > 600ms -> shot hold settles cleanly
    const telAfterHold = r3d.getSquadCamTelemetry();

    // Exit SquadCam -> verify all 3 atmosphere effects smoothly return to normal!
    loop.exitSquadCam(false);
    stepFrames(28, 45);
    const telAfterExit = r3d.getSquadCamTelemetry();
    const audioAfterExit = loop.getSquadCamAudioState();
    const vigActiveAfterExit = Boolean(vigEl?.classList.contains('is-active'));

    // Enter SquadCam again, then call resetMatch() -> verify immediate 100% reset of all 3 effects!
    loop.enterSquadCam(ass.uid, { silent: true });
    stepFrames(18, 45);
    r3d.resetMatch();
    const telAfterReset = r3d.getSquadCamTelemetry();
    const audioAfterReset = loop.getSquadCamAudioState();
    const vigActiveAfterReset = Boolean(vigEl?.classList.contains('is-active'));

    return {
      inSquad: {
        lightDimFactor: telInSquad.lightDimFactor,
        lightScale: telInSquad.lightScale,
        vigActive: vigActiveInSquad,
        vigPointerEvents: vigStyle?.pointerEvents || '',
        vigBelowHud: vigZ < camBarZ,
        audioActive: audioInSquad.active,
        audioCutoffHz: audioInSquad.cutoffHz
      },
      hover: {
        platesCount: snapHover.hoveredTargetDamagePlatesCount ?? -1,
        unitPlateOverlaps: snapHover.hoverCardUnitPlateOverlaps ?? -1,
        cardVisible: Boolean(snapHover.hoverFireCard)
      },
      shotHold: {
        activeRightAfter: telRightAfterShot.shotHoldActive,
        remainingMs: telRightAfterShot.shotHoldRemainingMs,
        arcsOnShot,
        fireLineCleared: fireLineClearedOnShot,
        activeAfterHold: telAfterHold.shotHoldActive
      },
      afterExit: {
        lightDimFactor: telAfterExit.lightDimFactor,
        lightScale: telAfterExit.lightScale,
        vigActive: vigActiveAfterExit,
        audioActive: audioAfterExit.active,
        audioCutoffHz: audioAfterExit.cutoffHz
      },
      afterReset: {
        lightDimFactor: telAfterReset.lightDimFactor,
        lightScale: telAfterReset.lightScale,
        vigActive: vigActiveAfterReset,
        audioActive: audioAfterReset.active,
        audioCutoffHz: audioAfterReset.cutoffHz
      }
    };
  });
  console.log('[CHECK 3 HOVER, SHOT HOLD & LOWER-WORLD ATMO]', JSON.stringify(hoverHoldAndAtmo));

  const sIn = hoverHoldAndAtmo.inSquad;
  const sHov = hoverHoldAndAtmo.hover;
  const sHold = hoverHoldAndAtmo.shotHold;
  const sEx = hoverHoldAndAtmo.afterExit;
  const sRes = hoverHoldAndAtmo.afterReset;

  if (
    !(sIn.lightScale >= 0.80 && sIn.lightScale <= 0.855) ||
    !sIn.vigActive ||
    sIn.vigPointerEvents !== 'none' ||
    !sIn.vigBelowHud ||
    !sIn.audioActive ||
    !(sIn.audioCutoffHz <= 1000)
  ) {
    throw new Error(`Lower-world atmosphere in SquadCam failed: ${JSON.stringify(sIn)}`);
  }
  if (!sHov.cardVisible || sHov.platesCount !== 1 || sHov.unitPlateOverlaps !== 0) {
    throw new Error(`Hover card anti-overlap check failed: ${JSON.stringify(sHov)}`);
  }
  if (
    !sHold.activeRightAfter ||
    !(sHold.remainingMs >= 340 && sHold.remainingMs <= 500) ||
    sHold.arcsOnShot !== 0 ||
    !sHold.fireLineCleared ||
    sHold.activeAfterHold
  ) {
    throw new Error(`Shot hold check failed: ${JSON.stringify(sHold)}`);
  }
  if (
    !(sEx.lightScale >= 0.995) ||
    sEx.vigActive ||
    sEx.audioActive ||
    sEx.audioCutoffHz < 15000
  ) {
    throw new Error(`Lower-world atmosphere exit restore failed: ${JSON.stringify(sEx)}`);
  }
  if (
    sRes.lightDimFactor !== 0 ||
    sRes.lightScale !== 1 ||
    sRes.vigActive ||
    sRes.audioActive ||
    sRes.audioCutoffHz < 15000
  ) {
    throw new Error(`Lower-world atmosphere resetMatch() cleanup failed: ${JSON.stringify(sRes)}`);
  }

  // ── 4. Assault (`ass`) 3-Mode Street Weapon Bar (MG / Grenade / RPG), Dynamic Damage Forecast, Shot Hold & Reset ──
  await launchBakhmut();
  const weaponBarCheck = await page.evaluate(() => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const enArmor = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'));
    if (!ass || !enInf) throw new Error('Missing ass or enemy infantry for weapon bar test');

    // Find a building adjacent to road so we can test Grenade vs garrison & RPG vs armor/target!
    let spot = null;
    for (let y = 2; y < s.height - 2 && !spot; y++) {
      for (let x = 2; x < s.width - 3 && !spot; x++) {
        if (s.grid[y][x]?.type === 'road' && s.grid[y][x + 1]?.type === 'building') {
          spot = { road: { x, y }, bldg: { x: x + 1, y } };
        }
      }
    }
    if (!spot) throw new Error('No road+building spot on bakhmut');

    for (const u of s.units) {
      if (u && u.alive && u.uid !== ass.uid && u.uid !== enInf.uid && u.uid !== enArmor?.uid) {
        if ((u.x === spot.road.x && u.y === spot.road.y) || (u.x === spot.bldg.x && u.y === spot.bldg.y)) {
          u.x = 0; u.y = 0;
        }
      }
    }
    ass.x = spot.road.x; ass.y = spot.road.y; ass.ap = 5; ass.acted = false; ass.ammo = 6;
    enInf.x = spot.bldg.x; enInf.y = spot.bldg.y; enInf.entrenched = true; enInf.hp = 120; enInf.spotted = true;
    if (enInf.concealedFor) enInf.concealedFor.player = false;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = ass.x + dx; const ny = ass.y + dy;
        if (nx >= 0 && nx < s.width && ny >= 0 && ny < s.height) s.fog.player[ny][nx] = 0;
      }
    }

    // Overview: weapon bar MUST NOT appear outside Squad Cam
    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    const barHiddenInOverview = !document.getElementById('assault-weapon-bar');

    // Enter Squad Cam on ass -> 3 buttons visible, zero HUD overlaps!
    loop.enterSquadCam(ass.uid, { silent: true });
    stepFrames(14, 45);
    const bMg = document.getElementById('btn-ass-weapon-mg');
    const bGr = document.getElementById('btn-ass-weapon-grenade');
    const bRpg = document.getElementById('btn-ass-weapon-rpg');
    const barEl = document.getElementById('assault-weapon-bar');
    const overlaps = (a, b) => Boolean(a && b && !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1));
    const rBar = barEl?.getBoundingClientRect() || null;
    const overlapCheckIds = ['cam3d-bar', 'hq-strip', 'sidebar', 'cmd-bar'];
    const barHudOverlaps = overlapCheckIds.filter((id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden') && overlaps(rBar, el.getBoundingClientRect());
    });

    // Hover garrisoned enemy with MG -> baseline forecast
    s.hoverTile = { x: enInf.x, y: enInf.y };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const snapMg = { ...(r._lastTelemetrySnapshot || {}) };

    // Click Grenade button -> forecast damage rises & coverPct drops (strictly 1 card, 0 unit-plate overlaps!)
    document.getElementById('btn-ass-weapon-grenade')?.click();
    s.hoverTile = { x: enInf.x, y: enInf.y };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const snapGrenade = { ...(r._lastTelemetrySnapshot || {}) };

    // Click RPG button -> test forecast against enemy armor (or garrison if no enemy tank on map)
    let armorTarget = enInf;
    if (enArmor) {
      let openRoad2 = null;
      for (const [dx, dy] of [[-1, 0], [0, -1], [0, 1]]) {
        const nx = ass.x + dx; const ny = ass.y + dy;
        if (s.grid[ny]?.[nx]?.type === 'road' || s.grid[ny]?.[nx]?.type === 'grass') {
          openRoad2 = { x: nx, y: ny }; break;
        }
      }
      if (openRoad2) {
        enArmor.x = openRoad2.x; enArmor.y = openRoad2.y; enArmor.hp = 200; enArmor.spotted = true;
        if (enArmor.concealedFor) enArmor.concealedFor.player = false;
        s.fog.player[enArmor.y][enArmor.x] = 0;
        armorTarget = enArmor;
      }
    }
    document.getElementById('btn-ass-weapon-mg')?.click();
    s.hoverTile = { x: armorTarget.x, y: armorTarget.y };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const snapArmorMg = { ...(r._lastTelemetrySnapshot || {}) };

    document.getElementById('btn-ass-weapon-rpg')?.click();
    s.hoverTile = { x: armorTarget.x, y: armorTarget.y };
    loop._updateHoverContext();
    stepFrames(2, 30);
    const snapArmorRpg = { ...(r._lastTelemetrySnapshot || {}) };

    // Fire RPG at armorTarget -> verify shot hold engages and extra RPG damage applies!
    const hpBeforeRpg = armorTarget.hp;
    s.pendingCombat = {
      attackerId: ass.uid,
      defenderId: armorTarget.uid,
      tx: armorTarget.x,
      ty: armorTarget.y,
      preview: { valid: true, expectedDamage: snapArmorRpg.hoverFireCard?.expectedDamage || 30 }
    };
    loop.confirmCombat();
    stepFrames(1, 16);
    const telRpgShot = r3d.getSquadCamTelemetry();
    const hpAfterRpg = armorTarget.hp;

    // Exit Squad Cam -> weapon mode MUST cleanly reset to 'mg'!
    loop.exitSquadCam(true);
    const modeAfterExit = loop.uiState.assaultWeaponMode;

    return {
      barHiddenInOverview,
      buttonsPresent: Boolean(bMg && bGr && bRpg),
      barHudOverlaps,
      mgDmg: snapMg.hoverFireCard?.expectedDamage ?? 0,
      mgCov: snapMg.hoverFireCard?.coverPct ?? 0,
      grenadeDmg: snapGrenade.hoverFireCard?.expectedDamage ?? 0,
      grenadeCov: snapGrenade.hoverFireCard?.coverPct ?? 0,
      grenadePlates: snapGrenade.hoveredTargetDamagePlatesCount ?? -1,
      grenadeOverlaps: snapGrenade.hoverCardUnitPlateOverlaps ?? -1,
      grenadeMode: snapGrenade.hoverFireCard?.weaponMode || null,
      armorMgDmg: snapArmorMg.hoverFireCard?.expectedDamage ?? 0,
      armorRpgDmg: snapArmorRpg.hoverFireCard?.expectedDamage ?? 0,
      rpgPlates: snapArmorRpg.hoveredTargetDamagePlatesCount ?? -1,
      rpgOverlaps: snapArmorRpg.hoverCardUnitPlateOverlaps ?? -1,
      rpgMode: snapArmorRpg.hoverFireCard?.weaponMode || null,
      rpgShotHoldActive: telRpgShot.shotHoldActive,
      rpgShotHoldMs: telRpgShot.shotHoldRemainingMs,
      rpgDealtDmg: hpBeforeRpg - hpAfterRpg,
      modeAfterExit
    };
  });
  console.log('[CHECK 4 ASSAULT 3-MODE WEAPON BAR]', JSON.stringify(weaponBarCheck));
  if (
    !weaponBarCheck.barHiddenInOverview ||
    !weaponBarCheck.buttonsPresent ||
    weaponBarCheck.barHudOverlaps.length > 0 ||
    !(weaponBarCheck.grenadeDmg > weaponBarCheck.mgDmg) ||
    !(weaponBarCheck.grenadeCov <= weaponBarCheck.mgCov) ||
    weaponBarCheck.grenadePlates !== 1 ||
    weaponBarCheck.grenadeOverlaps !== 0 ||
    weaponBarCheck.grenadeMode !== 'grenade' ||
    !(weaponBarCheck.armorRpgDmg > weaponBarCheck.armorMgDmg) ||
    weaponBarCheck.rpgPlates !== 1 ||
    weaponBarCheck.rpgOverlaps !== 0 ||
    weaponBarCheck.rpgMode !== 'rpg' ||
    !weaponBarCheck.rpgShotHoldActive ||
    !(weaponBarCheck.rpgDealtDmg > 0) ||
    weaponBarCheck.modeAfterExit !== 'mg'
  ) {
    throw new Error(`CHECK 4 Assault weapon bar failed: ${JSON.stringify(weaponBarCheck)}`);
  }

  // ── 5. FSW Sprint Follow in SquadCam, Radio Arrival Confirmation (RU/EN) & 0 AP "Holding / Закрепился" Status ──
  const fswCheck = await page.evaluate(async () => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const hasUnitAt = (gx, gy) => s.units.some((u) => u && u.alive && u.embarkedInId === null && u.x === gx && u.y === gy);
    let sprintPair = null;
    for (let y = 2; y < s.height - 2 && !sprintPair; y++) {
      for (let x = 2; x < s.width - 3 && !sprintPair; x++) {
        if (s.grid[y][x]?.type === 'road' && s.grid[y][x + 1]?.type === 'road' && !hasUnitAt(x, y) && !hasUnitAt(x + 1, y)) {
          sprintPair = { from: { x, y }, to: { x: x + 1, y } };
        }
      }
    }
    if (!sprintPair) throw new Error('No 2-tile road pair for FSW sprint test');

    ass.x = sprintPair.from.x;
    ass.y = sprintPair.from.y;
    ass.ap = 1; // exactly 1 AP -> moving 1 tile exhausts AP to 0 ("Holding / Закрепился")!
    ass.acted = false;
    s.fog.player[sprintPair.from.y][sprintPair.from.x] = 0;
    s.fog.player[sprintPair.to.y][sprintPair.to.x] = 0;

    cam.snapToGoal(r3d.viewW, r3d.viewH);
    const savedBefore = {
      tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ,
      gx: cam.goalX, gz: cam.goalZ, yaw: cam.yaw, pitch: cam.pitch, dist: cam.distance
    };

    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(ass.uid, { silent: true });
    stepFrames(14, 45);
    const eyeBeforeMove = [...(r3d.getSquadCamTelemetry().eye || [0, 0, 0])];

    // Move ass onto adjacent road tile inside SquadCam!
    loop._lastMoveAckAtMs = 0;
    loop._lastMoveAck = null;
    loop._handleMapClick(sprintPair.to.x, sprintPair.to.y);
    stepFrames(22, 45);
    // Wait briefly so scheduled arrival radio ack timer (~680ms) fires cleanly
    await new Promise((res) => setTimeout(res, 1000));
    stepFrames(4, 45);

    const telAfterMove = r3d.getSquadCamTelemetry();
    const eyeAfterMove = [...(telAfterMove.eye || [0, 0, 0])];
    const eyeMovedDist = Math.hypot(eyeAfterMove[0] - eyeBeforeMove[0], eyeAfterMove[2] - eyeBeforeMove[2]);
    const et = telAfterMove.eyeTile;
    const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
    const isEyeInsideForeignBuilding = Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === ass.x && et.y === ass.y));
    const ackState = loop.getFswMoveAckState();
    const holdingBadgesCount = r._lastUnitMarkerStats?.holdingPositionBadgesCount || 0;
    const holdingRingsCount = r3d._lastOverlayCounts?.holdingGroundRingsCount || 0;

    // Exit SquadCam -> verify maxDrift === 0 after moving inside SquadCam!
    loop.exitSquadCam(false);
    stepFrames(18, 45);
    const maxDriftAfterSprintExit = Math.max(
      Math.abs(cam.targetX - savedBefore.tx),
      Math.abs(cam.targetY - savedBefore.ty),
      Math.abs(cam.targetZ - savedBefore.tz),
      Math.abs(cam.goalX - savedBefore.gx),
      Math.abs(cam.goalZ - savedBefore.gz),
      Math.abs(cam.yaw - savedBefore.yaw),
      Math.abs(cam.pitch - savedBefore.pitch),
      Math.abs(cam.distance - savedBefore.dist)
    );

    return {
      arrivedAtDest: ass.x === sprintPair.to.x && ass.y === sprintPair.to.y,
      apAfterMove: ass.ap,
      stayedInSquadCam: telAfterMove.active,
      eyeMovedDist: +eyeMovedDist.toFixed(2),
      isEyeInsideForeignBuilding,
      ackText: ackState?.text || null,
      ackKey: ackState?.key || null,
      holdingBadgesCount,
      holdingRingsCount,
      maxDriftAfterSprintExit
    };
  });
  console.log('[CHECK 5 FSW SPRINT FOLLOW, RADIO ACK & HOLDING]', JSON.stringify(fswCheck));
  if (
    !fswCheck.arrivedAtDest ||
    fswCheck.apAfterMove !== 0 ||
    !fswCheck.stayedInSquadCam ||
    !(fswCheck.eyeMovedDist > 0.5) ||
    fswCheck.isEyeInsideForeignBuilding ||
    !fswCheck.ackText ||
    /radio\.fsw_/i.test(fswCheck.ackText) ||
    fswCheck.holdingBadgesCount < 1 ||
    fswCheck.holdingRingsCount < 1 ||
    fswCheck.maxDriftAfterSprintExit > 1e-4
  ) {
    throw new Error(`CHECK 5 FSW sprint/radio/holding check failed: ${JSON.stringify(fswCheck)}`);
  }

  // ── 6. Шаг 2 Node 1A: «Крою сектор» (Overwatch) button visibility/non-clipping on 1280×720 + enemy-move intercept ──
  await launchBakhmut();
  const overwatchCheck = await page.evaluate(() => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    if (!ass || !enemy) throw new Error('Missing ass or enemy inf for CHECK 6');

    const hasUnitAt = (gx, gy, excl) => s.units.some((u) => u && u.alive && u.uid !== excl && u.embarkedInId === null && u.x === gx && u.y === gy);
    let pair = null;
    for (let y = 2; y < s.height - 2 && !pair; y++) {
      for (let x = 2; x < s.width - 4 && !pair; x++) {
        if (
          s.grid[y][x]?.type === 'road' &&
          s.grid[y][x + 2]?.type === 'road' &&
          !hasUnitAt(x, y, ass.uid) &&
          !hasUnitAt(x + 2, y, enemy.uid)
        ) {
          pair = { ax: x, ay: y, ex: x + 2, ey: y };
        }
      }
    }
    if (!pair) throw new Error('No clear road LOS pair for CHECK 6 overwatch');
    ass.x = pair.ax; ass.y = pair.ay; ass.ap = 3; ass.acted = false;
    enemy.x = pair.ex; enemy.y = pair.ey; enemy.hp = enemy.maxHp; enemy.alive = true; enemy.spotted = true;
    s.fog.player[pair.ay][pair.ax] = 0;
    s.fog.player[pair.ey][pair.ex] = 0;

    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(ass.uid, { silent: true });
    stepFrames(12, 45);
    loop.ui.updateHud(s, loop.uiState);

    const owBtn = document.getElementById('btn-ass-overwatch');
    const spotBtn = document.getElementById('btn-ass-spotter');
    const bar = document.getElementById('assault-weapon-bar');
    const inVp = (el) => {
      if (!el) return false;
      const rc = el.getBoundingClientRect();
      return rc.width > 20 && rc.height > 12 && rc.left >= 0 && rc.top >= 0 && rc.right <= 1280 && rc.bottom <= 720;
    };
    // Check zero overlaps between tactical buttons and other bottom HUD panels
    const hudOverlaps = [];
    const barRect = bar ? bar.getBoundingClientRect() : null;
    const panels = ['unit-inspector', 'right-tactical-dock', 'mini-map-wrap', 'top-bar'];
    for (const pid of panels) {
      const pel = document.getElementById(pid);
      if (!pel || !barRect) continue;
      const pr = pel.getBoundingClientRect();
      if (pr.width <= 0 || pr.height <= 0) continue;
      const ox = Math.min(barRect.right, pr.right) - Math.max(barRect.left, pr.left);
      const oy = Math.min(barRect.bottom, pr.bottom) - Math.max(barRect.top, pr.top);
      if (ox > 2 && oy > 2) hudOverlaps.push(`${pid}(${Math.round(ox)}x${Math.round(oy)})`);
    }

    const owBtnVisible = inVp(owBtn);
    const spotBtnVisible = inVp(spotBtn);

    // Click «Крою сектор»
    owBtn.click();
    stepFrames(6, 45);
    const apAfterOw = ass.ap;
    const owSetActive = loop.uiState.streetOverwatchIds?.has(ass.uid) || false;
    const owBadges = r._lastUnitMarkerStats?.streetOverwatchBadgesCount || 0;
    const owRings = r3d._lastOverlayCounts?.overwatchGroundRingsCount || 0;
    const owRadio = loop._lastStreetRadio?.text || '';

    // Simulate enemy moving into sector (cheb === 2, direct LOS) during enemy turn step
    const hpBeforeIntercept = enemy.hp;
    const fxCountBefore = (r3d._fx3d || []).length;
    loop._playStepEffects({
      type: 'move',
      unitId: enemy.uid,
      fromX: Math.min(s.width - 1, pair.ex + 1),
      fromY: pair.ey,
      toX: pair.ex,
      toY: pair.ey
    });
    stepFrames(4, 45);
    const hpAfterIntercept = enemy.hp;
    const owClearedAfterShot = !(loop.uiState.streetOverwatchIds?.has(ass.uid));
    const interceptInfo = loop._lastStreetOverwatchIntercept || null;
    const fxSpawned = (r3d._fx3d || []).length > fxCountBefore;

    return {
      owBtnVisible,
      spotBtnVisible,
      hudOverlaps,
      apAfterOw,
      owSetActive,
      owBadges,
      owRings,
      owRadio,
      hpBeforeIntercept,
      hpAfterIntercept,
      interceptDmg: hpBeforeIntercept - hpAfterIntercept,
      owClearedAfterShot,
      fxSpawned,
      interceptInfo
    };
  });
  console.log('[CHECK 6 OVERWATCH SECTOR INTERCEPT]', JSON.stringify(overwatchCheck));
  if (
    !overwatchCheck.owBtnVisible ||
    !overwatchCheck.spotBtnVisible ||
    overwatchCheck.hudOverlaps.length > 0 ||
    overwatchCheck.apAfterOw !== 0 ||
    !overwatchCheck.owSetActive ||
    overwatchCheck.owBadges < 1 ||
    overwatchCheck.owRings < 1 ||
    !overwatchCheck.owRadio ||
    !(overwatchCheck.interceptDmg >= 18) ||
    !overwatchCheck.owClearedAfterShot ||
    !overwatchCheck.fxSpawned
  ) {
    throw new Error(`CHECK 6 Overwatch failed: ${JSON.stringify(overwatchCheck)}`);
  }

  // ── 7. Шаг 2 Node 1B: «Целеуказание» (Spotter) boosts Mortar & HQ Artillery forecast and actual damage, clears on impact ──
  await launchBakhmut();
  const spotterCheck = await page.evaluate(() => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const mor = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
    const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'tnk'));
    if (!ass || !mor || enemies.length < 2) throw new Error('Missing ass/mor/enemies for CHECK 7');

    const tgt1 = enemies[0];
    const tgt2 = enemies[1];
    // Place ass within sight of tgt1, and mor within mortar range (dist 3..6)
    tgt1.hp = 120; tgt1.maxHp = 120; tgt1.alive = true; tgt1.spotted = true;
    s.fog.player[tgt1.y][tgt1.x] = 0;
    const placeFreeNear = (unit, cx, cy, minD, maxD) => {
      for (let d = minD; d <= maxD; d++) {
        for (let dy = -d; dy <= d; dy++) {
          for (let dx = -d; dx <= d; dx++) {
            if (Math.abs(dx) + Math.abs(dy) !== d) continue;
            const nx = cx + dx; const ny = cy + dy;
            if (nx < 1 || ny < 1 || nx >= s.width - 1 || ny >= s.height - 1) continue;
            const tt = s.grid[ny]?.[nx]?.type;
            if (tt === 'water') continue;
            const occ = s.units.some((u) => u && u.alive && u.uid !== unit.uid && u.x === nx && u.y === ny);
            if (!occ) {
              unit.x = nx; unit.y = ny;
              s.fog.player[ny][nx] = 0;
              return true;
            }
          }
        }
      }
      return false;
    };
    placeFreeNear(ass, tgt1.x, tgt1.y, 1, 2);
    placeFreeNear(mor, tgt1.x, tgt1.y, 3, 5);
    ass.ap = 3; ass.acted = false;
    mor.ap = 3; mor.acted = false; mor.ammo = 6;

    // 1) Measure Mortar forecast BEFORE designation
    loop.selectUnitById(mor.uid, { noCamera: true, silent: true });
    s.hoverTile = { x: tgt1.x, y: tgt1.y };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(4, 45);
    const morForecastBefore = r._lastHoverFireCard ? { ...r._lastHoverFireCard } : null;

    // 2) Switch to ass in SquadCam, click «Целеуказание», click tgt1
    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(ass.uid, { silent: true });
    stepFrames(8, 45);
    loop.ui.updateHud(s, loop.uiState);
    document.getElementById('btn-ass-spotter')?.click();
    const armedMode = loop.uiState.spotterAimMode;
    loop._handleMapClick(tgt1.x, tgt1.y);
    stepFrames(6, 45);

    const spotterAfterMark = loop.uiState.spotterTarget ? { ...loop.uiState.spotterTarget } : null;
    const spotterMarkerDrawn = Boolean(r3d._lastOverlayCounts?.spotterTargetMarkerDrawn);
    const spotterBadges = r._lastUnitMarkerStats?.spotterMarkedBadgesCount || 0;
    const spotRadio = loop._lastStreetRadio?.text || '';

    // 3) Measure Mortar forecast AFTER designation
    loop.exitSquadCam(true);
    loop.selectUnitById(mor.uid, { noCamera: true, silent: true });
    s.hoverTile = { x: tgt1.x, y: tgt1.y };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(4, 45);
    const morForecastAfter = r._lastHoverFireCard ? { ...r._lastHoverFireCard } : null;

    // 4) Fire Mortar at designated target -> verify boosted damage AND spotter cleared!
    const hpBeforeMor = tgt1.hp;
    loop._handleMapClick(tgt1.x, tgt1.y);
    if (s.pendingCombat) loop.confirmCombat();
    stepFrames(36, 50);
    const hpAfterMor = tgt1.hp;
    const morActualDmg = hpBeforeMor - hpAfterMor;
    const spotClearedAfterMor = loop.uiState.spotterTarget === null;

    // 5) Test HQ Artillery with Spotter Designation on tgt2
    tgt2.hp = 140; tgt2.maxHp = 140; tgt2.alive = true; tgt2.spotted = true;
    s.fog.player[tgt2.y][tgt2.x] = 0;
    placeFreeNear(ass, tgt2.x, tgt2.y, 1, 2);
    ass.ap = 3; ass.acted = false;
    s.hqSupport.player.hq_artillery.cooldownLeft = 0;
    s.hqSupport.player.hq_artillery.usesLeft = Math.max(2, s.hqSupport.player.hq_artillery.usesLeft || 0);
    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.uiState.spotterAimMode = true;
    loop.designateSpotterTarget(tgt2.x, tgt2.y);

    // Measure HQ artillery forecast with spotter
    loop.toggleHqMode('hq_artillery');
    s.hoverTile = { x: tgt2.x, y: tgt2.y };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(4, 45);
    const hqForecastAfter = r._lastHoverFireCard ? { ...r._lastHoverFireCard } : null;

    const hpBeforeHq = tgt2.hp;
    loop._handleMapClick(tgt2.x, tgt2.y);
    stepFrames(4, 45);
    const hpAfterHq = tgt2.hp;
    const hqActualDmg = hpBeforeHq - hpAfterHq;
    const spotClearedAfterHq = loop.uiState.spotterTarget === null;

    return {
      armedMode,
      spotterAfterMark,
      spotterMarkerDrawn,
      spotterBadges,
      spotRadio,
      morBeforeDmg: morForecastBefore?.expectedDamage ?? null,
      morAfterDmg: morForecastAfter?.expectedDamage ?? null,
      morSpotTagged: Boolean(morForecastAfter?.spotterDesignated),
      morActualDmg,
      spotClearedAfterMor,
      hqAfterDmg: hqForecastAfter?.expectedDamage ?? null,
      hqSpotTagged: Boolean(hqForecastAfter?.spotterDesignated),
      hqActualDmg,
      spotClearedAfterHq
    };
  });
  console.log('[CHECK 7 SPOTTER DESIGNATION & ARTY BONUS]', JSON.stringify(spotterCheck));
  if (
    !spotterCheck.armedMode ||
    !spotterCheck.spotterAfterMark ||
    !spotterCheck.spotterMarkerDrawn ||
    spotterCheck.spotterBadges < 1 ||
    !spotterCheck.spotRadio ||
    !(spotterCheck.morAfterDmg > spotterCheck.morBeforeDmg) ||
    !(spotterCheck.morAfterDmg - spotterCheck.morBeforeDmg >= 15) ||
    !spotterCheck.morSpotTagged ||
    !(spotterCheck.morActualDmg > spotterCheck.morBeforeDmg) ||
    !spotterCheck.spotClearedAfterMor ||
    !spotterCheck.hqSpotTagged ||
    !(spotterCheck.hqActualDmg >= 30) ||
    !spotterCheck.spotClearedAfterHq
  ) {
    throw new Error(`CHECK 7 Spotter failed: ${JSON.stringify(spotterCheck)}`);
  }

  // ── 8. Шаг 2 Node 2: Points of Interest (2–4 POIs in buildings/ruins), «Обыскать» button, 4 bonuses & clean reset ──
  await launchBakhmut();
  const poiAndResetCheck = await page.evaluate(() => {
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

    stepFrames(6, 45);
    const initialPois = (loop.uiState.pois || []).map((p) => ({ ...p }));
    const allInBuildingsOrRuins = initialPois.every((p) => {
      const tt = s.grid[p.y]?.[p.x]?.type;
      return tt === 'building' || tt === 'ruins';
    });
    const initialPoiMarkers = r3d._lastOverlayCounts?.poiGroundMarkersCount || 0;
    const idleArrowsWithPois = r3d._lastOverlayCounts?.totalMapArrows3d || 0;

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'tnk'));
    if (!ass || !enemy || initialPois.length < 2) throw new Error('Missing ass/enemy/POIs for CHECK 8');

    // Place ass on first POI (trophy) and verify «Обыскать» button appears cleanly in SquadCam on 1280×720
    const poi0 = loop.uiState.pois[0];
    ass.x = poi0.x; ass.y = poi0.y; ass.ap = 3; ass.acted = false;
    s.fog.player[poi0.y][poi0.x] = 0;
    // Place enemy on a free adjacent tile (dist 1 -> guaranteed clear LOS from poi0!)
    const adjDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    let ex = Math.min(s.width - 2, poi0.x + 1);
    let ey = poi0.y;
    for (const [dx, dy] of adjDirs) {
      const nx = poi0.x + dx; const ny = poi0.y + dy;
      if (nx < 1 || ny < 1 || nx >= s.width - 1 || ny >= s.height - 1) continue;
      if (s.grid[ny]?.[nx]?.type === 'water') continue;
      const occ = s.units.some((u) => u && u.alive && u.uid !== enemy.uid && u.uid !== ass.uid && u.x === nx && u.y === ny);
      if (!occ) { ex = nx; ey = ny; break; }
    }
    enemy.x = ex; enemy.y = ey; enemy.hp = 120; enemy.maxHp = 120; enemy.alive = true; enemy.spotted = true;
    s.fog.player[ey][ex] = 0;

    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(ass.uid, { silent: true });
    loop.setAssaultWeaponMode('rpg', { silent: true });
    s.hoverTile = { x: ex, y: ey };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(6, 45);
    loop.ui.updateHud(s, loop.uiState);
    const rpgDmgBeforeTrophy = r._lastHoverFireCard?.expectedDamage ?? null;

    const searchBtn = document.getElementById('btn-ass-poi-search');
    const sr = searchBtn ? searchBtn.getBoundingClientRect() : null;
    const searchBtnVisible = Boolean(sr && sr.width > 20 && sr.height > 12 && sr.left >= 0 && sr.right <= 1280 && sr.bottom <= 720);

    // Click «Обыскать» on trophy POI
    searchBtn.click();
    stepFrames(6, 45);
    const poi0Consumed = Boolean(poi0.searched);
    const searchBtnGoneAfter = !document.getElementById('btn-ass-poi-search');
    const markersAfterFirst = r3d._lastOverlayCounts?.poiGroundMarkersCount || 0;
    const trophyActive = loop.uiState.trophyChargeUnitIds?.has(ass.uid) || false;
    const trophyBadges = r._lastUnitMarkerStats?.trophyChargeBadgesCount || 0;
    s.hoverTile = { x: ex, y: ey };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(4, 45);
    const rpgDmgAfterTrophy = r._lastHoverFireCard?.expectedDamage ?? null;
    const rpgTrophyTagged = Boolean(r._lastHoverFireCard?.trophyBoosted);

    // Verify remaining 3 POI kinds (intel, medkit, sigint) deterministically
    const extraPoiResults = {};
    for (let i = 1; i < loop.uiState.pois.length; i++) {
      const p = loop.uiState.pois[i];
      ass.x = p.x; ass.y = p.y; ass.ap = 3;
      if (p.kind === 'medkit') ass.hp = Math.max(10, ass.maxHp - 30);
      if (p.kind === 'sigint') s.hqSupport.player.hq_artillery.cooldownLeft = 2;
      if (p.kind === 'intel') {
        const fx = Math.min(s.width - 2, p.x + 3);
        if (s.fog.player[p.y]) s.fog.player[p.y][fx] = 1;
      }
      const res = loop.searchCurrentPoi(ass.uid);
      extraPoiResults[p.kind] = {
        ok: Boolean(res?.ok),
        healedHp: res?.healedHp ?? null,
        revealedTiles: res?.revealedTiles ?? null,
        hqArtCdAfter: p.kind === 'sigint' ? s.hqSupport.player.hq_artillery.cooldownLeft : null
      };
    }

    // Arm overwatch + spotter + trophy, then call resetMatch() and verify 100% clean reset!
    loop.uiState.streetOverwatchIds.add(ass.uid);
    loop.uiState.spotterTarget = { x: ex, y: ey, unitId: enemy.uid, designatedByUid: ass.uid, turn: s.turn };
    loop.uiState.spotterAimMode = true;
    loop.uiState.trophyChargeUnitIds.add(ass.uid);
    loop.resetMatch();
    stepFrames(6, 45);
    const afterReset = {
      owSize: loop.uiState.streetOverwatchIds?.size ?? -1,
      spotterTarget: loop.uiState.spotterTarget,
      spotterAimMode: loop.uiState.spotterAimMode,
      trophySize: loop.uiState.trophyChargeUnitIds?.size ?? -1,
      poisCount: (loop.uiState.pois || []).length,
      poisUnsearched: (loop.uiState.pois || []).every((p) => p && !p.searched)
    };

    // Verify returnToMenu() also clears POIs & all street tactical state cleanly
    loop.returnToMenu();
    const afterMenu = {
      owSize: loop.uiState.streetOverwatchIds?.size ?? -1,
      spotterTarget: loop.uiState.spotterTarget,
      trophySize: loop.uiState.trophyChargeUnitIds?.size ?? -1,
      poisCount: (loop.uiState.pois || []).length
    };

    return {
      initialPoiCount: initialPois.length,
      initialPoiKinds: initialPois.map((p) => p.kind),
      allInBuildingsOrRuins,
      initialPoiMarkers,
      idleArrowsWithPois,
      searchBtnVisible,
      poi0Consumed,
      searchBtnGoneAfter,
      markersAfterFirst,
      trophyActive,
      trophyBadges,
      rpgDmgBeforeTrophy,
      rpgDmgAfterTrophy,
      rpgTrophyTagged,
      extraPoiResults,
      afterReset,
      afterMenu
    };
  });
  console.log('[CHECK 8 POI BUILDING SEARCH & CLEAN RESET]', JSON.stringify(poiAndResetCheck));
  if (
    poiAndResetCheck.initialPoiCount < 2 ||
    poiAndResetCheck.initialPoiCount > 4 ||
    !poiAndResetCheck.allInBuildingsOrRuins ||
    poiAndResetCheck.initialPoiMarkers !== poiAndResetCheck.initialPoiCount ||
    poiAndResetCheck.idleArrowsWithPois !== 0 ||
    !poiAndResetCheck.searchBtnVisible ||
    !poiAndResetCheck.poi0Consumed ||
    !poiAndResetCheck.searchBtnGoneAfter ||
    poiAndResetCheck.markersAfterFirst !== poiAndResetCheck.initialPoiCount - 1 ||
    !poiAndResetCheck.trophyActive ||
    poiAndResetCheck.trophyBadges < 1 ||
    !(poiAndResetCheck.rpgDmgAfterTrophy === poiAndResetCheck.rpgDmgBeforeTrophy + 14) ||
    !poiAndResetCheck.rpgTrophyTagged ||
    !poiAndResetCheck.extraPoiResults.intel?.ok ||
    !(poiAndResetCheck.extraPoiResults.intel?.revealedTiles > 0) ||
    !poiAndResetCheck.extraPoiResults.medkit?.ok ||
    !(poiAndResetCheck.extraPoiResults.medkit?.healedHp >= 22) ||
    !poiAndResetCheck.extraPoiResults.sigint?.ok ||
    poiAndResetCheck.extraPoiResults.sigint?.hqArtCdAfter !== 1 ||
    poiAndResetCheck.afterReset.owSize !== 0 ||
    poiAndResetCheck.afterReset.spotterTarget !== null ||
    poiAndResetCheck.afterReset.spotterAimMode !== false ||
    poiAndResetCheck.afterReset.trophySize !== 0 ||
    poiAndResetCheck.afterReset.poisCount < 2 ||
    !poiAndResetCheck.afterReset.poisUnsearched ||
    poiAndResetCheck.afterMenu.owSize !== 0 ||
    poiAndResetCheck.afterMenu.spotterTarget !== null ||
    poiAndResetCheck.afterMenu.trophySize !== 0 ||
    poiAndResetCheck.afterMenu.poisCount !== 0
  ) {
    throw new Error(`CHECK 8 POI & Reset failed: ${JSON.stringify(poiAndResetCheck)}`);
  }

  // ── 9. Шаг 3 Node 1: 4-Rank Veterancy (recruit -> seasoned -> veteran -> guard), Perks, Gold Ring/Plate & Clean Reset ──
  await launchBakhmut();
  const vetCheck = await page.evaluate(() => {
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

    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'tnk'));
    if (!ass || !enemy) throw new Error('Missing ass/enemy for CHECK 9');

    // Find a building/ruins tile for cover resilience & urban stealth test
    let coverTile = null;
    for (let y = 2; y < s.height - 2 && !coverTile; y++) {
      for (let x = 2; x < s.width - 3 && !coverTile; x++) {
        const tt = s.grid[y]?.[x]?.type;
        if (tt === 'building' || tt === 'ruins') {
          const occ = s.units.some((u) => u && u.alive && u.uid !== ass.uid && u.x === x && u.y === y);
          if (!occ) coverTile = { x, y };
        }
      }
    }
    if (!coverTile) throw new Error('No building/ruins tile for CHECK 9');
    ass.x = coverTile.x; ass.y = coverTile.y; ass.hp = ass.maxHp; ass.ap = 3; ass.acted = false;
    s.fog.player[coverTile.y][coverTile.x] = 0;

    // Place enemy adjacent for baseline forecast comparison
    const ex = Math.min(s.width - 2, coverTile.x + 1);
    const ey = coverTile.y;
    enemy.x = ex; enemy.y = ey; enemy.hp = 160; enemy.maxHp = 160; enemy.alive = true; enemy.spotted = true;
    s.fog.player[ey][ex] = 0;

    loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
    s.hoverTile = { x: ex, y: ey };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(4, 45);
    const rank0 = { ...loop.getUnitVeterancy(ass.uid) };
    const dmgAtRank0 = r._lastHoverFireCard?.expectedDamage ?? null;

    // Rank 1: Seasoned (100 XP) + Perk «Стойкость» (-15% incoming dmg in cover)
    const promo1 = loop.awardUnitXp(ass.uid, 100, 'test_seasoned');
    loop.ui.updateHud(s, loop.uiState);
    stepFrames(4, 45);
    const badgeAtRank1 = document.getElementById('insp-vet-rank-badge')?.textContent || '';
    const platesAtRank1 = r._lastUnitMarkerStats?.veteranRankPlatesCount || 0;
    // Simulate enemy dealing 40 damage to ass inside cover
    ass.hp = ass.maxHp - 40;
    const hpBeforeMit = ass.hp;
    loop._playStepEffects({
      type: 'fire',
      unitId: enemy.uid,
      fromX: ex,
      fromY: ey,
      toX: ass.x,
      toY: ass.y,
      events: [{ type: 'damage', x: ass.x, y: ass.y, targetId: ass.uid, damage: 40, killed: false }]
    });
    const mitRec = loop._lastCoverMitigation ? { ...loop._lastCoverMitigation } : null;
    const hpAfterMit = ass.hp;

    // Rank 2: Veteran (220 XP) + Perk «Ловкость» (+1 AP) + «Маскировка» (urban stealth when enemy > 2 tiles) + Gold Plate & Ring
    const apBeforeVet = ass.ap;
    const promo2 = loop.awardUnitXp(ass.uid, 120, 'test_veteran');
    const apAfterVet = ass.ap;
    // Move all enemies far enough (> 2 Manhattan) and verify urban stealth triggers
    const savedEnemyPos = s.units.filter((u) => u && u.alive && u.team === 'enemy').map((u) => ({ u, x: u.x, y: u.y }));
    for (const item of savedEnemyPos) {
      if (Math.abs(item.u.x - ass.x) + Math.abs(item.u.y - ass.y) <= 2) {
        item.u.x = Math.min(s.width - 1, ass.x + 5);
      }
    }
    ass.concealedFor = { enemy: false };
    loop._applyVeterancyUrbanStealth(s);
    const urbanStealthActive = Boolean(ass.concealedFor?.enemy === true);
    for (const item of savedEnemyPos) { item.u.x = item.x; item.u.y = item.y; }

    s.hoverTile = null;
    loop._updateHoverContext();
    stepFrames(5, 45);
    const goldPlatesAtRank2 = r._lastUnitMarkerStats?.goldBorderPlatesCount || 0;
    const vetRingsAtRank2 = r3d._lastOverlayCounts?.veteranGroundRingsCount || 0;
    const idleArrowsWithVet = r3d._lastOverlayCounts?.totalMapArrows3d || 0;

    // Rank 3: Guard (360 XP) + Perk «Гвардия» (+10% dmg in forecast & actual combat)
    const promo3 = loop.awardUnitXp(ass.uid, 140, 'test_guard');
    loop.ui.updateHud(s, loop.uiState);
    s.hoverTile = { x: ex, y: ey };
    loop._recomputeHighlights();
    loop._updateHoverContext();
    stepFrames(5, 45);
    const badgeAtRank3 = document.getElementById('insp-vet-rank-badge')?.textContent || '';
    const cardAtRank3 = r._lastHoverFireCard ? { ...r._lastHoverFireCard } : null;

    // Actual attack as Guard -> verify damage + XP gain (+35)
    const xpBeforeShot = loop.getUnitVeterancy(ass.uid).xp;
    const hpBeforeGuardShot = enemy.hp;
    loop._handleMapClick(ex, ey);
    if (s.pendingCombat) loop.confirmCombat();
    stepFrames(6, 45);
    const guardActualDmg = hpBeforeGuardShot - enemy.hp;
    const xpAfterShot = loop.getUnitVeterancy(ass.uid).xp;

    // Clean reset via resetMatch()
    loop.resetMatch();
    stepFrames(4, 45);
    const vetSizeAfterReset = loop.uiState.unitVeterancy?.size ?? -1;
    const freshAss = loop.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const freshRank = freshAss ? loop.getUnitVeterancy(freshAss.uid).rank : -1;

    return {
      rank0,
      dmgAtRank0,
      promo1Rank: promo1?.rank,
      promo1Id: promo1?.id,
      badgeAtRank1,
      platesAtRank1,
      mitigatedHp: hpAfterMit - hpBeforeMit,
      mitRec,
      promo2Rank: promo2?.rank,
      promo2Id: promo2?.id,
      apDeltaAtVet: apAfterVet - apBeforeVet,
      urbanStealthActive,
      goldPlatesAtRank2,
      vetRingsAtRank2,
      idleArrowsWithVet,
      promo3Rank: promo3?.rank,
      promo3Id: promo3?.id,
      badgeAtRank3,
      dmgAtRank3: cardAtRank3?.expectedDamage ?? null,
      guardBoostedCard: Boolean(cardAtRank3?.guardBoosted),
      guardActualDmg,
      xpGainOnShot: xpAfterShot - xpBeforeShot,
      vetSizeAfterReset,
      freshRank
    };
  });
  console.log('[CHECK 9 VETERANCY 4-RANKS, PERKS & RESET]', JSON.stringify(vetCheck));
  if (
    vetCheck.rank0.rank !== 0 ||
    vetCheck.rank0.id !== 'recruit' ||
    vetCheck.promo1Rank !== 1 ||
    vetCheck.promo1Id !== 'seasoned' ||
    !vetCheck.badgeAtRank1 ||
    vetCheck.platesAtRank1 < 1 ||
    vetCheck.mitigatedHp !== 6 ||
    vetCheck.promo2Rank !== 2 ||
    vetCheck.promo2Id !== 'veteran' ||
    vetCheck.apDeltaAtVet !== 1 ||
    !vetCheck.urbanStealthActive ||
    vetCheck.goldPlatesAtRank2 < 1 ||
    vetCheck.vetRingsAtRank2 < 1 ||
    vetCheck.idleArrowsWithVet !== 0 ||
    vetCheck.promo3Rank !== 3 ||
    vetCheck.promo3Id !== 'guard' ||
    !vetCheck.badgeAtRank3 ||
    !vetCheck.guardBoostedCard ||
    !(vetCheck.dmgAtRank3 > vetCheck.dmgAtRank0) ||
    !(vetCheck.guardActualDmg > 0) ||
    !(vetCheck.xpGainOnShot >= 35) ||
    vetCheck.vetSizeAfterReset !== 0 ||
    vetCheck.freshRank !== 0
  ) {
    throw new Error(`CHECK 9 Veterancy failed: ${JSON.stringify(vetCheck)}`);
  }

  // ── 10. Шаг 3 Node 2: Class Rollout of Calibrated SquadCam + FSW Move Follow, Radio Ack & Holding (`inf`, `tnk`, `mor`) ──
  await launchBakhmut();
  const classRolloutCheck = await page.evaluate(async () => {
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

    const hasUnitAt = (gx, gy, excl) => s.units.some((u) => u && u.alive && u.uid !== excl && u.embarkedInId === null && u.x === gx && u.y === gy);
    let roadPair = null;
    for (let y = 2; y < s.height - 2 && !roadPair; y++) {
      for (let x = 2; x < s.width - 3 && !roadPair; x++) {
        if (s.grid[y][x]?.type === 'road' && s.grid[y][x + 1]?.type === 'road' && !hasUnitAt(x, y, -1) && !hasUnitAt(x + 1, y, -1)) {
          roadPair = { ax: x, ay: y, bx: x + 1, by: y };
        }
      }
    }
    if (!roadPair) throw new Error('No 2-tile road pair for CHECK 10');

    const classes = ['inf', 'tnk', 'mor'];
    const results = [];
    for (const typeId of classes) {
      const u = s.units.find((unit) => unit && unit.alive && unit.team === 'player' && unit.typeId === typeId);
      if (!u) throw new Error(`Missing class ${typeId} on bakhmut`);
      const origX = u.x; const origY = u.y;
      u.x = roadPair.ax; u.y = roadPair.ay; u.ap = 1; u.acted = false;
      s.fog.player[roadPair.ay][roadPair.ax] = 0;
      s.fog.player[roadPair.by][roadPair.bx] = 0;

      cam.snapToGoal(r3d.viewW, r3d.viewH);
      const saved = {
        tx: cam.targetX, ty: cam.targetY, tz: cam.targetZ,
        gx: cam.goalX, gz: cam.goalZ, yaw: cam.yaw, pitch: cam.pitch, dist: cam.distance
      };

      loop.selectUnitById(u.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(u.uid, { silent: true });
      stepFrames(16, 45);
      loop.ui.updateHud(s, loop.uiState);

      const tel = r3d.getSquadCamTelemetry();
      const et = tel.eyeTile;
      const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
      const isEyeInsideForeignBuilding = Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === u.x && et.y === u.y));
      const spUnit = r3d.projectTileToScreen(s, u.x, u.y, 0.4);
      const bar = document.getElementById('center-ability-bar');
      const barRect = bar ? bar.getBoundingClientRect() : null;
      const canvasRect = r.canvas.getBoundingClientRect();
      const barTopCanvasY = barRect ? (barRect.top - canvasRect.top) : r.viewH;
      const clearanceAboveBarPx = spUnit ? Math.round(barTopCanvasY - spUnit.y) : -999;

      // HUD overlap check for #center-ability-bar at 1280×720
      const hudOverlaps = [];
      if (barRect) {
        if (barRect.left < 0 || barRect.right > 1280 || barRect.bottom > 720) hudOverlaps.push('viewport_clip');
        for (const pid of ['unit-inspector', 'right-tactical-dock', 'mini-map-wrap', 'top-bar']) {
          const pel = document.getElementById(pid);
          if (!pel) continue;
          const pr = pel.getBoundingClientRect();
          if (pr.width <= 0 || pr.height <= 0) continue;
          const ox = Math.min(barRect.right, pr.right) - Math.max(barRect.left, pr.left);
          const oy = Math.min(barRect.bottom, pr.bottom) - Math.max(barRect.top, pr.top);
          if (ox > 2 && oy > 2) hudOverlaps.push(`${pid}(${Math.round(ox)}x${Math.round(oy)})`);
        }
      }

      const eyeBefore = [...(tel.eye || [0, 0, 0])];
      const audioIn = loop.getSquadCamAudioState();
      const lightScaleIn = Number((tel.lightScale ?? 1).toFixed(2));

      // Move 1 tile inside SquadCam -> verify follow + arrival radio ack + Holding status at 0 AP!
      loop._lastMoveAckAtMs = 0;
      loop._lastMoveAck = null;
      loop._handleMapClick(roadPair.bx, roadPair.by);
      stepFrames(22, 45);
      await new Promise((res) => setTimeout(res, 1000));
      stepFrames(4, 45);

      const telAfterMove = r3d.getSquadCamTelemetry();
      const eyeAfter = [...(telAfterMove.eye || [0, 0, 0])];
      const eyeMovedDist = +Math.hypot(eyeAfter[0] - eyeBefore[0], eyeAfter[2] - eyeBefore[2]).toFixed(2);
      const ackState = loop.getFswMoveAckState();
      const holdingBadges = r._lastUnitMarkerStats?.holdingPositionBadgesCount || 0;
      const holdingRings = r3d._lastOverlayCounts?.holdingGroundRingsCount || 0;

      // Exit SquadCam -> verify exact 0 drift!
      loop.exitSquadCam(false);
      stepFrames(18, 45);
      const maxDrift = Math.max(
        Math.abs(cam.targetX - saved.tx),
        Math.abs(cam.targetY - saved.ty),
        Math.abs(cam.targetZ - saved.tz),
        Math.abs(cam.goalX - saved.gx),
        Math.abs(cam.goalZ - saved.gz),
        Math.abs(cam.yaw - saved.yaw),
        Math.abs(cam.pitch - saved.pitch),
        Math.abs(cam.distance - saved.dist)
      );

      // Restore original tile so next class can test the same clean road pair
      u.x = origX; u.y = origY; u.ap = 3;
      results.push({
        typeId,
        active: tel.active,
        eyeY: +(tel.eye?.[1] || 0).toFixed(2),
        isEyeInsideForeignBuilding,
        clearanceAboveBarPx,
        hudOverlaps,
        lightScaleIn,
        audioCutoffHz: audioIn?.cutoffHz || 0,
        arrived: u.ap === 3 && telAfterMove.active,
        eyeMovedDist,
        ackText: ackState?.text || null,
        holdingBadges,
        holdingRings,
        maxDrift
      });
    }

    // Also confirm `inf` standing on a POI tile in SquadCam gets the «Обыскать» button unclipped
    const inf = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const poi0 = loop.uiState.pois?.[0];
    let infPoiBtnVisible = false;
    if (inf && poi0) {
      inf.x = poi0.x; inf.y = poi0.y; inf.ap = 3;
      loop.selectUnitById(inf.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(inf.uid, { silent: true });
      stepFrames(8, 45);
      loop.ui.updateHud(s, loop.uiState);
      const sb = document.getElementById('btn-ass-poi-search');
      const sr = sb ? sb.getBoundingClientRect() : null;
      infPoiBtnVisible = Boolean(sr && sr.width > 20 && sr.height > 12 && sr.left >= 0 && sr.right <= 1280 && sr.bottom <= 720);
      loop.exitSquadCam(true);
    }

    return { results, infPoiBtnVisible };
  });
  console.log('[CHECK 10 CLASS ROLLOUT SQUADCAM & FSW]', JSON.stringify(classRolloutCheck));
  for (const rc of classRolloutCheck.results) {
    if (
      !rc.active ||
      rc.isEyeInsideForeignBuilding ||
      !(rc.clearanceAboveBarPx > 25) ||
      rc.hudOverlaps.length > 0 ||
      rc.lightScaleIn !== 0.82 ||
      rc.audioCutoffHz !== 780 ||
      !rc.arrived ||
      !(rc.eyeMovedDist > 0.5) ||
      !rc.ackText ||
      rc.holdingBadges < 1 ||
      rc.holdingRings < 1 ||
      rc.maxDrift > 1e-4
    ) {
      throw new Error(`CHECK 10 Class rollout failed for ${rc.typeId}: ${JSON.stringify(rc)}`);
    }
  }
  if (!classRolloutCheck.infPoiBtnVisible) {
    throw new Error(`CHECK 10 inf POI search button failed: ${JSON.stringify(classRolloutCheck)}`);
  }

  if (pageErrors.length > 0 || consoleErrors.length > 0) {
    throw new Error(`Runtime errors: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}`);
  }
  console.log('[test_v11_assault_street_mode] 100% PASS — all 10 checks (ass framing, 360° pick, hover, weapon bar, FSW, Overwatch, Spotter, POI, 4-rank Veterancy & inf/tnk/mor SquadCam rollout) verified (0 errors)!');
} finally {
  await browser.close();
  server.close();
}

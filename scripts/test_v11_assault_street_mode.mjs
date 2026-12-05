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

  if (pageErrors.length > 0 || consoleErrors.length > 0) {
    throw new Error(`Runtime errors: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}`);
  }
  console.log('[test_v11_assault_street_mode] 100% PASS — ass framing, 8-neighbor 360° pick, hover anti-overlap, shot hold, 3-mode weapon bar, FSW sprint/radio/holding & lower-world atmosphere verified (0 errors)!');
} finally {
  await browser.close();
  server.close();
}

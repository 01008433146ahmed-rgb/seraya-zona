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
const SHOT_DIR = process.env.STAGE2_SHOT_DIR || '';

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
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
}

async function runAuditAtViewport(browser, url, width, height) {
  const vpTag = `${width}x${height}`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(e.message || String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  // Start Bakhmut Polygon cleanly in Overview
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
    loop.exitSquadCam?.(true, { manual: true });
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.state?.units?.length > 0 && window.__gzLoop?.renderer?.renderer3d), { timeout: 20000 });
  await page.waitForTimeout(550);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ── PART A: Danger Cones (Idle = 0 -> Move Hover > 0 -> Aim Hover > 0 -> Mouseleave = 0) ──
  // 1. Ensure clean idle state
  await page.evaluate(async () => {
    const cv = document.getElementById('game-canvas');
    cv?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
  });

  const idleCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    return {
      dangerCones: r3d.getDangerConeTelemetry(),
      idleArrows: Number(r._lastAimArrowDraws || 0),
      foundationRedRingDraws: Number(r3d._lastFoundationRedRingDraws || 0),
      facadeOvalDraws: Number(r3d._lastFacadeOvalDraws || 0),
      roofRectFramesDrawn: Number(r._lastRoofRectFramesDrawn || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });
  assert(idleCheck.dangerCones.activeDangerCones === 0, `Idle activeDangerCones expected 0, got ${JSON.stringify(idleCheck.dangerCones)}`);
  assert(idleCheck.idleArrows === 0, `Idle arrows expected 0, got ${idleCheck.idleArrows}`);
  assert(idleCheck.foundationRedRingDraws === 0 && idleCheck.facadeOvalDraws === 0 && idleCheck.roofRectFramesDrawn === 0, `Visual regressions in idle: ${JSON.stringify(idleCheck)}`);

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage2_idle_clean_1920x1080.png'), type: 'png' });
  }

  // 2. Find a reachable move tile exposed to a visible enemy (or stage a visible road enemy overlooking a move tile)
  const hoverSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const su = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    loop.selectUnitById(su.uid, { forceCenter: false });
    loop._recomputeHighlights();

    // Ensure there is a visible enemy on a clear open road tile near su's move highlights
    const moves = s.highlights?.move || [];
    let bestTile = null;
    let visEnemy = null;

    const findExposedMove = () => {
      const enemies = s.units.filter((e) => e && e.alive && e.team === 'enemy' && e.embarkedInId == null && (e.spotted || s.fog?.player?.[e.y]?.[e.x] !== 1));
      for (const mv of moves) {
        for (const e of enemies) {
          const dist = Math.abs(e.x - mv.x) + Math.abs(e.y - mv.y);
          if (dist >= 2 && dist <= 5) {
            // Trigger hover context check
            loop._lastHoverKey = '';
            s.hoverTile = { x: mv.x, y: mv.y };
            loop._updateHoverContext();
            if (loop.uiState.hoverReachableMove && (loop.uiState.hoverIncomingFireFan?.length || 0) > 0) {
              return { mv, enemy: e };
            }
          }
        }
      }
      return null;
    };

    let found = findExposedMove();
    if (!found && moves.length > 0) {
      // Find an open road tile 3 tiles away from a reachable move tile and reveal/position an enemy there
      const en = s.units.find((e) => e && e.alive && e.team === 'enemy' && e.typeId !== 'fpv' && e.typeId !== 'uav');
      if (en) {
        for (const mv of moves) {
          const cands = [
            { x: mv.x + 3, y: mv.y },
            { x: mv.x - 3, y: mv.y },
            { x: mv.x, y: mv.y - 3 },
            { x: mv.x, y: mv.y + 3 }
          ];
          for (const c of cands) {
            const tile = s.grid?.[c.y]?.[c.x];
            if (!tile || (tile.type !== 'road' && tile.type !== 'grass')) continue;
            if (s.units.some((u) => u && u.alive && u.x === c.x && u.y === c.y)) continue;
            // Clear line tiles to road if needed
            const dx = Math.sign(c.x - mv.x);
            const dy = Math.sign(c.y - mv.y);
            let clear = true;
            for (let k = 1; k < 3; k++) {
              const mid = s.grid?.[mv.y + dy * k]?.[mv.x + dx * k];
              if (!mid || mid.type === 'building' || mid.type === 'urban_block') {
                clear = false;
                break;
              }
            }
            if (!clear) continue;
            en.x = c.x;
            en.y = c.y;
            en.spotted = true;
            if (en.concealedFor) en.concealedFor.player = false;
            if (s.fog?.player?.[c.y]) s.fog.player[c.y][c.x] = 0;
            loop._recomputeHighlights();
            loop._lastHoverKey = '';
            s.hoverTile = { x: mv.x, y: mv.y };
            loop._updateHoverContext();
            if (loop.uiState.hoverReachableMove && (loop.uiState.hoverIncomingFireFan?.length || 0) > 0) {
              found = { mv, enemy: en };
              break;
            }
          }
          if (found) break;
        }
      }
    }

    if (!found) return { ok: false };
    bestTile = found.mv;
    visEnemy = found.enemy;

    // Center overview neatly on midpoint between hovered move tile and enemy so full flat red cone is visible
    const midX = (bestTile.x + visEnemy.x) * 0.5;
    const midY = (bestTile.y + visEnemy.y) * 0.5;
    r3d.camera.centerOnTile(midX, midY, 0, true);
    r3d.camera.goalDistance = 16.5;
    r3d.camera.snapToGoal();

    // Clear hover first so we test REAL pointer movement onto the tile
    const cv = document.getElementById('game-canvas');
    cv?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    const spMove = r3d.projectTileToScreen(s, bestTile.x, bestTile.y, 0.05);
    const spEnemy = r3d.projectTileToScreen(s, visEnemy.x, visEnemy.y, 0.35);
    return {
      ok: Boolean(spMove && spMove.visible),
      suUid: su.uid,
      moveTile: { x: bestTile.x, y: bestTile.y },
      enemyUid: visEnemy.uid,
      enemyTile: { x: visEnemy.x, y: visEnemy.y },
      spMove,
      spEnemy
    };
  });
  assert(hoverSetup.ok, `Could not find/project exposed move tile for danger cone test`);

  // Move real mouse onto the exposed movement tile!
  await page.mouse.move(hoverSetup.spMove.x, hoverSetup.spMove.y);
  await page.waitForTimeout(140);
  const moveHoverCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    return {
      dangerCones: r3d.getDangerConeTelemetry(),
      hoverTile: loop.state.hoverTile,
      hoverReachableMove: Boolean(loop.uiState.hoverReachableMove),
      fanCount: loop.uiState.hoverIncomingFireFan?.length || 0,
      foundationRedRingDraws: Number(r3d._lastFoundationRedRingDraws || 0)
    };
  });
  assert(moveHoverCheck.dangerCones.activeDangerCones > 0, `Move-hover expected activeDangerCones > 0, got ${JSON.stringify(moveHoverCheck)}`);
  assert(moveHoverCheck.dangerCones.mode === 'move_hover', `Move-hover expected mode='move_hover', got ${moveHoverCheck.dangerCones.mode}`);
  assert(moveHoverCheck.foundationRedRingDraws === 0, `Foundation red rings must stay 0 during hover, got ${moveHoverCheck.foundationRedRingDraws}`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage2_danger_cones_hover_1920x1080.png'), type: 'png' });
  }

  // Hover enemy in aiming mode (aim_hover)
  const aimHoverCheck = await page.evaluate(async ({ enemyTile }) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    s.activeActionMode = 'fire_mode';
    loop._lastHoverKey = '';
    s.hoverTile = { x: enemyTile.x, y: enemyTile.y };
    loop._updateHoverContext();
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    return {
      dangerCones: r3d.getDangerConeTelemetry(),
      hoveredEnemyId: loop.uiState.hoveredEnemy?.uid || null
    };
  }, { enemyTile: hoverSetup.enemyTile });
  assert(aimHoverCheck.dangerCones.activeDangerCones > 0, `Aim-hover expected activeDangerCones > 0, got ${JSON.stringify(aimHoverCheck)}`);

  // Dispatch mouseleave -> cones must immediately return to 0!
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.state.activeActionMode = 'normal';
    const cv = document.getElementById('game-canvas');
    cv?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
  });
  const afterLeaveCheck = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getDangerConeTelemetry());
  assert(afterLeaveCheck.activeDangerCones === 0, `After mouseleave activeDangerCones expected 0, got ${JSON.stringify(afterLeaveCheck)}`);

  // ── PART B: Real Grenade Throw & RPG Launch in SquadCam (FOV 10-15%, 2-4px micro-shake, 0.15s flash, dust ring, concrete chips, scorch) ──
  const combatSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const en = s.units.find((e) => e && e.alive && e.team === 'enemy' && (e.typeId === 'inf' || e.typeId === 'ass'))
      || s.units.find((e) => e && e.alive && e.team === 'enemy' && e.typeId !== 'fpv' && e.typeId !== 'uav' && e.typeId !== 'tnk');
    // Place enemy 2 tiles East on open road (clear line of sight, adjacent to urban facades for real flash illumination!)
    let gx = ass.x;
    let gy = ass.y;
    let tx = gx + 2;
    let ty = gy;
    // Find a clean horizontal road corridor near a building facade
    outer:
    for (let y = 2; y < s.height - 2; y++) {
      for (let x = 2; x < s.width - 4; x++) {
        const t0 = s.grid?.[y]?.[x];
        const t1 = s.grid?.[y]?.[x + 1];
        const t2 = s.grid?.[y]?.[x + 2];
        const adjBldg = (s.grid?.[y - 1]?.[x + 2]?.type === 'building' || s.grid?.[y + 1]?.[x + 2]?.type === 'building' ||
                         s.grid?.[y - 1]?.[x + 1]?.type === 'building' || s.grid?.[y + 1]?.[x + 1]?.type === 'building');
        if (t0?.type === 'road' && t1?.type === 'road' && t2?.type === 'road' && adjBldg) {
          const busy = s.units.some((u) => u && u.alive && u.uid !== ass.uid && u.uid !== en.uid &&
            ((u.x === x && u.y === y) || (u.x === x + 1 && u.y === y) || (u.x === x + 2 && u.y === y)));
          if (!busy) {
            gx = x; gy = y; tx = x + 2; ty = y;
            break outer;
          }
        }
      }
    }
    ass.x = gx; ass.y = gy; ass.ap = 20; ass.acted = false; ass.attacked = false; ass.ammo = 20;
    en.x = tx; en.y = ty; en.hp = 400; en.maxHp = 400; en.spotted = true;
    if (en.concealedFor) en.concealedFor.player = false;
    for (let k = 0; k <= 2; k++) {
      if (s.fog?.player?.[gy]) s.fog.player[gy][gx + k] = 0;
    }
    // Face East (cardinal 0 rad) in SquadCam
    r3d._unitFacingYaw.set(ass.uid, 0);
    r3d._unitSquadTargetYaw?.set?.(ass.uid, 0);
    r3d._unitSquadBodyYaw?.set?.(ass.uid, 0);
    r3d._unitPostMoveYawLock?.set?.(ass.uid, 0);
    loop.selectUnitById(ass.uid, { forceCenter: true });
    loop.enterSquadCam?.(ass.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, ass.uid, { instant: true });
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 0;
      r3d._squadCam.orbitSector = 0;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = 0;
    }
    loop.uiState.squadCamActive = true;
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 32; f++) await new Promise((r) => requestAnimationFrame(r));

    const gl = r3d.gl;
    const readRegionLuma = (cxPx, cyPx, halfBox = 36) => {
      if (!gl) return 0;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const x0 = Math.max(0, Math.min(w - 1, Math.round(cxPx - halfBox)));
      const y0 = Math.max(0, Math.min(h - 1, Math.round(h - cyPx - halfBox)));
      const rw = Math.max(1, Math.min(halfBox * 2, w - x0));
      const rh = Math.max(1, Math.min(halfBox * 2, h - y0));
      const buf = new Uint8Array(rw * rh * 4);
      gl.readPixels(x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let sum = 0;
      const n = rw * rh;
      for (let i = 0; i < buf.length; i += 4) {
        sum += 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
      }
      return sum / Math.max(1, n);
    };

    const spT = r3d.projectTileToScreen(s, tx, ty, 0.5);
    const baseLuma = spT ? readRegionLuma(spT.x, spT.y, 48) : 0;
    const baseProjRef = r3d.projectTileToScreen(s, tx, ty, 0.2);

    return {
      assUid: ass.uid,
      enUid: en.uid,
      gx, gy, tx, ty,
      yawBefore: r3d._squadCam?.curForwardYaw ?? 0,
      baseFovBefore: r3d.camera?._baseFovDeg ?? 58,
      baseEyeY: +(r3d.camera?.eyePos?.[1] || 0).toFixed(3),
      baseLuma: +baseLuma.toFixed(2),
      baseProjRef: baseProjRef ? { x: baseProjRef.x, y: baseProjRef.y } : null
    };
  });

  // 1. REAL GRENADE THROW (Slot 2)
  await page.evaluate(({ assUid, enUid, tx, ty }) => {
    const loop = window.__gzLoop;
    loop.setAssaultWeaponMode('grenade', { silent: true });
    loop.state.pendingCombat = { attackerId: assUid, targetId: enUid, tx, ty };
    loop.confirmCombat();
  }, combatSetup);

  // Immediately after shot -> danger cones must be 0!
  const postShotCones = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getDangerConeTelemetry());
  assert(postShotCones.activeDangerCones === 0, `Danger cones must be 0 right after grenade throw, got ${JSON.stringify(postShotCones)}`);

  // Wait ~940ms for grenade arc to approach detonation (impactDelayMs = 1000ms), then sample tightly for 350ms + capture peak screenshot!
  await page.waitForTimeout(940);

  let shotCaptured = false;
  const grenadePeak = {
    maxZoomPct: 0,
    maxShakeMagPx: 0,
    maxProjShiftPx: 0,
    maxCamY: 0,
    maxBlastLights: 0,
    lastBlastDurMs: 0,
    maxLumaDelta: 0,
    peakDustRings: 0,
    peakConcreteChips: 0,
    minFovDeg: 999
  };

  for (let step = 0; step < 26; step++) {
    const sample = await page.evaluate(async ({ tx, ty, baseLuma, baseProjRef }) => {
      await new Promise((r) => requestAnimationFrame(r));
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const imp = r3d.getShotCameraImpulseTelemetry();
      const s2 = r3d.vfx.getStage2ImpactTelemetry();
      const dl = r3d._lastDynLightMeta || {};
      const spT = r3d.projectTileToScreen(s, tx, ty, 0.5);
      let luma = baseLuma;
      if (spT && r3d.gl) {
        const gl = r3d.gl;
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const halfBox = 48;
        const x0 = Math.max(0, Math.min(w - 1, Math.round(spT.x - halfBox)));
        const y0 = Math.max(0, Math.min(h - 1, Math.round(h - spT.y - halfBox)));
        const rw = Math.max(1, Math.min(halfBox * 2, w - x0));
        const rh = Math.max(1, Math.min(halfBox * 2, h - y0));
        const buf = new Uint8Array(rw * rh * 4);
        gl.readPixels(x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i += 4) {
          sum += 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
        }
        luma = sum / Math.max(1, rw * rh);
      }
      const curProj = r3d.projectTileToScreen(s, tx, ty, 0.2);
      const projShift = (curProj && baseProjRef)
        ? Math.hypot(curProj.x - baseProjRef.x, curProj.y - baseProjRef.y)
        : 0;
      return {
        zoomPct: imp.zoomPct,
        peakZoomPct: imp.peakZoomPct,
        shakeMagPx: imp.shakeMagPx,
        peakShakeMagPx: imp.peakShakeMagPx,
        effFovDeg: imp.effectiveFovDeg,
        camY: +(r3d.camera?.eyePos?.[1] || 0).toFixed(3),
        activeBlastLights: dl.activeBlastLights || 0,
        lastBlastDurMs: dl.lastBlastLightDurationMs || 0,
        lumaDelta: +(luma - baseLuma).toFixed(2),
        activeDustRings: s2.activeDustRings,
        activeConcreteChips: s2.activeConcreteChips,
        totalDustRings: s2.totalDustRingsSpawned,
        totalChips: s2.totalConcreteChipsSpawned,
        scorchCount: s2.scorchCount,
        projShift: +projShift.toFixed(2)
      };
    }, combatSetup);

    if (sample.peakZoomPct > grenadePeak.maxZoomPct) grenadePeak.maxZoomPct = sample.peakZoomPct;
    if (sample.peakShakeMagPx > grenadePeak.maxShakeMagPx) grenadePeak.maxShakeMagPx = sample.peakShakeMagPx;
    if (sample.projShift > grenadePeak.maxProjShiftPx) grenadePeak.maxProjShiftPx = sample.projShift;
    if (sample.camY > grenadePeak.maxCamY) grenadePeak.maxCamY = sample.camY;
    if (sample.activeBlastLights > grenadePeak.maxBlastLights) grenadePeak.maxBlastLights = sample.activeBlastLights;
    if (sample.lastBlastDurMs > 0) grenadePeak.lastBlastDurMs = sample.lastBlastDurMs;
    if (sample.lumaDelta > grenadePeak.maxLumaDelta) grenadePeak.maxLumaDelta = sample.lumaDelta;
    if (sample.activeDustRings > grenadePeak.peakDustRings) grenadePeak.peakDustRings = sample.activeDustRings;
    if (sample.activeConcreteChips > grenadePeak.peakConcreteChips) grenadePeak.peakConcreteChips = sample.activeConcreteChips;
    if (sample.effFovDeg < grenadePeak.minFovDeg) grenadePeak.minFovDeg = sample.effFovDeg;

    if (!shotCaptured && SHOT_DIR && width === 1920 && sample.activeDustRings > 0 && sample.activeBlastLights > 0) {
      shotCaptured = true;
      await page.screenshot({ path: path.join(SHOT_DIR, 'stage2_blast_flash_dust_ring_1920x1080.png'), type: 'png' });
    }
  }

  // Wait ~850ms after detonation to verify complete settle, exact 4-dir yaw return, zero floating chips, persistent scorch!
  await page.waitForTimeout(850);
  const grenadeSettled = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const imp = r3d.getShotCameraImpulseTelemetry();
    const s2 = r3d.vfx.getStage2ImpactTelemetry();
    const vfxStats = r3d.vfx.getStats();
    const skel = r3d.getInfantrySkeletonTelemetry?.() || {};
    return {
      impulseActive: imp.active,
      zoomPct: imp.zoomPct,
      shakeMagPx: imp.shakeMagPx,
      baseFovDeg: imp.baseFovDeg,
      effectiveFovDeg: imp.effectiveFovDeg,
      yawAfter: r3d._squadCam?.curForwardYaw ?? 0,
      camY: +(r3d.camera?.eyePos?.[1] || 0).toFixed(3),
      scorchCount: s2.scorchCount,
      lastScorchQuads: s2.lastScorchQuads,
      totalDustRings: s2.totalDustRingsSpawned,
      totalChips: s2.totalConcreteChipsSpawned,
      floatingChips: s2.floatingConcreteChips,
      floatingInfantry: skel.floatingCount || 0,
      maxSmoke: vfxStats.maxSmoke || 96,
      smokeParticles: (r3d.vfx._particles || []).filter((p) => p && p.quad === 0 && !p.additive).length,
      vboSubDataReady: Boolean(r3d.vfx._vboAlpha && r3d.vfx._vboAdd)
    };
  });

  const grenadeYawErr = normAngleDiff(grenadeSettled.yawAfter, combatSetup.yawBefore);
  assert(grenadePeak.maxZoomPct >= 10.0 && grenadePeak.maxZoomPct <= 15.2, `Grenade peak FOV zoom out of [10..15]%: ${JSON.stringify(grenadePeak)}`);
  assert(grenadePeak.maxShakeMagPx >= 2.0 && grenadePeak.maxShakeMagPx <= 4.0, `Grenade micro-shake out of [2..4]px: ${JSON.stringify(grenadePeak)}`);
  assert(grenadePeak.maxCamY <= 1.88, `Grenade camPos.y breached ceiling: ${grenadePeak.maxCamY}`);
  assert(grenadePeak.maxBlastLights >= 1 && grenadePeak.lastBlastDurMs > 0 && grenadePeak.lastBlastDurMs <= 165, `Grenade 0.15s dynamic flash check failed: ${JSON.stringify(grenadePeak)}`);
  assert(grenadePeak.maxLumaDelta >= 3.0, `Grenade frame luminance delta too weak (${grenadePeak.maxLumaDelta}): ${JSON.stringify(grenadePeak)}`);
  assert(grenadePeak.peakDustRings >= 1 && grenadeSettled.totalDustRings >= 1, `Grenade dust ring not detected: ${JSON.stringify({ grenadePeak, grenadeSettled })}`);
  assert(grenadePeak.peakConcreteChips >= 2 && grenadeSettled.totalChips >= 3, `Grenade 2-3 concrete chips not detected: ${JSON.stringify({ grenadePeak, grenadeSettled })}`);
  assert(!grenadeSettled.impulseActive && Math.abs(grenadeSettled.effectiveFovDeg - grenadeSettled.baseFovDeg) <= 0.05 && grenadeSettled.shakeMagPx === 0, `Grenade camera did not fully restore after 0.85s: ${JSON.stringify(grenadeSettled)}`);
  assert(grenadeYawErr <= 0.004, `Grenade yaw drifted (${grenadeYawErr} rad): before=${combatSetup.yawBefore}, after=${grenadeSettled.yawAfter}`);
  assert(grenadeSettled.scorchCount >= 1 && grenadeSettled.lastScorchQuads >= 4, `Grenade persistent scorch not recorded: ${JSON.stringify(grenadeSettled)}`);
  assert(grenadeSettled.floatingChips === 0 && grenadeSettled.floatingInfantry === 0, `Floating objects detected after grenade: ${JSON.stringify(grenadeSettled)}`);

  // 2. REAL RPG LAUNCH (Slot 3)
  await page.evaluate(({ assUid, enUid, tx, ty }) => {
    const loop = window.__gzLoop;
    const ass = loop.state.units.find((u) => u.uid === assUid);
    const en = loop.state.units.find((u) => u.uid === enUid);
    if (ass) { ass.ap = 20; ass.acted = false; ass.attacked = false; ass.ammo = 20; }
    if (en) { en.hp = 400; en.alive = true; }
    loop.setAssaultWeaponMode('rpg', { silent: true });
    loop.state.pendingCombat = { attackerId: assUid, targetId: enUid, tx, ty };
    loop.confirmCombat();
  }, combatSetup);

  // RPG backblast & launch punch fires at 0.25s; sample from 0.20s to 0.65s!
  await page.waitForTimeout(200);
  const rpgPeak = {
    maxZoomPct: 0,
    maxShakeMagPx: 0,
    maxCamY: 0,
    maxBlastLights: 0,
    lastBlastDurMs: 0
  };
  for (let step = 0; step < 26; step++) {
    const sample = await page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(r));
      const r3d = window.__gzLoop.renderer.renderer3d;
      const imp = r3d.getShotCameraImpulseTelemetry();
      const dl = r3d._lastDynLightMeta || {};
      return {
        peakZoomPct: imp.peakZoomPct,
        peakShakeMagPx: imp.peakShakeMagPx,
        camY: +(r3d.camera?.eyePos?.[1] || 0).toFixed(3),
        activeBlastLights: dl.activeBlastLights || 0,
        lastBlastDurMs: dl.lastBlastLightDurationMs || 0
      };
    });
    if (sample.peakZoomPct > rpgPeak.maxZoomPct) rpgPeak.maxZoomPct = sample.peakZoomPct;
    if (sample.peakShakeMagPx > rpgPeak.maxShakeMagPx) rpgPeak.maxShakeMagPx = sample.peakShakeMagPx;
    if (sample.camY > rpgPeak.maxCamY) rpgPeak.maxCamY = sample.camY;
    if (sample.activeBlastLights > rpgPeak.maxBlastLights) rpgPeak.maxBlastLights = sample.activeBlastLights;
    if (sample.lastBlastDurMs > 0) rpgPeak.lastBlastDurMs = sample.lastBlastDurMs;
  }

  // Wait ~850ms after RPG launch so launch punch settles cleanly and warhead detonates!
  await page.waitForTimeout(850);
  const rpgSettled = await page.evaluate(() => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const imp = r3d.getShotCameraImpulseTelemetry();
    const s2 = r3d.vfx.getStage2ImpactTelemetry();
    return {
      impulseActive: imp.active,
      zoomPct: imp.zoomPct,
      shakeMagPx: imp.shakeMagPx,
      baseFovDeg: imp.baseFovDeg,
      effectiveFovDeg: imp.effectiveFovDeg,
      yawAfter: r3d._squadCam?.curForwardYaw ?? 0,
      camY: +(r3d.camera?.eyePos?.[1] || 0).toFixed(3),
      scorchCount: s2.scorchCount,
      floatingChips: s2.floatingConcreteChips
    };
  });
  const rpgYawErr = normAngleDiff(rpgSettled.yawAfter, combatSetup.yawBefore);
  assert(rpgPeak.maxZoomPct >= 10.0 && rpgPeak.maxZoomPct <= 15.2, `RPG launch peak FOV zoom out of [10..15]%: ${JSON.stringify(rpgPeak)}`);
  assert(rpgPeak.maxShakeMagPx >= 2.0 && rpgPeak.maxShakeMagPx <= 4.0, `RPG launch micro-shake out of [2..4]px: ${JSON.stringify(rpgPeak)}`);
  assert(rpgPeak.maxCamY <= 1.88, `RPG launch camPos.y breached ceiling: ${rpgPeak.maxCamY}`);
  assert(rpgPeak.maxBlastLights >= 1 && rpgPeak.lastBlastDurMs <= 165, `RPG launch 0.15s flash failed: ${JSON.stringify(rpgPeak)}`);
  assert(!rpgSettled.impulseActive && Math.abs(rpgSettled.effectiveFovDeg - rpgSettled.baseFovDeg) <= 0.05 && rpgSettled.shakeMagPx === 0, `RPG camera did not restore cleanly: ${JSON.stringify(rpgSettled)}`);
  assert(rpgYawErr <= 0.004, `RPG launch yaw drifted (${rpgYawErr} rad)`);

  // 3. Verify immediate cancel on Q/E during active impulse!
  await page.evaluate(() => {
    window.__gzLoop.renderer.renderer3d.triggerShotCameraImpulse('rpg_launch');
  });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(450);
  const cancelCheck = await page.evaluate(() => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    return {
      imp: r3d.getShotCameraImpulseTelemetry(),
      yawDeg: Math.round((((r3d._squadCam?.curForwardYaw ?? 0) * 180) / Math.PI + 360) % 360) % 360
    };
  });
  assert(!cancelCheck.imp.active && cancelCheck.imp.cancelledCount >= 1, `Q/E must immediately cancel active shot impulse: ${JSON.stringify(cancelCheck)}`);
  assert(cancelCheck.yawDeg === 90 || cancelCheck.yawDeg === 270, `Q/E after cancel must step exactly 90° from 0°, got ${cancelCheck.yawDeg}°`);

  // ── PART C: End Turn -> Turn 2 Persistence of Asphalt Scorch Mark & Zero Floating Objects ──
  await page.evaluate(({ enUid }) => {
    const loop = window.__gzLoop;
    const en = loop.state.units.find((u) => u.uid === enUid);
    if (en) { en.hp = 0; en.alive = false; }
    loop.exitSquadCam?.(true, { manual: true });
    loop.endPlayerTurn();
  }, combatSetup);
  await page.waitForFunction(() => {
    const loop = window.__gzLoop;
    return loop?.state?.turn >= 2 && loop.state.activeTeam === 'player' && !loop.aiRunning;
  }, { timeout: 25000 });
  await page.waitForTimeout(450);

  const turn2Check = await page.evaluate(async ({ tx, ty }) => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    loop.exitSquadCam?.(true, { manual: true });
    r3d.camera.centerOnTile(tx, ty, 0, true);
    r3d.camera.goalDistance = 12.0;
    r3d.camera.snapToGoal();
    const cv = document.getElementById('game-canvas');
    cv?.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
    await new Promise((res) => requestAnimationFrame(res));
    await new Promise((res) => requestAnimationFrame(res));
    const s2 = r3d.vfx.getStage2ImpactTelemetry();
    const skel = r3d.getInfantrySkeletonTelemetry?.() || {};
    const smokeNow = (r3d.vfx._particles || []).filter((p) => p && p.quad === 0 && !p.additive).length;
    return {
      turn: loop.state.turn,
      scorchCount: s2.scorchCount,
      lastScorchQuads: s2.lastScorchQuads,
      floatingChips: s2.floatingConcreteChips,
      floatingInfantry: skel.floatingCount || 0,
      dangerConesIdle: r3d.getDangerConeTelemetry().activeDangerCones,
      idleArrows: Number(r._lastAimArrowDraws || 0),
      smokeNow,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  }, combatSetup);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage2_persistent_scorch_turn2_1920x1080.png'), type: 'png' });
  }

  assert(turn2Check.turn >= 2, `Expected turn >= 2, got ${turn2Check.turn}`);
  assert(turn2Check.scorchCount >= 1 && turn2Check.lastScorchQuads >= 4, `Scorch mark did not persist into Turn 2: ${JSON.stringify(turn2Check)}`);
  assert(turn2Check.floatingChips === 0 && turn2Check.floatingInfantry === 0, `Floating objects on Turn 2: ${JSON.stringify(turn2Check)}`);
  assert(turn2Check.dangerConesIdle === 0 && turn2Check.idleArrows === 0, `Idle cones/arrows on Turn 2 must be 0: ${JSON.stringify(turn2Check)}`);
  assert(turn2Check.smokeNow <= 96, `Smoke particle cap breached: ${turn2Check.smokeNow}`);
  assert(turn2Check.glError === 0, `WebGL error on Turn 2: ${turn2Check.glError}`);
  assert(pageErrors.length === 0, `pageErrors: ${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors: ${JSON.stringify(consoleErrors)}`);
  assert(cdnHits === 0, `cdnHits: ${cdnHits}`);

  await context.close();

  return {
    viewport: vpTag,
    idleDangerCones: idleCheck.dangerCones.activeDangerCones,
    moveHoverDangerCones: moveHoverCheck.dangerCones.activeDangerCones,
    aimHoverDangerCones: aimHoverCheck.dangerCones.activeDangerCones,
    afterLeaveDangerCones: afterLeaveCheck.activeDangerCones,
    postShotDangerCones: postShotCones.activeDangerCones,
    grenade: {
      peakZoomPct: grenadePeak.maxZoomPct,
      peakShakeMagPx: grenadePeak.maxShakeMagPx,
      maxProjShiftPx: grenadePeak.maxProjShiftPx,
      maxCamY: grenadePeak.maxCamY,
      yawErrRad: +grenadeYawErr.toFixed(6),
      flashDurSec: +(grenadePeak.lastBlastDurMs / 1000).toFixed(3),
      lumaDelta: grenadePeak.maxLumaDelta,
      peakDustRings: grenadePeak.peakDustRings,
      peakConcreteChips: grenadePeak.peakConcreteChips,
      settledFovRestored: Math.abs(grenadeSettled.effectiveFovDeg - grenadeSettled.baseFovDeg) <= 0.05
    },
    rpg: {
      peakZoomPct: rpgPeak.maxZoomPct,
      peakShakeMagPx: rpgPeak.maxShakeMagPx,
      maxCamY: rpgPeak.maxCamY,
      yawErrRad: +rpgYawErr.toFixed(6),
      flashDurSec: +(rpgPeak.lastBlastDurMs / 1000).toFixed(3),
      settledFovRestored: Math.abs(rpgSettled.effectiveFovDeg - rpgSettled.baseFovDeg) <= 0.05,
      cancelledOnQE: cancelCheck.imp.cancelledCount >= 1
    },
    turn2Scorch: {
      turn: turn2Check.turn,
      scorchCount: turn2Check.scorchCount,
      lastScorchQuads: turn2Check.lastScorchQuads,
      floatingObjectsCount: turn2Check.floatingChips + turn2Check.floatingInfantry,
      smokeParticles: turn2Check.smokeNow,
      dangerConesIdle: turn2Check.dangerConesIdle
    },
    cdnHits,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    glError: turn2Check.glError,
    failures
  };
}

const { server, url } = await startStaticServer(DIST_DIR);
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
});

try {
  const r1080 = await runAuditAtViewport(browser, url, 1920, 1080);
  const r720 = await runAuditAtViewport(browser, url, 1280, 720);
  const allFailures = [...r1080.failures, ...r720.failures];
  console.log('[SUMMARY]', JSON.stringify({ '1920x1080': r1080, '1280x720': r720 }, null, 2));
  if (allFailures.length > 0) {
    console.error(`[FAIL] ${allFailures.length} failure(s):\n - ${allFailures.join('\n - ')}`);
    process.exitCode = 1;
  } else {
    console.log('[PASS] Stage 2 shot impulse, 0.15s flash, dust ring, concrete chips, persistent asphalt scorch, and hover/aim-only danger cones passed at 1920x1080 and 1280x720!');
  }
} finally {
  await browser.close();
  server.close();
}

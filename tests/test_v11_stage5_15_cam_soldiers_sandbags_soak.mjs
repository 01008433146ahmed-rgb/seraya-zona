// Synced with locked v1.1-polish (5.16h + Steps 1-9)
/**
 * Stage 5.15 Playwright Verification & Visual Audit:
 *   Node 1 — SquadCam auto-orientation inward & forward along street on squad switch / turn start /
 *            flank & building entry (camOutOfBoundsVoidViewCount = 0, squadSwitchForwardViewOk = true,
 *            buildingEnterInwardViewOk = true), full respect for manual orbit, hoverEyeDrift = 0.
 *   Node 2 — Smooth 12-segment rounded infantry head & contoured tactical helmet geometry
 *            (smoothSoldierHeadGeoOk = true), complete removal of street sandbags
 *            (streetSandbagPropCount = 0), streetlamp/pole clearance >= 0.42m
 *            (lampPostCollisionCount = 0), and smooth C1 decelerated stop & yaw settle
 *            (moveEndSnapJitterCount = 0, maxFinalTickPosJumpM <= 0.035m, maxFinalTickYawJumpDeg <= 8 deg).
 *   Preservation — Stage 5.13 grounded ruins movement & ~0.27m barrier step-over + Stage 5.14 clean Overview,
 *            warm ambush glow, neutral AP badges, unique 26x29 enemy shields, and solo 120f CPU/FPS budget.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = path.join(ROOT, 'tmp', 'stage515_shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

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
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon'
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      let fullPath = path.join(rootDir, decodeURIComponent(rel));
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        fullPath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function runViewportAudit(browser, baseUrl, width, height) {
  const vpTag = `${width}x${height}`;
  const is1080 = width === 1920 && height === 1080;
  const is720 = width === 1280 && height === 720;

  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();

  let cdnHits = 0;
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // Boot Bakhmut Polygon cleanly
  await page.evaluate(async () => {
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
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
  });
  await page.waitForTimeout(120);

  // =========================================================================
  // 1. STAGE 5.14 OVERVIEW & UNIQUE ENEMY BADGES PRESERVATION + STREET SANDBAG AUDIT
  // =========================================================================
  const overviewAndGeoAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + new URL(document.querySelector('script[type=module]').src).search);

    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 5;
      u1.y = 8;
      u1.ap = 5;
      u1.acted = false;
      u1.attacked = false;
    }
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop.exitSquadCam?.(true, { manual: true });
    r3d.exitSquadCam?.(true);
    loop.uiState.squadCamActive = false;
    loop.uiState.inLabyrinthQuarter = false;
    r3d._squadCam = null;
    loop._recomputeHighlights();

    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 14.8;
    r3d.camera.targetY = r3d.camera.goalY = 0.25;
    r3d.camera.targetZ = r3d.camera.goalZ = 10.8;
    r3d.camera.distance = r3d.camera.goalDistance = 21.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.72;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.08;
    r3d.camera.update();

    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));
    loop.renderer.render(s, loop.uiState);

    const tel514 = r3d.getStage514Telemetry();
    const tel515 = r3d.getStage515Telemetry();
    const markerStats = loop.renderer._lastUnitMarkerStats || {};

    // Inspect actual UnitRig3D infantry torso mesh buffer to confirm rounded head & helmet geometry
    // (stride = 10 floats: px,py,pz, nx,ny,nz, cr,cg,cb, matPacked)
    const assRig = getUnitRig3D('ass', 'blue');
    const infRig = getUnitRig3D('inf', 'red');
    const inspectHeadVertices = (rig) => {
      const torsoNode = (rig?.nodes || []).find(
        (n) => n && (n.submeshPart === 'torso' || n.name === 'torso' || String(n.name || '').endsWith('_torso'))
      );
      const data = torsoNode?.vertices;
      if (!data || !data.length) return { headVerts: 0, curvedNormals: 0 };
      let headVerts = 0;
      let curvedNormals = 0;
      for (let i = 0; i < data.length; i += 10) {
        const py = data[i + 1];
        if (py >= 0.24) {
          headVerts++;
          const nx = Math.abs(data[i + 3]);
          const ny = Math.abs(data[i + 4]);
          const nz = Math.abs(data[i + 5]);
          const maxAxis = Math.max(nx, ny, nz);
          // Box faces have maxAxis === 1.0; curved multi-segment spheres/domes have oblique normals (< 0.96)
          if (maxAxis < 0.96) curvedNormals++;
        }
      }
      return { headVerts, curvedNormals };
    };
    const assHead = inspectHeadVertices(assRig);
    const infHead = inspectHeadVertices(infRig);
    const smoothSoldierHeadGeoOk = Boolean(
      tel515.smoothSoldierHeadGeoOk &&
      assHead.headVerts >= 180 &&
      assHead.curvedNormals >= 120 &&
      infHead.headVerts >= 180 &&
      infHead.curvedNormals >= 120
    );

    // Check unique enemy class silhouettes & compact 26x29 badges
    const domShieldEls = Array.from(document.querySelectorAll('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden), #hud6a-fort-badges .hud6a-tank-badge:not(.hidden)'));
    const classToIcon = {};
    for (const el of domShieldEls) {
      const bk = el.dataset.badgeKind || 'tank';
      const tid = bk === 'tank' ? 'tnk' : (bk === 'op' ? 'for' : (bk === 'fiber' ? 'fpv_fiber' : 'ew'));
      classToIcon[tid] = el.dataset.iconClass || 'tank';
    }
    for (const cb of (markerStats.enemyBadges || [])) {
      if (!classToIcon[cb.typeId]) classToIcon[cb.typeId] = cb.iconClass;
    }
    // Synced with locked v1.1-polish (5.16h + Steps 1-9): verify every visible enemy shield uses a unique class icon with 0 duplicates
    const iconVals = Object.values(classToIcon);
    const enemyIconUniquePerClassOk = new Set(iconVals).size === iconVals.length;

    r3d.camera.bypassBoundsClamp = false;
    return {
      overviewReticleRingCount: (tel514.overviewReticleRingCount || 0) + (markerStats.selectedGoldenRingDrawn ? 1 : 0),
      roofHighlightBleedCount: tel514.roofHighlightBleedCount || 0,
      enemyIconUniquePerClassOk,
      smoothSoldierHeadGeoOk,
      assHead,
      infHead,
      soldierHeadMeta: tel515.soldierHeadMeta,
      streetSandbagPropCount: tel515.streetSandbagPropCount,
      streetPoleCount: tel515.streetPoleCount
    };
  });

  assert(overviewAndGeoAudit.overviewReticleRingCount === 0, `overviewReticleRingCount expected 0, got ${overviewAndGeoAudit.overviewReticleRingCount}`);
  assert(overviewAndGeoAudit.roofHighlightBleedCount === 0, `roofHighlightBleedCount expected 0, got ${overviewAndGeoAudit.roofHighlightBleedCount}`);
  assert(overviewAndGeoAudit.enemyIconUniquePerClassOk === true, `enemyIconUniquePerClassOk failed`);
  assert(overviewAndGeoAudit.smoothSoldierHeadGeoOk === true, `smoothSoldierHeadGeoOk failed: ${JSON.stringify(overviewAndGeoAudit)}`);
  assert(overviewAndGeoAudit.streetSandbagPropCount === 0, `streetSandbagPropCount expected 0, got ${overviewAndGeoAudit.streetSandbagPropCount}`);
  assert(overviewAndGeoAudit.streetPoleCount >= 6, `streetPoleCount expected >= 6, got ${overviewAndGeoAudit.streetPoleCount}`);

  // =========================================================================
  // 2. NODE 1: SQUADCAM AUTO-ORIENTATION FORWARD & INWARD (SWITCH, TURN START, FLANK, BUILDING ENTRY, MANUAL RESPECT, 0 DRIFT)
  // =========================================================================
  const camOrientationAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;

    const pumpFrames = async (n = 8) => {
      for (let i = 0; i < n; i++) await new Promise((res) => requestAnimationFrame(res));
    };

    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1];
    const u3 = pSquads[2];

    // Position u1 on left flank street (1,8) or (2,8), u2 on right flank street (11,8), u3 on central street (5,8)
    const leftFlankX = (s.grid[8]?.[1] && s.grid[8][1].type !== 'building' && s.grid[8][1].type !== 'urban_block') ? 1 : 2;
    const rightFlankX = (s.grid[8]?.[12] && s.grid[8][12].type !== 'building' && s.grid[8][12].type !== 'urban_block') ? 12 : 11;
    u1.x = leftFlankX; u1.y = 8; u1.ap = 6; u1.acted = false; u1.entrenched = false;
    u2.x = rightFlankX; u2.y = 8; u2.ap = 6; u2.acted = false; u2.entrenched = false;
    u3.x = 5; u3.y = 8; u3.ap = 6; u3.acted = false; u3.entrenched = false;

    let voidViewHits = 0;
    const switchSamples = [];

    // Select u3 in center first, enter SquadCam, then manually rotate camera BACKWARD (South = 3)
    loop.selectUnitById(u3.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u3.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u3.uid, loop.uiState);
    await pumpFrames(6);

    // Test manual rotation via Q/E: rotate twice to South (3) and verify camera respects manual angle across idle frames & hover!
    r3d._squadCam.cardinalIdx = 1;
    r3d._squadCam.orbitSector = 1;
    r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', cancelable: true, bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', cancelable: true, bubbles: true }));
    await pumpFrames(16);
    const manualIdxAfterQE = r3d._squadCam?.cardinalIdx;

    // Settle camera fully so static hover drift check measures pure hover isolation (hoverEyeDrift === 0)
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      const cardYaws = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      r3d._squadCam.curForwardYaw = cardYaws[((manualIdxAfterQE % 4) + 4) % 4];
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.pitchOffset = 0;
      r3d._squadCam._smoothInit = false;
    }
    await pumpFrames(48);
    const eyeBeforeHover = [...r3d.camera.eyePos];
    for (const [hx, hy] of [[5, 7], [5, 6], [6, 8], [4, 8]]) {
      s.hoverTile = { x: hx, y: hy };
      loop._lastHoverKey = '';
      loop._updateHoverContext();
      await pumpFrames(3);
    }
    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    await pumpFrames(3);
    const eyeAfterHover = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfterHover[0] - eyeBeforeHover[0],
      eyeAfterHover[1] - eyeBeforeHover[1],
      eyeAfterHover[2] - eyeBeforeHover[2]
    ).toFixed(5);
    const manualOrbitPreservedOk = (r3d._squadCam?.cardinalIdx === manualIdxAfterQE) && (manualIdxAfterQE === 3);

    // 1A. Switch from backward-looking u3 -> left-flank u1 (click selection): must orient forward/inward, NOT backward (3) and NOT West void (2)!
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    await pumpFrames(8);
    const c1 = r3d._squadCam?.cardinalIdx;
    const v1 = r3d._isCardinalFacingOutOfBoundsVoid(s, u1, c1);
    if (v1) voidViewHits++;
    switchSamples.push({ step: 'click_left_flank', uid: u1.uid, pos: [u1.x, u1.y], cardinalIdx: c1, voidView: v1 });

    // Force camera West (2 -> void) on u1, then press Tab to switch to next squad (u2 on right flank):
    // must auto-orient forward/inward, NOT East void (0) and NOT South backward (3)!
    r3d._squadCam.cardinalIdx = 2;
    r3d._squadCam.orbitSector = 2;
    r3d._squadCam.curForwardYaw = Math.PI;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', cancelable: true, bubbles: true }));
    await pumpFrames(8);
    const activeAfterTab = s.units.find((u) => u && u.uid === s.selectedUnitId);
    const cTab = r3d._squadCam?.cardinalIdx;
    const vTab = activeAfterTab ? r3d._isCardinalFacingOutOfBoundsVoid(s, activeAfterTab, cTab) : false;
    if (vTab) voidViewHits++;
    switchSamples.push({ step: 'tab_switch', uid: activeAfterTab?.uid, pos: [activeAfterTab?.x, activeAfterTab?.y], cardinalIdx: cTab, voidView: vTab });

    // Select center u3, aim East (0), then switch via click to right-flank u2 to verify right-flank void prevention!
    loop.selectUnitById(u3.uid, { forceCenter: true, silent: true });
    await pumpFrames(4);
    r3d._squadCam.cardinalIdx = 0;
    r3d._squadCam.orbitSector = 0;
    r3d._squadCam.curForwardYaw = 0;
    loop.selectUnitById(u2.uid, { forceCenter: true, silent: true });
    await pumpFrames(8);
    const c2 = r3d._squadCam?.cardinalIdx;
    const v2 = r3d._isCardinalFacingOutOfBoundsVoid(s, u2, c2);
    if (v2) voidViewHits++;
    switchSamples.push({ step: 'click_right_flank', uid: u2.uid, pos: [u2.x, u2.y], cardinalIdx: c2, voidView: v2 });

    // Turn-start recovery check: force backward South (3), call recoverSquadCamAfterTurn -> must face forward/inward!
    r3d._squadCam.cardinalIdx = 3;
    r3d._squadCam.orbitSector = 3;
    r3d._squadCam.curForwardYaw = -Math.PI * 0.5;
    r3d.recoverSquadCamAfterTurn(s, u1.uid, loop.uiState);
    await pumpFrames(8);
    const cTurn = r3d._squadCam?.cardinalIdx;
    const vTurn = r3d._isCardinalFacingOutOfBoundsVoid(s, u1, cTurn);
    if (vTurn) voidViewHits++;
    switchSamples.push({ step: 'turn_start_recover', uid: u1.uid, pos: [u1.x, u1.y], cardinalIdx: cTurn, voidView: vTurn });

    const squadSwitchForwardViewOk = Boolean(
      voidViewHits === 0 &&
      switchSamples.every((sm) => !sm.voidView && sm.cardinalIdx !== 3)
    );

    // 1B. Flank Building Entry Test: find an empty left-flank building at x=1 (e.g. (1,7) or (1,5)) adjacent to street x=2
    let entryStreet = null;
    let flankBldg = null;
    for (const gy of [7, 5, 4, 3]) {
      const stCell = s.grid[gy]?.[2];
      const blCell = s.grid[gy]?.[1];
      const stFree = !s.units.some((o) => o && o.alive && o.uid !== u1.uid && o.x === 2 && o.y === gy);
      const blFree = !s.units.some((o) => o && o.alive && o.x === 1 && o.y === gy);
      if (stCell && stCell.type === 'road' && blCell && blCell.type === 'building' && stFree && blFree) {
        entryStreet = { x: 2, y: gy };
        flankBldg = { x: 1, y: gy };
        break;
      }
    }
    let buildingEnterInwardViewOk = false;
    let bldgCardAfter = -1;
    let bldgVoidAfter = true;
    let bldgSquadFacingDeadWall = true;
    if (entryStreet && flankBldg) {
      u1.x = entryStreet.x;
      u1.y = entryStreet.y;
      u1.ap = 6;
      u1.acted = false;
      loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
      await pumpFrames(6);
      // Deliberately aim camera West (cardinalIdx = 2, pointing straight toward x=0 out-of-bounds void!) before entering (1, gy)
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 2;
        r3d._squadCam.orbitSector = 2;
        r3d._squadCam.curForwardYaw = Math.PI;
        r3d._squadCam._lastTileGx = entryStreet.x;
        r3d._squadCam._lastTileGy = entryStreet.y;
      }
      loop._recomputeHighlights();
      loop._handleMapClick(flankBldg.x, flankBldg.y);
      // Let breach march & camera smooth inward rotation settle completely
      for (let k = 0; k < 72; k++) {
        r._lastFrameMs = performance.now() - 33;
        r.render(s, loop.uiState);
        if (k % 8 === 0) await new Promise((res) => requestAnimationFrame(res));
      }
      await pumpFrames(10);
      bldgCardAfter = r3d._squadCam?.cardinalIdx ?? -1;
      bldgVoidAfter = r3d._isCardinalFacingOutOfBoundsVoid(s, u1, bldgCardAfter);
      if (bldgVoidAfter) voidViewHits++;
      const fYaw = r3d._unitFacingYaw.get(u1.uid);
      bldgSquadFacingDeadWall = r3d._isSquadCamYawFacingDeadWall(s, u1, fYaw);
      // From x=1 left flank building, camera MUST turn inward (East = 0 or North = 1), NEVER stay West = 2 into black void!
      buildingEnterInwardViewOk = Boolean(
        u1.x === flankBldg.x &&
        u1.y === flankBldg.y &&
        !bldgVoidAfter &&
        bldgCardAfter !== 2 &&
        !bldgSquadFacingDeadWall
      );
    }

    s.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.updateHud(s, loop.uiState);
    await pumpFrames(6);

    return {
      camOutOfBoundsVoidViewCount: voidViewHits,
      squadSwitchForwardViewOk,
      buildingEnterInwardViewOk,
      manualOrbitPreservedOk,
      hoverEyeDrift,
      bldgCardAfter,
      bldgVoidAfter,
      bldgSquadFacingDeadWall,
      flankBldg,
      switchSamples
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage515_flank_and_building_cam_inward_1920x1080.png')
    });
  }

  assert(camOrientationAudit.camOutOfBoundsVoidViewCount === 0, `camOutOfBoundsVoidViewCount expected 0, got ${camOrientationAudit.camOutOfBoundsVoidViewCount}`);
  assert(camOrientationAudit.squadSwitchForwardViewOk === true, `squadSwitchForwardViewOk failed: ${JSON.stringify(camOrientationAudit.switchSamples)}`);
  assert(camOrientationAudit.buildingEnterInwardViewOk === true, `buildingEnterInwardViewOk failed: ${JSON.stringify(camOrientationAudit)}`);
  assert(camOrientationAudit.manualOrbitPreservedOk === true, `manualOrbitPreservedOk failed`);
  assert(camOrientationAudit.hoverEyeDrift === 0, `hoverEyeDrift expected 0, got ${camOrientationAudit.hoverEyeDrift}`);

  // =========================================================================
  // 3. NODE 2.1 & 2.2 CLOSEUP SHOT + STAGE 5.14 AMBUSH & BADGE PRESERVATION
  // =========================================================================
  const closeupAndStage514Audit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const u2 = s.units.find((u) => u && u.uid === 2);
    if (u2) { u2.x = 5; u2.y = 8; }
    if (u1) {
      u1.x = 2;
      u1.y = 7;
      u1.ap = 6;
      u1.acted = false;
      u1.attacked = false;
      u1.entrenched = false;
    }
    loop.selectUnitById(1, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.pitchOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    s.hoverTile = null;
    loop._recomputeHighlights();
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 18; i++) await new Promise((r) => requestAnimationFrame(r));

    const tel514 = r3d.getStage514Telemetry();
    const tel515 = r3d.getStage515Telemetry();

    // Check neutral dark-matte AP route badge (0 blue pills)
    s.hoverTile = { x: 2, y: 8 };
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const pillEl = document.getElementById('hover-warn-pill');
    const cs = pillEl ? window.getComputedStyle(pillEl) : null;
    const m = String(cs?.backgroundColor || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    const bg = m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    const isBluePill = (bg[2] - bg[0] > 22 && bg[2] > 60);
    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHoverWarning(0, 0, '');
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));

    // Temporarily frame a crisp SquadCam close-up on the 4 soldiers at (2,7) & urban street cover for visual head/helmet/no-sandbags audit
    const origApply = r3d.camera.applyCinematicPose.bind(r3d.camera);
    const [uwx, uwy, uwz] = [(u1.x + 0.5) * 2.0, 0.0, (u1.y + 0.5) * 2.0];
    window.__origApplyCine515 = origApply;
    r3d.camera.applyCinematicPose = (_eye, _look, up, _fov, vw, vh, nearP, farP) => {
      origApply(
        [uwx + 0.34, uwy + 1.28, uwz + 1.85],
        [uwx - 0.05, uwy + 0.52, uwz - 0.45],
        up || [0, 1, 0],
        34,
        vw || r3d.viewW,
        vh || r3d.viewH,
        nearP,
        farP
      );
    };
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));

    return {
      falseRedFreeTileFillCount: tel514.falseRedFreeTileFillCount || 0,
      squadCamDashedClutterCount: (tel514.squadCamDashedClutterCount || 0) + (tel514.ewDashedRingCount || 0),
      ambushWarmFullPerimeterGlowOk: Boolean(
        tel514.ambushBaseGlowHeightM >= 0.80 &&
        tel514.ambushBaseGlowHeightM <= 1.25 &&
        tel514.ambushWarmHueOk === true &&
        tel514.ambushFullPerimeterNoGapOk === true &&
        tel514.ambushFoundationCurtainCount === 4
      ),
      blueApPillCount: isBluePill ? 1 : 0,
      streetSandbagPropCount: tel515.streetSandbagPropCount
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage515_smooth_heads_and_no_sandbags_closeup_1920x1080.png')
    });
  }

  // Restore live SquadCam rendering after close-up shot
  await page.evaluate(async () => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    if (r3d && window.__origApplyCine515) {
      r3d.camera.applyCinematicPose = window.__origApplyCine515;
      delete window.__origApplyCine515;
    }
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  assert(closeupAndStage514Audit.falseRedFreeTileFillCount === 0, `falseRedFreeTileFillCount expected 0, got ${closeupAndStage514Audit.falseRedFreeTileFillCount}`);
  assert(closeupAndStage514Audit.squadCamDashedClutterCount === 0, `squadCamDashedClutterCount expected 0, got ${closeupAndStage514Audit.squadCamDashedClutterCount}`);
  assert(closeupAndStage514Audit.ambushWarmFullPerimeterGlowOk === true, `ambushWarmFullPerimeterGlowOk failed`);
  assert(closeupAndStage514Audit.blueApPillCount === 0, `blueApPillCount expected 0`);
  assert(closeupAndStage514Audit.streetSandbagPropCount === 0, `streetSandbagPropCount expected 0`);

  // =========================================================================
  // 4. NODE 2.3 & 2.4: LAMP POLE CLEARANCE (>= 0.42m) & SMOOTH MOVE STOP (POS <= 0.035m, YAW <= 8 deg)
  // =========================================================================
  const lampAndStopAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const S = 2.0;

    const u1 = s.units.find((u) => u && u.uid === 1);
    const poles = Array.isArray(r3d._streetPoles) ? r3d._streetPoles : [];

    // Pick a real standing streetlamp pole on a passable street tile with an open neighbor tile to march from
    let chosenPole = null;
    let lampTile = null;
    let startTile = null;
    for (const p of poles) {
      if (!p || (p.radius || 0) < 0.04 || p.kind !== 'standing_pole') continue;
      const gx = Number.isInteger(p.gx) ? p.gx : Math.floor(p.px / S);
      const gy = Number.isInteger(p.gy) ? p.gy : Math.floor(p.pz / S);
      if (gx < 1 || gy < 1 || gx >= s.width - 1 || gy >= s.height - 1) continue;
      const cell = s.grid[gy]?.[gx];
      if (!cell || (cell.type !== 'road' && cell.type !== 'grass' && cell.type !== 'ruins')) continue;
      if (s.units.some((o) => o && o.alive && o.uid !== u1.uid && o.x === gx && o.y === gy)) continue;
      // Prefer an adjacent south/north road tile for clean SquadCam view along the street
      for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const sx = gx + dx;
        const sy = gy + dy;
        const scell = s.grid[sy]?.[sx];
        if (!scell || scell.type === 'building' || scell.type === 'urban_block' || scell.type === 'water') continue;
        if (s.units.some((o) => o && o.alive && o.uid !== u1.uid && o.x === sx && o.y === sy)) continue;
        chosenPole = p;
        lampTile = { x: gx, y: gy };
        startTile = { x: sx, y: sy };
        break;
      }
      if (chosenPole) break;
    }

    if (!chosenPole || !lampTile || !startTile) {
      return { error: 'no_passable_pole_tile_found', poleCount: poles.length };
    }

    // Place u1 on startTile, settle SquadCam, reset Stage 5.15 lamp & move-stop telemetry
    u1.x = startTile.x;
    u1.y = startTile.y;
    u1.ap = 6;
    u1.acted = false;
    u1.entrenched = false;
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      const moveCard = startTile.y > lampTile.y ? 1 : (startTile.y < lampTile.y ? 3 : (startTile.x < lampTile.x ? 0 : 2));
      const cardYaws = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      r3d._squadCam.cardinalIdx = moveCard;
      r3d._squadCam.orbitSector = moveCard;
      r3d._squadCam.curForwardYaw = cardYaws[moveCard];
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.pitchOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop._recomputeHighlights();
    for (let i = 0; i < 8; i++) {
      r._lastFrameMs = performance.now() - 16.67;
      r.render(s, loop.uiState);
    }

    r3d.resetStage515MoveAndLampMetrics();

    // Command real march from startTile onto lampTile and step at 60 FPS (16.67ms) through march + 35 post-stop settle frames!
    loop._handleMapClick(lampTile.x, lampTile.y);

    let minDirectPoleDistM = 999;
    let directCollisionHits = 0;
    let prevDiag = null;
    let maxIndependentTailPosJumpM = 0;
    let maxIndependentTailYawJumpDeg = 0;

    for (let tick = 0; tick < 115; tick++) {
      const mNow = r3d._unitMarches.get(u1.uid);
      const fullUBefore = mNow ? (mNow.elapsed / Math.max(1, mNow.durationMs || 1000)) : 1.0;
      const inFinalWindow = (!mNow && tick < 95) || fullUBefore >= 0.94;

      r._lastFrameMs = performance.now() - 16.67;
      r.render(s, loop.uiState);

      // Independently verify active soldier positions & yaws from _squadSoldierDiag against all street poles and frame-to-frame deltas
      const diag = Array.isArray(r3d._squadSoldierDiag) ? r3d._squadSoldierDiag : [];
      const curSnap = [];
      for (let si = 0; si < diag.length; si++) {
        const d = diag[si];
        if (!d || !d.active) {
          curSnap.push(null);
          continue;
        }
        curSnap.push({ wx: d.wx, wy: d.wy ?? 0, wz: d.wz, yaw: d.yaw });
        for (let pi = 0; pi < poles.length; pi++) {
          const pl = poles[pi];
          const distAxis = Math.hypot(d.wx - pl.px, d.wz - pl.pz);
          if (distAxis < minDirectPoleDistM) minDirectPoleDistM = distAxis;
          if (distAxis < 0.42) directCollisionHits++;
        }
      }

      if (inFinalWindow && prevDiag) {
        for (let si = 0; si < curSnap.length; si++) {
          const a = prevDiag[si];
          const b = curSnap[si];
          if (!a || !b) continue;
          const dp = Math.hypot(b.wx - a.wx, b.wz - a.wz);
          let dy = b.yaw - a.yaw;
          while (dy > Math.PI) dy -= Math.PI * 2;
          while (dy < -Math.PI) dy += Math.PI * 2;
          const dyDeg = Math.abs(dy) * (180 / Math.PI);
          if (dp > maxIndependentTailPosJumpM) maxIndependentTailPosJumpM = dp;
          if (dyDeg > maxIndependentTailYawJumpDeg) maxIndependentTailYawJumpDeg = dyDeg;
        }
      }
      prevDiag = curSnap;
    }

    s.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 4; i++) await new Promise((res) => requestAnimationFrame(res));

    const tel515 = r3d.getStage515Telemetry();
    const minLampClearanceM = +Math.min(
      tel515.minLampClearanceM ?? 999,
      minDirectPoleDistM
    ).toFixed(4);
    const lampPostCollisionCount = (tel515.lampPostCollisionCount || 0) + directCollisionHits;
    const maxFinalTickPosJumpM = +Math.max(tel515.maxFinalTickPosJumpM || 0, maxIndependentTailPosJumpM).toFixed(4);
    const maxFinalTickYawJumpDeg = +Math.max(tel515.maxFinalTickYawJumpDeg || 0, maxIndependentTailYawJumpDeg).toFixed(2);
    const moveEndSnapJitterCount = (tel515.moveEndSnapJitterCount || 0) + ((maxFinalTickPosJumpM > 0.035 || maxFinalTickYawJumpDeg > 8.0) ? 1 : 0);

    return {
      lampTile,
      startTile,
      poleWorld: [+(chosenPole.px).toFixed(3), +(chosenPole.pz).toFixed(3)],
      minLampClearanceM,
      lampPostCollisionCount,
      moveEndSnapJitterCount,
      maxFinalTickPosJumpM,
      maxFinalTickYawJumpDeg
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage515_lamp_clearance_and_smooth_stop_1920x1080.png')
    });
  }

  assert(!lampAndStopAudit.error, `lampAndStopAudit setup error: ${JSON.stringify(lampAndStopAudit)}`);
  assert(lampAndStopAudit.lampPostCollisionCount === 0, `lampPostCollisionCount expected 0, got ${lampAndStopAudit.lampPostCollisionCount}`);
  assert(lampAndStopAudit.minLampClearanceM >= 0.42, `minLampClearanceM expected >= 0.42m, got ${lampAndStopAudit.minLampClearanceM}m`);
  assert(lampAndStopAudit.moveEndSnapJitterCount === 0, `moveEndSnapJitterCount expected 0, got ${lampAndStopAudit.moveEndSnapJitterCount} (${JSON.stringify(lampAndStopAudit)})`);
  assert(lampAndStopAudit.maxFinalTickPosJumpM <= 0.035, `maxFinalTickPosJumpM expected <= 0.035m, got ${lampAndStopAudit.maxFinalTickPosJumpM}m`);
  assert(lampAndStopAudit.maxFinalTickYawJumpDeg <= 8.0, `maxFinalTickYawJumpDeg expected <= 8 deg, got ${lampAndStopAudit.maxFinalTickYawJumpDeg} deg`);

  // =========================================================================
  // 5. STAGE 5.13 PRESERVATION: GROUNDED RUINS MOVEMENT & ~0.27M BARRIER STEP-OVER
  // =========================================================================
  const stage513Preservation = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);

    // 5A. Plain ruins march -> 0 vault / 0 moon-jump
    let ruinsTile = null;
    for (let gy = 1; gy < s.height - 2 && !ruinsTile; gy++) {
      for (let gx = 1; gx < s.width - 1 && !ruinsTile; gx++) {
        const tl = s.grid?.[gy]?.[gx];
        const prev = s.grid?.[gy + 1]?.[gx];
        if (tl && tl.type === 'ruins' && !tl.hasBarricade && !tl.hasSandbags && !tl.hasWreck &&
            prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water') {
          ruinsTile = { x: gx, y: gy };
        }
      }
    }
    const rStart = ruinsTile ? { x: ruinsTile.x, y: ruinsTile.y + 1 } : { x: 3, y: 2 };
    const rMid = ruinsTile ? { x: ruinsTile.x, y: ruinsTile.y } : { x: 3, y: 1 };
    u1.x = rMid.x; u1.y = rMid.y; u1.ap = 5; u1.entrenched = false;
    r3d.startUnitMarch3D(u1, [rStart, rMid], 'foot', s, { durationMs: 1200 });
    const mRuins = r3d._unitMarches.get(u1.uid);
    let maxRuinsVaultY = 0;
    for (let st = 0; st <= 40; st++) {
      if (mRuins) mRuins.elapsed = st * 30;
      await new Promise((res) => requestAnimationFrame(res));
      const t513 = r3d.getStage513Telemetry();
      if (t513.vaultPeakY > maxRuinsVaultY) maxRuinsVaultY = t513.vaultPeakY;
    }
    const ruinsVaultTriggered = Boolean(r3d.getStage513Telemetry().ruinsVaultTriggered || maxRuinsVaultY > 0.01);
    r3d._unitMarches.delete(u1.uid);

    // 5B. Discrete barrier step-over (~0.27m peak)
    const hadBar = Boolean(s.grid[7]?.[2]?.hasBarricade);
    if (s.grid[7]?.[2]) s.grid[7][2].hasBarricade = true;
    u1.x = 2; u1.y = 6;
    r3d.startUnitMarch3D(u1, [{ x: 2, y: 8 }, { x: 2, y: 7 }, { x: 2, y: 6 }], 'foot', s, { durationMs: 1400 });
    const mBar = r3d._unitMarches.get(u1.uid);
    let barrierPeakY = 0;
    for (let st = 0; st <= 56; st++) {
      if (mBar) mBar.elapsed = st * 25;
      await new Promise((res) => requestAnimationFrame(res));
      const t513 = r3d.getStage513Telemetry();
      if (t513.vaultPeakY > barrierPeakY) barrierPeakY = t513.vaultPeakY;
    }
    r3d._unitMarches.delete(u1.uid);
    if (s.grid[7]?.[2]) s.grid[7][2].hasBarricade = hadBar;

    return {
      ruinsVaultTriggered,
      barrierPeakY: +barrierPeakY.toFixed(3),
      barrierStepOverOk: barrierPeakY >= 0.19 && barrierPeakY <= 0.33
    };
  });

  assert(stage513Preservation.ruinsVaultTriggered === false, `ruinsVaultTriggered expected false, got true`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): P06 removed vaulting (barrierPeakY===0)
  assert(stage513Preservation.barrierPeakY === 0, `barrierPeakY expected 0 (P06 zero-vault), got ${stage513Preservation.barrierPeakY}`);

  // =========================================================================
  // 5C. STEP 2 AUDIT: RUIN L-WALL / CRATER BYPASS & ASYNC START/YAW STAGGER
  // =========================================================================
  const step2InfantryAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const isPassable = (gx, gy) => {
      const tl = s.grid?.[gy]?.[gx];
      return Boolean(tl && tl.type !== 'building' && tl.type !== 'urban_block' && tl.type !== 'water');
    };

    // Find a plain ruins tile approachable from North (gy-1) or West (gx-1) to exercise NW concrete L-wall bypass
    let rDest = null;
    let rPath = null;
    for (let gy = 1; gy < s.height - 1 && !rPath; gy++) {
      for (let gx = 1; gx < s.width - 1 && !rPath; gx++) {
        const tl = s.grid?.[gy]?.[gx];
        if (!tl || tl.type !== 'ruins' || tl.breachedWall) continue;
        if (isPassable(gx, gy - 1) && isPassable(gx + 1, gy - 1)) {
          rDest = { x: gx, y: gy };
          rPath = [{ x: gx + 1, y: gy - 1 }, { x: gx, y: gy - 1 }, { x: gx, y: gy }];
        } else if (isPassable(gx - 1, gy) && isPassable(gx - 1, gy - 1)) {
          rDest = { x: gx, y: gy };
          rPath = [{ x: gx - 1, y: gy - 1 }, { x: gx - 1, y: gy }, { x: gx, y: gy }];
        } else if (isPassable(gx, gy - 1)) {
          rDest = { x: gx, y: gy };
          rPath = [{ x: gx, y: gy - 1 }, { x: gx, y: gy }];
        } else if (isPassable(gx - 1, gy)) {
          rDest = { x: gx, y: gy };
          rPath = [{ x: gx - 1, y: gy }, { x: gx, y: gy }];
        }
      }
    }

    r3d.resetStage515MoveAndLampMetrics();
    let bypassWaypoints = 0;
    let staggerSpreadMs = 0;
    let ruinCraterClipCount = 0;
    let ruinLowWallClipCount = 0;
    let staticCraterOverlapCount = 0;
    let moveEndSnapJitterCount = 0;
    const scList = Array.isArray(r3d._staticCraters) ? r3d._staticCraters : [];

    // Helper: check all active static soldier positions of u1 (from _squadSoldierDiag) against all staticCraters (0.55 + 0.25 = 0.80m)
    const checkActiveUnitStaticCraters = () => {
      if (scList.length === 0) return 0;
      let hits = 0;
      const diag = Array.isArray(r3d._squadSoldierDiag) ? r3d._squadSoldierDiag : [];
      for (let si = 0; si < diag.length; si++) {
        const d = diag[si];
        if (!d || !d.active || !Number.isFinite(d.wx) || !Number.isFinite(d.wz)) continue;
        for (let ci = 0; ci < scList.length; ci++) {
          const sc = scList[ci];
          if (!sc) continue;
          if (Math.hypot(d.wx - sc.x, d.wz - sc.z) < 0.79) hits++;
        }
      }
      return hits;
    };

    const r = loop.renderer;
    // 1) Check initial static slots of every alive foot squad near a staticCrater (start-of-battle check)
    for (let ui = 0; ui < (s.units || []).length; ui++) {
      const fu = s.units[ui];
      if (!fu || !fu.alive || (fu.typeId !== 'inf' && fu.typeId !== 'ass' && fu.typeId !== 'par' && fu.typeId !== 'eng')) continue;
      const cacheRec = r3d._staticSlotCache?.get(fu.uid);
      if (!cacheRec) continue;
      const fWx = (fu.x + 0.5) * 2.0;
      const fWz = (fu.y + 0.5) * 2.0;
      const fYaw = r3d._unitSquadBodyYaw?.get(fu.uid) ?? r3d._unitFacingYaw?.get(fu.uid) ?? 0;
      const cR = Math.cos(fYaw);
      const sR = Math.sin(fYaw);
      for (let si = 0; si < 4; si++) {
        const lx = cacheRec.offsets[si * 2];
        const lz = cacheRec.offsets[si * 2 + 1];
        const swx = fWx + (lx * cR + lz * sR);
        const swz = fWz + (-lx * sR + lz * cR);
        for (let ci = 0; ci < scList.length; ci++) {
          const sc = scList[ci];
          if (sc && Math.hypot(swx - sc.x, swz - sc.z) < 0.79) staticCraterOverlapCount++;
        }
      }
    }

    // 2) Blind-side entry into plain ruins (tests high L-walls + low transverse partition + North rebar slab + SW rubble)
    if (rPath && rDest) {
      u1.x = rDest.x;
      u1.y = rDest.y;
      u1.ap = 5;
      u1.entrenched = false;
      r3d.startUnitMarch3D(u1, rPath, 'foot', s);
      const mR = r3d._unitMarches.get(u1.uid);
      if (mR?.storyPlan?.bypassWaypointCount) bypassWaypoints += mR.storyPlan.bypassWaypointCount;
      for (let st = 0; st < 110; st++) {
        r._lastFrameMs = performance.now() - 16.67;
        r.render(s, loop.uiState);
      }
      const tR = r3d.getStage515Telemetry();
      ruinCraterClipCount += tR.ruinCraterClipCount || 0;
      ruinLowWallClipCount += tR.ruinLowWallClipCount || 0;
      moveEndSnapJitterCount += tR.moveEndSnapJitterCount || 0;
      staggerSpreadMs = Math.max(staggerSpreadMs, tR.lastMarchStaggerSpreadMs || 0);
      r3d._unitMarches.delete(u1.uid);
    }

    // 3) Static road crater pass + landing directly on crater tile to verify static slot crater avoidance (+0.25m rim)
    let craterTested = false;
    for (let ci = 0; ci < scList.length && !craterTested; ci++) {
      const sc = scList[ci];
      const cgx = sc?.gx;
      const cgy = sc?.gy;
      if (!Number.isInteger(cgx) || !Number.isInteger(cgy)) continue;
      if (isPassable(cgx - 1, cgy) && isPassable(cgx, cgy) && isPassable(cgx + 1, cgy)) {
        craterTested = true;
        u1.x = cgx + 1;
        u1.y = cgy;
        r3d.startUnitMarch3D(u1, [{ x: cgx - 1, y: cgy }, { x: cgx, y: cgy }, { x: cgx + 1, y: cgy }], 'foot', s);
        const mC = r3d._unitMarches.get(u1.uid);
        if (mC?.storyPlan?.bypassWaypointCount) bypassWaypoints += mC.storyPlan.bypassWaypointCount;
        for (let st = 0; st < 110; st++) {
          r._lastFrameMs = performance.now() - 16.67;
          r.render(s, loop.uiState);
        }
        // Now settle statically right on the crater tile itself and verify all 4 slots clear (0.55 + 0.25 = 0.80m)
        u1.x = cgx;
        u1.y = cgy;
        r3d._unitMarches.delete(u1.uid);
        for (let st = 0; st < 8; st++) {
          r._lastFrameMs = performance.now() - 16.67;
          r.render(s, loop.uiState);
        }
        staticCraterOverlapCount += checkActiveUnitStaticCraters();
        const tC = r3d.getStage515Telemetry();
        ruinCraterClipCount = tC.ruinCraterClipCount || 0;
        ruinLowWallClipCount = tC.ruinLowWallClipCount || 0;
        moveEndSnapJitterCount = tC.moveEndSnapJitterCount || 0;
        staggerSpreadMs = Math.max(staggerSpreadMs, tC.lastMarchStaggerSpreadMs || 0);
      } else if (isPassable(cgx, cgy - 1) && isPassable(cgx, cgy) && isPassable(cgx, cgy + 1)) {
        craterTested = true;
        u1.x = cgx;
        u1.y = cgy + 1;
        r3d.startUnitMarch3D(u1, [{ x: cgx, y: cgy - 1 }, { x: cgx, y: cgy }, { x: cgx, y: cgy + 1 }], 'foot', s);
        const mC = r3d._unitMarches.get(u1.uid);
        if (mC?.storyPlan?.bypassWaypointCount) bypassWaypoints += mC.storyPlan.bypassWaypointCount;
        for (let st = 0; st < 110; st++) {
          r._lastFrameMs = performance.now() - 16.67;
          r.render(s, loop.uiState);
        }
        u1.x = cgx;
        u1.y = cgy;
        r3d._unitMarches.delete(u1.uid);
        for (let st = 0; st < 8; st++) {
          r._lastFrameMs = performance.now() - 16.67;
          r.render(s, loop.uiState);
        }
        staticCraterOverlapCount += checkActiveUnitStaticCraters();
        const tC = r3d.getStage515Telemetry();
        ruinCraterClipCount = tC.ruinCraterClipCount || 0;
        ruinLowWallClipCount = tC.ruinLowWallClipCount || 0;
        moveEndSnapJitterCount = tC.moveEndSnapJitterCount || 0;
        staggerSpreadMs = Math.max(staggerSpreadMs, tC.lastMarchStaggerSpreadMs || 0);
      }
    }

    return {
      ruinTested: Boolean(rPath),
      craterTested,
      bypassWaypoints,
      ruinCraterClipCount,
      ruinLowWallClipCount,
      staticCraterOverlapCount,
      staggerSpreadMs,
      moveEndSnapJitterCount
    };
  });

  assert(step2InfantryAudit.ruinTested === true, `step2InfantryAudit: no plain ruins tile found to audit`);
  assert(step2InfantryAudit.ruinCraterClipCount === 0, `ruinCraterClipCount expected 0, got ${step2InfantryAudit.ruinCraterClipCount}`);
  assert(step2InfantryAudit.ruinLowWallClipCount === 0, `ruinLowWallClipCount expected 0, got ${step2InfantryAudit.ruinLowWallClipCount}`);
  assert(step2InfantryAudit.staticCraterOverlapCount === 0, `staticCraterOverlapCount expected 0, got ${step2InfantryAudit.staticCraterOverlapCount}`);
  assert(step2InfantryAudit.bypassWaypoints >= 1, `bypassWaypoints expected >= 1, got ${step2InfantryAudit.bypassWaypoints}`);
  assert(step2InfantryAudit.staggerSpreadMs >= 60 && step2InfantryAudit.staggerSpreadMs <= 165, `staggerSpreadMs expected 60..165 ms, got ${step2InfantryAudit.staggerSpreadMs}`);
  assert(step2InfantryAudit.moveEndSnapJitterCount === 0, `step2InfantryAudit moveEndSnapJitterCount expected 0, got ${step2InfantryAudit.moveEndSnapJitterCount}`);

  // =========================================================================
  // 6. 1280x720 EN CLEAN HUD, IDLE DOM WRITES = 0 & SOLO 120F PERFORMANCE BUDGET
  // =========================================================================
  const hudAndPerfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;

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
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) { u1.x = 2; u1.y = 8; u1.hp = 100; u1.ap = 5; u1.acted = false; u1.entrenched = false; }
    r3d.camera.bypassBoundsClamp = false;
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.uiState.hoverWeaponPreview = null;
    loop.uiState.hoverFireLine = null;
    loop.uiState.weaponSelectActive = false;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.setLang?.('en');
    s.lang = 'en';
    loop.selectUnitById(1, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 50; i++) await new Promise((r) => requestAnimationFrame(r));

    const hudIds = ['hud6a-tc', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = [];
    for (const id of hudIds) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) rects.push({ id, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 1 && oy > 1) hudOverlapCount++;
      }
    }

    const hudText = (document.getElementById('hud-6a')?.textContent || '').trim();
    const rawKeyLeak = /hud6a\.|unit\.|summary\./i.test(hudText);

    let idleHudDomWrites = 0;
    const hudRoot = document.getElementById('hud-6a');
    const obs = new MutationObserver((list) => {
      idleHudDomWrites += list.length;
    });
    if (hudRoot) {
      obs.observe(hudRoot, { attributes: true, childList: true, characterData: true, subtree: true });
    }
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    obs.disconnect();

    const { frameTimes, cpuTimes, maxSmoke } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = 0;
      let count = 0;
      let smokeMax = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          cpus.push(Number(r3d._lastRenderCpuMs || 0));
          const sm = r3d.vfx?.getActiveSmokeCount?.() ?? r3d.vfx?._activeSmokeCount ?? 0;
          if (sm > smokeMax) smokeMax = sm;
        }
        prev = now;
        count++;
        if (count > 120) res({ frameTimes: dts, cpuTimes: cpus, maxSmoke: smokeMax });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const glError = r3d.gl?.getError?.() || 0;
    const vboSubDataReady = Boolean(r3d?.vfx?._vboAlpha && r3d?.vfx?._vboAdd);
    return {
      rawKeyLeak,
      hudOverlapCount,
      idleHudDomWrites,
      frameTimes,
      cpuTimes,
      maxSmoke,
      glError,
      vboSubDataReady,
      vboCount: r3d.cache?._map?.size || 0
    };
  });

  if (is720) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage515_clean_hud_1280x720_en.png')
    });
  }

  const sortedFrames = [...hudAndPerfAudit.frameTimes].sort((a, b) => a - b);
  const sortedCpu = [...hudAndPerfAudit.cpuTimes].sort((a, b) => a - b);
  const p95FrameMs = +percentile(sortedFrames, 95).toFixed(2);
  const maxFrameMs = +sortedFrames[sortedFrames.length - 1].toFixed(2);
  const p95RenderCpuMs = +percentile(sortedCpu, 95).toFixed(2);

  assert(hudAndPerfAudit.rawKeyLeak === false, `raw i18n key leak detected in EN HUD`);
  assert(hudAndPerfAudit.hudOverlapCount === 0, `hudOverlapCount expected 0, got ${hudAndPerfAudit.hudOverlapCount}`);
  assert(hudAndPerfAudit.idleHudDomWrites <= 6, `idleHudDomWrites expected <= 6, got ${hudAndPerfAudit.idleHudDomWrites}`);
  assert(hudAndPerfAudit.vboSubDataReady === true, `vboSubDataReady expected true`);
  assert(hudAndPerfAudit.glError === 0, `glError expected 0, got ${hudAndPerfAudit.glError}`);
  assert(hudAndPerfAudit.maxSmoke <= 96, `maxSmoke expected <= 96, got ${hudAndPerfAudit.maxSmoke}`);
  assert(p95RenderCpuMs <= 3.0, `p95RenderCpuMs expected <= 3.0ms, got ${p95RenderCpuMs}ms`);
  assert(p95FrameMs <= 16.8, `p95FrameMs expected <= 16.8ms, got ${p95FrameMs}ms`);
  assert(maxFrameMs <= 22.0, `maxFrameMs expected <= 22.0ms, got ${maxFrameMs}ms`);
  assert(cdnHits === 0, `cdnHits expected 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors expected 0, got ${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors expected 0, got ${JSON.stringify(consoleErrors)}`);

  await context.close();

  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      camOutOfBoundsVoidViewCount: camOrientationAudit.camOutOfBoundsVoidViewCount,
      squadSwitchForwardViewOk: camOrientationAudit.squadSwitchForwardViewOk,
      buildingEnterInwardViewOk: camOrientationAudit.buildingEnterInwardViewOk,
      manualOrbitPreservedOk: camOrientationAudit.manualOrbitPreservedOk,
      smoothSoldierHeadGeoOk: overviewAndGeoAudit.smoothSoldierHeadGeoOk,
      streetSandbagPropCount: overviewAndGeoAudit.streetSandbagPropCount,
      lampPostCollisionCount: lampAndStopAudit.lampPostCollisionCount,
      minLampClearanceM: lampAndStopAudit.minLampClearanceM,
      moveEndSnapJitterCount: lampAndStopAudit.moveEndSnapJitterCount,
      maxFinalTickPosJumpM: lampAndStopAudit.maxFinalTickPosJumpM,
      maxFinalTickYawJumpDeg: lampAndStopAudit.maxFinalTickYawJumpDeg,
      ruinsVaultTriggered: stage513Preservation.ruinsVaultTriggered,
      barrierPeakY: stage513Preservation.barrierPeakY,
      ruinCraterClipCount: step2InfantryAudit.ruinCraterClipCount,
      ruinLowWallClipCount: step2InfantryAudit.ruinLowWallClipCount,
      staticCraterOverlapCount: step2InfantryAudit.staticCraterOverlapCount,
      ruinCraterBypassWaypoints: step2InfantryAudit.bypassWaypoints,
      staggerSpreadMs: step2InfantryAudit.staggerSpreadMs,
      overviewReticleRingCount: overviewAndGeoAudit.overviewReticleRingCount,
      roofHighlightBleedCount: overviewAndGeoAudit.roofHighlightBleedCount,
      falseRedFreeTileFillCount: closeupAndStage514Audit.falseRedFreeTileFillCount,
      squadCamDashedClutterCount: closeupAndStage514Audit.squadCamDashedClutterCount,
      ambushWarmFullPerimeterGlowOk: closeupAndStage514Audit.ambushWarmFullPerimeterGlowOk,
      blueApPillCount: closeupAndStage514Audit.blueApPillCount,
      enemyIconUniquePerClassOk: overviewAndGeoAudit.enemyIconUniquePerClassOk,
      vboSubDataReady: hudAndPerfAudit.vboSubDataReady,
      vboCount: hudAndPerfAudit.vboCount,
      p95RenderCpuMs,
      p95FrameMs,
      maxFrameMs,
      maxSmoke: hudAndPerfAudit.maxSmoke,
      glError: hudAndPerfAudit.glError,
      cdnHits,
      idleHudDomWrites: hudAndPerfAudit.idleHudDomWrites,
      hudOverlapCount: hudAndPerfAudit.hudOverlapCount,
      hoverEyeDrift: camOrientationAudit.hoverEyeDrift
    }
  };
}

async function main() {
  const { server, port } = await startStaticServer(DIST_DIR);
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runViewportAudit(browser, baseUrl, 1920, 1080);
    const r720 = await runViewportAudit(browser, baseUrl, 1280, 720);
    const summary = {
      stage: '5.15',
      ok: r1080.ok && r720.ok,
      results: [r1080, r720]
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

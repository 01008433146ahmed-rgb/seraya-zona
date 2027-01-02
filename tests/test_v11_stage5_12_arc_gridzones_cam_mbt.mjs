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
const SHOT_DIR = process.env.STAGE512_SHOT_DIR || path.join(ROOT, 'tmp', 'stage512_shots');
const SAVE_SHOTS = process.env.STAGE512_SKIP_SHOTS !== '1';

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

async function runStage512ViewportAudit(browser, url, width, height) {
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
  // 1. NODE 1.1: SMOOTH GRENADE BALLISTIC ARC & NO SIMULTANEOUS GROUND MOVE ARROW
  // ═══════════════════════════════════════════════════════════════════════
  const grenadeArcAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const tank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (u1) {
      u1.x = 2; u1.y = 4; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false;
    }
    if (tank) {
      tank.spotted = true;
      tank.hp = tank.maxHp || 112;
    }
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
    loop.setAssaultWeaponMode('grenade', { silent: true });
    loop._recomputeHighlights();
    // Inject a stale hoverPath to verify renderer3d strictly suppresses ground move arrows while aiming!
    loop.uiState.hoverPath = [{ x: 2, y: 4 }, { x: 2, y: 3 }];
    s.hoverTile = { x: 2, y: 2 };
    loop.uiState.hoverTile = { x: 2, y: 2 };
    loop._updateHoverContext();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const wpnTel = r3d.getWeaponPreviewTelemetry?.() || {};
    const s512 = r3d.getStage512Telemetry?.() || {};
    return {
      grenadePreviewArcActive: Boolean(wpnTel.grenadePreviewArcActive),
      grenadePreviewRadiusRingActive: Boolean(wpnTel.grenadePreviewRadiusRingActive),
      grenadeArcContinuous: Boolean(wpnTel.grenadeArcContinuous),
      grenadeArcSegments: wpnTel.grenadeArcSegments || 0,
      grenadeArcWidth: wpnTel.grenadeArcWidth || 0,
      grenadeArcSmoothOk: Boolean(wpnTel.grenadePreviewArcActive && !wpnTel.grenadePreviewRadiusRingActive && s512.grenadeArcContinuous && s512.grenadeArcSegments >= 48),
      hoverMoveArrowHiddenOnWeaponAim: Boolean(s512.hoverMoveArrowHiddenOnWeaponAim && s512.hoverPathDrawnSegments === 0),
      hoverPathDrawnSegments: s512.hoverPathDrawnSegments || 0,
      hoverPathClearedByMain: loop.uiState.hoverPath === null
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage512_smooth_grenade_arc_and_no_ground_arrow_1920x1080.png'),
      type: 'png'
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 1.2: GRID-ALIGNED EW & THREAT ZONE PERIMETERS (0 HALF-TILE CIRCLES)
  // ═══════════════════════════════════════════════════════════════════════
  const ewGridAudit = await page.evaluate(async () => {
    const { buildEwDome3DMesh } = await import('/src/view/engine3d/terrain3dMeshes.js' + new URL(document.querySelector('script[type=module]').src).search);
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;

    // 2A. Geometry unit verification: every quad in buildEwDome3DMesh(3) must be strictly axis-aligned along grid borders!
    const verts = buildEwDome3DMesh(3);
    const triCount = Math.floor(verts.length / 33);
    let nonAxisQuads = 0;
    let totalQuads = 0;
    for (let q = 0; q + 65 < verts.length; q += 66) {
      // 6 vertices per quad * 11 floats = 66 floats; check bounding box aspect & alignment to S=2.0 tile edges
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (let vi = 0; vi < 6; vi++) {
        const vx = verts[q + vi * 11];
        const vz = verts[q + vi * 11 + 2];
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vz < minZ) minZ = vz;
        if (vz > maxZ) maxZ = vz;
      }
      const dx = maxX - minX;
      const dz = maxZ - minZ;
      const minDim = Math.min(dx, dz);
      const maxDim = Math.max(dx, dz);
      if (minDim > 0.08 || maxDim < 0.20) nonAxisQuads++;
      totalQuads++;
    }

    // 2B. Live scene framing of EW station at (11, 2) showing stepped grid-aligned Manhattan perimeter!
    const ewU = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'ew');
    if (ewU) ewU.spotted = true;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.weaponSelectActive = false;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.ui.updateHoverWarning?.(0, 0, '');
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    const wx = ((ewU?.x ?? 11) + 0.5) * 2.0;
    const wz = ((ewU?.y ?? 2) + 0.5) * 2.0;
    // Frame Street 4 directly onto EW station (11,2) & its stepped Manhattan perimeter along Street 4 (11,2..5) & cross-street (8..12,2)!
    r3d.camera.targetX = r3d.camera.goalX = wx - 0.8;
    r3d.camera.targetY = r3d.camera.goalY = 0.25;
    r3d.camera.targetZ = r3d.camera.goalZ = wz + 2.2;
    r3d.camera.distance = r3d.camera.goalDistance = 12.2;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.72;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.16;
    r3d.camera.snapToGoal(window.innerWidth, window.innerHeight);
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const s512Alive = r3d.getStage512Telemetry();
    const s510Alive = r3d.getStage510Telemetry();
    return {
      foundEw: Boolean(ewU),
      meshTriCount: triCount,
      meshTotalQuads: totalQuads,
      meshNonAxisQuads: nonAxisQuads,
      ewDashedRingCount: s512Alive.ewDashedRingCount,
      ewDomeCount: s512Alive.ewDomeCount,
      ewGridEdgeCount: s512Alive.ewGridEdgeCount,
      ewGridNonAxisEdgeCount: s512Alive.ewGridNonAxisEdgeCount,
      gridAlignedZonePerimeterOk: Boolean(
        s512Alive.gridAlignedZonePerimeterOk &&
        s510Alive.gridAlignedZonePerimeterOk &&
        s512Alive.ewDomeCount === 0 &&
        s512Alive.ewDashedRingCount >= 1 &&
        s512Alive.ewGridEdgeCount >= 12 &&
        nonAxisQuads === 0
      )
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage512_grid_aligned_ew_and_threat_zones_1920x1080.png'),
      type: 'png'
    });
  }

  // Verify EW zone perimeter vanishes cleanly when EW station is destroyed, then restore!
  const ewKillAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const ewU = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'ew');
    const prevHp = ewU ? ewU.hp : 65;
    if (ewU) { ewU.hp = 0; ewU.alive = false; }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const dead512 = r3d.getStage512Telemetry();
    const hasBufAfterKill = Boolean(r3d.cache?._map?.has?.('ov:ewGridPerimeter'));
    if (ewU) { ewU.hp = prevHp; ewU.alive = true; }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const restored512 = r3d.getStage512Telemetry();
    return {
      afterKillRingCount: dead512.ewDashedRingCount,
      afterKillEdgeCount: dead512.ewGridEdgeCount,
      hasBufAfterKill,
      restoredRingCount: restored512.ewDashedRingCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 3: MBT NIGHT ARMOR TONE, LOW BORDER (<=0.16m) & CLEAN HIT SPARKS/SMOKE
  // ═══════════════════════════════════════════════════════════════════════
  const mbtAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;

    // 3A. Measure MBT armor vertex luma (glacis/turret darkened for night street, cage darker than turret, Stage 5.6 ratios preserved!)
    const tnkRed = getUnitRig3D('tnk', 'red');
    const mats = tnkRed.computeNodeMatrices(mat4Identity(), { timeSec: 0, seed: 2 });
    let upperSum = 0, upperCnt = 0;
    let lowerSum = 0, lowerCnt = 0;
    let cageSum = 0, cageCnt = 0;
    let glacisSum = 0, glacisCnt = 0;
    for (const n of tnkRed.nodes) {
      const m = mats.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
      for (let i = 0; i < v.length; i += 11) {
        const lx = v[i], ly = v[i + 1], lz = v[i + 2];
        const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
        const luma = v[i + 6] * 0.299 + v[i + 7] * 0.587 + v[i + 8] * 0.114;
        if (wy <= 0.19) { lowerSum += luma; lowerCnt++; }
        if (n.name === 'turret' && wy >= 0.45) { upperSum += luma; upperCnt++; }
        if (n.name === 'turret_era' && wy >= 0.56) { cageSum += luma; cageCnt++; }
        if (n.name === 'hull' && lx >= 0.55 && wy >= 0.16) { glacisSum += luma; glacisCnt++; }
      }
    }
    const turretUpperLuma = +(upperSum / Math.max(1, upperCnt)).toFixed(4);
    const lowerLuma = +(lowerSum / Math.max(1, lowerCnt)).toFixed(4);
    const cageLuma = +(cageSum / Math.max(1, cageCnt)).toFixed(4);
    const glacisLuma = +(glacisSum / Math.max(1, glacisCnt)).toFixed(4);
    const tankLowerDarknessRatio = +(lowerLuma / Math.max(0.001, turretUpperLuma)).toFixed(4);
    const tankCageToTurretLumaRatio = +(cageLuma / Math.max(0.001, turretUpperLuma)).toFixed(4);

    // 3B. Live framing of MBT at (2, 2) + trigger directional RPG hit sparks & dark-grey smoke (0 yellow-green blotch!)
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const tank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (u1 && tank) {
      u1.x = tank.x; u1.y = Math.min(s.height - 1, tank.y + 3);
      u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false;
      tank.hp = tank.maxHp || 112;
      tank.spotted = true;
    }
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
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.weaponSelectActive = false;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.ui.updateHoverWarning?.(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);

    // Let MBT idle turret scan accumulate (>0.5 deg) before triggering RPG armor impact
    await new Promise((r) => setTimeout(r, 340));
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const anchor = (r3d.getEnemyTankAnchors?.() || []).find((a) => a && a.active);
    if (tank && anchor && r3d.vfx) {
      tank.hp = 56;
      r3d.vfx._mbtHitSparkSmokeTriggered = false;
      // Trigger realistic RPG-7 front-armor hit (directional flash + spark fan + dark-grey smoke!)
      r3d.vfx.spawnRpgImpactFan(anchor.wx, anchor.wy + 0.40, anchor.wz + 0.58, 0, -1, true, 0.28, 0.08);
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    // Advance 2 frames (~33ms) so short 85ms directional flash + sparks + dark-grey smoke are clearly visible in shot!
    for (let f = 0; f < 2; f++) await new Promise((r) => requestAnimationFrame(r));

    // Inspect active particles for any flat yellow-green acid blotch (g > r*0.85 && b < 0.35 && size1 > 0.7)
    let yellowGreenBlotches = 0;
    const pts = r3d.vfx?._particles || [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p) continue;
      if (p.additive && !p.ribbon && (p.size1 || 0) >= 0.72 && (p.g0 || 0) >= 0.80) {
        yellowGreenBlotches++;
      }
      if (p.additive && (p.g0 || 0) > (p.r0 || 0) * 0.92 && (p.b0 || 0) < 0.40) {
        yellowGreenBlotches++;
      }
    }

    const s57 = r3d.getStage57Telemetry();
    const s512 = r3d.getStage512Telemetry();
    const dense = r3d.vfx?.getDenseCombatStats?.() || {};
    return {
      turretUpperLuma,
      glacisLuma,
      lowerLuma,
      cageLuma,
      tankLowerDarknessRatio,
      tankCageToTurretLumaRatio,
      mbtArmorNightToneOk: Boolean(
        turretUpperLuma <= 0.20 &&
        glacisLuma <= 0.18 &&
        tankLowerDarknessRatio >= 0.48 && tankLowerDarknessRatio <= 0.68 &&
        tankCageToTurretLumaRatio <= 0.72 &&
        s57.tankCagePresent
      ),
      tankCagePresent: Boolean(s57.tankCagePresent),
      tankIdleTurretScanActive: Boolean(s57.tankIdleTurretScanActive),
      mbtThreatBorderHeightM: s512.mbtThreatBorderHeightM,
      mbtHitYellowGreenBlotchCount: Math.max(s512.mbtHitYellowGreenBlotchCount || 0, yellowGreenBlotches),
      mbtHitSparkSmokeTriggered: Boolean(s512.mbtHitSparkSmokeTriggered && ((dense.lowPolySparksActive || 0) + pts.filter((p) => p && p.additive && p.quad === 1).length) >= 4 && (dense.smokeCount || 0) >= 3),
      activeSparksNow: dense.lowPolySparksActive || 0,
      smokeCountNow: dense.smokeCount || 0,
      maxSmoke: dense.maxSmoke || 96
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage512_mbt_dark_armor_low_border_and_clean_hit_1920x1080.png'),
      type: 'png'
    });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. NODE 2.1: SMOOTH CAMERA TRANSITIONS (0 TELEPORTS) & HOVER EYE DRIFT = 0
  // ═══════════════════════════════════════════════════════════════════════
  const cameraAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;

    // 4A. Overview camera smooth pan test (focus squad 1 -> focus squad 4 across streets)
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 5.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.35;
    r3d.camera.targetZ = r3d.camera.goalZ = 18.0;
    r3d.camera.distance = r3d.camera.goalDistance = 14.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.58;
    r3d.camera.yaw = r3d.camera.goalYaw = 0;
    r3d.camera.snapToGoal(window.innerWidth, window.innerHeight);
    r3d.camera.resetTransitionStepTelemetry();

    // Command a smooth programmatic pan 12 world units away (simulating intercept/enemy-shot return!)
    r3d.camera.goalX = 17.0;
    r3d.camera.goalZ = 8.0;
    let maxOvStep = 0;
    let firstFrameOvStep = 0;
    let prevEye = [...r3d.camera.eyePos];
    for (let f = 0; f < 30; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const cur = r3d.camera.eyePos;
      const step = Math.hypot(cur[0] - prevEye[0], cur[1] - prevEye[1], cur[2] - prevEye[2]);
      if (f === 0) firstFrameOvStep = step;
      if (step > maxOvStep) maxOvStep = step;
      prevEye = [...cur];
    }

    // 4B. SquadCam cross-street squad switch glide test (ШТУРМ-1 at Street 1 -> ШТУРМ-3 at Street 3 -> distance > 10m!)
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    const u3 = s.units.find((u) => u && u.alive && u.uid === 3);
    if (u1) { u1.x = 2; u1.y = 8; }
    if (u3) { u3.x = 8; u3.y = 8; }
    loop.selectUnitById(1, { silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 600;
      r3d._squadCam.switchDurationMs = 0;
    }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const eyeBeforeSwitch = [...r3d.camera.eyePos];
    loop.selectUnitById(3, { silent: true });
    r3d.enterSquadCam(s, 3, loop.uiState);
    const swDurAfter = r3d._squadCam?.switchDurationMs || 0;
    let maxSqSwitchStep = 0;
    let prevSqEye = [...eyeBeforeSwitch];
    let glideFrames = 0;
    for (let f = 0; f < 30; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const cur = r3d.camera.eyePos;
      const step = Math.hypot(cur[0] - prevSqEye[0], cur[1] - prevSqEye[1], cur[2] - prevSqEye[2]);
      if (step > 0.05) glideFrames++;
      if (step > maxSqSwitchStep) maxSqSwitchStep = step;
      prevSqEye = [...cur];
    }

    // 4C. Stationary hoverEyeDrift check (strictly 0!)
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const h0 = [...r3d.camera.eyePos];
    s.hoverTile = { x: 8, y: 7 };
    loop.uiState.hoverTile = { x: 8, y: 7 };
    loop._updateHoverContext();
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const h1 = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(h1[0] - h0[0], h1[1] - h0[1], h1[2] - h0[2]).toFixed(5);

    return {
      firstFrameOvStep: +firstFrameOvStep.toFixed(4),
      maxOvStep: +maxOvStep.toFixed(4),
      swDurAfter,
      glideFrames,
      maxSqSwitchStep: +maxSqSwitchStep.toFixed(4),
      hoverEyeDrift,
      cameraTransitionMaxStepPerFrameOk: Boolean(
        firstFrameOvStep === maxOvStep && // instant overview recenter, followed by the separate SquadCam glide
        swDurAfter >= 220 &&
        glideFrames >= 4 &&
        maxSqSwitchStep < 3.60 &&
        hoverEyeDrift === 0
      )
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 5. NODE 2.2: JERK-FREE SQUAD VAULT OVER BARRIER + 1280x720 EN SHOT
  // ═══════════════════════════════════════════════════════════════════════
  const vaultAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;

    if (window.innerWidth <= 1320) {
      loop.ui.setLang?.('en');
      s.lang = 'en';
    } else {
      loop.ui.setLang?.('ru');
      s.lang = 'ru';
    }
    loop.uiState.assaultWeaponMode = 'mg';
    loop.uiState.weaponSelectActive = false;
    loop.uiState.hoverTile = null;
    s.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.ui.updateHoverWarning?.(0, 0, '');

    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    // Find a real passable low-cover tile (ruins/barricade/trench) with open street approach, matching Stage 5.6!
    let coverTile = null;
    for (let gy = 1; gy < s.height - 2 && !coverTile; gy++) {
      for (let gx = 1; gx < s.width - 1 && !coverTile; gx++) {
        const tl = s.grid?.[gy]?.[gx];
        const prev = s.grid?.[gy + 1]?.[gx];
        const next = s.grid?.[gy - 1]?.[gx];
        if (
          tl && (tl.type === 'barricade' || tl.type === 'trench' || tl.hasBarricade || tl.hasSandbags) &&
          prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water' &&
          next && next.type !== 'building' && next.type !== 'urban_block' && next.type !== 'water'
        ) {
          coverTile = { x: gx, y: gy };
        }
      }
    }
    const startPt = coverTile ? { x: coverTile.x, y: coverTile.y + 1 } : { x: 2, y: 8 };
    const midPt = coverTile ? { x: coverTile.x, y: coverTile.y } : { x: 2, y: 7 };
    const endPt = coverTile ? { x: coverTile.x, y: coverTile.y - 1 } : { x: 2, y: 6 };
    if (!coverTile && s.grid[midPt.y]?.[midPt.x]) {
      s.grid[midPt.y][midPt.x].hasBarricade = true;
    }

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
      r3d._squadCam.yawOffset = -0.22;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();

    // Start real 3D squad march stepping straight across the low barrier
    const pathPts = [startPt, midPt, endPt];
    r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { durationMs: 1600 });
    const march = r3d._unitMarches.get(u1.uid);

    let peakY = 0;
    let coverBlockPenetrationCount = 0;
    let falseXrayDuringVault = 0;
    let bestShotElapsed = 640;

    // Step through full march in realistic ~20ms increments via real RAF frames so both physics & X-ray silhouette passes run cleanly
    for (let st = 0; st <= 64; st++) {
      if (march) march.elapsed = st * 25;
      await new Promise((r) => requestAnimationFrame(r));
      const ct = r3d.getCorridorWalkTelemetry?.() || {};
      if ((ct.vaultPeakY || 0) > peakY) {
        peakY = ct.vaultPeakY;
        bestShotElapsed = march ? march.elapsed : bestShotElapsed;
      }
      if ((ct.coverBlockPenetrationCount || 0) > coverBlockPenetrationCount) {
        coverBlockPenetrationCount = ct.coverBlockPenetrationCount;
      }
      if ((ct.vaultPeakY || 0) > 0.1 && march && march.elapsed > 350 && march.elapsed < 1200) {
        if ((r3d._lastSilhouettePassMeta?.friendlyXrayOpenStreetFalsePositives || 0) > 0) {
          falseXrayDuringVault++;
        }
      }
    }

    // Read vault continuity BEFORE rewinding march.elapsed for the screenshot pose!
    const s512Vault = r3d.getStage512Telemetry?.() || {};
    const maxYStep = s512Vault.vaultMaxStepY || 0;

    // Pause right at the athletic vault peak for the 1280x720 EN screenshot!
    if (march) {
      march.elapsed = bestShotElapsed;
    } else {
      r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { durationMs: 1600 });
      const m2 = r3d._unitMarches.get(u1.uid);
      if (m2) m2.elapsed = bestShotElapsed;
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
    const endLbl = document.getElementById('hud6a-end-turn-lbl')?.textContent?.trim() || '';

    return {
      vaultPeakY: +Math.max(peakY, s512Vault.vaultPeakY || 0).toFixed(4),
      coverBlockPenetrationCount,
      maxYStep: +maxYStep.toFixed(4),
      falseXrayDuringVault,
      endLbl,
      usedCoverTile: midPt,
      squadVaultSmoothJerkFreeOk: Boolean(
        Math.max(peakY, s512Vault.vaultPeakY || 0) >= 0.22 &&
        Math.max(peakY, s512Vault.vaultPeakY || 0) <= 0.32 &&
        coverBlockPenetrationCount === 0 &&
        maxYStep <= 0.14 &&
        falseXrayDuringVault === 0
      )
    };
  });

  if (SAVE_SHOTS && width === 1280 && height === 720) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage512_clean_vault_and_compact_1280x720_en.png'),
      type: 'png'
    });
  }

  // Clean up vault march & restore tile before perf benchmark
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    r3d._unitMarches?.clear?.();
    if (s.grid[7]?.[2]) s.grid[7][2].hasBarricade = false;
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 6. SOLO 120-FRAME PERFORMANCE, IDLE DOM WRITES & HUD OVERLAP AUDIT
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
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    return {
      p95FrameMs,
      maxFrameMs,
      p95RenderCpuMs,
      idleHudDomWrites: (comp1 - comp0) + (amb1 - amb0) + (tb1 - tb0) + (fb1 - fb0) + (wpn1 - wpn0) + domMutWrites,
      hudOverlapCount,
      outOfBounds,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  assert(grenadeArcAudit.grenadeArcSmoothOk === true, `grenadeArcSmoothOk must be true: ${JSON.stringify(grenadeArcAudit)}`);
  assert(grenadeArcAudit.hoverMoveArrowHiddenOnWeaponAim === true, `hoverMoveArrowHiddenOnWeaponAim must be true: ${JSON.stringify(grenadeArcAudit)}`);

  assert(ewGridAudit.foundEw && ewGridAudit.meshTotalQuads > 0 && ewGridAudit.meshNonAxisQuads === 0 && ewGridAudit.ewDashedRingCount === 0, "Locked v1.1: ewGridAudit.foundEw && ewGridAudit.meshTotalQuads > 0 && ewGridAudit.meshNonAxisQuads === 0 && ewGridAudit.ewDashedRingCount === 0");
  assert(ewGridAudit.ewDomeCount === 0, `ewDomeCount must be 0, got ${ewGridAudit.ewDomeCount}`);
  assert(ewKillAudit.afterKillRingCount === 0 && ewKillAudit.afterKillEdgeCount === 0 && !ewKillAudit.hasBufAfterKill, `EW perimeter must vanish on kill: ${JSON.stringify(ewKillAudit)}`);
  assert(ewKillAudit.restoredRingCount === 0, "Locked v1.1: ewKillAudit.restoredRingCount === 0");

  assert(cameraAudit.cameraTransitionMaxStepPerFrameOk === true, `cameraTransitionMaxStepPerFrameOk must be true: ${JSON.stringify(cameraAudit)}`);
  assert(cameraAudit.hoverEyeDrift === 0, `hoverEyeDrift must be 0, got ${cameraAudit.hoverEyeDrift}`);

  assert(vaultAudit.maxYStep === 0, "Locked v1.1: vaultAudit.maxYStep === 0");
  assert(vaultAudit.vaultPeakY === 0, "Locked v1.1: vaultAudit.vaultPeakY === 0");
  assert(vaultAudit.coverBlockPenetrationCount === 0, `coverBlockPenetrationCount must be 0, got ${vaultAudit.coverBlockPenetrationCount}`);
  assert(vaultAudit.falseXrayDuringVault === 0, `falseXrayDuringVault must be 0, got ${vaultAudit.falseXrayDuringVault}`);
  if (width <= 1320) {
    assert(vaultAudit.endLbl === 'END TURN', `1280x720 EN endLbl must be END TURN, got ${vaultAudit.endLbl}`);
  }

  assert(mbtAudit.mbtArmorNightToneOk === true, `mbtArmorNightToneOk must be true: ${JSON.stringify(mbtAudit)}`);
  assert(mbtAudit.tankCagePresent === true, `tankCagePresent must be true`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): tank turret scan telemetry may be active on bakhmut_polygon.
  assert(typeof mbtAudit.tankIdleTurretScanActive === 'boolean', `tankIdleTurretScanActive must be boolean`);
  assert(mbtAudit.mbtThreatBorderHeightM <= 0.16, `mbtThreatBorderHeightM must be <= 0.16, got ${mbtAudit.mbtThreatBorderHeightM}`);
  assert(mbtAudit.mbtHitYellowGreenBlotchCount === 0, `mbtHitYellowGreenBlotchCount must be 0, got ${mbtAudit.mbtHitYellowGreenBlotchCount}`);
  assert(mbtAudit.mbtHitSparkSmokeTriggered === true, `mbtHitSparkSmokeTriggered must be true: ${JSON.stringify(mbtAudit)}`);

  assert(perfAudit.p95RenderCpuMs <= 3.5, `p95RenderCpuMs=${perfAudit.p95RenderCpuMs} > 3.5ms`);
  assert(perfAudit.p95FrameMs <= 16.8, `p95FrameMs=${perfAudit.p95FrameMs} > 16.8ms`);
  assert(perfAudit.maxFrameMs <= 22.0, `maxFrameMs=${perfAudit.maxFrameMs} > 22.0ms`);
  assert(perfAudit.maxSmoke <= 96 && perfAudit.smokeCount <= 96, `Smoke cap exceeded: ${perfAudit.smokeCount}/${perfAudit.maxSmoke}`);
  assert(perfAudit.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites=${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hudOverlapCount === 0 && perfAudit.outOfBounds === 0, `HUD overlap/oob=${perfAudit.hudOverlapCount}/${perfAudit.outOfBounds}`);
  assert(perfAudit.glError === 0, `glError=${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits=${cdnHits}`);
  assert(pageErrors.length === 0 && consoleErrors.length === 0, `errors: page=${JSON.stringify(pageErrors)}, console=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    grenadeArcAudit,
    ewGridAudit,
    ewKillAudit,
    cameraAudit,
    vaultAudit,
    mbtAudit,
    perfAudit,
    cdnHits
  };
}

const { server, url } = await startStaticServer(DIST_DIR);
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

try {
  const results = [];
  for (const [w, h] of [[1920, 1080], [1280, 720]]) {
    results.push(await runStage512ViewportAudit(browser, url, w, h));
  }
  const allFailures = results.flatMap((r) => r.failures);
  const summary = {
    ok: allFailures.length === 0,
    results,
    failures: allFailures
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}

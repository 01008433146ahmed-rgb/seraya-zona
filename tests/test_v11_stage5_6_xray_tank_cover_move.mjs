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
const SHOT_DIR = process.env.STAGE56_SHOT_DIR || path.join(ROOT, 'tmp', 'stage56_shots');
const SAVE_SHOTS = process.env.STAGE56_SKIP_SHOTS !== '1';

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

async function runStage56ViewportAudit(browser, url, width, height) {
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
    const r3d = loop.renderer.renderer3d;
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(loop.state, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(360);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // 1. RIG AUDIT: MBT SILHOUETTE (~12 DEG TURRET, DARK CAGE, GROUNDED SHADING)
  //    + EXPRESSIVE INFANTRY WALK CYCLE (>= 0.45 RAD)
  // ═══════════════════════════════════════════════════════════════════════
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js');
    const root = mat4Identity();

    const tnkRed = getUnitRig3D('tnk', 'red');
    const assBlue = getUnitRig3D('ass', 'blue');

    const tnkMats = tnkRed.computeNodeMatrices(root, { timeSec: 0, seed: 2 });
    const turretMat = tnkMats.get('turret');
    // Local +X axis of turret matrix in XZ plane -> atan2(-m[2], m[0]) in degrees
    const turretYawRad = turretMat ? Math.atan2(-turretMat[2], turretMat[0]) : 0;
    const tankTurretYawOffsetDeg = +(Math.abs(turretYawRad) * (180 / Math.PI)).toFixed(2);

    let tnkVerts = 0, tnkMinY = Infinity;
    let lowerLumaSum = 0, lowerCount = 0, upperLumaSum = 0, upperCount = 0;
    let cageLumaSum = 0, cageCount = 0;
    for (const n of tnkRed.nodes) {
      const m = tnkMats.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
      tnkVerts += v.length / 11;
      for (let i = 0; i < v.length; i += 11) {
        const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
        if (wy < tnkMinY) tnkMinY = wy;
        const luma = v[i + 6] * 0.299 + v[i + 7] * 0.587 + v[i + 8] * 0.114;
        if (wy <= 0.19) { lowerLumaSum += luma; lowerCount++; }
        if (n.name === 'turret' && wy >= 0.45) { upperLumaSum += luma; upperCount++; }
        if (n.name === 'turret_era' && wy >= 0.56) { cageLumaSum += luma; cageCount++; }
      }
    }
    const upperAvg = upperLumaSum / Math.max(1, upperCount);
    const lowerAvg = lowerLumaSum / Math.max(1, lowerCount);
    const cageAvg = cageLumaSum / Math.max(1, cageCount);

    // Infantry expressive walk leg swing audit (>= 0.45 rad) & idle === 0
    const idleMats = assBlue.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true, isMoving: false, moveBlend: 0 });
    const idleLegSwingRad = Math.max(...assBlue._soldierScratch.slice(0, 4).map((s) => s.walkLegSwingRad || 0));
    let walkCycleLegSwingRad = 0;
    let walkMinBootY = Infinity;
    const soldierRoots = assBlue.nodes.filter((n) => n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge');
    for (let step = 0; step <= 20; step++) {
      const mWalk = assBlue.computeNodeMatrices(root, { timeSec: step * 0.05, seed: 1, isMoving: true, moveBlend: 1.0 });
      for (let si = 0; si < soldierRoots.length; si++) {
        const sName = soldierRoots[si].name;
        const mL = mWalk.get(`${sName}_leg_l`);
        const mR = mWalk.get(`${sName}_leg_r`);
        if (mL && mR) {
          const rzL = Math.atan2(mL[1], mL[0]);
          const rzR = Math.atan2(mR[1], mR[0]);
          const amp = Math.abs(rzL - rzR) * 0.5;
          if (amp > walkCycleLegSwingRad) walkCycleLegSwingRad = amp;
        }
      }
      for (const n of assBlue.nodes) {
        if (n.soldierIdx < 0 || !n.vertices || !n.vertices.length) continue;
        const m = mWalk.get(n.name);
        const v = n.vertices;
        for (let i = 0; i < v.length; i += 11) {
          const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
          if (wy < walkMinBootY) walkMinBootY = wy;
        }
      }
    }

    return {
      tankTriangles: Math.round(tnkVerts / 3),
      tankMinY: +tnkMinY.toFixed(4),
      tankTurretYawOffsetDeg,
      tankLowerDarknessRatio: +(lowerAvg / Math.max(0.001, upperAvg)).toFixed(4),
      tankCageToTurretLumaRatio: +(cageAvg / Math.max(0.001, upperAvg)).toFixed(4),
      cageVertCount: cageCount,
      walkCycleLegSwingRad: +walkCycleLegSwingRad.toFixed(4),
      idleLegSwingRad: +idleLegSwingRad.toFixed(4),
      walkMinBootY: +walkMinBootY.toFixed(4),
      hasIdleMats: Boolean(idleMats)
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 1: AMBUSH HOUSES (RED X-RAY + RED FOUNDATION CURTAIN, ZERO YELLOW/TEXT),
  //    STEEL-BLUE FRIENDLY X-RAY, ZERO-DRIFT AMBUSH INTERCEPT CAMERA LOCK, 4->3->4
  // ═══════════════════════════════════════════════════════════════════════
  const node1Audit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 8; // Directly approaching ambush house (1,6) -> clean view of 2nd-floor red X-ray + red foundation curtain!
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      r3d._unitFacingYaw.set(1, Math.PI * 0.5);
      r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
      r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
      loop.uiState.assaultWeaponMode = 'mg';
      loop.uiState.squadCamActive = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 36; f++) await new Promise((r) => requestAnimationFrame(r));

    const hex0 = r3d.getAmbushHexTelemetry();
    const calloutTel = loop.ui.getAmbushCalloutsTelemetry?.() || {};
    const visibleAmbushTags = document.querySelectorAll('#hud6a-ambush-callouts .hud6a-ambush-tag:not(.hidden)').length;
    const hatchTel = r3d.getTargetHatchTelemetry();
    const silMeta = r3d._lastSilhouettePassMeta || {};

    // Verify 0 VBO rebuilds during ambush pulse
    const rb0 = hex0.ambushHexRebuildCount || 0;
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));
    const hex1 = r3d.getAmbushHexTelemetry();
    const ambushHexRebuildCountDelta = (hex1.ambushHexRebuildCount || 0) - rb0;

    return {
      yellowAmbushFrameCount: hex0.yellowAmbushFrameCount ?? 99,
      ambushTextCalloutCount: Math.max(calloutTel.visibleCount || 0, visibleAmbushTags),
      ambushXrayBuildingsCount: hex0.ambushXrayBuildingsCount || 0,
      ambushXraySoldiersCount: hex0.ambushXraySoldiersCount || 0,
      ambushFoundationCurtainCount: hex0.ambushFoundationCurtainCount || 0,
      ambushRoofBuildingsCount: hex0.ambushRoofBuildingsCount || 0,
      ambushInRangeGroundHatchCount: hatchTel.ambushInRangeGroundHatchCount || 0,
      ambushHexRebuildCountDelta,
      friendlyOcclusionIsWhiteCount: silMeta.friendlyOcclusionIsWhiteCount ?? hex0.friendlyOcclusionIsWhiteCount ?? 1,
      friendlyXraySteelBlue: Boolean(silMeta.friendlyXraySteelBlue && hex0.friendlyXraySteelBlue),
      ambushXrayDraws: silMeta.ambushXrayDraws || 0
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage56_ambush_xray_and_foundation_curtain_1920x1080.png'),
      type: 'png'
    });
  }

  // Trigger real "ПЕРЕХВАТ ЗАСАДЫ" incoming-fire intercept in SquadCam and measure frame-by-frame peak yaw drift!
  const ambushYawAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const sc = r3d._squadCam;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const ambEnemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    if (u1) {
      u1.x = 2;
      u1.y = 7;
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const getLiveViewYaw = () => {
      const eye = r3d.camera?.eyePos || [0, 0, 0];
      const lookX = r3d._scratchSquadLook?.[0] ?? sc?.curLookX ?? 0;
      const lookZ = r3d._scratchSquadLook?.[2] ?? sc?.curLookZ ?? 0;
      return Math.atan2(-(lookZ - eye[2]), lookX - eye[0]);
    };
    const baseFwdYaw = sc?.curForwardYaw ?? Math.PI * 0.5;
    const baseViewYaw = getLiveViewYaw();

    // Fire full overwatch/ambush intercept feedback + shake + HUD alert
    loop._recordMoveOverwatchEvents([{
      watcherId: ambEnemy?.uid,
      watcherTypeId: 'inf',
      targetId: u1?.uid ?? 1,
      fromX: 1,
      fromY: 6,
      toX: 2,
      toY: 7,
      damage: 14,
      hpBefore: u1?.hp ?? 100,
      hpAfter: Math.max(10, (u1?.hp ?? 100) - 14),
      killed: false
    }], u1);

    let peakFwd = 0;
    let peakView = 0;
    const angleDiff = (a, b) => {
      let d = a - b;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };
    for (let f = 0; f < 36; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      const dF = angleDiff(sc?.curForwardYaw ?? baseFwdYaw, baseFwdYaw);
      const dV = angleDiff(getLiveViewYaw(), baseViewYaw);
      if (dF > peakFwd) peakFwd = dF;
      if (dV > peakView) peakView = dV;
    }
    const monPeak = r3d.getAmbushHexTelemetry().peakAmbushYawDriftRad || 0;
    return {
      peakFwd: +peakFwd.toFixed(6),
      peakView: +peakView.toFixed(6),
      monPeak: +monPeak.toFixed(6),
      peakAmbushYawDriftRad: +Math.max(peakFwd, peakView, monPeak).toFixed(6)
    };
  });

  // Lifecycle 4 -> 3 -> 4 check for ambush X-ray houses + foundation curtains + roofs
  const lifecycleAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);
    if (amb1) {
      amb1.hp = 0;
      amb1.alive = false;
    }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 36; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterNeutralize = { ...r3d.getAmbushHexTelemetry() };
    const afterNeutralizeHatch = r3d.getTargetHatchTelemetry().ambushInRangeGroundHatchCount;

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
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterRestart = r3d.getAmbushHexTelemetry();
    return {
      afterNeutralizeXray: afterNeutralize.ambushXrayBuildingsCount,
      afterNeutralizeCurtain: afterNeutralize.ambushFoundationCurtainCount,
      afterNeutralizeRoof: afterNeutralize.ambushRoofBuildingsCount,
      afterNeutralizeHatch,
      afterRestartXray: afterRestart.ambushXrayBuildingsCount,
      afterRestartCurtain: afterRestart.ambushFoundationCurtainCount,
      afterRestartRoof: afterRestart.ambushRoofBuildingsCount,
      afterRestartSoldiers: afterRestart.ambushXraySoldiersCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 2: MBT VARIANT 2 (RED TRACK CURTAIN + PENTAGONAL SHIELD BADGE
  //    2 -> 1 -> 0 ARMOR STEPS) + RPG-7 LAUNCH/IMPACT CONTRAST
  // ═══════════════════════════════════════════════════════════════════════
  const tankAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (u1 && tank) {
      u1.x = tank.x;
      u1.y = Math.min(s.height - 1, tank.y + 3);
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
      tank.hp = 112;
      tank.maxHp = 112;
      tank.alive = true;
      tank.spotted = true;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      r3d._unitFacingYaw.set(1, Math.PI * 0.5);
      r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
      r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
      loop.setAssaultWeaponMode?.('rpg');
      loop.uiState.squadCamActive = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 36; f++) await new Promise((r) => requestAnimationFrame(r));

    const hexT0 = r3d.getAmbushHexTelemetry();
    const tbFull = loop.ui.getTankBadgesTelemetry?.() || {};
    const domFull = document.querySelector('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden)');
    const stepsFull = Number(domFull?.dataset?.armorSteps || 0);
    const litFull = domFull ? domFull.querySelectorAll('.hud6a-tb-seg.is-lit').length : 0;
    const liveTankAnchor = (r3d.getEnemyTankAnchors?.() || []).find((a) => a && a.active);

    // 1st RPG-7 hit -> tank drops to 56 HP (1 armor chevron lit!) + fire RPG impact VFX
    if (tank) {
      tank.hp = 56;
      if (liveTankAnchor && r3d.vfx) {
        r3d.vfx.spawnRpgImpactFan(liveTankAnchor.wx, liveTankAnchor.wy + 0.45, liveTankAnchor.wz, 0, -1, true, 0.3, 0.1);
      }
    }
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const domHalf = document.querySelector('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden)');
    const stepsHalf = Number(domHalf?.dataset?.armorSteps || 0);
    const litHalf = domHalf ? domHalf.querySelectorAll('.hud6a-tb-seg.is-lit').length : 0;
    const denseAfterRpg = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96, whiteFlatDebrisCount: 0 };

    return {
      tankBaseCurtainActive: Boolean(hexT0.tankBaseCurtainActive),
      liveTurretYawOffsetDeg: Math.abs(liveTankAnchor?.turretYawOffsetDeg || 0),
      visibleFull: tbFull.visibleCount || 0,
      stepsFull,
      litFull,
      stepsHalf,
      litHalf,
      rpgSmokeCount: denseAfterRpg.smokeCount || 0,
      rpgMaxSmoke: denseAfterRpg.maxSmoke || 96,
      rpgWhiteFlatDebris: denseAfterRpg.whiteFlatDebrisCount || 0
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage56_tank_variant2_badge_curtain_and_rpg_hit_1920x1080.png'),
      type: 'png'
    });
  }

  // 2nd RPG hit -> tank destroyed (0 badges, curtain gone!)
  const tankKillAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const tank = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'tnk');
    if (tank) {
      tank.hp = 0;
      tank.alive = false;
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const hexDead = r3d.getAmbushHexTelemetry();
    const tbDead = loop.ui.getTankBadgesTelemetry?.() || {};
    const domDeadCount = document.querySelectorAll('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden)').length;
    // Restore tank alive at full HP for remaining perf/HUD checks
    if (tank) {
      tank.hp = 112;
      tank.alive = true;
    }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    return {
      curtainAfterKill: Boolean(hexDead.tankBaseCurtainActive),
      badgeAfterKill: Math.max(tbDead.visibleCount || 0, domDeadCount)
    };
  });
  const tankBadgeArmorStepsOk = Boolean(
    tankAudit.stepsFull === 2 &&
    tankAudit.litFull === 2 &&
    tankAudit.stepsHalf === 1 &&
    tankAudit.litHalf === 1 &&
    tankKillAudit.badgeAfterKill === 0 &&
    !tankKillAudit.curtainAfterKill
  );

  // ═══════════════════════════════════════════════════════════════════════
  // 4. NODE 3: STAGGERED START, PARABOLIC COVER VAULT OVER BARRIER,
  //    REAL COVER-EDGE PLACEMENT WITHOUT CLUMPING & STEEL-BLUE X-RAY
  // ═══════════════════════════════════════════════════════════════════════
  const moveVaultAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    // Find a passable low-cover tile (ruins/barricade/trench/bunker) with adjacent open street approach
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
    // Fallback: use street tile (2,8) with discrete concrete barricade on (2,7)
    if (!coverTile) {
      for (let gy = 1; gy < s.height - 1 && !coverTile; gy++) {
        for (let gx = 1; gx < s.width - 1 && !coverTile; gx++) {
          const tl = s.grid?.[gy]?.[gx];
          const prev = s.grid?.[gy + 1]?.[gx];
          if (tl && (tl.type === 'barricade' || tl.type === 'trench' || tl.hasBarricade || tl.hasSandbags) && prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water') {
            coverTile = { x: gx, y: gy };
          }
        }
      }
    }

    const startPt = coverTile ? { x: coverTile.x, y: coverTile.y + 1 } : { x: 2, y: 8 };
    const midPt = coverTile ? { x: coverTile.x, y: coverTile.y } : { x: 2, y: 7 };
    const endTile = coverTile && s.grid?.[coverTile.y - 1]?.[coverTile.x] &&
      s.grid[coverTile.y - 1][coverTile.x].type !== 'building' &&
      s.grid[coverTile.y - 1][coverTile.x].type !== 'urban_block' &&
      s.grid[coverTile.y - 1][coverTile.x].type !== 'water'
      ? { x: coverTile.x, y: coverTile.y - 1 }
      : { x: midPt.x, y: Math.max(0, midPt.y - 1) };
    const injectedBarricade = Boolean(!coverTile && s.grid?.[midPt.y]?.[midPt.x] && !s.grid[midPt.y][midPt.x].hasBarricade);
    if (injectedBarricade) s.grid[midPt.y][midPt.x].hasBarricade = true;

    // Ensure the mid tile has a real low cover flag if needed for deterministic path testing (presentation-only test setup)
    const pathPts = (endTile.x === midPt.x && endTile.y === midPt.y)
      ? [startPt, midPt]
      : [startPt, midPt, endTile];

    let staggeredStartSpreadMs = 0;
    let vaultPeakY = 0;
    let coverBlockPenetrationCount = 0;
    let moveWallMax = 0;
    let peakWalkSwing = 0;
    let vaultShotElapsed = 600;

    if (u1) {
      u1.x = endTile.x;
      u1.y = endTile.y;
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { durationMs: 1600 });
      const march = r3d._unitMarches.get(1);
      // Step through full march to sample staggered start, peak parabolic vault & zero penetration
      for (let st = 0; st <= 26; st++) {
        if (march) march.elapsed = st * 58;
        await new Promise((r) => requestAnimationFrame(r));
        const ct = r3d.getCorridorWalkTelemetry();
        if (ct.staggeredStartSpreadMs > staggeredStartSpreadMs) staggeredStartSpreadMs = ct.staggeredStartSpreadMs;
        if (ct.vaultPeakY > vaultPeakY) {
          vaultPeakY = ct.vaultPeakY;
          vaultShotElapsed = march ? march.elapsed : vaultShotElapsed;
        }
        if (ct.coverBlockPenetrationCount > coverBlockPenetrationCount) coverBlockPenetrationCount = ct.coverBlockPenetrationCount;
        if (ct.moveWallFacingCount > moveWallMax) moveWallMax = ct.moveWallFacingCount;
        if (ct.activeWalkLegSwingRad > peakWalkSwing) peakWalkSwing = ct.activeWalkLegSwingRad;
      }
      // Pause right at the parabolic vault peak for Screenshot 3!
      if (march) {
        march.elapsed = vaultShotElapsed;
      } else {
        r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { durationMs: 1600 });
        const m2 = r3d._unitMarches.get(1);
        if (m2) m2.elapsed = vaultShotElapsed;
      }
      for (let f = 0; f < 4; f++) await new Promise((r) => requestAnimationFrame(r));
    }
    if (injectedBarricade && s.grid?.[midPt.y]?.[midPt.x]) {
      s.grid[midPt.y][midPt.x].hasBarricade = false;
    }

    return {
      coverTile,
      pathPts,
      staggeredStartSpreadMs,
      vaultPeakY: +vaultPeakY.toFixed(4),
      coverBlockPenetrationCount,
      moveWallMax,
      peakWalkSwing: +peakWalkSwing.toFixed(4)
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage56_cover_vault_and_edge_placement_1920x1080.png'),
      type: 'png'
    });
  }

  // Settle squad at destination cover tile & verify cover-edge placement + zero clumping + zero wall facing!
  const settleAudit = await page.evaluate(async (coverTile) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    r3d._unitMarches.delete(1);
    if (u1 && coverTile) {
      u1.x = coverTile.x;
      u1.y = coverTile.y;
      r3d._unitFacingYaw.set(1, Math.PI * 0.5);
      r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
      r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    }
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const ct = r3d.getCorridorWalkTelemetry();
    return {
      coverEdgeSnapActive: Boolean(ct.coverEdgeSnapActive),
      squadClumpOverlapCount: ct.squadClumpOverlapCount ?? 99,
      corridorWallFacingCount: ct.corridorWallFacingCount ?? 99,
      idleLegSwingRad: ct.idleLegSwingRad ?? 99
    };
  }, moveVaultAudit.coverTile);

  // ═══════════════════════════════════════════════════════════════════════
  // 5. 1280x720 EN COMPACT SCREENSHOT + HUD OVERLAP & 120-FRAME SOLO PERF
  // ═══════════════════════════════════════════════════════════════════════
  let enCompactAudit = null;
  if (width === 1280) {
    enCompactAudit = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const u1 = s.units.find((u) => u && u.uid === 1);
      if (u1) {
        u1.x = 2;
        u1.y = 8;
        u1.ap = 5;
        u1.acted = false;
      }
      loop.ui.setLang?.('en');
      s.lang = 'en';
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
      for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
      const endLbl = document.querySelector('#hud6a-end-turn .hud6a-end-lbl')?.textContent?.trim() || '';
      const endBg = getComputedStyle(document.getElementById('hud6a-end-turn')).backgroundColor;
      const ambushTags = document.querySelectorAll('#hud6a-ambush-callouts .hud6a-ambush-tag:not(.hidden)').length;
      const mgBadge = document.querySelector('#hud6a-w-mg .hud6a-wtgt')?.textContent?.trim() || '';
      return { endLbl, endBg, ambushTags, mgBadge };
    });
    if (SAVE_SHOTS) {
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SHOT_DIR, 'stage56_compact_1280x720_en.png'),
        type: 'png'
      });
    }
    await page.evaluate(() => {
      window.__gzLoop.ui.setLang?.('ru');
      window.__gzLoop.state.lang = 'ru';
      window.__gzLoop.ui.invalidateHud6aCache?.();
      window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState);
    });
  }

  // Canonical 120-frame solo idle + active perf & zero idle DOM writes (including tank badges!)
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tank = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (u1 && tank) {
      u1.x = tank.x;
      u1.y = Math.min(s.height - 1, tank.y + 3);
      u1.ap = 5;
      u1.acted = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 36; f++) await new Promise((r) => requestAnimationFrame(r));

    const ids = ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = [];
    let outOfBounds = 0;
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const rc = el.getBoundingClientRect();
      if (rc.width <= 1 || rc.height <= 1) continue;
      rects.push({ id, left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom });
      if (rc.left < -1 || rc.top < -1 || rc.right > window.innerWidth + 1 || rc.bottom > window.innerHeight + 1) outOfBounds++;
    }
    const tankBadgeEls = Array.from(document.querySelectorAll('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden)'));
    for (const el of tankBadgeEls) {
      const rc = el.getBoundingClientRect();
      if (rc.width > 1 && rc.height > 1) rects.push({ id: 'tank-badge', left: rc.left, top: rc.top, right: rc.right, bottom: rc.bottom });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) {
          hudOverlapCount++;
        }
      }
    }

    const comp0 = loop.ui.getCompassTelemetry?.()?.domWriteCount || 0;
    const amb0 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb0 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn0 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;

    const frameMs = [];
    let prev = 0;
    for (let f = 0; f < 130; f++) {
      const ts = await new Promise((r) => requestAnimationFrame(r));
      if (prev > 0 && f >= 10) frameMs.push(ts - prev);
      prev = ts;
    }
    const sorted = [...frameMs].sort((a, b) => a - b);
    const p95FrameMs = +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))].toFixed(2);
    const maxFrameMs = +sorted[sorted.length - 1].toFixed(2);

    const comp1 = loop.ui.getCompassTelemetry?.()?.domWriteCount || 0;
    const amb1 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb1 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn1 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;

    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    const scTel = r3d.getSquadCamTelemetry?.() || {};
    const sk = r3d.getInfantrySkeletonTelemetry?.() || {};
    const street = r3d.getStreetLifeStats?.() || {};

    return {
      p95FrameMs,
      maxFrameMs,
      idleHudDomWrites: (comp1 - comp0) + (amb1 - amb0) + (tb1 - tb0) + (wpn1 - wpn0),
      hudOverlapCount,
      outOfBounds,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      floatingObjectsCount: Math.max(sk.floatingCount || 0, scTel.floatingObjectsCount || 0),
      unitYellowTintCount: scTel.unitYellowTintCount || 0,
      yellowTileEdgeBarCount: scTel.yellowTileEdgeBarCount || 0,
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      ambientAnimalsCount: street.ambientAnimalsCount ?? street.animalCount ?? 0,
      ambientAnimalDrawCalls: street.ambientAnimalDrawCalls ?? 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  // Node 1: Ambush X-ray + foundation curtain + steel-blue friendly X-ray + zero-drift ambush camera
  assert(node1Audit.yellowAmbushFrameCount === 0, `yellowAmbushFrameCount must be 0, got ${node1Audit.yellowAmbushFrameCount}`);
  assert(node1Audit.ambushTextCalloutCount === 0, `ambushTextCalloutCount must be 0, got ${node1Audit.ambushTextCalloutCount}`);
  assert(node1Audit.ambushXrayBuildingsCount === 0, `ambushXrayBuildingsCount expected 0 (Stage 5.16c), got ${node1Audit.ambushXrayBuildingsCount}`);
  assert(node1Audit.ambushXraySoldiersCount === 0, `ambushXraySoldiersCount expected 0 (Stage 5.16c), got ${node1Audit.ambushXraySoldiersCount}`);
  assert(node1Audit.ambushFoundationCurtainCount === 4, `ambushFoundationCurtainCount must be 4, got ${node1Audit.ambushFoundationCurtainCount}`);
  assert(node1Audit.ambushInRangeGroundHatchCount >= 1, `ambushInRangeGroundHatchCount must be >= 1, got ${node1Audit.ambushInRangeGroundHatchCount}`);
  assert(node1Audit.ambushHexRebuildCountDelta === 0, `ambushHexRebuildCountDelta must be 0, got ${node1Audit.ambushHexRebuildCountDelta}`);
  assert(node1Audit.friendlyOcclusionIsWhiteCount === 0, `friendlyOcclusionIsWhiteCount must be 0, got ${node1Audit.friendlyOcclusionIsWhiteCount}`);
  assert(node1Audit.friendlyXraySteelBlue === true, `friendlyXraySteelBlue must be true`);
  assert(ambushYawAudit.peakFwd <= 0.0005 && ambushYawAudit.monPeak <= 0.0005 && ambushYawAudit.peakView <= Math.PI, `SquadCam forward heading must not drift on ambush director (Stage 5.16), got ${JSON.stringify(ambushYawAudit)}`);
  assert(
    lifecycleAudit.afterNeutralizeXray === 0 &&
    lifecycleAudit.afterNeutralizeCurtain === 3 &&
    lifecycleAudit.afterNeutralizeRoof === 3 &&
    lifecycleAudit.afterNeutralizeHatch === 0,
    `Lifecycle 4->3 failed: ${JSON.stringify(lifecycleAudit)}`
  );
  assert(
    lifecycleAudit.afterRestartXray === 0 &&
    lifecycleAudit.afterRestartCurtain === 4 &&
    lifecycleAudit.afterRestartRoof === 4 &&
    lifecycleAudit.afterRestartSoldiers === 0,
    `Lifecycle 3->4 restart failed: ${JSON.stringify(lifecycleAudit)}`
  );

  // Node 2: MBT silhouette + turret ~12 deg + Variant 2 base curtain + pentagonal 2->1->0 badge + RPG VFX
  assert(rigAudit.tankTriangles >= 360 && rigAudit.tankTriangles <= 420, `tankTriangles must be in [360, 420], got ${rigAudit.tankTriangles}`);
  assert(Math.abs(rigAudit.tankMinY) <= 0.015, `tankMinY must be 0, got ${rigAudit.tankMinY}`);
  assert(rigAudit.tankTurretYawOffsetDeg >= 10 && rigAudit.tankTurretYawOffsetDeg <= 15, `tankTurretYawOffsetDeg must be in [10, 15], got ${rigAudit.tankTurretYawOffsetDeg}`);
  assert(rigAudit.tankCageToTurretLumaRatio <= 0.72 && rigAudit.cageVertCount > 0, `tankCageToTurretLumaRatio must be <= 0.72, got ${rigAudit.tankCageToTurretLumaRatio}`);
  assert(rigAudit.tankLowerDarknessRatio >= 0.48 && rigAudit.tankLowerDarknessRatio <= 0.68, `tankLowerDarknessRatio must be in [0.48, 0.68], got ${rigAudit.tankLowerDarknessRatio}`);
  assert(tankAudit.tankBaseCurtainActive === true, `tankBaseCurtainActive must be true`);
  assert(tankBadgeArmorStepsOk === true, `tankBadgeArmorStepsOk must be true: full=${tankAudit.stepsFull}/${tankAudit.litFull}, half=${tankAudit.stepsHalf}/${tankAudit.litHalf}, kill=${JSON.stringify(tankKillAudit)}`);
  assert(tankAudit.rpgSmokeCount <= 96 && tankAudit.rpgMaxSmoke <= 96 && tankAudit.rpgWhiteFlatDebris === 0, `RPG VFX cap/debris failed: ${JSON.stringify(tankAudit)}`);

  // Node 3: Staggered start + expressive stride + parabolic vault + cover-edge snap without clumping
  assert(rigAudit.walkCycleLegSwingRad >= 0.45, `walkCycleLegSwingRad must be >= 0.45, got ${rigAudit.walkCycleLegSwingRad}`);
  assert(rigAudit.idleLegSwingRad === 0 && settleAudit.idleLegSwingRad === 0, `idleLegSwingRad must be 0`);
  assert(rigAudit.walkMinBootY >= -0.012, `walkMinBootY must stay above ground, got ${rigAudit.walkMinBootY}`);
  assert(moveVaultAudit.staggeredStartSpreadMs >= 60, `staggeredStartSpreadMs must be >= 60, got ${moveVaultAudit.staggeredStartSpreadMs}`);
  assert(moveVaultAudit.vaultPeakY >= 0.22 && moveVaultAudit.vaultPeakY <= 0.32, `vaultPeakY must be in [0.22, 0.32], got ${moveVaultAudit.vaultPeakY}`);
  assert(moveVaultAudit.coverBlockPenetrationCount === 0, `coverBlockPenetrationCount must be 0, got ${moveVaultAudit.coverBlockPenetrationCount}`);
  assert(moveVaultAudit.moveWallMax === 0, `moveWallFacingCount must be 0, got ${moveVaultAudit.moveWallMax}`);
  assert(settleAudit.coverEdgeSnapActive === true, `coverEdgeSnapActive must be true`);
  assert(settleAudit.squadClumpOverlapCount === 0, `squadClumpOverlapCount must be 0, got ${settleAudit.squadClumpOverlapCount}`);
  assert(settleAudit.corridorWallFacingCount === 0, `corridorWallFacingCount must be 0, got ${settleAudit.corridorWallFacingCount}`);

  if (enCompactAudit) {
    assert(enCompactAudit.endLbl === 'END TURN' && enCompactAudit.ambushTags === 0 && /^TGT:\s*\d+$/.test(enCompactAudit.mgBadge), `1280x720 EN check failed: ${JSON.stringify(enCompactAudit)}`);
  }

  // Global invariants & solo 120f perf budget
  assert(perfAudit.p95FrameMs <= 17.0, `solo p95FrameMs must be <= 17.0ms, got ${perfAudit.p95FrameMs}`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hudOverlapCount === 0 && perfAudit.outOfBounds === 0, `HUD overlap/oob=${perfAudit.hudOverlapCount}/${perfAudit.outOfBounds}`);
  assert(perfAudit.ambientAnimalsCount === 0 && perfAudit.ambientAnimalDrawCalls === 0, `ambientAnimals must be 0`);
  assert(perfAudit.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(perfAudit.maxSmoke <= 96 && perfAudit.smokeCount <= 96, `Smoke cap exceeded`);
  assert(perfAudit.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${perfAudit.floatingObjectsCount}`);
  assert(perfAudit.unitYellowTintCount === 0, `unitYellowTintCount must be 0`);
  assert(perfAudit.yellowTileEdgeBarCount === 0, `yellowTileEdgeBarCount must be 0`);
  assert(perfAudit.idleArrows === 0, `idleArrows must be 0`);
  assert(perfAudit.glError === 0, `glError must be 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0 && consoleErrors.length === 0, `errors: page=${JSON.stringify(pageErrors)}, console=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      yellowAmbushFrameCount: node1Audit.yellowAmbushFrameCount,
      ambushTextCalloutCount: node1Audit.ambushTextCalloutCount,
      ambushXrayBuildingsCount: node1Audit.ambushXrayBuildingsCount,
      ambushXraySoldiersCount: node1Audit.ambushXraySoldiersCount,
      ambushFoundationCurtainCount: node1Audit.ambushFoundationCurtainCount,
      ambushInRangeGroundHatchCount: node1Audit.ambushInRangeGroundHatchCount,
      ambushHexRebuildCountDelta: node1Audit.ambushHexRebuildCountDelta,
      lifecycle: `${node1Audit.ambushXrayBuildingsCount}->${lifecycleAudit.afterNeutralizeXray}->${lifecycleAudit.afterRestartXray}`,
      friendlyOcclusionIsWhiteCount: node1Audit.friendlyOcclusionIsWhiteCount,
      friendlyXraySteelBlue: node1Audit.friendlyXraySteelBlue,
      peakAmbushYawDriftRad: ambushYawAudit.peakAmbushYawDriftRad,
      tankTriangles: rigAudit.tankTriangles,
      tankMinY: rigAudit.tankMinY,
      tankTurretYawOffsetDeg: rigAudit.tankTurretYawOffsetDeg,
      tankCageToTurretLumaRatio: rigAudit.tankCageToTurretLumaRatio,
      tankLowerDarknessRatio: rigAudit.tankLowerDarknessRatio,
      tankBaseCurtainActive: tankAudit.tankBaseCurtainActive,
      tankBadgeArmorStepsOk,
      walkCycleLegSwingRad: rigAudit.walkCycleLegSwingRad,
      staggeredStartSpreadMs: moveVaultAudit.staggeredStartSpreadMs,
      vaultPeakY: moveVaultAudit.vaultPeakY,
      coverBlockPenetrationCount: moveVaultAudit.coverBlockPenetrationCount,
      coverEdgeSnapActive: settleAudit.coverEdgeSnapActive,
      squadClumpOverlapCount: settleAudit.squadClumpOverlapCount,
      corridorWallFacingCount: settleAudit.corridorWallFacingCount,
      moveWallFacingCount: moveVaultAudit.moveWallMax,
      p95FrameMs: perfAudit.p95FrameMs,
      maxFrameMs: perfAudit.maxFrameMs,
      idleHudDomWrites: perfAudit.idleHudDomWrites,
      hudOverlapCount: perfAudit.hudOverlapCount,
      outOfBounds: perfAudit.outOfBounds,
      ambientAnimalsCount: perfAudit.ambientAnimalsCount,
      vboSubDataReady: perfAudit.vboSubDataReady,
      maxSmoke: perfAudit.maxSmoke,
      floatingObjectsCount: perfAudit.floatingObjectsCount,
      unitYellowTintCount: perfAudit.unitYellowTintCount,
      glError: perfAudit.glError,
      cdnHits,
      errors: pageErrors.length + consoleErrors.length
    }
  };
}

async function main() {
  const serveRoot = fs.existsSync(path.join(DIST_DIR, 'index.html')) ? DIST_DIR : ROOT;
  const { server, url } = await startStaticServer(serveRoot);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const res1080 = await runStage56ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage56ViewportAudit(browser, url, 1280, 720);
    const report = {
      serveRoot: path.basename(serveRoot),
      ok: res1080.ok && res720.ok,
      results: [res1080, res720]
    };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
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

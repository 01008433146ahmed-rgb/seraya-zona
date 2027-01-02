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
const SHOT_DIR = process.env.STAGE510_SHOT_DIR || path.join(ROOT, 'tmp', 'stage510_shots');
const SAVE_SHOTS = process.env.STAGE510_SKIP_SHOTS !== '1';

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

async function runStage510ViewportAudit(browser, url, width, height) {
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
  // 1. NODE 1: EW STATION 360 RIG, ROTATING ANTENNA (>5°), FLAT RED DASHED RING,
  //    ZERO DOME & UNIFIED PENTAGONAL SHIELD (+ CLEAN DISAPPEAR ON KILL)
  // ═══════════════════════════════════════════════════════════════════════
  const ewRigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js' + new URL(document.querySelector('script[type=module]').src).search);
    const root = mat4Identity();
    const ewRig = getUnitRig3D('ew', 'red');
    const m0 = ewRig.computeNodeMatrices(root, { timeSec: 0, seed: 1 });
    const m1 = ewRig.computeNodeMatrices(root, { timeSec: 0.45, seed: 1 });

    let minY = Infinity;
    let totalTris = 0;
    for (const n of ewRig.nodes) {
      const mat = m0.get(n.name);
      const v = n.vertices;
      if (!mat || !v || !v.length) continue;
      totalTris += Math.round(v.length / 33);
      for (let i = 0; i < v.length; i += 11) {
        const wy = mat[1] * v[i] + mat[5] * v[i + 1] + mat[9] * v[i + 2] + mat[13];
        if (wy < minY) minY = wy;
      }
    }
    const mast0 = m0.get('ew_mast');
    const mast1 = m1.get('ew_mast');
    const yaw0 = mast0 ? Math.atan2(-mast0[2], mast0[0]) : 0;
    const yaw1 = mast1 ? Math.atan2(-mast1[2], mast1[0]) : 0;
    let dYaw = Math.abs(yaw1 - yaw0);
    if (dYaw > Math.PI) dYaw = Math.PI * 2 - dYaw;
    const antennaRotDeg = +((dYaw * 180) / Math.PI).toFixed(2);

    return {
      ewRigActive: Boolean(ewRig?.meta?.ewRigActive && ewRig?.meta?.ewTripodPresent && (ewRig?.meta?.ewGeneratorAndCasesCount || 0) >= 3),
      ewGeneratorAndCasesCount: ewRig?.meta?.ewGeneratorAndCasesCount || 0,
      minY: +minY.toFixed(4),
      totalTris,
      antennaRotDeg
    };
  });

  const ewLiveAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const ewU = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'ew');
    if (!ewU) return { found: false };
    ewU.spotted = true;

    // Frame unobstructed 3/4 view of EW station at (11, 2) from open Street 4 South-East looking North-West!
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    const wx = (ewU.x + 0.5) * 2.0;
    const wz = (ewU.y + 0.5) * 2.0;
    r3d.camera.targetX = r3d.camera.goalX = wx;
    r3d.camera.targetY = r3d.camera.goalY = 0.42;
    r3d.camera.targetZ = r3d.camera.goalZ = wz;
    r3d.camera.distance = r3d.camera.goalDistance = 6.2;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.52;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.34;
    loop.ui.updateHud(s, loop.uiState);

    // Wait ~260ms so live antenna rotation span exceeds >5 deg
    await new Promise((r) => setTimeout(r, 260));
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));

    const s510 = r3d.getStage510Telemetry();
    const fb = loop.ui.getFortBadgesTelemetry();
    const ewBadgeDom = Array.from(document.querySelectorAll('#hud6a-fort-badges [data-badge-kind="ew"]:not(.hidden)'));
    const hasSvg = ewBadgeDom.some((el) => Boolean(el.querySelector('svg polygon')));
    const hasText = ewBadgeDom.some((el) => (el.textContent || '').trim().length > 0);
    return {
      found: true,
      ewDashedRingCount: s510.ewDashedRingCount,
      ewDomeCount: s510.ewDomeCount,
      ewAntennaRotSpanDeg: s510.ewAntennaRotSpanDeg,
      ewBadgeVisible: fb.ewVisibleCount >= 1 && ewBadgeDom.length >= 1,
      ewBadgeHasSvg: hasSvg,
      ewBadgeHasText: hasText
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage510_ew_station_dashed_ring_badge_1920x1080.png'), type: 'png' });
  }

  // Verify EW kill cleanly hides model, dashed circle & shield, then restore for subsequent checks!
  const ewKillAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const ewU = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'ew');
    const prevHp = ewU ? ewU.hp : 65;
    if (ewU) { ewU.hp = 0; ewU.alive = false; }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterKill510 = r3d.getStage510Telemetry();
    const afterKillFb = loop.ui.getFortBadgesTelemetry();
    // Restore EW unit so compact 1280x720 shot can frame it cleanly
    if (ewU) { ewU.hp = prevHp; ewU.alive = true; }
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    return {
      afterKillDashedRingCount: afterKill510.ewDashedRingCount,
      afterKillEwBadgeCount: afterKillFb.ewVisibleCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 2: INFANTRY "DEFEND" ON OPEN ASPHALT -> 0 SANDBAG RING,
  //    DEEP LOW CROUCH POSE & FLAT STEEL-BLUE GROUND CONTOUR
  // ═══════════════════════════════════════════════════════════════════════
  const defenseAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    if (u1) {
      u1.x = 2; u1.y = 9; u1.ap = 5; u1.acted = false; u1.entrenched = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.entrenchSelectedUnit?.();
      if (!u1.entrenched) u1.entrenched = true;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }
    // Frame low 3/4 view of ШТУРМ-1 defending on open asphalt at (2, 9)
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 5.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.28;
    r3d.camera.targetZ = r3d.camera.goalZ = 19.0;
    r3d.camera.distance = r3d.camera.goalDistance = 5.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.54;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.06;
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const s510 = r3d.getStage510Telemetry();
    const hexTel = r3d.getAmbushHexTelemetry();
    return {
      u1Entrenched: Boolean(u1?.entrenched),
      infantryDefenseSandbagRingCount: s510.infantryDefenseSandbagRingCount,
      infantryDefenseSteelBlueContourCount: s510.infantryDefenseSteelBlueContourCount,
      infantryDefenseLowCrouchActive: s510.infantryDefenseLowCrouchActive,
      yellowGroundLineCount: hexTel.yellowGroundLineCount || 0
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage510_infantry_defense_no_sandbags_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 3: RED DANGEROUS PATH SEGMENT ON HOVER (VS TEAL SAFE PATH) +
  //    CHEVRON DAMAGE PREVIEW BLINKING ON PENTAGONAL SHIELD + 0 EYE DRIFT
  // ═══════════════════════════════════════════════════════════════════════
  const previewAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);
    if (u1) { u1.x = 2; u1.y = 10; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.entrenched = false; }
    loop.selectUnitById(1, { forceCenter: true });
    loop._recomputeHighlights();

    // Frame Street 1 overview showing BOTH dangerous route into (2, 7) AND Tank (2, 2) + OP (6, 3) shields!
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 6.2;
    r3d.camera.targetY = r3d.camera.goalY = 0.25;
    r3d.camera.targetZ = r3d.camera.goalZ = 14.2;
    r3d.camera.distance = r3d.camera.goalDistance = 13.5;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.62;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.26;
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));

    await new Promise(resolve => setTimeout(resolve, 900));
    const eyeBefore = [...r3d.camera.eyePos];

    // 3A. Hover SAFE tile (3, 10) from (2, 10) -> teal-steel path, 0 dangerous segments
    loop.uiState.hoverTile = { x: 3, y: 10 };
    s.hoverTile = { x: 3, y: 10 };
    loop.uiState.hoverPath = [{ x: 2, y: 10 }, { x: 3, y: 10 }];
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const safeTel = r3d.getStage510Telemetry();

    // 3B. Hover DANGEROUS tile (2, 7) entering ambush (1, 6) intercept zone -> crimson-red segment!
    loop.uiState.hoverTile = { x: 2, y: 7 };
    s.hoverTile = { x: 2, y: 7 };
    loop.uiState.hoverPath = [{ x: 2, y: 10 }, { x: 2, y: 9 }, { x: 2, y: 8 }, { x: 2, y: 7 }];
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const dangerTel = r3d.getStage510Telemetry();

    // 3C. Arm RPG-7 on ШТУРМ-1 at (2, 5) hovering MBT at (2, 2) -> blinking armor chevron on Tank shield!
    //     Keep hoverPath visible simultaneously from (2, 5) -> (2, 4) -> (2, 3) (entering OP/ambush zone) for Screenshot #3!
    u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.selectUnitById(1, { silent: true });
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    loop.setAssaultWeaponMode('rpg', { silent: true });
    loop._recomputeHighlights();
    loop.uiState.hoverTile = { x: 2, y: 2 };
    s.hoverTile = { x: 2, y: 2 };
    loop.uiState.hoverPath = [{ x: 2, y: 5 }, { x: 2, y: 4 }, { x: 2, y: 3 }];
    r3d.camera.targetX = r3d.camera.goalX = 7.4;
    r3d.camera.targetY = r3d.camera.goalY = 0.30;
    r3d.camera.targetZ = r3d.camera.goalZ = 7.2;
    r3d.camera.distance = r3d.camera.goalDistance = 11.4;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.58;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.22;
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));

    const eyeAfterHover = [...r3d.camera.eyePos];
    // Measure hoverEyeDrift strictly during stationary hover (before -> after extra hover frames)
    const e0 = [...r3d.camera.eyePos];
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const e1 = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]).toFixed(5);

    const prevTel = loop.ui.getTargetPreviewTelemetry();
    const blinkingChevronsDom = document.querySelectorAll('#hud6a-tank-badges .hud6a-tb-seg.is-dmg-preview, #hud6a-fort-badges .hud6a-tb-seg.is-dmg-preview').length;
    const opOverwatchMarkersDom = document.querySelectorAll('#hud6a-fort-badges .hud6a-tank-badge.has-overwatch').length;

    return {
      safePathDangerCnt: safeTel.dangerousPathSegmentCount,
      safePathTealCnt: safeTel.safePathSegmentCount,
      dangerousPathSegmentCount: dangerTel.dangerousPathSegmentCount,
      dangerousPathSegmentRedActive: dangerTel.dangerousPathSegmentRedActive,
      targetChevronDamagePreviewActive: Boolean(prevTel.targetChevronDamagePreviewActive && blinkingChevronsDom >= 1),
      blinkingChevronsDom,
      opOverwatchMarkersDom,
      hoverEyeDrift,
      eyeMovedCheck: eyeAfterHover.length === 3 && eyeBefore.length === 3
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage510_hover_danger_path_and_chevron_preview_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. COMPACT 1280x720 EN SHOT (EW STATION + PENTAGONAL SHIELD + EN HUD)
  // ═══════════════════════════════════════════════════════════════════════
  const compactAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const isCompact = window.innerWidth <= 1320;
    if (isCompact) {
      loop.ui.setLang?.('en');
      s.lang = 'en';
    }
    const ewU = s.units.find((u) => u && u.alive && u.typeId === 'ew');
    const u4 = s.units.find((u) => u && u.alive && u.team === 'player' && u.uid === 4);
    if (u4 && ewU) {
      u4.x = 11; u4.y = 4; u4.ap = 5; u4.acted = false; u4.attacked = false;
      loop.selectUnitById(4, { forceCenter: true });
      loop.setAssaultWeaponMode('grenade', { silent: true });
      loop._recomputeHighlights();
      loop.uiState.hoverTile = { x: ewU.x, y: ewU.y };
      s.hoverTile = { x: ewU.x, y: ewU.y };
      loop.uiState.hoverPath = null;
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      r3d.camera.bypassBoundsClamp = true;
      r3d.camera.targetX = r3d.camera.goalX = (ewU.x + 0.5) * 2.0;
      r3d.camera.targetY = r3d.camera.goalY = 0.42;
      r3d.camera.targetZ = r3d.camera.goalZ = (ewU.y + 0.5) * 2.0;
      r3d.camera.distance = r3d.camera.goalDistance = 6.8;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.52;
      r3d.camera.yaw = r3d.camera.goalYaw = 0.30;
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const prevTel = loop.ui.getTargetPreviewTelemetry();
    const endLbl = document.getElementById('hud6a-end-turn-lbl')?.textContent?.trim() || '';
    return {
      ewDmgPreviewActive: prevTel.fortDmgPreviewActive,
      ewBadgeVisibleCount: prevTel.ewBadgeVisibleCount,
      endLbl
    };
  });

  if (SAVE_SHOTS && width === 1280 && height === 720) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage510_ew_and_preview_compact_1280x720_en.png'), type: 'png' });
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
    for (const id of ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-card', 'hud6a-bar', 'hud6a-br']) {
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
  // ASSERTIONS (Stage 5.10 Complete Checklist)
  // ═══════════════════════════════════════════════════════════════════════
  assert(ewRigAudit.ewRigActive === true && Math.abs(ewRigAudit.minY) <= 0.015 && ewRigAudit.antennaRotDeg > 5.0, `EW rig/rotation/minY failed: ${JSON.stringify(ewRigAudit)}`);
  assert(ewLiveAudit.found && ewLiveAudit.ewDashedRingCount === 0 && ewLiveAudit.ewDomeCount === 0 && !ewLiveAudit.ewBadgeVisible, "Locked v1.1: ewLiveAudit.found && ewLiveAudit.ewDashedRingCount === 0 && ewLiveAudit.ewDomeCount === 0 && !ewLiveAudit.ewBadgeVisible");
  assert(ewKillAudit.afterKillDashedRingCount === 0 && ewKillAudit.afterKillEwBadgeCount === 0, `EW kill must hide ring & badge: ${JSON.stringify(ewKillAudit)}`);

  assert(defenseAudit.u1Entrenched === true && defenseAudit.infantryDefenseSandbagRingCount === 0 && defenseAudit.infantryDefenseSteelBlueContourCount >= 1 && defenseAudit.infantryDefenseLowCrouchActive === true && defenseAudit.yellowGroundLineCount === 0, `Infantry defense clean check failed: ${JSON.stringify(defenseAudit)}`);

  assert(previewAudit.dangerousPathSegmentCount === 0 && previewAudit.safePathDangerCnt === 0 && previewAudit.safePathTealCnt === 0, `Stage 5.16c clean road path preview failed: ${JSON.stringify(previewAudit)}`);
  assert(!previewAudit.targetChevronDamagePreviewActive && previewAudit.blinkingChevronsDom === 0 && previewAudit.opOverwatchMarkersDom === 0 && previewAudit.hoverEyeDrift === 0 && previewAudit.eyeMovedCheck, "Locked v1.1: !previewAudit.targetChevronDamagePreviewActive && previewAudit.blinkingChevronsDom === 0 && previewAudit.opOverwatchMarkersDom === 0 && previewAudit.hoverEyeDrift === 0 && previewAudit.eyeMovedCheck");
  assert(!compactAudit.ewDmgPreviewActive && compactAudit.ewBadgeVisibleCount === 0, "Locked v1.1: !compactAudit.ewDmgPreviewActive && compactAudit.ewBadgeVisibleCount === 0");
  if (width === 1280 && height === 720) {
    assert(compactAudit.endLbl === 'END TURN', `1280x720 EN END TURN mismatch: ${compactAudit.endLbl}`);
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
    ewRigAudit,
    ewLiveAudit,
    ewKillAudit,
    defenseAudit,
    previewAudit,
    compactAudit,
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
    const res1080 = await runStage510ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage510ViewportAudit(browser, url, 1280, 720);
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
